import { lungBorderAt } from '../anatomy/organs/lungBorder';
import { phiAtWallArc, wallTotalMm } from '../anatomy/organs/wall';
import { torsoSkinPoint } from '../anatomy/primitives';
import { ribLineArc, ribTableZ } from '../anatomy/organs/ribcage';
import { thoraxLinePhi } from '../anatomy/thoraxLines';
import { SUBPLEURAL_NODES, subpleuralNode } from '../physiology/lungAeration';
import {
  aerationFromExcess,
  effusionTargetMl,
  globalEvlwi,
  regionDepth,
  relaxEffusion,
  relaxExcess,
  steadyExcess,
  DEFAULT_CALIBRATION,
  HEMODYNAMICS,
  type HemodynamicCalibration,
  type HemodynamicInput,
  type Position,
  type RegionDepth,
} from '../physiology/hemodynamics';
import type { PleuralEffusion } from '../physiology/lungLesions';
import {
  evaluateProtocol,
  protocolSites,
  siteKey,
  siteReadable,
  type Protocol,
  type ProtocolResult,
  type Site,
  type SiteObservation,
} from '../lus/protocols';
import type { ProbePose } from '../probe/probe';
import { LUNG_SOLID } from '../measure/lungSolid';
import { bLineClip, type BLineClip, type ClipOptions } from './bLineClip';
import { locateProbe, zoneAt, type ProbeLocation } from './probeLocation';
import type { Simulator } from './simulator';

/** Cuánto tiene que cambiar el derrame (mL, los dos lados) para volver a hornear la escena. */
const EFFUSION_STEP_ML = 20;

/**
 * El mando hemodinámico en la aplicación (lus-sim, decisión 52): lleva la cadena de `physiology/hemodynamics.ts` al paciente
 * del simulador. Cada región de la rejilla de la aireación (`lungAeration.ts`) tiene su agua de más, que tiende a su equilibrio
 * con la cinética; el resultado es la aireación subpleural del paciente (`patient.lung`) y la tabla de la escena: las trampas,
 * la imagen y el detector hacen el resto. El tiempo del agua avanza con el reloj del simulador (`step`, con el tiempo que avanzó
 * el reloj único) y con los saltos explícitos de la interfaz («esperar 30 min»: `wait`), que no mueven la respiración.
 */
export class HeartFailureModel {
  /** El mando vigente; null sin mando (pulmón normal): el agua no avanza hacia nada. */
  input: HemodynamicInput | null = null;
  /** Agua de más por nodo (mL/kg) y su equilibrio. */
  excess: number[] = new Array<number>(SUBPLEURAL_NODES).fill(0);
  target: number[] = new Array<number>(SUBPLEURAL_NODES).fill(0);
  /** La postura para la que se calculó ese equilibrio: al cambiarla, el agua tiende al de la nueva. */
  targetPosition: Position | null = null;
  /** Minutos simulados del agua desde el último cambio del mando. */
  minutesSinceChange = 0;
  /** Solo el banco de calibración la cambia (decisión 52). */
  calibration: Readonly<HemodynamicCalibration> = DEFAULT_CALIBRATION;
  private depth: RegionDepth[] = [];
  private lung: boolean[] = [];
  /**
   * El derrame pleural del caso y la congestión que lo acompañaba: con ellos el derrame sigue al mando, mucho más despacio que
   * las líneas B (`effusionTargetMl`). `written`, el último volumen escrito en el paciente (el horneado cuesta 6–30 ms: no se
   * reescribe por menos de `EFFUSION_STEP_ML`).
   */
  private effusion: { base: PleuralEffusion; refExcess: number; now: PleuralEffusion; written: PleuralEffusion } | null = null;
  /** El simulador al que pertenece el agua: «Restablecer paciente» construye otro. */
  private owner: Simulator | null = null;

  constructor(private readonly sim: () => Simulator) {}

  /** Con otro paciente (tras «Restablecer paciente»), el mando y el agua del anterior se olvidan: «esperar» no los resucita. */
  private sync(): void {
    const s = this.sim();
    if (this.owner !== null && this.owner !== s) {
      this.input = null;
      this.minutesSinceChange = 0;
      this.excess.fill(0);
      this.target.fill(0);
      this.effusion = null;
      this.depth = [];
    }
    this.owner = s;
  }

