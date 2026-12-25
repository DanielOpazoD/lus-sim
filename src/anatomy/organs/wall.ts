import type { Vec3 } from '../../core/vec3';
import { Interface } from '../interfaces';
import { torsoDepth, torsoDepthGradient, torsoSkinPoint, type Torso, type WallLayersAt } from '../primitives';
import { cupolaMm, cupolaSideMm } from './lungApex';

/**
 * Pared torácica y abdominal en capas (decisión 62) como módulo de órgano (decisión 46): la geometría de
 * sus capas y de sus caras, en TS y en GLSL con los mismos nombres. Antes la pared eran tres bandas de
 * moteado uniforme (piel, grasa, músculo) sin ninguna cara; en un convexo de 3,5 MHz es una pila de líneas
 * finas brillantes que siguen la curvatura de la sonda (piel, septos, fascias, peritoneo) con huecos
 * hipoecoicos (referencias de la decisión 62).
 *
 * Coordenadas de la pared, todas del marco MATERIAL (la pared no respira: `respiratoryWeight` = 0), así
 * que lo que se construye con ellas está anclado y no hierve al mover la sonda:
 *  - d: profundidad bajo la piel, −`torsoDepth` (radial desde el eje del tronco, la métrica de las capas);
 *  - u: longitud de arco de la piel desde la línea media anterior, con signo (+x, izquierda del paciente),
 *    `wallArc` (el corte del ángulo queda en la línea media posterior, sobre la columna);
 *  - z: la craneocaudal.
 *
 * Capas, de fuera adentro (espesores del hábito): piel `skinMm`; grasa subcutánea `fatMm`, con la fascia
 * de Scarpa al 40 % de su profundidad; músculo, `muscleMm` menos la grasa preperitoneal, con dos planos
 * intermusculares ondulados en la pared lateral (oblicuo externo, interno y transverso) que se funden con
 * las vainas del recto hacia la línea media; y la grasa preperitoneal (extraperitoneal) `preperitonealMm`
 * entre la fascia transversalis y el peritoneo parietal, la cara interna de la pared. Scarpa, la fascia
 * profunda y la transversalis ondulan suavemente (`wallWave`); la piel y el peritoneo no. El espesor total no
 * cambia (el hígado, la cortina y los vasos siguen en su sitio): la grasa preperitoneal sale del músculo.
 */

/** Parámetros de las capas [ESTIMADO salvo donde se cita]. */
export const WALL = {
  /** Fascia de Scarpa: fracción de la profundidad de la grasa subcutánea (anatomía de superficie, PMC7441131). */
  scarpaFraction: 0.4,
  /**
   * Planos intermusculares de la pared lateral: distancia del primero a la fascia profunda y del segundo a
   * la transversalis, en fracción del músculo (oblicuo externo, interno y transverso: ~35/35/30 %).
   */
  planeFractions: [0.35, 0.3] as const,
  /**
   * Ondulación de los planos (mm) [ESTIMADO 0,3–0,8]: con las longitudes de onda de `wallWave`, pendiente ≤ 13°, la de las
   * fibras de un músculo peniforme. lus-sim (la pared viva): antes 0,8 con ondas de 82 a 157 mm a lo largo del tórax, más
   * largas que la imagen: los planos salían paralelos entre sí y a la piel, trazados con regla.
   */
  planeWaveMm: 0.4,
  /**
   * Ondulación de las caras internas (mm): Scarpa y fascia profunda, y la transversalis en fracción de
   * (grasa preperitoneal − 1 mm) para que la capa no baje de 1 mm. Piel y peritoneo no ondulan: el espesor
   * de la pared, y con él el hígado, no cambia. lus-sim (la pared viva) [ESTIMADO 0,4–1]: pendiente ≤ 15° con las longitudes
   * de onda de `wallWave`; Scarpa a su 40 % de la grasa no llega ni a la piel ni a la fascia profunda.
   */
  scarpaWaveMm: 0.6,
  fasciaWaveMm: 0.8,
  transversalisWaveFraction: 0.25,
  /** Transición del recto (línea media) a la pared lateral: |u| en mm (línea semilunar a 5–8 cm). */
  rectusMm: [50, 80] as const,
  /** Un plano a menos de esto (mm) de su vaina se ha fundido con ella: no dibuja cara. */
  planeMinMm: 1,
  /** Grasa preperitoneal: 15 % de la subcutánea, entre 1,5 y 4 mm. */
  preperitonealFraction: 0.15,
  preperitonealRangeMm: [1.5, 4] as const,
  /**
   * La cortical costal manda sobre las capas en el tejido blando a menos de esto (mm) de la costilla: cubre
   * el perfil de una cara de un lado (desplazamiento + alcance, 0,84 mm) con la cota de su gradiente (×1,5;
   * `wall.test.ts` lo comprueba contra `interfaceEcho.ts`, que esta capa no puede importar).
   */
  ribFacePriorityMm: 1.3,
  /**
   * Las costillas y el esternón se buscan (y mandan sobre la grasa subcutánea) desde este margen por encima de su cara
   * externa (lus-sim, decisión 16: `organs/ribcage.ts`, `ribSearchDepth`): cubre la prioridad de la cortical y la distancia
   * a la frontera de la grasa que tienen encima.
   */
  ribSearchMarginMm: 8,
  /**
   * lus-sim (decisión 17): en la pared torácica, Scarpa y la fascia profunda ondulan en proporción a la grasa hasta este
   * grosor (las caras de una grasa fina no se cruzan ni cruzan la piel: Scarpa ± 0,15 y la fascia ± 0,2 de la grasa, con
   * 0,4 entre la piel y Scarpa y 0,6 entre Scarpa y la fascia); en el abdomen, entera.
   */
  waveFatMm: 4,
  /** lus-sim (decisión 17): ondulación del plano músculo–intercostal, en fracción de la de los planos del abdomen. */
  thoraxPlaneWaveFraction: 1,
} as const;

