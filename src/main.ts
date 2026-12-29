import { registerDevtools } from './app/devtools';
import { mSubstepBudget } from './ultrasound/mmode';
import { buildDiagnostics, buildLabel, diagnosticsFileName, gpuInfo } from './app/diagnostics';
import { BmodeFrameRate } from './app/frameRate';
import { ErrorBudget } from './app/errorBudget';
import { FramePacer, webglFence } from './app/framePacer';
import { errorLog, errorMessage, type ErrorSource } from './app/errorLog';
import { SimulationSession } from './app/session';
import type { Simulator } from './app/simulator';
import { Store } from './app/store';
import { ZoneGuide } from './app/zoneGuide';
import { CASE_LIST } from './cases/catalog';
import { NonFiniteStateError } from './physiology/engine';
import { BREATHING } from './physiology/respiratory';
import type { PatientPosition } from './probe/probe';
import { Banner } from './ui/controllers/banner';
import { bindCine } from './ui/controllers/cine';
import { bindGpuLifecycle } from './ui/controllers/gpuLifecycle';
import { HeartRateDisplay, hudText, hudTopLeft, renderLines } from './ui/controllers/hud';
import { icon } from './ui/icons';
import { drawOverlay } from './ui/displays';
import { bindKeyboardShortcuts } from './ui/keyboardShortcuts';
import { MModeView } from './ui/mMode';
import type { ExamRail } from './ui/examRail';
import { bindHelp } from './ui/help';
import { $, button, nextFrame } from './ui/controls';
import { bindImageControls } from './ui/imageControls';
import { PatientPicker } from './ui/patientPicker';
import { ProbeInput } from './ui/probeInput';
import { createReview } from './ui/review';
import type { Settings } from './ui/settings';
import { bindSheets } from './ui/sheet';
import type { ThoraxNavigator } from './ui/thorax/index';
import { compoundActive } from './ultrasound/compound';

/**
 * Raíz de composición (Fase 1): crea la sesión de simulación, el estado de UI y las vistas, y
 * los conecta. La lógica vive en módulos con una sola responsabilidad: `SimulationSession`
 * (simulador vivo + equipo), `ui/controllers/*` (HUD, cine), `ErrorBudget` y la revisión manual diferida.
 * Todo el tiempo procede del reloj de la simulación.
 *
 * Modo B con el preajuste pulmonar y la sonda en BLUE superior, cine y una línea M opcional
 * adquirida de la misma envolvente. El navegador 3D comparte la adquisición efectiva; él y el examen
 * (`ui/examRail.ts`) se cargan después de la primera imagen, y los ajustes y los mandos del docente, al abrirlos. Sin Doppler ni audio.
 * La e2e (`?e2e`) ve la misma aplicación y sus ganchos (`window.__lusTest`).
 */
const app = $<HTMLElement>('app');
const glCanvas = $<HTMLCanvasElement>('gl');
const overlay = $<HTMLCanvasElement>('overlay');
const hud = { tl: $<HTMLElement>('hud-tl'), tr: $<HTMLElement>('hud-tr') };
let patientLabel = `${CASE_LIST[0].name} · sintético`;
const liveChip = $<HTMLElement>('live-chip');
const sectorWrap = $<HTMLElement>('sector-wrap');

// Ningún fallo es silencioso: excepciones no capturadas, promesas rechazadas y oyentes del store que lanzan
// terminan en el registro de errores. lus-sim (decisión 13): sin la pestaña Docente que lo mostraba en VExUS, cada
// entrada va también a la consola con su origen (la primera vez y luego a 2, 4, 8… repeticiones: un error por cuadro
// no la inunda), y la e2e la vigila
errorLog.installGlobalHandlers(window);
errorLog.subscribe((e) => {
  if ((e.count & (e.count - 1)) === 0) console.error(`[${e.source}] ${e.message}${e.count > 1 ? ` (×${e.count})` : ''}`);
});
const store = new Store({ frozen: false }, (e) => errorLog.report('ui', e));

