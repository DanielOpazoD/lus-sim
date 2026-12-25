import { describe, expect, it } from 'vitest';
import { caseById, CASES } from '../cases';
import { CASE_LIST } from '../cases/catalog';
import { protocolById } from '../lus/protocols';
import { validatePatient } from '../physiology/patientState';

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
      /insuficiencia|descompens|edema pulmonar|congesti|l[ií]neas? B|PCWP|diur[eé]tic|intersticial|neumon|fibro|consolida|derrame|atelecta|hepatiz|broncogram|antibi[oó]tic|idiop[aá]tic/i;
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
      for (const e of c.expected) expect(e.grade[0]).toBeLessThanOrEqual(e.grade[1]);
    }
  });
  it('la ficha dice las frecuencias que tiene el modelo, y ningún caso trae escrita la aireación', () => {
    const c = caseById('patient-2');
    const vitals = Object.fromEntries(c.vitals.map((v) => [v.name, v.value]));
    expect(vitals['Frecuencia cardiaca']).toBe(`${c.patient().heartRateBpm} lpm`);
    expect(vitals['Frecuencia respiratoria']).toBe(`${c.patient().respiratoryRateMin}/min`);
    expect(c.patient().position).toBe('sitting');
    for (const x of CASES) expect(x.patient().lung).toBeUndefined();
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
