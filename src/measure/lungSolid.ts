import { defineParameters } from '../core/evidence';
import { findPleura, outOfGainRange, type PolarFrame } from './bLines';

/**
 * Lo que no es aire bajo la pared, medido sobre la señal (lus-sim, decisión 64): tejido, líquido y la rotura de la línea pleural,
 * en el mismo cuadro polar que cuenta las líneas B (`measure/bLines.ts`) y con la misma regla: ni la pleura, ni las costillas, ni la
 * lesión vienen del modelo. Todo se compara con la **pared del propio cuadro** (W, la mediana de su moteado entre `wallFromMm` y
 * `wallToMm`), no con un nivel fijo: así aguanta la ganancia.
 *
 *  1. **Ventanas.** Una línea cuyo primer eco fuerte no deja nada debajo es una costilla; los tramos entre costillas son las
 *     ventanas. La profundidad de la línea pleural sale de las costillas del cuadro (la pleura queda unos milímetros bajo la
 *     cortical: el signo del murciélago) o, sin costillas, de la propia pleura. Dentro de la ventana se **sigue** su eco de una línea a la
 *     siguiente (`trackPleura`): con la sonda paralela a las costillas la pleura baja más de un centímetro de un borde al otro, y con una
 *     sola profundidad lo que quedaba encima, la pared, pasaba por un pulmón sin aire.
 *  2. **Cada línea.** *Aire*: el eco de la pleura es fuerte (`strongDb` sobre W) o lo que hay debajo es blanco (`whiteDb`).
 *     *Líquido*: una banda negra del todo (`fluidFloorDb`) de `fluidMm` o más entre la línea parietal y otro eco. *Tejido*: moteado como el
 *     de la pared, sostenido `tissueMm` o más, sin eco fuerte encima pero con el de su línea pleural (`tissueLineDb`).
 *  3. **Consolidación** es tejido con aire dentro o en su borde profundo: ecos compactos, brillantes frente al tejido (el
 *     broncograma), o un borde brillante quebrado (el signo del jirón). El hígado, el bazo y el riñón dan tejido y líneas finas y
 *     continuas (el diafragma, la cápsula), que no cuentan; el gas del colon tapa el haz y deja negro detrás, y tampoco. Tejido sin esos signos es solo eso, `tissue`: pulmón o hígado.
 *  4. **Derrame** es la banda negra entre dos líneas: la parietal arriba y, abajo, el pulmón o un órgano (el signo del cuadrángulo).
 *     Las cavidades del corazón no tienen la línea parietal encima.
 *  5. **Pleura irregular.** En cada ventana con aire se ajusta una curva suave al borde de arriba de la línea pleural; donde bajo ella
 *     hay un eco compacto que brilla tanto o más que la propia línea, la pleura está hundida (retraída, con un foco sin aire encima), y
 *     se suma su largo. Que la línea se apague a trechos no basta: su rugosidad cambia de un punto a otro también en el pulmón sano.
 *     Un eco hundido largo y liso es otra superficie (el diafragma, el pulmón tras una lámina de líquido) y no cuenta.
 *
 * Lo que no hace: no distingue la neumonía de la atelectasia ni del infarto, no sigue el broncograma en el tiempo y no mide el
 * volumen del derrame.
 */
