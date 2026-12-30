import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AnatomyScene } from '../anatomy/scene';
import { INTERFACE_COUNT } from '../anatomy/interfaces';
import { TISSUE_COUNT } from '../anatomy/tissues';
import { defaultPatient } from '../physiology/patientState';
import { ANATOMY_GLSL, COMPRESSION_BASE, MAX_RIBS, SCENE_TEX_H, SCENE_TEX_W } from '../anatomy/gpu/anatomy.glsl';
import { PROBE_COMPRESSION } from '../anatomy/compression';
import { RIBS_PER_SIDE, RIB_TABLE_BASE, RIB_TABLE_COLS, RIB_TABLE_DU_MM, RIB_TABLE_TEXELS } from '../anatomy/organs/ribcage';
import * as PASSES from '../ultrasound/shaders/passes.glsl';
import {
  FRAG_COMPOUND,
  FRAG_MEDIUM_CORE,
  FRAG_MEDIUM_CORE_STEERED,
  FRAG_MEDIUM_SIDES,
  FRAG_MEDIUM_SIDES_STEERED,
  FRAG_RAWFIELD,
  FRAG_RAWFIELD_STEERED,
  FRAG_TRANS_PREFIX,
  FRAG_TRANS_PREFIX_STEERED,
  FRAG_TRANSMISSION,
  FRAG_TRANSMISSION_STEERED,
  STEERED_CORE_GLSL,
  STEERED_FIELD_GLSL,
  STEERED_SIDES_GLSL,
  TISSUE_VEC4,
} from '../ultrasound/shaders/passes.glsl';
import { COMPOUND } from '../ultrasound/compound';
import { MEDIUM_CORE_GLSL, MEDIUM_CURTAIN, MEDIUM_SAME, MEDIUM_SIDES_GLSL } from '../ultrasound/medium';
import { STEERED_APERTURE_GLSL } from '../ultrasound/aperture';
import { SPECKLE_LOOK_GLSL } from '../ultrasound/speckleField';
import { STEERING_GLSL } from '../ultrasound/steering';
import { STEERED_PREFIX_GLSL } from '../ultrasound/transmission';
import { inlinedSize } from './support/glslReach';

/**
 * Ranuras vec4 de uniforms que declara un shader (cota superior del empaquetado de GLSL ES 3.0):
 * escalar o vector = 1, array = n, mat3 = 3, mat4 = 4; los samplers no cuentan. El tamaño de un array
 * puede ser un literal o un `#define` del propio shader; si no se resuelve, lanza (nada de contar 1).
 */
