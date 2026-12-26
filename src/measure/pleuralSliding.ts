import { defineParameters } from '../core/evidence';
import type { PolarFrame } from './bLines';

/**
 * El deslizamiento pleural medido en la imagen (decisión 79): si lo que hay bajo la línea pleural cambia de un cuadro a otro del clip
 * mientras el paciente respira (la «arena» del modo M) o se queda quieto (la «estratósfera»). Mide la señal, no el modelo (guía §20):
 * la misma cuenta serviría para un clip real.
 *
 * La pleura visible se parte en tramos. En cada uno, la banda que hay bajo su línea se compara en todas las parejas de cuadros,
 * siguiendo la línea, que sube y baja con la pared: si en algún momento deja de parecerse a sí misma, ahí el pulmón se desliza. Un
 * tramo quieto junto a uno que se desliza es el **punto pulmonar**.
 */
export const PLEURAL_SLIDING = defineParameters('measure.pleuralSliding', {
  frames: {
    value: 9,
    unit: 'cuadros',
    range: [6, 16],
    evidence: 'estimado',
    sources: ['lichtenstein-blue-2008'],
    note:
      'Cuadros del clip en que se mira: con `intervalS` abarcan 3 s, más que la pausa del final de la espiración, en la que un pulmón ' +
      'sano tampoco se mueve [ESTIMACIÓN PROPIA]',
  },
  intervalS: { value: 0.35, unit: 's', range: [0.2, 0.5], evidence: 'estimado', sources: [], note: 'Tiempo entre esos cuadros' },
  blockMm: {
    value: 6,
    unit: 'mm',
    range: [4, 10],
    evidence: 'estimado',
    sources: [],
    note: 'Ancho de cada tramo de pleura: varios granos de moteado, y menos que lo que recorre el punto pulmonar en una respiración',
  },
  fromMm: {
    value: 1.5,
    unit: 'mm',
    range: [1, 3],
    evidence: 'estimado',
    sources: [],
    note: 'Inicio de la banda, ya fuera del eco de la línea',
  },
  bandMm: {
    value: 9,
    unit: 'mm',
    range: [6, 12],
    evidence: 'estimado',
    sources: [],
    note: 'Alto de la banda: acaba antes de la primera línea A, que está quieta se deslice o no el pulmón',
  },
  strayShare: {
    value: 0.25,
    unit: '1',
    range: [0.15, 0.33],
    evidence: 'estimado',
    sources: [],
    note:
      'Parte de la pleura vista que puede salir quieta, por el azar del moteado, y aun así decir que se desliza. Entre dos costillas caben tres ' +
      'tramos: con uno quieto ya no se dice [ESTIMACIÓN PROPIA]',
  },
  stillCorrelation: {
    value: 0.7,
    unit: '1',
    range: [0.6, 0.78],
    evidence: 'estimado',
    sources: ['lichtenstein-blue-2008'],
    note:
      'Parecido (correlación de Pearson) por debajo del cual la banda ha cambiado. Con neumotórax solo la cambia el ruido del receptor: ' +
      'en el gemelo da 0,79–0,96, y el pulmón que se desliza, entre −0,9 y 0,58 [ESTIMACIÓN PROPIA]',
  },
  minimumMm: {
    value: 10,
    unit: 'mm',
    range: [8, 20],
    evidence: 'estimado',
    sources: [],
    note:
      'Pleura que hace falta para decir que se desliza o que está quieta, y para que cuente un lado del punto pulmonar (dos tramos seguidos). ' +
      'Con menos no se dice nada',
  },
});

const P = PLEURAL_SLIDING.params;
/** Alturas de la banda que se comparan (una cada tanto: el moteado mide más de medio milímetro de alto). */
const ROWS = 24;
/** Se descarta el décimo peor de las parejas: un cuadro en que la línea se siguió mal no decide. */
const TAIL = 0.1;

export interface SlidingFrame {
  frame: PolarFrame;
  /** Profundidad de la pleura en cada línea, medida en la imagen (mm; ≤ 0 sin ella). */
  pleuraMm: readonly number[];
}

export interface PleuralSliding {
  /** `present`, se desliza; `absent`, quieta; `lungPoint`, las dos cosas en la misma imagen; null, no hay pleura suficiente para decirlo. */
  state: 'present' | 'absent' | 'lungPoint' | null;
  /** Pleura que se desliza y pleura quieta (mm). */
  slidingMm: number;
  stillMm: number;
  /** El parecido de cada tramo (1, idéntico), de izquierda a derecha, con su línea central: diagnóstico. */
  blocks: ReadonlyArray<{ line: number; likeness: number }>;
}

/** La correlación de dos bandas, sin la pendiente con la que la neblina se apaga con la hondura (es la misma se mueva o no). */
function likeness(a: Float32Array, b: Float32Array): number {
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < a.length; i++) {
    sab += a[i] * b[i];
    saa += a[i] * a[i];
    sbb += b[i] * b[i];
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 1;
}

