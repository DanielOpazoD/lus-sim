import type { Mesh } from './mesh';
import { clamp, type P3 } from './math';

/** Campo escalar en una rejilla regular (mm) y su isosuperficie por redes de superficie (surface nets). */
export class Field {
  data: Float32Array;
  constructor(
    readonly dim: readonly [number, number, number],
    readonly origin: P3,
    readonly step: number,
    data?: Float32Array,
  ) {
    this.data = data ?? new Float32Array(dim[0] * dim[1] * dim[2]);
  }

  static box(lo: readonly number[], hi: readonly number[], step: number): Field {
    const dim = [0, 1, 2].map((e) => Math.ceil((hi[e] - lo[e]) / step) + 1) as P3;
    return new Field(dim, [lo[0], lo[1], lo[2]], step);
  }

  fill(f: (x: number, y: number, z: number) => number): this {
    const [nx, ny, nz] = this.dim;
    const [ox, oy, oz] = this.origin;
    for (let k = 0, n = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++, n++) this.data[n] = f(ox + i * this.step, oy + j * this.step, oz + k * this.step);
    return this;
  }

  /** Trilineal, con el borde prolongado. */
  at(x: number, y: number, z: number): number {
    const [nx, ny, nz] = this.dim;
    const d = this.data;
    const u = clamp((x - this.origin[0]) / this.step, 0, nx - 1.0001);
    const v = clamp((y - this.origin[1]) / this.step, 0, ny - 1.0001);
    const w = clamp((z - this.origin[2]) / this.step, 0, nz - 1.0001);
    const i = Math.floor(u);
    const j = Math.floor(v);
    const k = Math.floor(w);
    const a = i + nx * (j + ny * k);
    const row = (o: number) => d[o] + (d[o + 1] - d[o]) * (u - i);
    const sheet = (o: number) => row(o) + (row(o + nx) - row(o)) * (v - j);
    return sheet(a) + (sheet(a + nx * ny) - sheet(a)) * (w - k);
  }

  /** Gaussiana separable de desviación `sigmaMm`. */
  blur(sigmaMm: number): this {
    const s = sigmaMm / this.step;
    const r = Math.max(1, Math.ceil(3 * s));
    const kernel = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * s * s)));
    const total = kernel.reduce((a, b) => a + b);
    const [nx, ny] = this.dim;
    const stride = [1, nx, nx * ny];
    const line = new Float32Array(Math.max(...this.dim) + 2 * r);
    for (let axis = 0; axis < 3; axis++) {
      const n = this.dim[axis];
      const [p, q] = [0, 1, 2].filter((e) => e !== axis);
      const from = this.data;
      const into = new Float32Array(from.length);
      for (let b = 0; b < this.dim[q]; b++)
        for (let a = 0; a < this.dim[p]; a++) {
          const base = a * stride[p] + b * stride[q];
          for (let i = 0; i < n + 2 * r; i++) line[i] = from[base + stride[axis] * clamp(i - r, 0, n - 1)];
          for (let i = 0; i < n; i++) {
            let sum = 0;
            for (let k = 0; k < kernel.length; k++) sum += kernel[k] * line[i + k];
            into[base + i * stride[axis]] = sum / total;
          }
        }
      this.data = into;
    }
    return this;
  }

  /** Malla de {campo > iso}, con los triángulos mirando hacia fuera. */
  surface(iso = 0): Mesh {
    const [nx, ny, nz] = this.dim;
    const d = this.data;
    const vertex = new Int32Array(d.length).fill(-1);
    const positions: number[] = [];
    const indices: number[] = [];
    const corner = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1];
    const edges: number[][] = [];
    for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) if (!(a & bit)) edges.push([a, a | bit]);
    const val = new Float64Array(8);
    for (let k = 0; k < nz - 1; k++)
      for (let j = 0; j < ny - 1; j++)
        for (let i = 0; i < nx - 1; i++) {
          const n = i + nx * (j + ny * k);
          let mask = 0;
          for (let c = 0; c < 8; c++) {
            val[c] = d[n + corner[c]] - iso;
            if (val[c] > 0) mask |= 1 << c;
          }
          if (mask === 0 || mask === 255) continue;
          let x = 0;
          let y = 0;
          let z = 0;
          let count = 0;
          for (const [a, b] of edges) {
            if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
            const t = val[a] / (val[a] - val[b]);
            x += (a & 1) + t * ((b & 1) - (a & 1));
            y += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1));
            z += (a >> 2) + t * ((b >> 2) - (a >> 2));
            count++;
          }
          vertex[n] = positions.length / 3;
          positions.push(
            this.origin[0] + (i + x / count) * this.step,
            this.origin[1] + (j + y / count) * this.step,
            this.origin[2] + (k + z / count) * this.step,
          );
        }
    const stride = [1, nx, nx * ny];
    for (let k = 1; k < nz - 1; k++)
      for (let j = 1; j < ny - 1; j++)
        for (let i = 1; i < nx - 1; i++) {
          const n = i + nx * (j + ny * k);
          const inside = d[n] > iso;
          for (let e = 0; e < 3; e++) {
            if (inside === d[n + stride[e]] > iso) continue;
            const u = stride[(e + 1) % 3];
            const v = stride[(e + 2) % 3];
            const quad = [vertex[n - u - v], vertex[n - v], vertex[n], vertex[n - u]];
            if (quad.some((q) => q < 0)) continue;
            const [a, b, c, f] = quad;
            if (inside) indices.push(a, b, c, a, c, f);
            else indices.push(a, c, b, a, f, c);
          }
        }
    return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
  }
}
