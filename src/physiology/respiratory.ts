import { defineParameters } from '../core/evidence';
import { cmH2OToMmHg } from '../core/units';
import type { PatientState } from './patientState';

/**
 * Excursión craneocaudal del diafragma en supino (lus-sim, decisión 22): la de la base (`docs/knowledge/anatomy.md` §2, meta
 * A-T13) en lugar de los 10 y 30 mm de VExUS, que el paso C4 (decisión 19) había dejado porque su campo respiratorio se
 * plegaba con 53 mm (`anatomy/deformation.ts`).
 */
export const DIAPHRAGM_EXCURSION = defineParameters('physiology.diaphragmExcursion', {
  quietMm: {
    value: 16,
    unit: 'mm',
    range: [9, 28],
    evidence: 'derivado',
    sources: ['santana-diafragmarevision-2020', 'boussuges-excursion-2021'],
    note:
      'Respiración tranquila en supino: 1,5 cm (Gerscovich, supino, n = 23) y 1,5 ± 0,4 (Cardenas, semisentado a 45°), los ' +
      'dos vía Santana (tabla 2); sentado, 1,7–2,0 (Boussuges, tablas 1–2: mujeres 1,7 a los dos lados, hombres 1,9 a la ' +
      'derecha y 2,0 a la izquierda): 1,6 cm. El rango, el LIN–LSN de los hombres sentados de Boussuges (tabla 1). La misma en ' +
      'la mujer: en supino la base no la separa por sexo',
  },
  deepMm: {
    value: 53,
    unit: 'mm',
    range: [31, 75],
    evidence: 'documentado',
    sources: ['santana-diafragmarevision-2020', 'boussuges-excursion-2021'],
    note:
      'Inspiración profunda en supino, hombres: 5,3 ± 1,1 cm (Kantarci, n = 160, vía Santana, tabla 2). El rango, la media ± 2 ' +
      'DE. Sentado es mayor: 6,6 ± 1,3 (Boussuges, tabla 1)',
  },
  deepFemaleMm: {
    value: 47,
    unit: 'mm',
    range: [27, 67],
    evidence: 'documentado',
    sources: ['santana-diafragmarevision-2020', 'boussuges-excursion-2021'],
    note:
      'Inspiración profunda en supino, mujeres: 4,7 ± 1,0 cm (Kantarci, vía Santana, tabla 2); el rango, la media ± 2 DE. El ' +
      'sexo cambia la excursión en todas las maniobras (Boussuges, tabla 3). La variante de mujer del tórax (`habitus.chest`)',
  },
  breathDepthSpread: {
    value: 0.25,
    unit: 'fracción',
    range: [0, 0.4],
    evidence: 'estimado',
    sources: ['tobin-variabilidad-1988'],
    note:
      'Decisión 100: cuánto se aparta, como mucho, la profundidad de una respiración tranquila de la media (16 mm: de 12 a 20). El ' +
      'coeficiente de variación que resulta es del 13 %. Tobin midió 33 ± 15 % en el volumen corriente de 65 sanos despiertos durante ' +
      '15 min, con suspiros; aquí, menos de la mitad, la de quien respira quieto mientras se le explora [ESTIMACIÓN PROPIA]',
  },
  breathRateSpread: {
    value: 0.1,
    unit: 'fracción',
    range: [0, 0.15],
    evidence: 'estimado',
    sources: ['tobin-variabilidad-1988'],
    note:
      'Decisión 100: amplitud de cada una de las dos ondas lentas que aceleran y frenan el ritmo (hasta ± 20 % juntas; coeficiente de ' +
      'variación del 10 %). Tobin midió 21 ± 12 % en la frecuencia; aquí, la mitad [ESTIMACIÓN PROPIA]',
  },
});

/**
 * Decisión 100: con `steady`, la respiración tranquila vuelve a ser regular. Lo activan las pruebas de extremo a extremo (`main.ts`): sus
 * bancos miden con la respiración media, y lo que leen no puede depender de la respiración en la que caiga el arranque.
 */
export const BREATHING = { steady: false };

/** Las dos ondas lentas del ritmo: lo que dura cada una, en respiraciones. Sin razón entera entre ellas, la serie no se repite a la vista. */
const RATE_WAVES = [3.7, 6.3] as const;

