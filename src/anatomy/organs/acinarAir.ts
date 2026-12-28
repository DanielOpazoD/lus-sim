import { clamp, dot, type Vec3 } from '../../core/vec3';
import { airCell, BRONCHOGRAM, FACE_MM } from './bronchogram';
import { BRONCHI_BASE, type LungFill } from './lungFill';

const P = BRONCHOGRAM.params;

/**
 * Gas residual en q (107). En A1, longitud de la cuerda de gas dentro del segmento de paso step (mm), por el rayo real.
 * En B1, reflexión de la cara anterior y cola corta. La rebanada promedia en elevación como en los bronquios. En la esfera
 * de radio r, h es la semicuerda y h/r el coseno de incidencia. La cápsula de gas no tiene pared bronquial ni frente móvil.
 * Devuelve (cara, cola, mm de gas). Gemelo de acinarAt en GLSL.
 */
export function acinarAt(f: LungFill, q: Vec3, u: number, dir: Vec3, elev: Vec3, step = 0): Vec3 {
  const c = airCell(u, q[2]);
  const out: Vec3 = [0, 0, 0];
  if (c < 0) return out;
  const T = f.data;
  for (let k = 0; k < T[c + 3]; k++) {
    const o = (BRONCHI_BASE + T[c + 2] + k) * 4;
    const w: Vec3 = [q[0] - T[o], q[1] - T[o + 1], q[2] - T[o + 2]];
    const r = T[o + 3];
    if (step === 0) {
      const e = P.elevationDiscount.value * dot(w, elev);
      for (let i = 0; i < 3; i++) w[i] -= e * elev[i];
    }
    const s = dot(w, dir);
    const h2 = r * r - Math.max(0, dot(w, w) - s * s);
    if (h2 <= 0) continue;
    const h = Math.sqrt(h2);
    if (step > 0) out[2] += clamp(h + 0.5 * step - Math.abs(s), 0, Math.min(2 * h, step));
    else {
      const y = s + h;
      const a = h2 / (r * r);
      out[0] = Math.max(out[0], a * Math.exp(-(y * y) / (2 * FACE_MM ** 2)));
      if (y > 0) out[1] = Math.max(out[1], a * Math.exp(-y / P.tailMm.value));
    }
  }
  out[2] = Math.min(step, out[2]);
  return out;
}

/** Gemelo de airlessField. Los dos tipos de gas comparten la respuesta de la interfaz antes de la transmisión y de la PSF. */
export function airlessField(field: readonly number[], bronchus: Vec3, acinus: Vec3): [number, number] {
  const face = Math.max(bronchus[0], acinus[0]);
  const tail = Math.max(bronchus[2], acinus[1]);
  const gain = 1 + P.wallEcho.value * bronchus[1] + P.tailEcho.value * tail;
  return [field[0] * gain + (P.specularEcho.value * face + P.wallFaceEcho.value * bronchus[1]), field[1] * gain];
}
