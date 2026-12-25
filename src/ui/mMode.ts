import { MModeAcquisition } from '../app/mModeAcquisition';
import type { Simulator } from '../app/simulator';
import { $, el, segmented, setPressed, setText, slider, type Syncable } from './controls';
import { drawRuler, MARK, overlayFont } from './displays';
import { formatNumber } from './format';

/** Cuánto se puede fallar al agarrar la línea sobre la imagen (píxeles CSS). */
const GRAB = { mouse: 10, touch: 24 };
/** Un toque que no se mueve más que esto coloca la línea; si se mueve, desliza la sonda. */
const TAP_PX = 5;

/**
 * B + M desde la envolvente existente. Sin lectura de píxeles ni un segundo reloj en producción.
 *
 * lus-sim (decisión 59): la línea se arrastra sobre la imagen o se coloca con un toque; los demás gestos siguen moviendo la sonda.
 */
export class MModeView {
  private readonly acquisition = new MModeAcquisition();
  private readonly app = $('app');
  private readonly mode2d = $<HTMLButtonElement>('mode-2d');
  private readonly toggle = $<HTMLButtonElement>('mmode-toggle');
  private readonly pane = el('section', 'mpane');
  private readonly canvas = el('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly status = el('p');
  private readonly controls: Syncable[];
  private readonly line: HTMLInputElement;
  private enabled = false;
  private fraction = 0;
  private seconds: '4' | '8' = '4';
  private lost = false;
  private painted = '';
  private renderer: Simulator['renderer'] | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly getSim: () => Simulator,
  ) {
    this.pane.id = 'mmode-pane';
    this.pane.hidden = true;
    this.pane.setAttribute('aria-label', 'Modo M');
    this.status.id = 'mmode-status';
    this.status.setAttribute('role', 'status');
    this.canvas.id = 'mmode-canvas';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Modo M: tiempo horizontal y profundidad vertical');
    const head = el('div', 'mpane-head');
    head.append(this.status);
    this.controls = [
      slider(head, {
        label: 'Línea',
        min: -100,
        max: 100,
        step: 1,
        get: () => Math.round(this.fraction * 100),
        set: (v) => this.setFraction(v / 100),
        format: () => `${formatNumber((this.fraction * this.getSim().transducer.halfSector * 180) / Math.PI, 0)}°`,
      }),
      segmented(
        head,
        'Barrido',
        [
          ['4', '4 s'],
          ['8', '8 s'],
        ],
        () => this.seconds,
        (v) => (this.seconds = v),
      ),
    ];
    this.line = head.querySelector('input')!;
    this.line.id = 'mmode-line';
    head.querySelector('label')!.htmlFor = this.line.id;
    this.pane.append(head, this.canvas);
    host.after(this.pane);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Modo M: contexto 2D no disponible');
    this.ctx = ctx;
    this.toggle.addEventListener('click', () => this.setEnabled(true));
    this.mode2d.addEventListener('click', () => this.setEnabled(false));
    this.bindLine();
  }

  /** El estado al congelar o reanudar, en el acto: con la GPU por software el cuadro siguiente puede tardar segundos. */
  refresh(): void {
    this.syncLock();
    if (this.enabled) this.syncStatus();
  }

  private setEnabled(on: boolean): void {
    if (this.locked() || on === this.enabled) return;
    this.enabled = on;
    this.clear();
    setPressed(this.toggle, on);
    setPressed(this.mode2d, !on);
    this.pane.hidden = !on;
    this.app.classList.toggle('mmode', on);
    this.host.style.cursor = '';
  }

  private locked(): boolean {
    return this.getSim().frozen || this.lost;
  }

  private syncLock(): void {
    const locked = this.locked();
    for (const c of [this.toggle, this.mode2d, this.line]) if (c.disabled !== locked) c.disabled = locked;
  }

  /** La fracción del sector bajo un punto de la pantalla y a cuántos píxeles queda de la línea; null, fuera del sector. */
  private at(event: PointerEvent): { fraction: number; px: number } | null {
    const sim = this.getSim();
    const r = sim.renderer;
    const box = this.host.getBoundingClientRect();
    const scale = r.canvas.width / box.width;
    const beam = r.pixelToBeam(
      (event.clientX - box.left) * scale,
      ((event.clientY - box.top) / box.height) * r.canvas.height,
      sim.transducer,
      sim.displayed.bmode.depthMm,
    );
    if (!beam) return null;
    const on = r.beamToPixel(this.fraction * sim.transducer.halfSector, beam.r, sim.transducer);
    const here = r.beamToPixel(beam.theta, beam.r, sim.transducer);
    return { fraction: beam.theta / sim.transducer.halfSector, px: Math.hypot(on.x - here.x, on.y - here.y) / scale };
  }

