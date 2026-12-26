import { ribLineArc, ribTableZ, sternumHalfWidth } from '../anatomy/organs/ribcage';
import { wallArc } from '../anatomy/organs/wall';
import { torsoSkinPoint } from '../anatomy/primitives';
import type { AnatomyScene } from '../anatomy/scene';
import { THORAX_LINE_NAMES, thoraxLinePhi, type ThoraxLine } from '../anatomy/thoraxLines';
import type { Side, SiteLine, Zone } from '../lus/protocols';
import type { ProbePose } from '../probe/probe';

/**
 * Dónde está la sonda sobre el tórax (lus-sim, decisión 56): el lado, la línea, el espacio intercostal o la costilla bajo su centro y
 * la zona del protocolo. Funciones puras de la escena y la pose: leen la misma parrilla que la imagen y no la cambian. La
 * coordenada de vuelta es θ = |φ − π/2|, el ángulo desde la línea media anterior (0) hasta la posterior (π), igual en los dos lados.
 */
export type ThoraxRegion = 'anterior' | 'lateral' | 'posterior';

export interface ProbeLocation {
  side: Side;
  region: ThoraxRegion;
  /** La línea del tórax más próxima por la piel. */
  line: ThoraxLine;
  /**
   * `thorax`: sobre la parrilla; `below`: bajo el reborde. En la línea media: `notch` (la escotadura yugular), `sternum`, `epigastrium`
   * y `spine`. Sobre la 1.ª costilla: por delante, `infraclavicular`, `clavicle` y `supraclavicular`; en el resto, `above`.
   */
  area: 'thorax' | 'below' | 'notch' | 'sternum' | 'epigastrium' | 'spine' | 'infraclavicular' | 'clavicle' | 'supraclavicular' | 'above';
  /**
   * El espacio intercostal que contiene el centro (entre las líneas medias de dos costillas que llegan a la línea); null fuera de la
   * parrilla y en la mitad de abajo de la última costilla de la línea: debajo no hay espacio (en la escapular y la paravertebral, la
   * 12.ª: hay 11).
   */
  ics: number | null;
  /** La costilla cuyo ancho contiene el centro; null si está en el espacio. */
  rib: number | null;
  /** Bajo el centro, la costilla `rib` es ya su cartílago (por dentro de la unión condrocostal). */
  cartilage: boolean;
}

const sideSign = (s: Side): -1 | 1 => (s === 'right' ? -1 : 1);
const sideOf = (phi: number): Side => (Math.cos(phi) < 0 ? 'right' : 'left');
/** θ de una pose: el ángulo desde la línea media anterior, en [0, π]. */
const thetaOf = (phi: number): number => Math.acos(Math.max(-1, Math.min(1, Math.sin(phi))));
const phiOf = (theta: number, side: Side): number => Math.PI / 2 - sideSign(side) * theta;
const lineTheta = (scene: AnatomyScene, line: ThoraxLine): number => thetaOf(thoraxLinePhi(line, scene.torso, -1));
/** Arco de piel (mm) desde la línea media anterior hasta θ. */
const skinArc = (scene: AnatomyScene, theta: number): number =>
  Math.abs(wallArc(torsoSkinPoint(phiOf(theta, 'left'), 0, scene.torso), scene.torso));

/** Una costilla bajo la piel en θ: la altura (mm) de su línea media (donde no llega, la de su extremo), su semialto y si es cartílago. */
interface RibUnder {
  z: number;
  reaches: boolean;
  half: number;
  cartilage: boolean;
}

function ribHeight(scene: AnatomyScene, n: number, theta: number, side: Side): RibUnder {
  const k = scene.ribs.findIndex((r) => r.number === n && r.side === sideSign(side));
  const rib = scene.ribs[k];
  const au = ribLineArc(phiOf(theta, side), scene.torso, scene.ribCage);
  const clamped = Math.max(rib.uEnd, Math.min(rib.uPost, au));
  const reaches = au === clamped;
  return { z: ribTableZ(scene.ribCage, k, clamped), reaches, half: rib.halfWidth, cartilage: reaches && au < rib.uCc };
}

