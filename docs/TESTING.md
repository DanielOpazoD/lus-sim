# Estrategia de pruebas

Qué protege cada capa de pruebas, cuándo corre y qué no cubre. Regla general: una prueba debe fallar si
el comportamiento clínico o físico se rompe; una prueba que repite una constante o un umbral ajustado a
la salida actual no protege nada.

| Capa               | Dónde                                                                                                               | Cuándo corre                                                                                                                                                                                                                       | Qué protege                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unitarias rápidas  | `src/validation/*.test.ts` sin marcador                                                                             | `npm test`, `check`, CI                                                                                                                                                                                                            | Núcleo (reloj, azar por semilla, unidades), evidencia de los parámetros, capas, documentación (rutas y scripts citados, enlaces a los documentos de tema) y bibliografía (citas que existen, entradas localizables y sin huérfanas), procedencia del código portado.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Lentas             | primera línea `// @tier slow` o, si tarda minutos, `// @tier heavy`                                                 | `npm run test:all`, `check`, CI (las pesadas, sin cobertura: `npm run test:heavy`)                                                                                                                                                 | Propiedades del motor con fast-check (`src/validation/properties.test.ts`) y del campo respiratorio (`src/validation/respiratoryField.test.ts`, decisión 22), y los gemelos B → C → D de los ecos de interfaz y de la pleura (`src/validation/interfaceTwin.test.ts`, `src/validation/pleuraTwin.test.ts`); más adelante, la cadena completa del alumno.                                                                                                                                                                                                                                                                                                                              |
| Cobertura          | `npm run test:coverage`                                                                                             | `check`, CI                                                                                                                                                                                                                        | Umbrales globales (≥ 90 % sentencias, ≥ 85 % ramas) que solo pueden subir; excluye lo que necesita DOM o WebGL.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| e2e                | `e2e/*.spec.ts` (Playwright)                                                                                        | `npm run e2e`, CI (cinco macOS con GPU y dos Linux sin ella)                                                                                                                                                                       | Arranque con imagen y sin errores, mandos, sonda y pérdida del contexto WebGL (`e2e/smoke.spec.ts`, paso B2b); desde el paso B2a (`e2e/imagen.spec.ts`), equivalencia TS ↔ GLSL en el tórax (con la parrilla costal desde la decisión 16), estadística de Rayleigh del moteado y las líneas A en la envolvente de la GPU (su separación y F-T01 frente a la línea pleural mostrada, que cumplen desde la decisión 15) y la sombra costal (F-T08, que cumple desde la decisión 20).                                                                                                                                                                                                    |
| Procedencia        | `src/validation/provenance.test.ts`                                                                                 | `npm test` (verdad solo en local)                                                                                                                                                                                                  | La tabla de `docs/PROVENANCE.md` dice la verdad frente a los repos de origen; en CI, formato y existencia.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Banco de fidelidad | `src/measure/fidelity/` (métricas), `e2e/fidelidad.spec.ts` (simulador), `tools/fidelity/reference.ts` (referencia) | unitarias y propiedad en `check`; la e2e en CI; `npm run fidelity:ref` a mano donde está el banco; la prueba dorada del banco, con `npm run fidelity:bank` (fuera de `check`: ≈ 3 min sin carga, más de 15 con la máquina cargada) | Las métricas de `docs/knowledge/reference-images.md` §3.2 (P1, P2, P4, A1, A2, T1, T2, S1) y las propuestas (M sin suelo y N4; N1–N3, con el suelo) sobre la imagen mostrada, con la censura de lo recortado; la invariancia afín de lo que se declara invariante (fast-check, 200 corridas, con mutaciones del código) y el barrido de ganancia del simulador; que el detector automático vea la pleura, las líneas A y las sombras del simulador; las estadísticas del banco de referencia real (fuera del repo, decisión 5) con la geometría fijada y compuertas, entre clips y entre sujetos, y el simulador frente a su p10–p90, solo informado hasta la calibración (ciclo 3b). |
| Prueba ciega       | (fase 2) mosaicos real/simulado                                                                                     | al cerrar cada fase de imagen                                                                                                                                                                                                      | Que un observador experto no distinga la imagen simulada por un rasgo concreto; se registra el rasgo que la delata.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Casos clínicos     | `src/validation/cases.test.ts`, `e2e/casos.spec.ts`, `e2e/paciente.spec.ts`                                         | `npm test`; la e2e en CI                                                                                                                                                                                                           | Que los textos del alumno no delaten el diagnóstico, que cada caso guarde la lesión y no el hallazgo, y que por la interfaz los pacientes 3 y 4 den lo que se espera de ellos. Falta la cadena entera de las 12 zonas de cada caso en el CI: hoy se mide a mano con la GPU real (la tabla, en la decisión 66).                                                                                                                                                                                                                                                                                                                                                                        |

## La e2e en el CI

- **Con GPU, en macOS** (decisión 88). Un cuadro del modo B cuesta 26 ms en una máquina macOS de GitHub y de 2 a 4 s en una Linux, que no tiene
  GPU. La e2e corre en cinco (`e2e` en `.github/workflows/ci.yml`), las que una cuenta gratuita puede tener a la vez.
- **Y un poco sin ella** (`sin-gpu`). El arranque (`e2e/smoke.spec.ts`) y los gemelos con cada lesión corren además en Linux con SwiftShader: otro
  compilador de GLSL y otro redondeo.
- **Lo que ya está en verde no se repite** (`tools/ci/already-green.ts`). Una tanda en verde deja como artefacto una marca con la huella del código que probó.
  Si la siguiente prueba lo mismo, se salta: todo en `main` tras fusionar un PR que estaba al día; la e2e si solo cambian documentos o pruebas
  unitarias; y la suite entera si solo cambian documentos, menos las pruebas que los leen (`tools/ci/disk-tests.ts`). Para repetirlo todo, el flujo se lanza a mano (`gh workflow run ci.yml --ref <rama>`).
- **Fragmentos que duran lo mismo** (decisión 75). `tools/ci/e2e-shards.ts` dice qué pruebas corre cada máquina: las reparte de la más larga a la
  más corta, cada una a la que menos lleva, por lo que tarda en el CI (`tools/ci/e2e-seconds.json`). Una prueba nueva entra sola, contada como de
  30 s hasta que se mida. Para ver el reparto, `npx tsx tools/ci/e2e-shards.ts 5`; para poner al día las duraciones, el registro de los cinco
  trabajos por la entrada, uno a uno: `gh run view --job <trabajo> --log`, todos seguidos, a `npx tsx tools/ci/e2e-shards.ts --measure`. Una
  prueba vitest exige que ningún fragmento pase de 8 min de pruebas con lo medido.
- **Una prueba a la vez en cada máquina.** Con dos, la GPU de la máquina macOS se queda sin memoria, se pierde el contexto WebGL y
  fallaron 5 de 120 pruebas; con una, ninguna. En Linux, dos SwiftShader en 4 núcleos se estorban (13,6 min frente a 8,5 sumando cada prueba aislada).
- **Abrir la página cuesta.** En una máquina macOS del CI cada arranque son unos 6 s, 5 de ellos esperando a que la GPU virtual acabe el primer cuadro, y
  18 con el corazón; en local, menos de 1 y 3. Una comprobación nueva sale más barata dentro de una prueba que ya abre la página, y con
  `corazon=0` si no lo mira.
- **Los plazos, con `patience`** (`e2e/support/software.ts`). Un plazo solo corta lo que se quedó colgado: se escribe para una Mac de
  escritorio y se alarga un factor común en el CI, 3 con GPU y 3,5 sin ella. También el de cada `expect`. No se
  ajusta el de una prueba suelta a lo que tardó un día.
- **Con la imagen parada, lo que no es la imagen** (`withoutImage`, gancho `holdImage`). Para la disposición, los textos y un gesto de 0,2 s,
  el bucle sigue con la interfaz, el HUD y el tórax, pero no forma cuadros, salvo uno al cambiar el tamaño del lienzo: recorrer 14 tamaños en
  cinco estados no acababa en 10 min y acaba en 2–6, según el corredor. Lo que depende de la imagen, del reloj o de la medida se prueba siempre en vivo.
- **Un toque es un toque** (`tap`). `page.mouse.click` no suelta el botón hasta que la página contesta a la pulsación; con un cuadro por
  delante eso son segundos, y el tórax lo toma por una pulsación larga. `tap` manda las dos cosas seguidas, como una mano.
- **El tórax dibuja la sonda de la imagen mostrada**, que sin GPU llega segundos después que la sonda: `settle` espera también a eso.
- **La precisión del dibujo por software se cuenta en la geometría, no en el límite** (`LINE_ERROR`). El seno de SwiftShader yerra hasta 1,9e-4
  (la GPU de Apple, 1,3e-7; Vulkan admite 4,9e-4): gira la línea hasta 0,03 mm a 100 mm del centro y corre el punto alguna milésima. Donde una línea
  roza una frontera, la GPU y su gemelo de TypeScript caen a un lado y a otro. Los bancos línea a línea (`surfaceEquivalence`,
  `pleuraEquivalence`) comparan entonces con lo que da TypeScript dentro de ese giro, con los límites de la GPU. En 1800 cuadros de lesiones medidos en el
  CI, solo dos se salen, y por poco: 2,02e-3 de brillo (el límite es 2e-3; sin contar el giro, 1,7e-2) y 0,033 mm de profundidad (0,03). Subir el
  límite habría tapado también un gemelo equivocado.
