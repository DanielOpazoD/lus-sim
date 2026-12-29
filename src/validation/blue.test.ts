import { describe, expect, it } from 'vitest';
import { AnatomyScene } from '../anatomy/scene';
import { BlueExam } from '../app/blueExam';
import { Exam } from '../app/exam';
import { nearestSite } from '../app/heartFailure';
import { zoneAt } from '../app/probeLocation';
import type { Simulator } from '../app/simulator';
import { START_POINTS } from '../app/startPoints';
import { ZoneGuide } from '../app/zoneGuide';
import { caseById } from '../cases';
import { BLUE, blueAccuracy, blueSign, blueState, type BlueFindings, type BluePointId } from '../lus/blue';
import type { SiteObservation } from '../lus/protocols';
import { defaultPatient } from '../physiology/patientState';
import { clampPose, defaultPose, type ProbePose } from '../probe/probe';

/** El protocolo BLUE (decisión 81): las reglas (`lus/blue.ts`) y el examen que las alimenta (`app/blueExam.ts`). El detector y la imagen, en `e2e/blue.spec.ts`. */
const A: SiteObservation = { count: 0, confluent: false, sliding: 'present' };
const UNCERTAIN: SiteObservation = { count: 5, confluent: false, coverage: 0.3 };
const B: SiteObservation = { ...UNCERTAIN, sliding: 'present' };
const STILL: SiteObservation = { count: NaN, confluent: false, unread: 'air', sliding: 'absent' };
const POINT: SiteObservation = { ...STILL, sliding: 'lungPoint' };
const FLUID: SiteObservation = { count: NaN, confluent: false, unread: 'effusion', effusion: true };
const SOLID: SiteObservation = { count: 0, confluent: false, consolidation: true };

const state = (points: Partial<Record<BluePointId, SiteObservation>>, lungPoint: BlueFindings['lungPoint'] = {}) =>
  blueState({ points: new Map(Object.entries(points)) as BlueFindings['points'], lungPoint });
/** Los cuatro puntos de delante: superior e inferior derechos, superior e inferior izquierdos. */
const front = (a: SiteObservation, b: SiteObservation, c: SiteObservation, d: SiteObservation) => ({
  'right-upper': a,
  'right-lower': b,
  'left-upper': c,
  'left-lower': d,
});
const CLEAR = { 'right-plaps': A, 'right-plapsLow': A, 'left-plaps': A, 'left-plapsLow': A };

describe('Los puntos', () => {
  it('la sonda de cada tarjeta BLUE cae en su punto, y los puntos no se pisan', () => {
    const scene = new AnatomyScene(defaultPatient());
    const at = (id: string) =>
      zoneAt(
        scene,
        BLUE,
        START_POINTS.find((s) => s.id === id)!,
      )?.id;
    expect(['blueUpper', 'blueLower', 'plaps', 'blueUpperLeft', 'blueLowerLeft', 'plapsLeft'].map(at)).toEqual([
      'right-upper',
      'right-lower',
      'right-plaps',
      'left-upper',
      'left-lower',
      'left-plaps',
    ]);
  });
});

