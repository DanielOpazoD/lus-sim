import { defineParameters } from '../core/evidence';
import type { LungLesions } from '../physiology/lungLesions';

/**
 * Las lesiones de los pacientes 3 a 7: dónde están y cuánto aire les queda, nunca cómo se ven ni qué puntaje dan. La posición y el
 * tamaño se eligieron con la GPU real, midiendo cada zona con el detector del examen en su centro (`zoneCenter`), donde se ve menos que en su
 * peor espacio: lo que da la zona entera lo mide `e2e/peorEspacio.spec.ts`, y de ahí sale `expected`.
 */
export const PNEUMONIA_58 = defineParameters('cases.pneumonia58', {
  arcMm: {
    value: 290,
    unit: 'mm',
    range: [270, 310],
    evidence: 'estimado',
    sources: ['reissig-nac-2012'],
    note: 'Centro de la consolidación, por la piel desde la línea media de delante, a la derecha: entre la axilar posterior y la escapular',
  },
  heightMm: {
    value: 16,
    unit: 'mm',
    range: [5, 25],
    evidence: 'estimado',
    sources: ['reissig-nac-2012'],
    note: 'Altura del centro sobre la unión xifoesternal: la base del lóbulo inferior. Más arriba (z 22), la zona posterior superior ya daba 3 en su centro; en sus espacios más bajos lo da siempre',
  },
  widthMm: {
    value: 104,
    unit: 'mm',
    range: [60, 110],
    evidence: 'estimado',
    sources: ['reissig-nac-2012'],
    note:
      'Semieje a lo largo de la pared: la forma lobar, mayor que la mediana publicada (15 cm² en el corte). Es lo que hace falta para que ' +
      'la vean la zona lateral basal y la posterior basal',
  },
  lengthMm: {
    value: 66,
    unit: 'mm',
    range: [35, 75],
    evidence: 'estimado',
    sources: ['reissig-nac-2012'],
    note: 'Semieje de arriba abajo; por abajo la corta el borde del pulmón y por delante, la cisura',
  },
  thicknessMm: {
    value: 48,
    unit: 'mm',
    range: [25, 69],
    evidence: 'estimado',
    sources: ['tran-le-consolidacion-2025'],
    note:
      'Espesor consolidado en el centro, elegido dentro de lo publicado: de la línea pleural al borde más lejano, 36,8 mm de mediana y de ' +
      '25,0 a 68,6 entre cuartiles (66 neumonías). Mayor que la mediana porque aquí la forma es lobar',
  },
  acinarAir: {
    value: 0.3,
    unit: 'fracción',
    range: [0, 0.3],
    evidence: 'estimado',
    sources: ['demi-guias-2023', 'mongodi-qlus-2024', 'volpicelli-actualizacion-2026'],
    note:
      'Máximo de acinos con gas atrapado en la mezcla de tejido y aire (107). Pocos por corte para conservar la ecotextura tisular. ' +
      'La frecuencia y el gradiente hacia el margen profundo son estimaciones, sin equivalencia con la fracción de gas regional en TC.',
  },
  haloGas: {
    value: 0.3,
    unit: '1',
    range: [0.25, 0.5],
    evidence: 'estimado',
    sources: ['reissig-nac-2012'],
    note:
      'Gas del pulmón que rodea la lesión: da las líneas B de las zonas lateral superior y posterior superior (3–5 y 3 en su centro). ' +
      'Con 0,45 la posterior superior daba 0–2',
  },
  heartRateBpm: {
    value: 108,
    unit: 'lpm',
    range: [90, 120],
    evidence: 'estimado',
    sources: ['ebell-nac-2020'],
    note: 'Taquicardia de la fiebre y el dolor, en un caso ficticio',
  },
  respiratoryRateMin: {
    value: 26,
    unit: 'resp/min',
    range: [22, 29],
    evidence: 'estimado',
    sources: ['ebell-nac-2020'],
    note: 'Taquipnea del caso ficticio, por debajo de 30 (no puntúa en CRB-65)',
  },
});

