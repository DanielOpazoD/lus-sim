import { expect, it } from 'vitest';
import { axialComparison } from '../ui/frozenReview';

const a = { theta: 0.17, r: 16 };
it('compara profundidades en el mismo haz y conserva el signo al invertir los puntos', () => {
  const b = { ...a, r: 32 };
  expect(axialComparison(a, b)).toEqual({ depthRatioBA: 2, deltaMm: 16 });
  expect(axialComparison(b, a)).toEqual({ depthRatioBA: 0.5, deltaMm: -16 });
  expect(axialComparison(a, { ...a, r: 0 })).toEqual({ depthRatioBA: 0, deltaMm: -16 });
});

it('omite la razón con origen de referencia, ángulos distintos o puntos incompletos', () => {
  expect(axialComparison({ ...a, r: 0 }, a)).toBeNull();
  expect(axialComparison(a, { ...a, theta: -a.theta })).toBeNull();
  expect(axialComparison(a, null)).toBeNull();
  expect(axialComparison(null, a)).toBeNull();
});
