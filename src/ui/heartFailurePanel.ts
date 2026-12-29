import { errorLog, errorMessage } from '../app/errorLog';
import { lineLabel } from '../app/probeLocation';
import type { Exam } from '../app/exam';
import {
  PROTOCOLS,
  protocolSites,
  siteKey,
  protocolSiteCount,
  type Protocol,
  type ProtocolResult,
  type Site,
  type SiteObservation,
} from '../lus/protocols';
import type { FillingControl, Phenotype } from '../physiology/hemodynamics';
import { button, ControlSet, controlId, el, segmented, setText, slider } from './controls';
import { formatNumber } from './format';
import { NO_IMAGE } from './readingCard';
import { Sheet } from './sheet';

/**
 * El cajón «Docente» (decisiones 52, 58 y 59; `docs/HEART_FAILURE.md` §7): el mando hemodinámico, la cinética del agua
 * y el mapa del protocolo con lo medido sobre la señal. Nada de lo que muestra se elige por el caso: el mando cambia el agua y la
 * aireación del paciente; las cifras son las del detector de líneas B sobre la imagen formada, en el sitio que el alumno adquirió o
 * en la pose ideal de cada sitio («Verdad del modelo», que mueve la sonda y la devuelve).
 */
type Control = 'pressure' | 'water';

const PHENOTYPE_LABEL: Record<Phenotype, string> = { hfpef: 'FE preservada', hfref: 'FE reducida', healthy: 'Sin IC' };
const LINE_ORDER = [
  'parasternal',
  'midclavicular',
  'anteriorAxillary',
  'midaxillary',
  'posteriorAxillary',
  'scapular',
  'paravertebral',
] as const;
const LINE_SHORT: Record<(typeof LINE_ORDER)[number], string> = {
  parasternal: 'PE',
  midclavicular: 'MC',
  anteriorAxillary: 'AA',
  midaxillary: 'AM',
  posteriorAxillary: 'AP',
  scapular: 'ES',
  paravertebral: 'PV',
};

/* Una zona no evaluable queda fuera del subtotal. Los sitios ilegibles que pueden cambiar una zona
 * ya se indican como parciales y se conserva la cota inferior. */
export function formatTotal(p: Protocol, r: ProtocolResult | null, ungraded = 0): string {
  if (r === null) return '—';
  if (!r.evaluable.right && !r.evaluable.left) {
    const pending = r.zones.filter((z) => z.value === null).length;
    if (ungraded) {
      const missing = pending - ungraded;
      return `${r.zones.length - missing} sin grado${missing ? ` · ${missing} sin medir` : ''}`;
    }
    if (pending === r.zones.length) return 'Sin medir';
    return pending ? `${r.zones.length - pending} NE · ${pending} sin medir` : 'No evaluable';
  }
  const excluded = r.zones.filter((z) => z.value === 'NE' && !z.partial).length;
  const n = r.partialZones;
  const state = n ? ` (parcial: ${n} zona${n > 1 ? 's' : ''} con un sitio ilegible)` : r.complete ? '' : ' (incompleto)';
  const value = `${n ? '≥ ' : ''}${r.total}${p.value === 'positive' ? ' zonas +' : ''}${state}`;
  if (excluded) return `Subtotal ${value} · ${excluded} NE`;
  return r.band ? `${value} · ${r.band}` : value;
}

/** Los lados sin zonas evaluables no acreditan un recuento de cero zonas positivas. */
export function formatSideCounts(r: ProtocolResult | null): string {
  if (!r) return '—';
  return (['right', 'left'] as const).map((side) => (r.evaluable[side] ? r.positive[side] : '—')).join(' / ');
}

/** Las banderas que salen de series de pacientes con insuficiencia cardiaca: en otro enfermo no dicen nada. */
const HEART_FAILURE_ONLY = new Set(['platz-ambulatorio-2016', 'imanishi-pcwp-2023', 'gargani-pronostico-2015', 'platz-alta-2019']);

/**
 * ¿Valen aquí los cortes de congestión? Solo si el docente ha puesto el mando de un corazón que falla. Contar líneas B no da la presión
 * de llenado de una neumonía ni de una fibrosis: Imanishi 2023 las excluyó.
 */
export const isHeartFailure = (input: { phenotype: Phenotype } | null): boolean => input !== null && input.phenotype !== 'healthy';

