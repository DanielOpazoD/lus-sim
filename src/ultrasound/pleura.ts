import { INTERFACES, Interface, interfaceReflectivity } from '../anatomy/interfaces';
import { cross, normalize, smoothstep, type Vec3 } from '../core/vec3';
import { CONVEX_BEAM } from './beamModel';
import { IFACE_REACH_MM, IFACE_SHIFT_MM, IFACE_SIGMA_H_MM, interfaceEchoField, roughnessCoherence } from './interfaceEcho';
import { NORMAL_CALIBRATION } from './normalCalibration';
import { PLEURA_TEXTURE } from './pleuraTexture';
import { glslFloat } from './receiver';
import { scattererField, valueNoise } from './speckleField';
import { SUBPLEURAL_GLSL } from '../anatomy/organs/subpleural';
import { B_LINES_GLSL } from './bLines';
import { LUNG_SURFACE_GLSL, pleuralLobe, seriesIncidence, surfaceDelta } from './lungSurface';

/**
 * Pleura parietal y cortina pulmonar (decisión 61): lo que la pasada B dibuja bajo la pared cuando el haz
 * cruza el pulmón de la cortina. Antes la cortina era el espejo del diafragma (decisión 57): tras ella solo
 * quedaban tres gaussianas finas a múltiplos de la profundidad del gas y el resto era negro. En las
 * imágenes reales (Lee 2017, J Med Ultrasound 25:101, figs. 1B y 5; PMC10132878 fig. 2A) la pleura es la
 * línea más brillante, debajo hay una neblina gris con bandas horizontales y líneas A que se apagan con la
 * profundidad, el pulmón desliza con la respiración y el borde de la cortina es blando y oblicuo (~1 cm).
 *
 * Modelo, a lo largo del camino de la muestra (la línea de la mirada 0 o el camino dirigido, decisión 58),
 * con t la transmisión de amplitud de una vía, T = t² la de ida y vuelta (A, sin el acoplamiento), D la
 * distancia al cruce exacto de la pleura (A0) y E(d) = f(d)·T(d) el eco directo de la pared a la distancia
 * d (f, el campo de la pasada B: moteado anclado, grumos y ecos de interfaz de la pared):
 *
 *  - línea pleural: eco especular de la cara `Interface.PleuraWall` (Fresnel músculo/gas, lóbulo de
 *    Kirchhoff, rugosidad de Ament, perfil de integral unidad centrado en el cruce, `pleuraSeriesEcho`) por T(D), con
 *    los lóbulos axiales débiles del eco directo (`pleuraPulseEcho`, decisión 105);
 *  - cada reflexión especular en la pleura dentro de la serie vale R_p·χ, su reflexión COHERENTE: el
 *    Fresnel por la misma coherencia de Ament que da el nivel de la línea pleural, χ = exp(−2(k0·σz·cosθ)²)
 *    (la parte difusa de la superficie rugosa se va en otras direcciones). Con R_p ≈ 1 a secas, como el
 *    plan, la copia espejo de la pared salía tan brillante como el hígado (gemelo: neblina 0,99 × el hígado);
 *  - copia espejo (sonda → pleura → sube hasta d → dispersa → pleura → sonda), a la distancia aparente
 *    2D − d: E(d)·(R_p·χ)²·(T(D)/T(d))²;
 *  - copia directa (sonda → pleura → cara de la sonda → baja hasta d → dispersa), a D + d: E(d)·G, con
 *    G = R_p·χ·R_t·T(D) la ganancia de una ida y vuelta pleura–sonda; el camino recíproco (sonda → d →
 *    dispersa → cara → pleura → sonda) tiene el mismo retardo y la misma fase y se suma coherente: ×2;
 *  - cada ida y vuelta más multiplica por G y desplaza D, y los caminos del mismo retardo se suman: el orden n
 *    de la copia espejo tiene n + 1 y el de la directa n + 2; espejo y directa se alternan y se solapan en
 *    cada intervalo [nD, (n+1)D], así que cada muestra necesita a lo sumo dos muestras de la pared, en
 *    las distancias d_M = (n+2)D − s y d_F = s − (n+1)D con n = ⌊s/D⌋ − 1;
 *  - líneas A: las réplicas del eco pleural (la copia directa con d = D): orden k centrado en kD, G^(k−1) por la
 *    línea pleural. La copia espejo NO lleva el eco pleural (en d = D su camino es el del eco directo, y
 *    en cualquier orden coincide con una réplica de la directa): sin doble cuenta;
 *  - deslizamiento: un componente incoherente anclado a las coordenadas materiales del pulmón, que baja
 *    con la respiración (el descenso de la propia cortina), con grano alargado a lo largo de la pleura;
 *  - borde blando: la fracción del haz que da en el aire en el cruce de la pleura es
 *    f = Φ(dz/σ), σ² = (σe·|e_z|)² + (σl·|l_z|)² + σ_taper², con dz la distancia al borde caudal de la
 *    cortina, σe y σl las anchuras de dos vías del haz en elevación y lateral a la profundidad de la
 *    pleura y e, l sus direcciones; bajo la pleura la muestra es f·(pulmón) + (1 − f)·(el tejido de
 *    detrás, con la transmisión que ignora la lámina de pulmón: A1 clasifica lo de detrás, `curtainSegment`).
 *
 * Gemelos: estas funciones (TS, pruebas y banco) y `PLEURA_GLSL` (pasada B, los dos programas), misma
 * fórmula; la geometría del camino dirigido en `steeredSample` (`steering.ts`).
 */

/** Reflexión de la pleura R_p: |Fresnel| músculo/gas de la tabla de caras (≈ 0,9995). */
export const PLEURA_RP = interfaceReflectivity(Interface.PleuraWall);
/**
 * Reflexión efectiva de amplitud de la cara de la sonda y la piel, R_t: fija la ganancia de cada ida
 * y vuelta de la reverberación (líneas A y copias directas de la pared). Estimación; valor,
 * rango y fundamento en `normalCalibration.ts`, compartidos por este gemelo y el GLSL.
 */
export const PLEURA_RT = NORMAL_CALIBRATION.params.pleuraRt.value;
export const PLEURA_RT_RANGE = NORMAL_CALIBRATION.params.pleuraRt.range!;
/**
 * Estrechamiento del borde del pulmón en el receso, σ_taper (mm) [ESTIMADO por la imagen, 2–4]. El borde es una cuña de pulmón
 * que se afila en milímetros, y basta una lámina de aire de décimas para que no pase nada (60 dB/cm y el espejo): en la
 * ecografía la línea pleural termina de golpe y su borde hace sombra sobre el hígado o el bazo (Lee 2016, doi
 * 10.1186/s40560-016-0180-1, fig. 5; Lee 2017, PMC6029316, fig. 1). Con los 4 mm de antes (rango 3–5, también una estimación) el
 * hígado se veía igual de claro con hasta 4,5 mm de pulmón encima. Por debajo de 2 el borde de las vistas con cortina baja de los
 * 5 mm (10–90 %) que da el propio haz con su anchura (`pleura.test.ts`).
 */
export const CURTAIN_TAPER_MM = 2;
export const CURTAIN_TAPER_RANGE_MM = [2, 4] as const;
/**
 * A0 registra la pleura de una línea si el cruce está a menos de esto del borde por el lado del hígado
 * (mm): con σ ≤ 5,6 mm (hasta σ_taper 5, el haz más ancho de la imagen) la fracción de aire ya es < 10⁻³.
 */