- **Cortes repetibles en las lesiones** (decisión 130). La prueba de volumen, transmisión y superficie en
  `e2e/lesiones.spec.ts` registra la semilla, el paso del reloj, la fase respiratoria, la posición del diafragma y el desplazamiento
  de la mano. Para contrastar dos intentos, usar `npm run e2e -- --workers=1 --retries=0 --repeat-each=2 e2e/lesiones.spec.ts -g 'los gemelos con cada lesión'`
  y comparar las filas `LESIONES` por caso antes de atribuir una diferencia a la GPU. Son cortes de control, sin cobertura de todas las fases.
- **Un dedo se manda paso a paso** (`Input.dispatchTouchEvent`). `Input.synthesizeScrollGesture`, sin pantalla en Linux, apoya y levanta el dedo
  sin moverlo: en una Mac desplaza y en el CI, nunca.
- **Los plazos se miden con un trabajador.** Un plazo nuevo se justifica con lo medido en el CI, no en local. Los corredores
  no son iguales (AMD EPYC 7763, 9V45 y 9V74; Intel Xeon 8370C, 8573C y 6973P, con 4 vCPU): la misma prueba tarda hasta 2,5
  veces más en uno que en otro, y el margen se mide en el lento.
- **Se esperan hechos, no plazos** (decisiones 29 y 30). Con SwiftShader en el CI un cuadro del modo B cuesta 2 s en un corredor rápido y 4 en
  uno lento; desde la decisión 75 la interfaz contesta entre uno y otro, pero nunca detrás de más de uno: lo que la prueba comprueba se espera
  por lo que la aplicación dice que hizo (los cuadros del renderizador nuevo en el cine, la columna M), y lo que la
  interfaz muestra en respuesta a un gesto se escribe en el acto, no en el cuadro siguiente.
- **Mirar la pantalla cuesta.** Una captura del lienzo con la imagen en vivo tarda unos 6 s en el CI (19–25 antes de la decisión 75) y del
  tórax, menos de 1. Se decodifican en Node (pngjs, que trae Playwright): 0,02 s; en la página eran 19–41.
- **Lo pasajero se registra, no se espera a verlo.** El aviso de la recuperación de la GPU dura 5 s y el primer cuadro del
  renderizador nuevo puede bloquear la página más que eso con SwiftShader: la prueba registra los avisos con un
  MutationObserver al aparecer (con un trabajador por fragmento, esperar a verlo falló en los dos intentos del CI).

## Principios

- **Pipeline real**: las pruebas de regresión recorren el camino que usa la app, no una copia.
- **Técnica del operador**: la sonda se coloca como lo haría un alumno correcto, sin atajos que el
  alumno no tiene.
- **Mutación**: al añadir una guarda, se comprueba que falla con el defecto que pretende atrapar (las
  reglas de `evidence.test.ts` se prueban en los dos sentidos; la de procedencia, marcando «idéntico»
  un archivo adaptado).
- **Contraejemplos**: lo que fast-check encuentra se arregla o se documenta como `it.fails` enlazado a
  una limitación de `docs/LIMITATIONS.md`.
- **Semillas fijas**: fisiología, dispersores y fast-check son deterministas (`src/core/random.ts`).
- **Primero la prueba que falla**: una decisión de imagen planificada deja antes sus pruebas con
  `it.fails` y los umbrales del plan; el PR de la decisión las pasa a `it`.
- **Datos con la forma real**: las pruebas de regresión usan escenas y casos con la forma clínica real
  (lección de otros proyectos: una prueba con datos «limpios» dejó pasar dos regresiones clínicas).

## Fase 1, paso A: el motor en TypeScript (decisión 10)

- **Arnés portado, no cifras.** Las pruebas de VExUS de los módulos portados se conservan con su intención; las
  cifras que medían su escena abdominal se sustituyen por lo medido en vistas del tórax (con el margen explicado
  en la prueba) o por leyes físicas, y lo que comprueba el shader ensamblado vuelve con la GPU en el paso B.
  `docs/PROVENANCE.md` dice qué prueba es idéntica y qué cambió en cada una adaptada.
- **Invariantes físicas** (`src/validation/physicsInvariants.test.ts`, guía §18): las líneas A a múltiplos
  exactos de la profundidad de la pleura y cada vez más débiles (cada ida y vuelta pierde energía); la reflexión
  y la transmisión en una interfaz conservan la energía y ninguna cara refleja más de lo que le llega; la pleura
  de A0 está donde la clasificación sale de la pared, con pulmón detrás justo sobre el borde; la sonda solo
  empuja; el deslizamiento se mueve con la fase respiratoria del reloj único; misma semilla, mismo resultado. Cada una se comprobó con la mutación del código que protege (descritas en la decisión 10).
- **Metas A de la fase que aún no se cumplen** (`src/validation/anatomyTargets.test.ts`): se miden en la escena
  heredada con el procedimiento de `src/validation/support/chestView.ts` (la sonda apoyada con su contacto, en
  fin de espiración, y las costillas buscadas por su número) y llevan el valor medido en su comentario. No son
  `it.fails`, que también «pasa» si la prueba lanza por un error propio: cada una exige que su cuerpo falle por
  una aserción (`chai.AssertionError`). El paso C las pasa a `it`.
- **Cobertura medida** con el código portado (todos los niveles): 92,8 % de sentencias, 88,5 % de ramas,
  93,3 % de funciones y 94,2 % de líneas; tras el paso B1 (decisión 11), 92,9 %, 88,7 %, 93,6 % y 94,3 %. Queda sobre
  los umbrales (90/85/90/90), que no cambian.

## Fase 1, paso B2a: la imagen en la GPU (decisión 12)

- **Equivalencia TS ↔ GLSL en la e2e.** La anatomía existe dos veces: en TypeScript (pruebas, medidas) y en GLSL (la
  imagen). `e2e/imagen.spec.ts` las compara con los ganchos del banco (`/?e2e=1`): los planos de los tres puntos de
  partida, 50 000 puntos del volumen del tórax (exactos en tejido y cara a ≥ 1 mm de una interfaz), la cáscara de las
  caras de la pared, las costillas y la pleura, nubes alrededor de los extremos de las 24 costillas (`ribEnds`: tejido,
  cara y normal hasta 0,05 mm de los bordes), la pleura de A0 línea a línea (a lo sumo el paso final de su bisección),
  las normales de las caras y la transmisión de la pasada A. Los umbrales llevan en su comentario lo medido con GPU
  real y con SwiftShader.
- **La física en la imagen de la GPU, no en un gemelo.** Las líneas A se miden sobre la envolvente leída de la GPU
  (`aLines`: grupos de 8 líneas promediados, alineados en la pleura de cada una) y la estadística de Rayleigh sobre
  parches del músculo de la pared (`speckle`); ninguna de las dos lee un valor que el shader escriba para la prueba.
  Una meta se mide como la define la base: F-T01 frente a la línea pleural mostrada, no frente al cruce D con el que el
  shader coloca las réplicas (medir frente a D era casi circular; lo halló la revisión del paso B2a).
- **Metas que aún no se cumplen, también en la e2e.** Como las metas A (decisión 10), una meta F que la imagen aún no
  cumple no se relaja ni se salta: la prueba exige el fallo con su tamaño medido y falla cuando alguien lo corrige, para
  que la prueba y la limitación cambien juntas. Así pasó con F-T01 en los órdenes 3 y 4 (`pleura-echo-offset`, decisión
  12): la decisión 15 la corrigió, la prueba falló como estaba previsto y pasó a exigir la meta en los órdenes 1–4. Desde la decisión 35 (R_t 0,1: cada orden cae ≈ 30 dB y con el preajuste solo se ve la línea A de orden 2, como en
  los clips), los órdenes 1–4 de `aLines` se miden con R_t en el borde de arriba de su rango (0,5, `calibrationOverride`):
  F-T01 es la geometría de la serie y no depende de R_t; el orden 2 con el preajuste lo comprueba `fidelidad.spec.ts`.
- **Mutaciones.** Cada guarda se comprobó rompiendo el shader o sus uniforms y viéndola fallar (decisión 12); el
  procedimiento es el de siempre: aplicar la mutación, `npx vite build`, correr la prueba y restaurar.
- **Cobertura.** Con la GPU portada: 94,6 % de sentencias, 88,6 % de ramas, 94,6 % de funciones y 95,8 % de líneas
  (el renderizador, `gl.ts`, los shaders y los ganchos de la e2e no cuentan: los ejerce la e2e). Una trampa de la
  cobertura v8: el código que una prueba evalúa en memoria con la ruta de un módulo real (`vm.runInThisContext` con
  ese `filename`) se mezcla con el módulo y le quita cobertura; se le da un nombre que no sea ruta.

## Fase 1, paso B2b: la aplicación (decisión 13)

- **Humo de la aplicación** (`e2e/smoke.spec.ts`): la imagen se mira en la pantalla (una captura del lienzo, no un búfer
  de la GPU, que puede estar bien con la pantalla negra). El arranque con la línea pleural y el aviso, los mandos del
  equipo con el HUD, congelar con el cine (el HUD dice los ajustes del cuadro que se ve, comprobado dos cuadros después
  del cambio: antes pasaba sin repintar), la sonda por arrastre, «Restablecer paciente», el informe
  técnico y la pérdida del contexto WebGL. El registro de errores va a la consola y la prueba la vigila. Cada prueba se
  comprobó con una mutación (decisión 13).
- **La interfaz sin DOM** (`src/validation/uiInput.test.ts`): el entorno de vitest es `node`; los oyentes se registran en
  un `window` y un elemento falsos y los gestos se entregan a mano. Así se prueba qué hace cada gesto con la pose y el
  equipo; que el navegador entregue los eventos lo prueba la e2e. `src/ui/**` y la sesión no cuentan para la cobertura
  (necesitan DOM o WebGL), como en VExUS.
