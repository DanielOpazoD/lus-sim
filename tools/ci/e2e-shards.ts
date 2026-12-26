// El reparto de la e2e del CI en fragmentos que duran lo mismo (decisión 75). `--shard` de Playwright reparte por cuenta y en orden, sin
// mirar cuánto dura cada prueba: cada prueba nueva movía las largas de sitio hasta juntar tres en un trabajo, y se añadía otro fragmento.
// Aquí cada prueba va, de la más larga a la más corta, al fragmento que lleva menos; lo que dura cada una está en `e2e-seconds.json`, medido
// en las máquinas macOS del CI. Una prueba nueva entra sola con `UNKNOWN_S`, hasta que se mida. Se corre con
//   npx tsx tools/ci/e2e-shards.ts 3/5 > lista.txt && npm run e2e -- --test-list lista.txt
// y, sin fragmento, enseña el reparto. Con un registro de Playwright (reportero `list`) en la entrada, `--measure` actualiza las duraciones:
//   npx tsx tools/ci/e2e-shards.ts --measure < registro.txt
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TABLE = new URL('e2e-seconds.json', import.meta.url);
/** Una prueba sin medir cuenta como una de las largas: más vale un fragmento con sitio que uno que no acaba. */
export const UNKNOWN_S = 30;

/** Reparte de mayor a menor, cada una donde menos se lleva (a igual peso, por nombre: el reparto no depende del orden de entrada). */
export function pack(seconds: ReadonlyMap<string, number>, shards: number): string[][] {
  const out = Array.from({ length: shards }, () => ({ total: 0, tests: [] as string[] }));
  const order = [...seconds].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1));
  for (const [test, s] of order) {
    const lightest = out.reduce((a, b) => (b.total < a.total ? b : a));
    lightest.total += s;
    lightest.tests.push(test);
  }
  return out.map((o) => o.tests);
}

/** Las duraciones (s) de un registro de Playwright: «✓ 3 [chromium] › e2e/x.spec.ts:12:3 › título (1.2m)». Con reintentos, la mayor. */
export function parseSeconds(log: string): Map<string, number> {
  const out = new Map<string, number>();
  // eslint-disable-next-line no-control-regex -- los colores del registro
  const plain = log.replace(/\x1b\[[0-9;]*m/g, '');
  for (const [, file, title, value, unit] of plain.matchAll(
    /[✓✘]\s+\d+ \[\w+\] › e2e\/([\w.]+):\d+:\d+ › (.+?)(?: \(retry #\d+\))? \(([\d.]+)(ms|s|m)\)/g,
  )) {
    const s = Math.ceil(Number(value) * { ms: 1e-3, s: 1, m: 60 }[unit]!);
    const key = `${file} › ${title}`;
    out.set(key, Math.max(s, out.get(key) ?? 0));
  }
  return out;
}

interface Suite {
  specs?: { title: string; file: string; tests: { expectedStatus: string }[] }[];
  suites?: Suite[];
}
/** Las pruebas que correrían en el CI, sin las herramientas que se lanzan a mano (saltadas sin su variable). */
function list(): string[] {
  const run = spawnSync('npx', ['playwright', 'test', '--list', '--reporter=json'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (run.status !== 0) throw new Error(`playwright --list: ${run.stderr || run.stdout}`);
  const walk = (s: Suite): string[] => [
    ...(s.specs ?? []).filter((x) => x.tests.some((t) => t.expectedStatus !== 'skipped')).map((x) => `${x.file} › ${x.title}`),
    ...(s.suites ?? []).flatMap(walk),
  ];
  const tests = walk(JSON.parse(run.stdout) as Suite);
  // `--test-list` parte cada renglón por «›» y se calla lo que no encuentra: un título con ese signo no correría nunca
  const odd = tests.find((t) => t.split('›').length !== 2) ?? tests.find((t, i) => tests.indexOf(t) !== i);
  if (odd) throw new Error(`título repetido o con «›», que el reparto no puede nombrar: ${odd}`);
  return tests;
}

function main([arg]: string[]): void {
  const known = JSON.parse(readFileSync(TABLE, 'utf8')) as Record<string, number>;
  const tests = list();
  if (arg === '--measure') {
    const measured = parseSeconds(readFileSync(0, 'utf8'));
    const next = tests.sort().flatMap((t) => (measured.has(t) || known[t] ? [[t, measured.get(t) ?? known[t]] as const] : []));
    writeFileSync(fileURLToPath(TABLE), `${JSON.stringify(Object.fromEntries(next), null, 2)}\n`);
    console.log(`${measured.size} medidas; ${tests.length - next.length} pruebas siguen sin medir`);
    return;
  }
  const seconds = new Map(tests.map((t) => [t, known[t] ?? UNKNOWN_S]));
  const [k, n] = (arg ?? '').split('/').map(Number);
  if (k >= 1 && k <= n) {
    console.log(pack(seconds, n)[k - 1].join('\n'));
    return;
  }
  const shards = pack(seconds, k || 5);
  for (const [i, s] of shards.entries()) {
    const total = s.reduce((sum, t) => sum + seconds.get(t)!, 0);
    console.log(`${i + 1}/${shards.length}: ${(total / 60).toFixed(1)} min\n${s.map((t) => `  ${seconds.get(t)} s  ${t}`).join('\n')}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
