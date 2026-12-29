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
  experiment: (repeat: (receive?: boolean) => void, read: () => Float32Array, reference: Float32Array) => T,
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
    result = experiment(repeat, read, reference);
  } finally {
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
  return replay(sim, false, (repeat) => {
    r['seriesParts'] = [mirror, direct, slide, 0];
    repeat();
    const withoutPleura = r.readEnvelope().data;
    r['seriesParts'] = [0, 0, slide, pleura];
    repeat();
    const withoutWall = r.readEnvelope().data;
    return { withoutPleura, withoutWall };
  });
}
