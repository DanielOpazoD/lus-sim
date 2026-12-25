import {
  BufferGeometry,
  CapsuleGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  GreaterDepth,
  Group,
  LessEqualDepth,
  Mesh,
  MeshPhysicalMaterial,
  ShaderMaterial,
  Vector3,
  type Material,
} from 'three';
import { clamp, cross, normalize, sub, type Vec3 } from '../../core/vec3';
import type { Transducer } from '../../probe/probe';
import type { MeshData } from './geometry';

/**
 * La sonda convexa y su plano, en los ejes de la sonda: +x lateral hacia el marcador (el borde que se ve a la izquierda del modo B), +y por el
 * mango hacia fuera del paciente, +z en elevación; origen en el centro de la lente; metros. La lente sale del perfil acústico; la carcasa, el
 * mango y el cable son de autoría (docs/APPROXIMATIONS.md) y no intervienen en nada.
 */
const ACCENT = 0x35c4d6;
const sagOf = (tr: Transducer): number => tr.curvatureRadius * (1 - Math.cos(tr.halfSector));
const halfWidthOf = (tr: Transducer): number => tr.curvatureRadius * Math.sin(tr.halfSector);

/** Sección de la carcasa: altura (mm), semiancho, semigrosor y exponente de la superelipse (2, óvalo; más, rectángulo redondeado). */
type Section = [number, number, number, number];
/** Canto de la lente que asoma bajo la carcasa (mm). */
const LIP = 2;
/** Semiancho y semigrosor (mm) de lo que se apoya en la piel: la carcasa entera, que así no la corta. */
export const footprintOf = (tr: Transducer): [number, number] => [halfWidthOf(tr) + 2.7, tr.elevationMm / 2 + 4.1];
export function housingSections(tr: Transducer): Section[] {
  const sag = sagOf(tr);
  const half = halfWidthOf(tr);
  const thick = tr.elevationMm / 2;
  return [
    [sag + LIP, half + 2.2, thick + 3.6, 3.4],
    [sag + 8, half + 3, thick + 5.6, 2.9],
    [sag + 18, half + 1, thick + 6.6, 2.6],
    [sag + 31, half - 7, thick + 6.4, 2.35],
    [sag + 45, half - 13.6, thick + 6.2, 2.2],
    [sag + 60, half - 16.4, thick + 6.4, 2.05],
    [sag + 82, half - 17.2, thick + 6.8, 2],
    [sag + 101, half - 18.4, thick + 6.2, 2],
    [sag + 109, half - 21, thick + 4.4, 2],
    [sag + 113, half - 25, thick + 1.6, 2],
  ];
}

/** Punto del contorno |x/w|^p + |z/e|^p = 1 en ese ángulo: puntos bien repartidos, también en los extremos planos. */
function superellipse(angle: number, w: number, e: number, power: number): [number, number] {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const r = (Math.abs(c) ** power + Math.abs(s) ** power) ** (-1 / power);
  return [w * r * c, e * r * s];
}

/** Superficie por secciones con Catmull-Rom entre ellas. La primera sigue el arco de la lente. */
export function housingMesh(tr: Transducer, around = 72, between = 4): MeshData {
  const S = housingSections(tr);
  const positions: number[] = [];
  const indices: number[] = [];
  const at = (k: number) => S[clamp(k, 0, S.length - 1)];
  const rows = (S.length - 1) * between;
  for (let r = 0; r <= rows; r++) {
    const i = Math.min(S.length - 2, Math.floor(r / between));
    const t = r / between - i;
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const [height, w, e, power] = b.map(
      (v, k) => v + 0.5 * t * (c[k] - a[k] + t * (2 * a[k] - 5 * v + 4 * c[k] - d[k] + t * (3 * (v - c[k]) + d[k] - a[k]))),
    );
    for (let j = 0; j < around; j++) {
      const [x, z] = superellipse((2 * Math.PI * j) / around, w, e, power);
      // el borde de abajo acompaña al arco de la lente; a los 14 mm la sección ya es recta
      const lens = tr.curvatureRadius - Math.sqrt(tr.curvatureRadius ** 2 - x ** 2);
      const follow = clamp(1 - (height - sagOf(tr) - LIP) / 14, 0, 1);
      positions.push(x / 1000, (height - (sagOf(tr) - lens) * follow) / 1000, z / 1000);
    }
  }
  for (let r = 0; r < rows; r++)
    for (let j = 0; j < around; j++) {
      const a = r * around + j;
      const b = r * around + ((j + 1) % around);
      indices.push(a, a + around, b, b, a + around, b + around);
    }
  const top = positions.length / 3;
  positions.push(0, (S[S.length - 1][0] + 1) / 1000, 0);
  for (let j = 0; j < around; j++) indices.push(rows * around + j, top, rows * around + ((j + 1) % around));
  return { positions, indices };
}

