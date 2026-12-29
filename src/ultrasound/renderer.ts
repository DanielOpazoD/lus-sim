import type { AnatomyScene } from '../anatomy/scene';
import { TISSUES, TISSUE_COUNT } from '../anatomy/tissues';
import { transmissionAlphaDbPerCm } from './boneTransmission';
import type { PhysiologySample } from '../physiology/engine';
import type { RespiratoryPattern } from '../physiology/patientState';
import type { ProbeCompression } from '../anatomy/compression';
import { contactCoupling } from '../probe/contact';
import type { Vec3 } from '../core/vec3';
import { lineAngle, type PatientPosition, type ProbeFrame, type ProbePose, type Transducer } from '../probe/probe';
import type { TransducerProfile } from './transducerProfile';
import { beamToPixel, pixelToBeam, sectorLayout, type SectorLayout } from './sectorGeometry';
import { GREY_CURVE, GREY_KNEE } from './greyMap';
import { AXIAL_SIGMA_MM } from './beamModel';
import { ANCHOR_SALT_STEP, ElevationAnchor } from './speckleField';
import { FACE_DIFFUSE } from './faceTexture';
import { IFACE_K_DB, interfaceUniforms } from './interfaceEcho';
import { INTERFACES, Interface } from '../anatomy/interfaces';
import {
  GLProgram,
  bindTarget,
  bindTargetFor,
  createTarget,
  createTexture,
  deleteTarget,
  drawFullscreen,
  setActiveOutputs,
  texture3d,
  type RenderTarget,
  type TargetFormat,
} from './gl';
import type { HeartBakeJob } from './heartBake';
import { GpuPassTimer, summarizeGpuTimings, type GpuFrameTimings } from './gpuTimer';
import { RECEIVER_NOISE } from './receiver';
import { SUB_BAND_GAIN, SUB_BANDS, subBandPhase } from './frequencyCompound';
import { ELEV_SIGMA0_MM, HAZE_STILL, PLEURA_RT } from './pleura';
import { CLUTTER, clutterParams, type ClutterParams } from './clutter';
import { harmonicNearUniform, noiseGain, transientGain } from './harmonic';
import { boneCoherence } from './aperture';
import { bmodeBeam } from './transducerProfile';
import { FRAME_PASSES, type PassId } from './passGraph';
import { CompoundRing, compoundActive, lookTheta, type CompoundLook } from './compound';
import { CINE_FRAMES, CineRing, persistenceReplay, snapshotAcquisition, type AcquisitionState } from './cine';
import { M_COLUMNS, M_SAMPLES, MColumnRing, mLineU } from './mmode';
import { lookWavenumber } from './steering';
import type { SegmentGrid } from './transmission';
import { LUNG_PRESET, TGC_REFERENCE } from './lungPreset';
import { COMPRESSION_BASE, SCENE_TEX_H, SCENE_TEX_W } from '../anatomy/gpu/anatomy.glsl';
import { RIB_TABLE_BASE } from '../anatomy/organs/ribcage';
import { CHEST_WALL_BASE } from '../anatomy/organs/chestWall';
import { LUNG_BORDER_BASE } from '../anatomy/organs/lungBorder';
import { HILUM_VESSEL_BASE, hilumVesselTable } from '../anatomy/organs/vessels';
import { SCENE_SAMPLERS, evaluateSceneUniforms, uploadSceneUniforms, type SceneUniformValues } from '../anatomy/gpu/sceneUniforms';
import { HEART_VOL_BASE, cardiacFailed, failCardiac, heartVolumeTable, type CardiacRuntime } from '../anatomy/organs/heart';
import { LUNG_FILL_BASE } from '../anatomy/organs/lungFill';
import { SUBPLEURAL_TABLE_BASE, SUBPLEURAL_TABLE_TEXELS } from '../anatomy/organs/subpleural';
import {
  FRAG_AXIAL,
  FRAG_BLIT,
  FRAG_COMPOUND,
  FRAG_LATERAL,
  FRAG_MEDIUM_CORE,
  FRAG_MEDIUM_CORE_STEERED,
  FRAG_MEDIUM_SIDES,
  FRAG_MEDIUM_SIDES_STEERED,
  FRAG_MLINE,
  FRAG_MSTRIP,
  FRAG_PERSIST,
  FRAG_RAWFIELD,
  FRAG_RAWFIELD_STEERED,
  FRAG_SCANCONVERT,
  FRAG_TISSUEMAP,
  FRAG_QUERY,
  FRAG_TRANS_HITS,
  FRAG_TRANS_PREFIX,
  FRAG_TRANS_PREFIX_STEERED,
  FRAG_TRANS_SEGMENTS,
  FRAG_TRANSMISSION,
  FRAG_TRANSMISSION_STEERED,
  TISSUE_VEC4,
  VERT,
} from './shaders/passes.glsl';

/** Ajustes del ecógrafo que afectan a la formación de imagen (guía §16). */
export interface BModeSettings {
  depthMm: number;
  focusMm: number;
  gainDb: number;
  tgcDb: readonly number[]; // 8 bandas
  dynamicRangeDb: number;
  persistence: number; // 0–0.8
  /**
   * Composición espacial (decisión 58): tres miradas (0, ±θ) intercaladas, una por cuadro, promediadas
   * en lineal. En VExUS solo se forma con el color apagado (`compoundActive`); lus-sim no tiene color.
   */
  compound: boolean;
  /** Armónica tisular (decisión 77, `harmonic.ts`): emisión a 1,75 MHz e imagen con el armónico de 3,5 MHz. */
  harmonic: boolean;
}

/** Imagen mostrada leída de la GPU (`readDisplay`): gris 0–255, fila 0 arriba. */
export interface DisplayFrame {
  width: number;
  height: number;
  gray: Uint8Array;
}

/**
 * Preajuste del equipo (lus-sim, decisión 12): el pulmonar del consenso de 2026 (`lungPreset.ts`, con su evidencia),
 * no el abdominal de VExUS (180 mm, foco a 90, persistencia 0,35 y composición encendida). Un solo foco en la pleura,
 * armónica y composición apagadas, persistencia 0 (el promediado temporal emborrona el deslizamiento), 12 cm de
 * profundidad con la convexa y la compensación nominal creciente con la profundidad (`nominalTgcDbPerCm`) con la TGC
 * del usuario en su posición neutra. El rango dinámico es el de VExUS (70 dB, su decisión 53): el consenso no lo fija.
 */
export const DEFAULT_BMODE: BModeSettings = {
  depthMm: LUNG_PRESET.params.depthMm.value,
  focusMm: LUNG_PRESET.params.focusMm.value,
  gainDb: LUNG_PRESET.params.gainDb.value,
  tgcDb: [0, 0, 0, 0, 0, 0, 0, 0],
  dynamicRangeDb: 70,
  persistence: LUNG_PRESET.params.persistence.value,
  compound: false,
  harmonic: false,
};

/**
 * Nivel de referencia de la presentación (dB): el de VExUS (su decisión 53), que con 0 dB de ganancia, 70 dB de rango y su curva
 * (c 3,5, sin codo) deja un dispersor de retrodispersión 1 a media escala (su hígado, mediana ≈ 100 de gris). lus-sim conserva el
 * nivel; el gris lo ponen el mapa (`greyMap.ts`) y la ganancia del preajuste pulmonar (`lungPreset.ts`).
 */
export const DISPLAY_REF_DB = -33;

/**
 * Compensación nominal del equipo (dB/cm de ida y vuelta): la atenuación del tejido de referencia a la frecuencia B
 * efectiva (MHz). La suma la pasada de escaneo (`uNominalTgcDbPerCm`) y el banco de fidelidad la aplica a la
 * envolvente. lus-sim (decisión 12): el tejido de referencia es el blando de la pared torácica con la pendiente de
 * TGC de referencia de la base, 0,5 dB/cm/MHz (`TGC_REFERENCE`, Ostras 2023), no el hígado de VExUS (0,601).
 */
export function nominalTgcDbPerCm(fMHz: number): number {
  return 2 * TGC_REFERENCE.params.alphaDbPerCmMHz.value * fMHz;
}

/** Margen del sector en el lienzo de imagen (px); el corte usa el mismo módulo con su propio margen. */
export const DISPLAY_MARGIN_PX = 8;
/**
 * Techo de la compensación nominal + TGC (dB): ganancia máxima del amplificador. Con
 * 3 dB/cm de ida y vuelta (hígado a 2,5 MHz) compensa por completo hasta ~17 cm; más allá la
 * imagen se oscurece y el ruido gana, como en un convexo real al límite de penetración. lus-sim (decisión 12): con la
 * compensación de la pared torácica (2,5 dB/cm a 2,5 MHz) el techo llega a 20 cm, más que la profundidad del preajuste.
 */
const TGC_CAP_DB = 50;

/**
 * Nivel en la pantalla (dB sobre el blanco nominal; ≤ −rango dinámico es negro) de una envolvente de `envDb` (dB re 1) a la
 * profundidad r (mm): la cuenta de `displayGrey` de la pasada de escaneo antes del mapa de grises, que comprime los niveles altos
 * en vez de recortarlos (`greyMap.ts`): 0 dB no satura (la TGC del
 * usuario interpolada en sus 8 bandas, la compensación nominal a la frecuencia B `fMHz` con su techo, la ganancia y
 * `DISPLAY_REF_DB`). lus-sim (ciclo 1): la e2e de la sombra costal juzga con él lo que se ve.
 */
export function displayLevelDb(envDb: number, r: number, b: Pick<BModeSettings, 'depthMm' | 'gainDb' | 'tgcDb'>, fMHz: number): number {
  const x = Math.min(Math.max(r / b.depthMm, 0), 0.9999) * 7;
  const i = Math.floor(x);
  const tgc = b.tgcDb[i] + (b.tgcDb[i + 1] - b.tgcDb[i]) * (x - i);
  const comp = Math.min(TGC_CAP_DB, tgc + nominalTgcDbPerCm(fMHz) * (r / 10));
  return envDb + b.gainDb + comp + DISPLAY_REF_DB;
}
const FINE_DEPTH = 1024;
/** Muestras gruesas en profundidad de la transmisión (pasada A). */
export const COARSE_DEPTH = 160;
const MAP_W = 96;
const MAP_H = 128;

/** Sin color (lus-sim): la regla de actividad de la composición (`compoundActive`) lo recibe apagado. */
const NO_COLOR = { enabled: false } as const;

export interface FrameInputs {
  sample: PhysiologySample;
  frame: ProbeFrame;
  pose: ProbePose;
  /** Simulator siempre lo declara; las llamadas directas de bancos antiguos asumen respiración tranquila. */
  respiratoryPattern?: RespiratoryPattern;
  /** La posición del paciente (lus-sim, decisión 33); las llamadas directas de los bancos, en supino. */
  position?: PatientPosition;
  /** Lo que la mano del operador movió la sonda (mm, mundo; lus-sim, decisión 39): se guarda con la adquisición. */
  operatorMm?: Vec3;
  /**
   * Contacto de la sonda del cuadro (decisión 63, `probe/contact.ts`): la compresión del tejido (uniforms
   * `uComp*`, la misma que la CPU en `AnatomyQuery`) y el acoplamiento por línea.
   */
  compression: ProbeCompression;
  transducer: Transducer;
  bmode: BModeSettings;
  seed: number;
  /** Modo M (decisión 80): ángulo de la línea M, que el cuadro copia a la franja; sin él, nada. */
  mline?: number;
  /**
   * Modo M a la cadencia del reloj (decisión 54): los instantes de la fisiología entre el cuadro anterior y este (t < el de
   * `sample`, en orden). Para cada uno, las pasadas B–K se repiten solo en la banda de la línea M y la franja recibe su
   * columna; la transmisión (A0–A) es la del cuadro. Sin `mline`, se ignoran.
   */
  mSamples?: readonly PhysiologySample[];
}

/**
 * Cuadro del cine (decisión 80): su instante y los ajustes con que se formó y se mostró (instantánea inmutable
 * del equipo). lus-sim: sin el cuadro de color.
 */
export interface CineFrame {
  t: number;
  /** Cuadro dibujado (`frameCount`): entre dos guardados puede haber varios, y la persistencia los pesa todos. */
  n: number;
  bmode: BModeSettings;
  /** La misma pose, marco efectivo y respiración de la envolvente guardada. */
  acquisition: AcquisitionState;
}

/**
 * Repetición de una pasada dentro del cuadro, solo para medir su coste (`frameCostMs`; la aplicación no
 * la pasa nunca): tras dibujar la pasada se emite su mismo dibujo `times` veces más, con el programa,
 * los uniforms y las texturas que dejó puestos, en destinos de prueba con el tamaño y los formatos de su
 * salida, alternando dos: cada repetición es su propio pase de render, que una GPU de teselas no puede
 * descartar (ver `drawRepeats`). La salida real no se toca, así que el cuadro no cambia; el coste de la
 * pasada sale por diferencia del tiempo de pared, también en Metal, donde el temporizador no separa las
 * pasadas (decisión 47).
 */
export interface PassRepeat {
  pass: PassId;
  times: number;
}

/**
 * Resultado de `queryPoints`: tejido, índice de tubo (−1 sin vaso), velocidad de la sangre (mm/s), la
 * cara de interfaz que dibuja cada punto y su distancia (`Cls.iface`, `Cls.ifd`; decisión 57) y, si se
 * pidió, el gradiente de esa cara que usa el eco (`faceGradient`, marco material): la normal unitaria
 * (xyz por punto) y su norma (con la que el eco pasa `ifd` a distancia por la normal). lus-sim: el tórax no
 * tiene tubos (vaso −1 y velocidad 0 en todos los puntos); los campos conservan la forma de VExUS.
 */
