import { Field } from './field';
import { bounds, largestIslands, merge, normals, taubin, type Mesh } from './mesh';
import { smin, smoothstep, type P3 } from './math';
import { splatDistance, Winding } from './solid';
import type { Bone } from './sources';

/** Una pieza esculpida que se funde con la caja: su distancia (mm, negativa dentro) y si es de cartílago. */
export interface Extra {
  name: string;
  cartilage: boolean;
  fillet: number;
  box: [P3, P3];
  distance(p: P3): number;
}
export interface Cage extends Mesh {
  normals: Float32Array;
  /** Por vértice: 0 hueso … 1 cartílago, con la transición suave de la unión condrocostal. */
  cartilage: Float32Array;
  /** Por triángulo, el índice de su pieza en `names`. */
  owner: Uint8Array;
  names: string[];
}

const BAND = 2.2;
/**
 * La caja torácica como UNA superficie. Con las piezas sueltas, cada unión (condrocostal, condroesternal, costovertebral) se veía como una
 * grieta negra y dentada. Aquí se calcula el campo de distancia de todas a la vez, se alisa (σ `blur` mm) y se corta un poco por fuera
 * (`grow` mm): las rendijas de menos de ≈ 2 mm se cierran y el resto del relieve queda como estaba.
 */
export function fuseCage(
  bones: readonly Bone[],
  extras: readonly Extra[],
  { step = 1.05, blur = 0.95, grow = 0.35, thicken = (_: Bone): number => 0 } = {},
): Cage {
  const all = merge(bones);
  const [lo, hi] = bounds(all.positions);
  for (const x of extras)
    for (let e = 0; e < 3; e++) {
      lo[e] = Math.min(lo[e], x.box[0][e]);
      hi[e] = Math.max(hi[e], x.box[1][e]);
    }
  const field = Field.box(
    lo.map((v) => v - 6),
    hi.map((v) => v + 6),
    step,
  );
  const grid = { dim: [...field.dim] as P3, origin: field.origin, step };
  const size = field.data.length;
  const bone = new Float32Array(size).fill(BAND);
  const soft = new Float32Array(size).fill(BAND);
  const owner = new Uint8Array(size).fill(255);
  const softOwner = new Uint8Array(size).fill(255);
  bones.forEach((h, id) =>
    h.kind === 'cartilage' ? splatDistance(grid, h, BAND, soft, softOwner, id) : splatDistance(grid, h, BAND, bone, owner, id),
  );
  const winding = new Winding(all);
  const [nx, ny, nz] = field.dim;
  const signed = field.data;
  for (let k = 0, n = 0; k < nz; k++)
    for (let j = 0; j < ny; j++) {
      // a más de un paso de la superficie, el nudo siguiente está del mismo lado: solo se pregunta junto a ella. Se pregunta hasta dos pasos
      // porque pegado al borde de un hueso abierto la respuesta duda, y un «dentro» falso seguía por toda la fila: una esquirla de 12 cm
      // en el cuello al mover la rejilla (25-12-2026)
      let inside = false;
      let previous = BAND;
      for (let i = 0; i < nx; i++, n++) {
        const d = Math.min(bone[n], soft[n]);
        if (previous <= 2 * step)
          inside = winding.at(grid.origin[0] + i * step, grid.origin[1] + j * step, grid.origin[2] + k * step) > 0.5;
        previous = d;
        signed[n] = inside ? d : -d;
        if (soft[n] < bone[n]) owner[n] = softOwner[n];
      }
    }
  // una costilla más fina que dos pasos de rejilla se perfora: se engorda por dentro del mismo campo
  const thicker = bones.map(thicken);
  if (thicker.some((v) => v > 0)) for (let n = 0; n < size; n++) if (owner[n] !== 255) signed[n] += thicker[owner[n]];
  extras.forEach((x, e) => {
    const id = bones.length + e;
    const from = x.box[0].map((v, a) => Math.max(0, Math.floor((v - 4 - grid.origin[a]) / step)));
    const to = x.box[1].map((v, a) => Math.min(field.dim[a] - 1, Math.ceil((v + 4 - grid.origin[a]) / step)));
    for (let k = from[2]; k <= to[2]; k++)
      for (let j = from[1]; j <= to[1]; j++)
        for (let i = from[0]; i <= to[0]; i++) {
          const n = i + nx * (j + ny * k);
          const d = x.distance([grid.origin[0] + i * step, grid.origin[1] + j * step, grid.origin[2] + k * step]);
          if (d > BAND) continue;
          if (d < -signed[n]) owner[n] = id;
          const target = x.cartilage ? soft : bone;
          target[n] = Math.min(target[n], Math.max(0, d));
          signed[n] = -smin(-signed[n], Math.max(-BAND, d), x.fillet);
        }
  });
  field.blur(blur);
  const m = taubin(largestIslands(field.surface(-grow), 40, 400), 5);
  const boneField = new Field(field.dim, field.origin, step, bone);
  const softField = new Field(field.dim, field.origin, step, soft);
  const cartilage = new Float32Array(m.positions.length / 3);
  for (let i = 0; i < cartilage.length; i++) {
    const [x, y, z] = m.positions.subarray(3 * i, 3 * i + 3);
    cartilage[i] = smoothstep(-1.6, 1.6, boneField.at(x, y, z) - softField.at(x, y, z));
  }
  const triangles = m.indices.length / 3;
  const ids = new Uint8Array(triangles);
  for (let t = 0; t < triangles; t++) {
    const g = [0, 1, 2].map((e) =>
      Math.round(
        ((m.positions[3 * m.indices[3 * t] + e] + m.positions[3 * m.indices[3 * t + 1] + e] + m.positions[3 * m.indices[3 * t + 2] + e]) /
          3 -
          grid.origin[e]) /
          step,
      ),
    );
    ids[t] = owner[g[0] + nx * (g[1] + ny * g[2])];
  }
  return { ...m, normals: normals(m), cartilage, owner: ids, names: [...bones.map((h) => h.name), ...extras.map((x) => x.name)] };
}
