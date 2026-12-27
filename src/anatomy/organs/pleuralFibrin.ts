import { defineParameters } from '../../core/evidence';
import { clamp, smoothstep, type Vec3 } from '../../core/vec3';
import { LUNG_FILL_BASE, type LungFill } from './lungFill';

/**
 * Lo que lleva dentro un derrame complejo (decisión 80): **tabiques de fibrina** y **ecos finos**. En un exudado la fibrina forma láminas
 * finas que van de una pleura a la otra y parten el líquido en celdas; las células y el detrito lo enturbian. Un trasudado no tiene
 * tabiques; ecos finos, a menudo (más de la mitad de 127, en `chen-trasudado-2008`).
 *
 * Son anatomía, no un dibujo sobre la imagen: las láminas son el cero de una suma de ondas en el espacio del cuerpo, así que tienen
 * profundidad, se ven distintas al girar la sonda, se interrumpen donde el líquido aún no se ha organizado y se mueven con lo que las
 * rodea, quietas en la pared y con el pulmón al otro lado. Lo que devuelve cada una depende de cómo le da el haz: un trazo nítido de
 * frente, un hilo tenue de canto.
 */
export const PLEURAL_FIBRIN = defineParameters('anatomy.pleuralFibrin', {
  cellMm: {
    value: 21,
    unit: 'mm',
    range: [10, 40],
    evidence: 'estimado',
    sources: ['yang-derrame-1992'],
    note:
      'Separación media entre dos tabiques: celdas de uno a varios centímetros, como en los derrames septados publicados; ninguna fuente ' +
      'las mide [ESTIMACIÓN PROPIA, a la vista]',
  },
  sheetMm: {
    value: 0.45,
    unit: 'mm',
    range: [0.2, 1],
    evidence: 'estimado',
    sources: ['yang-derrame-1992'],
    note: 'Semigrosor de una lámina de fibrina: en la imagen, un hilo de uno a dos milímetros con la resolución de la sonda [ESTIMACIÓN PROPIA]',
  },
  sheetEcho: {
    value: 3.2,
    unit: 'amplitud relativa al moteado del hígado',
    range: [1.5, 6],
    evidence: 'estimado',
    sources: ['yang-derrame-1992'],
    note: 'Eco de una lámina de frente al haz: se ve clara sobre el líquido negro y por debajo de la línea pleural [ESTIMACIÓN PROPIA, a la vista]',
  },
  grazingEcho: {
    value: 0.3,
    unit: '1',
    range: [0.1, 0.5],
    evidence: 'estimado',
    sources: ['yang-derrame-1992'],
    note: 'Parte de ese eco que queda con la lámina de canto: la fibrina es áspera y dispersa en todas direcciones [ESTIMACIÓN PROPIA]',
  },
  debrisEcho: {
    value: 0.08,
    unit: 'amplitud relativa al moteado del hígado',
    range: [0.05, 0.2],
    evidence: 'estimado',
    sources: ['yang-derrame-1992'],
    note:
      'Moteado del líquido turbio donde es más denso: 22 dB por debajo del hígado, ecos finos que se distinguen del negro sin parecer tejido ' +
      '[ESTIMACIÓN PROPIA]',
  },
  swayPerDescent: {
    value: 0.22,
    unit: 'mm por mm de descenso del diafragma',
    range: [0.1, 0.4],
    evidence: 'estimado',
    sources: ['yang-derrame-1992'],
    note:
      'Cuánto se desplaza un tabique por cada milímetro que baja el diafragma: unos 3,5 mm en una respiración tranquila. Los tabiques de ' +
      'fibrina ondean con la respiración; ninguna fuente mide cuánto [ESTIMACIÓN PROPIA, a la vista]',
  },
  swayPulseMm: {
    value: 0.9,
    unit: 'mm',
    range: [0.3, 1.5],
    evidence: 'estimado',
    sources: [],
    note: 'Desplazamiento de un tabique en la telesístole: el latido se transmite al líquido [ESTIMACIÓN PROPIA]',
  },
  swayCellMm: {
    value: 38,
    unit: 'mm',
    range: [25, 60],
    evidence: 'estimado',
    sources: [],
    note: 'Distancia a la que el movimiento del líquido cambia de sentido: las láminas se doblan, no se trasladan enteras [ESTIMACIÓN PROPIA]',
  },
  debrisDrift: {
    value: 2.5,
    unit: 'veces el de los tabiques',
    range: [1.5, 4],
    evidence: 'estimado',
    sources: [],
    note:
      'Cuánto más que los tabiques se mueven los ecos finos, que flotan sueltos: giran con la respiración y el latido (signo del plancton) ' +
      '[ESTIMACIÓN PROPIA]',
  },
  cloudMm: {
    value: 17,
    unit: 'mm',
    range: [8, 30],
    evidence: 'estimado',
    sources: [],
    note: 'Tamaño de las nubes de esos ecos: el detrito no está repartido por igual [ESTIMACIÓN PROPIA]',
  },
});

