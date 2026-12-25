import { describe, expect, it } from 'vitest';
import { caseById, CASES } from '../cases';
import { CASE_LIST } from '../cases/catalog';
import { evaluateProtocol, protocolById, siteKey, type SiteObservation } from '../lus/protocols';
import { validatePatient } from '../physiology/patientState';
import { compare, proven } from '../ui/conclusion';

describe('Pacientes virtuales (decisión 58)', () => {
  it('el selector y los casos son los mismos, y cada estado es válido y nuevo', () => {
    expect(CASES.map((c) => c.id)).toEqual(CASE_LIST.map((c) => c.id));
    for (const c of CASES) {
      expect(() => validatePatient(c.patient())).not.toThrow();
      expect(c.patient()).not.toBe(c.patient());
      expect(c.patient()).toEqual(c.patient());
    }
    expect(() => caseById('otro')).toThrow(/desconocido/);
  });
  it('lo que lee el alumno no nombra el diagnóstico ni lo que va a encontrar', () => {
    const spoiler =
      /insuficiencia|descompens|edema pulmonar|congesti|l[ií]neas? B|PCWP|diur[eé]tic|intersticial|neumon|fibro|consolida|derrame|atelecta|hepatiz|broncogram|antibi[oó]tic|idiop[aá]tic|pleura/i;
    for (const c of CASES) {
      const visible = [
        c.id,
        c.name,
        c.reason,
        ...c.history,
        ...c.vitals.flatMap((v) => [v.short, v.name, v.value]),
        c.examination ?? '',
        c.task,
        c.patient().id,
        c.patient().label,
      ].join(' · ');
      expect(visible, c.id).not.toMatch(spoiler);
      expect(c.answer.diagnosis.length).toBeGreaterThan(0);
      expect(c.answer.limits.length).toBeGreaterThan(0);
    }
  });
  it('todos se concluyen con la misma pregunta de opciones, y cada zona de las 12 tiene su hallazgo esperado', () => {
    const zones = protocolById('lus12').zones.map((z) => z.id);
    for (const c of CASES) {
      expect(c.question.options, c.id).toEqual(CASES[0].question.options);
      expect(c.question.options.map((o) => o.id)).toContain(c.question.correct);
      expect(c.expected.flatMap((e) => e.zones).sort(), c.id).toEqual([...zones].sort());
      for (const e of c.expected) {
        expect(e.grade[0]).toBeLessThanOrEqual(e.grade[1]);
        // el centro solo se dice aparte cuando puede quedarse corto, y nunca enseña más que el peor espacio
        if (!e.center) continue;
        expect(e.center[0], c.id).toBeLessThan(e.grade[0]);
        expect(e.center[1], c.id).toBeLessThanOrEqual(e.grade[1]);
      }
    }
  });
  it('lo medido se compara con el peor espacio; en el centro se puede ver menos, y no es un error', () => {
    const edge = { grade: [3, 3], center: [0, 1] } as const;
    expect([0, 1, 2, 3].map((g) => compare(g, edge))).toEqual(['less', 'less', 'less', 'inside']);
    expect([0, 1, 2, 3].map((g) => compare(g, { grade: [1, 2] }))).toEqual(['off', 'inside', 'inside', 'off']);
    // más de lo esperado nunca es «busca más»
    expect(compare(2, { grade: [1, 1], center: [0, 0] })).toBe('off');
  });
  it('la ficha dice las frecuencias que tiene el modelo, y ningún caso trae escrita la aireación', () => {
    const c = caseById('patient-2');
    const vitals = Object.fromEntries(c.vitals.map((v) => [v.name, v.value]));
    expect(vitals['Frecuencia cardiaca']).toBe(`${c.patient().heartRateBpm} lpm`);
    expect(vitals['Frecuencia respiratoria']).toBe(`${c.patient().respiratoryRateMin}/min`);
    expect(c.patient().position).toBe('sitting');
    for (const x of CASES) expect(x.patient().lung).toBeUndefined();
  });
  it('el motivo cabe en el selector del teléfono; desde cuándo, lo dice la historia', () => {
    for (const c of CASES) expect(c.reason.length, c.reason).toBeLessThanOrEqual(33);
    expect(caseById('patient-4').history.join(' ')).toContain('hace año y medio');
  });
  it('las opciones que no son la correcta tienen su porqué, y la correcta no', () => {
    for (const c of CASES) {
      const others = c.question.options.map((o) => o.id).filter((id) => id !== c.question.correct);
      expect(Object.keys(c.explain ?? {}).sort(), c.id).toEqual(others.sort());
      for (const [id, why] of Object.entries(c.explain ?? {})) expect(why.length, `${c.id} ${id}`).toBeGreaterThan(30);
    }
    // cada diagnóstico con paciente propio lo es de uno solo, y quedan opciones sin paciente: el último no sale por descarte
    const correct = CASES.map((c) => c.question.correct);
    expect(new Set(correct).size).toBe(CASES.length);
    expect(CASES[0].question.options.length).toBeGreaterThan(CASES.length);
  });
  it('los pacientes 3 y 4 traen la lesión, no el hallazgo: un foco basal derecho y una enfermedad de los dos lados', () => {
    const three = caseById('patient-3').patient();
    expect(three.lesions!.consolidations).toHaveLength(1);
    expect(three.lesions!.consolidations![0]).toMatchObject({ lobe: 'lower' });
    expect(three.lesions!.consolidations![0].u).toBeLessThan(0);
    expect(three.lesions!.fibrosis).toBeUndefined();
    const four = caseById('patient-4').patient();
    const regions = four.lesions!.fibrosis!;
    expect(regions.filter((r) => r.u < 0).map((r) => ({ ...r, u: -r.u }))).toEqual(regions.filter((r) => r.u > 0));
    expect(four.lesions!.consolidations).toBeUndefined();
    for (const id of ['patient-3', 'patient-4']) {
      const c = caseById(id);
      expect(c.filling, id).toBeNull();
      const vitals = Object.fromEntries(c.vitals.map((v) => [v.name, v.value]));
      expect(vitals['Frecuencia cardiaca']).toBe(`${c.patient().heartRateBpm} lpm`);
      expect(vitals['Frecuencia respiratoria']).toBe(`${c.patient().respiratoryRateMin}/min`);
    }
  });
});

