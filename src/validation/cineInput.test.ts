import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Simulator } from '../app/simulator';
import { Store } from '../app/store';
import { bindCine } from '../ui/controllers/cine';

/** Entrega eventos al controlador real, sin DOM ni GPU; la e2e comprueba la entrega del navegador. */
class FakeTarget {
  private readonly handlers = new Map<string, Array<(event: never) => void>>();
  addEventListener(type: string, handler: (event: never) => void): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
  }
  fire(type: string, event: object): void {
    for (const handler of this.handlers.get(type) ?? []) handler(event as never);
  }
}

/** Un cine congelado de `times.length` cuadros. */
function cineWith(times: number[]) {
  const win = new FakeTarget();
  vi.stubGlobal('window', win);
  const style = { getPropertyValue: () => '', setProperty: vi.fn() };
  const slider = Object.assign(new FakeTarget(), { value: '0', min: '0', max: '0', setAttribute: vi.fn(), style });
  const play = new FakeTarget();
  const host = new FakeTarget();
  const shown: number[] = [];
  const playing: boolean[] = [];
  const renderer = {
    cineCount: times.length,
    cineSeal: vi.fn(),
    cineExit: vi.fn(),
    showCine: (index: number) => shown.push(index),
    cineFrame: (index: number) => ({ t: times[index] }),
  };
  const cine = bindCine({
    bar: { hidden: false } as HTMLElement,
    slider: slider as unknown as HTMLInputElement,
    label: { textContent: '' } as HTMLElement,
    play: play as unknown as HTMLButtonElement,
    freezeButton: {} as HTMLElement,
    host: host as unknown as HTMLElement,
    getSim: () => ({ renderer }) as unknown as Simulator,
    store: new Store({ frozen: true }),
    onPlaying: (on) => playing.push(on),
  });
  cine.sync();
  return { win, slider, play, host, shown, playing, cine };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Atajos del cine en el contexto de adquisición', () => {
  it('conserva el cuadro al navegar en un cajón, desplegables, editables o con modificadores; las flechas siguen funcionando fuera', () => {
    const { win, slider, shown, cine } = cineWith([0, 1, 2, 3]);
    expect(slider.value).toBe('3');
    const contexts = [
      { target: { tagName: 'BUTTON', closest: (selector: string) => selector === '[aria-modal="true"]' } },
      { target: { tagName: 'SUMMARY' } },
      { target: { isContentEditable: true } },
      { target: { tagName: 'INPUT' } },
      { target: { tagName: 'SELECT' } },
      { target: { tagName: 'TEXTAREA' } },
      { metaKey: true },
      { ctrlKey: true },
      { altKey: true },
    ];
    for (const context of contexts) {
      for (const key of ['ArrowLeft', 'Home', 'p']) {
        const preventDefault = vi.fn();
        win.fire('keydown', { key, target: {}, ...context, preventDefault });
        cine.tick();
        expect(slider.value).toBe('3');
        expect(shown.at(-1)).toBe(3);
        expect(preventDefault).not.toHaveBeenCalled();
      }
    }
    const preventDefault = vi.fn();
    win.fire('keydown', { key: 'ArrowLeft', target: {}, preventDefault });
    cine.tick();
    expect(slider.value).toBe('2');
    expect(shown.at(-1)).toBe(2);
    expect(preventDefault).toHaveBeenCalledOnce();
  });
});

describe('Reproducir el cine (decisión 59)', () => {
  it('avanza a la velocidad de la adquisición, vuelve a empezar al terminar y se detiene al recorrerlo a mano', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { win, slider, play, playing, cine } = cineWith([10, 10.1, 10.2, 10.3]);
    const at = (ms: number) => {
      now = ms;
      cine.tick();
      return slider.value;
    };
    play.fire('click', {});
    // desde el último cuadro, empieza por el primero
    expect([at(0), at(50), at(110), at(210), at(310)]).toEqual(['0', '0', '1', '2', '3']);
    // en el último se detiene un instante y vuelve al primero
    expect([at(500), at(620)]).toEqual(['3', '0']);
    win.fire('keydown', { key: 'ArrowRight', target: {}, preventDefault: vi.fn() });
    expect([at(900), at(2000)]).toEqual(['1', '1']);
    expect(playing).toEqual([true, false]);
  });

  it('P reproduce con el foco en la cinta; una medida lo para; Ctrl + rueda no lo recorre', () => {
    const { win, slider, host, playing, cine } = cineWith([0, 1, 2, 3]);
    const range = { tagName: 'INPUT', type: 'range' };
    win.fire('keydown', { key: 'p', target: range, preventDefault: vi.fn() });
    expect(playing).toEqual([true]);
    cine.pause();
    cine.pause();
    expect(playing).toEqual([true, false]);
    const preventDefault = vi.fn();
    win.fire('keydown', { key: 'ArrowLeft', target: range, preventDefault }); // la cinta se mueve sola: no dos veces
    host.fire('wheel', { deltaY: -1, ctrlKey: true, preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(slider.value).toBe('3');
    host.fire('wheel', { deltaY: -1, preventDefault });
    expect(slider.value).toBe('2');
  });
});
