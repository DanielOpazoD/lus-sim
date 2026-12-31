import type { ClinicalCase } from '../cases';
import {
  evaluateProtocol,
  PROTOCOLS,
  protocolById,
  siteKey,
  sitePositive,
  siteReadable,
  siteScore,
  siteSigns,
  type Protocol,
  type ProtocolId,
  type ProtocolResult,
  type Site,
  type SiteObservation,
  type SiteSign,
  type Zone,
  type ZoneResult,
} from '../lus/protocols';
import { HeartFailureModel, measureClip, measureHere, measureProtocol, nearestSite, type SiteMeasurement } from './heartFailure';
import { nearestZone, offsetText } from './probeLocation';
import type { Simulator } from './simulator';
import type { ZoneGuide } from './zoneGuide';

/** Lo que devuelve «Medir zona»: qué se vio, en dos renglones, y qué zona sigue. */
export interface ExamReading {
  readonly status: 'measured' | 'outside' | 'unreadable' | 'frozen';
  readonly zone: Zone | null;
  /** El valor de la zona tras este clip: el de su peor espacio. */
  readonly value: ZoneResult['value'];
  readonly observation: SiteObservation | null;
  readonly finding: string;
  readonly detail: string;
  readonly method?: string;
  readonly next: Zone | null;
}

/** Las 12 zonas del puntaje LUS: con ellas se concluye, mida lo que mida el docente. */
const LUS12 = protocolById('lus12');

const NaNsafe = (n: number | undefined): number => (n !== undefined && Number.isFinite(n) ? n : 0);
/**
 * Lo peor de dos clips del mismo sitio: el mayor conteo, que es lo que suman los protocolos que cuentan, y un grado que es siempre el del
 * peor de los dos. Por eso la proporción de pleura es la de ese clip: con la mayor de cada lado, uno de 2 líneas en el 72 % de una
 * ventana estrecha (grado 0) y otro de 6 en el 44 % (grado 1) daban un 2 que ninguno tuvo.
 */
export function worse(a: SiteObservation | undefined, b: SiteObservation): SiteObservation {
  if (!a) return b;
  // una pleura quieta no la borra otro clip en que no se supo si se movía: ese 0 no dice que el pulmón toque la pared
  const [air, other] = a.unread === 'air' ? [a, b] : [b, a];
  const signs = {
    irregularPleura: !!a.irregularPleura || !!b.irregularPleura,
    effusion: !!a.effusion || !!b.effusion,
    complexEffusion: !!a.complexEffusion || !!b.complexEffusion,
    ...(a.septated || b.septated ? { septated: true } : {}),
    ...worseSliding(a.sliding, b.sliding),
  };
  if (air.unread === 'air' && other.count === 0 && siteScore(other) === 0 && other.sliding !== 'present') return { ...air, ...signs };
  const read = Number.isFinite(a.count) || Number.isFinite(b.count);
  const [ga, gb] = [siteScore(a), siteScore(b)];
  const count = read ? Math.max(NaNsafe(a.count), NaNsafe(b.count)) : NaN;
  // Si un cero tuvo deslizamiento visible, repetir el clip inmóvil no elimina ese soporte.
  // La ausencia y el punto pulmonar se conservan como signos independientes en el examen.
  if (count === 0 && [a, b].some((o) => o.count === 0 && o.sliding === 'present')) signs.sliding = 'present';
  return {
    count,
    ...(read ? {} : { unread: b.unread }),
    confluent: a.confluent || b.confluent,
    coverage: ga === gb ? Math.max(NaNsafe(a.coverage), NaNsafe(b.coverage)) : NaNsafe((ga > gb ? a : b).coverage),
    consolidation: !!a.consolidation || !!b.consolidation,
    ...signs,
  };
}

/** Un punto pulmonar visto una vez es un hallazgo; y una pleura quieta pesa más que otra vez en que se movió. */
function worseSliding(a: SiteObservation['sliding'], b: SiteObservation['sliding']): Pick<SiteObservation, 'sliding'> {
  const sliding = (['lungPoint', 'absent', 'present'] as const).find((s) => s === a || s === b);
  return sliding ? { sliding } : {};
}