export const LUNG_SOLID = defineParameters('measure.lungSolid', {
  wallFromMm: {
    value: 4,
    unit: 'mm',
    range: [3, 6],
    evidence: 'estimado',
    sources: ['reissig-nac-2012'],
    note: 'La pared de referencia empieza aquí: fuera la cara de la sonda y la piel',
  },
  wallToMm: {
    value: 9,
    unit: 'mm',
    range: [7, 12],
    evidence: 'estimado',
    sources: ['reissig-nac-2012'],
    note: 'Y acaba aquí, por encima de la costilla más superficial del modelo (≈ 11 mm)',
  },
  darkDb: {
    value: 15,
    unit: 'dB',
    range: [12, 20],
    evidence: 'estimado',
    sources: ['balik-derrame-2006', 'vignon-derrame-2005'],
    note:
      'Negro (líquido o sombra): más de esto bajo la pared. En el gemelo el hígado queda 4–15 dB bajo ella y el derrame llega al ' +
      'suelo de la pantalla',
  },
  strongDb: {
    value: 28,
    unit: 'dB',
    range: [24, 34],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004', 'reissig-nac-2012'],
    note:
      'Con aire debajo, la línea pleural supera la pared en esto. En el gemelo, 30–50 dB con pulmón aireado y 10–24 dB donde bajo la ' +
      'parietal hay tejido o líquido; una costilla, más de 30',
  },
  whiteDb: {
    value: 12,
    unit: 'dB',
    range: [8, 18],
    evidence: 'estimado',
    sources: ['volpicelli-consenso-2012'],
    note: 'Lo que hay bajo la pleura es blanco (líneas B) si supera la pared en esto: ninguna víscera del gemelo pasa de +1 dB',
  },
  tissueMm: {
    value: 15,
    unit: 'mm',
    range: [10, 20],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004', 'reissig-nac-2012'],
    note:
      'Grosor desde el que un moteado bajo la pleura se tiene por tejido. Las consolidaciones de la neumonía miden de media varios ' +
      'centímetros; una más delgada que esto no se busca (con 10 mm el edema denso daba tejido falso en las esquinas de las ventanas)',
  },
  tissueWidthMm: {
    value: 8,
    unit: 'mm',
    range: [5, 15],
    evidence: 'estimado',
    sources: ['reissig-nac-2012'],
    note: 'Ancho de tejido en la pleura para informarlo: medio espacio intercostal',
  },
  tissueLineDb: {
    value: 11,
    unit: 'dB',
    range: [10, 13],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004'],
    note:
      'Eco de la línea pleural sobre el tejido, frente a la pared (la mediana de sus líneas): el pulmón sin aire y el hígado empiezan en ' +
      'ella. Sin él es la propia pared, vista por debajo de la profundidad que dio un hueso vecino. En el banco, 13 dB o más en los 166 ' +
      'cuadros de la consolidación y menos de 10 en los ocho falsos de la fibrosis',
  },
  tissueRunMm: {
    value: 6,
    unit: 'mm',
    range: [4, 10],
    evidence: 'estimado',
    sources: ['reissig-fibrosis-2003'],
    note:
      'Un tramo de tejido más estrecho que esto junto a pleura con aire no es tejido: es la neblina bajo una rotura de la línea ' +
      'pleural o el borde de una sombra',
  },
  focusDb: {
    value: 16,
    unit: 'dB',
    range: [10, 18],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009', 'targhetta-consolidacion-1992', 'yang-consolidacion-1992'],
    note:
      'Un eco es aire atrapado (broncograma, borde en jirones) si supera en esto la mediana del tejido de su línea. Decisión 73: 16 en ' +
      'vez de 14, lo que ha bajado la grasa retroperitoneal (0,8 → 0,5, −2 dB); sin eso, el seno del riñón pasaba por una inclusión ' +
      'bajo la 11.ª costilla (consolidaciones falsas en el reborde, 9 de 208; con 16, 0 de 210)',
  },
  focusMm: {
    value: 3,
    unit: 'mm',
    range: [2, 4],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note:
      'Grosor mínimo de ese eco. Las líneas del diafragma, de las cápsulas y de los vasos del gemelo miden 1–2 mm; las inclusiones de ' +
      'aire, 3 o más',
  },
  focusAreaMm2: {
    value: 8,
    unit: 'mm²',
    range: [4, 16],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note: 'Área mínima de un eco compacto: bajo esto lo da el moteado',
  },
  focusAspect: {
    value: 2,
    unit: '1',
    range: [1.5, 2.5],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note: 'Un eco más ancho que esto por su alto es una línea, no una inclusión',
  },
  focusDepthMm: {
    value: 35,
    unit: 'mm',
    range: [25, 50],
    evidence: 'estimado',
    sources: ['reissig-nac-2012'],
    note: 'Las inclusiones se buscan hasta aquí bajo la pleura: más hondo, el seno del riñón y los vasos del hígado las imitan',
  },
  focusShadowDb: {
    value: 14,
    unit: 'dB',
    range: [12, 18],
    evidence: 'estimado',
    sources: ['lichtenstein-broncograma-2009'],
    note:
      'Un eco compacto con esto o más de caída bajo la pared, de 3 a 15 mm detrás, tapa el haz: es el gas del colon o el borde de un hueso. ' +
      'El aire de un bronquio, más estrecho que el haz, deja ver el pulmón de detrás. En el banco de la unión el colon bajo el hígado da −18 a ' +
      '−21 dB y las lesiones, −14 o más arriba en el 95 % de sus ecos (114 de 114 cuadros siguen leyéndose)',
  },
  shredWidthMm: {
    value: 8,
    unit: 'mm',
    range: [5, 12],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004'],
    note: 'Un eco continuo más ancho que esto se mira como borde: quebrado es el del pulmón sin aire; liso, una cápsula',
  },
  shredRoughMm: {
    value: 0.6,
    unit: 'mm',
    range: [0.45, 1],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004'],
    note:
      'Desviación típica de ese borde frente a su parábola (una cápsula curva es lisa: frente a la recta, la del riñón daba 0,8). El diafragma y ' +
      'las cápsulas del gemelo dan 0,1–0,6; los jirones, 0,4–8',
  },
  shredDb: {
    value: 18,
    unit: 'dB',
    range: [14, 24],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004'],
    note: 'Y su brillo sobre el tejido: el borde con aire detrás brilla más que una cápsula',
  },
  fluidMm: {
    value: 4,
    unit: 'mm',
    range: [3, 8],
    evidence: 'estimado',
    sources: ['balik-derrame-2006', 'vignon-derrame-2005'],
    note: 'Grosor mínimo de la banda negra: menos lo da el líquido normal o la sombra del borde de una costilla',
  },
  fluidWidthMm: {
    value: 4,
    unit: 'mm',
    range: [3, 8],
    evidence: 'estimado',
    sources: ['balik-derrame-2006'],
    note: 'Ancho de banda en la pleura para informar derrame',
  },
  parietalDb: {
    value: 13,
    unit: 'dB',
    range: [10, 18],
    evidence: 'estimado',
    sources: ['volpicelli-consenso-2012', 'lichtenstein-luci-2014'],
    note: 'La línea parietal sobre el derrame supera la pared en esto (14–21 dB en el gemelo). Sobre una cavidad del corazón, 4–13',
  },
  farDb: {
    value: 6,
    unit: 'dB',
    range: [3, 9],
    evidence: 'estimado',
    sources: ['volpicelli-consenso-2012', 'lichtenstein-luci-2014'],
    note:
      'El eco del fondo de la banda (el pulmón o el diafragma) supera la pared en esto, o tras él hay tejido (`farTissueDb`). Tras la ' +
      'cavidad del ventrículo derecho, 3–5 dB',
  },
  farTissueDb: {
    value: -8,
    unit: 'dB',
    range: [-12, -5],
    evidence: 'estimado',
    sources: ['balik-derrame-2006'],
    note: 'Tejido tras la banda, frente a la pared: el líquido no atenúa y el órgano de detrás se ve más claro',
  },
  fluidFloorDb: {
    value: 2,
    unit: 'dB',
    range: [1, 4],
    evidence: 'estimado',
    sources: ['balik-derrame-2006', 'vignon-derrame-2005'],
    note:
      'La banda del derrame es negra del todo: la mediana de sus celdas queda a no más de esto del suelo de la imagen. La cuña oscura que ' +
      'sale bajo la línea pleural junto al esternón, donde el pulmón se adelgaza sobre el corazón, queda más clara',
  },
  trackGapMm: {
    value: 4,
    unit: 'mm',
    range: [1, 5],
    evidence: 'estimado',
    sources: ['lichtenstein-luci-2014'],
    note: 'La línea pleural se sigue de una línea de la sonda a la siguiente saltando huecos de hasta esto: el moteado la apaga a trechos',
  },
  trackSlope: {
    value: 0.75,
    unit: 'mm/mm',
    range: [0.5, 1],
    evidence: 'estimado',
    sources: ['lichtenstein-consolidacion-2004'],
    note:
      'Pendiente más empinada con que se sigue (unos 37°): con la sonda paralela a las costillas la pleura cruza el sector en cuesta suave, ' +
      'y el borde de un pulmón sin aire se hunde de golpe',
  },
  deepShare: {
    value: 0.3,
    unit: '1',
    range: [0.2, 0.5],
    evidence: 'estimado',
    sources: ['lichtenstein-luci-2014'],
    note:
      'Donde no se sigue la pleura a la profundidad de su ventana, una línea fuerte más honda lo es si cruza esta parte del tramo y es lisa ' +
      '(`shredRoughMm`): el borde de un pulmón sin aire es quebrado',
  },
  pleuraDropDb: {
    value: 16,
    unit: 'dB',
    range: [12, 18],
    evidence: 'estimado',
    sources: ['buda-frecuencia-2021', 'reissig-fibrosis-2003'],
    note:
      'El borde de arriba de la línea pleural es el primer eco a menos de esto bajo la mediana de su ventana: así entra también la ' +
      'parietal sobre un foco sin aire, 10–20 dB más tenue',
  },
  pleuraOverWallDb: {
    value: 18,
    unit: 'dB',
    range: [16, 22],
    evidence: 'estimado',
    sources: ['reissig-fibrosis-2003'],
    note:
      'Y al menos esto sobre la pared, la línea de la ventana y ese borde: las fascias de delante quedan 6–16 dB sobre ella. Con 16, el ' +
      '2,5 % de falsos en el edema',
  },
  sunkFromMm: {
    value: 0.8,
    unit: 'mm',
    range: [0.6, 1.2],
    evidence: 'estimado',
    sources: ['buda-frecuencia-2021', 'reissig-fibrosis-2003'],
    note: 'El eco hundido se busca desde aquí bajo la curva de la línea pleural: más cerca es la propia línea y su cola',
  },
  sunkToMm: {
    value: 5,
    unit: 'mm',
    range: [4, 6],
    evidence: 'estimado',
    sources: ['reissig-fibrosis-2003'],
    note: 'Y hasta aquí: los focos sin aire de la fibrosis del gemelo miden de fondo 1,8 mm de mediana y 3,6 en el percentil 95',
  },
  sunkDb: {
    value: 16,
    unit: 'dB',
    range: [12, 20],
    evidence: 'estimado',
    sources: ['reissig-fibrosis-2003'],
    note: 'Brillo mínimo de ese eco sobre la pared: es la cara del aire, retraída',
  },
  sunkOverDb: {
    value: 12,
    unit: 'dB',
    range: [8, 15],
    evidence: 'estimado',
    sources: ['reissig-fibrosis-2003'],
    note:
      'Y sobre lo que hay de 1,5 a 5 mm más abajo: es un eco compacto. Una línea B no lo cumple: baja poco a poco. Con 6, el 3 % de falsos ' +
      'en el edema; con 12, el 0,4',
  },
  breakMinMm: {
    value: 0.8,
    unit: 'mm',
    range: [0.5, 1.5],
    evidence: 'estimado',
    sources: ['reissig-fibrosis-2003'],
    note: 'Hundimiento más corto que se cuenta: dos líneas de la sonda; una sola la da el moteado',
  },
  flatMm: {
    value: 5,
    unit: 'mm',
    range: [4, 8],
    evidence: 'estimado',
    sources: ['reissig-fibrosis-2003'],
    note:
      'Un eco hundido más largo que esto y liso (`shredRoughMm`) es otra superficie: el diafragma, la fascia que se tomó por la línea o el ' +
      'pulmón tras una lámina de líquido',
  },
  brokenMm: {
    value: 2,
    unit: 'mm',
    range: [1.4, 3],
    evidence: 'estimado',
    sources: ['buda-frecuencia-2021', 'reissig-fibrosis-2003'],
    note:
      'Suma de hundimientos del cuadro desde la que la pleura es irregular. En el banco de la unión (2 070 cuadros), 0 de 553 sanos, el 0,4 % ' +
      'de los de edema y el 58–66 % de los de fibrosis con 9 mm o más de pleura retraída',
  },
  maxTiltRad: {
    value: 0.25,
    unit: 'rad',
    range: [0.2, 0.35],
    evidence: 'estimado',
    sources: ['volpicelli-consenso-2012'],
    note:
      'Inclinación de la sonda desde la que no se concluye tejido ni pleura irregular: la pleura deja de ser un espejo y la neblina de ' +
      'debajo lo imita. En el banco de la unión (60 cuadros por ángulo), en la fibrosis salen consolidaciones falsas desde 0,3 rad (2) y ninguna con ' +
      '0,25 o menos; con 0,5, 46 de 60 cuadros del pulmón sano parecen tejido',
  },
  windowMm: {
    value: 10,
    unit: 'mm',
    range: [6, 15],
    evidence: 'estimado',
    sources: ['volpicelli-consenso-2012'],
    note: 'Pleura, tejido o líquido a la vista para poder leer el cuadro: menos es hueso, no pulmón (medio espacio intercostal)',
  },
  coveredShare: {
    value: 0.33,
    unit: '1',
    range: [0.2, 0.5],
    evidence: 'estimado',
    sources: ['volpicelli-consenso-2012'],
    note:
      'Parte de la pleura legible y del líquido, juntos, que puede tapar un derrame sin que deje de valer un 0: las líneas B que salen del ' +
      'pulmón de detrás no se cuentan. Con 0,33, de los 26 ceros con derrame del banco quedan 6, todos con 13 mm o más de pulmón pegado a ' +
      'la pared; con 0,5 quedaban 17, algunos con todo el pulmón detrás del líquido',
  },
});

