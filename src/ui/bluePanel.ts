import { BlueExam, type SearchStep } from '../app/blueExam';
import { skinArcOf } from '../app/blueHands';
import type { Exam } from '../app/exam';
import type { Simulator } from '../app/simulator';
import type { ZoneGuide } from '../app/zoneGuide';
import { errorLog, errorMessage } from '../app/errorLog';
import { BLUE, blueAccuracy, isBack, type BlueOutcome, type BluePoint, type BlueProfile, type BlueState } from '../lus/blue';
import type { Side } from '../lus/protocols';
import type { ProbePose } from '../probe/probe';
import { BlueMap, BlueTree, SIGN, type BlueMark } from './blueScheme';
import './blue.css';
import { atRest, button, el } from './controls';
import { Sheet } from './sheet';

export interface BluePanelOptions {
  trigger: HTMLElement;
  exam: Exam;
  guide: ZoneGuide;
  getSim: () => Simulator;
  frozen: () => boolean;
  resume: () => void;
  /** Lleva la sonda y la cámara a un punto. */
  goTo: (point: BluePoint, at: Pick<ProbePose, 'phi' | 'z' | 'yaw'>) => void;
  /** Por qué no se puede medir ahora, si no se puede. */
  obstacle: () => { title: string; detail: string } | null;
  /** Con el puntero, el foco vuelve a la imagen. */
  settle: (e: MouseEvent) => void;
  /** Se midió algo: también cuenta para las 12 zonas. */
  measured: () => void;
  conclude: () => void;
}

interface Now {
  title: string;
  detail: string;
  /** Lo que conviene saber antes de creerlo, en letra pequeña. */
  aside?: string;
}

const CAUSE: Record<BlueOutcome, string> = {
  edema: 'Edema pulmonar hemodinámico',
  pneumonia: 'Neumonía',
  pneumothorax: 'Neumotórax',
  obstructive: 'EPOC o asma',
};
/** Qué se vio y qué más da la misma imagen, por perfil. */
const WHY: Record<BlueProfile, readonly [string, string]> = {
  B: [
    'Perfil B: líneas B por delante en los dos pulmones, y la pleura se desliza.',
    'Una fibrosis o una neumonía difusa también las dan: mira si la pleura es irregular.',
  ],
  'B′': [
    'Perfil B′: líneas B por delante, y la pleura no se desliza.',
    'La inflamación pega las dos pleuras. En un síndrome de dificultad respiratoria aguda se ve igual: el BLUE no dice de dónde viene.',
  ],
  'A/B': ['Perfil A/B: líneas B por delante en un solo pulmón.', 'El edema hemodinámico las da en los dos.'],
  C: ['Perfil C: consolidación o pleura irregular por delante.', 'Una fibrosis también deja la pleura irregular: pesa la historia.'],
  'A-V-PLAPS': [
    'Perfil A con PLAPS: por delante, nada; detrás, consolidación o derrame.',
    'Un derrame de otra causa también da PLAPS: mira qué hay en el líquido.',
  ],
  'A′': ['Perfil A′ con punto pulmonar.', 'Cuanto más atrás está el punto, mayor es el neumotórax.'],
  nude: [
    'Perfil A sin PLAPS: nada por delante ni por detrás.',
    'Solo apunta a EPOC o asma si hay insuficiencia respiratoria: sin ella, es un pulmón normal.',
  ],
  A: ['', ''],
};
/** El perfil B cuando en algún punto no se vio moverse la pleura: la imagen no dice cuál de los dos es. */
const B_UNSEEN: readonly [string, string] = [
  'Líneas B por delante en los dos pulmones; no se vio bien si la pleura se desliza.',
  'Si no se deslizara, sería el perfil B′, que apunta a neumonía. Una fibrosis también las da: mira si la pleura es irregular.',
];
const SIDE: Record<Side, string> = { right: 'a la derecha', left: 'a la izquierda' };
const OTHER: Record<Side, Side> = { right: 'left', left: 'right' };
/** Los seis puntos que se dibujan: el espacio de debajo del PLAPS va con él. */
const SPOTS = BLUE.zones.filter((p) => p.place !== 'plapsLow');
const SEARCH: Record<SearchStep['kind'], string> = {
  start: 'Empezar la búsqueda',
  onward: 'Hacia la axila',
  back: 'Volver un poco',
  end: 'No aparece',
};
/** Falta por medir, y no se ha dejado por imposible. */
const pending = ({ signs, unseen }: BlueState, p: BluePoint): boolean => !signs.has(p.id) && !unseen.includes(p);
const capital = (s: string): string => s[0].toUpperCase() + s.slice(1);

