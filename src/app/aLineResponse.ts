/** Prominencia en la envolvente. No equivale a visibilidad en el gris de pantalla. */
export function envelopePeak(at: (j: number) => number, window: number, half: number, minDb: number) {
  let best = -window;
  const background: number[] = [];
  for (let j = -half; j <= half; j++) {
    const value = at(j);
    if (!Number.isFinite(value) || value < 0) throw new RangeError('Serie pleural: envolvente inválida');
    background.push(value);
    if (Math.abs(j) <= window && value > at(best)) best = j;
  }
  if (Math.abs(best) === window) return null;
  const floor = background.sort((a, b) => a - b)[half];
  const amplitude = at(best);
  const prominence = 20 * Math.log10(amplitude / Math.max(1e-12, floor));
  return prominence >= minDb ? { best, prominence, amplitude } : null;
}

/** Medir en el índice original aunque otro máximo pase a dominar la ventana. */
export function responseAtPeak(
  peak: ReturnType<typeof envelopePeak>,
  at: (j: number) => number,
  after: ReturnType<typeof envelopePeak>,
  dzMm: number,
) {
  if (!(dzMm > 0 && Number.isFinite(dzMm))) throw new RangeError('Serie pleural: paso axial inválido');
  const amplitude = peak ? at(peak.best) : 0;
  return {
    detected: after !== null,
    // Cambio del índice dominante, sin inferir que corresponda a la misma fuente.
    shiftMm: peak && after ? (after.best - peak.best) * dzMm : null,
    dropDb: peak && amplitude > 0 ? 20 * Math.log10(peak.amplitude / amplitude) : null,
  };
}

/** No extrapolar la última muestra si una sola línea del grupo sale de la envolvente. */
export function groupFits(group: readonly { D: number }[], k: number, half: number, dz: number, depth: number) {
  const margin = (half + 0.5) * dz;
  return group.length > 0 && group.every(({ D }) => k * D >= margin && k * D <= depth - margin);
}
