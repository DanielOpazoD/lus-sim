import type { Extra } from './cage';
import { Field } from './field';
import {
  bell,
  capsule,
  clamp,
  cross,
  dot,
  ellipsoid,
  lerp,
  mix,
  scale,
  smax,
  smin,
  smoothstep,
  spline,
  sub,
  unit,
  add,
  type P3,
} from './math';
import { bounds, largestIslands, mirror, taubin, warpPoints, type Mesh } from './mesh';
import { ARM, CLAVICLE, type Skin } from './skin';
import type { Bone } from './sources';

/**
 * Lo que ninguna fuente libre a mano trae, esculpido (autoría propia) sobre los puntos del modelo: clavículas, escápulas, húmeros, los
 * cartílagos 8.º–10.º, los discos y las tres últimas vértebras cervicales. Son formas anatómicas simplificadas, no segmentaciones.
 */

const flip = (p: P3): P3 => [-p[0], p[1], p[2]];
const onLeft = (x: Omit<Extra, 'name'>, name: string): Extra[] => [
  { ...x, name: `left ${name}` },
  {
    ...x,
    name: `right ${name}`,
    box: [
      [-x.box[1][0], x.box[0][1], x.box[0][2]],
      [-x.box[0][0], x.box[1][1], x.box[1][2]],
    ],
    distance: (p) => x.distance(flip(p)),
  },
];
const boxOf = (points: readonly P3[], margin: number): [P3, P3] => {
  const [lo, hi] = bounds(points.flat());
  return [lo.map((v) => v - margin) as P3, hi.map((v) => v + margin) as P3];
};

/** Malla de un campo definido para x ≥ 0 y su reflejo. */
function pair(distance: (p: P3) => number, box: [P3, P3], step: number, rounds = 5): { left: Mesh; right: Mesh } {
  const field = Field.box(box[0], box[1], step).fill((x, y, z) => -distance([x, y, z]));
  const left = taubin(largestIslands(field.surface()), rounds);
  return { left, right: mirror(left) };
}

/**
 * Clavícula: eje en S, extremo esternal grueso, diáfisis ovalada y tercio lateral aplanado de arriba abajo. Un menisco de cartílago la asienta
 * en la escotadura del manubrio.
 */
export function clavicles(): Extra[] {
  const N = 72;
  const path = Array.from({ length: N + 1 }, (_, i) => spline(CLAVICLE, (i / N) * (CLAVICLE.length - 1)) as P3);
  // semiejes de la sección (de delante atrás, de arriba abajo) por fracción del eje
  const section: number[][] = [
    [10.5, 11.5],
    [8, 8.4],
    [6.4, 6],
    [6.2, 5.6],
    [6.6, 5.4],
    [8.4, 5],
    [10, 4.6],
  ];
  const distance = (p: P3): number => {
    let best = Infinity;
    let at = 0;
    for (let i = 0; i < N; i++) {
      const ab = sub(path[i + 1], path[i]);
      const t = clamp(dot(sub(p, path[i]), ab) / dot(ab, ab), 0, 1);
      const q = sub(p, mix(path[i], path[i + 1], t));
      const d = dot(q, q);
      if (d < best) {
        best = d;
        at = i + t;
      }
    }
    const i = Math.min(N - 1, Math.floor(at));
    const along = unit(sub(path[i + 1], path[i]));
    const side = unit(cross([0, 0, 1], along));
    const up = cross(along, side);
    const q = sub(p, mix(path[i], path[i + 1], at - i));
    const [front, tall] = spline(section, (at / N) * (section.length - 1));
    const [a, b, c] = [dot(q, side), dot(q, up), dot(q, along)];
    const k0 = Math.hypot(a / front, b / tall, c / 5);
    const k1 = Math.hypot(a / front ** 2, b / tall ** 2, c / 25);
    return k1 < 1e-6 ? -tall : (k0 * (k0 - 1)) / k1;
  };
  const disc = (p: P3) => ellipsoid(p[0], p[1], p[2], [13.5, 55, 160], [6, 10, 11], 0.3, -0.5);
  return [
    ...onLeft({ cartilage: true, fillet: 2.5, box: boxOf([[13.5, 55, 160]], 14), distance: disc }, 'sternoclavicular disc'),
    ...onLeft({ cartilage: false, fillet: 1.2, box: boxOf(path, 14), distance }, 'clavicle'),
  ];
}

