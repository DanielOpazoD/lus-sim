# Limitaciones

Este documento existe para que nadie use el simulador más allá de lo que hace. Cada punto lleva el
identificador que lo declara en `src/validation/limitations.ts` (la suite exige que ambos coincidan).
Cuando una limitación se resuelve, se borra de los dos sitios en el mismo cambio. Las heredadas de VExUS
conservan su identificador (decisiones 10 y 11).

## Estado del proyecto

- **Adquisición normal, alcance docente inicial** (`normal-acquisition-only`, decisión 23): modo B con un adulto
  sintético, navegador torácico 3D y cine con pose y respiración históricas. Con línea M a la cadencia del reloj (decisión 54: hasta 250 columnas/s, no la frecuencia de repetición de pulsos de un ecógrafo) y calibre manual (`docs/MMODE.md`, `docs/REVIEW.md`);
  seis casos con enfermedad (decisiones 58, 66, 79, 80 y 83: edema, neumonía, fibrosis, neumotórax, derrame complicado y SDRA) y sin modo examen ciego. Los puntos de partida (desde la decisión 42, los cuatro de la regla de las manos
  —BLUE superior, BLUE inferior, frénico y PLAPS— y los tres paravertebrales, en los dos hemitórax) se sitúan con las manos del
  avatar promedio: no siguen a las variantes de hábito, sexo o edad, son el sitio donde empezar y no una garantía de obtener la
  ventana correcta, y en qué espacio intercostal caen lo da la parrilla del modelo (ninguna fuente lo mide). Cambiar la profundidad inicia un
  cine nuevo para evitar mezclar persistencia entre escalas polares distintas; no hay revisión continua
  entre profundidades diferentes.
- **Conclusión docente** (`case-evidence-scope`, decisiones 127 y 128). Se comprueba la opción prevista y el conjunto mínimo de
  hallazgos del ejercicio. Una zona de grado 0 no acredita por sí sola líneas A o deslizamiento presente. La distribución bilateral
  de líneas B puede sostener el patrón de más de un caso y no identifica su etiología. Se señalan las discordancias de normalidad
  y de localización del punto pulmonar respecto al guion. No se modelan todas las combinaciones de enfermedades ni se certifica
  competencia diagnóstica. La guía propone un lugar para continuar. El alumno aún debe identificar la ventana y medir.
- **Navegador paramétrico** (`navigator-parametric`, decisión 23): muestra la superficie y referencias que utiliza
  el motor, con las simplificaciones de `thorax-cylindrical-cage`. No es un atlas segmentado ni amplía la cobertura
  posterior permitida por la posición del paciente (decisión 33: sentado, toda la espalda). Desde la decisión 60 lo que se ve es un cuerpo ilustrado, con sus propias
  limitaciones (`thorax-body-illustrative`). La piel funcional conserva la elipse acústica; la que se ve es esa elipse más una altura
  esculpida, y la sonda se apoya en ella. La carcasa y el cable son contexto de interfaz,
  no nuevos transductores ni una simulación mecánica del cable. La lente y el plano se calculan con la
  geometría activa y el marco efectivo de la adquisición. La cuerda activa derivada es 67,10 mm frente
  al ancho nominal de 62 mm: se documenta, no se concilia cambiando la física por estética.
  La validación con participantes y la fluidez en GPU de usuario requieren medición; SwiftShader
  comprueba comportamiento, no rendimiento de un Mac o iPhone.

## Anatomía y fisiología

- **El marco anatómico es levógiro** (`left-handed-anatomy-frame`, decisión 7): x = izquierda del
  paciente, y anterior, z craneal, en mm, con el origen en el centro del tronco a la altura del xifoides.
  Una vista que dibuje la escena en un marco dextrógiro debe espejarla (VExUS lo hace en su navegador 3D);
  la conversión a EchoTwin es deuda de la unión.
- **La parrilla forra un tronco cilíndrico** (`thorax-cylindrical-cage`, decisión 16): el tronco es el cilindro elíptico
  de VExUS a todas las alturas (320 × 210 mm de piel en VExUS; en lus-sim, desde la decisión 28, 320 × 226: la profundidad del
  tórax de ANSUR II en los varones de IMC 18,5–25), así que la parrilla no se estrecha hacia la abertura superior (Gray:
  10 × 5 cm): las costillas 1.ª–3.ª son tan anchas como las bajas, la 1.ª y el 1.er espacio intercostal corren bajo la
  medioclavicular (21,5 mm de espacio desde la decisión 71; en el tórax real, tras la clavícula; el eje de la clavícula del modelo queda ≈ 25
  mm sobre el de la 1.ª costilla en la LMC) y el esternón es
  vertical (Gray: oblicuo hacia delante). Con la pared heredada de 28 mm la caja mide 274 × 166 mm y 350 de alto (Robinson,
  hombres: 303 × 195 × 366); con la pared torácica por región (decisión 17: 12,8 mm al lado), 303 × 182 mm, y con el tronco de
  226 mm y la pared paravertebral de sus fuentes (decisión 28), 303 × 189 (−0,4 DE de Robinson); con las costillas hasta la
  punta de la transversa de la TAC y la espalda alta (decisión 29), 303 × 192. La 1.ª costilla cae lo que la
  real (47,7 mm de su extremo posterior a su unión condrocostal) pero a lo largo de la profundidad del cilindro: 15,0° bajo el
  plano transversal frente a los 31 ± 8,2 de Robinson (la 7.ª, 31,8 frente a 29 ± 7,7).
- **Una sola sección para todas las costillas** (`rib-section-uniform`, decisiones 16 y 71): las 24 comparten la altura (14 mm, medida en
  vertical, el corte longitudinal de la ecografía) y el grosor (4,7 mm), de hueso homogéneo, sin cortical ni esponjosa ni surco costal; la 1.ª
  real es plana y horizontal. El cartílago mide 9 mm de grosor en todas y no se afina hacia el esternón, como dice Gray. Los dos lados son
  iguales: la asimetría de una TC no está. Las uniones con el cartílago de la 1.ª a la 5.ª salen de medidas; las de la 6.ª a la 10.ª, las puntas de los
  cartílagos del reborde y los espacios altos de las axilares son supuestos (`docs/APPROXIMATIONS.md`). La caída de las costillas 10.ª–12.ª hasta su
  punta no baja tras la 9.ª como dice Gray: sigue los espacios laterales de Kim y cols.
- **La pared torácica por región, sobre una piel fija** (`chest-wall-regional-approx`, decisión 17): el grosor de la pared
  y sus capas siguen la base por estación (16 mm en EIC2-LMC, 12,8 en EIC5 LAA/LAM, 18 en la axila alta, 16 infraescapular),
  pero la piel es el cilindro elíptico de VExUS: lo que cambia de grosor mueve la pleura y la parrilla hacia dentro, no la
  piel hacia fuera. La pared baja del EIC5 (Nelson) y la alta de la axila (McLean, 18 mm en el EIC4) no caben en un solo
  espacio intercostal: la transición va del centro del EIC5 a la 4.ª costilla de la LAM y el EIC4 queda a 16,7 mm; la pleura
  se inclina bajo la 5.ª costilla y el signo del murciélago del EIC5 lateral queda a 4,2 mm (el de F-T08 del punto BLUE
  inferior, con un lado a 7,4). Sobre el esternón, piel y grasa presternal sobre el hueso (5,5 mm; 3,6 la delgada), sin el
  pectoral que cubre sus bordes. El contacto de la sonda toma, en cada línea, la pared donde entra en la piel, no la de cada
  profundidad. Detrás, arriba (sobre la 4.ª costilla de la LAM, decisión 29), la espalda con la escápula: 32 mm de la línea
  media a la escapular (Wada, Okçu) y 20 en la infraescapular [SUPUESTO], con la misma transición en altura que la axila
  (del centro del EIC5 a la 4.ª costilla de la LAM), que detrás no tiene fuente; sin los límites
  craneocaudales de la mama (la variante de mujer suma sus 2 mm a toda altura, del esternón a la axilar anterior), con la
  pared junto a la columna de 28 mm por la normal (decisión 28: Folli, piel → costilla en prono, más la costilla; Okçu, el punto
  más fino por dentro de la escápula en la TAC en supino), la misma de la paravertebral a la línea media, en un solo músculo (sin
  trapecio, romboides ni erectores por separado; sus grosores en sanos, NO ENCONTRADO) y el paso a la pared del abdomen en 100 mm bajo el reborde costal [SUPUESTO]. La variante de
  mujer no tiene la sección costal 20–35 % menor ni la caja más pequeña de la base.
- **La pared alta de la espalda sube de golpe y a la altura de la axila** (`chest-wall-height-transition`, decisiones 29 y 33):
  la espalda alta (32 mm junto a la columna, 20 en la infraescapular) pasa a la baja (28 y 16) con la transición en altura de
  las capas altas de la axila, del centro del EIC5 a la 4.ª costilla de la LAM (z 44,5 a 88,5 en el avatar: 44 mm, con un
  `smoothstep`, cuya pendiente máxima es 1,5 veces la media), a la misma z en toda la vuelta. Detrás no tiene fuente: en Wada y
  cols. la pared baja 7 mm de la 5.ª a la 8.ª costilla (27 → 20 mm de piel a costilla junto al borde medial de la escápula),
  unos 70 mm de altura en la paravertebral (≈ 0,1 mm por mm). Con el modelo, 4 mm (32 frente a 28) en 44 mm dan 0,09 de media y
  0,14 en el centro; 7 mm (35, el valor de Wada más el complejo pleural según Okçu) dan 0,16 y 0,24, y la pleura bajo la 7.ª y la
  8.ª costilla de la paravertebral se inclina tanto que F-T08 deja un lado a 8,2 mm de la cresta (meta: 4–6). Por eso la
  espalda alta se queda en 32 y no en 35: lo fija la forma de la transición del modelo, no la anatomía. Una transición propia de
  la espalda, que baje con la parrilla de la 5.ª a la 8.ª costilla, la quitaría. Los 20 mm de la infraescapular ya no los fija
  el banco de fidelidad (decisión 36: con 24, la pleura del PLAPS se sigue en todas sus columnas y F-T08 cumple): son un
  supuesto sin fuente (NO ENCONTRADO).
- **La pared es genérica en sus tejidos** (`wall-generic-layers`): un solo músculo sobre los intercostales (el pectoral, el
  serrato o el dorsal, sin el plano pectoral mayor/menor ni fascias entre ellos) y la banda intercostal como músculo; las
  texturas, retrodispersiones y rugosidades de sus caras son [ESTIMADO] de VExUS. Bajo el reborde costal, la pared de tres
  músculos del abdomen de VExUS.
