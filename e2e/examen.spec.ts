import { expect, test, type Page } from '@playwright/test';
import { AnatomyScene } from '../src/anatomy/scene';
import { observe, observeAt } from '../src/app/heartFailure';
import { locateProbe, spanPhi, zoneCenter, zoneHeights, zoneSpan, type ProbeLocation } from '../src/app/probeLocation';
import { CASES } from '../src/cases';
import { protocolById, siteScore, type SiteObservation } from '../src/lus/protocols';
import { GPU, MEASURED_MS, patience } from './support/software';

/**
 * Lo que el examen no debe inventar (decisión 64), con el detector de verdad sobre la imagen de la GPU: los sitios y los mandos en los que
 * alguna vez leyó algo que no había. El recorrido entero está en `bancoDetector.spec.ts`, que se corre a mano.
 */
async function start(page: Page, n = 1, heart = false): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(heart ? '/?e2e=1' : '/?e2e=1&corazon=0');
  await expect(page.locator('#thorax-navigator')).toHaveAttribute('data-ready', 'true', { timeout: 120_000 });
  await page.locator('#route').selectOption('Examen', { timeout: 120000 });
  await expect(page.locator('.zone')).toHaveCount(12, { timeout: 60_000 });
  if (n > 1) {
    await page.locator('#patient-button').click();
    await page.getByRole('option', { name: new RegExp(`Paciente ${n}`) }).click();
    await page.getByRole('dialog', { name: 'Historia' }).getByRole('button', { name: 'Explorar' }).click({ timeout: 60_000 });
  }
  await expect(page.locator('#hud-tl')).toContainText(`Paciente ${n}`);
  return errors;
}

/** La pose de una zona: su centro o las fracciones de su anchura y su altura, con giro (°). */
function poses(patient: number) {
  const scene = new AnatomyScene(CASES[patient - 1].patient());
  const zone = (id: string) => protocolById('lus12').zones.find((z) => z.id === id)!;
  return {
    center: (id: string) => zoneCenter(scene, zoneSpan(scene, zone(id))),
    at: (id: string, a: number, b: number) => {
      const span = zoneSpan(scene, zone(id));
      const theta = span.thetaMin + a * (span.thetaMax - span.thetaMin);
      const [top, bottom] = zoneHeights(scene, span, theta);
      return { phi: spanPhi(span, theta), z: top + b * (bottom - top) };
    },
  };
}
/** Un clip en una pose, leído como lo lee «Medir zona». */
async function read(page: Page, at: { phi: number; z: number }, yawDeg = 0, place?: ProbeLocation): Promise<SiteObservation> {
  const clip = await page.evaluate(
    (pose) => {
      const c = window.__lusTest!.bLineClip({ pose });
      // NaN no pasa por JSON: el conteo de un cuadro sin leer va aparte
      return { clip: { ...c.clip, whiteFraction: c.clip.whiteFraction || 0 }, solid: c.solid, sliding: c.sliding };
    },
    { ...at, yaw: (yawDeg * Math.PI) / 180, lift: 0, rock: 0, tilt: 0 },
  );
  return place ? observeAt(place, clip) : observe(clip);
}

/** El pulmón sano se lee como tal en todos los clips: ni consolidación, ni derrame, ni un grado que no sea 0. */
function allHealthy(clips: readonly [string, SiteObservation][]): void {
  for (const [where, o] of clips) {
    expect(o.consolidation, where).toBe(false);
    expect(o.effusion, where).toBe(false);
    expect(siteScore(o), where).toBe(0);
  }
}

test('paciente 1, sano: con la sonda paralela a las costillas no hay una consolidación', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await start(page);
  // sentado, que es como se examina la espalda: el pulmón baja y la pleura cruza el sector en cuesta
  await page.evaluate(() => void (window.__lusTest!.sim().patient.position = 'sitting'));
  const { center } = poses(1);
  const clips: [string, SiteObservation][] = [];
  for (const id of ['right-post-bas', 'left-post-bas'])
    for (const yaw of GPU ? [-75, -72, -69, 66, 69, 72, 84] : [-72, 69]) clips.push([`${id} ${yaw}°`, await read(page, center(id), yaw)]);
  allHealthy(clips);
  expect(errors).toEqual([]);
});

test('paciente 1, sano: en la espalda alta, la punta de la escápula no es una consolidación', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await start(page);
  await page.evaluate(() => void (window.__lusTest!.sim().patient.position = 'sitting'));
  const { center } = poses(1);
  const clips: [string, SiteObservation][] = [];
  // la espalda alta, 5 mm hacia la cabeza y en transversal: la punta de la escápula da la profundidad y la pleura está mucho más honda
  const c = center('right-post-sup');
  for (const yaw of [-90, 90]) clips.push([`right-post-sup ${yaw}°`, await read(page, { ...c, z: c.z + 5 }, yaw)]);
  allHealthy(clips);
  expect(errors).toEqual([]);
});

