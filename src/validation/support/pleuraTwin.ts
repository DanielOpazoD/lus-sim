/**
 * Gemelo en CPU de las pasadas B → C → D → G de la mirada 0 para la pleura parietal y la cortina (decisión 61),
 * sobre una pared plana extruida en elevación: piel 2 mm, grasa 14 mm y músculo 12 mm (el adulto de
 * referencia) paralelos a la tangente de la cara, con las capas de la decisión 62 (Scarpa, fascia profunda, los
 * dos planos intermusculares de la pared lateral, transversalis, grasa preperitoneal y peritoneo, planas y con
 * sus caras; sin la textura de septos y estrías ni la variación de las caras), y debajo la lámina de pulmón de
 * la cortina (a partir del
 * borde, en la dirección lateral de la imagen, que aquí es la craneocaudal: l_z = cos θ, e_z = 0, como la
 * ventana del flanco) o la cápsula y el hígado. Usa las funciones de producción: el moteado anclado de tres
 * planos (`anchoredSliceField`), los grumos y la heterogeneidad (`speckleField.ts`), el eco de las caras
 * (`interfaceEchoField`) y todo el modelo de la pleura (`pleura.ts`: línea pleural y réplicas, serie de la
 * pared, deslizamiento y fracción de aire). La transmisión es la analítica de las capas a la frecuencia B
 * efectiva y bajo la pleura se prolonga por el tejido de detrás. C, D y la envolvente,
 * como `interfaceTwin.ts`. El banco conserva el gris histórico y mide además con G y el preajuste pulmonar.
 * Lo usa `pleuraTwin.test.ts` (lento) para las métricas del banco de la decisión 61 antes de la GPU.
 */
import { Interface } from '../../anatomy/interfaces';
import { WALL as WALL_LAYERS, preperitonealMm } from '../../anatomy/organs/wall';
import { TISSUES, Tissue, attenuationDbPerCm } from '../../anatomy/tissues';
import type { Vec3 } from '../../core/vec3';
import { lateralFwhmMm } from '../../ultrasound/beamModel';
import { greyOfLevel, levelOfGrey } from '../../ultrasound/greyMap';
import { filteredEnvelope, HISTORIC_MAP } from './interfaceTwin';
import { interfaceEchoField } from '../../ultrasound/interfaceEcho';
import {
  CURTAIN_MIN_AIR,
  WALL_COPY_FACE_GAIN,
  curtainAirFraction,
  curtainEdgeSigmaMm,
  elevSigmaMm,
  pleuraCoherence,
  pleuraPulseEcho,
  pleuraSeriesEcho,
  pleuraBandAmplitude,
  CURTAIN_GAS_KIND,
  pleuraTerms,
  PLEURA_SERIES_FLOOR,
  hazeField,
  pleuraEchoSplit,
  pleuraLineGrain,
  pleuraRoughness,
  slidingScatter,
  unrolledPleura,
} from '../../ultrasound/pleura';
import { surfaceGains } from '../../ultrasound/lungSurface';
import { RECEIVER_NOISE } from '../../ultrasound/receiver';
import { SUB_BAND_GAIN } from '../../ultrasound/frequencyCompound';
import { ALVEOLAR_SOURCE, B_LINES, TRAP_SOURCE } from '../../ultrasound/bLines';
import {
  diffuseField,
  ringDown,
  trapDecay,
  trapGeometry,
  trapOffset,
  trapScan,
  type BLineSample,
  type TrapGeometry,
} from '../../ultrasound/bLineTraps';
import { seedBits } from '../../anatomy/organs/subpleuralTraps';
import { SUBPLEURAL_TRAPS } from '../../anatomy/organs/subpleural';
import type { SubpleuralQuad } from '../../physiology/lungAeration';
import {
  TISSUE_SALT_STEP,
  anchoredClumpGain,
  anchoredSliceField,
  heterogeneityDb,
  type SpeckleAnchor,
} from '../../ultrasound/speckleField';