- **El corazón es el de EchoTwin, con su latido** (`heart-simplified`, decisiones 18, 49, 53 y 71): el del caso normal de
  EchoTwin (`echotwin-tte@c15aec7`, sus cuatro cavidades, paredes, válvulas, raíz aórtica, tronco pulmonar, venas y pericardio),
  con el eje de Engblom, su ápex donde lo pone Gray (5.º EIC, ≈ 8 cm de la línea media, por dentro de la pleura: la língula) y su
  pericardio contra la pleura en la ventana cardiaca (regla de Latham: 5 cm centrado a 47,5 mm de la línea media en el 5.º EIC),
  con un tapón de grasa de hasta ≈ 10,8 mm donde el corazón se aleja de la pared bajo el disco. Lo que falta:
  - **Late en una línea de tiempo por vóxel** (decisión 53): el clasificador de EchoTwin en 16 fases de su latido, con el cambio
    de tejido afinado a 1/256 de latido y cinco cambios por vóxel; en lo que se mueve, el vóxel da lo que el clasificador en
    su centro en el 98,7 % de las fases (medido en 600 vóxeles y 64 fases), y pierde los cambios más cortos que 1/16 de latido
    (la pared que va y vuelve en el llenado rápido). Lo que el corazón deja al latir es grasa (en la telesístole, ≈ 17 mm bajo
    la ventana entre el tapón y el pericardio). El latido es el de referencia (65 lpm) llevado a cada latido del reloj por
    tramos: con otra FC cambia la duración de cada tramo, no la forma. El pulso pulmonar sigue a la cara del elipsoide de la
    decisión 18 (con la curva de volumen del corazón), no a la del corazón; el borde del pulmón y la ventana no se mueven.
  - **El latido sin contracción auricular (FA) es la curva de EchoTwin sin la onda A, no un latido de FA de EchoTwin**
    (decisión 53): la línea de tiempo horneada es la del latido sinusal, así que la pose sale de la de la fase donde se alcanza
    la fracción expulsada, y al empezar la eyección salta de la pose del inicio de la onda A a la de esa fase (la válvula
    aórtica ya abierta, la mitral cerrada): un cuadro por latido; la fracción expulsada y el pulso pulmonar son continuos. Con una
    amplitud auricular entre 0 y 1 la onda A es la entera. Al pasar de sinusal a FA, o al revés, el cambio entra con la R siguiente
    y la fracción expulsada salta ≈ 0,26 una vez.
  - **El pulso pulmonar da un salto único al llegar el chunk del corazón**: hasta entonces sigue la curva de la decisión 32
    (`ventricle.ts`), y al registrar el latido de EchoTwin pasa a la de su volumen del VI; la diferencia entre las dos curvas es
    de hasta 0,60 de la fracción expulsada (a 0,74 s, a 65 lpm). Ocurre una vez por sesión, al cargarse el chunk (después del primer cuadro).
  - **El volumen es mixto mientras se hornea el latido** (decisión 53): el horneado reescribe el volumen capa a capa, y las capas
    que ya tienen su línea de tiempo llevan distancia a la frontera 0 en los vóxeles que se mueven (la frontera se mueve), las
    demás la de telediástole. La imagen lee la fase 0 hasta que el latido entra en la escena, y entonces todas tienen su línea de
    tiempo; durante esos 6–17 s la distancia a la frontera que lee la imagen es la mezcla de las dos.
  - **El volumen del corazón (RGBA16UI, 78 MB) se reserva también sin latido**: con GL por software (SwiftShader), donde el latido
    nunca se hornea, bastarían 19 MB (RG8UI, como en la fase 1), pero las pruebas de la e2e escriben capas con las palabras
    completas (`writeHeartLayers`) y comparten el formato. Si la GPU no tiene memoria para el volumen, el horneado falla y el
    corazón sale de la escena (se informa una vez).
  - **Sin GPU no late**: con GL por software (SwiftShader) el horneado del latido tardaría de 16 a 80 veces el de telediástole (17
    a 48 s en el CI): el corazón queda en telediástole. Con GPU, el latido se hornea en segundo plano (6–17 s con el M4) y
    late cuando termina; hasta entonces, quieto.
  - **No respira**: el elipsoide con su tapón y una esfera que cubre la base (78 mm de radio, rampa de 50 mm [SUPUESTO]) no se
    mueven con el campo respiratorio; el pulmón junto a la base tampoco. La ventana no se achica al inspirar.
  - **La cúpula del diafragma no se ajusta a él**: el pulmón se mete bajo el 31 % de su base (antes de la decisión 71, el 35 %), cuando en el
    cuerpo el centro tendinoso lo toca casi entero.
  - **Y lo corta**: ≈ 70 mL (medidos en la 49, con la cúpula de entonces) de lo que EchoTwin pone bajo el corazón (la cara inferior de los
    ventrículos y la
    cava inferior) quedan bajo el diafragma de lus-sim y son del abdomen; la sangre llega al diafragma en esa cara (en EchoTwin el
    diafragma se ajusta al corazón, su decisión 229).
  - **La ventana es el disco de Latham**: fuera de él la lámina de la cortina (3 mm) gana al corazón, que la cara anterior del
    ventrículo derecho llega a tocar en un anillo de hasta ≈ 4 cm alrededor del disco (≤ 1,7 mm por dentro de la pleura): ahí el
    corazón pierde su capa más anterior bajo la lámina de pulmón.
  - **Sin caras propias**: el pericardio, las válvulas y el endocardio dan su eco por el tejido (los de lus-sim: el pericardio y
    los anillos fibrosos, el ligamento venoso; valvas, cuerdas y paredes de vasos, la pared arterial; no caben tejidos nuevos),
    sin el eco especular de EchoTwin ni la anisotropía de sus fibras; la distancia a la frontera de la sangre no cuenta las
    valvas ni las cuerdas que flotan en ella.
  - **Horneado en vóxeles de 0,7 mm**: la imagen y su gemela TS leen lo que el clasificador de EchoTwin dice en el centro de cada
    vóxel de una rejilla en el marco del corazón (una textura RG8UI 3D de 206 × 198 × 238, ≈ 19 MB), no el clasificador en cada
    muestra: las fronteras tienen escalones de 0,7 mm (por debajo de la PSF del preajuste) y lo más fino que un vóxel se pierde.
    Medido por la revisión, sobre los puntos de cada estructura: las cuerdas tendinosas desaparecen del todo (0 de 287), del
    anillo tricuspídeo queda el 0,7 %, de la válvula mitral el 50 % y de las cúspides aórticas el 62,5 %. La distancia a la
    frontera se guarda en décimas de mm, menos dos semidiagonales del vóxel y con un tope de 2 mm, y no es una cota (la de
    EchoTwin no cuenta las valvas que flotan en la sangre ni los vasos fuera del saco): no se usa como tal, porque dentro de la
    rejilla la pasada B reclasifica toda muestra de elevación. El clasificador entero en cada programa de la imagen llevaba el
    primer dibujo de SwiftShader de 26 a 900 s (A0) y de 47 a 756 s (B).
  - **Llega después del primer cuadro**: va en su propio chunk; colocarlo cuesta ≈ 0,1 s en el hilo y hornearlo, por pasos de
    30 capas tras una valla, ≈ 0,25 s con GPU y ≈ 42 s con SwiftShader; hasta que el volumen está, la ventana no tiene corazón
    ni tapón, y la imagen no se dibuja (la página sigue): con SwiftShader, los cuadros entre los pasos alargaban tanto el
    horneado que en el CI los ganchos de la e2e no llegaban en 120 s. Con GPU la página no lo nota (su tarea más larga, 0,26 s); con SwiftShader aún se para hasta ≈ 13 s de una vez
    (main ≈ 5–6), con la compilación del programa del horneado. Si el horneado falla, el corazón no vuelve hasta recargar. Las pruebas e2e lejos del corazón lo apagan
    (`?e2e=1&corazon=0`) y miran una escena que producción solo tiene unos instantes.
  - Fuera del corazón y de sus vasos, el tórax sobre las cúpulas sigue siendo pulmón: sin el resto del mediastino (timo,
    esófago, aorta descendente, que el corazón sí rodea), ni el tórax de EchoTwin. El elipsoide de la decisión 18 sigue con sus
    dimensiones [SUPUESTO] como envoltura del pulso pulmonar y de la franja.
- **Los bordes del pulmón son una tabla por columna, la misma a los dos lados** (`lung-border-table`, decisión 18): el borde
  en FRC y la reflexión pleural se anclan en la paraesternal, la LMC, la LAM y la paravertebral (Gray) y se interpolan
  entre ellas; sin el receso costomediastínico izquierdo (Choi) ni diferencia entre los dos lados salvo la ventana
  cardiaca. La cúpula baja a la pared en una rampa de 40 mm [SUPUESTO] y su diafragma sigue siendo la lámina de 2,5 mm de
  VExUS; bajo el borde, la ZOA es una lámina de grosor uniforme contra la pared (1,9 mm en FRC, 5 a TLC) con solo su cara
  abdominal (la pleural es la cara interna de la pared), hasta 20 mm bajo la reflexión [SUPUESTO; la longitud de la ZOA es NO
  ENCONTRADO]: A-T15 a TLC depende de él, porque con los 53 mm de la inspiración profunda la cortina solo deja medir la ZOA a los 10 mm
  de su inserción que pide la meta en el EIC 9 de la LAA, y justo (decisiones 22, 28 y 71). La lámina de la
  cortina, 3 mm de pulmón de punta roma, baja lo que el diafragma (la base en supino, decisión 22: 16 mm en respiración
  tranquila y 53 en la profunda), sin pasar de la reflexión (junto a la columna se detiene a 23 mm). El borde anterior se ancla en la línea
  paraesternal (z 3,4) y sigue igual hasta la línea media: junto al borde del esternón, donde
  Gray lo pone en la 6.ª articulación condroesternal, queda ≈ 14 mm más bajo. Hacia arriba, desde la decisión 27, el vértice
  es la cúpula pleural (`apex-cupola-wall`).
- **La cúpula pleural es la pared que se cierra** (`apex-cupola-wall`, decisión 27): sobre la piel fija del tronco cilíndrico,
  la normal acústica distingue techo y ladera (decisión 55), pero su selección usa distancias locales de primer orden;
  permanece la arista entre ambas superficies. Corregir la normal no estrecha el cuello ni valida por sí solo la imagen
  supraclavicular contra ecografía real. En el eje radial la normal no es única y se usa (0,1,0) como respaldo numérico.
  En la geometría,
  por encima de la 1.ª costilla de cada columna las partes blandas del cuello y del hombro engruesan la pared (músculo genérico,
  sin escalenos, esternocleidomastoideo, vasos subclavios ni plexo braquial) y su cara interna, la pleura cervical, se curva hacia
  dentro hasta el techo de la cúpula (25 mm sobre el borde superior del tercio medial de la clavícula, Gray; 5 mm sobre la 1.ª
  costilla fuera de los tercios medial y medio). La forma de la curva (hasta 30 mm hacia dentro, sin esquina sobre la 1.ª
  costilla y con pendiente ≤ 1,5 mm por mm, decisión 44) es [SUPUESTO]. El músculo genérico sobre la cúpula, 23 mm por la fosa
  supraclavicular, cae en lo que suman los escalenos y el esternocleidomastoideo medidos a media altura del cuello (11–14 y
  8–10 mm), pero sin sus fascias, los vasos subclavios ni el plexo braquial (desde la decisión 50, sobre la clavícula, las
  capas del cuello y los vasos subclavios: `supraclavicular-fossa-model`, `subclavian-vessels-short`). Por detrás de la clavícula la pleura queda a
  18–27 mm de la piel en el tercio medial y el medio, por debajo de los ≈ 29 mm que se derivan de Berk y cols. (la piel, la vena
  subclavia y la pleura en el camino de la punción; antes de la decisión 44, 20–35). Como el tronco no se
  estrecha hacia la abertura superior (`thorax-cylindrical-cage`), la cúpula ocupa todo el ancho de la parrilla y no hay dos
  vértices separados por la tráquea (no hay mediastino). Por encima de la cúpula, la sonda ve solo músculo, también en el
  hombro (z ≤ 225 en todo φ desde la decisión 48; antes, 200). En el cuello, junto a la línea media (por delante de las articulaciones esternoclaviculares y
  delante de la columna) no hay pulmón sobre la escotadura yugular, pero más adentro las columnas radiales del vértice convergen
  y el centro del corte sigue siendo pulmón (no hay mediastino). El contacto de la sonda toma por pared rígida la del tórax, sin
  lo que la cúpula le suma (desde la decisión 50, menos la depresión de la fosa, sin pasar de la pleura). Por la fosa
  supraclavicular, desde la decisión 50, la pleura queda a la hondura de Yadav (`supraclavicular-fossa-model`: la depresión se
  calibra con ella); antes, 1,1 DE más honda, con la pared de delante y su pectoral. Ahí
  el deslizamiento es nulo (`sliding-linear-height`). Desde la decisión 27, en el vértice y en lo que se ve por la fosa supraclavicular el deslizamiento es nulo,
  como lo da la base en el ápex: Lichtenstein 2017 lo describe «discreto» o «mínimo» en el punto BLUE superior y «habitualmente
  nulo» en el ápex (`physics.md` D4 y D5a; la decisión 27 lo citó al revés). Desde la decisión 94 el cero está en la
  clavícula en todo el contorno (z ≈ 173): antes salía de la forma de la recta, un supuesto, y se apagaba en z ≈ 163 en la LMC, 144
  en la LAM y 140 en la paravertebral, con lo que dejaba sin deslizar el pulmón alto de detrás (el segmento posterior del lóbulo
  superior, que en Wang 2013 está entre los tumores más móviles). Lo que el modelo no tiene es el «habitualmente»: en el
  paciente a veces desliza algo sobre la clavícula y aquí nunca. Que el vértice no deslice es lo normal, no un neumotórax: un
  alumno no debería leerlo como tal.
