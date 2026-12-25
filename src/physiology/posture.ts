import { defineParameters } from '../core/evidence';

/**
 * La postura del paciente como inclinación del tronco (lus-sim, decisión 52 bis). Una sola para todo lo que cae por la gravedad: el
 * agua del pulmón (`hemodynamics.ts`) y el líquido pleural (`anatomy/organs/lungFillBake.ts`). Con dos, el derrame del paciente
 * «sentado» se repartía como si estuviera erguido y su edema como a 45°: el líquido asomaba por delante, donde a 45° no llega.
 */
export const TRUNK_POSTURE = defineParameters('physiology.posture', {
  sittingTiltDeg: {
    value: 45,
    unit: '°',
    range: [0, 60],
    evidence: 'documentado',
    sources: ['palazzuoli-congestion-2022', 'gargani-eacvi-2023'],
    note:
      'Inclinación del tronco respecto de la vertical en la postura «sentado»: las cohortes de referencia exploran al paciente ' +
      'semisentado a 45° (Palazzuoli 2022, BLUSHED-AHF), no erguido',
  },
  supineTiltDeg: {
    value: 75,
    unit: '°',
    range: [60, 90],
    evidence: 'documentado',
    sources: ['balik-derrame-2006'],
    note:
      'Inclinación del tronco en decúbito: 90° menos los 15° de cabecero elevado con que se mide el derrame (Balik 2006). Tumbado ' +
      'del todo, el líquido se repartiría igual de la base al vértice',
  },
});

const P = TRUNK_POSTURE.params;

/** La vertical en el cuerpo: cuánto sube un punto por mm hacia el pecho (`y`) y hacia la cabeza (`z`). */
export function bodyUp(position: 'supine' | 'sitting'): { y: number; z: number } {
  const tilt = ((position === 'supine' ? P.supineTiltDeg.value : P.sittingTiltDeg.value) * Math.PI) / 180;
  return { y: Math.sin(tilt), z: Math.cos(tilt) };
}
