// @tier slow
import { describe, expect, it } from 'vitest';
import { polarFrame } from '../app/bLineClip';
import { observeAt } from '../app/heartFailure';
import { locateProbe, spanPhi, zoneCenter, zoneHeights, zoneSpan } from '../app/probeLocation';
import { fibrinAt, fluidContent } from '../anatomy/organs/pleuralFibrin';
import { AnatomyScene } from '../anatomy/scene';
import { Tissue, TISSUES } from '../anatomy/tissues';
import { caseById } from '../cases';
import { empyemaLesions } from '../cases/lesions';
import { protocolById, siteReadable, siteScore } from '../lus/protocols';
import { clipBLines, detectBLines } from '../measure/bLines';
import { BREATH_CLIP } from '../measure/breathClip';
import { detectSolid, clipSolid } from '../measure/lungSolid';
import { PhysiologyEngine } from '../physiology/engine';
import { lineDirection, pointOnLine } from '../probe/probe';
import { levelOfGrey } from '../ultrasound/greyMap';
import { elevSigmaMm } from '../ultrasound/pleura';
import { pleuralFluidField } from '../ultrasound/pleuralFluid';
import { DEFAULT_BMODE } from '../ultrasound/renderer';
import { anchoredSliceField, TISSUE_SALT_STEP } from '../ultrasound/speckleField';
import { segmentDb } from '../ultrasound/transmission';
import { CONVEX_C35_PROFILE } from '../ultrasound/transducerProfile';
import { chestView, END_EXPIRATION, scanLine, type ChestView } from './support/chestView';
import { filteredEnvelope } from './support/interfaceTwin';
import { lesionScene } from './support/lesionScene';

/**
 * Decisión 113. El mismo corte del paciente 6 limpio, tabicado y con tabiques y ecos.
 * Se reconstruye el campo del líquido contiguo a la pared, con la transmisión y las pasadas C y D.
 * Los contrastes de la parietal y el fondo sobre la pared son los de lungSolid.test en las posiciones
 * de la escena, sin la apertura ni el ruido del receptor. No equivale a medir el clip en la GPU.
 */
function sections(v: ChestView, beat: number, contents: readonly (readonly [number, number])[], seed: number) {
  const { scene, tr, instant } = v;
  const cal = { ...instant, beat };
  const frame = v.contact.frame;
  const b = DEFAULT_BMODE;
  // Extremo oscuro de la pared medida en el preajuste (LUNG_PRESET.gainDb, 53–64 de gris).
  const wall = b.dynamicRangeDb * (levelOfGrey(53 / 255) - 1);
  const samples = 1024,
    lines = tr.lines,
    sampleMm = b.depthMm / samples;
  const freq = CONVEX_C35_PROFILE.bEffectiveMHz;
  const t = Tissue.PleuralFluid;
  const anchor = { e: frame.elevation, p: frame.face, parity: 0 as const };
  const base = new Float32Array(lines * samples).fill(-70);
  const wet = new Uint8Array(lines * samples);
  const raw = contents.map(() => new Float32Array(2 * base.length));
  for (let l = 0; l < lines; l++) {
    // Centro del téxel de A0 y B, lineTheta(vUv.x).
    const theta = tr.halfSector * ((2 * (l + 0.5)) / lines - 1);
    const dir = lineDirection(frame, theta);
    const { pleuraMm: top, ribMm } = scanLine(v, theta);
    if (top === null) continue;
    let bottom = Infinity;
    for (let j = 0; j < samples; j++) {
      const r = (j + 0.5) * sampleMm;
      const i = j * lines + l;
      if (ribMm !== null && r >= ribMm) {
        if (r < ribMm + 1) base[i] = -6;
        continue;
      }
      if (r < top + 0.5) {
        base[i] = r < top - 0.5 ? wall : wall + 17;
        continue;
      }
      if (r < bottom) {
        const m = v.material(pointOnLine(frame, tr, theta, r));
        if (scene.classify(m, cal).tissue === t) {
          wet[i] = 1;
          const se = elevSigmaMm(r, tr.elevationFocusMm);
          const [a, im] = anchoredSliceField(m, 0.42, se, seed + t * TISSUE_SALT_STEP, anchor);
          const amp = TISSUES[t].backscatter;
          const transmission = 10 ** (-(segmentDb(Tissue.Muscle, top, freq) + segmentDb(t, r - top, freq)) / 20);
          for (const [k, c] of contents.entries()) {
            const [x, y] = pleuralFluidField(
              [a * amp, im * amp],
              m,
              dir,
              se,
              c,
              frame.elevation,
              instant.diaphragmCaudalMm,
              beat,
              seed,
              0.42,
            );
            raw[k][2 * i] = transmission * x;
            raw[k][2 * i + 1] = transmission * y;
          }
          continue;
        }
        bottom = r;
      }
      base[i] = r < bottom + 1 ? wall + 28 : wall;
    }
  }
  return raw.map((data) => {
    const env = filteredEnvelope(data, samples, lines, sampleMm, b.focusMm);
    const polar = polarFrame({ data: env, lines, samples }, b, {
      fMHz: freq,
      apexMm: tr.curvatureRadius,
      lineStepRad: (2 * tr.halfSector) / (lines - 1),
    });
    const level = Float32Array.from(polar.level, (x, i) => (wet[i] ? x : base[i]));
    return { ...polar, level };
  });
}

