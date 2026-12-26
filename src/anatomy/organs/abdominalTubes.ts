import { defineParameters } from '../../core/evidence';
import type { Vec3 } from '../../core/vec3';
import { Interface } from '../interfaces';
import { Tissue } from '../tissues';
import type { LiverShape } from './liver';
import { HILUM_VESSELS, type HilumVessel } from './vessels';

/**
 * Los tubos del abdomen alto que se ven por las ventanas de los límites del pulmón (decisión 68): las venas suprahepáticas y la
 * porta dentro del hígado, y los dos ángulos del colon con su gas. Van en la tabla de los
 * vasos del hilio (decisión 46), como datos: la GPU no tiene ni un uniform ni un shader más, solo el tejido de la luz de cada tubo.
 *
 * El trazado, [SUPUESTO] con la anatomía de manual (Gray): las tres suprahepáticas convergen por detrás y arriba hacia la cava, la
 * izquierda en un tronco con la media (Cheng y cols.); la porta entra por el hilio y se divide en la rama izquierda y la derecha, y
 * esta en una anterior y otra posterior, que cruzan entre las suprahepáticas; el ángulo derecho del colon queda bajo el lóbulo
 * derecho del hígado y el izquierdo, más alto y más atrás, bajo el extremo inferior del bazo. El modelo no tiene la cava ni el resto
 * del árbol: los vasos acaban ciegos (`hilum-vessels-blind-ends`).
 */
export const LIVER_VESSELS = defineParameters('anatomy.liverVessels', {
  hepaticVeinCentralRadiusMm: {
    value: 4.35,
    unit: 'mm',
    range: [2.85, 5.85],
    evidence: 'documentado',
    sources: ['rossle-suprahepaticas-2016'],
    note:
      'Rössle y cols.: 8,7 ± 3,0 mm de diámetro en la posición central (cirróticos candidatos a TIPS, no sanos: en sanos, por ' +
      'ecografía y con el sitio de medida fijo, NO ENCONTRADO); el rango, ± 1 DE',
  },
  hepaticVeinPeripheralRadiusMm: {
    value: 2.2,
    unit: 'mm',
    range: [1.75, 2.65],
    evidence: 'documentado',
    sources: ['rossle-suprahepaticas-2016'],
    note: 'Rössle y cols.: 4,4 ± 0,9 mm de diámetro en la periferia; el rango, ± 1 DE',
  },
  leftMiddleTrunkMm: {
    value: 15,
    unit: 'mm',
    range: [0, 35],
    evidence: 'documentado',
    sources: ['cheng-suprahepaticas-1996'],
    note: 'Cheng y cols. (ecografía, 200 personas): la media y la izquierda comparten tronco en el 70 %, de 1,5 cm de media (0–3,5)',
  },
  portalRadiusMm: {
    value: 5.6,
    unit: 'mm',
    range: [5, 6.25],
    evidence: 'documentado',
    sources: ['bilic-porta-2014'],
    note: 'Bilić y cols. (ecografía, 99 sanos): el tronco de la porta, 11,2 ± 1,25 mm de diámetro; el rango, ± 1 DE',
  },
  portalBranchRadiusMm: {
    value: 3.6,
    unit: 'mm',
    range: [2.5, 4.5],
    evidence: 'estimado',
    sources: [],
    note: 'Las ramas, por la ley del cubo de Murray desde el tronco (5,6/∛4 = 3,5 con cuatro ramas iguales) [ESTIMACIÓN PROPIA]',
  },
  portalWallMm: {
    value: 1.2,
    unit: 'mm',
    range: [0.8, 2],
    evidence: 'estimado',
    sources: [],
    note:
      'La vaina de Glisson, el tejido fibroso y graso que rodea la porta y la hace ecogénica; la suprahepática no la tiene (su ' +
      'pared, `veinWallMm`) [ESTIMACIÓN PROPIA por las imágenes publicadas]',
  },
});

