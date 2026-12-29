import { BlueExam, type SearchStep } from '../app/blueExam';
import { skinArcOf } from '../app/blueHands';
import type { Exam } from '../app/exam';
import type { Simulator } from '../app/simulator';
import type { ZoneGuide } from '../app/zoneGuide';
import { errorLog, errorMessage } from '../app/errorLog';
import { BLUE, blueAccuracy, isBack, type BluePoint, type BlueProfile, type BlueState } from '../lus/blue';
import type { Side } from '../lus/protocols';
import type { ProbePose } from '../probe/probe';
import { BlueMap, BlueTree, SIGN, type BlueMark } from './blueScheme';
import './blue.css';
import { atRest, button, el } from './controls';
import { ClinicalSheet } from './clinicalSheet';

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
  retryHere?: boolean;
}

/** Hallazgo y orientación del BLUE. La rama de orientación no identifica la enfermedad del paciente. */
const PROFILE: Record<BlueProfile, readonly [title: string, finding: string, caveat: string]> = {
  B: [
    'Perfil B',
    'Líneas B anteriores bilaterales con deslizamiento pleural presente.',
    'Este perfil también se observa en fibrosis pulmonar y neumonía difusa. Valora la regularidad pleural.',
  ],
  'B′': [
    'Perfil B′',
    'Patrón B anterior bilateral con deslizamiento abolido.',
    'Puede haber adherencias inflamatorias. El síndrome de dificultad respiratoria aguda (SDRA) también produce este perfil.',
  ],
  'A/B': ['Perfil A/B', 'Líneas B anteriores en un hemitórax y patrón A en el otro.', 'El edema hemodinámico suele ser bilateral.'],
  C: [
    'Perfil C',
    'Consolidación anterior o línea pleural irregular con deslizamiento.',
    'La fibrosis pulmonar también altera la línea pleural.',
  ],
  'A-V-PLAPS': [
    'Perfil A con PLAPS',
    'Patrón A anterior y consolidación o derrame posterolateral.',
    'Un derrame de otra causa también produce PLAPS. Caracteriza su contenido.',
  ],
  'A′': ['Perfil A′ con punto pulmonar', 'Líneas A con deslizamiento abolido.', 'Un punto más posterior sugiere mayor extensión.'],
  nude: [
    'Perfil A sin PLAPS',
    'Patrón A anterior sin consolidación ni derrame posterolateral.',
    'Sin insuficiencia respiratoria aguda es compatible con un pulmón normal.',
  ],
  A: ['Perfil A', '', ''],
};
const VENOUS_ASSUMPTION = 'Se presupone ausencia de trombosis venosa profunda. No se ha explorado el sistema venoso.';
const SIDE: Record<Side, string> = { right: 'derecho', left: 'izquierdo' };
const OTHER: Record<Side, Side> = { right: 'left', left: 'right' };
/** Los seis puntos que se dibujan: el espacio de debajo del PLAPS va con él. */
const SPOTS = BLUE.zones.filter((p) => p.place !== 'plapsLow');
const SEARCH: Record<SearchStep['kind'], string> = {
  start: 'Empezar la búsqueda',
  onward: 'Hacia la axila',
  back: 'Retroceder',
  end: 'No identificado',
};
/** Falta por medir, y no se ha dejado por imposible. */
const pending = ({ signs, unseen }: BlueState, p: BluePoint): boolean => !signs.has(p.id) && !unseen.includes(p);
const capital = (s: string): string => s[0].toUpperCase() + s.slice(1);

/**
 * El protocolo BLUE en un cajón junto a la imagen (decisión 81): el punto actual, la lectura y la rama activa. El esquema
 * completo se consulta a petición. Un solo botón lleno: el paso que sigue. Mientras está abierto, el tórax 3D enseña los puntos
 * en vez de las 12 zonas. Chunk diferido: se pide al abrirlo.
 */
