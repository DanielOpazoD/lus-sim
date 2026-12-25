import { Field } from './field';
import { bell, capsule, clamp, ellipsoid, lerp, smax, smin, smoothstep, spline, type P3 } from './math';
import { BP_FORWARD, BP_XIPHOID } from './register';
import { BODY_ANGLES } from './sources';

/**
 * La piel, esculpida como campo implícito (autoría propia) en el marco del modelo. El tronco bajo sigue el perfil corporal de BodyParts3D; de
 * la mitad del tórax hacia arriba, la elipse del modelo con el relieve de los músculos. Los brazos van en alto (la axila y el costado a la
 * vista) y el cuello, los brazos y el abdomen se desvanecen al dibujar. Es simétrica: todo se define para x ≥ 0.
 */
export interface Skin {
  /** Distancia aproximada a la piel (mm), negativa dentro. */
  distance(x: number, y: number, z: number): number;
}

/** Hombro y codo del brazo en alto (lado izquierdo del paciente). */
export const ARM = { shoulder: [174, -10, 202] as P3, elbow: [232, 14, 330] as P3 };
export const NIPPLE: P3 = [104, 87, 30];

/** Eje de la clavícula, en S: la altura es la del modelo en cada línea; la planta, la habitual. */
export const CLAVICLE: readonly P3[] = [
  [18, 57, 165],
  [40, 67, 168],
  [66, 65, 172],
  [92, 50, 176.5],
  [116, 31, 182],
  [134, 18, 186.5],
  [146, 12, 189],
];
/** Punto del eje de la clavícula a la distancia lateral `x`. */
function clavicleAt(x: number): P3 {
  const last = CLAVICLE.length - 1;
  const v = clamp(x, CLAVICLE[0][0], CLAVICLE[last][0]);
  let i = 0;
  while (i < last - 1 && v > CLAVICLE[i + 1][0]) i++;
  const p = spline(CLAVICLE, i + (v - CLAVICLE[i][0]) / (CLAVICLE[i + 1][0] - CLAVICLE[i][0]));
  return [v, p[1], p[2]];
}

/** Semiejes A (ancho) y B (hondo) y centro C (en y) de la sección del tronco por alturas; entre z = −60 y 70, la elipse del modelo. */
const TRUNK: readonly (readonly [number, number, number, number])[] = [
  [-60, 160, 113, 0],
  [20, 160, 113, 0],
  [70, 161, 113, 0],
  [100, 156, 108, -2],
  [130, 144, 98, -6],
  [160, 124, 88, -12],
  [180, 105, 80, -17],
  [200, 82, 70, -19],
  [225, 64, 63, -17],
  [255, 57, 60, -8],
  [300, 56, 62, 2],
  [340, 56, 62, 6],
];

/** Tabla por alturas, cada 2 mm, alisada con una gaussiana de 10 mm: los nudos no dejan aristas horizontales. */
function trunkTable(): (z: number) => P3 {
  const linear = (z: number) => {
    let i = 0;
    while (i < TRUNK.length - 2 && z > TRUNK[i + 1][0]) i++;
    const t = clamp((z - TRUNK[i][0]) / (TRUNK[i + 1][0] - TRUNK[i][0]), 0, 1);
    return [1, 2, 3].map((e) => lerp(TRUNK[i][e], TRUNK[i + 1][e], t));
  };
  const rows = Array.from({ length: 351 }, (_, k) => {
    const sum = [0, 0, 0];
    let total = 0;
    for (let q = -12; q <= 12; q++) {
      const w = bell(2 * q, 10);
      const v = linear(-340 + 2 * k + 2 * q);
      total += w;
      for (let e = 0; e < 3; e++) sum[e] += w * v[e];
    }
    return sum.map((v) => v / total);
  });
  return (z) => {
    const v = clamp((z + 340) / 2, 0, 349.999);
    const k = Math.floor(v);
    return [0, 1, 2].map((e) => lerp(rows[k][e], rows[k + 1][e], v - k)) as P3;
  };
}

