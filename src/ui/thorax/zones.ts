import {
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  LinearFilter,
  LinearSRGBColorSpace,
  NearestFilter,
  RepeatWrapping,
  RGBAFormat,
  RGFormat,
  Vector3,
  type Camera,
} from 'three';
import type { AnatomyScene } from '../../anatomy/scene';
import { spanPhi, zoneCenter, zoneHeights, zoneSpan, type ZoneSet, type ZoneSpan } from '../../app/probeLocation';
import { clamp } from '../../core/vec3';
import type { Zone } from '../../lus/protocols';
import { patientToView } from './geometry';
import type { BodySurface } from './surface';

/**
 * Las zonas del protocolo sobre la piel. El contorno no es una malla flotante: un mapa (φ, z) con la distancia al borde de cada zona y su
 * número, que el material de la piel lee para trazar una línea fina que sigue el relieve, también sobre la ventana abierta. Los rótulos van en
 * HTML, para que se lean a cualquier tamaño.
 */
const WIDTH = 1024;
const HEIGHT = 512;
/** Lo que cabe en el byte de la distancia (mm): de −4, fuera, a 12, dentro. */
const RANGE = { min: -4, span: 16 };
const CORNER_MM = 7;
/** Hueco entre el borde de una zona cortada por el hombro y la piel a la que ya no se llega. */
const REACH_GAP_MM = 2;