function fatal(message: string): never {
  document.body.replaceChildren();
  const d = document.createElement('div');
  d.className = 'error';
  d.setAttribute('role', 'alert');
  d.textContent = `No se pudo iniciar el simulador: ${message}`;
  document.body.appendChild(d);
  throw new Error(message);
}

let session: SimulationSession;
try {
  session = new SimulationSession(glCanvas);
} catch (e) {
  errorLog.report('gpu', e);
  fatal(errorMessage(e));
}
const sim = (): Simulator => session.sim;
const dispatch = session.equipment.dispatch.bind(session.equipment);
const banner = new Banner(sectorWrap);
const mMode = new MModeView(sectorWrap, sim);
const review = createReview(sectorWrap, $('cards'), $('review-measure'), $('review-png'), sim, (error) => errorLog.report('ui', error));
/** Lo que quien usa la aplicación pidió y no se pudo hacer: se registra y se dice. */
const failed =
  (what: string, source: ErrorSource = 'ui') =>
  (e: unknown): void => {
    errorLog.report(source, e);
    banner.show(`${what}: ${errorMessage(e)}`, 6000);
  };
const firstVisitHints = bindHelp({ build: buildLabel(__APP_VERSION__, __GIT_COMMIT__), techReport: downloadTechReport, failed });
const status = $<HTMLElement>('status'); // en la ayuda

// El navegador es opcional para la formación de imagen y no bloquea el primer modo B.
const guide = new ZoneGuide();
let navigator3D: ThoraxNavigator | null = null;
let navigatorRequested = false;
const thorax = $('thorax-navigator');
function navigatorFailed(error: unknown, retry = false): void {
  errorLog.report('ui', error);
  navigator3D?.dispose();
  navigator3D = null;
  thorax.dataset.ready = 'error';
  const message = document.createElement('div');
  message.setAttribute('role', 'status');
  message.className = 'three-loading';
  message.textContent = 'El tórax 3D no está disponible. Usa la imagen o las zonas.';
  const again = button(message, 'Reintentar 3D', retryNavigator, 'pri');
  thorax.replaceChildren(message);
  if (retry && document.activeElement === document.body) again.focus();
}
/** Reconstruye solo la vista. No vuelve a pedir el examen ni sustituye la sesión o el ecógrafo. */
function retryNavigator(): void {
  navigator3D?.dispose();
  navigator3D = null;
  thorax.replaceChildren();
  delete thorax.dataset.ready;
  loadNavigator(true);
}
function loadNavigator(retry = false): void {
  void import('./ui/thorax/index')
    .then(({ createThoraxNavigator }) => {
      navigator3D = createThoraxNavigator(thorax, {
        getSim: sim,
        setPose: setPoseManual,
        setPosition: setPatientPosition,
        guide,
        onError: (error) => errorLog.report('ui', error),
        retry: retryNavigator,
      });
      navigator3D.sync();
      if (retry && document.activeElement === document.body) thorax.querySelector('canvas')?.focus();
    })
    .catch((error: unknown) => navigatorFailed(error, retry));
}
function requestNavigator(): void {
  if (navigatorRequested) return;
  navigatorRequested = true;
  requestAnimationFrame(() => {
    loadNavigator();
    loadExam();
  });
}
/** El examen; si no llega, su sitio lo dice y deja reintentarlo: sin él no hay zonas ni historia. */
function loadExam(retry?: MouseEvent): void {
  void rail()
    .then(() => retry && $('measure').focus())
    .catch((e: unknown) => {
      errorLog.report('ui', e);
      const text = document.createElement('p');
      text.setAttribute('role', 'alert');
      text.textContent = 'No se pudo cargar el examen.';
      const zones = $('zones');
      zones.replaceChildren(text);
      button(zones, 'Reintentar', loadExam);
    });
}

// --- Vistas ------------------------------------------------------------------
/**
 * Todo gesto de la sonda pasa por aquí: con la imagen congelada no mueve nada (lus-sim, decisión 13: en VExUS los deslizadores de
 * la sonda y las tarjetas la movían bajo una imagen congelada, lo halló la revisión).
 */
