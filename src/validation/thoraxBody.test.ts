import { beforeAll, describe, expect, it } from 'vitest';
import { torsoSkinPoint } from '../anatomy/primitives';
import { AnatomyScene, BASELINE_INSTANT } from '../anatomy/scene';
import { THORAX_LINE_NAMES, thoraxLinePhi, type ThoraxLine } from '../anatomy/thoraxLines';
import { Tissue } from '../anatomy/tissues';
import { explorationCoverage, probeCenterContent } from '../app/coverage';
import { locateProbe } from '../app/probeLocation';
import type { Vec3 } from '../core/vec3';
import { defaultPatient } from '../physiology/patientState';
import { defaultPose, type PatientPosition, type ProbePose } from '../probe/probe';
import { decodeBody, type BodyAsset, type BodyMaterial } from '../ui/thorax/asset';
import { patientToView, SCAN_LIMITS } from '../ui/thorax/geometry';
import { simpleBody } from '../ui/thorax/mannequin';
import { BodySurface } from '../ui/thorax/surface';
import { ribOf, ribZ } from './support/chestView';
import { bodyBytes, bodyFile, bodyManifest, sha256 } from './support/thoraxBody';

const scene = new AnatomyScene(defaultPatient());
const { torso } = scene;
let body: BodyAsset;
let surface: BodySurface;
beforeAll(async () => {
  body = decodeBody(await bodyBytes());
  surface = new BodySurface(torso, body.surface);
});

/** Cortes (mm) de una pieza con el semiplano de `phi`, dos puntos seguidos por triángulo: hondura desde la elipse y altura. */
function section(name: string, phi: number, kind: BodyMaterial = 'bone'): [depth: number, z: number][] {
  const mesh = bodyManifest().mallas.find((m) => m.material === kind)!;
  let first = 0;
  let count = 0;
  for (const [piece, , triangles] of mesh.piezas) {
    if (piece === name) {
      count = triangles;
      break;
    }
    first += triangles;
  }
  if (!count) return [];
  const geometry = body.meshes.get(kind)!;
  const index = geometry.getIndex()!;
  const position = geometry.getAttribute('position');
  const at = torsoSkinPoint(phi, 0, torso);
  const n = surface.normal(phi);
  const out: [number, number][] = [];
  for (let t = first; t < first + count; t++) {
    const p = [0, 1, 2].map((e): Vec3 => {
      const i = index.getX(3 * t + e);
      return [position.getX(i) * 1000 - at[0], position.getZ(i) * 1000 - at[1], position.getY(i) * 1000];
    });
    const side = p.map((q) => q[0] * -n[1] + q[1] * n[0]);
    const cuts: [number, number][] = [];
    for (let e = 0; e < 3; e++) {
      const f = (e + 1) % 3;
      if (side[e] > 0 === side[f] > 0) continue;
      const k = side[e] / (side[e] - side[f]);
      const cut = p[e].map((v, c) => v + (p[f][c] - v) * k);
      const depth = -(cut[0] * n[0] + cut[1] * n[1]);
      cuts.push([depth, cut[2]]);
    }
    if (cuts.length === 2 && cuts.every(([depth]) => depth < 80)) out.push(...cuts);
  }
  return out;
}
/** Último espacio abierto junto al reborde costal: más abajo los cartílagos se funden, como en el cuerpo, y el modelo los deja separados. */
const MARGIN: Partial<Record<ThoraxLine, number>> = { parasternal: 5, midclavicular: 6, anteriorAxillary: 8 };
/** Las costillas (hueso o cartílago) que se ven en `phi`, de arriba abajo: borde inferior y superior (mm). */
function ribsAt(side: 'left' | 'right', phi: number): [number, number][] {
  const bone = bodyManifest().mallas.find((m) => m.material === 'bone')!;
  const names = bone.piezas.map((p) => p[0]).filter((name) => new RegExp(`^${side} .*( rib|costal cartilages?)$`).test(name));
  const cuts = names.flatMap((name) => {
    const points = section(name, phi);
    return Array.from({ length: points.length / 2 }, (_, i): [number, number] => {
      const [a, b] = [points[2 * i][1], points[2 * i + 1][1]];
      return [Math.min(a, b), Math.max(a, b)];
    });
  });
  const merged: [number, number][] = [];
  for (const [low, high] of cuts.sort((a, b) => b[1] - a[1])) {
    const last = merged[merged.length - 1];
    if (last && high > last[0] - 0.5) last[0] = Math.min(last[0], low);
    else merged.push([low, high]);
  }
  return merged;
}
/** Anchura (mm) sin hueso ni cartílago del modelo, en `phi`, alrededor de `z`; nula si allí hay hueso (la escápula). */
function modelGap(phi: number, z: number): number | null {
  const at = torsoSkinPoint(phi, 0, torso);
  const n = surface.normal(phi);
  const solid = (height: number): boolean => {
    for (let d = 3; d < 34; d++) {
      const { tissue } = scene.classify([at[0] - n[0] * d, at[1] - n[1] * d, height], BASELINE_INSTANT);
      if (tissue === Tissue.Bone || tissue === Tissue.Cartilage) return true;
      if (tissue === Tissue.Lung) return false;
    }
    return false;
  };
  if (solid(z)) return null;
  let [up, down] = [z, z];
  while (!solid(up) && up < z + 30) up += 0.5;
  while (!solid(down) && down > z - 30) down -= 0.5;
  return up - down;
}
/** Alturas (mm) del centro de las costillas del modelo en `phi`, por su número: donde la sonda pasa del espacio `n − 1` al `n`. */
function modelRibs(phi: number): Map<number, number> {
  const out = new Map<number, number>();
  let last: number | null = null;
  for (let z = 215; z > -190; z -= 1) {
    const { ics } = locateProbe(scene, { ...defaultPose(), phi, z });
    if (ics !== null && last !== null && ics === last + 1 && !out.has(ics)) out.set(ics, z + 0.5);
    last = ics;
  }
  return out;
}

