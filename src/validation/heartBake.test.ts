import { describe, expect, it } from 'vitest';
import { AnatomyScene } from '../anatomy/scene';
import { registerCardiac } from '../anatomy/organs/heart';
import { attachEchoTwinHeart } from '../anatomy/heart/cardiacRuntime';
import { Simulator } from '../app/simulator';
import { errorLog } from '../app/errorLog';
import { clonePatient, defaultPatient } from '../physiology/patientState';
import { recordingGl } from './support/recordingGl';
import { HEART_BAKE_LAYERS } from '../ultrasound/heartBake';

/**
 * El horneado del volumen del corazón (decisión 49) con el WebGL falso: por pasos de varias capas, sin lecturas que paren la página,
 * el corazón entra en la escena cuando su volumen está (la CPU y la GPU a la vez) y un horneado fallido lo saca de la escena, se
 * informa y no se reintenta. En su propio archivo: el corazón fallido no vuelve en todo el módulo.
 */
const placed = new AnatomyScene(defaultPatient()).heart.cardiac!;
const bakeFrag = placed.bakeFragment;
const beatFrag = placed.beatFragment;
const macrotask = () => new Promise<void>((r) => setTimeout(r, 0));
const bakeDraws = (rec: ReturnType<typeof recordingGl>) => rec.draws.filter((d) => d.frag === bakeFrag || d.frag === beatFrag);

