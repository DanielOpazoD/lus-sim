import { defineParameters } from '../core/evidence';
import { CELL_INDEX_OFFSET, SUBPLEURAL_SUMMARY_TEXEL, SUBPLEURAL_TRAPS } from '../anatomy/organs/subpleural';
import { glslFloat } from './receiver';
import { CONVEX_BEAM } from './beamModel';

/**
 * Las líneas B en la imagen (lus-sim, decisión 51): lo que la sonda recibe de las trampas subpleurales abiertas
 * (`anatomy/organs/subpleural.ts`). Mecanismo, el de la hipótesis más aceptada del consenso de 2023 (Demi; Soldati 2020;
 * `docs/knowledge/physics.md` §2.4, mecanismos 1 y 4): el pulso que llega a un canal accesible de la pleura entra, queda
 * atrapado entre paredes aireadas y, por dispersión múltiple y reverberación, la trampa reirradia hacia la sonda poco a poco:
 * una **fuente secundaria** fija al pulmón que sigue emitiendo después del eco de la pleura. Lo que se ve sale de ahí, sin
 * dibujar ninguna línea:
 *
 *  - **Vertical y hasta el fondo.** La trampa está en la pleura, a la distancia D de la sonda; lo que emite en el instante
 *    t tras el eco pleural llega como si viniera de D + c·t/2: su eco ocupa, en la línea que la ve, toda la profundidad bajo la
 *    pleura. Atraviesa solo la pared (T(D)). La tasa de pérdida de amplitud baja con el retardo τ = r − D al predominar los
 *    caminos de mayor persistencia (decisión 108). La TGC compensa tejido que la señal no cruza y permite verla hasta el
 *    fondo. Con menos compensación distal se acorta. En agua, la tasa de pérdida del campo difuso es constante.
 *    Es casi un tono (la trampa resuena en una banda estrecha): un tono de amplitud constante, una
 *    parte que cambia a lo largo de `ringCoherenceMm` y un resto con el grano del moteado; la línea se ve continua, no como una
 *    escalera de trazos.
 *  - **Como un láser y radial.** La trampa es más pequeña que el haz: la ven las líneas cuyo haz la cubre en la pleura, y su
 *    anchura lateral es la de la PSF en la profundidad de la pleura (`docs/knowledge/physics.md` §2.4, [DERIVADO]: «si la
 *    trampa es menor que el haz, el ancho lateral en la imagen se acerca a la anchura lateral de la PSF en la profundidad de la
 *    pleura»), la σ lateral de dos vías del equipo en D (`lateralSigmaMm`), con la elevacional de dos vías de la lente: con el
 *    foco en la pleura, una línea fina de anchura estable en ángulo (radial en la convexa); con el foco hondo, más ancha y
 *    tenue (F-T22). La pasada D la vuelve a filtrar con la PSF de su profundidad (`docs/APPROXIMATIONS.md`).
 *  - **Anchura y borde (decisiones 103 y 104).** Cada trampa septal tiene su extensión a lo ancho (`trapExtentSpread`: de un punto a un tabique
 *    que el corte roza) y el haz, un faldón (`beamSkirtWidth`, `beamSkirtAmplitude`): líneas de anchura distinta, brillantes en el
 *    centro y apagadas hacia los lados. Los accesos intralobulillares son puntuales. Con su área menor y solo la anchura del
 *    haz con su faldón aparecen líneas más tenues que dejan valles oscuros incluso con una separación de unos 3 mm.
 *  - **Borra las líneas A en su columna.** La fracción del haz que entra en las trampas, η = Σ κ·w, deja de reflejarse
 *    especularmente: cada reflexión en la pleura de esa línea vale (1 − η) de la de antes (la línea pleural, sus réplicas y
 *    las copias de la pared). Entre trampas, las líneas A siguen (coexisten, 2026: D1_3).
 *  - **Se mueve con el deslizamiento, y titila.** Las trampas están en el mapa del pulmón (el mismo que ancla el deslizamiento): bajan
 *    con él y su reirradiación, sorteada una vez por trampa, viaja con ellas. Al llenarse, el pulmón se estira y con él los caminos
 *    de dentro de cada trampa: la suma cambia de fase y la línea B gana y pierde brillo con la respiración (`ringBeatMm`,
 *    `breathStrainPerMm`); con el pulmón quieto no cambia.
 *  - **Confluencia.** La inundación alveolar (el campo medio de `subpleural.ts`) quita a toda la región una fracción ηa de la
 *    reflexión especular y la reirradia como un campo difuso anclado al pulmón (otra población de fuentes, por debajo de la
 *    resolución): las líneas coalescentes y el pulmón blanco, sin líneas A.
 *
 *  - **Composición (111).** El conectivo atenúa más los caminos largos y reduce la fracción de la señal en el tono
 *    persistente. La variación de los caminos entre accesos se manifiesta en el alcance y la nitidez de las verticales.
 *    Las que se apagan antes dejan intervalos irregulares en profundidad sin cambiar la PSF ni mover sus raíces.
 *
 * Lo que no se modela aquí (`docs/LIMITATIONS.md`): la resonancia selectiva de la trampa (F-T20, F-T21: solo hay una
 * sonda), la armónica (F-T24) y la composición (F-T25: bajo la pleura K solo usa la
 * mirada 0). Gemelos: `B_LINES_GLSL` (pasada B y consulta de puntos) y `bLineTraps.ts` (TS: pruebas, gemelo de la pleura y
 * equivalencia, fuera de la entrada del bundle), con el mismo hash entero.
 */
