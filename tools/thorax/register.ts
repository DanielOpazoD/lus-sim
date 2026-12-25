import { footPhi, angleDelta, clamp, type P3 } from './math';
import { warpPoints, type Warp } from './mesh';
import type { Bone } from './sources';
import type { Model, Side } from './model';

/**
 * Registro, SOLO de presentación: en vez de traducir la sonda en cada cuadro, la anatomía visible se deforma UNA vez, fuera de línea. Una
 * función de base radial 3D (núcleo r³ y parte afín) lleva el centro de cada costilla, en cada línea del tórax, a la altura que esa costilla
 * tiene en el modelo en esa misma línea. Después (φ, z) significan lo mismo en los dos cuerpos.
 */
export interface Node {
  from: P3;
  shift: P3;
  /** Rigidez: cuanto menor, peor se cumple. */
  weight: number;
}

function solve(A: Float64Array[], B: number[][]): number[][] {
  const n = B.length;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    [B[c], B[p]] = [B[p], B[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      if (!f) continue;
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      for (let k = 0; k < 3; k++) B[r][k] -= f * B[c][k];
    }
  }
  for (let c = n - 1; c >= 0; c--)
    for (let q = 0; q < 3; q++) {
      let s = B[c][q];
      for (let k = c + 1; k < n; k++) s -= A[c][k] * B[k][q];
      B[c][q] = s / A[c][c];
    }
  return B;
}

export function radialWarp(nodes: readonly Node[], stiffness = 0.02): Warp {
  const unit = 0.01;
  const n = nodes.length;
  const P = nodes.map((q) => q.from.map((v) => v * unit));
  const kernel = (a: number[], x: number, y: number, z: number) => {
    const r2 = (a[0] - x) ** 2 + (a[1] - y) ** 2 + (a[2] - z) ** 2;
    return r2 * Math.sqrt(r2);
  };
  const A = Array.from({ length: n + 4 }, () => new Float64Array(n + 4));
  const B: number[][] = Array.from({ length: n + 4 }, () => [0, 0, 0]);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) A[i][j] = kernel(P[i], P[j][0], P[j][1], P[j][2]);
    A[i][i] += stiffness / nodes[i].weight;
    [1, ...P[i]].forEach((v, g) => {
      A[i][n + g] = A[n + g][i] = v;
    });
    B[i] = [...nodes[i].shift];
  }
  const W = solve(A, B);
  return (X, Y, Z) => {
    const [x, y, z] = [X * unit, Y * unit, Z * unit];
    const out = [X, Y, Z];
    for (let e = 0; e < 3; e++) out[e] += W[n][e] + W[n + 1][e] * x + W[n + 2][e] * y + W[n + 3][e] * z;
    for (let i = 0; i < n; i++) {
      const k = kernel(P[i], x, y, z);
      for (let e = 0; e < 3; e++) out[e] += k * W[i][e];
    }
    return out;
  };
}

/** Centro de la sección de una costilla (varias nubes de puntos) bajo cada línea φ; null donde la costilla no llega. */
export function sectionCentres(
  clouds: readonly Float32Array[],
  phis: readonly number[],
  a: number,
  b: number,
  tolerance = 0.025,
): (P3 | null)[] {
  const acc = phis.map(() => ({ lo: Infinity, hi: -Infinity, x: 0, y: 0, n: 0 }));
  for (const P of clouds)
    for (let i = 0; i < P.length; i += 3) {
      const phi = footPhi(P[i], P[i + 1], a, b);
      phis.forEach((line, k) => {
        if (Math.abs(angleDelta(phi, line)) >= tolerance) return;
        const s = acc[k];
        s.lo = Math.min(s.lo, P[i + 2]);
        s.hi = Math.max(s.hi, P[i + 2]);
        s.x += P[i];
        s.y += P[i + 1];
        s.n++;
      });
    }
  return acc.map((s) => (s.n > 8 ? [s.x / s.n, s.y / s.n, (s.lo + s.hi) / 2] : null));
}

export const ribClouds = (bones: readonly Bone[], side: Side, n: number): Float32Array[] =>
  bones.filter((h) => h.side === side && h.n === n && (h.kind === 'rib' || h.kind === 'cartilage')).map((h) => h.positions);

/** Punta del xifoides de BodyParts3D sobre la unión xifoesternal (mm). */
export const BP_XIPHOID = 18.26;
/** La piel de BodyParts3D cae sobre la elipse del modelo al adelantarla esto (mm). */
export const BP_FORWARD = 23.5;

