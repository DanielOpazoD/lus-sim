import { errorLog, errorMessage } from '../app/errorLog';
import { Exam, type ExamReading } from '../app/exam';
import { zoneAt, zoneCenter, zoneSpan } from '../app/probeLocation';
import type { Simulator } from '../app/simulator';
import type { ZoneGuide } from '../app/zoneGuide';
import { loadLungLesions } from '../anatomy/organs/lungLesionRuntime';
import { caseById } from '../cases';
import { evaluateProtocol, siteKey, type ProtocolResult, type Zone, type ZoneResult } from '../lus/protocols';
import { hasLesions } from '../physiology/lungLesions';
import type { PatientState } from '../physiology/patientState';
import type { PatientPosition, ProbePose } from '../probe/probe';
import type { BluePanel } from './bluePanel';
import { Conclusion } from './conclusion';
import './immersive.css';
import './free.css';
import { keyTaken } from './keyboardShortcuts';
import { $, atRest, button, chemical, el, setText } from './controls';
import type { HeartFailureControls } from './heartFailurePanel';
import { type CardAction, gradeChip, NO_IMAGE, ReadingCard, zoneCode } from './readingCard';
import { icon } from './icons';
import { ClinicalSheet } from './clinicalSheet';
import { bReview } from './bReview';
import './sheets.css';

export interface ExamRailOptions {
  getSim: () => Simulator;
  guide: ZoneGuide;
  frozen: () => boolean;
  /** La GPU se perdió: no hay imagen, y medir daría un cero falso. */
  lost: () => boolean;
  resume: () => void;
  setPose: (pose: ProbePose) => void;
  setPosition: (position: PatientPosition) => void;
  /** Lleva la sonda y la cámara a la zona; falso si el tórax no puede (la sonda va igual). */
  goTo: (zoneId: string, at?: Pick<ProbePose, 'phi' | 'z' | 'yaw'>) => boolean;
  /** Cambia el paciente del simulador (transaccional); devuelve el error, o null. */
  loadPatient: (make: () => PatientState) => unknown;
  /** Avisa cuando otro simulador ocupa el sitio del anterior («Restablecer paciente»). */
  onReplaced: (listener: () => void) => void;
  pickPatient: () => void;
}

/**
 * Por debajo de este acoplamiento medio (0–1) la sonda no apoya. El detector ya no da un grado falso con la sonda al aire, pero solo ve la
 * imagen y se equivoca de causa: desde 4 mm lee «casi negra: sube la ganancia», y a 3,5 mm, «hay hueso delante» o un grado con la mitad de
 * las líneas. Medido en los pacientes 1 a 3: apoyada, girada o inclinada hasta 40°, no baja de 0,33; separada 2 mm, 0,65; 3 mm, 0,10; 4 mm, 0.
 */
const MIN_COUPLING = 0.15;

const LOOSE = {
  title: 'Sin contacto acústico',
  detail: 'El aire interpuesto impide la transmisión del ultrasonido: apoya la sonda en la piel y mide de nuevo.',
};

const measured = (r: ProtocolResult): number => r.zones.filter((z) => z.value !== null).length;

/**
 * El examen de un paciente en el carril (decisiones 58 y 59): signos vitales, las zonas con su grado, «Medir zona» y «Concluir»; y su
 * historia, en un cajón. Tocar una zona lleva allí la sonda; dentro de ella, el alumno busca el peor espacio. Chunk diferido: se pide
 * tras la primera imagen.
 */
