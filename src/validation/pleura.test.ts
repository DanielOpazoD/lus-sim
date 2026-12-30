import { PLEURA_TEXTURE } from '../ultrasound/pleuraTexture';
import { describe, expect, it } from 'vitest';
import {
  FIRST_WALL_INTERFACE,
  INTERFACES,
  INTERFACE_GLSL_NAME,
  Interface,
  LAST_WALL_INTERFACE,
  interfaceReflectivity,
} from '../anatomy/interfaces';
import { CARDIAC_TISSUES } from '../anatomy/organs/heart';
import { lungEdgeZ } from '../anatomy/organs/lungBorder';
import { wallArc } from '../anatomy/organs/wall';
import { AnatomyScene, type SceneInstant } from '../anatomy/scene';
import { ANATOMY_GLSL } from '../anatomy/gpu/anatomy.glsl';
import { sdDiaphragm, torsoNormal, torsoSkinPoint } from '../anatomy/primitives';
import { TISSUES, Tissue, attenuationDbPerCm } from '../anatomy/tissues';
import { cross, normalize, type Vec3 } from '../core/vec3';
import { CONVEX_C35, lineDirection, pointOnLine, probeFrame, type ProbeFrame, type ProbePose } from '../probe/probe';
import { CONVEX_BEAM, lateralSigmaMm } from '../ultrasound/beamModel';
import {
  IFACE_K_DB,
  IFACE_SHIFT_MM,
  IFACE_SLOPE_REF,
  facetLobe,
  interfaceEchoField,
  interfaceUniforms,
  roughnessCoherence,
} from '../ultrasound/interfaceEcho';
import {
  CURTAIN_CONTIGUOUS_SEGMENTS,
  CURTAIN_GAS_KIND,
  CURTAIN_MIN_AIR,
  CURTAIN_RECORD_MM,
  CURTAIN_TAPER_MM,
  PLEURA_GLSL,
  PLEURA_RP,
  PLEURA_RT,
  PLEURA_SERIES_FLOOR,
  PLEURA_WALL_FIELD_BOUND,
  WALL_COPY_FACE_GAIN,
  WALL_COPY_FACE_GAIN_RANGE,
  SLIDING_AX_MM,
  SLIDING_BOIL_DEPTH_MM,
  SLIDING_BOIL_MM,
  SLIDING_DB,
  SLIDING_EFOLD_MM,
  SLIDING_LAT_MM,
  SLIDING_PSF_GAIN_DB,
  SLIDING_SALT,
  aLineGain,
  aLineOrder,
  curtainAirFraction,
  curtainEdgeSigmaMm,
  edgeWidth1090Mm,
  elevSigmaMm,
  forwardGain,
  mirrorGain,
  normalCdf,
  pleuraCapMm,
  pleuraCoherence,
  pleuraRoundTrip,
  pleuraSeriesDepths,
  pleuraSeriesEcho,
  pleuraPulseEcho,
  pleuraBandAmplitude,
  pleuraTerms,
  slidingAmplitude,
  hazeField,
  pleuraEchoSplit,
  LINE_GRAIN_BIAS,
  pleuraLineGrain,
  pleuraRoughness,
  slidingField,
  slidingLattice,
  hazeTurn,
  HAZE_TURN,
  HAZE_INSIDE,
  unrolledPleura,
} from '../ultrasound/pleura';
import { glslFloat } from '../ultrasound/receiver';
import { MEDIUM_CURTAIN } from '../ultrasound/medium';
import {
  FRAG_MEDIUM_CORE,
  FRAG_MEDIUM_CORE_STEERED,
  FRAG_MEDIUM_SIDES,
  FRAG_MEDIUM_SIDES_STEERED,
  FRAG_RAWFIELD,
  FRAG_RAWFIELD_STEERED,
  FRAG_TRANS_HITS,
  FRAG_TRANS_SEGMENTS,
} from '../ultrasound/shaders/passes.glsl';
import { scattererField } from '../ultrasound/speckleField';
import { WALL_TEXTURE } from '../ultrasound/wallTexture';
import {
  GAS_DB_PER_CM,
  MIRROR_BISECTION_STEPS,
  STEERED_PREFIX_GLSL,
  lineHits,
  mirrorCrossing,
  pleuraCrossingLine,
  segmentDb,
  steeredPrefixDb,
  transmissionHitsLine,
  type HitsLine,
  type HitsLineQuery,
  curtainSegment,
} from '../ultrasound/transmission';
import { defaultPatient } from '../physiology/patientState';
import { rng } from './syntheticSpeckle';
import { emptyGrid } from './support/segmentGrid';
import { sceneQuery } from './support/lesionScene';

/**
 * Pleura parietal y cortina pulmonar (decisión 61): la cara nueva de la tabla, las amplitudes de la serie
 * de reverberaciones frente a los caminos acústicos, sin doble eco pleural, la fracción de aire del borde
 * blando, la clasificación sin la cortina, el deslizamiento anclado al pulmón y la pleura de A0 (tipo 3, sin
 * espejo) frente al espejo del diafragma, que no cambia. El gemelo B → C → D con los niveles de la imagen
 * está en `pleuraTwin.test.ts` (lento) y la geometría del camino dirigido en `steeredSample.test.ts`.
 *
 * lus-sim (decisión 10): el núcleo del pulmón de la imagen, portado idéntico (`pleura.ts`, `transmission.ts`),
 * con la escena del tórax. Las vistas de VExUS que se usan aquí son del tórax bajo (el 8.º espacio en la axilar
 * media, el flanco y la subcostal con el haz hacia la cúpula) y se conservan como poses de prueba (`LOWER_VIEWS`):
 * son las que tienen cortina y espejo del diafragma. Lo que comprueba los programas ensamblados de las pasadas A y B
 * volvió con la GPU (paso B2, decisión 12); el banco de la cortina de `app/fidelity.ts` aún no se porta (fase 2).
 */
/**
 * Vistas del tórax bajo (las poses de los puntos de partida de VExUS vexus-sim@52354d5:src/app/startPoints.ts,
 * usadas como entradas de prueba): el 8.º espacio intercostal en la línea axilar media a lo largo del espacio,
 * el flanco longitudinal abanicado hacia atrás y la subcostal paramediana con el haz basculado hacia la cúpula.
 */
const LOWER_VIEWS: Record<'intercostal' | 'flank' | 'subxiphoid', ProbePose> = {
  intercostal: { phi: Math.PI, z: 0, lift: 0, yaw: -1.15, rock: 0, tilt: 0 },
  flank: { phi: Math.PI * 1.04, z: -20, lift: 0, yaw: 0, rock: 0, tilt: -0.2 },
  subxiphoid: { phi: Math.PI / 2 + 0.2, z: -20, lift: 0, yaw: 0, rock: 0.45, tilt: 0 },
};
const K0 = (2 * Math.PI) / CONVEX_BEAM.lambdaMm;
const db = (x: number) => 20 * Math.log10(x);
const deg = Math.PI / 180;

describe('la cara de la pleura parietal (decisión 61)', () => {
  it('cada retorno adicional de la pleura parietal se proyecta sobre el eje de regreso del haz', () => {
    for (const degrees of [0, 5, 15, 30, 46]) {
      const angle = degrees * deg;
      const c = Math.cos(angle);
      const ratio = Math.max(0, Math.cos(2 * angle));
      for (const k of [2, 3, 4]) {
        const at = (delta: number) => pleuraPulseEcho(c, delta, K0, 20, k, CURTAIN_GAS_KIND);
        const primary = pleuraSeriesEcho(c, 0, K0);
        expect(primary).toBeGreaterThan(0);
        expect(at(0) / primary).toBeCloseTo(ratio ** (k - 1), 10);
        expect(at(-0.05)).toBeCloseTo(at(0.05), 10);
        expect(at(0)).toBeLessThanOrEqual(primary);
      }
      // No duplicar la pérdida de las superficies sumergidas.
      const submerged = pleuraPulseEcho(c, 0, K0, 20, 2, 2);
      expect(submerged).toBe(pleuraSeriesEcho(Math.max(0, 1 - 4 * (1 - c)), 0, K0));
    }
  });
  it('decisión 105: el eco directo se ensancha a ambos lados de D, sin ensanchar ni amplificar las réplicas', () => {
    for (const d of [15, 28, 60, 120]) {
      const echo = (delta: number, order = 1, kind = CURTAIN_GAS_KIND) => pleuraPulseEcho(1, delta, K0, d, order, kind);
      expect(echo(CONVEX_BEAM.lambdaMm)).toBeGreaterThan(pleuraSeriesEcho(1, CONVEX_BEAM.lambdaMm, K0));
      for (let i = 0; i <= 60; i++) {
        const delta = i / 50;
        expect(echo(delta)).toBeCloseTo(echo(-delta), 10);
        expect(echo(delta)).toBeLessThanOrEqual(echo(0));
        for (const k of [2, 3, 4]) expect(echo(delta, k)).toBe(pleuraSeriesEcho(1, delta, K0));
        expect(echo(delta, 1, 2)).toBe(pleuraSeriesEcho(1, delta, K0));
      }
    }
    expect(PLEURA_GLSL).toContain('k != 1.0 || kind < 2.5 || abs(delta) > PLEURA_REACH');
    expect(PLEURA_GLSL).toContain('pleuraSeriesEcho(cosI, delta - d) + pleuraSeriesEcho(cosI, delta + d)');
  });

  it('la banda aguda queda detrás del cruce, se atenúa de lado y respeta las áreas indemnes', () => {
    const band = (h: number, acute: number, cosI = 1) => pleuraBandAmplitude([0, 0, 0], 0, 1, h, 0, acute, cosI);
    expect(band(0, 0.5)).toBe(0);
    expect(band(1, 0)).toBe(0);
    expect(band(1, 0.5)).toBeGreaterThan(0);
    expect(band(1, 0.5, Math.cos(30 * deg))).toBeLessThan(0.1 * band(1, 0.5));
    expect(band(2, 0.7)).toBe(0);
    expect(PLEURA_GLSL).toContain('kind > 2.5 ? lungInflammation(u, l.z) : 0.0');
    expect(PLEURA_GLSL).toContain('PLEURA_ACUTE_MM * sqrt(acute)');
  });

  it('entrada de la tabla: Fresnel músculo/gas, un lado (la dibuja el músculo), s 0,10–0,15, con su fuente', () => {
    const p = INTERFACES[Interface.PleuraWall];
    expect(p.sides).toEqual([Tissue.Muscle, Tissue.Lung]);
    expect(interfaceReflectivity(Interface.PleuraWall)).toBeCloseTo(0.9995, 4);
    expect(PLEURA_RP).toBe(interfaceReflectivity(Interface.PleuraWall));
    expect(p.twoSided).toBe(false);
    expect(p.slopeRms).toBeGreaterThanOrEqual(0.1);
    expect(p.slopeRms).toBeLessThanOrEqual(0.15);
    expect(p.source).toMatch(/Lee 2017/);
    expect(p.source).toMatch(/ESTIMADO/);
    expect(INTERFACE_GLSL_NAME[Interface.PleuraWall]).toBe('IF_PLEURA_WALL');
    // el uniform de la pasada B lleva su fila: (A, 2·k0·σz, 1/(4s²), un lado)
    const u = interfaceUniforms(K0);
    const row = Array.from(u.subarray(4 * Interface.PleuraWall, 4 * Interface.PleuraWall + 4));
    expect(row[1]).toBeCloseTo(2 * K0 * p.roughnessMm, 5);
    expect(row[2]).toBeCloseTo(1 / (4 * p.slopeRms * p.slopeRms), 5);
    expect(row[3]).toBe(0);
  });

  it('la línea pleural es la cara más brillante de la tabla y se apaga en los bordes del sector', () => {
    const p = INTERFACES[Interface.PleuraWall];
    const s = (i: Interface, a: number) =>
      10 ** (IFACE_K_DB / 20) *
      interfaceReflectivity(i) *
      facetLobe(Math.cos(a * deg), INTERFACES[i].slopeRms) *
      roughnessCoherence(Math.cos(a * deg), INTERFACES[i].roughnessMm, K0);
    // S sobre el moteado del hígado a incidencia normal: +45 dB (la del diafragma, +26)
    expect(db(s(Interface.PleuraWall, 0))).toBeGreaterThan(40);
    const others = Object.values(Interface).filter(
      (v): v is Interface => typeof v === 'number' && v !== Interface.None && v !== Interface.PleuraWall,
    );
    for (const i of others) expect(s(Interface.PleuraWall, 0), Interface[i]).toBeGreaterThan(s(i, 0));
    // −6 a −8 dB a 15° y < −25 dB a 35°: brillante cerca de la normal, apagada en los bordes
    const rel = (a: number) => db(s(Interface.PleuraWall, a) / s(Interface.PleuraWall, 0));
    expect(rel(15)).toBeLessThan(-4);
    expect(rel(15)).toBeGreaterThan(-9);
    expect(rel(35)).toBeLessThan(-25);
    expect(facetLobe(1, p.slopeRms)).toBeCloseTo(IFACE_SLOPE_REF / p.slopeRms, 12);
    // perfil de un lado: centrado 2,5σh dentro del músculo (por encima de D)
    const at = (delta: number) => interfaceEchoField(Interface.PleuraWall, 1, 1, delta, K0);
    expect(at(IFACE_SHIFT_MM)).toBeGreaterThan(at(0));
    expect(at(IFACE_SHIFT_MM)).toBeGreaterThan(at(2 * IFACE_SHIFT_MM));
    // lus-sim (decisión 15): la línea pleural y sus réplicas, que la rama del pulmón dibuja a los dos lados de k·D, con
    // el mismo núcleo centrado en el cruce (`pleuraSeriesEcho`): pico en δ = 0, simétrico y con la misma altura
    expect(p.twoSided).toBe(false);
    for (const cosI of [1, Math.cos(15 * deg)]) {
      const series = (delta: number) => pleuraSeriesEcho(cosI, delta, K0);
      expect(series(0)).toBeCloseTo(interfaceEchoField(Interface.PleuraWall, cosI, 1, IFACE_SHIFT_MM, K0), 12);
      for (const d of [0.05, 0.14, 0.3]) {
        expect(series(d)).toBeLessThan(series(0));
        expect(series(d)).toBeCloseTo(series(-d), 12);
      }
    }
  });
});