/**
 * Lente de goma: dentro de la cara acústica es exactamente su arco; fuera, el canto se redondea y sube a meterse en la carcasa, también por los
 * dos extremos.
 */
export function lensMesh(tr: Transducer, around = 72): MeshData {
  const [half, thick] = [halfWidthOf(tr), tr.elevationMm / 2];
  const [wide, deep, round] = [half + 1.5, thick + 2.9, 3];
  const rings = [0.25, 0.5, 0.72, 0.86, 0.94, 0.975, 1];
  const surface = (x: number, z: number): number => {
    const out = Math.min(Math.hypot(Math.max(Math.abs(x) - half, 0), Math.max(Math.abs(z) - thick, 0)), round);
    return tr.curvatureRadius - Math.sqrt(tr.curvatureRadius ** 2 - x * x) + round - Math.sqrt(round * round - out * out);
  };
  const positions: number[] = [0, 0, 0];
  const indices: number[] = [];
  [...rings, 1].forEach((k, ring) => {
    for (let j = 0; j < around; j++) {
      const [x, z] = superellipse((2 * Math.PI * j) / around, k * wide, k * deep, 3.4);
      positions.push(x / 1000, (surface(x, z) + (ring === rings.length ? 4 : 0)) / 1000, z / 1000);
      const [a, b] = [1 + ring * around + j, 1 + ring * around + ((j + 1) % around)];
      if (ring === 0) indices.push(0, a, b);
      else indices.push(a - around, a, b - around, b - around, a, b);
    }
  });
  return { positions, indices };
}

/** Recorrido del cable (m, ejes del visor): sale por el mango y cae hacia los pies del paciente. */
export function cablePoints(tip: Vec3, out: Vec3, samples = 40): Vec3[] {
  const [a, b, c, d]: Vec3[] = [
    tip,
    [tip[0] + out[0] * 0.05, tip[1] + out[1] * 0.05, tip[2] + out[2] * 0.05],
    [tip[0] + out[0] * 0.1, tip[1] + out[1] * 0.1 - 0.07, tip[2] + out[2] * 0.1],
    [tip[0] + out[0] * 0.07, tip[1] + out[1] * 0.1 - 0.34, tip[2] + out[2] * 0.07],
  ];
  const curve = Array.from({ length: samples + 1 }, (_, i) => {
    const t = i / samples;
    const u = 1 - t;
    return [0, 1, 2].map((k) => u ** 3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * d[k]) as Vec3;
  });
  // y sigue recto hasta salirse del cuadro: desde la espalda se vería colgar el cabo suelto
  return [...curve, ...[0.2, 0.45].map((drop): Vec3 => [d[0], d[1] - drop, d[2]])];
}

const SIDES = 14;
const CABLE_RADIUS = 0.0026;

function toGeometry(data: MeshData): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(data.positions, 3));
  g.setIndex(data.indices);
  g.computeVertexNormals();
  return g;
}