/** Lo medido en un espacio, en palabras: el hallazgo y lo que lo sostiene. */
export function describeSite(o: SiteObservation, compact = false): Pick<ExamReading, 'finding' | 'detail' | 'method'> {
  const score = siteScore(o);
  const n = NaNsafe(o.count);
  const lines = `${n} ${n === 1 ? 'línea' : 'líneas'} B en el campo`;
  const central = o.centralCount === undefined ? '' : ` · ${o.centralCount} en la ventana central`;
  const coverage = 100 * NaNsafe(o.coverage);
  const rounded = Math.round(coverage);
  const percent = rounded === 50 && coverage > 50 ? '>50' : rounded === 0 && coverage > 0 ? '<1' : String(rounded);
  const share = `${percent} % de pleura visible ocupada`;
  const signs = [
    ...(o.effusion ? [o.complexEffusion ? 'derrame pleural complejo' : 'derrame pleural'] : []),
    ...(o.irregularPleura ? ['línea pleural irregular'] : []),
  ];
  // sin líneas B ni consolidación, lo que manda es lo que sí se ve: el líquido o la pleura
  const [main, ...rest] = score === 0 ? signs : [];
  // El grado depende de la cobertura. También las B3 separadas pueden ocupar más de la mitad de la pleura.
  const pattern = o.confluent ? 'Líneas B coalescentes' : 'Líneas B separadas';
  const finding = main ? main[0].toUpperCase() + main.slice(1) : ['Sin patrón intersticial', pattern, pattern, 'Consolidación'][score];
  const slides =
    o.sliding === 'present'
      ? ['deslizamiento presente']
      : o.sliding === 'absent'
        ? ['deslizamiento abolido']
        : !o.sliding && score === 0 && !o.effusion
          ? ['deslizamiento no valorable']
          : [];
  const none = [n === 0 ? 'ninguna línea B' : lines, ...slides].join(' · ');
  const estimate = `estimación de ${n} ${n === 1 ? 'línea' : 'líneas'} B`;
  const measured = compact ? (o.confluent ? estimate : lines) : o.confluent ? `${share} · ${estimate}` : `${lines} (${share})${central}`;
  const some = [measured, ...(o.sliding === 'absent' ? slides : [])].join(' · ');
  const detail = [none, some, some, 'pérdida completa de la aireación subpleural'][score];
  const result = { finding, detail: [detail, ...(main ? rest : signs)].join(' · ') };
  if (!compact || o.consolidation || !Number.isFinite(o.count) || !(n || o.confluent)) return result;
  const method = o.confluent
    ? `${share}. Se divide el porcentaje por 10. En patrones mixtos, LUS LAB usa el mayor de ambos recuentos.`
    : `Se cuentan una a una en el campo. ${share}${central}.`;
  return { ...result, method };
}

/**
 * ¿Puede haber hígado o bazo contra la pared en esta zona? En las de arriba (por delante hasta el 3.er espacio, de lado hasta el 4.º y por
 * detrás hasta el 6.º) no llegan: la cúpula queda más abajo, y los primeros milímetros tras la pared son de pulmón.
 */
const organBehind = (z: Pick<Zone, 'id' | 'sites'>): boolean => !z.id.endsWith('-sup') && z.sites.some((s) => s.ics > 3);

