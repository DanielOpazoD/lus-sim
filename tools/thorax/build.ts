import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { format } from 'prettier';
import { cervicalVertebrae, clavicles, discs, humeri, lowerCartilages, scapulae } from './bones';
import { fuseCage } from './cage';
import { Field } from './field';
import { bell, clamp, type P3 } from './math';
import { bounds, largestIslands, merge, meshReady, normals, simplify, taubin, volumeMl, warpPoints, type Mesh } from './mesh';
import { readModel } from './model';
import { diaphragm, labelMesh, LOBES, registerOrgans, seatLungBases, symmetricVertebra } from './organs';
import { measureFit, registerCage } from './register';
import { createSkin, NIPPLE, skinField } from './skin';
import { readBodyProfile, readCage, readLabels } from './sources';

/**
 * Construye el tórax que se ve en el navegador 3D (`src/ui/thorax/assets/torax.bin` y su manifiesto `torax.json`). Es SOLO presentación: no
 * interviene en la imagen ecográfica. Los datos de origen no están en este repositorio; se pasan sus rutas:
 *
 *   node --import tsx tools/thorax/build.ts \
 *     --huesos <thoracic-surface.gzip.bin> --indice <thoracicSurfaceData.ts> --perfil <abdominal-body.bin> \
 *     --etiquetas <maqueta-anatomica/metadatos-103.json> --salida src/ui/thorax/assets
 */
const { values: args } = parseArgs({
  options: {
    huesos: { type: 'string' },
    indice: { type: 'string' },
    perfil: { type: 'string' },
    etiquetas: { type: 'string' },
    salida: { type: 'string', default: 'src/ui/thorax/assets' },
  },
});
const path = (name: 'huesos' | 'indice' | 'perfil' | 'etiquetas'): string => {
  const value = args[name];
  if (!value) throw new Error(`falta --${name} (véase la cabecera de tools/thorax/build.ts)`);
  return value;
};
const started = performance.now();
const say = (...what: unknown[]) => console.log(((performance.now() - started) / 1000).toFixed(1).padStart(6), ...what);
await Promise.all([meshReady(), MeshoptEncoder.ready]);

/** Una malla del binario: comparte material, y `parts` nombra los tramos de triángulos de cada pieza (para las pruebas). */
interface Piece extends Mesh {
  material: string;
  normals: Float32Array;
  /** Byte libre por vértice: en el esqueleto, cartílago; en los pulmones y vísceras, cuál; en la piel, la areola. */
  mark: Uint8Array;
  shade: Uint8Array;
  /** En la piel, curvatura (128 = plana). */
  curve: Uint8Array;
  parts: { name: string; source: string; triangles: number }[];
  errorMm: number;
}
interface Part {
  name: string;
  source: 'bodyparts3d' | 's0028' | 'propia';
  mesh: Mesh;
  triangles: number;
  mark?: number;
}
const pieces: Piece[] = [];
const byte = (v: number) => Math.round(255 * clamp(v, 0, 1));
const blank = (vertices: number, value = 0) => new Uint8Array(vertices).fill(value);

function assemble(material: string, parts: readonly Part[], base?: Omit<Piece, 'shade' | 'curve' | 'material'>): void {
  const done = parts.map((p) => ({ part: p, mesh: simplify(p.mesh, normals(p.mesh), p.triangles, 0.7) }));
  const all = merge([...(base ? [base] : []), ...done.map((d) => d.mesh)]);
  const vertices = all.positions.length / 3;
  const N = new Float32Array(3 * vertices);
  const mark = blank(vertices);
  let at = 0;
  const put = (n: Float32Array, m: Uint8Array | number) => {
    N.set(n, 3 * at);
    if (typeof m === 'number') mark.fill(m, at, at + n.length / 3);
    else mark.set(m, at);
    at += n.length / 3;
  };
  if (base) put(base.normals, base.mark);
  for (const d of done) put(d.mesh.normals, d.part.mark ?? 0);
  pieces.push({
    material,
    ...all,
    normals: N,
    mark,
    shade: blank(vertices, 255),
    curve: blank(vertices, 128),
    parts: [
      ...(base?.parts ?? []),
      ...done.map((d) => ({ name: d.part.name, source: d.part.source, triangles: d.mesh.indices.length / 3 })),
    ],
    errorMm: Math.max(base?.errorMm ?? 0, ...done.map((d) => d.mesh.errorMm)),
  });
}