/** Alturas (mm) del borde inferior y del superior de la clavícula en θ; más allá de sus extremos, las del extremo. */
function clavicleHeights(scene: AnatomyScene, theta: number): [number, number] {
  const c = scene.ribCage.clavicle;
  const s = Math.max(0, Math.min(1, (skinArc(scene, theta) - c.u0) / (c.u1 - c.u0)));
  const z = c.z0 + c.rise * s;
  return [z - c.radius, z + c.radius];
}

export function locateProbe(scene: AnatomyScene, pose: Pick<ProbePose, 'phi' | 'z'>): ProbeLocation {
  const side = sideOf(pose.phi);
  const theta = thetaOf(pose.phi);
  const arc = skinArc(scene, theta);
  const anterior = lineTheta(scene, 'anteriorAxillary');
  const posterior = lineTheta(scene, 'posteriorAxillary');
  const region: ThoraxRegion = theta < anterior - 1e-9 ? 'anterior' : theta <= posterior + 1e-9 ? 'lateral' : 'posterior';
  let line: ThoraxLine = 'parasternal';
  let best = Infinity;
  for (const l of THORAX_LINE_NAMES) {
    const d = Math.abs(skinArc(scene, lineTheta(scene, l)) - arc);
    if (d < best) {
      best = d;
      line = l;
    }
  }
  const at = { side, region, line, ics: null, rib: null, cartilage: false };
  const sternum = scene.ribCage.sternum;
  const x = Math.abs(scene.torso.a * Math.cos(pose.phi));
  if (region === 'anterior' && pose.z <= sternum.zTop && pose.z >= sternum.zTip && x <= sternumHalfWidth(pose.z, scene.ribCage))
    return { ...at, area: 'sternum' };
  const heights = Array.from({ length: 12 }, (_, i) => ribHeight(scene, i + 1, theta, side));
  const first = heights.findIndex((h) => h.reaches);
  // entre el cuerpo del esternón (que acaba en z 0) y los cartílagos queda 1 mm sin costilla: sigue siendo el esternón
  if (first < 0) {
    const front = pose.z > sternum.zTop ? 'notch' : pose.z >= 0 ? 'sternum' : 'epigastrium';
    return { ...at, area: region === 'posterior' ? 'spine' : front };
  }
  // las costillas de arriba que no llegan hasta aquí (junto al manubrio o a la columna) separan igual los espacios, a la altura de su
  // extremo; las de abajo, no: bajo el reborde ya no hay espacios
  for (let i = 0; i < 12; i++) {
    const { z, reaches, half, cartilage } = heights[i];
    if (i > first && !reaches) continue;
    if (reaches && Math.abs(pose.z - z) <= half) {
      // la costilla y el espacio del lado del que está el centro; por debajo de la última que llega a la línea, ninguno
      const ics = pose.z > z && i > 0 ? i : heights[i + 1]?.reaches ? i + 1 : null;
      return { ...at, area: 'thorax', rib: i + 1, ics, cartilage };
    }
    if (pose.z <= z) continue;
    if (i > 0) return { ...at, area: 'thorax', ics: i };
    if (region !== 'anterior') return { ...at, area: 'above' };
    const [bottom, top] = clavicleHeights(scene, theta);
    return { ...at, area: pose.z > top ? 'supraclavicular' : pose.z >= bottom ? 'clavicle' : 'infraclavicular' };
  }
  return { ...at, area: 'below' };
}

/** Lo que se busca con la sonda: las zonas de un protocolo o los puntos del BLUE. */
export interface ZoneSet {
  readonly id: string;
  readonly zones: readonly Zone[];
}

