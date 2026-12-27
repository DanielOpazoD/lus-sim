import { defineParameters } from '../core/evidence';

/**
 * Textura de la línea pleural y de la arena (decisión 69): cuánto cambia la rugosidad de la pleura de un punto a otro, qué
 * parte del eco vuelve difusa y con cuánto deslizamiento deja de parecerse la arena a sí misma. Con una pleura igual en todas
 * partes la línea salía trazada con regla (variación lateral 0,01–0,02; los clips, 0,13–0,40) y sin centelleo (0,003; 0,02–0,14).
 */
export const PLEURA_TEXTURE = defineParameters('ultrasound.pleuraTexture', {
  pulseWingDb: {
    value: -19,
    unit: 'dB',
    range: [-24, -14],
    evidence: 'estimado',
    sources: ['loi-pleura-2024', 'soldati-trampas-2020'],
    note:
      'Amplitud de los lóbulos axiales secundarios respecto al eco directo del gas. A dos ciclos del centro ensanchan la base ' +
      'visible tras la compresión sin resolver otro máximo. Calibrar con la anchura en gris de la convexa (≈2 mm, dato secundario ' +
      'de Loi) y la media altura de la envolvente (F-T05). No hay una respuesta impulsional medida de esta sonda',
  },
  pulsePathSpread: {
    value: 0.006,
    unit: 'mm/mm',
    range: [0, 0.01],
    evidence: 'estimado',
    sources: ['fox-lineapleural-2024', 'loi-pleura-2024'],
    note:
      'Dispersión efectiva de los recorridos de los ecos débiles en la pared por mm de profundidad, en distancia de ida. Se suma ' +
      'en cuadratura al retardo de los lóbulos. Fox respalda la tendencia con la profundidad en otras sondas. Ajustar con ' +
      'medidas a varias profundidades en una convexa de 3,5 MHz',
  },
  roughnessScaleMm: {
    value: 4,
    unit: 'mm',
    range: [2, 8],
    evidence: 'estimado',
    sources: ['mento-rugosidad-2023', 'demi-guias-2023'],
    note:
      'Longitud a lo largo de la pleura en que cambia su rugosidad local, anclada al pulmón: se desliza con él. Mento 2023 mide ' +
      'que la rugosidad de la superficie cambia la reflexión, no esta escala. Menos que la PSF lateral (1,4 mm) no se vería; más de ' +
      '8 mm deja lisa la línea de un espacio intercostal. Calibrar con la autocorrelación lateral de la línea en clips',
  },
  roughnessSwing: {
    value: 2,
    unit: 'fracción',
    range: [2, 5],
    evidence: 'estimado',
    sources: ['mento-rugosidad-2023'],
    note:
      'La varianza de altura local de la pleura es la de la tabla de caras (σz 0,05 mm) por max(suelo, centro + swing·(2n − 1)), con n un ' +
      'ruido de valor: su σz local va de 0,043 a ~0,08 mm. Elegido con la imagen: más fragmenta la línea, que es un signo de enfermedad, y ' +
      'menos la deja lisa',
  },
  roughnessCentre: {
    value: 1.3,
    unit: 'fracción',
    range: [1, 2],
    evidence: 'estimado',
    sources: ['mento-rugosidad-2023'],
    note:
      'Centro de esa varianza. La coherencia de Ament es convexa en ella: con el centro en 1 los tramos lisos subían la energía media de la ' +
      'línea 4 dB (más brillo, que nadie pidió); con 1,3, el suelo y la parte difusa, la línea entera queda a ±0,5 dB de la de la rugosidad de la ' +
      'tabla (media de cinco pulmones en el gemelo): varía sin subir',
  },
  roughnessFloor: {
    value: 0.75,
    unit: 'fracción',
    range: [0.2, 0.9],
    evidence: 'estimado',
    sources: ['mento-rugosidad-2023', 'demi-guias-2023'],
    note:
      'Suelo de esa varianza: σz 0,043 mm. Ninguna pleura es un espejo perfecto; así el tramo más liso queda 3 dB sobre la rugosidad de la ' +
      'tabla y no recorta. Con 0,36 (σz 0,03) subía 6 dB y el barrido de ganancia del banco daba el 12 % de la línea en el blanco',
  },
  diffuseAmplitude: {
    value: 0.5,
    unit: 'fracción',
    range: [0.3, 1],
    evidence: 'estimado',
    sources: ['mento-rugosidad-2023', 'mohanty-dispersion-2017'],
    note:
      'Lo que la pleura rugosa quita al eco especular (1 − χ² de la energía) vuelve repartido en ángulo; la sonda recoge esta ' +
      'fracción de amplitud, con el grano y la semilla de la arena. Es lo que rellena los tramos rugosos y centellea al deslizar',
  },
  slidingBoilMm: {
    value: 0.8,
    unit: 'mm',
    range: [0.3, 1.4],
    evidence: 'estimado',
    sources: ['mohanty-dispersion-2017', 'tang-decorrelacion-2020'],
    note:
      'Deslizamiento con el que la arena deja de parecerse a sí misma además de trasladarse. Un solo dispersor pierde la correlación al ' +
      'moverse una PSF (1,4 mm, el techo; Tang 2020); en el pulmón la dispersión es múltiple (Mohanty 2017) y los caminos cambian de fase ' +
      'con λ/2 (0,3 mm, el suelo). Decisión 89: con 0,4 la imagen entera cambiaba de un cuadro al siguiente (correlación entre cuadros 0,46–0,66; ' +
      'los clips, 0,96–0,99); con 0,8 y la parte quieta, 0,87–0,91, y la arena del modo M se conserva. Sin esto, donde el pulmón se desliza 2–3 mm (zonas altas) el modo M salía en bandas, un código de ' +
      'barras en un pulmón sano. Quieto (apnea) no cambia nada',
  },
  hazeStill: {
    value: 0.4,
    unit: 'fracción',
    range: [0.3, 0.97],
    evidence: 'estimado',
    sources: ['mohanty-dispersion-2017'],
    note:
      'Parte de la energía de la neblina que no cambia cuando el pulmón se desliza. La neblina es el eco de la pared devuelto por la pleura: sin ' +
      'pared encima casi desaparece (de −44 a menos de −90 dB en un cálculo propio de onda completa en 2D, `tools/lungWave`). Al mover el pulmón, ' +
      'su correlación cae en 0,2 mm y se queda en una meseta, que es lo que aporta la pared: 0,75–0,85 con alvéolos de 0,25 mm y un 62 % de ' +
      'gas, y de 0,3 a 0,97 al cambiarlos dentro de lo fisiológico. Se toma cerca del suelo porque más arriba el modo M de un pulmón sano ' +
      'pierde la arena y se parece al del neumotórax: índice de orilla (varianza en el tiempo sobre la total) 0,75–0,82 con 0,4, 0,59–0,65 con ' +
      '0,85 y 0,31 en el neumotórax',
  },
  slidingBoilDepthMm: {
    value: 60,
    unit: 'mm',
    range: [15, 60],
    evidence: 'estimado',
    sources: ['mohanty-dispersion-2017'],
    note:
      'Hondura a la que la arena se decorrela el doble de deprisa que junto a la pleura. Lo que se dibuja más hondo es eco que ha tardado ' +
      'más: en la dispersión múltiple (Mohanty 2017), un camino más largo con más choques, y cada uno suma su cambio de fase cuando el ' +
      'pulmón se mueve. Con el mismo paso en toda la hondura, en las zonas laterales, donde el eje fuera del plano cae sobre un eje de la ' +
      'retícula, la columna entera se aclaraba y se oscurecía a la vez y el modo M salía a franjas verticales. Quieto (apnea) no cambia ' +
      'nada [ESTIMACIÓN PROPIA]',
  },
  lineGrainMm: {
    value: 7,
    unit: 'mm',
    range: [5, 12],
    evidence: 'estimado',
    sources: ['mento-rugosidad-2023'],
    note:
      'Distancia a lo largo de la pleura en la que cambia el brillo de la línea (decisión 90). Mayor que la PSF lateral en la pleura: más ' +
      'fina, el haz la promedia y no se ve [ESTIMACIÓN PROPIA, a la vista]',
  },
  lineGrainDb: {
    value: 12,
    unit: 'dB',
    range: [0, 14],
    evidence: 'estimado',
    sources: ['mento-rugosidad-2023'],
    note:
      'Cuánto se apaga el eco especular de la línea en sus tramos más tenues: hasta dos tercios de esto (8 dB); unos dos tercios de ' +
      'la línea conservan todo su brillo. Solo apaga: un tramo más brillante que la pleura de la decisión 69 se recortaba en el ' +
      'blanco con 3 dB más de ganancia. El grano va con el pulmón: se desplaza al deslizarse y queda fijo en el neumotórax ' +
      '[ESTIMACIÓN PROPIA, a la vista]',
  },
  scarGrainDb: {
    value: 20,
    unit: 'dB',
    range: [6, 26],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018', 'rotondo-esclerosis-2025'],
    note:
      'Variación añadida del eco de la línea donde la fibrosis la ha roto del todo: fragmentada, a tramos brillantes y perdidos ' +
      '(Manolescu 2018; Rotondo 2025), sin cifra publicada [ESTIMACIÓN PROPIA, a la vista]',
  },
  scarGrainMm: {
    value: 5,
    unit: 'mm',
    range: [3, 8],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018'],
    note: 'Distancia a lo largo de la pleura de esos fragmentos [ESTIMACIÓN PROPIA]',
  },
  scarBandDb: {
    value: 30,
    unit: 'dB',
    range: [12, 34],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018', 'buda-frecuencia-2021', 'copetti-sdra-2008'],
    note:
      'Eco difuso del intersticio subpleural engrosado de la fibrosis, sobre la neblina que hay justo bajo la pleura: la línea se ve ' +
      'gruesa y de borde profundo borroso (Buda 2021: engrosada por encima de 3 mm con sonda lineal). Ha de superar el campo de las ' +
      'líneas B para verse y quedar bajo la línea pleural. Se usa también como nivel inicial de la dispersión subpleural aguda. Sin cifra del nivel [ESTIMACIÓN PROPIA, a la vista]',
  },
  acuteBandMm: {
    value: 2.15,
    unit: 'mm',
    range: [1, 3],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008'],
    note:
      'Alcance axial máximo del eco difuso del intersticio inflamado. Se supone que la varianza del retardo crece con la afectación local y el alcance con su raíz cuadrada. ' +
      'Copetti describe alteraciones pleurales, entre ellas el engrosamiento por encima de 2 mm. Calibrar el grosor en gris ' +
      'frente a la línea regular en el edema cardiogénico y la línea más gruesa de la fibrosis',
  },
  scarBandMm: {
    value: 2.2,
    unit: 'mm',
    range: [0.8, 3],
    evidence: 'estimado',
    sources: ['buda-frecuencia-2021'],
    note: 'Hondura en la que esa banda cae a 1/e; cambia de 0,35 a 1,65 veces esto de un tramo a otro (espesor desigual) [ESTIMACIÓN PROPIA]',
  },
});
