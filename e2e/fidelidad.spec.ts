import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { FidelityBenchReport } from '../src/app/fidelityBench';
import { GREY_KNEE } from '../src/ultrasound/greyMap';
import { LUNG_PRESET } from '../src/ultrasound/lungPreset';
import { PLEURA_RT_RANGE } from '../src/ultrasound/pleura';
import { compareToReference, simValuesOf, type StratumMetric } from '../src/measure/fidelity/compare';
import { patience } from './support/software';

/**
 * Banco de fidelidad, lado del simulador (decisión 21; `docs/knowledge/reference-images.md` §3): la imagen MOSTRADA (el
 * gris de 8 bits del lienzo) en los tres puntos de partida, en apnea espiratoria y en respiración tranquila, medida con
 * las mismas funciones que los clips reales (`src/measure/fidelity/`), con la geometría verdadera y con la detectada. Aquí no
 * se compara con la referencia (ciclo 3b): se exige que el detector automático vea lo que el simulador sabe, y el informe con
 * las métricas, su censura y los niveles en dB se adjunta al resultado de Playwright (`fidelidad-<punto>.json`).
 *
 * Referencia histórica medida el 27-09-2026 sobre main 9f9fd9f (K = 55 dB, R_t = 0,3, ganancia −21 dB) con GPU real
 * (Apple M4, `LUS_E2E_GPU=1`), 30 cuadros a 30 cps (los mismos rangos que la decisión 21):
 *  - la pleura detectada, a −0,11…−0,17 mm del cruce del gemelo de A0 (la peor, 0,24 mm) en todas las columnas;
 *  - las líneas A de orden 2 y 3 a +0,11…+0,34 mm de k veces la línea pleural mostrada (F-T01 pide ±0,5 mm) y a
 *    −0,17…−0,32 mm de k·D;
 *  - los núcleos de las sombras detectadas sobre líneas que cruzan hueso (94,2–100 %) y todas las sombras completas del
 *    simulador con núcleo cubiertas (salvo la parcial del borde del sector del BLUE inferior, 3 líneas);
 *  - el ápice detectado a 0,4–1,0 px del verdadero (8,1–13,7 px en el BLUE inferior, con los bordes del sector a oscuras) y el
 *    fondo detectado a 32,6–41,7 mm de los 120: el campo profundo es negro exacto (la envolvente, 6–7 dB bajo el negro);
 *  - σ temporal bajo la pleura: 3,3–4,6 grises respirando, 0,010–0,026 en apnea.
 */
async function openBench(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await page.goto('/?e2e=1&corazon=0');
  await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 120_000 }).toBe('object');
  return errors;
}

/**
 * Los estratos del banco de referencia (`npm run fidelity:ref`, decisión 21), si están: el informe sitúa cada métrica del
 * simulador frente a su p10–p90, sin afirmarlo (la calibración es del ciclo 3b).
 */
const REFERENCE = 'docs/reference-bank/reference-stats.json';
const strata: { pattern: string; probe: string; clips: string[]; subjects: string[]; metrics: Record<string, StratumMetric> }[] =
  existsSync(REFERENCE) ? (JSON.parse(readFileSync(REFERENCE, 'utf8')) as { strata: typeof strata }).strata : [];

/** Cuadros de cada pila y su intervalo: un segundo de vídeo a 30 cps (el modo M reconstruido, S1, y la coherencia, T2). */
const FRAMES = 30;
const FRAME_INTERVAL_S = 1 / 30;

