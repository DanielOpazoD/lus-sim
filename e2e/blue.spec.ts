import { expect, test, type Page } from '@playwright/test';
import { GPU, MEASURED_MS, patience, withoutImage } from './support/software';

/**
 * El protocolo BLUE (decisión 81) de punta a punta, con la imagen y el detector de verdad: el panel lleva de un punto al siguiente, cada
 * «Medir» lee el clip bajo la sonda y el árbol acaba en la causa de cada paciente. Las reglas, en `src/validation/blue.test.ts`.
 */
async function open(page: Page, n: number, size = { width: 1440, height: 900 }): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  await page.setViewportSize(size);
  await page.goto('/?e2e=1&corazon=0');
  await expect(page.locator('#thorax-navigator')).toHaveAttribute('data-ready', 'true', { timeout: 120_000 });
  await page.locator('#route').selectOption('Examen', { timeout: 120000 });
  await expect(page.locator('.zone')).toHaveCount(12, { timeout: 60_000 });
  if (n > 1) {
    await page.locator('#patient-button').click();
    await page.getByRole('option', { name: new RegExp(`Paciente ${n}`) }).click();
    await page.getByRole('dialog', { name: 'Historia' }).getByRole('button', { name: 'Explorar' }).click({ timeout: 60_000 });
  }
  return errors;
}
const panel = (page: Page) => page.getByRole('dialog', { name: 'Protocolo BLUE' });
const primary = (page: Page) => panel(page).locator('.sheet-foot .pri');

/** Pulsa siempre el botón lleno hasta que el árbol acaba, o hasta que baste con lo pedido; devuelve lo que pidió cada vez. */
async function follow(page: Page, enough: (asked: readonly string[]) => boolean = () => false): Promise<string[]> {
  const asked: string[] = [];
  for (let k = 0; k < 40; k++) {
    await expect(primary(page)).not.toHaveAttribute('aria-busy', 'true', { timeout: MEASURED_MS });
    const label = (await primary(page).innerText()).trim();
    if (label === 'Concluir' || enough(asked)) return asked;
    if (['Revalorar', 'Medir otra vez'].includes(label) && (await panel(page).locator('.blue-now[data-done]').count())) return asked;
    asked.push(label);
    await primary(page).click();
    if (label.startsWith('Medir')) await expect(primary(page)).not.toHaveText(label, { timeout: MEASURED_MS });
    else await expect(primary(page)).toHaveText(/^Medir|Concluir/, { timeout: 60_000 });
  }
  throw new Error(`el árbol no acaba: ${asked.join(' → ')}`);
}

