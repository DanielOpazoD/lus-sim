import type { FrameInputs } from '../ultrasound/renderer';
import type { Simulator } from './simulator';

/**
 * Banco de la mirada central. Repetir desde el medio hasta la recepción con la transmisión ya calculada.
 * Un segundo render avanzaría la sal del ruido y el ancla del moteado, aun con el reloj detenido.
 * No ejecutar composición, presentación ni escritura del cine. El llamador acaba de dibujar el cuadro.
 */
export function replayInterfaces(sim: Simulator) {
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
  const original = r['ifaceUniforms'];
  const read = () => r['readRgba'](r['tRaw'], 0);
  const reference = read();
  const envelope = r.readEnvelope();
  function repeat(amplitudes: Float32Array, receive: boolean) {
    r['ifaceUniforms'] = amplitudes;
    passes.mediumCore(inputs);
    passes.mediumSides(inputs);
    passes.rawField(inputs);
    if (receive) {
      passes.axial(inputs);
      passes.lateral(inputs);
    }
  }
  // uIface = (amplitud, rugosidad, lóbulo, bilateralidad). Solo se interviene la primera componente.
  const scaled = (factor: number) => original.map((a, i) => (i % 4 === 0 ? a * factor : a));
  let result;
  try {
    repeat(scaled(0.5), false);
    const half = read();
    repeat(scaled(0), true);
    result = { reference, half, muted: read(), envelope: r.readEnvelope() };
  } finally {
    repeat(original, true);
  }
  const restored = read(),
    received = r.readEnvelope();
  if (!reference.every((v, i) => v === restored[i]) || !envelope.data.every((v, i) => v === received.data[i]))
    throw new Error('La repetición no reproduce el campo o la envolvente original');
  // Las dos ventanas pueden carecer de caras. En el cuadro de control completo sí debe haber respuesta.
  if (!reference.some((v, i) => v !== result.muted[i] && v !== result.half[i] && result.half[i] !== result.muted[i]))
    throw new Error('Sin respuesta a la intervención de interfaces en el cuadro de control');
  return result;
}
