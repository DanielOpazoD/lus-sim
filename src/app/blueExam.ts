import { BLUE, blueSign, blueState, isBack, type BluePoint, type BluePointId, type BlueState } from '../lus/blue';
import { siteReadable, siteSigns, type Side, type SiteObservation } from '../lus/protocols';
import { clampPose, type PatientPosition, type ProbePose } from '../probe/probe';
import { phiAtSkinArc, skinArcOf } from './blueHands';
import { describeSite, describeUnread, type Exam } from './exam';
import { locateProbe, spaceCenterZ, zoneAt } from './probeLocation';
import type { Simulator } from './simulator';
import { START_POINTS, type StartPointId } from './startPoints';

/** Lo que devuelve «Medir» en el BLUE. */
export interface BlueReading {
  readonly status: 'measured' | 'unreadable' | 'outside';
  readonly point: BluePoint | null;
  readonly finding: string;
  readonly detail: string;
  /** El lado donde se vio el punto pulmonar. */
  readonly lungPoint?: Side;
  /** Un ajuste del equipo permite repetir sin abandonar la ventana durante la búsqueda. */
  readonly retryHere?: boolean;
}

/** Adónde llevar la sonda al buscar el punto pulmonar: al punto inferior, hacia la axila, un poco atrás, o ya no queda dónde. */
export interface SearchStep {
  readonly kind: 'start' | 'onward' | 'back' | 'end';
  readonly pose: Pick<ProbePose, 'phi' | 'z' | 'yaw'>;
}

const CARD: Record<BluePoint['place'], StartPointId> = { upper: 'blueUpper', lower: 'blueLower', plaps: 'plaps', plapsLow: 'plaps' };
/** Cuánto avanza la sonda hacia la axila en cada paso al buscar el punto pulmonar (mm): media sonda, para no saltárselo. */
const STEP_MM = 20;
/** Con la pleura quieta y la que se desliza así de cerca, el punto cabe entero en la imagen: si no se vio, no hay dónde seguir (mm). */
const NARROW_MM = 3;
const ALONG = Math.PI / 2;
/** Las veces que un punto no se deja leer antes de ofrecer dejarlo. */
const TRIES = 2;
const UNSEEN = { finding: 'Deslizamiento no valorable', detail: 'Centra la línea pleural en la imagen y mide de nuevo.' };

/**
 * El BLUE sobre un paciente (decisión 81), sin DOM: lo medido en cada punto y la búsqueda del punto pulmonar. Cada clip se mide como en el
 * examen, con la sonda donde está, y cuenta también para las 12 zonas. Repetir un punto corrige lo que se midió allí.
 */
export class BlueExam {
  private readonly points = new Map<BluePointId, SiteObservation>();
  private lungPoint: Partial<Record<Side, boolean>> = {};
  /** Las veces que cada punto no se pudo leer, y los que se dejaron por imposibles. */
  private readonly misses = new Map<BluePointId, number>();
  private readonly skipped = new Set<BluePointId>();
  /** Lo visto al buscar el punto pulmonar: en qué arco de la piel se deslizaba la pleura, o no se supo (null), con el paciente en qué posición. */
  private trail: { side: Side; position: PatientPosition; arc: number; slides: boolean | null }[] = [];

  constructor(
    private readonly sim: () => Simulator,
    private readonly exam: Pick<Exam, 'look'>,
  ) {}

  reset(): void {
    this.points.clear();
    this.misses.clear();
    this.skipped.clear();
    this.lungPoint = {};
    this.trail = [];
  }

  state(): BlueState {
    return blueState({ points: this.points, lungPoint: this.lungPoint, skipped: this.skipped });
  }

  observation(id: BluePointId): SiteObservation | undefined {
    return this.points.get(id);
  }

  /** El punto bajo la sonda, o null. */
  here(): BluePoint | null {
    const { scene, pose } = this.sim();
    return zoneAt(scene, BLUE, pose) as BluePoint | null;
  }

  /** Dónde se apoya la sonda en un punto: la de la regla de las manos. */
  pose({ place, side, sites }: BluePoint): Pick<ProbePose, 'phi' | 'z' | 'yaw'> {
    const { phi, z, yaw } = START_POINTS.find((s) => s.id === (side === 'right' ? CARD[place] : `${CARD[place]}Left`))!;
    return { phi, z: place === 'plapsLow' ? spaceCenterZ(this.sim().scene, sites[0].ics, phi) : z, yaw };
  }

