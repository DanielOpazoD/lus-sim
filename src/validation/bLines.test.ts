import { describe, expect, it } from 'vitest';
import {
  SUBPLEURAL_AERATION,
  SUBPLEURAL_GRID,
  SUBPLEURAL_NODES,
  gasFractionAt,
  quadGas,
  subpleuralNode,
  subpleuralQuad,
  uniformAeration,
  validateAeration,
} from '../physiology/lungAeration';
import { defaultPatient, validatePatient } from '../physiology/patientState';
import { composeAeration } from '../physiology/lesionAeration';
import { ardsLesions, fibrosisLesions } from '../cases/lesions';
import { SUBPLEURAL_SUMMARY_TEXEL, SUBPLEURAL_TABLE_BASE, SUBPLEURAL_TRAPS, subpleuralTable } from '../anatomy/organs/subpleural';
import {
  alveolarAccessFraction,
  fineOpenFraction,
  pcgHash,
  seedBits,
  septalOpenFraction,
  tableGas,
  trapCell,
  trapMap,
  u24,
} from '../anatomy/organs/subpleuralTraps';
import { AnatomyScene } from '../anatomy/scene';
import { SCENE_TEX_H, SCENE_TEX_W } from '../anatomy/gpu/anatomy.glsl';
import {
  ALVEOLAR_SOURCE,
  B_LINES,
  B_LINES_GLSL,
  CONNECTIVE_RATE,
  DIFFUSE_WEIGHTS,
  ETA_MAX,
  RING_LATTICE_MM,
  RING_COHERENCE_MM,
  RING_WEIGHTS,
  TRAP_SOURCE,
} from '../ultrasound/bLines';
import {
  diffuseField,
  earlyPathMm,
  lungMayOpen,
  nodeWeights,
  ringDown,
  escapeBias,
  trapSigmaMm,
  ringReach,
  lateSkirt,
  ringWeights,
  trapDecay,
  trapGeometry,
  trapOffset,
  trapScan,
  type TrapGeometry,
} from '../ultrasound/bLineTraps';
import { glslFloat } from '../ultrasound/receiver';
import { CONVEX_BEAM, lateralSigmaMm } from '../ultrasound/beamModel';
import { FRAG_RAWFIELD, FRAG_QUERY } from '../ultrasound/shaders/passes.glsl';

/**
 * Las líneas B (decisión 51): el contrato de la aireación del paciente, la población de trampas, su reirradiación y el
 * detector, sin GPU. La imagen formada (gemelo B → C → D) está en `bLinesTwin.test.ts`; la equivalencia TS ↔ GLSL, en la e2e
 * (`e2e/lineasB.spec.ts`).
 */
const TP = SUBPLEURAL_TRAPS.params;
/** pcg_hash(0) = 129708002 es el valor publicado del PCG de 32 bits; los demás, los de esta implementación (y la de la GLSL). */
const PCG_REFERENCE = [129708002, 2831084092, 2055130248, 1223963391, 3861530882];
const TRAP_CELL_REFERENCE = {
  u: 18.85349496841431,
  z: -6.7725861406326295,
  xi: 0.6515954732894897,
  size: 0.809094101190567,
  hash: 1639869407,
};
const quadOf = (gas: number) => ({ j: 0, i: 0, g: [gas, gas, gas, gas] as const });
/** La geometría de una línea perpendicular a una pleura plana con el corte longitudinal (lateral = z, elevación = u). */
const geom = (u = 0, z = 0): TrapGeometry => trapGeometry(u, z, 0, 1, 1, 0, 0.26, 0.55, 1.7)!;

describe('Aireación subpleural del paciente (el contrato)', () => {
  it('la rejilla cubre el perímetro del tronco y el pulmón de la base al vértice', () => {
    const G = SUBPLEURAL_GRID;
    expect(G.U0).toBeLessThanOrEqual(-420);
    expect(G.U0 + (G.NU - 1) * G.DU).toBeGreaterThanOrEqual(420);
    expect(G.Z0).toBeLessThanOrEqual(-200);
    expect(G.Z0 + (G.NZ - 1) * G.DZ).toBeGreaterThanOrEqual(250);
    expect(subpleuralNode(G.NU + 1)).toEqual({ u: G.U0 + G.DU, z: G.Z0 + G.DZ });
  });

  it('sin `lung`, la aireación normal; con ella, la bilineal de sus nodos y el nodo más cercano fuera de la rejilla', () => {
    expect(gasFractionAt(undefined, 0, 0)).toBe(SUBPLEURAL_AERATION.params.normalGasFraction.value);
    const a = uniformAeration(0.8);
    const G = SUBPLEURAL_GRID;
    a.gas[6 * G.NU + 12] = 0.4; // nodo (u = 0, z = 20)
    expect(gasFractionAt(a, 0, 20)).toBeCloseTo(0.4, 12);
    expect(gasFractionAt(a, 17.5, 20)).toBeCloseTo(0.6, 12);
    expect(gasFractionAt(a, 0, 40)).toBeCloseTo(0.6, 12);
    expect(gasFractionAt(a, 5000, 20)).toBeCloseTo(0.8, 12);
    // el cuadrilátero prolonga su pendiente fuera de él (y acota a [0, 1])
    const q = subpleuralQuad(a.gas, 1, 21);
    expect(quadGas(q, -10, 20)).toBeLessThanOrEqual(1);
    expect(quadGas(q, 1, 21)).toBeCloseTo(gasFractionAt(a, 1, 21), 12);
  });

  it('el paciente valida su aireación (forma y dominio)', () => {
    const p = defaultPatient();
    p.lung = uniformAeration(0.5);
    expect(() => validatePatient(p)).not.toThrow();
    p.lung.gas[3] = 1.2;
    expect(() => validatePatient(p)).toThrow(/fuera de \[0, 1\]/);
    expect(() => validateAeration({ gas: [0.5] })).toThrow(/nodos/);
    expect(() => validateAeration({ ...uniformAeration(0.5), connective: [] })).toThrow(/connective/);
    expect(() => validateAeration({ ...uniformAeration(0.5), connective: uniformAeration(1.1).gas })).toThrow(/connective/);
  });

  it('la escena lleva la tabla en la textura de escena, con el resumen; cambiarla sube la versión', () => {
    const p = defaultPatient();
    const scene = new AnatomyScene(p);
    expect(SUBPLEURAL_SUMMARY_TEXEL + 1).toBeLessThanOrEqual(SCENE_TEX_W * SCENE_TEX_H);
    expect(SUBPLEURAL_TABLE_BASE).toBeGreaterThan(0);
    expect(tableGas(scene.subpleural.table).every((g) => g === Math.fround(0.8))).toBe(true);
    const v = scene.subpleural.version;
    const lung = uniformAeration(0.7);
    lung.gas[10] = 0.3;
    scene.setLungAeration(lung);
    expect(scene.subpleural.version).toBe(v + 1);
    expect(scene.subpleural.table[SUBPLEURAL_NODES * 4]).toBeCloseTo(0.3, 6);
    expect(subpleuralTable(undefined)[SUBPLEURAL_NODES * 4]).toBeCloseTo(0.8, 6);
  });
});

