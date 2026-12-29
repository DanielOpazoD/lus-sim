import type { AnatomyScene } from '../../anatomy/scene';
import { locateProbe, locationParts, nearestZone, zoneAt } from '../../app/probeLocation';
import type { ZoneSet } from '../../app/probeLocation';
import { BLUE } from '../../lus/blue';
import { protocolById } from '../../lus/protocols';
import type { Simulator } from '../../app/simulator';
import type { ZoneGuide } from '../../app/zoneGuide';
import { clamp } from '../../core/vec3';
import { probeContact } from '../../probe/contact';
import { clampPose, type PatientPosition, type ProbePose, type Transducer } from '../../probe/probe';
import { loadBody, type BodyAsset } from './asset';
import { CameraRig, easeInOut, HOME, viewOf, wrapAngle } from './camera';
import { ThoraxControls, type LayerMode } from './controls';
import { shownFrame } from './frame';
import { nudgePose, patientToView, scanArc } from './geometry';
import { bindGestures } from './input';
import { simpleBody } from './mannequin';
import { Stage, type Insets } from './stage';
import { BodySurface, type Landing, type Refusal } from './surface';
import { wayText, windowCenter, windowLabel } from './windowLabel';
import { ZoneOverlay, type Box } from './zones';
import './thorax.css';

export interface ThoraxNavigatorOptions {
  getSim: () => Simulator;
  setPose: (pose: ProbePose) => void;
  setPosition: (position: PatientPosition) => void;
  /** El protocolo y el avance del examen, para dibujar sus zonas (decisión 56). */
  guide: ZoneGuide;
  onError: (error: unknown) => void;
  retry: () => void;
}

/**
 * El tórax 3D: dónde está la sonda y adónde llevarla. Contexto propio, sin reloj: `sync()` se llama desde el bucle de la aplicación y un
 * paciente quieto no se redibuja. Solo lee la adquisición y propone poses; no toca la anatomía ni la imagen.
 */
export interface ThoraxNavigator {
  /** Desde el bucle de la aplicación: avanza las transiciones y redibuja solo si algo cambió. */
  sync(): void;
  /**
   * Lleva la sonda al centro de una zona del protocolo y gira la cámara hacia ella; con la imagen congelada, solo la cámara. Falso si aún
   * no puede (el cuerpo no ha llegado, o se perdió): la sonda la mueve entonces quien lo pide.
   */
  goTo(zoneId: string, at?: Pick<ProbePose, 'phi' | 'z' | 'yaw'>): boolean;
  dispose(): void;
}

const REFUSALS: Record<Refusal, string> = {
  brazo: 'Hombro y brazo: región sin acceso para la sonda',
  dorso: 'La región posterior requiere al paciente sentado',
  fuera: 'Fuera de la región torácica explorable',
};
const FROZEN = 'Imagen congelada: reanuda para mover la sonda';
/** Al arrastrar, cuánto (mm) hay que pasarse de lo alcanzable para que se diga por qué la sonda se queda atrás. */
const DRAG_SLACK_MM = 10;
/** Al tocar, la sonda va al punto alcanzable más próximo si está a menos de esto (mm); si no, se queda y se dice por qué. */
const TAP_SLACK_MM = 14;
const POSE_KEYS = ['phi', 'z', 'yaw', 'rock', 'tilt', 'lift'] as const satisfies readonly (keyof ProbePose)[];

