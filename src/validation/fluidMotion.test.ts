import { expect, it } from 'vitest';
import { fluidMap, movingFibrin, sheetBend, fibrinAt, PLEURAL_FIBRIN } from '../anatomy/organs/pleuralFibrin';
import { cross, dot, normalize, scale, sub, type Vec3 } from '../core/vec3';

function columns(p: Vec3, d: number, c: number, drift = 1) {
  const step = 1e-4;
  return p.map((_, j) => {
    const at = (delta: number) => fluidMap(p.map((x, k) => (j === k ? x + delta : x)) as Vec3, d, c, drift).material;
    return scale(sub(at(step), at(-step)), 0.5 / step);
  });
}
const points = Array.from({ length: 256 }, (_, i): Vec3 => [-150 + (i % 16) * 6, -66 + i * 0.5, -55 + Math.floor(i / 16) * 7]);
const drift = PLEURAL_FIBRIN.params.debrisDrift.value;
it.each([1, drift])('226–227: la posición material conserva volumen con deriva %s', (factor) => {
  let worst = 0;
  for (const p of points) {
    expect(fluidMap(p, 0, 0, factor).material).toEqual(p);
    for (const [d, c] of [
      [0, 1],
      [16, 0],
      [16, 0.6],
      [53, 1],
    ]) {
      const [a, b, z] = columns(p, d, c, factor);
      worst = Math.max(worst, Math.abs(dot(cross(a, b), z) - 1));
    }
  }
  expect(worst).toBeLessThan(1e-6);
});
it('227: la trayectoria de una nube no es la extrapolación del desplazamiento de una membrana', () => {
  const p = points[143];
  const shift = (k: number) => sub(p, fluidMap(p, 16, 0.7, k).material);
  const a = shift(drift),
    b = scale(shift(1), drift);
  expect(a[0]).toBeCloseTo(b[0], 10);
  expect(Math.hypot(...sub(a, b))).toBeGreaterThan(0.01);
});
it('228: la normal sigue las tangentes transportadas durante el ciclo', () => {
  let turn = 0;
  for (const p of points) {
    const flow = fluidMap(p, 16, 0.8),
      h = movingFibrin(flow, 1),
      rest = fibrinAt(flow.material, 1, flow.flexion);
    const J = columns(p, 16, 0.8);
    const expected = normalize(J.map((c) => dot(c, rest.normal)) as Vec3);
    expect(dot(expected, h.normal)).toBeCloseTo(1, 10);
    const tangent = cross(h.normal, [1, 0, 0]);
    expect(J.reduce((sum, c, j) => sum + dot(c, rest.normal) * tangent[j], 0)).toBeCloseTo(0, 7);
    turn = Math.max(turn, 1 - dot(rest.normal, h.normal));
  }
  expect(turn).toBeGreaterThan(0.01);
});
it('229: el semigrosor móvil responde a la deformación y conserva el perfil relativo', () => {
  let min = 1,
    max = 1;
  for (const p of points) {
    const flow = fluidMap(p, 16, 0.5),
      h = movingFibrin(flow, 1),
      rest = fibrinAt(flow.material, 1, flow.flexion);
    expect(movingFibrin(flow, 0).width).toBe(0);
    expect(h.amount).toBe(rest.amount);
    expect(h.distance / h.width).toBeCloseTo(rest.distance / rest.width, 9);
    const ratio = h.width / rest.width;
    const J = columns(p, 16, 0.5);
    expect(ratio * Math.hypot(...J.map((c) => dot(c, rest.normal)))).toBeCloseTo(1, 7);
    min = Math.min(min, ratio);
    max = Math.max(max, ratio);
  }
  expect(min).toBeLessThan(1);
  expect(max).toBeGreaterThan(1);
});

it('235: la flexión conserva las 36 aristas de cada celda y moviliza el interior de las caras hexagonales', () => {
  const mm = fluidMap([0, 0, 0], 16, 0).flexion;
  expect(mm).toBeGreaterThan(0);
  expect(fluidMap([0, 0, 0], 0, 0).flexion).toBe(0);
  expect(fluidMap([0, 0, 0], 53, 1).flexion).toBeLessThanOrEqual(PLEURAL_FIBRIN.params.flexionMm.value);
  const vertices: Vec3[] = [];
  for (let j = 0; j < 3; j++)
    for (let l = 0; l < 3; l++)
      if (j !== l)
        for (const a of [-0.5, 0.5])
          for (const b of [-0.25, 0.25]) {
            const v: Vec3 = [0, 0, 0];
            v[j] = a;
            v[l] = b;
            vertices.push(v);
          }
  let edges = 0;
  for (const [i, a] of vertices.entries())
    for (const b of vertices.slice(i + 1)) {
      const v = sub(b, a);
      if (dot(v, v) !== 0.125) continue;
      edges++;
      for (const c of [0, 0.5])
        for (let k = 0; k <= 16; k++) {
          const x = a[0] + (v[0] * k) / 16 + c,
            y = a[1] + (v[1] * k) / 16 + c;
          expect(Math.abs(sheetBend(x, y, mm).shift)).toBeLessThan(1e-12);
        }
    }
  expect(edges).toBe(36);
  expect(Math.abs(sheetBend(0.25, 0.25, mm).shift)).toBeGreaterThan(0.01);
});
it('235: derivada de la flexión y normal total en la superficie móvil por diferencias centradas', () => {
  let checked = 0;
  for (const p of points) {
    const h = 1e-5,
      x = p[0] / 37,
      y = p[1] / 23;
    const b = sheetBend(x, y, 1);
    expect(b.dx).toBeCloseTo((sheetBend(x + h, y, 1).shift - sheetBend(x - h, y, 1).shift) / (2 * h), 7);
    expect(b.dy).toBeCloseTo((sheetBend(x, y + h, 1).shift - sheetBend(x, y - h, 1).shift) / (2 * h), 7);
    const at = (q: Vec3) => movingFibrin(fluidMap(q, 16, 0.8), 1);
    const s = at(p);
    if (Math.abs(s.distance) > 0.12) continue;
    const g = p.map((_, j) => {
      const d = (v: number) => at(p.map((a, k) => (k === j ? a + v : a)) as Vec3).distance;
      return (d(h) - d(-h)) / (2 * h);
    }) as Vec3;
    expect(dot(normalize(g), s.normal)).toBeGreaterThan(0.98);
    checked++;
  }
  expect(checked).toBeGreaterThan(2);
});

it('235: la membrana cambia respecto al transporte del líquido solo, con el mismo depósito', () => {
  let shift = 0;
  for (const p of points) {
    const flow = fluidMap(p, 16, 0);
    const base = fibrinAt(flow.material, 1, 0);
    const bent = fibrinAt(flow.material, 1, flow.flexion);
    expect(bent.amount).toBe(base.amount);
    if (Math.abs(base.distance) < base.width) shift = Math.max(shift, Math.abs(bent.distance - base.distance));
  }
  expect(shift).toBeGreaterThan(0.1);
});