const model = readModel();
const skin = createSkin(readBodyProfile(path('perfil')));

// 1) esqueleto: la caja registrada y fundida; escápulas y húmeros aparte, que solo se apoyan en ella
const cage = registerCage(readCage(path('huesos'), path('indice')), model);
const fit = measureFit(cage, model);
say('registro', JSON.stringify(fit));
const neck = cervicalVertebrae(cage);
const thoracic = Array.from({ length: 12 }, (_, i) => cage.find((h) => h.kind === 'vertebra' && h.n === i + 1)!);
const fused = fuseCage(
  [...cage, ...neck],
  [...clavicles(), ...lowerCartilages(cage), ...discs([neck[2], neck[1], neck[0], ...thoracic].map((h) => h.positions))],
  {
    thicken: (h) => (h.n === 1 && (h.kind === 'rib' || h.kind === 'cartilage') ? 0.9 : 0),
  },
);
say('caja fundida', fused.indices.length / 3, 'triángulos');
const reduced = simplify(fused, fused.normals, 64000, 0.8, 0.6);
/** Dueño de cada triángulo reducido: el del original más cercano a su primer vértice con ese vértice. */
const ownerOfVertex = new Uint8Array(fused.positions.length / 3).fill(255);
fused.owner.forEach((o, t) => {
  for (let e = 0; e < 3; e++) if (o !== 255) ownerOfVertex[fused.indices[3 * t + e]] = o;
});
const triangleOwner = Uint8Array.from({ length: reduced.indices.length / 3 }, (_, t) => {
  const o = [0, 1, 2].map((e) => ownerOfVertex[reduced.source[reduced.indices[3 * t + e]]]);
  return o[1] === o[2] ? o[1] : o[0];
});
const order = Array.from(triangleOwner.keys()).sort((a, b) => triangleOwner[a] - triangleOwner[b] || a - b);
const sculpted = /clavicle|clavicular|tenth costal|disc|from T1/;
const cageParts = fused.names
  .map((name, id) => ({
    name,
    source: sculpted.test(name) && !name.includes('from T1') ? 'propia' : 'bodyparts3d',
    triangles: triangleOwner.filter((o) => o === id).length,
  }))
  .concat({ name: 'sin dueño', source: 'propia', triangles: triangleOwner.filter((o) => o === 255).length })
  .filter((p) => p.triangles > 0);
const blades = scapulae(skin, cage);
const arms = humeri();
say('escápulas y húmeros');
const labels = readLabels(path('etiquetas'));
const toBody = registerOrgans(labels, cage, model);
/** `level` por encima de 0,5 encoge la víscera desde el campo (0,8 ≈ 1,8 mm con σ = 2,1): deja sitio a la pared sin plegar sus bordes finos. */
const organ = (name: string, sigma: number, rounds: number, level: number): Mesh => {
  const m = labelMesh(labels, labels.id(name), sigma, rounds, level);
  return { positions: warpPoints(toBody, m.positions), indices: m.indices };
};
/** Una lumbar, enderezada. Las del caso llevan la espinosa más atrás que esta espalda: lo que asomaría queda a `LUMBAR_DEPTH` mm bajo la piel. */
const LUMBAR_DEPTH = 5;
const lumbar = (level: string): Mesh => {
  const { mesh: m, center } = symmetricVertebra(labels, labels.id(`Vértebra ${level}`), 1.1, 6, 0.46);
  const [, cy, cz] = toBody(...center);
  for (let i = 0; i < m.positions.length; i += 3) {
    const [x, y, z] = [m.positions[i] * 1.08, m.positions[i + 1] * 1.14 + cy, m.positions[i + 2] + cz];
    m.positions.set([x, y, z], i);
    if (y < -40) m.positions[i + 1] += Math.max(0, skin.distance(x, y, z) + LUMBAR_DEPTH);
  }
  return m;
};
const lumbars = ['L1', 'L2', 'L3', 'L4'].map((name) => ({ name, mesh: lumbar(name) }));
const lumbarDiscs = discs([thoracic[11].positions, ...lumbars.map((l) => l.mesh.positions)]);
assemble(
  'bone',
  [
    { name: 'left scapula', source: 'propia', mesh: blades.left, triangles: 4200 },
    { name: 'right scapula', source: 'propia', mesh: blades.right, triangles: 4200 },
    { name: 'left humerus', source: 'propia', mesh: arms.left, triangles: 1200 },
    { name: 'right humerus', source: 'propia', mesh: arms.right, triangles: 1200 },
    ...lumbars.map(({ name, mesh }): Part => ({ name: `lumbar vertebra ${name}`, source: 's0028', mesh, triangles: 2200 })),
    ...lumbarDiscs.map((disc, i): Part => ({
      name: `lumbar intervertebral disc ${i + 1}`,
      source: 'propia',
      mesh: Field.box(disc.box[0], disc.box[1], 1.2)
        .fill((x, y, z) => -disc.distance([x, y, z]))
        .surface(),
      triangles: 260,
      mark: 255,
    })),
  ],
  {
    positions: reduced.positions,
    indices: Uint32Array.from(order.flatMap((t) => [...reduced.indices.subarray(3 * t, 3 * t + 3)])),
    normals: reduced.normals,
    mark: Uint8Array.from(reduced.source, (v) => byte(fused.cartilage[v])),
    parts: cageParts,
    errorMm: reduced.errorMm,
  },
);
// 2) órganos
const lobes = LOBES.map(([name, label]) => ({ name, mesh: organ(label, 2.1, 14, 0.8) }));
seatLungBases(
  lobes.map((l) => l.mesh),
  model,
);
assemble(
  'lung',
  lobes.map((l, i): Part => ({ name: l.name, source: 's0028', mesh: l.mesh, triangles: 6000, mark: byte(i / 4) })),
);
/**
 * El bazo del caso queda unos centímetros por encima del que se explora: se baja a su sitio. Es más corto a lo largo de la pared que el del
 * modelo, y las costillas flotantes que se ven acaban antes: centrado en él asomaría bajo la 11.ª. Se sube `SPLEEN_LIFT` mm, para que quede
 * dentro de la parrilla y del bazo del modelo a la vez, y se mete `SPLEEN_INWARD` tras las costillas.
 */
