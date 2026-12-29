import type { ReferenceStats, StratumStats } from '../../tools/fidelity/reference';

/** C3b-A. La comparación oficial omite las métricas sin distribución. Conservamos sus denominadores sin estimar nuevos cuantiles. */
export function calibrationSupport(reference: ReferenceStats, stratum: StratumStats) {
  const clips = reference.clips.filter((c) => stratum.clips.includes(c.id) && c.qa.a_lines);
  const order = (name: 'A2.r2' | 'A2.r3') => {
    const distribution = stratum.metrics[name];
    let missing = 0;
    let sparse = 0;
    let censored = 0;
    for (const clip of clips) {
      const m = clip.metrics[name];
      // Exclusiones sucesivas del banco. Si todos fallan, el estrato omite incluso los recuentos de exclusión.
      if (!m || !Number.isFinite(m.median)) missing++;
      else if (2 * m.n < clip.analyzed_frames) sparse++;
      else if (m.censored) censored++;
    }
    const contributing = distribution?.clips ?? 0;
    if (
      contributing + missing + sparse + censored !== clips.length ||
      (distribution && (distribution.sparseClips !== sparse || distribution.censoredClips !== censored))
    )
      throw new Error(`C3b-A: las exclusiones de ${name} no concuerdan con el banco`);
    return { hasDistribution: !!distribution, clips: contributing, subjects: distribution?.subjects ?? 0, missing, sparse, censored };
  };
  // Los agregados marginales acotan los cuadros con ambos valores finitos, antes de aplicar la censura.
  const finiteOverlapBeforeCensoring = clips.map(({ id, analyzed_frames: frames, metrics }) => {
    const n2 = metrics['A2.r2']?.n ?? 0;
    const n3 = metrics['A2.r3']?.n ?? 0;
    if (!Number.isInteger(frames) || frames <= 0 || [n2, n3].some((n) => !Number.isInteger(n) || n < 0 || n > frames))
      throw new Error(`C3b-A: recuentos imposibles en ${id}`);
    const max = Math.min(n2, n3);
    return { id, frames, n2, n3, min: Math.max(0, n2 + n3 - frames), max, belowHalfEvenAtMax: 2 * max < frames };
  });
  return {
    excludedByLineQA: stratum.clips.length - clips.length,
    'A2.r2': order('A2.r2'),
    'A2.r3': order('A2.r3'),
    finiteOverlapBeforeCensoring,
  };
}