export const B_LINES = defineParameters('ultrasound.bLines', {
  ringDownEfoldMm: {
    value: 24,
    unit: 'mm',
    range: [23, 45],
    evidence: 'estimado',
    sources: ['ostras-histopatologia-2023', 'volpicelli-actualizacion-2026', 'kameda-mecanismos-2022'],
    note:
      'Caída de la amplitud de la reirradiación con la profundidad aparente (e-fold). Ostras da un tiempo de reverberación de ' +
      '56 µs con agua y 30 µs con conectivo (B19), 4,3 y 2,3 cm a c/2 (B20) en simulación; la longitud depende ' +
      'del acceso frente al volumen de la trampa (Kameda, B17). Es la escala inicial de los accesos discretos y la de ' +
      'base del campo difuso. En las trampas la tasa de pérdida pasa linealmente a la tardía entre uno y dos de estos recorridos.',
  },
  ringTailEfoldMm: {
    value: 43,
    unit: 'mm',
    range: [35, 45],
    evidence: 'estimado',
    sources: ['soldati-trampas-2020', 'ostras-histopatologia-2023', 'volpicelli-actualizacion-2026'],
    note:
      'Escala de caída de amplitud de los caminos persistentes de una trampa acuosa. Los 56 µs de reverberación de Ostras ' +
      'equivalen a 43 mm aparentes. Se extrapola la escala del ajuste exponencial para que, ' +
      'con compensación distal nominal, las verticales conserven el brillo a 10–12 cm (D1_1.1). La transición también es estimada.',
  },
  connectiveTailMm: {
    value: 23.1,
    unit: 'mm',
    range: [16, 30],
    evidence: 'estimado',
    sources: ['ostras-histopatologia-2023', 'kameda-atenuacion-2022', 'buda-frecuencia-2021'],
    note:
      'Escala tardía máxima con conectivo a 3,5 MHz. Los 30 µs de Ostras a c/2 dan 23,1 mm aparentes (B19–B20). ' +
      'Se extrapola de la simulación con sonda lineal a 6,25 MHz a la convexa, como en agua. El exceso de pérdida ' +
      'crece linealmente con la frecuencia de recepción (P15, B8 y B18), sin simular la resonancia espectral.',
  },
  connectiveLossDb: {
    value: 3.7,
    unit: 'dB',
    range: [2.2, 5.2],
    evidence: 'estimado',
    sources: ['ostras-histopatologia-2023', 'soldati-trampas-2020'],
    note:
      'Pérdida de amplitud inicial del campo difuso con conectivo y máxima comunicación alveolar. ' +
      'Ostras observa 3,7 dB menos de brillo con 21 % de gas (B19). Se estima proporcional a la superficie comunicante ' +
      'de la red. Los accesos aislados conservan su acoplamiento inicial.',
  },
  ringDownSpread: {
    value: 0.3,
    unit: 'fracción',
    range: [0, 0.4],
    evidence: 'estimado',
    sources: ['kameda-mecanismos-2022', 'kameda-modelos-2021', 'soldati-trampas-2020'],
    note:
      'Dispersión de la longitud de caída entre trampas, de (1 − esto) a 1 vez `ringDownEfoldMm` (uniforme). ' +
      'Depende del acceso frente al volumen de cada trampa (Kameda 2021, B17). El nivel alcanzado en la transición ' +
      'difiere de una a otra. La tasa tardía es común en agua. En conectivo persiste la dispersión por la heterogeneidad de los recorridos (111).',
  },
  trapSourceDb: {
    value: -14,
    unit: 'dB',
    range: [-14, -3],
    evidence: 'estimado',
    sources: ['volpicelli-consenso-2012', 'lichtenstein-luci-2014'],
    note:
      'Nivel de la reirradiación de una trampa que capta todo el haz (κ·w = 1), junto a la pleura (τ 2–6 mm), frente a la línea ' +
      'pleural de las líneas vecinas sin trampa, en la envolvente (gemelo de la pleura): «hiperecoica» (2012) y «bien ' +
      'definida, tipo láser» (Lichtenstein), sin cifra. −14 dB la deja entre el tejido y la pleura con los brillos comprimidos ' +
      '(`greyMap.ts`): la pleura es siempre lo más brillante. Se calibra con el banco cuando haya clips con líneas B',
  },
  alveolarSourceDb: {
    value: -26,
    unit: 'dB',
    range: [-26, -12],
    evidence: 'estimado',
    sources: ['picano-aguapulmonar-2016', 'soldati-porosidad-2014'],
    note:
      'Nivel del campo difuso de la inundación alveolar completa (ηa = 1) junto a la pleura frente a la línea pleural vecina: el ' +
      '«pulmón blanco» (Picano; Soldati 2014). Va 12 dB bajo la trampa que capta todo el haz, como antes, y sigue cumpliendo ' +
      'F-T27 en el gemelo (confluente con ≤ 35 % de aire, verticales que cubren < 50 % con 0,50)',
  },
  breathStrainPerMm: {
    value: 0.004,
    unit: '1/mm',
    range: [0.002, 0.008],
    evidence: 'derivado',
    sources: ['traser-diafragma-2021', 'kameda-mecanismos-2022'],
    note:
      'Cuánto se alarga el pulmón, y con él los caminos dentro de una trampa, por mm que baja: la base recorre lo que se estira ' +
      'la altura del pulmón (≈ 25 cm): 1/250. La reirradiación es la suma de muchos caminos y cambia con ellos: su grano se ' +
      'corre τ·esto por mm y hierve al respirar, más cuanto más hondo; con el pulmón quieto, no cambia',
  },
  ringBeatMm: {
    value: 3.2,
    unit: 'mm',
    range: [2, 8],
    evidence: 'derivado',
    sources: ['kameda-mecanismos-2022', 'demi-verticales-2022'],
    note:
      'Lo que baja el pulmón (mm) para que el tono de una trampa dé una vuelta de fase frente a su parte lenta: el camino medio de ' +
      'ida y vuelta (2·24 mm) crece 0,19 mm por mm y la longitud de onda a 2,5 MHz es de 0,62 mm. Las dos partes pasan de sumarse a ' +
      'restarse y la línea B titila con la respiración. Cada trampa gira entre 0,5 y 1,5 veces esto [la dispersión, ESTIMACIÓN PROPIA]',
  },
  ringCoherenceMm: {
    value: 24,
    unit: 'mm',
    range: [10, 60],
    evidence: 'estimado',
    sources: ['demi-verticales-2022', 'kameda-mecanismos-2022'],
    note:
      'Longitud (en profundidad aparente) en la que cambia despacio la señal de una trampa. La trampa resuena en una banda ' +
      'estrecha: lo que reirradia es casi un tono, y su envolvente no cambia con el paso del moteado. En los clips la línea B es ' +
      'una banda continua («láser») con un moteado leve; con toda la energía en el paso del moteado (0,42 mm) salía una escalera ' +
      'de trazos horizontales. El valor se ajustó a la vista: no hay cifra publicada de la envolvente [ESTIMACIÓN PROPIA]',
  },
  ringSteadyFraction: {
    value: 0.65,
    unit: 'fracción',
    range: [0.4, 0.8],
    evidence: 'estimado',
    sources: ['demi-verticales-2022', 'kameda-mecanismos-2022'],
    note:
      'Parte de la energía de una trampa en el tono de su resonancia: amplitud constante (antes de la caída) y fase propia. Sin ' +
      'ella la señal lenta pasa por cero y la línea se corta. Con conectivo se transfiere al grano la fracción que pierde coherencia (111, estimación).',
  },
  ringGrainFraction: {
    value: 0.2,
    unit: 'fracción',
    range: [0.03, 0.3],
    evidence: 'estimado',
    sources: ['demi-verticales-2022', 'kameda-mecanismos-2022'],
    note:
      'Parte de la energía con el grano del moteado (la dispersión múltiple de banda ancha): la textura fina de la línea B. El ' +
      'resto, hasta 1, va en la parte lenta (`ringCoherenceMm`) [ESTIMACIÓN PROPIA, a la vista]',
  },
  angularPhaseRad: {
    value: 1,
    unit: 'rad',
    range: [0, Math.PI],
    evidence: 'estimado',
    sources: ['demi-verticales-2022', 'kameda-mecanismos-2022'],
    note: 'Dispersión transversal máxima de fase por longitud de coherencia en una fuente extensa. La banda de resonancia motiva el modelo, sin dato de dispersión lateral [ESTIMACIÓN PROPIA, 206]',
  },
  ringWidthMm: {
    value: 0.6,
    unit: 'mm',
    range: [0.3, 1.5],
    evidence: 'estimado',
    sources: ['kameda-mecanismos-2022', 'soldati-trampas-2020'],
    note:
      'Distancia a lo ancho en la que cambia el grano de una trampa. La trampa mide milímetros, no es un punto: su dispersión múltiple ' +
      'sale de sitios distintos y cada línea del haz recibe otra mezcla. Con el mismo grano en todo el ancho, la línea B salía como una ' +
      'escalera de trazos horizontales, que los clips no enseñan [ESTIMACIÓN PROPIA, a la vista]',
  },
  trapExtentSpread: {
    value: 0.3,
    unit: 'veces',
    range: [0, 1],
    evidence: 'estimado',
    sources: ['soldati-trampas-2020', 'volpicelli-covid-2020', 'pocusatlas-bench-2026'],
    note:
      'Extensión propia de la trampa a lo ancho (decisión 103): su σ lateral va de 1 a (1 + esto) veces la del haz en la pleura, con ' +
      'el cuadrado de un sorteo uniforme (la mayoría, finas; unas pocas, más anchas; ninguna más fina que el haz). Un tabique llega ' +
      'a la pleura a lo largo de una línea (el borde del lobulillo, 1–2,5 cm): el corte que lo cruza de través ve un punto y el que ' +
      'lo roza, un tramo. Con todas iguales el campo se veía como un peine de raíles. Con 0,5, el pulmón con un 45 % de aire pasaba ' +
      'de 0,43 a 0,51 de la ventana en blanco (F-T27 pide menos de 0,5), y con 1,2 las líneas septales de un espacio se fundían en ' +
      'una banda continua de líneas coalescentes [ESTIMACIÓN PROPIA, a la vista]',
  },
  beamSkirtWidth: {
    value: 2.2,
    unit: 'veces',
    range: [1.5, 4],
    evidence: 'estimado',
    sources: ['volpicelli-covid-2020', 'pocusatlas-bench-2026'],
    note:
      'Anchura del faldón del haz frente a la σ de la trampa (decisión 103), con el tope de `SKIRT_CELL_FRACTION` celdas. El haz ' +
      'de dos vías de una sonda real no es gaussiano: tiene lóbulos laterales y un pedestal por la aberración de la pared. Bajo la ' +
      'compresión logarítmica una gaussiana sola se ve como una banda de borde seco; las líneas B reales nacen brillantes en el ' +
      'centro y se apagan hacia los lados [ESTIMACIÓN PROPIA, a la vista frente a clips reales]',
  },
  beamSkirtAmplitude: {
    value: 0.06,
    unit: 'fracción',
    range: [0, 0.3],
    evidence: 'estimado',
    sources: ['volpicelli-covid-2020', 'pocusatlas-bench-2026'],
    note:
      'Amplitud del faldón frente al centro del haz (−24 dB): suaviza el borde sin velar el espacio entre líneas septales, que el libro enseña separadas y contables. Solo ensancha lo que la trampa reirradia: la fracción del haz que ' +
      'entra en ella (η, la que borra las líneas A) sigue saliendo del centro [ESTIMACIÓN PROPIA, a la vista frente a clips reales]',
  },
  diffuseSlowFraction: {
    value: 0.25,
    unit: 'fracción',
    range: [0, 0.5],
    evidence: 'estimado',
    sources: ['kameda-mecanismos-2022', 'demi-verticales-2022'],
    note:
      'Parte lenta (`ringCoherenceMm`) de la energía del campo difuso. El pulmón blanco conserva un veteado radial tenue. ' +
      'En la calibración inicial, con 0,4 el blanco dejaba columnas oscuras (cubría el 85–97 %) y con 0,88 se agrietaba en hebras: ' +
      'los ceros de interferencia de una línea bajan hasta el fondo; ' +
      'sin ella es el moteado de un sólido [ESTIMACIÓN PROPIA, a la vista]',
  },
  diffuseGrainMm: {
    value: 0.6,
    unit: 'mm',
    range: [0.3, 1.2],
    evidence: 'estimado',
    sources: ['soldati-trampas-2020'],
    note:
      'Paso de la retícula del campo difuso en el mapa de la pleura: las fuentes alveolares (espacios de 50–300 µm, B25 y L14) ' +
      'están por debajo de la resolución; la retícula solo tiene que ser menor que la PSF para que su moteado lo fije el haz',
  },
});