/** Perfil corporal de BodyParts3D en radios desde (0, centro), simétrico y alisado (12 mm en altura, 4° en giro). */
function bodyTable(profile: { rows: number; data: Float32Array }) {
  const F = profile.data;
  const stride = BODY_ANGLES + 1;
  const radius = (row: number, theta: number) => {
    const r = clamp(row, 0, 9) * stride + 1;
    let u = ((theta / (2 * Math.PI)) * BODY_ANGLES) % BODY_ANGLES;
    if (u < 0) u += BODY_ANGLES;
    const k = Math.floor(u);
    return lerp(F[r + (k % BODY_ANGLES)], F[r + ((k + 1) % BODY_ANGLES)], u - k);
  };
  const symmetric = (row: number, theta: number) => {
    const h = 0.05;
    let sum = 0;
    for (const t of [theta, Math.PI - theta]) sum += 2 * radius(row, t) + radius(row, t - h) + radius(row, t + h);
    return sum / 8;
  };
  const centre = (row: number) => F[clamp(row, 0, 9) * stride] + BP_FORWARD;
  const along = (f: (row: number) => number, z: number) => {
    const q = clamp((z + BP_XIPHOID + 400) / 40, 0, 9.999);
    const i = Math.floor(q);
    return spline([[f(i - 1)], [f(i)], [f(i + 1)], [f(i + 2)]], 1 + q - i)[0];
  };
  const turns = 91;
  const heights = 101;
  const step = 4;
  const z0 = -320;
  const smoothed = (f: (k: number) => number, k: number) => {
    let sum = 0;
    let total = 0;
    for (let q = -9; q <= 9; q++) {
      const w = bell(q * step, 12);
      sum += w * f(clamp(k + q, 0, heights - 1));
      total += w;
    }
    return sum / total;
  };
  const rawR = new Float64Array(turns * heights);
  const rawC = Array.from({ length: heights }, (_, k) => along(centre, z0 + k * step));
  for (let k = 0; k < heights; k++)
    for (let i = 0; i < turns; i++) rawR[k * turns + i] = along((row) => symmetric(row, ((2 * i - 90) * Math.PI) / 180), z0 + k * step);
  const turnWeights = [0.054, 0.244, 0.404, 0.244, 0.054];
  const folded = (i: number) => (i < 0 ? -i : i >= turns ? 2 * turns - 2 - i : i);
  const R = new Float64Array(turns * heights);
  const C = Array.from({ length: heights }, (_, k) => smoothed((q) => rawC[q], k));
  for (let k = 0; k < heights; k++)
    for (let i = 0; i < turns; i++)
      R[k * turns + i] = smoothed((q) => turnWeights.reduce((s, w, e) => s + w * rawR[q * turns + folded(i + e - 2)], 0), k);
  const at = (z: number) => clamp((z - z0) / step, 0, heights - 1.001);
  return {
    centre(z: number): number {
      const k = Math.floor(at(z));
      return lerp(C[k], C[k + 1], at(z) - k);
    },
    radius(theta: number, z: number): number {
      const k = Math.floor(at(z));
      const u = clamp((theta * 90) / Math.PI + 45, 0, turns - 1.001);
      const i = Math.floor(u);
      const row = (q: number) => lerp(R[q * turns + i], R[q * turns + i + 1], u - i);
      return lerp(row(k), row(k + 1), at(z) - k);
    },
  };
}

/**
 * La pared anterior, de la clavícula al borde inferior del pectoral: hasta dónde llega en `y` (mm) a cada altura y, de 20 en 20 mm, a cada
 * distancia lateral. Con los brazos en alto es una sola pendiente, sin surco bajo la clavícula: las pendientes siguen a las del contorno del
 * caso s0028 (TC, brazos en alto), donde al perfil le faltan menos de 0,5 mm para ser convexo; la profundidad, a la elipse del modelo.
 */
