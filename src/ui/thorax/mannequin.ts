import { BufferAttribute, BufferGeometry, Float32BufferAttribute } from 'three';
import type { Torso } from '../../anatomy/primitives';
import type { BodyAsset } from './asset';

/**
 * El cuerpo de reserva: si el detallado no llega, la piel es la elipse del modelo, con un cuello. La sonda, las zonas y los gestos son los
 * mismos; no hay huesos ni órganos que enseñar.
 */
export function simpleBody(torso: Torso, around = 96): BodyAsset {
  // altura (mm) y semiejes: la elipse del modelo en todo el alcance de la sonda; por encima, el cuello
  const rows: [number, number, number][] = [];
  for (let z = -262; z <= 226; z += 8) rows.push([z, torso.a, torso.b]);
  for (let i = 1; i <= 10; i++) {
    const t = (i / 10) * (Math.PI / 2);
    rows.push([226 + 34 * Math.sin(t), 56 + (torso.a - 56) * Math.cos(t), 58 + (torso.b - 58) * Math.cos(t)]);
  }
  rows.push([300, 56, 58]);
  const positions: number[] = [];
  const indices: number[] = [];
  rows.forEach(([z, a, b], r) => {
    for (let i = 0; i < around; i++) {
      const phi = (2 * Math.PI * i) / around;
      positions.push((a * Math.cos(phi)) / 1000, z / 1000, (b * Math.sin(phi)) / 1000);
      if (r === 0) continue;
      const [p, q] = [(r - 1) * around + i, (r - 1) * around + ((i + 1) % around)];
      indices.push(p, p + around, q, q, p + around, q + around);
    }
  });
  const skin = new BufferGeometry();
  skin.setAttribute('position', new Float32BufferAttribute(positions, 3));
  const extra = new Uint8Array((positions.length / 3) * 4);
  for (let i = 0; i < extra.length; i += 4) extra.set([255, 0, 128, 0], i);
  skin.setAttribute('extra', new BufferAttribute(extra, 4, true));
  skin.setIndex(indices);
  skin.computeVertexNormals();
  skin.computeBoundingSphere();
  return { meshes: new Map([['skin', skin]]), surface: null };
}