const BP = B_LINES.params;
const TP = SUBPLEURAL_TRAPS.params;

/** Pérdidas adicionales de amplitud (111), en néper por mm tardío y por unidad de acceso difuso. */
export const CONNECTIVE_RATE = 1 / BP.connectiveTailMm.value - 1 / BP.ringTailEfoldMm.value;
export const CONNECTIVE_ENTRY = (BP.connectiveLossDb.value * Math.LN10) / (20 * TP.alveolarAccess.value);

/**
 * Amplitudes de la pasada B (antes de C y D) de una trampa con κ·w = 1 y del campo difuso con ηa = 1, frente a la línea pleural
 * de amplitud T(D)·`pleuraSeriesEcho` (perfil de integral unidad): las del objetivo en dB menos la ganancia que C y D dan al eco
 * especular frente a una señal sin correlación lateral más allá de la PSF [MEDIDO con el gemelo B → C → D, `bLinesTwin.test.ts`:
 * con el tono y la parte lenta quedan a −8,0 y −20,0 dB]. La pasada C deja pasar entera la parte lenta y filtra la granulada: por
 * eso dependen de `RING_WEIGHTS` y `DIFFUSE_WEIGHTS`.
 */
export const TRAP_RAW_GAIN_DB = 40;
export const DIFFUSE_RAW_GAIN_DB = 38;
export const TRAP_SOURCE = 10 ** ((BP.trapSourceDb.value + TRAP_RAW_GAIN_DB) / 20);
export const ALVEOLAR_SOURCE = 10 ** ((BP.alveolarSourceDb.value + DIFFUSE_RAW_GAIN_DB) / 20);
/** Paso de la retícula de la parte granulada de la reirradiación en la profundidad aparente (mm): el del moteado (`uLattice`). */
export const RING_LATTICE_MM = 0.42;
/** Paso de la retícula de la parte lenta (mm). */
export const RING_COHERENCE_MM = BP.ringCoherenceMm.value;
/**
 * Pesos de amplitud de la reirradiación de una trampa: el tono (|·| = 1; su energía, 2 veces la de una componente, como la de
 * `gaussNode`), la parte lenta y la granulada.
 */
