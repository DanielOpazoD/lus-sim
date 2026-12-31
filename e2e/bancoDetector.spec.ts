import { closeSync, mkdirSync, openSync, writeFileSync, writeSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { ribLineArc, ribTableZ } from '../src/anatomy/organs/ribcage';
import { AnatomyScene } from '../src/anatomy/scene';
import { spanPhi, zoneCenter, zoneHeights, zoneSpan } from '../src/app/probeLocation';
import { CASES } from '../src/cases';
import { protocolById, type Zone } from '../src/lus/protocols';
import type { ProbePose } from '../src/probe/probe';

/**
 * El banco del detector del examen (decisión 64), lado de la GPU: no es una prueba, es la herramienta con la que se calibran los umbrales
 * de `measure/lungSolid.ts`, y hay que repetirla cada vez que cambie la imagen. Guarda la señal cruda de los clips de «Medir zona» (los tres
 * cuadros de la mirada 0) y, al lado, lo que la anatomía tiene detrás de la pared en cada línea. Sobre esa señal,
 * `tools/detector/table.ts` pasa el detector con las ganancias que se le pidan y escribe las tablas; no hace falta volver a dibujar.
 *
 *     npx vite build
 *     LUS_E2E_GPU=1 LUS_DETECTOR=<carpeta> npx playwright test e2e/bancoDetector.spec.ts
 *     npx tsx tools/detector/table.ts <carpeta>
 *
 * Ocupa ≈ 1 GB por paciente. Con la GPU de verdad (Apple M4), de dos a cuatro minutos cada uno. `LUS_DETECTOR_STEP`, el paso del giro (6°);
 * `LUS_DETECTOR_SETS=giro,escápula`, solo esos barridos; `LUS_DETECTOR_OTHER=1`, otra rejilla, para comprobar con clips con los que no se
 * calibró; `LUS_DETECTOR_POSITION=supine`, acostado (sin decirlo, sentado).
 */
const OUT = process.env.LUS_DETECTOR ?? '';
const STEP = Number(process.env.LUS_DETECTOR_STEP ?? 6);
/** Otra rejilla: 0 es con la que se calibró; con 1, los clips caen entre medias, en otro giro y en otro momento de la respiración. */
const OTHER = Number(process.env.LUS_DETECTOR_OTHER ?? 0);
const POSITION: 'supine' | 'sitting' = process.env.LUS_DETECTOR_POSITION === 'supine' ? 'supine' : 'sitting';
const SETS = process.env.LUS_DETECTOR_SETS?.split(',');
test.skip(!OUT, 'herramienta del banco del detector: LUS_DETECTOR=<carpeta>');

/** Un clip: de qué barrido es, en qué zona, dónde (fracciones de su anchura y de su altura), con qué giro (°) y cuántos segundos espera. */
interface Shot {
  set: string;
  zone: string;
  a?: number;
  b?: number;
  yawDeg: number;
  wait: number;
  pose: ProbePose;
}
const ZONES = protocolById('lus12').zones;
const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const TURNS = range(Math.round(180 / STEP) + 1 - OTHER).map((i) => -90 + (i + OTHER / 2) * STEP);

function shots(patient: number): Shot[] {
  const scene = new AnatomyScene(CASES[patient - 1].patient());
  const out: Shot[] = [];
  const add = (set: string, zone: Zone, at: { phi: number; z: number }, yawDeg: number, extra: Partial<Shot> = {}): void => {
    const pose: ProbePose = { ...at, yaw: (yawDeg * Math.PI) / 180, lift: 0, rock: 0, tilt: 0 };
    // cada clip, en otro momento de la respiración y del latido
    out.push({ set, zone: zone.id, yawDeg, wait: 0.05 + 0.31 * ((out.length + 3 * OTHER) % 7) + 0.17 * OTHER, pose, ...extra });
  };
  /** El punto de la zona a esas fracciones de su anchura (de delante atrás) y de su altura (de arriba abajo). */
  const point = (zone: Zone, a: number, b: number): { phi: number; z: number } => {
    const span = zoneSpan(scene, zone);
    const theta = span.thetaMin + (a + (a < 0.5 ? 0.06 : -0.06) * OTHER) * (span.thetaMax - span.thetaMin);
    const [top, bottom] = zoneHeights(scene, span, theta);
    return { phi: spanPhi(span, theta), z: top + (b + (b < 0.5 ? 0.07 : -0.07) * OTHER) * (bottom - top) };
  };
  /** El centro de un espacio intercostal a esa fracción de la anchura de la zona. */
  const space = (zone: Zone, a: number, ics: number): { phi: number; z: number } => {
    const { phi } = point(zone, a, 0);
    const au = ribLineArc(phi, scene.torso, scene.ribCage);
    const side = zone.side === 'right' ? -1 : 1;
    const rib = (n: number): number => {
      const k = scene.ribs.findIndex((r) => r.number === n && r.side === side);
      return ribTableZ(scene.ribCage, k, au);
    };
    return { phi, z: (rib(ics) + rib(ics + 1)) / 2 };
  };
  for (const zone of ZONES) {
    const center = zoneCenter(scene, zoneSpan(scene, zone));
    for (const yaw of TURNS) add('giro', zone, center, yaw);
    for (const a of [0.08, 0.36, 0.64, 0.92])
      for (const b of [0.04, 0.2, 0.36, 0.52, 0.68, 0.84, 0.96]) add('recta', zone, point(zone, a, b), 0, { a, b });
    for (const a of [0.25, 0.75])
      for (const b of [0.3, 0.7]) for (const yaw of [-75, -50, -25, 25, 50, 75]) add('girada', zone, point(zone, a, b), yaw, { a, b });
  }
  const zone = (id: string): Zone => ZONES.find((z) => z.id === id)!;
  // los sitios donde el detector falló alguna vez, repetidos: junto al esternón izquierdo y en la espalda alta con la sonda girada
  if (patient === 1) {
    for (const a of [0.01, 0.05, 0.08, 0.12, 0.15])
      for (const b of [0.3, 0.5, 0.7, 0.9])
        for (const _ of range(3)) add('esternón', zone('left-ant-inf'), point(zone('left-ant-inf'), a, b), 0, { a, b });
    for (const id of ['right-post-sup', 'left-post-sup']) {
      const c = zoneCenter(scene, zoneSpan(scene, zone(id)));
      for (const dz of [-5, 0, 5, 10])
        for (const yaw of [-90, 90]) for (const _ of range(4)) add('espalda', zone(id), { ...c, z: c.z + dz }, yaw);
    }
  }
  // y junto a la escápula, en el centro de cada espacio: la ventana es estrecha y el hueso tapa casi todo el campo
  if (patient === 1 || patient === 4)
    for (const id of ['right-post-sup', 'left-post-sup'])
      for (const a of [0.6, 0.7, 0.8])
        for (const ics of [4, 5, 6]) for (const _ of range(8)) add('escápula', zone(id), space(zone(id), a, ics), 0, { a, b: ics });
  return out.filter((s) => !SETS || SETS.includes(s.set));
}

async function open(page: Page, patient: number): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?e2e=1');
  await page.locator('#route').selectOption('Examen', { timeout: 120000 });
  await expect(page.locator('.zone')).toHaveCount(12, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 120_000 }).toBe('object');
  if (patient > 1) {
    await page.locator('#patient-button').click();
    await page.getByRole('option', { name: new RegExp(`Paciente ${patient}`) }).click();
    const history = page.getByRole('dialog', { name: 'Historia' });
    await expect(history).toBeVisible({ timeout: 60_000 });
    await history.getByRole('button', { name: 'Explorar' }).click();
  }
  await expect(page.locator('#hud-tl')).toContainText(`Paciente ${patient}`);
  await page.waitForTimeout(3000); // el corazón y las lesiones llegan en su propio chunk
  await page.evaluate((p) => void (window.__lusTest!.sim().patient.position = p), POSITION);
}