/** Sector del haz en los ejes de la sonda: del arco de la lente a la profundidad de la imagen. */
export function sectorPlane(tr: Transducer, depthMm: number, segments = 48, rings = 12): BufferGeometry {
  const positions: number[] = [];
  const beam: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const theta = -tr.halfSector + (2 * tr.halfSector * i) / segments;
    for (let k = 0; k <= rings; k++) {
      const r = tr.curvatureRadius + (depthMm * k) / rings;
      positions.push((r * Math.sin(theta)) / 1000, (tr.curvatureRadius - r * Math.cos(theta)) / 1000, 0);
      // distancia a cada borde lateral y profundidad, en mm: el trazo mide lo mismo a cualquier profundidad
      beam.push((tr.halfSector - Math.abs(theta)) * r, (depthMm * k) / rings);
    }
    if (i === segments) break;
    for (let k = 0; k < rings; k++) {
      const a = i * (rings + 1) + k;
      indices.push(a, a + 1, a + rings + 1, a + 1, a + rings + 2, a + rings + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('beam', new Float32BufferAttribute(beam, 2));
  g.setIndex(indices);
  return g;
}

const planeMaterial = (opacity: number, hidden: boolean): ShaderMaterial =>
  new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    // las dos pasadas se reparten el plano: lo que se ve de frente y lo que queda detrás de algo, más tenue (y no a través de la sonda)
    depthFunc: hidden ? GreaterDepth : LessEqualDepth,
    uniforms: { tint: { value: new Color(ACCENT) }, opacity: { value: opacity }, depth: { value: 120 } },
    vertexShader: `attribute vec2 beam;varying vec2 vBeam;
void main(){vBeam=beam;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform vec3 tint;uniform float opacity,depth;varying vec2 vBeam;
void main(){float px=max(fwidth(vBeam.x),.3),py=max(fwidth(vBeam.y),.3);
 float side=1.-smoothstep(1.,1.+px,vBeam.x),far=1.-smoothstep(1.,1.+py,depth-vBeam.y);
 float mark=(1.-smoothstep(.35,.35+py,abs(mod(vBeam.y+25.,50.)-25.)))*step(25.,vBeam.y)*step(vBeam.y,depth-6.);
 float a=mix(.46,.20,vBeam.y/depth)+.62*max(side,far*.8)+.22*mark;
 gl_FragColor=vec4(mix(tint,vec3(.86,1.,1.),.7*max(side,far)),clamp(a,0.,1.)*opacity${hidden ? '*smoothstep(8.,16.,vBeam.y)' : ''});
 #include <colorspace_fragment>
}`,
  });

export class ConvexProbe {
  /** Gira y se mueve con la sonda. */
  readonly root = new Group();
  readonly body = new Group();
  readonly cable: Mesh<BufferGeometry, MeshPhysicalMaterial>;
  readonly plane = new Group();
  private readonly passes: Mesh<BufferGeometry, ShaderMaterial>[];
  private readonly solids: Mesh[] = [];
  private readonly materials: Material[];
  private readonly tip: number;
  private readonly cord: Float32BufferAttribute;
  private depth = 0;
  updates = 0;

  constructor(readonly transducer: Transducer) {
    const tr = transducer;
    const shell = new MeshPhysicalMaterial({
      color: 0xe8ebec,
      roughness: 0.36,
      clearcoat: 0.35,
      clearcoatRoughness: 0.3,
      side: DoubleSide,
    });
    const rubber = new MeshPhysicalMaterial({ color: 0x343c44, roughness: 0.52, side: DoubleSide });
    const lens = new MeshPhysicalMaterial({ color: 0x7f8c95, roughness: 0.42, side: DoubleSide });
    const cord = new MeshPhysicalMaterial({ color: 0x59646d, roughness: 0.6 });
    const mark = new MeshPhysicalMaterial({ color: ACCENT, roughness: 0.4, emissive: ACCENT, emissiveIntensity: 0.55 });
    this.materials = [shell, rubber, lens, cord, mark];
    const add = (geometry: BufferGeometry, material: Material, name: string) => {
      const mesh = new Mesh(geometry, material);
      mesh.name = name;
      this.solids.push(mesh);
      this.body.add(mesh);
      return mesh;
    };
    add(toGeometry(housingMesh(tr)), shell, 'carcasa');
    add(toGeometry(lensMesh(tr)), lens, 'lente');
    const sections = housingSections(tr);
    const neck = sections[sections.length - 1][0];
    this.tip = (neck + 22) / 1000;
    const relief = add(
      toGeometry(
        tube(
          [
            [0, (neck - 2) / 1000, 0],
            [0, (neck + 3) / 1000, 0],
            [0, (neck + 9) / 1000, 0],
            [0, (neck + 16) / 1000, 0],
            [0, this.tip, 0],
            [0, this.tip + 0.0004, 0],
          ],
          [0.0067, 0.0063, 0.0048, 0.0036, 0.0031, 0.0002],
          28,
        ),
      ),
      rubber,
      'prensacables',
    );
    relief.castShadow = false;
    // marcador: una barra embutida en el canto +x, donde empieza el mango
    const [low, high] = [sagOf(tr) + 19, sagOf(tr) + 33];
    const bar = new CapsuleGeometry(0.0017, (high - low - 3.4) / 1000, 4, 12);
    const notch = add(bar, mark, 'marcador');
    const edge = (h: number) => widthAt(sections, h) / 1000;
    notch.position.set((edge(low) + edge(high)) / 2 + 0.0002, (low + high) / 2000, 0);
    notch.rotation.z = Math.atan2(edge(low) - edge(high), (high - low) / 1000);
    for (const m of this.solids) m.castShadow = false;
    this.passes = [planeMaterial(0.85, false), planeMaterial(0.3, true)].map((material) => {
      const mesh = new Mesh(new BufferGeometry(), material);
      mesh.renderOrder = 3;
      this.plane.add(mesh);
      return mesh;
    });
    this.root.matrixAutoUpdate = false;
    this.root.add(this.body, this.plane);
    const cable = new BufferGeometry();
    const path = cablePoints([0, 0, 0], [0, 0, 1]);
    const data = tube(
      path,
      path.map(() => CABLE_RADIUS),
      SIDES,
    );
    this.cord = new Float32BufferAttribute(data.positions, 3);
    this.cord.setUsage(DynamicDrawUsage);
    cable.setAttribute('position', this.cord);
    cable.setIndex(data.indices);
    this.cable = new Mesh(cable, cord);
    this.cable.name = 'cable';
    this.cable.frustumCulled = false;
  }

