/**
 * El banco del detector del examen (decisión 64), lado de la lectura. Sobre la señal cruda que guarda `e2e/bancoDetector.spec.ts`, pasa el
 * detector de «Medir zona» con varias ganancias y escribe sus aciertos y sus fallos frente a la anatomía de esos mismos cuadros:
 *
 *   npx tsx tools/detector/table.ts <carpeta> [--gains 0,-10,10] [--src <carpeta src de otra versión>] [--patients 1,2,3,4] [--json <archivo>]
 *
 * `--src` mide otra versión del detector (la de antes de un cambio, en otra copia del repositorio que ya tenga `polarFrame`) sobre los
 * mismos cuadros.
 *
 * Qué cuenta como verdad (mediana de los tres cuadros del clip, en mm de pleura): consolidación, pulmón sin aire de 15 mm o más de
 * grueso en 8 mm o más de ancho; derrame, líquido de 4 mm de grueso en 4 mm de ancho. No salen de los cortes del detector: cambiarlos no
 * puede cambiar la verdad. Un hallazgo es falso si en ninguno
 * de los tres cuadros hay ni una línea con eso detrás (`SOME_AIRLESS_MM` o más de pulmón sin aire). Lo de en medio (la lesión que asoma en
 * una esquina) no cuenta ni a favor ni en contra.
 */
import { closeSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { Tissue } from '../../src/anatomy/tissues';
import type * as BLines from '../../src/measure/bLines';
import type * as LungSolid from '../../src/measure/lungSolid';
import type * as HeartFailure from '../../src/app/heartFailure';
import type * as Clip from '../../src/app/bLineClip';
import type * as Protocols from '../../src/lus/protocols';
import type { BModeSettings } from '../../src/ultrasound/renderer';

interface FrameHead {
  lines: number;
  samples: number;
  /** Por línea (una de cada dos): el primer tejido bajo la pared, su profundidad y lo que dura (mm). */
  truth: [tissue: number, depthMm: number, thickMm: number][];
}
interface ClipHead {
  set: string;
  zone: string;
  a?: number;
  b?: number;
  yawDeg: number;
  patient: number;
  fMHz: number;
  bmode: BModeSettings;
  apexMm: number;
  stepRad: number;
  frames: FrameHead[];
}
interface Job {
  dir: string;
  src: string;
  patient: number;
  gain: number;
}
export interface Row {
  patient: number;
  gain: number;
  set: string;
  zone: string;
  a?: number;
  b?: number;
  yawDeg: number;
  /** Lo leído. */
  grade: number | null;
  unread?: string;
  count: number;
  consolidation: boolean;
  effusion: boolean;
  irregular: boolean;
  legibleMm: number;
  airMm: number;
  tissueMm: number;
  fluidMm: number;
  /** Lo que hay (mm de pleura). */
  lungMm: number;
  airlessMm: number;
  airlessMaxMm: number;
  wetMm: number;
  wetMaxMm: number;
}

/** Las zonas que cada paciente tiene enfermas de verdad (su grado esperado no baja de 1): ahí un 0 es falso. */
const SICK: Record<number, readonly string[]> = {
  1: [],
  2: ['right-ant-inf', 'left-ant-inf', 'right-lat-bas', 'left-lat-bas', 'right-post-bas', 'left-post-bas'],
  3: ['right-lat-bas', 'right-post-bas'],
  4: ['right', 'left'].flatMap((s) => ['lat-sup', 'lat-bas', 'post-sup', 'post-bas'].map((z) => `${s}-${z}`)),
};
/** Los focos subpleurales de la fibrosis, de 1 a 6 mm de grueso, no son una consolidación. */
const SOME_AIRLESS_MM = 8;
/** El grueso desde el que una lesión y un derrame cuentan como verdad. */
const THICK_AIRLESS_MM = 15;
const THICK_FLUID_MM = 4;
const mid = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1];

