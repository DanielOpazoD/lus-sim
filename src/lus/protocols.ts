/**
 * Protocolos de ecografía pulmonar en la insuficiencia cardiaca (lus-sim, decisión 52; `docs/HEART_FAILURE.md` §3 y
 * `docs/knowledge/clinical.md` §6.3): reglas puras sobre lo medido en cada sitio, sin ver la imagen ni el modelo
 * (`docs/ARCHITECTURE.md`: `lus` aplica las reglas; `measure` mide). Cada protocolo es un dato: sus sitios (lado, línea del
 * tórax, espacio intercostal), cómo se agrupan en zonas, el valor de una zona, la agregación y sus cortes con su fuente. Así el
 * mismo estado por espacio intercostal da, por construcción, la cifra de cada protocolo: la conversión entre ellos es una
 * **predicción del modelo**, no un dato publicado (ninguna conversión 4 ↔ 8 ↔ 28 está validada).
 */

export type Side = 'right' | 'left';
/** Las líneas del tórax (las de `anatomy/thoraxLines.ts`, que `lus` no importa). */
export type SiteLine =
  'parasternal' | 'midclavicular' | 'anteriorAxillary' | 'midaxillary' | 'posteriorAxillary' | 'scapular' | 'paravertebral';

export interface Site {
  side: Side;
  line: SiteLine;
  /** Espacio intercostal (1–11). */
  ics: number;
}

export interface Zone {
  id: string;
  label: string;
  side: Side;
  /** Los sitios de la zona: su valor es el del peor (2026, D6_7.4; EACVI). */
  sites: Site[];
  /** El área de la zona, si es más que sus sitios (decisión 56); sin ella, el entorno de su sitio. */
  extent?: ZoneExtent;
}

/** El área de una zona sobre la piel: la cara (anterior, del esternón a la axilar anterior; lateral, a la posterior; posterior, a la columna) y sus espacios. */
export interface ZoneExtent {
  face: 'anterior' | 'lateral' | 'posterior';
  /** El primer y el último espacio intercostal, incluidos. */
  ics: [number, number];
}

/** Lo medido en un sitio (un clip): las líneas B de su peor cuadro (`measure/bLines.ts`) y lo demás, por mayoría (`measure/lungSolid.ts`). */
export interface SiteObservation {
  /**
   * N_B del clip (discretas o %/10 si confluyen). NaN si el clip no se pudo leer (`unread` dice por qué): no es 0, es «no
   * evaluable».
   */
  count: number;
  /**
   * Por qué no se leyó: la ganancia satura (`bright`) o no llega (`dark`), no se ve la pleura (`noPleura`: hueso o mal apoyo) o se ve
   * pero no cabe lo que hay debajo (`depth`), solo hay tejido sin aire dentro (`tissue`), que puede ser pulmón, hígado o bazo, la sonda
   * está muy inclinada (`oblique`), el derrame no deja pulmón donde contar (`effusion`) o la pleura está quieta y sin líneas B
   * (`air`): puede haber aire delante del pulmón, y un 0 diría que está sano. En lo alto de la axila y de la espalda (`still`) tampoco se
   * sabe: ahí el pulmón sano casi no se desliza.
   */
  unread?: 'bright' | 'dark' | 'noPleura' | 'depth' | 'tissue' | 'oblique' | 'effusion' | 'air' | 'still';
  confluent: boolean;
  /** Fracción de la pleura visible ocupada por líneas B, separadas o juntas (0–1): separa el grado 1 del 2 (consenso de 2026). */
  coverage?: number;
  /** Ejes discretos entre las sombras que delimitan la ventana central del cuadro elegido. */
  centralCount?: number;
  /** Pulmón sin aire bajo la pleura: el patrón de tejido. */
  consolidation?: boolean;
  /** Línea pleural irregular o fragmentada. */
  irregularPleura?: boolean;
  /** Derrame en el sitio. En los protocolos de líneas B la zona no es evaluable (EACVI); el puntaje LUS mira el pulmón visible y lo informa aparte. */
  effusion?: boolean;
  /** El derrame lleva tabiques o ecos finos (decisión 80). */
  complexEffusion?: boolean;
  /** Tabiques visibles. Orientan a exudado sin excluir un trasudado (decisión 133). */
  septated?: boolean;
  /** ¿Se desliza la pleura? `lungPoint`: a un lado sí y al otro no, en la misma imagen. Sin él, no se pudo saber. */
  sliding?: 'present' | 'absent' | 'lungPoint';
}

