import {
  Mesh,
  NeutralToneMapping,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
  type MeshPhysicalMaterial,
  type Object3D,
  type ShaderMaterial,
} from 'three';
import { clamp, type Vec3 } from '../../core/vec3';
import type { ProbeFrame, Transducer } from '../../probe/probe';
import type { BodyAsset, BodyMaterial } from './asset';
import { FOV_DEG, type CameraRig } from './camera';
import type { LayerMode } from './controls';
import { ConvexProbe, footprintOf } from './convexProbe';
import { patientToView, probeViewAxes, viewToPatient } from './geometry';
import { StudioLights } from './lights';
import { bodyMaterial, createUniforms, innerWallMaterial, type SharedUniforms } from './materials';
import type { BodySurface } from './surface';
import type { Box } from './zones';

/** Radio (mm) de la ventana que se abre en la piel bajo la sonda. */
const WINDOW_MM = 82;
const LAYER_MS = 260;
/** Hasta dónde llegan los huesos por arriba (mm): en la ventana acaban antes de que la piel se desvanezca, para que no asomen por el cuello. */
const BONES_TO: Record<LayerMode, [number, number]> = { piel: [196, 232], ventana: [196, 232], capas: [232, 290] };
/** Píxeles por punto: más no se distinguen y se pagan al cuadrado. */
const MAX_DPR = 1.5;

interface Look {
  window: number;
  skin: number;
}
const LOOKS: Record<LayerMode, Look> = {
  piel: { window: 0, skin: 1 },
  ventana: { window: WINDOW_MM, skin: 1 },
  capas: { window: 0, skin: 0 },
};

/** Sin GPU, el sombreado completo tarda segundos: se dibuja el mismo cuerpo sin sombras, sin grano y a un píxel por punto. */
export const isSoftware = (name: string): boolean => /swiftshader|llvmpipe|software|softpipe|basic render/i.test(name);

export interface Insets {
  top: number;
  bottom: number;
  right: number;
  /** Qué parte del hueco se compensa: 0,5 lo centra del todo en lo que queda libre. */
  pull: number;
}

/** La escena: cuerpo, sonda, luces y cámara. No sabe del simulador; le dicen qué mostrar y contesta qué hay bajo un punto. */
export class Stage {
  readonly camera = new PerspectiveCamera(FOV_DEG, 1, 0.1, 10);
  readonly uniforms: SharedUniforms = createUniforms();
  readonly renderer: WebGLRenderer;
  readonly software: boolean;
  probe: ConvexProbe | null = null;
  private readonly scene = new Scene();
  private lights: StudioLights;
  private readonly bodies: Mesh<BufferGeometry, MeshPhysicalMaterial>[] = [];
  private skin: Mesh<BufferGeometry, MeshPhysicalMaterial> | null = null;
  /** La piel, solo en profundidad: de una superficie translúcida se ve la cara de delante, no sus pliegues de detrás. */
  private skinDepth: Mesh<BufferGeometry, MeshPhysicalMaterial> | null = null;
  /** La cara de dentro de la piel: el fondo de la ventana. */
  private innerWall: Mesh<BufferGeometry, ShaderMaterial> | null = null;
  private readonly raycaster = new Raycaster();
  private layer: LayerMode = 'ventana';
  private look: Look = { ...LOOKS.ventana };
  private change: { from: Look; start: number } | null = null;
  private showPlane = true;
  private shadowAzimuth = NaN;
  private size = { width: 0, height: 0, dpr: 0 };

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    const gl = this.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    this.software = isSoftware(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
    this.renderer.toneMapping = NeutralToneMapping;
    this.lights = new StudioLights(this.renderer, this.scene, !this.software);
  }

  setBody(body: BodyAsset, surface: BodySurface): void {
    this.clearBody();
    const { torso } = surface;
    this.uniforms.torso.value.set(torso.a, torso.b, body.surface?.from ?? -200, body.surface?.to ?? 225);
    for (const [kind, geometry] of body.meshes) this.addBody(kind, geometry);
    this.shadowAzimuth = NaN;
    this.apply();
  }