function setPoseManual(p: Parameters<Simulator['setPose']>[0]): void {
  if (store.get().frozen) return;
  sim().setPose(p);
}
/**
 * lus-sim (decisión 33): sentar o tumbar al paciente. La sonda se vuelve a acotar con la posición nueva (en supino, la que estaba
 * en la espalda queda en el borde de la cama, 1,2π o −0,2π).
 */
function setPatientPosition(position: PatientPosition): void {
  if (store.get().frozen) return;
  const s = sim();
  if ((s.patient.position ?? 'supine') === position) return;
  s.patient.position = position;
  s.setPose(s.pose);
}
const imageControls = bindImageControls(sim, dispatch);
bindSheets(); // después: Escape cierra antes la ventanita de la barra que el cajón
const settingsToggle = $<HTMLButtonElement>('settings-toggle');
const resume = () => store.set({ frozen: false });
let settings: Promise<Settings> | null = null;
let settingsView: Settings | null = null;
/** Los ajustes, en su chunk; un fallo de la descarga no los deja rotos para siempre: se vuelven a pedir. */
function loadSettings(): Promise<Settings> {
  settings ??= import('./ui/settings').then(
    ({ Settings: View }) =>
      (settingsView = new View(settingsToggle, sim, store, dispatch, {
        setPose: setPoseManual,
        setPosition: setPatientPosition,
        resetPatient: () => {
          const error = session.resetPatient();
          if (error) banner.show(`No se pudo restablecer el paciente: ${errorMessage(error)}`, 6000);
        },
        openTeacher: () =>
          void rail()
            .then((x) => x.openTeacher(openSettings, review.exportData))
            .catch(failed('No se pudieron cargar los mandos del docente')),
        resume,
      })),
    (e: unknown) => {
      settings = null;
      throw e;
    },
  );
  return settings;
}
function openSettings(): void {
  // otro toque mientras llegan los cerraría recién abiertos
  if (settingsToggle.hasAttribute('aria-busy')) return;
  settingsToggle.setAttribute('aria-busy', 'true');
  void loadSettings()
    .then((x) => x.open())
    .catch(failed('No se pudieron cargar los ajustes'))
    .finally(() => settingsToggle.removeAttribute('aria-busy'));
}
settingsToggle.addEventListener('click', openSettings);
/** Los mandos del equipo y de la sonda releen lo vigente. */
function syncControls(): void {
  imageControls.sync();
  settingsView?.sync();
}
session.equipment.subscribe(syncControls);
let lastFps = 0;
/** El informe técnico; la cobertura de exploración (decisión 26) se carga al pedirlo, fuera de la entrada inicial. */
async function downloadTechReport(): Promise<void> {
  const { explorationCoverage } = await import('./app/coverage');
  const s = sim();
  const d = buildDiagnostics({
    version: __APP_VERSION__,
    commit: __GIT_COMMIT__,
    buildTime: __BUILD_TIME__,
    userAgent: navigator.userAgent,
    gpu: gpuInfo(s.renderer.gl),
    viewport: { width: window.innerWidth, height: window.innerHeight, devicePixelRatio: window.devicePixelRatio },
    caseId: s.patient.id,
    simTimeS: s.physiology.clock.t,
    fps: lastFps,
    bmodeFps: bmodeRate.summary(),
    gpuMs: s.renderer.gpuTimings(),
    equipment: s.equipment,
    errors: errorLog.recent(50),
    coverage: (({ met, total, byRegion }) => ({ met, total, byRegion }))(explorationCoverage(s.scene)),
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }));
  a.download = diagnosticsFileName(d);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