/**
 * El protocolo BLUE en un cajón junto a la imagen (decisión 81): arriba, los seis puntos sobre el tórax; en medio, qué toca o qué se midió; y
 * debajo, el árbol, que se ilumina al avanzar. Un solo botón lleno: el paso que sigue. Mientras está abierto, el tórax 3D enseña los puntos
 * en vez de las 12 zonas. Chunk diferido: se pide al abrirlo.
 */
export class BluePanel {
  readonly sheet: Sheet;
  private readonly blue: BlueExam;
  private readonly map: BlueMap;
  private readonly tree = new BlueTree();
  private readonly now = el('div', 'blue-now');
  private readonly next: HTMLButtonElement;
  private readonly other: HTMLButtonElement;
  private readonly quit: HTMLButtonElement;
  private act: { next: (e: MouseEvent) => void; other: (e: MouseEvent) => void };
  /** El último punto medido no se pudo leer: también vale probar en el espacio de debajo. */
  private unread = false;
  /** Lo último que se dijo y la pose en que vale: al mover la sonda, vuelve a decirse qué toca. */
  private said: { now: Now; pose: ProbePose } | null = null;
  /** Dónde se vio el punto pulmonar en cada lado, en partes del arco entre el punto inferior y el PLAPS. */
  private found: Partial<Record<Side, number>> = {};
  private drawn = '';
  private busy = false;

  constructor(private readonly options: BluePanelOptions) {
    this.blue = new BlueExam(options.getSim, options.exam);
    this.sheet = new Sheet({
      id: 'blue',
      title: 'Protocolo BLUE',
      place: 'side',
      trigger: options.trigger,
      closed: () => options.exam.setTarget(null),
    });
    this.map = new BlueMap(SPOTS, (p, e) => this.visit(p, e));
    this.now.setAttribute('role', 'status');
    this.sheet.body.append(this.map.el, this.now, this.tree.el);
    const idle = (): void => undefined;
    this.act = { next: idle, other: idle };
    this.quit = button(this.sheet.body, 'No aparece el punto pulmonar', () => this.leave(), 'link blue-quit');
    this.now.after(this.quit);
    this.sheet.foot.hidden = false;
    this.other = button(this.sheet.foot, '', (e) => this.act.other(e), 'sec');
    this.next = button(this.sheet.foot, '', (e) => this.act.next(e), 'pri');
  }

  open(): void {
    this.sheet.open(this.options.trigger);
    this.render();
  }

  /** Otro paciente, o el mismo desde el principio. */
  reset(): void {
    this.blue.reset();
    this.said = null;
    this.found = {};
    if (this.sheet.isOpen) this.render();
  }

  /** La sonda se movió, o la imagen se congeló: lo que se ofrece depende de dónde está. */
  sync(): void {
    if (!this.sheet.isOpen || this.busy) return;
    const { pose } = this.options.getSim();
    const next = [this.blue.here()?.id, pose === this.said?.pose, pose.phi.toFixed(2), pose.yaw.toFixed(1)].join();
    if (next !== this.drawn) this.render();
    this.drawn = next;
  }

  /** Se buscó en ese lado hasta donde deja la cama y el punto pulmonar no apareció. */
  private giveUp(side: Side): void {
    this.blue.giveUp(side);
    this.said = null;
    this.render();
  }

  /** El enlace bajo el resultado: dejar la búsqueda, o el punto que no se deja ver. */
  private leave(): void {
    const here = this.blue.here();
    const { search } = this.blue.state();
    if (search) return this.giveUp(search);
    if (!here) return;
    this.blue.skip(here);
    this.said = null;
    this.render();
  }

  private visit(p: BluePoint, e: MouseEvent, at: Pick<ProbePose, 'phi' | 'z' | 'yaw'> = this.blue.pose(p)): void {
    if (this.options.frozen()) this.options.resume();
    this.said = null;
    this.options.goTo(p, at);
    this.options.settle(e);
    this.render();
  }

  private async measure(e: MouseEvent): Promise<void> {
    if (this.busy) return;
    this.options.settle(e);
    this.busy = true;
    this.next.setAttribute('aria-busy', 'true');
    this.next.textContent = 'Midiendo…';
    let now: Now;
    try {
      await atRest(() => this.options.getSim().pose);
      now = this.options.obstacle() ?? this.read();
    } catch (error) {
      errorLog.report('ui', error);
      now = { title: 'No se pudo medir', detail: errorMessage(error) };
    } finally {
      this.busy = false;
      this.next.removeAttribute('aria-busy');
    }
    this.said = { now, pose: this.options.getSim().pose };
    this.options.measured();
    this.render();
  }