for (const startPoint of ['blueUpper', 'blueLower', 'plaps'] as const)
  test(`banco de fidelidad en ${startPoint}: el detector encuentra la pleura, las líneas A y las sombras del simulador (informe adjunto)`, async ({
    page,
  }, testInfo) => {
    // 10 min: en el CI cada ventana tardó 2,0–5,1 min según el corredor (los corredores difieren hasta 2,5 veces; 02-10-2026,
    // PR #46: el BLUE superior agotó dos veces los 5 min de antes, con 4,0 en main), y 4,0–6,3 en main tras la decisión 36. El
    // hígado y el bazo (decisión 37) añaden su cuenta a la parte de la imagen bajo el diafragma: con SwiftShader en local,
    // alternando main y la rama (03-10-2026, carga 5–16), el BLUE inferior 2,4 / 2,7 min frente a 3,3 / 2,8 y el PLAPS 2,5 / 2,8
    // frente a 4,0 / 2,9 (×1,04–1,6); el costo por cuadro, +12–20 %. Con 7 min el BLUE inferior y el PLAPS agotaban el plazo en el
    // CI (PR #52). Con la pared viva (decisión 39) el BLUE inferior tardó 10,1 min en un corredor del CI (PR #55): 15 min, con el
    // trabajo del CI en 25. Las aserciones no cambian.
    test.setTimeout(patience(900_000));
    const errors = await openBench(page);
    const renderer = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      return ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'desconocida';
    });
    const reports = [];
    for (const respiration of ['apnea-expiratory', 'quiet'] as const) {
      const r = await page.evaluate((o) => window.__lusTest!.fidelity(o), {
        startPoint,
        respiration,
        frames: FRAMES,
        frameIntervalS: FRAME_INTERVAL_S,
      });
      reports.push(r);
      const c = r.coherence;
      const tag = `${startPoint}, ${respiration}: ${JSON.stringify({ geometry: r.geometry, coherence: c })}`;
      // el sector detectado desde la imagen, sin la verdad del simulador: los bordes, la piel y el ápice, que se extrapola 60 mm
      // por encima de la piel (el radio de la convexa). Con el detector de la decisión 36 (bordes simétricos sin soporte por
      // fuera y el ápice desde el arco de la piel), a ≤ 1,2 px y ≤ 0,15° en los tres puntos (GPU real), también en el BLUE
      // inferior en el centro del EIC4, donde la sombra de una costilla tapa el borde derecho (con el detector de la decisión 21:
      // 8–37 px y el borde derecho a 1,7–7,4° con la GPU real, 50 px con SwiftShader; por eso el punto estuvo en 51,3 mm entre
      // las decisiones 28 y 39). La guarda no se afloja: 25 px. El fondo no: el campo profundo es negro exacto y el sector
      // detectado acaba donde acaba lo encendido (33–42 mm de los 120). Con la geometría detectada, d_pl sale 0,1–0,6 mm más
      // larga en los puntos BLUE (la piel detectada, más honda); en el PLAPS puede salir 1,4 mm más corta: su pleura inclinada
      // cae en dos grupos de columnas y d_pl, su mediana, salta entre ellos (decisión 36). Queda en el informe (decisión 21).
      // Con la mano del operador encendida, como los clips (decisión 39): la decisión 45 ajusta la piel sobre lo encendido, no
      // sobre la máscara temporal, que la piel quieta bajo la sonda agujereaba
      // En el BLUE inferior respirando, en 5 de 60 fases el detector toma la sombra de la costilla por el borde y se va a 7–110 px, también con
      // la GPU real (2026-12-25). Es un fallo suyo, abierto: el límite no cambia y, en el CI, lo salva el reintento (decisión 75)
      expect(r.geometry.apexErrPx, tag).toBeLessThan(25);
      expect(Math.abs(r.geometry.thetaErrDeg.left), tag).toBeLessThan(4);
      expect(Math.abs(r.geometry.thetaErrDeg.right), tag).toBeLessThan(4);
      expect(Math.abs(r.geometry.rhoMinErrPx), tag).toBeLessThan(10);
      expect(Math.abs(r.detectedMetrics['dPl.mm'].median - r.metrics['dPl.mm'].median), tag).toBeLessThan(2);
      // la pleura del detector, a ±1 mm del cruce del gemelo de A0, en todas las columnas intercostales
      expect(c.pleura.columns, tag).toBeGreaterThan(50);
      expect(c.pleura.within1mm, tag).toBe(1);
      // la neblina no hierve (decisión 89): entre cuadros seguidos se parece a sí misma, como en los clips (0,96–0,99). Antes, 0,46–0,66
      if (respiration === 'quiet') expect(r.stack!.T2.subPleura.median, tag).toBeGreaterThan(0.8);
      // la línea A de orden 2 se ve y cae a 2 veces la línea pleural mostrada (F-T01: ±0,5 mm o un píxel) y a ±1 mm de 2·D del
      // gemelo. Con el R_t del simulador (0,05) cada orden cae ≈ 35 dB: el 3 queda bajo el campo, como en los clips del banco (una
      // línea A visible); se comprueba abajo con R_t en el borde de arriba de su rango
      const tol = Math.max(0.5, r.display.mmPerPx);
      const a2 = c.aLines.find((x) => x.k === 2)!;
      expect(a2.visible, `orden 2 (${tag})`).toBe(true);
      expect(Math.abs(a2.shownErrMm), `F-T01, orden 2 (${tag})`).toBeLessThanOrEqual(tol);
      expect(Math.abs(a2.cpuErrMm), `orden 2 frente a 2·D (${tag})`).toBeLessThanOrEqual(1);
      // las sombras: el núcleo de las detectadas sobre líneas que cruzan hueso, y cada sombra completa del simulador con
      // núcleo (≥ 5 líneas fuera de su penumbra) cubierta por el detector
      expect(c.shadows.detected.length, tag).toBeGreaterThanOrEqual(2);
      expect(c.shadows.coreOnBone, tag).toBeGreaterThanOrEqual(0.9);
      for (const s of c.shadows.simulated.filter((x) => x.coreLines >= 5)) expect(s.covered, tag).toBeGreaterThanOrEqual(0.9);
    }
    // frente a la referencia, estrato a estrato (convexa, lineal, sectorial): solo informa
    const comparison = reports.map((r) => ({
      respiration: r.respiration,
      strata: strata.map((g) => ({
        stratum: `${g.pattern}/${g.probe}`,
        clips: g.clips.length,
        subjects: g.subjects.length,
        rows: compareToReference(simValuesOf(r.metrics, r.stack), g.metrics),
      })),
    }));
    const file = testInfo.outputPath(`fidelidad-${startPoint}.json`);
    writeFileSync(file, JSON.stringify({ renderer, gpu: process.env.LUS_E2E_GPU === '1', reports, comparison }, null, 1));
    await testInfo.attach(`fidelidad-${startPoint}.json`, { path: file, contentType: 'application/json' });
    expect(errors).toEqual([]);
  });

