import { AnatomyScene } from '../anatomy/scene';
import { hitsQuery } from '../app/lesionBench';
import type { Simulator } from '../app/simulator';
import { mirrorNormal } from '../anatomy/mirrorNormal';
import { pointAtArc } from '../anatomy/organs/spleen';
import { diaphragmHeight } from '../anatomy/primitives';
import { add, scale, dot, sub, normalize, type Vec3 } from '../core/vec3';
import { defaultPatient } from '../physiology/patientState';
import { lineDirection, pointOnLine } from '../probe/probe';
import { transmissionHitsLine } from '../ultrasound/transmission';
import { chestView, END_EXPIRATION } from './support/chestView';
import { reflectionCosine, roughnessCoherence } from '../ultrasound/interfaceEcho';
import { Tissue } from '../anatomy/tissues';
import { describe, expect, it } from 'vitest';
import { CONVEX_C35, type Transducer } from '../probe/probe';
import { pixelToBeam, type SectorLayout } from '../ultrasound/sectorGeometry';
import { CONVEX_BEAM } from '../ultrasound/beamModel';
import { SUB_BANDS } from '../ultrasound/frequencyCompound';
import { greyOfLevel } from '../ultrasound/greyMap';
import {
  COLUMN_HALF_MM,
  MIRROR_WINDOW,
  PRESENT_MIN_DB,
  columnLevel,
  mirrorContrast,
  mirrorField,
  mirrorComponents,
  mirrorChanges,
  mirrorSensitivity,
  mirrorDepths,
  mirrorPixels,
  mirrorReceiver,
  mirrorSupport,
  inactiveRim,
  splenicMask,
  splenicCore,
  mirrorPaths,
  mirrorTransmission,
} from '../app/mirrorBench';

/**
 * La medida del espejo del diafragma (lus-sim, decisión 37; meta F-T34, que la e2e mide sobre la envolvente de la GPU): con
 * campos sintéticos, sin WebGL.
 */
