import { defineParameters } from '../../core/evidence';
import { clamp, smoothstep, type Vec3 } from '../../core/vec3';
import { SUBPLEURAL_GRID as S } from '../../physiology/lungAeration';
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
 *    brillo de cada tramo de esa frontera y la parte perdida de la línea pleural. La inflamación aguda ocupa una tabla
 *    contigua con la misma malla y modifica solo el eco.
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
  adhesionStrain: {
    value: 0.75,
    unit: 'mm/mm',
    range: [0.6, 0.9],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008'],
    note:
      'Excursión máxima por mm desde el núcleo adherido, medida en la escala longitudinal de la elipse. ' +
      'Margen cinemático para conservar el orden de los puntos al inspirar hondo. Copetti describe el signo sin medir este límite.',
  },
  pocketMm: {
    value: 30,
    unit: 'mm',
    range: [15, 35],
    evidence: 'estimado',
    sources: ['miravent-subpulmonar-2026'],
    note:
      'Decisión 102: con el tronco erguido y un derrame que comprime, líquido de más entre la cúpula y la base del pulmón: el pulmón ' +
      'colapsado se levanta del diafragma y deja una bolsa subpulmonar de 4 a 5 cm con 900 mL. Aparece poco a poco alrededor del ' +
      'nivel (`POCKET_RAMP_MM`); más honda ya no cabe en la cota de la distancia (`LUNG_FLUID_LIP`) [ESTIMACIÓN PROPIA]',
  },
  pocketSqueeze: {
    value: 0.6,
    unit: 'mm/mm',
    range: [0, 1],
    evidence: 'estimado',
    sources: ['lichtenstein-luci-2014'],
    note: 'Pulmón que pierde el aire sobre la bolsa, por mm de su hondura: bajo el nivel del líquido la base flota colapsada y la lengua nace de ella [ESTIMACIÓN PROPIA]',
  },
  tongueLengthMm: {
    value: 40,
    unit: 'mm',
    range: [15, 45],
    evidence: 'estimado',
    sources: ['lichtenstein-luci-2014'],
    note:
      'Decisión 102: lo que cuelga dentro del líquido el borde inferior del pulmón colapsado, desde su base: la lengua que flota. Nunca ' +
      'pasa del 85 % de la bolsa [ESTIMACIÓN PROPIA]',
  },
  tongueRootMm: {
    value: 30,
    unit: 'mm',
    range: [12, 34],
    evidence: 'estimado',
    sources: ['lichtenstein-luci-2014'],
    note: 'Grosor de esa lengua donde nace; se afila hacia la punta, que es roma (`TONGUE_TIP_MM`) [ESTIMACIÓN PROPIA]',
  },
  tongueBreathMm: {
    value: 10,
    unit: 'mm',
    range: [0, 14],
    evidence: 'estimado',
    sources: ['lichtenstein-luci-2014'],
    note:
      'Lo que se dobla la punta de la lengua, lejos de la pared, con una inspiración tranquila: el pulmón se acerca a la pared (la ' +
      'sinusoide) y la punta, suelta, se queda atrás. Sin cifra publicada [ESTIMACIÓN PROPIA]',
  },
  tonguePulseMm: {
    value: 5,
    unit: 'mm',
    range: [0, 6],
    evidence: 'estimado',
    sources: ['lichtenstein-luci-2014'],
    note:
      'Amplitud, en la punta, de la onda que cada latido hace correr por la lengua, de donde nace a la punta (`TONGUE_WAVE` ciclos de ' +
      'retraso): el aleteo. Sin cifra publicada [ESTIMACIÓN PROPIA]',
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
export const LUNG_FILL_GRID = Object.freeze({ U0: S.U0, D: 2.5, NU: 337, Z0: S.Z0, NZ: 193 });
const G = LUNG_FILL_GRID;
/** Cada celda guarda el inicio y el número de ramas bronquiales (xy) y de acinos con gas (zw) que alcanza. */
export const BRONCHI_GRID = Object.freeze({ U0: -420, D: 8, NU: 105, Z0: -220, NZ: 60 });
/** Texeles de los segmentos bronquiales (dos por segmento) y del gas acinar (centro y radio, uno por unidad). */
export const BRONCHI_TEXELS = 45056;

/** El bloque en la textura de escena, detrás de la tabla de la aireación: cabecera, celdas, segmentos y tabla fina. */
export const LUNG_FILL_BASE = SUBPLEURAL_TABLE_BASE + SUBPLEURAL_TABLE_TEXELS;
/** Dos texeles (derecha, izquierda) por el nivel del líquido, dos por el del aire, dos por lo que lleva el líquido (`pleuralFibrin.ts`) y dos por la pleura pegada. */
export const LUNG_FILL_HEADER = 8;
export const ADHESION_HEADER = 6;
/** La bolsa subpulmonar y la lengua van en las ranuras libres de lo que lleva el líquido (`pleuralFibrin.ts`, `FIBRIN_HEADER`). */
export const POCKET_HEADER = 4;
export const BRONCHI_CELLS_BASE = LUNG_FILL_HEADER;
export const BRONCHI_BASE = BRONCHI_CELLS_BASE + BRONCHI_GRID.NU * BRONCHI_GRID.NZ;
export const LUNG_FILL_TABLE = BRONCHI_BASE + BRONCHI_TEXELS;
const FILL_NODES = LUNG_FILL_GRID.NU * LUNG_FILL_GRID.NZ;
/** Inflamación aguda en la misma rejilla fina, cuatro nodos por téxel. No modifica el espesor sin aire. */
export const INFLAMMATION_TABLE = LUNG_FILL_TABLE + FILL_NODES;
/** Restricción regional del deslizamiento. Un téxel por celda de aireación, con sus cuatro esquinas. */
export const GLIDE_TABLE = INFLAMMATION_TABLE + Math.ceil(FILL_NODES / 4);
export const LUNG_FILL_TEXELS = GLIDE_TABLE + (S.NU - 1) * (S.NZ - 1);

/**
 * Cota de la norma del gradiente de «profundidad − espesor»: una distancia a la frontera es al menos esa diferencia partida por
 * esto. El horneado limita la pendiente de la tabla (`LUNG_FILL_MAX_SLOPE` por eje) y el mapa se estrecha con la profundidad.
 */
export const LUNG_FILL_LIP = 7;
export const LUNG_FILL_MAX_SLOPE = 2.4;
/** Cuánto tarda en contar la cara de la base (mm por mm de líquido que le falta al que comprime): menos que la cota de arriba. */
const COMPRESSION_RAMP = 4;
/** La misma cota para el líquido, cuya superficie tiene pendiente `fluidSlope` y, en el seno y bajo la bolsa, hasta `sulcusSlope`. */
export const LUNG_FLUID_LIP = 2.5;
/**
 * Entre qué espesores de la capa (mm; negativo, lo que le falta al nivel para llegar) aparece la bolsa subpulmonar (decisión 102): el
 * pulmón se levanta entero, también algo por encima del nivel, que en una cavidad cerrada no es una superficie libre.
 */
export const POCKET_RAMP_MM = [-8, 12] as const;
/** Y para las caras de la lengua, que se afila y se dobla a lo largo de su eje (decisión 102). */
export const LUNG_TONGUE_LIP = 20;
/**
 * La lengua no pasa de esta parte del líquido que hay bajo el pulmón, ni existe con menos de `TONGUE_POCKET_MM[0]` mm de bolsa (entera
 * desde `[1]`): sin bolsa, acostado, no la hay.
 */
const TONGUE_REACH = 0.85;
const TONGUE_POCKET_MM = [10, 20] as const;
/**
 * Grosor de la punta, que es roma: una lengua más fina, vista de canto, es una lámina con líquido detrás, y el medidor del derrame
 * (`measure/fluidContent.ts`) y quien mira la tomarían por un tabique. Más del doble de `sheetMm`.
 */
const TONGUE_TIP_MM = 10;
/**
 * La lengua cuelga en líquido por los dos lados: donde la capa de la pared mide menos de `[0]` mm no la hay (entera desde `[1]`). Sin esto,
 * por delante, sobre el nivel, quedaba pegada a la pared y la zona anterior inferior se leía como una consolidación.
 */
const TONGUE_WALL_MM = [4, 9] as const;
/**
 * La base pierde el aire sobre la bolsa solo bajo el nivel del líquido (entera donde la capa pasa de `[1]` mm): por delante, sobre el nivel,
 * el borde inferior del pulmón sigue aireado y la zona anterior se lee normal.
 */
const POCKET_SQUEEZE_MM = [0, 10] as const;
/** Donde nace se ensancha hasta fundirse con la base del pulmón: `TONGUE_FLARE[0]` mm de más, que se acaban a la fracción `[1]` de su largo. */
const TONGUE_FLARE = [25, 0.35] as const;

/** Lo que la lengua pasa del grosor de su punta (mm, sin escalar) a la fracción s de su largo (gemelo GLSL `tongueWidthMm`). */
export function tongueWidthMm(s: number): number {
  const flare = Math.max(0, 1 - s / TONGUE_FLARE[1]);
  return (P.tongueRootMm.value - TONGUE_TIP_MM) * (1 - s * Math.sqrt(s)) + TONGUE_FLARE[0] * flare * flare;
}
/** Descenso del diafragma (mm) de una inspiración tranquila, y cuántas de ellas cuentan como mucho en la lengua. */
const TONGUE_QUIET_MM = 16;
const TONGUE_DEEP = 1.5;
/** Ciclos del latido que tarda su onda en llegar de donde nace la lengua a la punta. */
const TONGUE_WAVE = 0.6;

export interface LungFill {
  /** El bloque de la textura (`LUNG_FILL_TEXELS` téxeles RGBA). */
  data: Float32Array;
  /**
   * Los máximos del pulmón, para salir pronto: espesor sin aire, espesor de líquido (los dos lados) y alteración pleural
   * (pérdida o inflamación). Van en las ranuras libres de `uCupola` y `uResp` (`gpu/sceneUniforms.ts`): sin lesiones, 0, y nada cambia.
   */
  maxAirless: number;
  maxFluid: number;
  maxRough: number;
  /** Líquido que añade la bolsa subpulmonar, los dos lados (mL; decisión 102): no va a la GPU. */
  pocketMl: number;
}

/** Altura (mm) sobre el borde del pulmón en la que `lungEdgeFilled` mira qué lo ocupa. */
export const LUNG_EDGE_PROBE_MM = 3;

/** Un bloque sin lesiones. */
export const emptyLungFill = (): LungFill => ({
  data: new Float32Array(LUNG_FILL_TEXELS * 4),
  maxAirless: 0,
  maxFluid: 0,
  maxRough: 0,
  pocketMl: 0,
});

/** Ambas rejillas comparten el origen. La fina guarda nodos y la regional guarda celdas. */
function lungCell(u: number, z: number, regional = false): [number, number, number] {
  const { NU, NZ } = regional ? S : G;
  const x = clamp((u - G.U0) / (regional ? S.DU : G.D), 0, NU - 1);
  const y = clamp((z - G.Z0) / (regional ? S.DZ : G.D), 0, NZ - 1);
  const j = Math.min(Math.floor(x), NU - 2);
  const i = Math.min(Math.floor(y), NZ - 2);
  return [i * (regional ? NU - 1 : NU) + j, x - j, y - i];
}

function bilinear(data: Float32Array, i: number, stride: number, fx: number, fy: number, row = G.NU * stride): number {
  const j = i + row;
  const a = data[i] + (data[i + stride] - data[i]) * fx;
  const b = data[j] + (data[j + stride] - data[j]) * fx;
  return a + (b - a) * fy;
}

/** Peso local de la inflamación subpleural, cero en las áreas respetadas (gemelo de `lungInflammation`). */
export function lungInflammationAt(f: LungFill, u: number, z: number): number {
  const [k, fx, fy] = lungCell(u, z);
  return bilinear(f.data, INFLAMMATION_TABLE * 4 + k, 1, fx, fy);
}

/**
 * Lectura bilineal de la tabla fina en (u, z) (gemelo GLSL `lungFillTexel`): espesor sin aire (mm), brillo de la frontera (0–1,5) y
 * parte de la línea pleural perdida (0–1) y reparto del gas de la fibrosis (1, el de alrededor; 0, el de la región; negativo, menos).
 */
export function lungFillAt(f: LungFill, u: number, z: number): [number, number, number, number] {
  const [k, fx, fy] = lungCell(u, z);
  const mix = (c: number) => bilinear(f.data, (LUNG_FILL_TABLE + k) * 4 + c, 4, fx, fy);
  return [mix(0), mix(1), mix(2), mix(3)];
}

/**
 * Altura en espiración del punto del pulmón que está en m, a `inside` mm bajo la pared: la pleura visceral ha bajado `slideMm`
 * bajo la parietal (`lungGlideMm`), y más hondo ese deslizamiento ya lo lleva el campo respiratorio, que vale 0 en la pared y
 * entero a 25 mm de ella. Con ella la lesión va anclada al pulmón.
 */
export const lungMapZ = (m: Vec3, slideMm: number, inside: number): number => m[2] + slideMm * (1 - smoothstep(0, 25, inside));

/** Cuánto se mueve la pleura visceral bajo la parietal en m: 1 suelta, 0 pegada (gemelo GLSL `lungLoose`). */
export function lungLoose(f: LungFill, m: Vec3, t: Torso, slide = 0): number {
  const o = (ADHESION_HEADER + (m[0] < 0 ? 0 : 1)) * 4;
  const [u, z, ku, kz] = f.data.subarray(o, o + 4);
  if (ku <= 0) return 1;
  const e = Math.hypot((wallArc(m, t) - u) * ku, (m[2] - z) * kz);
  const loose = smoothstep(P.adhesionInner.value, P.adhesionOuter.value, e);
  // La pendiente máxima de smoothstep es 1,5. Con este recorrido la pendiente queda acotada también en la rampa.
  const reach = (loose * (P.adhesionOuter.value - P.adhesionInner.value)) / 1.5 + Math.max(0, e - P.adhesionOuter.value);
  return slide > 0 ? Math.min(loose, (P.adhesionStrain.value * reach) / (kz * slide)) : loose;
}

/** Excursión respiratoria limitada por la rigidez regional o por una adherencia, la más restrictiva de las dos.
 * Solo la adherencia impide también el pulso transmitido. Gemelo GLSL `lungGlideMm`. */
export function lungGlideMm(f: LungFill, lb: Pick<LungBorder, 'table' | 'slidePower'>, m: Vec3, t: Torso, caudalMm: number): number {
  const slide = lungSlideMm(lb, m, t, caudalMm);
  const loose = lungLoose(f, m, t, slide);
  if (f.maxRough <= 0) return slide * loose;
  const [k, fx, fy] = lungCell(wallArc(m, t), m[2], true);
  const loss = bilinear(f.data, (GLIDE_TABLE + k) * 4, 1, fx, fy, 2);
  return slide * Math.min(loose, 1 - loss);
}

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

/** (hondura de la bolsa subpulmonar, largo de la lengua), en mm, del lado de m (decisión 102; gemelo GLSL `pleuralPocket`). */
export function pleuralPocket(f: LungFill, m: Vec3): [number, number] {
  const o = (POCKET_HEADER + (m[0] < 0 ? 0 : 1)) * 4;
  return [f.data[o + 2], f.data[o + 3]];
}

/**
 * Espesor del líquido entre la cúpula y la base del pulmón (mm) en m: la capa (`fluid`, la de `pleuralFluidMm`) y la bolsa subpulmonar,
 * que no respira (gemelo GLSL `subpulmonicFluidMm`).
 */
export function subpulmonicFluidMm(f: LungFill, m: Vec3, fluid: number): number {
  const pocket = pleuralPocket(f, m)[0];
  if (pocket <= 0) return fluid;
  const o = m[0] < 0 ? 0 : 4;
  const T = f.data;
  return fluid + pocket * smoothstep(POCKET_RAMP_MM[0], POCKET_RAMP_MM[1], T[o] - T[o + 1] * m[1] - T[o + 2] * m[2]);
}

/** La lengua de un lado en un instante: su largo (mm), el descenso del diafragma (mm) y la fase del latido (0–1). */
export interface LungTongue {
  length: number;
  caudalMm: number;
  beat: number;
}

/**
 * Cuánto se aparta de su sitio, lejos de la pared (mm), la lengua a la fracción s de su largo (0 donde nace, 1 en la punta): se dobla con
 * la inspiración y cada latido hace correr una onda por ella (gemelo GLSL `tongueSwayMm`).
 */
export function tongueSwayMm(s: number, caudalMm: number, beat: number): number {
  const breath = Math.min(Math.max(caudalMm, 0) / TONGUE_QUIET_MM, TONGUE_DEEP);
  return (
    s * s * P.tongueBreathMm.value * breath + s * Math.sqrt(s) * P.tonguePulseMm.value * Math.sin(2 * Math.PI * (beat - TONGUE_WAVE * s))
  );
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

/** 0 aireado, 1 sin aire, 2 líquido; la cota de la distancia a la frontera, la distancia a la cara que dibuja y si esa cara mira a la pared. */
export interface LungFillHit {
  kind: 0 | 1 | 2;
  bd: number;
  face: number;
  wall: boolean;
}

/**
 * Qué hay en un punto donde la anatomía sana pone pulmón, a `inside` mm bajo la pared y `overDome` mm sobre el diafragma (gemelo
 * GLSL `lungFillQuery`): el líquido, en los `fluid` mm junto a la pared o al diafragma; detrás de él, el pulmón sin aire, con el
 * espesor de la tabla contado desde la pleura visceral de la pared. Un derrame que comprime (`compressionFromMm`) lo hace también
 * desde la base: la cara diafragmática pierde el aire con el mismo espesor, y la lengua queda entera. La transición es gradual con
 * el espesor del líquido, para que la cota de la distancia siga valiendo.
 */
export function lungFillQuery(
  f: LungFill,
  u: number,
  mapZ: number,
  inside: number,
  overDome: number,
  fluid: number,
  dome = fluid,
  tongue?: LungTongue,
): LungFillHit {
  const near = Math.min(inside, overDome);
  // lo que falta para salir del líquido por la cara de la pared y por la de la base
  const a = inside - fluid;
  const b = overDome - dome;
  if (a < 0 || b < 0) {
    let bd = Math.min(near, Math.max(-a, -b) / LUNG_FLUID_LIP);
    // decisión 102: bajo la base, pegada a la cara de la pared, cuelga la lengua
    const grown =
      tongue && tongue.length > 0
        ? smoothstep(TONGUE_POCKET_MM[0], TONGUE_POCKET_MM[1], dome - fluid) * smoothstep(TONGUE_WALL_MM[0], TONGUE_WALL_MM[1], fluid)
        : 0;
    if (tongue && grown > 0) {
      // con poca bolsa es más corta, no más fina
      const L = grown * Math.min(tongue.length, TONGUE_REACH * dome);
      const part = L / tongue.length;
      const s = clamp(-b / L, 0, 1);
      const lo = Math.max(part * tongueSwayMm(s, tongue.caudalMm, tongue.beat), Math.min(0, 1.5 - fluid));
      const hi = lo + TONGUE_TIP_MM + part * tongueWidthMm(s);
      const out = Math.max(b, -b - L, lo - a, a - hi);
      if (out < 0) return { kind: 1, bd: Math.min(near, -out / LUNG_TONGUE_LIP), face: Math.min(a - lo, hi - a), wall: true };
      bd = Math.min(bd, out / LUNG_TONGUE_LIP);
    }
    return { kind: 2, bd, face: near, wall: inside <= overDome };
  }
  const top = f.maxFluid > 0 ? Math.min(a, b) / LUNG_FLUID_LIP : 1e3;
  if (f.maxAirless <= 0) return { kind: 0, bd: top, face: 1e3, wall: a <= b };
  const h = lungFillAt(f, u, mapZ)[0];
  const ramp = COMPRESSION_RAMP * Math.max(0, P.compressionFromMm.value - fluid);
  // sobre la bolsa (decisión 102) la base pierde el aire en un espesor que crece con su hondura
  const sunk = smoothstep(POCKET_SQUEEZE_MM[0], POCKET_SQUEEZE_MM[1], fluid);
  const q = Math.min(a, b + ramp - P.pocketSqueeze.value * (dome - fluid) * sunk);
  if (q < h) return { kind: 1, bd: Math.min(near, top, (h - q) / LUNG_FILL_LIP), face: Math.min(a, b + ramp, b), wall: a <= b };
  return { kind: 0, bd: Math.min(top, (q - h) / LUNG_FILL_LIP), face: 1e3, wall: a <= b };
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
const float LF_TONGUE_LIP = ${f4(LUNG_TONGUE_LIP)};
int lungCell(vec2 point, vec2 delta, ivec2 n, int cols, out vec2 f) {
  vec2 p = clamp((point - LF_GRID.xy) / delta, vec2(0.0), vec2(n - 1));
  ivec2 c = min(ivec2(p), n - 2);
  f = p - vec2(c);
  return c.y * cols + c.x;
}
int fineCell(float u, float z, out vec2 f) {
  return lungCell(vec2(u, z), LF_GRID.zz, ivec2(LF_NU, LF_NZ), LF_NU, f);
}
// (espesor sin aire, brillo de la frontera, línea pleural perdida, reparto del gas de la fibrosis)
vec4 lungFillTexel(float u, float z) {
  vec2 f;
  int k = LF_TABLE + fineCell(u, z, f);
  return mix(mix(sceneTexel(k), sceneTexel(k + 1), f.x), mix(sceneTexel(k + LF_NU), sceneTexel(k + LF_NU + 1), f.x), f.y);
}
float inflammationNode(int k) {
  return sceneTexel(${LUNG_FILL_BASE + INFLAMMATION_TABLE} + k / 4)[k % 4];
}
float lungInflammation(float u, float z) {
  vec2 f;
  int k = fineCell(u, z, f);
  return mix(mix(inflammationNode(k), inflammationNode(k + 1), f.x), mix(inflammationNode(k + LF_NU), inflammationNode(k + LF_NU + 1), f.x), f.y);
}
// cuánto se mueve la pleura visceral bajo la parietal en m: nada donde la inflamación las ha pegado
float lungLoose(vec3 m, float slide) {
  vec4 t = sceneTexel(LF_BASE + ${ADHESION_HEADER} + (m.x < 0.0 ? 0 : 1));
  if (t.z <= 0.0) return 1.0;
  float e = length(vec2(wallArc(m) - t.x, m.z - t.y) * t.zw);
  float loose = smoothstep(${f4(P.adhesionInner.value)}, ${f4(P.adhesionOuter.value)}, e);
  float reach = loose * (${f4(P.adhesionOuter.value)} - ${f4(P.adhesionInner.value)}) / 1.5 + max(0.0, e - ${f4(P.adhesionOuter.value)});
  return slide > 0.0 ? min(loose, ${f4(P.adhesionStrain.value)} * reach / (t.w * slide)) : loose;
}
// lo que ha bajado el pulmón bajo la pleura en m, y el punto del pulmón que está en m antes del latido
float lungGlideMm(vec3 m) {
  float slide = lungSlideMm(m);
  float loose = lungLoose(m, slide);
  if (LF_MAX_ROUGH > 0.0) {
    vec2 f;
    int k = lungCell(vec2(wallArc(m), m.z), vec2(${f4(S.DU)}, ${f4(S.DZ)}), ivec2(${S.NU}, ${S.NZ}), ${S.NU - 1}, f);
    vec4 v = sceneTexel(${LUNG_FILL_BASE + GLIDE_TABLE} + k);
    loose = min(loose, 1.0 - mix(mix(v.x, v.y, f.x), mix(v.z, v.w, f.x), f.y));
  }
  return slide * loose;
}
vec3 lungBeat(vec3 m) { return mix(m, lungPulseInverse(m), lungLoose(m, 0.0)); }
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
// decisión 102: (hondura de la bolsa subpulmonar, largo de la lengua) y el líquido entre la cúpula y la base del pulmón
vec2 pleuralPocket(vec3 m) { return sceneTexel(LF_BASE + ${POCKET_HEADER} + (m.x < 0.0 ? 0 : 1)).zw; }
float subpulmonicFluidMm(vec3 m, float fluid) {
  float pocket = pleuralPocket(m).x;
  if (pocket <= 0.0) return fluid;
  vec4 t = sceneTexel(LF_BASE + (m.x < 0.0 ? 0 : 1));
  return fluid + pocket * smoothstep(${f4(POCKET_RAMP_MM[0])}, ${f4(POCKET_RAMP_MM[1])}, t.x - t.y * m.y - t.z * m.z);
}
float tongueSwayMm(float s) {
  float breath = min(max(uResp.x, 0.0) / ${f4(TONGUE_QUIET_MM)}, ${f4(TONGUE_DEEP)});
  return s * s * ${f4(P.tongueBreathMm.value)} * breath + s * sqrt(s) * ${f4(P.tonguePulseMm.value)} * sin(${f4(2 * Math.PI)} * (uClavicleR.z - ${f4(TONGUE_WAVE)} * s));
}
float tongueWidthMm(float s) {
  float flare = max(0.0, 1.0 - s / ${f4(TONGUE_FLARE[1])});
  return ${f4(P.tongueRootMm.value - TONGUE_TIP_MM)} * (1.0 - s * sqrt(s)) + ${f4(TONGUE_FLARE[0])} * flare * flare;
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
// (0 aireado, 1 sin aire, 2 líquido; cota de la distancia a la frontera; distancia a la cara que dibuja; 1 si esa cara mira a la pared)
vec4 lungFillQuery(vec3 m, float u, float inside, float overDome, float fluid) {
  float near = min(inside, overDome);
  float dome = subpulmonicFluidMm(m, fluid);
  float a = inside - fluid;
  float b = overDome - dome;
  if (a < 0.0 || b < 0.0) {
    float bd = min(near, max(-a, -b) / LF_FLUID_LIP);
    float len = pleuralPocket(m).y;
    float grown = len > 0.0
      ? smoothstep(${f4(TONGUE_POCKET_MM[0])}, ${f4(TONGUE_POCKET_MM[1])}, dome - fluid) * smoothstep(${f4(TONGUE_WALL_MM[0])}, ${f4(TONGUE_WALL_MM[1])}, fluid)
      : 0.0;
    if (grown > 0.0) {
      float L = grown * min(len, ${f4(TONGUE_REACH)} * dome);
      float part = L / len;
      float s = clamp(-b / L, 0.0, 1.0);
      float lo = max(part * tongueSwayMm(s), min(0.0, 1.5 - fluid));
      float hi = lo + ${f4(TONGUE_TIP_MM)} + part * tongueWidthMm(s);
      float o = max(max(b, -b - L), max(lo - a, a - hi));
      if (o < 0.0) return vec4(1.0, min(near, -o / LF_TONGUE_LIP), min(a - lo, hi - a), 1.0);
      bd = min(bd, o / LF_TONGUE_LIP);
    }
    return vec4(2.0, bd, near, inside <= overDome ? 1.0 : 0.0);
  }
  float wall = a <= b ? 1.0 : 0.0;
  float top = LF_MAX_FLUID > 0.0 ? min(a, b) / LF_FLUID_LIP : 1e3;
  if (LF_MAX_AIRLESS <= 0.0) return vec4(0.0, top, 1e3, wall);
  float h = lungFillTexel(u, lungMapZ(m, inside)).x;
  float q = min(a, b + ${f4(COMPRESSION_RAMP)} * max(0.0, LF_COMPRESSED - fluid) - ${f4(P.pocketSqueeze.value)} * (dome - fluid) * smoothstep(${f4(POCKET_SQUEEZE_MM[0])}, ${f4(POCKET_SQUEEZE_MM[1])}, fluid));
  return q < h ? vec4(1.0, min(min(near, top), (h - q) / LF_LIP), min(a, b), wall) : vec4(0.0, min(top, (q - h) / LF_LIP), 1e3, wall);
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