  /**
   * Profundidad bajo la aurícula izquierda de cada nodo, por eje del cuerpo, y si el nodo es pulmón. Se mide **en la pleura**: el
   * nodo está sobre la piel, y la pared (2–4 cm) lo acerca al eje del tronco, lo que recorta el eje antero-posterior (decisión
   * 65). No depende de la postura: la postura solo decide hacia dónde tira la gravedad (`gravityMmHg`).
   */
  private geometry(): void {
    const s = this.sim();
    if (this.depth.length) return;
    const t = s.scene.torso;
    this.depth = [];
    this.lung = [];
    for (let i = 0; i < SUBPLEURAL_NODES; i++) {
      const { u, z } = subpleuralNode(i);
      const skin = torsoSkinPoint(phiAtWallArc(u, t), z, t);
      const r = Math.hypot(skin[0], skin[1]);
      // la pleura, bajo la piel en la dirección radial del tronco elíptico (la misma que usa el horneado de las lesiones)
      const yPleura = skin[1] * (1 - wallTotalMm(skin, t) / Math.max(r, 1e-6));
      this.depth.push(regionDepth(yPleura, z));
      const border = lungBorderAt(s.scene.lungBorder, Math.abs(u));
      this.lung.push(z >= border[0] - 10 && z <= s.scene.domeTopZ + 200);
    }
  }

  /** La postura del paciente, que decide la dirección de la gravedad y la capacidad residual perdida. */
  private get position(): Position {
    return this.sim().patient.position ?? 'supine';
  }

  /** El EVLWI global actual y el de equilibrio (mL/kg). */
  evlwi(): { now: number; steady: number } {
    this.sync();
    this.geometry();
    return { now: globalEvlwi(this.excess, this.lung), steady: globalEvlwi(this.target, this.lung) };
  }

  /** Cambia el mando; con `equilibrate`, el agua salta a su equilibrio (el estado estable de la fuente). */
  setInput(input: HemodynamicInput, equilibrate = false): void {
    this.sync();
    this.input = input;
    this.geometry();
    this.aim(input);
    this.minutesSinceChange = 0;
    if (equilibrate) this.excess = [...this.target];
    this.syncEffusion(equilibrate);
    this.apply();
  }

  /** El equilibrio que pide el mando en la postura de ahora. */
  private aim(input: HemodynamicInput): void {
    this.target = steadyExcess(input, this.depth, this.lung, this.position, this.calibration);
    this.targetPosition = this.position;
  }

  /** Avanza el agua `seconds` segundos (el reloj del simulador o un salto de la interfaz). */
  step(seconds: number): void {
    this.sync();
    if (seconds <= 0 || !this.input) return;
    this.geometry();
    this.aim(this.input);
    this.excess = relaxExcess(this.excess, this.target, seconds, this.calibration);
    this.minutesSinceChange += seconds / 60;
    this.stepEffusion(seconds);
    this.apply();
  }

  /** «Esperar»: el agua avanza `minutes` minutos sin mover la respiración. */
  wait(minutes: number): void {
    this.step(minutes * 60);
  }

  /** Vuelve al pulmón normal (sin mando): también olvida el mando, para que «esperar» no lo resucite. */
  reset(): void {
    this.sync();
    this.input = null;
    this.minutesSinceChange = 0;
    this.excess.fill(0);
    this.target.fill(0);
    // el derrame es del caso, no del mando: se queda como esté y deja de seguir a la congestión, pero no se olvidan su volumen ni la
    // congestión con que venía. Olvidarlos hacía que el siguiente mando los tomara de lo que hubiera: el derrame dependía del orden de
    // los botones y crecía a cada vuelta
    const s = this.sim();
    s.patient.lung = undefined;
    s.scene.setLungAeration(undefined);
  }

  private apply(): void {
    const s = this.sim();
    const lung = aerationFromExcess(this.excess, this.position, this.calibration);
    s.patient.lung = lung;
    s.scene.setLungAeration(lung);
  }

  /** El agua de más del equilibrio, en todo el pulmón (mL/kg): la congestión que pide el mando. */
  private congestion(): number {
    return globalEvlwi(this.target, this.lung) - HEMODYNAMICS.params.evlwiNormal.value;
  }

