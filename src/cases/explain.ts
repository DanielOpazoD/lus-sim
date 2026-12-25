/**
 * Por qué no cada opción de «Concluir», por paciente: lo que en este caso la descarta. La correcta no lleva texto (la explica
 * `answer`). Se lee después de responder: aquí sí se nombra la enfermedad.
 */
export const EXPLAIN: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'patient-1': {
    edema: 'Daría tres o más líneas B por espacio en varias zonas de los dos lados. Aquí hay líneas A.',
    pneumonia:
      'Se vería un foco: líneas B agrupadas o pulmón sin aire. Aquí ninguna zona cambia. Una ecografía normal no la descarta del todo.',
    fibrosis: 'La línea pleural sería irregular y habría líneas B en las bases. Aquí es fina y continua.',
    effusion: 'Habría una banda negra entre la pared y el pulmón en las bases. Aquí el pulmón toca la pared.',
    atelectasis: 'Habría pulmón sin aire en una base. Aquí todo el pulmón tiene aire.',
  },
  'patient-2': {
    normal: 'Tres o más líneas B por espacio, en varias zonas de los dos lados, no son normales.',
    pneumonia: 'Suele ser un foco en un lado, con pulmón sano alrededor. Aquí las líneas B están en los dos lados y no hay consolidación.',
    fibrosis:
      'También da líneas B en las dos bases, pero nacen de una línea pleural rota. Aquí la pleura es fina y continua, y el cuadro lleva días.',
    effusion:
      'El líquido solo no da líneas B en los dos pulmones. Si ves una banda negra en las bases, acompaña a lo que las causa: no las explica.',
    atelectasis: 'Daría pulmón sin aire en una zona. Aquí hay líneas B: el pulmón conserva aire.',
  },
  'patient-3': {
    normal:
      'En la base derecha hay pulmón sin aire, de lado y por detrás. Por delante es casi normal: por eso hay que mirar el costado y la espalda.',
    edema: 'Llena los dos pulmones de líneas B, más en las bases. Aquí el lado izquierdo es normal y la lesión es un foco.',
    fibrosis: 'Lleva meses, es de los dos lados y rompe la línea pleural. No da un bloque de pulmón sin aire ni fiebre brusca.',
    effusion: 'El líquido es negro y no lleva aire dentro. Aquí se ve tejido gris con los bronquios dibujados por su aire.',
    atelectasis:
      'También es pulmón sin aire, y la imagen sola no siempre las separa. Ver aire en los bronquios no la descarta: si está quieto, puede ' +
      'ser cualquiera de las dos; si avanza al inspirar, apunta a neumonía. Aquí la fiebre y el escalofrío apuntan a infección.',
  },
  'patient-4': {
    normal: 'Hay líneas B en los dos lados, juntas en las bases, y la línea pleural se rompe a trechos.',
    edema:
      'Es el error que ya cometieron con él. Da líneas B parecidas, pero con pleura fina y continua, y mejora en horas o días al tratar el corazón. ' +
      'Contar líneas B no los separa: mira la pleura.',
    pneumonia: 'Sería un foco reciente, con fiebre. Aquí son los dos lados, sin fiebre y desde hace año y medio.',
    effusion: 'No hay ninguna banda negra entre la pared y el pulmón.',
    atelectasis: 'Daría un bloque de pulmón sin aire en un lado. Aquí hay líneas B: el pulmón conserva aire.',
  },
};