// con la imagen congelada la sonda no se mueve: la rueda y ← → recorren el cine (decisión 80 de VExUS)
const input = new ProbeInput(
  sectorWrap,
  () => sim().pose,
  setPoseManual,
  () => !store.get().frozen,
);
// lus-sim (decisión 49): el corazón de EchoTwin, en su propio chunk, tras construir la sesión. Las pruebas lejos del corazón lo
// apagan con `?e2e=1&corazon=0`: su horneado ocupa ≈ 46 s de SwiftShader en cada página (el CI no lo aguanta en todas), y sin él
// ven la escena de antes de que llegue (en la ventana, el pulmón de la cortina). La e2e cerca del corazón lo tiene, como producción
const query = new URLSearchParams(location.search);
// decisión 100: las pruebas miden con la respiración media; `?e2e=1&respiracion=variable` deja la de la aplicación
BREATHING.steady = query.has('e2e') && query.get('respiracion') !== 'variable';
const cardiacReady = query.has('e2e') && query.get('corazon') === '0' ? Promise.resolve() : session.loadCardiac();
registerDevtools(sim, dispatch, cardiacReady, (on) => (pacer.held = on));
/**
 * El cine y la imagen congelada eran del simulador o del renderizador anterior: tras reiniciar el paciente o recuperar
 * la GPU, una imagen congelada ya no existe (se vería negra, con la regla y el HUD de otro cuadro). Se vuelve a la
 * imagen en vivo y se dice (lo halló la revisión).
 */
function afterReplaced(what: string): void {
  pacer.hurry();
  if (store.get().frozen) {
    store.set({ frozen: false });
    banner.show(`${what}: la imagen congelada se perdió y vuelve la imagen en vivo`, 5000);
  }
  cine.sync();
  syncControls();
}
let replaced = 'Paciente restablecido';
session.onSimulatorChanged(() => afterReplaced(replaced));

// --- Paciente y examen (decisiones 58 y 59) -------------------------------------
let examRail: Promise<ExamRail> | null = null;
/** El examen, en su chunk; un fallo de la descarga no lo deja roto para siempre: se vuelve a pedir. */
function rail(): Promise<ExamRail> {
  examRail ??= import('./ui/examRail').then(
    ({ ExamRail: Rail }) => {
      const view = new Rail(
        {
          getSim: sim,
          guide,
          frozen: () => store.get().frozen,
          lost: () => gpu.lost,
          resume,
          setPose: setPoseManual,
          setPosition: setPatientPosition,
          goTo: (id, at) => navigator3D?.goTo(id, at) ?? false,
          loadPatient: (make) => {
            replaced = 'Paciente nuevo';
            const error = session.loadPatient(make);
            replaced = 'Paciente restablecido';
            return error;
          },
          onReplaced: (listener) => void session.onSimulatorChanged(listener),
          pickPatient: () => picker.open(),
        },
        CASE_LIST[0].id,
      );
      railView = view;
      firstVisitHints(query);
      return view;
    },
    (e: unknown) => {
      examRail = null;
      throw e;
    },
  );
  return examRail;
}
let railView: ExamRail | null = null;
/** Cada elección anula la anterior: con la red lenta, la que llegaba tarde cambiaba de paciente y borraba lo medido. */
let choice = 0;
const picker = new PatientPicker(CASE_LIST, (id) => {
  const mine = ++choice;
  const wanted = (): boolean => mine === choice;
  if (picker.has(id)) return picker.busy(false);
  const report = failed('No se pudo cargar el paciente', 'caso');
  const notLoaded = (e: unknown): void => {
    if (wanted()) report(e);
  };
  picker.busy(true);
  void rail()
    .then(async (x) => {
      // construir al paciente ocupa el hilo: antes, un cuadro para que se vea que se prepara
      await nextFrame();
      if (!wanted()) return;
      const error = await x.choose(id, wanted);
      if (!wanted()) return;
      if (error) return notLoaded(error);
      patientLabel = `${CASE_LIST.find((c) => c.id === id)!.name} · sintético`;
      picker.show(id);
    })
    .catch(notLoaded)
    .finally(() => {
      if (wanted()) picker.busy(false);
    });
});

