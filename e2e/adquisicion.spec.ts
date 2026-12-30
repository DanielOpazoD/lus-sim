import { expect, test, type Page } from '@playwright/test';
import { BASAL_WINDOWS } from '../src/app/basalWindows';
import { START_POINTS } from '../src/app/startPoints';
import { patience } from './support/software';

const PLAPS = START_POINTS.find((sp) => sp.id === 'plaps')!;

/** Los flujos usan mandos reales; __lusTest solo lee el estado que esos mandos producen. */
async function boot(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?e2e=1&corazon=0');
  await expect(page.locator('#status')).toContainText(/\d+ fps/, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 60_000 }).toBe('object');
  return errors;
}

/** Como lo escribe la interfaz: «−20 dB», con el signo menos tipográfico. */
const db = (v: number) => `${v < 0 ? '−' : ''}${Math.abs(v)} dB`;
const frame = (page: Page) =>
  page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

test('la barra y los ajustes: profundidad exacta, foco limitado y foco de teclado al congelar', async ({ page }) => {
  test.setTimeout(patience(240_000));
  await page.setViewportSize({ width: 1280, height: 720 });
  const errors = await boot(page);
  // la imagen manda: ocupa más de dos tercios del ancho
  const image = (await page.locator('.stage').boundingBox())!;
  expect(image.width / 1280).toBeGreaterThan(0.67);
  await expect(page.locator('#acquisition-settings')).toHaveCount(0); // se piden al abrirlos

  // Los dos mandos se abren en la barra, sin tapar la imagen que se está ajustando.
  const toggle = page.locator('#image-toggle');
  const controls = page.locator('#image-controls');
  const depth = page.getByLabel('Profundidad', { exact: true });
  await expect(controls).toBeHidden();
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(depth).toBeFocused();
  await expect(page.getByLabel('Ganancia', { exact: true })).toBeVisible();
  const popup = (await controls.boundingBox())!;
  const live = (await page.locator('#sector-wrap').boundingBox())!;
  expect(popup.y).toBeGreaterThanOrEqual(live.y + live.height - 1);
  await expect(controls).toBeInViewport({ ratio: 1 });
  await depth.press('Home');
  await depth.press('ArrowRight');
  await expect(depth).toHaveValue('65');
  await expect(depth).toHaveAttribute('aria-valuetext', '6,5 cm');
  await expect(page.locator('#hud-tr')).toContainText('6,5 cm');
  expect(await page.evaluate(() => window.__lusTest!.sim().bmode.depthMm)).toBe(65);
  await page.keyboard.press('Escape');
  await expect(controls).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toContainText('6,5 cm');
  await expect(toggle).toBeFocused();

  await toggle.click();
  await expect(depth).toBeVisible();
  await expect(depth).toHaveValue('65');
  await page.locator('#settings-toggle').click();
  await expect(controls).toBeHidden();
  const settings = page.getByRole('dialog', { name: 'Ajustes' });
  await expect(settings.getByRole('heading', { name: 'Ajustes' })).toBeFocused();
  // no tapan ni oscurecen la imagen que se ajusta
  const [drawer, sector] = [(await settings.boundingBox())!, (await page.locator('#sector-wrap').boundingBox())!];
  expect(drawer.x + drawer.width <= sector.x + 1 || drawer.x >= sector.x + sector.width - 1).toBe(true);
  await expect(page.locator('#scrim')).toBeHidden();
  const focus = settings.getByLabel('Foco', { exact: true });
  await expect(focus).toHaveAttribute('max', '65');
  await focus.press('End');
  await expect(focus).toHaveValue('65');
  expect(await page.evaluate(() => window.__lusTest!.sim().bmode.focusMm)).toBe(65);
  await focus.press('Home');
  await expect(focus).toHaveValue('8');
  await expect(focus).toHaveAttribute('aria-valuetext', '0,8 cm');
  // Espacio sobre un rango congela; el foco no puede quedarse en un control inhabilitado.
  await focus.press(' ');
  await expect(page.locator('#live-chip')).toHaveText('Congelada');
  await expect(focus).toBeDisabled();
  await expect(settings.getByRole('button', { name: 'Reanudar' })).toBeFocused();
  for (const { label } of BASAL_WINDOWS) await expect(settings.getByRole('button', { name: label })).toBeDisabled();
  await expect(toggle).toBeHidden(); // el cine ocupa su sitio
  await expect(depth).toBeHidden();
  await page.keyboard.press(']');
  expect(await page.evaluate(() => window.__lusTest!.sim().bmode.depthMm)).toBe(65);
  // El botón nativo recibe Espacio una sola vez: reanuda, sin que ProbeInput consuma la tecla.
  await page.locator('#freeze').press(' ');
  await expect(page.locator('#live-chip')).toHaveText('En vivo');
  await expect(focus).toBeEnabled();
  await expect(toggle).toBeVisible();
  await expect(controls).toBeHidden();

  // lo avanzado llega plegado; desplegarlo con Espacio no congela
  await expect(settings.getByLabel('Persistencia', { exact: true })).toBeHidden();
  await settings.getByText('Avanzado', { exact: true }).press(' ');
  await expect(settings.getByLabel('Persistencia', { exact: true })).toBeVisible();
  await expect(page.locator('#live-chip')).toHaveText('En vivo');
  // «Reanudar», en el cajón, se va al pulsarlo: el foco se queda en el cajón
  await focus.press(' ');
  await settings.getByRole('button', { name: 'Reanudar' }).press('Enter');
  await expect(page.locator('#live-chip')).toHaveText('En vivo');
  await expect(settings.getByRole('heading', { name: 'Ajustes' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await expect(page.locator('#settings-toggle')).toBeFocused();

  // congelar oculta los deslizadores de la barra y apaga el de la línea M: el foco pasa al botón que reanuda
  await page.locator('#mmode-toggle').click();
  for (const name of ['Profundidad', 'Ganancia', 'Línea']) {
    if (name !== 'Línea') await toggle.click();
    await page.getByLabel(name, { exact: true }).press(' ');
    await expect(page.locator('#live-chip')).toHaveText('Congelada');
    await expect(controls).toBeHidden();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#freeze')).toBeFocused();
    await page.keyboard.press(' ');
    await expect(page.locator('#live-chip')).toHaveText('En vivo');
  }
  expect(errors).toEqual([]);
});

test('cine conserva ubicación, equipo y maniobra del cuadro mostrado', async ({ page }) => {
  test.setTimeout(patience(240_000));
  const errors = await boot(page);
  const start = await page.evaluate(() => {
    const sim = window.__lusTest!.sim();
    return { pose: { ...sim.pose }, gainDb: sim.bmode.gainDb };
  });
  const changedGainDb = start.gainDb + 1;
  await expect.poll(() => page.evaluate(() => window.__lusTest!.sim().renderer.cineCount), { timeout: 60_000 }).toBeGreaterThan(2);
  await page.locator('#settings-toggle').click();
  await page.getByRole('button', { name: 'Profunda', exact: true }).click();
  await page.getByRole('button', { name: 'Cerrar ajustes' }).click();
  // El historial mezcla ajustes de ganancia a la misma escala polar. Cambiar profundidad inicia
  // otro cine por diseño; esa frontera se comprueba al final del recorrido.
  await page.locator('#image-toggle').click();
  await page.getByLabel('Ganancia', { exact: true }).press('ArrowRight');
  await page.keyboard.press('Escape');
  // (decisión 47) sin las tarjetas de los puntos BLUE: la sonda va al PLAPS derecho por el gancho de pruebas
  await page.evaluate(
    (sp) => window.__lusTest!.setPose({ lift: 0, phi: sp.phi, z: sp.z, yaw: sp.yaw, rock: sp.rock ?? 0, tilt: sp.tilt ?? 0 }),
    PLAPS,
  );
  await expect.poll(() => page.evaluate(() => window.__lusTest!.sim().pose.phi), { timeout: 60_000 }).toBeGreaterThan(1.14 * Math.PI);
  await expect
    .poll(
      () =>
        page.evaluate((expectedGainDb) => {
          const sim = window.__lusTest!.sim();
          const n = sim.renderer.cineCount;
          if (!n) return false;
          const f = sim.renderer.cineFrame(n - 1);
          return (
            f.acquisition.pose.phi > 1.14 * Math.PI && f.bmode.gainDb === expectedGainDb && f.acquisition.respiratoryPattern === 'deep'
          );
        }, changedGainDb),
      { timeout: 60_000 },
    )
    .toBe(true);
  await page.locator('#freeze').click();
  await expect(page.locator('#live-chip')).toHaveText('Congelada');
  const currentPose = await page.evaluate(() => ({ ...window.__lusTest!.sim().pose }));
  expect(await page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.pose.phi)).toBeGreaterThan(1.14 * Math.PI);
  await expect(page.locator('#hud-tr')).toContainText(`G ${db(changedGainDb)}`);

  // Escoge con el cine nativo un cuadro adquirido al inicio; el índice se encuentra por sus metadatos,
  // sin modificar ni el anillo ni la pose, y se recorre con las mismas teclas que usa el alumno.
  const old = await page.evaluate((initial) => {
    const r = window.__lusTest!.sim().renderer;
    for (let i = 0; i < r.cineCount; i++) {
      const f = r.cineFrame(i);
      if (
        f.bmode.depthMm === 120 &&
        f.bmode.gainDb === initial.gainDb &&
        Math.abs(f.acquisition.pose.phi - initial.pose.phi) < 0.001 &&
        f.acquisition.respiratoryPattern === 'quiet'
      ) {
        return { index: i, pose: f.acquisition.pose };
      }
    }
    return null;
  }, start);
  expect(old, 'el cine debe conservar una adquisición anterior al cambio de ubicación').not.toBeNull();
  const cine = page.locator('#cine');
  await cine.press('Home');
  for (let i = 0; i < old!.index; i++) await cine.press('ArrowRight');
  await frame(page);
  await expect(page.locator('#hud-tr')).toContainText(`12 cm · G ${db(start.gainDb)}`);
  expect(await page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.pose)).toEqual(old!.pose);
  expect(await page.evaluate(() => window.__lusTest!.sim().pose)).toEqual(currentPose);
  await page.locator('#settings-toggle').click();
  await expect(page.getByRole('button', { name: 'Normal', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Profunda', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Cerrar ajustes' }).click();

  await cine.press('End');
  await frame(page);
  await expect(page.locator('#hud-tr')).toContainText(`G ${db(changedGainDb)}`);
  expect(await page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.pose.phi)).toBeGreaterThan(1.14 * Math.PI);
  await page.locator('#freeze').click();
  expect(await page.evaluate(() => window.__lusTest!.sim().pose)).toEqual(currentPose);
  await expect(page.locator('#hud-tr')).toContainText(`G ${db(changedGainDb)}`);
  // Una profundidad distinta inicia un historial nuevo: no conserva cuadros de la escala anterior.
  await page.locator('#image-toggle').click();
  await page.getByLabel('Profundidad', { exact: true }).press('Home');
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const r = window.__lusTest!.sim().renderer;
          if (!r.cineCount) return false;
          return Array.from({ length: r.cineCount }, (_, i) => r.cineFrame(i).bmode.depthMm).every((depth) => depth === 60);
        }),
      { timeout: 60_000 },
    )
    .toBe(true);
  expect(errors).toEqual([]);
});

