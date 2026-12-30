import type { ProbePose } from '../probe/probe';

/** Maniobras iniciales en el avatar de referencia (197, 212, 217). Sin seleccionar el hallazgo ni alterar el ciclo. */
export const BASAL_DEPTH_MM = 160;
export const BASAL_WINDOWS = [
  { depthMm: BASAL_DEPTH_MM, label: 'Base derecha', pose: { phi: 3.308423, z: -75, tilt: 0.45, rock: 0.5, yaw: -0.7, lift: 0 } },
  { depthMm: BASAL_DEPTH_MM, label: 'Base izquierda', pose: { phi: -0.236195, z: -96, tilt: 0.2, rock: 0.15, yaw: 0, lift: 0 } },
  // En supino, inclinación −40°, basculación 9° y rotación 71°. La apnea se elige por separado.
  {
    label: 'Oblicua izquierda · 10 cm',
    depthMm: 100,
    pose: { phi: -0.58, z: -106, tilt: -0.698131701, rock: 0.157079633, yaw: 1.239183769, lift: 0 },
  },
] as const satisfies readonly { depthMm: number; label: string; pose: ProbePose }[];
