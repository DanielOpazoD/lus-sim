import { lungLesionRuntime } from '../anatomy/organs/lungLesionRuntime';
import { clipBLines, detectBLines, type BLineFrame, type PolarFrame } from '../measure/bLines';
import { PLEURAL_SLIDING, pleuralSliding, type PleuralSliding, type SlidingFrame } from '../measure/pleuralSliding';
import { clipSolid, detectSolid, type SolidFrame } from '../measure/lungSolid';
import { hasLesions } from '../physiology/lungLesions';
import type { ProbePose } from '../probe/probe';
import { DEFAULT_BMODE, displayLevelDb, type BModeSettings, type EnvelopeRead } from '../ultrasound/renderer';
import type { Simulator } from './simulator';

/**
 * Un clip medido con los detectores (lus-sim, decisiones 51 y 52): los cuadros de la mirada 0 en una pose, su nivel en dB con el
 * negro del preajuste por suelo, las líneas B de `measure/bLines.ts` (el clip, su peor cuadro) y el tejido, el líquido y la pleura
 * de `measure/lungSolid.ts` (el clip, por mayoría). Lo usan los ganchos de
 * prueba y el panel de insuficiencia cardiaca (separado del banco de la equivalencia, que lleva el gemelo TS de las trampas).
 */
export interface BLineClip {
  /** El peor cuadro (el que manda) y los conteos de todos. */
  clip: BLineFrame;
  /** Lo que no es aire bajo la pared: consolidación, derrame, pleura irregular. */
  solid: SolidFrame;
  /** Si la pleura se desliza (decisión 79); null si no se siguió mirando una respiración. */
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
  frames?: number;
  intervalS?: number;
  /** Seguir mirando hasta completar una respiración, para ver si la pleura se desliza (3 s en total): siempre, o según lo que ya se vio. */
  sliding?: boolean | ((seen: Pick<BLineClip, 'clip' | 'solid'>) => boolean);
}

/**
 * Un clip de `frames` cuadros cada `intervalS` s en `pose` (o la actual), medido en la mirada 0. Sin imagen (el contexto de WebGL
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
  const n = opts.frames ?? 6;
  const dt = opts.intervalS ?? 0.5;
  const frames: BLineFrame[] = [];
  const solids: SolidFrame[] = [];
  const polar: PolarFrame[] = [];
  const grab = (dt: number): PolarFrame => {
    sim.advance(dt);
    sim.render();
    const env = sim.renderer.readEnvelope();
    if (sim.renderer.gl.isContextLost()) throw new Error('La tarjeta gráfica soltó la imagen: no hay nada que medir.');
    const tr = sim.transducer;
    return polarFrame(env, sim.bmode, {
      fMHz: sim.profile.bEffectiveMHz,
      apexMm: tr.curvatureRadius,
      lineStepRad: (2 * tr.halfSector) / (tr.lines - 1),
      tiltRad: sim.pose.tilt,
    });
  };
  for (let k = 0; k < n; k++) {
    const frame = grab(dt);
    const solid = detectSolid(frame);
    polar.push(frame);
    solids.push(solid);
    frames.push(detectBLines(frame, solid.surfaceMm));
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
  // el deslizamiento necesita una respiración, no el peor cuadro: se sigue mirando después, y lo de antes no cambia
  const seen = { clip: clipBLines(frames), solid: clipSolid(solids) };
  let sliding: PleuralSliding | null = null;
  if (typeof opts.sliding === 'function' ? opts.sliding(seen) : opts.sliding) {
    const S = PLEURAL_SLIDING.params;
    // solo la pleura con aire detrás, y en cada cuadro: una costilla también es una línea que brilla, está siempre quieta, y la que entra en
    // el plano al respirar cambia con su sombra lo que hay debajo sin que el pulmón se mueva
    const air = solids[solids.length - 1].lines.map((kind) => kind === 'air');
    const pleura = (frame: PolarFrame, now: SolidFrame['lines']): SlidingFrame => ({
      frame,
      pleuraMm: detectBLines(frame).pleuraMm.map((mm, l) => (air[l] && now[l] === 'air' ? mm : 0)),
    });
    // los cuadros ya medidos son parte de la respiración, si no van más seguidos que los suyos
    const breath = dt < S.intervalS.value ? [] : polar.map((frame, k) => pleura(frame, solids[k].lines)).slice(-S.frames.value);
    while (breath.length < S.frames.value) {
      const frame = grab(S.intervalS.value);
      breath.push(pleura(frame, detectSolid(frame).lines));
    }
    sliding = pleuralSliding(breath);
  }
  return {
    ...seen,
    sliding,
    counts: frames.map((f) => f.count),
    positions: frames.map((f) => f.positions),
    pleura: { both, within, extra },
  };
}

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
