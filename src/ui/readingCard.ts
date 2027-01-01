import type { ExamReading } from '../app/exam';
import type { ZoneResult } from '../lus/protocols';
import { $, button, el, setText } from './controls';
import { icon } from './icons';

/** «D4 lateral basal» → «D4»; los sitios de otros protocolos («D MC 2»), enteros. */
export const zoneCode = (label: string): string => /^[DI]\d\b/.exec(label)?.[0] ?? label;

/** El grado de una zona, con color y cifra; «–» si no hay pulmón que puntuar o no se pudo leer. En los protocolos que cuentan, la cifra va sin color. */
export function gradeChip(value: ZoneResult['value'], scored = true): HTMLElement {
  const chip = el('b', 'grade', value === null ? '' : value === 'NE' ? '–' : String(value));
  if (scored && typeof value === 'number') chip.classList.add(`g${value}`);
  if (value === null) chip.classList.add('none');
  return chip;
}

export interface CardAction {
  label: string;
  run: (e: MouseEvent) => void;
}

/** La GPU se perdió y se está recuperando: medir ahora daría un pulmón sin líneas B. */
export const NO_IMAGE = 'No hay imagen que medir: espera a que se recupere la tarjeta gráfica.';

/* La lectura y su acción comparten la fila de mandos del examen, fuera del sector. */
export class ReadingCard {
  private readonly host = $('reading');
  private readonly spoken = $('zone-status');

  constructor(private readonly close: (e: MouseEvent) => void) {}

  /** Quita la tarjeta; dice si se llevó el foco. */
  clear(): boolean {
    const held = this.host.contains(document.activeElement);
    this.host.replaceChildren();
    return held;
  }

  announce(text: string): void {
    setText(this.spoken, text);
  }

  say(title: string, detail = '', action?: CardAction, chip?: HTMLElement, method?: string): void {
    const card = el('div', 'card');
    if (chip) card.append(chip);
    const heading = el('strong', '', title);
    const note = el('span', '', detail);
    if (method) {
      const hint = el('small', '', 'Método');
      const toggle = button(card, '', () => display(!open), 'card-text');
      let open = false;
      const display = (expanded: boolean) => {
        open = expanded;
        toggle.setAttribute('aria-expanded', String(open));
        note.textContent = open ? method : detail;
        hint.textContent = open ? 'Método · EACVI 2023 · Volver' : 'Método';
      };
      toggle.append(heading, note, hint);
      toggle.addEventListener('keydown', (e) => {
        if (open && e.key === 'Escape') {
          e.preventDefault();
          display(false);
        }
      });
      display(false);
    } else {
      const text = el('div', 'card-text');
      text.append(heading);
      if (detail) text.append(note);
      card.append(text);
    }
    const close = button(card, '', this.close, 'card-close');
    close.append(icon('close'));
    close.setAttribute('aria-label', 'Cerrar la lectura');
    this.host.replaceChildren(card);
    if (action) button(this.host, action.label, action.run, 'pri card-btn');
  }

  /** El resultado de «Medir zona»: `here` es lo que vale este espacio por sí solo; la zona se queda con el peor. */
  show(r: ExamReading, here: ZoneResult['value'], scored: boolean, free: boolean, action?: CardAction): void {
    const code = r.zone ? `${zoneCode(r.zone.label)} · ` : '';
    // en los protocolos que cuentan líneas, un espacio con derrame o consolidación deja la zona sin valor: «NE» es la clave, no un texto
    const kept = r.value === 'NE' ? 'no evaluable, por otro de sus espacios' : `en ${r.value}, su espacio más afectado`;
    const worse = r.status === 'measured' && r.value !== here ? `. La zona sigue ${kept}.` : '';
    let chip: HTMLElement | undefined;
    if (r.zone) {
      chip = gradeChip(here, scored);
      chip.setAttribute('role', 'img');
      chip.setAttribute('aria-label', here === 'NE' ? 'Sin grado' : `${scored ? 'Grado' : 'Valor'} ${here}`);
    }
    if (free && chip && r.status === 'measured' && typeof here === 'number') {
      const guide = el('a', 'grade-guide');
      guide.href = './referencias.html#grado-' + here;
      guide.target = '_blank';
      guide.rel = 'noopener noreferrer';
      guide.title = 'Interpretar grado ' + here + ' del espacio (nueva pestaña)';
      guide.setAttribute('aria-label', guide.title);
      guide.append(chip);
      chip = guide;
    }
    this.say(code + r.finding, r.detail + worse, action, chip, r.method);
  }
}
