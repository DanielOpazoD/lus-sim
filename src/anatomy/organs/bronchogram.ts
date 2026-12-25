import { defineParameters } from '../../core/evidence';
import { clamp, smoothstep, type Vec3 } from '../../core/vec3';
import { BRONCHI_BASE, BRONCHI_CELLS_BASE, BRONCHI_GRID, LUNG_FILL_BASE, type LungFill } from './lungFill';

/**
 * El broncograma aéreo (lus-sim, lesiones (decisión 62)): los bronquios de una consolidación que conservan aire. Son anatomía: un
 * árbol que viene del hilio y se divide hacia la periferia (`lungFillBake.ts` lo hace crecer), con una sola decisión por rama: o la
 * llena el exudado o lleva aire, entera o hasta un frente. Con la inspiración el frente avanza hacia la periferia: el broncograma
 * dinámico, que distingue la neumonía de la atelectasia obstructiva (Lichtenstein 2009).
 *
 * Lo que devuelve una rama con aire no es el tubo entero, sino la cara del aire que mira a la sonda, un trazo fino a lo largo del
 * bronquio: fuerte donde el haz la encuentra de frente, débil (solo lo que dispersa la pared) donde corre con él; y detrás de los tramos
 * casi perpendiculares, una reverberación corta. Un bronquio cortado de través queda en un punto.
 *
 * Cada segmento son dos téxeles: (A, radio) y (B, hasta dónde llega el aire desde A), con A en la periferia y B hacia el hilio, en el
 * espacio del pulmón en espiración.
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
  specularEcho: {
    value: 9,
    unit: 'amplitud relativa al moteado del hígado',
    range: [5, 30],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note:
      'Eco en fase de la cara del aire de un bronquio perpendicular al haz (antes de la PSF, que lo reparte): el trazo queda en 2–3 ' +
      'veces el gris de la consolidación, por debajo de la pleura [ESTIMACIÓN PROPIA, a la vista]',
  },
  wallEcho: {
    value: 3,
    unit: 'amplitud relativa al parénquima',
    range: [1, 10],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note:
      'Lo que dispersa la pared del bronquio con aire en cualquier dirección (aviva el moteado): con esto se ve también el que corre con ' +
      'el haz, más tenue [ESTIMACIÓN PROPIA, a la vista]',
  },
  wallFaceEcho: {
    value: 4.5,
    unit: 'amplitud relativa al moteado del hígado',
    range: [2, 9],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note:
      'La parte en fase de esa pared, la misma en cualquier dirección: da continuidad a la rama oblicua, que con el moteado solo se rompe ' +
      'en granos. La mitad del eco de frente [ESTIMACIÓN PROPIA, a la vista]',
  },
  tailEcho: {
    value: 1.3,
    unit: 'amplitud relativa al parénquima',
    range: [0, 4],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note: 'Reverberación detrás de un tramo perpendicular, al nacer: aviva el moteado [ESTIMACIÓN PROPIA]',
  },
  tailMm: {
    value: 4,
    unit: 'mm',
    range: [2, 8],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note: 'Caída de esa reverberación con la hondura: se pierde en ≈ 1 cm, no llega al fondo como una línea B [ESTIMACIÓN PROPIA]',
  },
  meniscusMm: {
    value: 11,
    unit: 'mm',
    range: [6, 20],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note:
      'Paso con el que el brillo del aire sube y baja (± 25 %) a lo largo de un bronquio: el moco lo estrecha a trechos. Va con el aire: ' +
      'también se ve avanzar donde no hay un frente [ESTIMACIÓN PROPIA]',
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
export const BRONCHI_PER_CELL = 40;
/** Alcance (mm, sobre la pleura) de un bronquio: más lejos no brilla. El horneado lo usa para listar las celdas que cruza. */
export const BRONCHUS_REACH_MM = 6;
/** Grosor (σ, mm) de la cara del aire a lo largo del haz: menos que el pulso, que lo fija. */
const FACE_MM = 0.35;
/** Seno del ángulo con el haz por debajo del cual la rama corre con él y no tiene cara delantera. */
const ALONG = 0.35;
/** Media anchura del frente del aire (mm). */
const FRONT_MM = 0.8;
/** Desde esta distancia² (mm²) al trazo no se mira la rama. */
const FAR2 = 12;

