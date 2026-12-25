# lus-sim — simulador de ecografía pulmonar

Simulador educativo de ecografía pulmonar (LUS) que corre entero en el navegador. La imagen no es un
vídeo ni un atlas de fotogramas: cada cuadro sale de una cadena causal —paciente virtual → anatomía y
fisiología → interacción acústica → señal → procesamiento del ecógrafo → imagen en modo B y M →
observables → puntaje— de modo que las líneas A y B, el deslizamiento, la consolidación o el derrame
**emergen** de la física y no se pintan. El neumotórax y su punto pulmonar aún no están.

> ### Aviso
>
> **No es un dispositivo médico y no debe usarse para decidir nada sobre un paciente real.** Todos los
> pacientes son sintéticos y paramétricos. El repositorio es público: no contiene, ni contendrá, datos
> ni imágenes de personas reales (decisión 5). Las limitaciones conocidas están en
> `docs/LIMITATIONS.md` y el alcance de la ampliación B + M en `docs/MMODE.md`.

Es el tercer simulador de una familia, junto a EchoTwin (ecocardiografía) y VExUS (Doppler venoso), y
nace preparado para unirse a ellos (decisión 1, `docs/UNIFICATION.md`): comparte la pila, las
convenciones y el motor de VExUS, portado con registro de procedencia.

## Estado (v0.1.0, fase 0 cerrada)

La aplicación se llama **LUS LAB**; el repositorio y el paquete, lus-sim. Forma la imagen de cuatro pacientes
ficticios con el motor TypeScript/WebGL2, y se maneja desde un tórax 3D en el que se toca o se arrastra para llevar la sonda
(decisiones 59 y 60). El primero es un adulto sano; los otros consultan por falta de aire (66 años), por tos y dolor al respirar (58) y por
falta de aire al caminar desde hace año y medio (74). El diagnóstico no se dice aquí: lo da la conclusión del examen. Cada caso describe el
pulmón (`src/cases/index.ts`), nunca el número de líneas B ni el puntaje: eso lo mide un detector sobre la imagen que se formó.

El alcance es modo B con una línea M opcional y un transductor convexo. M registra una línea del mismo cuadro a la cadencia del reloj de
simulación (hasta 250 columnas por segundo, decisión 54), no a la de un modo M dedicado. Nada de esto está validado con pacientes ni por
revisión clínica externa. Uso y límites: `docs/MMODE.md`, `docs/REVIEW.md` y `docs/LIMITATIONS.md`.

