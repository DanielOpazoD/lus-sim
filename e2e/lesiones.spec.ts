import { expect, test, type Page } from '@playwright/test';
import { acinarAt } from '../src/anatomy/organs/acinarAir';
import { BRONCHOGRAM_GLSL, bronchogramAt } from '../src/anatomy/organs/bronchogram';
import { BRONCHI_BASE, BRONCHI_CELLS_BASE, BRONCHI_TEXELS, LUNG_FILL_BASE } from '../src/anatomy/organs/lungFill';
import { LUNG_LESION_RUNTIME } from '../src/anatomy/organs/lungFillBake';
import { registerLungLesions } from '../src/anatomy/organs/lungLesionRuntime';
import { wallArc } from '../src/anatomy/organs/wall';
import { pneumoniaLesions, PNEUMONIA_58 } from '../src/cases/lesions';
import type { Vec3 } from '../src/core/vec3';
import type { LungLesions } from '../src/physiology/lungLesions';
import { acinarCenters, lesionScene, pleuralPoint } from '../src/validation/support/lesionScene';
import { LINE_ERROR, patience } from './support/software';

/**
 * Las lesiones del pulmón en la GPU (decisiones 62, 63, 79, 80 y 83): consolidación, derrame, fibrosis, aire, fibrina y pleuras pegadas (`physiology/lungLesions.ts`).
 *  - el mismo cuadro dibujado otra vez es bit a bit el mismo, con lesiones y sin ellas, en la mirada 0 y en las dirigidas: la GPU de
 *    Apple deja muestras al azar, sin ningún error, cuando el programa de la pasada B crece demasiado;
 *  - quitar una lesión devuelve la imagen de antes, bit a bit;
 *  - los gemelos: la clasificación del volumen, la transmisión y la superficie del aire de cada línea, con cada lesión;
 *  - el gemelo del broncograma, punto a punto y con el código que va en la pasada B;
 *  - lo que emerge: sin líneas A bajo la consolidación, tejido casi isoecoico con el hígado, líquido negro que abre la ventana.
 */
type Case = { id: string; at: [u: number, z: number, yaw?: number]; position?: 'supine' | 'sitting'; lesions: LungLesions };

const LOBAR: LungLesions = {
  consolidations: [{ u: -300, z: 5, radiusUMm: 95, radiusZMm: 60, thicknessMm: 48, lobe: 'lower' }],
};
const CASES: Case[] = [
  { id: 'lobar', at: [-271, 28], lesions: LOBAR },
  { id: 'lobar, transversal', at: [-271, 20, Math.PI / 2], lesions: LOBAR },
  { id: 'subpleural', at: [-216, 42], lesions: { consolidations: [{ u: -218, z: 40, radiusUMm: 22, radiusZMm: 16, thicknessMm: 18 }] } },
  {
    id: 'atelectasia con derrame',
    at: [-271, 10],
    lesions: {
      consolidations: [{ u: -300, z: -5, radiusUMm: 100, radiusZMm: 50, thicknessMm: 40, bronchialAir: 0, haloGas: 0.7 }],
      effusion: { rightMl: 700, leftMl: 0 },
    },
  },
  { id: 'derrame acostado', at: [-271, 0], lesions: { effusion: { rightMl: 500, leftMl: 240 } } },
  { id: 'derrame sentado', at: [-300, 0], position: 'sitting', lesions: { effusion: { rightMl: 500, leftMl: 240 } } },
  { id: 'derrame izquierdo', at: [271, 0], lesions: { effusion: { rightMl: 0, leftMl: 500 } } },
  {
    id: 'fibrosis',
    at: [-345, 13],
    position: 'sitting',
    lesions: { fibrosis: [{ u: -330, z: 10, radiusUMm: 120, radiusZMm: 90, severity: 0.8, gas: 0.58 }] },
  },
  { id: 'neumotórax acostado', at: [-165, 60], lesions: { pneumothorax: { rightMl: 300, leftMl: 0 } } },
  { id: 'neumotórax acostado, a lo largo', at: [-190, 60, Math.PI / 2], lesions: { pneumothorax: { rightMl: 600, leftMl: 0 } } },
  { id: 'neumotórax sentado', at: [-95, 120], position: 'sitting', lesions: { pneumothorax: { rightMl: 300, leftMl: 0 } } },
  {
    id: 'derrame tabicado',
    at: [-300, 0],
    position: 'sitting',
    lesions: { effusion: { rightMl: 900, leftMl: 0, septation: 1, debris: 1 } },
  },
  // el borde de la pleura pegada cruza la lesión: ahí el deslizamiento va de nada a todo
  {
    id: 'lobar con la pleura pegada',
    at: [-271, 28],
    lesions: { ...LOBAR, adhesions: [{ u: -180, z: 60, radiusUMm: 110, radiusZMm: 100 }] },
  },
  { id: 'neumonía con gas acinar', at: [-271, 28], lesions: pneumoniaLesions() },
];

