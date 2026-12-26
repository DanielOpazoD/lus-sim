import { isBack, type BlueNode, type BluePoint, type BlueSign, type BlueState } from '../lus/blue';
import type { Side } from '../lus/protocols';
import { el } from './controls';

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
  A: { text: 'A', tone: 0, said: 'se desliza, líneas A' },
  'A′': { text: 'A′', tone: 3, said: 'no se desliza, líneas A' },
  B: { text: 'B', tone: 2, said: 'líneas B' },
  'B′': { text: 'B′', tone: 3, said: 'líneas B sin deslizamiento' },
  C: { text: 'C', tone: 3, said: 'consolidación o pleura irregular' },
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
const SPOT = { upper: [95, 60], lower: [66, 112], plaps: [26, 134] } as const;
const across = (side: Side, x: number): number => (side === 'right' ? x : MAP.width - x);

export class BlueMap {
  readonly el = el('div', 'blue-map');
  private readonly lungs: Record<Side, SVGPathElement>;
  private readonly buttons: Map<string, HTMLButtonElement>;
  private readonly probe = el('span', 'blue-probe');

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
    for (const [x, anchor, text] of [
      [2, 'start', 'Derecho'],
      [MAP.width - 2, 'end', 'Izquierdo'],
    ] as const)
      draw(svg, 'text', { x, y: 10, 'text-anchor': anchor }).textContent = text;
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
        if (p.place === 'plaps') b.append(el('small', '', 'PLAPS'));
        b.prepend(el('b', 'grade none'));
        this.el.append(b);
        return [p.id, b];
      }),
    );
    this.el.append(this.probe);
  }

  /** `here`, el punto bajo la sonda; `probe`, su arco de piel (en partes del que va del inferior al PLAPS) mientras se busca el punto pulmonar. */
  render(state: BlueState, here: BluePoint | null, probe: { side: Side; along: number; found: boolean } | null): void {
    // el espacio de debajo del PLAPS es del mismo punto
    const same = (a: BluePoint | null, p: BluePoint): boolean => a?.side === p.side && (a === p || (isBack(a) && isBack(p)));
    this.points.forEach((p, i) => {
      const b = this.buttons.get(p.id)!;
      const back = isBack(p);
      const sign = back ? state.backs[p.side] : state.signs.get(p.id);
      const chip = b.querySelector('b')!;
      chip.className = `grade ${sign ? `g${SIGN[sign].tone}` : 'none'}`;
      chip.textContent = sign ? SIGN[sign].text : String(i + 1);
      b.toggleAttribute('data-next', same(state.next, p) && !same(here, p));
      if (same(here, p)) b.setAttribute('aria-current', 'location');
      else b.removeAttribute('aria-current');
      b.setAttribute('aria-label', `${b.title}: ${sign ? SIGN[sign].said : 'sin medir'}${same(state.next, p) ? ', siguiente' : ''}`);
      // los de atrás solo hacen falta si por delante no hay nada
      b.toggleAttribute('data-idle', back && !sign && state.step !== 'plaps');
    });
    for (const side of ['right', 'left'] as const) {
      const sign = state.lungs[side];
      this.lungs[side].dataset.tone = sign ? String(SIGN[sign].tone) : '';
    }
    this.probe.hidden = !probe;
    if (!probe) return;
    const k = Math.max(-0.4, Math.min(1.1, probe.along));
    const at = (i: 0 | 1): number => SPOT.lower[i] + (SPOT.plaps[i] - SPOT.lower[i]) * k;
    put(this.probe, across(probe.side, at(0)), SPOT.lower[1] + (k > 0 ? 22 * k * k : 0));
    this.probe.toggleAttribute('data-found', probe.found);
  }
}
function put(e: HTMLElement, x: number, y: number): void {
  e.style.left = `${((100 * x) / MAP.width).toFixed(2)}%`;
  e.style.top = `${((100 * y) / MAP.height).toFixed(2)}%`;
}