/** Transmisión de una vía al cuadrado (ida y vuelta) de una pared con atenuación uniforme: T(0) = 1. */
const wallT = (tD: number, D: number) => (d: number) => tD ** (Math.min(d, D) / D);

/**
 * Todos los caminos acústicos, uno a uno, entre la cara de la sonda (F, reflexión R_t, que también recibe), un
 * dispersor a la distancia d (una sola retrodispersión, amplitud 1: la f de la pared va aparte) y la pleura a D
 * (reflexión coherente R_p·χ), con la transmisión de una vía de cada tramo (√T). Una onda baja o sube; al subir
 * a la cara, o se recibe o se refleja. Devuelve, por familia (espejo: el dispersor iluminado desde abajo;
 * directa: desde arriba), la suma de las amplitudes de los caminos que llegan a la profundidad aparente s (la
 * mitad del recorrido), con a lo sumo `maxP` rebotes en la pleura.
 */
function enumeratePaths(s: number, d: number, D: number, tD: number, chi: number, T: (x: number) => number, maxP = 10) {
  const rp = PLEURA_RP * chi;
  const leg = (a: number, b: number) => Math.sqrt(T(Math.max(a, b)) / T(Math.min(a, b)));
  const sum = { mirror: 0, forward: 0 };
  const tol = 1e-6;
  // pos: profundidad actual (0 cara, d dispersor, D pleura); down: sentido; len: recorrido; amp; kind: familia
  const walk = (pos: number, down: boolean, len: number, amp: number, pBounces: number, kind: 'mirror' | 'forward' | null): void => {
    if (len / 2 > s + tol || pBounces > maxP) return;
    if (down) {
      // bajando desde pos: primero el dispersor (si está debajo), luego la pleura
      if (pos < d) {
        // retrodispersión en d (iluminado desde arriba: la copia directa) o pasa de largo
        if (kind === null) walk(d, false, len + (d - pos), amp * leg(pos, d), pBounces, 'forward');
        walk(d, true, len + (d - pos), amp * leg(pos, d), pBounces, kind);
        return;
      }
      walk(D, false, len + (D - pos), amp * leg(pos, D) * rp, pBounces + 1, kind);
      return;
    }
    // subiendo desde pos: primero el dispersor (si está encima), luego la cara
    if (pos > d) {
      if (kind === null) walk(d, true, len + (pos - d), amp * leg(d, pos), pBounces, 'mirror');
      walk(d, false, len + (pos - d), amp * leg(d, pos), pBounces, kind);
      return;
    }
    const atFace = amp * leg(0, pos);
    const L = len + pos;
    if (kind !== null && Math.abs(L / 2 - s) < tol) sum[kind] += atFace;
    walk(0, true, L, atFace * PLEURA_RT, pBounces, kind);
  };
  walk(0, true, 0, 1, 0, null);
  return sum;
}

