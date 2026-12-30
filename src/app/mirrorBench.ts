import { CURTAIN_GAS_KIND, CURTAIN_MIN_AIR } from '../ultrasound/pleura';
import { MEDIUM_SAME } from '../ultrasound/medium';
import type { Vec3 } from '../core/vec3';
import { TISSUES, Tissue } from '../anatomy/tissues';
import type { Transducer } from '../probe/probe';
import { lineHits, type SegmentGrid } from '../ultrasound/transmission';
import type { TransmissionRead, UltrasoundRenderer } from '../ultrasound/renderer';
import { compoundedEnvelope, SUB_BANDS } from '../ultrasound/frequencyCompound';
import { lateralTwin, type LateralParityInputs } from './lateralParity';
import type { EnvelopeFrame } from './speckle';

/**
 * El espejo del diafragma (meta F-T34 de la base, `docs/knowledge/physics.md` §5; lus-sim, decisión 37): con el pulmón aireado
 * sobre el diafragma, la interfaz diafragma–pulmón refleja casi todo y el hígado o el bazo reaparecen al otro lado, virtuales; la
 * base pide que el virtual esté presente y sea ≥ 3 dB más débil que el real, y que la columna no se vea sobre el diafragma. La
 * imagen no lo pinta: la pasada A sigue el rayo reflejado en el primer pulmón del tórax y la B forma lo que encuentra por ese
 * camino.
 *
 * Se mide el nivel compensado anterior al mapa de grises (`level`: la envolvente con la TGC del usuario, la compensación nominal y la
 * ganancia, `displayLevelDb`), línea por línea, en una ventana de tejido real antes del espejo y en otra de virtual detrás, a la
 * misma distancia de él (`MIRROR_WINDOW`). Con la envolvente sin compensar la diferencia sería sobre todo la atenuación del
 * camino de más (≈ 9 dB en 30 mm de hígado), no el espejo. El gris de 8 bits se lee aparte en el mismo cuadro.
 */
export const MIRROR_WINDOW = {
  /** Separación de cada ventana del espejo (mm): fuera del eco de la cara del diafragma. */
  gapMm: 5,
  /** Largo de cada ventana (mm). */
  lengthMm: 20,
} as const;

/**
 * Nivel compensado (dB) desde el que el virtual cuenta como presente, con el preajuste pulmonar a 16 cm: 6 dB sobre el ruido del
 * receptor medido donde no hay tejido que ver (la mutación «sin espejo, el rayo sigue recto» deja detrás del espejo solo gas: el
 * virtual medido en las mismas vistas, −87,9 a −89,5 dB con GPU real, 03-10-2026) [SUPUESTO: el margen de 6 dB].
 */
export const PRESENT_MIN_DB = -82;

export interface MirrorStats {
  /** Líneas con espejo y las dos ventanas dentro de la imagen. */
  lines: number;
  /** Profundidad mediana del espejo en ellas (mm). */
  mirrorMm: number;
  /** Nivel compensado medio (dB, en potencia) del tejido real antes del espejo y del virtual detrás. */
  realDb: number;
  virtualDb: number;
  /** Real menos virtual en el nivel compensado (dB): F-T34 pide ≥ 3. */
  contrastDb: number;
  /** Lo mismo con la envolvente sin compensar (dB): sobre todo la atenuación del camino de más; solo como referencia. */
  rawContrastDb: number;
  /** Mismas muestras con la compensación evaluada en el espejo de cada línea para ambas ramas (dB). */
  fixedContrastDb: number;
  /** Contraste compensado menos el control a profundidad fija por línea (dB). */
  depthEffectDb: number;
}

/**
 * El espejo de cada línea (mm a lo largo de ella; −1 sin espejo) a partir de la transmisión de la pasada A
 * (`TransmissionRead.mirrorHit`, por fila: −1 hasta la fila del espejo): la primera fila que lo tiene.
 */
export function mirrorDepths(lines: number, samples: number, mirrorHit: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let u = 0; u < lines; u++) {
    let m = -1;
    for (let k = 0; k < samples && m < 0; k++) if (mirrorHit[k * lines + u] >= 0) m = mirrorHit[k * lines + u];
    out.push(m);
  }
  return out;
}

/** Media en potencia (dB) de niveles en dB. */
function powerMeanDb(sumLinear: number, n: number): number {
  return 10 * Math.log10(sumLinear / n);
}

// Una línea solo aporta muestras si caben ambas ventanas. El eco del propio diafragma se excluye en las dos medidas.
const eligible = (m: number, depth: number): boolean =>
  m >= MIRROR_WINDOW.gapMm + MIRROR_WINDOW.lengthMm && m + MIRROR_WINDOW.gapMm + MIRROR_WINDOW.lengthMm <= depth;
