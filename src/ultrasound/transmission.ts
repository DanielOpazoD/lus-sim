import { TISSUES, Tissue } from '../anatomy/tissues';
import { BONE_TRANSMISSION, transmissionAlphaDbPerCm } from './boneTransmission';
import type { Vec3 } from '../core/vec3';
import { IFACE_REACH_MM } from './interfaceEcho';
import { SURFACE_EDGE_MM } from './lungSurface';
import { CURTAIN_CONTIGUOUS_SEGMENTS, CURTAIN_GAS_KIND, CURTAIN_RECORD_MM } from './pleura';
import { glslFloat } from './receiver';
import { alongLineMm, steerBeta, steeredElement } from './steering';

/**
 * Regla de atenuación ida y vuelta a lo largo de un rayo, la MISMA que aplica la
 * pasada A en GLSL (`FRAG_TRANSMISSION`): el gel previo a la piel no atenúa; el gas
 * atenúa 60 dB/cm y no suma absorción; el hueso cobra 6 dB una sola vez al entrar
 * (reflexión en la interfaz) más su absorción por paso; el resto, 2·α(f)·paso. lus-sim (decisión 20): la pérdida de las
 * caras del hueso es la de sus cuatro cruces con las impedancias de la tabla (7,42 dB, `BONE_TRANSMISSION`).
 * La usan la puerta PW (transmisión hasta la muestra) y sus pruebas; el shader la
 * reproduce. Única diferencia deliberada: la pasada A refleja el rayo en el primer
 * pulmón del tórax (espejo diafragmático, en el cruce exacto: `mirrorCrossing`) y sigue; la puerta
 * PW no sigue rayos reflejados. El pulmón de la cortina (decisión 61) no refleja: el rayo sigue recto
 * y paga su gas, como aquí. lus-sim (decisión 20): el hueso atenúa a la frecuencia del pulso que llega a la costilla
 * (`transmissionAlphaDbPerCm`), no a la frecuencia B efectiva del campo profundo.
 */
export const BONE_ENTRY_DB = BONE_TRANSMISSION.params.interfaceLossDb.value;
export const GAS_DB_PER_CM = 60;
/** Pérdida del espejo diafragmático (dB ida y vuelta): la del segmento del espejo en A1. */
export const MIRROR_DB = 0.5;

/** `acinarMm` es el largo total de gas acinar que cruza el rayo dentro de los segmentos de pulmón consolidado. */
export function rayAttenuationDb(tissues: Iterable<Tissue>, stepMm: number, fMHz: number, acinarMm = 0): number {
  let db = 0;
  let entered = false;
  let boneEntered = false;
  for (const t of tissues) {
    if (t === Tissue.Air && !entered) continue; // gel de acoplamiento
    entered = true;
    const props = TISSUES[t];
    if (props.gas) {
      db += GAS_DB_PER_CM * (stepMm / 10);
      continue;
    }
    if (props.bone && !boneEntered) {
      db += BONE_ENTRY_DB;
      boneEntered = true;
    }
    db += 2 * transmissionAlphaDbPerCm(t, fMHz) * (stepMm / 10);
  }
  // A1: la suma de las cuerdas dentro del gas acinar se cobra como gas una sola vez, en lugar del tejido que ocupaba.
  return db + segmentDb(Tissue.Lung, acinarMm, fMHz) - segmentDb(Tissue.AirlessLung, acinarMm, fMHz);
}

/**
 * Pasos de la bisección con que la pasada A (A0) coloca el espejo diafragmático en el cruce exacto con
 * el pulmón (decisión 57): del paso grueso (profundidad/160, 1,125 mm a 18 cm) a 0,018 mm; el punto
 * medio queda a ≤ 0,009 mm de la pleura.
 */
export const MIRROR_BISECTION_STEPS = 6;

/**
 * Gemelo de A0 (`FRAG_TRANS_HITS`): profundidad del espejo sobre la línea recta. `rLung` es el centro del
 * primer segmento grueso cuyo punto medio es pulmón y `step` el paso grueso; la bisección busca el cruce
 * entre la muestra gruesa anterior (que no lo es) y esa, y devuelve el punto medio del último intervalo.
 */