/** Distancia con signo a un polígono cerrado del plano (negativa dentro). */
function polygonDistance(points: readonly number[][], x: number, y: number): number {
  let d = Infinity;
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i];
    const [bx, by] = points[j];
    const ex = bx - ax;
    const ey = by - ay;
    const t = clamp(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey), 0, 1);
    d = Math.min(d, Math.hypot(x - ax - t * ex, y - ay - t * ey));
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside ? -d : d;
}

/** Ángulos de la escápula: las alturas y la línea del borde medial, del modelo; la hondura, sobre las costillas y bajo la piel real. */
const GLENOID: P3 = [141, -39, 156];
/** Contorno de la lámina en su plano (mm): u hacia la glenoidea desde el borde medial, v hacia arriba desde el ángulo inferior. */
const BLADE: number[][] = [
  [8, -2],
  [-2, 12],
  [-8, 45],
  [-10, 80],
  [-8, 112],
  [-3, 138],
  [6, 152],
  [18, 150],
  [34, 145],
  [47, 140],
  [57, 146],
  [70, 156],
  [80, 158],
  [81, 142],
  [77, 126],
  [66, 112],
  [50, 82],
  [37, 50],
  [30, 27],
  [22, 7],
];
/** Hondura (hacia la espalda) que necesita la lámina en cada punto de su plano para pasar por fuera de las costillas. */
function clearance(ribs: readonly Bone[], toPlane: (p: P3) => P3): (a: number, b: number) => number {
  const step = 4;
  const [na, nb] = [30, 46];
  const [a0, b0] = [-20, -10];
  const need = new Float64Array(na * nb).fill(-20);
  for (const { positions: P } of ribs)
    for (let i = 0; i < P.length; i += 3) {
      const [a, b, c] = toPlane([P[i], P[i + 1], P[i + 2]]);
      const [u, v] = [Math.round((a - a0) / step), Math.round((b - b0) / step)];
      for (let j = v - 1; j <= v + 1; j++)
        for (let k = u - 1; k <= u + 1; k++)
          if (k >= 0 && k < na && j >= 0 && j < nb) need[j * na + k] = Math.max(need[j * na + k], c + 4.5);
    }
  // envolvente por encima, alisada: la lámina es una chapa curva, no copia cada costilla
  let sheet = need.slice();
  for (let round = 0; round < 60; round++) {
    const next = sheet.slice();
    for (let j = 0; j < nb; j++)
      for (let k = 0; k < na; k++) {
        let sum = 0;
        let count = 0;
        for (const [dj, dk] of [
          [0, 1],
          [0, -1],
          [1, 0],
          [-1, 0],
        ]) {
          const [q, r] = [clamp(j + dj, 0, nb - 1), clamp(k + dk, 0, na - 1)];
          sum += sheet[q * na + r];
          count++;
        }
        next[j * na + k] = Math.max(sum / count, need[j * na + k]);
      }
    sheet = next;
  }
  return (a, b) => {
    const u = clamp((a - a0) / step, 0, na - 1.001);
    const v = clamp((b - b0) / step, 0, nb - 1.001);
    const [k, j] = [Math.floor(u), Math.floor(v)];
    const row = (q: number) => lerp(sheet[q * na + k], sheet[q * na + k + 1], u - k);
    return lerp(row(j), row(j + 1), v - j);
  };
}