export interface GpuPointQuery {
  tissue: Int32Array;
  vessel: Int32Array;
  velocity: Float32Array;
  iface: Int32Array;
  ifd: Float32Array;
  /** Distancia al borde del tejido (`c.bd`, la que funde los bordes en la pasada B); lus-sim (decisión 12). */
  bd: Float32Array;
  normal?: Float32Array;
  gradNorm?: Float32Array;
  /** lus-sim (decisión 32), si se pidió: el punto del pulmón antes del latido menos el material (xyz por punto, mm). */
  lungPulse?: Float32Array;
  /**
   * lus-sim (decisión 51), si se pidió (`trapTauMm`): `bLineField` en cada punto tomado como la pleura de su línea, a la
   * profundidad aparente τ de cada uno: (re, im, ρ, trampas) por punto. Entonces `velocity` e `iface` no valen.
   */
  bLines?: Float32Array;
}

/** Envolvente detectada leída de la GPU (solo pruebas): `data[muestra · lines + línea]`. */
export interface EnvelopeRead {
  lines: number;
  samples: number;
  data: Float32Array;
}

/**
 * Transmisión de la pasada A de una mirada (solo pruebas, `readTransmission`), por línea × profundidad
 * gruesa (fila k a (k + 0,5)·profundidad/COARSE_DEPTH): la de un solo rayo, la de la apertura y la
 * profundidad del espejo (−1 sin espejo hasta esa fila). En una mirada dirigida (decisión 58) son las de su
 * camino, que llega a la celda de la rejilla común: el espejo, en mm a lo largo del camino, y además el
 * prefijo de A2 (dB) y el primer gas del camino.
 */
export interface TransmissionRead {
  lines: number;
  samples: number;
  single: Float32Array;
  aperture: Float32Array;
  mirrorHit: Float32Array;
  /** Mirada (índice del anillo) y su θ (rad). */
  look: number;
  theta: number;
  prefixDb?: Float32Array;
  sGas?: Float32Array;
  /**
   * lus-sim (decisión 20), solo en la mirada 0: la transmisión con que la pasada B dibuja cada muestra (A o2.z: bajo la
   * pleura registrada, la de su fila tope), la que atenúa el pedestal de lóbulos laterales en sombra en la pasada D.
   */
  drawn?: Float32Array;
}

/** Composición espacial tras el último cuadro (`compoundState`, decisión 58). */
export interface CompoundState {
  /** Regla de actividad del último cuadro (`compoundActive`). */
  active: boolean;
  /** Mirada que formó el último cuadro (índice del anillo; la 0 es la mirada 0) y su θ (rad). */
  look: number;
  theta: number;
  /** Ranuras válidas del anillo y cuántas. */
  valid: readonly boolean[];
  validCount: number;
  /** Reinicios del anillo contados desde la creación del renderizador. */
  resets: number;
}

/**
 * Los dos programas de una pasada con miradas (A2, A, B0, B1 y B; decisión 58), de una sola fuente: el de la mirada 0
 * (θ = 0; el de antes de la composición, sin nada de la dirigida) y el de las miradas ±θ. Se elige uno por
 * cuadro (`lookProgram`). Con uno solo y la rama dirigida detrás de `uSteer.x != 0`, B costaba ~2 ms más
 * por cuadro en el M4 aun con el compuesto apagado.
 */
interface LookPrograms {
  look0: GLProgram;
  steered: GLProgram;
}

/**
 * Barrido de calibración y descomposición de la neblina (solo pruebas): K de las caras, σz de la pleura parietal, R_t de la
 * serie y los pesos de las partes del pulmón bajo la pleura (espejo, directa, deslizamiento, línea pleural con sus réplicas).
 */
export interface CalibrationOverride {
  kDb?: number;
  pleuraSigmaZMm?: number;
  pleuraRt?: number;
  seriesParts?: readonly [number, number, number, number];
  /** Codo del mapa de grises: 1, el recorte duro (la ganancia es entonces afín en el gris, como piden las autopruebas del banco). */
  greyKnee?: number;
  /** Parte quieta de la neblina (decisión 89). */
  hazeStill?: number;
  /** Parte difusa del eco de las caras (η, decisión 89); 0, las caras lisas de antes. */
  faceDiffuse?: number;
}

export class UltrasoundRenderer {
  readonly gl: WebGL2RenderingContext;
  private pTransHits: GLProgram;
  private pTransSeg: GLProgram;
  private pTransPre: LookPrograms;
  private pTrans: LookPrograms;
  /** El medio de la imagen (`medium.ts`): el plano central (B0) y los de elevación (B1), que completan lo que lee B. */
  private pMediumCore: LookPrograms;
  private pMediumSides: LookPrograms;
  private pRaw: LookPrograms;
  private pAxial: GLProgram;
  private pLateral: GLProgram;
  private pCompound: GLProgram;
  private pScan: GLProgram;
  private pPersist: GLProgram;
  private pBlit: GLProgram;
  private pMap: GLProgram;
  private pMLine: GLProgram;
  private pMStrip: GLProgram;
  private pQuery: GLProgram | null = null;
  /** Tiempo de GPU por pasada (asíncrono; null sin la extensión). */
  private readonly timer: GpuPassTimer<PassId>;
  private sceneValues: SceneUniformValues = [];
  private sceneValuesFor: FrameInputs['sample'] | null = null;
  private sceneValuesCompression: ProbeCompression | null = null;
  private tMap: RenderTarget;
  private mapPixels = new Uint8Array(0);
  private mapPbo: WebGLBuffer | null = null;
  private mapPending: { sync: WebGLSync; pbo: WebGLBuffer } | null = null;
  private mapLast: { width: number; height: number; tissue: Uint8Array; vessel: Int8Array } | null = null;
  /** Pasada A en cuatro etapas (decisión 54): impactos por línea, segmentos, suma y apertura. */
  private tHits: RenderTarget;
  private tSeg: RenderTarget;
  private tPre: RenderTarget;
  private tTrans: RenderTarget;
  private tMediumCore: RenderTarget;
  private tMedium: RenderTarget;
  private tRaw: RenderTarget;
  private tAxial: RenderTarget;
  /**
   * Anillo de miradas (decisión 58): la envolvente de D de cada mirada, en su ranura; K compone las válidas
   * en `tEnv`, la que convierte G.
   */
  private readonly tEnvLooks: RenderTarget[];
  private tEnv: RenderTarget;
  private tScan: RenderTarget | null = null;
  private tPersist: [RenderTarget, RenderTarget] | null = null;
  private persistIndex = 0;
  /**
   * Destinos de prueba de `PassRepeat`, dos por pasada. Solo existen si se ha pedido medir con
   * repeticiones (`frameCostMs`); `dispose` los libera.
   */
  private repeatTargets = new Map<PassId, [RenderTarget, RenderTarget]>();
  private couplingTex: WebGLTexture;
  /** Ecos parásitos del último cuadro (lus-sim, decisión 20: la paridad de la pasada D). */
  private lastClutter: ClutterParams | null = null;
  private couplingData: Float32Array;
  private frameCount = 0;
  /** Adquisición intercalada de la composición espacial (decisión 58): una mirada por cuadro. */
  private readonly ring: CompoundRing;
  /** Mirada del último cuadro (null antes del primero) y la regla de actividad con que se formó. */
  private look: CompoundLook | null = null;
  private lookActive = false;
  /** Número de onda de ida y vuelta de la fase de mirada (4π/λ, rad/mm). */
  private readonly k2: number;
  /** Ancla del medio de dispersores (decisión 55): fija con la sonda, se renueva con giros grandes. */
  private readonly speckleAnchor = new ElevationAnchor();
  /** El ancla del moteado de este cuadro (decisión 54): una por cuadro, compartida por B y por las columnas M. */
  private frameAnchor: ReturnType<ElevationAnchor['update']> | null = null;
  /** Fracción de cuadro del paso intermedio que se dibuja (0 en las pasadas del cuadro): sal del ruido del receptor. */
  private substepSalt = 0;
  private lastAnchorWeight = 1;
  /** Peso del fundido del ancla en el último cuadro (1 fuera del fundido). Solo pruebas. */
  get speckleAnchorWeight(): number {
    return this.lastAnchorWeight;
  }
  /** Textura de datos de la escena (decisión 24): en lus-sim, solo la tabla de la compresión de la sonda. */
  private sceneTex: WebGLTexture;
  /**
   * lus-sim (decisión 49): el volumen del corazón de EchoTwin (RG8UI 3D), horneado en la GPU con su GLSL cuando el corazón llega
   * (`bakeHeart`); 1 × 1 × 1 vacío hasta entonces. `heartBaked`, el corazón horneado; `heartBake`, el que se hornea.
   */
  private heartVol: WebGLTexture;
  private heartBaked: CardiacRuntime | null = null;
  private heartBake: HeartBake | null = null;
  /** ¿Se hornea un volumen del corazón? (el bucle de la aplicación no dibuja mientras tanto) */
  get heartBaking(): boolean {
    return this.heartBake !== null && !this.heartBake.beat;
  }
  /** Tiempo (ms) del último horneado del latido (fase 2 del corazón). */
  heartBeatMs = 0;
  /** Las capas del volumen con la línea de tiempo del latido, y de qué corazón (fase 2): las escenas nuevas las toman de aquí. */
  heartBeatLayers: { c: CardiacRuntime; k0: number; k1: number } | null = null;
  /** Tiempo (ms) del último horneado del corazón, de que se pide a que su última valla se cumple (con la compilación). */
  heartBakeMs = 0;
  private sceneData = new Float32Array(SCENE_TEX_W * SCENE_TEX_H * 4);
  /** Versión de la aireación subpleural de la escena que está en la textura (decisión 51). */
  private subpleuralVersion = -1;
  /** Lo mismo del líquido pleural y el pulmón sin aire (`organs/lungFill.ts`), en las filas que siguen a las de la aireación. */
  private lungFillVersion = -1;
  /** Tablas por tejido de 4 en 4 (`TISSUE_VEC4` vec4; el relleno tras el último tejido queda a 0). */
  private alpha = new Float32Array(TISSUE_VEC4 * 4);
  private back = new Float32Array(TISSUE_VEC4 * 4);
  private clump = new Float32Array(TISSUE_VEC4 * 4);
  private flags = new Float32Array(TISSUE_VEC4 * 4);
  /** Número de onda del perfil (2π/λ, 1/mm) y un vec4 por cara de interfaz (decisión 57). */
  private readonly ifaceK0: number;
  private ifaceUniforms: Float32Array;
  /** Fase del espejo de tejido, separada del eco directo para el control liso del banco. */
  private mirrorPhase: number;
  /** R_t de la serie de la pleura (uPleuraRt): `PLEURA_RT`, salvo el barrido de calibración (`calibrationOverride`). */
  private pleuraRt = PLEURA_RT;
  /** Contrafactuales de una adquisición de banco. No se exponen como ajustes del equipo. */
  private replicaMode: 'projected' | 'unprojected' | 'off' = 'projected';
  private receiveWall = true;
  /** Pesos de las partes del pulmón bajo la pleura (espejo, directa, deslizamiento, línea pleural y réplicas): 1 salvo en la descomposición de la neblina (`calibrationOverride`). */
  private seriesParts: [number, number, number, number] = [1, 1, 1, 1];
  private hazeStill = HAZE_STILL;
  private faceDiffuse = FACE_DIFFUSE;
  /** K, σz de la pleura y R_t vigentes (los del registro, o los del barrido de calibración): los lee el banco de fidelidad. */
  private calib = {
    kDb: IFACE_K_DB,
    pleuraSigmaZMm: INTERFACES[Interface.PleuraWall].roughnessMm,
    pleuraRt: PLEURA_RT,
    greyKnee: GREY_KNEE,
  };
  /** Geometría de presentación del último cuadro (px). */
  display: SectorLayout = { apexX: 0, apexY: 0, scale: 1, width: 1, height: 1 };
  /**
   * Cine (decisión 80): anillo de cuadros en la GPU antes de la conversión de barrido, en una textura de capas
   * que se crea con el primer cuadro: la envolvente compuesta (R16F). lus-sim: sin el campo de color.
   */
  private readonly cine = new CineRing<CineFrame>();
  private cineEnv: WebGLTexture | null = null;
  private cineFbo: WebGLFramebuffer | null = null;
  /** Último cuadro dibujado en vivo y si la historia de la persistencia es aún la suya (tamaño del lienzo). */
  private lastFrame: CineFrame | null = null;
  private liveValid = false;
  /** Cuadro del cine en pantalla (índice y tamaño del lienzo): null en vivo. */
  private cineShown: { index: number; w: number; h: number } | null = null;
  /** Destino que muestra la pantalla (el que lee `readDisplay`). */
  private presented: RenderTarget | null = null;
  /** `tEnv` tiene aún el último cuadro en vivo (el cine no lo ha reescrito). */
  private envIsLive = false;
  /**
   * Modo M (decisión 80): la franja en la GPU, un anillo de columnas (R8, ranura × fila) con sus instantes, y la
   * ranura de cada píxel de la franja en pantalla (R32F, se sube en cada dibujo).
   */
  readonly mStrip = new MColumnRing();
  private tMStrip: RenderTarget | null = null;
  private mSlots = new Float32Array(0);
  private mSlotsTex: WebGLTexture | null = null;

  /** Número de líneas del sector (viene del transductor; fija el ancho de las texturas). */
  readonly lines: number;

  /** Escena que se dibuja; `setScene` la cambia sin recompilar los programas. */
  get scene(): AnatomyScene {
    return this.currentScene;
  }

  /**
   * Barrido de calibración (solo pruebas): K de las caras, σz de la pleura parietal y R_t de la serie, en lugar de los del
   * registro; `null` vuelve a ellos. La siguiente pasada B ya los usa.
   */
  calibrationOverride(o: CalibrationOverride | null): void {
    this.seriesParts = o?.seriesParts ? [...o.seriesParts] : [1, 1, 1, 1];
    this.hazeStill = o?.hazeStill ?? HAZE_STILL;
    this.faceDiffuse = o?.faceDiffuse ?? FACE_DIFFUSE;
    this.ifaceUniforms = interfaceUniforms(this.ifaceK0, o?.kDb ?? IFACE_K_DB);
    if (o?.pleuraSigmaZMm !== undefined) this.ifaceUniforms[4 * Interface.PleuraWall + 1] = 2 * this.ifaceK0 * o.pleuraSigmaZMm;
    this.pleuraRt = o?.pleuraRt ?? PLEURA_RT;
    this.calib = {
      kDb: o?.kDb ?? IFACE_K_DB,
      pleuraSigmaZMm: o?.pleuraSigmaZMm ?? INTERFACES[Interface.PleuraWall].roughnessMm,
      pleuraRt: this.pleuraRt,
      greyKnee: o?.greyKnee ?? GREY_KNEE,
    };
  }

