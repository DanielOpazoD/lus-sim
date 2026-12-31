import { describe, expect, it, vi } from 'vitest';
import { AnatomyScene } from '../anatomy/scene';
import { SUBPLEURAL_TRAPS } from '../anatomy/organs/subpleural';
import { describeSite, describeUnread, Exam, worse } from '../app/exam';
import { caseEvidence } from '../app/caseEvidence';
import { nearestSite, observe, observeAt } from '../app/heartFailure';
import { locateProbe, spanPhi, zoneAt, zoneCenter, zoneHeights, zoneSpan } from '../app/probeLocation';
import type { Simulator } from '../app/simulator';
import { ZoneGuide } from '../app/zoneGuide';
import { caseById } from '../cases';
import {
  evaluateProtocol,
  PROTOCOLS,
  protocolById,
  protocolSites,
  siteKey,
  siteScore,
  type SiteObservation,
  type Zone,
} from '../lus/protocols';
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

describe('La base del cuello (decisión 87)', () => {
  const { scene } = simOf('patient-1');
  const corner = (id: string, along: number, down: number) => {
    const span = zoneSpan(
      scene,
      protocolById('lus12').zones.find((z) => z.id === id)!,
    );
    const theta = span.thetaMin + along * (span.thetaMax - span.thetaMin);
    const [top, bottom] = zoneHeights(scene, span, theta);
    return locateProbe(scene, { phi: spanPhi(span, theta), z: top + down * (bottom - top) });
  };
  const tissue = (place: ReturnType<typeof corner>, airMm: number, count = 0, effusion = false) =>
    observeAt(place, {
      clip: { count, confluent: false, visibleMm: airMm, whiteFraction: 0, saturated: false },
      solid: { lines: [], surfaceMm: [], airMm, tissueMm: 19, fluidMm: effusion ? 5 : 0, consolidation: true, effusion },
      sliding: { state: 'present', slidingMm: 40, stillMm: 0, blocks: [] },
    } as unknown as Parameters<typeof observeAt>[1]);

  it('en el borde superior de D1 e I1 no hay consolidación ni derrame: se lee el pulmón de al lado', () => {
    for (const id of ['left-ant-sup', 'right-ant-sup'])
      for (const [along, down] of [
        [0.03, 0],
        [0.06, 0],
        [0.06, 0.04],
        [0.5, 0.02],
      ] as const) {
        const at = corner(id, along, down);
        expect(tissue(at, 44), `${id} ${along} ${down}`).toMatchObject({ consolidation: false, count: 0, sliding: 'present' });
        expect(tissue(at, 44, 4).count).toBe(4);
        expect(tissue(at, 44, 0, true)).toMatchObject({ effusion: false, consolidation: false, count: 0 });
        // sin pulmón bastante al lado no hay un 0: solo se ve tejido
        expect(tissue(at, 5)).toMatchObject({ consolidation: false, unread: 'tissue', count: NaN });
      }
  });
  it('en el primer espacio y en las demás zonas, sí lo es', () => {
    for (const id of ['left-ant-sup', 'right-ant-sup'])
      expect(tissue(corner(id, 0.06, 0.2), 44, 0, true), id).toMatchObject({ consolidation: true, effusion: true });
    for (const id of ['right-ant-inf', 'right-lat-sup', 'right-post-sup', 'right-post-bas'])
      expect(tissue(corner(id, 0.06, 0), 44).consolidation, id).toBe(true);
  });
});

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
      detail: expect.stringMatching(/^La más próxima, [DI]\d .+: .+ cm en sentido/) as string,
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
  it('el movimiento conserva una petición de medida, pero ni reiniciar ni volver al protocolo anterior la recuperan', () => {
    const { exam, goTo, live } = setup('patient-1');
    const first = exam.measurementGuard();
    goTo('right-lat-bas');
    exam.setTarget('right-lat-bas');
    expect(first()).toBe(true);
    exam.setProtocol('stress4');
    exam.setProtocol('lus12');
    expect(first()).toBe(false);
    const beforeReset = exam.measurementGuard();
    exam.start();
    expect(beforeReset()).toBe(false);
    const beforeClear = exam.measurementGuard();
    exam.clear();
    expect(beforeClear()).toBe(false);
    const beforeChange = exam.measurementGuard();
    live.sim = simOf('patient-2');
    expect(beforeChange()).toBe(false);
    expect(exam.measurementGuard()()).toBe(true);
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
  const lus12 = (id: string): Zone => protocolById('lus12').zones.find((z) => z.id === id)!;
  it('lo que no se puede leer dice por qué y qué hacer; el órgano es el de su lado', () => {
    const o = (unread: NonNullable<SiteObservation['unread']>): SiteObservation => ({ count: NaN, confluent: false, unread });
    expect(describeUnread(o('tissue'), lus12('right-lat-bas')).finding).toBe('¿Consolidación o hígado?');
    expect(describeUnread(o('tissue'), lus12('left-post-bas')).finding).toBe('¿Consolidación o bazo?');
    // cada motivo, con su título y con lo que hay que hacer
    const what = {
      tissue: 'Identifica el diafragma',
      oblique: 'perpendicular a la pleura',
      noPleura: 'espacio intercostal',
      depth: 'aumenta la profundidad',
      effusion: 'busca otro espacio',
      dark: 'aumenta la ganancia',
      bright: 'reduce la ganancia',
    } as const;
    const all = (Object.keys(what) as (keyof typeof what)[]).map((k) => ({
      ...describeUnread(o(k), lus12('right-lat-bas')),
      todo: what[k],
    }));
    expect(new Set(all.map((x) => x.finding)).size).toBe(all.length);
    const high = { ...describeUnread(o('tissue'), lus12('left-ant-sup')), todo: 'Busca un broncograma aéreo' };
    for (const { finding, detail, todo } of [...all, high]) {
      expect(detail).toContain(todo);
      // en la tarjeta del teléfono: un renglón y dos o tres
      expect(finding.length, finding).toBeLessThanOrEqual(26);
      expect(detail.length, detail).toBeLessThanOrEqual(100);
    }
  });
  it('en las zonas de arriba el tejido no puede ser hígado ni bazo: no pregunta cuál es', () => {
    const o: SiteObservation = { count: NaN, confluent: false, unread: 'tissue' };
    for (const z of protocolById('lus12').zones) {
      const { finding, detail } = describeUnread(o, z);
      const organ = z.id === 'left-ant-inf' ? 'o víscera' : z.side === 'right' ? 'o hígado' : 'o bazo';
      expect(finding, z.id).toBe(z.id.endsWith('-sup') ? '¿Consolidación?' : `¿Consolidación ${organ}?`);
      expect(finding.length, finding).toBeLessThanOrEqual(26);
      expect(detail.length, detail).toBeLessThanOrEqual(100);
      // en la pantalla «encima» y «subir» se leen como hondura: se dice con el cuerpo
      expect(detail, z.id).not.toMatch(/encima|debajo|sube|a la derecha de la imagen/);
    }
  });
  it('240: separa el método de la lectura breve sin omitir otros signos', () => {
    const o = { count: 8, coverage: 0.15, centralCount: 3, confluent: false, irregularPleura: true };
    const simple = describeSite(o, true);
    expect(simple.detail).toBe('8 líneas B en el campo · línea pleural irregular');
    expect(simple.method).toContain('15 % de pleura visible ocupada · 3 en la ventana central');
    const mixed = describeSite({ count: 6, confluent: true, coverage: 0.4 }, true);
    expect(mixed.detail).toBe('estimación de 6 líneas B');
    expect(mixed.method).toContain('40 %');
    expect(mixed.method).toContain('por 10');
    expect(mixed.method).toContain('LUS LAB');
    expect(describeSite({ ...o, consolidation: true }, true).method).toBeUndefined();
    expect(describeSite({ count: 0, confluent: false }, true).method).toBeUndefined();
  });
  it('el derrame y la pleura irregular se dicen; sin líneas B, son el hallazgo', () => {
    const base = { count: 0, confluent: false, coverage: 0 };
    expect(describeSite({ ...base, effusion: true, irregularPleura: true })).toEqual({
      finding: 'Derrame pleural',
      detail: 'ninguna línea B · línea pleural irregular',
    });
    expect(describeSite({ ...base, irregularPleura: true }).finding).toBe('Línea pleural irregular');
    const lines = describeSite({ count: 4, confluent: false, coverage: 0.3, irregularPleura: true });
    expect(lines).toEqual({
      finding: 'Líneas B separadas',
      detail: '4 líneas B en el campo (30 % de pleura visible ocupada) · línea pleural irregular',
    });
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
    expect(first).toMatchObject({ status: 'unreadable', finding: '¿Consolidación o hígado?' });
    expect(first.value).not.toBe(0);
    next = { count: 0, confluent: false, coverage: 0, consolidation: true };
    expect(exam.measure(false)).toMatchObject({ status: 'measured', value: 3, finding: 'Consolidación' });
    next = { count: NaN, confluent: false, unread: 'dark' };
    exam.measure(false);
    expect([...exam.student.values()][0].consolidation).toBe(true);
  });

  it('juntar dos clips no inventa un grado: el del peor de los dos, con el mayor conteo', () => {
    const clip = (count: number, coverage: number, more: Partial<SiteObservation> = {}): SiteObservation => ({
      count,
      confluent: false,
      coverage,
      ...more,
    });
    // los dos casos vistos en la aplicación: grado 0 con mucha pleura y grado 1 con más líneas y menos pleura daban un 2
    expect(siteScore(worse(clip(2, 0.72), clip(6, 0.44)))).toBe(1);
    expect(siteScore(worse(clip(4, 0.17), clip(2, 0.71)))).toBe(1);
    expect(worse(clip(2, 0.72), clip(6, 0.44)).count).toBe(6);
    // cualquier par, en cualquier orden, con cualquier hallazgo y con clips sin leer
    let seed = 7;
    const rnd = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const any = (): SiteObservation =>
      rnd() < 0.1
        ? clip(NaN, NaN, { consolidation: rnd() < 0.5 })
        : clip(Math.floor(rnd() * 11), rnd(), { confluent: rnd() < 0.1, consolidation: rnd() < 0.1 });
    for (let k = 0; k < 20_000; k++) {
      const [a, b] = [any(), any()];
      const [ab, ba] = [worse(a, b), worse(b, a)];
      expect(siteScore(ab), JSON.stringify([a, b])).toBe(Math.max(siteScore(a), siteScore(b)));
      expect(siteScore(ba)).toBe(siteScore(ab));
      const counts = [a.count, b.count].filter(Number.isFinite);
      if (counts.length) expect(ab.count).toBe(Math.max(...counts));
      else expect(ab.count).toBeNaN();
    }
  });
  it.each(['right', 'left'] as const)('el retorno desde estrés conserva la zona de la sonda y el total en el lado %s', (side) => {
    const { exam, live, guide, goTo } = setup('patient-2');
    const anterior = side + '-ant-sup';
    exam.start();
    exam.setProtocol('stress4');
    // la piel de D1 que el protocolo de estrés da a su sitio de la axilar anterior
    const { scene, pose } = live.sim;
    const span = zoneSpan(scene, lus12(anterior));
    const shared = [0.7, 0.8, 0.9, 0.95].flatMap((a) =>
      [0.3, 0.5, 0.7, 0.9].map((b) => {
        const theta = span.thetaMin + a * (span.thetaMax - span.thetaMin);
        const [top, bottom] = zoneHeights(scene, span, theta);
        return { phi: spanPhi(span, theta), z: top + b * (bottom - top) };
      }),
    );
    const at = shared.find((p) => {
      Object.assign(pose, p);
      return zoneAt(scene, protocolById('lus12'), pose)?.id === anterior && nearestSite(live.sim, exam.protocol);
    });
    expect(at, 'no hay piel de D1 en los 4 sitios de estrés').toBeDefined();
    expect(exam.measure(false).status).toBe('measured');
    const measured = (): string[] => exam.lusResult().zones.flatMap((r) => (r.value === null ? [] : [r.zone.id]));
    expect(measured()).toEqual([anterior]);
    const stress = exam.result();
    // Repetir exactamente ahí con el esquema de ocho zonas conserva una sola contribución al total.
    exam.setProtocol('zones8count');
    expect([...guide.values.keys()]).toEqual([anterior]);
    expect(exam.measure(false).zone?.id).toBe(anterior);
    expect(exam.result().total).toBe(4);
    expect(exam.result().flags).toEqual([exam.protocol.flags[0].label]);
    exam.setProtocol('zones8score');
    expect(exam.result().total).toBe(1);
    expect([...guide.values.keys()]).toEqual([anterior]);
    exam.setProtocol('lus12');
    expect(exam.result()).toEqual(exam.lusResult());
    expect([...guide.values.keys()]).toEqual([anterior]);
    expect(exam.result().total).toBe(1);
    exam.setProtocol('stress4');
    expect(exam.result()).toEqual(stress);
    exam.setProtocol('lus12');
    goTo(anterior);
    expect(exam.measure(false).next?.id).toBe(side + '-ant-inf');
    expect(exam.result()).toEqual(exam.lusResult());
    expect(exam.result().total).toBe(1);
    exam.clear();
    expect(measured()).toEqual([]);
    for (const protocol of PROTOCOLS) {
      exam.setProtocol(protocol.id);
      expect(exam.student.size).toBe(0);
    }
  });
  it('los cuatro sitios de estrés requieren llegar a su ventana del tercer espacio', () => {
    const { exam, live, goTo } = setup('patient-2', 0);
    const { scene, pose } = live.sim;
    const stress = protocolById('stress4');
    // El esquema LUS representa el segundo espacio lateral por un sitio del tercero.
    for (const side of ['right', 'left']) {
      const span = zoneSpan(scene, lus12(side + '-lat-sup'));
      for (const a of [0.03, 0.15]) {
        const theta = span.thetaMin + a * (span.thetaMax - span.thetaMin);
        const [top, bottom] = zoneHeights(scene, span, theta);
        Object.assign(pose, { phi: spanPhi(span, theta), z: top + 0.05 * (bottom - top) });
        expect(locateProbe(scene, pose).ics).toBe(2);
        expect(nearestSite(live.sim, stress)).toBeNull();
        expect(exam.measure(false).value).toBe(0);
      }
    }
    expect(exam.student.size).toBe(4);
    exam.setProtocol('stress4');
    expect(exam.result()).toMatchObject({ complete: false, band: null, evaluable: { right: 0, left: 0 } });
    // En los sitios correctos, otro protocolo sí puede compartir sus clips.
    for (const zone of stress.zones) {
      goTo(zone.id);
      exam.setProtocol('blue28');
      expect(exam.measure(false).value).toBe(0);
      exam.setProtocol('stress4');
    }
    expect(exam.result()).toMatchObject({ complete: true, band: stress.bands[0].label });
  });
  it('la tolerancia manual de 15 mm no transfiere observaciones fuera de las zonas de estrés', () => {
    const { exam, live } = setup('patient-2', 0);
    const stress = protocolById('stress4');
    exam.setProtocol('blue28');
    Object.assign(live.sim.pose, { yaw: Math.PI / 2 });
    // Cuatro posiciones sobre el límite costal de ambos lados, vecinas al tercer espacio.
    for (const [phi, z] of [
      [2.788893572, 70.254892],
      [3.089592654, 116.754222],
      [0.352699082, 70.254892],
      [0.052, 116.754222],
    ]) {
      Object.assign(live.sim.pose, { phi, z });
      expect(zoneAt(live.sim.scene, stress, live.sim.pose)).toBeNull();
      expect(nearestSite(live.sim, stress)).not.toBeNull();
      expect(exam.measure(false).status).toBe('measured');
    }
    exam.setProtocol('stress4');
    expect(exam.student.size).toBe(0);
    expect(exam.result().band).toBeNull();
    expect(exam.measure(false).status).toBe('measured');
    expect(exam.student.size).toBe(1);
  });
  it('un barrido ideal longitudinal no sustituye al intercostal, aunque compartan sitios', async () => {
    const { exam } = setup('patient-2');
    const sweep = vi.spyOn(await import('../app/heartFailure'), 'measureProtocol').mockImplementation((_, p) => {
      const sites = protocolSites(p).map((site) => ({ site, observation: { count: 0, confluent: false }, counts: [0] }));
      return { sites, result: evaluateProtocol(p, new Map(sites.map((s) => [siteKey(s.site), s.observation]))) };
    });
    try {
      exam.measureTruth();
      expect(exam.truthResult()?.complete).toBe(true);
      exam.setProtocol('zones8count');
      expect(exam.truthResult()?.complete).toBe(true);
      exam.setProtocol('stress4');
      expect(exam.truthResult()).toBeNull();
      exam.setProtocol('lus12');
      expect(exam.truthResult()?.complete).toBe(true);
      expect(sweep).toHaveBeenCalledOnce();
      exam.clear();
      expect(exam.truthResult()).toBeNull();
    } finally {
      sweep.mockRestore();
    }
  });
  it('con las 12 zonas, lo que se concluye es lo mismo que enseña el riel', () => {
    const { exam, goTo } = setup('patient-2');
    exam.start();
    for (const id of ['right-ant-inf', 'left-lat-bas', 'left-post-sup']) {
      goTo(id);
      exam.measure(false);
    }
    expect(exam.lusResult()).toEqual(exam.result());
  });
  it('los protocolos que cuentan: ni la consolidación vale 0 ni un derrame que tapa el pulmón se queda sin decir', () => {
    const live = { sim: simOf('patient-3') };
    let next: SiteObservation = { count: 0, confluent: false, coverage: 0, consolidation: true };
    const exam = new Exam(
      () => live.sim,
      new ZoneGuide(),
      caseById('patient-3'),
      (sim, protocol) => {
        const site = nearestSite(sim, protocol);
        return site && { site, observation: next, counts: [0] };
      },
    );
    const goTo = (k: number): void => {
      const z = exam.protocol.zones[k];
      Object.assign(live.sim.pose, zoneCenter(live.sim.scene, zoneSpan(live.sim.scene, z)));
    };
    exam.setProtocol('zones8count');
    goTo(0);
    const solid = exam.measure(false);
    expect(solid).toMatchObject({ status: 'measured', value: 'NE', finding: 'Consolidación' });
    expect(solid.detail).toContain('este protocolo no cuenta la consolidación');
    // con tres líneas B la zona ya es positiva, y se cuenta
    goTo(1);
    next = { count: 4, confluent: false, coverage: 0.3, consolidation: true };
    const both = exam.measure(false);
    expect(both.value).toBe(4);
    expect(both.detail).not.toContain('no cuenta');
    goTo(2);
    next = { count: NaN, confluent: false, effusion: true, unread: 'effusion' };
    expect(exam.measure(false)).toMatchObject({ status: 'measured', value: 'NE', finding: 'Derrame pleural' });
    // en el puntaje de 12 zonas la consolidación es un 3, y ese derrame deja la zona sin medir
    exam.setProtocol('lus12');
    goTo(0);
    expect(exam.measure(false)).toMatchObject({ status: 'unreadable', finding: 'Derrame pleural' });
    next = { count: 0, confluent: false, coverage: 0, consolidation: true };
    const graded = exam.measure(false);
    expect(graded.value).toBe(3);
    expect(graded.detail).not.toContain('no cuenta');
  });
});