describe('mirrorBench: el contraste del espejo en la envolvente', () => {
  const lines = 4;
  const samples = 160;
  const depth = 160;
  function rendered(display: SectorLayout, gray: Uint8Array) {
    return {
      display,
      readDisplay: () => ({ ...display, gray }),
      pixelToBeam: (x: number, y: number, t: Transducer, mm: number) => pixelToBeam(display, t, mm, x, y),
    };
  }

  /** Envolvente de amplitud `a` antes del espejo y `b` detrás, con el espejo de cada línea. */
  function frame(mirror: number[], a: number, b: number) {
    const data = new Float32Array(lines * samples);
    for (let k = 0; k < samples; k++)
      for (let u = 0; u < lines; u++) data[k * lines + u] = (k + 0.5) * (depth / samples) < mirror[u] ? a : b;
    return { lines, samples, data };
  }

  it('el espejo de cada línea es la primera fila de la pasada A que lo tiene', () => {
    // dos filas por línea: la línea 0 lo tiene desde la fila 1, la 1 nunca
    const hit = [-1, -1, 80, -1];
    expect(mirrorDepths(2, 2, hit)).toEqual([80, -1]);
  });

  const flat = (envDb: number) => envDb;
  it('mide la diferencia de potencia entre el tejido real y el virtual, solo en las líneas con las dos ventanas dentro', () => {
    const mirror = [100, 100, 10, -1];
    const r = mirrorContrast(frame(mirror, 1, 0.5), mirror, depth, flat);
    // 20·log10(2): la amplitud mitad es −6,02 dB
    expect(r.lines).toBe(2);
    expect(r.mirrorMm).toBe(100);
    expect(r.contrastDb).toBeCloseTo(20 * Math.log10(2), 9);
    expect(r.rawContrastDb).toBeCloseTo(20 * Math.log10(2), 9);
    expect(r.depthEffectDb).toBeCloseTo(0, 9);
    expect(r.realDb).toBeCloseTo(0, 9);
  });

  it('mide en el nivel compensado: una TGC que compensa la atenuación del camino de más borra esa diferencia', () => {
    // la envolvente cae 0,3 dB/mm (la atenuación de ida y vuelta); la TGC la devuelve: el contraste compensado es 0, el crudo no
    const mirror = [100, 100, 100, 100];
    const data = new Float32Array(lines * samples);
    for (let k = 0; k < samples; k++) for (let u = 0; u < lines; u++) data[k * lines + u] = 10 ** ((-0.3 * (k + 0.5)) / 20);
    const tgc = (envDb: number, r: number) => envDb + 0.3 * r;
    const r = mirrorContrast({ lines, samples, data }, mirror, depth, tgc);
    expect(r.contrastDb).toBeCloseTo(0, 6);
    expect(r.rawContrastDb).toBeGreaterThan(8);
    expect(r.fixedContrastDb).toBeCloseTo(r.rawContrastDb, 6);
    expect(r.depthEffectDb).toBeCloseTo(-9, 6);
  });

  it('mantiene la ponderación entre líneas cuando sus reflectores están a distinta profundidad', () => {
    const m = [40, 80, -1, -1];
    const env = frame(m, 1, 1);
    for (let k = 0; k < 40; k++) env.data[k * lines] = 2;
    const r = mirrorContrast(env, m, depth, (db, r) => db + (r < 50 ? 0 : 10));
    // La línea con el reflector a 80 mm pesa diez veces más en ambas ramas del control.
    expect(r.fixedContrastDb).toBeCloseTo(10 * Math.log10(14 / 11), 9);
    expect(r.rawContrastDb).toBeCloseTo(10 * Math.log10(5 / 2), 9);
    expect(r.depthEffectDb).toBeLessThan(0);
  });

  it('mutación «sin espejo, el rayo sigue recto»: detrás del espejo solo el ruido: el virtual no está presente', () => {
    const mirror = [100, 100, 100, 100];
    // el real a −70 dB compensados, el virtual en el ruido (−100): bajo el umbral de presencia; con el espejo, a −72, sobre él
    const absent = mirrorContrast(frame(mirror, 10 ** (-70 / 20), 1e-5), mirror, depth, flat);
    expect(absent.virtualDb).toBeLessThan(PRESENT_MIN_DB);
    const present = mirrorContrast(frame(mirror, 10 ** (-70 / 20), 10 ** (-72 / 20)), mirror, depth, flat);
    expect(present.virtualDb).toBeGreaterThanOrEqual(PRESENT_MIN_DB);
  });

  it('puede haber señal y 4 dB de contraste con las dos ventanas en negro en una escala de 70 dB', () => {
    const mirror = Array<number>(lines).fill(80);
    const r = mirrorContrast(frame(mirror, 10 ** (-72 / 20), 10 ** (-76 / 20)), mirror, depth, flat);
    expect(r.virtualDb).toBeGreaterThanOrEqual(PRESENT_MIN_DB);
    expect(r.contrastDb).toBeCloseTo(4, 5);
    const layout = { width: 1, height: depth, apexX: 0.5, apexY: -CONVEX_C35.curvatureRadius, scale: 1 };
    const gray = Uint8Array.from({ length: depth }, (_, y) => Math.round(255 * greyOfLevel(1 + (y < 80 ? -72 : -76) / 70)));
    const pixels = mirrorPixels(rendered(layout, gray), CONVEX_C35, mirror, depth);
    expect(pixels.real).toEqual({ pixels: 20, black: 20, white: 0, mean: 0 });
    expect(pixels.virtual).toEqual(pixels.real);
    expect(pixels.overlap).toBe(1);
    expect(pixels.positiveOverlap).toBeNull();
  });

  it('en el cuadro de 8 bits cuenta cada píxel una vez, con θ positivo a la izquierda y sin incluir el propio espejo', () => {
    const layout = { width: 2, height: depth, apexX: 1, apexY: -CONVEX_C35.curvatureRadius, scale: 1 };
    // Solo la línea izquierda tiene espejo. A la derecha hay blanco. En la izquierda, un eco aislado en cada ventana.
    const gray = Uint8Array.from({ length: 2 * depth }, (_, i) => (i % 2 ? 255 : 0));
    gray[2 * 56] = 100;
    gray[2 * 80] = 255;
    gray[2 * 90] = 255;
    const pixels = mirrorPixels(rendered(layout, gray), CONVEX_C35, [-1, 80], depth);
    expect(pixels.real).toEqual({ pixels: 20, black: 19, white: 0, mean: 5 });
    expect(pixels.virtual).toEqual({ pixels: 20, black: 19, white: 1, mean: 12.75 });
    expect(pixels.overlap).toBeCloseTo(19 / 20, 12);
    expect(pixels.positiveOverlap).toBe(0);
    const mask = splenicMask(1);
    expect(mirrorPixels(rendered(layout, gray), CONVEX_C35, [-1, 80], depth, mask.contains).virtual.mean).toBeNull();
    mask.add(1, 10.5, Tissue.Spleen, Tissue.Spleen);
    const matched = mirrorPixels(rendered(layout, gray), CONVEX_C35, [-1, 80], depth, mask.contains);
    expect(matched.virtual.mean).toBe(255);
    expect(matched.real.mean).toBe(0);
    gray[2 * 90] = 100;
    gray[2 * 91] = 100;
    expect(mirrorPixels(rendered(layout, gray), CONVEX_C35, [-1, 80], depth).positiveOverlap).toBe(1);
    const empty = mirrorPixels(rendered(layout, gray), CONVEX_C35, [20, 150], depth);
    expect(empty.overlap).toBeNull();
    expect(empty.virtual).toEqual({ pixels: 0, black: 0, white: 0, mean: null });
    expect(() => mirrorPixels(rendered(layout, new Uint8Array()), CONVEX_C35, [-1, 80], depth)).toThrow(RangeError);
  });

  it('la columna: el nivel compensado a ±3 mm de donde la línea recta la encontraría', () => {
    const data = new Float32Array(lines * samples).fill(0.5);
    for (let u = 0; u < lines; u++) data[130 * lines + u] = 50;
    const c = columnLevel({ lines, samples, data }, [100, 100, 100, 100], [130.5, -1, 130.5, -1], depth, flat);
    expect(c.lines).toBe(2);
    expect(c.columnDb).toBeGreaterThan(20);
    expect(columnLevel({ lines, samples, data }, [100, 100, 100, 100], [-1, -1, -1, -1], depth, flat).columnDb).toBeNaN();
    // pegada al espejo no cuenta: ahí el eco es el del diafragma
    const near = 130.5 - MIRROR_WINDOW.gapMm - COLUMN_HALF_MM;
    expect(columnLevel({ lines, samples, data }, [near, 0, near + 0.5, 0], [130.5, -1, 130.5, -1], depth, flat).lines).toBe(1);
    expect(() => columnLevel({ lines, samples, data }, [100], [130.5, -1, 130.5, -1], depth, flat)).toThrow(RangeError);
  });

  it('sin líneas medibles no inventa un número', () => {
    const far = depth - MIRROR_WINDOW.gapMm - MIRROR_WINDOW.lengthMm + 1;
    const r = mirrorContrast(frame([far, -1, -1, 5], 1, 1), [far, -1, -1, 5], depth, flat);
    expect(r.lines).toBe(0);
    expect(r.contrastDb).toBeNaN();
    expect(() => mirrorContrast(frame([1, 1, 1, 1], 1, 1), [1, 1], depth, flat)).toThrow(RangeError);
  });
});

