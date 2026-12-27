import { defineParameters } from '../../core/evidence';
import { clamp, smoothstep, type Vec3 } from '../../core/vec3';
import { SUBPLEURAL_TABLE_BASE, SUBPLEURAL_TABLE_TEXELS } from './subpleural';
import { lungSlideMm, zoaThicknessMm, type LungBorder } from './lungBorder';
import { wallArc } from './wall';
import type { Torso } from '../primitives';

/**
 * Lo que ocupa el espacio del pulmón aireado (lus-sim, decisiones 62 y 63): **líquido pleural**, entre las dos pleuras, y
 * **pulmón sin aire**, desde la pleura visceral hasta su frontera con el pulmón aireado. Sale de las lesiones del paciente
 * (`physiology/lungLesions.ts`), horneadas en la CPU (`lungFillBake.ts`) en un bloque de la textura de escena que TS y la GPU leen
 * igual; el shader no evalúa ruido.
 *
 *  - **El líquido**, analítico: su espesor bajo la pared y sobre la cúpula es τ(m) = pendiente · (nivel − altura de m), con la
 *    altura en la dirección de la gravedad (`physiology/posture.ts`: semisentado a 45°; acostado, con el tronco algo elevado).
 *    El volumen de cada lado fija el nivel. Bajo el borde del pulmón abre el seno costofrénico: separa el diafragma de la pared
 *    en cuña, desde la reflexión pleural; sobre la cúpula es subpulmonar.
 *  - **El pulmón sin aire**, una tabla fina sobre el mapa pleural (u, z) con su espesor (con los escalones de su frontera), el
 *    brillo de cada tramo de esa frontera y la parte de la línea pleural que se pierde donde hay fibrosis.
 *  - **Los bronquios con aire** dentro de él (`bronchogram.ts`): segmentos en el espacio, indexados por celdas del mapa.
 *
 *  - **El aire del neumotórax**, analítico y al revés que el líquido: su espesor en la cara interna de la pared es pendiente · (altura −
 *    nivel), así que se acumula arriba. No cambia ningún tejido (aire por aire): A0 lo mira en el cruce de la pleura de cada línea y la
 *    pasada B deja esa línea sin deslizamiento, sin pulso y sin trampas (`ultrasound/lungSurface.ts`).
 *
 * `classify` cambia el tejido solo donde había pulmón (y, con líquido, junto a la pared bajo el borde del pulmón). La superficie
 * del aire que hay detrás la busca A0, y desde ella siguen la línea pleural, las líneas A y las líneas B de siempre.
 */
