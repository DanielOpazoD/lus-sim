import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SOURCE_KEY, type ParameterSet } from '../core/evidence';
import { compactEvidence, STRIPPED_NOTE, STRIPPED_SOURCE, stripEvidenceNotes } from '../../tools/build/evidenceNotes';
import { loadShaderGraph } from './support/shaderGraph';

const SRC = fileURLToPath(new URL('..', import.meta.url));
function sources(dir = SRC): string[] {
  const out: string[] = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (/\.ts$/.test(f) && !/\.test\.ts$/.test(f)) out.push(p);
  }
  return out;
}

/**
 * Las notas de evidencia fuera del bundle (decisión 29, `tools/build/evidenceNotes.ts`): el build vacía el valor de cada `note`
 * de un `defineParameters` (≈ 36 kB del bundle que la aplicación no lee) sin tocar lo demás ni el número de líneas. Desde la
 * decisión 72, también la lista de fuentes (≈ 13 kB), que queda en una clave con la misma forma.
 */
describe('Notas de evidencia en el build (tools/build/evidenceNotes.ts)', () => {
  it('vacía las notas (literales y sumas de literales) y conserva el resto y las líneas', () => {
    const src = [
      "export const P = defineParameters('x.y', {",
      '  a: {',
      '    value: 1,',
      "    unit: 'mm',",
      "    evidence: 'derivado',",
      "    sources: ['gray-anatomia-1918'],",
      "    note: 'una cita ' +",
      "      'y su cálculo',",
      '  },',
      "  b: { value: 2, unit: 'mm', evidence: 'documentado', sources: ['k-a-1'], note: `plantilla` },",
      '});',
      "const other = { note: 'no es un parámetro' };",
    ].join('\n');
    const out = stripEvidenceNotes(src);
    expect(out.split('\n')).toHaveLength(src.split('\n').length);
    expect(out).toContain(`note: '${STRIPPED_NOTE}' +`);
    expect(out).not.toContain('una cita');
    expect(out).not.toContain('su cálculo');
    expect(out).not.toContain('plantilla');
    // fuera de defineParameters, nada
    expect(out).toContain("const other = { note: 'no es un parámetro' };");
    expect(out).not.toMatch(/gray-anatomia-1918|k-a-1/);
    expect(out.match(/sources: \['x'\]/g)).toHaveLength(2);
  });

  it('las fuentes quedan en una clave válida; una lista vacía, vacía, y una lista que no es solo texto, como está', () => {
    // la validación al cargar (`core/evidence.ts`) sigue viendo si hay fuente o no
    expect(STRIPPED_SOURCE).toMatch(SOURCE_KEY);
    const one = (sources: string) =>
      `defineParameters('x', { a: { value: 1, unit: 'mm', evidence: 'estimado', range: [0, 2], sources: ${sources} } });`;
    expect(stripEvidenceNotes(one("['a-1',\n 'b-2']"))).toBe(one("['x']\n"));
    for (const same of ['[]', "[...COMUNES, 'a-1']"]) expect(stripEvidenceNotes(one(same))).toBe(one(same));
  });

  it('una nota que no es solo texto se queda como está', () => {
    const src = "defineParameters('x', { a: { value: 1, unit: 'mm', evidence: 'estimado', range: [0, 2], sources: [], note: 'n ' + N } });";
    expect(stripEvidenceNotes(src)).toBe(src);
  });

  it('agrupa solo tríos literales repetidos, sin capturar nombres ni compartir las listas de fuentes', () => {
    const entry = join(SRC, 'sample.ts');
    const src = [
      "import { defineParameters } from './core/evidence';",
      'const __lusEvidence0 = 1;',
      'let n = 0;',
      'const next = () => ++n;',
      "const keys = ['a-1'];",
      "export const P = defineParameters('test', {",
      ...['a', 'b', 'c'].map(
        (id) => `${id}: { value: __lusEvidence0, unit: 'mm', evidence: 'derivado', sources: ['a-1'],\n note: 'a' + 'b' },`,
      ),
      ...['f', 'g', 'h'].map(
        (id) => `${id}: { value: next(), unit:\n String(next()), range: [0, next()], evidence: 'derivado', sources: ['a-1'], note: 'n' },`,
      ),
      "d: { value: 2, unit: 'mm', evidence: 'derivado', sources: keys, note: 'n' },",
      "e: { value: 3, unit: 'mm', evidence: 'estimado', range: [2, 4], sources: [], note: String(__lusEvidence0) },",
      '}); // comentario final',
    ].join('\n');
    const stripped = stripEvidenceNotes(src);
    const out = compactEvidence(stripped);
    expect(out).not.toBe(stripped);
    expect(out).not.toContain('value: next()');
    expect(out.split('\n')).toHaveLength(src.split('\n').length);
    const core = join(SRC, 'core/evidence.ts');
    const files = new Map([
      [core, readFileSync(core, 'utf8')],
      [entry, stripped],
    ]);
    const read = (code: string) => loadShaderGraph(entry, files, (path, text) => (path === entry ? code : text)).P as ParameterSet;
    const { params } = read(out);
    expect(params).toStrictEqual(read(stripped).params);
    expect(params.a.sources).not.toBe(params.b.sources);
    expect(params.f.range).not.toBe(params.g.range);
    expect(params.h).toMatchObject({ value: 7, unit: '8', range: [0, 9] });
    expect(Object.keys(params.a)).toEqual(['value', 'unit', 'evidence', 'sources', 'note']);
  });

  it('conserva las formas que no reconoce aunque se repitan los literales de evidencia', () => {
    const fields = "unit: 'mm', value: 2, range: [1, 3], evidence: 'derivado', sources: ['x'], note: '·'";
    const src = `export const P = defineParameters('x', {a:{${fields}}, b:{${fields}}, c:{${fields}}});`;
    expect(compactEvidence(src)).toBe(src);
  });

  it('los conjuntos reales conservan todos los datos y su orden tras compactar', () => {
    const files = new Map(sources().map((path) => [path, readFileSync(path, 'utf8')]));
    const read = (compact: boolean) =>
      loadShaderGraph(join(SRC, 'validation/parameterSets.ts'), files, (path, text) => {
        if (!text.includes('defineParameters')) return text;
        const stripped = stripEvidenceNotes(text, path);
        if (!compact) return stripped;
        const out = compactEvidence(stripped, path);
        expect(out.split('\n').length, path).toBe(text.split('\n').length);
        return out;
      }).PARAMETER_SETS;
    const before = read(false);
    const after = read(true);
    expect(after).toStrictEqual(before);
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
  });

  it('en el código del modelo: el mismo número de líneas en cada módulo y ninguna nota con texto', () => {
    let notes = 0;
    let keys = 0;
    for (const f of sources()) {
      const code = readFileSync(f, 'utf8');
      if (!code.includes('defineParameters')) continue;
      const out = stripEvidenceNotes(code, f);
      expect(out.split('\n').length, f).toBe(code.split('\n').length);
      notes += (code.match(/\bnote:/g) ?? []).length;
      // lo que queda de cada nota es la marca (y cadenas vacías)
      for (const m of out.matchAll(/\bnote:\s*'([^']*)'/g)) expect(m[1], f).toBe(STRIPPED_NOTE);
      keys += (out.match(new RegExp(`\\bsources: \\['${STRIPPED_SOURCE}'\\]`, 'g')) ?? []).length;
    }
    expect(notes).toBeGreaterThan(150);
    expect(keys).toBeGreaterThan(150);
  });

  it('la aplicación no lee las notas: ningún módulo fuera de las pruebas y de `core/evidence.ts` usa `.note`', () => {
    for (const f of sources()) {
      if (f.endsWith(join('core', 'evidence.ts'))) continue;
      expect(/\.note\b/.test(readFileSync(f, 'utf8')), f).toBe(false);
    }
  });
});