describe('Trampas subpleurales (estado físico)', () => {
  it('111: el conectivo sigue la cicatriz bilateral y sus áreas respetadas, sin confundirse con la inflamación aguda', () => {
    const lesion = fibrosisLesions();
    const dry = composeAeration(undefined, lesion)!;
    const acute = composeAeration(undefined, { fibrosis: lesion.fibrosis!.map((r) => ({ ...r, acute: true })) })!;
    expect(acute.gas).toEqual(dry.gas);
    expect(acute.connective!.every((x) => x === 0)).toBe(true);
    expect(composeAeration(undefined, ardsLesions())!.connective!.every((x) => x === 0)).toBe(true);
    const at = trapMap(subpleuralTable(dry));
    const mixed = trapMap(subpleuralTable(composeAeration(uniformAeration(0.6), lesion)));
    for (const u of [-340, 340]) {
      expect(at(u, 20, 0).connective).toBe(1);
      expect(at(u, 20, -0.4).connective).toBe(1);
      expect(at(u, 20, 0.5).connective).toBe(0.5);
      expect(at(u, 20, 1).connective).toBe(0);
      expect(at(u, 240, 0).connective).toBe(0);
      expect(mixed(u, 20, 0).connective).toBeGreaterThan(0);
      expect(mixed(u, 20, 0).connective).toBeLessThan(1);
    }
  });

  it('el pulmón normal no tiene ninguna; se abren al perder aire y todas desde la fracción llena (F-T27)', () => {
    expect(septalOpenFraction(SUBPLEURAL_AERATION.params.normalGasFraction.value)).toBe(0);
    expect(septalOpenFraction(TP.septalOnsetGas.value)).toBe(0);
    expect(septalOpenFraction(0.7)).toBeLessThan(0.05);
    expect(septalOpenFraction(TP.septalFullGas.value)).toBe(1);
    let prev = 0;
    for (let g = 0.8; g >= 0.2; g -= 0.01) {
      const p = septalOpenFraction(g);
      expect(p).toBeGreaterThanOrEqual(prev);
      prev = p;
    }
    // la inundación alveolar empieza después de los tabiques y llega a su fracción accesible
    expect(alveolarAccessFraction(TP.septalOnsetGas.value)).toBe(0);
    expect(alveolarAccessFraction(0.57)).toBe(0);
    expect(alveolarAccessFraction(0.25)).toBeCloseTo(TP.alveolarAccess.value, 12);
  });

  it('la red fina se abre tras la septal y se incorpora al campo difuso al perder sus paredes de aire', () => {
    expect([0.8, 0.62, 0.5, 0.45, 0.4, 0.35].map(fineOpenFraction)).toEqual([0, 0, 0, 1, 0, 0]);
    expect(fineOpenFraction(0.475)).toBeCloseTo(0.5, 12);
    expect(fineOpenFraction(0.425)).toBeCloseTo(0.5, 12);
    expect(alveolarAccessFraction(0.5)).toBe(0);
    expect(alveolarAccessFraction(0.45)).toBeCloseTo(0.1496, 12);
    expect(alveolarAccessFraction(0.4)).toBeCloseTo(0.5508, 12);
    const c = trapCell(0, 0, 921, true);
    expect(c.hash).not.toBe(trapCell(0, 0, 921).hash);
    expect(Math.max(Math.abs(c.u), Math.abs(c.z))).toBeLessThan(TP.fineCellMm.value / 2);
  });

  it('el hash de las celdas es entero (exacto en TS y GLSL), determinista y uniforme', () => {
    expect(pcgHash(0)).toBe(pcgHash(0));
    expect(pcgHash(1)).not.toBe(pcgHash(2));
    const xs: number[] = [];
    for (let i = 0; i < 4000; i++) xs.push(u24(pcgHash(i)));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(1);
    expect(xs.reduce((a, b) => a + b, 0) / xs.length).toBeCloseTo(0.5, 1);
    // valores de referencia del PCG de 32 bits (Jarzynski y Olano 2020, `pcg_hash`), los mismos que da la GLSL (la equivalencia de
    // la e2e): un cambio del hash solo en TS rompe esto antes que la GPU
    expect([0, 1, 2, 42, 0xffffffff].map(pcgHash)).toEqual(PCG_REFERENCE);
    expect(trapCell(3, -2, 921)).toEqual(TRAP_CELL_REFERENCE);
    // la semilla es la que la GPU recupera de uSeed = (semilla mod 1000)/7
    const seed = 20260921;
    expect(Math.floor(Math.fround((seed % 1000) / 7) * 7 + 0.5)).toBe(seedBits(seed));
    const c = trapCell(-3, 7, seedBits(seed));
    expect(c).toEqual(trapCell(-3, 7, seedBits(seed)));
    // la trampa queda dentro de su celda (con su jitter) y su tamaño en [1 − dispersión, 1]
    const a = TP.septalCellMm.value;
    expect(c.u).toBeGreaterThanOrEqual(-3 * a);
    expect(c.u).toBeLessThan(-2 * a);
    expect(c.size).toBeGreaterThanOrEqual(1 - TP.accessSpread.value);
    expect(c.size).toBeLessThanOrEqual(1);
  });

  it('la fracción abierta de una región es la de sus celdas (ley de los grandes números)', () => {
    const q = quadOf(0.6);
    let open = 0;
    const N = 4000;
    for (let i = 0; i < N; i++) {
      const c = trapCell(i % 80, Math.floor(i / 80), 921);
      if (c.xi < septalOpenFraction(quadGas(q, c.u, c.z))) open++;
    }
    expect(open / N).toBeCloseTo(septalOpenFraction(0.6), 1);
  });
});