/** Las reglas del protocolo que se cumplen, con su fuente, y las que no valen en este enfermo. */
export function protocolNotes(
  p: Protocol,
  results: ReadonlyArray<readonly [who: string, r: ProtocolResult | null]>,
  failing: boolean,
): string[] {
  const only = (source: string) => HEART_FAILURE_ONLY.has(source);
  const met = results.flatMap(([who, r]) =>
    p.flags
      .filter((f) => r?.flags.includes(f.label) && (failing || !only(f.source)))
      .map((f) => `${who}${only(f.source) ? ', en la insuficiencia cardiaca' : ''}: ${f.label} [${f.source}]`),
  );
  if (results.some(([, r]) => r?.zones.some((z) => z.value === 'NE')))
    met.push('NE indica una zona no evaluable. La suma incluye solo las zonas con valor numérico.');
  const none = !failing && (p.bands.length > 0 || p.flags.some((f) => only(f.source)));
  return none
    ? [...met, 'Los cortes de congestión, presión y reingreso son de pacientes con insuficiencia cardiaca: aquí no se aplican.']
    : met;
}

/** Las zonas positivas por lado solo dicen algo en los esquemas de zonas, no en los 28 sitios ni en los 4 sitios de estrés. */
export const showsSideCounts = (p: Protocol): boolean => p.id !== 'blue28' && p.id !== 'stress4';

/** Color de una celda del mapa por su valor (0–10): del gris del fondo al acento, siempre con tinta oscura legible encima. */
function cellColor(v: number | null): string {
  if (v === null) return 'var(--soft)';
  return `color-mix(in srgb, var(--accent) ${Math.round(8 + 42 * Math.min(1, v / 10))}%, #fff)`;
}

/** Lo que muestran los mandos sin ninguno aplicado: una presión y un agua normales. */
const START = { pressure: 12, water: 7.4, phenotype: 'hfpef', rap: 6 } as const;

export interface TeacherOptions {
  exam: Exam;
  frozen: () => boolean;
  /** La GPU no está: sin imagen no hay nada que medir. */
  lost: () => boolean;
  /** Tras cambiar el agua o el protocolo se vuelven a pintar el examen y este cajón; con texto, lo que dice la tarjeta. */
  changed: (message: string, source: 'water' | 'protocol') => void;
  back: () => void;
  exportData: () => void;
}

export class HeartFailureControls {
  readonly sheet: Sheet;
  private kind: Control = 'pressure';
  private readonly value: Record<Control, number> = { pressure: START.pressure, water: START.water };
  private phenotype: Phenotype = START.phenotype;
  private rap: number = START.rap;
  private readonly controls = new ControlSet();
  private readonly exam: Exam;
  private readonly status = el('p', 'callout figures');
  private readonly hint = el('p', 'hint');
  private readonly map = el('div', 'map');
  private readonly totals = el('table', 'totals');
  private readonly flags = el('ul', 'flags');
  private readonly truth: HTMLButtonElement;
  private readonly data: HTMLButtonElement;

  constructor(private readonly options: TeacherOptions) {
    this.exam = options.exam;
    this.sheet = new Sheet({ id: 'teacher', title: 'Docente', place: 'side', back: { label: 'Volver a Ajustes', go: options.back } });
    const { body } = this.sheet;
    body.append(
      el('p', 'hint', 'Para quien enseña: cambia al paciente y enseña lo que mide el modelo. Puede adelantar la respuesta de un caso.'),
    );
    this.filling(this.group('Presión de llenado y agua pulmonar'));
    const protocol = this.group('Protocolo');
    this.protocol(protocol);
    this.truth = button(protocol, 'Medir la verdad del modelo', () => this.measureTruth());
    this.hint.setAttribute('role', 'status');
    protocol.append(this.hint, this.map, this.totals, this.flags);
    const data = this.group('Datos');
    this.data = button(data, 'Datos del cuadro congelado (JSON)', options.exportData);
    this.data.id = 'review-json';
    data.append(el('p', 'hint', 'Congela para guardar el cuadro B sin marcas, su escala y los ajustes.'));
  }

  private group(title: string): HTMLElement {
    const g = el('fieldset', 'group');
    g.append(el('legend', '', title));
    this.sheet.body.append(g);
    return g;
  }

