import { expect, test, type Page } from '@playwright/test';
import { BASAL_WINDOWS, BASAL_DEPTH_MM } from '../src/app/basalWindows';
import { PRESENT_MIN_DB } from '../src/app/mirrorBench';
import { GREY_CURVE, GREY_KNEE, greyOfLevel } from '../src/ultrasound/greyMap';
import { lineWeights } from '../src/ultrasound/scanInterpolation';
import { PLEURA_RT_RANGE } from '../src/ultrasound/pleura';
import { displayLevelDb } from '../src/ultrasound/renderer';
import { START_POINTS } from '../src/app/startPoints';
import { LINE_ERROR, patience } from './support/software';

/** Muestras mínimas de la cara de la luz de los vasos del hilio en la comparación de cápsulas (decisión 46: con SwiftShader, 160 de la vena y 123 de la arteria). */
const VESSEL_FACE_MIN = 60;

/** El gris (0–255) con que se ve un nivel en la pantalla (dB sobre el blanco nominal) con el rango dinámico del cuadro. */
const shownGrey = (db: number, dynamicRangeDb: number): number => 255 * greyOfLevel(1 + db / dynamicRangeDb);
/**
 * Lo más claro que puede verse la línea pleural en el núcleo de una sombra costal: menos que el fondo del pulmón sano (20–23 de
 * gris a 3,5 veces la pleura), lo más oscuro que un médico dio por bueno en la imagen. Hasta aquí se pedía el negro exacto, y se
 * cumplía por la ganancia y no por la sombra: con −20 dB en el preajuste quedaba 1–5 dB bajo el negro. Con −10 dB la misma
 * sombra (−68…−72 dB de la pleura intercostal, igual que antes; ese límite no cambia) mide 7–16 de gris en su peor línea.
 */
const SHADOW_CORE_GREY = 18;

/**
 * Formación de imagen en la GPU (fase 1, paso B2a, decisión 12), con Chromium y SwiftShader: con `/?e2e=1` la
 * aplicación expone los ganchos de prueba (`window.__lusTest`) sobre su simulador vivo. La anatomía existe dos veces,
 * en TypeScript (pruebas, medidas) y en GLSL (la imagen): aquí se exige que coincidan en el tórax y que la imagen de la
 * GPU tenga el moteado y las líneas A que dice la física.
 */
async function openBench(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  const tBoot = Date.now();
  await page.goto('/?e2e=1');
  // los ganchos se cargan de forma diferida (import dinámico) tras montar el simulador (SwiftShader compila los
  // programas: 20–60 s con la máquina cargada)
  // los ganchos llegan con el corazón horneado (decisión 49): su horneado, 41–43 s con SwiftShader en el M4 (los ganchos a
  // 117–120 s del arranque); en el CI pasaron de los 120 s
  await expect.poll(() => page.evaluate(() => typeof window.__lusTest), { timeout: 300_000 }).toBe('object');
  const bakeMs = await page.evaluate(() => window.__lusTest!.sim().renderer.heartBakeMs);
  console.log(`CORAZON ganchos a ${((Date.now() - tBoot) / 1000).toFixed(1)} s; horneado ${(bakeMs / 1000).toFixed(1)} s`);
  return errors;
}