export const RING_WEIGHTS = [
  Math.sqrt(2 * BP.ringSteadyFraction.value),
  Math.sqrt(1 - BP.ringSteadyFraction.value - BP.ringGrainFraction.value),
  Math.sqrt(BP.ringGrainFraction.value),
] as const;
/** Pesos de amplitud del campo difuso: la parte lenta y la granulada. */
export const DIFFUSE_WEIGHTS = [Math.sqrt(BP.diffuseSlowFraction.value), Math.sqrt(1 - BP.diffuseSlowFraction.value)] as const;
/** Sal de la parte lenta (otra población que la granulada de la misma trampa). */
export const OFFSET_SALT = 0xa54ff53a;
export const ESCAPE_SALT = 0x1f83d9ab;
export const SLOPE_SALT = 0x510e527f;
export const COHERENT_SALT = 0x5bd1e995;
/** Tope de la fracción del haz que entra en las trampas de una línea (siempre queda algo de reflexión especular). */
export const ETA_MAX = 0.98;
/**
 * La anchura lateral con que se dibuja una trampa (σ) no baja de esta fracción del paso entre líneas en la pleura: más fina, la
 * pasada B la vería o no según cayera sobre una línea o entre dos (la energía del dibujo oscila < 0,3 dB con 0,6).
 */
