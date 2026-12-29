import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import split from '../../docs/reference-bank/calibration-split.json';
import type { Manifest, ReferenceStats } from '../../tools/fidelity/reference';
import { confirmPreset } from '../../e2e/support/confirmPreset';
import { calibrationSupport } from '../../e2e/support/calibrationSupport';
import { calibrationReference } from '../../tools/fidelity/calibration';

const ROOT = resolve(__dirname, '../..');
const MANIFEST_PATH = join(ROOT, 'docs/reference-bank/MANIFEST.json');
const STATS_PATH = join(ROOT, 'docs/reference-bank/reference-stats.json');
const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as Manifest;
const stats = JSON.parse(readFileSync(STATS_PATH, 'utf8')) as ReferenceStats;
const byId = new Map(manifest.items.map((item) => [item.id, item]));
const statsById = new Map(stats.clips.map((clip) => [clip.id, clip]));
const groups = [split.exploration, split.checking];
const hash = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

/** La partición protege la comprobación por sujeto; no valida el modelo ni define rangos clínicos. */
describe('partición del banco normal convexo para C3b-A', () => {
  it('las métricas reservadas no influyen en la referencia usada para ajustar', () => {
    const before = calibrationReference(stats, split.exploration);
    const altered = structuredClone(stats);
    for (const clip of altered.clips.filter((clip) => split.checking.clips.includes(clip.id)))
      for (const metric of Object.values(clip.metrics)) metric.median = 1e9;
    expect(calibrationReference(altered, split.exploration)).toEqual(before);
    expect(before.strata[0].subjects).toEqual([...split.exploration.subjects].sort());
    expect(before.clips.map((clip) => clip.id).sort()).toEqual([...split.exploration.clips].sort());
  });

  it('rechaza una partición incompleta, duplicada o con sujetos ajenos', () => {
    expect(() => calibrationReference(stats, { ...split.exploration, clips: ['ausente'] })).toThrow(/ausentes/);
    expect(() =>
      calibrationReference(stats, { ...split.exploration, clips: [split.exploration.clips[0], split.exploration.clips[0]] }),
    ).toThrow(/duplicados/);
    expect(() => calibrationReference(stats, { ...split.exploration, subjects: ['ajeno'] })).toThrow(/sujetos/);
  });
  it('fija la versión de los datos antes de explorar ajustes', () => {
    expect(split.baseline_commit).toMatch(/^[0-9a-f]{40}$/);
    expect(Number.isFinite(Date.parse(split.created_utc))).toBe(true);
    expect(hash(MANIFEST_PATH)).toBe(split.manifest_sha256);
    expect(hash(STATS_PATH)).toBe(split.reference_stats_sha256);
  });

  it('mantiene cada sujeto y sus clips en un único grupo, sin duplicados', () => {
    expect(split.exploration.subjects.filter((id) => split.checking.subjects.includes(id))).toEqual([]);
    const allClips = groups.flatMap((group) => group.clips);
    expect(new Set(allClips).size).toBe(allClips.length);
    for (const group of groups) {
      expect(group.subjects.length).toBeGreaterThan(0);
      expect(new Set(group.subjects).size).toBe(group.subjects.length);
      const actualSubjects = [...new Set(group.clips.map((id) => byId.get(id)?.subject))].sort();
      expect(actualSubjects).toEqual([...group.subjects].sort());
    }
  });

  it('cubre todos los convexos normales aptos, sin incluir clips no elegibles', () => {
    const eligible = manifest.items.filter(
      (item) =>
        item.pattern === split.scope.pattern &&
        item.probe === split.scope.probe &&
        item.qa.usable === split.scope.qa_usable &&
        statsById.get(item.id)?.gate_failures.length === split.scope.gate_failures,
    );
    expect(groups.flatMap((group) => group.clips).sort()).toEqual(eligible.map((item) => item.id).sort());
    for (const group of groups) {
      const expected = eligible.filter((item) => group.subjects.includes(item.subject)).map((item) => item.id);
      expect([...group.clips].sort()).toEqual(expected.sort());
    }
  });
});