const CHEST: readonly (readonly [z: number, ...y: number[]])[] = [
  [0, 107, 109, 110, 108, 102, 92, 78, 56, 28],
  [20, 107, 109, 110, 109, 103, 93, 79, 58, 30],
  [40, 106, 108, 110, 109, 104, 95, 81, 61, 34],
  [60, 104, 107, 109, 109, 105, 97, 84, 65, 40],
  [80, 101, 104, 107, 108, 105, 98, 86, 69, 46],
  [100, 97, 100, 104, 105, 103, 97, 87, 72, 51],
  [120, 91, 95, 99, 101, 100, 95, 86, 73, 54],
  [140, 84, 88, 93, 95, 94, 90, 83, 72, 57],
  [160, 77, 81, 86, 88, 87, 83, 77, 68, 57],
  [180, 68, 72, 77, 79, 78, 75, 69, 61, 53],
  [200, 58, 62, 66, 67, 66, 63, 58, 52, 46],
];
/** El vientre del pectoral mayor (mm sobre esa pendiente): en abanico, con el borde de abajo subiendo hacia la axila. */
function pectoral(x: number, z: number): number {
  const border = 34 + 0.0052 * Math.max(0, x - 48) ** 2;
  return 7.5 * smoothstep(-20, 30, z - border) * (1 - smoothstep(78, 172, z)) * smoothstep(0, 62, x) * (1 - smoothstep(122, 196, x));
}
/** La clavícula se insinúa: poco más de un milímetro sobre la pendiente. */
const clavicleHint = (x: number, z: number): number =>
  1.6 * bell(z - clavicleAt(x)[2], 10) * smoothstep(12, 40, x) * (1 - smoothstep(100, 135, x));
const chestAt = (x: number, z: number): number => {
  const v = clamp((z - CHEST[0][0]) / 20, 0, CHEST.length - 1);
  const row = spline(CHEST, v).slice(1);
  return (
    spline(
      row.map((y) => [y]),
      clamp(x / 20, 0, row.length - 1),
    )[0] +
    pectoral(x, z) +
    clavicleHint(x, z)
  );
};
/** Cuánto manda esa pared frente al resto del cuerpo: nada sobre la clavícula, en el abdomen, en el hombro ni en el costado. */
const chestShare = (x: number, y: number, z: number): number =>
  smoothstep(5, 45, y) * smoothstep(-5, 45, z) * (1 - smoothstep(160 + 0.1 * x, 208 + 0.1 * x, z)) * (1 - smoothstep(116, 178, x));

/** Altura del reborde costal a la distancia `x` de la línea media. */
const costalMargin = (x: number): number => -8 - 0.9 * Math.max(0, x - 8);

