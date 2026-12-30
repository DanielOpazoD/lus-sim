import { describe, expect, it } from 'vitest';
import { scattererField } from '../ultrasound/speckleField';
import { DEBRIS_SALT, SHEET_SALT, pleuralFluidField } from '../ultrasound/pleuralFluid';
import { LUNG_FILL, LUNG_FILL_BASE, pleuralAirMm } from '../anatomy/organs/lungFill';
import {
  FIBRIN_HEADER,
  fibrinAt,
  fluidContent as contentOf,
  fluidSway,
  PLEURAL_FIBRIN,
  PLEURAL_FIBRIN_GLSL,
} from '../anatomy/organs/pleuralFibrin';
import { BASELINE_INSTANT, type AnatomyScene } from '../anatomy/scene';
import { describeSite, describeUnread, worse } from '../app/exam';
import { observe, observeAt } from '../app/heartFailure';
import type { Vec3 } from '../core/vec3';
import { BREATH_CLIP } from '../measure/breathClip';
import { evaluateProtocol, protocolById, siteKey, siteSigns, type SiteObservation } from '../lus/protocols';
import type { PolarFrame } from '../measure/bLines';
import { fluidContent, fluidRun, isComplexFluid } from '../measure/fluidContent';
import { pleuralSliding, type SlidingFrame } from '../measure/pleuralSliding';
import { hasLesions, validateLesions } from '../physiology/lungLesions';
import { LUNG_SURFACE_GLSL } from '../ultrasound/lungSurface';
import { transmissionHitsLine } from '../ultrasound/transmission';
import { lesionScene, pleuralPoint, rayAt, sceneQuery } from './support/lesionScene';

/**
 * El neumotórax (decisión 79) y el derrame complejo (decisión 80): dónde queda el aire, qué separa, y las dos medidas que los reconocen en
 * la imagen, sobre cuadros sintéticos. La imagen real, en `e2e/neumotorax.spec.ts`.
 */
const AIR = { pneumothorax: { rightMl: 300, leftMl: 0 } };
const airAt = (scene: AnatomyScene, u: number, z: number, caudal = 0): number =>
  scene.pleuralAirMm(pleuralPoint(scene, u, z, 0), { ...BASELINE_INSTANT, diaphragmCaudalMm: caudal });
/** Hasta qué arco de la piel llega el aire, desde la línea media de delante (mm). */
const reach = (scene: AnatomyScene, z: number, caudal = 0): number => {
  let u = 40;
  while (u < 330 && airAt(scene, -u, z, caudal) > 0) u += 2;
  return u;
};

