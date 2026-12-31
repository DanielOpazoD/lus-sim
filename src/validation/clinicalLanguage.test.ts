import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Lo que lee el alumno está en lenguaje médico (decisión 85): «disnea», no «falta de aire». Se miran todos los textos de la interfaz y de los
 * casos, sacados del código con el analizador de TypeScript; los comentarios y las notas de evidencia no llegan a la pantalla.
 */
const COLLOQUIAL: ReadonlyArray<readonly [pattern: RegExp, instead: string]> = [
  [/falta(?:r|ba)?(?: \S+){0,2} (?:de|el) aire/i, 'disnea'],
  [/ahog[ao]/i, 'disnea'],
  [/dolor (?:al respirar|de costado|en el (?:costado|pecho))/i, 'dolor pleurítico o torácico'],
  [/(?:pega|peg[oó]|pegad[ao]s?|pegan)\b/i, 'adherencias pleurales'],
  [/pulm[oó]n(?:es)? (?:sin aire|blancos?|mojados?|sec[oa]s?)/i, 'consolidación, o agua pulmonar extravascular'],
  [/(?:hincha|tumbad|acostad)/i, 'edema; decúbito'],
  [/\b(?:piernas|espalda|costado|barriga|pecho)\b/i, 'extremidades inferiores, región posterior, hemitórax'],
  [/\b(?:golpe|germen|mancha|suero|sudores|pastillas|jirones)\b/i, 'traumatismo, agente etiológico, opacidad, cristaloides, diaforesis'],
  [/(?:banda|l[ií]quido) negr[ao]/i, 'colección anecoica'],
  [/\bgris(?:es)? como\b/i, 'ecogenicidad similar a'],
  [
    /pleuras? (?:quieta|rota|irregular|no se desliza|se desliza|tampoco)/i,
    'deslizamiento abolido o presente; línea pleural irregular o fragmentada',
  ],
  [/(?:no )?se desliza/i, 'deslizamiento pleural presente o abolido'],
  [/(?:a trechos|a parches|por delante|por detr[aá]s|de lado\b)/i, 'segmentaria; parcheada; región anterior, posterior o lateral'],
  [/(?:los dos lados|las dos bases|l[ií]neas B juntas)/i, 'bilateral; ambas bases; coalescentes'],
  [/m[uú]sculos del cuello|dedos en palillo/i, 'musculatura accesoria; acropaquia'],
  [/coraz[oó]n (?:trabaja|se contrae)|«del coraz[oó]n»/i, 'función sistólica; insuficiencia cardiaca'],
];

const ROOT = join(import.meta.dirname, '../..');
const under = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.ts'))
    .map((f) => join(dir, f));
const FILES = [
  ...under('src/cases'),
  ...under('src/lus'),
  ...under('src/ui'),
  ...['exam', 'blueExam', 'probeLocation', 'heartFailure'].map((f) => `src/app/${f}.ts`),
];

/** Los textos de un archivo que pueden llegar a la pantalla: sin las notas de `defineParameters` ni los mensajes de error internos. */
function strings(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(join(ROOT, file), 'utf8'), ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) || ts.isThrowStatement(n)) return;
    if (ts.isPropertyAssignment(n) && n.name.getText() === 'note') return;
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) out.push(n.text);
    // las frases partidas con «+» se leen enteras
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const parts: string[] = [];
      const join = (e: ts.Node): void => {
        if (ts.isBinaryExpression(e)) [e.left, e.right].forEach(join);
        else if (ts.isStringLiteralLike(e)) parts.push(e.text);
      };
      join(n);
      out.push(parts.join(''));
    }
    ts.forEachChild(n, visit);
  };
  visit(source);
  return out;
}

const slips = (text: string): string[] =>
  COLLOQUIAL.flatMap(([pattern, instead]) => {
    const hit = pattern.exec(text);
    return hit ? [`«${hit[0]}» en «${text.slice(0, 90)}»: usa ${instead}`] : [];
  });

describe('lenguaje médico en lo que lee el alumno', () => {
  it.each(FILES)('%s', (file) => {
    expect(strings(file).flatMap(slips)).toEqual([]);
  });

  it.each(['index.html', 'public/referencias.html'])('%s', (file) => {
    const text = readFileSync(join(ROOT, file), 'utf8')
      .replace(/<style>[\s\S]*?<\/style>/g, ' ')
      .replace(/<(?:svg|script|link)[\s\S]*?>/g, ' ');
    expect(slips(text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '))).toEqual([]);
  });

  it('reconoce lo coloquial que motivó la regla', () => {
    for (const text of [
      '66 años, falta de aire',
      'le falta el aire al caminar',
      'La inflamación pega las dos pleuras.',
      'Pulmón sin aire, gris como el hígado',
      'La pleura no se desliza',
    ])
      expect(slips(text), text).not.toEqual([]);
    for (const text of [
      'Disnea de esfuerzo',
      'Deslizamiento pleural abolido por adherencias inflamatorias',
      'Hepatización con broncograma aéreo',
    ])
      expect(slips(text), text).toEqual([]);
  });
});
