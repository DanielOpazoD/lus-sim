import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { Mesh } from './mesh';
import type { P3 } from './math';

/**
 * Lectura de los datos de origen, que NO se copian a este repositorio (rutas por argumento). Los tres vienen de la hermana VExUS, que ya los
 * tiene en mm y en ejes del paciente (x izquierda, y anterior, z craneal), con z = 0 en la punta del xifoides para BodyParts3D.
 */
export type BoneKind = 'rib' | 'cartilage' | 'vertebra' | 'sternum';
export interface Bone extends Mesh {
  name: string;
  kind: BoneKind;
  /** −1 derecha del paciente, 1 izquierda, 0 impar. */
  side: -1 | 0 | 1;
  /** Número de costilla, cartílago o vértebra (0 en el esternón). */
  n: number;
}
const ORDINALS = 'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth'.split(' ');
const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

/** Caja torácica de BodyParts3D 4.0 (53 huesos y cartílagos): sopa de triángulos float32 comprimida, y su índice en un módulo de datos. */
export function readCage(binFile: string, indexFile: string): Bone[] {
  const source = readFileSync(indexFile, 'utf8');
  const text = (key: string) => new RegExp(`${key}['"]?\\s*:\\s*(['"\`])([\\s\\S]*?)\\1`).exec(source)?.[2];
  const names = text('names')?.split('|');
  const fields = /fields['"]?\s*:\s*(\[\s*\[[\s\S]*?\]\s*,?\s*\])/.exec(source)?.[1];
  if (!names || !fields) throw new Error(`${indexFile}: no están «names» y «fields»`);
  const spans = JSON.parse(fields.replace(/,\s*\]/g, ']')) as number[][];
  const raw = gunzipSync(readFileSync(binFile));
  if (sha256(raw) !== text('sha256Raw')) throw new Error(`${binFile}: no es el binario que describe su índice (sha256)`);
  const soup = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  return names.map((name, i) => {
    const words = name.split(' ');
    const side = words[0] === 'left' ? 1 : words[0] === 'right' ? -1 : 0;
    const kind = name.includes('cartilage')
      ? 'cartilage'
      : name.includes('rib')
        ? 'rib'
        : name.includes('vertebra')
          ? 'vertebra'
          : 'sternum';
    const n = ORDINALS.indexOf(words[side ? 1 : 0]) + 1;
    return { name, kind, side, n, ...weld(soup.subarray(spans[i][0], spans[i][0] + 3 * spans[i][1])) };
  });
}

/** La sopa viene redondeada por celda: se sueldan los vértices a 1 µm y se quitan los triángulos sin área. */
function weld(soup: Float32Array): Mesh {
  const ids = new Map<string, number>();
  const positions: number[] = [];
  const at = (v: number): number => {
    const p = [soup[3 * v], soup[3 * v + 1], soup[3 * v + 2]];
    const key = p.map((c) => Math.round(c * 1000)).join();
    let id = ids.get(key);
    if (id === undefined) {
      id = positions.length / 3;
      ids.set(key, id);
      positions.push(...p);
    }
    return id;
  };
  const indices: number[] = [];
  for (let v = 0; v < soup.length / 3; v += 3) {
    const [a, b, c] = [at(v), at(v + 1), at(v + 2)];
    if (a !== b && b !== c && a !== c) indices.push(a, b, c);
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

export interface Labels {
  data: Uint8Array;
  shape: P3;
  origin: P3;
  pitch: number;
  id(name: string | RegExp): number;
}
/** Etiquetas del caso s0028 de TotalSegmentator (1,5 mm), como textura RG8 en trozos: el byte bajo es la etiqueta. */
export function readLabels(metadataFile: string): Labels {
  const meta = JSON.parse(readFileSync(metadataFile, 'utf8')) as {
    shape: P3;
    origin: P3;
    pitch: number;
    types: { id: number; name: string }[];
    labels: { $payload: { rawSha256: string; parts: { path: string }[] } };
  };
  const ref = meta.labels.$payload;
  const raw = gunzipSync(Buffer.concat(ref.parts.map((p) => readFileSync(resolve(dirname(metadataFile), p.path)))));
  if (sha256(raw) !== ref.rawSha256) throw new Error(`${metadataFile}: las etiquetas no son las que describe (sha256)`);
  const data = new Uint8Array(raw.length / 2);
  for (let i = 0; i < data.length; i++) data[i] = raw[2 * i];
  return {
    data,
    shape: meta.shape,
    origin: meta.origin,
    pitch: meta.pitch,
    id(name) {
      const found = meta.types.filter((t) => (typeof name === 'string' ? t.name === name : name.test(t.name)));
      if (found.length !== 1) throw new Error(`${metadataFile}: ${found.length} etiquetas para «${name}»`);
      return found[0].id;
    },
  };
}

export const BODY_ANGLES = 64;
/** Perfil corporal de BodyParts3D (piel de un varón adulto): cortes cada 40 mm desde z = −400, centro y 64 radios por corte. */
export function readBodyProfile(file: string): { rows: number; data: Float32Array } {
  const b = readFileSync(file);
  const data = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  const rows = data.length / (BODY_ANGLES + 1);
  if (!Number.isInteger(rows) || rows < 11) throw new Error(`${file}: no son cortes de ${BODY_ANGLES} radios`);
  return { rows, data };
}