- **El techo de la cúpula es horizontal y se dibuja como pleura** (`wall-cupola-transition`, decisiones 42 y 44): desde la
  decisión 44 la ladera anterior de la cúpula sale de la pared sin esquina y sube con pendiente acotada (|∇W| ≤ 1,9 mm por mm por
  delante y ≤ 4,3 junto a la línea media posterior, donde la cúpula pasa al cuello; antes, ≈ 16 junto al techo, 37 delante y 45
  detrás), pero cada columna de la pared sigue acabando en un techo
  horizontal: por encima, la radial ya no cruza pulmón y la pared es músculo hasta el centro del tronco. Con la sonda sobre la
  clavícula o por encima (z ≳ 165 en la LMC), las líneas que pasan sobre el techo entran en el pulmón por él, casi rasantes, y A0 les
  dibuja una pleura brillante: una franja casi vertical en la imagen donde el techo de las columnas de fuera baja (zTop cae de 196
  a 168 mm entre el tercio medial y el medio de la clavícula). Una pleura rasante devolvería poco eco. Lo arreglaría una cúpula con
  su propia superficie (un casquete en 3D con su distancia y su normal) en lugar del grosor radial por columna. Por la piel
  cilíndrica (`thorax-cylindrical-cage`) tampoco está la depresión de la fosa supraclavicular. Que la equivalencia TS ↔ GLSL de la
  distancia de las caras necesite la tolerancia escalada con el gradiente (`shellDistanceTolerance`) fue por la ladera de antes;
  con la ladera nueva ya no se activa: con SwiftShader el mayor |Δd| de la cáscara baja a 0,0088 mm en espiración y 0,0129 en la inspiración profunda (antes 0,025 y 0,11), todos bajo la tolerancia fija de 0,02.
- **Las costillas 2.ª a 4.ª siguen algo bajas por delante** (`anterior-rib-shape`, decisiones 44 y 71): en la medioclavicular están 8, 14,5 y 13,5 mm
  por debajo de las del varón de BodyParts3D (antes de la 71, 21, 26 y 22), y 26–36, 27–34 y 21–24 por debajo de las de una TC. Subirlas más exige
  subir también la clavícula y la cúpula pleural. El primer espacio mide 21,5 mm, y en los tres hemitórax medidos, 8–13; no hay anchura publicada.
  El punto más bajo de cada una sigue en la medioclavicular, por fuera de su unión con el cartílago, cuando en la anatomía es el extremo anterior
  del hueso.
- **La fosa supraclavicular es un adelgazamiento de la pared** (`supraclavicular-fossa-model`, decisión 50): la piel sigue siendo la
  del tronco cilíndrico; la depresión de la fosa se modela adelgazando la pared por encima del borde superior de la clavícula
  (15 mm sobre el tercio medio, de 0 en el borde a su hondura en 8 mm), de modo que la pleura de la cúpula sube hacia la piel lo
  que la piel real está más honda. La hondura no tiene fuente: se elige para que la sonda en la fosa, paralela a la clavícula, vea
  la cúpula a la hondura media de Yadav y cols. (medido: 16,8 mm en el avatar frente a 16,4; delgado 12,4 frente a 13,4; obeso
  24,7 frente a 23,6; mujer 23,9 frente a 16,4, +0,9 DE; mujer obesa 36,3 frente a 23,6, +1,6 DE, igual que sin la fosa). Como la
  hondura se elige con Yadav, A-T24 es una calibración, no una prueba independiente (las cifras de esta entrada son las de la decisión 50).
  La mujer queda más honda: en la columna de la fosa
  su cúpula suma 16,1 mm frente a 14,2 en el varón (su 1.ª costilla está más baja: la cúpula empieza en z 153,6 frente a 158,0),
  y la línea central de la sonda, que se va hacia fuera, cruza la pared por donde es más gruesa. La grasa del
  triángulo posterior no pasa de la hondura del plexo (Mistry y cols.), y sobre el tercio lateral de la clavícula (el trapecio y el
  deltoides) la pared es la del tórax. Las capas del cuello son tres: la
  grasa subcutánea, el esternocleidomastoideo por dentro del tercio medial (3,93 mm, Berk y cols.) o la grasa del triángulo
  posterior por fuera, y el escaleno sobre la fascia de Sibson (un suelo de 3 mm en la fosa mayor [SUPUESTO]); el escaleno
  anterior y el medio son la misma capa, sin el plexo braquial entre ellos (el modelo no tiene un tejido de nervio), sin el
  omohioideo ni la vena yugular externa. Con la sonda longitudinal e inclinada 20° hacia los pies, la pleura queda a 24,5 mm (en
  el avatar): el haz baja por la rampa de la depresión, donde la pared es más gruesa. Sobre el vértice (z 223,3), la sonda ve la
  cúpula a 43,7 mm: la geometría del cilindro, no la depresión.
- **Los vasos subclavios son tramos cortos y ciegos** (`subclavian-vessels-short`, decisión 50): la arteria subclavia, de 7 mm
  [SUPUESTO; su origen mide 10,9 ± 2,5, Hosseinzadeh y cols.], va en arco sobre la clavícula del final de su tercio medial a su
  mitad (Gray: la cima 1–3 cm sobre ella; en el modelo, 11 mm), apoyada en la pleura de la cúpula o, donde no hay cúpula, a la
  hondura del plexo (Mistry y cols.); la vena, de 9,47 mm, sobre el tercio medial, con su cara de delante a 10,55 mm de la piel
  (Berk y cols.). Las dos acaban ciegas en los dos extremos: el modelo no tiene el tronco braquiocefálico, la yugular interna ni la
  axilar, y la arteria y la vena no pasan por detrás de la clavícula (en el cilindro no hay sitio entre ella y la pleura). En el
  hábito delgado la arteria se estrecha lo que falte para caber entre la piel y la pleura. Sin Doppler ni pulso.
- **La clavícula tiene una sola sección** (`clavicle-section-uniform`, decisión 27): un cilindro de 14 mm de diámetro (el del
  tercio medio, Yang) a lo largo de la piel del tronco, de la escotadura clavicular del manubrio (20 mm de la línea media) a 156
  mm de piel, con el eje 3 mm sobre la escotadura y subiendo 15 mm hasta el extremo acromial [SUPUESTO]. Sin las curvas en S,
  sin los extremos de 25–26 mm, sin articulaciones ni acromion; sigue la piel del cilindro, no la del hombro.
- **La escápula es una lámina** (`scapula-plate`, decisión 29): un triángulo de hueso de 3 mm (la parte central del cuerpo,
  Burke) bajo la piel, la grasa y el trapecio medio de la espalda (13,9 mm por la normal), a la misma profundidad en toda ella,
  con el ángulo inferior en la línea escapular a la altura de la apófisis de T8 y el superior a 9 cm de la línea media. Sin la
  espina (7–18 mm de grosor), el borde lateral (9,7), la glena ni el acromion; sin el infraespinoso, que engruesa hacia el
  centro de la fosa (≈ 2 cm, Ortega-Santamaría, sin unidad declarada), ni el subescapular y el serrato entre ella y la parrilla
  (NO ENCONTRADO). La espalda alta, más gruesa (32 mm de la línea media a la escapular, Wada y Okçu), adelgaza hacia la axila (20
  en la infraescapular [SUPUESTO], 18 en la LAP): como el tronco no tiene hombro, la lámina se recorta por fuera hasta que
  ninguna costilla asoma sobre su cara posterior (`fitScapula`), y mide 54 mm de ancho en la raíz de la espina, no 103,5 (la
  glena de Garzón-Alfaro quedaría 49 mm más allá): falta la mitad lateral de la fosa infraespinosa. Bajo su cara posterior la
  lámina llega a la cresta de las costillas (en su extremo de fuera corta hasta 2 mm de ellas; no se ve, es su sombra). En la
  mujer (la escápula de 137 mm), la glena, a la altura de la raíz de la espina, queda 3 mm sobre el ángulo superior [SUPUESTO].
  Solo con los
  brazos a los lados: con los brazos cruzados (A-T18, el triángulo de auscultación) o el brazo levantado no se mueve
  (`arms-raised-anatomy`). En los
  varones, las distancias a la línea media son de poblaciones mixtas o de mujeres (NO ENCONTRADO en varones sanos en acceso
  abierto).
- **La ventana basal depende del corte** (`basal-acoustic-window`, decisiones 114 y 115). El centro longitudinal de I6 puede quedar por detrás del bazo.
  El barrido caudal hacia la axilar posterior muestra el hilio en un plano vecino. La extensión de la columna sobre el diafragma exige un trayecto permeable
  hasta la cortical. En derrames pequeños puede abarcar solo parte de una vértebra y también puede aparecer tras consolidación. Se repite el mismo cuerpo
  redondeado con paso torácico incluso en la transición lumbar. El disco usa la atenuación del cartílago costal. El modelo omite las variaciones por nivel
  y aproxima la curvatura acústica por la del flanco cilíndrico.
  Las maniobras basales de Ajustes (197–198) se seleccionaron en el adulto de referencia. Ajustar el contacto y la angulación según el hábito
  y la fase respiratoria. En la izquierda el control anatómico alcanza la pulpa directamente, sin exigir reflejo esplénico. En la derecha el
  banco distingue los pares de tejido y la envolvente en líneas centrales despejadas del contraste y el gris globales de las ventanas.
  La apertura y la interferencia limitan la atribución de la señal a un órgano.
  En la oblicua izquierda (214–217), el contacto es parcial y el acceso al espejo esplénico depende de la inspiración profunda. El campo de 7 cm prioriza el encuadre del retorno y limita el contexto profundo (225).
  La apertura reflejada usa el plano tangente de cada línea (230–233). La transmisión dirigida conserva la discretización central. El hallazgo sigue siendo una muestra parcial de la pulpa.
  La presencia de pulpa en intervalos emparejados no garantiza una réplica perceptible del órgano ni que el eco proceda únicamente de él.
- **La columna por detrás es un arco continuo con transversas** (`spine-arch-slab`, decisiones 29 y 71): las láminas son una caja continua de la cara
  posterior, de 27 a 47 mm de la piel (VExUS). A cada nivel sale una apófisis transversa hasta 29,3 mm de la línea media (Li, TC), con 14 mm de hueco
  entre dos, y la costilla llega hasta ella. Sin articulaciones costotransversas ni cuellos costales, y sin cara cortical propia: la transversa y la
  lámina se ven por su sombra, no por una línea brillante. La pared junto a la columna es la de la espalda (28 mm abajo, 32 arriba). Las
  apófisis espinosas son barras de 6 mm [SUPUESTO] con la punta a 11 mm de la piel en el avatar (Grünwald, TC de mayores con escoliosis; con la
  piel y la grasa de cada hábito) y la inclinación de la regla de los tres.
