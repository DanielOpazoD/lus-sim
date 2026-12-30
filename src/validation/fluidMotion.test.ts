import { describe, expect, it } from 'vitest';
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
      rest = fibrinAt(flow.material, 1, flow.excitation);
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
      rest = fibrinAt(flow.material, 1, flow.excitation);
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
  const drive = fluidMap([0, 0, 0], 16, 0).excitation;
  expect(fluidMap([0, 0, 0], 0, 0).excitation).toEqual([0, 0]);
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
          expect(Math.abs(sheetBend(x, y, drive).shift)).toBeLessThan(1e-12);
        }
    }
  expect(edges).toBe(36);
  expect(Math.abs(sheetBend(0.25, 0.25, drive).shift)).toBeGreaterThan(0.01);
});
it('235: derivada de la flexión y normal total en la superficie móvil por diferencias centradas', () => {
  let checked = 0;
  for (const p of points) {
    const h = 1e-5,
      x = p[0] / 37,
      y = p[1] / 23;
    const drive = fluidMap(p, 16, 0.8).excitation;
    const b = sheetBend(x, y, drive);
    expect(b.dx).toBeCloseTo((sheetBend(x + h, y, drive).shift - sheetBend(x - h, y, drive).shift) / (2 * h), 7);
    expect(b.dy).toBeCloseTo((sheetBend(x, y + h, drive).shift - sheetBend(x, y - h, drive).shift) / (2 * h), 7);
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
    const base = fibrinAt(flow.material, 1);
    const bent = fibrinAt(flow.material, 1, flow.excitation);
    expect(bent.amount).toBe(base.amount);
    if (Math.abs(base.distance) < base.width) shift = Math.max(shift, Math.abs(bent.distance - base.distance));
  }
  expect(shift).toBeGreaterThan(0.1);
});

describe('236: respuesta entre uniones según la luz proyectada y el impulso local', () => {
  const pitch = +((PLEURAL_FIBRIN.params.cellMm.value * (3 + 6 * Math.sqrt(3))) / 8).toFixed(6);
  it('a igual carga saturada la mitad de longitud equivalente permite un cuarto de flexión', () => {
    const limit = PLEURAL_FIBRIN.params.flexionMm.value;
    // Carga sintética para aislar el límite geométrico de la fase de cada onda.
    const at = (v: number) => Math.abs(sheetBend(v, v, [1000, 0]).shift) * pitch;
    expect(at(1 / 4)).toBeCloseTo(limit, 10);
    expect(at(1 / 12)).toBeCloseTo(limit / 4, 10);
    for (const p of points) {
      const b = sheetBend(p[0] / pitch, p[1] / pitch, fluidMap(p, 53, 1).excitation);
      expect(Math.abs(b.shift) * pitch).toBeLessThanOrEqual(limit);
    }
  });
  it('una unión sin desplazamiento adicional tampoco introduce un salto de pendiente', () => {
    for (const t of [0.04, 0.125, 0.23, 0.37]) {
      for (const [x, y] of [
        [0, t],
        [t, 0],
        [t, 0.25 - t],
        [0.25 + t, t],
      ]) {
        for (const h of [-1e-8, 0, 1e-8]) {
          for (const direction of [-1, 1]) {
            const b = sheetBend(x + h, y + direction * h, [4, 0.8]);
            expect(Math.abs(b.shift)).toBeLessThan(1e-12);
            expect(Math.hypot(b.dx, b.dy)).toBeLessThan(1e-6);
          }
        }
      }
    }
  });
  it('el mismo descenso admite sentidos opuestos y el pulso puede reforzar o atenuar la flexión', () => {
    const at = (x: number, d: number, c: number) => sheetBend(x, 0.25, fluidMap([0, 0, 0], d, c).excitation).shift * pitch;
    const xs = Array.from({ length: 12 }, (_, i) => 0.25 + 0.5 * i);
    const resp = xs.map((x) => at(x, 16, 0));
    expect(Math.min(...resp)).toBeLessThan(-0.5);
    expect(Math.max(...resp)).toBeGreaterThan(0.5);
    const change = xs.map((x, i) => Math.abs(at(x, 16, 1)) - Math.abs(resp[i]));
    expect(Math.min(...change)).toBeLessThan(-0.05);
    expect(Math.max(...change)).toBeGreaterThan(0.05);
    for (const x of xs) expect(at(x, 0, 0)).toBeCloseTo(0, 12);
  });
});

describe('238: resistencia a la flexión de la red móvil', () => {
  it('la tabicación atenúa la flexión en ambos sentidos y conserva el reposo y los apoyos', () => {
    for (const sign of [-1, 1]) {
      const at = (s: number) => sheetBend(0.25, 0.25, [sign * 3, sign * 0.8], s).shift;
      expect(Math.abs(at(1))).toBeLessThan(Math.abs(at(0.75)));
      expect(Math.abs(at(0.75))).toBeLessThan(Math.abs(at(0.25)));
      expect(at(1) * at(0.25)).toBeGreaterThan(0);
      expect(at(2)).toBe(at(1));
      expect(at(-1)).toBe(at(0));
    }
    for (const s of [0.25, 0.75, 1]) {
      expect(Math.abs(sheetBend(0.25, 0.25, [0, 0], s).shift)).toBe(0);
      const b = sheetBend(0.125, 0.125, [3, 0.8], s);
      expect(Math.hypot(b.shift, b.dx, b.dy)).toBeLessThan(1e-12);
    }
  });
  it('la pendiente inicial se reduce a la mitad con tabicación máxima y se mantiene la derivada espacial', () => {
    const small = (s: number) => sheetBend(0.25, 0.25, [1e-5, 0], s).shift;
    expect(small(1) / small(0)).toBeCloseTo(0.5, 9);
    const h = 1e-6;
    for (const s of [0.25, 0.75, 1]) {
      const at = (x: number, y: number) => sheetBend(x, y, [3.52, 0.72], s);
      for (const x of [0.06, 0.21]) {
        const y = 0.12,
          b = at(x, y);
        expect(b.dx).toBeCloseTo((at(x + h, y).shift - at(x - h, y).shift) / (2 * h), 7);
        expect(b.dy).toBeCloseTo((at(x, y + h).shift - at(x, y - h).shift) / (2 * h), 7);
      }
    }
  });
});

it('238: la geometría con carga equivalente coincide aunque cambie el depósito', () => {
  let mobile = 0;
  for (const p of points) {
    const rest = fibrinAt(p, 1);
    const partial = fibrinAt(p, 0.5);
    expect(partial.distance).toBe(rest.distance);
    expect(partial.normal).toEqual(rest.normal);
    // La razón de resistencias es 1,5/2. Se escala tanto la componente respiratoria como la pulsátil.
    const a = fibrinAt(p, 0.5, [3, 0.6]);
    const b = fibrinAt(p, 1, [4, 0.8]);
    expect(a.distance).toBeCloseTo(b.distance, 10);
    expect(dot(a.normal, b.normal)).toBeCloseTo(1, 10);
    if (a.amount > 0 && Math.abs(a.distance) < a.width && Math.abs(a.distance - rest.distance) > 1e-3) mobile++;
  }
  expect(mobile).toBeGreaterThan(0);
});