test('la anatomía GLSL del tórax coincide con la TypeScript: planos, volumen, caras, pleura, normales y transmisión', async ({ page }) => {
  test.setTimeout(patience(600_000));
  const errors = await openBench(page);
  const normals = await page.evaluate(() => window.__lusTest!.cupolaNormals());
  expect(normals.points).toBeGreaterThan(1000);
  // < 0,12° entre normales unitarias: redondeo float32 y diferencias centrales de la tabla.
  expect(normals.maxError, JSON.stringify(normals)).toBeLessThan(0.002);
  // Planos de los tres puntos de partida (la rejilla de VExUS, 48 × 72 hasta 16 cm): acuerdo lejos de bordes
  const sweep = await page.evaluate(() => window.__lusTest!.equivalenceSweep());
  // y (cobertura torácica) la fosa supraclavicular, la clavícula en la LMC y la axila alta sobre la 1.ª costilla
  // y (decisión 29) la espalda: la escápula, la paravertebral, junto a las transversas y la línea media con las espinosas
  // y (decisión 33) los tres puntos de partida de la espalda, en la paravertebral derecha
  // y (decisión 42) los de la regla de las manos con el frénico, y los siete del hemitórax izquierdo
  expect(sweep.map((r) => r.id)).toEqual([
    ...START_POINTS.map((p) => p.id),
    'supraclavicular',
    'clavicle',
    'lateralApex',
    'scapula',
    'paravertebral',
    'paraspinal',
    'spinous',
    // (decisión 37) las bases: el hígado bajo la cúpula derecha (con el haz hacia la cabeza) y el bazo bajo la izquierda
    'rightBase',
    'leftBase',
    // (decisión 43) el estómago con su gas en el espacio de Traube, la grasa retroperitoneal bajo el diafragma en la escapular
    // izquierda (el EIC10) y el riñón con el retroperitoneo
    'traube',
    'leftScapularBase',
    'leftKidney',
    // (decisión 50) la fosa supraclavicular con la sonda paralela a la clavícula: la depresión, las capas del cuello y la
    // arteria subclavia sobre la cúpula; y la vena subclavia sobre el tercio medial
    'fossaTransverse',
    'subclavianVein',
  ]);
  for (const r of sweep) expect(r.interiorAgreement, JSON.stringify(r)).toBeGreaterThanOrEqual(0.99);
  // Volumen: 50 000 puntos del tórax (z −100…180 mm). Lejos de interfaces (≥ 1 mm y la misma cara a ±0,02 mm) las dos
  // anatomías deben coincidir EXACTAMENTE en tejido y en cara; la distancia a la cara, a la precisión de float32
  const vol = await page.evaluate(() => window.__lusTest!.volumeEquivalence(50_000));
  const vtag = JSON.stringify(vol);
  // (decisión 49) el corazón de EchoTwin tiene más interfaces que el elipsoide: 39 925 interiores con GPU real (antes, > 40 000)
  expect(vol.interiorPoints, vtag).toBeGreaterThan(38_000);
  expect(vol.tissueAgreement, vtag).toBe(1);
  // el volumen tiene dientes: los tejidos del tórax de la escena (medido con la parrilla del paso C1, decisión 16, y la pared
  // por región del C2, decisión 17, con GPU real y con SwiftShader: pulmón 18 418, «resto» 15 036, músculo 4915, columna
  // 1968, grasa 1556, piel 864, hueso 424 (costillas y esternón) y cartílago 62 de 43 352 interiores; con la pared heredada,
  // grasa 8548 y músculo 3881; con las costillas 5.ª–10.ª derechas de VExUS, 106 de hueso)
  // (decisión 37) y el hígado y el bazo bajo las cúpulas; (decisión 43) y los riñones con su grasa, el retroperitoneo y la luz
  // del estómago (decisión 68: su gas; la luz con líquido, 144 mL que eran un falso derrame, ya no existe)
  for (const t of ['Lung', 'Fat', 'Muscle', 'Bowel', 'Vertebra', 'Skin', 'Bone', 'Liver', 'Spleen', 'RetroperitonealFat'])
    expect(vol.byTissue[t] ?? 0, `${t}: ${vtag}`).toBeGreaterThan(200);
  for (const t of ['RenalCortex', 'PerirenalFat', 'BowelGas', 'Psoas', 'QuadratusLumborum'])
    expect(vol.byTissue[t] ?? 0, `${t}: ${vtag}`).toBeGreaterThan(20);
  expect(vol.byTissue.Cartilage ?? 0, vtag).toBeGreaterThan(20);
  // (decisión 49) el corazón de EchoTwin: sangre de sus cavidades y vasos y miocardio lejos de su frontera (957 y 290 en la fase 1; con
  // el latido, 457 y 130 con GPU real: lo que se mueve no tiene distancia, y la del vóxel va en medios mm)
  expect(vol.byTissue.Blood ?? 0, vtag).toBeGreaterThan(300);
  expect(vol.byTissue.Myocardium ?? 0, vtag).toBeGreaterThan(80);
  expect(vol.interfacePoints, vtag).toBeGreaterThan(3000);
  expect(vol.interfaceAgreement, vtag).toBe(1);
  // GPU real (M4): 2·10⁻⁵ mm; SwiftShader, 0,014 mm (en VExUS, la cara del diafragma): una décima del eco
  expect(vol.interfaceDistanceMaxErr, vtag).toBeLessThan(0.02);
  // sobre la cúpula pleural (decisión 27) la pared cambia deprisa con el arco u y el error de float32 de wallArc pesa más: GPU
  // real 2·10⁻⁴ mm, SwiftShader 0,032 (la ladera bajo la LMC, a 10 mm de la cara): 1/20 del eco
  expect(vol.interfaceDistanceMaxErrCupola, vtag).toBeLessThan(0.05);
  // la distancia al borde del tejido, la que funde los bordes en la pasada B (hasta 10 mm, lo que puede importar;
  // lo añadió la revisión), donde es continua (`boundaryStable`: sin el salto del pulmón de la cortina al del tórax, el
  // mismo tejido, a 3 mm de la pleura): GPU real 1·10⁻⁴ mm, SwiftShader 0,014 mm
  expect(vol.boundaryDistanceMaxErr, vtag).toBeLessThan(0.02);
  // (decisión 49) en el volumen del corazón, lo mismo. Su distancia se guarda por vóxel en medios milímetros (decisión 53; hasta ella
  // en décimas, y el límite era 0,12): en un vóxel cuyo centro cae entre dos escalones, el horneado en float32 toma el otro que la
  // CPU (24-12-2026: 5,4979 medios mm, 1 punto de 50 000). Esos se cuentan aparte, y son pocos: no pasan del 1 ‰
  expect(vol.boundaryDistanceMaxErrHeart, vtag).toBeLessThan(0.02);
  expect(vol.heartVolumePoints, vtag).toBeGreaterThan(1000);
  expect(vol.boundaryHeartSteps, vtag).toBeLessThanOrEqual(0.001 * vol.heartVolumePoints);
  // y lo que no se compara es poco: los puntos junto a la cara interna de la lámina de la cortina
  expect(vol.boundaryUnstable, vtag).toBeLessThan(0.005 * vol.interiorPoints);
  // El vértice (cobertura torácica, decisión 27): 10 000 puntos de z 150 a 230, con la cúpula pleural (la pared que engruesa
  // sobre la 1.ª costilla) y la clavícula; las mismas exigencias que el volumen del tórax
  const apex = await page.evaluate(() => window.__lusTest!.volumeEquivalence(10_000, true));
  const atag = JSON.stringify(apex);
  expect(apex.interiorPoints, atag).toBeGreaterThan(7000);
  expect(apex.tissueAgreement, atag).toBe(1);
  for (const t of ['Lung', 'Muscle', 'Bone']) expect(apex.byTissue[t] ?? 0, `${t}: ${atag}`).toBeGreaterThan(30);
  expect(apex.interfaceAgreement, atag).toBe(1);
  expect(apex.interfaceDistanceMaxErr, atag).toBeLessThan(0.02);
  expect(apex.interfaceDistanceMaxErrCupola, atag).toBeLessThan(0.05);
  expect(apex.boundaryDistanceMaxErr, atag).toBeLessThan(0.02);
  // Los extremos de las 24 costillas (lo pidió la revisión del paso C1: el volumen apenas los toca): nubes de 22 680 puntos
  // alrededor de las uniones esternocostales, las condrocostales, las puntas y los extremos posteriores, hasta 0,05 mm de
  // los bordes. GPU real y SwiftShader, con la pared por región (decisión 17): 19 613 interiores (hueso 3450, cartílago
  // 1880), acuerdo 1 de tejido y de cara, |Δifd| ≤ 0,0004 mm y, en 2294 puntos de la banda del eco de la cortical o del
  // pericondrio, |n_GPU·n_TS| ≥ 0,9999997
  const ends = await page.evaluate(() => window.__lusTest!.ribEnds());
  const etag = JSON.stringify(ends);
  expect(ends.interiorPoints, etag).toBeGreaterThan(15_000);
  expect(ends.byTissue.Bone ?? 0, etag).toBeGreaterThan(1000);
  expect(ends.byTissue.Cartilage ?? 0, etag).toBeGreaterThan(1000);
  expect(ends.tissueAgreement, etag).toBe(1);
  expect(ends.faceAgreement, etag).toBe(1);
  expect(ends.faceDistanceMaxErr, etag).toBeLessThan(0.02);
  expect(ends.normalPoints, etag).toBeGreaterThan(1000);
  expect(ends.normalMin, etag).toBeGreaterThan(0.9999);
  // Cáscara: los puntos a 0,01–0,6 mm de una cara donde se dibuja su eco, según la CPU o la GPU. En el tórax la cara
  // interna de la pared (Peritoneum en la tabla de VExUS) es la pleura parietal. Con la parrilla del paso C1 y la pared por
  // región del C2, 17 626 puntos (2726 de la cortical costal) y acuerdo 1 con GPU real (con SwiftShader, 0,99994: un empate
  // en el umbral de prioridad de la cortical, a 1,300 mm)
  const shell = await page.evaluate(() => window.__lusTest!.interfaceShell());
  const stag = JSON.stringify(shell);
  expect(shell.points, stag).toBeGreaterThan(5000);
  // (lus-sim, decisión 17: en la pared torácica el primer plano intermuscular se funde con la fascia profunda; el oblicuo es
  // del abdomen, fuera de los planos de partida)
  for (const face of ['SkinFat', 'Scarpa', 'DeepFascia', 'TransversusPlane', 'Transversalis', 'Peritoneum', 'RibCortex'])
    expect(shell.byInterface[face] ?? 0, `${face}: ${stag}`).toBeGreaterThan(50);
  expect(shell.byInterface.ObliquePlane ?? 0, stag).toBe(0);
  expect(shell.agreement, stag).toBeGreaterThanOrEqual(0.999);
  // (decisión 42) la distancia, con la tolerancia que crece con el gradiente de la cara (`shellDistanceTolerance`): 0,02 mm donde
  // |∇d| ≈ 1; con la ladera de la cúpula de la decisión 27 (≈ 16 mm de pared por mm en z), SwiftShader se apartaba |∇d|·δx:
  // 0,025 mm, y 0,11 en la inspiración profunda, con δx ≈ 0,001 mm. Con la de la decisión 44 ya no se activa: 0,0088 y 0,0129
  // mm, bajo la fija; con la GPU real, ≤ 0,0067 mm en todos los puntos)
  expect(shell.distanceMaxErrOverTol, stag).toBeLessThan(1);
  // (decisión 37) las cápsulas del hígado y del bazo en las bases: la cara, su distancia y su normal (el volumen no las ve: deja
  // fuera lo que está a menos de 1 mm de un borde)
  const caps = await page.evaluate(() => window.__lusTest!.capsules());
  const ctag = JSON.stringify(caps);
  expect(caps.byInterface.LiverCapsule ?? 0, ctag).toBeGreaterThan(100);
  expect(caps.byInterface.SpleenCapsule ?? 0, ctag).toBeGreaterThan(100);
  // (decisión 43) la cápsula renal, en la escapular izquierda
  expect(caps.byInterface.RenalCapsule ?? 0, ctag).toBeGreaterThan(100);
  // (decisión 46) la luz de los vasos del hilio: la vena y la arteria esplénicas en la base izquierda, las renales en la escapular
  expect(caps.byInterface.VeinLumen ?? 0, ctag).toBeGreaterThan(VESSEL_FACE_MIN);
  expect(caps.byInterface.ArteryLumen ?? 0, ctag).toBeGreaterThan(VESSEL_FACE_MIN);
  // (decisión 50) y la de los subclavios por la fosa: la arteria en el tercio medio y la vena en el medial
  expect(caps.byPose['fossaTransverse:ArteryLumen'] ?? 0, ctag).toBeGreaterThan(VESSEL_FACE_MIN);
  expect(caps.byPose['subclavianVein:VeinLumen'] ?? 0, ctag).toBeGreaterThan(VESSEL_FACE_MIN);
  expect(caps.agreement, ctag).toBeGreaterThanOrEqual(0.999);
  expect(caps.distanceMaxErr, ctag).toBeLessThan(0.02);
  expect(caps.normalPoints, ctag).toBeGreaterThan(100);
  expect(caps.normalMin, ctag).toBeGreaterThan(0.999);
  // La pleura parietal de A0 frente a su gemelo, línea a línea: la registran las dos en las mismas líneas y en el mismo
  // sitio. GPU real: 0 mm (la bisección cae en múltiplos exactos de su paso final). SwiftShader: una decisión de la
  // bisección en una línea de 576 cambia con el redondeo y mueve D un paso final (0,0117 mm a 12 cm, 1/60 del eco de
  // 0,7 mm), y dz hasta 0,061 mm: con σ del borde blando ≥ σ_taper = 4 mm, la fracción de aire cambia < 1 %
  const pleura = await page.evaluate((error) => window.__lusTest!.pleuraEquivalence(error), LINE_ERROR);
  const ptag = JSON.stringify(pleura);
  // los tres puntos de partida y (lus-sim, decisión 18) la ventana cardiaca, sin pleura en su centro (el corazón toca la
  // pared), y el borde del pulmón en la axilar media izquierda
  // y (cobertura torácica) la cúpula pleural por la fosa supraclavicular; y (decisión 33) los tres de la espalda, con el paciente
  // sentado, bajo la pared posterior
  // y (decisión 42) el frénico y los siete del lado izquierdo: los puntos de partida y tres planos más
  expect(pleura.lines, ptag).toBe((START_POINTS.length + 3) * 192);
  for (const id of ['posteriorUpper', 'posteriorMiddle', 'posteriorBasal'].flatMap((x) => [x, `${x}Left`]))
    expect(pleura.centralDepthMm[id], `${id}: ${ptag}`).toBeGreaterThan(24);
  expect(pleura.centralDepthMm.supraclavicular, ptag).toBeGreaterThan(15);
  expect(pleura.cpuPleura, ptag).toBeGreaterThan(0.7 * pleura.lines);
  expect(pleura.centralDepthMm.cardiacWindow, ptag).toBe(-1);
  expect(pleura.centralDepthMm.leftBorder, ptag).toBeGreaterThan(0);
  expect(pleura.registrationMismatch, ptag).toBe(0);
  // un paso final de la bisección en los planos de antes; en la fosa supraclavicular (cobertura torácica), la cúpula pleural
  // oblicua: dos con SwiftShader (0,0234 mm en una línea que la cruza rasante a 101,6 mm), 1/30 del eco
  for (const [id, q] of Object.entries(pleura.depthQuantaByPose))
    expect(q, `${id}: ${ptag}`).toBeLessThanOrEqual((id === 'supraclavicular' ? 2 : 1) + 1e-3);
  // (lus-sim, decisión 17: con la pared torácica por región ese paso final cae, en la línea 150 del punto BLUE superior,
  // donde el borde del pulmón sube 5 mm por mm: dz 0,061 mm con SwiftShader, 0,0006 con la GPU real; antes, 0,032)
  expect(pleura.edgeMaxErrMm, ptag).toBeLessThan(0.1);
  // Las caras de la pared y de las costillas: la misma cara, normal y norma del gradiente en la GPU que en TS
  for (const startPoint of ['blueUpper', 'plaps'] as const) {
    const n = await page.evaluate((id) => window.__lusTest!.wallNormals({ startPoint: id }), startPoint);
    const ntag = `${startPoint}: ${JSON.stringify(n)}`;
    expect(n.points, ntag).toBeGreaterThan(300);
    expect(n.mismatched / (n.points + n.mismatched), ntag).toBeLessThan(0.01);
    // GPU real y SwiftShader: 1 − p05 ≈ 1·10⁻⁷ (VExUS pedía > 0,98, que deja pasar la normal del tronco en lugar de
    // la de la cara: 0,994, lo halló la revisión)
    expect(n.p05, ntag).toBeGreaterThan(0.9999);
    expect(n.normErrP95, ntag).toBeLessThan(0.01);
  }
  // La pasada A en cuatro etapas: la transmisión de un solo rayo es la del modelo de CPU (con costillas en el plano)
  const t = await page.evaluate(() => window.__lusTest!.transmissionParity({ startPoint: 'blueLower', every: 8, compound: false }));
  const ttag = JSON.stringify(t);
  expect(t.lines, ttag).toBeGreaterThan(5);
  expect(t.samples, ttag).toBeGreaterThan(300);
  expect(t.maxDiffDb, ttag).toBeLessThan(0.01);
  // lus-sim (decisión 20): la transmisión con apertura de A, con la fase del hueso de cada toma, y la que dibuja B, frente a
  // sus gemelos sobre los segmentos de la GPU (ningún empate; ≈ 2500–2700 de las ≈ 2800–3000 muestras con hueso en el cono en el BLUE
  // inferior con una línea de cada 8); y la costilla de cada línea de A0 (su entrada y su salida exactas, la bisección del
  // espejo) frente a la de TS sobre la clasificación de la CPU: 0 mm. El desacuerdo se exige en potencia en la escala de los
  // términos del cono, 10·log10(1 + |T_TS² − T_GPU²|/T_incoherente²) (`apertureParity.ts`; decisión 39, nota de la paridad):
  // bajo una costilla la suma coherente casi se anula (hasta 28 dB por debajo de la incoherente) y la diferencia cruda
  // amplifica el error float32 de la GPU. Con SwiftShader, en 24 instantes del reloj con la mano (03-10-2026): la cruda hasta
  // 0,030 dB (18–20 de 24 por encima de 0,01 en tres barridos), en potencia ≤ 0,0006 dB; sin la mano, 0,0071 y 0,0004. El umbral, 0,005 dB:
  // ≈ 8 veces el máximo medido, y por debajo de lo que da k × 1,001 en la GLSL (0,0078). La cruda, la cancelación máxima y
  // la fracción con cancelación > 20 dB van en el mensaje
  const la = t.look0Aperture!;
  const latag = JSON.stringify(la);
  expect(la.boneSamples, latag).toBeGreaterThan(0.5 * la.samples);
  expect(la.apertureMaxPowerDiffDb, latag).toBeLessThan(0.005);
  expect(la.drawnMaxPowerDiffDb, latag).toBeLessThan(0.005);
  expect(la.ambiguous, latag).toBeLessThan(0.01 * la.samples);
  const bc = t.boneChord!;
  expect(bc.lines, JSON.stringify(bc)).toBeGreaterThan(5);
  expect(bc.mismatched, JSON.stringify(bc)).toBe(0);
  expect(bc.maxErrMm, JSON.stringify(bc)).toBeLessThanOrEqual(bc.quantumMm + 1e-5);
  // Lo mismo en inspiración máxima: el diafragma 53 mm más abajo (la deformación respiratoria entra en los dos
  // gemelos; en reposo, con el descenso en 0, un signo cambiado de su uniform solo se veía por azar). Desde la decisión 22 la
  // excursión es la de la base y la inversa del campo, una bisección en la vertical (TS y GLSL): el barrido suma los planos
  // donde el campo cambia deprisa (la ventana cardiaca, el borde de la LAM izquierda y la cortina de la derecha) y la pleura
  // de A0 en los nueve planos de la equivalencia de la pleura (cobertura torácica: con la fosa supraclavicular; decisión 33: y la espalda)
  const caudal = await page.evaluate(() => {
    const sim = window.__lusTest!.sim();
    sim.patient.respiratoryPattern = 'apnea-inspiratory';
    window.__lusTest!.advance(4);
    return sim.sample.resp.diaphragmCaudalMm;
  });
  expect(caudal).toBeGreaterThan(50);
  const insp = await page.evaluate(
    (error) => ({
      vol: window.__lusTest!.volumeEquivalence(20_000),
      sweep: window.__lusTest!.equivalenceSweep({ inspiration: true }),
      shell: window.__lusTest!.interfaceShell(),
      pleura: window.__lusTest!.pleuraEquivalence(error),
    }),
    LINE_ERROR,
  );
  const itag = JSON.stringify({ caudal, ...insp });
  expect(insp.vol.interiorPoints, itag).toBeGreaterThan(15_000);
  expect(insp.vol.tissueAgreement, itag).toBe(1);
  expect(insp.vol.interfaceAgreement, itag).toBe(1);
  expect(insp.vol.interfaceDistanceMaxErr, itag).toBeLessThan(0.02);
  expect(insp.vol.interfaceDistanceMaxErrCupola, itag).toBeLessThan(0.05);
  expect(insp.vol.boundaryDistanceMaxErr, itag).toBeLessThan(0.02);
  expect(insp.vol.boundaryDistanceMaxErrHeart, itag).toBeLessThan(0.02);
  expect(insp.vol.boundaryHeartSteps, itag).toBeLessThanOrEqual(0.001 * insp.vol.heartVolumePoints);
  expect(insp.sweep.map((r) => r.id)).toEqual([
    ...START_POINTS.map((p) => p.id),
    'cardiacWindow',
    'leftBorder',
    'supraclavicular',
    'rightCurtain',
  ]);
  // (decisión 22) medido con GPU real y con SwiftShader: 1 en los seis planos, en la respiración tranquila y con 53 mm; con la
  // GLSL en dos pasos de punto fijo la GPU real da 0,992 en el peor: ≥ 0,999 la ve (con 0,99 no la veía)
  for (const r of insp.sweep) expect(r.interiorAgreement, itag).toBeGreaterThanOrEqual(0.999);
  expect(insp.shell.agreement, itag).toBeGreaterThanOrEqual(0.999);
  expect(insp.shell.distanceMaxErrOverTol, itag).toBeLessThan(1);
  expect(insp.pleura.lines, itag).toBe((START_POINTS.length + 3) * 192);
  expect(insp.pleura.centralDepthMm.cardiacWindow, itag).toBe(-1);
  expect(insp.pleura.registrationMismatch, itag).toBe(0);
  for (const [id, q] of Object.entries(insp.pleura.depthQuantaByPose))
    expect(q, `${id}: ${itag}`).toBeLessThanOrEqual((id === 'supraclavicular' ? 2 : 1) + 1e-3);
  expect(insp.pleura.edgeMaxErrMm, itag).toBeLessThan(0.1);
  expect(errors).toEqual([]);
});

