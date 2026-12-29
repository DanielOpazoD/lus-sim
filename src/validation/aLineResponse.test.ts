import { expect, it } from 'vitest';
import { envelopePeak, groupFits, responseAtPeak } from '../app/aLineResponse';

it('descarta el grupo si el fondo de una línea necesitaría extrapolar muestras', () => {
  expect(groupFits([{ D: 10 }, { D: 12.5 }], 2, 4, 1, 29.5)).toBe(true);
  expect(groupFits([{ D: 10 }, { D: 12.51 }], 2, 4, 1, 29.5)).toBe(false);
  expect(groupFits([{ D: 4.49 }], 1, 4, 1, 30)).toBe(false);
  expect(groupFits([], 1, 4, 1, 30)).toBe(false);
});

it('mide el cambio en la coordenada original aunque otro máximo domine la ventana', () => {
  const peak = envelopePeak((j) => (j === 1 ? 8 : 1), 2, 4, 6);
  expect(peak?.best).toBe(1);
  const altered = (j: number) => (j === 0 ? 16 : j === 1 ? 4 : 1);
  expect(envelopePeak(altered, 2, 4, 6)?.best).toBe(0);
  const other = envelopePeak(altered, 2, 4, 6);
  const r = responseAtPeak(peak, altered, other, 0.125);
  expect(r.shiftMm).toBe(-0.125);
  expect(responseAtPeak(other, altered, peak, 0.25).shiftMm).toBe(0.25);
  expect(responseAtPeak(other, altered, other, 0.25).shiftMm).toBe(0);
  expect(responseAtPeak(other, altered, null, 0.25).shiftMm).toBeNull();
  expect(() => responseAtPeak(other, altered, peak, 0)).toThrow(/paso axial/);
  expect(r.detected).toBe(true);
  expect(r.dropDb).toBeCloseTo(6.0206, 4);
  expect(responseAtPeak(peak, () => 16, null, 1).dropDb).toBeCloseTo(-6.0206, 4);
  expect(responseAtPeak(peak, () => 0, null, 1).dropDb).toBeNull();
  expect(responseAtPeak(null, altered, other, 1)).toEqual({ detected: true, dropDb: null, shiftMm: null });
});

it('rechaza el extremo, el fondo uniforme y los perfiles dañados', () => {
  expect(envelopePeak((j) => (j === -2 ? 10 : 1), 2, 4, 6)).toBeNull();
  expect(envelopePeak((j) => (j === 2 ? 10 : 1), 2, 4, 6)).toBeNull();
  expect(envelopePeak((j) => (j === 0 ? 1.3 : 1), 2, 4, 6)).toBeNull();
  expect(envelopePeak(() => 0, 2, 4, 6)).toBeNull();
  expect(() => envelopePeak(() => NaN, 2, 4, 6)).toThrow(/inválida/);
});
