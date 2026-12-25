import { describe, expect, it } from 'vitest';
import { BRONCHOGRAM, bronchialAdvanceMm, bronchialAir, bronchogramAt } from '../anatomy/organs/bronchogram';
import {
  BRONCHI_BASE,
  BRONCHI_TEXELS,
  LUNG_FILL,
  lungFillAt,
  pleuralFluidMm,
  sulcusFluidMm,
  sulcusWeights,
} from '../anatomy/organs/lungFill';
import { lungBorderAt } from '../anatomy/organs/lungBorder';
import { LUNG_FILL_BAKE } from '../anatomy/organs/lungFillBake';
import { wallArc } from '../anatomy/organs/wall';
import { BASELINE_INSTANT, type AnatomyScene } from '../anatomy/scene';
import { Tissue } from '../anatomy/tissues';
import { HeartFailureModel } from '../app/heartFailure';
import type { Simulator } from '../app/simulator';
import type { Vec3 } from '../core/vec3';
import { SUBPLEURAL_AERATION, SUBPLEURAL_NODES, subpleuralNode } from '../physiology/lungAeration';
import { LUNG_LESIONS, composeAeration, obliqueFissureMm, regionDistanceMm } from '../physiology/lesionAeration';
import { hasLesions, validateLesions, type LungLesions } from '../physiology/lungLesions';
import { clonePatient, defaultPatient } from '../physiology/patientState';
import { clampPose, defaultPose, type ProbePose } from '../probe/probe';
import {
  LUNG_SURFACE,
  SURFACE_EDGE_MM,
  readSurfaceHit,
  shardLight,
  seriesIncidence,
  shredTrapPoint,
  surfaceDelta,
  surfaceGains,
} from '../ultrasound/lungSurface';
import { FRAG_RAWFIELD, FRAG_RAWFIELD_STEERED, FRAG_TRANS_HITS } from '../ultrasound/shaders/passes.glsl';
import { segmentDb, transmissionHitsLine, type HitsLine } from '../ultrasound/transmission';
import { EFFUSION, FIBROSIS, LOBAR, SUBPLEURAL, lesionScene, pleuralPoint, rayAt, sceneQuery } from './support/lesionScene';

/**
 * Las lesiones del pulmón (obra «motor de imagen»): el estado del paciente (`physiology/lungLesions.ts`), dónde quedan el líquido y el
 * pulmón sin aire (`anatomy/organs/lungFill.ts`), los bronquios con aire (`bronchogram.ts`) y la superficie del aire que encuentra cada
 * línea (`ultrasound/lungSurface.ts`). La igualdad con la GPU, en `e2e/lesiones.spec.ts`.
 */
const INSPIRED = { ...BASELINE_INSTANT, diaphragmCaudalMm: BRONCHOGRAM.params.quietCaudalMm.value };
const inspired = { ...LOBAR.consolidations![0] };

