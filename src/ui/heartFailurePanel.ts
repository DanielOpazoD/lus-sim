import type { Exam } from '../app/exam';
import {
  PROTOCOLS,
  protocolSites,
  siteKey,
  siteReadable,
  type Protocol,
  type ProtocolId,
  type ProtocolResult,
  type Site,
  type SiteObservation,
} from '../lus/protocols';
import type { FillingControl, Phenotype } from '../physiology/hemodynamics';
import { button, note, row, slider } from './controls';

/**
 * La parte docente del examen (lus-sim, decisiones 52 y 58; `docs/HEART_FAILURE.md` §7): el mando hemodinámico, la cinética del agua
 * y el mapa del protocolo con lo medido sobre la señal. Nada de lo que muestra se elige por el caso: el mando cambia el agua y la
 * aireación del paciente; las cifras son las del detector de líneas B sobre la imagen formada, en el sitio que el alumno adquirió o
 * en la pose ideal de cada sitio («Verdad del modelo», que mueve la sonda y la devuelve).
 */
type ControlKind = FillingControl['kind'];

const CONTROL_LABEL: Record<ControlKind, string> = {
  pcwp: 'PCWP (enclavamiento)',
  lap: 'PAI (aurícula izquierda)',
  lvedp: 'PD2VI (diastólica final del VI)',
  evlwi: 'EVLWI (agua extravascular)',
};
const PHENOTYPE_LABEL: Record<Phenotype, string> = { hfpef: 'FE preservada', hfref: 'FE reducida', healthy: 'Sin IC' };
const LINE_ORDER = ['parasternal', 'midclavicular', 'anteriorAxillary', 'midaxillary', 'posteriorAxillary'] as const;
const LINE_SHORT: Record<(typeof LINE_ORDER)[number], string> = {
  parasternal: 'PE',
  midclavicular: 'MC',
  anteriorAxillary: 'AA',
  midaxillary: 'AM',
  posteriorAxillary: 'AP',
};

const CSS = `
.hf-body { display: grid; gap: 14px; }
.hf-body h3 { margin: 12px 0 0; font-size: 14px; font-weight: 600; }
.hf-body select { width: 100%; background: var(--panel-2); color: var(--text); border: 1px solid var(--border);
  border-radius: 6px; padding: 6px 8px; font: inherit; }
.hf-status { font-family: var(--mono); font-size: 12px; color: var(--muted); }
.hf-warn { color: var(--accent-2); font-size: 12px; line-height: 1.4; }
.hf-body label.control { grid-template-columns: minmax(0, 1fr); }
.hf-map { width: 100%; max-width: 400px; height: auto; display: block; stroke: none; }
.hf-map text { font: 11px var(--mono); fill: var(--text); text-anchor: middle; dominant-baseline: central; }
.hf-map .hf-axis { fill: var(--muted); font-size: 10px; }
.hf-totals { display: grid; grid-template-columns: auto 1fr 1fr; gap: 4px 12px; font-size: 13px; }
.hf-totals .hf-head { color: var(--muted); font-size: 12px; }
.hf-flags { margin: 0; padding-left: 18px; font-size: 12px; color: var(--muted); }
`;

/**
 * El total del protocolo como lo lee el alumno: la banda clínica solo con el protocolo completo; con zonas sin medir, «(incompleto)»;
 * con un sitio ilegible que pudo cambiar una zona, una cota inferior («≥») marcada como parcial.
 */
export function formatTotal(p: Protocol, r: ProtocolResult | null): string {
  if (r === null) return '—';
  const n = r.partialZones;
  const state = n ? ` (parcial: ${n} zona${n > 1 ? 's' : ''} con un sitio ilegible)` : r.complete ? '' : ' (incompleto)';
  return `${n ? '≥ ' : ''}${r.total}${p.value === 'positive' ? ' zonas +' : ''}${state}${r.band ? ` · ${r.band}` : ''}`;
}

/** Las zonas positivas por lado solo dicen algo en los esquemas de zonas, no en los 28 sitios ni en los 4 sitios de estrés. */
export const showsSideCounts = (p: Protocol): boolean => p.id !== 'blue28' && p.id !== 'stress4';

/** Color de una celda del mapa por su valor (0–10): del fondo al acento; sin medir, gris. */
function cellColor(v: number | null): string {
  if (v === null) return 'var(--panel-3)';
  const t = Math.min(1, v / 10);
  return `color-mix(in srgb, var(--accent) ${Math.round(15 + 85 * t)}%, var(--panel-2))`;
}

/** Lo que muestran los mandos sin ninguno aplicado: una presión normal. */
const START = { control: { kind: 'pcwp', mmHg: 12 }, phenotype: 'hfpef', rapMmHg: 6 } as const;