for (const patient of range(CASES.length).map((i) => i + 1))
  test(`banco del detector: paciente ${patient}`, async ({ page }) => {
    test.setTimeout(1_800_000);
    const list = shots(patient);
    await open(page, patient);
    mkdirSync(OUT, { recursive: true });
    const bin = openSync(`${OUT}/paciente-${patient}.bin`, 'w');
    const rows: string[] = [];
    for (let i = 0; i < list.length; i += 4) {
      const part = await page.evaluate(
        (shots) =>
          shots.map(({ pose, wait }) => {
            const sim = window.__lusTest!.sim();
            sim.setPose(pose);
            // como `bLineClip`: medio segundo de asiento y tres cuadros cada 0,4 s
            sim.advance(0.5 + wait);
            const tr = sim.transducer;
            const frames = [0, 1, 2].map(() => {
              sim.advance(0.4);
              sim.render();
              const env = sim.renderer.readEnvelope();
              const db = Int16Array.from(env.data, (v) => Math.round(100 * Math.max(-300, 20 * Math.log10(Math.max(v, 1e-15)))));
              const bytes = new Uint8Array(db.buffer);
              let s = '';
              for (let k = 0; k < bytes.length; k += 8192) s += String.fromCharCode(...bytes.subarray(k, k + 8192));
              // lo primero que hay bajo la pared en una línea de cada dos, y cuánto dura (mm), según la anatomía de la GPU
              const depths: number[] = [];
              for (let r = 3; r < 45; r += 0.75) depths.push(r);
              for (let r = 45; r < 90; r += 2) depths.push(r);
              const rays = Array.from({ length: 96 }, (_, l) => -tr.halfSector + (2 * tr.halfSector * (2 * l + 1)) / 192);
              const pts = new Float32Array(rays.length * depths.length * 3);
              let at = 0;
              const g = sim.frame;
              for (const t of rays)
                for (const r of depths) {
                  const R = tr.curvatureRadius + r;
                  for (let x = 0; x < 3; x++)
                    pts[at++] = g.curvatureCenter[x] + (g.axial[x] * Math.cos(t) + g.lateral[x] * Math.sin(t)) * R;
                }
              const tissue = sim.gpuQuery(pts, g).tissue;
              const wall = new Set([0, 1, 2, 3, 9]); // aire (sin contacto), piel, grasa, músculo y diafragma
              const truth = rays.map((_, l) => {
                const row = l * depths.length;
                let k = 0;
                while (k < depths.length && wall.has(tissue[row + k])) k++;
                if (k === depths.length) return [0, 0, 0];
                let e = k;
                while (e < depths.length && tissue[row + e] === tissue[row + k]) e++;
                return [tissue[row + k], depths[k], Math.round(depths[Math.min(e, depths.length - 1)] - depths[k])];
              });
              return { lines: env.lines, samples: env.samples, b64: btoa(s), truth };
            });
            return {
              frames,
              fMHz: sim.profile.bEffectiveMHz,
              bmode: { ...sim.bmode, tgcDb: [...sim.bmode.tgcDb] },
              apexMm: tr.curvatureRadius,
              stepRad: (2 * tr.halfSector) / (tr.lines - 1),
            };
          }),
        list.slice(i, i + 4),
      );
      part.forEach(({ frames, ...head }, k) => {
        rows.push(
          JSON.stringify({
            ...list[i + k],
            patient,
            ...head,
            frames: frames.map(({ b64, ...h }) => (writeSync(bin, Buffer.from(b64, 'base64')), h)),
          }),
        );
      });
    }
    closeSync(bin);
    writeFileSync(`${OUT}/paciente-${patient}.jsonl`, `${rows.join('\n')}\n`);
    expect(rows.length).toBe(list.length);
  });
