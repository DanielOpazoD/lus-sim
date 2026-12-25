# Arquitectura

## Tres estados (guía §3, decisión 6)

| Capa                    | Módulos (actuales y previstos) | Qué contiene                                                                                                                                                                                                                                                                                                     |
| ----------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Estado del paciente** | `physiology/`                  | La verdad latente: respiración (patrón, frecuencia, volumen corriente, ventilación espontánea o mecánica, PEEP), ritmo cardíaco, estado regional del pulmón (aireación, agua intersticial, llenado alveolar), espacio pleural (aire, líquido, adherencias), pared torácica y hábito. No contiene ningún puntaje. |
| **Estado físico**       | `physiology/`, `anatomy/`      | La geometría del tórax y del pulmón en el instante del reloj: superficie pleural, campo de deslizamiento, borde de un neumotórax, líquido, y las propiedades acústicas de cada punto.                                                                                                                            |
| **Señal adquirida**     | `probe/`, `ultrasound/`        | Lo que la sonda, el haz, la transmisión, el foco, la ganancia, los armónicos, la composición y la presentación producen. Puede ser incorrecta con un paciente perfectamente definido.                                                                                                                            |
| **Observables**         | `measure/` y `lus/`            | Lo medido sobre la señal adquirida (líneas B, confluencia, consolidación, deslizamiento en modo M) y las reglas clínicas puras que lo convierten en puntaje y perfil.                                                                                                                                            |

La medición sobre la señal adquirida y la verdad latente comparten las reglas clínicas de `lus/` pero
nunca se mezclan: el modo docente muestra ambas.

## Reglas de dependencia

Matriz completa en `src/validation/layers.test.ts` (`ALLOWED`); cualquier import fuera de ella falla la
suite, incluidos los dinámicos y los de efecto lateral. Las capas compartidas con VExUS tienen sus mismas
reglas (decisión 1).

```
core ← physiology ← anatomy ← probe ← ultrasound ← measure
             ↑  ↖ cases                              ↙
            lus (reglas clínicas puras) ←───────────
app (orquesta todo el motor) ← ui (vistas) ← main
```

`lus` ocupa el lugar de `vexus` y `measure` el de `doppler` en VExUS: la medición lee la imagen y aplica
las reglas puras; las reglas nunca ven la imagen.

## Carpetas