describe('Lo que hay que haber visto para afirmar el diagnóstico', () => {
  const p = protocolById('lus12');
  const CLIP: Record<number, SiteObservation> = {
    0: { count: 0, confluent: false },
    1: { count: 4, confluent: false, coverage: 0.3 },
    2: { count: 9, confluent: true, coverage: 0.9 },
    3: { count: 0, confluent: false, consolidation: true },
  };
  /** Las zonas medidas, por su código, con el grado de cada una. */
  const enough = (id: string, grades: Record<string, number>) => {
    const obs = new Map<string, SiteObservation>();
    for (const [code, g] of Object.entries(grades)) obs.set(siteKey(p.zones.find((z) => z.label.startsWith(code))!.sites[0]), CLIP[g]);
    return proven(caseById(id).proof, evaluateProtocol(p, obs).zones);
  };
  const all = (g: number) => Object.fromEntries(p.zones.map((z) => [z.label.split(' ')[0], g]));

  it('una sola zona que no enseña la lesión no basta en ningún paciente', () => {
    for (const c of CASES) expect(enough(c.id, { D1: 0 }), c.id).toBe(false);
  });
  it('el sano pide las 12 zonas', () => {
    expect(enough('patient-1', all(0))).toBe(true);
    const { I6: _, ...eleven } = all(0);
    expect(enough('patient-1', eleven)).toBe(false);
  });
  it('el edema y la fibrosis, dos zonas positivas en cada lado', () => {
    for (const id of ['patient-2', 'patient-4']) {
      expect(enough(id, { D4: 1, D6: 2, I4: 1, I6: 1 }), id).toBe(true);
      expect(enough(id, { D2: 1, D4: 1, D6: 2, I6: 1 }), id).toBe(false);
      expect(enough(id, { D4: 1, D6: 2, I4: 0, I6: 1 }), id).toBe(false);
    }
  });
  it('la neumonía, haber visto el pulmón sin aire, en cualquiera de sus zonas; una zona sana no la descarta', () => {
    for (const code of ['D3', 'D4', 'D5', 'D6']) expect(enough('patient-3', { [code]: 3 }), code).toBe(true);
    expect(enough('patient-3', { ...all(0), D3: 1, D5: 1 })).toBe(false);
  });
  it('con el grado esperado en las 12 zonas basta siempre', () => {
    for (const c of CASES) {
      const grades = Object.fromEntries(
        p.zones.map((z) => [z.label.split(' ')[0], c.expected.find((e) => e.zones.includes(z.id))!.grade[0]]),
      );
      expect(enough(c.id, grades), c.id).toBe(true);
    }
  });
});