export class BluePanel {
  readonly sheet: ClinicalSheet;
  private compact?: boolean;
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
  private said: { now: Now; pose: ProbePose; failed: boolean } | null = null;
  /** Dónde se vio el punto pulmonar en cada lado, en partes del arco entre el punto inferior y el PLAPS. */
  private found: Partial<Record<Side, number>> = {};
  private drawn = '';
  private busy = false;
  private revision = 0;

  constructor(private readonly options: BluePanelOptions) {
    this.blue = new BlueExam(options.getSim, options.exam);
    this.sheet = new ClinicalSheet('blue', 'Protocolo BLUE', options.trigger, {
      place: 'side',
      closed: () => {
        this.revision++;
        options.exam.setTarget(null);
      },
    });
    this.map = new BlueMap(SPOTS, (p, e) => this.visit(p, e));
    this.now.setAttribute('role', 'status');
    new ResizeObserver(() => this.layout()).observe(this.sheet.el);
    const idle = (): void => undefined;
    this.act = { next: idle, other: idle };
    this.quit = button(this.sheet.body, 'Punto pulmonar no identificado', () => this.leave(), 'link blue-quit');

    this.other = button(this.sheet.foot, '', (e) => this.act.other(e), 'sec');
    this.next = button(this.sheet.foot, '', (e) => this.act.next(e), 'pri');
  }

  /** En una ficha baja, los seis puntos necesitan una sección propia para conservar la superficie táctil. */
  private layout(): void {
    if (!this.sheet.isOpen) return;
    const compact = this.sheet.el.clientHeight < 505;
    if (compact === this.compact) return;
    this.compact = compact;
    const guide = [this.now, this.quit, this.tree.route];
    if (compact) this.sheet.sections(['Guía', ...guide], ['Puntos', this.map.el], ['Esquema', this.tree.el]);
    else this.sheet.sections(['Exploración', this.map.el, ...guide], ['Esquema', this.tree.el]);
  }

  open(): void {
    this.sheet.open(this.options.trigger);
    this.layout();
    this.sheet.first();
    this.render();
  }

  /** Otro paciente, o el mismo desde el principio. */
  reset(): void {
    this.revision++;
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
    this.next.focus({ preventScroll: true });
  }

  private visit(p: BluePoint, e: MouseEvent, at: Pick<ProbePose, 'phi' | 'z' | 'yaw'> = this.blue.pose(p)): void {
    if (this.options.frozen()) this.options.resume();
    this.said = null;
    this.options.goTo(p, at);
    this.sheet.first();
    if (this.compact && e.detail === 0) this.next.focus({ preventScroll: true });
    else this.options.settle(e);
    this.render();
  }

  private async measure(e: MouseEvent): Promise<void> {
    if (this.busy || !this.sheet.isOpen) return;
    const current = this.options.exam.measurementGuard();
    const revision = this.revision;
    this.options.settle(e);
    this.busy = true;
    this.next.setAttribute('aria-busy', 'true');
    this.next.textContent = 'Midiendo…';
    let now: Now;
    let failed = true;
    try {
      await atRest(() => this.options.getSim().pose);
      if (!current() || revision !== this.revision) return;
      const obstacle = this.options.obstacle();
      now = obstacle ? { ...obstacle, retryHere: true } : this.read();
      failed = !!obstacle || this.unread;
    } catch (error) {
      errorLog.report('ui', error);
      now = { title: 'No se pudo medir', detail: errorMessage(error), retryHere: true };
    } finally {
      this.busy = false;
      this.next.removeAttribute('aria-busy');
    }
    this.said = { now, failed, pose: this.options.getSim().pose };
    this.options.measured();
    this.sheet.first();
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
      retryHere: r.retryHere,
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
    this.quit.textContent = search ? 'Punto pulmonar no identificado' : 'Continuar sin valorar este punto';
    this.quit.hidden =
      !this.said ||
      state.step === 'done' ||
      (search ? step === 'end' || step === 'start' : !here || !pending(state, here) || !this.blue.stuck(here));
    if (this.sheet.isOpen) {
      this.publish(state);
      this.sheet.paginate();
    }
  }

