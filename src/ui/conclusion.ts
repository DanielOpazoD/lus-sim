import type { Exam } from '../app/exam';
import type { ExpectedFinding } from '../cases';
import { evaluateProtocol, protocolById, type ProtocolResult, type Side, type ZoneResult } from '../lus/protocols';
import { button, el } from './controls';
import { icon } from './icons';
import { gradeChip, zoneCode } from './readingCard';
import { Sheet } from './sheet';

const range = ([min, max]: ExpectedFinding['grade']): string => (min === max ? `${min}` : `${min}–${max}`);

/**
 * «Concluir» (decisión 59): el alumno responde la pregunta del caso y solo entonces ve el diagnóstico, qué lo sostiene y sus 12 zonas
 * junto a lo esperado. La suma LUS se da con las 12 medidas: con menos no es comparable.
 */
export class Conclusion {
  readonly sheet: Sheet;
  private choice: string | null = null;
  private checked = false;

  constructor(
    private readonly exam: Exam,
    private readonly actions: { trigger: HTMLElement; repeat: (e: MouseEvent) => void; another: () => void },
  ) {
    this.sheet = new Sheet({ id: 'conclusion', title: 'Conclusión', place: 'rail', trigger: actions.trigger });
    this.sheet.foot.hidden = false;
    this.render();
  }

  /** Otro examen, u otra medida del mismo: se vuelve a preguntar. */
  reset(): void {
    this.choice = null;
    this.checked = false;
    this.render();
  }

  /** Siempre sobre las 12 zonas, aunque el docente haya puesto otro protocolo. */
  result(): ProtocolResult {
    return evaluateProtocol(protocolById('lus12'), this.exam.student);
  }

  private render(): void {
    if (this.checked) this.renderAnswer();
    else this.renderQuestion();
  }

  private renderQuestion(): void {
    const { body, foot } = this.sheet;
    const { question } = this.exam.case;
    const r = this.result();
    const done = r.zones.filter((z) => z.value !== null).length;
    const form = el('fieldset', 'answers');
    form.append(el('legend', '', question.prompt));
    foot.replaceChildren();
    const check = button(foot, 'Comprobar', () => this.check(), 'pri');
    check.disabled = this.choice === null;
    for (const o of question.options) {
      const label = el('label', 'answer');
      const input = el('input');
      input.type = 'radio';
      input.name = 'diagnosis';
      input.value = o.id;
      input.checked = o.id === this.choice;
      input.addEventListener('change', () => {
        this.choice = o.id;
        check.disabled = false;
      });
      label.append(input, el('span', '', o.label));
      form.append(label);
    }
    body.replaceChildren(form, el('h3', '', 'Lo que mediste'), this.table(r.zones, false));
    if (done < r.zones.length)
      body.append(
        el(
          'p',
          'fine',
          `Llevas ${done} de ${r.zones.length} zonas. Puedes responder ya, o seguir explorando: la suma LUS necesita las 12.`,
        ),
      );
  }

  private check(): void {
    if (this.choice === null) return;
    this.checked = true;
    this.render();
    this.sheet.body.scrollTop = 0;
    this.sheet.body.querySelector<HTMLElement>('.verdict')!.focus({ preventScroll: true });
  }

