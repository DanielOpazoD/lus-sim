import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { patience } from './support/software';

interface ReviewExport {
  synthetic: boolean;
  containsRawSignal: boolean;
  acquisition: unknown;
  bmode: { depthMm: number };
  image: {
    png: string;
    widthPx: number;
    heightPx: number;
    sector: { apexXPx: number; apexYPx: number; mmPerPx: number; thetaPositive: string; origin: string };
  };
  transducer: { curvatureRadius: number };
  measurement: { distanceMm: number } | null;
  axialComparison: { depthRatioBA: number; deltaMm: number } | null;
}

async function boot(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto('/?e2e=1&corazon=0');
  await expect(page).toHaveTitle(/LUS LAB/);
  await expect(page.locator('vite-error-overlay')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 120_000 }).toBe('object');
  await expect.poll(() => page.evaluate(() => window.__lusTest!.sim().renderer.cineCount), { timeout: 120_000 }).toBeGreaterThan(5);
  return errors;
}

async function freeze(page: Page): Promise<void> {
  await page.locator('#freeze').click();
  await expect(page.locator('#review-png')).toBeEnabled({ timeout: 60_000 });
}

/** Los datos del cuadro, en el cajón del docente. */
async function exportData(page: Page): Promise<ReviewExport> {
  await page.locator('#settings-toggle').click();
  await page.getByRole('button', { name: /^Docente/ }).click();
  await page.locator('#review-json').waitFor();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const download = page.waitForEvent('download');
  await page.locator('#review-json').click();
  const data = JSON.parse(await readFile(await (await download).path(), 'utf8')) as ReviewExport;
  expect(data.image.png).toMatch(/^data:image\/png;base64,/);
  const axis = await page.evaluate(async (png) => {
    const s = window.__lusTest!.sim();
    const { renderer: r, transducer: tr } = s;
    const expected = r.readDisplay();
    const image = new Image();
    image.src = png;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let different = 0;
    for (const [i, g] of expected.gray.entries()) {
      if (rgba[4 * i] !== g || rgba[4 * i + 1] !== g || rgba[4 * i + 2] !== g) different++;
    }
    return {
      end: r.beamToPixel(0, s.displayed.bmode.depthMm, tr),
      oblique: r.beamToPixel(tr.halfSector, 0, tr),
      width: r.canvas.width,
      height: r.canvas.height,
      different,
      signal: expected.gray.some((g) => g > 30),
      size: [canvas.width, canvas.height],
    };
  }, data.image.png);
  const { widthPx, heightPx, sector } = data.image;
  expect(axis.size).toEqual([axis.width, axis.height]);
  expect(axis.signal).toBe(true);
  expect(axis.different).toBe(0);
  expect([widthPx, heightPx]).toEqual([axis.width, axis.height]);
  expect(sector).toMatchObject({ thetaPositive: 'left', origin: 'top-left' });
  expect(sector.apexXPx).toBeCloseTo(axis.end.x, 6);
  expect(axis.oblique.x).toBeLessThan(sector.apexXPx);
  for (const [point, d] of [
    [axis.end, data.bmode.depthMm],
    [axis.oblique, 0],
  ] as const)
    expect(Math.hypot(point.x - sector.apexXPx, point.y - sector.apexYPx) * sector.mmPerPx - data.transducer.curvatureRadius).toBeCloseTo(
      d,
      6,
    );
  await page.getByRole('button', { name: 'Cerrar docente' }).click();
  return data;
}

