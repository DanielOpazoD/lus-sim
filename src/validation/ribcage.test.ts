import { describe, expect, it } from 'vitest';
import { ANATOMY_GLSL, COMPRESSION_BASE } from '../anatomy/gpu/anatomy.glsl';
import { PROBE_COMPRESSION } from '../anatomy/compression';
import {
  COSTOTRANSVERSE_OVERLAP_MM,
  MAX_RIBS,
  RIBCAGE,
  RIBCAGE_GLSL,
  RIBS_PER_SIDE,
  RIB_TABLE_BASE,
  RIB_TABLE_COLS,
  RIB_TABLE_DU_MM,
  pleuraNormalDepth,
  ribHalfThicknessAt,
  ribLineArc,
  ribLinePoint,
  ribScan,
  ribTableZ,
  sternumHalfWidth,
  vertebraZ,
} from '../anatomy/organs/ribcage';
import { wallArc } from '../anatomy/organs/wall';
import { torsoDepth, torsoNormal, torsoSkinPoint } from '../anatomy/primitives';
import { AnatomyScene, BASELINE_INSTANT } from '../anatomy/scene';
import { thoraxLinePhi } from '../anatomy/thoraxLines';
import { Tissue } from '../anatomy/tissues';
import type { Vec3 } from '../core/vec3';
import { defaultPatient } from '../physiology/patientState';
import { ribOf } from './support/chestView';

/**
 * La parrilla costal del adulto promedio (decisión 16, `anatomy/organs/ribcage.ts`): cómo se construye y lo que la base
 * dice de cada pieza. Las metas por nivel y región (los anchos, el alto, las cuentas por línea, la oblicuidad) están en
 * `anatomyTargets.test.ts`; aquí, el esternón, los tres tipos de cartílago, los extremos, la calcificación y el gemelo
 * GLSL.
 */
const scene = new AnatomyScene(defaultPatient());
const cage = scene.ribCage;
const t = scene.torso;
const P = RIBCAGE.params;
const cls = (p: Vec3) => scene.classify(p, BASELINE_INSTANT);
const z = (n: number, u: number) => ribTableZ(cage, n - 1, u);
/** Punto del rayo radial de ángulo elíptico τ (0 delante, + a la izquierda) a `nP` mm de la pleura por la normal, altura zz. */
function atNormal(tau: number, nP: number, zz: number): Vec3 {
  const sx = t.a * Math.sin(tau);
  const sy = t.b * Math.cos(tau);
  const R = Math.hypot(sx, sy);
  let lo = 0;
  let hi = 60;
  for (let i = 0; i < 60; i++) {
    const d = 0.5 * (lo + hi);
    const p: Vec3 = [sx * (1 - d / R), sy * (1 - d / R), zz];
    if (pleuraNormalDepth(p, d, t) > nP) lo = d;
    else hi = d;
  }
  const d = 0.5 * (lo + hi);
  return [sx * (1 - d / R), sy * (1 - d / R), zz];
}
/** τ ≥ 0 de un |u| (la inversa de `wallArc` en el lado izquierdo). */
function tauOf(u: number): number {
  let lo = 0;
  let hi = Math.PI;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (wallArc([t.a * Math.sin(mid), t.b * Math.cos(mid), 0], t) < u) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}
/** Punto de la línea media de la costilla n (derecha) en |u| = au. */
const onRib = (n: number, au: number): Vec3 => {
  // la línea media, al semigrosor del tramo: el del cartílago por dentro de la unión, el del hueso por fuera
  const p = atNormal(tauOf(au), cage.pleuraComplex + ribHalfThicknessAt(au, cage.ribs[n - 1], cage), z(n, au));
  return [-p[0], p[1], p[2]];
};