  /** K, σz de la pleura, R_t y el codo de grises con que se dibuja (los del registro salvo en el barrido de calibración). */
  get calibration(): { kDb: number; pleuraSigmaZMm: number; pleuraRt: number; greyKnee: number } {
    return { ...this.calib };
  }

  constructor(
    readonly canvas: HTMLCanvasElement,
    private currentScene: AnatomyScene,
    readonly profile: TransducerProfile,
  ) {
    this.lines = profile.geometry.lines;
    this.ring = new CompoundRing(profile.compound);
    this.k2 = lookWavenumber(profile.beam);
    this.ifaceK0 = (2 * Math.PI) / profile.beam.lambdaMm;
    this.ifaceUniforms = interfaceUniforms(this.ifaceK0);
    this.mirrorPhase = this.ifaceUniforms[4 * Interface.PleuraWall + 1];
    const LINES = this.lines;
    this.couplingData = new Float32Array(LINES);
    const gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL2 no disponible');
    this.gl = gl;
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('EXT_color_buffer_float no disponible');
    // lus-sim (decisión 12): las texturas float32 de las pasadas se muestrean con filtro lineal; sin la extensión el
    // muestreo devuelve 0 y la imagen sale negra sin ningún error de WebGL (lo halló la revisión): mejor decirlo
    if (!gl.getExtension('OES_texture_float_linear')) throw new Error('OES_texture_float_linear no disponible');
    // compilación en hilos de fondo del navegador (opcional; sin ella, el mismo lote en serie): se pide antes
    // de compilar, y `linkAll` encarga todos los programas antes de comprobar ninguno (decisión 58)
    gl.getExtension('KHR_parallel_shader_compile');
    this.timer = new GpuPassTimer<PassId>(gl);
    const p = GLProgram.linkAll(gl, VERT, {
      transmissionHits: FRAG_TRANS_HITS,
      transmissionSegments: FRAG_TRANS_SEGMENTS,
      transmissionPrefix: FRAG_TRANS_PREFIX,
      transmissionPrefixSteered: FRAG_TRANS_PREFIX_STEERED,
      transmission: FRAG_TRANSMISSION,
      transmissionSteered: FRAG_TRANSMISSION_STEERED,
      mediumCore: FRAG_MEDIUM_CORE,
      mediumCoreSteered: FRAG_MEDIUM_CORE_STEERED,
      mediumSides: FRAG_MEDIUM_SIDES,
      mediumSidesSteered: FRAG_MEDIUM_SIDES_STEERED,
      rawfield: FRAG_RAWFIELD,
      rawfieldSteered: FRAG_RAWFIELD_STEERED,
      axial: FRAG_AXIAL,
      lateral: FRAG_LATERAL,
      compound: FRAG_COMPOUND,
      scanconvert: FRAG_SCANCONVERT,
      persist: FRAG_PERSIST,
      blit: FRAG_BLIT,
      tissuemap: FRAG_TISSUEMAP,
      mline: FRAG_MLINE,
      mstrip: FRAG_MSTRIP,
    });
    this.pTransHits = p.transmissionHits;
    this.pTransSeg = p.transmissionSegments;
    this.pTransPre = { look0: p.transmissionPrefix, steered: p.transmissionPrefixSteered };
    this.pTrans = { look0: p.transmission, steered: p.transmissionSteered };
    this.pMediumCore = { look0: p.mediumCore, steered: p.mediumCoreSteered };
    this.pMediumSides = { look0: p.mediumSides, steered: p.mediumSidesSteered };
    this.pRaw = { look0: p.rawfield, steered: p.rawfieldSteered };
    this.pAxial = p.axial;
    this.pLateral = p.lateral;
    this.pCompound = p.compound;
    this.pScan = p.scanconvert;
    this.pPersist = p.persist;
    this.pBlit = p.blit;
    this.pMap = p.tissuemap;
    this.pMLine = p.mline;
    this.pMStrip = p.mstrip;
    const f = { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, filter: gl.LINEAR };
    const f2 = { internal: gl.RG32F, format: gl.RG, type: gl.FLOAT, filter: gl.LINEAR };
    const f1 = { internal: gl.R32F, format: gl.RED, type: gl.FLOAT, filter: gl.LINEAR };
    // impactos y segmentos se leen con texelFetch (NEAREST: nunca interpolar profundidades de impacto);
    // la transmisión final: 0 = (ida y vuelta con apertura, impactos), 1 = (dirección, tipo de gas),
    // 2 = un solo rayo (el color y el PW de VExUS; aquí, el tope de la cortina en B), 3 = la mirada dirigida del cuadro (decisión 58; su .x se interpola
    // como la 0); la suma A2, además, el prefijo de esa mirada (2 y 3)
    const fn = { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, filter: gl.NEAREST };
    // A0: espejo e impactos (0 y 1) y la pleura parietal de cada línea (2, decisión 61), que lee la pasada B
    // (lus-sim, decisión 20: y 3, la entrada y la salida exactas de la costilla de cada línea, que leen A2 y A)
    this.tHits = createTarget(gl, LINES, 1, [fn, fn, fn, fn]);
    this.tSeg = createTarget(gl, LINES, COARSE_DEPTH, [fn]);
    this.tPre = createTarget(gl, LINES, COARSE_DEPTH, [fn, fn, fn, fn]);
    this.tTrans = createTarget(gl, LINES, COARSE_DEPTH, [f, fn, f, f]);
    // el medio, muestra a muestra: B1 y B lo leen con texelFetch en su propia celda (float32: nada se redondea por el camino)
    this.tMediumCore = createTarget(gl, LINES, FINE_DEPTH, [fn]);
    this.tMedium = createTarget(gl, LINES, FINE_DEPTH, [{ ...f2, filter: gl.NEAREST }]);
    this.tRaw = createTarget(gl, LINES, FINE_DEPTH, [f2]);
    // las cuatro subbandas de la recepción, dos campos complejos por textura (decisión 78)
    this.tAxial = createTarget(gl, LINES, FINE_DEPTH, [f, f]);
    // anillo de miradas: K las lee con texelFetch, en la misma celda
    const f1n = { internal: gl.R32F, format: gl.RED, type: gl.FLOAT, filter: gl.NEAREST };
    this.tEnvLooks = profile.compound.order.map(() => createTarget(gl, LINES, FINE_DEPTH, [f1n]));
    this.tEnv = createTarget(gl, LINES, FINE_DEPTH, [f1]);
    this.tMap = createTarget(gl, MAP_W, MAP_H, [{ internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.NEAREST }]);
    this.couplingTex = createTexture(gl, LINES, 1, gl.R32F, gl.RED, gl.FLOAT, gl.LINEAR);
    this.sceneTex = createTexture(gl, SCENE_TEX_W, SCENE_TEX_H, gl.RGBA32F, gl.RGBA, gl.FLOAT, gl.NEAREST);
    this.heartVol = texture3d(gl, 1, 1, 1, gl.RGBA16UI, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, new Uint16Array(4));
    this.uploadSceneStatic();
  }

  /**
   * Cambia de paciente conservando programas y destinos: los shaders no dependen de la escena
   * (solo sus uniforms y la textura de datos), así que el cambio de caso deja de recompilar
   * sus programas (con diez eran ≈ 200 ms con GPU y muchos segundos con SwiftShader). Se descarta todo lo
   * que pertenecía al paciente anterior: uniforms en caché, persistencia, mapa de tejidos, cine y
   * columnas del modo M en vuelo.
   */
  setScene(scene: AnatomyScene): void {
    const gl = this.gl;
    this.currentScene = scene;
    this.speckleAnchor.reset();
    // las miradas guardadas son de otro paciente: el siguiente cuadro reinicia el anillo con la mirada 0
    this.ring.invalidate();
    this.sceneValuesFor = null;
    this.sceneValuesCompression = null;
    this.sceneData.fill(0);
    this.uploadSceneStatic();
    if (this.mapPending) gl.deleteSync(this.mapPending.sync);
    this.mapPending = null;
    this.mapLast = null;
    this.cine.clear();
    this.lastFrame = null;
    this.liveValid = false;
    this.cineShown = null;
    this.mStrip.clear();
    if (this.tPersist)
      for (const t of this.tPersist) {
        bindTarget(gl, t);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /**
   * Libera programas, texturas, FBO y el PBO del mapa. Obligatorio al reconstruir tras una
   * pérdida de contexto o al cerrar: el canvas es el mismo y los recursos no liberados se
   * acumulan en la GPU. (El cambio de caso usa `setScene`.)
   */
  dispose(): void {
    const gl = this.gl;
    for (const p of [
      this.pTransHits,
      this.pTransSeg,
      ...[this.pTransPre, this.pTrans, this.pMediumCore, this.pMediumSides, this.pRaw].flatMap((l) => [l.look0, l.steered]),
      this.pAxial,
      this.pLateral,
      this.pCompound,
      this.pScan,
      this.pPersist,
      this.pBlit,
      this.pMap,
      this.pMLine,
      this.pMStrip,
    ])
      p.dispose();
    this.pQuery?.dispose();
    this.timer.dispose();
    const fixed = [this.tHits, this.tSeg, this.tPre, this.tTrans, this.tMediumCore, this.tMedium, this.tRaw, this.tAxial];
    for (const t of [...fixed, ...this.tEnvLooks, this.tEnv, this.tMap]) deleteTarget(gl, t);
    if (this.tScan) deleteTarget(gl, this.tScan);
    if (this.tPersist) for (const t of this.tPersist) deleteTarget(gl, t);
    gl.deleteTexture(this.couplingTex);
    gl.deleteTexture(this.sceneTex);
    this.endHeartBake(new HeartBakeAborted('renderizador cerrado'));
    gl.deleteTexture(this.heartVol);
    this.heartBaked = null;
    if (this.mapPending) gl.deleteSync(this.mapPending.sync);
    if (this.mapPbo) gl.deleteBuffer(this.mapPbo);
    this.mapPending = null;
    this.mapPbo = null;
    for (const pair of this.repeatTargets.values()) for (const t of pair) deleteTarget(gl, t);
    this.repeatTargets.clear();
    gl.deleteTexture(this.cineEnv);
    gl.deleteFramebuffer(this.cineFbo);
    this.cineEnv = this.cineFbo = null;
    this.cine.clear();
    if (this.tMStrip) deleteTarget(gl, this.tMStrip);
    gl.deleteTexture(this.mSlotsTex);
    this.tMStrip = this.mSlotsTex = null;
    this.mSlots = new Float32Array(0);
    this.mStrip.clear();
  }

  /**
   * Datos estáticos de la escena: la textura (en lus-sim, la tabla de las alturas costales de la parrilla, decisión 16, y
   * la de la compresión, que sube cada contacto nuevo) y las tablas por tejido.
   */
  private uploadSceneStatic(): void {
    const gl = this.gl;
    this.sceneData.set(this.currentScene.ribCage.table, RIB_TABLE_BASE * 4);
    this.sceneData.set(this.currentScene.chestWall.table, CHEST_WALL_BASE * 4);
    this.sceneData.set(this.currentScene.lungBorder.table, LUNG_BORDER_BASE * 4);
    this.sceneData.set(hilumVesselTable(this.currentScene.vessels, this.currentScene.vesselBounds), HILUM_VESSEL_BASE * 4);
    // lus-sim (decisión 49): la rejilla del volumen del corazón, solo si es el horneado (ceros sin él o mientras se hornea)
    const heart = this.currentScene.heart;
    this.sceneData.set(heartVolumeTable(heart.cardiac === this.heartBaked ? heart : { ...heart, cardiac: null }), HEART_VOL_BASE * 4);
    this.sceneData.set(this.currentScene.subpleural.table, SUBPLEURAL_TABLE_BASE * 4);
    this.subpleuralVersion = this.currentScene.subpleural.version;
    this.sceneData.set(this.currentScene.lungFill.fill.data, LUNG_FILL_BASE * 4);
    this.lungFillVersion = this.currentScene.lungFill.version;
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SCENE_TEX_W, SCENE_TEX_H, gl.RGBA, gl.FLOAT, this.sceneData);
    for (let i = 0; i < TISSUE_COUNT; i++) {
      // Frecuencia efectiva de penetración del perfil (banda baja por atenuación); lus-sim (decisión 20): el hueso, a la del
      // pulso que llega a la costilla
      this.alpha[i] = transmissionAlphaDbPerCm(i, this.profile.bEffectiveMHz);
      this.back[i] = TISSUES[i].backscatter;
      this.clump[i] = TISSUES[i].speckleClump ?? 0;
      this.flags[i] = TISSUES[i].gas ? 1 : TISSUES[i].bone ? 2 : 0;
    }
  }

  /**
   * Uniforms de la anatomía desde el esquema único (`anatomy/gpu/sceneUniforms.ts`): se evalúan una vez por
   * instante y se suben a cada programa; la textura de escena va aparte (unidad 6).
   */
  private setSceneUniforms(p: GLProgram, inputs: FrameInputs): void {
    if (this.sceneValuesFor !== inputs.sample || this.sceneValuesCompression !== inputs.compression) {
      this.sceneValues = evaluateSceneUniforms(this.currentScene, {
        sample: inputs.sample,
        compression: inputs.compression,
      });
      this.sceneValuesFor = inputs.sample;
      if (this.sceneValuesCompression !== inputs.compression) this.uploadCompressionTable(inputs.compression);
      this.sceneValuesCompression = inputs.compression;
    }
    this.uploadSubpleuralIfChanged();
    uploadSceneUniforms(p, this.sceneValues);
    p.tex('uSceneTex', SCENE_SAMPLERS.uSceneTex, this.sceneTex);
    // lus-sim (decisión 49): el volumen del corazón de EchoTwin (3D, a mano: `GLProgram.tex` liga texturas 2D)
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + SCENE_SAMPLERS.uHeartVol);
    gl.bindTexture(gl.TEXTURE_3D, this.heartVol);
    p.i('uHeartVol', SCENE_SAMPLERS.uHeartVol);
  }

