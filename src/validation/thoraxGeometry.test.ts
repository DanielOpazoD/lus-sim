import { ShaderChunk, ShaderLib, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { torsoNormal, torsoSkinPoint } from '../anatomy/primitives';
import { AnatomyScene } from '../anatomy/scene';
import { cross, dist, dot, type Vec3 } from '../core/vec3';
import { PhysiologyEngine } from '../physiology/engine';
import { defaultPatient } from '../physiology/patientState';
import { probeContact } from '../probe/contact';
import { translateContact } from '../probe/operator';
import { CONVEX_C35, defaultPose, pointOnLine, probeFrame } from '../probe/probe';
import { cablePoints, ConvexProbe, housingMesh, housingSections, lensMesh, sectorPlane } from '../ui/thorax/convexProbe';
import { shownFrame } from '../ui/thorax/frame';
import { nudgePose, patientToView, probeViewAxes, SCAN_LIMITS, scanArc, viewToPatient, type MeshData } from '../ui/thorax/geometry';
import { bodyMaterial, createUniforms, SMOOTH_SHADOW } from '../ui/thorax/materials';
import { isSoftware } from '../ui/thorax/stage';

const scene = new AnatomyScene(defaultPatient());
const { torso } = scene;
const tr = CONVEX_C35;
const sample = new PhysiologyEngine(defaultPatient()).sample;
function acquisition(changes = {}) {
  const pose = { ...defaultPose(), ...changes };
  return { pose, frame: probeContact(pose, tr, torso).frame, sample, respiratoryPattern: 'quiet' as const, position: 'supine' as const };
}
/** Área mínima de los triángulos (m²) y límites de los índices: malla válida, no objetivo de fidelidad. */
function checkMesh({ positions, indices }: MeshData): void {
  expect(positions.every(Number.isFinite)).toBe(true);
  expect(Math.min(...indices)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...indices)).toBeLessThan(positions.length / 3);
  const at = (i: number): Vec3 => [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [at(indices[i]), at(indices[i + 1]), at(indices[i + 2])];
    const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    expect(Math.hypot(...cross(u, v))).toBeGreaterThan(1e-12);
  }
}

describe('Tórax 3D: coordenadas y alcance', () => {
  it('conserva lateralidad, orientación craneal y mm↔m sin modificar distancias', () => {
    const [a, b]: Vec3[] = [
      [-30, 80, 120],
      [12, -40, -60],
    ];
    expect(patientToView(a)).toEqual([-0.03, 0.12, 0.08]);
    expect(viewToPatient(patientToView(a)).map((v) => Math.round(v * 1e6) / 1e6)).toEqual(a);
    expect(dist(patientToView(a), patientToView(b)) * 1000).toBeCloseTo(dist(a, b), 9);
  });
  it('las flechas y el ajuste fino avanzan en mm de piel, no en grados, y respetan los límites', () => {
    for (const phi of [0.5 * Math.PI, Math.PI]) {
      const pose = { ...defaultPose(), phi, z: 0 };
      const moved = nudgePose(pose, torso, 5, 0);
      expect(dist(torsoSkinPoint(moved.phi, 0, torso), torsoSkinPoint(phi, 0, torso))).toBeCloseTo(5, 1);
    }
    expect(nudgePose({ ...defaultPose(), z: SCAN_LIMITS.zMax - 2 }, torso, 0, 5).z).toBe(SCAN_LIMITS.zMax);
    expect(nudgePose({ ...defaultPose(), phi: SCAN_LIMITS.phiMax - 0.01 }, torso, 5, 0).phi).toBe(SCAN_LIMITS.phiMax);
    expect(scanArc('sitting').phiMax - scanArc('sitting').phiMin).toBeCloseTo(2 * Math.PI, 12);
  });
});