- **El recorrido del alumno** (`e2e/paciente.spec.ts`, decisión 59): elegir paciente con el teclado, leer la historia, tocar una zona,
  medir, concluir y ver la respuesta; que a catorce tamaños, de 260 × 560 a 1920 × 1080 (512 × 300 es un portátil pequeño ampliado al
  200 %), la imagen, el tórax, las zonas y los botones se ven enteros sin desplazar la página, con objetivos de 40 px de alto o más; que con
  la GPU perdida o la sonda al aire no se apunta ningún grado; que cada tarjeta se retira cuando deja de ser cierta; que el foco no se
  pierde y las teclas de un cajón no llegan a la sonda; y que lo que no se descarga (examen, docente, tórax, lesiones) se dice y se puede reintentar.

## Sombra costal (F-T08)

- **En la envolvente, línea a línea, con la geometría de la pasada A.** `ribShadow` (ganchos de la e2e) clasifica cada
  línea con los datos de la propia pasada A: sus segmentos (la línea cruza hueso antes de la pleura) y las tomas de sus
  conos de apertura en la fila de la pleura (`apertureTransmission`): sombra completa si todas cruzan hueso, línea libre
  si ninguna. Clasificar con la CPU (paso de 0,05 mm) ponía en la sombra completa líneas que la pasada A ve en penumbra
  (lo halló la revisión). Mide la pleura y la línea A de orden 2 en la envolvente, su nivel en la pantalla
  (`displayLevelDb`, gemelo de la pasada de escaneo) y la intensidad media en la ventana D − 1 … 2·D + 1 mm, la misma en
  todas las líneas.
- **La meta entera (decisión 20).** La intensidad media de cada sombra (≥ 20 dB bajo el eco intercostal) se exige; la
  pleura que se ve dentro de la sombra solo puede ser la de su penumbra física (a > −40 dB, solo a menos del semiancho del
  cono de emisión en la costilla más 2,5σ del lóbulo principal de su borde, `coneHalfLines` + `mainLobeLines`); en el núcleo
  (la sombra completa más allá de esa penumbra) la pleura queda ≥ 60 dB bajo el eco intercostal y la ventana ≥ 60 dB bajo la
  de las líneas libres. «Bajo la costilla no hay línea pleural ni líneas A» se juzga en la pantalla: en el núcleo la línea
  pleural, y en toda la sombra completa la línea A de orden 2, en el gris 0 de 8 bits (`blackLevelDb`). Con el preajuste la
  línea pleural intercostal no satura (≤ 0 dB) y queda a menos de 3 dB del blanco. La geometría (la pleura 5 ± 1 mm bajo la
  cresta costal) se mide en TypeScript con `support/chestView.ts` y es del paso C, como la línea base de las costillas y los
  espacios intercostales, en la anatomía y en la imagen (`src/validation/anatomyTargets.test.ts`).
- **Gemelos y equivalencia de la sombra (decisión 20).** La transmisión con apertura de la mirada 0 (con la fase del hueso de
  cada toma) y la que dibuja la pasada B, frente a `look0ApertureTwin` sobre los segmentos de la GPU; la costilla de cada
  línea de A0 (h3) frente a `boneRunAlongLine` sobre la clasificación de la CPU; la pasada D frente a `lateralTwin` sobre el
  campo que le dio la C (`lateralParity`, con cuántas muestras cambia el pedestal en sombra) y las miradas dirigidas con la
  fase. En TypeScript, `src/validation/boneTransmission.test.ts`: la lente (sin hueso o con una placa, la media de siempre;
  con una sección redonda, el foco pierde), la cuerda exacta, la frecuencia y las caras del hueso, el pedestal en dos partes
  y que las paridades ven cada cambio (con la media de VExUS o el pedestal de siempre, no casan).
- **Mutaciones.** Fallan (decisión 20): el pedestal sin la sombra (la pleura del núcleo a −52 dB), el cono sin la fase (en la
  pantalla, gris), el hueso a 2,5 MHz y el preajuste con 0 dB (la línea pleural intercostal saturada). Antes (decisión 16):
  el hueso con la atenuación de IT'IS (4,74 dB/cm/MHz en lugar de 20), sin la pérdida de la entrada al hueso y la pleura de la
  rama del pulmón dibujada sin la transmisión de la costilla.

## Parrilla costal (paso C1, decisión 16)

- **La anatomía, medida como la ecografía.** Los anchos de los espacios y el alto de las costillas se miden bajo la sonda
  apoyada en cada línea del tórax (`support/chestView.ts`: `intercostalWidthMm`, el corte de la sonda con la línea media de
  las costillas) y en la imagen (`intercostalImageWidthMm`, el corte centrado en el espacio); los números de la base se
  calibran con la anatomía (el hueso no se deforma) y la imagen lleva el ensanchamiento de la compresión cinemática
  (`probe-compression-kinematic`), que se mide y, donde saca la imagen del rango, va con `notYetMet`.
- **Las cuentas salen de la clasificación.** `ribsAlongLine` recorre cada línea de arriba abajo con `ribScan` (la
  parrilla de la clasificación, la de la GPU) y la prueba exige, por línea, las costillas en su orden y del lado de la línea:
  ninguna falta, se funde con otra ni sobra (entre dos cruces seguidos, ≥ 1 mm sin hueso ni cartílago en la clasificación:
  que cambie el índice no basta); por hemitórax, 12 costillas y 11 espacios, y las dos parrillas simétricas. Aparte, en
  todo |u| donde están dos costillas seguidas, su espacio es ≥ 1 mm (≥ 0 junto a la punta de un cartílago del reborde).
- **La construcción, contra la base.** `src/validation/ribcage.test.ts`: los niveles vertebrales del esternón y de los
  extremos posteriores, los cartílagos que llegan al esternón o al de arriba, las uniones condrocostales, las puntas libres,
  la calcificación y la tabla (simétrica, suave, sin salirse de la textura).
- **La pared torácica por región (paso C2, decisión 17).** `src/validation/chestWall.test.ts`: las capas de cada estación
  son las de la base, la tabla (la de la GPU) es simétrica y continua, las caras quedan en su orden en todo el tórax, la
  banda intercostal engruesa delante al inspirar y bajo el reborde costal vuelve la pared del abdomen de VExUS; las metas
  medidas bajo la sonda (A-T1–A-T5, A-T10 y la variante delgada) están en `anatomyTargets.test.ts`. Las pruebas de la pared
  en capas de VExUS (`wall.test.ts`) miran la pared del abdomen (z −280) o el tronco uniforme del hábito.
- **Los bordes del pulmón, la ZOA y el corazón (paso C3, decisión 18).** En `anatomyTargets.test.ts`, el pulmón que toca
  la pleura (1,5 mm por dentro, en la lámina de la cortina) a lo largo de las líneas del tórax, a los dos lados: el borde de
  Gray en FRC, la reflexión pleural (con el diafragma bajado sin límite), la excursión de la cortina, la ZOA medida por la
  normal de la piel, el EIC bajo el borde que la cortina tapa en inspiración profunda (A-T14), la ausencia de líquido (A-T12)
  y la ventana cardiaca (A-T16: miocardio bajo la pleura y sin pleura en A0; pulmón en el lado derecho y sobre el ápex).
  La e2e compara la pleura de A0 también en la ventana cardiaca y en el borde de la LAM izquierda.
- **F-T08 en la GPU.** La pleura dentro de una sombra solo puede verse cerca de su borde; desde la decisión 20, en la
  penumbra física de cada línea (el cono de la apertura y el lóbulo principal), no en el alcance medido del pedestal (≤ 10
  líneas con la pared torácica por región), y el núcleo de la sombra cumple la meta.

## Campo respiratorio (decisión 22)

- **Invertible por construcción, y comprobado.** `src/validation/respiratoryField.test.ts` exige, con fast-check (20 000
  puntos del tronco en las seis variantes del tórax con tres grasas del abdomen), el jacobiano del mapa directo (1 − D·∂w/∂z,
  afín en D: con una excursión cubre toda fase de todo patrón que no la pase) ≥ 0,5 con la excursión profunda (53 mm) y ≥ 0,35
  con el máximo de su rango (75), y en una rejilla densa que cada vertical se aplique en sí misma de forma estrictamente
  creciente. La pared que mira el campo nunca es más fina que la de verdad ni engruesa hacia abajo más que su pendiente. La
  inversa (la bisección en la vertical, TS y GLSL) vuelve al punto material a ≤ 0,05 mm y a ≤ D/2^(pasos + 1) con toda excursión.
- **Mutaciones en la suite.** Las mismas propiedades se corren sobre el campo de VExUS (dirección anterior, sin la ley de
  altura), sobre el caudal sin la ley de altura y sobre la inversa de dos pasos de punto fijo: la prueba exige que fast-check
  encuentre un contraejemplo que falle por su aserción (`expectPropertyFails`). El peso con la pared de verdad se pliega en una
  banda fina junto a la pared que el azar no encuentra: se recorre en una rejilla de 3 mm. Las metas que el campo aún no cumple
  (la cúpula izquierda baja el 35 %; la cúpula lateral con 35 mm de grasa en el abdomen, el 14 %) van con `notYetMet`.
- **Por el camino real.** La excursión de cada patrón en la cúpula junto a la axilar, A-T13 en el mundo (la cortina de la LAM) y
  la ventana cardiaca quieta en la inspiración profunda, con el motor, la consulta del mundo y la escena. En la e2e, la
  equivalencia en inspiración profunda suma al barrido los planos donde el campo cambia deprisa (la ventana cardiaca, el borde
  de la LAM izquierda y la cortina derecha), con ≥ 0,999 de acuerdo interior, y la pleura de A0 en sus cinco planos; con la GLSL
  en dos pasos de punto fijo, falla.
