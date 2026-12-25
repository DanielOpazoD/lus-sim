import { BufferAttribute, BufferGeometry } from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { SurfaceTable } from './surface';

/**
 * El cuerpo realista: un gzip con una cabecera JSON y los tramos comprimidos con meshopt (`tools/thorax/build.ts`). Se pide aparte y después
 * de la primera imagen; su procedencia y su licencia están en `assets/torax.json`.
 */
export type BodyMaterial = 'bone' | 'lung' | 'viscera' | 'diaphragm' | 'skin';
export interface BodyAsset {
  meshes: ReadonlyMap<BodyMaterial, BufferGeometry>;
  /** null en el cuerpo de reserva: su piel es la elipse del modelo. */
  surface: SurfaceTable | null;
}
type Span = [number, number];
interface Header {
  version: number;
  torso: { a: number; b: number };
  step: number;
  meshes: { material: BodyMaterial; origin: number[]; vertices: number; indices: number; v: Span; i: Span }[];
  heights: { phi: number; from: number; to: number; rows: number; step: number; bytes: Span };
  reach: Span;
}
const VERTEX_BYTES = 12;

export async function loadBody(signal: AbortSignal, url = new URL('./assets/torax.bin', import.meta.url).href): Promise<BodyAsset> {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error(`Tórax 3D: el servidor respondió ${response.status}`);
  const raw = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  await MeshoptDecoder.ready;
  return decodeBody(new Uint8Array(raw));
}

export function decodeBody(raw: Uint8Array<ArrayBuffer>): BodyAsset {
  const length = new DataView(raw.buffer, raw.byteOffset).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + length))) as Header;
  if (header.version !== 1) throw new Error(`Tórax 3D: versión ${header.version} del binario, se esperaba la 1`);
  const body = raw.subarray(4 + length);
  const table = ([from, bytes]: Span) => new Int16Array(body.slice(from, from + bytes).buffer);
  const { bytes, ...grid } = header.heights;
  return {
    meshes: new Map(header.meshes.map((m) => [m.material, geometry(m, body, header.step)])),
    surface: { ...header.torso, ...grid, heights: table(bytes), reach: table(header.reach) },
  };
}

/** De mm del paciente (x izquierda, y anterior, z craneal) a metros del visor (x izquierda, y arriba, z al frente). */
function geometry(m: Header['meshes'][number], body: Uint8Array, step: number): BufferGeometry {
  const packed = new Uint8Array(m.vertices * VERTEX_BYTES);
  MeshoptDecoder.decodeVertexBuffer(packed, m.vertices, VERTEX_BYTES, body.subarray(m.v[0], m.v[0] + m.v[1]));
  const index = new Uint32Array(m.indices);
  MeshoptDecoder.decodeIndexBuffer(new Uint8Array(index.buffer), m.indices, 4, body.subarray(m.i[0], m.i[0] + m.i[1]));
  const short = new Int16Array(packed.buffer);
  const signed = new Int8Array(packed.buffer);
  const position = new Float32Array(3 * m.vertices);
  const normal = new Int8Array(4 * m.vertices);
  const extra = new Uint8Array(4 * m.vertices);
  for (let i = 0; i < m.vertices; i++) {
    const s = 6 * i;
    const b = VERTEX_BYTES * i;
    position[3 * i] = (m.origin[0] + short[s] * step) / 1000;
    position[3 * i + 1] = (m.origin[2] + short[s + 2] * step) / 1000;
    position[3 * i + 2] = (m.origin[1] + short[s + 1] * step) / 1000;
    normal[4 * i] = signed[b + 8];
    normal[4 * i + 1] = signed[b + 10];
    normal[4 * i + 2] = signed[b + 9];
    extra[4 * i] = packed[b + 6];
    extra[4 * i + 1] = packed[b + 7];
    extra[4 * i + 2] = packed[b + 11];
  }
  // el cambio de ejes refleja: se invierte el orden de cada triángulo para que siga mirando hacia fuera
  for (let t = 0; t < index.length; t += 3) [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]];
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(position, 3));
  g.setAttribute('normal', new BufferAttribute(normal, 4, true));
  g.setAttribute('extra', new BufferAttribute(extra, 4, true));
  g.setIndex(new BufferAttribute(m.vertices < 65536 ? new Uint16Array(index) : index, 1));
  return g;
}