describe('Soporte anatómico del espejo', () => {
  it('en la axilar media derecha el rayo reflejado por la cúpula vuelve a atravesar parénquima hepático', () => {
    const scene = new AnatomyScene(defaultPatient());
    const v = chestView(scene, { phi: Math.PI, z: -49.6, rock: 0.7, lift: 0, tilt: 0, yaw: 0 });
    const q = hitsQuery({ scene, anatomy: v.query, sample: { resp: v.resp, heartPhase: 0 } } as Simulator);
    const { frame } = v.contact;
    let paired = 0;
    for (let u = 0; u < v.tr.lines; u += 4) {
      // A0 traza por el centro del téxel. La textura de contacto usa los extremos de la cara.
      const theta = -v.tr.halfSector + (2 * v.tr.halfSector * (u + 0.5)) / v.tr.lines;
      const point = (r: number) => pointOnLine(frame, v.tr, theta, r);
      const { mirrorR: m, dir } = transmissionHitsLine(q, point(0), lineDirection(frame, theta), 160, 160);
      if (m < 25 || m > 135) continue;
      if (q.at(point(m - 15)).tissue === Tissue.Liver && q.at(add(point(m), scale(dir, 15))).tissue === Tissue.Liver) paired++;
    }
    expect(paired).toBeGreaterThan(0);
  });

  it('distingue pares del mismo órgano de los tejidos de una sola rama', () => {
    const r = mirrorSupport([40, 80], 160, 1, (u) => ({
      crossing: u ? 81 : 40,
      tissues: (d) => (u ? [Tissue.Spleen, Tissue.Spleen] : [Tissue.Liver, d < 15 ? Tissue.Liver : Tissue.Spleen]),
    }));
    expect(r).toEqual({
      matched: 2,
      rejected: 0,
      pairs: 40,
      liver: { direct: 20, reflected: 10, paired: 10 },
      spleen: { direct: 20, reflected: 30, paired: 20 },
    });
  });
  it('excluye las ventanas truncadas y declara el desacuerdo de cruces incluso cuando falta el espejo de TS', () => {
    const r = mirrorSupport([-1, 24, 136, 25, 135, 65], 160, 1, (u) => ({
      crossing: u === 3 ? 0 : u === 4 ? 133 : NaN,
      tissues: () => {
        throw new Error('trayecto inválido');
      },
    }));
    expect(r).toMatchObject({ matched: 0, rejected: 3, pairs: 0 });
    expect(() =>
      mirrorSupport([], 160, 0, () => {
        throw new Error();
      }),
    ).toThrow(RangeError);
  });
});