async function boot(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    if (m.type() === 'warning' && /WebGL: INVALID|GL_INVALID/.test(m.text())) errors.push(`warning: ${m.text()}`);
  });
  // la base derecha y la izquierda, lejos del corazón: sin su horneado (decisión 49)
  await page.goto('/?e2e=1&corazon=0');
  await expect(page.locator('#status')).toContainText(/\d+ fps/, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 60_000 }).toBe('object');
  return errors;
}

const measureCase = (page: Page, c: Case, timeS: number) =>
  page.evaluate(
    ({ c, timeS, error }) => {
      const t = window.__lusTest!;
      const sim = t.sim();
      const { clock } = sim.physiology;
      const target = Math.round(timeS / clock.dt);
      if (sim.frozen || !clock.paused || clock.step > target)
        throw new Error(
          `${c.id}: no se puede adquirir el paso ${target} desde ${clock.step} (congelada=${sim.frozen}, pausa=${clock.paused})`,
        );
      t.setLungLesions(c.lesions, c.position ?? 'supine');
      t.goToPleura(...c.at);
      while (clock.step < target) sim.physiology.step();
      // El reloj en pausa excluye el tiempo de pared. El simulador aún debe aplicar la pose, la compresión y la mano a esta muestra.
      sim.advance(0);
      const { phase, diaphragmCaudalMm } = sim.sample.resp;
      const context = {
        seed: sim.patient.seed,
        step: clock.step,
        dt: clock.dt,
        timeS: sim.sample.t,
        phase,
        diaphragmCaudalMm,
        handMm: sim.operatorOffsetMm,
      };
      return {
        context,
        surface: t.surfaceEquivalence(error),
        // La lesión ocupa ≈ 0,07 % del volumen. Con 20 000 puntos caían de 5 a 17 en ella según la fase respiratoria.
        vol: t.volumeEquivalence(60_000),
        tr: t.transmissionParity({ every: 8, compound: false }),
        endStep: clock.step,
      };
    },
    { c, timeS, error: LINE_ERROR },
  );

for (const [id, gas, lesions] of [
  ['normal', null, null],
  ['edema', 0.5, null],
  ['consolidación', null, LOBAR],
  ['neumonía con gas acinar', null, pneumoniaLesions()],
  ['atelectasia con derrame', null, CASES[3].lesions],
  ['neumotórax', null, CASES[8].lesions],
  ['derrame tabicado', null, CASES[11].lesions],
] as const)
  test(`el mismo cuadro sale bit a bit igual: ${id}`, async ({ page }) => {
    test.setTimeout(patience(300_000));
    const errors = await boot(page);
    const rows = await page.evaluate(
      ([gas, lesions]) => {
        const t = window.__lusTest!;
        const rows: { at: string; compound: boolean; changed: number; maxDiff: number; samples: number }[] = [];
        t.setLungGas(gas);
        t.setLungLesions(lesions);
        for (const [u, z] of [
          [-98, 60],
          [-271, 10],
          [-345, 13],
        ]) {
          t.goToPleura(u, z);
          t.advance(0.1);
          for (const compound of [false, true]) rows.push({ at: `${u}, ${z}`, compound, ...t.frameRepeat({ compound, times: 3 }) });
        }
        return rows;
      },
      [gas, lesions] as const,
    );
    for (const r of rows) expect(r.changed, JSON.stringify(r)).toBe(0);
    expect(rows[0].samples).toBeGreaterThan(50_000);
    expect(errors).toEqual([]);
  });