describe('Lo que dice un punto', () => {
  it('por delante, la letra del protocolo', () => {
    const sign = (o: SiteObservation) => blueSign('upper', o);
    expect([A, B, STILL, POINT, SOLID].map(sign)).toEqual(['A', 'B', 'A′', 'A′', 'C']);
    expect(sign({ ...B, sliding: 'absent' })).toBe('B′');
    for (const count of [1, 2]) {
      const isolated = { count, confluent: false };
      expect(sign({ ...isolated, sliding: 'absent' })).toBe('isolated');
      expect(sign({ ...isolated, sliding: 'present' })).toBe('A');
      expect(sign(isolated)).toBeNull();
      expect(sign({ ...isolated, confluent: true, sliding: 'absent' })).toBe('B′');
    }
    expect(sign({ count: 3, confluent: false, sliding: 'absent' })).toBe('B′');
    expect(sign({ ...A, irregularPleura: true })).toBe('C');
    // decisión 99: el árbol pregunta antes por el deslizamiento; quieta, con líneas B y además irregular (el SDRA), sigue siendo B′
    expect(sign({ ...B, sliding: 'absent', irregularPleura: true })).toBe('B′');
    expect(sign({ ...B, sliding: 'present', irregularPleura: true })).toBe('C');
    // decisión 105: irregular sin saber si se desliza no es un C; con líneas B queda pendiente la movilidad
    expect(sign({ ...UNCERTAIN, irregularPleura: true })).toBe('B?');
    expect(sign({ count: 0, confluent: false, irregularPleura: true })).toBeNull();
    expect(sign({ count: 2, confluent: false, sliding: 'present' })).toBe('A');
  });
  it('sin saber si la pleura se desliza, o sin haber podido leer el clip, no dice nada', () => {
    expect(blueSign('upper', { count: 0, confluent: false })).toBeNull();
    expect(blueSign('upper', { count: NaN, confluent: false, unread: 'noPleura' })).toBeNull();
    expect(blueSign('plaps', { count: NaN, confluent: false, unread: 'tissue' })).toBeNull();
  });
  it('detrás, solo si hay consolidación o derrame: las líneas B no cuentan', () => {
    expect([A, B, FLUID, SOLID].map((o) => blueSign('plaps', o))).toEqual(['clear', 'clear', 'plaps', 'plaps']);
  });
});

