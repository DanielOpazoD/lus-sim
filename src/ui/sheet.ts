import { $, button, el } from './controls';
import { icon } from './icons';
import { READING } from './keyboardShortcuts';

/**
 * Cajones de la aplicación. Dos sitios: `rail`, sobre el carril (la historia, la ayuda, la conclusión), y `side`, a la derecha,
 * que encoge la imagen en vez de taparla (los ajustes). En vertical los dos suben desde abajo: los ajustes solo hasta la barra,
 * para mirar la imagen mientras se ajusta; las fichas clínicas dejan libre el sector y la ayuda sube casi a toda la altura. Lo que queda debajo es inerte. Hay uno abierto cada vez.
 */
export interface SheetOptions {
  id: string;
  title: string;
  place: 'rail' | 'side';
  /** El botón que lo abre: dice si está abierto (`aria-expanded`). */
  trigger?: HTMLElement;
  /** Un botón «atrás» en la cabecera, hacia el cajón del que se vino. */
  back?: { label: string; go: () => void };
  /** Se cerró, también al abrirse otro cajón. */
  closed?: () => void;
}

const PORTRAIT = '(orientation: portrait)';
let current: Sheet | null = null;
const setCurrent = (sheet: Sheet): void => {
  current = sheet;
};

/** Lo que un cajón puede tapar. */
const REGIONS = '#help-toggle, #history-toggle, .patient, .three, .exam, .stage, .bar, .modes button';

export function closeSheet(): void {
  current?.close(false);
}

export class Sheet {
  readonly el = el('section', 'sheet');
  readonly body = el('div', 'sheet-body');
  readonly foot = el('footer', 'sheet-foot');
  private readonly title = el('h2');
  private opener: HTMLElement | null = null;
  private shown = false;

  constructor(private readonly options: SheetOptions) {
    const { id, title, place, back } = options;
    this.el.id = id;
    this.el.dataset.place = place;
    this.el.hidden = true;
    this.el.setAttribute('role', 'dialog');
    // un toque en su texto deja el foco dentro: las teclas siguen siendo del cajón
    this.el.tabIndex = this.body.tabIndex = -1;
    this.title.id = `${id}-title`;
    this.title.tabIndex = -1;
    this.title.textContent = title;
    this.el.setAttribute('aria-labelledby', this.title.id);
    // recién abierto, el foco está en el título: las teclas de leer desplazan el cuerpo
    this.title.addEventListener('keydown', (e) => {
      if ([...READING, 'PageUp', 'PageDown', ' '].includes(e.key)) this.body.focus({ preventScroll: true });
    });
    const head = el('header', 'sheet-head');
    if (back) {
      const b = button(head, '', back.go, 'ib');
      b.append(icon('back'));
      b.setAttribute('aria-label', back.label);
    }
    head.append(this.title);
    const close = button(head, '', () => this.close(), 'ib');
    close.append(icon('close'));
    close.setAttribute('aria-label', `Cerrar ${title.toLowerCase()}`);
    this.foot.hidden = true;
    this.el.append(head, this.body, this.foot);
    this.bindSwipe(head);
    $('app').append(this.el);
  }

  get isOpen(): boolean {
    return this.shown;
  }

  toggle(opener: HTMLElement): void {
    if (this.shown) this.close();
    else this.open(opener);
  }

  /** Abre el cajón y le da el foco a su título; al cerrarlo, el foco vuelve a `opener`. */
  open(opener: HTMLElement | null = document.activeElement as HTMLElement | null): void {
    if (this.shown) return;
    // al pasar de un cajón a otro, el foco volverá a quien abrió el primero
    const from = current;
    const inherited = from && opener && from.el.contains(opener) ? from.opener : opener;
    from?.close(false);
    this.opener = inherited;
    this.shown = true;
    setCurrent(this);
    this.el.getAnimations().forEach((a) => a.cancel());
    this.el.hidden = false;
    this.options.trigger?.setAttribute('aria-expanded', 'true');
    this.syncBehind();
    this.body.scrollTop = 0;
    this.focus();
  }

  focus(): void {
    this.title.focus({ preventScroll: true });
  }

  close(returnFocus = true): void {
    if (!this.shown) return;
    this.shown = false;
    if (current === this) current = null;
    this.options.closed?.();
    this.options.trigger?.setAttribute('aria-expanded', 'false');
    const held = this.el.contains(document.activeElement);
    this.syncBehind();
    if (returnFocus && (held || document.activeElement === document.body)) this.opener?.focus({ preventScroll: true });
    if (!returnFocus || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.el.hidden = true;
      return;
    }
    const away = matchMedia(PORTRAIT).matches ? 'translateY(24px)' : `translateX(${this.options.place === 'rail' ? -16 : 16}px)`;
    const out = this.el.animate([{}, { opacity: 0, transform: away }], { duration: 130, easing: 'ease-in' });
    out.onfinish = () => {
      if (!this.shown) this.el.hidden = true;
    };
  }

  /** En vertical, el cajón que tapa la imagen es modal: todo lo de detrás queda inerte. En los demás casos, solo lo que tapa. */
  syncBehind(): void {
    const modal = this.shown && !this.el.classList.contains('clinical') && this.options.place === 'rail' && matchMedia(PORTRAIT).matches;
    this.el.setAttribute('aria-modal', String(modal));
    $('scrim').hidden = !modal;
    const over = this.el.getBoundingClientRect();
    for (const e of document.querySelectorAll<HTMLElement>(REGIONS)) {
      const r = e.getBoundingClientRect();
      const [x, y] = [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
      e.inert = modal || (this.shown && x > over.left && x < over.right && y > over.top && y < over.bottom);
    }
  }

  /** En el teléfono, arrastrar la cabecera hacia abajo lo cierra. */
  private bindSwipe(head: HTMLElement): void {
    let from: number | null = null;
    head.addEventListener('pointerdown', (e) => {
      if (!matchMedia(PORTRAIT).matches || (e.target as Element).closest('button')) return;
      from = e.clientY;
      head.setPointerCapture(e.pointerId);
    });
    head.addEventListener('pointermove', (e) => {
      if (from !== null) this.el.style.transform = `translateY(${Math.max(0, e.clientY - from)}px)`;
    });
    const end = (e: PointerEvent) => {
      if (from === null) return;
      const moved = e.clientY - from;
      from = null;
      this.el.style.transform = '';
      if (e.type === 'pointerup' && moved > 70) this.close();
    };
    head.addEventListener('pointerup', end);
    head.addEventListener('pointercancel', end);
  }
}

/** Escape, el velo y otro tamaño de la ventana: comunes a todos los cajones. */
export function bindSheets(): void {
  $('scrim').addEventListener('click', () => current?.close());
  window.addEventListener('resize', () => current?.syncBehind());
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !current || e.defaultPrevented) return;
    e.preventDefault(); // un Escape cierra una sola cosa
    current.close();
  });
}
