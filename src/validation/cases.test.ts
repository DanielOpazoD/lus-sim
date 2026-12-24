import { describe, expect, it } from 'vitest';
import { caseById, CASES } from '../cases';
import { CASE_LIST } from '../cases/catalog';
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
    const spoiler = /insuficiencia|descompens|edema pulmonar|congesti|l[ií]neas? B|PCWP|diur[eé]tic|intersticial|neumon/i;
    for (const c of CASES) {
      const visible = [c.id, c.name, c.reason, ...c.history, ...c.vitals.flat(), c.task, c.patient().id, c.patient().label].join(' · ');
      expect(visible, c.id).not.toMatch(spoiler);
      expect(c.answer.diagnosis.length).toBeGreaterThan(0);
      expect(c.answer.limits.length).toBeGreaterThan(0);
    }
  });
  it('la ficha dice las frecuencias que tiene el modelo, y ningún caso trae escrita la aireación', () => {
    const c = caseById('patient-2');
    const vitals = Object.fromEntries(c.vitals);
    expect(vitals['Frecuencia cardiaca']).toBe(`${c.patient().heartRateBpm} lpm`);
    expect(vitals['Frecuencia respiratoria']).toBe(`${c.patient().respiratoryRateMin}/min`);
    expect(c.patient().position).toBe('sitting');
    for (const x of CASES) expect(x.patient().lung).toBeUndefined();
  });
});
