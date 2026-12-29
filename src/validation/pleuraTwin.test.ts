// @tier slow
import { beforeAll, describe, expect, it } from 'vitest';
import { lungFillAt, lungInflammationAt, type LungFill } from '../anatomy/organs/lungFill';
import { tableGas } from '../anatomy/organs/subpleuralTraps';
import { wallArc } from '../anatomy/organs/wall';
import { polarFrame } from '../app/bLineClip';
import { observeAt } from '../app/heartFailure';
import { locateProbe } from '../app/probeLocation';
import { START_POINTS } from '../app/startPoints';
import { ARDS_52, FIBROSIS_74, ardsLesions, fibrosisLesions } from '../cases/lesions';
import { blueState, type BluePointId } from '../lus/blue';
import { siteScore, type SiteObservation } from '../lus/protocols';
import { clipBLines, detectBLines } from '../measure/bLines';
import { frameMetrics } from '../measure/fidelity/metrics';
import { detectStructures } from '../measure/fidelity/structures';
import { clipSolid, detectSolid } from '../measure/lungSolid';
import { pleuralSliding } from '../measure/pleuralSliding';
import { sparedQuad, subpleuralQuad } from '../physiology/lungAeration';
import { pointOnLine } from '../probe/probe';
import { CLUTTER } from '../ultrasound/clutter';
import { greyOfLevel } from '../ultrasound/greyMap';
import { shardLight } from '../ultrasound/lungSurface';
import { DEFAULT_BMODE } from '../ultrasound/renderer';
import { CONVEX_C35_PROFILE } from '../ultrasound/transducerProfile';
import { chestView, longitudinalPose, scanLine } from './support/chestView';
import { lesionScene, pleuralPoint } from './support/lesionScene';
import { PLEURA_RT, SLIDING_DB, SLIDING_EFOLD_MM, WALL_COPY_FACE_GAIN_RANGE, edgeWidth1090Mm } from '../ultrasound/pleura';
import {
  LINES,
  HALF,
  RC,
  halfPeakWidth,
  type PleuraTwinOpts,
  envAt,
  greyAt,
  levelDbAt,
  liverReference,
  median,
  pearson,
  pleuraLateral,
  simulatePleura,
  thetaOf,
  type PleuraTwinOut,
} from './support/pleuraTwin';

/**
 * Gemelo B → C → D → G de la pleura parietal y la cortina (decisión 61, `support/pleuraTwin.ts`): las métricas
 * de aceptación del banco de GPU (spec §4, `docs/fidelity/README.md`) sobre una pared plana del adulto de
 * referencia con las funciones de producción. Antes de la decisión 61 la cortina era el espejo del diafragma:
 * bajo la pleura no había eco de la pleura parietal, ni neblina (el camino reflejado volvía a la pared y salía
 * al gel: negro) y las líneas A eran tres gaussianas de 1,2 mm.
 *
 * Las primeras pruebas conservan el mapa de grises histórico. La decisión 105 añade el preajuste pulmonar y
 * verifica el medidor de la aplicación con el sector completo y los cortes del mapa de lesiones.
 */
const deg = Math.PI / 180;
const central = [...Array(LINES).keys()].filter((u) => Math.abs(thetaOf(u)) <= 15 * deg);
const hazeLines = [...Array(LINES).keys()].filter((u) => Math.abs(thetaOf(u)) <= 25 * deg);

let liver = 1;
let full: PleuraTwinOut;
beforeAll(() => {
  liver = liverReference(1);
  full = simulatePleura({ edgeMm: -Infinity, seed: 1 });
}, 600_000);

/** Valores de `f(línea, r)` en [D + a, D·k + b] de las líneas `lines`. */
function band(
  o: PleuraTwinOut,
  lines: readonly number[],
  lo: (D: number) => number,
  hi: (D: number) => number,
  f: (u: number, r: number) => number,
): number[] {
  const out: number[] = [];
  for (const u of lines) {
    const D = o.D[u];
    for (let r = lo(D); r <= hi(D); r += o.dr) out.push(f(u, r));
  }
  return out;
}

