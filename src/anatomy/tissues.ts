import { defineParameters } from '../core/evidence';

export const SPLENIC_TEXTURE = defineParameters('physics.splenicTexture', {
  backscatter: {
    value: 1.2,
    unit: 'amplitud relativa al hígado',
    range: [1, 1.35],
    evidence: 'estimado',
    sources: ['vancauwenberghe-bazo-2015'],
    note: 'Parénquima homogéneo, isoecoico o discretamente hiperecoico frente al hepático. Compensa también la promediación del moteado más fino por el haz [ESTIMACIÓN PROPIA]',
  },
  latticeScale: {
    value: 0.9,
    unit: 'fracción del paso de retícula',
    range: [0.8, 1],
    evidence: 'estimado',
    sources: ['vancauwenberghe-bazo-2015'],
    note: 'Población de dispersores más fina sin cambiar la resolución del transductor. La fuente describe la homogeneidad, sin cuantificar el paso [ESTIMACIÓN PROPIA]',
  },
});

/** Paso del moteado material en B0 y B1, también en las miradas dirigidas (114). */
export function tissueLattice(t: Tissue, h: number): number {
  return t === Tissue.Spleen ? h * SPLENIC_TEXTURE.params.latticeScale.value : h;
}

/**
 * Atenuación del cartílago costal (lus-sim, decisión 16): la base da una [DISCREPANCIA] entre IT'IS (0,038 dB/cm/MHz,
 * cartílago genérico) y el cartílago articular porcino (2,45 ± 0,23 dB/mm a 10 MHz), y el costal «mayor velocidad y mayor
 * atenuación que los tejidos vecinos», con sombra incompleta (`docs/knowledge/physics.md` §2.10, P6–P8): se usa el rango
 * alto, como recomienda la base (§5). VExUS usaba 0,9.
 */
export const COSTAL_CARTILAGE = defineParameters('physics.costalCartilage', {
  attenuationDbPerCmMHz: {
    value: 2.45,
    unit: 'dB/cm/MHz',
    range: [0.038, 2.68],
    evidence: 'derivado',
    sources: ['niu-cartilago-2011', 'bonhof-cartilago-1985', 'itis-base-2024'],
    note:
      'Niu y cols.: 2,45 ± 0,23 dB/mm a 10 MHz en cartílago articular porcino (24,5 dB/cm), pasado a 1 MHz con dependencia ' +
      'lineal (b = 1): 2,45 dB/cm/MHz. El costal atenúa más que los tejidos vecinos y da sombra incompleta (Bönhof y Linhart). ' +
      "El rango va de IT'IS (0,038) al de Niu más una desviación típica",
  },
});

/**
 * El pulmón sin aire y el líquido pleural (lus-sim, `organs/lungFill.ts`): lo que ocupa el sitio del aire en una consolidación o en
 * un derrame.
 */
export const AIRLESS_LUNG = defineParameters('physics.airlessLung', {
  soundSpeed: {
    value: 1560,
    unit: 'm/s',
    range: [1530, 1600],
    evidence: 'derivado',
    sources: ['itis-base-2024', 'yang-consolidacion-1992'],
    note:
      'La base no da la velocidad del pulmón lleno de exudado (NO ENCONTRADO): la de los parénquimas blandos sin aire (hígado, ' +
      'bazo, riñón 1560–1590 en la hoja de IT’IS); la consolidación se ve con la ecoestructura de un tejido (hepatización)',
  },
  density: {
    value: 1050,
    unit: 'kg/m³',
    range: [1030, 1070],
    evidence: 'derivado',
    sources: ['itis-base-2024'],
    note: 'Pulmón sin gas: tejido y exudado, la densidad con la que la TAC pasa de densidad a fracción de gas (1,05 g/mL)',
  },
  attenuationDbPerCmMHz: {
    value: 0.4,
    unit: 'dB/cm/MHz',
    range: [0.3, 0.6],
    evidence: 'estimado',
    sources: ['itis-base-2024', 'yang-consolidacion-1992'],
    note:
      'Como un parénquima (el hígado, ≈ 0,45; el bazo, 0,38): detrás de una consolidación se ven el diafragma, la columna o el ' +
      'borde del pulmón aireado sin sombra [ESTIMACIÓN PROPIA]',
  },
  backscatter: {
    value: 0.8,
    unit: 'relativa al hígado',
    range: [0.5, 1.3],
    evidence: 'estimado',
    sources: ['yang-consolidacion-1992', 'targhetta-consolidacion-1992'],
    note:
      'Isoecoica o algo hipoecoica frente al hígado y al bazo, homogénea: gris medio de la consolidación frente al del hígado de ' +
      '0,65 a 1,5 en las imágenes publicadas [ESTIMACIÓN PROPIA sobre ellas]',
  },
});

