import {
  SUBPLEURAL_NODES,
  quadGas,
  sparedQuad,
  subpleuralFractionAt,
  subpleuralQuad,
  type SubpleuralQuad,
} from '../../physiology/lungAeration';
import { CELL_INDEX_OFFSET, FINE_SALT, SEPTAL_SALT, SUBPLEURAL_TRAPS } from './subpleural';

/**
 * Gemelo TS de `SUBPLEURAL_GLSL` (lus-sim, decisión 51; `subpleural.ts`): la rampa de apertura, el hash entero de las celdas y
 * las trampas septales e intralobulillares. Vive aparte para no viajar en la entrada del bundle (la imagen usa la GLSL).
 */
const TP = SUBPLEURAL_TRAPS.params;

/** La fracción de gas de cada nodo, leída de la tabla (lo que ve la GPU, en float32). */
export function tableGas(table: Float32Array, channel: 0 | 1 = 0): number[] {
  return Array.from({ length: SUBPLEURAL_NODES }, (_, i) => table[i * 4 + channel]);
}

/** Gemelo de subpleuralQuad en GLSL. Leemos la tabla una vez por escena y la consultamos en el punto material de cada haz. */
export function trapMap(table: Float32Array) {
  const gas = tableGas(table);
  const around = tableGas(table, 1);
  const connective = Array.from({ length: SUBPLEURAL_NODES }, (_, i) => table[i * 4 + 2]);
  return (u: number, z: number, spared: number) => ({
    ...sparedQuad(subpleuralQuad(gas, u, z), subpleuralQuad(around, u, z), spared),
    connective: subpleuralFractionAt(connective, u, z) * (1 - Math.max(0, spared)),
  });
}

/** La rampa de apertura: 0 con φ ≥ `onset`, 1 con φ ≤ `full`, `smoothstep` entre los dos (la de GLSL). */
export function openingRamp(gas: number, onset: number, full: number): number {
  const t = Math.min(1, Math.max(0, (onset - gas) / (onset - full)));
  return t * t * (3 - 2 * t);
}

/** Fracción de las trampas septales abiertas con la fracción de gas φ. */
export function septalOpenFraction(gas: number): number {
  return openingRamp(gas, TP.septalOnsetGas.value, TP.septalFullGas.value);
}

/** Accesos intralobulillares abiertos que aún conservan paredes de aire (decisión 104). */
export function fineOpenFraction(gas: number): number {
  return (
    openingRamp(gas, TP.septalFullGas.value, TP.fineFullGas.value) * (1 - openingRamp(gas, TP.fineFullGas.value, TP.fineMergeGas.value))
  );
}

/** Campo medio de la inundación alveolar: la superficie inundada por la proporción que comunica con sus vecinas. */
export function alveolarAccessFraction(gas: number): number {
  return (
    TP.alveolarAccess.value *
    openingRamp(gas, TP.alveolarOnsetGas.value, TP.alveolarFullGas.value) *
    openingRamp(gas, TP.septalFullGas.value, TP.fineMergeGas.value)
  );
}

/** PCG de 32 bits (Jarzynski y Olano 2020), exacto en TS y en GLSL (`pcgHash`). */
export function pcgHash(v: number): number {
  const s = (Math.imul(v >>> 0, 747796405) + 2891336453) >>> 0;
  const w = Math.imul(((s >>> ((s >>> 28) + 4)) ^ s) >>> 0, 277803737) >>> 0;
  return ((w >>> 22) ^ w) >>> 0;
}

/** Los 24 bits altos de un hash en [0, 1): exacto en float32 (`u24` en GLSL). */
export const u24 = (h: number): number => (h >>> 8) / 16777216;

/**
 * Semilla entera de las trampas del paciente: la que la GPU recupera de `uSeed` = (semilla mod 1000)/7 (el moteado de la pasada
 * B), `uint(uSeed·7 + 0,5)`.
 */
export const seedBits = (seed: number): number => (((seed % 1000) + 1000) % 1000) >>> 0;

/** Una celda de la retícula: la trampa (su posición en el mapa (u, z), mm), su susceptibilidad y su tamaño. */
export interface TrapCell {
  u: number;
  z: number;
  /** Susceptibilidad: la trampa está abierta si ξ < la fracción abierta de su región. */
  xi: number;
  /** Área de acceso relativa (1 − `accessSpread`·η, con η uniforme). */
  size: number;
  /** El hash de la celda (identifica su reirradiación). */
  hash: number;
}

/** La celda (i, j) de la retícula septal o la fina con semilla `seedU` (`seedBits`). Gemelo de `trapCell` (GLSL). */
export function trapCell(i: number, j: number, seedU: number, fine = false): TrapCell {
  const a = fine ? TP.fineCellMm.value : TP.septalCellMm.value;
  const salt = fine ? FINE_SALT : SEPTAL_SALT;
  const h0 = pcgHash((seedU ^ pcgHash((i + CELL_INDEX_OFFSET) ^ pcgHash((j + CELL_INDEX_OFFSET + salt) >>> 0))) >>> 0);
  const h1 = pcgHash(h0);
  const h2 = pcgHash(h1);
  const h3 = pcgHash(h2);
  // Las dos redes no comparten los bordes: la celda fina está centrada en el nodo.
  const center = fine ? 0 : 0.5;
  const jit = TP.siteJitter.value;
  return {
    u: (i + center + jit * (u24(h0) - 0.5)) * a,
    z: (j + center + jit * (u24(h1) - 0.5)) * a,
    xi: u24(h2),
    size: 1 - TP.accessSpread.value * u24(h3),
    hash: h3,
  };
}

/** ¿Está abierta la trampa de la celda con la aireación del cuadrilátero `q`? Su fracción de gas es la del punto de la trampa. */
export function trapOpen(c: TrapCell, q: SubpleuralQuad, fine = false): boolean {
  const gas = quadGas(q, c.u, c.z);
  return c.xi < (fine ? fineOpenFraction(gas) : septalOpenFraction(gas));
}
