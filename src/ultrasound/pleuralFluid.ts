import { movingFibrin, fluidMap, PLEURAL_FIBRIN } from '../anatomy/organs/pleuralFibrin';
import { Tissue, TISSUES } from '../anatomy/tissues';
import { dot, scale, smoothstep, type Vec3 } from '../core/vec3';
import { scattererField, TISSUE_SALT_STEP, valueNoise } from './speckleField';

export const DEBRIS_SALT = 57;
export const SHEET_SALT = DEBRIS_SALT + TISSUE_SALT_STEP;

const P = PLEURAL_FIBRIN.params;

/** Gemelo de B1 (pleuralFibrin.ts). El campo complejo ya incluye el líquido limpio de los tres planos. */
export function pleuralFluidField(
  field: readonly [number, number],
  m: Vec3,
  dir: Vec3,
  se: number,
  content: readonly [number, number],
  elev: Vec3,
  descentMm: number,
  ejection: number,
  seed: number,
  lattice: number,
): readonly [number, number] {
  const [septation, debris] = content;
  if (septation + debris <= 0) return field;
  const liver = TISSUES[Tissue.Liver].backscatter;
  const md = fluidMap(m, descentMm, ejection, P.debrisDrift.value).material;
  const cloud = valueNoise(scale(md, +(1 / P.cloudMm.value).toFixed(4)), seed + 58);
  const dust = scattererField(md, lattice, seed + DEBRIS_SALT);
  const d = liver * debris * P.debrisEcho.value * (0.6 + 0.4 * smoothstep(0.25, 0.75, cloud));
  const f: [number, number] = [field[0] + dust[0] * d, field[1] + dust[1] * d];
  const flow = fluidMap(m, descentMm, ejection);
  m = flow.material;
  const s = movingFibrin(flow, septation);
  if (s.amount <= 0) return f;
  // 203. Detritos y láminas mantienen fases independientes incluso sin vaivén.
  const grain = scattererField(m, lattice, seed + SHEET_SALT);
  const across = se * dot(s.normal, elev);
  const w2 = s.width ** 2 + across ** 2;
  const lobe = dot(s.normal, dir) ** 2;
  const a = liver * s.amount * P.sheetEcho.value * Math.sqrt(s.width ** 2 / w2) * Math.exp((-0.5 * s.distance ** 2) / w2);
  const rough = P.grazingEcho.value + (1 - P.grazingEcho.value) * lobe;
  return [f[0] + a * (lobe * lobe + grain[0] * rough), f[1] + a * grain[1] * rough];
}