for (const [n, cause, profile, points] of [
  [1, 'EPOC o asma', 'Perfil A sin PLAPS', [8]],
  [2, 'Edema pulmonar hemodinámico', 'Perfil B', [4]],
  [3, 'Neumonía', 'Perfil A con PLAPS', [5]],
  // el BLUE no distingue la fibrosis: su pleura irregular lo lleva a neumonía, y lo avisa
  [4, 'Neumonía', 'Perfil C', [4]],
  // el punto pulmonar se mueve al respirar: si al medir el punto inferior no está en la imagen, se busca hacia la axila
  [5, 'Neumotórax derecho', 'Perfil A′ con punto pulmonar', [4, 5]],
  // en el primer PLAPS el líquido solo asoma al final de la espiración: el clip es de una respiración entera, y lo coge
  [6, 'Neumonía', 'Perfil A con PLAPS', [5]],
  // las pleuras pegadas del SDRA: líneas B sin deslizamiento en los cuatro puntos de delante
  [7, 'Neumonía', 'Perfil B′', [4]],
] as const)
  test(
    n === 2
      ? 'paciente 2: el BLUE exige deslizamiento para atribuir edema'
      : `paciente ${n}: el BLUE distingue «${profile}» de la orientación clínica`,
    async ({ page }) => {
      test.setTimeout(patience(480_000));
      const errors = await open(page, n);
      await page.locator('#blue-toggle').click();
      await expect(panel(page)).toBeVisible();
      const asked: string[] = [];
      if (n === 2) {
        // En el trayecto al siguiente punto se leen tanto la dirección como la profundidad.
        asked.push(...(await follow(page, (steps) => steps.some((label) => label.startsWith('Medir')))));
        await withoutImage(page, async () => {
          for (const [width, height] of [
            [1280, 720],
            [1024, 768],
          ]) {
            await page.setViewportSize({ width, height });
            const info = page.locator('.tx-where');
            await expect(info.locator('.tx-place')).toContainText('Hacia');
            await expect(info.locator('.tx-detail')).toBeVisible();
            expect(
              await info
                .locator('> *')
                .evaluateAll((lines) =>
                  lines.every((line) => line.scrollWidth <= line.clientWidth + 1 && line.scrollHeight <= line.clientHeight + 1),
                ),
            ).toBe(true);
          }
          await page.setViewportSize({ width: 1440, height: 900 });
        });
      }
      asked.push(...(await follow(page)));
      // Decisión 134. Comprobar el dato del mapa antes de contrastar la conclusión. Un punto B? no es un perfil B.
      const uncertain = panel(page).locator('.blue-point[aria-label*="deslizamiento no valorable"]');
      if (n === 2) {
        for (const side of ['right', 'left']) {
          const anterior = panel(page)
            .locator(`.blue-point[data-point^="${side}-"] b`)
            .filter({ hasText: /^B\??$/ });
          await expect(anterior.first()).toBeVisible();
        }
      }
      if (n === 2 && (await uncertain.count())) {
        await expect(uncertain.first().locator('b')).toHaveText('B?');
        await expect(panel(page).locator('.blue-now strong')).toHaveText('Deslizamiento no valorable');
        await expect(panel(page).locator('.blue-now')).not.toContainText('%');
        await expect(panel(page).locator('.blue-route li')).toHaveCount(1);
        await expect(panel(page).locator('.blue-route li')).toHaveClass('current');
        if ((await primary(page).innerText()) === 'Revalorar') await primary(page).press('Enter');
        await expect(primary(page)).toHaveText('Medir otra vez');
        await expect(uncertain.first()).toHaveAttribute('aria-current', 'location');
        // Un intento ilegible debe explicarse y conservar el punto previo, sin modificar los restantes.
        const marks = panel(page).locator('.blue-point b');
        const before = await marks.allTextContents();
        await page.evaluate(() => {
          const s = window.__lusTest!.sim();
          s.equipment = { ...s.equipment, bmode: { ...s.equipment.bmode, gainDb: -60 } };
        });
        await primary(page).press('Enter');
        await expect(panel(page).locator('.blue-now strong')).toHaveText('Ganancia insuficiente', { timeout: MEASURED_MS });
        await expect(marks).toHaveText(before);
        await panel(page).getByRole('button', { name: 'Esquema' }).click();
        await expect(panel(page).locator('[data-node=sliding][data-state=now]')).toHaveCount(1);
        await expect(panel(page).locator('[data-node][data-state=on]')).toHaveCount(0);
      } else {
        const now = panel(page).locator('.blue-now');
        await expect(now.locator('strong')).toHaveText(profile);
        await expect(now).toContainText(new RegExp('En insuficiencia respiratoria aguda, el BLUE orienta a ' + cause, 'i'));
        await expect(now).toContainText('Estudio original en UCI');
        if (n === 1 || n === 3 || n === 6) await expect(now).toContainText('No se ha explorado el sistema venoso');
        if (n === 1) await expect(now).toContainText('compatible con un pulmón normal');
        if (n === 4) await expect(now).toContainText('La fibrosis pulmonar también');
        if (n === 7) {
          await expect(now).toContainText('SDRA');
          for (const side of ['derecho', 'izquierdo']) {
            const marks = panel(page).locator(`.blue-point[aria-label*="${side}"] b`).filter({ hasText: 'B′' });
            await expect(marks.first()).toBeVisible();
          }
        }
        if (cause === 'Neumonía') await expect(now).toContainText('perfiles de neumonía en conjunto');
        // El esquema completo y la secuencia breve proceden de la misma rama, incluso cuando varias llevan a neumonía.
        const end = panel(page).locator('.blue-route li').last();
        const result = await end.innerText();
        if (n === 4) await expect(panel(page).locator('.blue-route')).not.toContainText('Sí ·');
        await panel(page).getByRole('button', { name: 'Esquema' }).click();
        await expect(panel(page).locator('.blue-pair b[data-state=on]').last()).toHaveText(result);
        if (cause === 'Neumonía') {
          const hit = panel(page).locator('[data-node=pneumonia][data-state=on]');
          await expect(hit).toHaveCount(1);
          await expect(hit).toHaveAttribute('data-from', n === 7 ? 'profileStillB' : n === 4 ? 'profileMixed' : 'plaps');
          if (n === 7) {
            await expect(panel(page).locator('[data-node=profileStillB][data-state=on]')).toContainText('Patrón B bilateral');
            await expect(panel(page).locator('.blue-tree')).toContainText('líneas B aisladas');
          }
        }
      }
      // puntos distintos: un clip que no se deja leer se repite, y no es otro punto
      expect(points, asked.join(' → ')).toContain(new Set(asked.filter((a) => a.startsWith('Medir'))).size);
      // lo medido cuenta también para las 12 zonas
      await page.keyboard.press('Escape');
      await expect(panel(page)).toBeHidden();
      await expect(page.locator('#exam-progress')).not.toHaveText('0 de 12 zonas');
      if (n === 1) {
        // Reutiliza los seis puntos ya medidos. La cancelación los conserva y la confirmación reinicia ambos registros.
        const blue = page.locator('#blue-toggle');
        const marks = panel(page).locator('.blue-point b');
        const conclusion = page.getByRole('dialog', { name: 'Conclusión' });
        const repeat = conclusion.getByRole('button', { name: 'Repetir examen' });
        await blue.click();
        await expect(marks).toHaveCount(6);
        const before = await marks.allTextContents();
        // Dos cambios del esquema de puntuación no borran las observaciones de BLUE.
        await page.keyboard.press('Escape');
        await page.locator('#settings-toggle').click();
        await page.getByRole('button', { name: /^Docente/ }).click();
        const protocol = page.getByRole('combobox', { name: 'Zonas que se miden' });
        await protocol.selectOption('stress4', { timeout: 60_000 });
        await expect(page.locator('#exam-progress')).toContainText('de 4 zonas');
        await protocol.selectOption('lus12');
        await page.keyboard.press('Escape');
        await blue.click();
        await expect(marks).toHaveText(before);
        await expect(primary(page)).toHaveText('Concluir');
        await primary(page).click();
        await conclusion.getByRole('radio', { name: 'Pulmón normal' }).check();
        await conclusion.getByRole('button', { name: 'Comprobar' }).click();
        await repeat.click();
        await conclusion.getByRole('button', { name: 'Cancelar' }).click();
        await page.keyboard.press('Escape');
        await expect(conclusion).toBeHidden();
        await blue.click();
        await expect(marks).toHaveText(before);
        await expect(primary(page)).toHaveText('Concluir');
        await primary(page).click();
        await repeat.click();
        await conclusion.getByRole('button', { name: 'Borrar y repetir' }).click();
        await expect(conclusion).toBeHidden();
        await expect(page.locator('#exam-progress')).toHaveText('0 de 12 zonas');
        await blue.click();
        await expect(panel(page).locator('.blue-point[aria-label*="sin medir"]')).toHaveCount(6);
      }
      expect(errors).toEqual([]);
    },
  );

