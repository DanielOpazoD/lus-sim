import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../core/vec3';
import { AnatomyScene } from '../anatomy/scene';
import { zoneSpan } from '../app/probeLocation';
import { PROTOCOLS } from '../lus/protocols';
import { defaultPatient } from '../physiology/patientState';
import { probeContact } from '../probe/contact';
import { CONVEX_C35, defaultPose } from '../probe/probe';
import { decodeBody } from '../ui/thorax/asset';
import { CameraRig, CENTER, FOLLOW_LIMIT, FOV_DEG, halfHeight, viewOf, wrapAngle, ZOOM_RANGE } from '../ui/thorax/camera';
import { dialAngle, snapYaw, TRANSVERSE, yawText } from '../ui/thorax/dial';
import { patientToView, probeViewAxes, SCAN_LIMITS } from '../ui/thorax/geometry';
import { BodySurface } from '../ui/thorax/surface';
import { reachableCenter } from '../ui/thorax/zones';
import { bodyBytes } from './support/thoraxBody';

const moving = () => new CameraRig(() => false);

describe('La cámara del tórax 3D', () => {
  it('encuadra la piel explorable y el ancho del tronco en cualquier proporción, y mira al centro', () => {
    for (const aspect of [0.4, 0.71, 1, 1.45, 1.8]) {
      const half = halfHeight(aspect, moving().view.azimuth);
      expect(CENTER[1] + half).toBeGreaterThan(SCAN_LIMITS.zMax / 1000);
      expect(CENTER[1] - half).toBeLessThan(SCAN_LIMITS.zMin / 1000);
      expect(half * aspect).toBeGreaterThan(0.2);
      // de costado cabe con menos, y la sonda de perfil, de frente, con más
      expect(halfHeight(aspect, Math.PI) * aspect).toBeGreaterThanOrEqual(0.195 - 1e-9);
      expect(halfHeight(aspect, Math.PI / 2) * aspect).toBeGreaterThanOrEqual(0.23 - 1e-9);
      const { eye, target, distance } = moving().place(aspect);
      expect(Math.hypot(...eye.map((v, i) => v - target[i]))).toBeCloseTo(distance, 9);
      expect(distance * Math.tan((FOV_DEG * Math.PI) / 360)).toBeCloseTo(half, 9);
      expect(target).toEqual(CENTER);
    }
  });
  it('gira por el camino corto, llega exacta y se detiene; con movimiento reducido, de golpe', () => {
    const rig = moving();
    rig.view = { azimuth: 3, elevation: 0, zoom: 1 };
    rig.goTo({ azimuth: -3 }, 0);
    let farthest = 0;
    for (let t = 0; t <= 400; t += 16) {
      rig.tick(t);
      farthest = Math.max(farthest, Math.abs(wrapAngle(rig.view.azimuth - Math.PI)));
    }
    expect(farthest).toBeLessThan(0.2);
    rig.tick(500);
    expect(wrapAngle(rig.view.azimuth + 3)).toBeCloseTo(0, 9);
    expect(rig.moving).toBe(false);
    expect(rig.tick(600)).toBe(false);
    const still = new CameraRig(() => true);
    still.goTo({ azimuth: 0.4, zoom: 2 }, 0);
    expect(still.view).toMatchObject({ zoom: 2 });
    expect(wrapAngle(still.view.azimuth - 0.4)).toBeCloseTo(0, 9);
    expect(still.moving).toBe(false);
  });
  it('sigue a la sonda que se va al costado, a velocidad limitada, y la deja en paz mientras se ve', () => {
    const rig = moving();
    rig.view = { azimuth: Math.PI / 2, elevation: 0, zoom: 1 };
    expect(rig.behind(0.7 * Math.PI)).toBe(0);
    expect(rig.behind(0.5 * Math.PI + FOLLOW_LIMIT)).toBe(0);
    expect(rig.follow(0.7 * Math.PI, 16)).toBe(false);
    expect(rig.behind(1.1 * Math.PI)).toBeGreaterThan(0);
    let last = rig.view.azimuth;
    let frames = 0;
    while (rig.follow(1.1 * Math.PI, 16) && frames++ < 400) {
      expect(rig.view.azimuth - last).toBeLessThanOrEqual(1.7 * 0.016 + 1e-9);
      last = rig.view.azimuth;
    }
    // con la sonda quieta, la cámara acaba por pararse del todo: si no, el modelo no dejaría nunca de redibujarse
    expect(frames).toBeLessThan(120);
    expect(rig.behind(1.1 * Math.PI)).toBe(0);
    expect(rig.follow(1.1 * Math.PI, 16)).toBe(false);
    // la acompaña hasta verla, no se pone encima
    expect(Math.abs(wrapAngle(1.1 * Math.PI - rig.view.azimuth))).toBeCloseTo(FOLLOW_LIMIT, 6);
  });
  it('la inercia frena sola en menos de un segundo y un toque la corta', () => {
    const rig = moving();
    const from = rig.view.azimuth;
    rig.orbit(-40, 0, 400);
    expect(rig.view.azimuth).toBeGreaterThan(from);
    rig.fling(-0.8, 0, 400, 0);
    let t = 0;
    while (rig.tick((t += 16)));
    expect(t).toBeLessThan(1400);
    const rest = rig.view.azimuth;
    rig.fling(-0.8, 0, 400, t);
    rig.tick(t + 16);
    rig.halt();
    expect(rig.tick(t + 32)).toBe(false);
    expect(rig.view.azimuth - rest).toBeLessThan(0.2);
  });
  it('acerca dentro de sus límites hacia la sonda, y dice cuándo ya no puede', () => {
    const rig = moving();
    rig.focus = [-0.12, 0.15, 0.06];
    expect(rig.zoomBy(0.5)).toBe(false);
    expect(rig.zoomBy(100)).toBe(true);
    expect(rig.view.zoom).toBe(ZOOM_RANGE[1]);
    expect(rig.zoomBy(1.1)).toBe(false);
    const { target } = rig.place(1);
    const off = (p: Vec3) => Math.hypot(...p.map((v, i) => v - rig.focus[i]));
    expect(off(target)).toBeLessThan(1e-9);
  });
});