/** Grasa preperitoneal (mm) de un hábito: una parte del espesor muscular del hábito. */
export function preperitonealMm(fatMm: number): number {
  const [lo, hi] = WALL.preperitonealRangeMm;
  return Math.min(hi, Math.max(lo, WALL.preperitonealFraction * fatMm));
}

/** Profundidades (mm bajo la piel) de las caras de la pared en un punto (u, z) de la piel. */
export interface WallDepths {
  skin: number;
  scarpa: number;
  /** Fascia profunda: fin de la grasa subcutánea. */
  fascia: number;
  /** Fascia transversalis: fin del músculo. */
  transversalis: number;
  /** Peritoneo parietal: cara interna de la pared. */
  peritoneum: number;
}

/** Perímetro de la piel (mm): 2π·M·(1 − ε²/16), el de la serie de `wallArc` (841 mm en el tronco de referencia). */
export function wallPerimeter(t: Pick<Torso, 'a' | 'b'>): number {
  const a2 = t.a * t.a;
  const b2 = t.b * t.b;
  const e = (a2 - b2) / (a2 + b2);
  return 2 * Math.PI * Math.sqrt(0.5 * (a2 + b2)) * (1 - (e * e) / 16);
}

/**
 * Número de onda (rad/mm) del armónico del perímetro más cercano a la longitud de onda λ (mm): una onda en u
 * con él es periódica en la vuelta, sin costura donde u salta de +P/2 a −P/2 (línea media posterior). Con
 * una longitud de onda cualquiera, la profundidad de las capas saltaba allí y la diferencia central del
 * gradiente de la GPU daba un eco espurio (lo halló la prueba de la salida barata de `faceGradient.test.ts`).
 */
export function wallWavenumber(lambda: number, t: Pick<Torso, 'a' | 'b'>): number {
  const P = wallPerimeter(t);
  return (2 * Math.PI * Math.floor(P / (2 * Math.PI * lambda) + 0.5)) / P;
}

/**
 * Ondulación de la cara k de la pared en (u, z) (mm de arco y craneocaudal), de amplitud unidad: dos senos de crestas
 * oblicuas y cruzadas, con longitudes de onda inconmensurables que crecen con k (0 y 1 los planos intermusculares, 2 Scarpa,
 * 3 la fascia profunda, 4 la transversalis), periódicos en u. lus-sim (la pared viva) [ESTIMADO]: a lo largo del cuerpo, de 15
 * a 31 mm y de 8 a 15 mm, el tamaño de los lóbulos de grasa y de los fascículos que empujan cada fascia (PMC7441131), para que
 * dos planos vecinos no vayan paralelos dentro de una imagen de 40–60 mm; la correlación entre capas de la pared a 0,5·D baja
 * de 0,40 a lo que miden los clips (0,07–0,30).
 */
