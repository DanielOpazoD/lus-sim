import { defineParameters } from '../core/evidence';
import { SUBPLEURAL_AERATION, SUBPLEURAL_NODES, type LungAeration } from './lungAeration';
import type { PleuralEffusion } from './lungLesions';
import { bodyUp } from './posture';

/**
 * De la presión de llenado izquierda al agua pulmonar y a la aireación subpleural (lus-sim, decisión 52; la propuesta de
 * `docs/HEART_FAILURE.md`, capas 0–3 y el paso de la capa 4 al estado del paciente). El modelo nunca fija un número de líneas B
 * ni un puntaje (guía §5): calcula el agua extravascular de cada región y, de ella, la fracción de gas subpleural
 * (`lungAeration.ts`); las trampas, la imagen y la medida hacen el resto (decisión 51).
 *
 *  - **Capa 0, el mando.** PAI, PD2VI o PCWP, tratadas como una sola presión de llenado izquierda Pfill [SUPUESTO, la interfaz lo
 *    dice], o directamente el EVLWI. Fenotipo (FE preservada, reducida o sano) y presión auricular derecha (PAD).
 *  - **Capa 1, el agua en equilibrio.** Por región, EVLW_ss = EVLWI_0 + k·sp(Pc − P*), con sp la bisagra suavizada
 *    w·ln(1 + e^(x/w)) [SUPUESTO: no hay ajuste publicado], P* la de Imanishi (19 mmHg con FE preservada y 25 con FE reducida;
 *    el sano, [SUPUESTO]) y la PAD, que la baja (la presión venosa como poscarga linfática: asociación de Reddy, mecanismo en
 *    ovejas: `extrapolacion`).
 *  - **Capa 2, la cinética.** Cada región tiende a su equilibrio con un primer orden, τ de subida y τ de bajada distintas: la
 *    presión que sube no cambia las líneas B en el primer minuto (P-T8) y el agua sigue alta un rato tras bajar la presión.
 *  - **Capa 3, la postura y la gravedad** (decisión 52 bis): tres términos con evidencia propia. (a) La presión de llenado sube
 *    `supinePfillRiseMmHg` al acostarse (Santos 2015 mide 5 ± 4 mmHg entre supino y sentado). (b) La presión capilar de cada región
 *    es esa presión más 0,77 mmHg/cm por su profundidad bajo la aurícula izquierda **medida en la pleura, no en la piel**, repartida
 *    entre el eje vértice-base y el antero-posterior según la inclinación del tronco (45° sentado, 75° acostado) y transmitida al
 *    pulmón con `gravityTransmission`, menos en el eje antero-posterior (`dorsalTransmission`: la aireación dorsal baja poco,
 *    Appelberg 2007). Así el eje vértice-base **no desaparece en supino** (Schober 1985: en la IC supina las bases están muy
 *    aumentadas y los ápices casi normales). (c) Al acostarse se pierde capacidad residual funcional: el pulmón entero tiene algo
 *    menos de gas (`supineGasLoss`).
 *  - **Capa 4, al estado físico.** El agua de más de cada región quita gas al pulmón subpleural: φ = φ0 − β·ΔEVLW [SUPUESTO
 *    lineal, β calibrable contra Mayr: P-T1], y en decúbito se le resta además la capacidad residual perdida.
 *
 * Lo que no se encontró (`docs/HEART_FAILURE.md` §6) queda como parámetro estimado con rango, no como dato.
 */
