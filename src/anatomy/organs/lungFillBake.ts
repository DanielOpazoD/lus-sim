import { defineParameters } from '../../core/evidence';
import { clamp, smoothstep, type Vec3 } from '../../core/vec3';
import { composeAeration, lobeWeight, LUNG_LESIONS } from '../../physiology/lesionAeration';
import { hasLesions, type Consolidation, type FibrosisRegion, type LungLesions } from '../../physiology/lungLesions';
import { bodyUp } from '../../physiology/posture';
import { BRONCHI_PER_CELL, BRONCHUS_REACH_MM } from './bronchogram';
import {
  BRONCHI_BASE,
  BRONCHI_CELLS_BASE,
  BRONCHI_GRID,
  BRONCHI_TEXELS,
  LUNG_FILL,
  LUNG_FILL_GRID,
  LUNG_FILL_MAX_SLOPE,
  LUNG_FILL_TABLE,
  emptyLungFill,
  pleuralFluidMm,
  sulcusFluidMm,
  type LungFill,
} from './lungFill';
import type { LungLesionRuntime } from './lungLesionRuntime';
import { pcgHash, u24 } from './subpleuralTraps';

/**
 * El horneado de las lesiones del paciente en el bloque de la textura de escena (`lungFill.ts`): se hace una vez por cambio de las
 * lesiones o de la postura, en la CPU. Todo es determinista (semillas fijas por posición): la misma lesión es siempre la misma.
 *
 *  - **La frontera profunda en jirones** (*shred sign*): el espesor de la consolidación sigue los lobulillos, celdas irregulares
 *    de `lobuleMm`; cada una llega más o menos hondo (± `borderStepMm`), así que la frontera baja a escalones y no es una curva.
 *    Cada celda tiene además su brillo: donde mira al haz y el gas empieza de golpe hay un foco con su haz debajo; donde el aire
 *    vuelve poco a poco, casi nada.
 *  - **Los árboles bronquiales**: uno por parcela de la consolidación, con su tronco hacia el hilio y de 4 a 8 ramas.
 *  - **La pleura fibrótica**: a tramos, con la línea perdida donde el contorno es irregular y consolidaciones de pocos milímetros.
 *  - **El derrame**: el nivel que da su volumen, por bisección sobre las columnas de la pared y la cúpula. Donde la capa es gruesa
 *    comprime el pulmón que tiene debajo, y ese pulmón pierde el aire: la lengua de atelectasia que flota en los derrames grandes.
 */