export const FIBROSIS_74 = defineParameters('cases.fibrosis74', {
  baseArcMm: {
    value: 345,
    unit: 'mm',
    range: [310, 360],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018'],
    note: 'Centro de la región más enferma de cada lado, por la piel: junto a la línea escapular',
  },
  baseHeightMm: {
    value: 18,
    unit: 'mm',
    range: [0, 25],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018'],
    note: 'Altura de su centro sobre la unión xifoesternal: la base',
  },
  baseWidthMm: { value: 180, unit: 'mm', range: [140, 200], evidence: 'estimado', sources: ['manolescu-fibrosis-2018'] },
  baseLengthMm: { value: 135, unit: 'mm', range: [90, 150], evidence: 'estimado', sources: ['manolescu-fibrosis-2018'] },
  baseGas: {
    value: 0.47,
    unit: '1',
    range: [0.3, 0.5],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018', 'rotondo-esclerosis-2025'],
    note:
      'Gas bajo la pleura de la base, elegido para que las zonas basales den grado 1 o 2 en su centro con líneas B que aún se distinguen. ' +
      'Con 0,37 las ventanas laterales y posteriores salían blancas enteras, que es el pulmón blanco del edema grave, no la fibrosis',
  },
  frontArcMm: {
    value: 230,
    unit: 'mm',
    range: [200, 250],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018'],
    note: 'La región menos enferma, por delante y al costado de la anterior',
  },
  frontHeightMm: { value: -8, unit: 'mm', range: [-20, 20], evidence: 'estimado', sources: ['manolescu-fibrosis-2018'] },
  frontWidthMm: { value: 215, unit: 'mm', range: [180, 230], evidence: 'estimado', sources: ['manolescu-fibrosis-2018'] },
  frontLengthMm: {
    value: 106,
    unit: 'mm',
    range: [90, 130],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018'],
    note: 'Deja sana la zona anterior superior: en la neumonía intersticial usual el vértice puede tener pleura lisa y líneas A',
  },
  frontGas: {
    value: 0.56,
    unit: '1',
    range: [0.45, 0.58],
    evidence: 'estimado',
    sources: ['manolescu-fibrosis-2018'],
    note: 'Elegido para que las zonas anterior inferior y lateral superior den líneas B separadas (grado 1) en su centro; en algún espacio llegan a 2',
  },
  severity: {
    value: 1,
    unit: '1',
    range: [0.8, 1],
    evidence: 'estimado',
    sources: ['rotondo-esclerosis-2025', 'buda-frecuencia-2021'],
    note:
      'Cuánta línea pleural se rompe. La irregularidad acompaña al 96 % de los patrones de neumonía intersticial usual de Rotondo 2025; ' +
      'ninguna fuente mide su amplitud',
  },
  heartRateBpm: {
    value: 88,
    unit: 'lpm',
    range: [70, 100],
    evidence: 'estimado',
    sources: ['meltzer-fpi-2008'],
    note: 'Caso ficticio',
  },
  respiratoryRateMin: {
    value: 22,
    unit: 'resp/min',
    range: [18, 26],
    evidence: 'estimado',
    sources: ['meltzer-fpi-2008'],
    note: 'Caso ficticio',
  },
});

export const PNEUMOTHORAX_23 = defineParameters('cases.pneumothorax23', {
  volumeMl: {
    value: 300,
    unit: 'mL',
    range: [250, 400],
    evidence: 'estimado',
    sources: ['lichtenstein-puntopulmonar-2000', 'volpicelli-neumotorax-2013'],
    note:
      'Aire en el lado derecho, elegido para que acostado el punto pulmonar quede en la línea axilar anterior: un neumotórax parcial, de los ' +
      'que la radiografía en decúbito no ve',
  },
  heartRateBpm: {
    value: 96,
    unit: 'lpm',
    range: [80, 115],
    evidence: 'estimado',
    sources: ['volpicelli-neumotorax-2013'],
    note: 'Dolor y ansiedad en un caso ficticio; no es a tensión',
  },
  respiratoryRateMin: {
    value: 22,
    unit: 'resp/min',
    range: [18, 26],
    evidence: 'estimado',
    sources: ['volpicelli-neumotorax-2013'],
    note: 'Caso ficticio',
  },
});

export const EMPYEMA_47 = defineParameters('cases.empyema47', {
  volumeMl: {
    value: 900,
    unit: 'mL',
    range: [500, 1400],
    evidence: 'estimado',
    sources: ['yang-derrame-1992', 'balik-derrame-2006'],
    note: 'Líquido en el lado derecho: bastante para verse de lado y por detrás y colapsar el pulmón que queda debajo',
  },
  septation: {
    value: 0.75,
    unit: '1',
    range: [0.7, 1],
    evidence: 'estimado',
    sources: ['yang-derrame-1992'],
    note: 'Fase fibrinopurulenta con depósito heterogéneo de fibrina. Índice del modelo calibrado en D4 y D6, no una proporción de volumen',
  },
  debris: {
    value: 1,
    unit: '1',
    range: [0.5, 1],
    evidence: 'estimado',
    sources: ['yang-derrame-1992'],
    note: 'Líquido turbio, con células y detrito',
  },
  heartRateBpm: {
    value: 104,
    unit: 'lpm',
    range: [90, 120],
    evidence: 'estimado',
    sources: ['ebell-nac-2020'],
    note: 'Taquicardia de la fiebre, en un caso ficticio',
  },
  respiratoryRateMin: {
    value: 24,
    unit: 'resp/min',
    range: [20, 28],
    evidence: 'estimado',
    sources: ['ebell-nac-2020'],
    note: 'Caso ficticio',
  },
});