describe('serie de reverberaciones bajo la pleura: amplitudes frente a los caminos', () => {
  it('cada muestra bajo la pleura recibe la copia espejo y la directa con la suma de todos sus caminos (espejo ×(n+1), directa ×(n+2))', () => {
    const rnd = rng(611);
    let checked = 0;
    const orders = new Set<number>();
    for (let t = 0; t < 1500; t++) {
      const D = 15 + 35 * rnd();
      const tD = 0.1 + 0.8 * rnd();
      const chi = pleuraCoherence(Math.cos(40 * deg * rnd()), K0);
      const T = wallT(tD, D);
      const s = D + 1e-3 + 4 * D * rnd();
      const series = pleuraTerms(s, D, tD, chi, T, Infinity).filter((x) => x.family !== 'pleura');
      expect(series.map((x) => x.family).sort()).toEqual(['forward', 'mirror']);
      for (const term of series) {
        // la suma de todos los caminos de igual retardo con el dispersor a esa distancia
        const paths = enumeratePaths(s, term.depth, D, tD, chi, T);
        expect(term.gain / paths[term.family as 'mirror' | 'forward'], `${term.family} n ${term.order}`).toBeCloseTo(1, 9);
        orders.add(term.order);
        checked++;
      }
    }
    expect(checked).toBe(3000);
    expect([...orders].sort()).toEqual([0, 1, 2, 3]);
    // la cuenta de caminos: con n idas y vueltas más, n + 1 en el espejo y n + 2 en la directa
    const D = 27;
    const T = wallT(0.4, D);
    const chi = pleuraCoherence(1, K0);
    for (const n of [0, 1, 2]) {
      const s = (n + 1.5) * D;
      const { mirror, forward } = enumeratePaths(s, 0.5 * D, D, 0.4, chi, T);
      const G = pleuraRoundTrip(0.4, chi);
      expect(mirror / ((((PLEURA_RP * chi) ** 2 * 0.4 ** 2) / T(0.5 * D)) * G ** n)).toBeCloseTo(n + 1, 9);
      expect(forward / (T(0.5 * D) * G ** (n + 1))).toBeCloseTo(n + 2, 9);
    }
  });

  it('las líneas A son las réplicas del eco pleural: la copia directa con d = D, a kD, con G^(k−1)', () => {
    for (const D of [18, 27.3, 41]) {
      const tD = 0.34;
      const chi = pleuraCoherence(1, K0);
      const G = pleuraRoundTrip(tD, chi);
      expect(G).toBeCloseTo(PLEURA_RP * chi * PLEURA_RT * tD, 12);
      for (let k = 1; k <= 6; k++) {
        const s = k * D; // el pico del perfil de la réplica k (centrado en su cruce, decisión 15 de lus-sim)
        const [p] = pleuraTerms(s, D, tD, chi, wallT(tD, D));
        expect(p.family).toBe('pleura');
        expect(p.order).toBe(k);
        expect(p.depth).toBeCloseTo(0, 9);
        expect(p.gain).toBeCloseTo(tD * G ** (k - 1), 12);
        // la réplica k es un camino de F_{k−2} con d = D (salvo el eco pleural directo, k = 1): la pleura no es un
        // dispersor aparte, así que las k posiciones de la «dispersión» son el mismo camino y cuenta una vez
        if (k >= 2) expect(aLineGain(G, k) * tD).toBeCloseTo(forwardGain(tD, G, k - 2) / k, 12);
      }
      // cada réplica pierde G (una ida y vuelta más): la k = 3 es más débil que la 2
      expect(aLineGain(G, 3)).toBeLessThan(aLineGain(G, 2));
    }
  });

  it('sin doble eco pleural: la pleura sale una sola vez en cada réplica y las copias de la pared no la llevan', () => {
    const D = 27.3;
    const tD = 0.34;
    const T = wallT(tD, D);
    const dr = 180 / 1024;
    const chi = pleuraCoherence(1, K0);
    const G = pleuraRoundTrip(tD, chi);
    for (let k = 1; k <= 4; k++) {
      // la integral del perfil de las réplicas en ±2 mm de kD: tD·G^(k−1) × la integral de una cara (una vez)
      let sum = 0;
      let unit = 0;
      for (let s = k * D - 2; s <= k * D + 2; s += dr / 16) {
        for (const x of pleuraTerms(s, D, tD, chi, T, Infinity))
          if (x.family === 'pleura') sum += x.gain * pleuraPulseEcho(1, x.depth, K0, D, k, CURTAIN_GAS_KIND) * (dr / 16);
        unit += pleuraPulseEcho(1, k * D - s, K0, D, k, CURTAIN_GAS_KIND) * (dr / 16);
      }
      expect(sum / (unit * tD * G ** (k - 1))).toBeCloseTo(1, 6);
    }
    // la copia espejo nunca muestrea la pleura: sus distancias están en [0, D) y cerca de kD caen en la piel
    for (let s = D + 0.01; s < 5 * D; s += 0.37) {
      const m = pleuraTerms(s, D, tD, chi, T, Infinity).find((x) => x.family === 'mirror')!;
      expect(m.depth).toBeGreaterThanOrEqual(0);
      expect(m.depth).toBeLessThanOrEqual(D);
    }
    // la GLSL: el eco de la pleura parietal solo en la réplica (además de su #define); la pared remuestreada no
    // lo dibuja
    for (const src of [FRAG_RAWFIELD, FRAG_RAWFIELD_STEERED]) {
      const code = src.replace(/\/\/.*$/gm, '');
      // el #define, la coherencia de su reflexión especular (su fila de uIface) y el eco de la réplica, centrado en su
      // cruce (pleuraSeriesEcho: la cara y si es de un lado, decisión 15 de lus-sim)
      // y el lóbulo de la superficie del pulmón bajo el líquido (lungSurface.ts)
      expect(code.match(/IF_PLEURA_WALL/g)?.length).toBe(5);
      expect(code.match(/interfaceProfileEcho\(IF_PLEURA_WALL,/g)?.length).toBe(1);
      expect(code.match(/pleuraPulseEcho\(cosI, k \* (D|sD) - (r|s), \1, k, kind\)/g)?.length).toBe(1);
    }
    // el gemelo GLSL de pleuraSeriesEcho: el desplazamiento de la cara de un lado, deshecho
    expect(PLEURA_GLSL).toContain(
      'return interfaceProfileEcho(IF_PLEURA_WALL, cosI, 1.0, delta + (uIface[IF_PLEURA_WALL].w > 0.5 ? 0.0 : IFACE_SHIFT));',
    );
    const wall = PLEURA_GLSL.slice(PLEURA_GLSL.indexOf('vec2 wallField('));
    expect(wall).not.toMatch(/IF_PLEURA_WALL|pleuraEcho/);
  });

  it('la cota del campo de la pared cubre el moteado y la cara más brillante de la copia (decisión 62)', () => {
    // la cara de la pared más brillante en su copia: su pico en incidencia y profundidad, con su variación máxima
    // a lo largo de la cara, por el tope del rango de WALL_COPY_FACE_GAIN, a 2 MHz (la frecuencia B más baja)
    const k0 = (2 * Math.PI) / (1540 / 2000);
    let peak = 0;
    for (let f = FIRST_WALL_INTERFACE; f <= LAST_WALL_INTERFACE; f++) {
      let pk = 0;
      for (let c = 0.05; c <= 1.0001; c += 0.01) for (let d = -1; d <= 1; d += 0.01) pk = Math.max(pk, interfaceEchoField(f, c, 1, d, k0));
      peak = Math.max(peak, pk * Math.exp(0.5 * WALL_TEXTURE.faceVariation[f - FIRST_WALL_INTERFACE]));
    }
    expect(PLEURA_WALL_FIELD_BOUND).toBeGreaterThanOrEqual(1.4 * 3 + WALL_COPY_FACE_GAIN_RANGE[1] * peak);
    expect(WALL_COPY_FACE_GAIN).toBeGreaterThanOrEqual(WALL_COPY_FACE_GAIN_RANGE[0]);
    expect(WALL_COPY_FACE_GAIN).toBeLessThanOrEqual(WALL_COPY_FACE_GAIN_RANGE[1]);
  });

  it('la serie se trunca bajo la décima del ruido del receptor (órdenes 2–5 con la pared y la pleura de la tabla)', () => {
    const chi = pleuraCoherence(1, K0);
    for (const tD of [0.2, 0.34, 0.6]) {
      const D = 27;
      let last = -1;
      for (let s = D + 0.1; s < 20 * D; s += 0.25) {
        const terms = pleuraTerms(s, D, tD, chi, wallT(tD, D));
        const m = terms.find((x) => x.family === 'mirror');
        if (m) last = Math.max(last, m.order);
      }
      const G = pleuraRoundTrip(tD, chi);
      expect(G ** last * tD * PLEURA_WALL_FIELD_BOUND).toBeGreaterThan(PLEURA_SERIES_FLOOR);
      expect(G ** (last + 1) * tD * PLEURA_WALL_FIELD_BOUND).toBeLessThanOrEqual(PLEURA_SERIES_FLOOR);
      expect(last).toBeGreaterThanOrEqual(2);
      expect(last).toBeLessThanOrEqual(5);
    }
  });

  it('cada reflexión de la pleura en la serie es la coherente, R_p·χ: la misma χ de Ament que da el nivel de la línea', () => {
    const p = INTERFACES[Interface.PleuraWall];
    for (const a of [0, 10, 25, 40]) {
      const c = Math.cos(a * deg);
      expect(pleuraCoherence(c, K0)).toBeCloseTo(roughnessCoherence(c, p.roughnessMm, K0), 12);
    }
    // la parte coherente de la pleura parietal a 0°: −8 a −10 dB (la del diafragma, −28,7)
    expect(db(pleuraCoherence(1, K0))).toBeGreaterThan(-10);
    expect(db(pleuraCoherence(1, K0))).toBeLessThan(-8);
    expect(PLEURA_GLSL).toContain(
      'float pleuraCoherence(float cosI) { float x = uIface[IF_PLEURA_WALL].y * cosI; return exp(-0.5 * x * x); }',
    );
    // R_t como uniform (lus-sim, decisión 35: `uPleuraRt`, el valor del registro salvo en el barrido de calibración)
    expect(PLEURA_GLSL).toContain('float pleuraRoundTrip(float tD, float chi) { return PLEURA_RP * chi * uPleuraRt.x * tD; }');
    // lus-sim (decisión 51): en la mirada 0, χ lleva además lo que las trampas de la línea le quitan a cada reflexión (ρ = bl.z)
    // y la superficie del aire (decisión 62: 1 en la pleura sin lesiones)
    expect(FRAG_RAWFIELD).toContain('float chi = pleuraCoherence(cosI) * bl.z * surf.x;');
    expect(FRAG_RAWFIELD_STEERED).toContain('float chi = pleuraCoherence(cosI) * surf.x;');
    for (const src of [FRAG_RAWFIELD, FRAG_RAWFIELD_STEERED]) {
      expect(src).toContain('float G = pleuraRoundTrip(tD, chi);');
      // con los pesos de la descomposición de la neblina (decisión 38: 1 salvo en `calibrationOverride({ seriesParts })`)
      expect(src).toContain(
        'air += f * (j == 1 ? uSeriesParts.x * (ser.x + 1.0) * PLEURA_RP * PLEURA_RP * chi * chi * tD * tD / max(td, 1e-6) * gn : uSeriesParts.y * (ser.x + 2.0) * td * G * gn);',
      );
    }
  });

  it('la transmisión hasta la pleura se lee en la última fila de A sin gas (sin mezclar la pérdida del pulmón)', () => {
    const step = 180 / 160;
    for (let D = 5; D < 60; D += 0.013) {
      const cap = pleuraCapMm(D, step);
      // el centro de la fila tope está por encima de D (su segmento no es pulmón) y a menos de 1,5 filas
      expect(cap).toBeLessThan(D);
      expect(D - cap).toBeLessThanOrEqual(1.5 * step + 1e-9);
      // la fila siguiente ya tiene su centro en la pleura o por debajo
      expect(cap + step).toBeGreaterThanOrEqual(D - 1e-9);
    }
  });
});

describe('borde blando de la cortina: fracción de aire del haz', () => {
  it('Φ de Abramowitz y Stegun a < 2·10⁻⁷ de los valores tabulados', () => {
    const table: [number, number][] = [
      [0, 0.5],
      [1, 0.8413447461],
      [-1, 0.1586552539],
      [1.2815516, 0.9],
      [-1.2815516, 0.1],
      [1.959964, 0.975],
      [-3.0902323, 0.001],
      [3.5, 0.9997673709],
    ];
    for (const [x, p] of table) expect(Math.abs(normalCdf(x) - p), `Φ(${x})`).toBeLessThan(2e-7);
  });

  it('σ² = (σe·e_z)² + (σl·l_z)² + σ_taper²; f(0) = ½, monótona, 10⁻³ a −3,09σ y ancho 10–90 % de 2,56σ', () => {
    expect(curtainEdgeSigmaMm(0, 0, 0, 0)).toBe(CURTAIN_TAPER_MM);
    expect(curtainEdgeSigmaMm(3, 4, 1, 1, 0)).toBeCloseTo(5, 12);
    expect(curtainEdgeSigmaMm(3, 4, 0.5, 0, 0)).toBeCloseTo(1.5, 12);
    const sg = 4.2;
    expect(curtainAirFraction(0, sg)).toBeCloseTo(0.5, 7);
    let prev = 0;
    for (let dz = -20; dz <= 20; dz += 0.1) {
      const f = curtainAirFraction(dz, sg);
      expect(f).toBeGreaterThanOrEqual(prev);
      prev = f;
    }
    expect(curtainAirFraction(-3.0902323 * sg, sg)).toBeCloseTo(CURTAIN_MIN_AIR, 5);
    const x10 = -1.2815516 * sg;
    expect(curtainAirFraction(x10, sg)).toBeCloseTo(0.1, 6);
    expect(edgeWidth1090Mm(sg)).toBeCloseTo(2 * 1.2815516 * sg, 9);
    // A0 registra la pleura bastante antes de que el aire importe: con el σ más ancho de la imagen (σ_taper 5)
    const widest = curtainEdgeSigmaMm(elevSigmaMm(0, CONVEX_C35.elevationFocusMm) * Math.SQRT1_2, 1.5, 1, 1, 5);
    expect(curtainAirFraction(-CURTAIN_RECORD_MM, widest)).toBeLessThan(CURTAIN_MIN_AIR);
  });

  it('en las vistas con cortina el borde mide 5–15 mm (10–90 %) y baja con la inspiración', () => {
    const scene = new AnatomyScene(defaultPatient());
    for (const id of ['intercostal', 'flank'] as const) {
      const fr = probeFrame(LOWER_VIEWS[id], scene.torso, CONVEX_C35);
      for (let i = 0; i < CONVEX_C35.lines; i += 16) {
        const th = -CONVEX_C35.halfSector + (2 * CONVEX_C35.halfSector * (i + 0.5)) / CONVEX_C35.lines;
        const dir = lineDirection(fr, th);
        const lat = normalize(cross(fr.elevation, dir));
        for (const D of [20, 30, 50]) {
          const sg = curtainEdgeSigmaMm(
            elevSigmaMm(D, CONVEX_C35.elevationFocusMm) * Math.SQRT1_2,
            lateralSigmaMm(D, 90, CONVEX_BEAM),
            fr.elevation[2],
            lat[2],
          );
          expect(edgeWidth1090Mm(sg), `${id} línea ${i} D ${D}`).toBeGreaterThanOrEqual(5);
          expect(edgeWidth1090Mm(sg), `${id} línea ${i} D ${D}`).toBeLessThanOrEqual(15);
        }
      }
    }
    // el borde sigue al descenso de la cortina: 10 mm de respiración tranquila mueven dz 10 mm
    const m: Vec3 = [-120, 10, 5];
    const inst = (caudal: number) => ({ diaphragmCaudalMm: caudal });
    expect(scene.lungEdgeMm(m, inst(10))! - scene.lungEdgeMm(m, inst(0))!).toBeCloseTo(10, 9);
    // lus-sim (decisión 18): en los dos hemitórax (en VExUS, la huella de la pleura llegaba a la línea media, decisión 71)
    expect(scene.lungEdgeMm([120, 10, 5], inst(0))).toBeCloseTo(5 - lungEdgeZ(scene.lungBorder, wallArc([120, 10, 5], scene.torso), 0), 9);
    expect(scene.lungEdgeMm([-60, 90, 20], inst(0))).not.toBeNull();
    // el borde de la columna: el del pulmón en FRC menos el descenso (sin pasar de la reflexión pleural)
    expect(scene.lungEdgeMm(m, inst(0))).toBeCloseTo(5 - lungEdgeZ(scene.lungBorder, wallArc(m, scene.torso), 0), 9);
    expect(ANATOMY_GLSL).toContain('return m.z - lungEdgeZ(wallArc(m));');
    expect(ANATOMY_GLSL).toContain('float lungEdgeZ(float u) { vec4 b = lungBorderAt(u); return max(b.y, b.x - uCurtain.x); }');
  });

  it('la GLSL calcula la fracción con el haz de dos vías y lo que ve del tejido de detrás con 1 − f', () => {
    expect(PLEURA_GLSL).toContain(
      'return normalCdf(dz / curtainEdgeSigmaMm(elevSigma(dRow) * 0.70710678, lateralSigmaMm(dRow), uElev.z, lat.z));',
    );
    expect(PLEURA_GLSL).toContain('return sqrt(se2 * se2 * ez * ez + sl * sl * lz * lz + CURTAIN_TAPER_MM * CURTAIN_TAPER_MM);');
    for (const src of [FRAG_RAWFIELD, FRAG_RAWFIELD_STEERED]) {
      expect(src).toContain('float wTissue = under ? 1.0 - fAir : 1.0;');
      expect(src).toContain('out2 += air * (fAir * coupling);');
      expect(src).toContain('out2 = tissue * wTissue;');
    }
  });
});

const caliberOf = (caudal: number): SceneInstant => ({ diaphragmCaudalMm: caudal });

describe('clasificación sin la cortina (gemelo de classifyWith(m, false))', () => {
  it('es classify en todas partes salvo en la lámina de pulmón, donde da lo que hay detrás', () => {
    const scene = new AnatomyScene(defaultPatient());
    const rnd = rng(612);
    let curtain = 0;
    let other = 0;
    for (const caudal of [0, 10, 30]) {
      const cal = caliberOf(caudal);
      for (let t = 0; t < 4000; t++) {
        // la mitad de los puntos en la lámina bajo la pared del seno costofrénico (lus-sim, decisión 18: alrededor de todo el
        // tronco); el resto en todo el tronco
        let m: Vec3;
        if (t % 2 === 0) {
          const phi = Math.PI * (-1 + 2 * rnd());
          const z = -60 + 120 * rnd();
          const inset = scene.wallThicknessAt(torsoSkinPoint(phi, z, scene.torso)) + 4 * rnd() - 0.5;
          const k = 1 - inset / 150;
          m = [scene.torso.a * k * Math.cos(phi), scene.torso.b * k * Math.sin(phi), z];
        } else m = [-170 + 340 * rnd(), -110 + 220 * rnd(), -200 + 300 * rnd()];
        const a = scene.classify(m, cal);
        const b = scene.classify(m, cal, false);
        const inCurtain = a.tissue === Tissue.Lung && scene.inLungCurtain(m, cal);
        if (inCurtain) {
          curtain++;
          // lo de detrás (lus-sim, decisión 18: la lámina cubre toda la pleura, así que no hay instante sin ella con que
          // compararla): sobre la cúpula, el pulmón del tórax (o el corazón, con su pericardio); bajo ella, el diafragma (el de la cúpula junto al
          // borde, o el de la ZOA, que engruesa al inspirar) o el «resto» (en VExUS, el hígado)
          if (sdDiaphragm(m, scene.diaphragm, scene.torso) < 0)
            expect(b.tissue === Tissue.Lung || CARDIAC_TISSUES.has(b.tissue), Tissue[b.tissue]).toBe(true);
          // lus-sim (decisión 37): o el hígado o el bazo
          else expect([Tissue.Diaphragm, Tissue.Bowel, Tissue.Liver, Tissue.LiverCapsule, Tissue.Spleen]).toContain(b.tissue);
        } else {
          other++;
          expect(b).toEqual(a);
        }
      }
    }
    expect(curtain).toBeGreaterThan(1000);
    expect(other).toBeGreaterThan(5000);
  });

  it('la GLSL: classify es classifyWith(m, true) y la cortina solo se mira con withCurtain', () => {
    expect(ANATOMY_GLSL).toContain('Cls classify(vec3 m) { return classifyWith(m, true); }');
    // decisión 49: la cortina se mira antes de aceptar el corazón (fuera de la ventana, la lámina le gana), solo con withCurtain
    expect(ANATOMY_GLSL).toContain('float dCurtain = withCurtain ? lungCurtainDistance(m, inside, u) : -1.0;');
    expect(ANATOMY_GLSL).toContain('float insideWallMm(vec3 m) { return -torsoDepth(m) - wallTotalMm(m); }');
    // el tejido que se ve a través del borde y sus planos laterales usan la variante bajo la pleura (la muestra de
    // la imagen); la pared que copia la serie, el prefijo de la pared de classify (classifyWall: piel, costillas y
    // las capas de la decisión 62, sin órganos ni tubos), con el eco de cara plana de sus capas (wallFaceEchoFlat,
    // sin faceGradient) y, pasada la cara interna, la capa más honda
    // (el medio, en B0 y B1: `medium.ts`; los lados saben por el código del centro si la muestra ve la cortina)
    for (const src of [FRAG_MEDIUM_CORE, FRAG_MEDIUM_CORE_STEERED]) expect(src).toContain('Cls c = classifyWith(m, withCurtain);');
    expect(FRAG_MEDIUM_CORE).toContain(
      'oCore = wTissue >= CURTAIN_MIN_AIR ? mediumCore(p, dir, r, elevSigma(r), !under, beamElev, beamCenter) : MEDIUM_NONE;',
    );
    expect(FRAG_MEDIUM_CORE_STEERED).toContain('if (wTissue < CURTAIN_MIN_AIR) return MEDIUM_NONE;');
    expect(FRAG_MEDIUM_SIDES).toContain('vec2 f1 = sampleSide(p + beamElev * se, se, tissue, same, withCurtain, w, beamCenter);');
    expect(FRAG_MEDIUM_SIDES_STEERED).toContain(
      'vec2 f1 = sampleSidePh(p + beamElev * se, se, tissue, same, ph0, g, withCurtain, w, beamCenter);',
    );
    for (const src of [FRAG_MEDIUM_SIDES, FRAG_MEDIUM_SIDES_STEERED]) {
      expect(src).toContain('int t = same ? center : classifyWith(m, withCurtain).tissue;');
      expect(src).toContain(`bool withCurtain = code >= ${MEDIUM_CURTAIN};`);
    }
    for (const src of [FRAG_RAWFIELD, FRAG_RAWFIELD_STEERED])
      expect(src).toContain('vec2 tissue = wTissue >= CURTAIN_MIN_AIR ? texelFetch(uMedium, ivec2(gl_FragCoord.xy), 0).xy : vec2(0.0);');
    expect(ANATOMY_GLSL).toContain('float wall;\n  float u;\n  if (classifyWall(m, c, depth, tn, wall, u)) return c;');
    // más honda que la pared (el líquido que hay entre ella y el pulmón), la copia no tiene nada que repetir
    expect(PLEURA_GLSL).toContain('if (!classifyWall(m, c, depth, tn, wallMm, wallU)) {');
    expect(PLEURA_GLSL).toContain('if (-depth - wallMm > 1.0) return vec2(0.0);');
    expect(PLEURA_GLSL).toContain('return field + vec2(WALL_COPY_FACE_GAIN * wallFaceEchoFlat(c, m, dir, w), 0.0);');
    expect(FRAG_RAWFIELD).toContain('vec2 f = wallField(pointOnLine(dir0, d), dir0, elevSigma(d), wD);');
    expect(FRAG_RAWFIELD_STEERED).toContain(
      'vec2 f = wallFieldPh(elem + dirK * d, dirK, elevSigma(rhoJ - uCurvR), lookPhase(rhoJ, alJ, a, uSteer.w)',
    );
  });
});

describe('deslizamiento pulmonar anclado al pulmón', () => {
  const scene = new AnatomyScene(defaultPatient());
  // puntos de la pleura parietal del receso (cara interna de la pared) en una franja craneocaudal
  const pleuraPoints = (n: number, seed: number): Vec3[] => {
    const rnd = rng(seed);
    return Array.from({ length: n }, () => {
      const phi = Math.PI * (0.85 + 0.3 * rnd());
      const z = -30 + 60 * rnd();
      const k = 1 - scene.wallThicknessAt(torsoSkinPoint(phi, z, scene.torso)) / 150;
      return [scene.torso.a * k * Math.cos(phi), scene.torso.b * k * Math.sin(phi), z] as Vec3;
    });
  };
  const corr = (a: number[], b: number[]) => {
    const ma = a.reduce((s, x) => s + x, 0) / a.length;
    const mb = b.reduce((s, x) => s + x, 0) / b.length;
    let sab = 0;
    let saa = 0;
    let sbb = 0;
    for (let i = 0; i < a.length; i++) {
      sab += (a[i] - ma) * (b[i] - mb);
      saa += (a[i] - ma) ** 2;
      sbb += (b[i] - mb) ** 2;
    }
    return sab / Math.sqrt(saa * sbb);
  };
  const env = (p: Vec3, caudal: number, h: number) => {
    const f = slidingField(p, torsoNormal(p, scene.torso), caudal, h, 3.1);
    return Math.hypot(f[0], f[1]);
  };

  it('la misma fase respiratoria da la misma neblina; otra fase, otra (el pulmón ha bajado)', () => {
    const pts = pleuraPoints(3000, 613);
    for (const h of [2, 4, 6]) {
      const a = pts.map((p) => env(p, 12, h));
      const same = pts.map((p) => env(p, 12, h));
      expect(same).toEqual(a);
      // 5 mm de descenso: más que el grano a lo largo de la pleura; la correlación de la envolvente cae
      const moved = pts.map((p) => env(p, 17, h));
      expect(corr(a, moved)).toBeLessThan(0.2);
      // y el mismo pulmón visto en otro punto: el punto que baja con él conserva su neblina
      const followed = pts.map((p) => env([p[0], p[1], p[2] - 5], 17, h));
      expect(corr(a, followed)).toBeGreaterThan(0.999);
    }
  });

  it('grano alargado a lo largo de la pleura (≥ 3 veces más largo que hondo) y nivel de −12 a 0 dB con caída 10–20 mm', () => {
    expect(SLIDING_LAT_MM / SLIDING_AX_MM).toBeGreaterThanOrEqual(3);
    // el techo es físico: hace de espejo de la pared, y un espejo no puede superar lo que refleja (`SLIDING_DB`, `pleura.ts`)
    expect(SLIDING_DB).toBeGreaterThanOrEqual(-12);
    expect(SLIDING_DB).toBeLessThanOrEqual(0);
    expect(SLIDING_EFOLD_MM).toBeGreaterThanOrEqual(10);
    expect(SLIDING_EFOLD_MM).toBeLessThanOrEqual(20);
    // el campo va SLIDING_PSF_GAIN_DB por debajo: la imagen lo muestra a SLIDING_DB (medido en pleuraTwin.test.ts)
    expect(slidingAmplitude(0)).toBeCloseTo(10 ** ((SLIDING_DB - SLIDING_PSF_GAIN_DB) / 20), 12);
    expect(slidingAmplitude(SLIDING_EFOLD_MM) / slidingAmplitude(0)).toBeCloseTo(Math.exp(-1), 12);
    // correlación de la envolvente a 0,5 mm: a lo largo de la pleura alta, en profundidad baja
    const pts = pleuraPoints(3000, 614);
    const base = pts.map((p) => env(p, 0, 3));
    const alongZ = pts.map((p) => env([p[0], p[1], p[2] + 0.5], 0, 3));
    const deeper = pts.map((p) => env(p, 0, 3.5));
    expect(corr(base, alongZ)).toBeGreaterThan(0.8);
    expect(corr(base, deeper)).toBeLessThan(0.5);
    // decisión 95: con la posición y la normal del tórax, que gira al rodearlo (radio R), dos puntos a 3 mm a lo largo de la pleura
    // caían en la misma celda a R·SLIDING_AX_MM/SLIDING_LAT_MM bajo ella; en el marco desenrollado distan una celda a cualquier hondura
    const Rmm = 150;
    const round = (arc: number, h: number): Vec3 => {
      const th = arc / Rmm;
      const nrm: Vec3 = [Math.cos(th), Math.sin(th), 0];
      // el punto es el de la pleura de la línea, el mismo a cualquier hondura
      return slidingLattice([Rmm * nrm[0], Rmm * nrm[1], 0], nrm, 0, h);
    };
    const flat = (arc: number, h: number): Vec3 => slidingLattice([arc, 0, 0], [0, 1, 0], 0, h);
    const step = (f: (arc: number, h: number) => Vec3, h: number): number => {
      const a0 = f(0, h);
      const a1 = f(SLIDING_LAT_MM, h);
      return Math.hypot(a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2]);
    };
    const stall = (Rmm * SLIDING_AX_MM) / SLIDING_LAT_MM;
    expect(step(round, stall)).toBeLessThan(0.01);
    for (const h of [0, 10, stall, 40, 80]) expect(step(flat, h)).toBeCloseTo(1, 12);
    // decisión 96: una cara del aire que se aleja de la pared (el pulmón bajo un derrame): a lo largo de ella el arco y z no cambian. Sin su
    // hondura en el marco, dos puntos a 3 mm caían en la misma celda a cualquier h; con ella distan una, y ninguna h lo compensa
    const gap = (withDepth: boolean, dh: number): number => {
      const a0 = slidingLattice(unrolledPleura(40, withDepth ? 12 : 0, 0), [0, 1, 0], 0, 5);
      const a1 = slidingLattice(unrolledPleura(40, withDepth ? 12 + SLIDING_LAT_MM : 0, 0), [0, 1, 0], 0, 5 + dh);
      return Math.hypot(a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2]);
    };
    expect(gap(false, 0)).toBe(0);
    for (const dh of [-1, -0.5, 0, 0.5, 1]) expect(gap(true, dh)).toBeGreaterThanOrEqual(1 - 1e-12);
    expect(Math.hypot(...HAZE_INSIDE)).toBeCloseTo(1, 12);
    expect(unrolledPleura(40, 0, 7)).toEqual([40, 0, 7]);
    // el giro de la retícula es un giro (no cambia distancias) y deja la profundidad fuera de sus ejes: bajar una celda bajo la pleura
    // cruza los tres, y ninguno de sus planos de nodos es paralelo a ella
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) expect(HAZE_TURN[i].reduce((sum, x, k) => sum + x * HAZE_TURN[j][k], 0)).toBeCloseTo(i === j ? 1 : 0, 12);
    const down = hazeTurn([0, 1, 0]);
    for (const x of down) expect(Math.abs(x)).toBeGreaterThan(0.25);
    expect(Math.hypot(...hazeTurn([3, -4, 12]))).toBeCloseTo(13, 12);
    expect(PLEURA_GLSL).toContain(
      `const mat3 HAZE_TURN = mat3(${[0, 1, 2].map((c) => HAZE_TURN.map((row) => glslFloat(row[c])).join(', ')).join(', ')});`,
    );
    // la retícula: la z del pulmón (z + descenso) a escala del grano lateral y h hacia dentro a la del axial
    const q = slidingLattice([-120, 10, 5], [-1, 0, 0], 7, 2);
    expect(q[0]).toBeCloseTo(-120 / SLIDING_LAT_MM + 2 / SLIDING_AX_MM, 12);
    expect(q[2]).toBeCloseTo((5 + 7) / SLIDING_LAT_MM, 12);
    // lus-sim (decisión 19): lo que ha bajado el pulmón de su altura y su columna (en VExUS, z0 − uCurtain.x, el descenso de
    // la cortina en todo el tórax)
    for (const line of [
      // con aire del neumotórax en medio nada se desliza (`touch` 0, decisión 79)
      'float slide = lungGlideMm(m) * touch;',
      'vec3 l = m + vec3(0.0, 0.0, slide);',
      // decisión 95: en el marco desenrollado de la pared (arco, profundidad, z), no con la posición y la normal del tórax
      // decisión 96: con algo entre la pared y el aire, la hondura de la cara del aire bajo la pared entra en el arco y en z
      'float w = LF_MAX_FLUID + LF_MAX_AIRLESS > 0.0 ? max(insideWallMm(m), 0.0) : 0.0;',
      `vec3 pU = vec3(wallArc(m) + ${glslFloat(HAZE_INSIDE[0])} * w, 0.0, m.z + ${glslFloat(HAZE_INSIDE[1])} * w);`,
      'vec3 nU = vec3(0.0, 1.0, 0.0);',
      'vec3 eU = vec3(dot(uElev, wallTangentXY(m)), 0.0, uElev.z);',
      'vec3 q = (pU + vec3(0.0, 0.0, slide)) / SLIDING_LAT_MM - nU * (h / SLIDING_AX_MM) + eU * (slide / SLIDING_BOIL_MM * (1.0 + h / SLIDING_BOIL_DEPTH_MM));',
      // y el campo, con la retícula girada: ningún plano de nodos es paralelo a la pleura
      'vec2 moving = scattererField(HAZE_TURN * q, 1.0, uSeed + SLIDING_SALT + salt);',
      'scattererField(HAZE_TURN * (pU / SLIDING_LAT_MM - nU * (h / SLIDING_AX_MM)), 1.0, uSeed + HAZE_STILL_SALT + salt)',
    ])
      expect(PLEURA_GLSL, line).toContain(line);
  });

  it('la arena hierve al deslizarse (decisión 69): 0,5 mm la decorrelan, quieta no cambia y el grano de cada instante es el mismo', () => {
    const elev: Vec3 = [1, 0, 0];
    const n: Vec3 = [0, -1, 0];
    const pts = Array.from({ length: 3000 }, (_, i): Vec3 => [0.37 * (i % 50), 100, -90 + 0.061 * i]);
    const at = (caudal: number, dz = 0, e?: Vec3) =>
      pts.map((p) => Math.hypot(...slidingField([p[0], p[1], p[2] + dz], n, caudal, 3, 3.1, 0, e)));
    const base = at(4, 0, elev);
    // trasladada con el pulmón (sin salir del plano) 0,5 mm conservan la arena; con el hervido, no: la mitad ya se ha perdido. Decisión 95:
    // con la retícula girada la traslación ya no va por un eje suyo y la interpolación la conserva algo menos (0,87; por el eje pasa de 0,9)
    expect(corr(at(4), at(4.5))).toBeGreaterThan(0.85);
    expect(corr(base, at(4.5, 0, elev))).toBeLessThan(0.5);
    expect(corr(base, at(4.8, 0, elev))).toBeLessThan(0.2);
    // quieto (apnea) es la misma, y con el pulmón en espiración (0) no hay nada que añadir
    expect(at(4, 0, elev)).toEqual(base);
    expect(at(0, 0, elev)).toEqual(at(0));
    // el grano a lo largo de la pleura en un instante no lo cambia (±0,1: la interpolación del ruido no es igual en toda la celda)
    expect(Math.abs(corr(base, at(4, 1, elev)) - corr(at(4), at(4, 1)))).toBeLessThan(0.1);
  });

  it('la neblina no hierve (decisión 89): se parece a sí misma de un cuadro al siguiente, y al deslizarse queda la parte de la pared', () => {
    const elev: Vec3 = [1, 0, 0];
    const n: Vec3 = [0, -1, 0];
    const pts = Array.from({ length: 6000 }, (_, i): Vec3 => [0.37 * (i % 50), 100, -90 + 0.061 * i]);
    const at = (caudal: number, still?: number) => pts.map((p) => Math.hypot(...hazeField(p, n, caudal, 3, 3.1, 0, elev, still)));
    const base = at(4);
    // 0,3 mm: lo que baja el pulmón entre dos cuadros a 25–30 por segundo cerca de la base (en la imagen, tras el pulso y el haz, más:
    // `e2e/fidelidad.spec.ts`)
    expect(corr(base, at(4.3))).toBeGreaterThan(0.65);
    // lejos, la arena es otra y lo que queda es el eco de la pared: ni un código de barras (1) ni nada en común (0)
    const plateau = corr(base, at(16));
    expect(plateau).toBeGreaterThan(0.08);
    expect(plateau).toBeLessThan(0.5);
    // la energía no depende del reparto (±0,3 dB)
    const energy = (v: number[]) => v.reduce((a, x) => a + x * x, 0) / v.length;
    for (const still of [0, 1]) expect(Math.abs(10 * Math.log10(energy(at(4, still)) / energy(base)))).toBeLessThan(0.3);
  });

  it('la arena no se aclara a la vez en toda la hondura (decisión 73): el modo M no sale a franjas verticales', () => {
    // el peor caso: el eje fuera del plano cae sobre un eje de la retícula (las zonas laterales). La energía media de una línea entera
    // mientras el pulmón recorre una celda del hervido, de máximo a mínimo
    const n: Vec3 = [-1, 0, 0];
    const elev: Vec3 = [0, 1, 0];
    const swingDb = (i: number, deeper: boolean): number => {
      const e: number[] = [];
      for (let step = 0; step < 8; step++) {
        const caudal = 2 + (SLIDING_BOIL_MM * step) / 8;
        let sum = 0;
        for (let h = 2; h < 82; h += 0.25) {
          const p: Vec3 = [100, 0, -90 + 3.1 * i];
          if (!deeper) {
            const q = slidingLattice(p, n, caudal, h, elev);
            q[1] -= ((caudal / SLIDING_BOIL_MM) * h) / SLIDING_BOIL_DEPTH_MM;
            const f = scattererField(q, 1, 3.1 + SLIDING_SALT);
            sum += f[0] ** 2 + f[1] ** 2;
            continue;
          }
          const f = hazeField(p, n, caudal, h, 3.1, 0, elev);
          sum += (f[0] ** 2 + f[1] ** 2) / slidingAmplitude(h) ** 2;
        }
        e.push(sum);
      }
      return 10 * Math.log10(Math.max(...e) / Math.min(...e));
    };
    const mean = (deeper: boolean) => Array.from({ length: 24 }, (_, i) => swingDb(i, deeper)).reduce((a, x) => a + x, 0) / 24;
    expect(mean(false)).toBeGreaterThan(2.5);
    // medido: 1,09 dB (quien estira la hondura solo mientras el pulmón se mueve arranca de la misma arena quieta; ver slidingBoilDepthMm)
    expect(mean(true)).toBeLessThan(1.25);
  });

  it('la rugosidad local de la pleura (decisión 69): anclada al pulmón, reparte la energía del eco y no pasa del espejo', () => {
    const chi = pleuraCoherence(1, K0);
    const q: number[] = [];
    for (let i = 0; i < 4000; i++) q.push(pleuraRoughness([0.31 * i, 100, 0.017 * i], 0, 3.1));
    const mean = q.reduce((a, b) => a + b, 0) / q.length;
    // σz media 0,055–0,065 mm (la de la tabla, 0,05, y su centro) y ningún punto más liso que 0,043 mm
    expect(mean).toBeGreaterThan(1.2);
    expect(mean).toBeLessThan(1.7);
    expect(0.05 * Math.sqrt(Math.min(...q))).toBeCloseTo(0.0433, 4);
    // el tramo más liso no pasa de 3 dB sobre la rugosidad de la tabla: la línea no recorta
    expect(Math.max(...q.map((x) => 20 * Math.log10(pleuraEchoSplit(chi, x).specular)))).toBeLessThan(3);
    // la energía especular media es la de la rugosidad de la tabla a ±1 dB: la variación no añade ganancia (con el centro en 1 y sin suelo, +4,5)
    const energy = q.reduce((a, x) => a + pleuraEchoSplit(chi, x).specular ** 2, 0) / q.length;
    expect(Math.abs(10 * Math.log10(energy))).toBeLessThan(1);
    for (const x of q) {
      const e = pleuraEchoSplit(chi, x);
      expect(e.specular).toBeLessThanOrEqual(1 / chi + 1e-12);
      // la especular y lo que recoge la sonda de la difusa no suman más energía que la que llega
      expect((e.specular * chi) ** 2 + e.diffuse ** 2).toBeLessThanOrEqual(1 + 1e-12);
    }
    expect(pleuraEchoSplit(chi, 1).specular).toBeCloseTo(1, 12);
    expect(pleuraEchoSplit(chi, 0)).toEqual({ specular: 1 / chi, diffuse: 0 });
    // baja con el pulmón: el punto que ha bajado c es el que estaba c más arriba
    expect(pleuraRoughness([-80, 60, 12], 5, 3.1)).toBe(pleuraRoughness([-80, 60, 17], 0, 3.1));
    // decisión 90: los tramos de brillo de la línea, también anclados al pulmón. Solo apagan: la mayor parte de la línea conserva su brillo
    expect(pleuraLineGrain([-80, 60, 12], 5, 3.1)).toBe(pleuraLineGrain([-80, 60, 17], 0, 3.1));
    const grainDb = Array.from({ length: 4000 }, (_, i) => 20 * Math.log10(pleuraLineGrain([0.31 * i, 100, 0.017 * i], 0, 3.1)));
    const swing = PLEURA_TEXTURE.params.lineGrainDb.value;
    expect(Math.max(...grainDb)).toBe(0);
    expect(Math.min(...grainDb)).toBeGreaterThanOrEqual(-(1 - LINE_GRAIN_BIAS) * swing - 1e-9);
    expect(Math.min(...grainDb)).toBeLessThan(-0.3 * swing);
    const full = grainDb.filter((x) => x === 0).length / grainDb.length;
    expect(full).toBeGreaterThan(0.5);
    expect(full).toBeLessThan(0.9);
    for (const line of [
      'float n = valueNoise(l / PLEURA_ROUGH_MM, uSeed + PLEURA_ROUGH_SALT);',
      'float chiL = pow(chi, max(PLEURA_ROUGH_CENTRE + PLEURA_ROUGH_SWING * (2.0 * n - 1.0), PLEURA_ROUGH_FLOOR));',
      'float grain = exp(PLEURA_GRAIN.y * (2.0 * valueNoise(l / PLEURA_GRAIN.x, uSeed + PLEURA_GRAIN.z) - 1.0 + LINE_GRAIN_BIAS));',
      'if (order > 1.0 && kind > 2.5) grain = pow(min(grain, 1.0), order);',
      'if (LF_MAX_ROUGH > 0.0 && touch > 0.0) {',
      'vec2 moving = scattererField(HAZE_TURN * q, 1.0, uSeed + SLIDING_SALT + salt);',
      'return vec2(eP * chiL / chi * min(grain, 1.0), 0.0) + (still * uEchoSplit.y + moving * uEchoSplit.z) * aS + moving * (eP * PLEURA_DIFFUSE * sqrt(1.0 - chiL * chiL) + band);',
    ])
      expect(PLEURA_GLSL, line).toContain(line);
  });
});

