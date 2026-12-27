import { Interface, INTERFACES } from '../anatomy/interfaces';
import { defineParameters } from '../core/evidence';
import { smoothstep, type Vec3 } from '../core/vec3';

/**
 * La superficie del aire que ve una línea (lus-sim, decisión 62): lo que la pasada B multiplica en la línea pleural, en su
 * coherencia (la serie de las líneas A) y en los haces de las trampas, según qué hay delante del aire (tipo de A0, `HitsLine.pleura`):
 *
 *  - 3, la pleura con el pulmón pegado: 1 en todo; donde hay fibrosis, la parte perdida de la línea (`lungFill.ts`) apaga la línea y
 *    sus réplicas;
 *  - 2, el pulmón aireado bajo el líquido: la pleura visceral, lisa: la línea y los haces, 1; la coherencia, el lóbulo de su cara
 *    con su inclinación (la del pulmón que flota no mira siempre a la sonda);
 *  - 1, la frontera profunda del pulmón sin aire: rugosa a la escala del haz, sin imagen especular (ni línea A ni pared copiada), con
 *    un eco que va de foco en foco y, bajo los focos, el haz de sus trampas (el signo de los jirones).
 */
export const LUNG_SURFACE = defineParameters('ultrasound.lungSurface', {
  shredLine: {
    value: 0.45,
    unit: 'relativa a la línea pleural',
    range: [0.3, 1],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004'],
    note:
      'Eco de la frontera entre el pulmón sin aire y el aireado en un foco de brillo 1: la misma discontinuidad que la pleura, repartida ' +
      'en facetas que no miran todas al haz. Con 0,7 los focos iban 2,7–4,9 veces sobre el velo de detrás y el borde era un hilo de ' +
      'cuentas; en los clips, 1,3–2,4 [ESTIMACIÓN PROPIA, a la vista]',
  },
  shredBeamMin: {
    value: 0.25,
    unit: 'relativa a la trampa',
    range: [0, 0.5],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004'],
    note:
      'Reirradiación de las trampas bajo una celda sin foco de la frontera: el pulmón de detrás está a medio llenar en todas partes y su ' +
      'velo no se corta donde el borde no brilla. Más de esto da un velo parejo y lechoso, sin haces sueltos [ESTIMACIÓN PROPIA]',
  },
  shredBeamMax: {
    value: 1.5,
    unit: 'relativa a la trampa',
    range: [1, 2.5],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004'],
    note: 'Lo mismo bajo un foco de brillo 1: el haz que nace en los jirones, algo más que una línea B [ESTIMACIÓN PROPIA]',
  },
  shredThickness: {
    value: 3.6,
    unit: 'relativo a la línea pleural',
    range: [1, 4],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004'],
    note:
      'Grosor axial del eco de la frontera: dentro del haz hay facetas a distintas honduras (alvéolos llenos y vacíos mezclados), y el ' +
      'borde se ve grueso y difuso, no como la línea fina de una cara lisa [ESTIMACIÓN PROPIA, a la vista]',
  },
  shardMm: {
    value: 3,
    unit: 'mm',
    range: [1.5, 5],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004', 'targhetta-consolidacion-1992'],
    note:
      'Tamaño de los jirones: a este paso el eco de la frontera se enciende y se apaga a lo largo, a lo ancho y en hondura (algo menos de ' +
      'la mitad no devuelve casi nada), así que el borde es una fila de fragmentos también donde es empinado, y nunca una línea ' +
      'seguida [ESTIMACIÓN PROPIA sobre imágenes publicadas]',
  },
  shredTrapOrbitMm: {
    value: 7,
    unit: 'mm',
    range: [4, 12],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004'],
    note:
      'Las trampas de la frontera se buscan en el mapa girando con la hondura en un círculo de este radio (1 mm de mapa por mm): en una ' +
      'cara casi paralela al haz todas las líneas cruzan el mismo punto, y sin esto verían la misma trampa como un haz ancho y liso. El ' +
      'círculo no sale del halo de la lesión [ESTIMACIÓN PROPIA]',
  },
  lostLineFloor: {
    value: 0.03,
    unit: 'relativa a la línea pleural',
    range: [0, 0.1],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018'],
    note: 'Lo que queda de la línea pleural donde la fibrosis la interrumpe [ESTIMACIÓN PROPIA]',
  },
});

