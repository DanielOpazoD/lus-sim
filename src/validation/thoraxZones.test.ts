import { describe, expect, it } from 'vitest';
import { torsoDepth } from '../anatomy/primitives';
import { AnatomyScene } from '../anatomy/scene';
import { zoneAt, zoneSpan } from '../app/probeLocation';
import { PROTOCOLS } from '../lus/protocols';
import { defaultPatient } from '../physiology/patientState';
import { CONVEX_C35, defaultPose } from '../probe/probe';
import { SCAN_LIMITS, VIEW_TARGET_Y, viewHalfHeight, viewToPatient } from '../ui/thorax/geometry';
import { windowCenter, windowLabel } from '../ui/thorax/windowLabel';
import { RespiratoryModel } from '../physiology/respiratory';
import type { Simulator } from '../app/simulator';
import { outlineMesh, zoneMesh } from '../ui/thorax/zones';

const scene = new AnatomyScene(defaultPatient());

describe('Las zonas del protocolo sobre la piel (decisión 57)', () => {
  it('cada banda va pegada a la piel, dentro de lo explorable, y lo que se ve es lo que «Medir aquí» acepta', () => {
    for (const protocol of PROTOCOLS)
      for (const zone of protocol.zones) {
        const mesh = zoneMesh(scene, zoneSpan(scene, zone));
        expect(Math.max(...mesh.indices)).toBeLessThan(mesh.positions.length / 3);
        let [x, y, z] = [0, 0, 0];
        const n = mesh.positions.length / 3;
        for (let i = 0; i < mesh.positions.length; i += 3) {
          const p = viewToPatient([mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]);
          // 1,5 mm por fuera: ni enterrada ni flotando
          expect(Math.abs(torsoDepth(p, scene.torso) - 1.5), `${protocol.id} ${zone.id}`).toBeLessThan(0.3);
          expect(p[2]).toBeGreaterThan(SCAN_LIMITS.zMin);
          expect(p[2]).toBeLessThan(SCAN_LIMITS.zMax);
          x += p[0] / n;
          y += p[1] / n;
          z += p[2] / n;
        }
        // el centro del dibujo pertenece a esa misma zona
        const phi = Math.atan2(y / scene.torso.b, x / scene.torso.a);
        expect(zoneAt(scene, protocol, { ...defaultPose(), phi, z })?.id, `${protocol.id} ${zone.id}`).toBe(zone.id);
      }
  });
  it('el encuadre abarca toda la piel explorable y el ancho del tronco, a cualquier proporción', () => {
    for (const aspect of [0.4, 0.86, 1, 1.8]) {
      const half = viewHalfHeight(aspect);
      expect(VIEW_TARGET_Y + half).toBeGreaterThan(SCAN_LIMITS.zMax / 1000 + 0.05);
      expect(VIEW_TARGET_Y - half).toBeLessThan(SCAN_LIMITS.zMin / 1000);
      expect(half * aspect).toBeGreaterThan(scene.torso.a / 1000 + 0.05);
    }
  });
  it('I2 se dibuja como se acepta: sin el 5.º espacio junto al esternón, donde está el corazón', () => {
    const zone = PROTOCOLS.find((p) => p.id === 'zones8count')!.zones.find((z) => z.id === 'left-ant-inf')!;
    const span = zoneSpan(scene, zone);
    const right = zoneSpan(
      scene,
      PROTOCOLS.find((p) => p.id === 'zones8count')!.zones.find((z) => z.id === 'right-ant-inf')!,
    );
    expect(zoneMesh(scene, span).positions).toHaveLength(zoneMesh(scene, right).positions.length);
    for (const mesh of [zoneMesh(scene, span), outlineMesh(scene, span)])
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const p = viewToPatient([mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]);
        const pose = { phi: Math.atan2(p[1] / scene.torso.b, p[0] / scene.torso.a), z: p[2] };
        expect(
          zoneAt(
            scene,
            PROTOCOLS.find((x) => x.id === 'zones8count')!,
            pose,
          )?.id,
          `${p.map((v) => v.toFixed(1)).join()}`,
        ).toBe(zone.id);
      }
  });
  it('el centro de la ventana es el de la imagen: en el borde del pulmón, la pleura solo llega al inspirar', () => {
    const patient = defaultPatient();
    const pose = { ...defaultPose(), phi: 0.9 * Math.PI, z: -40 };
    const at = (pattern: typeof patient.respiratoryPattern, frozen = false, t = 0) => {
      patient.respiratoryPattern = pattern;
      const sample = { t, resp: new RespiratoryModel(patient).sample(t) };
      const sim = { scene, transducer: CONVEX_C35, patient, frozen, displayedAcquisition: { pose, sample } };
      return windowCenter(sim as unknown as Simulator);
    };
    expect(at('apnea-expiratory').pleuraMm).toBeNull();
    const deep = at('apnea-inspiratory');
    expect(deep.pleuraMm).toBeGreaterThan(8);
    expect(deep.inspiration).toBeUndefined();
    const breathing = at('quiet');
    expect(breathing).toMatchObject({ content: 'lung', inspiration: true });
    expect(windowLabel([1], breathing, 0)).toMatch(/pleura a \d,\d cm al inspirar · /);
    // congelada, la del cuadro: al inicio del ciclo, espiración; al 40 %, inspiración
    expect(at('quiet', true, 0).pleuraMm).toBeNull();
    expect(at('quiet', true, 24 / patient.respiratoryRateMin).pleuraMm).toBeGreaterThan(8);
  });
  it('la ventana en palabras: contacto, centro y orientación, sin decir qué órgano se ve', () => {
    const full = new Array(10).fill(1);
    const lung = { content: 'lung', pleuraMm: 16.04 } as const;
    expect(windowLabel(full, lung, 0)).toBe('Contacto completo · pleura a 1,6 cm · longitudinal');
    expect(windowLabel(full, { content: 'bone', pleuraMm: null }, Math.PI)).toBe('Contacto completo · hueso en el centro · longitudinal');
    expect(windowLabel(full, { content: 'below', pleuraMm: null }, Math.PI / 2)).toBe(
      'Contacto completo · sin pleura en el centro · transversal',
    );
    expect(windowLabel([1, 1, 1, 0], lung, -Math.PI / 4)).toBe('Contacto parcial · pleura a 1,6 cm · oblicua');
    expect(windowLabel([0, 0, 0], lung, 0)).toBe('Sin contacto · longitudinal');
  });
});