/**
 * A0 de antes de la decisión 61 (la de la decisión 57): el primer pulmón, sea el de la cortina o el del tórax,
 * es el espejo. Referencia para comprobar que el espejo del diafragma no cambia.
 */
function hitsBefore61(q: HitsLineQuery, origin: Vec3, dir0: Vec3, depthMm: number, coarseN: number): Omit<HitsLine, 'pleura' | 'bone'> {
  const step = depthMm / coarseN;
  const at = (p0: Vec3, d: Vec3, r: number): Vec3 => [p0[0] + d[0] * r, p0[1] + d[1] * r, p0[2] + d[2] * r];
  let dir: Vec3 = dir0;
  let hitPoint = origin;
  let hitR = 0;
  let mirrorSeg = -1;
  let gasSeg = -1;
  let boneSeg = -1;
  let gasKind = 0;
  let entered = false;
  for (let s = 0; s < coarseN; s++) {
    const r = (s + 0.5) * step;
    const p = mirrorSeg >= 0 ? at(hitPoint, dir, r - hitR) : at(origin, dir0, r);
    const c = q.at(p);
    if (c.tissue === Tissue.Air && !entered) continue;
    entered = true;
    if (TISSUES[c.tissue].gas) {
      if (c.tissue === Tissue.Lung && mirrorSeg < 0) {
        let nn = c.normal;
        hitR = mirrorCrossing(
          (x) => {
            const cm = q.at(at(origin, dir, x));
            if (cm.tissue === Tissue.Lung) nn = cm.normal;
            return cm.tissue === Tissue.Lung;
          },
          r,
          step,
          MIRROR_BISECTION_STEPS,
        );
        mirrorSeg = s;
        hitPoint = at(origin, dir, hitR);
        if (nn[0] * dir[0] + nn[1] * dir[1] + nn[2] * dir[2] > 0) nn = [-nn[0], -nn[1], -nn[2]];
        const dd = dir[0] * nn[0] + dir[1] * nn[1] + dir[2] * nn[2];
        dir = [dir[0] - 2 * dd * nn[0], dir[1] - 2 * dd * nn[1], dir[2] - 2 * dd * nn[2]];
        if (gasSeg < 0) {
          gasSeg = s;
          gasKind = 1;
        }
        continue;
      }
      if (gasSeg < 0) {
        gasSeg = s;
        gasKind = 2;
      }
      continue;
    }
    if (TISSUES[c.tissue].bone && boneSeg < 0) boneSeg = s;
  }
  return { mirrorSeg, gasSeg, boneSeg, gasKind, mirrorR: hitR, dir };
}