// --- El árbol ---------------------------------------------------------------------
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  text: readonly string[];
  kind: 'question' | 'profile' | 'cause';
}
const TREE = { width: 328, height: 352 };
const COL = [0, 84, 168, 252] as const;
const W = 76;
const BOXES: Record<BlueNode, Box> = {
  sliding: { x: 0, y: 0, w: 328, h: 34, text: ['¿Se desliza la pleura por delante?'], kind: 'question' },
  front: { x: 0, y: 62, w: 244, h: 34, text: ['¿Hay líneas B o consolidación?'], kind: 'question' },
  profileStill: { x: COL[3], y: 62, w: W, h: 34, text: ['Perfil A′'], kind: 'profile' },
  profileB: { x: COL[0], y: 124, w: W, h: 42, text: ['Perfil B', 'los dos lados'], kind: 'profile' },
  profileMixed: { x: COL[1], y: 124, w: W, h: 42, text: ['B′ · A/B · C', 'un lado, o foco'], kind: 'profile' },
  profileA: { x: COL[2], y: 124, w: W, h: 42, text: ['Perfil A', 'ninguna'], kind: 'profile' },
  lungPoint: { x: COL[3], y: 124, w: W, h: 42, text: ['¿Punto', 'pulmonar?'], kind: 'question' },
  edema: { x: COL[0], y: 194, w: W, h: 40, text: ['Edema'], kind: 'cause' },
  pneumonia: { x: COL[1], y: 194, w: W, h: 40, text: ['Neumonía'], kind: 'cause' },
  veins: { x: COL[2], y: 194, w: W, h: 40, text: ['¿Trombosis', 'en piernas?'], kind: 'question' },
  pneumothorax: { x: COL[3], y: 194, w: W, h: 40, text: ['Neumotórax'], kind: 'cause' },
  plaps: { x: COL[2], y: 264, w: W, h: 34, text: ['¿PLAPS?'], kind: 'question' },
  embolism: { x: COL[3], y: 264, w: W, h: 34, text: ['Embolia'], kind: 'cause' },
  obstructive: { x: 146, y: 322, w: 120, h: 30, text: ['EPOC o asma'], kind: 'cause' },
};
const centre = (n: BlueNode): number => BOXES[n].x + BOXES[n].w / 2;
const foot = (n: BlueNode): number => BOXES[n].y + BOXES[n].h;
/** Baja de una caja a otra, con el quiebro a media altura. */
const down = (a: BlueNode, b: BlueNode, x = centre(b)): string => `M${x} ${foot(a)}V${BOXES[b].y}`;
const EDGES: ReadonlyArray<{ from: BlueNode; to: BlueNode; d: string; label?: readonly [string, number, number] }> = [
  { from: 'sliding', to: 'front', d: down('sliding', 'front'), label: ['Sí', 128, 52] },
  { from: 'sliding', to: 'profileStill', d: down('sliding', 'profileStill'), label: ['No', 296, 52] },
  { from: 'front', to: 'profileB', d: down('front', 'profileB') },
  { from: 'front', to: 'profileMixed', d: down('front', 'profileMixed') },
  { from: 'front', to: 'profileA', d: down('front', 'profileA') },
  { from: 'profileStill', to: 'lungPoint', d: down('profileStill', 'lungPoint') },
  { from: 'profileB', to: 'edema', d: down('profileB', 'edema') },
  { from: 'profileMixed', to: 'pneumonia', d: down('profileMixed', 'pneumonia') },
  { from: 'profileA', to: 'veins', d: down('profileA', 'veins') },
  { from: 'lungPoint', to: 'pneumothorax', d: down('lungPoint', 'pneumothorax'), label: ['Sí', 296, 184] },
  { from: 'veins', to: 'plaps', d: down('veins', 'plaps'), label: ['No', 192, 254] },
  { from: 'veins', to: 'embolism', d: 'M222 234V246Q222 250 226 250H286Q290 250 290 254V264', label: ['Sí', 250, 246] },
  { from: 'plaps', to: 'pneumonia', d: 'M168 281H126Q122 281 122 277V234', label: ['Sí', 140, 276] },
  { from: 'plaps', to: 'obstructive', d: 'M206 298V322', label: ['No', 211, 314] },
];
const HEAD = 'sliding';

export class BlueTree {
  readonly el = canvas(TREE.width, TREE.height, 'blue-tree');
  private readonly nodes: Map<BlueNode, SVGGElement>;
  private readonly edges: SVGPathElement[];

  constructor() {
    this.el.setAttribute('role', 'img');
    this.edges = EDGES.map(({ d }) => draw(this.el, 'path', { d, class: 'blue-edge' }));
    for (const { label } of EDGES)
      if (label) draw(this.el, 'text', { x: label[1], y: label[2], class: 'blue-word' }).textContent = label[0];
    this.nodes = new Map(
      (Object.entries(BOXES) as [BlueNode, Box][]).map(([id, b]) => {
        const g = draw(this.el, 'g', { class: 'blue-node', 'data-kind': b.kind, 'data-node': id });
        draw(g, 'rect', { x: b.x + 0.75, y: b.y + 0.75, width: b.w - 1.5, height: b.h - 1.5, rx: b.kind === 'cause' ? b.h / 2 : 9 });
        const middle = b.y + b.h / 2 + 4;
        b.text.forEach((line, i) => {
          const y = middle + (i - (b.text.length - 1) / 2) * 13;
          draw(g, 'text', { x: b.x + b.w / 2, y, class: i && b.kind === 'profile' ? 'blue-sub' : '' }).textContent = line;
        });
        return [id, g];
      }),
    );
  }

  render({ path, question, step }: BlueState): void {
    const reached = [...path, ...(question ? [question] : [])];
    for (const [id, g] of this.nodes) g.dataset.state = id === question ? 'now' : path.includes(id) ? 'on' : step === 'done' ? 'off' : '';
    EDGES.forEach(({ from, to }, i) => {
      const a = reached.indexOf(from);
      this.edges[i].toggleAttribute('data-on', a >= 0 && reached[a + 1] === to);
    });
    const said = (reached.length ? reached : [HEAD as BlueNode]).map((n) => BOXES[n].text.join(' '));
    this.el.setAttribute('aria-label', `Árbol de decisión. ${said.join(', ')}`);
  }
}