describe('El aire del neumotórax', () => {
  const supine = lesionScene(AIR, 'supine');
  it('acostado se junta por delante, en su lado y sin tocar el otro; sentado sube al vértice', () => {
    expect(airAt(supine, -95, 60)).toBeGreaterThan(3);
    expect(airAt(supine, -300, 60)).toBe(0);
    expect(airAt(supine, 95, 60)).toBe(0);
    const sitting = lesionScene(AIR, 'sitting');
    expect(airAt(sitting, -95, 130)).toBeGreaterThan(airAt(sitting, -95, 40));
  });
  it('con 300 mL el punto pulmonar queda en la línea axilar anterior, más atrás cuanto más aire, y retrocede al inspirar', () => {
    const at = reach(supine, 70);
    expect(at).toBeGreaterThan(150);
    expect(at).toBeLessThan(200);
    expect(reach(lesionScene({ pneumothorax: { rightMl: 700, leftMl: 0 } }, 'supine'), 70)).toBeGreaterThan(at + 25);
    expect(reach(supine, 70, 15)).toBeLessThan(at - 6);
  });
  it('sin aire la tabla no dice nada, y el líquido y el aire en el mismo lado se rechazan', () => {
    expect(airAt(lesionScene({ effusion: { rightMl: 500, leftMl: 0 } }, 'supine'), -95, 60)).toBe(0);
    expect(hasLesions({ pneumothorax: { rightMl: 0, leftMl: 0 } })).toBe(false);
    expect(hasLesions(AIR)).toBe(true);
    expect(() => validateLesions({ ...AIR, effusion: { rightMl: 200, leftMl: 0 } })).toThrow(/mismo lado/);
    expect(() => validateLesions({ ...AIR, effusion: { rightMl: 0, leftMl: 200 } })).not.toThrow();
    expect(() => validateLesions({ pneumothorax: { rightMl: 9000, leftMl: 0 } })).toThrow();
  });
  it('la línea que lo encuentra acaba en la pleura parietal, con el espesor del aire; y nada del pulmón la toca', () => {
    const line = (u: number) => {
      const { origin, dir } = rayAt(supine, u, 60);
      return transmissionHitsLine(sceneQuery(supine, BASELINE_INSTANT), origin, dir, 120, 160);
    };
    expect(line(-95).pleura).toMatchObject({ kind: 3 });
    expect(line(-95).pleura!.airMm).toBeGreaterThan(3);
    expect(line(-260).pleura!.airMm).toBe(0);
    expect(LUNG_SURFACE_GLSL).toContain('lungTouch');
  });
  it('el espesor crece con la altura sobre el borde con la pendiente del parámetro', () => {
    const f = supine.lungFill.fill;
    const m: Vec3 = pleuralPoint(supine, -95, 60, 0);
    const up = pleuralAirMm(f, [m[0], m[1] + 10, m[2]], 0) - pleuralAirMm(f, m, 0);
    expect(Math.abs(up)).toBeCloseTo(10 * LUNG_FILL.params.airSlope.value, 0);
  });
});

/** Un cuadro con la pleura a 20 mm y, debajo, arena sembrada por línea: `seed` la cambia. */
function sand(seed: (l: number) => number, noiseDb = 0): SlidingFrame {
  const lines = 128;
  const samples = 512;
  const level = new Float32Array(lines * samples);
  const grain = (s: number, l: number, k: number): number => {
    const h = Math.sin(Math.floor(s / 6) * 12.9898 + Math.floor(l / 3) * 78.233 + k * 37.719) * 43758.5453;
    return h - Math.floor(h);
  };
  for (let s = 0; s < samples; s++)
    for (let l = 0; l < lines; l++)
      level[s * lines + l] = s < 100 ? -40 : s < 104 ? -5 : -55 + 14 * grain(s, l, seed(l)) + noiseDb * grain(s, l, 1000 * Math.random());
  const frame: PolarFrame = { lines, samples, sampleMm: 0.2, level, apexMm: 0, lineStepRad: 0.45, whiteDb: 0 };
  return { frame, pleuraMm: new Array<number>(lines).fill(20.4) };
}
const clip = (seed: (k: number, l: number) => number, noiseDb = 0): SlidingFrame[] =>
  Array.from({ length: BREATH_CLIP.params.frames.value }, (_, k) => sand((l) => seed(k, l), noiseDb));

describe('El deslizamiento, medido en la imagen', () => {
  it('arena que cambia de un cuadro a otro, se desliza; la misma, con el ruido del receptor, no; y las dos cosas, punto pulmonar', () => {
    expect(pleuralSliding(clip((k) => k)).state).toBe('present');
    expect(pleuralSliding(clip(() => 3, 2)).state).toBe('absent');
    expect(pleuralSliding(clip((k, l) => (l < 64 ? 3 : k))).state).toBe('lungPoint');
  });
  it('un tramo suelto no es un punto pulmonar, y sin pleura no se dice nada', () => {
    expect(pleuralSliding(clip((k, l) => (l < 12 ? 3 : k))).state).toBe('present');
    const blind = clip((k) => k).map((f) => ({ ...f, pleuraMm: f.pleuraMm.map(() => 0) }));
    expect(pleuralSliding(blind).state).toBeNull();
  });
  it('entre dos costillas, un tramo quieto basta para no decir que se desliza: con aire, lo que cambia es la sombra de la costilla', () => {
    // tramos de 13 líneas (6 mm): entran `n` desde la 51, y el quieto es el que acaba en la 64
    const window = (n: number, seed: (k: number, l: number) => number) =>
      pleuralSliding(clip(seed).map((f) => ({ ...f, pleuraMm: f.pleuraMm.map((mm, l) => (l >= 51 && l < 51 + 13 * n ? mm : 0)) })));
    const oneStill = (k: number, l: number): number => (l < 64 ? 3 : k);
    for (const n of [2, 3]) {
      const { state, slidingMm, stillMm } = window(n, oneStill);
      expect([slidingMm > 0, stillMm > 0], `${n} tramos`).toEqual([true, true]);
      expect(state, `${n} tramos`).toBeNull();
      expect(window(n, (k) => k).state, `${n} tramos`).toBe('present');
    }
  });
  it('se desliza aunque el pulmón se pare en parte del clip: la pausa del final de la espiración no es un neumotórax', () => {
    expect(pleuralSliding(clip((k) => Math.max(0, k - 9))).state).toBe('present');
  });
});