export const LUNG_FILL = defineParameters('anatomy.lungFill', {
  fluidSlope: {
    value: 0.36,
    unit: 'mm/mm',
    range: [0.25, 0.5],
    evidence: 'estimado',
    sources: ['balik-derrame-2006', 'remerand-derrame-2010'],
    note:
      'Lo que engruesa la capa de líquido por mm de altura bajo su nivel: el pulmón, elástico, cede más donde la presión del ' +
      'líquido es mayor. Se ajustó para que, en supino con el tronco a 15°, la separación máxima de las pleuras en la base ' +
      'siga la regla de Balik (V en mL ≈ 20 · separación en mm) entre 250 y 1000 mL [ESTIMACIÓN PROPIA]',
  },
  maxFluidMm: {
    value: 70,
    unit: 'mm',
    range: [50, 100],
    evidence: 'estimado',
    sources: ['remerand-derrame-2010'],
    note: 'Tope del espesor de la capa de líquido: más allá el pulmón colapsado ya no se aparta [ESTIMACIÓN PROPIA]',
  },
  sinusoidPerMm: {
    value: 0.5,
    unit: 'mm/mm',
    range: [0.1, 0.8],
    evidence: 'estimado',
    sources: ['lichtenstein-luci-2014'],
    note:
      'Cuánto se acerca la pleura visceral a la parietal por mm de descenso del diafragma: el signo de la sinusoide en modo M (el ' +
      'líquido libre baja con el seno que se abre). Se resta en milímetros: la amplitud no depende de cuánto líquido haya, y una ' +
      'capa fina desaparece al inspirar. Con 16 mm de diafragma da 8 mm; sin cifra publicada, en las imágenes en modo M se ven de ' +
      '5 a 12 [ESTIMACIÓN PROPIA]',
  },
  airSlope: {
    value: 0.36,
    unit: 'mm/mm',
    range: [0.2, 0.6],
    evidence: 'estimado',
    sources: ['volpicelli-neumotorax-2013', 'lichtenstein-puntopulmonar-2000'],
    note:
      'Lo que engruesa la capa de aire de un neumotórax por mm de altura sobre su borde: la misma que la del líquido, porque la pone la ' +
      'misma elasticidad del pulmón. Con ella, el punto pulmonar en la línea axilar anterior es un neumotórax pequeño, como en los ' +
      'estudios que lo sitúan por delante de la axilar media con un colapso menor del 15 % [ESTIMACIÓN PROPIA]',
  },
  airRetreatPerMm: {
    value: 0.25,
    unit: 'mm/mm',
    range: [0.1, 0.5],
    evidence: 'estimado',
    sources: ['lichtenstein-puntopulmonar-2000'],
    note:
      'Cuánto adelgaza la capa de aire por mm de descenso del diafragma: al inspirar, el pulmón se expande y vuelve a tocar la pared en el ' +
      'borde del neumotórax, y el punto pulmonar avanza sobre él. Con 16 mm de diafragma se mueve unos 11 mm [ESTIMACIÓN PROPIA]',
  },
  adhesionInner: {
    value: 0.8,
    unit: 'radios',
    range: [0.5, 1],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008'],
    note: 'Donde la inflamación pega las pleuras, hasta aquí, en radios de su elipse, nada se mueve [ESTIMACIÓN PROPIA]',
  },
  adhesionOuter: {
    value: 1.2,
    unit: 'radios',
    range: [1, 1.5],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008'],
    note:
      'Y desde aquí se desliza todo. Entre los dos vuelve poco a poco: con un borde brusco la pleura visceral se plegaría sobre sí misma. Copetti ' +
      '2008 describe un deslizamiento abolido o reducido, sin medir dónde acaba [ESTIMACIÓN PROPIA]',
  },
  sulcusSlope: {
    value: 0.9,
    unit: 'mm/mm',
    range: [0.5, 1.5],
    evidence: 'estimado',
    sources: ['miravent-subpulmonar-2026'],
    note:
      'Apertura del seno costofrénico: cuánto se separa como mucho el diafragma de la pared por mm sobre la reflexión pleural ' +
      '(el ángulo del seno lleno) [ESTIMACIÓN PROPIA]',
  },
  compressionFromMm: {
    value: 8,
    unit: 'mm',
    range: [5, 30],
    evidence: 'estimado',
    sources: ['balik-derrame-2006'],
    note:
      'Espesor de líquido desde el que, en un derrame que comprime del todo (`compressionVolumeMl`), el pulmón de debajo se queda sin ' +
      'aire: la lengua de atelectasia ocupa la parte sumergida, no todo el pulmón mojado. Con 15 mm (hasta la decisión 101) un derrame de ' +
      '900 mL, que deja 17 a 20 mm sobre la base, solo colapsaba un casquete de 4 mm [ESTIMACIÓN PROPIA]',
  },
});

const P = LUNG_FILL.params;

/** Rejilla fina del pulmón sin aire sobre el mapa pleural: 2,5 mm, la mitad del escalón más pequeño de la frontera. */
export const LUNG_FILL_GRID = Object.freeze({ U0: -420, D: 2.5, NU: 337, Z0: -220, NZ: 193 });
/** Celdas del mapa para los bronquios: cada una lista los segmentos que la cruzan. */
export const BRONCHI_GRID = Object.freeze({ U0: -420, D: 8, NU: 105, Z0: -220, NZ: 60 });
/** Texeles de los segmentos bronquiales (dos por segmento). */
export const BRONCHI_TEXELS = 45056;

