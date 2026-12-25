/**
 * Código alcanzable de un shader, tal como lo ve un compilador que pone en línea cada llamada (SwiftShader, el Chromium sin GPU de la
 * e2e y del CI): el texto de una función cuenta tantas veces como copias suyas entran en `main`, por todos los caminos de llamadas. El
 * largo del archivo no lo dice: `classifyWith` está escrita una vez y llamada tres es el triple de programa.
 *
 * La unidad es la pieza de código (identificador, número u operador; no la puntuación que solo separa), así que ni los comentarios ni
 * el minificado la cambian. NO es el marco de pila del compilador, que depende de lo que vive a la vez, ni lo predice: con el mismo
 * tamaño un programa muere y otro no (`shaderLimits.test.ts`). Sirve de cota prudente, no de frontera.
 */
interface GlslFunction {
  readonly params: number;
  readonly size: number;
  readonly calls: ReadonlyArray<{ readonly name: string; readonly args: number }>;
}

const TYPE = '(?:void|float|int|bool|uint|[iub]?vec[234]|mat[234]|[A-Z]\\w*)';
const pieces = (code: string): number =>
  (code.match(/[A-Za-z_]\w*|\d*\.?\d+(?:e[+-]?\d+)?|[^\s\w]/g) ?? []).filter((t) => !/^[;,(){}]$/.test(t)).length;

/** Los argumentos de una llamada cuyo paréntesis se abre justo antes de `at`. */
function argumentsAt(code: string, at: number): number {
  let depth = 1;
  let commas = 0;
  let empty = true;
  for (let i = at; i < code.length; i++) {
    const c = code[i];
    if (c === '(' || c === '[') depth++;
    else if ((c === ')' || c === ']') && --depth === 0) return empty ? 0 : commas + 1;
    else if (c === ',' && depth === 1) commas++;
    if (!/\s/.test(c)) empty = false;
  }
  throw new Error('paréntesis sin cerrar');
}

function parse(src: string): Map<string, GlslFunction[]> {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const bodies: { name: string; params: number; body: string }[] = [];
  const head = new RegExp(`(?:^|[\\n;}])\\s*${TYPE}\\s+(\\w+)\\s*\\(([^()]*)\\)\\s*\\{`, 'g');
  for (let m = head.exec(code); m; m = head.exec(code)) {
    const from = head.lastIndex;
    let end = from;
    for (let depth = 1; depth > 0; end++) {
      if (end >= code.length) throw new Error(`${m[1]}: llave sin cerrar`);
      depth += code[end] === '{' ? 1 : code[end] === '}' ? -1 : 0;
    }
    bodies.push({ name: m[1], params: m[2].trim() ? m[2].split(',').length : 0, body: code.slice(from, end - 1) });
    head.lastIndex = end - 1;
  }
  const names = new Set(bodies.map((b) => b.name));
  const out = new Map<string, GlslFunction[]>();
  for (const { name, params, body } of bodies) {
    const calls = [...body.matchAll(/\b(\w+)\s*\(/g)]
      .filter((c) => names.has(c[1]))
      .map((c) => ({ name: c[1], args: argumentsAt(body, c.index + c[0].length) }));
    out.set(name, [...(out.get(name) ?? []), { params, size: pieces(body), calls }]);
  }
  return out;
}

/** Piezas de código alcanzables desde `main`, con cada llamada puesta en línea. Las sobrecargas se distinguen por el número de argumentos. */
export function inlinedSize(src: string): number {
  const fns = parse(src);
  const memo = new Map<GlslFunction, number>();
  const sizeOf = (name: string, args: number): number => {
    const f = (fns.get(name) ?? []).find((x) => x.params === args);
    if (!f) throw new Error(`${name} con ${args} argumentos: no está en el shader`);
    let total = memo.get(f);
    if (total === undefined) {
      total = f.size + f.calls.reduce((n, c) => n + sizeOf(c.name, c.args), 0);
      memo.set(f, total);
    }
    return total;
  };
  return sizeOf('main', 0);
}
