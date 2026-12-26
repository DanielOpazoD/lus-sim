import { test } from '@playwright/test';
test('gpu', async ({ page }) => {
  await page.goto('/?e2e=1&corazon=0');
  await page.waitForFunction(() => !!window.__lusTest, null, { timeout: 120_000 });
  const r = await page.evaluate(() => { const gl = window.__lusTest!.sim().renderer.gl; const e = gl.getExtension('WEBGL_debug_renderer_info')!; return [gl.getParameter(e.UNMASKED_RENDERER_WEBGL), gl.getSupportedExtensions()!.join(' ')]; });
  console.log('GPU', r.join('\n'));
  console.log('CUADRO ms', await page.evaluate(() => window.__lusTest!.frameCostMs(20)));
});