/** El bloque en la textura de escena, detrás de la tabla de la aireación: cabecera, celdas, segmentos y tabla fina. */
export const LUNG_FILL_BASE = SUBPLEURAL_TABLE_BASE + SUBPLEURAL_TABLE_TEXELS;
/** Dos texeles (derecha, izquierda) por el nivel del líquido, dos por el del aire, dos por lo que lleva el líquido (`pleuralFibrin.ts`) y dos por la pleura pegada. */
export const LUNG_FILL_HEADER = 8;
export const ADHESION_HEADER = 6;
export const BRONCHI_CELLS_BASE = LUNG_FILL_HEADER;
export const BRONCHI_BASE = BRONCHI_CELLS_BASE + BRONCHI_GRID.NU * BRONCHI_GRID.NZ;
export const LUNG_FILL_TABLE = BRONCHI_BASE + BRONCHI_TEXELS;
export const LUNG_FILL_TEXELS = LUNG_FILL_TABLE + LUNG_FILL_GRID.NU * LUNG_FILL_GRID.NZ;

/**
 * Cota de la norma del gradiente de «profundidad − espesor»: una distancia a la frontera es al menos esa diferencia partida por
 * esto. El horneado limita la pendiente de la tabla (`LUNG_FILL_MAX_SLOPE` por eje) y el mapa se estrecha con la profundidad.
 */
export const LUNG_FILL_LIP = 7;
export const LUNG_FILL_MAX_SLOPE = 2.4;
/** Cuánto tarda en contar la cara de la base (mm por mm de líquido que le falta al que comprime): menos que la cota de arriba. */
const COMPRESSION_RAMP = 4;
/** La misma cota para el líquido, cuya superficie tiene pendiente `fluidSlope` y, en el seno, `sulcusSlope`. */
export const LUNG_FLUID_LIP = 2.5;

export interface LungFill {
  /** El bloque de la textura (`LUNG_FILL_TEXELS` téxeles RGBA). */
  data: Float32Array;
  /**
   * Los máximos del pulmón, para salir pronto: espesor sin aire, espesor de líquido (los dos lados) y parte de la línea pleural
   * perdida. Van en las ranuras libres de `uCupola` y `uResp` (`gpu/sceneUniforms.ts`): sin lesiones, 0, y nada cambia.
   */
  maxAirless: number;
  maxFluid: number;
  maxRough: number;
}

/** Altura (mm) sobre el borde del pulmón en la que `lungEdgeFilled` mira qué lo ocupa. */
export const LUNG_EDGE_PROBE_MM = 3;

/** Un bloque sin lesiones. */
export const emptyLungFill = (): LungFill => ({ data: new Float32Array(LUNG_FILL_TEXELS * 4), maxAirless: 0, maxFluid: 0, maxRough: 0 });

/**
 * Lectura bilineal de la tabla fina en (u, z) (gemelo GLSL `lungFillTexel`): espesor sin aire (mm), brillo de la frontera (0–1,5) y
 * parte de la línea pleural perdida (0–1) y reparto del gas de la fibrosis (1, el de alrededor; 0, el de la región; negativo, menos).
 */
export function lungFillAt(f: LungFill, u: number, z: number): [number, number, number, number] {
  const G = LUNG_FILL_GRID;
  const x = clamp((u - G.U0) / G.D, 0, G.NU - 1);
  const y = clamp((z - G.Z0) / G.D, 0, G.NZ - 1);
  const j = Math.min(Math.floor(x), G.NU - 2);
  const i = Math.min(Math.floor(y), G.NZ - 2);
  const fx = x - j;
  const fy = y - i;
  const at = (ii: number, jj: number, c: number): number => f.data[(LUNG_FILL_TABLE + ii * G.NU + jj) * 4 + c];
  const mix = (c: number): number => {
    const a = at(i, j, c) + (at(i, j + 1, c) - at(i, j, c)) * fx;
    const b = at(i + 1, j, c) + (at(i + 1, j + 1, c) - at(i + 1, j, c)) * fx;
    return a + (b - a) * fy;
  };
  return [mix(0), mix(1), mix(2), mix(3)];
}