describe('Reirradiación y pérdida especular de las trampas (bLines.ts)', () => {
  it('205: las envolventes de distintas trampas no se detienen todas en el mismo nodo axial', () => {
    for (const [mm, weights] of [
      [RING_COHERENCE_MM, [0, 1, 0]],
      [RING_LATTICE_MM, [0, 0, 1]],
    ] as const) {
      for (let j = 0; j < 16; j++) {
        const t = 1 + j / 16;
        let moving = 0;
        for (let h = 1; h <= 128; h++) {
          const [x, y] = ringDown(h, mm * t, 0, 0, weights);
          const [u, v] = ringDown(h, mm * (t + 0.001), 0, 0, weights);
          if (Math.hypot(x - u, y - v) > 0.0001) moving++;
        }
        expect(moving).toBeGreaterThan(100);
      }
    }
  });

  it('206: dispersión lateral del tono creciente con el camino, sin desplazar el origen ni alterar la potencia', () => {
    const tone = (mm: number, d: number) => ringDown(17, mm, 3, d, [1, 0, 0]);
    const axis = tone(0, 0);
    const phase = (mm: number, d: number) => {
      const [x, y] = tone(mm, d);
      expect(Math.hypot(x, y)).toBeCloseTo(1, 12);
      return Math.atan2(axis[0] * y - axis[1] * x, axis[0] * x + axis[1] * y);
    };
    expect(tone(0, 2)).toEqual(axis);
    expect(tone(80, 0)).toEqual(axis);
    const a = phase(RING_COHERENCE_MM, 1);
    expect(Math.abs(a)).toBeGreaterThan(0.001);
    expect(Math.abs(a)).toBeLessThan(B_LINES.params.angularPhaseRad.value);
    expect(phase(RING_COHERENCE_MM * 2, -1)).toBeCloseTo(-2 * a, 12);
  });

  it('111: sin la pérdida periférica ni los cambios de fase de 205–206 se recupera la cola acuosa de la decisión 108, también en los accesos finos y el campo difuso', () => {
    // Testigos del gemelo anterior, en los tres regímenes de apertura.
    for (const [gas, tau, re, im] of [
      [0.56, 100, -0.14801849357279975, 0.1876057999676096],
      [0.45, 85, -0.16621813029310767, 0.29041970770818787],
      [0.35, 80, -0.003068341983195111, 0.03346155676221438],
    ]) {
      const q = quadOf(gas);
      const d = trapScan(geom(0, 3), q, gas, 921, tau, 5);
      const control = trapScan(geom(0, 3), q, gas, 921, tau, 5, 1, () => 1, true);
      expect(control.re).toBeCloseTo(re, 12);
      expect(control.im).toBeCloseTo(im, 12);
      expect(d.eta).toBe(control.eta);
      expect(d.rho).toBe(control.rho);
      const flat = trapScan(geom(0, 3), q, gas, 921, tau, 5, 1, () => 1);
      if (control.eta > 0) {
        expect(Math.hypot(d.re - re, d.im - im)).toBeGreaterThan(0);
        expect(Math.hypot(d.re - flat.re, d.im - flat.im)).toBeGreaterThan(0);
      } else expect(d).toEqual(control);
      expect(trapScan(geom(0, 3), { ...q, connective: 0 }, gas, 921, tau, 5, 6 / 3.5)).toEqual(d);
    }
  });

  it('F-T19: la escala tardía se acorta con el conectivo y varía entre accesos sin aumentar la energía total', () => {
    // Pendiente logarítmica en la cola, antes de la compensación. c/2 = 0,77 mm/µs.
    const times = (material: number) =>
      Array.from({ length: 256 }, (_, h) => {
        const amplitude = (t: number) => {
          const early = earlyPathMm(t);
          const path = (t - early) * material;
          return trapDecay(t, early, path * CONNECTIVE_RATE) * ringReach(h, early, path);
        };
        return 30 / (0.77 * Math.log(amplitude(60) / amplitude(90)));
      });
    const water = times(0);
    const tissue = times(1);
    expect(water.every((v) => Math.abs(v - 56) < 0.3 * 56)).toBe(true);
    expect(tissue.every((v) => Math.abs(v - 30) < 0.3 * 30)).toBe(true);
    expect(Math.max(...tissue) - Math.min(...tissue)).toBeGreaterThan(5);
    for (const loss of [0, 0.1, 1, 3]) {
      const [tone, slow, grain] = ringWeights(loss);
      expect(tone ** 2 / 2 + slow ** 2 + grain ** 2).toBeCloseTo(1, 12);
      if (loss > 0) expect(tone).toBeLessThan(RING_WEIGHTS[0]);
    }
  });

  it('111: a igual haz y aireación, la pérdida distal aumenta con el conectivo y con la frecuencia', () => {
    // B8 y B18. Cambiamos solo la frecuencia en la atenuación interna, sin confundirla con la PSF.
    for (const gas of [0.54, 0.45, 0.35]) {
      const power = (connective: number, mhz: number) => {
        let energy = 0;
        for (let z = 0; z < 200; z += 0.5) {
          const d = trapScan(geom(0, z), { ...quadOf(gas), connective }, gas, 921, 85, 0, mhz / 3.5);
          energy += d.re ** 2 + d.im ** 2;
        }
        return energy;
      };
      const water = power(0, 3.5);
      const mixed = power(0.5, 3.5);
      const tissue = power(1, 3.5);
      expect(water).toBeGreaterThan(mixed);
      expect(mixed).toBeGreaterThan(tissue);
      expect(10 * Math.log10(water / tissue)).toBeGreaterThan(6);
      expect(10 * Math.log10(power(1, 2) / power(1, 6))).toBeGreaterThan(6);
    }
  });

  it('con el pulmón normal no hay nada: ρ = 1, sin campo (la guarda de la pasada B)', () => {
    expect(lungMayOpen(0.8)).toBe(false);
    expect(lungMayOpen(0.6)).toBe(true);
    for (const tau of [-1, 0, 5, 50])
      expect(trapScan(geom(), quadOf(0.8), 0.8, 921, tau)).toMatchObject({ re: 0, im: 0, rho: 1, eta: 0, traps: 0 });
  });

  it('una trampa fina aislada resta reflexión especular y reirradia con la fase y la elongación del deslizamiento', () => {
    const c = trapCell(0, 0, 921, true);
    // Haz estrecho centrado en el acceso, sin tabiques vecinos. Se sigue el mismo punto material del pulmón.
    const g = trapGeometry(c.u, c.z, 0, 1, 1, 0, 0.26, 0.55, 0.55)!;
    const tau = 4;
    const bp = B_LINES.params;
    const eta = (c.size * TP.fineAccessMm2.value) / (2 * Math.PI * g.sigmaPhysMm * g.sigmaElevMm);
    expect(trapScan(g, quadOf(0.5), 0.5, 921, tau).eta).toBe(0);
    expect(trapScan(g, quadOf(0.4), 0.4, 921, tau).eta).toBe(0);
    for (const slide of [0, 6]) {
      const d = trapScan(g, quadOf(0.45), 0.45, 921, tau, slide);
      expect(d.traps).toBe(1);
      expect(d.eta).toBeCloseTo(eta, 12);
      expect(d.rho).toBeCloseTo((1 - eta) * (1 - d.alveolar), 12);
      const tr = tau * (1 + bp.breathStrainPerMm.value * slide);
      const source = ringDown(c.hash, tr, slide, 0, RING_WEIGHTS, true);
      const background = diffuseField(c.u, c.z, tr, 921);
      const amplitude = TRAP_SOURCE * eta * (1 + bp.beamSkirtAmplitude.value) * ringReach(c.hash, tau);
      for (const [i, value] of [d.re, d.im].entries()) {
        const field = amplitude * source[i] + ALVEOLAR_SOURCE * d.alveolar * background[i];
        expect(value).toBeCloseTo(field * Math.exp(-tau / bp.ringDownEfoldMm.value), 10);
      }
    }
  });

  it('η septal crece al perder aire, con su tope; ρ = (1 − η)(1 − ηa) y sobre la pleura solo ρ', () => {
    const etaOf = (gas: number): number => {
      let s = 0;
      for (let z = 0; z < 300; z += 0.7) s += trapScan(geom(0, z), quadOf(gas), gas, 921, -1).eta;
      return s;
    };
    expect(etaOf(0.71)).toBeLessThan(etaOf(0.62));
    expect(etaOf(0.62)).toBeLessThan(etaOf(0.52));
    for (let z = 0; z < 100; z += 0.9) {
      const s = trapScan(geom(0, z), quadOf(0.4), 0.4, 921, -1);
      expect(s.eta).toBeLessThanOrEqual(ETA_MAX);
      expect(s.rho).toBeCloseTo((1 - s.eta) * (1 - s.alveolar), 12);
      expect(s.re).toBe(0);
      expect(s.im).toBe(0);
    }
  });

  it('la pérdida pasa de la escala inicial propia de cada trampa a la tardía común sin saltos ni ganancia', () => {
    const {
      ringDownEfoldMm: { value: L },
      ringTailEfoldMm: { value: tail },
    } = B_LINES.params;
    expect(trapDecay(-1)).toBe(0);
    expect(trapDecay(0)).toBe(1);
    expect(trapDecay(L)).toBeCloseTo(Math.exp(-1), 12);
    expect(earlyPathMm(1.5 * L)).toBeCloseTo(1.375 * L, 12);
    expect(earlyPathMm(3 * L)).toBeCloseTo(1.5 * L, 12);
    for (const h of [1, 123, 98765]) {
      const amp = (t: number) => trapDecay(t) * ringReach(h, earlyPathMm(t));
      for (let t = 1; t <= 200; t++) expect(amp(t)).toBeLessThan(amp(t - 1));
      for (const t of [L, 2 * L]) {
        const step = 0.001;
        const rate = (x: number) => Math.log(amp(x) / amp(x + step)) / step;
        expect(rate(t)).toBeCloseTo(rate(t - step), 5);
      }
      expect(amp(2 * L + tail) / amp(2 * L)).toBeCloseTo(Math.exp(-1), 12);
    }
  });

  it('la caída media de la población de trampas incorpora la dispersión inicial y la transición completa', () => {
    const L = B_LINES.params.ringDownEfoldMm.value;
    // energía media de la señal de una trampa: plana en τ (el moteado de la reverberación)
    const e = (t0: number) => {
      let s = 0;
      for (let k = 0; k < 2000; k++) {
        const v = ringDown(k * 7919 + 1, t0);
        s += v[0] ** 2 + v[1] ** 2;
      }
      return s / 2000;
    };
    expect(e(3) / e(40)).toBeGreaterThan(0.8);
    expect(e(3) / e(40)).toBeLessThan(1.25);
    // una línea con trampas: |campo| a 2L frente a L, de media…
    let num = 0;
    let den = 0;
    for (let u = 0; u < 2400; u += 400)
      for (let z = 0; z < 400; z += 0.6) {
        const a = trapScan(geom(u, z), quadOf(0.6), 0.6, 921, L);
        const b = trapScan(geom(u, z), quadOf(0.6), 0.6, 921, 2 * L);
        den += a.re ** 2 + a.im ** 2;
        num += b.re ** 2 + b.im ** 2;
      }
    // A 2L cada tasa ha contribuido durante la mitad del segundo intervalo. Integración independiente, en energía.
    let mixNum = 0;
    let mixDen = 0;
    for (let i = 0; i < 1000; i++) {
      const k = 1 - (B_LINES.params.ringDownSpread.value * (i + 0.5)) / 1000;
      mixDen += Math.exp(-2 / k);
      mixNum += Math.exp(-3 / k - L / B_LINES.params.ringTailEfoldMm.value);
    }
    expect(Math.sqrt(mixNum / mixDen)).toBeGreaterThan(Math.exp(-1));
    expect(Math.sqrt(num / den)).toBeCloseTo(Math.sqrt(mixNum / mixDen), 1);
  });

  it('la línea B titila con la respiración: la suma de sus caminos cambia al bajar el pulmón, y con el pulmón quieto no', () => {
    // el brillo de una trampa (media de la envolvente de τ 15 a 60 mm, como se mide en la imagen) a lo largo de una inspiración
    // tranquila en la base (0–12 mm): en un clip real, siguiendo la línea, varía un 22 % (coeficiente de variación; es un techo,
    // porque lleva el ruido del vídeo). Sin variación, la línea B es una regla de luz
    const bright = (h: number, slide: number): number => {
      let s = 0;
      for (let tau = 15; tau <= 60; tau += 0.4) s += Math.hypot(...ringDown(h, tau * (1 + 0.004 * slide), slide));
      return s;
    };
    const cv: number[] = [];
    let step = 0;
    for (let k = 0; k < 60; k++) {
      const h = Math.imul(k + 1, 2654435761) >>> 0;
      const v = [...Array(25).keys()].map((i) => bright(h, i / 2));
      const mean = v.reduce((a, b) => a + b, 0) / v.length;
      cv.push(Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) / mean);
      // sin saltos: de un cuadro al siguiente (≈ 0,2 mm a 30 Hz) cambia poco
      step = Math.max(step, Math.abs(bright(h, 6.2) - bright(h, 6)) / mean);
    }
    cv.sort((a, b) => a - b);
    expect(cv[30]).toBeGreaterThan(0.08);
    expect(cv[30]).toBeLessThan(0.25);
    expect(step).toBeLessThan(0.25);
    // la misma trampa con el pulmón en el mismo sitio, la misma señal; y la energía no depende de la fase
    expect(ringDown(77, 30, 5)).toEqual(ringDown(77, 30, 5));
    // decisión 90: cada trampa cae con su longitud, de (1 − ringDownSpread) a 1 vez la de antes, nunca más larga; en la pleura, igual
    const L0 = B_LINES.params.ringDownEfoldMm.value;
    const spread = B_LINES.params.ringDownSpread.value;
    const lengths = Array.from({ length: 2000 }, (_, k) => 1 / (1 / L0 - Math.log(ringReach((k * 2654435761) >>> 0, 40)) / 40));
    expect(Math.min(...lengths)).toBeGreaterThanOrEqual(L0 * (1 - spread) - 1e-9);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(L0 + 1e-9);
    expect(Math.max(...lengths) - Math.min(...lengths)).toBeGreaterThan(0.9 * spread * L0);
    expect(ringReach(77, 0)).toBe(1);
    let e0 = 0;
    let e1 = 0;
    for (let k = 0; k < 3000; k++) {
      const h = Math.imul(k + 1, 2654435761) >>> 0;
      e0 += Math.hypot(...ringDown(h, 20)) ** 2;
      e1 += Math.hypot(...ringDown(h, 20, 7)) ** 2;
    }
    expect(Math.abs(e1 / e0 - 1)).toBeLessThan(0.05);
    // el tiempo entra solo por el descenso del pulmón: `trapScan` sin él es la espiración
    expect(trapScan(geom(0, 3), quadOf(0.5), 0.5, 921, 20, 0)).toEqual(trapScan(geom(0, 3), quadOf(0.5), 0.5, 921, 20));
    expect(trapScan(geom(0, 3), quadOf(0.5), 0.5, 921, 20, 6).re).not.toBe(trapScan(geom(0, 3), quadOf(0.5), 0.5, 921, 20).re);
  });

  it('la línea B es continua en profundidad: la envolvente de una trampa cambia despacio y casi nunca se corta', () => {
    // correlación de la envolvente a 5 mm y fracción de profundidades donde cae a menos de −15 dB de la media (con el paso del
    // moteado eran ≈ 0 y ≈ 3 %, una escalera de trazos)
    let same = 0;
    let energy = 0;
    let dark = 0;
    let n = 0;
    for (let k = 0; k < 400; k++)
      for (let tau = 0; tau < 90; tau += 3) {
        const h = Math.imul(k + 1, 2654435761) >>> 0;
        const a = ringDown(h, tau);
        const b = ringDown(h, tau + 5);
        same += a[0] * b[0] + a[1] * b[1];
        energy += 0.5 * (a[0] ** 2 + a[1] ** 2 + b[0] ** 2 + b[1] ** 2);
        if (a[0] ** 2 + a[1] ** 2 < 2 * 10 ** -1.5) dark++;
        n++;
      }
    // energía media 2 (1 por componente, la de `gaussNode`), repartida entre el tono, la parte lenta y la granulada
    expect(energy / n).toBeGreaterThan(1.86);
    expect(energy / n).toBeLessThan(2.14);
    expect(same / energy).toBeGreaterThan(0.75);
    expect(dark / n).toBeLessThan(0.02);
    // los pesos suman la unidad de energía y la GLSL usa los mismos
    expect(0.5 * RING_WEIGHTS[0] ** 2 + RING_WEIGHTS[1] ** 2 + RING_WEIGHTS[2] ** 2).toBeCloseTo(1, 12);
    expect(DIFFUSE_WEIGHTS.reduce((s, w) => s + w * w, 0)).toBeCloseTo(1, 12);
    expect(B_LINES_GLSL).toContain('BL_RING_W.y * ringScale(h ^ ');
    expect(B_LINES_GLSL).toContain('BL_DIFFUSE_W.x * diffuseScale(u, z, tau / BL_SLOW, seedU ^ ');
  });

  it('la anchura con que se ve una trampa es la de la PSF lateral en la pleura, con el paso de líneas y la celda por cotas', () => {
    const s = lateralSigmaMm(16, 16, CONVEX_BEAM);
    const g = trapGeometry(0, 0, 0, 1, 1, 0, s, 0.5, 1.9)!;
    expect(g.sigmaDrawMm).toBeCloseTo(Math.max(s, 0.3), 12);
    const deep = trapGeometry(0, 0, 0, 1, 1, 0, lateralSigmaMm(16, 60, CONVEX_BEAM), 0.5, 1.9)!;
    expect(deep.sigmaPhysMm).toBeGreaterThan(2 * g.sigmaPhysMm);
    expect(deep.sigmaDrawMm).toBeLessThanOrEqual(0.3 * TP.septalCellMm.value);
    // un plano a lo largo de la normal de la pleura no ve trampas
    expect(trapGeometry(0, 0, 0, 0.01, 0.01, 0, s, 0.5, 1.9)).toBeNull();
  });

  it('la distancia de una trampa al eje del haz es su proyección (Jᵀ): en incidencia oblicua la huella es cos θ más corta', () => {
    for (const th of [0, 0.3, 0.6]) {
      // la dirección lateral de la línea corre sobre la pleura con cos θ (el resto va hacia la normal); la elevacional, por u
      const g = trapGeometry(0, 0, 0, Math.cos(th), 1, 0, 0.3, 0.5, 1.7)!;
      const [dl, de] = trapOffset(g, 0, 2);
      expect(dl).toBeCloseTo(2 * Math.cos(th), 12);
      expect(de).toBeCloseTo(0, 12);
      expect(trapOffset(g, 1.5, 0)[1]).toBeCloseTo(1.5, 12);
    }
    // con el plano girado sobre la pleura, la proyección conserva la distancia (base ortonormal)
    const c = Math.cos(0.5);
    const s = Math.sin(0.5);
    const g = trapGeometry(0, 0, s, c, c, -s, 0.3, 0.5, 1.7)!;
    const [dl, de] = trapOffset(g, 1, 2);
    expect(Math.hypot(dl, de)).toBeCloseTo(Math.hypot(1, 2), 12);
  });

  it('η satura en ETA_MAX cuando las trampas cubren todo el haz, y ρ lo lleva', () => {
    // haz fino (κ0 = 1) sobre un pulmón con todos los tabiques abiertos: alguna línea suma Σκw > ETA_MAX
    let capped = 0;
    for (let z = 0; z < 400; z += 0.25) {
      const g = trapGeometry(0.3, z, 0, 1, 1, 0, 0.05, 3, 1.7)!;
      const r = trapScan(g, quadOf(0.5), 0.5, 921, -1);
      expect(r.eta).toBeLessThanOrEqual(ETA_MAX);
      if (r.eta === ETA_MAX) {
        capped++;
        expect(r.rho).toBeCloseTo((1 - ETA_MAX) * (1 - r.alveolar), 12);
      }
    }
    expect(capped).toBeGreaterThan(0);
    // y el tope deja pasar casi todo el haz a las trampas (con 0,6 la línea A sobreviviría en la columna de una trampa grande)
    expect(ETA_MAX).toBeGreaterThan(0.9);
  });

  it('los pesos entre nodos conservan la energía: el campo no deja bandas a cada paso de su retícula', () => {
    for (let t = 0; t <= 1; t += 0.05) {
      const [a, b] = nodeWeights(t);
      expect(a * a + b * b).toBeCloseTo(1, 12);
    }
    const phase = (f: number) => {
      let e = 0;
      for (let k = 0; k < 3000; k++) {
        const v = ringDown((k * 2654435761) >>> 0, ((k % 50) + f) * RING_LATTICE_MM);
        e += v[0] ** 2 + v[1] ** 2;
      }
      return e;
    };
    expect(Math.abs(10 * Math.log10(phase(0.5) / phase(0)))).toBeLessThan(0.5);
    let e0 = 0;
    let e1 = 0;
    for (let k = 0; k < 2000; k++) {
      const a = diffuseField(k * 1.37, k * 0.71, (k % 40) * RING_LATTICE_MM, 921);
      const b = diffuseField(k * 1.37, k * 0.71, ((k % 40) + 0.5) * RING_LATTICE_MM, 921);
      e0 += a[0] ** 2 + a[1] ** 2;
      e1 += b[0] ** 2 + b[1] ** 2;
    }
    expect(Math.abs(10 * Math.log10(e1 / e0))).toBeLessThan(0.5);
  });

  it('la pasada B y la consulta de puntos llevan el gemelo GLSL, y la serie de la mirada 0 multiplica χ por ρ', () => {
    for (const src of [FRAG_RAWFIELD, FRAG_QUERY]) {
      expect(src).toContain('vec4 bLineField(vec3 m, vec3 dir, float D, float tau)');
      expect(src).toContain('uint pcgHash(uint v)');
      expect(src).toContain('uniform float uIfaceK0;');
      expect(src).toContain('q.connective = mix(mix(a.z, b.z, dx), mix(c.z, d.z, dx), y - float(i)) * (1.0 - max(0.0, s));');
    }
    // decisión 62: por los factores de la superficie del aire (1 en la pleura sin lesiones, lungSurface.ts)
    expect(FRAG_RAWFIELD).toContain('float chi = pleuraCoherence(cosI) * bl.z * surf.x;');
    expect(FRAG_RAWFIELD).toContain('air += bl.xy * (tD * surf.z);');
    // las expresiones de la GLSL que el gemelo TS replica (una mutación en una sola de las dos la atrapa la e2e; estas, aquí)
    for (const line of [
      'if (fine && (lo - margin >= SP_SEPTAL.y || hi + margin <= SP_FINE.y)) break;',
      'for (int di = 0; di < 4; di++)',
      'for (int dj = 0; dj < 4; dj++)',
      'fine ? fineOpenFraction(gas) : septalOpenFraction(gas)',
      'float kappa0 = min(1.0, BL_ACCESS[population] / (6.2831853 * sPhys * sElev));',
      'float slide = lungGlideMm(m);',
      'float zc = m.z + slide;',
      'float tr = tau * (1.0 + BL_STRAIN * slide);',
      `const float BL_TAIL = ${glslFloat(B_LINES.params.ringTailEfoldMm.value)};`,
      'float ramp = clamp(tau - BL_PARAMS.x, 0.0, BL_PARAMS.x);',
      'float early = min(tau, 2.0 * BL_PARAMS.x) - 0.5 * ramp * ramp / BL_PARAMS.x;',
      `float material = q.connective * uIfaceK0 * ${glslFloat(CONVEX_BEAM.lambdaMm / (2 * Math.PI))};`,
      'float lateInTissue = material * (tau - early);',
      'float loss = lateInTissue * BL_CONNECTIVE.x;',
      'vec2 weights = ringWeights(loss);',
      'float skirt = exp(-0.5 * dl * dl / (sK * sK) * ((tau - early) / BL_TAIL + loss));',
      'f += kappa0 * c.w * (w + ws * skirt) * ringReach(h, early, lateInTissue) * ringDown(h, tr, slide, dl, weights, fine, spread * ex * ex, axis);',
      'vec2 axis = normalize(k.xy);',
      'float side = dot(escapeDir, axis)',
      'float bias = side * extent * (tau / (tau + BL_SLOW)) * lateral;',
      'return sqrt(1.0 + bias) * (w.x * vec2(cos(a), sin(a))',
      'tau / BL_SLOW + bias + offset.x',
      'float decay = tau >= 0.0 ? exp(-early / BL_PARAMS.x - (tau - early) / BL_TAIL - loss) : 0.0;',
      `const float BL_STRAIN = ${glslFloat(B_LINES.params.breathStrainPerMm.value)};`,
      `+ s * (${glslFloat(Math.PI / B_LINES.params.ringBeatMm.value)} + float(h >> 16) * ${glslFloat((2 * Math.PI) / (65536 * B_LINES.params.ringBeatMm.value))});`,
      'f += BL_PARAMS.z * alv * exp(-tau / BL_PARAMS.x - loss - material * alv * BL_CONNECTIVE.y) * diffuseField(u, zc, tr, seedU);',
      'float dl = k.x * d.x + k.y * d.y;',
      'float de = k.z * d.x + k.w * d.y;',
      'vec4 k = vec4(uL, lat.z, uE, uElev.z);',
      'float sPhys = lateralSigmaMm(D);',
      `eta = min(eta, ${glslFloat(ETA_MAX)});`,
      'return vec4(f, (1.0 - eta) * (1.0 - alv), traps);',
      'float sElev = elevSigma(D) * 0.70710678;',
      'eta += kw;',
    ])
      expect(FRAG_RAWFIELD, line).toContain(line);
    // y nada las pisa después: en el cuerpo de bLineField, k, sElev, sPhys y kappa0 se asignan una sola vez y η solo se acumula
    // y se acota (una mutación que conserve el texto y reasigne debajo la atrapa esto; la e2e, la que cambie la cuenta)
    const body = FRAG_RAWFIELD.slice(FRAG_RAWFIELD.indexOf('vec4 bLineField('));
    const fn = body.slice(0, body.indexOf('\n}\n') + 2);
    // todas las variables locales (no solo las fijadas arriba: también dl, de, w, kw…) se asignan una sola vez; los acumuladores
    // (η, f, traps) solo como se espera
    const assigns = (v: string) => fn.match(new RegExp(`(?<![\\w.])${v}(?:\\.[xyzw]+)?\\s*[-+*/]?=(?!=)`, 'g')) ?? [];
    const declared = [...fn.matchAll(/\b(?:float|int|uint|bool|vec[234])\s+(\w+)\s*=/g)].map((m) => m[1]);
    const accumulators = ['eta', 'f', 'traps'];
    expect(declared).toEqual(expect.arrayContaining(['k', 'sElev', 'sPhys', 'kappa0', 'alv', 'zc', 'u', 'dl', 'de', 'w', 'kw']));
    for (const v of declared.filter((x) => !accumulators.includes(x))) expect(assigns(v).length, v).toBe(1);
    expect(assigns('eta')).toEqual(['eta =', 'eta +=', 'eta =']);
  });
});