/** Alturas (mm), de abajo arriba, a las que el haz perpendicular a la piel en `phi` llega a un tejido del modelo antes que al pulmón. */
function modelHeights(phi: number, wanted: Tissue): number[] {
  const at = torsoSkinPoint(phi, 0, torso);
  const n = surface.normal(phi);
  const out: number[] = [];
  for (let z = -190; z < 120; z += 2)
    for (let d = 3; d < 60; d++) {
      const { tissue } = scene.classify([at[0] - n[0] * d, at[1] - n[1] * d, z], BASELINE_INSTANT);
      if (tissue === wanted) out.push(z);
      if (tissue === wanted || tissue === Tissue.Lung) break;
    }
  return out;
}
/** Lo más bajo y lo más alto (mm) que llegan en `phi` las piezas dibujadas de una malla. */
function drawnHeights(kind: BodyMaterial, name: RegExp, phi: number): [low: number, high: number] {
  const pieces = bodyManifest()
    .mallas.find((m) => m.material === kind)!
    .piezas.map((p) => p[0]);
  const z = pieces.filter((piece) => name.test(piece)).flatMap((piece) => section(piece, phi, kind).map((p) => p[1]));
  return [Math.min(...z), Math.max(...z)];
}

describe('El cuerpo realista que se publica', () => {
  it('es el del manifiesto, con autoría, licencia y modificaciones, y cabe en su presupuesto', () => {
    const data = bodyFile();
    const manifest = bodyManifest();
    expect(sha256(data)).toBe(manifest.sha256.gzip);
    expect(data.length).toBe(manifest.bytes.gzip);
    // presupuesto declarado (docs/TESTING.md): menos de 800 KB por la red y 200 000 triángulos en total
    expect(data.length).toBeLessThan(800 * 1024);
    let triangles = 0;
    for (const [kind, geometry] of body.meshes) {
      const index = geometry.getIndex()!;
      triangles += index.count / 3;
      const listed = manifest.mallas.find((m) => m.material === kind)!;
      expect(listed.triangulos, kind).toBe(index.count / 3);
      expect(
        listed.piezas.reduce((sum, p) => sum + p[2], 0),
        kind,
      ).toBe(index.count / 3);
      const vertices = geometry.getAttribute('position').count;
      expect(Array.from(index.array).every((i) => i < vertices)).toBe(true);
      expect(Array.from(geometry.getAttribute('position').array).every(Number.isFinite)).toBe(true);
    }
    expect(triangles).toBe(manifest.triangulos);
    expect(triangles).toBeLessThan(200_000);
    // un triángulo que no es de ningún hueso es una esquirla del generador (una de 12 cm en el cuello, 25-12-2026)
    expect(manifest.mallas.flatMap((m) => m.piezas.map((p) => p[0]))).not.toContain('sin dueño');
    const sources = new Set(manifest.mallas.flatMap((m) => m.piezas.map((p) => p[1])));
    for (const source of sources) expect(manifest.fuentes[source]?.licencia, source).toMatch(/^(CC BY 4\.0|MIT)$/);
    expect(manifest.fuentes['bodyparts3d'].autoria).toContain('The Database Center for Life Science');
    expect(manifest.fuentes['s0028'].doi).toBe('10.5281/zenodo.22688904');
    for (const source of ['bodyparts3d', 's0028']) expect(manifest.fuentes[source].modificaciones.length).toBeGreaterThan(40);
  });

  it('los once espacios de cada lado están donde la sonda los explora, con su número y su anchura, en las siete líneas', () => {
    const seen = new Set<string>();
    const errors: number[] = [];
    for (const side of ['left', 'right'] as const)
      for (const line of THORAX_LINE_NAMES) {
        const phi = thoraxLinePhi(line, torso, side === 'left' ? 1 : -1);
        const [bones, model] = [ribsAt(side, phi), modelRibs(phi)];
        // de arriba abajo, el hueco bajo la costilla dibujada número i + 1 es el espacio i + 1
        bones.slice(1).forEach((lower, i) => {
          const [top, bottom] = [bones[i][0], lower[1]];
          const [center, width] = [(top + bottom) / 2, top - bottom];
          const n = i + 1;
          const what = `${side} ${line}, espacio ${n}`;
          if (n > (MARGIN[line] ?? 11)) return;
          expect(width, what).toBeGreaterThan(4);
          expect(width, what).toBeLessThan(28);
          expect(locateProbe(scene, { ...defaultPose(), phi, z: center }).ics, what).toBe(n);
          seen.add(`${side} ${n}`);
          const [upper, below] = [model.get(n), model.get(n + 1)];
          if (upper === undefined || below === undefined) return;
          errors.push(center - (upper + below) / 2);
          expect(Math.abs(errors[errors.length - 1]), what).toBeLessThan(4);
          const gap = modelGap(phi, (upper + below) / 2);
          if (gap !== null) expect(Math.abs(width - gap), `${what}: anchura`).toBeLessThan(7);
        });
        // y no falta ninguno: tantas costillas como en el modelo, salvo las puntas flotantes de la 11.ª y la 12.ª, que acaban antes
        expect(bones.length, `${side} ${line}: ${JSON.stringify(bones)}`).toBeGreaterThanOrEqual(
          Math.min(model.size + 1, 1 + (MARGIN[line] ?? 9)),
        );
      }
    expect(seen.size).toBe(22);
    expect(errors.length).toBeGreaterThan(90);
    expect(errors.reduce((s, e) => s + Math.abs(e), 0) / errors.length).toBeLessThan(1);
  });

  it('el pulmón acaba donde la sonda deja de verlo, y debajo están el hígado a la derecha y el bazo a la izquierda', () => {
    const phiOf = (line: ThoraxLine, side: 'left' | 'right') => thoraxLinePhi(line, torso, side === 'left' ? 1 : -1);
    for (const side of ['left', 'right'] as const)
      for (const line of ['midclavicular', 'anteriorAxillary', 'midaxillary', 'posteriorAxillary', 'scapular'] as const) {
        const phi = phiOf(line, side);
        const [low] = drawnHeights('lung', new RegExp(`^${side} `), phi);
        const border = modelHeights(phi, Tissue.Lung)[0];
        // delante, a la izquierda, la incisura cardiaca del caso sube algo más
        expect(Math.abs(low - border), `borde del pulmón, ${side} ${line}: ${low} y ${border}`).toBeLessThan(
          side === 'left' && line === 'midclavicular' ? 15 : 5,
        );
      }
    for (const line of ['midclavicular', 'anteriorAxillary', 'midaxillary', 'posteriorAxillary'] as const) {
      const phi = phiOf(line, 'right');
      const heights = modelHeights(phi, Tissue.Liver);
      const [low, high] = drawnHeights('viscera', /^liver$/, phi);
      // el hígado sube tras la base del pulmón, así que no queda hueco entre los dos, y no pasa del que se explora
      expect(high, `hígado, ${line}`).toBeGreaterThan(modelHeights(phi, Tissue.Lung)[0]);
      expect(low, `hígado, ${line}`).toBeGreaterThan(heights[0] - 5);
      expect(low, `hígado, ${line}`).toBeLessThan(heights[0] + 36);
    }
    for (const line of ['midaxillary', 'posteriorAxillary'] as const) {
      const phi = phiOf(line, 'left');
      const heights = modelHeights(phi, Tissue.Spleen);
      const [low, high] = drawnHeights('viscera', /^spleen$/, phi);
      // donde se dibuja el bazo, la sonda ve bazo; y no asoma de la parrilla: como mucho, el alto de una costilla bajo la última
      expect(low, `bazo, ${line}`).toBeGreaterThan(heights[0]);
      expect(high, `bazo, ${line}`).toBeLessThan(heights[heights.length - 1] + 10);
      const last = ribsAt('left', phi).at(-1)!;
      expect(low, `bazo, ${line}`).toBeGreaterThan(last[0] - 14);
    }
  });

  it('ningún hueso ni órgano asoma por la piel que se ve en la pared que se explora', () => {
    for (const kind of ['bone', 'lung', 'viscera', 'diaphragm'] as const) {
      const position = body.meshes.get(kind)!.getAttribute('position');
      let worst = -Infinity;
      for (let i = 0; i < position.count; i++) {
        const p: Vec3 = [position.getX(i) * 1000, position.getZ(i) * 1000, position.getY(i) * 1000];
        const { phi, z } = surface.locate(p);
        // sobre la clavícula, el hombro se pliega sobre la pared: allí «por fuera» de ella sigue siendo carne
        if (z < SCAN_LIMITS.zMin || z > Math.min(surface.top(phi), 160)) continue;
        const [skin, n] = [surface.point(phi, z), surface.normal(phi)];
        worst = Math.max(worst, (p[0] - skin[0]) * n[0] + (p[1] - skin[1]) * n[1]);
      }
      expect(worst, kind).toBeLessThan(0);
    }
  });

  it('de la clavícula al pectoral la piel es una sola pendiente, sin surco (decisión 76)', () => {
    // el perfil (hondura, altura) de la piel a `x` mm de la línea media, y lo que le falta hasta su envolvente convexa
    const profile = (x: number): [number, number][] =>
      Array.from({ length: 44 }, (_, i) => {
        const z = 42 + 3 * i;
        let [lo, hi] = [0.02 * Math.PI, 0.5 * Math.PI];
        for (let k = 0; k < 40; k++) {
          const mid = (lo + hi) / 2;
          if (surface.point(mid, z)[0] > x) lo = mid;
          else hi = mid;
        }
        return [surface.point(lo, z)[1], z];
      });
    for (const x of [40, 60, 80, 100]) {
      const line = profile(x);
      let hollow = 0;
      for (let i = 1; i < line.length - 1; i++)
        for (let a = 0; a < i; a++)
          for (let b = i + 1; b < line.length; b++) {
            const t = (line[i][1] - line[a][1]) / (line[b][1] - line[a][1]);
            hollow = Math.max(hollow, line[a][0] + t * (line[b][0] - line[a][0]) - line[i][0]);
          }
      // en la persona de la TC, 0,2–0,4 mm; el cuerpo anterior tenía de 11 a 15
      expect(hollow, `a ${x} mm de la línea media`).toBeLessThan(2);
    }
  });

  it('del costado al brazo la piel sube seguida: el hombro no cuelga sobre la axila (decisión 77)', () => {
    const geometry = body.meshes.get('skin')!;
    const index = geometry.getIndex()!;
    const position = geometry.getAttribute('position');
    let hanging = 0;
    let armpit = 0;
    for (let t = 0; t < index.count; t += 3) {
      const [a, b, c] = [0, 1, 2].map((e): Vec3 => {
        const i = index.getX(t + e);
        return [position.getX(i) * 1000, position.getZ(i) * 1000, position.getY(i) * 1000];
      });
      const z = (a[2] + b[2] + c[2]) / 3;
      if (Math.abs(a[0] + b[0] + c[0]) / 3 < 120 || z < 90 || z > 190) continue;
      const [u, v] = [b, c].map((p) => p.map((q, e) => q - a[e]));
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const area = Math.hypot(...n);
      armpit += area / 200;
      if (Math.abs(n[2]) > 0.7 * area) hanging += area / 200;
    }
    expect(armpit).toBeGreaterThan(400);
    // cm² a más de 45° de la vertical; con el hombro anterior, una bola bajo el brazo, eran 34
    expect(hanging).toBeLessThan(2);
  });

  it('la tabla de alturas es la piel dibujada', () => {
    const position = body.meshes.get('skin')!.getAttribute('position');
    const errors: number[] = [];
    for (let i = 0; i < position.count; i++) {
      const p: Vec3 = [position.getX(i) * 1000, position.getZ(i) * 1000, position.getY(i) * 1000];
      const { phi, z } = surface.locate(p);
      // por encima de la axila, el brazo comparte (φ, z) con la pared que tapa
      if (z < SCAN_LIMITS.zMin || z > 100) continue;
      const on = surface.point(phi, z);
      errors.push(Math.hypot(p[0] - on[0], p[1] - on[1]));
    }
    errors.sort((a, b) => a - b);
    expect(errors.length).toBeGreaterThan(5000);
    expect(errors[Math.floor(errors.length * 0.99)]).toBeLessThan(1);
  });
});