const P = PLEURAL_FIBRIN.params;
const f4 = (x: number): string => x.toFixed(4);

/** Texel de la cabecera de `lungFill.ts` con (tabicación, ecos) del líquido de cada lado: derecha, izquierda. */
export const FIBRIN_HEADER = 4;

/**
 * Las ondas cuyo cero dibuja las láminas (rad/mm). Tres direcciones sin eje común y periodos algo distintos: la red no se repite en lo que
 * cabe en un tórax. La cuarta, más corta y débil, ondula las láminas.
 */
const WAVES: ReadonlyArray<readonly [Vec3, number, number]> = (
  [
    [[0.42, 0.31, 0.85], 1, 0.7],
    [[-0.71, 0.55, 0.44], 1.13, 2.1],
    [[0.58, 0.72, -0.38], 0.89, 4.4],
    [[0.9, -0.2, 0.75], 2.7, 1.3],
  ] as const
).map(([d, k, phase]) => {
  const q = (k * Math.PI) / P.cellMm.value;
  return [d.map((x) => +(x * q).toFixed(6)) as unknown as Vec3, phase, k > 2 ? 0.22 : 1] as const;
});
/** Dónde falta la fibrina: ondas largas, y cuánto líquido queda sin organizar con cada tabicación. */
const GAPS: ReadonlyArray<readonly [Vec3, number]> = [
  [[0.061, 0.083, 0.047], 0.4],
  [[-0.089, 0.052, 0.071], 2.9],
];

/**
 * Las ondas del vaivén del líquido (rad/mm, fase): tres para la respiración y, con otras fases, tres para el latido. Direcciones sin eje
 * común: cada punto se mueve en un sentido distinto y las láminas se doblan.
 */
const SWAY: ReadonlyArray<readonly [Vec3, number, number]> = (
  [
    [[0.61, -0.35, 0.71], 0.6, 1.1],
    [[-0.44, 0.78, 0.45], 2.3, 3.7],
    [[0.52, 0.59, -0.62], 4.1, 5.2],
  ] as const
).map(([d, a, b]) => [d.map((x) => +((x * 2 * Math.PI) / P.swayCellMm.value).toFixed(6)) as unknown as Vec3, a, b] as const);

/**
 * Decisión 97: lo que se ha desplazado el contenido del líquido en el punto material m (mm), con el diafragma `descentMm` por debajo de su
 * sitio en espiración y la fracción `ejection` del volumen latido ya expulsada. En espiración y en telediástole, nada. Gemelo GLSL `fluidSway`.
 */
export function fluidSway(m: Vec3, descentMm: number, ejection: number): Vec3 {
  const r = P.swayPerDescent.value * descentMm;
  const c = P.swayPulseMm.value * ejection;
  const x = SWAY.map(([k]) => k[0] * m[0] + k[1] * m[1] + k[2] * m[2]);
  return [0, 1, 2].map((i) => r * Math.sin(x[i] + SWAY[i][1]) + c * Math.sin(x[(i + 1) % 3] + SWAY[i][2])) as Vec3;
}

export interface FibrinHit {
  /** Distancia a la lámina más próxima (mm, con signo) y su normal unitaria. */
  distance: number;
  normal: Vec3;
  /** Cuánta fibrina hay ahí (0–1). */
  amount: number;
}

/** La lámina de fibrina más próxima al punto material m, con una tabicación de 0 a 1 (gemelo GLSL `fibrinAt`). */
export function fibrinAt(m: Vec3, septation: number): FibrinHit {
  let f = 0;
  const g: Vec3 = [0, 0, 0];
  for (const [k, phase, a] of WAVES) {
    const x = k[0] * m[0] + k[1] * m[1] + k[2] * m[2] + phase;
    f += a * Math.sin(x);
    for (let i = 0; i < 3; i++) g[i] += a * k[i] * Math.cos(x);
  }
  const L = Math.max(Math.hypot(...g), 1e-3);
  let gap = 0;
  for (const [k, phase] of GAPS) gap += 0.5 * Math.sin(k[0] * m[0] + k[1] * m[1] + k[2] * m[2] + phase);
  return {
    distance: f / L,
    normal: [g[0] / L, g[1] / L, g[2] / L],
    amount: septation > 0 ? smoothstep(-0.25, 0.25, gap + 2 * clamp(septation, 0, 1) - 1) : 0,
  };
}

