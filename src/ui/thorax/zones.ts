import { BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, Vector3, type Camera } from 'three';
import { torsoNormal, torsoSkinPoint } from '../../anatomy/primitives';
import type { AnatomyScene } from '../../anatomy/scene';
import { spanPhi, zoneCenter, zoneHeights, zoneSpan, type ZoneSpan } from '../../app/probeLocation';
import type { Vec3 } from '../../core/vec3';
import type { Protocol } from '../../lus/protocols';
import { patientToView, type MeshData } from './geometry';

/** Medidas de dibujo, no de anatomía: separación de la piel, hueco entre zonas vecinas (mm) y divisiones de la vuelta. */
const LIFT_MM = 1.5;
const GAP_MM = 1.5;
const EDGE_MM = 2.2;
/** El rótulo va al pie de la zona: en el centro taparía la sonda apoyada en ella. */
const TAG_RISE_MM = 9;
const SEGMENTS = 10;
/** Alto de un rótulo, con su margen, y ancho: sus bordes y el de cada letra (px). */
const TAG_HEIGHT_PX = 20;
const tagWidthPx = (text: string): number => 15 + 7 * text.length;

const onSkin = (scene: AnatomyScene, phi: number, z: number, lift = LIFT_MM): Vec3 => {
  const p = torsoSkinPoint(phi, z, scene.torso);
  const n = torsoNormal(p, scene.torso);
  return [p[0] + n[0] * lift, p[1] + n[1] * lift, p[2] + n[2] * lift];
};

/**
 * El borde de arriba y el de abajo de la zona, metidos `inset` mm, en `segments` + 1 ángulos. Donde la zona tiene un escalón (I2, junto
 * al corazón) dos muestras comparten ángulo: así lo que se ve es lo que se acepta.
 */
function borders(
  scene: AnatomyScene,
  span: ZoneSpan,
  segments: number,
  inset: number,
): Array<{ phi: number; top: number; bottom: number }> {
  const shift = inset / Math.min(scene.torso.a, scene.torso.b);
  const [from, to] = [span.thetaMin + shift, span.thetaMax - shift];
  const { heartTheta: heart } = span;
  const at = (theta: number, reference = theta) => {
    const [top, bottom] = zoneHeights(scene, span, reference);
    return { phi: spanPhi(span, theta), top: top - inset, bottom: bottom + inset };
  };
  const even = (n: number, a: number, b: number) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
  if (heart === undefined) return even(segments, from, to).map((t) => at(t));
  const inner = Math.max(1, Math.round(((heart - span.thetaMin) / (span.thetaMax - span.thetaMin)) * (segments - 1)));
  return [
    ...even(inner, from, heart + shift).map((t) => at(t, Math.min(t, heart - 1e-9))),
    ...even(segments - 1 - inner, heart + shift, to).map((t) => at(t)),
  ];
}

/** La zona sobre la piel: una banda entre sus dos costillas. En altura la piel es recta, así que basta una fila. */
export function zoneMesh(scene: AnatomyScene, span: ZoneSpan, segments = SEGMENTS): MeshData {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const { phi, top, bottom } of borders(scene, span, segments, GAP_MM))
    for (const z of [top, bottom]) positions.push(...patientToView(onSkin(scene, phi, z)));
  for (let i = 0; i < segments; i++) indices.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  return { positions, indices };
}

/** El contorno, por dentro de la zona: una banda y no una línea, que WebGL deja en 1 px a cualquier tamaño. */
export function outlineMesh(scene: AnatomyScene, span: ZoneSpan, segments = SEGMENTS): MeshData {
  const positions: number[] = [];
  const indices: number[] = [];
  const rings = [GAP_MM, GAP_MM + EDGE_MM].map((inset) => borders(scene, span, segments, inset));
  // la vuelta: el borde de arriba hacia la espalda y el de abajo de regreso
  for (let k = 0; k < 2 * (segments + 1); k++)
    for (const ring of rings) {
      const { phi, top, bottom } = ring[k <= segments ? k : 2 * segments + 1 - k];
      positions.push(...patientToView(onSkin(scene, phi, k <= segments ? top : bottom, LIFT_MM + 0.3)));
    }
  const n = positions.length / 3;
  for (let i = 0; i < n; i += 2) indices.push(i, i + 1, (i + 2) % n, i + 1, (i + 3) % n, (i + 2) % n);
  return { positions, indices };
}