const P = LUNG_SOLID.params;
/** El paso de las celdas en profundidad (mm): el moteado se resume por su mediana en cada una. */
const CELL_MM = 1;
/** Hasta dónde se mira (mm): más hondo, el gemelo ya no tiene señal del tejido. */
const REACH_MM = 100;
/** Cuánto bajo el blanco ha de quedar la pared para distinguir el aire del tejido (dB). */
const HEADROOM_DB = 20;
/** Cuánto sobre el suelo de la pantalla ha de quedar la pared para distinguir el tejido del líquido (dB). */
const FOOTROOM_DB = 11;
/**
 * Lo que queda más de esto bajo la pared es negro, aunque el suelo del cuadro esté más hondo (dB): con el preajuste, la pared está a
 * 28 dB del suelo. Sin este tope, subir la ganancia sacaba a la vista el residuo de las sombras y las costillas dejaban de parecerlo.
 */
const SHADOW_DB = 28;
/** Hasta dónde se busca la pleura bajo un hueso que no es una costilla (mm): la espalda alta, la más gruesa del modelo, da 32–35. */
const DEEPEST_PLEURA_MM = 42;
/** De la cortical de la costilla a la pleura (mm), el centro de la búsqueda; la pleura se busca de −5 a +7 mm de ahí. */
const RIB_TO_PLEURA_MM = 6;

/** Largo de los tramos en que se ajusta la línea pleural (mm): el de un espacio intercostal. */
const SPAN_MM = 25;

/** Qué hay bajo la pleura en una línea. */
export type LineKind = 'none' | 'air' | 'tissue' | 'fluid' | 'unclear';