export class HeartFailureControls {
  private kind: ControlKind = START.control.kind;
  private value: number = START.control.mmHg;
  private phenotype: Phenotype = START.phenotype;
  private rap: number = START.rapMmHg;
  private readonly synced: Array<() => void> = [];
  private readonly status: HTMLElement;
  private readonly mapHost: HTMLElement;
  private readonly totals: HTMLElement;
  private readonly flags: HTMLUListElement;
  private readonly hint: HTMLElement;
  private readonly valueSlider: { sync(): void };

  constructor(
    body: HTMLElement,
    private readonly exam: Exam,
    private readonly frozen: () => boolean,
    /** Tras cambiar el agua, el protocolo o las medidas: el panel del alumno se vuelve a pintar. */
    /** Algo cambió; con texto, lo que el examen dice en lugar del último resultado. */
    private readonly changed: (message?: string) => void,
  ) {
    if (!document.getElementById('hf-style')) {
      const st = document.createElement('style');
      st.id = 'hf-style';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    body.classList.add('hf-body');

    // — mando —
    const h1 = document.createElement('h3');
    h1.textContent = 'Mando hemodinámico';
    body.appendChild(h1);
    this.select(
      body,
      'Variable de mando',
      (Object.keys(CONTROL_LABEL) as ControlKind[]).map((k) => [k, CONTROL_LABEL[k]]),
      () => this.kind,
      (k) => {
        this.kind = k;
        this.value = k === 'evlwi' ? 7.4 : 12;
        this.valueSlider.sync();
      },
    );
    this.valueSlider = slider(
      body,
      {
        label: 'Valor',
        min: 0,
        max: () => (this.kind === 'evlwi' ? 30 : 40),
        step: 0.5,
        get: () => this.value,
        set: (v) => (this.value = v),
        format: (v) => `${v.toFixed(1).replace('.', ',')} ${this.kind === 'evlwi' ? 'mL/kg' : 'mmHg'}`,
      },
      () => undefined,
    );
    this.select(
      body,
      'Fenotipo',
      (Object.keys(PHENOTYPE_LABEL) as Phenotype[]).map((k) => [k, PHENOTYPE_LABEL[k]]),
      () => this.phenotype,
      (p) => (this.phenotype = p),
    );
    const rapSlider = slider(
      body,
      { label: 'PAD', min: 0, max: 25, step: 1, get: () => this.rap, set: (v) => (this.rap = v), format: (v) => `${v} mmHg` },
      () => undefined,
    );
    this.synced.push(
      () => this.valueSlider.sync(),
      () => rapSlider.sync(),
    );
    const warn = document.createElement('div');
    warn.className = 'hf-warn';
    warn.textContent =
      'PAI, PD2VI y PCWP se tratan como una sola presión de llenado izquierda (supuesto del modelo). Las líneas B no cambian en ' +
      'el instante en que se mueve la presión: el agua sigue su cinética.';
    body.appendChild(warn);
    const water = (act: () => void) => () => {
      const measured = this.exam.student.size > 0;
      act();
      // lo medido era de otra agua, y la zona guarda su peor clip
      this.exam.clear();
      this.hint.textContent = '';
      this.changed(measured ? 'El agua del pulmón cambió: se borraron las medidas.' : '');
    };
    const r1 = row(body);
    const apply = (equilibrate: boolean) =>
      water(() => this.exam.water.setInput({ control: this.control(), phenotype: this.phenotype, rapMmHg: this.rap }, equilibrate));
    button(r1, 'Aplicar', apply(false));
    button(r1, 'Aplicar en equilibrio', apply(true));
    const r2 = row(body);
    button(
      r2,
      'Esperar 10 min',
      water(() => this.exam.water.wait(10)),
    );
    button(
      r2,
      'Esperar 1 h',
      water(() => this.exam.water.wait(60)),
    );
    button(
      r2,
      'Pulmón normal',
      water(() => this.exam.water.reset()),
    );
    this.status = note(body);
    this.status.classList.add('hf-status');

    // — protocolo —
    const h2 = document.createElement('h3');
    h2.textContent = 'Protocolo';
    body.appendChild(h2);
    this.select(
      body,
      'Protocolo',
      PROTOCOLS.map((p) => [p.id, p.label]),
      () => this.exam.protocol.id,
      (id: ProtocolId) => {
        this.exam.setProtocol(id);
        this.changed('');
      },
    );
    this.hint = note(body);
    button(row(body), 'Verdad del modelo', () => this.measureTruth());
    this.mapHost = document.createElement('div');
    body.appendChild(this.mapHost);
    this.totals = document.createElement('div');
    this.totals.className = 'hf-totals';
    body.appendChild(this.totals);
    this.flags = document.createElement('ul');
    this.flags.className = 'hf-flags';
    body.appendChild(this.flags);
    const conv = document.createElement('div');
    conv.className = 'hf-warn';
    conv.textContent =
      'Cada cifra sale del detector de líneas B sobre la imagen. La conversión entre protocolos es una predicción del modelo: no ' +
      'hay una conversión validada entre 4, 8 y 28 zonas.';
    body.appendChild(conv);
  }

  private select<T extends string>(
    parent: HTMLElement,
    label: string,
    options: Array<[T, string]>,
    get: () => T,
    set: (v: T) => void,
  ): HTMLSelectElement {
    const wrap = document.createElement('label');
    wrap.className = 'control';
    wrap.textContent = label;
    const s = document.createElement('select');
    for (const [v, t] of options) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = t;
      s.appendChild(o);
    }
    s.value = get();
    this.synced.push(() => (s.value = get()));
    s.addEventListener('change', () => set(s.value as T));
    wrap.appendChild(s);
    parent.appendChild(wrap);
    return s;
  }