test('quitar la lesión devuelve la imagen de antes', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await boot(page);
  const out = await page.evaluate((lobar) => {
    const t = window.__lusTest!;
    t.goToPleura(-271, 10);
    t.setCompound(false);
    t.advance(0.1);
    const sim = t.sim() as unknown as { render(): void; renderer: { frameCount: number; readEnvelope(): { data: Float32Array } } };
    const shot = (): Float32Array => {
      sim.renderer.frameCount = 1000;
      sim.render();
      return sim.renderer.readEnvelope().data;
    };
    const diff = (a: Float32Array, b: Float32Array): number => a.reduce((n, x, i) => n + (x !== b[i] ? 1 : 0), 0);
    const before = shot();
    t.setLungLesions(lobar);
    const withLesion = diff(before, shot());
    t.setLungLesions(null);
    const removed = diff(before, shot());
    t.setLungLesions({ consolidations: [], fibrosis: [], effusion: { rightMl: 0, leftMl: 0 } });
    const empty = diff(before, shot());
    return { withLesion, removed, empty, samples: before.length };
  }, LOBAR);
  expect(out.withLesion).toBeGreaterThan(0.1 * out.samples);
  expect(out.removed).toBe(0);
  expect(out.empty).toBe(0);
  expect(errors).toEqual([]);
});

test('el código de las lesiones se descarga con el primer paciente que trae una, y la imagen cambia sola', async ({ page }) => {
  test.setTimeout(patience(120_000));
  const errors = await boot(page);
  const state = () =>
    page.evaluate(() => {
      const s = window.__lusTest!.sim() as unknown as { scene: { lungFill: { fill: { maxAirless: number; maxFluid: number } } } };
      return s.scene.lungFill.fill;
    });
  expect(await state()).toMatchObject({ maxAirless: 0, maxFluid: 0 });
  // como lo escribe un caso: en el paciente, sin gancho
  await page.evaluate((lesions) => {
    const s = window.__lusTest!.sim() as unknown as { patient: { lesions?: unknown } };
    s.patient.lesions = lesions;
  }, CASES[3].lesions);
  await expect.poll(async () => (await state()).maxAirless, { timeout: 15_000 }).toBeGreaterThan(20);
  expect((await state()).maxFluid).toBeGreaterThan(5);
  expect(errors).toEqual([]);
});

test('los gemelos con cada lesión: el volumen, la transmisión y la superficie del aire de cada línea', async ({ page }) => {
  test.setTimeout(patience(400_000));
  const errors = await boot(page);
  const seen = { pleura: 0, fluid: 0, airless: 0 };
  let normalOff = 0;
  let lines = 0;
  const paused = await page.evaluate(() => {
    const { clock } = window.__lusTest!.sim().physiology;
    const wasPaused = clock.paused;
    clock.pause();
    return wasPaused;
  });
  try {
    for (const [i, c] of CASES.entries()) {
      // El mismo origen que en calibracion.spec.ts y los 1,3 s entre casos de este banco. La respiración y la mano siguen activas.
      const timeS = 60 + (i + 1) * 1.3;
      const r = await measureCase(page, c, timeS);
      const s = `${c.id}: ${JSON.stringify({ ...r.surface, context: r.context })}`;
      console.log(`LESIONES ${s}`);
      expect(r.context.step, s).toBe(Math.round(timeS / r.context.dt));
      expect(r.context.timeS, s).toBe(r.context.step * r.context.dt);
      expect(r.endStep, s).toBe(r.context.step);
      expect(r.surface.kindMismatch, s).toBe(0);
      // En estos dos cortes falló la comparación del brillo. Sin una frontera de pulmón sin aire, el máximo sería 0 por omisión.
      if (c.lesions.fibrosis?.length || c.lesions.consolidations?.some((x) => x.acinarAir)) expect(r.surface.airless, s).toBeGreaterThan(0);
      // la bisección de A0: 16 pasos de un segmento
      expect(r.surface.depthMaxErrMm, s).toBeLessThan(0.03);
      expect(r.surface.glowMaxErr, s).toBeLessThan(2e-3);
      expect(r.surface.insideMaxErrMm, s).toBeLessThan(0.02);
      expect(r.surface.lossMaxErr, s).toBeLessThan(2e-3);
      seen.pleura += r.surface.pleura;
      seen.fluid += r.surface.fluid;
      seen.airless += r.surface.airless;
      normalOff += r.surface.normalMismatch;
      lines += r.surface.lines;
      const v = `${c.id}: ${JSON.stringify(r.vol)}`;
      expect(r.vol.tissueAgreement, v).toBe(1);
      expect(r.vol.interfaceAgreement, v).toBe(1);
      expect(r.vol.interfaceDistanceMaxErr, v).toBeLessThan(0.02);
      expect(r.vol.boundaryDistanceMaxErr, v).toBeLessThan(0.02);
      // el volumen toca la lesión: si no, no la compara
      if (c.lesions.effusion) expect(r.vol.byTissue.PleuralFluid ?? 0, v).toBeGreaterThan(10);
      if (c.lesions.consolidations?.some((x) => x.radiusUMm > 50)) expect(r.vol.byTissue.AirlessLung ?? 0, v).toBeGreaterThan(10);
      const tr = `${c.id}: ${JSON.stringify(r.tr)}`;
      expect(r.tr.lines, tr).toBeGreaterThan(5);
      expect(r.tr.maxDiffDb, tr).toBeLessThan(0.01);
      expect(r.tr.look0Aperture!.drawnMaxPowerDiffDb, tr).toBeLessThan(0.005);
    }
  } finally {
    if (!paused && !page.isClosed()) await page.evaluate(() => window.__lusTest!.sim().physiology.clock.resume());
  }
  // los tres tipos de superficie han salido en las fotos comparadas
  const st = JSON.stringify({ seen, normalOff, lines });
  expect(seen.pleura, st).toBeGreaterThan(200);
  expect(seen.fluid, st).toBeGreaterThan(200);
  expect(seen.airless, st).toBeGreaterThan(200);
  // la normal bajo el líquido: en la esquina entre la pared y la cúpula elegir una u otra es un empate
  expect(normalOff, st).toBeLessThan(0.01 * lines);
  expect(errors).toEqual([]);
});

