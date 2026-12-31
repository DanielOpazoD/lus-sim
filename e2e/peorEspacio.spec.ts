import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { AnatomyScene } from '../src/anatomy/scene';
import { observeAt } from '../src/app/heartFailure';
import { locateProbe, spanPhi, zoneCenter, zoneHeights, zoneSpan, type ProbeLocation } from '../src/app/probeLocation';
import { caseById, CASES, type GradeRange } from '../src/cases';
import { protocolById, siteReadable, siteScore, type SiteObservation, type Zone } from '../src/lus/protocols';
import { defaultPatient } from '../src/physiology/patientState';

/**
 * Banco de lo esperado (decisión 66): lo que `expected` promete de cada zona frente a lo que da buscar en ella el peor espacio, que es la
 * regla del examen. Recorre las 12 zonas en una rejilla de 5 anchuras por 7 alturas, hasta sus bordes, con el detector del examen y un clip de una
 * respiración entera por sitio (más, con `LUS_BANCO_CLIPS`). Es una herramienta, no una guarda: unos 3 min por paciente con la GPU real. Se repite
 * si cambian la imagen, el detector o las lesiones de los casos, y su salida (la consola y `LUS_BANCO_OUT`) es la que justifica cada grado:
 *
 *   npx vite build && LUS_BANCO=1 LUS_E2E_GPU=1 npx playwright test e2e/peorEspacio.spec.ts
 *
 * El peor espacio es el del sitio que da más grado en la mayoría de sus clips; un clip suelto que pasa de lo esperado no lo cambia, pero se
 * imprime. Un sitio que se sale no se arregla ampliando el grado sin mirar antes la imagen: puede ser un error del detector.
 */
test.skip(process.env.LUS_BANCO !== '1', 'banco de lo esperado en cada zona: LUS_BANCO=1');

/** De dentro afuera y de arriba abajo de la zona, como partes de su anchura y de su alto. */
const WIDTHS = [0.08, 0.3, 0.5, 0.7, 0.92];
const HEIGHTS = [0.04, 0.2, 0.36, 0.52, 0.68, 0.84, 0.96];
const CLIPS = Number(process.env.LUS_BANCO_CLIPS ?? 1);

interface Spot {
  /** «centro», donde deja la sonda tocar la zona, o la anchura, la altura y el espacio. */
  at: string;
  pose: { phi: number; z: number; lift: number; yaw: number; rock: number; tilt: number };
  /** Dónde cae: en lo alto de la axila y de la espalda, una pleura quieta no dice nada. */
  place: ProbeLocation;
}

function spots(scene: AnatomyScene, zone: Zone): Spot[] {
  const span = zoneSpan(scene, zone);
  const still = { lift: 0, yaw: 0, rock: 0, tilt: 0 };
  const center = { ...zoneCenter(scene, span), ...still };
  const out: Spot[] = [{ at: 'centro', pose: center, place: locateProbe(scene, center) }];
  for (const w of WIDTHS) {
    const theta = span.thetaMin + w * (span.thetaMax - span.thetaMin);
    const [top, bottom] = zoneHeights(scene, span, theta);
    for (const h of HEIGHTS) {
      const pose = { phi: spanPhi(span, theta), z: top + h * (bottom - top), ...still };
      const place = locateProbe(scene, pose);
      out.push({ at: `${w}/${h} (${place.ics}.º)`, pose, place });
    }
  }
  return out;
}

async function open(page: Page, id: string, position: 'supine' | 'sitting'): Promise<void> {
  await page.goto('/?e2e=1');
  await page.locator('#route').selectOption('Examen', { timeout: 120000 });
  await expect(page.locator('.zone')).toHaveCount(12, { timeout: 60_000 });
  await page.waitForFunction(() => !!window.__lusTest, null, { timeout: 120_000 });
  const { name } = caseById(id);
  if (id !== CASES[0].id) {
    await page.locator('#patient-button').click();
    await page.getByRole('option', { name: new RegExp(name) }).click();
    await page.getByRole('button', { name: 'Explorar' }).click({ timeout: 60_000 });
  }
  await expect(page.locator('#hud-tl')).toContainText(name);
  await page.evaluate((p) => (window.__lusTest!.sim().patient.position = p), position);
}

