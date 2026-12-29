import { button, el } from './controls';
import { Sheet, type SheetOptions } from './sheet';

type Section = [title: string, ...content: HTMLElement[]];

/** Una sección cada vez. Las columnas de CSS paginan el texto a su anchura real, incluso tras girar la tableta. */
export class ClinicalSheet extends Sheet {
  private readonly menu = el('div', 'sections');
  private readonly pages = el('div', 'pages');
  private readonly count = el('span');
  private readonly previous = button(this.pages, 'Anterior', () => this.move(-1));
  private readonly next = button(this.pages, 'Siguiente', () => this.move(1));

  constructor(id: string, title: string, trigger: HTMLElement, options?: Pick<SheetOptions, 'place' | 'closed'>) {
    super({ id, title, trigger, place: 'rail', ...options });
    this.el.classList.add('clinical');
    this.foot.hidden = false;
    this.body.before(this.menu);
    this.body.after(this.pages);
    this.count.setAttribute('aria-live', 'polite');
    this.previous.after(this.count);
    // Al avanzar con las flechas, el navegador desplaza solo lo necesario para enfocar el radio.
    this.body.addEventListener('focusin', (e) => {
      const input = e.target as HTMLElement;
      if (input.matches('input')) this.body.scrollLeft = input.offsetLeft;
      this.move(0);
    });
    new ResizeObserver(() => this.paginate()).observe(this.el);
  }

  sections(...items: Section[]): void {
    this.el.querySelector('select')?.remove();
    this.menu.replaceChildren();
    this.body.replaceChildren();
    for (const [title, ...content] of items) {
      const panel = el('section');
      panel.append(...content);
      this.body.append(panel);
      button(this.menu, title, () => this.choose(panel));
    }
    this.first();
  }

  first(): void {
    this.choose(this.body.firstElementChild!);
  }

  private choose(selected: Element): void {
    Array.from(this.body.children).forEach((panel, i) => {
      panel.toggleAttribute('hidden', panel !== selected);
      this.menu.children[i].setAttribute('aria-pressed', String(panel === selected));
    });
    this.body.scrollLeft = 0;
    this.paginate();
  }

  /** El selector queda fijo al cambiar de página dentro del tema. */
  topics(...items: Section[]): void {
    const select = el('select');
    select.setAttribute('aria-label', 'Contenido docente');
    const host = this.body.lastElementChild!;
    this.menu.after(select);
    for (const [title] of items) select.add(new Option(title));
    select.onchange = () => {
      host.replaceChildren(...items[select.selectedIndex].slice(1));
      this.body.scrollLeft = 0;
      this.paginate();
    };
    host.append(...items[0].slice(1));
  }

  paginate(): void {
    const { body, pages } = this;
    pages.hidden = true;
    if (body.scrollWidth > body.clientWidth + 1) {
      pages.hidden = false;
      this.move(0);
    }
  }

  private move(by: number): void {
    const { body } = this;
    if (!body.clientWidth || this.pages.hidden) return;
    const width = body.clientWidth + 16;
    const n = Math.round((body.scrollWidth + 16) / width);
    const page = Math.min(n - 1, Math.round(body.scrollLeft / width) + by);
    body.scrollLeft = page * width;
    this.previous.disabled = page <= 0;
    this.next.disabled = page >= n - 1;
    if (by > 0 && this.next.disabled) this.previous.focus();
    if (by < 0 && this.previous.disabled) this.next.focus();
    this.count.textContent = `${page + 1} / ${n}`;
  }
}