/**
 * Decisión 100: el reloj de la respiración tranquila, en respiraciones, a los t segundos con `period` de media. Se adelanta y se atrasa
 * con dos ondas lentas, sin dejar de avanzar; en t = 0 vale 0 y marcha al ritmo medio. Con `spread` 0, t / period.
 */
export function breathClock(t: number, period: number, spread = DIAPHRAGM_EXCURSION.params.breathRateSpread.value): number {
  let c = t / period;
  for (const w of RATE_WAVES) c += ((spread * w) / (2 * Math.PI)) * (1 - Math.cos((2 * Math.PI * t) / (period * w)));
  return c;
}

/** El ritmo del reloj en t, respecto al medio (1 = el medio): la derivada de `breathClock` por `period`. */
export function breathPace(t: number, period: number, spread = DIAPHRAGM_EXCURSION.params.breathRateSpread.value): number {
  let r = 1;
  for (const w of RATE_WAVES) r += spread * Math.sin((2 * Math.PI * t) / (period * w));
  return r;
}

/**
 * Decisión 100: la profundidad de la respiración número `k`, respecto a la media (1 = la media). Dos ondas sobre el número de respiración,
 * con el ángulo áureo: vecinas parecidas, sin repetirse; la primera (k = 0) es la media.
 */
export function breathDepth(k: number, spread = DIAPHRAGM_EXCURSION.params.breathDepthSpread.value): number {
  return 1 + spread * (0.6 * Math.sin(2.399963 * k) + 0.4 * Math.sin(0.71 * k));
}

/**
 * Modelo respiratorio (guía §15; base B.4 y D.6): una fase compartida que
 * produce (1) fracción de volumen inspirado v(t) ∈ [0,1], (2) presión pleural,
 * (3) presión abdominal y (4) amplitud de desplazamiento diafragmático.
 *
 * Espontánea: inspiración activa (presión pleural más negativa, presión
 * abdominal algo mayor por descenso diafragmático). Presión positiva: la
 * inspiración eleva la presión pleural. La PEEP se transmite a la pleura con
 * una fracción (hoja consolidada) en los dos modos: con respiración espontánea
 * es una CPAP (decisión 79); lo que sube la PAD lo decide el lazo cerrado
 * (`circulation.ts`). Todos los coeficientes son [EXTRAPOLACIÓN PROPIA] /
 * NEEDS_CALIBRATION.
 */
export interface RespiratorySample {
  /** Fase 0–1 del ciclo respiratorio. */
  phase: number;
  /** Fracción de volumen inspirado 0–1. */
  volume: number;
  /** dv/dt (1/s), útil para velocidades tisulares. */
  volumeRate: number;
  pleuralMmHg: number;
  abdominalMmHg: number;
  /** Desplazamiento caudal del diafragma/hígado respecto a espiración, mm (≥0). */
  diaphragmCaudalMm: number;
  /** Velocidad caudal del diafragma, mm/s. */
  diaphragmVelocityMmS: number;
}

const PLEURAL_BASELINE_MMHG = cmH2OToMmHg(-5);
const PLEURAL_SWING_SPONT_MMHG = cmH2OToMmHg(-3);
const PLEURAL_SWING_PPV_MMHG = cmH2OToMmHg(6);
/** Fracción de la PEEP que llega a la pleura (hoja consolidada). */
export const PEEP_PLEURAL_TRANSMISSION = 0.4;
const ABDOMINAL_SWING_SPONT_MMHG = 1.0;
const ABDOMINAL_SWING_PPV_MMHG = 1.0;

/** Subida de la presión pleural de fin de espiración que da una PEEP (mmHg). */
export function peepPleuralShiftMmHg(peepCmH2O: number): number {
  return cmH2OToMmHg(peepCmH2O) * PEEP_PLEURAL_TRANSMISSION;
}

export class RespiratoryModel {
  /** PEEP vigente (cmH₂O): la del caso; el motor la cambia con la intervención (decisión 79). */
  peepCmH2O: number;

  constructor(private readonly patient: PatientState) {
    this.peepCmH2O = patient.peepCmH2O;
  }

