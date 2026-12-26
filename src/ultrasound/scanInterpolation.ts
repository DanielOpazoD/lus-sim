/**
 * Interpolación entre líneas de la conversión de barrido (decisión 89): cúbica de Catmull-Rom con las cuatro líneas vecinas, sobre el gris ya
 * comprimido. Pasa por el valor de cada línea y su pendiente es continua. En recto y sobre la amplitud, cada haz dibujaba una faceta: a 10 cm las
 * líneas distan 1 mm, y las líneas B enseñaban aristas verticales.
 */

/** Pesos de las líneas i − 1, i, i + 1 e i + 2 a la fracción f ∈ [0, 1) entre i e i + 1. */
export const lineWeights = (f: number): [number, number, number, number] => [
  f * (-0.5 + f * (1 - 0.5 * f)),
  1 + f * f * (1.5 * f - 2.5),
  f * (0.5 + f * (2 - 1.5 * f)),
  f * f * (0.5 * f - 0.5),
];

export const LINE_WEIGHTS_GLSL = /* glsl */ `
vec4 lineWeights(float f) {
  return vec4(f * (-0.5 + f * (1.0 - 0.5 * f)), 1.0 + f * f * (1.5 * f - 2.5), f * (0.5 + f * (2.0 - 1.5 * f)), f * f * (0.5 * f - 0.5));
}
`;
