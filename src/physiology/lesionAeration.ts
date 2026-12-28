import { defineParameters } from '../core/evidence';
import { SUBPLEURAL_AERATION, SUBPLEURAL_NODES, subpleuralNode, type LungAeration } from './lungAeration';
import type { Consolidation, LungLesions } from './lungLesions';

/**
 * El gas que las lesiones del paciente (`lungLesions.ts`) dejan en el pulmón de alrededor y la geometría de sus regiones sobre el
 * mapa pleural: el halo de una consolidación, las manchas de la fibrosis y la cisura oblicua. Solo hace falta con lesiones: la
 * aplicación lo carga con su horneado, en un chunk diferido (`anatomy/organs/lungLesionRuntime.ts`).
 */
export const LUNG_LESIONS = defineParameters('physiology.lungLesions', {
  haloGasFraction: {
    value: 0.4,
    unit: 'fracción',
    range: [0.35, 0.6],
    evidence: 'estimado',
    sources: ['mongodi-qlus-2024', 'volpicelli-consenso-2012'],
    note:
      'Gas del pulmón que rodea una consolidación, junto a ella: el edema inflamatorio y el infiltrado parcial dan líneas B ' +
      'coalescentes alrededor (consenso 2012: el síndrome intersticial focal rodea a la neumonía). El 45 % es la ventana de las ' +
      'coalescentes de Mongodi (0,36–0,46) [ESTIMACIÓN PROPIA]',
  },
  haloWidthMm: {
    value: 50,
    unit: 'mm',
    range: [25, 80],
    evidence: 'estimado',
    sources: ['volpicelli-consenso-2012'],
    note:
      'Distancia sobre la pleura en la que el gas del halo vuelve al del paciente: las líneas B quedan alrededor de la lesión y no ' +
      'en todo el pulmón. Sin cifra publicada [ESTIMACIÓN PROPIA]; la rejilla de la aireación (35 × 40 mm) no resuelve menos',
  },
  bronchialAirFraction: {
    value: 0.55,
    unit: 'fracción',
    range: [0.4, 0.7],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note:
      'Parte del recorrido de los bronquios de una consolidación que conserva aire (con 0,55 queda el 62 %): se decide por rama, y el ' +
      'exudado llena antes las finas [ESTIMACIÓN PROPIA]',
  },
  fibrosisPatchGas: {
    value: 0.06,
    unit: 'fracción',
    range: [0, 0.2],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018', 'reissig-fibrosis-2003'],
    note:
      'Variación del gas entre los nodos vecinos de una región fibrosa (± esto): la separación de las líneas B es irregular ' +
      '(5,6 mm de mediana en la fibrosis pulmonar idiopática, ± 2) [ESTIMACIÓN PROPIA]',
  },
  sparedFraction: {
    value: 0.25,
    unit: 'fracción',
    range: [0, 0.4],
    evidence: 'estimado',
    sources: ['volpicelli-consenso-2012', 'manolescu-fibrosis-2018'],
    note:
      'Parte de una región fibrosa que queda respetada (pleura lisa y el gas de alrededor), en manchas de un lobulillo o dos ' +
      '(`sparedPatchMm`): la distribución es heterogénea, con zonas normales junto a las enfermas dentro de la misma ventana, a ' +
      'diferencia del edema [ESTIMACIÓN PROPIA]',
  },
});

const P = LUNG_LESIONS.params;

const smooth = (t: number): number => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/**
 * Probabilidad de que un acino conserve una bolsa de gas (107). El índice de aireación local x crece hacia el gas del halo
 * a través del espesor consolidado. La mezcla de unidades ocupadas y aireadas es máxima en la transición (4x·(1−x)).
 * Es una interpolación estimada. Las densidades regionales de TC no miden el volumen de gas de un acino.
 */
export function acinarProbability(c: Consolidation, inside: number, thickness: number): number {
  if (inside <= 0 || inside >= thickness) return 0;
  const x = ((c.haloGas ?? P.haloGasFraction.value) * inside) / thickness;
  return (c.acinarAir ?? 0) * 4 * x * (1 - x);
}

