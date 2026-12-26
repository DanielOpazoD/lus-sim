import { AXIAL_SIGMA_MM } from '../../ultrasound/beamModel';
import { SUB_BANDS, subBandPhase } from '../../ultrasound/frequencyCompound';

/**
 * Gemelo de la pasada C con las subbandas de la recepción (decisión 78): la gaussiana axial de σ = max(0,6; AXIAL_SIGMA_MM/dr)
 * muestras, truncada a ±12 y de energía unidad, demodulada a cada subbanda. `raw`, el campo complejo entrelazado (fila·columnas +
 * columna); devuelve uno por subbanda. Las filas de los bordes repiten la última.
 */
export function axialSubBands(raw: ArrayLike<number>, rows: number, cols: number, dr: number): Float32Array[] {
  const s = Math.max(0.6, AXIAL_SIGMA_MM / dr);
  const R = Math.min(12, Math.ceil(s * 2.5));
  const w = Array.from({ length: 2 * R + 1 }, (_, k) => Math.exp(-0.5 * ((k - R) / s) ** 2));
  const n = Math.hypot(...w);
  return SUB_BANDS.map((q) => {
    const c = w.map((x, k) => (x / n) * Math.cos(subBandPhase(q, (k - R) * dr)));
    const d = w.map((x, k) => (x / n) * Math.sin(subBandPhase(q, (k - R) * dr)));
    const out = new Float32Array(rows * cols * 2);
    for (let v = 0; v < rows; v++)
      for (let u = 0; u < cols; u++) {
        let re = 0;
        let im = 0;
        for (let k = -R; k <= R; k++) {
          const j = (Math.min(rows - 1, Math.max(0, v + k)) * cols + u) * 2;
          re += c[k + R] * raw[j] - d[k + R] * raw[j + 1];
          im += c[k + R] * raw[j + 1] + d[k + R] * raw[j];
        }
        out[(v * cols + u) * 2] = re;
        out[(v * cols + u) * 2 + 1] = im;
      }
    return out;
  });
}
