import type { Mesh } from './mesh';
import type { P3 } from './math';

/**
 * Interior y distancia de un conjunto de mallas ABIERTAS que se tocan. Los huesos de BodyParts3D son trozos de una sola superficie: cada uno
 * trae un agujero donde se une al vecino y entre los dos queda una rendija dentada. El número de giro (la suma de ángulos sólidos de todos los
 * triángulos) decide qué está dentro sin necesitar que cada pieza sea estanca: a través de un agujero pequeño varía suave y lo tapa.
 */

/** Distancia al cuadrado de un punto a un triángulo (Ericson, «Real-Time Collision Detection», 5.1.5). */
function pointTriangle2(px: number, py: number, pz: number, T: Float32Array, o: number): number {
  const abx = T[o + 3] - T[o];
  const aby = T[o + 4] - T[o + 1];
  const abz = T[o + 5] - T[o + 2];
  const acx = T[o + 6] - T[o];
  const acy = T[o + 7] - T[o + 1];
  const acz = T[o + 8] - T[o + 2];
  const apx = px - T[o];
  const apy = py - T[o + 1];
  const apz = pz - T[o + 2];
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  const at = (v: number, w: number) => (apx - v * abx - w * acx) ** 2 + (apy - v * aby - w * acy) ** 2 + (apz - v * abz - w * acz) ** 2;
  if (d1 <= 0 && d2 <= 0) return at(0, 0);
  const bpx = apx - abx;
  const bpy = apy - aby;
  const bpz = apz - abz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return at(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(d1 / (d1 - d3), 0);
  const cpx = apx - acx;
  const cpy = apy - acy;
  const cpz = apz - acz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return at(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return at(1 - w, w);
  }
  const k = 1 / (va + vb + vc);
  return at(vb * k, vc * k);
}

const soupOf = (m: Mesh): Float32Array => {
  const soup = new Float32Array(3 * m.indices.length);
  m.indices.forEach((v, i) => soup.set(m.positions.subarray(3 * v, 3 * v + 3), 3 * i));
  return soup;
};

/** Escribe en `distance` (mm, ya lleno con `band`) la distancia a la malla en los nudos a menos de `band`, y su dueño en `owner`. */
export function splatDistance(
  grid: { dim: P3; origin: P3; step: number },
  mesh: Mesh,
  band: number,
  distance: Float32Array,
  owner: Uint8Array,
  id: number,
): void {
  const soup = soupOf(mesh);
  const [nx, ny] = grid.dim;
  for (let o = 0; o < soup.length; o += 9) {
    const lo = [0, 0, 0];
    const hi = [0, 0, 0];
    for (let e = 0; e < 3; e++) {
      const near = Math.min(soup[o + e], soup[o + 3 + e], soup[o + 6 + e]) - band;
      const far = Math.max(soup[o + e], soup[o + 3 + e], soup[o + 6 + e]) + band;
      lo[e] = Math.max(0, Math.ceil((near - grid.origin[e]) / grid.step));
      hi[e] = Math.min(grid.dim[e] - 1, Math.floor((far - grid.origin[e]) / grid.step));
    }
    for (let k = lo[2]; k <= hi[2]; k++)
      for (let j = lo[1]; j <= hi[1]; j++)
        for (let i = lo[0]; i <= hi[0]; i++) {
          const n = i + nx * (j + ny * k);
          const best = distance[n];
          const d2 = pointTriangle2(
            grid.origin[0] + i * grid.step,
            grid.origin[1] + j * grid.step,
            grid.origin[2] + k * grid.step,
            soup,
            o,
          );
          if (d2 < best * best) {
            distance[n] = Math.sqrt(d2);
            owner[n] = id;
          }
        }
  }
}

interface Cell {
  /** Centro y radio de los triángulos que agrupa, y su dipolo (área · normal). */
  x: number;
  y: number;
  z: number;
  r: number;
  nx: number;
  ny: number;
  nz: number;
  children: Cell[] | null;
  triangles: number[] | null;
}
const LEAF_MM = 1.5;
const BRANCHING = 3;
const LEVELS = 3;
/** Número de giro por dipolos agrupados en celdas de 1,5, 4,5, 13,5 y 40,5 mm (Barill y cols. 2018, orden 0). */
export class Winding {
  private readonly soup: Float32Array;
  private readonly roots: Cell[];
  constructor(mesh: Mesh) {
    this.soup = soupOf(mesh);
    const T = this.soup;
    const leaves = new Map<string, number[]>();
    for (let o = 0; o < T.length; o += 9) {
      const key = [0, 1, 2].map((e) => Math.floor((T[o + e] + T[o + 3 + e] + T[o + 6 + e]) / (3 * LEAF_MM))).join();
      const list = leaves.get(key);
      if (list) list.push(o);
      else leaves.set(key, [o]);
    }
    let level = new Map([...leaves].map(([key, list]) => [key, this.leaf(list)]));
    for (let l = 0; l < LEVELS; l++) {
      const up = new Map<string, Cell[]>();
      for (const [key, cell] of level) {
        const parent = key
          .split(',')
          .map((v) => Math.floor(+v / BRANCHING))
          .join();
        const list = up.get(parent);
        if (list) list.push(cell);
        else up.set(parent, [cell]);
      }
      level = new Map([...up].map(([key, cells]) => [key, Winding.group(cells)]));
    }
    this.roots = [...level.values()];
  }

  private leaf(triangles: number[]): Cell {
    const T = this.soup;
    const c = { x: 0, y: 0, z: 0, r: 0, nx: 0, ny: 0, nz: 0, children: null, triangles };
    let total = 0;
    for (const o of triangles) {
      const u = [T[o + 3] - T[o], T[o + 4] - T[o + 1], T[o + 5] - T[o + 2]];
      const v = [T[o + 6] - T[o], T[o + 7] - T[o + 1], T[o + 8] - T[o + 2]];
      const n = [(u[1] * v[2] - u[2] * v[1]) / 2, (u[2] * v[0] - u[0] * v[2]) / 2, (u[0] * v[1] - u[1] * v[0]) / 2];
      const area = Math.hypot(n[0], n[1], n[2]) + 1e-9;
      total += area;
      c.nx += n[0];
      c.ny += n[1];
      c.nz += n[2];
      c.x += (area * (T[o] + T[o + 3] + T[o + 6])) / 3;
      c.y += (area * (T[o + 1] + T[o + 4] + T[o + 7])) / 3;
      c.z += (area * (T[o + 2] + T[o + 5] + T[o + 8])) / 3;
    }
    c.x /= total;
    c.y /= total;
    c.z /= total;
    for (const o of triangles)
      for (let v = 0; v < 9; v += 3) c.r = Math.max(c.r, Math.hypot(T[o + v] - c.x, T[o + v + 1] - c.y, T[o + v + 2] - c.z));
    return c;
  }

  private static group(children: Cell[]): Cell {
    const c: Cell = { x: 0, y: 0, z: 0, r: 0, nx: 0, ny: 0, nz: 0, children, triangles: null };
    for (const q of children) {
      c.x += q.x / children.length;
      c.y += q.y / children.length;
      c.z += q.z / children.length;
      c.nx += q.nx;
      c.ny += q.ny;
      c.nz += q.nz;
    }
    for (const q of children) c.r = Math.max(c.r, Math.hypot(q.x - c.x, q.y - c.y, q.z - c.z) + q.r);
    return c;
  }

  /** ≈ 1 dentro, 0 fuera. */
  at(x: number, y: number, z: number): number {
    let sum = 0;
    const stack = this.roots.slice();
    for (let c = stack.pop(); c; c = stack.pop()) {
      const dx = c.x - x;
      const dy = c.y - y;
      const dz = c.z - z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > 2 * c.r) sum += (dx * c.nx + dy * c.ny + dz * c.nz) / (d * d * d);
      else if (c.children) for (const q of c.children) stack.push(q);
      else for (const o of c.triangles!) sum += this.solidAngle(x, y, z, o);
    }
    return sum / (4 * Math.PI);
  }

  private solidAngle(x: number, y: number, z: number, o: number): number {
    const T = this.soup;
    const ax = T[o] - x;
    const ay = T[o + 1] - y;
    const az = T[o + 2] - z;
    const bx = T[o + 3] - x;
    const by = T[o + 4] - y;
    const bz = T[o + 5] - z;
    const cx = T[o + 6] - x;
    const cy = T[o + 7] - y;
    const cz = T[o + 8] - z;
    const a = Math.sqrt(ax * ax + ay * ay + az * az);
    const b = Math.sqrt(bx * bx + by * by + bz * bz);
    const c = Math.sqrt(cx * cx + cy * cy + cz * cz);
    const det = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    const den = a * b * c + (ax * bx + ay * by + az * bz) * c + (bx * cx + by * cy + bz * cz) * a + (cx * ax + cy * ay + cz * az) * b;
    return 2 * Math.atan2(det, den);
  }
}
