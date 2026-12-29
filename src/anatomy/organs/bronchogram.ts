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
 * El aire no llena todas las ramas finas de punta a punta (decisión 106): en parte de ellas las secreciones lo cortan en tramos de unos
 * milímetros, que se ven como focos puntiformes o lenticulares y avanzan con la inspiración; las demás y los bronquios gruesos quedan
 * continuos, el trazo lineal que se ramifica.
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
  wanderMm: {
    value: 0.8,
    unit: 'mm',
    range: [0.4, 1.8],
    evidence: 'estimado',
    sources: ['montesantos-arbolbronquial-2016'],
    note:
      'Cuánto se aparta una rama de la recta entre sus extremos (±, en cada eje): los modelos del árbol la dan recta, y en la TC ondula. Con ella el brillo ' +
      'cambia a lo largo y el trazo se parte en tramos y puntos [ESTIMACIÓN PROPIA, a la vista]',
  },
  wanderPeriodMm: {
    value: 13,
    unit: 'mm',
    range: [8, 25],
    evidence: 'estimado',
    sources: ['montesantos-arbolbronquial-2016'],
    note: 'Paso de esa ondulación: el orden de la distancia entre dos divisiones [ESTIMACIÓN PROPIA]',
  },
  meniscusMm: {
    value: 8,
    unit: 'mm',
    range: [6, 20],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note:
      'Paso con el que el brillo del aire sube y baja (± 35 %) a lo largo de un bronquio: el moco lo estrecha a trechos. Va con el aire: ' +
      'también se ve avanzar donde no hay un frente [ESTIMACIÓN PROPIA]',
  },
  airSegmentFraction: {
    value: 0.45,
    unit: 'fracción',
    range: [0.25, 0.7],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009', 'reissig-nac-2012'],
    note:
      'Parte de la longitud de una rama a tramos que conserva aire (decisión 106): en la consolidación las secreciones cortan la columna ' +
      'de aire en tramos, y el broncograma de libro son focos hiperecogénicos puntiformes o lenticulares además de trazos lineales ' +
      'que se ramifican (Lichtenstein 2009; Reissig 2012: broncograma en el 86,7 % de las neumonías). Con el paso de `meniscusMm`, ' +
      'tramos de unos 3–4 mm, desiguales. Van con el aire: avanzan con la inspiración. Con todas las ramas llenas de punta a punta ' +
      'solo salían trazos largos [ESTIMACIÓN PROPIA, a la vista]',
  },
  segmentedBranchFraction: {
    value: 0.75,
    unit: 'fracción',
    range: [0.2, 0.8],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009', 'reissig-nac-2012'],
    note:
      'Parte de las ramas finas con el aire a tramos (decisión 106); el resto lo conserva de punta a punta y da el trazo lineal que ' +
      'se ramifica. El libro describe las dos formas en la misma consolidación: focos puntiformes o lenticulares y trazos ' +
      'arboriformes. Los bronquios de más de `CONTINUOUS_RADIUS_MM` de radio no se cortan [ESTIMACIÓN PROPIA]',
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
export const BRONCHI_PER_CELL = 56;
/** Alcance (mm, sobre la pleura) de un bronquio: más lejos no brilla. El horneado lo usa para listar las celdas que cruza. */
export const BRONCHUS_REACH_MM = 6;
/** Grosor (σ, mm) de la cara del aire a lo largo del haz: menos que el pulso, que lo fija. */
export const FACE_MM = 0.35;
/** Seno del ángulo con el haz por debajo del cual la rama corre con él y no tiene cara delantera. */
const ALONG = 0.35;
/** Media anchura del frente del aire (mm). */
const FRONT_MM = 0.8;
/** Desde esta longitud (mm) una rama ondula del todo; las cortas, en proporción. */
const WANDER_FULL_MM = 12;
/** Cuánto sube y baja el brillo del aire a lo largo de una rama (±, fracción). */
const MENISCUS = 0.35;
/** Radios (mm) entre los que una rama deja de cortarse: los bronquios gruesos, que el exudado no ocluye, quedan continuos. */
const SEGMENT_RADIUS_MM = 1.2;
const CONTINUOUS_RADIUS_MM = 1.8;
/** Media anchura (en seno de la fase) del borde de un tramo de aire. */
const SEGMENT_EDGE = 0.25;
/** Umbral del seno de la fase que deja con aire la fracción `airSegmentFraction` de la rama. */
const SEGMENT_FINE = Math.sin(Math.PI * (0.5 - P.airSegmentFraction.value));
/** Umbral con el que toda la rama tiene aire. */
const SEGMENT_OPEN = -1 - SEGMENT_EDGE;
/** Cuánto se adelanta y atrasa la fase de los tramos (rad) y con qué paso frente al de los tramos: que no salgan en hilera regular. */
const SEGMENT_JITTER = 1.1;
const SEGMENT_JITTER_RATE = 0.43;
/** El sorteo de una rama, de su semilla: 0,5 + 0,5·sen(SEGMENT_DRAW·semilla); entera desde SEGMENT_PICK; a tramos cada vez más largos en los SEGMENT_PICK_EDGE de antes. */
const SEGMENT_DRAW = 7.3;
const SEGMENT_PICK = 0.5 + 0.5 * Math.sin(Math.PI * (P.segmentedBranchFraction.value - 0.5));
const SEGMENT_PICK_EDGE = 0.2;

/**
 * Cuánto aire hay (0–1) en el punto de fase `phase` de una rama de radio `r` y semilla `seed` (decisión 106): a tramos desiguales en
 * parte de las finas, seguido en las demás y en las gruesas (gemelo GLSL, dentro de `bronchogramAt`).
 */
export function airSegment(r: number, phase: number, seed: number): number {
  const open = Math.max(
    smoothstep(SEGMENT_RADIUS_MM, CONTINUOUS_RADIUS_MM, r),
    smoothstep(SEGMENT_PICK - SEGMENT_PICK_EDGE, SEGMENT_PICK, 0.5 + 0.5 * Math.sin(SEGMENT_DRAW * seed)),
  );
  const c = SEGMENT_FINE + (SEGMENT_OPEN - SEGMENT_FINE) * open;
  const p = phase + SEGMENT_JITTER * Math.sin(SEGMENT_JITTER_RATE * phase + 2.3 * seed);
  return smoothstep(c - SEGMENT_EDGE, c + SEGMENT_EDGE, Math.sin(p));
}

/** Desde esta distancia² (mm²) al trazo no se mira la rama. */
const FAR2 = 12;

/** Radio de la sección circular equivalente en el frente de aire (204). */
export const airRadius = (radius: number, fraction: number): number => radius * Math.sqrt(fraction);

/** Cuánto ha avanzado el aire hacia la periferia (mm) con el diafragma bajado `caudalMm`. */
export const bronchialAdvanceMm = (caudalMm: number): number =>
  Math.min(P.maxAdvanceMm.value, (P.inspiratoryAdvanceMm.value * Math.max(caudalMm, 0)) / P.quietCaudalMm.value);

/** σ (mm) de través del trazo de un bronquio de radio `r`: la luz con su pared (un tercio de la luz) y lo que ondula. */
const strokeSigma = (r: number): number => 0.35 + 0.35 * r;

/**
 * El eje de una rama a `s` mm de su punta: una rama no es recta, ondula hasta un milímetro a cada lado sin despegarse de sus extremos. `e`
 * es la dirección de la cuerda; devuelve lo que el eje se aparta de ella y su dirección ahí (gemelo GLSL, dentro de `bronchogramAt`).
 */
export function branchAxis(e: Vec3, s: number, L: number, seed: number): { off: Vec3; dir: Vec3 } {
  const h = Math.hypot(e[0], e[1]) + 1e-4;
  const s1: Vec3 = [-e[1] / h, e[0] / h, 0];
  const s2: Vec3 = [-e[2] * s1[1], e[2] * s1[0], e[0] * s1[1] - e[1] * s1[0]];
  const amp = P.wanderMm.value * Math.min(L / WANDER_FULL_MM, 1);
  const kl = Math.PI / L;
  const kw = (2 * Math.PI) / P.wanderPeriodMm.value;
  const [env, denv] = [Math.sin(kl * s), kl * Math.cos(kl * s)];
  const [p1, p2] = [kw * s + 1.7 * seed, 0.7 * kw * s + 2.9 * seed];
  const b1 = amp * env * Math.sin(p1);
  const b2 = amp * env * Math.sin(p2);
  const d1 = amp * (denv * Math.sin(p1) + env * kw * Math.cos(p1));
  const d2 = amp * (denv * Math.sin(p2) + env * 0.7 * kw * Math.cos(p2));
  const off: Vec3 = [0, 1, 2].map((a) => s1[a] * b1 + s2[a] * b2) as Vec3;
  const d: Vec3 = [0, 1, 2].map((a) => e[a] + s1[a] * d1 + s2[a] * d2) as Vec3;
  const n = Math.hypot(d[0], d[1], d[2]);
  return { off, dir: [d[0] / n, d[1] / n, d[2] / n] };
}

/** Inicio de las dos listas de la celda, en componentes. Fuera del mapa ambas están vacías. */
export function airCell(u: number, z: number): number {
  const G = BRONCHI_GRID;
  const j = Math.floor((u - G.U0) / G.D);
  const i = Math.floor((z - G.Z0) / G.D);
  return j < 0 || j >= G.NU || i < 0 || i >= G.NZ ? -1 : (BRONCHI_CELLS_BASE + i * G.NU + j) * 4;
}

/**
 * Lo que hay de bronquio con aire en el punto q del pulmón en espiración (x, y materiales y la z de `lungMapZ`), con el arco u: la cara
 * del aire de frente al haz, la pared en cualquier dirección y la reverberación de detrás (0–1,25). `dir`, la dirección del haz;
 * `elev`, la de la elevación (gemelo GLSL `bronchogramAt`).
 */
export function bronchogramAt(f: LungFill, q: Vec3, u: number, dir: Vec3, elev: Vec3, caudalMm: number): Vec3 {
  const out: Vec3 = [0, 0, 0];
  const c = airCell(u, q[2]);
  if (c < 0) return out;
  const T = f.data;
  const n = Math.min(T[c + 1], BRONCHI_PER_CELL);
  const adv = bronchialAdvanceMm(caudalMm);
  for (let k = 0; k < n; k++) {
    const o = (BRONCHI_BASE + T[c] + 2 * k) * 4;
    const ab: Vec3 = [T[o + 4] - T[o], T[o + 5] - T[o + 1], T[o + 6] - T[o + 2]];
    const L = Math.hypot(ab[0], ab[1], ab[2]);
    const w: Vec3 = [q[0] - T[o], q[1] - T[o + 1], q[2] - T[o + 2]];
    const s = clamp((w[0] * ab[0] + w[1] * ab[1] + w[2] * ab[2]) / L, 0, L);
    const ax = branchAxis([ab[0] / L, ab[1] / L, ab[2] / L], s, L, T[o + 2]);
    for (let a = 0; a < 3; a++) w[a] -= (ab[a] * s) / L + ax.off[a];
    const e = P.elevationDiscount.value * (w[0] * elev[0] + w[1] * elev[1] + w[2] * elev[2]);
    for (let a = 0; a < 3; a++) w[a] -= elev[a] * e;
    const cs = dir[0] * ax.dir[0] + dir[1] * ax.dir[1] + dir[2] * ax.dir[2];
    const sn = Math.sqrt(Math.max(1 - cs * cs, 0));
    // hondura bajo el eje, en el plano perpendicular a él, y lo que queda de través
    let y = 0;
    for (let a = 0; a < 3; a++) y += (w[a] * (dir[a] - cs * ax.dir[a])) / Math.max(sn, ALONG);
    const x2 = w[0] ** 2 + w[1] ** 2 + w[2] ** 2 - y * y;
    if (x2 > FAR2) continue;

    const phase = ((s + adv) * 2 * Math.PI) / P.meniscusMm.value + T[o + 2];
    const air = smoothstep(-FRONT_MM, FRONT_MM, s + adv - T[o + 7]) * airSegment(T[o + 3], phase, T[o + 2]);
    const radius = airRadius(T[o + 3], air);
    y += radius * Math.min(sn / ALONG, 1);
    const sigma = strokeSigma(radius);
    const lit = Math.exp(-x2 / (2 * sigma * sigma)) * air * (1 + MENISCUS * Math.sin(phase));
    const face = Math.exp(-(y * y) / (2 * FACE_MM ** 2));
    const body = Math.exp(-((y - 0.5 * radius) ** 2) / (2 * sigma * sigma));
    // el lóbulo de una pared rugosa (y de la apertura): a 60° del haz queda el 42 % y a 45°, un octavo
    const lobe = sn ** 6;
    out[0] = Math.max(out[0], lit * lobe * face);
    out[1] = Math.max(out[1], lit * body);
    if (y > 0) out[2] = Math.max(out[2], lit * lobe * Math.exp(-y / P.tailMm.value));
  }
  return out;
}

const f4 = (x: number): string => x.toFixed(4);
const G = BRONCHI_GRID;

/** El mismo gas en la transmisión (A1) y en la reflexión (B1). */
export const ACINAR_GLSL = /* glsl */ `
#define BR_CELLS ${LUNG_FILL_BASE + BRONCHI_CELLS_BASE}
#define BR_BASE ${LUNG_FILL_BASE + BRONCHI_BASE}
#define BR_NU ${G.NU}
#define BR_NZ ${G.NZ}
const vec3 BR_GRID = vec3(${f4(G.U0)}, ${f4(G.Z0)}, ${f4(G.D)});
vec4 airCell(float u, float z) {
  int j = int(floor((u - BR_GRID.x) / BR_GRID.z));
  int i = int(floor((z - BR_GRID.y) / BR_GRID.z));
  if (j < 0 || j >= BR_NU || i < 0 || i >= BR_NZ) return vec4(0.0);
  return sceneTexel(BR_CELLS + i * BR_NU + j);
}
vec3 acinarAt(vec3 q, vec4 c, vec3 d, float step) {
  vec3 g = vec3(0.0);
  for (int k = 0; k < int(c.w); k++) {
    vec4 p = sceneTexel(BR_BASE + int(c.z) + k);
    vec3 w = q - p.xyz;
    if (step == 0.0) w -= uElev * (${f4(P.elevationDiscount.value)} * dot(w, uElev));
    float s = dot(w, d);
    float h2 = p.w * p.w - max(0.0, dot(w,w) - s*s);
    if (h2 <= 0.0) continue;
    float h = sqrt(h2);
    if (step > 0.0) g.z += clamp(h + 0.5 * step - abs(s), 0.0, min(2.0*h, step));
    else {
      float y = s + h;
      float a = h2 / (p.w * p.w);
      g.xy = max(g.xy, a * vec2(exp(-y*y*${f4(1 / (2 * FACE_MM ** 2))}), y > 0.0 ? exp(-y*${f4(1 / P.tailMm.value)}) : 0.0));
    }
  }
  g.z = min(step,g.z);
  return g;
}
`;

/** Gemelo GLSL (en la pasada B): usa `sceneTexel`, `uResp` y `uElev`. */
export const BRONCHOGRAM_GLSL = /* glsl */ `${ACINAR_GLSL}
// los bronquios con aire en q (x, y materiales y la z del pulmón en espiración), de los de su celda: (cara de frente al haz d, pared, cola)
vec3 bronchogramAt(vec3 q, vec4 c, vec3 d) {
  vec3 g = vec3(0.0);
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
    // el eje ondula sin despegarse de sus extremos (branchAxis)
    float h = length(e.xy) + 1e-4;
    vec3 s1 = vec3(-e.y, e.x, 0.0) / h;
    vec3 s2 = cross(e, s1);
    float amp = ${f4(P.wanderMm.value)} * min(len * ${f4(1 / WANDER_FULL_MM)}, 1.0);
    float kl = ${f4(Math.PI)} / len;
    float ev = sin(kl * s);
    float de = kl * cos(kl * s);
    vec2 ph = vec2(${f4((2 * Math.PI) / P.wanderPeriodMm.value)}, ${f4((1.4 * Math.PI) / P.wanderPeriodMm.value)}) * s + vec2(1.7, 2.9) * a.z;
    vec2 sp = sin(ph);
    vec2 db = amp * (de * sp + ev * vec2(${f4((2 * Math.PI) / P.wanderPeriodMm.value)}, ${f4((1.4 * Math.PI) / P.wanderPeriodMm.value)}) * cos(ph));
    w -= amp * ev * (s1 * sp.x + s2 * sp.y);
    e = normalize(e + s1 * db.x + s2 * db.y);
    w -= uElev * (${f4(P.elevationDiscount.value)} * dot(w, uElev));
    float cs = dot(d, e);
    float sn = sqrt(max(1.0 - cs * cs, 0.0));
    // hondura bajo el eje, en el plano perpendicular a él, y lo que queda de través
    float y = dot(w, d - cs * e) / max(sn, ${f4(ALONG)});
    float x2 = dot(w, w) - y * y;
    if (x2 > ${f4(FAR2)}) continue;

    float phs = (s + adv) * ${f4((2 * Math.PI) / P.meniscusMm.value)} + a.z;
    // decisión 106: el aire a tramos desiguales en parte de las ramas finas (airSegment)
    float opn = max(smoothstep(${f4(SEGMENT_RADIUS_MM)}, ${f4(CONTINUOUS_RADIUS_MM)}, a.w),
      smoothstep(${f4(SEGMENT_PICK - SEGMENT_PICK_EDGE)}, ${f4(SEGMENT_PICK)}, 0.5 + 0.5 * sin(${f4(SEGMENT_DRAW)} * a.z)));
    float pc = mix(${f4(SEGMENT_FINE)}, ${f4(SEGMENT_OPEN)}, opn);
    float seg = smoothstep(pc - ${f4(SEGMENT_EDGE)}, pc + ${f4(SEGMENT_EDGE)}, sin(phs + ${f4(SEGMENT_JITTER)} * sin(${f4(SEGMENT_JITTER_RATE)} * phs + 2.3 * a.z)));
    float air = smoothstep(${f4(-FRONT_MM)}, ${f4(FRONT_MM)}, s + adv - b.w) * seg;
    float radius = a.w * sqrt(air);
    y += radius * min(sn * ${f4(1 / ALONG)}, 1.0);
    float sg = ${f4(strokeSigma(0))} + ${f4(strokeSigma(1) - strokeSigma(0))} * radius;
    float lit = exp(-x2 / (2.0 * sg * sg)) * air * (1.0 + ${f4(MENISCUS)} * sin(phs));
    float face = exp(-y * y * ${f4(1 / (2 * FACE_MM ** 2))});
    float yb = y - 0.5 * radius;
    float lobe = sn * sn;
    lobe *= lobe * lobe;
    g = max(g, lit * vec3(lobe * face, exp(-yb * yb / (2.0 * sg * sg)), y > 0.0 ? lobe * exp(-y * ${f4(1 / P.tailMm.value)}) : 0.0));
  }
  return g;
}
// el campo del pulmón sin aire en m con su broncograma: el eco en fase de la cara del aire y el moteado avivado
vec2 airlessField(vec2 field, vec3 q, float u, vec3 d) {
  vec4 c = airCell(u, q.z);
  vec3 g = bronchogramAt(q, c, d);
  g.xz = max(g.xz, acinarAt(q, c, d, 0.0).xy);
  return field * (1.0 + ${f4(P.wallEcho.value)} * g.y + ${f4(P.tailEcho.value)} * g.z) + vec2(${f4(P.specularEcho.value)} * g.x + ${f4(P.wallFaceEcho.value)} * g.y, 0.0);
}
`;