export const LINES = 192;
export const HALF = (34 * Math.PI) / 180;
export const RC = 60;
export const FINE = 1024;
const LATTICE = 0.42;
export const FOCUS = 90;
const ELEV_FOCUS = 80;
const F_B = 2.5;
const DR_DB = 70;
const K0 = (2 * Math.PI) / (1540 / 3.5e3);
const Y_LIVER = levelOfGrey(100 / 255, ...HISTORIC_MAP);
/** Techo de la compensación nominal + TGC (dB), el del renderizador. */
const TGC_CAP_DB = 50;

/** Pared del adulto de referencia (mm): la pleura está a WALL[2] bajo la cara, en y. */
export const WALL = [2, 16, 28] as const;
const CAPSULE_MM = 0.8;
/** Eje de elevación de este gemelo (la pared es extruida en x): por él hierve la arena al deslizarse (`slidingLattice`). */
const ELEVATION: Vec3 = [1, 0, 0];
/**
 * Caras de la pared plana (decisión 62, `organs/wall.ts` sin ondulación, en la pared lateral): profundidad de
 * cada una bajo la cara. La transversalis deja la grasa preperitoneal del hábito encima de la pleura.
 */
const TRANSVERSALIS = WALL[2] - preperitonealMm(WALL[1] - WALL[0]);
const FACES: readonly (readonly [Interface, number])[] = [
  [Interface.SkinFat, WALL[0]],
  [Interface.Scarpa, WALL[0] + WALL_LAYERS.scarpaFraction * (WALL[1] - WALL[0])],
  [Interface.DeepFascia, WALL[1]],
  [Interface.ObliquePlane, WALL[1] + WALL_LAYERS.planeFractions[0] * (TRANSVERSALIS - WALL[1])],
  [Interface.TransversusPlane, TRANSVERSALIS - WALL_LAYERS.planeFractions[1] * (TRANSVERSALIS - WALL[1])],
  [Interface.Transversalis, TRANSVERSALIS],
  [Interface.Peritoneum, WALL[2]],
];

/**
 * Cara de la capa que dibuja la muestra de la pared a la profundidad y y su distancia (`wallFace` de la
 * anatomía: la más cercana de su capa, a igualdad la de fuera); null fuera de la pared.
 */
function flatWallFace(y: number): [Interface, number] | null {
  if (y < 0 || y >= WALL[2]) return null;
  if (y < WALL[0]) return [Interface.SkinFat, WALL[0] - y];
  // las caras que conoce cada capa: grasa, piel/Scarpa/fascia; músculo, fascia/planos/transversalis; grasa
  // preperitoneal, transversalis/peritoneo
  const own = y < WALL[1] ? [0, 1, 2] : y < TRANSVERSALIS ? [2, 3, 4, 5] : [5, 6];
  let best: [Interface, number] = [FACES[own[0]][0], Math.abs(y - FACES[own[0]][1])];
  for (const k of own.slice(1)) {
    const dist = Math.abs(y - FACES[k][1]);
    if (dist < best[1]) best = [FACES[k][0], dist];
  }
  return best;
}

export const thetaOf = (u: number): number => -HALF + (2 * HALF * (u + 0.5)) / LINES;
const linePitch = (r: number): number => (RC + r) * ((2 * HALF) / (LINES - 1));
const latSigmaMm = (r: number, focus = FOCUS): number => lateralFwhmMm(r, focus) / 2.3548;
/** Distancia de la línea θ a la pleura (plano y = 28 mm bajo la cara). */
export const pleuraDepth = (th: number): number => (RC + WALL[2]) / Math.cos(th) - RC;
/** Posición lateral (mm) del cruce de la línea θ con la pleura: la z anatómica de este gemelo. */
export const pleuraLateral = (th: number): number => (RC + pleuraDepth(th)) * Math.sin(th);