const P = LUNG_SURFACE.params;
/** La distancia al borde de la cortina (mm) de una superficie de aire tras líquido o pulmón sin aire: lejos, todo aire. */
export const SURFACE_EDGE_MM = 1e3;
/** 1/(4s²) del lóbulo de la cara de la pleura (`uIface[IF_PLEURA_WALL].z`). */
const PLEURA_LOBE = 1 / (4 * INTERFACES[Interface.PleuraWall].slopeRms ** 2);
const f4 = (x: number): string => x.toFixed(4);

/** Los vectores de onda del dibujo de los jirones (u, z, hondura; rad/mm): tres ondas de periodo 2·`shardMm`, sin eje común. */
const SHARD_WAVES: readonly Vec3[] = (
  [
    [0.81, 0.33, 0.48],
    [-0.42, 0.78, 0.46],
    [0.29, -0.55, 0.78],
  ] as const
).map((w) => w.map((x) => +((x * Math.PI) / P.shardMm.value).toFixed(6)) as unknown as Vec3);
const SHARD_LOW = -0.35;
const SHARD_HIGH = 0.6;
const SHARD_FLOOR = 0.03;
const SHARD_PEAK = 1.5;

/**
 * Los jirones de la frontera del pulmón sin aire: cuánto del brillo de su celda devuelve el punto (u, z) del mapa a `inside` mm de hondura
 * (de casi 0 a 1,5). Es un dibujo fijo del pulmón en tres dimensiones: en una frontera empinada, todas las líneas cruzan el mismo
 * punto del mapa y solo la hondura las distingue. Gemelo de `shardLight`.
 */
export function shardLight(u: number, z: number, inside: number): number {
  let s = 0;
  for (const w of SHARD_WAVES) s += Math.sin(w[0] * u + w[1] * z + w[2] * inside);
  return SHARD_FLOOR + (SHARD_PEAK - SHARD_FLOOR) * smoothstep(SHARD_LOW, SHARD_HIGH, s);
}

/** Factores de la superficie: coherencia de la reflexión, línea pleural y haces de las trampas. */
export interface SurfaceGains {
  coherence: number;
  line: number;
  beam: number;
}

/** Lóbulo angular de la cara pleural, normalizado en incidencia perpendicular. */
export function pleuralLobe(cosI: number): number {
  const c2 = cosI * cosI;
  return Math.exp((-(1 - c2) / Math.max(c2, 1e-4)) * PLEURA_LOBE);
}

/**
 * Gemelo de `lungSurface`: `kind`, el tipo de A0; `glow` y `loss`, los de la tabla fina en el punto del pulmón (`lungFillAt`); `cosI`, la
 * incidencia de la línea en la superficie.
 */
export function surfaceGains(kind: number, glow: number, loss: number, cosI = 1): SurfaceGains {
  if (kind > 2.5) return { coherence: 1 - loss, line: 1 - (1 - P.lostLineFloor.value) * loss, beam: 1 };
  if (kind > 1.5) return { coherence: pleuralLobe(cosI), line: 1, beam: 1 };
  return {
    coherence: 0,
    line: P.shredLine.value * glow,
    beam: P.shredBeamMin.value + (P.shredBeamMax.value - P.shredBeamMin.value) * Math.min(glow, 1),
  };
}

/** El punto con el que la frontera del pulmón sin aire, a `inside` mm bajo la pared, busca sus trampas en el mapa (gemelo de GLSL). */
export function shredTrapPoint(m: Vec3, inside: number, kind: number): Vec3 {
  if (kind >= 1.5) return m;
  const R = P.shredTrapOrbitMm.value;
  const du = (R * (Math.cos(inside / R) - 1)) / Math.hypot(m[0], m[1]);
  return [m[0] - m[1] * du, m[1] + m[0] * du, m[2] + R * Math.sin(inside / R)];
}