test('pantalla de 320 px: profundidad y ganancia se abren junto a la barra, sin desbordamiento horizontal', async ({ page }) => {
  test.setTimeout(patience(240_000));
  await page.setViewportSize({ width: 320, height: 740 });
  const errors = await boot(page);
  const changedGainDb = await page.evaluate(() => window.__lusTest!.sim().bmode.gainDb + 1);
  await expect(page.locator('.thorax-canvas')).toBeVisible({ timeout: 60_000 });
  const visibleEquipment = async () => {
    for (const id of ['mmode-toggle', 'image-toggle', 'review-measure', 'settings-toggle', 'freeze']) {
      const box = (await page.locator(`#${id}`).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
      expect(box.y + box.height).toBeLessThanOrEqual(740);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  };
  await visibleEquipment();
  const gain = page.getByLabel('Ganancia', { exact: true });
  await expect(gain).toBeHidden();
  await page.locator('#image-toggle').click();
  const popup = (await page.locator('#image-controls').boundingBox())!;
  expect(popup.x).toBeGreaterThanOrEqual(0);
  expect(popup.x + popup.width).toBeLessThanOrEqual(320);
  await gain.press('ArrowRight');
  await expect(page.locator('#image-toggle')).toContainText(db(changedGainDb));
  await visibleEquipment();
  await page.keyboard.press('Escape');
  await expect(gain).toBeHidden();
  await expect(page.locator('#image-toggle')).toBeFocused();
  expect(errors).toEqual([]);
});

test('las tres ventanas basales conservan la ganancia y la respiración con teclado', async ({ page }) => {
  test.setTimeout(patience(240_000));
  const errors = await boot(page);
  const trigger = page.locator('#settings-toggle');
  await page.keyboard.press('-');
  const gain = await page.evaluate(() => window.__lusTest!.sim().bmode.gainDb);
  const pattern = await page.evaluate(() => window.__lusTest!.sim().patient.respiratoryPattern);
  for (const { label, pose, depthMm } of BASAL_WINDOWS) {
    await trigger.press('Enter');
    const button = page.getByRole('button', { name: label, exact: true });
    await expect(button).toBeVisible();
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    for (let i = 0; i < 5 && !(await button.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(trigger).toBeFocused();
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const s = window.__lusTest!.sim();
            return [s.displayed.bmode.depthMm, s.displayed.bmode.gainDb, s.displayedAcquisition.pose.z];
          }),
        { timeout: 60_000 },
      )
      .toEqual([depthMm, gain, pose.z]);
    expect(await page.evaluate(() => window.__lusTest!.sim().patient.respiratoryPattern)).toBe(pattern);
    const actual = await page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.pose);
    for (const k of Object.keys(pose) as (keyof typeof pose)[]) expect(actual[k]).toBeCloseTo(pose[k], 5);
  }
  expect(errors).toEqual([]);
});