it('200: solo la cola fuera del eje pierde contribución periférica con el retardo y el conectivo', () => {
  const late = B_LINES.params.ringTailEfoldMm.value;
  expect(lateSkirt(0, 2, late, 1)).toBe(1);
  expect(lateSkirt(4, 2, 0, 0)).toBe(1);
  expect(lateSkirt(2, 2, late, 0)).toBeCloseTo(Math.exp(-0.5), 12);
  expect(lateSkirt(-2, 2, late, 0)).toBe(lateSkirt(2, 2, late, 0));
  expect(lateSkirt(2, 2, late, 1)).toBeLessThan(lateSkirt(2, 2, late, 0));
});

it('220: la asimetría del escape conserva la potencia del perfil por pares y se anula al inicio', () => {
  const signs = new Set<number>();
  for (let h = 0; h < 64; h++) {
    for (const mm of [0, 1, 24, 72, 160]) {
      const a = escapeBias(h, mm, 0.6, 0.3),
        b = escapeBias(h, mm, -0.6, 0.3);
      expect(Math.sqrt(1 + a) ** 2 + Math.sqrt(1 + b) ** 2).toBeCloseTo(2, 12);
      expect(Math.abs(a)).toBeLessThan(0.3);
      for (const [u, z] of [
        [0, 1],
        [1, 0],
        [0.8, -0.44],
      ]) {
        expect(escapeBias(h, mm, 0.6, 0.3, u, z)).toBeCloseTo(escapeBias(h, mm, -0.6, 0.3, -u, -z), 12);
      }
      expect(Math.abs(escapeBias(h, mm, 0.6, 0))).toBe(0);
      expect(Math.abs(escapeBias(h, mm, 0, 0.3))).toBe(0);
      if (mm === 0) expect(Math.abs(a)).toBe(0);
      else signs.add(Math.sign(a));
    }
  }
  expect(signs).toEqual(new Set([-1, 1]));
});

