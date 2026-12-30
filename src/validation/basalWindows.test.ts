import { describe, expect, it } from 'vitest';
import { BASAL_DEPTH_MM, BASAL_WINDOWS } from '../app/basalWindows';
import { mirrorNormal } from '../anatomy/mirrorNormal';
import { Interface } from '../anatomy/interfaces';
import { vertebralBody } from '../anatomy/organs/spine';
import { phiAtWallArc } from '../anatomy/organs/wall';
import { sdDiaphragm, tubeQuery } from '../anatomy/primitives';
import { AnatomyScene } from '../anatomy/scene';
import { Tissue, TISSUES, tissueLattice } from '../anatomy/tissues';
import { CASES } from '../cases';
import { dot, type Vec3 } from '../core/vec3';
import { contactCoupling } from '../probe/contact';
import { lineAngle, lineDirection, pointOnLine } from '../probe/probe';
import { faceLitFromProbe, IFACE_SHIFT_MM, interfaceEchoField } from '../ultrasound/interfaceEcho';
import { anchoredSliceField, TISSUE_SALT_STEP } from '../ultrasound/speckleField';
import { DEFAULT_BMODE } from '../ultrasound/renderer';
import { transmissionHitsLine, rayAttenuationDb, type HitsLineQuery } from '../ultrasound/transmission';
import { chestView, type ChestView } from './support/chestView';
import { COARSE, K0 } from './support/interfaceTwin';
import { sceneQuery } from './support/lesionScene';

function coronal(n: number, u: number, z: number, tilt: number) {
  const scene = new AnatomyScene({ ...CASES[n - 1].patient(), position: 'sitting' });
  return chestView(scene, { phi: phiAtWallArc(u, scene.torso), z, tilt, lift: 0, rock: 0, yaw: 0 });
}

describe('Ventana esplénica (114)', () => {
  it('el moteado es más fino y la amplitud algo mayor que en hígado, con la misma ganancia', () => {
    // En el propio campo de B. A igual separación, menor correlación espacial del grano más fino.
    function speckle(t: Tissue) {
      const anchor = { p: [0, 0, 0] as Vec3, e: [0, 0, 1] as Vec3, parity: 0 as const };
      const f = (x: number, y: number) =>
        anchoredSliceField([x, y, 0], tissueLattice(t, 0.42), 2, 7 + t * TISSUE_SALT_STEP, anchor)[0] * TISSUES[t].backscatter;
      let ab = 0,
        aa = 0,
        bb = 0;
      for (let i = 0; i < 80; i++)
        for (let j = 0; j < 80; j++) {
          const a = f(i, j),
            b = f(i + 0.25, j);
          ab += a * b;
          aa += a * a;
          bb += b * b;
        }
      return { corr: ab / Math.sqrt(aa * bb), amp: Math.sqrt(aa) };
    }
    const spleen = speckle(Tissue.Spleen),
      liver = speckle(Tissue.Liver);
    expect(spleen.corr).toBeLessThan(liver.corr);
    const ratio = spleen.amp / liver.amp;
    expect(ratio).toBeGreaterThan(1);
    expect(20 * Math.log10(ratio)).toBeLessThan(3);
  });
  it.each([1, 2, 7])('en el paciente %i se alcanzan la pulpa, el hilio y el riñón desde la axilar posterior izquierda', (n) => {
    const v =
      n === 1
        ? chestView(new AnatomyScene({ ...CASES[0].patient(), position: 'supine' }), BASAL_WINDOWS[1].pose)
        : coronal(n, 245, -90, 0.2);
    const branches = v.scene.vessels.filter((x) => x.id.startsWith('splenicVein') && x.id !== 'splenicVein');
    const counts = new Map<Tissue, number>();
    let hilum = 0,
      pulpMm = 0;
    for (let i = 0; i < v.tr.lines; i++) {
      const theta = lineAngle(i, v.tr);
      if (!contactCoupling(v.contact, theta)) continue;
      const seen = new Set<Tissue>();
      let vein = false;
      for (let r = 1; r < (n === 1 ? BASAL_DEPTH_MM : DEFAULT_BMODE.depthMm); r += 0.75) {
        const p = v.material(pointOnLine(v.contact.frame, v.tr, theta, r));
        const t = v.scene.classify(p, v.instant).tissue;
        if (t === Tissue.Air && !seen.size) continue;
        if (TISSUES[t].bone || TISSUES[t].gas) break;
        if (t === Tissue.Spleen) pulpMm += 0.75;
        seen.add(t);
        if (t === Tissue.Blood && branches.some((b) => tubeQuery(p, b.tube).d < 0)) vein = true;
      }
      if (!seen.has(Tissue.Spleen)) continue;
      for (const t of seen) counts.set(t, (counts.get(t) ?? 0) + 1);
      if (vein) hilum++;
    }
    expect(counts.get(Tissue.Spleen)).toBeGreaterThan(v.tr.lines / 4);
    expect(counts.get(Tissue.Diaphragm)).toBeGreaterThan(0);
    expect(counts.get(Tissue.RenalCortex)).toBeGreaterThan(0);
    expect(hilum).toBeGreaterThan(0);
    if (n === 1) {
      // 212. Cotas sobre la maniobra anterior a 16 cm (3222 mm acumulados, 37 líneas hiliares, 80 con diafragma).
      expect(pulpMm).toBeGreaterThan(3222);
      expect(hilum).toBeGreaterThan(37);
      expect(counts.get(Tissue.Diaphragm)).toBeGreaterThan(80);
    }
  });
});