describe('El contenido del derrame en el plano central (113)', () => {
  it.each(['right-lat-bas', 'right-post-bas'])('224: el depósito de fibrina presenta zonas completas, parciales y ausentes en %s', (id) => {
    const scene = new AnatomyScene(caseById('patient-6').patient());
    const [septation] = fluidContent(scene.lungFill.fill, -1);
    const zone = protocolById('lus12').zones.find((z) => z.id === id)!;
    const center = zoneCenter(scene, zoneSpan(scene, zone));
    // Planos de control a 2 mm del centro, independientes de la malla de calibración (0 y ±3 mm).
    for (const offset of [-2, 2]) {
      const v = chestView(scene, { ...center, z: center.z + offset, lift: 0, rock: 0, yaw: 0, tilt: 0 }, END_EXPIRATION);
      let gaps = 0,
        edges = 0,
        full = 0;
      for (let l = 0; l < v.tr.lines; l += 2) {
        const theta = v.tr.halfSector * ((2 * (l + 0.5)) / v.tr.lines - 1);
        const { pleuraMm, ribMm } = scanLine(v, theta);
        if (pleuraMm === null) continue;
        for (let r = pleuraMm; r < Math.min(ribMm ?? Infinity, DEFAULT_BMODE.depthMm); r += 0.5) {
          const m = v.material(pointOnLine(v.contact.frame, v.tr, theta, r));
          if (scene.classify(m, v.instant).tissue !== Tissue.PleuralFluid) continue;
          const ref = fibrinAt(m, 1);
          if (Math.abs(ref.distance) >= ref.width) continue;
          const h = fibrinAt(m, septation);
          if (h.amount === 0) gaps++;
          else if (h.amount === 1) full++;
          else if (Math.abs(h.distance) < h.width) edges++;
        }
      }
      expect(gaps).toBeGreaterThan(0);
      expect(edges).toBeGreaterThan(0);
      expect(full).toBeGreaterThan(gaps + edges);
    }
  });

  it('el medidor separa el líquido limpio de los tabiques, solos o con ecos', () => {
    const scene = lesionScene(empyemaLesions(), 'sitting');
    const [septation, debris] = fluidContent(scene.lungFill.fill, -1);
    const contents = [
      [0, 0],
      [1, 0],
      [1, 1],
      [septation, 0],
      [septation, debris],
    ] as const;
    const clips = ['right-lat-bas', 'right-post-bas'].map((id) => {
      const zone = protocolById('lus12').zones.find((z) => z.id === id)!;
      const pose = { ...zoneCenter(scene, zoneSpan(scene, zone)), lift: 0, yaw: 0, rock: 0, tilt: 0 };
      const frames = [0, 4, 8, 12, 16].map((diaphragmCaudalMm, i) =>
        sections(chestView(scene, pose, { ...END_EXPIRATION, diaphragmCaudalMm }), i % 2, contents, 7).map(detectSolid),
      );
      return frames[0].map((_, k) => clipSolid(frames.map((f) => f[k])));
    });
    expect(clips.every((c) => c[0].septa === 0)).toBe(true);
    for (const k of [0, 1, 2, 3, 4]) {
      expect(clips.some((c) => c[k].effusion)).toBe(true);
      expect(clips.some((c) => c[k].complexEffusion)).toBe(k > 0);
      if (k === 1 || k === 3) expect(clips.some((c) => c[k].septa > 0 && c[k].complexEffusion)).toBe(true);
    }
  });

  it.each([
    [0.3, 0.2, 5],
    [0.3, 0.36, 6],
    [0.3, 0.84, 7],
    [0.7, 0.68, 7],
    [0.7, 0.84, 7],
  ])('D4 con tabiques en %s/%s (espacio %i) no da consolidación', (w, h, ics) => {
    const patient = caseById('patient-6').patient();
    const scene = new AnatomyScene(patient);
    // Misma rejilla longitudinal que spots en peorEspacio. Cada clip empieza en la misma fase para aislar la posición.
    const zone = protocolById('lus12').zones.find((z) => z.id === 'right-lat-bas')!;
    const span = zoneSpan(scene, zone);
    const theta = span.thetaMin + w * (span.thetaMax - span.thetaMin);
    const [top, bottom] = zoneHeights(scene, span, theta);
    const pose = { phi: spanPhi(span, theta), z: top + h * (bottom - top), lift: 0, yaw: 0, rock: 0, tilt: 0 };
    const place = locateProbe(scene, pose);
    expect(place.ics).toBe(ics);
    const content = fluidContent(scene.lungFill.fill, -1);
    const engine = new PhysiologyEngine(patient);
    for (let t = 0; t < 1.37; t += 1 / 60) engine.advanceRealTime(1 / 60);
    engine.advanceRealTime(0.5);
    const n = BREATH_CLIP.params.frames.value;
    const dt = engine.respiratory.breathSeconds(engine.sample.t) / n;
    const frames = Array.from({ length: n }, () => {
      engine.advanceRealTime(dt);
      const { resp, cardiacEjection } = engine.sample;
      const [f] = sections(chestView(scene, pose, resp), cardiacEjection, [content], (patient.seed % 1000) / 7);
      const solid = detectSolid(f);
      return { solid, b: detectBLines(f, solid.surfaceMm) };
    });
    const o = observeAt(place, {
      solid: clipSolid(frames.map((f) => f.solid)),
      clip: clipBLines(
        frames.map((f) => f.b),
        true,
      ),
    });
    expect(o.consolidation).toBe(false);
    expect(frames.some((f) => f.solid.consolidation)).toBe(false);
    if (siteReadable(o)) expect(siteScore(o)).toBeLessThanOrEqual(1);
  });
});