| Carpeta               | Estado   | Contenido                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/core/`           | fase 0   | Reloj único (`src/core/clock.ts`), azar por semilla (`src/core/random.ts`), unidades, vectores, registro de evidencia (`src/core/evidence.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/validation/`     | fase 0   | Pruebas y registros que usan las pruebas: capas, documentación, evidencia, procedencia, limitaciones (`src/validation/limitations.ts`); desde el paso A, las del motor, sus gemelos (`src/validation/support/`) y las invariantes físicas (`src/validation/physicsInvariants.test.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/main.ts`         | paso B2b | Raíz de composición: la sesión, la barra del equipo, el selector de pacientes, los cajones diferidos (examen, ajustes, docente), la entrada de la sonda, los atajos, la pérdida de GPU, el HUD y el bucle con su presupuesto de errores (decisión 13); con `?e2e`, los ganchos de prueba (`window.__lusTest`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/physiology/`     | paso A   | Núcleo del paciente (`src/physiology/patientState.ts`), ritmo, modelo respiratorio y motor con el reloj único (`src/physiology/engine.ts`), portados de VExUS (decisión 10). Desde la decisión 51, la aireación subpleural por región (`src/physiology/lungAeration.ts`), de la que salen las trampas de las líneas B (`src/anatomy/organs/subpleural.ts`) y su reirradiación (`src/ultrasound/bLines.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/anatomy/`        | paso A   | Tejidos, caras de interfaz, primitivas, compresión de la sonda, deformación respiratoria, módulos de órgano (pared, cortina pulmonar y, desde el paso C1, la parrilla costal del adulto promedio, `src/anatomy/organs/ribcage.ts`, con las líneas del tórax en `src/anatomy/thoraxLines.ts`; desde el C2, la pared torácica por región, `src/anatomy/organs/chestWall.ts`; desde el C3, los bordes del pulmón y el corazón, `src/anatomy/organs/lungBorder.ts` y `src/anatomy/organs/heart.ts`; desde la decisión 27, la cúpula pleural, `src/anatomy/organs/lungApex.ts`, y la clavícula, en la parrilla) con sus gemelos GLSL y la escena del tórax (`src/anatomy/scene.ts`) con su consulta en el mundo; desde el paso B2a, la anatomía GLSL que ensambla los gemelos en el orden de clasificación de VExUS (`src/anatomy/gpu/anatomy.glsl.ts`) y su esquema de uniforms (`src/anatomy/gpu/sceneUniforms.ts`).            |
| `src/probe/`          | paso A   | Sonda convexa de 6 grados de libertad con la pose por omisión en el punto BLUE superior (`src/probe/probe.ts`), contacto y compresión (`src/probe/contact.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/ultrasound/`     | paso A   | Física de la imagen en TypeScript: haz, receptor, moteado anclado, eco de interfaz, textura de la pared, pleura con la serie de reverberaciones y el deslizamiento (`src/ultrasound/pleura.ts`), miradas dirigidas, transmisión, apertura, composición, sector y perfil del transductor; desde el paso B1, la armónica tisular (`src/ultrasound/harmonic.ts`) y los ecos parásitos (`src/ultrasound/clutter.ts`). Desde el paso B2a, el renderizador WebGL2 (`src/ultrasound/renderer.ts`) con el grafo de pasadas como datos (`src/ultrasound/passGraph.ts`), sus programas (`src/ultrasound/shaders/passes.glsl.ts`), el cine y el modo M, y el preajuste pulmonar (`src/ultrasound/lungPreset.ts`).                                                                                                                                                                                                                       |
| `src/measure/`        | ciclo 3a | Desde la decisión 21, el banco de fidelidad (`src/measure/fidelity/metrics.ts`): métricas de imagen puras sobre cuadros de gris (sector, pleura, sombras costales, líneas A, niveles sin suelo y con él, censura de lo recortado y pila; `src/measure/fidelity/sector.ts`, `src/measure/fidelity/structures.ts`) y la comparación con los estratos de referencia (`src/measure/fidelity/compare.ts`); desde la decisión 31, el mapa de grises de un clip estimado desde su moteado (`src/measure/fidelity/speckleMap.ts`), las mismas para la pantalla del simulador y para los clips reales. Desde la decisión 51, el detector de líneas B sobre el nivel mostrado (`src/measure/bLines.ts`: discretas, confluentes y la regla %/10). Más adelante, modo M, consolidación y control de calidad de la adquisición.                                                                                                           |
| `src/lus/`            | fase 4   | Zonas, puntaje LUS, perfiles BLUE, a partir de observables. Desde la decisión 52, los protocolos de insuficiencia cardiaca como datos y sus reglas puras (`src/lus/protocols.ts`: 28 sitios, 8 zonas en puntaje y conteo, 6, 4 de Platz y 4 de estrés).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/cases/`          | fase 4   | Pacientes virtuales parametrizados. Desde la decisión 58: la lista del selector (`src/cases/catalog.ts`, en la entrada) y, en un chunk diferido, la causa y la ficha de cada uno (`src/cases/index.ts`). Importa `core` (la evidencia de sus números) y `physiology`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/app/`, `src/ui/` | paso B2  | Desde el paso B2a, el simulador (`src/app/simulator.ts`), el equipo por comandos (`src/app/equipment.ts`), los puntos de partida y lo que usa la e2e (equivalencia, moteado, ganchos); desde el B2b, la sesión (`src/app/session.ts`), el estado de la UI y la interfaz mínima del modo B (`src/ui/`: entrada de la sonda, HUD, atajos, cine al congelar). La decisión 59 rehízo la interfaz: ver «Interfaz».                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `tools/`              | fase 0   | Índice de decisiones (`tools/docs/decisions-index.ts`), presupuesto de bundle, notas de release, deriva del código portado (`tools/provenance/drift.ts`); desde el paso B2a, el minificador y el renombrado del GLSL en el build (`tools/build/glslMinify.ts`), con la compactación de los espacios desde la decisión 14 (`tools/build/glslCompact.ts`). Desde la decisión 21, el banco de fidelidad del lado de la referencia (`tools/fidelity/reference.ts`, `npm run fidelity:ref`: la geometría fijada en el manifiesto, las compuertas y los estratos entre clips y entre sujetos), su tabla frente al simulador (`tools/fidelity/compare.ts`) y las propuestas de geometría con sus hojas de contacto para revisarlas, que se escriben fuera del repositorio (`tools/fidelity/geometry.ts`, `npm run fidelity:geometry`) y, desde la decisión 31, la tabla en dB (`tools/fidelity/dbTable.ts`, `npm run fidelity:db`). |

La fase 1 puebla las capas del motor en tres pasos (decisión 10): A, la física en TypeScript de las
capas `physiology`, `anatomy`, `probe` y `ultrasound`, sin cambiar la matriz de dependencias; B, en dos: B1
vuelve a fijar el origen (decisión 11) y B2 trae la GPU y la app; C, la anatomía del tórax con las dimensiones
de la base. La fisiología solo le pasa a la escena el
instante (`SceneInstant`: el descenso del diafragma); la anatomía no conoce la sonda (la compresión es un dato
plano que calcula `probe`); la imagen lee la anatomía y la sonda, nunca al revés.

## Frontera con VExUS y EchoTwin

Lo portado conserva su ruta de origen y su fila en `docs/PROVENANCE.md`. Lo propio de lus-sim vive en
archivos nuevos (módulos de órgano del pulmón, física subpleural, `measure/`, `lus/`), de modo que al
unir los proyectos se reconcilia lo portado y se trae lo propio sin separarlo de nada
(`docs/UNIFICATION.md`).

## Adquisición con navegación 3D (decisión 23)

`src/ui/thorax/` presenta la escena mediante Three.js, cargado después de la primera imagen. Lee la misma
anatomía y `Simulator.displayedAcquisition` que corresponde al frame mostrado; los gestos llaman al camino
común de pose de `src/main.ts`, que cancela la animación y respeta congelación. No hay un segundo paciente,
reloj ni generador de imagen en el navegador. La conversión de coordenadas se mantiene en su frontera de UI.

`AcquisitionState` (`src/ultrasound/cine.ts`) contiene pose, marco efectivo y muestra fisiológica. El renderizador
conserva la última adquisición y copia los metadatos al guardar el cuadro en el anillo. El cine recupera
imagen y metadatos del mismo registro. Un gesto actualiza contacto y marco aunque todavía no corresponda
avanzar el reloj fisiológico. Los ajustes visibles utilizan los valores históricos mientras se revisa cine.

La barra y los ajustes usan el mismo controlador del equipo. El núcleo mantiene las fronteras
de capas existentes; Three.js solo se importa desde la UI. El HUD conserva sus nodos y el tamaño del sector
sigue un ResizeObserver; las mediciones de FPS utilizan tiempo real, separado del intervalo limitado del motor.

### Interfaz (decisión 59)

Un carril (paciente, signos vitales, tórax, examen), la imagen y una barra. En la entrada van lo que se ve al abrir: la barra
(`src/ui/imageControls.ts`), el selector (`src/ui/patientPicker.ts`), la ayuda y el soporte de los cajones (`src/ui/sheet.ts`). Se
piden tras la primera imagen el tórax y el examen (`src/ui/examRail.ts`, con la conclusión, `src/ui/conclusion.ts`, y la tarjeta de
la lectura, `src/ui/readingCard.ts`), y al abrirlos los ajustes (`src/ui/settings.ts`) y los mandos del docente
(`src/ui/heartFailurePanel.ts`).

- Hay un cajón abierto cada vez; el foco vuelve a quien lo abrió. Solo es modal cuando tapa la imagen (en vertical, la historia, la
  conclusión y la ayuda): entonces lo de detrás queda inerte y las teclas no llegan a la sonda ni al cine. En los demás casos queda
  inerte solo lo que el cajón tapa. De quién es cada tecla lo decide `keyTaken` (`src/ui/keyboardShortcuts.ts`), para la sonda, los
  atajos y el cine.
- Cada tarjeta del examen lleva la condición con la que es cierta y se retira cuando deja de cumplirse. Sin imagen que medir (GPU
  perdida, sonda al aire) no se llama al motor: daría un 0.
- El examen no guarda estado propio: pinta el de `Exam` (`src/app/exam.ts`) y el de `ZoneGuide` (`src/app/zoneGuide.ts`), que comparte con el tórax.
- La disposición es solo de la hoja de estilos: una para horizontal, otra para vertical, y las variantes de teléfono y tableta. Los
  módulos no miden la ventana, salvo las pistas, que se anclan a lo que explican, y los cajones, para saber qué tapan.

### Presentación humana: el tórax 3D

`src/ui/thorax/index.ts` orquesta y no calcula: lee `Simulator.displayedAcquisition`, propone poses por el camino común y decide cuándo
redibujar. Lo demás son módulos con una tarea cada uno:

- `src/ui/thorax/asset.ts` trae el cuerpo realista (`src/ui/thorax/assets/`), un binario propio que se pide después de la primera imagen;
  si falla, `src/ui/thorax/mannequin.ts` pone un cuerpo simple y se dice. Lo genera `tools/thorax/build.ts` a partir de datos que no están
  en el repositorio (`docs/PROVENANCE.md`).
- `src/ui/thorax/surface.ts` es el registro entre la piel que se ve y la del modelo. La sonda vive en (φ, z) sobre la elipse del modelo; la
  piel realista es esa elipse más una altura por la normal (una tabla del propio binario), y los huesos ya están deformados para caer en su
  (φ, z). Nada más se traduce, y nada de esto llega a la imagen. También dice hasta dónde dejan llegar el hombro, el brazo y la postura.
- `src/ui/thorax/stage.ts` tiene la escena, con los materiales (`src/ui/thorax/materials.ts`), las luces (`src/ui/thorax/lights.ts`), la
  sonda (`src/ui/thorax/convexProbe.ts`, sobre el marco efectivo del cuadro) y la cámara, cuyos movimientos decide
  `src/ui/thorax/camera.ts`.
- `src/ui/thorax/zones.ts` hornea las zonas del protocolo en una textura de (φ, z), con el mismo criterio que «Medir»
  (`src/app/probeLocation.ts`), y coloca sus rótulos.
- `src/ui/thorax/input.ts` reconoce los gestos sin saber qué hacen; `src/ui/thorax/controls.ts` y `src/ui/thorax/dial.ts` son los mandos,
  sin estado propio.

`sync()` se llama desde el bucle de la aplicación: con la sonda y la cámara quietas no se dibuja nada. Orbitar o arrastrar no rehace
geometría, salvo el cable. El contexto WebGL es propio; si se pierde, la imagen ecográfica sigue y el modelo se recupera solo. Presupuesto
de un cuadro (lo mide `e2e/humanNavigator.spec.ts`): 450 000 triángulos y 18 llamadas con la ventana abierta, incluidas las pasadas de
sombra y de profundidad, 400 000 y 18 en «Transparente», y 110 000 y 9 con la piel cerrada (se dibuja dos veces: su profundidad primero).
