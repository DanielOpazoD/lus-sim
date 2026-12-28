import { defineParameters } from '../../core/evidence';
import { clamp, cross, dist, dot, scale, smoothstep, sub, type Vec3 } from '../../core/vec3';
import { acinarProbability, composeAeration, lobeWeight, LUNG_LESIONS } from '../../physiology/lesionAeration';
import { SUBPLEURAL_GRID, SUBPLEURAL_NODES, subpleuralNode } from '../../physiology/lungAeration';
import { hasLesions, type Consolidation, type FibrosisRegion, type LungLesions } from '../../physiology/lungLesions';
import { FIBRIN_HEADER } from './pleuralFibrin';
import { bodyUp } from '../../physiology/posture';
import { BRONCHI_PER_CELL, BRONCHOGRAM, BRONCHUS_REACH_MM } from './bronchogram';
import {
  ADHESION_HEADER,
  BRONCHI_BASE,
  BRONCHI_CELLS_BASE,
  BRONCHI_GRID,
  BRONCHI_TEXELS,
  GLIDE_TABLE,
  INFLAMMATION_TABLE,
  LUNG_FILL,
  LUNG_FILL_GRID,
  LUNG_FILL_MAX_SLOPE,
  LUNG_FILL_TABLE,
  POCKET_HEADER,
  POCKET_RAMP_MM,
  emptyLungFill,
  lungFillAt,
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
 *  - **El árbol bronquial**: crece del hilio a la consolidación repartiéndose su volumen (`growBronchi`), y el aire se decide por rama.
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
  acinarRadiusMm: {
    value: 0.8,
    unit: 'mm',
    range: [0.5, 1.2],
    evidence: 'estimado',
    sources: ['haefelibleuer-acino-1988', 'demi-guias-2023'],
    note:
      'Radio equivalente de una pequeña agrupación de espacios con gas dentro de un acino (unos 7 mm de diámetro). ' +
      'Se estima para dar un eco puntiforme con la convexa de 3,5 MHz. No se resuelven alvéolos individuales.',
  },
  shardDepthMm: {
    value: 2.3,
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
  bronchusSpacingMm: {
    value: 8,
    unit: 'mm',
    range: [8, 20],
    evidence: 'estimado',
    sources: ['montesantos-arbolbronquial-2016', 'muellermang-lobulillo-2017'],
    note:
      'Un territorio con su última rama visible por cubo de este lado: un lobulillo o dos (1–2,5 cm), y el orden de las vías de ≥ 1 mm ' +
      'de un pulmón (unas 500 en 2 L: una por cada 4 mL). Queda en el borde bajo, más denso que eso: a la vista, para que una ventana de 3 cm ' +
      'enseñe unos tres trazos (decisión 86) [ESTIMACIÓN PROPIA]',
  },
  terminalRadiusMm: {
    value: 0.6,
    unit: 'mm',
    range: [0.3, 1],
    evidence: 'derivado',
    sources: ['montesantos-arbolbronquial-2016', 'haefelibleuer-acino-1988'],
    note:
      'Radio de la luz de esa última rama: 1,1–1,4 mm de diámetro a 2 cm de la pleura a lo largo de la vía (`docs/knowledge/anatomy.md`). ' +
      'Las que ventilan n territorios, ∛n veces más: 0,79 por división, la homotecia medida (0,789)',
  },
  branchAngleDeg: {
    value: 33,
    unit: '°',
    range: [20, 50],
    evidence: 'documentado',
    sources: ['montesantos-arbolbronquial-2016'],
    note:
      'Ángulo de una rama con la suya de antes (media de los modelos del árbol bronquial a partir de la TC). Lo fija el reparto del volumen; ' +
      'este valor lo acota: 1,5 veces en las últimas y el doble en las demás',
  },
  sparedPatchMm: {
    value: 13,
    unit: 'mm',
    range: [10, 25],
    evidence: 'estimado',
    sources: ['muellermang-lobulillo-2017', 'manolescu-fibrosis-2018'],
    note:
      'Tamaño de las zonas respetadas de la fibrosis: un lobulillo o dos (10–25 mm cada uno), así que una ventana intercostal (≈ 2 cm) ' +
      'enseña a la vez pleura enferma y sana. Con 42 mm quedaban ventanas enteras normales dentro de la zona [ESTIMACIÓN PROPIA]',
  },
  scarGasShift: {
    value: 0.45,
    unit: 'fracción',
    range: [0, 0.8],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018', 'srivastava-epi-2020'],
    note:
      'Cuánto se aleja el gas del de alrededor donde la pleura está perdida (1: el doble que en la media de la región): las líneas B de ' +
      'la fibrosis nacen de la pleura irregular. Con las zonas respetadas (un cuarto) y las perdidas (casi la mitad), la media de la ' +
      'región sigue siendo su `gas` [ESTIMACIÓN PROPIA]',
  },
  glideLoss: {
    value: 0.4,
    unit: 'fracción',
    range: [0, 0.5],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018', 'srivastava-epi-2020', 'copetti-sdra-2008'],
    note:
      'Pérdida máxima de excursión pleural por rigidez regional, proporcional a la gravedad de la lesión intersticial. ' +
      'Las fuentes describen el deslizamiento reducido, sin cuantificar esta fracción. El pulmón sigue móvil salvo adherencia.',
  },
  glideTransitionMm: {
    value: 80,
    unit: 'mm',
    range: [70, 110],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018', 'copetti-sdra-2008'],
    note:
      'Distancia de transición hacia el interior de una región rígida. Dos pasos de la rejilla de aireación para repartir ' +
      'la deformación entre regiones vecinas y evitar que se invierta el mapa pleural. Estimación mecánica sin medida clínica.',
  },
  fibrosisSegmentMm: {
    value: 8,
    unit: 'mm',
    range: [5, 20],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018', 'srivastava-epi-2020'],
    note:
      'Longitud típica de los tramos conservados y perdidos de la línea pleural fibrótica (irregular, fragmentada): sin cifra ' +
      'publicada del periodo [ESTIMACIÓN PROPIA]',
  },
  scarReliefMm: {
    value: 1.6,
    unit: 'mm',
    range: [1, 2.5],
    evidence: 'estimado',
    sources: ['buda-frecuencia-2021', 'manolescu-fibrosis-2018'],
    note:
      'Espesor mayor del intersticio subpleural engrosado en los tramos conservados de una región fibrótica: en la fibrosis establecida toda ' +
      'la línea pleural está engrosada y es irregular (Buda 2021: más de 3 mm con sonda lineal, contando la línea) [ESTIMACIÓN PROPIA, a la vista]',
  },
  scarReliefShine: {
    value: 2.2,
    unit: 'veces el de un tramo roto',
    range: [1, 4],
    evidence: 'estimado',
    sources: ['buda-frecuencia-2021'],
    note:
      'Brillo de la frontera del gas en esos tramos, con la gravedad entera (con menos, en proporción): la línea engrosada queda tan ' +
      'brillante como la de un pulmón sano, no más [ESTIMACIÓN PROPIA, a la vista]',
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
    value: 3,
    unit: 'mm/mm',
    range: [1, 4],
    evidence: 'estimado',
    sources: ['balik-derrame-2006'],
    note: 'Pulmón sin aire por mm de líquido por encima de ese umbral: la lengua crece de la base hacia arriba [ESTIMACIÓN PROPIA]',
  },
  compressionLateMm: {
    value: 7,
    unit: 'mm',
    range: [0, 12],
    evidence: 'estimado',
    sources: ['balik-derrame-2006'],
    note:
      'Decisión 101: cuánto más líquido hace falta (sobre `compressionFromMm`) para que el pulmón pierda el aire bajo un derrame que ' +
      'apenas empieza a comprimir; con el volumen, ese margen se va y la lengua nace con menos líquido encima [ESTIMACIÓN PROPIA]',
  },
  compressionMaxMm: {
    value: 50,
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
  // el brillo: casi la mitad de las celdas devuelve un foco intenso, una de cada tres algo, el resto poco; y se corta entre acinos
  const s = u24(pcgHash(big.h));
  const base = s < 0.45 ? 1.2 + 1.1 * s : s < 0.8 ? 0.7 : 0.15;
  const cut = 0.35 + 0.65 * smoothstep(0.15, 1.1, small.edge) * (u24(pcgHash(small.h)) < 0.72 ? 1 : 0.25);
  return [h, base * cut];
}

function regionalWeight(f: FibrosisRegion, u: number, z: number): number {
  const e = Math.hypot((u - f.u) / f.radiusUMm, (z - f.z) / f.radiusZMm);
  return 1 - smoothstep(0.85, 1.05, e + 0.08 * valueNoise(u, z, 20, 202));
}

/** Una sola fracción respetada por punto material, también donde se solapan las regiones. La usan el gas, la pleura y los focos (112). */
function sparedAt(regions: readonly FibrosisRegion[], u: number, z: number): number {
  let weight = 0;
  let cluster = 0;
  let other = 0;
  for (const f of regions) {
    if (u < 0 !== f.u < 0) continue;
    const w = regionalWeight(f, u, z);
    if (!f.clusters) other = Math.max(other, w);
    else if (w > weight) {
      weight = w;
      const { spacingMm, seed, sparedFraction } = f.clusters;
      // Cada grupo conserva su gas hasta el borde. La interpolación de la tabla fina resuelve la transición
      // sin reintroducir lesión entre dos grupos respetados contiguos.
      cluster = u24(lobuleAt(u, z, spacingMm, seed).h) < sparedFraction ? 1 : 0;
    }
  }
  // Al entrar en otra región sin agrupaciones (la declive en el SDRA) prevalece su propia afectación.
  weight *= 1 - other;
  if (weight === 1) return cluster;
  const area = lobuleAt(u, z, B.sparedPatchMm.value, 201);
  const small = u24(area.h) < LUNG_LESIONS.params.sparedFraction.value ? smoothstep(0, 3, area.edge) : 0;
  return small + weight * (cluster - small);
}

/** Espesor, brillo de la frontera, pérdida de la línea pleural, reparto del gas e inflamación aguda en (u, z). */
function fibrosisAt(f: FibrosisRegion, u: number, z: number, spared: number): [number, number, number, number, number] {
  const w = regionalWeight(f, u, z) * (1 - spared);
  if (w <= 0.02) return [0, 0, 0, spared, 0];
  const L = B.fibrosisSegmentMm.value;
  const n = 0.65 * valueNoise(u, z, L, 203) + 0.35 * valueNoise(u, z, 0.45 * L, 204);
  // el contorno irregular (0–3 mm) y, en una de cada tres celdas, una consolidación subpleural pequeña y separada de las demás
  // (cuánto se pierde de la línea, por la gravedad: con 1, la mitad de cada región; con 0,5, una cuarta parte)
  const at = 0.36 - 0.4 * f.severity;
  // el borde es dentado: a la escala del acino, cada tramo se hunde más o menos
  const teeth = 1 + 0.6 * valueNoise(u, z, 4, 207);
  let h = Math.min(7 * w * f.severity * Math.max(0, n - at) * teeth, B.fibrosisDepthMm.value);
  const nod = lobuleAt(u, z, 15, 205);
  if (u24(nod.h) < 0.34 * f.severity) {
    const depth = f.clusters?.focusDepthMm ?? B.fibrosisDepthMm.value;
    // Conserva la proporción entre el radio y el espesor del foco.
    const r = (2.5 + 3 * u24(pcgHash(nod.h))) * (depth / B.fibrosisDepthMm.value);
    const x = (Math.hypot(u - nod.cu, z - nod.cz) / r) * (1 + 0.55 * valueNoise(u, z, 3.5, 206));
    if (x < 1) h = Math.max(h, w * depth * (0.6 + 0.4 * u24(pcgHash((nod.h ^ 77) >>> 0))) * (1 - x * x) ** 0.7);
  }
  // decisión 98: entre los tramos rotos la línea tampoco es la de un pulmón sano: el intersticio subpleural engrosado separa el gas de la
  // pared entre medio milímetro y milímetro y medio, de un sitio a otro. La línea se ve gruesa y con relieve. Es cosa de la cicatriz
  // establecida. La inflamación aguda tampoco crea cicatriz al aumentar la gravedad en las bases (decisión 105)
  const scar = f.acute ? 0 : Math.max(0, 2 * Math.min(f.severity, 1) - 1);
  const relief = w * scar * B.scarReliefMm.value * (0.675 + 0.325 * valueNoise(u, z, 6, 209));
  const thin = relief > h;
  h = Math.max(h, relief);
  if (h < 0.5) h = 0;
  const loss = w * smoothstep(at - 0.1, at + 0.1, n);
  // el gas de la región, repartido: el de alrededor en lo respetado y menos donde el tabique retrae la pleura; la media no cambia
  // bajo el tramo hundido, el gas empieza de golpe: un fragmento grueso y brillante, más o menos según el sitio
  const shine = (thin ? 1 + (B.scarReliefShine.value - 1) * scar : 1) * (1.15 + 0.75 * valueNoise(u, z, 5, 208));
  return [h, shine, loss, spared - B.scarGasShift.value * loss, f.acute ? w * f.severity : 0];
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
  const over = part * (fluidMm - F.compressionFromMm.value - (1 - part) * B.compressionLateMm.value);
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

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Una rama: extremos (A, el periférico; B, el del hilio), radio de la luz y hasta dónde llega el aire desde A (mm; negativo, entera). */
interface Bronchus {
  a: Vec3;
  b: Vec3;
  r: number;
  cut: number;
}

/** Gira `dir` hacia `from` hasta que no se aparte de él más de `maxDeg`. */
function withinAngle(dir: Vec3, from: Vec3, maxDeg: number): Vec3 {
  const c = clamp(dot(dir, from), -1, 1);
  const max = (maxDeg * Math.PI) / 180;
  if (c >= Math.cos(max)) return dir;
  const side = unit(sub(dir, scale(from, c)));
  return add(scale(from, Math.cos(max)), side, Math.sin(max));
}

/**
 * El árbol bronquial de una consolidación, por división del volumen, como los modelos deterministas (Montesantos 2016): del hilio sale
 * una rama hacia el centro de los territorios que ha de ventilar, avanza parte del camino y los reparte en dos con el plano que la
 * contiene; cada hija hace lo mismo hasta quedarse con uno. Salen ramas que se bifurcan, se afinan hacia la periferia y convergen al hilio, sin dibujarlas. Los
 * territorios, uno por cada `bronchusSpacingMm`³ de la consolidación, fuera de la franja sin bronquios visibles bajo la pleura.
 *
 * El aire se decide una vez por rama, del hilio a la periferia: una rama solo lo tiene si lo tiene su madre, y las finas se llenan antes de
 * exudado; en las últimas llega hasta un frente.
 */
export function growBronchi(
  c: Consolidation,
  g: LungFillGeometry,
  thickness: (u: number, z: number) => number,
  airFraction: number,
): Bronchus[] {
  const S = B.bronchusSpacingMm.value;
  const free = B.bronchiFreeMm.value;
  let h = hashOf(Math.round(c.u), Math.round(c.z), 301);
  const rnd = (): number => {
    h = pcgHash(h);
    return u24(h);
  };
  const lands: Vec3[] = [];
  for (let i = Math.floor((c.u - c.radiusUMm) / S); i <= Math.ceil((c.u + c.radiusUMm) / S); i++)
    for (let j = Math.floor((c.z - c.radiusZMm) / S); j <= Math.ceil((c.z + c.radiusZMm) / S); j++)
      for (let k = 0; k < 3; k++) {
        const u = (i + 0.5 + 0.7 * (rnd() - 0.5)) * S;
        const z = (j + 0.5 + 0.7 * (rnd() - 0.5)) * S;
        const d = free + (2 * k + 0.7 * rnd()) * S;
        if (d < thickness(u, z) - 2 && (k === 0 || rnd() < 0.35)) lands.push(g.point(u, z, d));
      }
  const out: Bronchus[] = [];
  const grow = (from: Vec3, heading: Vec3, own: Vec3[], air: boolean): void => {
    if (!own.length || out.length > 4000) return;
    const mid = scale(
      own.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3),
      1 / own.length,
    );
    const way = sub(mid, from);
    const last = own.length === 1;
    const dir = withinAngle(unit(way), heading, last ? 1.5 * B.branchAngleDeg.value : 2 * B.branchAngleDeg.value);
    // las longitudes bajan 0,79 por división, como los calibres: lo que falta hasta los territorios, repartido entre las que quedan
    const k79 = 0.79;
    const share = (1 - k79) / (1 - k79 ** (Math.log2(own.length) + 1));
    const L = Math.hypot(way[0], way[1], way[2]) * (last ? 1 : share * (0.8 + 0.4 * rnd()));
    let to = add(from, dir, L);
    // al girar, la rama puede salir hacia la pleura: se queda fuera de la franja
    for (let k = 0; k < 20 && g.insideWallMm(to) < free; k++) to = add(from, dir, L * (1 - (k + 1) / 20));
    const len = Math.hypot(...sub(to, from));
    // el calibre, por los territorios que ventila (Murray: r³ se reparte; con dos hijas iguales, 0,79 por división)
    const r = Math.min(B.terminalRadiusMm.value * Math.cbrt(own.length), 2.6);
    const keep = air && rnd() < airFraction + (1 - airFraction) * (1 - Math.exp(-own.length / 1.5));
    if (keep && len > 2) out.push({ a: to, b: from, r, cut: last ? len * (0.05 + 0.5 * rnd()) : -1e3 });
    if (last) return;
    // el plano: contiene la rama y corta por donde los territorios están más repartidos
    const e1 = unit(cross(dir, Math.abs(dir[2]) < 0.8 ? [0, 0, 1] : [1, 0, 0]));
    const e2 = cross(dir, e1);
    let xx = 0;
    let yy = 0;
    let xy = 0;
    for (const p of own) {
      const w = sub(p, mid);
      const x = dot(w, e1);
      const y = dot(w, e2);
      xx += x * x;
      yy += y * y;
      xy += x * y;
    }
    const t = 0.5 * Math.atan2(2 * xy, xx - yy);
    const axis = add(scale(e1, Math.cos(t)), e2, Math.sin(t));
    const side = [...own].sort((p, q) => dot(p, axis) - dot(q, axis));
    const half = clamp(Math.round(side.length * (rnd() < 0.5 ? 0.25 + 0.2 * rnd() : 0.55 + 0.2 * rnd())), 1, side.length - 1);
    grow(to, dir, side.slice(0, half), keep);
    grow(to, dir, side.slice(half), keep);
  };
  const hilum = g.hila[c.u < 0 ? 0 : 1];
  if (lands.length) {
    const mid = scale(
      lands.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3),
      1 / lands.length,
    );
    grow(hilum, unit(sub(mid, hilum)), lands, true);
  }
  // lo que cae fuera del pulmón sin aire no se ve: fuera de la tabla
  return out.filter((b) =>
    [0, 0.25, 0.5, 0.75, 1].some((t) => {
      const p = add(b.a, sub(b.b, b.a), t);
      return g.insideWallMm(p) < thickness(g.arc(p), p[2]) + 3;
    }),
  );
}

/**
 * Una unidad por volumen de escala acinar, en el pulmón espirado. El sorteo y la posición dependen solo de su celda 3D.
 * Se deja medio acino a cada lado de la columna y se excluyen las luces bronquiales, incluida su ondulación.
 */
function retainAir(c: Consolidation, f: LungFill, g: LungFillGeometry, bronchi: Bronchus[], out: Vec3[]): void {
  if (!c.acinarAir) return;
  const S = B.subLobuleMm.value;
  const margin = B.acinarRadiusMm.value + Math.SQRT2 * BRONCHOGRAM.params.wanderMm.value;
  for (let i = Math.floor((c.u - c.radiusUMm) / S); i * S < c.u + c.radiusUMm; i++)
    for (let j = Math.floor((c.z - c.radiusZMm) / S); j * S < c.z + c.radiusZMm; j++)
      for (let k = 0; k * S < f.maxAirless; k++) {
        let h = hashOf(i, j, 501 + k);
        const pick = u24(h);
        if (pick >= c.acinarAir) continue;
        const draw = (): number => u24((h = pcgHash(h)));
        const u = (i + draw()) * S;
        const z = (j + draw()) * S;
        const d = (k + draw()) * S;
        const depth = Math.min(lungFillAt(f, u, z)[0], consolidationAt(c, u, z)[0]);
        if (d < S / 2 || d > depth - S / 2 || pick >= acinarProbability(c, d, depth)) continue;
        const p = g.point(u, z, d);
        if (z >= g.topZ || z <= g.border(u)[0] || z <= g.domeZ(p[0], p[1])) continue;
        if (out.some((q) => dist(p, q) < 2 * B.acinarRadiusMm.value)) continue;
        if (
          bronchi.some(({ a, b, r }) => {
            const v = sub(b, a);
            const w = sub(p, a);
            const off = add(w, v, -clamp(dot(w, v) / dot(v, v), 0, 1));
            return dot(off, off) < (r + margin) ** 2;
          })
        )
          continue;
        out.push(p);
      }
}

/** Las celdas del mapa indexan las ramas en xy y el gas acinar en zw. Las ramas siempre se escriben primero, sin quitarles espacio. */
function writeAir(T: Float32Array, bronchi: Bronchus[], acini: Vec3[], arc: (p: Vec3) => number): void {
  const G = BRONCHI_GRID;
  const cells = new Map<number, Set<number>>();
  const mark = (p: Vec3, k: number) => {
    const u = arc(p);
    // el arco de la piel crece con la hondura: el alcance, con margen
    const m = BRONCHUS_REACH_MM;
    const mu = 1.6 * m;
    for (let j = Math.floor((u - mu - G.U0) / G.D); j <= Math.floor((u + mu - G.U0) / G.D); j++)
      for (let r = Math.floor((p[2] - m - G.Z0) / G.D); r <= Math.floor((p[2] + m - G.Z0) / G.D); r++) {
        if (j < 0 || j >= G.NU || r < 0 || r >= G.NZ) continue;
        const c = r * G.NU + j;
        cells.set(c, (cells.get(c) ?? new Set()).add(k));
      }
  };
  bronchi.forEach((b, k) => {
    const d = sub(b.b, b.a);
    const n = Math.max(1, Math.ceil(Math.hypot(d[0], d[1], d[2]) / 2));
    for (let i = 0; i <= n; i++) mark(add(b.a, d, i / n), k);
  });
  let next = 0;
  for (const [c, set] of [...cells].sort((a, b) => a[0] - b[0])) {
    // si no caben, las de más calibre
    const list = [...set].sort((x, y) => bronchi[y].r - bronchi[x].r).slice(0, BRONCHI_PER_CELL);
    if (next + 2 * list.length > BRONCHI_TEXELS) break;
    T.set([next, list.length, 0, 0], (BRONCHI_CELLS_BASE + c) * 4);
    for (const k of list) {
      const b = bronchi[k];
      T.set([...b.a, b.r, ...b.b, b.cut], (BRONCHI_BASE + next) * 4);
      next += 2;
    }
  }
  cells.clear();
  acini.forEach(mark);
  for (const [c, set] of cells) {
    if (next + set.size > BRONCHI_TEXELS || set.size > BRONCHI_PER_CELL) throw new RangeError('Gas acinar fuera de la tabla');
    T.set([next, set.size], (BRONCHI_CELLS_BASE + c) * 4 + 2);
    for (const k of set) T.set([...acini[k], B.acinarRadiusMm.value], (BRONCHI_BASE + next++) * 4);
  }
}

/** Una columna que el líquido puede ocupar: su altura en la gravedad, la apertura del seno en ella (mm; sin él, null) y su área (mm²). */
interface FluidColumn {
  h: number;
  sulcus: { z: number; zR: number } | null;
  area: number;
  /** Sobre la cúpula: ahí cabe además la bolsa subpulmonar (decisión 102). */
  dome?: true;
}

/** Las columnas de un lado: la pared (con el seno bajo el borde del pulmón) y, para el líquido, la cúpula. */
function fluidColumns(side: -1 | 1, g: LungFillGeometry, up: (m: Vec3) => number, dome = true): FluidColumn[] {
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
  if (!dome) return out;
  const D = 10;
  for (let x = 5; x < 170; x += D)
    for (let y = -120; y < 120; y += D) {
      const zd = g.domeZ(side * x, y);
      const m: Vec3 = [side * x, y, zd];
      // lejos de la pared: junto a ella ya cuenta la capa de la pared
      if (g.insideWallMm(m) < 15) continue;
      out.push({ h: up(m), sulcus: null, area: D * D, dome: true });
    }
  return out;
}

/** Espesor (mm) de una columna con el líquido a ese nivel. */
function columnMm(c: FluidColumn, level: number): number {
  const layer = Math.min(F.maxFluidMm.value, Math.max(0, F.fluidSlope.value * (level - c.h)));
  return c.sulcus ? sulcusFluidMm(layer, c.sulcus.z, c.sulcus.zR) : layer;
}

/** Lo que añade la bolsa subpulmonar (mL) sobre las columnas de la cúpula, con el líquido a ese nivel (decisión 102). */
function pocketVolumeMl(cols: readonly FluidColumn[], level: number, pocket: number): number {
  let v = 0;
  for (const c of cols)
    if (c.dome) v += c.area * pocket * smoothstep(POCKET_RAMP_MM[0], POCKET_RAMP_MM[1], F.fluidSlope.value * (level - c.h));
  return v / 1000;
}

/**
 * Hondura (mm) de la bolsa de líquido bajo el pulmón (decisión 102): con el tronco erguido y un derrame que comprime, el pulmón
 * colapsado se levanta de la cúpula. Acostado no: el líquido se reparte por la espalda (y ahí vale la regla de Balik). Es líquido de más:
 * la capa de la pared no cambia, y la escena, que tenía menos líquido que el volumen clínico, se acerca a él (`LungFill.pocketMl`).
 */
export const pocketOf = (ml: number, position: 'supine' | 'sitting'): number =>
  F.pocketMm.value * compressionOf(ml) * smoothstep(0.3, 0.6, bodyUp(position).z);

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

/** El nivel desde el que el aire de un neumotórax de `volumeMl` ocupa las columnas de la pared, hacia arriba. */
export function airLevel(cols: readonly FluidColumn[], volumeMl: number): number {
  const vol = (level: number): number => {
    let v = 0;
    for (const c of cols) {
      const layer = F.airSlope.value * Math.max(0, c.h - level);
      v += c.area * (c.sulcus ? sulcusFluidMm(layer, c.sulcus.z, c.sulcus.zR) : layer);
    }
    return v / 1000;
  };
  let hi = Math.max(...cols.map((c) => c.h));
  let lo = hi - 600;
  for (let k = 0; k < 40; k++) {
    const mid = 0.5 * (lo + hi);
    if (vol(mid) < volumeMl) hi = mid;
    else lo = mid;
  }
  return 0.5 * (lo + hi);
}

/** La excursión varía a escala regional. Seguir cada lobulillo respetado plegaría el mapa al inspirar.
 * El radio menor limita la pendiente incluso en elipses alargadas. El esternón separa ambos lados. */
function bakeGlide(data: Float32Array, regions: readonly FibrosisRegion[]): void {
  const nodes = new Float32Array(SUBPLEURAL_NODES);
  for (let k = 0; k < nodes.length; k++) {
    const { u, z } = subpleuralNode(k);
    for (const r of regions) {
      if (r.u * u <= 0) continue;
      const e = Math.hypot((u - r.u) / r.radiusUMm, (z - r.z) / r.radiusZMm);
      const depth = Math.min(Math.abs(u), (1 - e) * Math.min(r.radiusUMm, r.radiusZMm));
      const loss = B.glideLoss.value * r.severity * smoothstep(0, B.glideTransitionMm.value, depth);
      nodes[k] = Math.max(nodes[k], loss);
    }
  }
  const { NU, NZ } = SUBPLEURAL_GRID;
  for (let i = 0; i < NZ - 1; i++)
    for (let j = 0; j < NU - 1; j++) {
      const k = i * NU + j;
      data.set([nodes[k], nodes[k + 1], nodes[k + NU], nodes[k + NU + 1]], (GLIDE_TABLE + i * (NU - 1) + j) * 4);
    }
}

/** Hornea las lesiones de un paciente en la postura dada. */
export function bakeLungFill(lesions: LungLesions | undefined, position: 'supine' | 'sitting', g: LungFillGeometry): LungFill {
  const out = emptyLungFill();
  if (!hasLesions(lesions)) return out;
  const T = out.data;
  const G = LUNG_FILL_GRID;
  const cons = lesions.consolidations ?? [];
  const fib = lesions.fibrosis ?? [];
  const overlaps = fib.some((f) => f.clusters) ? fib : [];
  if (fib.length) bakeGlide(T, fib);
  const w = bodyUp(position);
  const up = (m: Vec3): number => w.y * m[1] + w.z * m[2];
  const air = lesions.pneumothorax;
  for (const [k, side, ml] of [
    [2, -1, air?.rightMl ?? 0],
    [3, 1, air?.leftMl ?? 0],
  ] as const) {
    if (!(ml > 0)) continue;
    const cols = fluidColumns(side, g, up, false);
    const level = airLevel(cols, ml);
    const a = F.airSlope.value;
    T.set([a * level, a * w.y, a * w.z, a * (Math.max(...cols.map((c) => c.h)) - level)], k * 4);
  }
  for (const a of lesions.adhesions ?? []) T.set([a.u, a.z, 1 / a.radiusUMm, 1 / a.radiusZMm], (ADHESION_HEADER + (a.u < 0 ? 0 : 1)) * 4);
  // el líquido primero: el pulmón de debajo depende de su espesor
  const e = lesions.effusion;
  if (e) {
    // lo que lleva dentro es del derrame, no de un lado: un exudado lo es en todo su volumen
    for (const k of [0, 1]) T.set([e.septation ?? 0, e.debris ?? 0, 0, 0], (FIBRIN_HEADER + k) * 4);
    for (const [k, side, ml] of [
      [0, -1, e.rightMl],
      [1, 1, e.leftMl],
    ] as const) {
      if (!(ml > 0)) continue;
      const cols = fluidColumns(side, g, up);
      // la bolsa no cambia el nivel: la capa de la pared es la misma sentado y con ella (decisión 102)
      const pocket = pocketOf(ml, position);
      const level = fluidLevel(cols, ml);
      const a = F.fluidSlope.value;
      const max = Math.max(...cols.map((c) => columnMm(c, level))) + pocket;
      T.set([a * level, a * w.y, a * w.z, max], k * 4);
      // la bolsa y la lengua, en las ranuras libres de lo que lleva el líquido
      T.set([pocket, F.tongueLengthMm.value * compressionOf(ml)], (POCKET_HEADER + k) * 4 + 2);
      out.maxFluid = Math.max(out.maxFluid, max);
      out.pocketMl += pocketVolumeMl(cols, level, pocket);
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
        let spared = 0;
        let inflammation = 0;
        for (const c of cons) {
          if (!near(c, u, z)) continue;
          const v = consolidationAt(c, u, z);
          if (v[0] > h) [h, glow] = v;
        }
        let localSpared: number | undefined;
        for (const f of fib) {
          if (!near(f, u, z)) continue;
          localSpared ??= sparedAt(overlaps, u, z);
          const v = fibrosisAt(f, u, z, localSpared);
          if (v[0] > h) [h, glow] = v;
          loss = Math.max(loss, v[2]);
          inflammation = Math.max(inflammation, v[4]);
          if (Math.abs(v[3]) > Math.abs(spared)) spared = v[3];
        }
        if (compressed) {
          const v = compressedAt(compressed(i, j), squeeze[u < 0 ? 0 : 1], u, z);
          if (v[0] > h) [h, glow] = v;
        }
        if (h > 0 || loss > 0 || spared !== 0) T.set([h, glow, loss, spared], (LUNG_FILL_TABLE + i * G.NU + j) * 4);
        if (inflammation > 0) {
          T[INFLAMMATION_TABLE * 4 + i * G.NU + j] = inflammation;
          out.maxRough = Math.max(out.maxRough, inflammation);
        }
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
    const bronchi = cons.flatMap((c) => {
      const air = c.bronchialAir ?? LUNG_LESIONS.params.bronchialAirFraction.value;
      return air > 0 ? growBronchi(c, g, thickness, air) : [];
    });
    const acini: Vec3[] = [];
    for (const c of cons) retainAir(c, out, g, bronchi, acini);
    if (bronchi.length || acini.length) writeAir(T, bronchi, acini, g.arc);
  }
  // la base que pierde el aire sobre la bolsa (decisión 102) queda dentro de la cota
  if (out.maxAirless > 0) out.maxAirless += F.pocketSqueeze.value * Math.max(T[POCKET_HEADER * 4 + 2], T[(POCKET_HEADER + 1) * 4 + 2]);
  return out;
}

/** Lo que la escena necesita de este chunk (`lungLesionRuntime.ts`). */
export const LUNG_LESION_RUNTIME: LungLesionRuntime = { bakeLungFill, composeAeration };
