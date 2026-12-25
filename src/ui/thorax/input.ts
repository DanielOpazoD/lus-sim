/**
 * Los gestos sobre el tórax. Un puntero mueve la sonda si empieza sobre ella y gira la vista si empieza en otra parte; un toque sin arrastre
 * lleva la sonda a ese punto; dos toques centran; la rueda o dos dedos acercan. Aquí solo se decide qué gesto es: qué hace, quien lo recibe.
 */
export interface GestureTarget {
  /** ¿El punto (px de la ventana) está sobre la sonda o a menos de `reach` px de su contacto? */
  onProbe(x: number, y: number, reach: number): boolean;
  /** ¿Se puede agarrar la sonda ahora? Si no (imagen congelada), el arrastre gira la vista. */
  grab(x: number, y: number): boolean;
  drag(x: number, y: number): void;
  drop(): void;
  orbit(dx: number, dy: number): void;
  fling(vx: number, vy: number): void;
  tap(x: number, y: number): void;
  doubleTap(x: number, y: number): void;
  /** Falso si ya no puede acercar o alejar más: entonces la rueda sigue siendo de la página. */
  zoom(factor: number): boolean;
  hover(overProbe: boolean): void;
}
export interface GestureBinding {
  /** Suelta lo que se esté arrastrando (al congelar, al perder el contexto). */
  cancel(): void;
  dispose(): void;
  readonly dragging: boolean;
}

/** Un dedo tiembla más que un ratón: hasta aquí (px) sigue siendo un toque. */
const SLOP = { mouse: 4, touch: 10 };
const REACH = { mouse: 30, touch: 46 };
const TAP_MS = 500;
/** Junto a la sonda, un toque también la lleva a ese punto; pero solo si no la arrastró ni un poco: un ajuste corto no la hace saltar. */
const PROBE_TAP = { ms: 300, px: 3 };
const DOUBLE_TAP_MS = 320;
const DOUBLE_TAP_PX = 28;