// A0 pregunta en coordenadas del mundo. La sonda comprime la pared de esta escena.
function query(v: ChestView): HitsLineQuery {
  const q = sceneQuery(v.scene, v.instant);
  return {
    at: (p) => {
      const m = v.material(p),
        c = q.at(m);
      if (c.tissue !== Tissue.Lung) return c;
      return { ...c, normal: mirrorNormal(v.scene, m, p, v.resp.diaphragmCaudalMm, v.contact) };
    },
    behind: (p) => q.behind(v.material(p)),
    insideWall: (p) => q.insideWall(v.material(p)),
    curtainEdge: (p) => q.curtainEdge(v.material(p)),
    edgeFilled: (p, dz) => q.edgeFilled!(v.material(p), dz),
    pleuralAir: (p) => q.pleuralAir!(v.material(p)),
  };
}
function spineLines(v: ChestView) {
  const q = query(v),
    f = v.contact.frame,
    depth = DEFAULT_BMODE.depthMm;
  const above: number[] = [],
    below: number[] = [],
    air: number[] = [],
    shadow: number[] = [];
  for (let i = 0; i < v.tr.lines; i++) {
    const theta = lineAngle(i, v.tr);
    if (contactCoupling(v.contact, theta) <= 0) continue;
    const dir = lineDirection(f, theta);
    const at = (r: number) => pointOnLine(f, v.tr, theta, r);
    const h = transmissionHitsLine(q, at(0), dir, depth, COARSE);
    if (h.pleura || h.gasSeg >= 0) {
      air.push(i);
      continue;
    }
    if (!h.bone) continue;
    const r = h.bone.entry;
    const m = v.material(at(r - IFACE_SHIFT_MM));
    const c = v.scene.classify(m, v.instant);
    if (c.interface !== Interface.VertebralCortex) continue;
    const cos = -dot(c.boundaryNormal, dir);
    if (cos < 0.85) continue;
    expect(faceLitFromProbe(c.interface, c.boundaryNormal, dir)).toBe(true);
    expect(interfaceEchoField(c.interface, cos, 1, c.interfaceDistance / cos, K0)).toBeGreaterThan(0);
    if (sdDiaphragm(m, v.scene.diaphragm, v.scene.torso) >= 0) {
      below.push(i);
      continue;
    }
    above.push(i);
    let wet = false;
    for (let x = 0; x < r; x += 0.75) if (q.at(at(x)).tissue === Tissue.PleuralFluid) wet = true;
    expect(wet).toBe(true);
    const chord = Array.from({ length: Math.floor(h.bone.exit - r) }, (_, j) => q.at(at(r + j + 0.5)).tissue);
    shadow.push(rayAttenuationDb(chord, 1, 3.5));
  }
  return { above, below, air, shadow };
}
describe('Signo de la columna (115)', () => {
  it('la cara lateral se redondea hacia cada platillo y se interrumpe en el disco', () => {
    const s = coronal(1, 275, -50, 0).scene,
      sp = s.spine;
    const point = (z: number): Vec3 => [sp.x0 + sp.r, sp.y0, z];
    expect(vertebralBody(point(sp.levelMm / 2), sp).distance).toBeCloseTo(0);
    const rim = vertebralBody(point(4), sp);
    expect(rim.distance).toBeGreaterThan(0);
    expect(rim.normal[2]).toBeLessThan(0);
    expect(vertebralBody(point(0), sp).distance).toBeGreaterThan(rim.distance);
  });
  it.each([
    [2, -285, -48, -0.69],
    [2, 280, -40, 0.67],
    [6, -285, -16, -0.69],
  ])('paciente %i, arco %i mm. Hay cortical y sombra craneales a la cúpula solo con ventana', (n, u, z, tilt) => {
    const wet = spineLines(coronal(n, u, z, tilt)),
      dry = spineLines(coronal(1, u, z, tilt));
    expect(wet.above.length).toBeGreaterThan(0);
    expect(wet.below.length).toBeGreaterThan(0);
    expect(Math.max(...wet.shadow)).toBeGreaterThan(60);
    expect(dry.above).toHaveLength(0);
    expect(wet.above.every((i) => dry.air.includes(i))).toBe(true);
  });
});
