import { beforeAll, describe, expect, it } from 'vitest';
import { AnatomyScene } from '../anatomy/scene';
import { probeCenterContent } from '../app/coverage';
import { locateProbe, spanPhi, zoneAt, zoneCenter, zoneHeights, zoneSpan, type ZoneOffset } from '../app/probeLocation';
import type { Simulator } from '../app/simulator';
import { PROTOCOLS } from '../lus/protocols';
import { defaultPatient } from '../physiology/patientState';
import { RespiratoryModel } from '../physiology/respiratory';
import { CONVEX_C35, defaultPose } from '../probe/probe';
import { decodeBody } from '../ui/thorax/asset';
import { BodySurface } from '../ui/thorax/surface';
import { wayText, windowCenter, windowLabel } from '../ui/thorax/windowLabel';
import { bakeZone, reachableCenter, reachableHeights, squaredDistance, zoneCode, zonePaint } from '../ui/thorax/zones';
import { bodyBytes } from './support/thoraxBody';

const scene = new AnatomyScene(defaultPatient());
const range = { from: -200, to: 225 };
const [WIDTH, HEIGHT] = [1024, 512];
let surface: BodySurface;
beforeAll(async () => {
  surface = new BodySurface(scene.torso, decodeBody(await bodyBytes()).surface);
});