describe('Calidad de la evidencia de movilidad del caso de SDRA', () => {
  it.each(['medición de zona', 'BLUE'])('un clip sin profundidad suficiente en D1 no acredita el SDRA desde %s', (via) => {
    const sim = simOf('patient-7');
    let observation: SiteObservation = { count: 4, confluent: false, sliding: 'present' };
    const exam = new Exam(
      () => sim,
      new ZoneGuide(),
      caseById('patient-7'),
      (s, p) => {
        const site = nearestSite(s, p);
        return site && { site, observation, counts: [observation.count] };
      },
    );
    exam.start();
    const goTo = (id: string) => {
      const zone = exam.protocol.zones.find((z) => z.id === id)!;
      Object.assign(sim.pose, zoneCenter(sim.scene, zoneSpan(sim.scene, zone)));
    };
    const evidence = () => caseEvidence(exam.case.proof, exam.lusResult().zones, (id) => exam.signs(id)).status;
    for (const id of ['right-lat-bas', 'right-post-bas', 'left-lat-bas', 'left-post-bas']) {
      goTo(id);
      expect(exam.measure(false).status).toBe('measured');
    }
    expect(evidence()).toBe('missing');
    const anterior = 'right-ant-sup';
    goTo(anterior);
    const before = exam.lusResult().total;
    const clip = (mm: number) =>
      observe({
        clip: { count: 0, confluent: false, visibleMm: mm, whiteFraction: 0, saturated: false },
        solid: { lines: [], surfaceMm: [], airMm: mm, tissueMm: 0, fluidMm: 0, shallow: mm === 0 },
        sliding: { state: 'absent', slidingMm: 0, stillMm: 40, blocks: [] },
      } as unknown as Parameters<typeof observe>[0]);
    const sample = (mm: number) => {
      observation = clip(mm);
      if (via === 'BLUE') exam.look();
      else expect(exam.measure(false).status).toBe(mm ? 'measured' : 'unreadable');
    };
    sample(0);
    expect(observation.unread).toBe('depth');
    expect(evidence()).toBe('missing');
    expect(exam.signs(anterior).has('noSliding')).toBe(false);
    expect(exam.lusResult().total).toBe(before);
    sample(50);
    expect(observation.unread).toBe('air');
    expect(evidence()).toBe('supported');
    expect(exam.signs(anterior).has('noSliding')).toBe(true);
    sample(0);
    expect(evidence()).toBe('supported');
    expect(exam.lusResult().total).toBe(before);
  });
});