export interface PleuraTwinOpts {
  depth?: number;
  seed?: number;
  /** Borde de la cortina en la coordenada lateral de la pleura (mm); −∞: cortina entera, +∞: sin cortina. */
  edgeMm: number;
  /** Corte de una lesión sobre la pared plana. El cruce puede estar hundido y la línea, atenuada o inflamada. */
  surfaceAt?: (z: number) => { inside: number; glow: number; loss: number; acute: number };
  /** Descenso del pulmón (mm): mueve el deslizamiento, no la pared. */
  caudalMm?: number;
  /** Semilla del ruido del receptor (cada cuadro, otra). */
  noiseSeed?: number;
  /**
   * Qué partes del pulmón se suman (todas por omisión): para separar su contribución en la neblina; la serie, además, con la
   * copia espejo y la directa por separado (decisión 38).
   */
  parts?: { pleura?: boolean; series?: boolean; mirror?: boolean; forward?: boolean; sliding?: boolean; tissue?: boolean };
  /** Ganancia del eco de las caras en las copias de la pared (`WALL_COPY_FACE_GAIN` por omisión): su rango. */
  wallCopyFaceGain?: number;
  /**
   * lus-sim (decisión 51): la fracción de gas subpleural, la misma en todo el pulmón (sin ella, la normal: sin trampas). Las
   * trampas viven en el mapa (u, z) de la pleura plana: u, la elevación (0 en el plano) y z, la coordenada lateral de la pleura
   * con el pulmón en espiración (z + `caudalMm`, como el deslizamiento).
   */
  gas?: number;
  /** Corte longitudinal del mapa del paciente (112). La altura central se expresa en el mismo marco que la aireación. */
  regionalGas?: { zMm: number; minGas: number; quadAt: (u: number, z: number) => SubpleuralQuad };
  /** Fracción de conectivo en las trampas del corte (111). Por omisión, agua. */
  connective?: number;
  /** Semilla de las trampas (la del paciente: `seedBits`); 921 por omisión, la del paciente por omisión. */
  trapSeed?: number;
  /** Foco de emisión (mm) del haz de la imagen (D y las trampas); `FOCUS` por omisión. */
  focusMm?: number;
  /** Desplazamiento elevacional del plano (mm): otro corte del mismo pulmón. */
  elevationMm?: number;
  /** Decisión 69: la pleura con su rugosidad media en todas partes (la referencia de los niveles), sin variación ni parte difusa. */
  evenPleura?: boolean;
  /** Sin la reirradiación de las trampas (solo su pérdida en la serie): la mutación de las pruebas. */
  noReradiation?: boolean;
  /** Control de la decisión 105 sobre una pleura plana sana, solo el núcleo axial. */
  noWings?: boolean;
  /** Control de la decisión 190, sin proyección en los retornos de la pleura plana. */
  noProjection?: boolean;
  /** Control 199: aplicar la pérdida local una sola vez. */
  singleGrain?: boolean;
  /**
   * Calibración (decisión 51): en lugar de la población, una sola trampa con κ = 1 en (u, z) = (0, `zMm`) del mapa, o el campo
   * difuso con ηa fijo en todo el pulmón; sin pérdida en la serie, para medir solo la reirradiación frente a la línea pleural.
   */
  forced?: {
    trapZMm?: number;
    alveolar?: number;
    hash?: number;
    /** Con la fracción del haz que entra de la física (κ0 = min(1, A/(2π·σl·σe)), la de `trapScan`) en lugar de κ = 1. */
    physicalKappa?: boolean;
    /** Desplazamiento elevacional de la trampa (mm). */
    trapUMm?: number;
  };
}

export interface PleuraTwinOut {
  /** Suma de cuadrados por incidencia antes de interferencia y recepción, en la rama de textura local. */
  specularEnergy: number[];
  env: Float32Array;
  nv: number;
  dr: number;
  depth: number;
  /** Por línea: distancia a la pleura, fracción de aire e incidencia (rad). */
  D: Float64Array;
  fAir: Float64Array;
  /** Por línea (decisión 51): la fracción del haz que entra en las trampas η, la reflexión que queda ρ y las trampas que ve. */
  eta: Float64Array;
  rho: Float64Array;
  traps: Float64Array;
}

