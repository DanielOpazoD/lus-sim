import { defineParameters } from '../core/evidence';

/**
 * Lo que lleva dentro un derrame ya encontrado (`lungSolid.ts`), medido en la imagen (decisión 80): tabiques y ecos finos. Con cualquiera
 * de los dos es un **derrame complejo**; negro del todo, uno simple.
 *
 * En cada línea se sigue el líquido desde la pleura parietal: un eco delgado con líquido otra vez detrás no es el fondo, sino una lámina
 * que lo cruza. Los cruces de líneas vecinas se juntan en láminas, y cuentan las que miden lo bastante: el fondo es el pulmón, que brilla
 * más, o un órgano, que no vuelve a ser negro.
 */
export const FLUID_CONTENT = defineParameters('measure.fluidContent', {
  sheetMm: {
    value: 4,
    unit: 'mm',
    range: [2, 6],
    evidence: 'estimado',
    sources: ['yang-derrame-1992'],
    note: 'Hasta aquí de grueso es una lámina: más, tejido [ESTIMACIÓN PROPIA]',
  },
  behindMm: {
    value: 3,
    unit: 'mm',
    range: [2, 5],
    evidence: 'estimado',
    sources: ['yang-derrame-1992'],
    note: 'Líquido que ha de verse otra vez detrás de ella [ESTIMACIÓN PROPIA]',
  },
  runMm: {
    value: 5,
    unit: 'mm',
    range: [3, 8],
    evidence: 'estimado',
    sources: ['yang-derrame-1992'],
    note: 'Largo de una lámina a lo ancho de la imagen o hacia el fondo; más corta puede ser el moteado [ESTIMACIÓN PROPIA]',
  },
  turbidDb: {
    value: 4,
    unit: 'dB',
    range: [2, 6],
    evidence: 'estimado',
    sources: ['yang-derrame-1992'],
    note: 'Ecos finos: el líquido, de mediana, más claro que el negro de la pantalla por más de esto [ESTIMACIÓN PROPIA]',
  },
});

const P = FLUID_CONTENT.params;

/** Hasta aquí bajo el máximo de una lámina se mide su grueso (dB). */
const SKIRT_DB = 10;

/** La imagen en celdas de 1 mm por línea: nivel y pico (dB). */
interface Grid {
  rows: number;
  lines: number;
  level: Float32Array;
  peak: Float32Array;
}

export interface FluidContent {
  /** Láminas que cruzan el líquido. */
  septa: number;
  /** Cuánto más claro que el negro de la pantalla es el líquido (dB, mediana). */
  echoDb: number;
}

/** El líquido de una línea: las celdas donde empieza y acaba, y las de las láminas que lo cruzan. */
export interface FluidRun {
  top: number;
  end: number;
  /** Donde acaba lo negro antes de la primera lámina. */
  first: number;
  sheets: number[];
}

/** La banda negra que empieza en la celda `top` de la línea l, hasta su fondo: una lámina delgada con más líquido detrás no lo es. */
export function fluidRun(c: Grid, k: { dark: number; strong: number }, top: number, l: number): FluidRun {
  const isDark = (j: number): boolean => c.level[j * c.lines + l] <= k.dark;
  const darkTo = (j: number): number => {
    while (j < c.rows && isDark(j)) j++;
    return j;
  };
  const sheets: number[] = [];
  const first = darkTo(top);
  let end = first;
  for (;;) {
    let j = end;
    let bright = -Infinity;
    let brightest = -Infinity;
    while (j < c.rows && !isDark(j)) {
      bright = Math.max(bright, c.peak[j * c.lines + l]);
      brightest = Math.max(brightest, c.level[j++ * c.lines + l]);
    }
    // el grueso, a media altura: el eco de una lámina brillante tiene faldas que tardan en llegar al negro
    let thick = 0;
    for (let i = end; i < j; i++) if (c.level[i * c.lines + l] > brightest - SKIRT_DB) thick++;
    // lo que brilla como un espejo es el pulmón, y lo negro de detrás, sus réplicas
    if (thick > P.sheetMm.value || j - end > 2 * P.sheetMm.value || bright >= k.strong) break;
    const next = darkTo(j);
    // sin nada al fondo es una sombra, no más líquido
    if (next - j < P.behindMm.value || next >= c.rows - 6) break;
    sheets.push((end + j - 1) / 2);
    end = next;
  }
  return { top, end, first, sheets };
}

/** Los niveles del líquido de una línea, sin las láminas. */
export function fluidLevels(c: Grid, k: { dark: number }, run: FluidRun, l: number): number[] {
  const v: number[] = [];
  for (let j = run.top + 1; j < run.end - 1; j++) if (c.level[j * c.lines + l] <= k.dark) v.push(c.level[j * c.lines + l]);
  return v;
}

