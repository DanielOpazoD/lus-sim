import { describe, expect, it } from 'vitest';
import { AnatomyScene, BASELINE_INSTANT } from '../anatomy/scene';
import { COLON, LIVER_VESSELS } from '../anatomy/organs/abdominalTubes';
import {
  ABDOMEN_TUBE_COUNT,
  HILUM_VESSEL_COUNT,
  HILUM_VESSEL_MAX_NODES,
  LIVER_VESSEL_COUNT,
  type HilumVessel,
} from '../anatomy/organs/vessels';
import { Interface } from '../anatomy/interfaces';
import { Tissue, TISSUES } from '../anatomy/tissues';
import { tubeQuery } from '../anatomy/primitives';
import type { Vec3 } from '../core/vec3';
import { defaultPatient } from '../physiology/patientState';

/**
 * Los vasos del hígado y los ángulos del colon (decisión 68, `organs/abdominalTubes.ts`): calibres de la fuente, la suprahepática
 * y la porta distinguibles por la pared, y todo en su sitio en los seis hábitos: los vasos, en el hígado; el colon, fuera de todos.
 */
const HABITS = (['average', 'thin', 'obese'] as const).flatMap((build) =>
  (['male', 'female'] as const).map((sex) => {
    const p = defaultPatient();
    return { tag: `${build}/${sex}`, scene: new AnatomyScene({ ...p, habitus: { ...p.habitus, chest: { build, sex } } }) };
  }),
);
const LIVER = new Set([Tissue.Liver, Tissue.LiverCapsule]);
const byId = (s: AnatomyScene, id: HilumVessel['id']) => s.vessels.find((v) => v.id === id)!;

/** El eje de un tubo cada mm. */
function axis(v: HilumVessel): Array<{ p: Vec3; r: number; seg: number }> {
  const out: Array<{ p: Vec3; r: number; seg: number }> = [];
  const n = v.tube.nodes;
  for (let i = 0; i < n.length - 1; i++) {
    const [a, b] = [n[i], n[i + 1]];
    const L = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]);
    for (let t = 0; t <= L; t += 1) {
      const at = (k: 0 | 1 | 2) => a.p[k] + ((b.p[k] - a.p[k]) * t) / L;
      out.push({ p: [at(0), at(1), at(2)], r: a.r + ((b.r - a.r) * t) / L, seg: i });
    }
  }
  return out;
}
/** El tejido de los órganos en un punto, sin los tubos. */
function withoutTubes(s: AnatomyScene, m: Vec3): Tissue {
  const saved = s.vessels.slice();
  (s.vessels as HilumVessel[]).length = 0;
  try {
    return s.classify(m, BASELINE_INSTANT).tissue;
  } finally {
    (s.vessels as HilumVessel[]).push(...saved);
  }
}

