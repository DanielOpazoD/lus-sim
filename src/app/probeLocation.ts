import { ribLineArc, ribTableZ, sternumHalfWidth } from '../anatomy/organs/ribcage';
import { wallArc } from '../anatomy/organs/wall';
import { torsoSkinPoint } from '../anatomy/primitives';
import type { AnatomyScene } from '../anatomy/scene';
import { THORAX_LINE_NAMES, thoraxLinePhi, type ThoraxLine } from '../anatomy/thoraxLines';
import type { Protocol, Side, SiteLine, Zone } from '../lus/protocols';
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
  /** `thorax`: sobre la parrilla; `sternum` y `spine`: en la línea media; `above`: sobre la 1.ª costilla; `below`: bajo el reborde. */
  area: 'thorax' | 'sternum' | 'spine' | 'above' | 'below';
  /** El espacio intercostal que contiene el centro (entre las líneas medias de dos costillas); null fuera de la parrilla. */
  ics: number | null;
  /** La costilla cuyo ancho contiene el centro; null si está en el espacio. */
  rib: number | null;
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

/** Altura (mm) de la línea media de la costilla n bajo la piel en θ; donde la costilla no llega, la de su extremo. */
function ribHeight(scene: AnatomyScene, n: number, theta: number, side: Side): { z: number; reaches: boolean } {
  const k = scene.ribs.findIndex((r) => r.number === n && r.side === sideSign(side));
  const rib = scene.ribs[k];
  const au = ribLineArc(phiOf(theta, side), scene.torso, scene.ribCage);
  const clamped = Math.max(rib.uEnd, Math.min(rib.uPost, au));
  return { z: ribTableZ(scene.ribCage, k, clamped), reaches: au === clamped };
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
  const at = { side, region, line, ics: null, rib: null };
  const sternum = scene.ribCage.sternum;
  const x = Math.abs(scene.torso.a * Math.cos(pose.phi));
  if (region === 'anterior' && pose.z <= sternum.zTop && pose.z >= sternum.zTip && x <= sternumHalfWidth(pose.z, scene.ribCage))
    return { ...at, area: 'sternum' };
  const heights = Array.from({ length: 12 }, (_, i) => {
    const h = ribHeight(scene, i + 1, theta, side);
    return h.reaches ? h.z : null;
  });
  const first = heights.findIndex((h) => h !== null);
  if (first < 0) return { ...at, area: region === 'posterior' ? 'spine' : 'below' };
  const half = scene.ribs[0].halfWidth;
  let above: { n: number; z: number } | null = null;
  for (let i = first; i < 12; i++) {
    const z = heights[i];
    if (z === null) continue;
    if (Math.abs(pose.z - z) <= half) return { ...at, area: 'thorax', rib: i + 1, ics: pose.z > z && i > 0 ? i : i + 1 };
    if (pose.z > z) return above ? { ...at, area: 'thorax', ics: above.n } : { ...at, area: 'above' };
    above = { n: i + 1, z };
  }
  return { ...at, area: 'below' };
}

/** El sector de piel de una zona: entre dos ángulos y entre las líneas medias de la costilla de arriba y la de abajo. */
export interface ZoneSpan {
  side: Side;
  thetaMin: number;
  thetaMax: number;
  icsMin: number;
  icsMax: number;
}

const SITE_LINES: readonly SiteLine[] = ['parasternal', 'midclavicular', 'anteriorAxillary', 'midaxillary', 'posteriorAxillary'];

/** El sector de una zona: su área (`Zone.extent`) o, en los protocolos por sitios, hasta la mitad de la distancia a las líneas vecinas. */
export function zoneSpan(scene: AnatomyScene, zone: Zone): ZoneSpan {
  const T = SITE_LINES.map((l) => lineTheta(scene, l));
  const sternal = Math.asin(Math.min(1, scene.ribCage.sternum.halfWidthBody / scene.torso.a));
  if (zone.extent) {
    const [thetaMin, thetaMax] = zone.extent.face === 'anterior' ? [sternal, T[2]] : [T[2], T[4]];
    return { side: zone.side, thetaMin, thetaMax, icsMin: zone.extent.ics[0], icsMax: zone.extent.ics[1] };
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

/** Alturas (mm) del borde de arriba y del de abajo de la zona en θ: las líneas medias de sus costillas. */
export function zoneHeights(scene: AnatomyScene, span: ZoneSpan, theta: number): [number, number] {
  return [ribHeight(scene, span.icsMin, theta, span.side).z, ribHeight(scene, span.icsMax + 1, theta, span.side).z];
}

/** El centro de la zona sobre la piel. */
export function zoneCenter(scene: AnatomyScene, span: ZoneSpan): { phi: number; z: number } {
  const theta = (span.thetaMin + span.thetaMax) / 2;
  const [top, bottom] = zoneHeights(scene, span, theta);
  return { phi: phiOf(theta, span.side), z: (top + bottom) / 2 };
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
  const target = Math.max(span.thetaMin, Math.min(span.thetaMax, theta));
  const [top, bottom] = zoneHeights(scene, span, target);
  const dorsalMm = skinArc(scene, target) - skinArc(scene, theta);
  const cranialMm = Math.max(bottom, Math.min(top, pose.z)) - pose.z;
  return { zone, dorsalMm, cranialMm, mm: Math.hypot(dorsalMm, cranialMm) };
}

/** La zona del protocolo que contiene el centro de la sonda (`mm` 0) o, fuera de todas, la más próxima y cuánto falta. */
export function nearestZone(scene: AnatomyScene, protocol: Protocol, pose: Pick<ProbePose, 'phi' | 'z'>): ZoneOffset | null {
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
export function zoneAt(scene: AnatomyScene, protocol: Protocol, pose: Pick<ProbePose, 'phi' | 'z'>): Zone | null {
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

/** La ubicación en palabras, sin la zona: «derecho · anterior · 3.er espacio · medioclavicular». */
export function locationLabel(l: ProbeLocation): string {
  const side = l.side === 'right' ? 'derecho' : 'izquierdo';
  const where =
    l.area === 'sternum'
      ? 'esternón'
      : l.area === 'spine'
        ? 'columna'
        : l.area === 'above'
          ? l.region === 'anterior'
            ? 'fosa supraclavicular'
            : 'sobre la 1.ª costilla'
          : l.area === 'below'
            ? 'bajo las costillas'
            : ordinalSpace(l.ics!);
  const parts = l.area === 'sternum' || l.area === 'spine' ? [where] : [side, l.region, where, lineLabel(l.line)];
  return parts.join(' · ');
}

/** «2 cm hacia la cabeza y 3 cm hacia la espalda»: cómo llegar a la zona. */
export function offsetText(o: ZoneOffset): string {
  const cm = (mm: number) => `${(Math.abs(mm) / 10).toFixed(1).replace('.', ',')} cm`;
  const parts: string[] = [];
  if (Math.abs(o.cranialMm) >= 1) parts.push(`${cm(o.cranialMm)} hacia ${o.cranialMm > 0 ? 'la cabeza' : 'los pies'}`);
  if (Math.abs(o.dorsalMm) >= 1) parts.push(`${cm(o.dorsalMm)} hacia ${o.dorsalMm > 0 ? 'la espalda' : 'delante'}`);
  return parts.join(' y ') || 'menos de 1 mm';
}
