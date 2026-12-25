import type { Torso } from '../../anatomy/primitives';
import { clamp, type Vec3 } from '../../core/vec3';
import { clampPose, type PatientPosition, type ProbePose } from '../../probe/probe';
import { SCAN_LIMITS, scanArc } from './geometry';

/**
 * El registro entre la piel que se ve y la del modelo, SOLO de presentación. La sonda vive en (φ, z) sobre la elipse del modelo; el cuerpo
 * realista tiene su propia piel, con su relieve. Un punto de la piel real es el de la elipse más `h(φ, z)` por la normal; la vuelta es el pie
 * de la normal a la elipse. La anatomía visible ya está deformada para que cada costilla caiga en su (φ, z), así que nada más se traduce.
 */
export interface SurfaceTable {
  /** Elipse con la que se midió (mm). */
  a: number;
  b: number;
  /** Muestras alrededor y en altura: `rows` entre `from` y `to` (mm). */
  phi: number;
  rows: number;
  from: number;
  to: number;
  /** mm por unidad de `heights`. */
  step: number;
  heights: Int16Array;
  /** Por φ, la altura (mm) hasta la que el hombro y el brazo dejan apoyar la sonda. */
  reach: Int16Array;
}

export type Refusal = 'brazo' | 'dorso' | 'fuera';
export interface Landing {
  pose: ProbePose;
  /** Lo que hubo que corregir para que la sonda cupiera (mm sobre la piel), y por qué. */
  offMm: number;
  refusal: Refusal | null;
}

/** Más allá de esto (mm) el punto señalado es del brazo, del hombro o del cuello, no de la pared a la que apunta su normal. */
const OFF_WALL_MM = 4;
/** Paso (rad) con que se busca un sitio alcanzable alrededor del cuerpo, antes de afinar. */
const COARSE = Math.PI / 90;
/**
 * Al arrastrar por donde no se llega, cada mm que la sonda queda a un lado del dedo pesa más que cada mm que queda por debajo: así recorre el
 * borde bajo el dedo, sin irse a otra parte que esté más alta. `STAY`, lo que pesa cada mm que se aparta de donde estaba.
 */
