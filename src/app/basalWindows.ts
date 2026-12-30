import type { ProbePose } from '../probe/probe';

/** Maniobras iniciales en el avatar de referencia (197, 212). Sin seleccionar el hallazgo ni alterar el ciclo. */
export const BASAL_DEPTH_MM = 160;
export const BASAL_WINDOWS = [
  { label: 'Base derecha', pose: { phi: 3.308423, z: -75, tilt: 0.45, rock: 0.5, yaw: -0.7, lift: 0 } },
  { label: 'Base izquierda', pose: { phi: -0.236195, z: -96, tilt: 0.2, rock: 0.15, yaw: 0, lift: 0 } },
] as const satisfies readonly { label: string; pose: ProbePose }[];
