import { describe, expect, it } from 'vitest';
import { AnatomyScene } from '../anatomy/scene';
import { thoraxLinePhi } from '../anatomy/thoraxLines';
import { locateProbe, locationParts, nearestZone, offsetText, zoneAt, zoneCenter, zoneHeights, zoneSpan } from '../app/probeLocation';
import { START_POINTS } from '../app/startPoints';
import { PROTOCOLS, protocolById, siteKey } from '../lus/protocols';
import { defaultPatient } from '../physiology/patientState';

/** La ubicación de la sonda (decisión 56): lado, línea, espacio intercostal y zona, leídos de la parrilla del modelo. */
const scene = new AnatomyScene(defaultPatient());
const eight = protocolById('zones8count');
const locationLabel = (l: Parameters<typeof locationParts>[0]) => Object.values(locationParts(l)).join(' · ');
const at = (id: string) => START_POINTS.find((p) => p.id === id)!;

describe('Ubicación de la sonda', () => {
  it('las zonas de cada protocolo tienen rótulos distintos y su centro se reconoce', () => {
    for (const p of PROTOCOLS) {
      const labels = p.zones.map((z) => {
        const c = zoneCenter(scene, zoneSpan(scene, z));
        expect(zoneAt(scene, p, c)?.id, `${p.id} ${z.label}`).toBe(z.id);
        return `${z.label} · ${locationLabel(locateProbe(scene, c))}`;
      });
      expect(new Set(labels).size, p.id).toBe(p.zones.length);
    }
  });

  it('el espacio y la línea son los de la parrilla en cada sitio de los protocolos', () => {
    for (const p of PROTOCOLS)
      for (const z of p.zones)
        for (const s of z.sites) {
          const side = s.side === 'right' ? -1 : 1;
          const phi = thoraxLinePhi(s.line, scene.torso, side);
          const theta = Math.acos(Math.sin(phi));
          const [top, bottom] = zoneHeights(scene, { side: s.side, thetaMin: 0, thetaMax: 1, icsMin: s.ics, icsMax: s.ics }, theta);
          const pose = { phi, z: (top + bottom) / 2 };
          expect(locateProbe(scene, pose), siteKey(s)).toMatchObject({ side: s.side, line: s.line, ics: s.ics, rib: null, area: 'thorax' });
          expect(zoneAt(scene, p, pose)?.id, `${p.id} ${siteKey(s)}`).toBe(z.id);
          // sobre la costilla de arriba, lo dice
          expect(locateProbe(scene, { phi, z: top }).rib).toBe(s.ics);
        }
  });

  it('la axilar anterior es de la zona lateral; la división entre superior e inferior sigue la costilla', () => {
    const phi = thoraxLinePhi('anteriorAxillary', scene.torso, -1);
    expect(zoneAt(scene, eight, { phi, z: 60 })?.id).toBe('right-lat-sup');
    expect(zoneAt(scene, eight, { phi: phi - 0.02, z: 90 })?.id).toBe('right-ant-sup');
    const mcl = thoraxLinePhi('midclavicular', scene.torso, 1);
    const [, edge] = zoneHeights(
      scene,
      zoneSpan(
        scene,
        eight.zones.find((z) => z.id === 'left-ant-sup')!,
      ),
      Math.acos(Math.sin(mcl)),
    );
    expect(zoneAt(scene, eight, { phi: mcl, z: edge + 0.5 })?.id).toBe('left-ant-sup');
    expect(zoneAt(scene, eight, { phi: mcl, z: edge - 0.5 })?.id).toBe('left-ant-inf');
  });

  it('los puntos BLUE anteriores y el frénico caen en su zona; la espalda, el esternón y el abdomen, en ninguna', () => {
    expect(zoneAt(scene, eight, at('blueUpper'))?.label).toBe('D1 anterior superior');
    expect(zoneAt(scene, eight, at('blueLowerLeft'))?.label).toBe('I2 anterior inferior');
    expect(zoneAt(scene, eight, at('phrenic'))?.label).toBe('D4 lateral basal');
    for (const p of [at('plaps'), at('posteriorMiddle'), { phi: Math.PI / 2, z: 60 }, { phi: 0.6 * Math.PI, z: -80 }])
      expect(zoneAt(scene, eight, p)).toBeNull();
    expect(locationLabel(locateProbe(scene, at('posteriorMiddle')))).toBe('Derecho posterior · 8.º espacio · paravertebral');
    expect(locationLabel(locateProbe(scene, { phi: Math.PI / 2, z: 60 }))).toBe('Línea media anterior · esternón');
    expect(locationLabel(locateProbe(scene, { phi: 1.5 * Math.PI, z: 40 }))).toBe('Línea media posterior · columna');
    expect(locationLabel(locateProbe(scene, { phi: 0.6 * Math.PI, z: -80 }))).toContain('bajo las costillas');
    expect(locationLabel(locateProbe(scene, { phi: 0.6 * Math.PI, z: 200 }))).toContain('fosa supraclavicular');
  });

  it('fuera de las zonas dice cuál es la más próxima del mismo lado y hacia dónde queda', () => {
    const abdomen = nearestZone(scene, eight, { phi: thoraxLinePhi('midclavicular', scene.torso, 1), z: -60 })!;
    expect(abdomen.zone.id).toBe('left-ant-inf');
    expect(offsetText(abdomen)).toMatch(/^\d+,\d cm hacia la cabeza$/);
    const back = nearestZone(scene, eight, at('plapsLeft'))!;
    expect(back.zone.id).toBe('left-lat-bas');
    expect(offsetText(back)).toMatch(/^\d,\d cm hacia delante$/);
  });
});