/** Las ramas de segundo orden, las que se ven en la periferia del lóbulo derecho por una ventana intercostal (decisión 86). */
export const LIVER_BRANCHES = defineParameters('anatomy.liverBranches', {
  veinRadiusMm: {
    value: 1.9,
    unit: 'mm',
    range: [1.4, 2.4],
    evidence: 'estimado',
    sources: ['rossle-suprahepaticas-2016'],
    note:
      'Una afluente donde llega a su suprahepática: menos que la suprahepática en la periferia (2,2 mm, Rössle) por la ley del cubo de Murray ' +
      '[ESTIMACIÓN PROPIA]',
  },
  portalRadiusMm: {
    value: 1.8,
    unit: 'mm',
    range: [1.3, 2.4],
    evidence: 'estimado',
    sources: ['bilic-porta-2014'],
    note: 'Una rama segmentaria de la porta en su origen: la de su rama (3,6 mm) entre dos divisiones más, ÷ 2^(2/3) y algo más fina [ESTIMACIÓN PROPIA]',
  },
  taper: {
    value: 0.62,
    unit: 'fracción',
    range: [0.5, 0.8],
    evidence: 'estimado',
    sources: [],
    note: 'Calibre de la punta respecto al del origen: donde acaba, el modelo ya no resuelve la rama [ESTIMACIÓN PROPIA]',
  },
  portalWallMm: {
    value: 0.8,
    unit: 'mm',
    range: [0.5, 1.2],
    evidence: 'estimado',
    sources: [],
    note: 'La vaina de Glisson de una rama segmentaria, más fina que la del tronco: aún se ve ecogénica [ESTIMACIÓN PROPIA]',
  },
});

/** El colon de los dos ángulos: solo el tramo que asoma bajo el hígado y el bazo. */
export const COLON = defineParameters('anatomy.colon', {
  radiusMm: {
    value: 13,
    unit: 'mm',
    range: [9, 17],
    evidence: 'derivado',
    sources: ['pritchard-colon-2014'],
    note:
      'Pritchard y cols. (RM en ayunas, 75 sanos): el colon transverso, 198 ± 79 mL, y el descendente, 160 ± 86. Con 40 cm de largo ' +
      '[SUPUESTO] un cilindro de 198 mL tiene 12,6 mm de radio; el rango, ± 1 DE del volumen y 30–50 cm. Sin haustras',
  },
  wallMm: {
    value: 2,
    unit: 'mm',
    range: [1, 3],
    evidence: 'estimado',
    sources: [],
    note: 'La pared del colon distendido [ESTIMACIÓN PROPIA]',
  },
});

export type LiverVesselId =
  'hepaticVeinRight' | 'hepaticVeinMiddle' | 'hepaticVeinLeft' | 'portalPosterior' | 'portalAnterior' | 'portalLeft' | LiverBranchId;
export type LiverBranchId = 'veinVII' | 'veinVI' | 'veinVIII' | 'veinV' | 'portalVII' | 'portalVI' | 'portalVIII' | 'portalV';
export type GutTubeId = 'colonRight' | 'colonLeft';
type Node = readonly [x: number, y: number, z: number];

/** Los nodos en el marco de VExUS (x por `sx`, y por `sy`: la escala de la cavidad, la de las cúpulas y los lóbulos), z en mm. */
const at = (n: Node, s: Pick<LiverShape, 'sx' | 'sy'>): Vec3 => [n[0] * s.sx, n[1] * s.sy, n[2]];

