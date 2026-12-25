import { lungBorderAt } from '../../src/anatomy/organs/lungBorder';
import { ribLineArc, ribLinePoint, ribTableZ } from '../../src/anatomy/organs/ribcage';
import { AnatomyScene, BASELINE_INSTANT } from '../../src/anatomy/scene';
import { THORAX_LINE_NAMES, thoraxLinePhi, type ThoraxLine } from '../../src/anatomy/thoraxLines';
import { Tissue } from '../../src/anatomy/tissues';
import { defaultPatient } from '../../src/physiology/patientState';
import type { P3 } from './math';

/**
 * Lo que el cuerpo visible toma del modelo de lus-sim: a qué altura tiene el modelo cada costilla en cada línea del tórax, el esternón, el
 * borde inferior del pulmón y el sitio del bazo. Es una lectura del código del simulador; la anatomía visible se deforma hasta casar con esto, nunca al revés.
 */
export type Side = -1 | 1;
export interface RibSample {
  phi: number;
  z: number;
  point: P3;
}
export interface Model {
  a: number;
  b: number;
  /** φ de cada línea del tórax por lado (−1, derecho del paciente; 1, izquierdo). */
  lines: ReadonlyMap<ThoraxLine, Record<Side, number>>;
  /** Altura del centro de la costilla `n` (1–12) bajo la línea `phi`, o null si allí no hay costilla. */
  rib(n: number, side: Side, phi: number): RibSample | null;
  sternum: { zTop: number; zAngle: number; zTip: number };
  lungBorder(phi: number): number;
  /** Centro del bazo (mm). */
  spleen: P3;
}

/** Centro de lo que el modelo clasifica como bazo, en una rejilla de 4 mm del lado izquierdo. */
function spleenCenter(scene: AnatomyScene): P3 {
  const sum = [0, 0, 0];
  let n = 0;
  for (let x = 20; x < scene.torso.a; x += 4)
    for (let y = -scene.torso.b; y < 40; y += 4)
      for (let z = -180; z < 40; z += 4) {
        const { tissue } = scene.classify([x, y, z], BASELINE_INSTANT);
        if (tissue !== Tissue.Spleen) continue;
        [x, y, z].forEach((v, e) => (sum[e] += v));
        n++;
      }
  if (!n) throw new Error('el modelo no tiene bazo donde se le busca');
  return sum.map((v) => v / n) as P3;
}

export function readModel(): Model {
  const scene = new AnatomyScene(defaultPatient());
  const { torso, ribCage } = scene;
  return {
    a: torso.a,
    b: torso.b,
    lines: new Map(THORAX_LINE_NAMES.map((l) => [l, { [-1]: thoraxLinePhi(l, torso, -1), 1: thoraxLinePhi(l, torso, 1) }])),
    rib(n, side, phi) {
      const k = scene.ribs.findIndex((r) => r.number === n && r.side === side);
      const rib = scene.ribs[k];
      let z = 80;
      // el arco de la costilla depende de la altura a la que cruza la línea: punto fijo
      for (let i = 0; i < 4; i++) {
        const arc = ribLineArc(phi, torso, ribCage, z);
        if (arc < rib.uEnd || arc > rib.uPost) return null;
        z = ribTableZ(ribCage, k, arc);
      }
      const p = ribLinePoint(phi, torso, ribCage, z);
      return { phi, z, point: [p[0], p[1], p[2]] };
    },
    sternum: ribCage.sternum,
    spleen: spleenCenter(scene),
    lungBorder: (phi) => lungBorderAt(scene.lungBorder, ribLineArc(phi, torso, ribCage, -20))[0],
  };
}
