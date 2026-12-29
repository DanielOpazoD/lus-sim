import { lungFillAt, lungMapZ } from '../anatomy/organs/lungFill';
import { LUNG_LESION_RUNTIME } from '../anatomy/organs/lungFillBake';
import { registerLungLesions } from '../anatomy/organs/lungLesionRuntime';
import { phiAtWallArc, wallArc } from '../anatomy/organs/wall';
import { diaphragmHeight } from '../anatomy/primitives';
import { Tissue } from '../anatomy/tissues';
import { dot, normalize, type Vec3 } from '../core/vec3';
import { validateLesions, type LungLesions } from '../physiology/lungLesions';
import { pointOnLine, type ProbePose } from '../probe/probe';
import { readSurfaceHit, shardLight } from '../ultrasound/lungSurface';
import { COARSE_DEPTH } from '../ultrasound/renderer';
import { transmissionHitsLine, type HitsLineQuery } from '../ultrasound/transmission';
import { linesWithin, type LineError } from './equivalenceSweep';
import type { Simulator } from './simulator';

/**
 * Las lesiones del pulmón en la GPU (decisión 62), solo para la e2e y las fotos:
 *  - `setLungLesions`: consolidaciones, derrame y fibrosis del paciente (`physiology/lungLesions.ts`);
 *  - `pleuraPose`: la pose de la sonda sobre un punto (u, z) del mapa pleural, el de las lesiones y la aireación;
 *  - `surfaceEquivalence`: la superficie del aire que A0 publica por línea (tipo, profundidad y lo que la pasada B lee de ella)
 *    frente a la marcha de TS (`transmissionHitsLine`) sobre la misma escena;
 *  - `frameRepeat`: el mismo instante dibujado varias veces, que tiene que dar bit a bit la misma envolvente;
 *  - `tissueLevel` y `surfaceSeries`: el nivel de un tejido y el de las líneas A bajo cada tipo de superficie, en la envolvente.
 */
export function setLungLesions(sim: Simulator, lesions: LungLesions | null): void {
  if (lesions) validateLesions(lesions);
  // los ganchos traen el código de las lesiones: el cambio es inmediato
  registerLungLesions(LUNG_LESION_RUNTIME);
  sim.patient.lesions = lesions ?? undefined;
  sim.scene.syncLungLesions(sim.patient);
}

/** La sonda sobre el punto (u, z) del mapa pleural (mm), perpendicular a la piel; `yaw` 0, longitudinal. */
export const pleuraPose = (sim: Simulator, u: number, z: number, yaw = 0): ProbePose => ({
  phi: phiAtWallArc(u, sim.scene.torso),
  z,
  yaw,
  rock: 0,
  tilt: 0,
  lift: 0,
});

/** Lo que A0 pregunta en cada punto del mundo, en la escena del cuadro actual. */
export function hitsQuery(sim: Simulator): HitsLineQuery {
  const scene = sim.scene;
  const instant = sim.anatomy.instantFor(sim.sample);
  const dome = (x: number, y: number) => diaphragmHeight(x, y, scene.diaphragm, scene.torso);
  const mat = (p: Vec3): Vec3 => sim.anatomy.deformation.toMaterial(p, sim.sample.resp);
  return {
    at: (p) => {
      const m = mat(p);
      const c = scene.classify(m, instant);
      if (c.tissue !== Tissue.Lung) return { tissue: c.tissue, normal: c.boundaryNormal, curtain: false };
      return {
        tissue: c.tissue,
        curtain: scene.inLungRecess(m),
        // Solo al reflejar. El aire puede carecer de interfaz local. Misma derivada que sdDome y AnatomyScene.fillNormal.
        get normal(): Vec3 {
          const h = 0.5;
          const [x, y] = m;
          return normalize([(dome(x + h, y) - dome(x - h, y)) / (2 * h), (dome(x, y + h) - dome(x, y - h)) / (2 * h), -1]);
        },
      };
    },
    behind: (p) => scene.classify(mat(p), instant, false).tissue,
    insideWall: (p) => scene.insideWallMm(mat(p)),
    curtainEdge: (p) => scene.lungEdgeMm(mat(p), instant),
    edgeFilled: (p, dz) => scene.lungEdgeFilled(mat(p), dz, instant),
    pleuralAir: (p) => scene.pleuralAirMm(mat(p), instant),
  };
}

