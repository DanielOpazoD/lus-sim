import { expect, test } from '@playwright/test';
import { patience } from './support/software';

/**
 * El costo por cuadro espera a la GPU (decisión 40; O6: modo B a ≥ 30 FPS). `frameCostMs` mide el tiempo de pared de n cuadros
 * entre dos `finishForTiming`, que lee un píxel de la pantalla. Lo que se prueba en el navegador (SwiftShader en el CI, la GPU
 * real con `LUS_E2E_GPU=1`):
 *  - la lectura de sincronización espera: dibujar n cuadros pesados solo encola su trabajo (en la GPU real, ≈ 0,1 ms por
 *    cuadro) y la lectura no vuelve hasta que la GPU los termina, así que el tiempo sincronizado pasa con creces al de encolar.
 *    Sin la lectura (o con una que no espere), los dos serían iguales;
 *  - ninguna medida deja un error de WebGL: la sincronización de antes leía RGBA/UNSIGNED_BYTE del framebuffer ligado, que tras
 *    guardar un cuadro en el cine es la envolvente (R32F), y dejaba un `GL_INVALID_OPERATION` por medida.
 */
test('el costo por cuadro espera a la GPU y no deja errores de WebGL (decisión 40)', async ({ page }) => {
  test.setTimeout(patience(600_000));
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console: ${m.text()}`);
    if (m.type() === 'warning' && /WebGL: INVALID|GL_INVALID/.test(m.text())) problems.push(`warning: ${m.text()}`);
  });
  const tBoot = Date.now();
  await page.goto('/?e2e=1');
  // los ganchos llegan con el corazón horneado (decisión 49): su horneado, 41–43 s con SwiftShader en el M4 (los ganchos a
  // 117–120 s del arranque); en el CI pasaron de los 120 s
  await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 300_000 }).toBe('object');
  const bakeMs = await page.evaluate(() => window.__lusTest!.sim().renderer.heartBakeMs);
  console.log(`CORAZON ganchos a ${((Date.now() - tBoot) / 1000).toFixed(1)} s; horneado ${(bakeMs / 1000).toFixed(1)} s`);
  const r = await page.evaluate(() => {
    const hooks = window.__lusTest!;
    const sim = hooks.sim();
    const gl = sim.renderer.gl;
    // (decisión 42) todo en la vista de medida del BLUE superior, la misma pose que mide `frameCostMs` con `startPoint`
    hooks.goToMeasurementView('blueUpper');
    // seis veces: B es, desde que el medio va aparte (B0 y B1, `medium.ts`), un tercio de lo que era (0,47 ms frente a 1,44 en un M4)
    const times = 6;
    const heavy = { repeat: { pass: 'rawField' as const, times } };
    const n = 2;
    sim.render(heavy);
    sim.renderer.finishForTiming();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) sim.render(heavy);
    const t1 = performance.now();
    sim.renderer.finishForTiming();
    const t2 = performance.now();
    const light = hooks.frameCostMs(n, { startPoint: 'blueUpper' });
    const loaded = hooks.frameCostMs(n, { startPoint: 'blueUpper', repeatPass: 'rawField', repeatCount: times });
    return { enqueueMs: (t1 - t0) / n, syncedMs: (t2 - t0) / n, light, loaded, error: gl.getError(), noError: gl.NO_ERROR };
  });
  const tag = JSON.stringify(r);
  console.log(`FRAME_COST_JSON ${tag}`);
  // la lectura esperó a la GPU: al menos 3 veces lo que cuesta encolar los cuadros, y 1 ms más por cuadro
  expect(r.syncedMs, tag).toBeGreaterThan(3 * r.enqueueMs);
  expect(r.syncedMs - r.enqueueMs, tag).toBeGreaterThan(1);
  // la medida del gancho sigue a la carga de la GPU: el campo crudo seis veces más cuesta más
  expect(r.loaded, tag).toBeGreaterThan(r.light);
  expect(r.error, tag).toBe(r.noError);
  expect(problems).toEqual([]);
});