/**
 * Las otras dos comprobaciones de cada punto, que no usan las pilas de arriba. Aparte desde la decisión 75: las cinco pilas en una prueba
 * tardaban de 9 a 13 min en el CI. La apnea y el deslizamiento, que se comparan entre sí, siguen juntos.
 */
for (const startPoint of ['blueUpper', 'blueLower', 'plaps'] as const)
  test(`serie de líneas A y deslizamiento en ${startPoint}: los órdenes 2 y 3 con más R_t, y la orilla de mar en el modo M`, async ({
    page,
  }) => {
    test.setTimeout(patience(600_000));
    const errors = await openBench(page);
    // F-T01 es geometría de la serie, no depende de R_t: con R_t en el borde de arriba de su rango (0,5, decisión 35) el orden
    // 3 se ve, y los órdenes 2 y 3 caen a k veces la línea pleural mostrada y a ±1 mm de k·D del gemelo
    const rtMax = await page.evaluate(
      ([o, rt]) => {
        const hooks = window.__lusTest!;
        hooks.calibrationOverride({ pleuraRt: rt });
        try {
          return hooks.fidelity(o);
        } finally {
          hooks.calibrationOverride(null);
        }
      },
      [
        { startPoint, respiration: 'apnea-expiratory' as const, frames: FRAMES, frameIntervalS: FRAME_INTERVAL_S },
        PLEURA_RT_RANGE[1],
      ] as const,
    );
    for (const k of [2, 3]) {
      const a = rtMax.coherence.aLines.find((x) => x.k === k)!;
      const tag = `${startPoint}, R_t ${PLEURA_RT_RANGE[1]}: ${JSON.stringify(rtMax.coherence.aLines)}`;
      expect(a.visible, `orden ${k} (${tag})`).toBe(true);
      expect(Math.abs(a.shownErrMm), `F-T01, orden ${k} (${tag})`).toBeLessThanOrEqual(Math.max(0.5, rtMax.display.mmPerPx));
      expect(Math.abs(a.cpuErrMm), `orden ${k} frente a k·D (${tag})`).toBeLessThanOrEqual(1);
    }
    // el modo M reconstruido distingue el deslizamiento (orilla de mar) de la apnea: σ temporal bajo la pleura, con la mano del
    // operador apagada (decisión 39): la mano mueve también la pared y la apnea tiembla, y con ella la cota dependía de la
    // realización (3,6–10,7 veces). Sin la mano, la apnea es un cuadro quieto (0,010–0,026 grises) y el deslizamiento solo, 10
    // veces más
    const [apneaQuiet, quietSlide] = await page.evaluate(
      (o) => {
        const hooks = window.__lusTest!;
        hooks.operator({ enabled: false });
        try {
          return [hooks.fidelity({ ...o, respiration: 'apnea-expiratory' }), hooks.fidelity({ ...o, respiration: 'quiet' })];
        } finally {
          hooks.operator(null);
        }
      },
      { startPoint, frames: FRAMES, frameIntervalS: FRAME_INTERVAL_S },
    );
    expect(quietSlide.stack!.S1.sigmaBelow, JSON.stringify([apneaQuiet.stack, quietSlide.stack])).toBeGreaterThan(
      10 * apneaQuiet.stack!.S1.sigmaBelow,
    );
    expect(errors).toEqual([]);
  });