async function mark(page: Page, touch: boolean, oblique = false): Promise<number> {
  await page.locator('#review-measure').click();
  await expect(page.locator('#review-help')).toContainText('Toca el punto A');
  const points = await page.evaluate((oblique) => {
    const s = window.__lusTest!.sim();
    const r = s.renderer;
    const box = document.getElementById('sector-wrap')!.getBoundingClientRect();
    const pixel = (depth: number) => {
      const p = r.beamToPixel(0, depth, s.transducer);
      return { x: box.left + (p.x / r.canvas.width) * box.width, y: box.top + (p.y / r.canvas.height) * box.height };
    };
    const a = pixel(20);
    const b = pixel(50);
    return {
      a: { x: Math.round(a.x), y: Math.round(a.y) },
      b: { x: Math.round(b.x) + (oblique ? 20 : 0), y: Math.round(b.y) },
      // La caja CSS admite fracciones. El lienzo redondea ancho y alto por separado.
      // La pareja axial de 30 mm calibra Y. Para X hay que corregir la relación de aspecto.
      ppmY: (b.y - a.y) / 30,
      aspect: box.width / r.canvas.width / (box.height / r.canvas.height),
    };
  }, oblique);
  for (const point of [points.a, points.b]) {
    if (touch) await page.touchscreen.tap(point.x, point.y);
    else await page.mouse.click(point.x, point.y);
  }
  const expected = Math.hypot((points.b.x - points.a.x) / points.aspect, points.b.y - points.a.y) / points.ppmY;
  await expect.poll(async () => Number(await page.locator('#review-value').getAttribute('data-mm'))).toBeCloseTo(expected, 5);
  return expected;
}

test('revisión B: medida, historial y exportación local coherentes sin cambiar la adquisición', async ({ page }, info) => {
  test.setTimeout(patience(240_000));
  const reviewRequests: string[] = [];
  page.on('request', (request) => {
    if (/\/frozenReview-.*\.js/.test(request.url())) reviewRequests.push(request.url());
  });
  const errors = await boot(page);
  expect(reviewRequests).toHaveLength(0);
  // Un ajuste posterior hace distintos los datos vivos y los del primer cuadro del cine.
  await page.locator('#image-toggle').click();
  await page.getByLabel('Ganancia', { exact: true }).press('ArrowRight');
  await page.keyboard.press('Escape');
  await page.locator('#mmode-toggle').click();
  await expect.poll(() => page.evaluate(() => window.__lusTest!.sim().renderer.mStrip.count), { timeout: 60_000 }).toBeGreaterThan(5);
  await freeze(page);
  expect(reviewRequests).toHaveLength(1);
  const before = await page.evaluate(() => {
    const s = window.__lusTest!.sim();
    return { acquisition: s.displayedAcquisition, bmode: s.displayed.bmode, clock: s.physiology.clock.t, pose: s.pose };
  });
  const host = (await page.locator('#sector-wrap').boundingBox())!;
  const bar = (await page.locator('#cine-bar').boundingBox())!;
  expect(bar.y).toBeGreaterThanOrEqual(host.y + host.height - 1);
  const expected = await mark(page, false, true);
  await page.screenshot({ path: info.outputPath('mmode-review-desktop.png') });
  const size = () =>
    page.locator('#gl').evaluate((c) => ({ width: (c as HTMLCanvasElement).width, height: (c as HTMLCanvasElement).height }));
  const dimensions = await size();
  const data = await exportData(page);
  // el cajón encoge la imagen; al cerrarlo vuelve a su tamaño, y con él se guarda
  await expect.poll(size).toEqual(dimensions);
  expect(data.synthetic).toBe(true);
  expect(data.containsRawSignal).toBe(false);
  expect(data.acquisition).toEqual(before.acquisition);
  expect(data.bmode).toEqual(before.bmode);
  expect(data.measurement).not.toBeNull();
  expect(data.axialComparison).toBeNull();
  if (!data.measurement) throw new Error('La exportación perdió el calibre confirmado');
  expect(data.measurement.distanceMm).toBeCloseTo(expected, 5);
  const pngDownload = page.waitForEvent('download');
  await page.locator('#review-png').click();
  const png = await pngDownload;
  const bytes = await readFile(await png.path());
  expect(bytes.subarray(1, 4).toString()).toBe('PNG');
  expect(bytes.readUInt32BE(16)).toBe(dimensions.width);
  expect(bytes.readUInt32BE(20)).toBe(dimensions.height + 100);
  // Señal debajo del encabezado, excluyendo los ejes: una imagen negra con texto no pasa.
  const signal = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + base64;
    await image.decode();
    const c = document.createElement('canvas');
    c.width = image.width;
    c.height = image.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(Math.floor(c.width * 0.4), 110, Math.floor(c.width * 0.2), c.height - 130).data;
    let visible = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 30 && pixels[i] === pixels[i + 1] && pixels[i] === pixels[i + 2]) visible++;
    return visible;
  }, bytes.toString('base64'));
  expect(signal).toBeGreaterThan(20);
  expect(await page.evaluate(() => ({ clock: window.__lusTest!.sim().physiology.clock.t, pose: window.__lusTest!.sim().pose }))).toEqual({
    clock: before.clock,
    pose: before.pose,
  });
  await page.locator('#cine').press('Home');
  await expect(page.locator('#review-value')).toHaveAttribute('data-mm', '');
  await expect(page.locator('#review-help')).toContainText('se borró');
  const historic = await page.evaluate(() => {
    const s = window.__lusTest!.sim();
    return { acquisition: s.displayedAcquisition, bmode: s.displayed.bmode, liveGain: s.bmode.gainDb };
  });
  expect(historic.bmode.gainDb).not.toBe(historic.liveGain);
  const historicalData = await exportData(page);
  expect(historicalData.acquisition).toEqual(historic.acquisition);
  expect(historicalData.bmode).toEqual(historic.bmode);
  expect(historicalData.measurement).toBeNull();
  expect(historicalData.axialComparison).toBeNull();
  expect(errors).toEqual([]);
});

