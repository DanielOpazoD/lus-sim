import { EQUIPMENT_LIMITS, type EquipmentCommand } from '../app/equipment';
import type { Simulator } from '../app/simulator';
import { $, ControlSet, setText, slider } from './controls';
import { formatDb, formatDepthMm } from './format';

/**
 * Profundidad y ganancia en la barra (decisión 59): dos deslizadores directos con su valor. Donde no caben (el teléfono), un botón
 * enseña los dos valores y los abre encima de la barra; los tapa o los enseña la hoja de estilos.
 */
export function bindImageControls(getSim: () => Simulator, dispatch: (cmd: EquipmentCommand) => void): { sync(): void } {
  const host = $('image-controls');
  const toggle = $<HTMLButtonElement>('image-toggle');
  const depth = $('image-depth');
  const gain = $('image-gain');
  const shown = () => getSim().displayed.bmode;
  const controls = new ControlSet();
  controls.track(
    slider(host, {
      label: 'Profundidad',
      ...EQUIPMENT_LIMITS.depthMm,
      get: () => shown().depthMm,
      set: (v) => dispatch({ type: 'bmode', patch: { depthMm: v } }),
      format: formatDepthMm,
    }),
  );
  controls.track(
    slider(host, {
      label: 'Ganancia',
      ...EQUIPMENT_LIMITS.gainDb,
      get: () => shown().gainDb,
      set: (v) => dispatch({ type: 'bmode', patch: { gainDb: v } }),
      format: formatDb,
    }),
  );
  const setOpen = (open: boolean, focus = false) => {
    if ((toggle.getAttribute('aria-expanded') === 'true') === open) return;
    toggle.setAttribute('aria-expanded', String(open));
    host.classList.toggle('open', open);
    if (focus) (open ? host.querySelector('input') : toggle)?.focus();
  };
  toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true', true));
  document.addEventListener('pointerdown', (e) => {
    const target = e.target as Node;
    if (!host.contains(target) && !toggle.contains(target)) setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || toggle.getAttribute('aria-expanded') !== 'true') return;
    setOpen(false, true);
    e.preventDefault(); // un Escape cierra una sola cosa
  });
  return {
    sync: () => {
      controls.sync();
      setText(depth, formatDepthMm(shown().depthMm));
      setText(gain, formatDb(shown().gainDb));
      if (getSim().frozen) setOpen(false);
    },
  };
}
