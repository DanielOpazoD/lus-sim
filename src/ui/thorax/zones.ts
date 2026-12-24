import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Vector3,
  type Camera,
} from 'three';
import { torsoNormal, torsoSkinPoint } from '../../anatomy/primitives';
import type { AnatomyScene } from '../../anatomy/scene';
import { spanPhi, zoneCenter, zoneHeights, zoneSpan, type ZoneSpan } from '../../app/probeLocation';
import type { Vec3 } from '../../core/vec3';
import type { Protocol } from '../../lus/protocols';
import { patientToView, type MeshData } from './geometry';

/** Medidas de dibujo, no de anatomía: separación de la piel, hueco entre zonas vecinas (mm) y divisiones de la vuelta. */
const LIFT_MM = 1.5;
const GAP_MM = 1.5;
/** El rótulo va al pie de la zona: en el centro taparía la sonda apoyada en ella. */
const TAG_RISE_MM = 9;
const SEGMENTS = 12;
/** Ancho y alto de un rótulo, con su margen (px). */
const TAG_PX = [30, 20] as const;

const onSkin = (scene: AnatomyScene, phi: number, z: number, lift = LIFT_MM): Vec3 => {
  const p = torsoSkinPoint(phi, z, scene.torso);
  const n = torsoNormal(p, scene.torso);
  return [p[0] + n[0] * lift, p[1] + n[1] * lift, p[2] + n[2] * lift];
};

/** La zona sobre la piel: una banda entre sus dos costillas. En altura la piel es recta, así que basta una fila. */
export function zoneMesh(scene: AnatomyScene, span: ZoneSpan, segments = SEGMENTS): MeshData {
  const positions: number[] = [];
  const indices: number[] = [];
  const inset = GAP_MM / Math.min(scene.torso.a, scene.torso.b);
  const [from, to] = [span.thetaMin + inset, span.thetaMax - inset];
  for (let i = 0; i <= segments; i++) {
    const theta = from + ((to - from) * i) / segments;
    const phi = spanPhi(span, theta);
    const [top, bottom] = zoneHeights(scene, span, theta);
    for (const z of [top - GAP_MM, bottom + GAP_MM]) positions.push(...patientToView(onSkin(scene, phi, z)));
    if (i < segments) indices.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  }
  return { positions, indices };
}

/** El contorno de esa banda, en pares de vértices de la misma lista. */
function outline(offset: number, segments: number): number[] {
  const out: number[] = [offset, offset + 1, offset + 2 * segments, offset + 2 * segments + 1];
  for (let i = 0; i < segments; i++) out.push(offset + 2 * i, offset + 2 * i + 2, offset + 2 * i + 1, offset + 2 * i + 3);
  return out;
}

type State = 'pending' | 'done' | 'target' | 'active';
/** Color lineal y opacidad del relleno y del borde. El estado también va escrito (✓ en el rótulo): no depende solo del color. */
const STYLE: Record<State, { rgb: [number, number, number]; fill: number; edge: number }> = {
  pending: { rgb: [0.02, 0.09, 0.14], fill: 0.16, edge: 0.55 },
  done: { rgb: [0.04, 0.42, 0.16], fill: 0.38, edge: 0.9 },
  target: { rgb: [1, 0.5, 0.05], fill: 0.45, edge: 1 },
  active: { rgb: [0.05, 0.45, 0.95], fill: 0.45, edge: 1 },
};

export interface ZoneOverlayState {
  active: string | null;
  target: string | null;
  done: ReadonlySet<string>;
}

/**
 * Las zonas del protocolo dibujadas sobre la piel (decisión 56): una sola malla y un solo contorno para todas, con el color por
 * vértice; los rótulos, en HTML, para que se lean a cualquier tamaño. No participan en la selección de la piel.
 */