  /**
   * Excursión craneocaudal del diafragma para el patrón (lus-sim, decisión 22: la de la base en supino, `DIAPHRAGM_EXCURSION`:
   * 16 mm tranquila, 53 profunda y 47 profunda en la mujer; en VExUS, B.6: 10 mm tranquila y 30 profunda).
   */
  excursionMm(): number {
    switch (this.patient.respiratoryPattern) {
      case 'deep':
      case 'apnea-inspiratory':
        return this.patient.habitus.chest?.sex === 'female'
          ? DIAPHRAGM_EXCURSION.params.deepFemaleMm.value
          : DIAPHRAGM_EXCURSION.params.deepMm.value;
      default:
        return DIAPHRAGM_EXCURSION.params.quietMm.value;
    }
  }

  /** La respiración tranquila y espontánea no es un metrónomo (decisión 100); la profunda que se pide y la del ventilador, sí. */
  private get varies(): boolean {
    return !BREATHING.steady && this.patient.respiratoryPattern === 'quiet' && this.patient.ventilation === 'spontaneous';
  }

  /** Lo que dura (s) la respiración que empieza en t: lo que tarda en volver a la misma fase. La media, donde el ritmo no varía. */
  breathSeconds(t: number): number {
    const period = 60 / this.patient.respiratoryRateMin;
    if (!this.varies) return period;
    const goal = breathClock(t, period) + 1;
    let lo = 0.5 * period;
    let hi = 2 * period;
    for (let i = 0; i < 40; i++) {
      const mid = 0.5 * (lo + hi);
      if (breathClock(t + mid, period) < goal) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  }

  sample(t: number): RespiratorySample {
    const p = this.patient;
    const mean = 60 / p.respiratoryRateMin;
    const varies = this.varies;
    const clock = varies ? breathClock(t, mean) : t / mean;
    const phase = ((clock % 1) + 1) % 1;
    // lo que dura un ciclo al ritmo de este instante, y la profundidad de esta respiración
    const period = varies ? mean / breathPace(t, mean) : mean;
    const depth = varies ? breathDepth(Math.floor(clock)) : 1;
    let volume: number;
    let volumeRate: number;
    const pattern = p.respiratoryPattern;
    if (pattern === 'apnea-expiratory') {
      volume = 0;
      volumeRate = 0;
    } else if (pattern === 'apnea-inspiratory') {
      volume = 1;
      volumeRate = 0;
    } else {
      // Inspiración 40 % del ciclo (coseno elevado), espiración 50 % (decaimiento
      // suave), pausa espiratoria 10 %.
      const ti = 0.4;
      const te = 0.5;
      if (phase < ti) {
        const u = phase / ti;
        volume = 0.5 - 0.5 * Math.cos(Math.PI * u);
        volumeRate = (0.5 * Math.PI * Math.sin(Math.PI * u)) / (ti * period);
      } else if (phase < ti + te) {
        const u = (phase - ti) / te;
        // Decaimiento tipo (1−u)^2 suavizado con coseno para derivada continua.
        volume = 0.5 + 0.5 * Math.cos(Math.PI * u);
        volumeRate = (-0.5 * Math.PI * Math.sin(Math.PI * u)) / (te * period);
      } else {
        volume = 0;
        volumeRate = 0;
      }
    }
    const excursion = this.excursionMm() * depth;
    const spontaneous = p.ventilation === 'spontaneous';
    const pleural =
      PLEURAL_BASELINE_MMHG +
      peepPleuralShiftMmHg(this.peepCmH2O) +
      (spontaneous ? PLEURAL_SWING_SPONT_MMHG : PLEURAL_SWING_PPV_MMHG) * volume;
    const abdominal = p.intraAbdominalPressureMmHg + (spontaneous ? ABDOMINAL_SWING_SPONT_MMHG : ABDOMINAL_SWING_PPV_MMHG) * volume;
    return {
      phase,
      volume,
      volumeRate,
      pleuralMmHg: pleural,
      abdominalMmHg: abdominal,
      diaphragmCaudalMm: excursion * volume,
      diaphragmVelocityMmS: excursion * volumeRate,
    };
  }

  /** Presión pleural de fin de espiración (para centrar la PAD «al final de espiración»). */
  pleuralAtEndExpiration(): number {
    return PLEURAL_BASELINE_MMHG + peepPleuralShiftMmHg(this.peepCmH2O);
  }
}
