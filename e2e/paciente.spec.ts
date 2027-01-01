import { expect, test, type Page } from '@playwright/test';
import { MEASURED_MS, patience, withoutImage } from './support/software';

/**
 * El recorrido de quien aprende (lus-sim, decisiones 58 y 59): elegir un paciente, leer su historia, llevar la sonda a una zona,
 * medirla, concluir y ver la respuesta; y que la interfaz entera cabe, sin desplazar la página, del teléfono al escritorio.
 */
async function open(page: Page, query = ''): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  await page.goto(`/?e2e=1&corazon=0${query}`);
  await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 120_000 }).toBe('object');
  return errors;
}
async function boot(page: Page, query = ''): Promise<string[]> {
  const errors = await open(page, query);
  await expect(page.locator('#thorax-navigator')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  if (query.includes('pistas')) return errors;
  await page.locator('#route').selectOption('Examen', { timeout: 120000 });
  await expect(page.locator('.zone')).toHaveCount(12, { timeout: 60_000 });
  return errors;
}
const patient = (page: Page) =>
  page.evaluate(() => {
    const { patient: p, pose } = window.__lusTest!.sim();
    return { id: p.id, position: p.position, wet: p.lung ? Math.min(...p.lung.gas) < 0.7 : false, phi: pose.phi, z: pose.z };
  });
const zone = (page: Page, code: string) => page.locator('.zone', { hasText: code });
const measure = (page: Page) => page.locator('#measure');
const reading = (page: Page) => page.locator('#reading');
/** La sonda llegó adonde iba: al tocar una zona, el tórax la puede llevar deslizándola. */
const still = (page: Page) =>
  page.evaluate(async () => {
    const pose = () => window.__lusTest!.sim().pose;
    let from;
    do {
      from = pose();
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    } while (pose() !== from);
  });
const move = async (page: Page, patch: object): Promise<void> => {
  await still(page);
  await page.evaluate((p) => {
    const sim = window.__lusTest!.sim();
    sim.setPose({ ...sim.pose, ...p });
  }, patch);
};
const chip = (page: Page) => page.locator('#live-chip');
/** «Medir zona» terminó. */
async function measured(page: Page): Promise<void> {
  await measure(page).click();
  await expect(measure(page)).toHaveText(/^Medir zona/, { timeout: MEASURED_MS });
}
async function choosePatient(page: Page, which = /Paciente 2/): Promise<void> {
  await page.locator('#patient-button').click();
  await page.getByRole('option', { name: which }).click();
  await page.getByRole('button', { name: 'Explorar' }).click({ timeout: 60_000 });
}

test('paciente 2: elegir, leer, medir, concluir y repetir', async ({ page }) => {
  test.setTimeout(patience(420_000));
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await boot(page);
  // sin nada medido no hay conclusión que pedir
  await expect(page.locator('#conclude')).toBeDisabled();

  // el selector con el teclado: las flechas recorren, Escape devuelve el foco, Intro elige
  const picker = page.locator('#patient-button');
  await expect(picker).toHaveAccessibleName(/^Paciente: Paciente 1/);
  await picker.press('ArrowDown');
  const list = page.getByRole('listbox', { name: 'Pacientes' });
  await expect(list.getByRole('option', { name: /Paciente 1/ })).toBeFocused();
  await expect(list.getByRole('option', { name: /Paciente 1/ })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(picker).toBeFocused();
  await picker.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(list.getByRole('option', { name: /Paciente 2/ })).toBeFocused();
  await page.keyboard.press('Enter');

  // la historia se abre sola: por qué consulta, sin el diagnóstico
  const history = page.getByRole('dialog', { name: 'Historia' });
  await expect(history).toBeVisible({ timeout: 60_000 });
  await expect(history.locator('.brief')).toHaveText(/66 años · disnea progresiva.*90 %.*24\/min.*¿Qué diagnóstico es más probable\?/);
  await expect(history.getByText('Objetivo')).toBeVisible();
  await expect(history.getByText('105/65 mmHg')).toBeHidden();
  await history.getByRole('button', { name: 'Anamnesis' }).press('Enter');
  await expect(history.getByText(/ortopnea/)).toBeVisible();
  await history.getByRole('button', { name: 'Exploración', exact: true }).click();
  await expect(history.getByText('105/65 mmHg')).toBeVisible();
  await expect(history).not.toContainText(/insuficiencia|edema pulmonar|congesti/i);
  await expect(page.locator('#hud-tl')).toContainText('Paciente 2');
  expect(await patient(page)).toMatchObject({ id: 'patient-2', position: 'sitting', wet: true });
  await history.getByRole('button', { name: 'Explorar' }).click();
  await expect(history).toBeHidden();
  await expect(page.locator('#vitals')).toContainText('105/65');

  // tocar D4 lleva allí la sonda
  const before = await patient(page);
  await zone(page, 'D4').click();
  await expect.poll(async () => Math.abs((await patient(page)).phi - before.phi)).toBeGreaterThan(0.05);
  await expect(measure(page)).toHaveText('Medir zona D4');
  await expect(zone(page, 'D4')).toHaveAttribute('aria-current', 'location');
  await measure(page).click();
  await expect(reading(page)).toContainText('D4 · ', { timeout: MEASURED_MS });
  // 240. La cifra principal y su alcance permanecen visibles. El método y el porcentaje se consultan a demanda.
  const method = reading(page).getByRole('button', { name: /Método/ });
  await expect(method).toHaveAttribute('aria-expanded', 'false');
  await expect(method).toContainText(/\d+ líneas B en el campo|estimación de \d+ líneas? B/);
  await expect(method).not.toContainText('%');
  const heading = method.locator('strong');
  const finding = await heading.innerText();
  await method.press('Enter');
  await expect(method).toHaveAttribute('aria-expanded', 'true');
  await expect(heading).toHaveText(finding);
  await expect(method).toContainText('EACVI 2023');
  await expect(method).toContainText('% de pleura visible ocupada');
  await method.press('Escape');
  await expect(method).toHaveAttribute('aria-expanded', 'false');
  await expect(method).toBeFocused();
  await expect(method).not.toContainText('%');
  // 241. Los equivalentes por confluencia no son orígenes discretos.
  const marks = page.getByRole('button', { name: 'Marcas B' });
  const count = (await method.innerText()).match(/(\d+) líneas B en el campo/);
  if (count) {
    await expect(marks).toHaveAttribute('aria-pressed', 'false');
    await marks.press('Enter');
    const result = page.locator('.b-review output');
    await expect(result).toContainText('Campo · ' + count[1] + ' líneas B');
    const scope = page.getByRole('button', { name: '1 espacio' });
    await scope.press('Enter');
    await expect(result).toContainText(/Máximo|Sin espacio delimitado/);
    await scope.press('Escape');
    await expect(marks).toBeFocused();
    await expect(result).toBeHidden();
  } else await expect(marks).toHaveCount(0);
  await expect(zone(page, 'D4')).toHaveAccessibleName(/^D4 lateral basal, grado [12]$/);
  await expect(page.locator('#exam-progress')).toHaveText('1 de 12 zonas');
  // la zona siguiente se propone con otra marca; la sonda no se mueve sola, y la marcada sigue siendo la del botón
  await expect(zone(page, 'D5')).toHaveAttribute('data-next');
  await expect(zone(page, 'D5')).toHaveAccessibleName('D5 posterior superior, siguiente, sin medir');
  await expect(page.locator('.zone[aria-current]')).toHaveText(/^D4/);
  await expect(measure(page)).toHaveText('Medir zona D4');
  const { phi } = await patient(page);
  // y las teclas siguen moviéndola tras pulsar un botón
  await page.keyboard.down('d');
  await expect.poll(async () => Math.abs((await patient(page)).phi - phi)).toBeGreaterThan(1e-4);
  await page.keyboard.up('d');
  await expect(marks).toHaveCount(0);
  await reading(page).getByRole('button', { name: 'Ir a D5' }).click();
  await expect(measure(page)).toHaveText('Medir zona D5');
  await expect(page.locator('.zone[aria-current]')).toHaveText(/^D5/);
  await expect(page.locator('.zone[data-next]')).toHaveCount(0);
  await expect(reading(page)).toBeEmpty();

  // fuera de las zonas, y congelada, lo dice en el mismo sitio
  await page.evaluate(() => {
    const sim = window.__lusTest!.sim();
    sim.setPose({ ...sim.pose, z: -400 });
  });
  await expect(measure(page)).toHaveText('Medir zona');
  await measure(page).click();
  await expect(reading(page)).toContainText('Fuera de las zonas');
  await page.locator('#freeze').click();
  await measure(page).click();
  await expect(reading(page)).toContainText('Imagen congelada');
  await reading(page).getByRole('button', { name: 'Reanudar' }).click();
  await expect(page.locator('#live-chip')).toHaveText('En vivo');

  // concluir con una zona: se responde, y solo entonces se ve el diagnóstico
  await page.locator('#conclude').click();
  const conclusion = page.getByRole('dialog', { name: 'Conclusión' });
  await expect(conclusion).toContainText('Llevas 1 de 12 zonas');
  await expect(conclusion).not.toContainText(/Hallazgos esperados del caso|Por qué se descarta|Diagnóstico diferencial/);
  const check = conclusion.getByRole('button', { name: 'Comprobar' });
  await expect(check).toBeDisabled();
  await conclusion.getByRole('radio', { name: /Neumonía/ }).check();
  await check.click();
  await expect(conclusion.getByRole('status')).toContainText('No es el diagnóstico más probable');
  await expect(conclusion).toContainText('Insuficiencia cardiaca descompensada');
  // La orientación debe nombrar la misma zona pendiente que permite explorar el pie.
  const target = await conclusion.locator('.sheet-foot .pri').innerText();
  expect(target).toMatch(/^Explorar [DI][1-6]$/);
  await expect(conclusion).toContainText(target.split(' ')[1] + ' sin medir');
  // al fallar, lo primero bajo el veredicto es por qué no es lo que se eligió, entero
  const why = conclusion.locator('.verdict + h3');
  await expect(why).toHaveText('Por qué se descarta: neumonía bacteriana');
  await expect(conclusion.locator('.verdict + h3 + p')).toHaveText(/^Suele ser focal y unilateral.*no hay consolidación\.$/);
  const teaching = conclusion.getByRole('combobox', { name: 'Contenido docente' });
  await expect(teaching).toBeHidden();
  await conclusion.getByRole('button', { name: 'Justificación' }).click();
  await expect(conclusion.getByText('Hallazgos esperados del caso')).toBeVisible();
  await conclusion.getByRole('button', { name: 'Ampliar' }).click();
  await expect(teaching).toHaveValue('Zonas medidas');
  await expect(conclusion.getByRole('row')).toHaveCount(2 * 7);
  const foot = conclusion.locator('.sheet-foot');
  const repeat = foot.getByRole('button', { name: 'Repetir examen' });
  const cancel = foot.getByRole('button', { name: 'Cancelar' });
  const erase = foot.getByRole('button', { name: 'Borrar y repetir' });
  const warning = '¿Borrar las medidas y el registro BLUE? No se puede deshacer.';
  await withoutImage(page, async () => {
    for (const [width, height] of [
      [1280, 720],
      [1024, 768],
      [300, 650],
      [260, 560],
    ]) {
      await page.setViewportSize({ width, height });
      const body = conclusion.locator('.sheet-body');
      const next = conclusion.getByRole('button', { name: 'Siguiente' });
      await expect.poll(() => body.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
      if (width < 400) {
        await expect(next).toBeEnabled();
        await next.press('Enter');
        await expect.poll(() => body.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
        // Pedir confirmación y cancelar conserva la página de la tabla, también en la ficha más estrecha.
        const left = await body.evaluate((e) => e.scrollLeft);
        await repeat.click();
        await expect(cancel).toBeFocused();
        await expect(foot.getByText(warning)).toBeInViewport({ ratio: 1 });
        await expect(cancel).toHaveAccessibleDescription(warning);
        await expect(erase).toHaveAccessibleDescription(warning);
        for (const action of [cancel, erase]) {
          await expect(action).toBeInViewport({ ratio: 1 });
          expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(40);
        }
        const sector = (await page.locator('#sector-wrap').boundingBox())!;
        expect((await conclusion.boundingBox())!.y).toBeGreaterThanOrEqual(sector.y + sector.height - 1);
        expect(await foot.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
        await cancel.click();
        await expect(repeat).toBeFocused();
        await expect(erase).toHaveCount(0);
        await expect(teaching).toHaveValue('Zonas medidas');
        await expect.poll(() => body.evaluate((e) => e.scrollLeft)).toBe(left);
        await conclusion.getByRole('button', { name: 'Anterior' }).press('Enter');
        await expect.poll(() => body.evaluate((e) => e.scrollLeft)).toBe(0);
      }
    }
    await page.setViewportSize({ width: 1280, height: 720 });
  });
  await expect(conclusion).not.toContainText('Puntaje LUS'); // sin las 12 zonas no hay suma
  await repeat.dblclick();
  await expect(repeat).toBeFocused();
  await repeat.click();
  await teaching.selectOption({ label: 'Diagnóstico diferencial' });
  await expect(erase).toHaveCount(0);
  await repeat.click();
  await conclusion.getByRole('button', { name: 'Resultado' }).click();
  await expect(erase).toHaveCount(0);
  await expect(conclusion.getByRole('status')).toContainText('No es el diagnóstico más probable');
  await repeat.click();
  await conclusion.getByRole('button', { name: 'Cerrar conclusión' }).click();
  await expect(conclusion).toBeHidden();
  await expect(page.locator('#conclude')).toBeFocused();
  await expect(page.locator('#exam-progress')).toHaveText('1 de 12 zonas');
  await expect(zone(page, 'D4')).toHaveAccessibleName(/^D4 lateral basal, grado [12]$/);
  await page.locator('#conclude').click();
  await expect(repeat).toBeVisible();
  await expect(erase).toHaveCount(0);
  await repeat.click();
  await expect(cancel).toBeFocused();
  await erase.click();
  await expect(conclusion).toBeHidden();
  await expect(page.locator('#exam-progress')).toHaveText('0 de 12 zonas');
  await expect(measure(page)).toHaveText('Medir zona D1');
  await expect(page.locator('#sector-wrap')).toBeFocused();
  await expect(page.locator('#conclude')).toBeDisabled();
  expect(errors).toEqual([]);
});

test('las 12 zonas: la suma LUS y el acierto', async ({ page }) => {
  test.setTimeout(patience(600_000));
  await page.setViewportSize({ width: 1280, height: 720 });
  const errors = await boot(page);
  await choosePatient(page);
  for (const code of ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'I1', 'I2', 'I3', 'I4', 'I5', 'I6']) {
    await zone(page, code).click();
    await expect(measure(page)).toHaveText(`Medir zona ${code}`);
    await measure(page).click();
    await expect(zone(page, code)).toHaveAccessibleName(/grado [0-3]$/, { timeout: MEASURED_MS });
  }
  await expect(page.locator('#exam-progress')).toHaveText('12 de 12 zonas');
  await expect(page.locator('#conclude')).toHaveClass('pri');
  await page.locator('#conclude').click();
  const conclusion = page.getByRole('dialog', { name: 'Conclusión' });
  await conclusion.getByRole('radio', { name: /Insuficiencia cardiaca/ }).check();
  await conclusion.getByRole('button', { name: 'Comprobar' }).click();
  await expect(conclusion.getByRole('status')).toContainText('Correcto');
  // al acertar, el porqué de las otras ocho espera plegado
  const others = conclusion.locator('.why');
  await expect(others.locator('dt').first()).toBeHidden();
  await conclusion.getByRole('button', { name: 'Ampliar' }).click();
  await conclusion.getByRole('combobox', { name: 'Contenido docente' }).selectOption({ label: 'Diagnóstico diferencial' });
  await expect(others.locator('dt:visible')).toHaveText([
    'Pulmón normal',
    'Neumonía bacteriana',
    'Enfermedad pulmonar intersticial',
    'Neumotórax',
    'Derrame pleural complicado',
    'Síndrome de dificultad respiratoria aguda (SDRA)',
    'Derrame pleural simple',
    'Atelectasia',
  ]);
  await expect(others.locator('dd:visible')).toHaveCount(8);
  const grades = await page.locator('.zone').evaluateAll((all) => all.map((z) => Number((z as HTMLElement).dataset.value)));
  const total = grades.reduce((sum, g) => sum + g, 0);
  expect(total).toBeGreaterThan(0);
  await expect(conclusion).toContainText(`${total} de 36`);
  await conclusion.getByRole('button', { name: 'Cerrar conclusión' }).click();
  await expect(page.locator('#conclude')).toBeFocused();
  expect(errors).toEqual([]);
});

test('lo medido se borra al restablecer, al cambiar el agua y con otro paciente', async ({ page }) => {
  test.setTimeout(patience(420_000));
  await page.setViewportSize({ width: 1280, height: 720 });
  const errors = await boot(page);
  await choosePatient(page);
  await zone(page, 'D4').click();
  await measured(page);
  await expect(page.locator('#exam-progress')).toHaveText('1 de 12 zonas');

  // acostado, restablecer conserva la postura (decisión 33) y el agua del caso; lo medido se borra, y se dice
  await page.locator('#settings-toggle').click();
  const settings = page.getByRole('dialog', { name: 'Ajustes' });
  await expect(settings).not.toContainText(/insuficiencia|edema|congesti/i);
  await settings.getByRole('button', { name: 'Supino' }).click();
  // Ambas acciones en la misma tarea: la solicitud queda pendiente mientras se reemplaza el simulador.
  await settings.getByRole('button', { name: 'Restablecer paciente' }).evaluate((reset) => {
    const read = document.querySelector<HTMLButtonElement>('#measure')!;
    read.click();
    if (!read.hasAttribute('aria-busy')) throw new Error('No se inició la medición');
    (reset as HTMLButtonElement).click();
  });
  await expect(measure(page)).not.toHaveAttribute('aria-busy', 'true', { timeout: MEASURED_MS });
  await expect(reading(page)).toContainText('se borraron las medidas');
  await expect(page.locator('#exam-progress')).toHaveText('0 de 12 zonas');
  expect(await patient(page)).toMatchObject({ id: 'patient-2', position: 'supine', wet: true });

  // a la espalda solo se llega sentado: tocar D6 lo sienta, y se dice
  await zone(page, 'D6').click();
  await expect(reading(page)).toContainText('Paciente sentado');
  expect((await patient(page)).position).toBe('sitting');

  // y también las borra cambiar el agua desde el cajón del docente
  await measure(page).click();
  await expect(page.locator('#exam-progress')).toHaveText('1 de 12 zonas', { timeout: MEASURED_MS });
  await settings.getByRole('button', { name: /^Docente/ }).click();
  // el equilibrio es el de una postura, y el derrame se da por lado
  const teacher = page.getByRole('dialog', { name: 'Docente' });
  await expect(teacher).toContainText(/En equilibrio, sentado: \d+,\d mL\/kg/, { timeout: 60_000 });
  await expect(teacher).toContainText(/Derrame pleural: derecho 3\d\d mL, izquierdo 1\d\d mL/);
  await page.getByRole('button', { name: 'Esperar 10 min' }).click({ timeout: 60_000 });
  await expect(reading(page)).toContainText('El agua pulmonar cambió');
  await expect(page.locator('#exam-progress')).toHaveText('0 de 12 zonas');
  await page.keyboard.press('Escape');

  await page.locator('#patient-button').click();
  await page.getByRole('option', { name: /Paciente 1/ }).click();
  await expect(page.getByRole('dialog', { name: 'Historia' })).toContainText('Paciente 1', { timeout: 60_000 });
  expect(await patient(page)).toMatchObject({ wet: false });
  // el derrame solo se dice si el paciente lo tiene
  await page.getByRole('button', { name: 'Explorar' }).click();
  await page.locator('#settings-toggle').click();
  await settings.getByRole('button', { name: /^Docente/ }).click();
  await expect(teacher).toContainText('sin mando aplicado');
  await expect(teacher).not.toContainText('Derrame pleural:');
  expect(errors).toEqual([]);
});

test('ningún grado sin imagen: con la GPU perdida o la sonda al aire se dice, y la zona sigue sin medir', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await boot(page);
  await choosePatient(page);
  await zone(page, 'D4').click();
  // separada, el haz no llega a la pleura: antes daba un 0, «sin patrón intersticial», en un pulmón con edema
  await move(page, { lift: 5 });
  await expect.poll(() => page.evaluate(() => window.__lusTest!.sim().renderer.meanCoupling()), { timeout: 60_000 }).toBeLessThan(0.05);
  await measured(page);
  await expect(reading(page)).toContainText('Sin contacto acústico');
  await expect(zone(page, 'D4')).toHaveAccessibleName(/sin medir$/);
  await reading(page).getByRole('button', { name: 'Apoyar' }).click();
  await expect(reading(page)).toBeEmpty();
  await expect.poll(() => page.evaluate(() => window.__lusTest!.sim().renderer.meanCoupling()), { timeout: 60_000 }).toBeGreaterThan(0.3);
  // y sin contexto WebGL, lo mismo
  await page.evaluate(() => {
    const ext = window.__lusTest!.sim().renderer.gl.getExtension('WEBGL_lose_context')!;
    Object.assign(window, { back: () => ext.restoreContext() });
    ext.loseContext();
  });
  await expect(page.getByRole('alert')).toContainText('Contexto GPU perdido');
  await measured(page);
  await expect(reading(page)).toContainText('Imagen no disponible');
  await expect(page.locator('#exam-progress')).toHaveText('0 de 12 zonas');
  await page.evaluate(() => (window as unknown as { back: () => void }).back());
  await expect(reading(page)).toBeEmpty({ timeout: 120_000 });
  await measured(page);
  await expect(zone(page, 'D4')).toHaveAccessibleName(/grado [1-3]$/);
  expect(errors).toEqual(['console: [gpu] contexto WebGL perdido']);
});

test('lo que no se puede leer: cada causa dice qué pasa y qué hacer, y no da grado', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await boot(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await zone(page, 'D4').click();
  await still(page);
  const imageToggle = page.locator('#image-toggle');
  await imageToggle.click();
  const gain = page.getByRole('slider', { name: 'Ganancia' });
  const preset = await gain.inputValue();
  const unread = async (title: string, todo: string) => {
    await expect(reading(page)).toContainText(title);
    await expect(reading(page)).toContainText(todo);
    await expect(reading(page).getByRole('img', { name: 'Sin grado' })).toBeVisible();
    await expect(page.locator('#exam-progress')).toHaveText('0 de 12 zonas');
  };
  // la ganancia, en sus dos extremos
  for (const [end, title, todo] of [
    ['min', 'Ganancia insuficiente', 'aumenta la ganancia'],
    ['max', 'Ganancia excesiva', 'reduce la ganancia'],
  ] as const) {
    await gain.fill((await gain.getAttribute(end))!);
    await measured(page);
    await unread(`D4 · ${title}`, todo);
    await imageToggle.click();
  }
  await gain.fill(preset);
  await page.keyboard.press('Escape');
  // muy inclinada: el botón la endereza
  await move(page, { tilt: 0.6 });
  await measured(page);
  await unread('D4 · Incidencia oblicua', 'perpendicular a la pleura');
  await reading(page).getByRole('button', { name: 'Enderezar' }).click();
  await expect(reading(page)).toBeEmpty();
  expect(await page.evaluate(() => window.__lusTest!.sim().pose.tilt)).toBe(0);
  // a lo largo de una costilla: hueso delante
  await zone(page, 'D5').click();
  await still(page);
  const { z } = await patient(page);
  let bone = false;
  for (const dz of [15, 10, -10, -15]) {
    await move(page, { z: z + dz, yaw: Math.PI / 2 });
    await expect(measure(page)).toHaveText('Medir zona D5');
    await measured(page);
    bone = (await reading(page).innerText()).includes('Línea pleural no visible');
    if (bone) break;
  }
  expect(bone, 'ninguna pose dio hueso delante').toBe(true);
  await unread('D5 · Línea pleural no visible', 'espacio intercostal');
  expect(errors).toEqual([]);
});

test('la tarjeta dice lo de este espacio y se retira cuando deja de ser cierta', async ({ page }) => {
  test.setTimeout(patience(420_000));
  const errors = await boot(page);
  // a la espalda se sienta al paciente, y se dice hasta que se le tumba
  await zone(page, 'D5').click();
  await expect(reading(page)).toContainText('Paciente sentado');
  await page.locator('#settings-toggle').click();
  await page.getByRole('dialog', { name: 'Ajustes' }).getByRole('button', { name: 'Supino' }).click();
  await expect(reading(page)).toBeEmpty();
  await page.keyboard.press('Escape');

  // fuera de zona, hasta que la sonda se mueve
  await zone(page, 'D1').click();
  await move(page, { z: -400 });
  await expect(measure(page)).toHaveText('Medir zona');
  await measured(page);
  await expect(reading(page)).toContainText('Fuera de las zonas');
  await move(page, { z: -300 });
  await expect(reading(page)).toBeEmpty();

  // tocada con la imagen congelada, la zona espera: la sonda va al reanudar, sea con el botón, con Espacio o desde la tarjeta
  const resume = {
    D2: () => page.locator('#freeze').click(),
    D3: () => page.keyboard.press(' '),
    D4: () => reading(page).getByRole('button', { name: 'Reanudar' }).click(),
  };
  for (const [code, go] of Object.entries(resume)) {
    await page.keyboard.press(' '); // tras tocar una zona, Espacio congela: antes la volvía a pulsar
    await expect(chip(page)).toHaveText('Congelada');
    await still(page);
    const { phi, z } = await patient(page);
    await zone(page, code).click();
    await expect(reading(page)).toContainText('La sonda se moverá al reanudar');
    expect(await patient(page)).toMatchObject({ phi, z });
    await go();
    await expect(chip(page)).toHaveText('En vivo');
    await expect(measure(page)).toHaveText(`Medir zona ${code}`);
    await expect(reading(page)).toBeEmpty();
    await expect(page.locator('#sector-wrap, #freeze').locator(':scope:focus')).toHaveCount(1);
    await page.locator('#sector-wrap').focus();
  }

  // con la sonda de camino, se mide la zona a la que va y no la que deja
  await zone(page, 'D4').click();
  await still(page);
  const to = await page.evaluate(() => window.__lusTest!.sim().pose);
  await zone(page, 'D1').click();
  await still(page);
  await page.evaluate((end) => {
    const sim = window.__lusTest!.sim();
    const [from, start] = [sim.pose, performance.now()];
    const step = () => {
      const k = Math.min(1, (performance.now() - start) / 600);
      sim.setPose({ ...end, phi: from.phi + (end.phi - from.phi) * k, z: from.z + (end.z - from.z) * k });
      if (k < 1) requestAnimationFrame(step);
    };
    step();
  }, to);
  await measured(page);
  await expect(reading(page)).toContainText('D4 · ');
  await expect(zone(page, 'D1')).toHaveAccessibleName(/sin medir$/);

  // un espacio mejor que el ya medido: el grado de la tarjeta es el suyo, y se dice que la zona no baja. En la fibrosis el
  // daño disminuye de la base al vértice: más arriba, dentro de la misma zona, hay espacios casi normales
  await choosePatient(page, /Paciente 4/);
  await zone(page, 'D3').click();
  await measured(page);
  let worst = Number(await zone(page, 'D3').getAttribute('data-value'));
  // en el centro de D3, uno de cada doce clips da 0, según la fase de la respiración: se vuelve a medir, que la zona guarda el peor
  for (let k = 0; k < 4 && worst === 0; k++) {
    await measured(page);
    worst = Number(await zone(page, 'D3').getAttribute('data-value'));
  }
  expect(worst).toBeGreaterThan(0);
  const { z } = await patient(page);
  let lower = false;
  for (const up of [40, 30, 50, 20]) {
    await move(page, { z: z + up });
    await expect(measure(page)).toHaveText('Medir zona D3');
    await measured(page);
    const here = Number(await reading(page).locator('.grade').textContent());
    const value = Number(await zone(page, 'D3').getAttribute('data-value'));
    expect(value).toBe(Math.max(worst, here));
    worst = value;
    await expect(reading(page).getByRole('img', { name: `Grado ${here}` })).toBeVisible();
    if (here < value) {
      await expect(reading(page)).toContainText(`La zona sigue en ${value}, su espacio más afectado`);
      lower = true;
      break;
    }
  }
  expect(lower, 'ningún espacio de más arriba salió mejor').toBe(true);
  await reading(page).getByRole('button', { name: 'Cerrar la lectura' }).click();
  await expect(reading(page)).toBeEmpty();
  expect(errors).toEqual([]);
});

test('solo con el teclado: el foco no se pierde, las teclas de un cajón son suyas y un Escape cierra una sola cosa', async ({ page }) => {
  test.setTimeout(patience(300_000));
  await page.setViewportSize({ width: 1280, height: 640 });
  const errors = await boot(page);
  const history = page.locator('#history-toggle');
  // el estado lo lleva el botón del cajón, aunque lo abra elegir un paciente
  await page.locator('#patient-button').press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(history).toHaveAttribute('aria-expanded', 'true', { timeout: 60_000 });
  await expect(page.locator('#patient-button')).toHaveAttribute('aria-expanded', 'false');
  // lo que tapa el cajón no recibe el foco
  expect(await measure(page).evaluate((e) => e.closest('[inert]') !== null)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(history).toHaveAttribute('aria-expanded', 'false');
  expect(await measure(page).evaluate((e) => e.closest('[inert]') !== null)).toBe(false);

  await page.locator('#help-toggle').press('Enter');
  const before = await page.evaluate(() => window.__lusTest!.sim().pose);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press(' ');
  await expect.poll(() => page.locator('#help .sheet-body').evaluate((e) => e.scrollTop)).toBeGreaterThan(100);
  await expect(chip(page)).toHaveText('En vivo');
  expect(await page.evaluate(() => window.__lusTest!.sim().pose)).toEqual(before);
  await page.keyboard.press('Escape');

  // Cuando el foco está en una zona, cambiar de columna no debe rebobinar el cine.
  // Tras cambiar de paciente la cinta empieza vacía. Tiene que existir un cuadro anterior.
  await expect.poll(() => page.evaluate(() => window.__lusTest!.sim().renderer.cineCount), { timeout: 60_000 }).toBeGreaterThan(1);
  await page.locator('#freeze').click();
  const cine = page.locator('#cine');
  const frame = await cine.inputValue();
  expect(Number(frame)).toBeGreaterThan(0);
  await zone(page, 'D2').press('ArrowLeft');
  await expect(zone(page, 'D1')).toBeFocused();
  await expect(cine).toHaveValue(frame);
  await page.locator('#freeze').click();

  // El foco recorre las dos filas sin simular exploraciones ni cambiar la posición.
  await zone(page, 'D1').focus();
  for (const [key, code] of [
    ['ArrowRight', 'D2'],
    ['ArrowDown', 'I2'],
    ['ArrowLeft', 'I1'],
    ['ArrowUp', 'D1'],
  ]) {
    await page.keyboard.press(key);
    await expect(zone(page, code)).toBeFocused();
    await expect(page.locator('.zone-keys')).toBeVisible();
  }
  expect(await page.evaluate(() => window.__lusTest!.sim().pose)).toEqual(before);
  await page.keyboard.press('Enter');
  await expect(zone(page, 'D1')).toBeFocused();
  await expect(page.locator('#zone-status')).toHaveText('La sonda va a D1 anterior superior');
  await measure(page).press('Enter');
  await reading(page).getByRole('button', { name: 'Ir a D2' }).press('Enter', { timeout: 120_000 });
  await expect(measure(page)).toBeFocused();
  await expect(measure(page)).toHaveText('Medir zona D2');
  await page.locator('#conclude').press('Enter');
  const conclusion = page.getByRole('dialog', { name: 'Conclusión' });
  await conclusion.getByRole('radio', { name: /Insuficiencia cardiaca/ }).press(' ');
  await conclusion.getByRole('button', { name: 'Comprobar' }).press('Enter');
  await expect(conclusion.locator('.verdict.pending')).toContainText('Evidencia insuficiente');
  await expect(conclusion.locator('.verdict.right')).toHaveCount(0);
  await expect(conclusion.locator('.sheet-foot .pri')).toHaveText(/^Explorar [DI]4$/);
  const repeat = conclusion.getByRole('button', { name: 'Repetir examen' });
  const cancel = conclusion.getByRole('button', { name: 'Cancelar' });
  const erase = conclusion.getByRole('button', { name: 'Borrar y repetir' });
  await repeat.focus();
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter'); // repetición automática
  await page.keyboard.up('Enter');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Enter'); // una pulsación independiente cancela
  await expect(repeat).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(erase).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(repeat).toBeFocused();
  await expect(erase).toHaveCount(0);
  await expect(conclusion.locator('.sheet-foot .pri')).toHaveText(/^Explorar [DI]4$/);
  await expect(page.locator('#exam-progress')).toHaveText('1 de 12 zonas');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(erase).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(conclusion).toBeHidden();
  await expect(page.locator('#exam-progress')).toHaveText('0 de 12 zonas');
  await expect(measure(page)).toBeFocused();

  // con otro protocolo del docente, «Concluir» sigue contando las 12 zonas que concluye
  await zone(page, 'D5').click();
  await measured(page);
  await page.locator('#settings-toggle').click();
  await page.getByRole('button', { name: /^Docente/ }).click();
  await page.getByRole('combobox', { name: 'Zonas que se miden' }).selectOption('zones8score', { timeout: 60_000 });
  await expect(page.locator('#exam-progress')).toHaveText('0 de 8 zonas');
  await expect(page.locator('#conclude')).toBeEnabled();
  await expect(page.locator('#conclude small')).toHaveText('1 de 12');
  await page.keyboard.press('Escape');

  // en el teléfono, con los ajustes abiertos, los mandos de la barra se abren encima y Escape los cierra a ellos solos
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#settings-toggle').click();
  const settings = page.getByRole('dialog', { name: 'Ajustes' });
  await expect(settings).toBeVisible();
  await page.locator('#image-toggle').click();
  const [popup, sheet] = [(await page.locator('#image-controls').boundingBox())!, (await settings.boundingBox())!];
  expect(popup.y + popup.height).toBeLessThanOrEqual(sheet.y);
  await page.keyboard.press('Escape');
  await expect(page.locator('#image-controls')).toBeHidden();
  await expect(page.locator('#image-toggle')).toBeFocused();
  await expect(settings).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  expect(errors).toEqual([]);
});

test('lo que no llega se dice y se puede reintentar: el examen, el docente, el tórax y un paciente', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const blocked = /\/(examRail|heartFailurePanel|thorax)-.*\.js/;
  await page.route(blocked, (route) => route.abort());
  const errors = await open(page);
  const exam = page.locator('.exam');
  await expect(exam).toContainText('No se pudo cargar el examen', { timeout: 60_000 });
  await expect(page.locator('#history-toggle')).toBeDisabled();
  await expect(page.locator('.three')).toContainText('El tórax 3D no está disponible');
  await page.unroute(blocked);
  await page.route(/\/heartFailurePanel-.*\.js/, (route) => route.abort());
  await exam.getByRole('button', { name: 'Reintentar' }).click();
  await page.locator('#route').selectOption('Examen', { timeout: 120000 });
  await expect(page.locator('.zone')).toHaveCount(12, { timeout: 60_000 });
  await expect(measure(page)).toBeFocused();
  await expect(page.locator('#history-toggle')).toBeEnabled();
  // sin el tórax, tocar una zona lleva la sonda igual
  await zone(page, 'D3').click();
  await expect(measure(page)).toHaveText('Medir zona D3');
  await page.getByRole('button', { name: 'Reintentar 3D' }).press('Enter');
  await expect(page.locator('#thorax-navigator')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await expect(measure(page)).toHaveText('Medir zona D3');

  await page.locator('#settings-toggle').click();
  await page.getByRole('button', { name: /^Docente/ }).click();
  await expect(page.locator('.banner')).toContainText('No se pudieron cargar los mandos del docente');

  // un paciente que no se puede construir: sigue el de antes, y se dice
  await page.evaluate(() => {
    const r = window.__lusTest!.sim().renderer;
    const setScene = r.setScene.bind(r);
    r.setScene = () => {
      r.setScene = setScene;
      throw new Error('prueba: sin memoria');
    };
  });
  await page.keyboard.press('Escape');
  await page.locator('#patient-button').click();
  await page.getByRole('option', { name: /Paciente 2/ }).click();
  await expect(page.locator('.banner')).toContainText('No se pudo cargar el paciente: prueba: sin memoria', { timeout: 60_000 });
  await expect(page.locator('#patient-name')).toHaveText('Paciente 1');
  await expect(page.getByRole('dialog', { name: 'Historia' })).toBeHidden();
  // ninguno de estos fallos es silencioso
  for (const what of ['examRail', 'heartFailurePanel', 'thorax', 'sin memoria']) expect(errors.join('\n')).toContain(what);
});

test('la zona que esperaba a reanudar es del paciente de antes: el nuevo empieza en su punto de partida', async ({ page }) => {
  test.setTimeout(patience(240_000));
  const errors = await boot(page);
  await page.locator('#freeze').click();
  await zone(page, 'I6').click();
  await expect(reading(page)).toContainText('La sonda se moverá al reanudar');
  // si el nuevo no se puede construir, la zona sigue esperando
  await page.evaluate(() => {
    const r = window.__lusTest!.sim().renderer;
    const setScene = r.setScene.bind(r);
    r.setScene = () => {
      r.setScene = setScene;
      throw new Error('prueba: sin memoria');
    };
  });
  await page.locator('#patient-button').click();
  await page.getByRole('option', { name: /Paciente 3/ }).click();
  await expect(page.locator('.banner')).toContainText('No se pudo cargar el paciente', { timeout: 60_000 });
  await expect(page.locator('#patient-name')).toHaveText('Paciente 1');
  await page.locator('#patient-button').click();
  await page.getByRole('option', { name: /Paciente 3/ }).click();
  await page.getByRole('button', { name: 'Explorar' }).click({ timeout: 60_000 });
  await expect(page.locator('#patient-name')).toHaveText('Paciente 3');
  await expect(page.locator('#live-chip')).toHaveText('En vivo');
  const start = await patient(page);
  await expect(measure(page)).toHaveText('Medir zona D1');
  await expect(page.locator('.zone[aria-current]')).toHaveText(/^D1/);
  await page.waitForTimeout(1500);
  expect((await patient(page)).phi).toBe(start.phi);
  expect(errors.join('\n')).toContain('sin memoria');
});

test('sin el código de sus lesiones el paciente no se pone: ni se ve ni se mide un pulmón sano; al volver a elegirlo, llega', async ({
  page,
}) => {
  test.setTimeout(patience(300_000));
  // los ganchos de prueba traen ese código consigo: aquí no llegan, y todo se mira desde fuera
  const lesions = /\/lungFillBake-.*\.js/;
  let asked = 0;
  await page.route(lesions, (route) => {
    asked++;
    return route.abort();
  });
  const noHooks = page.waitForEvent('console', { predicate: (m) => /ganchos de prueba/.test(m.text()), timeout: 120_000 });
  await page.goto('/?e2e=1&corazon=0');
  await page.locator('#route').selectOption('Examen', { timeout: 120000 });
  await expect(page.locator('.zone')).toHaveCount(12, { timeout: 120_000 });
  await noHooks;
  asked = 0;
  expect(await page.evaluate(() => typeof window.__lusTest)).toBe('undefined');
  const choose = async (n: number) => {
    await page.locator('#patient-button').click();
    await page.getByRole('option', { name: new RegExp(`Paciente ${n}`) }).click();
  };
  await choose(3);
  await expect(page.locator('.banner')).toContainText(/No se pudo cargar el paciente: .*lungFillBake/, { timeout: 60_000 });
  await expect(page.locator('#patient-name')).toHaveText('Paciente 1');
  await expect(page.getByRole('dialog', { name: 'Historia' })).toBeHidden();
  // una petición por intento, no una por cuadro
  await page.waitForTimeout(500);
  expect(asked).toBe(1);
  // si tarda y mientras se elige a otro, queda el último, y el primero no aparece después
  await page.unroute(lesions);
  let arrive: () => void = () => undefined;
  const later = new Promise<void>((resolve) => (arrive = resolve));
  await page.route(lesions, async (route) => {
    asked++;
    await later;
    await route.continue();
  });
  await choose(3);
  await expect(page.locator('#patient-reason')).toHaveText('Preparando…');
  await expect(page.locator('#patient-name')).toHaveText('Paciente 1');
  await choose(4);
  arrive();
  await page.getByRole('button', { name: 'Explorar' }).click({ timeout: 60_000 });
  await expect(page.locator('#patient-name')).toHaveText('Paciente 4');
  await page.waitForTimeout(500);
  await expect(page.locator('#patient-name')).toHaveText('Paciente 4');
  await expect(page.locator('#hud-tl')).toContainText('Paciente 4');
  expect(asked).toBe(2);
  // ya en la memoria, no se vuelve a pedir
  await choose(3);
  await page.getByRole('button', { name: 'Explorar' }).click({ timeout: 60_000 });
  await expect(page.locator('#patient-name')).toHaveText('Paciente 3');
  await zone(page, 'D6').click();
  await expect(measure(page)).toHaveText('Medir zona D6');
  await measured(page);
  await expect(reading(page)).toContainText('D6 · Consolidación');
  expect(asked).toBe(2);
});

/** Lo que falla en la disposición de ahora; vacío, si todo cabe, nada se pisa y los botones se pueden tocar. */
const faults = (page: Page, withReading: boolean) =>
  page.evaluate((withReading) => {
    const out: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > innerWidth || root.scrollHeight > innerHeight) out.push('la página se desplaza');
    const visible = (e: Element) => {
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && s.clipPath === 'none' && s.visibility !== 'hidden';
    };
    const blocks = ['#sector-wrap', '.bar', '#thorax-navigator', '.exam', '#patient-button', '#history-toggle', '#help-toggle'];
    const boxes = blocks.map((s) => [s, document.querySelector(s)!.getBoundingClientRect()] as const);
    for (const [s, r] of boxes) {
      if (r.width < 40 || r.height < 39.5) out.push(`${s} no se ve: ${r.width.toFixed(0)} × ${r.height.toFixed(0)}`);
      if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) out.push(`${s} se sale`);
    }
    boxes.forEach(([s, a], i) => {
      for (const [t, b] of boxes.slice(i + 1))
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(`${s} pisa ${t}`);
    });
    for (const e of document.querySelectorAll<HTMLElement>('.rail button, .bar button, .cards button')) {
      if (!visible(e) || e.closest('.three')) continue;
      const r = e.getBoundingClientRect();
      const name = e.getAttribute('aria-label') ?? e.textContent;
      if (r.height < 39.5 || r.width < 40) out.push(`${name}: ${r.width.toFixed(0)} × ${r.height.toFixed(0)}`);
      if (r.left < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) out.push(`${name} se sale`);
      if (e.scrollWidth > e.clientWidth + 1) out.push(`${name} no cabe en su botón`);
    }
    // un mando que tapa un cajón no puede quedarse a mano del teclado
    const sheet = document.querySelector('.sheet:not([hidden])');
    for (const e of document.querySelectorAll<HTMLButtonElement>('.app button')) {
      if (!sheet || !visible(e) || e.disabled || sheet.contains(e) || e.closest('[inert]')) continue;
      const r = e.getBoundingClientRect();
      if (sheet.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)))
        out.push(`${e.getAttribute('aria-label') ?? e.textContent} está debajo de un cajón`);
    }
    // el instante del cine no se escribe sobre la franja M
    const [time, strip] = ['cine-time', 'mmode-canvas'].map((id) => document.getElementById(id)!.getBoundingClientRect());
    if (
      time.width &&
      strip.width &&
      time.right > strip.left &&
      time.left < strip.right &&
      time.bottom > strip.top &&
      time.top < strip.bottom
    )
      out.push('el instante del cine pisa la franja M');
    // En el sector quedan las tarjetas del calibre.
    const stage = document.querySelector('#sector-wrap')!.getBoundingClientRect();
    const cards = document.querySelector('#cards')!.getBoundingClientRect();
    if (cards.height > 0.45 * stage.height && !document.querySelector('.mmode')) out.push('las tarjetas tapan media imagen');
    // La lectura del espacio debe seguir visible fuera del sector, también con M y el cine.
    // #reading puede tener display: contents. La caja que ve el alumno es .card.
    if (withReading) {
      const card = document.querySelector('#reading .card');
      if (!card || !visible(card)) out.push('falta la lectura');
      else {
        const r = card.getBoundingClientRect();
        if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) out.push('la lectura se sale');
        if (r.left < stage.right && r.right > stage.left && r.top < stage.bottom && r.bottom > stage.top)
          out.push('la lectura tapa el sector');
        for (const selector of ['.card-text strong', '.card-text span']) {
          const text = card.querySelector(selector);
          if (!text || !visible(text)) out.push(`falta ${selector} en la lectura`);
        }
        for (const box of [card, ...card.querySelectorAll('.card-text, .card-text > *')]) {
          if (box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1)
            out.push(`texto recortado en la lectura: ${box.textContent}`);
        }
      }
    }
    // el nombre del paciente se lee entero, también en el teléfono
    const name = document.getElementById('patient-name')!;
    if (!visible(name) || name.scrollWidth > name.clientWidth + 1) out.push('el nombre del paciente sale cortado');
    // la imagen, sin deformar, y el texto de las esquinas, fuera de lo insonado
    const canvas = document.getElementById('gl') as HTMLCanvasElement;
    if (Math.abs(canvas.width / canvas.height / (canvas.clientWidth / canvas.clientHeight) - 1) > 0.02)
      out.push('la imagen está deformada');
    const sim = window.__lusTest!.sim();
    const at = canvas.getBoundingClientRect();
    const scale = canvas.width / at.width;
    for (const line of document.querySelectorAll('#hud-tl > *, #hud-tr > *')) {
      const range = document.createRange();
      range.selectNodeContents(line);
      const r = range.getBoundingClientRect();
      if (!r.width) continue;
      const inside = [0, 0.25, 0.5, 0.75, 1].some((f) => {
        const p = sim.renderer.pixelToBeam(
          (r.left + f * r.width - at.left) * scale,
          (r.bottom - at.top) * scale,
          sim.transducer,
          sim.displayed.bmode.depthMm,
        );
        return p !== null && Math.abs(p.theta) < sim.transducer.halfSector && p.r > 0 && p.r < sim.displayed.bmode.depthMm;
      });
      if (inside) out.push(`«${line.textContent}» se escribe sobre la imagen`);
    }
    return out;
  }, withReading);