test('el latido (fase 2 del corazón): la GPU y la TS coinciden en cinco fases y el corazón se mueve', async ({ page }) => {
  // con SwiftShader la aplicación no hornea el latido (tardaría de 16 a 80 veces el de telediástole): la prueba hornea 6 capas en la
  // ventana; con GPU ya late entero
  test.setTimeout(patience(900_000));
  const errors = await openBench(page);
  const beat = await page.evaluate(() => {
    const hooks = window.__lusTest!;
    const sim = hooks.sim();
    const t = sim.scene.torso;
    const w = sim.scene.heart.window;
    hooks.setPose({ phi: Math.acos(47.5 / t.a), z: w.z, lift: 0, yaw: 0, rock: 0, tilt: 0 });
    return hooks.heartBeat(6);
  });
  console.log(`CORAZON latido: capas ${beat.k0}–${beat.k1} en ${(beat.ms / 1000).toFixed(1)} s`);
  const r = await page.evaluate(() => window.__lusTest!.heartBeatEquivalence([0.02, 0.2, 0.44, 0.65, 0.92], 1500));
  const tag = JSON.stringify(r);
  console.log(
    `CORAZON latido: ${r.points} puntos, ${r.moving} cambian; ${r.phases.map((p) => `${p.phase}: ${p.agreement.toFixed(4)} (${p.heart})`).join(', ')}`,
  );
  expect(r.points, tag).toBeGreaterThan(1000);
  for (const p of r.phases) {
    expect(p.agreement, tag).toBeGreaterThanOrEqual(0.995);
    expect(p.heart, tag).toBeGreaterThan(300);
  }
  // el corazón late: muchos puntos cambian de tejido entre fases
  expect(r.moving, tag).toBeGreaterThan(100);
  expect(errors).toEqual([]);
});