export const LUNG_FILL_BAKE = defineParameters('anatomy.lungFillBake', {
  lobuleMm: {
    value: 13,
    unit: 'mm',
    range: [10, 25],
    evidence: 'documentado',
    sources: ['muellermang-lobulillo-2017'],
    note: 'Paso de las celdas de la frontera: el lobulillo pulmonar secundario, un poliedro de 10–25 mm',
  },
  borderStepMm: {
    value: 9,
    unit: 'mm',
    range: [4, 12],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004', 'targhetta-consolidacion-1992'],
    note:
      'Cuánto se aparta cada celda de la frontera del contorno medio (±): escalones de 5–12 mm entre vecinas, el borde en jirones ' +
      'de la consolidación no translobar [ESTIMACIÓN PROPIA sobre imágenes publicadas]',
  },
  subLobuleMm: {
    value: 6,
    unit: 'mm',
    range: [4, 9],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004'],
    note: 'Segunda escala de la frontera (acinos y grupos de ellos), con la mitad del escalón [ESTIMACIÓN PROPIA]',
  },
  shardDepthMm: {
    value: 1.4,
    unit: 'mm',
    range: [0.5, 2.5],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004', 'targhetta-consolidacion-1992'],
    note:
      'Tercera escala de la frontera, la del acino: cuánto se apartan los jirones de la hondura de su celda (±), cada 3 mm ' +
      '[ESTIMACIÓN PROPIA]',
  },
  bronchiFreeMm: {
    value: 7,
    unit: 'mm',
    range: [5, 15],
    evidence: 'estimado',
    sources: ['montesantos-arbolbronquial-2016', 'lichtenstein-broncograma-2009'],
    note:
      'Franja bajo la pleura sin bronquios visibles (de este valor a 6 mm más): los de los últimos milímetros miden menos de 1 mm ' +
      '[ESTIMACIÓN PROPIA]',
  },
  treeSpacingMm: {
    value: 15,
    unit: 'mm',
    range: [12, 25],
    evidence: 'estimado',
    sources: ['montesantos-arbolbronquial-2016'],
    note: 'Una rama subsegmentaria con sus hijas por parcela de este lado: 0,5–3 focos por cm² en la imagen [ESTIMACIÓN PROPIA]',
  },
  branchAngleDeg: {
    value: 33,
    unit: '°',
    range: [20, 50],
    evidence: 'documentado',
    sources: ['montesantos-arbolbronquial-2016'],
    note: 'Ángulo de una rama con el tronco (media de los modelos del árbol bronquial a partir de la TC)',
  },
  fibrosisSegmentMm: {
    value: 11,
    unit: 'mm',
    range: [5, 20],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018', 'srivastava-epi-2020'],
    note:
      'Longitud típica de los tramos conservados y perdidos de la línea pleural fibrótica (irregular, fragmentada): sin cifra ' +
      'publicada del periodo [ESTIMACIÓN PROPIA]',
  },
  fibrosisDepthMm: {
    value: 4,
    unit: 'mm',
    range: [2, 5],
    evidence: 'documentado',
    sources: ['buda-frecuencia-2021', 'manolescu-fibrosis-2018'],
    note: 'Hondura máxima de las consolidaciones subpleurales de la fibrosis: menores de 5 mm (índice UFI, Buda)',
  },
  compressionVolumeMl: {
    value: 550,
    unit: 'mL',
    range: [400, 1000],
    evidence: 'estimado',
    sources: ['balik-derrame-2006', 'remerand-derrame-2010'],
    note:
      'Volumen de un lado con el que el pulmón de debajo pierde el aire (atelectasia por compresión): aparece poco a poco, desde ' +
      '150 mL menos hasta 150 más. Los derrames pequeños apenas lo comprimen. Sin cifra publicada del umbral [ESTIMACIÓN PROPIA]',
  },
  compressionPerMm: {
    value: 2,
    unit: 'mm/mm',
    range: [1, 3],
    evidence: 'estimado',
    sources: ['balik-derrame-2006'],
    note: 'Pulmón sin aire por mm de líquido por encima de ese umbral: la lengua crece de la base hacia arriba [ESTIMACIÓN PROPIA]',
  },
  compressionMaxMm: {
    value: 40,
    unit: 'mm',
    range: [25, 60],
    evidence: 'estimado',
    sources: ['balik-derrame-2006'],
    note: 'Tope del pulmón colapsado bajo el líquido, desde la pleura: el grosor de la lengua [ESTIMACIÓN PROPIA]',
  },
});

const B = LUNG_FILL_BAKE.params;
const F = LUNG_FILL.params;

/** Lo que el horneado pregunta a la escena. */
export interface LungFillGeometry {
  /** Punto material en el arco u y la altura z, a `inside` mm bajo la cara interna de la pared. */
  point: (u: number, z: number, inside: number) => Vec3;
  /** Borde del pulmón en espiración y reflexión pleural en |u| (`lungBorderAt`). */
  border: (u: number) => readonly [number, number];
  /** Techo del pulmón (mm). */
  topZ: number;
  /** Altura del diafragma en (x, y), y si el punto de la cúpula está dentro de la caja torácica (a > 0 mm de la pared). */
  domeZ: (x: number, y: number) => number;
  insideWallMm: (m: Vec3) => number;
  /** El arco de la pared de un punto (`wallArc`). */
  arc: (m: Vec3) => number;
  /** El hilio de cada pulmón (derecho, izquierdo). */
  hila: readonly [Vec3, Vec3];
}

