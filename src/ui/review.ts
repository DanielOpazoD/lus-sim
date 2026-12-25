import type { Simulator } from '../app/simulator';
import { button, el } from './controls';
import type { FrozenReview } from './frozenReview';

export interface Review {
  /** Desde el bucle: el calibre pertenece al cuadro mostrado. */
  sync(gpuLost: boolean): void;
  /** «Distancia»: con la imagen ya congelada, empieza a medir (en cuanto haya llegado la revisión). */
  measure(): void;
  /** Los datos del cuadro congelado, en JSON. */
  exportData: () => void;
}

/** La revisión se descarga al congelar por primera vez; no bloquea la primera imagen B. */
export function createReview(
  host: HTMLElement,
  cards: HTMLElement,
  measureButton: HTMLButtonElement,
  png: HTMLButtonElement,
  getSim: () => Simulator,
  onError: (error: unknown) => void,
): Review {
  png.disabled = true;
  let view: FrozenReview | null = null;
  let requested = false;
  let lost = false;
  /** Lo pedido antes de tener la revisión o el primer cuadro del cine. */
  let pending = false;
  const request = () => {
    requested = true;
    void import('./frozenReview')
      .then(({ FrozenReview: View }) => {
        view = new View(host, cards, measureButton, png, getSim, onError);
        view.sync(lost);
      })
      .catch((error: unknown) => {
        onError(error);
        const card = el('div', 'card glass');
        const text = el('p', 'card-text', 'No se pudo cargar la revisión.');
        text.setAttribute('role', 'alert');
        card.append(text);
        button(
          card,
          'Reintentar',
          () => {
            card.remove();
            request();
          },
          'card-btn',
        );
        cards.append(card);
      });
  };
  return {
    sync(gpuLost: boolean): void {
      lost = gpuLost;
      const { frozen, renderer } = getSim();
      if (!requested && frozen && !lost) request();
      view?.sync(lost);
      if (!frozen) pending = false;
      if (pending && view && !lost && renderer.cineShownFrame) {
        pending = false;
        view.start();
      }
    },
    measure(): void {
      pending = true;
      this.sync(lost);
    },
    exportData: () => void view?.export('json'),
  };
}