/** El sector de piel de una zona: entre dos ángulos y entre las líneas medias de la costilla de arriba y la de abajo. */
export interface ZoneSpan {
  side: Side;
  thetaMin: number;
  thetaMax: number;
  icsMin: number;
  icsMax: number;
  /** El borde de arriba es el inferior de la clavícula, no la costilla de `icsMin`. */
  fromClavicle?: boolean;
  /** Por dentro de este ángulo la zona acaba un espacio antes: allí, junto al esternón, está el corazón. */
  heartTheta?: number;
  /** Dónde se apoya la sonda si no es a media anchura: en la zona posterior superior, la mitad de fuera la tapa la escápula. */
  restTheta?: number;
}

const SITE_LINES: readonly SiteLine[] = THORAX_LINE_NAMES;
/** Cuánto se acerca una zona posterior a la columna desde la línea paravertebral (mm): la sonda cubre las apófisis transversas, no las espinosas. */
const SPINE_MARGIN_MM = 12;

/** El sector de una zona: su área (`Zone.extent`) o, en los protocolos por sitios, hasta la mitad de la distancia a las líneas vecinas. */
export function zoneSpan(scene: AnatomyScene, zone: Zone): ZoneSpan {
  const T = SITE_LINES.map((l) => lineTheta(scene, l));
  // por dentro, el borde del manubrio, lo más ancho del esternón (27 mm): la paraesternal (54 mm) dejaría sus sitios en el borde
  const sternal = Math.asin(Math.min(1, scene.ribCage.sternum.halfWidthTop / scene.torso.a));
  if (zone.extent) {
    const { face } = zone.extent;
    const anterior = face === 'anterior';
    // las dos axilares son de la zona lateral: allí tiene sus sitios
    const [thetaMin, thetaMax] =
      face === 'posterior' ? [T[4] + 1e-3, T[6] + SPINE_MARGIN_MM / scene.torso.a] : anterior ? [sternal, T[2]] : [T[2], T[4]];
    const [icsMin, icsMax] = zone.extent.ics;
    const span: ZoneSpan = { side: zone.side, thetaMin, thetaMax, icsMin, icsMax, fromClavicle: anterior && icsMin === 1 };
    // el área sigue a los sitios: sin sitio paraesternal en el último espacio, ese espacio empieza a medio camino de la medioclavicular
    if (anterior && !zone.sites.some((s) => s.line === 'parasternal' && s.ics === icsMax)) span.heartTheta = (T[0] + T[1]) / 2;
    if (face === 'posterior' && zone.sites.every((s) => s.line === 'paravertebral')) span.restTheta = T[6];
    return span;
  }
  const used = zone.sites.map((s) => SITE_LINES.indexOf(s.line));
  const [lo, hi] = [Math.min(...used), Math.max(...used)];
  const ics = zone.sites.map((s) => s.ics);
  return {
    side: zone.side,
    thetaMin: lo === 0 ? sternal : (T[lo - 1] + T[lo]) / 2,
    thetaMax: hi === 4 ? T[4] + (T[4] - T[3]) / 2 : (T[hi] + T[hi + 1]) / 2,
    icsMin: Math.min(...ics),
    icsMax: Math.max(...ics),
  };
}

/** Alturas (mm) del borde de arriba y del de abajo de la zona en θ: las líneas medias de sus costillas o, arriba, la clavícula. */
export function zoneHeights(scene: AnatomyScene, span: ZoneSpan, theta: number): [number, number] {
  const top = span.fromClavicle ? clavicleHeights(scene, theta)[0] : ribHeight(scene, span.icsMin, theta, span.side).z;
  const last = theta < (span.heartTheta ?? 0) ? span.icsMax : span.icsMax + 1;
  return [top, ribHeight(scene, last, theta, span.side).z];
}