  /** Profundidad de la imagen (mm): la del plano. */
  setDepth(depthMm: number): void {
    if (depthMm === this.depth) return;
    this.depth = depthMm;
    const geometry = sectorPlane(this.transducer, depthMm);
    for (const pass of this.passes) {
      pass.geometry.dispose();
      pass.geometry = geometry;
      pass.material.uniforms.depth.value = depthMm;
    }
  }

  /** Con la piel cerrada el plano solo se insinúa: la carne lo tapa. */
  setPlaneStrength(front: number, hidden: number): void {
    this.passes[0].material.uniforms.opacity.value = front;
    this.passes[1].material.uniforms.opacity.value = hidden;
  }

  /** Rehace el cable tras mover `root`; `out` es la normal de la piel (ejes del visor). */
  updateCable(out: Vec3): void {
    const tip = new Vector3(0, this.tip - 0.006, 0).applyMatrix4(this.root.matrix);
    const axis = new Vector3(0, 1, 0).transformDirection(this.root.matrix);
    const lead: Vec3 = normalize([axis.x * 0.75 + out[0] * 0.25, axis.y * 0.75 + out[1] * 0.25, axis.z * 0.75 + out[2] * 0.25]);
    const path = cablePoints([tip.x, tip.y, tip.z], lead);
    const { positions } = tube(
      path,
      path.map(() => CABLE_RADIUS),
      SIDES,
    );
    this.cord.copyArray(positions);
    this.cord.needsUpdate = true;
    this.cable.geometry.computeVertexNormals();
    this.updates++;
  }

  dispose(): void {
    for (const m of [...this.solids, ...this.passes, this.cable]) m.geometry.dispose();
    for (const m of [...this.materials, ...this.passes.map((p) => p.material)]) m.dispose();
    this.root.clear();
  }
}

function widthAt(sections: readonly Section[], height: number): number {
  const i = clamp(
    sections.findIndex((s) => s[0] > height),
    1,
    sections.length - 1,
  );
  const [a, b] = [sections[i - 1], sections[i]];
  return a[1] + ((b[1] - a[1]) * (height - a[0])) / (b[0] - a[0]);
}

/** Tubo por puntos, con el marco transportado para que no se retuerza. */
function tube(path: readonly Vec3[], radii: readonly number[], sides: number): MeshData {
  const positions: number[] = [];
  const indices: number[] = [];
  let normal: Vec3 = [1, 0, 0];
  path.forEach((p, i) => {
    const tangent = normalize(sub(path[Math.min(i + 1, path.length - 1)], path[Math.max(0, i - 1)]));
    let side = cross(tangent, normal);
    if (Math.hypot(...side) < 1e-3) side = cross(tangent, [0, 0, 1]);
    side = normalize(side);
    normal = normalize(cross(side, tangent));
    for (let j = 0; j < sides; j++) {
      const a = (2 * Math.PI * j) / sides;
      const [c, s] = [Math.cos(a) * radii[i], Math.sin(a) * radii[i]];
      positions.push(p[0] + normal[0] * c + side[0] * s, p[1] + normal[1] * c + side[1] * s, p[2] + normal[2] * c + side[2] * s);
    }
    if (i === 0) return;
    for (let j = 0; j < sides; j++) {
      const [a, b] = [(i - 1) * sides + j, (i - 1) * sides + ((j + 1) % sides)];
      indices.push(a, a + sides, b, b, a + sides, b + sides);
    }
  });
  return { positions, indices };
}