export function wallWave(u: number, z: number, k: number, t: Pick<Torso, 'a' | 'b'>): number {
  const v = 2 * Math.PI * z;
  return (
    0.6 * Math.sin(wallWavenumber(9 + 4 * k, t) * u + v / (15 + 4 * k) + 1.3 + 2.1 * k) +
    0.4 * Math.sin(wallWavenumber(4 + k, t) * u - v / (8.3 + 1.7 * k) + 0.7 + 1.9 * k)
  );
}

/**
 * Capas de la pared en (u, z) (lus-sim, decisión 17): las de la pared torácica por región del tronco
 * (`organs/chestWall.ts`) o, sin ella, las uniformes del hábito (VExUS: todo abdomen, sin banda intercostal).
 */
export function wallLayers(t: Torso, u: number, z: number): WallLayersAt {
  if (t.chestWall) return t.chestWall.layers(u, z);
  return { skin: t.skinMm, fat: t.fatMm, muscle: t.muscleMm, pre: t.preperitonealMm, band: 0, abdomen: 1 };
}

/** Espesor total de la pared (mm, métrica radial) bajo el punto MATERIAL m: piel, grasa y músculo en su (u, z). */
export function wallTotalMm(m: Vec3, t: Torso): number {
  return t.chestWall ? t.chestWall.total(wallArc(m, t), m[2]) : t.skinMm + t.fatMm + t.muscleMm;
}

/** Espesor para la normal de la ladera: prolongación continua sin el centinela de cierre. */
export function wallSideTotalAt(t: Torso, u: number, z: number): number {
  const cw = t.chestWall;
  if (!cw) return t.skinMm + t.fatMm + t.muscleMm;
  const a = cw.cupolaSection?.(u);
  return cw.total(u, z) + (a ? cupolaSideMm(a[0], a[1], z) - cupolaMm(a[0], a[1], z) : 0);
}

/**
 * Normal exterior (unitaria) de la cara interna de la pared, la pleura parietal, en el punto MATERIAL m: −∇ de la
 * profundidad bajo ella, −torsoDepth − W(u, z) (lus-sim, decisión 17: con la pared por región la pleura se inclina
 * respecto de la piel, hasta ≈ 10° en la subida hacia la axila; sin pared torácica, la normal radial de VExUS). Analítica en
 * ∇torsoDepth y en ∇u (el gradiente del arco en las columnas radiales) y con diferencias centrales de
 * `WALL_NORMAL_STEP_MM` en la tabla (u y z): una sola `wallArc` por punto, que la pasada B la evalúa en cada muestra.
 * La cúpula (55) usa la ladera continua y el techo zTop(u), no la derivada del salto de cierre. Gemelo GLSL.
 */
export function wallInnerNormal(m: Vec3, t: Torso): Vec3 {
  if (Math.hypot(m[0], m[1]) < 1e-6) return [0, 1, 0];
  const g = torsoDepthGradient(m, t);
  let nx = g[0];
  let ny = g[1];
  let nz = 0;
  if (t.chestWall) {
    const u = wallArc(m, t);
    const h = WALL_NORMAL_STEP_MM;
    const side = (u: number, z: number): number => wallSideTotalAt(t, u, z);
    const dWdu = (side(u + h, m[2]) - side(u - h, m[2])) / (2 * h);
    const dWdz = (side(u, m[2] + h) - side(u, m[2] - h)) / (2 * h);
    const du = wallArcGradient(m, t);
    nx += dWdu * du[0];
    ny += dWdu * du[1];
    nz = dWdz;
    const a = t.chestWall.cupolaSection?.(u);
    if (a && m[2] > a[0]) {
      const dzdu = a[2];
      const roof: Vec3 = [-dzdu * du[0], -dzdu * du[1], 1];
      const lr = Math.hypot(...roof);
      const ds = (torsoDepth(m, t) + side(u, m[2])) / Math.hypot(nx, ny, nz);
      // La cara activa de la intersección ladera ∩ techo, también justo por debajo de zTop.
      if ((m[2] - a[1]) / lr > ds) return [roof[0] / lr, roof[1] / lr, roof[2] / lr];
    }
  }
  const l = Math.hypot(nx, ny, nz);
  return [nx / l, ny / l, nz / l];
}

