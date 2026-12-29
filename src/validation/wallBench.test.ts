import { describe, expect, it } from 'vitest';
import { halfFrame, wallBench, wallComponents, wallResiduals } from '../app/wallBench';
import { analyzeClip } from '../measure/fidelity/metrics';
import { SYNTHETIC_CONVEX, syntheticGeometry, syntheticLus, to8bit } from './support/syntheticLus';

const o = SYNTHETIC_CONVEX;
const geometry = syntheticGeometry(o);
const frames = syntheticLus(o).map(to8bit);
const mmPerPx = 1 / o.scale;
const analysis = analyzeClip(frames, { geometry, mmPerPx });
const [frame] = analysis.perFrame;

describe('C3b-A · dispersión residual y contraste pleura−pared', () => {
  it('distingue una variación de σ de una variación del contraste con el mismo T1 final', () => {
    const sample = (delta: number, t1: number) =>
      wallComponents({
        ...frame,
        levels: { ...frame.levels, pleuraPeak: frame.levels.wall.grey + delta },
        T1: { ...frame.T1, sigmaOverProminence: t1 },
      });
    expect(sample(64, 0.125)).toMatchObject({ gapGrey: 64, sigmaGrey: 8, t1: 0.125 });
    expect(sample(128, 0.0625)).toMatchObject({ gapGrey: 128, sigmaGrey: 8, t1: 0.0625 });
    expect(sample(64, 0.0625)).toMatchObject({ gapGrey: 64, sigmaGrey: 4, t1: 0.0625 });
    expect(sample(64, 0).sigmaGrey).toBe(0);
    expect(sample(0, 0.125).sigmaGrey).toBeNull();
    expect(sample(64, Number.NaN).sigmaGrey).toBeNull();
  });

  it('distingue el límite de resolución de un ancho de la censura por recorte de T1', () => {
    const widths = wallComponents({ ...frame, censored: { 'T1.axial.dPl': 'resolution' } });
    expect(widths.axial.censored).toBe('resolution');
    expect(widths.sigmaGrey).toBeGreaterThan(0);
    expect(wallComponents({ ...frame, censored: { 'T1.sigmaOverProminence': 'unknown' } })).toMatchObject({
      censored: 'unknown',
      sigmaGrey: null,
      t1: null,
    });
    expect(wallComponents({ ...frame, structures: { ...frame.structures, intercostalColumns: 0 } }).sigmaGrey).toBeNull();
  });

  it('promedia el damero en bloques completos y descarta el borde impar sin alterar el original', () => {
    const data = [0, 255, 10, 10, 9, 255, 0, 10, 10, 9, 9, 9, 9, 9, 9];
    const original = data.slice();
    const half = halfFrame({ width: 5, height: 3, data });
    expect(half).toMatchObject({ width: 2, height: 1 });
    expect(Array.from(half.data)).toEqual([128, 10]);
    expect(data).toEqual(original);
  });

  it('mantiene el orden de réplicas diferentes y la posición del centro del bloque', () => {
    if (geometry.kind !== 'convex') throw new Error('se requiere sector convexo');
    const series = [...frames, ...syntheticLus({ ...o, dPlMm: 21 }).map(to8bit)];
    const native = analyzeClip(series, { geometry, mmPerPx });
    const reduced = analyzeClip(series.map(halfFrame), {
      geometry: {
        ...geometry,
        apexX: geometry.apexX / 2 - 0.25,
        apexY: geometry.apexY / 2 - 0.25,
        rhoMin: geometry.rhoMin / 2,
        rhoMax: geometry.rhoMax / 2,
      },
      mmPerPx: 2 * mmPerPx,
    }).perFrame;
    const r = wallBench(series, geometry, mmPerPx, native);
    expect(r.paired).toBe(2);
    expect(r.replicas[0].half.dPlMm).toBeLessThan(r.replicas[1].half.dPlMm!);
    for (const [i, pair] of r.replicas.entries()) {
      expect(pair.native).toEqual(wallComponents(native.perFrame[i]));
      expect(pair.half).toEqual(wallComponents(reduced[i]));
    }
  });
  it('mantiene la profundidad física del sintético y excluye del contraste pareado solo la réplica censurada', () => {
    const censored = { ...frame, censored: { 'T1.sigmaOverProminence': 'unknown' } } as const;
    const control = wallBench([...frames, ...frames], geometry, mmPerPx, { ...analysis, perFrame: [frame, censored] });
    expect(control.halfMmPerPx).toBe(2 * mmPerPx);
    expect(control.paired).toBe(1);
    const [valid, invalid] = control.replicas;
    expect(valid.half.dPlMm).toBeGreaterThan(0);
    expect(Math.abs(valid.half.dPlMm! - o.dPlMm)).toBeLessThan(2 * control.halfMmPerPx);
    expect(valid.delta?.sigmaGrey).toBeCloseTo(valid.half.sigmaGrey! - valid.native.sigmaGrey!, 10);
    expect(valid.delta?.gapGrey).toBeCloseTo(valid.half.gapGrey - valid.native.gapGrey, 10);
    expect(valid.delta?.t1).toBeCloseTo(valid.half.t1! - valid.native.t1!, 10);
    expect(invalid.delta).toBeNull();
    expect(invalid.filter).toBeNull();
    const { matchedRadius, nativeStepRad, halfStepRad } = control.window;
    expect(Math.abs(matchedRadius * nativeStepRad - 15 * halfStepRad)).toBeLessThanOrEqual(nativeStepRad / 2 + 1e-12);
    expect(valid.filter!.filterGrey + valid.filter!.remainderGrey!).toBeCloseTo(valid.delta!.sigmaGrey, 10);
    expect(valid.filter!.matchedT1).toBeCloseTo(valid.filter!.matchedSigmaGrey! / valid.native.gapGrey, 10);
    expect(() => wallBench(frames, geometry, mmPerPx, { ...analysis, perFrame: [] })).toThrow(/réplica/);
  });
});