describe('Transmisión del espejo en la rejilla de A', () => {
  const lines = 2;
  const samples = 160;
  const size = lines * samples;
  const m = [80, 80];
  const flat = (db: number) => db;
  function fixture() {
    const tr = { lines, samples, look: 0, single: new Float32Array(size).fill(1), aperture: new Float32Array(size).fill(1) };
    const grid = {
      lines,
      rows: samples,
      stepMm: 1,
      contact: [1, 1],
      mirrorSeg: new Int32Array(m),
      mirrorR: new Float64Array(m),
      air: new Uint8Array(size),
      gas: new Uint8Array(size),
      bone: new Uint8Array(size),
      db: new Float64Array(size),
      pleuraD: new Float64Array([-1, -1]),
      boneEntryMm: new Float64Array([-1, -1]),
    };
    return { tr, grid };
  }

  it('en dos bandas homogéneas separadas 30 mm distingue pérdida, compensación y el segmento del espejo', () => {
    const { tr, grid } = fixture();
    // Control analítico en dB. En una columna uniforme el segmento de 0,5 sustituye a uno de 0,3005.
    for (let k = 0; k < samples; k++) {
      const loss = (k + 0.5) * 0.3005 + (k >= 80 ? 0.5 - 0.3005 : 0);
      tr.single.fill(10 ** (-loss / 20), k * lines, (k + 1) * lines);
    }
    tr.aperture.set(tr.single);
    const r = mirrorTransmission(tr, grid, m, 160, (db, mm) => db + 0.25 * mm);
    expect(r.single?.rawDb).toBeCloseTo(9.2145, 4);
    expect(r.single?.compensatedDb).toBeCloseTo(1.7145, 4);
    expect(r.aperture).toEqual(r.single);
    expect(r.coupled).toEqual(r.aperture);
    expect(r.path.clear).toBe(2);
  });

  it('la apertura y el contacto cambian el peso de cada línea sin retirar ninguna ventana', () => {
    const { tr, grid } = fixture();
    for (let k = 80; k < samples; k++) tr.aperture[k * lines + 1] = 0.5;
    grid.contact = [0, 0.25];
    grid.boneEntryMm[0] = 22;
    grid.gas[10] = 2;
    grid.gas[samples + 100] = 2; // posterior al espejo
    grid.pleuraD[0] = 25;
    const r = mirrorTransmission(tr, grid, m, 160, flat);
    expect([...r.clearLines]).toEqual([1]);
    const open = () => mirrorTransmission(tr, grid, m, 160, flat, () => true).openLines;
    expect([...open()]).toEqual([1]);
    grid.contact[0] = 1;
    expect([...mirrorTransmission(tr, grid, m, 160, flat).clearLines]).toEqual([1]);
    expect(r.path).toEqual({ lines: 2, uncoupled: 1, bone: 1, priorGas: 1, pleura: 1, clear: 1 });
    expect(r.single?.rawDb).toBe(0);
    expect(r.aperture?.rawDb).toBeCloseTo(10 * Math.log10(2 / 1.25), 7);
    expect(r.coupled?.compensatedDb).toBeCloseTo(20 * Math.log10(2), 7);
    grid.contact.fill(0);
    expect(mirrorTransmission(tr, grid, m, 160, flat).clearLines.size).toBe(0);
    expect(mirrorTransmission(tr, grid, m, 160, flat).coupled).toBeNull();
  });

  it('214: solo recupera el margen inactivo con contacto y sin obstáculos', () => {
    const { tr, grid } = fixture();
    grid.pleuraD[0] = 20;
    const check = () => mirrorTransmission(tr, grid, m, 160, flat, (u) => u === 0);
    expect([...check().clearLines]).toEqual([1]);
    expect([...check().openLines]).toEqual([0, 1]);
    grid.gas[10] = 2;
    expect([...check().openLines]).toEqual([1]);
    grid.gas[10] = 0;
    grid.boneEntryMm[0] = 5;
    expect([...check().openLines]).toEqual([1]);
  });

  it('rechaza un contacto inválido o una lectura de otra rejilla o mirada', () => {
    const { tr, grid } = fixture();
    expect(() => mirrorTransmission({ ...tr, look: 1 }, grid, m, 160, flat)).toThrow(RangeError);
    expect(() => mirrorTransmission(tr, { ...grid, stepMm: 2 }, m, 160, flat)).toThrow(RangeError);
    grid.contact[1] = NaN;
    expect(() => mirrorTransmission(tr, grid, m, 160, flat)).toThrow(RangeError);
  });
});

