// Antes de empujar (`.githooks/pre-push`, decisión 88): los tipos y, de las pruebas rápidas, las que llegan por sus importaciones a lo que cambia
// respecto a `origin/main`, más las que leen archivos del disco (documentos, textos, procedencia), que Vitest no sabe relacionar. Un cambio en
// la configuración o en las dependencias las corre todas (`forceRerunTriggers` de Vitest). El CI corre siempre la suite entera.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const git = (...args: string[]): string[] =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    .split('\n')
    .filter(Boolean);

/** Los argumentos de Vitest: lo relacionado con el cambio o, si no se sabe qué cambia, todo. */
function selection(): string[] {
  try {
    const [base] = git('merge-base', 'origin/main', 'HEAD');
    // las rutas con tildes, tal cual y no escapadas
    const changed = git('-c', 'core.quotePath=false', 'diff', '--name-only', base);
    // de un archivo borrado o renombrado no se puede seguir quién lo importaba
    if (changed.some((f) => !existsSync(f))) return ['run'];
    const dir = 'src/validation';
    const readsDisk = readdirSync(dir)
      .filter((f) => f.endsWith('.test.ts'))
      .map((f) => join(dir, f))
      .filter((f) => /readFileSync|readdirSync/.test(readFileSync(f, 'utf8')));
    return ['related', '--run', ...new Set([...changed, ...readsDisk])];
  } catch {
    return ['run'];
  }
}

// git cuenta por la entrada qué empuja, `<ref local> <commit> <ref remota> <commit>` por renglón: borrar una rama remota (commit todo ceros) no
// tiene nada que probar
const pushed = process.stdin.isTTY ? [] : readFileSync(0, 'utf8').split('\n').filter(Boolean);
if (pushed.length && pushed.every((l) => /^0+$/.test(l.split(' ')[1]))) process.exit(0);

const run = (...args: string[]): Promise<boolean> =>
  new Promise((resolve) => {
    spawn('npx', args, { stdio: 'inherit' }).on('close', (code) => resolve(code === 0));
  });
const ok = await Promise.all([run('tsc', '-p', 'tsconfig.json', '--noEmit'), run('vitest', ...selection(), '--reporter=dot')]);
process.exitCode = ok.every(Boolean) ? 0 : 1;
