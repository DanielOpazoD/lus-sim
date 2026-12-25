import { expect, test, type Page } from '@playwright/test';
import type { LungLesions } from '../src/physiology/lungLesions';

/**
 * Las lesiones del pulmón en la GPU (obra «motor de imagen»): consolidación, derrame y fibrosis (`physiology/lungLesions.ts`).
 *  - el mismo cuadro dibujado otra vez es bit a bit el mismo, con lesiones y sin ellas, en la mirada 0 y en las dirigidas: la GPU de
 *    Apple deja muestras al azar, sin ningún error, cuando el programa de la pasada B crece demasiado;
 *  - quitar una lesión devuelve la imagen de antes, bit a bit;
 *  - los gemelos: la clasificación del volumen, la transmisión y la superficie del aire de cada línea, con cada lesión;
 *  - lo que emerge: sin líneas A bajo la consolidación, tejido casi isoecoico con el hígado, líquido negro que abre la ventana.
 */
type Case = { id: string; at: [u: number, z: number, yaw?: number]; position?: 'supine' | 'sitting'; lesions: LungLesions };

const LOBAR: LungLesions = {
  consolidations: [{ u: -300, z: 5, radiusUMm: 95, radiusZMm: 60, thicknessMm: 48, lobe: 'lower' }],
};
const CASES: Case[] = [
  { id: 'lobar', at: [-271, 28], lesions: LOBAR },
  { id: 'lobar, transversal', at: [-271, 20, Math.PI / 2], lesions: LOBAR },
  { id: 'subpleural', at: [-216, 42], lesions: { consolidations: [{ u: -218, z: 40, radiusUMm: 22, radiusZMm: 16, thicknessMm: 18 }] } },
  {
    id: 'atelectasia con derrame',
    at: [-271, 10],
    lesions: {
      consolidations: [{ u: -300, z: -5, radiusUMm: 100, radiusZMm: 50, thicknessMm: 40, bronchialAir: 0, haloGas: 0.7 }],
      effusion: { rightMl: 700, leftMl: 0 },
    },
  },
  { id: 'derrame acostado', at: [-271, 0], lesions: { effusion: { rightMl: 500, leftMl: 240 } } },
  { id: 'derrame sentado', at: [-300, 0], position: 'sitting', lesions: { effusion: { rightMl: 500, leftMl: 240 } } },
  { id: 'derrame izquierdo', at: [271, 0], lesions: { effusion: { rightMl: 0, leftMl: 500 } } },
  {
    id: 'fibrosis',
    at: [-345, 13],
    position: 'sitting',
    lesions: { fibrosis: [{ u: -330, z: 10, radiusUMm: 120, radiusZMm: 90, severity: 0.8, gas: 0.58 }] },
  },
];

async function boot(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    if (m.type() === 'warning' && /WebGL: INVALID|GL_INVALID/.test(m.text())) errors.push(`warning: ${m.text()}`);
  });
  // la base derecha y la izquierda, lejos del corazón: sin su horneado (decisión 49)
  await page.goto('/?e2e=1&corazon=0');
  await expect(page.locator('#status')).toContainText(/\d+ fps/, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 60_000 }).toBe('object');
  return errors;
}

const place = (page: Page, c: Case): Promise<void> =>
  page.evaluate((c) => {
    const t = window.__lusTest!;
    t.setLungLesions(c.lesions, c.position ?? 'supine');
    t.goToPleura(...c.at);
    t.advance(1.3);
  }, c);

test('el mismo cuadro sale bit a bit igual, y quitar la lesión devuelve la imagen de antes', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = await boot(page);
  const out = await page.evaluate(
    ({ lobar, mixed }) => {
      const t = window.__lusTest!;
      const rows: { id: string; compound: boolean; changed: number; maxDiff: number; samples: number }[] = [];
      for (const [id, gas, lesions] of [
        ['normal', null, null],
        ['edema', 0.5, null],
        ['consolidación', null, lobar],
        ['atelectasia con derrame', null, mixed],
      ] as const) {
        t.setLungGas(gas);
        t.setLungLesions(lesions);
        for (const [u, z] of [
          [-98, 60],
          [-271, 10],
          [-345, 13],
        ]) {
          t.goToPleura(u, z);
          t.advance(0.1);
          for (const compound of [false, true]) rows.push({ id: `${id} (${u}, ${z})`, compound, ...t.frameRepeat({ compound, times: 3 }) });
        }
      }
      // poner una lesión y quitarla: el cuadro de antes
      t.setLungGas(null);
      t.setLungLesions(null);
      t.goToPleura(-271, 10);
      t.setCompound(false);
      t.advance(0.1);
      const sim = t.sim() as unknown as { render(): void; renderer: { frameCount: number; readEnvelope(): { data: Float32Array } } };
      const shot = (): Float32Array => {
        sim.renderer.frameCount = 1000;
        sim.render();
        return sim.renderer.readEnvelope().data;
      };
      const diff = (a: Float32Array, b: Float32Array): number => a.reduce((n, x, i) => n + (x !== b[i] ? 1 : 0), 0);
      const before = shot();
      t.setLungLesions(lobar);
      const withLesion = diff(before, shot());
      t.setLungLesions(null);
      const removed = diff(before, shot());
      t.setLungLesions({ consolidations: [], fibrosis: [], effusion: { rightMl: 0, leftMl: 0 } });
      const empty = diff(before, shot());
      t.setLungLesions(null);
      return { rows, withLesion, removed, empty, samples: before.length };
    },
    { lobar: LOBAR, mixed: CASES[3].lesions },
  );
  for (const r of out.rows) expect(r.changed, JSON.stringify(r)).toBe(0);
  expect(out.rows[0].samples).toBeGreaterThan(50_000);
  expect(out.withLesion).toBeGreaterThan(0.1 * out.samples);
  expect(out.removed).toBe(0);
  expect(out.empty).toBe(0);
  expect(errors).toEqual([]);
});