describe('gemelo de la cortina: la imagen bajo la pleura parietal (decisión 61)', () => {
  it('solo en el mapa histórico, la línea pleural satura ≥ 0,8 mm (mediana) a 0–15° (la más brillante de la imagen) y se apaga a 30°', () => {
    // decisión 69: la mediana, y no el mínimo, porque la rugosidad de la pleura cambia de un punto a otro; donde es más rugosa
    // la línea sigue, más fina: nunca falta
    const widths = central.map((u) => {
      let w = 0;
      for (let r = full.D[u] - 3; r <= full.D[u] + 3; r += 0.02) if (greyAt(envAt(full, u, r), r, liver) >= 250) w += 0.02;
      return w;
    });
    // Esta saturación pertenece al banco antiguo con el hígado a gris 100. El preajuste actual se mide aparte.
    expect(median(widths)).toBeGreaterThanOrEqual(0.8);
    expect(Math.min(...widths)).toBeGreaterThan(0.3);
    const edge = [...Array(LINES).keys()].filter((u) => Math.abs(Math.abs(thetaOf(u)) - 30 * deg) < 0.4 * deg);
    for (const u of edge) {
      let pk = 0;
      for (let r = full.D[u] - 3; r <= full.D[u] + 3; r += 0.02) pk = Math.max(pk, greyAt(envAt(full, u, r), r, liver));
      expect(pk).toBeLessThan(250);
    }
  });

  it('la línea pleural varía a lo largo de la pleura sin subir de nivel (decisión 69): la media, a ±1,5 dB de la de rugosidad media', () => {
    const peaks = (o: PleuraTwinOut) =>
      hazeLines.map((u) => {
        let m = 0;
        for (let r = o.D[u] - 1; r <= o.D[u] + 1; r += 0.05) m = Math.max(m, envAt(o, u, r));
        return m;
      });
    const db = (v: number[]) => 10 * Math.log10(v.reduce((a, x) => a + x * x, 0) / v.length);
    const spread = (v: number[]) => {
      const l = v.map((x) => 20 * Math.log10(x));
      const m = l.reduce((a, x) => a + x, 0) / l.length;
      return Math.sqrt(l.reduce((a, x) => a + (x - m) ** 2, 0) / l.length);
    };
    const levels: number[] = [];
    const spreads: number[] = [];
    // cinco pulmones: un solo pulmón ve cuatro o cinco celdas de rugosidad en la imagen
    for (const seed of [1, 2, 3, 4, 5]) {
      const textured = peaks(seed === 1 ? full : simulatePleura({ edgeMm: -Infinity, seed }));
      const even = peaks(simulatePleura({ edgeMm: -Infinity, seed, evenPleura: true }));
      levels.push(db(textured) - db(even));
      spreads.push(spread(textured) - spread(even));
    }
    const mean = (v: number[]) => v.reduce((a, x) => a + x, 0) / v.length;
    expect(Math.abs(mean(levels)), levels.join(' ')).toBeLessThan(1.5);
    expect(mean(spreads), spreads.join(' ')).toBeGreaterThan(1);
  }, 600_000);

  it('neblina bajo la pleura: mediana 0,35–0,9 del hígado en [D + 2, 2D − 2] y más oscura en el intervalo siguiente', () => {
    const grey = (u: number, r: number) => greyAt(envAt(full, u, r), r, liver);
    const first = median(
      band(
        full,
        hazeLines,
        (D) => D + 2,
        (D) => 2 * D - 2,
        grey,
      ),
    );
    const second = median(
      band(
        full,
        hazeLines,
        (D) => 2 * D + 2,
        (D) => 3 * D - 2,
        grey,
      ),
    );
    // gemelo: 65 y 37 de gris (el hígado puro, 100); 68 y 38 antes de la decisión 62
    expect(first / 100).toBeGreaterThanOrEqual(0.35);
    expect(first / 100).toBeLessThanOrEqual(0.9);
    expect(second).toBeLessThan(first);
  });

  it('líneas A: la de orden 2 destaca ≥ 3 dB sobre la neblina vecina y la 3 es más débil que la 2', () => {
    const lv = (u: number, r: number) => levelDbAt(envAt(full, u, r), r, liver);
    const peak = (u: number, k: number) => {
      let p = -1e9;
      for (let r = k * full.D[u] - 1.5; r <= k * full.D[u] + 1; r += 0.05) p = Math.max(p, lv(u, r));
      return p;
    };
    const around = (u: number, k: number) => {
      const D = full.D[u];
      const v: number[] = [];
      for (let r = (k - 0.4) * D; r <= (k - 0.15) * D; r += full.dr) v.push(lv(u, r));
      for (let r = (k + 0.15) * D; r <= (k + 0.4) * D; r += full.dr) v.push(lv(u, r));
      return median(v);
    };
    const pro2 = median(central.map((u) => peak(u, 2) - around(u, 2)));
    const pk2 = median(central.map((u) => peak(u, 2)));
    const pk3 = median(central.map((u) => peak(u, 3)));
    // gemelo: +44,7 dB sobre la neblina; 29 y 9 dB sobre el hígado (+43,8, 28 y 8 antes de la decisión 62)
    expect(pro2).toBeGreaterThanOrEqual(3);
    expect(pk3).toBeLessThan(pk2);
  });

  it('descomposición de la neblina (lus-sim, decisión 38): el deslizamiento la llena; el espejo y la réplica de la pared, muy por debajo', () => {
    // la mediana del nivel en la banda de la pared (u 0,2–0,85) y en la de la neblina (u 1,25–1,75), como el banco de fidelidad
    const lv = (o: PleuraTwinOut) => (u: number, r: number) => levelDbAt(envAt(o, u, r), r, liver);
    const wallDb = median(
      band(
        full,
        central,
        (D) => 0.2 * D,
        (D) => 0.85 * D,
        lv(full),
      ),
    );
    const hazeOf = (parts: Parameters<typeof simulatePleura>[0]['parts']) => {
      const o = simulatePleura({ edgeMm: -Infinity, seed: 1, parts });
      return median(
        band(
          o,
          central,
          (D) => 1.25 * D,
          (D) => 1.75 * D,
          lv(o),
        ),
      );
    };
    const none = { pleura: false, series: false, mirror: false, forward: false, sliding: false, tissue: false };
    const all = median(
      band(
        full,
        central,
        (D) => 1.25 * D,
        (D) => 1.75 * D,
        lv(full),
      ),
    );
    const sliding = hazeOf({ ...none, sliding: true });
    const mirror = hazeOf({ ...none, series: true, mirror: true });
    const forward = hazeOf({ ...none, series: true, forward: true });
    // gemelo (main 83b7544, R_t 0,1): la pared −12,4 dB sobre el hígado; neblina −12,7, deslizamiento −13,0, espejo −31,3 y
    // réplica −36,2. El espejo paga χ² (−17,7 dB) y la réplica 2·χ·R_t (−23 dB) frente a la pared; con otro R_t la réplica baja lo
    // que baje él (con 0,05, 6 dB: −29,6), y sus límites van con R_t
    const rtDb = 20 * Math.log10(0.1 / PLEURA_RT);
    expect(Math.abs(all - sliding)).toBeLessThan(1.5);
    expect(wallDb - mirror).toBeGreaterThan(15);
    expect(wallDb - mirror).toBeLessThan(23);
    expect(wallDb - forward).toBeGreaterThan(20 + rtDb);
    expect(wallDb - forward).toBeLessThan(28 + rtDb);
  });

  it('el deslizamiento se ve a SLIDING_DB del hígado junto a la pleura (la ganancia de C y D, calibrada)', () => {
    const o = simulatePleura({ edgeMm: -Infinity, seed: 1, parts: { pleura: false, series: false, sliding: true, tissue: false } });
    // sin su caída con la profundidad: el nivel a 1–3 mm bajo la pleura, sobre el hígado a esa profundidad
    const v = band(
      o,
      hazeLines,
      (D) => D + 1,
      (D) => D + 3,
      (u, r) => levelDbAt(envAt(o, u, r), r, liver) + (20 * (r - o.D[u])) / SLIDING_EFOLD_MM / Math.LN10,
    );
    // gemelo: a 1,9 dB por debajo de SLIDING_DB. Decisión 95: con la retícula girada el campo ya no se lee con la profundidad en un eje
    // suyo, que era el caso de este gemelo (pared plana) y daba 0,5 dB; el tórax real lo leía ya en oblicuo casi en todas partes, y su
    // imagen no cambia (0,3 dB en `e2e/fidelidad.spec.ts`). `SLIDING_PSF_GAIN_DB` se queda como está para no aclararla
    expect(Math.abs(median(v) - SLIDING_DB)).toBeLessThan(2.5);
  });

  it('deslizamiento: la banda de 2–6 mm bajo la pleura se decorrela al bajar el pulmón 2 mm; la pared no', () => {
    const a = simulatePleura({ edgeMm: -Infinity, seed: 1, caudalMm: 0, noiseSeed: 3 });
    const same = simulatePleura({ edgeMm: -Infinity, seed: 1, caudalMm: 0, noiseSeed: 4 });
    const moved = simulatePleura({ edgeMm: -Infinity, seed: 1, caudalMm: 2, noiseSeed: 4 });
    const env = (o: PleuraTwinOut) => (u: number, r: number) => envAt(o, u, r);
    const sub = (o: PleuraTwinOut) =>
      band(
        o,
        hazeLines,
        (D) => D + 2,
        (D) => D + 6,
        env(o),
      );
    const wall = (o: PleuraTwinOut) =>
      band(
        o,
        hazeLines,
        (D) => D - 6,
        (D) => D - 2,
        env(o),
      );
    // la misma fase: solo cambia el ruido del receptor (gemelo: 1,000)
    expect(pearson(sub(a), sub(same))).toBeGreaterThan(0.98);
    // otra fase (gemelo: 0,70 con 2 mm; 0,59 sin el eco de las caras en las copias de la pared, que lleva las
    // bandas estáticas de sus caras, decisión 62) y la pared quieta (1,000)
    expect(pearson(sub(a), sub(moved))).toBeLessThan(0.8);
    expect(pearson(wall(a), wall(moved))).toBeGreaterThanOrEqual(0.9);
    // el deslizamiento solo (sin la serie, la pleura ni el tejido), anclado al pulmón: 0,61 con 2 mm
    const only = { pleura: false, series: false, sliding: true, tissue: false };
    const oa = simulatePleura({ edgeMm: -Infinity, seed: 1, caudalMm: 0, noiseSeed: 3, parts: only });
    const om = simulatePleura({ edgeMm: -Infinity, seed: 1, caudalMm: 2, noiseSeed: 3, parts: only });
    expect(pearson(sub(oa), sub(om))).toBeLessThan(0.7);
  });

  it('el deslizamiento se sigue viendo en todo el rango de WALL_COPY_FACE_GAIN: la banda de 2–6 mm se decorrela', () => {
    // Las bandas estáticas de las caras en las copias de la pared suben la correlación entre fases: gemelo 0,59
    // sin ellas, 0,66 con el suelo del rango (0,25), 0,75 con su tope (0,5) y 0,89 con 1. Con las caras de la
    // primera versión de la 62 (más brillantes) el tope del rango pasaba de 0,8 ya con 0,3.
    const sub = (o: PleuraTwinOut) =>
      band(
        o,
        hazeLines,
        (D) => D + 2,
        (D) => D + 6,
        (u, r) => envAt(o, u, r),
      );
    for (const g of WALL_COPY_FACE_GAIN_RANGE) {
      const a = simulatePleura({ edgeMm: -Infinity, seed: 1, caudalMm: 0, noiseSeed: 3, wallCopyFaceGain: g });
      const moved = simulatePleura({ edgeMm: -Infinity, seed: 1, caudalMm: 2, noiseSeed: 4, wallCopyFaceGain: g });
      expect(pearson(sub(a), sub(moved)), `ganancia ${g}`).toBeLessThan(0.8);
    }
  });

  it('borde de la cortina: 5–15 mm de 10 a 90 %, sigue al borde y fuera de él la imagen es la de siempre', () => {
    const fit = (o: PleuraTwinOut) => {
      const xs: number[] = [];
      const lv: number[] = [];
      for (let u = 20; u < LINES - 20; u++) {
        const D = o.D[u];
        const v: number[] = [];
        for (let r = 2 * D + 3; r <= 2 * D + 20; r += o.dr) v.push(levelDbAt(envAt(o, u, r), r, liver));
        xs.push(pleuraLateral(thetaOf(u)));
        lv.push(v.reduce((x, y) => x + y, 0) / v.length);
      }
      const hi = median(lv.filter((_, i) => xs[i] < -25));
      const lo = median(lv.filter((_, i) => xs[i] > 25));
      const Phi = (x: number) => 0.5 * (1 + Math.tanh(0.7978845608 * (x + 0.044715 * x ** 3)));
      let best = { e: Infinity, c: 0, s: 0 };
      for (let c = -25; c <= 25; c += 0.25)
        for (let s = 0.5; s <= 12; s += 0.1) {
          let e = 0;
          for (let i = 0; i < xs.length; i++) e += (lv[i] - (hi + (lo - hi) * Phi((xs[i] - c) / s))) ** 2;
          if (e < best.e) best = { e, c, s };
        }
      return best;
    };
    const e0 = fit(simulatePleura({ edgeMm: 0, seed: 1 }));
    const e10 = fit(simulatePleura({ edgeMm: 10, seed: 1 }));
    // gemelo: 10,5 mm de 10 a 90 %, centro a ~2 mm del borde
    expect(edgeWidth1090Mm(e0.s)).toBeGreaterThanOrEqual(5);
    expect(edgeWidth1090Mm(e0.s)).toBeLessThanOrEqual(15);
    expect(Math.abs(e10.c - e0.c - 10)).toBeLessThan(3);
    // lejos del borde por el lado del hígado (fAir < 10⁻³) la imagen es exactamente la de sin cortina
    const edge = simulatePleura({ edgeMm: 40, seed: 1, noiseSeed: 5 });
    const none = simulatePleura({ edgeMm: Infinity, seed: 1, noiseSeed: 5 });
    let lines = 0;
    for (let u = 0; u < LINES; u++) {
      // Incluye el pedestal del filtro de D. Fuera del soporte completo, la igualdad sigue siendo bit a bit.
      const radius = CLUTTER.lateralMaxLines;
      let clear = true;
      for (let q = Math.max(0, u - radius); q <= Math.min(LINES - 1, u + radius); q++) if (edge.fAir[q] > 0) clear = false;
      if (!clear) continue;
      lines++;
      for (let v = 0; v < edge.nv; v += 7) expect(edge.env[v * LINES + u]).toBe(none.env[v * LINES + u]);
    }
    expect(lines).toBeGreaterThan(80);
  });
});