interface Finger {
  x: number;
  y: number;
}
export function bindGestures(canvas: HTMLElement, target: GestureTarget): GestureBinding {
  const fingers = new Map<number, Finger>();
  let gesture: { kind: 'pending' | 'probe' | 'orbit' | 'pinch'; id: number; x: number; y: number; at: number; touch: boolean } | null =
    null;
  let lastTap: { x: number; y: number; at: number } | null = null;
  let trail: { x: number; y: number; at: number }[] = [];
  let spread = 0;
  let strayed = 0;
  const abort = new AbortController();
  const { signal } = abort;

  const twoFingers = (): { x: number; y: number; spread: number } => {
    const [a, b] = [...fingers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  const release = () => {
    if (gesture?.kind === 'probe') target.drop();
    gesture = null;
    canvas.removeAttribute('data-gesture');
  };
  const cancel = () => {
    release();
    for (const id of fingers.keys()) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    fingers.clear();
  };
  const begin = (kind: 'probe' | 'orbit' | 'pinch') => {
    gesture!.kind = kind;
    canvas.dataset.gesture = kind;
  };

  canvas.addEventListener('keydown', () => canvas.removeAttribute('data-pointer'), { signal });
  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button > 2 || fingers.size === 2) return;
      event.preventDefault();
      canvas.focus({ preventScroll: true });
      canvas.dataset.pointer = ''; // el foco del ratón no lleva marco; el del teclado, sí
      canvas.setPointerCapture(event.pointerId);
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const touch = event.pointerType === 'touch';
      if (fingers.size === 2) {
        release();
        const both = twoFingers();
        spread = both.spread;
        gesture = { kind: 'pinch', id: event.pointerId, x: both.x, y: both.y, at: event.timeStamp, touch };
        canvas.dataset.gesture = 'pinch';
        return;
      }
      target.orbit(0, 0);
      gesture = { kind: 'pending', id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, touch };
      trail = [{ x: event.clientX, y: event.clientY, at: event.timeStamp }];
      strayed = 0;
      const camera = event.altKey || event.button !== 0;
      if (camera) begin('orbit');
      else if (target.onProbe(event.clientX, event.clientY, touch ? REACH.touch : REACH.mouse) && target.grab(event.clientX, event.clientY))
        begin('probe');
    },
    { signal },
  );
  canvas.addEventListener(
    'pointermove',
    (event) => {
      const finger = fingers.get(event.pointerId);
      if (!finger || !gesture) {
        if (event.pointerType !== 'touch' && !fingers.size) target.hover(target.onProbe(event.clientX, event.clientY, REACH.mouse));
        return;
      }
      const [dx, dy] = [event.clientX - finger.x, event.clientY - finger.y];
      finger.x = event.clientX;
      finger.y = event.clientY;
      if (gesture.kind === 'pinch') {
        if (fingers.size < 2) return;
        const both = twoFingers();
        if (spread > 0 && both.spread > 0) target.zoom(both.spread / spread);
        spread = both.spread;
        target.orbit(both.x - gesture.x, both.y - gesture.y);
        gesture.x = both.x;
        gesture.y = both.y;
        return;
      }
      if (event.pointerId !== gesture.id) return;
      strayed = Math.max(strayed, Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y));
      if (gesture.kind === 'probe') return target.drag(event.clientX, event.clientY);
      if (gesture.kind === 'pending') {
        if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < (gesture.touch ? SLOP.touch : SLOP.mouse)) return;
        begin('orbit');
        target.orbit(event.clientX - gesture.x, event.clientY - gesture.y);
      } else target.orbit(dx, dy);
      trail.push({ x: event.clientX, y: event.clientY, at: event.timeStamp });
      while (trail.length > 2 && event.timeStamp - trail[0].at > 90) trail.shift();
    },
    { signal },
  );
  const end = (event: PointerEvent, completed: boolean) => {
    if (!fingers.delete(event.pointerId)) return;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (!gesture) return;
    if (gesture.kind === 'pinch') {
      // el dedo que queda sigue girando la vista, sin salto
      const rest = [...fingers.entries()][0];
      if (rest) {
        gesture = { ...gesture, kind: 'orbit', id: rest[0], x: rest[1].x, y: rest[1].y };
        trail = [];
        canvas.dataset.gesture = 'orbit';
      } else release();
      return;
    }
    if (event.pointerId !== gesture.id) return;
    const { kind, at, x, y } = gesture;
    release();
    if (!completed) return;
    if (kind === 'orbit') {
      const [first, last] = [trail[0], trail[trail.length - 1]];
      const dt = first && last ? last.at - first.at : 0;
      if (dt > 8 && event.timeStamp - last.at < 60) target.fling((last.x - first.x) / dt, (last.y - first.y) / dt);
      return;
    }
    const still = Math.hypot(event.clientX - x, event.clientY - y) < SLOP.touch;
    if (!still || event.timeStamp - at > TAP_MS) return;
    if (lastTap && event.timeStamp - lastTap.at < DOUBLE_TAP_MS && Math.hypot(lastTap.x - x, lastTap.y - y) < DOUBLE_TAP_PX) {
      lastTap = null;
      target.doubleTap(x, y);
      return;
    }
    lastTap = { x, y, at: event.timeStamp };
    if (kind === 'pending' || (strayed <= PROBE_TAP.px && event.timeStamp - at < PROBE_TAP.ms)) target.tap(x, y);
  };
  canvas.addEventListener('pointerup', (event) => end(event, true), { signal });
  canvas.addEventListener('pointercancel', (event) => end(event, false), { signal });
  canvas.addEventListener('lostpointercapture', (event) => end(event, false), { signal });
  canvas.addEventListener('pointerleave', () => target.hover(false), { signal });
  canvas.addEventListener(
    'wheel',
    (event) => {
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1);
      if (target.zoom(Math.exp(-Math.max(-160, Math.min(160, pixels)) * (event.ctrlKey ? 0.01 : 0.0016)))) event.preventDefault();
    },
    { passive: false, signal },
  );
  canvas.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });
  window.addEventListener('blur', cancel, { signal });
  // tocar otra cosa entre dos toques los separa
  window.addEventListener('pointerdown', (event) => event.target !== canvas && (lastTap = null), { capture: true, signal });
  window.addEventListener('keydown', (event) => event.key === 'Escape' && cancel(), { signal });
  return {
    cancel,
    dispose() {
      cancel();
      abort.abort();
    },
    get dragging() {
      return gesture?.kind === 'probe';
    },
  };
}