  /** Qué se acaba de medir o, si ya se movió la sonda, qué toca. */
  private say(state: BlueState, here: BluePoint | null): void {
    const done = state.step === 'done';
    // Un intento fallido conserva el último B? y explica por qué no se pudo repetir.
    const now = done && !(state.next && this.said?.failed) ? this.result(state) : (this.said?.now ?? this.instruction(state, here));
    this.now.toggleAttribute('data-done', done);
    this.now.replaceChildren(el('strong', '', now.title), el('p', '', now.detail));
    if (now.aside) this.now.append(el('p', 'fine', now.aside));
  }

  private instruction(state: BlueState, here: BluePoint | null): Now {
    const { search } = state;
    if (search) {
      const how = 'Avanza hacia la axila hasta identificar la transición a pleura con deslizamiento.';
      if (state.outcome)
        return {
          title: `Punto pulmonar ${SIDE[OTHER[search]]}`,
          detail: `Deslizamiento abolido también en el hemitórax ${SIDE[search]}: busca allí el segundo punto pulmonar. ${how}`,
        };
      return {
        title: 'Busca el punto pulmonar',
        detail: `Perfil A′ en el hemitórax ${SIDE[search]}: líneas A con deslizamiento abolido. ${how}`,
      };
    }
    const p = here && pending(state, here) && !(state.step === 'front' && isBack(here)) ? here : state.next!;
    const spot = SPOTS.findIndex((s) => s === p || (isBack(s) && isBack(p) && s.side === p.side));
    const title = `${spot + 1} · ${capital(p.name)}`;
    if (p.place === 'plapsLow')
      return { title, detail: 'Espacio inmediatamente inferior, sobre el diafragma: ¿hay derrame pleural o consolidación?' };
    if (state.step === 'plaps')
      return {
        title,
        detail: 'Perfil A: región anterior sin hallazgos. Explora la región posterolateral: ¿hay consolidación o derrame?',
        aside: VENOUS_ASSUMPTION,
      };
    return { title, detail: 'Valora el deslizamiento pleural y la presencia de líneas B.' };
  }

  /** Un lado con la pleura quieta donde no apareció el punto pulmonar: qué puede ser. */
  private quiet({ signs }: BlueState, side: Side): string {
    const own = BLUE.zones.filter((p) => p.side === side).map((p) => signs.get(p.id));
    if (own.includes('B?') || own.includes('B′') || own.includes('isolated'))
      return 'En otro punto de ese lado hay líneas B, que indican contacto pleural local. Repite el punto sin deslizamiento.';
    if (own.includes('C')) return 'El perfil C en otro punto exige correlación con la imagen. Repite el punto sin deslizamiento.';
    return own.includes('A') || own.includes('B')
      ? 'Otro punto de ese hemitórax conserva el deslizamiento, lo que excluye un neumotórax completo. Repite el punto sin deslizamiento.'
      : 'Puede tratarse de un neumotórax completo o de otra causa de abolición del deslizamiento. Se requiere otra prueba de imagen.';
  }