/** Paso (mm) de las diferencias de la tabla de la pared en `wallInnerNormal`. */
const WALL_NORMAL_STEP_MM = 0.5;

/**
 * Banda intercostal (mm) en (u, z) con el descenso del diafragma `caudalMm`: la de reposo más lo que engruesa delante al
 * inspirar (lus-sim, decisión 17); 0 sin pared torácica.
 */
export function wallBand(t: Torso, u: number, z: number, caudalMm: number, L: WallLayersAt = wallLayers(t, u, z)): number {
  return t.chestWall ? L.band + t.chestWall.inspiration(u, z, caudalMm) : 0;
}

export function wallDepths(t: Torso, u: number, z: number, L: WallLayersAt = wallLayers(t, u, z)): WallDepths {
  const peritoneum = L.skin + L.fat + L.muscle;
  // lus-sim (decisión 17): en el tórax, las caras de la grasa ondulan con su grosor y la fascia endotorácica no ondula
  const ws = mixN(Math.min(1, L.fat / WALL.waveFatMm), 1, L.abdomen);
  return {
    skin: L.skin,
    scarpa: L.skin + WALL.scarpaFraction * L.fat + ws * WALL.scarpaWaveMm * wallWave(u, z, 2, t),
    fascia: L.skin + L.fat + ws * WALL.fasciaWaveMm * wallWave(u, z, 3, t),
    transversalis: peritoneum - L.pre + L.abdomen * WALL.transversalisWaveFraction * (L.pre - 1) * wallWave(u, z, 4, t),
    peritoneum,
  };
}

/** mix de GLSL: a·(1 − f) + b·f. */
const mixN = (a: number, b: number, f: number): number => a * (1 - f) + b * f;

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * Longitud de arco de la piel (mm) desde la línea media anterior hasta el ángulo elíptico del punto, con
 * signo. Serie de ∫√(a²cos²τ + b²sin²τ)dτ hasta ε³ (ε = (a² − b²)/(a² + b²)): |du/ds| = 1 a ±0,5 % en el
 * tronco de 160 × 105 mm de VExUS (el cuarto de perímetro sale 210,4 mm, el de Ramanujan); con el de 160 × 113 de lus-sim
 * (decisión 28), ε es menor y el error de la serie también.
 */
export function wallArc(m: Vec3, t: Pick<Torso, 'a' | 'b'>): number {
  const tau = Math.atan2(m[0] / t.a, m[1] / t.b);
  const a2 = t.a * t.a;
  const b2 = t.b * t.b;
  const M = Math.sqrt(0.5 * (a2 + b2));
  const e = (a2 - b2) / (a2 + b2);
  return (
    M *
    (tau * (1 - (e * e) / 16) +
      Math.sin(2 * tau) * (e / 4 + (3 * e * e * e) / 128) -
      ((e * e) / 64) * Math.sin(4 * tau) +
      ((e * e * e) / 384) * Math.sin(6 * tau))
  );
}

/**
 * El ángulo del tronco cuya piel está en el arco u (la inversa de `wallArc`, por bisección): la φ de la sonda sobre un punto del mapa
 * pleural (u, z), donde van la aireación (`physiology/lungAeration.ts`) y las lesiones (`physiology/lungLesions.ts`).
 */
export function phiAtWallArc(u: number, t: Torso): number {
  let lo = 0;
  let hi = Math.PI;
  const au = Math.abs(u);
  for (let i = 0; i < 40; i++) {
    const mid = 0.5 * (lo + hi);
    if (Math.abs(wallArc(torsoSkinPoint(Math.PI / 2 - mid, 0, t), t)) < au) lo = mid;
    else hi = mid;
  }
  return Math.PI / 2 - Math.sign(u) * 0.5 * (lo + hi);
}

