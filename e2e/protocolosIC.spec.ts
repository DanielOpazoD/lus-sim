import { expect, test, type Page } from '@playwright/test';
import { phiAtWallArc } from '../src/anatomy/organs/wall';
import { MEASURED_MS, patience } from './support/software';

/**
 * Los protocolos de insuficiencia cardiaca (lus-sim, decisión 52): el mando hemodinámico lleva el agua a la aireación del paciente
 * y los protocolos se miden con el detector de líneas B sobre la imagen formada en la pose ideal de cada sitio; y el cajón «Docente»,
 * un chunk diferido, se abre desde los ajustes y dibuja el mapa del protocolo.
 */
async function boot(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    if (m.type() === 'warning' && /WebGL: INVALID|GL_INVALID/.test(m.text())) errors.push(`warning: ${m.text()}`);
  });
  // los sitios de los protocolos con la física de las líneas B, sin el horneado del corazón (decisión 49) en SwiftShader
  await page.goto('/?e2e=1&corazon=0');
  await expect(page.locator('#status')).toContainText(/\d+ fps/, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 60_000 }).toBe('object');
  return errors;
}

// ocho sitios cada una, y los que no tienen líneas B se siguen mirando una respiración: por separado, para que quepan en un corredor lento
for (const [where, mmHg, ph, said, ok] of [
  ['bajo', 12, 'hfpef', '0 o 1', (total: number) => total <= 1],
  ['sobre', 30, 'hfref', '6 o más', (total: number) => total >= 6],
] as const)
  test(`protocolos de IC: con la presión de llenado ${where} la bisagra, el puntaje medido sobre la señal es ${said}`, async ({ page }) => {
    test.setTimeout(patience(600_000));
    const errors = await boot(page);
    const r = await page.evaluate(
      ([mmHg, ph]) => {
        const t = window.__lusTest!;
        const water = (mmHg: number, phenotype: 'hfpef' | 'hfref') =>
          t.setHeartFailure({ control: { kind: 'pcwp', mmHg }, phenotype, rapMmHg: 8 }).now;
        const evlwi = { bajo: water(12, 'hfpef'), sobre: water(30, 'hfref') };
        water(mmHg, ph);
        const { total, flags } = t.protocolSweep('zones8count', { frames: 2 });
        t.setHeartFailure(null);
        return { evlwi, total, flags };
      },
      [mmHg, ph] as const,
    );
    const tag = JSON.stringify(r);
    console.log(`PROTOCOLOS IC, ${where} la bisagra: ${tag}`);
    expect(ok(r.total), tag).toBe(true);
    expect(r.evlwi.sobre, tag).toBeGreaterThan(r.evlwi.bajo);
    expect(errors).toEqual([]);
  });

/** Abre el cajón «Docente» desde los ajustes, con el protocolo de 4 sitios de estrés y el mando puesto. */
async function openTeacher(page: Page) {
  await page.locator('#settings-toggle').click();
  await page.getByRole('button', { name: /^Docente/ }).click();
  const teacher = page.getByRole('dialog', { name: 'Docente' });
  await expect(teacher.getByRole('heading', { name: 'Docente' })).toBeFocused({ timeout: 60_000 });
  await teacher.getByRole('combobox', { name: 'Zonas que se miden' }).selectOption('stress4');
  await teacher.getByRole('button', { name: 'Aplicar en equilibrio' }).click();
  // el equilibrio se dice con su postura (enmienda de la decisión 59)
  await expect(teacher).toContainText(/EVLWI \d+,\d mL\/kg · \d+ min desde el cambio\s*En equilibrio, en decúbito supino: \d+,\d mL\/kg/);
  return teacher;
}
/** La verdad del modelo son ocho sitios, con una respiración entera en cada uno. */
const TRUTH_MS = 4 * MEASURED_MS;

test('el cajón «Docente» aplica el mando, mide la verdad del modelo y dibuja el mapa', async ({ page }) => {
  test.setTimeout(patience(600_000));
  const errors = await boot(page);
  const teacher = await openTeacher(page);
  await teacher.getByRole('button', { name: 'Medir la verdad del modelo' }).click();
  await expect(teacher).toContainText('La misma física y el mismo detector', { timeout: TRUTH_MS });
  await expect(teacher.locator('.totals')).toContainText(/Modelo.*Total/);
  await expect(teacher.locator('svg.hf-map rect')).toHaveCount(2 * 4);
  const map = teacher.getByRole('img', { name: /Mapa del protocolo/ });
  for (const side of ['Derecho', 'Izquierdo'])
    for (const line of ['anterior', 'media'])
      await expect(map).toHaveAccessibleDescription(new RegExp(`${side}, línea axilar ${line}, espacio intercostal 3, modelo [0-9]`));
  // el trazo de 1,8 px de los iconos no llega a las letras del mapa: las emborronaba
  await expect(teacher.locator('svg.hf-map text').first()).toHaveCSS('stroke', 'none');
  await expect(teacher).toContainText('No hay una conversión validada');
  // las bandas gradúan la congestión: con el mando puesto se leen
  await expect(teacher.locator('.totals')).toContainText('sin congestión (0–1)');
  await expect(teacher.locator('.flags')).not.toContainText('aquí no se aplican');
  // el protocolo elegido son las zonas del examen
  await expect(page.locator('#exam-progress')).toHaveText('0 de 4 zonas');
  // y se vuelve por donde se vino
  await teacher.getByRole('button', { name: 'Volver a Ajustes' }).click();
  await expect(page.getByRole('dialog', { name: 'Ajustes' })).toBeVisible();
  await expect(teacher).toBeHidden();
  expect(errors).toEqual([]);
});