/** Los clips de unas poses, en tandas para no pasar del plazo; el reloj avanza algo menos de media respiración entre uno y otro. */
async function measure(page: Page, all: Spot[]): Promise<Map<Spot, SiteObservation[]>> {
  const out = new Map<Spot, SiteObservation[]>();
  for (let i = 0; i < all.length; i += 6) {
    const part = all.slice(i, i + 6);
    const clips = await page.evaluate(
      ({ poses, n }) =>
        poses.map((pose) =>
          Array.from({ length: n }, () => {
            window.__lusTest!.advance(1.37);
            const { clip, solid, sliding } = window.__lusTest!.bLineClip({ pose });
            return { clip: { ...clip, pleuraMm: [] }, solid: { ...solid, lines: [], surfaceMm: [] }, sliding };
          }),
        ),
      { poses: part.map((s) => s.pose), n: CLIPS },
    );
    part.forEach((s, k) =>
      out.set(
        s,
        clips[k].map((c) => observeAt(s.place, c)),
      ),
    );
  }
  return out;
}
/**
 * El grado de la mayoría de los clips de un sitio, sin los ilegibles; null, no se leyó en la mayoría: si se piden varios, uno solo junto a la
 * escápula o tras el líquido no dice cómo es el sitio (si pasa de lo esperado se imprime como clip suelto).
 */
const typical = (grades: number[]): number | null =>
  2 * grades.length > CLIPS ? [...grades].sort((a, b) => a - b)[Math.floor((grades.length - 1) / 2)] : null;
const gradeOf = (o: SiteObservation): number | null => (o.consolidation || siteReadable(o) ? siteScore(o) : null);

for (const c of CASES)
  test(`${c.name}: el peor espacio de cada zona es el esperado`, async ({ page }, info) => {
    test.setTimeout(900_000);
    // el neumotórax se explora acostado, que es como está (al sentarlo el aire sube al vértice), y también quien está grave en la cama
    const { pneumothorax, adhesions } = c.patient().lesions ?? {};
    const position = pneumothorax || adhesions ? 'supine' : 'sitting';
    const scene = new AnatomyScene({ ...defaultPatient(), position });
    await open(page, c.id, position);
    const rows: object[] = [];
    const wrong: string[] = [];
    const lines: string[] = [];
    for (const zone of protocolById('lus12').zones) {
      const seen = await measure(page, spots(scene, zone));
      const by = [...seen].map(([s, os]) => ({ at: s.at, grades: os.map(gradeOf), clips: os }));
      const code = zone.label.split(' ')[0];
      const read = (x: (typeof by)[number]) => x.grades.filter((g) => g !== null);
      const flat = by.flatMap(read);
      const worst = Math.max(...by.map((x) => typical(read(x)) ?? 0));
      const center = read(by[0]);
      const e = c.expected.find((x) => x.zones.includes(zone.id))!;
      if (!e.grade) {
        // sin pulmón que puntuar: en la mayor parte de la zona la pleura no se desliza
        const clips = by.flatMap((x) => x.clips);
        const air = clips.filter((o) => o.unread === 'air').length;
        lines.push(`${code} sin grado · clips con la pleura quieta: ${air} de ${clips.length}`);
        if (2 * air < clips.length) wrong.push(`${code}: la pleura se desliza en ${clips.length - air} de ${clips.length} clips`);
        continue;
      }
      const goal = e.grade;
      const share = [0, 1, 2, 3].map((g) => flat.filter((x) => x === g).length).join('/');
      const loose = worst > goal[1] ? 0 : flat.filter((g) => g > goal[1]).length;
      const above = by
        .filter((x) => Math.max(0, ...read(x)) > Math.max(...center))
        .map((x) => `${x.at} ${x.grades.map((g) => g ?? '?').join('')}`);
      lines.push(
        `${code} centro ${center.join('')} · peor ${worst} · esperado ${goal.join('–')}${e.center ? ` (centro ${e.center.join('–')})` : ''}` +
          ` · clips de grado 0/1/2/3: ${share}` +
          (above.length ? ` · peor que en el centro: ${above.join(', ')}` : '') +
          (loose ? ` · CLIPS SUELTOS por encima de lo esperado: ${loose}` : ''),
      );
      rows.push(...by.map((x) => ({ zone: zone.id, ...x })));
      const outside = (value: number, [min, max]: GradeRange) => value < min || value > max;
      if (outside(worst, goal)) wrong.push(`${code}: el peor espacio da ${worst}, y se espera ${goal.join('–')}`);
      const near = e.center ?? goal;
      for (const g of new Set(center)) if (outside(g, near)) wrong.push(`${code}: el centro da ${g}, y se espera ${near.join('–')}`);
    }
    console.log([c.name, ...lines].join('\n'));
    const file = `${process.env.LUS_BANCO_OUT ?? info.outputDir}/peor-espacio-${c.id}.json`;
    writeFileSync(file, JSON.stringify(rows, null, 1));
    expect(wrong).toEqual([]);
  });
