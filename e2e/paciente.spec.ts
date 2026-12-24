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
    return { id: p.id, position: p.position, wet: p.lung ? Math.min(...p.lung.gas) < 0.7 : false, phi: pose.phi, z: pose.z };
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
  // el diagnóstico existe, pero plegado, y los ajustes no lo nombran
  await expect(page.locator('#acquisition-settings')).not.toContainText(/insuficiencia|edema|congesti/i);
  await expect(exam.getByText('Insuficiencia cardiaca descompensada')).toBeHidden();

  const [thorax, panel] = [await box(page.locator('.thorax-viewport')), await box(exam)];
  expect(thorax.x + thorax.width).toBeLessThanOrEqual(panel.x);

  // D4: la base derecha
  await page.evaluate(() => {
    const sim = window.__lusTest!.sim();
    sim.setPose({ ...sim.pose, phi: Math.PI, z: -20 });
  });
  await exam.getByRole('button', { name: 'Medir aquí' }).click();
  await expect(exam.getByRole('status')).toHaveText(
    /^D4 lateral basal, \d\.º espacio: ([3-9]|10) líneas B.*Sigue I1 anterior superior\.$/,
    {
      timeout: 120_000,
    },
  );
  await expect(exam.locator('[data-zone="right-lat-bas"] > b')).toHaveText(/^([3-9]|10)$/);
  await expect(exam.locator('[data-zone="left-ant-sup"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.thorax-target')).toHaveText('Hacia I1 anterior superior: en el lado izquierdo');
  // proponer una zona gira la cámara, no la sonda; y las teclas siguen moviéndola tras pulsar un botón
  const { phi } = await patient(page);
  expect(phi).toBeCloseTo(Math.PI, 6);
  await page.keyboard.down('d');
  await expect.poll(async () => (await patient(page)).phi).not.toBeCloseTo(phi, 4);
  await page.keyboard.up('d');

  // cambiar el agua borra lo medido y lo dice donde estaba el resultado; abrir los mandos no enseña la respuesta y se queda el foco
  await page.locator('#settings-toggle').click();
  await page.getByRole('button', { name: 'Docencia', exact: true }).click();
  await page.getByRole('button', { name: 'Abrir los mandos del docente' }).press('Enter');
  await expect(exam.locator('summary', { hasText: 'Mandos del docente' })).toBeFocused();
  await expect(exam.locator('.exam-answer')).toBeHidden();
  await exam.getByRole('button', { name: 'Esperar 10 min' }).click();
  await expect(exam.locator('.exam-hint')).toHaveText('El agua del pulmón cambió: se borraron las medidas.');
  await expect(exam.locator('[data-zone="right-lat-bas"] > b')).toHaveText('—');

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

  // acostado, restablecer conserva la postura (decisión 33) y también el agua del caso
  await page.locator('#thorax-navigator').getByRole('button', { name: 'Supino', exact: true }).click();
  await page.locator('#settings-toggle').click();
  await page.getByRole('button', { name: 'Restablecer paciente', exact: true }).click();
  await page.getByRole('button', { name: 'Cerrar ajustes' }).click();
  expect(await patient(page)).toMatchObject({ id: 'patient-2', position: 'supine', wet: true });
  await expect(exam.locator('[data-zone="right-lat-bas"] > b')).toHaveText('—');

  await page.getByRole('combobox', { name: 'Paciente' }).selectOption('patient-1');
  await expect(exam.getByRole('heading', { name: 'Paciente 1' })).toBeVisible();
  expect(await patient(page)).toMatchObject({ wet: false });
  expect(errors).toEqual([]);
});

