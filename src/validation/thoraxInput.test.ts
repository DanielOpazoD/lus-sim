import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindGestures } from '../ui/thorax/input';

type Handler = (event: never) => void;
/** Un lienzo de mentira: oyentes, captura del puntero y atributos. */
class Target {
  readonly handlers = new Map<string, Set<Handler>>();
  readonly captured = new Set<number>();
  readonly dataset: Record<string, string> = {};
  clientHeight = 240;
  addEventListener(type: string, handler: Handler, options?: { signal?: AbortSignal }): void {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type)!.add(handler);
    options?.signal?.addEventListener('abort', () => this.handlers.get(type)!.delete(handler));
  }
  removeAttribute(): void {
    delete this.dataset['gesture'];
  }
  focus(): void {}
  setPointerCapture(id: number): void {
    this.captured.add(id);
  }
  hasPointerCapture(id: number): boolean {
    return this.captured.has(id);
  }
  releasePointerCapture(id: number): void {
    this.captured.delete(id);
  }
  get listeners(): number {
    return [...this.handlers.values()].reduce((n, set) => n + set.size, 0);
  }
  fire(type: string, event: Record<string, unknown> = {}): { prevented: boolean } {
    const out = { prevented: false };
    const full = { pointerId: 1, button: 0, pointerType: 'mouse', clientX: 10, clientY: 10, timeStamp: 0, deltaMode: 0, ...event };
    for (const handler of [...(this.handlers.get(type) ?? [])]) handler({ ...full, preventDefault: () => (out.prevented = true) } as never);
    return out;
  }
}

function setup({ probe = [100, 100] as [number, number], frozen = false, zoomable = true } = {}) {
  const win = new Target();
  vi.stubGlobal('window', win);
  const canvas = new Target();
  const log: string[] = [];
  const state = { frozen, zoomable };
  const at = (name: string) => (x: number, y: number) => void log.push(`${name} ${Math.round(x)},${Math.round(y)}`);
  const binding = bindGestures(canvas as unknown as HTMLElement, {
    onProbe: (x, y, reach) => Math.hypot(x - probe[0], y - probe[1]) <= reach,
    grab: (x, y) => {
      log.push(`${state.frozen ? 'congelada' : 'agarra'} ${x},${y}`);
      return !state.frozen;
    },
    drag: at('mueve'),
    drop: () => void log.push('suelta'),
    orbit: (dx, dy) => void ((dx || dy) && log.push(`gira ${dx},${dy}`)),
    fling: (vx, vy) => void log.push(`inercia ${vx.toFixed(2)},${vy.toFixed(2)}`),
    tap: at('toca'),
    doubleTap: at('dos toques'),
    zoom: (factor) => {
      log.push(`acerca ${factor.toFixed(2)}`);
      return state.zoomable;
    },
    hover: (over) => void log.push(over ? 'encima' : 'fuera'),
  });
  const take = () => log.splice(0);
  return { win, canvas, state, binding, take };
}
afterEach(() => vi.unstubAllGlobals());

