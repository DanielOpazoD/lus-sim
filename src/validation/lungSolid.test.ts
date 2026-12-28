import { describe, expect, it } from 'vitest';
import { observe } from '../app/heartFailure';
import { siteScore } from '../lus/protocols';
import { clipBLines, detectBLines, type PolarFrame } from '../measure/bLines';
import { isHeld } from '../measure/breathClip';
import { clipSolid, detectSolid, LUNG_SOLID } from '../measure/lungSolid';

/**
 * El detector de lo que no es aire (`measure/lungSolid.ts`) sobre cuadros polares sintéticos en dB de pantalla (blanco 0, negro −70):
 * la pared a −48 dB, dos costillas con su sombra y, a 22 mm, la pleura. Cada hallazgo va con su imitador: la consolidación con el
 * hígado y con una cápsula lisa, el derrame con una cavidad sin línea parietal, la rotura de la pleura con la sombra de una costilla.
 */
const D = 22;
const WALL = -48;
const PARIETAL = WALL + 17;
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
  /**
   * Cuánto se hunde un foco retraído en cada línea (mm; 0, nada). La pleura parietal no se hunde con él: sigue en su sitio, 10–20 dB más
   * tenue que con aire (decisión 66), y es lo que lo distingue de la pleura que asoma junto a la sombra de una costilla.
   */
  sunk?: (l: number) => number;
  gainDb?: number;
  /** El negro de la pantalla (dB). */
  floorDb?: number;
}
/** El campo bajo la pleura, algo más oscuro que la pared, con su línea A. */
const air: Under = (r, _l, n) => (r > 2 * D - 0.6 && r < 2 * D + 0.6 ? -30 : WALL - 8 + n);
/** Tejido del brillo del hígado, que se apaga con la profundidad. */
const tissue: Under = (r, _l, n) => WALL - 6 - 0.08 * (r - D) + n;
const within = (l: number, a: number, b: number): boolean => l >= a && l < b;