test('F-T34: señal en el trayecto reflejado y nivel en la proyección de la columna con el pulmón aireado', async ({ page }) => {
  // lus-sim (decisión 37): la sonda bajo el borde del pulmón (la axilar media derecha en el EIC8, la axilar posterior en el EIC10
  // de los dos lados), con el haz hacia la cabeza y 16 cm de profundidad, en apnea espiratoria. La pasada A refleja el rayo en el
  // primer pulmón del tórax (el espejo, decisión 57) y la B forma lo que encuentra por el camino reflejado. El umbral de
  // señal no identifica el órgano (decisión 136). Se registra el nivel compensado anterior al mapa de grises y el gris del cuadro en
  // 20 mm de tejido real antes del espejo y 20 de virtual detrás (`mirrorBench.ts`). Presente: el virtual a ≥ 6 dB sobre el ruido
  // del receptor (`PRESENT_MIN_DB`; medido con GPU real, 03-10-2026: −69,0 / −76,1 / −70,7 / −76,0 dB; con la mutación de la GLSL
  // «sin espejo, el rayo sigue recto», −89,5 / −88,2 / −87,9 / −88,1: la prueba la ve). La columna: en la cuarta vista 45 líneas,
  // rectas tras el espejo, la encontrarían; ahí el nivel (−72,9) no supera el del tejido real (−66,4). La tercera parte, el
  // virtual ≥ 3 dB más débil que el real tras la compensación, se exige en las dos adquisiciones. El gris se registra sin inferir visibilidad clínica.
  test.setTimeout(patience(300_000));
  const errors = await openBench(page);
  const views = await measureMirror(page, true);
  const tag = JSON.stringify(views);
  console.log('F-T34', tag);
  for (const v of views) {
    // El contraste absoluto debe mantenerse también en la adquisición con intervenciones.
    expect(v.contrastDb, tag).toBeGreaterThanOrEqual(3);
    const c = v.components!;
    expect(c.contrastDb, tag).toBeCloseTo(v.field!.contrastDb, 4);
    expect(c.received.lines, tag).toBe(v.lines);
    expect(c.changes.direct, tag).toBeGreaterThan(0);
    expect(c.changes.modified, tag).toBeGreaterThan(0);
    expect(c.changes.reflected, tag).toBe(c.virtual!.samples);
    expect(c.smooth.lines, tag).toBe(v.lines);
    expect(v.field!.contrastDb, tag).toBeGreaterThan(c.smoothField!.contrastDb);
    expect(v.virtualDb, tag).toBeLessThan(c.smooth.virtualDb);
    expect(v.display.virtual.black, tag).toBeLessThan(v.display.virtual.pixels);
    expect([c.residualDb, c.received.realDb, c.received.virtualDb].every(Number.isFinite), tag).toBe(true);
    if (c.real!.interfacePower && c.virtual!.interfacePower) expect(Number.isFinite(c.interfaceDb), tag).toBe(true);
    else expect(c.interfaceDb, tag).toBeNull();
    for (const band of [c.real!, c.virtual!]) {
      expect(band.samples, tag).toBeGreaterThan(0);
      expect(band.power, tag).toBeGreaterThan(0);
      expect((band.residualPower + band.interfacePower + band.crossPower) / band.power, tag).toBeCloseTo(1, 8);
      // Comprobar la linealidad con el campo medido a media amplitud, no reconstruido por resta.
      expect(band.halfRelativeRms, tag).toBeLessThan(0.001);
    }
    if (v.column.lines > 0) expect(v.column.columnDb, tag).toBeLessThanOrEqual(v.realDb);
  }
  expect(views[3].column.lines, tag).toBeGreaterThanOrEqual(20);
  expect(errors).toEqual([]);
});

test('F-T34: el virtual ≥ 3 dB más débil que el real en el nivel compensado', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await openBench(page);
  const views = await measureMirror(page);
  const tag = JSON.stringify(views);
  console.log('F-T34 contraste', tag);
  expect(errors).toEqual([]);
  // El mínimo debe cumplirse en las cuatro vistas, además del control de presencia y columna.
  const minimum = Math.min(...views.map((v) => v.contrastDb));
  expect(minimum, tag).toBeGreaterThanOrEqual(3);
});

test('el gas del estómago bajo la cúpula izquierda: su sombra y sus reverberaciones emergen de la física (decisión 43)', async ({
  page,
}) => {
  // lus-sim (decisión 43): la LMC izquierda en el EIC7 (el espacio de Traube), 10 cm, apnea espiratoria. La pasada A encuentra el
  // gas del estómago y la B forma detrás las reverberaciones (a 2, 3 y 4 veces su profundidad) y la cola sucia del gas que no es
  // pulmón; nada se pinta. Se mide en el nivel mostrado (`gasBench.ts`) y frente a la mutación del estómago sin gas (`noGas`,
  // las mismas ventanas; hasta la decisión 68, lleno de líquido; desde ella, pared plegada): con SwiftShader (03-10-2026), la sombra a 10–40 mm del gas, −59,2 dB frente a −53,8 sin gas, y
  // la primera reverberación 1,9 dB sobre el valle (sin gas, 2,6 bajo él). Los umbrales, cerca de la mitad de lo medido
  // [SUPUESTO]: la base no da cuánto (Sommer y Taylor; Rubin y cols.)
  test.setTimeout(patience(600_000));
  const errors = await openBench(page);
  const gas = await page.evaluate(() => window.__lusTest!.stomachGas({ depthMm: 100 }));
  const fluid = await page.evaluate(() => window.__lusTest!.stomachGas({ depthMm: 100, noGas: true }));
  const tag = JSON.stringify({ gas, fluid });
  console.log('GAS', tag);
  expect(gas.lines, tag).toBeGreaterThanOrEqual(100);
  expect(gas.gasMm, tag).toBeGreaterThan(15);
  expect(gas.gasMm, tag).toBeLessThan(30);
  // la sombra: más oscura que el tejido que se vería sin el gas
  expect(fluid.shadowDb - gas.shadowDb, tag).toBeGreaterThanOrEqual(2.5);
  // la reverberación: sobre el valle con gas, y no sin él
  expect(gas.reverbDb - gas.troughDb, tag).toBeGreaterThanOrEqual(1);
  expect(gas.reverbDb - gas.troughDb - (fluid.reverbDb - fluid.troughDb), tag).toBeGreaterThanOrEqual(2);
  expect(errors).toEqual([]);
});

test('el gas del estómago: su cara brilla (la reflexión del gas, ≥ 6 dB sobre la pared de delante)', async ({ page }) => {
  // Hasta la decisión 68 era un `test.fail`: la pasada B del gas que no es pulmón (de VExUS) dibujaba las reverberaciones k ≥ 2 y la
  // cola sucia, pero no el eco de la propia cara del gas (k = 1), 10,6 dB bajo la pared de delante. Ahora es una cara de la tabla
  // (`Interface.GasLumen`), en la pared parietal del estómago y en la del colon. El umbral, [SUPUESTO]: un reflector casi total
  // frente a la pared gástrica
  test.setTimeout(patience(600_000));
  await openBench(page);
  const gas = await page.evaluate(() => window.__lusTest!.stomachGas({ depthMm: 100 }));
  console.log('GASFACE', JSON.stringify(gas));
  expect(gas.faceDb - gas.beforeDb, JSON.stringify(gas)).toBeGreaterThanOrEqual(6);
});

/** Las cuatro vistas del espejo de F-T34 (decisiones 37 y 135). */
async function measureMirror(page: Page, components = false) {
  const flat = { lift: 0, yaw: 0, tilt: 0, rock: 0.7 };
  const views = await page.evaluate(
    ({ poses, components }) => poses.map((pose) => window.__lusTest!.mirror({ pose, depthMm: 160, components })),
    {
      components,
      poses: [
        { ...flat, phi: Math.PI, z: -49.6 },
        { ...flat, phi: 1.125 * Math.PI, z: -79 },
        { ...flat, phi: -0.125 * Math.PI, z: -79 },
        // la LAP izquierda con el haz hacia la cabeza y la columna (yaw 0,3, tilt 0,4): 3 de cada 24 líneas, rectas tras el espejo,
        // encontrarían la columna sobre el diafragma
        { ...flat, phi: -0.125 * Math.PI, z: -79, yaw: 0.3, tilt: 0.4 },
      ],
    },
  );
  expect(views).toHaveLength(4);
  // Control positivo de la geometría central derecha. No se presupone tejido esplénico por el lado de la sonda.
  for (const { support } of views.slice(0, 2)) expect(support.liver.paired, JSON.stringify(support)).toBeGreaterThan(support.pairs / 2);
  for (const v of views) {
    const tag = JSON.stringify(v);
    expect(v.lines, tag).toBeGreaterThanOrEqual(20);
    expect(v.support.matched + v.support.rejected, tag).toBe(v.lines);
    const { path, single, aperture, coupled } = v.transmission;
    const { coupled: contact, uncoupled: air } = v.sensitivity!;
    expect(air.lines, tag).toBe(path.uncoupled);
    expect(contact.lines + air.lines, tag).toBe(v.lines);
    expect(contact.inverted + air.inverted, tag).toBe(v.sensitivity!.inverted);
    expect(v.sensitivity!.realDb, tag).toBeCloseTo(v.realDb, 6);
    expect(v.sensitivity!.virtualDb, tag).toBeCloseTo(v.virtualDb, 6);
    for (const group of [contact, air]) {
      for (const value of [group.realDb, group.virtualDb, group.medianDb]) {
        if (group.lines) expect(Number.isFinite(value), tag).toBe(true);
        else expect(value, tag).toBeNull();
      }
    }
    expect(path.lines, tag).toBe(v.lines);
    expect(path.clear + path.uncoupled, tag).toBeLessThanOrEqual(v.lines);
    for (const stage of [single, aperture, coupled]) {
      expect(Number.isFinite(stage?.rawDb), tag).toBe(true);
      expect(Number.isFinite(stage?.compensatedDb), tag).toBe(true);
    }
    // Antes del fallo esperado, comprobar la paridad de las dos bandas por separado. Un error
    // común de ganancia quedaría oculto en el contraste. Misma tolerancia que en lateralParity.
    expect(v.sensitivity?.lines, tag).toBe(v.lines);
    expect(v.sensitivity?.inverted, tag).toBeLessThanOrEqual(v.lines);
    expect([v.sensitivity?.medianDb, v.sensitivity?.withoutOne?.minDb, v.sensitivity?.withoutOne?.maxDb].every(Number.isFinite), tag).toBe(
      true,
    );
    expect(Number.isFinite(v.field?.rawContrastDb), tag).toBe(true);
    expect(Number.isFinite(v.field?.contrastDb), tag).toBe(true);
    const { axial, twin, confined } = v.receiver;
    for (const stage of [axial, twin, confined, v.receiver.eligibleOnly]) expect(Number.isFinite(stage?.contrastDb), tag).toBe(true);
    expect(Math.abs(twin!.realDb - v.realDb), tag).toBeLessThan(0.01);
    expect(Math.abs(twin!.virtualDb - v.virtualDb), tag).toBeLessThan(0.01);
    expect(v.support.matched, tag).toBeGreaterThan(v.support.rejected);
    expect(v.virtualDb, tag).toBeGreaterThanOrEqual(PRESENT_MIN_DB);
    expect([v.realDb, v.virtualDb, v.contrastDb, v.rawContrastDb, v.fixedContrastDb, v.depthEffectDb].every(Number.isFinite), tag).toBe(
      true,
    );
    expect(v.display.overlap, tag).toBeGreaterThanOrEqual(0);
    expect(v.display.overlap, tag).toBeLessThanOrEqual(1);
    const bands = [v.display.real, v.display.virtual];
    expect(v.display.positiveOverlap === null, tag).toBe(bands.some((b) => b.black === b.pixels));
    for (const band of bands) {
      expect(band.black + band.white, tag).toBeLessThanOrEqual(band.pixels);
      expect(band.pixels, tag).toBeGreaterThan(0);
      expect(Number.isFinite(band.mean), tag).toBe(true);
    }
  }
  return views;
}

