# LUS LAB — simulador de ecografía pulmonar

LUS LAB (el repositorio y el paquete se llaman lus-sim) es un simulador educativo de ecografía pulmonar que corre entero en el navegador. La
imagen no es un vídeo ni un atlas: cada cuadro se calcula a partir de un paciente virtual, su tórax y la física del ultrasonido. Las líneas A y B, el
deslizamiento, la consolidación y el derrame **salen** de ese cálculo; nadie los pinta.

> ### Aviso
>
> **No es un dispositivo médico y no debe usarse para decidir nada sobre un paciente real.** Todos los
> pacientes son sintéticos y paramétricos. El repositorio es público: no contiene, ni contendrá, datos
> ni imágenes de personas reales (decisión 5). Lo que se sabe que no es fiel está en
> `docs/LIMITATIONS.md`.

Es el tercer simulador de una familia, junto a EchoTwin (ecocardiografía) y VExUS (Doppler venoso), y nace preparado para unirse a ellos
(`docs/UNIFICATION.md`): comparte la pila, las convenciones y el motor de VExUS, y lleva el corazón de EchoTwin.

## Estado (v0.1.0; lo demás, sin publicar)

La versión 0.1.0 son los cimientos, sin imagen. Lo que sigue ya está en el código, todavía sin versión: «Sin publicar» en `CHANGELOG.md`.

**Qué hay**

- **Siete pacientes ficticios** (`src/cases/index.ts`): un adulto sano, uno de 66 años con disnea progresiva, uno de 58 con tos y dolor pleurítico, uno de 74
  con disnea de esfuerzo, uno de 23 con dolor torácico súbito, una de 47 con fiebre persistente y una de 52 con sepsis y disnea. El diagnóstico está disponible desde el inicio en Libre y 12 zonas. Cada caso describe el pulmón, nunca el puntaje ni el número de
  líneas B.
- **La imagen** en modo B con una sonda convexa, y una línea M (`src/ultrasound/renderer.ts`). Enseña la pared, las costillas y su sombra, la línea pleural
  que se desliza, las líneas A y B, la consolidación, el derrame simple y el tabicado, el neumotórax con su punto pulmonar, la fibrosis, el diafragma, el hígado, el bazo y el corazón que late.
- **Un tórax 3D** en el que se toca o se arrastra para llevar la sonda (`src/ui/thorax/index.ts`). Es solo presentación: no cambia la imagen.
- **El examen de 12 zonas** (`src/app/exam.ts`): un detector lee la imagen y da un grado de 0 a 3 (`src/measure/bLines.ts`, `src/measure/lungSolid.ts`), y la
  conclusión lo compara con lo esperado.
- **El protocolo BLUE** (`src/lus/blue.ts`): seis puntos sobre el tórax y un árbol de decisión que se ilumina con lo que se mide.
- **Los mandos del docente**: la presión de llenado y el agua del pulmón, con los protocolos de insuficiencia cardiaca (`docs/HEART_FAILURE.md`).

**Qué falta**

- Las venas de las piernas del BLUE, y pacientes con embolia o intubación selectiva.
- La validación: nada de esto se ha probado con pacientes ni lo ha revisado un clínico externo. El brillo y la textura se ajustaron con unos pocos
  clips y el juicio de un médico.
- Velocidad sin tarjeta gráfica: la imagen sale, pero va lenta y el corazón queda quieto.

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

Desde **Ayuda → Referencias y DOI** se abre una pestaña de lectura independiente. Cada método tiene un enlace compartible, por ejemplo `/referencias.html#blue`. Para continuar el caso, vuelve a la pestaña del simulador.

1. **Elige un paciente** y lee su historia.
2. En **Libre**, consulta todos los signos vitales en **Historia → Exploración**. Mueve la sonda o elige uno de seis accesos anteriores, laterales y posteriores. Son atajos sobre el mapa completo. **Capas → Todos los rótulos** muestra también las zonas sin medir. No constituyen un protocolo de descarte. En la barra de 2D, **Inmersivo** (I) amplía la ecografía. Arrastra en la imagen, mide o congela. Pulsa **Salir** (Esc) para recuperar el mapa y el diagnóstico.
3. **Medir zona** da el grado de lo que se ve, de 0 a 3. Si no puede leerlo, dice qué hacer. En Libre, el grado corresponde al espacio medido. Pulsa **Grado** para consultar la interpretación y las fuentes con DOI en otra pestaña. En la lectura de líneas B, **Método** explica el recuento sin ocultar el hallazgo.
4. **Diagnóstico** permite consultar el caso resuelto antes de medir. **12 zonas** abre la cuadrícula completa. Para responder a la pregunta antes de ver la explicación, selecciona **Examen**, mide una zona y pulsa **Concluir**.

**Protocolo BLUE** te lleva por sus seis puntos y enseña, al lado, qué rama del árbol sigue tu paciente.

**M** muestra una línea de la imagen a lo largo del tiempo: arrástrala o toca donde la quieras, y mantén la sonda quieta (`docs/MMODE.md`).
**Congelar** permite recorrer el cine, medir una distancia y guardar la imagen (`docs/REVIEW.md`). En **Ajustes** están la postura, la respiración, la
orientación de la sonda y los mandos del equipo; dentro, **Docente** cambia la presión de llenado y enseña lo que mide el modelo.

## Instalar y probar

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
| `docs/PILOTO.md`         | Protocolo de observación y registro local de las tareas en equipos físicos.                   |
| `docs/LIMITATIONS.md`    | Limitaciones conocidas, con identificador.                                                    |
| `docs/APPROXIMATIONS.md` | Parámetros estimados pendientes de calibración.                                               |
| `docs/GLOSSARY.md`       | Términos clínicos, físicos y del código.                                                      |
| `CONTRIBUTING.md`        | Flujo de trabajo, commits, plantilla de decisión, publicación.                                |
| `CLAUDE.md`              | Guía para agentes.                                                                            |

## Licencia y atribuciones

El código es MIT (`LICENSE`). El cuerpo del tórax 3D (`src/ui/thorax/assets/`) deriva de datos abiertos con licencia
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), modificados:

- **Costillas, cartílagos, esternón y vértebras torácicas**: [BodyParts3D](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/), © The Database Center
  for Life Science.
- **Pulmones, corazón, hígado, bazo y vértebras lumbares**: caso s0028 del conjunto de datos de TotalSegmentator, Jakob Wasserthal y cols., University
  Hospital Basel, DOI [10.5281/zenodo.22688904](https://doi.org/10.5281/zenodo.22688904).

La piel, las clavículas, las escápulas y los húmeros son propios. Los cambios están en `docs/PROVENANCE.md`, en el manifiesto que acompaña al
cuerpo (`src/ui/thorax/assets/torax.json`) y, en la aplicación, en el menú «Capas». Cualquier otro dato de terceros que se incorpore llevará lo mismo.
