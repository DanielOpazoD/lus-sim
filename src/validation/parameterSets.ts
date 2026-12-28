import type { ParameterSet } from '../core/evidence';
import { OPERATOR_HAND } from '../probe/operator';
import { POSTERIOR_START_POSES, START_POINT_POSES } from '../app/startPoints';
import { MEASUREMENT_VIEW_POSES } from '../app/measurementViews';
import { CHEST_WALL, RESPIRATORY_WALL } from '../anatomy/organs/chestWall';
import { HEART } from '../anatomy/organs/heart';
import { LIVER } from '../anatomy/organs/liver';
import { SPLEEN } from '../anatomy/organs/spleen';
import { COLON, LIVER_BRANCHES, LIVER_VESSELS } from '../anatomy/organs/abdominalTubes';
import { STOMACH } from '../anatomy/organs/stomach';
import { HILUM_VESSELS } from '../anatomy/organs/vessels';
import { KIDNEY } from '../anatomy/organs/kidney';
import { LUNG_PULSE } from '../anatomy/organs/lungPulse';
import { LUNG_BORDER, LUNG_SLIDING } from '../anatomy/organs/lungBorder';
import { CLAVICLE, RIBCAGE, SCAPULA } from '../anatomy/organs/ribcage';
import { SPINE } from '../anatomy/organs/spine';
import { LUNG_APEX } from '../anatomy/organs/lungApex';
import { SUPRACLAVICULAR } from '../anatomy/organs/supraclavicular';
import { SCAPULAR_LINE, THORAX_LINES } from '../anatomy/thoraxLines';
import { COVERAGE } from '../app/coverage';
import { TORSO } from '../anatomy/scene';
import { HANDS } from '../anatomy/hands';
import { AIRLESS_LUNG, COSTAL_CARTILAGE, SPLENIC_TEXTURE, PLEURAL_FLUID } from '../anatomy/tissues';
import { LUNG_FILL } from '../anatomy/organs/lungFill';
import { LUNG_FILL_BAKE } from '../anatomy/organs/lungFillBake';
import { BRONCHOGRAM } from '../anatomy/organs/bronchogram';
import { LUNG_SURFACE } from '../ultrasound/lungSurface';
import { LUNG_LESIONS } from '../physiology/lesionAeration';
import { BLUE_UPPER_POSE, SCAN_REACH } from '../probe/probe';
import { LUNG_PRESET, TGC_REFERENCE } from '../ultrasound/lungPreset';
import { BONE_TRANSMISSION } from '../ultrasound/boneTransmission';
import { NORMAL_CALIBRATION } from '../ultrasound/normalCalibration';
import { FACE_TEXTURE } from '../ultrasound/faceTexture';
import { PLEURA_TEXTURE } from '../ultrasound/pleuraTexture';
import { RECEIVER } from '../ultrasound/receiver';
import { FREQUENCY_COMPOUND } from '../ultrasound/frequencyCompound';
import { DIAPHRAGM_EXCURSION } from '../physiology/respiratory';
import { FIDELITY_BENCH } from '../measure/fidelity/parameters';
import { SUBPLEURAL_AERATION } from '../physiology/lungAeration';
import { HEMODYNAMICS } from '../physiology/hemodynamics';
import { TRUNK_POSTURE } from '../physiology/posture';
import { DYSPNEA_66 } from '../cases';
import { ARDS_52, EMPYEMA_47, FIBROSIS_74, PNEUMONIA_58, PNEUMOTHORAX_23 } from '../cases/lesions';
import { SUBPLEURAL_TRAPS } from '../anatomy/organs/subpleural';
import { B_LINES } from '../ultrasound/bLines';
import { B_LINE_DETECTOR } from '../measure/bLines';
import { LUNG_SOLID } from '../measure/lungSolid';
import { FLUID_CONTENT } from '../measure/fluidContent';
import { BREATH_CLIP } from '../measure/breathClip';
import { PLEURAL_SLIDING } from '../measure/pleuralSliding';
import { PLEURAL_FIBRIN } from '../anatomy/organs/pleuralFibrin';
import { BLUE_ACCURACY } from '../lus/blue';

/**
 * Todos los conjuntos de parámetros del modelo (decisión 4). `evidence.test.ts` comprueba sobre esta
 * lista que cada fuente existe en docs/REFERENCES.md y que lo estimado figura en
 * docs/APPROXIMATIONS.md; también que ningún `defineParameters(…)` del código quede fuera de ella.
 * Un conjunto nuevo se añade aquí en el mismo cambio que lo crea.
 */
export const PARAMETER_SETS: readonly ParameterSet[] = [
  TORSO,
  HANDS,
  RIBCAGE,
  CLAVICLE,
  SCAPULA,
  SPINE,
  LUNG_APEX,
  SUPRACLAVICULAR,
  THORAX_LINES,
  SCAPULAR_LINE,
  CHEST_WALL,
  LUNG_BORDER,
  LUNG_SLIDING,
  HEART,
  LUNG_PULSE,
  LIVER,
  SPLEEN,
  KIDNEY,
  STOMACH,
  HILUM_VESSELS,
  LIVER_BRANCHES,
  LIVER_VESSELS,
  COLON,
  COSTAL_CARTILAGE,
  BLUE_UPPER_POSE,
  SCAN_REACH,
  START_POINT_POSES,
  MEASUREMENT_VIEW_POSES,
  POSTERIOR_START_POSES,
  LUNG_PRESET,
  TGC_REFERENCE,
  BONE_TRANSMISSION,
  NORMAL_CALIBRATION,
  PLEURA_TEXTURE,
  FACE_TEXTURE,
  RECEIVER,
  FREQUENCY_COMPOUND,
  DIAPHRAGM_EXCURSION,
  RESPIRATORY_WALL,
  FIDELITY_BENCH,
  COVERAGE,
  OPERATOR_HAND,
  SUBPLEURAL_AERATION,
  SUBPLEURAL_TRAPS,
  B_LINES,
  B_LINE_DETECTOR,
  LUNG_SOLID,
  FLUID_CONTENT,
  BREATH_CLIP,
  PLEURAL_SLIDING,
  PLEURAL_FIBRIN,
  BLUE_ACCURACY,
  LUNG_LESIONS,
  LUNG_FILL,
  LUNG_FILL_BAKE,
  BRONCHOGRAM,
  LUNG_SURFACE,
  AIRLESS_LUNG,
  SPLENIC_TEXTURE,
  PLEURAL_FLUID,
  HEMODYNAMICS,
  TRUNK_POSTURE,
  DYSPNEA_66,
  PNEUMONIA_58,
  FIBROSIS_74,
  PNEUMOTHORAX_23,
  EMPYEMA_47,
  ARDS_52,
];
