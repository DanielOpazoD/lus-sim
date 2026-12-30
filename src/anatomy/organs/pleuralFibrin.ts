import { defineParameters } from '../../core/evidence';
import { clamp, dot, smoothstep, type Vec3 } from '../../core/vec3';
import { LUNG_FILL_BASE, type LungFill } from './lungFill';

/**
 * Lo que lleva dentro un derrame complejo (decisión 80): **tabiques de fibrina** y **ecos finos**. En un exudado la fibrina forma láminas
 * finas que van de una pleura a la otra y parten el líquido en celdas; las células y el detrito lo enturbian. Un trasudado no tiene
 * tabiques; ecos finos, a menudo (más de la mitad de 127, en `chen-trasudado-2008`).
 *
 * Son anatomía, no un dibujo sobre la imagen: las láminas separan celdas deformadas en el espacio del cuerpo, así que tienen
 * profundidad, se ven distintas al girar la sonda, se interrumpen donde el líquido aún no se ha organizado y se mueven con lo que las
 * rodea, quietas en la pared y con el pulmón al otro lado. Lo que devuelve cada una depende de cómo le da el haz: un trazo nítido de
 * frente, un hilo tenue de canto.
 */
export const PLEURAL_FIBRIN = defineParameters('anatomy.pleuralFibrin', {
  cellMm: {
    value: 16,
    unit: 'mm',
    range: [10, 40],
    evidence: 'estimado',
    sources: ['yang-derrame-1992'],
    note:
      'Separación media antes de curvar la red (113): celdas de uno a varios centímetros, como en los derrames septados publicados; ninguna fuente ' +
      'las mide [ESTIMACIÓN PROPIA, a la vista]',
  },
  bendMm: {
    value: 2.6,
    unit: 'mm',
    range: [1, 3],
    evidence: 'estimado',
    sources: ['yang-derrame-1992', 'soni-derrame-2015'],
    note: 'Flecha por eje de la deformación de la red. Curva los septos sin plegar el mapa ni interrumpir las uniones [ESTIMACIÓN PROPIA]',
  },
  thicknessVariation: {
    value: 0.3,
    unit: 'fracción',
    range: [0, 0.5],
    evidence: 'estimado',
    sources: ['yang-derrame-1992'],
    note: 'Variación relativa del semigrosor con la posición material. Conserva un hilo fino en los tramos más gruesos [ESTIMACIÓN PROPIA]',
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
  junctionMm: {
    value: 2,
    unit: 'mm',
    range: [1, 3],
    evidence: 'estimado',
    sources: [],
    note: 'Alcance del depósito preferente junto a las uniones en la métrica de la red de referencia [ESTIMACIÓN PROPIA]',
  },
  resistanceIncrement: {
    value: 1,
    unit: 'adimensional',
    range: [0, 2],
    evidence: 'estimado',
    sources: [],
    note: 'Incremento de resistencia relativa a la flexión con tabicación completa. Hipótesis cinemática sin medición de rigidez [ESTIMACIÓN PROPIA]',
  },
  flexionMm: {
    value: 1,
    unit: 'mm',
    range: [0, 2],
    evidence: 'estimado',
    sources: [],
    note: 'Límite de flexión adicional entre uniones en la red de referencia. Modelo cinemático sin medición de tensión [ESTIMACIÓN PROPIA]',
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
 * Decisión 113. Cada punto pertenece al más cercano entre los vértices y los centros de los cubos.
 * Su celda de Voronoi tiene seis caras cuadradas y ocho hexagonales. Para paso a, V = a³/2 y
 * S = (6 + 12√3) a²/8. Se elige a para que la cuerda media isótropa 4V/S sea cellMm.
 * Las tres primeras ondas de la decisión 80 deforman las coordenadas antes de buscar la celda.
 */
const PITCH = +((P.cellMm.value * (3 + 6 * Math.sqrt(3))) / 8).toFixed(6);
const WAVES: ReadonlyArray<readonly [Vec3, number]> = (
  [
    [[0.42, 0.31, 0.85], 1, 0.7],
    [[-0.71, 0.55, 0.44], 1.13, 2.1],
    [[0.58, 0.72, -0.38], 0.89, 4.4],
  ] as const
).map(([d, k, phase]) => {
  const q = (k * Math.PI) / P.cellMm.value;
  return [d.map((x) => +(x * q).toFixed(6)) as unknown as Vec3, phase] as const;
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

// 226–227. Cada velocidad es transversal al eje que desplaza. Se proyecta también la onda del latido.
const transverse = (k: Vec3, i: number) => k.map((v, j) => (i === j ? 0 : v)) as Vec3;
const SHEARS = SWAY.map(([k, a, b], i) => ({ r: transverse(k, i), c: transverse(SWAY[(i + 1) % 3][0], i), a, b }));

/** Mapa inverso hacia el depósito en reposo. Las columnas son los gradientes de los desplazamientos sucesivos. */
export function fluidMap(m: Vec3, descentMm: number, ejection: number, drift = 1) {
  const r = drift * P.swayPerDescent.value * descentMm;
  const c = drift * P.swayPulseMm.value * ejection;
  const material: Vec3 = [...m];
  const slopes = SHEARS.map((s, i) => {
    const x = dot(material, s.r) + s.a,
      y = dot(material, s.c) + s.b;
    material[i] -= r * Math.sin(x) + c * Math.sin(y);
    return s.r.map((v, j) => r * Math.cos(x) * v + c * Math.cos(y) * s.c[j]) as Vec3;
  });
  return { material, slopes, excitation: [r, c] as const };
}

/** Desplazamiento desde la posición de reposo hasta m en el instante solicitado. */
export function fluidSway(m: Vec3, descentMm: number, ejection: number): Vec3 {
  const { material } = fluidMap(m, descentMm, ejection);
  return m.map((v, j) => v - material[j]) as Vec3;
}

/** 228–229. Transporte de una cara en el interior del líquido, después de la deformación estática de fibrinAt. */
export function movingFibrin(flow: ReturnType<typeof fluidMap>, septation: number): FibrinHit {
  const h = fibrinAt(flow.material, septation, flow.excitation);
  const g = h.normal;
  for (let i = 2; i >= 0; i--) {
    const ni = g[i];
    for (let j = 0; j < 3; j++) g[j] -= ni * flow.slopes[i][j];
  }
  const L = Math.hypot(...g);
  return { normal: [g[0] / L, g[1] / L, g[2] / L], distance: h.distance / L, width: h.width / L, amount: h.amount };
}

export interface FibrinHit {
  /** Distancia a la lámina más próxima (mm, con signo) y su normal unitaria. */
  distance: number;
  normal: Vec3;
  /** Cuánta fibrina hay ahí (0–1). */
  amount: number;
  /** Semigrosor local en mm. */
  width: number;
}

/**
 * 235. Modo de flexión axial en coordenadas de celda. Las aristas proyectadas cumplen
 * x o y múltiplo de 1/2, o x ± y = 1/4 módulo 1/2. En ellas se anula uno de los tres factores.
 * El mapa inverso solo modifica z y su desplazamiento es independiente de z.
 */
export function sheetBend(x: number, y: number, excitation: readonly [number, number], septation = 0) {
  const k = 2 * Math.PI,
    a = Math.sin(k * x),
    b = Math.sin(k * y);
  const f = a * a + b * b - 1;
  // 236. El rombo entre uniones tiene cuatro veces el área de cada triángulo.
  // |abf| alcanza 1 en el rombo y 1/8 en el triángulo. El cuadrado fija también la pendiente en las aristas.
  const mode = a * b * f;
  const weight = f < 0 ? 16 : 1;
  const shape = weight * mode * mode;
  const slope = 2 * weight * mode * k;
  const dx = slope * Math.cos(k * x) * b * (f + 2 * a * a);
  const dy = slope * Math.cos(k * y) * a * (f + 2 * b * b);
  // La onda axial se evalúa en el plano de referencia. Así la cizalla sigue siendo independiente de z.
  const { r, c, a: ar, b: ac } = SHEARS[2];
  const pr = PITCH * (x * r[0] + y * r[1]) + ar,
    pc = PITCH * (x * c[0] + y * c[1]) + ac;
  const [resp, pulse] = excitation;
  // 238. La resistencia es uniforme por lado y solo atenúa la carga relativa a la red.
  const scale = P.bendMm.value * (1 + P.resistanceIncrement.value * clamp(septation, 0, 1));
  const load = Math.tanh((resp * Math.sin(pr) + pulse * Math.sin(pc)) / scale);
  const derivative = ((1 - load * load) * PITCH) / scale;
  const gradient = (i: number) => derivative * (resp * Math.cos(pr) * r[i] + pulse * Math.cos(pc) * c[i]);
  const amp = P.flexionMm.value / PITCH;
  return {
    shift: amp * shape * load,
    dx: amp * (dx * load + shape * gradient(0)),
    dy: amp * (dy * load + shape * gradient(1)),
  };
}

/**
 * 237. Diferencia entre las distancias cuadráticas al tercer centro y al primero,
 * dividida por dos pasos de la red. Se anula en una unión triple. El segundo
 * competidor es el mejor entre la otra familia de caras y el segundo hexágono.
 */
export function junctionGapMm(q: Vec3) {
  const [a, b, c] = q.map(Math.abs);
  const square = 1 - 2 * Math.max(a, b, c);
  const hex = 0.75 - a - b - c;
  return PITCH * 0.5 * Math.min(Math.max(square, hex), hex + 2 * Math.min(a, b, c));
}

/** La lámina de fibrina más próxima al punto material m, con una tabicación de 0 a 1 (gemelo GLSL `fibrinAt`). */
export function fibrinAt(m: Vec3, septation: number, excitation: readonly [number, number] = [0, 0]): FibrinHit {
  // 207. Cizalla z ← z + f(x,y), de determinante uno. El depósito sigue en coordenadas materiales.
  const a = P.bendMm.value;
  const [[k, phase]] = GAPS;
  const angle = k[0] * m[0] + k[1] * m[1] + phase;
  const u: Vec3 = [m[0], m[1], m[2] + P.sheetMm.value * Math.sin(angle)];
  // 222. Segunda cizalla de determinante uno. La componente z ya contiene la primera.
  const [, [l, phase2]] = GAPS;
  const bend = l[1] * u[1] + l[2] * u[2] + phase2;
  u[0] += P.sheetMm.value * Math.sin(bend);
  const x = WAVES.map(([v, b]) => dot(v, u) + b);
  const p = u.map((v, i) => (v + a * Math.sin(x[i])) / PITCH);
  const flex = sheetBend(p[0], p[1], excitation, septation);
  p[2] -= flex.shift;
  const corner = p.map((v) => v - Math.floor(v + 0.5)) as Vec3;
  const center = p.map((v) => v - Math.floor(v) - 0.5) as Vec3;
  const q = dot(corner, corner) < dot(center, center) ? corner : center;
  const [r, s, t] = q.map(Math.abs);
  const j = r >= s && r >= t ? 0 : s >= t ? 1 : 2;
  const square = 0.5 - Math.abs(q[j]);
  const hex = (0.75 - (r + s + t)) / Math.sqrt(3);
  const n: Vec3 = [0, 0, 0];
  if (square <= hex) n[j] = Math.sign(q[j]);
  else for (let i = 0; i < 3; i++) n[i] = (q[i] < 0 ? -1 : 1) / Math.sqrt(3);
  // Jᵀn lleva al cuerpo la normal de la cara. Su módulo corrige la distancia en la dirección normal.
  n[0] -= n[2] * flex.dx;
  n[1] -= n[2] * flex.dy;
  const g: Vec3 = [...n];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) g[j] += a * Math.cos(x[i]) * n[i] * WAVES[i][0][j];
  for (let j = 1; j < 3; j++) g[j] += g[0] * P.sheetMm.value * Math.cos(bend) * l[j];
  for (let j = 0; j < 2; j++) g[j] += g[2] * P.sheetMm.value * Math.cos(angle) * k[j];
  const L = Math.hypot(...g);
  let gap = 0;
  for (const [k, phase] of GAPS) gap += 0.5 * Math.sin(k[0] * m[0] + k[1] * m[1] + k[2] * m[2] + phase);
  const degree = clamp(septation, 0, 1);
  const junction = 1 - smoothstep(0, P.junctionMm.value, junctionGapMm(q));
  const loss = 1 + Math.sin(x[0] + x[1]) * Math.cos(x[2] - x[0]);
  const bias = junction - (1 - junction) * loss;
  const amount = degree > 0 ? smoothstep(-0.25, 0.25, gap + 2 * degree - 1 + degree * (1 - degree) * bias) : 0;
  return {
    distance: (-PITCH * Math.min(square, hex)) / L,
    // 202. Espesor en la dirección normal, sin amplificar las caras en distensión.
    width:
      (Math.sqrt(amount) * P.sheetMm.value * (1 + P.thicknessVariation.value * 0.5 * (Math.sin(x[0] + x[2]) + Math.sin(x[1] - x[0])))) /
      Math.max(1, L),
    normal: [g[0] / L, g[1] / L, g[2] / L],
    amount,
  };
}

/** (tabicación, ecos) del líquido de un lado. */
export function fluidContent(f: LungFill, side: -1 | 1): [septation: number, debris: number] {
  const o = (FIBRIN_HEADER + (side < 0 ? 0 : 1)) * 4;
  return [f.data[o], f.data[o + 1]];
}

const axial = SHEARS[2];
const dotK = (k: Vec3): string => `dot(m, vec3(${k.map((x) => x.toFixed(6)).join(', ')}))`;

/**
 * Gemelo GLSL (B1, junto al broncograma): el campo del líquido en el punto material m con el haz en `dir`. `field` es el del líquido limpio.
 * La lámina que no llega a cubrir el grosor de corte (`se`, a lo largo de `beamElev`) se reparte en él: de canto se ensancha y se apaga.
 */
export const PLEURAL_FIBRIN_GLSL = /* glsl */ `
// la lámina de fibrina más próxima: (normal, distancia con signo)
vec4 fibrinAt(vec3 m, float degree, out float width, out float bias) {
  const mat3 K = mat3(${WAVES.map(([k]) => `vec3(${k.map((v) => v.toFixed(6)).join(', ')})`).join(', ')});
  const vec2 shear = vec2(${GAPS[0][0].slice(0, 2).map(f4).join(', ')});
  float angle = dot(m.xy, shear) + ${f4(GAPS[0][1])};
  m.z += ${f4(P.sheetMm.value)} * sin(angle);
  const vec2 shear2=vec2(${GAPS[1][0].slice(1).map(f4).join(', ')});
  float bend=dot(m.yz,shear2)+${f4(GAPS[1][1])};
  m.x+=${f4(P.sheetMm.value)}*sin(bend);
  vec3 x = m * K + vec3(${WAVES.map(([, phase]) => f4(phase)).join(', ')});
  width = ${f4(P.sheetMm.value)} * (1.0 + ${f4(P.thicknessVariation.value)} * 0.5*(sin(x.x + x.z)+sin(x.y-x.x)));
  vec3 p = (m + ${f4(P.bendMm.value)} * sin(x)) / ${PITCH};
  // 235. Misma flexión que sheetBend, incluida su derivada en los dos ejes.
  const float turn = 6.28318530718;
  vec2 phase = turn * p.xy;
  vec2 sn = sin(phase);
  float shape = dot(sn,sn)-1.0;
  // 236. Modo normalizado por área y carga local de la cizalla axial.
  float mode = sn.x*sn.y*shape;
  float weight = shape < 0.0 ? 16.0 : 1.0;
  vec2 ds = 2.0*weight*mode*turn*cos(phase)*sn.yx*(shape+2.0*sn*sn);
  float areaMode = weight*mode*mode;
  const mat2 waves = mat2(vec2(${axial.r.slice(0, 2).join(',')}),vec2(${axial.c.slice(0, 2).join(',')}));
  vec2 angles = (${PITCH} * p.xy) * waves + vec2(${f4(axial.a)},${f4(axial.b)});
  vec2 drive = vec2(${f4(P.swayPerDescent.value)}*uResp.x,${f4(P.swayPulseMm.value)}*uLungPulse.x);
  float scale = ${f4(P.bendMm.value)}*(1.0+${f4(P.resistanceIncrement.value)}*clamp(degree,0.0,1.0));
  float load = tanh(dot(drive,sin(angles))/scale);
  vec2 dl = (1.0-load*load)*(${PITCH}/scale)*(waves*(drive*cos(angles)));
  const float amp = ${f4(P.flexionMm.value)}/${PITCH};
  p.z -= amp*areaMode*load;
  vec2 slope = amp*(ds*load+areaMode*dl);
  vec3 corner = fract(p + 0.5) - 0.5, center = fract(p) - 0.5;
  vec3 q = dot(corner, corner) < dot(center, center) ? corner : center;
  vec3 b = abs(q);
  float sqGap = 1.0-2.0*max(b.x,max(b.y,b.z));
  float hexGap = 0.75-b.x-b.y-b.z;
  float third = min(max(sqGap,hexGap),hexGap+2.0*min(b.x,min(b.y,b.z)));
  float junction = 1.0-smoothstep(0.0,${f4(P.junctionMm.value)},0.5*${PITCH}*third);
  float loss = 1.0+sin(x.x+x.y)*cos(x.z-x.x);
  bias = junction-(1.0-junction)*loss;
  int j = b.x >= b.y && b.x >= b.z ? 0 : (b.y >= b.z ? 1 : 2);
  float square = 0.5 - b[j], hex = (0.75 - (b.x + b.y + b.z)) / sqrt(3.0);
  vec3 n = vec3(0.0);
  if (square <= hex) n[j] = sign(q[j]);
  else n = mix(vec3(-1.0), vec3(1.0), step(vec3(0.0), q)) / sqrt(3.0);
  n.xy -= n.z*slope;
  vec3 g = n + K * (${f4(P.bendMm.value)} * cos(x) * n);
  g.yz += g.x * ${f4(P.sheetMm.value)} * cos(bend) * shear2;
  g.xy += g.z * ${f4(P.sheetMm.value)} * cos(angle) * shear;
  width /= max(1.0, length(g));
  return vec4(g, -${PITCH} * min(square, hex)) / length(g);
}
float fibrinAmount(vec3 m, float degree, float bias) {
  float septation = clamp(degree,0.0,1.0);
  float gap = 0.5 * (${GAPS.map(([k, phase]) => `sin(${dotK(k)} + ${f4(phase)})`).join(' + ')});
  return septation > 0.0 ? smoothstep(-0.25, 0.25, gap + 2.0 * septation - 1.0 + septation*(1.0-septation)*bias) : 0.0;
}
// 226–229. Cizallas de determinante unidad y gradientes de cada paso.
vec3 fluidMaterial(vec3 m,float drift,out mat3 slopes) {
  vec2 amplitude=drift*vec2(${f4(P.swayPerDescent.value)}*uResp.x,${f4(P.swayPulseMm.value)}*uLungPulse.x);
  ${SHEARS.map(
    ({ r, c, a, b }, i) => `{
    vec2 phase=vec2(${dotK(r)},${dotK(c)})+vec2(${f4(a)},${f4(b)});
    m[${i}]-=dot(amplitude,sin(phase));
    vec2 grad=amplitude*cos(phase);
    slopes[${i}]=grad.x*vec3(${r.join(',')})+grad.y*vec3(${c.join(',')});
  }`,
  ).join('\n')}
  return m;
}
vec4 transportedSheet(vec4 s,mat3 slopes,inout float width){
  vec3 g=s.xyz;
  g-=g.z*slopes[2];
  g-=g.y*slopes[1];
  g-=g.x*slopes[0];
  float L=length(g);
  width/=L;
  return vec4(g,s.w)/L;
}
vec2 pleuralFluidField(vec2 field, vec3 m, vec3 dir, float se, vec3 beamElev) {
  vec4 c = sceneTexel(${LUNG_FILL_BASE + FIBRIN_HEADER} + (m.x < 0.0 ? 0 : 1));
  if (c.x + c.y <= 0.0) return field;
  float liver = tissueBack(T_LIVER);
  mat3 slopes;
  // el detrito, en nubes: flota suelto y se mueve más que las láminas
  vec3 md = fluidMaterial(m, ${f4(P.debrisDrift.value)}, slopes);
  float cloud = valueNoise(md * ${f4(1 / P.cloudMm.value)}, uSeed + 58.0);
  field += scattererField(md, uLattice, uSeed + 57.0) * (liver * c.y * ${f4(P.debrisEcho.value)} * (0.6 + 0.4 * smoothstep(0.25, 0.75, cloud)));
  // las láminas
  m = fluidMaterial(m, 1.0, slopes);
  if (c.x <= 0.0) return field;
  float width, bias;
  vec4 s = fibrinAt(m, c.x, width, bias);
  float amount = fibrinAmount(m, c.x, bias);
  if (amount <= 0.0) return field;
  vec2 grain = scattererField(m, uLattice, uSeed + (57.0 + TISSUE_SALT_STEP));

  width *= sqrt(amount);
  s = transportedSheet(s, slopes, width);
  float across = se * dot(s.xyz, beamElev);
  float w2 = width * width + across * across;
  float facing = dot(s.xyz, dir);
  float lobe = facing * facing;
  float a = liver * amount * ${f4(P.sheetEcho.value)} * sqrt(width * width / w2) * exp(-0.5 * s.w * s.w / w2);
  return field + a * (vec2(lobe * lobe, 0.0) + grain * mix(${f4(P.grazingEcho.value)}, 1.0, lobe));
}
`;