const hashOf = (i: number, j: number, salt: number): number => pcgHash((salt ^ pcgHash((i + 4096) ^ pcgHash((j + 4096) >>> 0))) >>> 0);

/** Celda irregular (Voronoi de una retícula sorteada de paso `a`) que contiene (u, z): su hash, su centro y la distancia a su borde. */
export function lobuleAt(u: number, z: number, a: number, salt: number): { h: number; cu: number; cz: number; edge: number } {
  const i0 = Math.floor(u / a);
  const j0 = Math.floor(z / a);
  let d1 = Infinity;
  let d2 = Infinity;
  let best = { h: 0, cu: u, cz: z };
  for (let i = i0 - 1; i <= i0 + 1; i++)
    for (let j = j0 - 1; j <= j0 + 1; j++) {
      const h = hashOf(i, j, salt);
      const cu = (i + 0.5 + 0.8 * (u24(h) - 0.5)) * a;
      const cz = (j + 0.5 + 0.8 * (u24(pcgHash(h)) - 0.5)) * a;
      const d = Math.hypot(u - cu, z - cz);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        best = { h: pcgHash((h ^ 0x51ed27) >>> 0), cu, cz };
      } else if (d < d2) d2 = d;
    }
  return { ...best, edge: 0.5 * (d2 - d1) };
}

/** Ruido de valor en [−1, 1] con celda `a` (mm). */
function valueNoise(u: number, z: number, a: number, salt: number): number {
  const x = u / a;
  const y = z / a;
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = smoothstep(0, 1, x - i);
  const fy = smoothstep(0, 1, y - j);
  const v = (ii: number, jj: number): number => u24(hashOf(ii, jj, salt));
  const p = v(i, j) + (v(i + 1, j) - v(i, j)) * fx;
  const q = v(i, j + 1) + (v(i + 1, j + 1) - v(i, j + 1)) * fx;
  return 2 * (p + (q - p) * fy) - 1;
}

/** Espesor sin aire (mm) y brillo de la frontera (0–1,5) de una consolidación en (u, z). */
function consolidationAt(c: Consolidation, u: number, z: number): [number, number] {
  const A = Math.min(B.borderStepMm.value, 0.3 * c.thicknessMm);
  const big = lobuleAt(u, z, B.lobuleMm.value, 101);
  // el contorno medio, evaluado casi en el centro de la celda: baja a escalones y su borde lateral también es irregular
  const lean = 0.7;
  const e = Math.hypot((u + (big.cu - u) * lean - c.u) / c.radiusUMm, (z + (big.cz - z) * lean - c.z) / c.radiusZMm);
  if (e > 1.12) return [0, 0];
  const dome = c.thicknessMm * Math.sqrt(Math.max(0, 1 - Math.min(e / 1.02, 1) ** 2.6));
  const small = lobuleAt(u, z, B.subLobuleMm.value, 102);
  const step = A * (2 * u24(big.h) - 1) + 0.5 * A * (2 * u24(small.h) - 1);
  const shard = B.shardDepthMm.value * valueNoise(u, z, 3, 103);
  const h = (dome + (step + shard) * Math.min(1, dome / (1.5 * A + 1e-6))) * lobeWeight(c.lobe, u, z);
  if (h < 1.5) return [0, 0];
  // el brillo: una celda de cada tres devuelve un foco intenso, una de cada cuatro algo, el resto casi nada; y se corta entre acinos
  const s = u24(pcgHash(big.h));
  const base = s < 0.36 ? 1.1 + 1.1 * s : s < 0.66 ? 0.5 : 0.05;
  const cut = 0.25 + 0.75 * smoothstep(0.15, 1.1, small.edge) * (u24(pcgHash(small.h)) < 0.72 ? 1 : 0.25);
  return [h, base * cut];
}