const inWindow = (distance: number): boolean => distance > MIRROR_WINDOW.gapMm && distance <= MIRROR_WINDOW.gapMm + MIRROR_WINDOW.lengthMm;

/**
 * Control geométrico independiente de la amplitud (decisión 137). El cruce de la GPU selecciona la línea.
 * El gemelo de A0 en TS reconstruye ambos trayectos respecto de su propio cruce, con tolerancia de un
 * segmento en profundidad. Un par indica tejido central de la misma clase, sin exigir identidad material.
 */
export function mirrorSupport(
  mirror: readonly number[],
  depthMm: number,
  stepMm: number,
  trace: (line: number) => { crossing: number; tissues: (offsetMm: number) => [Tissue, Tissue] },
) {
  if (!(stepMm > 0 && Number.isFinite(stepMm))) throw new RangeError('mirrorSupport: paso axial inválido');
  const count = () => ({ direct: 0, reflected: 0, paired: 0 });
  const liver = count();
  const spleen = count();
  let pairs = 0;
  let matched = 0;
  let rejected = 0;
  const samples = Math.ceil(MIRROR_WINDOW.lengthMm / stepMm);
  for (const [line, m] of mirror.entries()) {
    if (!eligible(m, depthMm)) continue;
    const { crossing, tissues } = trace(line);
    if (!eligible(crossing, depthMm) || Math.abs(crossing - m) > stepMm) {
      rejected++;
      continue;
    }
    matched++;
    for (let i = 0; i < samples; i++) {
      const distance = MIRROR_WINDOW.gapMm + ((i + 0.5) * MIRROR_WINDOW.lengthMm) / samples;
      const [direct, reflected] = tissues(distance);
      pairs++;
      for (const organ of [Tissue.Liver, Tissue.Spleen]) {
        const stats = organ === Tissue.Liver ? liver : spleen;
        if (direct === organ) stats.direct++;
        if (reflected === organ) stats.reflected++;
        if (direct === organ && reflected === organ) stats.paired++;
      }
    }
  }
  return { matched, rejected, pairs, liver, spleen };
}

/** 214. h2 de A0. Un borde registrado sin lámina puede estar completamente fuera del haz de B. */
export function inactiveRim(h2: Float32Array, u: number, fraction: (D: number, dz: number) => number): boolean {
  const k = 4 * u;
  // El entero codifica tipo + 4·(último segmento de cortina + 1). La rugosidad añade una fracción.
  return (
    h2[k] > 0 &&
    h2[k + 1] < 0 &&
    h2[k + 2] === 0 &&
    Math.floor(h2[k + 3]) === CURTAIN_GAS_KIND &&
    fraction(h2[k], h2[k + 1]) < CURTAIN_MIN_AIR
  );
}

/** 215–216. Una celda solo cuenta si hay pulpa a los dos lados, a igual distancia del cruce de A0. */
export function splenicMask(step: number, origin?: readonly number[]) {
  const cell = (u: number, d: number) => Math.floor(((origin?.[u] ?? 0) + d) / step);
  const cells = new Map<number, Set<number>>();
  const directRows = new Map<number, Set<number>>();
  let distal = -1;
  return {
    add(u: number, d: number, direct: Tissue, reflected: Tissue) {
      if (!inWindow(d) || direct !== Tissue.Spleen || reflected !== Tissue.Spleen) return;
      if (!cells.has(u)) cells.set(u, new Set());
      const row = cell(u, d);
      cells.get(u)!.add(row);
      if (origin) distal = Math.max(distal, row);
      if (origin) {
        if (!directRows.has(u)) directRows.set(u, new Set());
        directRows.get(u)!.add(Math.floor((origin[u] - d) / step));
      }
    },
    // Borde profundo de la última fila confirmada, solo en la rejilla absoluta de B0.
    distalMm: () => (distal < 0 ? null : (distal + 1) * step),
    contains: (u: number, d: number, real = false) =>
      real && origin ? (directRows.get(u)?.has(Math.floor((origin[u] - d) / step)) ?? false) : (cells.get(u)?.has(cell(u, d)) ?? false),
    stats() {
      let pairs = 0,
        longest = 0,
        run = 0,
        previous = -2;
      for (const u of [...cells.keys()].sort((a, b) => a - b)) {
        pairs += cells.get(u)!.size;
        run = u === previous + 1 ? run + 1 : 1;
        longest = Math.max(longest, run);
        previous = u;
      }
      return { pairs, lines: cells.size, longest };
    },
  };
}

