import { describe, expect, it } from 'vitest';
import { INTERFACES, Interface } from '../anatomy/interfaces';
import { AXIAL_SIGMA_MM } from '../ultrasound/beamModel';
import { FACE_TEXTURE, FACE_TEXTURE_GLSL, faceDiffuseFactor, faceDiffuseRatio, packPhase, unpackPhase } from '../ultrasound/faceTexture';
import { IFACE_SIGMA_H_MM, roughnessCoherence } from '../ultrasound/interfaceEcho';
import { MEDIUM_CURTAIN, MEDIUM_SAME } from '../ultrasound/medium';
import { LINE_WEIGHTS_GLSL, lineWeights } from '../ultrasound/scanInterpolation';
import { FRAG_MEDIUM_CORE, FRAG_MEDIUM_SIDES, FRAG_SCANCONVERT } from '../ultrasound/shaders/passes.glsl';
import { scattererField } from '../ultrasound/speckleField';

/** Parte difusa del eco de las caras y conversión de barrido (decisión 89). */
const K0 = (2 * Math.PI) / 0.44;
const chiOf = (id: Interface) => roughnessCoherence(1, INTERFACES[id].roughnessMm, K0);

describe('parte difusa del eco de una cara (decisión 89)', () => {
  it('sale de la rugosidad de cada cara: fascias fibrilares, cortical casi continua, cápsulas lisas', () => {
    const rho = (id: Interface) => faceDiffuseRatio(chiOf(id));
    for (const fascia of [Interface.Scarpa, Interface.DeepFascia, Interface.Transversalis]) expect(rho(fascia)).toBeGreaterThan(1.5);
    expect(rho(Interface.RibCortex)).toBeGreaterThan(0.7);
    expect(rho(Interface.RibCortex)).toBeLessThan(1.4);
    expect(rho(Interface.LiverCapsule)).toBeLessThan(0.6);
    // una cara lisa no tiene parte difusa, y sin η el eco es el de antes
    expect(faceDiffuseRatio(1)).toBe(0);
    expect(faceDiffuseFactor(chiOf(Interface.Scarpa), [0.7, -1.2], 0).map((x) => x + 0)).toEqual([1, 0]);
  });

  it('reparte la energía de la línea ya formada, no añade brillo (±0,5 dB)', () => {
    const { grainMm, grainAxialMm } = FACE_TEXTURE.params;
    const sigmaLat = 0.6; // PSF lateral de la pared (mm)
    const taps: [number, number, number][] = [];
    for (let x = -3 * sigmaLat; x <= 3 * sigmaLat; x += sigmaLat / 5)
      for (let z = -0.42; z <= 0.42; z += 0.105)
        taps.push([x, z, Math.exp(-0.5 * ((x / sigmaLat) ** 2 + (z / IFACE_SIGMA_H_MM) ** 2 + (z / AXIAL_SIGMA_MM) ** 2))]);
    const coherent = taps.reduce((a, t) => a + t[2], 0);
    for (const face of [Interface.Scarpa, Interface.RibCortex, Interface.LiverCapsule]) {
      const chi = chiOf(face);
      let energy = 0;
      const N = 900;
      for (let k = 0; k < N; k++) {
        let re = 0;
        let im = 0;
        for (const [x, z, a] of taps) {
          const s = scattererField([(7.31 * k + x) / grainMm.value, 3.77 * k + z / grainAxialMm.value, 5.13 * k], 1, 5);
          const f = faceDiffuseFactor(chi, s);
          re += a * f[0];
          im += a * f[1];
        }
        energy += (re * re + im * im) / N;
      }
      expect(Math.abs(10 * Math.log10(energy / coherent ** 2)), Interface[face]).toBeLessThan(0.5);
    }
  });

  it('la fase viaja en la parte fraccionaria del código de la muestra sin tocar la entera', () => {
    for (const code of [0, 17, 17 + MEDIUM_SAME, 40 + MEDIUM_SAME + MEDIUM_CURTAIN])
      for (const phase of [-Math.PI, -1.3, 0, 0.4, Math.PI]) {
        const packed = Math.fround(code + packPhase(phase));
        expect(Math.trunc(packed)).toBe(code);
        expect(unpackPhase(packed)).toBeCloseTo(phase, 3);
      }
  });

  it('GLSL: B0 empaqueta el módulo y la fase, y B1 suma el fasor', () => {
    for (const src of [FRAG_MEDIUM_CORE]) expect(src).toContain(FACE_TEXTURE_GLSL);
    expect(FRAG_MEDIUM_CORE).toContain('mediumCode(c, se, withCurtain) + packPhase(echo.y)');
    expect(FRAG_MEDIUM_SIDES).toContain('return field + echo.x * vec2(cos(ph), sin(ph));');
  });
});

describe('conversión de barrido entre líneas (decisión 89)', () => {
  const at = (g: (i: number) => number, x: number): number => {
    const i = Math.floor(x);
    return lineWeights(x - i).reduce((a, w, k) => a + w * g(i + k - 1), 0);
  };

  it('pasa por el valor de cada línea, conserva un gris uniforme y no deja facetas', () => {
    expect(FRAG_SCANCONVERT).toContain(LINE_WEIGHTS_GLSL);
    const beam = (i: number) => Math.exp(-0.5 * (i / 1.2) ** 2);
    for (const i of [-2, -1, 0, 1, 2]) expect(at(beam, i)).toBeCloseTo(beam(i), 12);
    for (const x of [0.1, 0.37, 0.5, 0.9]) expect(at(() => 0.42, x)).toBeCloseTo(0.42, 12);
    // el salto de pendiente en una línea: con la interpolación recta es la arista de la faceta
    const e = 1e-4;
    const kink = (g: (x: number) => number) => Math.abs((g(1 + e) - g(1)) / e - (g(1) - g(1 - e)) / e);
    const straight = (x: number) => beam(Math.floor(x)) * (1 - (x - Math.floor(x))) + beam(Math.floor(x) + 1) * (x - Math.floor(x));
    expect(kink((x) => at(beam, x))).toBeLessThan(0.01);
    expect(kink(straight)).toBeGreaterThan(0.1);
  });
});