describe('esternón: manubrio, cuerpo y xifoides (Gray, «The Sternum» y «Surface Markings of the Thorax»)', () => {
  const s = cage.sternum;
  const seg = P.thoracicSegmentMm.value;

  it('en los niveles vertebrales de Gray: escotadura yugular en el borde inferior de T2, ángulo en T4–T5, unión xifoesternal (z = 0) en T9–T10', () => {
    expect(s.zTop).toBeCloseTo(7 * seg, 9);
    expect(s.zAngle).toBeCloseTo(5 * seg, 9);
    expect(s.zTip).toBe(-P.xiphoidLengthMm.value);
    // manubrio de 47 mm y cuerpo de 117 (el cuerpo, «considerably longer»)
    expect(s.zTop - s.zAngle).toBeGreaterThan(40);
    expect(s.zAngle).toBeGreaterThan(2 * (s.zTop - s.zAngle));
  });

  it('el manubrio se estrecha hasta el ángulo, el cuerpo sigue y el xifoides se afina; hueso y, el xifoides, cartílago', () => {
    expect(sternumHalfWidth(s.zTop, cage)).toBeCloseTo(s.halfWidthTop, 9);
    expect(sternumHalfWidth(s.zAngle, cage)).toBeCloseTo(s.halfWidthBody, 9);
    expect(sternumHalfWidth(40, cage)).toBe(s.halfWidthBody);
    expect(sternumHalfWidth(s.zTip, cage)).toBeCloseTo(s.halfWidthXiphoid / 3, 9);
    const mid = (zz: number): Vec3 => atNormal(0, cage.pleuraComplex + 0.5 * s.thickness, zz);
    for (const zz of [s.zTop - 5, 100, 30]) expect(cls(mid(zz)).tissue, `z ${zz}`).toBe(Tissue.Bone);
    expect(cls(mid(-10)).tissue).toBe(Tissue.Cartilage);
    expect(cls(mid(s.zTop + 5)).tissue).not.toBe(Tissue.Bone);
    expect(cls(mid(s.zTip - 5)).tissue).not.toBe(Tissue.Cartilage);
    // su cara posterior, a `pleuraComplex` de la cara interna de la pared, como las costillas
    expect(cls(atNormal(0, cage.pleuraComplex + 0.1, 60)).tissue).toBe(Tissue.Bone);
    expect(cls(atNormal(0, cage.pleuraComplex - 0.1, 60)).tissue).not.toBe(Tissue.Bone);
  });

  it('los cartílagos 1.º–7.º llegan al esternón: la 1.ª al manubrio, la 2.ª al ángulo esternal y la 7.ª a la unión xifoesternal', () => {
    for (let n = 1; n <= 7; n++) {
      const r = ribOf(scene, n);
      const zSt = z(n, r.uEnd);
      // el extremo medial de la línea media, en el borde del esternón a su altura (a 0,5 mm)
      const p = onRib(n, r.uEnd + 0.01);
      expect(Math.abs(p[0]) - sternumHalfWidth(zSt, cage), `${n}.ª`).toBeGreaterThanOrEqual(-0.5);
      expect(Math.abs(p[0]) - sternumHalfWidth(zSt, cage), `${n}.ª`).toBeLessThanOrEqual(0.5);
      // y es cartílago
      expect(cls(onRib(n, r.uEnd + 1)).tissue, `${n}.ª`).toBe(Tissue.Cartilage);
    }
    expect(z(1, ribOf(scene, 1).uEnd)).toBeGreaterThan(cage.sternum.zAngle);
    expect(z(1, ribOf(scene, 1).uEnd)).toBeLessThan(cage.sternum.zTop);
    // la 2.ª en el ángulo esternal a menos de medio alto costal (1,7 mm)
    expect(Math.abs(z(2, ribOf(scene, 2).uEnd) - cage.sternum.zAngle)).toBeLessThan(0.5 * P.ribHeightMm.value);
    expect(z(7, ribOf(scene, 7).uEnd)).toBeCloseTo(0, 1);
    // los intervalos entre las carillas del cuerpo del esternón «diminish in length from above downward» (Gray)
    const joints = [2, 3, 4, 5, 6, 7].map((n) => z(n, ribOf(scene, n).uEnd));
    for (let i = 2; i < joints.length; i++) expect(joints[i - 1] - joints[i]).toBeLessThan(joints[i - 2] - joints[i - 1]);
  });
});

