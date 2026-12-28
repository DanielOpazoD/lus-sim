import { describe, expect, it } from 'vitest';
import { lungBorderAt } from '../anatomy/organs/lungBorder';
import { lungFillAt, lungInflammationAt } from '../anatomy/organs/lungFill';
import { SUBPLEURAL_TRAPS } from '../anatomy/organs/subpleural';
import { tableGas } from '../anatomy/organs/subpleuralTraps';
import { wallArc } from '../anatomy/organs/wall';
import { torsoSkinPoint } from '../anatomy/primitives';
import { spanPhi, zoneHeights, zoneSpan } from '../app/probeLocation';
import { ardsLesions } from '../cases/lesions';
import { protocolById } from '../lus/protocols';
import { quadGas, sparedQuad, subpleuralQuad } from '../physiology/lungAeration';
import { validateLesions } from '../physiology/lungLesions';
import { lesionScene } from './support/lesionScene';

describe('112: distribución regional del SDRA en espiración', () => {
  const scene = lesionScene(ardsLesions());
  const fill = scene.lungFill.fill;
  const gas = tableGas(scene.subpleural.table);
  const around = tableGas(scene.subpleural.table, 1);

  it('valida la geometría y el reparto de las agrupaciones subpleurales', () => {
    const lesions = ardsLesions();
    expect(() => validateLesions(lesions)).not.toThrow();
    const region = lesions.fibrosis!.find((f) => f.clusters)!;
    for (const invalid of [{ spacingMm: 0 }, { sparedFraction: 1.1 }, { seed: 0.5 }, { focusDepthMm: -1 }]) {
      const clusters = { ...region.clusters!, ...invalid };
      expect(() => validateLesions({ fibrosis: [{ ...region, clusters }] })).toThrow(/clusters/);
    }
  });

  // Mapa material de las 12 zonas, independiente de la sombra costal y del detector. Las fracciones son objetivos
  // del caso docente. Copetti mide prevalencias por paciente. La señal del corte se comprueba en pleuraTwin.
  it.each(protocolById('lus12').zones)('$id: extensión, continuidad y transición de la lesión', (zone) => {
    const span = zoneSpan(scene, zone);
    let total = 0,
      spared = 0,
      affected = 0,
      foci = 0,
      solid = 0,
      longest = 0;
    const edges: number[] = [];
    for (let j = 0; j < 50; j++) {
      const theta = span.thetaMin + (span.thetaMax - span.thetaMin) * ((j + 0.5) / 50);
      const u = wallArc(torsoSkinPoint(spanPhi(span, theta), 0, scene.torso), scene.torso);
      const [top, bottom] = zoneHeights(scene, span, theta);
      let run = 0;
      let previous: boolean | undefined;
      let lastZ = 0;
      for (let z = Math.max(bottom, lungBorderAt(scene.lungBorder, u)[0]); z <= top; z++) {
        const [depth, , loss, share] = lungFillAt(fill, u, z);
        const inflammation = lungInflammationAt(fill, u, z);
        const q = sparedQuad(subpleuralQuad(gas, u, z), subpleuralQuad(around, u, z), share);
        const air = quadGas(q, u, z);
        const normal = air >= SUBPLEURAL_TRAPS.params.septalOnsetGas.value && depth === 0 && loss === 0 && inflammation < 0.01;
        // Gas de la región inflamada con su dispersión local (0,50 ± 0,06), o consolidación extensa.
        const injured = (air <= 0.56 && inflammation >= 0.25) || depth >= 15;
        total++;
        if (normal) spared++;
        if (injured) affected++;
        if (depth > 4 && depth < 10) foci++;
        if (depth >= 15) solid++;
        run = normal ? run + 1 : 0;
        longest = Math.max(longest, run);
        // Desde la última muestra de un extremo hasta la primera del otro, incluidas las oblicuas al borde.
        if (!normal && !injured) continue;
        if (previous !== undefined && previous !== normal) edges.push(z - lastZ);
        previous = normal;
        lastZ = z;
      }
    }
    if (zone.extent!.face === 'posterior') {
      expect(spared / total).toBeLessThan(0.05);
      expect(affected / total).toBeGreaterThan(0.75);
      if (zone.id.endsWith('bas')) expect(solid / total).toBeGreaterThan(0.5);
      return;
    }
    const basal = zone.id.endsWith('bas');
    expect(spared / total).toBeGreaterThan(basal ? 0.03 : 0.12);
    expect(affected / total).toBeGreaterThan(basal ? 0.65 : 0.4);
    expect(longest).toBeGreaterThanOrEqual(20);
    expect(edges.length).toBeGreaterThan(10);
    expect(edges.sort((a, b) => a - b)[Math.floor(edges.length / 2)]).toBeLessThanOrEqual(basal ? 5 : 4);
    if (zone.extent!.face === 'anterior') {
      expect(foci / total).toBeGreaterThan(0.001);
      expect(foci / total).toBeLessThan(0.1);
      expect(solid).toBe(0);
    }
  });
});