test('el moteado del músculo de la pared es el de cuatro subbandas: ni una red de ceros ni una mancha lisa', async ({ page }) => {
  // Guarda de fidelidad de imagen (la de VExUS en el hígado). Con una sola banda, la envolvente de un moteado plenamente desarrollado tiene
  // SNR = 1,91; con las cuatro subbandas de la recepción, que se solapan (decisión 78), 2,2–2,55 por vista y 2,42 de media (GPU real).
  // Detectar intensidad (1,0), sumar magnitudes antes del haz (≈ 9) o suavizar la envolvente (≈ 3,7) salen de la banda
  // (`src/validation/speckle.test.ts`). El tórax no tiene un tejido sin estructura tan grande como el hígado: el músculo de la pared
  // entre sus estrías y sus caras. Con las costillas a su altura real (decisión 71) y las estrías onduladas (decisión 69), entre dos
  // costillas de la pared baja apenas cabe un parche de 16 × 8; el músculo grueso y sin hueso delante es el pectoral, en los dos primeros
  // espacios (z 150–170): las vistas están ahí, a los dos lados y a 10–45 mm de la línea media. El mínimo de parches no cambia: 92 con la
  // GPU real (con la pared de antes, a z 70–160, 71).
  test.setTimeout(patience(300_000));
  const errors = await openBench(page);
  const stats = await page.evaluate(() => {
    const views = [
      [0.41, 160, 0],
      [0.43, 160, 0],
      [0.45, 160, 0],
      [0.45, 170, 0],
      [0.55, 160, 0],
      [0.55, 170, 0],
      [0.57, 150, 0],
    ] as const;
    return views.map(([phi, z, yaw]) =>
      window.__lusTest!.speckle({ compound: false, pose: { phi: phi * Math.PI, z, lift: 0, yaw, rock: 0, tilt: 0 } }),
    );
  });
  const patches = stats.reduce((s, v) => s + v.patches, 0);
  const snr = stats.reduce((s, v) => s + (v.patches ? v.snr * v.patches : 0), 0) / patches;
  const tag = JSON.stringify({ patches, snr, stats });
  expect(patches, tag).toBeGreaterThan(40);
  expect(snr, tag).toBeGreaterThan(2.05);
  expect(snr, tag).toBeLessThan(2.85);
  expect(errors).toEqual([]);
});

test('el mapa de grises de la GPU es el de `greyMap.ts`: con codo y sin él, del negro a la línea pleural', async ({ page }) => {
  // el gris mostrado de cada píxel frente al que da la envolvente en su (θ, r) con la cuenta de la CPU (`displayLevelDb` y
  // `greyOfLevel`): la imagen, sin pasada de por medio, dice si la GLSL y el TS se separan
  test.setTimeout(patience(300_000));
  const errors = await openBench(page);
  for (const greyKnee of [null, 1]) {
    const q = await page.evaluate((knee) => {
      const hooks = window.__lusTest!;
      const sim = hooks.sim();
      hooks.goToMeasurementView('blueUpper');
      hooks.calibrationOverride(knee === null ? null : { greyKnee: knee });
      try {
        sim.render();
        const r = sim.renderer;
        const env = r.readEnvelope();
        const shown = r.readDisplay();
        const depth = sim.bmode.depthMm;
        const half = sim.transducer.halfSector;
        const at = (l: number, s: number) =>
          env.data[Math.min(env.samples - 1, Math.max(0, s)) * env.lines + Math.min(env.lines - 1, Math.max(0, l))];
        const px: [number[], number, number, number][] = [];
        for (let y = 2; y < shown.height; y += 5)
          for (let x = 2; x < shown.width; x += 5) {
            const b = r.pixelToBeam(x + 0.5, y + 0.5, sim.transducer, depth);
            if (!b || Math.abs(b.theta) > 0.97 * half || b.r < 1 || b.r > depth - 1) continue;
            const u = ((b.theta + half) / (2 * half)) * env.lines - 0.5;
            const v = (b.r / depth) * env.samples - 0.5;
            const l = Math.floor(u);
            const s = Math.floor(v);
            // el negro lo da casi cualquier mapa: solo cuentan los píxeles con señal
            const g = shown.gray[y * shown.width + x];
            const line = (i: number) => at(i, s) + (at(i, s + 1) - at(i, s)) * (v - s);
            if (g > 0) px.push([[line(l - 1), line(l), line(l + 1), line(l + 2)], b.r, g, u - l]);
          }
        return { px, bmode: sim.bmode, fMHz: sim.profile.bEffectiveMHz, knee: r.calibration.greyKnee };
      } finally {
        hooks.calibrationOverride(null);
      }
    }, greyKnee);
    const greyAt = (e: number, r: number): number => {
      const level = 1 + displayLevelDb(20 * Math.log10(Math.max(e, 1e-7)), r, q.bmode, q.fMHz) / q.bmode.dynamicRangeDb;
      return greyOfLevel(level, GREY_CURVE, q.knee);
    };
    const diffs = q.px.map(([lines, r, g, f]) => {
      // entre líneas, sobre el gris (decisión 89, `scanInterpolation.ts`)
      const grey = lineWeights(f).reduce((a, w, k) => a + w * greyAt(lines[k], r), 0);
      return { g, d: Math.abs(255 * Math.min(1, Math.max(0, grey)) - g) };
    });
    const sorted = diffs.map((x) => x.d).sort((a, b) => a - b);
    const tag = JSON.stringify({
      codo: q.knee,
      n: diffs.length,
      p50: sorted[sorted.length >> 1],
      p99: sorted[Math.floor(0.99 * sorted.length)],
    });
    console.log(`MAPA GPU/TS ${tag}`);
    expect(q.knee, tag).toBe(greyKnee ?? GREY_KNEE);
    expect(diffs.length, tag).toBeGreaterThan(5000);
    // hay píxeles por encima del codo (gris 57): la prueba lo ejercita
    expect(diffs.filter((x) => x.g > 100).length, tag).toBeGreaterThan(100);
    // medio escalón de 8 bits, y en el 1 % que cruza un borde brusco, los pesos de 8 bits del filtro de la textura
    expect(sorted[sorted.length >> 1], tag).toBeLessThan(0.5);
    expect(sorted[Math.floor(0.99 * sorted.length)], tag).toBeLessThan(1.5);
  }
  expect(errors).toEqual([]);
});

test('serie pleural y copias de pared en la envolvente con el preajuste habitual', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await openBench(page);
  for (const startPoint of ['blueUpper', 'blueLower', 'plaps'] as const) {
    const a = await page.evaluate(
      (id) => window.__lusTest!.aLines({ startPoint: id, respiration: 'apnea-expiratory', response: true }),
      startPoint,
    );
    const rows = a.response!;
    console.log('SERIE_JSON ' + JSON.stringify({ startPoint, pleuraMm: a.pleuraMm, groups: a.groups, rows }));
    for (const order of a.orders.slice(0, 3)) {
      const selected = rows.filter((x) => x.k === order.k);
      expect(selected.length).toBeGreaterThan(0);
      expect(new Set(selected.map((r) => r.line)).size).toBe(order.groups);
      expect(selected.filter((x) => x.detected)).toHaveLength(order.peaks);
      for (const row of selected)
        for (const part of [
          row.withoutPleura,
          row.withoutWall,
          row.withoutProjection,
          row.withoutReplicas,
          row.withoutReceiverWall,
          row.withoutBoth,
        ]) {
          if (row.detected && part.detected) expect(Number.isFinite(part.shiftMm)).toBe(true);
          else expect(part.shiftMm).toBeNull();
          if (!row.detected) expect(part.dropDb).toBeNull();
          else expect(Number.isFinite(part.dropDb)).toBe(true);
        }
    }
    // Controles positivos en el preajuste. Un pico residual cercano puede proceder de otra fuente.
    for (const k of [1, 2]) expect(rows.some((row) => row.k === k && row.detected && row.withoutPleura.dropDb! > 0)).toBe(true);
    expect(rows.some((row) => row.detected && Math.abs(row.withoutWall.dropDb!) > 0)).toBe(true);
    // Mismo índice del pico. La fase de otros ecos puede invertir el efecto en un grupo individual.
    const first = rows.filter((row) => row.k === 2 && row.detected);
    expect(first.some((row) => row.withoutReplicas.dropDb! > 0)).toBe(true);
    expect(first.some((row) => row.withoutProjection.dropDb! < 0)).toBe(true);
    // El primer eco permanece al retirar únicamente las réplicas.
    const primary = rows.filter((row) => row.k === 1 && row.detected);
    expect(primary.length).toBeGreaterThan(0);
    for (const row of primary) {
      expect(row.withoutProjection.dropDb).toBe(0);
      expect(row.withoutReplicas.dropDb).toBe(0);
    }
  }
  expect(errors).toEqual([]);
});

