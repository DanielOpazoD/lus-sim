import { describe, expect, it } from 'vitest';
import { observe } from '../app/heartFailure';
import { siteScore } from '../lus/protocols';
import { clipBLines, detectBLines, type PolarFrame } from '../measure/bLines';
import { clipSolid, detectSolid, LUNG_SOLID } from '../measure/lungSolid';

/**
 * El detector de lo que no es aire (`measure/lungSolid.ts`) sobre cuadros polares sintéticos en dB de pantalla (blanco 0, negro −70):
 * la pared a −48 dB, dos costillas con su sombra y, a 22 mm, la pleura. Cada hallazgo va con su imitador: la consolidación con el
 * hígado y con una cápsula lisa, el derrame con una cavidad sin línea parietal, la rotura de la pleura con la sombra de una costilla.
 */
const D = 22;
const WALL = -48;
const LINES = 192;
const SAMPLES = 1024;
const SAMPLE_MM = 120 / SAMPLES;
const LINE_MM = 0.45;
const RIBS: ReadonlyArray<readonly [number, number]> = [
  [50, 76],
  [124, 150],
];
type Under = (r: number, l: number, noise: number) => number;
interface Opts {
  /** Nivel de la línea de la pleura (dB); por defecto, la de un pulmón con aire. */
  line?: number;
  /** Cuánto se hunde el borde de la pleura en cada línea (mm); NaN, donde falta. */
  dip?: (l: number) => number;
  gainDb?: number;
  /** El negro de la pantalla (dB). */
  floorDb?: number;
}
/** El campo bajo la pleura, algo más oscuro que la pared, con su línea A. */
const air: Under = (r, _l, n) => (r > 2 * D - 0.6 && r < 2 * D + 0.6 ? -30 : WALL - 8 + n);
/** Tejido del brillo del hígado, que se apaga con la profundidad. */
const tissue: Under = (r, _l, n) => WALL - 6 - 0.08 * (r - D) + n;
const within = (l: number, a: number, b: number): boolean => l >= a && l < b;

function frame(under: Under, { line = -8, dip = () => 0, gainDb = 0, floorDb = -70 }: Opts = {}): PolarFrame {
  const level = new Float32Array(LINES * SAMPLES);
  let seed = 11;
  const noise = (): number => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296 - 0.5) * 6;
  for (let s = 0; s < SAMPLES; s++) {
    const r = (s + 0.5) * SAMPLE_MM;
    for (let l = 0; l < LINES; l++) {
      const n = noise();
      const rib = RIBS.some(([a, b]) => within(l, a, b));
      const top = D + dip(l);
      let v = WALL + n;
      if (rib && r > D - 6.5) v = r < D - 5.5 ? -6 : -80;
      else if (r >= D - 0.5) {
        if (Number.isNaN(top)) v = r < D + 0.5 ? WALL + 6 : under(r, l, n);
        else v = r < top - 0.5 ? WALL + n : r < top + 0.5 ? line : under(r, l, n);
      }
      level[s * LINES + l] = Math.min(0, Math.max(floorDb, v + gainDb));
    }
  }
  return { lines: LINES, samples: SAMPLES, sampleMm: SAMPLE_MM, level, apexMm: 0, lineStepRad: LINE_MM, whiteDb: 0 };
}
/** Tres inclusiones de aire de 4 × 4 mm, una por ventana. */
const bronchi: Under = (r, l, n) =>
  [20, 96, 168].some((c) => Math.abs(l - c) * LINE_MM < 2) && Math.abs(r - (D + 18)) < 2 ? -22 : tissue(r, l, n);
/** Una banda negra de 12 mm bajo la parietal y, detrás, el pulmón. */
const fluid: Under = (r, _l, n) => (r < D + 12.5 ? -80 : r < D + 13.5 ? -20 : WALL + n);
const PARIETAL = WALL + 17;
const TISSUE_LINE = WALL + 14;
const reading = (f: PolarFrame) => {
  const s = detectSolid(f);
  const b = detectBLines(
    f,
    s.lines.map((k) => k === 'tissue' || k === 'fluid'),
  );
  return observe({ clip: clipBLines([b]), solid: clipSolid([s]) });
};

