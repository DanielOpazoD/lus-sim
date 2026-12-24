import { Exam } from '../app/exam';
import type { Simulator } from '../app/simulator';
import type { ZoneGuide } from '../app/zoneGuide';
import { caseById, type ClinicalCase } from '../cases';
import type { PatientState } from '../physiology/patientState';
import { button, row, setPressed } from './controls';
import { HeartFailureControls } from './heartFailurePanel';

/**
 * El examen de un paciente (decisión 58): su ficha, las zonas con lo medido y, plegada, la parte docente. Es una columna junto a la
 * imagen, no una ventana encima: el tórax y la ecografía siguen a la vista. En el teléfono, un bloque plegable que cede su sitio al
 * tórax. Chunk diferido: se pide al elegir un paciente o al abrirlo desde los ajustes.
 */
const CSS = `
.exam-pane { min-width: 0; display: flex; flex-direction: column; background: var(--panel);
  border: 1px solid var(--border); border-radius: 8px; }
.exam-heading { display: flex; align-items: center; gap: 4px; min-height: 52px; padding: 4px 4px 0 16px; }
.exam-heading h2 { flex: 1; margin: 0; font-size: 16px; font-weight: 600; outline: none; }
.exam-heading > .exam-fold { display: none; }
.exam-measure { display: grid; gap: 8px; padding: 4px 16px 12px; border-bottom: 1px solid var(--border); }
.exam-measure > button { width: 100%; }
.exam-hint { margin: 0; min-height: 2.9em; font-size: 13px; line-height: 1.45; color: var(--text); }
.exam-body { overflow-y: auto; padding: 12px 16px 16px; scrollbar-width: thin; }
.exam-body h3 { margin: 16px 0 8px; font-size: 14px; font-weight: 600; }
.exam-body p { margin: 0 0 8px; font-size: 13px; }
.exam-vitals { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; margin: 8px 0 12px; font-size: 13px; }
.exam-vitals dt { color: var(--muted); }
.exam-vitals dd { margin: 0; font-variant-numeric: tabular-nums; }
.exam-task { font-weight: 600; }
.exam-zones { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.exam-zones > span { font-size: 12px; color: var(--muted); }
.exam-zones > button { display: flex; justify-content: space-between; gap: 6px; padding: 8px 10px; text-align: left; font-size: 12px; }
.exam-zones > button > b { font-variant-numeric: tabular-nums; }
.exam-total { font-size: 13px; margin: 10px 0 0; }
.exam-teacher { border-top: 1px solid var(--border); }
.exam-body > .row { margin-bottom: 16px; }
.exam-teacher > summary { min-height: 44px; display: flex; align-items: center; font-size: 13px; color: var(--muted); cursor: pointer; }
.exam-answer > p:first-child { font-weight: 600; }
.exam-answer > p:last-child { color: var(--muted); }
.exam-fiction { color: var(--muted); font-size: 12px; }
@media (max-width: 1250px) {
  .exam-heading > .exam-fold { display: inline-flex; padding-inline: 8px; }
  .exam-hint { min-height: 1.45em; }
  /* plegada, una sola fila con «Medir aquí» y, debajo, lo medido */
  .exam-pane.folded { display: grid; grid-template-columns: minmax(0, 1fr) auto auto 44px; align-items: center; gap: 4px;
    padding: 4px 4px 6px 12px; }
  .exam-pane.folded > .exam-heading, .exam-pane.folded > .exam-measure { display: contents; }
  .exam-pane.folded h2 { grid-area: 1 / 1; font-size: 14px; }
  .exam-pane.folded .exam-measure > button { grid-area: 1 / 2; width: auto; }
  .exam-pane.folded .exam-fold { grid-area: 1 / 3; }
  .exam-pane.folded .icon-btn { grid-area: 1 / 4; }
  .exam-pane.folded .exam-hint { grid-area: 2 / 1 / 3 / -1; font-size: 12px; }
  .exam-pane.folded > .exam-body { display: none; }
}
`;

export interface ExamPanelOptions {
  getSim: () => Simulator;
  guide: ZoneGuide;
  frozen: () => boolean;
  /** Cambia el paciente del simulador (transaccional); devuelve el error, o null. */
  loadPatient: (make: () => PatientState) => unknown;
  onFrozen: (listener: () => void) => void;
  /** Avisa cuando otro simulador ocupa el sitio del anterior («Restablecer paciente»). */
  onReplaced: (listener: () => void) => void;
}