/** Por qué no se pudo leer un clip y qué hacer: no es un 0. */
export function describeUnread(o: SiteObservation, zone: Pick<Zone, 'id' | 'side' | 'sites'>): { finding: string; detail: string } {
  const organ = zone.side === 'right' ? 'hígado' : 'bazo';
  // delante y a la izquierda, bajo el pulmón están el lóbulo izquierdo del hígado, el corazón y el estómago: el bazo queda atrás
  const leftFront = zone.side === 'left' && zone.id.includes('-ant');
  switch (o.unread) {
    case 'dark':
      return { finding: 'Ganancia insuficiente', detail: 'No se identifica la línea pleural: aumenta la ganancia y mide de nuevo.' };
    case 'noPleura':
      return { finding: 'Línea pleural no visible', detail: 'Sombra acústica ósea: desplaza la sonda a un espacio intercostal.' };
    case 'oblique':
      return {
        finding: 'Incidencia oblicua',
        detail: 'El pulmón simula tejido: orienta la sonda perpendicular a la pleura y mide de nuevo.',
      };
    case 'depth':
      return {
        finding: 'Profundidad insuficiente',
        detail: 'El campo no abarca la región subpleural: aumenta la profundidad y mide de nuevo.',
      };
    case 'air':
      return o.sliding === 'lungPoint'
        ? {
            finding: 'Punto pulmonar',
            detail: 'Transición entre pleura con y sin deslizamiento en la misma imagen: límite del neumotórax.',
          }
        : {
            finding: 'Deslizamiento abolido',
            detail: 'Líneas A sin líneas B. Avanza hacia la axila en busca del punto pulmonar.',
          };
    case 'still':
      return {
        finding: 'Deslizamiento no valorable',
        detail: 'La excursión pleural apical normal es mínima. Desciende un espacio intercostal y mide de nuevo.',
      };
    case 'effusion':
      return o.complexEffusion
        ? {
            finding: 'Derrame pleural complejo',
            detail: o.septated
              ? 'Tabiques: orientan a exudado. Impide contar las líneas B: busca otro espacio de la zona.'
              : 'Ecos en suspensión: sugieren exudado, aunque un trasudado también puede tenerlos.',
          }
        : { finding: 'Derrame pleural', detail: 'Colección anecoica que impide contar las líneas B: busca otro espacio de la zona.' };
    case 'tissue':
      // «encima» y «debajo» se leen en la pantalla como hondura: en el cuerpo se dice hacia la cabeza y hacia los pies
      if (organBehind(zone) && leftFront)
        return {
          finding: '¿Consolidación o víscera?',
          detail: 'Zona contigua a hígado, corazón y estómago: desplaza la sonda en sentido craneal y mide.',
        };
      return organBehind(zone)
        ? {
            finding: `¿Consolidación o ${organ}?`,
            detail: 'Ecogenicidad similar sin broncograma aéreo. Identifica el diafragma: el pulmón es craneal a él.',
          }
        : {
            finding: '¿Consolidación?',
            detail: `El ${organ} no alcanza este nivel. Busca un broncograma aéreo y mide de nuevo.`,
          };
    default:
      return { finding: 'Ganancia excesiva', detail: 'La saturación impide contar las líneas B: reduce la ganancia y mide de nuevo.' };
  }
}

/**
 * El examen de un paciente (decisión 58), sin DOM: el caso, el agua de su pulmón, lo que el alumno midió y la zona que sigue. Lo
 * comparte con el tórax por `ZoneGuide`. «Restablecer paciente» lo empieza de nuevo, con la misma causa.
 */
export class Exam {
  readonly water: HeartFailureModel;
  protocol: Protocol = protocolById('lus12');
  /** Una misma clave de sitio abarca distinta piel en cada protocolo. Se guarda solo el peor clip por sitio. */
  private readonly records = new Map(PROTOCOLS.map((p) => [p, new Map<string, SiteObservation>()]));
  /** El barrido ideal solo es comparable en los sitios que comparten orientación. */
  private readonly sweeps = new Map<Protocol['orientation'], Map<string, SiteObservation>>();

  get student(): ReadonlyMap<string, SiteObservation> {
    return this.records.get(this.protocol)!;
  }

  get truth(): ReadonlyMap<string, SiteObservation> | null {
    return this.sweeps.get(this.protocol.orientation) ?? null;
  }

  /** Lo que se vio en cada sitio de las 12 zonas y no entra en el puntaje, también en los clips que no se pudieron contar. */
  private readonly seen = new Map<string, Set<SiteSign>>();
  private lastT: number | null = null;
  private revision = 0;

