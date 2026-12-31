import { lungLesionRuntime } from '../anatomy/organs/lungLesionRuntime';
import { clipBLines, detectBLines, type BLineFrame, type PolarFrame } from '../measure/bLines';
import { BREATH_CLIP } from '../measure/breathClip';
import { pleuralSliding, type PleuralSliding } from '../measure/pleuralSliding';
import { clipSolid, detectSolid, LUNG_SOLID, type SolidFrame } from '../measure/lungSolid';
import { hasLesions } from '../physiology/lungLesions';
import type { ProbePose } from '../probe/probe';
import { DEFAULT_BMODE, displayLevelDb, type BModeSettings, type EnvelopeRead } from '../ultrasound/renderer';
import type { Simulator } from './simulator';

/**
 * Un clip medido con los detectores (lus-sim, decisiones 51, 52 y 82): los cuadros de la mirada 0 en una pose, su nivel en dB con el
 * negro del preajuste por suelo, las líneas B de `measure/bLines.ts`, el tejido, el líquido y la pleura de `measure/lungSolid.ts` y el
 * deslizamiento de `measure/pleuralSliding.ts`, todo sobre los mismos cuadros: los de una respiración entera. Lo usan los ganchos de
 * prueba y el panel de insuficiencia cardiaca (separado del banco de la equivalencia, que lleva el gemelo TS de las trampas).
 */
export interface BLineClip {
  /** El peor cuadro (el que manda) y los conteos de todos. */
  clip: BLineFrame;
  /** Lo que no es aire bajo la pared: consolidación, derrame, pleura irregular. */
  solid: SolidFrame;
  /** Si la pleura se desliza (decisión 79); null en un clip que no dura una respiración. */
  sliding: PleuralSliding | null;
  counts: number[];
  /** Posiciones (línea) de las líneas B de cada cuadro. */
  positions: number[][];
  /**
   * Diagnóstico: la pleura que el detector halló en la imagen frente a la de la anatomía (A0), en el último cuadro: líneas con
   * pleura en las dos, cuántas a ≤ 1,5 mm, y las que el detector ve sin que la anatomía tenga pleura (deberían ser 0).
   */
  pleura: { both: number; within: number; extra: number };
}

export interface ClipOptions {
  pose?: ProbePose;
  /** Un clip corto, de estos cuadros cada `intervalS` s: el de la calibración de las líneas B. Sin ellos, una respiración entera. */
  frames?: number;
  intervalS?: number;
  capture?: (frame: BLineFrame, selected: BLineFrame) => void;
}

/**
 * Un clip en `pose` (o en la actual), medido en la mirada 0. Sin imagen (el contexto de WebGL
 * perdido) o con las lesiones del paciente aún por llegar no mide: un cuadro vacío se leería como un pulmón sin nada.
 */
export function bLineClip(sim: Simulator, opts: ClipOptions): BLineClip {
  if (hasLesions(sim.patient.lesions) && !lungLesionRuntime())
    throw new Error('El pulmón de este paciente todavía se está cargando. Vuelve a medir en un momento.');
  // se mide la mirada 0, esté como esté el interruptor de la composición: es un ajuste de cómo se ve, y vuelve a donde estaba
  const { equipment } = sim;
  if (equipment.bmode.compound) sim.equipment = { ...equipment, bmode: { ...equipment.bmode, compound: false } };
  try {
    return readClip(sim, opts);
  } finally {
    sim.equipment = equipment;
  }
}