export interface SurfaceEquivalence {
  /** Líneas comparadas y cuántas tienen, en TS, cada tipo de superficie (3, 2 y 1). */
  lines: number;
  pleura: number;
  fluid: number;
  airless: number;
  /** Líneas con otro tipo, o con superficie en una y no en la otra. */
  kindMismatch: number;
  /** Mayor diferencia de profundidad (mm) y de lo que B lee de la superficie, en las líneas del mismo tipo. */
  depthMaxErrMm: number;
  glowMaxErr: number;
  insideMaxErrMm: number;
  /** Líneas cuya normal bajo el líquido difiere más de 1e-3: la esquina entre la pared y la cúpula, donde elegir es un empate. */
  normalMismatch: number;
  lossMaxErr: number;
  worst: string;
}

/** Lo que `v` se aparta de lo que abarcan `xs` (0 si cae dentro). */
const outside = (v: number, xs: readonly number[]): number => Math.max(0, Math.min(...xs) - v, v - Math.max(...xs));

/**
 * Con `error` (lo que la precisión de la GPU aparta un punto de su línea), la línea de la GPU se compara con lo que da TS en su sitio y a los
 * lados (`linesWithin`): vale si es una de esas, o si cae entre ellas. No es una tolerancia en milímetros ni en brillo, que tendría que cubrir la
 * frontera más empinada: solo cede donde apartarse unas milésimas ya cambia lo que se ve.
 */