export const DRAW_PITCH_FRACTION = 0.6;
/**
 * …ni pasa de esta fracción de la celda: así la ventana de trampas de una línea (3σ lateral y 3σe en elevación) cabe en 4 × 4
 * celdas. Con el foco muy hondo la línea B dibujada es más estrecha que el haz (`APPROXIMATIONS.md`); su intensidad sí baja.
 */
export const DRAW_CELL_FRACTION = 0.3;
/** Ventana de trampas: ±3σ en la dirección lateral y en la elevacional (peso ≥ e^−4,5). */
export const WINDOW_SIGMAS = 3;
/** Peso mínimo de una trampa en la línea: por encima de e^−4,5 (0,0111), el peso en el borde de la ventana de ±3σ. */
export const MIN_TRAP_WEIGHT = 0.012;
/** Jacobiano mínimo del mapa (u, z) frente a (lateral, elevación): por debajo, el plano corre a lo largo de la normal de la pleura. */
export const MIN_CHART_DET = 0.05;
/** Sales de la reirradiación de las trampas y del campo difuso. */
export const RING_SALT = 0x2b1e5;
export const DIFFUSE_SALT = 0x6a09e;
/** Sal de la longitud de la caída de cada trampa (decisión 90). */
export const REACH_SALT = 0x3c6ef372;
/** Sal del sorteo de la extensión lateral de cada trampa (decisión 103). */
export const EXTENT_SALT = 0x7f4a7c15;
/** Tope de la σ del faldón en celdas de cada retícula. La ventana de trampas (1,5 celdas) lo cubre a 3 σ. */
export const SKIRT_CELL_FRACTION = 0.5;
/**
 * Gemelo GLSL (pasada B de la mirada 0 y consulta de puntos). Usa `SUBPLEURAL_GLSL`, `sceneTexel`, `wallArc`, `lungGlideMm`,
 * `elevSigma`, `lateralSigmaMm` (con sus uniforms del haz) y los de la geometría (`uElev`, `uCurvR`, `uHalfSector`,
 * `uLinesF`) y `uSeed`. `bLineField(m, dir, D, τ)`: m, el punto material de la pleura de la línea antes del latido; devuelve
 * (re, im, ρ, trampas).
 */
