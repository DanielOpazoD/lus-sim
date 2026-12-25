import type { EquipmentCommand } from '../app/equipment';
import type { Store } from '../app/store';

/** Con ellas se lee un cajón y se mueve un deslizador. */
export const READING = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];

/**
 * La tecla no es de la sonda, de los atajos ni del cine: es del navegador (⌘, Ctrl, ⌥), de un campo donde se escribe, del
 * deslizador enfocado (solo las que él usa) o del cajón donde está el foco: todas si tapa la imagen (modal) y, si no, las de leer.
 * En los ajustes, que se usan mirando la imagen, Espacio congela.
 */
export function keyTaken(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  const inside = (selector: string): boolean => !!el?.closest?.(selector);
  if (e.metaKey || e.ctrlKey || e.altKey || el?.isContentEditable || inside('[aria-modal="true"]')) return true;
  const slider = el?.tagName === 'INPUT' && (el as HTMLInputElement).type === 'range';
  if (!slider && ['INPUT', 'SELECT', 'TEXTAREA'].includes(el?.tagName ?? '')) return true;
  if (e.key === ' ') return inside('.sheet[data-place="rail"]');
  return READING.includes(e.key) && (slider || inside('.sheet'));
}

/**
 * Atajos de teclado (misma familia que EchoTwin): Espacio congela, [ ] profundidad, − + ganancia, salvo que la tecla sea de otro
 * (`keyTaken`).
 *
 * lus-sim (decisión 13): solo el modo B; sin los modos (2, M, C, P), el carril (H) ni la herramienta (Esc) de
 * VExUS. Con ⌘, Ctrl o ⌥ la tecla es del navegador o del sistema (⌘[ vuelve atrás, Ctrl − aleja), y Espacio sobre un
 * botón lo pulsa (lo halló la revisión: congelaba en vez de plegar la sección).
 */
export function bindKeyboardShortcuts(store: Store, dispatch: (cmd: EquipmentCommand) => void): () => void {
  const handler = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName ?? '';
    if (keyTaken(e) || (e.key === ' ' && (['BUTTON', 'SUMMARY', 'A'].includes(tag) || e.repeat))) return;
    // Una imagen histórica conserva su adquisición; los ajustes se cambian al reanudar.
    if (store.get().frozen && e.key !== ' ') return;
    switch (e.key) {
      case ' ':
        store.set({ frozen: !store.get().frozen });
        e.preventDefault();
        break;
      case '[':
        dispatch({ type: 'stepDepth', deltaMm: -10 });
        break;
      case ']':
        dispatch({ type: 'stepDepth', deltaMm: 10 });
        break;
      case '-':
        dispatch({ type: 'stepGain', deltaDb: -2 });
        break;
      case '+':
      case '=':
        dispatch({ type: 'stepGain', deltaDb: 2 });
        break;
    }
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}