/** Mismo preajuste y misma entrada polar que en un clip de la aplicación. */
function preset(o: Partial<PleuraTwinOpts> = {}) {
  const b = DEFAULT_BMODE;
  const image = simulatePleura({ edgeMm: -Infinity, depth: b.depthMm, focusMm: b.focusMm, ...o });
  const lineStepRad = (2 * HALF) / (LINES - 1);
  const frame = polarFrame({ lines: LINES, samples: image.nv, data: image.env }, b, {
    fMHz: CONVEX_C35_PROFILE.bEffectiveMHz,
    apexMm: RC,
    lineStepRad,
  });
  // El medidor recibe el sector completo. Para la metrología de la línea usamos una ventana intercostal de ±15°.
  const lines = detectBLines(frame);
  const solid = detectSolid(frame);
  const clip = { frame, pleuraMm: lines.pleuraMm.map((d, j) => (solid.lines[j] === 'air' ? d : 0)) };
  const cols = central.length;
  const data = Float64Array.from({ length: image.nv * cols }, (_, i) => {
    const level = frame.level[Math.floor(i / cols) * LINES + central[i % cols]];
    return Math.round(255 * greyOfLevel(1 + level / b.dynamicRangeDb));
  });
  const grey = { data, cols, rows: image.nv };
  const structure = detectStructures(grey);
  const { P2 } = frameMetrics(grey, { lateralPx: (r) => (RC / image.dr + r) * lineStepRad }, undefined, image.dr, structure);
  // Grado del cuadro aislado. La exploración por zonas toma el peor espacio de varios clips.
  const score = siteScore({
    count: lines.count,
    confluent: lines.confluent,
    coverage: lines.whiteFraction,
    consolidation: solid.consolidation,
  });
  return { image, lines, solid, clip, grey, structure, P2, score };
}