export class ExamPanel {
  private readonly exam: Exam;
  private readonly host: HTMLElement;
  private readonly title = document.createElement('h2');
  private readonly hint = document.createElement('p');
  private readonly card = document.createElement('div');
  private readonly zones = document.createElement('div');
  private readonly total = document.createElement('p');
  private readonly answer = document.createElement('div');
  private readonly solution = document.createElement('details');
  private readonly teacher = document.createElement('details');
  private readonly controls: HeartFailureControls;
  private readonly fold: HTMLButtonElement;
  private loading = false;

  constructor(
    private readonly options: ExamPanelOptions,
    caseId: string,
  ) {
    this.exam = new Exam(options.getSim, options.guide, caseById(caseId));
    this.host = document.getElementById('exam-panel')!;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    const heading = document.createElement('div');
    heading.className = 'exam-heading';
    this.title.tabIndex = -1;
    heading.append(this.title);
    this.fold = button(heading, 'Ver ficha', () => this.setFolded(!this.host.classList.contains('folded'))).el;
    this.fold.className = 'secondary exam-fold';
    const close = button(heading, '✕', () => this.close()).el;
    close.className = 'icon-btn';
    close.setAttribute('aria-label', 'Cerrar el examen');

    const measure = document.createElement('div');
    measure.className = 'exam-measure';
    button(measure, 'Medir aquí', () => {
      this.hint.textContent = this.exam.measure(options.frozen());
      this.render();
    }).el.classList.add('primary');
    this.hint.className = 'exam-hint';
    this.hint.setAttribute('role', 'status');
    measure.append(this.hint);

    const body = document.createElement('div');
    body.className = 'exam-body';
    const zonesTitle = document.createElement('h3');
    zonesTitle.textContent = 'Zonas';
    this.zones.className = 'exam-zones';
    this.total.className = 'exam-total';
    body.append(this.card, zonesTitle, this.zones, this.total);
    button(row(body), 'Borrar medidas', () => {
      this.exam.clear();
      this.hint.textContent = '';
      this.render();
    });
    this.answer.className = 'exam-answer';
    const controls = document.createElement('div');
    // dos desplegables: abrir los mandos no enseña la respuesta
    for (const [details, name, content] of [
      [this.solution, 'Respuesta', this.answer],
      [this.teacher, 'Mandos del docente', controls],
    ] as const) {
      details.className = 'exam-teacher';
      details.append(Object.assign(document.createElement('summary'), { textContent: name }), content);
      body.append(details);
    }
    this.controls = new HeartFailureControls(controls, this.exam, options.frozen, (message) => {
      if (message !== undefined) this.hint.textContent = message;
      this.render();
    });
    this.host.append(heading, measure, body);

    options.onReplaced(() => {
      if (this.loading) return;
      const measured = this.exam.student.size > 0;
      this.exam.start();
      this.controls.showInput();
      this.hint.textContent = measured ? 'Paciente restablecido: se borraron las medidas.' : '';
      this.render();
    });
    // sin sitio para todo, la ficha cede a lo que crece con la imagen: el cine y la revisión, o la franja M
    const yieldSpace = (): void => {
      if (window.matchMedia('(max-width: 1250px)').matches) this.setFolded(true);
    };
    options.onFrozen(yieldSpace);
    document.querySelector('.modebar')!.addEventListener('click', (e) => {
      if ((e.target as Element).closest('.mmode-toggle')) yieldSpace();
    });
    // en el teléfono, el tórax y la ficha se turnan: juntos no dejarían sitio a la imagen
    document.getElementById('navigator-toggle')!.addEventListener('click', (e) => {
      if ((e.currentTarget as HTMLElement).getAttribute('aria-expanded') === 'true') this.setFolded(true);
    });
    window.matchMedia('(max-width: 800px)').addEventListener('change', (e) => {
      if (e.matches && document.getElementById('navigator-toggle')!.getAttribute('aria-expanded') === 'true') this.setFolded(true);
    });
    window.setInterval(() => {
      this.exam.tick();
      if (this.teacher.open && !this.host.hidden) this.controls.renderStatus();
    }, 1000);
    this.describe(this.exam.case);
    this.render();
  }

  get caseId(): string {
    return this.exam.case.id;
  }