/**
 * Altura en espiración del punto del pulmón que está en m, a `inside` mm bajo la pared: la pleura visceral ha bajado `slideMm`
 * bajo la parietal (`lungGlideMm`), y más hondo ese deslizamiento ya lo lleva el campo respiratorio, que vale 0 en la pared y
 * entero a 25 mm de ella. Con ella la lesión va anclada al pulmón.
 */
export const lungMapZ = (m: Vec3, slideMm: number, inside: number): number => m[2] + slideMm * (1 - smoothstep(0, 25, inside));

/** Cuánto se mueve la pleura visceral bajo la parietal en m: 1 suelta, 0 pegada (gemelo GLSL `lungLoose`). */
export function lungLoose(f: LungFill, m: Vec3, t: Torso): number {
  const o = (ADHESION_HEADER + (m[0] < 0 ? 0 : 1)) * 4;
  const [u, z, ku, kz] = f.data.subarray(o, o + 4);
  return ku > 0 ? smoothstep(P.adhesionInner.value, P.adhesionOuter.value, Math.hypot((wallArc(m, t) - u) * ku, (m[2] - z) * kz)) : 1;
}
/**
 * Lo que ha bajado el pulmón bajo la pleura en m (`lungSlideMm`), que donde las pleuras están pegadas es nada (gemelo GLSL `lungGlideMm`); el
 * latido tampoco la mueve (`lungBeat`). El campo respiratorio de más adentro no cambia: el pulmón pegado se estira por debajo.
 */
export const lungGlideMm = (f: LungFill, lb: Pick<LungBorder, 'table' | 'slidePower'>, m: Vec3, t: Torso, caudalMm: number): number =>
  lungSlideMm(lb, m, t, caudalMm) * lungLoose(f, m, t);

/** Espesor de la capa de líquido (mm) en el punto m, con el diafragma bajado `caudalMm` (gemelo GLSL `pleuralFluidMm`). */
export function pleuralFluidMm(f: LungFill, m: Vec3, caudalMm: number): number {
  if (f.maxFluid <= 0) return 0;
  const o = m[0] < 0 ? 0 : 4;
  const T = f.data;
  if (T[o + 3] <= 0) return 0;
  const still = Math.min(T[o] - T[o + 1] * m[1] - T[o + 2] * m[2], P.maxFluidMm.value);
  return Math.max(0, still - P.sinusoidPerMm.value * Math.max(caudalMm, 0));
}

/** Espesor de la capa de aire del neumotórax (mm) en el punto m de la pared, con el diafragma bajado `caudalMm` (gemelo GLSL). */
export function pleuralAirMm(f: LungFill, m: Vec3, caudalMm: number): number {
  const o = m[0] < 0 ? 8 : 12;
  const T = f.data;
  if (T[o + 3] <= 0) return 0;
  return Math.max(0, T[o + 1] * m[1] + T[o + 2] * m[2] - T[o] - P.airRetreatPerMm.value * Math.max(caudalMm, 0));
}

/** El gradiente (mm/mm) del espesor de `pleuralFluidMm`: la superficie del pulmón bajo el líquido se inclina con él (gemelo GLSL). */
export function pleuralFluidSlope(f: LungFill, m: Vec3): Vec3 {
  const o = m[0] < 0 ? 0 : 4;
  return f.data[o + 3] > 0 ? [0, -f.data[o + 1], -f.data[o + 2]] : [0, 0, 0];
}