  measure(): BlueReading {
    const searching = this.state().step === 'lungPoint';
    const point = this.here();
    if (!point && !searching) {
      return { status: 'outside', point, finding: 'Fuera de los puntos', detail: 'Selecciona un punto para situar allí la sonda.' };
    }
    const o = this.exam.look();
    if (searching) return this.search(point, o);
    const p = point!;
    if (!blueSign(p.place, o)) {
      this.misses.set(p.id, (this.misses.get(p.id) ?? 0) + 1);
      if (!o.unread && o.count > 0)
        return {
          status: 'unreadable',
          point,
          finding: UNSEEN.finding,
          detail: 'Las líneas B aisladas indican contacto pleural local. Repite la medición para valorar el deslizamiento.',
        };
      return { status: 'unreadable', point, ...(o.unread ? describeUnread(o, p) : UNSEEN) };
    }
    this.points.set(p.id, o);
    this.skipped.delete(p.id);
    // detrás se busca líquido o consolidación: una pleura quieta allí no contesta la pregunta de delante
    const seen = !isBack(p) && siteSigns(o).includes('lungPoint');
    return { status: 'measured', point, ...(seen ? { lungPoint: p.side } : {}), ...this.describe(p, o) };
  }

  /** Los puntos sin leer de aquí: detrás, los dos espacios del lado, porque el panel lleva de uno a otro. */
  private pending(p: BluePoint): BluePoint[] {
    const here = BLUE.zones.filter((x) => (isBack(p) ? isBack(x) && x.side === p.side : x === p));
    return here.filter((x) => !this.points.has(x.id));
  }
  /** Ya se intentó y no se deja ver: hueso, tejido u otra cosa delante. */
  stuck(p: BluePoint): boolean {
    return this.pending(p).reduce((n, x) => n + (this.misses.get(x.id) ?? 0), 0) >= TRIES;
  }
  /** Se deja sin ver: el árbol sigue, y si le hacía falta, no concluye. */
  skip(p: BluePoint): void {
    for (const x of this.pending(p)) this.skipped.add(x.id);
  }

  /** Lo medido en un punto, en palabras. */
  describe(p: BluePoint, o: SiteObservation): { finding: string; detail: string } {
    switch (blueSign(p.place, o)) {
      case 'plaps': {
        const what = [
          ...(o.consolidation ? ['consolidación'] : []),
          ...(o.effusion ? [o.complexEffusion ? 'derrame pleural complejo' : 'derrame pleural'] : []),
        ];
        return { finding: 'PLAPS', detail: `${what.join(' y ')} en la región posterolateral`.replace(/^./, (c) => c.toUpperCase()) };
      }
      case 'clear':
        return {
          finding: 'Sin consolidación ni derrame',
          detail:
            p.place === 'plaps'
              ? 'Desciende un espacio: el derrame se acumula en la región declive.'
              : 'Las líneas B posteriores no se consideran: pueden ser gravitacionales.',
        };
      case 'A':
        return { finding: 'Patrón A', detail: describeSite(o).detail + '. Se descarta neumotórax en este punto.' };
      case 'A′':
        return o.sliding === 'lungPoint'
          ? describeUnread(o, p)
          : { finding: 'Deslizamiento abolido con líneas A', detail: 'Hallazgo compatible con neumotórax.' };
      case 'B?':
      case 'B':
        return {
          finding: o.confluent ? 'Líneas B coalescentes' : 'Tres o más líneas B',
          detail: describeSite(o).detail + (o.sliding === 'present' ? '' : ' · deslizamiento no valorable'),
        };
      case 'isolated':
        return {
          finding: 'Líneas B aisladas con deslizamiento abolido',
          detail: describeSite(o).detail + '. Indican contacto pleural local.',
        };
      case 'B′':
        return { finding: 'Líneas B con deslizamiento abolido', detail: describeSite(o).detail };
      default:
        return describeSite(o);
    }
  }

