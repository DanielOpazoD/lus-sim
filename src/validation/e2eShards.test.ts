import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pack, parseSeconds } from '../../tools/ci/e2e-shards';

const seconds = new Map(Object.entries(JSON.parse(readFileSync('tools/ci/e2e-seconds.json', 'utf8')) as Record<string, number>));
const total = (tests: readonly string[]): number => tests.reduce((sum, t) => sum + seconds.get(t)!, 0);

describe('el reparto de la e2e del CI (decisión 75)', () => {
  it('cada prueba corre en un fragmento y solo en uno', () => {
    for (const n of [1, 7, 16, 200]) {
      const all = pack(seconds, n).flat();
      expect(all).toHaveLength(seconds.size);
      expect(new Set(all)).toEqual(new Set(seconds.keys()));
    }
  });

  it('todos los fragmentos calculan el mismo reparto, venga la lista en el orden que venga', () => {
    expect(pack(new Map([...seconds].reverse()), 16)).toEqual(pack(seconds, 16));
  });

  it('con lo medido y los fragmentos de ci.yml, ninguno pasa de 18 min de pruebas', () => {
    const shards = /shard: \[([\d, ]+)\]/.exec(readFileSync('.github/workflows/ci.yml', 'utf8'))![1].split(',').map(Number);
    expect(shards).toEqual(shards.map((_, i) => i + 1));
    for (const s of pack(seconds, shards.length)) expect(total(s) / 60, s.join('\n')).toBeLessThan(18);
  });

  it('lee las duraciones del registro de Playwright: la mayor si hubo reintento, y nada de lo saltado', () => {
    const log = `
2026-12-25T12:24:09Z   ✓  1 [chromium] › e2e/a.spec.ts:51:3 › una prueba (con paréntesis) (9.5m)
2026-12-25T12:24:09Z   ✘  2 [chromium] › e2e/b.spec.ts:7:1 › otra: con «comillas» (59.2s)
2026-12-25T12:24:09Z   ✓  3 [chromium] › e2e/b.spec.ts:7:1 › otra: con «comillas» (retry #1) (31.0s)
2026-12-25T12:24:09Z   -  4 [chromium] › e2e/c.spec.ts:7:1 › una herramienta
2026-12-25T12:24:09Z   ✓  5 [chromium] › e2e/d.spec.ts:7:1 › sin página (140ms)`;
    expect([...parseSeconds(log)]).toEqual([
      ['a.spec.ts › una prueba (con paréntesis)', 570],
      ['b.spec.ts › otra: con «comillas»', 60],
      ['d.spec.ts › sin página', 1],
    ]);
  });
});
