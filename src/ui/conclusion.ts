import { caseEvidence } from '../app/caseEvidence';
import type { Exam } from '../app/exam';
import type { ExpectedFinding, GradeRange } from '../cases';
import type { ProtocolResult, Side, SiteSign, ZoneResult } from '../lus/protocols';
import { button, el } from './controls';
import { icon } from './icons';
import { gradeChip, zoneCode } from './readingCard';
import { ClinicalSheet } from './clinicalSheet';

/** «Neumonía bacteriana», a mitad de frase. */
const inline = (label: string): string => label[0].toLowerCase() + label.slice(1);
const range = ([min, max]: GradeRange): string => (min === max ? `${min}` : `${min}–${max}`);
/** Lo mismo en una frase, donde un guion se partiría al final del renglón. */
const inWords = ([min, max]: GradeRange): string => (min === max ? `${min}` : `${min} ${max - min === 1 ? 'o' : 'a'} ${max}`);
/** «D3 y D5», «D2, D4 y D6». */
const list = (codes: readonly string[]): string =>
  [codes.slice(0, -1).join(', '), codes.at(-1)].filter(Boolean).join(codes.at(-1)?.startsWith('I') ? ' e ' : ' y ');

/** Lo que se vio en una zona y no entra en su grado, del más concreto al más vago. */
const SIGN_TEXT: Readonly<Record<SiteSign, string>> = {
  lungPoint: 'punto pulmonar',
  noSliding: 'sin deslizamiento',
  irregularPleura: 'línea pleural irregular',
  complexEffusion: 'derrame pleural complejo',
  effusion: 'derrame',
};
const signText = (signs: ReadonlySet<SiteSign>): string => {
  const first = (Object.keys(SIGN_TEXT) as SiteSign[]).find((s) => signs.has(s));
  return first ? SIGN_TEXT[first] : '';
};

/** Dato del alumno que debe revisar en la zona sugerida. No incorpora el diagnóstico esperado. */
export function pendingZone(z: ZoneResult, signs: ReadonlySet<SiteSign>): string {
  const code = zoneCode(z.zone.label);
  const sign = signText(signs);
  if (sign) return `${code} · ${sign}`;
  if (z.value === null) return `${code} sin medir`;
  if (z.partial) return `${code} · Lectura parcial`;
  if (z.value === 'NE') return `${code} · Sin grado`;
  if (z.value === 0 && !z.slidingPresent) return `${code} · Grado 0. Falta confirmar el deslizamiento.`;
  return `${code} · Grado ${z.value}`;
}

/**
 * Lo medido en una zona frente a lo esperado: `inside`, su peor espacio; `less`, lo que se ve en el centro cuando el peor espacio es otro
 * —bien medido, pero falta buscar—; `off`, ni una cosa ni la otra. Donde no hay pulmón que puntuar, lo correcto es no darle grado.
 */
export function compare(value: number | 'NE', e: Pick<ExpectedFinding, 'grade' | 'center'>): 'inside' | 'less' | 'off' {
  if (e.grade === null) return value === 'NE' ? 'inside' : 'off';
  if (value === 'NE') return 'off';
  if (value >= e.grade[0] && value <= e.grade[1]) return 'inside';
  return e.center && value < e.grade[0] && value >= e.center[0] ? 'less' : 'off';
}

/**
 * «Concluir» (decisión 59): el alumno responde la pregunta del caso y solo entonces ve el diagnóstico, qué lo sostiene y sus 12 zonas
 * junto a lo esperado. Si falla se explica la opción elegida. El diferencial completo queda en Ampliar. Se puede
 * responder con una sola zona, pero si lo medido no basta para afirmar el diagnóstico se dice, y qué falta. La suma LUS se da con las 12
 * medidas: con menos no es comparable.
 */
export class Conclusion {
  readonly sheet: ClinicalSheet;
  private choice: string | null = null;
  study = true;
  private checked = false;
  private savedActions?: HTMLButtonElement[];

