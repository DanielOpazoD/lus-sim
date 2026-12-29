import { analyzeClip, type FrameMetrics } from '../measure/fidelity/metrics';
import type { GreyFrame, SectorGeometry } from '../measure/fidelity/sector';

/** Control de muestreo de C3b-A. Se promedian solo bloques completos del gris ya mostrado, sin otra adquisición. */
export function halfFrame(frame: GreyFrame): GreyFrame {
  const { width: w, height: h, data: d } = frame;
  const width = Math.floor(w / 2);
  const height = Math.floor(h / 2);
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = 2 * (y * w + x);
      data[y * width + x] = Math.round((d[i] + d[i + 1] + d[i + w] + d[i + w + 1]) / 4);
    }
  return { width, height, data };
}

/** Recupera la σ del residuo lateral en grises con la identidad de T1, antes de cualquier mediana entre cuadros. */
export function wallComponents(m: FrameMetrics) {
  const { pleuraPeak, wall } = m.levels;
  const columns = m.structures.intercostalColumns;
  const gapGrey = pleuraPeak - wall.grey;
  const censored = m.censored['T1.sigmaOverProminence'] ?? null;
  const ratio = m.T1.sigmaOverProminence;
  const sigma = ratio * gapGrey;
  const usable = !censored && columns > 0 && gapGrey > 0 && ratio >= 0 && Number.isFinite(sigma);
  return {
    columns,
    dPlMm: m.structures.dPl.mm,
    wallGrey: wall.grey,
    pleuraGrey: pleuraPeak,
    gapGrey,
    censored,
    t1: usable ? ratio : null,
    sigmaGrey: usable ? sigma : null,
    axial: { ...m.T1.axial, censored: m.censored['T1.axial.dPl'] ?? null },
    lateral: { ...m.T1.lateral, censored: m.censored['T1.lateral.dPl'] ?? null },
  };
}

/** La detección de la pleura y la ventana de tendencia de ±15 columnas también dependen de la escala (decisión 139). */
export function wallBench(frames: readonly GreyFrame[], geometry: SectorGeometry, mmPerPx: number, metrics: readonly FrameMetrics[]) {
  if (geometry.kind !== 'convex') throw new Error('wallBench: se requiere la convexa de C3b-A');
  if (frames.length !== metrics.length) throw new Error('wallBench: falta la medida nativa de una réplica');
  const halfMmPerPx = 2 * mmPerPx;
  const reduced = analyzeClip(frames.map(halfFrame), {
    geometry: {
      ...geometry,
      // beamSampler usa centros enteros. El centro del primer bloque original es (0,5, 0,5).
      apexX: (geometry.apexX - 0.5) / 2,
      apexY: (geometry.apexY - 0.5) / 2,
      rhoMin: geometry.rhoMin / 2,
      rhoMax: geometry.rhoMax / 2,
    },
    mmPerPx: halfMmPerPx,
    frameIntervalS: 0,
    maxFrames: frames.length,
  });
  const replicas = metrics.map((metric, i) => {
    const native = wallComponents(metric);
    const half = wallComponents(reduced.perFrame[i]);
    const delta =
      native.sigmaGrey !== null && half.sigmaGrey !== null && native.t1 !== null && half.t1 !== null
        ? { sigmaGrey: half.sigmaGrey - native.sigmaGrey, gapGrey: half.gapGrey - native.gapGrey, t1: half.t1 - native.t1 }
        : null;
    return { native, half, delta };
  });
  return { halfMmPerPx, paired: replicas.filter((r) => r.delta !== null).length, replicas };
}