/** Tejido de la pared plana en la profundidad y (mm bajo la cara). */
function wallTissue(y: number): Tissue {
  if (y < 0) return Tissue.Air;
  if (y < WALL[0]) return Tissue.Skin;
  if (y < WALL[1]) return Tissue.Fat;
  if (y < TRANSVERSALIS) return Tissue.Muscle;
  if (y < WALL[2]) return Tissue.Fat;
  if (y < WALL[2] + CAPSULE_MM) return Tissue.LiverCapsule;
  return Tissue.Liver;
}

/** Transmisión de amplitud ida y vuelta hasta r por la línea θ (sin la cortina: la del tejido de detrás). */
function transmission(th: number, r: number): number {
  const c = Math.cos(th);
  const yOf = (rr: number) => (RC + rr) * c - RC;
  const y = yOf(r);
  // longitudes en cada capa a lo largo de la línea (capas planas: espesor / cosθ)
  const bounds = [0, WALL[0], WALL[1], TRANSVERSALIS, WALL[2], Infinity];
  const tissues = [Tissue.Skin, Tissue.Fat, Tissue.Muscle, Tissue.Fat, Tissue.Liver];
  const y0 = yOf(0);
  let db = 0;
  for (let i = 0; i < tissues.length; i++) {
    const a = Math.max(bounds[i], y0);
    const b = Math.min(bounds[i + 1], y);
    if (b > a) db += 2 * attenuationDbPerCm(tissues[i], F_B) * ((b - a) / c / 10);
  }
  return 10 ** (-db / 20);
}

function rot(seed: number): [Vec3, Vec3, Vec3] {
  const ax = 0.37 + seed * 0.11;
  const ay = 0.61 + seed * 0.07;
  const az = 0.23 + seed * 0.13;
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(ax), Math.sin(ax), Math.cos(ay), Math.sin(ay), Math.cos(az), Math.sin(az)];
  return [
    [cy * cz, sx * sy * cz + cx * sz, -cx * sy * cz + sx * sz],
    [-cy * sz, -sx * sy * sz + cx * cz, cx * sy * sz + sx * cz],
    [sy, -sx * cy, cx * cy],
  ];
}

/** Generador determinista (mulberry32) para el ruido del receptor. */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * La reirradiación de una sola trampa con κ = 1 en (0, `trapZMm`) del mapa (su peso en la línea, el de `trapScan`) o del campo
 * difuso con ηa fijo, sin pérdida en la serie (ρ = 1): la calibración de la decisión 51.
 */
function forcedSample(g: TrapGeometry, f: NonNullable<PleuraTwinOpts['forced']>, tau: number, seedU: number): BLineSample {
  let re = 0;
  let im = 0;
  if (tau >= 0) {
    if (f.trapZMm !== undefined) {
      const decay = trapDecay(tau);
      const du = (f.trapUMm ?? 0) - g.u;
      const dz = f.trapZMm - g.z;
      const [dl, de] = trapOffset(g, du, dz);
      const w = Math.exp(-0.5 * ((dl * dl) / (g.sigmaDrawMm * g.sigmaDrawMm) + (de * de) / (g.sigmaElevMm * g.sigmaElevMm)));
      const s = ringDown(f.hash ?? 12345, tau);
      const kappa = f.physicalKappa
        ? Math.min(1, SUBPLEURAL_TRAPS.params.septalAccessMm2.value / (2 * Math.PI * g.sigmaPhysMm * g.sigmaElevMm))
        : 1;
      re += TRAP_SOURCE * decay * kappa * w * s[0];
      im += TRAP_SOURCE * decay * kappa * w * s[1];
    }
    if (f.alveolar) {
      const decay = Math.exp(-tau / B_LINES.params.ringDownEfoldMm.value);
      const d = diffuseField(g.u, g.z, tau, seedU);
      re += ALVEOLAR_SOURCE * f.alveolar * decay * d[0];
      im += ALVEOLAR_SOURCE * f.alveolar * decay * d[1];
    }
  }
  return { re, im, rho: 1, eta: 0, alveolar: f.alveolar ?? 0, traps: f.trapZMm === undefined ? 0 : 1 };
}