/** 218. Confirmación en la malla de B0. La celda se indexa por la fila reflejada y no por la de la transmisión. */
export function splenicCore(
  core: Float32Array,
  rows: number,
  depth: number,
  mirror: readonly number[],
  candidate: ReturnType<typeof splenicMask>,
) {
  const lines = mirror.length,
    step = depth / rows;
  if (!lines || !Number.isInteger(rows) || !(step > 0 && Number.isFinite(step)) || core.length !== 4 * lines * rows)
    throw new RangeError('B0: cuadro incompatible');
  const confirmed = splenicMask(step, mirror);
  const tissue = (u: number, k: number) => {
    const code = core[4 * (k * lines + u) + 3];
    if (!Number.isFinite(code)) throw new RangeError('B0: etiqueta no válida');
    return code < 0 ? Tissue.Air : Math.floor(code) % MEDIUM_SAME;
  };
  for (const [u, m] of mirror.entries()) {
    if (!eligible(m, depth)) continue;
    for (let k = Math.floor((m + MIRROR_WINDOW.gapMm) / step); k < rows; k++) {
      const d = (k + 0.5) * step - m;
      if (d > MIRROR_WINDOW.gapMm + MIRROR_WINDOW.lengthMm) break;
      if (!inWindow(d) || !candidate.contains(u, d)) continue;
      const j = Math.floor((m - d) / step);
      if (!inWindow(m - (j + 0.5) * step)) continue;
      confirmed.add(u, d, tissue(u, j), tissue(u, k));
    }
  }
  return confirmed;
}

/**
 * 211. Direcciones de A0 frente al gemelo en todo cruce concordante. Solo se atribuyen tejidos en líneas despejadas.
 * Trayecto virtual de la GPU hasta el fondo de la imagen o un nuevo obstáculo.
 * Las clases de tejido proceden de la anatomía TS. No mide potencia ni identifica por el lado.
 */
export function mirrorPaths(
  mirror: readonly number[],
  depth: number,
  step: number,
  hits: Float32Array,
  trace: (line: number) => { crossing: number; dir: Vec3; tissue: (direction: Vec3, d: number) => Tissue },
  clearLines: ReadonlySet<number>,
  splenic?: { lines: ReadonlySet<number>; direct: (u: number, d: number) => Tissue; mask: ReturnType<typeof splenicMask> },
) {
  if (!Number.isFinite(step) || step <= 0 || hits.length !== 4 * mirror.length) throw new RangeError('mirrorPaths: cuadro incompatible');
  let lines = 0,
    clear = 0,
    maxChord = 0;
  const count = () => ({ samples: 0, liver: 0, spleen: 0 });
  const near = count(),
    far = count();
  for (const [u, m] of mirror.entries()) {
    if (!eligible(m, depth)) continue;
    const t = trace(u);
    if (!eligible(t.crossing, depth) || Math.abs(t.crossing - m) > step) continue;
    const v: Vec3 = [hits[4 * u], hits[4 * u + 1], hits[4 * u + 2]];
    if (!(Math.abs(Math.hypot(...v) - 1) < 1e-4 && Math.abs(hits[4 * u + 3] - m) <= step))
      throw new RangeError('mirrorPaths: impacto incoherente');
    lines++;
    maxChord = Math.max(maxChord, Math.hypot(v[0] - t.dir[0], v[1] - t.dir[1], v[2] - t.dir[2]));
    const open = clearLines.has(u);
    if (open) clear++;
    const checkSpleen = splenic?.lines.has(u);
    if (!open && !checkSpleen) continue;
    for (let d = step / 2; d <= depth - m; d += step) {
      const tissue = t.tissue(v, d);
      if (TISSUES[tissue].gas || TISSUES[tissue].bone) break;
      if (d <= MIRROR_WINDOW.gapMm) continue;
      if (checkSpleen && splenic && inWindow(d) && tissue === Tissue.Spleen) splenic.mask.add(u, d, splenic.direct(u, d), tissue);
      if (!open) continue;
      const bucket = inWindow(d) ? near : far;
      bucket.samples++;
      if (tissue === Tissue.Spleen) bucket.spleen++;
      if (tissue === Tissue.Liver) bucket.liver++;
    }
  }
  return { lines, clear, maxChord, near, far };
}

/**
 * Gris de 8 bits en las dos ventanas. Cada centro de píxel del cuadro ya renderizado cuenta una vez
 * y se asigna a la línea más próxima. El barrido ya interpoló las líneas vecinas. No se interpola el
 * gris por segunda vez ni se transforma una potencia media en gris.
 */