it('221: las envolventes lentas se separan con el retardo en accesos extensos y conservan potencia media', () => {
  const stats = (tau: number, point: boolean) => {
    let dot = 0,
      p = 0,
      q = 0;
    for (let i = 0; i < 4096; i++) {
      const f = (dl: number) => ringDown(Math.imul(i, 2654435761) >>> 0, tau, 0, dl, [0, 1, 0], point);
      const [x, y] = f(0.6),
        [u, v] = f(-0.6);
      dot += x * u + y * v;
      p += x * x + y * y;
      q += u * u + v * v;
    }
    return { corr: dot / Math.sqrt(p * q), energy: (p + q) / 16384 };
  };
  expect(stats(0, false).corr).toBeCloseTo(1, 12);
  expect(stats(72, true).corr).toBeCloseTo(1, 12);
  const late = stats(72, false);
  expect(late.corr).toBeLessThan(0.995);
  expect(late.corr).toBeGreaterThan(0.85);
  expect(Math.abs(late.energy - 1)).toBeLessThan(0.06);
});

it('220: la potencia relativa emitida por una sola trampa se conserva al invertir la sonda', () => {
  const c = trapCell(0, 0, 22);
  const tau = 72;
  const power = (side: number, rotation: number) => {
    const g = trapGeometry(c.u, c.z - side * 0.6, 0, rotation, rotation, 0, 0.26, 0.55, 0.3)!;
    const d = trapScan(g, quadOf(0.5), 0.5, 22, tau);
    expect(d.traps).toBe(1);
    expect(d.alveolar).toBe(0);
    const dl = side * rotation * 0.6;
    const bias = escapeBias(c.hash, tau, dl, trapSigmaMm(c.hash, 1) - 1, 0, rotation);
    const [x, y] = ringDown(c.hash, tau, 0, dl, RING_WEIGHTS, false, bias);
    return { power: (d.re ** 2 + d.im ** 2) / (x * x + y * y), bias };
  };
  const a = power(1, 1),
    b = power(-1, 1);
  expect(Math.abs(a.bias)).toBeGreaterThan(0.05);
  expect(a.power / b.power).toBeCloseTo((1 + a.bias) / (1 + b.bias), 9);
  expect(power(1, -1).power / a.power).toBeCloseTo(1, 9);
});