describe('Registro clínico sin grado', () => {
  it.each([1, 2])('conserva el recuento de líneas B aisladas (%i) en cualquier orden de adquisición', (count) => {
    const a: SiteObservation = { count: NaN, confluent: false, unread: 'air', sliding: 'absent' };
    const b: SiteObservation = { count, confluent: false, sliding: 'absent' };
    const c: SiteObservation = { count: 0, confluent: false, sliding: 'present' };
    const p = protocolById('stress4');
    for (const clips of [
      [a, b, c],
      [b, a, c],
      [a, c, b],
      [c, a, b],
      [b, c, a],
      [c, b, a],
    ]) {
      const site = clips.reduce(worse);
      expect(site).toMatchObject({ count, sliding: 'absent' });
      expect(siteScore(site)).toBe(0);
      const result = evaluateProtocol(p, new Map(protocolSites(p).map((s, i) => [siteKey(s), i ? c : site])));
      expect(result.total).toBe(count);
      expect(result.band).toBe(p.bands[count - 1].label);
    }
  });
  it.each(['zona', 'BLUE'])('una ventana con profundidad insuficiente no acredita irregularidad pleural desde %s', (via) => {
    const sim = simOf('patient-4');
    const c = caseById('patient-4');
    let observation: SiteObservation = { count: NaN, confluent: false, unread: 'depth', irregularPleura: true };
    const exam = new Exam(
      () => sim,
      new ZoneGuide(),
      c,
      (s, p) => {
        const site = nearestSite(s, p);
        return site && { site, observation, counts: [observation.count] };
      },
    );
    const zone = exam.protocol.zones.find((z) => z.id === 'left-post-sup')!;
    Object.assign(sim.pose, zoneCenter(sim.scene, zoneSpan(sim.scene, zone)));
    const read = () => (via === 'BLUE' ? exam.look() : exam.measure(false));
    const shallow = observation;
    read();
    expect(exam.signs(zone.id).size).toBe(0);
    expect(exam.hasRecords).toBe(false);
    observation = { count: 0, confluent: false, irregularPleura: true, sliding: 'present' };
    read();
    expect(exam.signs(zone.id)).toContain('irregularPleura');
    observation = shallow;
    read();
    expect(exam.signs(zone.id)).toContain('irregularPleura');
    expect(exam.lusResult().zones.find((z) => z.zone === zone)?.value).toBe(0);
  });
  it('una pleura inmóvil y otro clip de grado cero sin movilidad valorable conservan la exclusión por derrame', () => {
    const air: SiteObservation = { count: NaN, confluent: false, unread: 'air', sliding: 'absent' };
    const wet = { count: 0, confluent: false, effusion: true };
    for (const both of [worse(air, wet), worse(wet, air)]) {
      expect(both).toMatchObject({ unread: 'air', effusion: true });
      const repeated = worse(both, { count: 4, confluent: false });
      const p = protocolById('zones8count');
      expect(evaluateProtocol(p, new Map([[siteKey(p.zones[3].sites[0]), repeated]])).zones[3].value).toBe('NE');
    }
  });
  it.each(['zona', 'BLUE'])('conserva el derrame complejo en D4 sin confundirlo con un grado o una lectura fallida desde %s', (via) => {
    const sim = simOf('patient-6');
    const c = caseById('patient-6');
    let observation: SiteObservation = { count: NaN, confluent: false, unread: 'depth' };
    const guide = new ZoneGuide();
    const exam = new Exam(
      () => sim,
      guide,
      c,
      (s, p) => {
        const site = nearestSite(s, p);
        return site && { site, observation, counts: [observation.count] };
      },
    );
    if (via === 'BLUE') exam.setProtocol('stress4');
    Object.assign(
      sim.pose,
      zoneCenter(
        sim.scene,
        zoneSpan(
          sim.scene,
          protocolById('lus12').zones.find((z) => z.id === 'right-lat-bas')!,
        ),
      ),
    );
    const read = () => (via === 'BLUE' ? exam.look() : exam.measure(false));
    const zones = () => exam.lusResult().zones;
    const registered = () => zones().filter((z) => exam.recorded(z));
    read();
    expect(registered()).toHaveLength(0);
    expect(exam.hasRecords).toBe(false);
    observation = { count: NaN, confluent: false, effusion: true, complexEffusion: true, septated: true, unread: 'effusion' };
    read();
    expect(exam.hasRecords).toBe(true);
    const lus = protocolById('lus12');
    const site = nearestSite(sim, lus)!;
    expect(protocolSites(lus).filter((s) => exam.hasSignAt(s))).toEqual([site]);
    exam.setProtocol('lus12');
    expect(guide.values.get('right-lat-bas')).toBe('NE');
    expect(registered()).toMatchObject([{ zone: { id: 'right-lat-bas' }, value: null }]);
    expect(caseEvidence(c.proof, zones(), (id) => exam.signs(id)).status).toBe('supported');
    expect(exam.lusResult().complete).toBe(false);
    observation = { count: 0, confluent: false, sliding: 'present' };
    read();
    expect(registered()).toMatchObject([{ zone: { id: 'right-lat-bas' }, value: 0 }]);
    expect(exam.signs('right-lat-bas')).toContain('complexEffusion');
    exam.setTarget(null);
    expect(guide.values.get('right-lat-bas')).toBe(0);
    for (const id of ['zones8count', 'zones8score', 'zones4platz'] as const) {
      exam.setProtocol(id);
      const basal = () => exam.result().zones.find((z) => z.zone.id === 'right-lat-bas')!;
      expect(basal().value).toBe('NE');
      expect(exam.measure(false).value).toBe('NE');
      expect(registered()).toMatchObject([{ zone: { id: 'right-lat-bas' }, value: 0 }]);
    }
    exam.clear();
    expect(exam.hasSignAt(site)).toBe(false);
    expect(registered()).toHaveLength(0);
    expect(exam.hasRecords).toBe(false);
  });
});
