import { describe, expect, it } from 'vitest';
import { scapulaSd } from '../anatomy/organs/ribcage';
import { AnatomyScene } from '../anatomy/scene';
import { MAX_RIBS } from '../anatomy/organs/ribcage';
import { THORAX_LINE_NAMES, thoraxLinePhi } from '../anatomy/thoraxLines';
import { locateProbe, locationParts, nearestZone, offsetText, zoneAt, zoneCenter, zoneHeights, zoneSpan } from '../app/probeLocation';
import { START_POINTS } from '../app/startPoints';
import { PROTOCOLS, protocolById, siteKey } from '../lus/protocols';
import { SCAN_LIMITS } from '../ui/thorax/geometry';
import { defaultPatient } from '../physiology/patientState';
import { ribsAlongLine } from './support/chestView';

/** La ubicación de la sonda (decisión 56): lado, línea, espacio intercostal y zona, leídos de la parrilla del modelo. */
const scene = new AnatomyScene(defaultPatient());
const obeseWoman = () => {
  const p = defaultPatient();
  p.habitus = { ...p.habitus, chest: { build: 'obese', sex: 'female' } };
  return p;
};
const eight = protocolById('zones8count');
const locationLabel = (l: Parameters<typeof locationParts>[0]) => Object.values(locationParts(l)).join(' · ');
const at = (id: string) => START_POINTS.find((p) => p.id === id)!;

