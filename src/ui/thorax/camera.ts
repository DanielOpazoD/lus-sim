import { clamp, type Vec3 } from '../../core/vec3';

/**
 * La cámara, sin Three.js: un acimut y una elevación alrededor del tórax, un acercamiento y un punto de mira, con transiciones por tiempo.
 * El acimut se mide como φ: π/2 mira de frente, π el lado derecho del paciente, 0 el izquierdo y −π/2 la espalda. Unidades: rad, m y ms.
 */
export const FOV_DEG = 18;
/** Centro del encuadre, en la línea media. */
export const CENTER: Vec3 = [0, 0.042, -0.004];
export const ZOOM_RANGE = [1, 3.2] as const;
const ELEVATION_RANGE = [-0.5, 1.15] as const;
const VIEW_MS = 420;
/** Al soltar el arrastre, la vista sigue girando y frena con esta constante (ms). */
const INERTIA_MS = 170;
/** Con la normal de la piel más ladeada que esto respecto de la cámara, la sonda se pierde de vista: la cámara la sigue. */
export const FOLLOW_LIMIT = (50 * Math.PI) / 180;

export interface View {
  azimuth: number;
  elevation: number;
  zoom: number;
}
export const HOME: View = { azimuth: Math.PI / 2 + 0.5, elevation: 0.1, zoom: 1 };

export const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
export const easeInOut = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

/** La cámara se pone algo ladeada respecto de la sonda (rad): de frente, el mango taparía la piel y el plano. */
const SIDE_VIEW = 0.42;
/** Más atrás que esto (seno de φ), la sonda es de la espalda: ya pasó la línea axilar posterior. */
const DORSAL = -0.5;
/** Desde dónde mirar una sonda apoyada en `phi`: del lado de la línea media, por delante o por detrás; al costado, algo por delante. */
export function viewOf(phi: number): number {
  const right = Math.cos(phi) < 0;
  return phi + (right === Math.sin(phi) < DORSAL ? SIDE_VIEW : -SIDE_VIEW);
}

/** Semialto del encuadre (m) a zoom 1: que quepan del cuello al abdomen y, a lo ancho, los hombros o la sonda de perfil; de costado, menos. */
export const halfHeight = (aspect: number, azimuth: number): number => Math.max(0.25, (0.195 + 0.035 * Math.sin(azimuth) ** 2) / aspect);

export class CameraRig {
  view: View = { ...HOME };
  /** Punto que se acerca con el zoom: el contacto de la sonda. */
  focus: Vec3 = CENTER;
  private from: View | null = null;
  private to: View = this.view;
  private start = 0;
  private spin: { x: number; y: number } | null = null;
  private last = 0;

  constructor(private readonly still: () => boolean) {}

  get moving(): boolean {
    return this.from !== null || this.spin !== null;
  }

  /** Va a una vista por el camino corto; con movimiento reducido, de golpe. */
  goTo(next: Partial<View>, now: number): void {
    this.spin = null;
    const azimuth = this.view.azimuth + wrapAngle((next.azimuth ?? this.view.azimuth) - this.view.azimuth);
    this.to = { ...this.view, ...next, azimuth };
    if (this.still()) {
      this.view = this.to;
      this.from = null;
      return;
    }
    this.from = this.view;
    this.start = now;
  }

  /** Arrastre de la vista: `dx`, `dy` en píxeles, `span` el lado menor del lienzo. */
  orbit(dx: number, dy: number, span: number): void {
    this.from = null;
    this.spin = null;
    const gain = 3.1 / Math.max(260, span) / Math.sqrt(this.view.zoom);
    this.turn(-dx * gain, dy * gain * 0.8);
  }

  /** Suelta el arrastre con la velocidad del dedo (px/ms). */
  fling(vx: number, vy: number, span: number, now: number): void {
    if (this.still() || Math.hypot(vx, vy) < 0.12) return;
    const gain = 3.1 / Math.max(260, span) / Math.sqrt(this.view.zoom);
    this.spin = { x: clamp(-vx * gain, -0.012, 0.012), y: clamp(vy * gain * 0.8, -0.008, 0.008) };
    this.last = now;
  }

  halt(): void {
    this.spin = null;
  }

  zoomBy(factor: number): boolean {
    const zoom = clamp(this.view.zoom * factor, ...ZOOM_RANGE);
    if (zoom === this.view.zoom) return false;
    this.from = null;
    this.view = { ...this.view, zoom };
    return true;
  }

  /** Cuánto le falta girar para ver la sonda apoyada en `phi`; 0 si ya se ve. */
  behind(phi: number): number {
    const off = wrapAngle(phi - (this.from ? this.to.azimuth : this.view.azimuth));
    return Math.abs(off) <= FOLLOW_LIMIT + 1e-6 ? 0 : off - Math.sign(off) * FOLLOW_LIMIT;
  }

  /** Mientras se arrastra la sonda: la cámara la acompaña al pasar al costado, como mucho a `rate` rad/s. */
  follow(phi: number, dt: number, rate = 1.7): boolean {
    const off = this.behind(phi);
    if (off === 0) return false;
    this.from = null;
    this.spin = null;
    const most = rate * (dt / 1000);
    // se acerca frenando, y el último trozo, que ya no se ve, de una vez: sin él no acabaría nunca de redibujar
    const step = this.still() || Math.abs(off) < 0.003 ? off : clamp(off * (1 - Math.exp(-dt / 90)), -most, most);
    this.view = { ...this.view, azimuth: this.view.azimuth + step };
    return true;
  }

  /** Avanza las transiciones; verdadero si la vista cambió. */
  tick(now: number): boolean {
    if (this.from) {
      const t = clamp((now - this.start) / VIEW_MS, 0, 1);
      const k = easeInOut(t);
      const mix = (a: number, b: number) => a + (b - a) * k;
      this.view = {
        azimuth: mix(this.from.azimuth, this.to.azimuth),
        elevation: mix(this.from.elevation, this.to.elevation),
        zoom: mix(this.from.zoom, this.to.zoom),
      };
      if (t === 1) this.from = null;
      return true;
    }
    if (this.spin) {
      const dt = Math.min(50, now - this.last);
      this.last = now;
      this.turn(this.spin.x * dt, this.spin.y * dt);
      const decay = Math.exp(-dt / INERTIA_MS);
      this.spin = { x: this.spin.x * decay, y: this.spin.y * decay };
      if (Math.hypot(this.spin.x, this.spin.y) < 0.00012) this.spin = null;
      return true;
    }
    return false;
  }

  /** Dónde está la cámara y adónde mira, para un lienzo de esa proporción. */
  place(aspect: number): { eye: Vec3; target: Vec3; distance: number } {
    const { azimuth, elevation, zoom } = this.view;
    const distance = halfHeight(aspect, azimuth) / zoom / Math.tan((FOV_DEG * Math.PI) / 360);
    // al acercarse, la mira pasa del centro del tórax a la sonda
    const pull = clamp((zoom - 1) / 0.9, 0, 1);
    const target = CENTER.map((c, e) => c + (this.focus[e] - c) * pull * pull * (3 - 2 * pull)) as Vec3;
    const flat = distance * Math.cos(elevation);
    return {
      eye: [target[0] + flat * Math.cos(azimuth), target[1] + distance * Math.sin(elevation), target[2] + flat * Math.sin(azimuth)],
      target,
      distance,
    };
  }

  private turn(around: number, up: number): void {
    this.view = {
      ...this.view,
      azimuth: this.view.azimuth + around,
      elevation: clamp(this.view.elevation + up, ...ELEVATION_RANGE),
    };
  }
}