/**
 * La incidencia con la que vuelve la réplica de orden `k` de una superficie a `cosI` del haz: bajo el líquido el pulmón se inclina
 * respecto a la sonda y cada rebote suma su ángulo (k·θ; cos kθ ≈ 1 − k²·(1 − cos θ)), así que sus réplicas se pierden de lado. La
 * pleura con el pulmón pegado, como siempre: la mide la coherencia de cada rebote (gemelo de `seriesIncidence`).
 */
export const seriesIncidence = (cosI: number, k: number, kind: number): number => (kind < 2.5 ? Math.max(1 - k * k * (1 - cosI), 0) : cosI);

/** Distancia al centro del eco de la superficie, en la escala de la línea pleural (gemelo de `surfaceDelta`). */
export const surfaceDelta = (deltaMm: number, kind: number): number => (kind < 1.5 ? deltaMm / P.shredThickness.value : deltaMm);

/** Lo que A0 deja en su h2 de la superficie del aire de una línea, ya leído (`surfaceHit`). */
export interface SurfaceHit {
  D: number;
  kind: number;
  /** Tipo 1: el brillo de la frontera y su hondura bajo la pared (mm). */
  glow: number;
  inside: number;
  /** Tipo 2: la normal de la superficie en el plano de la imagen: a lo largo de la línea y de través. */
  normal: readonly [number, number];
  /** Tipo 3: la parte de la línea pleural que ha perdido la fibrosis. */
  loss: number;
  /** Tipo 3: el aire de un neumotórax entre las pleuras (mm); 0, el pulmón toca la pared. */
  airMm: number;
}

/** Lee la h2 de una línea (cuatro números de `readPleuraHits`); null sin pleura. */
export function readSurfaceHit(h2: ArrayLike<number>, line: number): SurfaceHit | null {
  const D = h2[line * 4];
  if (!(D >= 0)) return null;
  const y = h2[line * 4 + 1] - SURFACE_EDGE_MM;
  const z = h2[line * 4 + 2];
  const w = h2[line * 4 + 3];
  const k = w - 4 * Math.floor(w / 4);
  const kind = Math.floor(k);
  return {
    D,
    kind,
    glow: kind === 1 ? y : 0,
    inside: kind === 1 ? z : 0,
    normal: kind === 2 ? [y, z] : [0, 0],
    loss: kind === 3 ? 2 * (k - 3) : 0,
    airMm: kind === 3 ? z : 0,
  };
}

/**
 * GLSL de A0: lo que la pasada B necesita de la superficie del aire, una vez por línea y no en cada muestra (el programa de B ya es
 * grande: con estas cuentas dentro, la GPU de Apple dejaba muestras al azar). Va en los huecos de h2: detrás de una lesión no hay
 * borde de cortina y dz solo tiene que ser grande.
 *  - tipo 1: dz = ${SURFACE_EDGE_MM} + brillo; .z = hondura bajo la pared;
 *  - tipo 2: dz = ${SURFACE_EDGE_MM} + n·(línea); .z = n·(lateral), con n la normal de la pared o la cúpula inclinada con el espesor del líquido;
 *  - tipo 3: el tipo lleva sumada la mitad de la pérdida de la línea pleural. Con el aire de un neumotórax delante no pasa por aquí: A0
 *    deja en .z su espesor, y la pasada B lee en él que el pulmón no toca la pared (`lungTouch`).
 */