export interface SolidFrame {
  /** Ancho en la pleura (mm) de cada cosa. */
  airMm: number;
  tissueMm: number;
  fluidMm: number;
  /** Aire dentro del tejido: ecos compactos y bordes quebrados. */
  inclusions: number;
  /** Grosor del derrame (mm; mediana de sus líneas; 0 sin él). */
  fluidDepthMm: number;
  /** Largo de pleura mirado y largo hundido (mm). */
  pleuraMm: number;
  brokenMm: number;
  consolidation: boolean;
  /** Solo tejido, sin aire a la vista ni signos de que sea pulmón. */
  tissueOnly: boolean;
  /** Parece tejido, o no se ve la pleura, pero la sonda está demasiado inclinada para saberlo. */
  oblique: boolean;
  effusion: boolean;
  irregularPleura: boolean;
  /** No se ve la pleura ni lo que hay bajo ella: hueso o mal contacto. */
  noPleura: boolean;
  /** El doble de la profundidad de la pleura no cabe en el cuadro: ni sus líneas A ni la columna donde se buscan las líneas B. */
  shallow: boolean;
  /** La ganancia no deja leer el cuadro. */
  unreadable: 'bright' | 'dark' | null;
  lines: LineKind[];
}

/** La mediana (la alta, con un número par) de los `n` primeros de `a`, que quedan ordenados. */
function medianOf(a: Float32Array, n: number): number {
  if (n === 0) return Number.NaN;
  for (let i = 1; i < n; i++) {
    const v = a[i];
    let j = i - 1;
    while (j >= 0 && a[j] > v) {
      a[j + 1] = a[j];
      j--;
    }
    a[j + 1] = v;
  }
  return a[n >> 1];
}
const median = (a: readonly number[]): number => medianOf(Float32Array.from(a), a.length);

/** El cuadro resumido en celdas de 1 mm: la mediana del nivel (el moteado) y su máximo (los ecos), suavizados de lado. */
interface Cells {
  rows: number;
  lines: number;
  level: Float32Array;
  peak: Float32Array;
}

function cells(f: PolarFrame): Cells {
  const L = f.lines;
  const rows = Math.min(REACH_MM, Math.floor(f.samples * f.sampleMm)) / CELL_MM;
  const level = new Float32Array(rows * L);
  const peak = new Float32Array(rows * L);
  const buf = new Float32Array(64);
  const step = Math.max(1, Math.round(0.25 / f.sampleMm));
  const rowLevel = new Float32Array(L);
  const rowPeak = new Float32Array(L);
  for (let j = 0; j < rows; j++) {
    const a = Math.max(0, Math.floor((j - 0.5) / f.sampleMm));
    const b = Math.min(f.samples - 1, Math.floor((j + 1.5) / f.sampleMm));
    const a1 = Math.floor(j / f.sampleMm);
    const b1 = Math.min(f.samples - 1, Math.floor((j + 1) / f.sampleMm));
    for (let l = 0; l < L; l++) {
      let n = 0;
      for (let s = a; s <= b; s += step) buf[n++] = f.level[s * L + l];
      rowLevel[l] = medianOf(buf, n);
      let m = -Infinity;
      for (let s = a1; s <= b1; s++) m = Math.max(m, f.level[s * L + l]);
      rowPeak[l] = m;
    }
    for (let l = 0; l < L; l++) {
      const from = Math.max(0, l - 2);
      const to = Math.min(L - 1, l + 2);
      for (let k = from; k <= to; k++) buf[k - from] = rowLevel[k];
      level[j * L + l] = medianOf(buf, to - from + 1);
      for (let k = from; k <= to; k++) buf[k - from] = rowPeak[k];
      peak[j * L + l] = medianOf(buf, to - from + 1);
    }
  }
  return { rows, lines: L, level, peak };
}

/** Una ventana entre costillas: sus líneas [a, b) y la profundidad de su línea pleural (celda; −1 si no se halló). */
interface Window {
  a: number;
  b: number;
  depth: number;
}

/** Los cortes del cuadro, relativos a su pared. */
interface Scale {
  wall: number;
  dark: number;
  strong: number;
  floor: number;
}

/** La pared de referencia: la mediana de su moteado. */
function wallLevel(c: Cells, floor: number): number {
  const v: number[] = [];
  for (let j = P.wallFromMm.value; j < P.wallToMm.value; j++)
    for (let l = 0; l < c.lines; l++) if (c.level[j * c.lines + l] > floor + 2) v.push(c.level[j * c.lines + l]);
  return v.length < c.lines ? Number.NaN : median(v);
}

/** Las costillas (el primer eco fuerte, sin nada debajo) y las ventanas entre ellas, con la profundidad de su pleura (paso 1). */
function findWindows(f: PolarFrame, c: Cells, k: Scale): Window[] {
  const { lines: L, rows, level, peak } = c;
  const pl = findPleura(f);
  const isDark = (j: number, l: number): boolean => level[j * L + l] <= k.dark;
  const bone = new Uint8Array(L);
  const boneAt: number[] = [];
  const airAt: number[] = [];
  for (let l = 0; l < L; l++) {
    let first = -1;
    for (let j = 5; j < 36 && first < 0; j++) if (peak[j * L + l] >= k.strong && peak[j * L + l] >= peak[(j + 1) * L + l]) first = j;
    const isPleura = pl.visible[l] && first > 0 && Math.abs(pl.mm[l] - first) < 2.5;
    let empty = 0;
    const from = first > 0 ? first + 2 : 14;
    for (let j = from; j < from + 10; j++) if (level[j * L + l] <= k.floor + 1.5) empty++;
    if (empty >= 8 && !isPleura) {
      bone[l] = 1;
      if (first > 0) boneAt.push(first);
    } else if (isPleura) airAt.push(first);
  }
  const windows: Window[] = [];
  for (let l = 0; l < L; l++) {
    if (bone[l]) continue;
    let e = l;
    while (e < L && !bone[e]) e++;
    if (e - l >= 5) windows.push({ a: l, b: e, depth: -1 });
    l = e;
  }
  /** El eco típico de cada profundidad en las líneas [a, b): sin las que ya están en negro por encima. */
  const profile = (a: number, b: number, lo: number, hi: number): number[] => {
    const out = new Array<number>(rows).fill(-Infinity);
    const v = new Float32Array(L);
    for (let j = lo; j <= hi; j++) {
      let n = 0;
      for (let l = a; l < b; l++) {
        if (bone[l] || (isDark(j - 3, l) && isDark(j - 2, l))) continue;
        v[n++] = Math.max(peak[(j - 1) * L + l], peak[j * L + l], peak[(j + 1) * L + l]);
      }
      // mediana por ordenación nativa: aquí hay hasta 192 valores
      if (n >= 0.4 * (b - a)) out[j] = v.slice(0, n).sort()[n >> 1];
    }
    return out;
  };
  let ref = -1;
  if (boneAt.length >= 6) ref = median(boneAt) + RIB_TO_PLEURA_MM;
  else if (airAt.length >= 12) ref = airAt.sort((x, y) => x - y)[airAt.length >> 2];
  else {
    const m = profile(0, L, 8, 37);
    const top = Math.max(...m) - k.wall;
    for (let j = 9; j <= 36 && ref < 0; j++) if (m[j] - k.wall >= Math.max(8, 0.5 * top) && m[j] >= m[j - 1] && m[j] >= m[j + 1]) ref = j;
  }
  if (ref < 0) return [];
  for (const w of windows) {
    const lo = Math.max(8, Math.round(ref) - 5);
    const hi = Math.min(rows - 2, Math.floor(ref + 7));
    const m = profile(w.a, w.b, lo, hi);
    for (let j = lo; j <= hi; j++) if (m[j] > -Infinity && (w.depth < 0 || m[j] > m[w.depth])) w.depth = j;
    if (w.depth > 0 && m[w.depth] >= k.strong) continue;
    // sin espejo ahí, el hueso no era una costilla (la escápula, una apófisis): la pleura es la línea fuerte que sigue, a la misma
    // profundidad en media ventana. El borde de un pulmón sin aire no lo está: es quebrado
    const deep = profile(w.a, w.b, hi + 1, Math.min(rows - 2, DEEPEST_PLEURA_MM));
    const j = deep.findIndex((v, i) => v >= k.strong && v >= (deep[i + 1] ?? -Infinity));
    // y sin una banda negra en medio, que sería un derrame con el pulmón detrás
    let black = 0;
    for (let r = w.depth + 1; r < j && black < 3; r++) {
      let n = 0;
      for (let l = w.a; l < w.b; l++) if (isDark(r, l)) n++;
      black = 2 * n > w.b - w.a ? black + 1 : 0;
    }
    if (j > 0 && black < 3) w.depth = j;
  }
  return windows.filter((w) => w.depth > 0);
}