describe('mirrorReceiver: la mezcla lateral entre ventanas del espejo', () => {
  const lines = 3;
  const samples = 160;
  const flat = (db: number) => db;
  const m = [-1, 80, -1];
  function source() {
    const bands = SUB_BANDS.map((_, b) => {
      const re = new Float32Array(lines * samples);
      const im = new Float32Array(lines * samples);
      // La fase alterna entre subbandas. Hay que promediar magnitudes después de sumar campos.
      for (let k = 0; k < samples; k++) im[k * lines + 1] = (b % 2 ? -1 : 1) * (k < 80 ? 2 : 1);
      return { re, im };
    });
    return {
      lines,
      samples,
      depthMm: 160,
      coarseRows: 8,
      focusMm: 40,
      curvatureRadius: 60,
      halfSector: 0.003,
      beam: CONVEX_BEAM,
      clutter: { sidelobeIslr: 0, sidelobeWidth: 3 },
      bands,
      coupling: new Float32Array(lines).fill(1),
      drawn: new Float32Array(lines * 8).fill(1),
      envelope: new Float32Array(lines * samples),
    };
  }

  it('la señal confinada se conserva y una vecina sin espejo puede invertir el contraste', () => {
    const input = source();
    const original = mirrorReceiver(input, m, flat);
    expect(original.axial?.contrastDb).toBeCloseTo(20 * Math.log10(2), 5);
    expect(original.twin).toEqual(original.confined);
    expect(original.twin!.contrastDb).toBeGreaterThan(0);
    for (const { re } of input.bands) for (let k = 80; k < samples; k++) re[k * lines] = 20;
    const before = structuredClone(input.bands);
    const mixed = mirrorReceiver(input, m, flat);
    expect(mixed.eligibleOnly).toEqual(original.confined);
    expect(mixed.axial).toEqual(original.axial);
    expect(mixed.confined).toEqual(original.confined);
    expect(mixed.twin?.realDb).toEqual(original.twin?.realDb);
    expect(mixed.twin!.contrastDb).toBeLessThan(0);
    expect(input.bands).toEqual(before);
  });

  it('separa la ventana real de una línea de la virtual de otra a la misma profundidad', () => {
    const input = source();
    for (const { re } of input.bands) for (let k = 85; k < 105; k++) re[k * lines] = 20;
    // Las dos ventanas coinciden en profundidad, con 30 mm de separación entre los cruces.
    const r = mirrorReceiver(input, [110, 80, -1], flat);
    expect(r.eligibleOnly).toEqual(r.twin);
    expect(r.twin!.realDb).toBeGreaterThan(r.confined!.realDb);
    expect(r.twin!.virtualDb).toBeGreaterThan(r.confined!.virtualDb);
  });

  it('distingue una banda virtual silenciosa del campo recibido de otra línea', () => {
    const input = source();
    for (const { im } of input.bands)
      for (let k = 80; k < samples; k++) {
        im[k * lines + 1] = 0;
        im[k * lines] = 1;
      }
    const r = mirrorReceiver(input, m, flat);
    expect(r.twin).not.toBeNull();
    expect(r.axial).toBeNull();
    expect(r.confined).toBeNull();
  });

  it('la interferencia de una línea sin cruce puede ser destructiva', () => {
    const input = source();
    for (const { im } of input.bands) for (let k = 80; k < 160; k++) im[k * lines] = -im[k * lines + 1];
    const mixed = mirrorReceiver(input, m, flat);
    expect(mixed.twin!.virtualDb).toBeLessThan(mixed.eligibleOnly!.virtualDb);
    expect(mixed.eligibleOnly).toEqual(mixed.confined);
  });

  it('rechaza una lectura incompleta o no finita del receptor', () => {
    const input = source();
    expect(() => mirrorReceiver({ ...input, bands: input.bands.slice(1) }, m, flat)).toThrow(RangeError);
    expect(() => mirrorReceiver({ ...input, coarseRows: 7 }, m, flat)).toThrow(RangeError);
    input.bands[0].re[lines * 100] = NaN;
    expect(() => mirrorReceiver(input, m, flat)).toThrow(RangeError);
  });
});

it('lee el módulo de B en cuadratura y distingue campo ausente de cero dB', () => {
  const x = new Float32Array(160 * 4),
    flat = (x: number) => x;
  for (let k = 0; k < 160; k++) x[4 * k + (k < 80 ? 1 : 0)] = k < 80 ? -2 : 1;
  expect(mirrorField(x, 160, [80], 160, flat)?.contrastDb).toBeCloseTo(20 * Math.log10(2), 9);
  expect(mirrorField(x, 160, [80], 160, (db, r) => db + (r < 80 ? 0 : 8))?.contrastDb).toBeLessThan(0);
  expect(mirrorField(x.fill(0), 160, [80], 160, flat)).toBeNull();
  expect(() => mirrorField(x, 159, [80], 160, flat)).toThrow(RangeError);
  x[1] = NaN;
  expect(() => mirrorField(x, 160, [80], 160, flat)).toThrow(RangeError);
});

