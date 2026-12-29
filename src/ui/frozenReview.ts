import './frozenReview.css';
import type { Simulator } from '../app/simulator';
import { FrameCaliper, validPoint, type BeamPoint } from '../measure/manualDistance';
import { button, el, setHidden, setPressed, setText } from './controls';
import { drawOverlay, MARK, overlayFont } from './displays';
import { formatDepthMm, formatNumber } from './format';

// Profundidades desde la cara convexa. No dividir una distancia oblicua ni atribuir un origen al eco.
export function axialComparison(a: BeamPoint | null, b: BeamPoint | null) {
  if (!a || !b || a.theta !== b.theta || !(a.r > 0)) return null;
  const ratio = b.r / a.r;
  return Number.isFinite(ratio) ? { depthRatioBA: ratio, deltaMm: b.r - a.r } : null;
}

/** Cuánto se puede fallar al agarrar un extremo (píxeles CSS). */
const GRAB = { mouse: 12, touch: 26 };

/**
 * Herramientas manuales del cuadro B mostrado. No modifica señal, equipo, sonda ni reloj. La medida se lee en una tarjeta sobre la
 * imagen; los extremos se ponen con dos toques o con el teclado, y después se arrastran.
 */
export class FrozenReview {
  private readonly caliper = new FrameCaliper();
  private readonly layer = el('canvas');
  private readonly card = el('div', 'card glass');
  private readonly value = el('output');
  private readonly help = el('p');
  private readonly ratio = el('span');
  private readonly aButton: HTMLButtonElement;
  private readonly bButton: HTMLButtonElement;
  private readonly clearButton: HTMLButtonElement;
  private readonly axialButton: HTMLButtonElement;
  private axial = false;
  private active = false;
  private target: 0 | 1 = 0;
  private drag: 0 | 1 | null = null;
  private cursor: BeamPoint = { theta: 0, r: 0 };
  private lost = false;
  /** Sin cuadro congelado ya no hay nada que releer: en vivo, los cuadros no tocan el DOM. */
  private idle = false;
  private busy = false;
  private painted = '';
  private notice = '';
  /** Hasta cuándo se lee el aviso: seis segundos, aunque el cine siga pasando cuadros. */
  private noticeEnds = 0;

  constructor(
    private readonly host: HTMLElement,
    cards: HTMLElement,
    private readonly measure: HTMLButtonElement,
    private readonly png: HTMLButtonElement,
    private readonly getSim: () => Simulator,
    private readonly onError: (error: unknown) => void,
  ) {
    this.card.id = 'review-card';
    this.card.hidden = true;
    this.value.id = 'review-value';
    this.value.setAttribute('aria-live', 'polite');
    this.help.id = 'review-help';
    this.help.setAttribute('role', 'status');
    const text = el('div', 'card-text');
    this.ratio.id = 'review-ratio';
    this.ratio.title = 'Profundidad de B dividida por la de A en el mismo haz';
    this.ratio.setAttribute('role', 'status');
    this.ratio.setAttribute('aria-label', this.ratio.title);
    text.append(this.value, this.ratio, this.help);
    this.card.append(text);
    this.aButton = button(this.card, 'A', () => this.edit(0), 'card-btn');
    this.bButton = button(this.card, 'B', () => this.edit(1), 'card-btn');
    this.axialButton = button(
      this.card,
      'Axial',
      () => {
        const [a] = this.caliper.endpoints;
        if (!this.active || this.target !== 1 || !a) return;
        this.axial = !this.axial;
        if (this.axial) this.cursor = { theta: a.theta, r: this.cursor.r };
        this.host.focus({ preventScroll: true });
        this.sync(this.lost);
      },
      'card-btn',
    );
    this.axialButton.id = 'review-axial';
    this.axialButton.title = 'Colocar B en el mismo haz que A';
    this.clearButton = button(this.card, 'Borrar', () => this.clear(), 'card-btn');
    this.aButton.id = 'review-a';
    this.bButton.id = 'review-b';
    this.clearButton.id = 'review-clear';
    this.aButton.setAttribute('aria-label', 'Mover el punto A');
    this.bButton.setAttribute('aria-label', 'Mover el punto B');
    cards.append(this.card);
    this.layer.id = 'caliper-layer';
    this.layer.setAttribute('aria-hidden', 'true');
    host.querySelector('#overlay')!.after(this.layer);
    png.addEventListener('click', () => void this.export('png'));
    host.addEventListener('pointerdown', (event) => this.pointer(event), true);
    host.addEventListener('pointermove', (event) => this.move(event));
    for (const type of ['pointerup', 'pointercancel'] as const) host.addEventListener(type, () => (this.drag = null));
    host.addEventListener('keydown', (event) => this.keyboard(event), true);
  }

