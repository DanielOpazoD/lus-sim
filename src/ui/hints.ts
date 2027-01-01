import { button, el } from './controls';
import './sheets.css';

const GAP = 12;

/**
 * Las tres pistas de la primera vez, ancladas a lo que explican. No bloquean la aplicación: se cierran con «Omitir», con Escape o al
 * abrir otra cosa, y no vuelven. Reciben el foco y lo devuelven.
 */
export function runHints(done: () => void): void {
  if (document.querySelector('.coach')) return;
  const steps = document.querySelectorAll<HTMLElement>('[data-step]');
  const coach = el('div', 'coach');
  coach.setAttribute('role', 'dialog');
  coach.setAttribute('aria-modal', 'false');
  coach.setAttribute('aria-label', 'Primeros pasos');
  const title = el('strong');
  const text = el('p');
  text.setAttribute('role', 'status');
  text.id = 'coach-text';
  coach.setAttribute('aria-describedby', text.id);
  const step = el('span', 'coach-step');
  const foot = el('div', 'coach-foot');
  coach.append(title, text, foot);
  foot.append(step);
  let at = 0;
  let marked: Element | null = null;
  const from = document.activeElement as HTMLElement | null;
  const skip = button(foot, 'Omitir', () => finish(), 'link');
  const next = button(foot, 'Siguiente', () => (++at < steps.length ? show() : finish()), 'btn pri');

  const place = () => {
    const box = steps[at].getBoundingClientRect();
    const { width, height } = coach.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    // al lado si cabe (el carril del escritorio); si no, encima o debajo
    const beside = box.right + GAP + width < vw && box.width < vw * 0.6;
    const above = box.top - GAP - height > 0;
    const x = beside ? box.right + GAP : box.left + box.width / 2 - width / 2;
    const y = beside ? box.top + box.height / 2 - height / 2 : above ? box.top - GAP - height : box.bottom + GAP;
    coach.style.left = `${Math.max(GAP, Math.min(vw - width - GAP, x))}px`;
    coach.style.top = `${Math.max(GAP, Math.min(vh - height - GAP, y))}px`;
    coach.dataset.side = beside ? 'right' : above ? 'top' : 'bottom';
  };
  const show = () => {
    marked?.classList.remove('coached');
    marked = steps[at];
    marked?.classList.add('coached');
    title.textContent = steps[at].dataset.step!;
    text.textContent = steps[at].dataset.hint!;
    step.textContent = `${at + 1} de ${steps.length}`;
    skip.hidden = at === steps.length - 1;
    next.textContent = at === steps.length - 1 ? 'Empezar' : 'Siguiente';
    place();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    e.preventDefault();
    finish();
  };
  const elsewhere = (e: FocusEvent) => {
    if ((e.target as Element).closest('.sheet, .options')) finish();
  };
  const finish = () => {
    marked?.classList.remove('coached');
    if (coach.contains(document.activeElement)) from?.focus({ preventScroll: true });
    coach.remove();
    window.removeEventListener('resize', place);
    document.removeEventListener('keydown', key, true);
    document.removeEventListener('focusin', elsewhere);
    done();
  };
  document.body.append(coach);
  window.addEventListener('resize', place);
  document.addEventListener('keydown', key, true);
  document.addEventListener('focusin', elsewhere);
  show();
  next.focus({ preventScroll: true });
}