type State = 'pending' | 'done' | 'target' | 'active';
/** Color lineal y opacidad del relleno. El estado también va escrito (✓ en el rótulo): no depende solo del color. */
const FILL: Record<State, [number, number, number, number]> = {
  pending: [0.02, 0.09, 0.14, 0.16],
  done: [0.04, 0.42, 0.16, 0.38],
  target: [1, 0.5, 0.05, 0.45],
  active: [0.05, 0.45, 0.95, 0.45],
};
/** El borde, casi negro: el único que contrasta con la piel iluminada (≈ 6:1) y con la del costado en sombra (≈ 3:1). */
const EDGE = 0x0c151e;

/** En una pasada: Three.js dibuja dos veces lo transparente de dos caras, y aquí la de atrás la tapa el cuerpo. */
const FLAT = { transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true } as const;

export interface ZoneOverlayState {
  active: string | null;
  target: string | null;
  done: ReadonlySet<string>;
}

/**
 * Las zonas del protocolo dibujadas sobre la piel (decisión 57): una sola malla y un solo contorno para todas, el relleno con el color
 * por vértice; los rótulos, en HTML, para que se lean a cualquier tamaño. No participan en la selección de la piel.
 */
export class ZoneOverlay {
  readonly root = new Group();
  private readonly fill = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ ...FLAT, vertexColors: true }));
  private readonly edge = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ ...FLAT, color: EDGE }));
  private zones: Array<{ id: string; phi: number; code: string; tag: HTMLElement; center: Vector3; normal: Vector3 }> = [];

  constructor(private readonly labels: HTMLElement) {
    this.fill.renderOrder = 1;
    this.edge.renderOrder = 2;
    this.root.add(this.fill, this.edge);
  }

  build(scene: AnatomyScene, protocol: Protocol): void {
    const [fill, edge] = [0, 1].map((): MeshData => ({ positions: [], indices: [] }));
    const append = (to: MeshData, data: MeshData) => {
      const offset = to.positions.length / 3;
      to.positions.push(...data.positions);
      to.indices.push(...data.indices.map((i) => i + offset));
    };
    this.labels.replaceChildren();
    this.zones = protocol.zones.map((zone) => {
      const span = zoneSpan(scene, zone);
      append(fill, zoneMesh(scene, span));
      append(edge, outlineMesh(scene, span));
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
    for (const [object, data] of [
      [this.fill, fill],
      [this.edge, edge],
    ] as const) {
      object.geometry.dispose();
      object.geometry = new BufferGeometry();
      object.geometry.setAttribute('position', new Float32BufferAttribute(data.positions, 3));
      object.geometry.setIndex(data.indices);
    }
    this.fill.geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array((fill.positions.length / 3) * 4), 4));
  }

  paint(state: ZoneOverlayState): void {
    const per = 2 * (SEGMENTS + 1);
    const color = this.fill.geometry.getAttribute('color');
    color.needsUpdate = true;
    this.zones.forEach((zone, k) => {
      const s: State =
        zone.id === state.active ? 'active' : zone.id === state.target ? 'target' : state.done.has(zone.id) ? 'done' : 'pending';
      for (let i = 0; i < per; i++) color.setXYZW(k * per + i, ...FILL[s]);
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
    const placed: Array<{ x: number; y: number; w: number }> = [];
    for (const zone of this.zones) {
      const facing = forward.dot(zone.normal) < -0.3;
      const shown = this.root.visible && facing && (!crowded || zone.tag.dataset.state !== 'pending');
      zone.tag.hidden = !shown;
      if (!shown) continue;
      const p = zone.center.clone().project(camera);
      let x = ((p.x + 1) / 2) * width;
      let y = ((1 - p.y) / 2) * height;
      // con el tórax pequeño, dos rótulos vecinos no caben: el segundo se corre lo justo, por el lado más corto, sin salir de su zona
      const w = tagWidthPx(zone.tag.textContent);
      for (const p of placed) {
        const [dx, dy] = [(p.w + w) / 2 - Math.abs(p.x - x), TAG_HEIGHT_PX - Math.abs(p.y - y)];
        if (dx <= 0 || dy <= 0) continue;
        if (dx < dy) x += x < p.x ? -dx : dx;
        else y = p.y + TAG_HEIGHT_PX;
      }
      placed.push({ x, y, w });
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