- **La posición del paciente no cambia la anatomía** (`patient-position-anatomy`, decisión 29): sentado, la sonda alcanza la
  espalda, pero el pulmón, el diafragma, la pared y la escápula son los del supino. Sentado, la capacidad residual funcional
  sube (806 ± 293 mL más que en supino en 13 varones, Lumb y Nunn, resumen; el volumen pulmonar espiratorio, un 9,5 % más en la
  TAC sentada que en la de supino, Yamada y cols.) y el diafragma baja (en supino queda más craneal, Traser y cols., RM
  dinámica de 3 cantantes); cuánto baja el borde posterior del pulmón, NO ENCONTRADO. La pared de la espalda no cambia en
  la ecografía sentado frente a en prono (Wada y cols., 18 varones). La escápula, de pie según Cooperstein; sentado, NO
  ENCONTRADO como comparación directa. Al pasar de acostado a sentado solo cambia lo que se ve en la línea escapular, y porque la sonda se
  apoya en otro sitio de la espalda. En la interfaz la posición se elige junto al tórax o en Ajustes, y al tocar una
  zona posterior el paciente se sienta (decisión 59). Lo que sí sigue a la posición es el agua del pulmón y el líquido pleural (decisiones 63
  y 65). El cuerpo del tórax 3D no cambia de postura: sigue erguido y con los brazos arriba (`arms-raised-anatomy`), y los brazos no se
  cruzan para abrir la espalda.
- **Los brazos arriba son solo del cuerpo que se ve** (`arms-raised-anatomy`, decisiones 48 y 60): el tórax 3D muestra los brazos
  levantados, como pide la técnica en supino para que no estorben en la pared lateral [@koenig-respiratoria-2020], pero la anatomía que
  forma la imagen es la de los brazos a los lados. Con el brazo elevado la escápula rota hacia arriba ≈ 50° (McClure y cols.) y, con
  la mano sobre la cabeza, su borde vertebral sigue aprox. la cisura oblicua (Gray): la lámina sube hacia la axila y podría
  quedar bajo la sonda en la axilar posterior alta, lo que el modelo no hace (su escápula, la de `scapula-plate`, no pasa de la
  escapular). La piel y los músculos de la axila no se estiran ni adelgazan con el brazo (cuánto, sin medida en la base). **Hasta dónde
  sube la sonda depende de cómo se mueva**: tocando o arrastrando sobre el cuerpo, hasta el brazo dibujado (z 176 mm en la axilar
  anterior, 128 en la media y 97 en la posterior), lo que deja fuera de ese camino, a cada lado, el 1.er espacio de la axilar media y los
  tres primeros de la posterior. Hay además dos centros fuera del alcance en espacios con acceso parcial (decisión 131). En el segundo
  espacio axilar medio de cada lado se alcanza pulmón a z 128 mm y el centro está a z 131,95 mm. Al arrastrar sobre la imagen o con el
  teclado se llega hasta z 225, donde por encima de la 1.ª costilla (z 175,5
  en la axilar media) la sonda se apoya en la pared genérica del cilindro y en el paciente están el contenido de la axila y la cabeza del
  húmero (`thorax-cylindrical-cage`). El tope del brazo sale de la piel esculpida, no de una fuente, y no lo ha revisado un clínico.
- **El cuerpo del tórax 3D es una ilustración** (`thorax-body-illustrative`, decisiones 60 y 71): una sola complexión, que no cambia con el sexo,
  la talla ni la grasa del avatar; no respira ni late, y sus órganos no son los que forman la imagen: donde discrepan, manda la imagen.
  **Un derrame, una consolidación o el agua del pulmón no se ven en él**, solo en la ecografía y en el grado de cada zona. El bazo
  dibujado es más corto que el del modelo, las puntas de la 11.ª y la 12.ª costilla acaban antes y el borde inferior del hígado queda
  hasta 36 mm por encima del que se explora (su límite con el pulmón coincide). La piel, las clavículas, las escápulas y los húmeros están
  esculpidos, sin antropometría propia. El plano de corte se dibuja unos milímetros más afuera que el del modelo, lo que la piel sobresale
  de su elipse. No hay cabeza, manos ni pelvis: el cuerpo se desvanece por arriba y por abajo.
- **El abdomen, fuera de sus órganos, es un tejido genérico** (`abdomen-generic-tissue`, decisiones 37, 43 y 68): bajo el diafragma están el
  hígado y el bazo con sus vasos, el estómago, los dos ángulos del colon, los riñones y el retroperitoneo de VExUS. Lo demás es su «resto» del
  abdomen (`Tissue.Bowel`), un moteado sin estructura: sin vesícula, páncreas, suprarrenales, asas de intestino ni la aorta y la cava. El colon son
  dos tubos lisos, siempre con gas y sin haustras; su reverberación no depende de la incidencia, así que el segundo arco se dibuja entero. En la
  cobertura, las dos celdas pendientes caen en el resto: la axilar posterior izquierda en el EIC9, donde la base pone el bazo de 4 de cada 10
  adultos (Shen y cols.) y el bazo normal del modelo no llega, y la escapular izquierda en el EIC10, donde Gray pone el polo posterior del bazo (la
  grasa retroperitoneal). El brillo del resto y de la grasa retroperitoneal se eligió mirando la imagen, para que el hígado y el bazo destaquen
  sin subir.
- **El hígado y el bazo tienen contornos y árboles vasculares simplificados** (`liver-spleen-simplified`, decisiones 37, 43, 68, 73, 86 y 114): el hígado, la
  envolvente de VExUS escalada a la cavidad con el borde de Gray, con las venas suprahepáticas, la porta y sus ramas segmentarias del lóbulo derecho (`hilum-vessels-blind-ends`), pero sin
  la cava, vasos más pequeños, ramas en el lóbulo izquierdo, vesícula, fisuras ni ligamentos; el bazo, el de un adulto normal (decisión 43: 11 × 6,5 × 4 cm de
  Chow y cols.), una
  lámina rígida de su grueso en las coordenadas de la pared, contra el diafragma, con la huella elíptica, los bordes redondeados
  [SUPUESTO] y la parte gástrica de la cara visceral hundida [SUPUESTO], sin escotaduras, sin la cresta entre la parte gástrica y
  la renal. La arteria y la vena esplénicas entran por el hilio. Tres afluentes venosos esquemáticos se unen allí, sin ramificación distal
  (`hilum-vessels-blind-ends`). La textura más fina y algo más ecogénica es estimada. El bazo queda en el sitio de la TC (el eje en la 11.ª costilla, dentro del reborde costal), no en el de las marcas de
  superficie de Gray. Medidos frente a la base (metas pendientes, `notYetMet`): el hígado tiene 1,57 L, algo por encima del peso de Gray
  (1,4–1,6 kg en el varón: 1,33–1,52 L) y de la fórmula de Vauthey para el avatar (≈ 1,5 L) [@vauthey-volumen-2002], porque llena la
  cavidad del tronco de delante atrás; su alto junto a su cara derecha es de 12,5 cm (Gray: 15–17,5); su ancho (21,3 cm) y su alto en
  la LMC (12,5 cm, −1,3 DE de Kratzer [@kratzer-higado-2003]) sí caen en la base. El bazo mide 10,7 × 6,9 × 4,6 cm por sus ejes principales y
  161 mL (Chow:
  86–318; Gray, ≈ 184), pero no llega a las marcas de Gray: su punto más alto queda a 10 cm de la línea media y bajo T9 (Gray: a 4
  cm, en T9; `notYetMet`), porque entre esa marca y la de su punto más bajo (la axilar media en L1) hay ≈ 16 cm en el avatar. En
  el tercio inferior de su cara diafragmática (58 de 177 columnas) no tiene el diafragma por fuera sino la grasa de la pared: la
  lámina de la ZOA acaba 20 mm [SUPUESTO] bajo la reflexión pleural, por encima del reborde (Gray: el diafragma lo separa de las
  costillas 9.ª–11.ª; `notYetMet`). El
  lóbulo izquierdo acaba a 5 cm de la línea media, el extremo medial de lo que da Gray (no pocas veces llega a la línea mamilar).
  En la axilar posterior, en espiración, quedan 22 mm entre el borde del pulmón y el bazo: la TC de la que sale su sitio es del final de una
  inspiración tranquila. Con el preajuste pulmonar los dos se ven en gris oscuro (44–54 de 255). Los dos se mueven con el campo respiratorio
  (decisión 22),
  cuyo peso es 0 en la pared: junto a ella bajan menos que la cúpula, sin deslizar sobre el peritoneo
  (`respiratory-field-vertical`). Sin hepatomegalia ni esplenomegalia (el tamaño variable de VExUS, `sizeFactor`, no se porta). El
  espejo del diafragma (F-T34) usa dos reflexiones coherentes con rugosidad fina extrapolada de la serie pleural
  (185–189). Los 3 dB se exigen en cuatro vistas. No se garantizan en cortes adyacentes ni se ha calibrado el brillo virtual en pacientes. La decisión 135 mide
  también el gris del cuadro de 8 bits. La presencia de señal sobre el ruido no demuestra que el órgano virtual sea reconocible.
  La normal sigue la respiración y la compresión de la sonda (209–210). Se conserva la cúpula de referencia como aproximación de la superficie tras líquido subpulmonar. En la base izquierda se accede directamente al bazo y su hilio. La señal virtual del mismo sector puede proceder de otros tejidos. La maniobra 212 no garantiza duplicación esplénica.
  En las dos vistas izquierdas del control de la decisión 136 había bazo en el sector, fuera de las dos bandas de medida.
  La reproducción del bazo en el trayecto reflejado queda sin verificar.
- **El estómago es una lente bajo el espacio de Traube** (`stomach-traube-lens`, decisiones 43 y 68): medio elipsoide en las coordenadas de la pared,
  con el contorno de Traube y el volumen en ayunas de Fidler y cols. (167 mL; medido tras el recorte del hígado y el bazo, 158); sin cardias, antro
  ni píloro. Arriba lleva el gas del ayuno (23 mL; medido, 18) y, por debajo, pared plegada, sin las capas de una pared real ni un tejido propio.
  El líquido libre, 35 ± 7 mL en ayunas, no se modela: el estómago lleno de líquido o de comida no está. El nivel del gas es el de supino en cualquier
  posición del paciente. Bajo la cúpula, el medio elipsoide sigue al diafragma hacia dentro: en la LMC en el EIC6, detrás del estómago queda el
  lóbulo izquierdo del hígado, que en el adulto está delante de él.
- **Los vasos del abdomen acaban ciegos** (`hilum-vessels-blind-ends`, decisiones 46 y 68): la arteria y la vena esplénicas, las renales, las tres venas
  suprahepáticas y la porta con sus ramas salen de su órgano y acaban, estrechadas, antes de llegar a donde irían. El modelo no tiene la aorta, la
  cava, la unión de la vena esplénica con la porta ni el tronco celíaco, y el páncreas es el resto del abdomen. Los calibres son los de su fuente; el
  de las suprahepáticas es de cirróticos, porque en sanos NO SE ENCONTRÓ. El trazado es de manual [SUPUESTO], sin las variantes ni las ramas del
  hilio esplénico (la arteria se divide en dos en el 95 %, Moraes y cols.). En el modo B son anecoicos, sin Doppler: la velocidad de la sangre y la
  congestión venosa (`docs/UNIFICATION.md`) llegan con la unión con VExUS.
- **Los vasos del abdomen son esquemáticos** (`abdominal-vessels-schematic`, decisión 73): los esplénicos son rectos y paralelos, y los del
  hígado, huecos
  casi sin pared. Cortados a lo largo parecen ranuras.