  /**
   * El corazón de la escena cambió (decisión 49: llegó o se fue): la rejilla en la textura de escena y los uniforms del corazón (el
   * tapón, la esfera de la base). Las miradas guardadas eran de la escena de antes; el cine y una imagen congelada se conservan.
   */
  heartChanged(): void {
    this.sceneValuesFor = null;
    this.ring.invalidate();
    this.uploadSceneStatic();
  }

  /**
   * Hornea el volumen del corazón de EchoTwin `c` (decisión 49) sin parar la página de una vez: el horneado (`heartBake.ts`, en su
   * propio chunk, registrado con `registerHeartBaker`) da un paso en cada tarea, sin bloquear, y el volumen del renderizador se
   * cambia al terminar. Se cumple cuando el volumen está en uso; si falla, el corazón sale de la escena y no se reintenta
   * (`failCardiac`), y la promesa lo rechaza con su causa (quien lo pidió lo informa). `HeartBakeAborted` si se pidió otro corazón,
   * se perdió el contexto o se cerró el renderizador.
   */
  bakeHeart(c: CardiacRuntime): Promise<void> {
    if (c === this.heartBaked) return Promise.resolve();
    if (cardiacFailed(c)) return Promise.reject(new Error('heartBake: ya falló'));
    if (this.heartBake?.c === c) return this.heartBake.promise;
    this.endHeartBake(new HeartBakeAborted('otro corazón'));
    if (!heartBaker) return Promise.reject(new Error('heartBake: sin registrar'));
    let resolve!: () => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<void>((ok, ko) => {
      resolve = ok;
      reject = ko;
    });
    const b: HeartBake = {
      c,
      promise,
      resolve,
      reject,
      t0: performance.now(),
      job: heartBaker(this.gl, c),
      timer: null,
      beat: false,
      k0: 0,
      k1: 0,
    };
    this.heartBake = b;
    b.timer = setTimeout(() => this.stepHeartBake(b), 0);
    return promise;
  }

  /**
   * Fase 2 del corazón: hornea la línea de tiempo del latido de las capas k0 ≤ k < k1 del volumen de `c` (que ya debe estar), en el
   * mismo volumen y sin parar la página. Mientras la escena no tiene el latido (`Heart.beat`), la imagen lee la fase 0, que en esas
   * capas es su tejido en telediástole. Un fallo deja el corazón quieto (la promesa lo rechaza).
   */
  bakeHeartBeat(c: CardiacRuntime, k0: number, k1: number): Promise<void> {
    // otra escena del mismo corazón (se cambió de paciente a mitad): espera el latido que ya se está horneando
    const now = this.heartBake;
    if (now?.beat && now.c === c && now.k0 === k0 && now.k1 === k1) return now.promise;
    if (c !== this.heartBaked || !heartBaker || now) return Promise.reject(new Error('heartBake: el latido sin su volumen'));
    let resolve!: () => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<void>((ok, ko) => {
      resolve = ok;
      reject = ko;
    });
    const job = heartBaker(this.gl, c, { volume: this.heartVol, k0, k1 });
    const b: HeartBake = { c, promise, resolve, reject, t0: performance.now(), job, timer: null, beat: true, k0, k1 };
    this.heartBake = b;
    b.timer = setTimeout(() => this.stepHeartBake(b), 0);
    return promise;
  }

  private stepHeartBake(b: HeartBake): void {
    b.timer = null;
    if (this.heartBake !== b) return;
    if (this.gl.isContextLost()) return this.endHeartBake(new HeartBakeAborted('contexto perdido'));
    let done: boolean;
    try {
      done = b.job.step();
    } catch (e) {
      return this.failHeartBake(b, e);
    }
    if (!done) {
      b.timer = setTimeout(() => this.stepHeartBake(b), 0);
      return;
    }
    this.releaseHeartBake(b, false);
    if (b.beat) {
      // el latido, en el mismo volumen: lo pone en la escena quien lo pidió (`Heart.beat`)
      this.heartBeatMs = performance.now() - b.t0;
      this.heartBeatLayers = { c: b.c, k0: b.k0, k1: b.k1 };
      return b.resolve();
    }
    // el volumen está entero: pasa a ser el del renderizador y, si es el de la escena, la imagen lo ve desde el cuadro siguiente
    this.gl.deleteTexture(this.heartVol);
    this.heartVol = b.job.volume;
    this.heartBeatLayers = null;
    this.heartBaked = b.c;
    this.heartBakeMs = performance.now() - b.t0;
    if (this.currentScene.heart.cardiac === b.c) this.heartChanged();
    b.resolve();
  }

  /** El horneado falló: el corazón sale de la escena (la CPU, como la GPU, sin él) y no se reintenta. */
  private failHeartBake(b: HeartBake, e: unknown): void {
    this.releaseHeartBake(b, true);
    if (b.beat) return b.reject(e);
    const had = this.currentScene.heart.cardiac === b.c;
    failCardiac(this.currentScene.heart, b.c);
    if (had) this.heartChanged();
    b.reject(e);
  }