/** Relieve del tronco (mm hacia fuera de su sección): surcos y masas musculares. */
function relief(x: number, y: number, z: number): number {
  let h = 0;
  const front = smoothstep(-10, 40, y);
  const back = smoothstep(-10, -40, y);
  if (front > 0) {
    h -= front * 5 * bell(x, 13) * smoothstep(0, 40, z) * (1 - smoothstep(140, 165, z)); // surco esternal
    h -= front * 2 * bell(x, 8) * smoothstep(-172, -140, z) * (1 - smoothstep(-45, -8, z)); // línea alba
    h -= front * 3.2 * bell(x, 19) * bell(z + 14, 18); // hueco epigástrico
    const margin = z - costalMargin(x);
    h += front * 1.9 * bell(margin - 9, 21) * smoothstep(14, 50, x) * (1 - smoothstep(92, 138, x)); // reborde costal
    h -= front * 1.5 * bell(margin + 24, 24) * smoothstep(18, 55, x) * (1 - smoothstep(80, 128, x));
    h += front * 4 * bell(x - 72, 32) * bell(z - 2, 28); // pared sobre los cartílagos 5.º–7.º
    h += front * 2.2 * bell(x - 38, 21) * smoothstep(-215, -165, z) * (1 - smoothstep(-75, -20, z)); // rectos
    for (const cut of [-62, -102, -140])
      h -= front * 0.6 * bell(z - cut - 0.06 * x, 7) * smoothstep(6, 18, x) * (1 - smoothstep(48, 66, x)); // intersecciones tendinosas
    h -= front * 1.7 * bell(x - 76 - 0.05 * (z + 130), 10) * smoothstep(-210, -165, z) * (1 - smoothstep(-95, -50, z)); // línea semilunar
    const navel = Math.hypot(x, (z + 163) * 0.72);
    h -= front * 11 * bell(navel, 5.2);
    h += front * 1.6 * bell(navel - 12, 4.5) * (0.6 + 0.4 * smoothstep(-6, 6, z + 163)); // ombligo, con su pliegue de arriba
  }
  if (back > 0) {
    h -= back * 5 * bell(x, 15) * smoothstep(-40, 10, z) * (1 - smoothstep(150, 200, z)); // surco de la espalda
    h -= back * 3 * bell(x, 17) * smoothstep(-215, -170, z) * (1 - smoothstep(-60, -10, z));
    h += back * 3.5 * bell(x - 38, 19) * smoothstep(-215, -150, z) * (1 - smoothstep(60, 130, z)); // erectores
    h += back * 7.5 * bell(x - 96, 30) * smoothstep(-80, 0, z) * (1 - smoothstep(60, 110, z)); // dorsal ancho
    h -= back * 1.8 * bell(x - 60 - 0.1 * (z - 90), 13) * smoothstep(15, 45, z) * (1 - smoothstep(135, 165, z)); // borde medial de la escápula
    h -= back * 1.2 * bell(z - 140 - 0.18 * (x - 100), 13) * smoothstep(62, 85, x) * (1 - smoothstep(125, 145, x)); // bajo la espina de la escápula
    const knobs = 0.5 + 0.5 * Math.cos(((z + 8) * 2 * Math.PI) / 23.3);
    h += back * (0.3 * knobs * knobs) * bell(x, 6) * smoothstep(-190, -150, z) * (1 - smoothstep(150, 185, z)); // apófisis espinosas
    h += back * 3.2 * bell(Math.hypot(x, z - 208), 9); // vértebra prominente
  }
  const flank = 1 - smoothstep(0, 50, Math.abs(y - 30));
  if (flank > 0)
    for (let i = 0; i < 5; i++) {
      const digit = z - (48 - 27 * i) - 0.62 * (y - 30);
      h += flank * smoothstep(116, 148, x) * (1.2 - 0.14 * i) * bell(digit, 8); // digitaciones del serrato anterior
    }
  return h;
}