test('paciente 1, sano: el borde del pulmón sobre el corazón no es un derrame', async ({ page }) => {
  test.setTimeout(patience(420_000));
  // aquí el corazón es lo que se pone a prueba: se espera a que llegue, que es cuando se registran los ganchos
  const errors = await start(page, 1, true);
  await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 240_000 }).toBe('object');
  const { at } = poses(1);
  const clips: [string, SiteObservation][] = [];
  for (const a of [0.01, 0.08, 0.15])
    for (const b of GPU ? [0.5, 0.7, 0.9] : [0.7]) clips.push([`left-ant-inf ${a}, ${b}`, await read(page, at('left-ant-inf', a, b))]);
  allHealthy(clips);
  expect(errors).toEqual([]);
});

test('paciente 1, sano: junto al esternón, la base del cuello no es una consolidación ni un derrame', async ({ page }) => {
  test.setTimeout(patience(420_000));
  const errors = await start(page);
  const { at } = poses(1);
  const scene = new AnatomyScene(CASES[0].patient());
  const clips: [string, SiteObservation][] = [];
  for (const id of GPU ? ['left-ant-sup', 'right-ant-sup'] : ['left-ant-sup'])
    for (const a of GPU ? [0.03, 0.06, 0.08] : [0.06])
      for (const b of GPU ? [0, 0.02, 0.04] : [0]) {
        const pose = at(id, a, b);
        clips.push([`${id} ${a}, ${b}`, await read(page, pose, 0, locateProbe(scene, pose))]);
      }
  allHealthy(clips);
  expect(errors).toEqual([]);
});

test('paciente 3: girar la sonda no esconde la consolidación de la base derecha', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await start(page, 3);
  const { center } = poses(3);
  for (const id of ['right-lat-bas', 'right-post-bas'])
    for (const yaw of GPU ? [-90, -45, 0, 45, 90] : [-45, 90]) {
      const o = await read(page, center(id), yaw);
      expect(o.consolidation, `${id} ${yaw}°: ${JSON.stringify(o)}`).toBe(true);
    }
  expect(errors).toEqual([]);
});

test('paciente 2: donde el derrame tapa el pulmón no hay un 0, sino «el líquido no deja contar»', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await start(page, 2);
  await page.evaluate(() => void (window.__lusTest!.sim().patient.position = 'sitting'));
  const { at } = poses(2);
  const why: (string | undefined)[] = [];
  // el último espacio de la base derecha: casi todo líquido, con los haces del pulmón de detrás a la vista
  for (const a of [0.3, 0.5, 0.7])
    for (const b of GPU ? [0.7, 0.8, 0.9] : [0.8]) {
      const o = await read(page, at('right-post-bas', a, b));
      expect(o.effusion, `${a}, ${b}`).toBe(true);
      why.push(o.unread);
      // se lee si hay tres líneas B; si no, no se sabe
      if (!o.unread) expect(siteScore(o), `${a}, ${b}`).toBeGreaterThan(0);
    }
  expect(why).toContain('effusion');
  expect(errors).toEqual([]);
});

test('la composición, el rango dinámico y la ganancia cambian cómo se ve la imagen, no lo que se mide', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await start(page, 3);
  const measure = async (code: string): Promise<string> => {
    await page.locator('.zone', { hasText: code }).click();
    await expect(page.locator('#measure')).toHaveText(`Medir zona ${code}`);
    await page.locator('#measure').click();
    await expect(page.locator('#reading')).toContainText(`${code} · `, { timeout: MEASURED_MS });
    return page.locator('#reading').innerText();
  };
  const settings = page.getByRole('dialog', { name: 'Ajustes' });
  const set = async (label: string, value: string): Promise<void> => page.getByLabel(label, { exact: true }).first().fill(value);
  const changes: [string, () => Promise<void>][] = [
    ['Composición', async () => settings.getByRole('switch', { name: 'Composición' }).check()],
    ['rango dinámico de 40 dB', async () => set('Rango dinámico', '40')],
  ];
  for (const [what, change] of changes) {
    await page.locator('#settings-toggle').click();
    await expect(settings).toBeVisible();
    await change();
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();
    expect(await measure('D4'), what).toContain('Consolidación');
    // la izquierda está sana: antes, con la composición, aquí salía un error, y con 40 dB, «Imagen casi negra»
    expect(await measure('I4'), what).toContain('Sin patrón intersticial');
  }
  expect(await page.evaluate(() => window.__lusTest!.sim().bmode)).toMatchObject({ compound: true, dynamicRangeDb: 40 });
  expect(errors).toEqual([]);
});

test('sin sitio para ver bajo la pleura no hay un 0: pide más profundidad', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await start(page, 4);
  await page.locator('.zone', { hasText: 'I5' }).click();
  await expect(page.locator('#measure')).toHaveText('Medir zona I5');
  await page.locator('#image-toggle').click();
  await page.getByLabel('Profundidad', { exact: true }).fill('60');
  await page.locator('#measure').click();
  await expect(page.locator('#reading')).toContainText('Profundidad insuficiente', { timeout: MEASURED_MS });
  await expect(page.locator('.zone', { hasText: 'I5' })).not.toHaveAttribute('aria-label', /grado/);
  await expect(page.locator('.zone', { hasText: 'I5' })).toHaveAttribute('aria-label', /sin medir/);
  await expect(page.locator('#exam-progress')).toHaveText('0 de 12 zonas');
  await expect(page.locator('#conclude')).toBeDisabled();
  expect(errors).toEqual([]);
});
