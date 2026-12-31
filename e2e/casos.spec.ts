import { expect, test, type Page } from '@playwright/test';
import { AnatomyScene } from '../src/anatomy/scene';
import { zoneHeights, zoneSpan } from '../src/app/probeLocation';
import { caseById } from '../src/cases';
import { protocolById } from '../src/lus/protocols';
import { GPU, MEASURED_MS, patience } from './support/software';
import { settle } from './thoraxNavigator';

/**
 * El examen de los pacientes 3 y 4 por la interfaz (decisiones 64 y 66): se elige, se lee la historia sin el diagnóstico, se lleva la sonda
 * a la zona clave tocándola, se mide con el detector de verdad sobre la imagen de la GPU y se concluye.
 */
async function choose(page: Page, n: number): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?e2e=1&corazon=0');
  await expect(page.locator('#thorax-navigator')).toHaveAttribute('data-ready', 'true', { timeout: 120_000 });
  await page.locator('#route').selectOption('Examen', { timeout: 120000 });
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
/** La altura del último espacio de una zona, en la vertical donde deja la sonda tocarla. */
function lowest(id: string, zoneId: string): number {
  const scene = new AnatomyScene({ ...caseById('patient-1').patient(), position: caseById(id).patient().position });
  const span = zoneSpan(
    scene,
    protocolById('lus12').zones.find((z) => z.id === zoneId)!,
  );
  const [top, bottom] = zoneHeights(scene, span, span.restTheta ?? (span.thetaMin + span.thetaMax) / 2);
  return bottom + 0.04 * (top - bottom);
}
/** Toca la zona, mide y devuelve lo que dice la tarjeta y el grado de la zona. */
async function examine(page: Page, code: string): Promise<{ text: string; grade: string }> {
  await page.locator('.zone', { hasText: code }).click();
  await expect(page.locator('#measure')).toHaveText(`Medir zona ${code}`);
  await page.locator('#measure').click();
  await expect(page.locator('#reading')).toContainText(`${code} · `, { timeout: MEASURED_MS });
  const name = (await page.locator('.zone', { hasText: code }).getAttribute('aria-label')) ?? '';
  return { text: await page.locator('#reading').innerText(), grade: /grado (\d)/.exec(name)?.[1] ?? name };
}
async function conclude(page: Page, option: RegExp, verdict: string | RegExp = 'Correcto'): Promise<void> {
  await page.locator('#conclude').click();
  const sheet = page.getByRole('dialog', { name: 'Conclusión' });
  await expect(sheet.getByRole('radio')).toHaveCount(9);
  await sheet.getByRole('radio', { name: option }).check();
  await sheet.getByRole('button', { name: 'Comprobar' }).click();
  // el veredicto y el diagnóstico, en el mismo renglón de estado
  await expect(sheet.locator('.verdict strong')).toHaveText(verdict);
}

test('paciente 3: la base derecha es pulmón sin aire; por delante y a la izquierda, normal', async ({ page }) => {
  test.setTimeout(patience(300_000));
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
  await expect(page.getByRole('dialog', { name: 'Conclusión' })).not.toContainText('Hallazgos pendientes');
  expect(errors).toEqual([]);
});

test('acertar sin haber visto la lesión no es afirmarla: se dice qué falta, y el centro no es la zona entera', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await choose(page, 3);
  const { grade } = await examine(page, 'D1');
  expect(grade).toBe('0');
  const sheet = page.getByRole('dialog', { name: 'Conclusión' });
  await conclude(page, /Neumonía/, 'Hipótesis compatible. Evidencia insuficiente.');
  await expect(sheet).toContainText('Hallazgos pendientes');
  await expect(sheet).toContainText('D4 sin medir');
  await expect(sheet).toContainText('búscala en D4 y en D6');
  // una zona sana no es un apoyo al diagnóstico
  await expect(sheet).toContainText('Mediste 1 de 12.');
  await expect(sheet).not.toContainText('con el grado esperado');
  await expect(sheet.locator('.verdict.right')).toHaveCount(0);
  await expect(sheet.locator('.sheet-foot .pri')).toHaveText('Explorar D4');
  await sheet.locator('.sheet-foot .pri').press('Enter');
  await expect(sheet).toBeHidden();
  await expect(page.locator('#measure')).toBeFocused();
  await expect(page.locator('#measure')).toHaveText('Medir zona D4');
  await expect(page.locator('#exam-progress')).toHaveText('1 de 12 zonas');

  // en el centro de D3 y D5 la lesión no llega; se dice que falta buscar, no que esté mal
  for (const code of ['D3', 'D5']) expect(Number((await examine(page, code)).grade)).toBeLessThan(3);
  await conclude(page, /Neumonía/, 'Hipótesis compatible. Evidencia insuficiente.');
  await sheet.getByRole('button', { name: 'Ampliar' }).click();
  const row = sheet.getByRole('row', { name: /^D3/ });
  await expect(row).toContainText('centro 0–1');
  await expect(row).toContainText('busca más');
  await expect(sheet).toContainText('En D3 y D5 el grado medido es inferior al real');
  await expect(sheet).not.toContainText('revisa');
  await sheet.getByRole('button', { name: 'Cerrar conclusión' }).click();

  // bajando hasta el último espacio de D5, sin salir de ella, está la lesión, y con eso ya se puede afirmar
  await page.locator('.zone', { hasText: 'D5' }).click();
  await expect(page.locator('#measure')).toHaveText('Medir zona D5');
  await settle(page); // la sonda llega deslizándose
  await page.evaluate(
    (z) => {
      const sim = window.__lusTest!.sim();
      sim.setPose({ ...sim.pose, z });
    },
    lowest('patient-3', 'right-post-sup'),
  );
  await expect(page.locator('#measure')).toHaveText('Medir zona D5');
  await page.locator('#measure').click();
  await expect(page.locator('#reading')).toContainText('D5 · Consolidación', { timeout: MEASURED_MS });
  await conclude(page, /Neumonía/);
  await expect(sheet).not.toContainText('Hallazgos pendientes');
  await sheet.getByRole('button', { name: 'Ampliar' }).click();
  await expect(sheet.getByRole('row', { name: /^D5/ })).not.toContainText('busca más');
  await expect(row).toContainText('busca más');
  expect(errors).toEqual([]);
});