/** Derrame pleural de aspecto simple (anecoico). */
export const PLEURAL_FLUID = defineParameters('physics.pleuralFluid', {
  soundSpeed: {
    value: 1510,
    unit: 'm/s',
    range: [1490, 1540],
    evidence: 'estimado',
    sources: ['itis-base-2024'],
    note: 'Agua con proteínas y sales a 37 °C, entre el agua (1482 en la tabla del simulador) y el plasma (≈ 1540) [ESTIMACIÓN PROPIA]',
  },
  density: {
    value: 1010,
    unit: 'kg/m³',
    range: [1000, 1025],
    evidence: 'estimado',
    sources: ['chen-trasudado-2008'],
    note: 'La de un trasudado (el del exudado llega a 1025) [ESTIMACIÓN PROPIA]',
  },
  attenuationDbPerCmMHz: {
    value: 0.0022,
    unit: 'dB/cm/MHz',
    range: [0.002, 0.02],
    evidence: 'estimado',
    sources: ['itis-base-2024'],
    note: 'La de los demás líquidos de la tabla: detrás de él el eco llega reforzado (la ventana a la columna)',
  },
  backscatter: {
    value: 0.002,
    unit: 'relativa al hígado',
    range: [0, 0.05],
    evidence: 'estimado',
    sources: ['yang-derrame-1992', 'chen-trasudado-2008'],
    note: 'Anecoico: el derrame simple, el de la insuficiencia cardiaca. Los tabicados o ecogénicos (exudado, pus, sangre) no están',
  },
});

/**
 * Propiedades acústicas por tejido (base E.2, tabla IT'IS V5.0 redondeada;
 * atenuación α(1 MHz) en dB/cm y exponente b; c en m/s; ρ en kg/m³). Las
 * amplitudes de retrodispersión relativas son [EXTRAPOLACIÓN PROPIA] /
 * NEEDS_CALIBRATION: la base solo aporta BSC de hígado y riñón (E.3); el resto se
 * fijó para revisión visual. Las reflexiones de las caras lisas salen de Z = ρc
 * (`reflectionCoefficient`) y de la tabla de caras (`anatomy/interfaces.ts`, decisión 57).
 *
 * El índice numérico de cada tejido se comparte con el shader (uniform arrays).
 */
export enum Tissue {
  Air = 0,
  Skin = 1,
  Fat = 2,
  Muscle = 3,
  Liver = 4,
  LiverCapsule = 5,
  Blood = 6,
  VesselWallPortal = 7,
  VesselWallThin = 8,
  Diaphragm = 9,
  Lung = 10,
  Bone = 11,
  Bowel = 12,
  BowelGas = 13,
  Fluid = 14,
  ArteryWall = 15,
  Cartilage = 16,
  RenalCortex = 17,
  RenalMedulla = 18,
  RenalSinus = 19,
  PerirenalFat = 20,
  /**
   * Líquido pleural (lus-sim, `organs/lungFill.ts`); en VExUS, la pared de la vía biliar, que lus-sim no porta: los índices se
   * reutilizan porque un tejido más costaría una ranura de uniforms por tabla.
   */
  PleuralFluid = 21,
  Vertebra = 22,
  /** Pulmón sin aire (lus-sim, `organs/lungFill.ts`): consolidación o atelectasia; en VExUS, el ligamento redondo. */
  AirlessLung = 23,
  /** Ligamento venoso: lámina fibrosa entre el caudado y el segmento II (línea ecogénica). */
  LigamentumVenosum = 24,
  /** Cápsula renal: línea ecogénica fina entre la grasa perirrenal y la corteza. */
  RenalCapsule = 25,
  /** Pelvis renal: orina, anecoica, en el centro del seno. */
  RenalPelvis = 26,
  /** Psoas mayor (decisión 81): músculo retroperitoneal junto a la columna, hipoecoico y estriado. */
  Psoas = 27,
  /** Cuadrado lumbar (decisión 81): lámina muscular contra la pared posterior, lateral al psoas. */
  QuadratusLumborum = 28,
  /** Grasa retroperitoneal (decisión 81): pararrenal y perivascular, detrás del peritoneo parietal posterior. */
  RetroperitonealFat = 29,
  /** Miocardio (lus-sim, decisión 18): el corazón de la ventana cardiaca (`organs/heart.ts`). */
  Myocardium = 30,
  /** Bazo (lus-sim, decisión 37): bajo la cúpula izquierda (`organs/spleen.ts`). */
  Spleen = 31,
}