test('el cajón «Docente» con el agua normal: las bandas de la congestión no se aplican, y se dice', async ({ page }) => {
  test.setTimeout(patience(600_000));
  const errors = await boot(page);
  const teacher = await openTeacher(page);
  await teacher.getByRole('button', { name: 'Agua normal' }).click();
  await teacher.getByRole('button', { name: 'Medir la verdad del modelo' }).click();
  // la columna del modelo, ya medida y sin banda
  await expect(teacher.locator('.totals tr').nth(1).locator('td').last()).toHaveText(/^\d+$/, { timeout: TRUTH_MS });
  await expect(teacher.locator('.flags')).toContainText('son de pacientes con insuficiencia cardiaca: aquí no se aplican');
  expect(errors).toEqual([]);
});

/**
 * La ley postural (decisión 65) y el derrame que sigue a la congestión, medidos con el detector sobre la imagen formada en
 * cuatro sitios del paciente 2 (no en todo el protocolo: en SwiftShader cada sitio cuesta lo suyo). Las comprobaciones son
 * relaciones entre medidas, no cifras absolutas: el conteo depende del renderizador, el orden entre regiones y posturas no.
 */
const SITIOS = [
  ['vértice derecho', -98, 54],
  ['base anterior derecha', -98, 26],
  ['base posterior derecha', -371, -6],
  ['vértice izquierdo', 98, 54],
] as const;
type Sites = readonly (readonly [u: number, z: number])[];
// Los ocho sitios del ensayo de seis horas son accesibles en ambas posturas. Los arcos 300 y 371 mm
// quedan fuera en decúbito. Se conservan en sedestación para comprobar la distribución (decisión 132).
const anterior: Sites = [
  [98, 54],
  [98, 26],
  [180, 50],
  [216, 20],
];
const posterior: Sites = [
  [300, 40],
  [300, 10],
  [371, 40],
  [371, -6],
];
const bilateral = (sites: Sites) => [-1, 1].flatMap((side) => sites.map(([u, z]) => [side * u, z] as const));
const FRONT = bilateral(anterior);
const PANEL = bilateral([...anterior, ...posterior]);

type Mando = { pcwpMmHg: number; waitMin?: number; position: 'sitting' | 'supine' };
/**
 * Pone la postura y el mando (en equilibrio, o los minutos que se esperan) y mide cada sitio: la media de tres clips en fases distintas de la
 * respiración.
 */
const measurePanel = async (page: Page, sites: Sites, { pcwpMmHg, waitMin, position }: Mando): Promise<number[]> => {
  const { torso, readings } = await page.evaluate(
    ([sites, mmHg, waitMin, position]) => {
      const t = window.__lusTest!;
      t.sim().patient.position = position;
      t.setHeartFailure(
        { control: { kind: 'pcwp', mmHg }, phenotype: 'hfref', rapMmHg: 10 },
        waitMin === null ? { equilibrate: true } : { equilibrate: false, waitMin },
      );
      const sim = t.sim();
      const readings = sites.map(([u, z]) => {
        t.goToPleura(u, z);
        const pose = sim.pose;
        const step = sim.physiology.clock.step;
        let sum = 0;
        for (let i = 0; i < 3; i++) {
          t.advance(1.1);
          sum += t.bLineClip({ frames: 2 }).clip.count / 3;
        }
        return { phi: pose.phi, z: pose.z, step, sum };
      });
      return { torso: sim.scene.torso, readings };
    },
    [sites, pcwpMmHg, waitMin ?? null, position] as const,
  );
  // La pose nominal ya lleva el límite del arco de la postura. El movimiento de la mano se conserva.
  if (sites.length) console.log(`SITIOS IC ${position}: ${JSON.stringify(readings)}`);
  return readings.map(({ phi, z, sum }, i) => {
    const [arc, height] = sites[i];
    const label = `${position} · u ${arc} mm · z ${height} mm`;
    expect(phi, label).toBeCloseTo(phiAtWallArc(arc, torso), 8);
    expect(z, label).toBe(height);
    return sum;
  });
};
const total = (panel: number[]): number => panel.reduce((a, b) => a + b, 0);