/**
 * Espesor del líquido del seno costofrénico a la altura z, con la reflexión pleural en `zR` (gemelo GLSL `sulcusFluidMm`): la menor
 * de la capa y la apertura del seno, con el paso de una a otra redondeado. Con el mínimo a secas el diafragma apartado hacía un ángulo.
 */
export function sulcusFluidMm(fluid: number, z: number, zR: number): number {
  const open = (z - zR) * P.sulcusSlope.value;
  if (open <= 0 || fluid <= 0) return 0;
  return fluid * (1 + (fluid / open) ** 4) ** -0.25;
}

/** Cuánto cambia ese espesor por mm de la capa y por mm de la apertura (gemelo GLSL en `classifyFilled`). */
export function sulcusWeights(fluid: number, z: number, zR: number): [number, number] {
  const r = fluid / Math.max((z - zR) * P.sulcusSlope.value, 1e-3);
  const s = (1 + r ** 4) ** -1.25;
  return [s, s * r ** 5];
}

/** 0 aireado, 1 sin aire, 2 líquido; la cota de la distancia a la frontera y la distancia a la cara que dibuja. */
export interface LungFillHit {
  kind: 0 | 1 | 2;
  bd: number;
  face: number;
}

/**
 * Qué hay en un punto donde la anatomía sana pone pulmón, a `inside` mm bajo la pared y `overDome` mm sobre el diafragma (gemelo
 * GLSL `lungFillQuery`): el líquido, en los `fluid` mm junto a la pared o al diafragma; detrás de él, el pulmón sin aire, con el
 * espesor de la tabla contado desde la pleura visceral de la pared. Un derrame que comprime (`compressionFromMm`) lo hace también
 * desde la base: la cara diafragmática pierde el aire con el mismo espesor, y la lengua queda entera. La transición es gradual con
 * el espesor del líquido, para que la cota de la distancia siga valiendo.
 */
export function lungFillQuery(f: LungFill, u: number, mapZ: number, inside: number, overDome: number, fluid: number): LungFillHit {
  const near = Math.min(inside, overDome);
  if (near < fluid) return { kind: 2, bd: Math.min(near, (fluid - near) / LUNG_FLUID_LIP), face: near };
  const top = f.maxFluid > 0 ? (near - fluid) / LUNG_FLUID_LIP : 1e3;
  if (f.maxAirless <= 0) return { kind: 0, bd: top, face: 1e3 };
  const h = lungFillAt(f, u, mapZ)[0];
  const q = Math.min(inside, overDome + COMPRESSION_RAMP * Math.max(0, P.compressionFromMm.value - fluid)) - fluid;
  if (q < h) return { kind: 1, bd: Math.min(near, top, (h - q) / LUNG_FILL_LIP), face: Math.min(q, overDome - fluid) };
  return { kind: 0, bd: Math.min(top, (q - h) / LUNG_FILL_LIP), face: 1e3 };
}

/**
 * El líquido del seno costofrénico bajo el pulmón (gemelo GLSL `sulcusQuery`): a `inside` mm bajo la pared y `below` mm bajo la cúpula,
 * a la altura z, `fluid` mm de líquido disponible y la reflexión pleural en `zR`. Tejido 2, líquido; 3, el diafragma que ha
 * apartado; 0, lo que ya había.
 */
export function sulcusQuery(
  fluid: number,
  z: number,
  zR: number,
  inside: number,
  below: number,
  caudalMm: number,
): { kind: 0 | 2 | 3; bd: number; face: number } {
  const w = sulcusFluidMm(fluid, z, zR);
  if (w <= 0) return { kind: 0, bd: Math.max(0, zR - z, inside / LUNG_FLUID_LIP), face: 1e3 };
  const t = zoaThicknessMm(caudalMm);
  if (inside < w) return { kind: 2, bd: Math.min(inside, (w - inside) / LUNG_FLUID_LIP), face: Math.min(inside, w - inside) };
  if (inside < w + t)
    return { kind: 3, bd: Math.min((inside - w) / LUNG_FLUID_LIP, (w + t - inside) / LUNG_FLUID_LIP, below), face: w + t - inside };
  return { kind: 0, bd: (inside - w - t) / LUNG_FLUID_LIP, face: 1e3 };
}

