/** Aritmética mínima del generador del tórax. Coordenadas en mm: x izquierda del paciente, y anterior, z craneal; z = 0 en la unión xifoesternal. */
export type P3 = [number, number, number];

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Campana sin normalizar de desviación `s`. */
export const bell = (d: number, s: number): number => Math.exp(-(d * d) / (2 * s * s));
/** Mínimo suave polinómico: une dos campos con un filete de anchura `k`. */
export const smin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
export const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);

export const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: P3, b: P3): P3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: P3, k: number): P3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: P3, b: P3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: P3): number => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: P3): P3 => scale(a, 1 / length(a));
export const mix = (a: P3, b: P3, t: number): P3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Interpolación de Catmull-Rom de una tabla de puntos (cualquier dimensión) en el índice real `u`. */
export function spline(nodes: readonly (readonly number[])[], u: number): number[] {
  const last = nodes.length - 1;
  const i = clamp(Math.floor(u), 0, last - 1);
  const t = clamp(u - i, 0, 1);
  const at = (k: number) => nodes[clamp(k, 0, last)];
  const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
  return b.map(
    (_, e) => b[e] + 0.5 * t * (c[e] - a[e] + t * (2 * a[e] - 5 * b[e] + 4 * c[e] - d[e] + t * (3 * (b[e] - c[e]) + d[e] - a[e]))),
  );
}

/** Distancia a una cápsula de radio variable. */
export function capsule(p: P3, a: P3, b: P3, ra: number, rb: number): number {
  const ab = sub(b, a);
  const ap = sub(p, a);
  const t = clamp(dot(ap, ab) / dot(ab, ab), 0, 1);
  return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t) - lerp(ra, rb, t);
}

/** Distancia aproximada a un elipsoide girado `turnZ` (planta) y `turnY` (frente). */
export function ellipsoid(x: number, y: number, z: number, c: P3, r: P3, turnZ = 0, turnY = 0): number {
  let u = x - c[0];
  let v = y - c[1];
  let w = z - c[2];
  if (turnZ) {
    const s = Math.sin(turnZ);
    const k = Math.cos(turnZ);
    [u, v] = [u * k + v * s, -u * s + v * k];
  }
  if (turnY) {
    const s = Math.sin(turnY);
    const k = Math.cos(turnY);
    [u, w] = [u * k + w * s, -u * s + w * k];
  }
  const k0 = Math.hypot(u / r[0], v / r[1], w / r[2]);
  const k1 = Math.hypot(u / r[0] ** 2, v / r[1] ** 2, w / r[2] ** 2);
  return k1 < 1e-9 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1;
}

/** Ángulo φ del pie de la normal a la elipse (a, b) que pasa por (x, y): la línea de piel desde la que la sonda ve ese punto. */
export function footPhi(x: number, y: number, a: number, b: number): number {
  let phi = Math.atan2(y / b, x / a);
  for (let i = 0; i < 12; i++) {
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    const f = (a * a - b * b) * c * s - x * a * s + y * b * c;
    const d = (a * a - b * b) * (c * c - s * s) - x * a * c - y * b * s;
    phi -= clamp(f / d, -0.3, 0.3);
  }
  return phi;
}

/** Diferencia de ángulos en (−π, π]. */
export const angleDelta = (a: number, b: number): number => Math.atan2(Math.sin(a - b), Math.cos(a - b));