describe('cartílagos y extremos de las costillas (Gray, «The Costal Cartilages» y «The Ribs»)', () => {
  it('uniones condrocostales: cartílago por dentro, hueso por fuera; la 5.ª bajo la piel a 7–8 cm de la línea media y las 1.ª–4.ª donde las miden dos tórax; hacia fuera en orden de la 1.ª a la 10.ª', () => {
    /** |u| bajo la línea de piel a x mm de la línea media (anatomía de superficie). */
    const skinU = (x: number) => ribLineArc(Math.PI - Math.acos(x / t.a), t, cage);
    for (let n = 1; n <= 10; n++) {
      const r = ribOf(scene, n);
      expect(cls(onRib(n, r.uCc - 1)).tissue, `${n}.ª`).toBe(Tissue.Cartilage);
      expect(cls(onRib(n, r.uCc + 1)).tissue, `${n}.ª`).toBe(Tissue.Bone);
      if (n > 1) expect(r.uCc, `${n}.ª por fuera de la ${n - 1}.ª`).toBeGreaterThan(ribOf(scene, n - 1).uCc);
    }
    // la 5.ª, los 7–8 cm que la base deriva del pezón de Gray. La 4.ª también los llevaba (72), y la 1.ª–3.ª, 54–66; medidas
    // (24-12-2026), las uniones 1.ª–4.ª están a 45, 42, 47 y 56 mm en BodyParts3D y la 2.ª–4.ª a 32–59 en s0028 (los dos lados)
    // [DISCREPANCIA con la derivación del pezón]: a ≤ 5 mm de las del varón de BodyParts3D
    expect(ribOf(scene, 5).uCc).toBeGreaterThanOrEqual(skinU(70));
    expect(ribOf(scene, 5).uCc).toBeLessThanOrEqual(skinU(80));
    [45, 42, 47, 56].forEach((x, i) => {
      expect(ribOf(scene, i + 1).uCc, `${i + 1}.ª`).toBeGreaterThanOrEqual(skinU(x - 5));
      expect(ribOf(scene, i + 1).uCc, `${i + 1}.ª`).toBeLessThanOrEqual(skinU(x + 5));
    });
    // la 7.ª, por dentro de la medioclavicular; la 8.ª, en ella (la reflexión pleural de Gray cruza su unión en la línea
    // mamaria): la sonda en la medioclavicular corta el 8.º cartílago a ≤ 3 mm de la unión
    const mcl = cage.stations.midclavicular;
    expect(ribOf(scene, 7).uCc).toBeLessThan(mcl);
    expect(ribOf(scene, 8).uCc).toBeGreaterThan(mcl);
    expect(ribOf(scene, 8).uCc - mcl).toBeLessThanOrEqual(3);
    expect(cls(onRib(8, mcl)).tissue).toBe(Tissue.Cartilage);
    for (let n = 1; n <= 7; n++) expect(cls(onRib(n, mcl)).tissue, `${n}.ª en la LMC`).toBe(Tissue.Bone);
  });

  it('los cartílagos alargan de la 1.ª a la 7.ª y después acortan hasta la 10.ª (Gray, «The Costal Cartilages»)', () => {
    const length = (n: number) => ribOf(scene, n).uCc - ribOf(scene, n).uEnd;
    for (let n = 2; n <= 7; n++) expect(length(n), `${n}.ª frente a ${n - 1}.ª`).toBeGreaterThan(length(n - 1));
    for (let n = 8; n <= 10; n++) expect(length(n), `${n}.ª frente a ${n - 1}.ª`).toBeLessThan(length(n - 1));
    // la 1.ª, de ≈ 2 cm (con la unión medida, a 45 mm de la línea media, y el semiancho del manubrio, ≈ 25: el límite era 25 con la
    // unión supuesta a 54); la 10.ª, todavía de ≥ 1 cm
    expect(length(1)).toBeGreaterThanOrEqual(18);
    expect(length(1)).toBeLessThanOrEqual(40);
    expect(length(10)).toBeGreaterThanOrEqual(10);
  });

  it('los cartílagos 8.º–10.º acaban en el de arriba (se tocan en la punta) y las 11.ª y 12.ª, libres con su punta de cartílago', () => {
    for (let n = 8; n <= 10; n++) {
      const r = ribOf(scene, n);
      const gap = z(n - 1, r.uEnd) - z(n, r.uEnd) - ribOf(scene, n - 1).halfWidth - r.halfWidth;
      expect(Math.abs(gap), `${n}.ª`).toBeLessThan(0.2);
      // la de arriba sigue más allá de la punta (la de abajo no llega al esternón)
      expect(ribOf(scene, n - 1).uEnd, `${n}.ª`).toBeLessThan(r.uEnd);
    }
    // la 11.ª, entre las axilares posterior y media (los tres hemitórax medidos); la 12.ª, a 101 ± 21 mm de la línea media (Tempo)
    expect(ribOf(scene, 11).uEnd).toBeGreaterThan(cage.stations.midaxillary);
    expect(ribOf(scene, 11).uEnd).toBeLessThan(cage.stations.posteriorAxillary);
    const tip = onRib(12, ribOf(scene, 12).uEnd + 0.01);
    expect(Math.abs(tip[0])).toBeCloseTo(101, 0);
    expect(tip[1]).toBeLessThan(0);
    expect(ribOf(scene, 12).uEnd).toBeGreaterThan(cage.stations.posteriorAxillary);
    for (const n of [11, 12]) {
      const r = ribOf(scene, n);
      expect(cls(onRib(n, r.uEnd + 1)).tissue, `${n}.ª`).toBe(Tissue.Cartilage);
      expect(cls(onRib(n, r.uCc + 2)).tissue, `${n}.ª`).toBe(Tissue.Bone);
      // por delante de la punta, nada de la costilla
      expect([Tissue.Bone, Tissue.Cartilage], `${n}.ª`).not.toContain(cls(onRib(n, r.uEnd - 2)).tissue);
    }
    // la 12.ª, mucho más corta que la 11.ª
    expect(ribOf(scene, 12).uPost - ribOf(scene, 12).uEnd).toBeLessThan(0.8 * (ribOf(scene, 11).uPost - ribOf(scene, 11).uEnd));
  });

  it('los extremos posteriores, en las apófisis transversas: nada de costilla por detrás de la columna', () => {
    for (let n = 1; n <= 12; n++) {
      const r = ribOf(scene, n);
      const p = onRib(n, r.uPost);
      // la solapa 2 mm (24-12-2026; antes acababa 6 mm por fuera)
      expect(Math.abs(p[0]), `${n}.ª`).toBeCloseTo(scene.spine.archHalfWidth - COSTOTRANSVERSE_OVERLAP_MM, 0);
      expect([Tissue.Bone, Tissue.Cartilage], `${n}.ª`).not.toContain(cls(onRib(n, r.uPost + 3)).tissue);
    }
  });

  // La costilla se articula con su transversa: en el corte a la altura de la articulación no hay ventana de pulmón entre las dos.
  // Hasta el 24-12-2026 la había en toda la espalda (x 30–41 mm). Mutación comprobada: con el extremo en `archHalfWidth + 6`, falla
  it('a la altura de cada transversa, de la lámina a la costilla no hay hueco: hueso en toda la fila, y nada sobresale por detrás', () => {
    for (const side of [-1, 1])
      for (let n = 1; n <= 12; n++) {
        const zT = vertebraZ(n);
        for (let x = 0; x <= 45; x += 1) {
          const skin = torsoSkinPoint(1.5 * Math.PI + side * Math.asin(x / t.a), zT, t);
          const N = torsoNormal(skin, t);
          let first = Infinity;
          // ± 4 mm: la costilla baja hacia fuera desde la transversa
          for (const z of [zT, zT - 4])
            for (let d = 4; d < 45; d += 0.5) {
              const k = cls([skin[0] - N[0] * d, skin[1] - N[1] * d, z]).tissue;
              if (k !== Tissue.Bone && k !== Tissue.Vertebra) continue;
              first = Math.min(first, d);
              break;
            }
          expect(first, `${n}.ª, x ${side * x}`).toBeLessThan(32);
          // la costilla que solapa la transversa no pasa de su cara posterior (27 mm) en más de medio grosor costal y su pared fina
          if (x > scene.spine.laminaHalfWidth) expect(first, `${n}.ª, x ${side * x}`).toBeGreaterThan(20);
        }
      }
  });

  it('entre dos transversas vecinas y dos costillas, el pulmón: la ventana del espacio paravertebral', () => {
    for (const side of [-1, 1])
      for (let n = 2; n <= 8; n++) {
        const z = 0.5 * (vertebraZ(n) + vertebraZ(n + 1));
        const skin = torsoSkinPoint(1.5 * Math.PI + side * Math.asin(22 / t.a), z, t);
        const N = torsoNormal(skin, t);
        const deep = scene.wallThicknessAt(skin) + 3;
        for (let d = 1; d < deep; d += 0.5)
          expect([Tissue.Bone, Tissue.Vertebra], `EIC${n}, ${d} mm`).not.toContain(cls([skin[0] - N[0] * d, skin[1] - N[1] * d, z]).tissue);
        expect(cls([skin[0] - N[0] * deep, skin[1] - N[1] * deep, z]).tissue, `EIC${n}`).toBe(Tissue.Lung);
      }
  });
});