export const CURTAIN_RECORD_MM = 20;
/**
 * El pulmón del receso es la cortina de la pleura registrada (sin espejo ni gas) solo si su primer segmento
 * grueso empieza a ≤ esto (en segmentos) del cruce D (decisión 62, enmienda de la 61). Una línea que pasa junto al
 * borde de la cortina registra su pleura con el volumen parcial del borde y, 50–90 mm más allá, toca el pulmón
 * del receso posterior: ese pulmón es el espejo del diafragma (decisión 57), no la lámina de la pleura, y el
 * hígado de en medio conserva su atenuación.
 */
export const CURTAIN_CONTIGUOUS_SEGMENTS = 1;
/** Fracción de aire por debajo de la cual la línea no tiene cortina (y por encima de 1 − esto, ni tejido detrás). */
export const CURTAIN_MIN_AIR = 1e-3;
/**
 * Deslizamiento: nivel mostrado junto a la pleura respecto al moteado del hígado a esa profundidad (dB) [ESTIMADO −12 a 0].
 * Este campo hace de neblina subpleural, que en la realidad es el espejo de la pared en la pleura (decisión 41): su nivel lo
 * acota la propia pared. Dos reflexiones en el pulmón inflado (0,1–0,2 MRayl) pierden 2,3–4,7 dB, así que la neblina va esos dB
 * por debajo de la pared. Con 0 queda 1,3, 3,3 y 6,7 dB por debajo en las tres vistas de medida (mediana 3,3; GPU real,
 * `truthLevelsDb`); con −8, el valor anterior, 8,7–12,9: bajo la pleura no se veía casi nada. El rango de antes, −12 a −8, era una
 * estimación sin fuente; por encima de 0 la neblina alcanzaría a la pared, que ningún espejo puede.
 */
export const SLIDING_DB = 0;
export const SLIDING_DB_RANGE = [-12, 0] as const;
/**
 * Ganancia coherente (dB) que las pasadas C y D dan al campo del deslizamiento sobre la que dan al moteado del
 * hígado: su grano es más largo que la PSF (3 mm a lo largo de la pleura frente a ~1,4 mm de FWHM lateral),
 * así que se suma casi en fase dentro de los núcleos de energía unidad [MEDIDO con el gemelo B → C → D,
 * `pleuraTwin.test.ts`: 8,9 dB a 1–3 mm bajo la pleura]. El campo va a SLIDING_DB − esto para que la imagen
 * lo muestre a SLIDING_DB. Decisión 95: esa medida es con la profundidad en un eje de la retícula (la pared plana del gemelo); girada
 * (`HAZE_TURN`), el gemelo da 7,5 dB y la neblina queda 1,9 dB bajo SLIDING_DB. El valor no se toca: el tórax real ya leía la retícula
 * en oblicuo casi en todas partes y su imagen es la que está validada.
 */
export const SLIDING_PSF_GAIN_DB = 9;
/** Deslizamiento: caída con la profundidad bajo la pleura (e-fold, mm) [ESTIMADO 10–20]. */
export const SLIDING_EFOLD_MM = 15;
export const SLIDING_EFOLD_RANGE_MM = [10, 20] as const;
/** Grano del deslizamiento a lo largo de la pleura y en profundidad (mm) [ESTIMADO]: 6 veces más largo que hondo. */
export const SLIDING_LAT_MM = 3;
export const SLIDING_AX_MM = 0.5;
/** Semilla del campo del deslizamiento (otra población que el moteado de los tejidos). */
export const SLIDING_SALT = 23.17;
/** Semilla de la rugosidad local de la pleura. */
export const PLEURA_ROUGH_SALT = 57;
/** Deslizamiento (mm) con el que la arena pierde la correlación: `pleuraTexture.ts`. */
export const SLIDING_BOIL_MM = PLEURA_TEXTURE.params.slidingBoilMm.value;
/** Hondura (mm) a la que la arena se decorrela el doble de deprisa que junto a la pleura (decisión 73): `pleuraTexture.ts`. */
export const SLIDING_BOIL_DEPTH_MM = PLEURA_TEXTURE.params.slidingBoilDepthMm.value;
/** Parte de la energía de la neblina que no se mueve con el pulmón: `pleuraTexture.ts` (decisión 89). */
export const HAZE_STILL = PLEURA_TEXTURE.params.hazeStill.value;
/** Semilla de esa parte quieta. */
export const HAZE_STILL_SALT = 71.3;
/** Sal del grano de la línea pleural (decisión 90). */
export const PLEURA_GRAIN_SALT = 91.7;
/** Hondura bajo la pleura hasta la que se calcula la banda subpleural de la fibrosis (mm): más allá vale menos de e^−4. */
export const SCAR_BAND_REACH_MM = 12;
/**
 * Sesgo del grano de la línea (en fracción de `lineGrainDb`): con 1/3, unos dos tercios de la línea conservan todo su brillo y el resto
 * se apaga hasta 2/3 de `lineGrainDb` [ESTIMACIÓN PROPIA].
 */
export const LINE_GRAIN_BIAS = 1 / 3;
/** De dB de amplitud a neperios. */
const DB_TO_NEPER = Math.LN10 / 20;
/**
 * La serie se suma solo mientras su término puede pasar de esto (la escala del eco hepático sin atenuar es 1): −92 dB. Era la
 * décima parte del ruido del receptor; decisión 69: con número propio, porque es una cota de cálculo (qué órdenes se suman) y
 * el ruido, una propiedad del equipo: cambiar uno no debe quitar ni poner réplicas.
 */
export const PLEURA_SERIES_FLOOR = 2.5e-5;
/**
 * Eco de las caras de la pared en sus copias bajo la pleura (decisión 62) sobre el de la pared directa
 * [ESTIMADO 0,25–0,5]: la imagen coherente de una cara especular se degrada en el camino de la reverberación
 * (cuatro pasos más por la pared, con su aberración de fase, y la pleura, que no es plana a la escala del haz),
 * cosa que χ, la rugosidad fina, no recoge; el moteado es incoherente y no la pierde. Con 1 las copias de las
 * fascias quedaban a +8–12 dB sobre la neblina de entre ellas y la imagen bajo la pleura era un peine de arcos
 * brillantes (captura con SwiftShader, intercostal en inspiración); con 0,35 (y las caras de σz 0,075 mm) son
 * las bandas tenues de las referencias (Lee 2017, fig. 5B: +2–4 dB en el gemelo) y el deslizamiento sigue a la
 * vista en todo el rango (la banda de 2–6 mm bajo la pleura correlaciona 0,66 con 0,25 y 0,75 con 0,5 al bajar
 * el pulmón 2 mm; aceptación < 0,8).
 */
export const WALL_COPY_FACE_GAIN = 0.35;
export const WALL_COPY_FACE_GAIN_RANGE = [0.25, 0.5] as const;
/**
 * Cota del campo de la pared en una muestra (moteado de la piel a 3σ, 1,4·3, más el pico de una cara de la
 * pared en su copia: `WALL_COPY_FACE_GAIN_RANGE[1]` por el pico de la más brillante con su variación máxima a 2
 * MHz, ≈ 105; `pleura.test.ts` lo comprueba): decide cuándo se deja de sumar la serie (`PLEURA_SERIES_FLOOR`).
 */