/** (tabicación, ecos) del líquido de un lado. */
export function fluidContent(f: LungFill, side: -1 | 1): [septation: number, debris: number] {
  const o = (FIBRIN_HEADER + (side < 0 ? 0 : 1)) * 4;
  return [f.data[o], f.data[o + 1]];
}

const dotK = (k: Vec3): string => `dot(m, vec3(${k.map((x) => x.toFixed(6)).join(', ')}))`;

/**
 * Gemelo GLSL (B1, junto al broncograma): el campo del líquido en el punto material m con el haz en `dir`. `field` es el del líquido limpio.
 * La lámina que no llega a cubrir el grosor de corte (`se`, a lo largo de `uElev`) se reparte en él: de canto se ensancha y se apaga.
 */
export const PLEURAL_FIBRIN_GLSL = /* glsl */ `
// la lámina de fibrina más próxima: (normal, distancia con signo)
vec4 fibrinAt(vec3 m) {
  float f = 0.0;
  vec3 g = vec3(0.0);
  float x;
${WAVES.map(
  ([k, phase, a]) => `  x = ${dotK(k)} + ${f4(phase)};
  f += ${f4(a)} * sin(x);
  g += ${f4(a)} * cos(x) * vec3(${k.map((v) => v.toFixed(6)).join(', ')});`,
).join('\n')}
  float L = max(length(g), 1e-3);
  return vec4(g / L, f / L);
}
float fibrinAmount(vec3 m, float septation) {
  float gap = 0.5 * (${GAPS.map(([k, phase]) => `sin(${dotK(k)} + ${f4(phase)})`).join(' + ')});
  return septation > 0.0 ? smoothstep(-0.25, 0.25, gap + 2.0 * septation - 1.0) : 0.0;
}
// decisión 97: el vaivén del contenido con la respiración (uResp.x) y el latido (uLungPulse.x)
vec3 fluidSway(vec3 m) {
  vec3 x = vec3(${SWAY.map(([k]) => dotK(k)).join(', ')});
  return ${f4(P.swayPerDescent.value)} * uResp.x * sin(x + vec3(${SWAY.map((w) => f4(w[1])).join(', ')})) + ${f4(P.swayPulseMm.value)} * uLungPulse.x * sin(x.yzx + vec3(${SWAY.map((w) => f4(w[2])).join(', ')}));
}
vec2 pleuralFluidField(vec2 field, vec3 m, vec3 dir, float se) {
  vec4 c = sceneTexel(${LUNG_FILL_BASE + FIBRIN_HEADER} + (m.x < 0.0 ? 0 : 1));
  if (c.x + c.y <= 0.0) return field;
  float liver = tissueBack(T_LIVER);
  vec3 sway = fluidSway(m);
  // el detrito, en nubes: flota suelto y se mueve más que las láminas
  vec3 md = m - ${f4(P.debrisDrift.value)} * sway;
  float cloud = valueNoise(md * ${f4(1 / P.cloudMm.value)}, uSeed + 58.0);
  field += scattererField(md, uLattice, uSeed + 57.0) * (liver * c.y * ${f4(P.debrisEcho.value)} * (0.6 + 0.4 * smoothstep(0.25, 0.75, cloud)));
  // las láminas
  m -= sway;
  vec2 grain = scattererField(m, uLattice, uSeed + 57.0);
  float amount = fibrinAmount(m, c.x);
  if (amount <= 0.0) return field;
  vec4 s = fibrinAt(m);
  float across = se * dot(s.xyz, uElev);
  float w2 = ${f4(P.sheetMm.value ** 2)} + across * across;
  float facing = dot(s.xyz, dir);
  float lobe = facing * facing;
  float a = liver * amount * ${f4(P.sheetEcho.value)} * sqrt(${f4(P.sheetMm.value ** 2)} / w2) * exp(-0.5 * s.w * s.w / w2);
  return field + a * (vec2(lobe * lobe, 0.0) + grain * mix(${f4(P.grazingEcho.value)}, 1.0, lobe));
}
`;