test('líneas A en la envolvente de la GPU: a k veces la línea pleural mostrada (F-T01) y separadas por la profundidad de la pleura', async ({
  page,
}) => {
  // Meta F-T01 (`docs/knowledge/physics.md` §3.3): la línea A de orden k a k·z_pl MOSTRADO ± 0,5 mm (o 1 píxel), medida
  // a lo largo de cada haz, con el perfil axial promediado lateralmente como la métrica A1 del banco de referencia.
  // Desde la decisión 15 la rama del pulmón de la pasada B dibuja la línea pleural y sus réplicas centradas en su cruce
  // (`pleuraSeriesEcho`), en la mirada 0 y en la dirigida. Con SwiftShader y con GPU real (Apple M4), en los tres puntos de
  // partida y en apnea espiratoria (27-09-2026, con la parrilla del paso C1, decisión 16, y la pared torácica por región del
  // C2, decisión 17: la pleura a 17,3, 14,0 y 16,7 mm, en 12, 10 y 7 grupos; las líneas del borde caudal del PLAPS que caen
  // bajo el borde del pulmón, sin pulmón detrás, no cuentan):
  //  - frente al cruce de la pleura D del gemelo de A0: los órdenes 1–4, a −0,15…+0,11 mm de k·D (antes de la decisión 15,
  //    con el perfil de la cara de un lado, −0,43…−0,26: toda la serie 0,35 mm por encima de su cruce), y la separación
  //    entre órdenes a ≤ 0,11 mm de D;
  //  - frente a la línea pleural mostrada (F-T01): los órdenes 2–4 a −0,31…+0,11 mm (antes de la decisión 15, el 2 a
  //    +0,27…+0,39, el 3 a +0,56…+0,76 y el 4 a +0,87…+1,13). 1 píxel = 0,268 mm;
  //  - con la composición espacial (la envolvente de K con el anillo lleno; el preajuste pulmonar la apaga, pero la consola
  //    la enciende): a −0,15…+0,11 mm de k·D y F-T01 a −0,41…+0,02 mm. El peso de las miradas dirigidas en K cambia en D
  //    (`curtainSteerWeight`: 1 encima, 1 − fAir debajo), sobre el pico de la línea pleural.
  //  - la geometría se mide con la pleura lisa (σz ≈ 0): 25-12-2026, con GPU real, los cuatro órdenes a ≤ 0,11 mm de k·D en todos los
  //    grupos, también el 4.º (antes se le perdonaba el 10 %). La del simulador es rugosa y su rugosidad cambia a lo largo de la línea
  //    (decisión 69): el eco difuso, de fase propia, corre el pico de un grupo hasta 0,21 mm, y medir desde esa línea lo multiplica por
  //    k (0,68 mm en el 3.º y 0,86 en el 4.º, en 1–2 grupos). Eso le pasa también a una pleura real y no es un error de la serie.
  test.setTimeout(patience(600_000));
  const errors = await openBench(page);
  /** Cuántos errores caben en la tolerancia, y cuántos se exigen: todos, o con la pleura rugosa el 90 %. */
  const within = (errs: number[], tol: number): number => errs.filter((e) => Math.abs(e) <= tol).length;
  const needed = (n: number, smooth: boolean): number => (smooth ? n : Math.floor(0.9 * n));
  /** Grupos en que se exige ver el orden: casi todos; el 4.º, a 9–11 dB de prominencia con la pleura a 14–17 mm, en la mitad. */
  const seenIn = (o: { k: number; groups: number }): number => Math.floor((o.k <= 3 ? 0.9 : 0.5) * o.groups);
  for (const [smooth, compound] of [
    [true, false],
    [true, true],
    [false, false],
    [false, true],
  ] as const)
    for (const startPoint of ['blueUpper', 'blueLower', 'plaps'] as const) {
      // F-T01 es la geometría de la serie y no depende de R_t: se mide con R_t en el borde de arriba de su rango (0,5,
      // decisión 35), con el que se ven los órdenes 1–4. Con el del simulador (0,05) cada orden cae ≈ 35 dB y el 3.º queda bajo
      // el ruido; el orden 2 con el preajuste lo comprueba `fidelidad.spec.ts`
      const a = await page.evaluate(
        ([id, c, rt, flat]) => {
          const hooks = window.__lusTest!;
          hooks.calibrationOverride({ pleuraRt: rt, ...(flat ? { pleuraSigmaZMm: 0.001 } : {}) });
          try {
            return hooks.aLines({ startPoint: id, respiration: 'apnea-expiratory', compound: c });
          } finally {
            hooks.calibrationOverride(null);
          }
        },
        [startPoint, compound, PLEURA_RT_RANGE[1], smooth] as const,
      );
      const tag = `${startPoint}, pleura ${smooth ? 'lisa' : 'rugosa'}${compound ? ' (compuesto)' : ''}: ${JSON.stringify(a)}`;
      // Conservar detectabilidad y geometría también en ejecuciones verdes de calibración.
      console.log(`ALINES_JSON ${JSON.stringify({ startPoint, smooth, compound, stats: a })}`);
      expect(a.groups, tag).toBeGreaterThanOrEqual(6);
      // la pleura a 14–17 mm (la pared torácica por región, decisión 17; antes, la del abdomen de VExUS, a 25–29 mm, con 4
      // órdenes): caben 6–8 órdenes en los 12 cm del preajuste. Se exigen los 1–4; los de más allá, a 6–8 dB de
      // prominencia (el 5.º en 4 de 12 grupos del punto BLUE superior, el 6.º en 1–2), no se distinguen del fondo
      expect(a.orders.map((o) => o.k).slice(0, 4), tag).toEqual([1, 2, 3, 4]);
      for (const o of a.orders.filter((x) => x.k <= 4)) {
        // cada orden se ve en casi todos los grupos; la línea A de orden 4 es la más débil: con la pared heredada, a ~10 cm y
        // 16 dB de prominencia en el PLAPS, se perdía en 1 de sus 6 grupos; con la pared torácica por región (decisión 17), a
        // 6–7 cm y 9–11 dB, en 3 de 7–10 grupos (GPU real y SwiftShader, 27-09-2026). No es que se debilite: en el punto BLUE
        // superior su pico sube de −32,2 a −28,8 dB (envolvente), pero el fondo de su ventana de ±4 mm sube de −57,7 a −41,7:
        // la serie de las copias de la pared, más delgada, pierde 12 dB por orden en lugar de 17, y las réplicas de la pleura
        // siguen perdiendo ≈ 24
        expect(o.peaks, tag).toBeGreaterThanOrEqual(seenIn(o));
        // la serie, la línea pleural incluida, en k·D: un tercio de la FWHM axial del pulso (el perfil de la cara de un
        // lado la dejaba 0,35 mm por encima y fallaba aquí). Con la pleura lisa, en todos los grupos; con la rugosa, en el 90 % de los de
        // los órdenes 1–3 (el 4.º, a 9–11 dB del fondo, queda para la lisa)
        if (smooth || o.k <= 3) expect(within(o.errMm, 0.2), tag).toBeGreaterThanOrEqual(needed(o.errMm.length, smooth));
        // la separación entre líneas A es la profundidad de la pleura (guía §18): un tercio de la FWHM axial del pulso
        if (o.k >= 2 && (smooth || o.k <= 3))
          expect(within(o.spacingErrMm, 0.2), tag).toBeGreaterThanOrEqual(needed(o.spacingErrMm.length, smooth));
      }
      // F-T01 frente a la línea pleural mostrada, en los órdenes 1–4 (el 1 es la línea pleural: r_1 − 1·r_1 = 0)
      const goal = Math.max(0.5, a.pixelMm);
      for (const o of a.orders.filter((x) => x.k >= 2 && x.k <= 4)) {
        // con la rugosa, el corrimiento de su propia línea (0,2 mm y la mitad del píxel), k veces
        const tol = smooth ? goal : Math.max(goal, o.k * (0.2 + a.pixelMm / 2));
        const worst = Math.max(Math.abs(o.minShownErrMm), Math.abs(o.maxShownErrMm));
        expect(
          within(o.shownErrMm, tol),
          `F-T01, orden ${o.k}: el peor ${worst.toFixed(2)} mm frente a ${tol} mm (${tag})`,
        ).toBeGreaterThanOrEqual(o.shownErrMm.length);
      }
    }
  expect(errors).toEqual([]);
});

/**
 * F-T08 en el BLUE inferior clínico de la regla de las manos (decisión 42; limitación `rib-core-leak-center`) [aún no se cumple].
 * En el núcleo de la sombra de las dos costillas que lo rodean, la línea pleural sale en la pantalla sobre el negro: hasta 7,0 dB con
 * la GPU real (la línea 60, junto al borde del núcleo; 24-12-2026, con el punto en el centro del EIC4; antes, sobre la 5.ª costilla,
 * 10,9 en la 84). Un gris muy oscuro, pero no el negro que pide la meta. La prueba exige que la meta aún falle por eso (que se vea
 * en el núcleo de las sombras del tercio central); cuando se cumpla, falla y hay que pasar la pose a la prueba de F-T08 de abajo. El núcleo, con el borde de la sombra medido más allá del sector (`shadowEdgeLines`): la costilla de la izquierda sigue
 * tres líneas fuera, así que la línea del borde no es núcleo (con la suposición de antes, que la costilla seguía, lo era y salía
 * 8,1 dB sobre el negro).
 */
