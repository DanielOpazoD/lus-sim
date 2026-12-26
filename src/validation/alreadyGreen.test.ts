import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fingerprint, isMark, markName, type Artifact } from '../../tools/ci/already-green';
import { diskTests } from '../../tools/ci/disk-tests';

const line = (path: string, blob = 'a'.repeat(40)): string => `100644 blob ${blob}\t${path}`;
const BASE = [
  'src/main.ts',
  'src/validation/x.test.ts',
  'src/validation/support/scene.ts',
  'docs/TESTING.md',
  'docs/reference-bank/stats.json',
  'e2e/smoke.spec.ts',
];
const tree = (changed?: string): string => BASE.map((p) => line(p, p === changed ? 'b'.repeat(40) : undefined)).join('\n') + '\n';

describe('lo que el CI ya aprobó no se repite (decisión 88)', () => {
  it('cualquier cambio cambia la huella del repositorio; la de la e2e, solo lo que la e2e ve', () => {
    for (const p of BASE) expect(fingerprint('todo', tree(p)), p).not.toBe(fingerprint('todo', tree()));
    const seen = BASE.filter((p) => fingerprint('e2e', tree(p)) !== fingerprint('e2e', tree()));
    // la suite entera no se repite si solo cambian los documentos en prosa: las pruebas que los leen corren siempre
    expect(BASE.filter((p) => fingerprint('codigo', tree(p)) === fingerprint('codigo', tree()))).toEqual(['docs/TESTING.md']);
    // las pruebas de la e2e importan escenas de `support` y leen el banco de referencia
    expect(seen).toEqual(['src/main.ts', 'src/validation/support/scene.ts', 'docs/reference-bank/stats.json', 'e2e/smoke.spec.ts']);
  });

  it('un archivo nuevo o borrado cambia la huella, y también el de un tipo que nadie previó', () => {
    const e2e = fingerprint('e2e', tree());
    expect(fingerprint('e2e', `${tree()}${line('public/otro.bin')}\n`)).not.toBe(e2e);
    expect(fingerprint('e2e', `${tree()}${line('.github/workflows/ci.yml')}\n`)).not.toBe(e2e);
    expect(fingerprint('e2e', tree().replace(`${line('src/main.ts')}\n`, ''))).not.toBe(e2e);
    expect(() => fingerprint('e2e', '')).toThrow(/huella/);
  });

  it('no vale la marca caducada, la de otro código ni la del PR de una copia del repositorio', () => {
    const name = markName('e2e', 'abc');
    const mark: Artifact = { name, expired: false, workflow_run: { id: 7, repository_id: 1, head_repository_id: 1 } };
    expect(isMark(mark, name)).toBe(true);
    expect(isMark({ ...mark, expired: true }, name)).toBe(false);
    expect(isMark(mark, markName('todo', 'abc'))).toBe(false);
    expect(isMark({ ...mark, workflow_run: { id: 7, repository_id: 1, head_repository_id: 2 } }, name)).toBe(false);
    expect(isMark({ ...mark, workflow_run: null }, name)).toBe(false);
  });

  it('las pruebas que leen el disco: por sí mismas o por un ayudante, y ninguna de las lentas', () => {
    const found = diskTests();
    for (const f of ['docs', 'alreadyGreen', 'provenance', 'evidence', 'clinicalLanguage'])
      expect(found).toContain(`src/validation/${f}.test.ts`);
    expect(found).not.toContain('src/validation/fidelityReferenceBank.test.ts');
    expect(found).not.toContain('src/validation/core.test.ts');
  });

  it('`check`, lo único que exige la protección de `main`, espera a todos los demás trabajos de ci.yml', () => {
    const yml = readFileSync('.github/workflows/ci.yml', 'utf8');
    const jobs = [...yml.slice(yml.indexOf('\njobs:')).matchAll(/^ {2}([\w-]+):$/gm)].map((m) => m[1]);
    const needs = /^ {2}check:\n[\s\S]*?needs: \[([^\]]+)\]/m.exec(yml)![1].split(', ');
    expect(jobs.length).toBeGreaterThan(3);
    expect(needs).toEqual(jobs.filter((j) => j !== 'check'));
  });
});
