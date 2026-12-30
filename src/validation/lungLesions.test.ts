import { describe, expect, it } from 'vitest';
import {
  BRONCHI_PER_CELL,
  BRONCHOGRAM,
  airRadius,
  airSegment,
  branchAxis,
  bronchialAdvanceMm,
  bronchogramAt,
} from '../anatomy/organs/bronchogram';
import {
  BRONCHI_BASE,
  BRONCHI_CELLS_BASE,
  BRONCHI_GRID,
  BRONCHI_TEXELS,
  LUNG_FILL,
  lungLoose,
  lungMapZ,
  lungFillAt,
  lungInflammationAt,
  pleuralFluidMm,
  pleuralPocket,
  sulcusFluidMm,
  sulcusWeights,
  tongueSwayMm,
  tongueWidthMm,
} from '../anatomy/organs/lungFill';
import { lungBorderAt, lungSlideMm } from '../anatomy/organs/lungBorder';
import { LUNG_FILL_BAKE, pocketOf } from '../anatomy/organs/lungFillBake';
import { tableGas } from '../anatomy/organs/subpleuralTraps';
import { wallArc } from '../anatomy/organs/wall';
import { BASELINE_INSTANT, type AnatomyScene, type SceneInstant } from '../anatomy/scene';
import { Tissue } from '../anatomy/tissues';
import { ardsLesions, fibrosisLesions } from '../cases/lesions';
import { HeartFailureModel } from '../app/heartFailure';
import type { Simulator } from '../app/simulator';
import type { Vec3 } from '../core/vec3';
import { SUBPLEURAL_AERATION, SUBPLEURAL_NODES, quadGas, sparedQuad, subpleuralNode, subpleuralQuad } from '../physiology/lungAeration';
import { LUNG_LESIONS, composeAeration, obliqueFissureMm, regionDistanceMm } from '../physiology/lesionAeration';
import { hasLesions, validateLesions, type LungLesions } from '../physiology/lungLesions';
import { clonePatient, defaultPatient } from '../physiology/patientState';
import { DIAPHRAGM_EXCURSION } from '../physiology/respiratory';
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
import {
  FRAG_MEDIUM_SIDES,
  FRAG_MEDIUM_SIDES_STEERED,
  FRAG_RAWFIELD,
  FRAG_RAWFIELD_STEERED,
  FRAG_TRANS_HITS,
} from '../ultrasound/shaders/passes.glsl';
import { segmentDb, transmissionHitsLine, type HitsLine } from '../ultrasound/transmission';
import { EFFUSION, FIBROSIS, LOBAR, STUCK, SUBPLEURAL, lesionScene, pleuralPoint, rayAt, sceneQuery } from './support/lesionScene';

/**
 * Las lesiones del pulmón (decisiones 62 y 63): el estado del paciente (`physiology/lungLesions.ts`), dónde quedan el líquido y el
 * pulmón sin aire (`anatomy/organs/lungFill.ts`), los bronquios con aire (`bronchogram.ts`) y la superficie del aire que encuentra cada
 * línea (`ultrasound/lungSurface.ts`). La igualdad con la GPU, en `e2e/lesiones.spec.ts`.
 */
const P = BRONCHOGRAM.params;
const INSPIRED = { ...BASELINE_INSTANT, diaphragmCaudalMm: P.quietCaudalMm.value };
const inspired = { ...LOBAR.consolidations![0] };