- **Una meta que cuelga de un supuesto lo dice la prueba.** A-T15 a TLC exige el EIC a ≥ 10 mm de la inserción de la ZOA, que
  depende de su longitud estimada (`zoaBelowReflectionMm`): con 15 mm en lugar de 20 falla por su aserción. Con 20 volvió a
  cumplirse con las costillas de la decisión 71 (el EIC 9 de la LAA); entre la 28 y la 71 fue `notYetMet`.

## Pulso pulmonar (decisión 32)

- **Difeomorfismo por construcción** (`src/validation/lungPulse.test.ts`, fast-check en las seis variantes del tórax, en el
  pulmón de la banda subpleural al alcance del corazón): |∇v| ≤ 0,8 con las mayores amplitudes del rango (11,02 y 3,70 mm),
  así que x ↦ x + v(x) tiene det ≥ (1 − L)³ > 0 y el punto fijo de 25 pasos vuelve al punto a ≤ 0,05 mm; la mutación de dos
  pasos (la inversa de VExUS) falla. El campo es tangente a la pared, va hacia el corazón (contra la normal de su cara: un
  error de signo falla), decae con la distancia y es 0 desde su alcance (en los puntos de partida, exacto), y es mayor en el
  borde del corazón que sobre el ápex y la ventana. La fracción expulsada del reloj único: 0 en la R, 1 en la telesístole,
  periódica a la FC.
- **A-T16** (`anatomyTargets.test.ts`): en apnea, el pulmón 5 mm por fuera de la ventana se desliza ≈ 0,9 mm hacia el corazón
  una vez por latido y vuelve a 0 en la telediástole.
- **La medida** (`src/measure/lungPulse.ts`, `lungPulseMeasure.test.ts`): F-T11, la menor correlación entre columnas del modo
  M de la banda 1–6 mm bajo la pleura separadas ≤ 2 s; S3, el pico del espectro del gris de esa banda. Sobre franjas
  sintéticas.
- **La e2e** (`e2e/pulso.spec.ts`): el gemelo GLSL del pulso frente al de TS (en la telesístole, ≤ 0,01 mm), y el modo M de
  la línea central como lo registra la interfaz: sobre el ápex en apnea, el pico a la FC y sin estratósfera; en el punto BLUE
  superior en apnea, estratósfera (≥ 0,95). Sin `lungPulseInverse` en `slidingField` el pico se va y la banda es una
  estratósfera: la prueba falla (comprobado al escribirla).

## Modo M a la cadencia del reloj (decisión 54)

- **Las muestras entre cuadros** (`mSubsteps.test.ts`): `mSubstepSamples` toma las muestras de la fisiología estrictamente
  entre dos cuadros, como mucho `M_SUBSTEPS_MAX`, repartidas por igual y en orden; el anillo (`M_COLUMNS`) guarda 8 s a la
  cadencia máxima.
- **La medida** (`src/measure/lungPulse.ts`, `lungPulseMeasure.test.ts`): F-T10, `rowLagCorrelation` (la correlación por fila
  con retardo) y `decorrelationOnsetMm` (la primera profundidad donde baja de 0,5 y se queda) sobre una franja sintética con la
  pared quieta y la arena que se desliza: la pared a 1, la arena bajo 0,5 y el inicio en la primera fila que se mueve.
- **La e2e** (`e2e/orilla.spec.ts`, banco `seashore`): en el PLAPS con respiración tranquila, 24 cuadros a 1/8 s (120 columnas,
  lo que el CI con SwiftShader paga), 5 columnas por cuadro, paso mediano ≤ 30 ms, la pared correlaciona más que el pulmón y la
  decorrelación empieza 1–3 mm bajo la pleura de A0 (F-T10 pide ±1 mm: la guarda fija el estado y falla cuando se cumpla). La
  estratósfera en apnea, en `pulso.spec.ts`. En `mmode.spec.ts`, en vivo, al menos dos columnas por cuadro.

## Banco de fidelidad (decisión 21)

- **Métricas puras, las mismas para el simulador y para los clips** (`src/measure/fidelity/`): sobre cuadros de gris con su
  escala, muestrean el sector (con la geometría dada: la verdadera en el simulador, la fijada en el manifiesto en los clips),
  detectan la pleura (guiada por la del cuadro medio), las sombras costales (con una sola superficie de cresta) y las líneas A
  sin verdad de terreno, y miden en múltiplos de la distancia piel–pleura (o en mm con la escala). Cada métrica que usa
  píxeles recortados sale censurada (`censored`: cota inferior, superior, sin dirección o al límite de la resolución): una
  mediana aguanta hasta la mitad recortada, una media o un momento hasta el 5 % (`CLIP_MEAN_MAX`).
  `src/validation/fidelityBench.test.ts` las prueba sobre sintéticos del patrón normal con respuesta conocida
  (`support/syntheticLus.ts`: convexa, lineal y sectorial, un abanico cortado por el cuadro, recortes, marcas fijas y
  quemadas, deslizamiento, cuadros repetidos, fascias más brillantes que la pleura, crestas de dos poblaciones);
  `src/validation/fidelityStats.test.ts`, la estadística de abajo.
- **Invariancia afín con fast-check** (`src/validation/fidelityInvariance.test.ts`, nivel lento, 200 corridas por propiedad,
  semilla fija; los casos en `support/fidelityCases.ts`): continua con a ∈ [0,05; 3] (igual a 1e-6, también la censura); en 8
  bits con dos contrastes, dentro de una tolerancia por métrica medida (`TOL_8BIT`); y la tubería del banco (el detector
  propone la geometría de un abanico cortado por el cuadro, se fija y se miden los dos contrastes con el cambio solo dentro
  del sector). Una prueba aparte deja escrito lo que no es invariante: la piel detectada en cada contraste. Que las
  propiedades muerden se comprobó con mutaciones del código aplicadas a mano (decisión 21, «Mutaciones»), no con variantes
  escritas en la prueba.
- **El barrido de calibración de la pleura** (`e2e/barridoPleura.spec.ts`, decisión 35): solo con `LUS_BARRIDO=1`; recorre
  σz, R_t, K y la ganancia (`LUS_BARRIDO_SIGMAZ`, `_RT`, `_K`, `_GAIN`) con el protocolo de C3b-A y `calibrationOverride`
  (sin recompilar) y adjunta las métricas por punto de partida. No es una prueba: es la herramienta del ajuste con la
  exploración (decisión 24).
- **La descomposición de la neblina** (`e2e/descomposicionNeblina.spec.ts`, decisión 38): solo con `LUS_DESCOMPOSICION=1`.
  Con el protocolo de C3b-A, pesa con `calibrationOverride({ seriesParts })` (el uniform `uSeriesParts` de la pasada B) la
  copia espejo, la directa, el deslizamiento y la línea pleural con sus réplicas. Informa los niveles en dB de la pared, de
  la neblina, de la línea pleural y de las líneas A, y la incidencia de la línea en la pleura. Con
  `LUS_DESCOMPOSICION_SIGMAZ` repite la descomposición para cada σz. No es una prueba: es la herramienta de la medida. Las bandas se sitúan con la geometría verdadera (`truthLevelsDb` del informe), no con la detectada, que cambia con lo que se dibuja.
- **La pila con el protocolo de los clips** (`e2e/pilaClips.spec.ts`, decisión 39): solo con `LUS_PILA=1`. Respira tranquilo
  la mediana de la duración de los clips de la exploración, a su mediana de cuadros por segundo (8,3 s a 25 cps), y mide T2 y
  S1 como el banco, que los calcula sobre el clip entero. La pila de 1 s de `e2e/fidelidad.spec.ts` no se compara con el banco
  en la decorrelación. Con `LUS_PILA_FOLLOW` y `LUS_PILA_TREMOR` barre la mano del operador (gancho `operator`).
- **La pleura lisa** (`e2e/pleuraLisa.spec.ts`, decisión 41): solo con `LUS_LISA=1`. Para cada σz (`LUS_LISA_SIGMAZ`), con R_t
  (`LUS_LISA_RT`) y en fundamental o en armónica (`LUS_LISA_HARMONIC`), mide las métricas del banco en cada ganancia y elige la
  más alta que deja la línea pleural sin recortar y M y r₂ sin censura; con ella (o con `LUS_LISA_PILA_GAIN`), la pila con el
  protocolo de los clips. No es una prueba.
- **El simulador** (`e2e/fidelidad.spec.ts`, gancho `fidelity`): en los tres puntos de partida, en apnea espiratoria y en
  respiración tranquila, 30 cuadros de la imagen mostrada; exige que el detector encuentre la pleura del gemelo de A0 a ±1 mm
  en todas las columnas, las líneas A de orden 2 (con el preajuste) y 3 (con R_t 0,5, decisión 35) a k veces la línea pleural mostrada (F-T01) y las sombras donde las
  líneas cruzan hueso, y adjunta el informe (`fidelidad-<punto>.json`) con las métricas con la geometría verdadera y con la
  detectada, los niveles en dB (desde el gris y desde la envolvente sin recortar), la caída por orden frente a F-T02 y la
  comparación con la referencia (solo informada). El **barrido de ganancia** en BLUE superior usa desplazamientos de
  [−9, −3, 0, +3, +6, +9] dB respecto a `LUNG_PRESET.params.gainDb.value`, con la corrida central como referencia. Exige que lo
  declarado invariante no se mueva más del 5 % mientras no esté censurado, que las métricas de `MUST_COMPARE` se comparen
  sin censura a ±3 dB del preajuste y que N1–N3, con el suelo en el negro, salgan censuradas en todas las ganancias.
  `LUS_E2E_GPU=1` lo corre con la GPU real.
