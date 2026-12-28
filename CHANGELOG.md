# Historial de cambios

Formato de [Keep a Changelog](https://keepachangelog.com/es/1.1.0/); versiones semánticas. Los detalles
de cada decisión están en `docs/DECISIONS.md` (número entre paréntesis).

## [Sin publicar]

La versión 0.1.0 no tenía imagen. Todo lo que se ve en LUS LAB es de aquí.

### Añadido

#### Pacientes y examen

- Siete pacientes: un adulto sano, uno de 66 años con disnea progresiva, uno de 58 con tos y dolor pleurítico, uno de 74 con disnea de
  esfuerzo (58, 66), uno de 23 con dolor torácico súbito (79), una de 47 con fiebre persistente (80) y una de 52 con sepsis y disnea (83). Cada uno trae su historia, su exploración y sus signos vitales, sin decir el diagnóstico.
- El examen de 12 zonas. «Medir zona» lee la imagen y da el grado de ese espacio, de 0 a 3, con lo que vio: líneas B, pulmón sin aire, líquido o
  pleura irregular (59, 64).
- «Medir» lee una respiración entera, así que ve también lo que solo asoma en un momento, como un derrame pequeño detrás del pulmón (82).
- Cuando no puede leer no pone un 0: dice por qué y qué hacer (59, 64).
- El protocolo BLUE: seis puntos sobre el tórax y, al lado de la imagen, el árbol de decisión, que se ilumina con lo que mides. Un botón lleva
  siempre al paso que sigue, y al final dice la causa y con qué cautela tomarla (81). Distingue el perfil B′, líneas B con la pleura quieta (83), y
  busca el punto pulmonar en los dos lados (84).
- Donde hay aire delante del pulmón la zona queda «–», sin grado: un 0 diría que está sano. En lo alto de la axila y de la espalda, donde el pulmón
  sano casi no se desliza, dice que no se sabe (79).
- La conclusión: la pregunta del caso, el diagnóstico, lo que lo sostiene y lo medido frente a lo esperado en cada zona (59).
- Lo esperado es el peor espacio de cada zona. Si mediste bien uno más leve, dice «busca más», no «revisa» (66).
- Si aciertas sin haber medido lo que sostiene el diagnóstico, dice «Correcto, con hallazgos insuficientes para afirmarlo» y qué falta ver (59).
- La postura cambia la imagen del paciente congestionado: al acostarlo aparecen más líneas B en minutos (65).
- Los mandos del docente: la presión de llenado, el agua del pulmón, el derrame de cada lado y los protocolos de insuficiencia cardiaca (52, 59, 65).
- Tres pistas en la primera visita y una ayuda con los gestos, las teclas y los grados (59).

#### Lo que se ve

- La imagen en modo B del tórax, calculada en cada cuadro: pared, costillas con su sombra, línea pleural que se desliza y líneas A (12, 13, 15, 20).
- Con la convexa, la línea pleural sana mide cerca de 2 mm en pantalla y sigue fina y regular en el edema cardiogénico. En el SDRA se engrosa por tramos, menos que en la fibrosis (105).
- El modo M a la cadencia del reloj, hasta 250 columnas por segundo, con la orilla del mar y el código de barras (54).
- Las líneas B, que salen del agua del pulmón: nacen en la pleura, llegan al fondo y borran las líneas A (51, 61).
- Entre las líneas B septales y la confluencia aparece el patrón en vidrio deslustrado (B3), con 5–10 líneas finas separadas unos 3 mm (104).
- La consolidación, con el signo del desgarro en su borde y un broncograma aéreo ramificado y dinámico (62, 70, 86).
- El derrame pleural: busca la parte baja según la postura y se adelgaza al inspirar. Si es grande, el pulmón de dentro se queda sin aire (62, 63).
- El neumotórax: la pleura quieta, solo líneas A y el punto pulmonar, que se mueve con la respiración. Está delante si el paciente está acostado y
  arriba si está sentado (79).
- Las adherencias pleurales inflamatorias: deslizamiento abolido, con líneas B fijas (83).
- El derrame complejo, con tabiques de fibrina que cambian al girar la sonda y ecos finos (80).
- La fibrosis: línea pleural irregular y fragmentada, áreas respetadas y líneas B que no cambian con la postura (62, 70, 86).
- El corazón de EchoTwin, que late en las ventanas de la izquierda y mueve el pulmón de al lado (32, 49, 53). Sin tarjeta gráfica queda quieto.
- El hígado y el bazo bajo el diafragma, el estómago, los riñones y sus vasos (37, 43, 46, 68).
- El vértice del pulmón desde la fosa supraclavicular, con los vasos subclavios (27, 48, 50).

#### El tórax 3D

- Un cuerpo realista con huesos y órganos. Se toca o se arrastra para llevar la sonda, y se arrastra fuera para girarlo (23, 60).
- La piel se puede abrir alrededor de la sonda o hacer transparente. Las fuentes y sus licencias están en el menú «Capas» (60).
- Las zonas del protocolo sobre la piel, con su grado al medirlas (57).
- Debajo, dónde está la sonda: la zona, el espacio intercostal, la línea y la postura, y cómo es la ventana (57, 60).
- La espalda entera con el paciente sentado (29, 33).

#### Revisar la imagen

- Congelar, recorrer el cine a la velocidad de la adquisición, medir una distancia y guardar la imagen (13, 23, 59).

### Cambiado

#### La interfaz

- La aplicación se llama LUS LAB y estrena interfaz: el paciente, el tórax y las zonas a un lado; la imagen, en todo lo demás; y una barra con la
  profundidad y la ganancia (59).
- En el teléfono caben a la vez la imagen, el tórax, las zonas y los botones (59).
- Tocar una zona lleva allí la sonda y, si es de la espalda, sienta al paciente. Tras medir, la zona siguiente solo se marca (57, 59).
- Las historias, los hallazgos, las explicaciones y los avisos usan terminología médica (85).
- La línea del modo M se arrastra sobre la imagen o se coloca con un toque (59).
- «Medir distancia» se llama «Distancia» y congela sola (59).

#### La imagen

- En las bases, los tabiques curvos de fibrina delimitan lóculos desiguales, el bazo muestra grano más fino y afluentes venosos en el hilio y la cortical vertebral proyecta sombra cuando el haz la alcanza a través del líquido (113–115).
- Para dar grado 3, el medidor exige ecotextura tisular entre los ecos. Así evita confundir los tabiques de fibrina del derrame con una consolidación (113).
- El medidor busca tejido continuo detrás del derrame tabicado para reconocer como grado 3 la atelectasia compresiva, incluso sin broncograma visible cuando la rodea líquido (116).
- Sale también en un navegador sin tarjeta gráfica, aunque más despacio (74). Allí los botones y los cajones contestan aunque la imagen tarde (75).
- Es menos brillante. Los ecos fuertes se comprimen en lugar de quemarse; las sombras de las costillas y el líquido siguen negros, y el hígado y el bazo,
  en gris oscuro (67, 72).
- El grano del hígado y de la pared es más suave y ya no dibuja una red de contornos negros. Las líneas B dejan de parecer escaleras (78).
- Bajo el pulmón sano hay una neblina tenue que se apaga con la profundidad, no un negro plano (67).
- La pared del tórax tiene planos que ondulan y músculo con estrías. La línea pleural y las líneas A varían a lo largo (69).
- Las líneas B discretas conservan mejor el brillo hasta el fondo con la compensación del preajuste y siguen titilando al respirar (70, 108).
- En la fibrosis, las líneas B pierden intensidad y nitidez a distintas profundidades. En el edema conservan su persistencia (111).
- En el pulmón aireado se distingue mejor la segunda línea A, más tenue que la primera (109).
- El deslizamiento disminuye en las regiones afectadas por fibrosis o SDRA y sigue abolido en las adherencias (110).
- En el SDRA alternan áreas respetadas con líneas A y áreas con líneas B densas, a veces en la misma ventana. Se distinguen pequeños focos de consolidación subpleural anterior (112).
- El borde del pulmón tapa y destapa el hígado y el bazo al respirar, sin cuñas negras ni saltos (68).
- El diafragma se ve como una línea curva, también con derrame y en la neumonía (68, 73).
- Junto a la imagen, la barra de grises con el rango dinámico, como en un equipo (86).
- El hígado tiene venas suprahepáticas y porta, con ramas segmentarias en el lóbulo derecho (86); el estómago y el colon, gas con su sombra sucia (68).
- La fibrosis deja tramos sanos dentro de la misma ventana y se distingue mejor de un edema (70, 72).
- El modo M de un pulmón sano muestra la orilla del mar también en las bases, donde el pulmón se desliza más (69, 73).
- El pulmón se desliza también en lo alto de la axila y de la espalda, cada vez menos hasta la clavícula; antes se paraba en seco bastante más
  abajo (94).

#### Las costillas

- Las de delante están más cerca de su altura real: el primer espacio medía 36 mm en la línea medioclavicular y ahora 21,5 (71).
- Junto al esternón se ven las costillas y los cartílagos, que antes no dejaban huella (71).
- El número de cada espacio es el mismo en el tórax 3D y en la imagen (71).

#### La lectura

- «Medir zona» pide enderezar la sonda desde 14° de inclinación, antes 17°, si lo que se ve parece tejido (72).
- La composición y el rango dinámico cambian cómo se ve la imagen, no lo que se mide (64).
- En los protocolos que cuentan líneas B, una consolidación sale «no evaluable», no 0 (64).

### Quitado

- El diálogo de ajustes por secciones, el panel del examen plegable, «Respuesta», «Ficha» y las ventanas de profundidad, ganancia y foco. El foco y
  el rango dinámico están en Ajustes (59).
- El maniquí del tórax 3D y sus filas de botones (60).
- Las tarjetas de los puntos BLUE y de las áreas paravertebrales: la sonda se explora libre sobre el tórax (47).

### Corregido

#### El examen

- En pantallas de menos de 340 px, el detalle de la lectura va a todo el ancho de la tarjeta: con un texto largo («7 líneas B, 17 % de la línea pleural · derrame pleural») la tarjeta tapaba más del 45 % de la imagen.
- «Medir zona» ya no ve una consolidación en un pulmón sano al girar la sonda ni bajo la escápula, ni un derrame junto al esternón (64).
- El gas del colon y el centro del riñón ya no se leen como una consolidación (72, 73).
- En el borde superior de D1 e I1, la base del cuello ya no se lee como consolidación ni sus vasos como derrame (87).
- Una pleura sana que se apaga a trozos ya no se lee como irregular (72).
- El contador de líneas B ya no toma por pleura un eco más hondo ni una fascia de la pared (69, 72).
- Ya no da un 0 si no se ve la pleura, si falta profundidad, si el derrame tapa el pulmón, si solo hay hueso delante o si la sonda no toca la piel (59, 64).
- Medir dos veces el mismo sitio ya no da un grado que no salió en ninguna de las dos (64).
- «Medir zona» vale en toda la zona, no solo cerca de un punto. Fuera de las zonas dice cuál es la más próxima y cuánto falta (56).
- La conclusión coloca cada medida en su zona aunque el docente use otro protocolo (64).
- En las zonas superiores, el aviso de tejido ya no pregunta si es hígado o bazo (64).
- El panel del docente ya no aplica los cortes de congestión, presión y reingreso a una neumonía ni a una fibrosis (59).
- El derrame del paciente congestionado ya no depende del orden en que el docente pulse los botones (65).
- La guía decía que en supino la parte de atrás del pulmón está casi tan aireada como la de delante. En sanos tiene un tercio del gas (65).

#### La imagen y el tórax

- Lo que hay bajo la pleura ya no hierve al respirar: se mueve con el grano de un examen real, y el modo M conserva la orilla del mar (89).
- Las fascias, el músculo y las costillas ya no parecen trazados con regla: su eco se rompe como el de un tejido (89).
- Las líneas B ya no enseñan aristas verticales al fondo de la imagen (89).
- «Medir» ya no puede confundir una fascia brillante con la pleura: la costilla de debajo no se lee como pulmón con aire (89).
- Las líneas B ya no son barras idénticas: unas llegan al fondo con todo su brillo y otras se apagan antes (90).
- La línea pleural tiene tramos más y menos brillantes que se desplazan con el pulmón, y en la fibrosis se ve gruesa, irregular y de borde borroso (90).
- El paciente de hábito asténico tiene la pared del tórax delgada: la pleura queda más superficial (91).
- Las ramas de la porta se ven con su pared ecogénica y se distinguen de las venas suprahepáticas (92).
- Con la sonda a lo largo del espacio intercostal la neblina bajo la pleura ya no sale en arcos finos de lado a lado: es grano, como en los
  cortes longitudinales (93, 95).
- Con aire delante del pulmón y la pared delgada, «Medir» ve la línea pleural entera; antes veía la mitad y a veces no podía decir si se
  deslizaba (95).
- Bajo un derrame o una consolidación, la neblina del pulmón que queda detrás tampoco sale en rayas (96).
- En el derrame complejo los tabiques de fibrina ondean y los ecos finos giran con la respiración y el latido (97).
- La pleura de la fibrosis es gruesa y con relieve en toda la línea, no solo en los tramos rotos (98).
- La pleura anterior del SDRA es irregular; el BLUE pregunta antes por el deslizamiento y el caso sigue enseñando el perfil B′ (99).
- Con el paciente sentado y un derrame grande, el pulmón colapsado se levanta del diafragma y de su base cuelga una lengua que aletea con la respiración y el latido (102).
- Las líneas B dejan de ser idénticas: cada una tiene su anchura y el borde se apaga en vez de cortarse; siguen finas, verticales y contables, como las define el consenso (103).
- El texto del paciente con SDRA describe la línea pleural anterior como irregular, igual que la imagen (103).
- En la neumonía, algunos focos puntiformes de gas residual se desplazan con el parénquima y son más frecuentes hacia el margen profundo (107).
- El broncograma aéreo de la consolidación tiene, además de trazos que se ramifican, focos de aire puntiformes o lenticulares que avanzan con la inspiración (106).
- En el derrame grande el pulmón de la base pierde el aire en una cuña de más de 2 cm, con su broncograma, y no en un casquete fino (101).
- La respiración tranquila ya no es un metrónomo: cada una baja el diafragma entre 12 y 20 mm y dura algo distinto; «Medir» lee la respiración que empieza, dure lo que dure (100).
- El tórax 3D ya no tiene un surco hondo bajo las clavículas: de la clavícula al pectoral la piel baja seguida, como en una persona con los brazos en
  alto. La espalda, el costado y la axila también están menos marcados (76).
- El hombro del tórax 3D ya no es una bola que cuelga sobre la axila: el costado sube seguido hasta el brazo. El cuello y la espalda alta pierden
  los huecos que tenían (77).
- Desaparecen una banda negra bajo las costillas izquierdas que parecía un derrame, y una raya brillante junto al gas del estómago (68, 73).
- El modo M de las zonas laterales ya no sale a franjas verticales (73).
- El navegador dice «sobre la 5.ª costilla» cuando la sonda está encima, y ya no nombra un «12.º espacio» (71).
- Las costillas 11.ª y 12.ª acaban donde deben, y junto a la columna ya no queda una franja de pulmón sin hueso (71).
- Si el navegador pierde la tarjeta gráfica y la recupera, el corazón vuelve a latir. Restablecer al paciente tampoco lo deja quieto (53, 58).
- Si no se descarga el código de las lesiones, se dice y se vuelve a pedir al elegir al paciente. Antes se veía un pulmón sano (62).

#### Los mandos

- Tocar una zona lleva la sonda también si el tórax 3D aún carga o ha fallado (57).
- Una zona tocada con la imagen congelada ya no pasa al paciente siguiente (57).
- «Restablecer paciente» también olvida la insuficiencia cardiaca.
- Las teclas que mueven la sonda (WASD, QE, RF) siguen funcionando después de pulsar un botón.
- Al congelar desde un control de los ajustes, el foco del teclado pasa a «Reanudar» y ya no se pierde (75).
- Si vuelves al paciente de antes mientras se descarga el nuevo, el cambio se anula y no se borra lo medido.
- Dos toques seguidos en la esfera del giro ya no cuentan como uno (60).
- En el teléfono, «Reanudar» ya no queda fuera de la pantalla con el modo M congelado, y el motivo del paciente se lee entero (59).
- La regla de profundidad, los datos del equipo y las letras del mapa de los protocolos se leen bien (59).

### Para quien desarrolla

- La anatomía se construye por capas y se comprueba celda a celda: la sonda ve lo que debe en 134 de las 136 celdas del tórax (26, 71).
- El banco de fidelidad mide la imagen como los clips reales, que no están en el repositorio: `npm run fidelity:ref` y `npm run fidelity:compare` (21, 31).
- El banco del detector mide cuánto acierta «Medir zona» frente a la anatomía del simulador (64); el del peor espacio, lo que da cada paciente (66).
- La pasada que forma el campo de la imagen se parte en tres, y una prueba avisa antes de que un programa crezca demasiado (74).
- Las pruebas del navegador corren en el CI en cinco máquinas con GPU, repartidas según lo que tarda cada una, y ninguna se quitó (75, 88).
- El CI no repite lo que ya aprobó el mismo código: un cambio que solo toca documentos no vuelve a pasar las pruebas del navegador (88).
- Lo portado de VExUS y EchoTwin, con su procedencia archivo a archivo (`docs/PROVENANCE.md`).
- Se probaron tres explicaciones de la neblina bajo la pleura y se descartaron, con sus medidas (34, 38, 41).

## [0.1.0] — 2026-09-26 — fase 0: cimientos

### Añadido

- Fase 0, cimientos: repositorio con la pila y las herramientas de VExUS (2), integración continua
  (`check` y e2e), núcleo portado de VExUS con registro de procedencia y medición de deriva (3),
  registro de evidencia de los parámetros (4), guardas de capas, documentación, bibliografía y
  procedencia, y documentos rectores: guía de desarrollo, base de conocimiento, arquitectura, hoja de
  ruta y plan de unión con VExUS y EchoTwin (1, 5, 6).
- Base de conocimiento (fase 0): física de la imagen pulmonar, anatomía cuantitativa del tórax,
  fisiopatología para el paciente virtual, clínica y banco de imágenes de referencia, con bibliografía
  verificada y deduplicada (`docs/REFERENCES.md`), metas de prueba ordenadas por fase y vacíos de
  conocimiento declarados.
- Clínica al día con textos completos aportados por Daniel: la actualización 2025 del consenso
  internacional (Intensive Care Med 2026), el consenso EACVI de insuficiencia cardiaca (2023), las
  guías de Demi y cols. (2023) y revisiones de neumonía, UCI, urgencias e integración con la
  ecocardiografía; atribuciones a fuentes corregidas donde el texto no las respaldaba.
- Marco anatómico y unidades de VExUS (7); ts2glsl para la física escalar propia (8).
- Guardas de documentación: scripts de npm citados que existen, documentos de tema enlazados desde
  `docs/KNOWLEDGE.md`, citas `[@clave]` que existen y bibliografía sin entradas huérfanas.

- Misión y objetivos medibles (`docs/MISSION.md`) como criterio de prioridad; cada PR declara qué
  objetivo mueve (9).

### Cambiado

- CI: el check `check` que exige la protección de `main` agrega la verificación y la e2e.