/** Gradiente del arco de la elipse: las columnas siguen radiales, no normales a la piel. */
export function wallArcGradient(m: Vec3, t: Pick<Torso, 'a' | 'b'>): Vec3 {
  const tau = Math.atan2(m[0] / t.a, m[1] / t.b);
  const rho = Math.max(1e-6, Math.hypot(m[0] / t.a, m[1] / t.b));
  const a2 = t.a * t.a,
    b2 = t.b * t.b;
  const e = (a2 - b2) / (a2 + b2);
  const d =
    Math.sqrt(0.5 * (a2 + b2)) *
    (1 -
      (e * e) / 16 +
      Math.cos(2 * tau) * (e / 2 + (3 * e * e * e) / 64) -
      ((e * e) / 16) * Math.cos(4 * tau) +
      ((e * e * e) / 64) * Math.cos(6 * tau));
  return [(d * Math.cos(tau)) / (t.a * rho), (-d * Math.sin(tau)) / (t.b * rho), 0];
}

/**
 * Profundidad (mm bajo la piel) del plano intermuscular `i` (0: oblicuo externo/interno, 1: interno/
 * transverso) en (u, z), continua: hacia el recto se acerca a su vaina, y donde queda a menos de
 * `planeMinMm` de ella (`wallPlaneGap`) se ha fundido con ella y no dibuja cara.
 *
 * lus-sim (decisión 17): en el tórax el primero se funde con la fascia profunda y el segundo es el plano músculo–intercostal,
 * la banda intercostal (`wallBand`, que engruesa al inspirar) sobre la fascia endotorácica (la transversalis de la tabla);
 * bajo el reborde costal pasan a los del abdomen.
 */
export function wallPlaneDepth(
  u: number,
  z: number,
  i: number,
  t: Torso,
  w: WallDepths = wallDepths(t, u, z),
  caudalMm = 0,
  Lw: WallLayersAt = wallLayers(t, u, z),
): number {
  const M = w.transversalis - w.fascia;
  const L = smooth(WALL.rectusMm[0], WALL.rectusMm[1], Math.abs(u));
  const wave = WALL.planeWaveMm * wallWave(u, z, i, t);
  const abdomen = i === 0 ? w.fascia + WALL.planeFractions[0] * L * M + wave : w.transversalis - WALL.planeFractions[1] * L * M + wave;
  const thorax = i === 0 ? w.fascia : w.transversalis - wallBand(t, u, z, caudalMm, Lw) + WALL.thoraxPlaneWaveFraction * wave;
  return mixN(thorax, abdomen, Lw.abdomen);
}

/** Distancia (mm) del plano `i` a su vaina (la fascia profunda o la transversalis): < `planeMinMm`, fundido. */
export function wallPlaneGap(depth: number, i: number, w: WallDepths): number {
  return i === 0 ? depth - w.fascia : w.transversalis - depth;
}

/**
 * Cara que dibuja una muestra de la pared a la profundidad d (piel, grasa, músculo o grasa preperitoneal) y
 * el valor de su distancia: la capa más cercana (a igualdad, la de fuera). `ribD` es la distancia a la
 * costilla ósea más cercana (1e3 si no hay): en el tejido blando bajo la fascia profunda manda la cortical.
 */
export function wallFace(d: number, u: number, z: number, ribD: number, t: Torso, caudalMm = 0): [Interface, number] {
  const Lw = wallLayers(t, u, z);
  const w = wallDepths(t, u, z, Lw);
  if (d < w.skin) return [Interface.SkinFat, w.skin - d];
  // el tejido blando junto a una costilla ósea dibuja su cortical, también la grasa subcutánea
  if (ribD < WALL.ribFacePriorityMm) return [Interface.RibCortex, ribD];
  let face = Interface.SkinFat;
  let best = 1e3;
  const offer = (f: Interface, dist: number): void => {
    if (dist < best) {
      face = f;
      best = dist;
    }
  };
  if (d < w.fascia) {
    offer(Interface.SkinFat, d - w.skin);
    offer(Interface.Scarpa, Math.abs(d - w.scarpa));
    offer(Interface.DeepFascia, w.fascia - d);
  } else if (d < w.transversalis) {
    offer(Interface.DeepFascia, d - w.fascia);
    offer(Interface.Transversalis, w.transversalis - d);
    for (let i = 0; i < 2; i++) {
      const wp = wallPlaneDepth(u, z, i, t, w, caudalMm, Lw);
      if (wallPlaneGap(wp, i, w) >= WALL.planeMinMm) offer(i === 0 ? Interface.ObliquePlane : Interface.TransversusPlane, Math.abs(d - wp));
    }
  } else {
    offer(Interface.Transversalis, d - w.transversalis);
    offer(Interface.Peritoneum, w.peritoneum - d);
  }
  return [face, best];
}

