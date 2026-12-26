// Las pruebas rápidas que leen archivos del disco: documentos, textos, procedencia, el propio CI. Vitest solo relaciona una prueba con lo que
// importa, así que estas se nombran aparte: el pre-push las corre siempre, y el CI, cuando solo cambian documentos (decisión 88).
//   npx vitest run $(npx tsx tools/ci/disk-tests.ts)
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DIR = 'src/validation';
const reads = (text: string): boolean => /\breadFileSync\b|\breaddirSync\b/.test(text);

/** Las que leen por sí mismas o por un ayudante de `support/`. */
export function diskTests(dir = DIR): string[] {
  const helpers = readdirSync(join(dir, 'support')).filter(
    (f) => f.endsWith('.ts') && reads(readFileSync(join(dir, 'support', f), 'utf8')),
  );
  const viaHelper = (text: string): boolean => helpers.some((h) => text.includes(`./support/${h.replace(/\.ts$/, '')}'`));
  return readdirSync(dir)
    .filter((f) => f.endsWith('.test.ts'))
    .map((f) => join(dir, f))
    .filter((f) => {
      const text = readFileSync(f, 'utf8');
      return !/^\/\/ @tier/.test(text) && (reads(text) || viaHelper(text));
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(diskTests().join('\n'));
