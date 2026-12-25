import { defineParameters } from '../core/evidence';

/**
 * Preajuste pulmonar del equipo (lus-sim, decisión 12): el que sugiere la actualización de 2026 del consenso
 * internacional «si el equipo lo permite» (D1_1.2, comentario 2, pp. 10–11; `docs/knowledge/clinical.md` §3.7 y
 * `docs/knowledge/physics.md` §3.2): un solo foco, a la altura de la línea pleural; armónicos apagados; composición
 * espacial apagada; profundidad ≤ 10–12 cm con la sonda curvilínea en un adulto de complexión media; ganancia
 * creciente hacia el campo lejano. La persistencia se apaga porque los filtros de promediado ocultan un
 * deslizamiento sutil (consenso de 2012 y Lichtenstein 2014) y el protocolo ICLUS pide imagen sin filtros
 * cosméticos (Soldati 2020). Lo booleano (armónica y composición apagadas) no es un número: lo fija
 * `DEFAULT_BMODE` (`renderer.ts`) con esta cita.
 *
 * Apagar o cambiar el preajuste tiene consecuencias visibles (guía §13): la armónica cambia el haz, el ruido y el
 * campo cercano (decisión 77 de VExUS), la composición promedia tres miradas (y bajo la pleura se anula,
 * decisión 61 de VExUS), la persistencia mezcla cuadros y el foco cambia la PSF lateral de la pleura.
 */
export const LUNG_PRESET = defineParameters('ultrasound.lungPreset', {
  depthMm: {
    value: 120,
    unit: 'mm',
    range: [100, 120],
    evidence: 'consenso',
    sources: ['volpicelli-actualizacion-2026'],
    note:
      'Profundidad ≤ 10–12 cm con sonda curvilínea en un adulto de complexión media (D1_1.2, comentario 2). Se toma el ' +
      'extremo alto: es la profundidad con que una línea B de edema debe llegar al borde inferior (meta F-T18); con la ' +
      'pleura a 16 mm (la pared torácica por región, decisión 17) caben seis réplicas (líneas A de orden 2 a 7)',
  },
  focusMm: {
    value: 16,
    unit: 'mm',
    evidence: 'derivado',
    sources: ['volpicelli-actualizacion-2026'],
    note:
      'Un solo foco a la altura de la línea pleural (D1_1.2): la profundidad de la pleura parietal en el centro del sector ' +
      'con la sonda apoyada en la vista de medida del BLUE superior (el EIC2 de la medioclavicular, `app.measurementViews`; ' +
      'decisión 42), en fin de espiración, medida con la marcha de A0 (`pleuraCrossingLine`): 16,05 mm con la pared torácica por ' +
      'región (decisión 17; 25 con la heredada). En el BLUE superior clínico de la regla de las manos, donde arranca la app (EIC1), ' +
      '16,02 mm: el mismo foco sirve. ' +
      '`lungPreset.test.ts` la vuelve a medir: si la anatomía cambia, la prueba falla y el foco se recalcula',
  },
  gainDb: {
    value: -10,
    unit: 'dB',
    range: [-15, -8],
    evidence: 'estimado',
    sources: ['demi-guias-2023', 'volpicelli-actualizacion-2026'],
    note:
      'La pleura es lo más brillante sin saturar (Demi 2023, enunciado 15; `docs/knowledge/physics.md` §2.2) y el campo no queda ' +
      'lechoso. Se fijó junto con el mapa de grises (`greyMap.ts`: c 4, codo 0,4), que comprime los ecos fuertes en vez de ' +
      'recortarlos: por eso la pleura cabe con 10 dB más que antes (−20, decisiones 20 y 24, donde el campo quedaba en negro). El ' +
      'nivel lo eligió un médico mirando la imagen: rechazó 0 dB por exceso de ganancia y −10 es el elegido; −15 seguía siendo ' +
      'legible y con −8 la pared se acerca al límite de un gris medio-oscuro. Medido con GPU real en las tres vistas de medida, en ' +
      'apnea espiratoria: pared 53–64 de gris, neblina 47–48, fondo a 3,5 veces la pleura 20–23, línea pleural 168–171. Es una ' +
      'estimación propia del simulador, no una ganancia clínica documentada: la de los clips de referencia no se conoce, así que ' +
      'sus grises no fijan el nivel, solo las relaciones entre estructuras',
  },
  persistence: {
    value: 0,
    unit: 'fracción',
    evidence: 'consenso',
    sources: ['volpicelli-consenso-2012', 'lichtenstein-luci-2014', 'soldati-covid-2020'],
    note:
      'Sin promediado temporal: los filtros de promediado y de ruido dinámico pueden ocultar un deslizamiento sutil ' +
      '(`docs/knowledge/clinical.md` §1.1) y el protocolo ICLUS pide imagen sin filtros cosméticos',
  },
});

/**
 * Tejido de referencia de la compensación nominal de la atenuación (lus-sim, decisión 12): el blando de la pared
 * torácica con la pendiente de TGC de referencia de la base (`docs/knowledge/physics.md` §3.2), 0,5 dB/cm/MHz, la de
 * la simulación de Ostras y cols. (2023) sobre la pared del Visible Human. VExUS compensaba la del hígado (0,601).
 * Con ella la ganancia crece con la profundidad (la «ganancia creciente hacia el campo lejano» del preajuste de 2026)
 * y la caída mostrada entre líneas A sigue la meta F-T02: −20·log10|R_pl·R_tr| + 2·z·(α − α_TGC).
 */
export const TGC_REFERENCE = defineParameters('ultrasound.tgcReference', {
  alphaDbPerCmMHz: {
    value: 0.5,
    unit: 'dB/cm/MHz',
    evidence: 'documentado',
    sources: ['ostras-histopatologia-2023', 'volpicelli-actualizacion-2026'],
    note: 'TGC de referencia de la simulación validada de Ostras 2023 (Métodos); ganancia creciente hacia el campo lejano (D1_1.2)',
  },
});