/** Calibre desde el negro en los haces donde se distinguen los dos bordes. Si el eco se
 * une a una vertical no se le asigna el largo de esa vertical. P2 usa el fondo local y se calcula aparte. */
function visibleWidth({ image, grey }: ReturnType<typeof preset>): number {
  const widths = central
    .map((u, j) => {
      const centre = Math.round(image.D[u] / image.dr - 0.5);
      const reach = Math.round((0.25 * image.D[u]) / image.dr);
      const column = Array.from({ length: 2 * reach + 1 }, (_, k) => grey.data[(centre + k - reach) * grey.cols + j]);
      const radius = Math.round(1 / image.dr);
      const peak = Math.max(...column.slice(reach - radius, reach + radius + 1));
      expect(peak).toBeLessThan(255);
      return halfPeakWidth(column, image.dr, column.indexOf(peak, reach - radius));
    })
    .filter(Number.isFinite);
  expect(widths.length).toBeGreaterThan(central.length / 2);
  return median(widths);
}

/** Un corte craneocaudal del mapa real de la lesión sobre la pared plana. El gas es uniforme para poder aislar la banda. */
function lesionCut(fill: LungFill, u: number, z: number): NonNullable<PleuraTwinOpts['surfaceAt']> {
  return (dz) => {
    const [inside, glow, loss] = lungFillAt(fill, u, z + dz);
    return { inside, glow: glow * shardLight(u, z + dz, inside), loss, acute: lungInflammationAt(fill, u, z + dz) };
  };
}