export function simulatePleura(o: PleuraTwinOpts): PleuraTwinOut {
  const depth = o.depth ?? 180;
  const dr = depth / FINE;
  const seed = o.seed ?? 1;
  const caudal = o.caudalMm ?? 0;
  const [a, b, e] = rot(seed);
  const O: Vec3 = [13.7 * seed + 3.1, -7.3 * seed + 41.9, 5.5 * seed + 17.3];
  const anchor: SpeckleAnchor = { e, p: O, parity: 0 };
  const st = { a: anchor, b: anchor, w: 1 };
  const salt = ((seed * 131) % 1000) / 7;
  const embed = (x: number, y: number): Vec3 => [O[0] + x * a[0] + y * b[0], O[1] + x * a[1] + y * b[1], O[2] + x * a[2] + y * b[2]];
  const noise = rng(o.noiseSeed ?? 7);
  const parts = { pleura: true, series: true, mirror: true, forward: true, sliding: true, tissue: true, ...o.parts };
  const copyFaceGain = o.wallCopyFaceGain ?? WALL_COPY_FACE_GAIN;
  /** Campo de la pasada B de un tejido en (x, y): el plano central o los tres planos de elevación. */
  const fieldAt = (x: number, y: number, r: number, planes: boolean): [number, number] => {
    const t = wallTissue(y);
    const back = TISSUES[t].backscatter;
    if (back <= 0) return [0, 0];
    const se = elevSigmaMm(r, ELEV_FOCUS);
    const m = embed(x, y);
    const s = salt + t * TISSUE_SALT_STEP;
    let g = back;
    if (t === Tissue.Liver || t === Tissue.Muscle) g *= 10 ** (heterogeneityDb(m, salt) / 20);
    const clump = TISSUES[t].speckleClump ?? 0;
    if (clump > 0) g *= anchoredClumpGain(m, se, clump, salt, t * TISSUE_SALT_STEP, st);
    const f0 = anchoredSliceField(m, LATTICE, se, s, anchor);
    if (!planes) return [f0[0] * g, f0[1] * g];
    const f1 = anchoredSliceField([m[0] + e[0] * se, m[1] + e[1] * se, m[2] + e[2] * se], LATTICE, se, s, anchor);
    const f2 = anchoredSliceField([m[0] - e[0] * se, m[1] - e[1] * se, m[2] - e[2] * se], LATTICE, se, s, anchor);
    const l0 = Math.hypot(f0[0], f0[1]);
    const side = 0.5 * l0 + 0.25 * (Math.hypot(f1[0], f1[1]) + Math.hypot(f2[0], f2[1]));
    return l0 > 1e-6 ? [(f0[0] * side * g) / l0, (f0[1] * side * g) / l0] : [0, 0];
  };
  /** Eco de la cápsula (cara de un lado, la cápsula es su dueña) en y. */
  const capsuleEcho = (y: number, cosI: number): number =>
    y >= WALL[2] && y < WALL[2] + CAPSULE_MM ? interfaceEchoField(Interface.LiverCapsule, cosI, 1, (y - WALL[2]) / cosI, K0) : 0;
  /** Eco de la cara de la capa de la pared en y (planas: |∇| = 1, incidencia la de la línea). */
  const wallEcho = (y: number, cosI: number): number => {
    const f = flatWallFace(y);
    return f ? interfaceEchoField(f[0], cosI, 1, f[1] / cosI, K0) : 0;
  };
  const nv = FINE;
  const specularEnergy: number[] = [];
  const raw = new Float32Array(nv * LINES * 2);
  const Ds = new Float64Array(LINES);
  const fAirs = new Float64Array(LINES);
  const etas = new Float64Array(LINES);
  const rhos = new Float64Array(LINES).fill(1);
  const trapsBy = new Float64Array(LINES);
  const focus = o.focusMm ?? FOCUS;
  const gas = o.gas;
  const uniform: (SubpleuralQuad & { connective?: number }) | null =
    gas === undefined ? null : { j: 0, i: 0, g: [gas, gas, gas, gas], connective: o.connective };
  const seedU = seedBits(o.trapSeed ?? 921);
  for (let u = 0; u < LINES; u++) {
    const th = thetaOf(u);
    const c = Math.cos(th);
    const sn = Math.sin(th);
    const xP = pleuraLateral(th);
    const lesion = o.surfaceAt?.(xP + caudal);
    const D = pleuraDepth(th) + (lesion?.inside ?? 0) / c;
    const kind = lesion?.inside ? 1 : CURTAIN_GAS_KIND;
    const rough = lesion?.loss ?? 0;
    const acute = kind === CURTAIN_GAS_KIND ? (lesion?.acute ?? 0) : 0;
    const cosI = kind === 1 ? 1 : c;
    const surface = surfaceGains(kind, lesion?.glow ?? 0, rough, cosI);
    const chi = pleuraCoherence(cosI, K0);
    const sigma = curtainEdgeSigmaMm(elevSigmaMm(D, ELEV_FOCUS) * Math.SQRT1_2, latSigmaMm(D, focus), 0, c);
    const fAir = curtainAirFraction(xP - o.edgeMm, sigma);
    const curtain = fAir >= CURTAIN_MIN_AIR;
    Ds[u] = D;
    fAirs[u] = curtain ? fAir : 0;
    const tD = transmission(th, D);
    const T = (d: number) => transmission(th, Math.min(d, D));
    const pD: Vec3 = [0, lesion?.inside ?? 0, xP];
    const pU = unrolledPleura(0, pD[1], xP);
    // las trampas de la línea (decisión 51): el mapa (u, z) = (elevación, lateral + descenso); la dirección lateral de la línea
    // θ corre sobre la pleura con cos θ
    const arc = o.elevationMm ?? 0;
    const z = (o.regionalGas?.zMm ?? 0) + xP + caudal;
    const quad = o.regionalGas?.quadAt(arc, z) ?? uniform;
    const geom: TrapGeometry | null =
      (quad || o.forced) && curtain
        ? trapGeometry(arc, z, 0, c, 1, 0, latSigmaMm(D, focus), linePitch(D), elevSigmaMm(D, ELEV_FOCUS) * Math.SQRT1_2)
        : null;
    const forced = o.forced;
    const at = (tau: number): BLineSample | null => {
      if (forced && geom) return forcedSample(geom, forced, tau, seedU);
      return quad && curtain ? trapScan(geom, quad, o.regionalGas?.minGas ?? gas!, seedU, tau, caudal) : null;
    };
    const top = at(-1);
    const rho = top?.rho ?? 1;
    etas[u] = top?.eta ?? 0;
    rhos[u] = rho;
    trapsBy[u] = top?.traps ?? 0;
    for (let v = 0; v < nv; v++) {
      const r = (v + 0.5) * dr;
      const x = (RC + r) * sn;
      const y = (RC + r) * c - RC;
      const under = curtain && r > D;
      let re = 0;
      let im = 0;
      const wTissue = under ? 1 - fAir : 1;
      if (wTissue >= CURTAIN_MIN_AIR && (parts.tissue || !under)) {
        const f = fieldAt(x, y, r, true);
        const tr = transmission(th, r);
        re += (f[0] + (curtain && y >= WALL[2] && !under ? 0 : capsuleEcho(y, c)) + wallEcho(y, c)) * tr * wTissue;
        im += f[1] * tr * wTissue;
      }
      if (curtain) {
        let ar = 0;
        let ai = 0;
        for (const term of pleuraTerms(r, D, tD, chi * surface.coherence, T, undefined, rho)) {
          if (term.family === 'pleura') {
            // con la rugosidad local de la pleura (decisión 69, `pleuraAndSliding` de la GPU): su parte especular y la difusa, con
            // el grano de la arena
            if (!parts.pleura) continue;
            const profile =
              kind === CURTAIN_GAS_KIND && (term.order === 1 ? o.noWings : o.noProjection)
                ? pleuraSeriesEcho(cosI, term.depth, K0)
                : pleuraPulseEcho(cosI, term.depth, K0, D, term.order, kind);
            const echo = term.gain * surface.line * profile;
            if (!(echo > PLEURA_SERIES_FLOOR)) continue;
            if (o.evenPleura) {
              ar += echo;
              continue;
            }
            const split = pleuraEchoSplit(chi, pleuraRoughness(pD, caudal, salt));
            const s = slidingScatter(pU, [0, -1, 0], caudal, r - D, salt, 0, ELEVATION);
            const specular =
              echo *
              split.specular *
              pleuraLineGrain(pD, caudal, salt, rough, kind === CURTAIN_GAS_KIND && !o.singleGrain ? term.order : 1);
            specularEnergy[term.order] = (specularEnergy[term.order] ?? 0) + (fAir * specular) ** 2;
            ar += specular + echo * split.diffuse * s[0];
            ai += echo * split.diffuse * s[1];
            continue;
          }
          if (!parts.series || !parts[term.family]) continue;
          const d = term.depth;
          const yd = (RC + d) * c - RC;
          const f = fieldAt((RC + d) * sn, yd, d, false);
          // la copia de la pared lleva el eco de cara plana de sus capas (wallFaceEchoFlat de la GPU, degradado
          // en el camino de la reverberación: WALL_COPY_FACE_GAIN)
          ar += (f[0] + copyFaceGain * wallEcho(yd, c)) * term.gain;
          ai += f[1] * term.gain;
        }
        if (under && parts.sliding) {
          const s = hazeField(pU, [0, -1, 0], caudal, r - D, salt, 0, ELEVATION);
          ar += s[0] * tD;
          ai += s[1] * tD;
          if (lesion) {
            const band = pleuraBandAmplitude(pD, caudal, salt, r - D, rough, acute, cosI);
            if (band > 0) {
              const moving = slidingScatter(pU, [0, -1, 0], caudal, r - D, salt, 0, ELEVATION);
              ar += moving[0] * band * tD;
              ai += moving[1] * band * tD;
            }
          }
        }
        if (under && (quad || forced) && !o.noReradiation) {
          const b = at(r - D)!;
          ar += b.re * tD * surface.beam;
          ai += b.im * tD * surface.beam;
        }
        re += fAir * ar;
        im += fAir * ai;
      }
      // ruido del receptor, nuevo en cada cuadro
      const n1 = Math.max(1e-12, noise());
      const n2 = noise();
      const rad = Math.sqrt(-2 * Math.log(n1)) * (RECEIVER_NOISE / SUB_BAND_GAIN);
      const i = v * LINES + u;
      raw[i * 2] = re + rad * Math.cos(2 * Math.PI * n2);
      raw[i * 2 + 1] = im + rad * Math.sin(2 * Math.PI * n2);
    }
  }
  const env = filteredEnvelope(raw, nv, LINES, dr, focus);
  return { env, nv, dr, depth, specularEnergy, D: Ds, fAir: fAirs, eta: etas, rho: rhos, traps: trapsBy };
}