  /**
   * Las pruebas sin GPU (fase 2 del corazón): escribe en el volumen de `c` las capas k0 ≤ k < k1 con las palabras de la gemela TS
   * (RGBA16UI, `nx·ny` vóxeles por capa), en lugar de hornearlas: con SwiftShader el programa del latido no acaba de compilar.
   */
  writeHeartLayers(c: CardiacRuntime, k0: number, k1: number, words: Uint16Array): void {
    if (c !== this.heartBaked) throw new Error('heartBake: el latido sin su volumen');
    const gl = this.gl;
    const [nx, ny] = c.vol.dims;
    gl.bindTexture(gl.TEXTURE_3D, this.heartVol);
    gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, k0, nx, ny, k1 - k0, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, words);
  }

  /** Corta el horneado en curso (si hay) sin culpar al corazón: se puede volver a pedir. */
  private endHeartBake(reason: HeartBakeAborted): void {
    const b = this.heartBake;
    if (!b) return;
    this.releaseHeartBake(b, true);
    b.reject(reason);
  }

  private releaseHeartBake(b: HeartBake, dropVolume: boolean): void {
    if (b.timer !== null) clearTimeout(b.timer);
    b.timer = null;
    if (this.heartBake === b) this.heartBake = null;
    b.job.release(dropVolume);
  }

  /**
   * lus-sim (decisión 51): la aireación subpleural del paciente en la textura de escena, si cambió desde la última subida
   * (`AnatomyScene.setLungAeration`). Se suben solo las filas que la contienen; si cambiaron las lesiones, también las suyas
   * (`setLungLesions`), que van detrás hasta el final de la textura.
   */
  private uploadSubpleuralIfChanged(): void {
    const sp = this.currentScene.subpleural;
    if (sp.version === this.subpleuralVersion) return;
    this.subpleuralVersion = sp.version;
    this.sceneData.set(sp.table, SUBPLEURAL_TABLE_BASE * 4);
    const row0 = Math.floor(SUBPLEURAL_TABLE_BASE / SCENE_TEX_W);
    const lf = this.currentScene.lungFill;
    const filled = lf.version !== this.lungFillVersion;
    if (filled) this.sceneData.set(lf.fill.data, LUNG_FILL_BASE * 4);
    this.lungFillVersion = lf.version;
    const row1 = filled ? SCENE_TEX_H - 1 : Math.floor((SUBPLEURAL_TABLE_BASE + SUBPLEURAL_TABLE_TEXELS - 1) / SCENE_TEX_W);
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTex);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      row0,
      SCENE_TEX_W,
      row1 - row0 + 1,
      gl.RGBA,
      gl.FLOAT,
      this.sceneData.subarray(row0 * SCENE_TEX_W * 4, (row1 + 1) * SCENE_TEX_W * 4),
    );
  }

  /**
   * Tabla de la compresión de la sonda (decisión 63) en la textura de escena, desde COMPRESSION_BASE: un téxel por
   * nodo, (s₀, s_D, D, R). Se sube la fila entera que la contiene.
   */
  private uploadCompressionTable(k: ProbeCompression): void {
    k.nodes.forEach((n, i) => this.sceneData.set([n[0], n[1], n[2], k.radiusMm], (COMPRESSION_BASE + i) * 4));
    const row0 = Math.floor(COMPRESSION_BASE / SCENE_TEX_W);
    const row1 = Math.floor((COMPRESSION_BASE + k.nodes.length - 1) / SCENE_TEX_W);
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTex);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      row0,
      SCENE_TEX_W,
      row1 - row0 + 1,
      gl.RGBA,
      gl.FLOAT,
      this.sceneData.subarray(row0 * SCENE_TEX_W * 4, (row1 + 1) * SCENE_TEX_W * 4),
    );
  }

  private setBeamUniforms(p: GLProgram, inputs: FrameInputs): void {
    const fr = inputs.frame;
    const tr = inputs.transducer;
    p.v3('uFace', fr.face);
    p.v3('uAxial', fr.axial);
    p.v3('uLateral', fr.lateral);
    p.v3('uElev', fr.elevation);
    p.v3('uCurvC', fr.curvatureCenter);
    p.f('uCurvR', tr.curvatureRadius);
    p.f('uHalfSector', tr.halfSector);
    p.f('uDepth', inputs.bmode.depthMm);
    p.f('uLinesF', this.lines);
    p.tex('uCoupling', 7, this.couplingTex);
    p.v4v('uTissueAlpha4', this.alpha);
    p.v4v('uTissueBack4', this.back);
    p.v4v('uTissueFlag4', this.flags);
  }

  private updateCoupling(inputs: FrameInputs): void {
    const gl = this.gl;
    for (let i = 0; i < this.lines; i++) {
      const theta = lineAngle(i, inputs.transducer);
      this.couplingData[i] = contactCoupling(inputs.compression, theta);
    }
    gl.bindTexture(gl.TEXTURE_2D, this.couplingTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.lines, 1, gl.RED, gl.FLOAT, this.couplingData);
  }

  /** Acoplamiento medio del último cuadro (0–1), para la UI. */
  meanCoupling(): number {
    let s = 0;
    for (let i = 0; i < this.lines; i++) s += this.couplingData[i];
    return s / this.lines;
  }

  private ensureDisplayTargets(): void {
    const gl = this.gl;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (this.tScan && this.tScan.width === w && this.tScan.height === h) return;
    // liberar los destinos del tamaño anterior (antes se filtraban ~25 MB por redimensionado)
    if (this.tScan) deleteTarget(gl, this.tScan);
    if (this.tPersist) for (const t of this.tPersist) deleteTarget(gl, t);
    const f = { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR };
    this.tScan = createTarget(gl, w, h, [f]);
    this.tPersist = [createTarget(gl, w, h, [f]), createTarget(gl, w, h, [f])];
    // la historia de la persistencia (el cuadro congelado) se perdió con el tamaño anterior
    this.liveValid = false;
  }

  /**
   * Un cuadro de imagen. Pasadas, en orden (la nomenclatura A–H es la de
   * ARCHITECTURE.md y de `shaders/passes.glsl.ts`):
   *   A transmisión (marcha por rayos, atenuación, gas, hueso, espejo) →
   *   B campo complejo crudo (dispersores + eco de interfaz + ruido; el medio, en B0 y B1) →
   *   C convolución axial → D convolución lateral + envolvente →
   *   K composición espacial (media de las miradas del anillo; paso directo exacto con una) →
   *   G conversión de barrido + mapa de grises → persistencia → presentación. (E está reservada; F es el
   *   color de VExUS, que lus-sim no tiene; H es el mapa de tejidos de depuración, `tissueMap`.)
   * `repeat` (solo medida, ver `PassRepeat`) vuelve a dibujar una pasada dentro del cuadro; sin él no
   * cuesta nada.
   */
  render(inputs: FrameInputs, repeat?: PassRepeat): void {
    this.frameCount++;
    this.timer.poll();
    this.updateCoupling(inputs);
    // mirada de este cuadro (decisión 58): con el compuesto inactivo, siempre la 0
    const fr = inputs.frame;
    this.lookActive = compoundActive(inputs.bmode, NO_COLOR);
    this.look = this.ring.next({
      active: this.lookActive,
      harmonic: inputs.bmode.harmonic,
      depthMm: inputs.bmode.depthMm,
      focusMm: inputs.bmode.focusMm,
      lines: this.lines,
      face: fr.face,
      axial: fr.axial,
      elevation: fr.elevation,
    });
    // los destinos de prueba se crean antes de las pasadas: crear una textura cambia la de la unidad activa,
    // que la pasada ya habría dejado puesta para sus repeticiones
    const rep = repeat === undefined ? null : { ...repeat, targets: this.ensureRepeatTargets(repeat.pass) };
    // el ancla del moteado avanza una vez por cuadro (su fundido cuenta cuadros): las columnas M del cuadro la comparten
    this.frameAnchor = this.speckleAnchor.update(inputs.frame.face, inputs.frame.elevation);
    this.lastAnchorWeight = this.frameAnchor.w;
    for (const pass of FRAME_PASSES) {
      // decisión 54: con la transmisión del cuadro ya dibujada, las columnas M de los instantes intermedios, antes de que
      // las pasadas del cuadro dejen las texturas con su instante
      if (pass.id === 'mediumCore') this.mSubsteps(inputs);
      this.timer.begin(pass.id);
      this.passes[pass.id](inputs);
      if (rep !== null && rep.pass === pass.id) this.drawRepeats(pass.id, rep.targets, rep.times);
      this.timer.end();
    }
    this.afterFrame(inputs);
  }

  /**
   * Modo M a la cadencia del reloj (decisión 54): para cada instante intermedio del cuadro, las pasadas B, C, D y K solo en
   * la banda de líneas que la línea M necesita (su PSF lateral llega a ± `CLUTTER.lateralMaxLines`), con la escena de ese
   * instante y la transmisión del cuadro (la pared se mueve < 0,1 mm en 16 ms: menos que una muestra axial), y la copia de
   * su columna a la franja. Las texturas quedan escritas en la banda con el último instante; las pasadas del cuadro, que
   * siguen, las vuelven a escribir enteras.
   */
  private mSubsteps(inputs: FrameInputs): void {
    const theta = inputs.mline;
    const samples = inputs.mSamples;
    if (theta === undefined || !samples || samples.length === 0) return;
    const gl = this.gl;
    const u = mLineU(theta, inputs.transducer.halfSector);
    const center = Math.round(u * (this.lines - 1));
    const R = CLUTTER.lateralMaxLines;
    const x0 = Math.max(0, center - R);
    const x1 = Math.min(this.lines - 1, center + R);
    gl.enable(gl.SCISSOR_TEST);
    try {
      samples.forEach((sample, k) => {
        if (!(sample.t < inputs.sample.t)) return;
        this.substepSalt = (k + 1) / (samples.length + 1);
        const at: FrameInputs = { ...inputs, sample };
        gl.scissor(x0, 0, x1 - x0 + 1, FINE_DEPTH);
        this.passMediumCore(at);
        this.passMediumSides(at);
        this.passRawField(at);
        this.passAxial(at);
        gl.scissor(center, 0, 1, FINE_DEPTH);
        this.passLateral(at);
        this.passCompound(at);
        gl.disable(gl.SCISSOR_TEST);
        this.mCapture(at, theta);
        gl.enable(gl.SCISSOR_TEST);
      });
    } finally {
      this.substepSalt = 0;
      gl.disable(gl.SCISSOR_TEST);
    }
  }

  /**
   * Tomas del cuadro para el cine y el modo M (decisión 80), tras la presentación y fuera del grafo (no forman la
   * imagen): el cine guarda la envolvente compuesta que convirtió G (≤ `CINE_RATE_HZ`); con el modo M, se copia la
   * columna de su línea.
   */
  private afterFrame(inputs: FrameInputs): void {
    const frame: CineFrame = {
      t: inputs.sample.t,
      n: this.frameCount,
      bmode: inputs.bmode,
      // El motor reemplaza estos valores entre cuadros; la copia histórica se hace al entrar en el anillo.
      acquisition: {
        pose: inputs.pose,
        frame: inputs.frame,
        sample: inputs.sample,
        respiratoryPattern: inputs.respiratoryPattern ?? 'quiet',
        position: inputs.position ?? 'supine',
        operatorMm: inputs.operatorMm ?? [0, 0, 0],
      },
    };
    this.lastFrame = frame;
    this.liveValid = true;
    this.envIsLive = true;
    this.cineShown = null;
    const n = this.cine.count;
    // otra profundidad: la geometría de los cuadros guardados ya no es la de la pantalla
    if (n && this.cine.at(n - 1).bmode.depthMm !== inputs.bmode.depthMm) this.cine.clear();
    if (this.cine.due(frame.t)) this.cineStore(frame);
    // sin modo M la franja se interrumpe: al volver, el barrido empieza de nuevo (sin unir los dos tramos)
    if (inputs.mline !== undefined) this.mCapture(inputs, inputs.mline);
    else if (this.mStrip.count) this.mStrip.clear();
  }

  /** Guarda en el anillo la envolvente que tiene ahora `tEnv`. */
  private cineStore(frame: CineFrame): void {
    const gl = this.gl;
    frame.acquisition = snapshotAcquisition(frame.acquisition);
    const slot = this.cine.push(frame.t, frame);
    this.cineEnv ??= this.cineLayers(gl.R16F, this.lines, FINE_DEPTH);
    this.blitLayer(this.cineEnv, slot, this.tEnv, true);
  }

  /** Textura de capas del anillo (una por cuadro): R16F es destino con EXT_color_buffer_float. */
  private cineLayers(internal: number, w: number, h: number): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture();
    this.cineFbo ??= gl.createFramebuffer();
    if (!t || !this.cineFbo) throw new Error('cine: sin textura o FBO');
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, internal, w, h, CINE_FRAMES);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return t;
  }

  /**
   * Copia exacta, con la conversión de formato de la GPU (R32F ↔ R16F), entre el destino `t` y la capa `slot` del
   * anillo: hacia la capa (`store`) o de vuelta a `t`, donde la lee G.
   */
  private blitLayer(layers: WebGLTexture, slot: number, t: RenderTarget, store: boolean): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.cineFbo);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, layers, 0, slot);
    if (store) this.blit(t.fbo, this.cineFbo, t.width, t.height);
    else {
      this.blit(this.cineFbo, t.fbo, t.width, t.height);
      this.envIsLive = false;
    }
  }

  /** Copia exacta de w × h píxeles entre dos FBO (con la conversión de formato de la GPU). */
  private blit(from: WebGLFramebuffer | null, to: WebGLFramebuffer | null, w: number, h: number): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  }

  /** Cuadros dibujados desde el arranque (solo lectura; la e2e de la cadencia del modo M, decisión 54). */
  get framesDrawn(): number {
    return this.frameCount;
  }

  /** Cuadros del cine guardados (decisión 80). */
  get cineCount(): number {
    return this.cine.count;
  }

  /** Cuadro i del cine (0 = el más viejo): su instante y sus ajustes. */
  cineFrame(i: number): CineFrame {
    return this.cine.at(i);
  }

  /** Cuadro del cine en pantalla, o null en vivo. */
  get cineShownFrame(): CineFrame | null {
    return this.cineShown ? this.cine.at(this.cineShown.index) : null;
  }

  /** Adquisición del último cuadro dibujado en vivo, aunque todavía no venciera la cadencia de guardado del cine. */
  get liveAcquisition(): AcquisitionState | null {
    return this.lastFrame?.acquisition ?? null;
  }

  /**
   * Al congelar (decisión 80): el último cuadro dibujado entra en el anillo si la cadencia lo había saltado, para
   * que el final del cine sea el cuadro congelado (su envolvente sigue en `tEnv`).
   */
  cineSeal(): void {
    const n = this.cine.count;
    if (this.lastFrame && this.envIsLive && (!n || this.cine.at(n - 1) !== this.lastFrame)) this.cineStore(this.lastFrame);
  }

  /**
   * Muestra el cuadro `index` del cine (0 = el más viejo; decisión 80). La envolvente guardada vuelve
   * a la pasada G con los ajustes de su cuadro, y los anteriores que aún pesan en la persistencia
   * (`persistenceReplay`) se funden en el mismo destino con la mezcla de la GPU, (1 − p^k)·G + p^k·destino: la de la
   * pasada P tras los k cuadros dibujados desde el guardado anterior. El cuadro se ve como se vio. El último, mientras
   * la historia de la persistencia siga intacta, es ella misma: el cuadro exacto de la congelación; si el lienzo
   * cambió (la historia se perdió), la historia pasa a ser el cuadro mostrado, para que al descongelar la imagen siga
   * desde él. Con el mismo cuadro y el mismo lienzo no dibuja nada.
   */
  showCine(index: number): void {
    const n = this.cine.count;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const i = Math.min(n - 1, Math.max(0, Math.round(index)));
    const shown = this.cineShown;
    if (!n || (shown && shown.index === i && shown.w === W && shown.h === H)) return;
    const live = this.tPersist?.[this.persistIndex];
    const last = this.lastFrame;
    if (i === n - 1 && this.liveValid && last && this.cine.at(i) === last && live && live.width === W && live.height === H) {
      this.display = sectorLayout(W, H, this.profile.geometry, last.bmode.depthMm, DISPLAY_MARGIN_PX);
      this.present(live);
    } else {
      const gl = this.gl;
      const first = Math.max(0, i - persistenceReplay(this.cine.at(i).bmode.persistence));
      for (let j = first; j <= i; j++) {
        const f = this.cine.at(j);
        const slot = this.cine.slot(j);
        this.blitLayer(this.cineEnv!, slot, this.tEnv, false);
        if (j > first) {
          gl.enable(gl.BLEND);
          gl.blendColor(0, 0, 0, 1 - f.bmode.persistence ** Math.max(1, f.n - this.cine.at(j - 1).n));
          gl.blendFuncSeparate(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA, gl.ONE, gl.ZERO);
        }
        this.scanConvert(f.bmode, this.profile.geometry);
        gl.disable(gl.BLEND);
      }
      this.present(this.tScan!);
      if (!this.liveValid) this.blit(this.tScan!.fbo, this.tPersist![this.persistIndex].fbo, W, H);
    }
    this.cineShown = { index: i, w: W, h: H };
  }

  /**
   * Al descongelar (decisión 80): si en pantalla había un cuadro viejo del cine, la historia de la persistencia (el
   * cuadro congelado) vuelve a la pantalla ya, sin esperar al primer cuadro en vivo.
   */
  cineExit(): void {
    const live = this.tPersist?.[this.persistIndex];
    if (this.cineShown && live && this.presented !== live) this.present(live);
    this.cineShown = null;
  }

  /**
   * Modo M (decisión 80): copia la línea θ de la envolvente mostrada, con el mapa de grises del cuadro, a su columna
   * del anillo de la franja (la «textura que se desplaza»): un dibujo de 1 × M_SAMPLES píxeles, sin lecturas.
   */
  private mCapture(inputs: FrameInputs, theta: number): void {
    const gl = this.gl;
    const slot = this.mStrip.push(inputs.sample.t, inputs.bmode.depthMm);
    const f = { internal: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE, filter: gl.NEAREST };
    this.tMStrip ??= createTarget(gl, M_COLUMNS, M_SAMPLES, [f]);
    bindTarget(gl, this.tMStrip);
    gl.viewport(slot, 0, 1, M_SAMPLES);
    const p = this.pMLine;
    p.use();
    p.tex('uEnv', 0, this.tEnv.textures[0]);
    p.f('uU', mLineU(theta, inputs.transducer.halfSector));
    this.setGreyUniforms(p, inputs.bmode);
    drawFullscreen(gl);
  }

  /**
   * Modo M (decisión 80): la franja (profundidad × tiempo, con el eje de tiempo de las franjas) en los W × H píxeles
   * de abajo a la izquierda del lienzo. La vista la copia a su lienzo con `drawImage` (en la GPU) y `represent`
   * devuelve la imagen a la pantalla en el mismo cuadro: nada vuelve a la CPU.
   */
  drawMStrip(tRight: number, secondsVisible: number, W: number, H: number): void {
    const gl = this.gl;
    if (this.mSlots.length !== W) {
      this.mSlots = new Float32Array(W);
      gl.deleteTexture(this.mSlotsTex);
      this.mSlotsTex = createTexture(gl, W, 1, gl.R32F, gl.RED, gl.FLOAT, gl.NEAREST);
    }
    this.mStrip.pixelSlots(tRight, secondsVisible, W, this.mSlots);
    if (!this.tMStrip) this.mSlots.fill(-1);
    gl.bindTexture(gl.TEXTURE_2D, this.mSlotsTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, 1, gl.RED, gl.FLOAT, this.mSlots);
    bindTarget(gl, null, W, H);
    const p = this.pMStrip;
    p.use();
    // sin franja todavía, cualquier textura: ningún píxel la lee
    p.tex('uStrip', 0, (this.tMStrip ?? this.tEnv).textures[0]);
    p.tex('uSlots', 1, this.mSlotsTex!);
    p.f('uH', H);
    drawFullscreen(gl);
  }

  /** La imagen en pantalla otra vez: tras usar el lienzo para la franja M (decisión 80). */
  represent(): void {
    if (this.presented) this.present(this.presented);
  }

  /**
   * Destino que deja escrito cada pasada (null = la pantalla); lo usan sus repeticiones de medida. Las de
   * la presentación dependen del lienzo: antes, `ensureDisplayTargets`.
   */
  private readonly passOutputs: Record<PassId, () => RenderTarget | null> = {
    transmissionHits: () => this.tHits,
    transmissionSegments: () => this.tSeg,
    transmissionPrefix: () => this.tPre,
    transmission: () => this.tTrans,
    mediumCore: () => this.tMediumCore,
    mediumSides: () => this.tMedium,
    rawField: () => this.tRaw,
    axial: () => this.tAxial,
    lateral: () => this.tEnvLooks[this.look?.index ?? 0],
    compound: () => this.tEnv,
    scanConvert: () => this.tScan!,
    // tras la pasada, `persistIndex` ya apunta a la historia recién escrita
    persistence: () => this.tPersist![this.persistIndex],
    present: () => null,
  };

  /** Los dos destinos de prueba de una pasada, con el tamaño y los formatos de su salida (se rehacen si cambia). */
  private ensureRepeatTargets(id: PassId): [RenderTarget, RenderTarget] {
    const gl = this.gl;
    this.ensureDisplayTargets();
    const screen: TargetFormat = { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR };
    const spec = this.passOutputs[id]() ?? { width: this.canvas.width, height: this.canvas.height, formats: [screen] };
    const have = this.repeatTargets.get(id);
    if (have && have[0].width === spec.width && have[0].height === spec.height) return have;
    if (have) for (const t of have) deleteTarget(gl, t);
    const pair: [RenderTarget, RenderTarget] = [
      createTarget(gl, spec.width, spec.height, spec.formats),
      createTarget(gl, spec.width, spec.height, spec.formats),
    ];
    this.repeatTargets.set(id, pair);
    return pair;
  }

  /**
   * Repeticiones de medida de una pasada (`PassRepeat`): su mismo dibujo, con el programa, los uniforms y
   * las texturas que dejó puestos, alternando los dos destinos de prueba. Cada repetición es así su propio
   * pase de render (otro FBO que el del dibujo anterior). Si fueran al mismo destino, una GPU de teselas
   * (Apple M: TBDR) podría sombrear solo el último de los triángulos opacos que se tapan unos a otros
   * (eliminación de superficies ocultas: no hay mezcla, ni `discard`, ni profundidad) y la diferencia no
   * mediría nada. Cada repetición paga, como la pasada real, la carga y la escritura de sus teselas. Al
   * terminar vuelve a quedar puesto el destino de la pasada.
   */
  private drawRepeats(id: PassId, targets: readonly [RenderTarget, RenderTarget], times: number): void {
    const gl = this.gl;
    // los destinos de prueba, con los mismos adjuntos activos que el de la pasada (el programa puesto es el suyo)
    const outputs = this.passOutputs[id]()?.activeOutputs;
    for (let k = 0; k < times; k++) {
      bindTarget(gl, targets[k % 2]);
      if (outputs !== undefined) setActiveOutputs(gl, targets[k % 2], outputs);
      drawFullscreen(gl);
    }
    bindTarget(gl, this.passOutputs[id](), this.canvas.width, this.canvas.height);
  }

  /**
   * Tiempo medio de GPU del cuadro y, si el navegador los separa, por pasada (ms); null si no
   * expone temporizadores o aún no hay medidas. La pasada A0 (la más cara) frente a la presentación (S)
   * delata los backends que devuelven el cuadro entero en cada consulta.
   */
  gpuTimings(): GpuFrameTimings<PassId> | null {
    return summarizeGpuTimings(this.timer.timings(), 'transmissionHits', 'present');
  }

  /** Implementación de cada pasada de `FRAME_PASSES` (el tipo exige una por identificador). */
  private readonly passes: Record<PassId, (inputs: FrameInputs) => void> = {
    transmissionHits: (inputs) => this.passTransmissionHits(inputs),
    transmissionSegments: (inputs) => this.passTransmissionSegments(inputs),
    transmissionPrefix: (inputs) => this.passTransmissionPrefix(inputs),
    transmission: (inputs) => this.passTransmission(inputs),
    mediumCore: (inputs) => this.passMediumCore(inputs),
    mediumSides: (inputs) => this.passMediumSides(inputs),
    rawField: (inputs) => this.passRawField(inputs),
    axial: (inputs) => this.passAxial(inputs),
    lateral: (inputs) => this.passLateral(inputs),
    compound: (inputs) => this.passCompound(inputs),
    scanConvert: (inputs) => this.passScanConvert(inputs),
    persistence: (inputs) => this.passPersistence(inputs),
    present: () => this.passPresent(),
  };

  // A0 — primeros impactos por línea (una marcha por línea)
  private passTransmissionHits(inputs: FrameInputs): void {
    const gl = this.gl;
    bindTarget(gl, this.tHits);
    this.pTransHits.use();
    this.setSceneUniforms(this.pTransHits, inputs);
    this.setBeamUniforms(this.pTransHits, inputs);
    this.pTransHits.f('uCoarseN', COARSE_DEPTH);
    drawFullscreen(gl);
  }

  // A1 — un segmento grueso por celda, sobre el camino (reflejado o no) de A0
  private passTransmissionSegments(inputs: FrameInputs): void {
    const gl = this.gl;
    bindTarget(gl, this.tSeg);
    this.pTransSeg.use();
    this.setSceneUniforms(this.pTransSeg, inputs);
    this.setBeamUniforms(this.pTransSeg, inputs);
    this.pTransSeg.f('uCoarseN', COARSE_DEPTH);
    this.pTransSeg.tex('uHits0', 0, this.tHits.textures[0]);
    this.pTransSeg.tex('uHits1', 1, this.tHits.textures[1]);
    // el pulmón de la cortina de cada línea (decisión 61) se marca aparte: no es un impacto de gas
    this.pTransSeg.tex('uHits2', 2, this.tHits.textures[2]);
    drawFullscreen(gl);
  }

  // A2 — atenuación acumulada hasta cada profundidad (sin clasificar); con una mirada dirigida, también la
  // de su camino (o2, o3)
  private passTransmissionPrefix(inputs: FrameInputs): void {
    const gl = this.gl;
    const steered = this.steeredLook();
    const p = this.lookProgram(this.pTransPre);
    // la mirada 0 escribe 2 de sus 4 adjuntos: con los otros activos WebGL no dibujaría
    bindTargetFor(gl, this.tPre, p);
    p.use();
    this.setBeamUniforms(p, inputs);
    p.f('uCoarseN', COARSE_DEPTH);
    p.tex('uSeg', 0, this.tSeg.textures[0]);
    p.tex('uHits0', 1, this.tHits.textures[0]);
    p.tex('uHits1', 2, this.tHits.textures[1]);
    if (steered) {
      this.setSteerUniforms(p, inputs);
      // lus-sim (decisión 20): la costilla de cada línea, para el hueso del camino dirigido
      p.tex('uHits3', 3, this.tHits.textures[3]);
    }
    drawFullscreen(gl);
  }

  /** El cuadro es de una mirada dirigida (θ ≠ 0, decisión 58): A2, A, B0, B1 y B usan su programa dirigido. */
  private steeredLook(): boolean {
    return (this.look?.theta ?? 0) !== 0;
  }

  /** Programa de la mirada del cuadro (`LookPrograms`); el que queda puesto repiten `drawRepeats`. */
  private lookProgram(p: LookPrograms): GLProgram {
    return this.steeredLook() ? p.steered : p.look0;
  }

  /**
   * Mirada del cuadro (decisión 58) para los programas dirigidos de A2, A, B0, B1 y B: uSteer = (θ, R·sin θ, R·cos θ,
   * k2). Los de la mirada 0 no la declaran.
   */
  private setSteerUniforms(p: GLProgram, inputs: FrameInputs): void {
    const th = this.look?.theta ?? 0;
    const R = inputs.transducer.curvatureRadius;
    p.v4('uSteer', th, R * Math.sin(th), R * Math.cos(th), this.k2);
  }

  // A — transmisión con la penumbra de la apertura (y la de un solo rayo para el Doppler); con una mirada
  // dirigida, también la de su camino (o3)
  private passTransmission(inputs: FrameInputs): void {
    const gl = this.gl;
    const beam = this.profile.beam;
    const steered = this.steeredLook();
    const p = this.lookProgram(this.pTrans);
    // la mirada 0 escribe 3 de sus 4 adjuntos (ver A2)
    bindTargetFor(gl, this.tTrans, p);
    p.use();
    this.setBeamUniforms(p, inputs);
    p.f('uCoarseN', COARSE_DEPTH);
    p.tex('uPre0', 0, this.tPre.textures[0]);
    p.tex('uPre1', 1, this.tPre.textures[1]);
    p.tex('uHits0', 2, this.tHits.textures[0]);
    // lus-sim (decisión 20): la pleura de A0, para la transmisión con que B dibuja lo que hay bajo ella
    p.tex('uHits2', 5, this.tHits.textures[2]);
    p.tex('uHits3', 6, this.tHits.textures[3]);
    p.v3('uAperture', [beam.apertureTxMm, beam.apertureRxMaxMm, beam.fNumberRxMin]);
    // la fase del hueso de cada toma del cono, con el haz del modo B (la emisión de la armónica a la mitad)
    const coh = boneCoherence(bmodeBeam(this.profile, inputs.bmode));
    p.v4('uBoneCoh', coh.kTxPerMm, coh.kRxPerMm, coh.sigmaPerMm, coh.txSquared ? 1 : 0);
    if (steered) {
      // el prefijo de la mirada del cuadro, que A2 acaba de escribir con su programa dirigido
      p.tex('uPreSteer', 3, this.tPre.textures[2]);
      p.tex('uPreSteerX', 4, this.tPre.textures[3]);
      this.setSteerUniforms(p, inputs);
    }
    drawFullscreen(gl);
  }

  // B0 — el medio en el plano central: moteado, eco de interfaz y lo que los lados leen del centro (medium.ts)
  private passMediumCore(inputs: FrameInputs): void {
    const p = this.lookProgram(this.pMediumCore);
    bindTarget(this.gl, this.tMediumCore);
    this.setScattererUniforms(p, inputs);
    drawFullscreen(this.gl);
  }

  // B1 — los dos planos de elevación y, con ellos, el campo del medio de cada muestra, sin transmisión
  private passMediumSides(inputs: FrameInputs): void {
    const p = this.lookProgram(this.pMediumSides);
    bindTarget(this.gl, this.tMedium);
    this.setScattererUniforms(p, inputs);
    p.tex('uMediumCore', 4, this.tMediumCore.textures[0]);
    drawFullscreen(this.gl);
  }

  /**
   * Lo que piden los tres programas del campo crudo (B0, B1 y B), de la mirada 0 o de la dirigida del cuadro (decisión 58): la escena,
   * el haz, el camino (A), la pleura (A0) y el medio de dispersores. Deja puesto el programa.
   */
  private setScattererUniforms(p: GLProgram, inputs: FrameInputs): void {
    const tr = inputs.transducer;
    p.use();
    this.setSceneUniforms(p, inputs);
    this.setBeamUniforms(p, inputs);
    if (this.steeredLook()) {
      // la dirigida lee A o1 (la dirección reflejada de la línea del espejo) y o3 (su camino), no o0
      p.tex('uTrans1', 1, this.tTrans.textures[1]);
      p.tex('uTrans3', 2, this.tTrans.textures[3]);
      this.setSteerUniforms(p, inputs);
      p.f('uLookSalt', this.look?.salt ?? 0);
    } else {
      p.tex('uTrans0', 0, this.tTrans.textures[0]);
      p.tex('uTrans1', 1, this.tTrans.textures[1]);
    }
    // la pleura parietal de A0 (decisión 61): su cruce y el borde de la cortina
    p.tex('uHits2', 3, this.tHits.textures[2]);
    p.f('uSeed', (inputs.seed % 1000) / 7.0);
    p.f('uLattice', 0.42);
    p.f('uElevSigma0', ELEV_SIGMA0_MM);
    p.f('uElevFocus', tr.elevationFocusMm);
    p.f('uElevHarmonic', inputs.bmode.harmonic ? 1 : 0);
    const an = this.frameAnchor ?? this.speckleAnchor.update(inputs.frame.face, inputs.frame.elevation);
    p.v3('uAnchorE0', an.a.e);
    p.v3('uAnchorP0', an.a.p);
    p.v3('uAnchorE1', an.b.e);
    p.v3('uAnchorP1', an.b.p);
    p.v2('uAnchorSalt', an.a.parity * ANCHOR_SALT_STEP, an.b.parity * ANCHOR_SALT_STEP);
    p.v4('uEchoSplit', this.faceDiffuse, Math.sqrt(this.hazeStill), Math.sqrt(1 - this.hazeStill), this.mirrorPhase);
    p.f('uAnchorW', an.w);
    p.v4v('uTissueClump4', this.clump);
    // eco de interfaz (decisión 57): tabla de caras y PSF lateral para la coherencia de curvatura
    p.v4v('uIface', this.ifaceUniforms);
    p.f('uIfaceK0', this.ifaceK0);
    this.setLateralPsfUniforms(p, inputs);
  }

  // B — campo crudo: el medio con su transmisión, el gas, la pleura y el pulmón, el transitorio y el ruido
  private passRawField(inputs: FrameInputs): void {
    const p = this.lookProgram(this.pRaw);
    bindTarget(this.gl, this.tRaw);
    this.setScattererUniforms(p, inputs);
    p.tex('uMedium', 4, this.tMedium.textures[0]);
    // Ruido del receptor (receiver.ts): la misma escala con la que el shader omite el transitorio; en armónica
    // (decisión 77) sube respecto al eco y el transitorio, de banda fundamental, se rechaza
    // decisión 78: el ruido va referido a la imagen, así que no gana con la ganancia de las subbandas
    p.f('uNoise', (RECEIVER_NOISE * noiseGain(inputs.bmode.harmonic)) / SUB_BAND_GAIN);
    p.f('uTransientGain', transientGain(inputs.bmode.harmonic));
    p.v2('uHarmonicNear', ...harmonicNearUniform(inputs.bmode.harmonic));
    // el ruido del receptor es nuevo en cada columna M del cuadro (decisión 54): la sal del paso intermedio
    p.f('uFrame', this.frameCount + this.substepSalt);
    p.v3('uPleuraRt', [this.pleuraRt, Number(this.replicaMode !== 'off'), Number(this.replicaMode === 'projected')]);
    p.v4('uSeriesParts', ...this.seriesParts);
    drawFullscreen(this.gl);
  }

  /**
   * Ecos parásitos del modo (decisión 76): de la pared del paciente de la escena y del modo de imagen. lus-sim (decisión
   * 17): la pared y la grasa bajo la sonda (la pared torácica por región).
   */
  private clutterFor(inputs: FrameInputs): ClutterParams {
    const L = this.currentScene.wallAtSkin(inputs.pose.phi, inputs.pose.z);
    return clutterParams(L.skin + L.fat + L.muscle, L.fat, inputs.bmode.harmonic);
  }

  /**
   * PSF lateral de dos vías (`LATERAL_PSF_GLSL`): la pasada D y el eco de interfaz de la B, con el haz del modo
   * B (el armónico en armónica, decisión 77).
   */
  private setLateralPsfUniforms(p: GLProgram, inputs: FrameInputs): void {
    const b = bmodeBeam(this.profile, inputs.bmode);
    p.f('uFocus', inputs.bmode.focusMm);
    p.v4('uBeam', b.k * b.lambdaMm, b.apertureTxMm, b.apertureRxMaxMm, b.fNumberRxMin);
    p.v2('uBeamTx', b.k * b.lambdaTxMm, b.txScale);
  }

  // C — convolución axial (pulso ≈ 2 ciclos a 3,5 MHz → σ = AXIAL_SIGMA_MM, 0,26 mm)
  private passAxial(inputs: FrameInputs): void {
    const gl = this.gl;
    const depth = inputs.bmode.depthMm;
    bindTarget(gl, this.tAxial);
    this.pAxial.use();
    this.pAxial.tex('uField', 0, this.tRaw.textures[0]);
    const dz = depth / FINE_DEPTH;
    this.pAxial.f('uSigmaTexels', Math.max(0.6, AXIAL_SIGMA_MM / dz));
    this.pAxial.f('uBandPhase', subBandPhase(0.5, dz));
    this.pAxial.v2('uTexel', 1 / this.lines, 1 / FINE_DEPTH);
    // réplicas de reverberación de la pared (decisión 76): desplazamiento entero en texeles; cada orden paga la
    // transmisión de ida y vuelta de la línea hasta la pared, la del camino de la mirada del cuadro
    const cp = this.clutterFor(inputs);
    const w = Math.round(cp.wallMm / dz);
    this.pAxial.v4(
      'uReverb',
      w,
      this.receiveWall ? cp.reverb[0] : 0,
      this.receiveWall ? cp.reverb[1] : 0,
      w + Math.round(CLUTTER.reverbSourceMarginMm / dz),
    );
    this.pAxial.tex('uTrans', 1, this.tTrans.textures[this.steeredLook() ? 3 : 0]);
    drawFullscreen(gl);
  }

  // D — convolución lateral + envolvente
  private passLateral(inputs: FrameInputs): void {
    const gl = this.gl;
    const tr = inputs.transducer;
    const depth = inputs.bmode.depthMm;
    // la envolvente de la mirada del cuadro va a su ranura del anillo; K la compone en tEnv
    bindTarget(gl, this.tEnvLooks[this.look?.index ?? 0]);
    this.pLateral.use();
    this.pLateral.tex('uInner', 0, this.tAxial.textures[0]);
    this.pLateral.tex('uOuter', 3, this.tAxial.textures[1]);
    this.pLateral.v2('uTexel', 1 / this.lines, 1 / FINE_DEPTH);
    this.pLateral.f('uDepth', depth);
    this.pLateral.f('uCurvR', tr.curvatureRadius);
    this.pLateral.f('uHalfSector', tr.halfSector);
    this.pLateral.f('uLinesF', this.lines);
    const cp = this.clutterFor(inputs);
    this.lastClutter = cp;
    this.pLateral.v2('uSidelobe', cp.sidelobeIslr, cp.sidelobeWidth);
    this.pLateral.tex('uCoupling', 1, this.couplingTex);
    // lus-sim (decisión 20): la transmisión dibujada de la mirada 0 atenúa el pedestal en sombra (también en las dirigidas)
    this.pLateral.tex('uTransDrawn', 2, this.tTrans.textures[2]);
    this.setLateralPsfUniforms(this.pLateral, inputs);
    drawFullscreen(gl);
  }

  // K — composición espacial (decisión 58): media de las miradas válidas del anillo ponderada por cobertura
  // (y, bajo la pleura de la cortina, por 1 − fAir de la mirada 0: decisión 61)
  private passCompound(inputs: FrameInputs): void {
    const gl = this.gl;
    const tr = inputs.transducer;
    const order = this.profile.compound.order;
    bindTarget(gl, this.tEnv);
    this.pCompound.use();
    this.tEnvLooks.forEach((t, i) => this.pCompound.tex(`uLook${i}`, i, t.textures[0]));
    this.pCompound.fv(
      'uLookSteer',
      order.map((_, i) => lookTheta(i, this.profile.compound)),
    );
    this.pCompound.fv(
      'uLookValid',
      order.map((_, i) => (this.look?.valid[i] ? 1 : 0)),
    );
    this.pCompound.f('uCurvR', tr.curvatureRadius);
    this.pCompound.f('uHalfSector', tr.halfSector);
    this.pCompound.f('uLinesF', this.lines);
    this.pCompound.f('uDepth', inputs.bmode.depthMm);
    // la cortina de la mirada 0 (decisión 61): su pleura (A0 h2) y lo que pide su fracción de aire, como en B
    this.pCompound.tex('uHits2', order.length, this.tHits.textures[2]);
    this.pCompound.v3('uAxial', inputs.frame.axial);
    this.pCompound.v3('uLateral', inputs.frame.lateral);
    this.pCompound.v3('uElev', inputs.frame.elevation);
    this.pCompound.f('uElevSigma0', ELEV_SIGMA0_MM);
    this.pCompound.f('uElevFocus', tr.elevationFocusMm);
    this.pCompound.f('uElevHarmonic', inputs.bmode.harmonic ? 1 : 0);
    this.setLateralPsfUniforms(this.pCompound, inputs);
    drawFullscreen(gl);
  }

  // G — conversión de barrido + mapa de grises (lus-sim: sin la superposición del color)
  private passScanConvert(inputs: FrameInputs): void {
    this.scanConvert(inputs.bmode, inputs.transducer);
  }

  /** G con unos ajustes: los del cuadro en vivo o los de uno del cine (decisión 80). */
  private scanConvert(b: BModeSettings, tr: Transducer): void {
    const gl = this.gl;
    this.ensureDisplayTargets();
    const W = this.canvas.width;
    const H = this.canvas.height;
    this.display = sectorLayout(W, H, tr, b.depthMm, DISPLAY_MARGIN_PX);
    const { apexX, apexY, scale } = this.display;
    const p = this.pScan;
    bindTarget(gl, this.tScan);
    p.use();
    p.tex('uEnv', 0, this.tEnv.textures[0]);
    p.v2('uCanvas', W, H);
    p.v2('uApex', apexX, apexY);
    p.f('uScale', scale);
    p.f('uCurvR', tr.curvatureRadius);
    p.f('uHalfSector', tr.halfSector);
    this.setGreyUniforms(p, b);
    drawFullscreen(gl);
  }

  /** Mapa de grises de la presentación (`DISPLAY_GREY_GLSL`): lo comparten G y la línea M. */
  private setGreyUniforms(p: GLProgram, b: BModeSettings): void {
    p.f('uDepth', b.depthMm);
    p.f('uGainDb', b.gainDb);
    p.f('uRefDb', DISPLAY_REF_DB);
    // Curva nominal: compensa la atenuación de ida y vuelta del tejido de referencia (el blando de la pared
    // torácica, `nominalTgcDbPerCm`) a la frecuencia B.
    p.f('uNominalTgcDbPerCm', nominalTgcDbPerCm(this.profile.bEffectiveMHz));
    p.f('uTgcCapDb', TGC_CAP_DB);
    p.f('uDynRange', b.dynamicRangeDb);
    p.f('uGreyCurve', GREY_CURVE);
    p.f('uGreyKnee', this.calib.greyKnee);
    p.fv('uTgc', b.tgcDb);
  }

  // Persistencia (ping-pong): mezcla el cuadro con la historia
  private passPersistence(inputs: FrameInputs): void {
    const gl = this.gl;
    const prev = this.tPersist![this.persistIndex];
    const next = this.tPersist![1 - this.persistIndex];
    bindTarget(gl, next);
    this.pPersist.use();
    this.pPersist.tex('uCur', 0, this.tScan!.textures[0]);
    this.pPersist.tex('uPrev', 1, prev.textures[0]);
    this.pPersist.f('uPersist', inputs.bmode.persistence);
    drawFullscreen(gl);
    this.persistIndex = 1 - this.persistIndex;
  }

  // Presentación: la historia recién escrita, a pantalla
  private passPresent(): void {
    this.present(this.tPersist![this.persistIndex]);
  }

  /** Un destino a pantalla (volteado): el cuadro en vivo o uno del cine; `readDisplay` lee el último. */
  private present(t: RenderTarget): void {
    const gl = this.gl;
    bindTarget(gl, null, this.canvas.width, this.canvas.height);
    this.pBlit.use();
    this.pBlit.tex('uTex', 0, t.textures[0]);
    drawFullscreen(gl);
    this.presented = t;
  }

  /** Convierte píxel de pantalla → (θ rad, r mm) o null fuera del sector. */
  pixelToBeam(px: number, py: number, tr: Transducer, depthMm: number): { theta: number; r: number } | null {
    return pixelToBeam(this.display, tr, depthMm, px, py);
  }

  /** (θ, r) → píxel. */
  beamToPixel(theta: number, r: number, tr: Transducer): { x: number; y: number } {
    return beamToPixel(this.display, tr, theta, r);
  }

  /**
   * Mapa de tejidos del plano actual (docente): por celda (línea, profundidad)
   * devuelve clase de tejido e índice de vaso (−1 si ninguno). Lectura
   * ASÍNCRONA: la pasada se dibuja y se lee a un búfer PBO con una valla; la
   * llamada devuelve el último mapa completado (o null) sin bloquear la CPU
   * (un readPixels síncrono esperaba a toda la cola de la GPU, 80–90 ms).
   */
  tissueMap(inputs: FrameInputs): { width: number; height: number; tissue: Uint8Array; vessel: Int8Array } | null {
    const gl = this.gl;
    const n = MAP_W * MAP_H;
    if (this.mapPending) {
      const status = gl.clientWaitSync(this.mapPending.sync, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) return this.mapLast;
      gl.deleteSync(this.mapPending.sync);
      if (this.mapPixels.length !== n * 4) this.mapPixels = new Uint8Array(n * 4);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.mapPending.pbo);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.mapPixels);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      this.mapPending = null;
      const tissue = new Uint8Array(n);
      const vessel = new Int8Array(n);
      for (let i = 0; i < n; i++) {
        tissue[i] = this.mapPixels[i * 4];
        vessel[i] = this.mapPixels[i * 4 + 1] - 1;
      }
      this.mapLast = { width: MAP_W, height: MAP_H, tissue, vessel };
    }
    // Encolar la siguiente lectura con el instante pedido
    bindTarget(gl, this.tMap);
    this.pMap.use();
    this.setSceneUniforms(this.pMap, inputs);
    this.setBeamUniforms(this.pMap, inputs);
    drawFullscreen(gl);
    if (!this.mapPbo) {
      this.mapPbo = gl.createBuffer();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.mapPbo);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, n * 4, gl.STREAM_READ);
    } else gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.mapPbo);
    gl.readPixels(0, 0, MAP_W, MAP_H, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (sync) this.mapPending = { sync, pbo: this.mapPbo };
    gl.flush();
    return this.mapLast;
  }

  /**
   * Consulta síncrona de la anatomía GLSL en una lista de puntos del mundo (xyz por
   * punto). Solo para pruebas y el gate de equivalencia TS ↔ GLSL: lee de la GPU de
   * forma bloqueante, así que nunca se llama por cuadro. Con `normals`, lee además el
   * tercer adjunto: el gradiente de la cara en cada punto (siempre se crea, para que la
   * salida `o2` del shader tenga destino). `_allTubes` (VExUS: todos los tubos, sin recorte por losa) no
   * cambia nada en el tórax, que no tiene tubos; se conserva la forma de la llamada.
   */
  queryPoints(
    points: Float32Array,
    inputs: FrameInputs,
    _allTubes = false,
    opts: { normals?: boolean; wallNormal?: boolean; lungPulse?: boolean; trapTauMm?: Float32Array } = {},
  ): GpuPointQuery {
    const gl = this.gl;
    const n = Math.floor(points.length / 3);
    const W = 256;
    const H = Math.max(1, Math.ceil(n / W));
    const data = new Float32Array(W * H * 4);
    const tau = opts.trapTauMm;
    for (let i = 0; i < n; i++) data.set([points[i * 3], points[i * 3 + 1], points[i * 3 + 2], tau ? tau[i] : 1], i * 4);
    const pts = createTexture(gl, W, H, gl.RGBA32F, gl.RGBA, gl.FLOAT, gl.NEAREST);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.FLOAT, data);
    const f = { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, filter: gl.NEAREST };
    const target = createTarget(gl, W, H, [f, f, f, f]);
    this.pQuery ??= GLProgram.link(gl, VERT, FRAG_QUERY, 'query');
    bindTarget(gl, target);
    this.pQuery.use();
    this.setSceneUniforms(this.pQuery, inputs);
    this.setBeamUniforms(this.pQuery, inputs);
    this.pQuery.tex('uPoints', 0, pts);
    this.pQuery.f('uQueryWallNormal', opts.wallNormal ? 1 : 0);
    // lus-sim (decisión 51): las trampas de las líneas B en vez de la velocidad (o1), con el haz y la lente del equipo
    this.pQuery.f('uQueryTraps', tau ? 1 : 0);
    this.pQuery.f('uIfaceK0', this.ifaceK0);
    this.pQuery.f('uSeed', (inputs.seed % 1000) / 7.0);
    this.pQuery.f('uElevSigma0', ELEV_SIGMA0_MM);
    this.pQuery.f('uElevFocus', inputs.transducer.elevationFocusMm);
    this.pQuery.f('uElevHarmonic', inputs.bmode.harmonic ? 1 : 0);
    this.setLateralPsfUniforms(this.pQuery, inputs);
    drawFullscreen(gl);
    const out0 = new Float32Array(W * H * 4);
    const out1 = new Float32Array(W * H * 4);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, out0);
    gl.readBuffer(gl.COLOR_ATTACHMENT1);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, out1);
    const out2 = opts.normals ? new Float32Array(W * H * 4) : null;
    if (out2) {
      gl.readBuffer(gl.COLOR_ATTACHMENT2);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, out2);
    }
    const out3 = opts.lungPulse ? new Float32Array(W * H * 4) : null;
    if (out3) {
      gl.readBuffer(gl.COLOR_ATTACHMENT3);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, out3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    deleteTarget(gl, target);
    gl.deleteTexture(pts);
    const tissue = new Int32Array(n);
    const vessel = new Int32Array(n);
    const velocity = new Float32Array(n * 3);
    const iface = new Int32Array(n);
    const ifd = new Float32Array(n);
    const bd = new Float32Array(n);
    const normal = out2 ? new Float32Array(n * 3) : undefined;
    const gradNorm = out2 ? new Float32Array(n) : undefined;
    for (let i = 0; i < n; i++) {
      tissue[i] = Math.round(out0[i * 4]);
      vessel[i] = Math.round(out0[i * 4 + 1]);
      bd[i] = out0[i * 4 + 2];
      ifd[i] = out0[i * 4 + 3];
      velocity.set([out1[i * 4], out1[i * 4 + 1], out1[i * 4 + 2]], i * 3);
      iface[i] = Math.round(out1[i * 4 + 3]);
      if (normal && gradNorm && out2) {
        normal.set([out2[i * 4], out2[i * 4 + 1], out2[i * 4 + 2]], i * 3);
        gradNorm[i] = out2[i * 4 + 3];
      }
    }
    const out: GpuPointQuery = normal
      ? { tissue, vessel, velocity, iface, ifd, bd, normal, gradNorm }
      : { tissue, vessel, velocity, iface, ifd, bd };
    if (tau) out.bLines = out1.slice(0, n * 4);
    if (out3) {
      const lungPulse = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) lungPulse.set([out3[i * 4], out3[i * 4 + 1], out3[i * 4 + 2]], i * 3);
      out.lungPulse = lungPulse;
    }
    return out;
  }

  /**
   * Modo M (solo pruebas; lus-sim, decisión 32): las columnas de la franja, de la más vieja a la última, con su instante y
   * su gris de 8 bits (fila 0 = la cara; `M_SAMPLES` filas en la profundidad de la franja). Lectura bloqueante.
   */
  readMStrip(): { times: number[]; samples: number; depthMm: number; columns: Uint8Array[] } {
    const ring = this.mStrip;
    if (!this.tMStrip || ring.count === 0) return { times: [], samples: M_SAMPLES, depthMm: ring.depthMm, columns: [] };
    const gl = this.gl;
    const px = new Uint8Array(M_COLUMNS * M_SAMPLES * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.tMStrip.fbo);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, M_COLUMNS, M_SAMPLES, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const times: number[] = [];
    const columns: Uint8Array[] = [];
    for (let i = 0; i < ring.count; i++) {
      const slot = ring.slot(i);
      const col = new Uint8Array(M_SAMPLES);
      for (let r = 0; r < M_SAMPLES; r++) col[r] = px[(r * M_COLUMNS + slot) * 4];
      times.push(ring.time(i));
      columns.push(col);
    }
    return { times, samples: M_SAMPLES, depthMm: ring.depthMm, columns };
  }

  /**
   * La pleura parietal de A0 (decisión 61) por línea, del último cuadro: (D, dz, 0, tipo + 4·(último segmento de la
   * cortina + 1)), D < 0 sin pleura registrada. Solo pruebas (lus-sim, decisión 12): la equivalencia de la pleura con
   * su gemelo de TS (`pleuraCrossingLine`) y la posición de las líneas A frente a ella; lectura bloqueante.
   */
  readPleuraHits(): Float32Array {
    return this.readRgba(this.tHits, 2);
  }

  /**
   * lus-sim (decisión 20), solo pruebas: la entrada de la pasada D del último cuadro (el campo complejo tras la convolución
   * axial de C: por subbanda, en el orden de `SUB_BANDS`, `re`/`im` por fila·líneas + línea), el acoplamiento por línea que leyó y los ecos parásitos con que se
   * formó. La paridad de D con su gemelo (`applyLateralKernel`) los usa.
   */
  readLateralInputs(): {
    lines: number;
    samples: number;
    bands: { re: Float32Array; im: Float32Array }[];
    coupling: Float32Array;
    clutter: ClutterParams;
  } {
    if (!this.lastClutter) throw new Error('readLateralInputs: aún no se ha dibujado ningún cuadro');
    const W = this.lines;
    const H = FINE_DEPTH;
    const bands = SUB_BANDS.map((_, b) => {
      const px = this.readRgba(this.tAxial, b >> 1);
      const at = 2 * (b & 1);
      const re = new Float32Array(W * H);
      const im = new Float32Array(W * H);
      for (let i = 0; i < W * H; i++) {
        re[i] = px[i * 4 + at];
        im[i] = px[i * 4 + at + 1];
      }
      return { re, im };
    });
    return { lines: W, samples: H, bands, coupling: this.couplingData.slice(0, W), clutter: this.lastClutter };
  }

  /**
   * Envolvente detectada (líneas × profundidad, antes de la compresión logarítmica y de la persistencia).
   * Solo pruebas: lectura GPU→CPU bloqueante. La fuente es explícita (decisión 58):
   *  - `'look0'` (por defecto): la mirada 0, la imagen de una mirada de siempre. Lanza si la mirada 0 no es
   *    la del último cuadro (compuesto activo y el último cuadro fue una mirada dirigida): una guarda de una
   *    mirada no debe medir en silencio una envolvente de otro cuadro;
   *  - `'compound'`: la salida de K, la que se ve (con el compuesto apagado, la mirada 0 bit a bit).
   */
  readEnvelope(opts: { source?: 'look0' | 'compound' } = {}): EnvelopeRead {
    const source = opts.source ?? 'look0';
    if (source === 'compound') return this.readR32F(this.tEnv);
    const last = this.look;
    if (last !== null && last.index !== 0)
      throw new Error(
        `readEnvelope: la mirada 0 no es del último cuadro (compuesto activo, mirada ${last.index}); ` +
          "lee { source: 'compound' } o mide con el compuesto apagado",
      );
    return this.readR32F(this.tEnvLooks[0]);
  }

  /**
   * Envolvente de una ranura del anillo de miradas (decisión 58), con su θ. Solo pruebas: lectura GPU→CPU
   * bloqueante. Lanza si la ranura no tiene una mirada válida (anillo reiniciado o compuesto apagado).
   */
  readLookEnvelope(slot: number): EnvelopeRead & { theta: number } {
    const valid = this.look?.valid ?? [];
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.tEnvLooks.length)
      throw new RangeError(`readLookEnvelope: ranura ${slot} fuera del anillo (${this.tEnvLooks.length})`);
    if (!valid[slot]) throw new Error(`readLookEnvelope: la ranura ${slot} no tiene una mirada válida (anillo ${JSON.stringify(valid)})`);
    return { ...this.readR32F(this.tEnvLooks[slot]), theta: lookTheta(slot, this.profile.compound) };
  }

  /** Estado de la composición espacial tras el último cuadro (decisión 58). */
  compoundState(): CompoundState {
    const st = this.ring.state();
    const last = st.last;
    const n = this.profile.compound.order.length;
    return {
      active: this.lookActive,
      look: last?.index ?? 0,
      theta: last?.theta ?? 0,
      valid: last ? [...last.valid] : Array<boolean>(n).fill(false),
      validCount: last?.validCount ?? 0,
      resets: st.resets,
    };
  }

  /** Lectura bloqueante de un destino R32F (solo pruebas). */
  private readR32F(t: RenderTarget): EnvelopeRead {
    const W = t.width;
    const H = t.height;
    const rgba = this.readRgba(t, 0);
    const data = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) data[i] = rgba[i * 4];
    return { lines: W, samples: H, data };
  }

  /** Un adjunto RGBA32F entero de un destino (solo pruebas: lectura bloqueante). */
  private readRgba(t: RenderTarget, attachment: number): Float32Array {
    const gl = this.gl;
    const px = new Float32Array(t.width * t.height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.readBuffer(gl.COLOR_ATTACHMENT0 + attachment);
    gl.readPixels(0, 0, t.width, t.height, gl.RGBA, gl.FLOAT, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return px;
  }

  /**
   * Transmisión de la pasada A por línea × profundidad gruesa (`TransmissionRead`). Solo pruebas: la
   * paridad de la pasada A con el modelo de CPU (`ultrasound/transmission.ts`) y las máscaras del banco.
   * `look` (0 por defecto) es la mirada: la 0 se calcula en todos los cuadros; una dirigida, solo en el
   * cuadro que la forma, así que lanza si el último cuadro fue de otra mirada (decisión 58).
   */
  readTransmission(opts: { look?: number } = {}): TransmissionRead {
    const look = opts.look ?? 0;
    const W = this.lines;
    const H = COARSE_DEPTH;
    const n = W * H;
    if (look === 0) {
      const a2 = this.readRgba(this.tTrans, 2);
      const a0 = this.readRgba(this.tTrans, 0);
      const single = new Float32Array(n);
      const aperture = new Float32Array(n);
      const mirrorHit = new Float32Array(n);
      const drawn = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        single[i] = a2[i * 4];
        drawn[i] = a2[i * 4 + 2];
        aperture[i] = a0[i * 4];
        mirrorHit[i] = a0[i * 4 + 3];
      }
      return { lines: W, samples: H, single, aperture, mirrorHit, look: 0, theta: 0, drawn };
    }
    const last = this.look;
    if (last === null || last.index !== look)
      throw new Error(`readTransmission: la mirada ${look} no es la del último cuadro (mirada ${last?.index ?? '—'})`);
    const pre = this.readRgba(this.tPre, 2);
    const a3 = this.readRgba(this.tTrans, 3);
    const single = new Float32Array(n);
    const aperture = new Float32Array(n);
    const mirrorHit = new Float32Array(n);
    const prefixDb = new Float32Array(n);
    const sGas = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      prefixDb[i] = pre[i * 4];
      single[i] = Math.pow(10, -pre[i * 4] / 20);
      aperture[i] = a3[i * 4];
      sGas[i] = a3[i * 4 + 1];
      mirrorHit[i] = a3[i * 4 + 3];
    }
    return { lines: W, samples: H, single, aperture, mirrorHit, look, theta: last.theta, prefixDb, sGas };
  }

  /**
   * Salidas de A0 y A1 del último cuadro como rejilla de segmentos (`SegmentGrid`): la entrada de los
   * gemelos de A2 (`prefixDb`, `steeredPrefixDb`). Solo pruebas: la paridad del prefijo dirigido de la GPU
   * con el de TS sobre los mismos segmentos (decisión 58).
   */
  readSegments(depthMm: number): SegmentGrid {
    const W = this.lines;
    const H = COARSE_DEPTH;
    const seg = this.readRgba(this.tSeg, 0);
    const h0 = this.readRgba(this.tHits, 0);
    const h1 = this.readRgba(this.tHits, 1);
    const h2 = this.readRgba(this.tHits, 2);
    const h3 = this.readRgba(this.tHits, 3);
    const n = W * H;
    const grid: SegmentGrid = {
      lines: W,
      rows: H,
      stepMm: depthMm / H,
      db: new Float64Array(n),
      air: new Uint8Array(n),
      bone: new Uint8Array(n),
      gas: new Uint8Array(n),
      mirrorSeg: new Int32Array(W),
      mirrorR: new Float64Array(W),
      pleuraD: new Float64Array(W),
      boneEntryMm: new Float64Array(W),
      boneExitMm: new Float64Array(W),
      contact: this.couplingData.slice(),
    };
    // la textura va por filas (fila s, línea l); la rejilla, por línea (l·rows + s)
    for (let s = 0; s < H; s++)
      for (let l = 0; l < W; l++) {
        const t = (s * W + l) * 4;
        const i = l * H + s;
        grid.db[i] = seg[t];
        grid.air[i] = seg[t + 1] > 0.5 ? 1 : 0;
        grid.bone[i] = seg[t + 2] > 0.5 ? 1 : 0;
        grid.gas[i] = Math.round(seg[t + 3]);
      }
    for (let l = 0; l < W; l++) {
      grid.mirrorSeg[l] = Math.round(h0[l * 4]);
      grid.mirrorR[l] = h0[l * 4] >= 0 ? h1[l * 4 + 3] : -1;
      grid.pleuraD![l] = h2[l * 4];
      grid.boneEntryMm![l] = h3[l * 4];
      grid.boneExitMm![l] = h3[l * 4 + 1];
    }
    return grid;
  }

  /**
   * Espera a que la GPU acabe el cuadro: lee 1 píxel de la pantalla, que escribe la última pasada (la presentación) y depende
   * de todas las anteriores, así que la lectura no vuelve hasta que el cuadro está hecho. Solo pruebas y banco: sirve para
   * medir el coste de un cuadro en tiempo de pared, y hay que llamarla en la misma tarea que el último `render` (después, el
   * navegador puede haber cambiado el búfer de la pantalla). Lee del framebuffer de la pantalla (RGBA8) y no del que esté
   * ligado: tras guardar un cuadro en el cine queda ligado para lectura el de la envolvente (R32F), donde RGBA/UNSIGNED_BYTE es
   * inválido (decisión 40: un `GL_INVALID_OPERATION` por medida). Deja la lectura ligada como estaba y lanza si WebGL informa un
   * error: una medida sin sincronizar no se devuelve en silencio.
   */
  finishForTiming(): void {
    const gl = this.gl;
    const prev = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prev);
    const err = gl.getError();
    if (err !== gl.NO_ERROR)
      throw new Error(
        `finishForTiming: WebGL informa el error 0x${err.toString(16)} (la lectura de sincronización o una llamada anterior)`,
      );
  }

  /**
   * Imagen mostrada (tras la curva de grises y la persistencia): la del último cuadro o, con la imagen congelada,
   * la del cuadro del cine en pantalla (decisión 80). Gris 0–255
   * por píxel del lienzo, fila 0 arriba, en las coordenadas de `display`. Solo pruebas y banco de fidelidad:
   * lectura GPU→CPU bloqueante.
   */
  readDisplay(): DisplayFrame {
    const gl = this.gl;
    const target = this.presented ?? this.tPersist?.[this.persistIndex];
    if (!target) return { width: 0, height: 0, gray: new Uint8Array(0) };
    const { width, height } = target;
    const rgba = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // la pasada de conversión escribe con y hacia abajo en la fila 0 del destino (la presentación
    // la invierte al volcarla a pantalla): la fila 0 leída es la parte de arriba de la imagen
    const gray = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) gray[i] = rgba[i * 4];
    return { width, height, gray };
  }
}

