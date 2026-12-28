import { BRONCHI_BASE, BRONCHI_CELLS_BASE, BRONCHI_GRID, type LungFill } from '../../anatomy/organs/lungFill';
import { phiAtWallArc, wallInnerNormal, wallTotalMm } from '../../anatomy/organs/wall';
import { torsoSkinPoint } from '../../anatomy/primitives';
import { AnatomyScene, type SceneInstant } from '../../anatomy/scene';
import { Tissue } from '../../anatomy/tissues';
import { scale, type Vec3 } from '../../core/vec3';
import type { LungLesions } from '../../physiology/lungLesions';
import { defaultPatient } from '../../physiology/patientState';
import type { HitsLineQuery } from '../../ultrasound/transmission';

/** Lesiones de referencia de las pruebas (decisiones 62 y 63). */
export const LOBAR: LungLesions = {
  consolidations: [{ u: -300, z: 5, radiusUMm: 95, radiusZMm: 60, thicknessMm: 48, lobe: 'lower' }],
};
export const SUBPLEURAL: LungLesions = { consolidations: [{ u: -218, z: 40, radiusUMm: 22, radiusZMm: 16, thicknessMm: 18 }] };
export const EFFUSION: LungLesions = { effusion: { rightMl: 500, leftMl: 0 } };
/** Las pleuras pegadas por delante, a la derecha. */
export const STUCK: LungLesions = { adhesions: [{ u: -130, z: 70, radiusUMm: 170, radiusZMm: 140 }] };
export const FIBROSIS: LungLesions = { fibrosis: [{ u: -330, z: 10, radiusUMm: 120, radiusZMm: 90, severity: 0.8, gas: 0.58 }] };

export function lesionScene(lesions?: LungLesions, position: 'supine' | 'sitting' = 'supine'): AnatomyScene {
  const p = defaultPatient();
  p.position = position;
  if (lesions) p.lesions = lesions;
  return new AnatomyScene(p);
}

/** El punto material del mapa pleural (u, z), a `inside` mm bajo la cara interna de la pared. */
export function pleuralPoint(scene: AnatomyScene, u: number, z: number, inside: number): Vec3 {
  const s = torsoSkinPoint(phiAtWallArc(u, scene.torso), z, scene.torso);
  const k = 1 - (wallTotalMm(s, scene.torso) + inside) / Math.hypot(s[0], s[1]);
  return [s[0] * k, s[1] * k, z];
}

/** Un haz desde la piel sobre (u, z), perpendicular a la pared. */
export function rayAt(scene: AnatomyScene, u: number, z: number): { origin: Vec3; dir: Vec3 } {
  const origin = torsoSkinPoint(phiAtWallArc(u, scene.torso), z, scene.torso);
  return { origin, dir: scale(wallInnerNormal(pleuralPoint(scene, u, z, 0), scene.torso), -1) };
}

/** Consulta de A0 sobre la escena (sin deformación: la pared y la cortina no se mueven con ella). */
export function sceneQuery(scene: AnatomyScene, cal: SceneInstant): HitsLineQuery {
  return {
    at: (p) => {
      const c = scene.classify(p, cal);
      const normal = c.tissue === Tissue.Lung ? (scene.faceGradient(p, cal, 'dome')?.normal ?? [0, 0, 1]) : c.boundaryNormal;
      return { tissue: c.tissue, normal, curtain: c.tissue === Tissue.Lung && scene.inLungRecess(p) };
    },
    behind: (p) => scene.classify(p, cal, false).tissue,
    insideWall: (p) => scene.insideWallMm(p),
    curtainEdge: (p) => scene.lungEdgeMm(p, cal),
    edgeFilled: (p, dz) => scene.lungEdgeFilled(p, dz, cal),
    pleuralAir: (p) => scene.pleuralAirMm(p, cal),
  };
}

/** Centros de gas acinar del bloque de escena, sin las repeticiones de las celdas vecinas (107). */
export function acinarCenters({ data }: LungFill): Vec3[] {
  const centers = new Map<string, Vec3>();
  for (let k = 0; k < BRONCHI_GRID.NU * BRONCHI_GRID.NZ; k++) {
    const c = (BRONCHI_CELLS_BASE + k) * 4;
    for (let j = 0; j < data[c + 3]; j++) {
      const o = (BRONCHI_BASE + data[c + 2] + j) * 4;
      const p: Vec3 = [data[o], data[o + 1], data[o + 2]];
      centers.set(p.join(), p);
    }
  }
  return [...centers.values()];
}
