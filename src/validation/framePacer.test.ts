import { describe, expect, it } from 'vitest';
import { FRAME_PACING, FramePacer, webglFence } from '../app/framePacer';

/**
 * Un bucle a 60 Hz con una GPU que tarda `cost` ms por cuadro. Sin valla, el navegador no llama otra vez al bucle hasta que la GPU suelta el
 * cuadro, que es como se nota que es lento.
 */
class Machine {
  readonly pacer = new FramePacer();
  readonly drawn: number[] = [];
  now = 0;
  fences = 0;
  private busyUntil = 0;
  private last = 0;

  run(cost: number, frames: number, each?: () => void): this {
    for (const upTo = this.drawn.length + frames; this.drawn.length < upTo;) {
      this.now += 16;
      each?.();
      if (!this.pacer.due(this.now)) continue;
      const ends = (this.busyUntil = Math.max(this.busyUntil, this.now) + cost);
      const before = this.fences;
      this.pacer.drawn(this.now, this.now - this.last, () => {
        this.fences++;
        return () => this.now >= ends;
      });
      this.last = this.now;
      this.drawn.push(this.now);
      if (this.fences === before) this.now = Math.max(this.now, ends - 16);
    }
    return this;
  }
  /** Lo que pasó entre los `n` últimos cuadros. */
  gaps(n: number): number[] {
    const t = this.drawn.slice(-n - 1);
    return t.slice(1).map((x, k) => x - t[k]);
  }
}

describe('el reparto del tiempo con la imagen lenta (decisión 75)', () => {
  it('con una GPU normal no existe: se dibuja en cada vuelta del bucle y no se pide una sola valla', () => {
    for (const cost of [2, 16, 33, 100]) {
      const m = new Machine().run(cost, 300);
      expect(m.fences, `${cost} ms`).toBe(0);
      expect(Math.max(...m.gaps(299)), `${cost} ms`).toBeLessThanOrEqual(Math.max(16, cost));
    }
  });

  it('un tirón suelto (el cuadro que compila los programas) no lo enciende', () => {
    const m = new Machine().run(16, 20).run(4000, 1).run(16, 100);
    expect(m.fences).toBe(0);
    expect(Math.max(...m.gaps(99))).toBeLessThanOrEqual(16);
  });

  it('con cuadros de segundos, nunca hay más de uno en la cola y descansa la mitad de lo que costó, con un tope', () => {
    for (const [cost, rest] of [
      [600, 300],
      [2000, 1000],
      [8000, FRAME_PACING.restMaxMs],
    ]) {
      const m = new Machine().run(cost, 12);
      for (const gap of m.gaps(8)) {
        expect(gap, `${cost} ms`).toBeGreaterThanOrEqual(cost + rest);
        expect(gap, `${cost} ms`).toBeLessThan(cost + rest + 64);
      }
    }
  });

  it('en cuanto un cuadro vuelve a ser rápido, se acaba', () => {
    const m = new Machine().run(2000, 6).run(10, 3);
    const { fences } = m;
    m.run(10, 100);
    expect(m.fences).toBe(fences);
    expect(Math.max(...m.gaps(99))).toBeLessThanOrEqual(16);
  });

  it('lo que hay que ver ya se salta el descanso, pero espera al cuadro en curso', () => {
    const m = new Machine().run(2000, 6);
    m.run(2000, 6, () => m.pacer.hurry());
    for (const gap of m.gaps(4)) {
      expect(gap).toBeGreaterThanOrEqual(2000);
      expect(gap).toBeLessThan(2064);
    }
  });

  it('parada por una prueba, solo dibuja lo que hay que ver ya, una vez', () => {
    const m = new Machine().run(16, 5);
    const { pacer } = m;
    pacer.held = true;
    expect(pacer.due(m.now + 5000)).toBe(false);
    pacer.hurry();
    m.run(16, 1);
    expect(pacer.due(m.now + 5000)).toBe(false);
    pacer.held = false;
    expect(pacer.due(m.now + 5000)).toBe(true);
  });

  it('sin imagen en vivo no espera a nada, y al volver sigue siendo la misma GPU lenta', () => {
    const m = new Machine().run(2000, 6);
    expect(m.pacer.due(m.now)).toBe(false);
    m.pacer.idle();
    expect(m.pacer.due(m.now)).toBe(true);
    const { fences } = m;
    m.run(2000, 1);
    expect(m.fences).toBe(fences + 1);
  });

  it('la valla de WebGL: acaba cuando la GPU la señala, se borra una vez y un contexto perdido no la espera', () => {
    const calls: string[] = [];
    let status = 0;
    let lost = false;
    const gl = {
      SYNC_GPU_COMMANDS_COMPLETE: 1,
      SYNC_STATUS: 2,
      SIGNALED: 3,
      fenceSync: () => (lost ? null : { id: 1 }),
      flush: () => calls.push('flush'),
      isContextLost: () => lost,
      getSyncParameter: () => status,
      deleteSync: () => calls.push('delete'),
    } as unknown as WebGL2RenderingContext;
    const done = webglFence(gl)()!;
    expect(done()).toBe(false);
    status = 3;
    expect([done(), done()]).toEqual([true, true]);
    expect(calls).toEqual(['flush', 'delete']);
    status = 0;
    const other = webglFence(gl)()!;
    expect(other()).toBe(false);
    lost = true;
    expect(other()).toBe(true);
    expect(webglFence(gl)()).toBeNull();
  });
});