export function mirrorPixels(
  renderer: Pick<UltrasoundRenderer, 'display' | 'readDisplay' | 'pixelToBeam'>,
  tr: Transducer,
  mirror: readonly number[],
  depthMm: number,
  include?: (line: number, distance: number, real: boolean) => boolean,
) {
  const { width, height, gray } = renderer.readDisplay();
  const layout = renderer.display;
  if (!width || !height || width !== layout.width || height !== layout.height || gray.length !== width * height)
    throw new RangeError('mirrorPixels: el cuadro no corresponde al sector');
  const bandCounts = () => ({ pixels: 0, black: 0, sum: 0, hist: new Uint32Array(256) });
  const real = bandCounts();
  const virtual = bandCounts();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const beam = renderer.pixelToBeam(x + 0.5, y + 0.5, tr, depthMm);
      if (!beam) continue;
      const u = Math.min(mirror.length - 1, Math.floor(((beam.theta + tr.halfSector) / (2 * tr.halfSector)) * mirror.length));
      const m = mirror[u];
      if (!eligible(m, depthMm) || !inWindow(Math.abs(beam.r - m))) continue;
      if (include && !include(u, Math.abs(beam.r - m), beam.r < m)) continue;
      const band = beam.r < m ? real : virtual;
      const grey = gray[y * width + x];
      band.pixels++;
      band.sum += grey;
      band.hist[grey]++;
      if (grey === 0) band.black++;
    }
  }
  const stats = ({ pixels, black, sum, hist }: typeof real) => ({ pixels, black, white: hist[255], mean: pixels ? sum / pixels : null });
  // Masa común de ambos histogramas normalizados por separado. Conservar el cero del
  // cuadro original y calcular también el solapamiento condicionado a grises positivos.
  function overlap(skipBlack: boolean) {
    const a = real.pixels - (skipBlack ? real.black : 0),
      b = virtual.pixels - (skipBlack ? virtual.black : 0);
    if (!a || !b) return null;
    let common = 0;
    for (let i = skipBlack ? 1 : 0; i < 256; i++) common += Math.min(real.hist[i] / a, virtual.hist[i] / b);
    return Math.min(1, common);
  }
  return { real: stats(real), virtual: stats(virtual), overlap: overlap(false), positiveOverlap: overlap(true) };
}

/**
 * Contraste real − virtual del espejo en la envolvente `env` (profundidad `depthMm`), con el espejo de cada línea y el nivel
 * compensado `level(envDb, r)` de una muestra de envolvente `envDb` (dB re 1) a la distancia r (mm).
 */
export function mirrorContrast(
  env: EnvelopeFrame,
  mirror: readonly number[],
  depthMm: number,
  level: (envDb: number, r: number) => number,
  amplitudeFloor = 1e-12,
): MirrorStats {
  if (mirror.length !== env.lines) throw new RangeError(`mirrorContrast: ${mirror.length} espejos para ${env.lines} líneas`);
  const dz = depthMm / env.samples;
  const acc = { real: 0, virt: 0, rawReal: 0, rawVirt: 0, fixedReal: 0, fixedVirt: 0, nReal: 0, nVirt: 0 };
  const used: number[] = [];
  for (let u = 0; u < env.lines; u++) {
    const m = mirror[u];
    if (!eligible(m, depthMm)) continue;
    used.push(m);
    for (let k = 0; k < env.samples; k++) {
      const r = (k + 0.5) * dz;
      const a = env.data[k * env.lines + u];
      if (!inWindow(Math.abs(r - m))) continue;
      const db = 20 * Math.log10(Math.max(a, amplitudeFloor));
      const shown = 10 ** (level(db, r) / 10);
      const fixed = 10 ** (level(db, m) / 10);
      if (r < m) {
        acc.fixedReal += fixed;
        acc.real += shown;
        acc.rawReal += a * a;
        acc.nReal++;
      } else {
        acc.fixedVirt += fixed;
        acc.virt += shown;
        acc.rawVirt += a * a;
        acc.nVirt++;
      }
    }
  }
  if (used.length === 0 || acc.nReal === 0 || acc.nVirt === 0)
    return {
      lines: 0,
      mirrorMm: NaN,
      realDb: NaN,
      virtualDb: NaN,
      contrastDb: NaN,
      rawContrastDb: NaN,
      fixedContrastDb: NaN,
      depthEffectDb: NaN,
    };
  used.sort((a, b) => a - b);
  const fixedContrastDb = powerMeanDb(acc.fixedReal, acc.nReal) - powerMeanDb(acc.fixedVirt, acc.nVirt);
  const realDb = powerMeanDb(acc.real, acc.nReal);
  const virtualDb = powerMeanDb(acc.virt, acc.nVirt);
  return {
    lines: used.length,
    mirrorMm: used[Math.floor(used.length / 2)],
    realDb,
    virtualDb,
    contrastDb: realDb - virtualDb,
    fixedContrastDb,
    depthEffectDb: realDb - virtualDb - fixedContrastDb,
    rawContrastDb: powerMeanDb(acc.rawReal, acc.nReal) - powerMeanDb(acc.rawVirt, acc.nVirt),
  };
}