  /**
   * Con un mando nuevo: si el derrame del paciente no es el que escribió el modelo, es el de su ficha y se toma con la congestión de
   * ahora; si lo es, sigue con la suya. Con `equilibrate` salta a su volumen final, como el agua.
   */
  private syncEffusion(equilibrate: boolean): void {
    const base = this.sim().patient.lesions?.effusion;
    const e = this.effusion;
    if (!e || !base || base.rightMl !== e.written.rightMl || base.leftMl !== e.written.leftMl) {
      const some = !!base && base.rightMl + base.leftMl > 0;
      this.effusion = some ? { base: { ...base }, refExcess: this.congestion(), now: { ...base }, written: { ...base } } : null;
    } else if (equilibrate) {
      e.now = effusionTargetMl(e.base, e.refExcess, this.congestion());
      this.writeEffusion(e);
    }
  }

  /** El derrame avanza hacia el volumen que pide la congestión de ahora. */
  private stepEffusion(seconds: number): void {
    const e = this.effusion;
    if (!e) return;
    e.now = relaxEffusion(e.now, effusionTargetMl(e.base, e.refExcess, this.congestion()), seconds);
    if (Math.abs(e.now.rightMl - e.written.rightMl) + Math.abs(e.now.leftMl - e.written.leftMl) >= EFFUSION_STEP_ML) this.writeEffusion(e);
  }

  /** Lo lleva al paciente, en **otro objeto**: así se cambia una lesión. */
  private writeEffusion(e: { base: PleuralEffusion; now: PleuralEffusion; written: PleuralEffusion }): void {
    // cambia el volumen; lo que lleva dentro el líquido es del caso
    e.written = { ...e.base, rightMl: Math.round(e.now.rightMl), leftMl: Math.round(e.now.leftMl) };
    const p = this.sim().patient;
    p.lesions = { ...p.lesions, effusion: { ...e.written } };
  }

  /** El derrame del paciente ahora (mL), para el panel del docente y las pruebas: el que lleva el mando o, sin él, el suyo; null si no trae. */
  effusionMl(): PleuralEffusion | null {
    this.sync();
    const e = (this.input && this.effusion?.now) ?? this.sim().patient.lesions?.effusion;
    return e ? { ...e } : null;
  }
}

/** La pose ideal de un sitio: el centro del espacio intercostal en su línea, longitudinal o paralela a las costillas. */
export function sitePose(sim: Simulator, s: Site, orientation: Protocol['orientation']): ProbePose {
  const side = s.side === 'right' ? -1 : 1;
  // el centro del EIC n en la línea (entre las costillas n y n + 1 bajo su piel; como `icsCenter` de la equivalencia)
  const phi = thoraxLinePhi(s.line, sim.scene.torso, side);
  const au = ribLineArc(phi, sim.scene.torso, sim.scene.ribCage);
  const k = (m: number) => sim.scene.ribs.findIndex((r) => r.number === m && r.side === side);
  const c = { phi, z: 0.5 * (ribTableZ(sim.scene.ribCage, k(s.ics), au) + ribTableZ(sim.scene.ribCage, k(s.ics + 1), au)) };
  return { phi: c.phi, z: c.z, lift: 0, yaw: orientation === 'intercostal' ? Math.PI / 2 : 0, rock: 0, tilt: 0 };
}

/** Pleura legible que hace falta para decir que no hay líneas B (mm): la misma que para leer el cuadro. */
const LEGIBLE_MM = LUNG_SOLID.params.windowMm.value;
/** Cuánto de lo que se mira puede tapar un derrame sin que un 0 deje de valer. */
const COVERED_SHARE = LUNG_SOLID.params.coveredShare.value;

type Seen = Pick<BLineClip, 'clip' | 'solid'>;
/** Sin tejido ni las tres líneas B que hacen un hallazgo. */
const isZero = ({ clip, solid }: Seen): boolean => !solid.consolidation && clip.count < 3 && !clip.confluent;
/**
 * ¿Dice algo que la pleura se deslice? Se mira en la del pulmón aireado: con líquido o tejido delante, lo que se mueve o no es otra cosa; sin
 * pleura, o con la sonda demasiado inclinada, no hay qué mirar.
 */
const slidingTells = ({ solid }: Seen): boolean =>
  !(solid.effusion || solid.consolidation || solid.tissueOnly || solid.unreadable || solid.noPleura || solid.oblique);