export const PLEURA_WALL_FIELD_BOUND = 57;
/** Pasos del punto fijo que busca la línea cuyo cruce de la pleura corta un camino dirigido. */
export const PLEURA_STEER_ITERATIONS = 3;
/** Profundidad de la pleura (mm) con que empieza ese punto fijo si la línea de la muestra no tiene pleura. */
export const PLEURA_STEER_GUESS_MM = 30;
/** Pulmón de la cortina en la marca de gas de A1 (decisión 61): no es un impacto de gas para A2 ni A. */
export const CURTAIN_GAS_KIND = 3;
/** σ elevacional de una vía de la pasada B en el foco de la lente (mm) y su rango de Rayleigh: `elevSigma`. */
export const ELEV_SIGMA0_MM = 1.6;
export const ELEV_RAYLEIGH_MM = 45;

/**
 * σ elevacional de una vía de la pasada B a la profundidad r (`elevSigma`, mm). En armónica (decisión 77) la
 * emisión va a λ1 = 2λ (cintura y rango de Rayleigh ×2) con la fuente ∝ p1² (÷√2) y la recepción a λ: la σ
 * equivalente de una vía es √2 × la de dos vías de ese par (en fundamental, la de siempre).
 */
export function elevSigmaMm(r: number, elevationFocusMm: number, harmonic = false): number {
  const s = ELEV_SIGMA0_MM * Math.sqrt(1 + ((r - elevationFocusMm) / ELEV_RAYLEIGH_MM) ** 2);
  if (!harmonic) return s;
  const sT = Math.SQRT2 * ELEV_SIGMA0_MM * Math.sqrt(1 + ((r - elevationFocusMm) / (2 * ELEV_RAYLEIGH_MM)) ** 2);
  return (Math.SQRT2 * s * sT) / Math.sqrt(s * s + sT * sT);
}

