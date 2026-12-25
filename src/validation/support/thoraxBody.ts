import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/** El cuerpo realista tal como se publica, leído del repositorio, y su manifiesto. */
export interface BodyManifest {
  sha256: { gzip: string };
  bytes: { gzip: number };
  triangulos: number;
  fuentes: Record<string, { obra: string; autoria?: string; licencia: string; doi?: string; url?: string; modificaciones: string }>;
  mallas: { material: string; vertices: number; triangulos: number; piezas: [name: string, source: string, triangles: number][] }[];
}
const file = (name: string) => fileURLToPath(new URL(`../../ui/thorax/assets/${name}`, import.meta.url));
export const bodyFile = (): Buffer => readFileSync(file('torax.bin'));
export const bodyManifest = (): BodyManifest => JSON.parse(readFileSync(file('torax.json'), 'utf8')) as BodyManifest;
export const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');
/** El contenido del binario, ya descomprimido y con el descompresor de mallas listo para `decodeBody`. */
export async function bodyBytes(): Promise<Uint8Array<ArrayBuffer>> {
  await MeshoptDecoder.ready;
  return new Uint8Array(gunzipSync(bodyFile()));
}