const f4 = (x: number): string => x.toFixed(4);
const G = LUNG_FILL_GRID;

/**
 * Gemelo GLSL (tras los módulos de órgano: usa `sceneTexel`, `lungSlideMm` y `zoaThicknessMm`). Los máximos, en ranuras libres:
 * `uCupola.z`, el espesor sin aire; `uCupola.w`, el de líquido; `uResp.w`, la parte de la línea pleural perdida.
 */
export const LUNG_FILL_GLSL = /* glsl */ `
#define LF_MAX_AIRLESS uCupola.z
#define LF_MAX_FLUID uCupola.w
#define LF_MAX_ROUGH uResp.w
#define LF_BASE ${LUNG_FILL_BASE}
#define LF_TABLE ${LUNG_FILL_BASE + LUNG_FILL_TABLE}
#define LF_NU ${G.NU}
#define LF_NZ ${G.NZ}
const vec3 LF_GRID = vec3(${f4(G.U0)}, ${f4(G.Z0)}, ${f4(G.D)});
const float LF_LIP = ${f4(LUNG_FILL_LIP)};
const float LF_FLUID_LIP = ${f4(LUNG_FLUID_LIP)};
const float LF_FLUID_CAP = ${f4(P.maxFluidMm.value)};
const float LF_SINUSOID = ${f4(P.sinusoidPerMm.value)};
const float LF_SULCUS = ${f4(P.sulcusSlope.value)};
const float LF_AIR_RETREAT = ${f4(P.airRetreatPerMm.value)};
const float LF_COMPRESSED = ${f4(P.compressionFromMm.value)};
// (espesor sin aire, brillo de la frontera, línea pleural perdida, reparto del gas de la fibrosis)
vec4 lungFillTexel(float u, float z) {
  float x = clamp((u - LF_GRID.x) / LF_GRID.z, 0.0, float(LF_NU - 1));
  float y = clamp((z - LF_GRID.y) / LF_GRID.z, 0.0, float(LF_NZ - 1));
  int j = min(int(floor(x)), LF_NU - 2);
  int i = min(int(floor(y)), LF_NZ - 2);
  int k = LF_TABLE + i * LF_NU + j;
  vec2 f = vec2(x - float(j), y - float(i));
  return mix(mix(sceneTexel(k), sceneTexel(k + 1), f.x), mix(sceneTexel(k + LF_NU), sceneTexel(k + LF_NU + 1), f.x), f.y);
}
// cuánto se mueve la pleura visceral bajo la parietal en m: nada donde la inflamación las ha pegado
float lungLoose(vec3 m) {
  vec4 t = sceneTexel(LF_BASE + ${ADHESION_HEADER} + (m.x < 0.0 ? 0 : 1));
  return t.z > 0.0 ? smoothstep(${f4(P.adhesionInner.value)}, ${f4(P.adhesionOuter.value)}, length(vec2(wallArc(m) - t.x, m.z - t.y) * t.zw)) : 1.0;
}
// lo que ha bajado el pulmón bajo la pleura en m, y el punto del pulmón que está en m antes del latido
float lungGlideMm(vec3 m) { return lungSlideMm(m) * lungLoose(m); }
vec3 lungBeat(vec3 m) { return mix(m, lungPulseInverse(m), lungLoose(m)); }
// la altura en espiración del pulmón que está en m (la lesión va anclada a él)
float lungMapZ(vec3 m, float inside) { return m.z + lungGlideMm(m) * (1.0 - smoothstep(0.0, 25.0, inside)); }
// el punto del pulmón que está en m, en espiración: ancla del moteado y de los bronquios del pulmón sin aire
vec3 lungAnchor(vec3 m) { return vec3(m.xy, lungMapZ(m, insideWallMm(m))); }
float pleuralFluidMm(vec3 m) {
  vec4 t = sceneTexel(LF_BASE + (m.x < 0.0 ? 0 : 1));
  if (t.w <= 0.0) return 0.0;
  return max(0.0, min(t.x - t.y * m.y - t.z * m.z, LF_FLUID_CAP) - LF_SINUSOID * max(uResp.x, 0.0));
}
// el aire del neumotórax entre las pleuras, en el punto m de la cara interna de la pared
float pleuralAirMm(vec3 m) {
  vec4 t = sceneTexel(LF_BASE + (m.x < 0.0 ? 2 : 3));
  return t.w > 0.0 ? max(0.0, t.y * m.y + t.z * m.z - t.x - LF_AIR_RETREAT * max(uResp.x, 0.0)) : 0.0;
}
// el gradiente del espesor del líquido
vec3 pleuralFluidSlope(vec3 m) {
  vec4 t = sceneTexel(LF_BASE + (m.x < 0.0 ? 0 : 1));
  return t.w > 0.0 ? vec3(0.0, -t.y, -t.z) : vec3(0.0);
}
float sulcusFluidMm(float fluid, float z, float zR) {
  float open = (z - zR) * LF_SULCUS;
  if (open <= 0.0 || fluid <= 0.0) return 0.0;
  float q = fluid / open; q *= q;
  return fluid * inversesqrt(sqrt(1.0 + q * q));
}
// el borde del pulmón a dz mm del punto m de la cara interna de la pared, lleno o sin aire (gemelo: lungEdgeFilled de AnatomyScene)
bool lungEdgeFilled(vec3 m, float dz) {
  if (LF_MAX_AIRLESS + LF_MAX_FLUID <= 0.0) return false;
  vec3 e = vec3(m.xy, m.z + max(0.0, -dz) + ${f4(LUNG_EDGE_PROBE_MM)});
  return pleuralFluidMm(e) + lungFillTexel(wallArc(e), lungMapZ(e, 0.0)).x > 1.0;
}
// (0 aireado, 1 sin aire, 2 líquido; cota de la distancia a la frontera; distancia a la cara que dibuja)
vec3 lungFillQuery(vec3 m, float u, float inside, float overDome, float fluid) {
  float near = min(inside, overDome);
  if (near < fluid) return vec3(2.0, min(near, (fluid - near) / LF_FLUID_LIP), near);
  float top = LF_MAX_FLUID > 0.0 ? (near - fluid) / LF_FLUID_LIP : 1e3;
  if (LF_MAX_AIRLESS <= 0.0) return vec3(0.0, top, 1e3);
  float h = lungFillTexel(u, lungMapZ(m, inside)).x;
  float q = min(inside, overDome + ${f4(COMPRESSION_RAMP)} * max(0.0, LF_COMPRESSED - fluid)) - fluid;
  return q < h ? vec3(1.0, min(min(near, top), (h - q) / LF_LIP), min(q, overDome - fluid)) : vec3(0.0, min(top, (q - h) / LF_LIP), 1e3);
}
// el líquido del seno bajo el pulmón (2) y el diafragma que ha apartado (3)
vec3 sulcusQuery(float fluid, float z, float zR, float inside, float below) {
  float w = sulcusFluidMm(fluid, z, zR);
  if (w <= 0.0) return vec3(0.0, max(max(0.0, zR - z), inside / LF_FLUID_LIP), 1e3);
  float t = zoaThicknessMm(uResp.x);
  if (inside < w) return vec3(2.0, min(inside, (w - inside) / LF_FLUID_LIP), min(inside, w - inside));
  if (inside < w + t) return vec3(3.0, min(min((inside - w) / LF_FLUID_LIP, (w + t - inside) / LF_FLUID_LIP), below), w + t - inside);
  return vec3(0.0, (inside - w - t) / LF_FLUID_LIP, 1e3);
}
`;