/** Quita de la banda (filas × líneas) su recta en profundidad. */
function detrend(v: Float32Array, cols: number): void {
  const mid = (ROWS - 1) / 2;
  let mean = 0;
  let slope = 0;
  let norm = 0;
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < cols; c++) {
      mean += v[r * cols + c];
      slope += (r - mid) * v[r * cols + c];
      norm += (r - mid) ** 2;
    }
  mean /= v.length;
  slope /= norm;
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < cols; c++) v[r * cols + c] -= mean + slope * (r - mid);
}

/** La profundidad mediana de la pleura en las líneas [from, to) de unos cuadros; null si se ve en menos de la mitad. */
function depthAt(clip: readonly SlidingFrame[], from: number, to: number): number | null {
  const d = clip.flatMap((k) => k.pleuraMm.slice(from, to).filter((x) => x > 0)).sort((x, y) => x - y);
  return 2 * d.length >= clip.length * (to - from) ? d[d.length >> 1] : null;
}

/** La banda bajo la pleura (a `D` mm) de un tramo de un cuadro. */
function band(f: PolarFrame, D: number, from: number, cols: number): Float32Array {
  const v = new Float32Array(ROWS * cols);
  for (let r = 0; r < ROWS; r++) {
    const s = Math.min(Math.round((D + P.fromMm.value + (P.bandMm.value * r) / (ROWS - 1)) / f.sampleMm), f.samples - 1);
    for (let c = 0; c < cols; c++) v[r * cols + c] = f.level[s * f.lines + from + c];
  }
  detrend(v, cols);
  return v;
}

export function pleuralSliding(clip: readonly SlidingFrame[]): PleuralSliding {
  const none: PleuralSliding = { state: null, slidingMm: 0, stillMm: 0, blocks: [] };
  if (clip.length < 3) return none;
  const { frame: f } = clip[0];
  // la línea parpadea: un sitio cuenta si se ve en la mayoría de los cuadros, y cada tramo, en los cuadros en que se ve la mitad de él
  const votes = Array.from({ length: f.lines }, (_, l) => clip.reduce((n, k) => n + (k.pleuraMm[l] > 0 ? 1 : 0), 0));
  const seen = votes.map((n) => 2 * n > clip.length);
  const blocks: { line: number; likeness: number; mm: number }[] = [];
  for (let l = 0; l < f.lines;) {
    if (!seen[l]) {
      l++;
      continue;
    }
    const at = depthAt(clip, l, l + 1)!;
    const pitch = f.apexMm > 0 ? (f.apexMm + at) * f.lineStepRad : f.lineStepRad;
    const cols = Math.max(4, Math.round(P.blockMm.value / pitch));
    const gap = seen.slice(l, l + cols).lastIndexOf(false);
    if (l + cols > f.lines) break;
    if (gap >= 0) {
      l += gap + 1;
      continue;
    }
    const bands = clip.flatMap((k) => {
      const D = depthAt([k], l, l + cols);
      return D === null ? [] : [band(k.frame, D, l, cols)];
    });
    if (2 * bands.length > clip.length) {
      const pairs: number[] = [];
      for (let i = 0; i < bands.length; i++) for (let j = i + 1; j < bands.length; j++) pairs.push(likeness(bands[i], bands[j]));
      pairs.sort((x, y) => x - y);
      blocks.push({ line: l + (cols >> 1), likeness: pairs[Math.floor(TAIL * pairs.length)], mm: cols * pitch });
    }
    l += cols;
  }
  const still = blocks.map((b) => b.likeness >= P.stillCorrelation.value);
  const sum = (want: boolean): number => blocks.reduce((mm, b, i) => (still[i] === want ? mm + b.mm : mm), 0);
  const slidingMm = sum(false);
  const stillMm = sum(true);
  const need = P.minimumMm.value;
  // el lado quieto del punto pulmonar es uno: dos tramos sueltos, cada uno por su lado, son el azar del moteado
  let run = 0;
  let longest = 0;
  blocks.forEach((b, i) => (longest = Math.max(longest, (run = still[i] ? run + b.mm : 0))));
  // cada respuesta pide su pleura. «Se desliza» es la que descarta el neumotórax, y pide además que casi toda se mueva: con aire, el borde de la
  // sombra de una costilla entra y sale al respirar y cambia el tramo de al lado, pero no el resto
  const mixed = stillMm > P.strayShare.value * (slidingMm + stillMm);
  const state = slidingMm < need ? (stillMm < need ? null : 'absent') : longest >= need ? 'lungPoint' : mixed ? null : 'present';
  return { state, slidingMm, stillMm, blocks: blocks.map(({ line, likeness: k }) => ({ line, likeness: k })) };
}
