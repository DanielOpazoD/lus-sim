import { describe, expect, it } from 'vitest';
import { AnatomyScene } from '../anatomy/scene';
import { SUBPLEURAL_TRAPS } from '../anatomy/organs/subpleural';
import { fineOpenFraction, septalOpenFraction } from '../anatomy/organs/subpleuralTraps';
import { caseById } from '../cases';
import { HeartFailureModel, nearestSite, sitePose } from '../app/heartFailure';
import type { Simulator } from '../app/simulator';
import { zoneCenter, zoneSpan } from '../app/probeLocation';
import { protocolById, protocolSites } from '../lus/protocols';
import type { PleuralEffusion } from '../physiology/lungLesions';
import {
  HEMODYNAMICS,
  aerationFromExcess,
  regionDepth,
  steadyExcess,
  type HemodynamicInput,
  type RegionDepth,
} from '../physiology/hemodynamics';
import { phiAtWallArc, wallTotalMm } from '../anatomy/organs/wall';
import { torsoSkinPoint } from '../anatomy/primitives';
import { gasFractionAt, SUBPLEURAL_GRID, SUBPLEURAL_NODES, subpleuralNode } from '../physiology/lungAeration';
import { defaultPatient } from '../physiology/patientState';
import { clampPose, defaultPose, type ProbePose } from '../probe/probe';

/**
 * El mando hemodinámico en la aplicación (decisión 52, `app/heartFailure.ts`) sobre la escena del tórax, sin GPU: lleva el agua a
 * la aireación del paciente y a la tabla de la escena, con la gravedad de su posición y su cinética; y las poses ideales de los
 * sitios de los protocolos.
 */
function fakeSim(position: 'supine' | 'sitting' = 'supine'): Simulator {
  const patient = defaultPatient();
  patient.position = position;
  const scene = new AnatomyScene(patient);
  const sim = {
    patient,
    scene,
    pose: defaultPose(),
    setPose(p: ProbePose) {
      sim.pose = clampPose(p, position);
    },
  };
  return sim as unknown as Simulator;
}

/** Fracción de gas media de los nodos de pulmón que cumplen `pick`. */
function meanGas(sim: Simulator, pick: (u: number, z: number) => boolean): number {
  const gas = sim.patient.lung!.gas;
  let s = 0;
  let n = 0;
  for (let i = 0; i < SUBPLEURAL_NODES; i++) {
    const { u, z } = subpleuralNode(i);
    if (pick(u, z)) {
      s += gas[i];
      n++;
    }
  }
  return s / n;
}

/** Profundidad de cada nodo por ejes, medida donde diga `donde`: la pleura (lo que hace el modelo) o la piel (lo de antes). */
function depths(sim: Simulator, donde: 'pleura' | 'piel'): RegionDepth[] {
  const t = sim.scene.torso;
  return Array.from({ length: SUBPLEURAL_NODES }, (_, i) => {
    const { u, z } = subpleuralNode(i);
    const skin = torsoSkinPoint(phiAtWallArc(u, t), z, t);
    const k = donde === 'piel' ? 1 : 1 - wallTotalMm(skin, t) / Math.hypot(skin[0], skin[1]);
    return regionDepth(skin[1] * k, z);
  });
}