  private available(): boolean {
    const s = this.getSim();
    return s.frozen && !this.lost && s.renderer.cineShownFrame !== null;
  }

  /** «Distancia»: empieza una medida nueva o, si se estaba poniendo, la deja. */
  start(): void {
    if (this.active) this.clear();
    else {
      this.caliper.clear();
      this.notice = '';
      this.edit(0);
    }
  }

  private clear(): void {
    this.caliper.clear();
    this.notice = '';
    this.finish();
    this.measure.focus({ preventScroll: true });
    this.sync(this.lost);
  }

  private finish(): void {
    this.axial = false;
    this.active = false;
    this.host.classList.remove('measuring');
    this.host.removeAttribute('aria-describedby');
  }

  private edit(index: 0 | 1): void {
    this.sync(this.lost);
    if (!this.available()) return;
    this.target = index;
    this.cursor = this.caliper.endpoints[index] ?? { theta: 0, r: this.getSim().displayed.bmode.depthMm / 3 };
    this.active = true;
    this.host.classList.add('measuring');
    this.host.setAttribute('aria-describedby', 'review-help');
    this.host.focus({ preventScroll: true });
    this.sync(this.lost);
  }

  private set(index: 0 | 1, point: BeamPoint): void {
    const s = this.getSim();
    this.caliper.set(index, point, s.transducer, s.displayed.bmode.depthMm);
  }

  private commit(point: BeamPoint): void {
    // En un sector convexo conservar el ángulo de A y la profundidad radial elegida para B.
    this.set(this.target, this.axial ? { theta: this.cursor.theta, r: point.r } : point);
    if (this.target === 0 && !this.caliper.endpoints[1]) {
      this.target = 1;
      this.cursor = { ...point };
    } else {
      this.finish();
      this.measure.focus({ preventScroll: true });
    }
    this.sync(this.lost);
  }

  private at(event: PointerEvent): BeamPoint | null {
    const s = this.getSim();
    const r = s.renderer;
    const box = this.host.getBoundingClientRect();
    return r.pixelToBeam(
      ((event.clientX - box.left) / box.width) * r.canvas.width,
      ((event.clientY - box.top) / box.height) * r.canvas.height,
      s.transducer,
      s.displayed.bmode.depthMm,
    );
  }

  private pointer(event: PointerEvent): void {
    if (!this.available() || event.button !== 0 || !event.isPrimary || (event.target as Element).closest('.card')) return;
    const point = this.at(event);
    const near = point && !this.active ? this.nearest(event) : null;
    if (!this.active && near === null) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (this.active) {
      if (point) this.commit(point);
      return;
    }
    this.drag = near;
    this.host.setPointerCapture(event.pointerId);
  }

  /** El extremo ya puesto que está bajo el puntero, si lo hay. */
  private nearest(event: PointerEvent): 0 | 1 | null {
    const s = this.getSim();
    const box = this.host.getBoundingClientRect();
    const scale = s.renderer.canvas.width / box.width;
    let best: 0 | 1 | null = null;
    let reach = GRAB[event.pointerType === 'touch' ? 'touch' : 'mouse'];
    this.caliper.endpoints.forEach((point, i) => {
      if (!point) return;
      const p = s.renderer.beamToPixel(point.theta, point.r, s.transducer);
      const d = Math.hypot(p.x / scale - (event.clientX - box.left), p.y / scale - (event.clientY - box.top));
      if (d <= reach) [reach, best] = [d, i as 0 | 1];
    });
    return best;
  }