const ACROSS = 3;
const STAY = 0.3;
/** Coseno a partir del cual la piel ya mira hacia atrás: la silueta misma y un poco más siguen valiendo. */
const BEHIND = 0.25;
/** A qué distancias (mm) de la piel, hacia la cámara, se mira si otra parte del cuerpo la tapa. */
const CLEARANCE = [12, 30, 55, 90];
const far = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export class BodySurface {
  constructor(
    readonly torso: Torso,
    private readonly table: SurfaceTable | null,
  ) {}

  /** Lo que la piel que se ve sobresale de la del modelo (mm, por la normal). Sin tabla, el cuerpo es la elipse. */
  height(phi: number, z: number): number {
    const t = this.table;
    if (!t) return 0;
    const turns = phi / (2 * Math.PI);
    const u = (turns - Math.floor(turns)) * t.phi;
    const v = clamp(((z - t.from) / (t.to - t.from)) * (t.rows - 1), 0, t.rows - 1.001);
    const i = Math.floor(u) % t.phi;
    const j = (i + 1) % t.phi;
    const k = Math.floor(v);
    const row = (r: number) => t.heights[r * t.phi + i] * (1 - (u % 1)) + t.heights[r * t.phi + j] * (u % 1);
    return t.step * (row(k) * (1 - (v - k)) + row(k + 1) * (v - k));
  }

  normal(phi: number): Vec3 {
    const x = this.torso.b * Math.cos(phi);
    const y = this.torso.a * Math.sin(phi);
    const l = Math.hypot(x, y);
    return [x / l, y / l, 0];
  }

  /** Punto de la piel que se ve en (φ, z), `over` mm hacia fuera. */
  point(phi: number, z: number, over = 0): Vec3 {
    const n = this.normal(phi);
    const h = this.height(phi, z) + over;
    return [this.torso.a * Math.cos(phi) + n[0] * h, this.torso.b * Math.sin(phi) + n[1] * h, z];
  }

  /** (φ, z) del punto: φ en (−π, π]. */
  locate(p: Vec3): { phi: number; z: number } {
    const { a, b } = this.torso;
    let phi = Math.atan2(p[1] / b, p[0] / a);
    for (let i = 0; i < 12; i++) {
      const c = Math.cos(phi);
      const s = Math.sin(phi);
      const f = (a * a - b * b) * c * s - p[0] * a * s + p[1] * b * c;
      const d = (a * a - b * b) * (c * c - s * s) - p[0] * a * c - p[1] * b * s;
      phi -= clamp(f / d, -0.3, 0.3);
    }
    return { phi, z: p[2] };
  }

  /** Cuánto (mm) queda un punto por fuera de la piel que se ve; negativo, dentro. */
  private outside(p: Vec3): number {
    const { phi, z } = this.locate(p);
    const n = this.normal(phi);
    const on = this.point(phi, z);
    return (p[0] - on[0]) * n[0] + (p[1] - on[1]) * n[1];
  }

  /**
   * Punto de la piel que señala un rayo (mm, `dir` unitario), sin contar el brazo: al arrastrar, la sonda pasa por detrás de él. Si el rayo no
   * toca el cuerpo, el punto de la silueta que le queda más cerca, y así el dedo puede salirse sin que la sonda se suelte.
   */
  aim(origin: Vec3, dir: Vec3): Vec3 {
    const at = (t: number): Vec3 => [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
    const gap = (t: number): number => this.outside(at(t));
    const flat = dir[0] ** 2 + dir[1] ** 2;
    const middle = flat > 1e-9 ? -(origin[0] * dir[0] + origin[1] * dir[1]) / flat : 0;
    let t = middle - 320;
    let nearest = { t, gap: Infinity };
    for (let i = 0; i < 160 && t < middle + 220; i++) {
      const g = gap(t);
      if (g <= 0) {
        // bisección entre el último punto de fuera y este
        let [outside, inside] = [nearest.t, t];
        for (let k = 0; k < 14; k++) {
          const m = (outside + inside) / 2;
          if (gap(m) > 0) outside = m;
          else inside = m;
        }
        return at(inside);
      }
      if (g < nearest.gap) nearest = { t, gap: g };
      t += Math.max(1.5, g * 0.5);
    }
    const { phi, z } = this.locate(at(nearest.t));
    return this.point(phi, z);
  }

  /** Altura máxima (mm) a la que se llega en `phi`. */
  top(phi: number): number {
    const t = this.table;
    if (!t) return SCAN_LIMITS.zMax;
    const turns = phi / (2 * Math.PI);
    const u = (turns - Math.floor(turns)) * t.phi;
    const i = Math.floor(u) % t.phi;
    return Math.min(SCAN_LIMITS.zMax, t.reach[i] * (1 - (u % 1)) + t.reach[(i + 1) % t.phi] * (u % 1));
  }

  /** Un toque: la pose que apoya la sonda en ese punto de la piel o, si es del hombro o del brazo, en el sitio alcanzable más próximo. */
  land(point: Vec3, previous: ProbePose, position: PatientPosition): Landing {
    const at = this.locate(point);
    const real = this.point(at.phi, at.z);
    const off = Math.hypot(real[0] - point[0], real[1] - point[1]);
    const placed = this.reachable({ ...previous, ...at }, position);
    if (placed.refusal === 'brazo') return this.closest(placed, position, (p) => far(p, point), at.z);
    if (off > OFF_WALL_MM && !placed.refusal) return { ...placed, offMm: off, refusal: 'brazo' };
    return placed;
  }

  /**
   * Un arrastre: la pose que deja el contacto bajo el dedo. Si ahí no se llega, o es la otra cara del cuerpo, la que queda más cerca del dedo
   * en la pantalla: la sonda no salta del pecho a la axila ni pasa a la espalda por el hombro.
   */
  follow(origin: Vec3, dir: Vec3, previous: ProbePose, position: PatientPosition): Landing {
    const at = this.locate(this.aim(origin, dir));
    const placed = this.reachable({ ...previous, ...at }, position);
    const away = (phi: number) => {
      const n = this.normal(phi);
      return n[0] * dir[0] + n[1] * dir[1];
    };
    if (placed.refusal === 'dorso' || (!placed.refusal && away(placed.pose.phi) < BEHIND)) return placed;
    const from = this.point(previous.phi, previous.z);
    const flat = Math.max(1e-6, Math.hypot(dir[0], dir[1]));
    // lo que tapa el hombro tampoco sirve: la sonda no se pierde detrás de él
    const hidden = (p: Vec3) => CLEARANCE.some((mm) => this.outside([p[0] - mm * dir[0], p[1] - mm * dir[1], p[2] - mm * dir[2]]) < -3);
    const landing = this.closest(
      placed,
      position,
      (p, phi) => {
        if (away(phi) > BEHIND || hidden(p)) return Infinity;
        const [x, y] = [p[0] - origin[0], p[1] - origin[1]];
        const across = Math.abs(x * dir[1] - y * dir[0]) / flat;
        const rise = Math.abs(p[2] - origin[2] - (dir[2] * (x * dir[0] + y * dir[1])) / flat ** 2);
        return Math.hypot(ACROSS * across, rise) + STAY * far(p, from);
      },
      at.z,
    );
    // detrás de la silueta no hay ninguno: la sonda se queda donde está
    return Number.isFinite(landing.offMm) ? landing : { ...placed, pose: previous };
  }

  /** El sitio alcanzable de menor coste a la altura `z`, o a la que deje el brazo; `offMm`, su distancia a lo señalado. */
  private closest(placed: Landing, position: PatientPosition, cost: (p: Vec3, phi: number) => number, z: number): Landing {
    const { phiMin, phiMax } = scanArc(position);
    let best = { phi: placed.pose.phi, z: placed.pose.z, cost: Infinity };
    const probe = (phi: number) => {
      const height = clamp(z, SCAN_LIMITS.zMin, this.top(phi));
      const value = cost(this.point(phi, height), phi);
      if (value < best.cost) best = { phi, z: height, cost: value };
    };
    for (let phi = phiMin; phi <= phiMax; phi += COARSE) probe(phi);
    const { phi: around } = best;
    for (let i = -8; i <= 8; i++) probe(clamp(around + (i * COARSE) / 8, phiMin, phiMax));
    const pose = clampPose({ ...placed.pose, phi: best.phi, z: best.z }, position);
    return { pose, offMm: best.cost, refusal: placed.refusal ?? 'brazo' };
  }

  /** La pose dentro de lo que se alcanza: el arco de la postura, la altura del modelo y lo que dejan libre el hombro y el brazo. */
  reachable(pose: ProbePose, position: PatientPosition): Landing {
    const arc = scanArc(position);
    const mid = (arc.phiMin + arc.phiMax) / 2;
    const turn = 2 * Math.PI;
    const phi = mid + (pose.phi - mid - turn * Math.round((pose.phi - mid) / turn));
    const inArc = clamp(phi, arc.phiMin, arc.phiMax);
    const { a, b } = this.torso;
    const around = Math.abs(phi - inArc) * Math.hypot(a * Math.sin(inArc), b * Math.cos(inArc));
    const top = this.top(inArc);
    const z = clamp(pose.z, SCAN_LIMITS.zMin, top);
    const above = Math.abs(pose.z - z);
    const refusal = around > above ? 'dorso' : above > 0 ? (pose.z > top && top < SCAN_LIMITS.zMax ? 'brazo' : 'fuera') : null;
    return { pose: clampPose({ ...pose, phi: inArc, z }, position), offMm: Math.max(around, above), refusal };
  }
}