describe('Tórax 3D: la sonda es la del cuadro que se muestra', () => {
  it('ejes visuales ortonormales, dextrógiros y con x hacia el marcador en los dos hemitórax', () => {
    for (const phi of [0.1, 0.7, 0.95, 1.18])
      for (const angles of [{}, { yaw: 1.2, rock: 0.3, tilt: -0.4 }]) {
        const frame = probeFrame({ ...defaultPose(), phi: phi * Math.PI, ...angles }, torso, tr);
        const { x, y, z } = probeViewAxes(frame);
        for (const v of [x, y, z]) expect(Math.hypot(...v)).toBeCloseTo(1, 9);
        expect(dot(cross(x, y), z)).toBeCloseTo(1, 9);
        expect(dot(x, patientToView(frame.lateral)) * 1000).toBeCloseTo(1, 9);
      }
  });
  it('la lente y el plano dibujados son los acústicos: pointOnLine, también al comprimir e inclinar', () => {
    const pose = { ...defaultPose(), phi: 0.9 * Math.PI, lift: -8, yaw: 0.6, rock: 0.25, tilt: -0.3 };
    const { frame } = probeContact(pose, tr, torso);
    const { x, y, z } = probeViewAxes(frame);
    const face = patientToView(frame.face);
    const world = (p: Vec3): Vec3 => viewToPatient([0, 1, 2].map((k) => face[k] + x[k] * p[0] + y[k] * p[1] + z[k] * p[2]) as Vec3);
    const [depth, segments, rings] = [130, 20, 4];
    const position = sectorPlane(tr, depth, segments, rings).getAttribute('position');
    for (let i = 0; i <= segments; i++)
      for (let k = 0; k <= rings; k++) {
        const v = i * (rings + 1) + k;
        const theta = -tr.halfSector + (2 * tr.halfSector * i) / segments;
        const at = world([position.getX(v), position.getY(v), position.getZ(v)]);
        expect(dist(at, pointOnLine(frame, tr, theta, (depth * k) / rings))).toBeLessThan(1e-4);
      }
    // la línea media de la lente, a la misma superficie
    const lens = lensMesh(tr, 48);
    const half = (tr.curvatureRadius * Math.sin(tr.halfSector)) / 1000;
    let touching = 0;
    let lip = 0;
    for (let i = 0; i < lens.positions.length; i += 3) {
      const p = lens.positions.slice(i, i + 3) as Vec3;
      // fuera de la cara acústica, el canto se aparta de la piel, nunca la pasa
      if (Math.abs(p[2]) > tr.elevationMm / 2000 + 1e-9 || Math.abs(p[0]) > half + 1e-9) {
        expect(Math.hypot(p[0], p[1] - tr.curvatureRadius / 1000) * 1000).toBeLessThan(tr.curvatureRadius + 1e-6);
        lip++;
        continue;
      }
      expect(Math.hypot(p[0], p[1] - tr.curvatureRadius / 1000) * 1000).toBeCloseTo(tr.curvatureRadius, 6);
      touching++;
    }
    expect(touching).toBeGreaterThan(150);
    expect(lip).toBeGreaterThan(48);
    // cerrada: cada arista, salvo las del borde que se mete en la carcasa, es de dos triángulos
    const edges = new Map<string, number>();
    for (let t = 0; t < lens.indices.length; t += 3)
      for (let e = 0; e < 3; e++) {
        const pair = [lens.indices[t + e], lens.indices[t + ((e + 1) % 3)]].sort((a, b) => a - b).join();
        edges.set(pair, (edges.get(pair) ?? 0) + 1);
      }
    expect([...edges.values()].filter((n) => n === 1)).toHaveLength(48);
    expect(Math.max(...edges.values())).toBe(2);
  });
  it('carcasa, lente y cable: mallas válidas; el marcador queda en el lado +x y el cable cae hacia los pies', () => {
    checkMesh(housingMesh(tr));
    checkMesh(lensMesh(tr));
    // la carcasa abraza la lente y se estrecha hasta el mango
    const widths = housingSections(tr).map((s) => s[1]);
    expect(widths[0]).toBeGreaterThan(tr.curvatureRadius * Math.sin(tr.halfSector));
    expect(widths[6]).toBeLessThan(20);
    const probe = new ConvexProbe(tr);
    expect(probe.body.getObjectByName('marcador')!.position.x).toBeGreaterThan(0.02);
    const path = cablePoints([-0.2, 0.1, 0.1], [-1, 0, 0]);
    expect(path[1][0]).toBeLessThan(path[0][0]);
    expect(path[path.length - 1][1]).toBeLessThan(path[0][1] - 0.2);
    probe.setDepth(120);
    const [front] = probe.plane.children as { geometry?: unknown }[];
    const before = front.geometry;
    probe.setDepth(120);
    expect(front.geometry).toBe(before);
    probe.setDepth(160);
    expect(front.geometry).not.toBe(before);
    probe.dispose();
  });
  it('no acepta la pose de un cuadro con el marco de otro', () => {
    const mixed = { ...acquisition(), frame: acquisition({ phi: 0 }).frame };
    expect(() => shownFrame(mixed, tr, torso)).toThrow('no está donde dice el cuadro');
    const valid = acquisition();
    for (const axis of ['face', 'axial', 'lateral', 'elevation', 'curvatureCenter', 'skinPoint', 'skinNormal'] as const)
      for (const x of [valid.frame[axis][0] + 0.001, NaN, Infinity]) {
        const value: Vec3 = [x, valid.frame[axis][1], valid.frame[axis][2]];
        expect(() => shownFrame({ ...valid, frame: { ...valid.frame, [axis]: value } }, tr, torso), axis).toThrow();
      }
  });
  it('la mano del operador no mueve la sonda dibujada, aunque restar su movimiento pierda un ulp', () => {
    const source = acquisition();
    const contact = probeContact(source.pose, tr, torso);
    let roundoff = 0;
    for (let i = 0; i < 512; i++) {
      const d = (i - 256) / 256 + 2 ** -47;
      const operatorMm: Vec3 = [d, d, d];
      const { frame } = translateContact(contact, operatorMm);
      if (frame.face.some((x, k) => x - operatorMm[k] !== contact.frame.face[k])) roundoff++;
      expect(shownFrame({ ...source, frame, operatorMm }, tr, torso)).toEqual(contact.frame);
    }
    expect(roundoff).toBeGreaterThan(0);
  });
  it('la normal de la piel que se ve es la del modelo', () => {
    for (const phi of [0.2, 0.9, 1.4]) {
      const p = torsoSkinPoint(phi * Math.PI, 10, torso);
      const n = torsoNormal(p, torso);
      const x = [torso.b * Math.cos(phi * Math.PI), torso.a * Math.sin(phi * Math.PI)];
      expect(n[0] / n[1]).toBeCloseTo(x[0] / x[1], 9);
    }
  });
  it('sin GPU se dibuja lo mismo con menos sombreado; con GPU, no', () => {
    expect(isSoftware('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))')).toBe(true);
    expect(isSoftware('Mesa llvmpipe (LLVM 15)')).toBe(true);
    expect(isSoftware('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)')).toBe(false);
  });
});