// --- Controles de la barra ----------------------------------------------------
const freezeBtn = $<HTMLButtonElement>('freeze');
freezeBtn.addEventListener('click', () => store.set({ frozen: !store.get().frozen }));
// medir una distancia pide un cuadro quieto: congela la imagen y para el cine
$('review-measure').addEventListener('click', () => {
  store.set({ frozen: true });
  cine.pause();
  review.measure();
});
bindKeyboardShortcuts(store, dispatch);
// el cine era del renderizador viejo (decisión 80 de VExUS)
const gpu = bindGpuLifecycle(glCanvas, sim, banner, () => afterReplaced('GPU recuperada'));
const cinePlay = $<HTMLButtonElement>('cine-play');
const showPlaying = (playing: boolean): void => {
  cinePlay.replaceChildren(icon(playing ? 'pause' : 'play'));
  cinePlay.setAttribute('aria-label', playing ? 'Pausar' : 'Reproducir');
};
showPlaying(false);
const cine = bindCine({
  bar: $('cine-bar'),
  slider: $<HTMLInputElement>('cine'),
  label: $('cine-time'),
  play: cinePlay,
  freezeButton: freezeBtn,
  host: sectorWrap,
  getSim: sim,
  store,
  onPlaying: showPlaying,
});

// --- Estado de UI → sesión -------------------------------------------------------
store.subscribe((st, prev) => {
  if (st.frozen !== prev.frozen) {
    const held = document.activeElement;
    sim().frozen = st.frozen;
    // en el acto, sin esperar al cuadro siguiente (con la GPU por software tarda segundos): el estado del modo M y los mandos
    // del navegador
    mMode.refresh();
    navigator3D?.sync();
    app.classList.toggle('frozen', st.frozen);
    liveChip.textContent = st.frozen ? 'Congelada' : 'En vivo';
    $('freeze-label').textContent = st.frozen ? 'Reanudar' : 'Congelar';
    freezeBtn.title = st.frozen ? 'Reanudar la adquisición (Espacio)' : 'Congelar la imagen (Espacio)';
    renderLines(hud.tl, hudTopLeft(patientLabel, st.frozen));
    syncControls();
    railView?.sync();
    // congelar y reanudar apagan u ocultan mandos: si uno tenía el foco, pasa al botón que los devuelve
    if (held?.matches(':disabled') || !held?.getClientRects().length) freezeBtn.focus({ preventScroll: true });
  }
});

// --- Tamaño de lienzos -------------------------------------------------------
function fitCanvases(): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  // en el teléfono en horizontal la imagen baja de 240 px: un mínimo mayor que el hueco la deformaría
  const w = Math.max(160, Math.floor(sectorWrap.clientWidth * dpr));
  const h = Math.max(120, Math.floor(sectorWrap.clientHeight * dpr));
  if (glCanvas.width !== w || glCanvas.height !== h) {
    glCanvas.width = w;
    glCanvas.height = h;
    overlay.width = w;
    overlay.height = h;
    pacer.hurry(); // el lienzo nuevo está en negro
  }
}
window.addEventListener('resize', fitCanvases);
new ResizeObserver(fitCanvases).observe(sectorWrap);

// --- Bucle principal ---------------------------------------------------------
let last = performance.now();
let frames = 0;
let fpsWindowStarted = last;
// los FPS del modo B del informe técnico (decisión 40): solo los cuadros que se dibujan de verdad
const bmodeRate = new BmodeFrameRate();
// con la pestaña oculta el navegador no da cuadros: al volver, el hueco no es un cuadro de varios segundos
document.addEventListener('visibilitychange', () => {
  if (document.hidden) bmodeRate.reset();
});
let lastStatus = 0;
// decisión 75: con la imagen a segundos por cuadro, una parte del tiempo es de la interfaz
const pacer = new FramePacer();
let lastImage = last;
const errorBudget = new ErrorBudget();
let loopDegraded = false;
const heartRate = new HeartRateDisplay();
let lastDisplayedAcquisition: Simulator['displayedAcquisition'] | null = null;