describe('La sonda sobre la piel que se ve', () => {
  const pose = defaultPose();
  it('ida y vuelta: un punto de esa piel vuelve a su (φ, z) a menos de 1 mm', () => {
    for (let f = -0.5; f < 1.5; f += 0.023) {
      const phi = f * Math.PI;
      for (let z = -198; z <= surface.top(phi); z += 11) {
        const p = surface.point(phi, z);
        const back = surface.locate(p);
        const again = torsoSkinPoint(back.phi, back.z, torso);
        const real = torsoSkinPoint(phi, z, torso);
        expect(Math.hypot(again[0] - real[0], again[1] - real[1], again[2] - real[2]), `${f} ${z}`).toBeLessThan(1);
      }
    }
  });

  it('un rayo hacia un punto visible de la pared apunta a ese punto; si pasa de largo, a la silueta', () => {
    const eye: Vec3 = [0, 1600, 120];
    const towards = (p: Vec3): Vec3 => {
      const d = p.map((v, i) => v - eye[i]);
      const l = Math.hypot(...d);
      return [d[0] / l, d[1] / l, d[2] / l];
    };
    for (const [f, z] of [
      [0.5, 40],
      [0.3, 90],
      [0.72, -60],
      [0.85, 20],
    ]) {
      const p = surface.point(f * Math.PI, z);
      const hit = surface.aim(eye, towards(p));
      expect(Math.hypot(...hit.map((v, i) => v - p[i])), `${f} ${z}`).toBeLessThan(0.5);
    }
    const beside = surface.locate(surface.aim(eye, towards([420, 0, 20])));
    expect(Math.abs(beside.phi)).toBeLessThan(0.35);
    expect(Math.abs(beside.z - 20)).toBeLessThan(40);
  });

  it('el hombro y el brazo no se exploran: la sonda se queda debajo y se sabe por qué', () => {
    // por delante y por detrás se llega arriba; en la axila, solo hasta el brazo levantado
    expect(surface.top(0.62 * Math.PI)).toBe(SCAN_LIMITS.zMax);
    expect(surface.top(1.45 * Math.PI)).toBeGreaterThan(200);
    const axilla = surface.top(Math.PI);
    expect(axilla).toBeGreaterThan(110);
    expect(axilla).toBeLessThan(170);
    const stopped = surface.reachable({ ...pose, phi: Math.PI, z: 200 }, 'supine');
    expect(stopped.refusal).toBe('brazo');
    expect(stopped.pose.z).toBeCloseTo(axilla, 6);
    expect(stopped.offMm).toBeCloseTo(200 - axilla, 6);
    // un toque en el propio brazo no manda la sonda a la pared que tiene detrás sin decirlo
    const arm = surface.land([-230, -20, 190], pose, 'supine');
    expect(arm.refusal).not.toBeNull();
    expect(arm.offMm).toBeGreaterThan(14);
    // el límite es un borde que se sigue con el dedo, no una sierra: ningún diente de menos de 6° pasa de 5 mm
    const top = (deg: number) => surface.top((deg * Math.PI) / 180);
    for (let i = 0; i < 360; i++) {
      const [before, here, after] = [top(i - 3), top(i), top(i + 3)];
      expect(Math.max(Math.min(before, after) - here, here - Math.max(before, after)), `${i}°`).toBeLessThan(5);
    }
  });

  it('el brazo limita diez centros intercostales, pero deja una ventana en el segundo espacio axilar medio de cada lado', () => {
    // Mismo centro que usa el motor. Se comprueba la geometría del cuerpo publicado, sin simular el gesto en pantalla.
    const cells = explorationCoverage(scene).cells.filter((c) => c.kind === 'ics');
    expect(cells).toHaveLength(128);
    const blocked: string[] = [];
    const partial: string[] = [];
    for (const c of cells) {
      const target = { ...pose, phi: c.phi, z: c.z };
      const landings = (['supine', 'sitting'] as const).map((p) => surface.reachable(target, p));
      if (landings.some((p) => !p.refusal)) continue;
      expect(
        landings.every((p) => p.refusal === 'brazo'),
        c.id,
      ).toBe(true);
      blocked.push(c.id);

      // Si el tope supera el borde superior de la costilla caudal, comprobar el apoyo y lo que hay bajo él.
      const lower = ribZ(scene, c.ics + 1, c.phi) + ribOf(scene, c.ics + 1, c.side).halfWidth;
      const z = surface.top(c.phi);
      if (z <= lower) continue;
      partial.push(c.id);
      for (const position of ['supine', 'sitting'] as const) {
        const edge = surface.land(surface.point(c.phi, z), target, position);
        expect(edge.refusal, c.id).toBeNull();
        expect(edge.pose.z, c.id).toBeCloseTo(z, 6);
        expect(edge.pose.phi, c.id).toBeCloseTo(c.phi, 6);
        expect(locateProbe(scene, edge.pose), c.id).toMatchObject({ line: c.line, ics: c.ics, rib: null });
        expect(probeCenterContent(scene, edge.pose).content, c.id).toBe('lung');
      }
    }
    const both = (suffixes: string[]) => ['D', 'I'].flatMap((side) => suffixes.map((s) => `${side} ${s}`)).sort();
    expect(blocked.sort()).toEqual(both(['LAM EIC1', 'LAM EIC2', 'LAP EIC1', 'LAP EIC2', 'LAP EIC3']));
    expect(partial.sort()).toEqual(both(['LAM EIC2']));
  });

  it('al arrastrar por el hombro, la sonda se queda en su borde, cerca del dedo, sin saltar a la axila ni a la espalda', () => {
    const eye: Vec3 = [0, 1700, 212];
    const drag = (from: ProbePose, to: Vec3, position: PatientPosition, origin = eye) => {
      const d = to.map((v, i) => v - origin[i]);
      const l = Math.hypot(...d);
      return surface.follow(origin, [d[0] / l, d[1] / l, d[2] / l], from, position);
    };
    const chest = { ...pose, phi: 0.7 * Math.PI, z: 170 };
    for (const position of ['supine', 'sitting'] as const)
      for (const [x, z] of [
        [-125, 200],
        [-110, 235],
        [-85, 245],
        [-70, 230],
      ]) {
        const landing = drag(chest, [x, 60, z], position);
        const what = `${position} ${x} ${z}: ${JSON.stringify(landing)}`;
        // por delante de la axila
        expect(landing.pose.phi, what).toBeLessThan(thoraxLinePhi('anteriorAxillary', surface.torso, -1));
        expect(surface.point(landing.pose.phi, landing.pose.z)[1], what).toBeGreaterThan(20);
        // debajo del dedo, no a un lado
        expect(Math.abs(surface.point(landing.pose.phi, landing.pose.z)[0] - x), what).toBeLessThan(18);
        expect(landing.pose.z).toBeGreaterThan(180);
      }
    // la fosa supraclavicular, a 7 cm de la línea media, bajo el dedo
    const fossa = drag(chest, surface.point(0.66 * Math.PI, 221), 'supine');
    expect(fossa.refusal).toBeNull();
    expect(fossa.pose.z).toBeCloseTo(221, 0);
    expect(fossa.pose.phi).toBeCloseTo(0.66 * Math.PI, 2);
    // subiendo por la axilar media, de lado, se queda en ella
    const up = drag({ ...pose, phi: Math.PI, z: 125 }, [-160, 0, 215], 'supine', [-1700, 0, 212]);
    expect(Math.abs(up.pose.phi - Math.PI), JSON.stringify(up)).toBeLessThan(0.15);
    expect(up.refusal).toBe('brazo');
    const over = drag(up.pose, [-160, 0, 330], 'sitting', [-1700, 0, 212]);
    expect(Math.abs(over.pose.phi - Math.PI), JSON.stringify(over)).toBeLessThan(0.2);
    // en la piel que se alcanza, exactamente bajo el dedo
    const free = surface.point(0.6 * Math.PI, 60);
    expect(Math.hypot(...surface.point(drag(chest, free, 'supine').pose.phi, 60).map((v, i) => v - free[i]))).toBeLessThan(0.5);
  });

  it('acostado no se llega al dorso; sentado, sí, cruzando la línea media', () => {
    const back = { ...defaultPose(), phi: 1.4 * Math.PI, z: 0 };
    const lying = surface.reachable(back, 'supine');
    expect(lying.refusal).toBe('dorso');
    expect(lying.pose.phi).toBeCloseTo(SCAN_LIMITS.phiMax, 9);
    expect(surface.reachable(back, 'sitting')).toMatchObject({ refusal: null, offMm: 0 });
    // el ángulo que devuelve un punto (−π, π] entra en el arco de la postura
    const plaps = surface.locate(surface.point(1.15 * Math.PI, -40));
    expect(plaps.phi).toBeLessThan(0);
    expect(surface.reachable({ ...back, ...plaps }, 'supine').pose.phi).toBeCloseTo(1.15 * Math.PI, 4);
    expect(surface.reachable({ ...back, z: -400 }, 'sitting').refusal).toBe('fuera');
  });
});

describe('El cuerpo de reserva', () => {
  it('es la elipse del modelo: la sonda, las zonas y los gestos no necesitan el detallado', () => {
    const simple = simpleBody(torso);
    expect(simple.surface).toBeNull();
    const plain = new BodySurface(torso, null);
    expect(plain.top(Math.PI)).toBe(SCAN_LIMITS.zMax);
    const p = torsoSkinPoint(0.8 * Math.PI, 30, torso);
    expect(plain.point(0.8 * Math.PI, 30)).toEqual(p);
    const position = simple.meshes.get('skin')!.getAttribute('position');
    const near = patientToView(p);
    let gap = Infinity;
    for (let i = 0; i < position.count; i++)
      gap = Math.min(gap, Math.hypot(position.getX(i) - near[0], position.getY(i) - near[1], position.getZ(i) - near[2]));
    expect(gap).toBeLessThan(0.012);
  });
});