export function scapulae(skin: Skin, bones: readonly Bone[]): { left: Mesh; right: Mesh } {
  const under = (x: number, z: number, depth: number): P3 => {
    let y = -140;
    while (skin.distance(x, y, z) > -depth && y < 0) y += 0.5;
    return [x, y, z];
  };
  const S = under(78, 164.6, 15);
  const I = under(80, 14, 8);
  const v = unit(sub(S, I));
  const toG = sub(GLENOID, I);
  const u = unit(sub(toG, scale(v, dot(toG, v))));
  const n = cross(u, v)[1] < 0 ? cross(u, v) : scale(cross(u, v), -1); // hacia la espalda
  const toPlane = (p: P3): P3 => {
    const q = sub(p, I);
    return [dot(q, u), dot(q, v), dot(q, n)];
  };
  // el polígono, alisado por Catmull-Rom cerrada
  const closed = [BLADE[BLADE.length - 1], ...BLADE, BLADE[0], BLADE[1]];
  const outline = Array.from({ length: BLADE.length * 5 }, (_, i) => spline(closed, 1 + i / 5));
  const place = (a: number, b: number, c: number): P3 => add(I, add(add(scale(u, a), scale(v, b)), scale(n, c)));
  const free = clearance(
    bones.filter((h) => h.kind === 'rib' && h.side === 1 && h.n >= 2 && h.n <= 9),
    toPlane,
  );
  // la lámina va por fuera de las costillas y, junto a la glenoidea, vuelve al plano de la cavidad
  const bow = (a: number, b: number) => lerp(free(a, b), 0, smoothstep(44, 72, a) * smoothstep(100, 126, b));
  const at = (a: number, b: number, c: number): P3 => place(a, b, c + bow(a, b));
  /** La espina sube de la raíz, en el borde medial, hacia el ángulo del acromion. */
  const ridge = (a: number) => 112 + 0.5 * (a + 8) + 0.0035 * (a + 8) ** 2;
  const height = (a: number) => lerp(1, 21, smoothstep(-10, 62, a));
  const crest: P3[] = [-7, 6, 20, 34, 47].map((a) => at(a, ridge(a), height(a)));
  const angle: P3 = [149, -56, 181];
  const acromion: P3[] = [angle, [157, -38, 187.5], [158, -18, 190.5], [152, -2, 190]];
  const distance = (p: P3): number => {
    const [a, b, w] = toPlane(p);
    const c = w - bow(a, b);
    const edge = polygonDistance(outline, a, b);
    const lateral = smoothstep(14, 60, a);
    const half = 1.4 + 1.4 * Math.exp(-(((edge + 2.5) / 3) ** 2)) + 3 * lateral * Math.exp(-(((edge + 4) / 5) ** 2));
    // por detrás, el borde medial y el pilar lateral sobresalen y la fosa infraespinosa queda hundida entre los dos
    const border = 1.6 * bell(edge + 3, 3.5) * (1 - lateral) + 4.6 * lateral * bell(edge + 7, 6.5) * (1 - smoothstep(104, 128, b));
    const wall = Math.max(c - half - border * smoothstep(8, 48, b), -c - half) + 1;
    const rim = edge + 1;
    let d = Math.min(Math.max(wall, rim), 0) + Math.hypot(Math.max(wall, 0), Math.max(rim, 0)) - 1;
    // cuello y cavidad glenoidea, ahuecada
    d = smin(d, capsule(p, at(56, 141, 1), GLENOID, 6.5, 12.5), 9);
    d = smax(d, -ellipsoid(p[0], p[1], p[2], add(GLENOID, [24, 6, 3]), [15, 24, 24]), 2);
    // espina: una quilla que crece hacia fuera, con el borde libre engrosado, y acaba en el acromion
    const keel = smax(smax(Math.abs(b - ridge(a)) - lerp(1.5, 2.2, lateral), c - height(a), 1.5), Math.max(-c - 1, -7 - a, a - 47), 1.5);
    d = smin(d, keel, 9);
    // el borde libre es un labio aplanado, más ancho hacia el acromion
    const lip = (r: P3): P3 => add(r, scale(v, -0.5 * dot(sub(r, I), v)));
    const free = [...crest, angle].map(lip);
    const q = lip(p);
    for (let i = 0; i < free.length - 1; i++) d = smin(d, capsule(q, free[i], free[i + 1], 2.4 + 0.5 * i, 2.9 + 0.5 * i) * 0.8, 5);
    // acromion: una placa más ancha que alta que se curva hacia delante sobre la cabeza del húmero
    const flat = (r: P3): P3 => [r[0], r[1], r[2] * 2];
    let plate = Infinity;
    for (let i = 0; i < acromion.length - 1; i++)
      plate = smin(
        Math.min(plate, 1e3),
        capsule(flat(p), flat(acromion[i]), flat(acromion[i + 1]), 9.5 + 1.5 * i, 11 + 1.5 * Math.min(i, 1)) * 0.62,
        3,
      );
    d = smin(d, plate, 5);
    // coracoides: sube del cuello y se dobla hacia delante y fuera
    const [root, knee, tip] = [at(60, 150, -4), add(GLENOID, [-13, 15, 23]), add(GLENOID, [0, 36, 15])];
    d = smin(d, capsule(p, root, knee, 7, 6.2), 6);
    return smin(d, capsule(p, knee, tip, 6, 4.6), 5);
  };
  const [lo, hi] = boxOf([S, I, GLENOID, ...acromion, ...crest, add(GLENOID, [0, 42, 24]), place(20, 60, 24)], 14);
  return pair(distance, [lo, hi], 1.3, 4);
}