/** Generador congruencial: puntos repetibles. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

const hits = (scene: AnatomyScene, u: number, z: number, instant = BASELINE_INSTANT): HitsLine => {
  const { origin, dir } = rayAt(scene, u, z);
  return transmissionHitsLine(sceneQuery(scene, instant), origin, dir, 120, 160, (t, step) => segmentDb(t, step, 3));
};

const wallMmAt = (scene: AnatomyScene, u: number, z: number): number => {
  const { origin, dir } = rayAt(scene, u, z);
  let r = 0;
  while (scene.insideWallMm([origin[0] + dir[0] * r, origin[1] + dir[1] * r, origin[2] + dir[2] * r]) < 0) r += 0.05;
  return r;
};

describe('el estado del paciente', () => {
  it('son datos: viajan con el JSON del paciente y se validan con él', () => {
    const p = defaultPatient();
    p.lesions = { ...LOBAR, ...EFFUSION, ...FIBROSIS };
    expect(clonePatient(p).lesions).toEqual(p.lesions);
    expect(hasLesions(undefined)).toBe(false);
    expect(hasLesions({})).toBe(false);
    expect(hasLesions({ effusion: { rightMl: 0, leftMl: 0 } })).toBe(false);
    expect(hasLesions(SUBPLEURAL)).toBe(true);
    for (const [bad, why] of [
      [{ consolidations: [{ ...inspired, u: 500 }] }, /consolidations\[0\]\.u/],
      [{ consolidations: [{ ...inspired, thicknessMm: 0 }] }, /thicknessMm/],
      [{ consolidations: [{ ...inspired, bronchialAir: 1.2 }] }, /bronchialAir/],
      [{ effusion: { rightMl: -1, leftMl: 0 } }, /rightMl/],
      [{ effusion: { rightMl: NaN, leftMl: 0 } }, /rightMl/],
      [{ fibrosis: [{ ...FIBROSIS.fibrosis![0], severity: 2 }] }, /severity/],
    ] as [LungLesions, RegExp][])
      expect(() => validateLesions(bad), JSON.stringify(bad)).toThrow(why);
  });

  it('composeAeration: el gas de las lesiones sobre el del agua, sin escribir en ella, y local', () => {
    const water = { gas: new Array<number>(SUBPLEURAL_NODES).fill(0.6) };
    expect(composeAeration(water, undefined)).toBe(water);
    expect(composeAeration(undefined, undefined)).toBeUndefined();
    expect(composeAeration(water, EFFUSION)).toBe(water);
    const before = [...water.gas];
    const got = composeAeration(water, LOBAR)!;
    expect(water.gas).toEqual(before);
    const c = LOBAR.consolidations![0];
    let halo = 0;
    for (let i = 0; i < SUBPLEURAL_NODES; i++) {
      const { u, z } = subpleuralNode(i);
      const d = regionDistanceMm(c, u, z);
      expect(got.gas[i]).toBeLessThanOrEqual(water.gas[i]);
      if (d <= 0) expect(got.gas[i]).toBeCloseTo(LUNG_LESIONS.params.haloGasFraction.value, 12);
      if (d >= LUNG_LESIONS.params.haloWidthMm.value) expect(got.gas[i]).toBe(water.gas[i]);
      if (got.gas[i] < water.gas[i]) halo++;
    }
    // el halo rodea la lesión: no es el pulmón entero
    expect(halo).toBeGreaterThan(5);
    expect(halo).toBeLessThan(SUBPLEURAL_NODES / 2);
    // sin agua, el pulmón normal fuera del halo
    expect(Math.max(...composeAeration(undefined, LOBAR)!.gas)).toBe(SUBPLEURAL_AERATION.params.normalGasFraction.value);
  });

  it('el modelo de insuficiencia cardiaca mueve el agua sin borrar las lesiones', () => {
    const patient = defaultPatient();
    patient.lesions = LOBAR;
    const scene = lesionScene(LOBAR);
    const sim = {
      patient,
      scene,
      pose: defaultPose(),
      setPose(p: ProbePose) {
        sim.pose = clampPose(p, 'supine');
      },
    };
    const m = new HeartFailureModel(() => sim as unknown as Simulator);
    const node = (u: number, z: number): number => {
      let best = 0;
      let d = Infinity;
      for (let i = 0; i < SUBPLEURAL_NODES; i++) {
        const n = subpleuralNode(i);
        const e = Math.hypot(n.u - u, n.z - z);
        if (e < d) [d, best] = [e, i];
      }
      return best;
    };
    const inLesion = node(-300, 5);
    const far = node(218, 40);
    m.setInput({ control: { kind: 'pcwp', mmHg: 10 }, phenotype: 'hfpef', rapMmHg: 6 }, true);
    const dry = [...scene.subpleural.table];
    expect(patient.lesions).toBe(LOBAR);
    m.setInput({ control: { kind: 'pcwp', mmHg: 30 }, phenotype: 'hfpef', rapMmHg: 6 }, true);
    const wet = [...scene.subpleural.table];
    // en la lesión manda su gas; lejos, el del agua, que cambia
    const stride = dry.length / Math.ceil(dry.length / 4);
    expect(dry[inLesion * stride]).toBeLessThanOrEqual(LUNG_LESIONS.params.haloGasFraction.value + 1e-6);
    expect(wet[far * stride]).toBeLessThan(dry[far * stride] - 0.05);
    m.setInput({ control: { kind: 'pcwp', mmHg: 10 }, phenotype: 'hfpef', rapMmHg: 6 }, true);
    expect(scene.subpleural.table[inLesion * stride]).toBeCloseTo(dry[inLesion * stride], 6);
  });
});

describe('sin lesiones, la anatomía de siempre', () => {
  it('ninguna lesión, un objeto vacío y un derrame de 0 mL clasifican igual en todo el tórax', () => {
    const base = lesionScene();
    const others = [lesionScene({}), lesionScene({ effusion: { rightMl: 0, leftMl: 0 }, consolidations: [], fibrosis: [] })];
    const rnd = lcg(5);
    let lung = 0;
    for (let k = 0; k < 4000; k++) {
      const m: Vec3 = [340 * (rnd() - 0.5), 240 * (rnd() - 0.5), -80 + 260 * rnd()];
      const c = base.classify(m, INSPIRED);
      if (c.tissue === Tissue.Lung) lung++;
      expect([Tissue.PleuralFluid, Tissue.AirlessLung]).not.toContain(c.tissue);
      for (const s of others) expect(s.classify(m, INSPIRED)).toEqual(c);
    }
    expect(lung).toBeGreaterThan(500);
    for (const s of [base, ...others]) {
      const f = s.lungFill.fill;
      expect([f.maxAirless, f.maxFluid, f.maxRough]).toEqual([0, 0, 0]);
    }
  });

  it('poner y quitar una lesión: la escena la compara por referencia y vuelve a la de antes', () => {
    const s = lesionScene();
    const p = defaultPatient();
    expect(s.syncLungLesions(p)).toBe(false);
    p.lesions = LOBAR;
    expect(s.syncLungLesions(p)).toBe(true);
    expect(s.syncLungLesions(p)).toBe(false);
    const inLesion = pleuralPoint(s, -300, 5, 12);
    expect(s.classify(inLesion, BASELINE_INSTANT).tissue).toBe(Tissue.AirlessLung);
    // la postura solo mueve el líquido
    p.position = 'sitting';
    expect(s.syncLungLesions(p)).toBe(false);
    p.lesions = undefined;
    expect(s.syncLungLesions(p)).toBe(true);
    expect(s.classify(inLesion, BASELINE_INSTANT).tissue).toBe(Tissue.Lung);
  });
});

describe('la distancia a la frontera sigue siendo una cota', () => {
  // el moteado de la rebanada confía en ella: dar un paso menor no cambia de tejido. Con margen del 25 %: la profundidad bajo la pared
  // es radial y crece hasta 1,25 mm por mm. La vértebra, que el pulmón sano tampoco cuenta en su cota, aparte
  it.each([
    ['consolidación lobar', LOBAR, 'supine'],
    ['derrame y atelectasia', { consolidations: LOBAR.consolidations, effusion: { rightMl: 800, leftMl: 300 } }, 'sitting'],
    ['derrame supino', EFFUSION, 'supine'],
    ['fibrosis', FIBROSIS, 'supine'],
  ] as [string, LungLesions, 'supine' | 'sitting'][])('%s', (_, lesions, position) => {
    const s = lesionScene(lesions, position);
    const rnd = lcg(11);
    let seen = 0;
    let bad = 0;
    let worst = '';
    for (let k = 0; k < 6000; k++) {
      const m = pleuralPoint(s, -420 + 420 * rnd(), -60 + 180 * rnd(), 70 * rnd() ** 1.5);
      const cal = k % 2 ? BASELINE_INSTANT : INSPIRED;
      const c = s.classify(m, cal);
      if (c.tissue !== Tissue.PleuralFluid && c.tissue !== Tissue.AirlessLung && c.tissue !== Tissue.Lung) continue;
      if (!(c.boundaryDistance > 0.2)) continue;
      const d: Vec3 = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5];
      const L = (0.75 * Math.min(c.boundaryDistance, 12)) / Math.hypot(...d);
      const q: Vec3 = [m[0] + d[0] * L, m[1] + d[1] * L, m[2] + d[2] * L];
      seen++;
      const t = s.classify(q, cal).tissue;
      if (t !== c.tissue && t !== Tissue.Vertebra) {
        bad++;
        worst ||= `${Tissue[c.tissue]} → ${Tissue[t]} a ${L.toFixed(2)} mm de cota en ${m.map((x) => x.toFixed(1)).join()}`;
      }
    }
    expect(seen).toBeGreaterThan(1500);
    expect(bad / seen, worst).toBeLessThan(0.001);
  });
});

describe('la consolidación', () => {
  const scene = lesionScene(LOBAR);
  const f = scene.lungFill.fill;
  const G = LUNG_FILL_BAKE.params;

  it('la línea acaba en la frontera profunda (tipo 1), sin pleura aireada ni espejo, y vuelve a la pleura fuera de la lesión', () => {
    for (const [u, z] of [
      [-262, 20],
      [-300, 25],
      [-330, 20],
    ]) {
      const h = hits(scene, u, z);
      const wall = wallMmAt(scene, u, z);
      expect(h.pleura?.kind, `${u}, ${z}`).toBe(1);
      expect(h.pleura!.dz).toBe(SURFACE_EDGE_MM);
      expect(h.pleura!.D - wall, `${u}, ${z}`).toBeGreaterThan(20);
      expect(h.pleura!.D - wall, `${u}, ${z}`).toBeLessThan(70);
      expect(h.mirrorSeg, `${u}, ${z}`).toBe(-1);
      expect(h.gasSeg, `${u}, ${z}`).toBe(-1);
      // sin la lesión, esa misma línea es la pleura con el pulmón pegado
      expect(hits(lesionScene(), u, z).pleura?.kind).toBe(3);
    }
    // pegada al diafragma, sin aire detrás: ni superficie ni espejo
    const base = hits(scene, -300, 5);
    expect(base.pleura).toBeNull();
    expect(base.mirrorSeg).toBe(-1);
    const away = hits(scene, -98, 60);
    expect(away.pleura?.kind).toBe(3);
    expect(away.pleura!.D).toBeCloseTo(wallMmAt(scene, -98, 60), 0);
  });

  it('la cisura oblicua la corta: nada por encima de ella en una consolidación del lóbulo inferior', () => {
    let below = 0;
    for (let u = -395; u <= -205; u += 5)
      for (let z = -50; z <= 70; z += 5) {
        const h = lungFillAt(f, u, z)[0];
        // la celda que decide el contorno mide `lobuleMm`: la tabla interpola 2,5 mm más
        if (obliqueFissureMm(u, z) > 5) expect(h, `${u}, ${z}`).toBe(0);
        else if (h > 0) below++;
      }
    expect(below).toBeGreaterThan(200);
  });

  it('borde profundo en escalones de 5–12 mm, no paralelo a la pleura, con focos discontinuos', () => {
    const steps: number[] = [];
    const glows: number[] = [];
    for (let z = -25; z <= 25; z += 5)
      for (let u0 = -340; u0 <= -270; u0 += 14) {
        const w: number[] = [];
        for (let u = u0; u < u0 + 14; u += 1) {
          const [h, g] = lungFillAt(f, u, z);
          if (obliqueFissureMm(u, z) > -6) continue;
          w.push(h);
          glows.push(g);
        }
        if (w.length > 10) steps.push(Math.max(...w) - Math.min(...w));
      }
    steps.sort((a, b) => a - b);
    // la diferencia de espesor dentro de 14 mm de pleura: la mediana, un escalón
    const median = steps[steps.length >> 1];
    expect(median).toBeGreaterThan(5);
    expect(median).toBeLessThan(14);
    // nunca una línea lisa: en casi ningún tramo el borde sigue a la pleura a ± 1 mm
    expect(steps.filter((x) => x < 2).length / steps.length).toBeLessThan(0.05);
    // focos: una parte del borde brilla y otra casi nada
    const bright = glows.filter((g) => g > 0.3).length / glows.length;
    const dark = glows.filter((g) => g < 0.1).length / glows.length;
    expect(bright).toBeGreaterThan(0.1);
    expect(bright).toBeLessThan(0.5);
    expect(dark).toBeGreaterThan(0.25);
  });

  it('los jirones: el eco se enciende y se apaga cada pocos milímetros, también en una frontera empinada (solo cambia la hondura)', () => {
    // a lo largo de la pleura y en hondura: los tramos encendidos y apagados, en mm
    const runs = (at: (x: number) => number): { lit: number; dark: number; longest: number } => {
      let lit = 0;
      let dark = 0;
      let run = 0;
      let longest = 0;
      const N = 4000;
      for (let i = 0; i < N; i++) {
        const v = at(i * 0.1);
        if (v > 1) lit++;
        if (v < 0.2) dark++;
        run = v >= 0.2 ? run + 0.1 : 0;
        longest = Math.max(longest, run);
      }
      return { lit: lit / N, dark: dark / N, longest };
    };
    for (const r of [
      runs((x) => shardLight(-300 + x / 4, 5, 40)),
      runs((x) => shardLight(-300, -40 + x / 4, 40)),
      runs((x) => shardLight(-300, 5, x)),
    ]) {
      const tag = JSON.stringify(r);
      expect(r.lit, tag).toBeGreaterThan(0.15);
      expect(r.dark, tag).toBeGreaterThan(0.2);
    }
    // en hondura, ningún tramo seguido de más de 2 cm
    expect(runs((x) => shardLight(-300, 5, x)).longest).toBeLessThan(20);
  });

  it('la frontera no tiene imagen especular (sin líneas A), y bajo sus focos nace un haz; la pleura pegada, como siempre', () => {
    expect(surfaceGains(3, 0, 0)).toEqual({ coherence: 1, line: 1, beam: 1 });
    expect(surfaceGains(1, 1.2, 0).coherence).toBe(0);
    expect(surfaceGains(1, 0, 0).line).toBe(0);
    expect(surfaceGains(1, 1, 0).beam).toBeGreaterThan(1.5);
    expect(surfaceGains(1, 0, 0).beam).toBeLessThan(0.15);
    // bajo el líquido la pleura visceral es lisa: refleja si mira a la sonda
    expect(surfaceGains(2, 0, 0, 1).coherence).toBe(1);
    expect(surfaceGains(2, 0, 0, Math.cos(0.35)).coherence).toBeLessThan(0.3);
  });

  it('broncograma: ningún foco en los primeros 5 mm bajo la pleura, y una parte pequeña del resto', () => {
    const near = { on: 0, n: 0 };
    const deep = { on: 0, n: 0 };
    for (const caudal of [0, 15])
      for (let u = -350; u <= -240; u += 3)
        for (let z = -30; z <= 40; z += 3)
          for (let d = 0.5; d < 45; d += 1.5) {
            const m = pleuralPoint(scene, u, z, d);
            if (scene.classify(m, BASELINE_INSTANT).tissue !== Tissue.AirlessLung) continue;
            const g = bronchogramAt(f, m, wallArc(m, scene.torso), [0, 0, 1], caudal);
            const b = d <= 5 ? near : deep;
            b.n++;
            if (g > 0.3) b.on++;
          }
    expect(near.n).toBeGreaterThan(2000);
    expect(near.on).toBe(0);
    expect(deep.on / deep.n).toBeGreaterThan(0.02);
    expect(deep.on / deep.n).toBeLessThan(0.2);
    // la atelectasia obstructiva no lo tiene
    const plug = lesionScene({ consolidations: [{ ...LOBAR.consolidations![0], bronchialAir: 0 }] }).lungFill.fill;
    expect(plug.data.subarray(BRONCHI_BASE * 4, (BRONCHI_BASE + BRONCHI_TEXELS) * 4).every((x) => x === 0)).toBe(true);
  });

  it('bronquios de 0,6–3 mm de ancho y trazos de 1–7,4 mm', () => {
    const seen = new Map<string, number>();
    for (let i = 0; i < BRONCHI_TEXELS / 2; i++) {
      const o = (BRONCHI_BASE + 2 * i) * 4;
      if (f.data[o + 3] > 0) seen.set(f.data.subarray(o, o + 8).join(), f.data[o + 3]);
    }
    expect(seen.size).toBeGreaterThan(40);
    for (const r of seen.values()) {
      expect(2 * r).toBeGreaterThanOrEqual(0.6);
      expect(2 * r).toBeLessThanOrEqual(3);
    }
    // los tramos con aire a lo largo de un camino
    const runs: number[] = [];
    let start = NaN;
    for (let s = 0; s < 4000; s += 0.05) {
      const on = bronchialAir(s, LUNG_LESIONS.params.bronchialAirFraction.value) > 0.5;
      if (on && Number.isNaN(start)) start = s;
      if (!on && !Number.isNaN(start)) {
        runs.push(s - start);
        start = NaN;
      }
    }
    expect(runs.length).toBeGreaterThan(200);
    expect(Math.min(...runs)).toBeGreaterThan(1);
    // dos celdas seguidas pueden tocarse
    expect(runs.filter((x) => x > 7.6).length / runs.length).toBeLessThan(0.05);
  });

  it('broncograma dinámico: al inspirar el aire avanza más de 1 mm hacia la periferia (Lichtenstein 2009)', () => {
    const quiet = bronchialAdvanceMm(BRONCHOGRAM.params.quietCaudalMm.value);
    expect(bronchialAdvanceMm(0)).toBe(0);
    expect(quiet).toBeGreaterThan(1);
    expect(bronchialAdvanceMm(80)).toBe(BRONCHOGRAM.params.maxAdvanceMm.value);
    // a lo largo de un bronquio (A, la punta periférica; B, el hilio), el patrón de la inspiración es el de la espiración
    // corrido hacia A
    let best = 0;
    let bestLag = 0;
    const lagOf = (o: number, lag: number): number => {
      const a: Vec3 = [f.data[o], f.data[o + 1], f.data[o + 2]];
      const d: Vec3 = [f.data[o + 4] - a[0], f.data[o + 5] - a[1], f.data[o + 6] - a[2]];
      const L = Math.hypot(...d);
      let s = 0;
      for (let t = 5; t < L - 5; t += 0.5) {
        const at = (x: number, caudal: number): number => {
          const q: Vec3 = [a[0] + (d[0] * x) / L, a[1] + (d[1] * x) / L, a[2] + (d[2] * x) / L];
          return bronchogramAt(f, q, wallArc(q, scene.torso), [0, 0, 1], caudal);
        };
        s += at(t, 15) > 0.5 && at(t + lag, 0) > 0.5 ? 1 : 0;
      }
      return s;
    };
    const used = [...Array(BRONCHI_TEXELS / 2).keys()].map((i) => (BRONCHI_BASE + 2 * i) * 4).filter((o) => f.data[o + 3] > 0);
    for (let lag = -6; lag <= 6; lag += 0.5) {
      let s = 0;
      for (let k = 0; k < used.length; k += 9) s += lagOf(used[k], lag);
      if (s > best) [best, bestLag] = [s, lag];
    }
    expect(best).toBeGreaterThan(50);
    expect(Math.abs(bestLag - quiet)).toBeLessThanOrEqual(0.5);
  });

  it('va anclada al pulmón: baja con él al inspirar', () => {
    // el borde de arriba de una lesión alta, en espiración y con el diafragma 15 mm más bajo
    const s = lesionScene({ consolidations: [{ u: -262, z: 30, radiusUMm: 40, radiusZMm: 20, thicknessMm: 20 }] });
    const top = (cal: typeof BASELINE_INSTANT): number => {
      for (let z = 80; z > 0; z -= 0.5) if (s.classify(pleuralPoint(s, -262, z, 3), cal).tissue === Tissue.AirlessLung) return z;
      return NaN;
    };
    const down = top(BASELINE_INSTANT) - top(INSPIRED);
    expect(down).toBeGreaterThan(3);
    expect(down).toBeLessThanOrEqual(15.5);
  });

  it('el borde de la tabla no supera la pendiente de su cota', () => {
    let steepest = 0;
    for (let u = -400; u < -200; u += 2.5)
      for (let z = -60; z < 70; z += 2.5) {
        const h = lungFillAt(f, u, z)[0];
        const a = lungFillAt(f, u + 2.5, z)[0];
        const b = lungFillAt(f, u, z + 2.5)[0];
        // solo dentro: la caída a cero del contorno la marca la rejilla
        if (h > 0 && a > 0) steepest = Math.max(steepest, Math.abs(a - h) / 2.5);
        if (h > 0 && b > 0) steepest = Math.max(steepest, Math.abs(b - h) / 2.5);
      }
    expect(steepest).toBeLessThanOrEqual(2.4 + 1e-6);
    expect(G.borderStepMm.value).toBeGreaterThanOrEqual(5);
  });
});

describe('el derrame', () => {
  /** Separación máxima de las pleuras en la base posterolateral (mm), en espiración. */
  const separation = (ml: number): number => {
    const s = lesionScene({ effusion: { rightMl: ml, leftMl: 0 } });
    let best = 0;
    for (let u = -400; u <= -240; u += 10)
      for (let z = -20; z <= 60; z += 10) best = Math.max(best, pleuralFluidMm(s.lungFill.fill, pleuralPoint(s, u, z, 0), 0));
    return best;
  };

  it('en supino, el volumen sigue la regla de Balik, V (mL) ≈ 20 · separación (mm): a 158 mL, su error medio, o al 25 %', () => {
    for (const ml of [250, 500, 750, 1000]) expect(Math.abs(20 * separation(ml) - ml), `${ml} mL`).toBeLessThan(Math.max(158, 0.25 * ml));
    expect(separation(250)).toBeLessThan(separation(500));
    expect(separation(500)).toBeLessThan(separation(1000));
  });

  it('la gravedad lo reparte: semisentado, en la base y por detrás; acostado, detrás hasta arriba; delante, nada', () => {
    const sit = lesionScene(EFFUSION, 'sitting');
    const sup = lesionScene(EFFUSION, 'supine');
    const at = (s: AnatomyScene, u: number, z: number): number => pleuralFluidMm(s.lungFill.fill, pleuralPoint(s, u, z, 0), 0);
    // a 45° el nivel corta el tórax en diagonal: la capa es más gruesa detrás que de lado y no asoma por delante
    expect(at(sit, -345, -10)).toBeGreaterThan(at(sit, -271, -10) + 5);
    expect(at(sit, -98, 0)).toBe(0);
    expect(at(sit, -345, 100)).toBe(0);
    // acostado: la espalda, moja más alto que el costado, y delante, seco
    expect(at(sup, -371, 60)).toBeGreaterThan(5);
    expect(at(sup, -98, 40)).toBe(0);
    expect(at(sup, -371, 0)).toBeGreaterThan(at(sup, -271, 0) + 5);
    // y en la espalda sube más acostado que sentado
    expect(at(sup, -400, 90)).toBeGreaterThan(at(sit, -400, 90));
    // solo su lado
    for (const s of [sit, sup]) expect(at(s, 345, -10)).toBe(0);
  });

  it('aparta el pulmón de la pared (tipo 2) y el diafragma en el seno; el líquido libre se redistribuye al inspirar', () => {
    const s = lesionScene(EFFUSION);
    const h = hits(s, -300, 25);
    const sep = h.pleura!.D - wallMmAt(s, -300, 25);
    expect(h.pleura?.kind).toBe(2);
    expect(h.mirrorSeg).toBe(-1);
    expect(sep).toBeGreaterThan(8);
    expect(sep).toBeLessThan(45);
    // bajo el borde del pulmón: pared, líquido y diafragma, donde antes el diafragma tocaba la pared
    const zL = lungBorderAt(s.lungBorder, -300)[0];
    const dry = lesionScene();
    const seen = new Set<Tissue>();
    for (let d = 0.5; d < 40; d += 0.5) {
      const m = pleuralPoint(s, -300, zL - 6, d);
      seen.add(s.classify(m, BASELINE_INSTANT).tissue);
      expect(dry.classify(m, BASELINE_INSTANT).tissue).not.toBe(Tissue.PleuralFluid);
    }
    expect(s.classify(pleuralPoint(s, -300, zL - 6, 2), BASELINE_INSTANT).tissue).toBe(Tissue.PleuralFluid);
    expect(seen.has(Tissue.Diaphragm)).toBe(true);
  });

  it('la sinusoide: la visceral se acerca los mismos milímetros con mucho líquido o con poco, y la capa fina desaparece', () => {
    const [few, many] = [300, 1200].map((rightMl) => lesionScene({ effusion: { rightMl, leftMl: 0 } }).lungFill.fill);
    const dry = lesionScene();
    const wall = pleuralPoint(dry, -345, 10, 0);
    const mm = LUNG_FILL.params.sinusoidPerMm.value * 12;
    for (const f of [few, many]) expect(pleuralFluidMm(f, wall, 0) - pleuralFluidMm(f, wall, 12)).toBeCloseTo(mm, 9);
    // la amplitud que se ve en el modo M con 16 mm de diafragma, de 5 a 12 mm
    expect(LUNG_FILL.params.sinusoidPerMm.value * 16).toBeGreaterThanOrEqual(5);
    expect(LUNG_FILL.params.sinusoidPerMm.value * 16).toBeLessThanOrEqual(12);
    // de la espalda al costado la capa adelgaza: donde mide de 2 a 7 mm, la inspiración la vacía
    const thin = Array.from({ length: 30 }, (_, k) => pleuralPoint(dry, -345 + 5 * k, 10, 0)).filter((m) => {
      const h = pleuralFluidMm(few, m, 0);
      return h > 2 && h < 7;
    });
    expect(thin.length).toBeGreaterThan(0);
    for (const m of thin) expect(pleuralFluidMm(few, m, 16)).toBe(0);
  });

  it('el seno lleno pasa de la apertura a la capa sin esquina, y sus pesos son la derivada del espesor', () => {
    const zR = -40;
    const S = LUNG_FILL.params.sulcusSlope.value;
    expect(sulcusFluidMm(20, zR - 1, zR)).toBe(0);
    expect(sulcusFluidMm(0, 0, zR)).toBe(0);
    // lejos del cruce manda la menor
    expect(sulcusFluidMm(20, zR + 5, zR)).toBeCloseTo(5 * S, 1);
    expect(sulcusFluidMm(20, zR + 80, zR)).toBeCloseTo(20, 1);
    let bend = 0;
    for (let z = zR + 1; z < zR + 60; z += 0.5) {
      const at = (dz: number, df = 0): number => sulcusFluidMm(20 + df, z + dz, zR);
      const [wl, wo] = sulcusWeights(20, z, zR);
      expect((at(0.01) - at(-0.01)) / 0.02).toBeCloseTo(wo * S, 3);
      expect((at(0, 0.01) - at(0, -0.01)) / 0.02).toBeCloseTo(wl, 3);
      bend = Math.max(bend, Math.abs(at(0.5) - 2 * at(0) + at(-0.5)) / 0.25);
    }
    // con el mínimo a secas, 1,8 por mm en la esquina
    expect(bend).toBeLessThan(0.1);
  });

  it('con más de unos 500 mL el pulmón de debajo pierde el aire: una lengua en la base, más gruesa cuanto más líquido; con menos, no', () => {
    const tongue = (ml: number, position: 'supine' | 'sitting'): { max: number; topZ: number } => {
      const s = lesionScene({ effusion: { rightMl: ml, leftMl: 0 } }, position);
      let max = 0;
      let topZ = -Infinity;
      for (let u = -410; u <= -180; u += 5)
        for (let z = lungBorderAt(s.lungBorder, u)[0]; z <= 200; z += 5) {
          const h = lungFillAt(s.lungFill.fill, u, z)[0];
          max = Math.max(max, h);
          if (h > 0) topZ = Math.max(topZ, z);
          // solo en su lado
          expect(lungFillAt(s.lungFill.fill, -u, z)[0]).toBe(0);
        }
      return { max, topZ };
    };
    for (const position of ['supine', 'sitting'] as const) {
      expect(tongue(400, position).max, position).toBe(0);
      const [some, big] = [tongue(550, position), tongue(1400, position)];
      expect(some.max, position).toBeGreaterThan(8);
      expect(big.max, position).toBeGreaterThan(some.max + 5);
      expect(big.topZ, position).toBeGreaterThan(some.topZ);
      expect(big.max).toBeLessThanOrEqual(LUNG_FILL_BAKE.params.compressionMaxMm.value + 0.35 * LUNG_FILL_BAKE.params.borderStepMm.value);
    }
    // y se ve: pared, líquido y pulmón sin aire
    const s = lesionScene({ effusion: { rightMl: 1400, leftMl: 0 } }, 'sitting');
    const across = (z: number): Tissue[] => {
      const seen: Tissue[] = [];
      for (let d = 1; d < 90; d += 1) {
        const t = s.classify(pleuralPoint(s, -345, z, d), BASELINE_INSTANT).tissue;
        if (seen[seen.length - 1] !== t) seen.push(t);
      }
      return seen;
    };
    expect(across(50).slice(0, 2)).toEqual([Tissue.PleuralFluid, Tissue.AirlessLung]);
    expect(across(60)).toContain(Tissue.Lung);
    // y la base, sobre el líquido subpulmonar, también: bajando por la lengua hacia el diafragma no hay aire
    expect(across(30)).not.toContain(Tissue.Lung);
  });

  it('subpulmonar: sobre la cúpula, en el centro de la base, con el paciente sentado', () => {
    const s = lesionScene({ effusion: { rightMl: 700, leftMl: 0 } }, 'sitting');
    let fluid = 0;
    for (let z = -60; z < 80; z += 1) {
      const t = s.classify([-75, 0, z], BASELINE_INSTANT).tissue;
      const below = s.classify([-75, 0, z - 1], BASELINE_INSTANT).tissue;
      if (t === Tissue.PleuralFluid) fluid++;
      // directamente sobre el diafragma, no flotando en el pulmón
      if (t === Tissue.PleuralFluid && below !== Tissue.PleuralFluid) expect(below).toBe(Tissue.Diaphragm);
    }
    expect(fluid).toBeGreaterThan(3);
  });

  it('abre la ventana a la columna, que el pulmón aireado tapa', () => {
    // un haz en el PLAPS dirigido a los cuerpos vertebrales
    const seesSpine = (s: AnatomyScene): boolean => {
      const { origin } = rayAt(s, -330, 0);
      const to: Vec3 = [0, -55, 0];
      const L = Math.hypot(to[0] - origin[0], to[1] - origin[1]);
      const dir: Vec3 = [(to[0] - origin[0]) / L, (to[1] - origin[1]) / L, 0];
      for (let r = 0; r < L; r += 0.5) {
        const t = s.classify([origin[0] + dir[0] * r, origin[1] + dir[1] * r, 0], BASELINE_INSTANT).tissue;
        if (t === Tissue.Vertebra) return true;
        if (t === Tissue.Lung) return false;
      }
      return false;
    };
    expect(seesSpine(lesionScene())).toBe(false);
    expect(seesSpine(lesionScene({ effusion: { rightMl: 800, leftMl: 0 } }))).toBe(true);
    // y deja pasar el haz: el líquido apenas atenúa
    expect(segmentDb(Tissue.PleuralFluid, 10, 3)).toBeLessThan(0.05 * segmentDb(Tissue.Liver, 10, 3));
    expect(segmentDb(Tissue.AirlessLung, 10, 3)).toBeLessThan(1.3 * segmentDb(Tissue.Liver, 10, 3));
  });

  it('sus réplicas se inclinan: la incidencia de la de orden k, la de k·θ', () => {
    for (const deg of [0, 3, 8, 12]) {
      const c = Math.cos((deg * Math.PI) / 180);
      for (const k of [1, 2, 3]) expect(seriesIncidence(c, k, 2)).toBeCloseTo(Math.cos((k * deg * Math.PI) / 180), deg > 8 ? 1 : 2);
      expect(seriesIncidence(c, 3, 3)).toBe(c);
    }
  });
});