export function createThoraxNavigator(host: HTMLElement, options: ThoraxNavigatorOptions): ThoraxNavigator {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => reduced.matches;
  const observing = new URLSearchParams(location.search).has('e2e');
  const rig = new CameraRig(still);
  const controls = new ThoraxControls({
    view: (azimuth) => go({ azimuth, elevation: HOME.elevation, zoom: 1 }),
    center: () => center(),
    layer: (mode) => setLayer(mode),
    zones: (visible) => {
      zones.visible = visible;
      stage.uniforms.zonesOn.value = visible ? 1 : 0;
      dirty = true;
    },
    plane: (visible) => {
      stage.setPlane(visible);
      dirty = true;
    },
    posture: (position) => setPosture(position),
    turn: (yaw) => steer({ yaw }),
    nudge: (around, cranial) => nudge(around, cranial),
    adjust: (part) => steer(part),
  });
  const { canvas } = controls;
  // Si falla WebGL se lanza aquí, sin dejar un panel a medias: la aplicación conserva su alternativa.
  let stage: Stage;
  try {
    stage = new Stage(canvas);
  } catch (error) {
    controls.dispose();
    throw error;
  }
  const zones = new ZoneOverlay(controls.tags);
  stage.uniforms.zoneMap.value = zones.map;
  stage.uniforms.zonePalette.value = zones.palette;
  host.append(controls.root);
  host.dataset.ready = 'loading';

  let state: 'loading' | 'true' | 'lost' | 'error' = 'loading';
  let body: BodyAsset | null = null;
  let surface: BodySurface | null = null;
  let model: AnatomyScene | null = null;
  let transducer: Transducer | null = null;
  let width = 0;
  let height = 0;
  let insets: Insets = { top: 0, bottom: 0, right: 0, pull: 0.3 };
  /** Donde acaba el encuadre al abrir o cerrar el ajuste fino: llega en unos cuadros, sin salto. */
  let settled = insets;
  /** Lo que tapan los mandos: ahí no se ponen rótulos. */
  let blocked: Box[] = [];
  let dirty = true;
  let disposed = false;
  let renders = 0;
  let before = performance.now();
  let shownState = '';
  let placeState = '';
  let zonesState = '';
  let zonesOf = '';
  let windowDue = 0;
  /** Desplazamiento de la sonda en curso: de una pose a otra, sobre la piel. `own`: lo que nadie más ha tocado por el camino. */
  let glide: { from: ProbePose; to: ProbePose; start: number; ms: number; last: ProbePose; own: (keyof ProbePose)[] } | null = null;
  /** Lo que el dedo agarró la sonda lejos del contacto (px), y dónde está el dedo. */
  let grip = { dx: 0, dy: 0, x: 0, y: 0 };
  /** La cámara acompaña a la sonda desde que se mueve hasta que se elige otra vista. */
  let tracking = false;
  let trackedPhi: number | null = null;
  const abort = new AbortController();

  const position = (): PatientPosition => options.getSim().patient.position ?? 'supine';
  function go(view: Parameters<CameraRig['goTo']>[0]): void {
    tracking = false;
    rig.goTo(view, performance.now());
    dirty = true;
  }
  function setLayer(mode: LayerMode): void {
    controls.setLayer(mode);
    stage.setLayer(mode, performance.now(), still());
    dirty = true;
  }
  /** La sonda, en el centro de la vista y a un tamaño cómodo; si ya lo está, el cuerpo entero. */
  function center(): void {
    const { phi } = options.getSim().pose;
    const azimuth = viewOf(phi);
    const there = Math.abs(wrapAngle(rig.view.azimuth - azimuth)) < 0.02 && rig.view.zoom === 1;
    go({ azimuth, elevation: HOME.elevation, zoom: there ? 1.7 : 1 });
  }
  function setPosture(next: PatientPosition): void {
    arrive();
    if (options.getSim().frozen) controls.say(FROZEN);
    else options.setPosition(next);
  }
  /** Un cambio directo de la pose (giro, inclinación, presión). */
  function steer(part: Partial<ProbePose>): void {
    arrive();
    const sim = options.getSim();
    if (sim.frozen) controls.say(FROZEN);
    else options.setPose(clampPose({ ...sim.pose, ...part }, position()));
  }
  function nudge(around: number, cranial: number): void {
    arrive();
    const sim = options.getSim();
    if (!surface) return;
    if (sim.frozen) return controls.say(FROZEN);
    const landing = surface.reachable(nudgePose(sim.pose, sim.scene.torso, around, cranial, 0, 'sitting'), position());
    if (landing.refusal && landing.offMm > 0.5) controls.say(REFUSALS[landing.refusal]);
    options.setPose(landing.pose);
  }
  /** Lleva la sonda hasta `to` por la piel; con movimiento reducido, de golpe. */
  function glideTo(to: ProbePose, extraMs = 0): void {
    const sim = options.getSim();
    const from = sim.pose;
    if (still()) return options.setPose(to);
    const { torso } = sim.scene;
    // sentado se puede ir por la espalda: el camino corto
    const phi = position() === 'sitting' ? from.phi + wrapAngle(to.phi - from.phi) : to.phi;
    const mm = Math.hypot((phi - from.phi) * Math.hypot(torso.a * Math.sin(from.phi), torso.b * Math.cos(from.phi)), to.z - from.z);
    glide = {
      from,
      to: { ...to, phi },
      start: performance.now(),
      ms: 350 + Math.min(100, 0.3 * mm) + extraMs,
      last: from,
      own: [...POSE_KEYS],
    };
  }
  /** Acaba de golpe el desplazamiento en curso: lo que se haga a mitad de camino (medir, congelar, inclinar) vale para donde iba la sonda. */
  function arrive(): void {
    if (!glide) return;
    glide.start = -Infinity;
    moveGlide(performance.now());
  }
  function moveGlide(now: number): void {
    if (!glide) return;
    const { from, to, start, ms, last } = glide;
    const { pose, frozen } = options.getSim();
    // si otra mano cambia la presión o la inclinación, eso es suyo y la sonda sigue su camino; si la cambia de sitio, manda ella
    const own = (glide.own = glide.own.filter((key) => pose[key] === last[key]));
    if (frozen || !own.includes('phi') || !own.includes('z')) {
      glide = null;
      return;
    }
    const t = clamp((now - start) / ms, 0, 1);
    const k = easeInOut(t);
    const next = { ...pose };
    for (const key of own) {
      const change = key === 'yaw' ? wrapAngle(to.yaw - from.yaw) : to[key] - from[key];
      next[key] = t === 1 ? to[key] : from[key] + change * k;
    }
    options.setPose(clampPose(next, position()));
    if (t === 1) glide = null;
    else glide.last = options.getSim().pose;
  }

  /** El contacto de la sonda en el lienzo (px), si mira a la cámara. */
  function contact(): [number, number] | null {
    if (!surface) return null;
    const { phi, z } = options.getSim().displayedAcquisition.pose;
    const n = patientToView(surface.normal(phi));
    const at = patientToView(surface.point(phi, z));
    const { x, y, z: depth } = stage.camera.position;
    if ((x - at[0]) * n[0] + (y - at[1]) * n[1] + (depth - at[2]) * n[2] <= 0) return null;
    return stage.screen(surface.point(phi, z));
  }
  const local = (x: number, y: number): [number, number] => {
    const box = canvas.getBoundingClientRect();
    return [x - box.left, y - box.top];
  };
  /** La sonda, junto a la silueta, se lleva la cámara; el dedo la agarra desde donde ha quedado y, si se para, ella también. */
  function follow(sim: Simulator, dt: number): void {
    const { phi, z } = sim.pose;
    if (trackedPhi !== null && phi !== trackedPhi) tracking = true;
    trackedPhi = phi;
    if (!tracking || rig.moving || sim.frozen || !rig.follow(phi, dt)) return;
    dirty = true;
    if (!gestures.dragging) return;
    stage.frameCamera(rig, width, height, insets);
    // solo a lo ancho: la altura sigue siendo la del dedo, y rodear el cuerpo en horizontal no la cambia
    grip.dx = grip.x - stage.screen(surface!.point(phi, z))[0];
  }
  function drag(x: number, y: number): void {
    if (!surface) return;
    const sim = options.getSim();
    Object.assign(grip, { x, y });
    const { origin, dir } = stage.ray(x - grip.dx, y - grip.dy);
    const landing = surface.follow(origin, dir, sim.pose, position());
    if (landing.refusal === 'dorso') {
      // acostado, la sonda se queda en el borde de su lado: no salta al otro al pasar por la columna
      const arc = scanArc(position());
      landing.pose.phi = sim.pose.phi > (arc.phiMin + arc.phiMax) / 2 ? arc.phiMax : arc.phiMin;
    }
    if (landing.refusal && landing.offMm > DRAG_SLACK_MM) controls.say(REFUSALS[landing.refusal], 1600);
    options.setPose(landing.pose);
  }
  const gestures = bindGestures(canvas, {
    onProbe(clientX, clientY, reach) {
      if (state !== 'true') return false;
      const [x, y] = local(clientX, clientY);
      const at = contact();
      return at !== null && (Math.hypot(at[0] - x, at[1] - y) <= reach || stage.hitsProbe(x, y));
    },
    grab(clientX, clientY) {
      glide = null;
      if (options.getSim().frozen) {
        controls.say(FROZEN);
        return false;
      }
      const [x, y] = local(clientX, clientY);
      const at = contact()!;
      grip = { dx: x - at[0], dy: y - at[1], x, y };
      return true;
    },
    drag: (x, y) => drag(...local(x, y)),
    drop: () => undefined,
    orbit(dx, dy) {
      rig.halt();
      if (dx === 0 && dy === 0) return;
      tracking = false;
      rig.orbit(dx, dy, Math.min(width, height));
      dirty = true;
    },
    fling: (vx, vy) => rig.fling(vx, vy, Math.min(width, height), performance.now()),
    tap(clientX, clientY) {
      const hit = state === 'true' ? stage.pick(...local(clientX, clientY)) : null;
      if (hit?.on !== 'skin' || !surface) return;
      const sim = options.getSim();
      if (sim.frozen) return controls.say(FROZEN);
      const landing: Landing = surface.land(hit.point, sim.pose, position());
      if (landing.refusal && landing.offMm > TAP_SLACK_MM) return controls.say(REFUSALS[landing.refusal]);
      glideTo(landing.pose);
    },
    doubleTap: () => center(),
    zoom(factor) {
      const changed = rig.zoomBy(factor);
      if (changed) dirty = true;
      return changed;
    },
    hover: (over) => {
      if (over && !options.getSim().frozen) canvas.dataset.over = 'probe';
      else delete canvas.dataset.over;
    },
  });
  canvas.addEventListener(
    'keydown',
    (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const mm = event.shiftKey ? 1 : 5;
      const arrow = { ArrowUp: [0, mm], ArrowDown: [0, -mm], ArrowLeft: [mm, 0], ArrowRight: [-mm, 0] }[event.key];
      if (arrow) nudge(arrow[0], arrow[1]);
      else if (event.key === '+' || event.key === '=') dirty = rig.zoomBy(1.2) || dirty;
      else if (event.key === '-') dirty = rig.zoomBy(1 / 1.2) || dirty;
      else if (event.key === 'Home') center();
      else return;
      // las mismas flechas inclinan la sonda en el resto de la aplicación
      event.preventDefault();
      event.stopPropagation();
    },
    { signal: abort.signal },
  );

  // cualquier mando de fuera (medir, congelar, una tecla de la sonda, arrastrar la imagen) encuentra la sonda donde se la mandó
  for (const type of ['pointerdown', 'click', 'keydown', 'wheel'])
    window.addEventListener(type, (event) => event.composedPath().includes(host) || arrive(), {
      capture: true,
      passive: true,
      signal: abort.signal,
    });

  /** Cuánto sube el cuerpo en la pantalla (px). */
  const shift = (i: Insets) => (i.bottom - i.top) * i.pull;
  const measure = () => {
    width = controls.root.clientWidth;
    height = controls.root.clientHeight;
    const low = height <= 300;
    const open = controls.fineOpen;
    const right = width < 620 && !(low && open) ? 54 : 0;
    // Al cambiar el alto del carril, el contacto anterior aún está en píxeles del lienzo anterior.
    if (low && width && height && state === 'true') stage.frameCamera(rig, width, height, insets);
    // en un panel bajo, las barras tapan medio modelo: el contacto de la sonda sube a lo que dejan libre
    const covered = controls.footer.offsetHeight + (open ? 12 : 8);
    const lift = (contact()?.[1] ?? 0) + shift(insets) - (low && open ? (height - covered) / 2 : height - covered - 0.13 * height);
    if (low && open) settled = { top: 0, bottom: covered, right, pull: Math.max(0, lift) / covered };
    else {
      // y cerrado, la barra de vistas taparía las zonas de arriba: el cuerpo baja lo que sobra bajo las costillas
      settled = {
        top: low ? 80 : 56,
        bottom: open ? covered : low ? 48 : 84,
        right,
        pull: open ? 0.46 : 0.3,
      };
      if (low && lift > shift(settled)) settled = { top: 0, bottom: covered, right, pull: lift / covered };
    }
    if (state !== 'true' || still()) insets = settled;
    blocked = controls.boxes();
    dirty = true;
  };
  const observer = new ResizeObserver(measure);
  for (const node of [controls.root, controls.footer]) observer.observe(node);
  let restoreFocus = false;
  function unavailable(kind: 'lost' | 'error', text: string): void {
    const focused = host.contains(document.activeElement);
    gestures.cancel();
    setState(kind);
    controls.setStatus(kind, text, options.retry);
    if (focused) host.querySelector<HTMLButtonElement>('.tx-status button')?.focus({ preventScroll: true });
  }
  canvas.addEventListener(
    'webglcontextlost',
    (event) => {
      event.preventDefault();
      const image = options.getSim().renderer.gl.isContextLost() ? '' : ' La imagen ecográfica sigue disponible.';
      unavailable('lost', 'Tórax 3D en recuperación.' + image);
      options.onError(new Error('Se perdió el contexto WebGL del tórax 3D'));
    },
    { signal: abort.signal },
  );
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      if (disposed) return;
      try {
        stage.restore();
        restoreFocus = host.contains(document.activeElement);
        if (body) ready();
        else loading();
      } catch (error) {
        fail(error);
      }
    },
    { signal: abort.signal },
  );
  function setState(next: typeof state): void {
    state = next;
    if (next === 'true') return;
    host.dataset.ready = next;
    // parado, `sync()` ya no la desliza: la sonda acaba donde se la mandó
    arrive();
  }
  /** Lo que no se ve no se dibuja, ni desliza la sonda. */
  const shown = (): boolean => !document.hidden && width > 0 && height > 0 && canvas.getClientRects().length > 0;

  function loading(): void {
    setState('loading');
    controls.setStatus('loading', 'Preparando el tórax…');
  }
  function ready(): void {
    // El cuerpo simple sigue siendo simple después de recuperar el contexto.
    const detailed = !!body?.surface;
    host.dataset.body = detailed ? 'detallado' : 'simple';
    if (detailed) controls.setStatus(null);
    else controls.setStatus('simple', 'Sin el modelo detallado: cuerpo simple.', () => void load());
    setState('true');
    dirty = true;
  }
  /** Trae el cuerpo y prepara la GPU sin parar la imagen. Sin el detallado, el simple, y se dice. */
  async function load(): Promise<void> {
    body = null;
    loading();
    let next: BodyAsset;
    try {
      next = await loadBody(abort.signal);
    } catch (error) {
      if (disposed) return;
      options.onError(new Error('No se pudo cargar el modelo detallado del tórax', { cause: error }));
      next = simpleBody(options.getSim().scene.torso);
    }
    if (disposed) return;
    try {
      body = next;
      // El cuerpo puede llegar después de perder WebGL. Al restaurar, sync() lo adopta antes de dibujar.
      if (state === 'lost' || stage.renderer.getContext().isContextLost()) return;
      adopt(options.getSim());
      await stage.prepare(rig, Math.max(1, width), Math.max(1, height), insets);
      if (!disposed && state === 'loading') ready();
    } catch (error) {
      if (!disposed) fail(error);
    }
  }
  function fail(error: unknown): void {
    options.onError(error);
    unavailable('error', 'Fallo 3D. Mueve la sonda desde la imagen, las zonas y Ajustes.');
  }
  /** Viste el cuerpo y la sonda con el modelo del simulador. */
  function adopt(sim: Simulator): void {
    if (body && (sim.scene !== model || surface === null || stage.uniforms.torso.value.x !== sim.scene.torso.a)) {
      // otro paciente deja la sonda en su punto de partida: si no se ve desde aquí, la cámara vuelve con ella
      const { phi } = sim.pose;
      if (sim.scene !== model && rig.behind(phi) !== 0) go({ azimuth: viewOf(phi), elevation: HOME.elevation });
      model = sim.scene;
      surface = new BodySurface(model.torso, body.surface);
      zonesOf = '';
      shownState = '';
    }
    if (body && stageBody !== body) {
      stageBody = body;
      surface = new BodySurface(sim.scene.torso, body.surface);
      stage.setBody(body, surface);
      zonesOf = '';
      shownState = '';
    }
    if (sim.transducer !== transducer) {
      transducer = sim.transducer;
      stage.setProbe(transducer);
      shownState = '';
    }
  }
  let stageBody: BodyAsset | null = null;

  const guided = (): ZoneSet => (options.guide.protocol === 'blue' ? BLUE : protocolById(options.guide.protocol));

  /** Las zonas del protocolo y su estado. */
  function paintZones(sim: Simulator, pose: ProbePose): void {
    const protocol = guided();
    if (protocol.id !== zonesOf) {
      const { z: from, w: to } = stage.uniforms.torso.value;
      zones.build(sim.scene, protocol, surface!, { from, to });
      zonesOf = protocol.id;
      zonesState = '';
    }
    const active = zoneAt(sim.scene, protocol, pose)?.id ?? null;
    const { target, values, texts, version } = options.guide;
    const next = `${active}|${version}`;
    if (next === zonesState) return;
    zonesState = next;
    // la zona propuesta solo se resalta: ni la sonda ni la cámara se mueven hasta que se pide ir (`goTo`)
    zones.paint({ active, target, values, texts });
    dirty = true;
  }

  /** Dónde está la sonda del cuadro mostrado y, si hay una zona propuesta, por dónde se llega. */
  function describe(sim: Simulator, pose: ProbePose): void {
    const protocol = guided();
    const zone = zoneAt(sim.scene, protocol, pose);
    const parts = locationParts(locateProbe(sim.scene, pose));
    const target = protocol.zones.find((z) => z.id === options.guide.target);
    let place = parts.place;
    if (target && target !== zone) {
      const way = nearestZone(sim.scene, { zones: [target] }, pose);
      place = `Hacia ${target.label.split(' ')[0]}: ${way ? wayText(way) : `en el lado ${target.side === 'right' ? 'derecho' : 'izquierdo'}`}`;
    }
    controls.locate(zone ? zone.label.replace(/^([DI]\d) /, '$1 · ') : parts.region, place);
    controls.root.toggleAttribute('data-guiding', !!target && target !== zone);
  }

  /** Lleva a la escena el cuadro que se muestra; nada si es el mismo. */
  function show(sim: Simulator, now: number): void {
    const acquisition = sim.displayedAcquisition;
    const { pose } = acquisition;
    const depth = sim.displayed.bmode.depthMm;
    const placed = [pose.phi, pose.z, pose.lift, pose.yaw, pose.rock, pose.tilt, depth].join('|');
    const next = [placed, sim.frozen, acquisition.position, sim.patient.respiratoryPattern].join('|');
    if (next === shownState) return;
    shownState = next;
    if (sim.frozen) {
      gestures.cancel();
      glide = null;
    }
    const frame = shownFrame(acquisition, sim.transducer, sim.scene.torso);
    stage.place(frame, pose, surface!, depth);
    rig.focus = patientToView(surface!.point(pose.phi, pose.z));
    controls.show({ position: position(), frozen: sim.frozen, pose });
    // la ventana se lee al parar: recorrer el haz cuesta de 1 a 3 ms y al arrastrar cambia en cada cuadro
    if (placed !== placeState) controls.describeWindow('', true);
    placeState = placed;
    windowDue = now + 150;
    if ((controls.fineOpen || height <= 300) && !gestures.dragging) measure();
    dirty = true;
  }

  controls.setLayer('ventana');
  measure();
  rig.view = { ...rig.view, azimuth: viewOf(options.getSim().pose.phi) };
  void load();

  return {
    sync(): void {
      if (disposed || state === 'error' || state === 'lost') return;
      if (!shown() || stage.renderer.getContext().isContextLost()) return;
      try {
        const now = performance.now();
        const dt = Math.min(100, now - before);
        before = now;
        const sim = options.getSim();
        if (!body || state !== 'true') return;
        adopt(sim);
        moveGlide(now);
        if (rig.tick(now)) dirty = true;
        if (insets !== settled) {
          const k = 1 - Math.exp(-dt / 70);
          const near = Math.abs(shift(insets) - shift(settled)) < 0.5 && Math.abs(insets.right - settled.right) < 1;
          const mix = (key: keyof Insets) => insets[key] + (settled[key] - insets[key]) * k;
          insets = near ? settled : { top: mix('top'), bottom: mix('bottom'), right: mix('right'), pull: mix('pull') };
          dirty = true;
        }
        if (stage.tick(now)) dirty = true;
        follow(sim, dt);
        show(sim, now);
        const { pose } = sim.displayedAcquisition;
        paintZones(sim, pose);
        if (windowDue && now >= windowDue) {
          windowDue = 0;
          controls.describeWindow(windowLabel(probeContact(pose, sim.transducer, sim.scene.torso).contact, windowCenter(sim)), false);
        }
        if (!dirty) return;
        dirty = false;
        describe(sim, pose);
        controls.setView(rig.view.azimuth);
        stage.render(rig, width, height, insets);
        zones.place(stage.camera, width, height, blocked, stage.probeBoxes());
        renders++;
        if (observing) observe(sim);
        host.dataset.ready = 'true';
        if (restoreFocus && document.activeElement === document.body) canvas.focus({ preventScroll: true });
        restoreFocus = false;
      } catch (error) {
        fail(error);
      }
    },
    goTo(zoneId: string, at?: Pick<ProbePose, 'phi' | 'z' | 'yaw'>): boolean {
      const sim = options.getSim();
      const mark = zones.find(zoneId);
      if (!mark || !surface || state !== 'true') return false;
      const { phi, z, yaw } = at ?? { ...mark, yaw: 0 };
      go({ azimuth: viewOf(phi), elevation: HOME.elevation });
      if (sim.frozen) {
        controls.say(FROZEN);
        return true;
      }
      const to = { ...sim.pose, phi, z, yaw, rock: 0, tilt: 0, lift: 0 };
      if (surface.reachable(to, position()).refusal === 'dorso') {
        options.setPosition('sitting');
        controls.say('Paciente sentado para explorar la región posterior');
      }
      glideTo(surface.reachable(to, position()).pose, 70);
      if (!shown()) arrive();
      return true;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      abort.abort();
      gestures.dispose();
      observer.disconnect();
      zones.dispose();
      stage.dispose();
      controls.dispose();
      delete host.dataset.ready;
      delete host.dataset.body;
    },
  };

  /** Para las pruebas con `?e2e`: lo dibujado y dónde quedó. No son mandos ni otro estado que se pueda editar. */
  function observe(sim: Simulator): void {
    const { render, memory } = stage.renderer.info;
    const at = contact();
    Object.assign(host.dataset, {
      triangles: String(render.triangles),
      calls: String(render.calls),
      geometries: String(memory.geometries),
      renders: String(renders),
      cableUpdates: String(stage.probe!.updates),
      frameFace: sim.displayedAcquisition.frame.face.join(','),
      cameraPosition: stage.camera.position.toArray().join(','),
      contact: at ? at.map((v) => v.toFixed(1)).join(',') : '',
      moving: String(
        glide !== null || rig.moving || stage.changing || insets !== settled || (tracking && !sim.frozen && rig.behind(sim.pose.phi) !== 0),
      ),
    });
  }
}