describe('el horneado del volumen del corazón', () => {
  it(
    'por pasos de varias capas y sin lecturas; el corazón entra en la escena cuando su volumen está entero',
    { timeout: 300_000 },
    async () => {
      registerCardiac(null);
      const rec = recordingGl({ width: 320, height: 240 });
      const sim = new Simulator(clonePatient(defaultPatient()), rec.canvas);
      registerCardiac(attachEchoTwinHeart);
      expect(sim.scene.heart.cardiac).toBeNull();
      const done = sim.attachCardiac(attachEchoTwinHeart);
      // colocado aparte: la escena no lo tiene hasta que la GPU tiene su volumen
      expect(sim.scene.heart.cardiac).toBeNull();
      await macrotask();
      const first = bakeDraws(rec).length;
      expect(first).toBe(HEART_BAKE_LAYERS);
      expect(sim.scene.heart.cardiac).toBeNull();
      const reads = rec.reads.length;
      await done;
      const draws = bakeDraws(rec);
      const nz = sim.scene.heart.cardiac!.vol.dims[2];
      const layers = (beat: number) => draws.filter((d) => d.frag === (beat ? beatFrag : bakeFrag)).map((d) => d.uniforms.uLayer[0]);
      const all = Array.from({ length: nz }, (_, k) => k);
      // telediástole y después (fase 2) el latido, capa a capa en el mismo volumen; la escena lo tiene al terminar
      expect(layers(0)).toEqual(all);
      expect(layers(1)).toEqual(all);
      expect(sim.scene.heart.beat).toEqual({ k0: 0, k1: nz });
      expect(rec.reads.length).toBe(reads);
      expect(sim.scene.heart.plugDepthMm).toBeGreaterThan(0);
      // otra escena del mismo paciente trae el mismo corazón, ya horneado: nada que dibujar
      const again = new Simulator(clonePatient(defaultPatient()), rec.canvas, sim.renderer);
      await again.attachCardiac(attachEchoTwinHeart);
      expect(again.scene.heart.cardiac).toBe(sim.scene.heart.cardiac);
      expect(again.scene.heart.beat).toEqual({ k0: 0, k1: nz });
      expect(bakeDraws(rec).length).toBe(2 * nz);
    },
  );

  it(
    'cambiar de paciente a mitad del horneado no deja su corazón quieto: la escena nueva espera el mismo latido',
    { timeout: 300_000 },
    async () => {
      const rec = recordingGl({ width: 320, height: 240 });
      const errors = () => errorLog.recent(50).filter((e) => e.source === 'gpu').length;
      const before = errors();
      const beatDraws = () => rec.draws.filter((d) => d.frag === beatFrag).length;
      const until = async (done: () => boolean) => {
        for (let i = 0; i < 2000 && !done(); i++) await macrotask();
        expect(done()).toBe(true);
      };
      const first = new Simulator(clonePatient(defaultPatient()), rec.canvas);
      await macrotask();
      expect(beatDraws()).toBe(0);
      // a mitad del volumen de telediástole, y otra vez a mitad del latido
      const second = new Simulator(clonePatient(defaultPatient()), rec.canvas, first.renderer);
      await until(() => beatDraws() > 0);
      expect(second.scene.heart.beat).toBeNull();
      const third = new Simulator(clonePatient(defaultPatient()), rec.canvas, first.renderer);
      await until(() => third.scene.heart.beat !== null);
      const nz = third.scene.heart.cardiac!.vol.dims[2];
      expect(third.scene.heart.beat).toEqual({ k0: 0, k1: nz });
      expect(bakeDraws(rec).length).toBe(2 * nz);
      expect(errors()).toBe(before);
    },
  );

  it(
    'tras perder el contexto, el renderizador nuevo hornea también el latido: el corazón no queda quieto',
    { timeout: 300_000 },
    async () => {
      const rec = recordingGl({ width: 320, height: 240 });
      const until = async (done: () => boolean) => {
        for (let i = 0; i < 2000 && !done(); i++) await macrotask();
        expect(done()).toBe(true);
      };
      const sim = new Simulator(clonePatient(defaultPatient()), rec.canvas);
      await until(() => sim.scene.heart.beat !== null);
      const nz = sim.scene.heart.cardiac!.vol.dims[2];
      const before = bakeDraws(rec).length;
      sim.rebuildRenderer(rec.canvas);
      // el volumen nuevo empieza en telediástole: la escena no puede decir que late hasta que lo tenga
      expect(sim.scene.heart.beat).toBeNull();
      await until(() => sim.scene.heart.beat !== null);
      expect(sim.scene.heart.beat).toEqual({ k0: 0, k1: nz });
      expect(sim.renderer.heartBeatLayers).toMatchObject({ k0: 0, k1: nz });
      expect(bakeDraws(rec).length - before).toBe(2 * nz);
    },
  );

  it('un horneado fallido saca el corazón de la escena, se informa una vez y no se reintenta', async () => {
    const rec = recordingGl({ width: 320, height: 240 }, { fail: { frag: bakeFrag, stage: 'link' } });
    const reported = () => errorLog.recent(50).find((e) => e.source === 'gpu' && e.message.includes('heartBake'));
    const sim = new Simulator(clonePatient(defaultPatient()), rec.canvas);
    // la escena se construyó con el corazón (registrado); su volumen se pide al construir el simulador
    expect(sim.scene.heart.cardiac).not.toBeNull();
    for (let i = 0; i < 20 && sim.scene.heart.cardiac; i++) await macrotask();
    expect(sim.scene.heart.cardiac).toBeNull();
    expect(sim.scene.heart.plugDepthMm).toBe(0);
    expect(sim.scene.heart.base.r).toBe(0);
    expect(reported()?.count).toBe(1);
    const programs = rec.programs.length;
    // «Reiniciar paciente» con el mismo renderizador: la escena nueva no lo trae y nada se vuelve a compilar
    const next = new Simulator(clonePatient(defaultPatient()), rec.canvas, sim.renderer);
    expect(next.scene.heart.cardiac).toBeNull();
    await next.attachCardiac(attachEchoTwinHeart);
    await macrotask();
    expect(next.scene.heart.cardiac).toBeNull();
    expect(rec.programs.length).toBe(programs);
    expect(reported()?.count).toBe(1);
    expect(() => next.render()).not.toThrow();
  });
});