/**
 * Transmisión de la mirada central antes de formar el campo (decisión 145). La apertura ya pondera
 * sus elementos por contacto. El último control aplica además el factor de la línea de salida de B.
 * Las tres lecturas comparten ventanas y rejilla gruesa. No son una estimación de la envolvente.
 */
export function mirrorTransmission(
  tr: Pick<TransmissionRead, 'lines' | 'samples' | 'single' | 'aperture' | 'look'>,
  grid: SegmentGrid,
  mirror: readonly number[],
  depthMm: number,
  level: (db: number, r: number) => number,
  inactive?: (u: number) => boolean,
) {
  const { lines, samples, single, aperture } = tr;
  const { contact, boneEntryMm, pleuraD } = grid;
  if (
    tr.look !== 0 ||
    grid.lines !== lines ||
    grid.rows !== samples ||
    grid.stepMm !== depthMm / samples ||
    mirror.length !== lines ||
    contact?.length !== lines ||
    boneEntryMm?.length !== lines ||
    pleuraD?.length !== lines ||
    single.length !== lines * samples ||
    aperture.length !== lines * samples
  )
    throw new RangeError('mirrorTransmission: adquisición incompleta o incompatible');
  const clearLines = new Set<number>();
  const openLines = new Set<number>();
  const path = { lines: 0, uncoupled: 0, bone: 0, priorGas: 0, pleura: 0 };
  for (const [u, m] of mirror.entries()) {
    if (!eligible(m, depthMm)) continue;
    const { gasSeg, mirrorSeg } = lineHits(grid, u);
    if (mirrorSeg < 0 || !(contact[u] >= 0 && contact[u] <= 1)) throw new RangeError('mirrorTransmission: línea sin registro válido');
    const gas = gasSeg >= 0 && gasSeg < mirrorSeg;
    const bone = boneEntryMm[u] >= 0;
    const pleura = pleuraD[u] >= 0 && pleuraD[u] < m;
    path.lines++;
    if (!contact[u]) path.uncoupled++;
    if (bone) path.bone++;
    if (gas) path.priorGas++;
    if (pleura) path.pleura++;
    if (contact[u] > 0 && !bone && !gas) {
      if (!pleura) clearLines.add(u);
      if (!pleura || inactive?.(u)) openLines.add(u);
    }
  }
  function contrast(data: Float32Array) {
    // Un coeficiente de transmisión nulo debe contribuir exactamente cero potencia.
    const s = mirrorContrast({ lines, samples, data }, mirror, depthMm, level, 0);
    // Sin potencia en alguna banda no existe un cociente. No convertir el suelo logarítmico en señal.
    if (!Number.isFinite(s.rawContrastDb)) return null;
    return { rawDb: s.rawContrastDb, compensatedDb: s.contrastDb };
  }
  return {
    stepMm: grid.stepMm,
    path: { ...path, clear: clearLines.size },
    clearLines,
    openLines,
    single: contrast(single),
    aperture: contrast(aperture),
    coupled: contrast(aperture.map((a, i) => a * contact[i % lines])),
  };
}

/**
 * Control de recepción en F-T34 (decisión 153). Tras la convolución axial de C, detectar directamente
 * las subbandas o pasarlas por el gemelo de D. En una tercera lectura solo se conservan las fuentes
 * de C que pertenecen a la misma ventana que el destino. Cada fuente se clasifica por SU espejo.
 * Se anula el campo complejo antes de mezclar, sin renormalizar pesos. La diferencia de niveles puede
 * tener cualquier signo por interferencia. No mide una fracción de potencia atribuible al órgano.
 */