export interface ZoneState {
  active: string | null;
  target: string | null;
  values: ReadonlyMap<string, number | 'NE'>;
  /** Lo que se escribe en el rótulo si no es el valor. */
  texts?: ReadonlyMap<string, string>;
}
interface ZoneMark {
  zone: Zone;
  code: string;
  span: ZoneSpan;
  /** Centro sobre piel accesible. */
  phi: number;
  z: number;
  tag: HTMLElement;
  /** Sitios del rótulo, por orden de preferencia. */
  spots: { at: Vector3; normal: Vector3 }[];
}
/** Lo que tapa un mando (px del lienzo). */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Cuadrado de la distancia de cada celda a la celda a cero más próxima (transformada exacta por filas y columnas), en celdas. */
export function squaredDistance(empty: Uint8Array, width: number, height: number): Float64Array {
  const FAR = 1e9;
  const d = Float64Array.from(empty, (v) => (v ? 0 : FAR));
  const size = Math.max(width, height);
  const f = new Float64Array(size);
  const hull = new Int32Array(size);
  const limit = new Float64Array(size + 1);
  const line = (offset: number, stride: number, n: number) => {
    for (let i = 0; i < n; i++) f[i] = d[offset + i * stride];
    let k = 0;
    hull[0] = 0;
    limit[0] = -Infinity;
    limit[1] = Infinity;
    for (let q = 1; q < n; q++) {
      const cut = () => (f[q] + q * q - f[hull[k]] - hull[k] * hull[k]) / (2 * (q - hull[k]));
      let s = cut();
      while (s <= limit[k]) {
        k--;
        s = cut();
      }
      hull[++k] = q;
      limit[k] = s;
      limit[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (limit[k + 1] < q) k++;
      d[offset + q * stride] = (q - hull[k]) ** 2 + f[hull[k]];
    }
  };
  for (let x = 0; x < width; x++) line(x, width, height);
  for (let y = 0; y < height; y++) line(y * width, 1, width);
  return d;
}

/** Alisa con la campana 1-4-6-4-1, de `step` en `step` celdas, por filas y columnas: la rejilla mide a saltos de una celda, y el trazo temblaría. */
function smooth(values: Float64Array, width: number, height: number, step: number): void {
  const line = new Float64Array(Math.max(width, height));
  const run = (offset: number, stride: number, n: number) => {
    for (let i = 0; i < n; i++) line[i] = values[offset + i * stride];
    const v = (i: number) => line[clamp(i, 0, n - 1)];
    for (let i = 0; i < n; i++)
      values[offset + i * stride] = (v(i - 2 * step) + v(i + 2 * step) + 4 * (v(i - step) + v(i + step)) + 6 * v(i)) / 16;
  };
  for (let y = 0; y < height; y++) run(y * width, 1, width);
  for (let x = 0; x < width; x++) run(x, width, height);
}

const arcRadius = (surface: BodySurface, phi: number): number =>
  Math.hypot(surface.torso.a * Math.sin(phi), surface.torso.b * Math.cos(phi));

/** El borde de arriba de la zona, recortado donde el hombro tapa la piel, y el de abajo. */
export function reachableHeights(scene: AnatomyScene, surface: BodySurface, span: ZoneSpan, theta: number): [number, number] {
  const [top, bottom] = zoneHeights(scene, span, theta);
  return [Math.min(top, surface.top(spanPhi(span, theta)) - REACH_GAP_MM), bottom];
}

/** Dónde se apoya la sonda al ir a una zona: su centro (`zoneCenter`) o, si lo tapa el brazo, el espacio libre más próximo a él. */
export function reachableCenter(scene: AnatomyScene, surface: BodySurface, span: ZoneSpan): { phi: number; z: number } {
  const center = zoneCenter(scene, span);
  const free = (at: { phi: number; z: number }) => at.z <= surface.top(at.phi);
  if (free(center)) return center;
  // siempre en el centro de un espacio, nunca sobre una costilla: primero en la misma línea y, si no queda ninguno, a lo ancho
  const spaces = Array.from({ length: span.icsMax - span.icsMin + 1 }, (_, i) => span.icsMin + i);
  const middle = (span.thetaMin + span.thetaMax) / 2;
  let best = { ...center, z: surface.top(center.phi), away: Infinity };
  for (let i = -8; i <= 8; i++) {
    const theta = middle + ((span.thetaMax - span.thetaMin) * i) / 18;
    for (const ics of spaces) {
      const at = zoneCenter(scene, { ...span, thetaMin: theta, thetaMax: theta, restTheta: undefined, icsMin: ics, icsMax: ics });
      const away = Math.hypot((at.phi - center.phi) * arcRadius(surface, center.phi), at.z - center.z);
      if (free(at) && away < best.away) best = { ...at, away };
    }
  }
  return { phi: best.phi, z: best.z };
}

/** Celda (mm) de la rejilla donde se mide cada zona, y margen alrededor. */
const CELL_MM = 0.6;
const PAD_MM = 6;
/** Medio ancho (celdas) con que se alisa el borde de arriba. */
const EDGE_CELLS = 18;

/**
 * Pinta en `out` (dos bytes por texel: distancia y número) la zona `index` ≥ 1. La distancia sale de la zona extendida sobre la piel: se
 * encoge `CORNER_MM` y se mide desde ahí, que da un borde a distancia constante y con las esquinas redondeadas, cualquiera que sea su forma.
 */
export function bakeZone(
  out: Uint8Array,
  index: number,
  scene: AnatomyScene,
  surface: BodySurface,
  span: ZoneSpan,
  range: { from: number; to: number },
): void {
  const turn = 2 * Math.PI;
  const [a, b] = [spanPhi(span, span.thetaMin), spanPhi(span, span.thetaMax)];
  const [left, right] = [Math.min(a, b), Math.max(a, b)];
  // arco acumulado: la rejilla mide mm de piel, no grados
  const steps = 64;
  const arc = [0];
  for (let i = 0; i < steps; i++)
    arc.push(arc[i] + (arcRadius(surface, left + ((right - left) * (i + 0.5)) / steps) * (right - left)) / steps);
  const length = arc[steps];
  const phiAt = (mm: number): number => {
    let i = 0;
    while (i < steps - 1 && arc[i + 1] < mm) i++;
    return left + ((right - left) * (i + (mm - arc[i]) / (arc[i + 1] - arc[i]))) / steps;
  };
  const columns = Math.ceil((length + 2 * PAD_MM) / CELL_MM);
  const heights = Array.from({ length: columns }, (_, c): [number, number] | null => {
    const mm = (c + 0.5) * CELL_MM - PAD_MM;
    if (mm < 0 || mm > length) return null;
    return reachableHeights(scene, surface, span, span.thetaMin + Math.abs(phiAt(mm) - a));
  });
  // el alcance viene en milímetros enteros: sin alisarlo, el borde de arriba ondula
  const tops = heights.map((h) => h?.[0] ?? NaN);
  heights.forEach((h, c) => {
    if (!h) return;
    let [sum, total] = [0, 0];
    for (let q = -EDGE_CELLS; q <= EDGE_CELLS; q++) {
      const v = tops[clamp(c + q, 0, columns - 1)];
      if (Number.isNaN(v)) continue;
      const w = Math.exp(-4.5 * (q / EDGE_CELLS) ** 2);
      sum += w * v;
      total += w;
    }
    h[0] = sum / total;
  });
  const used = heights.filter((h) => h !== null && h[0] > h[1]) as [number, number][];
  if (!used.length) return;
  const low = Math.min(...used.map((h) => h[1])) - PAD_MM;
  const rows = Math.ceil((Math.max(...used.map((h) => h[0])) + PAD_MM - low) / CELL_MM);
  const outside = new Uint8Array(columns * rows);
  for (let r = 0; r < rows; r++) {
    const z = low + (r + 0.5) * CELL_MM;
    for (let c = 0; c < columns; c++) {
      const h = heights[c];
      outside[r * columns + c] = h && z < h[0] && z > h[1] ? 0 : 1;
    }
  }
  const depth = squaredDistance(outside, columns, rows).map((d) => Math.sqrt(d) * CELL_MM);
  const corner = Math.min(CORNER_MM, 0.6 * depth.reduce((m, d) => Math.max(m, d), 0));
  const toCore = squaredDistance(
    Uint8Array.from(depth, (d) => (d >= corner ? 1 : 0)),
    columns,
    rows,
  );
  const signed = depth.map((d, i) => (d >= corner ? d : corner - Math.sqrt(toCore[i]) * CELL_MM));
  for (const step of [1, 2, 3]) smooth(signed, columns, rows, step);
  const at = (c: number, r: number) => signed[clamp(r, 0, rows - 1) * columns + clamp(c, 0, columns - 1)];

  const pad = PAD_MM / Math.min(surface.torso.a, surface.torso.b);
  const mm = (range.to - range.from) / HEIGHT;
  for (let c = Math.ceil(((left - pad) / turn) * WIDTH - 0.5); ((c + 0.5) / WIDTH) * turn <= right + pad; c++) {
    const phi = ((c + 0.5) / WIDTH) * turn;
    const t = ((clamp(phi, left, right) - left) / (right - left)) * steps;
    const i = Math.min(steps - 1, Math.floor(t));
    const along = arc[i] + (arc[i + 1] - arc[i]) * (t - i) + (phi - clamp(phi, left, right)) * arcRadius(surface, phi);
    const u = (along + PAD_MM) / CELL_MM - 0.5;
    if (u < 0 || u > columns - 1) continue;
    const column = ((c % WIDTH) + WIDTH) % WIDTH;
    for (let r = Math.max(0, Math.ceil((low - range.from) / mm)); r < HEIGHT; r++) {
      const v = (range.from + (r + 0.5) * mm - low) / CELL_MM - 0.5;
      if (v > rows - 1) break;
      const [x, y] = [Math.floor(u), Math.floor(v)];
      const row = (q: number) => at(x, q) * (1 - (u - x)) + at(x + 1, q) * (u - x);
      const d = row(y) * (1 - (v - y)) + row(y + 1) * (v - y);
      const o = 2 * (r * WIDTH + column);
      const value = Math.round((255 * clamp(d - RANGE.min, 0, RANGE.span)) / RANGE.span);
      if (value <= out[o]) continue;
      out[o] = value;
      out[o + 1] = index;
    }
  }
}

/** Lo que se ve según el estado: relleno y trazo (sRGB y opacidad) y grosor del trazo (mm). El grado va también escrito en su rótulo. */
const GRADE_COLORS = [0x1f9d6b, 0xd99a00, 0xe06a1b, 0xcf3a3a];
interface Paint {
  fill: number;
  fillAlpha: number;
  line: number;
  lineAlpha: number;
  width: number;
}
export function zonePaint(state: ZoneState, id: string): Paint {
  const value = state.values.get(id);
  const graded = typeof value === 'number' ? GRADE_COLORS[clamp(value, 0, 3)] : null;
  const base: Paint =
    graded !== null
      ? { fill: graded, fillAlpha: 0.46, line: graded, lineAlpha: 1, width: 1.5 }
      : { fill: 0xffffff, fillAlpha: value === 'NE' ? 0.12 : 0.03, line: 0xffffff, lineAlpha: 0.62, width: 0.9 };
  if (id === state.active) return { ...base, line: 0x52dcec, lineAlpha: 1, width: 1.8, ...(graded === null && { fillAlpha: 0 }) }; // teñir la piel de azul la deja gris
  if (id === state.target) return { ...base, line: 0xffffff, lineAlpha: 1, width: 1.8, ...(graded === null && { fillAlpha: 0.08 }) };
  return base;
}

/** El código corto de una zona («D4»); los protocolos por sitios no tienen uno más corto que su nombre. */
export const zoneCode = (zone: Zone): string => (zone.extent ? zone.label.split(' ')[0] : zone.label);

export class ZoneOverlay {
  readonly map: DataTexture;
  readonly palette: DataTexture;
  marks: ZoneMark[] = [];
  visible = true;
  private readonly texels = new Uint8Array(WIDTH * HEIGHT * 2);
  private readonly colors = new Uint8Array(64 * 3 * 4);

  constructor(private readonly labels: HTMLElement) {
    this.map = new DataTexture(this.texels, WIDTH, HEIGHT, RGFormat);
    this.map.wrapS = RepeatWrapping;
    this.map.wrapT = ClampToEdgeWrapping;
    this.map.minFilter = this.map.magFilter = LinearFilter;
    this.map.colorSpace = LinearSRGBColorSpace;
    this.palette = new DataTexture(this.colors, 64, 3, RGBAFormat);
    this.palette.minFilter = this.palette.magFilter = NearestFilter;
  }

  build(scene: AnatomyScene, protocol: ZoneSet, surface: BodySurface, range: { from: number; to: number }): void {
    this.texels.fill(0);
    this.labels.replaceChildren();
    this.marks = protocol.zones.map((zone, i) => {
      const span = zoneSpan(scene, zone);
      bakeZone(this.texels, i + 1, scene, surface, span, range);
      const { phi, z } = reachableCenter(scene, surface, span);
      // en la esquina de arriba y afuera: en el centro lo taparía la sonda apoyada en la zona. Si allí no cabe, en otra o en el centro
      const wide = (span.thetaMax - span.thetaMin) * arcRadius(surface, phi);
      const inset = Math.min(15, wide / 2) / arcRadius(surface, phi);
      const spots = (
        [
          [span.thetaMax - inset, 1],
          [span.thetaMin + inset, 1],
          [span.thetaMin + inset, 0],
          [span.thetaMax - inset, 0],
          [(span.thetaMin + span.thetaMax) / 2, 0.5],
        ] as const
      ).map(([theta, up]) => {
        const at = spanPhi(span, theta);
        const [top, bottom] = reachableHeights(scene, surface, span, theta);
        const middle = (top + bottom) / 2;
        const height = up === 1 ? Math.max(top - 11, middle) : up === 0 ? Math.min(bottom + 11, middle) : middle;
        return {
          at: new Vector3(...patientToView(surface.point(at, height, 3))),
          normal: new Vector3(...patientToView(surface.normal(at))).normalize(),
        };
      });
      const tag = document.createElement('span');
      tag.className = 'tx-tag';
      this.labels.append(tag);
      return {
        zone,
        code: zoneCode(zone),
        span,
        phi,
        z,
        tag,
        spots,
      };
    });
    this.map.needsUpdate = true;
  }

  paint(state: ZoneState): void {
    const put = (index: number, row: number, color: number, alpha: number) => {
      const c = new Color(color); // la paleta va en lineal, como el resto del sombreado
      this.colors.set(
        [c.r, c.g, c.b, alpha].map((v) => Math.round(v * 255)),
        4 * (row * 64 + index),
      );
    };
    this.marks.forEach(({ zone, code, tag }, i) => {
      const p = zonePaint(state, zone.id);
      put(i + 1, 0, p.fill, p.fillAlpha);
      put(i + 1, 1, p.line, p.lineAlpha);
      this.colors[4 * (2 * 64 + i + 1)] = Math.round((p.width / 4) * 255);
      const value = state.values.get(zone.id);
      tag.dataset.state = zone.id === state.active ? 'active' : zone.id === state.target ? 'target' : 'idle';
      tag.replaceChildren(code);
      delete tag.dataset.grade;
      if (value === undefined) return;
      tag.dataset.grade = String(value);
      const grade = document.createElement('b');
      grade.textContent = state.texts?.get(zone.id) ?? (value === 'NE' ? '–' : String(value));
      tag.append(grade);
    });
    this.palette.needsUpdate = true;
  }

  find(id: string | null): ZoneMark | undefined {
    return this.marks.find((m) => m.zone.id === id);
  }

  /** Coloca los rótulos de las zonas que miran a la cámara, sin pisarse ni meterse bajo los mandos; con muchos sitios, solo los que dicen algo. */
  place(camera: Camera, width: number, height: number, blocked: readonly Box[] = [], probe: readonly Box[] = []): void {
    const crowded = this.marks.length > 12;
    const eye = camera.getWorldPosition(new Vector3());
    const taken: Box[] = [...blocked];
    // primero, la activa, la propuesta y las medidas: si no caben todos, se quitan los otros
    const rank = (m: ZoneMark) => (m.tag.dataset.state !== 'idle' ? 0 : m.tag.dataset.grade ? 1 : 2);
    for (const mark of [...this.marks].sort((a, b) => rank(a) - rank(b))) {
      const { tag, spots } = mark;
      tag.hidden = true;
      if (!this.visible || (crowded && rank(mark) === 2)) continue;
      const half = 8 + 3.7 * tag.textContent.length;
      const meets = (box: Box, others: readonly Box[]) =>
        others.some((t) => t.left < box.right && t.right > box.left && t.top < box.bottom && t.bottom > box.top);
      // mejor sin tapar la sonda; el de la zona activa se pone aunque la pise
      const tries = rank(mark) === 0 ? [true, false] : [true];
      for (const { at, normal, clear } of tries.flatMap((clear) => spots.map((spot) => ({ ...spot, clear })))) {
        const facing = eye.clone().sub(at).normalize().dot(normal);
        if (facing < 0.36) continue;
        const p = at.clone().project(camera);
        const x = ((p.x + 1) / 2) * width;
        const y = ((1 - p.y) / 2) * height;
        const box = { left: x - half, right: x + half, top: y - 11, bottom: y + 11 };
        if (box.left < 2 || box.right > width - 2 || box.top < 2 || box.bottom > height - 2) continue;
        if (meets(box, taken) || (clear && meets(box, probe))) continue;
        taken.push(box);
        tag.hidden = false;
        tag.style.opacity = (0.55 + 0.45 * clamp((facing - 0.36) / 0.08, 0, 1)).toFixed(2);
        tag.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
        break;
      }
    }
  }

  dispose(): void {
    this.map.dispose();
    this.palette.dispose();
    this.labels.replaceChildren();
  }
}
