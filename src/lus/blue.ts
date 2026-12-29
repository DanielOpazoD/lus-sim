import { defineParameters } from '../core/evidence';
import { sitePositive, siteReadable, type Side, type SiteLine, type SiteObservation, type Zone } from './protocols';

/**
 * El protocolo BLUE (decisión 81; `docs/knowledge/clinical.md` §1.6) [@lichtenstein-blue-2008] [@lichtenstein-luci-2014]: de lo medido en
 * seis puntos, el perfil y la causa que sugiere en una insuficiencia respiratoria aguda. Reglas puras: ni ven la imagen ni saben qué
 * paciente es. El orden es el del árbol original: primero el deslizamiento por delante; con él, las líneas B; sin ellas, las venas de las
 * piernas y el punto posterolateral (PLAPS). Sin deslizamiento, las líneas B indican contacto local y el patrón B bilateral da el perfil B′. Sin ellas, se busca
 * el punto pulmonar, en cada lado donde la pleura esté quieta.
 *
 *  - [SUPUESTO] El medio perfil de cada pulmón sale de sus dos puntos de delante, y vale el peor: las fuentes dicen «predominio», sin contar
 *    puntos.
 *  - Una pleura irregular por delante que se desliza equivale al perfil C [@lichtenstein-luci-2014]; quieta y con patrón B, aporta
 *    evidencia local para B′ (decisiones 99 y 150).
 *  - El PLAPS extendido: si en el punto no hay nada, se baja un espacio [@lichtenstein-libro-2016]. Sentado, el líquido queda más abajo.
 *  - Las líneas B del PLAPS no cuentan: atrás pueden ser de la gravedad.
 *  - Las venas no se exploran aquí: se dan por libres, y la interfaz lo dice.
 */
export type BluePlace = 'upper' | 'lower' | 'plaps' | 'plapsLow';
export type BluePointId = `${Side}-${BluePlace}`;

export interface BluePoint extends Zone {
  id: BluePointId;
  place: BluePlace;
  /** Su nombre completo («superior derecho»); `label` es el rótulo corto. */
  name: string;
}

/** El espacio donde se apoya la sonda en cada punto (los de `app/startPoints.ts`, con la regla de las manos); lo comprueba `blue.test.ts`. */
const SITES: Record<BluePlace, readonly [SiteLine, number]> = {
  upper: ['midclavicular', 1],
  lower: ['anteriorAxillary', 4],
  plaps: ['posteriorAxillary', 7],
  plapsLow: ['posteriorAxillary', 8],
};
const PLACE_NAME: Record<BluePlace, string> = { upper: 'superior', lower: 'inferior', plaps: 'PLAPS', plapsLow: 'PLAPS bajo' };

const point = (side: Side, place: BluePlace): BluePoint => {
  const [line, ics] = SITES[place];
  const name = PLACE_NAME[place];
  return {
    id: `${side}-${place}`,
    side,
    place,
    label: `${name[0].toUpperCase()}${name.slice(1)} ${side === 'right' ? 'D' : 'I'}`,
    name: `${name} ${side === 'right' ? 'derecho' : 'izquierdo'}`,
    sites: [{ side, line, ics }],
  };
};

/** Los seis puntos, y el espacio de debajo de cada PLAPS, en el orden en que se miran: los cuatro de delante deciden si hacen falta los de atrás. */
export const BLUE: { readonly id: 'blue'; readonly zones: BluePoint[] } = {
  id: 'blue',
  zones: [
    point('right', 'upper'),
    point('right', 'lower'),
    point('left', 'upper'),
    point('left', 'lower'),
    point('right', 'plaps'),
    point('right', 'plapsLow'),
    point('left', 'plaps'),
    point('left', 'plapsLow'),
  ],
};
export const isBack = (p: Pick<BluePoint, 'place'>): boolean => p.place === 'plaps' || p.place === 'plapsLow';
const FRONT = BLUE.zones.filter((p) => !isBack(p));
const BACK = BLUE.zones.filter(isBack);

