import { expect, it, vi } from 'vitest';
import { AnatomyScene } from '../anatomy/scene';
import { caseById } from '../cases';

const { load } = vi.hoisted(() => ({ load: vi.fn(() => Promise.resolve()) }));
// el código de las lesiones nunca llega: como con la descarga caída
vi.mock('../anatomy/organs/lungLesionRuntime', () => ({ lungLesionRuntime: () => null, loadLungLesions: load }));

it('la escena pide el código de las lesiones una vez por ficha, no en cada cuadro, y otra vez con el siguiente paciente', () => {
  const scene = new AnatomyScene(caseById('patient-1').patient());
  const three = caseById('patient-3').patient();
  for (let frame = 0; frame < 5; frame++) expect(scene.syncLungLesions(three)).toBe(false);
  expect(load).toHaveBeenCalledTimes(1);
  const four = caseById('patient-4').patient();
  for (let frame = 0; frame < 5; frame++) scene.syncLungLesions(four);
  expect(load).toHaveBeenCalledTimes(2);
});