  private search(point: BluePoint | null, o: SiteObservation): BlueReading {
    const { scene, pose, patient } = this.sim();
    const { side } = locateProbe(scene, pose);
    // Como en las 12 zonas, el movimiento detectado en un clip ilegible no acredita un punto pulmonar.
    if (side && siteSigns(o).includes('lungPoint')) {
      this.lungPoint[side] = true;
      return { status: 'measured', point, lungPoint: side, ...describeUnread(o, point ?? BLUE.zones[0]) };
    }
    // Una sola línea B basta para el contacto local aunque no alcance el umbral del patrón B.
    const slides = !o.unread && (o.sliding === 'present' || (siteReadable(o) && (o.count > 0 || o.confluent)) || !!o.consolidation);
    // lo que falla por la ganancia o por cómo está puesta la sonda se arregla ahí mismo; no saberlo con la imagen bien, moviéndola
    const unsure = !slides && (!o.unread || o.unread === 'noPleura');
    if (side && (slides || unsure || o.unread === 'air'))
      this.trail.push({
        side,
        position: patient.position ?? 'supine',
        arc: skinArcOf(pose.phi, scene.torso),
        slides: unsure ? null : slides,
      });
    if (o.unread === 'air')
      return {
        status: 'measured',
        point,
        finding: 'Deslizamiento abolido',
        detail: 'Sin líneas B en esta ventana. Avanza hacia la axila en busca del punto pulmonar.',
      };
    if (slides)
      return {
        status: 'measured',
        point,
        finding: o.sliding === 'present' ? 'Deslizamiento presente' : 'Pulmón en contacto con la pared',
        detail: 'Explora la transición hacia la región sin deslizamiento.',
      };
    if (!o.unread)
      return { status: 'unreadable', point, finding: UNSEEN.finding, detail: 'Desplaza la sonda unos milímetros y mide de nuevo.' };
    const retryHere = o.unread === 'dark' || o.unread === 'bright' || o.unread === 'depth';
    return { status: 'unreadable', point, retryHere, ...describeUnread(o, point ?? BLUE.zones[0]) };
  }

  /**
   * El siguiente paso al buscar el punto pulmonar, con la sonda a lo largo del espacio: del punto inferior hacia la axila y, si se pasó de
   * largo, a la mitad del tramo más ancho sin mirar entre la última pleura quieta y la primera que se desliza. Acaba donde la cama no deja seguir: sentar al paciente
   * movería el aire de sitio.
   */
  searchStep(side: Side): SearchStep {
    const { scene, pose } = this.sim();
    const outward = side === 'right' ? -1 : 1;
    const lower = this.pose(BLUE.zones.find((p) => p.place === 'lower' && p.side === side)!);
    const at = locateProbe(scene, pose);
    const from = skinArcOf(pose.phi, scene.torso);
    const start = skinArcOf(lower.phi, scene.torso);
    const ics = locateProbe(scene, lower).ics!;
    // aún no se está buscando: la sonda no va a lo largo del espacio, o está en otro sitio
    if (at.side !== side || Math.abs(Math.sin(pose.yaw)) < 0.7 || from < start - 1 || Math.abs((at.ics ?? 0) - ics) > 1)
      return { kind: 'start', pose: { ...lower, yaw: ALONG } };
    const to = (kind: SearchStep['kind'], arc: number): SearchStep => {
      const phi = phiAtSkinArc(arc, scene.torso, outward);
      return { kind, pose: { phi, z: spaceCenterZ(scene, ics, phi), yaw: ALONG } };
    };
    const seen = this.trail.filter((t) => t.side === side && t.position === (this.sim().patient.position ?? 'supine'));
    const still = Math.max(start, ...seen.filter((t) => t.slides === false).map((t) => t.arc));
    const slides = Math.min(...seen.filter((t) => t.slides && t.arc > still).map((t) => t.arc));
    if (slides < Infinity) {
      // donde ya se midió sin saberlo no se vuelve: daría lo mismo
      const looked = seen.map((t) => t.arc).filter((arc) => arc >= still && arc <= slides);
      const arcs = [still, ...looked, slides].sort((a, b) => a - b);
      const gaps = arcs.slice(1).map((arc, i) => arc - arcs[i]);
      const widest = gaps.indexOf(Math.max(...gaps));
      if (gaps[widest] < NARROW_MM) return to('end', from);
      const middle = arcs[widest] + gaps[widest] / 2;
      return to(middle < from ? 'back' : 'onward', middle);
    }
    const limit = skinArcOf(clampPose({ ...pose, phi: Math.PI / 2 - outward * Math.PI }).phi, scene.torso);
    return from > limit - 1 ? to('end', from) : to('onward', Math.min(from + STEP_MM, limit));
  }

  /** Se buscó en un lado y no apareció. Si no se ve en ninguno, el árbol no concluye. */
  giveUp(side: Side): void {
    this.lungPoint[side] = false;
  }
}
