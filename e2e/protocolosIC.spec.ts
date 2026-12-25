import { expect, test, type Page } from '@playwright/test';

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

test('protocolos de IC: la presión de llenado mueve el puntaje medido sobre la señal; el panel dibuja el mapa', async ({ page }) => {
  // 15 min: 6,2–6,6 min en los corredores habituales del CI y 9,9–10 en uno 1,6 veces más lento, que agotaba los 10 de antes
  test.setTimeout(900_000);
  const errors = await boot(page);
  const r = await page.evaluate(() => {
    const t = window.__lusTest!;
    const out: Record<string, { evlwi: number; total: number; flags: string[] }> = {};
    for (const [k, mmHg, ph] of [
      ['bajo la bisagra', 12, 'hfpef'],
      ['sobre la bisagra', 30, 'hfref'],
    ] as const) {
      const ev = t.setHeartFailure({ control: { kind: 'pcwp', mmHg }, phenotype: ph, rapMmHg: 8 });
      const z = t.protocolSweep('zones8count', { frames: 2 });
      out[k] = { evlwi: ev.now, total: z.total, flags: z.flags };
    }
    t.setHeartFailure(null);
    return out;
  });
  const tag = JSON.stringify(r);
  console.log(`PROTOCOLOS IC: ${tag}`);
  expect(r['bajo la bisagra'].total, tag).toBeLessThanOrEqual(1);
  expect(r['sobre la bisagra'].total, tag).toBeGreaterThanOrEqual(6);
  expect(r['sobre la bisagra'].evlwi, tag).toBeGreaterThan(r['bajo la bisagra'].evlwi);

  // el cajón: se carga al abrirlo, aplica el mando y mide la verdad del modelo del protocolo de 4 sitios de estrés
  await page.locator('#settings-toggle').click();
  await page.getByRole('button', { name: /^Docente/ }).click();
  const teacher = page.getByRole('dialog', { name: 'Docente' });
  await expect(teacher.getByRole('heading', { name: 'Docente' })).toBeFocused({ timeout: 60_000 });
  await teacher.getByRole('combobox', { name: 'Zonas que se miden' }).selectOption('stress4');
  await teacher.getByRole('button', { name: 'Aplicar en equilibrio' }).click();
  // el equilibrio se dice con su postura (enmienda de la decisión 59)
  await expect(teacher).toContainText(/EVLWI \d+,\d mL\/kg · \d+ min desde el cambio\s*En equilibrio, acostado: \d+,\d mL\/kg/);
  await teacher.getByRole('button', { name: 'Medir la verdad del modelo' }).click();
  await expect(teacher).toContainText('La misma física y el mismo detector', { timeout: 120_000 });
  await expect(teacher.locator('.totals')).toContainText(/Modelo.*Total/);
  await expect(teacher.locator('svg.hf-map rect')).toHaveCount(2 * 4);
  // el trazo de 1,8 px de los iconos no llega a las letras del mapa: las emborronaba
  await expect(teacher.locator('svg.hf-map text').first()).toHaveCSS('stroke', 'none');
  await expect(teacher).toContainText('No hay una conversión validada');
  // las bandas gradúan la congestión: con el mando puesto se leen; sin él no se aplican, y se dice
  await expect(teacher.locator('.totals')).toContainText('sin congestión (0–1)');
  await expect(teacher.locator('.flags')).not.toContainText('aquí no se aplican');
  await teacher.getByRole('button', { name: 'Agua normal' }).click();
  await teacher.getByRole('button', { name: 'Medir la verdad del modelo' }).click();
  // la columna del modelo, ya medida y sin banda
  await expect(teacher.locator('.totals tr').nth(1).locator('td').last()).toHaveText(/^\d+$/, { timeout: 120_000 });
  await expect(teacher.locator('.flags')).toContainText('son de pacientes con insuficiencia cardiaca: aquí no se aplican');
  // el protocolo elegido son las zonas del examen
  await expect(page.locator('#exam-progress')).toHaveText('0 de 4 zonas');
  // y se vuelve por donde se vino
  await teacher.getByRole('button', { name: 'Volver a Ajustes' }).click();
  await expect(page.getByRole('dialog', { name: 'Ajustes' })).toBeVisible();
  await expect(teacher).toBeHidden();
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
/**
 * Los dos lados, de delante atrás y de arriba abajo (los cuatro primeros de cada lado, por delante de la axilar media): el cambio al
 * acostarse es un 16 % del total, menos que lo que oscila un clip de un sitio, así que se promedian tres.
 */
const PANEL = [-1, 1].flatMap((side) =>
  [
    [98, 54],
    [98, 26],
    [180, 50],
    [216, 20],
    [300, 40],
    [300, 10],
    [371, 40],
    [371, -6],
  ].map(([u, z]) => [side * u, z] as const),
);

test('IC: la postura mueve las líneas B (y el derrame va muy por detrás del agua)', async ({ page }) => {
  // cuatro sitios en cinco estados: en el CI por software cada medida cuesta como un sitio del barrido de arriba
  test.setTimeout(900_000);
  const errors = await boot(page);
  const r = await page.evaluate(
    ([sitios, panel]) => {
      const t = window.__lusTest!;
      const sim = t.sim();
      const mando = { control: { kind: 'pcwp' as const, mmHg: 26 }, phenotype: 'hfref' as const, rapMmHg: 10 };
      const medir = (): Record<string, number> => {
        const out: Record<string, number> = {};
        for (const [k, u, z] of sitios) {
          t.goToPleura(u, z);
          out[k] = t.bLineClip({ frames: 2 }).clip.count;
        }
        return out;
      };
      // cada sitio del panel, la media de tres clips en fases distintas de la respiración
      const medirPanel = (): number[] =>
        panel.map(([u, z]) => {
          t.goToPleura(u, z);
          let sum = 0;
          for (let i = 0; i < 3; i++) {
            t.advance(1.1);
            sum += t.bLineClip({ frames: 2 }).clip.count / 3;
          }
          return sum;
        });
      const estados: Record<string, Record<string, number>> = {};
      sim.patient.position = 'sitting';
      t.setLungLesions(null, 'sitting');
      t.setHeartFailure(mando, { equilibrate: true });
      estados.sentado = medir();
      const panelSentado = medirPanel();
      sim.patient.position = 'supine';
      t.setHeartFailure(mando, { equilibrate: false, waitMin: 15 });
      estados['supino 15 min'] = medir();
      const panelSupino = medirPanel();
      t.setHeartFailure(mando, { equilibrate: false, waitMin: 345 });
      const panelSeisHoras = medirPanel();
      // el derrame del paciente 2, sentado: el líquido se ve en la base posterior y las líneas B siguen ahí
      sim.patient.position = 'sitting';
      t.setLungLesions({ effusion: { rightMl: 350, leftMl: 170 } }, 'sitting');
      t.setHeartFailure(mando, { equilibrate: true });
      estados['con derrame'] = medir();
      const liquidoMm = sim.scene.lungFill.fill.maxFluid;
      const derrame0 = { ...sim.patient.lesions!.effusion! };
      // y con el mando descongestionado, el agua se va en horas y el derrame no
      t.setHeartFailure({ ...mando, control: { kind: 'pcwp', mmHg: 18 } }, { equilibrate: false, waitMin: 360 });
      estados['6 h después del diurético'] = medir();
      const derrame6h = { ...sim.patient.lesions!.effusion! };
      t.setHeartFailure(null);
      t.setLungLesions(null, 'supine');
      return { estados, panelSentado, panelSupino, panelSeisHoras, liquidoMm, derrame0, derrame6h };
    },
    [SITIOS, PANEL] as const,
  );
  const tag = JSON.stringify(r);
  console.log(`POSTURA IC: ${tag}`);
  const suma = (k: string): number => Object.values(r.estados[k]).reduce((a, b) => a + b, 0);
  const total = (panel: number[]): number => panel.reduce((a, b) => a + b, 0);
  const sitting = (u: number, z: number): number => r.panelSentado[PANEL.findIndex((q) => q[0] === u && q[1] === z)];
  // sentado: de arriba abajo hay más líneas, y atrás más que delante (Mazzola 2021)
  for (const side of [-1, 1]) {
    expect(sitting(98 * side, 26), tag).toBeGreaterThan(sitting(98 * side, 54));
    expect(sitting(371 * side, -6), tag).toBeGreaterThan(sitting(98 * side, 54));
  }
  // simetría razonable entre los dos vértices: el modelo no tiene lado preferido
  expect(Math.abs(sitting(-98, 54) - sitting(98, 54)), tag).toBeLessThanOrEqual(3);
  // al acostarlo hay más líneas en un cuarto de hora (55,9 → 64,9 de media de ocho corridas con GPU real, y la menor diferencia, 8,0), y a
  // las horas las de delante no se han secado (16,9 → 22,0)
  expect(total(r.panelSupino), tag).toBeGreaterThan(total(r.panelSentado));
  const front = (panel: number[]): number => total(panel.filter((_, i) => i % 8 < 4));
  expect(front(r.panelSeisHoras), tag).toBeGreaterThanOrEqual(front(r.panelSentado));
  // el derrame ocupa la base posterior sin borrar las líneas B de las zonas de encima
  expect(r.liquidoMm, tag).toBeGreaterThan(10);
  expect(r.estados['con derrame']['base anterior derecha'], tag).toBeGreaterThan(0);
  // seis horas de diurético: las líneas B caen mucho y el derrame apenas (τ 3,6 veces mayor)
  expect(suma('6 h después del diurético'), tag).toBeLessThan(suma('con derrame') / 2);
  expect(r.derrame6h.rightMl, tag).toBeGreaterThan(r.derrame0.rightMl * 0.7);
  expect(r.derrame6h.rightMl, tag).toBeLessThan(r.derrame0.rightMl);
  expect(errors).toEqual([]);
});