const SIZES = [
  [390, 844],
  [390, 664],
  [320, 568],
  [844, 390],
  [667, 375],
  // un portátil pequeño ampliado al 200 %, y los teléfonos más estrechos
  [512, 300],
  [568, 320],
  [300, 650],
  [260, 560],
  [768, 1024],
  [1024, 600],
  [1024, 768],
  [1280, 720],
  [1440, 900],
  [1920, 1080],
] as const;

test('en el escritorio y en el teléfono, el motivo de cada paciente y el porqué de la respuesta se leen enteros', async ({ page }) => {
  test.setTimeout(patience(420_000));
  const errors = await boot(page);
  /** Los px que le faltan al texto: con su ancho real, porque `scrollWidth` redondea y calla un recorte de una letra. */
  const missing = (selector: string) =>
    page.locator(selector).evaluateAll((all) =>
      Math.max(
        ...all.map((e) => {
          const range = document.createRange();
          range.selectNodeContents(e);
          return range.getBoundingClientRect().width - e.getBoundingClientRect().width;
        }),
      ),
    );
  const sizes = [
    [1440, 900],
    [1024, 700],
    [390, 844],
    [360, 740],
    [844, 390],
  ] as const;
  for (const [patientName, wrong, title] of [
    [/Paciente 2/, 'Derrame pleural simple', 'Por qué se descarta: derrame pleural simple'],
    [/Paciente 3/, 'Atelectasia', 'Por qué se descarta: atelectasia'],
    [/Paciente 4/, 'Insuficiencia cardiaca con edema pulmonar', 'Por qué se descarta: insuficiencia cardiaca con edema pulmonar'],
  ] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await choosePatient(page, patientName);
    await withoutImage(page, async () => {
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        await expect.poll(() => missing('#patient-reason'), { message: `${patientName}, ${width} × ${height}` }).toBeLessThanOrEqual(0.5);
      }
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await measured(page);
    await page.locator('#conclude').click();
    const conclusion = page.getByRole('dialog', { name: 'Conclusión' });
    await conclusion.getByRole('radio', { name: wrong }).check();
    await conclusion.getByRole('button', { name: 'Comprobar' }).click();
    await expect(conclusion.locator('.verdict + h3')).toHaveText(title);
    await withoutImage(page, async () => {
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        const text = conclusion.locator('.verdict + h3 + p');
        // Una respuesta puede abarcar dos páginas. Cada línea debe caber entera en su columna.
        const fits = () =>
          text.evaluate((e) => {
            const body = e.closest('.sheet-body')!;
            const box = body.getBoundingClientRect();
            const range = document.createRange();
            range.setStartBefore(e.previousElementSibling!);
            range.setEndAfter(e);
            const step = body.clientWidth + parseFloat(getComputedStyle(body).columnGap);
            return [...range.getClientRects()].every((r) => {
              const x = (r.left - box.left + body.scrollLeft) % step;
              return r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && x + r.width <= box.width + 1;
            });
          });
        await expect.poll(fits, { message: `${title}, ${width} × ${height}` }).toBe(true);
      }
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.press('Escape');
    await expect(conclusion).toBeHidden();
  }
  expect(errors).toEqual([]);
});

test('todo cabe sin desplazar la página: en vivo, con los ajustes, con una medida, en modo M y congelada', async ({ page }) => {
  test.setTimeout(patience(600_000));
  const errors = await boot(page);
  await choosePatient(page);
  const everywhere = (state: string, withReading = false) =>
    withoutImage(page, async () => {
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        // los lienzos se ajustan en el cuadro siguiente: antes se vería la geometría anterior
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        await expect
          .poll(() => faults(page, withReading), { message: `${state}, ${width} × ${height}`, timeout: patience(20_000) })
          .toEqual([]);
      }
    });
  await everywhere('en vivo');
  // los ajustes estrechan la imagen en horizontal, y en vertical llegan hasta la barra
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('#settings-toggle').click();
  await expect(page.getByRole('dialog', { name: 'Ajustes' })).toBeVisible({ timeout: 60_000 });
  await everywhere('con los ajustes abiertos');
  await page.keyboard.press('Escape');
  await zone(page, 'D4').click();
  await measure(page).click();
  await expect(reading(page)).toContainText('D4 · ', { timeout: MEASURED_MS });
  await everywhere('con una medida', true);
  await page.locator('#mmode-toggle').click();
  await everywhere('en modo M', true);
  // «Reanudar» sigue a la vista con B y M congelados: antes, en el teléfono, quedaba fuera
  await page.locator('#freeze').click();
  await expect(page.locator('#cine-bar')).toBeVisible();
  await everywhere('congelada', true);
  // En el panel más bajo, los mandos del tórax ocupan el examen solo mientras se usan.
  await page.setViewportSize({ width: 260, height: 560 });
  const tools = page.locator('#thorax-tools');
  await expect(tools).toBeVisible();
  await tools.press('Enter');
  await expect(tools).toHaveAccessibleName('Volver al examen');
  await expect(page.locator('.tx-views')).toBeInViewport();
  await expect(page.locator('.exam')).toBeHidden();
  await tools.press('Enter');
  await expect(reading(page).locator('.card')).toBeVisible();
  await reading(page)
    .getByRole('button', { name: /Cerrar la lectura/ })
    .click();
  await expect(zone(page, 'D4')).toBeVisible();
  await expect(page.locator('#exam-progress')).toHaveText('1 de 12 zonas');
  expect(errors).toEqual([]);
});

test('el teléfono: los cajones suben, dejan lo de detrás inerte y se cierran; los ajustes dejan ver la imagen', async ({ page }) => {
  test.setTimeout(patience(240_000));
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await boot(page);
  await page.locator('#history-toggle').click();
  const history = page.getByRole('dialog', { name: 'Historia' });
  await expect(history).toHaveAttribute('aria-modal', 'false');
  await expect(page.locator('#scrim')).toBeHidden();
  await expect(page.locator('.three')).toHaveJSProperty('inert', true);
  await history.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
  const sector = (await page.locator('#sector-wrap').boundingBox())!;
  expect((await history.boundingBox())!.y).toBeGreaterThanOrEqual(sector.y + sector.height - 1);
  // Espacio no congela detrás del cajón
  await page.keyboard.press(' ');
  await expect(page.locator('#live-chip')).toHaveText('En vivo');
  await page.keyboard.press('Escape');
  await expect(history).toBeHidden();
  await expect(page.locator('#history-toggle')).toBeFocused();

  // El selector y la ficha clínica ya no se superponen en vertical.
  await page.setViewportSize({ width: 320, height: 568 });
  await page.locator('#history-toggle').click();
  await expect(history).toBeVisible();
  await page.locator('#patient-button').click();
  await expect(history).toBeHidden();
  const last = page.getByRole('option', { name: /Paciente 7/ });
  await last.click({ trial: true });
  await page.keyboard.press('Escape');
  await expect(page.locator('#patient-button')).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });

  // arrastrar la cabecera hacia abajo también lo cierra
  await page.locator('#help-toggle').click();
  const help = page.getByRole('dialog', { name: 'Ayuda' });
  await help.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
  const box = (await help.boundingBox())!;
  await expect(help).toHaveAttribute('aria-modal', 'false');
  expect(box.y).toBeGreaterThanOrEqual(sector.y + sector.height - 1);
  await expect(page.locator('#scrim')).toBeHidden();
  await page.mouse.move(100, box.y + 30);
  await page.mouse.down();
  await page.mouse.move(100, box.y + 160, { steps: 4 });
  await page.mouse.up();
  await expect(help).toBeHidden();

  await page.locator('#settings-toggle').click();
  const settings = page.getByRole('dialog', { name: 'Ajustes' });
  await expect(settings).toHaveAttribute('aria-modal', 'false');
  await expect(page.locator('#scrim')).toBeHidden();
  await settings.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
  const [sheet, bar] = [(await settings.boundingBox())!, (await page.locator('.bar').boundingBox())!];
  expect(sheet.y).toBeGreaterThanOrEqual(bar.y + bar.height - 2);
  await page.keyboard.press('Escape');

  // la lista de pacientes cabe entera en el más estrecho
  await page.setViewportSize({ width: 320, height: 568 });
  await page.locator('#patient-button').click();
  const list = (await page.getByRole('listbox', { name: 'Pacientes' }).boundingBox())!;
  expect(list.x).toBeGreaterThanOrEqual(0);
  expect(list.x + list.width).toBeLessThanOrEqual(320);
  await page.keyboard.press('Escape');

  // donde no cabe (un escritorio al 400 %), la página se desplaza: «Congelar» no queda fuera de alcance
  await page.setViewportSize({ width: 320, height: 256 });
  await page.mouse.move(100, 200);
  // recién cambiado el tamaño, el navegador puede perder el primer giro de la rueda
  await expect(async () => {
    await page.mouse.wheel(400, 400);
    await expect(page.locator('#freeze')).toBeInViewport({ ratio: 1, timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  expect(errors).toEqual([]);
});

test('con el dedo: pasar por encima de un deslizador desplaza los ajustes y no lo mueve', async ({ browser }, info) => {
  test.setTimeout(patience(240_000));
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  try {
    const errors = await boot(page);
    // un segundo toque mientras llegan los ajustes no los cierra
    await page.route(/\/settings-.*\.js/, async (route) => {
      await page.locator('#settings-toggle').tap();
      await route.continue();
    });
    await page.locator('#settings-toggle').tap();
    const settings = page.getByRole('dialog', { name: 'Ajustes' });
    await expect(settings).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('#settings-toggle')).not.toHaveAttribute('aria-busy');
    await expect(settings).toBeVisible();
    const rock = settings.getByLabel('Bascular', { exact: true });
    // El número de controles anteriores cambia con las maniobras disponibles y el ancho de pantalla.
    // Situar el dedo sobre el deslizador real y dejar recorrido vertical a ambos lados.
    await rock.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expect(rock).toBeInViewport({ ratio: 1 });
    const scrolled = () => settings.locator('.sheet-body').evaluate((e) => e.scrollTop);
    const from = await scrolled();
    const at = (await rock.boundingBox())!;
    const cdp = await context.newCDPSession(page);
    // paso a paso: `Input.synthesizeScrollGesture`, sin pantalla en Linux, apoya y levanta el dedo sin moverlo
    const [x, y] = [at.x + 0.7 * at.width, at.y + at.height / 2];
    expect(await rock.evaluate((e, { x, y }) => document.elementFromPoint(x, y) === e, { x, y })).toBe(true);
    const finger = (type: 'touchStart' | 'touchMove', dy: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x, y: y + dy }] });
    await withoutImage(page, async () => {
      await finger('touchStart', 0);
      for (let dy = -8; dy >= -96; dy -= 8) await finger('touchMove', dy);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect.poll(scrolled).toBeGreaterThan(from + 40);
    });
    expect(await page.evaluate(() => window.__lusTest!.sim().pose.rock)).toBe(0);
    // y un toque sobre él sí lo mueve
    const now = (await rock.boundingBox())!;
    await page.touchscreen.tap(now.x + 0.7 * now.width, now.y + now.height / 2);
    await expect.poll(() => page.evaluate(() => window.__lusTest!.sim().pose.rock)).toBeGreaterThan(0.1);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('las pistas de la primera visita: tres, se cierran y no vuelven hasta pedirlas', async ({ page }) => {
  test.setTimeout(patience(240_000));
  const errors = await boot(page, '&pistas=1');
  const coach = page.getByRole('dialog', { name: 'Primeros pasos' });
  await expect(coach).toContainText('1 de 3');
  await expect(coach.getByRole('button', { name: 'Siguiente' })).toBeFocused();
  await coach.getByRole('button', { name: 'Siguiente' }).click();
  await coach.getByRole('button', { name: 'Siguiente' }).click();
  await expect(coach).toContainText('Consulta el diagnóstico');
  await coach.getByRole('button', { name: 'Empezar' }).click();
  await expect(coach).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('lus-lab.pistas'))).toBe('1');
  await page.locator('#help-toggle').click();
  await page.getByRole('button', { name: 'Ver las pistas de nuevo' }).click();
  await expect(coach).toContainText('1 de 3');
  await page.keyboard.press('Escape');
  await expect(coach).toHaveCount(0);
  await expect(page.locator('#help-toggle')).toBeFocused();
  // abrir un cajón las cierra: no quedan encima de él
  await page.locator('#help-toggle').click();
  await page.getByRole('button', { name: 'Ver las pistas de nuevo' }).click();
  await expect(coach).toBeVisible();
  await page.locator('#history-toggle').click();
  await expect(coach).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Historia' })).toBeFocused();
  expect(errors).toEqual([]);
});