describe('Lo que el examen hace con ello', () => {
  const lus = protocolById('lus12');
  const quiet: SiteObservation = { count: NaN, confluent: false, unread: 'air', sliding: 'absent' };
  const D1 = lus.zones[0];
  it('la zona queda medida y sin grado: un 0 diría que el pulmón está sano', () => {
    const [z] = evaluateProtocol(lus, new Map([[siteKey(D1.sites[0]), quiet]])).zones;
    expect(z).toMatchObject({ value: 'NE', partial: false, measured: 1 });
    // en otro espacio de la zona el pulmón toca la pared: vale lo que da ahí
    const both = new Map([
      [siteKey(D1.sites[0]), quiet],
      [siteKey(D1.sites[1]), { count: 0, confluent: false }],
    ]);
    expect(evaluateProtocol(lus, both).zones[0]).toMatchObject({ value: 0, partial: false });
  });
  it('los signos salen de lo medido: el punto pulmonar también es una pleura que no se desliza', () => {
    expect(siteSigns(quiet)).toEqual(['noSliding']);
    expect(siteSigns({ ...quiet, sliding: 'lungPoint' })).toEqual(['noSliding', 'lungPoint']);
    expect(siteSigns({ count: NaN, confluent: false, unread: 'effusion', effusion: true, complexEffusion: true })).toEqual([
      'effusion',
      'complexEffusion',
    ]);
    // una pleura sana que se desliza no es ningún signo
    expect(siteSigns({ count: 0, confluent: false, sliding: 'present' })).toEqual([]);
  });
  it('la profundidad insuficiente impide acreditar la irregularidad, la movilidad apical incierta por sí sola no', () => {
    const clip = { count: NaN, confluent: false, irregularPleura: true };
    expect(siteSigns({ ...clip, unread: 'depth' })).toEqual([]);
    expect(siteSigns({ ...clip, unread: 'still' })).toEqual(['irregularPleura']);
    expect(siteSigns({ ...quiet, irregularPleura: true })).toContain('irregularPleura');
    expect(siteSigns({ ...clip, count: 0 })).toContain('irregularPleura');
  });
  it('una lectura no interpretable no confirma abolición del deslizamiento ni punto pulmonar', () => {
    for (const unread of ['bright', 'dark', 'noPleura', 'depth', 'tissue', 'oblique', 'effusion', 'still'] as const)
      for (const sliding of ['absent', 'lungPoint'] as const)
        expect(siteSigns({ count: NaN, confluent: false, unread, sliding }), unread).toEqual([]);
    expect(siteSigns({ count: NaN, confluent: false, sliding: 'absent' })).toEqual([]);
    expect(siteSigns({ count: NaN, confluent: false, sliding: 'absent', unread: 'effusion', effusion: true })).toEqual(['effusion']);
  });

  it('con una línea B no hay aire delante: una pleura quieta está pegada', () => {
    const solid = { lines: [], surfaceMm: [], airMm: 60, tissueMm: 0, fluidMm: 0 };
    const seen = (count: number, state = 'absent') =>
      observe({
        clip: { count, confluent: false, visibleMm: 50, whiteFraction: 0.2, saturated: false },
        solid,
        sliding: { state, slidingMm: 0, stillMm: 40, blocks: [] },
      } as unknown as Parameters<typeof observe>[0]);
    expect(seen(0)).toMatchObject({ unread: 'air', sliding: 'absent' });
    for (const n of [1, 4]) {
      expect(seen(n), `${n}`).toMatchObject({ count: n, sliding: 'absent' });
      expect(seen(n).unread, `${n}`).toBeUndefined();
      expect(siteSigns(seen(n))).toEqual(['noSliding']);
    }
    expect(describeSite(seen(4)).detail).toContain('deslizamiento abolido');
    // quieta en parte y en parte no: con aire a un lado es el punto pulmonar, y con líneas B no dice nada
    expect(seen(0, 'lungPoint')).toMatchObject({ unread: 'air', sliding: 'lungPoint' });
    expect(seen(4, 'lungPoint').sliding).toBeUndefined();
  });
  it('en lo alto de la axila y de la espalda, una pleura quieta no es aire, pero tampoco un 0', () => {
    const at = (region: 'anterior' | 'lateral' | 'posterior', ics: number, state: 'present' | 'absent' | 'lungPoint' | null, count = 0) =>
      observeAt({ region, ics, rib: null, area: 'thorax' }, {
        clip: { count, confluent: false, visibleMm: 50, whiteFraction: 0.2, saturated: false },
        solid: { lines: [], surfaceMm: [], airMm: 60, tissueMm: 0, fluidMm: 0 },
        sliding: state && { state, slidingMm: 0, stillMm: 40, blocks: [] },
      } as unknown as Parameters<typeof observeAt>[1]);
    for (const [region, ics] of [
      ['lateral', 2],
      ['posterior', 3],
    ] as const) {
      for (const state of ['absent', 'lungPoint', null] as const) {
        expect(at(region, ics, state)).toMatchObject({ unread: 'still', count: NaN });
        expect(siteSigns(at(region, ics, state))).toEqual([]);
      }
      expect(at(region, ics, 'present')).toMatchObject({ count: 0, sliding: 'present' });
      expect(at(region, ics, null, 4).count).toBe(4);
      // con líneas B el sitio se lee, pero ahí tampoco dice que la pleura esté pegada
      expect(at(region, ics, 'absent', 4).count).toBe(4);
      expect(at(region, ics, 'absent', 4).sliding).toBeUndefined();
      // un espacio más abajo, y por delante, la pleura quieta sí es un hallazgo
      expect(at(region, ics + 1, 'absent').unread).toBe('air');
    }
    expect(at('anterior', 1, 'absent').unread).toBe('air');
  });
  it('en el mismo sitio, un clip en que no se vio si se desliza no borra la pleura quieta; uno en que se desliza, sí', () => {
    const zero: SiteObservation = { count: 0, confluent: false };
    for (const o of [worse(quiet, zero), worse(zero, quiet), worse(worse(quiet, zero), quiet)])
      expect(o).toMatchObject({ unread: 'air', sliding: 'absent', count: NaN });
    const mobile: SiteObservation = { ...zero, sliding: 'present' };
    for (const clips of [
      [quiet, quiet, mobile],
      [quiet, mobile, quiet],
      [mobile, quiet, quiet],
    ]) {
      expect(clips.reduce(worse)).toMatchObject({ count: 0, sliding: 'present' });
    }
    expect(worse(quiet, { count: 5, confluent: false }).count).toBe(5);
  });
  it('los tabiques apuntan a un exudado; los ecos finos solos, no lo aseguran', () => {
    const fluid: SiteObservation = { count: NaN, confluent: false, unread: 'effusion', effusion: true, complexEffusion: true };
    expect(describeUnread({ ...fluid, septated: true }, D1).detail).toContain('Tabiques: orientan a exudado');
    expect(describeUnread(fluid, D1).detail).toContain('un trasudado también puede tenerlos');
  });
});

