import { describe, expect, it } from 'vitest';
import { halfFrame, wallBench, wallComponents } from '../app/wallBench';
import { analyzeClip } from '../measure/fidelity/metrics';
import { SYNTHETIC_CONVEX, syntheticGeometry, syntheticLus, to8bit } from './support/syntheticLus';

const o = SYNTHETIC_CONVEX;
const geometry = syntheticGeometry(o);
const frames = syntheticLus(o).map(to8bit);
const mmPerPx = 1 / o.scale;
const [frame] = analyzeClip(frames, { geometry, mmPerPx }).perFrame;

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
    const native = analyzeClip(series, { geometry, mmPerPx }).perFrame;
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
      expect(pair.native).toEqual(wallComponents(native[i]));
      expect(pair.half).toEqual(wallComponents(reduced[i]));
    }
  });
  it('mantiene la profundidad física del sintético y excluye del contraste pareado solo la réplica censurada', () => {
    const censored = { ...frame, censored: { 'T1.sigmaOverProminence': 'unknown' } } as const;
    const control = wallBench([...frames, ...frames], geometry, mmPerPx, [frame, censored]);
    expect(control.halfMmPerPx).toBe(2 * mmPerPx);
    expect(control.paired).toBe(1);
    const [valid, invalid] = control.replicas;
    expect(valid.half.dPlMm).toBeGreaterThan(0);
    expect(Math.abs(valid.half.dPlMm! - o.dPlMm)).toBeLessThan(2 * control.halfMmPerPx);
    expect(valid.delta?.sigmaGrey).toBeCloseTo(valid.half.sigmaGrey! - valid.native.sigmaGrey!, 10);
    expect(valid.delta?.gapGrey).toBeCloseTo(valid.half.gapGrey - valid.native.gapGrey, 10);
    expect(valid.delta?.t1).toBeCloseTo(valid.half.t1! - valid.native.t1!, 10);
    expect(invalid.delta).toBeNull();
    expect(() => wallBench(frames, geometry, mmPerPx, [])).toThrow(/réplica/);
  });
});