  private move(event: PointerEvent): void {
    if (this.drag === null || !this.available()) return;
    const point = this.at(event);
    if (!point) return;
    this.set(this.drag, point);
    this.sync(this.lost);
  }

  private keyboard(event: KeyboardEvent): void {
    if (!this.active || !this.available() || event.target !== this.host || event.ctrlKey || event.altKey || event.metaKey) return;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation(); // Las flechas editan el calibre, no recorren simultáneamente el cine.
    if (event.key === 'Escape') return this.clear();
    if (event.key === 'Enter') return this.commit(this.cursor);
    const s = this.getSim();
    const r = s.renderer;
    const point = r.beamToPixel(this.cursor.theta, this.cursor.r, s.transducer);
    const step = event.shiftKey ? 10 : 1; // Píxeles CSS; no precisión acústica declarada.
    if (this.axial) {
      const direction = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
      const mm = (step * r.canvas.height) / this.host.clientHeight / r.display.scale;
      this.cursor = { ...this.cursor, r: Math.max(0, Math.min(s.displayed.bmode.depthMm, this.cursor.r + direction * mm)) };
      this.sync(this.lost);
      return;
    }
    const x =
      point.x + (event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0) * (r.canvas.width / this.host.clientWidth);
    const y =
      point.y + (event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0) * (r.canvas.height / this.host.clientHeight);
    const next = r.pixelToBeam(x, y, s.transducer, s.displayed.bmode.depthMm);
    if (next && validPoint(next, s.transducer, s.displayed.bmode.depthMm)) this.cursor = next;
    this.sync(this.lost);
  }

  private warn(text: string): void {
    this.notice = text;
    this.noticeEnds = performance.now() + 6000;
  }

  sync(lost: boolean): void {
    this.lost = lost;
    const s = this.getSim();
    const allowed = this.available();
    if (!allowed && this.idle) return;
    this.idle = !allowed;
    const hadPoints = this.caliper.endpoints.some(Boolean);
    if (this.caliper.bind(allowed ? s.renderer : null, allowed ? s.renderer.cineShownFrame : null)) {
      this.finish();
      this.drag = null;
      this.painted = '';
      if (hadPoints) this.warn('La medida era de otro cuadro y se borró.');
    }
    if (!allowed || performance.now() > this.noticeEnds) this.notice = '';
    const disabled = !allowed || this.busy;
    if (this.png.disabled !== disabled) this.png.disabled = disabled;
    setHidden(this.layer, !allowed);
    const [a, b] = this.caliper.endpoints;
    const result = this.caliper.snapshot(s.transducer);
    setHidden(this.card, !allowed || !(this.active || result || this.notice));
    for (const b of [this.aButton, this.bButton]) setHidden(b, this.active || !result);
    setHidden(this.axialButton, !this.active || this.target !== 1);
    setPressed(this.axialButton, this.axial);
    this.help.classList.toggle('notice', !this.active && !!this.notice);
    setHidden(this.clearButton, !this.active && !result);
    const clearName = this.active ? 'Cancelar' : 'Borrar';
    setText(this.clearButton, clearName);
    if (this.clearButton.getAttribute('aria-label') !== clearName) this.clearButton.setAttribute('aria-label', clearName);
    setPressed(this.measure, this.active);
    const label = this.target === 0 ? 'A' : 'B';
    setText(
      this.value,
      this.active
        ? label + ' · ' + formatNumber(this.cursor.r, 1) + ' mm'
        : result
          ? `${formatNumber(result.distanceMm, 1)} mm`
          : 'Distancia',
    );
    const meaning = this.active ? 'Profundidad del punto ' + label : 'Distancia entre A y B';
    if (this.value.getAttribute('aria-label') !== meaning) this.value.setAttribute('aria-label', meaning);
    const mm = result ? String(result.distanceMm) : '';
    if (this.value.dataset.mm !== mm) this.value.dataset.mm = mm;
    const axial = this.active ? (this.axial ? axialComparison(a, this.cursor) : null) : axialComparison(a, b);
    setHidden(this.ratio, !axial);
    const q = axial?.depthRatioBA;
    // No redondear un cociente positivo pequeño a cero ni ocultar los botones en pantallas estrechas.
    setText(this.ratio, q === undefined ? '' : 'B/A ' + (q > 99 ? '>99' : q > 0 && q < 0.01 ? '<0,01' : formatNumber(q, 2)));
    setText(
      this.help,
      this.active
        ? this.axial
          ? 'Mismo haz. Ajusta B con ↑ y ↓ o toca el sector.'
          : `Toca el punto ${label} o usa flechas e Intro.`
        : this.notice || (axial ? 'B/A compara profundidades.' : 'Arrastra A o B para ajustar.'),
    );
    const canvas = s.renderer.canvas;
    const key = JSON.stringify([canvas.width, canvas.height, a, b, this.active, this.axial, this.cursor, allowed]);
    if (key === this.painted) return;
    this.layer.width = canvas.width;
    this.layer.height = canvas.height;
    const ctx = this.layer.getContext('2d');
    if (!ctx) throw new Error('Calibre: contexto 2D no disponible');
    if (allowed) this.paint(ctx);
    this.painted = key;
  }