describe('Gestos sobre el tórax 3D', () => {
  it('empezando en la sonda, la mueve; empezando en otra parte, gira la vista y nunca la sonda', () => {
    const { canvas, take, binding } = setup();
    canvas.fire('pointerdown', { clientX: 112, clientY: 100 });
    expect(binding.dragging).toBe(true);
    canvas.fire('pointermove', { clientX: 140, clientY: 90 });
    canvas.fire('pointerup', { clientX: 140, clientY: 90, timeStamp: 900 });
    expect(take()).toEqual(['agarra 112,100', 'mueve 140,90', 'suelta']);
    canvas.fire('pointerdown', { clientX: 200, clientY: 100 });
    canvas.fire('pointermove', { clientX: 230, clientY: 104, timeStamp: 400 });
    canvas.fire('pointermove', { clientX: 240, clientY: 104, timeStamp: 460 });
    canvas.fire('pointerup', { clientX: 240, clientY: 104, timeStamp: 1000 });
    expect(take()).toEqual(['gira 30,4', 'gira 10,0']);
  });
  it('pasar sobre la sonda durante un giro no la agarra', () => {
    const { canvas, take } = setup();
    canvas.fire('pointerdown', { clientX: 200, clientY: 100 });
    canvas.fire('pointermove', { clientX: 100, clientY: 100, timeStamp: 100 });
    canvas.fire('pointermove', { clientX: 60, clientY: 100, timeStamp: 200 });
    expect(take()).toEqual(['gira -100,0', 'gira -40,0']);
  });
  it('un toque lleva la sonda; un temblor del dedo sigue siendo un toque; uno largo, no', () => {
    const { canvas, take } = setup();
    const finger = { pointerType: 'touch' };
    canvas.fire('pointerdown', { ...finger, clientX: 200, clientY: 50 });
    canvas.fire('pointermove', { ...finger, clientX: 206, clientY: 54, timeStamp: 60 });
    canvas.fire('pointerup', { ...finger, clientX: 206, clientY: 54, timeStamp: 120 });
    expect(take()).toEqual(['toca 200,50']);
    canvas.fire('pointerdown', { ...finger, clientX: 200, clientY: 50, timeStamp: 2000 });
    canvas.fire('pointerup', { ...finger, clientX: 200, clientY: 50, timeStamp: 2700 });
    expect(take()).toEqual([]);
  });
  it('junto a la sonda, un toque también la lleva; un ajuste corto, no', () => {
    const { canvas, take } = setup();
    canvas.fire('pointerdown', { pointerType: 'touch', clientX: 130, clientY: 120 });
    canvas.fire('pointerup', { pointerType: 'touch', clientX: 131, clientY: 120, timeStamp: 90 });
    expect(take()).toEqual(['agarra 130,120', 'suelta', 'toca 130,120']);
    canvas.fire('pointerdown', { pointerType: 'touch', clientX: 130, clientY: 120, timeStamp: 1000 });
    canvas.fire('pointermove', { pointerType: 'touch', clientX: 136, clientY: 120, timeStamp: 1040 });
    canvas.fire('pointermove', { pointerType: 'touch', clientX: 131, clientY: 120, timeStamp: 1080 });
    canvas.fire('pointerup', { pointerType: 'touch', clientX: 131, clientY: 120, timeStamp: 1100 });
    expect(take()).toEqual(['agarra 130,120', 'mueve 136,120', 'mueve 131,120', 'suelta']);
  });
  it('dos toques seguidos centran; lejos o tarde son dos toques sueltos', () => {
    const { win, canvas, take } = setup();
    const tap = (x: number, t: number) => {
      canvas.fire('pointerdown', { clientX: x, clientY: 50, timeStamp: t });
      canvas.fire('pointerup', { clientX: x, clientY: 50, timeStamp: t + 60 });
    };
    tap(200, 0);
    tap(204, 200);
    expect(take()).toEqual(['toca 200,50', 'dos toques 204,50']);
    tap(200, 1000);
    tap(290, 1200);
    tap(290, 1800);
    expect(take()).toEqual(['toca 200,50', 'toca 290,50', 'toca 290,50']);
    // tocar un botón entre medias los separa
    tap(200, 5000);
    win.fire('pointerdown', { target: null });
    tap(200, 5150);
    expect(take()).toEqual(['toca 200,50', 'toca 200,50']);
  });
  it('soltar en movimiento da inercia; parar antes de soltar, no', () => {
    const { canvas, take } = setup();
    canvas.fire('pointerdown', { clientX: 200, clientY: 100 });
    for (let i = 1; i <= 5; i++) canvas.fire('pointermove', { clientX: 200 + 10 * i, clientY: 100, timeStamp: 16 * i });
    canvas.fire('pointerup', { clientX: 250, clientY: 100, timeStamp: 90 });
    expect(take().at(-1)).toBe('inercia 0.63,0.00');
    canvas.fire('pointerdown', { clientX: 200, clientY: 100, timeStamp: 1000 });
    canvas.fire('pointermove', { clientX: 250, clientY: 100, timeStamp: 1040 });
    canvas.fire('pointerup', { clientX: 250, clientY: 100, timeStamp: 1400 });
    expect(take()).toEqual(['gira 50,0']);
  });
  it('Alt o el botón derecho giran la vista aunque se empiece sobre la sonda', () => {
    for (const how of [{ altKey: true }, { button: 2 }]) {
      const { canvas, take } = setup();
      canvas.fire('pointerdown', { clientX: 100, clientY: 100, ...how });
      canvas.fire('pointermove', { clientX: 108, clientY: 100, timeStamp: 20 });
      expect(take()).toEqual(['gira 8,0']);
    }
  });
  it('con la imagen congelada el mismo arrastre gira la vista y la sonda se queda', () => {
    const { canvas, take, binding } = setup({ frozen: true });
    canvas.fire('pointerdown', { clientX: 100, clientY: 100 });
    canvas.fire('pointermove', { clientX: 130, clientY: 100, timeStamp: 20 });
    expect(binding.dragging).toBe(false);
    expect(take()).toEqual(['congelada 100,100', 'gira 30,0']);
  });
  it('congelar a medio arrastre, Escape o perder el foco lo sueltan; un movimiento posterior no lo reanuda', () => {
    for (const stop of ['cancel', 'blur', 'Escape'] as const) {
      const { win, canvas, take, binding } = setup();
      canvas.fire('pointerdown', { clientX: 100, clientY: 100 });
      if (stop === 'cancel') binding.cancel();
      else win.fire(stop === 'blur' ? 'blur' : 'keydown', { key: stop });
      canvas.fire('pointermove', { clientX: 180, clientY: 100, buttons: 1 });
      expect(
        take().filter((l) => /mueve|gira/.test(l)),
        stop,
      ).toEqual([]);
      expect(canvas.captured.size, stop).toBe(0);
    }
  });
  it('dos dedos acercan y giran, sueltan la sonda y no cuentan como toque; el que queda sigue sin salto', () => {
    const { canvas, take, binding } = setup();
    const a = { pointerType: 'touch', pointerId: 1 };
    const b = { pointerType: 'touch', pointerId: 2 };
    canvas.fire('pointerdown', { ...a, clientX: 100, clientY: 100 });
    canvas.fire('pointerdown', { ...b, clientX: 200, clientY: 100 });
    expect(binding.dragging).toBe(false);
    canvas.fire('pointermove', { ...b, clientX: 250, clientY: 100 });
    expect(take()).toEqual(['agarra 100,100', 'suelta', 'acerca 1.50', 'gira 25,0']);
    canvas.fire('pointerup', { ...b, clientX: 250, clientY: 100, timeStamp: 80 });
    canvas.fire('pointermove', { ...a, clientX: 104, clientY: 100, timeStamp: 100 });
    canvas.fire('pointerup', { ...a, clientX: 104, clientY: 100, timeStamp: 200 });
    expect(take().filter((l) => !l.startsWith('inercia'))).toEqual(['gira 4,0']);
    // un tercer dedo no entra
    canvas.fire('pointerdown', { ...a, clientX: 10, clientY: 10 });
    canvas.fire('pointerdown', { ...b, clientX: 60, clientY: 10 });
    canvas.fire('pointerdown', { pointerType: 'touch', pointerId: 3, clientX: 100, clientY: 100 });
    expect(canvas.captured.has(3)).toBe(false);
  });
  it('la rueda acerca; en el límite, la página vuelve a desplazarse', () => {
    const { canvas, state, take } = setup();
    expect(canvas.fire('wheel', { deltaY: -100 }).prevented).toBe(true);
    expect(take()).toEqual(['acerca 1.17']);
    state.zoomable = false;
    expect(canvas.fire('wheel', { deltaY: 100 }).prevented).toBe(false);
  });
  it('al deshacerse no queda ningún oyente ni puntero capturado', () => {
    const { win, canvas, binding } = setup();
    expect(canvas.listeners).toBeGreaterThan(6);
    canvas.fire('pointerdown', { clientX: 100, clientY: 100 });
    binding.dispose();
    expect(canvas.listeners + win.listeners).toBe(0);
    expect(canvas.captured.size).toBe(0);
  });
});