/**
 * La celda de la línea pleural en cada línea de una ventana, siguiendo su eco fuerte de vecina en vecina; −1 donde no se sigue. Una sola
 * profundidad vale para el espacio corto entre dos costillas; con la sonda paralela a ellas la ventana es el sector entero y la pleura va
 * de 17 mm en un borde a 30 en el otro. Sigue el brillo y no la réplica a 2D (`findPleura`), que en la pleura oblicua se apaga.
 */
function trackPleura(c: Cells, k: Scale, w: Window, pitch: (mm: number) => number): number[] {
  const n = w.b - w.a;
  const mm = pitch(w.depth);
  const gap = Math.max(1, Math.round(P.trackGapMm.value / mm));
  // la pendiente se mira en un tramo de unos 4 mm: de una línea a la siguiente la celda de 1 mm da saltos
  const span = Math.max(gap + 1, Math.round(4 / mm));
  const fall = P.trackSlope.value * span * mm;
  const echo = (i: number, j: number): number => c.peak[j * c.lines + w.a + i];
  /** El eco fuerte más brillante de la línea i entre dos celdas; −1 sin él. */
  const strongest = (i: number, lo: number, hi: number, least = k.strong): number => {
    let best = -1;
    for (let j = Math.max(5, lo); j <= Math.min(c.rows - 1, hi); j++) {
      if (echo(i, j) >= least && (best < 0 || echo(i, j) > echo(i, best))) best = j;
    }
    return best;
  };
  const path = new Array<number>(n).fill(-1);
  /** Sigue la línea desde un punto, a los dos lados y sin salir de [a, b); devuelve lo que recorrió. */
  const follow = (seed: number, at: number, a: number, b: number): Map<number, number> => {
    const got = new Map([[seed, at]]);
    // la línea se apaga a trechos, pero no hasta aquí: el mismo corte con que se cuentan sus roturas (`pleuraBreaks`)
    const least = Math.max(echo(seed, at) - P.pleuraDropDb.value, k.wall + 20);
    for (const dir of [1, -1])
      for (let i = seed + dir, last = seed; i >= a && i < b && Math.abs(i - last) <= gap; i += dir) {
        // tras un hueco puede haber seguido subiendo o bajando
        const reach = Math.max(1, Math.round(P.trackSlope.value * Math.abs(i - last) * mm));
        const j = strongest(i, got.get(last)! - reach, got.get(last)! + reach, least);
        if (j < 0) continue;
        const back = got.get(i - span * dir);
        if (back !== undefined && Math.abs(back - j) > fall) break;
        got.set(i, j);
        last = i;
      }
    return got;
  };
  const seeds = path.flatMap((_, i) => (strongest(i, w.depth - 2, w.depth + 2) > 0 ? [i] : []));
  if (seeds.length) {
    const seed = seeds[seeds.length >> 1];
    follow(seed, strongest(seed, w.depth - 2, w.depth + 2), 0, n).forEach((j, i) => (path[i] = j));
  }
  // donde no llega, la pleura puede estar más honda: el borde hondo del sector, o la espalda alta al salir de la escápula, que da la
  // profundidad de la ventana. Una línea fuerte de ahí abajo es la pleura si cruza buena parte de ese tramo y es lisa
  const lost: [number, number][] = [];
  path.forEach((j, i) => {
    if (j >= 0) return;
    if (path[i - 1] < 0) lost[lost.length - 1][1] = i + 1;
    else lost.push([i, i + 1]);
  });
  for (const [a, b] of lost) {
    const wide = b - a;
    if (wide * mm < P.tissueWidthMm.value) continue;
    // se empieza por su eco más brillante
    let seed = -1;
    let at = -1;
    for (let i = a; i < b; i++) {
      const j = strongest(i, w.depth, DEEPEST_PLEURA_MM);
      if (j > 0 && (seed < 0 || echo(i, j) > echo(seed, at))) [seed, at] = [i, j];
    }
    if (seed < 0) continue;
    const got = follow(seed, at, a, b);
    const line = [...got].sort(([x], [y]) => x - y);
    if (line.length < P.deepShare.value * wide || roughness(line.map(([, j]) => j)) >= P.shredRoughMm.value) continue;
    // y es la pleura de todo el tramo: lo que hay delante, donde se apaga, sigue siendo pared
    for (let i = a, k = 0; i < b; i++) {
      while (k + 1 < line.length && Math.abs(line[k + 1][0] - i) <= Math.abs(line[k][0] - i)) k++;
      path[i] = line[k][1];
    }
  }
  return path;
}

/** El eco más brillante de la línea l donde se buscó su pleura (dB). */
const lineEcho = (c: Cells, at: number, l: number): number => Math.max(...[-2, -1, 0, 1, 2].map((d) => c.peak[(at + d) * c.lines + l]));

/** Lo que hay bajo la pleura en una línea: qué es, las celdas donde empieza y acaba y el grosor (mm) del líquido. */
interface LineReading {
  kind: LineKind;
  top: number;
  end: number;
  fluidMm: number;
}

