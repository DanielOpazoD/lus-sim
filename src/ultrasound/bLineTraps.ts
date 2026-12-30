import {
  ALVEOLAR_SOURCE,
  B_LINES,
  COHERENT_SALT,
  OFFSET_SALT,
  ESCAPE_SALT,
  SLOPE_SALT,
  CONNECTIVE_ENTRY,
  CONNECTIVE_RATE,
  DIFFUSE_SALT,
  DIFFUSE_WEIGHTS,
  DRAW_CELL_FRACTION,
  DRAW_PITCH_FRACTION,
  ETA_MAX,
  MIN_CHART_DET,
  MIN_TRAP_WEIGHT,
  EXTENT_SALT,
  REACH_SALT,
  RING_COHERENCE_MM,
  RING_LATTICE_MM,
  RING_SALT,
  RING_WEIGHTS,
  SKIRT_CELL_FRACTION,
  TRAP_SOURCE,
  WINDOW_SIGMAS,
} from './bLines';
import { CELL_INDEX_OFFSET, SUBPLEURAL_TRAPS } from '../anatomy/organs/subpleural';
import { alveolarAccessFraction, pcgHash, septalOpenFraction, trapCell, trapOpen, u24 } from '../anatomy/organs/subpleuralTraps';
import { quadGas, type SubpleuralQuad } from '../physiology/lungAeration';

/**
 * Gemelo TS de `B_LINES_GLSL` (lus-sim, decisión 51; `bLines.ts`): las trampas que ve una línea, su reirradiación y la reflexión
 * especular que queda. Lo usan las pruebas, el gemelo de la pleura y la equivalencia con la GPU; vive aparte para no viajar en la
 * entrada del bundle (la imagen usa la GLSL).
 */
const BP = B_LINES.params;
const TP = SUBPLEURAL_TRAPS.params;

/** ¿Puede abrirse algo con la menor fracción de gas del pulmón? (la guarda barata de la pasada B). */
export function lungMayOpen(minGas: number): boolean {
  return minGas < Math.max(TP.septalOnsetGas.value, TP.alveolarOnsetGas.value);
}

/** Valor complejo gaussiano (varianza 1 por componente) del nodo `h` de una retícula: Box–Muller con dos hashes. */
export function gaussNode(h: number): [number, number] {
  const a = u24(pcgHash(h)) + 1 / 33554432;
  const b = u24(pcgHash((h ^ 0x9e3779b9) >>> 0));
  const r = Math.sqrt(-2 * Math.log(a));
  return [r * Math.cos(6.2831853 * b), r * Math.sin(6.2831853 * b)];
}

const smooth = (t: number): number => t * t * (3 - 2 * t);

/**
 * Pesos de la interpolación entre dos nodos independientes, normalizados para que la varianza no cambie entre nodos: con
 * (1 − f, f) a secas, a medio camino la energía cae a la mitad (−3 dB) y el campo deja bandas a cada paso de la retícula.
 */
export function nodeWeights(t: number): [number, number] {
  const f = smooth(t);
  const n = 1 / Math.sqrt((1 - f) * (1 - f) + f * f);
  return [(1 - f) * n, f * n];
}

/** Una señal aleatoria fija a la trampa `h` en una retícula de paso unidad, en la coordenada `x` ≥ 0 (gemelo de `ringScale`). */
function ringScale(h: number, x: number): [number, number] {
  const k = Math.floor(x);
  const [wa, wb] = nodeWeights(x - k);
  const a = gaussNode(pcgHash((h ^ pcgHash((k + RING_SALT) >>> 0)) >>> 0));
  const b = gaussNode(pcgHash((h ^ pcgHash((k + 1 + RING_SALT) >>> 0)) >>> 0));
  return [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb];
}

/** La parte granulada, que además cambia a lo ancho del haz (`dl`, mm; gemelo de `ringGrain`). */
function ringGrain(h: number, x: number, dl: number): [number, number] {
  const y = dl / BP.ringWidthMm.value + 64;
  const j = Math.floor(y);
  const [wa, wb] = nodeWeights(y - j);
  const a = ringScale((h ^ pcgHash(j + RING_SALT + 7)) >>> 0, x);
  const b = ringScale((h ^ pcgHash(j + RING_SALT + 8)) >>> 0, x);
  return [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb];
}

