import { expect, test } from '@playwright/test';
import {
  boot,
  canvas,
  contact,
  contrast,
  dragProbe,
  expectContact,
  layer,
  navigator,
  notice,
  pose,
  settle,
  start,
  stats,
  twoFrames,
  view,
} from './thoraxNavigator';
import { MEASURED_MS, patience, tap } from './support/software';

test('navegador 3D: tocar, arrastrar, girar y ajustar; congelado, solo se mueve la cámara', async ({ page }) => {
  test.setTimeout(patience(240_000));
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await boot(page);
  const nav = navigator(page);
  await view(page, 'front');

  // un toque en la piel lleva la sonda a ese punto, sin cambiar cómo está orientada
  const initial = await pose(page);
  let [x, y] = await contact(page);
  await tap(page, x + 30, y + 60);
  await expectContact(page, [x + 30, y + 60], 'la sonda se apoya donde se toca');
  await settle(page);
  const tapped = await pose(page);
  expect(tapped).toMatchObject({ yaw: initial.yaw, rock: initial.rock, tilt: initial.tilt, lift: initial.lift });
  expect(tapped.phi).toBeLessThan(initial.phi - 0.05);
  expect(tapped.z).toBeLessThan(initial.z - 20);

  // arrastrar la sonda la lleva pegada al puntero
  const to = await dragProbe(page, -40, -50);
  await expectContact(page, to, 'la sonda sigue al puntero');
  const dragged = await pose(page);
  expect(dragged.phi).toBeGreaterThan(tapped.phi + 0.05);
  expect(dragged.z).toBeGreaterThan(tapped.z + 20);

  // arrastrar el fondo gira la cámara y nunca la sonda
  const box = (await canvas(page).boundingBox())!;
  const from = (await stats(page)).cameraPosition;
  await page.mouse.move(box.x + box.width - 14, box.y + box.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 110, box.y + box.height * 0.6, { steps: 4 });
  await page.mouse.up();
  await settle(page);
  expect((await stats(page)).cameraPosition).not.toBe(from);
  expect(await pose(page)).toEqual(dragged);
  // la rueda acerca; el botón de centrar vuelve a la sonda
  await page.mouse.wheel(0, -300);
  await settle(page);
  expect(await pose(page)).toEqual(dragged);
  const views = nav.locator('[data-action=views]');
  await views.press('Enter');
  await expect(nav.locator('[data-view=front]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(views).toBeFocused();
  await expect(nav.locator('.tx-camera')).toBeHidden();
  const layers = nav.locator('[data-action=layers]');
  await layers.press('Enter');
  await page.keyboard.press('Tab');
  await expect(nav.locator('.tx-menu input:checked').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(layers).toBeFocused();
  await views.click();
  await nav.locator('[data-action=center]').click();
  await settle(page);

  // el teclado, sobre el modelo: flechas para desplazar (con Mayúsculas, 1 mm); no inclinan la sonda, como harían fuera de él
  await canvas(page).press('ArrowDown');
  await expect.poll(async () => (await pose(page)).z).toBeCloseTo(dragged.z - 5, 8);
  await canvas(page).press('Shift+ArrowDown');
  await expect.poll(async () => (await pose(page)).z).toBeCloseTo(dragged.z - 6, 8);
  await canvas(page).press('ArrowLeft');
  await expect.poll(async () => (await pose(page)).phi).toBeGreaterThan(dragged.phi + 0.02);
  expect(await pose(page)).toMatchObject({ rock: 0, tilt: 0 });

  // la esfera del giro, con el teclado y con el puntero: gira como la aguja (a favor del reloj, giro positivo) y para en transversal
  const dial = nav.getByRole('slider', { name: /giro/i });
  const yaw0 = (await pose(page)).yaw;
  await dial.press('ArrowRight');
  await expect.poll(async () => (await pose(page)).yaw - yaw0).toBeGreaterThan(0.05);
  await dial.press('Home');
  await expect.poll(async () => (await pose(page)).yaw).toBe(0);
  const face = (await dial.boundingBox())!;
  const [dx, dy] = [face.x + face.width / 2, face.y + face.height / 2];
  await page.mouse.move(dx, dy - 14);
  await page.mouse.down();
  await page.mouse.move(dx + 15, dy + 1, { steps: 3 });
  await page.mouse.up();
  await expect.poll(async () => (await pose(page)).yaw).toBeCloseTo(Math.PI / 2, 6);
  await expect(nav.locator('.tx-dial-needle')).toHaveAttribute('transform', 'rotate(90.0)');
  // un toque va a longitudinal y otro, al transversal de siempre: el marcador, a la izquierda de quien mira
  await tap(page, dx, dy);
  await expect.poll(async () => (await pose(page)).yaw).toBe(0);
  await tap(page, dx, dy);
  await expect.poll(async () => (await pose(page)).yaw).toBeCloseTo(-Math.PI / 2, 6);

  // ajuste fino, plegado
  await expect(nav.locator('.tx-fine')).toBeHidden();
  await nav.locator('[data-action=fine]').click();
  const beforeFine = await pose(page);
  await nav.getByRole('button', { name: 'En sentido craneal', exact: true }).click();
  await expect.poll(async () => (await pose(page)).z).toBeCloseTo(beforeFine.z + 5, 8);
  await nav.locator('[data-adjust=rock]').press('ArrowRight');
  await expect.poll(async () => (await pose(page)).rock).toBeGreaterThan(0.01);
  await nav.locator('[data-adjust=lift]').press('ArrowRight');
  await expect.poll(async () => (await pose(page)).lift).toBeLessThan(0);

  // congelada: ni el toque, ni el arrastre, ni las flechas la mueven, y se dice por qué; la cámara sigue libre
  await page.locator('#freeze').click();
  await expect(page.locator('#live-chip')).toHaveText('Congelada');
  await expect(nav.getByRole('button', { name: 'En sentido craneal', exact: true })).toBeDisabled();
  await expect(nav.locator('[data-adjust=rock]')).toBeDisabled();
  await nav.locator('[data-action=fine]').click();
  const frozen = await pose(page);
  const frozenTime = await page.evaluate(() => window.__lusTest!.sim().physiology.clock.t);
  await view(page, 'front');
  const front = await canvas(page).screenshot();
  await view(page, 'back');
  expect((await canvas(page).screenshot()).equals(front), 'cambiar la cámara redibuja el modelo con la imagen congelada').toBe(false);
  await view(page, 'front');
  [x, y] = await contact(page);
  for (const act of [
    () => tap(page, x + 40, y + 70),
    () => dragProbe(page, 30, 20),
    () => canvas(page).press('ArrowUp'),
    () => page.locator('.zone', { hasText: 'I4' }).click(),
  ]) {
    await act();
    await expect(notice(page)).toHaveText('Imagen congelada: reanuda para mover la sonda');
    await settle(page);
    expect(await pose(page)).toEqual(frozen);
    await expect(notice(page)).toBeHidden({ timeout: 10_000 });
  }
  expect(await page.evaluate(() => window.__lusTest!.sim().physiology.clock.t)).toBe(frozenTime);
  await page.locator('#freeze').click();
  await expect(page.locator('#live-chip')).toHaveText('En vivo');
  // al reanudar va a la zona que se pidió congelada, y las flechas vuelven a moverla desde ahí
  await expect(nav.locator('.tx-foot strong')).toHaveText('I4 · lateral basal');
  await settle(page);
  const resumed = await pose(page);
  expect(resumed).not.toEqual(frozen);
  await canvas(page).press('ArrowUp');
  await expect.poll(async () => (await pose(page)).z).toBeCloseTo(resumed.z + 5, 8);
  expect(errors).toEqual([]);
});

test('navegador 3D: las zonas del protocolo, su rótulo y el viaje a cada una (decisión 57)', async ({ page }) => {
  test.setTimeout(patience(240_000));
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await boot(page);
  const nav = navigator(page);
  const active = nav.locator('.tx-tag[data-state=active]');
  for (const [code, title] of [
    ['D4', 'D4 · lateral basal'],
    ['I3', 'I3 · lateral superior'],
    ['D1', 'D1 · anterior superior'],
  ] as const) {
    await page.locator('.zone', { hasText: code }).click();
    await expect(nav.locator('.tx-foot strong')).toHaveText(title);
    await settle(page);
    await expect(active).toHaveText(code);
    await expect(nav.locator('.tx-detail')).toContainText(/Contacto (completo|parcial)/);
    // la cámara la acompaña: el contacto queda a la vista, dentro del lienzo
    const box = (await canvas(page).boundingBox())!;
    const [x, y] = await contact(page);
    expect(x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height, code).toBe(true);
    // los rótulos no se pisan
    const boxes = await nav
      .locator('.tx-tag:visible')
      .evaluateAll((tags) => tags.map((t) => t.getBoundingClientRect().toJSON() as DOMRect));
    expect(boxes.length).toBeGreaterThan(2);
    boxes.forEach((a, i) =>
      boxes.slice(i + 1).forEach((b) => {
        expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, code).toBe(true);
      }),
    );
  }
  // una zona posterior sienta al paciente y se mira de espaldas
  await page.locator('.zone', { hasText: 'D5' }).click();
  await expect(nav.locator('.tx-foot strong')).toHaveText('D5 · posterior superior');
  await settle(page);
  await expect(nav.locator('[data-view=back]')).toHaveAttribute('aria-pressed', 'true');
  await expect(nav.locator('.tx-detail')).not.toContainText('hueso');
  // sin esperar a que llegue: lo que cambie otra mano por el camino se respeta, y medir encuentra la sonda en la zona pedida
  const trip = await page.evaluate(() => {
    const sim = () => window.__lusTest!.sim();
    const press = (e: Element) => {
      e.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      (e as HTMLElement).click();
    };
    const from = { ...sim().pose };
    press([...document.querySelectorAll('.zone')].find((z) => z.textContent.includes('I4'))!);
    const started = { ...sim().pose };
    sim().setPose({ ...sim().pose, lift: 2 });
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    return { from, started, arrived: { ...sim().pose } };
  });
  expect(trip.started).toEqual(trip.from);
  await expect(nav.locator('.tx-foot strong')).toHaveText('I4 · lateral basal');
  await settle(page);
  expect(await pose(page)).toEqual(trip.arrived);
  expect(trip.arrived.lift).toBe(2);
  const painted = await canvas(page).screenshot();
  await layer(page, 'zones', false);
  await expect(nav.locator('.tx-tag:visible')).toHaveCount(0);
  expect((await canvas(page).screenshot()).equals(painted)).toBe(false);
  await layer(page, 'zones');
  await expect(nav.locator('.tx-tag:visible').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('navegador 3D: al medir, la vista se queda con la sonda; va a la zona siguiente cuando se pide, y a la de otro paciente', async ({
  page,
}) => {
  test.setTimeout(patience(300_000));
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await boot(page);
  const nav = navigator(page);
  const measure = page.locator('#measure');
  await page.locator('.zone', { hasText: 'D6' }).click();
  await expect(measure).toHaveText('Medir zona D6');
  await settle(page);
  const before = await stats(page);
  await measure.click();
  await expect(page.locator('#reading')).toContainText('D6 · ', { timeout: MEASURED_MS });
  await expect(page.locator('.zone[data-next]')).toHaveText(/^I1/);
  await settle(page);
  // la siguiente, I1, está delante: la cámara sigue detrás, con la sonda a la vista
  const after = await stats(page);
  expect(after.cameraPosition).toBe(before.cameraPosition);
  expect(after.contact).toBe(before.contact);
  await contact(page);
  await expect(nav.locator('[data-view=back]')).toHaveAttribute('aria-pressed', 'true');
  await expect(nav.locator('.tx-tag[data-state=active]')).toHaveText(/^D6/);
  // la propuesta que sí está a la vista se resalta en el cuerpo
  await page.locator('.zone', { hasText: 'D5' }).click();
  await expect(measure).toHaveText('Medir zona D5');
  await settle(page);
  await page.locator('.zone', { hasText: 'D4' }).click();
  await expect(measure).toHaveText('Medir zona D4');
  await settle(page);
  await measure.click();
  await expect(page.locator('#reading')).toContainText('D4 · ', { timeout: MEASURED_MS });
  await contact(page);
  // «Ir a…» lleva la sonda y la cámara
  await page.locator('#reading').getByRole('button', { name: 'Ir a D5' }).click();
  await expect(measure).toHaveText('Medir zona D5');
  await settle(page);
  await contact(page);
  await expect(nav.locator('[data-view=back]')).toHaveAttribute('aria-pressed', 'true');
  await measure.click();
  await expect(page.locator('#reading')).toContainText('D5 · ', { timeout: MEASURED_MS });
  // otro paciente empieza con la sonda delante: la vista vuelve con ella
  await page.locator('#patient-button').click();
  await page.getByRole('option', { name: /Paciente 3/ }).click();
  await page.getByRole('button', { name: 'Explorar' }).click({ timeout: 60_000 });
  await expect(measure).toHaveText('Medir zona D1');
  await settle(page);
  await contact(page);
  await expect(nav.locator('[data-view=front]')).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('navegador 3D: reintentar tras fallar la creación de WebGL2 conserva la exploración', async ({ page }) => {
  test.setTimeout(patience(240_000));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(() => {
    // Three.js vuelve a pedir el contexto sin atributos. Denegar ambos intentos, solo en el primer lienzo torácico.
    let denied: HTMLCanvasElement | undefined;
    HTMLCanvasElement.prototype.getContext = new Proxy(Reflect.get(HTMLCanvasElement.prototype, 'getContext'), {
      apply(target, canvas: HTMLCanvasElement, args: unknown[]) {
        if (args[0] === 'webgl2' && canvas.classList.contains('thorax-canvas') && (denied ??= canvas) === canvas) return null;
        return Reflect.apply(target, canvas, args) as unknown;
      },
    });
  });
  const errors = await start(page);
  const nav = navigator(page);
  await expect(nav).toHaveAttribute('data-ready', 'error', { timeout: 60_000 });
  await expect(nav.getByRole('status')).toContainText('El tórax 3D no está disponible');
  const retry = nav.getByRole('button', { name: 'Reintentar 3D' });
  await expect(retry).toBeVisible();
  expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  await page.locator('#route').selectOption('Examen', { timeout: 120000 });
  await expect(page.locator('.zone')).toHaveCount(12, { timeout: 60_000 });
  const renderer = await page.evaluateHandle(() => window.__lusTest!.sim().renderer);
  try {
    await page.locator('.zone', { hasText: 'I4' }).click();
    await expect(page.locator('#measure')).toHaveText('Medir zona I4');
    const there = await pose(page);
    await page.locator('#measure').click();
    await expect(page.locator('#exam-progress')).toHaveText('1 de 12 zonas', { timeout: patience(90_000) });
    await expect
      .poll(() => page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.pose.phi), {
        timeout: patience(30_000),
      })
      .toBe(there.phi);
    await page.locator('#freeze').click();
    await expect(page.locator('#live-chip')).toHaveText('Congelada');
    const before = await page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.sample.t);
    await expect(nav).toHaveAttribute('data-ready', 'error');
    await retry.press('Enter');
    await expect(nav).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    await expect(canvas(page)).toHaveCount(1);
    await expect(canvas(page)).toBeFocused();
    await expect(page.locator('#exam-progress')).toHaveText('1 de 12 zonas');
    await expect(page.locator('#live-chip')).toHaveText('Congelada');
    expect(await renderer.evaluate((r) => window.__lusTest!.sim().renderer === r && !r.gl.isContextLost())).toBe(true);
    expect(await page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.sample.t)).toBe(before);
    expect(await pose(page)).toEqual(there);
    await expect.poll(() => contrast(page)).toBeGreaterThan(60);
    expect(errors).toEqual([
      expect.stringMatching(/^console: THREE\.WebGLRenderer: .*Error creating WebGL context/),
      expect.stringMatching(/^console: \[ui\] THREE\.WebGLRenderer: Error creating WebGL context/),
    ]);
  } finally {
    await renderer.dispose();
  }
});

/**
 * El tórax que no puede llevar la sonda: su cuerpo aún no ha llegado, perdió el contexto o falló al dibujar. Tocar una zona la lleva igual, y
 * no espera a «Medir zona» para llegar.
 */
for (const how of ['cargando', 'sin contexto', 'averiado'] as const)
  test(`navegador 3D ${how}: tocar una zona lleva la sonda igual`, async ({ page }) => {
    test.setTimeout(patience(240_000));
    await page.setViewportSize({ width: 1440, height: 900 });
    let arrive: () => void = () => undefined;
    if (how === 'cargando') {
      const later = new Promise<void>((resolve) => (arrive = resolve));
      await page.route(/torax[^/]*\.bin/, async (route) => {
        await later;
        await route.continue();
      });
      await page.goto('/?e2e=1&corazon=0');
      await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 120_000 }).toBe('object');
      await page.locator('#route').selectOption('Examen', { timeout: 120000 });
      await expect(page.locator('.zone')).toHaveCount(12, { timeout: 60_000 });
      await expect(navigator(page)).toHaveAttribute('data-ready', 'loading');
    } else await boot(page);
    const measure = page.locator('#measure');
    const tap = (code: string) => page.locator('.zone', { hasText: code }).click();
    const lose = () =>
      page.evaluate(() => {
        const gl = document.querySelector<HTMLCanvasElement>('#thorax-navigator canvas')!.getContext('webgl2')!;
        gl.getExtension('WEBGL_lose_context')!.loseContext();
      });
    if (how === 'sin contexto') {
      await lose();
      await expect(navigator(page)).toHaveAttribute('data-ready', 'lost');
    }
    if (how === 'averiado') {
      await page.evaluate(() => {
        const gl = document.querySelector<HTMLCanvasElement>('#thorax-navigator canvas')!.getContext('webgl2')!;
        gl.useProgram = () => {
          throw new Error('prueba: fallo al dibujar');
        };
      });
      await canvas(page).press('+');
      await expect(navigator(page)).toHaveAttribute('data-ready', 'error');
      await expect(page.locator('.tx-status')).toContainText('Mueve la sonda desde la imagen, las zonas y Ajustes');
    }
    // solo se mira: ningún otro mando la empuja
    const before = await pose(page);
    await tap('I4');
    await expect(measure).toHaveText('Medir zona I4');
    const there = await pose(page);
    expect(Math.abs(there.phi - before.phi)).toBeGreaterThan(1);
    if (how !== 'cargando') {
      // La GPU no restaura el contexto por sí sola en este caso. También se debe poder reemplazar un lienzo averiado.
      const retry = navigator(page).getByRole('button', { name: 'Reintentar' });
      await expect(retry).toBeVisible();
      expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(40);
      await retry.click();
      await expect(navigator(page)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
      await expect(canvas(page)).toHaveCount(1);
      expect(await pose(page)).toEqual(there);
      return;
    }
    // al llegar el cuerpo, la sonda sigue donde se la dejó
    arrive();
    await expect(navigator(page)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    await settle(page);
    expect(await pose(page)).toEqual(there);
    // y si el tórax se cae a mitad de camino, la sonda acaba donde iba
    await tap('D2');
    await lose();
    await expect(measure).toHaveText('Medir zona D2');
  });

test('navegador 3D (decisión 33): la espalda se explora sentado, cruzando la línea media', async ({ page }) => {
  // 6 min: en el CI tardó 3,6–3,7 min en main (con 4 de plazo) y 3,8–4,0+ con el hígado y el bazo (decisión 37, cada cuadro
  // ≈ 20 % más caro en SwiftShader).
  test.setTimeout(patience(360_000));
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await boot(page);
  const nav = navigator(page);
  const posture = nav.locator('[data-action=posture]');
  // en supino, la espalda no se alcanza: la sonda se queda y el aviso dice cómo llegar
  await view(page, 'back');
  const supine = await pose(page);
  const box = (await canvas(page).boundingBox())!;
  await tap(page, box.x + box.width * 0.4, box.y + box.height * 0.45);
  await expect(notice(page)).toHaveText('La región posterior requiere al paciente sentado');
  await settle(page);
  expect(await pose(page)).toEqual(supine);

  // sentado desde el propio navegador: no cambia la pose anterior ni abre los ajustes
  await expect(posture).toContainText('Supino');
  await posture.click();
  await expect(posture).toContainText('Sentado');
  await expect(page.locator('#acquisition-settings')).toBeHidden();
  expect(await pose(page)).toEqual(supine);
  expect(await page.evaluate(() => window.__lusTest!.sim().patient.position)).toBe('sitting');
  const target: [number, number] = [box.x + box.width * 0.38, box.y + box.height * 0.5];
  await tap(page, ...target);
  await expect.poll(async () => Math.sin((await pose(page)).phi)).toBeLessThan(-0.5);
  await settle(page);
  // de un lado de la columna al otro, arrastrando
  await view(page, 'back');
  const first = await pose(page);
  const to = await dragProbe(page, box.width * 0.24, 0, 8);
  await expectContact(page, to, 'también por la espalda sigue al puntero');
  const last = await pose(page);
  expect(Math.sin(last.phi), JSON.stringify(last)).toBeLessThan(-0.5);
  expect(Math.sign(Math.cos(last.phi)), JSON.stringify({ first, last })).toBe(-Math.sign(Math.cos(first.phi)));
  await expect(nav.locator('.tx-foot strong')).toHaveText(/posterior/);

  // hacia la silueta, la cámara la acompaña; con el dedo quieto, la sonda se para: ni da la vuelta al cuerpo ni sigue girando sola
  const [gx, gy] = await contact(page);
  await page.mouse.move(gx, gy);
  await page.mouse.down();
  await page.mouse.move(box.x + 6, gy, { steps: 10 });
  await settle(page);
  const held = await pose(page);
  await page.waitForTimeout(800);
  expect(await pose(page), 'con el dedo quieto, la sonda también').toEqual(held);
  await page.mouse.up();
  await settle(page);
  expect(await pose(page)).toEqual(held);
  expect(await page.evaluate(() => document.querySelector('.thorax-canvas')!.hasAttribute('data-gesture'))).toBe(false);
  await page.locator('.zone', { hasText: 'D6' }).click();
  await expect(nav.locator('.tx-foot strong')).toHaveText('D6 · posterior basal');
  await settle(page);
  const kept = await pose(page);

  // «Restablecer paciente» conserva la posición y la sonda en la espalda
  await page.locator('#settings-toggle').click();
  await page.getByRole('button', { name: 'Restablecer paciente', exact: true }).click();
  await expect(page.locator('#acquisition-settings').getByRole('button', { name: 'Sentado', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Cerrar ajustes' }).click();
  expect(await page.evaluate(() => window.__lusTest!.sim().patient.position)).toBe('sitting');
  expect((await pose(page)).phi).toBeCloseTo(kept.phi, 8);

  // volver a acostarlo deja la sonda en el borde de la cama, no en la espalda
  await posture.click();
  await expect(posture).toContainText('Supino');
  await expect.poll(async () => Math.sin((await pose(page)).phi)).toBeCloseTo(Math.sin(1.2 * Math.PI), 8);
  expect(errors).toEqual([]);
});

test('navegador 3D: con «reducir movimiento», la sonda y la cámara llegan de golpe', async ({ page }) => {
  test.setTimeout(patience(240_000));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await boot(page);
  await view(page, 'front');
  const [x, y] = await contact(page);
  await page.evaluate(() => {
    const node = document.querySelector<HTMLElement>('#thorax-navigator')!;
    const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
    new MutationObserver(() => seen.push(node.dataset.moving!)).observe(node, { attributes: true, attributeFilter: ['data-moving'] });
  });
  await tap(page, x + 30, y + 60);
  await expectContact(page, [x + 30, y + 60], 'llega');
  await navigator(page).locator('[data-action=views]').click();
  await navigator(page).locator('[data-view=right]').click();
  await twoFrames(page);
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen.includes('true'))).toBe(false);
  expect(errors).toEqual([]);
});

test('navegador 3D: adquisición con contexto perdido y recuperación, con inyección en pausa', async ({ page }) => {
  test.setTimeout(patience(240_000));
  const errors = await boot(page);
  const nav = navigator(page);
  // Como en el humo de WebGL, se preparan las inyecciones de pérdida/restauración y capturas en pausa.
  // En CI con SwiftShader, la evaluación posterior a la captura en vivo agotó el plazo; no se conoce
  // el punto interno del bloqueo. Se comprueba adquisición durante la pérdida, no su inyección en vivo.
  await page.locator('#freeze').click();
  await expect(page.locator('#live-chip')).toHaveText('Congelada');
  await twoFrames(page);
  const extension = await page.locator('.thorax-canvas').evaluateHandle((element) => {
    const gl = (element as HTMLCanvasElement).getContext('webgl2');
    if (!gl) throw new Error('El navegador listo no tiene contexto WebGL2');
    return gl.getExtension('WEBGL_lose_context');
  });
  const supported = await extension.evaluate((ext) => ext !== null);
  if (!supported) await extension.dispose();
  test.skip(!supported, 'Este navegador no ofrece WEBGL_lose_context; los demás flujos 3D se prueban igualmente.');
  const ultrasoundRenderer = await page.evaluateHandle(() => window.__lusTest!.sim().renderer);
  const before = await page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.sample.t);
  await test.step('Captura 3D antes de perder el contexto', async () => {
    expect(await contrast(page)).toBeGreaterThan(60);
  });
  try {
    // Solo se provoca la pérdida del canvas 3D; la imagen #gl conserva su contexto y su renderizador.
    await canvas(page).focus();
    await test.step('Solicitar pérdida del contexto 3D en pausa', () => extension.evaluate((ext) => ext!.loseContext()));
    await expect(nav).toHaveAttribute('data-ready', 'lost', { timeout: 30_000 });
    await expect(nav.locator('.tx-status')).toContainText('La imagen ecográfica sigue');
    await expect(nav.getByRole('button', { name: 'Reintentar' })).toBeFocused();
    await expect(page.locator('#live-chip')).toHaveText('Congelada');
    expect(await page.locator('#gl').evaluate((element) => (element as HTMLCanvasElement).getContext('webgl2')!.isContextLost())).toBe(
      false,
    );
    expect(await ultrasoundRenderer.evaluate((renderer) => window.__lusTest!.sim().renderer === renderer)).toBe(true);
    expect(await page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.sample.t)).toBe(before);

    await page.locator('#freeze').click();
    await expect(page.locator('#live-chip')).toHaveText('En vivo');
    await expect(nav).toHaveAttribute('data-ready', 'lost');
    const duringLoss = await page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.sample.t);
    await expect
      .poll(() => page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.sample.t), { timeout: 60_000 })
      .toBeGreaterThan(duringLoss);
    await expect(nav).toHaveAttribute('data-ready', 'lost');
    expect(
      await ultrasoundRenderer.evaluate((renderer) => ({
        same: window.__lusTest!.sim().renderer === renderer,
        lost: (document.getElementById('gl') as HTMLCanvasElement).getContext('webgl2')!.isContextLost(),
      })),
    ).toEqual({ same: true, lost: false });

    await page.locator('#freeze').click();
    await expect(page.locator('#live-chip')).toHaveText('Congelada');
    await twoFrames(page);
    await nav.getByRole('button', { name: 'Reintentar' }).focus();
    await test.step('Solicitar restauración del contexto 3D en pausa', () => extension.evaluate((ext) => ext!.restoreContext()));
    await expect(nav).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    await twoFrames(page);
    await expect(canvas(page)).toBeFocused();
    await test.step('Captura 3D después de restaurar el contexto', async () => {
      expect(await contrast(page), 'el contexto restaurado debe volver a dibujar el tórax').toBeGreaterThan(60);
    });
    expect(await ultrasoundRenderer.evaluate((renderer) => window.__lusTest!.sim().renderer === renderer)).toBe(true);
    await page.locator('#freeze').click();
    await expect(page.locator('#live-chip')).toHaveText('En vivo');
    const restored = await page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.sample.t);
    await expect
      .poll(() => page.evaluate(() => window.__lusTest!.sim().displayedAcquisition.sample.t), { timeout: 60_000 })
      .toBeGreaterThan(restored);
    expect(
      await ultrasoundRenderer.evaluate((renderer) => ({
        same: window.__lusTest!.sim().renderer === renderer,
        lost: (document.getElementById('gl') as HTMLCanvasElement).getContext('webgl2')!.isContextLost(),
      })),
    ).toEqual({ same: true, lost: false });
    await expect(nav.locator('.tx-status')).toBeHidden();
    await view(page, 'front');
    const [x, y] = await contact(page);
    await tap(page, x + 25, y + 40);
    await expectContact(page, [x + 25, y + 40], 'restaurado, responde igual');
    expect(errors).toEqual([expect.stringMatching(/^console: \[ui\] .*Se perdió el contexto WebGL del tórax 3D/)]);
  } finally {
    await extension.dispose();
    await ultrasoundRenderer.dispose();
  }
});