export const HEMODYNAMICS = defineParameters('physiology.hemodynamics', {
  evlwiNormal: {
    value: 7.4,
    unit: 'mL/kg',
    range: [4.1, 10.7],
    evidence: 'documentado',
    sources: ['tagami-evlwnormal-2010'],
    note: 'Agua pulmonar extravascular indexada normal: 7,4 ± 3,3 mL/kg (30 autopsias, Tagami 2010)',
  },
  hingeHfpef: {
    value: 19,
    unit: 'mmHg',
    evidence: 'documentado',
    sources: ['imanishi-pcwp-2023'],
    note: 'Pivote de la PCWP a partir del cual suben las líneas B con FE preservada (texto de Imanishi 2023, 116 pacientes con IC aguda)',
  },
  hingeHfref: {
    value: 25,
    unit: 'mmHg',
    evidence: 'documentado',
    sources: ['imanishi-pcwp-2023'],
    note: 'Pivote con FE reducida (Imanishi 2023): los autores lo atribuyen a la remodelación linfática y vascular crónica',
  },
  hingeHealthy: {
    value: 22,
    unit: 'mmHg',
    range: [18, 26],
    evidence: 'estimado',
    sources: ['picano-aguapulmonar-2016'],
    note:
      'Pivote del sano [SUPUESTO, sin dato humano]: entre los de la IC; el umbral animal clásico de la PAI (Guyton y Lindsey, perros, ' +
      '≈ 23–24 mmHg) solo se leyó en fuente secundaria y no se usa',
  },
  slopeHfpef: {
    value: 1.2,
    unit: 'mL/kg por mmHg',
    range: [0.3, 3],
    evidence: 'estimado',
    sources: ['imanishi-pcwp-2023', 'mayr-evlw-2022'],
    note:
      'k por encima de la bisagra, FE preservada: sin valor publicado. Calibrado con la GPU real (decisión 52): con 1,2, 10 líneas en 8 ' +
      'zonas con PCWP 22 (P-T30: ≈ 8 con 19–24 mmHg) y 0 con 16',
  },
  slopeHfref: {
    value: 2.4,
    unit: 'mL/kg por mmHg',
    range: [0.3, 3],
    evidence: 'estimado',
    sources: ['imanishi-pcwp-2023', 'mayr-evlw-2022'],
    note:
      'k por encima de la bisagra, FE reducida: sin valor publicado. Calibrado con la GPU real (decisión 52): con 1,8 la suma de 8 zonas ' +
      'daba 17 con PCWP 28; con 2,4, la de P-T30 (≈ 24 con ≥ 25 mmHg)',
  },
  slopeHealthy: {
    value: 1.2,
    unit: 'mL/kg por mmHg',
    range: [0.3, 3],
    evidence: 'estimado',
    sources: ['picano-aguapulmonar-2016'],
    note: 'k del sano [SUPUESTO]: la de la FE preservada',
  },
  hingeWidth: {
    value: 1.5,
    unit: 'mmHg',
    range: [0.5, 4],
    evidence: 'estimado',
    sources: ['imanishi-pcwp-2023'],
    note: 'Ancho de la bisagra suavizada [SUPUESTO]: no hay ajuste publicado (bisagra, sigmoide ni logarítmico)',
  },
  rapHingeShift: {
    value: 0.3,
    unit: 'mmHg de pivote por mmHg de PAD',
    range: [0, 0.6],
    evidence: 'extrapolacion',
    sources: ['reddy-hfpef-2019', 'picano-aguapulmonar-2016'],
    note:
      'Cuánto baja el pivote cada mmHg de PAD por encima de 8: la PAD se asocia a las líneas B de esfuerzo (Reddy 2019: PAD ≥ 19 en ' +
      'el pico) y la presión venosa es la poscarga de la linfa (ovejas: extrapolación). Magnitud [SUPUESTO]',
  },
  tauUpMin: {
    value: 15,
    unit: 'min',
    range: [3, 60],
    evidence: 'extrapolacion',
    sources: ['reddy-hfpef-2019', 'gargani-oleico-2007'],
    note: 'Constante de subida: las líneas B aparecen en minutos de esfuerzo (Reddy); primera subida a los 15 min en el cerdo (Gargani)',
  },
  tauDownMin: {
    value: 500,
    unit: 'min',
    range: [70, 1900],
    evidence: 'estimado',
    sources: ['martindale-vni-2018', 'cortellaro-cinetica-2017'],
    note:
      'Constante de bajada: las t½ derivadas de los puntajes van de ≈ 48 min (VNI y nitratos, Martindale; τ ≈ 70 min) a ≈ 2,7 h y ' +
      'luego ≈ 22 h (Cortellaro; τ ≈ 3,9 h y 32 h). Son de puntajes, no del agua: se calibran contra P-T21. Vuelta a medir con la ' +
      'ley postural nueva y el detector real (decisión 52 bis): con el reparto de antes, más abierto, 180 min daban −56 % de ' +
      'líneas a las 3 h, la caída que publica Cortellaro (−54 %); con el reparto de ahora todas las regiones cruzan el umbral de ' +
      'las trampas a la vez y 180 min dejaban −96 %. Con 500 min la curva medida vuelve a la publicada (−50 % a las 3 h, −85 % a ' +
      'las 6) y los vértices se siguen aclarando antes que las bases',
  },
  hydrostaticGradient: {
    value: 0.77,
    unit: 'mmHg/cm',
    evidence: 'derivado',
    sources: ['picano-aguapulmonar-2016'],
    note: 'ρ·g de la sangre (1,05 g/mL): 1,05 × 980,7 / 1333 = 0,77 mmHg por cm de altura (cálculo físico)',
  },
  gravityTransmission: {
    value: 0.45,
    unit: 'fracción',
    range: [0.2, 1],
    evidence: 'estimado',
    sources: ['picano-aguapulmonar-2016', 'imanishi-pcwp-2023'],
    note:
      'Fracción del gradiente hidrostático que llega a la presión capilar efectiva [SUPUESTO]: la perfusión regional, el ' +
      'reclutamiento vascular y la linfa se la comen en parte. Recalibrada con la GPU real y el detector (decisión 52 bis): con ' +
      '0,45 la suma de 8 zonas del paciente 2 sentado (PCWP 26,5, FE reducida, PAD 10; un clip en el centro de cada zona, como el ' +
      'alumno y las cohortes) es 29, dentro de la meta de Palazzuoli 2022 (32, RIC 27–38), el reparto crece del vértice a la base ' +
      'y ninguna zona satura',
  },
  dorsalTransmission: {
    value: 0.3,
    unit: 'fracción',
    range: [0.05, 0.4],
    evidence: 'derivado',
    sources: ['schober-supino-1985', 'appelberg-aireacion-2007', 'mazzola-zonas-2021'],
    note:
      'Cuánto del gradiente antero-posterior llega a la aireación, comparado con el del eje vértice-base. En la IC acostada medida ' +
      'con PET el agua de las bases está muy aumentada y la de los vértices se desvía poco de la normal (Schober 1985): el eje ' +
      'vértice-base no desaparece al acostarse, luego el dorsal no se lleva todo el gradiente. El desnivel ventral-dorsal de ' +
      'aireación que mide Appelberg 2007 en supino (dorsal −9 %, ventral +6 % entre vigilia y sueño) es pequeño frente al que daría ' +
      'el gradiente entero en 20 cm de tórax. Con 0,30, el reparto medido por sitio da 1,6 veces más líneas atrás que en lo ' +
      'anterolateral, la relación de Mazzola 2021 (2,44 frente a 1,65)',
  },
  supinePfillRiseMmHg: {
    value: 0.25,
    unit: 'mmHg',
    range: [0, 6],
    evidence: 'estimado',
    sources: ['santos-ee-2015', 'faggiano-postura-1998', 'frasure-postura-2015', 'marino-tiempo-2016'],
    note:
      'Cuánto sube la presión de llenado al acostarse. Documentado: en 118 pacientes con disnea no explicada la PCWP invasiva baja ' +
      '5 ± 4 mmHg al pasar de supino a sentado (Santos 2015); no es universal (Faggiano 1998 la vio subir en 9 de 32 al sentarse). ' +
      'El valor es una CALIBRACIÓN muy por debajo de esa cifra: la cadena convierte 1 mmHg en ≈ 12 líneas de la suma de 8 zonas, ' +
      'diez veces lo que miden las series junto a la cama (Frasure 2015: puntaje 6 supino frente a 5 sentado; Marino 2016, en ' +
      'síndrome nefrótico: 12 líneas a los 5 min y 16 a los 60), y con los 4 mmHg enteros todas las zonas saturan. Con 0,25 mmHg y ' +
      '`supineGasLoss`, un clip en el centro de cada zona del paciente 2 suma 29 sentado y 33, 38 y 41 a los 5, 15 y 60 min de ' +
      'acostarse: × 1,13, 1,30 y 1,39 (`hf-partial-calibration`)',
  },
  supineGasLoss: {
    value: 0.045,
    unit: 'fracción',
    range: [0.02, 0.2],
    evidence: 'extrapolacion',
    sources: ['ibanez-crf-1982', 'yasuda-crepitos-1997', 'spyratos-volumenes-2011'],
    note:
      'Parte del gas subpleural que se pierde al acostarse por la caída de la capacidad residual funcional: la CRF siempre baja de ' +
      'sentado a supino (100 sanos, Ibañez 1982) y en los cardiópatas con crépitos posturales el volumen de cierre supera la CRF y ' +
      'la ventilación basal cae (Yasuda 1997). La fracción exacta es [SUPUESTO], calibrada con la GPU: φ′ = (1 − λ)φ / (1 − λφ), ' +
      'la del mismo tejido con menos aire. Es el término inmediato de la postura (la capacidad residual cae al acostarse, sin ' +
      'esperar al agua): da el +13 % de líneas a los 5 min, antes de que el agua se reparta',
  },
  effusionTauDownMin: {
    value: 1800,
    unit: 'min',
    range: [600, 5000],
    evidence: 'derivado',
    sources: ['lindner-derrame-2020'],
    note:
      'Constante de tiempo con que el derrame pleural se reabsorbe cuando baja la congestión: en 188 ingresos por IC aguda el ' +
      'derrame bajó en el 75 % durante la estancia (mediana 6 días), un tercio lo resolvió y el 47 % seguía al alta (Lindner 2020). ' +
      'Con 30 h de τ (t½ ≈ 21 h) la mayor parte se reabsorbe en esos 6 días y lo que queda es el derrame de la congestión que ' +
      'persiste. Es diez veces la del agua del pulmón: esa diferencia es la lección',
  },
  effusionTauUpMin: {
    value: 360,
    unit: 'min',
    range: [60, 1440],
    evidence: 'estimado',
    sources: ['lindner-derrame-2020'],
    note: 'Constante de tiempo de formación del derrame al subir la congestión [SUPUESTO]: más rápida que la reabsorción, que pasa por la linfa pleural',
  },
  gasPerEvlwi: {
    value: 0.035,
    unit: 'fracción por mL/kg',
    range: [0.013, 0.05],
    evidence: 'estimado',
    sources: ['mayr-evlw-2022', 'cressoni-tacnormal-2013'],
    note:
      'Gas subpleural que quita cada mL/kg de agua de más en la región: con el agua desplazando gas en un pulmón de ≈ 75 mL/kg ' +
      '(tejido normal ≈ 15 g/kg, Cressoni, a φ0 = 0,80) sería 0,013. Calibrado con la GPU real contra Mayr (BL28 ≈ 2,23·EVLWI − 8,4, ' +
      'P-T1), medido con el detector en los 28 sitios: con 0,035, 0 / 23 / 127 líneas con EVLWI 10 / 15 / 20 (Mayr: 14 / 25 / 36). ' +
      'Coincide en 15; por debajo no hay líneas hasta ≈ 12 mL/kg y por encima satura antes (decisión 52, `hf-partial-calibration`)',
  },
  laHeightMm: {
    value: 60,
    unit: 'mm',
    range: [30, 90],
    evidence: 'estimado',
    sources: ['gray-anatomia-1918'],
    note: 'Altura de la aurícula izquierda sobre el xifoides (detrás del cuerpo del esternón, T6–T8) [SUPUESTO]',
  },
  laDepthMm: {
    value: -20,
    unit: 'mm',
    range: [-50, 10],
    evidence: 'estimado',
    sources: ['gray-anatomia-1918'],
    note: 'Coordenada anteroposterior de la aurícula izquierda (y; el centro del tronco es 0, la piel anterior +113) [SUPUESTO]',
  },
});

