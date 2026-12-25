/**
 * Mapa de grises de la presentación, uno solo para el modo B (pasada G), la línea M y el banco de fidelidad, que lo invierte:
 *
 *   nivel   y = 1 + dB/RD, con 0 dB el blanco nominal y RD el rango dinámico; por debajo de 0, negro
 *   codo    y' = y                                             hasta y₀
 *           y' = y₀ + (1 − y₀)·(1 − e^(−(y − y₀)/(1 − y₀)))      desde y₀ (misma pendiente en y₀, asíntota 1)
 *   curva   g = ((1 + c)^y' − 1) / c
 *
 * La curva expande el extremo brillante: la desviación del gris crece con el nivel, como en las imágenes reales (EchoTwin,
 * decisión 90). El codo (lus-sim) comprime los ecos fuertes en lugar de recortarlos: la pleura y la cortical, 40–60 dB sobre el
 * campo, caben sin blanco plano y el campo no tiene que ir en negro para que quepan. Con el recorte duro de antes, la única
 * ganancia sin la pleura saturada (−20 dB) dejaba negro todo lo que hay bajo el pulmón sano.
 *
 * Los dos números son estimados: ningún fabricante publica su mapa y no se encontró una curva medida de un equipo pulmonar.
 * Se eligieron junto con la ganancia del preajuste (`LUNG_PRESET.gainDb`) por el nivel que un médico dio por bueno: la pleura es lo
 * más brillante, el campo bajo el pulmón sano llega a negro al fondo y ningún órgano pasa de un gris medio-oscuro.
 */
/** Curvatura c [ESTIMADO 3–5]. */
export const GREY_CURVE = 4;
/** Nivel y₀ donde empieza a comprimir [ESTIMADO 0,3–0,5]; 1 o más, sin codo: el recorte duro en el blanco. */
export const GREY_KNEE = 0.4;

/** El codo: nivel y ≥ 0 (sin techo) → nivel comprimido, por debajo de 1. */
function compress(y: number, knee: number): number {
  if (y <= knee) return y;
  return knee < 1 ? knee + (1 - knee) * (1 - Math.exp(-(y - knee) / (1 - knee))) : Math.min(y, 1);
}

/** Gris mostrado (0–1) de un nivel y = 1 + dB/RD: gemelo de `greyOfLevel` de la GLSL. */
export function greyOfLevel(y: number, c: number = GREY_CURVE, knee: number = GREY_KNEE): number {
  return (Math.pow(1 + c, compress(Math.max(y, 0), knee)) - 1) / c;
}

/** Nivel y de un gris (0–1): inversa exacta de `greyOfLevel`. Con codo, el blanco (1) es la asíntota: nivel infinito. */
export function levelOfGrey(g: number, c: number = GREY_CURVE, knee: number = GREY_KNEE): number {
  const y = Math.log(1 + c * g) / Math.log(1 + c);
  return y <= knee || knee >= 1 ? y : knee - (1 - knee) * Math.log(Math.max(0, 1 - (y - knee) / (1 - knee)));
}

/** La misma cuenta en la GPU, con c y y₀ en uniforms (`setGreyUniforms`, `renderer.ts`). */
export const GREY_MAP_GLSL = /* glsl */ `
uniform float uGreyCurve;
uniform float uGreyKnee;
float greyOfLevel(float y) {
  y = max(y, 0.0);
  if (y > uGreyKnee) y = uGreyKnee < 1.0 ? uGreyKnee + (1.0 - uGreyKnee) * (1.0 - exp(-(y - uGreyKnee) / (1.0 - uGreyKnee))) : min(y, 1.0);
  return (exp(y * log(1.0 + uGreyCurve)) - 1.0) / uGreyCurve;
}
`;
