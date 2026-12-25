import { wrapAngle } from './camera';

/**
 * La esfera del giro: la sonda vista desde fuera del cuerpo, con la cabeza arriba, y adónde apunta su marcador. Se arrastra alrededor, con
 * parada en longitudinal y transversal; un toque pasa de una a otra; con el foco puesto, las flechas giran 5°.
 */
const SNAP = (6 * Math.PI) / 180;
const STEP = (5 * Math.PI) / 180;
/** El corte transversal de un toque: el marcador a la izquierda de quien mira. Por delante, el lado derecho del paciente queda a la izquierda de la imagen. */
export const TRANSVERSE = -Math.PI / 2;
const SVG = 'http://www.w3.org/2000/svg';

/** El giro, llevado a 0, ±90 o 180° si cae a menos de 6°. */
export function snapYaw(yaw: number): number {
  const turn = wrapAngle(yaw);
  const nearest = (Math.round(turn / (Math.PI / 2)) * Math.PI) / 2;
  return Math.abs(turn - nearest) <= SNAP ? wrapAngle(nearest) : turn;
}
/** «Longitudinal», «Transversal» u «Oblicua», y el ángulo con el eje del cuerpo. */
export function yawText(yaw: number): string {
  const deg = Math.round((wrapAngle(yaw) * 180) / Math.PI);
  const off = Math.abs(deg) > 90 ? 180 - Math.abs(deg) : Math.abs(deg);
  return off <= 20 ? 'Longitudinal' : off >= 70 ? 'Transversal' : 'Oblicua';
}

/** Grados que gira la aguja, a favor de las agujas del reloj: los de la sonda del modelo mirada desde fuera (el marco del paciente es zurdo). */
export const dialAngle = (yaw: number): number => (yaw * 180) / Math.PI;

export class YawDial {
  readonly root = document.createElement('div');
  private readonly needle: SVGGElement;
  private yaw = 0;
  private enabled = true;
  private held: number | null = null;

  constructor(turnProbe: (yaw: number) => void, signal: AbortSignal) {
    const { root } = this;
    // el giro pedido cuenta ya, sin esperar al cuadro que lo muestre: si no, dos toques o dos flechas seguidos parten del mismo ángulo
    const turn = (yaw: number) => {
      this.yaw = yaw;
      turnProbe(yaw);
    };
    root.className = 'tx-dial';
    root.tabIndex = 0;
    root.setAttribute('role', 'slider');
    root.setAttribute('aria-label', 'Giro de la sonda');
    root.setAttribute('aria-valuemin', '-180');
    root.setAttribute('aria-valuemax', '180');
    root.title = 'Arrastra para girar la sonda; un toque: longitudinal o transversal';
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '-24 -24 48 48');
    svg.setAttribute('aria-hidden', 'true');
    const add = (parent: Element, tag: string, attributes: Record<string, string | number>) => {
      const node = document.createElementNS(SVG, tag);
      for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, String(v));
      parent.append(node);
      return node;
    };
    add(svg, 'circle', { r: 21, class: 'tx-dial-ring' });
    for (const a of [0, 90, 180, 270]) add(svg, 'path', { d: 'M0-21v4', transform: `rotate(${a})`, class: 'tx-dial-stop' });
    this.needle = add(svg, 'g', { class: 'tx-dial-needle' }) as SVGGElement;
    // la huella de la sonda vista desde fuera, y el marcador en su punta
    add(this.needle, 'rect', { x: -3.4, y: -13, width: 6.8, height: 26, rx: 3.4, class: 'tx-dial-probe' });
    add(this.needle, 'circle', { cy: -9.4, r: 2.2, class: 'tx-dial-mark' });
    root.append(svg);

    const angle = (event: PointerEvent): number => {
      const box = root.getBoundingClientRect();
      return Math.atan2(event.clientX - box.left - box.width / 2, box.top + box.height / 2 - event.clientY);
    };
    let start = 0;
    let moved = false;
    root.addEventListener(
      'pointerdown',
      (event) => {
        if (!this.enabled || event.button !== 0) return;
        event.preventDefault();
        root.focus({ preventScroll: true });
        root.setPointerCapture(event.pointerId);
        this.held = wrapAngle(this.yaw - angle(event));
        start = angle(event);
        moved = false;
      },
      { signal },
    );
    root.addEventListener(
      'pointermove',
      (event) => {
        if (this.held === null || !this.enabled) return;
        if (!moved && Math.abs(wrapAngle(angle(event) - start)) < 0.12) return;
        moved = true;
        turn(snapYaw(this.held + angle(event)));
      },
      { signal },
    );
    const release = (event: PointerEvent) => {
      if (this.held === null) return;
      this.held = null;
      if (event.type !== 'pointerup' || moved || !this.enabled) return;
      turn(yawText(this.yaw) === 'Transversal' ? 0 : TRANSVERSE);
    };
    root.addEventListener('pointerup', release, { signal });
    root.addEventListener('pointercancel', release, { signal });
    root.addEventListener(
      'keydown',
      (event) => {
        const delta = { ArrowLeft: -STEP, ArrowDown: -STEP, ArrowRight: STEP, ArrowUp: STEP }[event.key];
        const jump = { Home: 0, End: TRANSVERSE }[event.key];
        if ((delta === undefined && jump === undefined) || !this.enabled) return;
        event.preventDefault();
        event.stopPropagation();
        turn(jump ?? wrapAngle(this.yaw + delta!));
      },
      { signal },
    );
  }

  set(yaw: number, enabled: boolean): void {
    this.yaw = yaw;
    this.enabled = enabled;
    this.needle.setAttribute('transform', `rotate(${dialAngle(yaw).toFixed(1)})`);
    this.root.setAttribute('aria-valuenow', String(Math.round((wrapAngle(yaw) * 180) / Math.PI)));
    this.root.setAttribute('aria-valuetext', `${yawText(yaw)}, ${Math.round((wrapAngle(yaw) * 180) / Math.PI)} grados`);
    this.root.setAttribute('aria-disabled', String(!enabled));
  }
}