export type ProtocolId = 'lus12' | 'blue28' | 'zones8score' | 'zones8count' | 'zones6' | 'zones4platz' | 'stress4';

export interface Band {
  /** Límite superior incluido (Infinity el último). */
  upTo: number;
  label: string;
}

export interface Flag {
  label: string;
  test: (r: ProtocolResult) => boolean;
  source: string;
}

export interface Protocol {
  id: ProtocolId;
  label: string;
  /** Orientación de la sonda en cada sitio: longitudinal (cruza las costillas) o intercostal (paralela a ellas). */
  orientation: 'longitudinal' | 'intercostal';
  zones: Zone[];
  /** `count`: el valor de la zona es N_B con tope de 10; `positive`: 1 si ≥ 3 líneas en un cuadro o confluentes; `score`: el grado LUS, 0–3. */
  value: 'count' | 'positive' | 'score';
  /** Máximo del agregado (para la escala del mapa). */
  max: number;
  bands: Band[];
  flags: Flag[];
  sources: string[];
  description: string;
}

export interface ZoneResult {
  zone: Zone;
  /** Algún sitio legible con líneas B positivas, aunque la consolidación determine el grado. */
  positive: boolean;
  /** Deslizamiento demostrado en al menos un sitio legible de la zona. */
  slidingPresent: boolean;
  /**
   * null: sin medir; 'NE': no evaluable (derrame; en los protocolos que cuentan, consolidación sin tres líneas B; o los sitios legibles
   * no bastan: un sitio ilegible pudo ser el peor); un número con `partial`: cota inferior (el peor de los sitios legibles, y un sitio
   * ilegible pudo ser peor).
   */
  value: number | null | 'NE';
  /** Sitios medidos de la zona. */
  measured: number;
  /** La zona tiene un sitio ilegible (conteo NaN) que pudo cambiar su valor: no es una medida completa. */
  partial: boolean;
}

export interface ProtocolResult {
  protocol: Protocol;
  zones: ZoneResult[];
  /** Suma (o número de zonas positivas) de las zonas evaluables medidas. */
  total: number;
  /** Zonas positivas por lado (≥ 3 o confluentes). */
  positive: Record<Side, number>;
  /** Zonas medidas y evaluables por lado. */
  evaluable: Record<Side, number>;
  /** Cobertura del recorrido. Todas las zonas medidas y ninguna parcial, incluso si alguna no admite valor. */
  complete: boolean;
  /** Zonas con un sitio ilegible que pudo cambiar su valor: el total es entonces una cota inferior. */
  partialZones: number;
  /** La banda clínica exige un valor numérico sin parcialidad en cada zona. */
  band: string | null;
  flags: string[];
}

/** El tope de 10 por sitio de la regla %/10 (28 sitios, EACVI, estrés). */
export const SITE_CAP = 10;

const site = (side: Side, line: SiteLine, ics: number): Site => ({ side, line, ics });
const zone = (id: string, label: string, side: Side, sites: Site[], extent?: ZoneExtent): Zone => ({ id, label, side, sites, extent });
const lines = (side: Side, ls: SiteLine[], ics: number[]): Site[] => ls.flatMap((l) => ics.map((n) => site(side, l, n)));

/** Los 28 sitios (Jambrik 2004; Gargani y Volpicelli 2014): PSL, MCL, AAL y MAL × EIC 2–5 a la derecha y 2–4 a la izquierda. */
function blue28Zones(): Zone[] {
  const out: Zone[] = [];
  const L: SiteLine[] = ['parasternal', 'midclavicular', 'anteriorAxillary', 'midaxillary'];
  const short: Record<SiteLine, string> = {
    parasternal: 'PE',
    midclavicular: 'MC',
    anteriorAxillary: 'AA',
    midaxillary: 'AM',
    posteriorAxillary: 'AP',
    scapular: 'ES',
    paravertebral: 'PV',
  };
  for (const side of ['right', 'left'] as const)
    for (const l of L)
      for (const n of side === 'right' ? [2, 3, 4, 5] : [2, 3, 4])
        out.push(zone(`${side}-${l}-${n}`, `${side === 'right' ? 'D' : 'I'} ${short[l]} ${n}`, side, [site(side, l, n)]));
  return out;
}