/**
 * Dónde se apoya la sonda al ir a una zona: a media anchura (en la posterior superior, entre la escápula y la columna), en el centro
 * del espacio intercostal que le queda más al medio. El centro geométrico de las zonas anteriores cae sobre la 2.ª o la 5.ª costilla y
 * el de la posterior superior, sobre la escápula: allí solo se vería hueso.
 */
export function zoneCenter(scene: AnatomyScene, span: ZoneSpan): { phi: number; z: number } {
  const theta = span.restTheta ?? (span.thetaMin + span.thetaMax) / 2;
  const [top, bottom] = zoneHeights(scene, span, theta);
  const middle = (top + bottom) / 2;
  const rib = (i: number): number => ribHeight(scene, i, theta, span.side).z;
  const spaces = Array.from({ length: span.icsMax - span.icsMin + 1 }, (_, i) => (rib(span.icsMin + i) + rib(span.icsMin + i + 1)) / 2);
  // a igual distancia, el de abajo: en D1 el 2.º, que se ve entero; el 1.º lo tapa en parte la clavícula
  const z = spaces.reduce((best, s) => (Math.abs(s - middle) <= Math.abs(best - middle) + 5 ? s : best));
  return { phi: phiOf(theta, span.side), z };
}

/** El centro (z, mm) de un espacio intercostal en φ: a media altura entre sus dos costillas, que bajan hacia delante. */
export function spaceCenterZ(scene: AnatomyScene, ics: number, phi: number): number {
  const [theta, side] = [thetaOf(phi), sideOf(phi)];
  return (ribHeight(scene, ics, theta, side).z + ribHeight(scene, ics + 1, theta, side).z) / 2;
}

/** Un punto de la piel por su θ y su altura. */
export const spanPhi = (span: ZoneSpan, theta: number): number => phiOf(theta, span.side);

/** Lo que falta para entrar en la zona: mm de piel hacia la espalda (+) o hacia delante (−), y hacia la cabeza (+) o los pies (−). */
export interface ZoneOffset {
  zone: Zone;
  dorsalMm: number;
  cranialMm: number;
  mm: number;
}

function offsetTo(scene: AnatomyScene, zone: Zone, pose: Pick<ProbePose, 'phi' | 'z'>): ZoneOffset | null {
  const span = zoneSpan(scene, zone);
  // todos los protocolos tienen los dos lados: la zona más próxima se busca en el hemitórax de la sonda
  if (sideOf(pose.phi) !== zone.side) return null;
  const theta = thetaOf(pose.phi);
  const from = (min: number): ZoneOffset => {
    const target = Math.max(min, Math.min(span.thetaMax, theta));
    const [top, bottom] = zoneHeights(scene, span, target);
    const dorsalMm = skinArc(scene, target) - skinArc(scene, theta);
    const cranialMm = Math.max(bottom, Math.min(top, pose.z)) - pose.z;
    return { zone, dorsalMm, cranialMm, mm: Math.hypot(dorsalMm, cranialMm) };
  };
  const near = from(span.thetaMin);
  // bajo el escalón del corazón el camino más corto sube a otro punto que también está sobre él: se manda hacia fuera
  return span.heartTheta !== undefined && theta < span.heartTheta && near.cranialMm > 0 ? { ...from(span.heartTheta), mm: near.mm } : near;
}

/** La zona del protocolo que contiene el centro de la sonda (`mm` 0) o, fuera de todas, la más próxima y cuánto falta. */
export function nearestZone(scene: AnatomyScene, protocol: Pick<ZoneSet, 'zones'>, pose: Pick<ProbePose, 'phi' | 'z'>): ZoneOffset | null {
  let best: ZoneOffset | null = null;
  for (const zone of protocol.zones) {
    const o = offsetTo(scene, zone, pose);
    // la frontera entre dos zonas es de la más dorsal: la axilar anterior es de la lateral
    if (o && (!best || o.mm < best.mm - 1e-6 || (o.mm <= 1e-6 && best.mm <= 1e-6 && lowEdge(scene, o.zone) > lowEdge(scene, best.zone))))
      best = o;
  }
  return best;
}
const lowEdge = (scene: AnatomyScene, z: Zone): number => zoneSpan(scene, z).thetaMin;