/** Distancia (mm, aproximada) de (u, z) al borde de la huella elíptica de una región: negativa dentro. */
export function regionDistanceMm(r: { u: number; z: number; radiusUMm: number; radiusZMm: number }, u: number, z: number): number {
  const du = u - r.u;
  const dz = z - r.z;
  const e = Math.hypot(du / r.radiusUMm, dz / r.radiusZMm);
  if (e < 1e-6) return -Math.min(r.radiusUMm, r.radiusZMm);
  // el radio de la elipse en esa dirección
  return Math.hypot(du, dz) * (1 - 1 / e);
}

/**
 * La cisura oblicua sobre el mapa pleural: positiva por encima y delante de ella (lóbulo superior y, a la derecha, medio),
 * negativa por debajo y detrás (el inferior), en mm. De la espalda, a la altura de T4 (±420, 160), a la 6.ª costilla en la línea
 * medioclavicular (±98, −17).
 */
export function obliqueFissureMm(u: number, z: number): number {
  const slope = -177 / 322;
  const line = 160 + slope * (420 - Math.abs(u));
  return (z - line) / Math.hypot(1, slope);
}

/** Cuánto conserva la cisura de una consolidación en (u, z) (1 dentro de su lóbulo, 0 fuera, con 4 mm de borde). */
export function lobeWeight(lobe: Consolidation['lobe'], u: number, z: number): number {
  if (!lobe) return 1;
  const d = obliqueFissureMm(u, z);
  return smooth(0.5 + (lobe === 'lower' ? -d : d) / 4);
}

/** Un número fijo en [0, 1) por nodo y sal: las manchas de la fibrosis no cambian de un cuadro a otro ni de una visita a otra. */
function nodeNoise(i: number, salt: number): number {
  let h = Math.imul(i + 1, 2654435761) ^ Math.imul(salt + 7, 40503);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * La aireación que ve la imagen: la del agua del paciente (`patient.lung`, que escribe el modelo hemodinámico) con el gas de sus
 * lesiones, el menor de los dos en cada nodo; con fibrosis, además, el que habría sin ella, para sus zonas respetadas. Las lesiones no se escriben en `patient.lung`: así el agua puede ir y venir sin
 * borrarlas, y la fibrosis no cambia con la postura ni con el diurético. Sin lesiones devuelve `water` tal cual.
 */
export function composeAeration(water: LungAeration | undefined, lesions: LungLesions | undefined): LungAeration | undefined {
  if (!lesions || !(lesions.consolidations?.length || lesions.fibrosis?.length)) return water;
  const normal = SUBPLEURAL_AERATION.params.normalGasFraction.value;
  const gas = new Array<number>(SUBPLEURAL_NODES);
  const spared = new Array<number>(SUBPLEURAL_NODES);
  const connective = new Array<number>(SUBPLEURAL_NODES).fill(0);
  for (let i = 0; i < SUBPLEURAL_NODES; i++) {
    const { u, z } = subpleuralNode(i);
    const base = water ? water.gas[i] : normal;
    let g = base;
    for (const c of lesions.consolidations ?? []) {
      const d = regionDistanceMm(c, u, z);
      const w = 1 - smooth(d / P.haloWidthMm.value);
      if (w > 0) g = Math.min(g, base + (Math.min(base, c.haloGas ?? P.haloGasFraction.value) - base) * w);
    }
    spared[i] = g;
    // 111. Estimamos el contenido de las trampas por el gas desplazado. En solapamientos conservamos
    // el máximo de cada componente, sin contar dos veces dos regiones de la misma lesión.
    let wet = Math.max(0, normal - g);
    let scar = 0;
    let extent = 0;
    for (const f of lesions.fibrosis ?? []) {
      const d = regionDistanceMm(f, u, z);
      const w = 1 - smooth((d + 20) / 40);
      if (w <= 0) continue;
      const own = Math.min(1, Math.max(0, f.gas + P.fibrosisPatchGas.value * (2 * nodeNoise(i, 2) - 1)));
      g = Math.min(g, base + (Math.min(base, own) - base) * w);
      const displaced = w * (normal - own);
      if (f.acute) wet = Math.max(wet, displaced);
      else {
        scar = Math.max(scar, displaced);
        extent = Math.max(extent, w * f.severity);
      }
    }
    if (scar > 0) connective[i] = (extent * scar) / (scar + wet);
    gas[i] = g;
  }
  return lesions.fibrosis?.length ? { gas, spared, connective } : { gas };
}