/**
 * Distancia con signo a la cara de pared `face` (su gradiente es la normal que usa el eco): la profundidad
 * menos la de la capa, continua (los planos intermusculares, sin el corte de su fusión: el gradiente de la
 * GPU es una diferencia central y un salto en la distancia lo dispararía). Gemelo de la GLSL.
 */
export function wallFaceSd(m: Vec3, face: Interface, t: Torso, caudalMm = 0): number {
  const d = -torsoDepth(m, t);
  const u = wallArc(m, t);
  const Lw = wallLayers(t, u, m[2]);
  const w = wallDepths(t, u, m[2], Lw);
  switch (face) {
    case Interface.SkinFat:
      return d - w.skin;
    case Interface.Scarpa:
      return d - w.scarpa;
    case Interface.DeepFascia:
      return d - w.fascia;
    case Interface.Transversalis:
      return d - w.transversalis;
    case Interface.Peritoneum:
      return d - w.peritoneum;
    default:
      return d - wallPlaneDepth(u, m[2], face === Interface.ObliquePlane ? 0 : 1, t, w, caudalMm, Lw);
  }
}

/**
 * Gemelo GLSL (usa uTorso, torsoDepth y, lus-sim (decisión 17), las capas de `wallLayersAt`/`wallTotalAt` de
 * `organs/chestWall.ts`, con uWall = (piel, grasa, músculo, preperitoneal) del abdomen). lus-sim (decisión 16): las funciones
 * de las costillas pasan a `organs/ribcage.ts`.
 */
