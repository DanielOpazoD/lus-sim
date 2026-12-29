import { analyzeClip, levelBands, type ClipAnalysis, type FrameMetrics } from '../measure/fidelity/metrics';
import { beamSampler, type GreyFrame, type SectorGeometry } from '../measure/fidelity/sector';
import { std } from '../measure/fidelity/stats';
import { detectStructures, type BeamImage } from '../measure/fidelity/structures';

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

// Radio de la media de fila de wallAutocorrelation. La σ nativa sirve de control si cambia el banco.
const RADIUS = 15;

/** Misma banda, centros y vecinos finitos que T1. El interior exige todos los vecinos dentro de la banda. */
export function wallResiduals({ cols, data }: BeamImage, band: ReturnType<typeof levelBands>['wall'], matchedRadius: number) {
  if (!Number.isInteger(matchedRadius) || matchedRadius < RADIUS) throw new RangeError('wallBench: radio de tendencia inválido');
  const mask = new Uint8Array(data.length);
  const centers: number[] = [];
  for (const { col, from, to } of band)
    for (let i = Math.ceil(from); i <= Math.floor(to); i++) {
      const k = i * cols + col;
      if (!Number.isFinite(data[k])) continue;
      centers.push(k);
      mask[k] = 1;
    }
  const narrow: number[] = [],
    matched: number[] = [],
    innerNarrow: number[] = [],
    innerMatched: number[] = [];
  for (const k of centers) {
    const col = k % cols;
    let a = 0,
      b = 0,
      n = 0,
      m = 0,
      inside = 0;
    for (let d = -matchedRadius; d <= matchedRadius; d++) {
      if (col + d < 0 || col + d >= cols || !Number.isFinite(data[k + d])) continue;
      b += data[k + d];
      m++;
      inside += mask[k + d];
      if (Math.abs(d) <= RADIUS) {
        a += data[k + d];
        n++;
      }
    }
    const x = data[k] - a / n,
      y = data[k] - b / m;
    narrow.push(x);
    matched.push(y);
    if (inside === 2 * matchedRadius + 1) {
      innerNarrow.push(x);
      innerMatched.push(y);
    }
  }
  const spread = (x: number[], y: number[]) => ({
    pixels: x.length,
    sigmaGrey: x.length >= 2 ? std(x) : null,
    matchedSigmaGrey: y.length >= 2 ? std(y) : null,
  });
  return { ...spread(narrow, matched), interior: spread(innerNarrow, innerMatched) };
}

/** La detección de la pleura y la ventana de tendencia de ±15 columnas también dependen de la escala (decisión 139). */
export function wallBench(
  frames: readonly GreyFrame[],
  geometry: SectorGeometry,
  mmPerPx: number,
  { perFrame: metrics, meanStructures }: Pick<ClipAnalysis, 'perFrame' | 'meanStructures'>,
) {
  if (geometry.kind !== 'convex') throw new Error('wallBench: se requiere la convexa de C3b-A');
  if (!frames.length || frames.length !== metrics.length) throw new Error('wallBench: falta la medida nativa de una réplica');
  const halfMmPerPx = 2 * mmPerPx;
  const halfGeometry: SectorGeometry = {
    ...geometry,
    // beamSampler usa centros enteros. El centro del primer bloque original es (0,5, 0,5).
    apexX: (geometry.apexX - 0.5) / 2,
    apexY: (geometry.apexY - 0.5) / 2,
    rhoMin: geometry.rhoMin / 2,
    rhoMax: geometry.rhoMax / 2,
  };
  const small = frames.map(halfFrame);
  const reduced = analyzeClip(small, {
    geometry: halfGeometry,
    mmPerPx: halfMmPerPx,
    frameIntervalS: 0,
    maxFrames: frames.length,
  });
  const sampler = beamSampler(geometry, frames[0].width, frames[0].height);
  const reducedGrid = beamSampler(halfGeometry, small[0].width, small[0].height);
  const nativeStepRad = sampler.lateral[1] - sampler.lateral[0];
  const halfStepRad = reducedGrid.lateral[1] - reducedGrid.lateral[0];
  // Igualar el semiancho angular a la rejilla reducida a la columna más próxima. El número de muestras difiere.
  const matchedRadius = Math.round((RADIUS * halfStepRad) / nativeStepRad);
  const window = { radius: RADIUS, matchedRadius, nativeStepRad, halfStepRad };
  const prior = frames.length >= 3 ? { dPlPx: meanStructures.dPl.px } : undefined;
  const replicas = metrics.map((metric, i) => {
    const native = wallComponents(metric);
    const half = wallComponents(reduced.perFrame[i]);
    const delta =
      native.sigmaGrey !== null && half.sigmaGrey !== null && native.t1 !== null && half.t1 !== null
        ? { sigmaGrey: half.sigmaGrey - native.sigmaGrey, gapGrey: half.gapGrey - native.gapGrey, t1: half.t1 - native.t1 }
        : null;
    if (native.sigmaGrey === null) return { native, half, delta, filter: null };
    const beam = { rows: sampler.rows, cols: sampler.cols, data: sampler.sample(frames[i]) };
    const band = levelBands(detectStructures(beam, prior), beam.rows).wall;
    const r = wallResiduals(beam, band, matchedRadius);
    if (
      band.length !== native.columns ||
      r.sigmaGrey === null ||
      r.matchedSigmaGrey === null ||
      Math.abs(r.sigmaGrey - native.sigmaGrey) > 1e-8
    )
      throw new Error('wallBench: la banda o la dispersión nativa no coincide con el banco');
    const filter = {
      ...r,
      matchedT1: r.matchedSigmaGrey / native.gapGrey,
      filterGrey: r.matchedSigmaGrey - native.sigmaGrey,
      // También cambian la detección de la pleura, el soporte de la banda y la cuantización.
      remainderGrey: half.sigmaGrey === null ? null : half.sigmaGrey - r.matchedSigmaGrey,
    };
    return { native, half, delta, filter };
  });
  return { halfMmPerPx, window, paired: replicas.filter((r) => r.delta !== null).length, replicas };
}