async function run({ dir, src, patient, gain }: Job): Promise<Row[]> {
  const load = async <T>(file: string): Promise<T> => (await import(pathToFileURL(resolve(src, file)).href)) as T;
  const { detectBLines, clipBLines } = await load<typeof BLines>('measure/bLines.ts');
  const { detectSolid, clipSolid } = await load<typeof LungSolid>('measure/lungSolid.ts');
  const { observe } = await load<typeof HeartFailure>('app/heartFailure.ts');
  const { polarFrame } = await load<typeof Clip>('app/bLineClip.ts');
  const { siteReadable, siteScore } = await load<typeof Protocols>('lus/protocols.ts');
  const fd = openSync(`${dir}/paciente-${patient}.bin`, 'r');
  const out: Row[] = [];
  for (const line of readFileSync(`${dir}/paciente-${patient}.jsonl`, 'utf8').trim().split('\n')) {
    const c = JSON.parse(line) as ClipHead;
    const bmode = { ...c.bmode, gainDb: c.bmode.gainDb + gain };
    const frames = c.frames.map(({ lines, samples }) => {
      const raw = Buffer.alloc(2 * lines * samples);
      if (readSync(fd, raw) !== raw.length) throw new Error(`paciente ${patient}: la señal acaba antes que sus clips`);
      const data = Float32Array.from(new Int16Array(raw.buffer, raw.byteOffset, lines * samples), (v) => 10 ** (v / 2000));
      return polarFrame({ lines, samples, data }, bmode, { fMHz: c.fMHz, apexMm: c.apexMm, lineStepRad: c.stepRad, tiltRad: 0 });
    });
    const solids = frames.map((f) => detectSolid(f));
    const lined = frames.map((f, i) => detectBLines(f, solids[i].surfaceMm));
    const clip = clipBLines(lined);
    const solid = clipSolid(solids);
    const o = observe({ clip, solid });
    const width = (test: (tissue: number, thick: number) => boolean): number[] =>
      c.frames.map((f) => f.truth.reduce((s, [t, D, thick]) => (test(t, thick) ? s + 2 * (c.apexMm + D) * c.stepRad : s), 0));
    out.push({
      patient,
      gain,
      set: c.set,
      zone: c.zone,
      a: c.a,
      b: c.b,
      yawDeg: c.yawDeg,
      grade: o.consolidation || siteReadable(o) ? siteScore(o) : null,
      unread: o.unread,
      count: o.count,
      consolidation: !!o.consolidation,
      effusion: !!o.effusion,
      irregular: !!o.irregularPleura,
      legibleMm: clip.visibleMm,
      airMm: solid.airMm,
      tissueMm: solid.tissueMm,
      fluidMm: solid.fluidMm,
      lungMm: mid(width((t) => t === (Tissue.Lung as number))),
      airlessMm: mid(width((t, thick) => t === (Tissue.AirlessLung as number) && thick >= THICK_AIRLESS_MM)),
      airlessMaxMm: Math.max(...width((t, thick) => t === (Tissue.AirlessLung as number) && thick >= SOME_AIRLESS_MM)),
      wetMm: mid(width((t, thick) => t === (Tissue.PleuralFluid as number) && thick >= THICK_FLUID_MM)),
      wetMaxMm: Math.max(...width((t) => t === (Tissue.PleuralFluid as number))),
    });
  }
  closeSync(fd);
  return out;
}

