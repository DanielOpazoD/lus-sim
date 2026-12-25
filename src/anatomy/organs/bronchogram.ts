import { defineParameters } from '../../core/evidence';
import { clamp, smoothstep, type Vec3 } from '../../core/vec3';
import { BRONCHI_BASE, BRONCHI_CELLS_BASE, BRONCHI_GRID, LUNG_FILL_BASE, type LungFill } from './lungFill';
import { pcgHash, u24 } from './subpleuralTraps';

/**
 * El broncograma aéreo (lus-sim, obra «motor de imagen»): los bronquios de una consolidación que conservan aire. Son anatomía:
 * árboles cortos que salen de la frontera profunda, del lado del hilio, y se abren hacia la periferia (`lungFillBake.ts` los
 * siembra), con el aire a tramos: el exudado llena el resto. Con la inspiración el aire avanza hacia la periferia: el
 * broncograma dinámico, que distingue la neumonía de la atelectasia obstructiva (Lichtenstein 2009).
 *
 * Cada segmento es un cilindro (A, radio; B, camino) en el espacio del pulmón en espiración. La coordenada del camino crece hacia
 * el hilio y es única de cada rama: de ella salen, con un hash, los tramos con aire. La pasada B aviva el moteado del pulmón
 * sin aire y le suma un eco en fase con `bronchogramAt` (0–1) donde un tramo cae en la rebanada.
 */
export const BRONCHOGRAM = defineParameters('anatomy.bronchogram', {
  inspiratoryAdvanceMm: {
    value: 3,
    unit: 'mm',
    range: [1, 5],
    evidence: 'documentado',
    sources: ['lichtenstein-broncograma-2009'],
    note:
      'Avance del aire hacia la periferia en una inspiración tranquila: el broncograma dinámico se define por un movimiento ' +
      'centrífugo de más de 1 mm (Lichtenstein 2009); 3 mm es el valor usado',
  },
  quietCaudalMm: {
    value: 15,
    unit: 'mm',
    range: [10, 20],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note: 'Descenso del diafragma al que corresponde ese avance (una inspiración tranquila); más hondo, en proporción hasta 5 mm',
  },
  maxAdvanceMm: {
    value: 5,
    unit: 'mm',
    range: [3, 8],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note: 'Tope del avance en una inspiración profunda [ESTIMACIÓN PROPIA]',
  },
  airCellMm: {
    value: 8,
    unit: 'mm',
    range: [5, 12],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note:
      'Paso de los tramos con aire a lo largo de un bronquio: cada celda tiene, o no, un tramo de 1,6 a 7,4 mm (los trazos y puntos ' +
      'de 1–7 mm de las imágenes) [ESTIMACIÓN PROPIA]',
  },
  echoGain: {
    value: 3,
    unit: 'amplitud relativa al parénquima',
    range: [1, 8],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note:
      'Lo que brilla el aire de un bronquio sobre el pulmón sin aire (hiperecoico, puntiforme o lineal): el gris de los focos queda ' +
      'en 2–3 veces la mediana de la consolidación [ESTIMACIÓN PROPIA, a la vista]. Esta parte es incoherente (multiplica el ' +
      'moteado) y la siguiente, coherente',
  },
  specularEcho: {
    value: 4.5,
    unit: 'amplitud relativa al moteado del hígado',
    range: [1, 8],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note: 'El eco de la pared del bronquio con aire, en fase a lo largo de él: el trazo continuo de los broncogramas [ESTIMACIÓN PROPIA]',
  },
  elevationDiscount: {
    value: 0.7,
    unit: 'fracción',
    range: [0.4, 0.85],
    evidence: 'estimado',
    sources: ['montesantos-arbolbronquial-2016'],
    note: 'Cuánto menos cuenta la distancia al bronquio en la dirección de la elevación: la rebanada la promedia (σe ≈ 1,6–2,5 mm)',
  },
});

const P = BRONCHOGRAM.params;
/** Segmentos como mucho en una celda. */
export const BRONCHI_PER_CELL = 24;
/** Alcance lateral (mm) de un bronquio: más lejos no brilla. El horneado lo usa para listar las celdas que cruza. */
export const BRONCHUS_REACH_MM = 5;

/** Cuánto ha avanzado el aire hacia la periferia (mm) con el diafragma bajado `caudalMm`. */
export const bronchialAdvanceMm = (caudalMm: number): number =>
  Math.min(P.maxAdvanceMm.value, (P.inspiratoryAdvanceMm.value * Math.max(caudalMm, 0)) / P.quietCaudalMm.value);

/** ¿Hay aire en la coordenada `s` del camino de un bronquio con `air` de su recorrido aireado? 0–1 (gemelo GLSL). */
export function bronchialAir(s: number, air: number): number {
  const c = P.airCellMm.value;
  const k = Math.floor(s / c);
  const h = pcgHash((k + 8192) >>> 0);
  if (u24(h) >= air * 1.6) return 0;
  const h1 = pcgHash(h);
  const half = 0.8 + 2.9 * u24(h1);
  const mid = c * (0.5 + (u24(pcgHash(h1)) - 0.5) * (1 - (2 * half) / c));
  return smoothstep(half + 0.35, half - 0.35, Math.abs(s - k * c - mid));
}

/**
 * Cuánto bronquio con aire hay (0–1) en el punto q del pulmón en espiración (x, y materiales y la z de `lungMapZ`), con el arco u;
 * `elev`, la dirección de la elevación (gemelo GLSL `bronchogramAt`).
 */