/** Generador congruencial: puntos repetibles. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

const hits = (scene: AnatomyScene, u: number, z: number, instant = BASELINE_INSTANT): HitsLine => {
  const { origin, dir } = rayAt(scene, u, z);
  return transmissionHitsLine(sceneQuery(scene, instant), origin, dir, 120, 160);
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
    // el haz de un foco, más que el de una trampa de la pleura; entre focos queda el velo del pulmón a medio llenar (en los clips el
    // velo tras una neumonía es 1,1–2,1 veces el gris de la consolidación, también donde el borde no brilla), muy por debajo
    expect(surfaceGains(1, 1, 0).beam).toBeGreaterThan(1.3);
    expect(surfaceGains(1, 0, 0).beam).toBeGreaterThan(0.1);
    expect(surfaceGains(1, 0, 0).beam).toBeLessThan(0.25 * surfaceGains(1, 1, 0).beam);
    // bajo el líquido la pleura visceral es lisa: refleja si mira a la sonda
    expect(surfaceGains(2, 0, 0, 1).coherence).toBe(1);
    expect(surfaceGains(2, 0, 0, Math.cos(0.35)).coherence).toBeLessThan(0.3);
  });

  it('broncograma: nada en los primeros 5 mm bajo la pleura, y una parte pequeña del resto', () => {
    const near = { on: 0, n: 0 };
    const deep = { on: 0, n: 0 };
    for (const caudal of [0, 15])
      for (let u = -350; u <= -240; u += 3)
        for (let z = -30; z <= 40; z += 3) {
          const { dir } = rayAt(scene, u, z);
          for (let d = 0.5; d < 45; d += 1.5) {
            const m = pleuralPoint(scene, u, z, d);
            if (scene.classify(m, BASELINE_INSTANT).tissue !== Tissue.AirlessLung) continue;
            const g = bronchogramAt(f, m, wallArc(m, scene.torso), dir, [0, 0, 1], caudal);
            const b = d <= 5 ? near : deep;
            b.n++;
            if (Math.max(g[0], g[1]) > 0.3) b.on++;
          }
        }
    expect(near.n).toBeGreaterThan(2000);
    expect(near.on).toBe(0);
    expect(deep.on / deep.n).toBeGreaterThan(0.02);
    expect(deep.on / deep.n).toBeLessThan(0.2);
    // la atelectasia obstructiva no lo tiene
    const plug = lesionScene({ consolidations: [{ ...LOBAR.consolidations![0], bronchialAir: 0 }] }).lungFill.fill;
    expect(plug.data.subarray(BRONCHI_BASE * 4, (BRONCHI_BASE + BRONCHI_TEXELS) * 4).every((x) => x === 0)).toBe(true);
  });

  /** Las ramas con aire que quedan en la tabla: (A, radio, B, hasta dónde llega el aire). */
  const branchesOf = (fill: typeof f): number[][] => {
    const seen = new Map<string, number[]>();
    for (let i = 0; i < BRONCHI_TEXELS / 2; i++) {
      const o = (BRONCHI_BASE + 2 * i) * 4;
      if (fill.data[o + 3] > 0) seen.set(fill.data.subarray(o, o + 8).join(), [...fill.data.subarray(o, o + 8)]);
    }
    return [...seen.values()];
  };
  const median = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1];
  /** La tabla con esa sola rama en todas las celdas: lo que devuelve ella, sin las vecinas. */
  const alone = (b: number[]): typeof f => {
    const data = f.data.slice();
    data.set(b, BRONCHI_BASE * 4);
    for (let c = 0; c < BRONCHI_GRID.NU * BRONCHI_GRID.NZ; c++) data.set([0, 1, 0, 0], (BRONCHI_CELLS_BASE + c) * 4);
    return { ...f, data };
  };

  it('204: la cara de una rama de radio 2 mm se aproxima al eje en el frente móvil', () => {
    // Cuerda vertical. En su punto medio la ocupación vale 1/2 al final de la espiración.
    const branch = alone([0, 0, -10, 2, 0, 0, 10, 10]);
    const face = (x: number, descent: number) => bronchogramAt(branch, [x, 0, 0], 0, [1, 0, 0], [0, 1, 0], descent)[0];
    const h = -Math.sqrt(2);
    expect(face(h, 0)).toBeGreaterThan(face(-2, 0));
    expect(face(-2, P.quietCaudalMm.value)).toBeGreaterThan(face(h, P.quietCaudalMm.value));
  });

  it('el árbol bronquial: cada rama con aire sale de otra con aire, más gruesa, y converge al hilio', () => {
    const all = branchesOf(f);
    expect(all.length).toBeGreaterThan(100);
    const ratio: number[] = [];
    const angle: number[] = [];
    const slender: number[] = [];
    let orphans = 0;
    for (const b of all) {
      const L = Math.hypot(b[4] - b[0], b[5] - b[1], b[6] - b[2]);
      slender.push(L / (2 * b[3]));
      // la luz visible: de 1,2 mm en las últimas a la de un bronquio segmentario
      expect(2 * b[3]).toBeGreaterThanOrEqual(1.19);
      expect(2 * b[3]).toBeLessThanOrEqual(5.21);
      const mother = all.find((m) => Math.hypot(m[0] - b[4], m[1] - b[5], m[2] - b[6]) < 1e-3);
      if (!mother) {
        orphans++;
        continue;
      }
      // el aire es continuo hasta el hilio: la madre lo lleva entera
      expect(mother[7]).toBeLessThan(0);
      ratio.push(b[3] / mother[3]);
      const M = Math.hypot(mother[4] - mother[0], mother[5] - mother[1], mother[6] - mother[2]);
      let c = 0;
      for (let a = 0; a < 3; a++) c += ((b[a] - b[4 + a]) * (mother[a] - mother[4 + a])) / (L * M);
      angle.push((Math.acos(Math.min(c, 1)) * 180) / Math.PI);
    }
    // sin madre en la tabla: el tronco, y las de una madre fuera del pulmón sin aire o de menos de 2 mm
    expect(orphans / all.length).toBeLessThan(0.15);
    expect(Math.max(...ratio)).toBeLessThanOrEqual(1 + 1e-6);
    // 0,79 por división (Montesantos 2016) y 33° de media entre madre e hija (20–50)
    expect(Math.abs(median(ratio) - 0.79)).toBeLessThan(0.08);
    expect(median(angle)).toBeGreaterThan(20);
    expect(median(angle)).toBeLessThan(50);
    // ramas, no granos: de largo, varias veces su luz (≈ 3 en las vías grandes; más en las últimas, que aquí resumen varias divisiones)
    expect(median(slender)).toBeGreaterThan(3);
  });

  it('la tabla de los bronquios no se desborda: caben todos, también en la lesión más grande de un caso', () => {
    const big = lesionScene({
      consolidations: [
        { u: -290, z: 16, radiusUMm: 104, radiusZMm: 66, thicknessMm: 48, lobe: 'lower', bronchialAir: 0.7 },
        { u: 290, z: 16, radiusUMm: 104, radiusZMm: 66, thicknessMm: 48, lobe: 'lower', bronchialAir: 0.7 },
      ],
    }).lungFill.fill;
    for (const [fill, room] of [
      [f, 0.7],
      [big, 1],
    ] as const) {
      let used = 0;
      let most = 0;
      let full = 0;
      let cells = 0;
      for (let c = 0; c < BRONCHI_GRID.NU * BRONCHI_GRID.NZ; c++) {
        const n = fill.data[(BRONCHI_CELLS_BASE + c) * 4 + 1];
        used += 2 * n;
        most = Math.max(most, n);
        if (n) cells++;
        if (n === BRONCHI_PER_CELL) full++;
      }
      expect(used).toBeLessThan(room * BRONCHI_TEXELS);
      expect(most).toBeLessThanOrEqual(BRONCHI_PER_CELL);
      // las celdas llenas (pierden las ramas más finas) son la excepción
      expect(full / cells).toBeLessThan(0.02);
    }
  });

  it('en la imagen salen ramas largas y focos de aire: 1–6 por ventana de 3 cm; las de más de 6 mm, > 3,5 veces más largas que anchas', () => {
    // el eco en una rejilla de 0,5 mm con la PSF de la sonda (σ 1 mm de través y 0,4 a lo largo), y sus manchas
    const NX = 60;
    const NY = 80;
    const blur = (src: Float32Array, step: number, sigma: number): Float32Array =>
      src.map((_, i) => {
        let a = 0;
        let w = 0;
        for (let j = -Math.ceil(3 * sigma); j <= Math.ceil(3 * sigma); j++) {
          const c = Math.exp((-j * j) / (2 * sigma * sigma));
          w += c;
          const q = i + j * step;
          if (q >= 0 && q < src.length && (step > 1 || Math.floor(q / NX) === Math.floor(i / NX))) a += c * src[q];
        }
        return a / w;
      });
    const count: number[] = [];
    const aspect: number[] = [];
    let foci = 0;
    for (let k = 0; k < 12; k++) {
      const u = -360 + (k % 4) * 32;
      const z0 = -25 + Math.floor(k / 4) * 24;
      const echo = new Float32Array(NX * NY);
      const inside = new Uint8Array(NX * NY);
      for (let x = 0; x < NX; x++) {
        const z = z0 + (x - NX / 2) / 2;
        const { dir } = rayAt(scene, u, z);
        const elev: Vec3 = [-dir[1], dir[0], 0];
        const room = lungFillAt(f, u, z)[0] - 2;
        for (let y = 0; y < NY; y++) {
          const h = 5 + y / 2;
          if (h > room) continue;
          const m = pleuralPoint(scene, u, z, h);
          const g = bronchogramAt(f, m, wallArc(m, scene.torso), dir, elev, 0);
          inside[y * NX + x] = 1;
          echo[y * NX + x] = P.specularEcho.value * g[0] + (P.wallEcho.value + P.wallFaceEcho.value) * g[1];
        }
      }
      if (inside.reduce((s, x) => s + x, 0) < 1500) continue;
      const seen = blur(blur(echo, 1, 2), NX, 0.8).map((x, i) => (inside[i] && x > 1.6 ? 1 : 0));
      let n = 0;
      for (let i = 0; i < seen.length; i++) {
        if (!seen[i]) continue;
        const px: number[] = [];
        const todo = [i];
        seen[i] = 0;
        while (todo.length) {
          const q = todo.pop()!;
          px.push(q);
          for (const d of [1, -1, NX, -NX, NX + 1, NX - 1, 1 - NX, -1 - NX])
            if (seen[q + d]) {
              seen[q + d] = 0;
              todo.push(q + d);
            }
        }
        if (px.length < 8) continue;
        n++;
        // ancho: el doble de la distancia al borde en el medio del trazo; largo: el área entre el ancho
        const blob = new Set(px);
        const depth = px.map((q) => {
          let r = 1;
          while ([r, -r, r * NX, -r * NX].every((d) => blob.has(q + d))) r++;
          return r;
        });
        const w = 2 * depth.sort((a, b) => b - a)[Math.floor(0.1 * depth.length)] - 1;
        // la rejilla es de 0,5 mm: área entre ancho, el largo en medios milímetros
        if (px.length / w > 12) aspect.push(px.length / (w * w));
        if (px.length / w <= 8) foci++;
      }
      count.push(n);
    }
    expect(count.length).toBeGreaterThan(8);
    expect(median(count)).toBeGreaterThanOrEqual(1);
    expect(median(count)).toBeLessThanOrEqual(6);
    expect(aspect.length).toBeGreaterThan(10);
    // decisión 86: la rama ondula y su brillo se corta, así que el trazo es algo más corto que con ramas rectas (4,2)
    expect(median(aspect)).toBeGreaterThan(3.5);
    // decisión 106: además de los trazos, focos de hasta 4 mm (con todas las ramas llenas de punta a punta eran 9)
    expect(foci).toBeGreaterThanOrEqual(12);
  });

  it('la cara de una rama brilla de frente al haz; la que corre con él queda en su pared, más tenue', () => {
    const b = branchesOf(f).find((x) => x[7] < 0 && Math.hypot(x[4] - x[0], x[5] - x[1], x[6] - x[2]) > 12)!;
    const L = Math.hypot(b[4] - b[0], b[5] - b[1], b[6] - b[2]);
    const chord: Vec3 = [(b[4] - b[0]) / L, (b[5] - b[1]) / L, (b[6] - b[2]) / L];
    // decisión 106: se mira en un tramo con aire, el más cercano al medio de la rama
    let at = 0.5 * L;
    for (let k = 0; k < 400; k++) {
      at = 0.5 * L + (k % 2 ? 1 : -1) * 0.01 * (k >> 1);
      const phase = (at * 2 * Math.PI) / P.meniscusMm.value + b[2];
      if (airSegment(b[3], phase, b[2]) > 0.99 && Math.sin(phase) > 0.3) break;
    }
    // la rama ondula: se mira donde está su eje, y los ángulos son con él
    const { off: mid, dir: e } = branchAxis(chord, at, L, b[2]);
    const side: Vec3 = [-e[1] / Math.hypot(e[0], e[1]), e[0] / Math.hypot(e[0], e[1]), 0];
    const elev: Vec3 = [side[1] * e[2] - side[2] * e[1], side[2] * e[0] - side[0] * e[2], side[0] * e[1] - side[1] * e[0]];
    const one = alone(b);
    const peak = (deg: number): Vec3 => {
      const c = Math.cos((deg * Math.PI) / 180);
      const s = Math.sin((deg * Math.PI) / 180);
      const d: Vec3 = [e[0] * c + side[0] * s, e[1] * c + side[1] * s, e[2] * c + side[2] * s];
      const most: Vec3 = [0, 0, 0];
      for (let t = -3; t <= 3; t += 0.1) {
        const q: Vec3 = [0, 1, 2].map((a) => b[a] + at * chord[a] + mid[a] + t * side[a]) as Vec3;
        const g = bronchogramAt(one, q, wallArc(q, scene.torso), d, elev, 0);
        for (let a = 0; a < 3; a++) most[a] = Math.max(most[a], g[a]);
      }
      return most;
    };
    const [front, oblique, along] = [90, 45, 5].map(peak);
    // a lo largo de la rama el brillo del aire sube y baja ± 35 %
    expect(front[0]).toBeGreaterThan(0.45);
    expect(oblique[0]).toBeLessThan(0.15 * front[0]);
    expect(along[0]).toBeLessThan(0.01);
    expect(along[1]).toBeGreaterThan(0.4);
    expect(front[2]).toBeGreaterThan(0.5);
    expect(along[2]).toBeLessThan(0.01);
    expect(P.wallFaceEcho.value).toBeLessThan(P.specularEcho.value);
  });

  it('decisión 106: en parte de las ramas finas el aire va a tramos de 2–6 mm; las gruesas y el resto lo llevan seguido', () => {
    const k = (2 * Math.PI) / P.meniscusMm.value;
    const cut: number[] = [];
    const runs: number[] = [];
    let whole = 0;
    for (let n = 0; n < 400; n++) {
      const seed = -80 + 0.41 * n;
      let lit = 0;
      let run = 0;
      for (let i = 0; i < 1600; i++) {
        const on = airSegment(0.6, k * 0.05 * i + seed, seed) > 0.5;
        lit += on ? 1 : 0;
        if (on) run += 0.05;
        else if (run > 0) {
          runs.push(run);
          run = 0;
        }
      }
      if (lit === 1600) whole++;
      else cut.push(lit / 1600);
      // un bronquio grueso no se corta, sea cual sea su semilla
      expect(airSegment(2, k * 3.7 * n + seed, seed)).toBe(1);
    }
    expect(1 - whole / 400).toBeGreaterThan(P.segmentedBranchFraction.value - 0.08);
    expect(1 - whole / 400).toBeLessThan(P.segmentedBranchFraction.value + 0.08);
    // las ramas a tramos conservan aire en la fracción declarada de su longitud
    const full = cut.filter((x) => x < 0.6);
    expect(Math.abs(full.reduce((a, x) => a + x, 0) / full.length - P.airSegmentFraction.value)).toBeLessThan(0.05);
    expect(median(runs)).toBeGreaterThan(2);
    expect(median(runs)).toBeLessThan(6);
    // y los tramos son desiguales: no una hilera regular
    const sorted = [...runs].sort((a, b) => a - b);
    expect(sorted[Math.floor(0.9 * sorted.length)] / sorted[Math.floor(0.1 * sorted.length)]).toBeGreaterThan(1.5);
  });

  it('broncograma dinámico: al inspirar el aire avanza 1–5 mm hacia la periferia (Lichtenstein 2009)', () => {
    const quiet = bronchialAdvanceMm(P.quietCaudalMm.value);
    expect(bronchialAdvanceMm(0)).toBe(0);
    expect(quiet).toBeGreaterThan(1);
    expect(bronchialAdvanceMm(80)).toBe(P.maxAdvanceMm.value);
    // en una rama a medio llenar, el frente (donde el aire llega a la mitad) se corre hacia la punta periférica
    const moved: number[] = [];
    for (const b of branchesOf(f)) {
      const L = Math.hypot(b[4] - b[0], b[5] - b[1], b[6] - b[2]);
      if (b[7] < quiet + 1 || L - b[7] < 2) continue;
      const e: Vec3 = [(b[4] - b[0]) / L, (b[5] - b[1]) / L, (b[6] - b[2]) / L];
      const side: Vec3 = [-e[1] / Math.hypot(e[0], e[1]), e[0] / Math.hypot(e[0], e[1]), 0];
      const elev: Vec3 = [side[1] * e[2] - side[2] * e[1], side[2] * e[0] - side[0] * e[2], side[0] * e[1] - side[1] * e[0]];
      const one = alone(b);
      const front = (caudal: number): number => {
        for (let s = 0; s < L; s += 0.1) {
          const { off } = branchAxis(e, s, L, b[2]);
          const q: Vec3 = [0, 1, 2].map((a) => b[a] + s * e[a] + off[a] - 0.5 * b[3] * side[a]) as Vec3;
          if (bronchogramAt(one, q, wallArc(q, scene.torso), side, elev, caudal)[1] > 0.45) return s;
        }
        return NaN;
      };
      const d = front(0) - front(P.quietCaudalMm.value);
      if (Number.isFinite(d)) moved.push(d);
    }
    expect(moved.length).toBeGreaterThan(15);
    // el brillo ondula (el moco): cada frente se lee con ± 1 mm, y la mediana es el avance
    expect(Math.min(...moved)).toBeGreaterThan(1);
    expect(Math.abs(median(moved) - quiet)).toBeLessThan(0.3);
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
    // decisión 101: con 900 mL (el paciente 6) la lengua ya es una cuña de más de 2 cm, no un casquete, y aún crece con más líquido
    const moderate = tongue(900, 'sitting');
    expect(moderate.max).toBeGreaterThan(25);
    expect(tongue(1400, 'sitting').topZ).toBeGreaterThan(moderate.topZ);
    // y se ve: pared, líquido y pulmón sin aire
    const s = lesionScene({ effusion: { rightMl: 1400, leftMl: 0 } }, 'sitting');
    const across = (z: number): Tissue[] => {
      const seen: Tissue[] = [];
      for (let d = 1; d < 130; d += 1) {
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

  it('decisión 102: sentado, el pulmón colapsado se levanta de la cúpula y de su base cuelga una lengua que aletea', () => {
    const F = LUNG_FILL.params;
    // la bolsa: solo con el tronco erguido y un derrame que comprime
    expect(pocketOf(900, 'sitting')).toBe(F.pocketMm.value);
    expect(pocketOf(900, 'supine')).toBe(0);
    expect(pocketOf(300, 'sitting')).toBe(0);
    const overDome = (s: AnatomyScene): number => {
      let n = 0;
      for (let z = -60; z < 80; z += 1) if (s.classify([-75, 0, z], BASELINE_INSTANT).tissue === Tissue.PleuralFluid) n++;
      return n;
    };
    const big: LungLesions = { effusion: { rightMl: 900, leftMl: 0 } };
    const sit = lesionScene(big, 'sitting');
    expect(pleuralPocket(sit.lungFill.fill, [-1, 0, 0])).toEqual([F.pocketMm.value, F.tongueLengthMm.value]);
    expect(pleuralPocket(sit.lungFill.fill, [1, 0, 0])).toEqual([0, 0]);
    expect(overDome(sit)).toBeGreaterThan(overDome(lesionScene(big, 'supine')) + 5);
    // la lengua: se afila hasta su punta roma y donde nace no se mueve
    expect(tongueWidthMm(1)).toBe(0);
    expect(tongueWidthMm(0.5)).toBeLessThan(tongueWidthMm(0.36));
    expect(tongueSwayMm(0, 16, 0.3)).toBe(0);
    expect(Math.abs(tongueSwayMm(1, 0, 0.85))).toBeGreaterThan(0.5 * F.tonguePulseMm.value);
    // y flota: desde la pared, líquido, lengua y otra vez líquido; la cara que mira a la pared cambia de sitio con el latido y al inspirar
    const face = (u: number, z: number, instant: SceneInstant): { floats: boolean; at: number } => {
      const seen: Tissue[] = [];
      let at = -1;
      for (let d = 0.5; d < 70; d += 0.5) {
        const t = sit.classify(pleuralPoint(sit, u, z, d), instant).tissue;
        if (t === Tissue.AirlessLung && at < 0) at = d;
        if (seen[seen.length - 1] !== t) seen.push(t);
      }
      const k = seen.indexOf(Tissue.AirlessLung);
      return { floats: k > 0 && seen[k - 1] === Tissue.PleuralFluid && seen[k + 1] === Tissue.PleuralFluid, at };
    };
    let floating = 0;
    let beat = 0;
    let breath = 0;
    for (let u = -400; u <= -260; u += 20)
      for (let z = lungBorderAt(sit.lungBorder, u)[0] + 4; z < 60; z += 4) {
        const rest = face(u, z, { diaphragmCaudalMm: 0, beat: 0.2 });
        if (!rest.floats) continue;
        floating++;
        const late = face(u, z, { diaphragmCaudalMm: 0, beat: 0.7 });
        if (late.at > 0) beat = Math.max(beat, Math.abs(late.at - rest.at));
        const inspired = face(u, z, { diaphragmCaudalMm: 16, beat: 0.2 });
        if (inspired.at > 0) breath = Math.max(breath, Math.abs(inspired.at - rest.at));
      }
    expect(floating).toBeGreaterThan(10);
    // acostado no hay bolsa ni lengua: nada depende del latido
    const sup = lesionScene(big, 'supine');
    expect(pleuralPocket(sup.lungFill.fill, [-1, 0, 0])[0]).toBe(0);
    for (let u = -400; u <= -260; u += 20)
      for (let z = lungBorderAt(sup.lungBorder, u)[0] + 4; z < 60; z += 8)
        for (let d = 0.5; d < 70; d += 1) {
          const m = pleuralPoint(sup, u, z, d);
          expect(sup.classify(m, { diaphragmCaudalMm: 0, beat: 0.7 }).tissue, `${u} ${z} ${d}`).toBe(
            sup.classify(m, BASELINE_INSTANT).tissue,
          );
        }
    expect(beat).toBeGreaterThan(2);
    expect(breath).toBeGreaterThan(3);
  });

  it('abre la ventana a la columna, que el pulmón aireado tapa', () => {
    // un haz en el PLAPS dirigido a los cuerpos vertebrales
    const seesSpine = (s: AnatomyScene): boolean => {
      // Decisión 115. El plano en z = 0 cruza el disco. Un haz algo craneal incide en T9.
      const z = s.spine.levelZ - 2;
      const { origin } = rayAt(s, -330, z);
      const to: Vec3 = [0, -55, z];
      const L = Math.hypot(to[0] - origin[0], to[1] - origin[1]);
      const dir: Vec3 = [(to[0] - origin[0]) / L, (to[1] - origin[1]) / L, 0];
      for (let r = 0; r < L; r += 0.5) {
        const t = s.classify([origin[0] + dir[0] * r, origin[1] + dir[1] * r, z], BASELINE_INSTANT).tissue;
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

  it('decisión 98: donde la línea se conserva, el gas tampoco toca la pared: toda la línea es gruesa y con relieve', () => {
    const B = LUNG_FILL_BAKE.params;
    const kept = (fill: typeof f): number[] => {
      const out: number[] = [];
      for (let u = -400; u <= -260; u += 2)
        for (let z = -35; z <= 55; z += 2) {
          const [h, , l, spared] = lungFillAt(fill, u, z);
          if (l < 0.05 && spared < 0.05) out.push(h);
        }
      return out;
    };
    const h = kept(f);
    expect(h.length).toBeGreaterThan(200);
    // la mayor parte de lo conservado lleva relieve, y no es el de una consolidación
    const raised = h.filter((x) => x >= 0.5);
    expect(raised.length / h.length).toBeGreaterThan(0.6);
    expect(raised.filter((x) => x <= B.scarReliefMm.value + 0.05).length / raised.length).toBeGreaterThan(0.9);
    // y es desigual: de medio milímetro a milímetro y medio
    expect(Math.max(...raised) - Math.min(...raised)).toBeGreaterThan(0.6);
    // Sin cicatriz establecida no hay relieve. El grosor aparente del SDRA se mide aparte en la imagen.
    for (const severity of [0, 0.5]) {
      const none = kept(lesionScene({ fibrosis: [{ ...FIBROSIS.fibrosis![0], severity }] }).lungFill.fill);
      expect(none.filter((x) => x === 0).length / none.length, `gravedad ${severity}`).toBeGreaterThan(0.9);
    }
  });

  it('decisión 105: el SDRA engrosa la línea en las áreas afectadas sin levantar una cicatriz, tampoco detrás', () => {
    const lesions = ardsLesions();
    const acute = lesionScene(lesions).lungFill.fill;
    for (const r of lesions.fibrosis!) {
      expect(r.acute).toBe(true);
      let spared = 0;
      let affected = 0;
      for (let u = r.u - 40; u <= r.u + 40; u += 2)
        for (let z = r.z - 60; z <= r.z + 60; z += 2) {
          const [h, , loss, gas] = lungFillAt(acute, u, z);
          const w = lungInflammationAt(acute, u, z);
          if (gas > 0.999) {
            expect(w).toBeLessThan(0.001);
            spared++;
          }
          if (w > r.severity - 0.001 && loss === 0 && h === 0) affected++;
          expect(lungInflammationAt(f, u, z)).toBe(0);
        }
      expect(spared).toBeGreaterThan(0);
      expect(affected).toBeGreaterThan(0);
    }
  });

  it('su gas y su pleura son los mismos sentado y acostado, y el agua no los cambia', () => {
    const sit = lesionScene(FIBROSIS, 'sitting');
    expect(sit.lungFill.fill.data).toEqual(f.data);
    expect(sit.subpleural.table).toEqual(scene.subpleural.table);
    const r = FIBROSIS.fibrosis![0];
    const wet = composeAeration({ gas: new Array<number>(SUBPLEURAL_NODES).fill(0.7) }, FIBROSIS)!;
    const dry = composeAeration(undefined, FIBROSIS)!;
    let diseased = 0;
    for (let i = 0; i < SUBPLEURAL_NODES; i++) {
      const { u, z } = subpleuralNode(i);
      // el gas de las zonas respetadas, el que habría sin la fibrosis (este sí, con el agua)
      expect(dry.spared![i]).toBe(0.8);
      expect(wet.spared![i]).toBe(0.7);
      if (regionDistanceMm(r, u, z) > -20) continue;
      // dentro de la zona, ningún nodo (35 × 40 mm: más que una ventana) queda normal entero
      expect(dry.gas[i]).toBeLessThan(0.69);
      diseased++;
      expect(wet.gas[i]).toBeCloseTo(dry.gas[i], 12);
    }
    expect(diseased).toBeGreaterThan(5);
    // y sin fibrosis no hay nada que repartir
    expect(composeAeration(undefined, LOBAR)!.spared).toBeUndefined();
  });

  it('el respeto es parcheado: en una ventana de 2 cm casi siempre hay pulmón enfermo, y a menudo también sano; la media es la de la región', () => {
    const table = scene.subpleural.table;
    const gas = tableGas(table);
    const around = tableGas(table, 1);
    const at = (u: number, z: number): number =>
      quadGas(sparedQuad(subpleuralQuad(gas, u, z), subpleuralQuad(around, u, z), lungFillAt(f, u, z)[3]), u, z);
    const all: number[] = [];
    const windows = { n: 0, normal: 0, mixed: 0 };
    for (let u = -400; u <= -260; u += 5)
      for (let z = -40; z <= 50; z += 5) {
        const v = Array.from({ length: 21 }, (_, i) => at(u, z + i));
        all.push(...v);
        windows.n++;
        if (Math.min(...v) > 0.7) windows.normal++;
        else if (Math.max(...v) > 0.7) windows.mixed++;
      }
    const tag = JSON.stringify(windows);
    expect(windows.normal / windows.n, tag).toBeLessThan(0.07);
    expect(windows.mixed / windows.n, tag).toBeGreaterThan(0.25);
    // zonas normales y zonas con mucho menos gas que la media
    expect(all.filter((g) => g > 0.7).length / all.length).toBeGreaterThan(0.08);
    expect(all.filter((g) => g < 0.52).length / all.length).toBeGreaterThan(0.15);
    // el reparto no cambia la fracción de gas de la región
    expect(Math.abs(all.reduce((a, b) => a + b, 0) / all.length - FIBROSIS.fibrosis![0].gas)).toBeLessThan(0.03);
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
    expect(readSurfaceHit(h2, 1)).toEqual({ D: 30.5, kind: 1, glow: 1.25, inside: 14.5, normal: [0, 0], loss: 0, airMm: 0 });
    expect(readSurfaceHit(h2, 2)).toEqual({ D: 22, kind: 2, glow: 0, inside: 0, normal: [-0.9375, 0.25], loss: 0, airMm: 0 });
    expect(readSurfaceHit(h2, 3)).toEqual({ D: 18, kind: 3, glow: 0, inside: 0, normal: [0, 0], loss: 0.5, airMm: 0 });
    // con neumotórax, el espesor del aire va donde el pulmón sin aire lleva su hondura
    h2[14] = 9.5;
    expect(readSurfaceHit(h2, 3)).toMatchObject({ kind: 3, inside: 0, airMm: 9.5 });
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
      for (const line of ['float kind = surfaceKind(h2);', 'vec3 surf = curtain ? lungSurface(h2, kind, cosI) : vec3(1.0);'])
        expect(src, line).toContain(line);
      // la superficie no se vuelve a calcular en cada muestra: el programa de B no tiene margen (lungSurface.ts)
      expect(src).not.toContain('vec4 surfaceHit(');
    }
    // el pulmón sin aire y sus bronquios, con el campo del medio ya completo (B1, `medium.ts`)
    for (const src of [FRAG_MEDIUM_SIDES, FRAG_MEDIUM_SIDES_STEERED])
      expect(src).toContain('if (tissue == T_AIRLESS) field = airlessField(field, lungAnchor(m), wallArc(m), dir);');
    expect(LUNG_FILL.params.fluidSlope.value).toBeGreaterThan(0);
  });
});

describe('Movilidad regional de la pleura (decisión 110)', () => {
  const healthy = lesionScene();
  const scar = lesionScene(fibrosisLesions());
  const acute = lesionScene(ardsLesions());
  const quiet = DIAPHRAGM_EXCURSION.params.quietMm.value;
  const deep = DIAPHRAGM_EXCURSION.params.deepMm.value;
  const glide = (s: AnatomyScene, u: number, z: number) => s.lungGlideMm(pleuralPoint(s, u, z, 0), quiet);

  it('la fibrosis restringe la excursión, el SDRA la conserva en parte por detrás y la adherencia la anula por delante', () => {
    for (const side of [-1, 1]) {
      const u = side * 340;
      const base = glide(healthy, u, 20);
      expect(base).toBeGreaterThan(10);
      expect(glide(scar, u, 20) / base).toBeCloseTo(0.6, 2);
      expect(glide(acute, u, 20) / base).toBeCloseTo(0.72, 2);
      expect(glide(acute, side * 120, 60)).toBe(0);
      // El pulso sigue acoplado y en apnea la restricción por sí misma no crea movimiento.
      for (const s of [scar, acute]) {
        const m = pleuralPoint(s, u, 20, 0);
        expect(lungLoose(s.lungFill.fill, m, s.torso)).toBe(1);
        expect(s.lungGlideMm(m, 0)).toBe(0);
      }
    }
  });

  it('sin efecto contralateral ni suma de pérdidas cuando se solapan dos regiones', () => {
    const region = FIBROSIS.fibrosis![0];
    const one = lesionScene(FIBROSIS);
    const two = lesionScene({ fibrosis: [{ ...region, severity: 0.3 }, region] });
    for (const u of [-380, -310, -270, -120, 310]) {
      expect(glide(one, u, 15)).toBe(glide(two, u, 15));
      if (u >= -120) expect(glide(one, u, 15)).toBe(glide(healthy, u, 15));
    }
    expect(glide(one, -310, 15)).toBeLessThan(glide(healthy, -310, 15));
  });

  it('el mapa conserva el orden longitudinal al inspirar, también en el borde caudal de la adherencia', () => {
    for (const s of [scar, acute])
      for (const excursion of [quiet, deep])
        for (const u of [-385, -280, -230, -165, -130, 130, 210, 345]) {
          let previous = -Infinity;
          let step = Infinity;
          for (let z = -100; z <= 180; z++) {
            const m = pleuralPoint(s, u, z, 0);
            const mapped = lungMapZ(m, s.lungGlideMm(m, excursion), 0);
            step = Math.min(step, mapped - previous);
            previous = mapped;
          }
          expect(step, `u=${u}, excursión=${excursion}`).toBeGreaterThan(0);
        }
  });
});

describe('Las pleuras pegadas (decisión 83)', () => {
  const stuck = lesionScene(STUCK);
  const free = lesionScene();
  const caudal = P.quietCaudalMm.value;
  it('donde la inflamación las une el pulmón no se desliza; fuera, lo de siempre, y nada cambia de sitio', () => {
    const glide = (scene: AnatomyScene, u: number, z: number) => scene.lungGlideMm(pleuralPoint(scene, u, z, 0), caudal);
    for (const [u, z] of [
      [-130, 70],
      [-60, 100],
      [-200, 40],
    ]) {
      expect(glide(stuck, u, z), `u${u} z${z}`).toBe(0);
      expect(glide(free, u, z), `u${u} z${z}`).toBeGreaterThan(3);
    }
    // el otro lado y la espalda se deslizan igual que sin ella, y es el deslizamiento de siempre
    for (const u of [130, -380]) {
      const m = pleuralPoint(stuck, u, 70, 0);
      expect(glide(stuck, u, 70)).toBe(glide(free, u, 70));
      expect(glide(stuck, u, 70)).toBe(lungSlideMm(stuck.lungBorder, m, stuck.torso, caudal));
    }
    const r = lcg(83);
    for (let k = 0; k < 400; k++) {
      const m = pleuralPoint(free, -400 + 800 * r(), -60 + 200 * r(), 60 * r());
      expect(stuck.classify(m, INSPIRED).tissue).toBe(free.classify(m, INSPIRED).tissue);
    }
  });
  it('vuelve poco a poco: la pleura visceral se estira en el borde, pero no se pliega sobre sí misma', () => {
    for (const [du, dz] of [
      [0, 1],
      [1, 0],
    ])
      // hasta la línea media: al otro lado empieza otra pleura
      for (let k = -200; k < (du ? 128 : 200); k++) {
        const at = (s: number) => stuck.lungGlideMm(pleuralPoint(stuck, -130 + du * s, 70 + dz * s, 0), caudal);
        expect(Math.abs(at(k + 1) - at(k)), `${du ? 'u' : 'z'} ${k}`).toBeLessThan(0.6);
      }
  });
  it('una por lado, y no tan pequeña que su borde se pliegue', () => {
    const a = STUCK.adhesions![0];
    expect(hasLesions(STUCK)).toBe(true);
    expect(() => validateLesions(STUCK)).not.toThrow();
    expect(() => validateLesions({ adhesions: [a, { ...a, u: 130 }] })).not.toThrow();
    expect(() => validateLesions({ adhesions: [a, { ...a, u: -60 }] })).toThrow(/mismo lado/);
    expect(() => validateLesions({ adhesions: [{ ...a, radiusZMm: 40 }] })).toThrow(/fuera de/);
    const air = (rightMl: number, leftMl: number) => ({ adhesions: [{ ...a, u: -130 }], pneumothorax: { rightMl, leftMl } });
    expect(() => validateLesions(air(300, 0))).toThrow(/mismo lado/);
    expect(() => validateLesions(air(0, 300))).not.toThrow();
  });
});

it('204: la sección aérea sigue la ocupación y conserva el calibre en un tramo lleno', () => {
  for (const radius of [0.6, 1, 2]) {
    expect(airRadius(radius, 0)).toBe(0);
    expect(airRadius(radius, 1)).toBe(radius);
    for (const f of [0.1, 0.5, 0.85]) expect((airRadius(radius, f) / radius) ** 2).toBeCloseTo(f, 12);
  }
});
