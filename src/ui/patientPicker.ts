import type { CaseEntry } from '../cases/catalog';
import { $, el, setText } from './controls';
import { icon } from './icons';
import { closeSheet } from './sheet';

/** «66 años, disnea progresiva» → la edad y el motivo, separados por un punto. */
export const reasonLine = (c: CaseEntry): string => c.reason[0].toUpperCase() + c.reason.slice(1).replace(/, /, ' · ');

/**
 * Selector de pacientes: un botón con el paciente de ahora y una lista (`listbox`) con todos. Con el teclado, las flechas recorren
 * la lista, Inicio y Fin van a los extremos, una cifra salta a ese paciente, Intro o Espacio lo elige y Escape devuelve el foco.
 */
export class PatientPicker {
  private readonly button = $<HTMLButtonElement>('patient-button');
  private readonly name = $('patient-name');
  private readonly reason = $('patient-reason');
  private readonly list = $('patient-list');
  private readonly options: HTMLElement[];
  private current = 0;

  constructor(
    private readonly cases: readonly CaseEntry[],
    private readonly choose: (id: string) => void,
  ) {
    this.options = cases.map((c, i) => {
      const o = el('div', 'option');
      o.setAttribute('role', 'option');
      o.tabIndex = -1;
      o.dataset.case = c.id;
      const text = el('span');
      text.append(el('strong', '', c.name), el('small', '', reasonLine(c)));
      o.append(text, icon('check'));
      o.addEventListener('click', () => this.pick(i));
      // el puntero y el teclado comparten una sola marca
      o.addEventListener('pointermove', () => o.focus({ preventScroll: true }));
      return o;
    });
    this.list.append(...this.options);
    this.button.addEventListener('click', () => (this.list.hidden ? this.open() : this.close()));
    this.button.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      this.open();
    });
    this.list.addEventListener('keydown', (e) => this.key(e));
    document.addEventListener('pointerdown', (e) => {
      const target = e.target as Node;
      if (!this.list.hidden && !this.list.contains(target) && !this.button.contains(target)) this.close(false);
    });
    this.show(cases[0].id);
  }

  /** El paciente vigente. */
  show(id: string): void {
    this.current = Math.max(
      0,
      this.cases.findIndex((c) => c.id === id),
    );
    const c = this.cases[this.current];
    setText(this.name, c.name);
    setText(this.reason, reasonLine(c));
    this.options.forEach((o, i) => o.setAttribute('aria-selected', String(i === this.current)));
  }

  /** ¿Es este el paciente vigente? */
  has(id: string): boolean {
    return this.cases[this.current].id === id;
  }

  /** Mientras se construye el paciente nuevo. */
  busy(on: boolean): void {
    this.button.setAttribute('aria-busy', String(on));
    if (on) setText(this.reason, 'Preparando…');
    else this.show(this.cases[this.current].id);
  }

  open(): void {
    closeSheet();
    this.list.hidden = false;
    this.button.setAttribute('aria-expanded', 'true');
    this.options[this.current].focus({ preventScroll: true });
  }

  private close(returnFocus = true): void {
    this.list.hidden = true;
    this.button.setAttribute('aria-expanded', 'false');
    if (returnFocus) this.button.focus({ preventScroll: true });
  }

  private pick(i: number): void {
    this.close();
    // mientras se prepara otro, elegir el vigente es quedarse con él
    if (i !== this.current || this.button.getAttribute('aria-busy') === 'true') this.choose(this.cases[i].id);
  }

  private key(e: KeyboardEvent): void {
    // las teclas de la lista no llegan a la sonda ni a los atajos (Espacio congelaría)
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    e.stopPropagation();
    const at = this.options.indexOf(document.activeElement as HTMLElement);
    const last = this.options.length - 1;
    const digit = /^\d$/.test(e.key) ? this.cases.findIndex((c) => c.name.endsWith(e.key)) : -1;
    const to =
      e.key === 'ArrowDown'
        ? Math.min(last, at + 1)
        : e.key === 'ArrowUp'
          ? Math.max(0, at - 1)
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : digit;
    if (to >= 0) this.options[to].focus();
    else if (e.key === 'Enter' || e.key === ' ') this.pick(at);
    else if (e.key === 'Escape') this.close();
    else if (e.key === 'Tab') return this.close();
    else return;
    e.preventDefault();
  }
}
