import { BRONCHOGRAM_GLSL } from '../anatomy/organs/bronchogram';
import { PLEURAL_FIBRIN_GLSL } from '../anatomy/organs/pleuralFibrin';
import { FACE_PHASE_GLSL } from './faceTexture';

/**
 * El campo del medio de la imagen, en dos programas (GLSL; decisión 74). Hasta entonces iba entero dentro de la pasada B, que con las lesiones
 * dejó de caber: el compilador pone cada llamada en línea, `classifyWith` entra tres veces (el plano central y los dos planos de
 * elevación) y el programa resultante mataba el proceso gráfico de SwiftShader en x86 y perdía muestras en la GPU de Apple
 * (lo medido, en `shaderLimits.test.ts`). El reparto sigue la única dependencia que hay, la del centro a los lados:
 *
 *   B0 `mediumCore`  el plano central: clasificación, moteado y eco de interfaz (con el gradiente de la cara);
 *   B1 `mediumField` los dos planos de elevación, y con ellos el campo del medio completo;
 *   B  lo lee con `texelFetch` en su misma muestra y le aplica la transmisión, el gas, la pleura y el pulmón.
 *
 * Entre B0 y B1 viaja un vec4 en float32, sin filtro, así que nada se redondea por el camino: el moteado central (re, im), el eco de
 * interfaz (su módulo) y un código cuya parte entera es lo que los lados necesitan del centro (`mediumCode`) y cuya parte fraccionaria es la
 * fase de ese eco (decisión 89, `faceTexture.ts`).
 */

/** El código de B0: el tejido, más esto si los lados son del mismo (el centro está lejos de toda frontera)… */
export const MEDIUM_SAME = 64;
/** …y más esto si la muestra ve la cortina pulmonar (`withCurtain`: sobre la pleura; bajo ella, lo de detrás de la lámina). */
export const MEDIUM_CURTAIN = 128;

/**
 * Funciones de B0 y B1 comunes a las dos miradas (van detrás de `classifyWith` y de `fieldFor`). `MEDIUM_NONE` marca la muestra sin
 * tejido que dibujar: la que da casi entera en el pulmón, o la que queda fuera del alcance de la mirada dirigida.
 */
export const MEDIUM_CODE_GLSL = /* glsl */ `${FACE_PHASE_GLSL}
const vec4 MEDIUM_NONE = vec4(0.0, 0.0, 0.0, -1.0);
// Si el plano central está lejos de toda interfaz (bd > desplazamiento), el tejido de los lados es el suyo y se ahorra clasificarlos
float mediumCode(Cls c, float se, bool withCurtain) {
  return float(c.tissue + (c.bd > se + 0.5 ? ${MEDIUM_SAME} : 0) + (withCurtain ? ${MEDIUM_CURTAIN} : 0));
}
`;

/**
 * Lo que B1 hace igual en las dos miradas con los tres planos de elevación (¼ ½ ¼, fasor del central): los grumos (decisión 56), el
 * pulmón sin aire con los bronquios que lo cruzan (organs/bronchogram.ts) y el eco de interfaz que trae B0 (decisión 57:
 * se suma como fasor, antes de la transmisión; su parte difusa no llega en fase, decisión 89).
 */
export const MEDIUM_JOIN_GLSL = /* glsl */ `${BRONCHOGRAM_GLSL}${PLEURAL_FIBRIN_GLSL}${FACE_PHASE_GLSL}
vec2 mediumJoin(vec2 f0, vec2 f1, vec2 f2, vec2 echo, vec3 m, vec3 dir, float se, int tissue, vec3 beamElev) {
  float sideMag = 0.5 * length(f0) + 0.25 * (length(f1) + length(f2));
  vec2 field = length(f0) > 1e-6 ? f0 * (sideMag / length(f0)) : f0;
  float clump = uTissueClump4[tissue / 4][tissue % 4];
  if (clump > 0.0) field *= anchoredClump(m, se, clump, float(tissue) * TISSUE_SALT_STEP);
  // el pulmón sin aire y los bronquios con aire que lo cruzan (organs/bronchogram.ts), anclados al pulmón
  if (tissue == T_AIRLESS) field = airlessField(field, lungAnchor(m), wallArc(m), dir);
  // el líquido pleural con lo que lleva dentro (organs/pleuralFibrin.ts)
  if (tissue == T_PLEURAL_FLUID) field = pleuralFluidField(field, m, dir, se, beamElev);
  float ph = unpackPhase(echo.y);
  return field + echo.x * vec2(cos(ph), sin(ph));
}
`;

/**
 * B0 de la mirada 0: el plano central del medio en p. Clasificación (withCurtain = false bajo la pleura de la cortina: lo de detrás
 * de la lámina), moteado y eco de interfaz. Una llamada por programa y fuera de bucles: `faceGradient`, en el eco, es el código más
 * pesado de la imagen. La jacobiana de la compresión de la sonda en p (decisión 63) lleva al mundo la incidencia del eco y de la
 * textura de la pared, en los tres planos.
 */