function readClip(sim: Simulator, opts: ClipOptions): BLineClip {
  if (opts.pose) sim.setPose(opts.pose);
  sim.advance(0.5);
  const breath = opts.frames === undefined;
  const n = opts.frames ?? BREATH_CLIP.params.frames.value;
  // una respiración del paciente, la que empieza ahora (decisión 100: no duran todas lo mismo)
  const dt = breath ? sim.physiology.respiratory.breathSeconds(sim.sample.t) / n : (opts.intervalS ?? 0.5);
  const frames: BLineFrame[] = [];
  const solids: SolidFrame[] = [];
  const polar: PolarFrame[] = [];
  for (let k = 0; k < n; k++) {
    sim.advance(dt);
    sim.render();
    const env = sim.renderer.readEnvelope();
    if (sim.renderer.gl.isContextLost()) throw new Error('La tarjeta gráfica soltó la imagen: no hay nada que medir.');
    const tr = sim.transducer;
    const frame = polarFrame(env, sim.bmode, {
      fMHz: sim.profile.bEffectiveMHz,
      apexMm: tr.curvatureRadius,
      lineStepRad: (2 * tr.halfSector) / (tr.lines - 1),
      tiltRad: sim.pose.tilt,
    });
    const solid = detectSolid(frame);
    polar.push(frame);
    solids.push(solid);
    const window = solid.centralWindow;
    const minMm = LUNG_SOLID.params.windowMm.value;
    const d = detectBLines(frame, solid.surfaceMm, window && { ...window, minMm }, opts.capture && { windows: solid.windows ?? [], minMm });
    frames.push(d);
    opts.capture?.(d, clipBLines(frames, breath, k === n - 1));
  }
  const h2 = sim.renderer.readPleuraHits();
  const last = frames[frames.length - 1];
  let both = 0;
  let within = 0;
  let extra = 0;
  last.pleuraMm.forEach((D, l) => {
    const m = h2[l * 4];
    if (D > 0 && m > 0) {
      both++;
      if (Math.abs(D - m) <= 1.5) within++;
    } else if (D > 0) extra++;
  });
  return {
    clip: clipBLines(frames, breath),
    solid: clipSolid(solids),
    sliding: breath ? pleuralSliding(polar.map((frame, k) => ({ frame, pleuraMm: airedPleura(frame, solids[k].lines) }))) : null,
    counts: frames.map((f) => f.count),
    positions: frames.map((f) => f.positions),
    pleura: { both, within, extra },
  };
}

/**
 * La pleura con aire detrás de un cuadro, que es donde se mira si se desliza. Una costilla también es una línea que brilla, está siempre
 * quieta, y la que entra en el plano al respirar cambia con su sombra lo que hay debajo sin que el pulmón se mueva.
 */
const airedPleura = (frame: PolarFrame, lines: SolidFrame['lines']): number[] =>
  detectBLines(frame).pleuraMm.map((mm, l) => (lines[l] === 'air' ? mm : 0));

/**
 * El cuadro que leen los detectores: la señal en dB, no el gris. El nivel del equipo, sin techo; el mapa de grises comprime los ecos fuertes y
 * no los recorta (`greyMap.ts`), así que ni la curva ni el rango dinámico cambian lo que se lee, solo cómo se ve.
 *
 * Por abajo se corta donde lo haría el preajuste: bajar la ganancia no borra lo que con él se distinguiría (con la pared pegada al negro,
 * una cuña gris y el líquido eran lo mismo), y estrechar el rango dinámico tampoco (con 50 dB casi ninguna zona se podía leer). Una imagen a
 * oscuras se sigue rechazando: el detector sabe dónde queda el negro (`blackDb`).
 */
export function polarFrame(
  env: EnvelopeRead,
  b: BModeSettings,
  probe: { fMHz: number } & Pick<PolarFrame, 'apexMm' | 'lineStepRad' | 'tiltRad'>,
): PolarFrame {
  const { fMHz, ...geometry } = probe;
  const { lines, samples } = env;
  const sampleMm = b.depthMm / samples;
  const gain = gainOverPresetDb(b, fMHz, samples);
  const blackDb = -Math.max(b.dynamicRangeDb, DEFAULT_BMODE.dynamicRangeDb);
  const floor = blackDb + Math.min(0, ...gain);
  const level = new Float32Array(lines * samples);
  for (let s = 0; s < samples; s++) {
    const shown = displayLevelDb(0, (s + 0.5) * sampleMm, b, fMHz);
    for (let i = s * lines; i < (s + 1) * lines; i++) level[i] = Math.max(floor, shown + 20 * Math.log10(Math.max(env.data[i], 1e-12)));
  }
  return { lines, samples, sampleMm, level, ...geometry, blackDb, gainOverPresetDb: gain };
}

/**
 * La ganancia de pantalla más la TGC del usuario sobre las del preajuste pulmonar (dB), en cada una de las `samples` muestras de
 * la imagen: lo que el contador de líneas B compara con su rango de operación (`maxGainOverPresetDb`, `maxTgcSpreadDb`).
 */
export function gainOverPresetDb(b: BModeSettings, fMHz: number, samples: number): Float32Array {
  const preset = { ...b, gainDb: DEFAULT_BMODE.gainDb, tgcDb: DEFAULT_BMODE.tgcDb };
  const out = new Float32Array(samples);
  for (let s = 0; s < samples; s++) {
    const r = ((s + 0.5) * b.depthMm) / samples;
    out[s] = displayLevelDb(0, r, b, fMHz) - displayLevelDb(0, r, preset, fMHz);
  }
  return out;
}
