// @tier heavy
import { describe, expect, it } from 'vitest';
import { AnatomyScene } from '../anatomy/scene';
import { observeAt } from '../app/heartFailure';
import { locateProbe, spanPhi, zoneHeights, zoneSpan } from '../app/probeLocation';
import { caseById } from '../cases';
import { protocolById, siteReadable, siteScore } from '../lus/protocols';
import { clipBLines, detectBLines } from '../measure/bLines';
import { BREATH_CLIP } from '../measure/breathClip';
import { clipSolid, detectSolid } from '../measure/lungSolid';
import { PhysiologyEngine } from '../physiology/engine';
import { polarFrame } from '../app/bLineClip';
import { Interface } from '../anatomy/interfaces';
import { acinarAt, airlessField } from '../anatomy/organs/acinarAir';
import { bronchogramAt } from '../anatomy/organs/bronchogram';
import { lungFillAt, lungMapZ } from '../anatomy/organs/lungFill';
import { fluidContent } from '../anatomy/organs/pleuralFibrin';
import { wallArc } from '../anatomy/organs/wall';
import { Tissue, TISSUES } from '../anatomy/tissues';
import { dot, type Vec3 } from '../core/vec3';
import { lineDirection, pointOnLine } from '../probe/probe';
import { apertureTransmission } from '../ultrasound/aperture';
import { CONVEX_BEAM } from '../ultrasound/beamModel';
import { levelOfGrey } from '../ultrasound/greyMap';
import { faceDelta, interfaceEchoField } from '../ultrasound/interfaceEcho';
import { shardLight, surfaceGains } from '../ultrasound/lungSurface';
import { elevSigmaMm, pleuraPulseEcho } from '../ultrasound/pleura';
import { pleuralFluidField } from '../ultrasound/pleuralFluid';
import { COARSE_DEPTH, DEFAULT_BMODE } from '../ultrasound/renderer';
import { anchoredClumpGain, anchoredSliceField, heterogeneityDb, TISSUE_SALT_STEP } from '../ultrasound/speckleField';
import { CONVEX_C35_PROFILE } from '../ultrasound/transducerProfile';
import { segmentDb } from '../ultrasound/transmission';
import { chestView, scanLine, type ChestView } from './support/chestView';
import { filteredEnvelope, K0 } from './support/interfaceTwin';

/**
 * Decisión 116. A diferencia del control de contenido de effusionTwin, aquí se sigue el haz tras el líquido para
 * reconstruir también el tejido, sus inclusiones y su borde profundo. Solo se entrega al medidor la señal polar.
 * Plano central con apertura, sin ruido del receptor ni los demás planos de elevación. Se fijan la pared, la línea
 * parietal y el fondo tras el aire como en los cuadros sintéticos. No reproduce las reverberaciones ni sustituye al banco GPU.
 */
