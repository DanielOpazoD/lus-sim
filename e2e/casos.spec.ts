import { expect, test, type Page } from '@playwright/test';

/**
 * El examen de los pacientes 3 y 4 por la interfaz (obra «casos»): se elige, se lee la historia sin el diagnóstico, se lleva la sonda
 * a la zona clave tocándola, se mide con el detector de verdad sobre la imagen de la GPU y se concluye.
 */
async function choose(page: Page, n: number): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?e2e=1&corazon=0');
  await expect(page.locator('#thorax-navigator')).toHaveAttribute('data-ready', 'true', { timeout: 120_000 });
  await expect(page.locator('.zone')).toHaveCount(12, { timeout: 60_000 });
  await page.locator('#patient-button').click();
  await page.getByRole('option', { name: new RegExp(`Paciente ${n}`) }).click();
  const history = page.getByRole('dialog', { name: 'Historia' });
  await expect(history).toBeVisible({ timeout: 60_000 });
  await expect(history).not.toContainText(/neumon|fibro|intersticial|consolida|insuficiencia/i);
  await history.getByRole('button', { name: 'Explorar' }).click();
  await expect(page.locator('#hud-tl')).toContainText(`Paciente ${n}`);
  return errors;
}
/** Toca la zona, mide y devuelve lo que dice la tarjeta y el grado de la zona. */
async function examine(page: Page, code: string): Promise<{ text: string; grade: string }> {
  await page.locator('.zone', { hasText: code }).click();
  await expect(page.locator('#measure')).toHaveText(`Medir zona ${code}`);
  await page.locator('#measure').click();
  await expect(page.locator('#reading')).toContainText(`${code} · `, { timeout: 120_000 });
  const name = (await page.locator('.zone', { hasText: code }).getAttribute('aria-label')) ?? '';
  return { text: await page.locator('#reading').innerText(), grade: /grado (\d)/.exec(name)?.[1] ?? name };
}
async function conclude(page: Page, option: RegExp): Promise<void> {
  await page.locator('#conclude').click();
  const sheet = page.getByRole('dialog', { name: 'Conclusión' });
  await expect(sheet.getByRole('radio')).toHaveCount(6);
  await sheet.getByRole('radio', { name: option }).check();
  await sheet.getByRole('button', { name: 'Comprobar' }).click();
  await expect(sheet).toContainText('Correcto');
}

test('paciente 3: la base derecha es pulmón sin aire; por delante y a la izquierda, normal', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = await choose(page, 3);
  for (const code of ['D4', 'D6']) {
    const r = await examine(page, code);
    expect(r.grade, r.text).toBe('3');
    expect(r.text).toContain('Consolidación');
  }
  for (const code of ['D2', 'I4', 'I6']) {
    const r = await examine(page, code);
    expect(r.grade, r.text).toBe('0');
    expect(r.text).not.toMatch(/consolidación|irregular|derrame/i);
  }
  await conclude(page, /Neumonía/);
  expect(errors).toEqual([]);
});

test('paciente 4: líneas B en las dos bases y pleura irregular en los dos lados, sin consolidación', async ({ page }) => {
  test.setTimeout(420_000);
  const errors = await choose(page, 4);
  const irregular = new Set<string>();
  for (const code of ['D2', 'D4', 'D5', 'D6', 'I2', 'I3', 'I4', 'I6']) {
    const r = await examine(page, code);
    expect(r.text).not.toMatch(/consolidación|derrame/i);
    // las bases, positivas; el resto, sin exigir más que lo que el caso espera
    expect(r.grade, `${code}: ${r.text}`).toMatch(/[46]$/.test(code) ? /^[12]$/ : /^[012]$/);
    if (/pleura irregular/i.test(r.text)) irregular.add(code);
  }
  // el examen no la marca en todas (docs/LIMITATIONS.md), pero sí en alguna de cada lado
  expect([...irregular].some((c) => c.startsWith('D')) && [...irregular].some((c) => c.startsWith('I')), [...irregular].join()).toBe(true);
  await conclude(page, /intersticial/);
  expect(errors).toEqual([]);
});

test('inclinar la sonda no inventa una consolidación: se pide enderezarla', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = await choose(page, 4);
  await examine(page, 'I4');
  let asked = false;
  for (const code of ['D6', 'I6', 'D2'])
    for (const tilt of [-0.6, -0.3, 0.3, 0.6]) {
      await page.locator('.zone', { hasText: code }).click();
      await expect(page.locator('#measure')).toHaveText(`Medir zona ${code}`);
      await page.waitForTimeout(700); // la sonda llega deslizándose
      await page.evaluate((t) => {
        const sim = window.__lusTest!.sim();
        sim.setPose({ ...sim.pose, tilt: t });
      }, tilt);
      await page.locator('#measure').click();
      await expect(page.locator('#reading')).toContainText(`${code} · `, { timeout: 120_000 });
      const text = await page.locator('#reading').innerText();
      expect(text, `${code}, ${tilt} rad`).not.toMatch(/consolidación|¿pulmón/i);
      if (/Sonda muy inclinada/.test(text)) asked = true;
    }
  expect(asked).toBe(true);
  expect(errors).toEqual([]);
});