  private read(): Now {
    const before = this.blue.state().step;
    const r = this.blue.measure();
    this.unread = r.status === 'unreadable';
    if (r.lungPoint) this.found[r.lungPoint] = this.along(r.lungPoint);
    return {
      title:
        r.point && r.status === 'measured' && before !== 'lungPoint'
          ? `${capital(r.point.name)}: ${r.finding[0].toLowerCase()}${r.finding.slice(1)}`
          : r.finding,
      detail: r.detail,
    };
  }

  /** Dónde va la sonda entre el punto inferior (0) y el PLAPS (1), por la piel. */
  private along(side: Side): number {
    const { pose, scene } = this.options.getSim();
    const arc = (place: BluePoint['place']): number =>
      skinArcOf(this.blue.pose(BLUE.zones.find((p) => p.side === side && p.place === place)!).phi, scene.torso);
    return (skinArcOf(pose.phi, scene.torso) - arc('lower')) / (arc('plaps') - arc('lower'));
  }

  private render(): void {
    const state = this.blue.state();
    const here = this.blue.here();
    const { pose } = this.options.getSim();
    if (this.said && this.said.pose !== pose) this.said = null;
    const { search } = state;
    const step = search && this.blue.searchStep(search).kind;
    const searching = step !== null && step !== 'start';
    const marks: Partial<Record<Side, BlueMark>> = {};
    for (const side of ['right', 'left'] as const) {
      const along = this.found[side];
      if (state.lungPoints[side] && along !== undefined) marks[side] = { along, found: true };
    }
    if (searching) marks[search!] = { along: this.along(search!), found: false };
    this.map.render(state, searching ? null : here, marks);
    this.tree.render(state);
    this.say(state, here);
    this.offer(state, here);
    this.quit.textContent = search ? 'No aparece el punto pulmonar' : 'Seguir sin ver este punto';
    this.quit.hidden =
      !this.said ||
      state.step === 'done' ||
      (search ? step === 'end' || step === 'start' : !here || !pending(state, here) || !this.blue.stuck(here));
    if (this.sheet.isOpen) this.publish(state);
  }

  /** Qué se acaba de medir o, si ya se movió la sonda, qué toca. */
  private say(state: BlueState, here: BluePoint | null): void {
    const done = state.step === 'done';
    const now = done ? this.result(state) : (this.said?.now ?? this.instruction(state, here));
    this.now.toggleAttribute('data-done', done);
    this.now.replaceChildren(el('strong', '', now.title), el('p', '', now.detail));
    if (now.aside) this.now.append(el('p', 'fine', now.aside));
  }

  private instruction(state: BlueState, here: BluePoint | null): Now {
    const { search } = state;
    if (search) {
      const how = 'Avanza hacia la axila hasta ver dónde vuelve a deslizarse.';
      if (state.outcome)
        return {
          title: `Neumotórax ${SIDE[OTHER[search]]}`,
          detail: `La pleura tampoco se desliza ${SIDE[search]}: busca ahí el otro punto pulmonar. ${how}`,
        };
      return { title: 'Busca el punto pulmonar', detail: `Perfil A′ ${SIDE[search]}: líneas A y la pleura quieta. ${how}` };
    }
    const p = here && pending(state, here) ? here : state.next!;
    const spot = SPOTS.findIndex((s) => s === p || (isBack(s) && isBack(p) && s.side === p.side));
    const title = `${spot + 1} · ${capital(p.name)}`;
    if (p.place === 'plapsLow') return { title, detail: 'Un espacio más abajo, sobre el diafragma: ¿hay líquido o consolidación?' };
    if (state.step === 'plaps')
      return {
        title,
        detail: 'Perfil A: por delante no hay nada. Mira detrás: ¿hay consolidación o derrame?',
        aside: 'Las venas de las piernas no se exploran aquí: se dan por libres.',
      };
    return { title, detail: 'Mira si la pleura se desliza y si hay líneas B.' };
  }

  /** Un lado con la pleura quieta donde no apareció el punto pulmonar: qué puede ser. */
  private quiet({ signs }: BlueState, side: Side): string {
    // si en ese pulmón la pleura se mueve en otro punto, aire por todo el lado no hay
    return BLUE.zones.some((p) => p.side === side && ['A', 'B'].includes(signs.get(p.id) ?? ''))
      ? 'En ese mismo lado la pleura se desliza en otro punto: un neumotórax completo no es. Repite el punto quieto.'
      : 'Puede ser un neumotórax completo, u otra causa de que la pleura no se deslice. Hace falta otra prueba.';
  }