/**
 * El detector del sector con la mano del operador encendida, en el PLAPS respirando (decisión 45; era la limitación
 * `sector-detector-moving-skin` de la decisión 39). Desde el instante fijo t = 60 s, con la semilla del operador fija, seis pilas
 * de 30 cuadros espaciadas 0,7 s a lo largo del ciclo: el borde de la piel detectado no se mueve con la mano, |rhoMinErrPx| ≤ 0,5
 * px en todas. Con la máscara temporal de antes la piel quieta bajo la sonda quedaba agujereada y se corría hasta 1,2 px en
 * estas seis (y de vez en cuando 4,8 px, con d_pl > 2 mm de la verdadera); con el arco sobre lo encendido, −0,24 a −0,30 px en
 * las seis con la GPU real, como sin la mano (03-10-2026).
 */
test('el detector del sector con la mano del operador, en el PLAPS respirando: la piel no se mueve', async ({ page }) => {
  test.setTimeout(patience(900_000));
  const errors = await openBench(page);
  const diffs = await page.evaluate(
    ({ frames, dt }) => {
      const h = window.__lusTest!;
      const sim = h.sim();
      const clock = sim.physiology.clock;
      const step = Math.round(60 / clock.dt);
      while (clock.step < step) sim.physiology.step();
      h.operator({ seed: 20261003 });
      const out: { diffMm: number; rhoMinErrPx: number | null }[] = [];
      try {
        for (let i = 0; i < 6; i++) {
          const r = h.fidelity({ startPoint: 'plaps', respiration: 'quiet', frames, frameIntervalS: dt, settleS: 0.7 });
          out.push({ diffMm: r.detectedMetrics['dPl.mm'].median - r.metrics['dPl.mm'].median, rhoMinErrPx: r.geometry.rhoMinErrPx });
        }
      } finally {
        h.operator(null);
      }
      return out;
    },
    { frames: FRAMES, dt: FRAME_INTERVAL_S },
  );
  console.log(`DETECTOR_MANO_JSON ${JSON.stringify(diffs)}`);
  for (const d of diffs) {
    expect(Math.abs(d.rhoMinErrPx ?? Number.POSITIVE_INFINITY), JSON.stringify(diffs)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(d.diffMm), JSON.stringify(diffs)).toBeLessThan(2);
  }
  expect(errors).toEqual([]);
});

