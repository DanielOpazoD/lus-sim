// @tier slow
import { describe, expect, it } from 'vitest';
import { pneumoniaLesions } from '../cases/lesions';
import { observe } from '../app/heartFailure';
import { zoneCenter, zoneSpan } from '../app/probeLocation';
import { protocolById, siteScore } from '../lus/protocols';
import { lesionScene } from './support/lesionScene';
import { acinarAt, airlessField } from '../anatomy/organs/acinarAir';
import { bronchogramAt } from '../anatomy/organs/bronchogram';
import { lungMapZ } from '../anatomy/organs/lungFill';
import { wallArc } from '../anatomy/organs/wall';
import { Tissue, TISSUES } from '../anatomy/tissues';
import type { Vec3 } from '../core/vec3';
import { clipBLines, detectBLines } from '../measure/bLines';
import { clipSolid, detectSolid } from '../measure/lungSolid';
import { lineDirection, pointOnLine } from '../probe/probe';
import { greyOfLevel } from '../ultrasound/greyMap';
import { elevSigmaMm } from '../ultrasound/pleura';
import { COARSE_DEPTH, DEFAULT_BMODE, displayLevelDb } from '../ultrasound/renderer';
import { anchoredSliceField, heterogeneityDb, TISSUE_SALT_STEP } from '../ultrasound/speckleField';
import { CONVEX_C35_PROFILE } from '../ultrasound/transducerProfile';
import { segmentDb } from '../ultrasound/transmission';
import { chestView, END_EXPIRATION, scanLine, type ChestView } from './support/chestView';
import { filteredEnvelope } from './support/interfaceTwin';

/**
 * Ablación pareada de la decisión 107. El mismo corte de tejido en coordenadas materiales con el broncograma de la 106,
 * primero sin gas acinar y luego con él. Solo se mide el interior consolidado sin sombra costal. En él se reconstruye el
 * plano central de B con moteado fijo, transmisión y PSF axial y lateral de C y D. Sin ruido de receptor ni planos laterales
 * de elevación. Para ejercitar el medidor se completan ambos cuadros con la misma pared y línea parietal sintéticas de
 * lungSolid.test, en las profundidades del corte. No sustituye a la lectura del clip completo en la GPU.
 */