/**
 * Las 8 zonas (Volpicelli 2006 y 2012; EACVI 2023): por lado, anterior superior e inferior (del esternón a la axilar anterior,
 * separadas hacia el EIC 2–3) y lateral superior y basal (de la axilar anterior a la posterior). Cada zona con los sitios donde
 * se busca su peor espacio intercostal.
 *
 * Las áreas (decisión 56), de `docs/knowledge/clinical.md` §3.3: la anterior, de la clavícula al 3.er espacio y de ahí al diafragma;
 * la lateral, por mitades (el consenso de 2026 no fija reparos: cada zona, más o menos la mitad de los espacios visibles). En el
 * EIC 5 izquierdo no hay sitio paraesternal, y el área empieza a medio camino de la medioclavicular: junto al esternón está el corazón,
 * que en el modelo llega a 60 mm de la línea media, y un clip allí no cuenta las líneas B de esa zona del pulmón.
 */
function zones8(): Zone[] {
  const out: Zone[] = [];
  for (const side of ['right', 'left'] as const) {
    const s = side === 'right' ? 'D' : 'I';
    out.push(
      zone(`${side}-ant-sup`, `${s}1 anterior superior`, side, lines(side, ['parasternal', 'midclavicular'], [2, 3]), {
        face: 'anterior',
        ics: [1, 3],
      }),
    );
    out.push(
      zone(
        `${side}-ant-inf`,
        `${s}2 anterior inferior`,
        side,
        lines(side, ['parasternal', 'midclavicular'], [4, 5]).filter((s) => side === 'right' || siteKey(s) !== 'left-parasternal-5'),
        { face: 'anterior', ics: [4, 5] },
      ),
    );
    out.push(
      zone(`${side}-lat-sup`, `${s}3 lateral superior`, side, lines(side, ['anteriorAxillary', 'midaxillary'], [3, 4]), {
        face: 'lateral',
        ics: [2, 4],
      }),
    );
    out.push(
      zone(`${side}-lat-bas`, `${s}4 lateral basal`, side, lines(side, ['midaxillary', 'posteriorAxillary'], [5, 6]), {
        face: 'lateral',
        ics: [5, 7],
      }),
    );
  }
  return out;
}

const z8 = zones8();

/**
 * Las 12 zonas del puntaje LUS (Bouhemad; Mongodi 2024; `docs/knowledge/clinical.md` §1.8): las ocho de delante y del lado, y dos
 * por detrás, de la axilar posterior a la columna. Arriba, entre la escápula y la columna; abajo, bajo la escápula, donde asientan
 * casi todas las neumonías y empieza la fibrosis.
 */
function zones12(): Zone[] {
  return (['right', 'left'] as const).flatMap((side) => {
    const s = side === 'right' ? 'D' : 'I';
    return [
      ...z8.filter((z) => z.side === side),
      zone(`${side}-post-sup`, `${s}5 posterior superior`, side, lines(side, ['paravertebral'], [3, 4, 5]), {
        face: 'posterior',
        ics: [2, 6],
      }),
      zone(`${side}-post-bas`, `${s}6 posterior basal`, side, lines(side, ['scapular', 'paravertebral'], [8, 9]), {
        face: 'posterior',
        ics: [7, 9],
      }),
    ];
  });
}
const byId = (ids: string[]): Zone[] => ids.map((id) => z8.find((z) => z.id === id)!);