export function surfaceEquivalence(sim: Simulator, error?: LineError): SurfaceEquivalence {
  sim.render();
  const h2 = sim.renderer.readPleuraHits();
  const tr = sim.transducer;
  const depth = sim.bmode.depthMm;
  const q = hitsQuery(sim);
  const scene = sim.scene;
  const caudal = sim.anatomy.instantFor(sim.sample).diaphragmCaudalMm;
  const f = scene.lungFill.fill;
  const out: SurfaceEquivalence = {
    lines: tr.lines,
    pleura: 0,
    fluid: 0,
    airless: 0,
    kindMismatch: 0,
    depthMaxErrMm: 0,
    glowMaxErr: 0,
    insideMaxErrMm: 0,
    normalMismatch: 0,
    lossMaxErr: 0,
    worst: '',
  };
  for (let l = 0; l < tr.lines; l++) {
    // el ángulo de la línea l en la GPU (`lineTheta(vUv.x)`, centro del téxel)
    const theta0 = -tr.halfSector + (2 * tr.halfSector * (l + 0.5)) / tr.lines;
    const twins = linesWithin(sim, theta0, error).map((line) => ({
      ...line,
      hit: transmissionHitsLine(q, line.origin, line.dir, depth, COARSE_DEPTH).pleura,
    }));
    const gpu = readSurfaceHit(h2, l);
    const same = twins.filter((t) => (t.hit?.kind ?? 0) === (gpu?.kind ?? 0));
    const near = same[0] ?? twins[0];
    const { theta, dir, hit: cpu } = near;
    if (cpu) out[cpu.kind === 1 ? 'airless' : cpu.kind === 2 ? 'fluid' : 'pleura']++;
    if (!same.length) {
      out.kindMismatch++;
      out.worst ||= `línea ${l}: tipo TS ${cpu?.kind ?? '—'} a ${cpu?.D.toFixed(2) ?? '—'} mm, GPU ${gpu?.kind ?? '—'} a ${gpu?.D.toFixed(2) ?? '—'} mm`;
      continue;
    }
    if (!cpu || !gpu) continue;
    out.depthMaxErrMm = Math.max(
      out.depthMaxErrMm,
      outside(
        gpu.D,
        same.map((t) => t.hit!.D + t.shift),
      ),
    );
    /** El punto del mapa pleural donde esa línea tiene la superficie de la GPU. */
    const place = (line: { theta: number; shift: number }) => {
      const m = sim.anatomy.deformation.toMaterial(pointOnLine(sim.frame, tr, line.theta, gpu.D + line.shift), sim.sample.resp);
      const inside = Math.max(scene.insideWallMm(m), 0);
      const slide = scene.lungGlideMm(m, caudal);
      return { m, inside, u: wallArc(m, scene.torso), mapZ: (i: number): number => lungMapZ(m, slide, i) };
    };
    if (cpu.kind === 1) {
      const at = twins.map(place);
      const glow = at.map((p) => lungFillAt(f, p.u, p.mapZ(p.inside))[1] * shardLight(p.u, p.mapZ(p.inside), p.inside));
      out.glowMaxErr = Math.max(out.glowMaxErr, outside(gpu.glow, glow));
      out.insideMaxErrMm = Math.max(
        out.insideMaxErrMm,
        outside(
          gpu.inside,
          at.map((p) => p.inside),
        ),
      );
    } else if (cpu.kind === 2) {
      const n = scene.fluidSurfaceNormal(place(near).m);
      const lat: Vec3 = [0, 1, 2].map((i) => sim.frame.lateral[i] * Math.cos(theta) - sim.frame.axial[i] * Math.sin(theta)) as Vec3;
      if (Math.hypot(gpu.normal[0] - dot(n, normalize(dir)), gpu.normal[1] - dot(n, lat)) > 1e-3) out.normalMismatch++;
    } else {
      const loss = twins.map(place).map((p) => (f.maxRough > 0 ? lungFillAt(f, p.u, p.mapZ(0))[2] : 0));
      out.lossMaxErr = Math.max(out.lossMaxErr, outside(gpu.loss, loss));
    }
  }
  return out;
}

export interface FrameRepeat {
  /** Muestras comparadas, cuántas cambian de un dibujo a otro del mismo cuadro y la mayor diferencia (envolvente lineal). */
  samples: number;
  changed: number;
  maxDiff: number;
}

/**
 * El mismo instante y el mismo ruido, `times` veces más: la envolvente de la mirada 0 o, con `compound`, las de las dos dirigidas. La
 * GPU de Apple (ANGLE sobre Metal) deja muestras al azar cuando el programa de la pasada B crece demasiado, sin ningún error: esto lo ve.
 */
export function frameRepeat(sim: Simulator, compound: boolean, times = 4): FrameRepeat {
  const draw = (): Float32Array[] => {
    const looks = compound ? sim.profile.compound.order.length : 1;
    for (let i = 0; i < looks; i++) {
      // el ruido del receptor sale del número de cuadro
      sim.renderer['frameCount'] = 1000 + i;
      sim.render();
    }
    return compound ? [1, 2].map((k) => sim.renderer.readLookEnvelope(k).data) : [sim.renderer.readEnvelope().data];
  };
  const first = draw();
  const out: FrameRepeat = { samples: first.reduce((n, a) => n + a.length, 0), changed: 0, maxDiff: 0 };
  for (let k = 0; k < times; k++)
    draw().forEach((b, i) => {
      for (let j = 0; j < b.length; j++)
        if (b[j] !== first[i][j]) {
          out.changed++;
          out.maxDiff = Math.max(out.maxDiff, Math.abs(b[j] - first[i][j]));
        }
    });
  return out;
}

const mean = (sum: number, n: number): number => (n > 0 ? 10 * Math.log10(sum / n) : NaN);