export class ZoneOverlay {
  readonly root = new Group();
  private readonly fill = new Mesh(
    new BufferGeometry(),
    new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide }),
  );
  private readonly edge = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ vertexColors: true, transparent: true }));
  private zones: Array<{ id: string; phi: number; code: string; tag: HTMLElement; center: Vector3; normal: Vector3 }> = [];

  constructor(private readonly labels: HTMLElement) {
    this.fill.renderOrder = 1;
    this.edge.renderOrder = 2;
    this.root.add(this.fill, this.edge);
  }

  build(scene: AnatomyScene, protocol: Protocol): void {
    const positions: number[] = [];
    const indices: number[] = [];
    const edges: number[] = [];
    this.labels.replaceChildren();
    this.zones = protocol.zones.map((zone) => {
      const span = zoneSpan(scene, zone);
      const data = zoneMesh(scene, span);
      const offset = positions.length / 3;
      positions.push(...data.positions);
      indices.push(...data.indices.map((i) => i + offset));
      edges.push(...outline(offset, SEGMENTS));
      const c = zoneCenter(scene, span);
      const foot = zoneHeights(scene, span, (span.thetaMin + span.thetaMax) / 2)[1];
      const tag = document.createElement('span');
      this.labels.append(tag);
      // con las 8 zonas basta el código; los protocolos por sitios no tienen uno más corto
      const code = zone.extent ? zone.label.split(' ')[0] : zone.label;
      const skin = torsoSkinPoint(c.phi, c.z, scene.torso);
      return {
        id: zone.id,
        phi: c.phi,
        code,
        tag,
        center: new Vector3(...patientToView(onSkin(scene, c.phi, foot + TAG_RISE_MM))),
        normal: new Vector3(...patientToView(torsoNormal(skin, scene.torso))).normalize(),
      };
    });
    for (const [object, index] of [
      [this.fill, indices],
      [this.edge, edges],
    ] as const) {
      object.geometry.dispose();
      object.geometry = new BufferGeometry();
      object.geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
      object.geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array((positions.length / 3) * 4), 4));
      object.geometry.setIndex([...index]);
    }
  }

  paint(state: ZoneOverlayState): void {
    const per = 2 * (SEGMENTS + 1);
    this.zones.forEach((zone, k) => {
      const s: State =
        zone.id === state.active ? 'active' : zone.id === state.target ? 'target' : state.done.has(zone.id) ? 'done' : 'pending';
      const { rgb, fill, edge } = STYLE[s];
      for (const [object, alpha] of [
        [this.fill, fill],
        [this.edge, edge],
      ] as const) {
        const color = object.geometry.getAttribute('color');
        for (let i = 0; i < per; i++) color.setXYZW(k * per + i, ...rgb, alpha);
        color.needsUpdate = true;
      }
      zone.tag.dataset.state = s;
      zone.tag.textContent = zone.code + (state.done.has(zone.id) ? ' ✓' : '');
    });
  }

  /** Azimut de la zona, para mirarla de frente. */
  phiOf(id: string | null): number | null {
    return this.zones.find((zone) => zone.id === id)?.phi ?? null;
  }

  /** Coloca los rótulos de las zonas que miran a la cámara; los demás, y muchos a la vez, se ocultan. */
  place(camera: Camera, width: number, height: number): void {
    const crowded = this.zones.length > 8;
    const forward = camera.getWorldDirection(new Vector3());
    const placed: Array<[number, number]> = [];
    for (const zone of this.zones) {
      const facing = forward.dot(zone.normal) < -0.3;
      const shown = this.root.visible && facing && (!crowded || zone.tag.dataset.state !== 'pending');
      zone.tag.hidden = !shown;
      if (!shown) continue;
      const p = zone.center.clone().project(camera);
      const x = ((p.x + 1) / 2) * width;
      let y = ((1 - p.y) / 2) * height;
      // con el tórax pequeño, dos zonas bajas seguidas (I1 e I2) quedan a menos de un rótulo: el de abajo se corre
      for (const [px, py] of placed) if (Math.abs(px - x) < TAG_PX[0] && Math.abs(py - y) < TAG_PX[1]) y = py + TAG_PX[1];
      placed.push([x, y]);
      zone.tag.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
  }

  dispose(): void {
    this.fill.geometry.dispose();
    this.edge.geometry.dispose();
    this.fill.material.dispose();
    this.edge.material.dispose();
    this.labels.replaceChildren();
  }
}