/** La misma tabla y el mismo reparto de gas que en la consulta de equivalencia de la GPU, sobre la pared plana. */
function regionalCut(scene: ReturnType<typeof lesionScene>, u: number, z: number) {
  const fill = scene.lungFill.fill;
  const gas = tableGas(scene.subpleural.table);
  const around = tableGas(scene.subpleural.table, 1);
  const quadAt = (arc: number, height: number) =>
    sparedQuad(subpleuralQuad(gas, arc, height), subpleuralQuad(around, arc, height), lungFillAt(fill, arc, height)[3]);
  return { elevationMm: u, regionalGas: { zMm: z, minGas: Math.min(...gas), quadAt }, surfaceAt: lesionCut(fill, u, z) };
}

/** Lee solo un intervalo de pleura en el mismo cuadro ya formado, sin modificar ganancia ni apertura del haz. */
function interval({ clip: { frame } }: ReturnType<typeof preset>, from = -Infinity, to = Infinity) {
  const cols = central.filter((l) => {
    const x = pleuraLateral(thetaOf(l));
    return x > from && x < to;
  });
  const lines = cols.length;
  const level = Float32Array.from(
    { length: frame.samples * lines },
    (_, i) => frame.level[Math.floor(i / lines) * LINES + cols[i % lines]],
  );
  const data = Float64Array.from(level, (db) => Math.round(255 * greyOfLevel(1 + db / DEFAULT_BMODE.dynamicRangeDb)));
  const structure = detectStructures({ data, rows: frame.samples, cols: lines });
  return { a: structure.aLines[1], b: detectBLines({ ...frame, level, lines }) };
}

