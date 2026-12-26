// `npm run check`: lo que exige el CI, sin la e2e, con todo a la vez (decisión 88). Cada comprobación enseña su salida entera al acabar, para que
// no se mezclen, y falla si falla una. Con nombres, solo esas: npx tsx tools/ci/check.ts lint tipos
import { spawn } from 'node:child_process';

const CHECKS: Record<string, string> = {
  formato: 'npm run format:check --silent',
  lint: 'npm run lint --silent',
  tipos: 'npm run typecheck --silent',
  cobertura: 'npm run test:coverage --silent',
  pesadas: 'npm run test:heavy --silent',
  compilación: 'npx vite build && npx tsx tools/ci/bundle-budget.ts',
};

const wanted = process.argv.slice(2);
const unknown = wanted.filter((n) => !(n in CHECKS));
if (unknown.length) throw new Error(`no hay comprobación ${unknown.join(', ')}; hay ${Object.keys(CHECKS).join(', ')}`);

const start = performance.now();
const seconds = (): string => `${Math.round((performance.now() - start) / 1000)} s`;
const run = ([name, command]: [string, string]): Promise<string | undefined> =>
  new Promise((resolve) => {
    const child = spawn(command, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    child.stdout.on('data', (b: Buffer) => out.push(b));
    child.stderr.on('data', (b: Buffer) => out.push(b));
    child.on('close', (code) => {
      console.log(`\n── ${name}: ${code === 0 ? 'bien' : `FALLA (código ${code})`}, a los ${seconds()} ──`);
      process.stdout.write(Buffer.concat(out));
      resolve(code === 0 ? undefined : name);
    });
  });

const failed = (
  await Promise.all(
    Object.entries(CHECKS)
      .filter(([n]) => !wanted.length || wanted.includes(n))
      .map(run),
  )
).filter(Boolean);
console.log(failed.length ? `\nFalla: ${failed.join(', ')} (${seconds()})` : `\nTodo bien (${seconds()})`);
process.exitCode = failed.length ? 1 : 0;