  /** Cambia de paciente y empieza su examen; si no se pudo, sigue el anterior y devuelve el error. */
  choose(id: string): unknown {
    const next = caseById(id);
    this.loading = true;
    let error: unknown;
    try {
      error = this.options.loadPatient(() => next.patient());
    } finally {
      this.loading = false;
    }
    if (error) return error;
    this.exam.start(next);
    this.solution.open = this.teacher.open = false;
    this.hint.textContent = '';
    this.describe(next);
    this.render();
    this.open();
    return null;
  }

  open(teacher = false): void {
    this.host.hidden = false;
    document.getElementById('app')!.classList.add('exam-open');
    this.setFolded(false);
    if (teacher) {
      this.teacher.open = true;
      this.teacher.querySelector('summary')!.focus();
    } else this.title.focus({ preventScroll: true });
  }

  private close(): void {
    this.host.hidden = true;
    document.getElementById('app')!.classList.remove('exam-open');
    document.getElementById('exam-toggle')!.focus();
  }

  private setFolded(folded: boolean): void {
    this.host.classList.toggle('folded', folded);
    this.fold.textContent = folded ? 'Ver ficha' : 'Ocultar ficha';
    this.fold.setAttribute('aria-expanded', String(!folded));
    const thorax = document.getElementById('navigator-toggle')!;
    const mobile = window.matchMedia('(max-width: 800px)').matches;
    if (!folded && mobile && thorax.getAttribute('aria-expanded') === 'true') thorax.click();
  }

  private describe(c: ClinicalCase): void {
    const text = (parent: HTMLElement, content: string, className = '') => {
      const p = document.createElement('p');
      p.textContent = content;
      p.className = className;
      parent.append(p);
    };
    this.title.textContent = c.name;
    this.card.replaceChildren();
    for (const line of c.history) text(this.card, line);
    if (c.vitals.length) {
      const list = document.createElement('dl');
      list.className = 'exam-vitals';
      for (const [name, value] of c.vitals) {
        list.append(Object.assign(document.createElement('dt'), { textContent: name }));
        list.append(Object.assign(document.createElement('dd'), { textContent: value }));
      }
      this.card.append(list);
    }
    text(this.card, c.task, 'exam-task');
    text(this.card, 'Historia ficticia, sin datos de pacientes reales.', 'exam-fiction');
    this.answer.replaceChildren();
    text(this.answer, c.answer.diagnosis);
    text(this.answer, c.answer.findings);
    text(this.answer, `Límites del modelo: ${c.answer.limits}`);
    this.controls.showInput();
  }

  private render(): void {
    const r = this.exam.result();
    const { target } = this.options.guide;
    this.zones.replaceChildren();
    const column = (side: 'right' | 'left') => r.zones.filter((z) => z.zone.side === side);
    const [right, left] = [column('right'), column('left')];
    for (const name of ['Derecho', 'Izquierdo']) this.zones.append(Object.assign(document.createElement('span'), { textContent: name }));
    for (let k = 0; k < Math.max(right.length, left.length); k++)
      for (const [column, z] of [right[k], left[k]].entries()) {
        if (!z) continue;
        const b = button(this.zones, z.zone.label, () => {
          this.exam.setTarget(this.options.guide.target === z.zone.id ? null : z.zone.id);
          this.render();
          this.zones.querySelector<HTMLButtonElement>(`[data-zone="${z.zone.id}"]`)?.focus();
        }).el;
        b.dataset.zone = z.zone.id;
        b.style.gridColumn = String(column + 1);
        b.title = 'Enséñame dónde está';
        setPressed(b, z.zone.id === target);
        const value = document.createElement('b');
        value.textContent = z.value === null ? '—' : z.value === 'NE' ? '?' : String(z.value);
        value.setAttribute('aria-label', z.value === null ? 'sin medir' : z.value === 'NE' ? 'no se pudo contar' : `${z.value} medido`);
        b.append(value);
      }
    const done = r.zones.filter((z) => z.value !== null).length;
    this.total.textContent = done
      ? `${done} de ${r.zones.length} zonas · con 3 o más líneas B: ${r.positive.right} a la derecha, ${r.positive.left} a la izquierda`
      : 'Toca una zona para ver dónde está. Puedes medir varios espacios de la misma: cuenta el peor.';
    this.controls.render();
  }
}