const [SPLEEN_LIFT, SPLEEN_INWARD] = [16, 10];
const spleen = organ('Bazo', 2.1, 14, 0.8);
{
  const P = spleen.positions;
  const [lo, hi] = bounds(P);
  const [cx, cy, cz] = model.spleen;
  const r = Math.hypot(cx, cy);
  const to: P3 = [cx - (SPLEEN_INWARD * cx) / r, cy - (SPLEEN_INWARD * cy) / r, cz + SPLEEN_LIFT];
  const shift = to.map((v, e) => v - (lo[e] + hi[e]) / 2);
  for (let i = 0; i < P.length; i++) P[i] += shift[i % 3];
  say('bazo desplazado', shift.map(Math.round).join());
}
const heart = organ('Corazón', 2.1, 14, 0.6);
assemble('viscera', [
  { name: 'heart', source: 's0028', mesh: heart, triangles: 6000, mark: 0 },
  { name: 'liver', source: 's0028', mesh: organ('Hígado', 2.1, 14, 0.8), triangles: 5500, mark: 128 },
  { name: 'spleen', source: 's0028', mesh: spleen, triangles: 1800, mark: 255 },
]);
assemble('diaphragm', [{ name: 'diaphragm', source: 's0028', mesh: diaphragm([...lobes.map((l) => l.mesh), heart]), triangles: 4000 }]);
say('órganos', lobes.map((l) => volumeMl(l.mesh).toFixed(0)).join(' '), 'ml');
// 3) piel, con la normal del propio campo
{
  const m = taubin(largestIslands(skinField(skin, 2.5).surface()), 4);
  const N = new Float32Array(m.positions.length);
  const h = 1.2;
  for (let i = 0; i < N.length; i += 3) {
    const [x, y, z] = m.positions.subarray(i, i + 3);
    const g = [
      skin.distance(x + h, y, z) - skin.distance(x - h, y, z),
      skin.distance(x, y + h, z) - skin.distance(x, y - h, z),
      skin.distance(x, y, z + h) - skin.distance(x, y, z - h),
    ];
    const l = Math.hypot(...g) || 1;
    N.set(
      g.map((v) => v / l),
      i,
    );
  }
  const s = simplify(m, N, 46000, 1.4, 0.9);
  const vertices = s.positions.length / 3;
  pieces.push({
    ...s,
    material: 'skin',
    mark: blank(vertices),
    shade: blank(vertices, 255),
    curve: blank(vertices, 128),
    parts: [{ name: 'skin', source: 'propia', triangles: s.indices.length / 3 }],
  });
}
say('piel');