/** «n de m». */
const of = (rows: readonly Row[], base: (r: Row) => boolean, hit: (r: Row) => boolean): string => {
  const all = rows.filter(base);
  return all.length ? `${all.filter(hit).length} de ${all.length}` : '—';
};
/** Una tabla de Markdown: una fila por medida y una columna por grupo de clips. */
function table(
  title: string,
  groups: readonly [string, readonly Row[]][],
  lines: readonly [string, (r: Row) => boolean, (r: Row) => boolean][],
): string {
  const body = lines.map(([name, base, hit]) => `| ${[name, ...groups.map(([, rows]) => of(rows, base, hit))].join(' | ')} |`);
  return [`**${title}**`, '', `| Qué | ${groups.map(([g]) => g).join(' | ')} |`, `|${' --- |'.repeat(groups.length + 1)}`, ...body].join(
    '\n',
  );
}
const REAL_AIRLESS_MM = 8;
const REAL_FLUID_MM = 4;
const LUNG_IN_VIEW_MM = 10;
const real = (r: Row): boolean => r.airlessMm >= REAL_AIRLESS_MM;
const wet = (r: Row): boolean => r.wetMm >= REAL_FLUID_MM;
const sick = (r: Row): boolean => SICK[r.patient].includes(r.zone);
const LINES: readonly [string, (r: Row) => boolean, (r: Row) => boolean][] = [
  ['Consolidación verdadera, leída', real, (r) => r.consolidation],
  ['Derrame verdadero, leído', wet, (r) => r.effusion],
  ['Consolidación falsa, con pulmón a la vista', (r) => r.airlessMaxMm === 0 && r.lungMm >= LUNG_IN_VIEW_MM, (r) => r.consolidation],
  ['Consolidación falsa, sin pulmón a la vista', (r) => r.airlessMaxMm === 0 && r.lungMm < LUNG_IN_VIEW_MM, (r) => r.consolidation],
  ['Derrame falso', (r) => r.wetMaxMm === 0, (r) => r.effusion],
  ['Pleura irregular sin fibrosis', (r) => r.patient !== 4, (r) => r.irregular],
  ['Pleura irregular en la fibrosis (zonas enfermas)', (r) => r.patient === 4 && sick(r), (r) => r.irregular],
  ['Grado 0 sin 10 mm de pleura legible', () => true, (r) => r.grade === 0 && r.legibleMm < LUNG_IN_VIEW_MM],
  ['Grado 0 sobre una consolidación', real, (r) => r.grade === 0],
  ['Grado 0 en una zona enferma', sick, (r) => r.grade === 0],
  ['Clips sin leer', () => true, (r) => r.grade === null],
  ['Clips sin leer con pulmón a la vista', (r) => r.lungMm >= 20, (r) => r.grade === null],
];

export function report(rows: readonly Row[]): string {
  const gains = [...new Set(rows.map((r) => r.gain))].sort((a, b) => a - b);
  const patients = [...new Set(rows.map((r) => r.patient))].sort();
  const by = (g: number): Row[] => rows.filter((r) => r.gain === g);
  const parts = [
    table(
      'Por ganancia (dB sobre el preajuste)',
      gains.map((g) => [`${g > 0 ? '+' : ''}${g} dB`, by(g)]),
      LINES,
    ),
  ];
  for (const g of gains)
    parts.push(
      table(
        `Por paciente, ${g > 0 ? '+' : ''}${g} dB`,
        patients.map((p) => [`Paciente ${p}`, by(g).filter((r) => r.patient === p)]),
        LINES,
      ),
    );
  parts.push(
    table(
      'Por orientación, todas las ganancias',
      [
        ['Recta', rows.filter((r) => r.yawDeg === 0)],
        ['Girada', rows.filter((r) => r.yawDeg !== 0)],
      ],
      LINES,
    ),
  );
  return parts.join('\n\n');
}

if (!isMainThread) void run(workerData as Job).then((rows) => parentPort!.postMessage(rows));
else if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir, ...rest] = process.argv.slice(2);
  const opt = (name: string, value: string): string => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : value);
  if (!dir)
    throw new Error(
      'uso: npx tsx tools/detector/table.ts <carpeta> [--gains 0,-10,10] [--src <carpeta>] [--patients 1,2] [--json <archivo>]',
    );
  const jobs: Job[] = opt('--patients', '1,2,3,4')
    .split(',')
    .flatMap((p) =>
      opt('--gains', '0,-10,10')
        .split(',')
        .map((g) => ({ dir, src: opt('--src', 'src'), patient: Number(p), gain: Number(g) })),
    );
  const rows: Row[][] = [];
  const next = async (): Promise<void> => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const w = new Worker(new URL(import.meta.url), { workerData: job, execArgv: ['--import', 'tsx'] });
      rows.push(await new Promise<Row[]>((done, fail) => w.once('message', done).once('error', fail)));
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, Math.ceil(cpus().length / 3)) }, next));
  const flat = rows.flat().sort((a, b) => a.patient - b.patient);
  const json = opt('--json', '');
  if (json) writeFileSync(json, flat.map((r) => JSON.stringify(r)).join('\n'));
  console.log(report(flat));
}
