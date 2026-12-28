// Presupuesto de tamaño del bundle (práctica de EchoTwin y VExUS; adaptado de vexus-sim, docs/PROVENANCE.md, con
// presupuestos propios). Regla: un presupuesto solo se sube a propósito, en el mismo cambio que explica
// el crecimiento, y el motivo queda anotado aquí con la medida. Se ejecuta tras `vite build` y falla si
// algún activo lo supera.
// 2026-09-26: fase 0 (sin motor): index ≈ 2 kB. Presupuestos de partida ajustados a la fase 0; el motor
// portado de VExUS en la fase 1 los subirá con su medida (en vexus-sim el index ronda 284 kB, main 007204e).
// 2026-09-26 (origen 8e83d9a, decisión 11): como en VExUS, los chunks que un usuario nunca descarga (los ganchos
// de prueba, `testHooks`, solo con `?e2e` o en desarrollo) salen del JS total y conservan su límite por chunk.
// Aún no hay ninguno: llegan con la app en el paso B2. Los límites no cambian.
// 2026-09-26 (paso B2a, decisión 12): la formación de imagen en la GPU portada de VExUS (renderizador, grafo de
// pasadas, cine y modo M, el GLSL de las pasadas y de la anatomía del tórax, que viaja como texto en el chunk
// principal tras quitarle comentarios y renombrarlo, y los módulos gemelos que usa en tiempo de ejecución) lleva
// index de ≈ 2 a 148,5 kB (vite build sobre main a647cb1; VExUS, con el color, el Doppler, el hígado y el riñón,
// ronda 300 kB). index sube a 160 kB; el paso B2b (la interfaz) lo vuelve a medir. `testHooks` mide 18,1 kB.
// 2026-09-26 (paso B2b, decisión 13): la aplicación y su interfaz mínima (raíz de composición, sesión, consola,
// entrada de la sonda, HUD, atajos, tarjetas, cine y diagnóstico) llevan index de 148,4 a 172,5 kB (vite build); la hoja de
// estilos va en su propio archivo (9,4 kB) y `testHooks` baja a 15,6 kB (comparte ahora módulos con index). index
// sube a 180 kB.
// 2026-09-26 (origen c6c81ad, decisión 14): el build quita además los espacios y los saltos de línea que no separan
// nada del texto GLSL (`tools/build/glslCompact.ts`, tercera etapa de `glslMinify.ts`, #100 de VExUS): index baja de
// 172,5 a 163,5 kB (176 622 → 167 443 B, vite build sobre main 8ed8a6d). Los límites no cambian.
// 2026-09-26 (paso C1, decisión 16): la parrilla costal del adulto promedio (`anatomy/organs/ribcage.ts`: su construcción,
// sus ~40 parámetros con su evidencia y su gemelo GLSL, que entra en cada programa con la anatomía), las líneas del tórax
// y el cartílago llevan index de 163,5 a 186,8 kB. index sube a 195 kB; el total de JS (200 kB) no cambia.
// 2026-09-27 (paso C2, decisión 17): la pared torácica por región (`anatomy/organs/chestWall.ts`: sus ~25 parámetros con su
// evidencia, la tabla y su gemelo GLSL) y las capas por región de la pared, el contacto y la clasificación llevan index de
// 187,7 a 203,4 kB. index sube a 210 kB y el total de JS a 215.
// 2026-09-27 (paso C3, decisión 18): los bordes del pulmón y el corazón (`anatomy/organs/lungBorder.ts` y `heart.ts`: sus
// ~30 parámetros con su evidencia, ≈ 13 kB de notas, sus tablas y sus gemelos GLSL), la cortina de los dos lados y la ZOA
// llevan index de 205,3 a 221,8 kB. index sube a 230 kB y el total de JS a 235.
// 2026-09-27 (ciclo 2, decisión 20): la costilla que apaga la pleura (la lente de fase en TS y en las dos GLSL de A, la
// costilla de A0, el pedestal por la apertura de la línea, `ultrasound/boneTransmission.ts` con la evidencia de sus dos
// parámetros, la ganancia del preajuste y los gemelos de las paridades, que viven en módulos que el renderizador importa)
// llevan index de 226,6 a 235,7 kB. index sube a 240 kB y el total de JS a 245.
// 2026-09-27 (decisión 22): el campo respiratorio invertible (la bisección y la pared que mira el campo, en TS y GLSL) y la
// evidencia de sus parámetros (`physiology.diaphragmExcursion`, `anatomy.respiratoryWall`, las notas de los derivados de la
// excursión) llevan index de 235,7 a 240,4 kB. index sube a 245 kB y el total de JS a 250.
// 2026-09-28 (decisión 23): adquisición con controles contextuales e historial espacial, más navegador 3D diferido.
// Primer build medido: entrada 245,3 KiB y thorax 529,6 KiB (incluye Three.js 0.186.1; 133,5 KiB gzip).
// El núcleo tiene 260 KiB de presupuesto INICIAL; el módulo opcional 560 KiB. El total de 820 KiB cuenta ambos:
// cargar tarde no borra el coste de descarga. El navegador solo se solicita después de la primera imagen modo B.
// Revisión del cuadro (docs/REVIEW.md): frozenReview se solicita al congelar por primera vez, no al iniciar.
// Tiene un techo propio de 24 KiB y siempre cuenta en el total. Se conservan los límites inicial (260 KiB)
// y total (820 KiB); la clasificación diferida no permite ocultar el coste de descarga.
// 2026-10-01 (decisión 26): la cobertura de exploración (`app/coverage.ts`) solo la usa el informe técnico, que la importa al
// pedirlo: chunk diferido de 6,2 kB, que cuenta en el total (809,5 kB). La entrada queda en 258,9 kB (con el chunk compartido
// del contacto) frente a 263,8 si la cobertura entraba en ella. Los límites no cambian.
// 2026-10-01 (decisión 27): la cúpula pleural (`anatomy/organs/lungApex.ts`) y la clavícula (en la parrilla), con sus
// parámetros y su evidencia (≈ 4,5 kB de notas) y sus gemelos GLSL en cada programa, llevan la entrada de 258,9 a 266,2 kB y el
// total de 812,1 a 818,3. La entrada sube a 270 kB y el total a 830.
// 2026-10-02 (decisión 29): la posición del paciente, la escápula, las apófisis espinosas y la espalda alta, con su evidencia,
// llevaban la entrada (con el chunk compartido del contacto) de 269,4 a 284,1 kB y el total a 835,8. Las notas de evidencia de los
// parámetros, ≈ 36 kB del bundle que la aplicación no lee, salen del build (`tools/build/evidenceNotes.ts`): la entrada queda en
// 249,0 kB y el total en 800,4. Los límites no cambian.
// 2026-10-03 (decisión 37): el hígado y el bazo (sus módulos, sus gemelos GLSL en cada programa que clasifica y la medida del
// espejo en los ganchos) llevan la entrada de 254,7 a 269,0 kB y el total de 808,0 a 822,8, a 1 kB del techo. La entrada y el
// inicial suben a 280 kB y el total a 840.
// 2026-10-03 (decisión 43): el estómago, los riñones (portados de VExUS, con sus pirámides y su grasa) y el retroperitoneo, con
// sus gemelos GLSL y la medida del gas en los ganchos, llevan la entrada de 269,8 a 292,0 kB y el total de 823,6 a 846,2. La
// entrada y el inicial suben a 300 kB y el total a 860.
// 2026-10-04 (decisión 44): la ladera de la cúpula pleural sin esquina (`anatomy/organs/lungApex.ts`, con su gemelo GLSL en
// cada programa que clasifica, y el techo de la distancia a la frontera) lleva la entrada de 299,9 a 300,6 kB y el total de
// 854,8 a 855,5. La entrada y el inicial suben a 310 kB y el total a 870: lo siguiente en la cola (los vasos del hilio
// esplénico y renal) también va en cada programa.
// 2026-10-04 (decisión 49): el corazón de EchoTwin (el modelo, la pose de telediástole, el clasificador portados, ≈ 5000 líneas de
// TS, y el programa que hornea su volumen en la GPU, `ultrasound/heartBake.ts`) va en su propio chunk, `cardiacRuntime` (106,3 kB,
// `app/cardiacRuntime.ts`), que la aplicación pide después de construir la sesión (el primer cuadro es el BLUE superior derecho, sin
// corazón a la vista): diferido. La entrada con el chunk compartido que separa Rollup pasa de 302,5 a 309,5 kB (la lectura del
// volumen en cada programa, la carga y el horneado por pasos que el renderizador lleva); el total, de 857,3 a 971,8. La entrada
// y el inicial no cambian; el total sube a 980.
// 2026-10-05 (decisión 50): la fosa supraclavicular (`anatomy/organs/supraclavicular.ts`, sus capas del cuello y su depresión en la
// pared, con sus gemelos GLSL en cada programa que clasifica) y los vasos subclavios (en la tabla de los del hilio, con la pared que
// los mira) llevan la entrada con el chunk compartido de 309,5 a 315,4 kB y el total de 971,8 a 977,7. La entrada y el inicial suben
// a 320 kB y el total a 990.
// 2026-10-08 (decisión 51): las líneas B (la aireación subpleural del paciente, las trampas y su reirradiación en GLSL para la
// pasada B y la consulta de puntos, ≈ 5,8 kB de GLSL antes de compactar, y sus parámetros con sus notas) llevan el JS inicial de
// 315,4 a 324,6 kB y el total de 977,7 a 987,0 (vite build sobre main bb7c16e con la rama; sobre 6af7abe eran 309,5 → 318,7).
// Todo lo que entra es de la imagen (lo lee la pasada B en cada cuadro); los gemelos TS (`bLineTraps.ts`, `subpleuralTraps.ts`),
// el detector y su banco van solo en los ganchos de prueba (con ellos en el módulo de la GLSL la entrada medía 2,8 kB más), y el
// mando hemodinámico y los protocolos (decisión 52), en chunks diferidos. La entrada y el inicial suben a 330 kB y el total a 1000.
// 2026-10-08 (decisión 52): el mando hemodinámico y los protocolos de IC (el modelo de la presión al agua, las reglas de los
// protocolos, el detector, el clip medido con él y el panel con su mapa) van en dos chunks diferidos que se piden al abrir el
// panel (`heartFailure` 18,3 kB y `heartFailurePanel` 10,1 kB). Sobre main 4e1930a, el JS inicial pasa de 324,6 a 327,8 kB: la
// sección de los ajustes que abre el panel (≈ 0,7 kB) y la frontera nueva entre chunks (Rollup separa en `transmission` lo que la
// entrada comparte con el chunk diferido; cada enlace cruzado cuesta su import y su export: ≈ 2,4 kB). El total, de 987,0 a
// 1018,7. El inicial no cambia (330 kB) y el total sube a 1025.
// 2026-10-08 (decisión 53, fase 2 del corazón): el latido. En la entrada, la lectura de la línea de tiempo de cada vóxel (TS y
// GLSL), el horneado del latido que el renderizador lleva y su paso a la escena: sobre main a0f49d9, de 327,8 a 331,4 kB. En el
// chunk del corazón, las tablas del latido de EchoTwin (`physiology/heart/cycleModel.ts`, ≈ 15 kB) y el horneado de la línea de
// tiempo: de 106,4 a 120,2 kB (su límite propio, 140). El total, de 1018,7 a 1036,2. La entrada y el inicial suben a 335 kB y el
// total a 1040.
// 2026-12-24 (decisión 56): la ubicación de la sonda y el área de cada zona (`app/probeLocation.ts`, en el chunk diferido
// `heartFailure`, que pasa de 18,3 a 20,5 kB) llevan el total de 1038,6 a 1041,4 kB. El inicial no cambia (331,3); el total sube a 1050.
// 2026-12-24 (decisión 57): las zonas sobre la piel y el rótulo de la ubicación, en el chunk del tórax (540,9 → 547,1 kB). Como el
// tórax y el panel de IC comparten ahora `probeLocation` (10,0 kB, con los protocolos), Rollup lo separa en un chunk propio, que se
// pide con cualquiera de los dos: es diferido. El inicial no cambia (331,7); el total pasa de 1041,4 a 1051,6 y sube a 1060.
// 2026-12-24 (decisión 58): el selector de pacientes en la entrada (331,7 → 332,6 kB) y, en un chunk diferido que se pide al elegir
// uno, el examen con su ficha, los casos y los mandos docentes (`examPanel`, 19,4 kB; sustituye a `heartFailurePanel`, 10,3). El total
// pasa de 1051,6 a 1063,5 y sube a 1075.
// 2026-12-24 (decisiones 61 y 62): la reirradiación y el fundido de las líneas B, y las lesiones del pulmón (consolidación, derrame y
// fibrosis). Lo que solo hace falta con una lesión (el horneado en la CPU de la frontera, los bronquios y el nivel del líquido, y el gas
// de las lesiones, 9,6 kB) va en un chunk diferido, `lungFillBake`, que la escena pide con el primer paciente que trae una. En la
// entrada queda lo que cada programa que clasifica lee aunque la lesión esté vacía: el GLSL de las tres envolturas del pulmón, del
// broncograma y de la superficie del aire, y sus gemelos en `scene.ts` y `transmission.ts`. El inicial pasa de 332,6 a 355,3 kB (334,1
// con las líneas B) y el total de 1063,5 a 1099,0. La entrada y el inicial suben a 360 kB y el total a 1110.
// 2026-12-24 (decisión 59): la interfaz nueva. La consola y el diálogo de ajustes salen de la entrada (332,8 → 329,8 kB) y se piden al
// abrirlos: `settings` (4,4 kB), `heartFailurePanel` (7,6) y, la primera vez, `hints` (1,9); `examRail` (17,6) sustituye a `examPanel`
// (23,6). El total pasa de 1066,6 a 1071,1 kB. La hoja de estilos de los cajones diferidos (`src/ui/sheets.css`) va aparte. Ningún
// límite sube.
// 2026-12-24 (decisión 60): el cuerpo pasa de generarse con código a leerse de un binario propio (`torax-*.bin`, 744,8 kB ya
// comprimidos; se pide después de la primera imagen y con el tórax a la vista), que entra aquí con su techo, 800 kB. El chunk `thorax`
// pasa de 547,1 a 615,8 kB: el descompresor de mallas (meshoptimizer, con su WASM), los materiales, la cámara y los mandos nuevos,
// menos el cuerpo procedural. Su techo sube a 640 kB y el total, de 1071,1 a 1143,4 (con el resto de la interfaz nueva), a 1150. El inicial no cambia.
// 2026-12-25 (decisión 65): la ley postural en tres términos (la presión de llenado por postura,
// el gradiente repartido entre los dos ejes y medido en la pleura, la pérdida de capacidad residual) y el derrame que sigue a la
// congestión, con la evidencia de sus siete parámetros nuevos. Todo vive en los chunks diferidos `heartFailure` y `lungFillBake`:
// el inicial no se mueve (353,1 kB) y el total pasa de 1106,9 a 1110,9 kB, 0,9
// por encima del techo de 1110. El total sube a 1120 kB; el inicial (360) no cambia.
// 2026-12-24 (decisiones 64 y 66): el detector de consolidación, derrame y pleura irregular (`measure/lungSolid.ts`, en `heartFailure`, el
// chunk del clip medido, 24,8 kB) y los pacientes 3 y 4 con sus lesiones y el porqué de cada opción (en `examRail`, 30,3 kB). Todo
// diferido: el inicial queda en 353,3 kB. El total, con la interfaz nueva y el motor ya juntos, pasa de 1106,9 a 1130,6 y sube a 1140.
// 2026-12-25 (decisiones 59 a 66, juntas): cada nota de arriba mide su parte por separado; la interfaz, el tórax y las lesiones con su
// detector suman 1210,8 kB, con 354,6 de inicial, y el total sube a 1225.
// 2026-12-25 (decisiones 67 a 73): la apertura con los elementos que tocan la piel, los vasos del hígado y el gas del colon, la textura de
// la pared y de la pleura, el árbol de los bronquios y los cartílagos llevan el inicial a 366,2 kB y el total a 1226,0. Se compensa
// quitando del build las claves bibliográficas de cada parámetro (`tools/build/evidenceNotes.ts`), que la aplicación no lee: 358,4 y
// 1214,8. Ningún límite sube.
// 2026-12-25 (decisión 74: la pasada B en tres programas, `src/ultrasound/medium.ts`): el texto de B0 y B1, con sus gemelos dirigidos, lleva el
// inicial de 358,4 a 361,3 kB y el total de 1214,8 a 1217,7. Es código que hace falta para la primera imagen. El inicial (y su
// entrada) sube a 365; el total no cambia.
// 2026-12-25 (decisiones 64 a 74, juntas): el examen corregido (sus reglas para no leer una pared como pulmón, y lo que falta por ver, en
// `heartFailure` y `examRail`) y la imagen nueva suman 1226,4 kB, con 362,2 de inicial. El total sube a 1240; el inicial no cambia.
// 2026-12-25 (decisiones 78 a 81): las cuatro subbandas, el aire y la fibrina de la pleura y las líneas B finas llevan el inicial de 363,5 a
// 372,5 kB: es física que hace falta para el primer cuadro. El protocolo BLUE (20,8 kB) se descarga al abrirlo; los dos pacientes nuevos y la
// lectura del deslizamiento y del líquido, con el examen. El total queda en 1281,9: sube a 1300, y el inicial, a 380.
// 2026-12-26 (decisiones 85 y 86): los textos en terminología médica son más largos, y las ramas del hígado y la barra de grises añaden lo suyo.
// El total pasa de 1297,0 a 1303,1 kB y sube a 1310; el inicial (376,0) no cambia de límite.
// 2026-12-27 (decisiones 94 a 97): la ley del deslizamiento, la retícula de la neblina en el marco de la pared y el vaivén del contenido del
// derrame (su GLSL y las notas de sus parámetros) llevan el inicial de 376,0 a 380,9 kB y el total a 1308,5. Es física del primer cuadro. El
// inicial (y su entrada) sube a 390 y el total a 1320.
// 2026-12-27 (decisiones 107 a 110): el gas acinar de la consolidación (107) dejó el inicial en 389,4 kB y el total en 1319,9; la cola
// persistente de las líneas B, la tabla del deslizamiento regional y las notas de sus cuatro parámetros (108 a 110) los llevan a 390,6 y
// 1321,8. Es física del primer cuadro. El inicial (y su entrada) sube a 400 y el total a 1330.
// 2026-12-27 (decisión 116). Medir el área de tejido detrás del derrame y comprobar sus bordes lleva el módulo diferido
// heartFailure de 42,3 a 44,3 KiB y el JS total de 1329,9 a 1331,8 KiB. El límite total sube a 1332 KiB.
// El inicial se mantiene en 396,0 KiB, con el mismo límite de 400 KiB.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const KB = 1024;
const BUDGETS: Array<[RegExp, number]> = [
  [/^thorax-.*\.js$/, 640 * KB],
  [/^torax-.*\.bin$/, 800 * KB],
  [/^frozenReview-.*\.js$/, 24 * KB],
  [/index-.*\.js$/, 400 * KB],
  [/^cardiacRuntime-.*\.js$/, 140 * KB],
  [/\.css$/, 20 * KB],
  [/\.js$/, 120 * KB], // cualquier otro chunk
];
const INITIAL_JS_BUDGET = 400 * KB;
const TOTAL_JS_BUDGET = 1332 * KB;
const DEFERRED_JS =
  /^(?:thorax|frozenReview|coverage|blue|bluePanel|cardiacRuntime|heartFailure|heartFailurePanel|examRail|settings|hints|bLineClip|probeLocation|lungFillBake)-.*\.js$/;