/** Lo que dice un punto. Por delante, las letras del protocolo; atrás, si hay consolidación o derrame (`plaps`) o no (`clear`). */
export type BlueSign = 'A' | 'A′' | 'B' | 'B?' | 'isolated' | 'B′' | 'C' | 'plaps' | 'clear';

/** El signo de un punto, o null si lo medido no basta para decirlo: sin saber si la pleura se desliza no se descarta un neumotórax. */
export function blueSign(place: BluePlace, o: SiteObservation): BlueSign | null {
  const still = o.unread === 'air';
  if (isBack({ place })) return o.consolidation || o.effusion ? 'plaps' : siteReadable(o) || still ? 'clear' : null;
  if (o.consolidation) return 'C';
  if (still) return 'A′';
  if (!siteReadable(o)) return null;
  // Una B aislada indica contacto local. El perfil B′ exige patrón B (decisión 147), también con pleura irregular.
  if (o.sliding === 'absent') {
    if (sitePositive(o)) return 'B′';
    return o.count > 0 ? 'isolated' : null;
  }
  // la pleura irregular equivale al perfil C si se desliza: sin saber si lo hace (el clip no lo deja decidir), se queda en lo que digan sus
  // líneas B, y no pasa por delante de un B′ del mismo pulmón (decisión 105: con la línea engrosada el SDRA da más pleura irregular)
  if (o.irregularPleura && o.sliding === 'present') return 'C';
  if (sitePositive(o)) return o.sliding === 'present' ? 'B' : 'B?';
  return o.sliding === 'present' ? 'A' : null;
}

/** Lo que manda en un pulmón, de más a menos: el neumotórax es lo que no puede esperar. */
const WEIGHT: readonly BlueSign[] = ['A′', 'C', 'B′', 'isolated', 'B?', 'B', 'A'];

export type BlueProfile = 'A' | 'A′' | 'B' | 'B′' | 'A/B' | 'C' | 'A-V-PLAPS' | 'nude';
/** Los nudos del árbol: las preguntas, los perfiles y las causas. */
export type BlueNode =
  | 'sliding'
  | 'front'
  | 'frontStill'
  | 'profileB'
  | 'profileMixed'
  | 'profileA'
  | 'profileStillB'
  | 'profileStill'
  | 'lungPoint'
  | 'veins'
  | 'plaps'
  | BlueOutcome
  | 'embolism';
export type BlueOutcome = 'edema' | 'pneumonia' | 'pneumothorax' | 'obstructive';

export interface BlueFindings {
  readonly points: ReadonlyMap<BluePointId, SiteObservation>;
  /** El punto pulmonar de cada lado: se vio, o se buscó y no apareció; sin dato, aún no se ha buscado. */
  readonly lungPoint: Readonly<Partial<Record<Side, boolean>>>;
  /** Los puntos que se dieron por imposibles de ver. */
  readonly skipped?: ReadonlySet<BluePointId>;
}

export interface BlueState {
  /** Qué toca: los cuatro puntos de delante, buscar el punto pulmonar, los de atrás, o nada más. */
  step: 'front' | 'lungPoint' | 'plaps' | 'done';
  /** El punto que toca medir; null cuando no queda ninguno por medir. */
  next: BluePoint | null;
  signs: ReadonlyMap<BluePointId, BlueSign>;
  /** El medio perfil de cada pulmón, con sus dos puntos de delante medidos. */
  lungs: Record<Side, BlueSign | null>;
  /** Si hay PLAPS a cada lado: basta con uno de sus dos espacios para que lo haya, y hacen falta los dos para que no. */
  backs: Record<Side, 'plaps' | 'clear' | null>;
  /** Los pulmones sin deslizamiento ni líneas B: en cada uno se busca el punto pulmonar. */
  still: Side[];
  /** El punto pulmonar de esos pulmones, y de otro donde se haya visto: visto, no aparece, o null si falta buscarlo. */
  lungPoints: Partial<Record<Side, boolean | null>>;
  /** El lado donde toca buscarlo. Con la causa ya dicha, queda por mirar el otro pulmón. */
  search: Side | null;
  /** Los puntos que se dejaron sin ver. */
  unseen: BluePoint[];
  profile: BlueProfile | null;
  /** La causa que sugiere; null mientras no se sabe, y también al acabar sin punto pulmonar o sin ver algún punto: el árbol no concluye. */
  outcome: BlueOutcome | null;
  /** Lo recorrido del árbol, en orden, y la pregunta en la que está. */
  path: BlueNode[];
  question: BlueNode | null;
}

