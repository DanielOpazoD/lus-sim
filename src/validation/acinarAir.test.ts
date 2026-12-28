import { describe, expect, it } from 'vitest';
import { RespiratoryDeformation } from '../anatomy/deformation';
import { acinarAt, airlessField } from '../anatomy/organs/acinarAir';
import { BRONCHOGRAM, airCell, bronchogramAt } from '../anatomy/organs/bronchogram';
import { BRONCHI_BASE, BRONCHI_CELLS_BASE, LUNG_FILL_TABLE, emptyLungFill, lungFillAt, lungMapZ } from '../anatomy/organs/lungFill';
import { LUNG_FILL_BAKE } from '../anatomy/organs/lungFillBake';
import { wallArc } from '../anatomy/organs/wall';
import { BASELINE_INSTANT } from '../anatomy/scene';
import { Tissue } from '../anatomy/tissues';
import { CASES } from '../cases';
import { pneumoniaLesions } from '../cases/lesions';
import { dist, scale, sub, type Vec3 } from '../core/vec3';
import { acinarProbability } from '../physiology/lesionAeration';
import { validateLesions } from '../physiology/lungLesions';
import { FRAG_MEDIUM_SIDES, FRAG_MEDIUM_SIDES_STEERED, FRAG_TRANS_SEGMENTS } from '../ultrasound/shaders/passes.glsl';
import { segmentDb, rayAttenuationDb } from '../ultrasound/transmission';
import { END_EXPIRATION } from './support/chestView';
import { acinarCenters, lesionScene, pleuralPoint } from './support/lesionScene';

