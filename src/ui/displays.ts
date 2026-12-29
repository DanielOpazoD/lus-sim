import type { Simulator } from '../app/simulator';
import { greyOfLevel } from '../ultrasound/greyMap';

/** Lo que se dibuja sobre la imagen: la regla en gris; lo que marca el operador (foco, línea M, calibre) en ámbar. */
export const MARK = '#ffc857';
const RULER = '#8c99a3';
const FONT = 'ui-monospace, "SF Mono", Menlo, monospace';
export const overlayFont = (px: number, ratio: number): string => `${px * ratio}px ${FONT}`;

export interface Ruler {
  /** Borde derecho de la regla y alturas de la superficie y del fondo, en píxeles del lienzo. */
  x: number;
  top: number;
  bottom: number;
  depthMm: number;
  focusMm?: number;
  /** Píxeles del lienzo por píxel CSS. */
  ratio: number;
}

/** Regla de profundidad: una raya por centímetro, las cifras cada 5 (cada 10 si no caben) y la del fondo, y el foco. La misma en B y en M. */
export function drawRuler(ctx: CanvasRenderingContext2D, { x, top, bottom, depthMm, focusMm, ratio }: Ruler): void {
  const y = (mm: number) => top + ((bottom - top) * mm) / depthMm;
  const perCm = Math.abs(y(10) - y(0)) / ratio;
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = RULER;
  ctx.lineWidth = ratio;
  ctx.font = overlayFont(11, ratio);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const every = perCm * 5 < 13 ? 10 : 5;
  // Prioridad al fondo exacto. Si el último paso de 5 mm es muy corto, suprimir la raya contigua.
  for (let cm = 0; cm <= Math.ceil(depthMm / 10); cm++) {
    const mm = Math.min(cm * 10, depthMm);
    const end = mm === depthMm;
    const big = end || mm % 50 === 0;
    if (!end && ((!big && perCm < 5) || (mm > 0 && bottom - y(mm) < 3 * ratio))) continue;
    ctx.beginPath();
    ctx.moveTo(x, y(mm));
    ctx.lineTo(x - (big ? 8 : 4) * ratio, y(mm));
    ctx.stroke();
    if (end || (mm % (every * 10) === 0 && bottom - y(mm) >= 13 * ratio))
      ctx.fillText(String(mm / 10).replace('.', ','), x - 12 * ratio, y(mm));
  }
  if (focusMm !== undefined) {
    ctx.fillStyle = MARK;
    ctx.beginPath();
    ctx.moveTo(x - 1 * ratio, y(focusMm));
    ctx.lineTo(x + 7 * ratio, y(focusMm) - 4.5 * ratio);
    ctx.lineTo(x + 7 * ratio, y(focusMm) + 4.5 * ratio);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** Lo menos ancha (px CSS) que es la imagen con barra de grises: en el teléfono ese rincón lo ocupan los datos. */
const GREY_BAR_FROM_PX = 600;
const GREY_BAR = { x: 14, y: 40, width: 6, height: 88 };

/** Barra de grises (decisión 86): de arriba abajo, el gris de cada nivel del rango dinámico con el mapa de la imagen, y ese rango. */
export function drawGreyBar(ctx: CanvasRenderingContext2D, dynamicRangeDb: number, ratio: number): void {
  const { x, y, width, height } = GREY_BAR;
  const ramp = ctx.createLinearGradient(0, y * ratio, 0, (y + height) * ratio);
  const N = 16;
  for (let i = 0; i <= N; i++) {
    const g = Math.round(255 * greyOfLevel(1 - i / N));
    ramp.addColorStop(i / N, `rgb(${g} ${g} ${g})`);
  }
  ctx.save();
  ctx.fillStyle = ramp;
  ctx.fillRect(x * ratio, y * ratio, width * ratio, height * ratio);
  ctx.strokeStyle = '#3a444c';
  ctx.lineWidth = ratio;
  ctx.strokeRect((x - 0.5) * ratio, (y - 0.5) * ratio, (width + 1) * ratio, (height + 1) * ratio);
  ctx.fillStyle = RULER;
  ctx.font = overlayFont(11, ratio);
  ctx.textBaseline = 'middle';
  ctx.fillText(`${Math.round(dynamicRangeDb)} dB`, x * ratio, (y + height + 12) * ratio);
  ctx.restore();
}

/**
 * Superposición de la imagen: barra de grises, regla de profundidad, foco y marcador de orientación.
 *
 * lus-sim (decisión 13): solo el modo B; sin el cuadro y la escala del color, la línea M, el cursor del PW, el ECG
 * ni el espectrograma de VExUS. La regla va fija al borde derecho, a la altura del haz central.
 */
export function drawOverlay(canvas: HTMLCanvasElement, sim: Simulator, ratio = canvas.width / (canvas.clientWidth || canvas.width)): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const tr = sim.transducer;
  const { depthMm, focusMm } = sim.displayed.bmode;
  const y = (r: number) => sim.renderer.beamToPixel(0, r, tr).y;
  drawRuler(ctx, { x: canvas.width - 12 * ratio, top: y(0), bottom: y(depthMm), depthMm, focusMm, ratio });
  if (canvas.width / ratio >= GREY_BAR_FROM_PX) drawGreyBar(ctx, sim.displayed.bmode.dynamicRangeDb, ratio);
  // Marcador de orientación: a la izquierda de la pantalla, junto a la cara de la sonda
  const mk = sim.renderer.beamToPixel(tr.halfSector, 0, tr);
  ctx.fillStyle = '#5fd3e8';
  ctx.beginPath();
  ctx.arc(mk.x - 11 * ratio, Math.max(mk.y, 7 * ratio), 4 * ratio, 0, Math.PI * 2);
  ctx.fill();
}
