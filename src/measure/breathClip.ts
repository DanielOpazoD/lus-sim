import { defineParameters } from '../core/evidence';

/**
 * El clip de una respiración entera (decisión 82). Lo que se ve bajo una costilla cambia con el pulmón, que sube y baja: el líquido de
 * detrás asoma en un momento de la respiración y el pulmón lo tapa en el resto. Un clip que dura lo que una respiración pasa por todos.
 */
export const BREATH_CLIP = defineParameters('measure.breathClip', {
  frames: {
    value: 16,
    unit: 'cuadros',
    range: [12, 24],
    evidence: 'estimado',
    sources: [],
    note:
      'Cuadros repartidos por igual en una respiración del paciente. El líquido que menos asoma, en el primer PLAPS del paciente 6, se ve ' +
      'durante un octavo de la respiración: con 16 caben dos cuadros ahí; con 8, uno, que podría ser ruido [ESTIMACIÓN PROPIA]',
  },
  heldFrames: {
    value: 2,
    unit: 'cuadros',
    range: [2, 3],
    evidence: 'estimado',
    sources: [],
    note:
      'Cuadros seguidos en que ha de verse el líquido, o una línea B, para darlo por visto: uno suelto es el azar del moteado o el paso de un ' +
      'borde. En 636 clips de los seis primeros pacientes no dio líquido donde no lo hay [ESTIMACIÓN PROPIA]',
  },
  solidFrames: {
    value: 4,
    unit: 'cuadros',
    range: [4, 8],
    evidence: 'estimado',
    sources: [],
    note:
      'Lo mismo para el pulmón sin aire: un cuarto de la respiración. En esos 636 clips, el de la neumonía se sostiene 10 cuadros o más, y el tejido ' +
      'de la base del cuello, el del corazón y el borde de un derrame lo imitan durante 3 como mucho [ESTIMACIÓN PROPIA]',
  },
});

/**
 * ¿Se vio en `frames` cuadros seguidos? El último va seguido del primero, que en una respiración entera es el mismo momento. A un clip corto no se le
 * pide más que la mayoría de sus cuadros.
 */
export function isHeld(seen: readonly boolean[], frames = BREATH_CLIP.params.heldFrames.value): boolean {
  const need = Math.min(frames, (seen.length >> 1) + 1);
  let run = 0;
  return [...seen, ...seen].some((yes) => (run = yes ? run + 1 : 0) >= need);
}