test('con aire en los dos lados se busca el punto pulmonar en cada uno: hacia la axila, acostado, hasta verlo', async ({ page }) => {
  test.setTimeout(patience(480_000));
  const errors = await open(page, 5);
  await page.evaluate(() => window.__lusTest!.setLungLesions({ pneumothorax: { rightMl: 300, leftMl: 500 } }));
  await page.locator('#blue-toggle').click();
  const asked = await follow(page);
  // a la derecha el punto pulmonar está en el punto inferior o al lado; a la izquierda, más atrás
  expect(asked).toContain('Buscar en el lado izquierdo');
  expect(asked).toContain('Hacia la axila');
  await expect(panel(page).locator('.blue-now strong')).toHaveText('Perfil A′ con punto pulmonar');
  await expect(panel(page).locator('.blue-now')).toContainText('orienta a neumotórax bilateral');
  expect(await page.evaluate(() => window.__lusTest!.sim().patient.position ?? 'supine')).toBe('supine');
  expect(errors).toEqual([]);
});

test('el neumotórax completo no tiene punto pulmonar: el árbol no concluye', async ({ page }) => {
  test.setTimeout(patience(480_000));
  const errors = await open(page, 5);
  await page.evaluate(() => window.__lusTest!.setLungLesions({ pneumothorax: { rightMl: 2900, leftMl: 0 } }));
  await page.locator('#blue-toggle').click();
  const start = await follow(page, (a) => a.includes('Empezar la búsqueda'));
  expect(start).toContain('Empezar la búsqueda');
  if (GPU) {
    // La ganancia impide valorar la primera ventana. Debe poder repetirse sin declarar un neumotórax.
    const gain = await page.evaluate(() => {
      const s = window.__lusTest!.sim();
      const initial = s.equipment.bmode.gainDb;
      s.equipment = { ...s.equipment, bmode: { ...s.equipment.bmode, gainDb: -60 } };
      return initial;
    });
    await primary(page).click();
    await expect(panel(page).locator('.blue-now strong')).toHaveText('Ganancia insuficiente', { timeout: MEASURED_MS });
    await expect(panel(page).locator('.blue-now')).not.toHaveAttribute('data-done');
    await page.evaluate((gainDb) => {
      const s = window.__lusTest!.sim();
      s.equipment = { ...s.equipment, bmode: { ...s.equipment.bmode, gainDb } };
    }, gain);
    await expect(primary(page)).toHaveText('Medir otra vez');
    const pose = await page.evaluate(() => window.__lusTest!.sim().pose);
    await primary(page).press('Enter');
    await expect(panel(page).locator('.blue-now strong')).toHaveText('Deslizamiento abolido', { timeout: MEASURED_MS });
    await expect(primary(page)).toHaveText('Hacia la axila');
    expect(await page.evaluate(() => window.__lusTest!.sim().pose)).toEqual(pose);
  }
  // La búsqueda entera son trece medidas. Sin GPU se siguen dos sitios y el final lo da `blue.test.ts`.
  const asked = await follow(page, (a) => !GPU && a.filter((x) => x === 'Medir aquí').length === 2);
  if (GPU) {
    expect(asked.at(-1)).toBe('No identificado');
    await expect(panel(page).locator('.blue-now strong')).toHaveText('Algoritmo no concluyente');
  } else await expect(primary(page)).toHaveText('Hacia la axila');
  expect(errors).toEqual([]);
});