/**
 * Lo que hay bajo la pleura en la línea l de una ventana (paso 2). `D`, la celda de su pleura: la suya, si se siguió hasta aquí,
 * o la de la ventana.
 */
function readLine(c: Cells, k: Scale, D: number, l: number): LineReading {
  const { lines: L, rows, level, peak } = c;
  const lv = (j: number): number => level[j * L + l];
  const pk = (j: number): number => peak[j * L + l];
  const out = (kind: LineKind, top = D, end = D, fluidMm = 0) => ({ kind, top, end, fluidMm });
  // la pared ha de verse por encima: si no, es el borde de una sombra
  let seen = 0;
  for (let j = 6; j < D - 1; j++) if (lv(j) > k.dark) seen++;
  if (seen < 0.6 * (D - 7)) return out('none');

  let start = -1;
  for (let j = Math.max(8, D - 4); j <= D + 5 && start < 0; j++)
    if (lv(j) <= k.dark && lv(j + 1) <= k.dark && lv(j + 2) <= k.dark && lv(j + 3) <= k.dark) start = j;
  if (start > 0) {
    let above = -Infinity;
    for (let j = 6; j <= start; j++) above = Math.max(above, pk(j));
    if (above < k.strong) {
      let end = start;
      while (end < rows && lv(end) <= k.dark) end++;
      const thick = end - start;
      if (end >= rows - 6) return out('none');
      if (thick < P.fluidMm.value) return out('unclear', start, end);
      // entre dos líneas: la parietal justo encima; debajo, un eco o tejido
      const parietal = Math.max(pk(start), pk(start - 1), pk(start - 2), pk(start - 3));
      const far = Math.max(pk(end - 1), pk(end), pk(end + 1), pk(end + 2));
      const behind: number[] = [];
      for (let j = end + 3; j < Math.min(rows, end + 13); j++) behind.push(lv(j));
      const band: number[] = [];
      for (let j = start + 1; j < end - 1; j++) band.push(lv(j));
      const lined = parietal >= k.wall + P.parietalDb.value;
      const backed = far >= k.wall + P.farDb.value || median(behind) >= k.wall + P.farTissueDb.value;
      const black = median(band) <= k.floor + P.fluidFloorDb.value;
      return lined && backed && black ? out('fluid', start, end, thick) : out('unclear', start, end);
    }
  }

  let top = D;
  for (let j = Math.max(7, D - 3); j <= Math.min(rows - 1, D + 4); j++) if (pk(j) > pk(top)) top = j;
  const under: number[] = [];
  for (let j = top + 3; j < Math.min(rows, top + 13); j++) under.push(lv(j));
  if (pk(top) >= k.strong || median(under) > k.wall + P.whiteDb.value) return out('air', top, top);
  let end = top + 1;
  for (let j = top + 2, gap = 0; j < rows && gap <= 2; j++) {
    if (lv(j) <= k.dark) gap++;
    else {
      gap = 0;
      end = j;
    }
  }
  return out(end - top >= P.tissueMm.value ? 'tissue' : 'unclear', top, end);
}

/** Aire dentro del tejido (paso 3): los ecos compactos y los bordes quebrados. */
function countInclusions(c: Cells, lines: readonly LineReading[], pitch: (mm: number) => number, wall: number): number {
  const { lines: L, rows, level, peak } = c;
  const over = new Float32Array(rows * L);
  for (let l = 0; l < L; l++) {
    const { kind, top, end } = lines[l];
    if (kind !== 'tissue') continue;
    const v: number[] = [];
    for (let j = top + 3; j <= Math.min(end, top + 20, rows - 1); j++) v.push(level[j * L + l]);
    const tissue = Math.max(median(v), wall - 8);
    for (let j = top + 5; j < Math.min(rows, top + 75); j++) {
      const d = peak[j * L + l] - tissue;
      if (d >= P.focusDb.value) over[j * L + l] = d;
    }
  }
  /** Un eco que tapa el haz: detrás de sus líneas, negro (`focusShadowDb`). */
  const shadows = (ls: readonly number[], bottoms: readonly number[]): boolean => {
    const behind = ls.flatMap((l, n) => {
      const v: number[] = [];
      for (let j = bottoms[n] + 3; j < Math.min(rows, bottoms[n] + 15); j++) v.push(level[j * L + l]);
      return v;
    });
    return behind.length > 0 && median(behind) < wall - P.focusShadowDb.value;
  };
  let found = 0;
  const seen = new Uint8Array(rows * L);
  for (let i = 0; i < over.length; i++) {
    if (!over[i] || seen[i]) continue;
    // el eco entero: celdas vecinas (con un hueco de una línea)
    const stack = [i];
    seen[i] = 1;
    const span = new Map<number, [number, number]>();
    let bright = 0;
    while (stack.length) {
      const x = stack.pop()!;
      const j = Math.floor(x / L);
      const l = x % L;
      bright = Math.max(bright, over[x]);
      const s = span.get(l);
      if (!s) span.set(l, [j, j]);
      else {
        s[0] = Math.min(s[0], j);
        s[1] = Math.max(s[1], j);
      }
      for (let dj = -1; dj <= 1; dj++)
        for (let dl = -2; dl <= 2; dl++) {
          const q = (j + dj) * L + l + dl;
          if (j + dj < 0 || j + dj >= rows || l + dl < 0 || l + dl >= L || !over[q] || seen[q]) continue;
          seen[q] = 1;
          stack.push(q);
        }
    }
    const ls = [...span.keys()].sort((a, b) => a - b);
    const tops = ls.map((l) => span.get(l)![0]);
    const bottoms = ls.map((l) => span.get(l)![1]);
    const top = Math.min(...tops);
    const width = (ls[ls.length - 1] - ls[0] + 1) * pitch(top);
    const height = Math.max(...bottoms) - top + 1;
    const thick = median(ls.map((_, n) => bottoms[n] - tops[n] + 1));
    const depth = top - lines[ls[0]].top;
    const compact =
      thick >= P.focusMm.value &&
      height <= 20 &&
      width >= 1.2 &&
      width <= P.focusAspect.value * height &&
      width * height >= P.focusAreaMm2.value &&
      depth <= P.focusDepthMm.value &&
      !shadows(ls, bottoms);
    const shred =
      width >= P.shredWidthMm.value &&
      bright >= P.shredDb.value &&
      depth <= 45 &&
      roughness(ls.map((_, n) => 0.5 * (tops[n] + bottoms[n]))) >= P.shredRoughMm.value;
    if (compact || shred) found++;
  }
  return found;
}