const HP = HEMODYNAMICS.params;

export type Phenotype = 'hfpef' | 'hfref' | 'healthy';
export type FillingControl = { kind: 'lap' | 'lvedp' | 'pcwp'; mmHg: number } | { kind: 'evlwi'; mlKg: number };

/** El mando hemodinámico (capa 0). */
export interface HemodynamicInput {
  control: FillingControl;
  phenotype: Phenotype;
  /** Presión auricular derecha (mmHg). */
  rapMmHg: number;
}

/** El pivote de la bisagra del fenotipo, bajado por la PAD sobre 8 mmHg. */
export function hingeMmHg(phenotype: Phenotype, rapMmHg: number): number {
  const base = phenotype === 'hfpef' ? HP.hingeHfpef.value : phenotype === 'hfref' ? HP.hingeHfref.value : HP.hingeHealthy.value;
  return base - HP.rapHingeShift.value * Math.max(0, rapMmHg - 8);
}

export function slopeMlKgPerMmHg(phenotype: Phenotype): number {
  return phenotype === 'hfpef' ? HP.slopeHfpef.value : phenotype === 'hfref' ? HP.slopeHfref.value : HP.slopeHealthy.value;
}

/** Bisagra suavizada: w·ln(1 + e^(x/w)), estable para x grande. */
export function softHinge(x: number, w = HP.hingeWidth.value): number {
  const t = x / w;
  return w * (t > 30 ? t : Math.log1p(Math.exp(t)));
}

