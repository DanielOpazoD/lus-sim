import { defineParameters } from '../core/evidence';
import { glslFloat } from './receiver';

/**
 * Composición en frecuencia de la recepción (decisión 78): el equipo parte la banda del eco en subbandas, detecta la envolvente de
 * cada una y las promedia. El moteado cambia con la frecuencia y las interfaces no, así que la media lo suaviza sin borrar ni mover
 * nada. Es la recepción de cualquier convexo de banda ancha, no un filtro sobre la imagen: sale del mismo campo de dispersores.
 *
 * Con una sola banda el moteado es de Rayleigh y sus ceros, que el mapa de grises oscurece aún más, dibujaban sobre todo el tejido
 * una red de contornos negros que ningún equipo muestra.
 *
 * La pasada C demodula la subbanda b multiplicando su núcleo gaussiano por e^{i·q_b·Δk·z} (Δk, la separación en número de onda del
 * eco, 4πΔf/c) y la D convoluciona las cuatro y promedia las envolventes. Las cuatro caben en dos texturas RGBA: (−½, +½) y (−3/2, +3/2).
 */
export const FREQUENCY_COMPOUND = defineParameters('ultrasound.frequencyCompound', {
  spacingRadMm: {
    value: 4,
    unit: 'rad/mm',
    range: [3, 5],
    evidence: 'estimado',
    sources: ['magnin-frecuencia-1982', 'trahey-frecuencia-1986'],
    note:
      'Separación de las subbandas en número de onda del eco: 0,49 MHz a 1540 m/s. Con cuatro, los centros van de 2,8 a 4,2 MHz y el ' +
      'conjunto ocupa ≈ 2,3–4,7 MHz, la banda de un convexo de banda ancha. Trahey 1986 mide que, a banda total fija, partirla cuesta ' +
      'resolución axial; aquí cada subbanda conserva el pulso de dos ciclos (`AXIAL_SIGMA_MM`) y la banda total es la ancha, así que la ' +
      'resolución no cambia. Con 3 el grano conserva la red de contornos y por encima de 5 las subbandas extremas caen en lo que la ' +
      'retícula de dispersores (0,42 mm) ya atenúa',
  },
  gainDb: {
    value: 1.5,
    unit: 'dB',
    range: [1, 2.5],
    evidence: 'derivado',
    sources: ['magnin-frecuencia-1982'],
    note:
      'Devuelve a la media de las cuatro envolventes el nivel que tenía la de una sola banda. Las subbandas extremas ven menos campo: la ' +
      'retícula de dispersores y el espesor de las caras atenúan los números de onda altos. Medido con GPU real sobre los mismos ' +
      'cuadros, con y sin subbandas: pared −1,4 a −1,6 dB, hígado −1,0 a −1,7, neblina bajo la pleura −1,6 a −2,3 y línea pleural −1,0 a ' +
      '−1,2. El ruido del receptor va referido a la imagen y no recibe esta ganancia',
  },
});

/** Orden de cada subbanda, en separaciones desde la portadora. */
export const SUB_BANDS = [-0.5, 0.5, -1.5, 1.5] as const;
export const SUB_BAND_GAIN = 10 ** (FREQUENCY_COMPOUND.params.gainDb.value / 20);
/** E|z| de una gaussiana compleja unitaria es √π/2: ×2/√π deja la media de la envolvente en la amplitud de retrodispersión. */
export const ENVELOPE_CALIBRATION = 1.1283792;

/** Fase (rad) del núcleo axial de la subbanda `q` a `zMm` de su centro. */
export const subBandPhase = (q: number, zMm: number): number => q * FREQUENCY_COMPOUND.params.spacingRadMm.value * zMm;

/** Envolvente que detecta la pasada D con el campo de cada subbanda ya convolucionado. */
export function compoundedEnvelope(fields: ReadonlyArray<readonly [number, number]>): number {
  let sum = 0;
  for (const [re, im] of fields) sum += Math.hypot(re, im);
  return (sum / fields.length) * ENVELOPE_CALIBRATION * SUB_BAND_GAIN;
}

/** `subBands`: el campo por las fases ±ph, dos subbandas en un vec4. */
export const SUB_BANDS_GLSL = /* glsl */ `
vec4 subBands(vec2 f, float ph) {
  float c = cos(ph);
  float s = sin(ph);
  return vec4(c * f.x + s * f.y, c * f.y - s * f.x, c * f.x - s * f.y, c * f.y + s * f.x);
}
`;
/** Media calibrada de las cuatro envolventes. */
export const SUB_BAND_ENVELOPE_GLSL = /* glsl */ `
float subBandEnvelope(vec4 a, vec4 b) {
  return (length(a.xy) + length(a.zw) + length(b.xy) + length(b.zw)) * ${glslFloat((ENVELOPE_CALIBRATION * SUB_BAND_GAIN) / SUB_BANDS.length)};
}
`;
