import type { Proof } from '../cases';
import type { SiteSign, Zone, ZoneResult } from '../lus/protocols';

/** Requisito docente del caso. La zona sugerida es un destino para explorar, nunca una medición. */
export type CaseEvidence = { status: 'supported' } | { status: 'missing' | 'discordant'; zone: Zone };

/** Solo recibe las doce zonas LUS del alumno y sus signos, incluidos los que no admiten grado. */
export function caseEvidence(proof: Proof, zones: readonly ZoneResult[], signs: (zone: string) => ReadonlySet<SiteSign>): CaseEvidence {
  // Un punto pulmonar fuera del guion requiere revisión. Aunque registra también ausencia de
  // deslizamiento, no puede acreditar por sí mismo el requisito del SDRA.
  const point = proof.needs.find((n) => 'sign' in n && n.sign === 'lungPoint');
  const unexpected = zones.find((z) => signs(z.zone.id).has('lungPoint') && !point?.zones.includes(z.zone.id));
  if (unexpected) return { status: 'discordant', zone: unexpected.zone };

  let pending: Zone | undefined;
  let deficit = 0;
  for (const need of proof.needs) {
    const group = zones.filter((z) => need.zones.includes(z.zone.id));
    if ('grade' in need && need.grade === 0) {
      const conflict = group.find((z) => (typeof z.value === 'number' && z.value > 0) || signs(z.zone.id).size > 0);
      if (conflict) return { status: 'discordant', zone: conflict.zone };
    }
    const candidates = group.filter((z) => {
      if ('sign' in need) return !signs(z.zone.id).has(need.sign);
      if ('positive' in need) return !z.positive;
      return z.partial || z.value !== need.grade || (need.grade === 0 && !z.slidingPresent);
    });
    // Priorizar el hemitórax con menos evidencia y, en él, una zona aún sin explorar.
    const missing = need.count - (group.length - candidates.length);
    if (missing > deficit) {
      deficit = missing;
      const preferred = proof.guide?.flatMap((id) => candidates.filter((z) => z.zone.id === id));
      const targets = preferred?.length ? preferred : candidates;
      pending = (targets.find((z) => z.value === null) ?? targets[0]).zone;
    }
  }
  return pending ? { status: 'missing', zone: pending } : { status: 'supported' };
}
