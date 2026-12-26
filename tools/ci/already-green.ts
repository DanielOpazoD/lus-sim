// Lo que el CI ya aprobó no se repite (decisión 88). Una tanda en verde deja una marca con la huella del código que probó: un artefacto
// llamado `verde-<ámbito>-<huella>`. La tanda siguiente calcula la suya y, si la marca existe, se salta ese ámbito. Sirve para lo que antes
// corría dos veces: `main` tras fusionar un PR al día (el mismo árbol) y un cambio que solo toca documentos (la misma aplicación).
//   node tools/ci/already-green.ts
// Corre antes de `npm ci`, con el TypeScript de Node: solo módulos de Node y sintaxis que se borra. Ante la duda (la API no contesta, una
// tanda lanzada a mano), se comprueba todo.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** `todo`: el repositorio entero. `codigo`: sin los documentos, que solo leen unas pocas pruebas (`disk-tests.ts`). `e2e`: lo que ve la e2e. */
export const SCOPES = ['todo', 'codigo', 'e2e'] as const;
export type Scope = (typeof SCOPES)[number];

/**
 * Lo que no llega a la e2e: los documentos (menos el banco de referencia, que sus pruebas leen), las pruebas unitarias y los ganchos de git.
 * Se escribe lo que se aparta, y no lo que cuenta: un archivo nuevo, del tipo que sea, hace correr la e2e.
 */
const NOT_E2E = [/^docs\/(?!reference-bank\/)/, /^[^/]+\.md$/, /^src\/.+\.test\.ts$/, /^\.githooks\//, /^LICENSE$/];
const OUT: Record<Scope, RegExp[]> = { todo: [], codigo: [/\.md$/], e2e: NOT_E2E };
export const inScope = (scope: Scope, path: string): boolean => !OUT[scope].some((r) => r.test(path));

/** La huella de un ámbito, de la salida de `git ls-tree -r HEAD`: modo, tipo, contenido y ruta de cada archivo que cuenta. */
export function fingerprint(scope: Scope, tree: string): string {
  const lines = tree.split('\n').filter((l) => l && inScope(scope, l.slice(l.indexOf('\t') + 1)));
  if (!lines.length) throw new Error('árbol vacío: sin archivos no hay huella');
  return createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 24);
}

export const markName = (scope: Scope, print: string): string => `verde-${scope}-${print}`;

export interface Artifact {
  name: string;
  expired: boolean;
  workflow_run: { id: number; repository_id: number; head_repository_id: number } | null;
}
/** Una marca vale si es de una rama de este repositorio: el PR de una copia puede traer un flujo que la ponga sin haber probado nada. */
export const isMark = (a: Artifact, name: string): boolean =>
  a.name === name && !a.expired && !!a.workflow_run && a.workflow_run.head_repository_id === a.workflow_run.repository_id;

async function greenRun(name: string): Promise<number | undefined> {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GH_TOKEN } = process.env;
  const url = `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/artifacts?per_page=100&name=${name}`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${GH_TOKEN}`, accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  const { artifacts } = (await res.json()) as { artifacts: Artifact[] };
  return artifacts.find((a) => isMark(a, name))?.workflow_run?.id;
}

async function main(): Promise<void> {
  const tree = execFileSync('git', ['ls-tree', '-r', 'HEAD'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const out: string[] = [];
  for (const scope of SCOPES) {
    const name = markName(scope, fingerprint(scope, tree));
    let run: number | undefined;
    if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') console.log(`${scope}: lanzada a mano, se comprueba todo`);
    else
      try {
        run = await greenRun(name);
        console.log(run ? `${scope}: ya en verde en la tanda ${run}` : `${scope}: sin marca, se comprueba`);
      } catch (e) {
        console.log(`${scope}: no se pudo preguntar (${String(e)}), se comprueba`);
      }
    out.push(`${scope}=${run ? 'no' : 'si'}`, `marca_${scope}=${name}`);
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${out.join('\n')}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
