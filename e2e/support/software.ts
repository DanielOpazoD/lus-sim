import type { Page } from '@playwright/test';
import type { LineError } from '../../src/app/equivalenceSweep';

/**
 * La e2e corre de dos maneras: con GPU (`LUS_E2E_GPU=1`, un cuadro en milisegundos: en local y, desde la decisión 88, en las máquinas macOS del
 * CI) y sin ella, con SwiftShader, donde un cuadro del modo B cuesta de 2 a 4 s según el corredor (decisión 75): en el CI, el arranque y los
 * gemelos. Lo que las pruebas comprueban es lo mismo; aquí está lo único que cambia: cuánto se espera y cuándo se para la imagen.
 */
export const GPU = process.env.LUS_E2E_GPU === '1';

/** Sin GPU, el plazo de cada prueba se alarga este factor: el corredor que toca puede ir 2,3 veces más lento que otro (decisión 82)… */
const SLOWDOWN = 3.5;
/** … y ninguno pasa de lo que puede durar un fragmento del CI. */
const LONGEST_MS = 30 * 60_000;

/** La GPU paravirtualizada de una máquina macOS del CI: la misma prueba tarda el triple que en una Mac de escritorio (decisión 88). */
const CI_GPU_SLOWDOWN = 3;

/** El plazo de una prueba. Solo corta la que se quedó colgada: cuánto debe durar un fragmento lo reparte `tools/ci/e2e-shards.ts`. */
export const patience = (ms: number): number => (GPU ? (process.env.CI ? CI_GPU_SLOWDOWN * ms : ms) : Math.min(SLOWDOWN * ms, LONGEST_MS));

/** Lo que se espera a que «Medir» acabe: lee una respiración entera, dieciséis cuadros (decisión 82). */
export const MEASURED_MS = 240_000;

/**
 * Cuánto se aparta un punto de su línea por la precisión de SwiftShader. Su seno y su coseno yerran hasta 1,9e-4 cada uno (Vulkan admite
 * 4,9e-4; la GPU de Apple, 1,3e-7). La línea gira otro tanto: a 100 mm del centro del arco, 0,03 mm de lado. Y el campo respiratorio, que
 * también lleva un seno, corre el punto milésimas: en el CI, una línea que rozaba la fibrosis cambió de lado por 0,001 mm. Los bancos línea a
 * línea lo reciben y comparan con lo que da TypeScript dentro de eso, con los límites de siempre: en 1800 cuadros de lesiones medidos
 * en el CI, dos los pasan por menos de un 11 %; sin contarlo, el brillo llegaba a ocho veces el suyo.
 */
export const LINE_ERROR: LineError | undefined = GPU ? undefined : { angleRad: 1.9e-4 * Math.SQRT2, depthMm: 2e-3 };

/**
 * Con la imagen en vivo parada: para lo que se mira fuera de ella (la disposición, los textos) mientras se recorren tamaños. La interfaz, el
 * HUD y el tórax siguen como siempre, y al cambiar el tamaño del lienzo se dibuja un cuadro, que es el que dice dónde cae la imagen.
 */
export async function withoutImage(page: Page, look: () => Promise<void>): Promise<void> {
  await page.evaluate(async () => {
    const t = window.__lusTest!;
    t.holdImage(true);
    // el cuadro que ya estaba en la GPU sigue ahí: con 4 s por delante, un gesto corto se perdería
    const { gl } = t.sim().renderer;
    const queued = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
    gl.flush();
    do await new Promise(requestAnimationFrame);
    while (gl.getSyncParameter(queued, gl.SYNC_STATUS) !== gl.SIGNALED);
    gl.deleteSync(queued);
  });
  await look();
  await page.evaluate(() => window.__lusTest!.holdImage(false));
}

/**
 * Un toque del ratón, con el botón abajo y arriba seguidos, como el de una mano. `page.mouse.click` no suelta hasta que la página contesta a
 * la pulsación: con un cuadro de 3 s por delante, el toque dura 3 s y el tórax lo toma, con razón, por una pulsación larga.
 */
export async function tap(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.move(x, y);
  await Promise.all([page.mouse.down(), page.mouse.up()]);
}
