/**
 * Por qué no cada opción de «Concluir», por paciente: lo que en este caso la descarta. La correcta no lleva texto (la explica
 * `answer`). Se lee después de responder: aquí sí se nombra la enfermedad.
 */
export const EXPLAIN: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'patient-1': {
    edema: 'Cursaría con tres o más líneas B por espacio en varias zonas de ambos hemitórax. Aquí predominan las líneas A.',
    pneumonia:
      'Mostraría una lesión focal: líneas B agrupadas o consolidación. Aquí ninguna zona está afectada. Una ecografía normal no la descarta por completo.',
    fibrosis: 'La línea pleural sería irregular, con líneas B de predominio basal. Aquí es fina y continua.',
    effusion: 'Mostraría una colección anecoica entre ambas hojas pleurales en las bases. Aquí el pulmón está en contacto con la pared.',
    atelectasis: 'Mostraría consolidación basal. Aquí todo el parénquima conserva la aireación.',
    pneumothorax:
      'Cursaría con abolición del deslizamiento y ausencia de líneas B en ese hemitórax. Aquí el deslizamiento está presente en todas las zonas.',
    empyema: 'Cursaría con fiebre y un derrame tabicado o con ecos internos. Aquí no hay derrame pleural.',
    ards: 'Cursaría con hipoxemia grave, líneas B bilaterales y deslizamiento pleural reducido o abolido. Aquí no hay ninguno de esos hallazgos.',
  },
  'patient-2': {
    normal: 'Tres o más líneas B por espacio en varias zonas de ambos hemitórax constituyen un patrón patológico.',
    pneumonia: 'Suele ser focal y unilateral, con parénquima normal alrededor. Aquí las líneas B son bilaterales y no hay consolidación.',
    fibrosis:
      'También cursa con líneas B basales bilaterales, pero con línea pleural irregular y fragmentada. Aquí es fina y continua, y la evolución es de días.',
    effusion:
      'El derrame aislado no produce líneas B bilaterales. Si se observa en las bases, es consecuencia de la insuficiencia cardiaca, no la causa del patrón.',
    atelectasis: 'Mostraría consolidación en una zona. Aquí hay líneas B: el parénquima conserva parte de la aireación.',
    pneumothorax: 'El aire pleural impide ver líneas B: una sola descarta el neumotórax en ese punto.',
    empyema: 'Cursaría con fiebre y un derrame unilateral, tabicado o con ecos internos. Aquí el derrame es anecoico y bilateral.',
    ards:
      'También cursa con líneas B bilaterales, pero de distribución parcheada, con deslizamiento reducido o línea pleural irregular y consolidación ' +
      'posterior. Aquí la línea pleural es fina, el deslizamiento está conservado y hay una causa cardiaca.',
  },
  'patient-3': {
    normal:
      'Hay consolidación en la base derecha, lateral y posterior. La región anterior es casi normal: por eso hay que explorar las otras dos.',
    edema: 'Cursa con líneas B bilaterales de predominio basal. Aquí el hemitórax izquierdo es normal y la lesión es focal.',
    fibrosis:
      'Evoluciona durante meses, es bilateral y altera la línea pleural. No cursa con consolidación lobar ni con fiebre de inicio brusco.',
    effusion: 'El derrame es anecoico y no contiene aire. Aquí se observa parénquima hepatizado con broncograma aéreo.',
    atelectasis:
      'También es una consolidación, y la imagen no siempre las diferencia. El broncograma aéreo no la descarta: si es estático puede ' +
      'corresponder a ambas; si es dinámico, orienta a neumonía. Aquí la fiebre y el escalofrío solemne apuntan a infección.',
    pneumothorax:
      'El dolor de inicio brusco lo sugiere, pero el deslizamiento está presente en la región anterior. Además, el aire pleural impediría ver la consolidación basal.',
    empyema: 'Es una complicación posible: si la fiebre persiste, hay que repetir la exploración. Aquí no se observa derrame pleural.',
    ards: 'Es bilateral, y aquí el pulmón izquierdo es normal. Una neumonía extensa puede evolucionar a SDRA: ante un deterioro, repite la exploración.',
  },
  'patient-4': {
    normal: 'Hay líneas B bilaterales, coalescentes en las bases, y la línea pleural está fragmentada.',
    edema:
      'En el edema cardiogénico las líneas B suelen ser más uniformes y persistentes, con una línea pleural fina y continua. ' +
      'Aquí varían en intensidad y extensión, la pleura está fragmentada y la disnea persiste pese a los diuréticos. El recuento aislado no distingue ambas entidades.',
    pneumonia: 'Sería una lesión focal, aguda y febril. Aquí la afectación es bilateral, afebril y de 18 meses de evolución.',
    effusion: 'No hay ninguna colección anecoica entre las hojas pleurales.',
    atelectasis: 'Mostraría una consolidación unilateral. Aquí hay líneas B: el parénquima conserva parte de la aireación.',
    pneumothorax:
      'La fibrosis es un factor de riesgo, pero aquí el deslizamiento está presente y hay líneas B, que lo descartan donde se observan.',
    empyema: 'No hay derrame pleural ni fiebre, y la afectación es bilateral y crónica.',
    ards: 'Se instaura en menos de una semana tras una infección u otra agresión aguda, con hipoxemia grave. Aquí la disnea progresa desde hace 18 meses.',
  },
  'patient-5': {
    normal:
      'Las líneas A no lo diferencian: aparecen en el pulmón normal y también en el neumotórax. El hallazgo clave es la abolición del deslizamiento en la región anterior derecha.',
    edema: 'Cursaría con líneas B bilaterales. Aquí no hay ninguna.',
    pneumonia: 'Cursaría con fiebre y una lesión focal: consolidación o líneas B. Aquí no hay ninguna de las dos.',
    fibrosis: 'Evoluciona durante meses, es bilateral y cursa con líneas B bajo una línea pleural irregular.',
    empyema: 'El derrame se acumula en las regiones declives, no en la anterior, y cursaría con fiebre.',
    ards: 'También puede abolir el deslizamiento, pero con líneas B bilaterales. Aquí no hay ninguna, y el hemitórax izquierdo es normal.',
    effusion:
      'Mostraría una colección anecoica en la base. Aquí las hojas pleurales están separadas por aire, que no se visualiza directamente: se infiere por ' +
      'la abolición del deslizamiento.',
    atelectasis: 'Mostraría consolidación. También suprime el deslizamiento, pero conserva el pulso pulmonar y no presenta punto pulmonar.',
  },
  'patient-6': {
    normal: 'Hay derrame pleural en la base derecha, lateral y posterior. La región anterior es normal.',
    edema: 'Su derrame es un trasudado sin tabiques, habitualmente bilateral y acompañado de líneas B. Aquí es unilateral y tabicado.',
    pneumonia:
      'Fue el proceso inicial, pero no explica la fiebre persistente con el antibiótico adecuado. La explica el derrame complicado, que requiere drenaje: ' +
      'mantener el diagnóstico de neumonía lo retrasa.',
    fibrosis: 'No cursa con fiebre ni derrame pleural, y es bilateral.',
    pneumothorax:
      'El derrame transmite el ultrasonido y permite ver las estructuras profundas; el aire no. Además, el deslizamiento está presente en la región anterior.',
    effusion: 'Un derrame simple no presenta tabiques. Este los presenta: es un exudado, y su tratamiento es distinto.',
    atelectasis: 'El pulmón subyacente ha perdido la aireación por compresión del derrame: es la consecuencia, no la causa.',
    ards: 'Es bilateral y cursa con líneas B en la región anterior. Aquí el resto del parénquima es normal: la afectación es basal y unilateral.',
  },
  'patient-7': {
    normal: 'Hay líneas B bilaterales en la región anterior, abolición del deslizamiento y consolidación posterior.',
    edema:
      'También cursa con líneas B bilaterales, pero conserva el deslizamiento. Aquí está abolido, la distribución es parcheada y el ecocardiograma ' +
      'muestra función sistólica y presiones de llenado normales.',
    pneumonia:
      'Es la conclusión del protocolo BLUE, y la imagen aislada no las diferencia: una neumonía extensa puede mostrar los mismos hallazgos. Aquí el foco ' +
      'infeccioso inicial es renal, y la afectación pulmonar es posterior, bilateral y simultánea.',
    fibrosis: 'Cursa con líneas B bilaterales bajo una línea pleural irregular, pero evoluciona durante meses. Este cuadro comenzó anoche.',
    pneumothorax: 'La abolición del deslizamiento lo sugiere, pero hay líneas B: una sola lo descarta en ese punto.',
    effusion:
      'No hay ninguna colección anecoica entre las hojas pleurales. Además, el derrame aislado no produce líneas B en la región anterior.',
    atelectasis:
      'También cursa con abolición del deslizamiento y consolidación basal, y puede coexistir. Pero no produce líneas B anteriores bilaterales.',
    empyema: 'El foco de la fiebre es renal. En las bases hay consolidación, no un derrame tabicado.',
  },
};