/**
 * `runs`: el líquido de cada línea (null donde no se leyó); `open`, si la línea es de una ventana entre costillas. Desde el líquido leído se
 * sigue por lo negro y se salta cada lámina delgada con más líquido detrás, a lo largo del haz o de través: la que corre con él no lo cruza.
 */
export function fluidContent(
  c: Grid,
  k: { dark: number; strong: number; floor: number },
  runs: ReadonlyArray<FluidRun | null>,
  open: readonly boolean[],
  pitch: (mm: number) => number,
): FluidContent {
  const { rows, lines: L, level, peak } = c;
  const isDark = (j: number, l: number): boolean => level[j * L + l] <= k.dark;
  const from = Math.min(...runs.flatMap((r) => (r ? [r.top] : [])));
  const inside = (j: number, l: number): boolean => j >= from && j < rows - 6 && l >= 0 && l < L && open[l];
  // el fondo de cada celda negra: sin nada debajo es una sombra o la cola del pulmón
  const bottomed = (j: number, l: number): boolean => {
    while (j < rows - 6 && isDark(j, l)) j++;
    return j < rows - 6;
  };
  const wet = new Uint8Array(rows * L);
  const queue: number[] = [];
  const add = (j: number, l: number): void => {
    if (wet[j * L + l]) return;
    wet[j * L + l] = 1;
    queue.push(j * L + l);
  };
  runs.forEach((r, l) => {
    if (r) for (let j = r.top; j < r.end; j++) if (isDark(j, l)) add(j, l);
  });
  const crossings: { l: number; j: number }[] = [];
  /** Lo que hay desde una celda del líquido en la dirección (dj, dl): más líquido, o una lámina con líquido detrás. */
  const step = (j: number, l: number, dj: number, dl: number): void => {
    const mm = dj ? 1 : pitch(j);
    const at = (n: number): [number, number] => [j + dj * n, l + dl * n];
    if (!inside(...at(1))) return;
    if (isDark(...at(1))) {
      add(...at(1));
      return;
    }
    let n = 1;
    let bright = 1;
    while (inside(...at(n)) && !isDark(...at(n))) {
      const [y, x] = at(n);
      const [by, bx] = at(bright);
      if (level[y * L + x] > level[by * L + bx]) bright = n;
      if (n++ * mm > 2 * P.sheetMm.value) return;
    }
    const [by, bx] = at(bright);
    const top = level[by * L + bx];
    // lo que brilla como un espejo es el pulmón, y lo negro de detrás, sus réplicas
    if (top < k.dark + SKIRT_DB || peak[by * L + bx] >= k.strong) return;
    // el grueso, a media altura: el eco de una lámina brillante tiene faldas que tardan en llegar al negro
    let thick = 0;
    for (let i = 1; i < n; i++) if (level[at(i)[0] * L + at(i)[1]] > top - SKIRT_DB) thick++;
    if (thick * mm > P.sheetMm.value) return;
    for (let i = 0; i * mm < P.behindMm.value; i++) if (!inside(...at(n + i)) || !isDark(...at(n + i))) return;
    const [ny, nx] = at(n);
    if (!bottomed(ny, nx)) return;
    crossings.push({ l: bx, j: by });
    add(ny, nx);
  };
  while (queue.length) {
    const i = queue.pop()!;
    const j = Math.floor(i / L);
    for (const [dj, dl] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ])
      step(j, i % L, dj, dl);
  }
  // los cruces vecinos son la misma lámina
  const sheets: { l: number; j: number }[][] = [];
  for (const x of crossings) {
    const near = sheets.filter((s) => s.some((y) => Math.abs(y.l - x.l) * pitch(x.j) <= 2 && Math.abs(y.j - x.j) <= 3));
    for (const s of near) sheets.splice(sheets.indexOf(s), 1);
    sheets.push([x, ...near.flat()]);
  }
  const size = (s: { l: number; j: number }[]): number => {
    const l = s.map((x) => x.l);
    const j = s.map((x) => x.j);
    return Math.hypot((Math.max(...l) - Math.min(...l)) * pitch(j[0]), Math.max(...j) - Math.min(...j));
  };
  const levels = runs.flatMap((r, l) => (r ? fluidLevels(c, k, r, l) : [])).sort((x, y) => x - y);
  return {
    septa: sheets.filter((s) => size(s) >= P.runMm.value).length,
    echoDb: levels.length ? Math.max(0, levels[levels.length >> 1] - k.floor) : 0,
  };
}

/** Un derrame con tabiques o turbio. */
export const isComplexFluid = (c: Pick<FluidContent, 'septa' | 'echoDb'>): boolean => c.septa > 0 || c.echoDb >= P.turbidDb.value;