  private paint(ctx: CanvasRenderingContext2D): void {
    const s = this.getSim();
    const r = s.renderer;
    const ratio = r.canvas.width / this.host.clientWidth;
    const projected = this.caliper.endpoints.map((point) => (point ? r.beamToPixel(point.theta, point.r, s.transducer) : null));
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = MARK;
    ctx.lineWidth = 1.25 * ratio;
    ctx.font = overlayFont(12, ratio);
    if (projected[0] && projected[1]) {
      ctx.setLineDash([5 * ratio, 5 * ratio]);
      ctx.beginPath();
      ctx.moveTo(projected[0].x, projected[0].y);
      ctx.lineTo(projected[1].x, projected[1].y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const cross = (point: { x: number; y: number }, label: string) => {
      const d = 6 * ratio;
      ctx.beginPath();
      ctx.moveTo(point.x - d, point.y);
      ctx.lineTo(point.x + d, point.y);
      ctx.moveTo(point.x, point.y - d);
      ctx.lineTo(point.x, point.y + d);
      ctx.stroke();
      // Mover solo la letra si el extremo está junto al borde. Respetar el origen local del PNG.
      const left = point.x + 3 * d > r.canvas.width || (label === 'B' && point.x >= 3 * d);
      const x = left ? point.x - 3 * d : point.x + d;
      ctx.fillText(label, x, point.y < 3 * d ? point.y + 3 * d : point.y - d);
    };
    projected.forEach((point, i) => {
      if (point && !(this.active && i === this.target)) cross(point, i === 0 ? 'A' : 'B');
    });
    if (this.active) {
      if (this.axial) {
        const project = (d: number) => r.beamToPixel(this.cursor.theta, d, s.transducer);
        const start = project(0),
          end = project(s.displayed.bmode.depthMm);
        ctx.setLineDash([2 * ratio, 6 * ratio]);
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
      }
      ctx.setLineDash([3 * ratio, 3 * ratio]);
      cross(r.beamToPixel(this.cursor.theta, this.cursor.r, s.transducer), this.target === 0 ? 'A' : 'B');
    }
    ctx.restore();
  }

  /** Guarda el cuadro mostrado: la imagen con su escala y su calibre, o los datos de su adquisición. */
  async export(format: 'png' | 'json'): Promise<void> {
    if (!this.available() || this.busy) return;
    this.sync(this.lost);
    const s = this.getSim();
    const r = s.renderer;
    this.busy = true;
    try {
      // Copia ANTES de cualquier espera: cambiar el cine durante toBlob no cambia esta captura.
      const { apexX, apexY, scale, width, height } = r.display;
      if (width !== r.canvas.width || height !== r.canvas.height || !(scale > 0) || ![apexX, apexY, scale].every(Number.isFinite))
        throw new Error('Captura: el tamaño del sector es incompatible con el cuadro mostrado');
      const measurement = this.caliper.snapshot(s.transducer);
      const metadata = structuredClone({
        schema: 'lus-sim.review/v1',
        synthetic: true,
        view: 'B',
        containsRawSignal: false,
        build: { version: __APP_VERSION__, commit: __GIT_COMMIT__ },
        acquisition: s.displayedAcquisition,
        bmode: s.displayed.bmode,
        transducer: s.transducer,
        image: {
          widthPx: width,
          heightPx: height,
          sector: { apexXPx: apexX, apexYPx: apexY, mmPerPx: 1 / scale, thetaPositive: 'left', origin: 'top-left' },
        },
        measurement,
        axialComparison: measurement ? axialComparison(measurement.a, measurement.b) : null,
        warning: 'Uso educativo. Distancia geométrica manual en B; no es una medida clínica ni un diagnóstico. M no se exporta.',
      });
      const name = `lus-b-${metadata.build.commit.slice(0, 7)}-${metadata.acquisition.sample.t.toFixed(3).replace('.', '-')}`;
      let blob: Blob;
      if (format === 'json') {
        // Solo el lienzo B. Las capas de regla y calibre son lienzos hermanos.
        r.represent();
        const png = r.canvas.toDataURL('image/png');
        const glError = r.gl.getError();
        if (!png.startsWith('data:image/png;base64,') || r.gl.isContextLost() || glError !== r.gl.NO_ERROR)
          throw new Error('Captura: no se pudo leer el cuadro B de la GPU (' + glError + ')');
        const record = { ...metadata, image: { ...metadata.image, png } };
        blob = new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' });
      } else {
        r.represent(); // El framebuffer WebGL puede haberse descartado desde el último RAF congelado.
        const image = document.createElement('canvas');
        const W = r.canvas.width;
        const H = r.canvas.height;
        const ratio = W / this.host.clientWidth;
        const header = Math.round(100 * ratio);
        image.width = W;
        image.height = H + header;
        const ctx = image.getContext('2d');
        if (!ctx) throw new Error('Captura: contexto 2D no disponible');
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, W, H + header);
        ctx.drawImage(r.canvas, 0, header);
        const scale = document.createElement('canvas');
        scale.width = W;
        scale.height = H;
        drawOverlay(scale, s, ratio);
        ctx.drawImage(scale, 0, header);
        ctx.save();
        ctx.translate(0, header);
        // Exporta extremos confirmados, no el cursor pendiente de confirmar.
        const active = this.active;
        try {
          this.active = false;
          this.paint(ctx);
        } finally {
          this.active = active;
        }
        ctx.restore();
        ctx.fillStyle = '#d8dde5';
        ctx.font = overlayFont(12, ratio);
        const b = metadata.bmode;
        const lines = [
          'LUS LAB · B · Paciente sintético · Uso educativo',
          `t ${metadata.acquisition.sample.t.toFixed(3)} s · ${metadata.build.commit.slice(0, 7)}`,
          `${formatDepthMm(b.depthMm)} · G ${b.gainDb} dB · RD ${b.dynamicRangeDb} dB · F ${b.focusMm} mm`,
          metadata.measurement
            ? `Distancia manual: ${metadata.measurement.distanceMm.toFixed(1)} mm · Sin diagnóstico`
            : 'Sin medición · No es un dispositivo médico',
        ];
        lines.forEach((line, i) => ctx.fillText(line, 12 * ratio, (22 + i * 21) * ratio, W - 24 * ratio));
        blob = await new Promise<Blob>((resolve, reject) => {
          image.toBlob(
            (result) => (result ? resolve(result) : reject(new Error('Captura PNG: el navegador no produjo un archivo'))),
            'image/png',
          );
        });
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${name}.${format}`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (error) {
      this.onError(error);
      this.warn('No se pudo guardar. Inténtalo de nuevo sin cambiar de cuadro.');
    } finally {
      this.busy = false;
      this.sync(this.lost);
    }
  }
}