/**
 * Valores de calibración (solo el banco de calibración de la decisión 52 los cambia; por omisión, los del registro): la
 * amortiguación de la gravedad, el gas por mL/kg y un factor de las pendientes k.
 */
export interface HemodynamicCalibration {
  /** Fracción del gradiente hidrostático que llega a la presión capilar efectiva. */
  gravityTransmission: number;
  /** La misma fracción en el eje antero-posterior, relativa a la anterior. */
  dorsalTransmission: number;
  /** Cuánto sube la presión de llenado al acostarse (mmHg). */
  supinePfillRiseMmHg: number;
  /** Gas que se pierde al acostarse (fracción del que queda). */
  supineGasLoss: number;
  gasPerEvlwi: number;
  slopeScale: number;
  /** Constantes de tiempo del agua (min), para barrerlas sin recompilar. */
  tauUpMin: number;
  tauDownMin: number;
}
export const DEFAULT_CALIBRATION: Readonly<HemodynamicCalibration> = Object.freeze({
  gravityTransmission: HP.gravityTransmission.value,
  dorsalTransmission: HP.dorsalTransmission.value,
  supinePfillRiseMmHg: HP.supinePfillRiseMmHg.value,
  supineGasLoss: HP.supineGasLoss.value,
  gasPerEvlwi: HP.gasPerEvlwi.value,
  slopeScale: 1,
  tauUpMin: HP.tauUpMin.value,
  tauDownMin: HP.tauDownMin.value,
});