// 4) oclusión ambiental: en la piel, por su campo; dentro, por la densidad de superficie alrededor
const density = Field.box([-190, -130, -240], [240, 130, 330], 4);
for (const { material, positions: P, indices: I } of pieces) {
  if (material === 'skin' || material === 'diaphragm') continue;
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [3 * I[t], 3 * I[t + 1], 3 * I[t + 2]];
    const u = [0, 1, 2].map((e) => P[b + e] - P[a + e]);
    const v = [0, 1, 2].map((e) => P[c + e] - P[a + e]);
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    const g = [0, 1, 2].map((e) => Math.round(((P[a + e] + P[b + e] + P[c + e]) / 3 - density.origin[e]) / 4));
    if (g.every((q, e) => q >= 0 && q < density.dim[e])) density.data[g[0] + density.dim[0] * (g[1] + density.dim[1] * g[2])] += area / 16;
  }
}
density.blur(7);
for (const q of pieces)
  for (let i = 0; i < q.shade.length; i++) {
    const [x, y, z] = q.positions.subarray(3 * i, 3 * i + 3);
    const [a, b, c] = q.normals.subarray(3 * i, 3 * i + 3);
    let open: number;
    if (q.material === 'skin') {
      open = 1;
      for (const [d, w] of [
        [5, 0.3],
        [12, 0.3],
        [26, 0.3],
        [50, 0.22],
      ])
        open -= w * Math.max(0, 1 - skin.distance(x + a * d, y + b * d, z + c * d) / d);
      q.mark[i] = byte((16.5 - Math.hypot(Math.abs(x) - NIPPLE[0], y - NIPPLE[1], z - NIPPLE[2])) / 5);
      const r = 7;
      let sum = 0;
      for (const e of [-r, r]) sum += skin.distance(x + e, y, z) + skin.distance(x, y + e, z) + skin.distance(x, y, z + e);
      q.curve[i] = Math.round(clamp(128 + (sum / 6) * 90, 0, 255));
    } else open = Math.exp(-2.6 * Math.max(0, density.at(x + a * 9, y + b * 9, z + c * 9) - 0.05));
    // en la piel, la axila queda en penumbra y no negra: la luz que rebota entre el brazo y el costado no entra en esta cuenta
    q.shade[i] = byte(clamp(open, q.material === 'skin' ? 0.45 : 0.15, 1));
  }
say('oclusión');

// 5) la piel sobre la elipse del modelo: h(φ, z), lo que hay que sumar por la normal, y hasta qué altura se llega desde fuera
const PHI = 144;
const HEIGHTS = { from: -200, to: 225, rows: 86 };
const outward = (phi: number) => {
  const l = Math.hypot(model.b * Math.cos(phi), model.a * Math.sin(phi));
  return [(model.b * Math.cos(phi)) / l, (model.a * Math.sin(phi)) / l];
};
const along = (phi: number, z: number, h: number) => {
  const [nx, ny] = outward(phi);
  return skin.distance(model.a * Math.cos(phi) + nx * h, model.b * Math.sin(phi) + ny * h, z);
};
const heights = new Int16Array(PHI * HEIGHTS.rows);
for (let k = 0; k < HEIGHTS.rows; k++)
  for (let i = 0; i < PHI; i++) {
    const phi = (2 * Math.PI * i) / PHI;
    const z = HEIGHTS.from + ((HEIGHTS.to - HEIGHTS.from) * k) / (HEIGHTS.rows - 1);
    let h = 0;
    let d = along(phi, z, 0);
    const way = d < 0 ? 1 : -1; // la pared está cerca de la elipse: se sale o se entra desde ella
    for (let v = 0; v < 400 && Math.sign(d) === -way && Math.abs(h) < 110; v++) {
      h += way * clamp(Math.abs(d) * 0.7, 0.4, 6);
      d = along(phi, z, h);
    }
    heights[k * PHI + i] = Math.round(h * 20);
  }