export function mirrorReceiver(input: LateralParityInputs, mirror: readonly number[], level: (db: number, r: number) => number) {
  const { lines, samples, depthMm, bands, coarseRows, drawn, envelope, coupling } = input;
  const count = lines * samples;
  if (
    lines < 2 ||
    samples < 1 ||
    coarseRows < 1 ||
    !(depthMm > 0) ||
    mirror.length !== lines ||
    drawn.length !== lines * coarseRows ||
    coupling.length !== lines ||
    envelope.length !== count ||
    bands.length !== SUB_BANDS.length ||
    bands.some(({ re, im }) => re.length !== count || im.length !== count)
  )
    throw new RangeError('mirrorReceiver: adquisición incompleta o incompatible');

  const axial = new Float32Array(count);
  const twin = new Float32Array(count);
  const confined = new Float32Array(count);
  const eligibleOnly = new Float32Array(count);
  const masked = { ...input, bands: bands.map(() => ({ re: new Float32Array(count), im: new Float32Array(count) })) };
  const step = depthMm / samples;
  for (const virtual of [false, true]) {
    const cells: number[] = [];
    for (const [u, m] of mirror.entries()) {
      if (!eligible(m, depthMm)) continue;
      for (let k = 0; k < samples; k++) {
        const r = (k + 0.5) * step;
        if (!inWindow(virtual ? r - m : m - r)) continue;
        const i = k * lines + u;
        cells.push(i);
        for (const b of bands.keys()) {
          masked.bands[b].re[i] = bands[b].re[i];
          masked.bands[b].im[i] = bands[b].im[i];
        }
      }
    }
    // Hay que terminar la máscara de todas las líneas antes de calcular las contribuciones vecinas.
    for (const i of cells) {
      const u = i % lines;
      const v = Math.floor(i / lines);
      axial[i] = compoundedEnvelope(bands.map(({ re, im }) => [re[i], im[i]]));
      twin[i] = lateralTwin(input, u, v);
      confined[i] = lateralTwin(masked, u, v);
      if (![axial[i], twin[i], confined[i]].every(Number.isFinite)) throw new RangeError('mirrorReceiver: señal no finita');
    }
    for (const { re, im } of masked.bands) {
      re.fill(0);
      im.fill(0);
    }
  }
  // Restituir todo el campo de las líneas con las dos ventanas, incluidas las fuentes fuera
  // de banda. Conservar la fase, el acoplamiento, los pesos y la sombra del cuadro original.
  for (const [u, m] of mirror.entries()) {
    if (!eligible(m, depthMm)) continue;
    for (let i = u; i < count; i += lines)
      for (const b of bands.keys()) {
        masked.bands[b].re[i] = bands[b].re[i];
        masked.bands[b].im[i] = bands[b].im[i];
      }
  }
  for (const [u, m] of mirror.entries()) {
    if (!eligible(m, depthMm)) continue;
    for (let k = 0; k < samples; k++) {
      if (!inWindow(Math.abs((k + 0.5) * step - m))) continue;
      const i = k * lines + u;
      eligibleOnly[i] = lateralTwin(masked, u, k);
      if (!Number.isFinite(eligibleOnly[i])) throw new RangeError('mirrorReceiver: mezcla no finita');
    }
  }
  function levels(data: Float32Array) {
    const { realDb, virtualDb, contrastDb } = mirrorContrast({ lines, samples, data }, mirror, depthMm, level, 0);
    return Number.isFinite(contrastDb) ? { realDb, virtualDb, contrastDb } : null;
  }
  return { eligibleOnly: levels(eligibleOnly), axial: levels(axial), twin: levels(twin), confined: levels(confined) };
}

export interface ColumnStats {
  /** Líneas con espejo cuya prolongación recta encuentra la columna dentro de la imagen. */
  lines: number;
  /** Nivel compensado medio (dB, en potencia) a ±`COLUMN_HALF_MM` de donde la línea recta la encontraría. */
  columnDb: number;
}

/** Semiventana alrededor del eco que daría la columna (mm). */
export const COLUMN_HALF_MM = 3;

/**
 * La columna sobre el diafragma (F-T34): con el pulmón aireado no se ve. `vertebra[u]`: la distancia (mm) a la que la línea u,
 * siguiendo recta tras su espejo, encontraría la columna (−1 si no la encuentra). Devuelve el nivel compensado ahí, que la prueba
 * compara con el del tejido real: una columna visible sería un eco de hueso muy por encima del tejido. `mirror`: el espejo de cada línea; las
 * que encontrarían la columna a menos de `MIRROR_WINDOW.gapMm` de él no cuentan, como en las ventanas del espejo: ahí el eco es el del propio
 * diafragma, que se apoya en la columna (decisión 73: con la lámina ecogénica, esas líneas medían el diafragma).
 */