export const LUNG_SURFACE_HIT_GLSL = /* glsl */ `
float shardLight(vec3 q) {
  float s = ${SHARD_WAVES.map((w) => `sin(dot(q, vec3(${w.map((x) => x.toFixed(6)).join(', ')})))`).join(' + ')};
  return mix(${f4(SHARD_FLOOR)}, ${f4(SHARD_PEAK)}, smoothstep(${f4(SHARD_LOW)}, ${f4(SHARD_HIGH)}, s));
}
vec4 surfaceHit(vec4 h, float kind, vec3 m, float theta) {
  if (kind < 1.5) {
    float inside = max(insideWallMm(m), 0.0);
    float u = wallArc(m);
    float z = lungMapZ(m, inside);
    return vec4(h.x, ${f4(SURFACE_EDGE_MM)} + lungFillTexel(u, z).y * shardLight(vec3(u, z, inside)), inside, h.w);
  }
  if (kind < 2.5) {
    vec3 dn;
    float d = sdDome(m, dn);
    // la cara de la pared o la de la base, la más cercana (con la bolsa subpulmonar de la decisión 102, la base queda más lejos de la cúpula)
    float fluid = pleuralFluidMm(m);
    bool wall = insideWallMm(m) - fluid <= -d - subpulmonicFluidMm(m, fluid);
    vec3 n = normalize((wall ? wallInnerNormal(m) : dn) + pleuralFluidSlope(m));
    return vec4(h.x, ${f4(SURFACE_EDGE_MM)} + dot(n, lineDir(theta)), dot(n, uLateral * cos(theta) - uAxial * sin(theta)), h.w);
  }
  if (LF_MAX_ROUGH > 0.0) h.w += 0.5 * clamp(lungFillTexel(wallArc(m), lungMapZ(m, 0.0)).z, 0.0, 1.0);
  return h;
}
`;

/** GLSL de B: lee `surfaceHit`. Sin lesiones, 1 en todo y la incidencia de siempre. */
export const LUNG_SURFACE_GLSL = /* glsl */ `
float surfaceKind(vec4 h2) { return h2.w - 4.0 * floor(h2.w / 4.0); }
// 1 si el pulmón toca la pared en la línea; 0 con el aire de un neumotórax entre las pleuras
float lungTouch(vec4 h2, float kind) { return kind > 2.5 && h2.z > 0.0 ? 0.0 : 1.0; }
float pleuralLobe(float cosI) {
  return exp(-(1.0 - cosI * cosI) / max(cosI * cosI, 1e-4) * uIface[IF_PLEURA_WALL].z);
}
// (coherencia, línea, haces) de la superficie del aire de la línea
vec3 lungSurface(vec4 h2, float kind, float cosI) {
  if (kind > 2.5) return vec3(1.0, 1.0, 1.0) - 2.0 * (kind - 3.0) * vec3(1.0, ${f4(1 - P.lostLineFloor.value)}, 0.0);
  // bajo el líquido, inclinada, no devuelve al haz su propia reflexión: el lóbulo de Kirchhoff de la cara de la pleura
  if (kind > 1.5) return vec3(pleuralLobe(cosI), 1.0, 1.0);
  float glow = h2.y - ${f4(SURFACE_EDGE_MM)};
  return vec3(0.0, ${f4(P.shredLine.value)} * glow, mix(${f4(P.shredBeamMin.value)}, ${f4(P.shredBeamMax.value)}, min(glow, 1.0)));
}
// la incidencia de un haz a b radianes de la línea: la de la pared (cosWall), la del pulmón bajo el líquido o, en jirones, facetas
// que miran a todos lados
float surfaceIncidence(vec4 h2, float kind, float cosWall, float b) {
  return kind > 2.5 ? cosWall : (kind > 1.5 ? min(abs((h2.y - ${f4(SURFACE_EDGE_MM)}) * cos(b) + h2.z * sin(b)), 1.0) : 1.0);
}
float seriesIncidence(float cosI, float k, float kind) { return kind < 2.5 ? max(1.0 - k * k * (1.0 - cosI), 0.0) : cosI; }
// la frontera en jirones, más gruesa que la línea pleural
float surfaceDelta(float d, float kind) { return kind < 1.5 ? d * ${f4(1 / P.shredThickness.value)} : d; }
// el punto del mapa donde la frontera en jirones busca sus trampas: gira con la hondura
vec3 shredTrapPoint(vec3 m, vec4 h2, float kind) {
  if (kind >= 1.5) return m;
  float a = h2.z * ${f4(1 / P.shredTrapOrbitMm.value)};
  return m + ${f4(P.shredTrapOrbitMm.value)} * vec3(vec2(-m.y, m.x) * ((cos(a) - 1.0) / length(m.xy)), sin(a));
}
`;