  constructor(
    private readonly sim: () => Simulator,
    private readonly guide: ZoneGuide,
    private current: ClinicalCase,
    /** Mide un clip en la pose actual; las pruebas sin GPU ponen otro. */
    private readonly clip: typeof measureHere = measureHere,
  ) {
    this.water = new HeartFailureModel(sim);
    this.publish(null);
  }

  get case(): ClinicalCase {
    return this.current;
  }

  /** Empieza (o vuelve a empezar) el examen sobre el simulador vivo, que ya es el del caso. */
  start(c: ClinicalCase = this.current): void {
    if (c !== this.current) this.protocol = protocolById('lus12');
    this.current = c;
    if (c.filling) {
      // el agua se acumuló en la postura del caso: si ahora está en otra (decisión 33: restablecer la conserva), se reparte desde ahí
      const { patient } = this.sim();
      const now = patient.position;
      patient.position = c.patient().position;
      this.water.setInput(c.filling, true);
      patient.position = now;
    } else this.water.reset();
    this.lastT = null;
    this.clear();
  }

  /** Una medida diferida solo vale para el examen y el simulador que la pidieron, aunque se vuelva al mismo protocolo. */
  measurementGuard(): () => boolean {
    const revision = this.revision;
    const sim = this.sim();
    return () => this.revision === revision && this.sim() === sim;
  }

  clear(): void {
    this.revision++;
    for (const sites of this.records.values()) sites.clear();
    this.seen.clear();
    this.sweeps.clear();
    this.publish(null);
  }

  setProtocol(id: ProtocolId): void {
    if (id !== this.protocol.id) this.revision++;
    this.protocol = protocolById(id);
    this.publish(null);
  }

  /** La zona que el alumno se propone buscar: el tórax la enseña; la sonda no se mueve. */
  setTarget(id: string | null): void {
    this.publish(id);
  }

  result(): ProtocolResult {
    return evaluateProtocol(this.protocol, this.student);
  }

  /** Lo medido en las 12 zonas, sea cual sea el protocolo que puso el docente: es lo que lee la conclusión. */
  lusResult(): ProtocolResult {
    return evaluateProtocol(LUS12, this.records.get(LUS12)!);
  }

  /** Una zona LUS puede conservar un signo (derrame) sin aportar un grado. */
  recorded(z: ZoneResult): boolean {
    return z.value !== null || z.zone.sites.some((s) => this.hasSignAt(s));
  }

  /** Los sitios se identifican dentro de las doce zonas, sin extrapolarlos a otro protocolo. */
  hasSignAt(site: Site): boolean {
    return this.seen.has(siteKey(site));
  }

  get hasRecords(): boolean {
    return this.seen.size > 0 || [...this.records.values()].some((sites) => sites.size > 0);
  }

  /** Los signos vistos en una de las 12 zonas. */
  signs(zoneId: string): ReadonlySet<SiteSign> {
    const zone = LUS12.zones.find((z) => z.id === zoneId);
    const signs = new Set<SiteSign>();
    for (const s of zone?.sites ?? []) for (const sign of this.seen.get(siteKey(s)) ?? []) signs.add(sign);
    return signs;
  }

  truthResult(): ProtocolResult | null {
    return this.truth ? evaluateProtocol(this.protocol, this.truth) : null;
  }