export function bronchogramAt(f: LungFill, q: Vec3, u: number, elev: Vec3, caudalMm: number): number {
  const G = BRONCHI_GRID;
  const j = Math.floor((u - G.U0) / G.D);
  const i = Math.floor((q[2] - G.Z0) / G.D);
  if (j < 0 || j >= G.NU || i < 0 || i >= G.NZ) return 0;
  const T = f.data;
  const c = (BRONCHI_CELLS_BASE + i * G.NU + j) * 4;
  const n = Math.min(T[c + 1], BRONCHI_PER_CELL);
  const adv = bronchialAdvanceMm(caudalMm);
  let g = 0;
  for (let k = 0; k < n; k++) {
    const o = (BRONCHI_BASE + T[c] + 2 * k) * 4;
    const ab: Vec3 = [T[o + 4] - T[o], T[o + 5] - T[o + 1], T[o + 6] - T[o + 2]];
    const w: Vec3 = [q[0] - T[o], q[1] - T[o + 1], q[2] - T[o + 2]];
    const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
    const t = clamp((w[0] * ab[0] + w[1] * ab[1] + w[2] * ab[2]) / l2, 0, 1);
    for (let a = 0; a < 3; a++) w[a] -= ab[a] * t;
    const e = P.elevationDiscount.value * (w[0] * elev[0] + w[1] * elev[1] + w[2] * elev[2]);
    for (let a = 0; a < 3; a++) w[a] -= elev[a] * e;
    const rr = (w[0] ** 2 + w[1] ** 2 + w[2] ** 2) / T[o + 3] ** 2;
    if (rr >= 4) continue;
    // el aire que avanza hacia la periferia (camino decreciente): el tramo que estaba en s + avance está ahora en s
    const s = Math.abs(T[o + 7]) + t * Math.sqrt(l2) + adv;
    g = Math.max(g, (1 - 0.25 * rr) ** 2 * bronchialAir(s, T[c + 2]));
  }
  return g;
}

const f4 = (x: number): string => x.toFixed(4);
const G = BRONCHI_GRID;

/** Gemelo GLSL (en la pasada B, tras `SUBPLEURAL_GLSL`: usa `pcgHash` y `u24`; y `sceneTexel`, `uResp` y `uElev`). */
export const BRONCHOGRAM_GLSL = /* glsl */ `
#define BR_CELLS ${LUNG_FILL_BASE + BRONCHI_CELLS_BASE}
#define BR_BASE ${LUNG_FILL_BASE + BRONCHI_BASE}
#define BR_NU ${G.NU}
#define BR_NZ ${G.NZ}
const vec3 BR_GRID = vec3(${f4(G.U0)}, ${f4(G.Z0)}, ${f4(G.D)});
const float BR_CELL = ${f4(P.airCellMm.value)};
// ¿aire en la coordenada s del camino de un bronquio?
float bronchialAir(float s, float air) {
  float k = floor(s / BR_CELL);
  uint h = pcgHash(uint(int(k) + 8192));
  if (u24(h) >= air * 1.6) return 0.0;
  uint h1 = pcgHash(h);
  float hw = 0.8 + 2.9 * u24(h1);
  float mid = BR_CELL * (0.5 + (u24(pcgHash(h1)) - 0.5) * (1.0 - 2.0 * hw / BR_CELL));
  return 1.0 - smoothstep(hw - 0.35, hw + 0.35, abs(s - k * BR_CELL - mid));
}
// cuánto bronquio con aire hay en q (x, y materiales y la z del pulmón en espiración), de los de su celda
float bronchogramAt(vec3 q, float u) {
  int j = int(floor((u - BR_GRID.x) / BR_GRID.z));
  int i = int(floor((q.z - BR_GRID.y) / BR_GRID.z));
  if (j < 0 || j >= BR_NU || i < 0 || i >= BR_NZ) return 0.0;
  vec4 c = sceneTexel(BR_CELLS + i * BR_NU + j);
  int n = min(int(c.y), ${BRONCHI_PER_CELL});
  float adv = min(${f4(P.maxAdvanceMm.value)}, ${f4(P.inspiratoryAdvanceMm.value / P.quietCaudalMm.value)} * max(uResp.x, 0.0));
  float g = 0.0;
  for (int k = 0; k < ${BRONCHI_PER_CELL}; k++) {
    if (k >= n) break;
    int o = BR_BASE + int(c.x) + 2 * k;
    vec4 a = sceneTexel(o);
    vec4 b = sceneTexel(o + 1);
    vec3 ab = b.xyz - a.xyz;
    vec3 w = q - a.xyz;
    float t = clamp(dot(w, ab) / dot(ab, ab), 0.0, 1.0);
    w -= ab * t;
    w -= uElev * (${f4(P.elevationDiscount.value)} * dot(w, uElev));
    float rr = dot(w, w) / (a.w * a.w);
    if (rr >= 4.0) continue;
    float k1 = 1.0 - 0.25 * rr;
    g = max(g, k1 * k1 * bronchialAir(b.w + t * length(ab) + adv, c.z));
  }
  return g;
}
// el campo del pulmón sin aire en m con su broncograma: el moteado avivado y el eco en fase
vec2 airlessField(vec2 field, vec3 q, float u) {
  float g = bronchogramAt(q, u);
  return field * (1.0 + ${f4(P.echoGain.value)} * g) + vec2(${f4(P.specularEcho.value)} * g, 0.0);
}
`;