export function blueState({ points, lungPoint, skipped = new Set() }: BlueFindings): BlueState {
  const signs = new Map<BluePointId, BlueSign>();
  for (const p of BLUE.zones) {
    const o = points.get(p.id);
    const s = o && blueSign(p.place, o);
    if (s) signs.set(p.id, s);
  }
  const lung = (side: Side): BlueSign | null => {
    const own = FRONT.filter((p) => p.side === side).map((p) => signs.get(p.id));
    return own.every((s) => s) ? WEIGHT.find((w) => own.includes(w))! : null;
  };
  const lungs = { right: lung('right'), left: lung('left') };
  const back = (side: Side): 'plaps' | 'clear' | null => {
    const own = BACK.filter((p) => p.side === side).map((p) => signs.get(p.id));
    return own.includes('plaps') ? 'plaps' : own.every((s) => s) ? 'clear' : null;
  };
  const backs = { right: back('right'), left: back('left') };
  const missing = (list: readonly BluePoint[]): BluePoint | null => list.find((p) => !signs.has(p.id) && !skipped.has(p.id)) ?? null;
  const still = (['right', 'left'] as const).filter((side) => FRONT.some((p) => p.side === side && signs.get(p.id) === 'A′'));
  const seen = (side: Side): boolean =>
    FRONT.some((p) => p.side === side && points.get(p.id)?.sliding === 'lungPoint' && signs.get(p.id) === 'A′');
  const lungPoints: BlueState['lungPoints'] = {};
  for (const side of ['right', 'left'] as const)
    if (still.includes(side) || lungPoint[side]) lungPoints[side] = seen(side) || (lungPoint[side] ?? null);
  const at = (rest: Pick<BlueState, 'step' | 'path'> & Partial<BlueState>): BlueState => ({
    next: null,
    profile: null,
    outcome: null,
    question: null,
    signs,
    lungs,
    backs,
    still,
    lungPoints,
    search: null,
    unseen: BLUE.zones.filter((p) => skipped.has(p.id) && !signs.has(p.id)),
    ...rest,
  });

  const front = missing(FRONT);
  if (front) {
    const some = FRONT.some((p) => signs.has(p.id));
    if (still.length) return at({ step: 'front', next: front, path: ['sliding', 'frontStill', 'profileStill'] });
    const stuck = [...signs.values()].some((s) => s === 'B′' || s === 'isolated');
    return at({ step: 'front', next: front, path: some ? ['sliding'] : [], question: some ? (stuck ? 'frontStill' : 'front') : 'sliding' });
  }
  if (still.length) {
    const path: BlueNode[] = ['sliding', 'frontStill', 'profileStill'];
    const found = lungPoints.right || lungPoints.left;
    // uno basta para decir neumotórax, pero en el otro pulmón también puede haberlo: se busca igual
    const search = still.find((side) => lungPoints[side] === null) ?? null;
    return at({
      step: search ? 'lungPoint' : 'done',
      search,
      profile: 'A′',
      outcome: found ? 'pneumothorax' : null,
      path: found ? [...path, 'lungPoint', 'pneumothorax'] : search ? path : [...path, 'lungPoint'],
      question: found || !search ? null : 'lungPoint',
    });
  }
  const blind = (list: readonly BluePoint[]): boolean => list.some((p) => !signs.has(p.id));
  if (blind(FRONT)) return at({ step: 'done', path: ['sliding'] });
  const both = [lungs.right!, lungs.left!];
  const mixed: BlueProfile | null = both.includes('C') ? 'C' : both.includes('B′') ? 'B′' : both[0] !== both[1] ? 'A/B' : null;
  const path: BlueNode[] = ['sliding', 'front'];
  if (both.every((sign) => sign === 'B′'))
    return at({ step: 'done', profile: 'B′', outcome: 'pneumonia', path: ['sliding', 'frontStill', 'profileStillB', 'pneumonia'] });
  // Antes de atribuir B o A/B, volver al primer punto sin patrón concluyente o sin movilidad valorable.
  const retry = FRONT.find((p) => signs.get(p.id) === 'isolated' || signs.get(p.id) === 'B?');
  if (retry && mixed !== 'C') {
    if (signs.get(retry.id) === 'isolated') return at({ step: 'done', next: retry, path: ['sliding'], question: 'frontStill' });
    return at({ step: 'done', next: retry, path: [], question: 'sliding' });
  }
  if (mixed === 'B′') {
    // Hallazgo unilateral. Se puede revisar ese punto sin atribuir una causa a todo el examen.
    const unilateral = FRONT.find((p) => signs.get(p.id) === 'B′')!;
    return at({ step: 'done', next: unilateral, path: ['sliding'], question: 'frontStill' });
  }
  if (mixed) return at({ step: 'done', profile: mixed, outcome: 'pneumonia', path: [...path, 'profileMixed', 'pneumonia'] });
  if (both[0] === 'B') return at({ step: 'done', profile: 'B', outcome: 'edema', path: [...path, 'profileB', 'edema'] });
  path.push('profileA', 'veins');
  if (backs.right === 'plaps' || backs.left === 'plaps')
    return at({ step: 'done', profile: 'A-V-PLAPS', outcome: 'pneumonia', path: [...path, 'plaps', 'pneumonia'] });
  const behind = missing(BACK);
  if (behind) return at({ step: 'plaps', next: behind, profile: 'A', path, question: 'plaps' });
  if (blind(BACK)) return at({ step: 'done', profile: 'A', path: [...path, 'plaps'] });
  return at({ step: 'done', profile: 'nude', outcome: 'obstructive', path: [...path, 'plaps', 'obstructive'] });
}

