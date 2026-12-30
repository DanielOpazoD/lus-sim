import { expect, test, type Page } from '@playwright/test';
import { AnatomyScene } from '../src/anatomy/scene';
import { observe } from '../src/app/heartFailure';
import { zoneCenter, zoneSpan } from '../src/app/probeLocation';
import { CASES } from '../src/cases';
import { empyemaLesions } from '../src/cases/lesions';
import { protocolById, siteScore, type SiteObservation } from '../src/lus/protocols';
import { patience } from './support/software';

/**
 * El neumotórax (decisión 79) y el derrame complejo (decisión 80) en la imagen de la GPU, leídos como los lee «Medir zona»: el deslizamiento,
 * el punto pulmonar y lo que hay dentro del líquido. Las medidas sobre cuadros sintéticos, en `src/validation/pneumothorax.test.ts`.
 */
async function boot(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  await page.goto('/?e2e=1&corazon=0');
  await expect(page.locator('#status')).toContainText(/\d+ fps/, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 60_000 }).toBe('object');
  return errors;
}
/** El centro de una zona de un paciente, en radianes y mm. */
const center = (n: number, zone: string) => {
  const scene = new AnatomyScene(CASES[n - 1].patient());
  return zoneCenter(
    scene,
    zoneSpan(
      scene,
      protocolById('lus12').zones.find((z) => z.id === zone)!,
    ),
  );
};
async function read(page: Page, at: { phi: number; z: number }, yaw = 0): Promise<SiteObservation> {
  const clip = await page.evaluate(
    (pose) => {
      const c = window.__lusTest!.bLineClip({ pose });
      return { ...c, clip: { ...c.clip, whiteFraction: c.clip.whiteFraction || 0 } };
    },
    { ...at, yaw, lift: 0, rock: 0, tilt: 0 },
  );
  return observe(clip);
}

test('con aire entre las pleuras no se desliza, no hay líneas B y la zona no lleva grado; al otro lado, todo normal', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await boot(page);
  // con 300 mL el borde del pulmón entra por abajo en la zona inferior durante parte de la respiración, y ahí sí hay punto pulmonar
  await page.evaluate(() => window.__lusTest!.setLungLesions({ pneumothorax: { rightMl: 500, leftMl: 0 } }, 'supine'));
  for (const zone of ['right-ant-sup', 'right-ant-inf']) {
    const o = await read(page, center(1, zone));
    expect(o.sliding, zone).toBe('absent');
    // sin lectura no hay grado: la zona queda «no evaluable» (`app/exam.ts`)
    expect(o.unread, zone).toBe('air');
  }
  for (const zone of ['left-ant-sup', 'left-ant-inf']) {
    const o = await read(page, center(1, zone));
    expect(o.sliding, zone).toBe('present');
    expect(siteScore(o), zone).toBe(0);
  }
  expect(errors).toEqual([]);
});

test('el punto pulmonar: al ir hacia la axila la pleura pasa de quieta a deslizarse, y en medio se ven las dos', async ({ page }) => {
  test.setTimeout(patience(400_000));
  const errors = await boot(page);
  await page.evaluate(() => window.__lusTest!.setLungLesions({ pneumothorax: { rightMl: 300, leftMl: 0 } }, 'supine'));
  // con la sonda a lo largo del espacio, en el mapa pleural: con 300 mL el aire acaba ahí entre 150 y 165 mm de la línea media
  const seen: (string | undefined)[] = [];
  for (const u of [-130, -140, -150, -160, -170, -180]) {
    const pose = await page.evaluate((u) => {
      window.__lusTest!.goToPleura(u, 85, 90);
      const { phi, z, yaw } = window.__lusTest!.sim().pose;
      return { phi, z, yaw };
    }, u);
    seen.push((await read(page, pose, pose.yaw)).sliding);
  }
  expect(
    seen.find((s) => s),
    seen.join(),
  ).toBe('absent');
  expect(seen).toContain('lungPoint');
  expect(seen.at(-1), seen.join()).toBe('present');
  // un solo cambio: quieta, el punto, y desde ahí se desliza
  const order = ['absent', 'lungPoint', 'present'];
  const ranks = seen.filter((s) => s).map((s) => order.indexOf(s!));
  expect(ranks, seen.join()).toEqual([...ranks].sort((a, b) => a - b));
  // la costilla que entra en el plano al respirar cambia lo que hay bajo la línea, pero no es el pulmón: aquí todo es aire
  const { phi, z } = await page.evaluate(() => (window.__lusTest!.goToPleura(-90, 85, 90), window.__lusTest!.sim().pose));
  expect((await read(page, { phi, z }, 1.8)).sliding).not.toBe('present');
  expect(errors).toEqual([]);
});

test('el derrame complejo se reconoce, el simple no se confunde con él', async ({ page }) => {
  test.setTimeout(patience(400_000));
  const errors = await boot(page);
  const lesions = (content: object) => ({ effusion: { rightMl: 900, leftMl: 0, ...content } });
  const zones = ['right-lat-bas', 'right-post-bas'];
  for (const [what, content, complex] of [
    ['limpio', {}, false],
    ['con tabiques', { septation: 1 }, true],
    ['tabiques y detrito', { septation: 1, debris: 1 }, true],
    ['paciente 6', empyemaLesions().effusion!, true],
  ] as const) {
    await page.evaluate((l) => window.__lusTest!.setLungLesions(l, 'sitting'), lesions(content));
    const read3 = [];
    for (const zone of zones) read3.push(await read(page, center(6, zone)));
    expect(
      read3.some((o) => o.effusion),
      what,
    ).toBe(true);
    expect(
      read3.some((o) => o.complexEffusion === true),
      what,
    ).toBe(complex);
  }
  expect(errors).toEqual([]);
});