/** La zona que contiene el centro de la sonda, o null. */
export function zoneAt(scene: AnatomyScene, protocol: Pick<ZoneSet, 'zones'>, pose: Pick<ProbePose, 'phi' | 'z'>): Zone | null {
  const z = nearestZone(scene, protocol, pose);
  return z && z.mm <= 1e-6 ? z.zone : null;
}

const LINE_LABEL: Record<ThoraxLine, string> = {
  parasternal: 'paraesternal',
  midclavicular: 'medioclavicular',
  anteriorAxillary: 'axilar anterior',
  midaxillary: 'axilar media',
  posteriorAxillary: 'axilar posterior',
  scapular: 'escapular',
  paravertebral: 'paravertebral',
};
export const lineLabel = (l: ThoraxLine): string => LINE_LABEL[l];

/** «3.er espacio», «4.º espacio». */
const ordinalSpace = (n: number): string => `${n}.${n === 1 || n === 3 ? 'er' : 'º'} espacio`;

/** «sobre la 5.ª costilla» o, por dentro de la unión condrocostal, «sobre el 5.º cartílago». */
const ordinalRib = (n: number, cartilage: boolean): string =>
  cartilage ? `sobre el ${n}.${n === 1 || n === 3 ? 'er' : 'º'} cartílago` : `sobre la ${n}.ª costilla`;

/** La ubicación en palabras: la región («Derecho anterior») y lo que la precisa («3.er espacio · medioclavicular»). */
export function locationParts(l: ProbeLocation): { region: string; place: string } {
  const where = spaceLabel(l);
  if (l.area === 'spine') return { region: 'Línea media posterior', place: where };
  if (l.area === 'sternum' || l.area === 'notch' || l.area === 'epigastrium') return { region: 'Línea media anterior', place: where };
  return { region: `${l.side === 'right' ? 'Derecho' : 'Izquierdo'} ${l.region}`, place: `${where} · ${lineLabel(l.line)}` };
}

const AREA_LABEL: Record<Exclude<ProbeLocation['area'], 'thorax'>, string> = {
  below: 'bajo las costillas',
  notch: 'escotadura yugular',
  sternum: 'esternón',
  epigastrium: 'epigastrio',
  spine: 'columna',
  infraclavicular: 'bajo la clavícula',
  clavicle: 'clavícula',
  supraclavicular: 'fosa supraclavicular',
  above: 'por encima de la 1.ª costilla',
};
/** La altura en palabras: la costilla bajo el centro (allí solo se ve hueso), el espacio intercostal o, fuera de la parrilla, el reparo. */
export function spaceLabel(l: ProbeLocation): string {
  if (l.area !== 'thorax') return AREA_LABEL[l.area];
  if (l.rib !== null) return ordinalRib(l.rib, l.cartilage);
  if (l.ics === null) throw new Error('probeLocation: sobre la parrilla, sin costilla ni espacio');
  return ordinalSpace(l.ics);
}

/** «2 cm hacia la cabeza y 3 cm hacia la espalda»: cómo llegar a la zona. */
export function offsetText(o: ZoneOffset): string {
  const cm = (mm: number) => `${(Math.abs(mm) / 10).toFixed(1).replace('.', ',')} cm`;
  const parts: string[] = [];
  if (Math.abs(o.cranialMm) >= 1) parts.push(`${cm(o.cranialMm)} en sentido ${o.cranialMm > 0 ? 'craneal' : 'caudal'}`);
  if (Math.abs(o.dorsalMm) >= 1) parts.push(`${cm(o.dorsalMm)} en sentido ${o.dorsalMm > 0 ? 'posterior' : 'anterior'}`);
  return parts.join(' y ') || 'menos de 1 mm';
}