/**
 * Húmero del brazo en alto: la cabeza, media esfera que mira a la glenoidea, sale en ángulo de la diáfisis; por fuera del cuello, los dos
 * tubérculos con su surco.
 */
export function humeri(): { left: Mesh; right: Mesh } {
  const head = add(GLENOID, [20, 8, 3]);
  const axis = unit(sub(ARM.elbow, head));
  const toGlenoid = sub(GLENOID, head);
  const medial = unit(sub(toGlenoid, scale(axis, dot(toGlenoid, axis))));
  const front = cross(axis, medial)[1] > 0 ? cross(axis, medial) : scale(cross(axis, medial), -1);
  const at = (along: number, inward: number, forward: number): P3 =>
    add(head, add(scale(axis, along), add(scale(medial, inward), scale(front, forward))));
  const distance = (p: P3): number => {
    let shaft = capsule(p, at(14, -9, 0), at(44, -9, 0), 14.5, 12);
    shaft = smin(shaft, capsule(p, at(44, -9, 0), at(84, -8, 0), 12, 10.2), 6);
    shaft = smin(shaft, capsule(p, at(84, -8, 0), at(172, -4, 0), 10.2, 11), 6);
    shaft = smin(shaft, capsule(p, at(50, -14, 5), at(88, -14, 4), 7.5, 6), 8); // tuberosidad deltoidea
    shaft = smin(shaft, capsule(p, at(0, -17, -3), at(20, -14, -2), 9.5, 9), 6); // tubérculo mayor
    shaft = smin(shaft, capsule(p, at(5, -6, 14), at(20, -8, 9), 6.5, 6), 5); // tubérculo menor
    shaft = smax(shaft, -capsule(p, at(-6, -14, 14), at(44, -14, 13), 3.4, 2.4), 3); // surco del bíceps
    return smin(shaft, Math.hypot(...sub(p, head)) - 22, 4);
  };
  return pair(distance, boxOf([head, at(165, -6, 0)], 32), 1.5);
}

const byName = (bones: readonly Bone[], name: string): Bone => {
  const found = bones.find((h) => h.name === name);
  if (!found) throw new Error(`falta el hueso «${name}»`);
  return found;
};

/** Cartílagos 8.º–10.º, que la fuente no trae: de la punta de cada costilla al cartílago de encima, hasta formar el reborde costal. */
export function lowerCartilages(bones: readonly Bone[]): Extra[] {
  const seventh = byName(bones, 'left seventh costal cartilage').positions;
  const tip = (name: string): P3 => {
    const P = byName(bones, `left ${name} rib`).positions;
    const reach = (i: number) => P[i + 1] - 0.35 * P[i];
    let most = -Infinity;
    for (let i = 0; i < P.length; i += 3) most = Math.max(most, reach(i));
    return centroid(P, (i) => reach(i) > most - 7);
  };
  const underSeventh = (x: number): P3 => {
    const c = centroid(seventh, (i) => Math.abs(seventh[i] - x) < 3);
    let low = Infinity;
    for (let i = 0; i < seventh.length; i += 3) if (Math.abs(seventh[i] - x) < 3) low = Math.min(low, seventh[i + 2]);
    return [c[0], c[1], low + 2.5];
  };
  const arc = (a: P3, b: P3, drop: number): P3[] => {
    const m = add(mix(a, b, 0.45), [1, 5, -drop]);
    return Array.from({ length: 17 }, (_, i) => mix(mix(a, m, i / 16), mix(m, b, i / 16), i / 16));
  };
  const eighth = arc(tip('eighth'), underSeventh(60), 13);
  const ninth = arc(tip('ninth'), eighth[8], 11);
  const tenth = arc(tip('tenth'), ninth[7], 8);
  const paths = [eighth, ninth, tenth];
  // ovalados como las costillas de las que salen, y más finos hacia la punta
  const radius = (i: number) => lerp(5.4, 4.4, i / 16);
  const distance = (p: P3): number => {
    let d = Infinity;
    for (const path of paths) {
      let own = Infinity;
      for (let i = 0; i < 16; i++) own = Math.min(own, capsule(p, path[i], path[i + 1], radius(i), radius(i + 1)));
      d = d === Infinity ? own : smin(d, own, 5);
    }
    return d;
  };
  return onLeft({ cartilage: true, fillet: 4, box: boxOf(paths.flat(), 12), distance }, 'eighth to tenth costal cartilages');
}