test('IC: gradiente en sedestación y aumento de líneas B en ocho sitios anterolaterales a los 15 minutos en decúbito', async ({ page }) => {
  // Dieciséis sitios en sedestación y ocho en decúbito. Tres clips de dos cuadros por sitio.
  test.setTimeout(patience(900_000));
  const errors = await boot(page);
  const seated = await measurePanel(page, PANEL, { pcwpMmHg: 26, position: 'sitting' });
  const supine = await measurePanel(page, FRONT, { pcwpMmHg: 26, position: 'supine', waitMin: 15 });
  const sitting = (u: number, z: number): number => seated[PANEL.findIndex((q) => q[0] === u && q[1] === z)];
  expect(FRONT).toHaveLength(8);
  expect(new Set(FRONT.map(([u, z]) => `${u},${z}`)).size).toBe(8);
  const paired = FRONT.map(([u, z]) => sitting(u, z));
  const tag = JSON.stringify({ seated: paired, supine });
  console.log(`POSTURA IC: ${tag}`);
  // sentado: de arriba abajo hay más líneas, y atrás más que delante (Mazzola 2021)
  for (const side of [-1, 1]) {
    expect(sitting(98 * side, 26), tag).toBeGreaterThan(sitting(98 * side, 54));
    expect(sitting(371 * side, -6), tag).toBeGreaterThan(sitting(98 * side, 54));
  }
  // simetría razonable entre los dos vértices: el modelo no tiene lado preferido
  expect(Math.abs(sitting(-98, 54) - sitting(98, 54)), tag).toBeLessThanOrEqual(3);
  expect(total(supine), tag).toBeGreaterThan(total(paired));
  expect(errors).toEqual([]);
});

test('IC: a las seis horas de acostarlo, las zonas de delante no se han secado', async ({ page }) => {
  test.setTimeout(patience(600_000));
  const errors = await boot(page);
  const seated = await measurePanel(page, FRONT, { pcwpMmHg: 26, position: 'sitting' });
  await measurePanel(page, [], { pcwpMmHg: 26, position: 'supine', waitMin: 15 });
  const sixHours = await measurePanel(page, FRONT, { pcwpMmHg: 26, position: 'supine', waitMin: 345 });
  const tag = JSON.stringify({ seated, sixHours });
  console.log(`POSTURA IC, 6 h: ${tag}`);
  expect(total(sixHours), tag).toBeGreaterThanOrEqual(total(seated));
  expect(errors).toEqual([]);
});

test('IC: el derrame va muy por detrás del agua', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await boot(page);
  const r = await page.evaluate((sites) => {
    const t = window.__lusTest!;
    const sim = t.sim();
    const mando = { control: { kind: 'pcwp' as const, mmHg: 26 }, phenotype: 'hfref' as const, rapMmHg: 10 };
    const medir = (): Record<string, number> => {
      const out: Record<string, number> = {};
      for (const [k, u, z] of sites) {
        t.goToPleura(u, z);
        out[k] = t.bLineClip({ frames: 2 }).clip.count;
      }
      return out;
    };
    // el derrame del paciente 2, sentado: el líquido se ve en la base posterior y las líneas B siguen ahí
    sim.patient.position = 'sitting';
    t.setLungLesions({ effusion: { rightMl: 350, leftMl: 170 } }, 'sitting');
    t.setHeartFailure(mando, { equilibrate: true });
    const before = medir();
    const fluidMm = sim.scene.lungFill.fill.maxFluid;
    const effusion0 = { ...sim.patient.lesions!.effusion! };
    // y con el mando descongestionado, el agua se va en horas y el derrame no
    t.setHeartFailure({ ...mando, control: { kind: 'pcwp', mmHg: 18 } }, { equilibrate: false, waitMin: 360 });
    const after = medir();
    return { before, after, fluidMm, effusion0, effusion6h: { ...sim.patient.lesions!.effusion! } };
  }, SITIOS);
  const tag = JSON.stringify(r);
  console.log(`DERRAME IC: ${tag}`);
  // el derrame ocupa la base posterior sin borrar las líneas B de las zonas de encima
  expect(r.fluidMm, tag).toBeGreaterThan(10);
  expect(r.before['base anterior derecha'], tag).toBeGreaterThan(0);
  // seis horas de diurético: las líneas B caen mucho y el derrame apenas (τ 3,6 veces mayor)
  expect(total(Object.values(r.after)), tag).toBeLessThan(total(Object.values(r.before)) / 2);
  expect(r.effusion6h.rightMl, tag).toBeGreaterThan(r.effusion0.rightMl * 0.7);
  expect(r.effusion6h.rightMl, tag).toBeLessThan(r.effusion0.rightMl);
  expect(errors).toEqual([]);
});