/** Un horneado del volumen del corazón en curso (`UltrasoundRenderer.bakeHeart`). */
interface HeartBake {
  c: CardiacRuntime;
  promise: Promise<void>;
  resolve: () => void;
  reject: (e: unknown) => void;
  t0: number;
  job: HeartBakeJob;
  timer: ReturnType<typeof setTimeout> | null;
  /** El del latido (en el volumen del renderizador, capas k0 ≤ k < k1) o el de telediástole (en uno nuevo). */
  beat: boolean;
  k0: number;
  k1: number;
}

/** Lo que empieza un horneado del volumen del corazón (`heartBake.ts`, en su chunk). */
export type HeartBaker = (
  gl: WebGL2RenderingContext,
  c: CardiacRuntime,
  beat?: { volume: WebGLTexture; k0: number; k1: number } | null,
) => HeartBakeJob;

let heartBaker: HeartBaker | null = null;

/** Registra el horneado del corazón (decisión 49): la aplicación, cuando llega su chunk; las pruebas, al arrancar. */
export function registerHeartBaker(baker: HeartBaker | null): void {
  heartBaker = baker;
}

/** El horneado del corazón se cortó sin culpa del corazón (otro corazón, contexto perdido, renderizador cerrado). */
export class HeartBakeAborted extends Error {
  constructor(reason: string) {
    super(`heartBake: ${reason}`);
    this.name = 'HeartBakeAborted';
  }
}