export const PROTOCOLS: readonly Protocol[] = [
  {
    id: 'lus12',
    label: '12 zonas, puntaje LUS (0–36)',
    orientation: 'longitudinal',
    zones: zones12(),
    value: 'score',
    max: 36,
    bands: [],
    flags: [
      {
        label: 'Síndrome intersticial difuso: ≥ 2 zonas positivas en cada hemitórax',
        test: (r) => r.positive.right >= 2 && r.positive.left >= 2,
        source: 'volpicelli-actualizacion-2026',
      },
    ],
    sources: ['mongodi-qlus-2024', 'volpicelli-actualizacion-2026'],
    description:
      '0: menos de 3 líneas B. 1: líneas B en el 50 % de la línea pleural o menos. 2: en más del 50 %. 3: consolidación. La zona se puntúa por su espacio más afectado.',
  },
  {
    id: 'blue28',
    label: '28 sitios (suma de líneas B)',
    orientation: 'intercostal',
    zones: blue28Zones(),
    value: 'count',
    max: 280,
    bands: [
      { upTo: 5, label: 'ausente (≤ 5)' },
      { upTo: 15, label: 'leve (6–15)' },
      { upTo: 30, label: 'moderada (16–30)' },
      { upTo: Infinity, label: 'grave (> 30)' },
    ],
    flags: [{ label: '> 15 líneas: riesgo de reingreso si es al alta', test: (r) => r.total > 15, source: 'gargani-pronostico-2015' }],
    sources: ['jambrik-cometas-2004', 'picano-aguapulmonar-2016', 'gargani-pronostico-2015'],
    description:
      'Sonda paralela a las costillas; cada sitio de 0 a 10 (las confluentes, el % de blanco / 10). Bandas de Picano y Pellikka 2016.',
  },
  {
    id: 'zones8score',
    label: '8 zonas, puntaje (zonas positivas)',
    orientation: 'longitudinal',
    zones: z8,
    value: 'positive',
    max: 8,
    bands: [],
    flags: [
      {
        label: 'Síndrome intersticial difuso: ≥ 2 zonas positivas en cada hemitórax',
        test: (r) => r.positive.right >= 2 && r.positive.left >= 2,
        source: 'volpicelli-actualizacion-2026',
      },
      {
        label: '≥ 1 zona positiva en cada hemitórax (umbral de Buessler 2020, del resumen)',
        test: (r) => r.positive.right >= 1 && r.positive.left >= 1,
        source: 'gargani-eacvi-2023',
      },
    ],
    sources: ['volpicelli-consenso-2012', 'volpicelli-actualizacion-2026', 'gargani-eacvi-2023'],
    description: 'Zona positiva: ≥ 3 líneas B en un cuadro o líneas B coalescentes (consensos de 2012 y 2026).',
  },
  {
    id: 'zones8count',
    label: '8 zonas, conteo (suma de los peores)',
    orientation: 'longitudinal',
    zones: z8,
    value: 'count',
    max: 80,
    bands: [],
    flags: [
      { label: '≥ 3 líneas: congestión en la IC crónica ambulatoria', test: (r) => r.total >= 3, source: 'platz-ambulatorio-2016' },
      { label: '≥ 6 líneas: PCWP por encima de la bisagra', test: (r) => r.total >= 6, source: 'imanishi-pcwp-2023' },
    ],
    sources: ['gargani-eacvi-2023', 'platz-ambulatorio-2016', 'imanishi-pcwp-2023'],
    description: 'El espacio intercostal más afectado de cada zona, de 0 a 10 (%/10 si confluyen), sumados (EACVI 2023).',
  },
  {
    id: 'zones6',
    label: '6 zonas (Pivetta)',
    orientation: 'longitudinal',
    zones: (['right', 'left'] as const).flatMap((side) => {
      const s = side === 'right' ? 'D' : 'I';
      return [
        zone(`${side}-mcl2`, `${s} MC 2`, side, [site(side, 'midclavicular', 2)]),
        zone(`${side}-mcl4`, `${s} MC 4`, side, [site(side, 'midclavicular', 4)]),
        zone(`${side}-mal5`, `${s} AM 5`, side, [site(side, 'midaxillary', 5)]),
      ];
    }),
    value: 'positive',
    max: 6,
    bands: [],
    flags: [
      {
        label: 'Patrón B difuso: ≥ 2 zonas positivas en cada hemitórax',
        test: (r) => r.positive.right >= 2 && r.positive.left >= 2,
        source: 'pivetta-simeu-2015',
      },
    ],
    sources: ['pivetta-simeu-2015'],
    description:
      'Por lado, la medioclavicular en los EIC 2 y 4 y la axilar media en el EIC 5 (sin las basales del derrame). Los reparos de ' +
      'las zonas NO están verificados: la base documenta otro reparto de 6 zonas (2026: medioclavicular, axilar anterior y axilar ' +
      'media) y Pivetta 2015 solo se leyó en su resumen; la regla (positiva con ≥ 3 líneas B, difuso con ≥ 2 por lado) es la del consenso.',
  },
  {
    id: 'zones4platz',
    label: '4 zonas (Platz, al alta)',
    orientation: 'longitudinal',
    zones: byId(['right-ant-sup', 'right-lat-bas', 'left-ant-sup', 'left-lat-bas']),
    value: 'count',
    max: 40,
    bands: [],
    flags: [{ label: 'Suma ≥ 7 al alta (tercil superior)', test: (r) => r.total >= 7, source: 'platz-alta-2019' }],
    sources: ['platz-alta-2019', 'gargani-eacvi-2023'],
    description:
      'Las zonas anterior superior y lateral basal del esquema de 8 zonas, con el máximo de líneas en un espacio, sumado. Los ' +
      'reparos de las 4 zonas de Platz NO están verificados: el artículo los define en una figura que la base no tiene, y esta ' +
      'elección es del simulador.',
  },
  {
    id: 'stress4',
    label: '4 sitios de estrés (EIC 3)',
    orientation: 'intercostal',
    zones: (['right', 'left'] as const).flatMap((side) => {
      const s = side === 'right' ? 'D' : 'I';
      return [
        zone(`${side}-aal3`, `${s} AA 3`, side, [site(side, 'anteriorAxillary', 3)]),
        zone(`${side}-mal3`, `${s} AM 3`, side, [site(side, 'midaxillary', 3)]),
      ];
    }),
    value: 'count',
    max: 40,
    bands: [
      { upTo: 1, label: 'sin congestión (0–1)' },
      { upTo: 4, label: 'leve (2–4)' },
      { upTo: 9, label: 'moderada (5–9)' },
      { upTo: Infinity, label: 'grave (≥ 10)' },
    ],
    flags: [],
    sources: ['scali-se2020-2020', 'gargani-eacvi-2023'],
    description:
      'El 3.er espacio en las axilares anterior y media de ambos lados, 0–10 cada uno (ecocardiograma de estrés); EACVI no da umbrales.',
  },
];