/** Mediana de la envolvente del hígado puro con transmisión 1 (la referencia del gris 100). */
export function liverReference(seed = 1): number {
  const o = simulatePleura({ edgeMm: Infinity, seed });
  const vals: number[] = [];
  for (let v = 0; v < o.nv; v++) {
    const r = (v + 0.5) * o.dr;
    if (r < 60 || r > 120) continue;
    for (let u = 30; u < LINES - 30; u++) vals.push(o.env[v * LINES + u] / transmission(thetaOf(u), r));
  }
  vals.sort((x, y) => x - y);
  return vals[vals.length >> 1];
}

/** Gris de la envolvente a la profundidad r en el mapa del banco histórico: compensación nominal (hígado) y el hígado puro a 100. */
export function greyAt(env: number, r: number, liverMed: number): number {
  const comp = Math.min(TGC_CAP_DB, 2 * attenuationDbPerCm(Tissue.Liver, F_B) * (r / 10));
  const y = Y_LIVER + (20 * Math.log10(Math.max(env, 1e-12) / liverMed) + comp) / DR_DB;
  return 255 * greyOfLevel(y, ...HISTORIC_MAP);
}

/**
 * Nivel mostrado en dB de la envolvente sobre la mediana del hígado puro, con el recorte de la pantalla de rango dinámico
 * `DR_DB` cuyo blanco está en `whiteDb` (sobre el hígado), Infinity sin techo. La aplicación mide sin techo (`bLineClip`: el mapa
 * de grises comprime y no recorta); un clip de un equipo que sí recorta tiene el suyo, y las pruebas del detector lo ponen 1 dB
 * sobre la pleura normal, el caso más exigente. El suelo, el negro, va con el blanco: `DR_DB` por debajo.
 */