function frame(now: number, dt: number): void {
  const s = sim();
  input.tick(dt);
  // lus-sim (decisión 49): mientras se hornea el corazón la imagen espera y el horneado tiene la GPU para él (≈ 0,25 s con GPU);
  // con SwiftShader, los cuadros entre sus pasos lo alargaban tanto que en el CI los ganchos no llegaban en 120 s
  const baking = s.renderer.heartBaking;
  const live = !gpu.lost && !baking && !s.frozen;
  if (!live) pacer.idle();
  // decisión 75: en un descanso no avanzan ni la imagen ni el reloj del paciente, que va con ella; todo lo demás, sí
  const rest = live && !pacer.due(now);
  const sinceImage = rest ? 0 : now - lastImage;
  const elapsed = Math.min(0.25, sinceImage / 1000);
  if (!rest) {
    lastImage = now;
    s.advance(elapsed);
  }
  if (!gpu.lost && !baking && !rest) {
    // decisión 54: las columnas M intermedias que caben en lo que tarda el cuadro real
    s.render({ mline: mMode.prepare(s), mSubsteps: mSubstepBudget(elapsed) });
    // un cuadro del modo B solo si se dibujó (con la imagen congelada `render` no dibuja)
    if (s.frozen) bmodeRate.reset();
    else {
      bmodeRate.frame(now);
      pacer.drawn(now, sinceImage, webglFence(s.renderer.gl));
    }
    cine.tick();
    requestNavigator();
  }
  if (gpu.lost || baking) bmodeRate.reset();
  try {
    navigator3D?.sync();
  } catch (error) {
    navigatorFailed(error);
  }
  drawOverlay(overlay, s);
  mMode.draw(overlay, gpu.lost);
  review.sync(gpu.lost);
  const t = s.physiology.clock.t;
  const shown = s.displayed.bmode;
  const acquired = s.displayedAcquisition;
  if (s.frozen && acquired !== lastDisplayedAcquisition) syncControls();
  lastDisplayedAcquisition = acquired;
  const h = hudText({
    patientLabel,
    frozen: s.frozen,
    heartRateBpm: s.frozen ? 60 / acquired.sample.rr : heartRate.update(acquired.sample.rr, elapsed),
    atrialFibrillation: s.patient.rhythm === 'atrial-fibrillation',
    transducerMHz: s.transducer.f0B / 1e6,
    depthMm: shown.depthMm,
    gainDb: shown.gainDb,
    compound: compoundActive(shown, { enabled: false }), // sin color: la composición se forma si está encendida
    harmonic: shown.harmonic,
  });
  renderLines(hud.tl, h.topLeft);
  renderLines(hud.tr, h.topRight);
  if (!rest) frames++;
  if (now - lastStatus > 250) {
    lastStatus = now;
    // Telemetría en tiempo real: limitar dt para el motor no debe esconder pausas de la interfaz.
    if (frames) {
      lastFps = (frames * 1000) / Math.max(1, now - fpsWindowStarted);
      frames = 0;
      fpsWindowStarted = now;
    }
    // con la imagen congelada no se forman cuadros: el bucle sigue (HUD, cine), pero sus fps no son los de la imagen
    status.textContent = `${s.frozen ? 'congelada' : `${lastFps.toFixed(0)} fps`} · t ${t.toFixed(1)} s`;
    syncControls(); // la pose cambia con el ratón; el equipo avisa por su cuenta
    railView?.sync();
  }
}

function loop(now: number): void {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  try {
    frame(now, dt);
    if (loopDegraded) {
      loopDegraded = false; // se recuperó: el aviso de error persistente ya no aplica
      if (!gpu.lost) banner.hide();
    }
  } catch (e) {
    errorLog.report(e instanceof NonFiniteStateError ? 'fisiología' : 'bucle', e);
    if (errorBudget.fail(now)) {
      // Error persistente: avisar y reintentar a 1 Hz en vez de detener la aplicación para siempre
      loopDegraded = true;
      banner.show(`Error persistente en el bucle (se reintenta cada segundo): ${errorMessage(e)}`);
      setTimeout(() => requestAnimationFrame(loop), 1000);
      return;
    }
  }
  requestAnimationFrame(loop);
}
fitCanvases();
requestAnimationFrame(loop);