export const protocolById = (id: ProtocolId): Protocol => PROTOCOLS.find((p) => p.id === id)!;

/** Clave de un sitio. */
export function siteKey(s: Site): string {
  return `${s.side}-${s.line}-${s.ics}`;
}

/** Todos los sitios de un protocolo, sin repetir. */
export function protocolSites(p: Protocol): Site[] {
  const seen = new Map<string, Site>();
  for (const z of p.zones) for (const s of z.sites) seen.set(siteKey(s), s);
  return [...seen.values()];
}

/** ¿Se pudo leer el sitio? (un clip saturado da NaN). */
export const siteReadable = (o: SiteObservation): boolean => Number.isFinite(o.count);
export const sitePositive = (o: SiteObservation): boolean => siteReadable(o) && (o.count >= 3 || o.confluent);
/** Lo que un sitio enseña y ningún puntaje de líneas B dice: con ellos se afirman el neumotórax y el derrame. */
export type SiteSign = 'irregularPleura' | 'noSliding' | 'lungPoint' | 'effusion' | 'complexEffusion';
export const siteSigns = (o: SiteObservation): SiteSign[] => [
  // «air» es un hallazgo sin grado. En una ventana técnicamente inválida la movilidad no aporta evidencia.
  ...(o.unread === 'air' || (!o.unread && siteReadable(o) && o.sliding === 'absent') ? (['noSliding'] as const) : []),
  ...(o.unread === 'air' && o.sliding === 'lungPoint' ? (['lungPoint'] as const) : []),
  ...(o.effusion ? (['effusion'] as const) : []),
  ...(o.complexEffusion ? (['complexEffusion'] as const) : []),
  // Poco campo bajo la pleura exige repetir. La duda sobre la movilidad apical no invalida su morfología.
  ...(o.irregularPleura && o.unread !== 'depth' ? (['irregularPleura'] as const) : []),
];
/** El grado LUS de un sitio, con la proporción de pleura del consenso de 2026 para separar el 1 del 2. */
export const siteScore = (o: SiteObservation): 0 | 1 | 2 | 3 => {
  if (o.consolidation) return 3;
  if (!sitePositive(o)) return 0;
  return (o.coverage ?? 0) > 0.5 ? 2 : 1;
};