/** El agua de más en equilibrio (mL/kg) de una región con presión capilar `pc` (capa 1). */
export function regionalExcessSs(
  pc: number,
  phenotype: Phenotype,
  rapMmHg: number,
  cal: Readonly<HemodynamicCalibration> = DEFAULT_CALIBRATION,
): number {
  return cal.slopeScale * slopeMlKgPerMmHg(phenotype) * softHinge(pc - hingeMmHg(phenotype, rapMmHg));
}

/** Postura del paciente, la que decide la dirección de la gravedad. */
export type Position = 'supine' | 'sitting';

/**
 * Profundidad (cm) de una región bajo la aurícula izquierda, por eje del cuerpo: no depende de la postura, que solo decide hacia
 * dónde tira la gravedad (`gravityMmHg`).
 */
export interface RegionDepth {
  /** Eje vértice-base: positivo por debajo de la aurícula. */
  apexBaseCm: number;
  /** Eje antero-posterior: positivo por detrás de ella. */
  dorsalCm: number;
}

/**
 * La profundidad por eje de un punto **de la pleura** (mm; `y` antero-posterior, `z` altura). Medirla en la piel, como se hacía
 * antes, exageraba el eje antero-posterior: la pleura está 2–4 cm por dentro (`docs/knowledge/physics.md`, G2).
 */
export function regionDepth(yMm: number, zMm: number): RegionDepth {
  return { apexBaseCm: (HP.laHeightMm.value - zMm) / 10, dorsalCm: (HP.laDepthMm.value - yMm) / 10 };
}

/** Lo que la gravedad suma a la presión capilar de una región en esa postura (mmHg; capa 3). */
export function gravityMmHg(d: RegionDepth, position: Position, cal: Readonly<HemodynamicCalibration> = DEFAULT_CALIBRATION): number {
  const up = bodyUp(position);
  const along = up.z * d.apexBaseCm + up.y * cal.dorsalTransmission * d.dorsalCm;
  return HP.hydrostaticGradient.value * cal.gravityTransmission * along;
}

/** La presión de llenado efectiva de la postura: acostado sube `supinePfillRiseMmHg` (capa 3a). */
export function fillingPressureMmHg(
  pfill: number,
  position: Position,
  cal: Readonly<HemodynamicCalibration> = DEFAULT_CALIBRATION,
): number {
  return pfill + (position === 'supine' ? cal.supinePfillRiseMmHg : 0);
}

/** La presión capilar de una región (capa 3): la de llenado de la postura más lo que le suma la gravedad. */
export function regionalPressure(
  pfill: number,
  d: RegionDepth,
  position: Position,
  cal: Readonly<HemodynamicCalibration> = DEFAULT_CALIBRATION,
): number {
  return fillingPressureMmHg(pfill, position, cal) + gravityMmHg(d, position, cal);
}

/** EVLWI global de un reparto regional (la media de las regiones de pulmón, equiponderadas). */
export function globalEvlwi(excess: readonly number[], lungNodes: readonly boolean[]): number {
  let s = 0;
  let n = 0;
  for (let i = 0; i < excess.length; i++)
    if (lungNodes[i]) {
      s += excess[i];
      n++;
    }
  return HP.evlwiNormal.value + (n ? s / n : 0);
}