/** Lo que se ve de cada pieza, de 0 a 1: su caja recortada por la ventana y por los contenedores que la desplazan. */
const seen = (page: Page) =>
  page.evaluate(() => {
    const part = (selector: string): number => {
      const e = document.querySelector(selector);
      const r = e?.getBoundingClientRect();
      if (!e || !r?.height) return 0;
      let [top, bottom] = [Math.max(0, r.top), Math.min(innerHeight, r.bottom)];
      for (let p = e.parentElement; p; p = p.parentElement) {
        if (getComputedStyle(p).overflowY === 'visible' || p === document.body || p === document.documentElement) continue;
        const c = p.getBoundingClientRect();
        [top, bottom] = [Math.max(top, c.top), Math.min(bottom, c.bottom)];
      }
      return Math.max(0, bottom - top) / r.height;
    };
    const tags = [...document.querySelectorAll('.thorax-zone-tags > span:not([hidden])')].map((e) => e.getBoundingClientRect());
    const overlap = tags.some((a, i) =>
      tags.slice(i + 1).some((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1),
    );
    return {
      thorax: part('.thorax-viewport'),
      caption: part('.thorax-caption'),
      measure: part('.exam-measure > button'),
      freeze: part('#freeze'),
      overlap,
      cut: [...document.querySelectorAll('.quick-toggle')].filter((e) => e.scrollWidth > e.clientWidth + 1).length,
      sideways: document.documentElement.scrollWidth > innerWidth,
      card: (document.querySelector('.exam-body')?.clientHeight ?? 0) >= 100,
    };
  });

test('el examen cabe con el tórax y la imagen, del teléfono al portátil', async ({ page }) => {
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  const errors = await boot(page);
  await page.getByRole('combobox', { name: 'Paciente' }).selectOption('patient-2');
  const exam = page.getByRole('complementary', { name: 'Examen del paciente' });
  await expect(exam.getByRole('heading', { name: 'Paciente 2' })).toBeVisible({ timeout: 60_000 });
  const all = { thorax: 1, caption: 1, measure: 1, freeze: 1, overlap: false, cut: 0, sideways: false, card: true };
  for (const [width, height] of [
    [1280, 720],
    [1200, 800],
    [1024, 768],
  ]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => seen(page), { message: `${width} × ${height}`, timeout: 60_000 }).toEqual(all);
  }
  // el rótulo reserva su alto: mover la sonda con «Craneal» no aparta el botón del puntero
  const nav = page.locator('#thorax-navigator');
  await nav.locator('.thorax-fine > summary').click();
  const cranial = nav.getByRole('button', { name: 'Craneal', exact: true });
  await cranial.scrollIntoViewIfNeeded();
  const [before, { z }] = [await box(cranial), await patient(page)];
  await cranial.click();
  await expect.poll(async () => (await patient(page)).z).toBeCloseTo(z + 5, 6);
  expect((await box(cranial)).y).toBeCloseTo(before.y, 0);
  await nav.locator('.thorax-fine > summary').click();

  // el teléfono: la ficha y el tórax se turnan; congelar, también con la tecla, pliega la ficha y «Reanudar» queda a la vista
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(exam.locator('.exam-body')).toBeVisible();
  await exam.getByRole('heading', { name: 'Paciente 2' }).focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#live-chip')).toHaveText('Congelada');
  await expect(exam.locator('.exam-body')).toBeHidden();
  await expect.poll(() => seen(page), { timeout: 60_000 }).toMatchObject({ freeze: 1, measure: 1, sideways: false });
  await page.locator('#freeze').click();
  for (const height of [844, 664]) {
    await page.setViewportSize({ width: 390, height });
    if ((await page.locator('#navigator-toggle').getAttribute('aria-expanded')) === 'false')
      await page.locator('#navigator-toggle').click();
    await expect.poll(() => seen(page), { timeout: 60_000 }).toMatchObject({ thorax: 1, measure: 1, overlap: false, sideways: false });
  }
  // tumbado, la página se desplaza y todo se alcanza; la ficha abierta se puede leer
  await page.setViewportSize({ width: 844, height: 390 });
  for (const part of ['.thorax-viewport', '#freeze', '.exam-measure > button']) {
    await page.locator(part).scrollIntoViewIfNeeded();
    await expect(page.locator(part)).toBeInViewport({ ratio: 0.9 });
  }
  expect((await seen(page)).sideways).toBe(false);
  await exam.getByRole('button', { name: 'Ver ficha' }).click();
  await expect.poll(async () => (await seen(page)).card).toBe(true);
  // de vuelta en vertical con el tórax abierto, la ficha le cede el sitio
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(exam.locator('.exam-body')).toBeHidden();
  expect(errors).toEqual([]);
});