export const B_LINES_GLSL = /* glsl */ `
#define BL_SUMMARY ${SUBPLEURAL_SUMMARY_TEXEL}
const vec4 BL_PARAMS = vec4(${glslFloat(BP.ringDownEfoldMm.value)}, ${glslFloat(TRAP_SOURCE)}, ${glslFloat(ALVEOLAR_SOURCE)}, ${glslFloat(BP.diffuseGrainMm.value)});
const vec4 BL_DRAW = vec4(${glslFloat(DRAW_PITCH_FRACTION)}, ${glslFloat(DRAW_CELL_FRACTION)}, ${glslFloat(WINDOW_SIGMAS)}, ${glslFloat(MIN_TRAP_WEIGHT)});
// decisión 103: extensión de la trampa (veces σ), faldón del haz: anchura (veces σ), amplitud y tope (celdas)
const vec4 BL_BEAM = vec4(${glslFloat(BP.trapExtentSpread.value)}, ${glslFloat(BP.beamSkirtWidth.value)}, ${glslFloat(BP.beamSkirtAmplitude.value)}, ${glslFloat(SKIRT_CELL_FRACTION)});
const vec2 BL_ACCESS = vec2(${glslFloat(TP.septalAccessMm2.value)}, ${glslFloat(TP.fineAccessMm2.value)});
const float BL_ONSET = ${glslFloat(Math.max(TP.septalOnsetGas.value, TP.alveolarOnsetGas.value))};
const float BL_RING = ${glslFloat(RING_LATTICE_MM)};
const float BL_WIDTH = ${glslFloat(BP.ringWidthMm.value)};
const float BL_SLOW = ${glslFloat(RING_COHERENCE_MM)};
const float BL_SPREAD = ${glslFloat(BP.ringDownSpread.value)};
const float BL_TAIL = ${glslFloat(BP.ringTailEfoldMm.value)};
const vec3 BL_CONNECTIVE = vec3(${glslFloat(CONNECTIVE_RATE)}, ${glslFloat(CONNECTIVE_ENTRY)}, ${glslFloat(BP.connectiveTailMm.value)});
const float BL_STRAIN = ${glslFloat(BP.breathStrainPerMm.value)};
const vec3 BL_RING_W = vec3(${RING_WEIGHTS.map(glslFloat).join(', ')});
const vec2 BL_DIFFUSE_W = vec2(${DIFFUSE_WEIGHTS.map(glslFloat).join(', ')});
vec2 gaussNode(uint h) {
  float a = u24(pcgHash(h)) + ${glslFloat(1 / 33554432)};
  float b = u24(pcgHash(h ^ 0x9e3779b9u));
  float r = sqrt(-2.0 * log(a));
  return r * vec2(cos(6.2831853 * b), sin(6.2831853 * b));
}
// pesos normalizados entre dos nodos independientes (la varianza no cae a medio camino)
vec2 nodeWeights(float t) { float f = smoothstep(0.0, 1.0, t); return vec2(1.0 - f, f) * inversesqrt((1.0 - f) * (1.0 - f) + f * f); }
// la señal de una trampa a un paso de retícula; ringDown suma el tono de la resonancia (|·| = 1, la fase de la trampa, que gira con lo
// que ha bajado el pulmón, s), la parte lenta y la granulada
vec2 ringScale(uint h, float x) {
  float k = floor(x);
  uint ki = uint(int(k));
  vec2 w = nodeWeights(x - k);
  return w.x * gaussNode(pcgHash(h ^ pcgHash(ki + ${RING_SALT}u))) + w.y * gaussNode(pcgHash(h ^ pcgHash(ki + ${RING_SALT + 1}u)));
}
// la parte granulada, que además cambia a lo ancho del haz (dl, mm): la trampa es una fuente extensa, no un punto
vec2 ringGrain(uint h, float x, float dl) {
  float y = dl / BL_WIDTH + 64.0;
  float j = floor(y);
  uint ji = uint(int(j));
  vec2 w = nodeWeights(y - j);
  return w.x * ringScale(h ^ pcgHash(ji + ${RING_SALT + 7}u), x) + w.y * ringScale(h ^ pcgHash(ji + ${RING_SALT + 8}u), x);
}
vec2 ringWeights(float loss) {
  if (loss <= 0.0) return BL_RING_W.xz;
  float tone = ${glslFloat(BP.ringSteadyFraction.value)} * exp(-2.0 * loss);
  return sqrt(vec2(2.0 * tone, ${glslFloat(BP.ringGrainFraction.value + BP.ringSteadyFraction.value)} - tone));
}
vec2 ringDown(uint h, float tau, float s, float dl, vec2 w, bool fine, float extent, vec2 axis) {
  float a = float(h & 0xffffu) * ${glslFloat((2 * Math.PI) / 65536)} + s * (${glslFloat(Math.PI / BP.ringBeatMm.value)} + float(h >> 16) * ${glslFloat((2 * Math.PI) / (65536 * BP.ringBeatMm.value))});
  uint shift = fine ? 0u : pcgHash(h ^ ${OFFSET_SALT}u);
  vec2 offset = vec2(shift & 0xffffu, shift >> 16) / 65536.0;
  float slope = fine ? 0.0 : (2.0 * u24(pcgHash(h ^ ${SLOPE_SALT}u)) - 1.0) * ${glslFloat(BP.angularPhaseRad.value)};
  float lateral = dl / length(vec2(dl, BL_WIDTH));
  a += slope * (tau / BL_SLOW) * lateral;
  // 220–221. El mismo reparto limitado determina la potencia y el desfase de la envolvente lenta.
  uint bits = pcgHash(h ^ ${ESCAPE_SALT}u);
  vec2 escapeDir = vec2((bits & 1u) != 0u ? 1.0 : -1.0, (bits & 2u) != 0u ? 1.0 : -1.0);
  float side = dot(escapeDir, axis) * ${glslFloat(Math.SQRT1_2)};
  float bias = side * extent * (tau / (tau + BL_SLOW)) * lateral;
  return sqrt(1.0 + bias) * (w.x * vec2(cos(a), sin(a)) + BL_RING_W.y * ringScale(h ^ ${COHERENT_SALT}u, tau / BL_SLOW + bias + offset.x) + w.y * ringGrain(h, tau / BL_RING + offset.y, dl));
}
float ringReach(uint h, float early, float lateInTissue) {
  float x = u24(pcgHash(h ^ ${REACH_SALT}u));
  return exp((early / BL_PARAMS.x + lateInTissue / BL_CONNECTIVE.z) * (1.0 - 1.0 / (1.0 - BL_SPREAD * x)));
}
vec2 diffuseNode(int i, int j, int k, uint seedU) {
  return gaussNode(pcgHash(seedU ^ pcgHash(uint(i + ${CELL_INDEX_OFFSET * 16}) ^ pcgHash(uint(j + ${CELL_INDEX_OFFSET * 16}) ^ pcgHash(uint(k) + ${DIFFUSE_SALT}u)))));
}
vec2 diffuseScale(float u, float z, float tk, uint seedU) {
  vec3 x = vec3(u / BL_PARAMS.w, z / BL_PARAMS.w, tk);
  vec3 c = floor(x);
  vec2 wx = nodeWeights(x.x - c.x);
  vec2 wy = nodeWeights(x.y - c.y);
  vec2 wt = nodeWeights(x.z - c.z);
  ivec3 n = ivec3(c);
  vec2 f = vec2(0.0);
  for (int a = 0; a < 2; a++)
    for (int b = 0; b < 2; b++)
      for (int t = 0; t < 2; t++) f += wx[a] * wy[b] * wt[t] * diffuseNode(n.x + a, n.y + b, n.z + t, seedU);
  return f;
}
vec2 diffuseField(float u, float z, float tau, uint seedU) {
  return BL_DIFFUSE_W.x * diffuseScale(u, z, tau / BL_SLOW, seedU ^ ${COHERENT_SALT}u) + BL_DIFFUSE_W.y * diffuseScale(u, z, tau / BL_RING, seedU);
}
// ¿Puede abrirse algo en el pulmón? (un téxel por muestra: sin trampas, la pasada B de siempre)
bool lungMayOpen() { return sceneTexel(BL_SUMMARY).x < BL_ONSET; }
vec4 bLineField(vec3 m, vec3 dir, float D, float tau) {
  if (!lungMayOpen()) return vec4(0.0, 0.0, 1.0, 0.0);
  uint seedU = uint(uSeed * 7.0 + 0.5);
  float u = wallArc(m);
  float slide = lungGlideMm(m);
  float zc = m.z + slide;
  // los caminos de las trampas se alargan con el pulmón: el grano de la reirradiación, a la hondura que tenía en espiración
  float tr = tau * (1.0 + BL_STRAIN * slide);
  SpQuad q = subpleuralQuad(u, zc);
  // el mapa frente a (lateral, elevación): diferencias de 1 mm del arco; la z, la de la dirección
  vec3 lat = normalize(cross(uElev, dir));
  float uL = wallArc(m + lat) - u;
  float uE = wallArc(m + uElev) - u;
  float det = uL * uElev.z - uE * lat.z;
  if (!(abs(det) >= ${glslFloat(MIN_CHART_DET)})) return vec4(0.0, 0.0, 1.0, 0.0);
  // distancias al eje del haz: la proyección (Jᵀ); la caja de la ventana en el mapa, con su inversa
  vec4 k = vec4(uL, lat.z, uE, uElev.z);
  vec4 M = vec4(uElev.z, -lat.z, -uE, uL) / det;
  float sPhys = lateralSigmaMm(D);
  float pitch = (uCurvR + D) * (2.0 * uHalfSector / (uLinesF - 1.0));
  float sDraw = min(max(sPhys, BL_DRAW.x * pitch), BL_DRAW.y * SP_SEPTAL.z);
  float sElev = elevSigma(D) * 0.70710678;
  float alv = alveolarAccessFraction(quadGas(q, u, zc));
  float eta = 0.0;
  // Integral del peso de la tasa inicial. Una sola vez por muestra, fuera de las dos redes.
  float ramp = clamp(tau - BL_PARAMS.x, 0.0, BL_PARAMS.x);
  float early = min(tau, 2.0 * BL_PARAMS.x) - 0.5 * ramp * ramp / BL_PARAMS.x;
  // uIfaceK0 = 2π/λ. A igual velocidad, λ de referencia / λ recibida = f / 3,5 MHz.
  float material = q.connective * uIfaceK0 * ${glslFloat(CONVEX_BEAM.lambdaMm / (2 * Math.PI))};
  float lateInTissue = material * (tau - early);
  float loss = lateInTissue * BL_CONNECTIVE.x;
  vec2 weights = ringWeights(loss);
  vec2 f = vec2(0.0);
  float traps = 0.0;
  float lo = min(min(q.g.x, q.g.y), min(q.g.z, q.g.w));
  float hi = max(max(q.g.x, q.g.y), max(q.g.z, q.g.w));
  float margin = 0.5 * (hi - lo);
  if (septalOpenFraction(lo - margin) > 0.0) {
    vec2 axis = normalize(k.xy);
    for (int population = 0; population < 2; population++) {
      bool fine = population == 1;
      if (fine && (lo - margin >= SP_SEPTAL.y || hi + margin <= SP_FINE.y)) break;
      float a = fine ? SP_FINE.z : SP_SEPTAL.z;
      float kappa0 = min(1.0, BL_ACCESS[population] / (6.2831853 * sPhys * sElev));
      // Un acceso intralobulillar es puntual: tiene la anchura del haz y su faldón, sin extensión septal.
      float spread = fine ? 0.0 : BL_BEAM.x;
      float sSkirt = min(BL_BEAM.y * sDraw * (1.0 + spread), BL_BEAM.w * a);
      float rl = BL_DRAW.z * sSkirt;
      float re = BL_DRAW.z * sElev;
      float hu = min(length(vec2(rl * M.x, re * M.y)), 1.5 * a);
      float hz = min(length(vec2(rl * M.z, re * M.w)), 1.5 * a);
      float offset = fine ? 0.5 : 0.0;
      int i0 = int(floor((u - hu) / a + offset));
      int j0 = int(floor((zc - hz) / a + offset));
      int ni = min(int(floor((u + hu) / a + offset)) - i0, 3);
      int nj = min(int(floor((zc + hz) / a + offset)) - j0, 3);
      for (int di = 0; di < 4; di++) {
        if (di > ni) break;
        for (int dj = 0; dj < 4; dj++) {
          if (dj > nj) break;
          uint h;
          vec4 c = trapCell(i0 + di, j0 + dj, seedU, fine, h);
          float gas = quadGas(q, c.x, c.y);
          if (!(c.z < (fine ? fineOpenFraction(gas) : septalOpenFraction(gas)))) continue;
          vec2 d = c.xy - vec2(u, zc);
          float dl = k.x * d.x + k.y * d.y;
          float de = k.z * d.x + k.w * d.y;
          // decisión 103: la trampa tiene extensión propia a lo ancho (de puntual a un tabique que el corte roza) y el haz, un faldón
          float ex = fine ? 0.0 : u24(pcgHash(h ^ ${EXTENT_SALT}u));
          float sL = sDraw * (1.0 + spread * ex * ex);
          float sK = min(BL_BEAM.y * sL, BL_BEAM.w * a);
          float ge = exp(-0.5 * de * de / (sElev * sElev));
          float w = ge * exp(-0.5 * dl * dl / (sL * sL));
          float ws = BL_BEAM.z * ge * exp(-0.5 * dl * dl / (sK * sK));
          if (w + ws < BL_DRAW.w) continue;
          float kw = kappa0 * c.w * w;
          eta += kw;
          if (w >= BL_DRAW.w) traps += 1.0;
          if (tau >= 0.0) {
            float skirt = exp(-0.5 * dl * dl / (sK * sK) * ((tau - early) / BL_TAIL + loss));
            f += kappa0 * c.w * (w + ws * skirt) * ringReach(h, early, lateInTissue) * ringDown(h, tr, slide, dl, weights, fine, spread * ex * ex, axis);
          }
        }
      }
    }
  }
  eta = min(eta, ${glslFloat(ETA_MAX)});
  float decay = tau >= 0.0 ? exp(-early / BL_PARAMS.x - (tau - early) / BL_TAIL - loss) : 0.0;
  f *= BL_PARAMS.y * decay;
  if (alv > 0.0 && tau >= 0.0) {
    f += BL_PARAMS.z * alv * exp(-tau / BL_PARAMS.x - loss - material * alv * BL_CONNECTIVE.y) * diffuseField(u, zc, tr, seedU);
  }
  return vec4(f, (1.0 - eta) * (1.0 - alv), traps);
}
`;