test('el panel: seis puntos con nombre, el foco vuelve a su botón, y cabe en cualquier pantalla', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await open(page, 1);
  await withoutImage(page, async () => {
    for (const [width, height] of [
      [1440, 900],
      [1280, 720],
      [1024, 768],
      [1280, 680],
      [300, 650],
      [260, 560],
      [820, 1180],
      [390, 844],
      [390, 640],
      [844, 390],
      [667, 375],
    ]) {
      const at = `${width} × ${height}`;
      await page.setViewportSize({ width, height });
      await page.locator('#blue-toggle').click();
      await expect(panel(page), at).toBeVisible();
      const sheet = panel(page);
      await sheet.evaluate(async (d) => {
        await Promise.all(d.getAnimations().map((a) => a.finished));
      });
      const map = sheet.getByRole('button', { name: 'Puntos', exact: true });
      if (await map.isVisible()) await map.click();
      const points = sheet.locator('.blue-point');
      await expect(points).toHaveCount(6);
      await expect(points.first()).toHaveAccessibleName(/superior derecho/i);
      await expect(points.first()).toHaveAttribute('aria-current', 'location');
      expect(
        await points.evaluateAll((nodes) => {
          const boxes = nodes.map((n) => n.getBoundingClientRect());
          return boxes.every(
            (r, i) =>
              r.width >= 40 &&
              r.height >= 40 &&
              boxes.slice(i + 1).every((o) => r.right <= o.left || r.bottom <= o.top || r.left >= o.right || r.top >= o.bottom),
          );
        }),
        at,
      ).toBe(true);
      expect(
        await sheet.evaluate((d) => {
          const r = d.getBoundingClientRect(),
            s = document.querySelector('#sector-wrap')!.getBoundingClientRect();
          return r.left >= s.right - 0.5 || r.right <= s.left + 0.5 || r.top >= s.bottom - 0.5 || r.bottom <= s.top + 0.5;
        }),
        at,
      ).toBe(true);
      await sheet.getByRole('button', { name: 'Esquema' }).click();
      await expect(sheet.getByRole('group', { name: 'Árbol de decisión' })).toBeVisible();
      await expect(sheet.locator('[data-node=sliding]')).toHaveAttribute('data-state', 'now');
      expect(await sheet.locator('.sheet-body').evaluate((e) => e.scrollHeight - e.clientHeight), at).toBeLessThanOrEqual(1);
      if (width <= 300) {
        const pages = sheet.locator('.pages');
        await pages.getByRole('button', { name: 'Siguiente' }).press('Enter');
        await expect(pages).toContainText('2 /');
      }
      // los dos botones, enteros dentro de la pantalla en cuanto acaba de entrar, y nada se desborda de lado
      await expect(async () => {
        for (const b of await panel(page).locator('.sheet-foot button:visible').all()) {
          const box = (await b.boundingBox())!;
          expect(box.x, at).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width, at).toBeLessThanOrEqual(width + 0.5);
          expect(box.y + box.height, at).toBeLessThanOrEqual(height + 0.5);
        }
      }).toPass({ timeout: 10_000 });
      expect(await panel(page).evaluate((d) => d.scrollWidth - d.clientWidth), at).toBeLessThanOrEqual(0);
      await page.keyboard.press('Escape');
      await expect(panel(page), at).toBeHidden();
      await expect(page.locator('#blue-toggle'), at).toBeFocused();
    }
  });
  expect(errors).toEqual([]);
});