  private control(): FillingControl {
    return this.kind === 'evlwi' ? { kind: 'evlwi', mlKg: this.value } : { kind: this.kind, mmHg: this.value };
  }

  private measureTruth(): void {
    if (this.frozen()) {
      this.hint.textContent = 'La imagen está congelada: reanúdala para medir.';
      return;
    }
    this.hint.textContent = 'Midiendo cada sitio en su pose ideal…';
    window.setTimeout(() => {
      this.exam.measureTruth();
      this.hint.textContent = 'Verdad del modelo: la misma física y el mismo detector en la pose ideal de cada sitio.';
      this.changed();
    }, 20);
  }

  /** El mando muestra lo que el caso trae puesto; sin él, los valores de partida. */
  showInput(): void {
    const input = this.exam.water.input ?? START;
    this.kind = input.control.kind;
    this.value = input.control.kind === 'evlwi' ? input.control.mlKg : input.control.mmHg;
    this.phenotype = input.phenotype;
    this.rap = input.rapMmHg;
    for (const s of this.synced) s();
  }

  renderStatus(): void {
    const { water } = this.exam;
    const e = water.evlwi();
    this.status.textContent = water.input
      ? `EVLWI ${e.now.toFixed(1).replace('.', ',')} mL/kg (equilibrio ${e.steady.toFixed(1).replace('.', ',')}) · ` +
        `${water.minutesSinceChange.toFixed(0)} min desde el cambio`
      : 'Pulmón normal (sin mando aplicado)';
  }

  render(): void {
    this.renderStatus();
    const p = this.exam.protocol;
    const studentR = this.exam.result();
    const truthR = this.exam.truthResult();
    this.mapHost.replaceChildren(this.map(protocolSites(p)));
    this.totals.replaceChildren();
    for (const [a, b, c] of [
      ['', 'Medido (alumno)', 'Modelo (pose ideal)'],
      ['Total', formatTotal(p, studentR), formatTotal(p, truthR)],
      ...(showsSideCounts(p)
        ? [
            [
              'Zonas + der./izq.',
              `${studentR.positive.right} / ${studentR.positive.left}`,
              truthR ? `${truthR.positive.right} / ${truthR.positive.left}` : '—',
            ],
          ]
        : []),
    ]) {
      for (const [i, t] of [a, b, c].entries()) {
        const d = document.createElement('div');
        d.textContent = t;
        if (a === '' || i === 0) d.className = 'hf-head';
        this.totals.appendChild(d);
      }
    }
    this.flags.replaceChildren();
    const flagged = new Set([...studentR.flags.map((f) => `Alumno: ${f}`), ...(truthR?.flags ?? []).map((f) => `Modelo: ${f}`)]);
    for (const f of flagged) {
      const li = document.createElement('li');
      const src = p.flags.find((x) => f.endsWith(x.label))?.source;
      li.textContent = src ? `${f} [${src}]` : f;
      this.flags.appendChild(li);
    }
    const li = document.createElement('li');
    li.textContent = `${p.description} Fuentes: ${p.sources.join(', ')}.`;
    this.flags.appendChild(li);
  }

  /** El mapa del protocolo: cada lado con sus líneas (columnas) y espacios intercostales (filas); en cada sitio, alumno | modelo. */
  private map(sites: Site[]): SVGSVGElement {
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
    svg.setAttribute('aria-label', `Mapa del protocolo ${p.label}: líneas B por sitio, alumno y modelo`);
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
        const v = o && siteReadable(o) ? Math.min(10, o.count) : null;
        r.setAttribute('fill', cellColor(v));
        svg.appendChild(r);
        text(x + 2 + dx + (cw / 2 - 3) / 2, y + ch / 2, !o ? '·' : v === null ? '?' : `${v}${o.confluent ? '*' : ''}`);
      };
      half(0, st);
      half(cw / 2 - 1, tr);
    }
    return svg;
  }
}