- **El riñón y el retroperitoneo son los de VExUS** (`kidney-retroperitoneum-port`, decisión 43): el riñón de VExUS (contorno,
  seno, pirámides, pelvis, cápsula y grasa perirrenal) en el sitio de la base (Gray, Morris, Xue y cols.) con los ejes de Glodny y
  cols. y Choi y cols., con la arteria y la vena renales del hilio (decisión 46) y sin las interlobares, el uréter, la suprarrenal ni la cara de Morison (la dibuja la cápsula del hígado o del bazo que apoya
  en su grasa); su tamaño es el de VExUS (10,8 × 5,4 × 4,6 cm; medido, 10,7 de largo), el de un adulto
  normal de hoy (Glodny y cols., Kang y cols., Bhardwaj y cols.); el grueso pasa del «algo más de 2,5 cm» de Gray, que queda bajo
  todas las medidas de hoy. Su profundidad, la de Xue, no cambia con el hábito: en el obeso queda a ≈ 5 mm de
  la pared y su grasa de detrás se pierde contra ella. Detrás de él (su sombra, `kidneyShadow`: lo que tiene su grasa real delante por la y del mundo, no por la normal de su cara
  posterior) no va el hígado ni el bazo; al lado de su borde lateral sí, y el hígado queda posterolateral al polo superior del
  riñón derecho, a 9–18 mm y tras 6–13 mm de grasa, en el borde de la sombra (los segmentos VI y VII lo rodean; la escapular
  derecha en el EIC11 ve hígado y no riñón). El
  retroperitoneo de VExUS (el psoas, el cuadrado lumbar y la grasa) con su marco anclado a lus-sim (la unión T12–L1 y el paso lumbar
  de VExUS: la parrilla no tiene vértebras lumbares); por encima de los riñones su grasa queda en la gotera paravertebral
  [ESTIMADO]. Entre el diafragma y la grasa del riñón, la grasa pararrenal posterior: en el EIC11, 11 mm en la escapular izquierda,
  15 en la derecha y 3 en la paravertebral; su grosor, NO ENCONTRADO en la base. La cobertura la cruza solo si detrás está el riñón.
- **El campo respiratorio es una traslación caudal con pesos** (`respiratory-field-vertical`, decisión 22): el tejido baja el
  descenso del diafragma por un peso que es 0 en la pared, la columna y el corazón con su ventana, sube en sus rampas (25, 30
  y 50 mm; la de la pared y la de la columna, [EXTRAPOLACIÓN PROPIA] de VExUS) y, por encima de la cúpula más alta, baja en
  recta hasta 0 en z 156, sobre la 1.ª costilla de la LMC [SUPUESTO: el tramo del deslizamiento llevado a la cúpula, con el tope del
  vértice; el deslizamiento se apaga a su propia altura, de 140 a 173 mm]. Por encima de z 156 el pulmón del campo no baja ni se estira, aunque el
  del modelo llega a z 212 (la cúpula pleural, decisión 27). No hay movimiento anterior ni lateral (la pared del abdomen no
  sale al inspirar y la parrilla no se expande: la piel es fija) ni cizalla en la pleura: el pulmón junto a la pared baja con la
  rampa de la pared, sin deslizar (el deslizamiento de la imagen es un modelo aparte, `sliding-linear-height`). La rampa de la
  pared, donde el abdomen es más grueso que el tórax, no mira la pared de verdad sino una cuyo paso al abdomen bajo el reborde
  costal se alarga hasta no engrosar hacia abajo más de 0,1 mm/mm (`anatomy.respiratoryWall.slopeMax`): así el campo no se
  pliega con ningún hábito del abdomen, pero el tejido junto a la pared empieza a bajar más hondo, tanto más cuanta más grasa
  tenga el abdomen. Con la del paciente por omisión (14 mm; la interfaz no la cambia), 9,0 mm más en el reborde costal de la
  LAM, 5,5 a la altura de la reflexión y < 1 mm desde z −39 (12,4, 9,2 y desde z 1 en la delgada), sin cambiar la cúpula junto
  a la axilar; con 25 y 35 mm de grasa, 22 y 33 mm en el reborde, un paso de 393 y 543 mm (todo el tórax) y, con 53 mm de
  excursión, la cúpula en (−120, 0) baja 43 y 8 mm y en (±130, 0), 7–10 y 0: queda quieta mientras la cortina baja sobre ella
  (meta pendiente en `respiratoryField.test.ts`; la base dice que la excursión crece con el IMC). El jacobiano queda ≥ 0,57 con
  53 mm y ≥ 0,39 con 75 (sobre el corazón) y llega a 2,51 bajo él: el campo no conserva el volumen (el pulmón sobre el corazón se
  comprime al inspirar y las vísceras bajo él se estiran). La cúpula junto al corazón,
  que no respira, baja menos que la excursión (con 53 mm): la derecha, entera junto a la axilar y el 52 % en su vértice; la
  izquierda, el 35 % junto a la axilar y el 4 % en su vértice, cuando la base da la misma a los dos lados (meta pendiente en
  `respiratoryField.test.ts`); junto a la pared del flanco, el 66 %. La excursión es la del avatar en supino y no depende del
  hábito del abdomen; la mujer, 47 mm en la profunda y la misma tranquila. La inversa (mundo → material) es exacta a 0,0065 mm
  en el punto material (en el mundo, ≤ 0,017): una bisección de 12 pasos en la vertical (10 hasta la decisión 33).
- **En inspiración honda con derrame, el diafragma hace un gancho junto a la pared** (`diaphragm-hook-deep-inspiration`, decisión 73): unos 20 mm.
  Cuando hay líquido, la lámina pegada a la pared no baja con el pulmón, y la cúpula sí. Sin derrame, el diafragma se ve, pero más fino (1,3–1,9 mm;
  3,0 donde la cúpula se inclina) y más recto que en un ecógrafo.
- **El deslizamiento es una traslación caudal que decrece con la altura** (`sliding-linear-height`, decisiones 19 y 94): el pulmón bajo
  la pleura baja lo que el borde de su columna (sin pasar de la reflexión) hasta 15,5 mm sobre él y menos hacia arriba, hasta
  apagarse en la clavícula: la fracción es la altura que falta hasta ella, sobre la que hay desde la base de la columna, elevada
  a un exponente (1,10: casi una recta) que da el cociente de Briganti entre el EIC2 de la LMC y la base (0,42). Antes de la
  decisión 94 era una recta de la misma pendiente en todas las columnas, que se apagaba ≈ 160 mm sobre la base de cada una: por
  debajo de la clavícula en la axila y en la espalda. En la
  respiración tranquila del modelo (16 mm, decisión 22): 16 mm en la base, 9,9 en la vista de medida del BLUE inferior, 9,8 en la del PLAPS y
  6,7 en la del superior; en lo alto de la espalda, 2,5 en el EIC3 paravertebral y 0,7 en el EIC2 (antes, 0,2 y 0); la media en 12
  campos, 10,1 (antes de la 94, 9,6). La base de conocimiento: 8,6 ±
  4,3 en la base en ventilación mecánica (D1, Briganti; el modelo, +1,7 DE, porque la excursión no depende de la ventilación);
  5,4 ± 2,5 en 12 campos en sanos respirando tranquilos (D5, Costamagna; el modelo, +1,9 DE, antes de la 94 +1,7); ≈ 15 ± 5 en el
  punto BLUE inferior en respiración espontánea (D4, opinión de experto; −1,0 DE, antes −1,1). El deslizamiento de la base es
  el descenso del borde, y quizá solo una fracción de él (≈ 0,6 casaría con D5 y alejaría D4). En la inspiración profunda (53,
  31,3, 28,0 y 22,6 mm) es una extrapolación: la base solo da la respiración tranquila. No depende del modo ventilatorio (la
  ventilación mecánica no se alcanza desde la interfaz), de la ventilación
  regional ni de la deformación (menor delante que detrás, D8), y con el latido solo se mueve el pulmón junto al corazón (decisión 32).

- **Una sola presión de llenado** (`hf-single-filling-pressure`, decisión 52): PAI, PD2VI y PCWP se tratan como una misma presión
  de llenado izquierda (`docs/HEART_FAILURE.md`, capa 0): la relación entre ellas no se investigó y la interfaz lo dice.
- **La cadena de la presión al agua está calibrada a medias** (`hf-partial-calibration`, decisiones 52 y 65): k (por fenotipo), la
  amortiguación de la gravedad y el gas por mL/kg se ajustaron con la GPU real a Mayr (28 sitios frente al EVLWI), Imanishi (8 zonas
  frente a la PCWP) y Palazzuoli (el paciente 2, sentado). El paciente 2 calza; lo demás, a medias: con FE preservada y 22 mmHg salen más
  del doble de líneas que las publicadas, y en los 28 sitios el modelo se queda corto con 10 mL/kg y las multiplica con 15 y 20, porque el
  pulmón entero cruza de golpe el umbral de las trampas. La suma es muy sensible: medio mmHg la mueve de 7 a 12 líneas. Las cifras, en las
  tablas de la decisión 65: **la cantidad de líneas B no debe enseñarse como la de esa presión**. El suelo del sano, el ejercicio (P-T10) y
  las cohortes virtuales (P-T2, P-T9) están por medir. No hay variabilidad entre pacientes (capa 6).
- **El efecto de la postura es una calibración** (`hf-postural-gain`, decisiones 65 y 132). El ejercicio representa un aumento de
  líneas B al adoptar el decúbito y su disminución al sentarse. La serie clínica (C-T31) [@frasure-postura-2015] comparó un puntaje de 0 a 2 por
  zona. El ensayo del simulador compara recuentos en ocho sitios anterolaterales comunes a ambas posturas. La dirección del cambio es
  contrastable, pero las magnitudes no son intercambiables. Las dos constantes del modelo difieren de las publicadas: la presión de llenado sube 0,25 mmHg en el modelo y 5 ± 4 en los pacientes [@santos-ee-2015], porque
  la cadena convierte cada mmHg en demasiadas líneas (`hf-partial-calibration`). Sirve para enseñar el sentido del cambio, no su mecanismo
  en cifras.
- **El examen anota el derrame, pero no lo puntúa** (`hf-effusion-not-scored`, decisión 64): en el protocolo de 12 zonas, una zona con
  líquido y sin líneas B da grado 0 si deja ver 10 mm de pulmón y no tapa más de un tercio de lo que se mira, y la suma LUS no lo refleja; si no,
  el espacio queda sin leer y pide otro. Las líneas B que salen del pulmón de detrás del líquido se ven y no se cuentan. En los de conteo o de zonas positivas sale «no evaluable». Tampoco
  puntúa la lengua de pulmón sin aire que flota en un derrame grande, que en la clínica sería grado 3 (medido con 700 y 1200 mL). Ningún
  paciente del selector llega a ese volumen.
- **La verdad del modelo mueve la sonda** (`hf-truth-sweep`, decisión 52): «Verdad del modelo» mide cada sitio en su pose ideal con
  la misma física y el mismo detector, y para eso coloca la sonda y avanza el reloj unos segundos por sitio (el agua apenas
  cambia: minutos); al terminar la devuelve a donde estaba. Los cuadros quedan en el cine.
- **Los pacientes enfermos solo lo están del pulmón** (`case-healthy-heart`, decisiones 58, 65 y 66): el corazón y la vena cava de los
  seis son los de un adulto sano. El paciente 2 tiene además un derrame bilateral, mayor a la derecha (350 y 170 mL), que el mando
  hemodinámico mueve. No sirven para enseñar la función cardiaca ni la congestión venosa, y la conclusión de los casos con enfermedad lo dice.
- **Los sitios de los protocolos** (`hf-protocol-sites`, decisión 52): las zonas laterales basales se buscan en las axilares media y
  posterior en los EIC 5–6, con el paciente en la posición que tenga (supino o sentado); no hay decúbito lateral ni la sonda
  sectorial de 18 cm de Platz y del EACVI (solo la convexa del preajuste). **Los reparos de dos protocolos no están verificados**:
  las 6 zonas de Pivetta (MC EIC 2 y 4 y AM EIC 5 por lado) no constan en la base (`docs/knowledge/clinical.md` §3.2 documenta
  otro reparto de 6 zonas, el de 2026, y Pivetta 2015 solo se leyó en su resumen) y los de las 4 zonas de Platz están marcados
  «NO VERIFICADOS» (§3.6 bis: el artículo los define en una figura). Son una elección del simulador; las reglas de cada
  protocolo (zona positiva, difuso, ≥ 7) sí son de su fuente. La descripción de cada protocolo en el panel lo declara.