test('paciente 4: líneas B en las dos bases y pleura irregular en los dos lados, sin consolidación', async ({ page }) => {
  test.setTimeout(patience(420_000));
  const errors = await choose(page, 4);
  const irregular = new Set<string>();
  for (const code of GPU ? ['D2', 'D4', 'D5', 'D6', 'I2', 'I3', 'I4', 'I6'] : ['D2', 'D4', 'D6', 'I2', 'I4', 'I6']) {
    const r = await examine(page, code);
    expect(r.text).not.toMatch(/consolidación|derrame/i);
    // las bases, positivas; el resto, sin exigir más que lo que el caso espera
    expect(r.grade, `${code}: ${r.text}`).toMatch(/[46]$/.test(code) ? /^[12]$/ : /^[012]$/);
    if (/línea pleural irregular/i.test(r.text)) irregular.add(code);
  }
  // en una respiración entera, el centro de estas cuatro la enseña casi siempre (D6 falló en una de once pasadas): basta una por lado
  for (const codes of [
    ['D2', 'D6'],
    ['I2', 'I6'],
  ])
    expect(
      codes.some((c) => irregular.has(c)),
      `pleura irregular en ${codes.join(' o ')}: ${[...irregular].join()}`,
    ).toBe(true);
  await conclude(page, /intersticial/);
  expect(errors).toEqual([]);
});

test('inclinar la sonda no inventa una consolidación: se pide enderezarla', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await choose(page, 4);
  await examine(page, 'I4');
  let asked = false;
  for (const code of ['D6', 'I6', 'D2'])
    for (const tilt of GPU ? [-0.6, -0.3, 0.3, 0.6] : [-0.6, 0.3]) {
      await page.locator('.zone', { hasText: code }).click();
      await expect(page.locator('#measure')).toHaveText(`Medir zona ${code}`);
      await settle(page); // la sonda llega deslizándose
      await page.evaluate((t) => {
        const sim = window.__lusTest!.sim();
        sim.setPose({ ...sim.pose, tilt: t });
      }, tilt);
      await page.locator('#measure').click();
      await expect(page.locator('#reading')).toContainText(`${code} · `, { timeout: MEASURED_MS });
      const text = await page.locator('#reading').innerText();
      expect(text, `${code}, ${tilt} rad`).not.toMatch(/consolidación|¿pulmón/i);
      if (/Incidencia oblicua/.test(text)) asked = true;
    }
  expect(asked).toBe(true);
  expect(errors).toEqual([]);
});

test('elegir otra vez al paciente vigente anula el cambio que se estaba descargando, y no borra lo medido', async ({ page }) => {
  test.setTimeout(patience(240_000));
  let release = (): void => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let asked = false;
  await page.route(/lungFillBake-.*\.js/, async (route) => {
    asked = true;
    await held;
    await route.continue();
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  // sin los ganchos de prueba, que traen las lesiones por adelantado
  await page.goto('/?corazon=0');
  await expect(page.locator('#thorax-navigator')).toHaveAttribute('data-ready', 'true', { timeout: 120_000 });
  await page.locator('#route').selectOption('Examen', { timeout: 120000 });
  await expect(page.locator('.zone')).toHaveCount(12, { timeout: 60_000 });
  const pick = async (n: number): Promise<void> => {
    await page.locator('#patient-button').click();
    await page.getByRole('option', { name: new RegExp(`Paciente ${n}`) }).click();
  };
  await pick(3);
  await expect.poll(() => asked).toBe(true);
  await expect(page.locator('#patient-button')).toHaveAttribute('aria-busy', 'true');
  await pick(1);
  await expect(page.locator('#patient-button')).toHaveAttribute('aria-busy', 'false');
  await examine(page, 'D2');
  const arrived = page.waitForResponse(/lungFillBake-.*\.js/);
  release();
  await arrived;
  await page.waitForTimeout(1500);
  await expect(page.locator('#hud-tl')).toContainText('Paciente 1');
  await expect(page.locator('.zone', { hasText: 'D2' })).toHaveAttribute('aria-label', /grado 0/);
  // y sigue pudiendo cambiar
  await pick(3);
  await expect(page.locator('#hud-tl')).toContainText('Paciente 3', { timeout: 60_000 });
});
