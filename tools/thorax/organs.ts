import { Field } from './field';
import { add, angleDelta, clamp, cross, dot, footPhi, lerp, scale, smoothstep, sub, unit, type P3 } from './math';
import { bounds, largestIslands, taubin, warpPoints, type Mesh, type Warp } from './mesh';
import type { Model } from './model';
import { radialWarp, ribClouds, sectionCentres, type Node } from './register';
import type { Bone, Labels } from './sources';

/**
 * Pulmones (cinco lóbulos), corazón, hígado, bazo y vértebras lumbares del caso s0028 de TotalSegmentator, llevados a la parrilla ya
 * registrada: cada etiqueta se alisa como campo (gaussiana, sin escalones de vóxel) y una función radial 3D lleva sus costillas, vértebras y
 * esternón a los del cuerpo.
 */
export const LOBES = [
  ['left lower lobe', 'Pulmón · lower lobe left'],
  ['right lower lobe', 'Pulmón · lower lobe right'],
  ['right middle lobe', 'Pulmón · middle lobe right'],
  ['left upper lobe', 'Pulmón · upper lobe left'],
  ['right upper lobe', 'Pulmón · upper lobe right'],
] as const;

/** El campo de una etiqueta (1 dentro, 0 fuera), con margen y alisado. */
function labelField(labels: Labels, id: number, sigma: number): Field {
  const [nx, ny, nz] = labels.shape;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0, n = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++, n++)
        if (labels.data[n] === id)
          [i, j, k].forEach((v, e) => {
            lo[e] = Math.min(lo[e], v);
            hi[e] = Math.max(hi[e], v);
          });
  const from = lo.map((v) => Math.max(0, v - 6));
  const dim = hi.map((v, e) => Math.min(labels.shape[e] - 1, v + 6) - from[e] + 1) as P3;
  const field = new Field(dim, from.map((v, e) => labels.origin[e] + v * labels.pitch) as P3, labels.pitch);
  for (let k = 0, n = 0; k < dim[2]; k++)
    for (let j = 0; j < dim[1]; j++)
      for (let i = 0; i < dim[0]; i++, n++)
        field.data[n] = labels.data[i + from[0] + nx * (j + from[1] + ny * (k + from[2]))] === id ? 1 : 0;
  return field.blur(sigma);
}
export const labelMesh = (labels: Labels, id: number, sigma: number, rounds: number, level = 0.5): Mesh =>
  taubin(largestIslands(labelField(labels, id, sigma).surface(level)), rounds);

/**
 * Una vértebra derecha y simétrica a partir de la del caso, que viene girada y ladeada: se busca el plano que mejor la refleja en sí misma y
 * se dibuja su mitad izquierda con su reflejo. La malla queda centrada en `center` (mm del caso), con ese plano en x = 0.
 */
export function symmetricVertebra(labels: Labels, id: number, sigma: number, rounds: number, level = 0.5): { mesh: Mesh; center: P3 } {
  const field = labelField(labels, id, sigma);
  const [nx, ny, nz] = field.dim;
  const inside: P3[] = [];
  for (let k = 0, n = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++, n++)
        if (field.data[n] > level && (i + j + k) % 2 === 0)
          inside.push([field.origin[0] + i * field.step, field.origin[1] + j * field.step, field.origin[2] + k * field.step]);
  const center = scale(
    inside.reduce((s, p) => add(s, p), [0, 0, 0] as P3),
    1 / inside.length,
  );
  /** Normal del plano según lo que se ladea y se gira, y cuánto de la vértebra cae sobre sí misma al reflejarla. */
  const normal = ([tilt, turn]: number[]): P3 => unit([1, Math.tan(turn), Math.tan(tilt)]);
  const overlap = (q: number[]): number => {
    const n = normal(q);
    let sum = 0;
    for (const p of inside) {
      const away = dot(sub(p, center), n) - q[2];
      sum += field.at(...sub(p, scale(n, 2 * away)));
    }
    return sum;
  };
  let best = [0, 0, 0];
  let score = overlap(best);
  for (let stride = 1; stride > 0.04; stride /= 2)
    for (let again = true; again;) {
      again = false;
      for (const [e, step] of [0.12, 0.12, 4].entries())
        for (const sign of [-1, 1]) {
          const next = best.map((v, i) => (i === e ? v + sign * step * stride : v));
          const value = overlap(next);
          if (value <= score) continue;
          [best, score, again] = [next, value, true];
        }
    }
  const x = normal(best);
  const y = unit(cross([0, 0, 1], x));
  const z = cross(x, y);
  const origin = add(center, scale(x, best[2]));
  const half = Math.max(nx, ny, nz) * field.step * 0.5 + 6;
  const straight = Field.box([-half, -half, -half], [half, half, half], field.step * 0.8).fill((a, b, c) =>
    field.at(...add(origin, add(scale(x, Math.abs(a)), add(scale(y, b), scale(z, c))))),
  );
  return { mesh: taubin(largestIslands(straight.surface(level)), rounds), center: origin };
}

