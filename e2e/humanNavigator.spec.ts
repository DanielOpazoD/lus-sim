import { expect, test } from '@playwright/test';
import {
  boot,
  canvas,
  contact,
  contrast,
  expectContact,
  layer,
  navigator,
  notice,
  pose,
  settle,
  stats,
  twoFrames,
  view,
} from './thoraxNavigator';
import { patience, tap } from './support/software';

/**
 * Presupuesto declarado del tórax 3D (docs/ARCHITECTURE.md): triángulos y llamadas de un cuadro entero, con sus pasadas de sombra y de
 * profundidad. La piel se dibuja dos veces (su profundidad primero, para que un brazo delante no se mezcle consigo mismo) y, con la ventana
 * abierta, una más por dentro.
 */
const BUDGET = { piel: [110_000, 9], ventana: [450_000, 18], capas: [400_000, 18] } as const;

test('cuerpo realista: vistas, capas, presupuesto, cuadro mostrado y cámara sin reconstrucciones', async ({ page }, info) => {
  test.setTimeout(patience(240_000));
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await boot(page);
  const nav = navigator(page);
  await expect(nav).toHaveAttribute('data-body', 'detallado');
  await settle(page);
  // en vivo, con la sonda quieta, la mano del operador mueve el marco en cada cuadro (decisión 39), pero el navegador dibuja
  // la sonda de la pose: no rehace el cable ni redibuja nada
  const live = await stats(page);
  for (let i = 0; i < 6; i++) await twoFrames(page);
  expect(await stats(page)).toMatchObject({ cableUpdates: live.cableUpdates, renders: live.renders });
  await page.locator('#freeze').click();
  await expect(page.locator('#live-chip')).toHaveText('Congelada');
  await settle(page);
  await expect(nav.locator('[data-action=posture]')).toBeDisabled();
  const initial = await stats(page);
  const frame = await page.evaluate(() => window.__lusTest!.sim().displayedAcquisition);
  expect(initial.frameFace).toBe(frame.frame.face.join(','));
  const image = await page.locator('#gl').screenshot();
  const cameraPositions = new Set<string>();
  for (const id of ['front', 'right', 'left', 'back'] as const) {
    await view(page, id);
    const now = await stats(page);
    cameraPositions.add(now.cameraPosition!);
    expect(now).toMatchObject({ cableUpdates: initial.cableUpdates, geometries: initial.geometries });
    expect((await page.locator('#gl').screenshot()).equals(image)).toBe(true);
    expect(await page.evaluate(() => window.__lusTest!.sim().displayedAcquisition)).toEqual(frame);
    expect(await contrast(page)).toBeGreaterThan(60);
    await canvas(page).screenshot({ path: info.outputPath(`torax-${id}.png`) });
  }
  expect(cameraPositions.size).toBe(4);
  await nav.locator('[data-action=views]').click();
  await nav.locator('[data-action=center]').click();
  await settle(page);
  const idle = await stats(page);
  for (let i = 0; i < 4; i++) await twoFrames(page);
  expect((await stats(page)).renders).toBe(idle.renders);

  const shots: Buffer[] = [];
  for (const mode of ['piel', 'capas', 'ventana'] as const) {
    await layer(page, mode);
    const { triangles, calls } = await stats(page);
    console.log('TORAX_3D', mode, triangles, calls);
    expect(Number(triangles), mode).toBeLessThanOrEqual(BUDGET[mode][0]);
    expect(Number(triangles), mode).toBeGreaterThan(40_000);
    expect(Number(calls), mode).toBeLessThanOrEqual(BUDGET[mode][1]);
    shots.push(await canvas(page).screenshot({ path: info.outputPath(`torax-${mode}.png`) }));
  }
  expect(shots[0].equals(shots[1]) || shots[1].equals(shots[2]) || shots[0].equals(shots[2])).toBe(false);

  // cualquier nueva adquisición, y cualquier cuadro del cine, conserva el contrato del marco efectivo mostrado
  await page.locator('#freeze').click();
  await expect(page.locator('#live-chip')).toHaveText('En vivo');
  const before = await pose(page);
  await canvas(page).press('ArrowUp');
  await expect.poll(async () => (await pose(page)).z).toBeCloseTo(before.z + 5, 8);
  // y hay un cuadro con la sonda en el sitio nuevo: el cine tiene los dos
  await expect.poll(() => page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.pose.z)).toBeCloseTo(before.z + 5, 8);
  await page.locator('#freeze').click();
  await settle(page);
  const cine = page.locator('#cine');
  await expect(cine).toBeVisible();
  await cine.focus();
  await cine.press('Home');
  await settle(page);
  const old = await page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.frame.face.join(','));
  expect((await stats(page)).frameFace).toBe(old);

  // al cambiar de tamaño, el modelo sigue encuadrado y sin deformarse
  await page.setViewportSize({ width: 1280, height: 720 });
  await settle(page);
  const ratio = await canvas(page).evaluate((e) => {
    const c = e as HTMLCanvasElement;
    return c.width / c.height / (c.clientWidth / c.clientHeight);
  });
  expect(ratio).toBeCloseTo(1, 1);
  expect(await contrast(page)).toBeGreaterThan(60);
  expect(errors).toEqual([]);
});

