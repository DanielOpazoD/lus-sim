import type { Torso } from '../../anatomy/primitives';
import { cross, normalize, scale, type Vec3 } from '../../core/vec3';
import { clampPose, defaultPose, type PatientPosition, type ProbeFrame, type ProbePose } from '../../probe/probe';

/** Adaptador único: paciente (izquierda, anterior, craneal; mm) → visor (izquierda, arriba, frente; m).
 * El intercambio y/z invierte la orientación: el tercer eje de la sonda se reconstruye con cross.
 * Ninguna de estas coordenadas modifica la anatomía ni la adquisición.
 */
export const patientToView = (p: Vec3): Vec3 => [p[0] / 1000, p[2] / 1000, p[1] / 1000];
export const viewToPatient = (p: Vec3): Vec3 => [p[0] * 1000, p[2] * 1000, p[1] * 1000];

const minimum = clampPose({ ...defaultPose(), phi: -Infinity, z: -Infinity });
const maximum = clampPose({ ...defaultPose(), phi: Infinity, z: Infinity });
/** El alcance en supino (el de siempre); la altura es la misma sentado. */
export const SCAN_LIMITS = { phiMin: minimum.phi, phiMax: maximum.phi, zMin: minimum.z, zMax: maximum.z } as const;

/**
 * El arco de φ que alcanza la sonda con el paciente en `position` (lus-sim, decisión 33): en supino, de −0,2π a 1,2π; sentado,
 * toda la vuelta (la línea media posterior es el corte, −π/2 ≡ 3π/2).
 */
export function scanArc(position: PatientPosition): { phiMin: number; phiMax: number } {
  return position === 'sitting'
    ? { phiMin: -Math.PI / 2, phiMax: (3 * Math.PI) / 2 }
    : { phiMin: SCAN_LIMITS.phiMin, phiMax: SCAN_LIMITS.phiMax };
}

/** Base visual ortonormal: +x hacia el marcador, +y por el mango hacia fuera del paciente. */
export function probeViewAxes(frame: ProbeFrame): { x: Vec3; y: Vec3; z: Vec3 } {
  const x = normalize(patientToView(frame.lateral));
  const y = normalize(patientToView(scale(frame.axial, -1)));
  return { x, y, z: normalize(cross(x, y)) };
}

/** Paso de interfaz en mm de arco, independiente del ancho de pantalla y del lado de cámara. */
export function nudgePose(
  pose: ProbePose,
  torso: Torso,
  aroundMm = 0,
  cranialMm = 0,
  yawRad = 0,
  position: PatientPosition = 'supine',
): ProbePose {
  const radius = Math.hypot(torso.a * Math.sin(pose.phi), torso.b * Math.cos(pose.phi));
  return clampPose({ ...pose, phi: pose.phi + aroundMm / radius, z: pose.z + cranialMm, yaw: pose.yaw + yawRad }, position);
}

export interface MeshData {
  positions: number[];
  indices: number[];
}