function acinarSection(v: ChestView) {
  const { scene, tr, instant } = v;
  const f = scene.lungFill.fill;
  const frame = v.contact.frame;
  const lines = tr.lines;
  const samples = 1024;
  const b = DEFAULT_BMODE;
  const sampleMm = b.depthMm / samples;
  const step = b.depthMm / COARSE_DEPTH;
  const freq = CONVEX_C35_PROFILE.bEffectiveMHz;
  const count = lines * samples;
  let last = 0;
  const mask = new Uint8Array(count);
  const base = new Float32Array(count).fill(-70);
  const raw = [new Float32Array(2 * count), new Float32Array(2 * count)];
  const anchor = { e: frame.elevation, p: frame.face, parity: 0 as const };
  const caudal = instant.diaphragmCaudalMm;
  const t = Tissue.AirlessLung;
  const salt = 7;
  const loss = segmentDb(Tissue.Lung, 1, freq) - segmentDb(t, 1, freq);
  for (let l = 0; l < lines; l++) {
    const theta = tr.halfSector * ((2 * (l + 0.5)) / lines - 1);
    const dir = lineDirection(frame, theta);
    const { pleuraMm, ribMm } = scanLine(v, theta);
    if (pleuraMm === null) continue;
    const material = (r: number) => v.material(pointOnLine(frame, tr, theta, r));
    const lung = (m: Vec3): Vec3 => [m[0], m[1], lungMapZ(m, scene.lungGlideMm(m, caudal), scene.insideWallMm(m))];
    let gas = 0,
      coarse = -1;
    for (let s = 0; s < samples; s++) {
      const r = (s + 0.5) * sampleMm;
      const i = s * lines + l;
      if (ribMm !== null && r >= ribMm) {
        if (r < ribMm + 1) base[i] = -6;
        continue;
      }
      if (r <= pleuraMm + 0.5) {
        base[i] = r < pleuraMm - 0.5 ? -48 : -34;
        continue;
      }
      if (r > pleuraMm + f.maxAirless + 10) break;
      const m = material(r);
      if (scene.classify(m, instant).tissue !== t) continue;
      const u = wallArc(m, scene.torso),
        q = lung(m);
      const k = Math.floor(r / step);
      if (k !== coarse) {
        coarse = k;
        const mid = material((k + 0.5) * step);
        if (scene.classify(mid, instant).tissue === t)
          gas += acinarAt(f, lung(mid), wallArc(mid, scene.torso), dir, frame.elevation, step)[2];
      }
      last = Math.max(last, s + 1);
      const acinus = acinarAt(f, q, u, dir, frame.elevation);
      const bronchus = bronchogramAt(f, q, u, dir, frame.elevation, caudal);
      mask[i] = acinus[0] > 0.2 && bronchus[0] + bronchus[1] < 0.05 ? 2 : 1;
      const scatter = anchoredSliceField(q, 0.42, elevSigmaMm(r, tr.elevationFocusMm), salt + t * TISSUE_SALT_STEP, anchor);
      const back = TISSUES[t].backscatter * 10 ** (heterogeneityDb(q, salt) / 20);
      const field = [scatter[0] * back, scatter[1] * back];
      const db = segmentDb(Tissue.Muscle, pleuraMm, freq) + segmentDb(t, r - pleuraMm, freq);
      for (let a = 0; a < 2; a++) {
        const [re, im] = airlessField(field, bronchus, a ? acinus : [0, 0, 0]);
        const amplitude = 10 ** (-(db + a * loss * gas) / 20);
        raw[a][2 * i] = amplitude * re;
        raw[a][2 * i + 1] = amplitude * im;
      }
    }
  }
  return raw.map((data) => {
    const env = filteredEnvelope(data, last, lines, sampleMm, b.focusMm);
    const level = base.slice();
    let total = 0,
      n = 0;
    const grey = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      const r = (Math.floor(i / lines) + 0.5) * sampleMm;
      if (mask[i]) {
        level[i] = displayLevelDb(20 * Math.log10(Math.max(1e-8, env[i])), r, b, freq);
        n++;
      }
      grey[i] = Math.round(255 * greyOfLevel(1 + level[i] / b.dynamicRangeDb));
      if (mask[i]) total += grey[i];
    }
    const polar = {
      level,
      lines,
      samples,
      sampleMm,
      apexMm: tr.curvatureRadius,
      lineStepRad: (2 * tr.halfSector) / lines,
      whiteDb: 0,
      blackDb: -70,
    };
    const solid = detectSolid(polar);
    const linesB = detectBLines(polar, solid.surfaceMm);
    return { mean: total / n, n, grey, mask, solid, linesB };
  });
}

describe('Gas acinar en el corte basal derecho de la neumonía (107)', () => {
  const scene = lesionScene(pneumoniaLesions(), 'sitting');
  it.each(['right-lat-bas', 'right-post-bas'])('%s conserva el gris y el grado 3 con focos separados del broncograma', (id) => {
    const zone = protocolById('lus12').zones.find((z) => z.id === id)!;
    const pose = { ...zoneCenter(scene, zoneSpan(scene, zone)), lift: 0, yaw: 0, rock: 0, tilt: 0 };
    const frames = [0, 3.75, 7.5, 11.25, 15].map((diaphragmCaudalMm) =>
      acinarSection(chestView(scene, pose, { ...END_EXPIRATION, diaphragmCaudalMm })),
    );
    for (const [before, after] of frames) {
      expect(after.n).toBeGreaterThan(10000);
      // Un nivel de 8 bits (<0,4 % de la escala) incluso contando los focos. Una media plana no basta:
      // hay ecos locales nítidos fuera de las ramas y la mayor parte del tejido queda igual.
      expect(Math.abs(after.mean - before.mean)).toBeLessThan(1);
      let peak = 0,
        changed = 0;
      for (let i = 0; i < after.grey.length; i++) {
        const delta = after.grey[i] - before.grey[i];
        if (after.mask[i] === 2) peak = Math.max(peak, delta);
        if (Math.abs(delta) > 10) changed++;
      }
      expect(peak).toBeGreaterThan(30);
      expect(changed / after.n).toBeLessThan(0.05);
    }
    for (const a of [0, 1]) {
      const solid = clipSolid(frames.map((pair) => pair[a].solid));
      const clip = clipBLines(frames.map((pair) => pair[a].linesB));
      expect(solid.consolidation).toBe(true);
      expect(siteScore(observe({ solid, clip }))).toBe(3);
    }
  });
});