/**
 * Lo que un clip dice de su sitio, todo medido en la imagen. Sin pleura con aire a la vista (hueso, solo tejido, la ganancia fuera de
 * rango) el conteo es NaN, con el motivo: un 0 diría que el pulmón está bien. El 0 se pide con más cuidado que lo demás: tres líneas B en una
 * ventana estrecha son un hallazgo, pero ninguna en menos de `LEGIBLE_MM` de pleura no es una pleura sin líneas B. Tampoco si el líquido
 * tapa más de `COVERED_SHARE`: del pulmón de detrás asoma muy poco.
 */
export function observe({ clip, solid, sliding = null }: Seen & Partial<Pick<BLineClip, 'sliding'>>): SiteObservation {
  const zero = isZero({ clip, solid });
  // con líquido o tejido llenando la ventana, esa pleura ha de tener aire: un tejido cuya línea no convence no es pulmón sano
  const filled = solid.effusion || solid.tissueMm >= LEGIBLE_MM;
  const covered = solid.effusion && solid.fluidMm > COVERED_SHARE * (solid.fluidMm + clip.visibleMm);
  const blind = zero && (clip.visibleMm < LEGIBLE_MM || (filled && solid.airMm < LEGIBLE_MM) || covered);
  const seen = slidingTells({ clip, solid }) ? (sliding?.state ?? null) : null;
  // con líneas B, que nacen de la pleura del pulmón, no hay aire delante: si toda la que se ve está quieta es que está pegada (el perfil B′); una
  // parte quieta y otra no, junto al corazón que la empuja, no dice nada
  const slides = zero || seen !== 'lungPoint' ? seen : null;
  // ni una sola: en 263 clips con aire delante, quietos, no se contó ninguna
  const air = zero && (slides === 'lungPoint' || (slides === 'absent' && clip.count === 0));
  const unread: SiteObservation['unread'] =
    clip.saturated || solid.unreadable === 'bright'
      ? 'bright'
      : solid.unreadable === 'dark'
        ? 'dark'
        : solid.oblique
          ? 'oblique'
          : blind && solid.effusion
            ? 'effusion'
            : solid.noPleura
              ? 'noPleura'
              : solid.tissueOnly
                ? 'tissue'
                : blind
                  ? solid.tilted
                    ? 'oblique'
                    : solid.shallow
                      ? 'depth'
                      : 'noPleura'
                  : air
                    ? 'air'
                    : undefined;
  return {
    count: unread ? Number.NaN : clip.count,
    confluent: clip.confluent && !unread,
    coverage: unread ? Number.NaN : clip.whiteFraction,
    ...(!unread && clip.centralCount !== undefined ? { centralCount: clip.centralCount } : {}),
    consolidation: solid.consolidation,
    irregularPleura: solid.irregularPleura,
    effusion: solid.effusion,
    complexEffusion: solid.complexEffusion,
    ...(solid.complexEffusion && solid.septa >= 1 ? { septated: true } : {}),
    ...(slides ? { sliding: slides } : {}),
    ...(unread ? { unread } : {}),
  };
}

export interface SiteMeasurement {
  site: Site;
  observation: SiteObservation;
  /** Conteos de cada cuadro del clip. */
  counts: number[];
}

/**
 * La «verdad del modelo» de un protocolo (modo docente, `docs/HEART_FAILURE.md` §7): cada sitio medido con la misma física y el
 * mismo detector en su pose ideal, una respiración o, para calibrar, un clip de `frames` cuadros. Devuelve la sonda a donde estaba. No es un atajo para el alumno:
 * lo que el alumno adquiere se registra con `measureHere`.
 */
export function measureProtocol(
  sim: Simulator,
  protocol: Protocol,
  opts: Pick<ClipOptions, 'frames' | 'intervalS'> = {},
): { result: ProtocolResult; sites: SiteMeasurement[] } {
  const pose0 = { ...sim.pose };
  const obs = new Map<string, SiteObservation>();
  const sites: SiteMeasurement[] = [];
  try {
    for (const s of protocolSites(protocol)) {
      sim.setPose(sitePose(sim, s, protocol.orientation));
      const { observation: o, counts } = measureClip(sim, opts);
      obs.set(siteKey(s), o);
      sites.push({ site: s, observation: o, counts });
    }
  } finally {
    sim.setPose(pose0);
  }
  return { result: evaluateProtocol(protocol, obs), sites };
}

/**
 * El sitio del protocolo que corresponde a la sonda: dentro de una zona, el de su espacio intercostal (o del más próximo que tenga
 * sitio) y su línea (la zona entera vale, no solo sus puntos: decisión 56); fuera de todas, el que esté a ≤ `maxMm` de su pose ideal en la piel; si no, null.
 */