export function columnLevel(
  env: EnvelopeFrame,
  mirror: readonly number[],
  vertebra: readonly number[],
  depthMm: number,
  level: (envDb: number, r: number) => number,
): ColumnStats {
  if (mirror.length !== env.lines || vertebra.length !== env.lines)
    throw new RangeError(`columnLevel: ${mirror.length} espejos y ${vertebra.length} columnas para ${env.lines} líneas`);
  const dz = depthMm / env.samples;
  let sum = 0;
  let n = 0;
  let lines = 0;
  for (let u = 0; u < env.lines; u++) {
    const v = vertebra[u];
    if (v < 0 || v + COLUMN_HALF_MM > depthMm || v - COLUMN_HALF_MM < mirror[u] + MIRROR_WINDOW.gapMm) continue;
    lines++;
    for (let k = 0; k < env.samples; k++) {
      const r = (k + 0.5) * dz;
      if (Math.abs(r - v) > COLUMN_HALF_MM) continue;
      sum += 10 ** (level(20 * Math.log10(Math.max(env.data[k * env.lines + u], 1e-12)), r) / 10);
      n++;
    }
  }
  return { lines, columnDb: n ? powerMeanDb(sum, n) : NaN };
}

/** Módulo de la salida compleja de B antes del pulso. Solo el contraste es comparable con C. */
export function mirrorField(
  rgba: Float32Array,
  samples: number,
  mirror: readonly number[],
  depthMm: number,
  level: (db: number, r: number) => number,
) {
  const lines = mirror.length;
  if (!lines || !Number.isInteger(samples) || samples < 1 || rgba.length !== 4 * lines * samples)
    throw new RangeError('mirrorField: campo incompleto');
  const data = new Float32Array(lines * samples);
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.hypot(rgba[4 * i], rgba[4 * i + 1]);
    if (!Number.isFinite(data[i])) throw new RangeError('mirrorField: campo no finito');
  }
  const { rawContrastDb, contrastDb } = mirrorContrast({ lines, samples, data }, mirror, depthMm, level, 0);
  return Number.isFinite(rawContrastDb) && Number.isFinite(contrastDb) ? { rawContrastDb, contrastDb } : null;
}

/** Sensibilidad descriptiva de F-T34. Mantener la ponderación por muestra de cada banda al retirar una línea. */
export function mirrorSensitivity(
  env: EnvelopeFrame,
  mirror: readonly number[],
  depthMm: number,
  level: (db: number, r: number) => number,
  coupling: ArrayLike<number>,
) {
  const { data, lines, samples } = env;
  if (coupling.length !== lines || mirror.length !== lines || data.length !== lines * samples)
    throw new RangeError('mirrorSensitivity: cuadro incompatible');
  const rows: { coupled: boolean; real: number; virtual: number; n: number; v: number }[] = [];
  const step = depthMm / samples;
  for (const [u, m] of mirror.entries()) {
    if (!eligible(m, depthMm)) continue;
    let real = 0,
      virtual = 0,
      n = 0,
      v = 0;
    for (let k = 0; k < samples; k++) {
      const r = (k + 0.5) * step;
      if (!inWindow(Math.abs(r - m))) continue;
      const power = 10 ** (level(20 * Math.log10(Math.max(data[k * lines + u], 1e-12)), r) / 10);
      if (!Number.isFinite(power) || power <= 0) throw new RangeError('mirrorSensitivity: potencia inválida');
      if (r < m) {
        real += power;
        n++;
      } else {
        virtual += power;
        v++;
      }
    }
    if (!n || !v) throw new RangeError('mirrorSensitivity: ventana sin muestras');
    if (!(coupling[u] >= 0 && coupling[u] <= 1)) throw new RangeError('mirrorSensitivity: contacto inválido');
    rows.push({ coupled: coupling[u] > 0, real, virtual, n, v });
  }
  if (!rows.length) return null;
  type Power = Pick<(typeof rows)[number], 'real' | 'virtual' | 'n' | 'v'>;
  const contrast = ({ real, virtual, n, v }: Power) => powerMeanDb(real, n) - powerMeanDb(virtual, v);
  function sum(group: typeof rows, drop?: (typeof rows)[number]) {
    let real = 0,
      virtual = 0,
      n = 0,
      v = 0;
    for (const row of group)
      if (row !== drop) {
        real += row.real;
        virtual += row.virtual;
        n += row.n;
        v += row.v;
      }
    return { real, virtual, n, v };
  }
  function describe(group: typeof rows) {
    const d = group.map(contrast).sort((a, b) => a - b);
    const { real, virtual, n, v } = sum(group);
    return {
      lines: d.length,
      inverted: d.filter((x) => x < 0).length,
      medianDb: d.length ? (d[Math.floor(d.length / 2)] + d[Math.floor((d.length - 1) / 2)]) / 2 : null,
      realDb: n ? powerMeanDb(real, n) : null,
      virtualDb: v ? powerMeanDb(virtual, v) : null,
    };
  }
  // Repetir la suma para no perder señales pequeñas al restar una contribución dominante.
  const rest = rows.length > 1 ? rows.map((drop) => contrast(sum(rows, drop))) : [];
  return {
    ...describe(rows),
    coupled: describe(rows.filter((r) => r.coupled)),
    uncoupled: describe(rows.filter((r) => !r.coupled)),
    withoutOne: rest.length ? { minDb: Math.min(...rest), maxDb: Math.max(...rest) } : null,
  };
}