describe('El árbol', () => {
  it('empieza por el deslizamiento y pide los cuatro puntos de delante, en orden', () => {
    expect(state({})).toMatchObject({ step: 'front', question: 'sliding', path: [], outcome: null });
    expect(state({}).next!.id).toBe('right-upper');
    expect(state({ 'right-upper': A }).next!.id).toBe('right-lower');
    expect(state({ 'right-upper': A })).toMatchObject({ path: ['sliding'], question: 'front' });
    // un punto que no se pudo leer sigue pendiente
    expect(state({ 'right-upper': { count: NaN, confluent: false, unread: 'dark' } }).next!.id).toBe('right-upper');
  });
  it('líneas B en los dos pulmones, edema; en uno solo, neumonía', () => {
    expect(state(front(B, B, B, B))).toMatchObject({ step: 'done', profile: 'B', outcome: 'edema' });
    // el medio perfil es el del peor de sus dos puntos
    expect(state(front(A, B, A, B))).toMatchObject({ profile: 'B', outcome: 'edema', lungs: { right: 'B', left: 'B' } });
    expect(state(front(B, B, A, A))).toMatchObject({ profile: 'A/B', outcome: 'pneumonia' });
    const stuck = { ...B, sliding: 'absent' as const };
    expect(state(front(stuck, B, B, stuck))).toMatchObject({
      profile: 'B′',
      outcome: 'pneumonia',
      path: ['sliding', 'frontStill', 'profileStillB', 'pneumonia'],
    });
    expect(state({ 'right-upper': stuck })).toMatchObject({ path: ['sliding'], question: 'frontStill', still: [] });
  });
  it('el perfil B′ exige evidencia anterior en ambos hemitórax', () => {
    const stuck = { ...B, sliding: 'absent' as const };
    for (const other of [A, B]) {
      for (const index of [0, 1, 2, 3]) {
        const views: SiteObservation[] = [other, other, other, other];
        views[index] = stuck;
        const one = state(front(views[0], views[1], views[2], views[3]));
        expect(one).toMatchObject({ step: 'done', profile: null, outcome: null, next: BLUE.zones[index], question: 'frontStill' });
        expect(one.signs.get(BLUE.zones[index].id)).toBe('B′');
        expect(one.path).not.toContain('pneumonia');
        views[index ^ 1] = stuck;
        expect(state(front(views[0], views[1], views[2], views[3])).outcome).toBeNull();
        views[index ^ 2] = stuck;
        expect(state(front(views[0], views[1], views[2], views[3]))).toMatchObject({ profile: 'B′', outcome: 'pneumonia', next: null });
      }
    }
    expect(state(front(stuck, A, SOLID, A)).profile).toBe('C');
    expect(state(front(stuck, A, STILL, A))).toMatchObject({ step: 'lungPoint', profile: 'A′' });
  });
  it('una consolidación por delante es neumonía, haya lo que haya en los otros', () => {
    expect(state(front(A, SOLID, B, B))).toMatchObject({
      profile: 'C',
      outcome: 'pneumonia',
      path: ['sliding', 'front', 'profileMixed', 'pneumonia'],
    });
  });
  it('sin nada por delante, decide el PLAPS: basta un lado para que lo haya y hacen falta los cuatro espacios para que no', () => {
    const none = front(A, A, A, A);
    expect(state(none)).toMatchObject({ step: 'plaps', profile: 'A', question: 'plaps', outcome: null });
    expect(state(none).next!.id).toBe('right-plaps');
    expect(state({ ...none, 'right-plaps': A }).next!.id).toBe('right-plapsLow');
    expect(state({ ...none, 'right-plaps': A, 'right-plapsLow': FLUID })).toMatchObject({
      profile: 'A-V-PLAPS',
      outcome: 'pneumonia',
      backs: { right: 'plaps' },
    });
    expect(state({ ...none, 'right-plaps': A, 'right-plapsLow': A, 'left-plaps': A })).toMatchObject({
      outcome: null,
      backs: { right: 'clear', left: null },
    });
    expect(state({ ...none, ...CLEAR })).toMatchObject({
      profile: 'nude',
      outcome: 'obstructive',
      backs: { right: 'clear', left: 'clear' },
    });
  });
  it('sin deslizamiento ni líneas B se busca el punto pulmonar: solo él dice neumotórax', () => {
    const still = front(STILL, STILL, A, A);
    expect(state({ 'right-upper': STILL }).path).toEqual(['sliding', 'frontStill', 'profileStill']);
    expect(state(still)).toMatchObject({ step: 'lungPoint', still: ['right'], search: 'right', outcome: null, question: 'lungPoint' });
    expect(state(still, { right: true })).toMatchObject({ step: 'done', search: null, outcome: 'pneumothorax' });
    expect(state(still, { right: false })).toMatchObject({ step: 'done', profile: 'A′', outcome: null });
    // si ya se vio en uno de los puntos, no hay que buscarlo
    expect(state(front(STILL, POINT, A, A))).toMatchObject({ outcome: 'pneumothorax' });
    // y pesa más que lo que haya en los demás
    expect(state(front(STILL, B, SOLID, B))).toMatchObject({ step: 'lungPoint', profile: 'A′' });
  });
  it('con la pleura quieta en los dos lados se busca en los dos: uno basta para la causa, pero no para acabar', () => {
    const both = front(STILL, STILL, STILL, A);
    expect(state(both)).toMatchObject({ search: 'right', outcome: null, lungPoints: { right: null, left: null } });
    // visto a la derecha, ya hay neumotórax, y queda por mirar la izquierda
    expect(state(both, { right: true })).toMatchObject({ step: 'lungPoint', search: 'left', outcome: 'pneumothorax', question: null });
    expect(state(both, { right: true, left: true })).toMatchObject({ step: 'done', lungPoints: { right: true, left: true } });
    expect(state(both, { right: true, left: false })).toMatchObject({ step: 'done', outcome: 'pneumothorax', lungPoints: { left: false } });
    // no apareció a la derecha: la izquierda aún puede decirlo
    expect(state(both, { right: false })).toMatchObject({ step: 'lungPoint', search: 'left', outcome: null, question: 'lungPoint' });
    expect(state(both, { right: false, left: true })).toMatchObject({ step: 'done', outcome: 'pneumothorax' });
    expect(state(both, { right: false, left: false })).toMatchObject({
      step: 'done',
      outcome: null,
      path: ['sliding', 'frontStill', 'profileStill', 'lungPoint'],
    });
    // el que se vio al medir un punto no se vuelve a buscar
    expect(state(front(STILL, POINT, STILL, STILL))).toMatchObject({ search: 'left', lungPoints: { right: true, left: null } });
    // buscando a la derecha se pasó al otro lado, y allí estaba
    expect(state(front(STILL, STILL, A, A), { left: true })).toMatchObject({ search: 'right', outcome: 'pneumothorax', still: ['right'] });
  });
  it('lo recorrido va siempre de una pregunta a la siguiente, y cada causa lleva su exactitud', () => {
    for (const s of [state(front(B, B, B, B)), state(front(A, A, A, A)), state({ ...front(A, A, A, A), ...CLEAR })])
      expect(s.path[0]).toBe('sliding');
    expect(blueAccuracy('edema')).toEqual({ sensitivity: 97, specificity: 95 });
    expect(blueAccuracy('obstructive')).toEqual({ sensitivity: 89, specificity: 97 });
  });
});