/** Hasta dónde se puede apoyar la sonda por la normal: lo que no cubren el hombro ni el brazo (mm). */
const MAX_OFFSET = 26;
const FINE = 720;
const reach = new Float64Array(FINE);
for (let i = 0; i < FINE; i++) {
  const phi = (2 * Math.PI * i) / FINE;
  let top = 60;
  for (let z = 60; z <= HEIGHTS.to; z += 1.5) {
    const v = ((z - HEIGHTS.from) / (HEIGHTS.to - HEIGHTS.from)) * (HEIGHTS.rows - 1);
    const [k, f] = [Math.min(HEIGHTS.rows - 2, Math.floor(v)), (i * PHI) / FINE];
    const near = (row: number) => {
      const [p, q] = [Math.floor(f) % PHI, (Math.floor(f) + 1) % PHI];
      return (heights[row * PHI + p] * (1 - (f % 1)) + heights[row * PHI + q] * (f % 1)) / 20;
    };
    const h = near(k) + (near(k + 1) - near(k)) * (v - k);
    let covered = h > MAX_OFFSET;
    for (let d = 10; d < 170 && !covered; d += 4) covered = along(phi, z, h + d) < -1;
    if (covered) break;
    top = z;
  }
  reach[i] = top;
}
// el mínimo a ±3° (un hueco entre dos tapados no es un acceso), sin picos de menos de 20° de ancho, y una gaussiana de 3°: un borde que se
// puede seguir con el dedo
const around = (values: Float64Array, i: number, width: number) =>
  Array.from({ length: 2 * width + 1 }, (_, d) => values[(i + d - width + FINE) % FINE]);
const lowest = reach.map((_, i) => Math.min(...around(reach, i, 6 + 20)));
const eroded = lowest.map((_, i) => Math.max(...around(lowest, i, 20)));
const bells = Array.from({ length: 37 }, (_, d) => bell(d - 18, 6));
const limit = Int16Array.from({ length: PHI }, (_, i) =>
  Math.round(around(eroded, (i * FINE) / PHI, 18).reduce((s, v, d) => s + v * bells[d], 0) / bells.reduce((x, y) => x + y)),
);
say('alcance por φ cada 10°:', Array.from({ length: 36 }, (_, i) => limit[i * 4]).join(' '));
// holgura: hondura mínima de cada hueso esculpido bajo la piel
for (const [name, m] of [
  ['escápula', blades.left],
  ['húmero', arms.left],
] as const) {
  let [worst, where] = [-Infinity, ''];
  for (let i = 0; i < m.positions.length; i += 3) {
    const [x, y, z] = m.positions.subarray(i, i + 3);
    const d = skin.distance(x, y, z);
    if (d > worst) [worst, where] = [d, [x, y, z].map(Math.round).join()];
  }
  say(`${name}: a ${(-worst).toFixed(1)} mm de la piel en ${where}`);
}