- **El detector de líneas A sin la tendencia** (decisión 31): un perfil que cae mucho con la profundidad, como el de LUS-35v,
  en `fidelityBench.test.ts`, y el mismo perfil sin líneas A con ruido correlado (casi ninguna «visible»); tres mutaciones del
  código (buscar en el perfil crudo; la mediana centrada sin el hueco del pico; el ruido sin su parte correlada) las hacen
  fallar.
- **El mapa de grises desde el moteado** (`src/validation/speckleMap.test.ts`, decisión 31): sobre moteado sintético de Rayleigh
  con mapas conocidos (`support/syntheticGreyMap.ts`: logarítmico puro, la curva del simulador, c negativo, recorte, grano,
  interpolación entre líneas, persistencia, ruido de recepción, una textura que lo aparta de Rayleigh), con las tolerancias
  declaradas antes de mirar los clips (c a ±15 %, el rango dinámico a ±8 % con grano ≤ 1 px); y por ubicación a través de un
  barrido de ganancia conocido. La autoprueba sobre el simulador es `e2e/mapaGrises.spec.ts`: con el barrido de ganancia
  recupera la c del simulador (4) ± 0,5 y 70 dB ± 5 %, con el codo del mapa apagado (`calibrationOverride({ greyKnee: 1 })`: la familia que ajusta es la exponencial), y el estimador de una sola imagen no da por fiable el mapa de la región de su pared,
  que no es moteado de Rayleigh (la e2e lo mide en la envolvente, en parches de 16 × 8): lo delatan la asimetría en dB y el
  grano. Cuatro mutaciones del estimador (c sin la ordenada, la DE en lugar de los cuantiles, sin el diagnóstico de
  asimetría, sin el del grano) hacen fallar las pruebas.
- **La referencia** (`src/validation/fidelityReference.test.ts`): el manifiesto (licencias abiertas, `in_repo: false`,
  sujeto, geometría fijada y revisada, control de calidad) y el archivo de estadísticas (solo números derivados, sin rutas ni
  listas de píxeles, cada clip entero) tienen su forma; las compuertas automáticas atrapan lo que dicen, y un clip apto que
  dispare una que su control de calidad no admite hace fallar la prueba; los estratos llevan la distribución entre clips y
  entre sujetos, con exactamente los clips que ven cada métrica, no la tienen censurada y la miden en al menos la mitad de sus
  cuadros, y la comparación nunca marca ↓ o ↑ con un valor censurado o con menos de 3 clips o 2 sujetos.
  `src/validation/fidelityReferenceBank.test.ts` (nivel lento, prueba dorada) vuelve a medir el banco real y exige las
  estadísticas del repositorio número a número; se salta sin la carpeta o sin ffmpeg.

### Calibración fija del contraste normal (decisión 24)

`e2e/calibracion.spec.ts` alcanza t = 60 s en apnea espiratoria con el reloj fisiológico existente y lo pausa para adquirir
tres réplicas por rango dinámico (50, 60, 70 y 80 dB) en BLUE superior, BLUE inferior y PLAPS. Con `frameIntervalS = 0` y
`settleS = 0`, la anatomía permanece en el mismo instante, pero el ruido del receptor sigue dependiendo del cuadro. No son
envolventes idénticas ni una serie temporal: el informe devuelve `stack: null`; T2/S1 se evalúan por separado en las series
respiratorias de `e2e/fidelidad.spec.ts`.

Cada réplica atraviesa el renderizador y `readDisplay`, sin remapear gris ya recortado. `calibracion-<punto>.json` registra
semilla, tiempos, K, R_t, equipo, GPU, niveles, métricas y censura. La prueba exige las cuatro configuraciones, tres tiempos
iguales a 60 s, medidas finitas, restitución del equipo y ausencia de errores. Exige más de 50 columnas de soporte pleural
en DR70, el preajuste primario; registra la coherencia completa y ese mismo criterio en todos los rangos. Una alternativa
diagnóstica sin soporte no es una adquisición aceptada; el soporte no se confunde con la censura de métricas. Verifica el protocolo,
sin afirmar concordancia con el banco ni sustituir las pruebas de sombras, líneas A, adquisición y saturación.

La comparación integrada usa el grupo de exploración de `docs/reference-bank/calibration-split.json`, con cada sujeto
ponderado una vez. `calibrationReference` reagrega sus clips con las mismas compuertas y censura. La comprobación posterior
usa sujetos separados; ajustar parámetros a partir de ella se declara como nueva exploración. Los agregados ya eran
conocidos: no constituye validación clínica independiente ni ciega.

En `wallSampling` (decisión 139), cada réplica de C3b-A empareja el gris de pantalla con su copia reducida por promedio
de bloques 2 × 2, redondeada al entero más cercano. Si la dimensión es impar se omite el borde final incompleto.
En las coordenadas de `beamSampler`, el centro de cada bloque original está en 2x + 0,5 y 2y + 0,5. El ápice se traslada
y reescala en consecuencia. Los radios se dividen por dos, los milímetros por píxel se duplican y los ángulos se conservan.
Se vuelve a aplicar el detector y se registran profundidad pleural, columnas intercostales y anchos axial y lateral
con su censura. La σ residual reconstruida es T1 × (pico pleural − mediana de pared) en unidades de gris. La comparación
pareada resta nativo a reducido para las tres magnitudes cuando ambas son válidas. T1 usa una ventana de tendencia fija en
columnas, cuyo ancho físico cambia con la escala. El resultado mide la sensibilidad conjunta de la presentación y el
análisis. No permite equiparar el remuestreo a la compresión ni a las características acústicas de un equipo real.

En `aLinePairs` (decisión 140) se usan los perfiles nativos de cada réplica. Con Pₖ = pico − fondo local para la pleura
(k = 1) y cada línea A (k = 2, 3), r2 = P₂/P₁ y r3 = P₃/P₁. La comparación r3/r2 = P₃/P₂ exige visibilidad y medidas
finitas positivas sin marca de censura del banco en ambos órdenes en el mismo cuadro. Se informa la mediana de esos cocientes y el número de
primeras, segundas y parejas utilizables por ajuste. Un orden sin ventana, invisible o censurado queda fuera del cociente.
Un segundo orden visible aislado cuenta solo en su soporte marginal. La ventana de búsqueda depende del perfil y de la
pleura detectada. La falta de pareja limita la comparación y no demuestra ausencia de señal física.
El banco examina la ventana completa y puede omitir el recorte asimétrico de uno de los dos fondos locales.
La exigencia de más de 50 columnas de la comprobación de coherencia de DR70 se aplica al primer cuadro por otra vía.
El recuento de columnas del perfil se registra por réplica.

En `aLineReference` (decisión 146), `hasDistribution` indica si el banco publicó una distribución del orden.
La posición respecto a ella se rige por el comparador habitual, incluido el tamaño mínimo de la muestra.
Los recuentos `missing`, `sparse` y `censored` son exclusiones sucesivas de clips aptos para líneas A.
Para cada clip, con N cuadros analizados y n₂ y n₃ valores finitos de cada orden, entre max(0, n₂ + n₃ − N)
y min(n₂, n₃) cuadros contienen ambas medidas antes de la censura. `belowHalfEvenAtMax` señala si la cota superior
queda por debajo de la mitad de los cuadros. El solapamiento de medidas utilizables sigue sin conocerse.

### Opciones de comparación

`npm run fidelity:compare -- [opciones] informe.json ...` admite informes con una lista `reports`:

| Opción          | Valores                            | Por omisión                                | Efecto                                                                                         |
| --------------- | ---------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `--basis`       | `clips`, `subjects`                | `clips`                                    | Elige el p10–p90 entre clips o sujetos. C3b-A usa `subjects`.                                  |
| `--reference`   | Ruta a estadísticas con `strata`   | `docs/reference-bank/reference-stats.json` | Permite usar un grupo reagregado; el manifiesto de partición no es un archivo de estadísticas. |
| `--respiration` | `quiet`, `apnea-expiratory`, `all` | `quiet`                                    | Selecciona los informes; el protocolo fijo requiere `apnea-expiratory`.                        |

Para comparar una adquisición fija contra estadísticas derivadas de un grupo, con las variables apuntando a esos archivos:

```sh
npm run fidelity:compare -- --basis subjects --reference "$LUS_REFERENCE_STATS" --respiration apnea-expiratory "$LUS_CALIBRATION_REPORT"
```

La CLI conserva la censura y los mínimos del banco descritos arriba. Opciones inválidas, valores ausentes o ningún informe
con la respiración elegida producen un error explícito.

### Alcance del banco abdominal heredado

`src/validation/interfaceTwin.test.ts` conserva K = 55 dB solamente en `runCase`, que reproduce las bandas históricas M1–M8
y sus regresiones. M9 y las llamadas directas a `simulate` usan el valor vigente de producción (K = 54 dB en el ajuste preliminar
C3b-A). Las bandas no se amplían; reproducir el banco histórico no verifica el contraste pulmonar nuevo.

## Cobertura de exploración (decisión 26)