describe('Gas residual en unidades acinares (107)', () => {
  const lesion = pneumoniaLesions();
  const c = lesion.consolidations![0];
  const scene = lesionScene(lesion, 'sitting');
  const fill = scene.lungFill.fill;
  const centers = acinarCenters(fill);
  const radius = LUNG_FILL_BAKE.params.acinarRadiusMm.value;
  const dir: Vec3 = [1, 0, 0],
    elev: Vec3 = [0, 0, 1];

  it('la mezcla es máxima en la aireación intermedia y nula en la hepatización completa', () => {
    const mixed = { ...c, haloGas: 1 };
    const at = (x: number) => acinarProbability(mixed, x * 40, 40);
    expect(at(0)).toBe(0);
    expect(at(0.25)).toBeLessThan(at(0.5));
    expect(at(0.5)).toBe(c.acinarAir);
    expect(at(0.75)).toBeLessThan(at(0.5));
    expect(at(1)).toBe(0);
    expect(acinarProbability({ ...c, haloGas: 0 }, 30, 40)).toBe(0);
    expect(acinarProbability({ ...c, acinarAir: 0 }, 30, 40)).toBe(0);
    expect(() => validateLesions({ consolidations: [{ ...c, acinarAir: 1.01 }] })).toThrow(/acinarAir/);
    for (const patient of CASES) {
      if (patient.id === 'patient-3') continue;
      const other = lesionScene(patient.patient().lesions, 'sitting');
      expect(acinarCenters(other.lungFill.fill), patient.id).toHaveLength(0);
    }
  });

  it('misma anatomía, misma tabla. El árbol y el relieve y brillo del signo fractal se conservan bit a bit', () => {
    const T = fill.data;
    const repeat = lesionScene(pneumoniaLesions(), 'sitting').lungFill.fill;
    expect(T.every((v, i) => v === repeat.data[i])).toBe(true);
    const solid = lesionScene({ consolidations: [{ ...c, acinarAir: 0 }] }, 'sitting').lungFill.fill;
    expect(acinarCenters(solid)).toHaveLength(0);
    let end = 0;
    for (let i = BRONCHI_CELLS_BASE * 4; i < BRONCHI_BASE * 4; i += 4) {
      if (T[i] !== solid.data[i] || T[i + 1] !== solid.data[i + 1]) throw new Error('Ha cambiado el índice de las ramas');
      end = Math.max(end, T[i] + 2 * T[i + 1]);
    }
    expect(end).toBeGreaterThan(0);
    expect(T.subarray(BRONCHI_BASE * 4, (BRONCHI_BASE + end) * 4).every((v, i) => v === solid.data[BRONCHI_BASE * 4 + i])).toBe(true);
    expect(T.subarray(LUNG_FILL_TABLE * 4).every((v, i) => v === solid.data[LUNG_FILL_TABLE * 4 + i])).toBe(true);
  });

  it('hay más acinos con gas por volumen de tejido cerca del margen profundo, fuera de las ramas', () => {
    // El diafragma recorta cada estrato de forma distinta. Medimos el tejido disponible en la misma malla u,z,d del sorteo.
    const volume = [0, 0, 0, 0],
      gas = [0, 0, 0, 0];
    const margin = LUNG_FILL_BAKE.params.subLobuleMm.value / 2;
    for (let u = c.u - c.radiusUMm; u < c.u + c.radiusUMm; u += 3)
      for (let z = c.z - c.radiusZMm; z < c.z + c.radiusZMm; z += 3) {
        const h = lungFillAt(fill, u, z)[0];
        for (let d = margin; d <= h - margin; d += 2)
          if (scene.classify(pleuralPoint(scene, u, z, d), BASELINE_INSTANT).tissue === Tissue.AirlessLung)
            volume[Math.floor((4 * d) / h)]++;
      }
    let isolated = 0;
    for (const p of centers) {
      const u = wallArc(p, scene.torso),
        d = scene.insideWallMm(p);
      expect(scene.classify(p, BASELINE_INSTANT).tissue).toBe(Tissue.AirlessLung);
      const h = lungFillAt(fill, u, p[2])[0];
      gas[Math.floor((4 * d) / h)]++;
      const face = sub(p, scale(dir, radius));
      const arc = wallArc(face, scene.torso);
      const b = bronchogramAt(fill, face, arc, dir, elev, 0);
      if (b[0] + b[1] < 0.05 && acinarAt(fill, face, arc, dir, elev)[0] > 0.95) isolated++;
    }
    expect(centers.length).toBeGreaterThan(50);
    expect(isolated / centers.length).toBeGreaterThan(0.75);
    const density = gas.map((n, i) => n / volume[i]);
    expect(density[3]).toBeGreaterThan(1.5 * density[0]);
    expect(density[2] + density[3]).toBeGreaterThan(density[0] + density[1]);
  });

  it('la interfaz sigue al parénquima inspiratorio sin avance bronquial ni reclutamiento', () => {
    const deformation = new RespiratoryDeformation(scene);
    const resp = { ...END_EXPIRATION, diaphragmCaudalMm: 15 };
    let tracked = 0;
    for (const p of centers) {
      const face = sub(p, scale(dir, radius));
      // Más allá de los 25 mm ya no hay deslizamiento adicional junto a la pleura.
      if (scene.insideWallMm(face) < 26) continue;
      const world = deformation.toWorld(face, resp);
      const m = deformation.toMaterial(world, resp);
      const z = lungMapZ(m, scene.lungGlideMm(m, 15), scene.insideWallMm(m));
      const q: Vec3 = [m[0], m[1], z];
      expect(dist(world, face)).toBeGreaterThan(1);
      expect(dist(q, face)).toBeLessThan(0.03);
      expect(acinarAt(fill, q, wallArc(m, scene.torso), dir, elev)[0]).toBeGreaterThan(0.99);
      tracked++;
    }
    expect(tracked).toBeGreaterThan(20);
  });

  it('un haz axial refleja en la cara, reverbera brevemente y paga solo la cuerda de gas, incluso entre dos pasos', () => {
    const f = emptyLungFill();
    f.data.set([0, 0, 0, 1], airCell(0, 0));
    f.data.set([0, 0, 0, radius], 4 * BRONCHI_BASE);
    const sample = (x: number, step = 0, y = 0) => acinarAt(f, [x, y, 0], 0, dir, elev, step);
    const noBranch: Vec3 = [0, 0, 0];
    expect(airlessField([0, 0], noBranch, sample(-radius))[0]).toBeCloseTo(BRONCHOGRAM.params.specularEcho.value, 6);
    expect(sample(-radius - 1)[1]).toBe(0);
    expect(sample(4 - radius)[1]).toBeCloseTo(Math.exp(-1), 5);
    expect(sample(0, 0, 2 * radius)).toEqual([0, 0, 0]);
    expect(sample(0, 0.75, 2 * radius)[2]).toBe(0);
    const segments = Array.from({ length: 6 }, (_, i) => sample((i - 2.5) * 0.75, 0.75)[2]);
    const gas = segments.reduce((a, b) => a + b);
    expect(gas).toBeCloseTo(2 * radius, 6);
    const db = rayAttenuationDb(
      segments.map(() => Tissue.AirlessLung),
      0.75,
      2.5,
      gas,
    );
    expect(db).toBeCloseTo(segmentDb(Tissue.Lung, gas, 2.5) + segmentDb(Tissue.AirlessLung, 4.5 - gas, 2.5), 6);
    for (const src of [FRAG_MEDIUM_SIDES, FRAG_MEDIUM_SIDES_STEERED]) expect(src).toContain('acinarAt(q, c, d, 0.0).xy');
    expect(FRAG_TRANS_SEGMENTS).toContain('acinarAt(q, airCell(wallArc(m), q.z)');
  });
});