it('una sola línea puede invertir el contraste de potencia frente al de la mayoría', () => {
  const data = Float32Array.from({ length: 160 * 3 }, (_, i) => (i >= 240 ? 2 : 1));
  const env = { lines: 3, samples: 160, data },
    mirror = [80, 80, 80],
    flat = (db: number) => db;
  const original = mirrorSensitivity(env, mirror, 160, flat, [1, 1, 1])!;
  if (original.medianDb === null) throw new Error('Sin mediana de la muestra uniforme');
  expect(original.withoutOne?.minDb).toBeCloseTo(original.medianDb, 9);
  expect(original.withoutOne?.maxDb).toBeCloseTo(original.medianDb, 9);
  for (let i = 0; i < 240; i += 3) data[i] = 10;
  const r = mirrorSensitivity(env, mirror, 160, flat, [1, 1, 1])!;
  expect(mirrorContrast(env, mirror, 160, flat).contrastDb).toBeGreaterThan(0);
  expect(r.inverted).toBe(2);
  const partial = mirrorSensitivity(env, mirror, 160, flat, [0.25, 0, 0])!;
  expect(r.uncoupled).toMatchObject({ lines: 0, realDb: null, virtualDb: null, medianDb: null });
  expect(partial.coupled).toMatchObject({ lines: 1, inverted: 0 });
  expect(partial.uncoupled).toMatchObject({ lines: 2, inverted: 2 });
  expect(partial.uncoupled.realDb).toBeCloseTo(0, 8);
  expect(partial.uncoupled.virtualDb).toBeCloseTo(20 * Math.log10(2), 8);
  expect(partial.realDb).toEqual(r.realDb);
  expect(() => mirrorSensitivity(env, mirror, 160, flat, [1, NaN, 1])).toThrow(RangeError);
  if (r.medianDb === null) throw new Error('Sin mediana del control con una línea dominante');
  expect(r.medianDb).toBeLessThan(0);
  expect(r.withoutOne!.minDb).toBeCloseTo(r.medianDb, 9);
  expect(r.withoutOne!.maxDb).toBeGreaterThan(0);
  expect(mirrorSensitivity(env, [-1, 80, -1], 160, flat, [1, 1, 1])?.withoutOne).toBeNull();
  expect(mirrorSensitivity(env, [-1, -1, -1], 160, flat, [1, 1, 1])).toBeNull();
});

describe('campo del espejo con amplitudes de interfaz controladas', () => {
  // 60 mm. Ventanas de 5–25 mm a ambos lados del cruce de 30 mm.
  const field = (x: number, y: number) => Float32Array.from({ length: 240 }, (_, i) => [x, y, 0, 0][i % 4]);
  const level = (db: number) => db;
  it('separa un eco en cuadratura y otro en oposición sin perder la fase', () => {
    const reference = field(3, 4),
      muted = field(3, 0),
      half = field(3, 2);
    for (let k = 30; k < 60; k++) {
      reference.set([1, 0], 4 * k);
      half.set([2, 0], 4 * k);
    }
    const c = mirrorComponents({ reference, muted, half }, [30], 60, level);
    expect(c.real).toEqual({ samples: 20, power: 25, interfacePower: 16, residualPower: 9, crossPower: 0, halfRelativeRms: 0 });
    expect(c.virtual).toEqual({ samples: 20, power: 1, interfacePower: 4, residualPower: 9, crossPower: -12, halfRelativeRms: 0 });
    expect(c.interfaceDb).toBeCloseTo(6.0206, 4);
    expect(c.residualDb).toBe(0);
    expect(c.contrastDb).toBeCloseTo(13.9794, 4);
  });
  it('detecta un control intermedio falso y compensa a la profundidad de cada muestra', () => {
    const c = mirrorComponents({ reference: field(2, 0), muted: field(0, 0), half: field(1, 1) }, [30], 60, (_, r) => (r < 30 ? 10 : 0));
    expect(c.real?.power).toBe(40);
    expect(c.virtual?.power).toBe(4);
    expect(c.real?.halfRelativeRms).toBe(0.5);
    expect(c.residualDb).toBeNull();
  });
  it('distingue cancelación, ausencia de ventanas y lecturas dañadas', () => {
    const fields = { reference: field(0, 0), muted: field(1, 0), half: field(0.5, 0) };
    const c = mirrorComponents(fields, [30], 60, level);
    expect(c.real?.power).toBe(0);
    expect(c.real?.halfRelativeRms).toBeNull();
    expect(c.contrastDb).toBeNull();
    expect(mirrorComponents(fields, [24], 60, level).real).toBeNull();
    expect(() => mirrorComponents(fields, [30], 60, () => NaN)).toThrow(/compensación/);
    expect(() => mirrorComponents({ ...fields, half: new Float32Array(4) }, [30], 60, level)).toThrow(/incompatibles/);
    fields.muted[32] = NaN;
    expect(() => mirrorComponents(fields, [30], 60, level)).toThrow(/no finito/);
  });
});