  private addBody(kind: BodyMaterial, geometry: BufferGeometry): void {
    const mesh = new Mesh(geometry, bodyMaterial(kind, this.uniforms, !this.software));
    mesh.name = kind;
    this.bodies.push(mesh);
    this.scene.add(mesh);
    if (kind !== 'skin') {
      mesh.renderOrder = 1;
      mesh.castShadow = mesh.receiveShadow = !this.software;
      return;
    }
    mesh.renderOrder = 5;
    const depth = new Mesh(geometry, bodyMaterial('skin', this.uniforms, false));
    depth.name = 'skin-depth';
    depth.material.colorWrite = false;
    depth.material.alphaTest = 0.02;
    depth.renderOrder = 4;
    const wall = new Mesh(geometry, innerWallMaterial());
    wall.name = 'skin-inside';
    this.scene.add(depth, wall);
    this.innerWall = wall;
    this.skin = mesh;
    this.skinDepth = depth;
  }

  setProbe(transducer: Transducer): void {
    if (this.probe) {
      this.scene.remove(this.probe.root, this.probe.cable);
      this.probe.dispose();
    }
    this.probe = new ConvexProbe(transducer);
    this.scene.add(this.probe.root, this.probe.cable);
    this.uniforms.probeSize.value.set(transducer.curvatureRadius, ...footprintOf(transducer));
    this.apply();
  }

  /** Apoya la sonda del cuadro sobre la piel que se ve: el mismo marco, llevado por la normal lo que esa piel sobresale. */
  place(frame: ProbeFrame, pose: { phi: number; z: number }, surface: BodySurface, depthMm: number): void {
    const probe = this.probe!;
    const axes = probeViewAxes(frame);
    const n = surface.normal(pose.phi);
    const h = surface.height(pose.phi, pose.z);
    const face: Vec3 = [frame.face[0] + n[0] * h, frame.face[1] + n[1] * h, frame.face[2]];
    probe.root.matrix.makeBasis(new Vector3(...axes.x), new Vector3(...axes.y), new Vector3(...axes.z));
    probe.root.matrix.setPosition(new Vector3(...patientToView(face)));
    probe.root.matrixWorldNeedsUpdate = true;
    probe.setDepth(depthMm);
    probe.updateCable([n[0], n[2], n[1]]);
    this.uniforms.toProbe.value.makeScale(1000, 1000, 1000).multiply(probe.root.matrix.clone().invert());
    const contact = surface.point(pose.phi, pose.z);
    const { opening } = this.uniforms;
    opening.value.set(contact[0], contact[2], contact[1], opening.value.w);
  }

  setLayer(layer: LayerMode, now: number, still: boolean): void {
    if (layer === this.layer) return;
    this.layer = layer;
    if (still) this.look = { ...LOOKS[layer] };
    else this.change = { from: { ...this.look }, start: now };
    this.apply();
  }

  setPlane(visible: boolean): void {
    this.showPlane = visible;
    this.apply();
  }

  /** Avanza el cambio de capa; verdadero mientras dure. */
  tick(now: number): boolean {
    if (!this.change) return false;
    const t = clamp((now - this.change.start) / LAYER_MS, 0, 1);
    const k = t * t * (3 - 2 * t);
    const to = LOOKS[this.layer];
    this.look = {
      window: this.change.from.window + (to.window - this.change.from.window) * k,
      skin: this.change.from.skin + (to.skin - this.change.from.skin) * k,
    };
    if (t === 1) this.change = null;
    this.apply();
    return true;
  }

  get changing(): boolean {
    return this.change !== null;
  }

  private get inside(): boolean {
    return this.look.window > 1 || this.look.skin < 0.999;
  }

  private apply(): void {
    const { inside } = this;
    this.uniforms.opening.value.w = this.look.window;
    this.uniforms.skinOpacity.value = this.look.skin;
    this.uniforms.boneFade.value.set(...BONES_TO[this.look.skin < 0.999 ? 'capas' : 'ventana']);
    for (const mesh of this.bodies) mesh.visible = mesh === this.skin || inside;
    // también con la piel entera: donde el brazo se desvanece, sin ella se verían a la vez la cara de delante y la de detrás
    if (this.skinDepth) this.skinDepth.visible = inside || !this.software;
    if (this.innerWall) this.innerWall.visible = this.look.window > 1;
    if (!this.probe) return;
    this.probe.plane.visible = this.showPlane;
    this.probe.setPlaneStrength(0.85, inside ? 0.3 : 0.2);
  }

  /** Compila los programas sin parar la página. */
  async prepare(rig: CameraRig, width: number, height: number, insets: Insets): Promise<void> {
    this.frameCamera(rig, width, height, insets);
    await this.renderer.compileAsync(this.scene, this.camera);
  }