test('un punto que no se deja leer se puede dejar tras dos intentos, y el panel pasa al siguiente', async ({ page }) => {
  test.setTimeout(patience(200_000));
  const errors = await open(page, 1);
  await page.evaluate(() => {
    const s = window.__lusTest!.sim();
    s.equipment = { ...s.equipment, bmode: { ...s.equipment.bmode, gainDb: -60 } };
  });
  await page.locator('#blue-toggle').click();
  const leave = panel(page).getByRole('button', { name: 'Continuar sin valorar este punto' });
  // la sonda ya está en el primer punto
  await expect(primary(page)).toHaveText('Medir superior derecho');
  // Cerrar antes de adquirir no consume uno de los dos intentos. Se inician las dos acciones en el mismo cuadro.
  await panel(page)
    .getByRole('button', { name: /Cerrar protocolo BLUE/i })
    .evaluate((close) => {
      const read = document.querySelector<HTMLButtonElement>('#blue .sheet-foot .pri')!;
      read.click();
      if (!read.hasAttribute('aria-busy')) throw new Error('No se inició la medición');
      (close as HTMLButtonElement).click();
    });
  await expect(panel(page)).toBeHidden();
  await page.locator('#blue-toggle').click();
  await expect(primary(page)).not.toHaveAttribute('aria-busy', 'true', { timeout: MEASURED_MS });
  await expect(panel(page).locator('.blue-now')).not.toContainText('Ganancia insuficiente');
  for (let k = 0; k < 2; k++) {
    await expect(leave).toBeHidden();
    await panel(page)
      .getByRole('button', { name: /^Medir/ })
      .click();
    await expect(primary(page)).not.toHaveAttribute('aria-busy', 'true', { timeout: MEASURED_MS });
    await expect(panel(page).locator('.blue-now strong')).toHaveText('Ganancia insuficiente', { timeout: MEASURED_MS });
  }
  await leave.click();
  await expect(primary(page)).toHaveText('Ir al inferior derecho');
  expect(errors).toEqual([]);
});
