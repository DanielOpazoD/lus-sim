import type { CenterContent } from '../../app/coverage';

/**
 * La ventana en palabras (decisión 56): el contacto, lo que hay en el centro del haz y la orientación. Dice cómo está puesta la sonda,
 * no qué se ve: un órgano en el centro queda en «sin pleura en el centro», y reconocerlo es tarea del alumno.
 */
export function windowLabel(contact: readonly number[], center: Pick<CenterContent, 'content' | 'pleuraMm'>, yaw: number): string {
  const touching = contact.filter((c) => c >= 0.5).length / contact.length;
  const contactText = touching >= 0.95 ? 'Contacto completo' : touching > 0 ? 'Contacto parcial' : 'Sin contacto';
  const centerText =
    center.content === 'bone'
      ? 'hueso en el centro'
      : center.pleuraMm !== null
        ? `pleura a ${(center.pleuraMm / 10).toFixed(1).replace('.', ',')} cm`
        : 'sin pleura en el centro';
  // ángulo del marcador con el eje del cuerpo, de 0 a 90°
  const deg = Math.abs((Math.atan2(Math.abs(Math.sin(yaw)), Math.abs(Math.cos(yaw))) * 180) / Math.PI);
  const orientation = deg <= 20 ? 'longitudinal' : deg >= 70 ? 'transversal' : 'oblicua';
  return `${contactText} · ${touching > 0 ? `${centerText} · ` : ''}${orientation}`;
}