describe('el grosor del cartílago costal', () => {
  /** Tramo (mm por la normal) de cartílago o hueso de la costilla n en |u| = au, a la altura de su línea media. */
  const crossed = (n: number, au: number) => {
    const tau = tauOf(au);
    let first = NaN;
    let last = NaN;
    for (let nP = 0; nP < 14; nP += 0.05) {
      const k = cls(atNormal(tau, nP, z(n, au))).tissue;
      if (k !== Tissue.Cartilage && k !== Tissue.Bone) continue;
      if (Number.isNaN(first)) first = nP;
      last = nP;
    }
    return { first, last };
  };

  it('9 mm en el cartílago (7–9 en BodyParts3D; más de media pared en Smereczyński y cols.) y 4,7 en el hueso, con la misma cara interna y la pared por delante', () => {
    for (let n = 1; n <= 10; n++) {
      const r = ribOf(scene, n);
      const bone = crossed(n, r.uCc + 5);
      expect(bone.last - bone.first, `${n}.ª, hueso`).toBeCloseTo(4.7, 0);
      const cart = crossed(n, r.uCc - 12);
      expect(cart.last - cart.first, `${n}.ª, cartílago`).toBeGreaterThan(8.8);
      expect(cart.last - cart.first, `${n}.ª, cartílago`).toBeLessThan(9.2);
      // la cara interna, a `pleuraComplex` de la pleura en los dos
      expect(Math.abs(cart.first - bone.first), `${n}.ª`).toBeLessThanOrEqual(0.1);
      // y sale de la pared: la piel y la grasa quedan por delante
      const p = atNormal(tauOf(r.uCc - 12), cart.last + 0.1, z(n, r.uCc - 12));
      expect(-torsoDepth(p, t), `${n}.ª, piel`).toBeGreaterThan(5);
    }
  });

  it('pasa de uno a otro sin escalón en 10 mm, y las puntas libres de la 11.ª y la 12.ª no engruesan', () => {
    const r = ribOf(scene, 5);
    const h = (d: number) => ribHalfThicknessAt(r.uCc - d, r, cage);
    expect(h(0)).toBe(cage.halfThickness);
    expect(h(5)).toBeCloseTo(0.5 * (cage.halfThickness + cage.cartilageHalfThickness), 9);
    expect(h(10)).toBeCloseTo(cage.cartilageHalfThickness, 9);
    for (const n of [11, 12]) expect(ribHalfThicknessAt(ribOf(scene, n).uEnd, ribOf(scene, n), cage)).toBe(cage.halfThickness);
  });
});