/**
 * σ lateral con la que se ve la trampa `h` (decisión 103): la del haz en la pleura por su extensión propia, de 1 a
 * (1 + `trapExtentSpread`) veces, con el cuadrado de un sorteo uniforme (ninguna más fina que el haz). Gemelo del sorteo de `bLineField` (GLSL).
 */
export function trapSigmaMm(h: number, sigmaDrawMm: number): number {
  const x = u24(pcgHash((h ^ EXTENT_SALT) >>> 0));
  return sigmaDrawMm * (1 + BP.trapExtentSpread.value * x * x);
}

/**
 * Retardo aparente que paga la pérdida inicial (mm, decisión 108). La tasa de pérdida es una media de dos tasas.
 * El peso inicial vale 1 hasta L, baja linealmente a 0 en 2L y queda en 0. Su integral se estabiliza en 1,5 L.
 * El resto del retardo paga la tasa tardía. El tiempo de la fase y del moteado sigue siendo el recorrido entero.
 */
export function earlyPathMm(tau: number): number {
  const L = BP.ringDownEfoldMm.value;
  const ramp = Math.min(Math.max(tau - L, 0), L);
  return Math.min(tau, 2 * L) - (0.5 * ramp * ramp) / L;
}

/** Pérdida de amplitud de los accesos discretos antes de la dispersión entre trampas. */
export function trapDecay(tau: number, early = earlyPathMm(tau), loss = 0): number {
  return tau >= 0 ? Math.exp(-early / BP.ringDownEfoldMm.value - (tau - early) / BP.ringTailEfoldMm.value - loss) : 0;
}

/** El mismo acceso que pierde antes en agua (90) también pierde más en los caminos largos con conectivo (111). */
export function ringReach(h: number, early: number, lateInTissue = 0): number {
  const x = u24(pcgHash((h ^ REACH_SALT) >>> 0));
  const k = 1 - BP.ringDownSpread.value * x;
  return Math.exp((early / BP.ringDownEfoldMm.value + lateInTissue / BP.connectiveTailMm.value) * (1 - 1 / k));
}

/**
 * Menor coherencia del tono a mayor pérdida interna (111). Transferimos al grano la parte de su energía
 * que pierde coherencia, estimada por la misma ley exponencial en potencia. El reparto conserva la energía
 * total antes de la atenuación. Una sola vez por muestra, igual que en GLSL.
 */
export function ringWeights(loss: number): readonly [number, number, number] {
  if (loss <= 0) return RING_WEIGHTS;
  const tone = BP.ringSteadyFraction.value * Math.exp(-2 * loss);
  return [Math.sqrt(2 * tone), RING_WEIGHTS[1], Math.sqrt(BP.ringGrainFraction.value + BP.ringSteadyFraction.value - tone)];
}

/** 220. Reparto impar de potencia en una apertura finita. La orientación pertenece a la fuente. */
export function escapeBias(h: number, tau: number, dl: number, extent: number, uLat = 0, zLat = 1): number {
  const bits = pcgHash((h ^ ESCAPE_SALT) >>> 0);
  const sign = (((bits & 1 ? uLat : -uLat) + (bits & 2 ? zLat : -zLat)) / Math.hypot(uLat, zLat)) * Math.SQRT1_2;
  return sign * extent * (tau / (tau + RING_COHERENCE_MM)) * (dl / Math.hypot(dl, BP.ringWidthMm.value));
}

/**
 * La reirradiación de la trampa de hash `h` a la profundidad aparente τ ≥ 0 (sin la caída), de energía media 2 (1 por componente): el tono de su
 * resonancia (amplitud constante y fase propia), una parte lenta de paso `ringCoherenceMm` y el resto con el grano del moteado
 * (`RING_LATTICE_MM`; luego, el de la pasada C). `slideMm`, lo que ha bajado el pulmón: la fase del tono gira con él (`ringBeatMm`).
 * `dl`, la distancia de la línea a la trampa a lo ancho: el grano cambia con ella (`ringWidthMm`).
 */
