import { defineParameters } from '../core/evidence';
import { glslFloat } from './receiver';

/**
 * La parte difusa del eco de una cara (decisión 89). La rugosidad fina σz de cada cara (`anatomy/interfaces.ts`) deja coherente solo χ de su
 * eco (Ament, `interfaceEcho.ts`): en las fascias de la pared, un 10 % de la amplitud, y en la cortical costal, un 18 %. El resto no
 * desaparece: vuelve repartido en ángulo. La pleura ya lo devolvía (decisión 69); las demás caras lo perdían, y por eso las fascias y las
 * costillas salían trazadas con regla.
 *
 *   ρ = η·√(1 − χ²)/χ                      lo difuso que recoge la sonda, por unidad de lo coherente
 *   eco' = eco·(1 + ρ·s)/√(1 + κ·ρ²)       s, un campo de dispersores anclado al tejido y propio de cada cara
 *
 * El denominador conserva la energía de la línea ya formada: se reparte, no se añade ganancia. No hay un número por cara: sale de la σz que
 * ya tenía, así que las fascias quedan fibrilares, la cortical casi continua y las cápsulas, finas y lisas.
 */
export const FACE_TEXTURE = defineParameters('ultrasound.faceTexture', {
  diffuseAmplitude: {
    value: 0.2,
    unit: 'fracción',
    range: [0.1, 0.5],
    evidence: 'estimado',
    sources: ['mento-rugosidad-2023', 'mohanty-dispersion-2017'],
    note:
      'η: qué fracción de amplitud de lo que la rugosidad quita al eco coherente recoge la sonda. Las fuentes respaldan que la rugosidad ' +
      'reparte el eco en ángulo, no el valor, que se eligió con la imagen: con 0,1 las fascias siguen lisas y con 0,4 la cortical costal se ' +
      'rompe en puntos. En la pleura el mismo término es 0,5 (`PLEURA_TEXTURE`), referido a su eco sin dividir por χ',
  },
  grainMm: {
    value: 1,
    unit: 'mm',
    range: [0.5, 2],
    evidence: 'estimado',
    sources: ['mento-rugosidad-2023'],
    note:
      'Correlación de la parte difusa a lo largo de la cara. Por debajo de la PSF lateral (1,4 mm de σ) el tamaño del grano que se ve es el del ' +
      'haz, como en el moteado',
  },
  grainAxialMm: {
    value: 0.4,
    unit: 'mm',
    range: [0.2, 0.8],
    evidence: 'estimado',
    sources: ['mento-rugosidad-2023'],
    note: 'Correlación a través de la cara: una fascia tiene espesor, y su eco no llega en fase de un lado al otro',
  },
  energyLoss: {
    value: 0.32,
    unit: 'fracción',
    range: [0.28, 0.36],
    evidence: 'derivado',
    sources: ['mento-rugosidad-2023'],
    note:
      'κ: energía de la parte difusa que queda tras el pulso y la PSF lateral, por unidad de la coherente (que suma en fase y no pierde). ' +
      'Integrado con el campo de dispersores y las σ del haz: 0,34 con la σ lateral de 0,6 mm de la pared y 0,29 con 0,75. Con 0,32 la ' +
      'energía de la pared entre 2 y 9 mm de hondura es la de las caras lisas (GPU, cuatro zonas)',
  },
});

const P = FACE_TEXTURE.params;
/** η vigente salvo en el barrido de calibración (`calibrationOverride`). */
export const FACE_DIFFUSE = P.diffuseAmplitude.value;
/** Sal del campo difuso; cada cara suma su número: dos fascias vecinas no se rompen en los mismos puntos. */
export const FACE_DIFFUSE_SALT = 91.7;

/** ρ: lo difuso por unidad de lo coherente en una cara con coherencia χ. */
export function faceDiffuseRatio(chi: number, eta: number = FACE_DIFFUSE): number {
  return (eta * Math.sqrt(Math.max(0, 1 - chi * chi))) / chi;
}

/** Factor complejo del eco de una cara: (1 + ρ·s)/√(1 + κ·ρ²), con s la muestra del campo difuso. */
export function faceDiffuseFactor(chi: number, s: readonly [number, number], eta: number = FACE_DIFFUSE): [number, number] {
  const rho = faceDiffuseRatio(chi, eta);
  const g = 1 / Math.sqrt(1 + P.energyLoss.value * rho * rho);
  return [(1 + rho * s[0]) * g, rho * s[1] * g];
}

/**
 * De B0 a B1 el eco de cara viaja como módulo y fase, y la fase va en la parte fraccionaria del código de la muestra (`mediumCode`, entero):
 * las cuatro componentes de la textura ya estaban ocupadas. `PHASE_SPAN` < 1 deja holgura a los dos lados del entero.
 */
const PHASE_SPAN = 0.98;
export const packPhase = (phase: number): number => 0.5 + (PHASE_SPAN * phase) / (2 * Math.PI);
export const unpackPhase = (code: number): number => ((code - Math.floor(code) - 0.5) / PHASE_SPAN) * 2 * Math.PI;

export const FACE_PHASE_GLSL = /* glsl */ `
float packPhase(float ph) { return 0.5 + ${glslFloat(PHASE_SPAN / (2 * Math.PI))} * ph; }
float unpackPhase(float code) { return (fract(code) - 0.5) * ${glslFloat((2 * Math.PI) / PHASE_SPAN)}; }
`;

/** `faceDiffuse`: módulo y fase del factor de la cara `id`; m, el punto material, y d, su distancia a la cara por la normal n. */
export const FACE_TEXTURE_GLSL = /* glsl */ `
uniform vec4 uEchoSplit; // η de las caras, √ de fracciones quieta y móvil de la neblina, fase 2kσ del retorno diafragmático
vec2 faceDiffuse(int id, float chi, vec3 m, vec3 n, float d) {
  float rho = uEchoSplit.x * sqrt(max(0.0, 1.0 - chi * chi)) / chi;
  vec3 q = m * ${glslFloat(1 / P.grainMm.value)} + n * (d * ${glslFloat(1 / P.grainAxialMm.value)});
  vec2 f = vec2(1.0, 0.0) + rho * scattererField(q, 1.0, uSeed + ${glslFloat(FACE_DIFFUSE_SALT)} + float(id));
  return vec2(length(f) * inversesqrt(1.0 + ${glslFloat(P.energyLoss.value)} * rho * rho), atan(f.y, f.x));
}
`;