test('en el teléfono: la sonda se desliza con el dedo, dos dedos acercan y nada se desborda', async ({ browser }, info) => {
  test.setTimeout(patience(240_000));
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  try {
    const errors = await boot(page);
    const nav = navigator(page);
    await view(page, 'front');
    const box = (await canvas(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    // dónde está la sonda, a la vista sobre el modelo
    await expect(nav.locator('.tx-foot strong')).toBeVisible();
    // cada mando responde en 44 px de alto, aunque se vea más bajo
    for (const button of await nav.locator('.tx-views button, .tx-tools button, [data-action=fine]').all()) {
      const answers = await button.evaluate((e) => {
        const r = e.getBoundingClientRect();
        const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
        return [-21, 0, 21].every((d) => document.elementFromPoint(x, y + d)?.closest('button') === e);
      });
      expect(answers, (await button.getAttribute('aria-label')) ?? (await button.innerText())).toBe(true);
    }
    // el hombro no se explora: la sonda se queda y se dice por qué. Gesto real, no un setter del motor.
    const before = await pose(page);
    // En el teléfono, el alto del lienzo determina la escala del cuerpo. El hombro queda bajo la barra de vistas.
    await page.touchscreen.tap(box.x + box.width / 2 + box.height * 0.36, box.y + box.height * 0.27);
    await expect(notice(page)).toHaveText('Hombro y brazo: región sin acceso para la sonda');
    await settle(page);
    expect(await pose(page)).toEqual(before);
    // arrastre con el dedo: el contacto se queda bajo él
    const touch = await context.newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: [number, number][]) =>
      touch.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    const [x, y] = await contact(page);
    await send('touchStart', [[x, y]]);
    for (let i = 1; i <= 5; i++) await send('touchMove', [[x + 7 * i, y + 4 * i]]);
    await expectContact(page, [x + 35, y + 20], 'la sonda sigue al dedo');
    await send('touchEnd', []);
    // dos dedos: acercan y no mueven la sonda
    await settle(page);
    const still = await pose(page);
    const far = await stats(page);
    const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
    await send('touchStart', [
      [cx - 30, cy],
      [cx + 30, cy],
    ]);
    for (let i = 1; i <= 4; i++)
      await send('touchMove', [
        [cx - 30 - 8 * i, cy],
        [cx + 30 + 8 * i, cy],
      ]);
    await send('touchEnd', []);
    await settle(page);
    expect((await stats(page)).cameraPosition).not.toBe(far.cameraPosition);
    expect(await pose(page)).toEqual(still);
    // un toque lleva la sonda a ese punto
    await view(page, 'front');
    const [tx, ty] = await contact(page);
    // Unos 45 px sobre el tórax anterior, sin entrar en la franja inferior donde la cámara sube la sonda.
    const target: [number, number] = [tx - 0.17 * box.height, ty + 0.1 * box.height];
    await page.touchscreen.tap(...target);
    await expectContact(page, target, 'la sonda va adonde se toca');
    // en un panel tan bajo, la sonda de una zona basal no queda tras la barra de abajo
    const above = async () => (await nav.locator('.tx-foot').boundingBox())!.y - (await contact(page))[1];
    await page.locator('.zone', { hasText: 'D4' }).click();
    await expect(nav.locator('.tx-foot strong')).toHaveText(/^D4/);
    await settle(page);
    expect(await above()).toBeGreaterThan(20);
    // el ajuste fino ocupa medio panel: la sonda que se está ajustando sigue a la vista por encima
    const fine = nav.locator('[data-action=fine]');
    await fine.click();
    await settle(page);
    expect(await above()).toBeGreaterThan(20);
    await fine.click();
    await page.locator('#freeze').click();
    await settle(page);
    for (const [width, height] of [
      [390, 844],
      [320, 844],
      [720, 844],
      [667, 375],
    ]) {
      await page.setViewportSize({ width, height });
      await settle(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      // los mandos caben en el panel y no se pisan
      const inside = await nav.locator('.tx').evaluate((root) => {
        const pane = root.getBoundingClientRect();
        const parts = ['.tx-views', '.tx-tools', '.tx-foot'].map((s) => root.querySelector(s)!.getBoundingClientRect());
        const fits = parts.every((r) => r.left >= pane.left && r.right <= pane.right && r.top >= pane.top && r.bottom <= pane.bottom);
        const apart = parts.every((a, i) =>
          parts.every((b, k) => k <= i || a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top),
        );
        return { fits, apart };
      });
      expect(inside, `${width}×${height} px`).toEqual({ fits: true, apart: true });
      await canvas(page).screenshot({ path: info.outputPath(`torax-movil-${width}.png`) });
    }
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

/**
 * Hasta dónde llega la sonda con los brazos arriba (lus-sim, decisión 48). Con el cuerpo realista, la axila acaba en el brazo levantado que
 * se ve; por delante, la fosa supraclavicular sigue abierta. Lo mínimo de interacción real, porque con SwiftShader cada evento de ratón
 * espera al hilo principal, ocupado con el modo B.
 */
test('brazos arriba (decisión 48): por la axilar media, hasta el brazo; por delante, hasta la fosa supraclavicular', async ({ page }) => {
  test.setTimeout(patience(240_000));
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await boot(page);
  const nav = navigator(page);
  // la sonda, a la axilar media derecha desde el examen: D4, lateral basal
  await page.locator('.zone', { hasText: 'D4' }).click();
  await expect(nav.locator('.tx-foot strong')).toHaveText(/^D4/);
  await view(page, 'right');
  const [x, y] = await contact(page);
  const box = (await canvas(page).boundingBox())!;
  // A 1440 × 900 el ancho fija la escala de la cámara. El alto del visor varía con el examen.
  // Los puntos se miden desde el centro vertical para tocar las mismas regiones al cambiar el carril.
  const midY = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, midY - 216, { steps: 3 });
  await expect(notice(page)).toHaveText('Hombro y brazo: región sin acceso para la sonda');
  await page.mouse.up();
  const axilla = await pose(page);
  // sobre la 3.ª costilla de la axilar media: con los brazos a los lados, el brazo tapaba desde z −63
  expect(axilla.z, JSON.stringify(axilla)).toBeGreaterThan(95);
  expect(Math.abs(axilla.phi - Math.PI), JSON.stringify(axilla)).toBeLessThan(0.45);
  await expect(nav.locator('.tx-foot strong')).toHaveText(/^D3/);

  // de frente: en el hombro, la sonda se queda delante, en su borde (no salta a la axila); en la fosa supraclavicular, a 7 cm de la línea
  // media, sigue al puntero
  await page.locator('.zone', { hasText: 'D1' }).click();
  await expect(nav.locator('.tx-foot strong')).toHaveText(/^D1/);
  await view(page, 'front');
  const [fx, fy] = await contact(page);
  await page.mouse.move(fx, fy);
  await page.mouse.down();
  await page.mouse.move(fx + 24, midY - 158, { steps: 4 });
  await expect(notice(page)).toHaveText('Hombro y brazo: región sin acceso para la sonda');
  expect((await pose(page)).phi).toBeLessThan(0.8 * Math.PI);
  const over: [number, number] = [fx + 48, midY - 152];
  await page.mouse.move(...over, { steps: 4 });
  await expectContact(page, over, 'en la fosa, bajo el puntero');
  await page.mouse.up();
  const fossa = await pose(page);
  // por encima de la clavícula: antes de la decisión 48, z ≤ 200
  expect(fossa.z, JSON.stringify(fossa)).toBeGreaterThan(205);
  expect(fossa.z).toBeLessThanOrEqual(225);
  expect(Math.cos(fossa.phi)).toBeLessThan(0);
  expect(errors).toEqual([]);
});

test('sin el modelo detallado hay un cuerpo simple, se dice y la sonda se mueve igual; reintentar lo trae', async ({ page }) => {
  test.setTimeout(patience(240_000));
  let blocked = true;
  await page.route(/torax[^/]*\.bin/, (route) => (blocked ? route.abort() : route.continue()));
  const errors = await boot(page);
  const nav = navigator(page);
  await expect(nav).toHaveAttribute('data-body', 'simple');
  await expect(nav.locator('.tx-status')).toContainText('Sin el modelo detallado');
  await view(page, 'front');
  expect(await contrast(page)).toBeGreaterThan(60);
  const [x, y] = await contact(page);
  await tap(page, x + 30, y + 40);
  await expectContact(page, [x + 30, y + 40], 'con el cuerpo simple también');
  blocked = false;
  await nav.getByRole('button', { name: 'Reintentar' }).click();
  await expect(nav).toHaveAttribute('data-body', 'detallado', { timeout: 60_000 });
  await expect(nav.locator('.tx-status')).toBeHidden();
  // el fallo queda en la consola con su origen; nada más
  expect(errors.filter((e) => !/net::ERR_FAILED/.test(e))).toEqual([
    expect.stringMatching(/^console: \[ui\] No se pudo cargar el modelo detallado/),
  ]);
});