/** Espesor, brillo de la frontera y pérdida de la línea pleural de la fibrosis en (u, z). */
function fibrosisAt(f: FibrosisRegion, u: number, z: number): [number, number, number] {
  const e = Math.hypot((u - f.u) / f.radiusUMm, (z - f.z) / f.radiusZMm);
  // zonas respetadas: manchas de unos 4 cm de pleura lisa entre las enfermas
  const area = lobuleAt(u, z, 42, 201);
  const spared = u24(area.h) < LUNG_LESIONS.params.sparedFraction.value ? smoothstep(1, 6, area.edge) : 0;
  const w = (1 - smoothstep(0.85, 1.05, e + 0.08 * valueNoise(u, z, 20, 202))) * (1 - spared);
  if (w <= 0.02) return [0, 0, 0];
  const L = B.fibrosisSegmentMm.value;
  const n = 0.65 * valueNoise(u, z, L, 203) + 0.35 * valueNoise(u, z, 0.45 * L, 204);
  // el contorno irregular (0–3 mm) y, en una de cada tres celdas, una consolidación subpleural pequeña y separada de las demás
  // (cuánto se pierde de la línea, por la gravedad: con 1, la mitad de cada región; con 0,5, una cuarta parte)
  const at = 0.36 - 0.4 * f.severity;
  let h = Math.min(7 * w * f.severity * Math.max(0, n - at), B.fibrosisDepthMm.value);
  const nod = lobuleAt(u, z, 15, 205);
  if (u24(nod.h) < 0.34 * f.severity) {
    const r = 2.5 + 3 * u24(pcgHash(nod.h));
    const x = (Math.hypot(u - nod.cu, z - nod.cz) / r) * (1 + 0.55 * valueNoise(u, z, 3.5, 206));
    if (x < 1) h = Math.max(h, w * B.fibrosisDepthMm.value * (0.6 + 0.4 * u24(pcgHash((nod.h ^ 77) >>> 0))) * (1 - x * x) ** 0.7);
  }
  if (h < 0.5) h = 0;
  const loss = w * smoothstep(at - 0.1, at + 0.1, n);
  return [h, 0.5 + 0.5 * u24(nod.h), loss];
}

/**
 * El espesor de la capa de líquido (mm) sobre el pulmón en cada nodo de la tabla fina: una muestra cada cuatro nodos (10 mm), porque
 * buscar el punto de la pared es lo caro y el espesor cambia poco a poco. Bajo el borde del pulmón, donde ya no lo hay, lo que vale
 * en él.
 */
function fluidOverLung(f: LungFill, g: LungFillGeometry): (i: number, j: number) => number {
  const G = LUNG_FILL_GRID;
  const S = 4;
  const nu = Math.ceil((G.NU - 1) / S) + 1;
  const nz = Math.ceil((G.NZ - 1) / S) + 1;
  const T = new Float32Array(nu * nz);
  for (let j = 0; j < nu; j++) {
    const u = G.U0 + j * S * G.D;
    const edge = g.border(u)[0];
    for (let i = 0; i < nz; i++) T[i * nu + j] = pleuralFluidMm(f, g.point(u, Math.max(G.Z0 + i * S * G.D, edge), 0), 0);
  }
  return (i, j) => {
    const a = Math.min(Math.floor(i / S), nz - 2);
    const b = Math.min(Math.floor(j / S), nu - 2);
    const y = i / S - a;
    const x = j / S - b;
    const row = (r: number): number => T[r * nu + b] * (1 - x) + T[r * nu + b + 1] * x;
    return row(a) * (1 - y) + row(a + 1) * y;
  };
}

/** Cuánto comprime el derrame de un lado (0–1), por su volumen. */
const compressionOf = (ml: number): number => smoothstep(B.compressionVolumeMl.value - 150, B.compressionVolumeMl.value + 150, ml);