describe('A0: la pleura parietal es su propio tipo (3) y el espejo del diafragma no cambia', () => {
  const scene = new AnatomyScene(defaultPatient());
  const fB = 3.0;
  const dbOf = (t: Tissue, step: number) => segmentDb(t, step, fB);
  const depth = 180;
  const N = 160;
  const frames: { id: string; fr: ProbeFrame }[] = [];
  for (const id of ['intercostal', 'flank', 'subxiphoid'] as const) {
    const sp = LOWER_VIEWS[id];
    for (const rock of [0, -0.35, 0.35])
      frames.push({ id: `${id}${rock}`, fr: probeFrame({ ...sp, rock: sp.rock + rock }, scene.torso, CONVEX_C35) });
  }

  /**
   * Primer y último segmento de pulmón del receso en el camino recto: el que toca la pared (la cortina o el
   * tórax por encima de la inserción) y el que le sigue pegado; un camino que roza la cúpula puede tener
   * varios tramos. Se para en el primer pulmón que no es del receso (el espejo del diafragma). −1 sin él. Con la
   * pleura registrada en `D`, un tramo solo empieza pegado a ella (decisión 62: a ≤ `CURTAIN_CONTIGUOUS_SEGMENTS`);
   * el pulmón del receso más hondo es el espejo.
   */
  const curtainRunOf = (q: HitsLineQuery, fr: ProbeFrame, th: number, step: number, D = Infinity): { first: number; last: number } => {
    let first = -1;
    let last = -1;
    let run = false;
    for (let s = 0; s < N; s++) {
      const c = q.at(pointOnLine(fr, CONVEX_C35, th, (s + 0.5) * step));
      run = c.tissue === Tissue.Lung && (run || (c.curtain && s * step <= D + CURTAIN_CONTIGUOUS_SEGMENTS * step));
      if (run) {
        if (first < 0) first = s;
        last = s;
      } else if (c.tissue === Tissue.Lung) break;
    }
    return { first, last };
  };

  it('pared torácica anterior derecha (decisión 71): el pulmón bajo la pared es pleura con líneas A, no el espejo', () => {
    // Antes la huella del receso era solo lateral y posterior (x ≤ −45, y ≤ 40): con la sonda en un espacio intercostal
    // anterior el pulmón bajo la pared se dibujaba como el espejo del diafragma, sin línea pleural ni líneas A
    const cal = caliberOf(0);
    const q = sceneQuery(scene, cal);
    const step = depth / N;
    let lines = 0;
    let pleuraLines = 0;
    for (const phi of [0.58 * Math.PI, 0.64 * Math.PI])
      for (const z of [30, 45]) {
        const fr = probeFrame({ phi, z, lift: 0, yaw: 0, rock: 0, tilt: 0 }, scene.torso, CONVEX_C35);
        for (let i = 0; i < CONVEX_C35.lines; i += 4) {
          const th = -CONVEX_C35.halfSector + (2 * CONVEX_C35.halfSector * (i + 0.5)) / CONVEX_C35.lines;
          const origin = pointOnLine(fr, CONVEX_C35, th, 0);
          const dir = lineDirection(fr, th);
          const got = transmissionHitsLine(q, origin, dir, depth, N);
          // solo las líneas cuyo primer tejido tras la pared es pulmón (las costillas tapan algunas)
          const crossing = pleuraCrossingLine(q.insideWall, q.curtainEdge, origin, dir, depth, N);
          if (!crossing) continue;
          const run = curtainRunOf(q, fr, th, step, crossing.D);
          if (run.first < 0) continue;
          lines++;
          if (got.pleura && got.pleura.kind === CURTAIN_GAS_KIND) pleuraLines++;
        }
      }
    expect(lines).toBeGreaterThan(20);
    expect(pleuraLines).toBe(lines);
  });

  it('las líneas que cruzan la cortina: tipo 3 en el cruce exacto de la cara interna de la pared, sin espejo en ella', () => {
    let curtainLines = 0;
    let edgeLines = 0;
    let thoraxBehind = 0;
    for (const caudal of [0, 30]) {
      const cal = caliberOf(caudal);
      const q = sceneQuery(scene, cal);
      for (const { id, fr } of frames)
        for (let i = 0; i < CONVEX_C35.lines; i++) {
          const th = -CONVEX_C35.halfSector + (2 * CONVEX_C35.halfSector * (i + 0.5)) / CONVEX_C35.lines;
          const origin = pointOnLine(fr, CONVEX_C35, th, 0);
          const dir = lineDirection(fr, th);
          const got = transmissionHitsLine(q, origin, dir, depth, N);
          const old = hitsBefore61(q, origin, dir, depth, N);
          const step = depth / N;
          // ¿pasa el camino recto por el pulmón del receso antes de cualquier espejo? (solo con su pleura registrada:
          // si el cruce de la pared cae fuera de la huella, el pulmón sigue siendo el espejo de siempre)
          const crossing = pleuraCrossingLine(q.insideWall, q.curtainEdge, origin, dir, depth, N);
          // y solo si ese pulmón empieza pegado al cruce (decisión 62): una línea que roza el borde y llega al pulmón
          // del receso mucho más hondo tiene el espejo de siempre
          const run = crossing ? curtainRunOf(q, fr, th, step, crossing.D) : { first: -1, last: -1 };
          const firstCurtain = run.first;
          const tag = `${id} línea ${i} descenso ${caudal}`;
          if (firstCurtain >= 0) {
            curtainLines++;
            expect(got.pleura, tag).not.toBeNull();
            const p = got.pleura!;
            expect(p.kind).toBe(CURTAIN_GAS_KIND);
            // el cruce exacto de la cara interna de la pared (bisección de 6 pasos: ≤ 0,009 mm en la línea)
            expect(Math.abs(scene.insideWallMm(pointOnLine(fr, CONVEX_C35, th, p.D))), tag).toBeLessThan(0.01);
            // el borde queda a menos de un segmento grueso del primer pulmón de la línea, que empieza pegado al cruce
            expect(p.dz, tag).toBeGreaterThan(-1.2);
            expect(run.first * step, tag).toBeLessThanOrEqual(p.D + step);
            // donde el cruce ya está en la cortina, el pulmón empieza ahí (sin costilla delante)
            if (p.dz > 0.1) expect(q.at(pointOnLine(fr, CONVEX_C35, th, p.D + 0.05)).tissue, tag).toBe(Tissue.Lung);
            // la decisión 57 ponía el espejo en la cortina; ahora no hay espejo en ella ni en el pulmón del tórax
            // pegado a ella (aire con aire), y el primer gas de h0 es el siguiente (intestino o el diafragma visto
            // desde el hígado)
            expect(old.mirrorSeg, tag).toBe(firstCurtain);
            expect(got.mirrorSeg < 0 || got.mirrorSeg > run.last + 1, tag).toBe(true);
            expect(got.gasSeg < 0 || got.gasSeg > run.last, tag).toBe(true);
            expect(p.curtainLast, tag).toBe(run.last);
            // A1 no cobra la lámina a lo que hay detrás: hasta el último segmento de la cortina, el tejido de detrás, sin gas
            // salvo donde detrás también es pulmón (el del tórax); después y antes de la lámina, el de siempre
            let sheetGas = 0;
            for (let s = 0; s <= Math.min(run.last + 3, N - 1); s++) {
              const pp = pointOnLine(fr, CONVEX_C35, th, (s + 0.5) * step);
              const seg = curtainSegment(q, pp, s, p.curtainLast);
              expect(seg, tag).toBe(s <= run.last && scene.inLungCurtain(pp, cal) ? q.behind(pp) : q.at(pp).tissue);
              if (s >= run.first && s <= run.last && q.behind(pp) !== Tissue.Lung) {
                expect(TISSUES[seg].gas, tag).toBe(false);
                if (q.at(pp).tissue === Tissue.Lung) sheetGas += dbOf(Tissue.Lung, step) - dbOf(seg, step);
              }
            }
            // con el tórax detrás no se quita nada (detrás también hay gas); si no, al menos un segmento de gas
            if (q.behind(pointOnLine(fr, CONVEX_C35, th, (run.first + 0.5) * step)) !== Tissue.Lung)
              expect(sheetGas, tag).toBeGreaterThan(5);
            else thoraxBehind++;
          } else {
            // sin cortina en el camino: h0 y h1 son los de antes, espejo del diafragma incluido
            expect(got.mirrorSeg, tag).toBe(old.mirrorSeg);
            expect(got.gasSeg, tag).toBe(old.gasSeg);
            expect(got.boneSeg, tag).toBe(old.boneSeg);
            expect(got.gasKind, tag).toBe(old.gasKind);
            expect(got.mirrorR, tag).toBe(old.mirrorR);
            expect(got.dir, tag).toEqual(old.dir);
            if (got.pleura) {
              edgeLines++;
              // cerca del borde por el lado del hígado: la pleura existe aunque el rayo central no dé en el pulmón
              // junto a la inserción del diafragma la cuña de pulmón bajo la pared es más fina que un segmento grueso
              expect(got.pleura.dz, tag).toBeLessThan(3);
              expect(got.pleura.dz, tag).toBeGreaterThan(-CURTAIN_RECORD_MM);
              expect(got.pleura.curtainLast).toBe(-1);
            }
          }
        }
    }
    expect(curtainLines).toBeGreaterThan(150);
    expect(edgeLines).toBeGreaterThan(20);
    expect(thoraxBehind).toBeGreaterThan(20);
  });

  // Decisión 62 (enmienda de la 61): la vista intercostal de la primera versión de la 62 (φ 0,98π, z 3, yaw −1,25,
  // basculada 0,2) tenía líneas que rozan el borde de la cortina en espiración (132–140; 93–111 basculada 0,55). A0 registraba su pleura con el volumen
  // parcial del borde (D 47–59 mm, f 0,12–0,35) y trataba como cortina el pulmón del receso posterior que la línea
  // alcanza 53–91 mm más hondo: sin espejo, ΔL 50–82 dB, y la pasada B quitaba así de 21 a 33 dB de atenuación al
  // hígado de en medio (una banda clara en la captura con GPU). Ese pulmón es el espejo del diafragma. lus-sim (decisión 18):
  // con el borde del pulmón de la base (53 mm más abajo en el flanco: la 8.ª costilla de la LAM), la misma vista 53 mm más
  // abajo (z −50). Lus-sim (decisión 28): con el tronco de 226 mm de profundidad, en z −50 solo 3 líneas rozaban el borde (no
  // porque baje: la 8.ª costilla de la LAM y el borde suben 1,5 mm; el plano es oblicuo y rasante y el flanco cambia de
  // curvatura, b²/a de 68,9 a 79,8 mm). En z −55, 56 y 46 líneas rasantes en las dos basculaciones; la aserción no cambia.
  it('una línea que roza el borde de la cortina y alcanza el pulmón del receso lejos de su pleura lo refleja (espejo, sin lámina)', () => {
    const cal = caliberOf(0);
    const q = sceneQuery(scene, cal);
    const step = depth / N;
    let grazingLines = 0;
    for (const rock of [0.2, 0.55]) {
      const fr = probeFrame({ phi: Math.PI * 0.98, z: -55, lift: 0, yaw: -1.25, rock, tilt: 0 }, scene.torso, CONVEX_C35);
      for (let i = 0; i < CONVEX_C35.lines; i++) {
        const th = -CONVEX_C35.halfSector + (2 * CONVEX_C35.halfSector * (i + 0.5)) / CONVEX_C35.lines;
        const origin = pointOnLine(fr, CONVEX_C35, th, 0);
        const dir = lineDirection(fr, th);
        const crossing = pleuraCrossingLine(q.insideWall, q.curtainEdge, origin, dir, depth, N);
        if (!crossing) continue;
        const run = curtainRunOf(q, fr, th, step);
        if (run.first < 0 || (run.first + 0.5) * step - crossing.D < 20) continue;
        grazingLines++;
        const tag = `roca ${rock} línea ${i}: D ${crossing.D.toFixed(1)}, pulmón a ${((run.first + 0.5) * step).toFixed(0)} mm`;
        const got = transmissionHitsLine(q, origin, dir, depth, N);
        const old = hitsBefore61(q, origin, dir, depth, N);
        // la pleura (el volumen parcial del borde) sigue registrada, sin lámina
        expect(got.pleura, tag).not.toBeNull();
        expect(got.pleura!.curtainLast, tag).toBe(-1);
        // y el pulmón lejano es el espejo de la decisión 57, en su segmento
        expect(got.mirrorSeg, tag).toBe(run.first);
        expect(got.mirrorSeg, tag).toBe(old.mirrorSeg);
        expect(got.mirrorR, tag).toBe(old.mirrorR);
      }
    }
    expect(grazingLines).toBeGreaterThanOrEqual(20);
    // la misma regla en la GPU (A0)
    expect(FRAG_TRANS_HITS).toContain(
      `(curtainRun || (pleuraD >= 0.0 && float(s) * step <= pleuraD + ${CURTAIN_CONTIGUOUS_SEGMENTS.toFixed(1)} * step && inLungRecess(m, insideWallMm(m))));`,
    );
  });

  // A1 clasifica sin la cortina hasta el último segmento del tramo; en el pulmón del tórax que sigue pegado a la lámina es el
  // mismo pulmón, y su gas se suma como siempre: lo que hay detrás del tórax sigue a oscuras.
  it('en el tramo de la cortina, fuera de la lámina lo de detrás es el mismo pulmón (su gas cuenta)', () => {
    let sheet = 0;
    let thorax = 0;
    for (const caudal of [0, 30]) {
      const cal = caliberOf(caudal);
      const q = sceneQuery(scene, cal);
      for (const { id, fr } of frames)
        for (let i = 0; i < CONVEX_C35.lines; i++) {
          const th = -CONVEX_C35.halfSector + (2 * CONVEX_C35.halfSector * (i + 0.5)) / CONVEX_C35.lines;
          const origin = pointOnLine(fr, CONVEX_C35, th, 0);
          const dir = lineDirection(fr, th);
          if (pleuraCrossingLine(q.insideWall, q.curtainEdge, origin, dir, depth, N) === null) continue;
          const step = depth / N;
          // el tramo como el de A0 (y curtainRunOf): pulmón del receso y el que le sigue pegado
          let run = false;
          for (let s = 0; s < N; s++) {
            const p = pointOnLine(fr, CONVEX_C35, th, (s + 0.5) * step);
            const c = q.at(p);
            run = c.tissue === Tissue.Lung && (run || c.curtain);
            if (!run) {
              if (c.tissue === Tissue.Lung) break;
              continue;
            }
            if (scene.inLungCurtain(p, cal)) sheet++;
            else {
              thorax++;
              expect(q.behind(p), `${id} línea ${i} segmento ${s}`).toBe(Tissue.Lung);
            }
          }
        }
    }
    expect(sheet).toBeGreaterThan(100);
    expect(thorax).toBeGreaterThan(100);
  });

  it('el espejo del diafragma queda igual donde la línea llega a la cúpula sin cruzar la cortina', () => {
    let mirrors = 0;
    for (const caudal of [0, 10]) {
      const cal = caliberOf(caudal);
      const q = sceneQuery(scene, cal);
      for (const { fr } of frames)
        for (let i = 0; i < CONVEX_C35.lines; i += 5) {
          const th = -CONVEX_C35.halfSector + (2 * CONVEX_C35.halfSector * (i + 0.5)) / CONVEX_C35.lines;
          const origin = pointOnLine(fr, CONVEX_C35, th, 0);
          const dir = lineDirection(fr, th);
          const got = transmissionHitsLine(q, origin, dir, depth, N);
          if (pleuraCrossingLine(q.insideWall, q.curtainEdge, origin, dir, depth, N) && curtainRunOf(q, fr, th, depth / N).first >= 0)
            continue;
          const old = hitsBefore61(q, origin, dir, depth, N);
          if (old.mirrorSeg < 0) continue;
          mirrors++;
          expect(got.mirrorSeg).toBe(old.mirrorSeg);
          expect(got.mirrorR).toBe(old.mirrorR);
          expect(got.dir).toEqual(old.dir);
          expect(got.gasKind).toBe(1);
        }
    }
    expect(mirrors).toBeGreaterThan(40);
  });

  it('A1 marca el pulmón de la cortina con 3 y los gemelos de A2 no lo toman por un impacto de gas', () => {
    expect(FRAG_TRANS_SEGMENTS).toContain('float curtainLast = floor(h2.w / 4.0) - 1.0;');
    // hasta el final de la cortina, lo de detrás de la lámina (gemelo `curtainSegment`)
    expect(FRAG_TRANS_SEGMENTS).toContain('vec3 m = toMaterial(p);\n  Cls c = classifyWith(m, reflected || float(s) > curtainLast);');
    expect(FRAG_TRANS_SEGMENTS).toContain(`float lung = !reflected && float(s) <= curtainLast ? ${CURTAIN_GAS_KIND.toFixed(1)} : 1.0;`);
    expect(STEERED_PREFIX_GLSL).toContain('if (g.w > 0.5 && g.w < 2.5 && sGas < 0.0) { sGas = crossing ? sMirror : sRow; gasKind = g.w; }');
    // una línea con 3 segmentos de cortina bajo la pared y gas intestinal más hondo
    const grid = emptyGrid();
    for (const s of [24, 25, 26]) {
      grid.gas[s] = CURTAIN_GAS_KIND;
      grid.db[s] = 6.75;
    }
    grid.gas[90] = 2;
    const h = lineHits(grid, 0);
    expect(h.gasSeg).toBe(90);
    expect(h.gasKind).toBe(2);
    const pre = steeredPrefixDb(grid, { curvatureRadius: 60, halfSector: (34 * Math.PI) / 180 }, 0, 0, 120);
    expect(pre.sGas).toBeCloseTo((90 + 0.5) * grid.stepMm, 9);
    expect(pre.gasKind).toBe(2);
    // pero su pérdida sí se suma
    expect(pre.db).toBeCloseTo(3 * 6.75, 9);
  });

  it('la GLSL de A0 lleva la misma marcha que el gemelo', () => {
    for (const line of [
      'layout(location = 2) out vec4 h2;',
      'float inside = insideWallMm(m);',
      'if (inside >= 0.0 && prevInside < 0.0) {',
      'if (insideWallMm(toMaterial(origin + dir0 * mid)) >= 0.0) hi = mid; else lo = mid;',
      'float dz = lungCurtainEdgeMm(mp);',
      `if (dz > -${CURTAIN_RECORD_MM.toFixed(1)}) { pleuraD = rp; pleuraDz = dz; }`,
      'if (mirrorSeg < 0.0 && !crossed) {',
      // una sola clasificación por vuelta, sin avanzar en las de la bisección de un borde del hueso (lus-sim, decisión 20)
      'Cls c = classify(m);',
      'if (!bis) s++;',
      'curtainLast = float(s);',
      `curtainRun = c.tissue == T_LUNG && mirrorSeg < 0.0 && (curtainRun || (pleuraD >= 0.0 && float(s) * step <= pleuraD + ${CURTAIN_CONTIGUOUS_SEGMENTS.toFixed(1)} * step && inLungRecess(m, insideWallMm(m))));`,
      `h2 = pleuraD >= 0.0 ? vec4(pleuraD, pleuraDz, airGap, pleuraKind + 4.0 * (curtainLast + 1.0)) : vec4(-1.0, 0.0, 0.0, 0.0);`,
      // la pleura con el pulmón pegado, el tipo de siempre (lesiones, decisión 62: 1 y 2, el aire detrás de una lesión)
      `pleuraKind = ${CURTAIN_GAS_KIND.toFixed(1)};`,
    ])
      expect(FRAG_TRANS_HITS, line).toContain(line);
    expect(dbOf(Tissue.Lung, 1.125)).toBeCloseTo(GAS_DB_PER_CM * 0.1125, 12);
    expect(dbOf(Tissue.Liver, 1.125)).toBeCloseTo(2 * attenuationDbPerCm(Tissue.Liver, fB) * 0.1125, 12);
  });
});

