import { MeshoptSimplifier } from 'meshoptimizer/simplifier';

/** Operaciones sobre mallas de triángulos indexadas (mm). */
export interface Mesh {
  positions: Float32Array;
  indices: Uint32Array;
}
export type Warp = (x: number, y: number, z: number) => readonly [number, number, number] | number[];

export const meshReady = (): Promise<void> => MeshoptSimplifier.ready;

export function warpPoints(f: Warp, points: Float32Array): Float32Array {
  const out = new Float32Array(points.length);
  for (let i = 0; i < points.length; i += 3) out.set(f(points[i], points[i + 1], points[i + 2]), i);
  return out;
}

function neighbours(m: Mesh): { start: Uint32Array; list: Uint32Array } {
  const n = m.positions.length / 3;
  const seen = new Set<number>();
  const from: number[] = [];
  const to: number[] = [];
  for (let t = 0; t < m.indices.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const u = m.indices[t + e];
      const v = m.indices[t + ((e + 1) % 3)];
      const key = u < v ? u * n + v : v * n + u;
      if (seen.has(key)) continue;
      seen.add(key);
      from.push(u, v);
      to.push(v, u);
    }
  const start = new Uint32Array(n + 1);
  for (const u of from) start[u + 1]++;
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const list = new Uint32Array(from.length);
  const next = start.slice();
  for (let i = 0; i < from.length; i++) list[next[from[i]]++] = to[i];
  return { start, list };
}

/** Taubin λ|μ: quita el escalón de la rejilla sin encoger la pieza. */
export function taubin(m: Mesh, rounds: number, lambda = 0.5, mu = -0.53): Mesh {
  const { start, list } = neighbours(m);
  const n = m.positions.length / 3;
  let from = m.positions.slice();
  let into = new Float32Array(from.length);
  for (let v = 0; v < 2 * rounds; v++) {
    const f = v % 2 ? mu : lambda;
    for (let i = 0; i < n; i++) {
      const count = start[i + 1] - start[i];
      for (let e = 0; e < 3; e++) {
        const own = from[3 * i + e];
        let sum = 0;
        for (let k = start[i]; k < start[i + 1]; k++) sum += from[3 * list[k] + e];
        into[3 * i + e] = count ? own + f * (sum / count - own) : own;
      }
    }
    [from, into] = [into, from];
  }
  return { positions: from, indices: m.indices };
}

function compact(positions: Float32Array, indices: ArrayLike<number>): Mesh & { source: number[] } {
  const map = new Int32Array(positions.length / 3).fill(-1);
  const source: number[] = [];
  const out = new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    if (map[v] < 0) {
      map[v] = source.length;
      source.push(v);
    }
    out[i] = map[v];
  }
  const kept = new Float32Array(3 * source.length);
  source.forEach((v, i) => kept.set(positions.subarray(3 * v, 3 * v + 3), 3 * i));
  return { positions: kept, indices: out, source };
}

/** Se queda con las `count` piezas sueltas mayores (la isosuperficie de una etiqueta ruidosa deja motas). */
export function largestIslands(m: Mesh, count = 1, minTriangles = 0): Mesh {
  const parent = Uint32Array.from({ length: m.positions.length / 3 }, (_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const I = m.indices;
  for (let t = 0; t < I.length; t += 3) {
    const a = root(I[t]);
    parent[root(I[t + 1])] = a;
    parent[root(I[t + 2])] = a;
  }
  const size = new Map<number, number>();
  for (let t = 0; t < I.length; t += 3) size.set(root(I[t]), (size.get(root(I[t])) ?? 0) + 1);
  const keep = new Set(
    [...size]
      .filter(([, n]) => n >= minTriangles)
      .sort((a, b) => b[1] - a[1])
      .slice(0, count)
      .map(([r]) => r),
  );
  const out: number[] = [];
  for (let t = 0; t < I.length; t += 3) if (keep.has(root(I[t]))) out.push(I[t], I[t + 1], I[t + 2]);
  return compact(m.positions, out);
}

export function normals(m: Mesh): Float32Array {
  const P = m.positions;
  const N = new Float32Array(P.length);
  for (let t = 0; t < m.indices.length; t += 3) {
    const a = 3 * m.indices[t];
    const b = 3 * m.indices[t + 1];
    const c = 3 * m.indices[t + 2];
    const [ux, uy, uz] = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const [vx, vy, vz] = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const q of [a, b, c]) for (let e = 0; e < 3; e++) N[q + e] += n[e];
  }
  for (let i = 0; i < N.length; i += 3) {
    const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
    N[i] /= l;
    N[i + 1] /= l;
    N[i + 2] /= l;
  }
  return N;
}

export interface Simplified extends Mesh {
  normals: Float32Array;
  source: number[];
  errorMm: number;
}
/** Reducción por cuádricas (meshoptimizer) con la normal del original como atributo; conserva esa normal en los vértices que quedan. */
export function simplify(m: Mesh, N: Float32Array, triangles: number, normalWeight: number, maxErrorMm = 1.2): Simplified {
  const [indices, errorMm] = MeshoptSimplifier.simplifyWithAttributes(
    m.indices,
    m.positions,
    3,
    N,
    3,
    [normalWeight, normalWeight, normalWeight],
    null,
    3 * triangles,
    maxErrorMm,
    ['ErrorAbsolute'],
  );
  const kept = compact(m.positions, indices);
  const out = new Float32Array(kept.positions.length);
  kept.source.forEach((v, i) => out.set(N.subarray(3 * v, 3 * v + 3), 3 * i));
  return { ...kept, normals: out, errorMm };
}

export function volumeMl(m: Mesh): number {
  const P = m.positions;
  let v = 0;
  for (let t = 0; t < m.indices.length; t += 3) {
    const a = 3 * m.indices[t];
    const b = 3 * m.indices[t + 1];
    const c = 3 * m.indices[t + 2];
    v +=
      P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) +
      P[a + 1] * (P[b + 2] * P[c] - P[b] * P[c + 2]) +
      P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6000;
}

export function bounds(P: ArrayLike<number>): [number[], number[]] {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], P[i]);
    hi[i % 3] = Math.max(hi[i % 3], P[i]);
  }
  return [lo, hi];
}

/** Reflejo sagital (x → −x), con el orden de los triángulos invertido para que sigan mirando hacia fuera. */
export function mirror(m: Mesh): Mesh {
  const positions = m.positions.slice();
  for (let i = 0; i < positions.length; i += 3) positions[i] = -positions[i];
  const indices = m.indices.slice();
  for (let t = 0; t < indices.length; t += 3) [indices[t + 1], indices[t + 2]] = [indices[t + 2], indices[t + 1]];
  return { positions, indices };
}

export function merge(meshes: readonly Mesh[]): Mesh {
  const positions = new Float32Array(meshes.reduce((s, m) => s + m.positions.length, 0));
  const indices = new Uint32Array(meshes.reduce((s, m) => s + m.indices.length, 0));
  let p = 0;
  let i = 0;
  for (const m of meshes) {
    positions.set(m.positions, p);
    for (let k = 0; k < m.indices.length; k++) indices[i + k] = m.indices[k] + p / 3;
    p += m.positions.length;
    i += m.indices.length;
  }
  return { positions, indices };
}