/**
 * 32 tejidos llenan exactamente las 8 vec4 de las tablas por tejido de la pasada B (`TISSUE_VEC4`, decisión 37): uno más suma
 * una ranura de uniforms por tabla (`shaderLimits.test.ts` lo cuenta).
 */
export const TISSUE_COUNT = 32;

/**
 * Nombre de cada tejido en GLSL (`#define T_… índice`). Se genera desde aquí
 * (`anatomy/gpu/anatomy.glsl.ts`) para que TS y GPU no puedan divergir:
 * un tejido nuevo sin nombre GLSL es un error de compilación de TypeScript.
 */
export const TISSUE_GLSL_NAME: Record<Tissue, string> = {
  [Tissue.Air]: 'T_AIR',
  [Tissue.Skin]: 'T_SKIN',
  [Tissue.Fat]: 'T_FAT',
  [Tissue.Muscle]: 'T_MUSCLE',
  [Tissue.Liver]: 'T_LIVER',
  [Tissue.LiverCapsule]: 'T_CAPSULE',
  [Tissue.Blood]: 'T_BLOOD',
  [Tissue.VesselWallPortal]: 'T_WALL_PORTAL',
  [Tissue.VesselWallThin]: 'T_WALL_THIN',
  [Tissue.Diaphragm]: 'T_DIAPHRAGM',
  [Tissue.Lung]: 'T_LUNG',
  [Tissue.Bone]: 'T_BONE',
  [Tissue.Bowel]: 'T_BOWEL',
  [Tissue.BowelGas]: 'T_BOWELGAS',
  [Tissue.Fluid]: 'T_FLUID',
  [Tissue.ArteryWall]: 'T_ARTERYWALL',
  [Tissue.Cartilage]: 'T_CARTILAGE',
  [Tissue.RenalCortex]: 'T_RENAL_CORTEX',
  [Tissue.RenalMedulla]: 'T_RENAL_MEDULLA',
  [Tissue.RenalSinus]: 'T_RENAL_SINUS',
  [Tissue.PerirenalFat]: 'T_PERIRENAL',
  [Tissue.PleuralFluid]: 'T_PLEURAL_FLUID',
  [Tissue.Vertebra]: 'T_VERTEBRA',
  [Tissue.AirlessLung]: 'T_AIRLESS',
  [Tissue.LigamentumVenosum]: 'T_LIG_VENOSUM',
  [Tissue.RenalCapsule]: 'T_RENAL_CAPSULE',
  [Tissue.RenalPelvis]: 'T_RENAL_PELVIS',
  [Tissue.Psoas]: 'T_PSOAS',
  [Tissue.QuadratusLumborum]: 'T_QUADRATUS',
  [Tissue.RetroperitonealFat]: 'T_RETROFAT',
  [Tissue.Myocardium]: 'T_MYOCARDIUM',
  [Tissue.Spleen]: 'T_SPLEEN',
};

/** Lámina diafragmática bajo la cúpula (mm); la misma en TS, GLSL y el navegador 3D. */
export const DIAPHRAGM_THICKNESS_MM = 2.5;
/** Cápsula hepática (mm) al borde del parénquima. */
export const LIVER_CAPSULE_MM = 0.8;
/**
 * Tope de la distancia a la frontera del «resto» de la clasificación (intestino y, desde la decisión 81, psoas, cuadrado
 * lumbar y grasa retroperitoneal), mm.
 */
export const BOWEL_BD_CAP_MM = 5;

