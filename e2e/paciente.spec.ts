import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * El primer paciente con enfermedad (lus-sim, decisión 58): se elige arriba, su ficha se abre junto a la imagen sin tapar el tórax ni
 * la barra del equipo, «Medir aquí» cuenta sobre la señal y propone la zona siguiente, y «Restablecer paciente» conserva el caso.
 */
async function boot(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  await page.goto('/?e2e=1&corazon=0');
  await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 120_000 }).toBe('object');
  await expect(page.locator('#thorax-navigator')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  return errors;
}
const box = async (l: Locator) => (await l.boundingBox())!;
const patient = (page: Page) =>
  page.evaluate(() => {
    const { patient: p, pose } = window.__lusTest!.sim();
    return { id: p.id, position: p.position, wet: p.lung ? Math.min(...p.lung.gas) < 0.7 : false, phi: pose.phi };
  });

test('paciente 2: elegir, medir una zona, seguir con la guía y restablecer', async ({ page }) => {
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await boot(page);
  await page.getByRole('combobox', { name: 'Paciente' }).selectOption({ label: 'Paciente 2 · 66 años, falta de aire' });
  const exam = page.getByRole('complementary', { name: 'Examen del paciente' });
  await expect(exam.getByRole('heading', { name: 'Paciente 2' })).toBeVisible({ timeout: 60_000 });
  await expect(exam).toContainText('105/65 mmHg');
  await expect(page.locator('#hud-tl')).toContainText('Paciente 2');
  expect(await patient(page)).toMatchObject({ id: 'patient-2', position: 'sitting', wet: true });
  // el diagnóstico existe, pero plegado
  await expect(exam.getByText('Insuficiencia cardiaca descompensada')).toBeHidden();

  const [thorax, panel] = [await box(page.locator('.thorax-viewport')), await box(exam)];
  expect(thorax.x + thorax.width).toBeLessThanOrEqual(panel.x);

  // D4: la base derecha
  await page.evaluate(() => {
    const sim = window.__lusTest!.sim();
    sim.setPose({ ...sim.pose, phi: Math.PI, z: -20 });
  });
  await exam.getByRole('button', { name: 'Medir aquí' }).click();
  await expect(exam.getByRole('status')).toHaveText(/^D4 lateral basal: ([3-9]|10) líneas B.*Sigue I1 anterior superior\.$/, {
    timeout: 120_000,
  });
  await expect(exam.locator('[data-zone="right-lat-bas"] > b')).toHaveText(/^([3-9]|10)$/);
  await expect(exam.locator('[data-zone="left-ant-sup"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.thorax-target')).toHaveText('Hacia I1 anterior superior: en el lado izquierdo');
  // proponer una zona gira la cámara, no la sonda; y las teclas siguen moviéndola tras pulsar un botón
  const { phi } = await patient(page);
  expect(phi).toBeCloseTo(Math.PI, 6);
  await page.keyboard.down('d');
  await expect.poll(async () => (await patient(page)).phi).not.toBeCloseTo(phi, 4);
  await page.keyboard.up('d');

  // en el teléfono: plegado, «Medir aquí» a la vista y nada encima de la barra del equipo
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#navigator-toggle').click();
  await expect(exam.locator('.exam-body')).toBeHidden();
  const [bar, folded, measure] = [
    await box(page.locator('.modebar')),
    await box(exam),
    await box(exam.getByRole('button', { name: 'Medir aquí' })),
  ];
  expect(bar.y + bar.height).toBeLessThanOrEqual(folded.y + 1);
  expect(measure.y + measure.height).toBeLessThanOrEqual(844);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.locator('#settings-toggle').click();
  await page.getByRole('button', { name: 'Restablecer paciente', exact: true }).click();
  await page.getByRole('button', { name: 'Cerrar ajustes' }).click();
  expect(await patient(page)).toMatchObject({ id: 'patient-2', wet: true });
  await expect(exam.locator('[data-zone="right-lat-bas"] > b')).toHaveText('—');

  await page.getByRole('combobox', { name: 'Paciente' }).selectOption('patient-1');
  await expect(exam.getByRole('heading', { name: 'Paciente 1' })).toBeVisible();
  expect(await patient(page)).toMatchObject({ wet: false });
  expect(errors).toEqual([]);
});