function centroid(P: Float32Array, keep: (i: number) => boolean): P3 {
  const c: P3 = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < P.length; i += 3)
    if (keep(i)) {
      for (let e = 0; e < 3; e++) c[e] += P[i + e];
      n++;
    }
  return scale(c, 1 / n);
}

/** C7–C5: la primera torácica, repetida más pequeña siguiendo el eje del cuello. Solo evita que la columna acabe cortada sobre el esternón. */
export function cervicalVertebrae(bones: readonly Bone[]): Bone[] {
  const first = byName(bones, 'first thoracic vertebra');
  const c = centroid(first.positions, () => true);
  return (
    [
      ['seventh cervical vertebra (from T1)', 20.5, 1.5, 0.86],
      ['sixth cervical vertebra (from T1)', 38.5, 5, 0.76],
      ['fifth cervical vertebra (from T1)', 54.5, 9.5, 0.72],
    ] as const
  ).map(([name, up, forward, k]) => ({
    name,
    kind: 'vertebra',
    side: 0,
    n: 0,
    positions: warpPoints(
      (x, y, z) => [c[0] + (x - c[0]) * k * 0.86, c[1] + (y - c[1]) * k + forward, c[2] + (z - c[2]) * k + up],
      first.positions,
    ),
    indices: first.indices,
  }));
}

/** Discos: una pastilla ovalada entre los cuerpos de cada dos vértebras seguidas (de arriba abajo). */
export function discs(vertebrae: readonly Float32Array[]): Extra[] {
  const bodies = vertebrae.map((P) => {
    const front = Math.max(...Array.from({ length: P.length / 3 }, (_, i) => (Math.abs(P[3 * i]) < 10 ? P[3 * i + 1] : -Infinity)));
    let [lo, hi, wide] = [Infinity, -Infinity, 0];
    for (let i = 0; i < P.length; i += 3) {
      if (P[i + 1] < front - 16) continue;
      if (Math.abs(P[i]) < 8) {
        lo = Math.min(lo, P[i + 2]);
        hi = Math.max(hi, P[i + 2]);
      }
      if (P[i + 1] > front - 12) wide = Math.max(wide, Math.abs(P[i]));
    }
    return { front, lo, hi, wide: Math.min(wide, 24) };
  });
  return bodies.slice(1).map((below, i) => {
    const above = bodies[i];
    const c: P3 = [0, (above.front + below.front) / 2 - 13, (above.lo + below.hi) / 2];
    const half = Math.max(1.5, (above.lo - below.hi) / 2 + 2);
    const rx = (above.wide + below.wide) / 2 - 0.5;
    return {
      name: `intervertebral disc ${i + 1}`,
      cartilage: true,
      fillet: 1.5,
      box: boxOf([add(c, [-rx, -14, -half]), add(c, [rx, 14, half])], 5),
      distance: (p) => {
        const k = Math.hypot(p[0] / rx, (p[1] - c[1]) / 13.5);
        return smax((k - 1) * 14, Math.abs(p[2] - c[2]) - half, 3);
      },
    };
  });
}
