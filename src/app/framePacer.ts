/**
 * Reparto del tiempo cuando la imagen cuesta segundos (decisión 75). Sin tarjeta gráfica (SwiftShader, llvmpipe) un cuadro del modo B ocupa
 * la GPU de 0,6 a 3 s, y los clics, los cajones y el tórax 3D hacían cola detrás de varios: cerrar un cajón tardaba 19 s en el CI. Con el
 * reparto no hay nunca más de un cuadro en la cola (una valla dice cuándo acaba) y, al acabar, el siguiente espera un rato proporcional a lo
 * que costó, en el que la página es de la interfaz.
 *
 * Con una GPU normal no existe: solo entra tras dos cuadros seguidos de más de `slowMs`, y sale en cuanto uno cuesta menos.
 */
export const FRAME_PACING = {
  /** Lo que ya no es un tirón, sino una imagen lenta (ms): un cuadro de 6–7 por segundo. */
  slowMs: 150,
  /** El descanso, en fracción de lo que costó el cuadro. */
  restShare: 0.5,
  /** Y como mucho (ms): el cuadro que compila los programas cuesta 10–20 s. */
  restMaxMs: 1500,
} as const;

/** Lo que el reparto pide a WebGL; `null` si no hay valla que esperar (contexto perdido). */
export interface GpuFence {
  /** Marca el final de lo enviado hasta ahora; devuelve cómo preguntar si ya acabó. */
  (): (() => boolean) | null;
}

export function webglFence(gl: WebGL2RenderingContext): GpuFence {
  return () => {
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return null;
    gl.flush();
    let done = false;
    return () => {
      if (done || gl.isContextLost()) return true;
      if (gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED) return false;
      gl.deleteSync(sync);
      return (done = true);
    };
  };
}

export class FramePacer {
  private slow = false;
  private longBefore = false;
  /** El cuadro lento en curso: cuándo empezó y si la GPU lo ha acabado. */
  private pending: { at: number; done: () => boolean } | null = null;
  private restUntil = 0;
  /** Hay algo que ver ya, y aún no se ha dibujado. */
  private hurried = false;
  /** Solo para las pruebas (`TestHooks.holdImage`): no se dibuja más que lo que no puede esperar. */
  held = false;

  /** ¿Toca dibujar la imagen? `now`, el reloj de `requestAnimationFrame` (ms). */
  due(now: number): boolean {
    if (this.pending) {
      if (!this.pending.done()) return false;
      const cost = now - this.pending.at;
      this.pending = null;
      if (cost < FRAME_PACING.slowMs) this.slow = this.longBefore = false;
      else this.restUntil = now + Math.min(FRAME_PACING.restMaxMs, FRAME_PACING.restShare * cost);
    }
    return now >= this.restUntil && (!this.held || this.hurried);
  }

  /** Se acaba de enviar un cuadro; `sinceLastMs`, lo que hace del anterior. */
  drawn(now: number, sinceLastMs: number, fence: GpuFence): void {
    const long = sinceLastMs > FRAME_PACING.slowMs;
    if (long && this.longBefore) this.slow = true;
    this.longBefore = long;
    const done = this.slow ? fence() : null;
    this.pending = done && { at: now, done };
    this.hurried = false;
  }

  /** Lo que hay que ver ya (otro tamaño del lienzo, que lo deja en negro; otro paciente) no espera al descanso, solo al cuadro en curso. */
  hurry(): void {
    this.restUntil = 0;
    this.hurried = true;
  }

  /** Sin imagen en vivo (congelada, contexto perdido, horneado) no hay cuadro que esperar; si la GPU era lenta, lo seguirá siendo. */
  idle(): void {
    this.pending = null;
    this.restUntil = 0;
  }
}