function mean(P: Float32Array, keep: (i: number) => boolean = () => true): P3 {
  const c: P3 = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < P.length; i += 3)
    if (keep(i)) {
      for (let e = 0; e < 3; e++) c[e] += P[i + e];
      n++;
    }
  return c.map((v) => v / n) as P3;
}

/** La deformación que lleva un punto de s0028 al cuerpo. */
export function registerOrgans(labels: Labels, bones: readonly Bone[], model: Model): Warp {
  const { a, b } = model;
  // semejanza previa: centra y ensancha la caja torácica de s0028 para repartir sus puntos por las líneas φ
  const seat = (x: number, y: number, z: number): P3 => [(x - 4) * 1.08, (y + 3.5) * 1.14 + 11, z];
  const nodes: Node[] = [];
  const pin = (from: P3, to: P3, weight = 0.3) => nodes.push({ from, shift: [to[0] - from[0], to[1] - from[1], to[2] - from[2]], weight });
  const angles = Array.from({ length: 31 }, (_, i) => (-0.44 + (i / 30) * 0.88) * Math.PI);
  for (const side of [-1, 1] as const)
    for (let n = 1; n <= 12; n++) {
      const name = n === 12 && side < 0 ? /^Costilla XII derecha/ : `Costilla ${n} ${side > 0 ? 'izquierda' : 'derecha'}`;
      const phis = angles.map((p) => (side > 0 ? p : Math.PI - p));
      const own = sectionCentres([warpPoints(seat, labelMesh(labels, labels.id(name), 1.2, 2).positions)], phis, a, b);
      const target = sectionCentres(ribClouds(bones, side, n), phis, a, b);
      own.forEach((q, i) => {
        const t = target[i];
        if (q && t) pin(q, t);
      });
    }
  for (let n = 1; n <= 12; n++) {
    const target = bones.find((h) => h.kind === 'vertebra' && h.n === n)!;
    pin(mean(warpPoints(seat, labelMesh(labels, labels.id(`Vértebra T${n}`), 1.2, 0).positions)), mean(target.positions));
  }
  const sternum = labelMesh(labels, labels.id('Esternón'), 1.2, 0).positions;
  const [lo, hi] = bounds(sternum);
  const targets = bones.filter((h) => h.kind === 'sternum').map((h) => h.positions);
  const cloud = new Float32Array(targets.reduce((s, P) => s + P.length, 0));
  targets.reduce((o, P) => (cloud.set(P, o), o + P.length), 0);
  for (let i = 0; i <= 4; i++) {
    const z = lo[2] + 4 + ((hi[2] - lo[2] - 8) * i) / 4;
    const t = 4 + 38 * i;
    pin(
      seat(...mean(sternum, (k) => Math.abs(sternum[k + 2] - z) < 4)),
      mean(cloud, (k) => Math.abs(cloud[k + 2] - t) < 4),
    );
  }
  // el borde inferior del pulmón (la TC es en inspiración) sube al del modelo en fin de espiración, línea a línea
  const first = radialWarp(nodes, 0.05);
  const lobes = LOBES.slice(0, 4).map(([, name]) => warpPoints(seat, labelMesh(labels, labels.id(name), 2.1, 2).positions));
  const moved = lobes.map((P) => warpPoints(first, P));
  [...model.lines.values()].forEach((line, l) => {
    for (const side of [-1, 1] as const) {
      if (side === 1 && l < 2) continue; // a la izquierda, delante, manda la incisura cardiaca
      let low = Infinity;
      let from: P3 | null = null;
      let now: P3 | null = null;
      moved.forEach((Q, m) => {
        for (let i = 0; i < Q.length; i += 3)
          if (Q[i + 2] < low && Math.abs(angleDelta(footPhi(Q[i], Q[i + 1], a, b), line[side])) < 0.05) {
            low = Q[i + 2];
            from = [lobes[m][i], lobes[m][i + 1], lobes[m][i + 2]];
            now = [Q[i], Q[i + 1], Q[i + 2]];
          }
      });
      if (from && now) pin(from, [now[0], now[1], model.lungBorder(line[side]) + 2], 0.12);
    }
  });
  const warp = radialWarp(nodes, 0.05);
  return (x, y, z) => warp(...seat(x, y, z));
}