function frame(under: Under, { line = -8, dip = () => 0, sunk = () => 0, gainDb = 0, floorDb = -70 }: Opts = {}): PolarFrame {
  const level = new Float32Array(LINES * SAMPLES);
  let seed = 11;
  const noise = (): number => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296 - 0.5) * 6;
  for (let s = 0; s < SAMPLES; s++) {
    const r = (s + 0.5) * SAMPLE_MM;
    for (let l = 0; l < LINES; l++) {
      const n = noise();
      const rib = RIBS.some(([a, b]) => within(l, a, b));
      const top = D + dip(l) + sunk(l);
      let v = WALL + n;
      if (rib && r > D - 6.5) v = r < D - 5.5 ? -6 : -80;
      else if (r >= D - 0.5) {
        if (Number.isNaN(top)) v = r < D + 0.5 ? WALL + 6 : under(r, l, n);
        else v = r < top - 0.5 ? WALL + n : r < top + 0.5 ? line : under(r, l, n);
        if (sunk(l) > 0 && r < D + 0.5) v = PARIETAL;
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
const TISSUE_LINE = WALL + 14;
const reading = (f: PolarFrame) => {
  const s = detectSolid(f);
  const b = detectBLines(f, s.surfaceMm);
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

  it('los mismos focos tras bandas finas separadas por líquido oscuro no acreditan consolidación (113)', () => {
    const bands: Under = (r, l, n) => {
      if (r >= D + 15) return bronchi(r, l, n);
      return WALL + ((r - D) % 5 < 2 ? 1 : -13) + n / 3;
    };
    for (const gainDb of [-4, 0, 4]) {
      const opts = { line: TISSUE_LINE, gainDb };
      const d = detectSolid(frame(bands, opts));
      expect(d.tissueMm).toBeGreaterThan(LUNG_SOLID.params.tissueWidthMm.value);
      expect(d.consolidation).toBe(false);
      expect(detectSolid(frame(bronchi, opts)).consolidation).toBe(true);
    }
  });

  it('el derrame en las ventanas laterales permite reconocer la consolidación central (113)', () => {
    const mixed: Under = (r, l, n) => (within(l, 76, 124) ? bronchi : fluid)(r, l, n);
    const f = frame(mixed, { line: PARIETAL });
    expect(detectSolid(f)).toMatchObject({ effusion: true, consolidation: true });
    expect(siteScore(reading(f))).toBe(3);
  });

  it('una lengua de tejido de 18 mm rodeada de líquido da 3 sin inventar inclusiones (116)', () => {
    const tongue: Under = (r, _l, n) => {
      if (r < D + 10 || (r >= D + 28 && r < D + 42)) return -80;
      return WALL - 4 + n;
    };
    for (const gainDb of [-4, 0, 4]) {
      const f = frame(tongue, { line: PARIETAL, gainDb });
      expect(detectSolid(f)).toMatchObject({ effusion: true, consolidation: true, inclusions: 0 });
      expect(siteScore(reading(f))).toBe(3);
      expect(detectSolid({ ...f, tiltRad: LUNG_SOLID.params.maxTiltRad.value + 0.1 }).consolidation).toBe(false);
    }
  });

  it('el área tras líquido tiene que pertenecer a una sola región (116)', () => {
    const patches = (inside: (l: number) => boolean) =>
      frame(
        (r, l, n) => {
          if (r >= D + 42) return WALL - 4 + n;
          return inside(l) && r >= D + 10 && r < D + 28 ? WALL - 4 + n : -80;
        },
        { line: PARIETAL },
      );
    // Cada trozo de 9 × 18 mm supera el ancho mínimo, pero solo juntos superan 2 cm².
    expect(detectSolid(patches((l) => within(l, 80, 100) || within(l, 104, 124))).consolidation).toBe(false);
    expect(detectSolid(patches((l) => within(l, 80, 120))).consolidation).toBe(true);
  });

  it('una sombra sin fondo y un vaso de 4 mm dentro de un órgano no delimitan una lengua (116)', () => {
    for (const gap of [0, 4, Infinity]) {
      const organ: Under = (r, _l, n) => (r < D + 10 || (r >= D + 28 && r < D + 28 + gap) ? -80 : WALL - 4 + n);
      const d = detectSolid(frame(organ, { line: PARIETAL }));
      expect(d.effusion).toBe(true);
      expect(d.consolidation).toBe(false);
    }
  });

  it('un foco compacto tras líquido debe estar en el tejido o unido a su borde (116)', () => {
    const focus = (gap: number) =>
      frame(
        (r, l, n) => {
          if (r < D + 10 || (r >= D + 28 && r < D + 28 + gap)) return -80;
          if (r >= D + 28 + gap && r < D + 32 + gap && within(l, 92, 102)) return -20;
          return WALL - 4 + n;
        },
        { line: PARIETAL },
      );
    expect(detectSolid(focus(0)).consolidation).toBe(true);
    expect(detectSolid(focus(3)).consolidation).toBe(false);
  });

  it('el mismo tejido sin aire es el del hígado: no puntúa, y dice que no lo distingue', () => {
    const d = detectSolid(frame(tissue, { line: TISSUE_LINE }));
    expect(d.tissueMm).toBeGreaterThan(LUNG_SOLID.params.tissueWidthMm.value);
    expect(d).toMatchObject({ consolidation: false, tissueOnly: true, effusion: false, irregularPleura: false });
    const o = reading(frame(tissue, { line: TISSUE_LINE }));
    expect(o.unread).toBe('tissue');
    expect(o.count).toBeNaN();
  });

  it('un eco compacto que deja negro detrás es gas del colon bajo el hígado, no un broncograma', () => {
    const gas =
      (behind: number): Under =>
      (r, l, n) => {
        const beam = [20, 96, 168].some((c) => Math.abs(l - c) * LINE_MM < 2.5);
        if (beam && Math.abs(r - (D + 18)) < 2) return -18;
        return beam && r > D + 20 ? WALL + behind + n : tissue(r, l, n);
      };
    expect(detectSolid(frame(gas(-20), { line: TISSUE_LINE })).consolidation).toBe(false);
    // un bronquio con aire atenúa lo de detrás, sin taparlo
    expect(detectSolid(frame(gas(-8), { line: TISSUE_LINE })).consolidation).toBe(true);
    // y uno tenue que deja oscuro detrás tampoco es aire: es la fascia que se ve sobre la clavícula
    const dim =
      (behind: number): Under =>
      (r, l, n) => {
        const beam = [20, 96, 168].some((c) => Math.abs(l - c) * LINE_MM < 2.5);
        if (beam && Math.abs(r - (D + 12)) < 2) return WALL - 7 + 16;
        return beam && r > D + 14 ? WALL + behind + n / 2 : tissue(r, l, n);
      };
    expect(detectSolid(frame(dim(-11), { line: TISSUE_LINE })).consolidation).toBe(false);
    expect(detectSolid(frame(dim(-6), { line: TISSUE_LINE })).consolidation).toBe(true);
  });

  it('un borde profundo quebrado también es de pulmón; el liso es una cápsula o el diafragma', () => {
    // un solo eco fino y continuo, en zigzag: ni compacto ni grueso, así que solo puede contar como borde
    const edge =
      (jag: number): Under =>
      (r, l, n) =>
        Math.abs(r - (D + 28 + jag * Math.abs((l % 24) / 12 - 1))) < 1 ? -18 : tissue(r, l, n);
    expect(detectSolid(frame(edge(5), { line: TISSUE_LINE })).consolidation).toBe(true);
    expect(detectSolid(frame(edge(0), { line: TISSUE_LINE })).consolidation).toBe(false);
    // la cápsula del riñón es un arco: liso, aunque se aparte 2–3 mm de su recta
    const arc: Under = (r, l, n) => (within(l, 78, 122) && Math.abs(r - (D + 24 + ((l - 100) / 9) ** 2)) < 1 ? -18 : tissue(r, l, n));
    expect(detectSolid(frame(arc, { line: TISSUE_LINE })).consolidation).toBe(false);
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
      const [a, b] = [frame(wet ? fluid : air, { line: wet ? PARIETAL : -8 }), frame(air, { sunk: (l) => (beside(l) ? 2 : 0) })];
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

  it('un punto brillante de una fascia no es la pleura: la costilla de debajo sigue siendo hueso, y el líquido, líquido', () => {
    /** Una fascia a 7 mm con tramos tan brillantes como la pleura (decisión 89), también sobre las costillas. */
    const beaded = (f: PolarFrame): PolarFrame => ({
      ...f,
      level: Float32Array.from(f.level as Float32Array, (v, i) => {
        const r = (Math.floor(i / LINES) + 0.5) * SAMPLE_MM;
        return Math.abs(r - 7) < 0.5 && i % 25 < 14 ? WALL + 34 : v;
      }),
    });
    for (const f of [frame(air), frame(fluid, { line: PARIETAL })]) {
      const [plain, dotted] = [detectSolid(f), detectSolid(beaded(f))];
      const changed = plain.lines.filter((kind, l) => kind !== dotted.lines[l]).length;
      expect(changed, dotted.lines.map((x) => x[0]).join('')).toBeLessThanOrEqual(4);
      expect(dotted.effusion).toBe(plain.effusion);
      expect(Math.abs(dotted.airMm - plain.airMm)).toBeLessThan(2);
      expect(Math.abs(dotted.fluidMm - plain.fluidMm)).toBeLessThan(2);
    }
  });

  it('la línea A de una pleura con la línea apagada no es un broncograma; el mismo eco a otra profundidad, sí', () => {
    const echo =
      (at: number): Under =>
      (r, l, n) =>
        [20, 96, 168].some((c) => Math.abs(l - c) * LINE_MM < 3) && Math.abs(r - at) < 1.8 ? WALL + 14 : tissue(r, l, n);
    expect(detectSolid(frame(echo(2 * D), { line: TISSUE_LINE })).consolidation).toBe(false);
    expect(detectSolid(frame(echo(2 * D - 6), { line: TISSUE_LINE })).consolidation).toBe(true);
  });

  it('dos trozos estrechos de «tejido» no suman una lesión: el eco cuenta en un tramo que ya es tejido por sí solo', () => {
    /** Tejido con sus bronquios en `mm` milímetros de dos de las ventanas; lo demás, aire. */
    const patches = (mm: number): PolarFrame => {
      const [a, b] = [frame(bronchi, { line: TISSUE_LINE }), frame(air)];
      const lesion = (l: number): boolean => [20, 96].some((c) => Math.abs(l - c) * LINE_MM < mm / 2);
      return { ...b, level: Float32Array.from(b.level as Float32Array, (v, i) => (lesion(i % LINES) ? a.level[i] : v)) };
    };
    const small = detectSolid(patches(7.2));
    expect(small.tissueMm).toBeGreaterThan(LUNG_SOLID.params.tissueWidthMm.value);
    expect(small.consolidation).toBe(false);
    expect(detectSolid(patches(12)).consolidation).toBe(true);
  });

  it('el seno del riñón no es un broncograma: hondo, ancho y poco más claro que el órgano', () => {
    const blob =
      (at: number, db: number): Under =>
      (r, l, n) =>
        [20, 96, 168].some((c) => Math.abs(l - c) * LINE_MM < 4) && Math.abs(r - (D + at)) < 4 ? WALL - 8 + db + n / 2 : tissue(r, l, n);
    expect(detectSolid(frame(blob(32, 17), { line: TISSUE_LINE })).consolidation).toBe(false);
    // más cerca de la pleura, o más brillante, es aire
    expect(detectSolid(frame(blob(18, 17), { line: TISSUE_LINE })).consolidation).toBe(true);
    expect(detectSolid(frame(blob(32, 28), { line: TISSUE_LINE })).consolidation).toBe(true);
  });

  it('un borde hondo y liso con pulmón detrás es el de la lesión; con órgano detrás, una cápsula', () => {
    const edge =
      (behind: number): Under =>
      (r, l, n) =>
        Math.abs(r - (D + 25)) < 1 ? -18 : r > D + 26 ? WALL + behind + n : tissue(r, l, n);
    expect(detectSolid(frame(edge(6), { line: TISSUE_LINE })).consolidation).toBe(true);
    expect(detectSolid(frame(edge(-6), { line: TISSUE_LINE })).consolidation).toBe(false);
  });

  it('una lámina fina solo es derrame si detrás se ve algo: junto a un hueso, detrás hay sombra', () => {
    const sheet =
      (behind: number): Under =>
      (r, _l, n) =>
        r < D + 4.5 ? -80 : r < D + 5.5 ? -20 : behind + n;
    expect(detectSolid(frame(sheet(WALL), { line: PARIETAL })).effusion).toBe(true);
    expect(detectSolid(frame(sheet(-80), { line: PARIETAL })).effusion).toBe(false);
  });

  it('las líneas B del pulmón que hay tras un derrame se cuentan; tras él, el hígado no las tiene', () => {
    const at = (l: number): boolean => [20, 96, 168].some((c) => Math.abs(l - c) * LINE_MM < 1);
    const behind =
      (mirror: number, line: number): Under =>
      (r, l, n) =>
        r < D + 10 ? -80 : r < D + 11 ? mirror : at(l) ? line + n / 3 : WALL - 8 + n;
    const count = (under: Under) => {
      const f = frame(under, { line: PARIETAL });
      const s = detectSolid(f);
      return { effusion: s.effusion, count: detectBLines(f, s.surfaceMm).count };
    };
    expect(count(behind(-10, WALL + 16))).toEqual({ effusion: true, count: 3 });
    expect(count(behind(-10, WALL - 8))).toEqual({ effusion: true, count: 0 });
    // el diafragma, más tenue que el espejo del pulmón, y el hígado
    const liver = frame(behind(WALL + 14, WALL - 8), { line: PARIETAL });
    expect(detectSolid(liver).surfaceMm.some((mm) => mm > 0)).toBe(false);
  });

  it('una lámina negra de 2 mm es el líquido normal, no un derrame', () => {
    const thin: Under = (r, _l, n) => (r < D + 2.5 ? -80 : r < D + 3.5 ? -20 : WALL + n);
    expect(detectSolid(frame(thin, { line: PARIETAL })).effusion).toBe(false);
  });

  it('la pleura hundida a trechos es irregular; una curva, una línea que se apaga o una superficie lisa debajo, no', () => {
    const at = (l: number): boolean => [12, 30, 90, 108, 165].some((c) => within(l, c, c + 5));
    for (const deep of [1.5, 2, 3.5]) {
      const d = detectSolid(frame(air, { sunk: (l) => (at(l) ? deep : 0) }));
      expect(d.irregularPleura, `hundida ${deep}`).toBe(true);
      expect(d.brokenMm).toBeGreaterThan(LUNG_SOLID.params.brokenMm.value);
    }
    // sin la parietal encima no es una rotura: es la pleura que asoma más honda junto a la sombra de una costilla
    expect(detectSolid(frame(air, { dip: (l) => (at(l) ? 2 : 0) })).irregularPleura).toBe(false);
    expect(detectSolid(frame(air, { dip: (l) => 2 * Math.sin(l / 60) })).irregularPleura).toBe(false);
    // la rugosidad de la pleura sana la apaga a trechos (decisión 69): sin un eco hundido debajo, no está rota
    expect(detectSolid(frame(air, { dip: (l) => (at(l) ? Number.NaN : 0) })).brokenMm).toBe(0);
    expect(detectSolid(frame(air, { dip: (l) => (within(l, 90, 110) ? Number.NaN : 0) })).irregularPleura).toBe(false);
    // con líneas B bajo el tramo apagado, tampoco: su brillo baja poco a poco, no es un eco compacto
    const comet: Under = (r, l, n) => (at(l) ? -14 - 0.2 * (r - D) + n / 3 : air(r, l, n));
    expect(detectSolid(frame(comet, { dip: (l) => (at(l) ? Number.NaN : 0) })).irregularPleura).toBe(false);
    // y otra línea lisa 4 mm bajo la parietal en toda la ventana es otra superficie (el diafragma, el pulmón tras una lámina de líquido)
    const second: Under = (r, l, n) => (Math.abs(r - (D + 4)) < 0.5 ? -8 : air(r, l, n));
    expect(detectSolid(frame(second, { line: WALL + 22 })).irregularPleura).toBe(false);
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
      ['pleura rota', air, { sunk: (l: number) => (at(l) ? 2 : 0) }],
    ] as const) {
      const base = seen(signal(under, opts, 0));
      expect(base, name).toEqual(seen(frame(under, opts)));
      for (const g of [-8, 10, 20]) expect(seen(signal(under, opts, g)), `${name}, ${g} dB`).toEqual(base);
    }
  });

  it('la sombra de otro hueso sobre la línea pleural (la punta de la escápula) no es una rotura', () => {
    const gap = (l: number): boolean => [90, 108].some((c) => within(l, c, c + 6));
    const f = frame(air, { sunk: (l) => (gap(l) ? 2 : 0) });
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
    const broken = frame(air, { sunk: (l) => (l % 30 > 24 ? 2 : 0) });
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
    // en una respiración entera basta con que se sostenga un cuarto de ella: el pulmón la tapa en el resto (decisión 82)
    const breath = (...at: number[]) => clipSolid(Array.from({ length: 16 }, (_, k) => (at.includes(k) ? yes : no))).consolidation;
    expect([breath(5, 6, 7, 8), breath(14, 15, 0, 1), breath(5, 6, 7), breath(1, 3, 5, 7, 9, 11)]).toEqual([true, true, false, false]);
    expect(clipSolid([yes, no]).consolidation).toBe(false);
    expect(clipSolid([dark, dark, yes]).consolidation).toBe(true);
    expect(clipSolid([dark, dark]).unreadable).toBe('dark');
    expect(() => clipSolid([])).toThrow(RangeError);
  });
  it('sostenerse son dos cuadros seguidos; con uno solo, ese', () => {
    expect([[], [true], [false], [true, false], [true, true], [true, false, true]].map((seen) => isHeld(seen))).toEqual([
      false,
      true,
      false,
      false,
      true,
      true,
    ]);
  });

  /** Un sector sin costillas, con la pleura de cada línea a `depth(l)` y lo que se diga debajo. */
  const open = (
    depth: (l: number) => number,
    line: (l: number) => number,
    under: (r: number, l: number, n: number) => number,
  ): PolarFrame => {
    const f = frame(air);
    const level = new Float32Array(LINES * SAMPLES);
    let seed = 3;
    const n = (): number => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296 - 0.5) * 6;
    for (let s = 0; s < SAMPLES; s++) {
      const r = (s + 0.5) * SAMPLE_MM;
      for (let l = 0; l < LINES; l++) {
        const at = depth(l);
        const noise = n();
        level[s * LINES + l] = Math.max(-70, r < at - 0.5 ? WALL + noise : r < at + 0.5 ? line(l) : under(r, l, noise));
      }
    }
    return { ...f, level, blackDb: -70 };
  };
  /** Bajo la pleura, el campo del pulmón con aire y su línea A. */
  const lungUnder =
    (depth: (l: number) => number) =>
    (r: number, l: number, n: number): number =>
      Math.abs(r - 2 * depth(l)) < 0.6 ? -30 : WALL - 8 + n;

  it('con la sonda paralela a las costillas la pleura cruza el sector en cuesta: cada línea tiene la suya, y no es una consolidación', () => {
    // de 17 a 32 mm, como la espalda baja con la sonda girada, y con el eco apagado a trechos
    const slope = (l: number): number => 17 + 15 * (l / LINES) ** 2;
    const f = open(
      slope,
      (l) => (l % 23 < 3 ? -26 : -8),
      (r, l, n) => (l < 8 ? -80 : lungUnder(slope)(r, l, n)),
    );
    const d = detectSolid(f);
    expect(d).toMatchObject({ consolidation: false, tissueOnly: false, effusion: false, noPleura: false });
    expect(d.tissueMm).toBe(0);
    expect(d.airMm).toBeGreaterThan(70);
    expect(siteScore(reading(f))).toBe(0);
  });

  it('al salir de un hueso la pleura está más honda: lo de delante es pared, no pulmón sin aire', () => {
    // la escápula a 14 mm, con su sombra y un borde que deja pasar algo de neblina; 18 mm de músculo hasta la pleura; una costilla
    const at = (l: number): number => (l < 115 ? 14 : l < 150 ? 32 + (l % 11 < 5 ? 0 : 1.5) : 28);
    const under = (r: number, l: number, n: number): number =>
      l < 100 || l >= 150 ? -80 : l < 115 ? -62 + n / 3 : lungUnder(() => 33)(r, l, n);
    // la pleura de la fibrosis, viva o apagada a trechos
    for (const weak of [-6, -24]) {
      const f = open(at, (l) => (l >= 115 && l < 150 && l % 9 > 3 ? weak : -5), under);
      const d = detectSolid(f);
      expect(d, `línea a ${weak} dB`).toMatchObject({ consolidation: false, tissueOnly: false, unreadable: null });
      expect(siteScore(reading(f))).toBe(0);
    }
  });

  it('sin la línea pleural encima, el tejido es la pared: no es pulmón sin aire ni hígado', () => {
    const line = (above: number): PolarFrame => frame(bronchi, { line: WALL + above });
    const min = LUNG_SOLID.params.tissueLineDb.value;
    expect(detectSolid(line(min + 2)).consolidation).toBe(true);
    expect(detectSolid(line(min - 4))).toMatchObject({ consolidation: false, tissueOnly: false });
  });

  it('una cuña gris bajo la línea (el borde del pulmón sobre el corazón) no es líquido: la banda del derrame es negra', () => {
    // la cuña no llega a 10 mm: más gruesa y gris hasta el fondo, con el pulmón detrás, es un derrame turbio (decisión 80)
    const band =
      (db: number, mm = 8): Under =>
      (r, _l, n) =>
        r < D + mm + 0.5 ? db : r < D + mm + 1.5 ? -20 : WALL + n;
    const turbid = detectSolid(frame(band(-65, 12), { line: PARIETAL }));
    expect([turbid.effusion, turbid.complexEffusion]).toEqual([true, true]);
    expect(detectSolid(frame(band(-69, 12), { line: PARIETAL })).complexEffusion).toBe(false);
    expect(detectSolid(frame(band(-69), { line: PARIETAL })).effusion).toBe(true);
    expect(detectSolid(frame(band(-65), { line: PARIETAL })).effusion).toBe(false);
    // con menos ganancia, la señal sigue bajo el negro de la pantalla y se distinguen igual
    const less = (db: number): PolarFrame => ({ ...frame(band(db), { line: PARIETAL, gainDb: -10, floorDb: -80 }), blackDb: -70 });
    expect(detectSolid(less(-69)).effusion).toBe(true);
    expect(detectSolid(less(-65)).effusion).toBe(false);
  });

  it('bajar la ganancia hasta perder la pared se rechaza por el negro de la pantalla, no por el de la señal', () => {
    const f = frame(air, { gainDb: -18, floorDb: -88 });
    expect(detectSolid(f).unreadable).toBeNull();
    expect(detectSolid({ ...f, blackDb: -70 }).unreadable).toBe('dark');
  });

  it('el 0 se da con 10 mm de pleura legible: con menos no se sabe, y dice por qué', () => {
    const lung = { clip: clipBLines([detectBLines(frame(air))]), solid: clipSolid([detectSolid(frame(air))]) };
    const need = LUNG_SOLID.params.windowMm.value;
    expect(lung.clip.visibleMm).toBeGreaterThan(40);
    expect(siteScore(observe(lung))).toBe(0);
    const seen = (visibleMm: number, count = 0, solid: Partial<typeof lung.solid> = {}) =>
      observe({ clip: { ...lung.clip, visibleMm, count }, solid: { ...lung.solid, ...solid } });
    expect(seen(need).unread).toBeUndefined();
    expect(seen(need - 1)).toMatchObject({ unread: 'noPleura', count: NaN });
    // sin sitio para el doble de la profundidad de la pleura, el remedio es otro
    expect(seen(need - 1, 0, { shallow: true }).unread).toBe('depth');
    // ni con la sonda muy inclinada, aunque la mayoría de los cuadros aún vea aire: mandar a otro espacio no la endereza
    expect(seen(need - 1, 0, { tilted: true })).toMatchObject({ unread: 'oblique', count: NaN });
    // un derrame que solo deja ver unos milímetros de pulmón
    expect(seen(need + 5, 0, { effusion: true, airMm: need - 3 })).toMatchObject({ unread: 'effusion', effusion: true, count: NaN });
    expect(seen(need - 1, 0, { effusion: true }).unread).toBe('effusion');
    expect(seen(need + 5, 0, { effusion: true }).unread).toBeUndefined();
    // y uno que tapa media ventana, aunque al lado se vea pulmón: las líneas B de detrás del líquido no se cuentan (paciente 2, D6)
    expect(seen(21, 1, { effusion: true, airMm: 24, fluidMm: 16 })).toMatchObject({ unread: 'effusion', count: NaN });
    expect(seen(27, 1, { effusion: true, airMm: 35, fluidMm: 10 }).unread).toBeUndefined();
    // con tres líneas B el hallazgo está: el líquido no lo quita
    expect(seen(21, 3, { effusion: true, airMm: 24, fluidMm: 16 })).toMatchObject({ count: 3, effusion: true });
    // la ventana llena de un tejido cuya línea no convence: ni es una consolidación ni un pulmón sano (paciente 3 acostado, sonda a −50°)
    expect(seen(need + 10, 0, { tissueMm: 60, airMm: 2.5 })).toMatchObject({ unread: 'noPleura', count: NaN });
    expect(seen(need + 10, 0, { tissueMm: 60, airMm: need }).unread).toBeUndefined();
    // tres líneas B o una consolidación en una ventana estrecha sí son un hallazgo
    expect(seen(need - 4, 3)).toMatchObject({ count: 3 });
    expect(seen(need - 4, 3).unread).toBeUndefined();
    expect(siteScore(seen(need - 4, 0, { consolidation: true }))).toBe(3);
  });

  it('avisa cuando el doble de la profundidad de la pleura no cabe en el cuadro', () => {
    const f = frame(air);
    expect(detectSolid(f).shallow).toBe(false);
    const samples = Math.round((2 * D - 4) / SAMPLE_MM);
    expect(detectSolid({ ...f, samples, level: (f.level as Float32Array).slice(0, samples * LINES) }).shallow).toBe(true);
  });
});
