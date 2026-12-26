import type { ExamReading } from '../app/exam';
import type { ZoneResult } from '../lus/protocols';
import { button, el, setText } from './controls';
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

/** La tarjeta de cristal sobre la imagen: lo que dice el examen. Una cada vez, y no recibe los gestos de la sonda. */
export class ReadingCard {
  private readonly host = el('div');
  /** Para el lector de pantalla: lo que se ve sin que ninguna tarjeta lo diga. */
  private readonly spoken = el('p', 'sr');

  constructor(
    cards: HTMLElement,
    private readonly close: (e: MouseEvent) => void,
  ) {
    this.host.id = 'reading';
    for (const e of [this.host, this.spoken]) e.setAttribute('role', 'status');
    cards.prepend(this.host, this.spoken);
  }

  /** Quita la tarjeta; dice si se llevó el foco. */
  clear(): boolean {
    const held = this.host.contains(document.activeElement);
    this.host.replaceChildren();
    return held;
  }

  announce(text: string): void {
    setText(this.spoken, text);
  }

  say(title: string, detail = '', action?: CardAction, chip?: HTMLElement): void {
    const card = el('div', 'card glass');
    const text = el('div', 'card-text');
    text.append(el('strong', '', title));
    if (detail) text.append(el('span', '', detail));
    if (chip) card.append(chip);
    card.append(text);
    if (action) button(card, action.label, action.run, 'card-btn');
    const close = button(card, '', this.close, 'card-close');
    close.append(icon('close'));
    close.setAttribute('aria-label', 'Cerrar la lectura');
    this.host.replaceChildren(card);
  }

  /** El resultado de «Medir zona»: `here` es lo que vale este espacio por sí solo; la zona se queda con el peor. */
  show(r: ExamReading, here: ZoneResult['value'], scored: boolean, action?: CardAction): void {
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
    this.say(code + r.finding, r.detail + worse, action, chip);
  }
}
