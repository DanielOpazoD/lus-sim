/** Fábricas de controles DOM mínimas, sin framework. */
export interface SliderSpec {
  label: string;
  min: number;
  max: number | (() => number);
  step: number;
  get: () => number;
  set: (v: number) => void;
  format?: (v: number) => string;
}

export interface Syncable {
  sync(): void;
}

/** Los controles de una superficie: se registran al construirla y se releen juntos cuando cambia el simulador. */
export class ControlSet implements Syncable {
  private readonly items: Syncable[] = [];
  track<T extends Syncable>(s: T): T {
    this.items.push(s);
    return s;
  }
  sync(): void {
    for (const s of this.items) s.sync();
  }
}

let nextId = 0;
/** Identificador único de control, para asociar `<label for>` y `<output for>`. */
export function controlId(label: string): string {
  const slug = label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
  return `ctl-${slug}-${++nextId}`;
}

/** Un elemento de index.html. */
export const $ = <T extends HTMLElement>(id: string): T => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Falta el elemento #${id}`);
  return e as T;
};

/** Deja pintar un cuadro: antes de lo que ocupa el hilo, para que se vea que se está haciendo. */
export const nextFrame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));

/** Espera a que algo deje de cambiar de un cuadro al siguiente: se mide donde la sonda acaba, no por donde pasa. */
export async function atRest<T>(read: () => T): Promise<void> {
  let from: T;
  do {
    from = read();
    await nextFrame();
  } while (read() !== from);
}

/** Un elemento con su clase y su texto. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

/** Un rótulo con «₂» como subíndice de verdad: el carácter no está en todas las fuentes del sistema. */
export function chemical<K extends keyof HTMLElementTagNameMap>(tag: K, text: string): HTMLElementTagNameMap[K] {
  const e = el(tag);
  const [head, ...rest] = text.split('₂');
  e.append(head, ...rest.flatMap((part) => [el('sub', '', '2'), part]));
  return e;
}

/** Escribe solo si cambia: los controles se releen varias veces por segundo. */
export function setText(e: Element, text: string): void {
  if (e.textContent !== text) e.textContent = text;
}

/** Rango nativo cuya pista se rellena hasta el valor: desde el principio, o desde el centro si el rango es simétrico (Rotar, Bascular). */
export function paintRange(input: HTMLInputElement): void {
  const [min, max, value] = [Number(input.min), Number(input.max), Number(input.value)];
  const at = (v: number): number => (max > min ? (100 * (v - min)) / (max - min) : 0);
  const zero = min === -max ? at(0) : 0;
  for (const [name, share] of [
    ['--o', Math.min(zero, at(value))],
    ['--p', Math.max(zero, at(value))],
  ] as const) {
    const p = `${share.toFixed(1)}%`;
    if (input.style.getPropertyValue(name) !== p) input.style.setProperty(name, p);
  }
}

/** Deslizador: rótulo y valor en una fila, la barra debajo a todo el ancho. */
export function slider(parent: HTMLElement, spec: SliderSpec, onChange: () => void = () => undefined): Syncable {
  const row = el('div', 'sl');
  const input = el('input');
  input.type = 'range';
  input.id = controlId(spec.label);
  input.min = String(spec.min);
  input.step = String(spec.step);
  const l = el('label', '', spec.label);
  l.htmlFor = input.id;
  const out = el('output');
  out.htmlFor.add(input.id);
  const fmt = spec.format ?? ((v: number) => v.toFixed(0));
  const sync = () => {
    const max = String(typeof spec.max === 'function' ? spec.max() : spec.max);
    if (input.max !== max) input.max = max;
    const value = String(spec.get());
    if (input.value !== value) input.value = value;
    paintRange(input);
    const text = fmt(spec.get());
    if (out.textContent === text) return;
    out.textContent = text;
    input.setAttribute('aria-valuetext', text);
  };
  input.addEventListener('input', () => {
    spec.set(Number(input.value));
    sync(); // el equipo puede normalizar el valor; el control muestra el valor aplicado
    onChange();
  });
  // el dedo que desplaza los ajustes pasando por encima lo movía ya al tocarlo: si el gesto acaba en desplazamiento, vuelve
  let before = 0;
  input.addEventListener('pointerdown', () => (before = spec.get()));
  input.addEventListener('pointercancel', () => {
    spec.set(before);
    sync();
  });
  row.append(l, out, input);
  parent.appendChild(row);
  sync();
  return { sync };
}

export function button(parent: HTMLElement, label: string, onClick: (e: MouseEvent) => void, className = 'btn'): HTMLButtonElement {
  const b = el('button', className, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  parent.appendChild(b);
  return b;
}

/** Interruptor con su rótulo y, debajo, para qué sirve. */
export function toggle(parent: HTMLElement, label: string, hint: string, get: () => boolean, set: (on: boolean) => void): Syncable {
  const row = el('label', 'switch');
  const input = el('input');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  const text = el('span', '', label);
  const small = el('small', '', hint);
  small.id = controlId(label);
  input.setAttribute('aria-label', label);
  input.setAttribute('aria-describedby', small.id);
  text.append(small);
  row.append(text, input);
  input.addEventListener('change', () => set(input.checked));
  parent.append(row);
  const sync = () => {
    input.checked = get();
  };
  sync();
  return { sync };
}

/** Botonera segmentada: una opción activa. */
export function segmented<T extends string>(
  parent: HTMLElement,
  label: string,
  options: ReadonlyArray<readonly [T, string]>,
  get: () => T,
  set: (v: T) => void,
): Syncable & { el: HTMLElement } {
  const seg = el('div', 'seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', label);
  const sync = () => buttons.forEach((b, i) => setPressed(b, options[i][0] === get()));
  const buttons = options.map(([v, text]) =>
    button(
      seg,
      text,
      () => {
        set(v);
        sync();
      },
      '',
    ),
  );
  parent.appendChild(seg);
  sync();
  return { sync, el: seg };
}

/** Oculta o enseña, solo si cambia: se llama en cada cuadro. */
export function setHidden(e: HTMLElement, hidden: boolean): void {
  if (e.hidden !== hidden) e.hidden = hidden;
}

/** Estado de un conmutador (`aria-pressed`) sin tocar su rótulo ni su icono. */
export function setPressed(b: HTMLButtonElement, on: boolean): void {
  if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
}