  private filling(g: HTMLElement): void {
    const { controls } = this;
    controls.track(
      segmented<Control>(
        g,
        'Variable de mando',
        [
          ['pressure', 'Presión de llenado'],
          ['water', 'Agua pulmonar'],
        ],
        () => this.kind,
        (k) => {
          this.kind = k;
          this.syncKind();
        },
      ),
    );
    const pressure = el('div');
    const water = el('div');
    pressure.dataset.kind = 'pressure';
    water.dataset.kind = 'water';
    g.append(pressure, water);
    controls.track(
      slider(pressure, {
        label: 'PCWP',
        min: 0,
        max: 40,
        step: 0.5,
        get: () => this.value.pressure,
        set: (v) => (this.value.pressure = v),
        format: (v) => `${formatNumber(v, v % 1 ? 1 : 0)} mmHg`,
      }),
    );
    controls.track(
      slider(water, {
        label: 'EVLWI',
        min: 0,
        max: 30,
        step: 0.5,
        get: () => this.value.water,
        set: (v) => (this.value.water = v),
        format: (v) => `${formatNumber(v, 1)} mL/kg`,
      }),
    );
    controls.track(
      slider(g, { label: 'PAD', min: 0, max: 25, step: 1, get: () => this.rap, set: (v) => (this.rap = v), format: (v) => `${v} mmHg` }),
    );
    controls.track(
      segmented<Phenotype>(
        g,
        'Fenotipo',
        (Object.keys(PHENOTYPE_LABEL) as Phenotype[]).map((k) => [k, PHENOTYPE_LABEL[k]] as const),
        () => this.phenotype,
        (p) => (this.phenotype = p),
      ),
    );
    const changing = (act: () => void) => () => {
      const measured = this.exam.hasRecords;
      act();
      // lo medido era de otra agua, y la zona guarda su peor clip
      this.exam.clear();
      setText(this.hint, '');
      this.options.changed(measured ? 'El agua pulmonar cambió: se borraron las medidas.' : '', 'water');
    };
    const apply = (equilibrate: boolean) =>
      changing(() => this.exam.water.setInput({ control: this.control(), phenotype: this.phenotype, rapMmHg: this.rap }, equilibrate));
    const actions = el('div', 'pair');
    g.append(actions);
    button(actions, 'Aplicar', apply(false)).title = 'El agua cambia con su propia cinética';
    button(actions, 'Aplicar en equilibrio', apply(true)).title = 'El agua salta a su valor final';
    this.status.setAttribute('aria-live', 'off');
    g.append(this.status);
    const time = el('div', 'pair three-up');
    g.append(time);
    button(
      time,
      '+10 min',
      changing(() => this.exam.water.wait(10)),
    ).setAttribute('aria-label', 'Esperar 10 min');
    button(
      time,
      '+1 h',
      changing(() => this.exam.water.wait(60)),
    ).setAttribute('aria-label', 'Esperar 1 h');
    button(
      time,
      'Agua normal',
      changing(() => this.exam.water.reset()),
    );
    g.append(
      el('p', 'hint', 'El modelo trata PCWP, PAI y PD2VI como una sola presión. Las líneas B siguen al agua, no a la presión del momento.'),
    );
    this.syncKind();
  }

  private syncKind(): void {
    for (const e of this.sheet.body.querySelectorAll<HTMLElement>('[data-kind]')) e.hidden = e.dataset.kind !== this.kind;
  }

  private protocol(g: HTMLElement): void {
    const field = el('div', 'field');
    const label = el('label', '', 'Zonas que se miden');
    const select = el('select');
    select.id = controlId('protocolo');
    label.htmlFor = select.id;
    for (const p of PROTOCOLS) select.add(new Option(p.label, p.id));
    select.addEventListener('change', () => {
      this.exam.setProtocol(PROTOCOLS.find((p) => p.id === select.value)!.id);
      setText(this.hint, '');
      this.options.changed('', 'protocol');
    });
    field.append(label, select);
    g.append(field);
    this.controls.track({ sync: () => (select.value = this.exam.protocol.id) });
  }

  private control(): FillingControl {
    return this.kind === 'water' ? { kind: 'evlwi', mlKg: this.value.water } : { kind: 'pcwp', mmHg: this.value.pressure };
  }