function pleuralSection(v: ChestView, beat: number, seed: number) {
  const { scene, tr, instant } = v;
  const cal = { ...instant, beat };
  const caudal = instant.diaphragmCaudalMm;
  const fill = scene.lungFill.fill;
  const content = fluidContent(fill, -1);
  const frame = v.contact.frame;
  const b = DEFAULT_BMODE;
  const wall = b.dynamicRangeDb * (levelOfGrey(53 / 255) - 1);
  const lines = tr.lines,
    samples = 1024,
    sampleMm = b.depthMm / samples;
  const step = b.depthMm / COARSE_DEPTH;
  const freq = CONVEX_C35_PROFILE.bEffectiveMHz;
  const anchor = { e: frame.elevation, p: frame.face, parity: 0 as const };
  const raw = new Float32Array(2 * lines * samples);
  const base = new Float32Array(lines * samples).fill(-70);
  const geom = { ...tr, ...CONVEX_BEAM };
  const scans = Array.from({ length: lines }, (_, l) => scanLine(v, tr.halfSector * ((2 * (l + 0.5)) / lines - 1)));
  const loss = new Float32Array(lines * COARSE_DEPTH);
  const obstacle = scans.map(({ ribMm }) => ribMm ?? Infinity);
  const lung = (m: Vec3): Vec3 => [m[0], m[1], lungMapZ(m, scene.lungGlideMm(m, caudal), scene.insideWallMm(m))];
  for (const [l, { theta, pleuraMm: top, ribMm }] of scans.entries()) {
    if (top === null) continue;
    const dir = lineDirection(frame, theta);
    const material = (r: number) => v.material(pointOnLine(frame, tr, theta, r));
    // Marcha gruesa de la transmisión, incluida la fracción acinar de aire.
    let db = 0;
    for (let k = 0; k < COARSE_DEPTH; k++) {
      const r = (k + 0.5) * step;
      if (ribMm !== null && r >= ribMm) break;
      const m = material(r);
      const t = r < top ? Tissue.Muscle : scene.classify(m, cal).tissue;
      if (t === Tissue.Lung) obstacle[l] = Math.min(r, obstacle[l]);
      const gas = t === Tissue.AirlessLung ? acinarAt(fill, lung(m), wallArc(m, scene.torso), dir, frame.elevation, step)[2] : 0;
      db += segmentDb(t, step - gas, freq) + segmentDb(Tissue.Lung, gas, freq);
      loss[k * lines + l] = 10 ** (-db / 40);
    }
    // Campo complejo del corte fino hasta la primera superficie de pulmón aireado.
    let prev = Tissue.Muscle;
    let last = samples;
    for (let s = 0; s < samples; s++) {
      const i = s * lines + l;
      const r = (s + 0.5) * sampleMm;
      if (ribMm !== null && r >= ribMm) {
        if (r < ribMm + 1) base[i] = -6;
        continue;
      }
      if (r < top + 0.5) {
        base[i] = r < top - 0.5 ? wall : wall + 17;
        continue;
      }
      const m = material(r);
      const c = scene.classify(m, cal);
      const t = c.tissue;
      if (t === Tissue.Lung) {
        const kind = prev === Tissue.AirlessLung ? 1 : prev === Tissue.PleuralFluid ? 2 : 3;
        const u = wallArc(m, scene.torso),
          z = lung(m)[2];
        const glow = lungFillAt(fill, u, z)[1] * shardLight(u, z, scene.insideWallMm(m));
        const gain = surfaceGains(kind, glow, 0);
        for (let j = s; j < samples; j++) base[j * lines + l] = wall - 8;
        if (kind === 3) for (let j = s - 8; j < s + 4; j++) base[j * lines + l] = wall + 35;
        else
          for (let j = s - 16; j < s + 16 && j < samples; j++) {
            raw[2 * (j * lines + l)] += gain.line * pleuraPulseEcho(1, (s - j) * sampleMm, K0, r, 1, kind);
            base[j * lines + l] = NaN;
          }
        last = s;
        break;
      }
      prev = t;
      const se = elevSigmaMm(r, tr.elevationFocusMm);
      const q = t === Tissue.AirlessLung ? lung(m) : m;
      const salt = t * TISSUE_SALT_STEP;
      const [x, y] = anchoredSliceField(q, 0.42, se, seed + salt, anchor);
      const het = t === Tissue.AirlessLung || t === Tissue.Liver ? 10 ** (heterogeneityDb(q, seed) / 20) : 1;
      const amp =
        het * TISSUES[t].backscatter * anchoredClumpGain(m, se, TISSUES[t].speckleClump ?? 0, seed, salt, { a: anchor, b: anchor, w: 1 });
      let field: readonly [number, number] = [amp * x, amp * y];
      if (t === Tissue.PleuralFluid) field = pleuralFluidField(field, m, dir, se, content, frame.elevation, caudal, beat, seed, 0.42);
      if (t === Tissue.AirlessLung) {
        const u = wallArc(m, scene.torso);
        const br = bronchogramAt(fill, q, u, dir, frame.elevation, caudal);
        field = airlessField(field, br, acinarAt(fill, q, u, dir, frame.elevation));
      }
      let echo = 0;
      if (c.interface !== Interface.None && c.interfaceDistance < 1.5) {
        const g = scene.faceGradient(m, cal);
        if (g) {
          const cos = Math.abs(dot(dir, g.normal));
          echo = interfaceEchoField(c.interface, cos, 1, faceDelta(c.interfaceDistance, g.norm, cos), K0);
        }
      }
      raw[2 * i] = field[0] + echo;
      raw[2 * i + 1] = field[1];
      base[i] = NaN;
    }
    if (last < samples) obstacle[l] = Math.min(obstacle[l], last * sampleMm);
  }
  // Apertura y transmisión interpolada antes de las pasadas C y D.
  const trm = new Float32Array(loss.length);
  for (let k = 0; k < COARSE_DEPTH; k++) {
    const oneWay = (l: number) => loss[k * lines + l];
    for (let l = 0; l < lines; l++) trm[k * lines + l] = apertureTransmission(geom, l, (k + 0.5) * step, oneWay, (l) => obstacle[l]);
  }
  for (let i = 0; i < base.length; i++) {
    const l = i % lines;
    const r = (Math.floor(i / lines) + 0.5) * sampleMm;
    const k = Math.max(0, Math.floor(r / step - 0.5));
    const a = r / step - 0.5 - k;
    const trans = trm[k * lines + l] * (1 - a) + trm[Math.min(COARSE_DEPTH - 1, k + 1) * lines + l] * a;
    raw[2 * i] *= trans;
    raw[2 * i + 1] *= trans;
  }
  const data = filteredEnvelope(raw, samples, lines, sampleMm, b.focusMm);
  const polar = polarFrame({ data, lines, samples }, b, {
    fMHz: freq,
    apexMm: tr.curvatureRadius,
    lineStepRad: (2 * tr.halfSector) / (lines - 1),
  });
  const level = Float32Array.from(polar.level, (x, i) => (Number.isNaN(base[i]) ? x : base[i]));
  return { ...polar, level };
}