describe('la fibrosis', () => {
  const scene = lesionScene(FIBROSIS);
  const f = scene.lungFill.fill;

  it('la línea pleural se pierde a tramos y hay zonas respetadas; las consolidaciones, de pocos milímetros', () => {
    const loss: number[] = [];
    const depth: number[] = [];
    for (let u = -418; u <= -242; u += 2)
      for (let z = -50; z <= 70; z += 2) {
        const [h, , l] = lungFillAt(f, u, z);
        loss.push(l);
        depth.push(h);
      }
    const part = (p: (x: number) => boolean, v: number[]): number => v.filter(p).length / v.length;
    expect(part((x) => x > 0.7, loss)).toBeGreaterThan(0.1);
    expect(part((x) => x < 0.05, loss)).toBeGreaterThan(0.3);
    expect(Math.max(...depth)).toBeGreaterThan(2);
    expect(Math.max(...depth)).toBeLessThanOrEqual(LUNG_FILL_BAKE.params.fibrosisDepthMm.value + 0.01);
    // más gravedad, más línea perdida
    const mild = lesionScene({ fibrosis: [{ ...FIBROSIS.fibrosis![0], severity: 0.3 }] }).lungFill.fill;
    let a = 0;
    let b = 0;
    for (let u = -418; u <= -242; u += 2)
      for (let z = -50; z <= 70; z += 2) {
        a += lungFillAt(f, u, z)[2];
        b += lungFillAt(mild, u, z)[2];
      }
    expect(b).toBeLessThan(0.7 * a);
  });

  it('su gas y su pleura son los mismos sentado y acostado, y el agua no los cambia', () => {
    const sit = lesionScene(FIBROSIS, 'sitting');
    expect(sit.lungFill.fill.data).toEqual(f.data);
    expect(sit.subpleural.table).toEqual(scene.subpleural.table);
    const r = FIBROSIS.fibrosis![0];
    const wet = composeAeration({ gas: new Array<number>(SUBPLEURAL_NODES).fill(0.7) }, FIBROSIS)!;
    const dry = composeAeration(undefined, FIBROSIS)!;
    let diseased = 0;
    let spared = 0;
    for (let i = 0; i < SUBPLEURAL_NODES; i++) {
      const { u, z } = subpleuralNode(i);
      if (regionDistanceMm(r, u, z) > -20) continue;
      if (dry.gas[i] < 0.69) {
        diseased++;
        expect(wet.gas[i]).toBeCloseTo(dry.gas[i], 12);
      } else spared++;
    }
    expect(diseased).toBeGreaterThan(5);
    expect(spared).toBeGreaterThan(0);
  });

  it('A0: la pleura sigue siendo la superficie (tipo 3) salvo donde hay una consolidación milimétrica', () => {
    let kind3 = 0;
    let kind1 = 0;
    for (let z = -20; z < 60; z += 2.5) {
      const h = hits(scene, -345, z).pleura;
      if (h?.kind === 3) kind3++;
      if (h?.kind === 1) {
        kind1++;
        expect(h.D - wallMmAt(scene, -345, z)).toBeLessThan(8);
      }
    }
    expect(kind3).toBeGreaterThan(5);
    expect(kind1).toBeGreaterThan(2);
  });
});