`src/validation/coverage.test.ts` recorre con `explorationCoverage` (`src/app/coverage.ts`) las celdas del requisito de cobertura
de `docs/MISSION.md`: por hemitórax, cada EIC de las líneas paraesternal, medioclavicular, axilares, escapular y paravertebral,
el vértice (en una rejilla de todo el corte) y la fosa supraclavicular. En cada una, la sonda apoyada con su contacto en una posición del
paciente admitida, la línea central y lo que la base pone ahí (los anclajes de Gray, no la tabla del modelo). Una prueba por
celda: las que se cumplen protegen lo logrado y las pendientes van con `notYetMet` y su motivo, así que un cambio que arregla
una celda la tiene que pasar a `it`. El total (meta v0.2.0: 100 %) también. Una mutación de la posición (la sonda en cualquier
sitio) comprueba que el medidor ve el pulmón de la espalda: lo que falla detrás es el alcance, no la medida. Desde la
decisión 27, el vértice (A-T23: el pulmón más alto en una rejilla de todo el corte; junto a la pared, la 1.ª costilla de cada
línea) y la clavícula con la fosa supraclavicular (A-T24) están en `anatomyTargets.test.ts`, y la e2e compara la anatomía de
la GPU también en la fosa, sobre la clavícula y en la axila alta, con un volumen aparte del vértice (z 150–230). Desde la
decisión 29 las posiciones admitidas son el supino y el paciente sentado (la espalda): cada celda dice la primera que la alcanza
y una prueba comprueba que solo en supino la espalda vuelve a quedar fuera. La escápula (A-T18) se mide en la clasificación, en
una rejilla de la piel de la espalda (el hueso de la lámina, no el de una costilla, a la mitad de su grosor por la normal), y la
e2e compara la anatomía de la GPU en cuatro planos de la espalda (la escápula, la paravertebral, junto a las transversas y la
línea media con las espinosas); el volumen del tórax ya muestrea la espalda. La compresión de la sonda (s ≤ 0, ∂s/∂ρ ≥ 0) se
comprueba en toda la vuelta. Desde la decisión 33, `startPoints.test.ts` comprueba los tres puntos de la espalda (sentados; en
supino `clampPose` los deja en 1,2π): en la paravertebral derecha, en el centro de su EIC (3.º, 8.º y 10.º) a menos de 0,1 mm, la
pleura bajo la pared posterior (24–38 mm), el signo del murciélago en el superior y el medio y, en el basal, la cortina: las líneas
sin pleura en un solo tramo del borde caudal. `thoraxBody.test.ts` comprueba que sentado se cruza la línea
media posterior y en supino no; la equivalencia de la pleura de A0 sienta al paciente
en los puntos de la espalda (la «GPU» falsa acota como el simulador, así que olvidarlo deja la sonda en 1,2π y la prueba lo ve), y
la e2e del navegador 3D recorre la interfaz real: en supino la espalda no se alcanza y se dice, se sienta al paciente y el arrastre
cruza la columna. `evidenceNotes.test.ts` comprueba que el build vacía las notas de evidencia de todos los módulos
sin cambiar su número de líneas y que la aplicación no lee `.note` fuera de `core/evidence.ts`.

- **Alcance del cuerpo publicado** (decisión 131). Aparte de la cobertura del motor, `thoraxBody.test.ts` contrasta el centro de los
  128 espacios intercostales con el límite de la superficie 3D en supino y sentado. Diez centros quedan fuera por el brazo. En dos
  de ellos se puede apoyar la sonda más abajo en el mismo espacio, en la misma línea y con pulmón en el eje del haz.
  Se comprueban la geometría y la localización. Queda por evaluar si un usuario consigue ese apoyo con el ratón o el dedo en pantalla.

## La imagen, la pared y las costillas (decisiones 67 a 73)

- **El mapa de grises** (`src/validation/greyMap.test.ts`): el codo empalma en valor y en pendiente, crece siempre y no llega al blanco; su inversa
  es exacta, porque el banco y los detectores miden en dB; y la GLSL hace la misma cuenta.
- **La pared y la pleura** (`wall.test.ts`, `pleura.test.ts`, `pleuraTwin.test.ts`): los planos no son paralelos, la textura del músculo no
  sube la energía
  media, y la pleura varía a lo largo sin subir su nivel.
- **El hígado, el colon y el estómago** (`abdominalTubes.test.ts`, `liverSpleen.test.ts`, `stomachKidney.test.ts`): los calibres son los de
  la fuente, los vasos
  van por dentro de su órgano y el gas no toca otro órgano, en los seis hábitos.
- **Las costillas** (`ribcage.test.ts`, `startPoints.test.ts`): los espacios por línea y los puntos BLUE sobre un espacio, no sobre una costilla.
- **El contador de líneas B** (`src/validation/bLineDetector.test.ts`), sobre cuadros sintéticos: ni un eco hondo ni una fascia son la pleura, y la
  ganancia no cambia el conteo.
- **Lo que solo se ve en la GPU** (`e2e/imagen.spec.ts`, `e2e/orilla.spec.ts`, `e2e/pulso.spec.ts`): la sombra de las costillas, las líneas A
  y el modo M.
- **Lo que ninguna prueba dice** es si la imagen parece real: tras un cambio se comparan las mismas vistas, antes y después, a tamaño normal.

### Espejo diafragmático (F-T34, decisión 135)

En `e2e/imagen.spec.ts` se registran las cuatro vistas del espejo. Para cada una se informa de `rawContrastDb`
(antes de la compensación), `contrastDb` (después de la compensación y la ganancia) y `display` (modo B de 8 bits).
Un contraste negativo indica que la señal media virtual supera a la real. En cada ventana, `black / pixels` da la fracción
de píxeles de valor cero y `mean` el gris medio. Las medias de señal se calculan en potencia y las del cuadro en gris.
La meta de 3 dB se exige en las cuatro vistas (188). El ensayo del control liso de B (187) se ejecuta en otra
adquisición. Comprueba los fasores directos, la reacción de la banda virtual y la restauración del cuadro.
También aquí se exige un contraste de al menos 3 dB por vista (195). La ausencia de señal o una ventana virtual
completamente negra invalidan el control.

El ensayo de la serie pleural (191–194) registra en `SERIE_JSON` los máximos de D, 2D y 3D. Repite cada punto
sin la serie completa, sin las copias de pared de B, sin la proyección, sin las réplicas, sin la reverberación
del receptor y sin estas dos últimas contribuciones a la vez. La caída se mide en el índice del pico original.
El desplazamiento con signo en mm solo existe si se detectan ambos máximos.

En el banco de calibración, `ft02.predictedDb` conserva la referencia sin proyección. La predicción
parietal `projectedDb` incluye la pérdida angular por línea. Se contabilizan por separado las líneas
sin retorno en `noReturn` (196).

#### Alcance anatómico de las ventanas (decisión 136)

La prueba comprueba presencia de señal en el trayecto reflejado. Para investigar la identidad anatómica se realizó
un control separado en la versión `5f892d3`. No forma parte de la ejecución rutinaria. El procedimiento en una
compilación de diagnóstico conserva el mismo cuadro entre lecturas.

1. Usar las cuatro poses de `measureMirror`, profundidad de 160 mm, apnea espiratoria y mirada 0. Leer en el mismo
   cuadro la envolvente, la transmisión y el destino RGBA32F de B0. Rechazar errores de WebGL o dimensiones incompatibles.
2. Para cada línea cuyo espejo admite las dos bandas de 5 a 25 mm, emparejar las muestras por distancia al espejo,
   desde la más próxima hacia fuera. Hay 128 pares por línea a 1024 muestras axiales. Comprobar que la diferencia
   de distancias no supera un paso axial y que la banda posterior sigue el trayecto reflejado.
3. En la cuarta componente de B0, −1 indica ausencia de tejido. Para las demás muestras, la parte entera módulo 64
   identifica el tejido central (`medium.ts`, `tissues.ts`). Contar cada banda y el sector entero por separado.
   En cada línea, clasificar también un centro de cada 16 por banda en orden de profundidad creciente con
   `classifyWorld`. Desde el punto de incidencia, seguir la dirección de reflexión de A para la banda posterior.
4. Informar de los pares con el mismo órgano a ambos lados y de los valores íntegros de las ventanas. Si no hay
   pares del órgano, su contraste queda sin estimar. La etiqueta central no identifica todos los ecos que contribuyen
   a un píxel.

En dos repeticiones, los pares con centro hepático representaron el 81–86 % de cada ventana derecha. En la axilar
posterior izquierda hubo 7168 centros por banda y en la vista hacia la columna, 6400. Ninguno fue esplénico, aunque
B0 clasificó más de 14 000 centros esplénicos en el sector completo en cada una de esas adquisiciones. Predominó
`Tissue.Bowel`, categoría que incluye tejido abdominal residual. No permite identificar una estructura digestiva
concreta. El control de indexación comparte el trazado de A y la anatomía del modelo. No aporta una referencia
clínica independiente.

## La imagen sin tarjeta gráfica (decisión 74)

SwiftShader, el dibujo por software del CI, pone en línea cada llamada de un programa. Si crece demasiado, el proceso gráfico muere al dibujarlo por
primera vez: la imagen queda en negro, sin ningún error de WebGL. En una Mac no se reproduce. Por eso la pasada B va en tres programas:

| Pasada | Qué hace                                                        | Prueba                                              |
| ------ | --------------------------------------------------------------- | --------------------------------------------------- |
| B0     | El plano central: el tejido, su moteado y el eco de interfaz    | `passGraph.test.ts`: el orden y lo que lee cada una |
| B1     | Los dos planos de elevación y el pulmón sin aire. Lee B0        | `steeredSample.test.ts` y los gemelos               |
| B      | La transmisión, el gas, la pleura y el pulmón. Lee el medio, B1 | `compoundRenderer.test.ts`                          |

