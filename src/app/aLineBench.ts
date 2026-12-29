import type { FrameMetrics } from '../measure/fidelity/metrics';
import { median } from '../measure/fidelity/stats';

type Peak = FrameMetrics['structures']['aLines'][number];

const positive = (x: number) => x > 0 && Number.isFinite(x);

function localContrast(p: Peak) {
  return { peakGrey: p.grey, backgroundGrey: p.background, prominenceGrey: p.grey - p.background };
}

/** Compara las primeras dos líneas A de cada perfil nativo de C3b-A (decisión 140). */
export function aLineBench(metrics: readonly FrameMetrics[]) {
  const replicas = metrics.map((m) => {
    const { intercostalColumns: columns, aLines } = m.structures;
    const pleura = aLines[0] ? localContrast(aLines[0]) : null;
    const supported = columns > 0 && pleura && positive(pleura.prominenceGrey);
    const order = (k: 2 | 3) => {
      const p = aLines[k - 1];
      // El perfil puede terminar antes de que quepa la ventana de búsqueda del orden.
      if (!p) return null;
      const censored = m.censored[`A2.r${k}`] ?? null;
      const contrast = localContrast(p);
      const r = m.A2.ratios[k - 1];
      const usable = supported && p.visible && !censored && positive(contrast.prominenceGrey) && positive(r);
      // u no es finito si falta el pico. Además se exige visibilidad y ausencia de censura.
      const position = usable && positive(aLines[0].u) && positive(p.u) ? p.u / aLines[0].u : null;
      return { ...contrast, visible: p.visible, censored, ratio: usable ? r : null, position };
    };
    const first = order(2);
    const second = order(3);
    const secondOverFirst = first?.ratio && second?.ratio ? second.ratio / first.ratio : null;
    // Separación entre las dos réplicas menos una profundidad pleural, en unidades de esa profundidad.
    const spacingError = first?.position && second?.position ? second.position - first.position - 1 : null;
    return { columns, pleura, first, second, secondOverFirst, spacingError };
  });
  const pairs = replicas.map((r) => r.secondOverFirst).filter((r) => r !== null);
  return {
    usable: {
      first: replicas.filter((r) => r.first?.ratio).length,
      second: replicas.filter((r) => r.second?.ratio).length,
      pairs: pairs.length,
    },
    medianSecondOverFirst: pairs.length ? median(pairs) : null,
    replicas,
  };
}