export const WALL_GLSL = /* glsl */ `
#define WALL_SCARPA_FRACTION ${WALL.scarpaFraction.toFixed(4)}
#define WALL_PLANE_F0 ${WALL.planeFractions[0].toFixed(4)}
#define WALL_PLANE_F1 ${WALL.planeFractions[1].toFixed(4)}
#define WALL_PLANE_WAVE_MM ${WALL.planeWaveMm.toFixed(4)}
#define WALL_SCARPA_WAVE_MM ${WALL.scarpaWaveMm.toFixed(4)}
#define WALL_FASCIA_WAVE_MM ${WALL.fasciaWaveMm.toFixed(4)}
#define WALL_TR_WAVE_FRACTION ${WALL.transversalisWaveFraction.toFixed(4)}
#define WALL_RECTUS_MM0 ${WALL.rectusMm[0].toFixed(4)}
#define WALL_RECTUS_MM1 ${WALL.rectusMm[1].toFixed(4)}
#define WALL_PLANE_MIN_MM ${WALL.planeMinMm.toFixed(4)}
#define WALL_RIB_PRIORITY_MM ${WALL.ribFacePriorityMm.toFixed(4)}
#define WALL_WAVE_FAT_MM ${WALL.waveFatMm.toFixed(4)}
#define WALL_THORAX_PLANE_WAVE ${WALL.thoraxPlaneWaveFraction.toFixed(4)}
#define WALL_NORMAL_STEP ${WALL_NORMAL_STEP_MM.toFixed(4)}
float wallArc(vec3 m) {
  float tau = atan(m.x / uTorso.x, m.y / uTorso.y);
  float a2 = uTorso.x * uTorso.x;
  float b2 = uTorso.y * uTorso.y;
  float M = sqrt(0.5 * (a2 + b2));
  float e = (a2 - b2) / (a2 + b2);
  return M * (tau * (1.0 - e * e / 16.0) + sin(2.0 * tau) * (e / 4.0 + 3.0 * e * e * e / 128.0)
    - e * e / 64.0 * sin(4.0 * tau) + e * e * e / 384.0 * sin(6.0 * tau));
}
float wallPerimeter() {
  float a2 = uTorso.x * uTorso.x;
  float b2 = uTorso.y * uTorso.y;
  float e = (a2 - b2) / (a2 + b2);
  return 6.2831853 * sqrt(0.5 * (a2 + b2)) * (1.0 - e * e / 16.0);
}
float wallWavenumber(float lambda, float P) {
  return 6.2831853 * floor(P / (6.2831853 * lambda) + 0.5) / P;
}
float wallWave(float u, float z, float k, float P) {
  float v = 6.2831853 * z;
  return 0.6 * sin(wallWavenumber(9.0 + 4.0 * k, P) * u + v / (15.0 + 4.0 * k) + 1.3 + 2.1 * k)
    + 0.4 * sin(wallWavenumber(4.0 + k, P) * u - v / (8.3 + 1.7 * k) + 0.7 + 1.9 * k);
}
// (Scarpa, fascia profunda, transversalis, peritoneo) en (u, z) con las capas L = (piel, grasa, músculo, preperitoneal) y
// el peso del abdomen (lus-sim, decisión 17: la pared torácica por región, organs/chestWall.ts)
vec4 wallDepthsOf(float u, float z, vec4 L, float abd) {
  float P = wallPerimeter();
  float peritoneum = L.x + L.y + L.z;
  float ws = mix(min(1.0, L.y / WALL_WAVE_FAT_MM), 1.0, abd);
  return vec4(L.x + WALL_SCARPA_FRACTION * L.y + ws * WALL_SCARPA_WAVE_MM * wallWave(u, z, 2.0, P),
              L.x + L.y + ws * WALL_FASCIA_WAVE_MM * wallWave(u, z, 3.0, P),
              peritoneum - L.w + abd * WALL_TR_WAVE_FRACTION * (L.w - 1.0) * wallWave(u, z, 4.0, P),
              peritoneum);
}
vec4 wallDepths(float u, float z) {
  vec4 e;
  vec4 L = wallLayersAt(u, z, e);
  return wallDepthsOf(u, z, L, e.z);
}
// plano intermuscular i con las profundidades w y extra e = (banda, engrosamiento inspiratorio, peso del abdomen, 0)
float wallPlaneDepth(float u, float z, int i, vec4 w, vec4 e) {
  float M = w.z - w.y;
  float L = smoothstep(WALL_RECTUS_MM0, WALL_RECTUS_MM1, abs(u));
  float wave = WALL_PLANE_WAVE_MM * wallWave(u, z, float(i), wallPerimeter());
  float abdomen = i == 0 ? w.y + WALL_PLANE_F0 * L * M + wave : w.z - WALL_PLANE_F1 * L * M + wave;
  float thorax = i == 0 ? w.y : w.z - (e.x + e.y) + WALL_THORAX_PLANE_WAVE * wave;
  return mix(thorax, abdomen, e.z);
}
float wallPlaneGap(float depth, int i, vec4 w) {
  return i == 0 ? depth - w.y : w.z - depth;
}
// (cara, valor de su distancia) de una muestra de la pared a la profundidad d; ribD: costilla ósea más cercana
vec2 wallFace(float d, float u, float z, float ribD) {
  vec4 e;
  vec4 L = wallLayersAt(u, z, e);
  float skin = L.x;
  vec4 w = wallDepthsOf(u, z, L, e.z);
  if (d < skin) return vec2(float(IF_SKIN_FAT), skin - d);
  if (ribD < WALL_RIB_PRIORITY_MM) return vec2(float(IF_RIB), ribD);
  float face = float(IF_SKIN_FAT);
  float best = 1e3;
  if (d < w.y) {
    best = d - skin;
    float ds = abs(d - w.x);
    if (ds < best) { face = float(IF_SCARPA); best = ds; }
    float df = w.y - d;
    if (df < best) { face = float(IF_DEEP_FASCIA); best = df; }
  } else if (d < w.z) {
    face = float(IF_DEEP_FASCIA);
    best = d - w.y;
    float dt = w.z - d;
    if (dt < best) { face = float(IF_TRANSVERSALIS); best = dt; }
    for (int i = 0; i < 2; i++) {
      float wp = wallPlaneDepth(u, z, i, w, e);
      if (wallPlaneGap(wp, i, w) < WALL_PLANE_MIN_MM) continue;
      float dp = abs(d - wp);
      if (dp < best) { face = float(i == 0 ? IF_OBLIQUE_PLANE : IF_TRANSVERSUS_PLANE); best = dp; }
    }
  } else {
    face = float(IF_TRANSVERSALIS);
    best = d - w.z;
    float dp = w.w - d;
    if (dp < best) { face = float(IF_PERITONEUM); best = dp; }
  }
  return vec2(face, best);
}
float wallFaceSd(vec3 m, int face) {
  float d = -torsoDepth(m);
  float u = wallArc(m);
  vec4 e;
  vec4 L = wallLayersAt(u, m.z, e);
  vec4 w = wallDepthsOf(u, m.z, L, e.z);
  if (face == IF_SKIN_FAT) return d - L.x;
  if (face == IF_SCARPA) return d - w.x;
  if (face == IF_DEEP_FASCIA) return d - w.y;
  if (face == IF_TRANSVERSALIS) return d - w.z;
  if (face == IF_PERITONEUM) return d - w.w;
  return d - wallPlaneDepth(u, m.z, face == IF_OBLIQUE_PLANE ? 0 : 1, w, e);
}
// Espesor total de la pared bajo el punto MATERIAL m (lus-sim, decisión 17). Gemelo: wallTotalMm
float wallTotalMm(vec3 m) { return wallTotalAt(wallArc(m), m.z); }
float wallSideTotalAt(float u, float z) {
  if (z <= uCupola.x) return wallTotalAt(u, z);
  return wallTotalOf(wallColumnTexel(u), z) + cupolaSideMm(wallCupolaSection(u).xy, z) - wallFossaMm(u, z);
}
// Normal exterior de la cara interna de la pared (la pleura parietal): −∇ de la profundidad bajo ella, analítica en
// ∇torsoDepth y ∇u y con diferencias de la tabla en u y z. Gemelo: wallInnerNormal
vec3 wallInnerNormal(vec3 m) {
  float r = length(m.xy);
  if (r < 1e-6) return vec3(0.0, 1.0, 0.0);
  float rho = max(1e-6, length(m.xy / uTorso.xy));
  vec2 g = r < 1e-6 ? vec2(0.0, 1.0) : m.xy / r * (1.0 - 1.0 / rho) + r / (rho * rho * rho) * m.xy / (uTorso.xy * uTorso.xy);
  float u = wallArc(m);
  float h = WALL_NORMAL_STEP;
  float dWdu = (wallSideTotalAt(u + h, m.z) - wallSideTotalAt(u - h, m.z)) / (2.0 * h);
  float dWdz = (wallSideTotalAt(u, m.z + h) - wallSideTotalAt(u, m.z - h)) / (2.0 * h);
  float tau = atan(m.x / uTorso.x, m.y / uTorso.y);
  vec2 ab2 = uTorso.xy * uTorso.xy;
  float e = (ab2.x - ab2.y) / (ab2.x + ab2.y);
  float duDt = sqrt(0.5 * (ab2.x + ab2.y)) * (1.0 - e*e/16.0 + cos(2.0*tau)*(e/2.0 + 3.0*e*e*e/64.0) - e*e/16.0*cos(4.0*tau) + e*e*e/64.0*cos(6.0*tau));
  vec2 du = duDt * vec2(cos(tau), -sin(tau)) / (uTorso.xy * rho);
  vec3 n = vec3(g + dWdu * du, dWdz);
  vec3 a = m.z > uCupola.x ? wallCupolaSection(u) : vec3(1e4, 1e4, 0.0);
  if (m.z > a.x) {
    float dzdu = a.z;
    vec3 roof = vec3(-dzdu * du, 1.0);
    float ds = (torsoDepth(m) + wallSideTotalAt(u, m.z)) / length(n);
    if ((m.z - a.y) / length(roof) > ds) return normalize(roof);
  }
  return normalize(n);
}
`;
