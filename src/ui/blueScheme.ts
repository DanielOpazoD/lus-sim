import { isBack, type BlueNode, type BluePoint, type BlueSign, type BlueState } from '../lus/blue';
import type { Side } from '../lus/protocols';
import { $, el } from './controls';

/**
 * Los dos dibujos del BLUE (decisión 81): el tórax de frente, con sus seis puntos y el medio perfil de cada pulmón, y el árbol de decisión
 * con lo recorrido. Son esquemas de la interfaz: no enseñan la imagen ni la anatomía del modelo, que están a su lado.
 */
const NS = 'http://www.w3.org/2000/svg';
function draw<K extends keyof SVGElementTagNameMap>(
  parent: Element,
  tag: K,
  attributes: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, String(v));
  parent.append(e);
  return e;
}
function canvas(width: number, height: number, className: string): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('class', className);
  return svg;
}

/** Lo que se escribe en un punto y su color: verde, nada que ver; naranja, líneas B; rojo, lo demás. */
export const SIGN: Record<BlueSign, { text: string; tone: 0 | 2 | 3; said: string }> = {
  A: { text: 'A', tone: 0, said: 'deslizamiento presente, líneas A' },
  'A′': { text: 'A′', tone: 3, said: 'deslizamiento abolido, líneas A' },
  B: { text: 'B', tone: 2, said: 'líneas B con deslizamiento presente' },
  'B?': { text: 'B?', tone: 2, said: 'líneas B con deslizamiento no valorable' },
  isolated: { text: '?', tone: 2, said: 'líneas B aisladas con deslizamiento abolido, pendientes de revisión' },
  'B′': { text: 'B′', tone: 3, said: 'líneas B con deslizamiento abolido' },
  C: { text: 'C', tone: 3, said: 'consolidación o línea pleural irregular' },
  plaps: { text: 'Sí', tone: 3, said: 'con PLAPS' },
  clear: { text: 'No', tone: 0, said: 'sin PLAPS' },
};

// --- El tórax ---------------------------------------------------------------------
const MAP = { width: 300, height: 176 };
/** El contorno, del cuello al flanco, y los pulmones, a la derecha del paciente; el izquierdo lleva la escotadura del corazón. */
const HALF_BODY = 'M134 0C134 13 130 20 114 25C96 30 74 31 58 41C46 49 42 61 44 77C46 97 47 119 45 176';
const HALF_CLAVICLE = 'M142 36C126 30 106 40 76 35';
const LUNG: Record<Side, string> = {
  right: 'M112 27C124 27 134 44 136 70L137 136C120 131 90 136 63 158C55 130 57 84 72 58C84 38 98 27 112 27Z',
  left: 'M188 27C176 27 166 44 164 70L164 94C177 98 185 114 187 136C206 137 224 145 237 158C245 130 243 84 228 58C216 38 202 27 188 27Z',
};
/**
 * Dónde va cada punto (a la derecha del paciente; el otro lado, su espejo). El PLAPS está detrás: de frente quedaría encima del inferior, y se
 * dibuja asomando por el flanco, al final de la horizontal que lo define.
 */
const SPOT = { upper: [95, 60], lower: [75, 112], plaps: [26, 134] } as const;
const across = (side: Side, x: number): number => (side === 'right' ? x : MAP.width - x);

export interface BlueMark {
  along: number;
  found: boolean;
}

export class BlueMap {
  readonly el = el('div', 'blue-map');
  private readonly lungs: Record<Side, SVGPathElement>;
  private readonly buttons: Map<string, HTMLButtonElement>;
  /** Dónde está la sonda al buscar el punto pulmonar, y dónde se vio, en cada lado. */
  private readonly probes: Record<Side, HTMLElement> = { right: el('span', 'blue-probe'), left: el('span', 'blue-probe') };

  constructor(
    private readonly points: readonly BluePoint[],
    visit: (p: BluePoint, e: MouseEvent) => void,
  ) {
    const svg = canvas(MAP.width, MAP.height, '');
    svg.setAttribute('aria-hidden', 'true');
    const mirror = `matrix(-1 0 0 1 ${MAP.width} 0)`;
    this.lungs = {
      right: draw(svg, 'path', { d: LUNG.right, class: 'blue-lung' }),
      left: draw(svg, 'path', { d: LUNG.left, class: 'blue-lung' }),
    };
    for (const transform of ['', mirror]) {
      draw(svg, 'path', { d: HALF_CLAVICLE, class: 'blue-bone', transform });
      draw(svg, 'path', { d: HALF_BODY, class: 'blue-body', transform });
      draw(svg, 'path', {
        d: `M${SPOT.lower[0]} ${SPOT.lower[1]}C50 113 34 116 ${SPOT.plaps[0]} ${SPOT.plaps[1]}`,
        class: 'blue-wrap',
        transform,
      });
    }
    for (const [x, y, anchor, text] of [
      [2, 13, 'start', 'Derecho'],
      [2, 171, 'start', 'PLAPS'],
      [MAP.width - 2, 171, 'end', 'PLAPS'],
      [MAP.width - 2, 13, 'end', 'Izquierdo'],
    ] as const)
      draw(svg, 'text', { x, y, 'text-anchor': anchor }).textContent = text;
    this.el.append(svg);
    this.el.setAttribute('role', 'group');
    this.el.setAttribute('aria-label', 'Puntos del BLUE');
    this.buttons = new Map(
      points.map((p) => {
        const b = el('button', 'blue-point');
        b.type = 'button';
        b.dataset.point = p.id;
        b.title = p.name[0].toUpperCase() + p.name.slice(1);
        const [x, y] = SPOT[p.place as keyof typeof SPOT];
        put(b, across(p.side, x), y);
        b.addEventListener('click', (e) => visit(p, e));
        b.append(el('small', '', p.label));
        b.prepend(el('b', 'grade none'));
        this.el.append(b);
        return [p.id, b];
      }),
    );
    this.el.append(this.probes.right, this.probes.left);
  }