/** Φ(x) con la erf de Abramowitz y Stegun 7.1.26 (error ≤ 1,5·10⁻⁷): la misma cuenta que la GLSL. */
export function normalCdf(x: number): number {
  const z = Math.abs(x) * Math.SQRT1_2;
  const t = 1 / (1 + 0.3275911 * z);
  const poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  const erf = 1 - poly * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/**
 * σ del borde blando (mm): σ² = (σe·|e_z|)² + (σl·|l_z|)² + σ_taper², con σe y σl las anchuras de DOS
 * vías del haz en elevación y lateral a la profundidad de la pleura y e_z, l_z las componentes
 * craneocaudales de esas direcciones.
 */
export function curtainEdgeSigmaMm(
  sigmaElev2Mm: number,
  sigmaLatMm: number,
  elevZ: number,
  latZ: number,
  taperMm = CURTAIN_TAPER_MM,
): number {
  return Math.sqrt((sigmaElev2Mm * elevZ) ** 2 + (sigmaLatMm * latZ) ** 2 + taperMm * taperMm);
}

/** Fracción del haz que da en el pulmón: Φ(dz/σ); dz, distancia al borde caudal (positiva hacia el pulmón). */
export function curtainAirFraction(dzMm: number, sigmaMm: number): number {
  return normalCdf(dzMm / sigmaMm);
}

/**
 * Fracción de aire de una línea (gemelo de `curtainAirFraction` de la GLSL): el haz de dos vías a la
 * profundidad D de la pleura, con la dirección `dir` de la línea, el eje de elevación del marco y la PSF
 * lateral de dos vías del equipo (`lateralSigmaMm` de `beamModel.ts` con su foco).
 */
export function curtainAirFractionAt(
  dz: number,
  D: number,
  dir: Vec3,
  elevation: Vec3,
  elevationFocusMm: number,
  lateralSigma: (r: number) => number,
  harmonic = false,
): { fAir: number; sigmaMm: number } {
  const lat = normalize(cross(elevation, dir));
  const sigmaMm = curtainEdgeSigmaMm(elevSigmaMm(D, elevationFocusMm, harmonic) * Math.SQRT1_2, lateralSigma(D), elevation[2], lat[2]);
  return { fAir: curtainAirFraction(dz, sigmaMm), sigmaMm };
}

/**
 * Peso de las miradas dirigidas en K bajo la cortina (decisión 61): cada mirada reverbera bajo la pleura a
 * múltiplos de su propio camino, y la media de tres dejaba cada línea A partida en tres arcos (los equipos no
 * componen en pulmón). Bajo la pleura de la mirada 0 (r > D, fAir ≥ CURTAIN_MIN_AIR) la dirigida pesa 1 − fAir
 * (0 en la cortina entera, sin costura en el borde blando); fuera, 1. Gemelo de `curtainSteerWeight` (GLSL).
 */
export function curtainSteerWeight(r: number, D: number, fAir: number): number {
  return D > 0 && fAir >= CURTAIN_MIN_AIR && r > D ? 1 - fAir : 1;
}

/** Anchura 10–90 % (mm) de un borde gaussiano de σ: 2·1,2816·σ. */
export function edgeWidth1090Mm(sigmaMm: number): number {
  return 2 * 1.2815516 * sigmaMm;
}

/**
 * Centro de la fila de la pasada A más honda que no toca el pulmón (mm): la fila k lleva la pérdida de su
 * segmento, clasificado en su centro, así que la transmisión hasta la pleura, sin la del gas, es la de la
 * fila k_D = ⌈D/paso − ½⌉ − 1. Interpolar entre filas mezclaba hasta 6,75 dB de gas (un segmento) según
 * dónde cayera la pleura en su fila.
 */
export function pleuraCapMm(D: number, step: number): number {
  return (Math.max(Math.ceil(D / step - 0.5) - 1, 0) + 0.5) * step;
}

/**
 * χ de la pleura parietal con la incidencia de la línea (Ament, la de su cara en la tabla): la parte coherente
 * de su reflexión especular, la que forma las imágenes de la serie (`pleuraCoherence`).
 */
export function pleuraCoherence(cosI: number, k0: number): number {
  return roughnessCoherence(cosI, INTERFACES[Interface.PleuraWall].roughnessMm, k0);
}

/**
 * G = R_p·χ·R_t·T(D): ganancia de una ida y vuelta pleura–cara de la sonda con la reflexión coherente de la
 * pleura (T sin el acoplamiento).
 */
export function pleuraRoundTrip(tD: number, chi: number, rt = PLEURA_RT): number {
  return PLEURA_RP * chi * rt * tD;
}

/**
 * Distancias de la pared que muestrea la serie a la distancia s del camino (s > D): el orden n = ⌊s/D⌋ − 1
 * de las idas y vueltas, la copia espejo d_M = (n+2)D − s y la directa d_F = s − (n+1)D, las dos en [0, D].
 */
export function pleuraSeriesDepths(s: number, D: number): { n: number; mirror: number; forward: number } {
  const n = Math.max(Math.floor(s / D) - 1, 0);
  return { n, mirror: (n + 2) * D - s, forward: s - (n + 1) * D };
}

/** Orden de la réplica del eco pleural más cercana a s: k = max(1, redondeo(s/D)); 1 es la línea pleural. */
export function aLineOrder(s: number, D: number): number {
  return Math.max(1, Math.floor(s / D + 0.5));
}

/** Gⁿ con G⁰ = 1 aunque G sea 0 (en GLSL pow(0, 0) no está definido): `seriesPow`. */
export function seriesPow(G: number, n: number): number {
  return n < 0.5 ? 1 : Math.max(G, 1e-30) ** n;
}

/**
 * Ganancia de la copia espejo de orden n sobre el campo de la pared f(d): (n + 1)·(R_p·χ)²·T(D)²/T(d)·Gⁿ
 * (= E(d)·(R_p·χ)²·(T(D)/T(d))²·Gⁿ / f por cada camino). Las n idas y vueltas pleura–sonda más pueden ir antes o
 * después de la dispersión: n + 1 caminos del mismo retardo y la misma fase, que se suman coherentes.
 */
export function mirrorGain(tD: number, td: number, chi: number, G: number, n: number): number {
  const rp = PLEURA_RP * chi;
  return (n + 1) * ((rp * rp * tD * tD) / Math.max(td, 1e-6)) * seriesPow(G, n);
}

/**
 * Ganancia de la copia directa de orden n sobre f(d): (n + 2)·T(d)·G^(n+1) (= E(d)·G^(n+1) / f por camino). La
 * dispersión puede ir en cualquiera de las n + 2 posiciones de la secuencia de rebotes (con n = 0: sonda → pleura
 * → cara → d y sonda → d → cara → pleura), caminos del mismo retardo y la misma fase.
 */
export function forwardGain(td: number, G: number, n: number): number {
  return (n + 2) * td * G * seriesPow(G, n);
}

/** Ganancia de la réplica k del eco pleural (k = 1: la línea pleural). */
export function aLineGain(G: number, k: number): number {
  return seriesPow(G, k - 1);
}

/**
 * Perfil de la línea pleural y de sus réplicas a δ = k·D − s de la réplica k (lus-sim, decisión 15): el eco de la cara
 * `PleuraWall` con la incidencia de la línea, CENTRADO en su cruce. La cara es de un lado (la pared es su dueña,
 * decisión 61 de VExUS) y `interfaceEchoField` desplaza su perfil `IFACE_SHIFT_MM` (2,5σh) dentro de la pared, lo que
 * sirve a quien solo ve un lado de la cara; la rama del pulmón de la pasada B, que dibuja la línea pleural y sus
 * réplicas, ve los dos (evalúa la réplica a ambos lados de k·D), así que no lo necesita: sin él la serie cae a k·D
 * exactos (meta F-T01). Con el desplazamiento toda la serie se dibujaba 0,35 mm por encima de su cruce y la línea A de
 * orden k quedaba a 0,35·(k − 1) mm de k veces la línea pleural mostrada (decisión 12). Gemelo de `pleuraSeriesEcho`
 * (GLSL).
 */
export function pleuraSeriesEcho(cosI: number, delta: number, k0: number): number {
  const shift = INTERFACES[Interface.PleuraWall].twoSided ? 0 : IFACE_SHIFT_MM;
  return interfaceEchoField(Interface.PleuraWall, cosI, 1, delta + shift, k0);
}

/** Componente del retorno especular sobre el eje opuesto al haz de cada mirada (190). */
export function pleuraReturnProjection(cosI: number): number {
  return Math.min(1, Math.max(0, 2 * cosI * cosI - 1));
}

const WING_AMPLITUDE = 10 ** (PLEURA_TEXTURE.params.pulseWingDb.value / 20);
const WING_LIMIT_MM = CONVEX_BEAM.lambdaMm + IFACE_SIGMA_H_MM;
/** Alcance de la cara con sus lóbulos. Las trampas sustraen su parte de todo el eco, también por encima de D. */
export const PLEURA_REACH_MM = WING_LIMIT_MM + IFACE_REACH_MM;

/**
 * Decisión 105, physics.md §2.2. Aproximación de la respuesta de banda limitada centrada en el máximo, antes de C.
 * Dos ciclos de ida y vuelta equivalen a λ en la imagen. El retardo efectivo crece con la dispersión de los caminos
 * en la pared, hasta una σ de la cara adicional para que los lóbulos sigan sin resolverse. Se conservan solo donde
 * emergen del fondo, en el eco directo de la pleura parietal. Las réplicas conservan el núcleo y su ley de pérdidas.
 */
export function pleuraPulseEcho(cosI: number, delta: number, k0: number, D: number, k: number, kind: number): number {
  const core = pleuraSeriesEcho(seriesIncidence(cosI, k, kind), surfaceDelta(delta, kind), k0);
  // La primera recepción ya incorpora el lóbulo de la cara. Para cada retorno adicional
  // se proyecta el rayo reflejado sobre el eje de regreso del haz de cada mirada (2θ).
  // Bajo líquido o en una frontera irregular, seriesIncidence ya trata la oblicuidad.
  if (k > 1 && kind >= 2.5) return core * pleuraReturnProjection(cosI) ** (k - 1);
  if (k !== 1 || kind < 2.5 || Math.abs(delta) > PLEURA_REACH_MM) return core;
  const d = Math.min(WING_LIMIT_MM, Math.hypot(CONVEX_BEAM.lambdaMm, D * PLEURA_TEXTURE.params.pulsePathSpread.value));
  return core + WING_AMPLITUDE * (pleuraSeriesEcho(cosI, delta - d, k0) + pleuraSeriesEcho(cosI, delta + d, k0));
}

/**
 * Un término de lo que la pasada B suma bajo la pleura a la distancia s del camino, sobre el campo de la
 * pared f en `depth` (espejo y directa) o sobre el perfil de la pleura en δ = `depth` (líneas A): la
 * amplitud es `gain`·f(depth) o `gain`·eco pleural(δ), sin el acoplamiento ni la fracción de aire.
 */
export interface PleuraTerm {
  family: 'pleura' | 'mirror' | 'forward';
  order: number;
  depth: number;
  gain: number;
}

/**
 * Los términos del pulmón a la distancia s del camino (gemelo de la rama de la cortina de la pasada B): la
 * réplica del eco pleural más cercana (siempre; k = 1 es la línea pleural, que esta rama dibuja también por encima
 * de D: `pleuraPulseEcho`, centrado en el cruce) y, bajo la pleura, las dos copias de la pared con su orden, salvo si
 * la serie ya cae bajo la décima del ruido (`fieldBound`: cota de |f|·acoplamiento). `chi`: la coherencia de la pleura con la
 * incidencia de la línea (`pleuraCoherence`); `tAt(d)`: T(d) sin acoplamiento, con la fila de la pleura por
 * tope (`pleuraCapMm`).
 */
export function pleuraTerms(
  s: number,
  D: number,
  tD: number,
  chiPleura: number,
  tAt: (d: number) => number,
  fieldBound = PLEURA_WALL_FIELD_BOUND,
  rho = 1,
): PleuraTerm[] {
  // lus-sim (decisión 51): cada reflexión en la pleura de la línea pierde la fracción del haz que entra en sus trampas (ρ,
  // `bLines.ts`): la línea pleural ×ρ, cada ida y vuelta ×ρ y la copia espejo ×ρ² (la GLSL multiplica χ por ρ)
  const chi = chiPleura * rho;
  const G = pleuraRoundTrip(tD, chi);
  const k = aLineOrder(s, D);
  const out: PleuraTerm[] = [{ family: 'pleura', order: k, depth: k * D - s, gain: aLineGain(G, k) * tD * rho }];
  if (s <= D) return out;
  const { n, mirror, forward } = pleuraSeriesDepths(s, D);
  const gn = seriesPow(G, n);
  if (!(gn * tD * fieldBound > PLEURA_SERIES_FLOOR)) return out;
  out.push({ family: 'mirror', order: n, depth: mirror, gain: mirrorGain(tD, tAt(mirror), chi, G, n) });
  out.push({ family: 'forward', order: n, depth: forward, gain: forwardGain(tAt(forward), G, n) });
  return out;
}

/**
 * Amplitud del campo del deslizamiento a h mm bajo la pleura (respecto al moteado del hígado antes de la PSF,
 * sin transmisión): 10^((SLIDING_DB − SLIDING_PSF_GAIN_DB)/20)·e^(−h/e-fold).
 */
export function slidingAmplitude(h: number): number {
  return 10 ** ((SLIDING_DB - SLIDING_PSF_GAIN_DB) / 20) * Math.exp(-h / SLIDING_EFOLD_MM);
}

/**
 * Coordenada de retícula del deslizamiento: el punto material de la pleura con la z del pulmón (que ha
 * bajado `caudalMm`: el pulmón que estaba en z + descenso en espiración) a escala del grano a lo largo de
 * la pleura, más h mm hacia dentro (−normal de la piel) a escala del grano en profundidad. lus-sim (decisión 19): `caudalMm`
 * es lo que ha bajado el pulmón bajo la pleura en pD, `lungGlideMm` (el descenso del borde de su columna por la fracción de
 * su altura: el deslizamiento por región); la GPU lo calcula igual. Decisión 69: además, el grano sale del plano de la
 * imagen (`elevation`, su eje) a razón de una celda cada `SLIDING_BOIL_MM` de deslizamiento: la arena se traslada con el pulmón y a la vez
 * se decorrela, sin moverse de sitio ni cambiar de tamaño. Decisión 73: más deprisa cuanto más honda (`SLIDING_BOIL_DEPTH_MM`); al mismo
 * paso, toda la columna cruzaba a la vez los nodos de la retícula, donde el campo es más fuerte, y el modo M salía a franjas verticales.
 * Quieto no cambia nada. Sin `elevation`, solo se traslada.
 *
 * Decisión 95: el punto, la normal y el eje de elevación van en el marco desenrollado de la pared (arco a lo largo de la piel,
 * profundidad, z), donde la normal es la misma en todo el tórax: en la GPU, `pU`, `nU` y `eU` de `pleuraAndSliding`. Con la posición
 * y la normal del mundo, que gira al rodear el tórax, el término de la profundidad cancelaba la variación lateral a
 * R·`SLIDING_AX_MM`/`SLIDING_LAT_MM` bajo la pleura (≈ 25 mm) y en los cortes transversales el grano se estiraba en arcos de lado a lado.
 *
 * Decisión 96: `pD` es el punto de `unrolledPleura`, que reparte en el arco y en z la hondura de la cara del aire bajo la pared.
 */
export function slidingLattice(pD: Vec3, outwardNormal: Vec3, caudalMm: number, h: number, elevation: Vec3 = [0, 0, 0]): Vec3 {
  const a = h / SLIDING_AX_MM;
  const b = (caudalMm / SLIDING_BOIL_MM) * (1 + h / SLIDING_BOIL_DEPTH_MM);
  return [
    pD[0] / SLIDING_LAT_MM - outwardNormal[0] * a + elevation[0] * b,
    pD[1] / SLIDING_LAT_MM - outwardNormal[1] * a + elevation[1] * b,
    (pD[2] + caudalMm) / SLIDING_LAT_MM - outwardNormal[2] * a + elevation[2] * b,
  ];
}

/**
 * Decisión 96: cómo entra en el marco desenrollado la hondura de la cara del aire bajo la cara interna de la pared (0 con el pulmón pegado
 * a ella; lo que haya delante, líquido o pulmón sin aire, si no): un vector unidad repartido entre el arco y z. Con un derrame, el pulmón
 * tiene caras que se alejan de la pared, y a lo largo de ellas el arco y z no cambian: el grano se estiraba en rayas paralelas a la cara.
 * En el eje de la profundidad no sirve (se compensa con h: las rayas solo se inclinan), y en uno solo de los otros dos se anula en las caras
 * a 45° de un plano de corte habitual.
 */
export const HAZE_INSIDE: readonly [number, number] = [0.8, -0.6];
/** El punto de la pleura en el marco desenrollado (gemelo de `pU` en `pleuraAndSliding`): arco, 0, z, con la hondura repartida. */
export function unrolledPleura(arcMm: number, insideMm: number, z: number): Vec3 {
  return [arcMm + HAZE_INSIDE[0] * insideMm, 0, z + HAZE_INSIDE[1] * insideMm];
}

/**
 * Campo del deslizamiento sin su amplitud (`slidingScatter` de la pasada B): `seed` es el uSeed del cuadro. La GLSL ancla además
 * la retícula al punto del pulmón antes del latido (`lungPulseInverse`, decisión 32): aquí `pD` llega ya invertido (junto al
 * corazón), o es la pleura misma lejos de él, donde el pulso es 0.
 */
/**
 * Decisión 95: giro fijo de la retícula respecto del marco desenrollado (`HAZE_TURN_RAD` en torno a la diagonal del cubo). El campo
 * interpola los nodos de una retícula cúbica y es más fuerte en ellos (decisión 73): con la profundidad en un eje de la retícula, la
 * pleura entera (h = 0) caía en un plano de nodos y su línea salía más brillante, con bandas paralelas a ella cada `SLIDING_AX_MM`.
 * Girada, ningún plano de nodos es paralelo a la pleura y el refuerzo se reparte a lo largo de ella. Es un giro: no cambia el tamaño
 * del grano ni lo que lo decorrela.
 */
export const HAZE_TURN_RAD = 0.7;
export const HAZE_TURN: readonly [Vec3, Vec3, Vec3] = ((): [Vec3, Vec3, Vec3] => {
  const c = Math.cos(HAZE_TURN_RAD);
  const s = Math.sin(HAZE_TURN_RAD) / Math.sqrt(3);
  const k = (1 - c) / 3;
  return [
    [c + k, k - s, k + s],
    [k + s, c + k, k - s],
    [k - s, k + s, c + k],
  ];
})();
/** La coordenada de retícula `q` (la de `slidingLattice`) girada con `HAZE_TURN`: donde se lee el campo. */
export function hazeTurn(q: Vec3): Vec3 {
  return [0, 1, 2].map((i) => HAZE_TURN[i][0] * q[0] + HAZE_TURN[i][1] * q[1] + HAZE_TURN[i][2] * q[2]) as Vec3;
}

export function slidingScatter(
  pD: Vec3,
  outwardNormal: Vec3,
  caudalMm: number,
  h: number,
  seed: number,
  salt = 0,
  elevation?: Vec3,
): [number, number] {
  return scattererField(hazeTurn(slidingLattice(pD, outwardNormal, caudalMm, h, elevation)), 1, seed + SLIDING_SALT + salt);
}

/** La arena sola (toda la energía de la neblina en la parte que va con el pulmón) con su amplitud a h mm bajo la pleura, sin transmisión. */
export function slidingField(
  pD: Vec3,
  outwardNormal: Vec3,
  caudalMm: number,
  h: number,
  seed: number,
  salt = 0,
  elevation?: Vec3,
): [number, number] {
  const f = slidingScatter(pD, outwardNormal, caudalMm, h, seed, salt, elevation);
  const a = slidingAmplitude(h);
  return [f[0] * a, f[1] * a];
}

/**
 * La neblina con su amplitud a h mm bajo la pleura (decisión 89, `pleuraAndSliding` de la GPU): el eco de la pared que devuelve la pleura. Una
 * parte de su energía (`HAZE_STILL`) está anclada a la pared y no cambia al deslizarse; el resto es la arena, que va con el pulmón. Sin
 * correlación entre las dos, la suma conserva la energía.
 */
export function hazeField(
  pD: Vec3,
  outwardNormal: Vec3,
  caudalMm: number,
  h: number,
  seed: number,
  salt = 0,
  elevation?: Vec3,
  stillFraction = HAZE_STILL,
): [number, number] {
  const moving = slidingScatter(pD, outwardNormal, caudalMm, h, seed, salt, elevation);
  const still = scattererField(hazeTurn(slidingLattice(pD, outwardNormal, 0, h)), 1, seed + HAZE_STILL_SALT + salt);
  const a = slidingAmplitude(h);
  const s = Math.sqrt(stillFraction) * a;
  const m = Math.sqrt(1 - stillFraction) * a;
  return [still[0] * s + moving[0] * m, still[1] * s + moving[1] * m];
}

/**
 * Rugosidad local de la pleura en el punto material pD (decisión 69): su varianza de altura sobre la de la tabla de caras
 * (0 sería un espejo). Anclada al pulmón, como la arena: baja con él.
 */
export function pleuraRoughness(pD: Vec3, caudalMm: number, seed: number): number {
  const P = PLEURA_TEXTURE.params;
  const L = P.roughnessScaleMm.value;
  const n = valueNoise([pD[0] / L, pD[1] / L, (pD[2] + caudalMm) / L], seed + PLEURA_ROUGH_SALT);
  return Math.max(P.roughnessFloor.value, P.roughnessCentre.value + P.roughnessSwing.value * (2 * n - 1));
}

/**
 * Grano de la línea pleural en el punto material pD (decisión 90): el factor de amplitud de su parte especular, entre
 * 10^(−(1 − `LINE_GRAIN_BIAS`)·`lineGrainDb`/20) y 1. Solo apaga: ningún tramo brilla más que la pleura de la decisión 69. Anclado al pulmón,
 * como la rugosidad: baja con él.
 */
export function pleuraLineGrain(pD: Vec3, caudalMm: number, seed: number, rough = 0, order = 1): number {
  const P = PLEURA_TEXTURE.params;
  const L = P.lineGrainMm.value;
  const n = valueNoise([pD[0] / L, pD[1] / L, (pD[2] + caudalMm) / L], seed + PLEURA_GRAIN_SALT);
  let grain = Math.exp(P.lineGrainDb.value * DB_TO_NEPER * (2 * n - 1 + LINE_GRAIN_BIAS));
  if (rough > 0) {
    const s = P.scarGrainMm.value;
    const fragment = valueNoise([pD[0] / s, pD[1] / s, (pD[2] + caudalMm) / s], seed + PLEURA_GRAIN_SALT + 3);
    grain *= Math.exp(rough * P.scarGrainDb.value * DB_TO_NEPER * (2 * fragment - 1));
  }
  // 199. Solo la fracción coherente vuelve a incidir en la misma parcela.
  return Math.min(grain, 1) ** order;
}

const BAND_GAIN = 10 ** (PLEURA_TEXTURE.params.scarBandDb.value / 20);

/**
 * Campo difuso subpleural en unidades de la arena junto a la pleura, antes de la transmisión.
 * En la inflamación los ecos se distribuyen en profundidad bajo el cruce, sin desplazarlo, con la directividad de la cara
 * que los ilumina. A incidencia rasante no deben suplir el pico perdido. La cicatriz
 * tiene la caída exponencial más larga y desigual de la decisión 90. Ambos comparten el anclaje del pulmón.
 */
export function pleuraBandAmplitude(
  pD: Vec3,
  caudalMm: number,
  seed: number,
  h: number,
  rough: number,
  acute: number,
  cosI: number,
): number {
  if (h <= 0 || h >= SCAR_BAND_REACH_MM) return 0;
  const P = PLEURA_TEXTURE.params;
  const a = BAND_GAIN * slidingAmplitude(0) * smoothstep(0, IFACE_SIGMA_H_MM, h);
  if (acute > 0) {
    const end = P.acuteBandMm.value * Math.sqrt(acute);
    return a * pleuralLobe(cosI) * (1 - smoothstep(end - IFACE_SIGMA_H_MM, end, h));
  }
  if (rough <= 0) return 0;
  const L = P.roughnessScaleMm.value;
  const n = valueNoise([pD[0] / L, pD[1] / L, (pD[2] + caudalMm) / L], seed + PLEURA_GRAIN_SALT + 7);
  return a * rough * Math.exp(-h / (P.scarBandMm.value * (0.35 + 1.3 * n)));
}

/**
 * Reparto del eco pleural (y de sus réplicas) entre su parte especular y la difusa con la rugosidad local q: Ament da la
 * coherencia local χ_l = χ^q; la especular, sobre la de la rugosidad de la tabla, es χ_l/χ (< 1/χ, la del espejo), y la difusa se
 * lleva lo que falta de la energía, √(1 − χ_l²), por la fracción que recoge la sonda.
 */
export function pleuraEchoSplit(chi: number, roughness: number): { specular: number; diffuse: number } {
  const local = chi ** roughness;
  return { specular: local / chi, diffuse: PLEURA_TEXTURE.params.diffuseAmplitude.value * Math.sqrt(1 - local * local) };
}

/**
 * Fracción de aire del haz en el cruce de la pleura y peso de las miradas dirigidas bajo la cortina, en GLSL:
 * los comparten B (el borde blando) y K. Usa `elevSigma`, `lateralSigmaMm` (`LATERAL_PSF_GLSL`) y `uElev`, y
 * declara `uHits2`, la salida de la pleura de A0: (D, dz, 0, tipo) por línea.
 */
export const CURTAIN_AIR_GLSL = /* glsl */ `
uniform sampler2D uHits2; // A0 h2 (decisión 61): pleura parietal de cada línea
const float CURTAIN_TAPER_MM = ${glslFloat(CURTAIN_TAPER_MM)};
const float CURTAIN_MIN_AIR = ${glslFloat(CURTAIN_MIN_AIR)};
// Φ(x), erf de Abramowitz y Stegun 7.1.26
float normalCdf(float x) {
  float z = abs(x) * 0.70710678;
  float t = 1.0 / (1.0 + 0.3275911 * z);
  float poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  float e = 1.0 - poly * exp(-z * z);
  return x >= 0.0 ? 0.5 * (1.0 + e) : 0.5 * (1.0 - e);
}
float curtainEdgeSigmaMm(float se2, float sl, float ez, float lz) {
  return sqrt(se2 * se2 * ez * ez + sl * sl * lz * lz + CURTAIN_TAPER_MM * CURTAIN_TAPER_MM);
}
// Fracción del haz de dos vías (elevSigma es de una vía) que da en el pulmón en el cruce de la pleura
float curtainAirFraction(float dz, float dRow, vec3 dir) {
  vec3 lat = normalize(cross(uElev, dir));
  return normalCdf(dz / curtainEdgeSigmaMm(elevSigma(dRow) * 0.70710678, lateralSigmaMm(dRow), uElev.z, lat.z));
}
// Peso de las miradas dirigidas en K: 1 − fAir bajo la pleura de la cortina de la mirada 0, 1 fuera
float curtainSteerWeight(float r, float D, float fAir) { return D > 0.0 && fAir >= CURTAIN_MIN_AIR && r > D ? 1.0 - fAir : 1.0; }
`;

/**
 * La misma física en GLSL, común a los dos programas de la pasada B (va detrás de `fieldFor`: usa
 * `elevSigma`, `lateralSigmaMm`, `fieldForBase`, `anchoredClump`, `interfaceProfileEcho` con `IFACE_SHIFT`,
 * `wallFaceEchoFlat`, `scattererField`, `uSeed`, `uElev` y `uCurtain`). Lleva `CURTAIN_AIR_GLSL` (y con él `uHits2`).
 */
/** `pleuraCapMm` en GLSL: la pasada B (en `PLEURA_GLSL`) y, lus-sim (decisión 20), la A (la transmisión dibujada). */
export const PLEURA_CAP_GLSL = /* glsl */ `
float pleuraCapMm(float D, float step) { return (max(ceil(D / step - 0.5) - 1.0, 0.0) + 0.5) * step; }
`;

export const PLEURA_GLSL = /* glsl */ `${CURTAIN_AIR_GLSL}${SUBPLEURAL_GLSL}${B_LINES_GLSL}${LUNG_SURFACE_GLSL}
const float PLEURA_RP = ${glslFloat(PLEURA_RP)};
uniform vec3 uPleuraRt; // R_t, réplicas activas, proyección activa. Los dos últimos solo cambian en el banco.
uniform vec4 uSeriesParts; // espejo, directa, deslizamiento y línea pleural con sus réplicas: 1 salvo en la descomposición de la neblina
const float SLIDING_AMP = ${glslFloat(slidingAmplitude(0))};
const float SLIDING_EFOLD_MM = ${glslFloat(SLIDING_EFOLD_MM)};
const float SLIDING_LAT_MM = ${glslFloat(SLIDING_LAT_MM)};
// por columnas: la matriz de hazeTurn
const mat3 HAZE_TURN = mat3(${[0, 1, 2].map((c) => HAZE_TURN.map((row) => glslFloat(row[c])).join(', ')).join(', ')});
const float SLIDING_AX_MM = ${glslFloat(SLIDING_AX_MM)};
const float SLIDING_SALT = ${glslFloat(SLIDING_SALT)};
const float SLIDING_BOIL_MM = ${glslFloat(SLIDING_BOIL_MM)};
const float SLIDING_BOIL_DEPTH_MM = ${glslFloat(SLIDING_BOIL_DEPTH_MM)};
const float HAZE_STILL_SALT = ${glslFloat(HAZE_STILL_SALT)};
const float PLEURA_ROUGH_MM = ${glslFloat(PLEURA_TEXTURE.params.roughnessScaleMm.value)};
const float PLEURA_ROUGH_SWING = ${glslFloat(PLEURA_TEXTURE.params.roughnessSwing.value)};
const float PLEURA_ROUGH_CENTRE = ${glslFloat(PLEURA_TEXTURE.params.roughnessCentre.value)};
const float PLEURA_ROUGH_FLOOR = ${glslFloat(PLEURA_TEXTURE.params.roughnessFloor.value)};
const float PLEURA_ROUGH_SALT = ${glslFloat(PLEURA_ROUGH_SALT)};
const float PLEURA_DIFFUSE = ${glslFloat(PLEURA_TEXTURE.params.diffuseAmplitude.value)};
const float PLEURA_SERIES_FLOOR = ${glslFloat(PLEURA_SERIES_FLOOR)};
const vec3 PLEURA_GRAIN = vec3(${glslFloat(PLEURA_TEXTURE.params.lineGrainMm.value)}, ${glslFloat(PLEURA_TEXTURE.params.lineGrainDb.value * DB_TO_NEPER)}, ${glslFloat(PLEURA_GRAIN_SALT)});
const vec4 PLEURA_SCAR = vec4(${glslFloat(PLEURA_TEXTURE.params.scarGrainDb.value * DB_TO_NEPER)}, ${glslFloat(PLEURA_TEXTURE.params.scarGrainMm.value)}, ${glslFloat(BAND_GAIN)}, ${glslFloat(PLEURA_TEXTURE.params.scarBandMm.value)});
const float PLEURA_ACUTE_MM = ${glslFloat(PLEURA_TEXTURE.params.acuteBandMm.value)};
const float LINE_GRAIN_BIAS = ${glslFloat(LINE_GRAIN_BIAS)};
const float PLEURA_SCAR_REACH_MM = ${glslFloat(SCAR_BAND_REACH_MM)};
const float PLEURA_WALL_FIELD_BOUND = ${glslFloat(PLEURA_WALL_FIELD_BOUND)};
const float WALL_COPY_FACE_GAIN = ${glslFloat(WALL_COPY_FACE_GAIN)};
${PLEURA_CAP_GLSL}// χ de Ament de la pleura parietal: la parte coherente de su reflexión especular
float pleuraCoherence(float cosI) { float x = uIface[IF_PLEURA_WALL].y * cosI; return exp(-0.5 * x * x); }
float pleuraRoundTrip(float tD, float chi) { return PLEURA_RP * chi * uPleuraRt.x * tD; }
float seriesPow(float g, float n) { return n < 0.5 ? 1.0 : pow(max(g, 1e-30), n); }
// (n, d espejo, d directa) a la distancia s > D
vec3 pleuraSeriesDepths(float s, float D) {
  float n = max(floor(s / D) - 1.0, 0.0);
  return vec3(n, (n + 2.0) * D - s, s - (n + 1.0) * D);
}
float aLineOrder(float s, float D) { return max(1.0, floor(s / D + 0.5)); }
// Línea pleural y réplicas a δ de k·D, centradas en el cruce (lus-sim, decisión 15): la cara es de un lado e
// interfaceProfileEcho la desplaza IFACE_SHIFT dentro de la pared; esta rama dibuja los dos lados del eco
float pleuraSeriesEcho(float cosI, float delta) {
  return interfaceProfileEcho(IF_PLEURA_WALL, cosI, 1.0, delta + (uIface[IF_PLEURA_WALL].w > 0.5 ? 0.0 : IFACE_SHIFT));
}
const float PLEURA_REACH = ${glslFloat(PLEURA_REACH_MM)};
float pleuraPulseEcho(float cosI, float delta, float D, float k, float kind) {
  float core = pleuraSeriesEcho(seriesIncidence(cosI, k, kind), surfaceDelta(delta, kind));
  if (k > 1.0) {
    if (uPleuraRt.y == 0.0) return 0.0;
    if (kind >= 2.5 && uPleuraRt.z > 0.0) {
      float projection = clamp(2.0 * cosI * cosI - 1.0, 0.0, 1.0);
      return core * pow(projection, k - 1.0);
    }
  }
  if (k != 1.0 || kind < 2.5 || abs(delta) > PLEURA_REACH) return core;
  float d = min(${glslFloat(WING_LIMIT_MM)}, length(vec2(${glslFloat(CONVEX_BEAM.lambdaMm)}, D * ${glslFloat(PLEURA_TEXTURE.params.pulsePathSpread.value)})));
  return core + ${glslFloat(WING_AMPLITUDE)} * (pleuraSeriesEcho(cosI, delta - d) + pleuraSeriesEcho(cosI, delta + d));
}
float slidingAmplitude(float h) { return SLIDING_AMP * exp(-h / SLIDING_EFOLD_MM); }
// Deslizamiento anclado al pulmón (bajado lo que ha bajado el pulmón de su altura y su columna, lungGlideMm: decisiones 19 y 83;
// y, junto al corazón, lo que lo ha deslizado el latido, lungPulseInverse: decisión 32), grano alargado a lo largo de la pleura
// Decisión 69: m, el punto material de la pleura antes del latido. La arena h mm bajo ella, de amplitud aS, y el eco pleural (o su
// réplica) eP, con la rugosidad local de la pleura: Ament reparte su energía entre la parte especular (χ_l/χ) y una difusa con el grano de
// la arena. El grano sale además del plano (uElev) una celda cada SLIDING_BOIL_MM de deslizamiento: hierve al deslizarse, quieto no
// (pleuraRoughness, pleuraEchoSplit, slidingLattice)
// touch: 1 con el pulmón pegado; 0 con el aire de un neumotórax delante, que deja la arena anclada a la pared (lungTouch)
vec2 pleuraAndSliding(vec3 m, float cosI, float eP, float aS, float h, float salt, float touch, float kind, float order) {
  float slide = lungGlideMm(m) * touch;
  vec3 l = m + vec3(0.0, 0.0, slide);
  float n = valueNoise(l / PLEURA_ROUGH_MM, uSeed + PLEURA_ROUGH_SALT);
  float chi = pleuraCoherence(cosI);
  float chiL = pow(chi, max(PLEURA_ROUGH_CENTRE + PLEURA_ROUGH_SWING * (2.0 * n - 1.0), PLEURA_ROUGH_FLOOR));
  // decisión 95: la retícula va en el marco desenrollado de la pared (arco, profundidad, z), el de slidingLattice. Con la posición y la
  // normal del tórax, que gira al rodearlo, la variación lateral se anulaba a R·SLIDING_AX_MM/SLIDING_LAT_MM bajo la pleura (≈ 25 mm) y
  // en los cortes transversales la neblina salía en arcos de lado a lado. El campo se lee con la retícula girada (HAZE_TURN): con la
  // profundidad en un eje suyo, la pleura caía en un plano de nodos, donde el campo es más fuerte
  // decisión 96 (HAZE_INSIDE): w, la hondura de la cara del aire bajo la pared, repartida entre el arco y z
  float w = LF_MAX_FLUID + LF_MAX_AIRLESS > 0.0 ? max(insideWallMm(m), 0.0) : 0.0;
  vec3 pU = vec3(wallArc(m) + ${glslFloat(HAZE_INSIDE[0])} * w, 0.0, m.z + ${glslFloat(HAZE_INSIDE[1])} * w);
  vec3 nU = vec3(0.0, 1.0, 0.0);
  vec3 eU = vec3(dot(uElev, wallTangentXY(m)), 0.0, uElev.z);
  vec3 q = (pU + vec3(0.0, 0.0, slide)) / SLIDING_LAT_MM - nU * (h / SLIDING_AX_MM) + eU * (slide / SLIDING_BOIL_MM * (1.0 + h / SLIDING_BOIL_DEPTH_MM));
  // decisión 89: la neblina es el eco de la pared devuelto por la pleura. La parte quieta (HAZE_STILL de su energía) está anclada a la pared;
  // solo el resto se mueve con el pulmón. La suma conserva la energía. El eco difuso de la propia pleura se mueve entero con él
  vec2 moving = scattererField(HAZE_TURN * q, 1.0, uSeed + SLIDING_SALT + salt);
  vec2 still = aS > 0.0 ? scattererField(HAZE_TURN * (pU / SLIDING_LAT_MM - nU * (h / SLIDING_AX_MM)), 1.0, uSeed + HAZE_STILL_SALT + salt) : vec2(0.0);
  // decisión 90: el brillo de la línea cambia a lo largo de la pleura (anclado al pulmón: centellea al deslizarse) y, donde la fibrosis la
  // ha roto (lungFill, z), se fragmenta más y lleva debajo una banda difusa de espesor desigual: el intersticio subpleural engrosado
  float grain = exp(PLEURA_GRAIN.y * (2.0 * valueNoise(l / PLEURA_GRAIN.x, uSeed + PLEURA_GRAIN.z) - 1.0 + LINE_GRAIN_BIAS));
  float band = 0.0;
  if (LF_MAX_ROUGH > 0.0 && touch > 0.0) {
    float u = wallArc(m);
    float rough = clamp(lungFillTexel(u, l.z).z, 0.0, 1.0);
    if (rough > 0.0)
      grain *= exp(rough * PLEURA_SCAR.x * (2.0 * valueNoise(l / PLEURA_SCAR.y, uSeed + PLEURA_GRAIN.z + 3.0) - 1.0));
    // Decisión 105: la inflamación engrosa el eco de la pleura en contacto, sin interponer una cicatriz
    // ni engrosar la frontera profunda de una consolidación. aS ya incluye transmisión y caída de la arena.
    if (aS > 0.0 && h > 0.0 && h < PLEURA_SCAR_REACH_MM) {
      float acute = kind > 2.5 ? lungInflammation(u, l.z) : 0.0;
      if (acute > 0.0) {
        float endMm = PLEURA_ACUTE_MM * sqrt(acute);
        band = PLEURA_SCAR.z * pleuralLobe(cosI) * aS * exp(h / SLIDING_EFOLD_MM) * (1.0 - smoothstep(endMm - IFACE_SIGMA_H, endMm, h));
      } else if (rough > 0.0)
        band = rough * PLEURA_SCAR.z * aS * exp(h / SLIDING_EFOLD_MM - h / (PLEURA_SCAR.w * (0.35 + 1.3 * valueNoise(l / PLEURA_ROUGH_MM, uSeed + PLEURA_GRAIN.z + 7.0))));
      band *= smoothstep(0.0, IFACE_SIGMA_H, h);
    }
  }
  // 199. La pérdida especular se repite solo en la serie parietal.
  if (order > 1.0 && kind > 2.5) grain = pow(min(grain, 1.0), order);
  // el grano solo apaga: ningún tramo brilla más que la pleura de la decisión 69
  return vec2(eP * chiL / chi * min(grain, 1.0), 0.0) + (still * uEchoSplit.y + moving * uEchoSplit.z) * aS + moving * (eP * PLEURA_DIFFUSE * sqrt(1.0 - chiL * chiL) + band);
}
// La pared que copia la serie (decisión 61) en p, con el camino en dir: el prefijo de la pared de classify (piel,
// costillas y las capas de la decisión 62, sin órganos ni tubos: la muestra está antes de la pleura), moteado
// anclado con la textura de la pared (fieldForBase: sin la del psoas y del cuadrado, decisión 81), grumos del plano
// central y el eco de cara plana de su capa
// (wallFaceEchoFlat por WALL_COPY_FACE_GAIN: las bandas horizontales tenues de la neblina). Si la muestra pasa
// de la cara interna (en una
// mirada dirigida, ≤ 0,3 mm al final de la copia, junto a la réplica de la pleura), es la capa más honda: la
// grasa preperitoneal, sin cara. Barata a propósito: va en el bucle de la serie, y el JIT de SwiftShader se
// dispara con código pesado en un bucle (faceGradient no puede ir aquí). w: la jacobiana de la compresión de la
// sonda en la pleura de la línea (decisión 63): la de la pared de encima, sin calcularla otra vez en el bucle.
vec2 wallField(vec3 p, vec3 dir, float se, Warp w) {
  vec3 m = toMaterial(p);
  Cls c;
  float depth;
  vec3 tn;
  float wallMm;
  float wallU;
  if (!classifyWall(m, c, depth, tn, wallMm, wallU)) {
    // más hondo que la pared solo hay copia si algo aparta el pulmón de ella (organs/lungFill.ts): líquido, anecoico
    if (-depth - wallMm > 1.0) return vec2(0.0);
    c.tissue = T_FAT; c.n = tn;
  }
  vec2 field = fieldForBase(m, se, c.tissue, normalize(p - uCurvC), w);
  float clump = uTissueClump4[c.tissue / 4][c.tissue % 4];
  if (clump > 0.0) field *= anchoredClump(m, se, clump, float(c.tissue) * TISSUE_SALT_STEP);
  return field + vec2(WALL_COPY_FACE_GAIN * wallFaceEchoFlat(c, m, dir, w), 0.0);
}
`;