export function ringDown(
  h: number,
  tau: number,
  slideMm = 0,
  dl = 0,
  weights: readonly [number, number, number] = RING_WEIGHTS,
  pointSource = false,
  delay = pointSource ? 0 : escapeBias(h, tau, dl, trapSigmaMm(h, 1) - 1),
): [number, number] {
  let a = ((h & 0xffff) * 2 * Math.PI) / 65536 + (slideMm * Math.PI * (1 + (2 * (h >>> 16)) / 65536)) / BP.ringBeatMm.value;
  // 205–206. La retícula interna y la pendiente espectral pertenecen al acceso, incluso al deslizar.
  const shift = pointSource ? 0 : pcgHash((h ^ OFFSET_SALT) >>> 0);
  const slope = pointSource ? 0 : (2 * u24(pcgHash((h ^ SLOPE_SALT) >>> 0)) - 1) * BP.angularPhaseRad.value;
  const slow = tau / RING_COHERENCE_MM;
  a += (slope * slow * dl) / Math.hypot(dl, BP.ringWidthMm.value);
  const s = ringScale((h ^ COHERENT_SALT) >>> 0, slow + delay + (shift & 0xffff) / 65536);
  const g = ringGrain(h, tau / RING_LATTICE_MM + (shift >>> 16) / 65536, dl);
  const [w0, w1, w2] = weights;
  return [w0 * Math.cos(a) + w1 * s[0] + w2 * g[0], w0 * Math.sin(a) + w1 * s[1] + w2 * g[1]];
}

/** El campo difuso con la coordenada `t` en su retícula de profundidad de paso unidad (gemelo de `diffuseScale`). */
function diffuseScale(u: number, z: number, t: number, seedU: number): [number, number] {
  const g = BP.diffuseGrainMm.value;
  const x = u / g;
  const y = z / g;
  const [i0, j0, k0] = [Math.floor(x), Math.floor(y), Math.floor(t)];
  const wx = nodeWeights(x - i0);
  const wy = nodeWeights(y - j0);
  const wt = nodeWeights(t - k0);
  const node = (i: number, j: number, k: number): [number, number] =>
    gaussNode(
      pcgHash(
        (seedU ^ pcgHash((i + CELL_INDEX_OFFSET * 16) ^ pcgHash((j + CELL_INDEX_OFFSET * 16) ^ pcgHash((k + DIFFUSE_SALT) >>> 0)))) >>> 0,
      ),
    );
  let re = 0;
  let im = 0;
  for (let a = 0; a < 2; a++)
    for (let b = 0; b < 2; b++)
      for (let c = 0; c < 2; c++) {
        const w = wx[a] * wy[b] * wt[c];
        const v = node(i0 + a, j0 + b, k0 + c);
        re += w * v[0];
        im += w * v[1];
      }
  return [re, im];
}

/**
 * Campo difuso de la inundación alveolar en el punto (u, z) del mapa de la pleura a τ: fuentes por debajo de la resolución en una
 * retícula de `diffuseGrainMm` en el mapa, cada una con su reirradiación en τ (una parte lenta y otra con el grano del moteado), con los
 * pesos normalizados (`nodeWeights`) en los tres ejes.
 */
export function diffuseField(u: number, z: number, tau: number, seedU: number): [number, number] {
  const s = diffuseScale(u, z, tau / RING_COHERENCE_MM, (seedU ^ COHERENT_SALT) >>> 0);
  const g = diffuseScale(u, z, tau / RING_LATTICE_MM, seedU);
  const [w0, w1] = DIFFUSE_WEIGHTS;
  return [w0 * s[0] + w1 * g[0], w0 * s[1] + w1 * g[1]];
}

/**
 * Geometría de una línea en la pleura para las trampas: el punto de la pleura en el mapa (u, z) (con el pulmón en su posición de
 * espiración: z + lo que ha bajado), las derivadas del mapa a lo largo de las direcciones lateral y elevacional de la imagen,
 * k = (∂u/∂lat, ∂z/∂lat, ∂u/∂elev, ∂z/∂elev) —con el mapa en mm de la superficie, la distancia de una trampa (Δu, Δz) al eje del
 * haz es Δlat = k₀·Δu + k₁·Δz y su distancia elevacional, Δelev = k₂·Δu + k₃·Δz (la proyección: Jᵀ, no J⁻¹: en incidencia
 * oblicua el haz corta la pleura en una huella cos θ veces más corta en su dirección)— y las anchuras del haz en la pleura: la
 * lateral de dos vías (σl, la que fija cuánto entra), la de dibujo y la elevacional de dos vías.
 */
export interface TrapGeometry {
  u: number;
  z: number;
  k: readonly [number, number, number, number];
  sigmaPhysMm: number;
  sigmaDrawMm: number;
  sigmaElevMm: number;
}