/** Altura (mm) por encima del borde inferior en la que se reparte lo que se corrige. */
const BASE_REACH = 70;
/**
 * Lleva el borde inferior de los pulmones, ya en el cuerpo, al del modelo: la deformación de `registerOrgans` es blanda y a la izquierda lo
 * dejaba casi 2 cm bajo. Solo estira o encoge en altura la base de los lóbulos, y nada por encima de `BASE_REACH`.
 */
export function seatLungBases(lobes: readonly Mesh[], model: Model): void {
  const { a, b } = model;
  /** De 0 (delante) a π (detrás), a cada lado. */
  const back = (phi: number) => Math.abs(angleDelta(phi, Math.PI / 2));
  for (const side of [-1, 1] as const) {
    const points = lobes.flatMap(({ positions: P }) =>
      Array.from({ length: P.length / 3 }, (_, i) => ({
        P,
        at: 3 * i + 2,
        z: P[3 * i + 2],
        phi: footPhi(P[3 * i], P[3 * i + 1], a, b),
        x: P[3 * i],
      })),
    );
    const own = points.filter((q) => Math.sign(q.x) === side);
    const lows = [...model.lines.values()].map((line, l) => {
      const low = Math.min(...own.filter((q) => Math.abs(angleDelta(q.phi, line[side])) < 0.05).map((q) => q.z));
      // a la izquierda, delante, manda la incisura cardiaca
      return { u: back(line[side]), low, lift: side === 1 && l < 2 ? 0 : model.lungBorder(line[side]) - low };
    });
    for (const q of own) {
      const u = back(q.phi);
      const next = lows.findIndex((s) => s.u > u);
      const [from, to] = next < 0 ? [lows[lows.length - 1], lows[lows.length - 1]] : [lows[Math.max(0, next - 1)], lows[next]];
      const t = to.u > from.u ? clamp((u - from.u) / (to.u - from.u), 0, 1) : 0;
      const [low, lift] = [lerp(from.low, to.low, t), lerp(from.lift, to.lift, t)];
      q.P[q.at] = q.z + lift * (1 - smoothstep(low, low + BASE_REACH, q.z));
    }
  }
}

/** Diafragma: la cara inferior de los pulmones y el corazón, alisada y prolongada hasta la pared costal. */
export function diaphragm(above: readonly Mesh[]): Mesh {
  const step = 4;
  const [nx, ny] = [81, 61];
  const [x0, y0] = [-160, -120];
  let H = new Float64Array(nx * ny).fill(NaN);
  for (const { positions: P } of above)
    for (let i = 0; i < P.length; i += 3) {
      const k = Math.round((P[i] - x0) / step) + nx * Math.round((P[i + 1] - y0) / step);
      if (!(H[k] <= P[i + 2])) H[k] = P[i + 2];
    }
  const sweep = (f: (k: number, from: Float64Array) => number) => {
    const next = H.slice();
    for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) next[i + nx * j] = f(i + nx * j, H);
    H = next;
  };
  const around = [1, -1, nx, -nx];
  for (let v = 0; v < 60; v++)
    sweep((k, h) => {
      if (!Number.isNaN(h[k])) return h[k];
      const known = around.map((d) => h[k + d]).filter((q) => !Number.isNaN(q));
      return known.length ? known.reduce((s, q) => s + q) / known.length : NaN;
    });
  for (let v = 0; v < 7; v++) sweep((k, h) => 0.4 * h[k] + 0.15 * around.reduce((s, d) => s + h[k + d], 0));
  const positions: number[] = [];
  const indices: number[] = [];
  const id = new Int32Array(nx * ny).fill(-1);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const [x, y, h] = [x0 + i * step, y0 + j * step, H[i + nx * j]];
      const spine = Math.abs(x) < 30 && y < -38;
      if (spine || (x / 143) ** 2 + ((y - 4) / 98) ** 2 >= 1 || !Number.isFinite(h)) continue;
      id[i + nx * j] = positions.length / 3;
      positions.push(x, y, h - 2.5);
    }
  for (let j = 0; j < ny - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const [p, q, r, s] = [id[i + nx * j], id[i + 1 + nx * j], id[i + 1 + nx * (j + 1)], id[i + nx * (j + 1)]];
      if (p >= 0 && q >= 0 && r >= 0) indices.push(p, q, r);
      if (p >= 0 && r >= 0 && s >= 0) indices.push(p, r, s);
    }
  return taubin({ positions: new Float32Array(positions), indices: new Uint32Array(indices) }, 6);
}