export function displayLevelAt(env: number, r: number, liverMed: number, whiteDb: number): number {
  return Math.min(whiteDb, Math.max(whiteDb - DR_DB, levelDbAt(env, r, liverMed)));
}

/** Nivel mostrado en dB (sin recortar) de la envolvente, sobre la mediana del hígado puro. */
export function levelDbAt(env: number, r: number, liverMed: number): number {
  const comp = Math.min(TGC_CAP_DB, 2 * attenuationDbPerCm(Tissue.Liver, F_B) * (r / 10));
  return 20 * Math.log10(Math.max(env, 1e-12) / liverMed) + comp;
}

/** Envolvente de la línea u a la profundidad r, interpolada entre muestras. */
export function envAt(o: PleuraTwinOut, u: number, r: number): number {
  const x = r / o.dr - 0.5;
  const i = Math.max(0, Math.min(o.nv - 2, Math.floor(x)));
  const f = Math.min(1, Math.max(0, x - i));
  return o.env[i * LINES + u] * (1 - f) + o.env[(i + 1) * LINES + u] * f;
}

/** Anchura del pico contiguo a media altura desde cero. Interpola ambos cruces, sin redondear al píxel. */
export function halfPeakWidth(profile: readonly number[], dr: number, top = profile.indexOf(Math.max(...profile))): number {
  const peak = profile[top];
  const crossing = (step: number) => {
    let i = top;
    while (profile[i + step] >= peak / 2) i += step;
    if (i + step < 0 || i + step >= profile.length) return Number.NaN;
    return i + (step * (profile[i] - peak / 2)) / (profile[i] - profile[i + step]);
  };
  return dr * (crossing(1) - crossing(-1));
}

