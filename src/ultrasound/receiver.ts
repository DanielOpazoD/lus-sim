/**
 * Recepción de la pasada B: ruido del receptor y transitorio del transductor en el campo cercano. Una
 * sola fuente para el renderer (el uniform `uNoise`) y para el GLSL (`RECEIVER_GLSL`, interpolado).
 *
 * El transitorio es un moteado anclado a la sonda (línea, r), no al tejido, de amplitud
 * TRANSIENT_AMPLITUDE·e^(−r/TRANSIENT_DECAY_MM)·acoplamiento [EXTRAPOLACIÓN PROPIA]. Cae por debajo del
 * ruido del receptor hacia los 28 mm, pero la pasada B lo calculaba en toda la profundidad (un campo de
 * dispersores más por muestra). Ahora se omite desde TRANSIENT_SKIP_MM, donde su escala es menos de la
 * décima parte de la del ruido (−22 dB) en el punto en que ambos se suman, antes de la PSF: ahí lo que se
 * deja de sumar es ≤ ruido/12. Las pasadas C y D (núcleos de energía unidad) no cambian la potencia del ruido,
 * que es blanco, pero sí dan ganancia coherente al transitorio, correlacionado en profundidad: en la
 * imagen lo omitido llega a ≈ ruido/9 (−19 dB) con 60 mm de profundidad seleccionada (la mínima, el peor
 * caso), ruido/10 con 90 mm y ruido/18 con 240 mm. El suelo de ruido sube así ≤ 0,1 dB a partir del corte,
 * y el ruido, nuevo en cada cuadro, lo tapa (`receiver.test.ts`).
 */

import { defineParameters } from '../core/evidence';

export const RECEIVER = defineParameters('ultrasound.receiver', {
  noise: {
    value: 3.2e-4,
    unit: 'fracción',
    range: [2.5e-4, 8e-4],
    evidence: 'extrapolacion',
    sources: [],
    note:
      'Escala del gaussiano complejo por componente sobre el eco hepático sin atenuar: ≈ −70 dB. Era 2,5e-4 (−72 dB), que con el ' +
      'preajuste de la decisión del codo quedaba bajo el negro a toda profundidad; con 3,2e-4 el último cuarto a 160 mm tiene un grano ' +
      'fino, nuevo en cada cuadro, con gris medio 1 de 255, y a 80 y 120 mm el fondo no cambia. Con 4e-4 ese gris medio es 2 y con 8e-4 el ' +
      'fondo se aclara: ante la duda, menos. Calibrar con el fondo de clips sin tejido',
  },
});
/** Ruido del receptor (`RECEIVER.noise`). */
export const RECEIVER_NOISE = RECEIVER.params.noise.value;
/** Amplitud del transitorio en la cara del transductor (misma escala que el ruido). */
export const TRANSIENT_AMPLITUDE = 0.35;
/** Decaimiento del transitorio con la profundidad (mm). */
export const TRANSIENT_DECAY_MM = 4;
/**
 * Fracción del ruido del receptor bajo la que el transitorio se omite (−22 dB al sumarse, antes de la PSF). Era 0,1 con el ruido de
 * 2,5e-4: con el de ahora se deja el corte donde estaba, 38,2 mm, y lo omitido es aún menor frente al ruido.
 */
export const TRANSIENT_SKIP_NOISE_FRACTION = 0.078;
/**
 * Profundidad desde la que la pasada B omite el transitorio: donde su escala vale
 * TRANSIENT_SKIP_NOISE_FRACTION × el ruido del receptor al sumarse (antes de la PSF),
 * D·ln(A / (f·ruido)) = 38,2 mm.
 */
export const TRANSIENT_SKIP_MM = TRANSIENT_DECAY_MM * Math.log(TRANSIENT_AMPLITUDE / (TRANSIENT_SKIP_NOISE_FRACTION * RECEIVER_NOISE));

/** Escala del transitorio a la profundidad `rMm` sin el acoplamiento (≤ 1), la que multiplica al campo. */
export function transientScale(rMm: number): number {
  return TRANSIENT_AMPLITUDE * Math.exp(-rMm / TRANSIENT_DECAY_MM);
}

/**
 * Literal GLSL de un número de TS: los enteros con punto decimal (GLSL ES 3.0 no convierte int en
 * float) y el resto con todos sus dígitos, para que el float32 del shader sea el de TS.
 */
export const glslFloat = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/**
 * Constantes del transitorio para la pasada B (`FRAG_RAWFIELD`) y su ganancia: 1 en fundamental; en armónica,
 * el rechazo de su banda (`transientGain` de `harmonic.ts`, decisión 77). El corte TRANSIENT_SKIP_MM es el
 * del fundamental: con la ganancia < 1 lo omitido es aún menor.
 */
export const RECEIVER_GLSL = /* glsl */ `
const float TRANSIENT_AMPLITUDE = ${glslFloat(TRANSIENT_AMPLITUDE)};
const float TRANSIENT_DECAY_MM = ${glslFloat(TRANSIENT_DECAY_MM)};
const float TRANSIENT_SKIP_MM = ${glslFloat(TRANSIENT_SKIP_MM)};
uniform float uTransientGain;
`;