/**
 * La geometría desde las derivadas del mapa a lo largo de la dirección lateral de la imagen (`uLat`, `zLat`: mm de u y de z por
 * mm) y de la elevacional (`uElev`, `zElev`), el paso entre líneas en la pleura y las dos σ del haz. null si el plano corre a lo
 * largo de la normal de la pleura (sin trampas que ver).
 */
export function trapGeometry(
  u: number,
  z: number,
  uLat: number,
  zLat: number,
  uElev: number,
  zElev: number,
  sigmaTxMm: number,
  pitchMm: number,
  sigmaElevMm: number,
): TrapGeometry | null {
  const det = uLat * zElev - uElev * zLat;
  if (!(Math.abs(det) >= MIN_CHART_DET)) return null;
  const draw = Math.min(Math.max(sigmaTxMm, DRAW_PITCH_FRACTION * pitchMm), DRAW_CELL_FRACTION * TP.septalCellMm.value);
  return { u, z, k: [uLat, zLat, uElev, zElev], sigmaPhysMm: sigmaTxMm, sigmaDrawMm: draw, sigmaElevMm };
}

/** Distancias lateral y elevacional al eje del haz de una trampa desplazada (Δu, Δz) en el mapa. */
export function trapOffset(g: TrapGeometry, du: number, dz: number): [number, number] {
  return [g.k[0] * du + g.k[1] * dz, g.k[2] * du + g.k[3] * dz];
}

/** Lo que la pasada B suma en una muestra de una línea con pleura: la reirradiación (re, im) y la reflexión especular que queda. */
export interface BLineSample {
  re: number;
  im: number;
  /** ρ = (1 − η)·(1 − ηa): el factor de cada reflexión en la pleura de la línea. */
  rho: number;
  /** η de las trampas (con su tope) y ηa del campo medio. */
  eta: number;
  alveolar: number;
  /** Trampas abiertas que ve la línea (peso ≥ `MIN_TRAP_WEIGHT`). */
  traps: number;
}

/** Decisión 200. Supervivencia del faldón lateral durante la cola tardía. */
export function lateSkirt(dl: number, sigma: number, late: number, loss: number): number {
  return Math.exp(-0.5 * (dl / sigma) ** 2 * (late / BP.ringTailEfoldMm.value + loss));
}

const NONE: BLineSample = { re: 0, im: 0, rho: 1, eta: 0, alveolar: 0, traps: 0 };

/**
 * Las trampas que ve una línea y su reirradiación a la profundidad aparente τ = r − D (τ < 0: sobre la pleura, solo ρ). `q`: el
 * cuadrilátero de la aireación que contiene el punto de la línea (las trampas vecinas se deciden con él, `quadGas`); `minGas`: la
 * menor fracción de gas del pulmón (`lungMayOpen`); `slideMm`: lo que ha bajado el pulmón en ese punto (la z del mapa ya lo lleva).
 * `frequencyRatio`: frecuencia de la banda de recepción frente a la convexa de referencia. Gemelo de `bLineField` (GLSL).
 */