describe('Los tabiques de fibrina', () => {
  it('en un corte hay lóculos cerrados de áreas desiguales y septos finos de grosor variable (113)', () => {
    const n = 200;
    const open = new Uint8Array(n * n);
    let thin = Infinity,
      thick = 0;
    for (let i = 0; i < n * n; i++) {
      const h = fibrinAt([-145 + (i % n) / 2, -40, -60 + Math.floor(i / n) / 2], 1);
      // Corte cada medio mm. Media altura de la lámina gaussiana.
      if (h.amount * Math.exp(-0.5 * (h.distance / h.width) ** 2) < 0.5) open[i] = 1;
      else {
        thin = Math.min(thin, h.width);
        thick = Math.max(thick, h.width);
      }
    }
    // Hay caras comprimidas por debajo del mínimo de la variación de espesor sin deformar.
    expect(thin).toBeLessThan(PLEURAL_FIBRIN.params.sheetMm.value * (1 - PLEURAL_FIBRIN.params.thicknessVariation.value));
    expect(thick).toBeGreaterThan(0.5);
    expect(thick).toBeLessThan(0.6);
    // Áreas del líquido comunicado por los cuatro lados. Excluir los lóculos cortados por el marco.
    const area: number[] = [];
    for (let k = 0; k < open.length; k++) {
      if (!open[k]) continue;
      const queue = [k];
      open[k] = 0;
      let edge = false;
      for (let j = 0; j < queue.length; j++) {
        const i = queue[j];
        if (i < n || i >= n * (n - 1) || i % n === 0 || i % n === n - 1) edge = true;
        for (const a of [i - n, i + n, i - 1, i + 1])
          if (open[a] && (Math.abs(a - i) === n || Math.floor(a / n) === Math.floor(i / n))) {
            open[a] = 0;
            queue.push(a);
          }
      }
      if (!edge && queue.length >= 40) area.push(queue.length / 4);
    }
    expect(area.length).toBeGreaterThan(5);
    expect(Math.max(...area)).toBeGreaterThan(2 * Math.min(...area));
  });
  it('la distancia a la lámina es la de su cero: avanzar por la normal la anula', () => {
    for (let i = 0; i < 60; i++) {
      const m: Vec3 = [-90 + 3.1 * i, 20 - 1.7 * i, -30 + 2.3 * i];
      const h = fibrinAt(m, 1);
      expect(Math.hypot(...h.normal)).toBeLessThanOrEqual(1 + 1e-9);
      if (Math.abs(h.distance) > 1.5) continue;
      const q = m.map((x, k) => x - h.distance * h.normal[k]) as unknown as Vec3;
      expect(Math.abs(fibrinAt(q, 1).distance)).toBeLessThan(0.35);
    }
  });
  it('207: la normal sigue el gradiente en ambas caras de los septos deformados', () => {
    // En este corte la cizalla lleva una membrana a menos de 0,1 mm del punto.
    expect(Math.abs(fibrinAt([-122, -40, -54], 1).distance)).toBeLessThan(0.1);
    let n = 0;
    for (let i = 0; i < 1000; i++) {
      const m: Vec3 = [-140 + (i % 100), -40 + Math.sin(i), -60 + i / 10];
      const h = fibrinAt(m, 1);
      if (Math.abs(h.distance) > 0.05 || Math.abs(h.distance) < 0.001) continue;
      const grad = m.map((_, j) => {
        const at = (d: number) => fibrinAt(m.map((x, k) => (k === j ? x + d : x)) as Vec3, 1).distance;
        return (at(1e-4) - at(-1e-4)) / 2e-4;
      });
      expect(Math.hypot(...grad.map((x, j) => x - h.normal[j]))).toBeLessThan(0.01);
      n++;
    }
    expect(n).toBeGreaterThan(4);
  });

  it('208: al interrumpirse el depósito se afina la lámina sin trasladarla', () => {
    let edges = 0;
    for (let i = 0; i < 300; i++) {
      const m: Vec3 = [-120 + i / 3, -30 + i / 5, -40];
      const h = fibrinAt(m, 0.5),
        full = fibrinAt(m, 1);
      expect(h.distance).toBe(full.distance);
      expect(h.normal).toEqual(full.normal);
      if (h.amount > 0 && h.amount < 1) {
        expect(h.width).toBeGreaterThan(0);
        expect(h.width).toBeLessThan(full.width);
        edges++;
      }
      expect(fibrinAt(m, 0).width).toBe(0);
    }
    expect(edges).toBeGreaterThan(10);
  });

  it('sin tabicación no hay fibrina; con más, ocupa más líquido', () => {
    const share = (s: number): number => {
      let n = 0;
      for (let i = 0; i < 400; i++) n += fibrinAt([-150 + i * 0.7, -40 + i * 0.31, 20 - i * 0.43], s).amount;
      return n / 400;
    };
    expect(share(0)).toBe(0);
    expect(share(0.4)).toBeLessThan(share(0.8));
    expect(share(1)).toBeGreaterThan(0.75);
  });
  it('decisión 97: el contenido del líquido se mueve con la respiración y el latido, y en espiración y telediástole está quieto', () => {
    const S = PLEURAL_FIBRIN.params;
    const pts = Array.from({ length: 200 }, (_, i): Vec3 => [-140 + 1.3 * i, -60 + 0.9 * i, -40 + 1.1 * i]);
    for (const m of pts) expect(Math.hypot(...fluidSway(m, 0, 0))).toBe(0);
    // nunca más que su parámetro por eje, y casi siempre algo: es un vaivén de milímetros
    const breath = pts.map((m) => fluidSway(m, 16, 0));
    const reach = S.swayPerDescent.value * 16;
    for (const d of breath) for (const x of d) expect(Math.abs(x)).toBeLessThanOrEqual(reach + 1e-9);
    expect(Math.max(...breath.map((d) => Math.hypot(...d)))).toBeGreaterThan(0.8 * reach);
    for (const m of pts) for (const x of fluidSway(m, 0, 1)) expect(Math.abs(x)).toBeLessThanOrEqual(S.swayPulseMm.value + 1e-9);
    // dos puntos a media celda se mueven en sentidos distintos: una lámina se dobla, no se traslada entera
    const a = fluidSway([0, 0, 0], 16, 0);
    const far = [0.5, 1, 1.5].map((k) => fluidSway([k * S.swayCellMm.value, 0, 0], 16, 0));
    expect(Math.min(...far.map((b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))).toBeLessThan(0);
    // los ecos finos flotan sueltos: se mueven más que las láminas
    expect(S.debrisDrift.value).toBeGreaterThan(1);
    for (const line of [
      `${S.swayPerDescent.value.toFixed(4)}*uResp.x`,
      `${S.swayPulseMm.value.toFixed(4)}*uLungPulse.x`,
      `vec3 md = fluidMaterial(m, ${S.debrisDrift.value.toFixed(4)}, slopes);`,
      'm = fluidMaterial(m, 1.0, slopes);',
      's = transportedSheet(s, slopes, width);',
    ])
      expect(PLEURAL_FIBRIN_GLSL, line).toContain(line);
  });
  it('lo que lleva el líquido llega a la tabla de la GPU, y un derrame simple no lleva nada', () => {
    const complex = lesionScene({ effusion: { rightMl: 900, leftMl: 0, septation: 1, debris: 0.8 } }, 'sitting').lungFill.fill;
    expect(contentOf(complex, -1)[0]).toBe(1);
    expect(contentOf(complex, -1)[1]).toBeCloseTo(0.8, 6);
    expect(contentOf(lesionScene({ effusion: { rightMl: 900, leftMl: 0 } }, 'sitting').lungFill.fill, -1)).toEqual([0, 0]);
    expect(PLEURAL_FIBRIN_GLSL).toContain(`sceneTexel(${LUNG_FILL_BASE + FIBRIN_HEADER} + (m.x < 0.0 ? 0 : 1))`);
    expect(() => validateLesions({ effusion: { rightMl: 1, leftMl: 0, septation: 2 } })).toThrow();
    expect(PLEURAL_FIBRIN.params.debrisEcho.value).toBeLessThan(PLEURAL_FIBRIN.params.sheetEcho.value);
  });
});

describe('Lo que lleva el derrame, medido en la imagen', () => {
  const ROWS = 80;
  const L = 60;
  const K = { dark: -56, strong: -13, floor: -70 };
  /** Líquido de la celda 20 a la 50 con tejido detrás, y lo que `extra` ponga encima. */
  const grid = (extra: (j: number, l: number) => number | null, fluid = -70) => {
    const level = new Float32Array(ROWS * L);
    for (let j = 0; j < ROWS; j++) for (let l = 0; l < L; l++) level[j * L + l] = extra(j, l) ?? (j < 20 ? -41 : j < 50 ? fluid : -40);
    return { rows: ROWS, lines: L, level, peak: level };
  };
  const read = (c: ReturnType<typeof grid>) =>
    fluidContent(
      c,
      K,
      Array.from({ length: L }, (_, l) => (c.level[20 * L + l] <= K.dark ? fluidRun(c, K, 20, l) : null)),
      new Array<boolean>(L).fill(true),
      () => 0.6,
    );
  const inFluid = (j: number): boolean => j >= 20 && j < 50;
  it('limpio: ni tabiques ni ecos', () => {
    const r = read(grid(() => null));
    expect(r).toEqual({ septa: 0, echoDb: 0 });
    expect(isComplexFluid(r)).toBe(false);
  });
  it('una lámina que cruza el líquido, y la que corre con el haz, son tabiques; y el líquido sigue detrás', () => {
    const across = grid((j, l) => (inFluid(j) && Math.abs(j - 34 - 0.1 * l) < 1 ? -30 : null));
    expect(read(across).septa).toBe(1);
    expect(fluidRun(across, K, 20, 10).end).toBe(50);
    expect(read(grid((j, l) => (inFluid(j) && Math.abs(l - 30) < 2 ? -30 : null))).septa).toBe(1);
  });
  it('un punto suelto no lo es, ni lo es un espejo con negro detrás: eso es el pulmón', () => {
    expect(read(grid((j, l) => (Math.abs(j - 34) < 1 && Math.abs(l - 30) < 3 ? -30 : null))).septa).toBe(0);
    expect(read(grid((j) => (j === 34 ? -8 : null))).septa).toBe(0);
  });
  it('turbio: más claro que el negro de la pantalla', () => {
    const r = read(grid(() => null, -62));
    expect(r.echoDb).toBe(8);
    expect(isComplexFluid(r)).toBe(true);
  });
});

it('203: detritos y láminas tienen cuadraturas independientes incluso a desplazamiento nulo', () => {
  let xy = 0,
    xx = 0,
    yy = 0;
  for (let i = 0; i < 4096; i++) {
    const p: Vec3 = [-145 + (i % 64), -40, -60 + Math.floor(i / 64)];
    const value = (s: number, d: number) => pleuralFluidField([0, 0], p, [1, 0, 0], 1, [s, d], [0, 1, 0], 0, 0, 3.1, 0.4);
    const x = value(1, 0)[1],
      y = value(0, 1)[1];
    if (i === 0) expect(pleuralFluidField([0.3, -0.6], p, [1, 0, 0], 1, [0, 0], [0, 1, 0], 0, 0, 3.1, 0.4)).toEqual([0.3, -0.6]);
    xy += x * y;
    xx += x * x;
    yy += y * y;
  }
  expect(Math.abs(xy) / Math.sqrt(xx * yy)).toBeLessThan(0.1);
});

it('203: la fase y el módulo de la fibrina no replican detritos en nodos desplazados', () => {
  expect(PLEURAL_FIBRIN_GLSL).toContain('uSeed + (57.0 + TISSUE_SALT_STEP)');
  const field = (x: number, y: number, z: number, salt: number) => scattererField([x, y, z], 1, 3.1 + salt);
  for (const offset of [0, 2, Math.round(SHEET_SALT - DEBRIS_SALT)]) {
    let phase = 0,
      delta = 0;
    for (let i = 0; i < 256; i++) {
      const a = field(-3, 4, i, SHEET_SALT);
      const b = field(-3, 4 + offset, i, DEBRIS_SALT);
      phase += (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b));
      delta += Math.abs(Math.hypot(...a) - Math.hypot(...field(-3 + offset, 4, i, DEBRIS_SALT)));
    }
    expect(Math.abs(phase / 256)).toBeLessThan(0.2);
    expect(delta / 256).toBeGreaterThan(0.1);
  }
});