test('F-T08 en el BLUE inferior de la regla de las manos: la línea pleural asoma sobre el negro en el núcleo de la sombra central [aún no se cumple]', async ({
  page,
}) => {
  test.setTimeout(patience(300_000));
  const errors = await openBench(page);
  const sp = START_POINTS.find((p) => p.id === 'blueLower')!;
  const pose = { phi: sp.phi, z: sp.z, lift: 0, yaw: sp.yaw, rock: 0, tilt: 0 };
  const s = await page.evaluate(
    (p) => window.__lusTest!.ribShadow({ startPoint: 'blueLower', respiration: 'apnea-expiratory', pose: p }),
    pose,
  );
  const core = s.lines.filter((x) => x.bone && x.fullyShadowed && x.edgeLines > x.coneHalfLines + x.mainLobeLines);
  const central = core.filter((x) => x.line > 48 && x.line < 144);
  const worst = Math.max(...central.map((x) => x.pleuraDisplayDb - s.blackLevelDb));
  const tag = `núcleo ${core.length} líneas (${central.length} en el tercio central); la peor del central, ${worst.toFixed(2)} dB sobre el negro; acuerdo CPU/pasada A ${s.cpuBoneAgreement.toFixed(3)}`;
  expect(s.cpuBoneAgreement, tag).toBeGreaterThanOrEqual(0.98);
  // en las líneas de cada borde, las que deciden si la del borde es núcleo (medido: 1 y 1)
  expect(Math.min(s.cpuBoneAgreementEdges.before, s.cpuBoneAgreementEdges.after), tag).toBeGreaterThanOrEqual(0.95);
  expect(central.length, tag).toBeGreaterThan(5);
  // hoy: la línea pleural asoma sobre el negro en el núcleo de la sombra central (F-T08 pide que no)
  expect(worst, tag).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('sombra costal en la envolvente de la GPU (F-T08): oscura, con la penumbra de la apertura; bajo la costilla, ni línea pleural ni líneas A en la pantalla', async ({
  page,
}) => {
  // Meta F-T08 (`docs/knowledge/physics.md` §3.3): bajo la costilla no hay línea pleural ni líneas A, y la intensidad
  // media de la sombra es ≥ 20 dB menor que la del eco pleural intercostal (su primera parte, la pleura 5 ± 1 mm bajo la
  // superficie costal, es geometría: `src/validation/anatomyTargets.test.ts`). Se mide en la envolvente de la GPU, línea a
  // línea (`ribShadow`), con la sombra clasificada con los datos de la pasada A: las líneas que cruzan hueso antes de la
  // pleura, la sombra completa (todas las tomas de sus conos de apertura cruzan hueso) y las líneas libres (ninguna toma
  // cruza hueso), cuyo eco pleural es la referencia. Lo que se ve se juzga en la pantalla, con el nivel del equipo del
  // cuadro (`displayLevelDb`), su gris (`greyMap.ts`) y el negro de 8 bits (`blackLevelDb`, −69,7 dB con 70 de rango).
  //
  // La penumbra es física (decisión 20): una línea bajo el borde de la costilla ve la pleura vecina por las tomas de su
  // cono de emisión que pasan junto a la costilla o por su borde redondo, que es fino (el semiancho del cono en la
  // profundidad de la costilla, `coneHalfLines`), y por el lóbulo principal de su PSF lateral (2,5σ, `mainLobeLines`). El
  // núcleo de la sombra son las líneas de la sombra completa más allá de esa penumbra (25–36 por punto de partida). Medido
  // con GPU real (Apple M4) y con SwiftShader, en apnea espiratoria, con la parrilla del paso C1 y la pared por región del C2,
  // relativo al eco pleural intercostal (ciclo 2, 27-09-2026):
  //  - la línea pleural intercostal, sin saturar con el preajuste (consenso: Demi 2023): hoy, +2,7…+9,0 dB sobre el blanco
  //    nominal, que el mapa de grises comprime a 157–176 de gris (−0,9…−8,6 dB con el preajuste de −20 dB de entonces);
  //  - la intensidad media de cada sombra en la ventana D − 1 … 2·D + 1 mm, −38,0…−42,9 dB (−27,0 la sombra parcial del
  //    borde del sector del BLUE inferior; F-T08 pide −20);
  //  - la pleura a más de −40 dB solo dentro de la penumbra, a 6–8 líneas de su límite;
  //  - en el núcleo, la línea pleural a −68,7…−86,1 dB y en la pantalla a −71,1…−88,5 dB: negro (antes de la decisión 20,
  //    −40,6…−62,7 dB y −21,9…−43,4 en la pantalla, gris de 57 a 137); la ventana, ≥ 67,7 dB más oscura que la de las
  //    líneas libres;
  //  - la línea A de orden 2 en toda la sombra completa, −100,4…−114,9 dB en la pantalla (antes, tenue en 14–18 líneas por
  //    punto: el pedestal de lóbulos laterales de la pasada D la traía de los espacios vecinos).
  test.setTimeout(patience(300_000));
  const errors = await openBench(page);
  for (const startPoint of ['blueUpper', 'blueLower', 'plaps'] as const) {
    const s = await page.evaluate((id) => window.__lusTest!.ribShadow({ startPoint: id, respiration: 'apnea-expiratory' }), startPoint);
    const ref = s.intercostalPleuraDb;
    const bone = s.lines.filter((x) => x.bone);
    const fully = bone.filter((x) => x.fullyShadowed);
    const penumbra = (x: (typeof bone)[number]): number => x.coneHalfLines + x.mainLobeLines;
    const core = fully.filter((x) => x.edgeLines > penumbra(x));
    const free = s.lines.filter((x) => x.free && !Number.isNaN(x.pleuraMm) && x.coupling >= 0.99);
    const rel = (db: number): string => (db - ref).toFixed(1);
    const tag = `${startPoint}: ref ${ref.toFixed(1)} dB; ${bone.length} líneas con hueso, ${fully.length} en sombra completa, ${core.length} en su núcleo; ${JSON.stringify(
      bone.map((x) => [
        x.line,
        x.edgeLines,
        penumbra(x).toFixed(1),
        x.fullyShadowed ? 1 : 0,
        rel(x.pleuraDb),
        x.pleuraDisplayDb.toFixed(1),
        x.a2DisplayDb.toFixed(1),
      ]),
    )}`;
    // (decisión 42) el borde de la sombra más allá del sector lo deciden líneas virtuales clasificadas con la escena de la CPU:
    // dentro del sector, esa clasificación es la de la pasada A (medido: 0,990–1 en las tres vistas, GPU real y SwiftShader; en
    // las 41–42 líneas de cada borde, 0,976–1: una línea a lo sumo)
    expect(s.cpuBoneAgreement, tag).toBeGreaterThanOrEqual(0.98);
    expect(Math.min(s.cpuBoneAgreementEdges.before, s.cpuBoneAgreementEdges.after), tag).toBeGreaterThanOrEqual(0.95);
    // cada punto de partida corta costillas enteras (el signo del murciélago; desde el paso C1, también el BLUE superior)
    expect(bone.length, tag).toBeGreaterThan(50);
    // y hay núcleo que mirar en las dos sombras: 26, 20 y 34 líneas (24-12-2026). El BLUE inferior tenía 24 y el límite era > 20: el
    // EIC4 de la axilar anterior mide 16,5 mm en vez de 15,2 y las dos costillas quedan más hacia los bordes del sector, donde su
    // penumbra se come unas líneas más
    expect(core.length, tag).toBeGreaterThanOrEqual(16);
    // la línea pleural intercostal no satura con el preajuste (consenso, decisión 20): el mapa ya no tiene un blanco duro, así que
    // se juzga en gris. El techo, 190: con la pleura en 192–195 un médico rechazó la imagen por exceso de ganancia. El suelo es el
    // de antes (3 dB bajo el blanco nominal, 149 de gris): sigue siendo lo más brillante
    const brightest = shownGrey(Math.max(...free.map((x) => x.pleuraDisplayDb)), s.dynamicRangeDb);
    expect(brightest, `línea pleural intercostal saturada (${tag})`).toBeLessThan(190);
    expect(brightest, tag).toBeGreaterThan(shownGrey(-3, s.dynamicRangeDb));
    // F-T08: la intensidad media de cada sombra (sus líneas con hueso, contiguas), ≥ 20 dB bajo el eco pleural intercostal
    const runs: (typeof bone)[] = [];
    for (const x of s.lines) {
      if (!x.bone) continue;
      const last = runs[runs.length - 1];
      if (last && last[last.length - 1].line === x.line - 1) last.push(x);
      else runs.push([x]);
    }
    for (const run of runs) {
      const mean = 10 * Math.log10(run.reduce((a, x) => a + 10 ** (x.belowDb / 10), 0) / run.length);
      expect(mean - ref, `sombra ${run[0].line}–${run[run.length - 1].line} (${tag})`).toBeLessThanOrEqual(-20);
    }
    // lo que se ve de la pleura dentro de la sombra es su borde: la penumbra de la apertura y del haz
    for (const x of bone) if (x.pleuraDb - ref > -40) expect(x.edgeLines, `línea ${x.line} (${tag})`).toBeLessThanOrEqual(penumbra(x));
    for (const x of core) {
      // la costilla apaga la pleura y oscurece el núcleo de la sombra
      expect(x.pleuraDb - ref, tag).toBeLessThanOrEqual(-60);
      // la referencia es la ventana de neblina de las líneas libres, una muestra de moteado: cambia ±3 dB con el dibujo de la
      // retícula y 0,7 entre dos medidas (decisión 95: en el BLUE inferior, 24,5 dB con la retícula girada frente a 26,5; el
      // núcleo de la sombra no cambia, −35,4 frente a −35,6). Con −60 el BLUE inferior quedaba a 0,1 dB del umbral
      expect(x.belowDb - s.intercostalWindowDb, tag).toBeLessThanOrEqual(-57);
      // F-T08 en la pantalla: bajo la costilla no hay línea pleural (`SHADOW_CORE_GREY`) ni línea A (el negro de la pantalla)
      expect(shownGrey(x.pleuraDisplayDb, s.dynamicRangeDb), `F-T08, línea pleural en la pantalla, línea ${x.line} (${tag})`).toBeLessThan(
        SHADOW_CORE_GREY,
      );
    }
    // y la línea A no se ve en ninguna línea de la sombra completa
    for (const x of fully)
      expect(x.a2DisplayDb, `F-T08, línea A en la pantalla, línea ${x.line} (${tag})`).toBeLessThanOrEqual(s.blackLevelDb);
    // la pasada D, con el pedestal que entra por lo que la apertura de cada línea tiene delante, frente a su gemelo sobre el
    // campo que le dio la C (decisión 20; GPU real y SwiftShader: ≤ 2·10⁻⁵ dB hasta 100 dB bajo el máximo, y el pedestal
    // en sombra cambia la envolvente más de 3 dB en decenas de muestras de cada punto)
    const d = await page.evaluate((id) => window.__lusTest!.lateralParity({ startPoint: id }), startPoint);
    const dtag = `${startPoint}: ${JSON.stringify(d)}`;
    expect(d.samples, dtag).toBeGreaterThan(3000);
    expect(d.maxDiffDb, dtag).toBeLessThan(0.01);
    expect(d.shadowedSamples, dtag).toBeGreaterThan(20);
  }
  expect(errors).toEqual([]);
});

test('F-T34: soporte hepático despejado en la ventana oblicua y dos cortes adyacentes', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await openBench(page);
  const { pose } = BASAL_WINDOWS[0];
  const [lateral, ...scan] = await page.evaluate(
    ({ poses, depthMm }) =>
      poses.map((pose) => {
        const { transmission, clearSupport, clearEnvelope, contrastDb, display } = window.__lusTest!.mirror({ pose, depthMm });
        return { path: transmission.path, clearSupport, clearEnvelope, globalContrast: contrastDb, globalGrey: display.virtual.mean };
      }),
    {
      depthMm: BASAL_DEPTH_MM,
      poses: [{ phi: Math.PI, z: -49.6, tilt: 0, rock: 0.7, yaw: 0, lift: 0 }, ...[-5, 0, 5].map((dz) => ({ ...pose, z: pose.z + dz }))],
    },
  );
  const tag = JSON.stringify([lateral, ...scan]);
  console.log('BASAL_JSON', tag);
  for (const view of scan) {
    const { clearSupport: s, path } = view;
    expect(s.matched + s.rejected, tag).toBe(path.clear);
    expect(s.liver.paired, tag).toBeGreaterThan(lateral.clearSupport.liver.paired);
    expect(s.liver.paired, tag).toBeGreaterThan(s.pairs / 2);
    expect(view.clearEnvelope?.lines, tag).toBe(path.clear);
    expect(view.clearEnvelope?.virtualDb, tag).toBeGreaterThan(PRESENT_MIN_DB);
    expect(view.globalContrast, tag).toBeGreaterThanOrEqual(3);
    expect(view.globalGrey, tag).toBeGreaterThan(0);
  }
  expect(errors).toEqual([]);
});

test('F-T34: dirección del espejo en las dos apneas de la base izquierda', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await openBench(page);
  const views = await page.evaluate(
    ({ pose, depthMm }) =>
      (['apnea-expiratory', 'apnea-inspiratory'] as const).map((respiration) => {
        // En inspiración profunda el pulmón cubre la ventana inicial. Seguir la cúpula hacia caudal.
        const view = respiration === 'apnea-inspiratory' ? { ...pose, z: -140, rock: 0.4 } : pose;
        const { paths, descentMm, clearSupport, support, transmission } = window.__lusTest!.mirror({ pose: view, depthMm, respiration });
        return { paths, descentMm, matched: support.matched, clear: clearSupport.matched, blockers: transmission.path };
      }),
    { pose: BASAL_WINDOWS[1].pose, depthMm: BASAL_DEPTH_MM },
  );
  const tag = JSON.stringify(views);
  expect(views[0].descentMm, tag).toBe(0);
  expect(views[1].descentMm, tag).toBeCloseTo(53);
  expect(views[0].paths.near.samples, tag).toBeGreaterThan(0);
  expect(views[0].paths.far.samples, tag).toBeGreaterThan(0);
  for (const { paths, matched, clear } of views) {
    expect(paths.lines, tag).toBe(matched);
    expect(paths.lines, tag).toBeGreaterThan(0);
    expect(paths.clear, tag).toBe(clear);
    if (clear) expect(paths.near.samples, tag).toBeGreaterThan(0);
    else expect(paths.near.samples + paths.far.samples, tag).toBe(0);
    expect(paths.maxChord, tag).toBeLessThan(0.01);
  }
  expect(errors).toEqual([]);
});