/** Desviación típica de una línea frente a su parábola: una cápsula curva es lisa. */
function roughness(y: readonly number[]): number {
  const n = y.length;
  if (n < 4) return 0;
  // base ortogonal en la rejilla: 1, t, t² − su media
  const t = y.map((_, i) => i - (n - 1) / 2);
  const m2 = t.reduce((a, v) => a + v * v, 0) / n;
  const q = t.map((v) => v * v - m2);
  const mean = y.reduce((a, b) => a + b, 0) / n;
  const dot = (a: readonly number[], b: readonly number[]): number => a.reduce((sum, v, i) => sum + v * b[i], 0);
  const b1 = dot(t, y) / dot(t, t);
  const b2 = dot(q, y) / dot(q, q);
  return Math.sqrt(y.reduce((a, v, i) => a + (v - mean - b1 * t[i] - b2 * q[i]) ** 2, 0) / n);
}

/** Una parábola por los puntos (x, y), que descarta los que se apartan (mínimos cuadrados con recorte cada vez más ceñido). */
function smoothCurve(x: readonly number[], y: readonly number[]): (x: number) => number {
  const x0 = x[x.length >> 1];
  let q = [median(y), 0, 0];
  const at = (v: number): number => {
    const t = (v - x0) / 20;
    return q[0] + q[1] * t + q[2] * t * t;
  };
  for (const tol of [3, 1.5, 0.7, 0.5]) {
    const a = [
      [0, 0, 0],
      // una pizca de rigidez: con pocos puntos la curva no se dobla
      [0, 0.05, 0],
      [0, 0, 0.5],
    ];
    const r = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < x.length; i++) {
      if (Math.abs(y[i] - at(x[i])) > tol) continue;
      n++;
      const t = (x[i] - x0) / 20;
      const v = [1, t, t * t];
      for (let p = 0; p < 3; p++) {
        r[p] += v[p] * y[i];
        for (let s = 0; s < 3; s++) a[p][s] += v[p] * v[s];
      }
    }
    if (n < 6) break;
    for (let p = 0; p < 3; p++)
      for (let s = p + 1; s < 3; s++) {
        const m = a[s][p] / a[p][p];
        for (let t = p; t < 3; t++) a[s][t] -= m * a[p][t];
        r[s] -= m * r[p];
      }
    const z = [0, 0, 0];
    for (let p = 2; p >= 0; p--) {
      let s = r[p];
      for (let t = p + 1; t < 3; t++) s -= a[p][t] * z[t];
      z[p] = s / a[p][p];
    }
    q = z;
  }
  return at;
}

/** Cuánto sobre la profundidad de su ventana puede quedar la línea pleural (mm): más arriba están la fascia y el borde de la costilla. */
const PLEURA_UP_MM = 2.5;

/** Los hundimientos de la línea pleural en las ventanas con aire (paso 5): el largo mirado y el hundido (mm). */
function pleuraBreaks(
  f: PolarFrame,
  windows: readonly Window[],
  k: Scale,
  pitch: (mm: number) => number,
  read: ReadonlyArray<{ kind: LineKind }>,
): { seen: number; broken: number } {
  const L = f.lines;
  const at = (mm: number): number => Math.max(0, Math.min(f.samples - 1, Math.round(mm / f.sampleMm - 0.5)));
  const least = k.wall + P.pleuraOverWallDb.value;
  let seen = 0;
  let broken = 0;
  // sin costillas la ventana es el sector entero: se mira por tramos, que la pleura de punta a punta no es una parábola
  const spans = windows.flatMap((w) => {
    const n = Math.max(1, Math.round(((w.b - w.a) * pitch(w.depth)) / SPAN_MM));
    const cut = (i: number): number => w.a + Math.round(((w.b - w.a) * i) / n);
    return Array.from({ length: n }, (_, i) => ({ a: cut(i), b: cut(i + 1), depth: w.depth }));
  });
  for (const w of spans) {
    if (w.b - w.a < 10) continue;
    const from = at(w.depth - PLEURA_UP_MM);
    const to = at(w.depth + 6);
    const peaks: number[] = [];
    for (let l = w.a; l < w.b; l++) {
      let m = -Infinity;
      for (let s = from; s <= to; s++) m = Math.max(m, f.level[s * L + l]);
      peaks.push(m);
    }
    const pleura = median(peaks);
    // sin línea, o con tejido o líquido en media ventana, no hay pleura con aire que mirar
    let solid = 0;
    for (let l = w.a; l < w.b; l++) if (read[l].kind === 'tissue' || read[l].kind === 'fluid') solid++;
    if (pleura < least || 2 * solid > w.b - w.a) continue;
    const cut = Math.max(pleura - P.pleuraDropDb.value, least);
    // el borde de arriba de la línea pleural
    const x: number[] = [];
    const y: number[] = [];
    for (let l = w.a; l < w.b; l++) {
      let s = from;
      while (s <= to && f.level[s * L + l] < cut) s++;
      if (s > to) continue;
      x.push(l);
      y.push((s + 0.5) * f.sampleMm);
    }
    if (x.length < 8) continue;
    const curve = smoothCurve(x, y);
    // bajo la sombra de otro hueso (la punta de la escápula) la línea se apaga: eso no es una rotura
    const shaded = (l: number): boolean => {
      for (let s = at(5); s < at(w.depth - 4); s++) if (f.level[s * L + l] >= k.strong) return true;
      return false;
    };
    /** La profundidad del eco hundido de una línea (mm); −1 sin él. */
    const sunk = (l: number): number => {
      const c = curve(l);
      const top = at(c + P.sunkFromMm.value + 0.2);
      let deep = top;
      for (let s = top; s <= at(c + P.sunkToMm.value); s++) if (f.level[s * L + l] > f.level[deep * L + l]) deep = s;
      const v = f.level[deep * L + l];
      // en el borde de la búsqueda es la cola de la propia línea
      if (deep === top || v < k.wall + P.sunkDb.value) return -1;
      for (let s = at(c - 1); s <= at(c + P.sunkFromMm.value); s++) if (f.level[s * L + l] > v) return -1;
      const below: number[] = [];
      for (let s = deep + Math.round(1.5 / f.sampleMm); s <= deep + Math.round(5 / f.sampleMm) && s < f.samples; s++)
        below.push(f.level[s * L + l]);
      return v - median(below) >= P.sunkOverDb.value && !shaded(l) ? (deep + 0.5) * f.sampleMm : -1;
    };
    const mm = pitch(w.depth);
    seen += (w.b - w.a) * mm;
    for (let l = w.a; l < w.b; l++) {
      const run: number[] = [];
      for (let d = sunk(l); d > 0; d = l + run.length < w.b ? sunk(l + run.length) : -1) run.push(d);
      const wide = run.length * mm;
      const flat = wide >= P.flatMm.value && roughness(run) < P.shredRoughMm.value;
      if (wide >= P.breakMinMm.value && !flat) broken += wide;
      l += run.length;
    }
  }
  return { seen, broken };
}

