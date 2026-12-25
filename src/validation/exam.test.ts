import { describe, expect, it } from 'vitest';
import { AnatomyScene } from '../anatomy/scene';
import { SUBPLEURAL_TRAPS } from '../anatomy/organs/subpleural';
import { describeSite, describeUnread, Exam } from '../app/exam';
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
      expect(exam.measure(false)).toMatchObject({ status: 'measured', value: 1, zone: { id }, finding: 'Líneas B separadas' });
      expect(guide.values.size).toBe(k + 1);
      expect(guide.target).toBe(order[k + 1] ?? null);
    }
    expect(exam.measure(false).next).toBeNull();
    expect(exam.result()).toMatchObject({ complete: true, total: 12, evaluable: { right: 6, left: 6 } });
    exam.clear();
    expect(guide.values.size).toBe(0);
    expect(guide.target).toBeNull();
  });
  it('la zona vale su peor clip: ni otro espacio ni repetir en el mismo borran el anterior; uno ilegible no cuenta', () => {
    const live = { sim: simOf('patient-2') };
    let count = NaN;
    let ics = 0;
    const guide = new ZoneGuide();
    const exam = new Exam(
      () => live.sim,
      guide,
      caseById('patient-2'),
      (sim, protocol) => {
        const site = nearestSite(sim, protocol)!;
        ics = site.ics;
        return { site, observation: { count, confluent: false }, counts: [count] };
      },
    );
    exam.setProtocol('zones8count');
    const clip = (n: number, z: number) => {
      count = n;
      Object.assign(live.sim.pose, { phi: 2.769, z });
      const { status, zone } = exam.measure(false);
      return { status, zone: zone?.id, value: exam.result().zones.find((r) => r.zone.id === 'right-lat-bas')!.value };
    };
    expect(clip(NaN, 21.2)).toMatchObject({ value: null, status: 'unreadable' });
    // tres espacios de D4 junto a la axilar anterior: a los tres, en línea recta, el sitio más próximo es el del 6.º
    for (const [n, z, site] of [
      [8, 21.2, 5],
      [3, -8.5, 6],
      [0, -38.8, 6],
      [4, 21.2, 5],
      [NaN, 21.2, 5],
    ] as const) {
      expect(clip(n, z)).toMatchObject({ zone: 'right-lat-bas', value: 8 });
      expect(ics).toBe(site);
    }
    expect([...guide.values.keys()]).toEqual(['right-lat-bas']);
  });
  it('una consolidación vale 3 aunque no se puedan contar líneas B, y el derrame se dice sin quitarle el grado', () => {
    const live = { sim: simOf('patient-2') };
    const observation = { count: NaN, confluent: false, consolidation: true, effusion: true };
    const exam = new Exam(
      () => live.sim,
      new ZoneGuide(),
      caseById('patient-2'),
      (sim, protocol) => ({ site: nearestSite(sim, protocol)!, observation, counts: [NaN] }),
    );
    const zone = exam.protocol.zones.find((z) => z.id === 'right-post-bas')!;
    Object.assign(live.sim.pose, zoneCenter(live.sim.scene, zoneSpan(live.sim.scene, zone)));
    expect(exam.measure(false)).toMatchObject({ status: 'measured', value: 3, zone, finding: 'Consolidación' });
    expect(describeSite(observation).detail).toContain('derrame');
  });
  it('congelada, fuera de las zonas o con la ganancia saturada no registra una medida que no tiene', () => {
    const { exam, guide, goTo, live } = setup('patient-2');
    exam.start();
    goTo('right-ant-sup');
    expect(exam.measure(true).status).toBe('frozen');
    Object.assign(live.sim.pose, { phi: Math.PI / 2, z: 40 });
    expect(exam.measure(false)).toMatchObject({
      status: 'outside',
      detail: expect.stringMatching(/^La más próxima, [DI]\d .+: .+ cm hacia/) as string,
    });
    expect(guide.values.size).toBe(0);
    const blind = setup('patient-2', NaN);
    blind.goTo('right-ant-sup');
    expect(blind.exam.measure(false).status).toBe('unreadable');
    expect(blind.guide.target).toBe('right-ant-sup');
    expect(blind.guide.values.size).toBe(0);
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
    expect(guide.values.size).toBe(0);
  });
  it('restablecido acostado, conserva la postura y el agua de cuando llegó: no amanece con el pulmón de delante seco', () => {
    const { exam, live } = setup('patient-2');
    exam.start();
    const gas = [...live.sim.patient.lung!.gas];
    live.sim = simOf('patient-2');
    live.sim.patient.position = 'supine';
    exam.start();
    expect(live.sim.patient.position).toBe('supine');
    expect(live.sim.patient.lung!.gas).toHaveLength(gas.length);
    expect(Math.max(...gas.map((g, i) => Math.abs(g - live.sim.patient.lung!.gas[i])))).toBeLessThan(1e-6);
  });
  it('otro paciente empieza con las 12 zonas; restablecer el mismo conserva el protocolo del docente', () => {
    const { exam, guide, live } = setup('patient-1');
    exam.start();
    exam.setProtocol('zones4platz');
    exam.start();
    expect(guide.protocol).toBe('zones4platz');
    live.sim = simOf('patient-2');
    exam.start(caseById('patient-2'));
    expect(guide.protocol).toBe('lus12');
  });
  it('lo que no se puede leer dice por qué y qué hacer; el órgano es el de su lado', () => {
    const o = (unread: 'bright' | 'dark' | 'noPleura' | 'tissue' | 'oblique') => ({ count: NaN, confluent: false, unread });
    expect(describeUnread(o('tissue'), 'right').finding).toBe('Tejido: ¿pulmón o hígado?');
    expect(describeUnread(o('tissue'), 'left').finding).toBe('Tejido: ¿pulmón o bazo?');
    expect(describeUnread(o('tissue'), 'left').detail).toContain('bazo');
    expect(describeUnread(o('oblique'), 'right').detail).toContain('enderézala');
    expect(describeUnread(o('noPleura'), 'right').finding).toBe('No se ve la pleura');
    expect(describeUnread(o('dark'), 'right').detail).toContain('sube la ganancia');
    expect(describeUnread(o('bright'), 'right').detail).toContain('bájala');
  });
  it('el derrame y la pleura irregular se dicen; sin líneas B, son el hallazgo', () => {
    const base = { count: 0, confluent: false, coverage: 0 };
    expect(describeSite({ ...base, effusion: true, irregularPleura: true })).toEqual({
      finding: 'Derrame',
      detail: 'ninguna línea B · pleura irregular',
    });
    expect(describeSite({ ...base, irregularPleura: true }).finding).toBe('Pleura irregular');
    const lines = describeSite({ count: 4, confluent: false, coverage: 0.3, irregularPleura: true });
    expect(lines).toEqual({ finding: 'Líneas B separadas', detail: '4 líneas B, 30 % de la pleura · pleura irregular' });
    expect(describeSite({ ...base, consolidation: true }).finding).toBe('Consolidación');
  });
  it('un clip sin leer no borra lo ya medido en ese espacio, ni cuenta como 0', () => {
    const live = { sim: simOf('patient-3') };
    const guide = new ZoneGuide();
    let next: Record<string, unknown> = { count: NaN, confluent: false, unread: 'tissue' };
    const exam = new Exam(
      () => live.sim,
      guide,
      caseById('patient-3'),
      (sim, protocol) => {
        const site = nearestSite(sim, protocol);
        return site && { site, observation: next as never, counts: [0] };
      },
    );
    const z = exam.protocol.zones.find((x) => x.id === 'right-lat-bas')!;
    Object.assign(live.sim.pose, zoneCenter(live.sim.scene, zoneSpan(live.sim.scene, z)));
    const first = exam.measure(false);
    expect(first).toMatchObject({ status: 'unreadable', finding: 'Tejido: ¿pulmón o hígado?' });
    expect(first.value).not.toBe(0);
    next = { count: 0, confluent: false, coverage: 0, consolidation: true };
    expect(exam.measure(false)).toMatchObject({ status: 'measured', value: 3, finding: 'Consolidación' });
    next = { count: NaN, confluent: false, unread: 'dark' };
    exam.measure(false);
    expect([...exam.student.values()][0].consolidation).toBe(true);
  });
});
