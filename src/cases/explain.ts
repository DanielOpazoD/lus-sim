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
    pneumothorax: 'La pleura no se deslizaría y no habría ninguna línea B en ese lado. Aquí se desliza en todas las zonas.',
    empyema: 'Habría líquido con tabiques o ecos en una base, y fiebre. Aquí el pulmón toca la pared.',
  },
  'patient-2': {
    normal: 'Tres o más líneas B por espacio, en varias zonas de los dos lados, no son normales.',
    pneumonia: 'Suele ser un foco en un lado, con pulmón sano alrededor. Aquí las líneas B están en los dos lados y no hay consolidación.',
    fibrosis:
      'También da líneas B en las dos bases, pero nacen de una línea pleural rota. Aquí la pleura es fina y continua, y el cuadro lleva días.',
    effusion:
      'El líquido solo no da líneas B en los dos pulmones. Si ves una banda negra en las bases, acompaña a lo que las causa: no las explica.',
    atelectasis: 'Daría pulmón sin aire en una zona. Aquí hay líneas B: el pulmón conserva aire.',
    pneumothorax: 'Con aire delante del pulmón no se ven líneas B. Donde hay una sola, ahí no hay neumotórax.',
    empyema: 'Daría fiebre y un líquido con tabiques o ecos, en un lado. Aquí el líquido es negro y está en los dos.',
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
    pneumothorax:
      'El dolor brusco lo hace pensar, pero la pleura se desliza en las zonas de delante. Y bajo el aire no se vería el pulmón gris de la base.',
    empyema: 'Puede venir después: si la fiebre no cede, hay que volver a mirar. Aquí no se ve líquido entre la pared y el pulmón.',
  },
  'patient-4': {
    normal: 'Hay líneas B en los dos lados, juntas en las bases, y la línea pleural se rompe a trechos.',
    edema:
      'Es el error que ya cometieron con él. Da líneas B parecidas, pero con pleura fina y continua, y mejora en horas o días al tratar el corazón. ' +
      'Contar líneas B no los separa: mira la pleura.',
    pneumonia: 'Sería un foco reciente, con fiebre. Aquí son los dos lados, sin fiebre y desde hace año y medio.',
    effusion: 'No hay ninguna banda negra entre la pared y el pulmón.',
    atelectasis: 'Daría un bloque de pulmón sin aire en un lado. Aquí hay líneas B: el pulmón conserva aire.',
    pneumothorax: 'La fibrosis lo favorece, pero aquí la pleura se desliza y hay líneas B, que lo descartan donde se ven.',
    empyema: 'No hay líquido ni fiebre: lleva año y medio y es de los dos lados.',
  },
  'patient-5': {
    normal:
      'Las líneas A engañan: están en el pulmón sano y también cuando hay aire delante. Lo que falta es el deslizamiento, por delante y a la derecha.',
    edema: 'Llenaría de líneas B los dos lados. Aquí no hay ninguna.',
    pneumonia: 'Daría fiebre y un foco: pulmón sin aire o líneas B. Aquí no hay ni una cosa ni la otra.',
    fibrosis: 'Lleva meses, es de los dos lados y da líneas B bajo una pleura rota.',
    empyema: 'El líquido se junta atrás y abajo, no por delante, y daría fiebre.',
    effusion:
      'Habría una banda negra en la base. Lo que separa aquí las pleuras es aire, y el aire no se ve: solo se nota porque nada se mueve detrás.',
    atelectasis: 'Daría pulmón sin aire. También quita el deslizamiento, pero entonces se ve el pulso pulmonar y no hay punto pulmonar.',
  },
  'patient-6': {
    normal: 'En la base derecha hay líquido, de lado y por detrás. Por delante todo es normal.',
    edema: 'Su líquido es negro, suele estar en los dos lados y lo acompañan líneas B. Aquí es de un lado y lleva tabiques.',
    pneumonia:
      'Fue el comienzo, pero no explica que siga la fiebre con el tratamiento correcto. Eso lo explica el líquido, que hay que sacar: quedarse en «neumonía» lo retrasa.',
    fibrosis: 'No da fiebre ni líquido, y es de los dos lados.',
    pneumothorax: 'Donde hay líquido se ve algo detrás de la pared: con aire no se vería nada. Y por delante la pleura se desliza.',
    effusion: 'Un derrame simple es negro del todo. Este lleva tabiques y ecos finos: es un exudado, y no se trata igual.',
    atelectasis:
      'El pulmón de debajo del líquido ha perdido el aire, sí, pero porque el derrame lo comprime: es la consecuencia, no la causa.',
  },
};
