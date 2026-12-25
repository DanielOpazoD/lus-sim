import { compileFunction } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BMODE } from '../ultrasound/renderer';
import { GREY_CURVE, GREY_KNEE, GREY_MAP_GLSL, greyOfLevel, levelOfGrey } from '../ultrasound/greyMap';

/**
 * El mapa de grises con codo (lus-sim): la inversa que usan el banco de fidelidad y los gemelos es exacta, el codo empalma sin
 * escalón ni quiebro y no hay blanco plano, y la GLSL hace la misma cuenta que el TS. Que la GPU la aplica a la envolvente
 * mostrada lo comprueba `e2e/imagen.spec.ts`.
 */
describe('Mapa de grises de la presentación', () => {
  /** El cuerpo de la función GLSL, ejecutado como JavaScript: `float` es `let` y las funciones, las de Math. */
  const glsl = (() => {
    const body = /float greyOfLevel\(float y\) \{([\s\S]*?)\n\}/.exec(GREY_MAP_GLSL)![1];
    return compileFunction(body, ['y', 'uGreyCurve', 'uGreyKnee', 'exp', 'log', 'max', 'min']) as (...a: unknown[]) => number;
  })();
  const gpu = (y: number, c: number, knee: number): number => glsl(y, c, knee, Math.exp, Math.log, Math.max, Math.min);

  it('la inversa es exacta, con el codo y sin él', () => {
    for (const knee of [GREY_KNEE, 0.3, 0.5, 1])
      for (const c of [3, GREY_CURVE, 5])
        // hasta +70 dB sobre el blanco nominal con codo; sin él, hasta el blanco
        for (let y = 0; y <= (knee < 1 ? 2 : 1); y += 0.01)
          expect(levelOfGrey(greyOfLevel(y, c, knee), c, knee), `y ${y}, c ${c}, codo ${knee}`).toBeCloseTo(y, 9);
    expect(levelOfGrey(1)).toBe(Infinity);
    expect(levelOfGrey(0)).toBe(0);
  });

  it('el codo empalma en valor y en pendiente, crece siempre y no llega al blanco; sin codo, el recorte duro', () => {
    const h = 1e-6;
    expect(greyOfLevel(GREY_KNEE + h) - greyOfLevel(GREY_KNEE - h)).toBeLessThan(1e-5);
    const slope = (y: number) => (greyOfLevel(y + h) - greyOfLevel(y)) / h;
    expect(slope(GREY_KNEE + h) / slope(GREY_KNEE - 2 * h)).toBeCloseTo(1, 4);
    // por debajo del codo, la curva de siempre
    expect(greyOfLevel(0.3)).toBe(((1 + GREY_CURVE) ** 0.3 - 1) / GREY_CURVE);
    for (let y = 0; y < 2; y += 0.01) expect(greyOfLevel(y + 0.01)).toBeGreaterThan(greyOfLevel(y));
    // un eco 30 dB sobre el blanco nominal (el mando del equipo al máximo sobre el preajuste) aún no es blanco
    expect(255 * greyOfLevel(1 + (30 + 9) / DEFAULT_BMODE.dynamicRangeDb)).toBeLessThan(254.5);
    expect(greyOfLevel(-0.5)).toBe(0);
    expect(greyOfLevel(1.5, GREY_CURVE, 1)).toBeCloseTo(1, 12);
  });

  it('la GLSL hace la misma cuenta que el TS', () => {
    for (const knee of [GREY_KNEE, 0.7, 1])
      for (let y = -0.5; y <= 2; y += 0.01) expect(gpu(y, GREY_CURVE, knee)).toBeCloseTo(greyOfLevel(y, GREY_CURVE, knee), 12);
  });
});