- **El neumotórax es solo aire** (`pneumothorax-simple`, decisión 79): sin líquido debajo (hidroneumotórax), enfisema subcutáneo ni
  tensión; no se combina con adherencias en el mismo lado, y el mediastino no se mueve. El borde del aire es un plano inclinado, así que el punto pulmonar es una línea lisa; en un paciente es
  irregular y puede haber dos. Los mililitros sirven para comparar, no son los que daría una TC.
- **El deslizamiento no se ha medido en clips reales** (`sliding-measure-uncalibrated`, decisión 79): el corte entre «se desliza» y «quieta» sale
  del simulador. En lo alto de la axila y de la espalda no distingue un pulmón sano de uno con aire, y lo dice en vez de dar un grado. Si entre dos costillas se ve tan poca pleura que no se sabe si se desliza, «Medir zona» puntúa igual y no dice que se deslice; el
  BLUE pide medir otra vez. En un
  paciente también dejan la pleura quieta una apnea o una intubación selectiva; el simulador no trae esos casos.
- **El BLUE lleva supuestos propios** (`blue-assumptions`, decisiones 81, 99, 134, 147 y 150): las venas de las piernas se dan por libres, así que el árbol nunca acaba
  en «Embolia»; el perfil de un pulmón es el peor de sus dos puntos de delante; y una pleura irregular por delante que se desliza cuenta como perfil C, así que
  una fibrosis acaba en «Neumonía»; con deslizamiento abolido y patrón B aporta un hallazgo local. El perfil B′ exige ese hallazgo anterior en ambos hemitórax. El peor punto por lado aproxima la distribución y no cuantifica la simetría. Una o dos líneas B aisladas con deslizamiento abolido indican contacto local y se señalan con «?» para repetir la exploración. «B?» señala un patrón B con movilidad no valorable. En el ejercicio se exige repetir esos puntos antes de atribuir un perfil B o A/B. Cuando se detecta un punto pulmonar, una o dos líneas B transitorias pueden proceder del sector con contacto pleural.
  El observador no localiza esas líneas respecto a la transición y conserva la marca de punto pulmonar en ese caso.
  Ningún paciente enseña el perfil A/B. La sensibilidad y la especificidad son las del estudio original,
  no las del simulador.
- **Las pleuras pegadas son un área lisa por lado** (`adhesion-simple`, decisión 83): pegadas del todo en el centro y sueltas fuera. La adherencia por sí sola no engrosa la línea ni reduce el volumen pulmonar.
  No hay bridas. En el SDRA el engrosamiento procede de la inflamación subpleural (decisión 105). El área y el sitio del paciente 7 son estimaciones. No tiene el derrame que acompaña a dos de cada tres.
- **Áreas respetadas en el SDRA** (`ards-spared-areas-estimated`, decisión 112). La extensión y la forma de los grupos de lobulillos y el tamaño de
  los focos anteriores son estimaciones de un caso sintético. La tabla de 2,5 mm limita la nitidez del borde. La aireación conservada dentro de
  una adherencia no restituye el deslizamiento. Si todo el sector muestra líneas A sin deslizamiento ni líneas B, el medidor puede indicar
  posible aire pleural. Conviene explorar los espacios contiguos. Los focos milimétricos no se cuantifican por separado como consolidación extensa.
- **Deslizamiento regional estimado** (`regional-glide-estimated`, decisión 110). La gravedad de la lesión intersticial limita la excursión a escala
  regional. Un lobulillo respetado se mueve con sus vecinos. La transición de 80 mm, la reducción máxima del 40 % y la deformación admisible
  junto a una adherencia son hipótesis cinemáticas. Falta medir la excursión por región, postura y volumen corriente.
- **Lo que dura un hallazgo en la respiración no se ha medido en clips reales** (`breath-clip-uncalibrated`, decisión 82): dos cuadros de 16 para el líquido y las líneas B, y cuatro para el pulmón sin aire, salen del simulador. Lo que asoma
  menos de eso no se dice.
- **El derrame complejo es uno** (`effusion-simple`, decisiones 62, 63, 80, 97, 101, 102 y 113): en el paciente 6 el depósito de fibrina es parcial (224). La distribución de tabiques y ecos finos no cambia
  con los días. Los tabiques ondean y los ecos finos giran con la respiración y el latido, pero es un vaivén que se repite, no un flujo, y cuánto se
  mueven es una estimación. El movimiento interior conserva volumen local, pero no simula la adherencia a los bordes del derrame (226–229). Las cizallas, el calibre y el afinamiento junto a depósitos parciales son estimaciones (207–208, 222–223). La red de fibrina delimita lóculos geométricos que comparten una misma presión y dinámica de líquido. No hay engrosamiento de la pleura. Con el tronco erguido el pulmón colapsado se levanta de la cúpula y de su base cuelga una lengua que se dobla con la respiración y por la que corre una onda con cada latido (decisión 102); la hondura de la bolsa, la forma de la lengua y cuánto se mueve son estimaciones a la vista, su moteado no viaja con ella y el volumen que ocupa no se descuenta del líquido. La bolsa es líquido añadido al de la capa de la pared, no repartido con él. Acostado no hay bolsa ni lengua. Los mililitros son el volumen clínico que da la separación de las pleuras en la base: el líquido de la escena
  ocupa entre un 28 y un 40 % menos, salvo sentado con esa bolsa (`docs/APPROXIMATIONS.md`). Al inspirar la capa se adelgaza sin repartir el volumen. No se encontró
  cifra publicada de cuánto se mueve la pleura con la respiración ni de desde qué volumen se colapsa el pulmón.
- **La consolidación es un solo tejido** (`consolidation-simple`, decisiones 62, 66 y 70): el aire de los bronquios avanza lo mismo en toda
  la lesión al inspirar, y no hay
  necrosis, absceso ni cavidad. El paciente 3 no tiene el derrame pequeño que acompaña a la mitad de las
  neumonías.
- **El broncograma es solo aéreo** (`bronchogram-air-only`, decisiones 70, 86, 106 y 107). Las ramas llenas de exudado y los vasos no se ven. La ondulación de las ramas,
  los ecos de su pared y de su cola y el reparto del aire a tramos están ajustados a la vista. Un corte transversal de una rama y el gas acinar pueden dar ecos puntiformes semejantes.
- **El gas acinar es una aproximación** (`acinar-air-estimated`, decisión 107). En la neumonía se representan agrupaciones fijas al tejido, sin resolver alvéolos ni
  simular su reclutamiento. El radio, la abundancia y el gradiente hacia el borde son estimaciones. Se reutiliza la cola breve de la interfaz bronquial.
  Un foco aislado no identifica su origen anatómico ni demuestra un broncograma dinámico.
- **El velo tras una consolidación queda más oscuro que en los clips** (`consolidation-veil-low`, decisión 70): 0,53–0,99 del gris de la
  consolidación, y en los clips, 1,1–2,1. Es a propósito, para no aclarar la imagen por encima del nivel aprobado (67).
- **Fibrosis limitada a la región subpleural** (`fibrosis-simple`, decisiones 62, 66, 110 y 111). Hay menos gas, atrapamiento acústico en tejido conectivo, áreas respetadas,
  deslizamiento reducido y línea pleural rota a trechos. Faltan el panal y la pérdida de volumen pulmonar.

## Sonda

- **Solo la sonda convexa de 3,5 MHz** (`convex-probe-only`): la de VExUS (radio 60 mm, ±34°, 192 líneas).
  Las metas de anatomía de la base son para una sonda lineal de 38–40 mm y se miden, por ahora, con esta.
  La lineal de alta frecuencia llega en la fase 2.
- **Grosor aparente de la línea pleural** (`pleural-width-convex`, decisión 105). Los lóbulos del pulso y la banda del SDRA se han ajustado
  en el gemelo de la convexa de 3,5 MHz. Falta medir la respuesta impulsional del equipo y la pendiente del grosor con la profundidad.
  La cifra de A-T11 corresponde a una sectorial [@fox-lineapleural-2024]. En presencia de líneas B confluentes o de consolidaciones
  puede perderse el borde profundo. La anchura en gris depende del fondo local y no mide el espesor anatómico.
- **La compresión de la sonda es cinemática, no elástica** (`probe-compression-kinematic`): no hay
  rigideces ni fuerza. La sonda se hunde a lo largo de su eje lo que haga falta para que apoye toda la cara,
  con un tope de presión [ESTIMADO] que depende de la blandura de la pared; la pared entera, con las
  costillas, se empuja como un bloque (no se comprime) y el tejido de debajo absorbe el empuje. Sin
  histéresis ni viscoelasticidad. Lo rígido
  se ensancha en la imagen (decisión 16): la sonda convexa se hunde ≈ 8,6 mm en el centro para apoyar sobre la piel plana
  en z y empuja la pared con las costillas por las líneas divergentes de la cara, así que una costilla bajo el centro del
  sector mide 16,0–16,5 mm en la imagen (la anatomía, 14) y los espacios, ×1,11–1,18 (los EIC7–9 de la axilar posterior,
  18,4 mm frente al rango 14–18 de la base). En el corte del signo del murciélago, con las costillas a los lados del
  centro, las sombras miden 15,1–15,6 mm. Una sonda real empuja el tejido blando, no las costillas.
- **La compresión solo mueve el tejido a lo largo de las líneas de la cara** (`probe-compression-in-plane`):
  es radial en el plano de la cara, plana en elevación y lineal a tramos entre los 64 nodos de la cara;
  donde la pared no queda paralela a la cara con la presión máxima, la línea no acopla (los bordes de un
  corte transversal de la pared lateral, más allá de ±20,5°).
- **La mano del operador es una traslación rígida** (`operator-hand-rigid`, decisión 39). La pared que respira bajo la
  sonda y el temblor mueven la sonda y su compresión como un bloque, sin recalcular el contacto y sin comprimir. El
  componente AP acerca la pared entera, 0,32 mm en la respiración tranquila y 1,07 mm en la profunda, y la cara «muestrea»
  esos milímetros bajo la piel. El movimiento es el del volumen mamario en la TC 4D, usado en todos los puntos (también el
  PLAPS y los paravertebrales con el paciente sentado) y escalado en lineal con la excursión del diafragma. Lo que sigue la
  mano (`chestFollow`) no tiene fuente; está ajustado con la exploración del banco y deja T2 de la pared en 0,998–0,999,
  sobre el banco (0,982–0,993): el temblor que la bajaría rompe F-T11. El latido transmitido a la pared no se modela.
- **Sin líneas Z, E ni colas de cometa del margen de una consolidación** (`no-lung-comet-tails`): desde la decisión 51 hay
  líneas B (las trampas subpleurales, `src/ultrasound/bLines.ts`) y desde la 62, haces que nacen del borde en jirones de una
  consolidación, pero no las líneas Z de la pared, las E del enfisema subcutáneo (no hay gas en la pared) ni un modelo propio de los
  artefactos verticales de ese margen con sus metas (F-T28, F-T29, F-T37).
- **Selectividad en frecuencia de las trampas** (`blines-no-frequency-selectivity`, decisiones 51 y 111). La pérdida adicional con conectivo
  es proporcional a la frecuencia central recibida. Las fases internas, su dispersión lateral y el reparto asimétrico de potencia (205–206, 220–221) son estadísticos. Faltan el pico de resonancia y su ancho de banda (B26–B27).
  La convexa de 3,5 MHz no permite comprobar la transición de 2 a 6 MHz ni la conversión de líneas B en Z (F-T20 y F-T21).