describe('Consolidación, derrame y pleura (measure/lungSolid.ts), sobre cuadros sintéticos', () => {
  it('un pulmón con aire no tiene nada de eso, y se lee con un 0', () => {
    const d = detectSolid(frame(air));
    expect(d).toMatchObject({ consolidation: false, tissueOnly: false, effusion: false, irregularPleura: false, noPleura: false });
    expect(d.unreadable).toBeNull();
    expect(d.brokenMm).toBe(0);
    expect(d.airMm).toBeGreaterThan(40);
    const o = reading(frame(air));
    expect(o.unread).toBeUndefined();
    expect(siteScore(o)).toBe(0);
  });

  it('tejido con aire dentro es consolidación, grado 3', () => {
    const d = detectSolid(frame(bronchi, { line: TISSUE_LINE }));
    expect(d.consolidation).toBe(true);
    expect(d.inclusions).toBeGreaterThanOrEqual(2);
    expect(d.tissueOnly).toBe(false);
    expect(siteScore(reading(frame(bronchi, { line: TISSUE_LINE })))).toBe(3);
  });

  it('el mismo tejido sin aire es el del hígado: no puntúa, y dice que no lo distingue', () => {
    const d = detectSolid(frame(tissue, { line: TISSUE_LINE }));
    expect(d.tissueMm).toBeGreaterThan(LUNG_SOLID.params.tissueWidthMm.value);
    expect(d).toMatchObject({ consolidation: false, tissueOnly: true, effusion: false, irregularPleura: false });
    const o = reading(frame(tissue, { line: TISSUE_LINE }));
    expect(o.unread).toBe('tissue');
    expect(o.count).toBeNaN();
  });

  it('un borde profundo quebrado también es de pulmón; el liso es una cápsula o el diafragma', () => {
    // un solo eco fino y continuo, en zigzag: ni compacto ni grueso, así que solo puede contar como borde
    const edge =
      (jag: number): Under =>
      (r, l, n) =>
        Math.abs(r - (D + 28 + jag * Math.abs((l % 24) / 12 - 1))) < 1 ? -18 : tissue(r, l, n);
    expect(detectSolid(frame(edge(5), { line: TISSUE_LINE })).consolidation).toBe(true);
    expect(detectSolid(frame(edge(0), { line: TISSUE_LINE })).consolidation).toBe(false);
  });

  it('una banda negra entre dos líneas es derrame, y dice su grosor; sin la línea parietal, no', () => {
    const d = detectSolid(frame(fluid, { line: PARIETAL }));
    expect(d.effusion).toBe(true);
    expect(d.fluidDepthMm).toBeGreaterThan(9);
    expect(d.fluidDepthMm).toBeLessThan(15);
    expect(d.consolidation).toBe(false);
    // junto al líquido, la línea pleural con aire se dobla: no es una pleura irregular
    const beside = (l: number): boolean => [90, 100, 110].some((c) => within(l, c, c + 5));
    const half = (wet: boolean): PolarFrame => {
      const [a, b] = [frame(wet ? fluid : air, { line: wet ? PARIETAL : -8 }), frame(air, { dip: (l) => (beside(l) ? 2 : 0) })];
      return { ...b, level: Float32Array.from(b.level as Float32Array, (v, i) => (i % LINES < 50 ? a.level[i] : v)) };
    };
    expect(detectSolid(half(false)).irregularPleura).toBe(true);
    expect(detectSolid(half(true))).toMatchObject({ effusion: true, irregularPleura: false });
    // la cavidad del corazón: negra, con su pared delante más tenue
    expect(detectSolid(frame(fluid, { line: WALL + 8 })).effusion).toBe(false);
    // y una sombra no tiene fondo
    const shadow = detectSolid(frame(() => -80, { line: PARIETAL }));
    expect(shadow.effusion).toBe(false);
    expect(shadow.lines.every((k) => k === 'none')).toBe(true);
  });

  it('una lámina negra de 2 mm es el líquido normal, no un derrame', () => {
    const thin: Under = (r, _l, n) => (r < D + 2.5 ? -80 : r < D + 3.5 ? -20 : WALL + n);
    expect(detectSolid(frame(thin, { line: PARIETAL })).effusion).toBe(false);
  });

  it('la pleura rota o hundida a trechos es irregular; una curva o un hueco largo, no', () => {
    const at = (l: number): boolean => [12, 30, 90, 108, 165].some((c) => within(l, c, c + 5));
    for (const deep of [2, Number.NaN]) {
      const d = detectSolid(frame(air, { dip: (l) => (at(l) ? deep : 0) }));
      expect(d.irregularPleura, `hundida ${deep}`).toBe(true);
      expect(d.brokenMm).toBeGreaterThan(LUNG_SOLID.params.brokenMm.value);
    }
    expect(detectSolid(frame(air, { dip: (l) => 2 * Math.sin(l / 60) })).irregularPleura).toBe(false);
    // 9 mm sin línea: más que `breakMaxMm`, la sombra de otra cosa
    expect(detectSolid(frame(air, { dip: (l) => (within(l, 90, 110) ? Number.NaN : 0) })).irregularPleura).toBe(false);
  });

  it('no cambia con la ganancia dentro de su rango; con la pared en negro o en blanco, no se lee', () => {
    for (const gainDb of [-5, 5, 10]) {
      expect(detectSolid(frame(bronchi, { line: TISSUE_LINE, gainDb })).consolidation, `${gainDb} dB`).toBe(true);
      expect(detectSolid(frame(air, { gainDb })), `${gainDb} dB`).toMatchObject({ tissueOnly: false, irregularPleura: false });
    }
    expect(detectSolid(frame(bronchi, { line: TISSUE_LINE, gainDb: -18 })).unreadable).toBe('dark');
    expect(detectSolid(frame(air, { gainDb: 32 })).unreadable).toBe('bright');
    expect(reading(frame(bronchi, { line: TISSUE_LINE, gainDb: -18 }))).toMatchObject({ unread: 'dark', consolidation: false });
  });

  it('sobre la señal, como mide la aplicación (sin techo), la ganancia no cambia nada: ni con el suelo de la pantalla más hondo', () => {
    // subir la ganancia suma los mismos dB a todo y el negro de la pantalla se queda donde está: asoma el residuo de las sombras
    const signal = (under: Under, opts: Opts, gainDb: number): PolarFrame => {
      const f = frame(under, { ...opts, floorDb: -200 });
      const level = Float32Array.from(f.level as Float32Array, (v, i) => {
        const l = i % LINES;
        const rib = RIBS.some(([a, b]) => within(l, a, b));
        // lo que queda en la sombra de un hueso, 34 dB bajo la pared
        return Math.max(-70, (rib && v < WALL - 30 ? WALL - 34 : v) + gainDb);
      });
      return { ...f, level, whiteDb: undefined };
    };
    const seen = (f: PolarFrame) => {
      const { consolidation, tissueOnly, effusion, irregularPleura, noPleura, unreadable } = detectSolid(f);
      return { consolidation, tissueOnly, effusion, irregularPleura, noPleura, unreadable };
    };
    const at = (l: number): boolean => [12, 30, 90, 108, 165].some((c) => within(l, c, c + 5));
    for (const [name, under, opts] of [
      ['aire', air, {}],
      ['consolidación', bronchi, { line: TISSUE_LINE }],
      ['tejido', tissue, { line: TISSUE_LINE }],
      ['derrame', fluid, { line: PARIETAL }],
      ['pleura rota', air, { dip: (l: number) => (at(l) ? 2 : 0) }],
    ] as const) {
      const base = seen(signal(under, opts, 0));
      expect(base, name).toEqual(seen(frame(under, opts)));
      for (const g of [-8, 10, 20]) expect(seen(signal(under, opts, g)), `${name}, ${g} dB`).toEqual(base);
    }
  });

  it('la sombra de otro hueso sobre la línea pleural (la punta de la escápula) no es una rotura', () => {
    const gap = (l: number): boolean => [90, 108].some((c) => within(l, c, c + 6));
    const f = frame(air, { dip: (l) => (gap(l) ? Number.NaN : 0) });
    expect(detectSolid(f).irregularPleura).toBe(true);
    const level = Float32Array.from(f.level as Float32Array);
    for (let s = 0; s < SAMPLES; s++) {
      const r = (s + 0.5) * SAMPLE_MM;
      if (Math.abs(r - 12) < 0.6) for (let l = 0; l < LINES; l++) if (gap(l)) level[s * LINES + l] = -4;
    }
    expect(detectSolid({ ...f, level }).irregularPleura).toBe(false);
  });

  it('con la sonda muy inclinada no concluye tejido, ni pleura irregular: pide enderezarla', () => {
    const tilted = (f: PolarFrame, tiltRad: number): PolarFrame => ({ ...f, tiltRad });
    const lesion = frame(bronchi, { line: TISSUE_LINE });
    const max = LUNG_SOLID.params.maxTiltRad.value;
    expect(detectSolid(tilted(lesion, max)).consolidation).toBe(true);
    for (const t of [max + 0.05, -max - 0.05]) {
      expect(detectSolid(tilted(lesion, t)), `${t} rad`).toMatchObject({ consolidation: false, tissueOnly: false, oblique: true });
      expect(reading(tilted(lesion, t))).toMatchObject({ unread: 'oblique', consolidation: false });
      expect(reading(tilted(lesion, t)).count).toBeNaN();
    }
    // un pulmón con aire que aún se ve se sigue leyendo
    expect(reading(tilted(frame(air), 0.5)).unread).toBeUndefined();
    const broken = frame(air, { dip: (l) => (l % 30 > 24 ? 2 : 0) });
    expect(detectSolid(broken).irregularPleura).toBe(true);
    expect(detectSolid(tilted(broken, 0.5)).irregularPleura).toBe(false);
  });

  it('el hueso que no es una costilla no engaña: la pleura es el espejo que sigue, no el borde de un pulmón sin aire', () => {
    // la espalda alta en transversal: un hueso a 14 mm en un borde y la pleura a 32, con el músculo encima y su línea A a 64
    const deep = (between: number): PolarFrame => {
      const f = frame(air);
      const level = new Float32Array(LINES * SAMPLES);
      let seed = 5;
      const n = (): number => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296 - 0.5) * 6;
      for (let s = 0; s < SAMPLES; s++) {
        const r = (s + 0.5) * SAMPLE_MM;
        for (let l = 0; l < LINES; l++) {
          const at = 32 + 1.5 * Math.sin(l / 18);
          let v = r < 22 ? WALL + n() : r < at ? between + n() : -64 + n();
          if (between < -60 && Math.abs(r - 20.5) < 0.5) v = PARIETAL;
          if (Math.abs(r - at) < 0.6) v = -3;
          if (Math.abs(r - 2 * at) < 0.6) v = -25;
          if (l > 160) v = r < 13.5 ? WALL + n() : r < 14.5 ? -4 : -80;
          level[s * LINES + l] = Math.max(-70, v);
        }
      }
      return { ...f, level };
    };
    expect(detectSolid(deep(WALL))).toMatchObject({ consolidation: false, tissueOnly: false, noPleura: false });
    expect(detectSolid(deep(WALL)).airMm).toBeGreaterThan(40);
    // con una banda negra en medio, lo de detrás es el pulmón y lo de delante, líquido
    expect(detectSolid(deep(-80)).effusion).toBe(true);
  });

  it('solo hueso delante no es un 0: no se ve la pleura', () => {
    const f = frame(air);
    const level = Float32Array.from(f.level as Float32Array);
    for (let s = 0; s < SAMPLES; s++) {
      const r = (s + 0.5) * SAMPLE_MM;
      for (let l = 0; l < LINES; l++) if (r > D - 6.5) level[s * LINES + l] = r < D - 5.5 ? -6 : -70;
    }
    const o = reading({ ...f, level });
    expect(o.unread).toBe('noPleura');
    expect(o.count).toBeNaN();
  });

  it('un clip se lee por mayoría de sus cuadros legibles', () => {
    const yes = detectSolid(frame(bronchi, { line: TISSUE_LINE }));
    const no = detectSolid(frame(air));
    const dark = detectSolid(frame(air, { gainDb: -18 }));
    expect(dark.unreadable).toBe('dark');
    expect(clipSolid([yes, yes, no]).consolidation).toBe(true);
    expect(clipSolid([yes, no, no]).consolidation).toBe(false);
    expect(clipSolid([yes, no]).consolidation).toBe(false);
    expect(clipSolid([dark, dark, yes]).consolidation).toBe(true);
    expect(clipSolid([dark, dark]).unreadable).toBe('dark');
    expect(() => clipSolid([])).toThrow(RangeError);
  });
});