/** Misma rejilla longitudinal de peorEspacio. Se fija la fase inicial para poder comparar los cortes uno a uno. */
function measure(id: string, zoneId: string, w: number, h: number, ics: number) {
  const patient = { ...caseById(id).patient(), position: 'sitting' as const };
  const scene = new AnatomyScene(patient);
  const zone = protocolById('lus12').zones.find((z) => z.id === zoneId)!;
  const span = zoneSpan(scene, zone);
  const theta = span.thetaMin + w * (span.thetaMax - span.thetaMin);
  const [top, bottom] = zoneHeights(scene, span, theta);
  const pose = { phi: spanPhi(span, theta), z: top + h * (bottom - top), lift: 0, yaw: 0, rock: 0, tilt: 0 };
  const place = locateProbe(scene, pose);
  expect(place.ics).toBe(ics);
  const engine = new PhysiologyEngine(patient);
  for (let t = 0; t < 1.37; t += 1 / 60) engine.advanceRealTime(1 / 60);
  engine.advanceRealTime(0.5);
  const n = BREATH_CLIP.params.frames.value;
  const dt = engine.respiratory.breathSeconds(engine.sample.t) / n;
  const frames = Array.from({ length: n }, () => {
    engine.advanceRealTime(dt);
    const { resp, cardiacEjection } = engine.sample;
    const f = pleuralSection(chestView(scene, pose, resp), cardiacEjection, (patient.seed % 1000) / 7);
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
  return { o, frames };
}

describe('Tejido tras el derrame, una respiración por sitio del banco (116)', () => {
  it.each([
    [0.3, 0.2, 5],
    [0.3, 0.36, 6],
    [0.3, 0.84, 7],
    [0.7, 0.68, 7],
    [0.7, 0.84, 7],
  ])('la fibrina de D4 en %s/%s (espacio %i) no da consolidación sostenida', (w, h, ics) => {
    const { o } = measure('patient-6', 'right-lat-bas', w, h, ics);
    expect(o.consolidation).toBe(false);
    // En los dos sitios superiores sí hay pulmón que puntuar. Una base sin ventana no se toma por grado cero.
    if (ics < 7) expect(siteReadable(o)).toBe(true);
    if (siteReadable(o)) expect(siteScore(o)).toBeLessThanOrEqual(1);
  });

  it('D5 en 0.5/0.96 conserva el tejido con aire tras el derrame', () => {
    const { o, frames } = measure('patient-6', 'right-post-sup', 0.5, 0.96, 6);
    expect(o).toMatchObject({ effusion: true, consolidation: true });
    expect(frames.some(({ solid }) => solid.consolidation && solid.inclusions > 0)).toBe(true);
    expect(siteScore(o)).toBe(3);
  });

  it('D6 en 0.92/0.2 reconoce también la lengua rodeada de líquido sin exigir un broncograma', () => {
    const { o, frames } = measure('patient-6', 'right-post-bas', 0.92, 0.2, 7);
    expect(o).toMatchObject({ effusion: true, consolidation: true });
    expect(frames.some(({ solid }) => solid.consolidation && !solid.inclusions)).toBe(true);
    expect(siteScore(o)).toBe(3);
  });

  it('la neumonía del paciente 3 en la misma posición de D5 conserva el grado 3', () => {
    const { o } = measure('patient-3', 'right-post-sup', 0.5, 0.96, 6);
    expect(o).toMatchObject({ effusion: false, consolidation: true });
    expect(siteScore(o)).toBe(3);
  });
});
