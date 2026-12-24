import type { ClinicalCase } from '../cases';
import {
  evaluateProtocol,
  protocolById,
  protocolSites,
  SITE_CAP,
  siteKey,
  siteReadable,
  type Protocol,
  type ProtocolId,
  type ProtocolResult,
  type SiteObservation,
  type Zone,
} from '../lus/protocols';
import { HeartFailureModel, measureHere, measureProtocol } from './heartFailure';
import { locateProbe, nearestZone, offsetText, spaceLabel } from './probeLocation';
import type { Simulator } from './simulator';
import type { ZoneGuide } from './zoneGuide';

const FROZEN = 'La imagen está congelada: reanúdala para medir.';
const plural = (n: number): string => `${n} ${n === 1 ? 'línea' : 'líneas'} B`;

/**
 * El examen de un paciente (decisión 58), sin DOM: el caso, el agua de su pulmón, lo que el alumno midió y la zona que sigue. Lo
 * comparte con el tórax por `ZoneGuide`. «Restablecer paciente» lo empieza de nuevo, con la misma causa.
 */
export class Exam {
  readonly water: HeartFailureModel;
  protocol: Protocol = protocolById('zones8count');
  /** Lo que el alumno midió en cada sitio: el peor de sus clips que se pudieron contar. */
  readonly student = new Map<string, SiteObservation>();
  truth: Map<string, SiteObservation> | null = null;
  private lastT: number | null = null;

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
    if (c !== this.current) this.protocol = protocolById('zones8count');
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

  clear(): void {
    this.student.clear();
    this.truth = null;
    this.publish(null);
  }

  setProtocol(id: ProtocolId): void {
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

  truthResult(): ProtocolResult | null {
    return this.truth ? evaluateProtocol(this.protocol, this.truth) : null;
  }

  /** «Medir aquí»: un clip en la pose actual. Devuelve lo que se le dice al alumno. */
  measure(frozen: boolean): string {
    if (frozen) return FROZEN;
    const m = this.clip(this.sim(), this.protocol);
    if (!m) {
      const near = nearestZone(this.sim().scene, this.protocol, this.sim().pose);
      return near
        ? `La sonda está fuera de las zonas. La más próxima, ${near.zone.label}: ${offsetText(near)}.`
        : 'La sonda está fuera de las zonas de este protocolo.';
    }
    const key = siteKey(m.site);
    const zone = this.protocol.zones.find((z) => z.sites.some((s) => siteKey(s) === key))!;
    const where = `${zone.label}, ${spaceLabel(locateProbe(this.sim().scene, this.sim().pose))}`;
    if (!siteReadable(m.observation)) {
      this.publish(zone.id);
      return `${where}: la ganancia satura la imagen y no se puede contar. Bájala y mide de nuevo.`;
    }
    // la zona vale su peor cuadro: otro clip con menos líneas no borra el anterior
    const before = this.student.get(key);
    this.student.set(key, {
      count: Math.max(m.observation.count, before?.count ?? 0),
      confluent: m.observation.confluent || !!before?.confluent,
    });
    const next = this.nextZone(zone);
    this.publish(next?.id ?? null);
    // el conteo del detector puede pasar de 10 (un pulmón blanco en el sector completo): se muestra topado como en el mapa
    const n = Math.min(SITE_CAP, m.observation.count);
    const found = `${where}: ${plural(n)}${m.observation.confluent ? ', algunas juntas' : ''}.`;
    const value = this.result().zones.find((z) => z.zone === zone)!.value;
    const kept =
      this.protocol.value === 'count' && typeof value === 'number' && value > n ? ` La zona sigue en ${value}, su peor clip.` : '';
    return `${found}${kept} ${next ? `Sigue ${next.label}.` : 'Zonas completas.'}`;
  }

  /** «Verdad del modelo»: cada sitio en su pose ideal, con la misma física y el mismo detector (modo docente). */
  measureTruth(): void {
    const m = measureProtocol(this.sim(), this.protocol, { frames: 2 });
    this.truth = new Map(m.sites.map((s) => [siteKey(s.site), s.observation]));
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
    const known = new Set(protocolSites(this.protocol).map(siteKey));
    const measured = new Set([...this.student.keys()].filter((k) => known.has(k)));
    this.guide.set({
      protocol: this.protocol.id,
      done: new Set(this.protocol.zones.filter((z) => z.sites.some((s) => measured.has(siteKey(s)))).map((z) => z.id)),
      target,
    });
  }
}