describe('lo que A0 publica y B lee', () => {
  it('readSurfaceHit deshace el empaquetado de los tres tipos', () => {
    const h2 = Float32Array.from([
      -1,
      0,
      0,
      0,
      30.5,
      SURFACE_EDGE_MM + 1.25,
      14.5,
      1 + 4 * 41,
      22,
      SURFACE_EDGE_MM - 0.9375,
      0.25,
      2 + 4 * 30,
      18,
      40,
      0,
      3.25 + 4 * 160,
    ]);
    expect(readSurfaceHit(h2, 0)).toBeNull();
    expect(readSurfaceHit(h2, 1)).toEqual({ D: 30.5, kind: 1, glow: 1.25, inside: 14.5, normal: [0, 0], loss: 0 });
    expect(readSurfaceHit(h2, 2)).toEqual({ D: 22, kind: 2, glow: 0, inside: 0, normal: [-0.9375, 0.25], loss: 0 });
    expect(readSurfaceHit(h2, 3)).toEqual({ D: 18, kind: 3, glow: 0, inside: 0, normal: [0, 0], loss: 0.5 });
  });

  it('las trampas de la frontera giran con la hondura a 1 mm/mm sin salir de su círculo; las de la pleura, en su sitio', () => {
    const m: Vec3 = [-120, -60, 20];
    const R = LUNG_SURFACE.params.shredTrapOrbitMm.value;
    expect(shredTrapPoint(m, 30, 3)).toBe(m);
    expect(shredTrapPoint(m, 30, 2)).toBe(m);
    expect(shredTrapPoint(m, 0, 1)).toEqual(m);
    let prev = shredTrapPoint(m, 0, 1);
    for (let d = 1; d < 80; d += 1) {
      const q = shredTrapPoint(m, d, 1);
      expect(Math.hypot(q[0] - prev[0], q[1] - prev[1], q[2] - prev[2])).toBeCloseTo(1, 1);
      expect(Math.hypot(q[0] - m[0], q[1] - m[1], q[2] - m[2])).toBeLessThanOrEqual(2 * R + 0.5);
      prev = q;
    }
    expect(surfaceDelta(2.2, 1)).toBeCloseTo(2.2 / LUNG_SURFACE.params.shredThickness.value, 12);
    expect(surfaceDelta(2.2, 3)).toBe(2.2);
  });

  it('la GLSL: A0 publica la superficie una vez por línea y las dos miradas de B la leen con las mismas funciones', () => {
    expect(FRAG_TRANS_HITS).toContain('h2 = surfaceHit(h2, pleuraKind, toMaterial(origin + dir0 * pleuraD), lineTheta(vUv.x));');
    for (const src of [FRAG_RAWFIELD, FRAG_RAWFIELD_STEERED]) {
      for (const line of [
        'float kind = surfaceKind(h2);',
        'vec3 surf = curtain ? lungSurface(h2, kind, cosI) : vec3(1.0);',
        'if (c.tissue == T_AIRLESS) field = airlessField(field, lungAnchor(m), wallArc(m));',
      ])
        expect(src, line).toContain(line);
      // la superficie no se vuelve a calcular en cada muestra: el programa de B no tiene margen (lungSurface.ts)
      expect(src).not.toContain('vec4 surfaceHit(');
    }
    expect(LUNG_FILL.params.fluidSlope.value).toBeGreaterThan(0);
  });
});