  private result(state: BlueState): Now {
    const { outcome, profile, still, lungPoints, unseen } = state;
    if (!outcome || !profile) {
      if (state.next && state.signs.get(state.next.id) === 'B′')
        return {
          title: 'Hallazgo unilateral',
          detail: `En el punto ${state.next.name} hay patrón B con deslizamiento abolido. Para asignar el perfil B′ se requiere este hallazgo en ambos hemitórax. Revisa los puntos anteriores.`,
        };
      if (state.next && state.signs.get(state.next.id) === 'isolated')
        return {
          title: 'Deslizamiento abolido',
          detail: `En el punto ${state.next.name} las líneas B aisladas indican contacto pleural local. Desplaza la sonda unos milímetros en el mismo espacio y repite la medición.`,
        };
      if (state.next)
        return {
          title: 'Deslizamiento no valorable',
          detail: `Líneas B en el punto ${state.next.name}. Repite la medición para distinguir entre deslizamiento presente y abolido antes de asignar un perfil.`,
        };
      const title = 'Algoritmo no concluyente';
      if (!still.length) {
        const names = [...new Set(unseen.map((p) => p.name))].join(', ');
        return {
          title,
          detail: `Puntos no valorados: ${names}. Sin ellos no se puede asignar una causa: busca otra ventana u otra prueba de imagen.`,
        };
      }
      if (still.length > 1)
        return {
          title,
          detail:
            'Perfil A′ bilateral sin punto pulmonar. El deslizamiento abolido puede deberse a neumotórax u otras causas. Se requiere otra prueba de imagen para valorar la extensión.',
        };
      return { title, detail: `Perfil A′ en el hemitórax ${SIDE[still[0]]}, sin punto pulmonar. ${this.quiet(state, still[0])}` };
    }
    const { sensitivity, specificity } = blueAccuracy(outcome);
    const [title, finding, caveat] = PROFILE[profile];
    const lost = still.find((side) => !lungPoints[side]);
    const seen = (['right', 'left'] as const).filter((side) => lungPoints[side]);
    const side = seen.length > 1 ? 'bilateral' : SIDE[seen[0]];
    const cause = {
      edema: 'edema pulmonar hemodinámico',
      pneumonia: 'neumonía',
      pneumothorax: `neumotórax ${side}`,
      obstructive: 'EPOC o asma',
    }[outcome];
    const veins = state.path.includes('veins') ? ` ${VENOUS_ASSUMPTION}` : '';
    const observation = lost ? `Punto pulmonar ${side}. ${finding}` : finding;
    const warning = lost
      ? `Deslizamiento también abolido en el hemitórax ${SIDE[lost]}, sin punto pulmonar. ${this.quiet(state, lost)}`
      : caveat;
    const group = outcome === 'pneumonia' ? ' para los perfiles de neumonía en conjunto' : '';
    return {
      title,
      detail: `${observation} ${warning}${veins} En insuficiencia respiratoria aguda, el BLUE orienta a ${cause}.`,
      aside: `Estudio original en UCI con diagnóstico único definido. Se excluyeron las causas infrecuentes. Sensibilidad del ${sensitivity} % y especificidad del ${specificity} %${group}.`,
    };
  }

  /** El botón lleno es el paso que sigue: medir donde está la sonda o llevarla a donde toca. */
  private offer(state: BlueState, here: BluePoint | null): void {
    const { next, other } = this;
    const measure = (e: MouseEvent): void => void this.measure(e);
    const fresh = this.said !== null;
    other.hidden = false;
    if (state.step === 'done') {
      const retry = state.next;
      if (retry) {
        const ready = here?.id === retry.id;
        const review = !ready && here && !isBack(here) && state.signs.get(retry.id) === 'B′';
        other.textContent = review ? 'Medir aquí' : 'Concluir';
        next.textContent = ready ? 'Medir otra vez' : 'Revalorar';
        this.act = { other: review ? measure : () => this.options.conclude(), next: ready ? measure : (e) => this.visit(retry, e) };
        return;
      }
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
        next.textContent = `Buscar en el lado ${SIDE[side]}`;
        this.act = { next: advance, other: () => this.options.conclude() };
        return;
      }
      other.hidden = step.kind === 'start';
      const advanceFirst = step.kind === 'start' || (fresh && !this.said?.now.retryHere);
      const readLabel = fresh ? 'Medir otra vez' : 'Medir aquí';
      other.textContent = advanceFirst ? readLabel : label;
      next.textContent = advanceFirst ? label : readLabel;
      this.act = advanceFirst ? { next: move, other: measure } : { next: measure, other: move };
      return;
    }
    const due = here && pending(state, here) && !(state.step === 'front' && isBack(here));
    if (due && here.place === 'plaps' && fresh && this.unread) {
      const low = BLUE.zones.find((p) => p.side === here.side && p.place === 'plapsLow')!;
      other.textContent = 'Medir otra vez';
      next.textContent = 'Espacio inferior';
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
      target.place === 'plapsLow' && here?.side === target.side && isBack(here) ? 'Espacio inferior' : `Ir al ${target.name}`;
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
