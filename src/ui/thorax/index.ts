import {
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import type { AnatomyScene } from '../../anatomy/scene';
import { locateProbe, locationParts, nearestZone, offsetText, zoneAt } from '../../app/probeLocation';
import type { Simulator } from '../../app/simulator';
import type { ZoneGuide } from '../../app/zoneGuide';
import { clamp } from '../../core/vec3';
import { protocolById } from '../../lus/protocols';
import { probeContact } from '../../probe/contact';
import type { PatientPosition, ProbePose, Transducer } from '../../probe/probe';
import {
  clavicleMesh,
  nudgePose,
  patientToView,
  probeViewAxes,
  ribMesh,
  scapulaMesh,
  sectorMesh,
  VIEW_TARGET_Y,
  viewHalfHeight,
  type MeshData,
} from './geometry';
import { bindThoraxInput } from './input';
import { HumanTorso } from './humanTorso';
import { ConvexProbe } from './convexProbe';
import { windowCenter, windowLabel } from './windowLabel';
import { ZoneOverlay } from './zones';

export interface ThoraxNavigatorOptions {
  getSim: () => Simulator;
  setPose: (pose: ProbePose) => void;
  setPosition: (position: PatientPosition) => void;
  /** El protocolo y el avance del examen, para dibujar sus zonas (decisión 56). */
  guide: ZoneGuide;
  onError: (error: unknown) => void;
}

/** Vista optativa de adquisición: contexto propio, sin reloj, sin lecturas GPU y sin modificar anatomía.
 * sync() se llama desde el bucle existente; un paciente quieto no provoca redibujos continuos del visor.
 */
export function createThoraxNavigator(host: HTMLElement, options: ThoraxNavigatorOptions): { sync(): void; dispose(): void } {
  const root = document.createElement('div');
  root.className = 'thorax-root';
  const toolbar = document.createElement('div');
  toolbar.className = 'thorax-toolbar';
  const views = document.createElement('div');
  views.className = 'thorax-views';
  views.setAttribute('role', 'group');
  views.setAttribute('aria-label', 'Vistas del tórax');
  const position = document.createElement('div');
  position.className = 'thorax-position';
  position.setAttribute('role', 'group');
  position.setAttribute('aria-label', 'Posición del paciente');
  const viewport = document.createElement('div');
  viewport.className = 'thorax-viewport';
  const canvas = document.createElement('canvas');
  canvas.className = 'thorax-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Tórax y posición de la sonda. Los controles bajo el modelo permiten moverla sin arrastrar.');
  const zoneTags = document.createElement('div');
  zoneTags.className = 'thorax-zone-tags';
  zoneTags.setAttribute('aria-hidden', 'true');
  viewport.append(canvas, zoneTags);
  // dónde está la sonda (decisión 56): la zona, lo que la sitúa y cómo está la ventana
  const caption = document.createElement('div');
  caption.className = 'thorax-caption';
  const [place, toward, detail, aim] = ['strong', 'span', 'span', 'span'].map((tag) => caption.appendChild(document.createElement(tag)));
  toward.className = 'thorax-target';
  aim.className = 'thorax-window';
  const say = (main: string, second = '', third = '', target = '') => {
    place.textContent = main;
    toward.textContent = target;
    toward.hidden = !target;
    detail.textContent = second;
    aim.textContent = third;
  };
  const tools = document.createElement('div');
  tools.className = 'thorax-tools';
  const fine = document.createElement('details');
  fine.className = 'thorax-fine';
  const summary = document.createElement('summary');
  summary.textContent = 'Mover sin arrastrar';
  fine.append(summary);
  const steps = document.createElement('div');
  steps.className = 'thorax-steps';
  fine.append(steps);
  const help = document.createElement('p');
  help.className = 'thorax-help';
  help.textContent = moveHelp();
  const modes = document.createElement('div');
  modes.className = 'thorax-modes';
  modes.append(position, toolbar);
  root.append(modes, views, viewport, caption, tools, fine, help);

  // Si falla WebGL no se deja un panel parcial; la raíz conserva su alternativa de navegación.
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  host.append(root);
  renderer.setClearColor(0x0c151e, 1);
  const scene = new Scene();
  const camera = new OrthographicCamera(-0.25, 0.25, 0.3, -0.3, 0.01, 3);
  const anatomy = new Group();
  const ribs = new Group();
  let human: HumanTorso | null = null;
  let instrument: ConvexProbe | null = null;
  let referenceTransducer: Transducer | null = null;
  let poseState = '';
  let planeState = '';
  let renders = 0;
  scene.add(anatomy, ribs, new HemisphereLight(0xe1edf0, 0x324252, 2));
  const key = new DirectionalLight(0xffefe1, 2.5);
  key.position.set(-0.7, 1, 0.8);
  scene.add(key);
  const skinMaterial = new MeshStandardMaterial({ color: 0xb4a795, roughness: 0.83, metalness: 0 });
  const ribMaterial = new MeshStandardMaterial({ color: 0xe0dfcf, roughness: 0.95, side: DoubleSide });
  // lus-sim (decisión 33): la clavícula y la escápula, de otro tono que las costillas (la escápula se ve casi de canto y se
  // confundía con ellas)
  const girdleMaterial = new MeshStandardMaterial({ color: 0xd3a86a, roughness: 0.9, side: DoubleSide });
  const contextMaterial = skinMaterial.clone();
  const planeMaterial = new MeshBasicMaterial({
    color: 0x3fb6a8,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    depthTest: false,
    side: DoubleSide,
  });
  const sector = new Mesh(new BufferGeometry(), planeMaterial);
  sector.renderOrder = 3;
  sector.visible = false;
  scene.add(sector);
  const zones = new ZoneOverlay(zoneTags);
  scene.add(zones.root);
  let zonesState = '';
  let zonesProtocol = '';
  let shownTarget: string | null = null;
  /** La ventana se lee al soltar o al parar: recorrer el haz cuesta 1–3 ms, y arrastrando cambia en cada cuadro. */
  let windowText = '';
  let windowDue = 0;
  const raycaster = new Raycaster();
  let referenceScene: AnatomyScene | null = null;
  let mode: 'move' | 'orient' = 'move';
  let azimuth = Math.PI / 2 + 0.55;
  let elevation = 0.1;
  let width = 0;
  let height = 0;
  let sizedWidth = 0;
  let sizedHeight = 0;
  let dpr = 0;
  let dirty = true;
  let disposed = false;
  let lost = false;
  let lastState = '';
  let unavailable = false;
  // la postura (decisión 33) y la pose con que se escribió el aviso de «zona no explorable»: si cambian, ya no vale
  let unavailableFor = '';
  const placeOf = ({ patient, pose: p }: Simulator) => [patient.position, p.phi, p.z, p.yaw, p.rock, p.tilt].join('|');
  const poseButtons: HTMLButtonElement[] = [];
  const abort = new AbortController();
  const button = (parent: HTMLElement, text: string, action: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.addEventListener('click', action, { signal: abort.signal });
    parent.append(b);
    return b;
  };
  const moveButton = button(toolbar, 'Mover', () => setMode('move'));
  moveButton.dataset.mode = 'move';
  const orientButton = button(toolbar, 'Orientar', () => setMode('orient'));
  orientButton.dataset.mode = 'orient';
  // lus-sim (decisión 33): la ayuda dice la posición del paciente (sentado, la sonda llega a la espalda)
  function moveHelp(): string {
    const sitting = (options.getSim().patient.position ?? 'supine') === 'sitting';
    return sitting
      ? 'Arrastra la sonda, también por la espalda. Para girar el tórax, arrastra el fondo o usa Alt. Paciente sentado.'
      : 'Arrastra la sonda. Para girar el tórax, arrastra el fondo o usa Alt. Para explorar el dorso, elige Sentado sobre el modelo.';
  }
  function setMode(next: 'move' | 'orient'): void {
    mode = next;
    moveButton.setAttribute('aria-pressed', String(mode === 'move'));
    orientButton.setAttribute('aria-pressed', String(mode === 'orient'));
    canvas.dataset.mode = mode;
    help.textContent =
      mode === 'move'
        ? moveHelp()
        : 'Arrastra para bascular e inclinar; la rueda gira el marcador. En pantalla táctil, usa Girar − / Girar +.';
  }
  setMode('move');
  function updateCamera(): void {
    const radius = 0.9 * Math.cos(elevation);
    camera.position.set(radius * Math.cos(azimuth), VIEW_TARGET_Y + 0.9 * Math.sin(elevation), radius * Math.sin(azimuth));
    camera.lookAt(0, VIEW_TARGET_Y, 0);
    camera.updateMatrixWorld();
    dirty = true;
  }
  const chooseView = (angle: number, height = 0.1) => {
    azimuth = angle;
    elevation = height;
    updateCamera();
  };
  button(views, 'Anterior', () => chooseView(Math.PI / 2));
  button(views, 'Lateral D', () => chooseView(Math.PI)).title = 'Lateral derecho del paciente';
  button(views, 'Lateral I', () => chooseView(0)).title = 'Lateral izquierdo del paciente';
  button(views, 'Posterior', () => chooseView(-Math.PI / 2)).title = 'Ver el dorso; para explorarlo, elige Sentado';
  button(views, 'Supraclavicular', () => chooseView(Math.PI / 2, 0.65)).title =
    'Vista superior de las clavículas; gira la cámara sin mover la sonda';
  const positionButtons = (['supine', 'sitting'] as const).map((value) => {
    const b = button(position, value === 'supine' ? 'Supino' : 'Sentado', () => {
      if (!options.getSim().frozen) options.setPosition(value);
    });
    b.title = value === 'supine' ? 'Paciente tumbado: acceso anterior y lateral' : 'Paciente sentado: acceso también al dorso';
    poseButtons.push(b);
    return { b, value };
  });
  const centerButton = button(viewport, '⟲', () => chooseView(Math.PI / 2 + 0.55));
  centerButton.setAttribute('aria-label', 'Centrar modelo');
  centerButton.title = 'Centrar modelo';
  centerButton.className = 'thorax-center';
  const ribButton = button(tools, 'Huesos', () => {
    if (!ribs.children.length) buildRibs(options.getSim().scene);
    ribs.visible = !ribs.visible;
    skinMaterial.transparent = ribs.visible;
    skinMaterial.opacity = ribs.visible ? 0.23 : 1;
    skinMaterial.needsUpdate = true;
    ribButton.setAttribute('aria-pressed', String(ribs.visible));
    dirty = true;
  });
  ribs.visible = false;
  ribButton.setAttribute('aria-pressed', 'false');
  ribButton.title = 'Guía ósea del modelo en reposo (costillas, clavículas y escápulas), sin deformación por la sonda';
  const zoneButton = button(tools, 'Zonas', () => {
    zones.root.visible = !zones.root.visible;
    zoneButton.setAttribute('aria-pressed', String(zones.root.visible));
    dirty = true;
  });
  zoneButton.setAttribute('aria-pressed', 'true');
  zoneButton.title = 'Las zonas del protocolo sobre la piel';
  const planeButton = button(tools, 'Plano', () => {
    sector.visible = !sector.visible;
    planeButton.setAttribute('aria-pressed', String(sector.visible));
    dirty = true;
  });
  planeButton.setAttribute('aria-pressed', 'false');
  const nudge = (around: number, cranial: number, yaw = 0) => {
    const sim = options.getSim();
    if (!sim.frozen) options.setPose(nudgePose(sim.pose, sim.scene.torso, around, cranial, yaw, sim.patient.position ?? 'supine'));
  };
  for (const [label, around, cranial, yaw] of [
    ['Craneal', 0, 5, 0],
    ['Caudal', 0, -5, 0],
    ['Hacia la derecha', 5, 0, 0],
    ['Hacia la izquierda', -5, 0, 0],
    ['Girar −', 0, 0, -Math.PI / 36],
    ['Girar +', 0, 0, Math.PI / 36],
  ] as const)
    poseButtons.push(button(steps, label, () => nudge(around, cranial, yaw)));
  const fineNote = document.createElement('p');
  fineNote.textContent = 'Basculación, inclinación y contacto: Ajustes → Sonda.';
  fine.append(fineNote);

  function replaceGeometry(geometry: BufferGeometry, data: MeshData): void {
    geometry.setAttribute('position', new Float32BufferAttribute(data.positions, 3));
    geometry.setIndex(data.indices);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
  function clearGeometry(group: Group): void {
    group.traverse((object) => {
      if (object instanceof Mesh && object.geometry instanceof BufferGeometry) object.geometry.dispose();
    });
    group.clear();
  }
  function buildRibs(model: AnatomyScene): void {
    const add = (data: MeshData, material = ribMaterial) => {
      const g = new BufferGeometry();
      replaceGeometry(g, data);
      ribs.add(new Mesh(g, material));
    };
    for (let i = 0; i < model.ribs.length; i++) add(ribMesh(model, i));
    // lus-sim (decisión 33): las clavículas y las escápulas del modelo, con las costillas
    for (const side of [-1, 1] as const) {
      add(clavicleMesh(model, side), girdleMaterial);
      add(scapulaMesh(model, side), girdleMaterial);
    }
  }
  function buildAnatomy(model: AnatomyScene): void {
    human?.dispose();
    anatomy.clear();
    clearGeometry(ribs);
    referenceScene = model;
    human = new HumanTorso(model, skinMaterial, contextMaterial);
    anatomy.add(human.root);
    if (ribs.visible) buildRibs(model);
    zonesProtocol = '';
    lastState = '';
    poseState = '';
    planeState = '';
    dirty = true;
  }
  function buildProbe(tr: Transducer): void {
    if (instrument) {
      scene.remove(instrument.root, instrument.cable);
      instrument.dispose();
    }
    instrument = new ConvexProbe(tr);
    referenceTransducer = tr;
    scene.add(instrument.root, instrument.cable);
    poseState = '';
    planeState = '';
    lastState = '';
    dirty = true;
  }

  /** Las zonas del protocolo y su estado; solo redibuja si algo cambió. */
  function paintZones(model: AnatomyScene, pose: ProbePose): void {
    const protocol = protocolById(options.guide.protocol);
    if (protocol.id !== zonesProtocol) {
      zones.build(model, protocol);
      zonesProtocol = protocol.id;
      zonesState = '';
    }
    const active = zoneAt(model, protocol, pose)?.id ?? null;
    const next = `${active}|${options.guide.version}`;
    if (next === zonesState) return;
    zonesState = next;
    const { target, done } = options.guide;
    zones.paint({ active, target, done });
    // una zona recién propuesta se enseña girando la cámara; la sonda no se mueve (decisión 47)
    if (target !== shownTarget) {
      shownTarget = target;
      const phi = zones.phiOf(target);
      if (phi !== null) chooseView(phi);
    }
    dirty = true;
  }
  /** Dónde está la sonda del cuadro mostrado, en el pie. */
  function describe(sim: Simulator): void {
    const { pose, position: shown, sample } = sim.displayedAcquisition;
    const sitting = shown === 'sitting';
    if (unavailable) {
      say(
        sitting
          ? 'Zona no explorable: cuello, brazos o fuera del alcance del modelo.'
          : 'Zona no explorable en supino: elige Sentado sobre el modelo para explorar el dorso.',
      );
      return;
    }
    const protocol = protocolById(options.guide.protocol);
    const zone = zoneAt(sim.scene, protocol, pose);
    const parts = locationParts(locateProbe(sim.scene, pose));
    const target = protocol.zones.find((z) => z.id === options.guide.target);
    const toTarget = target && target !== zone ? nearestZone(sim.scene, { ...protocol, zones: [target] }, pose) : null;
    say(
      zone ? zone.label : parts.region,
      [
        parts.place,
        sitting ? 'sentado' : 'supino',
        ...(sim.frozen ? [`cuadro congelado ${sample.t.toFixed(1)} s`] : []),
        ...(ribs.visible ? ['huesos en reposo'] : []),
      ].join(' · '),
      windowText,
      !target
        ? ''
        : target === zone
          ? 'Ya estás en la zona que sigue: busca la pleura y mide'
          : `Hacia ${target.label}: ${toTarget ? offsetText(toTarget) : `en el lado ${target.side === 'right' ? 'derecho' : 'izquierdo'}`}`,
    );
  }

  const unbindInput = bindThoraxInput(canvas, {
    getPose: () => options.getSim().pose,
    getTorso: () => options.getSim().scene.torso,
    getPosition: () => options.getSim().patient.position ?? 'supine',
    setPose: (p) => {
      unavailable = false;
      options.setPose(p);
    },
    frozen: () => options.getSim().frozen,
    mode: () => mode,
    pick: (x, y, dragging) => {
      if (!human || !instrument) return null;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      scene.updateMatrixWorld(true);
      raycaster.setFromCamera(new Vector2(((x - rect.left) / rect.width) * 2 - 1, 1 - ((y - rect.top) / rect.height) * 2), camera);
      return dragging ? human.dragPoint(raycaster) : human.pick(raycaster, instrument.root.children);
    },
    contact: () => {
      const rect = canvas.getBoundingClientRect();
      const p = human?.contactPoint();
      if (!p || !rect.width || !rect.height) return null;
      const world = new Vector3(...patientToView(p.point));
      // de espaldas a la cámara el tronco lo tapa: no hay punto visible que conservar bajo el cursor. Si la mira, se ve siempre: la
      // piel sin hundir es convexa
      if (camera.getWorldDirection(new Vector3()).dot(new Vector3(...patientToView(p.normal))) >= 0) return null;
      const s = world.project(camera);
      return [rect.left + ((s.x + 1) / 2) * rect.width, rect.top + ((1 - s.y) / 2) * rect.height];
    },
    orbit: (dx, dy) => {
      azimuth -= dx * 0.008;
      elevation = clamp(elevation + dy * 0.006, -0.65, 0.65);
      updateCamera();
    },
    unavailable: () => {
      unavailable = true;
      unavailableFor = placeOf(options.getSim());
      dirty = true;
    },
  });
  const resize = () => {
    width = viewport.clientWidth;
    height = viewport.clientHeight;
    dirty = true;
  };
  const observer = new ResizeObserver(resize);
  observer.observe(viewport);
  canvas.addEventListener(
    'webglcontextlost',
    (event) => {
      event.preventDefault();
      unbindInput.cancel();
      lost = true;
      host.dataset.ready = 'lost';
      say('Navegador 3D temporalmente no disponible. La imagen ecográfica continúa.');
      options.onError(new Error('Se perdió el contexto WebGL del navegador del tórax'));
    },
    { signal: abort.signal },
  );
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      lost = false;
      dirty = true;
      sizedWidth = 0;
      sizedHeight = 0;
      dpr = 0;
      lastState = '';
      resize();
    },
    { signal: abort.signal },
  );
  updateCamera();
  resize();

  return {
    sync(): void {
      if (disposed || lost || document.hidden || width <= 0 || height <= 0 || !canvas.getClientRects().length) return;
      try {
        const sim = options.getSim();
        if (sim.scene !== referenceScene) buildAnatomy(sim.scene);
        if (sim.transducer !== referenceTransducer) buildProbe(sim.transducer);
        const acquisition = sim.displayedAcquisition;
        const { pose } = acquisition;
        // el marco de la pose, sin lo que la mano del operador movió la sonda (decisión 39: décimas de milímetro que cambian en
        // cada cuadro): un paciente quieto con la sonda quieta no redibuja el navegador
        const frame = human!.update(acquisition, sim.transducer);
        const depth = sim.displayed.bmode.depthMm;
        const state = [
          pose.phi,
          pose.z,
          pose.lift,
          pose.yaw,
          pose.rock,
          pose.tilt,
          ...frame.face,
          ...frame.axial,
          ...frame.lateral,
          depth,
          sim.frozen,
          sim.frozen ? acquisition.sample.t : 0,
          // (decisión 33) la posición del cuadro (el pie) y la de ahora (la ayuda)
          acquisition.position,
          sim.patient.position ?? 'supine',
          sim.patient.respiratoryPattern,
        ].join('|');
        // el aviso es del intento de ahora: se quita al mover la sonda por otra vía, al cambiar de postura y al congelar
        if (unavailable && (sim.frozen || unavailableFor !== placeOf(sim))) unavailable = false;
        if (state !== lastState) {
          if (sim.frozen) unbindInput.cancel();
          lastState = state;
          const nextPose = [
            pose.phi,
            pose.z,
            pose.lift,
            pose.yaw,
            pose.rock,
            pose.tilt,
            ...frame.face,
            ...frame.axial,
            ...frame.lateral,
          ].join('|');
          if (nextPose !== poseState) {
            poseState = nextPose;
            const axes = probeViewAxes(frame);
            const probe = instrument!.root;
            probe.matrixAutoUpdate = false;
            probe.matrix.makeBasis(new Vector3(...axes.x), new Vector3(...axes.y), new Vector3(...axes.z));
            probe.matrix.setPosition(new Vector3(...patientToView(frame.face)));
            probe.matrixWorldNeedsUpdate = true;
            instrument!.updateCable(frame);
          }
          const nextPlane = `${nextPose}|${depth}`;
          if (nextPlane !== planeState) {
            planeState = nextPlane;
            replaceGeometry(sector.geometry, sectorMesh(frame, sim.transducer, depth));
          }
          // el texto anterior se queda, atenuado, hasta tener el nuevo: si la línea se vaciara, los botones de debajo saltarían
          aim.dataset.stale = 'true';
          windowDue = performance.now() + 150;
          for (const b of poseButtons) b.disabled = sim.frozen;
          for (const { b, value } of positionButtons) b.setAttribute('aria-pressed', String(acquisition.position === value));
          dirty = true;
        }
        paintZones(sim.scene, pose);
        if (windowDue && performance.now() >= windowDue) {
          windowDue = 0;
          const contact = probeContact(pose, sim.transducer, sim.scene.torso).contact;
          windowText = windowLabel(contact, windowCenter(sim), pose.yaw);
          delete aim.dataset.stale;
          describe(sim);
        }
        const nextDpr = Math.min(window.devicePixelRatio || 1, 1.5);
        if (nextDpr !== dpr) {
          dpr = nextDpr;
          renderer.setPixelRatio(dpr);
          dirty = true;
        }
        if (!dirty) return;
        if (width !== sizedWidth || height !== sizedHeight) {
          const aspect = width / height;
          const halfHeight = viewHalfHeight(aspect);
          camera.left = -halfHeight * aspect;
          camera.right = halfHeight * aspect;
          camera.top = halfHeight;
          camera.bottom = -halfHeight;
          camera.updateProjectionMatrix();
          renderer.setSize(width, height, false);
          sizedWidth = width;
          sizedHeight = height;
        }
        describe(sim);
        zones.place(camera, width, height);
        if (mode === 'move') help.textContent = moveHelp();
        renderer.render(scene, camera);
        renders++;
        // Observación de pruebas; no comandos ni un segundo estado editable.
        if (new URLSearchParams(location.search).has('e2e')) {
          Object.assign(host.dataset, {
            triangles: String(renderer.info.render.triangles),
            calls: String(renderer.info.render.calls),
            geometries: String(renderer.info.memory.geometries),
            renders: String(renders),
            bodyUpdates: String(human!.updates),
            cableUpdates: String(instrument!.updates),
            warpedVertices: String(human!.warpedVertices),
            frameFace: acquisition.frame.face.join(','),
            cameraPosition: camera.position.toArray().join(','),
          });
        }
        host.dataset.ready = 'true';
        dirty = false;
      } catch (error) {
        options.onError(error);
        lost = true;
        host.dataset.ready = 'error';
        say('Navegador 3D no disponible. Usa la imagen y Ajustes → Sonda.');
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      unbindInput();
      observer.disconnect();
      abort.abort();
      human?.dispose();
      anatomy.clear();
      clearGeometry(ribs);
      instrument?.dispose();
      zones.dispose();
      sector.geometry.dispose();
      for (const material of [skinMaterial, contextMaterial, ribMaterial, girdleMaterial, planeMaterial]) material.dispose();
      renderer.dispose();
      root.remove();
    },
  };
}