describe('Tórax 3D: el sombreado se engancha al de Three', () => {
  it('cada trozo que se cambia existe en esta versión: un cambio de nombre en Three no puede dejarlo sin efecto en silencio', () => {
    const missing: string[] = [];
    let seen = 0;
    const real = Object.getOwnPropertyDescriptor(String.prototype, 'replace')!.value as (this: string, from: string, to: string) => string;
    const spy = vi.spyOn(String.prototype, 'replace').mockImplementation(function (this: string, from: unknown, to: unknown) {
      if (typeof from === 'string') {
        seen++;
        if (!this.includes(from)) missing.push(from);
      }
      return real.call(this, from as string, to as string);
    });
    try {
      for (const kind of ['bone', 'lung', 'viscera', 'diaphragm', 'skin'] as const) {
        const { vertexShader, fragmentShader } = ShaderLib.physical;
        const shader = { uniforms: {}, vertexShader, fragmentShader } as unknown as WebGLProgramParametersWithUniforms;
        const material = bodyMaterial(kind, createUniforms(), true);
        material.onBeforeCompile(shader, null as unknown as WebGLRenderer);
        material.dispose();
      }
    } finally {
      spy.mockRestore();
    }
    expect(missing).toEqual([]);
    expect(seen).toBeGreaterThan(50);
  });
  it('la sombra suave sustituye a las muestras con ruido de Three', () => {
    // la de las luces direccionales, la primera función del trozo; las de los focos puntuales, que aquí no hay, siguen igual
    const noisy = (source: string) => source.split('float phi = interleavedGradientNoise').length - 1;
    expect(SMOOTH_SHADOW).toContain('shadow/=81.;');
    expect(noisy(SMOOTH_SHADOW)).toBe(noisy(ShaderChunk.shadowmap_pars_fragment) - 1);
    const pcf = SMOOTH_SHADOW.slice(
      SMOOTH_SHADOW.indexOf('float getShadow('),
      SMOOTH_SHADOW.indexOf('SHADOWMAP_TYPE_VSM', SMOOTH_SHADOW.indexOf('float getShadow(')),
    );
    expect(pcf).toContain('shadow/=81.;');
  });
});