describe('ninguna costilla se funde con la de al lado', () => {
  it('en todo |u| donde están las dos, el espacio entre costillas seguidas es ≥ 1 mm (≥ 0 en los 10 mm junto a la punta de un cartílago del reborde) y la clasificación lo ve libre', () => {
    for (const side of [-1, 1] as const)
      for (let k = 1; k <= 11; k++) {
        const a = ribOf(scene, k, side);
        const b = ribOf(scene, k + 1, side);
        const ka = cage.ribs.indexOf(a);
        const kb = cage.ribs.indexOf(b);
        // las 8.ª–10.ª acaban en el cartílago de arriba: su espacio se cierra en la punta
        const closes = k + 1 >= 8 && k + 1 <= 10;
        for (let u = Math.max(a.uEnd, b.uEnd); u <= Math.min(a.uPost, b.uPost); u += 1) {
          const gap = ribTableZ(cage, ka, u) - ribTableZ(cage, kb, u) - a.halfWidth - b.halfWidth;
          const tag = `EIC${k} ${side < 0 ? 'derecho' : 'izquierdo'} en |u| ${u.toFixed(0)}: ${gap.toFixed(2)} mm`;
          expect(gap, tag).toBeGreaterThanOrEqual(closes && u < b.uEnd + 10 ? -0.01 : 1);
          if (gap < 1 || u % 8 !== 0) continue;
          // en el centro del espacio, a la profundidad de la línea media, ni hueso ni cartílago
          const p = onRib(k, u);
          const mid: Vec3 = [side * Math.abs(p[0]), p[1], 0.5 * (ribTableZ(cage, ka, u) + ribTableZ(cage, kb, u))];
          expect([Tissue.Bone, Tissue.Cartilage], tag).not.toContain(cls(mid).tissue);
        }
      }
  });
});

