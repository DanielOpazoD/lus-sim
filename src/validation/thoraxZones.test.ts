import { describe, expect, it } from 'vitest';
import { torsoDepth } from '../anatomy/primitives';
import { AnatomyScene } from '../anatomy/scene';
import { zoneAt, zoneSpan } from '../app/probeLocation';
import { PROTOCOLS } from '../lus/protocols';
import { defaultPatient } from '../physiology/patientState';
import { defaultPose } from '../probe/probe';
import { SCAN_LIMITS, VIEW_TARGET_Y, viewHalfHeight, viewToPatient } from '../ui/thorax/geometry';
import { windowLabel } from '../ui/thorax/windowLabel';
import { zoneMesh } from '../ui/thorax/zones';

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