export function mirrorCrossing(isLung: (r: number) => boolean, rLung: number, step: number, steps = MIRROR_BISECTION_STEPS): number {
  let lo = Math.max(rLung - step, 0);
  let hi = rLung;
  for (let i = 0; i < steps; i++) {
    const mid = 0.5 * (lo + hi);
    if (isLung(mid)) hi = mid;
    else lo = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * Lo que A0 consulta en un punto del camino (gemelo de `classify` en el punto MATERIAL; la deformación
 * respiratoria va aparte, en el llamador).
 */
export interface HitsLineQuery {
  /** Tejido de `classify`, la normal de la interfaz y si es pulmón que toca la pared en el receso (`inLungRecess`). */
  at: (p: Vec3) => { tissue: Tissue; normal: Vec3; curtain: boolean };
  /** Tejido de `classify` sin la cortina (`classify(m, caliber, false)`): lo que hay detrás de la lámina (A1). */
  behind: (p: Vec3) => Tissue;
  /** Profundidad bajo la cara interna de la pared (`insideWallMm`). */
  insideWall: (p: Vec3) => number;
  /** Distancia al borde del pulmón que toca la pared en la huella del receso (`lungCurtainEdgeMm`), null fuera. */
  curtainEdge: (p: Vec3) => number | null;
  /**
   * El borde del pulmón que asoma a la rodaja desde el cruce de la pared, a `dz` mm, está lleno de líquido o sin aire
   * (`AnatomyScene.lungEdgeFilled`). Sin ella, nunca.
   */
  edgeFilled?: (p: Vec3, dz: number) => boolean;
  /** Espesor del aire de un neumotórax en ese punto de la pared (`AnatomyScene.pleuralAirMm`). Sin ella, 0. */
  pleuralAir?: (p: Vec3) => number;
}

/**
 * Un tramo de líquido o de pulmón sin aire empieza pegado a la pared si su primera muestra está a menos de estos segmentos de su cara
 * interna. Más de uno: `insideWall` no es una distancia exacta y crece hasta 1,25 mm por mm de línea.
 */
export const FILL_CONTIGUOUS_SEGMENTS = 1.5;

/** Salidas de A0 de una línea: h0, h1 y h2 (la pleura parietal, decisión 61). */
export interface HitsLine {
  mirrorSeg: number;
  gasSeg: number;
  boneSeg: number;
  gasKind: number;
  /** Profundidad del espejo en el cruce exacto (mm; 0 sin espejo, como h1.w) y dirección reflejada. */
  mirrorR: number;
  dir: Vec3;
  /**
   * lus-sim (decisión 20), h3: entrada y salida exactas (mm) del primer tramo de hueso antes del espejo, con la bisección
   * del espejo; null sin él. Un tramo que sigue hasta el espejo o el final de la línea acaba en el borde de su última
   * muestra de hueso.
   */
  bone: { entry: number; exit: number } | null;
  /**
   * Pleura parietal: cruce exacto D (mm), distancia al borde dz, tipo 3 y el
   * último segmento del pulmón de la cortina (−1 si el rayo central no da en él; con el pulmón del tórax pegado
   * a la lámina: aire con aire, sin pleura entre los dos); null sin ella. En h2.w van juntos: tipo + 4·(último + 1). Donde el
   * líquido o el pulmón sin aire (`organs/lungFill.ts`) apartan el aire de la pared, D es su superficie: tipo 2, el pulmón aireado
   * bajo el líquido (lisa, es la pleura visceral); 1, la frontera del pulmón sin aire (en jirones); en las dos, dz = 1e3 (el
   * borde de la cortina no llega ahí). `airMm`: el aire de un neumotórax entre las dos pleuras (0, el pulmón la toca); detrás de él no
   * se ve nada, así que la línea es de tipo 3 haya lo que haya en el pulmón.
   */
  pleura: { D: number; dz: number; kind: number; curtainLast: number; airMm: number } | null;
}

/**
 * La pleura parietal de A0 (decisión 61) sobre una línea recta: el primer cruce de la cara interna de la
 * pared (`insideWall` pasa de < 0 a ≥ 0 entre dos muestras gruesas), llevado al punto exacto con la bisección
 * del espejo, y su distancia al borde de la cortina si cae en la huella del receso a menos de
 * `CURTAIN_RECORD_MM` del borde; null si no. No necesita la clasificación: el cruce va siempre antes que
 * cualquier espejo (la cúpula está bajo la pared). La usa `transmissionHitsLine` y el banco.
 */
export function pleuraCrossingLine(
  insideWall: (p: Vec3) => number,
  curtainEdge: (p: Vec3) => number | null,
  origin: Vec3,
  dir: Vec3,
  depthMm: number,
  coarseN: number,
): { D: number; dz: number } | null {
  const step = depthMm / coarseN;
  const at = (r: number): Vec3 => [origin[0] + dir[0] * r, origin[1] + dir[1] * r, origin[2] + dir[2] * r];
  let prev = -1;
  for (let s = 0; s < coarseN; s++) {
    const r = (s + 0.5) * step;
    const inside = insideWall(at(r));
    if (inside >= 0 && prev < 0) {
      let lo = Math.max(r - step, 0);
      let hi = r;
      for (let it = 0; it < MIRROR_BISECTION_STEPS; it++) {
        const mid = 0.5 * (lo + hi);
        if (insideWall(at(mid)) >= 0) hi = mid;
        else lo = mid;
      }
      const D = 0.5 * (lo + hi);
      const dz = curtainEdge(at(D));
      return dz !== null && dz > -CURTAIN_RECORD_MM ? { D, dz } : null;
    }
    prev = inside;
  }
  return null;
}

/**
 * Gemelo de A0 (`FRAG_TRANS_HITS`) sobre una línea: la marcha de paso `depth/coarseN` con el espejo del
 * primer pulmón del tórax (bisección `mirrorCrossing` y reflexión en su normal), el primer gas y el primer
 * hueso, y la pleura parietal (decisión 61): el primer cruce de la cara interna de la pared en el camino
 * recto, llevado al punto exacto con la misma bisección, registrado si cae en la huella del receso a menos de
 * `CURTAIN_RECORD_MM` del borde, y el último segmento de pulmón de la cortina: hasta él, A1 clasifica lo de
 * detrás de la lámina (`curtainSegment`). El pulmón de la cortina no es espejo ni impacto de gas, y el del
 * tórax que sigue pegado a la lámina tampoco (aire con aire: no hay pleura del diafragma entre los dos; si
 * no, el rayo se reflejaba dentro del pulmón a 3 mm de la pared).
 */
export function transmissionHitsLine(q: HitsLineQuery, origin: Vec3, dir0: Vec3, depthMm: number, coarseN: number): HitsLine {
  const step = depthMm / coarseN;
  const at = (p0: Vec3, d: Vec3, r: number): Vec3 => [p0[0] + d[0] * r, p0[1] + d[1] * r, p0[2] + d[2] * r];
  let dir: Vec3 = dir0;
  let hitPoint: Vec3 = origin;
  let hitR = 0;
  let mirrorSeg = -1;
  let gasSeg = -1;
  let boneSeg = -1;
  let gasKind = 0;
  // la pleura parietal: su cruce va antes que cualquier espejo (misma marcha que la de A0)
  const crossing = pleuraCrossingLine(q.insideWall, q.curtainEdge, origin, dir0, depthMm, coarseN);
  const airMm = crossing ? (q.pleuralAir?.(at(origin, dir0, crossing.D)) ?? 0) : 0;
  let pleura: HitsLine['pleura'] = crossing ? { ...crossing, kind: CURTAIN_GAS_KIND, curtainLast: -1, airMm } : null;
  let curtainLast = -1;
  let curtainRun = false;
  let entered = false;
  // lo que llenaba la muestra anterior (1 pulmón sin aire, 2 líquido, 0 nada) y si ese tramo empezó pegado a la pared
  let prevFill = 0;
  let fillAtWall = false;
  let anyFill = false;
  let boneIn = -1;
  let boneOut = -1;
  let boneLast = -1;
  const isBoneAt = (x: number): boolean => TISSUES[q.at(at(origin, dir0, x)).tissue].bone;
  for (let s = 0; s < coarseN; s++) {
    const r = (s + 0.5) * step;
    const p = mirrorSeg >= 0 ? at(hitPoint, dir, r - hitR) : at(origin, dir0, r);
    const c = q.at(p);
    if (c.tissue === Tissue.Air && !entered) continue;
    entered = true;
    const props = TISSUES[c.tissue];
    // lus-sim (decisión 20): la entrada y la salida exactas del primer tramo de hueso antes del espejo
    if (mirrorSeg < 0 && boneOut < 0) {
      if (props.bone && boneIn < 0) boneIn = boneEdge(isBoneAt, Math.max(r - step, 0), r, true);
      else if (!props.bone && boneIn >= 0) boneOut = boneEdge(isBoneAt, r - step, r, false);
      if (props.bone) boneLast = r;
    }
    // solo con la pleura registrada y pegado a ella (su primer segmento a ≤ CURTAIN_CONTIGUOUS_SEGMENTS de D): si el
    // cruce cae fuera de la huella, o el pulmón del receso está lejos de él (una línea que roza el borde), el pulmón
    // es el espejo de siempre
    curtainRun =
      c.tissue === Tissue.Lung &&
      mirrorSeg < 0 &&
      (curtainRun || (pleura !== null && s * step <= pleura.D + CURTAIN_CONTIGUOUS_SEGMENTS * step && c.curtain));
    const fill = c.tissue === Tissue.AirlessLung ? 1 : c.tissue === Tissue.PleuralFluid ? 2 : 0;
    if (fill > 0 && prevFill === 0 && mirrorSeg < 0) {
      fillAtWall = q.insideWall(p) <= FILL_CONTIGUOUS_SEGMENTS * step;
      anyFill ||= fillAtWall;
    }
    if (props.gas) {
      if (curtainRun) {
        curtainLast = s;
        prevFill = 0;
        continue;
      }
      // la superficie del aire tras líquido o pulmón sin aire: la «pleura» de la línea, no un espejo. El líquido que no toca la
      // pared (el subpulmonar, visto desde el abdomen) sigue siendo el espejo de la base
      if (c.tissue === Tissue.Lung && mirrorSeg < 0 && (prevFill === 1 || (prevFill === 2 && fillAtWall))) {
        if (curtainLast < 0 && airMm <= 0) {
          const D = mirrorCrossing((x) => q.at(at(origin, dir0, x)).tissue === Tissue.Lung, r, step);
          pleura = { D, dz: SURFACE_EDGE_MM, kind: prevFill, curtainLast: -1, airMm: 0 };
        }
        curtainRun = true;
        curtainLast = s;
        prevFill = 0;
        continue;
      }
      if (c.tissue === Tissue.Lung && mirrorSeg < 0) {
        let nn = c.normal;
        const mr = mirrorCrossing(
          (x) => {
            const cm = q.at(at(origin, dir, x));
            if (cm.tissue === Tissue.Lung) nn = cm.normal;
            return cm.tissue === Tissue.Lung;
          },
          r,
          step,
        );
        mirrorSeg = s;
        hitR = mr;
        hitPoint = at(origin, dir, hitR);
        if (nn[0] * dir[0] + nn[1] * dir[1] + nn[2] * dir[2] > 0) nn = [-nn[0], -nn[1], -nn[2]];
        const dd = dir[0] * nn[0] + dir[1] * nn[1] + dir[2] * nn[2];
        dir = [dir[0] - 2 * dd * nn[0], dir[1] - 2 * dd * nn[1], dir[2] - 2 * dd * nn[2]];
        if (gasSeg < 0) {
          gasSeg = s;
          gasKind = 1;
        }
        continue;
      }
      if (gasSeg < 0) {
        gasSeg = s;
        gasKind = 2;
      }
      continue;
    }
    if (props.bone && boneSeg < 0) boneSeg = s;
    prevFill = mirrorSeg < 0 ? fill : 0;
  }
  // lo que llena la pleura sin aire detrás es tejido, y la rodaja que asoma a un borde del pulmón lleno tampoco ve aire
  if (pleura && airMm <= 0 && curtainLast < 0 && (anyFill || q.edgeFilled?.(at(origin, dir0, pleura.D), pleura.dz))) pleura = null;
  if (pleura) {
    pleura.curtainLast = curtainLast;
  }
  if (boneIn >= 0 && boneOut < 0) boneOut = boneLast + 0.5 * step;
  return { mirrorSeg, gasSeg, boneSeg, gasKind, mirrorR: hitR, dir, pleura, bone: boneIn >= 0 ? { entry: boneIn, exit: boneOut } : null };
}

/**
 * El tejido que A1 le pone al segmento s de una línea en el camino recto (antes de cualquier espejo): hasta el último segmento
 * del pulmón de la cortina, el de detrás de su lámina; después, el de la clasificación. La lámina tapa al tejido una sola vez, con
 * el peso 1 − f_aire de la pasada B (el borde del haz en el cruce de la pleura); con su gas también en la transmisión, la línea
 * que la rozaba perdía de golpe la penumbra de la apertura (se quedaba con su rayo único) y aparecía una cuña negra.
 */
export function curtainSegment(q: Pick<HitsLineQuery, 'at' | 'behind'>, p: Vec3, s: number, curtainLast: number): Tissue {
  return s > curtainLast ? q.at(p).tissue : q.behind(p);
}

/**
 * Borde exacto de un tramo de hueso entre dos muestras (lus-sim, decisión 20): la bisección del espejo
 * (`MIRROR_BISECTION_STEPS`) entre `lo` y `hi`; `entering`, hueso en `hi` (la entrada), si no en `lo` (la salida).
 * Devuelve el punto medio del último intervalo, como A0.
 */
export function boneEdge(isBone: (r: number) => boolean, lo: number, hi: number, entering: boolean): number {
  for (let it = 0; it < MIRROR_BISECTION_STEPS; it++) {
    const mid = 0.5 * (lo + hi);
    if (isBone(mid) === entering) hi = mid;
    else lo = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * El primer tramo de hueso de una línea recta hasta `untilMm` con la marcha y la bisección de A0 (h3, lus-sim,
 * decisión 20): la entrada y la salida exactas; null sin hueso. El banco lo compara con la GPU.
 */
export function boneRunAlongLine(
  isBone: (r: number) => boolean,
  depthMm: number,
  coarseN: number,
  untilMm = depthMm,
): { entry: number; exit: number } | null {
  const step = depthMm / coarseN;
  let entry = -1;
  let last = -1;
  for (let s = 0; s < coarseN; s++) {
    const r = (s + 0.5) * step;
    if (r > untilMm) break;
    const b = isBone(r);
    if (b && entry < 0) entry = boneEdge(isBone, Math.max(r - step, 0), r, true);
    else if (!b && entry >= 0) return { entry, exit: boneEdge(isBone, r - step, r, false) };
    if (b) last = r;
  }
  return entry >= 0 ? { entry, exit: last + 0.5 * step } : null;
}

/** Pérdida ida y vuelta (dB) de un segmento con las reglas de A1 (gas 60 dB/cm; el resto 2·α(f)·paso). */
export function segmentDb(t: Tissue, stepMm: number, fMHz: number): number {
  return TISSUES[t].gas ? GAS_DB_PER_CM * (stepMm / 10) : 2 * transmissionAlphaDbPerCm(t, fMHz) * (stepMm / 10);
}

/** Transmisión de amplitud ida y vuelta (0–1) correspondiente a `rayAttenuationDb`. */
export function rayTransmission(tissues: Iterable<Tissue>, stepMm: number, fMHz: number): number {
  return Math.pow(10, -rayAttenuationDb(tissues, stepMm, fMHz) / 20);
}

// ——— Gemelos de A2 sobre la rejilla de segmentos (decisión 54) y su versión dirigida (decisión 58) ———

/**
 * Salidas de A0 y A1 en TS, la rejilla sobre la que suman A2 y su gemelo dirigido. Índice de segmento
 * `línea·rows + fila`; las filas son las de la pasada A (profundidad/COARSE_DEPTH): la fila s cubre
 * [s, s + 1)·step y su centro está en (s + ½)·step. Tras el espejo de una línea, sus segmentos siguen el
 * camino reflejado (A1), no la línea radial.
 */
export interface SegmentGrid {
  lines: number;
  rows: number;
  stepMm: number;
  /** A1 .x: dB ida y vuelta del segmento (MIRROR_DB en el del espejo). */
  db: Float64Array;
  /** A1 .y: aire (el gel previo a la piel no cuenta). */
  air: Uint8Array;
  /** A1 .z: hueso. */
  bone: Uint8Array;
  /**
   * A1 .w (decisión 58): gas del segmento, 0 ninguno, 1 pulmón del tórax, 2 intestinal o aire tras la piel,
   * 3 pulmón de la cortina (decisión 61, `CURTAIN_GAS_KIND`), que no es un impacto de gas.
   */
  gas: Uint8Array;
  /** A0 h0.x: segmento del espejo (primer pulmón) de cada línea, −1 sin espejo. */
  mirrorSeg: Int32Array;
  /** A0 h1.w: profundidad del espejo en el cruce exacto (mm, `mirrorCrossing`). */
  mirrorR: Float64Array;
  /** lus-sim (decisión 20), A0 h2.x: la pleura parietal registrada de cada línea (mm; −1 sin ella), si se leyó. */
  pleuraD?: Float64Array;
  /**
   * lus-sim (decisión 20), A0 h3: entrada y salida exactas (mm, bisección) del primer tramo de hueso de cada línea antes
   * del espejo; −1 sin él. La fase de la toma en el cono de A (`boneChordMm`).
   */
  boneEntryMm?: Float64Array;
  boneExitMm?: Float64Array;
  /** Decisión 68: el contacto de cada elemento con la piel (0–1, `uCoupling`), si se leyó; sin él, toda la cara toca. */
  contact?: ArrayLike<number>;
}

/** Impactos de A0 de una línea, derivados de las marcas de A1 con la misma regla (gel previo omitido). */
export function lineHits(g: SegmentGrid, line: number): { mirrorSeg: number; gasSeg: number; boneSeg: number; gasKind: number } {
  let entered = false;
  let gasSeg = -1;
  let boneSeg = -1;
  let gasKind = 0;
  for (let s = 0; s < g.rows; s++) {
    const i = line * g.rows + s;
    if (g.air[i] && !entered) continue;
    entered = true;
    // el pulmón de la cortina no es un impacto de gas (A0 lo lleva aparte, decisión 61)
    if (g.gas[i] && g.gas[i] !== CURTAIN_GAS_KIND && gasSeg < 0) {
      gasSeg = s;
      gasKind = g.gas[i];
    }
    if (g.bone[i] && boneSeg < 0) boneSeg = s;
  }
  return { mirrorSeg: g.mirrorSeg[line], gasSeg, boneSeg, gasKind };
}

/** Prefijo de A2 en la fila k: dB ida y vuelta y primeros impactos (mm; −1 sin ellos). */
export interface PrefixSample {
  db: number;
  gasHit: number;
  boneHit: number;
  mirrorHit: number;
  gasKind: number;
  /**
   * lus-sim (decisión 20): hueso de la línea hasta la profundidad de la fila k (mm), con la entrada y la salida exactas
   * de su costilla (A0 h3, `boneChordMm`): la fase de su toma en el cono de A. 0 si la rejilla no las lleva.
   */
  boneMm: number;
}

/**
 * Gemelo de A2 (`FRAG_TRANS_PREFIX`) de la mirada 0: suma de los segmentos de la línea hasta la fila k
 * inclusive, con las reglas de `rayAttenuationDb` (gel previo sin pérdidas, hueso 6 dB al entrar una vez);
 * el espejo se publica desde la fila cuyo final más el alcance del eco pleural pasa su cruce exacto.
 */
export function prefixDb(g: SegmentGrid, line: number, k: number): PrefixSample {
  let db = 0;
  let entered = false;
  let boneEntered = false;
  for (let s = 0; s <= k; s++) {
    const i = line * g.rows + s;
    if (g.air[i] && !entered) continue;
    entered = true;
    if (g.bone[i] && !boneEntered) {
      db += BONE_ENTRY_DB;
      boneEntered = true;
    }
    db += g.db[i];
  }
  const h = lineHits(g, line);
  const mr = g.mirrorR[line];
  const mirrorHit = h.mirrorSeg >= 0 && mr < (k + 1) * g.stepMm + IFACE_REACH_MM ? mr : -1;
  const gasHit = h.gasSeg >= 0 && h.gasSeg <= k ? (h.gasSeg === h.mirrorSeg ? mr : (h.gasSeg + 0.5) * g.stepMm) : -1;
  const boneHit = h.boneSeg >= 0 && h.boneSeg <= k ? (h.boneSeg + 0.5) * g.stepMm : -1;
  return { db, gasHit, boneHit, mirrorHit, gasKind: gasHit >= 0 ? h.gasKind : 0, boneMm: boneChordMm(g, line, (k + 0.5) * g.stepMm) };
}

/**
 * Hueso de la costilla de la línea (su primer tramo de hueso antes del espejo, entre la entrada y la salida exactas de
 * A0 h3) hasta la profundidad r (mm): max(0, min(salida, r) − entrada). 0 sin costilla o si la rejilla no las lleva.
 * Gemelo de `boneChordMm` en `APERTURE_GLSL` (lus-sim, decisión 20).
 */
export function boneChordMm(g: SegmentGrid, line: number, r: number): number {
  if (!g.boneEntryMm || !g.boneExitMm) return 0;
  const a = g.boneEntryMm[line];
  if (a < 0) return 0;
  return Math.max(0, Math.min(g.boneExitMm[line], r) - a);
}

/** Prefijo dirigido de A2 (decisión 58): lo mismo a lo largo del camino dirigido, en distancias del camino. */
export interface SteeredPrefix {
  /** dB ida y vuelta a lo largo del camino dirigido que llega a (línea, fila k). */
  db: number;
  /** Distancias a lo largo del camino (mm) del primer gas, del primer hueso y del espejo; −1 sin ellos. */
  sGas: number;
  sBone: number;
  sMirror: number;
  gasKind: number;
  /** Línea cuyo espejo cruza el camino (la que da la dirección reflejada); −1 sin espejo. */
  mirrorLine: number;
  /** Elemento del que sale el camino (rad): su cobertura (`lookCoverage`) decide si la mirada se forma. */
  element: number;
  /** lus-sim (decisión 20): hueso a lo largo del camino hasta la fila k (mm, con ds/dρ): la fase de su toma en A. */
  boneMm: number;
}

/** Filas que A2 mira más allá de la k para publicar un espejo al alcance del eco pleural. */
export function mirrorLookaheadRows(stepMm: number): number {
  return Math.ceil(IFACE_REACH_MM / stepMm + 0.5);
}

/**
 * Gemelo de A2 dirigido (decisión 58) sobre la rejilla de segmentos de la mirada 0, sin clasificación
 * nueva: el camino de la mirada θ que llega a (línea j, fila k) cruza la fila s cerca de la línea
 * j + (β(ρ_k) − β(ρ_s))/dφ, y de ella toma el segmento (la línea más cercana). Cada segmento radial se
 * multiplica por ds/dρ = ρ/√(ρ² − a²) (≤ 1,007: el camino cruza la corona en oblicuo). Mismas reglas que
 * A2: gel previo sin pérdidas, hueso 6 dB al entrar una vez, MIRROR_DB en el espejo. Primer gas y primer
 * hueso, de las marcas de A1 a lo largo del camino.
 *
 * Espejo: al llegar a una fila igual o posterior al segmento del espejo de la línea atravesada, el camino
 * se congela en esa línea y sigue su camino reflejado (sus segmentos de A1, sin ds/dρ): el espejo no se
 * dirige tras la reflexión (aproximación declarada). Su distancia es la del cruce exacto de esa línea,
 * s(R + r_espejo), y se publica, como en A2, desde la fila cuyo final más el alcance del eco pleural lo
 * pasa (mirando `mirrorLookaheadRows` filas más allá de k).
 *
 * Las líneas fuera del arreglo se recortan (como `texelFetch` con clamp): solo pasa en caminos cuya
 * cobertura es parcial o nula. Con θ = 0 da exactamente `prefixDb`.
 *
 * `roundBias` (líneas; 0 en el gemelo) desplaza el argumento del redondeo de la línea del camino: la
 * paridad con la GPU (`steeredParity.ts`) lo usa para reconocer las muestras en empate de redondeo.
 */
export function steeredPrefixDb(
  g: SegmentGrid,
  geom: { curvatureRadius: number; halfSector: number },
  theta: number,
  line: number,
  k: number,
  roundBias = 0,
): SteeredPrefix {
  const R = geom.curvatureRadius;
  const step = g.stepMm;
  const dPhi = (2 * geom.halfSector) / g.lines;
  const alpha = -geom.halfSector + (line + 0.5) * dPhi;
  const rhoK = R + (k + 0.5) * step;
  const betaK = steerBeta(rhoK, theta, R);
  const along = (r: number): number => (theta === 0 ? r : alongLineMm(R + r, theta, R));
  const a = R * Math.sin(theta);
  const ahead = mirrorLookaheadRows(step);
  let db = 0;
  let entered = false;
  let boneEntered = false;
  let sGas = -1;
  let sBone = -1;
  let sMirror = -1;
  let gasKind = 0;
  let frozen = -1;
  let boneMm = 0;
  let boneLine = -1;
  let boneScale = 1;
  for (let s = 0; s <= k + ahead; s++) {
    let l: number;
    let seg = s;
    let scale = 1;
    let crossing = false;
    if (frozen >= 0) l = frozen;
    else {
      const rho = R + (s + 0.5) * step;
      l =
        theta === 0
          ? line
          : Math.min(g.lines - 1, Math.max(0, Math.floor(line + (betaK - steerBeta(rho, theta, R)) / dPhi + 0.5 + roundBias)));
      const m = g.mirrorSeg[l];
      if (m >= 0 && s >= m) {
        // más allá de k, solo si el cruce queda al alcance del eco pleural desde el final de la fila k
        if (s > k && !(g.mirrorR[l] < (k + 1) * step + IFACE_REACH_MM)) break;
        frozen = l;
        seg = m;
        crossing = true;
        sMirror = along(g.mirrorR[l]);
      } else if (theta !== 0) scale = rho / Math.sqrt(rho * rho - a * a);
    }
    if (s > k) {
      if (frozen >= 0) break;
      continue;
    }
    const i = l * g.rows + seg;
    if (g.air[i] && !entered) continue;
    entered = true;
    if (g.bone[i] && !boneEntered) {
      db += BONE_ENTRY_DB;
      boneEntered = true;
    }
    if (g.bone[i] && sBone < 0) {
      sBone = along((s + 0.5) * step);
      // lus-sim (decisión 20): la costilla del camino es la de la línea que cruza en su primer hueso
      if (frozen < 0) {
        boneLine = l;
        boneScale = scale;
      }
    }
    if (g.gas[i] && g.gas[i] !== CURTAIN_GAS_KIND && sGas < 0) {
      sGas = crossing ? sMirror : along((s + 0.5) * step);
      gasKind = g.gas[i];
    }
    db += g.db[i] * scale;
  }
  if (boneLine >= 0) boneMm = boneChordMm(g, boneLine, (k + 0.5) * step) * boneScale;
  return {
    db,
    sGas,
    sBone,
    sMirror,
    gasKind: sGas >= 0 ? gasKind : 0,
    mirrorLine: sMirror >= 0 ? frozen : -1,
    element: steeredElement(alpha, rhoK, theta, R),
    boneMm,
  };
}

/**
 * `boneChordMm` en GLSL (lus-sim, decisión 20): lee A0 h3 (entrada y salida exactas de la costilla de la línea) en
 * `uHits3`. La usan la pasada A (el hueso de cada toma del cono) y el prefijo dirigido de A2.
 */
export const BONE_CHORD_GLSL = /* glsl */ `
float boneChordMm(int l, float r) {
  vec4 h3 = texelFetch(uHits3, ivec2(l, 0), 0);
  return h3.x < 0.0 ? 0.0 : max(0.0, min(h3.y, r) - h3.x);
}
`;

/**
 * `steeredPrefixDb` en GLSL para A2 (etapa 2 de la decisión 58). Necesita uSeg (A1 con el gas en .w),
 * uHits0 (espejo en .x), uHits1 (su r exacta en .w), uCoarseN, uDepth, uCurvR, uHalfSector, uLinesF,
 * uSteer (θ, R·sin θ, R·cos θ, k2) y `STEERING_GLSL`. Devuelve (dB, sGas, sBone, sMirror) y, aparte,
 * (tipo de gas, línea del espejo, hueso a lo largo del camino en mm: lus-sim, decisión 20).
 */
export const STEERED_PREFIX_GLSL = /* glsl */ `
vec4 steeredPrefix(int line, int k, out vec3 extra) {
  float step = uDepth / uCoarseN;
  float dPhi = 2.0 * uHalfSector / uLinesF;
  float a = uSteer.y;
  float rc = uSteer.z;
  float betaK = asin(a / (uCurvR + (float(k) + 0.5) * step));
  int nLines = int(uLinesF);
  int ahead = int(ceil(${IFACE_REACH_MM.toFixed(4)} / step + 0.5));
  float db = 0.0;
  bool entered = false;
  bool boneEntered = false;
  float sGas = -1.0, sBone = -1.0, sMirror = -1.0, gasKind = 0.0, boneScale = 1.0;
  int frozen = -1, boneLine = -1;
  for (int s = 0; s < 512; s++) {
    if (s > k + ahead) break;
    int l;
    int seg = s;
    float scale = 1.0;
    bool crossing = false;
    if (frozen >= 0) l = frozen;
    else {
      float rho = uCurvR + (float(s) + 0.5) * step;
      l = clamp(int(floor(float(line) + (betaK - asin(a / rho)) / dPhi + 0.5)), 0, nLines - 1);
      float m = texelFetch(uHits0, ivec2(l, 0), 0).x;
      if (m >= 0.0 && float(s) >= m) {
        float mr = texelFetch(uHits1, ivec2(l, 0), 0).w;
        if (s > k && !(mr < float(k + 1) * step + ${IFACE_REACH_MM.toFixed(4)})) break;
        frozen = l;
        seg = int(m);
        crossing = true;
        sMirror = alongLineMm(uCurvR + mr, a, rc);
      } else scale = rho / sqrt(rho * rho - a * a);
    }
    if (s > k) {
      if (frozen >= 0) break;
      continue;
    }
    vec4 g = texelFetch(uSeg, ivec2(l, seg), 0);
    if (g.y > 0.5 && !entered) continue;
    entered = true;
    if (g.z > 0.5 && !boneEntered) { db += ${glslFloat(BONE_ENTRY_DB)}; boneEntered = true; }
    float sRow = alongLineMm(uCurvR + (float(s) + 0.5) * step, a, rc);
    if (g.z > 0.5 && sBone < 0.0) {
      sBone = sRow;
      // lus-sim (decisión 20): la costilla del camino es la de la línea que cruza en su primer hueso
      if (frozen < 0) { boneLine = l; boneScale = scale; }
    }
    // el pulmón de la cortina (marca ${CURTAIN_GAS_KIND}, decisión 61) no es un impacto de gas
    if (g.w > 0.5 && g.w < ${glslFloat(CURTAIN_GAS_KIND - 0.5)} && sGas < 0.0) { sGas = crossing ? sMirror : sRow; gasKind = g.w; }
    db += g.x * scale;
  }
  float boneMm = boneLine >= 0 ? boneChordMm(boneLine, (float(k) + 0.5) * step) * boneScale : 0.0;
  extra = vec3(sGas >= 0.0 ? gasKind : 0.0, sMirror >= 0.0 ? float(frozen) : -1.0, boneMm);
  return vec4(db, sGas, sBone, sMirror);
}
`;