  /** `here`, el punto bajo la sonda; `marks`, el arco de piel de cada lado (en partes del que va del inferior al PLAPS) donde se busca o se vio el punto pulmonar. */
  render(state: BlueState, here: BluePoint | null, marks: Partial<Record<Side, BlueMark>>): void {
    // el espacio de debajo del PLAPS es del mismo punto
    const same = (a: BluePoint | null, p: BluePoint): boolean => a?.side === p.side && (a === p || (isBack(a) && isBack(p)));
    this.points.forEach((p, i) => {
      const b = this.buttons.get(p.id)!;
      const back = isBack(p);
      const sign = back ? state.backs[p.side] : state.signs.get(p.id);
      const chip = b.querySelector('b')!;
      chip.className = `grade ${sign ? `g${SIGN[sign].tone}` : 'none'}`;
      chip.textContent = sign ? SIGN[sign].text : String(i + 1);
      const skipped = !sign && state.unseen.some((point) => same(point, p));
      if (skipped) chip.textContent = '–';
      b.toggleAttribute('data-next', same(state.next, p) && !same(here, p));
      if (same(here, p)) b.setAttribute('aria-current', 'location');
      else b.removeAttribute('aria-current');
      b.setAttribute(
        'aria-label',
        `${b.title}: ${sign ? SIGN[sign].said : skipped ? 'no valorado' : 'sin medir'}${same(state.next, p) ? ', siguiente' : ''}`,
      );
      // los de atrás solo hacen falta si por delante no hay nada
      b.toggleAttribute('data-idle', back && !sign && state.step !== 'plaps');
    });
    for (const side of ['right', 'left'] as const) {
      const sign = state.lungs[side];
      this.lungs[side].dataset.tone = sign ? String(SIGN[sign].tone) : '';
    }
    for (const side of ['right', 'left'] as const) {
      const [mark, probe] = [marks[side], this.probes[side]];
      probe.hidden = !mark;
      if (!mark) continue;
      const k = Math.max(-0.4, Math.min(1.1, mark.along));
      const at = (i: 0 | 1): number => SPOT.lower[i] + (SPOT.plaps[i] - SPOT.lower[i]) * k;
      put(probe, across(side, at(0)), SPOT.lower[1] + (k > 0 ? 22 * k * k : 0));
      probe.style.setProperty('--along', 50 + (k * 100) / 3 + '%');
      probe.toggleAttribute('data-found', mark.found);
    }
  }
}
function put(e: HTMLElement, x: number, y: number): void {
  e.style.left = `${((100 * x) / MAP.width).toFixed(2)}%`;
  e.style.top = `${((100 * y) / MAP.height).toFixed(2)}%`;
}

// --- El árbol ---------------------------------------------------------------------
/** Cada causa se ilumina solo en la rama recorrida. El perfil y la decisión proceden de BlueState. */
export class BlueTree {
  readonly el = $<HTMLTemplateElement>('blue-scheme').content.firstElementChild!.cloneNode(true) as HTMLElement;
  readonly route = el('ol', 'blue-route');
  private readonly nodes = this.el.querySelectorAll<HTMLElement>('[data-node]');

  constructor() {
    this.route.setAttribute('aria-label', 'Secuencia de decisiones');
  }
  render({ path, question, signs }: BlueState): void {
    // C puede proceder de una consolidación sin medida de movimiento. B? indica que no se pudo valorar.
    const sliding = [...signs.values()].every((s) => s !== 'B?' && s !== 'isolated' && s !== 'C' && s !== 'B′' && s !== 'A′');
    const labels = new Map<BlueNode, string>();
    for (const node of this.nodes) {
      const key = node.dataset.node as BlueNode;
      const i = path.indexOf(key);
      if (key === 'front') node.querySelector('b')!.textContent = sliding && i >= 0 ? 'Sí ·' : '';
      const reached = i >= 0 && (!node.dataset.from || path[i - 1] === node.dataset.from);
      node.dataset.state = key === question ? 'now' : reached ? 'on' : '';
      labels.set(key, node.textContent);
    }
    this.route.replaceChildren(...path.map((key) => el('li', '', labels.get(key))));
    if (question) this.route.append(el('li', 'current', labels.get(question)));
  }
}