/**
 * La parrilla de BodyParts3D sobre la del modelo. Semejanza: la caja ósea se ensancha un 12 % y se aplana un 5 % para dejar pared bajo la
 * piel. Después la función radial: en altura, hasta la del modelo; en hondura, solo parte del camino (el tórax real se estrecha arriba y el
 * del modelo no), y nada por detrás, donde la columna se queda en su sitio.
 */
export function registerCage(source: readonly Bone[], model: Model): Bone[] {
  const { a, b } = model;
  const bones = source.map((h) => ({ ...h, positions: warpPoints((x, y, z) => [x * 1.12, y * 0.95 + 17.5, z - BP_XIPHOID], h.positions) }));
  const nodes: Node[] = [];
  const outward = (phi: number) => {
    const l = Math.hypot(b * Math.cos(phi), a * Math.sin(phi));
    return [(b * Math.cos(phi)) / l, (a * Math.sin(phi)) / l];
  };
  for (const side of [-1, 1] as const)
    for (let n = 1; n <= 12; n++) {
      const targets = lateralLines(side, 9)
        .map((phi) => model.rib(n, side, phi))
        .filter((t) => t !== null);
      const centres = sectionCentres(
        ribClouds(bones, side, n),
        targets.map((t) => t.phi),
        a,
        b,
      );
      centres.forEach((q, i) => {
        if (!q) return;
        const { phi, z, point } = targets[i];
        const [nx, ny] = outward(phi);
        const depth = (v: P3) => (a * Math.cos(phi) - v[0]) * nx + (b * Math.sin(phi) - v[1]) * ny;
        const share = n === 1 ? 0.12 : n <= 5 ? 0.38 : 0.2;
        const out = clamp((depth(q) - depth(point)) * share, -4, 20) * clamp((q[1] + 75) / 55, 0, 1);
        nodes.push({ from: q, shift: [nx * out, ny * out, z - q[2]], weight: n === 1 ? 0.05 : n === 2 ? 0.3 : 1 });
      });
    }
  const { zTop, zAngle, zTip } = model.sternum;
  for (const x of [-12, 0, 12])
    for (const [z, target, y] of [
      [161 - BP_XIPHOID, zTop, 53],
      [121 - BP_XIPHOID, zAngle, 80],
      [0, 0, 102],
      [-BP_XIPHOID, zTip, 102],
    ])
      nodes.push({ from: [x, y, z], shift: [0, 0, target - z], weight: 1 });
  const warp = radialWarp(nodes);
  return bones.map((h) => ({ ...h, positions: warpPoints(warp, h.positions) }));
}

/** Líneas φ de un lado cada `stepDeg` grados, de la columna al esternón. */
function lateralLines(side: Side, stepDeg: number): number[] {
  const out: number[] = [];
  for (let d = -80; d < 88; d += stepDeg) out.push(side > 0 ? (d * Math.PI) / 180 : Math.PI - (d * Math.PI) / 180);
  return out;
}

export interface Fit {
  n: number;
  mean: number;
  p95: number;
  max: number;
}
function summarize(errors: readonly number[]): Fit {
  const v = errors.map(Math.abs).sort((x, y) => x - y);
  return {
    n: v.length,
    mean: v.reduce((s, x) => s + x, 0) / v.length,
    p95: v[Math.floor(0.95 * v.length)],
    max: v[v.length - 1],
  };
}
/** Diferencia de altura (cuerpo − modelo) de costillas y espacios en las nueve líneas del tórax, que no se usaron para ajustar. */
export function measureFit(bones: readonly Bone[], model: Model): { ribs: Fit; spaces: Fit } {
  const ribs: number[] = [];
  const spaces: number[] = [];
  for (const side of [-1, 1] as const)
    for (const line of model.lines.values()) {
      let previous: number | null = null;
      for (let n = 2; n <= 12; n++) {
        const target = model.rib(n, side, line[side]);
        const found = sectionCentres(ribClouds(bones, side, n), [line[side]], model.a, model.b)[0];
        const error = target && found ? found[2] - target.z : null;
        if (error !== null) {
          ribs.push(error);
          if (previous !== null) spaces.push((error + previous) / 2);
        }
        previous = error;
      }
    }
  return { ribs: summarize(ribs), spaces: summarize(spaces) };
}