  private result(state: BlueState): Now {
    const { outcome, profile, still, lungPoints, slidingUnseen, unseen } = state;
    if (!outcome || !profile) {
      const title = 'El árbol no concluye';
      if (!still.length) {
        const names = [...new Set(unseen.map((p) => p.name))].join(', ');
        return { title, detail: `Faltó ver: ${names}. Sin eso no se elige una causa: busca otro espacio u otra prueba.` };
      }
      if (still.length > 1)
        return {
          title,
          detail:
            'Perfil A′ en los dos lados, sin punto pulmonar en ninguno: pueden ser dos neumotórax completos, u otra causa de que la pleura no se deslice. Hace falta otra prueba.',
        };
      return { title, detail: `Perfil A′ ${SIDE[still[0]]}, sin punto pulmonar. ${this.quiet(state, still[0])}` };
    }
    const { sensitivity, specificity } = blueAccuracy(outcome);
    const [why, but] = profile === 'B' && slidingUnseen ? B_UNSEEN : WHY[profile];
    const lost = still.find((side) => !lungPoints[side]);
    const seen = (['right', 'left'] as const).filter((side) => lungPoints[side]);
    return {
      title: outcome === 'pneumothorax' ? `${CAUSE[outcome]} ${seen.length > 1 ? 'en los dos lados' : SIDE[seen[0]]}` : CAUSE[outcome],
      detail: lost
        ? `${why} La pleura tampoco se desliza ${SIDE[lost]}, y ahí el punto no apareció. ${this.quiet(state, lost)}`
        : `${why} ${but}`,
      aside: `En el estudio original, sensibilidad ${sensitivity} % y especificidad ${specificity} %, sin las causas raras.`,
    };
  }

  /** El botón lleno es el paso que sigue: medir donde está la sonda o llevarla a donde toca. */
  private offer(state: BlueState, here: BluePoint | null): void {
    const { next, other } = this;
    const measure = (e: MouseEvent): void => void this.measure(e);
    const fresh = this.said !== null;
    other.hidden = false;
    if (state.step === 'done') {
      other.textContent = 'Repetir';
      next.textContent = 'Concluir';
      this.act = {
        other: (e) => {
          this.reset();
          this.visit(BLUE.zones[0], e);
        },
        next: () => this.options.conclude(),
      };
      return;
    }
    if (state.search) {
      const side = state.search;
      const step = this.blue.searchStep(side);
      const lower = BLUE.zones.find((p) => p.place === 'lower' && p.side === side)!;
      const advance = (e: MouseEvent): void => this.visit(lower, e, step.pose);
      const label = SEARCH[step.kind];
      const move = step.kind === 'end' ? () => this.giveUp(side) : advance;
      if (step.kind === 'start' && Object.keys(state.lungPoints).length > 1) {
        // falta un lado: si en el otro ya se vio el punto pulmonar, el neumotórax está dicho y se puede acabar aquí
        other.hidden = !state.outcome;
        other.textContent = 'Concluir';
        next.textContent = `Buscar ${SIDE[side]}`;
        this.act = { next: advance, other: () => this.options.conclude() };
        return;
      }
      other.hidden = step.kind === 'start';
      other.textContent = fresh ? 'Medir otra vez' : label;
      next.textContent = step.kind === 'start' || fresh ? label : 'Medir aquí';
      this.act = step.kind === 'start' || fresh ? { next: move, other: measure } : { next: measure, other: move };
      return;
    }
    const due = here && pending(state, here) && !(state.step === 'front' && isBack(here));
    if (due && here.place === 'plaps' && fresh && this.unread) {
      const low = BLUE.zones.find((p) => p.side === here.side && p.place === 'plapsLow')!;
      other.textContent = 'Medir otra vez';
      next.textContent = 'Un espacio más abajo';
      this.act = { next: (e) => this.visit(low, e), other: measure };
      return;
    }
    if (due) {
      other.hidden = true;
      next.textContent = `Medir ${here.name}`;
      this.act = { next: measure, other: measure };
      return;
    }
    const target = state.next!;
    other.hidden = !here || pending(state, here);
    other.textContent = 'Medir otra vez';
    next.textContent =
      target.place === 'plapsLow' && here?.side === target.side && isBack(here) ? 'Un espacio más abajo' : `Ir al ${target.name}`;
    this.act = { next: (e) => this.visit(target, e), other: measure };
  }

  /** Los puntos y sus letras, en el tórax 3D. */
  private publish(state: BlueState): void {
    this.options.guide.set({
      protocol: 'blue',
      values: new Map([...state.signs].map(([id, s]) => [id, SIGN[s].tone])),
      texts: new Map([...state.signs].map(([id, s]) => [id, SIGN[s].text])),
      target: state.next?.id ?? null,
    });
  }
}