export function createSkin(profile: { rows: number; data: Float32Array }): Skin {
  const trunk = trunkTable();
  const body = bodyTable(profile);
  const distance = (X: number, y: number, z: number): number => {
    const x = Math.abs(X);
    const p: P3 = [x, y, z];
    const [A, B, C] = trunk(z);
    const w = smoothstep(-75, 30, z); // 0, el perfil de BodyParts3D; 1, la elipse
    const cy = w < 1 ? lerp(body.centre(z), C, w) : C;
    const theta = Math.atan2(y - cy, x);
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const off = cy - C;
    const qa = (c / A) ** 2 + (s / B) ** 2;
    const qb = (2 * off * s) / B ** 2;
    const ellipse = (-qb + Math.sqrt(qb * qb - 4 * qa * ((off / B) ** 2 - 1))) / (2 * qa);
    const R = (w < 1 ? lerp(body.radius(theta, z), ellipse, w) : ellipse) + relief(x, y, z);
    let d = (Math.hypot(x, y - cy) - R) * 0.93;
    const join = (e: number, k: number) => {
      d = smin(d, e, k);
    };
    // pectoral mayor: el pliegue axilar anterior, hacia el húmero en alto; el vientre es la pared anterior (`CHEST`)
    join(capsule(p, [100, 56, 102], [180, 12, 208], 31, 28), 34);
    // dorsal ancho y redondo mayor: el pliegue axilar posterior, que sube seguido del costado al brazo y tapa la cabeza del húmero
    join(capsule(p, [120, -48, 24], [146, -42, 108], 25, 22), 36);
    join(capsule(p, [146, -42, 108], [172, -28, 174], 22, 34), 28);
    // la escápula y sus músculos, girada por el brazo en alto
    join(ellipsoid(x, y, z, [96, -77, 100], [51, 27, 77], 0.3, 0.42), 20);
    join(capsule(p, [60, -70, 158], [156, -42, 188], 17, 28), 40);
    join(capsule(p, [118, -58, 118], [158, -44, 170], 21, 30), 28); // infraespinoso y redondos, hasta el húmero
    // cuello: la columna de atrás, el trapecio, los escalenos y el esternocleidomastoideo con sus dos cabezas
    const q: P3 = [Math.hypot(x, 12), y, z]; // sin arista en la línea media
    join(capsule(q, [18, -34, 340], [24, -42, 240], 35, 33), 30);
    join(capsule(q, [20, -40, 284], [130, -35, 200], 24, 30), 50);
    join(capsule(q, [34, -58, 208], [122, -48, 194], 24, 22), 30);
    join(capsule(p, [54, 10, 204], [40, 0, 340], 22, 20), 44);
    join(capsule(p, [12, 50, 169], [56, -8, 340], 6.5, 13), 20);
    join(capsule(p, [38, 57, 175], [52, 6, 280], 5, 11), 24);
    join(ellipsoid(x, y, z, [0, 42, 264], [12, 13, 19]), 22); // laringe
    join(ellipsoid(x, y, z, [0, 38, 226], [15, 13, 30]), 20); // tráquea
    // el brazo en alto nace del costado como un cono: debajo no cuelga nada, y entre los dos pliegues queda el hueco de la axila
    join(capsule(p, [130, -8, 90], ARM.shoulder, 23, 42), 28);
    join(capsule(p, ARM.shoulder, ARM.elbow, 41, 37), 30);
    join(capsule(p, [146, -38, 192], [204, -14, 262], 28, 27), 34); // deltoides, recogido sobre el acromion
    join(capsule(p, [132, 32, 176], [184, 16, 222], 24, 28), 26); // haz anterior del deltoides, que nace en la clavícula
    join(capsule(p, [184, 10, 226], [222, 26, 312], 28, 27), 40);
    join(capsule(p, [186, -30, 222], [224, -14, 316], 29, 27), 40);
    // el omohioideo, los escalenos y la grasa llenan el hueco de encima de la clavícula hasta el trapecio
    join(capsule(p, [40, 47, 184], [120, 10, 195], 19, 21), 30);
    join(capsule(p, [40, 24, 206], [112, -12, 207], 21, 22), 28);
    const axis = clavicleAt(x);
    const slope = smoothstep(30, 110, x);
    const run = 1 / Math.hypot(1, 0.32 - 1.05 * slope);
    join(Math.hypot(x - axis[0], (y - axis[1] - 1) * run, (z - axis[2]) * run) - 10 * smoothstep(8, 40, x), 22);
    const share = chestShare(x, y, z);
    if (share > 0) {
      const slope = Math.hypot(1, (chestAt(x + 2, z) - chestAt(Math.max(0, x - 2), z)) / 4, (chestAt(x, z + 2) - chestAt(x, z - 2)) / 4);
      d = lerp(d, (y - chestAt(x, z)) / slope, share);
    }
    d = smax(d, -ellipsoid(x, y, z, [0, 81, 177], [12, 14, 12]), 13); // escotadura
    join(ellipsoid(x, y, z, [NIPPLE[0], NIPPLE[1] - 1.5, NIPPLE[2]], [12.5, 4.6, 12.5]), 7); // areola
    return smin(d, ellipsoid(x, y, z, [NIPPLE[0] + 0.5, NIPPLE[1] + 1.5, NIPPLE[2]], [3.3, 4.2, 3.3]), 3.4);
  };
  return { distance };
}

/** Rejilla simétrica del campo de la piel (positivo dentro), de z = −290 a 350. */
export function skinField(skin: Skin, step: number): Field {
  const half = Math.ceil(290 / step);
  const field = new Field([2 * half + 1, Math.ceil(300 / step) + 1, Math.ceil(640 / step) + 1], [-half * step, -150, -290], step);
  const [nx, ny, nz] = field.dim;
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++) {
      const mid = half + nx * (j + ny * k);
      for (let i = 0; i <= half; i++)
        field.data[mid + i] = field.data[mid - i] = -skin.distance(i * step, -150 + j * step, -290 + k * step);
    }
  return field;
}