/** Recuento por sitio del mapa y de los protocolos de líneas B. En LUS12 el grado se calcula por separado. */
export function protocolSiteCount(p: Protocol, o: SiteObservation): number | 'NE' | null {
  // El derrame excluye toda la zona en los protocolos de conteo o de zonas positivas (C-T18).
  if (p.value !== 'score' && o.effusion) return 'NE';
  if (!siteReadable(o) || (p.value !== 'score' && o.consolidation && !sitePositive(o))) return null;
  return Math.min(SITE_CAP, o.count);
}

/** Valor de una zona a partir de lo medido en sus sitios (el peor; con sitios ilegibles, ver `ZoneResult.partial`). */
function zoneValue(p: Protocol, z: Zone, obs: ReadonlyMap<string, SiteObservation>): ZoneResult {
  const seen = z.sites.map((s) => obs.get(siteKey(s))).filter((o): o is SiteObservation => !!o);
  const positive = seen.some(sitePositive);
  const done = (value: ZoneResult['value'], partial: boolean): ZoneResult => ({
    zone: z,
    value,
    measured: seen.length,
    partial,
    positive: typeof value === 'number' && positive,
    slidingPresent: seen.some((o) => siteReadable(o) && o.sliding === 'present'),
  });
  if (seen.length === 0) return done(null, false);
  if (p.value === 'score') {
    const known = seen.filter((o) => o.consolidation || siteReadable(o));
    // con aire delante no hay pulmón que puntuar: la zona queda medida y sin grado, no a medias
    if (known.length === 0) return done('NE', !seen.some((o) => o.unread === 'air'));
    const value = Math.max(...known.map(siteScore));
    const blind = seen.filter((o) => !known.includes(o) && o.unread !== 'air');
    return done(value, value < 3 && blind.length > 0);
  }
  const counts = seen.map((o) => protocolSiteCount(p, o));
  if (counts.includes('NE')) return done('NE', false);
  // un sitio ilegible (conteo NaN) no cuenta como 0: pudo ser el peor de la zona. Ni un pulmón sin aire en el que no se cuentan tres
  // líneas B: su 0 diría que está sano. Ninguna fuente dice qué vale una consolidación en estos conteos: es una regla del simulador
  const readable = counts.filter((v) => typeof v === 'number');
  const unreadable = seen.length - readable.length;
  if (readable.length === 0) return done('NE', true);
  const worst = Math.max(...readable);
  if (p.value === 'positive') {
    // una zona positiva lo es aunque otro sitio no se lea; una negativa con un sitio ilegible no se puede afirmar
    if (positive) return done(1, false);
    return unreadable ? done('NE', true) : done(0, false);
  }
  // el conteo: el tope no se supera aunque el ilegible sea el peor; sin líneas en los legibles no hay nada que sostener la zona;
  // con algunas, el peor de los legibles es una cota inferior
  if (unreadable === 0 || worst >= SITE_CAP) return done(worst, false);
  return worst === 0 ? done('NE', true) : done(worst, true);
}

/** Aplica la regla del protocolo a lo medido en sus sitios (los que falten quedan «sin medir»). */
export function evaluateProtocol(p: Protocol, obs: ReadonlyMap<string, SiteObservation>): ProtocolResult {
  const zones = p.zones.map((z) => zoneValue(p, z, obs));
  const positive: Record<Side, number> = { right: 0, left: 0 };
  const evaluable: Record<Side, number> = { right: 0, left: 0 };
  let total = 0;
  for (const r of zones) {
    if (typeof r.value !== 'number') continue;
    evaluable[r.zone.side]++;
    total += r.value;
    if (r.positive) positive[r.zone.side]++;
  }
  const partialZones = zones.filter((r) => r.partial).length;
  const complete = partialZones === 0 && zones.every((r) => r.value !== null);
  const result: ProtocolResult = { protocol: p, zones, total, positive, evaluable, complete, partialZones, band: null, flags: [] };
  // Una zona no evaluable cuenta para la cobertura. Su exclusión de la suma impide asignar una banda.
  if (complete && evaluable.right + evaluable.left === zones.length) result.band = p.bands.find((b) => total <= b.upTo)?.label ?? null;
  // Los umbrales ya alcanzados por lo medido se conservan.
  result.flags = p.flags.filter((f) => f.test(result)).map((f) => f.label);
  return result;
}
