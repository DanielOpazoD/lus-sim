import { Tissue } from '../anatomy/tissues';
import type { FrameInputs } from '../ultrasound/renderer';
import type { Simulator } from './simulator';

/**
 * Banco de la mirada central. Repetir desde el medio o desde B con la transmisión ya calculada.
 * Un segundo render avanzaría la sal del ruido y el ancla del moteado, aun con el reloj detenido.
 * No ejecutar composición, presentación ni escritura del cine. El llamador acaba de dibujar el cuadro.
 */
function replay<T>(
  sim: Simulator,
  medium: boolean,
  experiment: (repeat: (receive?: boolean) => void, read: () => Float32Array, reference: Float32Array, initial: Float32Array) => T,
) {
  const r = sim.renderer;
  if (sim.frozen || r.compoundState().active || !r.liveAcquisition) throw new Error('Se requiere un cuadro vivo sin composición');
  const inputs: FrameInputs = {
    ...sim.displayedAcquisition,
    bmode: sim.bmode,
    transducer: sim.transducer,
    seed: sim.patient.seed,
    compression: sim.contact,
  };
  const passes = r['passes'];
  const mode = r['replicaMode'];
  const wall = r['receiveWall'];
  const phase = r['mirrorPhase'];
  const original = r['ifaceUniforms'];
  const parts = r['seriesParts'];
  const read = () => r['readRgba'](r['tRaw'], 0);
  const reference = read();
  const envelope = r.readEnvelope();
  function repeat(receive = true) {
    if (medium) {
      passes.mediumCore(inputs);
      passes.mediumSides(inputs);
    }
    passes.rawField(inputs);
    if (receive) {
      passes.axial(inputs);
      passes.lateral(inputs);
    }
  }
  let result;
  try {
    result = experiment(repeat, read, reference, envelope.data);
  } finally {
    r['replicaMode'] = mode;
    r['receiveWall'] = wall;
    r['mirrorPhase'] = phase;
    r['ifaceUniforms'] = original;
    r['seriesParts'] = parts;
    repeat();
  }
  const restored = read(),
    received = r.readEnvelope();
  if (!reference.every((v, i) => v === restored[i]) || !envelope.data.every((v, i) => v === received.data[i]))
    throw new Error('La repetición no reproduce el campo o la envolvente original');
  return result;
}

export function replayInterfaces(sim: Simulator) {
  const r = sim.renderer;
  // uIface = (amplitud, rugosidad, lóbulo, bilateralidad). Solo se interviene la primera componente.
  const original = r['ifaceUniforms'];
  const scaled = (factor: number) => original.map((a, i) => (i % 4 === 0 ? a * factor : a));
  return replay(sim, true, (repeat, read, reference) => {
    // Control liso solo para el retorno del tejido. No se modifica la rugosidad del eco directo.
    const phase = r['mirrorPhase'];
    r['mirrorPhase'] = 0;
    repeat();
    const smooth = { field: read(), envelope: r.readEnvelope() };
    r['mirrorPhase'] = phase;
    r['ifaceUniforms'] = scaled(0.5);
    repeat(false);
    const half = read();
    r['ifaceUniforms'] = scaled(0);
    repeat();
    const muted = read();
    // Las dos ventanas pueden carecer de caras. En el cuadro de control completo sí debe haber respuesta.
    if (!reference.some((v, i) => v !== muted[i] && v !== half[i] && half[i] !== muted[i]))
      throw new Error('Sin respuesta a la intervención de interfaces en el cuadro de control');
    return { reference, smooth, half, muted, envelope: r.readEnvelope() };
  });
}

/** Retirar por separado la serie de la pleura (incluida la línea pleural) y ambas copias de la pared.
 * La componente del deslizamiento conserva su valor. El medio no depende de uSeriesParts. */
export function replaySeries(sim: Simulator) {
  const r = sim.renderer;
  const [mirror, direct, slide, pleura] = r['seriesParts'];
  return replay(sim, false, (repeat, _read, _reference, initial) => {
    r['seriesParts'] = [mirror, direct, slide, 0];
    repeat();
    const withoutPleura = r.readEnvelope().data;
    r['seriesParts'] = [0, 0, slide, pleura];
    repeat();
    const withoutWall = r.readEnvelope().data;
    // Restituir la pared de B y aislar solo los órdenes k > 1. El primer eco no cambia.
    r['seriesParts'] = [mirror, direct, slide, pleura];
    r['replicaMode'] = 'unprojected';
    repeat();
    const withoutProjection = r.readEnvelope().data;
    r['replicaMode'] = 'off';
    repeat();
    const withoutReplicas = r.readEnvelope().data;
    // C añade copias de ecos intensos próximos a la pared a W y 2W. Ensayo factorial
    // porque la compuerta y el módulo de la envolvente no son lineales.
    r['receiveWall'] = false;
    repeat();
    const withoutBoth = r.readEnvelope().data;
    r['replicaMode'] = 'projected';
    repeat();
    const withoutReceiverWall = r.readEnvelope().data;
    // Control de intervención en toda la envolvente. Un máximo particular puede quedar intacto.
    if (!initial.some((x, i) => x !== withoutReceiverWall[i]) || !withoutReplicas.some((x, i) => x !== withoutBoth[i]))
      throw new Error('Sin respuesta al retirar las reverberaciones de recepción en el cuadro de control');
    return { withoutPleura, withoutWall, withoutProjection, withoutReplicas, withoutBoth, withoutReceiverWall };
  });
}

/** 219. Solo banco. La geometría y la máscara corresponden al mismo cuadro que el campo. */
export function replaySpleen(sim: Simulator, selected: (u: number, r: number) => boolean) {
  const r = sim.renderer;
  const { width, height } = r['tRaw'];
  return replay(sim, true, (repeat, read, reference) => {
    const prior = r['back'];
    try {
      r['back'] = prior.slice();
      r['back'][Tissue.Spleen] = 0;
      repeat(false);
      const muted = read();
      let samples = 0,
        lines = 0,
        energy = 0;
      for (let u = 0; u < width; u++) {
        let changed = false;
        for (let k = 0; k < height; k++) {
          if (!selected(u, ((k + 0.5) * sim.bmode.depthMm) / height)) continue;
          const i = 4 * (k * width + u);
          const delta = (muted[i] - reference[i]) ** 2 + (muted[i + 1] - reference[i + 1]) ** 2;
          energy += delta;
          samples++;
          if (delta > 0) changed = true;
        }
        if (changed) lines++;
      }
      if (!Number.isFinite(energy)) throw new Error('Campo esplénico no finito');
      return { lines, samples, energy };
    } finally {
      r['back'] = prior;
    }
  });
}