describe('Lo que no se vio', () => {
  it('sin confirmar la movilidad en todos los puntos B no se atribuye edema ni la variante unilateral', () => {
    for (let mask = 0; mask < 16; mask++) {
      const site = (i: number) => (mask & (1 << i) ? UNCERTAIN : B);
      const s = state(front(site(0), site(1), site(2), site(3)));
      if (!mask) expect(s).toMatchObject({ profile: 'B', outcome: 'edema', next: null });
      else {
        const first = BLUE.zones.find((_, i) => site(i) === UNCERTAIN)!;
        expect(s).toMatchObject({ step: 'done', profile: null, outcome: null, next: first, path: [], question: 'sliding' });
        expect(s.signs.get(first.id)).toBe('B?');
      }
    }
    expect(state(front(A, A, B, UNCERTAIN))).toMatchObject({ outcome: null, profile: null, next: { id: 'left-lower' } });
  });
  it('una o dos B aisladas con deslizamiento abolido requieren revisión en cualquiera de los cuatro puntos', () => {
    for (const count of [1, 2]) {
      const isolated: SiteObservation = { count, confluent: false, sliding: 'absent' };
      for (let i = 0; i < 4; i++) {
        for (let mask = 0; mask < 8; mask++) {
          let bit = 0;
          const sites = BLUE.zones.slice(0, 4).map((_, j) => (i === j ? isolated : mask & (1 << bit++) ? B : A));
          const s = state(front(sites[0], sites[1], sites[2], sites[3]));
          expect(s).toMatchObject({
            step: 'done',
            profile: null,
            outcome: null,
            next: BLUE.zones[i],
            still: [],
            path: ['sliding'],
            question: 'frontStill',
          });
        }
      }
      expect(state(front(isolated, STILL, A, A))).toMatchObject({ step: 'lungPoint', profile: 'A′' });
      expect(state(front(isolated, SOLID, A, A))).toMatchObject({ profile: 'C' });
      expect(state(front(isolated, { ...B, sliding: 'absent' }, A, A))).toMatchObject({ profile: null, outcome: null });
    }
  });
  it('la duda sobre el movimiento no oculta un A′, una consolidación ni un B′ comprobados', () => {
    expect(state(front(STILL, UNCERTAIN, A, A))).toMatchObject({ profile: 'A′', step: 'lungPoint' });
    expect(state(front(UNCERTAIN, B, SOLID, A))).toMatchObject({ profile: 'C', next: null });
    const stuck = { ...B, sliding: 'absent' as const };
    expect(state(front(UNCERTAIN, stuck, B, B))).toMatchObject({ profile: null, next: BLUE.zones[0] });
    expect(state(front(UNCERTAIN, stuck, stuck, B))).toMatchObject({ profile: 'B′', next: null });
  });
  it('un punto que se deja sin ver no detiene el árbol, pero no se elige una causa sin él', () => {
    const skip = (points: Parameters<typeof state>[0], ...ids: BluePointId[]) =>
      blueState({ points: new Map(Object.entries(points)) as BlueFindings['points'], lungPoint: {}, skipped: new Set(ids) });
    const three = { 'right-upper': A, 'left-upper': A, 'left-lower': A };
    expect(skip(three, 'right-lower')).toMatchObject({ step: 'done', outcome: null, unseen: [{ id: 'right-lower' }] });
    // una pleura quieta manda igual
    expect(skip({ ...three, 'right-upper': STILL }, 'right-lower')).toMatchObject({ step: 'lungPoint' });
    const none = front(A, A, A, A);
    expect(skip(none, 'right-plaps', 'right-plapsLow').next!.id).toBe('left-plaps');
    expect(skip({ ...none, 'left-plaps': FLUID }, 'right-plaps', 'right-plapsLow')).toMatchObject({ outcome: 'pneumonia' });
    expect(skip({ ...none, 'left-plaps': A, 'left-plapsLow': A }, 'right-plaps', 'right-plapsLow')).toMatchObject({
      step: 'done',
      outcome: null,
      profile: 'A',
    });
  });
});

