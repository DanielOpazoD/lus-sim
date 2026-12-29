import { compareToReference, simValuesOf } from '../../src/measure/fidelity/compare';
import type { MetricSummary } from '../../src/measure/fidelity/metrics';
import { calibrationReference, type CalibrationGroup } from '../../tools/fidelity/calibration';
import type { ReferenceStats } from '../../tools/fidelity/reference';
import { calibrationSupport } from './calibrationSupport';

const METRICS = ['A2.r2', 'A2.r3', 'T1.sigmaOverProminence', 'T1.lateral.dPl'] as const;

interface Preset {
  display: { dynamicRangeDb: number };
  acquisition: { timesS: number[] };
  coherence: { pleura: { columns: number } };
  metrics: Record<string, MetricSummary>;
}

/** Comprobación posterior de C3b-A, nunca una puntuación para elegir entre candidatos del barrido. */
export function confirmPreset(
  stats: ReferenceStats,
  split: { id: string; exploration: CalibrationGroup; checking: CalibrationGroup },
  preset: Preset,
) {
  const { exploration, checking } = split;
  if (checking.subjects.some((s) => exploration.subjects.includes(s)) || checking.clips.some((c) => exploration.clips.includes(c)))
    throw new Error('C3b-A: la comprobación comparte sujetos o clips con la exploración');
  const times = preset.acquisition.timesS;
  if (
    preset.display.dynamicRangeDb !== 70 ||
    times.length !== 3 ||
    !times.every((s) => s === 60) ||
    !Number.isInteger(preset.coherence.pleura.columns) ||
    preset.coherence.pleura.columns <= 50
  )
    throw new Error('C3b-A: se requiere el preajuste DR70 con tres réplicas a 60 s y soporte pleural');
  const ref = calibrationReference(stats, checking);
  const stratum = ref.strata[0];
  if (
    ref.strata.length !== 1 ||
    stratum.pattern !== 'normal' ||
    stratum.probe !== 'convex' ||
    stratum.clips.length !== checking.clips.length
  )
    throw new Error('C3b-A: la comprobación debe incluir solo clips aptos del estrato normal convexo');
  for (const clip of ref.clips) {
    const frames = clip.analyzed_frames;
    if (!Number.isInteger(frames) || frames <= 0 || frames > clip.frames) throw new Error(`C3b-A: tamaño imposible en ${clip.id}`);
    for (const metric of METRICS) {
      const m = clip.metrics[metric];
      if (m && (!Number.isInteger(m.n) || m.n < 0 || m.n > frames || (m.n === 0 && Number.isFinite(m.median))))
        throw new Error(`C3b-A: soporte imposible para ${metric} en ${clip.id}`);
    }
  }
  const sim = simValuesOf(preset.metrics, null);
  const rows = METRICS.map((metric) => {
    const n = preset.metrics[metric]?.n ?? 0;
    if (!Number.isInteger(n) || n < 0 || n > times.length) throw new Error(`C3b-A: soporte imposible para ${metric}`);
    const reference = stratum.metrics[metric];
    const value = n ? sim[metric] : null;
    const position = !reference
      ? 'no-reference'
      : !value || value.value === null
        ? 'n/a'
        : n * 2 < times.length
          ? 'sparse'
          : compareToReference(sim, stratum.metrics, [metric], 'subjects')[0].position;
    return { metric, n, value, position, reference: reference ?? null };
  });
  return {
    split: split.id,
    group: 'checking',
    basis: 'subjects',
    subjects: stratum.subjects,
    support: calibrationSupport(ref, stratum),
    rows,
  };
}