test('el código de las lesiones se descarga con el primer paciente que trae una, y la imagen cambia sola', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await boot(page);
  const state = () =>
    page.evaluate(() => {
      const s = window.__lusTest!.sim() as unknown as { scene: { lungFill: { fill: { maxAirless: number; maxFluid: number } } } };
      return s.scene.lungFill.fill;
    });
  expect(await state()).toMatchObject({ maxAirless: 0, maxFluid: 0 });
  // como lo escribe un caso: en el paciente, sin gancho
  await page.evaluate((lesions) => {
    const s = window.__lusTest!.sim() as unknown as { patient: { lesions?: unknown } };
    s.patient.lesions = lesions;
  }, CASES[3].lesions);
  await expect.poll(async () => (await state()).maxAirless, { timeout: 15_000 }).toBeGreaterThan(20);
  expect((await state()).maxFluid).toBeGreaterThan(5);
  expect(errors).toEqual([]);
});

test('los gemelos con cada lesión: el volumen, la transmisión y la superficie del aire de cada línea', async ({ page }) => {
  test.setTimeout(400_000);
  const errors = await boot(page);
  const seen = { pleura: 0, fluid: 0, airless: 0 };
  let normalOff = 0;
  let lines = 0;
  for (const c of CASES) {
    await place(page, c);
    const r = await page.evaluate(() => {
      const t = window.__lusTest!;
      return {
        surface: t.surfaceEquivalence(),
        vol: t.volumeEquivalence(60_000), // con 20 000, solo unos 9 caían en la lesión más pequeña
        tr: t.transmissionParity({ every: 8, compound: false }),
      };
    });
    const s = `${c.id}: ${JSON.stringify(r.surface)}`;
    console.log(`LESIONES ${s}`);
    expect(r.surface.kindMismatch, s).toBe(0);
    // la bisección de A0: 16 pasos de un segmento
    expect(r.surface.depthMaxErrMm, s).toBeLessThan(0.03);
    expect(r.surface.glowMaxErr, s).toBeLessThan(2e-3);
    expect(r.surface.insideMaxErrMm, s).toBeLessThan(0.02);
    expect(r.surface.lossMaxErr, s).toBeLessThan(2e-3);
    seen.pleura += r.surface.pleura;
    seen.fluid += r.surface.fluid;
    seen.airless += r.surface.airless;
    normalOff += r.surface.normalMismatch;
    lines += r.surface.lines;
    const v = `${c.id}: ${JSON.stringify(r.vol)}`;
    expect(r.vol.tissueAgreement, v).toBe(1);
    expect(r.vol.interfaceAgreement, v).toBe(1);
    expect(r.vol.interfaceDistanceMaxErr, v).toBeLessThan(0.02);
    expect(r.vol.boundaryDistanceMaxErr, v).toBeLessThan(0.02);
    // el volumen toca la lesión: si no, no la compara
    if (c.lesions.effusion) expect(r.vol.byTissue.PleuralFluid ?? 0, v).toBeGreaterThan(10);
    if (c.lesions.consolidations?.some((x) => x.radiusUMm > 50)) expect(r.vol.byTissue.AirlessLung ?? 0, v).toBeGreaterThan(10);
    const tr = `${c.id}: ${JSON.stringify(r.tr)}`;
    expect(r.tr.lines, tr).toBeGreaterThan(5);
    expect(r.tr.maxDiffDb, tr).toBeLessThan(0.01);
    expect(r.tr.look0Aperture!.drawnMaxPowerDiffDb, tr).toBeLessThan(0.005);
  }
  // los tres tipos de superficie han salido en las fotos comparadas
  const st = JSON.stringify({ seen, normalOff, lines });
  expect(seen.pleura, st).toBeGreaterThan(200);
  expect(seen.fluid, st).toBeGreaterThan(200);
  expect(seen.airless, st).toBeGreaterThan(200);
  // la normal bajo el líquido: en la esquina entre la pared y la cúpula elegir una u otra es un empate
  expect(normalOff, st).toBeLessThan(0.01 * lines);
  expect(errors).toEqual([]);
});