export interface TissueLevelOptions {
  tissue: keyof typeof Tissue;
  fromMm: number;
  toMm: number;
  /** Cota de la distancia al borde del tejido desde la que cuenta una muestra (mm). En el pulmón sin aire es corta (`LUNG_FILL_LIP`). */
  insetMm?: number;
}

export interface TissueLevel {
  /** Nivel mediano de la envolvente (dB) y el mismo sin lo que se ha perdido por el camino (la transmisión que dibuja la pasada B). */
  db: number;
  compensatedDb: number;
  samples: number;
}

/** Nivel de un tejido en la envolvente de la mirada 0, entre dos profundidades. */
export function tissueLevel(sim: Simulator, opts: TissueLevelOptions): TissueLevel {
  sim.render();
  const env = sim.renderer.readEnvelope();
  const tr = sim.transducer;
  const instant = sim.anatomy.instantFor(sim.sample);
  const transmission = sim.renderer.readTransmission();
  const levels: number[] = [];
  const compensated: number[] = [];
  for (let l = 0; l < env.lines; l += 2) {
    const theta = -tr.halfSector + (2 * tr.halfSector * (l + 0.5)) / env.lines;
    for (let s = 0; s < env.samples; s += 3) {
      const r = ((s + 0.5) * sim.bmode.depthMm) / env.samples;
      if (r < opts.fromMm || r > opts.toMm) continue;
      const c = sim.scene.classify(sim.anatomy.deformation.toMaterial(pointOnLine(sim.frame, tr, theta, r), sim.sample.resp), instant);
      if (c.tissue !== Tissue[opts.tissue] || c.boundaryDistance < (opts.insetMm ?? 0.5)) continue;
      const t =
        transmission.drawn![Math.min(Math.floor((r / sim.bmode.depthMm) * transmission.samples), transmission.samples - 1) * env.lines + l];
      levels.push(env.data[s * env.lines + l]);
      if (t > 1e-3) compensated.push(env.data[s * env.lines + l] / t);
    }
  }
  const medianDb = (v: number[]): number => 20 * Math.log10(v.sort((a, b) => a - b)[v.length >> 1]);
  return { db: medianDb(levels), compensatedDb: medianDb(compensated), samples: levels.length };
}

export interface SurfaceSeries {
  /** Líneas con ese tipo de superficie. */
  lines: number;
  /** La réplica (a 2D ± 1 mm) sobre lo que hay antes y después (de 2,5 a 5 mm): lo que asoma la línea A, en dB. */
  replicaDb: number;
}

/** La primera línea A bajo cada tipo de superficie del aire de la pose actual, en la envolvente de la mirada 0. */
export function surfaceSeries(sim: Simulator): Record<'pleura' | 'fluid' | 'airless', SurfaceSeries> {
  sim.render();
  const env = sim.renderer.readEnvelope();
  const h2 = sim.renderer.readPleuraHits();
  const mm = sim.bmode.depthMm / env.samples;
  const acc = [1, 2, 3].map(() => ({ lines: 0, on: 0, nOn: 0, off: 0, nOff: 0 }));
  for (let l = 0; l < env.lines; l++) {
    const hit = readSurfaceHit(h2, l);
    if (!hit || 2 * hit.D + 5 > sim.bmode.depthMm) continue;
    const a = acc[hit.kind - 1];
    a.lines++;
    for (let s = Math.ceil((2 * hit.D - 5) / mm); s * mm < 2 * hit.D + 5; s++) {
      const d = Math.abs(s * mm - 2 * hit.D);
      const p = env.data[s * env.lines + l] ** 2;
      if (d <= 1) [a.on, a.nOn] = [a.on + p, a.nOn + 1];
      else if (d >= 2.5) [a.off, a.nOff] = [a.off + p, a.nOff + 1];
    }
  }
  const [airless, fluid, pleura] = acc.map((a) => ({ lines: a.lines, replicaDb: mean(a.on, a.nOn) - mean(a.off, a.nOff) }));
  return { pleura, fluid, airless };
}