export const MEDIUM_CORE_GLSL = /* glsl */ `${MEDIUM_CODE_GLSL}
vec4 mediumCore(vec3 p, vec3 dir, float r, float se, bool withCurtain, vec3 beamElev, vec3 beamCenter) {
  vec3 m = toMaterial(p);
  Warp w = warpAt(p);
  Cls c = classifyWith(m, withCurtain);
  vec2 f0 = fieldFor(m, se, c.tissue, normalize(p - beamCenter), w);
  vec2 echo = interfaceEcho(c, m, dir, r, se, w, beamElev);
  return vec4(f0, echo.x, mediumCode(c, se, withCurtain) + packPhase(echo.y));
}
`;

/** B1 de la mirada 0: los planos de elevación (a ±σe del central) y el campo del medio completo. */
export const MEDIUM_SIDES_GLSL = /* glsl */ `${MEDIUM_JOIN_GLSL}
// Plano lateral en elevación. Bajo la pleura de la cortina (decisión 61) el tejido es el de detrás de la lámina de pulmón
// (withCurtain = false). Una sola llamada a fieldFor (se inlinea una vez por plano, no dos).
vec2 sampleSide(vec3 p, float se, int center, bool same, bool withCurtain, Warp w, vec3 beamCenter) {
  vec3 m = toMaterial(p);
  int t = same ? center : classifyWith(m, withCurtain).tissue;
  return fieldFor(m, se, t, normalize(p - beamCenter), w);
}
vec2 mediumField(vec4 core, vec3 p, vec3 dir, float se, vec3 beamElev, vec3 beamCenter) {
  int code = int(core.w);
  int tissue = code % ${MEDIUM_SAME};
  bool same = code % ${MEDIUM_CURTAIN} >= ${MEDIUM_SAME};
  bool withCurtain = code >= ${MEDIUM_CURTAIN};
  Warp w = warpAt(p);
  vec2 f1 = sampleSide(p + beamElev * se, se, tissue, same, withCurtain, w, beamCenter);
  vec2 f2 = sampleSide(p - beamElev * se, se, tissue, same, withCurtain, w, beamCenter);
  return mediumJoin(core.xy, f1, f2, core.zw, toMaterial(p), dir, se, tissue, beamElev);
}
`;

/** B0 de una mirada dirigida (decisión 58): `mediumCore` con la fase de la mirada por nodo (ph0 y su gradiente g). */
export const MEDIUM_CORE_STEERED_GLSL = /* glsl */ `${MEDIUM_CODE_GLSL}
vec4 mediumCorePh(vec3 p, vec3 dir, float r, float se, bool withCurtain, float ph0, vec3 g, vec3 beamElev, vec3 beamCenter) {
  vec3 m = toMaterial(p);
  Warp w = warpAt(p);
  Cls c = classifyWith(m, withCurtain);
  vec2 f0 = fieldForPh(m, se, c.tissue, ph0, g, normalize(p - beamCenter), w);
  vec2 echo = interfaceEcho(c, m, dir, r, se, w, beamElev);
  return vec4(f0, echo.x, mediumCode(c, se, withCurtain) + packPhase(echo.y));
}
`;

/** B1 de una mirada dirigida: `mediumField` con la fase de la mirada por nodo. */
export const MEDIUM_SIDES_STEERED_GLSL = /* glsl */ `${MEDIUM_JOIN_GLSL}
vec2 sampleSidePh(vec3 p, float se, int center, bool same, float ph0, vec3 g, bool withCurtain, Warp w, vec3 beamCenter) {
  vec3 m = toMaterial(p);
  int t = same ? center : classifyWith(m, withCurtain).tissue;
  return fieldForPh(m, se, t, ph0, g, normalize(p - beamCenter), w);
}
vec2 mediumFieldPh(vec4 core, vec3 p, vec3 dir, float se, float ph0, vec3 g, vec3 beamElev, vec3 beamCenter) {
  int code = int(core.w);
  int tissue = code % ${MEDIUM_SAME};
  bool same = code % ${MEDIUM_CURTAIN} >= ${MEDIUM_SAME};
  bool withCurtain = code >= ${MEDIUM_CURTAIN};
  Warp w = warpAt(p);
  vec2 f1 = sampleSidePh(p + beamElev * se, se, tissue, same, ph0, g, withCurtain, w, beamCenter);
  vec2 f2 = sampleSidePh(p - beamElev * se, se, tissue, same, ph0, g, withCurtain, w, beamCenter);
  return mediumJoin(core.xy, f1, f2, core.zw, toMaterial(p), dir, se, tissue, beamElev);
}
`;