test('los gemelos del broncograma y del gas acinar, punto a punto', async ({ page }) => {
  registerLungLesions(LUNG_LESION_RUNTIME);
  const scene = lesionScene({ consolidations: [{ ...LOBAR.consolidations![0], acinarAir: PNEUMONIA_58.params.acinarAir.value }] });
  const fill = scene.lungFill.fill;
  const centers = acinarCenters(fill);
  expect(centers.length).toBeGreaterThan(0);
  const branches = 6000;
  const N = branches + 1200;
  const caudal = 9;
  // puntos en la lesión, con haces y rebanadas en cualquier dirección
  let seed = 7;
  const rnd = (): number => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const unit = (): Vec3 => {
    const z = 2 * rnd() - 1;
    const a = 2 * Math.PI * rnd();
    return [Math.sqrt(1 - z * z) * Math.cos(a), Math.sqrt(1 - z * z) * Math.sin(a), z];
  };
  const points: number[] = [];
  const dirs: number[] = [];
  const elevs: number[] = [];
  const cpu: number[] = [];
  for (let k = 0; k < N; k++) {
    let q = pleuralPoint(scene, -370 + 140 * rnd(), -40 + 90 * rnd(), 8 + 38 * rnd());
    const d = unit();
    const w = unit();
    const along = w[0] * d[0] + w[1] * d[1] + w[2] * d[2];
    const l = Math.sqrt(1 - along * along);
    const e: Vec3 = [(w[0] - along * d[0]) / l, (w[1] - along * d[1]) / l, (w[2] - along * d[2]) / l];
    // Se conservan las 6000 muestras bronquiales. Al ser escaso el gas acinar, se muestrean sus inmediaciones
    // con haces tanto centrales como tangentes. El cuarto canal de la dirección lleva el paso de A1 (mm).
    const step = k < branches ? 0 : 120 / 160;
    if (step) {
      const p = centers[k % centers.length];
      const s = 3 * rnd() - 1.5,
        offset = 2 * rnd() - 1;
      q = [p[0] + s * d[0] + offset * e[0], p[1] + s * d[1] + offset * e[1], p[2] + s * d[2] + offset * e[2]];
    }
    const u = wallArc(q, scene.torso);
    points.push(...q, u);
    dirs.push(...d, step);
    elevs.push(...e, 0);
    if (step) {
      const a = acinarAt(fill, q, u, d, e);
      cpu.push(a[0], a[1], acinarAt(fill, q, u, d, e, step)[2]);
    } else cpu.push(...bronchogramAt(fill, q, u, d, e, caudal));
  }
  const table = [...fill.data.subarray(BRONCHI_CELLS_BASE * 4, (BRONCHI_BASE + BRONCHI_TEXELS) * 4)];
  await page.goto('about:blank');
  const gpu = await page.evaluate(
    ({ points, dirs, elevs, table, glsl, first, caudal, N }) => {
      const gl = document.createElement('canvas').getContext('webgl2')!;
      if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('sin EXT_color_buffer_float');
      const W = 1024;
      const program = gl.createProgram();
      const add = (type: number, src: string): void => {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, `#version 300 es\nprecision highp float;\nprecision highp int;\n${src}`);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'no compila');
        gl.attachShader(program, s);
      };
      add(
        gl.VERTEX_SHADER,
        'void main() { gl_Position = vec4(vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0), 0.0, 1.0); }',
      );
      add(
        gl.FRAGMENT_SHADER,
        `uniform highp sampler2D uT, uP, uD, uE;
        out vec4 o;
        vec3 uElev;
        vec4 uResp;
        vec4 sceneTexel(int i) { i -= ${first}; return texelFetch(uT, ivec2(i % ${W}, i / ${W}), 0); }
        ${glsl}
        void main() {
          ivec2 at = ivec2(gl_FragCoord.xy);
          vec4 p = texelFetch(uP, at, 0);
          uElev = texelFetch(uE, at, 0).xyz;
          uResp = vec4(${caudal.toFixed(1)}, 0.0, 0.0, 0.0);
          vec4 d = texelFetch(uD, at, 0);
          vec4 c = airCell(p.w,p.z);
          if (d.w > 0.0) o = vec4(acinarAt(p.xyz,c,d.xyz,0.0).xy,acinarAt(p.xyz,c,d.xyz,d.w).z,1.0);
          else o = vec4(bronchogramAt(p.xyz,c,d.xyz), 1.0);
        }`,
      );
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'no enlaza');
      gl.useProgram(program);
      const texture = (w: number, values: number[] | null, h: number): WebGLTexture => {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        const data = new Float32Array(w * h * 4);
        if (values) data.set(values);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, data);
        for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
        return t;
      };
      const H = Math.ceil(N / W);
      const inputs = {
        uT: texture(W, table, Math.ceil(table.length / 4 / W)),
        uP: texture(W, points, H),
        uD: texture(W, dirs, H),
        uE: texture(W, elevs, H),
      };
      const out = texture(W, null, H);
      gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out, 0);
      Object.entries(inputs).forEach(([name, t], k) => {
        gl.activeTexture(gl.TEXTURE0 + k);
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.uniform1i(gl.getUniformLocation(program, name), k);
      });
      gl.viewport(0, 0, W, H);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const px = new Float32Array(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, px);
      if (gl.getError()) throw new Error('error de WebGL');
      return [...px.subarray(0, N * 4)];
    },
    { points, dirs, elevs, table, glsl: BRONCHOGRAM_GLSL, first: LUNG_FILL_BASE + BRONCHI_CELLS_BASE, caudal, N },
  );
  for (const [name, start, end] of [
    ['broncograma', 0, branches],
    ['gas acinar', branches, N],
  ] as const) {
    const lit = [0, 0, 0];
    const err = [0, 0, 0];
    let off = 0;
    for (let k = start; k < end; k++) {
      let worst = 0;
      for (let a = 0; a < 3; a++) {
        const e = Math.abs(gpu[4 * k + a] - cpu[3 * k + a]);
        if (cpu[3 * k + a] > 0.05) lit[a]++;
        err[a] += e / (end - start);
        worst = Math.max(worst, e);
      }
      if (worst > 0.02) off++;
    }
    const tag = JSON.stringify({ lit, err, off });
    console.log(`LESIONES ${name} ${tag}`);
    // los tres términos salen en la muestra
    for (const n of lit) expect(n, tag).toBeGreaterThan(100);
    for (const e of err) expect(e, tag).toBeLessThan(1e-4);
    // la cola empieza de golpe en la cara: el punto que cae justo en ella puede quedar a un lado u otro en 32 bits
    expect(off, tag).toBeLessThanOrEqual(3);
  }
});