const IVC: Node = [-22, -19, 0];
const RIGHT_VEIN: readonly Node[] = [IVC, [-43, -18, -6], [-65, -12, -17], [-85, -7, -34], [-100, -2, -55], [-108, 3, -76]];
const MIDDLE_VEIN: readonly Node[] = [IVC, [-27, -7, -4], [-40, 20, -18], [-52, 40, -36], [-60, 50, -54]];
const LEFT_VEIN: readonly Node[] = [
  [-27, -7, -4],
  [-10, 13, -9],
  [8, 28, -15],
  [26, 40, -21],
];
/** El tronco de la porta: del ligamento hepatoduodenal (fuera del hígado, por debajo) a la división, en el hilio. */
const PORTAL_TRUNK: readonly Node[] = [
  [-6, 6, -72],
  [-16, 7, -58],
  [-27, 8, -45],
];
const PORTAL_RIGHT: Node = [-46, 4, -40];
// la punta, 3 mm más corta que en la decisión 68: con el reborde nuevo asomaba 2 mm bajo el hígado en la mujer de talla media
const PORTAL_POSTERIOR: readonly Node[] = [PORTAL_RIGHT, [-66, -10, -45], [-86, -16, -58], [-97, -16, -73]];
const PORTAL_ANTERIOR: readonly Node[] = [PORTAL_RIGHT, [-60, 17, -38], [-74, 30, -47], [-84, 37, -64]];
const PORTAL_LEFT: readonly Node[] = [PORTAL_TRUNK[2], [-10, 20, -34], [4, 34, -30], [12, 44, -37]];

/**
 * Las afluentes de las suprahepáticas y las ramas segmentarias de la porta del lóbulo derecho [SUPUESTO, con la segmentación de Couinaud]:
 * cada una nace en un nodo de su tronco y va a la periferia de su segmento.
 */
const VEIN_BRANCHES: ReadonlyArray<readonly [LiverBranchId, readonly Node[]]> = [
  ['veinVII', [RIGHT_VEIN[2], [-82, -24, -22], [-95, -31, -34]]],
  ['veinVI', [RIGHT_VEIN[4], [-105, -17, -64], [-106, -26, -76]]],
  ['veinVIII', [MIDDLE_VEIN[2], [-58, 25, -17], [-76, 25, -24]]],
  ['veinV', [RIGHT_VEIN[3], [-97, 10, -45], [-104, 21, -60]]],
];
const PORTAL_BRANCHES: ReadonlyArray<readonly [LiverBranchId, readonly Node[]]> = [
  ['portalVII', [PORTAL_POSTERIOR[1], [-82, -25, -42], [-96, -30, -48]]],
  ['portalVI', [PORTAL_POSTERIOR[2], [-98, -10, -68], [-104, -6, -80]]],
  ['portalVIII', [PORTAL_ANTERIOR[1], [-76, 12, -30], [-92, 9, -29]]],
  ['portalV', [PORTAL_ANTERIOR[2], [-88, 23, -53], [-97, 17, -67]]],
];

const lerpRadii = (nodes: readonly Node[], s: LiverShape, r0: number, r1: number): Array<{ p: Vec3; r: number }> =>
  nodes.map((n, i) => ({ p: at(n, s), r: r0 + ((r1 - r0) * i) / (nodes.length - 1) }));

