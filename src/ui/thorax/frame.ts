import type { Torso } from '../../anatomy/primitives';
import type { AcquisitionState } from '../../ultrasound/cine';
import { dist, type Vec3 } from '../../core/vec3';
import { probeContact } from '../../probe/contact';
import type { ProbeFrame, Transducer } from '../../probe/probe';

/**
 * El marco de la sonda del cuadro que se muestra, sin lo que la movió la mano del operador (decisión 39: décimas de milímetro que cambian en
 * cada cuadro): un paciente quieto con la sonda quieta no redibuja el tórax. Si no coincide con el de su pose, el modelo 3D y la imagen se
 * habrían separado: se lanza, no se dibuja otra cosa.
 */
export function shownFrame(acquisition: AcquisitionState, transducer: Transducer, torso: Torso): ProbeFrame {
  const expected = probeContact(acquisition.pose, transducer, torso).frame;
  const d = acquisition.operatorMm ?? [0, 0, 0];
  const f = acquisition.frame;
  const back = (p: Vec3): Vec3 => [p[0] - d[0], p[1] - d[1], p[2] - d[2]];
  const shown = { ...f, face: back(f.face), curvatureCenter: back(f.curvatureCenter), skinPoint: back(f.skinPoint) };
  const axes = ['face', 'axial', 'lateral', 'elevation', 'curvatureCenter', 'skinPoint', 'skinNormal'] as const;
  if (axes.some((axis) => !(dist(expected[axis], shown[axis]) <= 1e-5)))
    throw new Error('Tórax 3D: la sonda no está donde dice el cuadro mostrado');
  return expected;
}