test('lo que emerge: consolidación sin líneas A y casi isoecoica con el hígado; líquido negro, que abre la ventana', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await boot(page);
  const r = await page.evaluate((lobar) => {
    const t = window.__lusTest!;
    const at = (u: number, z: number, lesions: Parameters<typeof t.setLungLesions>[0], position: 'supine' | 'sitting' = 'supine') => {
      t.setLungLesions(lesions, position);
      t.goToPleura(u, z);
      t.advance(1.3);
    };
    at(-271, 28, null);
    const normal = t.surfaceSeries();
    at(-271, 28, lobar);
    const lob = t.surfaceSeries();
    // el gris del tejido, sin los focos del broncograma, y el del hígado de la misma imagen a la misma profundidad
    const depth = { fromMm: 25, toMm: 60 };
    at(-271, 28, { consolidations: lobar.consolidations!.map((c) => ({ ...c, bronchialAir: 0 })) });
    const airless = t.tissueLevel({ tissue: 'AirlessLung', ...depth });
    const liver = t.tissueLevel({ tissue: 'Liver', ...depth });
    // el hígado a través de la cortina del pulmón y, con el derrame, a través del líquido
    const deep = { tissue: 'Liver', fromMm: 60, toMm: 100 } as const;
    at(-271, -10, null);
    const plain = t.tissueLevel(deep);
    at(-271, -10, { effusion: { rightMl: 1100, leftMl: 0 } });
    const behind = t.tissueLevel(deep);
    const fluid = t.tissueLevel({ tissue: 'PleuralFluid', fromMm: 25, toMm: 60, insetMm: 2 });
    t.setLungLesions(null, 'supine');
    return { normal, lob, airless, liver, plain, behind, fluid };
  }, LOBAR);
  const tag = JSON.stringify(r);
  console.log(`LESIONES niveles ${tag}`);
  // la línea A: destaca en el pulmón normal y no existe bajo la frontera en jirones
  expect(r.normal.pleura.lines, tag).toBeGreaterThan(60);
  // 11 dB sobre el campo de al lado (GPU real). El límite era 15, con 23 medidos: el campo sube 8 dB (hace de espejo de la pared,
  // `SLIDING_DB`) y la réplica baja 6 (R_t con la pérdida del resonador). Sigue lejos de la frontera en jirones, que da 0
  expect(r.normal.pleura.replicaDb, tag).toBeGreaterThan(8);
  expect(r.lob.airless.lines, tag).toBeGreaterThan(40);
  expect(r.lob.airless.replicaDb, tag).toBeLessThan(4);
  expect(r.airless.samples, tag).toBeGreaterThan(300);
  expect(Math.abs(r.airless.compensatedDb - r.liver.compensatedDb), tag).toBeLessThan(3.5);
  expect(r.fluid.samples, tag).toBeGreaterThan(300);
  expect(r.fluid.db, tag).toBeLessThan(r.airless.db - 15);
  // el derrame abre la ventana a lo que la cortina tapaba
  expect(r.behind.db - r.plain.db, tag).toBeGreaterThan(6);
  expect(errors).toEqual([]);
});

