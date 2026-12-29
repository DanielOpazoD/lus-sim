import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('el registro docente funciona sin red y distingue una omisión de una tarea iniciada', async ({ page, context }) => {
  const requests: string[] = [];
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url());
  });
  await context.setOffline(true);
  await page.setContent(await readFile(new URL('../tools/pilot/registro.html', import.meta.url), 'utf8'));
  const choose = (name: string, label: string) => page.locator(`select[name="${name}"]`).selectOption({ label });
  const press = (name: string) => page.getByRole('button', { name, exact: true }).press('Enter');
  await page.getByLabel('Revisión de LUS').fill('a1b2c3d');
  await choose('sesion', 'Estudiante de medicina');
  await choose('equipo', 'Portátil');
  await choose('entrada', 'Teclado');
  await press('Preparar sesión');
  await expect(page.getByRole('checkbox')).toBeFocused();
  // Solo el ensayo sin participantes puede iniciarse sin consentimiento.
  await choose('sesion', 'Ensayo técnico');
  await press('Preparar sesión');
  for (let n = 1; n <= 5; n++) {
    await expect(page.getByRole('heading')).toHaveText(`Tarea ${n} de 5`);
    if (n === 3) {
      await press('Iniciar tarea');
      await press('Detener');
      await choose('ejecucion', 'Completada');
      await choose('interpretacion', 'Concordante');
      await choose('ayuda', 'Ninguna');
      await choose('error', 'Ninguno');
      await choose('limite', 'Ninguna');
      await choose('signo', 'No observado');
      await press('Registrar tarea');
      await expect(page.getByLabel('Interpretación verbal')).toBeFocused();
      await choose('interpretacion', 'No evaluable');
      await press('Registrar tarea');
      await expect(page.getByLabel('Limitación principal')).toBeFocused();
      await choose('limite', 'Escenario ausente');
      await choose('signo', 'En D6');
      await press('Registrar tarea');
      await expect(page.getByLabel('Limitación principal')).toBeFocused();
      await choose('interpretacion', 'Concordante');
      await choose('limite', 'Ninguna');
    } else {
      await press('Omitir');
      await choose('limite', 'Equipo o navegador');
    }
    await press('Registrar tarea');
  }
  const wait = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Descargar JSON' }).press('Enter');
  const data: unknown = JSON.parse(await readFile(await (await wait).path(), 'utf8'));
  const omitted = (tarea: number) => ({ tarea, omitida: true, ms: null, limite: 'Equipo o navegador' });
  expect(data).toEqual({
    protocolo: 1,
    revision: 'a1b2c3d',
    sesion: 'Ensayo técnico',
    equipo: 'Portátil',
    entrada: 'Teclado',
    tareas: [
      omitted(1),
      omitted(2),
      {
        tarea: 3,
        omitida: false,
        ms: expect.any(Number) as unknown,
        ejecucion: 'Completada',
        interpretacion: 'Concordante',
        ayuda: 'Ninguna',
        error: 'Ninguno',
        limite: 'Ninguna',
        signo: 'En D6',
      },
      omitted(4),
      omitted(5),
    ],
  });
  page.once('dialog', (d) => void d.accept());
  await press('Descartar');
  await expect(page.getByLabel('Revisión de LUS')).toHaveValue('');
  await expect(page.getByRole('link')).toHaveCount(0);
  expect(requests).toEqual([]);
});