test('«Distancia» desde la imagen en vivo, con el cine en marcha y arrastrando un extremo', async ({ page }) => {
  test.setTimeout(patience(240_000));
  const errors = await boot(page);
  // en vivo, congela y empieza a medir
  await mark(page, false);
  await expect(page.locator('#live-chip')).toHaveText('Congelada');
  const mm = async () => Number(await page.locator('#review-value').getAttribute('data-mm'));
  const from = await mm();
  // el extremo B, más abajo
  const b = await page.evaluate(() => {
    const s = window.__lusTest!.sim();
    const box = document.getElementById('sector-wrap')!.getBoundingClientRect();
    const p = s.renderer.beamToPixel(0, 50, s.transducer);
    return { x: box.left + (p.x / s.renderer.canvas.width) * box.width, y: box.top + (p.y / s.renderer.canvas.height) * box.height };
  });
  await page.mouse.move(b.x, b.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y + 60, { steps: 4 });
  await page.mouse.up();
  await expect.poll(mm).toBeGreaterThan(from + 3);

  // reproducir cambia de cuadro: la medida era del otro
  const play = page.locator('#cine-play');
  await play.click();
  await expect(play).toHaveAccessibleName('Pausar');
  const help = page.locator('#review-help');
  await expect(help).toContainText('se borró');
  // y se puede leer: el cine sigue pasando cuadros y el aviso no se va con el primero, pero tampoco se queda
  const shown = await page.locator('#cine').inputValue();
  await expect(page.locator('#cine')).not.toHaveValue(shown);
  await page.waitForTimeout(1500);
  await expect(help).toBeVisible();
  await expect(help).toContainText('se borró');
  await expect(help).toBeHidden();
  // y medir lo para, en el cuadro que se ve: antes seguía y se tragaba la pulsación
  await mark(page, false);
  await expect(play).toHaveAccessibleName('Reproducir');
  expect(await mm()).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('revisión táctil y teclado: geometría estable al rotar y sin mediciones sobre otro cuadro', async ({ browser }, info) => {
  test.setTimeout(patience(240_000));
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
  });
  const page = await context.newPage();
  try {
    const errors = await boot(page);
    await freeze(page);
    const expected = await mark(page, true);
    for (const [width, height] of [
      [720, 844],
      [320, 844],
      [300, 650],
      [260, 560],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      expect(Number(await page.locator('#review-value').getAttribute('data-mm'))).toBeCloseTo(expected, 5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      // mientras entra la tarjeta, el navegador da su alto con el redondeo de la animación
      await page.locator('#review-card').evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
      if (width <= 390) {
        const card = (await page.locator('#review-card').boundingBox())!;
        const sector = (await page.locator('#sector-wrap').boundingBox())!;
        expect(card.x + card.width).toBeLessThanOrEqual(sector.x + sector.width - 48);
        expect(card.height).toBeLessThanOrEqual(sector.height * 0.45);
      }
      for (const id of ['review-measure', 'review-png', 'review-b', 'review-clear']) {
        const box = (await page.locator(`#${id}`).boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
        expect(box.height).toBeGreaterThanOrEqual(40);
      }
    }
    await page.locator('#review-b').click();
    await expect(page.locator('#sector-wrap')).toBeFocused();
    const selected = await page.locator('#cine').inputValue();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    expect(await page.locator('#cine').inputValue()).toBe(selected);
    expect(Number(await page.locator('#review-value').getAttribute('data-mm'))).toBeGreaterThan(expected);
    await page.locator('.stage').screenshot({ path: info.outputPath('mmode-review-mobile.png') });
    await page.locator('#review-clear').click();
    await expect(page.locator('#review-measure')).toBeFocused();
    // Recorrido completo sin puntero: dos extremos confirmados por Enter.
    await page.locator('#review-measure').press('Enter');
    const depth = page.locator('#review-value');
    await expect(depth).toHaveAccessibleName('Profundidad del punto A');
    const initial = await page.evaluate(() => window.__lusTest!.sim().displayed.bmode.depthMm / 3);
    await expect(depth).toHaveText('A · ' + initial.toFixed(1).replace('.', ',') + ' mm');
    await page.keyboard.press('Enter');
    await expect(depth).toHaveAccessibleName('Profundidad del punto B');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Enter');
    expect(Number(await depth.getAttribute('data-mm'))).toBeGreaterThan(0);
    await page.locator('#review-clear').click();
    await page.locator('#review-measure').press('Enter');
    await page.keyboard.press('Enter');
    const axial = page.locator('#review-axial');
    await axial.press('Enter');
    await expect(axial).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#sector-wrap')).toBeFocused();
    const ratio = page.locator('#review-ratio');
    await expect(ratio).toHaveText('B/A 1,00');
    const was = await depth.textContent();
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(depth).toHaveText(was!);
    await page.keyboard.press('Enter');
    expect(Number(await depth.getAttribute('data-mm'))).toBeCloseTo(0, 8);
    await page.locator('#review-b').click();
    await expect(axial).toHaveAttribute('aria-pressed', 'false');
    await expect(ratio).toBeHidden();
    await axial.tap();
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Enter');
    expect(Number(await page.locator('#review-value').getAttribute('data-mm'))).toBeGreaterThan(0);
    await expect(depth).toHaveAccessibleName('Distancia entre A y B');
    const d = Number(await depth.getAttribute('data-mm'));
    const q = 1 + d / initial;
    await expect(ratio).toHaveText('B/A ' + q.toFixed(2).replace('.', ','));
    for (const [width, height] of [
      [300, 650],
      [260, 560],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(ratio).toBeVisible();
      await expect(page.locator('#settings-toggle')).toBeVisible();
      const controls = await page.locator('.bar button:visible,#cine').evaluateAll((nodes) =>
        nodes
          .map((n) => {
            const { x, right, width, height } = n.getBoundingClientRect();
            return { x, right, width, height };
          })
          .sort((a, b) => a.x - b.x),
      );
      expect(controls.length).toBeGreaterThanOrEqual(6);
      for (const [i, b] of controls.entries()) {
        expect(b.x).toBeGreaterThanOrEqual(i === 0 ? 0 : controls[i - 1].right);
        expect(b.right).toBeLessThanOrEqual(width);
        expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(40);
      }
      await expect
        .poll(() =>
          ratio.evaluate(
            (e) =>
              e.scrollWidth <= e.clientWidth &&
              e.getBoundingClientRect().right <= document.querySelector('#review-a')!.getBoundingClientRect().left,
          ),
        )
        .toBe(true);
      const card = await page.locator('#review-card').boundingBox();
      expect(card!.height).toBeLessThan((await page.locator('#sector-wrap').boundingBox())!.height / 2);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const exported = await exportData(page);
    expect(exported.axialComparison?.depthRatioBA).toBeCloseTo(q, 6);
    expect(exported.axialComparison?.deltaMm).toBeCloseTo(d, 6);
    await page.locator('#freeze').click();
    await expect(page.locator('#review-card')).toBeHidden();
    await freeze(page);
    await expect(page.locator('#review-value')).toHaveAttribute('data-mm', '');
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
