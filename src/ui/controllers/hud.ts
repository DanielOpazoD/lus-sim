/**
 * Textos del HUD de la imagen (esquinas) como función pura de una vista de solo lectura del simulador: se prueba
 * sin DOM y `main.ts` solo los pinta.
 *
 * lus-sim (decisión 13): solo el modo B; sin las líneas del color, del PW ni del modo M, ni el chip de contexto de
 * VExUS (que solo decía el modo Doppler). (Decisión 59) Lo mínimo: la frecuencia y la profundidad, y debajo cómo se formó la
 * imagen. El ritmo, la armónica y la composición, solo cuando no son lo habitual; el rango dinámico se lee en Ajustes.
 */
import { formatDb, formatDepthMm, formatNumber } from '../format';

export interface HudInput {
  patientLabel: string;
  frozen: boolean;
  heartRateBpm: number;
  atrialFibrillation: boolean;
  transducerMHz: number;
  depthMm: number;
  gainDb: number;
  /** Composición espacial formándose (decisión 58 de VExUS: `compoundActive`): «CX». */
  compound: boolean;
  /** Armónica tisular (decisión 77 de VExUS): «THI» delante de la frecuencia de la imagen. */
  harmonic: boolean;
}

export interface HudText {
  topLeft: string[];
  topRight: string[];
}

/**
 * La esquina superior izquierda: la usan el bucle y, en el acto, el cambio de «congelar» (con SwiftShader un cuadro puede
 * tardar más que la espera de una prueba, y el HUD no debe esperar al cuadro siguiente para decir que la imagen se congeló).
 */
export function hudTopLeft(patientLabel: string, frozen: boolean): string[] {
  return [patientLabel, ...(frozen ? ['Congelada'] : [])];
}

export function hudText(v: HudInput): HudText {
  return {
    topLeft: hudTopLeft(v.patientLabel, v.frozen),
    topRight: [
      `FC ${Math.round(v.heartRateBpm)} lpm${v.atrialFibrillation ? ' (FA)' : ''}`,
      `${v.harmonic ? 'THI ' : ''}${formatNumber(v.transducerMHz, 1)} MHz${v.compound ? ' · CX' : ''}`,
      // la última: en el teléfono no se muestra, que ya la dice la barra
      `${formatDepthMm(v.depthMm)} · G ${formatDb(v.gainDb)}`,
    ],
  };
}

/** FC mostrada como un monitor: media móvil (en FA el RR latido a latido salta). */
export class HeartRateDisplay {
  private value = 0;
  update(rrSeconds: number, dtSeconds: number): number {
    const hr = 60 / rrSeconds;
    this.value = this.value ? this.value + (hr - this.value) * Math.min(1, dtSeconds * 1.5) : hr;
    return this.value;
  }
}

/** Conserva los nodos: el bucle solo modifica los textos que realmente cambian. */
export function renderLines(host: HTMLElement, lines: readonly string[]): void {
  while (host.children.length > lines.length) host.lastElementChild?.remove();
  for (let i = 0; i < lines.length; i++) {
    let span = host.children[i];
    if (!span) {
      span = document.createElement('span');
      host.appendChild(span);
    }
    if (span.textContent !== lines[i]) span.textContent = lines[i];
  }
}