test('sin almacenamiento, las pistas salen y se registra por qué volverán', async ({ page }) => {
  test.setTimeout(patience(240_000));
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new Error('prueba: almacenamiento vedado');
      },
    });
  });
  const errors = await boot(page, '&pistas=1');
  const coach = page.getByRole('dialog', { name: 'Primeros pasos' });
  await coach.getByRole('button', { name: 'Omitir' }).click();
  await expect(coach).toHaveCount(0);
  expect(errors).toEqual(['console: [ui] prueba: almacenamiento vedado']);
});

test('Libre muestra la solución antes de medir y conserva la lectura al pasar a 12 zonas o Examen', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await open(page);
  const route = page.getByRole('combobox', { name: 'Modo de exploración' });
  await expect(route).toBeEnabled({ timeout: 60_000 });
  await expect(route).toHaveValue('Libre');
  await page.locator('#help-toggle').click();
  // La bibliografía se consulta en otra pestaña sin navegar fuera del caso.
  const original = page.url();
  const [library] = await Promise.all([page.waitForEvent('popup'), page.locator('#sources').press('Enter')]);
  await expect(library).toHaveURL(/\/referencias\.html$/);
  await expect(library.locator('canvas,script')).toHaveCount(0);
  await expect(library.locator('[data-ref]')).toHaveCount(17);
  const qlus = library.locator('[data-ref="mongodi-qlus-2024"]');
  await expect(qlus).toBeVisible();
  await library.getByRole('link', { name: 'BLUE', exact: true }).press('Enter');
  await expect(library).toHaveURL(/#blue$/);
  await expect(library.locator('nav a[href="#blue"]')).toHaveCSS('font-weight', '700');
  await expect(qlus).toBeHidden();
  await expect(library.locator('[data-ref="lichtenstein-blue-2008"]')).toBeVisible();
  await library.close();
  await page.bringToFront();
  await expect(page).toHaveURL(original);
  await expect(route).toHaveValue('Libre');
  await page.keyboard.press('Escape');
  await expect(page.locator('#help-toggle')).toBeFocused();
  await expect(page.locator('.zone')).toHaveText(['D1anterior', 'D4lateral', 'D6posterior', 'I1anterior', 'I4lateral', 'I6posterior']);
  await expect(page.locator('.zones-head')).toBeVisible();
  await expect(page.locator('.zones-head > span:visible')).toHaveText(['Anterior', 'Lateral', 'Posterior']);
  await expect(page.locator('.zone small:visible')).toHaveCount(0);
  await expect(page.locator('#blue-toggle')).toBeVisible();
  const solution = page.locator('#conclude');
  await solution.click();
  const sheet = page.locator('#conclusion');
  await expect(sheet.locator('.verdict')).toContainText('Pulmón normal');
  await expect(sheet.locator('input')).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Ampliar' }).click();
  await sheet.getByRole('combobox').selectOption({ label: 'Diagnóstico diferencial' });
  await expect(sheet.locator('.why')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('#patient-button').click();
  await page.getByRole('option', { name: /Paciente 2/ }).click();
  await expect(page.locator('#patient-name')).toHaveText('Paciente 2', { timeout: 60000 });
  await expect(page.locator('#history')).toBeHidden();
  await page.locator('#history-toggle').click();
  await expect(page.locator('#history .callout')).toContainText('edema pulmonar cardiogénico', { timeout: 60_000 });
  await page.locator('#history').getByRole('button', { name: 'Exploración', exact: true }).click();
  await expect(page.locator('#history .facts')).toContainText('105/65 mmHg');
  await page.getByRole('button', { name: 'Explorar', exact: true }).click();
  await zone(page, 'D4').click();
  await expect(page.locator('#vitals dd')).toHaveText(['90 %', '24/min']);
  const layers = page.locator('[data-action=layers]');
  // En Libre, la franja superior no intercepta la exploración entre mandos.
  const views = (await page.locator('.tx-views').boundingBox())!;
  const tools = (await page.locator('.tx-tools').boundingBox())!;
  expect(Math.min(views.height, tools.height)).toBeGreaterThanOrEqual(44);
  expect(tools.x).toBeGreaterThan(views.x + views.width);
  expect(
    await page
      .locator('.thorax-canvas')
      .evaluate(
        (canvas, [x, y]) => document.elementFromPoint(x, y) === canvas,
        [(views.x + views.width + tools.x) / 2, views.y + views.height / 2],
      ),
  ).toBe(true);
  const pending = page.locator('.tx-tag[data-state=idle]:not([data-grade]):visible');
  await expect(pending).toHaveCount(0);
  await layers.press('Enter');
  const labels = page.getByRole('checkbox', { name: 'Todos los rótulos' });
  await labels.press('Space');
  await expect(pending.first()).toBeVisible();
  await labels.press('Space');
  await labels.press('Escape');
  await expect(layers).toBeFocused();
  await expect(pending).toHaveCount(0);
  const fine = page.locator('[data-action=fine]');
  await fine.press('Enter');
  const pad = page.getByRole('group', { name: 'Mover la sonda 5 mm' });
  await expect(pad.getByRole('button')).toHaveCount(4);
  for (const control of await page.locator('.tx-pad button, .tx-levels input').all()) {
    await expect(control).toBeInViewport({ ratio: 1 });
    const box = (await control.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40);
  }
  await pad.getByRole('button').first().press('Escape');
  await expect(fine).toBeFocused();
  await expect(pad).toBeHidden();
  const immersive = page.locator('#immerse');
  const image = page.locator('#sector-wrap');
  await expect(page.locator('.bar #immerse')).toBeVisible();
  await expect(page.locator('.shortcuts')).toBeHidden();
  const width = await image.evaluate((el) => el.clientWidth);
  // El portátil deja al menos tres cuartos del ancho a la imagen en Libre.
  expect(width).toBeGreaterThanOrEqual(page.viewportSize()!.width * 0.75);
  await immersive.click();
  await expect(image).toBeFocused();
  await expect(route).toBeHidden();
  expect(await image.evaluate((el) => el.clientWidth)).toBeGreaterThan(width);
  const liveHeight = await image.evaluate((el) => el.clientHeight);
  await expect(measure(page)).toContainText('D4');
  await measured(page);
  await expect(page.locator('#reading .card')).toBeVisible();
  expect(await image.evaluate((el) => el.clientHeight)).toBe(liveHeight);
  const sector = (await image.boundingBox())!;
  const reading = (await page.locator('#reading').boundingBox())!;
  expect(reading.y).toBeGreaterThanOrEqual(sector.y + sector.height);
  const grade = page.locator('#reading .grade');
  await expect(grade).toHaveAccessibleName(/^Grado [0-3]$/);
  expect(await grade.evaluate((el) => getComputedStyle(el, '::before').content)).toContain('Grado');
  const value = await grade.innerText();
  const explanation = page.getByRole('link', { name: 'Interpretar grado ' + value });
  const [guide] = await Promise.all([page.waitForEvent('popup'), explanation.press('Enter')]);
  await expect(guide).toHaveURL(new RegExp('referencias[.]html#grado-' + value + '$'));
  await expect(guide.locator('article:visible h2')).toContainText('Grado ' + value);
  await guide.getByRole('link', { name: 'Líneas B y ocupación pleural' }).click();
  await expect(guide.locator('[data-ref="volpicelli-actualizacion-2026"]')).toBeVisible();
  await guide.close();
  await page.bringToFront();
  await expect(grade).toHaveText(value);
  await expect(measure(page)).toContainText('D4');
  await page.keyboard.press('Escape');
  await expect(immersive).toBeFocused();
  await expect(page.locator('#reading .card')).toBeVisible();
  await page.keyboard.press('i');
  await expect(immersive).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Space');
  await expect(page.locator('#cine-bar')).toBeVisible();
  await immersive.click();
  await expect(page.locator('#freeze')).toBeFocused();
  await expect(route).toBeVisible();
  await expect(page.locator('#cine-bar')).toBeVisible();
  await page.locator('#freeze').click();
  await route.selectOption('12 zonas');
  await expect(immersive).toBeHidden();
  await expect(explanation).toHaveCount(0);
  await expect(page.locator('#vitals dd')).toHaveCount(5);
  await expect(page.locator('.zone')).toHaveCount(12);
  await expect(page.locator('#exam-progress')).toHaveText('1 de 12 zonas');
  await solution.click();
  await expect(sheet.locator('.verdict')).toContainText('edema pulmonar cardiogénico');
  await page.keyboard.press('Escape');
  await route.selectOption('Examen');
  await expect(page.locator('#exam-progress')).toHaveText('1 de 12 zonas');
  await solution.click();
  await expect(sheet.locator('fieldset')).toBeVisible();
  await expect(sheet.locator('.verdict')).toHaveCount(0);
  expect(errors).toEqual([]);
});