export function nearestSite(sim: Simulator, protocol: Protocol, maxMm = 15): Site | null {
  const t = sim.scene.torso;
  const here = torsoSkinPoint(sim.pose.phi, sim.pose.z, t);
  const zone = zoneAt(sim.scene, protocol, sim.pose);
  // las costillas bajan hacia delante: el sitio más próximo en línea recta puede ser el de otro espacio
  // sobre la mitad de abajo de la última costilla de la línea no hay espacio: el sitio más próximo se busca desde ella
  const under = locateProbe(sim.scene, sim.pose);
  const ics = zone ? (under.ics ?? under.rib ?? 1) : 0;
  const off = (s: Site) => Math.abs(s.ics - ics);
  const nearest = zone ? Math.min(...zone.sites.map(off)) : 0;
  let best: Site | null = null;
  let dBest = zone ? Infinity : maxMm;
  for (const s of zone ? zone.sites.filter((x) => off(x) === nearest) : protocolSites(protocol)) {
    const p = sitePose(sim, s, protocol.orientation);
    const q = torsoSkinPoint(p.phi, p.z, t);
    const d = Math.hypot(q[0] - here[0], q[1] - here[1], q[2] - here[2]);
    if (d < dBest) {
      dBest = d;
      best = s;
    }
  }
  return best;
}

/**
 * ¿Asoma el cuello? Por delante, con la sonda en la 1.ª costilla o más arriba, parte de la imagen es la base del cuello: tejido con ecos
 * brillantes junto a la costilla, como un pulmón consolidado, y los vasos subclavios, negros como un derrame.
 */
const besideNeck = ({ region, rib, area }: ProbePlace): boolean =>
  region === 'anterior' && (rib === 1 || area === 'infraclavicular' || area === 'clavicle' || area === 'supraclavicular');

type ProbePlace = Pick<ProbeLocation, 'region' | 'ics' | 'rib' | 'area'>;

/**
 * Lo que un clip dice allí donde está la sonda. Junto a la base del cuello no se informa consolidación ni derrame (decisión 87): se lee el
 * pulmón que haya al lado, y si no hay bastante, solo que es tejido. En lo alto de la axila y de la espalda el pulmón sano casi no se desliza: sentado, en la espalda
 * sale tan quieto como un neumotórax. Ahí una pleura quieta no es un hallazgo, pero tampoco vale un 0: sin verla deslizarse, no se sabe.
 */
export function observeAt(place: ProbePlace, seen: Seen & Partial<Pick<BLineClip, 'sliding'>>): SiteObservation {
  const { region, ics } = place;
  const { solid } = seen;
  const c =
    besideNeck(place) && (solid.consolidation || solid.effusion)
      ? {
          ...seen,
          solid: { ...solid, consolidation: false, effusion: false, complexEffusion: false, tissueOnly: solid.airMm < LEGIBLE_MM },
        }
      : seen;
  const o = observe(c);
  const apex = region !== 'anterior' && (ics ?? 1) <= (region === 'lateral' ? 2 : 3);
  const clean = siteReadable(o) && isZero(c) && !o.effusion && !o.irregularPleura;
  if (!apex || o.sliding === 'present') return o;
  // con líneas B el sitio se lee igual, pero tampoco ahí una pleura quieta dice que esté pegada
  if (!(clean || o.unread === 'air')) return observe({ ...c, sliding: null });
  return { ...observe({ ...c, sliding: null }), count: Number.NaN, coverage: Number.NaN, unread: 'still' };
}

/** Un clip en la pose actual, medido con el detector: una respiración entera, si no se pide otra cosa. */
export function measureClip(sim: Simulator, opts: Omit<ClipOptions, 'pose'> = {}): Omit<SiteMeasurement, 'site'> {
  const c = bLineClip(sim, opts);
  return { observation: observeAt(locateProbe(sim.scene, sim.pose), c), counts: c.counts };
}

/** Lo que adquirió el alumno en el sitio bajo la sonda. */
export function measureHere(sim: Simulator, protocol: Protocol, capture?: ClipOptions['capture']): SiteMeasurement | null {
  const s = nearestSite(sim, protocol);
  if (!s) return null;
  return { site: s, ...measureClip(sim, { capture }) };
}