it('el control del espejo excluye tejido directo y cuenta cambios de fase aunque se conserve el módulo', () => {
  const a = new Float32Array(60 * 2 * 4).fill(1);
  const b = a.slice();
  b[40 * 8 + 1] = -1;
  expect(mirrorChanges(a, b, [30, -1], 60)).toEqual({ direct: 90, reflected: 20, modified: 1 });
  expect(mirrorChanges(a, a, [30, -1], 60).modified).toBe(0);
  b[40 * 8 + 4] = -1;
  expect(() => mirrorChanges(a, b, [30, -1], 60)).toThrow(/directo/);
  expect(() => mirrorChanges(a, b.slice(4), [30, -1], 60)).toThrow(/geometría/);
  b[1] = NaN;
  expect(() => mirrorChanges(a, b, [30, -1], 60)).toThrow(/finito/);
});

it('dos reflexiones de una superficie gaussiana conservan la tangencia y son invariantes al signo de la normal', () => {
  const k = (2 * Math.PI) / CONVEX_BEAM.lambdaMm;
  const sigma = 0.05;
  for (const angle of [0, Math.PI / 6, Math.PI / 3, Math.PI / 2]) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    // Integrar la fase de un rebote contra la densidad normal. El retorno de dos pasos es su producto.
    let total = 0,
      cosine = 0;
    for (let j = -800; j <= 800; j++) {
      const z = j / 100,
        w = Math.exp((-z * z) / 2);
      total += w;
      cosine += w * Math.cos(2 * k * sigma * c * z);
    }
    for (const sign of [-1, 1]) {
      const normal = [sign * s, 0, sign * c];
      const d = [0, 0, 1],
        r = d.map((x, i) => x - 2 * sign * c * normal[i]);
      const cf = reflectionCosine(d, r);
      expect(roughnessCoherence(cf, sigma, k) ** 2).toBeCloseTo((cosine / total) ** 2, 10);
      expect(Math.hypot(...r.map((x, i) => x - d[i])) / 2).toBeCloseTo(c, 10);
    }
  }
});

describe('Dirección del espejo en el mundo', () => {
  it('209–210: es perpendicular a la cúpula desplazada y comprimida por la sonda', () => {
    const scene = new AnatomyScene(defaultPatient());
    const [x, y] = pointAtArc(243, 0, 25, scene.torso);
    const dome = (a: number, b: number): Vec3 => [a, b, diaphragmHeight(a, b, scene.diaphragm, scene.torso)];
    const m = dome(x, y);
    for (const mm of [0, 16, 53]) {
      const v = chestView(
        scene,
        { phi: -0.236195, z: -45, rock: 0, yaw: 0, tilt: 0, lift: -6 },
        { ...END_EXPIRATION, diaphragmCaudalMm: mm },
      );
      const def = v.query.deformation;
      const w = (a: number, b: number) => def.toWorld(dome(a, b), v.resp);
      const p = w(x, y);
      const dx = normalize(sub(w(x + 0.1, y), w(x - 0.1, y))),
        dy = normalize(sub(w(x, y + 0.1), w(x, y - 0.1)));
      const n = mirrorNormal(scene, m, p, mm, v.contact);
      expect(Math.hypot(...n)).toBeCloseTo(1, 10);
      expect(Math.abs(dot(dx, n))).toBeLessThan(0.002);
      expect(Math.abs(dot(dy, n))).toBeLessThan(0.002);
      expect(Math.abs(dot(dx, mirrorNormal(scene, m, p, mm, null)))).toBeGreaterThan(0.04);
      if (mm > 0) expect(Math.abs(dot(dx, mirrorNormal(scene, m, p, 0, v.contact)))).toBeGreaterThan(0.3);
    }
  });

  it('211: separa el tejido virtual distal y detiene el recuento ante el gas', () => {
    const trace = () => ({
      crossing: 40,
      dir: [0, 1, 0] as Vec3,
      tissue: (v: Vec3, d: number) => {
        expect(v).toEqual([1, 0, 0]);
        if (d > 30 && d < 32) return Tissue.Lung;
        return d > 25 ? Tissue.Spleen : Tissue.Liver;
      },
    });
    const hits = new Float32Array([1, 0, 0, 40]);
    const paths = mirrorPaths([40], 160, 1, hits, trace, new Set([0]));
    expect(paths.near).toEqual({ samples: 20, liver: 20, spleen: 0 });
    expect(paths.far).toEqual({ samples: 5, liver: 0, spleen: 5 });
    const blocked = mirrorPaths([40], 160, 1, hits, trace, new Set());
    expect(blocked.lines).toBe(1);
    expect(blocked.maxChord).toBeCloseTo(Math.SQRT2);
    expect(blocked.near.samples + blocked.far.samples).toBe(0);
    expect(paths.maxChord).toBeCloseTo(Math.SQRT2);
    expect(mirrorPaths([43], 160, 1, hits, trace, new Set([0])).lines).toBe(0);
    expect(() => mirrorPaths([40], 160, 1, new Float32Array(4), trace, new Set([0]))).toThrow(RangeError);
  });
});