it('222: la curvatura lateral desplaza la lámina sin abrir una fisura', () => {
  // Antes de la segunda cizalla, la membrana pasaba a 0,395 mm de este centro.
  const p: Vec3 = [-106, -40, 10];
  const h = fibrinAt(p, 1);
  expect(Math.abs(h.distance)).toBeLessThan(0.03);
  const step = 0.0001; // Menor que la distancia al tabique para no cruzar su plano medio.
  for (let j = 0; j < 3; j++) {
    const at = (delta: number) => fibrinAt(p.map((x, k) => (k === j ? x + delta : x)) as Vec3, 1).distance;
    expect(Math.abs((at(step) - at(-step)) / (2 * step) - h.normal[j])).toBeLessThan(0.01);
  }
});

it('223: el calibre varía a lo largo de una línea de fase constante de la primera onda de espesor', () => {
  // En el espacio previo a WAVES, recorrer la dirección ortogonal a k0 + k2 en el plano xy.
  // Para no confundir el calibre basal con la compresión medimos sobre caras con normal sin estirar.
  const widths: number[] = [];
  const P = PLEURAL_FIBRIN.params;
  const q = Math.PI / P.cellMm.value;
  for (let t = -50; t <= 50; t++) {
    const x = -106 + t * (0.31 + 0.89 * 0.72),
      y = -40 - t * (0.42 + 0.89 * 0.58),
      z = 10;
    const mx = x - P.sheetMm.value * Math.sin(0.052 * y + 0.071 * z + 2.9);
    const m: Vec3 = [mx, y, z - P.sheetMm.value * Math.sin(0.061 * mx + 0.083 * y + 0.4)];
    const h = fibrinAt(m, 1);
    if (h.amount < 1) continue;
    const a = q * (0.42 * x + 0.31 * y + 0.85 * z) + 0.7;
    const b = q * 1.13 * (-0.71 * x + 0.55 * y + 0.44 * z) + 2.1;
    const c = q * 0.89 * (0.58 * x + 0.72 * y - 0.38 * z) + 4.4;
    const limit = P.sheetMm.value * (1 + (P.thicknessVariation.value * (Math.sin(a + c) + Math.sin(b - a))) / 2);
    // Los vectores de la tabla se redondean a seis decimales.
    expect(h.width).toBeLessThanOrEqual(limit + 0.0001);
    if (Math.abs(h.width - limit) < 0.0001) widths.push(h.width);
  }
  expect(widths.length).toBeGreaterThan(8);
  expect(Math.max(...widths) - Math.min(...widths)).toBeGreaterThan(0.1);
});

it('222–223: la GPU curva en dos ejes, transporta la normal en orden inverso y combina los espesores', () => {
  const a = PLEURAL_FIBRIN.params.sheetMm.value.toFixed(4);
  let cursor = -1;
  for (const line of [
    'm.z += ' + a + ' * sin(angle);',
    'float bend=dot(m.yz,shear2)',
    'm.x+=' + a + '*sin(bend);',
    'g.yz += g.x * ' + a + ' * cos(bend) * shear2;',
    'g.xy += g.z * ' + a + ' * cos(angle) * shear;',
  ]) {
    const i = PLEURAL_FIBRIN_GLSL.indexOf(line);
    expect(i, line).toBeGreaterThan(cursor);
    cursor = i;
  }
  expect(PLEURAL_FIBRIN_GLSL).toContain('0.5*(sin(x.x + x.z)+sin(x.y-x.x))');
});