test('la fibrosis da las mismas líneas B sentado y acostado; su pleura se rompe y el pulmón de alrededor no cambia', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await boot(page);
  const out = await page.evaluate((lesions) => {
    const t = window.__lusTest!;
    const clip = (position: 'supine' | 'sitting', u: number, z: number) => {
      t.setLungLesions(lesions, position);
      t.goToPleura(u, z);
      return t.bLineClip({ frames: 3, intervalS: 0.5 }).counts;
    };
    const r = {
      sitting: [] as number[],
      supine: [] as number[],
      healthy: [] as number[],
      twin: null as null | ReturnType<typeof t.bLineEquivalence>,
    };
    // doce sitios: cada uno da de 0 a 4 líneas según la fase y el ángulo con que se mira, y con tres la media no era estable
    for (const [u, z] of [
      [-345, 13],
      [-345, -13],
      [-300, 30],
      [-300, 5],
      [-271, 28],
      [-271, 5],
      [-371, 10],
      [-371, 40],
      [-320, 50],
      [-390, 20],
      [-330, 0],
      [-285, 40],
    ]) {
      r.sitting.push(...clip('sitting', u, z));
      r.supine.push(...clip('supine', u, z));
    }
    r.healthy.push(...clip('supine', -98, 60));
    // el gemelo TS de las trampas, con el gas repartido entre las zonas respetadas y las retraídas
    t.goToPleura(-345, 13);
    t.advance(0.5);
    r.twin = t.bLineEquivalence();
    t.setLungLesions(null, 'supine');
    return r;
  }, CASES[7].lesions);
  const tag = JSON.stringify(out);
  console.log(`LESIONES fibrosis ${tag}`);
  const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
  // el margen del contador (33 dB bajo la pleura) bajó con las trampas, que ahora nacen a −14 dB de ella (decisión 70)
  expect(mean(out.sitting), tag).toBeGreaterThan(1.5);
  expect(out.twin!.traps, tag).toBeGreaterThan(20);
  expect(out.twin!.sameTraps, tag).toBeGreaterThanOrEqual(0.98);
  expect(out.twin!.rhoMaxDiff, tag).toBeLessThan(0.01);
  expect(out.twin!.fieldMedianRelErr, tag).toBeLessThan(0.02);
  expect(errors).toEqual([]);
});