describe('C3b-A · soporte de las líneas A en la referencia de exploración', () => {
  it('explica la ausencia de r3 aunque aparezcan segundas líneas A en varios cuadros', () => {
    const ref = calibrationReference(stats, split.exploration);
    const stratum = ref.strata[0];
    const support = calibrationSupport(ref, stratum);
    expect(stratum.metrics['T1.sigmaOverProminence']).toMatchObject({ clips: 8, subjects: 4 });
    expect(support.excludedByLineQA).toBe(4);
    expect(support['A2.r2']).toEqual({ hasDistribution: true, clips: 3, subjects: 3, missing: 0, sparse: 0, censored: 1 });
    expect(support['A2.r3']).toEqual({ hasDistribution: false, clips: 0, subjects: 0, missing: 0, sparse: 4, censored: 0 });
    expect(support.finiteOverlapBeforeCensoring.map(({ min, max, belowHalfEvenAtMax }) => [min, max, belowHalfEvenAtMax])).toEqual([
      [0, 1, true],
      [0, 5, true],
      [0, 13, true],
      [5, 14, true],
    ]);
    stratum.metrics['A2.r2'].censoredClips = 0;
    expect(() => calibrationSupport(ref, stratum)).toThrow(/no concuerdan/);
  });

  it('la mitad exacta admite ambos órdenes aunque puedan medirse en cuadros disjuntos', () => {
    const synthetic = structuredClone(stats);
    const c = synthetic.clips.find((c) => c.id === 'LUS-04f')!;
    const group = { subjects: [c.subject], clips: [c.id] };
    const run = () => {
      const ref = calibrationReference(synthetic, group);
      return calibrationSupport(ref, ref.strata[0]);
    };
    const second = c.metrics['A2.r3'];
    c.metrics['A2.r2'].n = second.n = c.analyzed_frames / 2;
    const result = run();
    expect(result['A2.r3'].clips).toBe(1);
    expect(result.finiteOverlapBeforeCensoring[0]).toMatchObject({ min: 0, max: 26, belowHalfEvenAtMax: false });
    second.censored = 'unknown';
    expect(run()['A2.r3'].censored).toBe(1);
    second.n--;
    expect(run()['A2.r3']).toMatchObject({ sparse: 1, censored: 0 });
    second.n = 0;
    second.median = null;
    expect(run()['A2.r3']).toMatchObject({ missing: 1, sparse: 0, censored: 0 });
    second.n = c.analyzed_frames + 1;
    expect(run).toThrow(/recuentos imposibles/);
  });
});

describe('C3b-A · comprobación aislada del preajuste, con la exploración como doble de prueba', () => {
  // No abrir los resultados reservados en la prueba ordinaria.
  const groups = { ...split, exploration: split.checking, checking: split.exploration };
  const data = () => {
    const valid = { median: 0.005, n: 3, p25: 0.004, p75: 0.006, censored: null, censoredFraction: 0 };
    return {
      display: { dynamicRangeDb: 70 },
      acquisition: { timesS: [60, 60, 60] },
      coherence: { pleura: { columns: 51 } },
      metrics: {
        'A2.r2': valid,
        'A2.r3': valid,
        'T1.sigmaOverProminence': { ...valid, n: 1 },
        'T1.lateral.dPl': { ...valid, censored: 'resolution' as const },
      },
    };
  };
  it('separa la falta de referencia, el soporte del simulador, las cotas y la posición entre sujetos', () => {
    const result = confirmPreset(stats, groups, data());
    expect(result.rows.map((r) => r.position)).toEqual(['below', 'no-reference', 'sparse', 'bound']);
    expect(result.rows[1]).toMatchObject({ n: 3, reference: null });
    expect(result.subjects).toEqual([...groups.checking.subjects].sort());
    const changed = structuredClone(stats);
    for (const c of changed.clips) if (groups.exploration.clips.includes(c.id)) c.metrics = {};
    expect(confirmPreset(changed, groups, data())).toEqual(result);
    const sample = data();
    sample.metrics['T1.sigmaOverProminence'].n = 2;
    sample.metrics['A2.r2'].n = 0;
    expect(confirmPreset(stats, groups, sample).rows[0].value).toBeNull();
    expect(confirmPreset(stats, groups, sample).rows.map((r) => r.position)).toEqual(['n/a', 'no-reference', 'below', 'bound']);
  });
  it('rechaza contaminación, otros preajustes, instantes distintos y soporte inválido', () => {
    const p = data();
    for (const key of ['subjects', 'clips'] as const)
      expect(() => confirmPreset(stats, { ...groups, exploration: { ...groups.exploration, [key]: groups.checking[key] } }, p)).toThrow(
        /comparte/,
      );
    for (const patch of [
      { display: { dynamicRangeDb: 60 } },
      { acquisition: { timesS: [60, 60, 61] } },
      { coherence: { pleura: { columns: 50 } } },
    ])
      expect(() => confirmPreset(stats, groups, { ...p, ...patch })).toThrow(/preajuste/);
    const changed = structuredClone(stats);
    const clip = changed.clips.find((c) => groups.checking.clips.includes(c.id))!;
    for (const n of [0, 0.5, clip.analyzed_frames + 1]) {
      clip.metrics['T1.sigmaOverProminence'].n = n;
      expect(() => confirmPreset(changed, groups, p)).toThrow(/imposible/);
    }
    p.metrics['A2.r2'].n = 4;
    expect(() => confirmPreset(stats, groups, p)).toThrow(/imposible/);
  });
});