const SOURCE = ['lichtenstein-blue-2008'];
const share = (value: number, note: string) => ({
  value,
  unit: '%',
  range: [0, 100] as [number, number],
  evidence: 'documentado' as const,
  sources: SOURCE,
  note: `${note}. 260 pacientes de UCI con insuficiencia respiratoria aguda; diagnóstico final del equipo (Tabla 4)`,
});

/** Lo que acertó cada perfil en el estudio original: se enseña con el resultado, para que no se lea como una certeza. */
export const BLUE_ACCURACY = defineParameters('lus.blueAccuracy', {
  edemaSensitivity: share(97, 'Perfil B: 62 de 64 edemas'),
  edemaSpecificity: share(95, 'Perfil B: 187 de 196'),
  pneumoniaSensitivity: share(89, 'Perfiles B′, A/B, C y A-V-PLAPS juntos: 74 de 83 neumonías'),
  pneumoniaSpecificity: share(94, 'Perfiles B′, A/B, C y A-V-PLAPS juntos: 167 de 177'),
  pneumothoraxSensitivity: share(88, 'Perfil A′ con punto pulmonar: 8 de 9; el resumen del artículo dice 81 %'),
  pneumothoraxSpecificity: share(100, 'Perfil A′ con punto pulmonar: 251 de 251'),
  obstructiveSensitivity: share(89, 'Perfil A sin trombosis ni PLAPS: 74 de 83 EPOC o asma'),
  obstructiveSpecificity: share(97, 'Perfil A sin trombosis ni PLAPS: 172 de 177'),
});

export function blueAccuracy(outcome: BlueOutcome): { sensitivity: number; specificity: number } {
  const p = BLUE_ACCURACY.params;
  return { sensitivity: p[`${outcome}Sensitivity`].value, specificity: p[`${outcome}Specificity`].value };
}