export const median = (a: readonly number[]): number => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[s.length >> 1] : Number.NaN;
};

/** Anchura (mm) a media altura de la autocorrelación de la envolvente (sin la media), en una lista de tramos. */
export function acfWidthMm(series: readonly (readonly number[])[], stepMm: number, maxLag = 30): number {
  const acc = new Float64Array(maxLag + 1);
  let n = 0;
  for (const s of series) {
    if (s.length < maxLag + 4) continue;
    const m = s.reduce((x, y) => x + y, 0) / s.length;
    const vr = s.reduce((x, y) => x + (y - m) ** 2, 0) / s.length;
    if (!(vr > 0)) continue;
    for (let l = 0; l <= maxLag; l++) {
      let c = 0;
      for (let i = 0; i + l < s.length; i++) c += (s[i] - m) * (s[i + l] - m);
      acc[l] += c / (s.length - l) / vr;
    }
    n++;
  }
  for (let l = 0; l <= maxLag; l++) acc[l] /= n;
  for (let l = 1; l <= maxLag; l++)
    if (acc[l] < 0.5) {
      const f = (acc[l - 1] - 0.5) / (acc[l - 1] - acc[l]);
      return 2 * (l - 1 + f) * stepMm;
    }
  return 2 * maxLag * stepMm;
}

/** Correlación de Pearson. */
export function pearson(a: readonly number[], b: readonly number[]): number {
  const ma = a.reduce((x, y) => x + y, 0) / a.length;
  const mb = b.reduce((x, y) => x + y, 0) / b.length;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < a.length; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return sab / Math.sqrt(saa * sbb);
}