describe('El mando hemodinámico lleva el agua a la aireación del paciente (decisión 52)', () => {
  it('la aireación del paciente 2 en sedestación atraviesa B3 en ambas bases laterales y posteriores', () => {
    const c = caseById('patient-2');
    const patient = c.patient();
    expect(patient.position).toBe('sitting');
    const sim = { patient, scene: new AnatomyScene(patient) } as Simulator;
    new HeartFailureModel(() => sim).setInput(c.filling!, true);
    for (const side of [-1, 1]) {
      const gas = (u: number, z: number) => gasFractionAt(patient.lung, side * u, z);
      // Puntos del mapa pleural en mm. Aquí se verifica el sustrato, el banco con GPU verifica cada ventana.
      expect(septalOpenFraction(gas(98, 54))).toBeGreaterThan(0);
      expect(fineOpenFraction(gas(98, 54))).toBe(0);
      expect(fineOpenFraction(gas(216, -21))).toBeGreaterThan(0.5); // tercio inferior de D4/I4
      expect(fineOpenFraction(gas(318, 6))).toBeGreaterThan(0.5); // D6/I6
      expect(gas(318, -36)).toBeLessThan(SUBPLEURAL_TRAPS.params.fineMergeGas.value);
    }
  });

  it('bajo la bisagra el pulmón queda normal; por encima, pierde aire, y la escena sube su tabla', () => {
    const sim = fakeSim();
    const m = new HeartFailureModel(() => sim);
    const v0 = sim.scene.subpleural.version;
    m.setInput({ control: { kind: 'pcwp', mmHg: 10 }, phenotype: 'hfpef', rapMmHg: 6 }, true);
    expect(sim.scene.subpleural.version).toBe(v0 + 1);
    // sin trampas abiertas en ninguna región (las declives, con la gravedad, se acercan al pivote)
    expect(Math.min(...sim.patient.lung!.gas)).toBeGreaterThan(SUBPLEURAL_TRAPS.params.septalOnsetGas.value);
    m.setInput({ control: { kind: 'pcwp', mmHg: 28 }, phenotype: 'hfpef', rapMmHg: 6 }, true);
    expect(Math.min(...sim.patient.lung!.gas)).toBeLessThan(0.6);
    expect(m.evlwi().now).toBeGreaterThan(HEMODYNAMICS.params.evlwiNormal.value + 3);
    m.reset();
    expect(sim.patient.lung).toBeUndefined();
  });

  it('en supino el agua se va atrás; sentado, a las bases (la gravedad, capa 3)', () => {
    const half = (SUBPLEURAL_GRID.NU - 1) * SUBPLEURAL_GRID.DU * 0.5;
    const supine = fakeSim('supine');
    new HeartFailureModel(() => supine).setInput({ control: { kind: 'pcwp', mmHg: 23 }, phenotype: 'hfpef', rapMmHg: 6 }, true);
    const anterior = meanGas(supine, (u, z) => Math.abs(u) < 100 && z > -40 && z < 160);
    const posterior = meanGas(supine, (u, z) => Math.abs(u) > half * 0.7 && z > -40 && z < 160);
    expect(posterior).toBeLessThan(anterior - 0.02);
    const sitting = fakeSim('sitting');
    new HeartFailureModel(() => sitting).setInput({ control: { kind: 'pcwp', mmHg: 23 }, phenotype: 'hfpef', rapMmHg: 6 }, true);
    const apex = meanGas(sitting, (u, z) => Math.abs(u) < 300 && z > 120);
    const base = meanGas(sitting, (u, z) => Math.abs(u) < 300 && z < 0 && z > -80);
    expect(base).toBeLessThan(apex - 0.02);
  });

  it('la postura, en tres términos: más presión de llenado, menos capacidad residual y el eje vértice-base que no desaparece', () => {
    // la presión del paciente 2, por encima de la bisagra: ahí la postura decide cuánta agua hay, no solo dónde está
    const mando: HemodynamicInput = { control: { kind: 'pcwp', mmHg: 26 }, phenotype: 'hfref', rapMmHg: 10 };
    const sentado = fakeSim('sitting');
    const ms = new HeartFailureModel(() => sentado);
    ms.setInput(mando, true);
    expect(ms.targetPosition).toBe('sitting');
    const acostado = fakeSim('supine');
    const ma = new HeartFailureModel(() => acostado);
    ma.setInput(mando, true);
    // acostado hay más agua en el pulmón, no solo repartida de otro modo (la presión de llenado sube)
    expect(ma.evlwi().now).toBeGreaterThan(ms.evlwi().now + 0.5);
    // el pulmón de delante y por encima de la aurícula (las zonas 1 y 2) también tiene menos aire acostado
    const anterior = (u: number, z: number): boolean => Math.abs(u) < 100 && z > 0 && z < 160;
    expect(meanGas(acostado, anterior)).toBeLessThan(meanGas(sentado, anterior));
    // y el eje vértice-base sigue ahí acostado (Schober 1985: las bases muy aumentadas, los vértices casi normales)
    const apex = meanGas(acostado, (u, z) => Math.abs(u) < 300 && z > 120);
    const base = meanGas(acostado, (u, z) => Math.abs(u) < 300 && z < 0 && z > -80);
    expect(base).toBeLessThan(apex - 0.02);
  });

  it('las zonas anteriores no se secan con las horas acostado', () => {
    const mando: HemodynamicInput = { control: { kind: 'pcwp', mmHg: 26 }, phenotype: 'hfref', rapMmHg: 10 };
    const sim = fakeSim('sitting');
    const m = new HeartFailureModel(() => sim);
    m.setInput(mando, true);
    const anterior = (u: number, z: number): boolean => Math.abs(u) < 100 && z > 0 && z < 120;
    const sentado = meanGas(sim, anterior);
    sim.patient.position = 'supine';
    // el equilibrio sigue siendo el de sentado hasta que el agua avanza
    expect(m.targetPosition).toBe('sitting');
    m.setInput(mando, false);
    expect(m.targetPosition).toBe('supine');
    m.wait(360);
    // seis horas después el pulmón de delante tiene menos aire que sentado, no más (antes de la decisión 65 se secaba)
    expect(meanGas(sim, anterior)).toBeLessThanOrEqual(sentado);
    expect(meanGas(sim, anterior)).toBeLessThan(0.75);
  });

  it('la profundidad del gradiente se mide en la pleura, no en la piel', () => {
    const sim = fakeSim('supine');
    const mando: HemodynamicInput = { control: { kind: 'pcwp', mmHg: 24 }, phenotype: 'hfref', rapMmHg: 10 };
    new HeartFailureModel(() => sim).setInput(mando, true);
    const mask = Array.from({ length: SUBPLEURAL_NODES }, () => true);
    const conPleura = aerationFromExcess(steadyExcess(mando, depths(sim, 'pleura'), mask, 'supine'), 'supine').gas;
    const conPiel = aerationFromExcess(steadyExcess(mando, depths(sim, 'piel'), mask, 'supine'), 'supine').gas;
    const gas = sim.patient.lung!.gas;
    for (let i = 0; i < SUBPLEURAL_NODES; i++) expect(gas[i]).toBeCloseTo(conPleura[i], 9);
    // y medirla en la piel no da lo mismo: exageraría el eje antero-posterior en varios centímetros
    expect(Math.max(...conPiel.map((g, i) => Math.abs(g - conPleura[i])))).toBeGreaterThan(0.02);
  });

  it('el reparto es simétrico entre los dos lados', () => {
    const sim = fakeSim('sitting');
    new HeartFailureModel(() => sim).setInput({ control: { kind: 'pcwp', mmHg: 26 }, phenotype: 'hfref', rapMmHg: 10 }, true);
    const gas = sim.patient.lung!.gas;
    const mapa = new Map<string, number>();
    for (let i = 0; i < SUBPLEURAL_NODES; i++) {
      const { u, z } = subpleuralNode(i);
      const k = `${Math.abs(u).toFixed(3)}|${z.toFixed(3)}`;
      const otro = mapa.get(k);
      if (otro === undefined) mapa.set(k, gas[i]);
      else expect(gas[i]).toBeCloseTo(otro, 9);
    }
  });

  it('con el diurético los vértices se aclaran antes que las bases', () => {
    const sim = fakeSim('sitting');
    const m = new HeartFailureModel(() => sim);
    m.setInput({ control: { kind: 'pcwp', mmHg: 26 }, phenotype: 'hfref', rapMmHg: 10 }, true);
    const apex = (u: number, z: number): boolean => Math.abs(u) < 300 && z > 120;
    const base = (u: number, z: number): boolean => Math.abs(u) < 300 && z < 0 && z > -80;
    const trampa = SUBPLEURAL_TRAPS.params.septalOnsetGas.value;
    expect(meanGas(sim, base)).toBeLessThan(trampa);
    m.setInput({ control: { kind: 'pcwp', mmHg: 20 }, phenotype: 'hfref', rapMmHg: 10 }, false);
    m.wait(180);
    // a las 3 h los vértices ya no abren trampas y las bases todavía
    expect(meanGas(sim, apex)).toBeGreaterThan(trampa);
    expect(meanGas(sim, base)).toBeLessThan(trampa);
    m.wait(900);
    expect(meanGas(sim, base)).toBeGreaterThan(trampa);
  });

  it('el derrame del caso sigue al mando, a saltos, y se reabsorbe mucho más despacio que el agua', () => {
    const sim = fakeSim('sitting');
    sim.patient.lesions = { effusion: { rightMl: 350, leftMl: 170 } };
    const m = new HeartFailureModel(() => sim);
    const mando: HemodynamicInput = { control: { kind: 'pcwp', mmHg: 26 }, phenotype: 'hfref', rapMmHg: 10 };
    m.setInput(mando, true);
    expect(m.effusionMl()).toEqual({ rightMl: 350, leftMl: 170 });
    const antes = sim.patient.lesions;
    m.setInput({ control: { kind: 'pcwp', mmHg: 16 }, phenotype: 'hfref', rapMmHg: 10 }, false);
    m.wait(10);
    // diez minutos no mueven 20 mL: la escena no se vuelve a hornear
    expect(sim.patient.lesions).toBe(antes);
    m.wait(170);
    const tresHoras = m.effusionMl()!;
    expect(tresHoras.rightMl).toBeGreaterThan(300);
    expect(tresHoras.rightMl).toBeLessThan(340);
    // y el objeto es otro, que es como se cambia una lesión
    expect(sim.patient.lesions).not.toBe(antes);
    expect(sim.patient.lesions.effusion).toEqual({ rightMl: Math.round(tresHoras.rightMl), leftMl: Math.round(tresHoras.leftMl) });
    // mientras, el agua del pulmón ha perdido un 30 % del exceso y el derrame, menos del 10 %
    expect((m.evlwi().now - 7.4) / (11.6 - 7.4)).toBeLessThan(0.75);
    expect(tresHoras.rightMl / 350).toBeGreaterThan(0.88);
    m.wait(60 * 24 * 3);
    expect(m.effusionMl()!.rightMl).toBeLessThan(60);
    // «agua normal» lo deja donde esté y deja de moverlo: el paciente lo sigue teniendo
    const quieto = sim.patient.lesions.effusion;
    m.reset();
    m.wait(60 * 24);
    expect(m.effusionMl()).toEqual(quieto);
    expect(sim.patient.lesions.effusion).toBe(quieto);
  });

  it('el derrame no depende del orden de los botones: ir y volver por «agua normal» da siempre los mismos volúmenes', () => {
    const sim = fakeSim('sitting');
    const ficha = { rightMl: 350, leftMl: 170 };
    sim.patient.lesions = { effusion: { ...ficha } };
    const m = new HeartFailureModel(() => sim);
    const at = (mmHg: number): HemodynamicInput => ({ control: { kind: 'pcwp', mmHg }, phenotype: 'hfref', rapMmHg: 10 });
    const seen = (mmHg: number): PleuralEffusion => (m.setInput(at(mmHg), true), sim.patient.lesions!.effusion!);
    expect(seen(26.5)).toEqual(ficha);
    const mild = { ...seen(25) };
    expect(mild.rightMl).toBeLessThan(ficha.rightMl);
    expect(mild.rightMl).toBeGreaterThan(100);
    const severe = { ...seen(35) };
    expect(severe.rightMl).toBeGreaterThan(ficha.rightMl);
    // antes, cada «agua normal» tomaba el derrame de ese momento por el de la ficha, y a las seis vueltas llegaba a su tope
    for (let k = 0; k < 6; k++) {
      m.reset();
      // sin mando, el paciente sigue teniendo el que tenía
      expect(m.effusionMl()).toEqual(sim.patient.lesions.effusion);
      expect(seen(25)).toEqual(mild);
      expect(seen(26.5)).toEqual(ficha);
    }
    m.reset();
    expect(seen(8).rightMl).toBeLessThan(5);
    expect(seen(35)).toEqual(severe);
  });

  it('«en equilibrio» el derrame también salta a su volumen final, y vuelve con la congestión; el de otra ficha se toma de nuevo', () => {
    const sim = fakeSim('sitting');
    sim.patient.lesions = { effusion: { rightMl: 350, leftMl: 170 } };
    const m = new HeartFailureModel(() => sim);
    const at = (mmHg: number): HemodynamicInput => ({ control: { kind: 'pcwp', mmHg }, phenotype: 'hfref', rapMmHg: 10 });
    m.setInput(at(26.5), true);
    m.setInput(at(12), true);
    expect(m.effusionMl()!.rightMl).toBeLessThan(5);
    expect(sim.patient.lesions.effusion!.rightMl).toBeLessThan(5);
    m.setInput(at(26.5), true);
    expect(sim.patient.lesions.effusion).toEqual({ rightMl: 350, leftMl: 170 });
    // otro derrame en el paciente (otra ficha, el docente): es el nuevo punto de partida, no el que llevaba el mando
    sim.patient.lesions = { effusion: { rightMl: 800, leftMl: 0 } };
    m.setInput(at(26.5), true);
    expect(m.effusionMl()).toEqual({ rightMl: 800, leftMl: 0 });
    sim.patient.lesions = undefined;
    m.setInput(at(26.5), true);
    expect(m.effusionMl()).toBeNull();
  });

  it('la cinética: el agua sube en minutos y baja más despacio; «esperar» la avanza sin mover la respiración', () => {
    const sim = fakeSim();
    const m = new HeartFailureModel(() => sim);
    m.setInput({ control: { kind: 'pcwp', mmHg: 28 }, phenotype: 'hfpef', rapMmHg: 6 });
    expect(m.evlwi().now).toBeCloseTo(HEMODYNAMICS.params.evlwiNormal.value, 6);
    m.step(60);
    const oneMin = m.evlwi();
    expect(oneMin.now - 7.4).toBeLessThan(0.1 * (oneMin.steady - 7.4));
    m.wait(120);
    expect(m.evlwi().now).toBeGreaterThan(oneMin.steady - 0.1);
    m.setInput({ control: { kind: 'pcwp', mmHg: 10 }, phenotype: 'hfpef', rapMmHg: 6 });
    m.wait(30);
    expect(m.evlwi().now).toBeGreaterThan(9);
  });

  it('«pulmón normal» olvida el mando: «esperar» después no lo resucita', () => {
    const sim = fakeSim();
    const m = new HeartFailureModel(() => sim);
    m.setInput({ control: { kind: 'evlwi', mlKg: 17.3 }, phenotype: 'hfpef', rapMmHg: 6 }, true);
    expect(m.evlwi().now).toBeCloseTo(17.3, 1);
    m.reset();
    expect(m.input).toBeNull();
    m.wait(10);
    expect(sim.patient.lung).toBeUndefined();
    expect(m.evlwi().now).toBe(HEMODYNAMICS.params.evlwiNormal.value);
    m.step(600);
    expect(sim.patient.lung).toBeUndefined();
    // un modelo recién creado, sin mando, tampoco inventa uno al esperar
    const fresh = new HeartFailureModel(() => fakeSim());
    fresh.wait(60);
    expect(fresh.evlwi().now).toBe(HEMODYNAMICS.params.evlwiNormal.value);
    // y un mando nuevo después del reinicio vuelve a funcionar
    m.setInput({ control: { kind: 'pcwp', mmHg: 28 }, phenotype: 'hfpef', rapMmHg: 6 }, true);
    expect(sim.patient.lung).toBeDefined();
  });

  it('«Restablecer paciente» construye otro simulador: «esperar» después no le pasa el agua del anterior', () => {
    let sim = fakeSim();
    const m = new HeartFailureModel(() => sim);
    m.setInput({ control: { kind: 'pcwp', mmHg: 30 }, phenotype: 'hfpef', rapMmHg: 8 }, true);
    expect(sim.patient.lung).toBeDefined();
    sim = fakeSim();
    m.wait(60);
    expect(sim.patient.lung).toBeUndefined();
    expect(m.input).toBeNull();
    expect(m.evlwi().now).toBe(HEMODYNAMICS.params.evlwiNormal.value);
    m.setInput({ control: { kind: 'pcwp', mmHg: 30 }, phenotype: 'hfpef', rapMmHg: 8 }, true);
    expect(sim.patient.lung).toBeDefined();
  });

  it('con el EVLWI como mando, el EVLWI global es el pedido', () => {
    const sim = fakeSim();
    const m = new HeartFailureModel(() => sim);
    for (const e of [10, 15, 20]) {
      m.setInput({ control: { kind: 'evlwi', mlKg: e }, phenotype: 'hfref', rapMmHg: 6 }, true);
      expect(m.evlwi().now).toBeCloseTo(e, 1);
    }
  });

  it('cada sitio de los protocolos tiene su pose ideal en su línea y su espacio intercostal, y se reconoce bajo la sonda', () => {
    const sim = fakeSim();
    for (const id of ['blue28', 'zones8count', 'stress4'] as const) {
      const p = protocolById(id);
      for (const s of protocolSites(p)) {
        const pose = sitePose(sim, s, p.orientation);
        expect(Number.isFinite(pose.phi) && Number.isFinite(pose.z)).toBe(true);
        expect(pose.yaw).toBe(p.orientation === 'intercostal' ? Math.PI / 2 : 0);
        sim.setPose(pose);
        expect(nearestSite(sim, p)).toEqual(s);
      }
    }
  });

  it('«Medir aquí» vale en toda la zona, no solo junto a sus sitios; fuera de las zonas, no', () => {
    const sim = fakeSim();
    const p = protocolById('zones8count');
    for (const zone of p.zones) {
      const c = zoneCenter(sim.scene, zoneSpan(sim.scene, zone));
      sim.setPose({ ...defaultPose(), ...c });
      expect(zone.sites, zone.label).toContainEqual(nearestSite(sim, p));
    }
    for (const out of [
      { phi: Math.PI / 2, z: 60 }, // esternón
      { phi: 0.6 * Math.PI, z: -120 }, // abdomen
    ]) {
      sim.setPose({ ...defaultPose(), ...out });
      expect(nearestSite(sim, p)).toBeNull();
    }
  });
});
