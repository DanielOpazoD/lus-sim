import { describe, expect, it } from 'vitest';
import { AnatomyScene } from '../anatomy/scene';
import { SUBPLEURAL_TRAPS } from '../anatomy/organs/subpleural';
import { Exam } from '../app/exam';
import { nearestSite } from '../app/heartFailure';
import { zoneCenter, zoneSpan } from '../app/probeLocation';
import type { Simulator } from '../app/simulator';
import { ZoneGuide } from '../app/zoneGuide';
import { caseById } from '../cases';
import { defaultPose } from '../probe/probe';

/** El simulador sin GPU: el paciente de un caso y su escena. */
function simOf(id: string): Simulator {
  const patient = caseById(id).patient();
  const sim = { patient, scene: new AnatomyScene(patient), pose: defaultPose(), sample: { t: 0 } };
  return sim as unknown as Simulator;
}
/** El examen con un detector que siempre cuenta lo mismo en el sitio bajo la sonda. */
function setup(id: string, count = 4) {
  const live = { sim: simOf(id) };
  const guide = new ZoneGuide();
  const exam = new Exam(
    () => live.sim,
    guide,
    caseById(id),
    (sim, protocol) => {
      const site = nearestSite(sim, protocol);
      return site && { site, observation: { count, confluent: false }, counts: [count] };
    },
  );
  const goTo = (zone: string) => {
    const z = exam.protocol.zones.find((x) => x.id === zone)!;
    Object.assign(live.sim.pose, zoneCenter(live.sim.scene, zoneSpan(live.sim.scene, z)));
  };
  return { live, guide, exam, goTo };
}

describe('El examen de un paciente (decisión 58)', () => {
  it('el paciente 2 empieza con el agua en equilibrio; el 1, con el pulmón normal', () => {
    const { live, exam } = setup('patient-2');
    exam.start();
    const e = exam.water.evlwi();
    expect(e.now).toBeCloseTo(e.steady, 6);
    expect(Math.min(...live.sim.patient.lung!.gas)).toBeLessThan(SUBPLEURAL_TRAPS.params.septalOnsetGas.value);
    live.sim = simOf('patient-1');
    exam.start(caseById('patient-1'));
    expect(live.sim.patient.lung).toBeUndefined();
    expect(exam.water.input).toBeNull();
  });
  it('medir marca la zona y propone la siguiente sin medir, hasta completarlas', () => {
    const { exam, guide, goTo } = setup('patient-2');
    exam.start();
    const ids = exam.protocol.zones.map((z) => z.id);
    // se empieza por la tercera: al llegar al final sigue por las que quedaron atrás
    const order = [...ids.slice(2), ...ids.slice(0, 2)];
    for (const [k, id] of order.entries()) {
      goTo(id);
      const text = exam.measure(false);
      expect(text).toContain('4 líneas B');
      expect(guide.done.size).toBe(k + 1);
      expect(guide.target).toBe(order[k + 1] ?? null);
    }
    expect(exam.measure(false)).toContain('Zonas completas');
    expect(exam.result().complete || exam.result().evaluable.right + exam.result().evaluable.left === 8).toBe(true);
    exam.clear();
    expect(guide.done.size).toBe(0);
    expect(guide.target).toBeNull();
  });
  it('congelada, fuera de las zonas o con la ganancia saturada no registra una medida que no tiene', () => {
    const { exam, guide, goTo, live } = setup('patient-2');
    exam.start();
    goTo('right-ant-sup');
    expect(exam.measure(true)).toContain('congelada');
    Object.assign(live.sim.pose, { phi: Math.PI / 2, z: 40 });
    expect(exam.measure(false)).toMatch(/fuera de las zonas\. La más próxima, [DI]\d .+: .+ cm hacia/);
    expect(guide.done.size).toBe(0);
    const blind = setup('patient-2', NaN);
    blind.goTo('right-ant-sup');
    expect(blind.exam.measure(false)).toContain('no se puede contar');
    expect(blind.guide.target).toBe('right-ant-sup');
  });
  it('«Restablecer paciente» vuelve a la causa del caso, aunque el docente la hubiera cambiado, y borra lo medido', () => {
    const { exam, guide, goTo, live } = setup('patient-2');
    exam.start();
    const before = exam.water.evlwi().now;
    goTo('right-ant-sup');
    exam.measure(false);
    exam.water.reset();
    live.sim = simOf('patient-2');
    exam.start();
    expect(exam.water.evlwi().now).toBeCloseTo(before, 6);
    expect(guide.done.size).toBe(0);
  });
});