- **Composición estimada de las trampas** (`blines-connective-estimated`, decisión 111). Se infiere de la ocupación regional
  y se comparte entre los accesos que ve el haz. La pérdida de coherencia y el reparto entre los accesos discretos y el campo
  difuso son hipótesis. F-T19 procede de una simulación de onda completa con otra sonda. La longitud y la nitidez aisladas
  no identifican la causa del síndrome intersticial.
- **Separación de las líneas B** (`blines-b3-spacing`, decisión 104). Los 7 y 3 mm son objetivos de la mediana de cortes
  simulados con el foco en la pleura. El espesor del corte y la distribución de los accesos pueden dejar más de diez
  líneas, intervalos anchos o confluencia focal en una misma fracción de gas. Los umbrales de gas son estimaciones docentes.
  La distancia por sí sola no identifica la microestructura ni permite diagnosticar vidrio deslustrado en la TC.
- **Las líneas B, solo en la mirada 0** (`blines-look0-only`, decisión 51): bajo la pleura K pesa las miradas dirigidas con
  1 − fAir (decisión 61 de VExUS), así que con la composición encendida una trampa no se desdobla en varias líneas (F-T25), y
  la línea pleural de las miradas dirigidas no pierde lo que entra en las trampas. La armónica no cambia la reirradiación
  (F-T24, `harmonic-simplified`). El preajuste pulmonar apaga las dos.
- **La anchura dibujada de una línea B está acotada** (`blines-drawn-width`, decisión 51): la trampa se dibuja con la σ lateral
  de dos vías del equipo en la pleura, con un suelo de 0,6 pasos de línea (para que la pasada B no la vea o no según caiga sobre
  una línea) y un techo de 0,3 celdas (para que su ventana quepa en 4 × 4 celdas): con el foco muy hondo es más estrecha que
  el haz (su intensidad sí baja). La pasada D la vuelve a filtrar con la PSF de su profundidad, así que en hondo se ensancha
  algo más que en la física (la recepción, enfocada en la profundidad aparente, está desenfocada en la pleura).
- **La gCNR de F-T22 satura en el gemelo** (`blines-gcnr-saturated`, decisión 51): la meta pide que la gCNR de las líneas B
  baje ≈ 0,10 al llevar el foco de 20 a 40 mm (Ostras, en un pulmón denso); en el gemelo el fondo es la neblina oscura del pulmón
  aireado y la gCNR queda en ≈ 0,98 con los dos focos. Se mide la anchura y el brillo de la línea de una trampa (los dos cambian
  como pide la meta), no la gCNR.
- **El detector no mira el movimiento** (`blines-detector-static`, decisión 51): cuenta en cada cuadro los artefactos verticales
  que nacen en la pleura y se sostienen, sin comprobar que se muevan con el deslizamiento (un `Bsin` contaría igual).
- **El contador tiene un rango de operación de ganancia** (`blines-gain-range`, decisión 51): con la ganancia de pantalla más la
  TGC más de 25 dB sobre el preajuste pulmonar, o una TGC que varía más de 6 dB, de la piel a lo que lee (la pleura + 36 mm), no
  lee el cuadro (`saturated`, conteo NaN; quien
  lo use debe tratarlo como «no evaluable», no como 0). Es un límite declarado del instrumento, no una regla de la imagen: la
  señal sola no separa la pared saturada de la pleura en el sector curvo (sin el límite, +30 dB dan líneas blancas falsas en el
  pulmón normal). Un cuadro sin la ganancia de la cadena (uno externo) solo tiene la guarda de la pared casi en el blanco, que en
  el gemelo salta con ≥ +40 dB en la ventana de ±12° pero no en el sector entero.
- **El detector de consolidación, derrame y pleura irregular se deja cosas** (`solid-detector-misses`, decisiones 64 y 87): una consolidación de menos de
  15 mm o un derrame de menos de 4 o 5 no se informan; el derrame pequeño se escapa fuera de la base; la pleura irregular se marca solo en parte de los
  sitios que la tienen, y que no la marque no la descarta. También puede marcar lo que no hay, sobre todo con la sonda muy inclinada, casi paralela a
  las costillas o junto a la columna. Cuánto acierta y cuánto falla está en la tabla de la decisión 64, el único sitio donde se anota. No distingue la
  neumonía de la atelectasia ni del infarto. Sus umbrales se ajustaron en parte sobre los mismos cuadros del simulador con que se midió: no hay
  sensibilidad ni especificidad frente a pacientes.
  Por delante, con la sonda en la primera costilla o más arriba, no se informa consolidación ni derrame, porque ahí la base del cuello los imita (decisión 87):
  una lesión del vértice que solo se vea desde ese sitio se pierde; un espacio más abajo, no.
- **Ecotextura bajo la pleura y tras líquido** (`solid-septated-background`, decisiones 113 y 116). El medidor puede perder una
  consolidación muy hipoecoica o heterogénea. Tras líquido exige 15 mm de espesor en los primeros 35 mm bajo la parietal y 2 cm²
  de tejido continuo. Un corte tangencial o una lámina de más de 20 mm pueden ocultar el signo. Un vaso grande detrás de tejido
  abdominal puede imitar la banda de líquido profunda. Se evalúan los límites y la persistencia, sin seguir el movimiento de la
  lengua. Los huecos oscuros por sí solos tampoco permiten informar derrame.
- **La repetición bit a bit de las lesiones, solo en una GPU de Apple** (`lesion-repeat-apple-gpu`, decisiones 62 y 74): que el mismo cuadro salga
  igual dos veces se comprobó en un M4. La pasada que las dibuja se partió en tres para que quepa también sin tarjeta gráfica; en otras tarjetas no se
  ha medido.
- **La reverberación de cada trampa solo cambia con la respiración** (`blines-static-ringdown`, decisiones 51 y 70). Su fase gira con la deformación del
  pulmón y por eso titila al respirar. El latido y la mano del operador no intervienen.
- **Persistencia de las líneas B** (`blines-decay-estimated`, decisiones 108 y 111). Las escalas tardías de los accesos discretos
  son estimadas, de 43 mm en agua y de 16,2 a 23,1 mm en conectivo a 3,5 MHz. El campo difuso mantiene la escala base de
  24 mm con pérdida adicional en conectivo. La profundidad, la compensación distal y la frecuencia afectan la longitud visible.
- **Reflexión efectiva de la sonda** (`pleura-return-estimated`, decisión 109). El coeficiente de 0,08 depende de la lente, del contacto
  y de la pérdida geométrica supuesta. La segunda réplica puede seguir oculta en una pared gruesa o en un corte oblicuo. Las copias de
  la pared comparten el cambio de reflexión.
- **La serie bajo la pleura remuestrea la pared en la misma línea** (`pleura-series-same-line`): las copias
  de la pared y las líneas A se forman con la pared del propio camino, no con la de la dirección reflejada
  por una pleura oblicua. Desde la decisión 190, las líneas A de la pleura parietal pierden amplitud con la
  oblicuidad en cada vuelta adicional. El modelo proyecta el retorno con el mismo ángulo en cada vuelta.
  El lóbulo de Kirchhoff se aplica una vez. Quedan pendientes la desviación acumulada y el solapamiento
  de aperturas de `physics.md` §2.3. Los controles 191–194 distinguen contribuciones a un pico cercano
  mediante repeticiones de la misma toma. Un pico residual puede tener un origen distinto al inicial.
- **El eco de interfaz es solo la parte coherente de una cara lisa** (`interface-echo-coherent-only`, decisiones 24 y 69): sin destellos ni la
  parte difusa de las superficies rugosas, una cara por estructura y sin interferencia de capa fina. La excepción es la pleura, que desde la 69
  devuelve difusa una parte de lo que su rugosidad quita al espejo. El nivel de todas depende de K, una escala estimada del modelo
  (`src/ultrasound/normalCalibration.ts`, 54 dB): ninguna fuente documenta su valor.
- **La costilla es una lente de fase fina, de hueso homogéneo** (`rib-acoustics-simplified`, decisión 20): la sombra costal
  sale de la transmisión de la pasada A con la fase que el hueso añade a cada toma de su cono (la cuerda recta de la costilla
  en la línea de la toma, de la entrada y la salida exactas de A0, por 2π·f·(1/c_músculo − 1/c_hueso), promediada en la banda
  del pulso), de las cuatro caras de la cortical con las impedancias de la tabla (7,4 dB) y de la atenuación del hueso a la
  frecuencia del pulso que llega a la costilla (3,26 MHz, estimada con el recorrido de la costilla del avatar: una más fina o
  más gruesa se desplaza distinto). No tiene la refracción de los rayos en la cortical (c 2,3 veces mayor: se abren y, más
  allá de 26° de incidencia, no entran como onda longitudinal), la conversión a onda transversal, la cortical y el hueso
  esponjoso por separado, ni el desplazamiento por velocidad del eco que atraviesa el hueso (llegaría ≈ 2,5 mm antes). La
  fase solo es la de la primera costilla de cada línea antes del espejo, y en las miradas dirigidas, la de la línea que el
  camino cruza en su primer hueso; en armónica, el cono de emisión pierde la coherencia de p₁ al cuadrado (la fuente del
  armónico), sin el resto de la física de la armónica a través del hueso. En la sombra completa la pleura queda de 68 a 72 dB bajo la de
  los espacios (decisión 67), y en la pantalla, en un gris de 0 a 18; se ve en la penumbra, por los rayos que pasan junto a la costilla o por su
  borde redondo, que es fino: 5–8 mm a cada lado de cada sombra de 14–17. La penumbra la fija la apertura de emisión de VExUS (26 mm con el foco a
  16 mm, F# 0,6, `NEEDS_CALIBRATION`). Los lóbulos laterales de una línea ven lo de al lado con la menor de las dos transmisiones (la de la mirada
  0, también en las dirigidas): una aproximación del camino de la apertura hasta la muestra vecina, que no sigue los rayos, y la cota más
  favorable. Con más ganancia la pleura reaparece bajo el hueso; una costilla real, con su hueso esponjoso, que dispersa, quizá la apague más.
- **Estadística del moteado sin calibración completa** (`speckle-statistics-uncalibrated`): la célula, la SNR local y la
  asimetría del moteado no tienen una calibración conjunta frente a clips reales de pulmón. Desde la decisión 78 la recepción promedia cuatro
  subbandas, y la SNR del hígado y del músculo (2,2–2,4) depende de su separación, que es una estimación. Desde la decisión 21 el banco
  mide el grano de la pared (T1) en el simulador y en los clips; el ajuste preliminar del contraste no resuelve por sí solo
  esta limitación. Desde la decisión 31 se sabe además que la región de la pared del simulador (0,2–0,85 de la pleura, con
  la grasa, las caras, los planos intermusculares y las estrías) no es moteado de Rayleigh: en su envolvente, en parches de
  16 × 8, p90 − p50 de 20·log₁₀ es 8,0–9,2 dB frente a 5,21 (menos en parches con grano) y la asimetría por cuantiles
  0,94–1,30 frente a 1,57 en el BLUE superior y el PLAPS; el músculo sin estructura sí lo era con una sola banda (SNR de 1,94,
  `e2e/imagen.spec.ts`), pero casi no tiene
  parches en las vistas del banco (medido antes de la pared ondulada de la 69). El mapa de grises de los clips no se puede estimar desde su
  moteado (grano lateral de
  2,1–4,8 px, asimetría en dB 0,55–1,18 en la pared, recomprimidos), así que la comparación de la dispersión del moteado en
  dB queda pendiente.
