import { normalize, type Vec3 } from '../core/vec3';
import { warpAt, warpNormal, type ProbeCompression } from './compression';
import { diaphragmHeight } from './primitives';
import type { AnatomyScene } from './scene';

/**
 * Normal especular en el mundo (209–210). Antes de aplicar la compresión, la superficie desplazada
 * sigue siendo una gráfica en x, y. Se deriva la altura en esa gráfica, sin diferenciar la bisección.
 * m y p son el mismo impacto en el cuerpo de referencia y en el mundo, respectivamente.
 */
export function mirrorNormal(scene: AnatomyScene, m: Vec3, p: Vec3, descent: number, compression: ProbeCompression | null): Vec3 {
  const height = (x: number, y: number) => {
    const z = diaphragmHeight(x, y, scene.diaphragm, scene.torso);
    return descent > 0 ? z - descent * scene.respiratoryWeight([x, y, z]) : z;
  };
  const [x, y] = m;
  const h = 0.5; // mismo paso que sdDome
  const n: Vec3 = [(height(x + h, y) - height(x - h, y)) / (2 * h), (height(x, y + h) - height(x, y - h)) / (2 * h), -1];
  return normalize(warpNormal(warpAt(p, compression), n));
}
