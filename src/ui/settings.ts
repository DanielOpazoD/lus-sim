import { BASAL_WINDOWS } from '../app/basalWindows';
import { EQUIPMENT_LIMITS, type EquipmentCommand } from '../app/equipment';
import type { Simulator } from '../app/simulator';
import type { Store } from '../app/store';
import type { RespiratoryPattern } from '../physiology/patientState';
import { LIFT_LIMITS_MM, type PatientPosition, type ProbePose } from '../probe/probe';
import { button, ControlSet, controlId, el, segmented, slider, toggle } from './controls';
import { formatDb, formatDepthMm, formatNumber } from './format';
import { Sheet } from './sheet';
import './sheets.css';

export interface SettingsActions {
  setPose: (pose: ProbePose) => void;
  /** (Decisión 33) Sentar o tumbar al paciente. */
  setPosition: (position: PatientPosition) => void;
  resetPatient: () => void;
  /** Los mandos de quien enseña, en su cajón. */
  openTeacher: () => void;
  resume: () => void;
}

const DEG = Math.PI / 180;
const degrees = (v: number): string => `${formatNumber(v, 0)}°`;

/**
 * Ajustes (decisión 59): lo que quien aprende usa para mejorar una ventana, en tres grupos (paciente, sonda, imagen); lo demás del
 * equipo, plegado en «Avanzado». Con la imagen congelada muestran los del cuadro elegido y no se tocan. Chunk diferido: se pide al
 * abrirlos.
 */
export class Settings {
  readonly sheet: Sheet;
  private readonly controls = new ControlSet();
  private readonly locked = el('div', 'callout lock');

  constructor(
    private readonly trigger: HTMLElement,
    private readonly getSim: () => Simulator,
    private readonly store: Store,
    private readonly dispatch: (cmd: EquipmentCommand) => void,
    private readonly actions: SettingsActions,
  ) {
    this.sheet = new Sheet({ id: 'acquisition-settings', title: 'Ajustes', place: 'side', trigger });
    const { body } = this.sheet;
    this.locked.append(el('p', '', 'Imagen congelada: son los ajustes de este cuadro.'));
    button(this.locked, 'Reanudar', actions.resume);
    body.append(this.locked);
    const basal = this.group('Ventanas basales');
    const pair = el('div', 'pair basal');
    for (const { label, pose, depthMm } of BASAL_WINDOWS) {
      button(pair, label, () => {
        if (store.get().frozen) return;
        actions.setPose({ ...pose });
        dispatch({ type: 'bmode', patch: { depthMm } });
        this.sheet.close();
      });
    }
    basal.append(
      pair,
      el(
        'p',
        'hint',
        'Para la oblicua izquierda, seleccione apnea inspiratoria en decúbito supino. Ajuste la inclinación para evitar la sombra costal.',
      ),
    );
    this.patient(this.group('Paciente'));
    this.probe(this.group('Sonda'));
    this.image(this.group('Imagen'));
    this.advanced();
    const teacher = button(body, '', actions.openTeacher, 'nav-row');
    teacher.append(el('span', '', 'Docente'), el('small', '', 'Presión de llenado, protocolos y verdad del modelo'));
    teacher.setAttribute('aria-haspopup', 'dialog');
    store.subscribe((st, prev) => {
      if (st.frozen !== prev.frozen) this.syncLock();
    });
    this.syncLock();
  }

  /** Relee los valores vigentes (la pose cambia con el ratón; el equipo, con el teclado). */
  sync(): void {
    if (this.sheet.isOpen) this.controls.sync();
  }

  open(): void {
    this.sheet.toggle(this.trigger);
    this.sync();
  }

  private syncLock(): void {
    const { frozen } = this.store.get();
    const { body } = this.sheet;
    const held = body.contains(document.activeElement);
    // «Reanudar» se va con el aviso: el foco se queda en el cajón
    if (!frozen && this.locked.contains(document.activeElement)) this.sheet.focus();
    this.locked.hidden = !frozen;
    for (const g of body.querySelectorAll<HTMLFieldSetElement>('fieldset')) g.disabled = frozen;
    // el control enfocado acaba de apagarse: el foco no se pierde. El navegador se lo quita en el acto o en el cuadro siguiente (Linux), y
    // entonces ya no lo tendría nadie
    const now = document.activeElement;
    if (held && (now === document.body || now?.matches(':disabled'))) this.locked.querySelector('button')!.focus();
    this.controls.sync();
  }

  private group(title: string, parent: HTMLElement = this.sheet.body): HTMLElement {
    const g = el('fieldset', 'group');
    g.append(el('legend', '', title));
    parent.append(g);
    return g;
  }

  /** Congelada, lo del cuadro mostrado. */
  private shown<T>(frozen: (a: Simulator['displayedAcquisition']) => T, live: (s: Simulator) => T): T {
    const s = this.getSim();
    return this.store.get().frozen ? frozen(s.displayedAcquisition) : live(s);
  }