  private measureTruth(): void {
    if (this.truth.hasAttribute('aria-busy')) return;
    if (this.options.lost()) return setText(this.hint, NO_IMAGE);
    if (this.options.frozen()) return setText(this.hint, 'La imagen está congelada: reanúdala para medir.');
    const current = this.exam.measurementGuard();
    this.truth.setAttribute('aria-busy', 'true');
    setText(this.hint, 'Midiendo cada sitio en su pose ideal…');
    window.setTimeout(() => {
      try {
        if (!current() || !this.sheet.isOpen) return setText(this.hint, '');
        if (this.options.lost()) return setText(this.hint, NO_IMAGE);
        if (this.options.frozen()) return setText(this.hint, 'La imagen está congelada: reanúdala para medir.');
        this.exam.measureTruth();
        setText(this.hint, 'La misma física y el mismo detector, en la pose ideal de cada sitio.');
      } catch (e) {
        errorLog.report('ui', e);
        setText(this.hint, `No se pudo medir: ${errorMessage(e)}`);
      } finally {
        this.truth.removeAttribute('aria-busy');
      }
      this.render();
    }, 30);
  }

  /** El mando muestra lo que el caso trae puesto; sin él, los valores de partida. */
  showInput(): void {
    const { input } = this.exam.water;
    this.kind = input?.control.kind === 'evlwi' ? 'water' : 'pressure';
    this.value.water = input?.control.kind === 'evlwi' ? input.control.mlKg : START.water;
    this.value.pressure = input && input.control.kind !== 'evlwi' ? input.control.mmHg : START.pressure;
    this.phenotype = input?.phenotype ?? START.phenotype;
    this.rap = input?.rapMmHg ?? START.rap;
    this.controls.sync();
    this.syncKind();
  }

  /** Cada segundo, con el agua en marcha. */
  tick(): void {
    if (!this.sheet.isOpen) return;
    this.data.disabled = !this.options.frozen();
    const { water } = this.exam;
    const e = water.evlwi();
    const ml = water.effusionMl();
    const lines = water.input
      ? [
          `EVLWI ${formatNumber(e.now, 1)} mL/kg · ${formatNumber(water.minutesSinceChange, 0)} min desde el cambio`,
          `En equilibrio, ${water.targetPosition === 'sitting' ? 'sentado' : 'en decúbito supino'}: ${formatNumber(e.steady, 1)} mL/kg`,
        ]
      : ['Agua pulmonar extravascular normal, sin mando aplicado'];
    if (ml && ml.rightMl + ml.leftMl >= 1)
      lines.push(`Derrame pleural: derecho ${formatNumber(ml.rightMl, 0)} mL, izquierdo ${formatNumber(ml.leftMl, 0)} mL`);
    setText(this.status, lines.join('\n'));
  }

  render(): void {
    this.tick();
    if (!this.sheet.isOpen) return;
    this.controls.sync();
    const p = this.exam.protocol;
    const student = this.exam.result();
    const truth = this.exam.truthResult();
    this.map.replaceChildren(this.drawMap(protocolSites(p)));
    this.totals.replaceChildren();
    const failing = isHeartFailure(this.exam.water.input);
    // las bandas gradúan la congestión: sin ella, solo la suma
    const ungraded = p.id === 'lus12' ? student.zones.filter((z) => z.value === null && this.exam.recorded(z)).length : 0;
    const total = (r: ProtocolResult | null) => formatTotal(p, r && !failing ? { ...r, band: null } : r, r === student ? ungraded : 0);
    const rows = [
      ['', 'Medido', 'Modelo'],
      ['Total', total(student), total(truth)],
      ...(showsSideCounts(p) ? [['Zonas + (der./izq.)', formatSideCounts(student), formatSideCounts(truth)]] : []),
    ];
    for (const [i, cells] of rows.entries()) {
      const row = el('tr');
      row.append(...cells.map((t, j) => el(i === 0 || j === 0 ? 'th' : 'td', '', t)));
      this.totals.append(row);
    }
    const results = [['Medido', student] as const, ['Modelo', truth] as const];
    this.flags.replaceChildren(
      ...(p.id === 'lus12' && protocolSites(p).some((s) => !this.exam.student.has(siteKey(s)) && this.exam.hasSignAt(s))
        ? [el('li', '', 'SG indica un hallazgo sin grado de aireación.')]
        : []),
      ...protocolNotes(p, results, failing).map((t) => el('li', '', t)),
      el('li', '', `${p.description} Fuentes: ${p.sources.join(', ')}.`),
      el('li', '', 'No hay una conversión validada entre los protocolos de 4, 8 y 28 zonas.'),
    );
  }

