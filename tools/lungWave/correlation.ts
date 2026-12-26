import { readFileSync } from 'node:fs';

/**
 * Lee las salidas de `lungWave.c` y da, por tramo de profundidad, el nivel de la neblina bajo la pleura y su correlación (IQ, en módulo) con la
 * de antes de deslizar el pulmón (decisión 89).
 *
 *   npx tsx tools/lungWave/correlation.ts salida-1.txt salida-2.txt …
 */
type Line = { glide: number; iq: [number, number][] };
const START_MM = 12;
const STEP_MM = 0.05;
const BANDS = [
  [17.6, 22],
  [22, 26],
  [26, 31],
] as const;

const load = (file: string): Line[] =>
  readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((row) => {
      const v = row.trim().split(/\s+/).map(Number);
      return { glide: v[0], iq: Array.from({ length: (v.length - 1) / 2 }, (_, i): [number, number] => [v[1 + 2 * i], v[2 + 2 * i]]) };
    });
const energy = (v: [number, number][]) => v.reduce((a, [i, q]) => a + i * i + q * q, 0);
const correlation = (a: [number, number][], b: [number, number][]): number => {
  let re = 0;
  let im = 0;
  a.forEach(([i, q], k) => {
    re += i * b[k][0] + q * b[k][1];
    im += q * b[k][0] - i * b[k][1];
  });
  return Math.hypot(re, im) / Math.sqrt(energy(a) * energy(b));
};
const mean = (v: number[]) => v.reduce((a, x) => a + x, 0) / v.length;

const runs = process.argv.slice(2).map(load);
if (!runs.length) throw new Error('Falta al menos una salida de lungWave');
for (const [from, to] of BANDS) {
  const band = (l: Line) => l.iq.slice(Math.round((from - START_MM) / STEP_MM), Math.round((to - START_MM) / STEP_MM));
  const level = mean(
    runs.map((r) => {
      const peak = Math.max(...r[0].iq.map(([i, q]) => i * i + q * q));
      return 10 * Math.log10(energy(band(r[0])) / band(r[0]).length / peak);
    }),
  );
  const byGlide = runs[0].map((l, k) => `${l.glide}: ${mean(runs.map((r) => correlation(band(r[0]), band(r[k])))).toFixed(2)}`);
  console.log(`${from}–${to} mm  nivel ${level.toFixed(1)} dB  correlación por deslizamiento (mm)  ${byGlide.join('  ')}`);
}