export function trapScan(
  g: TrapGeometry | null,
  q: SubpleuralQuad & { connective?: number },
  minGas: number,
  seedU: number,
  tau: number,
  slideMm = 0,
  frequencyRatio = 1,
  // Solo el gemelo TS permite aislar la contribución anterior del faldón (control 111).
  skirtSurvival = lateSkirt,
  historical108 = false,
): BLineSample {
  if (!lungMayOpen(minGas)) return NONE;
  // los caminos de las trampas se alargan con el pulmón
  const stretched = tau * (1 + BP.breathStrainPerMm.value * slideMm);
  const early = earlyPathMm(tau);
  const material = (q.connective ?? 0) * frequencyRatio;
  const lateInTissue = material * (tau - early);
  const loss = lateInTissue * CONNECTIVE_RATE;
  const weights = ringWeights(loss);
  const gasP = quadGas(q, g?.u ?? 0, g?.z ?? 0);
  const alveolar = g ? alveolarAccessFraction(gasP) : 0;
  let eta = 0;
  let re = 0;
  let im = 0;
  let traps = 0;
  const lo = Math.min(...q.g);
  const hi = Math.max(...q.g);
  const margin = 0.5 * (hi - lo);
  if (g && septalOpenFraction(lo - margin) > 0) {
    const rel = WINDOW_SIGMAS * g.sigmaElevMm;
    const det = g.k[0] * g.k[3] - g.k[1] * g.k[2];
    const M = [g.k[3] / det, -g.k[1] / det, -g.k[2] / det, g.k[0] / det];
    // El mismo haz en las dos redes. La bilineal se prolonga un poco más allá de los cuatro nodos de la línea.
    for (let population = 0; population < 2; population++) {
      const fine = population === 1;
      if (fine && (lo - margin >= TP.septalFullGas.value || hi + margin <= TP.fineMergeGas.value)) break;
      const a = fine ? TP.fineCellMm.value : TP.septalCellMm.value;
      const access = fine ? TP.fineAccessMm2.value : TP.septalAccessMm2.value;
      const kappa0 = Math.min(1, access / (2 * Math.PI * g.sigmaPhysMm * g.sigmaElevMm));
      const skirtMax = SKIRT_CELL_FRACTION * a;
      const spread = fine ? 0 : BP.trapExtentSpread.value;
      const rl = WINDOW_SIGMAS * Math.min(BP.beamSkirtWidth.value * g.sigmaDrawMm * (1 + spread), skirtMax);
      // la caja en el mapa de la ventana: (Δu, Δz) = M·(Δlat, Δelev), M = k⁻¹
      const hu = Math.min(Math.hypot(rl * M[0], rel * M[1]), 1.5 * a);
      const hz = Math.min(Math.hypot(rl * M[2], rel * M[3]), 1.5 * a);
      const offset = fine ? 0.5 : 0;
      const i0 = Math.floor((g.u - hu) / a + offset);
      const j0 = Math.floor((g.z - hz) / a + offset);
      const ni = Math.min(Math.floor((g.u + hu) / a + offset) - i0, 3);
      const nj = Math.min(Math.floor((g.z + hz) / a + offset) - j0, 3);
      for (let di = 0; di <= ni; di++)
        for (let dj = 0; dj <= nj; dj++) {
          const c = trapCell(i0 + di, j0 + dj, seedU, fine);
          if (!trapOpen(c, q, fine)) continue;
          const du = c.u - g.u;
          const dz = c.z - g.z;
          const [dl, de] = trapOffset(g, du, dz);
          // decisión 103: la extensión propia de la trampa y el faldón del haz
          const sL = fine ? g.sigmaDrawMm : trapSigmaMm(c.hash, g.sigmaDrawMm);
          const sK = Math.min(BP.beamSkirtWidth.value * sL, skirtMax);
          const ge = Math.exp((-0.5 * de * de) / (g.sigmaElevMm * g.sigmaElevMm));
          const w = ge * Math.exp((-0.5 * dl * dl) / (sL * sL));
          const ws = BP.beamSkirtAmplitude.value * ge * Math.exp((-0.5 * dl * dl) / (sK * sK));
          if (w + ws < MIN_TRAP_WEIGHT) continue;
          eta += kappa0 * c.size * w;
          if (w >= MIN_TRAP_WEIGHT) traps++;
          if (tau >= 0) {
            const point = historical108 || fine;
            const bias = point ? 0 : escapeBias(c.hash, stretched, dl, sL / g.sigmaDrawMm - 1, g.k[0], g.k[1]);
            const s = ringDown(c.hash, stretched, slideMm, dl, weights, point, bias);
            const kr =
              Math.sqrt(1 + bias) *
              kappa0 *
              c.size *
              (w + ws * skirtSurvival(dl, sK, tau - early, loss)) *
              ringReach(c.hash, early, lateInTissue);
            re += kr * s[0];
            im += kr * s[1];
          }
        }
    }
  }
  eta = Math.min(eta, ETA_MAX);
  const decay = trapDecay(tau, early, loss);
  re *= TRAP_SOURCE * decay;
  im *= TRAP_SOURCE * decay;
  if (g && alveolar > 0 && tau >= 0) {
    const diffuseDecay = Math.exp(-tau / BP.ringDownEfoldMm.value - loss - material * alveolar * CONNECTIVE_ENTRY);
    const d = diffuseField(g.u, g.z, stretched, seedU);
    re += ALVEOLAR_SOURCE * alveolar * diffuseDecay * d[0];
    im += ALVEOLAR_SOURCE * alveolar * diffuseDecay * d[1];
  }
  return { re, im, rho: (1 - eta) * (1 - alveolar), eta, alveolar, traps };
}