describe('El examen BLUE', () => {
  /** Un simulador de mentira: solo su paciente, su tórax y la sonda; `see` dice qué se ve en cada pose. */
  function setup(see: (pose: ProbePose) => SiteObservation) {
    const patient = caseById('patient-5').patient();
    const scene = new AnatomyScene(defaultPatient());
    const sim = { patient, scene, pose: defaultPose(), sample: { t: 0 } };
    const guide = new ZoneGuide();
    const exam = new Exam(
      () => sim as unknown as Simulator,
      guide,
      caseById('patient-1'),
      (s, p) => {
        const site = nearestSite(s, p);
        return site && { site, observation: see(sim.pose), counts: [] };
      },
    );
    const blue = new BlueExam(() => sim as unknown as Simulator, exam);
    const go = (at: Partial<ProbePose>) => (sim.pose = clampPose({ ...defaultPose(), ...at }, 'supine'));
    return { sim, scene, guide, exam, blue, go };
  }
  const point = (id: BluePointId) => BLUE.zones.find((p) => p.id === id)!;

  it('dos líneas coalescentes mantienen el recuento y basta con volver al punto dudoso', () => {
    let seen: SiteObservation = { count: 2, coverage: 0.18, confluent: true };
    const { blue, go } = setup(() => seen);
    const upper = point('right-upper');
    go(blue.pose(upper));
    const first = blue.measure();
    expect(first.finding).toBe('Líneas B coalescentes');
    expect(first.detail).toMatch(/2 líneas B.*deslizamiento no valorable/);
    seen = B;
    for (let i = 0; i < 3; i++) {
      go(blue.pose(blue.state().next!));
      blue.measure();
    }
    expect(blue.state()).toMatchObject({ outcome: null, next: upper });
    go(blue.pose(upper));
    blue.measure();
    expect(blue.state()).toMatchObject({ profile: 'B', outcome: 'edema', next: null });
    expect(blue.state().signs.size).toBe(4);
  });
  it('con B aisladas distingue la movilidad desconocida de la abolida y permite volver al mismo punto', () => {
    let seen: SiteObservation = { count: 1, confluent: false };
    const { blue, go } = setup(() => seen);
    const upper = point('right-upper');
    go(blue.pose(upper));
    const first = blue.measure();
    expect(first).toMatchObject({ status: 'unreadable', finding: 'Deslizamiento no valorable' });
    expect(first.detail).toContain('contacto pleural local');
    seen = { ...seen, sliding: 'absent' };
    const read = blue.measure();
    expect(read.finding).toContain('deslizamiento abolido');
    expect(read.detail).toContain('1 línea B');
    seen = B;
    for (let i = 0; i < 3; i++) {
      go(blue.pose(blue.state().next!));
      blue.measure();
    }
    expect(blue.state()).toMatchObject({ outcome: null, next: upper });
    go(blue.pose(upper));
    blue.measure();
    expect(blue.state()).toMatchObject({ profile: 'B', outcome: 'edema', next: null });
  });
  it('ir a cada punto deja la sonda en él, también en el espacio de debajo del PLAPS', () => {
    const { blue, go } = setup(() => A);
    for (const p of BLUE.zones) {
      go(blue.pose(p));
      expect(blue.here()?.id, p.id).toBe(p.id);
    }
  });
  it('recorre el árbol midiendo, y lo medido cuenta para las 12 zonas', () => {
    const { blue, exam, go } = setup(() => A);
    for (let k = 0; k < 8; k++) {
      go(blue.pose(blue.state().next!));
      expect(blue.measure().status).toBe('measured');
    }
    expect(blue.state().outcome).toBe('obstructive');
    expect(
      exam
        .lusResult()
        .zones.filter((z) => z.value !== null)
        .map((z) => z.zone.id),
    ).toEqual(
      expect.arrayContaining(['right-ant-sup', 'right-ant-inf', 'left-ant-sup', 'left-ant-inf', 'right-post-bas', 'left-post-bas']),
    );
    blue.reset();
    expect(blue.state().step).toBe('front');
  });
  it('fuera de los puntos no mide, y repetir uno corrige lo medido', () => {
    let seen = STILL;
    const { blue, go } = setup(() => seen);
    go({ phi: 0.5 * Math.PI, z: -60 });
    expect(blue.measure().status).toBe('outside');
    go(blue.pose(point('right-upper')));
    expect(blue.measure().finding).toContain('Deslizamiento abolido');
    seen = A;
    blue.measure();
    expect(blue.state().signs.get('right-upper')).toBe('A');
  });
  it('la búsqueda del punto pulmonar va del punto inferior a la axila, a lo largo del espacio, y acaba al verlo', () => {
    // el pulmón vuelve a tocar la pared en φ = 0,93π
    const { blue, exam, go, sim, scene } = setup((pose) =>
      Math.cos(pose.phi) > 0 ? A : Math.abs(pose.phi - 0.93 * Math.PI) < 0.05 * Math.PI ? POINT : STILL,
    );
    for (let k = 0; k < 4; k++) {
      go(blue.pose(blue.state().next!));
      blue.measure();
    }
    expect(blue.state()).toMatchObject({ step: 'lungPoint', still: ['right'] });
    expect(blue.searchStep('right').kind).toBe('start');
    let steps = 0;
    while (blue.state().step === 'lungPoint' && steps++ < 8) {
      const { pose, kind } = blue.searchStep('right');
      expect(kind).toBe(steps === 1 ? 'start' : 'onward');
      const before = sim.pose.phi;
      go(pose);
      expect(Math.abs(Math.sin(sim.pose.yaw))).toBeCloseTo(1, 6);
      if (steps > 1) expect(sim.pose.phi).toBeGreaterThan(before);
      blue.measure();
    }
    expect(steps).toBeLessThan(5);
    expect(blue.state().outcome).toBe('pneumothorax');
    expect([...exam.signs('right-lat-sup'), ...exam.signs('right-lat-bas'), ...exam.signs('right-ant-inf')]).toContain('lungPoint');
    expect(scene.torso.a).toBeGreaterThan(0);
  });
  it('si se pasa de largo, vuelve a la mitad entre la pleura quieta y la que se desliza', () => {
    // una ventana estrecha: el punto pulmonar solo se ve cerca de φ = 0,955π
    const { blue, go } = setup((pose) => {
      if (Math.cos(pose.phi) > 0) return A;
      const past = pose.phi - 0.955 * Math.PI;
      return Math.abs(past) < 0.012 * Math.PI ? POINT : past > 0 ? A : STILL;
    });
    for (let k = 0; k < 4; k++) {
      go(blue.pose(blue.state().next!));
      blue.measure();
    }
    const kinds: string[] = [];
    for (let k = 0; k < 14 && blue.state().step === 'lungPoint'; k++) {
      const { pose, kind } = blue.searchStep('right');
      kinds.push(kind);
      go(pose);
      blue.measure();
    }
    expect(blue.state().outcome).toBe('pneumothorax');
    expect(kinds[0]).toBe('start');
  });
  it('donde no se supo si se desliza no se vuelve a medir: se busca en el resto del tramo', () => {
    // el punto pulmonar está en φ = 0,93π, y justo donde caería la mitad del tramo la imagen no lo deja ver
    const { blue, go } = setup((pose) => {
      if (Math.cos(pose.phi) > 0) return A;
      const f = pose.phi / Math.PI;
      if (Math.abs(f - 0.93) < 0.012) return POINT;
      return f < 0.93 ? STILL : f < 1 ? { count: 0, confluent: false } : A;
    });
    while (blue.state().step === 'front') {
      go(blue.pose(blue.state().next!));
      blue.measure();
    }
    const arcs: string[] = [];
    for (let k = 0; k < 16 && blue.state().step === 'lungPoint'; k++) {
      const { pose, kind } = blue.searchStep('right');
      expect(kind).not.toBe('end');
      arcs.push(pose.phi.toFixed(4));
      go(pose);
      blue.measure();
    }
    expect(blue.state().outcome, arcs.join(' ')).toBe('pneumothorax');
    expect(new Set(arcs).size).toBe(arcs.length);
  });
  it('la búsqueda acaba donde la cama no deja seguir, sin sentar al paciente', () => {
    const { blue, go, sim } = setup((pose) => (Math.cos(pose.phi) > 0 ? A : STILL));
    for (let k = 0; k < 4; k++) {
      go(blue.pose(blue.state().next!));
      blue.measure();
    }
    let step = blue.searchStep('right');
    for (let k = 0; k < 20 && step.kind !== 'end'; k++) {
      // la pose que se pide es una a la que se llega acostado
      expect(clampPose({ ...defaultPose(), ...step.pose }, 'supine').phi).toBeCloseTo(step.pose.phi, 9);
      go(step.pose);
      blue.measure();
      step = blue.searchStep('right');
    }
    expect(step.kind).toBe('end');
    expect(sim.pose.phi).toBeCloseTo(1.2 * Math.PI, 2);
  });
  it('un punto que no se deja leer se puede dejar tras dos intentos, y detrás cuentan los dos espacios del lado', () => {
    const hidden: SiteObservation = { count: NaN, confluent: false, unread: 'noPleura' };
    const { blue, go } = setup((pose) => (Math.cos(pose.phi) < 0 && Math.sin(pose.phi) < 0 ? hidden : A));
    while (blue.state().step === 'front') {
      go(blue.pose(blue.state().next!));
      blue.measure();
    }
    const [high, low] = [point('right-plaps'), point('right-plapsLow')];
    for (const p of [high, low]) {
      expect(blue.stuck(high)).toBe(false);
      go(blue.pose(p));
      expect(blue.measure().status).toBe('unreadable');
    }
    expect([blue.stuck(high), blue.stuck(low), blue.stuck(point('left-plaps'))]).toEqual([true, true, false]);
    blue.skip(low);
    expect(blue.state()).toMatchObject({ next: { id: 'left-plaps' }, unseen: [{ id: 'right-plaps' }, { id: 'right-plapsLow' }] });
  });
  it('una marca de punto pulmonar en un clip inválido no cambia el lado ni confirma neumotórax', () => {
    let seen: SiteObservation = STILL;
    const { blue, go } = setup(() => seen);
    while (blue.state().step === 'front') {
      go(blue.pose(blue.state().next!));
      blue.measure();
    }
    for (const side of ['right', 'left'] as const) {
      go(blue.searchStep(side).pose);
      for (const unread of ['depth', 'dark', 'bright', 'oblique', 'noPleura', 'tissue', 'still', 'effusion'] as const) {
        seen = { ...POINT, unread };
        const r = blue.measure();
        expect(r.status, unread).toBe('unreadable');
        expect(r.retryHere, unread).toBe(['bright', 'dark', 'depth'].includes(unread));
        expect(r.lungPoint).toBeUndefined();
        expect(blue.state()).toMatchObject({
          search: side,
          outcome: side === 'right' ? null : 'pneumothorax',
          lungPoints: { [side]: null },
        });
      }
      seen = POINT;
      expect(blue.measure()).toMatchObject({ status: 'measured', lungPoint: side });
    }
    expect(blue.state()).toMatchObject({ step: 'done', outcome: 'pneumothorax', lungPoints: { right: true, left: true } });
  });
  it('al buscar el punto pulmonar, unas líneas B dicen que el pulmón toca la pared, y no saber no es demasiada ganancia', () => {
    let seen: SiteObservation | null = null;
    const { blue, go } = setup((pose) => seen ?? (Math.cos(pose.phi) > 0 ? A : STILL));
    while (blue.state().step === 'front') {
      go(blue.pose(blue.state().next!));
      blue.measure();
    }
    go(blue.searchStep('right').pose);
    seen = STILL;
    expect(blue.measure().detail).not.toContain('Persiste el aire pleural');
    for (const count of [1, 2, 5]) {
      seen = { ...UNCERTAIN, count };
      const r = blue.measure();
      expect(r.finding).toContain('en contacto con la pared');
      expect(r.detail).not.toContain('El punto pulmonar es');
      expect(blue.state().outcome).toBeNull();
    }
    seen = { count: 0, confluent: false };
    expect(blue.measure()).toMatchObject({ status: 'unreadable', finding: 'Deslizamiento no valorable' });
  });
  it('si no aparece, el árbol no concluye', () => {
    const { blue, go } = setup((pose) => (Math.cos(pose.phi) > 0 ? A : STILL));
    for (let k = 0; k < 4; k++) {
      go(blue.pose(blue.state().next!));
      blue.measure();
    }
    blue.giveUp('right');
    expect(blue.state()).toMatchObject({ step: 'done', outcome: null });
  });
  it('con aire en los dos lados, la búsqueda de cada uno empieza en su punto inferior, y lo visto en uno no cuenta para el otro', () => {
    // el pulmón vuelve a tocar la pared a la misma altura de los dos lados
    const { blue, go } = setup((pose) => (Math.abs(Math.cos(pose.phi)) > Math.cos(0.1 * Math.PI) ? POINT : STILL));
    while (blue.state().step === 'front') {
      go(blue.pose(blue.state().next!));
      blue.measure();
    }
    for (const side of ['right', 'left'] as const) {
      expect(blue.state()).toMatchObject({ step: 'lungPoint', search: side, still: ['right', 'left'] });
      expect(blue.searchStep(side).kind).toBe('start');
      for (let k = 0; k < 8 && blue.state().search === side; k++) {
        go(blue.searchStep(side).pose);
        const { lungPoint } = blue.measure();
        if (blue.state().lungPoints[side]) expect(lungPoint).toBe(side);
      }
      expect(blue.state().outcome).toBe('pneumothorax');
    }
    expect(blue.state()).toMatchObject({ step: 'done', lungPoints: { right: true, left: true } });
  });
});