export class ExamRail {
  readonly exam: Exam;
  private readonly card: ReadingCard;
  private readonly image = $('sector-wrap');
  private readonly vitals = $('vitals');
  private readonly progress = $('exam-progress');
  private readonly zones = $('zones');
  private readonly measureButton = $<HTMLButtonElement>('measure');
  private readonly concludeButton = $<HTMLButtonElement>('conclude');
  private readonly historyButton = $<HTMLButtonElement>('history-toggle');
  private readonly blueButton = $<HTMLButtonElement>('blue-toggle');
  private readonly history = new ClinicalSheet('history', 'Historia clínica', this.historyButton);
  private readonly conclusion: Conclusion;
  /** Pastillas dibujadas, por zona; se rehacen solo al cambiar de protocolo. */
  private pills = new Map<string, HTMLButtonElement>();
  private readonly route = $<HTMLSelectElement>('route');
  private mode = 0;
  private get free() {
    return !this.mode && this.exam.protocol.id === 'lus12';
  }
  private drawnProtocol = '';
  private loading = false;
  private measuring = false;
  private here: Zone | null = null;
  /** Mientras se cumpla, lo que dice la tarjeta es cierto; cuando no, se retira. */
  private endReview?: () => void;
  private holds: () => boolean = () => true;
  /** La zona tocada con la imagen congelada: la sonda va al reanudar, se reanude como se reanude. */
  private pending: string | null = null;
  private teacher: HeartFailureControls | null = null;
  private blue: BluePanel | null = null;