  private patient(g: HTMLElement): void {
    const { controls, actions, getSim } = this;
    controls.track(
      segmented<PatientPosition>(
        g,
        'Posición del paciente',
        [
          ['supine', 'Supino'],
          ['sitting', 'Sentado'],
        ],
        () =>
          this.shown(
            (a) => a.position,
            (s) => s.patient.position ?? 'supine',
          ),
        (v) => actions.setPosition(v),
      ),
    );
    g.append(el('p', 'hint', 'La región posterior se explora con el paciente sentado.'));
    const breath = segmented<RespiratoryPattern>(
      g,
      'Respiración',
      [
        ['quiet', 'Normal'],
        ['deep', 'Profunda'],
        ['apnea-expiratory', 'Apnea espiratoria'],
        ['apnea-inspiratory', 'Apnea inspiratoria'],
      ],
      () =>
        this.shown(
          (a) => a.respiratoryPattern,
          (s) => s.patient.respiratoryPattern,
        ),
      (v) => (getSim().patient.respiratoryPattern = v),
    );
    breath.el.classList.add('two');
    controls.track(breath);
    button(g, 'Restablecer paciente', actions.resetPatient);
    g.append(el('p', 'hint', 'Vuelve al estado inicial del caso y borra las medidas. La sonda y la imagen no cambian.'));
  }

  private probe(g: HTMLElement): void {
    const pose = () =>
      this.shown(
        (a) => a.pose,
        (s) => s.pose,
      );
    const move = (patch: Partial<ProbePose>) => this.actions.setPose({ ...this.getSim().pose, ...patch });
    const angle = (label: string, key: 'yaw' | 'rock' | 'tilt', reach: number) =>
      this.controls.track(
        slider(g, {
          label,
          min: -reach,
          max: reach,
          step: 1,
          get: () => Math.round(pose()[key] / DEG),
          set: (v) => move({ [key]: v * DEG }),
          format: degrees,
        }),
      );
    angle('Rotar', 'yaw', 180);
    angle('Bascular', 'rock', 40);
    angle('Inclinar', 'tilt', 40);
    this.controls.track(
      slider(g, {
        label: 'Presión',
        min: -LIFT_LIMITS_MM.max,
        max: -LIFT_LIMITS_MM.min,
        step: 0.5,
        get: () => -pose().lift,
        set: (v) => move({ lift: -v }),
        format: (v) => (v === 0 ? 'Apoyada' : `${v < 0 ? 'Separada' : 'Presiona'} ${formatNumber(Math.abs(v), 1)} mm`),
      }),
    );
    button(g, 'Enderezar la sonda', () => move({ yaw: 0, rock: 0, tilt: 0, lift: 0 }));
  }

  private image(g: HTMLElement): void {
    const { controls, dispatch, getSim } = this;
    const shown = () => getSim().displayed.bmode;
    controls.track(
      slider(g, {
        label: 'Foco',
        min: EQUIPMENT_LIMITS.focusMm.min,
        max: () => shown().depthMm,
        step: 1,
        get: () => shown().focusMm,
        set: (v) => dispatch({ type: 'bmode', patch: { focusMm: v } }),
        format: formatDepthMm,
      }),
    );
    controls.track(
      slider(g, {
        label: 'Rango dinámico',
        ...EQUIPMENT_LIMITS.dynamicRangeDb,
        step: 2,
        get: () => shown().dynamicRangeDb,
        set: (v) => dispatch({ type: 'bmode', patch: { dynamicRangeDb: v } }),
        format: formatDb,
      }),
    );
    controls.track(
      toggle(
        g,
        'Armónicos',
        'Reduce los artefactos del campo proximal',
        () => shown().harmonic,
        (enabled) => dispatch({ type: 'harmonic', enabled }),
      ),
    );
    controls.track(
      toggle(
        g,
        'Composición',
        'Reduce el moteado y atenúa las sombras acústicas',
        () => shown().compound,
        (enabled) => dispatch({ type: 'compound', enabled }),
      ),
    );
  }

  private advanced(): void {
    const { controls, dispatch, getSim } = this;
    const shown = () => getSim().displayed.bmode;
    const more = el('details', 'more');
    more.append(el('summary', '', 'Avanzado'));
    this.sheet.body.append(more);
    const g = this.group('Ganancia por profundidad (TGC)', more);
    const bank = el('div', 'tgc');
    g.append(bank);
    for (let band = 0; band < 8; band++) {
      const input = el('input');
      input.type = 'range';
      input.id = controlId(`tgc-${band + 1}`);
      input.min = String(EQUIPMENT_LIMITS.tgcDb.min);
      input.max = String(EQUIPMENT_LIMITS.tgcDb.max);
      input.step = '1';
      input.setAttribute(
        'aria-label',
        `TGC, banda ${band + 1} de 8${band === 0 ? ', la más superficial' : band === 7 ? ', la más profunda' : ''}`,
      );
      input.addEventListener('input', () => dispatch({ type: 'tgc', band, db: Number(input.value) }));
      bank.append(input);
      controls.track({
        sync: () => {
          const v = shown().tgcDb[band];
          input.value = String(v);
          input.setAttribute('aria-valuetext', formatDb(v));
        },
      });
    }
    const ends = el('div', 'ends');
    ends.append(el('span', '', 'Superficie'), el('span', '', 'Fondo'));
    g.append(ends);
    controls.track(
      slider(g, {
        label: 'Persistencia',
        ...EQUIPMENT_LIMITS.persistence,
        step: 0.05,
        get: () => shown().persistence,
        set: (v) => dispatch({ type: 'bmode', patch: { persistence: v } }),
        format: (v) => formatNumber(v, 2),
      }),
    );
    g.append(el('p', 'hint', 'Promedia cuadros: reduce el moteado, pero puede enmascarar un deslizamiento sutil.'));
  }
}