describe('Ubicación de la sonda', () => {
  it('las zonas de cada protocolo tienen rótulos distintos y su centro se reconoce', () => {
    for (const p of PROTOCOLS) {
      const labels = p.zones.map((z) => {
        const c = zoneCenter(scene, zoneSpan(scene, z));
        expect(zoneAt(scene, p, c)?.id, `${p.id} ${z.label}`).toBe(z.id);
        // al ir a una zona se ve pulmón, no hueso
        expect(locateProbe(scene, c), `${p.id} ${z.label}`).toMatchObject({ area: 'thorax', rib: null });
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

  it('sobre la 1.ª costilla, por delante: bajo la clavícula (aún D1), la clavícula y la fosa supraclavicular', () => {
    for (const patient of [defaultPatient(), obeseWoman()]) {
      const s = new AnatomyScene(patient);
      const phi = thoraxLinePhi('midclavicular', s.torso, -1);
      const { z0, rise, radius } = s.ribCage.clavicle;
      const d1 = eight.zones[0];
      const [edge] = zoneHeights(s, zoneSpan(s, d1), Math.acos(Math.sin(phi)));
      expect(edge).toBeGreaterThan(z0 - radius);
      expect(edge).toBeLessThan(z0 + rise - radius);
      expect(locationParts(locateProbe(s, { phi, z: edge - 2 })).place).toBe('bajo la clavícula · medioclavicular');
      expect(zoneAt(s, eight, { phi, z: edge - 2 })?.id).toBe('right-ant-sup');
      expect(locationParts(locateProbe(s, { phi, z: edge + radius })).place).toBe('clavícula · medioclavicular');
      expect(zoneAt(s, eight, { phi, z: edge + radius })).toBeNull();
      expect(locationParts(locateProbe(s, { phi, z: edge + 2 * radius + 2 })).place).toBe('fosa supraclavicular · medioclavicular');
    }
  });

  it('donde alguna costilla no llega, el rótulo sigue siendo el de su altura', () => {
    expect(locationLabel(locateProbe(scene, { phi: Math.PI / 2, z: 190 }))).toBe('Línea media anterior · escotadura yugular');
    expect(locationLabel(locateProbe(scene, { phi: Math.PI / 2, z: -80 }))).toBe('Línea media anterior · epigastrio');
    // junto al manubrio, la 1.ª costilla acaba antes; junto a la columna, varias
    expect(locateProbe(scene, { phi: 0.544 * Math.PI, z: 130 })).toMatchObject({ area: 'thorax', ics: 1 });
    expect(locateProbe(scene, { phi: -0.417 * Math.PI, z: 70 }).area).toBe('thorax');
    for (let z = SCAN_LIMITS.zMin; z <= SCAN_LIMITS.zMax; z += 15)
      for (let phi = -0.5 * Math.PI; phi < 1.5 * Math.PI; phi += 0.04) {
        const l = locateProbe(scene, { phi, z });
        if (z < 0) expect(['above', 'notch', 'infraclavicular', 'clavicle', 'supraclavicular']).not.toContain(l.area);
        if (z > 185 && l.region === 'anterior') expect(['notch', 'clavicle', 'supraclavicular']).toContain(l.area);
        // el esternón no es de ninguna zona, tampoco donde se ensancha el manubrio
        if (l.area === 'sternum') expect(zoneAt(scene, eight, { phi, z })).toBeNull();
      }
  });

  it('bajando por las siete líneas, los dos lados: cada costilla y cada espacio, por su nombre y en orden, y ningún espacio que no exista', () => {
    const ordinal = (n: number, kind: string) => `${n}.${n === 1 || n === 3 ? 'er' : 'º'} ${kind}`;
    for (const side of [-1, 1] as const)
      for (const l of THORAX_LINE_NAMES) {
        const phi = thoraxLinePhi(l, scene.torso, side);
        // lo que hay bajo la línea, en la parrilla de la imagen (de arriba abajo), con sus centros
        const under = ribsAlongLine(scene, phi).filter((c) => c.index < MAX_RIBS);
        expect(under.length, `${side} ${l}`).toBeGreaterThanOrEqual(6);
        const label = (z: number) => locationParts(locateProbe(scene, { phi, z })).place;
        under.forEach((r, i) => {
          const tag = `${side} ${l}, ${r.number}.ª`;
          // sobre la costilla, en toda su altura salvo el milímetro de cada borde: «sobre la 5.ª costilla»
          for (const z of [r.zTop - 1, 0.5 * (r.zTop + r.zBottom), r.zBottom + 1])
            expect(label(z), `${tag} z ${z.toFixed(1)}`).toMatch(
              r.cartilage
                ? new RegExp(`^sobre el ${ordinal(r.number, 'cartílago').replace('.', '\\.')} · `)
                : new RegExp(`^sobre la ${r.number}\\.ª costilla · `),
            );
          const next = under[i + 1];
          if (next) {
            expect(next.number, tag).toBe(r.number + 1);
            expect(label(0.5 * (r.zBottom + next.zTop)), `${tag}, debajo`).toMatch(
              new RegExp(`^${ordinal(r.number, 'espacio').replace('.', '\\.')} · `),
            );
          } else {
            // bajo la última, ningún espacio: ni el rótulo ni el número
            expect(locateProbe(scene, { phi, z: r.zBottom + 1 }).ics, tag).toBeNull();
            expect(label(r.zBottom - 2), `${tag}, debajo`).toMatch(/^bajo las costillas · /);
          }
        });
        // y en el barrido fino, once espacios como mucho
        for (let z = SCAN_LIMITS.zMax; z >= SCAN_LIMITS.zMin; z -= 1) {
          const at = locateProbe(scene, { phi, z });
          expect(at.ics ?? 1, `${side} ${l} z ${z}`).toBeLessThanOrEqual(11);
          if (at.area === 'thorax') expect(at.rib !== null || at.ics !== null, `${side} ${l} z ${z}`).toBe(true);
        }
      }
  });

  it('fuera de las zonas dice cuál es la más próxima del mismo lado y hacia dónde queda', () => {
    const abdomen = nearestZone(scene, eight, { phi: thoraxLinePhi('midclavicular', scene.torso, 1), z: -60 })!;
    expect(abdomen.zone.id).toBe('left-ant-inf');
    expect(offsetText(abdomen)).toMatch(/^\d+,\d cm en sentido craneal$/);
    const back = nearestZone(scene, eight, at('plapsLeft'))!;
    expect(back.zone.id).toBe('left-lat-bas');
    expect(offsetText(back)).toMatch(/^\d,\d cm en sentido anterior$/);
  });
  it('junto al cuerpo del esternón, donde no llega ninguna costilla, dice «esternón» y no «epigastrio»', () => {
    for (const side of [-1, 1])
      for (const z of [5, 60, 100])
        expect(locateProbe(scene, { phi: Math.acos((side * 14.6) / scene.torso.a), z }).area, `${side} ${z}`).toBe('sternum');
  });
  it('el 5.º espacio izquierdo junto al esternón, sobre el corazón, no es de I2: el aviso manda hacia fuera', () => {
    const at = (x: number, z: number) => ({ phi: Math.acos(x / scene.torso.a), z });
    for (const [x, z] of [
      [28, 20],
      [43, 16],
      [54.5, 13.9],
      [65, 11],
    ]) {
      expect(zoneAt(scene, eight, at(x, z)), `${x} mm`).toBeNull();
      const near = nearestZone(scene, eight, at(x, z))!;
      expect(near.zone.id, `${x} mm`).toBe('left-ant-inf');
      expect(near.dorsalMm).toBeGreaterThan(75 - x - 5);
      expect(Math.abs(near.cranialMm)).toBeLessThan(5);
      // en el lado derecho no hay corazón
      expect(zoneAt(scene, eight, at(-x, z))?.id).toBe('right-ant-inf');
    }
    for (const [x, z] of [
      [80, 5],
      [95, -3],
      [54, 40],
    ])
      expect(zoneAt(scene, eight, at(x, z))?.id, `${x} mm`).toBe('left-ant-inf');
  });
  it('al ir a la zona posterior superior la escápula no tapa la imagen; a media anchura de la zona, sí', () => {
    /** Lo más cerca que pasa la escápula (mm; negativo, dentro) bajo la huella de la sonda, vertical, de 5 a 45 mm de hondo. */
    const nearest = (phi: number, z: number): number => {
      let sd = Infinity;
      const { a, b } = scene.torso;
      for (let dz = -20; dz <= 20; dz += 5)
        for (let d = 5; d <= 45; d += 2)
          sd = Math.min(sd, scapulaSd([(a - d) * Math.cos(phi), (b - d) * Math.sin(phi), z + dz], scene.torso, scene.ribCage));
      return sd;
    };
    for (const id of ['right-post-sup', 'left-post-sup']) {
      const zone = protocolById('lus12').zones.find((x) => x.id === id)!;
      const span = zoneSpan(scene, zone);
      const c = zoneCenter(scene, span);
      expect(locateProbe(scene, c), id).toMatchObject({ line: 'paravertebral', rib: null });
      expect(nearest(c.phi, c.z), id).toBeGreaterThan(5);
      const middle = zoneCenter(scene, { ...span, restTheta: undefined });
      expect(nearest(middle.phi, middle.z), id).toBeLessThan(0);
    }
  });
});