test('A0 y A2: salida vertebral en el cruce y primer hueso en el retorno', async ({ page }) => {
  test.setTimeout(patience(300_000));
  const errors = await openBench(page);
  const result = await page.evaluate(
    ({ pose, depthMm }) => {
      const sim = window.__lusTest!.sim(),
        r = sim.renderer;
      const hand = sim.operator.enabled;
      sim.operator.enabled = false;
      try {
        window.__lusTest!.mirror({
          pose: { phi: -0.5415784494862659, z: -5, tilt: 0.67, rock: 0, lift: 0, yaw: 0 },
          depthMm,
          respiration: 'apnea-expiratory',
        });
        const exit = r.readSegments(depthMm).boneExitMm![105];
        window.__lusTest!.mirror({ pose, depthMm, respiration: 'apnea-inspiratory' });
        const grid = r.readSegments(depthMm),
          pre = r['readRgba'](r['tPre'], 0);
        let reflected = 0,
          errors = 0;
        for (let u = 0; u < grid.lines; u++) {
          let first = -1;
          for (let k = 0; k < grid.rows; k++) {
            const i = k * grid.lines + u;
            if (first < 0 && grid.bone[u * grid.rows + k]) {
              first = (k + 0.5) * grid.stepMm;
              if (grid.mirrorSeg[u] >= 0 && k > grid.mirrorSeg[u]) reflected++;
            }
            if (pre[i * 4 + 2] !== first) errors++;
          }
        }
        return { exit, reflected, errors };
      } finally {
        sim.operator.enabled = hand;
      }
    },
    { pose: BASAL_WINDOWS[1].pose, depthMm: BASAL_DEPTH_MM },
  );
  expect(Math.abs(result.exit - 138.5078125)).toBeLessThanOrEqual(1 / 64);
  expect(result.reflected).toBeGreaterThan(0);
  expect(result.errors).toBe(0);
  expect(errors).toEqual([]);
});

test('217: pulpa esplénica emparejada y señal en la oblicua y en un corte vecino', async ({ page }) => {
  test.setTimeout(patience(320_000));
  const errors = await openBench(page);
  const { views, wide } = await page.evaluate(({ pose, depthMm }) => {
    const h = window.__lusTest!,
      sim = h.sim();
    const { focusMm } = sim.bmode;
    const { clock } = sim.physiology;
    const paused = clock.paused;
    if (!sim.operator.enabled) throw Error('Se requiere la mano activa');
    clock.pause();
    try {
      const sample = (offset: number | null, depth: number, verifySpleen: boolean) => {
        const { splenic, descentMm, paths, response } = h.mirror({
          pose: { ...pose, z: pose.z + (offset ?? 0) },
          depthMm: depth,
          respiration: offset === null ? 'apnea-expiratory' : 'apnea-inspiratory',
          verifySpleen,
        });
        return { splenic, descentMm, clear: paths.clear, response, step: clock.step, hand: [...sim.operatorOffsetMm] };
      };
      // 225. Las dos profundidades en el mismo instante. La espiración se adquiere al final.
      const offsets = [0, -1];
      const views = offsets.map((offset) => sample(offset, depthMm, true));
      const wide = offsets.map((offset) => sample(offset, 100, false));
      views.push(sample(null, depthMm, true));
      if (sim.bmode.focusMm !== focusMm) throw Error('El banco no restauró el foco');
      return { views, wide };
    } finally {
      if (!paused) clock.resume();
    }
  }, BASAL_WINDOWS[2]);
  const tag = JSON.stringify(views);
  console.log('ESPLENICO', tag);
  console.log('OBLICUA_100', JSON.stringify(wide));
  for (const [i, control] of wide.entries()) {
    expect(control.step).toBe(views[i].step);
    expect(control.hand).toEqual(views[i].hand);
    expect(control.descentMm).toBe(views[i].descentMm);
    const ref = control.splenic;
    const near = views[i].splenic;
    expect(ref.distalMm).not.toBeNull();
    expect(ref.distalMm!).toBeLessThan(BASAL_WINDOWS[2].depthMm);
    expect(near.distalMm).not.toBeNull();
    // Una fila de transmisión y otra de B0 por adquisición delimitan la incertidumbre de muestreo.
    expect(near.distalMm!).toBeGreaterThanOrEqual(ref.distalMm! - ref.gridMm - near.gridMm);
    expect(near.display!.virtual.pixels).toBeGreaterThan(ref.display!.virtual.pixels);
  }
  for (const { splenic, descentMm, response } of views.slice(0, 2)) {
    expect(descentMm, tag).toBeCloseTo(53);
    expect(splenic.longest, tag).toBeGreaterThanOrEqual(3);
    expect(splenic.pairs, tag).toBeGreaterThan(splenic.lines);
    expect(response?.lines, tag).toBeGreaterThanOrEqual(3);
    expect(response?.energy, tag).toBeGreaterThan(0);
    expect(splenic.display?.real.mean, tag).toBeGreaterThan(0);
    expect(splenic.display?.virtual.mean, tag).toBeGreaterThan(0);
  }
  expect(views[2].descentMm, tag).toBe(0);
  expect(views[2].splenic.pairs, tag).toBe(0);
  expect(views[2].splenic.display, tag).toBeNull();
  expect(errors).toEqual([]);
});