export const ARDS_52 = defineParameters('cases.ards52', {
  frontArcMm: {
    value: 120,
    unit: 'mm',
    range: [100, 140],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008'],
    note: 'Centro de la región de delante de cada lado, por la piel desde la línea media: el pulmón que aún tiene aire, con agua en sus paredes',
  },
  frontHeightMm: { value: 60, unit: 'mm', range: [40, 80], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  frontWidthMm: { value: 210, unit: 'mm', range: [180, 230], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  frontLengthMm: { value: 160, unit: 'mm', range: [140, 180], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  frontGas: {
    value: 0.5,
    unit: '1',
    range: [0.46, 0.54],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008'],
    note: 'Gas subpleural de los territorios anteriores afectados antes de la variación local. Los respetados conservan la aireación de base (112).',
  },
  frontPatchMm: {
    value: 36,
    unit: 'mm',
    range: [25, 60],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008', 'muellermang-lobulillo-2017'],
    note: 'Paso entre grupos de lobulillos secundarios. Permite conservar la aireación en todo un espacio intercostal. Copetti describe la alternancia brusca sin medir su extensión.',
  },
  frontSparedFraction: {
    value: 0.4,
    unit: 'fracción',
    range: [0.2, 0.6],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008', 'volpicelli-consenso-2012'],
    note: 'Probabilidad de que un grupo conserve su aireación. Elegida para que coexistan territorios amplios con y sin lesión. La prevalencia por paciente no mide superficie.',
  },
  frontSeed: {
    value: 4329,
    unit: 'semilla',
    range: [0, 0xffffffff],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008', 'lichtenstein-blue-2008'],
    note: 'Realización fija del caso ficticio elegida por la alternancia anterolateral y la afectación bilateral en los cuatro puntos BLUE. Sin significado biológico.',
  },
  frontFocusMm: {
    value: 7,
    unit: 'mm',
    range: [4, 10],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008', 'demi-guias-2023'],
    note: 'Espesor máximo de los focos subpleurales anteriores. Ocupación alveolar de pocos milímetros, localmente mayor que el relieve intersticial. Sin umbral clínico de tamaño.',
  },
  frontSeverity: {
    value: 0.5,
    unit: '1',
    range: [0.2, 0.8],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008'],
    note:
      'Cuánta línea pleural se rompe por delante: anormal (gruesa, irregular) en los 18 pacientes de Copetti 2008, sin medir cuánto. Menos que ' +
      'por detrás: el daño es mayor en lo declive',
  },
  backArcMm: {
    value: 340,
    unit: 'mm',
    range: [320, 360],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008'],
    note: 'La región de atrás, declive con el paciente acostado: menos aire y la pleura rota a trechos',
  },
  backHeightMm: { value: 20, unit: 'mm', range: [0, 40], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  backWidthMm: { value: 130, unit: 'mm', range: [110, 150], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  backLengthMm: { value: 190, unit: 'mm', range: [160, 210], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  backGas: { value: 0.46, unit: '1', range: [0.4, 0.5], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  backSeverity: {
    value: 0.7,
    unit: '1',
    range: [0.5, 1],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008'],
    note: 'Cuánta línea pleural se rompe: anormal en los 18 pacientes de Copetti 2008, sin medir cuánto',
  },
  solidArcMm: {
    value: 315,
    unit: 'mm',
    range: [290, 340],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008', 'lichtenstein-sdra-2004'],
    note: 'Centro del pulmón sin aire de cada base: 83 % de los pacientes de Copetti 2008 lo tenían',
  },
  solidHeightMm: { value: -2, unit: 'mm', range: [-15, 15], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  solidWidthMm: { value: 80, unit: 'mm', range: [50, 100], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  solidLengthMm: { value: 50, unit: 'mm', range: [35, 65], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  solidThicknessMm: { value: 38, unit: 'mm', range: [25, 60], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  solidLeftShare: {
    value: 0.82,
    unit: '1',
    range: [0.6, 1],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008'],
    note: 'El de la izquierda, más pequeño: en este síndrome el daño no es parejo. Solo para que los dos lados no sean un espejo',
  },
  haloGas: { value: 0.45, unit: '1', range: [0.35, 0.5], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  adhesionArcMm: {
    value: 130,
    unit: 'mm',
    range: [110, 150],
    evidence: 'estimado',
    sources: ['copetti-sdra-2008', 'lichtenstein-blue-2008'],
    note:
      'Centro de la pleura pegada de cada lado. El deslizamiento falta o es menor en los 18 pacientes de Copetti 2008, y en ninguno de los 40 con ' +
      'edema cardiaco. Dónde y cuánto, sin cifra: aquí, por delante y de lado, que es donde lo busca el BLUE',
  },
  adhesionHeightMm: { value: 70, unit: 'mm', range: [50, 90], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  adhesionWidthMm: { value: 170, unit: 'mm', range: [130, 200], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  adhesionLengthMm: { value: 140, unit: 'mm', range: [120, 160], evidence: 'estimado', sources: ['copetti-sdra-2008'] },
  heartRateBpm: {
    value: 112,
    unit: 'lpm',
    range: [95, 130],
    evidence: 'estimado',
    sources: ['matthay-sdra-2024'],
    note: 'Taquicardia de la sepsis, en un caso ficticio',
  },
  respiratoryRateMin: {
    value: 30,
    unit: 'resp/min',
    range: [26, 36],
    evidence: 'estimado',
    sources: ['matthay-sdra-2024'],
    note: 'Caso ficticio',
  },
});

/** El neumotórax del paciente 5: parcial, en el lado derecho. */
export function pneumothoraxLesions(): LungLesions {
  return { pneumothorax: { rightMl: PNEUMOTHORAX_23.params.volumeMl.value, leftMl: 0 } };
}

/** El derrame complejo del paciente 6, en el lado derecho. */
export function empyemaLesions(): LungLesions {
  const p = EMPYEMA_47.params;
  return { effusion: { rightMl: p.volumeMl.value, leftMl: 0, septation: p.septation.value, debris: p.debris.value } };
}

/** La neumonía del paciente 3: lóbulo inferior derecho, con aire bronquial y algo de gas acinar. */
export function pneumoniaLesions(): LungLesions {
  const p = PNEUMONIA_58.params;
  return {
    consolidations: [
      {
        u: -p.arcMm.value,
        z: p.heightMm.value,
        radiusUMm: p.widthMm.value,
        radiusZMm: p.lengthMm.value,
        thicknessMm: p.thicknessMm.value,
        lobe: 'lower',
        haloGas: p.haloGas.value,
        acinarAir: p.acinarAir.value,
      },
    ],
  };
}

/** La fibrosis del paciente 4: en los dos lados, más en la base y por detrás. */
export function fibrosisLesions(): LungLesions {
  const p = FIBROSIS_74.params;
  return {
    fibrosis: [-1, 1].flatMap((side) => [
      {
        u: side * p.baseArcMm.value,
        z: p.baseHeightMm.value,
        radiusUMm: p.baseWidthMm.value,
        radiusZMm: p.baseLengthMm.value,
        severity: p.severity.value,
        gas: p.baseGas.value,
      },
      {
        u: side * p.frontArcMm.value,
        z: p.frontHeightMm.value,
        radiusUMm: p.frontWidthMm.value,
        radiusZMm: p.frontLengthMm.value,
        severity: p.severity.value,
        gas: p.frontGas.value,
      },
    ]),
  };
}

/** El síndrome de dificultad respiratoria del paciente 7: en los dos lados, con las pleuras pegadas por delante y pulmón sin aire en las bases. */
export function ardsLesions(): LungLesions {
  const p = ARDS_52.params;
  const sides = [-1, 1] as const;
  return {
    consolidations: sides.map((side) => {
      const k = side < 0 ? 1 : p.solidLeftShare.value;
      return {
        u: side * p.solidArcMm.value,
        z: p.solidHeightMm.value,
        radiusUMm: p.solidWidthMm.value * k,
        radiusZMm: p.solidLengthMm.value * k,
        thicknessMm: p.solidThicknessMm.value * k,
        lobe: 'lower',
        haloGas: p.haloGas.value,
      };
    }),
    adhesions: sides.map((side) => ({
      u: side * p.adhesionArcMm.value,
      z: p.adhesionHeightMm.value,
      radiusUMm: p.adhesionWidthMm.value,
      radiusZMm: p.adhesionLengthMm.value,
    })),
    fibrosis: sides.flatMap((side) => [
      {
        u: side * p.frontArcMm.value,
        z: p.frontHeightMm.value,
        radiusUMm: p.frontWidthMm.value,
        radiusZMm: p.frontLengthMm.value,
        severity: p.frontSeverity.value,
        acute: true,
        clusters: {
          spacingMm: p.frontPatchMm.value,
          sparedFraction: p.frontSparedFraction.value,
          seed: p.frontSeed.value,
          focusDepthMm: p.frontFocusMm.value,
        },
        gas: p.frontGas.value,
      },
      {
        u: side * p.backArcMm.value,
        z: p.backHeightMm.value,
        radiusUMm: p.backWidthMm.value,
        radiusZMm: p.backLengthMm.value,
        severity: p.backSeverity.value,
        acute: true,
        gas: p.backGas.value,
      },
    ]),
  };
}