/**
 * Las métricas que se declaran invariantes a la ganancia (decisión 21). Un cambio de ganancia es exactamente g → a·g + b en el
 * gris mostrado (la curva de grises es exponencial en el nivel: (1 + c)^(y + δ) = (1 + c)^δ·(1 + c)^y) SIN el codo que comprime los
 * ecos fuertes (`greyMap.ts`): la propiedad es de la curva, y el barrido la mide con el codo apagado
 * (`calibrationOverride({ greyKnee: 1 })`) alrededor de `SWEEP_GAIN_DB`, la ganancia con la que la pleura cabe sin él. Así lo que no se
 * recorta no debe cambiar más que el escalón de 8 bits y la detección (una fila o una columna): ±5 %. Lo recortado sale
 * censurado y no se compara. En la medición histórica del 27-09-2026, con preajuste −21 dB: neblina y campo profundo en el negro
 * a −30 dB, pleura en el blanco desde −15 dB (un 5 % de sus columnas) y fondo de las líneas A en el negro. Estos niveles no se
 * presuponen para otro preajuste: el barrido conserva sus desplazamientos y exige comparación a ±3 dB. N1–N3 no están: con el
 * suelo de la sombra en el negro dependen de la ganancia (la revisión de la PR #23 lo midió: N1 de 0,059 a 0,175 entre −31 y
 * −15 dB) y deben salir censuradas.
 */
const GAIN_INVARIANT = [
  'dPl.px',
  'M.wall',
  'M.haze',
  'M.deep',
  'N4',
  'P1',
  'P2.dPl',
  'P4.dPl',
  'A2.r2',
  'A2.r3',
  'A2.slopeLn',
  'T1.axial.dPl',
  'T1.lateral.dPl',
  'T1.sigmaOverProminence',
] as const;
// N4 necesita la línea A de orden 3, que con el R_t del simulador queda bajo el campo y no se exige; en su lugar entran A2 r₂ y la
// pendiente de ln r_k, que se miden sin censura a ±3 dB del centro (0,239–0,241 y −1,43…−1,42 en el BLUE superior con la GPU real)
/** Las que tienen que compararse (sin censura) a ±3 dB del centro del barrido: la prueba tiene dientes. */
const MUST_COMPARE = [
  'dPl.px',
  'M.wall',
  'M.haze',
  'A2.r2',
  'A2.slopeLn',
  'P1',
  'P4.dPl',
  'T1.axial.dPl',
  'T1.lateral.dPl',
  'T1.sigmaOverProminence',
] as const;
/**
 * El centro del barrido: 10 dB bajo el preajuste. Con el recorte duro que deja la curva sin codo, la línea pleural del preajuste
 * (6–8 dB sobre el blanco nominal) saldría recortada; a −20 dB queda a 1–4 dB del blanco, donde el barrido se midió siempre.
 */
const SWEEP_GAIN_DB = LUNG_PRESET.params.gainDb.value - 10;
const GAIN_OFFSETS_DB = [-9, -3, 0, 3, 6, 9] as const;
const GAINS = GAIN_OFFSETS_DB.map((offsetDb) => SWEEP_GAIN_DB + offsetDb);
const GAIN_TOLERANCE = 0.05;
/**
 * A −9 dB solo se mira qué sale censurado. Con las subbandas de la decisión 78 la neblina no tiene picos sueltos que asomen del negro: por
 * debajo de −25 dB los espacios entre costillas se ven como sombras y el detector del banco toma la costilla por la pleura (antes, de −31).
 */
const COMPARED_FROM_DB = -3;