/** Lee el tejido, el líquido y la línea pleural de un cuadro. */
export function detectSolid(f: PolarFrame): SolidFrame {
  const empty: SolidFrame = {
    airMm: 0,
    tissueMm: 0,
    fluidMm: 0,
    inclusions: 0,
    fluidDepthMm: 0,
    pleuraMm: 0,
    brokenMm: 0,
    consolidation: false,
    tissueOnly: false,
    oblique: false,
    effusion: false,
    irregularPleura: false,
    noPleura: false,
    shallow: false,
    unreadable: null,
    lines: new Array<LineKind>(f.lines).fill('none'),
  };
  if (f.gainOverPresetDb !== undefined && outOfGainRange(f, findPleura(f).mm)) return { ...empty, unreadable: 'bright' };
  const c = cells(f);
  // el suelo de la pantalla o, si no se dice, el nivel más bajo del cuadro: en uno sin sombras, el pulmón no es ese negro
  let bottom = f.blackDb ?? Infinity;
  for (const v of c.level) bottom = Math.min(bottom, v);
  const wall = wallLevel(c, bottom);
  const floor = Math.max(bottom, wall - SHADOW_DB);
  const white = f.whiteDb ?? Infinity;
  if (Number.isNaN(wall) || wall < (f.blackDb ?? bottom) + FOOTROOM_DB) return { ...empty, unreadable: 'dark' };
  if (wall > white - HEADROOM_DB) return { ...empty, unreadable: 'bright' };
  const k: Scale = {
    wall,
    floor,
    dark: Math.max(wall - P.darkDb.value, floor + 3),
    // con más ganancia la pleura satura: el aire llega al blanco
    strong: Math.min(wall + P.strongDb.value, white - 2),
  };
  const windows = findWindows(f, c, k);
  const pitch = (mm: number): number => (f.apexMm > 0 ? (f.apexMm + mm) * f.lineStepRad : f.lineStepRad);
  // cada línea, con la celda donde se buscó su pleura
  const read = Array.from({ length: f.lines }, (): LineReading & { from: number } => ({
    kind: 'none',
    top: 0,
    end: 0,
    fluidMm: 0,
    from: 0,
  }));
  for (const w of windows) {
    const own = trackPleura(c, k, w, pitch);
    for (let l = w.a; l < w.b; l++) {
      const from = own[l - w.a] > 0 ? own[l - w.a] : w.depth;
      read[l] = { ...readLine(c, k, from, l), from };
    }
    for (let l = w.a; l < w.b; l++) {
      if (read[l].kind !== 'tissue') continue;
      const from = l;
      while (l + 1 < w.b && read[l + 1].kind === 'tissue') l++;
      const beside = read[from - 1]?.kind === 'air' || read[l + 1]?.kind === 'air';
      if (beside && (l - from + 1) * pitch(w.depth) < P.tissueRunMm.value) for (let i = from; i <= l; i++) read[i].kind = 'unclear';
    }
  }
  const width = (kind: LineKind): number => read.reduce((s, r) => (r.kind === kind ? s + pitch(r.top) : s), 0);
  const airMm = width('air');
  const tissueMm = width('tissue');
  const fluidMm = width('fluid');
  const effusion = fluidMm >= P.fluidWidthMm.value;
  const pleuraEcho = read.flatMap((r, l) => (r.kind === 'tissue' ? [lineEcho(c, r.from, l)] : []));
  const hasTissue = tissueMm >= P.tissueWidthMm.value && median(pleuraEcho) >= wall + P.tissueLineDb.value;
  const inclusions = hasTissue ? countInclusions(c, read, pitch, wall) : 0;
  const tilted = Math.abs(f.tiltRad ?? 0) > P.maxTiltRad.value;
  const consolidation = inclusions > 0 && !tilted;
  const noPleura = airMm + tissueMm + fluidMm < P.windowMm.value;
  const breaks = pleuraBreaks(f, windows, k, pitch, read);
  return {
    airMm,
    tissueMm,
    fluidMm,
    inclusions,
    fluidDepthMm: effusion ? median(read.flatMap((r) => (r.kind === 'fluid' ? [r.fluidMm] : []))) : 0,
    pleuraMm: breaks.seen,
    brokenMm: breaks.broken,
    consolidation,
    tissueOnly: hasTissue && !consolidation && !effusion && !tilted && airMm < P.windowMm.value,
    oblique: tilted && !effusion && (hasTissue || noPleura),
    effusion,
    // donde empieza el líquido la línea pleural se dobla y se aparta: eso no es una rotura
    irregularPleura: breaks.broken >= P.brokenMm.value && !tilted && !effusion,
    noPleura,
    shallow: 2 * median(read.flatMap((r) => (r.kind === 'air' ? [r.top] : []))) + 2 >= f.samples * f.sampleMm,
    unreadable: null,
    lines: read.map((r) => r.kind),
  };
}

/**
 * Un clip se lee por mayoría de sus cuadros legibles: el tejido, el líquido y la pleura rota están en todos; un cuadro suelto
 * es el moteado o el paso de un borde. Las medidas son las del cuadro central por su hallazgo; `lines`, las del último.
 */
export function clipSolid(frames: readonly SolidFrame[]): SolidFrame {
  if (frames.length === 0) throw new RangeError('clipSolid: clip sin cuadros');
  const readable = frames.filter((x) => x.unreadable === null);
  if (readable.length === 0) return frames[0];
  const most = (test: (x: SolidFrame) => boolean): boolean => 2 * readable.filter(test).length > readable.length;
  const mid = (get: (x: SolidFrame) => number): number => median(readable.map(get));
  const consolidation = most((x) => x.consolidation);
  const effusion = most((x) => x.effusion);
  return {
    airMm: mid((x) => x.airMm),
    tissueMm: mid((x) => x.tissueMm),
    fluidMm: mid((x) => x.fluidMm),
    inclusions: mid((x) => x.inclusions),
    fluidDepthMm: effusion ? mid((x) => x.fluidDepthMm) : 0,
    pleuraMm: mid((x) => x.pleuraMm),
    brokenMm: mid((x) => x.brokenMm),
    consolidation,
    effusion,
    tissueOnly: !consolidation && !effusion && most((x) => x.tissueOnly || x.consolidation),
    oblique: most((x) => x.oblique),
    irregularPleura: !effusion && most((x) => x.irregularPleura),
    noPleura: most((x) => x.noPleura),
    shallow: most((x) => x.shallow),
    unreadable: null,
    lines: readable[readable.length - 1].lines,
  };
}
