import { BASELINE_INSTANT } from '../../anatomy/scene';
import { probeCenterContent, type CenterContent } from '../../app/coverage';
import type { ZoneOffset } from '../../app/probeLocation';
import type { Simulator } from '../../app/simulator';
import { RespiratoryModel, type RespiratorySample } from '../../physiology/respiratory';

export type WindowCenter = Pick<CenterContent, 'content' | 'pleuraMm'> & {
  /** La pleura solo llega al centro al inspirar: la ventana está en el borde del pulmón. */
  inspiration?: boolean;
};

/** Lo que hay en el centro del haz, con la respiración de la imagen: quieta, la suya; respirando, los dos extremos del ciclo. */
export function windowCenter(sim: Pick<Simulator, 'scene' | 'transducer' | 'patient' | 'frozen' | 'displayedAcquisition'>): WindowCenter {
  const { pose, sample } = sim.displayedAcquisition;
  const at = (resp: RespiratorySample) =>
    probeCenterContent(sim.scene, pose, sim.transducer, { ...BASELINE_INSTANT, diaphragmCaudalMm: resp.diaphragmCaudalMm }, resp);
  if (sim.frozen || sim.patient.respiratoryPattern.startsWith('apnea')) return at(sample.resp);
  const breath = new RespiratoryModel(sim.patient);
  const expired = at(breath.sample(0));
  if (expired.pleuraMm !== null || expired.content === 'bone') return expired;
  // el volumen es máximo al 40 % del ciclo
  const inspired = at(breath.sample((0.4 * 60) / sim.patient.respiratoryRateMin));
  return inspired.pleuraMm === null ? expired : { ...inspired, inspiration: true };
}

/**
 * La ventana en palabras (decisión 56): el contacto y lo que hay en el centro del haz; la orientación la da la esfera del giro. Dice cómo está
 * puesta la sonda, no qué se ve: un órgano en el centro queda en «sin pleura en el centro», y reconocerlo es tarea del alumno.
 */
export function windowLabel(contact: readonly number[], center: WindowCenter): string {
  const touching = contact.filter((c) => c >= 0.5).length / contact.length;
  if (touching === 0) return 'Sin contacto';
  const contactText = touching >= 0.95 ? 'Contacto completo' : 'Contacto parcial';
  const centerText =
    center.content === 'bone'
      ? 'hueso en el centro'
      : center.pleuraMm !== null
        ? `pleura a ${(center.pleuraMm / 10).toFixed(1).replace('.', ',')} cm${center.inspiration ? ' en inspiración' : ''}`
        : 'sin pleura en el centro';
  return `${contactText} · ${centerText}`;
}

/** Cómo llegar a la zona propuesta, en pocas palabras: «5 cm dorsal y 1 cm caudal». El camino mayor, primero. */
export function wayText({ dorsalMm, cranialMm }: ZoneOffset): string {
  const cm = (mm: number) => (Math.abs(mm) < 10 ? '1 cm' : `${Math.round(Math.abs(mm) / 10)} cm`);
  const steps: [number, string][] = [
    [dorsalMm, dorsalMm > 0 ? 'dorsal' : 'ventral'],
    [cranialMm, cranialMm > 0 ? 'craneal' : 'caudal'],
  ];
  const parts = steps.filter(([mm]) => Math.abs(mm) >= 3).sort(([a], [b]) => Math.abs(b) - Math.abs(a));
  return parts.map(([mm, where]) => `${cm(mm)} ${where}`).join(' y ') || 'en el borde';
}