describe('Soporte del espejo esplénico', () => {
  it('214: un registro sin lámina sigue activo en el umbral de la cortina', () => {
    const check = (dz: number, air: number, encoded: number, f: number) =>
      inactiveRim(new Float32Array([18, dz, air, encoded]), 0, () => f);
    expect(check(-12, 0, 3, 0.0009)).toBe(true);
    expect(check(-12, 0, 3, 0.001)).toBe(false);
    expect(check(-12, 0, 2, 0)).toBe(false);
    expect(check(-12, 1, 3, 0)).toBe(false);
    expect(check(-12, 0, 7, 0)).toBe(false);
    expect(check(1, 0, 3, 0)).toBe(false);
  });
  it('215: exige pulpa en ambos trayectos, sin sumar intervalos repetidos ni unir líneas separadas', () => {
    const mask = splenicMask(1);
    for (const u of [4, 2, 1, 2]) mask.add(u, 6.5, Tissue.Spleen, Tissue.Spleen);
    mask.add(3, 6.5, Tissue.Liver, Tissue.Spleen);
    mask.add(3, 6.5, Tissue.Spleen, Tissue.Liver);
    mask.add(3, 4.5, Tissue.Spleen, Tissue.Spleen);
    expect(mask.stats()).toEqual({ pairs: 3, lines: 3, longest: 2 });
    expect(mask.contains(3, 6.5)).toBe(false);
  });
  it('215: la máscara sigue la dirección de A0 y no cruza el primer obstáculo', () => {
    const mask = splenicMask(1);
    const paths = mirrorPaths(
      [40],
      160,
      1,
      new Float32Array([1, 0, 0, 40]),
      () => ({
        crossing: 40,
        dir: [1, 0, 0],
        tissue: (v, d) => (d > 8 && d < 10 ? Tissue.Lung : v[0] === 1 ? Tissue.Spleen : Tissue.Liver),
      }),
      new Set(),
      { lines: new Set([0]), direct: () => Tissue.Spleen, mask },
    );
    expect(paths.clear).toBe(0);
    expect(mask.stats()).toEqual({ pairs: 3, lines: 1, longest: 1 });
  });
});

it('218: sin pulpa en B0 tras el rebote se pierde el par aunque el gemelo no cambie', () => {
  const mask = splenicMask(1);
  mask.add(0, 10.5, Tissue.Spleen, Tissue.Spleen);
  const data = new Float32Array(4 * 100).fill(-1);
  const read = () => splenicCore(data, 100, 100, [40.2], mask);
  data[4 * 29 + 3] = 64 + Tissue.Spleen + 0.25;
  data[4 * 50 + 3] = 128 + Tissue.Spleen;
  expect(read().stats().pairs).toBe(1);
  expect(read().distalMm()).toBe(51);
  expect(read().contains(0, 10.7)).toBe(true);
  expect(read().contains(0, 10.9)).toBe(false);
  // Centros a 29,1 y 30,1 mm. La fila real emparejada es la 29, no su vecina.
  expect(read().contains(0, 40.2 - 29.1, true)).toBe(true);
  expect(read().contains(0, 40.2 - 30.1, true)).toBe(false);
  data[4 * 50 + 3] = Tissue.Liver;
  expect(read().distalMm()).toBeNull();
  expect(read().stats().pairs).toBe(0);
  data[4 * 50 + 3] = Tissue.Spleen;
  data[4 * 29 + 3] = -1;
  expect(read().stats().pairs).toBe(0);
  expect(() => splenicCore(data, 99, 100, [40.2], mask)).toThrow(RangeError);
});