/** Cuánto ha avanzado el aire hacia la periferia (mm) con el diafragma bajado `caudalMm`. */
export const bronchialAdvanceMm = (caudalMm: number): number =>
  Math.min(P.maxAdvanceMm.value, (P.inspiratoryAdvanceMm.value * Math.max(caudalMm, 0)) / P.quietCaudalMm.value);

/** σ (mm) de través del trazo de un bronquio de radio `r`: la luz con su pared (un tercio de la luz) y lo que ondula. */
const strokeSigma = (r: number): number => 0.4 + 0.4 * r;

/**
 * Lo que hay de bronquio con aire en el punto q del pulmón en espiración (x, y materiales y la z de `lungMapZ`), con el arco u: la cara
 * del aire de frente al haz, la pared en cualquier dirección y la reverberación de detrás (0–1,25). `dir`, la dirección del haz;
 * `elev`, la de la elevación (gemelo GLSL `bronchogramAt`).
 */
export function bronchogramAt(f: LungFill, q: Vec3, u: number, dir: Vec3, elev: Vec3, caudalMm: number): Vec3 {
  const G = BRONCHI_GRID;
  const out: Vec3 = [0, 0, 0];
  const j = Math.floor((u - G.U0) / G.D);
  const i = Math.floor((q[2] - G.Z0) / G.D);
  if (j < 0 || j >= G.NU || i < 0 || i >= G.NZ) return out;
  const T = f.data;
  const c = (BRONCHI_CELLS_BASE + i * G.NU + j) * 4;
  const n = Math.min(T[c + 1], BRONCHI_PER_CELL);
  const adv = bronchialAdvanceMm(caudalMm);
  for (let k = 0; k < n; k++) {
    const o = (BRONCHI_BASE + T[c] + 2 * k) * 4;
    const ab: Vec3 = [T[o + 4] - T[o], T[o + 5] - T[o + 1], T[o + 6] - T[o + 2]];
    const L = Math.hypot(ab[0], ab[1], ab[2]);
    const w: Vec3 = [q[0] - T[o], q[1] - T[o + 1], q[2] - T[o + 2]];
    const s = clamp((w[0] * ab[0] + w[1] * ab[1] + w[2] * ab[2]) / L, 0, L);
    for (let a = 0; a < 3; a++) w[a] -= (ab[a] * s) / L;
    const e = P.elevationDiscount.value * (w[0] * elev[0] + w[1] * elev[1] + w[2] * elev[2]);
    for (let a = 0; a < 3; a++) w[a] -= elev[a] * e;
    const cs = (dir[0] * ab[0] + dir[1] * ab[1] + dir[2] * ab[2]) / L;
    const sn = Math.sqrt(Math.max(1 - cs * cs, 0));
    // hondura bajo el eje, en el plano perpendicular a él, y lo que queda de través
    let y = 0;
    for (let a = 0; a < 3; a++) y += (w[a] * (dir[a] - (cs * ab[a]) / L)) / Math.max(sn, ALONG);
    const x2 = w[0] ** 2 + w[1] ** 2 + w[2] ** 2 - y * y;
    if (x2 > FAR2) continue;
    y += T[o + 3] * Math.min(sn / ALONG, 1);
    const sigma = strokeSigma(T[o + 3]);
    const lit =
      Math.exp(-x2 / (2 * sigma * sigma)) *
      smoothstep(-FRONT_MM, FRONT_MM, s + adv - T[o + 7]) *
      (1 + 0.25 * Math.sin(((s + adv) * 2 * Math.PI) / P.meniscusMm.value + T[o + 2]));
    const face = Math.exp(-(y * y) / (2 * FACE_MM ** 2));
    const body = Math.exp(-((y - 0.5 * T[o + 3]) ** 2) / (2 * sigma * sigma));
    // el lóbulo de una pared rugosa (y de la apertura): a 60° del haz queda un tercio y a 45°, nada
    const lobe = sn ** 8;
    out[0] = Math.max(out[0], lit * lobe * face);
    out[1] = Math.max(out[1], lit * body);
    if (y > 0) out[2] = Math.max(out[2], lit * lobe * Math.exp(-y / P.tailMm.value));
  }
  return out;
}