function uniformSlots(src: string): { slots: number; arrays: string[] } {
  const code = src.replace(/\/\/.*$/gm, '');
  const defines = new Map<string, number>();
  for (const m of code.matchAll(/^\s*#define\s+(\w+)\s+(\d+)\s*$/gm)) defines.set(m[1], Number(m[2]));
  let slots = 0;
  const arrays: string[] = [];
  for (const m of code.matchAll(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+(\w+)\s*(?:\[\s*(\w+)\s*\])?\s*;/g)) {
    const [, type, name, size] = m;
    if (/^[iu]?sampler/.test(type)) continue;
    const n = size === undefined ? 1 : /^\d+$/.test(size) ? Number(size) : defines.get(size);
    if (n === undefined) throw new Error(`uniform ${name}[${size}]: tamaño sin resolver`);
    slots += n * (type === 'mat4' ? 4 : type === 'mat3' ? 3 : type === 'mat2' ? 2 : 1);
    if (size !== undefined) arrays.push(`${name}[${n}]`);
  }
  return { slots, arrays };
}

/** Samplers que declara un shader, en orden. */
const samplersOf = (src: string): string[] =>
  [...src.replace(/\/\/.*$/gm, '').matchAll(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?\w*sampler\w*\s+(\w+)/g)].map((m) => m[1]);

/**
 * Uniforms (`uNombre`) que un shader usa sin declararlos: un nombre suelto no compila, y la GPU de las
 * pruebas unitarias no existe. Se excluyen los accesos a campos (`c.uRef`) y los nombres declarados como
 * variable local o parámetro.
 */
function undeclaredUniforms(src: string): string[] {
  const code = src.replace(/\/\/.*$/gm, '');
  const declared = new Set([...code.matchAll(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?\w+\s+(\w+)/g)].map((m) => m[1]));
  const locals = new Set([...code.matchAll(/\b(?:float|int|bool|vec[234]|ivec[234]|mat[34]|Cls)\s+(u[A-Z]\w*)/g)].map((m) => m[1]));
  const used = new Set((code.match(/(?<![.\w])u[A-Z][A-Za-z0-9]*\b/g) ?? []).filter((n) => !locals.has(n) || declared.has(n)));
  return [...used].filter((n) => !declared.has(n)).sort();
}

/** Los shaders de fragmentos que exporta `passes.glsl.ts` (sus otras exportaciones no son shaders). */
/** Funciones de un shader (sin comentarios): nombre → cuerpo. El compilador inlinea cada llamada. */
function glslCallGraph(src: string): Map<string, string> {
  const code = src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const fns = new Map<string, string>();
  const re = /(?:^|\n)[ \t]*(?:void|float|int|bool|[iu]?vec[234]|mat[234]|[A-Z]\w*)\s+(\w+)\s*\([^)]*\)\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    let depth = 1;
    let i = re.lastIndex;
    while (depth > 0 && i < code.length) {
      if (code[i] === '{') depth++;
      else if (code[i] === '}') depth--;
      i++;
    }
    fns.set(m[1], code.slice(re.lastIndex, i - 1));
    re.lastIndex = i;
  }
  return fns;
}
/** Llamadas a funciones del shader en un trozo de código (una por aparición). */
const callsIn = (g: Map<string, string>, code: string, self?: string): string[] =>
  [...code.matchAll(/\b(\w+)\s*\(/g)].map((x) => x[1]).filter((f) => g.has(f) && f !== self);
/** Copias inlineadas del cuerpo de `target` en `fn` (por todos los caminos de llamadas). */
function inlinedCopies(g: Map<string, string>, fn: string, target: string): number {
  return callsIn(g, g.get(fn)!, fn).reduce((n, c) => n + (c === target ? 1 : 0) + inlinedCopies(g, c, target), 0);
}
/** ¿Llega el código a `target` por alguna cadena de llamadas? */
function reaches(g: Map<string, string>, code: string, target: string, seen = new Set<string>()): boolean {
  return callsIn(g, code).some((c) => c === target || (!seen.has(c) && (seen.add(c), reaches(g, g.get(c)!, target, seen))));
}
/** Cuerpos de los bucles `for` de todas las funciones del shader. */
function loopBodies(g: Map<string, string>): string[] {
  const out: string[] = [];
  for (const body of g.values())
    for (const m of body.matchAll(/\bfor\s*\(/g)) {
      let i = m.index + m[0].length;
      for (let depth = 1; depth > 0; i++) depth += body[i] === '(' ? 1 : body[i] === ')' ? -1 : 0;
      while (/\s/.test(body[i])) i++;
      if (body[i] !== '{') {
        out.push(body.slice(i, body.indexOf(';', i)));
        continue;
      }
      const start = ++i;
      for (let depth = 1; depth > 0; i++) depth += body[i] === '{' ? 1 : body[i] === '}' ? -1 : 0;
      out.push(body.slice(start, i - 1));
    }
  return out;
}

const FRAGMENT_SHADERS = Object.entries(PASSES).filter((e): e is [string, string] => e[0].startsWith('FRAG_') && typeof e[1] === 'string');

/**
 * Pasadas con miradas (decisión 58): el programa de la mirada 0, el dirigido y el fragmento GLSL de la
 * mirada dirigida que solo lleva el segundo.
 */
const LOOK_PAIRS = [
  { name: 'FRAG_TRANS_PREFIX', look0: FRAG_TRANS_PREFIX, steered: FRAG_TRANS_PREFIX_STEERED, snippet: STEERED_PREFIX_GLSL },
  { name: 'FRAG_TRANSMISSION', look0: FRAG_TRANSMISSION, steered: FRAG_TRANSMISSION_STEERED, snippet: STEERED_APERTURE_GLSL },
  { name: 'FRAG_MEDIUM_CORE', look0: FRAG_MEDIUM_CORE, steered: FRAG_MEDIUM_CORE_STEERED, snippet: STEERED_CORE_GLSL },
  { name: 'FRAG_MEDIUM_SIDES', look0: FRAG_MEDIUM_SIDES, steered: FRAG_MEDIUM_SIDES_STEERED, snippet: STEERED_SIDES_GLSL },
  { name: 'FRAG_RAWFIELD', look0: FRAG_RAWFIELD, steered: FRAG_RAWFIELD_STEERED, snippet: STEERED_FIELD_GLSL },
] as const;

const uncommented = (src: string): string => src.replace(/\/\/.*$/gm, '');
const declaredUniforms = (src: string): Set<string> =>
  new Set([...uncommented(src).matchAll(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?\w+\s+(\w+)/g)].map((m) => m[1]));
const declaredOutputs = (src: string): Set<string> => new Set([...uncommented(src).matchAll(/\bout\s+\w+\s+(\w+)\s*;/g)].map((m) => m[1]));
/** Funciones que define un fragmento GLSL. */
const functionsOf = (src: string): string[] =>
  [...uncommented(src).matchAll(/\b(?:void|float|int|bool|[iu]?vec[234]|mat[234])\s+(\w+)\s*\(/g)].map((m) => m[1]);

/**
 * Identificadores de la mirada dirigida (decisión 58), sacados del código y no de una lista a mano: los
 * uniforms y las salidas que declara el programa dirigido y no el de la mirada 0, y las funciones de los
 * fragmentos de la mirada dirigida (geometría, fase por nodo, prefijo, penumbra y rama de B).
 */
function steeredIdentifiers(look0: string, steered: string): string[] {
  const own = (f: (src: string) => Set<string>) => [...f(steered)].filter((n) => !f(look0).has(n));
  const fns = [STEERING_GLSL, SPECKLE_LOOK_GLSL, STEERED_PREFIX_GLSL, STEERED_APERTURE_GLSL, STEERED_FIELD_GLSL].flatMap(functionsOf);
  // los del medio (B0 y B1, `medium.ts`) llevan además funciones comunes a las dos miradas: cuentan las suyas, `steered…` y `…Ph`
  const medium = [STEERED_CORE_GLSL, STEERED_SIDES_GLSL].flatMap(functionsOf).filter((n) => /^steered|Ph$/.test(n));
  return [...new Set([...own(declaredUniforms), ...own(declaredOutputs), ...fns, ...medium])].sort();
}

/** Los identificadores de la mirada dirigida que aparecen en un programa (fuera de los comentarios). */
const steeredLeaks = (src: string, ids: readonly string[]): string[] =>
  ids.filter((id) => new RegExp(`\\b${id}\\b`).test(uncommented(src)));

/** Mínimo de MAX_FRAGMENT_UNIFORM_VECTORS en WebGL2; la guarda deja un 20 % de margen. */
const WEBGL2_MIN_FRAGMENT_VECTORS = 224;
const SLOT_GUARD = Math.floor(0.8 * WEBGL2_MIN_FRAGMENT_VECTORS);

/**
 * Límites fijos del shader frente a la escena real (Fase 0). Superarlos no da error de
 * compilación: el shader trunca en silencio. lus-sim (decisión 12): la escena del tórax no tiene tubos (sin la
 * guarda de tubos, nodos y segmentos de VExUS); lo que tiene un tope en el shader son las costillas (`MAX_RIBS`).
 */
describe('Límites del shader con margen para crecer', () => {
  it('las 24 costillas de la parrilla caben en el array del shader (uRibs[MAX_RIBS]) y su tabla en la textura de escena', () => {
    // lus-sim (decisión 16): 12 por hemitórax; el bucle del shader recorre las del lado de la muestra
    const scene = new AnatomyScene(defaultPatient());
    expect(MAX_RIBS).toBeGreaterThanOrEqual(24);
    expect(scene.ribs.length).toBe(24);
    expect(scene.ribs.length).toBeLessThanOrEqual(MAX_RIBS);
    expect(ANATOMY_GLSL).toContain(`#define MAX_RIBS ${MAX_RIBS}`);
    expect(ANATOMY_GLSL).toContain(`#define RIBS_PER_SIDE ${RIBS_PER_SIDE}`);
    expect(2 * RIBS_PER_SIDE).toBeLessThanOrEqual(MAX_RIBS);
    expect(ANATOMY_GLSL).toContain('for (int j = 0; j < RIBS_PER_SIDE; j++) {');
    // la tabla de alturas cabe en la textura y no pisa la de la compresión
    expect(RIB_TABLE_BASE).toBeGreaterThanOrEqual(COMPRESSION_BASE + PROBE_COMPRESSION.nodes);
    expect(RIB_TABLE_BASE + RIB_TABLE_TEXELS).toBeLessThanOrEqual(SCENE_TEX_W * SCENE_TEX_H);
    expect(scene.ribCage.table.length).toBe(RIB_TABLE_TEXELS * 4);
    // y el extremo posterior de cada costilla cae dentro de sus columnas
    for (const r of scene.ribs) expect(r.uPost).toBeLessThan((RIB_TABLE_COLS - 2) * RIB_TABLE_DU_MM);
  });

  it('los tamaños compartidos TS ↔ GLSL salen de las constantes, no de literales', () => {
    expect(TISSUE_VEC4).toBe(Math.ceil(TISSUE_COUNT / 4));
    expect(FRAG_TRANSMISSION).toContain(`uTissueAlpha4[${TISSUE_VEC4}]`);
    expect(FRAG_TRANSMISSION).toContain(`uTissueFlag4[${TISSUE_VEC4}]`);
    expect(ANATOMY_GLSL).not.toMatch(/i & 255/);
    // cada tejido tiene su #define en GLSL
    expect((ANATOMY_GLSL.match(/#define T_[A-Z_]+ \d+/g) ?? []).length).toBe(TISSUE_COUNT);
  });

  // B0 le deja a B1 en un número el tejido del centro y dos banderas (`mediumCode`): si un tejido llegara a 64, o una bandera pisara a
  // otra, los lados se dibujarían con otro tejido sin ningún error
  it('el código que B0 deja a B1 separa el tejido de sus dos banderas y es exacto en float32', () => {
    expect(TISSUE_COUNT).toBeLessThanOrEqual(MEDIUM_SAME);
    expect(MEDIUM_CURTAIN).toBe(2 * MEDIUM_SAME);
    for (let tissue = 0; tissue < TISSUE_COUNT; tissue++)
      for (const same of [false, true])
        for (const curtain of [false, true]) {
          const code = Math.fround(tissue + (same ? MEDIUM_SAME : 0) + (curtain ? MEDIUM_CURTAIN : 0));
          expect([code % MEDIUM_SAME, code % MEDIUM_CURTAIN >= MEDIUM_SAME, code >= MEDIUM_CURTAIN]).toEqual([tissue, same, curtain]);
        }
    expect(FRAG_MEDIUM_CORE).toContain(
      `return float(c.tissue + (c.bd > se + 0.5 ? ${MEDIUM_SAME} : 0) + (withCurtain ? ${MEDIUM_CURTAIN} : 0));`,
    );
    for (const src of [FRAG_MEDIUM_SIDES, FRAG_MEDIUM_SIDES_STEERED]) {
      expect(src).toContain(`int tissue = code % ${MEDIUM_SAME};`);
      expect(src).toContain(`bool same = code % ${MEDIUM_CURTAIN} >= ${MEDIUM_SAME};`);
      expect(src).toContain(`bool withCurtain = code >= ${MEDIUM_CURTAIN};`);
    }
  });

  // Las constantes de TS entran en el GLSL interpoladas (`${...}`); un identificador suelto como
  // TISSUE_COUNT no existe en el shader y no compila (le pasó a `uTissueClump4`).
  it('ningún shader usa TISSUE_COUNT, TISSUE_VEC4 ni INTERFACE_COUNT como identificador suelto', () => {
    for (const [name, src] of FRAGMENT_SHADERS) {
      const code = src.replace(/\/\/.*$/gm, '');
      expect(code, name).not.toMatch(/\bTISSUE_COUNT\b|\bTISSUE_VEC4\b|\bINTERFACE_COUNT\b/);
      // y ninguno indexa una tabla por tejido que no declara (el nombre viejo tras empaquetarla no compila)
      const declared = new Set([...code.matchAll(/\buniform\s+\w+\s+(uTissue\w+)/g)].map((m) => m[1]));
      for (const m of code.matchAll(/\b(uTissue\w+)\s*\[/g)) expect(declared.has(m[1]), `${name} usa ${m[1]} sin declararlo`).toBe(true);
    }
    expect(FRAG_RAWFIELD).toContain(`uTissueClump4[${TISSUE_VEC4}]`);
    expect(FRAG_RAWFIELD).toContain(`uIface[${INTERFACE_COUNT}]`);
  });

  // Un shader con más uniforms de los que admite la GPU no compila en ella (o, peor, en unas sí y en
  // otras no): cada shader de fragmentos cabe con margen en el mínimo de WebGL2 (224 vec4). Las tablas
  // por tejido van de 4 en 4 por vec4 (TISSUE_VEC4 ranuras cada una, no TISSUE_COUNT): COLOR declaraba en VExUS 96
  // ranuras (antes 156), QUERY 85 (antes 145) y la pasada B 114 (125 antes del empaquetado; 165 antes de
  // que el eco de interfaz, decisión 57, le quitara la atenuación y las banderas, que no lee; 105 antes de las
  // 9 caras de la pared y las costillas de la decisión 62, en uIface); su programa dirigido (decisión 58),
  // 116: uSteer y uLookSalt. Los programas dirigidos son FRAG_* y entran aquí.
  it(`cada shader de fragmentos declara ≤ ${SLOT_GUARD} ranuras vec4 de uniforms (80 % de 224)`, () => {
    expect(FRAGMENT_SHADERS.length).toBeGreaterThan(8);
    for (const [name, src] of FRAGMENT_SHADERS) {
      const { slots, arrays } = uniformSlots(src);
      expect(slots, `${name}: ${slots} ranuras (${arrays.join(' ')})`).toBeLessThanOrEqual(SLOT_GUARD);
      // ninguna tabla por tejido vuelve a gastar una ranura por tejido
      const perTissue = arrays.filter((a) => a.endsWith(`[${TISSUE_COUNT}]`));
      expect(perTissue, `${name} declara una tabla de un float por tejido`).toEqual([]);
    }
    expect(FRAGMENT_SHADERS.map(([name]) => name)).toEqual(expect.arrayContaining(LOOK_PAIRS.map((p) => `${p.name}_STEERED`)));
    // la pasada B cuenta sus arrays de tejidos, de caras y de escena: 114 medidas y 116 en su programa
    // dirigido (con las caras de la pared, decisión 62), con sitio para la THI (~+14) sin pasar de 130. lus-sim
    // (decisiones 12 y 14): 85 y 87, sin los 30 de los uniforms del hígado, la vesícula, la aurícula, el gas y los riñones
    // (83 y 85 hasta que la tabla de tejidos, idéntica a la de VExUS, sumó los tres del retroperitoneo: TISSUE_VEC4 de 7
    // a 8); con la parrilla del paso C1 (decisión 16: `uRibs` de 6 a 24, más `uSternum` y `uSternumW`), 105 y 107; con la
    // pared torácica por región (decisión 17: `uChestWall`), 106 y 108; con el corazón (decisión 18: sus seis `uHeart*`),
    // 112 y 114 (el miocardio, 31 tejidos, cabe en los 8 vec4 de las tablas por tejido); con la cúpula pleural y la clavícula
    // (cobertura torácica: `uCupola`, `uClavicle`, `uClavicleR`), 115 y 117; con la escápula (decisión 29: `uScapula`,
    // `uScapulaB`; las apófisis espinosas van en la ranura libre de `uSpineArch`), 117 y 119; con el pulso pulmonar (decisión 32:
    // `uLungPulse`), 118 y 120; con R_t como uniform (decisión 35: `uPleuraRt`, que el barrido de calibración cambia sin
    // recompilar), 119 y 121; con el hígado y el bazo (decisión 37: sus uniforms y la cápsula del bazo en `uIface`), 125 y
    // 127; con los pesos de la descomposición de la neblina (decisión 38: `uSeriesParts`), 126 y 128; con el estómago (decisión 43:
    // `uStomach`, con lo que no cabe en las ranuras libres de `uLiverS` y `uLiverTip`; la y de los riñones sale de `uTorso`), 127
    // y 129; con el reparto de los ecos rugosos y de la neblina (decisión 89: `uEchoSplit`, tres valores en una ranura), 128 y 130.
    // 2026-12-28 (115): la cortical vertebral añade una cara en uIface. Medidas 129 y 131 ranuras.
    // Si el recuento dejara de ver los arrays (63
    // ranuras de tejidos, caras y costillas) daría menos de 50
    const raw = uniformSlots(FRAG_RAWFIELD);
    const rawSteered = uniformSlots(FRAG_RAWFIELD_STEERED);
    expect(raw.slots).toBe(129);
    expect(raw.arrays).toContain(`uTissueBack4[${TISSUE_VEC4}]`);
    expect(raw.arrays).toContain(`uTissueClump4[${TISSUE_VEC4}]`);
    expect(raw.arrays).toContain(`uIface[${INTERFACE_COUNT}]`);
    expect(raw.arrays).not.toContain(`uTissueAlpha4[${TISSUE_VEC4}]`);
    expect(raw.arrays).not.toContain(`uTissueFlag4[${TISSUE_VEC4}]`);
    expect(rawSteered.arrays).toEqual(raw.arrays);
    expect(rawSteered.slots).toBe(raw.slots + 2);
    expect(raw.slots).toBeGreaterThan(70);
    expect(rawSteered.slots).toBeLessThanOrEqual(131);
  });

  // Composición espacial (decisión 58, T7): WebGL2 garantiza 16 unidades de textura por shader de
  // fragmentos. Los programas de la mirada 0 conservan los samplers de siempre; el dirigido de B cambia A o0
  // por A o3 (la mirada dirigida), el de A suma el prefijo dirigido de A2 y K lee una textura por mirada. Los
  // dos de B leen además la pleura parietal de A0 (uHits2), decisión 61 (y el rayo único de A, uTrans2, hasta que A1 dejó de
  // cobrar la lámina de la cortina a lo que hay detrás).
  it('cada shader de fragmentos declara ≤ 16 samplers; B, A y K, los de su diseño', () => {
    for (const [name, src] of FRAGMENT_SHADERS) expect(samplersOf(src).length, name).toBeLessThanOrEqual(16);
    expect(samplersOf(FRAG_RAWFIELD)).toEqual(['uSceneTex', 'uHeartVol', 'uCoupling', 'uTrans0', 'uTrans1', 'uMedium', 'uHits2']);
    expect(samplersOf(FRAG_RAWFIELD_STEERED)).toEqual(['uSceneTex', 'uHeartVol', 'uCoupling', 'uTrans1', 'uTrans3', 'uMedium', 'uHits2']);
    // el medio en dos programas (`medium.ts`): B0 lee la cortina de cada línea; B1, lo que dejó B0
    expect(samplersOf(FRAG_MEDIUM_CORE)).toEqual(['uSceneTex', 'uHeartVol', 'uCoupling', 'uTrans0', 'uTrans1', 'uHits2']);
    expect(samplersOf(FRAG_MEDIUM_CORE_STEERED)).toEqual(['uSceneTex', 'uHeartVol', 'uCoupling', 'uTrans1', 'uTrans3', 'uHits2']);
    expect(samplersOf(FRAG_MEDIUM_SIDES)).toEqual(['uSceneTex', 'uHeartVol', 'uCoupling', 'uTrans0', 'uTrans1', 'uMediumCore']);
    expect(samplersOf(FRAG_MEDIUM_SIDES_STEERED)).toEqual(['uSceneTex', 'uHeartVol', 'uCoupling', 'uTrans1', 'uTrans3', 'uMediumCore']);
    // lus-sim (decisión 20): A lee además la pleura y la costilla de cada línea (A0 h2 y h3), y el prefijo dirigido de A2,
    // la costilla (h3)
    expect(samplersOf(FRAG_TRANSMISSION)).toEqual(['uCoupling', 'uPre0', 'uPre1', 'uHits0', 'uHits2', 'uHits3']);
    expect(samplersOf(FRAG_TRANSMISSION_STEERED)).toEqual([
      'uCoupling',
      'uPre0',
      'uPre1',
      'uHits0',
      'uHits2',
      'uHits3',
      'uPreSteer',
      'uPreSteerX',
    ]);
    expect(samplersOf(FRAG_TRANS_PREFIX_STEERED)).toEqual([...samplersOf(FRAG_TRANS_PREFIX), 'uHits3']);
    expect(samplersOf(FRAG_COMPOUND)).toEqual([...COMPOUND.order.map((_, i) => `uLook${i}`), 'uHits2']);
  });

  // Decisión 58: la rama dirigida compilada en el programa de la mirada 0 (detrás de un `if` que con θ = 0
  // no se toma) le costaba a B ~2 ms por cuadro en el M4 aun con el compuesto apagado. Los programas de la
  // mirada 0 no llevan nada de la dirigida; esta guarda falla si alguien vuelve a meterla en ellos.
  it('los programas de la mirada 0 no llevan nada de la mirada dirigida y los dirigidos sí', () => {
    for (const { name, look0, steered, snippet } of LOOK_PAIRS) {
      const ids = steeredIdentifiers(look0, steered);
      expect(ids, name).toContain('uSteer');
      expect(steeredLeaks(look0, ids), `${name}: la mirada 0 lleva código de la dirigida`).toEqual([]);
      // el dirigido lleva su fragmento y la geometría de la mirada, y lee uSteer
      expect(steered, name).toContain(snippet);
      expect(steered, name).toContain(STEERING_GLSL);
      expect(uncommented(steered), name).toMatch(/\buSteer\.[xyzw]/);
      // ninguno de los dos decide la mirada en el shader: la elige el renderizador
      for (const src of [look0, steered]) expect(src, name).not.toMatch(/if \(uSteer\.x != 0\.0\)/);
    }
    // B dirigido: solo la rama dirigida, sin el cuerpo de la mirada 0 (no lee A o0)
    expect(FRAG_RAWFIELD_STEERED.slice(FRAG_RAWFIELD_STEERED.lastIndexOf('\nvoid main() {'))).toBe(
      '\nvoid main() {\n  oField = steeredField();\n}\n',
    );
    // volver a meter la rama en el programa de la mirada 0: se detecta
    const ids = steeredIdentifiers(FRAG_RAWFIELD, FRAG_RAWFIELD_STEERED);
    const reinlined = FRAG_RAWFIELD.replace(
      '\nvoid main() {\n',
      `${STEERED_FIELD_GLSL}\nvoid main() {\n  if (uSteer.x != 0.0) { oField = steeredField(); return; }\n`,
    );
    expect(steeredLeaks(reinlined, ids)).toEqual(expect.arrayContaining(['uSteer', 'steeredField', 'speckleFieldPh', 'lookPhase']));
  });

  // El programa de la mirada 0 es el de antes de la composición: al separar los programas se comprobó que
  // los tres (A2, A y B) eran byte a byte los de main eabd2aa (`git show eabd2aa:src/…/passes.glsl.ts` en una
  // copia y emitidos con tsx). Aquí queda la huella de su main, que no depende de los fragmentos compartidos
  // (la anatomía cambia a menudo). Si cambias a propósito el main de la mirada 0 de una pasada, actualiza su
  // huella; si no lo cambiaste, alguien lo ha tocado sin querer. Cambio deliberado: el main de B lleva la
  // rama de la cortina (decisión 61; antes 4314c49a44f58052); fuera de las líneas con pleura parietal hace
  // las mismas cuentas que antes (el peso del tejido es 1 y la transmisión, la de siempre). Después (e5fca934a2dddf02
  // → b6752d41c82c4fe2), la muestra de la imagen sale del bucle de la serie (mediumField, una vez, como antes de
  // la decisión 61) y la pared copiada se clasifica con el prefijo de la pared (wallField): el JIT de
  // SwiftShader. Después (1a2d3049e1b0adbc), wallField recibe la dirección de la línea para el eco de cara plana de
  // las capas de la pared en las copias (decisión 62, `wallFaceEchoFlat`). Después (→ la de abajo), la compresión
  // de la sonda (decisión 63): la incidencia de la pleura sale de su normal llevada al mundo por la jacobiana
  // (`warpAt` en la pleura, solo en las líneas con cortina) y wallField recibe esa jacobiana; sin compresión
  // (uCompC.w = 0) las cuentas son las de antes. Después (1b85e5e856534fd1 → la de abajo), el transitorio lleva
  // su ganancia (`uTransientGain`, decisión 77): 1 en fundamental, el rechazo de su banda en armónica; y el eco del
  // tejido, la acumulación del armónico (`harmonicNearGain`, 1 en fundamental) antes del transitorio y del ruido.
  // lus-sim (d2e0f2cd7f45185c → 98f77a1b63690b8f, decisión 15): la línea pleural y sus réplicas con el perfil centrado en
  // su cruce (`pleuraSeriesEcho`), sin el desplazamiento de la cara de un lado: la serie cae a k·D (F-T01). Después (→ la
  // de abajo, decisión 17), la incidencia de la pleura con la normal de la cara interna de la pared (`wallInnerNormal`),
  // no la de la piel: con la pared torácica por región la pleura se inclina. lus-sim (decisión 20): el main de A2 cobra
  // las caras del hueso con la constante de TS (`BONE_ENTRY_DB`, 7,42 dB; antes 6,0 escrito a mano: f6b08093f699bc04) y el
  // de A escribe además la transmisión con que B dibuja cada muestra (o2.z; antes 668efb9a2b5c7008). Después (8ed188a8f422812e →
  // la de abajo, decisión 38), las partes del pulmón bajo la pleura llevan los pesos de la descomposición de la neblina
  // (`uSeriesParts`, 1 salvo en la medida). Después (9efb399a876fc11c → la de abajo, decisión 51), las trampas subpleurales de la
  // línea: su reirradiación bajo la pleura (`bl.xy`), lo que quitan a cada reflexión en ella (χ por ρ = `bl.z`, también la línea
  // pleural) y el punto material de la pleura calculado una vez para ellas y el deslizamiento (`slidingFieldAt`); con el pulmón
  // normal (`lungMayOpen` falso) ρ = 1 y las cuentas son las de antes. Después (cc7ac3c98daa86b1 → la de abajo), solo el comentario
  // renumerado de la decisión 50 a la 51. Después (083c790b2d89fcb6 → la de abajo, decisión 62), la superficie del aire de
  // la línea puede ser la del pulmón tras líquido o tras pulmón sin aire (`lungSurface.ts`): su incidencia, la coherencia (`surf.x`),
  // la línea (`surf.y`, `seriesIncidence`, `surfaceDelta`), los haces (`surf.z`) y el punto de sus trampas (`shredTrapPoint`). Sin
  // lesiones el tipo es 3 y son productos por 1: la imagen es la de antes salvo el último bit (`e2e/lesiones.spec.ts`). Después
  // (03529bfa9eb4e825 → 73c9026583797cb4, decisión 68), la transmisión de lo que hay detrás de la cortina es la de la apertura, sin
  // la cuenta de quitarle la lámina (ΔL) ni el tope del rayo único, que apagaba de golpe la línea que rozaba el borde: A1 ya no cobra
  // la lámina (`curtainSegment`); la sombra sucia del gas decae con 15 mm y no con 40 (paga el camino por el tejido, que la TGC
  // compensa), y el eco del diafragma recibe la σ elevacional (`elevationalSpread`). Al unirla con la decisión 69 (→ la de abajo),
  // el eco pleural y la arena van juntos en `pleuraAndSliding`, con la rugosidad local de la pleura y la decorrelación de la arena al
  // deslizarse; el punto material de la pleura, en toda línea con cortina. Después (1dd1036fb43f97a4 → la de abajo), el tejido de la
  // imagen lo leen B0 y B1 y B lo toma ya hecho (`uMedium`, `medium.ts`): las mismas cuentas, repartidas porque el programa entero no
  // cabía en SwiftShader; las huellas de los main de B0 y B1 entran aquí. Después (0c33226c2b6c5983 → la de abajo, decisión 79), el aire
  // del neumotórax: donde lo hay (`lungTouch` = 0) no hay trampas, latido ni deslizamiento bajo la línea; sin él son productos por 1.
  // Después (292966bd8dd0f5da → la de abajo, decisión 83), el latido se lee con `lungBeat`, que lo quita donde las pleuras están pegadas;
  // sin adherencias es `lungPulseInverse`. Decisión 105 (9b4f954b132a4eae → la de abajo), los lóbulos del eco directo
  // amplían el alcance de las trampas y el tipo de superficie delimita la banda de la inflamación.
  // Decisiones 185–186 y 189. B aplica el retorno del espejo al tejido antes de sumar el eco primario.
  it('los programas centrales conservan la última huella revisada de cada main', () => {
    const mainOf = (src: string): string => src.slice(src.lastIndexOf('\nvoid main() {'));
    const print = (src: string): string => createHash('sha256').update(mainOf(src)).digest('hex').slice(0, 16);
    expect(Object.fromEntries(LOOK_PAIRS.map((p) => [p.name, print(p.look0)]))).toEqual({
      // 213. A2 registra la primera entrada al hueso en los segmentos de A1, también tras el espejo.
      FRAG_TRANS_PREFIX: 'd165e8f70b04ce77',
      FRAG_TRANSMISSION: '6eb8ceec72e45847',
      // 231–234. B0 y B1 reciben el eje de elevación y el centro virtual al atravesar el espejo.
      FRAG_MEDIUM_CORE: '52741300d391b7b3',
      FRAG_MEDIUM_SIDES: 'e00a3e3b3ec3ccc6',
      // 199. Se pasa k a pleuraAndSliding. Al retirar solo ese argumento se recupera f9552a89dbb29e74.
      FRAG_RAWFIELD: 'd6611b28ae55d876',
    });
    // y el resto de B es el mismo texto en los dos programas: solo cambian sus entradas y su main
    const inputs0 = 'uniform sampler2D uTrans0;\nuniform sampler2D uTrans1;\n';
    const at = FRAG_RAWFIELD.indexOf(inputs0);
    const afterInputs = FRAG_RAWFIELD.slice(at + inputs0.length, FRAG_RAWFIELD.lastIndexOf('\nvoid main() {'));
    expect(at).toBeGreaterThan(0);
    expect(FRAG_RAWFIELD_STEERED.startsWith(FRAG_RAWFIELD.slice(0, at))).toBe(true);
    expect(FRAG_RAWFIELD_STEERED).toContain(afterInputs);
  });

  it('K dimensiona sus arrays con el número de miradas interpolado, no escrito a mano', () => {
    const n = COMPOUND.order.length;
    const k = uniformSlots(FRAG_COMPOUND);
    expect(k.arrays).toEqual([`uLookSteer[${n}]`, `uLookValid[${n}]`]);
    // 2 arrays de n, 4 de la rejilla y, por la cortina de la mirada 0 (decisión 61), 3 ejes, 3 de la lente (con
    // la armónica, decisión 77) y 3 de la PSF lateral (con la emisión)
    expect(k.slots).toBe(2 * n + 13);
    // con el identificador GLSL en lugar del número interpolado, el recuento no adivina el tamaño
    expect(() => uniformSlots(FRAG_COMPOUND.replace(`uLookSteer[${n}]`, 'uLookSteer[COMPOUND_LOOKS]'))).toThrow(/sin resolver/);
  });

  it('todo uniform que usa un shader está declarado en él (un nombre suelto no compila)', () => {
    for (const [name, src] of FRAGMENT_SHADERS) expect(undeclaredUniforms(src), name).toEqual([]);
    // el programa dirigido de B sin sus uniforms: se ve
    expect(undeclaredUniforms(FRAG_RAWFIELD_STEERED.replace('uniform float uLookSalt;', ''))).toEqual(['uLookSalt']);
    expect(undeclaredUniforms(FRAG_RAWFIELD_STEERED.replace(/uniform vec4 uSteer;[^\n]*\n/, ''))).toEqual(['uSteer']);
  });

  it('el recuento de ranuras sigue las reglas de empaquetado y no adivina tamaños', () => {
    const src = `#define N 5
      uniform highp float uA;      // 1
      uniform vec4 uB[3];          // 3
      uniform mat4 uM;             // 4
      uniform vec2 uC[N];          // 5 (tamaño de un #define)
      uniform sampler2D uTex;      // no cuenta
      // uniform vec4 uComentado[100];`;
    expect(uniformSlots(src)).toEqual({ slots: 13, arrays: ['uB[3]', 'uC[5]'] });
    expect(() => uniformSlots('uniform vec4 uX[SIN_DEFINIR];')).toThrow(/sin resolver/);
  });

  // Coste de compilación en SwiftShader (el de la e2e y el CI): el compilador inlinea cada llamada, y el JIT
  // (LLVM) de SwiftShader crece con el código inlineado y se dispara con código pesado dentro de un bucle. La
  // decisión 61 metió faceGradient (6–8 distancias, ~67 kB) en el bucle de las muestras del medio de B: el
  // primer dibujo de B pasó de 6 s a 128 s y el vigilante de la GPU de Chrome perdía el contexto al arrancar.
  // Estas cotas son las de main a9520b8 (A0 2 copias de classify, A1 1, B 3, color, consulta y mapa 1); lus-sim no
  // tiene la pasada de color (decisión 12).
  it('ningún shader inlinea classify más veces que antes de la decisión 61, ni faceGradient dentro de un bucle', () => {
    const budget: Record<string, number> = {
      FRAG_TRANS_HITS: 2,
      FRAG_TRANS_SEGMENTS: 1,
      // las tres de la pasada B, repartidas entre sus programas (`medium.ts`): el plano central en B0 y los de elevación en B1
      FRAG_MEDIUM_CORE: 1,
      FRAG_MEDIUM_CORE_STEERED: 1,
      FRAG_MEDIUM_SIDES: 2,
      FRAG_MEDIUM_SIDES_STEERED: 2,
      FRAG_QUERY: 1,
      FRAG_TISSUEMAP: 1,
    };
    for (const [name, src] of FRAGMENT_SHADERS) {
      const g = glslCallGraph(src);
      if (!g.has('main')) continue;
      expect(inlinedCopies(g, 'main', 'classifyWith'), name).toBe(budget[name] ?? 0);
      for (const body of loopBodies(g)) expect(reaches(g, body, 'faceGradient'), `${name}: faceGradient en un bucle`).toBe(false);
      // la jacobiana de la compresión (decisión 63: siete evaluaciones del campo) tampoco va en un bucle
      for (const body of loopBodies(g)) expect(reaches(g, body, 'warpAt'), `${name}: warpAt en un bucle`).toBe(false);
    }
    // el detector ve la regresión: la muestra completa del medio (con su eco de interfaz) en el bucle de la serie
    const inLoop = FRAG_RAWFIELD.replace(
      'vec2 f = wallField(pointOnLine(dir0, d), dir0, elevSigma(d), wD);',
      'vec2 f = mediumCore(pointOnLine(dir0, d), dir0, d, elevSigma(d), true, uElev, uCurvC).xy;',
    ).replace('\nvoid main() {', `${MEDIUM_CORE_GLSL}\nvoid main() {`);
    expect(inLoop).toContain('vec2 f = mediumCore(');
    const g = glslCallGraph(inLoop);
    expect(loopBodies(g).some((b) => reaches(g, b, 'faceGradient'))).toBe(true);
  });

  // Tamaño del programa con cada llamada puesta en línea (`support/glslReach.ts`), que es como lo compila SwiftShader. Con las lesiones
  // la pasada B pasó de 165 000 a 224 000 piezas y el proceso gráfico del CI (Linux x86, Chromium sin GPU) moría con un fallo de
  // segmento (salida 139) al dibujarla por primera vez, sin ningún error de WebGL: todas las e2e con la imagen en negro. En arm64 no
  // se reproduce, así que en una Mac no se ve. De ahí los tres programas del medio (`medium.ts`). Lo medido en el CI, por el programa
  // que decide (B0, B1 y A0 «con más» llevan copias de más de código de verdad, vivo, puestas solo para medir):
  //
  //   vive                                                     muere
  //   116 414  A0, el mayor de hoy                             155 028  B0 con una muestra central más y su moteado
  //   144 616  B0 con una muestra central más                  164 226  B0 con 2 clasificaciones (de una, solo el tejido)
  //   158 001  B1 con una clasificación                        164 274  B0 con 2 clasificaciones enteras
  //   162 286  A0 con una clasificación                        203 811  B1 con 2 clasificaciones
  //   164 610  B entera, antes de las lesiones (y 165 676)     208 158  A0 con 2 clasificaciones
  //   203 827  B1 con 2 clasificaciones (de una, el tejido)    223 715  B entera, con las lesiones (y 224 663)
  //   221 499  B1 con 2 planos de elevación                    276 185  B1 con 3 planos de elevación
  //
  // Con la imagen de la decisión 73 el mayor sigue siendo A0, con 116 238; le siguen B1 dirigida, 112 741, y B1, 111 991.
  //
  // El tamaño NO predice la muerte: entre 155 000 y 222 000 hay de las dos, según cuánto de lo calculado siga vivo a la vez (se probó a
  // descontar lo que el compilador puede tirar de una clasificación de la que solo se lee el tejido: con ningún peso, de 0 a 1, quedan los
  // 11 que viven por debajo de los 12 que mueren). Así que el techo es una cota prudente: bajo él no
  // ha muerto ninguno, y queda por debajo de lo que vivió con el código más denso (144 616). Pasarlo no quiere decir que muera, sino que
  // hay que medirlo en el CI o partir el programa; la B entera de antes de las lesiones, que vivía, tampoco lo pasaría.
  const INLINED_CEILING = 140_000;
  it(`ningún programa pasa de ${INLINED_CEILING} piezas de código en línea: SwiftShader moría al dibujar la pasada B`, () => {
    for (const [name, src] of FRAGMENT_SHADERS) expect(inlinedSize(src), name).toBeLessThanOrEqual(INLINED_CEILING);
    // la guarda ve lo que pasó: el medio entero (B0 y B1) otra vez dentro de B
    const whole = FRAG_RAWFIELD.replace(
      '\nvoid main() {',
      `${MEDIUM_CORE_GLSL}${MEDIUM_SIDES_GLSL}
vec2 wholeMedium(vec3 p, vec3 dir, float r) { return mediumField(mediumCore(p, dir, r, 1.0, true, uElev, uCurvC), p, dir, 1.0, uElev, uCurvC); }
void main() {
  oField = wholeMedium(uAnchorP0, uAnchorE0, 1.0);`,
    );
    expect(inlinedSize(whole)).toBeGreaterThan(1.5 * INLINED_CEILING);
  });

  it('la medida cuenta cada copia que entra en main y nada de lo que no se alcanza', () => {
    const body = 'float f(float x) { return x * 2.0 + 1.0; }\n'; // 6 piezas: return x * 2.0 + 1.0
    expect(inlinedSize(`${body}void main() { }`)).toBe(0);
    expect(inlinedSize(`${body}void main() { a = f(b); }`)).toBe(4 + 6);
    expect(inlinedSize(`${body}void main() { a = f(b); a = f(c); }`)).toBe(2 * (4 + 6));
    // por dos caminos, y una llamada dentro de otra
    expect(inlinedSize(`${body}float g(float x) { return f(f(x)); }\nvoid main() { a = g(b); }`)).toBe(4 + (4 + 2 * 6));
    // los comentarios no cuentan; las sobrecargas se distinguen por sus argumentos, también con comas dentro de un paréntesis
    expect(inlinedSize(`${body}// f(b)\n/* f(b) */\nvoid main() { a = f(b); /* f(c) */ }`)).toBe(4 + 6);
    const over = `${body}float f(float x, vec2 y) { return x; }\n`;
    expect(inlinedSize(`${over}void main() { a = f(b, vec2(c, d)); }`)).toBe(7 + 2);
    expect(() => inlinedSize(`${body}void main() { a = f(b, c, d); }`)).toThrow(/3 argumentos/);
  });

  // El lado de cada costilla es un dato (decisión 16): el shader ya no corta en x > 15 mm; la escena tiene las dos parrillas
  it('la escena tiene costillas de los dos lados, y el shader no corta por la x', () => {
    const ribs = new AnatomyScene(defaultPatient()).ribs;
    expect(ribs.filter((r) => r.side === -1)).toHaveLength(12);
    expect(ribs.filter((r) => r.side === 1)).toHaveLength(12);
    expect(ANATOMY_GLSL).not.toContain('rightOnly');
    expect(ANATOMY_GLSL).not.toMatch(/if \(p\.x > endX\)/);
  });
});