describe('calcificación del cartílago (opción de la escena)', () => {
  it('sin ella (el avatar) el cartílago es cartílago; con 25 % del volumen, una cáscara de hueso y la sombra que la acompaña', () => {
    expect(cage.calcifiedRim).toBe(0);
    const calcified = new AnatomyScene(defaultPatient(), { cartilageCalcifiedFraction: 0.25 });
    expect(calcified.ribCage.calcifiedRim).toBeCloseTo(1 - Math.sqrt(0.75), 12);
    const r = ribOf(scene, 5);
    const u = 0.5 * (r.uEnd + r.uCc);
    const center = onRib(5, u);
    // en el centro del cartílago, cartílago en las dos escenas; junto a su borde, hueso solo en la calcificada
    expect(calcified.classify(center, BASELINE_INSTANT).tissue).toBe(Tissue.Cartilage);
    const edge: Vec3 = [center[0], center[1], center[2] + 0.95 * r.halfWidth];
    expect(scene.classify(edge, BASELINE_INSTANT).tissue).toBe(Tissue.Cartilage);
    expect(calcified.classify(edge, BASELINE_INSTANT).tissue).toBe(Tissue.Bone);
    // el tejido blando junto al cartílago calcificado dibuja la cortical (el hueso más cercano)
    const above: Vec3 = [center[0], center[1], center[2] + r.halfWidth + 0.5];
    const d = -torsoDepth(above, t);
    expect(ribScan(above, d, wallArc(above, t), t, calcified.ribCage).ribD).toBeLessThan(1);
    expect(ribScan(above, d, wallArc(above, t), t, cage).ribD).toBeGreaterThan(1);
  });
});

describe('la tabla y el gemelo GLSL', () => {
  it('la tabla es simétrica, cubre cada costilla y va en la textura de escena tras la compresión', () => {
    expect(RIB_TABLE_BASE).toBe(COMPRESSION_BASE + PROBE_COMPRESSION.nodes);
    const half = RIB_TABLE_COLS * 3 * 4;
    expect(Array.from(cage.table.subarray(half, 2 * half))).toEqual(Array.from(cage.table.subarray(0, half)));
    for (const r of cage.ribs) expect(r.uPost).toBeLessThan((RIB_TABLE_COLS - 1) * RIB_TABLE_DU_MM);
    // la interpolación lineal de la tabla se aparta poco de la curva construida: la pendiente de cada costilla cambia
    // despacio (segunda diferencia de la tabla ≤ 1,5 mm en 4 mm de |u| dentro de su extensión)
    for (let k = 0; k < RIBS_PER_SIDE; k++) {
      const r = cage.ribs[k];
      for (let u = r.uEnd + RIB_TABLE_DU_MM; u + RIB_TABLE_DU_MM <= r.uPost; u += RIB_TABLE_DU_MM) {
        const dd = ribTableZ(cage, k, u + RIB_TABLE_DU_MM) - 2 * ribTableZ(cage, k, u) + ribTableZ(cage, k, u - RIB_TABLE_DU_MM);
        expect(Math.abs(dd), `${k + 1}.ª en ${u.toFixed(0)}`).toBeLessThan(1.5);
      }
    }
  });

  it('las constantes del shader salen del módulo y la anatomía lo incluye', () => {
    expect(ANATOMY_GLSL).toContain(RIBCAGE_GLSL);
    expect(RIBCAGE_GLSL).toContain(`#define RIBS_PER_SIDE ${RIBS_PER_SIDE}`);
    expect(RIBCAGE_GLSL).toContain(`#define RIB_COLS ${RIB_TABLE_COLS}`);
    expect(RIBCAGE_GLSL).toContain(`#define RIB_DU ${RIB_TABLE_DU_MM.toFixed(4)}`);
    expect(RIBCAGE_GLSL).toContain(`#define RIB_BASE ${RIB_TABLE_BASE}`);
    expect(ANATOMY_GLSL).toContain(`#define MAX_RIBS ${MAX_RIBS}`);
    // el lado de la muestra decide qué 12 costillas recorre el bucle (el lado es un dato de la tabla y de uRibs)
    expect(RIBCAGE_GLSL).toContain('int s = u < 0.0 ? 0 : 1;');
    expect(RIBCAGE_GLSL).toContain('int i = s * RIBS_PER_SIDE + j;');
  });

  it('la sonda en la medioclavicular corta la parrilla donde la tabla pone la estación medioclavicular', () => {
    const hit = ribLinePoint(thoraxLinePhi('midclavicular', t), t, cage);
    expect(Math.abs(wallArc(hit, t))).toBeCloseTo(cage.stations.midclavicular, 6);
  });
});