export interface TissueProps {
  name: string;
  /** Velocidad del sonido, m/s (IT'IS). */
  c: number;
  /** Densidad, kg/m³. */
  rho: number;
  /** Atenuación a 1 MHz, dB/cm. */
  alpha1: number;
  /** Exponente de frecuencia. */
  b: number;
  /** Amplitud relativa de retrodispersión difusa (hígado = 1). */
  backscatter: number;
  /** Tejido gaseoso: reflexión casi total y reverberación. */
  gas: boolean;
  /** Hueso: reflexión fuerte y sombra limpia. */
  bone: boolean;
  /**
   * Grumos de dispersores (σ log-uniforme de la potencia en células de 1,2 mm; 0 u omitido = moteado
   * plenamente desarrollado). Pocos dispersores dominantes: grasa del seno y perirrenal (decisión 56).
   */
  speckleClump?: number;
}

export const TISSUES: TissueProps[] = [
  { name: 'aire', c: 343, rho: 1.16, alpha1: 0.0034, b: 2, backscatter: 0, gas: true, bone: false },
  { name: 'piel', c: 1600, rho: 1100, alpha1: 0.9, b: 1.05, backscatter: 1.4, gas: false, bone: false },
  // Pared (decisión 62): la retrodispersión es la del interior del lóbulo de grasa (0,08: con la falda de
  // los septos y la mezcla en elevación, el interior mostrado queda a 0,52–0,58 del gris del hígado) y del
  // músculo entre estrías (0,35), hipoecoicos en las referencias; los septos, las estrías y las fascias los añaden
  // `ultrasound/wallTexture.ts` y las caras de `anatomy/interfaces.ts`. La grasa es la subcutánea y la
  // preperitoneal (la cara interna de la pared).
  { name: 'grasa de la pared', c: 1440, rho: 911, alpha1: 0.379, b: 1.086, backscatter: 0.08, gas: false, bone: false, speckleClump: 0.5 },
  { name: 'músculo', c: 1588, rho: 1090, alpha1: 0.617, b: 1.083, backscatter: 0.35, gas: false, bone: false },
  { name: 'hígado', c: 1586, rho: 1079, alpha1: 0.601, b: 1, backscatter: 1.0, gas: false, bone: false },
  { name: 'cápsula hepática', c: 1586, rho: 1079, alpha1: 0.601, b: 1, backscatter: 1.3, gas: false, bone: false },
  { name: 'sangre', c: 1578, rho: 1050, alpha1: 0.206, b: 1.05, backscatter: 0.008, gas: false, bone: false },
  // Pared portal: la vaina de Glisson, tejido fibroso y graso, es lo que distingue en la imagen una rama de la porta de una
  // suprahepática. lus-sim (decisión 92): 4,5, 13 dB sobre el hígado [ESTIMADO, sin medida en la base]; con 2,6 la pared, de
  // 0,8 a 1,2 mm, se promediaba con el hígado dentro del haz y el anillo apenas se distinguía
  { name: 'pared portal (periportal)', c: 1586, rho: 1079, alpha1: 0.7, b: 1, backscatter: 4.5, gas: false, bone: false },
  { name: 'pared venosa fina', c: 1586, rho: 1079, alpha1: 0.6, b: 1, backscatter: 0.7, gas: false, bone: false },
  // Diafragma: c, ρ y atenuación, las del músculo (IT'IS). Su retrodispersión no es la del músculo solo: la lámina de 2,5 mm reúne la
  // pleura diafragmática, el músculo fino o el tendón central y el peritoneo, que a 3,5 MHz no se separan, y se ve ecogénica con
  // cualquier incidencia; la cara lisa (`DiaphragmLiver`) solo brilla de frente. lus-sim (decisión 73): 4, 12 dB sobre el hígado
  // [ESTIMADO, sin medida en la base]; con 1,2 el diafragma no se veía entre el hígado y la consolidación ni entre el hígado y el líquido.
  // En pantalla queda por debajo de la línea pleural
  { name: 'diafragma', c: 1588, rho: 1090, alpha1: 0.617, b: 1.083, backscatter: 4, gas: false, bone: false },
  { name: 'pulmón (gas)', c: 343, rho: 1.16, alpha1: 0.0034, b: 2, backscatter: 0, gas: true, bone: false },
  // Hueso: c y ρ de IT'IS; la atenuación efectiva de una costilla (cortical + esponjosa, con su
  // dispersión) es la de las tablas clínicas, 13–26 dB/cm a 1 MHz (Bushberg, Essential Physics of
  // Medical Imaging, tabla de atenuaciones): la de IT'IS para cortical pura (4,7) dejaba pasar ~25 dB
  // tras una costilla y el tejido seguía visible dentro de la sombra (decisión 54).
  { name: 'hueso cortical', c: 3515, rho: 1908, alpha1: 20, b: 1, backscatter: 0.9, gas: false, bone: true },
  // el «resto» del abdomen (asas, mesenterio; la grasa retroperitoneal es un tejido propio desde la decisión 81): el
  // nivel lo da su textura, granulosa por los grumos. Decisión 68: 0,5 y no 1 (la del hígado y el bazo) [ESTIMADO, sin medida en la
  // base]: con la misma ecogenicidad, el hígado, el bazo y lo que los rodea eran un solo gris y sus bordes no se leían. Las asas vacías
  // son pared muscular (hipoecoica) y mesenterio; se baja lo que rodea, no se sube el órgano (la imagen no gana nivel)
  {
    name: 'intestino (pared/contenido)',
    c: 1570,
    rho: 1050,
    alpha1: 0.7,
    b: 1,
    backscatter: 0.5,
    gas: false,
    bone: false,
    speckleClump: 0.5,
  },
  { name: 'gas intestinal', c: 343, rho: 1.16, alpha1: 0.0034, b: 2, backscatter: 0, gas: true, bone: false },
  { name: 'líquido (bilis/ascitis)', c: 1482, rho: 994, alpha1: 0.0022, b: 1, backscatter: 0.002, gas: false, bone: false },
  { name: 'pared arterial', c: 1586, rho: 1079, alpha1: 0.7, b: 1, backscatter: 1.8, gas: false, bone: false },
  // cartílago hialino: homogéneo e hipoecoico (≈ 0,15), con el pericondrio como cara (decisión 62); su atenuación, la
  // del rango alto de la base (lus-sim, decisión 16: `COSTAL_CARTILAGE`; VExUS, 0,9)
  {
    name: 'cartílago costal',
    c: 1640,
    rho: 1100,
    alpha1: COSTAL_CARTILAGE.params.attenuationDbPerCmMHz.value,
    b: 1,
    backscatter: 0.15,
    gas: false,
    bone: false,
  },
  // Riñón (IT'IS: c 1560, ρ 1066, α 0,7·f^1,0). Corteza iso/ligeramente hipoecoica al hígado;
  // médula (pirámides) hipoecoica pero no negra, tenue en el adulto (−4,6 dB bajo la corteza; decisión 68); seno =
  // grasa + vasos, marcadamente ecogénico (E.3, B.5).
  { name: 'corteza renal', c: 1560, rho: 1066, alpha1: 0.7, b: 1, backscatter: 0.72, gas: false, bone: false },
  { name: 'médula renal', c: 1560, rho: 1066, alpha1: 0.6, b: 1, backscatter: 0.42, gas: false, bone: false },
  { name: 'seno renal', c: 1480, rho: 950, alpha1: 0.5, b: 1.1, backscatter: 2.3, gas: false, bone: false, speckleClump: 1.0 },
  { name: 'grasa perirrenal', c: 1450, rho: 920, alpha1: 0.45, b: 1.1, backscatter: 1.5, gas: false, bone: false, speckleClump: 0.8 },
  {
    name: 'líquido pleural',
    c: PLEURAL_FLUID.params.soundSpeed.value,
    rho: PLEURAL_FLUID.params.density.value,
    alpha1: PLEURAL_FLUID.params.attenuationDbPerCmMHz.value,
    b: 1,
    backscatter: PLEURAL_FLUID.params.backscatter.value,
    gas: false,
    bone: false,
  },
  // Vértebra: mismas propiedades que el hueso cortical; tejido aparte solo para rotular «columna»
  { name: 'vértebra', c: 3515, rho: 1908, alpha1: 20, b: 1, backscatter: 0.9, gas: false, bone: true },
  // Pulmón sin aire (lus-sim): gris homogéneo casi isoecoico con el hígado, con grumos finos; los bronquios con aire los pone la
  // pasada B (`organs/bronchogram.ts`)
  {
    name: 'pulmón sin aire',
    c: AIRLESS_LUNG.params.soundSpeed.value,
    rho: AIRLESS_LUNG.params.density.value,
    alpha1: AIRLESS_LUNG.params.attenuationDbPerCmMHz.value,
    b: 1,
    backscatter: AIRLESS_LUNG.params.backscatter.value,
    gas: false,
    bone: false,
    speckleClump: 0.4,
  },
  // Ligamento venoso: lámina fibrosa fina, muy ecogénica (línea brillante delante del caudado)
  { name: 'ligamento venoso', c: 1600, rho: 1100, alpha1: 0.8, b: 1, backscatter: 2.6, gas: false, bone: false },
  // Cápsula renal fibrosa (línea brillante que delimita el riñón) y pelvis con orina (anecoica)
  // cápsula renal: la línea la da sobre todo su cara especular (brilla de frente y se apaga en los bordes); la banda
  // difusa de 0,6 mm, más tenue (decisión 68: con 2,4 brillaba igual a cualquier incidencia, como un trazo)
  { name: 'cápsula renal', c: 1600, rho: 1100, alpha1: 0.8, b: 1, backscatter: 1.4, gas: false, bone: false },
  { name: 'pelvis renal (orina)', c: 1482, rho: 994, alpha1: 0.0022, b: 1, backscatter: 0.002, gas: false, bone: false },
  // Retroperitoneo (decisión 81): el psoas y el cuadrado lumbar son músculo estriado (IT'IS, como el de la pared), hipoecoico
  // entre los septos de sus fascículos, que añade `ultrasound/retroTexture.ts`; la grasa retroperitoneal, ecogénica y
  // granulosa como la perirrenal [ESTIMADO]
  // la retroperitoneal, la del «resto» (decisión 73; antes 0,8 y 1,4): a los dos lados del peritoneo parietal hay la misma grasa, la
  // del mesenterio y la pararrenal, y la base no da nada que las distinga. Con más, el compartimento se veía por sus bordes rectos, que
  // son del modelo y no de la anatomía
  { name: 'psoas', c: 1588, rho: 1090, alpha1: 0.617, b: 1.083, backscatter: 0.35, gas: false, bone: false },
  { name: 'cuadrado lumbar', c: 1588, rho: 1090, alpha1: 0.617, b: 1.083, backscatter: 0.35, gas: false, bone: false },
  { name: 'grasa retroperitoneal', c: 1450, rho: 920, alpha1: 0.45, b: 1.1, backscatter: 0.5, gas: false, bone: false, speckleClump: 0.8 },
  // Miocardio (lus-sim, decisión 18): la base no da sus propiedades acústicas (NO ENCONTRADO); c, ρ y atenuación, las del
  // músculo de IT'IS [ESTIMADO]; retrodispersión de gris medio, menor que la del hígado [ESTIMADO], sin la textura de la
  // pared (las estrías del músculo esquelético)
  { name: 'miocardio', c: 1588, rho: 1090, alpha1: 0.617, b: 1.083, backscatter: 0.5, gas: false, bone: false },
  // Bazo (lus-sim, decisión 37): c, ρ y la atenuación de IT'IS (la fila «Spleen» de su hoja: ρ 1089, c 1567,6, α0 4,3726
  // Np/m/MHz con b 1,3832: 4,3726·8,686/100 = 0,3798 dB/cm a 1 MHz). Decisión 114: sin la
  // heterogeneidad lenta del hígado (hetGain), de grano más fino y algo más ecogénico.
  {
    name: 'bazo',
    c: 1567.6,
    rho: 1089,
    alpha1: 0.3798,
    b: 1.3832,
    backscatter: SPLENIC_TEXTURE.params.backscatter.value,
    gas: false,
    bone: false,
  },
];

/** Impedancia acústica Z = ρc en MRayl. */
export function impedanceMRayl(t: Tissue): number {
  const p = TISSUES[t];
  return (p.rho * p.c) / 1e6;
}

/** Atenuación de amplitud (dB/cm) a la frecuencia f (MHz): α(f) = α1·f^b. */
export function attenuationDbPerCm(t: Tissue, fMHz: number): number {
  const p = TISSUES[t];
  return p.alpha1 * Math.pow(fMHz, p.b);
}

/** Coeficiente de reflexión de amplitud para incidencia normal entre dos tejidos. */
export function reflectionCoefficient(a: Tissue, b: Tissue): number {
  const za = impedanceMRayl(a);
  const zb = impedanceMRayl(b);
  return (zb - za) / (zb + za);
}