/** Chunks que un usuario nunca descarga (solo `?e2e` o desarrollo): fuera del total, con su límite por chunk. */
const TEST_ONLY = /^testHooks-.*\.js$/;

const dir = join(process.cwd(), 'dist', 'assets');
let files: string[];
try {
  files = readdirSync(dir);
} catch {
  console.error('bundle-budget: no existe dist/assets — ejecuta `vite build` antes');
  process.exit(1);
}
let over = false;
let totalJs = 0;
let initialJs = 0;
const rows: string[][] = [];
for (const f of files) {
  if (f.endsWith('.map')) continue;
  const size = statSync(join(dir, f)).size;
  if (f.endsWith('.js') && !TEST_ONLY.test(f)) {
    totalJs += size;
    if (!DEFERRED_JS.test(f)) initialJs += size;
  }
  const budget = BUDGETS.find(([re]) => re.test(f));
  const max = budget ? budget[1] : Infinity;
  const ok = size <= max;
  if (!ok) over = true;
  rows.push([
    TEST_ONLY.test(f) ? `${f} (solo pruebas)` : f,
    `${(size / KB).toFixed(1)} kB`,
    Number.isFinite(max) ? `${(max / KB).toFixed(0)} kB` : '—',
    ok ? 'ok' : 'OVER',
  ]);
}
const w = rows.reduce((m, r) => Math.max(m, r[0].length), 10);
for (const r of rows) console.log(`${r[0].padEnd(w)}  ${r[1].padStart(10)}  ${r[2].padStart(8)}  ${r[3]}`);
console.log(
  `${'js inicial'.padEnd(w)}  ${(initialJs / KB).toFixed(1).padStart(7)} kB  ${(INITIAL_JS_BUDGET / KB).toFixed(0).padStart(5)} kB  ${initialJs <= INITIAL_JS_BUDGET ? 'ok' : 'OVER'}`,
);
console.log(
  `${'total js'.padEnd(w)}  ${(totalJs / KB).toFixed(1).padStart(7)} kB  ${(TOTAL_JS_BUDGET / KB).toFixed(0).padStart(5)} kB  ${totalJs <= TOTAL_JS_BUDGET ? 'ok' : 'OVER'}`,
);
if (over || initialJs > INITIAL_JS_BUDGET || totalJs > TOTAL_JS_BUDGET) {
  console.error('bundle-budget: presupuesto superado');
  process.exit(1);
}
