import { createRequire } from 'node:module';
import { expect, type Page } from '@playwright/test';
import { patience } from './support/software';

/**
 * Lo común a las pruebas del tórax 3D. Los gestos recorren la interfaz real: `__lusTest` solo observa, y lo que el navegador publica con
 * `?e2e` en su `dataset` (dónde cae el contacto de la sonda en la pantalla, qué se dibujó) son lecturas, no mandos.
 */

// Playwright 1.63.0 ya incluye y exporta pngjs para sus comparaciones de capturas.
// Decodificar en Node evita una segunda tarea asíncrona en el renderer ocupado por SwiftShader.
const { PNG } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle') as {
  PNG: { sync: { read(buffer: Buffer): { data: Buffer } } };
};

export const navigator = (page: Page) => page.locator('#thorax-navigator');
export const canvas = (page: Page) => page.locator('.thorax-canvas');
export const notice = (page: Page) => page.locator('.tx-notice');

export async function start(page: Page, query = ''): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
    if (message.type() === 'warning' && /WebGL: INVALID|GL_INVALID/.test(message.text())) errors.push(`warning: ${message.text()}`);
  });
  await page.goto(`/?e2e=1&corazon=0${query}`);
  await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 120_000 }).toBe('object');
  // el tórax se pide tras la primera imagen, que con SwiftShader tarda lo suyo: ese plazo es del ecógrafo; los 60 s, del tórax
  await expect(page.locator('#status')).toContainText(/\d+ fps/, { timeout: 120_000 });
  return errors;
}

export async function boot(page: Page, query = ''): Promise<string[]> {
  const errors = await start(page, query);
  await expect(navigator(page)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await expect(canvas(page)).toBeVisible();
  // el examen llega aparte y recoloca el panel: los gestos se miden con todo en su sitio
  await page.locator('#route').selectOption('Examen', { timeout: 120000 });
  await expect(page.locator('.zone')).toHaveCount(12, { timeout: 60_000 });
  await settle(page);
  return errors;
}

export const pose = (page: Page) => page.evaluate(() => ({ ...window.__lusTest!.sim().pose }));
export const twoFrames = (page: Page) =>
  page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
export const stats = (page: Page) => navigator(page).evaluate((e) => ({ ...(e as HTMLElement).dataset }));
/** La imagen en vivo ya es la de donde está la sonda. El tórax dibuja la de la imagen, que sin GPU llega segundos después. */
const imageThere = (page: Page) =>
  page.evaluate(() => {
    const s = window.__lusTest!.sim();
    const shown = s.displayedAcquisition.pose;
    return s.frozen || (Math.abs(shown.phi - s.pose.phi) < 1e-9 && Math.abs(shown.z - s.pose.z) < 1e-9);
  });
/** Espera a que acaben los giros de la cámara y el desplazamiento de la sonda, y a que la imagen sea la de su sitio. */
export async function settle(page: Page): Promise<void> {
  const still = () => expect(navigator(page)).toHaveAttribute('data-moving', 'false', { timeout: patience(30_000) });
  await twoFrames(page);
  await still();
  await expect.poll(() => imageThere(page), { message: 'la imagen, en el sitio de la sonda', timeout: patience(30_000) }).toBe(true);
  await twoFrames(page);
  await still();
}

type Point = [x: number, y: number];
/** Dónde cae el contacto de la sonda en la página (px). */
export async function contact(page: Page): Promise<Point> {
  const box = (await canvas(page).boundingBox())!;
  const [x, y] = (await stats(page)).contact!.split(',').map(Number);
  expect(Number.isFinite(x + y), 'la sonda debe mirar a la cámara').toBe(true);
  return [box.x + x, box.y + y];
}
/** Que la sonda acabe apoyada bajo un punto de la pantalla, con 3 px de margen. */
export async function expectContact(page: Page, [x, y]: Point, why: string): Promise<void> {
  const off = async () => {
    const [cx, cy] = await contact(page);
    return Math.hypot(cx - x, cy - y);
  };
  await expect.poll(off, { message: why, timeout: patience(30_000) }).toBeLessThan(3);
}
/** Arrastra agarrando la sonda por su contacto; devuelve dónde se soltó. */
export async function dragProbe(page: Page, dx: number, dy: number, steps = 6): Promise<Point> {
  const [x, y] = await contact(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps });
  await twoFrames(page);
  await page.mouse.up();
  return [x + dx, y + dy];
}
export async function view(page: Page, id: 'front' | 'right' | 'left' | 'back'): Promise<void> {
  await navigator(page).locator('[data-action=views]').click();
  const button = navigator(page).locator(`[data-view=${id}]`);
  await button.click();
  await settle(page);
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}
/** Marca una opción del menú de capas y lo cierra. */
export async function layer(page: Page, value: 'piel' | 'ventana' | 'capas' | 'zones' | 'plane', on = true): Promise<void> {
  const opener = navigator(page).locator('[data-action=layers]');
  await opener.click();
  await navigator(page).locator(`.tx-menu input[value=${value}]`).setChecked(on);
  await opener.click();
  await expect(navigator(page).locator('.tx-menu')).toBeHidden();
  await settle(page);
}

/** Humo visual, no métrica clínica: distingue un modelo con luces de un lienzo uniforme. */
export async function contrast(page: Page): Promise<number> {
  const { data: pixels } = PNG.sync.read(await canvas(page).screenshot());
  let low = 255;
  let high = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const grey = (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
    low = Math.min(low, grey);
    high = Math.max(high, grey);
  }
  return high - low;
}