  /** Coloca la cámara; con la barra de arriba y el pie, el centro del cuerpo queda en el centro de lo que se ve. */
  frameCamera(rig: CameraRig, width: number, height: number, insets: Insets): void {
    const dpr = this.software ? 1 : Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const { size, camera } = this;
    if (dpr !== size.dpr) this.renderer.setPixelRatio(dpr);
    if (width !== size.width || height !== size.height || dpr !== size.dpr) this.renderer.setSize(width, height, false);
    this.size = { width, height, dpr };
    camera.aspect = width / height;
    camera.setViewOffset(width, height, insets.right * 0.22, (insets.bottom - insets.top) * insets.pull, width, height);
    const { eye, target } = rig.place(camera.aspect);
    camera.position.set(...eye);
    camera.lookAt(...target);
    camera.updateMatrixWorld();
  }

  render(rig: CameraRig, width: number, height: number, insets: Insets): void {
    this.frameCamera(rig, width, height, insets);
    const azimuth = Math.PI / 2 - rig.view.azimuth;
    // los huesos no se mueven: su sombra solo cambia al girar la luz, no al arrastrar la sonda
    const shadows = this.inside && azimuth !== this.shadowAzimuth;
    this.lights.follow(azimuth, shadows);
    if (shadows) this.shadowAzimuth = azimuth;
    this.renderer.render(this.scene, this.camera);
  }

  /** Tras recuperar el contexto, lo que vivía solo en la GPU hay que volver a hacerlo; lo del contexto perdido ya no existe y no se borra. */
  restore(): void {
    this.scene.remove(this.lights.root);
    this.lights = new StudioLights(this.renderer, this.scene, !this.software);
    this.shadowAzimuth = NaN;
    this.size.dpr = 0;
  }

  /** Punto de la pantalla (px del lienzo) de un punto del paciente (mm). */
  screen(point: Vec3): [number, number] {
    const p = new Vector3(...patientToView(point)).project(this.camera);
    return [((p.x + 1) / 2) * this.size.width, ((1 - p.y) / 2) * this.size.height];
  }

  /** Lo que ocupa la sonda en el lienzo, del contacto al final del mango. */
  probeBoxes(): Box[] {
    if (!this.probe) return [];
    const scale = this.size.height / (2 * Math.tan((FOV_DEG * Math.PI) / 360));
    return [0.012, 0.04, 0.075, 0.115].map((along, i) => {
      const p = new Vector3(0, along, 0).applyMatrix4(this.probe!.root.matrix);
      const half = (scale * [0.026, 0.024, 0.017, 0.016][i]) / p.distanceTo(this.camera.position);
      p.project(this.camera);
      const [x, y] = [((p.x + 1) / 2) * this.size.width, ((1 - p.y) / 2) * this.size.height];
      return { left: x - half, right: x + half, top: y - half, bottom: y + half };
    });
  }

  /** El rayo del paciente (mm) que sale de la cámara por un punto del lienzo. */
  ray(x: number, y: number): { origin: Vec3; dir: Vec3 } {
    const { origin, direction } = this.cast(x, y).ray;
    return { origin: viewToPatient([origin.x, origin.y, origin.z]), dir: [direction.x, direction.z, direction.y] };
  }

  /** Lo primero que hay bajo ese punto: la sonda, la piel (con su punto, mm) o nada. */
  pick(x: number, y: number): { on: 'probe' } | { on: 'skin'; point: Vec3 } | null {
    const caster = this.cast(x, y);
    const targets: Object3D[] = this.skin ? [this.skin] : [];
    if (this.probe) targets.push(...this.probe.body.children);
    const hit = caster.intersectObjects(targets, false)[0] as { object: Object3D; point: Vector3 } | undefined;
    if (!hit) return null;
    return hit.object === this.skin ? { on: 'skin', point: viewToPatient([hit.point.x, hit.point.y, hit.point.z]) } : { on: 'probe' };
  }

  hitsProbe(x: number, y: number): boolean {
    return this.probe !== null && this.cast(x, y).intersectObjects(this.probe.body.children, false).length > 0;
  }

  private cast(x: number, y: number): Raycaster {
    this.probe?.root.updateMatrixWorld(true);
    this.raycaster.setFromCamera(new Vector2((x / this.size.width) * 2 - 1, 1 - (y / this.size.height) * 2), this.camera);
    return this.raycaster;
  }

  private clearBody(): void {
    for (const mesh of [...this.bodies, this.skinDepth, this.innerWall]) {
      if (!mesh) continue;
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.bodies.length = 0;
    this.skin = this.skinDepth = null;
    this.innerWall = null;
  }

  dispose(): void {
    this.clearBody();
    this.probe?.dispose();
    this.lights.dispose();
    this.renderer.dispose();
  }
}
