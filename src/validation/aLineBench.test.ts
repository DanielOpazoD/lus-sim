import { describe, expect, it } from 'vitest';
import { aLineBench } from '../app/aLineBench';
import { analyzeClip, type FrameMetrics } from '../measure/fidelity/metrics';
import { SYNTHETIC_CONVEX, syntheticGeometry, syntheticLus, to8bit } from './support/syntheticLus';

const o = SYNTHETIC_CONVEX;
const [frame] = analyzeClip(syntheticLus(o).map(to8bit), { geometry: syntheticGeometry(o), mmPerPx: 1 / o.scale }).perFrame;

function sample(pleura: number, first: number, second: number, offset = 0): FrameMetrics {
  const aLines = [pleura, first, second].map((p, i) => {
    const background = 30 - 10 * i + offset;
    return { k: i + 1, u: i + 1, grey: p + background, background, ratio: p / pleura, visible: true };
  });
  return {
    ...frame,
    structures: { ...frame.structures, aLines },
    A2: { ...frame.A2, ratios: aLines.map((p) => p.ratio) },
    censored: {},
  };
}

describe('C3b-A · primera y segunda líneas A sobre su fondo local', () => {
  it('separa cada orden del denominador pleural y del nivel de fondo', () => {
    const rows = aLineBench([sample(80, 20, 10), sample(160, 20, 10, 5), sample(80, 40, 10), sample(80, 20, 5)]).replicas;
    expect(rows.map((r) => r.first?.ratio)).toEqual([0.25, 0.125, 0.5, 0.25]);
    expect(rows.map((r) => r.second?.ratio)).toEqual([0.125, 0.0625, 0.125, 0.0625]);
    expect(rows.map((r) => r.secondOverFirst)).toEqual([0.5, 0.5, 0.25, 0.25]);
    expect(rows[1].first).toMatchObject({ peakGrey: 45, backgroundGrey: 25, prominenceGrey: 20 });
  });

  it('no construye una pareja con órdenes válidos de réplicas distintas', () => {
    const firstOnly = sample(80, 20, 10);
    firstOnly.censored['A2.r3'] = 'unknown';
    const secondOnly = sample(80, 20, 10);
    secondOnly.structures.aLines[1].visible = false;
    const noWindow = sample(80, 20, 10);
    noWindow.structures.aLines.length = 1;
    const report = aLineBench([firstOnly, secondOnly, noWindow]);
    expect(report.usable).toEqual({ first: 1, second: 1, pairs: 0 });
    expect(report.medianSecondOverFirst).toBeNull();
    expect(report.replicas[0].second).toMatchObject({ censored: 'unknown', ratio: null });
    expect(report.replicas[1].first).toMatchObject({ visible: false, ratio: null });
    expect(report.replicas[2].second).toBeNull();
    expect(report.replicas.every((r) => r.secondOverFirst === null)).toBe(true);
  });

  it('resume las razones dentro del cuadro, incluso con soportes marginales distintos', () => {
    const samples = [sample(100, 20, 10), sample(100, 80, 20), sample(100, 90, 40)];
    samples[2].censored['A2.r3'] = 'unknown';
    const report = aLineBench(samples);
    expect(report.usable).toEqual({ first: 3, second: 2, pairs: 2 });
    expect(report.medianSecondOverFirst).toBeCloseTo((0.5 + 0.25) / 2, 10);
  });

  it('excluye un denominador nulo, una razón no finita o una falta de soporte intercostal', () => {
    const invalid = sample(80, 20, 10);
    invalid.A2.ratios[2] = Number.NaN;
    const unsupported = sample(80, 20, 10);
    unsupported.structures.intercostalColumns = 0;
    expect(aLineBench([invalid, unsupported, sample(80, 0, 10), sample(0, 20, 10)]).usable.pairs).toBe(0);
  });

  it('recupera la razón de prominencias en el perfil detectado del sintético convexo', () => {
    const [pl, first, second] = frame.structures.aLines;
    const [r] = aLineBench([frame]).replicas;
    expect(r.first?.ratio).toBeCloseTo((first.grey - first.background) / (pl.grey - pl.background), 10);
    expect(r.secondOverFirst).toBeCloseTo((second.grey - second.background) / (first.grey - first.background), 10);
  });
});

it('separa el espaciado observado del centro supuesto de búsqueda y de la prominencia', () => {
  const measured = sample(80, 20, 10),
    missing = sample(80, 20, 10),
    censored = sample(80, 20, 10);
  measured.structures.aLines[0].u = 1.02;
  measured.structures.aLines[1].u = 2.04;
  measured.structures.aLines[2].u = 3.162;
  missing.structures.aLines[2].u = Number.NaN;
  censored.censored['A2.r2'] = 'unknown';
  const [a, b, c] = aLineBench([measured, missing, censored]).replicas;
  expect(a.first?.position).toBeCloseTo(2);
  expect(a.second?.position).toBeCloseTo(3.1);
  expect(a.spacingError).toBeCloseTo(0.1);
  expect(b.second?.position).toBeNull();
  expect(b.spacingError).toBeNull();
  expect(c.first?.position).toBeNull();
  expect(c.spacingError).toBeNull();
});