/**
 * El agua de más en equilibrio de cada nodo de la rejilla. Con una presión, la de su bisagra a su altura; con el EVLWI, la
 * presión equivalente (bisección) que da ese EVLWI global con el mismo reparto por la gravedad.
 */
export function steadyExcess(
  input: HemodynamicInput,
  depths: readonly RegionDepth[],
  lungNodes: readonly boolean[],
  position: Position,
  cal: Readonly<HemodynamicCalibration> = DEFAULT_CALIBRATION,
): number[] {
  const at = (pfill: number) =>
    depths.map((d) => regionalExcessSs(regionalPressure(pfill, d, position, cal), input.phenotype, input.rapMmHg, cal));
  const c = input.control;
  if (c.kind !== 'evlwi') return at(c.mmHg);
  const target = c.mlKg;
  if (target <= HP.evlwiNormal.value) {
    // por debajo del normal no se quita agua: el reparto normal
    return depths.map(() => 0);
  }
  let lo = -40;
  let hi = 120;
  for (let k = 0; k < 60; k++) {
    const mid = 0.5 * (lo + hi);
    if (globalEvlwi(at(mid), lungNodes) < target) lo = mid;
    else hi = mid;
  }
  return at(0.5 * (lo + hi));
}

/** Un paso de la cinética (capa 2): cada nodo tiende a su equilibrio con τ de subida o de bajada; `dtS` en segundos. */
export function relaxExcess(
  current: readonly number[],
  target: readonly number[],
  dtS: number,
  cal: Readonly<HemodynamicCalibration> = DEFAULT_CALIBRATION,
): number[] {
  return current.map((e, i) => {
    const tau = (target[i] > e ? cal.tauUpMin : cal.tauDownMin) * 60;
    return target[i] + (e - target[i]) * Math.exp(-Math.max(0, dtS) / tau);
  });
}

/**
 * La aireación subpleural del paciente con ese agua de más (capa 4). Acostado, el mismo tejido lleva además menos aire porque la
 * capacidad residual funcional baja: φ′ = (1 − λ)φ / (1 − λφ), el gas que queda al perder la fracción λ del volumen aireado.
 */
export function aerationFromExcess(
  excess: readonly number[],
  position: Position,
  cal: Readonly<HemodynamicCalibration> = DEFAULT_CALIBRATION,
): LungAeration {
  if (excess.length !== SUBPLEURAL_NODES) throw new RangeError(`aerationFromExcess: ${excess.length} nodos`);
  const g0 = SUBPLEURAL_AERATION.params.normalGasFraction.value;
  const lambda = position === 'supine' ? cal.supineGasLoss : 0;
  return {
    gas: excess.map((e) => {
      const g = Math.min(g0, g0 - cal.gasPerEvlwi * Math.max(0, e));
      return Math.max(0.05, (g * (1 - lambda)) / (1 - lambda * g));
    }),
  };
}

/**
 * El derrame pleural de un paciente sigue a la congestión del pulmón, pero mucho más despacio que las líneas B (`effusionTau*`):
 * el volumen de equilibrio es el de su ficha escalado por el agua de más que el mando pide ahora frente a la que lo acompañaba
 * (`refExcess`, mL/kg). Con una congestión de referencia que no llega a 0,5 mL/kg no hay nada que escalar y el derrame se queda
 * como está: es un dato del caso, no una consecuencia calculada [SUPUESTO; no hay serie que ligue el volumen del derrame con el
 * agua pulmonar].
 */
export function effusionTargetMl(base: PleuralEffusion, refExcess: number, nowExcess: number): PleuralEffusion {
  if (!(refExcess > 0.5)) return base;
  const k = Math.min(1.5, Math.max(0, nowExcess / refExcess));
  return { rightMl: base.rightMl * k, leftMl: base.leftMl * k };
}

/** Un paso de la cinética del derrame (mL), con su τ de formación o de reabsorción. */
export function relaxEffusion(current: PleuralEffusion, target: PleuralEffusion, dtS: number): PleuralEffusion {
  const one = (c: number, t: number): number => {
    const tau = (t > c ? HP.effusionTauUpMin.value : HP.effusionTauDownMin.value) * 60;
    return t + (c - t) * Math.exp(-Math.max(0, dtS) / tau);
  };
  return { rightMl: one(current.rightMl, target.rightMl), leftMl: one(current.leftMl, target.leftMl) };
}