// 6) binario: cabecera JSON y tramos meshopt, todo en gzip
const STEP = 0.05;
const chunks: Buffer[] = [];
let size = 0;
const append = (b: Buffer): [number, number] => {
  const span: [number, number] = [size, b.length];
  const padding = (4 - (b.length % 4)) % 4;
  chunks.push(b, Buffer.alloc(padding));
  size += b.length + padding;
  return span;
};
const meshes = pieces.map((q) => {
  // el orden dentro de cada pieza es el del caché de vértices; entre piezas se respeta, para que los tramos del manifiesto valgan
  const indices = new Uint32Array(q.indices.length);
  let from = 0;
  for (const part of q.parts) {
    const span = q.indices.slice(from, from + 3 * part.triangles);
    const [remap] = MeshoptEncoder.reorderMesh(span, true, true);
    const back = new Uint32Array(remap.length);
    remap.forEach((to, v) => {
      if (to !== 0xffffffff) back[to] = v;
    });
    indices.set(
      span.map((v) => back[v]),
      from,
    );
    from += span.length;
  }
  const fetch = new Int32Array(q.positions.length / 3).fill(-1);
  let vertices = 0;
  for (let i = 0; i < indices.length; i++) {
    if (fetch[indices[i]] < 0) fetch[indices[i]] = vertices++;
    indices[i] = fetch[indices[i]];
  }
  const origin = bounds(q.positions)[0].map(Math.floor);
  const V = Buffer.alloc(vertices * 12);
  fetch.forEach((to, v) => {
    if (to < 0) return;
    for (let e = 0; e < 3; e++) {
      V.writeInt16LE(Math.round((q.positions[3 * v + e] - origin[e]) / STEP), 12 * to + 2 * e);
      V.writeInt8(Math.round(clamp(q.normals[3 * v + e], -1, 1) * 127), 12 * to + 8 + e);
    }
    V[12 * to + 6] = q.shade[v];
    V[12 * to + 7] = q.mark[v];
    V[12 * to + 11] = q.curve[v];
  });
  return {
    material: q.material,
    origin,
    vertices,
    indices: indices.length,
    v: append(Buffer.from(MeshoptEncoder.encodeVertexBuffer(V, vertices, 12))),
    i: append(Buffer.from(MeshoptEncoder.encodeIndexBuffer(new Uint8Array(indices.buffer), indices.length, 4))),
  };
});
const header = {
  version: 1,
  torso: { a: model.a, b: model.b },
  step: STEP,
  meshes,
  heights: { phi: PHI, ...HEIGHTS, step: STEP, bytes: append(Buffer.from(heights.buffer)) },
  reach: append(Buffer.from(limit.buffer)),
};
const json = Buffer.from(JSON.stringify(header));
const head = Buffer.alloc(4 + Math.ceil(json.length / 4) * 4, 0x20);
head.writeUInt32LE(head.length - 4, 0);
json.copy(head, 4);
const raw = Buffer.concat([head, ...chunks]);
const gz = gzipSync(raw, { level: 9 });
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const round = (f: typeof fit.ribs) => ({ n: f.n, media: +f.mean.toFixed(2), p95: +f.p95.toFixed(2), max: +f.max.toFixed(2) });
const manifest = {
  aviso: 'Solo presentación: ninguna de estas formas interviene en la imagen ecográfica.',
  generador: 'tools/thorax/build.ts',
  ejes: 'mm; x izquierda del paciente, y anterior, z craneal; z = 0 en la unión xifoesternal; (φ, z) son los del modelo de lus-sim',
  formato:
    'gzip de [u32 longitud][cabecera JSON][tramos meshopt]; vértice de 12 bytes: int16×3 posición, uint8 oclusión, uint8 marca, int8×3 normal, uint8 curvatura',
  fuentes: {
    bodyparts3d: {
      obra: 'BodyParts3D 4.0: costillas, cartílagos 1.º–7.º, esternón y vértebras torácicas; cortes de la piel para el abdomen',
      autoria: 'BodyParts3D, © The Database Center for Life Science',
      licencia: 'CC BY 4.0',
      url: 'https://dbarchive.biosciencedbc.jp/en/bodyparts3d/',
      modificaciones:
        'escalada (x 1,12; y 0,95), deformada en altura hasta la parrilla del modelo, fundida en una sola superficie, alisada y reducida; C5–C7 son la T1 repetida a menor escala',
    },
    s0028: {
      obra: 'TotalSegmentator dataset v3.0.0, caso s0028: lóbulos pulmonares, corazón, hígado, bazo y vértebras lumbares; las pendientes de la piel del pecho',
      autoria: 'Jakob Wasserthal y cols., University Hospital Basel',
      licencia: 'CC BY 4.0',
      doi: '10.5281/zenodo.22688904',
      modificaciones:
        'etiquetas alisadas a superficie, deformadas a la parrilla del modelo, con el borde inferior del pulmón subido a fin de espiración, y reducidas; el diafragma se deduce de la cara inferior de pulmones y corazón; del contorno del cuerpo, solo las pendientes de la pared anterior, sobre las que se esculpe la piel',
    },
    propia: {
      obra: 'lus-sim: piel, clavículas, escápulas, húmeros, cartílagos 8.º–10.º y discos, esculpidos',
      licencia: 'MIT',
      modificaciones: '',
    },
  },
  sha256: { gzip: sha(gz), contenido: sha(raw) },
  bytes: { gzip: gz.length, contenido: raw.length },
  triangulos: pieces.reduce((s, q) => s + q.indices.length / 3, 0),
  registro: { costillas2a12: round(fit.ribs), espacios2a11: round(fit.spaces) },
  mallas: pieces.map((q, i) => ({
    material: q.material,
    vertices: meshes[i].vertices,
    triangulos: q.indices.length / 3,
    bytes: meshes[i].v[1] + meshes[i].i[1],
    errorDeReduccionMm: +q.errorMm.toFixed(2),
    piezas: q.parts.map((p) => [p.name, p.source, p.triangles]),
  })),
};
const out = resolve(args.salida);
mkdirSync(out, { recursive: true });
writeFileSync(resolve(out, 'torax.bin'), gz);
writeFileSync(resolve(out, 'torax.json'), await format(JSON.stringify(manifest), { parser: 'json', printWidth: 140 }));
say('hecho:', gz.length, 'bytes,', manifest.triangulos, 'triángulos');
for (const m of manifest.mallas)
  console.log(m.material.padEnd(10), m.triangulos, 'tri', m.vertices, 'vért', m.bytes, 'bytes, error', m.errorDeReduccionMm);