test('barrido de ganancia sin el codo del mapa (−3…+9 dB): lo que se declara invariante lo es en el simulador, y N1–N3 con el suelo en el negro salen censuradas', async ({
  page,
}, testInfo) => {
  test.setTimeout(patience(300_000));
  const errors = await openBench(page);
  const runs: FidelityBenchReport[] = [];
  for (const gainDb of GAINS)
    runs.push(
      await page.evaluate((g) => {
        window.__lusTest!.calibrationOverride({ greyKnee: 1 });
        return window.__lusTest!.fidelity({ startPoint: 'blueUpper', respiration: 'apnea-expiratory', frames: 3, gainDb: g });
      }, gainDb),
    );
  // la ganancia llegó al equipo en cada corrida
  expect(runs.map((r) => r.display.gainDb)).toEqual([...GAINS]);
  expect(runs.every((r) => r.display.greyKnee === 1)).toBe(true);
  const ref = runs[GAIN_OFFSETS_DB.indexOf(0)].metrics;
  const table = GAIN_INVARIANT.map((k) => ({
    metric: k,
    byGain: runs.map((r, i) => ({ gainDb: GAINS[i], value: r.metrics[k]?.median ?? null, censored: r.metrics[k]?.censored ?? null })),
  }));
  const file = testInfo.outputPath('fidelidad-ganancia.json');
  writeFileSync(
    file,
    JSON.stringify(
      {
        sweepGainDb: SWEEP_GAIN_DB,
        gainOffsetsDb: GAIN_OFFSETS_DB,
        table,
        floorBased: ['N1', 'N2', 'N3'].map((k) => ({ metric: k, byGain: runs.map((r, i) => ({ gainDb: GAINS[i], ...r.metrics[k] })) })),
        clipped: [
          'levels.peaks.pleura.clippedHigh',
          'levels.peaks.aLine1.clippedHigh',
          'levels.floor.clippedLow',
          'levels.deep.clippedLow',
          'levels.wall.clippedLow',
        ].map((k) => ({ metric: k, byGain: runs.map((r, i) => ({ gainDb: GAINS[i], median: r.metrics[k]?.median })) })),
      },
      null,
      1,
    ),
  );
  await testInfo.attach('fidelidad-ganancia.json', { path: file, contentType: 'application/json' });
  const compared = new Set<string>();
  for (const row of table)
    for (const c of row.byGain) {
      const r0 = ref[row.metric];
      if (c.gainDb < SWEEP_GAIN_DB + COMPARED_FROM_DB) continue;
      if (c.censored || r0.censored || c.value === null || !Number.isFinite(r0.median)) continue;
      compared.add(`${row.metric}@${c.gainDb}`);
      expect(Math.abs(c.value - r0.median), `${row.metric} a ${c.gainDb} dB: ${JSON.stringify(row.byGain)}`).toBeLessThanOrEqual(
        GAIN_TOLERANCE * Math.max(1, Math.abs(r0.median)),
      );
    }
  for (const g of [SWEEP_GAIN_DB - 3, SWEEP_GAIN_DB + 3])
    for (const k of MUST_COMPARE) expect(compared.has(`${k}@${g}`), `${k} a ${g} dB: ${JSON.stringify(table)}`).toBe(true);
  // con el suelo de la sombra en el gris 0, N1–N3 no son medidas en ninguna ganancia del barrido; el campo profundo, con la mayoría de sus
  // píxeles en el negro 3 dB por debajo del centro, da M como cota inferior, y en el centro ya se mide: la neblina subió 8 dB (`SLIDING_DB`) y
  // dejó de estar en el negro. A −9 dB todo él es negro y la pleura no siempre se halla: censurada, sin más
  for (const r of runs) for (const k of ['N1', 'N2', 'N3']) expect(r.metrics[k].censored, `${k} a ${r.display.gainDb} dB`).not.toBeNull();
  expect(runs[0].metrics['M.deep'].censored).not.toBeNull();
  expect(runs[GAIN_OFFSETS_DB.indexOf(-3)].metrics['M.deep'].censored).toBe('lower');
  expect(ref['M.deep'].censored).toBeNull();
  // y la imagen que se ve, con el preajuste y su codo: nada de lo que se compara con los clips sale recortado
  const preset = await page.evaluate(() => {
    window.__lusTest!.calibrationOverride(null);
    return window.__lusTest!.fidelity({ startPoint: 'blueUpper', respiration: 'apnea-expiratory', frames: 3 });
  });
  expect(preset.display.gainDb).toBe(LUNG_PRESET.params.gainDb.value);
  expect(preset.display.greyKnee).toBe(GREY_KNEE);
  for (const k of [...MUST_COMPARE, 'M.deep']) expect(preset.metrics[k].censored, `${k} con el preajuste`).toBeNull();
  expect(errors).toEqual([]);
});