describe('línea pleural y reverberaciones con la convexa de 3,5 MHz', () => {
  let healthy: ReturnType<typeof preset>;
  beforeAll(() => {
    healthy = preset();
  }, 180_000);

  it('línea sana continua de 1,7–2,3 mm, sin recorte, con la primera A en 2D y sin ganancia relativa', () => {
    expect(DEFAULT_BMODE).toMatchObject({ gainDb: -10, dynamicRangeDb: 70, depthMm: 120 });
    const { P2, lines, solid, image, structure } = healthy;
    expect(P2.mm).toBeGreaterThanOrEqual(1.7);
    expect(P2.mm).toBeLessThanOrEqual(2.3);
    expect(P2.clippedPeaks).toBe(0);
    expect(lines.count).toBe(0);
    expect(healthy.score).toBe(0);
    expect(solid.irregularPleura).toBe(false);
    expect(solid.consolidation).toBe(false);
    for (const u of central) expect(Math.abs(lines.pleuraMm[u] - image.D[u])).toBeLessThan(0.5);
    const width = visibleWidth(healthy);
    expect(width).toBeGreaterThanOrEqual(1.7);
    expect(width).toBeLessThanOrEqual(2.3);

    const control = preset({ noWings: true });
    const a = structure.aLines[1];
    expect(a.visible).toBe(true);
    expect(Math.abs(a.u - 2) * structure.dPlPx * image.dr).toBeLessThan(0.5);
    expect(a.ratio).toBeLessThanOrEqual(control.structure.aLines[1].ratio);
    // Ni cambios de textura en la pared ni luz añadida a ninguna réplica. Se excluye el soporte del pulso de todo el sector.
    let maxChange = 0;
    const lo = Math.min(...image.D) - 3;
    const hi = Math.max(...image.D) + 3;
    for (let i = 0; i < image.env.length; i++) {
      const r = (Math.floor(i / LINES) + 0.5) * image.dr;
      if (r < lo || r > hi) maxChange = Math.max(maxChange, Math.abs(image.env[i] - control.image.env[i]));
    }
    expect(maxChange).toBe(0);
  }, 180_000);

  it('decisión 109: dos réplicas decrecientes en 2D y 3D sobre un fondo oscuro con el preajuste pulmonar', () => {
    const { structure, image, grey } = healthy;
    const [, first, second] = structure.aLines;
    for (const [line, order] of [
      [first, 2],
      [second, 3],
    ] as const) {
      expect(line.visible).toBe(true);
      expect(Math.abs(line.u - order) * structure.dPlPx * image.dr).toBeLessThan(0.5);
    }
    expect(second.ratio).toBeLessThan(first.ratio);
    // La proyección no debe desplazar el eco ni recortar la línea pleural.
    expect(first.grey).toBeLessThan(structure.aLines[0].grey);
    expect(second.grey).toBeLessThan(first.grey);
    expect(first.ratio).toBeLessThan(0.5);
    // Gris entre las dos réplicas, en la misma ventana del detector de estructuras.
    const between = central.map((u, j) => grey.data[Math.floor((2.5 * image.D[u]) / image.dr) * grey.cols + j]);
    expect(median(between)).toBeLessThan(32);
    const single = preset({ singleGrain: true });
    const previous = single.structure.aLines;
    console.log(
      'GRANO_JSON',
      JSON.stringify({
        single: previous,
        current: structure.aLines,
        energy: image.specularEnergy,
        control: single.image.specularEnergy,
        background: median(between),
      }),
    );
    expect(structure.aLines[0].grey).toBe(previous[0].grey);
    expect(first.grey).toBeLessThan(previous[1].grey);
    // El máximo del gris incluye interferencia. Aislar el término que acumula la pérdida.
    expect(image.specularEnergy[1]).toBe(single.image.specularEnergy[1]);
    for (const k of [2, 3]) expect(image.specularEnergy[k]).toBeLessThan(single.image.specularEnergy[k]);
    expect(median(between)).toBe(
      median(central.map((u, j) => single.grey.data[Math.floor((2.5 * single.image.D[u]) / single.image.dr) * single.grey.cols + j])),
    );
    const control = preset({ noProjection: true });
    const original = control.structure.aLines;
    expect(structure.aLines[0].grey).toBe(original[0].grey);
    expect(first.grey).toBeLessThan(original[1].grey);
    expect(second.grey).toBeLessThan(original[2].grey);
    expect(median(between)).toBe(
      median(central.map((u, j) => control.grey.data[Math.floor((2.5 * control.image.D[u]) / control.image.dr) * control.grey.cols + j])),
    );
  }, 180_000);

  it('SDRA anterior y posterior más grueso que la pleura sana y el edema cardiogénico, menos que la fibrosis', () => {
    const ards = lesionScene(ardsLesions()).lungFill.fill;
    const chronic = lesionScene(fibrosisLesions()).lungFill.fill;
    const edema = preset({ gas: 0.54 });
    // El corte anterior antiguo (−170, 30) cae en plena área respetada desde la decisión 112.
    const front = preset({ gas: ARDS_52.params.frontGas.value, surfaceAt: lesionCut(ards, -130, 55) });
    const back = preset({ gas: ARDS_52.params.backGas.value, surfaceAt: lesionCut(ards, -280, 110) });
    const fibrosis = preset({
      gas: FIBROSIS_74.params.frontGas.value,
      connective: FIBROSIS_74.params.severity.value,
      surfaceAt: lesionCut(chronic, -230, -8),
    });
    expect(visibleWidth(edema)).toBeLessThan(2.3);
    const chronicWidth = visibleWidth(fibrosis);
    expect(chronicWidth).toBeGreaterThanOrEqual(3);
    expect(chronicWidth).toBeLessThanOrEqual(5);
    expect(edema.lines.count).toBeGreaterThanOrEqual(3);
    expect(edema.score).toBe(1);
    expect(front.score).toBe(1);
    expect(back.score).toBe(2);
    expect(edema.solid.irregularPleura).toBe(false);
    expect(edema.solid.consolidation).toBe(false);
    expect(edema.P2.mm).toBeLessThan(2.3);
    expect(front.solid.irregularPleura).toBe(true);
    expect(fibrosis.solid.irregularPleura).toBe(true);
    for (const frame of [front, back]) {
      expect(frame.lines.count).toBeGreaterThanOrEqual(3);
      expect(frame.P2.mm).toBeGreaterThan(2);
      expect(frame.P2.mm).toBeLessThanOrEqual(3);
      expect(frame.P2.mm).toBeGreaterThan(healthy.P2.mm!);
      expect(frame.P2.mm).toBeGreaterThan(edema.P2.mm!);
      expect(frame.P2.mm).toBeLessThan(fibrosis.P2.mm!);
    }
  }, 180_000);

  it('decisión 110: el medidor reconoce el deslizamiento residual bajo la pleura fibrótica', () => {
    const scene = lesionScene(fibrosisLesions());
    const m = pleuralPoint(scene, -230, -8, 0);
    const surfaceAt = lesionCut(scene.lungFill.fill, -230, -8);
    const clips = [0, 4, 8].map(
      (excursion) =>
        preset({
          gas: FIBROSIS_74.params.frontGas.value,
          connective: FIBROSIS_74.params.severity.value,
          surfaceAt,
          caudalMm: scene.lungGlideMm(m, excursion),
        }).clip,
    );
    expect(pleuralSliding(clips).state).toBe('present');
  }, 180_000);

  it('el engrosamiento anterior no crea deslizamiento en la pleura adherida ni convierte las B separadas en confluentes', () => {
    const cut = regionalCut(lesionScene(ardsLesions()), -120, 60);
    const control = preset({ ...cut, noWings: true, surfaceAt: (dz) => ({ ...cut.surfaceAt(dz), acute: 0 }) });
    const series = [7, 77, 78].map((noiseSeed) => preset({ ...cut, noiseSeed }));
    const width = visibleWidth(series[0]);
    expect(width).toBeGreaterThan(2);
    expect(width).toBeLessThanOrEqual(3);
    expect(series[0].lines.count).toBeGreaterThanOrEqual(3);
    expect(series[0].lines.count).toBe(control.lines.count);
    expect(series[0].score).toBe(control.score);
    expect(series[0].P2.mm).toBeGreaterThan(control.P2.mm!);
    // El sector completo incluye un tramo confluente en la periferia ya en el control. En el centro las B están separadas.
    expect(series[0].lines.confluent).toBe(control.lines.confluent);
    const before = interval(control).b;
    const after = interval(series[0]).b;
    expect(before.discrete).toBeGreaterThanOrEqual(3);
    expect(after.discrete).toBe(before.discrete);
    expect(after.confluent).toBe(false);
    expect(pleuralSliding(series.map((s) => s.clip)).state).toBe('absent');
    expect(pleuralSliding([healthy.clip, preset({ caudalMm: 2 }).clip, preset({ caudalMm: 4 }).clip]).state).toBe('present');
  }, 180_000);

  it('112: en el mismo corte lateral superior se pasa de una línea A sin B a líneas B coalescentes', () => {
    const scene = lesionScene(ardsLesions());
    const mixed = preset(regionalCut(scene, -216, 103));
    const spared = interval(mixed, -16, 0);
    const affected = interval(mixed, 0, 16);
    expect(spared.a.visible).toBe(true);
    expect(spared.a.u).toBeCloseTo(2, 1);
    expect(spared.b.visibleMm).toBeGreaterThan(12);
    expect(spared.b.count).toBe(0);
    expect(affected.b.confluent).toBe(true);
    expect(affected.b.whiteFraction).toBeGreaterThan(0.4);
    expect(affected.a.visible).toBe(false);
    // El antiguo corte de la decisión 105 queda respetado en toda la ventana anterior.
    const anterior = interval(preset(regionalCut(scene, -170, 30)), -18, 18);
    expect(anterior.a.visible).toBe(true);
    expect(anterior.b.visibleMm).toBeGreaterThan(30);
    expect(anterior.b.count).toBe(0);
  }, 180_000);

  it('112: las cuatro posiciones BLUE conservan líneas B y deslizamiento abolido en los cortes del mapa', () => {
    const scene = lesionScene(ardsLesions());
    const points = new Map<BluePointId, SiteObservation>();
    for (const p of START_POINTS.filter((p) => p.id.startsWith('blue'))) {
      const view = chestView(scene, longitudinalPose(p.phi, p.z));
      const { pleuraMm, ribMm } = scanLine(view, 0);
      expect(ribMm).toBeNull();
      expect(pleuraMm).not.toBeNull();
      const m = view.material(pointOnLine(view.contact.frame, view.tr, 0, pleuraMm!));
      const cut = regionalCut(scene, wallArc(m, scene.torso), m[2]);
      const frames = [0, 8, 16].map((excursion, noiseSeed) =>
        preset({ ...cut, caudalMm: scene.lungGlideMm(m, excursion), noiseSeed: noiseSeed + 1 }),
      );
      const observation = observeAt(locateProbe(scene, p), {
        clip: clipBLines(
          frames.map(({ clip, solid }) => detectBLines(clip.frame, solid.surfaceMm)),
          true,
        ),
        solid: clipSolid(frames.map((f) => f.solid)),
        sliding: pleuralSliding(frames.map((f) => f.clip)),
      });
      expect(observation.count, p.id).toBeGreaterThanOrEqual(3);
      expect(observation.sliding, p.id).toBe('absent');
      expect(observation.consolidation, p.id).toBe(false);
      points.set(`${p.side}-${p.id.startsWith('blueUpper') ? 'upper' : 'lower'}`, observation);
    }
    expect(points.size).toBe(4);
    expect(blueState({ points, lungPoint: {} })).toMatchObject({ profile: 'B′', outcome: 'pneumonia' });
  }, 180_000);
});