  constructor(
    private readonly exam: Exam,
    private readonly actions: {
      trigger: HTMLElement;
      repeat: (e: MouseEvent) => void;
      another: () => void;
      explore: (e: MouseEvent, zone?: string) => void;
    },
  ) {
    this.sheet = new ClinicalSheet('conclusion', 'Conclusión', actions.trigger, { place: 'rail', closed: () => this.cancelRepeat() });
    // Volver al contenido, cambiar de tema o cerrar la ficha descarta la petición de borrado.
    this.sheet.el.addEventListener('click', (e) => {
      if (!e.composedPath().includes(this.sheet.foot)) this.cancelRepeat();
    });
    this.sheet.el.addEventListener('change', () => this.cancelRepeat());
    this.sheet.foot.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.repeat) e.preventDefault();
      if (e.key === 'Escape' && this.savedActions) {
        e.preventDefault();
        this.cancelRepeat(true);
      }
    });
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
    return this.exam.lusResult();
  }

  private render(): void {
    this.savedActions = undefined;
    if (this.study || this.checked) this.renderAnswer();
    else this.renderQuestion();
  }

  private renderQuestion(): void {
    const { foot } = this.sheet;
    const { question } = this.exam.case;
    const r = this.result();
    const done = r.zones.filter((z) => this.exam.recorded(z)).length;
    const ungraded = this.withoutGrade(r);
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
    const progress = el(
      'p',
      'fine',
      `Llevas ${done} de ${r.zones.length} zonas.${ungraded || (done < r.zones.length ? ' Puedes responder ya, o seguir explorando. La suma LUS necesita las 12.' : '')}`,
    );
    this.sheet.sections(['Diagnóstico', form, progress], ['Zonas medidas', this.table(r.zones, false)]);
  }

  private withoutGrade(r: ProtocolResult): string {
    const found = r.zones.filter((z) => typeof z.value !== 'number' && this.exam.recorded(z)).map((z) => zoneCode(z.zone.label));
    return found.length ? ` Hallazgo sin grado en ${list(found)}. La suma LUS requiere 12 grados.` : '';
  }

  private check(): void {
    if (this.choice === null) return;
    this.checked = true;
    this.render();
    this.sheet.body.scrollTop = 0;
    this.sheet.body.querySelector<HTMLElement>('.verdict')!.focus({ preventScroll: true });
  }

  /** Cancelar ocupa el lugar de «Repetir examen». Un segundo clic o Intro conserva el examen. */
  private askRepeat(): void {
    if (!this.sheet.isOpen || this.savedActions) return;
    const { foot } = this.sheet;
    const previous = [...foot.querySelectorAll('button')];
    this.savedActions = previous;
    const warning = el(
      'p',
      'repeat-warning',
      this.withoutGrade(this.result())
        ? '¿Borrar medidas, signos y registro BLUE? No se puede deshacer.'
        : '¿Borrar las medidas y el registro BLUE? No se puede deshacer.',
    );
    warning.id = 'repeat-warning';
    foot.replaceChildren(warning);
    const cancel = button(foot, 'Cancelar', () => this.cancelRepeat(true), 'pri');
    const erase = button(
      foot,
      'Borrar y repetir',
      (e) => {
        if (!this.sheet.isOpen || this.savedActions !== previous) return;
        this.sheet.close();
        this.actions.repeat(e);
      },
      'sec',
    );
    for (const action of [cancel, erase]) action.setAttribute('aria-describedby', warning.id);
    this.sheet.paginate();
    cancel.focus({ preventScroll: true });
  }

  private cancelRepeat(refocus = false): void {
    const previous = this.savedActions;
    if (!previous) return;
    this.savedActions = undefined;
    this.sheet.foot.replaceChildren(...previous);
    this.sheet.paginate();
    if (refocus) previous[0].focus({ preventScroll: true });
  }

  private renderAnswer(): void {
    const { foot } = this.sheet;
    const { question, answer, expected, proof, explain = {} } = this.exam.case;
    const r = this.result();
    const right = this.study || this.choice === question.correct;
    const evidence = caseEvidence(proof, r.zones, (id) => this.exam.signs(id));
    const enough = evidence.status === 'supported';
    const conflict = evidence.status === 'discordant';
    const verdict = el('div', `verdict ${!right ? 'wrong' : enough ? 'right' : 'pending'}`);
    verdict.tabIndex = -1;
    verdict.setAttribute('role', 'status');
    const text = el('div');
    text.append(
      el(
        'strong',
        '',
        this.study
          ? 'Diagnóstico del caso'
          : !right
            ? 'No es el diagnóstico más probable'
            : enough
              ? 'Correcto'
              : conflict
                ? 'Hallazgos discordantes'
                : 'Hipótesis compatible. Evidencia insuficiente.',
      ),
    );
    if (!this.study && (!right || conflict)) text.append(el('small', '', 'Diagnóstico previsto del caso'));
    text.append(el('span', '', answer.diagnosis));
    verdict.append(icon(!right ? 'cross' : enough ? 'check' : 'scan'), text);

    const reasons = el('dl', 'why');
    const why: HTMLElement[] = [];
    for (const o of question.options) {
      const reason = explain[o.id];
      if (!reason) continue;
      reasons.append(el('dt', '', o.label), el('dd', '', reason));
      if (o.id === this.choice) why.push(el('h3', '', `Por qué se descarta: ${inline(o.label)}`), el('p', '', reason));
    }

    const measured = r.zones.filter((z) => typeof z.value === 'number' || (z.value === 'NE' && !z.partial));
    // con una zona sin grado no hay suma: no se compara con la de otro examen
    const summed = r.complete && r.zones.every((z) => typeof z.value === 'number');
    const total = el('div', 'total');
    if (summed) {
      const meter = el('div', 'meter');
      meter.style.setProperty('--p', `${(100 * r.total) / r.protocol.max}%`);
      const figure = el('p');
      figure.append(el('strong', '', String(r.total)), ` de ${r.protocol.max}`);
      total.append(el('h3', '', 'Puntaje LUS'), figure, meter);
    }

    const codesOf = (zones: readonly ZoneResult[]) => zones.map((z) => zoneCode(z.zone.label));
    const as = (which: ReturnType<typeof compare>) =>
      measured.filter((z) => {
        const e = expected.find((x) => x.zones.includes(z.zone.id));
        return e && compare(z.value!, e) === which;
      });
    const less = as('less');
    const left = r.zones.length - measured.length;
    const looks = el('ul', 'expected');
    for (const e of expected) {
      const item = el('li');
      const codes = codesOf(r.zones.filter((z) => e.zones.includes(z.zone.id)));
      const grade = e.grade
        ? `Grado ${inWords(e.grade)}${e.center ? ` en el espacio más afectado y ${inWords(e.center)} en el centro` : ''}`
        : 'Sin grado';
      item.append(
        el('strong', '', codes.length === r.zones.length ? 'Las 12 zonas' : codes.join(', ')),
        el('span', '', `${grade}. ${e.finding}`),
      );
      looks.append(item);
    }
    const ungraded = this.withoutGrade(r);
    const progress =
      !measured.length && ungraded
        ? ''
        : enough
          ? `${as('inside').length} de ${measured.length} con el ${measured.some((z) => z.value === 'NE') ? 'resultado' : 'grado'} esperado${left ? `, faltan ${left}` : ''}.`
          : `Mediste ${measured.length} de ${r.zones.length}.`;
    const summary = el('p', 'fine', (progress + ungraded).trim());
    const review = enough
      ? ''
      : pendingZone(
          r.zones.find((z) => z.zone.id === evidence.zone.id)!,
          this.exam.signs(evidence.zone.id),
        );
    const pending = enough
      ? []
      : conflict
        ? [
            el('h3', '', review),
            el(
              'p',
              '',
              `El hallazgo difiere del previsto en este caso. Consulta «Ampliar». Se conserva el peor grado. «Repetir examen» pide confirmación antes de borrar las medidas.`,
            ),
          ]
        : [el('h3', '', 'Hallazgos pendientes'), el('p', '', review), el('p', '', proof.missing)];
    const [key, ...detail] = answer.findings.split(/(?<=\.) /);
    this.sheet.sections(
      [
        'Resultado',
        verdict,
        ...why,
        ...(this.study ? [el('p', '', key)] : pending),
        ...(summed ? [total] : []),
        ...(this.study ? [] : [summary]),
      ],
      ['Justificación', el('h3', '', 'Hallazgos esperados del caso'), el('p', 'lead', key), ...detail.map((t) => el('p', '', t))],
      ['Ampliar'],
    );
    this.sheet.topics(
      [
        'Zonas medidas',
        this.table(r.zones, true),
        ...(less.length
          ? [
              el(
                'p',
                '',
                `En ${list(codesOf(less))} el grado medido es inferior al real. La zona se puntúa por su espacio más afectado, que no está en el centro: recórrela completa.`,
              ),
            ]
          : []),
      ],
      ['Hallazgos esperados', looks],
      ['Diagnóstico diferencial', reasons],
      ['Límites del modelo', el('p', '', answer.limits[0].toUpperCase() + answer.limits.slice(1))],
    );
    foot.replaceChildren();
    if (this.study) {
      button(foot, 'Explorar', () => this.sheet.close(), 'pri');
      return;
    }
    button(foot, 'Repetir examen', () => this.askRepeat(), 'sec');
    if (!enough) {
      const target = this.exam.protocol.id === 'lus12' ? evidence.zone : undefined;
      button(
        foot,
        target ? `${conflict ? 'Revisar' : 'Explorar'} ${zoneCode(target.label)}` : 'Explorar',
        (e) => {
          this.sheet.close(false);
          this.actions.explore(e, target?.id);
        },
        'pri',
      );
      return;
    }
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
    const side = (which: Side, name: string) => {
      const table = el('table');
      const head = el('tr');
      for (const h of [name, 'Medido', ...(withExpected ? ['Esperado'] : [])]) {
        const th = el('th', '', h);
        th.scope = 'col';
        head.append(th);
      }
      table.append(head);
      for (const { zone, value, slidingPresent, partial } of zones.filter((z) => z.zone.side === which)) {
        const row = el('tr');
        const th = el('th', '', zoneCode(zone.label));
        th.scope = 'row';
        th.title = zone.label;
        const cell = el('td');
        cell.append(gradeChip(value));
        const sign = signText(this.exam.signs(zone.id));
        if (value === null) cell.append(el('span', 'sr', sign ? 'Sin grado' : 'Sin medir'));
        if (sign) cell.append(' ', el('small', '', sign));
        else if (value === 0) cell.append(' ', el('small', '', slidingPresent ? 'deslizamiento presente' : 'deslizamiento pendiente'));
        if (partial) cell.append(' ', el('small', '', 'lectura parcial'));
        row.append(th, cell);
        const e = withExpected && this.exam.case.expected.find((x) => x.zones.includes(zone.id));
        if (e) {
          const goal = el('td');
          goal.append(el('span', 'range', e.grade ? range(e.grade) : 'sin grado'));
          if (e.center) goal.append(' ', el('small', '', `centro ${range(e.center)}`));
          const how = value === null || (value === 'NE' && e.grade) ? 'inside' : compare(value, e);
          if (how !== 'inside') {
            row.className = how;
            row.title = how === 'off' ? 'Fuera de lo esperado' : 'Corresponde al centro de la zona: falta el espacio más afectado';
            goal.append(el('em', '', how === 'off' ? 'revisa' : 'busca más'));
          }
          row.append(goal);
        }
        table.append(row);
      }
      return table;
    };
    host.append(side('right', 'Derecho'), side('left', 'Izquierdo'));
    return host;
  }
}
