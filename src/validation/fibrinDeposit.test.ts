import { expect, it } from 'vitest';
import { fibrinAt, junctionGapMm, PLEURAL_FIBRIN } from '../anatomy/organs/pleuralFibrin';
import { dot, sub, smoothstep, type Vec3 } from '../core/vec3';

it('237: la cercanía a la bifurcación coincide con enumerar los centros vecinos', () => {
  const pitch = (PLEURAL_FIBRIN.params.cellMm.value * (3 + 6 * Math.sqrt(3))) / 8;
  const sites: Vec3[] = [];
  for (const offset of [0, 0.5])
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) sites.push([a + offset, b + offset, c + offset]);
  for (let i = 0; i < 500; i++) {
    const p: Vec3 = [Math.sin(i * 0.137) * 0.5, Math.cos(i * 0.319) * 0.5, Math.sin(i * 0.057) * 0.5];
    const vectors = sites.map((s) => sub(p, s)).sort((a, b) => dot(a, a) - dot(b, b));
    const expected = ((dot(vectors[2], vectors[2]) - dot(vectors[0], vectors[0])) * pitch) / 2;
    expect(junctionGapMm(vectors[0])).toBeCloseTo(expected, 6);
  }
  // Encuentros cuadrado–hexágono y hexágono–hexágono, y centros de cara.
  for (const q of [
    [0.5, 0.1, 0.15],
    [0, 0.35, 0.4],
  ] as Vec3[])
    expect(junctionGapMm(q)).toBeCloseTo(0, 10);
  for (const q of [
    [0.5, 0, 0],
    [0.25, 0.25, 0.25],
  ] as Vec3[])
    expect(junctionGapMm(q)).toBeGreaterThan(PLEURAL_FIBRIN.params.junctionMm.value);
});

it('237: coexisten prolongaciones y terminaciones sin desplazar la red ni invertir la progresión del depósito', () => {
  let ends = 0,
    extensions = 0;
  for (let j = 0; j < 3000; j++) {
    const m: Vec3 = [-145 + (j % 75), -40, -60 + 2 * Math.floor(j / 75)];
    const sheet = fibrinAt(m, 1);
    if (Math.abs(sheet.distance) > sheet.width) continue;
    const [x, y, z] = m;
    // Modelo previo de dos ondas amplias, en la misma posición material.
    const gap = 0.5 * (Math.sin(0.061 * x + 0.083 * y + 0.047 * z + 0.4) + Math.sin(-0.089 * x + 0.052 * y + 0.071 * z + 2.9));
    expect(sheet.amount).toBeCloseTo(smoothstep(-0.25, 0.25, gap + 1), 10);
    let last = 0;
    for (let i = 0; i <= 20; i++) {
      const s = i / 20;
      const hit = fibrinAt(m, s);
      if (i === 0) expect(hit.width).toBe(0);
      expect(hit.amount).toBeGreaterThanOrEqual(last);
      expect(hit.distance).toBe(sheet.distance);
      expect(hit.normal).toEqual(sheet.normal);
      last = hit.amount;
      if (i === 15) {
        const prev = smoothstep(-0.25, 0.25, gap + 2 * s - 1);
        if (hit.amount > prev + 0.1) extensions++;
        if (hit.amount < prev - 0.1) ends++;
      }
    }
  }
  expect(ends).toBeGreaterThan(0);
  expect(extensions).toBeGreaterThan(0);
});

it('237: en una unión triple persisten las tres ramas y una termina antes del centro de la cara', () => {
  // Inversión numérica de la retícula en reposo. Unión (−5.5, −0.875, −1.875) en pasos,
  // seguida de un octavo del recorrido hacia los centros del cuadrado y los dos hexágonos.
  const points: Vec3[] = [
    [-144.679785, -20.884603, -50.91333],
    [-144.874999, -21.27539, -51.435198],
    [-145.53224, -20.608245, -50.678503],
    [-143.569573, -20.444644, -50.15035],
  ];
  const [joint, ...branches] = points.map((m) => fibrinAt(m, 0.75));
  expect(joint.amount).toBeGreaterThan(0.9);
  for (const h of branches) {
    expect(Math.abs(h.distance)).toBeLessThan(h.width);
    expect(h.amount).toBeGreaterThan(0.5);
    expect(h.amount).toBeLessThan(joint.amount);
  }
  const center: Vec3 = [-147.297728, -24.260399, -55.333317];
  expect(Math.abs(fibrinAt(center, 1).distance)).toBeLessThan(0.001);
  expect(fibrinAt(center, 0.75).width).toBe(0);
});