/** Las suprahepáticas (pared fina) y la porta y sus ramas (pared ecogénica), dentro del hígado de la escena. */
export function buildLiverVessels(s: LiverShape): Array<HilumVessel & { id: LiverVesselId }> {
  const P = LIVER_VESSELS.params;
  const N = LIVER_BRANCHES.params;
  const rc = P.hepaticVeinCentralRadiusMm.value;
  const rp = P.hepaticVeinPeripheralRadiusMm.value;
  const vein = (id: LiverVesselId, nodes: Array<{ p: Vec3; r: number }>): HilumVessel & { id: LiverVesselId } => ({
    id,
    tube: { kind: 'tube', nodes, apScale: 1 },
    wallTissue: Tissue.VesselWallThin,
    wallMm: HILUM_VESSELS.params.veinWallMm.value,
    lumenInterface: Interface.VeinLumen,
  });
  const portal = (id: LiverVesselId, nodes: Array<{ p: Vec3; r: number }>): HilumVessel & { id: LiverVesselId } => ({
    id,
    tube: { kind: 'tube', nodes, apScale: 1 },
    wallTissue: Tissue.VesselWallPortal,
    wallMm: P.portalWallMm.value,
    lumenInterface: Interface.PortalLumen,
  });
  const r = P.portalRadiusMm.value;
  const rb = P.portalBranchRadiusMm.value;
  const tip = 0.6 * rb;
  const trunk = PORTAL_TRUNK.map((n, i) => ({ p: at(n, s), r: i === 0 ? 0.6 * r : r }));
  return [
    vein('hepaticVeinRight', lerpRadii(RIGHT_VEIN, s, rc, rp)),
    vein('hepaticVeinMiddle', lerpRadii(MIDDLE_VEIN, s, rc, rp)),
    vein('hepaticVeinLeft', lerpRadii(LEFT_VEIN, s, 0.8 * rc, rp)),
    portal('portalPosterior', [...trunk, ...lerpRadii(PORTAL_POSTERIOR, s, rb + 0.5, tip)]),
    portal('portalAnterior', lerpRadii(PORTAL_ANTERIOR, s, rb, tip)),
    portal('portalLeft', lerpRadii(PORTAL_LEFT, s, rb, tip)),
    ...VEIN_BRANCHES.map(([id, n]) => vein(id, lerpRadii(n, s, N.veinRadiusMm.value, N.taper.value * N.veinRadiusMm.value))),
    ...PORTAL_BRANCHES.map(([id, n]) => ({
      ...portal(id, lerpRadii(n, s, N.portalRadiusMm.value, N.taper.value * N.portalRadiusMm.value)),
      wallMm: N.portalWallMm.value,
    })),
  ];
}

/**
 * Los dos ángulos del colon, con su gas. `spleenLow`: el extremo inferior del bazo; `clear(p)`: la distancia (mm) de un punto del
 * abdomen al órgano más cercano, 0 dentro de uno: el colon baja hasta no tocar ninguno, así que sigue al hábito.
 */
export function buildGutTubes(s: LiverShape, spleenLow: Vec3, clear: (p: Vec3) => number): Array<HilumVessel & { id: GutTubeId }> {
  const C = COLON.params;
  const R = C.radiusMm.value;
  const gap = R + C.wallMm.value + 2;
  /** Baja el punto hasta que el tubo quepa bajo los órganos. */
  const under = (x: number, y: number, z: number): Vec3 => {
    let p: Vec3 = [x, y, z];
    while (clear(p) < gap && p[2] > z - 120) p = [x, y, p[2] - 2];
    return p;
  };
  const colon = (id: GutTubeId, nodes: Vec3[]): HilumVessel & { id: GutTubeId } => ({
    id,
    tube: { kind: 'tube', nodes: nodes.map((p) => ({ p, r: R })), apScale: 1 },
    wallTissue: Tissue.Bowel,
    wallMm: C.wallMm.value,
    lumenInterface: Interface.GasLumen,
    lumenTissue: Tissue.BowelGas,
  });
  const down = (p: Vec3, dx: number, dy: number, dz: number): Vec3 => [p[0] + dx, p[1] + dy, p[2] - dz];
  const right = [at([-38, 50, -60], s), at([-66, 42, -70], s), at([-86, 24, -80], s)].map((p) => under(p[0], p[1], p[2]));
  const left = [
    under(spleenLow[0] - 62, spleenLow[1] + 48, spleenLow[2] - 10),
    under(spleenLow[0] - 30, spleenLow[1] + 26, spleenLow[2]),
    under(spleenLow[0] - 12, spleenLow[1], spleenLow[2]),
  ];
  return [colon('colonRight', [...right, down(right[2], 4, -6, 45)]), colon('colonLeft', [...left, down(left[2], 0, -6, 45)])];
}