describe('Los vasos del hígado y el colon (decisión 68)', () => {
  it('en la tabla, tras los del hilio: tres suprahepáticas de pared fina, tres ramas de la porta de pared ecogénica, sus ocho ramas y dos ángulos con gas', () => {
    for (const { tag, scene: s } of HABITS) {
      const liver = s.vessels.slice(HILUM_VESSEL_COUNT, HILUM_VESSEL_COUNT + LIVER_VESSEL_COUNT);
      const gut = s.vessels.slice(HILUM_VESSEL_COUNT + LIVER_VESSEL_COUNT, ABDOMEN_TUBE_COUNT);
      expect(
        liver.map((v) => [v.id, v.wallTissue, v.lumenInterface]),
        tag,
      ).toEqual([
        ['hepaticVeinRight', Tissue.VesselWallThin, Interface.VeinLumen],
        ['hepaticVeinMiddle', Tissue.VesselWallThin, Interface.VeinLumen],
        ['hepaticVeinLeft', Tissue.VesselWallThin, Interface.VeinLumen],
        ['portalPosterior', Tissue.VesselWallPortal, Interface.PortalLumen],
        ['portalAnterior', Tissue.VesselWallPortal, Interface.PortalLumen],
        ['portalLeft', Tissue.VesselWallPortal, Interface.PortalLumen],
        ...['veinVII', 'veinVI', 'veinVIII', 'veinV'].map((id) => [id, Tissue.VesselWallThin, Interface.VeinLumen]),
        ...['portalVII', 'portalVI', 'portalVIII', 'portalV'].map((id) => [id, Tissue.VesselWallPortal, Interface.PortalLumen]),
      ]);
      expect(
        gut.map((v) => [v.id, v.wallTissue, v.lumenTissue, v.lumenInterface]),
        tag,
      ).toEqual([
        ['colonRight', Tissue.Bowel, Tissue.BowelGas, Interface.GasLumen],
        ['colonLeft', Tissue.Bowel, Tissue.BowelGas, Interface.GasLumen],
      ]);
      for (const v of [...liver, ...gut]) expect(v.tube.nodes.length, v.id).toBeLessThanOrEqual(HILUM_VESSEL_MAX_NODES);
    }
  });

  it('la pared de la porta es ecogénica y la de la suprahepática no (decisión 92): 12–14 dB sobre el hígado, y bajo él', () => {
    const dB = (t: Tissue): number => 20 * Math.log10(TISSUES[t].backscatter / TISSUES[Tissue.Liver].backscatter);
    expect(dB(Tissue.VesselWallPortal)).toBeGreaterThanOrEqual(12);
    expect(dB(Tissue.VesselWallPortal)).toBeLessThanOrEqual(14);
    expect(dB(Tissue.VesselWallThin)).toBeLessThan(0);
  });
  it('los calibres son los de la fuente: la derecha, 8,7 mm junto a la cava y 4,4 en la periferia; el tronco de la porta, 11,2', () => {
    const s = HABITS[0].scene;
    const right = byId(s, 'hepaticVeinRight').tube.nodes;
    expect(2 * right[0].r).toBeCloseTo(8.7, 6);
    expect(2 * right[right.length - 1].r).toBeCloseTo(4.4, 6);
    expect(2 * Math.max(...byId(s, 'portalPosterior').tube.nodes.map((n) => n.r))).toBeCloseTo(11.2, 6);
    expect(byId(s, 'portalPosterior').wallMm).toBe(LIVER_VESSELS.params.portalWallMm.value);
    // el tronco común de la media y la izquierda: ≈ 1,5 cm de la cava, dentro de lo medido por Cheng y cols. (0–3,5 cm)
    const cava = byId(s, 'hepaticVeinMiddle').tube.nodes[0].p;
    const join = byId(s, 'hepaticVeinLeft').tube.nodes[0].p;
    const trunk = Math.hypot(join[0] - cava[0], join[1] - cava[1], join[2] - cava[2]);
    expect(Math.abs(trunk - LIVER_VESSELS.params.leftMiddleTrunkMm.value)).toBeLessThan(3);
  });

  it('las suprahepáticas y las ramas de la porta van por dentro del hígado, con su pared, en los seis hábitos', () => {
    for (const { tag, scene: s } of HABITS)
      for (const v of s.vessels.slice(HILUM_VESSEL_COUNT, HILUM_VESSEL_COUNT + LIVER_VESSEL_COUNT)) {
        const out: string[] = [];
        for (const { p, r, seg } of axis(v)) {
          // el tronco de la porta llega de fuera (el ligamento hepatoduodenal): sus dos primeros tramos y la división
          if (v.id === 'portalPosterior' && seg <= 2) continue;
          // la confluencia con la cava, que el modelo no tiene: el primer tramo asoma por el área desnuda
          if (v.id.startsWith('hepaticVein') && seg === 0) continue;
          for (const [dx, dy, dz] of [
            [1, 0, 0],
            [-1, 0, 0],
            [0, 1, 0],
            [0, -1, 0],
            [0, 0, 1],
            [0, 0, -1],
          ]) {
            const R = r + v.wallMm;
            const q: Vec3 = [p[0] + R * dx, p[1] + R * dy, p[2] + R * dz];
            const t = withoutTubes(s, q);
            if (!LIVER.has(t)) out.push(`${Tissue[t]}@${q.map((x) => x.toFixed(0)).join(',')}`);
          }
        }
        expect(out, `${tag} ${v.id}: ${out.length} ${out.slice(0, 6).join(' ')}`).toEqual([]);
      }
  });

  it('el colon no toca ningún órgano ni la pared, y su ángulo izquierdo queda bajo el bazo y el derecho bajo el hígado, en los seis hábitos', () => {
    const FREE = new Set([Tissue.Bowel, Tissue.RetroperitonealFat]);
    for (const { tag, scene: s } of HABITS)
      for (const id of ['colonRight', 'colonLeft'] as const) {
        const v = byId(s, id);
        const out: string[] = [];
        for (const { p, r, seg } of axis(v)) {
          // el último tramo baja por el flanco, fuera de lo que se explora
          if (seg === v.tube.nodes.length - 2) continue;
          for (let k = 0; k < 8; k++) {
            const a = (k * Math.PI) / 4;
            const R = r + v.wallMm;
            const q: Vec3 = [p[0], p[1] + R * Math.cos(a), p[2] + R * Math.sin(a)];
            const t = withoutTubes(s, q);
            if (!FREE.has(t) || s.inStomach(q, BASELINE_INSTANT)) out.push(`${Tissue[t]}@${q.map((x) => x.toFixed(0)).join(',')}`);
          }
        }
        expect(out, `${tag} ${id}: ${out.length} ${out.slice(0, 6).join(' ')}`).toEqual([]);
        // por encima de cada ángulo, su órgano
        const n = v.tube.nodes[2].p;
        let above: Tissue | null = null;
        for (let z = n[2]; z < n[2] + 90 && above === null; z += 1) {
          const t = withoutTubes(s, [n[0], n[1], z]);
          if (LIVER.has(t) || t === Tissue.Spleen) above = t;
        }
        expect(above === Tissue.Spleen ? 'bazo' : 'hígado', `${tag} ${id}`).toBe(id === 'colonLeft' ? 'bazo' : 'hígado');
      }
    // el volumen del colon transverso de Pritchard y cols. en 40 cm
    const r = COLON.params.radiusMm.value;
    expect(Math.abs((Math.PI * r * r * 400) / 1000 - 198)).toBeLessThan(79);
  });

  it('la luz del colon es gas y su pared, intestino, con la cara del gas entre las dos', () => {
    const s = HABITS[0].scene;
    const v = byId(s, 'colonRight');
    const p = axis(v)[20].p;
    const lumen = s.classify(p, BASELINE_INSTANT);
    expect(lumen.tissue).toBe(Tissue.BowelGas);
    expect(lumen.interface).toBe(Interface.GasLumen);
    let q = p;
    while (tubeQuery(q, v.tube).d < 1) q = [q[0], q[1] + 0.25, q[2]];
    const wall = s.classify(q, BASELINE_INSTANT);
    expect(wall.tissue).toBe(Tissue.Bowel);
    expect(wall.interface).toBe(Interface.GasLumen);
    expect(wall.interfaceDistance).toBeCloseTo(tubeQuery(q, v.tube).d, 9);
  });
});