  private renderAnswer(): void {
    const { body, foot } = this.sheet;
    const { question, answer, expected } = this.exam.case;
    const r = this.result();
    const right = this.choice === question.correct;
    const verdict = el('div', `verdict ${right ? 'right' : 'wrong'}`);
    verdict.tabIndex = -1;
    verdict.setAttribute('role', 'status');
    const text = el('div');
    text.append(el('strong', '', right ? 'Correcto' : 'No es lo más probable'));
    text.append(el('span', '', answer.diagnosis));
    if (!right) {
      const chosen = question.options.find((o) => o.id === this.choice)!.label;
      text.append(el('small', '', `Respondiste: ${chosen[0].toLowerCase()}${chosen.slice(1)}.`));
    }
    verdict.append(icon(right ? 'check' : 'cross'), text);

    const total = el('div', 'total');
    if (r.complete) {
      const meter = el('div', 'meter');
      meter.style.setProperty('--p', `${(100 * r.total) / r.protocol.max}%`);
      const figure = el('p');
      figure.append(el('strong', '', String(r.total)), ` de ${r.protocol.max}`);
      total.append(el('h3', '', 'Puntaje LUS'), figure, meter);
    }

    const grades = new Map(expected.flatMap((e) => e.zones.map((id) => [id, e.grade] as const)));
    const measured = r.zones.filter((z) => typeof z.value === 'number');
    const inside = measured.filter((z) => {
      const g = grades.get(z.zone.id);
      return g && (z.value as number) >= g[0] && (z.value as number) <= g[1];
    });
    const list = el('ul', 'expected');
    for (const e of expected) {
      const item = el('li');
      const codes = r.zones.filter((z) => e.zones.includes(z.zone.id)).map((z) => zoneCode(z.zone.label));
      item.append(
        el('strong', '', codes.length === r.zones.length ? 'Las 12 zonas' : codes.join(', ')),
        el('span', '', `Grado ${range(e.grade)}. ${e.finding}`),
      );
      list.append(item);
    }
    const limits = el('details', 'limits');
    const about = answer.limits[0].toUpperCase() + answer.limits.slice(1);
    limits.append(el('summary', '', 'Límites del modelo'), el('p', '', about));
    body.replaceChildren(
      verdict,
      el('h3', '', 'Qué lo sostiene'),
      el('p', '', answer.findings),
      ...(r.complete ? [total] : []),
      el('h3', '', 'Tus zonas'),
      el(
        'p',
        '',
        `${inside.length} de ${measured.length} con el grado esperado${r.complete ? '' : `; faltan ${r.zones.length - measured.length} para la suma LUS`}.`,
      ),
      this.table(r.zones, true),
      el('h3', '', 'Qué se espera ver'),
      list,
      limits,
    );
    foot.replaceChildren();
    button(
      foot,
      'Repetir examen',
      (e) => {
        this.sheet.close();
        this.actions.repeat(e);
      },
      'sec',
    );
    button(
      foot,
      'Otro paciente',
      () => {
        this.sheet.close(false);
        this.actions.another();
      },
      'pri',
    );
  }

  /** Las zonas de cada lado, una tabla por hemitórax: lo medido y, tras responder, lo esperado. */
  private table(zones: readonly ZoneResult[], withExpected: boolean): HTMLElement {
    const host = el('div', 'results');
    const grades = new Map(this.exam.case.expected.flatMap((e) => e.zones.map((id) => [id, e.grade] as const)));
    const side = (which: Side, name: string) => {
      const table = el('table');
      const head = el('tr');
      for (const h of [name, 'Medido', ...(withExpected ? ['Esperado'] : [])]) {
        const th = el('th', '', h);
        th.scope = 'col';
        head.append(th);
      }
      table.append(head);
      for (const { zone, value } of zones.filter((z) => z.zone.side === which)) {
        const row = el('tr');
        const th = el('th', '', zoneCode(zone.label));
        th.scope = 'row';
        th.title = zone.label;
        const cell = el('td');
        cell.append(gradeChip(value));
        if (value === null) cell.append(el('span', 'sr', 'Sin medir'));
        row.append(th, cell);
        const g = grades.get(zone.id);
        if (withExpected && g) {
          row.append(el('td', '', range(g)));
          if (typeof value === 'number' && (value < g[0] || value > g[1])) {
            row.className = 'off';
            row.title = 'Fuera de lo esperado';
          }
        }
        table.append(row);
      }
      return table;
    };
    host.append(side('right', 'Derecho'), side('left', 'Izquierdo'));
    return host;
  }
}