const f4 = (x: number): string => x.toFixed(4);
const G = BRONCHI_GRID;

/** Gemelo GLSL (en la pasada B): usa `sceneTexel`, `uResp` y `uElev`. */
export const BRONCHOGRAM_GLSL = /* glsl */ `
#define BR_CELLS ${LUNG_FILL_BASE + BRONCHI_CELLS_BASE}
#define BR_BASE ${LUNG_FILL_BASE + BRONCHI_BASE}
#define BR_NU ${G.NU}
#define BR_NZ ${G.NZ}
const vec3 BR_GRID = vec3(${f4(G.U0)}, ${f4(G.Z0)}, ${f4(G.D)});
// los bronquios con aire en q (x, y materiales y la z del pulmón en espiración), de los de su celda: (cara de frente al haz d, pared, cola)
vec3 bronchogramAt(vec3 q, float u, vec3 d) {
  vec3 g = vec3(0.0);
  int j = int(floor((u - BR_GRID.x) / BR_GRID.z));
  int i = int(floor((q.z - BR_GRID.y) / BR_GRID.z));
  if (j < 0 || j >= BR_NU || i < 0 || i >= BR_NZ) return g;
  vec4 c = sceneTexel(BR_CELLS + i * BR_NU + j);
  int n = min(int(c.y), ${BRONCHI_PER_CELL});
  float adv = min(${f4(P.maxAdvanceMm.value)}, ${f4(P.inspiratoryAdvanceMm.value / P.quietCaudalMm.value)} * max(uResp.x, 0.0));
  for (int k = 0; k < ${BRONCHI_PER_CELL}; k++) {
    if (k >= n) break;
    int o = BR_BASE + int(c.x) + 2 * k;
    vec4 a = sceneTexel(o);
    vec4 b = sceneTexel(o + 1);
    float len = length(b.xyz - a.xyz);
    vec3 e = (b.xyz - a.xyz) / len;
    vec3 w = q - a.xyz;
    float s = clamp(dot(w, e), 0.0, len);
    w -= e * s;
    w -= uElev * (${f4(P.elevationDiscount.value)} * dot(w, uElev));
    float cs = dot(d, e);
    float sn = sqrt(max(1.0 - cs * cs, 0.0));
    // hondura bajo el eje, en el plano perpendicular a él, y lo que queda de través
    float y = dot(w, d - cs * e) / max(sn, ${f4(ALONG)});
    float x2 = dot(w, w) - y * y;
    if (x2 > ${f4(FAR2)}) continue;
    y += a.w * min(sn * ${f4(1 / ALONG)}, 1.0);
    float sg = ${f4(strokeSigma(0))} + ${f4(strokeSigma(1) - strokeSigma(0))} * a.w;
    float lit = exp(-x2 / (2.0 * sg * sg)) * smoothstep(${f4(-FRONT_MM)}, ${f4(FRONT_MM)}, s + adv - b.w)
      * (1.0 + 0.25 * sin((s + adv) * ${f4((2 * Math.PI) / P.meniscusMm.value)} + a.z));
    float face = exp(-y * y * ${f4(1 / (2 * FACE_MM ** 2))});
    float yb = y - 0.5 * a.w;
    float lobe = sn * sn;
    lobe *= lobe;
    lobe *= lobe;
    g = max(g, lit * vec3(lobe * face, exp(-yb * yb / (2.0 * sg * sg)), y > 0.0 ? lobe * exp(-y * ${f4(1 / P.tailMm.value)}) : 0.0));
  }
  return g;
}
// el campo del pulmón sin aire en m con su broncograma: el eco en fase de la cara del aire y el moteado avivado
vec2 airlessField(vec2 field, vec3 q, float u, vec3 d) {
  vec3 g = bronchogramAt(q, u, d);
  return field * (1.0 + ${f4(P.wallEcho.value)} * g.y + ${f4(P.tailEcho.value)} * g.z) + vec2(${f4(P.specularEcho.value)} * g.x + ${f4(P.wallFaceEcho.value)} * g.y, 0.0);
}
`;