describe('Desde dónde se mira cada zona', () => {
  it('una zona anterior se ve de frente; una lateral, de su lado; una posterior, de espaldas', async () => {
    const scene = new AnatomyScene(defaultPatient());
    const surface = new BodySurface(scene.torso, decodeBody(await bodyBytes()).surface);
    const quarter = (azimuth: number) =>
      (
        [
          ['front', Math.PI / 2],
          ['right', Math.PI],
          ['left', 0],
          ['back', -Math.PI / 2],
        ] as const
      ).find(([, a]) => Math.abs(wrapAngle(azimuth - a)) < Math.PI / 4)?.[0];
    const seen = PROTOCOLS.find((p) => p.id === 'lus12')!.zones.map((zone) => {
      const { phi } = reachableCenter(scene, surface, zoneSpan(scene, zone));
      const azimuth = viewOf(phi);
      // y la sonda, a la vista, ladeada: el mango no tapa la piel
      expect(Math.abs(wrapAngle(azimuth - phi)), zone.id).toBeGreaterThan(0.3);
      expect(Math.abs(wrapAngle(azimuth - phi)), zone.id).toBeLessThan(FOLLOW_LIMIT);
      return [zone.id, quarter(azimuth)];
    });
    for (const [id, view] of seen)
      expect(view, id).toBe(id!.includes('-ant-') ? 'front' : id!.includes('-post-') ? 'back' : id!.startsWith('right') ? 'right' : 'left');
  });
});

describe('La esfera del giro', () => {
  it('la aguja apunta adonde el marcador de la sonda, vista desde fuera del cuerpo', () => {
    const { torso } = new AnatomyScene(defaultPatient());
    for (const phi of [0.5, 0.75, 1, 1.4, 0, -0.3].map((k) => k * Math.PI))
      for (const yaw of [0, 0.6, Math.PI / 2, -0.6, -Math.PI / 2]) {
        const { frame } = probeContact({ ...defaultPose(), phi, z: 20, yaw, rock: 0, tilt: 0 }, CONVEX_C35, torso);
        const { x: marker, y: out } = probeViewAxes(frame);
        // la derecha de quien mira de frente a la sonda, con la cabeza del paciente arriba
        const right = [out[2], 0, -out[0]];
        const clockwise = Math.atan2(marker[0] * right[0] + marker[2] * right[2], marker[1]);
        expect(wrapAngle(clockwise - (dialAngle(yaw) * Math.PI) / 180), `φ ${phi.toFixed(2)}, giro ${yaw.toFixed(2)}`).toBeCloseTo(0, 6);
      }
    // el transversal de un toque, por delante: el marcador al lado derecho del paciente, como en una TC
    const { frame } = probeContact({ ...defaultPose(), phi: Math.PI / 2, z: 20, yaw: TRANSVERSE, rock: 0, tilt: 0 }, CONVEX_C35, torso);
    expect(probeViewAxes(frame).x[0]).toBeCloseTo(patientToView([-1000, 0, 0])[0], 6);
    expect(yawText(TRANSVERSE)).toBe('Transversal');
  });
  it('para en longitudinal y transversal, y deja libres los demás ángulos', () => {
    const deg = Math.PI / 180;
    expect(snapYaw(4 * deg)).toBeCloseTo(0, 12);
    expect(snapYaw(-86 * deg)).toBeCloseTo(-90 * deg, 12);
    expect(snapYaw(93 * deg)).toBeCloseTo(90 * deg, 12);
    expect(Math.abs(snapYaw(176 * deg))).toBeCloseTo(Math.PI, 12);
    expect(snapYaw(40 * deg)).toBeCloseTo(40 * deg, 12);
    expect([0, 90, 45, 180, -90].map((d) => yawText(d * deg))).toEqual([
      'Longitudinal',
      'Transversal',
      'Oblicua',
      'Longitudinal',
      'Transversal',
    ]);
  });
});