/**
 * Separación coherente antes del pulso. R es el campo al silenciar las amplitudes de interfaz.
 * I = B − R conserva la fase. El cruce firmado 2 Re(I·R*) puede cancelar potencia.
 * El ensayo intermedio es otra lectura de GPU, independiente de esa resta.
 */
export function mirrorComponents(
  fields: { reference: Float32Array; muted: Float32Array; half: Float32Array },
  mirror: readonly number[],
  depthMm: number,
  level: (db: number, r: number) => number,
) {
  const { reference, muted, half } = fields;
  const samples = reference.length / (4 * mirror.length);
  if (
    !Number.isInteger(samples) ||
    samples < 1 ||
    muted.length !== reference.length ||
    half.length !== reference.length ||
    !(depthMm > 0 && Number.isFinite(depthMm))
  )
    throw new RangeError('Espejo: campos incompatibles');
  const band = () => ({ n: 0, total: 0, residual: 0, interfaces: 0, cross: 0, error: 0 });
  const real = band(),
    virtual = band();
  for (const [line, m] of mirror.entries()) {
    if (!eligible(m, depthMm)) continue;
    for (let k = 0; k < samples; k++) {
      const r = ((k + 0.5) * depthMm) / samples;
      if (!inWindow(Math.abs(r - m))) continue;
      const b = r < m ? real : virtual;
      const weight = 10 ** (level(0, r) / 10);
      if (!Number.isFinite(weight) || weight <= 0) throw new RangeError('Espejo: compensación inválida');
      const i = 4 * (k * mirror.length + line);
      b.n++;
      for (const j of [i, i + 1]) {
        const full = reference[j],
          rest = muted[j],
          face = full - rest;
        const error = half[j] - (rest + 0.5 * face);
        if (!Number.isFinite(error)) throw new RangeError('Espejo: campo no finito en la ventana');
        b.total += weight * full ** 2;
        b.residual += weight * rest ** 2;
        b.interfaces += weight * face ** 2;
        b.cross += weight * 2 * face * rest;
        b.error += weight * error ** 2;
      }
    }
  }
  const summarize = (b: typeof real) =>
    b.n
      ? {
          samples: b.n,
          power: b.total / b.n,
          residualPower: b.residual / b.n,
          interfacePower: b.interfaces / b.n,
          crossPower: b.cross / b.n,
          halfRelativeRms: b.total ? Math.sqrt(b.error / b.total) : null,
        }
      : null;
  const contrast = (a: number, b: number) => (a > 0 && b > 0 ? 10 * Math.log10(a / real.n / (b / virtual.n)) : null);
  return {
    real: summarize(real),
    virtual: summarize(virtual),
    contrastDb: contrast(real.total, virtual.total),
    residualDb: contrast(real.residual, virtual.residual),
    interfaceDb: contrast(real.interfaces, virtual.interfaces),
  };
}

/** Comparación de B antes del filtro axial. El soporte elegible de F-T34 excluye las bandas recortadas.
 * El control debe afectar algún fasor virtual y ninguno real, incluidas las líneas sin espejo. */
export function mirrorChanges(original: Float32Array, smooth: Float32Array, mirror: readonly number[], depthMm: number) {
  const lines = mirror.length;
  const samples = original.length / (4 * lines);
  if (!Number.isInteger(samples) || samples < 1 || original.length !== smooth.length || !Number.isFinite(depthMm) || depthMm <= 0)
    throw new RangeError('Control liso sin geometría compatible');
  let direct = 0,
    reflected = 0,
    modified = 0;
  for (let k = 0; k < samples; k++) {
    const r = ((k + 0.5) * depthMm) / samples;
    for (let u = 0; u < lines; u++) {
      const i = 4 * (k * lines + u);
      const changed = original[i] !== smooth[i] || original[i + 1] !== smooth[i + 1];
      const m = mirror[u];
      if (!Number.isFinite(m) || !Number.isFinite(original[i] + original[i + 1] + smooth[i] + smooth[i + 1]))
        throw new RangeError('Control liso no finito');
      if (m < 0 || r <= m) {
        if (changed) throw new Error('El control liso modifica el campo directo');
        direct++;
      } else if (eligible(m, depthMm) && inWindow(r - m)) {
        reflected++;
        if (changed) modified++;
      }
    }
  }
  return { direct, reflected, modified };
}