  /** El mapa del protocolo: cada lado con sus líneas (columnas) y espacios intercostales (filas); en cada sitio, medido | modelo. */
  private drawMap(sites: Site[]): SVGSVGElement {
    const p = this.exam.protocol;
    const NS = 'http://www.w3.org/2000/svg';
    const icsList = [...new Set(sites.map((s) => s.ics))].sort((a, b) => a - b);
    const cw = 44;
    const ch = 30;
    // un lado sobre el otro: en una columna de 260 px, lado a lado los números no se leían
    const axisW = 40;
    const sideH = 34 + icsList.length * ch + 10;
    const W = axisW + LINE_ORDER.length * cw;
    const H = 2 * sideH;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'hf-map');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Mapa del protocolo ${p.label}: líneas B por sitio, a la izquierda lo medido y a la derecha el modelo`);
    const description: string[] = [];
    const text = (x: number, y: number, t: string, cls?: string) => {
      const e = document.createElementNS(NS, 'text');
      e.setAttribute('x', String(x));
      e.setAttribute('y', String(y));
      if (cls) e.setAttribute('class', cls);
      e.textContent = t;
      svg.appendChild(e);
    };
    // en cada lado, de la línea media hacia fuera
    const x0 = (li: number) => axisW + li * cw;
    const y0 = (side: Site['side'], k: number) => (side === 'right' ? 0 : sideH) + 34 + k * ch;
    for (const side of ['right', 'left'] as const) {
      text(W / 2, y0(side, 0) - 26, side === 'right' ? 'Derecho' : 'Izquierdo', 'hf-axis');
      LINE_ORDER.forEach((l, li) => text(x0(li) + cw / 2, y0(side, 0) - 9, LINE_SHORT[l], 'hf-axis'));
      icsList.forEach((n, k) => text(axisW / 2 - 2, y0(side, k) + ch / 2, `EIC ${n}`, 'hf-axis'));
    }
    for (const s of sites) {
      const x = x0(LINE_ORDER.indexOf(s.line));
      const y = y0(s.side, icsList.indexOf(s.ics));
      const st = this.exam.student.get(siteKey(s));
      const tr = this.exam.truth?.get(siteKey(s));
      const half = (dx: number, o: SiteObservation | undefined) => {
        const r = document.createElementNS(NS, 'rect');
        r.setAttribute('x', String(x + 2 + dx));
        r.setAttribute('y', String(y + 2));
        r.setAttribute('width', String(cw / 2 - 3));
        r.setAttribute('height', String(ch - 4));
        r.setAttribute('rx', '3');
        const v = o ? protocolSiteCount(p, o) : null;
        r.setAttribute('fill', cellColor(v === 'NE' ? null : v));
        svg.appendChild(r);
        const signOnly = dx === 0 && !o && p.id === 'lus12' && this.exam.hasSignAt(s);
        const label = signOnly ? 'SG' : !o ? '·' : typeof v === 'number' ? `${v}${o.confluent ? '*' : ''}` : (v ?? '?');
        text(x + 2 + dx + (cw / 2 - 3) / 2, y + ch / 2, label);
        if (!o && !signOnly) return '';
        const reading = signOnly
          ? 'hallazgo sin grado'
          : v === 'NE'
            ? 'no evaluable'
            : v === null
              ? 'recuento no disponible'
              : `${v}${o?.confluent ? ', coalescentes' : ''}`;
        return `${dx ? 'modelo' : 'medido'} ${reading}`;
      };
      const pair = [half(0, st), half(cw / 2 - 1, tr)].filter(Boolean);
      if (pair.length)
        description.push(
          `${s.side === 'right' ? 'Derecho' : 'Izquierdo'}, línea ${lineLabel(s.line)}, espacio intercostal ${s.ics}, ${pair.join(', ')}.`,
        );
    }
    svg.setAttribute('aria-description', description.join(' ') || 'Sin registros.');
    return svg;
  }
}