test('lo que emerge: consolidación sin líneas A y casi isoecoica con el hígado; líquido negro, que abre la ventana', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = await boot(page);
  const r = await page.evaluate((lobar) => {
    const t = window.__lusTest!;
    const at = (u: number, z: number, lesions: Parameters<typeof t.setLungLesions>[0], position: 'supine' | 'sitting' = 'supine') => {
      t.setLungLesions(lesions, position);
      t.goToPleura(u, z);
      t.advance(1.3);
    };
    at(-271, 28, null);
    const normal = t.surfaceSeries();
    at(-271, 28, lobar);
    const lob = t.surfaceSeries();
    // el gris del tejido, sin los focos del broncograma, y el del hígado de la misma imagen a la misma profundidad
    const depth = { fromMm: 25, toMm: 60 };
    at(-271, 28, { consolidations: lobar.consolidations!.map((c) => ({ ...c, bronchialAir: 0 })) });
    const airless = t.tissueLevel({ tissue: 'AirlessLung', ...depth });
    const liver = t.tissueLevel({ tissue: 'Liver', ...depth });
    // el hígado a través de la cortina del pulmón y, con el derrame, a través del líquido
    const deep = { tissue: 'Liver', fromMm: 60, toMm: 100 } as const;
    at(-271, -10, null);
    const plain = t.tissueLevel(deep);
    at(-271, -10, { effusion: { rightMl: 1100, leftMl: 0 } });
    const behind = t.tissueLevel(deep);
    const fluid = t.tissueLevel({ tissue: 'PleuralFluid', fromMm: 25, toMm: 60, insetMm: 2 });
    t.setLungLesions(null, 'supine');
    return { normal, lob, airless, liver, plain, behind, fluid };
  }, LOBAR);
  const tag = JSON.stringify(r);
  console.log(`LESIONES niveles ${tag}`);
  // la línea A: destaca en el pulmón normal y no existe bajo la frontera en jirones
  expect(r.normal.pleura.lines, tag).toBeGreaterThan(60);
  // 11 dB sobre el campo de al lado (GPU real). El límite era 15, con 23 medidos: el campo sube 8 dB (hace de espejo de la pared,
  // `SLIDING_DB`) y la réplica baja 6 (R_t con la pérdida del resonador). Sigue lejos de la frontera en jirones, que da 0
  expect(r.normal.pleura.replicaDb, tag).toBeGreaterThan(8);
  expect(r.lob.airless.lines, tag).toBeGreaterThan(40);
  expect(r.lob.airless.replicaDb, tag).toBeLessThan(4);
  expect(r.airless.samples, tag).toBeGreaterThan(300);
  expect(Math.abs(r.airless.compensatedDb - r.liver.compensatedDb), tag).toBeLessThan(3.5);
  expect(r.fluid.samples, tag).toBeGreaterThan(300);
  expect(r.fluid.db, tag).toBeLessThan(r.airless.db - 15);
  // el derrame abre la ventana a lo que la cortina tapaba
  expect(r.behind.db - r.plain.db, tag).toBeGreaterThan(6);
  expect(errors).toEqual([]);
});

test('la fibrosis da las mismas líneas B sentado y acostado; su pleura se rompe y el pulmón de alrededor no cambia', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = await boot(page);
  const out = await page.evaluate((lesions) => {
    const t = window.__lusTest!;
    const clip = (position: 'supine' | 'sitting', u: number, z: number) => {
      t.setLungLesions(lesions, position);
      t.goToPleura(u, z);
      return t.bLineClip({ frames: 3, intervalS: 0.5 }).counts;
    };
    const r = { sitting: [] as number[], supine: [] as number[], healthy: [] as number[] };
    for (const [u, z] of [
      [-345, 13],
      [-345, -13],
      [-300, 30],
    ]) {
      r.sitting.push(...clip('sitting', u, z));
      r.supine.push(...clip('supine', u, z));
    }
    r.healthy.push(...clip('supine', -98, 60));
    t.setLungLesions(null, 'supine');
    return r;
  }, CASES[7].lesions);
  const tag = JSON.stringify(out);
  console.log(`LESIONES fibrosis ${tag}`);
  const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
  expect(mean(out.sitting), tag).toBeGreaterThan(1.5);
  expect(Math.abs(mean(out.sitting) - mean(out.supine)), tag).toBeLessThan(1);
  expect(Math.max(...out.healthy), tag).toBe(0);
  expect(errors).toEqual([]);
});