  constructor(
    private readonly options: ExamRailOptions,
    caseId: string,
  ) {
    this.exam = new Exam(options.getSim, options.guide, caseById(caseId));
    this.route.disabled = false;
    this.route.onchange = () => {
      this.exam.setProtocol('lus12');
      this.mode = this.route.selectedIndex;
      this.conclusion.study = this.mode !== 2;
      this.changed('', 'protocol');
    };
    this.card = new ReadingCard(this.dismiss);
    const tools = $('thorax-tools');
    tools.addEventListener('click', () => tools.setAttribute('aria-expanded', String(tools.getAttribute('aria-expanded') !== 'true')));
    const view = $('immerse');
    view.onclick = () => {
      const enter = view.ariaPressed !== 'true';
      view.ariaPressed = String(enter);
      (enter ? this.image : options.frozen() ? $('freeze') : view).focus({ preventScroll: true });
    };
    document.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.repeat) return;
      if (e.key === 'Escape') {
        if (view.ariaPressed === 'true') view.click();
        else this.clear();
      }
      if (e.key.toLowerCase() === 'i' && view.offsetWidth && !keyTaken(e)) view.click();
    });
    // Las flechas recorren la cuadrícula. Solo la activación del botón mueve la sonda.
    this.zones.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const pills = [...this.pills.values()];
      const i = pills.indexOf(e.target as HTMLButtonElement);
      const cols = Number(this.zones.style.getPropertyValue('--columns'));
      const by = { ArrowUp: -cols, ArrowDown: cols, ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (i < 0 || !by) return;
      e.preventDefault();
      e.stopPropagation(); // la misma flecha no debe desplazar el cine
      if ((by === 1 && i % cols === cols - 1) || (by === -1 && i % cols === 0)) return;
      pills[i + by]?.focus();
    });
    this.conclusion = new Conclusion(this.exam, {
      trigger: this.concludeButton,
      repeat: (e) => {
        this.exam.start();
        this.blue?.reset();
        this.visit(this.exam.protocol.zones[0].id);
        this.settle(e);
      },
      another: options.pickPatient,
      explore: (e, id) => {
        if (id) this.visit(id);
        this.settle(e);
      },
    });
    this.measureButton.addEventListener('click', (e) => {
      this.settle(e);
      void this.measure();
    });
    this.concludeButton.addEventListener('click', () => this.conclusion.sheet.toggle(this.concludeButton));
    this.historyButton.addEventListener('click', () => this.history.toggle(this.historyButton));
    this.historyButton.disabled = this.blueButton.disabled = false;
    this.blueButton.addEventListener('click', () => void this.openBlue());
    button(this.history.foot, 'Explorar', () => this.history.close(), 'pri');
    options.onReplaced(() => {
      if (this.loading) return;
      const some = this.exam.hasRecords;
      this.exam.start();
      this.changed(some ? 'Paciente restablecido: se borraron las medidas.' : '');
    });
    window.setInterval(() => {
      this.exam.tick();
      this.teacher?.tick();
    }, 1000);
    this.describe();
    this.render();
  }

  /**
   * Cambia de paciente y empieza su examen; si no se pudo, sigue el anterior y devuelve el error. `wanted` dice si todavía se quiere: mientras
   * se descargaban las lesiones se pudo elegir otro, o seguir con el de antes, y entonces no toca nada.
   */
  async choose(id: string, wanted: () => boolean): Promise<unknown> {
    const next = caseById(id);
    let error: unknown;
    // primero, el código de sus lesiones: sin él se vería, y se mediría, un pulmón sano
    if (hasLesions(next.patient().lesions)) {
      try {
        await loadLungLesions();
      } catch (e) {
        return e;
      }
      if (!wanted()) return null;
    }
    // la zona que esperaba a reanudar era del paciente de antes: el nuevo empieza en su punto de partida
    const { pending } = this;
    this.pending = null;
    this.loading = true;
    try {
      error = this.options.loadPatient(() => next.patient());
    } finally {
      this.loading = false;
    }
    if (error) {
      this.pending = pending;
      return error;
    }
    this.exam.start(next);
    this.describe();
    this.changed('');
    this.teacher?.showInput();
    if (!this.free) this.history.open($('patient-button'));
    return null;
  }

  /** Algo borró lo medido o cambió el protocolo: se vuelve a pintar todo y, si hay algo que decir, lo dice la tarjeta. */
  changed(message: string, source: 'patient' | 'protocol' | 'water' = 'patient'): void {
    this.pending = null;
    if (message) this.say(() => true, message);
    else this.clear();
    this.conclusion.reset();
    // El formato de puntuación del docente no altera los puntos ni la búsqueda del BLUE.
    if (source !== 'protocol') this.blue?.reset();
    else this.describe();
    this.render();
  }

  /** La tarjeta, y hasta cuándo vale. */
  private say(holds: () => boolean, title: string, detail = '', action?: CardAction): void {
    this.endReview?.();
    this.card.say(title, detail, action);
    this.holds = holds;
  }

  private clear(): void {
    this.endReview?.();
    this.holds = () => true;
    if (this.card.clear()) this.measureButton.focus({ preventScroll: true });
  }

  /** Con el puntero, el foco va a la imagen: Espacio congela y las flechas inclinan la sonda. Con el teclado sigue en el examen. */
  private settle(e: MouseEvent, to: HTMLElement = this.measureButton): void {
    (e.detail ? this.image : to).focus({ preventScroll: true });
  }

  private readonly dismiss = (e: MouseEvent): void => {
    this.clear();
    this.settle(e);
  };

  private readonly resume: CardAction = {
    label: 'Reanudar',
    run: (e) => {
      this.options.resume();
      this.settle(e);
    },
  };

  /** El cajón «Docente», en su chunk: el mando hemodinámico, los protocolos y la verdad del modelo. */
  async openTeacher(back: () => void, exportData: () => void): Promise<void> {
    const { HeartFailureControls: View } = await import('./heartFailurePanel');
    this.teacher ??= new View({
      exam: this.exam,
      frozen: this.options.frozen,
      lost: this.options.lost,
      changed: (message, source) => this.changed(message, source),
      back,
      exportData,
    });
    this.teacher.showInput();
    this.teacher.sheet.open();
    this.teacher.render();
  }

  /** El BLUE, en su chunk. */
  private async openBlue(): Promise<void> {
    const { options } = this;
    this.blueButton.setAttribute('aria-busy', 'true');
    try {
      const { BluePanel: View } = await import('./bluePanel');
      this.blue ??= new View({
        trigger: this.blueButton,
        exam: this.exam,
        guide: options.guide,
        getSim: options.getSim,
        frozen: options.frozen,
        resume: options.resume,
        goTo: (p, at) => {
          if (!options.goTo(p.id, at)) options.setPose({ ...options.getSim().pose, ...at, rock: 0, tilt: 0, lift: 0 });
        },
        obstacle: () => {
          if (options.lost()) return { title: 'Imagen no disponible', detail: NO_IMAGE };
          if (options.frozen()) return { title: 'Imagen congelada', detail: 'Reanúdala para medir.' };
          return this.loose() ? LOOSE : null;
        },
        settle: (e) => this.settle(e, e.currentTarget as HTMLElement),
        measured: () => {
          this.conclusion.reset();
          this.render();
        },
        conclude: () => this.conclusion.sheet.open(this.concludeButton),
      });
      this.clear();
      this.blue.open();
    } catch (e) {
      errorLog.report('ui', e);
      this.say(() => true, 'No se pudo abrir el BLUE', errorMessage(e));
    } finally {
      this.blueButton.removeAttribute('aria-busy');
    }
  }

  /** La sonda no apoya en la piel. */
  private loose(): boolean {
    return !this.options.frozen() && this.options.getSim().renderer.meanCoupling() < MIN_COUPLING;
  }

  /** Lleva la sonda a una zona. A la espalda solo se llega con el paciente sentado: se le sienta, y se dice. */
  private visit(id: string): void {
    const { options } = this;
    const zone = this.exam.protocol.zones.find((z) => z.id === id)!;
    this.exam.setTarget(id);
    this.pending = options.frozen() ? id : null;
    if (this.pending) {
      this.say(options.frozen, 'Imagen congelada', 'La sonda se moverá al reanudar.', this.resume);
      options.goTo(id);
      return this.render();
    }
    const sitting = () => options.getSim().patient.position === 'sitting';
    const sit = zone.extent?.face === 'posterior' && !sitting();
    if (sit) options.setPosition('sitting');
    if (!options.goTo(id)) {
      const sim = options.getSim();
      options.setPose({ ...sim.pose, ...zoneCenter(sim.scene, zoneSpan(sim.scene, zone)), yaw: 0, rock: 0, tilt: 0, lift: 0 });
    }
    this.clear();
    this.sync();
    this.card.announce(`La sonda va a ${zone.label}`);
    if (sit) this.say(sitting, 'Paciente sentado', 'Permite explorar la región posterior.');
    this.render();
  }

  private async measure(): Promise<void> {
    if (this.measuring) return;
    const current = this.exam.measurementGuard();
    this.endReview?.();
    this.measuring = true;
    this.measureButton.setAttribute('aria-busy', 'true');
    this.measureButton.textContent = 'Midiendo…';
    try {
      // el tórax la lleva a la zona deslizándola
      await atRest(() => this.options.getSim().pose);
      if (!current()) return;
      this.sync();
      this.read();
    } catch (e) {
      errorLog.report('ui', e);
      this.say(() => true, 'No se pudo medir', errorMessage(e));
    } finally {
      this.measuring = false;
      this.measureButton.removeAttribute('aria-busy');
      if (current()) this.conclusion.reset();
      this.render();
    }
  }

  /** Mide un clip y lo dice; sin imagen, congelada o con la sonda al aire no hay clip, y se dice por qué. */
  private read(): void {
    const { getSim, setPose, frozen, lost } = this.options;
    if (lost()) return this.say(lost, 'Imagen no disponible', NO_IMAGE);
    const { pose } = getSim();
    const still = () => getSim().pose === pose;
    if (this.loose()) {
      const press = (e: MouseEvent) => {
        setPose({ ...pose, lift: 0 });
        this.dismiss(e);
      };
      const action = pose.lift > 0 ? { label: 'Apoyar', run: press } : undefined;
      return this.say(still, LOOSE.title, LOOSE.detail, action);
    }
    const sim = getSim(),
      review = bReview(sim);
    const r = this.exam.measure(frozen(), review.capture);
    if (r.status === 'frozen') return this.say(frozen, r.finding, r.detail, this.resume);
    const { here } = this;
    if (this.free) this.exam.setTarget(null);
    const next = !this.free && r.next;
    this.holds = r.zone ? () => this.here === here : still;
    let action: CardAction | undefined;
    if (next)
      action = {
        label: `Ir a ${zoneCode(next.label)}`,
        run: (e) => {
          this.visit(next.id);
          this.settle(e);
        },
      };
    else if (r.observation?.unread === 'oblique')
      action = {
        label: 'Enderezar',
        run: (e) => {
          setPose({ ...getSim().pose, tilt: 0 });
          this.dismiss(e);
        },
      };
    if (r.method) {
      const view = review.show(this.image);
      const equipment = sim.equipment;
      if (view) {
        const { box } = view;
        this.endReview = () => {
          if (box.contains(document.activeElement)) this.measureButton.focus({ preventScroll: true });
          view.dispose();
          this.endReview = undefined;
          this.holds = holds;
        };
        const holds = this.holds;
        this.holds = () => {
          if (!still() || sim.equipment !== equipment || frozen() || lost() || box.closest('.mmode')) this.endReview?.();
          return holds();
        };
      }
    }
    this.card.show(r, this.alone(r), this.scored, this.free, action);
  }

  /** Lo que vale este espacio por sí solo. */
  private alone({ zone, observation }: ExamReading): ZoneResult['value'] {
    if (!zone || !observation) return null;
    const only = evaluateProtocol(this.exam.protocol, new Map([[siteKey(zone.sites[0]), observation]]));
    return only.zones.find((z) => z.zone.id === zone.id)!.value;
  }

  private get scored(): boolean {
    return this.exam.protocol.value === 'score';
  }

  /** Dónde está la sonda ahora: su zona se marca y el botón dice cuál mediría. Y, al reanudar, la sonda va a la zona que esperaba. */
  sync(): void {
    if (this.pending && !this.options.frozen()) return this.visit(this.pending);
    this.blue?.sync();
    const sim = this.options.getSim();
    const here = zoneAt(sim.scene, this.exam.protocol, sim.pose);
    const moved = here !== this.here;
    this.here = here;
    if (!this.holds()) this.clear();
    if (!moved) return;
    this.renderMarks();
    this.renderActions();
  }

  private describe(): void {
    const c = this.exam.case;
    const [sat, fr] = c.vitals;
    const oxygen = sat.name.match(/ \(FiO₂ .*\)/)?.[0] ?? '';
    this.vitals.replaceChildren(
      ...(this.free ? [sat, fr] : c.vitals).map((v) => {
        const item = el('div');
        // Libre conserva las unidades y la FiO₂ si el paciente recibe oxígeno.
        item.append(
          chemical('dt', v.short),
          chemical('dd', this.free ? v.value + (v === sat ? oxygen : '') : v.value.replace(/\/min$| mmHg$| °C$| lpm$/, '')),
        );
        return item;
      }),
    );
    const list = el('dl', 'facts');
    for (const { name, value } of c.vitals) {
      const item = el('div');
      item.append(chemical('dt', name), el('dd', '', value));
      list.append(item);
    }
    const task = el('div', 'callout');
    const study = this.conclusion.study;
    task.append(el('strong', '', study ? 'Diagnóstico del caso' : 'Objetivo'), el('p', '', study ? c.answer.diagnosis : c.task));
    const brief = el('div', 'brief');
    brief.append(
      el('strong', '', c.reason.replace(', ', ' · ')),
      chemical('p', `SpO₂ ${sat.value}${oxygen} · FR ${fr.value}`),
      ...(study ? [] : [el('p', '', '¿Qué diagnóstico es más probable?')]),
    );
    this.history.sections(
      ['Caso', el('h3', '', c.name), brief, task, el('p', 'fine', 'Historia ficticia, sin datos de pacientes reales.')],
      ['Anamnesis', ...c.history.map((line) => el('p', '', line))],
      [
        'Exploración',
        ...(c.examination ? [el('h3', '', 'Exploración física'), el('p', '', c.examination)] : []),
        el('h3', '', 'Signos vitales'),
        list,
      ],
    );
  }

  private drawPills(): void {
    const { protocol } = this.exam;
    const key = protocol.id + this.free;
    if (key === this.drawnProtocol) return;
    this.drawnProtocol = key;
    this.route.selectedIndex = protocol.id === 'lus12' ? this.mode : 3;
    const zones = this.free ? protocol.zones.filter((z) => /-(ant-sup|lat-bas|post-bas)$/.test(z.id)) : protocol.zones;
    const perSide = Math.max(...(['right', 'left'] as const).map((s) => zones.filter((z) => z.side === s).length));
    this.zones.style.setProperty('--columns', String(Math.min(6, perSide)));
    this.zones.dataset.protocol = protocol.id;
    this.pills = new Map(
      zones.map((z) => {
        const pill = el('button', 'zone');
        pill.type = 'button';
        pill.dataset.zone = z.id;
        pill.title = z.label;
        pill.addEventListener('click', (e) => {
          this.visit(z.id);
          this.settle(e, pill);
        });
        return [z.id, pill];
      }),
    );
    this.zones.replaceChildren(...this.pills.values());
  }

  private render(): void {
    this.drawPills();
    for (const result of this.exam.result().zones) {
      const { zone, value } = result;
      const pill = this.pills.get(zone.id);
      if (!pill) continue;
      pill.dataset.value = value === null ? '' : String(value);
      const label = el('span', '', zoneCode(zone.label));
      if (this.free) label.append(el('small', '', zone.label.split(' ')[1]));
      pill.replaceChildren(label, gradeChip(this.scored && this.exam.recorded(result) ? (value ?? 'NE') : value, this.scored));
    }
    this.renderMarks();
    this.renderActions();
    this.teacher?.render();
  }

  /** La zona marcada es donde está la sonda, la que mediría el botón; la que sigue lleva otra marca, más tenue. */
  private renderMarks(): void {
    const r = this.exam.result();
    // sin nada medido ni elegido, se empieza por la primera
    const target = this.options.guide.target ?? (this.exam.student.size ? null : r.zones[0].zone.id);
    for (const { zone, value } of r.zones) {
      const pill = this.pills.get(zone.id);
      if (!pill) continue;
      const here = zone === this.here;
      const next = !this.free && zone.id === target && !here;
      const state =
        value === null
          ? this.scored && this.exam.signs(zone.id).size
            ? 'hallazgo sin grado'
            : 'sin medir'
          : value === 'NE'
            ? 'medida, sin grado'
            : this.scored
              ? `grado ${value}`
              : `${value}`;
      pill.setAttribute('aria-label', [zone.label, ...(next ? ['siguiente'] : []), state].join(', '));
      if (here) pill.setAttribute('aria-current', 'location');
      else pill.removeAttribute('aria-current');
      pill.toggleAttribute('data-next', next);
    }
  }

  private renderActions(): void {
    const r = this.exam.result();
    // se concluye con las 12 zonas, sea cual sea el protocolo del docente
    const all = this.conclusion.result();
    const recorded = all.zones.filter((z) => this.exam.recorded(z)).length;
    const progress = this.scored ? recorded : measured(r);
    this.progress.hidden = this.free;
    $('immerse').hidden = !this.free;
    this.progress.style.setProperty('--measured', progress / r.zones.length + 'turn');
    setText(this.progress, `${progress} de ${r.zones.length} zonas`);
    if (!this.measuring) {
      this.measureButton.replaceChildren(icon('scan'), 'Medir zona');
      if (this.here) this.measureButton.append(' ', el('span', '', zoneCode(this.here.label)));
      this.measureButton.disabled = false;
    }
    // al completar, lo que toca es concluir
    const complete = measured(all) === all.zones.length;
    this.measureButton.className = complete ? 'sec' : 'pri';
    this.concludeButton.className = complete ? 'pri' : 'sec';
    if (this.conclusion.study) {
      this.concludeButton.disabled = false;
      this.concludeButton.textContent = 'Diagnóstico';
      return;
    }
    this.concludeButton.disabled = !recorded;
    this.concludeButton.replaceChildren(icon('check'), 'Concluir', el('small', '', `${recorded} de ${all.zones.length}`));
  }
}
