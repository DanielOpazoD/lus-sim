import { LIFT_LIMITS_MM, type PatientPosition, type ProbePose } from '../../probe/probe';
import { wrapAngle } from './camera';
import { YawDial } from './dial';
import type { Box } from './zones';

/** Lo que se ve del cuerpo: la piel entera, la piel abierta alrededor de la sonda o la piel de vidrio con el esqueleto y las vísceras. */
export type LayerMode = 'piel' | 'ventana' | 'capas';
const LAYERS: [LayerMode, string, string][] = [
  ['piel', 'Piel', 'Superficie corporal'],
  ['ventana', 'Ventana', 'Costillas y pulmón bajo la sonda'],
  ['capas', 'Transparente', 'Esqueleto y órganos'],
];
/** Las vistas, por el acimut de la cámara (rad). Derecho e izquierdo son los del paciente. */
const VIEWS = [
  { id: 'front', label: 'Anterior', short: 'Ant.', azimuth: Math.PI / 2 },
  { id: 'right', label: 'Derecho', short: 'Der.', azimuth: Math.PI },
  { id: 'left', label: 'Izquierdo', short: 'Izq.', azimuth: 0 },
  { id: 'back', label: 'Posterior', short: 'Post.', azimuth: -Math.PI / 2 },
] as const;
export interface ControlActions {
  view(azimuth: number): void;
  center(): void;
  layer(mode: LayerMode): void;
  zones(visible: boolean): void;
  plane(visible: boolean): void;
  posture(position: PatientPosition): void;
  turn(yaw: number): void;
  nudge(around: number, cranial: number): void;
  adjust(part: Partial<Pick<ProbePose, 'rock' | 'tilt' | 'lift'>>): void;
}

const ICONS = {
  layers: 'M12 4 3.5 8.5 12 13l8.5-4.5zM3.5 12.2 12 16.7l8.5-4.5M3.5 15.9l8.5 4.5 8.5-4.5',
  center: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  sitting: 'M9 4.5a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6zM9 10.5v5h5.5V20M9 12.5h4.5M6 12v7',
  supine: 'M5.5 8.5a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6zM3 16h18M9.5 11.5H17a3 3 0 0 1 3 3V16M9.5 11.5V16',
  adjust: 'M4 8h9M17 8h3M4 16h3M11 16h9M15 6v4M9 14v4',
  up: 'm6 14 6-6 6 6',
  right: 'm10 6 6 6-6 6',
  down: 'm6 10 6 6 6-6',
  left: 'm14 6-6 6 6 6',
} as const;
function icon(name: keyof typeof ICONS): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
}

const DEG = Math.PI / 180;
interface Slider {
  key: 'rock' | 'tilt' | 'lift';
  input: HTMLInputElement;
  output: HTMLOutputElement;
}

export interface ControlState {
  position: PatientPosition;
  frozen: boolean;
  pose: ProbePose;
}

/** Los mandos que flotan sobre el modelo. No guardan estado: muestran el que les dan y piden los cambios. */
export class ThoraxControls {
  readonly root = document.createElement('div');
  readonly canvas = document.createElement('canvas');
  readonly tags = document.createElement('div');
  readonly footer = document.createElement('div');
  readonly top = document.createElement('div');
  private readonly tools: HTMLElement;
  private readonly abort = new AbortController();
  private readonly dial: YawDial;
  private readonly title: HTMLElement;
  private readonly place: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly status: HTMLElement;
  private readonly views: HTMLButtonElement[];
  private readonly viewLabel: HTMLElement;
  private readonly posture: HTMLButtonElement;
  private readonly sliders: Slider[] = [];
  private readonly moving: HTMLButtonElement[] = [];
  private readonly layerInputs: HTMLInputElement[] = [];
  private noticeTimer = 0;
  private position: PatientPosition = 'supine';