`src/validation/shaderLimits.test.ts` mide el tamaño de cada programa con todo en línea y pone un techo de 140 000 piezas:

- **Por debajo**, seguro: ninguno de los medidos murió.
- **Por encima**, hay que medirlo. No quiere decir que muera: entre 155 000 y 222 000 los hay de las dos clases, y el tamaño no los separa.

Si un cambio pasa el techo, parte el programa o mídelo en el CI con el navegador sin GPU. No subas el techo para que pase. El mayor hoy es A0
(116 414): una estructura anatómica nueva puede obligar a partirlo.

## Lesiones, lectura y casos (decisiones 61 a 66, 70 y 72)

- **El estado y la anatomía, en TypeScript** (`src/validation/lungLesions.test.ts`): sin lesiones, la clasificación de siempre en todo el
  tórax; el gas de las lesiones se compone con el del agua sin escribir en ella; la frontera en escalones, el broncograma, el volumen del
  derrame frente a la regla de Balik, la sinusoide en milímetros, la lengua de atelectasia y la fibrosis igual sentado y acostado.
- **La imagen, en la GPU** (`e2e/lesiones.spec.ts`): **el mismo cuadro, repetido, sale bit a bit igual**, y quitar la lesión devuelve la imagen
  de antes. Es la guarda contra las muestras al azar que deja la GPU de Apple, sin ningún error, cuando el programa de la pasada B
  crece demasiado: es un fallo de esa GPU, así que al tocar la pasada hay que correrla en ella, no solo en el CI. El fallo contrario, el
  del CI, está en «La imagen sin tarjeta gráfica». Además, los gemelos con
  cada lesión, lo que emerge (sin líneas A bajo la consolidación, líquido negro que abre la ventana) y que el código de las
  lesiones solo se descarga con el primer paciente que trae una.
- **La lectura** (`src/validation/lungSolid.test.ts`), sobre cuadros sintéticos: tejido con aire y sin él, borde quebrado y liso, líquido,
  pleura rota, la ganancia, la sombra de la escápula, la sonda inclinada, la pleura en cuesta con la sonda paralela a las costillas y un
  cuadro de solo hueso, que no es un 0.
- **El banco del detector** (`e2e/bancoDetector.spec.ts` y `tools/detector/table.ts`, decisión 64) no es una prueba: es la herramienta con la
  que se ajustan los umbrales, y **hay que repetirla cada vez que cambie la imagen**. La primera guarda la señal de los clips de «Medir zona»
  en los pacientes 1 a 6 y las 12 zonas, con la sonda recta y girada, y lo que la anatomía tiene detrás de cada línea; la segunda pasa el
  detector con cada ganancia y escribe las tablas. Con otra copia del código en `--src` se comparan dos versiones sobre la misma señal:

  ```sh
  npx vite build
  LUS_E2E_GPU=1 LUS_DETECTOR=<carpeta> npx playwright test e2e/bancoDetector.spec.ts
  npx tsx tools/detector/table.ts <carpeta>
  ```

  Son tres grabaciones: con la primera se ajustan los umbrales, y las otras dos solo comprueban. `LUS_DETECTOR_OTHER=1` graba la otra rejilla
  de sondas y
  `LUS_DETECTOR_POSITION=supine`, acostado. Cada una tarda unos 6 min con la GPU real y ocupa 5 GB. Las tablas se anotan en la decisión 64 y en
  ningún otro sitio.

- **Lo que el examen no debe inventar** (`e2e/examen.spec.ts`): en el sano, ni consolidación con la sonda paralela a las costillas ni derrame
  junto al esternón o sobre la grasa del corazón; la composición y el rango dinámico no cambian lo que se mide, y sin profundidad para ver bajo la pleura no hay un 0.
- **La insuficiencia cardiaca** (`src/validation/heartFailure.test.ts`, las leyes y las reglas de los protocolos;
  `src/validation/heartFailureModel.test.ts`, el mando sobre la escena, los tres términos de la postura y el derrame que lo sigue).
  `e2e/protocolosIC.spec.ts` comprueba el gradiente en sedestación, el cambio postural y el retraso del derrame respecto al agua.
  La comparación a los 15 minutos y a las seis horas usa los mismos ocho sitios anterolaterales en ambas posturas (decisión 132).
  En cada sitio se contrasta el ángulo nominal de la sonda tras aplicar el límite de la postura con el del arco solicitado y se comprueba la altura.
  El registro incluye el paso al inicio de cada serie de tres clips. La suma de las medias debe aumentar a los 15 minutos y al menos mantenerse
  a las seis horas respecto a la sedestación. El gradiente en sedestación conserva las 16 posiciones, incluidas las posteriores.
- **Los casos y el examen** (`src/validation/cases.test.ts`, `src/validation/exam.test.ts`, `e2e/casos.spec.ts`): el paciente 3 es pulmón sin
  aire en la base derecha y normal en lo demás; el 4 da líneas B en las dos bases y pleura irregular en los dos lados, sin
  consolidación; e inclinar la sonda no inventa una. Acertar sin haber visto la lesión no se da por visto.
- **El neumotórax y el derrame complicado** (`src/validation/pneumothorax.test.ts`, `e2e/neumotorax.spec.ts`, decisiones 79 y 80): dónde llega el
  aire, la pleura que pasa de quieta a deslizarse al ir hacia la axila y, en medio, el punto pulmonar; en el derrame, los tabiques y el
  líquido con ecos.
- **El protocolo BLUE** (`src/validation/blue.test.ts`, `e2e/blue.spec.ts`, decisiones 81, 83, 84 y 147). Se comprueban cada rama del árbol, la distinción entre contacto por líneas B aisladas y patrón B, la calidad del clip en la búsqueda del punto pulmonar en ambos lados y
  adónde llega cada uno de los siete pacientes con la imagen de la GPU; el cajón, en siete tamaños de pantalla.
- **Continuidad del examen** (decisiones 156–163). En `e2e/paciente.spec.ts` y `e2e/blue.spec.ts` se inicia una medición
  en la misma tarea que el reinicio o el cierre para forzar la espera pendiente. El reinicio conserva el examen vacío y el
  cierre permite los dos intentos de BLUE. Se contrasta la persistencia de los seis puntos al cambiar de protocolo docente.
  En `e2e/protocolosIC.spec.ts` se revisa también la descripción accesible de los cuatro sitios del mapa.
- **Piloto de observación** (`docs/PILOTO.md`). En `e2e/piloto.spec.ts` se carga la ficha local sin red y se verifica con teclado
  el consentimiento, la omisión, la coherencia del registro, su descarga y su descarte. Es una prueba técnica sin participantes.
- **Lo esperado en cada zona** (`e2e/peorEspacio.spec.ts`, decisión 66) es un banco, no una guarda: recorre las 12 zonas de los siete pacientes
  y compara su peor espacio y su centro con `expected`. Lee una respiración entera en 36 sitios de cada zona y tarda unos 2 min y medio por paciente con la GPU real y no corre en el CI (se salta sin
  `LUS_BANCO=1`): `npx vite build && LUS_BANCO=1 LUS_E2E_GPU=1 npx playwright test e2e/peorEspacio.spec.ts`. **Hay que repetirlo cada vez que
  cambien la imagen, el detector o las lesiones**, y anotarlo en la decisión 66. `LUS_BANCO_CLIPS` cambia los clips por sitio y `LUS_BANCO_OUT`,
  la carpeta de los datos.

## Invariantes previstas

Las de la guía (§18) que aún no tienen módulo (líneas B, modo M, puntaje, ganancia y mapa de grises frente al
estado físico) entran como pruebas cuando llega su módulo; cada una con su mutación.

## Adquisición con navegación 3D (decisión 23)

`src/validation/acquisitionHistory.test.ts` recorre el renderizador con WebGL registrador para comprobar
que cada cuadro conserva pose, contacto efectivo, muestra y maniobra respiratoria. Incluye el frame visible que todavía no
había vencido para el cine, copia independiente de vectores/respiración, vuelta del anillo y sustitución de
escena/GPU. El gesto sin paso fisiológico debe actualizar el plano sin adelantar el reloj.

Las pruebas puras del tórax 3D leen el binario que se publica (`src/validation/thoraxBody.test.ts`; si cambia la parrilla del modelo, fallan hasta
regenerarlo: cómo, en `docs/PROVENANCE.md`): que es el del manifiesto, con sus
licencias, y cabe en su presupuesto (800 KB, 200 000 triángulos); que los once espacios de cada lado están donde los explora la sonda, con
su número, a menos de 4 mm (1 de media) y con su anchura, en las siete líneas; que el pulmón, el hígado y el bazo acaban donde los ve la
sonda; que ningún hueso ni órgano asoma por la piel; que un punto de la piel vuelve a su
(φ, z) a menos de 1 mm; y hasta dónde se llega en el hombro, la axila y la espalda. `thoraxGeometry.test.ts` comprueba que la lente y el
plano dibujados son los de `pointOnLine` y que no se acepta la pose de un cuadro con el marco de otro; `thoraxZones.test.ts`, que lo que se
ve de cada zona es lo que «Medir zona» acepta; `thoraxInput.test.ts` y `thoraxCamera.test.ts`, los gestos y la cámara.
`src/validation/uiInput.test.ts` instala juntos los oyentes reales de la sonda y de los atajos: la
activación nativa de Espacio no debe cancelarse al enfocar un botón. `e2e/adquisicion.spec.ts` verifica
los mandos contextuales, congelado/cine y distribución móvil sobre el build de producción. El recorrido
histórico cambia ganancia, ubicación y maniobra; cambiar profundidad inicia un anillo nuevo por la regla
de persistencia entre escalas polares, y se comprueba como una operación distinta.
`e2e/navegacion3d.spec.ts` recorre los gestos y los mandos: donde se toca o se arrastra, ahí queda el contacto de la sonda en la
pantalla (menos de 3 px), y medir a mitad del viaje a una zona la encuentra ya en ella. También la independencia de la cámara, la sonda quieta con la imagen congelada y la pérdida y
recuperación del contexto 3D sin reiniciar el ecógrafo. `e2e/humanNavigator.spec.ts` mide el presupuesto de cada cuadro, que en reposo no
se dibuja, el teléfono y el cuerpo de reserva.
La inyección de pérdida/restauración y las capturas se realizan con la adquisición pausada, como en
el humo del ecógrafo. Entre ambas operaciones se reanuda con el 3D todavía perdido y se exige que
ese mismo renderizador ecográfico adquiera cuadros nuevos; después de restaurar se comprueba otro
avance. Esta prueba no demuestra la inyección de pérdida bajo carga simultánea de ambos contextos: en
SwiftShader, la evaluación posterior a una captura en vivo agotó el plazo y no se pudo atribuir el
bloqueo a la llamada nativa o al transporte de la evaluación. Se conservan los plazos y umbrales.