describe('la rama de la cortina de la pasada B (mirada 0)', () => {
  it('lleva las expresiones del gemelo: tope de la transmisión, réplicas, serie, deslizamiento y transmisión de detrás', () => {
    for (const line of [
      'vec4 h2 = texelFetch(uHits2, ivec2(tc.x, 0), 0);',
      'float fAir = D > 0.0 ? curtainAirFraction(h2.y, D, dir0) : 0.0;',
      'float rCap = pleuraCapMm(max(D, 0.0), uDepth / float(ts.y));',
      'float tD = curtain ? texture(uTrans0, vec2(vUv.x, rCap / uDepth)).x : 0.0;',
      'float T = (curtain && !under ? texture(uTrans0, vec2(vUv.x, min(r, rCap) / uDepth)).x : t0.x) * coupling;',
      'float k = aLineOrder(r, D);',
      'float eP = uSeriesParts.w * seriesPow(G, k - 1.0) * bl.z * tD * surf.y * pleuraPulseEcho(cosI, k * D - r, D, k, kind);',
      'vec3 ser = under ? pleuraSeriesDepths(r, D) : vec3(0.0);',
      'bool series = under && gn * tD * PLEURA_WALL_FIELD_BOUND * coupling > PLEURA_SERIES_FLOOR;',
      'int nWall = series ? 2 : 0;',
      'float d = j == 1 ? ser.y : ser.z;',
      'float td = texture(uTrans0, vec2(vUv.x, min(d, rCap) / uDepth)).x;',
      'air += f * (j == 1 ? uSeriesParts.x * (ser.x + 1.0) * PLEURA_RP * PLEURA_RP * chi * chi * tD * tD / max(td, 1e-6) * gn : uSeriesParts.y * (ser.x + 2.0) * td * G * gn);',
      'float aS = under ? uSeriesParts.z * slidingAmplitude(r - D) * tD : 0.0;',
      'if ((eP + aS) * coupling > PLEURA_SERIES_FLOOR) air += pleuraAndSliding(mD, cosI, eP, aS, r - D, 0.0, touch, kind, k);',
      // lus-sim (decisión 51): las trampas de la línea (su reirradiación y ρ) y el punto material de la pleura, una vez
      'vec3 mD = curtain ? toMaterial(pD) : vec3(0.0);',
      'vec4 bl = traps ? bLineField(mD, dir0, D, r - D) : vec4(0.0, 0.0, 1.0, 0.0);',
      'air += bl.xy * (tD * surf.z);',
    ])
      expect(FRAG_RAWFIELD, line).toContain(line);
    // y las funciones compartidas son las del gemelo
    for (const line of [
      'float pleuraCapMm(float D, float step) { return (max(ceil(D / step - 0.5) - 1.0, 0.0) + 0.5) * step; }',
      'return vec3(n, (n + 2.0) * D - s, s - (n + 1.0) * D);',
      'float aLineOrder(float s, float D) { return max(1.0, floor(s / D + 0.5)); }',
      'float seriesPow(float g, float n) { return n < 0.5 ? 1.0 : pow(max(g, 1e-30), n); }',
    ])
      expect(PLEURA_GLSL, line).toContain(line);
    // los gemelos TS de esas funciones
    expect(pleuraSeriesDepths(70, 27)).toEqual({ n: 1, mirror: 3 * 27 - 70, forward: 70 - 2 * 27 });
    expect(aLineOrder(40, 27)).toBe(1);
    expect(aLineOrder(41, 27)).toBe(2);
    expect(mirrorGain(0.3, 0.6, 0.5, 0.1, 2)).toBeCloseTo((3 * ((PLEURA_RP * 0.5) ** 2 * 0.09)) / 0.6 / 100, 12);
    expect(forwardGain(0.6, 0.1, 2)).toBeCloseTo(4 * 0.6 * 0.1 ** 3, 12);
  });
});

it('199: cada interacción especular conserva los tramos plenos y acumula la pérdida local en los demás', () => {
  const points = Array.from({ length: 100 }, (_, i): Vec3 => [0.31 * i, 100, 0.017 * i]);
  const first = points.map((p) => pleuraLineGrain(p, 0, 3.1));
  expect(first.some((x) => x < 1)).toBe(true);
  expect(first.some((x) => x === 1)).toBe(true);
  for (const [i, p] of points.entries()) {
    for (const k of [1, 2, 3]) expect(pleuraLineGrain(p, 0, 3.1, 0, k)).toBeCloseTo(first[i] ** k, 12);
  }
});

it('201: la banda aguda y la crónica se incorporan de forma continua tras la superficie', () => {
  for (const [rough, acute] of [
    [1, 0],
    [0, 1],
  ]) {
    const band = (h: number) => pleuraBandAmplitude([0, 0, 0], 0, 1, h, rough, acute, 1);
    expect(band(0)).toBe(0);
    expect(band(1e-6)).toBeLessThan(1e-8 * band(0.2));
    expect(band(0.05)).toBeGreaterThan(0);
    expect(band(0.05)).toBeLessThan(band(0.2));
  }
});