describe('Las zonas del protocolo sobre la piel (decisión 57)', () => {
  it('lo que se ve de cada zona es lo que «Medir» acepta, y es piel a la que se llega', () => {
    for (const protocol of PROTOCOLS) {
      const texels = new Uint8Array(WIDTH * HEIGHT * 2);
      protocol.zones.forEach((zone, i) => bakeZone(texels, i + 1, scene, surface, zoneSpan(scene, zone), range));
      const painted = new Array<number>(protocol.zones.length).fill(0);
      let wrong = 0;
      for (let row = 0; row < HEIGHT; row += 5)
        for (let column = 0; column < WIDTH; column += 5) {
          const o = 2 * (row * WIDTH + column);
          const deep = (texels[o] / 255) * 16 - 4;
          if (!texels[o + 1] || deep < 1) continue;
          const phi = ((column + 0.5) / WIDTH) * 2 * Math.PI;
          const z = range.from + ((row + 0.5) / HEIGHT) * (range.to - range.from);
          painted[texels[o + 1] - 1]++;
          if (zoneAt(scene, protocol, { ...defaultPose(), phi, z }) !== protocol.zones[texels[o + 1] - 1]) wrong++;
          expect(z, `${protocol.id}: bajo el brazo`).toBeLessThanOrEqual(surface.top(phi) + 1);
        }
      expect(wrong, protocol.id).toBe(0);
      protocol.zones.forEach((zone, i) => expect(painted[i], `${protocol.id} ${zone.id}`).toBeGreaterThan(20));
    }
  });
  it('ir a una zona deja la sonda dentro de ella, sobre piel accesible, también donde el brazo la recorta', () => {
    let clipped = 0;
    for (const protocol of PROTOCOLS)
      for (const zone of protocol.zones) {
        const span = zoneSpan(scene, zone);
        const center = reachableCenter(scene, surface, span);
        const pose = { ...defaultPose(), ...center };
        expect(zoneAt(scene, protocol, pose)?.id, `${protocol.id} ${zone.id}`).toBe(zone.id);
        // en un espacio, no sobre una costilla ni sobre la escápula: allí solo se vería hueso
        const name = `${protocol.id} ${zone.id}`;
        expect(locateProbe(scene, pose), name).toMatchObject({ rib: null });
        expect(probeCenterContent(scene, { ...pose, yaw: 0, rock: 0, tilt: 0, lift: 0 }, CONVEX_C35).content, name).not.toBe('bone');
        // es el centro de la aplicación, tal cual, si el brazo no lo tapa
        const ideal = zoneCenter(scene, span);
        if (ideal.z <= surface.top(ideal.phi)) expect(center, name).toEqual(ideal);
        const there = surface.reachable(pose, 'sitting');
        expect(there, `${protocol.id} ${zone.id}`).toMatchObject({ refusal: null, offMm: 0 });
        const middle = (span.thetaMin + span.thetaMax) / 2;
        if (
          reachableHeights(scene, surface, span, middle)[0] < reachableHeights(scene, new BodySurface(scene.torso, null), span, middle)[0]
        )
          clipped++;
      }
    expect(clipped).toBeGreaterThan(0);
  });
  it('I2 se dibuja como se acepta: sin el 5.º espacio junto al esternón, donde está el corazón', () => {
    const protocol = PROTOCOLS.find((p) => p.id === 'zones8count')!;
    const painted = (id: string, theta: number, z: number) => {
      const texels = new Uint8Array(WIDTH * HEIGHT * 2);
      const span = zoneSpan(
        scene,
        protocol.zones.find((zone) => zone.id === id)!,
      );
      bakeZone(texels, 1, scene, surface, span, range);
      const column = Math.floor((spanPhi(span, theta) / (2 * Math.PI)) * WIDTH + WIDTH) % WIDTH;
      const row = Math.floor(((z - range.from) / (range.to - range.from)) * HEIGHT);
      return (texels[2 * (row * WIDTH + column)] / 255) * 16 - 4 > 0;
    };
    const span = zoneSpan(
      scene,
      protocol.zones.find((z) => z.id === 'left-ant-inf')!,
    );
    const theta = (span.thetaMin + span.heartTheta!) / 2;
    const [top, bottom] = zoneHeights(scene, span, theta);
    // en el 4.º espacio, los dos lados; un espacio más abajo, solo el derecho
    expect(painted('left-ant-inf', theta, (top + bottom) / 2)).toBe(true);
    expect(painted('right-ant-inf', theta, (top + bottom) / 2)).toBe(true);
    expect(painted('left-ant-inf', theta, bottom - 12)).toBe(false);
    expect(painted('right-ant-inf', theta, bottom - 12)).toBe(true);
  });
  it('la distancia al borde es la euclídea', () => {
    const [w, h] = [17, 11];
    const empty = Uint8Array.from({ length: w * h }, (_, i) => ((i * 7919) % 23 === 0 ? 1 : 0));
    const fast = squaredDistance(empty, w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let slow = Infinity;
        empty.forEach((v, i) => v && (slow = Math.min(slow, (x - (i % w)) ** 2 + (y - Math.floor(i / w)) ** 2)));
        expect(fast[y * w + x]).toBe(slow);
      }
  });
  it('el grado se lee por color y por número; la activa y la propuesta se distinguen de las demás', () => {
    const values = new Map<string, number | 'NE'>([
      ['a', 0],
      ['b', 3],
      ['c', 'NE'],
    ]);
    const paint = (id: string, active: string | null = null, target: string | null = null) => zonePaint({ values, active, target }, id);
    expect(new Set(['a', 'b'].map((id) => paint(id).fill)).size).toBe(2);
    expect(paint('d').fillAlpha).toBeLessThan(0.05);
    expect(paint('a').fillAlpha).toBeGreaterThan(0.3);
    expect(paint('d', 'd').width).toBeGreaterThan(paint('d').width);
    expect(paint('d', null, 'd').lineAlpha).toBeGreaterThan(paint('d').lineAlpha);
    // medida y activa a la vez: conserva el color del grado
    expect(paint('b', 'b').fill).toBe(paint('b').fill);
    expect(zoneCode(PROTOCOLS.find((p) => p.id === 'lus12')!.zones[3])).toBe('D4');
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
    expect(windowLabel([1], breathing)).toMatch(/pleura a \d,\d cm en inspiración$/);
    // congelada, la del cuadro: al inicio del ciclo, espiración; al 40 %, inspiración
    expect(at('quiet', true, 0).pleuraMm).toBeNull();
    expect(at('quiet', true, 24 / patient.respiratoryRateMin).pleuraMm).toBeGreaterThan(8);
  });
  it('el camino a la zona propuesta cabe en el pie: el trecho mayor primero, en centímetros enteros', () => {
    const way = (dorsalMm: number, cranialMm: number) => wayText({ dorsalMm, cranialMm } as ZoneOffset);
    expect(way(52, -12)).toBe('5 cm dorsal y 1 cm caudal');
    expect(way(-8, 31)).toBe('3 cm craneal y 1 cm ventral');
    expect(way(-40, 1)).toBe('4 cm ventral');
    expect(way(1, 1)).toBe('en el borde');
    // con el rótulo «Hacia D3: », cabe en una línea del panel más estrecho
    expect(way(170, -160).length).toBeLessThanOrEqual(28);
  });
  it('la ventana en palabras: contacto y centro, sin decir qué órgano se ve', () => {
    const full = new Array(10).fill(1);
    const lung = { content: 'lung', pleuraMm: 16.04 } as const;
    expect(windowLabel(full, lung)).toBe('Contacto completo · pleura a 1,6 cm');
    expect(windowLabel(full, { content: 'bone', pleuraMm: null })).toBe('Contacto completo · hueso en el centro');
    expect(windowLabel(full, { content: 'below', pleuraMm: null })).toBe('Contacto completo · sin pleura en el centro');
    expect(windowLabel([1, 1, 1, 0], lung)).toBe('Contacto parcial · pleura a 1,6 cm');
    expect(windowLabel([0, 0, 0], lung)).toBe('Sin contacto');
  });
});