El build controla entrada inicial y módulo 3D diferido por separado y también la suma. Estas pruebas
no establecen rendimiento en GPU física ni certifican fidelidad anatómica o visual del modelo.

### Transmisión en las ventanas de F-T34 (decisión 145)

En las dos adquisiciones de F-T34, `transmission` conserva todas las líneas elegibles y la resolución axial de A.
`single` mide un rayo, `aperture` la apertura con sus ponderaciones y `coupled` aplica a esta última el factor de
contacto de la línea al formar el campo. Se leen las amplitudes de la misma adquisición. El valor nulo indica que
no se pudo formar el cociente de potencias. Las categorías de `path` pueden coincidir. `clear` cuenta líneas con
contacto positivo sin hueso, gas previo ni pleura anterior registrados. Es un control del trayecto central.
Las líneas vecinas pueden contribuir al campo. El acoplamiento procede de la textura del cuadro, cuya
discretización angular difiere de la empleada al trazar el centro del haz.

Como control aritmético, aplicar una pérdida de 0,3005 dB por mm y sustituir el segmento de 1 mm del espejo
por una pérdida de 0,5 dB. Con dos bandas idénticas separadas 30 mm, el contraste es
29 × 0,3005 + 0,5 = 9,2145 dB. Compensar 0,25 dB por mm deja 1,7145 dB. Son entradas sintéticas del ensayo.
El criterio de aceptación de la envolvente sigue en 3 dB en cada una de las cuatro vistas.

### Recepción lateral en F-T34 (decisión 153)

En el mismo cuadro, `receiver.axial` detecta la envolvente de las subbandas tras la convolución axial,
sin mezcla lateral. `receiver.twin` reproduce la recepción completa. En `receiver.confined` se anulan las
fuentes externas a cada banda por separado en una copia del campo complejo, manteniendo los pesos. Las
fuentes se seleccionan respecto al espejo de su propia línea. Una diferencia de contraste puede proceder
de interferencia constructiva o destructiva. No estima la proporción de señal de un órgano. Antes de
comprobar el mínimo de las cuatro ventanas se exige la paridad en dB entre cada banda de la recepción
completa y la adquirida en GPU, además del control positivo hacia la columna.

### Efecto del filtro de tendencia en la pared (decisión 154)

En `wallSampling.window` (decisión 154), el control mide en la rejilla nativa el efecto de ampliar el semiancho
de la media de tendencia hasta el ángulo de 15 columnas reducidas, redondeado a la columna nativa más próxima.
En cada réplica, `filterGrey` es el cambio de σ debido al filtro sobre los mismos píxeles y `remainderGrey` el
cambio restante hasta la σ reducida. Este último incluye remuestreo, redondeo, rejilla y detección. El subconjunto
`interior` exige todos los vecinos dentro de la banda y devuelve `null` si no hay dos
centros comparables. La reconstrucción con el radio original se contrasta con el T1 oficial en cada réplica.

### Comprobación del preajuste C3b-A con la partición reservada (decisión 155)

Después de fijar el preajuste y la versión, ejecutar `LUS_C3BA_CHECK=1 npm run e2e -- calibracion.spec.ts`
sobre su compilación. Guardar los tres adjuntos `comprobacion-<punto>.json`. Solo el candidato DR70 pasa a
`confirmPreset`, con el soporte pleural primario y las tres réplicas simultáneas. El barrido ordinario y la
elección de ajustes siguen separados de esta comprobación. La orden no requiere reabrir los clips originales.

Cada fila incluye el número de réplicas finitas y la censura. `no-reference` indica ausencia de distribución,
`n/a` un valor no disponible y `sparse` menos de la mitad de las réplicas. Las demás posiciones proceden
de `compareToReference`, sobre sujetos. Un valor entre los percentiles de dos sujetos no acredita equivalencia.
No usar estos resultados para elegir otros ajustes sin declarar una nueva exploración.

### Controles de formación de imagen (199 a 204)

En el gemelo de pleura, comparar la incidencia repetida con pérdida única y con proyección omitida por separado. Revisar el gris de la primaria, las dos réplicas y el intervalo entre ambas. Para las B, el control de faldón constante con fases históricas debe recuperar las muestras complejas de la decisión 111. Comprobar también la señal con el nuevo faldón y conservar los umbrales clínicos. Los controles de sección aérea, compresión de láminas y fase de los detritos se complementan con las pruebas de los gemelos y las adquisiciones en GPU.

Las decisiones 205–208 se contrastan en `bLines.test.ts` (derivada por escala, fase, potencia y testigos históricos) y `pneumothorax.test.ts` (gradiente numérico de las membranas y depósito incompleto). Revisar en el mismo instante edema D2, fibrosis D2, SDRA D4 y derrame D4/D6. La reproducibilidad y la concordancia GPU no demuestran equivalencia con un estudio clínico.

### Dirección y soporte del espejo (209–213)

En `mirrorBench.test.ts`, comparar la normal con las tangentes obtenidas por el mapa directo a 0, 16 y 53 mm, bajo compresión. El control de la base izquierda en `e2e/imagen.spec.ts` contrasta el vector GPU con el gemelo en dos apneas. En inspiración profunda se desplaza la sonda 44 mm en dirección caudal y se cambia la angulación craneal de 0,15 a 0,40 rad porque la cortina cubre la ventana de espiración. La lectura se hace sobre la fase adquirida. La cuerda entre vectores unitarios mide su discrepancia angular en todos los cruces concordantes, aunque haya sombra. Si la cortina o el hueso bloquean el haz, la prueba comprueba que no se cuenten muestras de ese trayecto como tejido virtual despejado. Las muestras virtuales despejadas se separan en 5–25 mm y más de 25 mm hasta el primer hueso, gas o fondo de pantalla. Son clases de tejido del gemelo sobre el rayo de A0. El contraste histórico conserva sus ventanas originales.

La prueba de coste sigue excluyendo warpAt de los bucles. La huella de A2 cambia al recuperar el primer hueso durante la suma del prefijo. El cono sigue leyendo el primer obstáculo de A0. Si el hueso está tras el espejo, el gas ya es anterior. En GPU se verifica la salida vertebral en la muestra que abre el espejo y la transición de la profundidad ósea del prefijo frente a los segmentos del retorno. La prueba de bisección distingue la marcha directa en A0 del retorno en A1 y A2.

### Oblicua izquierda y control del margen caudal (214–217)

Con el adulto de referencia en decúbito supino, en Ajustes seleccione Apnea inspiratoria y a continuación Oblicua izquierda. La maniobra fija la posición y 7 cm de profundidad (225). La prueba detiene el reloj con la mano activa, comprueba el mismo paso y desplazamiento de mano en las dos profundidades, repite ambos cortes a 10 cm y exige que la última fila confirmada del retorno amplio quepa en el nuevo campo y que aumente el número de píxeles virtuales en pantalla. El extremo distal no debe retroceder más de una fila de transmisión y otra de B0 por adquisición. El acceso requiere angulación y puede tener contacto parcial. La posición no cambia la fase respiratoria.

En el banco, el conjunto histórico de líneas despejadas de F-T34 sigue excluyendo cualquier registro de pleura previo. Para la máscara de pulpa, la segunda selección acepta además el margen de registro de A0 cuando no hay lámina, aire interpuesto ni fracción de pulmón suficiente para activar la cortina en B. Se conservan las exclusiones por hueso, gas previo y falta de acoplamiento. La selección no utiliza el gris.

En la mirada central, a igual distancia del impacto de la GPU entre 5 y 25 mm, la muestra directa y la reflejada deben corresponder a pulpa. Los centros de píxel se asignan a esos intervalos de un paso axial. Se exige señal en ambas ramas y una extensión mayor que una o dos líneas aisladas. Se repite 1 mm hacia caudal y se contrasta con la apnea espiratoria. La concordancia de tejido y la presencia de gris no prueban identidad del dispersor ni reconocimiento docente.

Como control adicional (218–219), se exigen etiquetas de pulpa en B0 a ambos lados y respuesta del campo complejo virtual a la retirada selectiva de su retrodispersión. Los pares se cuentan ahora en la malla fina de B0, en intervalos de la máscara inicial. El experimento solo se activa con `verifySpleen`. Se verifica la restauración exacta del campo y la envolvente. No se interpreta el cambio de potencia como fracción de intensidad del gris.