El cuerpo del tórax 3D es solo presentación: está ajustado a la parrilla del modelo y no modifica la anatomía acústica. Parte de datos
abiertos con licencia CC BY 4.0, modificados (`docs/PROVENANCE.md`): los huesos, de BodyParts3D, © The Database Center for Life Science; los
órganos, del conjunto de datos de TotalSegmentator (Wasserthal y cols.), DOI
[10.5281/zenodo.22688904](https://doi.org/10.5281/zenodo.22688904).

Ya existe:

- el núcleo portado de VExUS: reloj único (`src/core/clock.ts`), azar reproducible por semilla
  (`src/core/random.ts`), unidades y vectores;
- el registro de evidencia de los parámetros (`src/core/evidence.ts`): cada número del modelo declara
  su valor, rango, tipo de evidencia y fuentes;
- (fase 1, paso A) el motor de VExUS en TypeScript con cortes para el tórax: el núcleo del paciente y el
  motor fisiológico (`src/physiology/engine.ts`), la escena del tórax (`src/anatomy/scene.ts`), la sonda con
  su contacto (`src/probe/contact.ts`) y la física de la imagen, con la pleura y sus líneas A
  (`src/ultrasound/pleura.ts`), probados con invariantes físicas (`src/validation/physicsInvariants.test.ts`)
  y con las metas de anatomía medidas (`src/validation/anatomyTargets.test.ts`);
- (fase 1, paso B2a) la formación de imagen en la GPU (`src/ultrasound/renderer.ts`) con la anatomía GLSL del tórax
  (`src/anatomy/gpu/anatomy.glsl.ts`) y el preajuste pulmonar (`src/ultrasound/lungPreset.ts`), probada en la e2e
  (`e2e/imagen.spec.ts`): equivalencia TS ↔ GLSL, moteado de Rayleigh y líneas A a múltiplos de la pleura;
- (fase 1, paso B2b) la aplicación (`src/main.ts`): la imagen a la vista con la sonda libre,
  los mandos del equipo, el HUD y la recuperación de la pérdida del contexto WebGL (`e2e/smoke.spec.ts`);
- (decisiones 23 y 60) el tórax 3D, con transductor, marcador y plano de corte coherentes con el cuadro que se ve, y el cine, con su
  pose y su respiración históricas;
- las líneas B, que abre el agua del pulmón (`src/ultrasound/bLines.ts`, decisiones 51 y 61), y la consolidación, el derrame y la fibrosis
  como estado del paciente (`src/physiology/lungLesions.ts`, decisiones 62 y 63);
- el examen (`src/app/exam.ts`): 12 zonas con grado 0–3 leído sobre la señal (`src/measure/bLines.ts`, `src/measure/lungSolid.ts`,
  decisión 64), una pregunta por caso y la comparación con lo esperado; y, para el docente, la presión de llenado que llena de agua el
  pulmón (`docs/HEART_FAILURE.md`, decisiones 52 y 65);
- vista B + M con selección de línea, teclado, barrido 4/8 s y revisión por el cine; sin mezclar
  posiciones o ajustes diferentes ni reconstruir un registro que no se adquirió (`docs/MMODE.md`);
- las guardas: capas (`src/validation/layers.test.ts`), documentación y bibliografía
  (`src/validation/docs.test.ts`), evidencia (`src/validation/evidence.test.ts`) y procedencia del código
  portado (`src/validation/provenance.test.ts`, `tools/provenance/drift.ts`).

## Principios

La misión y los objetivos que ordenan el trabajo están en `docs/MISSION.md`.

1. **Cuatro fidelidades, cada una con su prueba**: anatómica, física, ecográfica y clínica
   (`docs/GUIDE.md` §2).
2. **Tres estados separados**: el paciente (verdad latente), el estado físico y la señal adquirida.
   Una mala adquisición produce una mala imagen aunque el paciente esté bien definido.
3. **Un solo reloj** para la respiración, el latido, el deslizamiento, el pulso pulmonar y el modo M.
4. **Nada se asigna**: el patrón y el puntaje LUS se calculan sobre la señal, no se eligen.
5. **Ningún número sin evidencia**: documentado, de consenso, derivado o estimado con rango y plan de
   calibración.

## Uso

Elige un paciente, lee su historia y lleva la sonda a cada una de las 12 zonas: arrastrándola sobre el tórax o tocando la zona. **Medir
zona** da el grado de lo que se ve (0–3) y **Concluir** hace la pregunta del caso y compara tu examen con lo esperado.

**M** muestra una línea de la imagen a lo largo del tiempo: arrástrala o toca donde la quieras, y mantén la sonda quieta. **Congelar**
permite recorrer el cine, medir una distancia y guardar la imagen. En **Ajustes** están la postura (también junto al tórax), la respiración, la orientación de la
sonda y los mandos del equipo; dentro, **Docente** cambia la presión de llenado y enseña lo que mide el modelo.

**Distancia** congela la imagen y permite colocar dos extremos con toques o teclado. **Guardar imagen** descarga el cuadro B mostrado (PNG)
y, en **Docente**, **Datos del cuadro congelado (JSON)**, sus metadatos históricos. Cambiar de cuadro o
reanudar borra el calibre; redimensionar conserva su geometría. Uso, contratos y límites en
`docs/REVIEW.md`. Es una distancia manual en la imagen, no una medida clínica validada.

Requiere Node 22 o superior (`.nvmrc`: 24).

```bash
npm install
npm run dev          # servidor de desarrollo en http://localhost:6700
npm test             # pruebas rápidas
npm run test:all     # todas las pruebas (rápidas y lentas)
npm run check        # formato, lint, tipos, pruebas con cobertura, build y presupuesto (lo mismo que CI)
npm run e2e          # extremo a extremo con Playwright (necesita `npx vite build` antes)
npm run provenance   # deriva del código portado respecto de VExUS y EchoTwin
npm run docs:index   # regenera docs/DECISIONS_INDEX.md
npm run fidelity:ref # banco de fidelidad: mide el banco de referencia (fuera del repo) y escribe sus estadísticas
npm run fidelity:compare -- <informes de la e2e>  # la tabla simulador frente a la referencia
npm run fidelity:db -- <informes de la e2e>  # la tabla en dB: el simulador desde su envolvente y el mapa de grises de cada clip
npm run fidelity:geometry -- --out <carpeta fuera del repo>  # propuestas de geometría y hojas de contacto
```

## Documentos

| Documento                | Qué contiene                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| `docs/MISSION.md`        | Misión, objetivos medibles y cómo se prioriza: cada PR declara qué objetivo mueve.            |
| `docs/GUIDE.md`          | Guía de desarrollo: misión, principios, reglas de física y de proceso. Documento rector.      |
| `docs/KNOWLEDGE.md`      | Base de conocimiento: física, anatomía, fisiopatología y clínica con fuentes verificadas.     |
| `docs/REFERENCES.md`     | Bibliografía con claves (`[@clave]` en los documentos, `sources` en el código).               |
| `docs/DECISIONS.md`      | Decisiones de diseño numeradas (índice en `docs/DECISIONS_INDEX.md`).                         |
| `docs/ARCHITECTURE.md`   | Tres estados, capas y reglas de dependencia.                                                  |
| `docs/PROVENANCE.md`     | Código portado de VExUS y EchoTwin: origen, commit y estado.                                  |
| `docs/UNIFICATION.md`    | Cómo se unirá con VExUS y EchoTwin y qué reglas lo hacen barato.                              |
| `docs/HEART_FAILURE.md`  | Insuficiencia cardiaca: de la presión de llenado a las líneas B, y sus protocolos; qué falta. |
| `docs/MMODE.md`          | La línea M: uso, contratos y límites.                                                         |
| `docs/REVIEW.md`         | Calibre manual, guardar la imagen y sus datos.                                                |
| `docs/ROADMAP.md`        | Fases, entregables y criterios de cierre.                                                     |
| `docs/TESTING.md`        | Estrategia de pruebas.                                                                        |
| `docs/LIMITATIONS.md`    | Limitaciones conocidas, con identificador.                                                    |
| `docs/APPROXIMATIONS.md` | Parámetros estimados pendientes de calibración.                                               |
| `docs/GLOSSARY.md`       | Términos clínicos, físicos y del código.                                                      |
| `CONTRIBUTING.md`        | Flujo de trabajo, commits, plantilla de decisión, publicación.                                |
| `CLAUDE.md`              | Guía para agentes.                                                                            |

## Licencia

MIT (`LICENSE`), salvo el cuerpo del tórax 3D (`src/ui/thorax/assets/`), que deriva de datos con licencia CC BY 4.0: su manifiesto,
`torax.json`, lleva las fuentes, la atribución y los cambios. Cualquier otro dato de terceros que se incorpore llevará lo mismo en un
archivo propio.
