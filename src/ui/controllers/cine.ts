import type { Simulator } from '../../app/simulator';
import type { Store } from '../../app/store';
import { paintRange } from '../controls';
import { keyTaken } from '../keyboardShortcuts';

/**
 * Cine (decisión 80): con la imagen congelada, la cinta de la barra, ← → (Inicio y Fin) y la rueda sobre
 * la imagen recorren los cuadros guardados (el final, el cuadro congelado). `tick` dibuja el cuadro elegido una
 * vez (o de nuevo si cambia el lienzo).
 *
 * lus-sim (decisión 59): se reproduce a su velocidad, en bucle (el botón o la tecla P); recorrerlo a mano lo detiene.
 */
export function bindCine(opts: {
  bar: HTMLElement;
  slider: HTMLInputElement;
  label: HTMLElement;
  /** Reproducir o pausar. */
  play: HTMLButtonElement;
  /** Recibe el foco si se descongela con el deslizador enfocado (el deslizador se oculta). */
  freezeButton: HTMLElement;
  host: HTMLElement;
  getSim: () => Simulator;
  store: Store;
  /** El botón cambia de icono y de nombre. */
  onPlaying: (playing: boolean) => void;
}): { tick(): void; sync(): void; pause(): void } {
  const { bar, slider, label, play, freezeButton, host, getSim, store, onPlaying } = opts;
  let pos = 0;
  /** El instante del cine que toca y cuándo se dibujó el cuadro anterior; null, en pausa. */
  let playing: { t: number; at: number } | null = null;
  const count = () => getSim().renderer.cineCount;
  const go = (i: number) => {
    pos = Math.min(count() - 1, Math.max(0, i));
    slider.value = String(pos);
    paintRange(slider);
  };
  const setPlaying = (on: boolean) => {
    if (on === !!playing) return;
    playing = on ? { t: getSim().renderer.cineFrame(pos === count() - 1 ? 0 : pos).t, at: performance.now() } : null;
    onPlaying(on);
  };
  /** A mano: se detiene la reproducción. */
  const seek = (i: number) => {
    setPlaying(false);
    go(i);
  };
  /** El cuadro que toca ahora; al llegar al final, vuelve a empezar. */
  const advance = () => {
    if (!playing) return;
    const r = getSim().renderer;
    const now = performance.now();
    playing.t += Math.min(0.25, (now - playing.at) / 1000);
    playing.at = now;
    const n = count();
    if (playing.t > r.cineFrame(n - 1).t + 0.3) playing.t = r.cineFrame(0).t;
    let i = 0;
    while (i < n - 1 && r.cineFrame(i + 1).t <= playing.t) i++;
    if (i !== pos) go(i);
  };
  /**
   * Al congelar o descongelar (y con otro simulador o renderizador): el cine entero, en su último cuadro. Al
   * descongelar vuelve a la pantalla el cuadro congelado, sin esperar al primero en vivo.
   */
  const sync = () => {
    const frozen = store.get().frozen;
    const r = getSim().renderer;
    setPlaying(false);
    if (frozen) r.cineSeal();
    else {
      r.cineExit();
      if (bar.contains(document.activeElement)) freezeButton.focus();
    }
    const n = count();
    bar.hidden = !frozen || n === 0;
    slider.max = String(Math.max(0, n - 1));
    go(n - 1);
  };
  store.subscribe((st, prev) => {
    if (st.frozen !== prev.frozen) sync();
  });
  slider.addEventListener('input', () => seek(Number(slider.value)));
  play.addEventListener('click', () => setPlaying(!playing && count() > 1));
  window.addEventListener('keydown', (e) => {
    if (!store.get().frozen || keyTaken(e) || (e.target as HTMLElement | null)?.tagName === 'SUMMARY') return;
    if (e.key.toLowerCase() === 'p') return setPlaying(!playing && count() > 1);
    const n = count();
    const next = e.key === 'ArrowLeft' ? pos - 1 : e.key === 'ArrowRight' ? pos + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
    if (next === null) return;
    e.preventDefault();
    seek(next);
  });
  host.addEventListener(
    'wheel',
    (e) => {
      if (!store.get().frozen || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      if (e.deltaY) seek(pos + Math.sign(e.deltaY));
    },
    { passive: false },
  );
  return {
    sync,
    /** Una medida es del cuadro mostrado: no puede cambiar mientras se pone. */
    pause: () => setPlaying(false),
    tick: () => {
      const r = getSim().renderer;
      const n = count();
      if (!store.get().frozen || !n) return;
      advance();
      r.showCine(pos);
      // instante respecto al cuadro congelado, con coma decimal y signo menos tipográfico
      const text = `${(r.cineFrame(pos).t - r.cineFrame(n - 1).t).toFixed(2).replace('-', '−').replace('.', ',')} s`;
      if (label.textContent !== text) {
        label.textContent = text;
        slider.setAttribute('aria-valuetext', text);
      }
    },
  };
}