- **El tiempo de GPU por pasada del informe técnico no se ha validado en la GPU real** (`gpu-timer-unverified`, decisión 40):
  `gpuMs` sale de `EXT_disjoint_timer_query_webgl2` (`ultrasound/gpuTimer.ts`). En Chrome con Metal (Apple M4) la consulta
  TIME_ELAPSED alrededor de 60 cuadros da 13,6–18,5 ms por cuadro, y la media del renderizador, 6,7–59 ms, mientras el cuadro
  sincronizado en tiempo de pared cuesta 5,2–6,9 ms y dibujar y esperar cada cuadro, 6,4–7,9: más tiempo de GPU que de pared,
  imposible. El indicador de O6 es el tiempo de pared (`frameCostMs`, ya sincronizado) y los FPS del modo B (`bmodeFps`);
  `gpuMs` es orientativo hasta medirlo contra ellos en otras GPU. Con SwiftShader no hay temporizadores (null).
- **El detector del sector supone un abanico simétrico y necesita ver algo de cada borde** (`sector-detector-symmetric`,
  decisión 36): fuerza pendientes opuestas en los dos bordes (el eje del abanico, vertical), como en los 34 clips del banco y en
  el simulador; pero la geometría fijada de los clips la propuso el detector de la decisión 21 y está redondeada a 0,01 rad, así
  que esa simetría no está medida mejor que ±0,6°. Con un abanico girado alrededor del ápice el detector falla sin avisar (un
  sintético: 0,57° → el ápice a 3,4 px y un borde a 0,75°; 1° → 13,5 px y 1,95°; 3° → 47,5 px y 6°), donde el de la decisión 21
  acertaba; LUS-04a y 04f se apartan algo más de su geometría fijada (0,37° y 0,68°, antes 0,22° y 0,27°). Si un borde no se ve
  en ninguna fila (la sombra lo tapa desde la piel), su ordenada sale de los extremos de la sombra y el ápice baja por el eje
  aunque el ángulo esté bien (LUS-35v: 5 filas en el borde derecho, el ápice a 9,6 px; un sintético con la piel en el borde del
  cuadro, 19 px). Si las sombras tapan los dos bordes desde 4 mm de la piel, el arco da el ápice pero las filas de los bordes son
  las de una cuerda del contorno y los bordes quedan a 7–9° (el de la decisión 21, a 12,6°). Una marca encendida pegada al borde
  en el soporte por intensidad (un cuadro suelto o un clip quieto) mueve el ápice ≈ 7 px. Con `edgeInliers` muy bajo en un
  lado (≤ 5 filas) la geometría propuesta es de poca confianza; en el banco la geometría se fija igual (decisión 21).
- **Bajo una costilla casi en el centro de la cara, la línea pleural asoma sobre el negro** (`rib-core-leak-center`, decisiones 42 y 71): en el BLUE
  inferior de la regla de las manos, en el núcleo de la sombra de las costillas vecinas, sale hasta 7,0 dB sobre el negro, un gris muy oscuro, y la
  meta F-T08 pide el negro. Lo vigila una e2e que exige que la meta aún falle (`e2e/imagen.spec.ts`). En las vistas de medida se cumple el límite, un
  gris de 18, pero con poco margen: con la del PLAPS centrada en el 6.º espacio, y no en el borde de la 6.ª costilla, la línea del borde de la
  sombra sale a 18,6. Probablemente es el pedestal de los lóbulos laterales (decisión 20); la causa no se ha medido.
- **La presentación sigue en calibración preliminar** (`display-uncalibrated`, decisiones 21, 24, 35 y 72): los números que fijan el nivel de la imagen
  (K, la reflexión de la cara de la sonda, la neblina, la curva de grises y la ganancia de fábrica) son estimaciones ajustadas con pocos clips y con
  el juicio clínico. No es una validación clínica: los agregados de los clips ya eran conocidos, así que la partición entre exploración y
  comprobación no es independiente ni ciega. Lo que se sabe que no calza con los clips del banco:
  - **La neblina** queda más lejos de la pleura que en los clips: M, 1,32–1,40 frente a 0,87–1,00. M de la pared, 1,22–1,30, sí cae en su rango
    (0,85–1,40). M se define en la 21; los valores son los de la 72.
  - **Las líneas A** decaían más despacio en la comparación de la decisión 72, con el orden 2 en 0,30–0,32 de la
    pleura frente a 0,17–0,25 en los clips. La proyección de la decisión 190 reduce la amplitud de la serie oblicua.
    La referencia de exploración con tres sujetos para la primera réplica es insuficiente para calibrar la serie.
  - **El gris deja de ser proporcional a la ganancia** por encima del codo del mapa (67): dos imágenes con distinta ganancia no se pueden comparar
    en gris sin deshacerlo, como hace el banco.
  - El moteado y el movimiento de la pared son más quietos que en un clip. Tras los cambios de la 67 a la 73 **no se ha repetido** la comparación con
    los clips (`src/validation/fidelityReferenceBank.test.ts`), que no están en el repositorio.
- **El mapa de grises es estimado** (`grey-map-estimated`, decisión 67): ningún fabricante publica el suyo. La curva, el codo y la ganancia se eligieron
  por el juicio de un médico sobre la imagen, no por una medida.
- **A 16 cm se ve el ruido del receptor en el fondo** (`receiver-noise-deep`, decisiones 67 y 69): un arco muy tenue en los últimos centímetros, casi
  negro. Es el ruido electrónico con la compensación de profundidad al máximo.
- **La textura de la pleura es estimada** (`pleura-texture-estimated`, decisión 69): ninguna fuente mide a qué escala cambia la rugosidad de una pleura
  sana ni cuánto. Los valores de `src/ultrasound/pleuraTexture.ts` se eligieron mirando la imagen, dentro de los límites físicos anotados.
- **La línea pleural sana varía menos que en los clips** (`pleura-lateral-variation-low`, decisión 69): 0,04–0,13 a lo largo, frente a
  0,13–0,40. Con más,
  la línea se rompe, que es un signo de enfermedad. La decisión 90 la sube algo (de 0,056 a 0,086 en una misma ventana) con tramos de 7 mm.
- **La neblina bajo la pleura cambia algo más deprisa que en los clips** (`haze-coherence-below-clips`, decisión 89): correlación entre cuadros de 0,87–0,91 frente a 0,96–0,99. Más quieta, el modo M de un pulmón sano se
  confundiría con el de un neumotórax. La parte anclada a la pared es una estimación apoyada en un cálculo en dos dimensiones.
- **La parte difusa de las caras es estimada** (`face-texture-estimated`, decisión 89): ninguna fuente mide cuánto eco difuso de una fascia o una cortical recoge la sonda. Se eligió con la imagen.
- **El moteado de la pared tiene menos contraste que en los clips** (`wall-speckle-contrast-low`, decisión 89): 0,066–0,075 de la prominencia de la pleura, frente a 0,11–0,31.
- **Los tramos de la línea pleural y la banda de la fibrosis son estimados** (`pleura-line-grain-estimated`, decisión 90): ninguna fuente mide cada cuánto cambia el brillo de la línea, ni el nivel del eco del intersticio
  engrosado, ni cuánto difiere la longitud de una línea B de la de otra. Se eligieron con la imagen.
- **Las pacientes 6 y 7 conservan la pared y la parrilla de varón** (`cases-female-wall-pending`, decisión 91): con la parrilla femenina dos zonas dejaban de dar lo esperado; falta recolocar sus lesiones. El modelo
  en tres dimensiones del tórax tampoco cambia con el hábito: el del paciente 5 es el de complexión media.
- **En la pausa espiratoria la línea pleural no centellea** (`pleura-no-twinkle-at-rest`, decisión 69): sin deslizamiento nada cambia, salvo el ruido.
- **En la segunda zona izquierda la pleura no destaca sobre la costilla** (`pleura-dimmer-than-rib`, decisiones 69 y 72): 140 de gris frente a 143 a 12
  cm, y 110 frente a 136 a 16. La ventana es oblicua, junto al borde del corazón. En las otras once la pleura es lo más brillante.
- **En la peor zona los planos de la pared siguen algo paralelos** (`wall-planes-still-parallel`, decisión 69): se parecen 0,41 a media hondura de la
  pleura; en la mediana de las 12 zonas, 0,24, y en los clips, 0,07–0,30.
- **En la pausa espiratoria la arena se queda en bandas** (`mmode-expiratory-pause-bands`, decisión 73): alrededor de 1 s por respiración, sin
  deslizamiento, el modo M sale con franjas horizontales.
- **Medir una zona corta la franja del modo M** (`measure-restarts-mmode`, decisión 64): el examen adelanta el reloj unos segundos para mirar varios
  cuadros, y al volver el trazado empieza de nuevo, sin unir los dos tramos.
- **Lóbulos laterales simplificados, sin lóbulos de rejilla ni en elevación** (`no-sidelobes`, heredada con
  `src/ultrasound/clutter.ts`, decisión 11): el núcleo lateral lleva un pedestal gaussiano con una pantalla de
  fase fija (ISLR −24 dB con los 14 mm de grasa del paciente por omisión), no el diagrama real de la apertura; la
  reverberación de la pared es de primer y segundo orden y solo de los ecos fuertes (compuerta por el módulo del
  campo, no por la cara que la produce). Desde la decisión 20 cada vecina entra en el pedestal con la menor de las dos
  transmisiones (la de la línea de destino y la suya): en la sombra de una costilla el pedestal ya no trae la línea pleural
  ni las líneas A de los espacios intercostales vecinos. En el tórax la pleura es la cara interna de la pared, así que sus réplicas
  caen a W y 2W bajo ella (W, el grosor de la pared, es casi la profundidad de la pleura), junto a las líneas A que la
  serie de reverberaciones ya forma: una doble cuenta. Medida en la GPU (decisión 12), la réplica de la línea pleural
  queda dentro de la línea A de orden 2 en unas 440 de 576 líneas de los tres puntos de partida (27–31 dB por debajo: el
  perfil cambia 0,02 dB) y, donde la compresión deja la pleura más alta que W (el centro del punto BLUE superior),
  1,5–2,8 mm por debajo de ella, 44 dB más débil, subiendo 3,2 dB el fondo oscuro que sigue a la línea A.
- **Armónica tisular simplificada** (`harmonic-simplified`, heredada con `src/ultrasound/harmonic.ts`,
  decisión 11): la acumulación del armónico es una curva fija del campo cercano (1 − e^(−r/2 mm), compensada desde
  4 mm), no la integral del haz con su foco; las líneas A y la cola del gas no cambian con la armónica; el eje axial
  conserva la banda del fundamental; la pérdida de conversión es +3 dB de ruido del receptor, y no hay penumbra
  armónica. En el pulmón pesa más que en el abdomen: la base pide que la armónica baje el contraste de las líneas B
  (meta F-T24 de `docs/knowledge/physics.md`) y el preajuste pulmonar la apaga [@volpicelli-actualizacion-2026].
  En la serie de la pleura no distingue el armónico (decisión 41): ni el que acumula el espejo de la pared ni el que pierde o
  gana cada línea A tras rebotar en la pleura y en la cara de la sonda, que depende del signo y de la magnitud de R_p y de R_t
  a f y a 2f.

## Interfaz

- **Probada solo en Chromium** (`ui-chromium-only`, decisión 59): los tamaños de pantalla y los toques están emulados. Faltan los dedos y el
  lector de pantalla en un teléfono real, y Safari y Firefox.
- **En un teléfono pequeño en horizontal, dos textos salen cortados** (`ui-short-landscape`, decisión 59): con menos de 780 px de ancho
  (667 × 375, 740 × 360), el motivo del paciente y «Hacia D5: …» acaban en puntos suspensivos. La lista y la historia dan el motivo entero.
- **La suma LUS se compara con el mismo detector** (`lus-sum-same-detector`, decisión 59): lo «esperado» en la conclusión se fijó midiendo con
  el detector que mide al alumno, recorriendo cada zona hasta su peor espacio (decisión 66). Acertar no valida el puntaje frente a un observador
  humano.