  constructor(private readonly actions: ControlActions) {
    const { root, canvas, tags, footer, top } = this;
    const { signal } = this.abort;
    root.className = 'tx';
    canvas.className = 'thorax-canvas';
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-roledescription', 'modelo 3D');
    canvas.setAttribute(
      'aria-label',
      'Tórax y sonda. Flechas: mover la sonda; con Mayúsculas, de milímetro en milímetro. Q y E: girarla. Más y menos: acercar. Inicio: centrar.',
    );
    tags.className = 'tx-tags';
    tags.setAttribute('aria-hidden', 'true');

    const button = (parent: HTMLElement, className: string, label: string, html: string, action: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = className;
      b.innerHTML = html;
      if (label) {
        b.setAttribute('aria-label', label);
        b.title = label;
      }
      b.addEventListener('click', action, { signal });
      parent.append(b);
      return b;
    };
    const el = (parent: HTMLElement, tag: string, className: string) => {
      const node = document.createElement(tag);
      node.className = className;
      parent.append(node);
      return node;
    };

    top.className = 'tx-top';
    const views = el(top, 'div', 'tx-views tx-glass');
    const camera = el(root, 'div', 'tx-camera tx-glass');
    const opener = button(views, 'tx-icon', '', '<span>Vista</span>' + icon('down'), () => toggle(camera));
    opener.dataset.action = 'views';
    opener.title = 'Vista del tórax';
    this.viewLabel = opener.querySelector('span')!;
    camera.id = 'tx-views';
    camera.setAttribute('role', 'group');
    camera.setAttribute('aria-label', 'Vista del tórax');
    const select = (action: () => void) => {
      action();
      toggle(null);
      opener.focus({ preventScroll: true });
    };
    this.views = VIEWS.map((v) => {
      const b = button(camera, '', v.label, `<span>${v.label}</span><span aria-hidden="true">${v.short}</span>`, () =>
        select(() => actions.view(v.azimuth)),
      );
      b.dataset.view = v.id;
      if (v.id === 'right' || v.id === 'left') b.title = `Lado ${v.label.toLowerCase()} del paciente`;
      return b;
    });
    button(camera, 'tx-icon', 'Centrar en la sonda', icon('center') + 'Centrar en la sonda', () =>
      select(() => actions.center()),
    ).dataset.action = 'center';

    const tools = el(root, 'div', 'tx-tools tx-glass');
    this.tools = tools;
    const menu = document.createElement('div');
    this.posture = button(tools, 'tx-icon', 'Postura', icon('supine'), () =>
      actions.posture(this.position === 'sitting' ? 'supine' : 'sitting'),
    );
    this.posture.dataset.action = 'posture';

    const layers = button(tools, 'tx-icon', 'Capas', icon('layers') + 'Capas', () => toggle(menu));
    layers.dataset.action = 'layers';

    menu.className = 'tx-menu tx-glass';
    menu.id = 'tx-layers';
    menu.setAttribute('role', 'group');
    menu.setAttribute('aria-label', 'Capas');
    const choice = (type: 'radio' | 'checkbox', name: string, note: string, change: (on: boolean) => void) => {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = type;
      const text = document.createElement('span');
      text.append(name);
      if (note) {
        label.title = note;
        el(text, 'small', '').textContent = note;
      }
      label.append(input, text);
      input.addEventListener('change', () => change(input.checked), { signal });
      menu.append(label);
      return input;
    };
    for (const [mode, name, note] of LAYERS) {
      const input = choice('radio', name, note, () => actions.layer(mode));
      input.name = 'tx-layer';
      input.value = mode;
      this.layerInputs.push(input);
    }
    const zones = choice('checkbox', 'Zonas', '', (on) => actions.zones(on));
    zones.value = 'zones';
    const plane = choice('checkbox', 'Plano de corte', '', (on) => actions.plane(on));
    plane.value = 'plane';
    zones.checked = plane.checked = true;
    footer.className = 'tx-foot tx-glass';
    const where = el(footer, 'div', 'tx-where');
    this.title = el(where, 'strong', '');
    this.place = el(where, 'span', 'tx-place');
    this.detail = el(where, 'span', 'tx-detail');
    const fine = document.createElement('div');
    const more = button(footer, 'tx-icon', 'Sonda, ajuste fino', icon('adjust') + 'Sonda', () => toggle(fine));
    more.dataset.action = 'fine';
    this.dial = new YawDial((yaw) => actions.turn(yaw), signal);
    footer.append(this.dial.root);

    fine.className = 'tx-fine';
    fine.id = 'tx-fine';
    const pad = el(fine, 'div', 'tx-pad');
    pad.setAttribute('role', 'group');
    pad.setAttribute('aria-label', 'Mover la sonda 5 mm');
    const step = (name: 'up' | 'right' | 'down' | 'left', label: string, around: number, cranial: number) => {
      const b = button(pad, `tx-icon tx-${name}`, label, icon(name), () => actions.nudge(around, cranial));
      this.moving.push(b);
    };
    step('up', 'En sentido craneal', 0, 5);
    step('left', 'A la izquierda de la pantalla', 5, 0);
    step('right', 'A la derecha de la pantalla', -5, 0);
    step('down', 'En sentido caudal', 0, -5);
    const levels = el(fine, 'div', 'tx-levels');
    const slider = (key: Slider['key'], name: string, min: number, max: number) => {
      const label = el(levels, 'label', '');
      el(label, 'span', '').textContent = name;
      const output = document.createElement('output');
      const input = document.createElement('input');
      input.type = 'range';
      Object.assign(input, { min: String(min), max: String(max), step: '1' });
      input.dataset.adjust = key;
      // la etiqueta nombra a su primer control, que es el valor: el mando lleva su nombre propio
      input.setAttribute('aria-label', name);
      input.addEventListener('input', () => actions.adjust({ [key]: key === 'lift' ? -input.valueAsNumber : input.valueAsNumber * DEG }), {
        signal,
      });
      label.append(output, input);
      this.sliders.push({ key, input, output });
    };
    slider('rock', 'Bascular', -40, 40);
    slider('tilt', 'Inclinar', -40, 40);
    slider('lift', 'Presión', -LIFT_LIMITS_MM.max, -LIFT_LIMITS_MM.min);
    footer.append(fine);

    this.notice = el(root, 'p', 'tx-notice tx-glass');
    this.notice.hidden = true;
    this.status = el(root, 'div', 'tx-status');
    this.status.hidden = true;
    for (const node of [this.notice, this.status]) node.setAttribute('role', 'status');
    root.append(canvas, tags, top, camera, tools, menu, footer);
    root.append(this.notice, this.status);

    // Solo un grupo desplegado. El ajuste fino permanece abierto mientras se mueve la sonda.
    const panels = new Map([
      [camera, opener],
      [menu, layers],
      [fine, more],
    ]);
    const toggle = (panel: HTMLElement | null) => {
      for (const [box, trigger] of panels) {
        box.hidden = box !== panel || !box.hidden;
        trigger.setAttribute('aria-expanded', String(!box.hidden));
      }
      root.toggleAttribute('data-fine', !fine.hidden);
    };
    for (const [box, trigger] of panels) trigger.setAttribute('aria-controls', box.id);
    toggle(null);
    const outside = (event: Event) => {
      const node = event.target as Node;
      for (const [box, trigger] of panels) {
        if (box !== fine && !box.hidden && !box.contains(node) && !trigger.contains(node)) toggle(null);
      }
    };
    document.addEventListener('pointerdown', outside, { signal });
    document.addEventListener('focusin', outside, { signal });
    root.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape') return;
        for (const [box, trigger] of panels) {
          if (box.hidden) continue;
          event.stopPropagation();
          toggle(null);
          trigger.focus();
          break;
        }
      },
      { signal },
    );
  }

  /** Tras cambiar la pose, la postura o congelar. */
  show({ position, frozen, pose }: ControlState): void {
    this.position = position;
    const sitting = position === 'sitting';
    this.posture.innerHTML = `${icon(sitting ? 'sitting' : 'supine')}<span>${sitting ? 'Sentado' : 'Supino'}</span>`;
    const label = sitting
      ? 'Paciente sentado: pulsa para pasar a decúbito supino'
      : 'Paciente en decúbito supino: pulsa para sentarlo y acceder a la región posterior';
    this.posture.setAttribute('aria-label', label);
    this.posture.title = label;
    this.posture.dataset.position = position;
    for (const b of [this.posture, ...this.moving]) b.disabled = frozen;
    this.dial.set(pose.yaw, !frozen);
    for (const { key, input, output } of this.sliders) {
      const value = key === 'lift' ? -pose.lift : pose[key] / DEG;
      input.disabled = frozen;
      if (document.activeElement !== input || Math.abs(input.valueAsNumber - value) >= 1) input.value = String(Math.round(value));
      output.textContent = key !== 'lift' ? `${Math.round(value)}°` : value < 0 ? 'en el aire' : `${Math.round(value)} mm`;
    }
  }

  get fineOpen(): boolean {
    return this.root.hasAttribute('data-fine');
  }

  /** Los huecos que ocupan los mandos (px del lienzo). */
  boxes(): Box[] {
    const base = this.root.getBoundingClientRect();
    return [this.top.firstElementChild!, this.tools, this.footer].map((node) => {
      const r = node.getBoundingClientRect();
      return { left: r.left - base.left - 3, right: r.right - base.left + 3, top: r.top - base.top - 3, bottom: r.bottom - base.top + 3 };
    });
  }

  setLayer(mode: LayerMode): void {
    for (const input of this.layerInputs) input.checked = input.value === mode;
    this.root.dataset.layer = mode;
  }

  setView(azimuth: number): void {
    this.views.forEach((b, i) => {
      const active = Math.abs(wrapAngle(azimuth - VIEWS[i].azimuth)) < Math.PI / 4;
      b.setAttribute('aria-pressed', String(active));
      if (active && this.viewLabel.textContent !== VIEWS[i].label) {
        this.viewLabel.textContent = VIEWS[i].label;
        this.viewLabel.parentElement!.setAttribute('aria-label', 'Vista del tórax, ' + VIEWS[i].label);
      }
    });
  }

  locate(title: string, place: string): void {
    if (this.title.textContent !== title) this.title.textContent = title;
    if (this.place.textContent !== place) this.place.textContent = place;
  }
  /** La línea de la ventana ecográfica; `stale` la atenúa mientras se recalcula, para que el pie no salte. */
  describeWindow(text: string, stale: boolean): void {
    if (text) this.detail.textContent = text;
    this.detail.toggleAttribute('data-stale', stale);
  }

  /** Aviso breve sobre el pie: por qué no se movió la sonda. */
  say(text: string, ms = 3200): void {
    this.notice.textContent = text;
    this.notice.hidden = false;
    window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => (this.notice.hidden = true), ms);
  }

  /** Estado que ocupa el centro (cargando, sin contexto) o, con `retry`, una franja que no tapa el modelo. */
  setStatus(kind: 'loading' | 'lost' | 'error' | 'simple' | null, text = '', retry?: () => void): void {
    this.status.hidden = kind === null;
    this.status.dataset.kind = kind ?? '';
    this.status.replaceChildren(text);
    if (!retry) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Reintentar';
    b.addEventListener('click', retry, { signal: this.abort.signal, once: true });
    this.status.append(b);
  }

  dispose(): void {
    window.clearTimeout(this.noticeTimer);
    this.abort.abort();
    this.root.remove();
  }
}