  /** La línea se agarra; un toque suelto la lleva allí. Lo demás sigue siendo de la sonda. */
  private bindLine(): void {
    let drag = false;
    let tap: { x: number; y: number; id: number } | null = null;
    const usable = (e: PointerEvent) => this.enabled && !this.locked() && !(e.target as Element).closest('.card');
    this.host.addEventListener(
      'pointerdown',
      (e) => {
        tap = null;
        if (!usable(e) || e.button !== 0 || !e.isPrimary || e.altKey) return;
        const at = this.at(e);
        if (!at) return;
        if (at.px > GRAB[e.pointerType === 'touch' ? 'touch' : 'mouse']) {
          tap = { x: e.clientX, y: e.clientY, id: e.pointerId };
          return;
        }
        drag = true;
        e.preventDefault();
        e.stopImmediatePropagation();
        this.host.setPointerCapture(e.pointerId);
      },
      true,
    );
    this.host.addEventListener('pointermove', (e) => {
      if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > TAP_PX) tap = null;
      if (!usable(e)) return;
      const at = this.at(e);
      if (drag && at) this.setFraction(at.fraction);
      else if (!e.buttons) this.host.style.cursor = at && at.px <= GRAB.mouse ? 'ew-resize' : '';
    });
    this.host.addEventListener('pointerup', (e) => {
      const at = tap?.id === e.pointerId && usable(e) ? this.at(e) : null;
      if (at) this.setFraction(at.fraction);
      drag = false;
      tap = null;
    });
    this.host.addEventListener('pointercancel', () => {
      drag = false;
      tap = null;
    });
  }

  /** El texto del estado del modo M con lo de ahora (lo pinta también cada cuadro, `draw`). */
  private syncStatus(): void {
    const sim = this.getSim();
    const valid = this.valid(sim);
    setText(
      this.status,
      this.lost
        ? 'GPU no disponible: al volver empezará otra franja.'
        : sim.frozen
          ? valid
            ? 'Recorre la franja con el cine.'
            : 'Este cuadro es anterior a la franja.'
          : valid
            ? 'Arrastra la línea sobre la imagen.'
            : 'Mantén la sonda quieta para registrar.',
    );
  }

  /** Hay franja para el instante mostrado. */
  private valid(sim: Simulator): boolean {
    const ring = sim.renderer.mStrip;
    const t = sim.displayedAcquisition.sample.t;
    return !this.lost && ring.count > 1 && t >= ring.time(0) && t <= ring.time(ring.count - 1);
  }

  private clear(): void {
    this.acquisition.reset();
    this.getSim().renderer.mStrip.clear();
    this.painted = '';
    // otra franja: el aviso lo dice ya, no en el próximo cuadro
    if (this.enabled) this.syncStatus();
  }

  private setFraction(value: number): void {
    if (!Number.isFinite(value)) throw new RangeError('Modo M: posición de línea no finita');
    const next = Math.round(Math.max(-1, Math.min(1, value)) * 100) / 100;
    if (next === this.fraction) return;
    this.fraction = next;
    for (const c of this.controls) c.sync();
    this.clear();
  }

  /** Se llama inmediatamente antes de renderizar B: la propia GPU registra su línea. */
  prepare(sim: Simulator): number | undefined {
    return this.acquisition.prepare(sim, this.enabled, this.fraction * sim.transducer.halfSector);
  }

  /** Tras dibujar B y su overlay, en el MISMO cuadro. La franja nunca queda sobre el lienzo B. */
  draw(overlay: HTMLCanvasElement, lost: boolean): void {
    this.lost = lost;
    this.syncLock();
    if (!this.enabled) return;
    const sim = this.getSim();
    const r = sim.renderer;
    const ring = r.mStrip;
    const t = sim.displayedAcquisition.sample.t;
    const valid = this.valid(sim);
    const depthMm = sim.displayed.bmode.depthMm;
    if (!lost && (!sim.frozen || valid)) this.drawLine(overlay, sim, depthMm);
    this.syncStatus();
    this.pane.dataset.columns = String(ring.count);
    this.pane.dataset.time = String(t);
    this.pane.dataset.available = String(valid);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const H = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    const seconds = Number(this.seconds);
    const key = [ring.version, t, W, H, seconds, valid, lost].join(':');
    if (key === this.painted && this.renderer === r) return;
    this.renderer = r;
    if (this.canvas.width !== W) this.canvas.width = W;
    if (this.canvas.height !== H) this.canvas.height = H;
    const ctx = this.ctx;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    const top = Math.round(6 * dpr);
    const right = Math.round(44 * dpr); // la regla
    const pw = Math.max(1, Math.min(r.canvas.width, W - right));
    const ph = Math.max(1, Math.min(r.canvas.height, H - top - Math.round(22 * dpr)));
    const left = W - right - pw;
    if (valid) {
      try {
        r.drawMStrip(t, seconds, pw, ph);
        ctx.drawImage(r.canvas, 0, r.canvas.height - ph, pw, ph, left, top, pw, ph);
      } finally {
        r.represent();
      }
    }
    drawRuler(ctx, { x: W - 12 * dpr, top, bottom: top + ph, depthMm, ratio: dpr });
    // el tiempo, hacia atrás desde el instante mostrado
    ctx.fillStyle = '#8c99a3';
    ctx.font = overlayFont(11, dpr);
    ctx.textBaseline = 'alphabetic';
    for (let s = 0; s <= seconds; s++) {
      const x = left + pw - (pw * s) / seconds;
      ctx.fillRect(Math.min(W - dpr, Math.max(0, x - dpr)), top + ph, dpr, 4 * dpr);
      if (s % (seconds / 4)) continue;
      ctx.textAlign = s === seconds ? 'left' : s ? 'center' : 'right';
      ctx.fillText(s ? `−${s} s` : '0', Math.max(left + 4 * dpr, x), H - 5 * dpr);
    }
    this.painted = key;
  }

  /** La línea M sobre la imagen, con un asidero en el fondo del sector. */
  private drawLine(overlay: HTMLCanvasElement, sim: Simulator, depthMm: number): void {
    const ctx = overlay.getContext('2d')!;
    const ratio = overlay.width / this.host.clientWidth;
    const theta = this.fraction * sim.transducer.halfSector;
    const start = sim.renderer.beamToPixel(theta, 0, sim.transducer);
    const end = sim.renderer.beamToPixel(theta, depthMm, sim.transducer);
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = MARK;
    ctx.lineWidth = 1.25 * ratio;
    ctx.setLineDash([5 * ratio, 5 * ratio]);
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(end.x, end.y, 4 * ratio, 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();
  }
}