/** Espesor sin aire (mm) y brillo de la frontera del pulmón comprimido por una capa de líquido de `fluidMm` en (u, z). */
function compressedAt(fluidMm: number, part: number, u: number, z: number): [number, number] {
  const over = part * (fluidMm - F.compressionFromMm.value);
  if (over <= 0) return [0, 0];
  const cell = lobuleAt(u, z, B.lobuleMm.value, 401);
  // la frontera con el pulmón aireado también baja a escalones, menos que en una neumonía: aquí el aire falta por igual
  const step = 0.35 * B.borderStepMm.value * (2 * u24(cell.h) - 1);
  const mean = Math.min(B.compressionPerMm.value * over, B.compressionMaxMm.value);
  const h = mean + step * Math.min(1, mean / 8);
  return h < 1.5 ? [0, 0] : [h, 0.25 + 0.5 * u24(pcgHash(cell.h))];
}

/** Limita la pendiente de una tabla (mm/mm por eje) recortando lo que sobresale: la cota de la distancia a la frontera. */
function limitSlope(T: Float32Array, base: number, maxStep: number): void {
  const G = LUNG_FILL_GRID;
  const at = (i: number, j: number): number => (base + i * G.NU + j) * 4;
  for (let i = 0; i < G.NZ; i++)
    for (let j = 0; j < G.NU; j++) {
      const o = at(i, j);
      if (T[o] <= 0) continue;
      if (j > 0) T[o] = Math.min(T[o], T[at(i, j - 1)] + maxStep);
      if (i > 0) T[o] = Math.min(T[o], T[at(i - 1, j)] + maxStep);
    }
  for (let i = G.NZ - 1; i >= 0; i--)
    for (let j = G.NU - 1; j >= 0; j--) {
      const o = at(i, j);
      if (T[o] <= 0) continue;
      if (j < G.NU - 1) T[o] = Math.min(T[o], T[at(i, j + 1)] + maxStep);
      if (i < G.NZ - 1) T[o] = Math.min(T[o], T[at(i + 1, j)] + maxStep);
    }
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Un segmento de bronquio: extremos (el B, del lado del hilio), radio y camino en A; `u`, `z`, los arcos y alturas que cruza. */
interface Bronchus {
  a: Vec3;
  b: Vec3;
  r: number;
  s: number;
  cells: Set<number>;
}

/** Siembra los árboles de una consolidación. */
function seedBronchi(
  c: Consolidation,
  g: LungFillGeometry,
  thickness: (u: number, z: number) => number,
  out: Bronchus[],
  branch: { n: number },
): void {
  const S = B.treeSpacingMm.value;
  const hilum = g.hila[c.u < 0 ? 0 : 1];
  const free = B.bronchiFreeMm.value;
  for (let i = Math.floor((c.u - c.radiusUMm) / S); i <= Math.ceil((c.u + c.radiusUMm) / S); i++)
    for (let j = Math.floor((c.z - c.radiusZMm) / S); j <= Math.ceil((c.z + c.radiusZMm) / S); j++) {
      let h = hashOf(i, j, 301);
      const rnd = (): number => {
        h = pcgHash(h);
        return u24(h);
      };
      const u = (i + 0.5 + 0.6 * (rnd() - 0.5)) * S;
      const z = (j + 0.5 + 0.6 * (rnd() - 0.5)) * S;
      const T = thickness(u, z);
      if (T < free + 9) continue;
      // el eje: de la pleura al hilio, sin apartarse más de 40° de la normal (los subsegmentarios se abren en abanico)
      const pl = g.point(u, z, 0);
      const inward = unit(sub(g.point(u, z, 10), pl));
      const toHilum = unit(sub(hilum, pl));
      let axis = unit(add(inward, toHilum, 0.55));
      const cosA = axis[0] * inward[0] + axis[1] * inward[1] + axis[2] * inward[2];
      if (cosA < 0.77) axis = unit(add(axis, inward, 0.6));
      const depthOf = T - 1;
      const root = add(pl, axis, depthOf / Math.max(cosA, 0.77));
      const len = depthOf / Math.max(cosA, 0.77);
      const trunk = len * (0.38 + 0.14 * rnd());
      const fork = add(root, axis, -trunk);
      const seg = (a: Vec3, b: Vec3, r: number, s: number): void => {
        out.push({ a, b, r, s, cells: new Set() });
      };
      // camino: crece hacia el hilio; cada rama en su propio intervalo del hash
      const lane = (): number => 64 + 512 * branch.n++;
      seg(fork, root, 1 + 0.3 * rnd(), lane());
      // dos direcciones perpendiculares al eje: a lo largo del cuerpo y del espacio intercostal, los planos de la sonda
      const up: Vec3 = [0, 0, 1];
      const e1 = unit(add(up, axis, -axis[2]));
      const e2: Vec3 = [axis[1] * e1[2] - axis[2] * e1[1], axis[2] * e1[0] - axis[0] * e1[2], axis[0] * e1[1] - axis[1] * e1[0]];
      const n = 4 + Math.floor(rnd() * 3);
      const phase = rnd() * 0.6;
      for (let k = 0; k < n; k++) {
        const az = (Math.PI / 2) * k + phase + 0.5 * (rnd() - 0.5) + (k >= 4 ? Math.PI / 4 : 0);
        const tilt = (B.branchAngleDeg.value * (0.55 + 0.9 * rnd()) * Math.PI) / 180;
        const start = add(root, axis, -trunk * (k < 2 ? 1 : 0.35 + 0.65 * rnd()));
        const side = add([e1[0] * Math.cos(az), e1[1] * Math.cos(az), e1[2] * Math.cos(az)], e2, Math.sin(az));
        const dir = unit(add([-axis[0] * Math.cos(tilt), -axis[1] * Math.cos(tilt), -axis[2] * Math.cos(tilt)], side, Math.sin(tilt)));
        // hasta la franja sin bronquios bajo la pleura
        const from = g.insideWallMm(start);
        const until = free + 6 * rnd();
        const room = (from - until) / Math.max(0.35, -(dir[0] * inward[0] + dir[1] * inward[1] + dir[2] * inward[2]));
        let L = Math.min(room, 11 + 12 * rnd());
        // la pared se curva: una rama oblicua llega a la pleura antes que en la cuenta plana
        while (L >= 4 && g.insideWallMm(add(start, dir, L)) < until) L -= 1;
        if (L < 4) continue;
        const tip = add(start, dir, L);
        const base = lane();
        const r = 0.65 + 0.35 * rnd();
        seg(tip, start, r, base);
      }
    }
}

/** Marca las celdas del mapa que cruza un segmento (con el alcance de su brillo) y las escribe en el bloque. */
function writeBronchi(T: Float32Array, bronchi: Bronchus[], arc: (p: Vec3) => number, airOf: (b: Bronchus) => number): void {
  const G = BRONCHI_GRID;
  const cells = new Map<number, number[]>();
  bronchi.forEach((b, k) => {
    const d = sub(b.b, b.a);
    const L = Math.hypot(d[0], d[1], d[2]);
    const n = Math.max(1, Math.ceil(L / 2));
    for (let i = 0; i <= n; i++) {
      const p = add(b.a, d, i / n);
      const u = arc(p);
      // el arco de la piel crece con la hondura: el alcance, con margen
      const m = BRONCHUS_REACH_MM;
      const mu = 1.5 * m;
      for (let j = Math.floor((u - mu - G.U0) / G.D); j <= Math.floor((u + mu - G.U0) / G.D); j++)
        for (let r = Math.floor((p[2] - m - G.Z0) / G.D); r <= Math.floor((p[2] + m - G.Z0) / G.D); r++) {
          if (j < 0 || j >= G.NU || r < 0 || r >= G.NZ) continue;
          const c = r * G.NU + j;
          if (b.cells.has(c)) continue;
          b.cells.add(c);
          const list = cells.get(c) ?? [];
          if (list.length < BRONCHI_PER_CELL) list.push(k);
          cells.set(c, list);
        }
    }
  });
  let next = 0;
  for (const [c, list] of [...cells].sort((a, b) => a[0] - b[0])) {
    if (next + 2 * list.length > BRONCHI_TEXELS) break;
    T.set([next, list.length, Math.max(...list.map((k) => airOf(bronchi[k]))), 0], (BRONCHI_CELLS_BASE + c) * 4);
    for (const k of list) {
      const b = bronchi[k];
      T.set([...b.a, b.r, ...b.b, b.s], (BRONCHI_BASE + next) * 4);
      next += 2;
    }
  }
}

/** Una columna que el líquido puede ocupar: su altura en la gravedad, la apertura del seno en ella (mm; sin él, null) y su área (mm²). */
interface FluidColumn {
  h: number;
  sulcus: { z: number; zR: number } | null;
  area: number;
}

/** Las columnas de un lado: la pared (con el seno bajo el borde del pulmón) y la cúpula. */
function fluidColumns(side: -1 | 1, g: LungFillGeometry, up: (m: Vec3) => number): FluidColumn[] {
  const out: FluidColumn[] = [];
  const DU = 10;
  const DZ = 8;
  for (let au = 5; au < 420; au += DU) {
    const [zL, zR] = g.border(au);
    for (let z = zR + 0.5 * DZ; z < g.topZ - 20; z += DZ) {
      const p = g.point(side * au, z, 0);
      const q = g.point(side * (au + 1), z, 0);
      const area = Math.hypot(q[0] - p[0], q[1] - p[1]) * DU * DZ;
      out.push({ h: up(p), sulcus: z < zL ? { z, zR } : null, area });
    }
  }
  const D = 10;
  for (let x = 5; x < 170; x += D)
    for (let y = -120; y < 120; y += D) {
      const zd = g.domeZ(side * x, y);
      const m: Vec3 = [side * x, y, zd];
      // lejos de la pared: junto a ella ya cuenta la capa de la pared
      if (g.insideWallMm(m) < 15) continue;
      out.push({ h: up(m), sulcus: null, area: D * D });
    }
  return out;
}

/** Espesor (mm) de una columna con el líquido a ese nivel. */
function columnMm(c: FluidColumn, level: number): number {
  const layer = Math.min(F.maxFluidMm.value, Math.max(0, F.fluidSlope.value * (level - c.h)));
  return c.sulcus ? sulcusFluidMm(layer, c.sulcus.z, c.sulcus.zR) : layer;
}

/** El nivel (en la altura de la gravedad) con el que las columnas guardan `volumeMl`. */
export function fluidLevel(cols: readonly FluidColumn[], volumeMl: number): number {
  const vol = (level: number): number => {
    let v = 0;
    for (const c of cols) v += c.area * columnMm(c, level);
    return v / 1000;
  };
  let lo = Math.min(...cols.map((c) => c.h));
  let hi = lo + 600;
  for (let k = 0; k < 40; k++) {
    const mid = 0.5 * (lo + hi);
    if (vol(mid) < volumeMl) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** Hornea las lesiones de un paciente en la postura dada. */
export function bakeLungFill(lesions: LungLesions | undefined, position: 'supine' | 'sitting', g: LungFillGeometry): LungFill {
  const out = emptyLungFill();
  if (!hasLesions(lesions)) return out;
  const T = out.data;
  const G = LUNG_FILL_GRID;
  const cons = lesions.consolidations ?? [];
  const fib = lesions.fibrosis ?? [];
  // el líquido primero: el pulmón de debajo depende de su espesor
  const e = lesions.effusion;
  if (e) {
    const w = bodyUp(position);
    const up = (m: Vec3): number => w.y * m[1] + w.z * m[2];
    for (const [k, side, ml] of [
      [0, -1, e.rightMl],
      [1, 1, e.leftMl],
    ] as const) {
      if (!(ml > 0)) continue;
      const cols = fluidColumns(side, g, up);
      const level = fluidLevel(cols, ml);
      const a = F.fluidSlope.value;
      const max = Math.max(...cols.map((c) => columnMm(c, level)));
      T.set([a * level, a * w.y, a * w.z, max], k * 4);
      out.maxFluid = Math.max(out.maxFluid, max);
    }
  }
  const squeeze = e ? [compressionOf(e.rightMl), compressionOf(e.leftMl)] : [0, 0];
  const compressed = squeeze[0] + squeeze[1] > 0 ? fluidOverLung(out, g) : null;
  if (cons.length || fib.length || compressed) {
    const margin = 1.15;
    const near = (r: { u: number; z: number; radiusUMm: number; radiusZMm: number }, u: number, z: number): boolean =>
      Math.abs(u - r.u) <= margin * r.radiusUMm + 12 && Math.abs(z - r.z) <= margin * r.radiusZMm + 12;
    for (let i = 0; i < G.NZ; i++)
      for (let j = 0; j < G.NU; j++) {
        const u = G.U0 + j * G.D;
        const z = G.Z0 + i * G.D;
        let h = 0;
        let glow = 0;
        let loss = 0;
        for (const c of cons) {
          if (!near(c, u, z)) continue;
          const v = consolidationAt(c, u, z);
          if (v[0] > h) [h, glow] = v;
        }
        for (const f of fib) {
          if (!near(f, u, z)) continue;
          const v = fibrosisAt(f, u, z);
          if (v[0] > h) [h, glow] = v;
          loss = Math.max(loss, v[2]);
        }
        if (compressed) {
          const v = compressedAt(compressed(i, j), squeeze[u < 0 ? 0 : 1], u, z);
          if (v[0] > h) [h, glow] = v;
        }
        if (h > 0 || loss > 0) T.set([h, glow, loss, 0], (LUNG_FILL_TABLE + i * G.NU + j) * 4);
      }
    limitSlope(T, LUNG_FILL_TABLE, LUNG_FILL_MAX_SLOPE * G.D);
    // la frontera brilla donde mira al haz (las caras de los escalones, casi paralelas a él, no) y no se queda sin brillo donde
    // la interpolación mezcla con un nodo aireado
    const glow = new Float32Array(G.NU * G.NZ);
    for (let i = 1; i < G.NZ - 1; i++)
      for (let j = 1; j < G.NU - 1; j++) {
        const o = (LUNG_FILL_TABLE + i * G.NU + j) * 4;
        if (T[o] <= 0) continue;
        const su = (T[o + 4] - T[o - 4]) / (2 * G.D);
        const sz = (T[o + G.NU * 4] - T[o - G.NU * 4]) / (2 * G.D);
        glow[i * G.NU + j] = T[o + 1] / (1 + su * su + sz * sz);
      }
    for (let k = 0; k < G.NU * G.NZ; k++) {
      const o = (LUNG_FILL_TABLE + k) * 4;
      T[o + 1] = glow[k];
      out.maxAirless = Math.max(out.maxAirless, T[o]);
      out.maxRough = Math.max(out.maxRough, T[o + 2]);
    }
    const thickness = (u: number, z: number): number => {
      const j = clamp(Math.round((u - G.U0) / G.D), 0, G.NU - 1);
      const i = clamp(Math.round((z - G.Z0) / G.D), 0, G.NZ - 1);
      return T[(LUNG_FILL_TABLE + i * G.NU + j) * 4];
    };
    const bronchi: Bronchus[] = [];
    const air = new Map<Bronchus, number>();
    const counter = { n: 0 };
    for (const c of cons) {
      const a = c.bronchialAir ?? LUNG_LESIONS.params.bronchialAirFraction.value;
      if (a <= 0) continue;
      const from = bronchi.length;
      seedBronchi(c, g, thickness, bronchi, counter);
      for (let k = from; k < bronchi.length; k++) air.set(bronchi[k], a);
    }
    if (bronchi.length) writeBronchi(T, bronchi, g.arc, (b) => air.get(b) ?? 0);
  }
  return out;
}

/** Lo que la escena necesita de este chunk (`lungLesionRuntime.ts`). */
export const LUNG_LESION_RUNTIME: LungLesionRuntime = { bakeLungFill, composeAeration };