describe('C3b-A · separación del efecto del filtro de tendencia de la pared', () => {
  it('recupera la respuesta analítica de la media lateral para una sinusoide, sin cruzar a otra fila', () => {
    const cols = 400;
    const data = Float64Array.from({ length: 2 * cols }, (_, j) => (j < cols ? 140 : 82 + 15 * Math.sin((2 * Math.PI * j) / 80)));
    const band = Array.from({ length: 320 }, (_, i) => ({ col: i + 40, from: 1, to: 1 }));
    expect(() => wallResiduals({ cols, rows: 2, data }, band, 14)).toThrow(/radio/);
    const r = wallResiduals({ cols, rows: 2, data }, band, 30);
    const expected = (radius: number) =>
      (15 / Math.SQRT2) * Math.abs(1 - Math.sin(((2 * radius + 1) * Math.PI) / 80) / ((2 * radius + 1) * Math.sin(Math.PI / 80)));
    expect(r.pixels).toBe(320);
    expect(r.sigmaGrey).toBeCloseTo(expected(15), 10);
    expect(r.matchedSigmaGrey).toBeCloseTo(expected(30), 10);
    expect(r.interior.pixels).toBe(260);
    expect(r.interior.sigmaGrey).toBeGreaterThan(0);
  });

  it('distingue un residuo nulo de la falta de interior, incluso con huecos en el haz', () => {
    const cols = 81;
    const data = new Float64Array(2 * cols).fill(50);
    data.fill(120, cols);
    data[40] = Number.NaN;
    const band = Array.from({ length: cols }, (_, col) => ({ col, from: 0, to: 0.75 }));
    const r = wallResiduals({ cols, rows: 2, data }, band, 30);
    expect(r).toEqual({ pixels: 80, sigmaGrey: 0, matchedSigmaGrey: 0, interior: { pixels: 0, sigmaGrey: null, matchedSigmaGrey: null } });
    expect(wallResiduals({ cols, rows: 2, data }, band.slice(0, 61), 30).interior.pixels).toBe(0);
    data[40] = 50;
    expect(wallResiduals({ cols, rows: 2, data }, band.slice(0, 61), 30).interior).toEqual({
      pixels: 1,
      sigmaGrey: null,
      matchedSigmaGrey: null,
    });
  });

  it('rechaza un control que ya no reconstruya el valor nativo con el radio del banco', () => {
    const wrong = { ...frame, T1: { ...frame.T1, sigmaOverProminence: frame.T1.sigmaOverProminence + 0.01 } };
    expect(() => wallBench(frames, geometry, mmPerPx, { ...analysis, perFrame: [wrong] })).toThrow(/nativa/);
  });

  it('conserva el soporte del cuadro medio en tres réplicas de la misma ventana', () => {
    const triplet = [...frames, ...frames, ...frames];
    const report = wallBench(triplet, geometry, mmPerPx, analyzeClip(triplet, { geometry, mmPerPx }));
    expect(report.paired).toBe(3);
    for (const pair of report.replicas) expect(pair.filter!.sigmaGrey).toBeCloseTo(pair.native.sigmaGrey!, 10);
  });
});