  /** «Medir zona»: un clip en la pose actual. */
  measure(frozen: boolean, capture?: Parameters<typeof measureHere>[2]): ExamReading {
    const none = { zone: null, value: null, observation: null, next: null };
    if (frozen) return { ...none, status: 'frozen', finding: 'Imagen congelada', detail: 'Reanúdala para medir.' };
    const m = this.clip(this.sim(), this.protocol, capture);
    if (!m) {
      const near = nearestZone(this.sim().scene, this.protocol, this.sim().pose);
      const detail = near ? `La más próxima, ${near.zone.label}: ${offsetText(near)}.` : 'No hay ninguna de este protocolo en este lado.';
      return { ...none, status: 'outside', finding: 'Fuera de las zonas', detail };
    }
    const key = siteKey(m.site);
    const zone = this.protocol.zones.find((z) => z.sites.some((s) => siteKey(s) === key))!;
    const observation = m.observation;
    const reading = { zone, observation, value: null, next: null };
    const unread = !observation.consolidation && !siteReadable(observation);
    const counts = this.protocol.value !== 'score';
    this.keep(m, this.protocol);
    // en los protocolos que cuentan, un derrame deja la zona «no evaluable» aunque no deje contar las líneas B
    // y una pleura quieta es un hallazgo en todos: la zona queda medida, sin grado
    if (unread && observation.unread !== 'air' && !(counts && observation.effusion)) {
      this.publish(zone.id);
      return { ...reading, status: 'unreadable', ...describeUnread(observation, zone) };
    }
    const next = this.nextZone(zone);
    this.publish(next?.id ?? null);
    const value = this.result().zones.find((z) => z.zone === zone)!.value;
    const description = unread ? describeUnread(observation, zone) : describeSite(observation, true);
    const { detail } = description;
    const uncounted = counts && observation.consolidation && !sitePositive(observation);
    return {
      ...reading,
      status: 'measured',
      value,
      next,
      ...description,
      detail: uncounted ? `${detail} · este protocolo no cuenta la consolidación` : detail,
    };
  }

  /**
   * Un clip en la pose actual, sin zona elegida: lo pide el BLUE, que mira sus propios puntos. Cuenta también para las 12 zonas: lo que se vio
   * con un protocolo está visto.
   */
  look(): SiteObservation {
    const m = this.clip(this.sim(), LUS12);
    if (!m) return measureClip(this.sim()).observation;
    this.keep(m, LUS12);
    return m.observation;
  }

  /** Proyecta la pose del alumno una vez por protocolo al adquirir, sin repetir la lectura ni mover la sonda. */
  private keep(m: SiteMeasurement, source: Protocol): void {
    const o = m.observation;
    const readable = o.consolidation || siteReadable(o) || o.unread === 'air';
    const signs = siteSigns(o);
    if (!readable && !signs.length) return;
    for (const [p, sites] of this.records) {
      // La tolerancia manual fuera de zona no acredita otra ventana de forma automática.
      const site = p === source ? m.site : nearestSite(this.sim(), p, 0);
      if (!site) continue;
      const key = siteKey(site);
      if (p === LUS12 && signs.length) {
        this.seen.set(key, new Set([...(this.seen.get(key) ?? []), ...signs]));
      }
      // El derrame excluye la zona en los conteos. En LUS un signo sin grado deja puntuar el pulmón visible en otro clip.
      if (readable || (p !== LUS12 && o.effusion)) sites.set(key, worse(sites.get(key), o));
    }
  }

  /** «Verdad del modelo»: cada sitio en su pose ideal, con la misma física y el mismo detector (modo docente). */
  measureTruth(): void {
    const m = measureProtocol(this.sim(), this.protocol);
    this.sweeps.set(this.protocol.orientation, new Map(m.sites.map((s) => [siteKey(s.site), s.observation])));
  }

  /** El agua avanza con el reloj del simulador. */
  tick(): void {
    const t = this.sim().sample.t;
    if (this.lastT !== null && t > this.lastT && this.sim().patient.lung) this.water.step(t - this.lastT);
    this.lastT = t;
  }

  /** La siguiente zona sin medir después de `from`, dando la vuelta; null, si no queda ninguna. */
  private nextZone(from: Zone): Zone | null {
    const zones = this.protocol.zones;
    const at = zones.indexOf(from);
    for (let k = 1; k < zones.length; k++) {
      const z = zones[(at + k) % zones.length];
      if (!z.sites.some((s) => this.student.has(siteKey(s)))) return z;
    }
    return null;
  }

  private publish(target: string | null): void {
    this.guide.set({
      protocol: this.protocol.id,
      values: new Map(
        this.result().zones.flatMap((z) => {
          const value = z.value ?? (this.protocol === LUS12 && this.recorded(z) ? 'NE' : null);
          return value === null ? [] : [[z.zone.id, value] as const];
        }),
      ),
      target,
    });
  }
}
