import { defineParameters } from '../core/evidence';
import type { HemodynamicInput } from '../physiology/hemodynamics';
import { defaultPatient, type PatientState } from '../physiology/patientState';
import { CASE_LIST, type CaseEntry } from './catalog';
import { EXPLAIN } from './explain';
import {
  ARDS_52,
  ardsLesions,
  EMPYEMA_47,
  empyemaLesions,
  FIBROSIS_74,
  fibrosisLesions,
  PNEUMONIA_58,
  pneumoniaLesions,
  PNEUMOTHORAX_23,
  pneumothoraxLesions,
} from './lesions';

/**
 * Pacientes virtuales (decisión 58; el primero de la fase 4 con enfermedad). Un caso es una causa —el estado del paciente y su
 * presión de llenado— y una ficha: nunca un número de líneas B ni un puntaje (guía §5). Las historias son ficticias.
 */
export interface Vital {
  /** Para la tira bajo el nombre: «SpO₂», «FR». */
  readonly short: string;
  readonly name: string;
  readonly value: string;
}

type Grade = 0 | 1 | 2 | 3;
/** Un grado LUS entre dos. */
export type GradeRange = readonly [min: Grade, max: Grade];

/**
 * Lo que el paciente enseña en unas zonas con la técnica correcta. Se mide recorriendo la zona entera (`e2e/peorEspacio.spec.ts`), no
 * solo su centro: es el examen que se pide.
 */
export interface ExpectedFinding {
  readonly zones: readonly string[];
  /** El grado de la zona: el de su peor espacio; null si no hay pulmón que puntuar (el aire del neumotórax). */
  readonly grade: GradeRange | null;
  /** Lo que da el centro, donde la sonda queda al tocar la zona, si puede no llegar a ese grado: ahí se ve menos de lo que hay. */
  readonly center?: GradeRange;
  readonly finding: string;
}

/** Lo que se ve en una zona y su grado no dice (los nombres de `SiteSign`, en `lus/protocols.ts`). */
export type ProofSign = 'noSliding' | 'lungPoint' | 'effusion' | 'complexEffusion';

/** Lo que hay que haber medido para afirmar el diagnóstico con la imagen; sin eso, acertar es haber leído la historia. */
export interface Proof {
  /** De esas zonas, cuántas con ese grado o más, o con ese signo. Hacen falta todos los grupos. */
  readonly needs: ReadonlyArray<
    { readonly zones: readonly string[]; readonly count: number } & ({ readonly grade: Grade } | { readonly sign: ProofSign })
  >;
  /** Qué falta y dónde está; se lee después de responder. */
  readonly missing: string;
}

export interface ClinicalCase extends CaseEntry {
  readonly history: readonly string[];
  /** Lo que se halla al explorarlo antes de la ecografía. */
  readonly examination?: string;
  readonly vitals: readonly Vital[];
  readonly task: string;
  /** La pregunta con que se concluye: una opción correcta y las que un clínico consideraría. */
  readonly question: {
    readonly prompt: string;
    readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
    readonly correct: string;
  };
  readonly expected: readonly ExpectedFinding[];
  readonly proof: Proof;
  /** Un estado nuevo en cada llamada. */
  patient(): PatientState;
  /** La presión que llena de agua el pulmón, ya en equilibrio al empezar; null, pulmón normal. */
  readonly filling: HemodynamicInput | null;
  /** Para el docente, o para el alumno al terminar: plegado hasta que se pide. */
  readonly answer: { readonly diagnosis: string; readonly findings: string; readonly limits: string };
  /** Por qué no cada una de las otras opciones, por su id: para mostrarlo después de responder. */
  readonly explain?: Readonly<Record<string, string>>;
}

/** Lo que del paciente 2 entra en el modelo. Los demás datos de su ficha son solo texto. */
export const DYSPNEA_66 = defineParameters('cases.dyspnea66', {
  pcwp: {
    value: 26.5,
    unit: 'mmHg',
    range: [25.5, 27.5],
    evidence: 'estimado',
    sources: ['imanishi-pcwp-2023', 'gargani-eacvi-2023'],
    note:
      'Presión de enclavamiento, sobre la bisagra de la FE reducida (25, Imanishi 2023). Elegida con la GPU real, sentado y con un ' +
      'clip en el centro de cada zona, como mide el alumno: las 8 zonas suman 28 (26–30 en 18 rondas), dentro del rango ' +
      'intercuartílico de Palazzuoli 2022 (32, RIC 27–38) y cerca de la mediana de Imanishi con PCWP ≥ 25 (24; máximo 35). A los 5 ' +
      'min de acostarlo, 34. Con 26 mmHg la suma es 22 y con 27, 37: medio mmHg la mueve de 6 a 9 líneas',
  },
  effusionRightMl: {
    value: 350,
    unit: 'mL',
    range: [200, 800],
    evidence: 'estimado',
    sources: ['morales-rull-derrame-2018', 'balik-derrame-2006', 'araujo-trepopnea-2012'],
    note:
      'Derrame pleural derecho del caso: en la IC aguda el derrame es bilateral en el 58 % y unilateral derecho en el 27 %, nunca ' +
      'al revés sin otra causa (Morales-Rull 2018), y la trepopnea sobre el lado derecho acompaña ese predominio (de Araujo 2012). ' +
      'El volumen, elegido con la GPU para que se vea en la zona posterior basal sin tapar las líneas B de las de encima, equivale ' +
      'a ≈ 18 mm de separación de las pleuras por la regla de Balik (V ≈ 20 · separación) [ESTIMACIÓN PROPIA]. Es el volumen que da esa ' +
      'separación: el líquido de la escena, contado en vóxeles, ocupa menos (249 mL sentado)',
  },
  effusionLeftMl: {
    value: 170,
    unit: 'mL',
    range: [100, 500],
    evidence: 'estimado',
    sources: ['morales-rull-derrame-2018', 'lindner-derrame-2020'],
    note:
      'Derrame izquierdo, la mitad del derecho: el bilateral de la IC es casi siempre asimétrico a favor del derecho ' +
      '(Morales-Rull 2018, Lindner 2020) [ESTIMACIÓN PROPIA]',
  },
  rap: {
    value: 10,
    unit: 'mmHg',
    range: [8, 16],
    evidence: 'estimado',
    sources: ['reddy-hfpef-2019'],
    note: 'Presión auricular derecha, alta por la congestión sistémica (edema de piernas); con 15 el reparto pide 24,5 mmHg de PCWP',
  },
  heartRateBpm: {
    value: 98,
    unit: 'lpm',
    range: [90, 110],
    evidence: 'estimado',
    sources: [],
    note: 'Taquicardia sinusal del caso ficticio: solo cambia el ritmo del corazón y de la imagen',
  },
  respiratoryRateMin: {
    value: 24,
    unit: 'resp/min',
    range: [22, 30],
    evidence: 'estimado',
    sources: [],
    note: 'Taquipnea del caso ficticio: solo cambia la cadencia del deslizamiento pleural',
  },
});

const P2 = DYSPNEA_66.params;
const P3 = PNEUMONIA_58.params;
const P4 = FIBROSIS_74.params;
const P5 = PNEUMOTHORAX_23.params;
const P6 = EMPYEMA_47.params;
const P7 = ARDS_52.params;

const DIAGNOSES = [
  { id: 'normal', label: 'Pulmón normal' },
  { id: 'edema', label: 'Insuficiencia cardiaca con edema pulmonar' },
  { id: 'pneumonia', label: 'Neumonía bacteriana' },
  { id: 'fibrosis', label: 'Enfermedad pulmonar intersticial' },
  { id: 'pneumothorax', label: 'Neumotórax' },
  { id: 'empyema', label: 'Derrame pleural complicado' },
  { id: 'ards', label: 'Síndrome de dificultad respiratoria aguda (SDRA)' },
  // sin paciente propio: con una opción por paciente, el último saldría por descarte
  { id: 'effusion', label: 'Derrame pleural simple' },
  { id: 'atelectasis', label: 'Atelectasia' },
] as const;
/** La misma lista para todos los pacientes: el orden y las opciones no delatan la respuesta. */
const QUESTION = (prompt: string, correct: (typeof DIAGNOSES)[number]['id']): ClinicalCase['question'] => ({
  prompt,
  options: DIAGNOSES,
  correct,
});
/** Las zonas de los dos lados con esos nombres (`lus/protocols.ts`). */
const ZONES = (...names: string[]): string[] => names.flatMap((n) => [`right-${n}`, `left-${n}`]);
const ALL = ZONES('ant-sup', 'ant-inf', 'lat-sup', 'lat-bas', 'post-sup', 'post-bas');
/** Síndrome intersticial difuso: dos zonas positivas o más en cada lado (Volpicelli 2026; la misma regla que `lus/protocols.ts`). */
const DIFFUSE: Proof['needs'] = (['right-', 'left-'] as const).map((side) => ({
  zones: ALL.filter((z) => z.startsWith(side)),
  grade: 1,
  count: 2,
}));

const entry = (id: string): CaseEntry => CASE_LIST.find((c) => c.id === id)!;

const CLINICAL_CASES: readonly ClinicalCase[] = [
  {
    ...entry('patient-1'),
    history: ['Voluntario asintomático, sin antecedentes patológicos.'],
    vitals: [
      { short: 'SpO₂', name: 'SpO₂, aire ambiente', value: '98 %' },
      { short: 'FR', name: 'Frecuencia respiratoria', value: '14/min' },
      { short: 'PA', name: 'Presión arterial', value: '122/76 mmHg' },
      { short: 'T', name: 'Temperatura', value: '36,5 °C' },
    ],
    task: 'Reconoce el patrón normal en las 12 zonas: es la referencia para los demás casos.',
    question: QUESTION('¿Cuál es el diagnóstico ecográfico?', 'normal'),
    expected: [
      {
        zones: ALL,
        grade: [0, 0],
        finding: 'Línea pleural fina y regular, con deslizamiento presente y líneas A; a lo sumo una línea B aislada.',
      },
    ],
    proof: {
      needs: [{ zones: ALL, grade: 0, count: ALL.length }],
      missing: 'Faltan zonas por explorar. El patrón normal exige las 12: una lesión focal puede estar justo en la que no se exploró.',
    },
    patient: defaultPatient,
    filling: null,
    answer: {
      diagnosis: 'Pulmón normal.',
      findings: 'Deslizamiento pleural presente y líneas A en todas las zonas; ninguna línea B o alguna aislada.',
      limits: 'el tórax se modela como un cilindro liso, sin el relieve de las mamas, los pectorales ni la cintura.',
    },
  },
  {
    ...entry('patient-2'),
    history: [
      'Varón. Disnea progresiva de 10 días de evolución, con ortopnea; pasó la última noche sentado y solo tolera el decúbito lateral derecho (trepopnea).',
      'Infarto agudo de miocardio hace 4 años. Abandono del tratamiento farmacológico hace 10 días, con aumento ponderal de 6 kg.',
    ],
    vitals: [
      { short: 'SpO₂', name: 'SpO₂, aire ambiente', value: '90 %' },
      { short: 'FR', name: 'Frecuencia respiratoria', value: `${P2.respiratoryRateMin.value}/min` },
      { short: 'PA', name: 'Presión arterial', value: '105/65 mmHg' },
      { short: 'T', name: 'Temperatura', value: '36,4 °C' },
      { short: 'FC', name: 'Frecuencia cardiaca', value: `${P2.heartRateBpm.value} lpm` },
    ],
    examination:
      'Ingurgitación yugular a 45°, tercer ruido (R3) y taquicardia. Crepitantes húmedos bibasales que no se modifican con la tos. En la base derecha, matidez a la percusión y abolición del murmullo vesicular. Edema con fóvea hasta las rodillas.',
    task: 'Explora las 12 zonas y determina la causa de la disnea.',
    question: QUESTION('¿Cuál es la causa más probable de la disnea?', 'edema'),
    expected: [
      {
        zones: ZONES('ant-sup', 'lat-sup'),
        grade: [0, 1],
        finding:
          'Escasas líneas B separadas (1–4 por campo), de predominio en el margen inferior de la zona: en los campos superiores hay menos agua pulmonar extravascular.',
      },
      {
        zones: ZONES('post-sup'),
        grade: [0, 2],
        finding:
          'Ninguna o escasas líneas B en los espacios superiores. En el último espacio de la zona, contiguo a la base, son múltiples y coalescentes.',
      },
      {
        zones: ZONES('ant-inf', 'lat-bas'),
        grade: [1, 2],
        finding:
          'Líneas B múltiples y separadas, bilaterales, con gradiente apicobasal. Desde el patrón septal (B7, separación de unos 7 mm) pueden progresar en las bases laterales al patrón en vidrio deslustrado (B3, 5–10 líneas finas por espacio a unos 3 mm entre sí).',
      },
      {
        zones: ZONES('post-bas'),
        grade: [1, 2],
        finding:
          'En sedestación pueden distinguirse líneas B finas y separadas (B3) por encima del derrame pleural. En los espacios más declives pueden ser coalescentes. El derrame es mayor a la derecha, con pulmón flotante. En un corte coronal desde la línea axilar posterior, orienta el haz hacia la columna. Si el líquido aporta ventana suficiente, el contorno vertebral se prolonga por encima del diafragma. A la izquierda, desplaza la sonda en sentido caudal y anterior para identificar el bazo y los vasos del hilio junto al polo superior renal.',
      },
    ],
    proof: {
      needs: DIFFUSE,
      missing:
        'El edema pulmonar cursa con tres o más líneas B por campo en al menos dos zonas de cada hemitórax, criterio que tu exploración aún no cumple. Empieza por las zonas inferiores: D2, D4, D6, I2, I4 e I6.',
    },
    patient: () => ({
      ...defaultPatient(),
      id: 'patient-2',
      label: 'Paciente 2',
      heartRateBpm: P2.heartRateBpm.value,
      respiratoryRateMin: P2.respiratoryRateMin.value,
      position: 'sitting',
      // el derrame es un dato del caso; a partir de ahí lo lleva el mando hemodinámico, que lo reabsorbe mucho más despacio que
      // las líneas B (`HeartFailureModel`)
      lesions: { effusion: { rightMl: P2.effusionRightMl.value, leftMl: P2.effusionLeftMl.value } },
    }),
    filling: { control: { kind: 'pcwp', mmHg: P2.pcwp.value }, phenotype: 'hfref', rapMmHg: P2.rap.value },
    answer: {
      diagnosis: 'Insuficiencia cardiaca descompensada con edema pulmonar cardiogénico.',
      findings:
        'Líneas B bilaterales, más numerosas y coalescentes hacia las bases, con línea pleural fina y deslizamiento conservado: síndrome intersticial difuso (dos o más zonas positivas por hemitórax). Con un clip por zona suelen ser positivas las inferiores, tanto anteriores como laterales y posteriores; en las superiores, casi solo si se busca el espacio más afectado. En las bases posteriores se añade derrame pleural, mayor a la derecha, con el pulmón flotando en su interior. El conjunto favorece el origen cardiogénico frente a la neumonía, que suele cursar con áreas respetadas, línea pleural irregular o consolidación. En decúbito las líneas B aumentan en minutos y en sedestación disminuyen: conviene explorar siempre en la misma postura. Con la descongestión (mando del docente), las líneas B se reducen en horas y el derrame tarda días en reabsorberse.',
      limits:
        'el caso asume una fracción de eyección reducida de origen isquémico; las líneas B no la determinan: se requiere un ecocardiograma. El corazón y la vena cava inferior corresponden a un adulto sano: no permiten valorar la función ventricular ni la congestión venosa. El derrame es anecoico, sin tabiques ni ecos internos, y con este volumen el pulmón que flota en él conserva la aireación: por encima de medio litro, la porción sumergida presenta atelectasia compresiva. El protocolo contabiliza las líneas B de esas zonas y consigna el derrame aparte.',
    },
  },
  {
    ...entry('patient-3'),
    history: [
      'Varón. Cuadro de 3 días de evolución, de inicio brusco, con escalofrío solemne y fiebre.',
      'Tos con expectoración herrumbrosa y dolor pleurítico en el hemitórax derecho; desde ayer, disnea de esfuerzo.',
      'Tabaquismo activo. Sin ortopnea, edema de extremidades inferiores ni aumento ponderal.',
    ],
    examination:
      'Base derecha: matidez, aumento de las vibraciones vocales, soplo tubárico y crepitantes. Sin edema ni ingurgitación yugular.',
    vitals: [
      { short: 'SpO₂', name: 'SpO₂, aire ambiente', value: '91 %' },
      { short: 'FR', name: 'Frecuencia respiratoria', value: `${P3.respiratoryRateMin.value}/min` },
      { short: 'PA', name: 'Presión arterial', value: '124/72 mmHg' },
      { short: 'T', name: 'Temperatura', value: '38,9 °C' },
      { short: 'FC', name: 'Frecuencia cardiaca', value: `${P3.heartRateBpm.value} lpm` },
    ],
    task: 'Explora las 12 zonas y determina la causa del dolor pleurítico.',
    question: QUESTION('¿Cuál es la causa más probable del dolor pleurítico?', 'pneumonia'),
    expected: [
      {
        zones: ['right-lat-bas', 'right-post-bas'],
        grade: [3, 3],
        finding:
          'Consolidación de ecogenicidad similar a la hepática (hepatización), con broncograma aéreo, focos hiperecogénicos puntiformes y margen profundo irregular (signo del desgarro).',
      },
      {
        zones: ['right-lat-sup', 'right-post-sup'],
        grade: [3, 3],
        center: [0, 1],
        finding:
          'En el centro y la parte superior, líneas A o escasas líneas B. En los espacios inferiores de la zona aparece la consolidación, como en la base. En D3 entra y sale del plano con la respiración.',
      },
      {
        zones: ['right-ant-sup', 'right-ant-inf'],
        grade: [0, 1],
        finding: 'Líneas A. En el límite axilar, contiguo a la consolidación, algunas líneas B separadas.',
      },
      {
        zones: ALL.filter((z) => z.startsWith('left-')),
        grade: [0, 0],
        finding: 'Líneas A; a lo sumo una línea B aislada.',
      },
    ],
    proof: {
      // vale cualquier zona donde se haya visto, también una de las de arriba si se llegó a su espacio más bajo
      needs: [{ zones: ['right-lat-sup', 'right-lat-bas', 'right-post-sup', 'right-post-bas'], grade: 3, count: 1 }],
      missing:
        'La consolidación, que no aparece en lo explorado. Se localiza en la base derecha, lateral y posterior: búscala en D4 y en D6.',
    },
    patient: () => ({
      ...defaultPatient(),
      id: 'patient-3',
      label: 'Paciente 3',
      heartRateBpm: P3.heartRateBpm.value,
      respiratoryRateMin: P3.respiratoryRateMin.value,
      position: 'sitting',
      lesions: pneumoniaLesions(),
    }),
    filling: null,
    answer: {
      diagnosis: 'Neumonía bacteriana del lóbulo inferior derecho.',
      findings:
        'Consolidación basal derecha con broncograma aéreo dinámico, margen profundo irregular y líneas B perilesionales. Algunos focos puntiformes de gas residual se desplazan con el parénquima. El aire bronquial avanza en la inspiración. La afectación es focal y unilateral. La exploración anterior puede pasar por alto la lesión. Hay que explorar las bases lateral y posterior.',
      limits:
        'la ecografía demuestra la consolidación, no el agente etiológico: el neumococo es el más probable por la clínica, y lo confirman los cultivos o el antígeno urinario. La atelectasia, el infarto pulmonar y la neoplasia también cursan con consolidación. No se representa el derrame paraneumónico pequeño que acompaña a la mitad de las neumonías, no hay Doppler, y el corazón y la vena cava inferior corresponden a un adulto sano.',
    },
  },
  {
    ...entry('patient-4'),
    history: [
      'Varón, exfumador (30 paquetes-año). Disnea de esfuerzo progresiva de 18 meses de evolución y tos seca.',
      'Recibió dos ciclos de tratamiento por sospecha de cardiopatía: aumento de la diuresis y pérdida de 2 kg, sin mejoría de la disnea.',
      'Sin ortopnea (duerme con una almohada) ni edema de extremidades inferiores.',
    ],
    examination:
      'Crepitantes secos, finos y teleinspiratorios bibasales (tipo velcro), que no se modifican con la tos. Acropaquia. Sin edema ni ingurgitación yugular.',
    vitals: [
      { short: 'SpO₂', name: 'SpO₂, aire ambiente (86 % con el esfuerzo)', value: '92 %' },
      { short: 'FR', name: 'Frecuencia respiratoria', value: `${P4.respiratoryRateMin.value}/min` },
      { short: 'PA', name: 'Presión arterial', value: '128/74 mmHg' },
      { short: 'T', name: 'Temperatura', value: '36,6 °C' },
      { short: 'FC', name: 'Frecuencia cardiaca', value: `${P4.heartRateBpm.value} lpm` },
    ],
    task: 'Explora las 12 zonas y determina la causa de la disnea.',
    question: QUESTION('¿Cuál es la causa más probable de la disnea?', 'fibrosis'),
    expected: [
      {
        zones: ZONES('lat-bas', 'post-bas'),
        grade: [1, 2],
        finding:
          'Líneas B de intensidad desigual, con atenuación distal variable y confluencia en los espacios más afectados. Línea pleural irregular, fragmentada y con retracciones, alternando con segmentos lisos.',
      },
      {
        zones: ZONES('post-sup'),
        grade: [1, 2],
        finding:
          'Líneas B de distribución heterogénea, con segmentos de pleura normal interpuestos: separadas en unos espacios y coalescentes en otros.',
      },
      {
        zones: ZONES('lat-sup'),
        grade: [1, 2],
        // el centro de D3 da tres líneas en unos clips y dos en otros
        center: [0, 1],
        finding:
          'Líneas B separadas en el centro y líneas A en la parte superior; en los espacios inferiores, numerosas y coalescentes. La distribución es heterogénea.',
      },
      {
        zones: ZONES('ant-inf'),
        grade: [1, 2],
        center: [0, 1],
        finding:
          'Escasas líneas B separadas en el centro; en otros espacios de la zona, más numerosas y coalescentes. La línea pleural ya es irregular.',
      },
      {
        zones: ZONES('ant-sup'),
        grade: [0, 1],
        finding: 'Patrón casi normal, con líneas A: área respetada. Las líneas B comienzan en su margen inferior.',
      },
    ],
    proof: {
      needs: DIFFUSE,
      missing:
        'Esta fibrosis cursa con tres o más líneas B por campo en al menos dos zonas de cada hemitórax, bajo una línea pleural irregular y fragmentada, criterio que tu exploración aún no cumple. Empieza por las bases: D4, D6, I4 e I6.',
    },
    patient: () => ({
      ...defaultPatient(),
      id: 'patient-4',
      label: 'Paciente 4',
      heartRateBpm: P4.heartRateBpm.value,
      respiratoryRateMin: P4.respiratoryRateMin.value,
      position: 'sitting',
      lesions: fibrosisLesions(),
    }),
    filling: null,
    answer: {
      diagnosis:
        'Enfermedad pulmonar intersticial fibrosante con patrón de neumonía intersticial usual; en este caso, fibrosis pulmonar idiopática.',
      findings:
        'Líneas B bilaterales de predominio posterior y basal, intercaladas con áreas respetadas. Nacen de una línea pleural irregular y fragmentada, con deslizamiento reducido. Su intensidad y nitidez son desiguales y algunas se atenúan en profundidad. La distribución no cambia con la postura. La ausencia de respuesta a los diuréticos y la evolución crónica apoyan el origen intersticial fibrosante.',
      limits:
        'el recuento y la longitud aparente de las líneas B por sí solos no distinguen fibrosis de edema. La longitud depende también de la frecuencia, la profundidad y la compensación de ganancia. Se requieren tomografía computarizada de alta resolución y evaluación multidisciplinaria. La extensión de las áreas respetadas es variable. El examen solo registra irregularidad pleural en parte de las zonas afectadas. El simulador ofrece una sola sonda y representa el corazón y la vena cava inferior de un adulto sano.',
    },
  },
  {
    ...entry('patient-5'),
    history: [
      'Varón de hábito asténico (1,88 m, 66 kg). Tabaquismo activo desde los 17 años.',
      'Hace 5 horas, en reposo, dolor torácico derecho punzante de inicio súbito; desde entonces, disnea leve.',
      'Sin fiebre, tos ni traumatismo. Sin episodios previos.',
    ],
    examination:
      'Disminución dudosa del murmullo vesicular en el campo superior derecho; percusión normal. Tráquea centrada, sin ingurgitación yugular.',
    vitals: [
      { short: 'SpO₂', name: 'SpO₂, aire ambiente', value: '96 %' },
      { short: 'FR', name: 'Frecuencia respiratoria', value: `${P5.respiratoryRateMin.value}/min` },
      { short: 'PA', name: 'Presión arterial', value: '126/78 mmHg' },
      { short: 'T', name: 'Temperatura', value: '36,6 °C' },
      { short: 'FC', name: 'Frecuencia cardiaca', value: `${P5.heartRateBpm.value} lpm` },
    ],
    task: 'Paciente en decúbito supino. Explora las regiones anterior y lateral, y compara ambos hemitórax.',
    question: QUESTION('¿Cuál es la causa más probable del dolor torácico?', 'pneumothorax'),
    expected: [
      {
        zones: ['right-ant-sup', 'right-ant-inf'],
        grade: null,
        finding:
          'Deslizamiento pleural abolido y líneas A, sin ninguna línea B. En modo M, signo de la estratosfera. No hay parénquima que puntuar: un 0 indicaría pulmón normal. Con la sonda paralela al espacio intercostal, en dirección a la axila aparece el punto pulmonar.',
      },
      {
        zones: ['right-lat-sup', 'right-lat-bas', 'right-post-sup', 'right-post-bas', ...ALL.filter((z) => z.startsWith('left-'))],
        grade: [0, 0],
        finding:
          'Deslizamiento pleural presente, con líneas A: el pulmón está en contacto con la pared. Es así en decúbito supino: en sedestación el aire asciende al vértice, y en la parte superior de D3 el deslizamiento también queda abolido.',
      },
    ],
    proof: {
      needs: [{ zones: ALL.filter((z) => z.startsWith('right-')), sign: 'lungPoint', count: 1 }],
      missing:
        'El punto pulmonar. La abolición del deslizamiento orienta a neumotórax, pero también ocurre con adherencias pleurales, apnea u obstrucción bronquial: lo confirma observar, en una misma imagen, la transición a pleura con deslizamiento. Se localiza en D2, junto a la línea axilar anterior: rota la sonda hasta dejarla paralela al espacio intercostal y avanza hacia la axila.',
    },
    patient: () => ({
      ...defaultPatient(),
      id: 'patient-5',
      label: 'Paciente 5',
      heartRateBpm: P5.heartRateBpm.value,
      respiratoryRateMin: P5.respiratoryRateMin.value,
      position: 'supine',
      // hábito asténico (1,88 m y 66 kg, IMC 18,7): la pared delgada del tórax de `chestWall.ts`
      habitus: { ...defaultPatient().habitus, chest: { build: 'thin', sex: 'male' } },
      lesions: pneumothoraxLesions(),
    }),
    filling: null,
    answer: {
      diagnosis: 'Neumotórax espontáneo primario derecho, parcial.',
      findings:
        'En la región anterior derecha, deslizamiento pleural abolido, líneas A y ausencia de pulso pulmonar; en el hemitórax izquierdo, deslizamiento presente. En decúbito supino el aire se acumula en la región anterior. Hacia la axila se identifica el punto pulmonar, donde el pulmón recupera el contacto con la pared en cada inspiración: es un signo específico de neumotórax. Su localización orienta sobre el tamaño: cuanto más posterior, mayor; en la línea axilar anterior corresponde a un neumotórax parcial.',
      limits:
        'la estimación del tamaño por el punto pulmonar es aproximada y no decide por sí sola el tratamiento, que depende también de los síntomas. El modelo no incluye enfisema subcutáneo ni bullas, que simulan o enmascaran el cuadro, ni neumotórax a tensión, y el pulmón colapsado conserva toda su aireación. El corazón y la vena cava inferior corresponden a un adulto sano.',
    },
  },
  {
    ...entry('patient-6'),
    history: [
      'Mujer con diabetes mellitus. Hace 9 días, fiebre y tos; la radiografía de tórax mostró una opacidad basal derecha.',
      'Tras 7 días de tratamiento con buena adherencia, persisten la fiebre vespertina, la diaforesis y el dolor pleurítico derecho.',
      'Hiporexia y pérdida ponderal de 3 kg.',
    ],
    examination:
      'Base derecha: matidez y abolición del murmullo vesicular, con soplo pleurítico en el límite superior. Mal estado dentario. Sin edema ni ingurgitación yugular.',
    vitals: [
      { short: 'SpO₂', name: 'SpO₂, aire ambiente', value: '93 %' },
      { short: 'FR', name: 'Frecuencia respiratoria', value: `${P6.respiratoryRateMin.value}/min` },
      { short: 'PA', name: 'Presión arterial', value: '112/68 mmHg' },
      { short: 'T', name: 'Temperatura', value: '38,6 °C' },
      { short: 'FC', name: 'Frecuencia cardiaca', value: `${P6.heartRateBpm.value} lpm` },
    ],
    task: 'Explora las 12 zonas y determina la causa de la fiebre persistente.',
    question: QUESTION('¿Cuál es la causa más probable de la fiebre persistente?', 'empyema'),
    expected: [
      {
        zones: ['right-post-bas'],
        grade: [3, 3],
        center: [0, 3],
        finding:
          'Derrame pleural complejo con ecos finos en suspensión. Los tabiques de fibrina, finos y curvos, se unen y delimitan lóculos desiguales. Ondulan con la respiración y el latido. El pulmón subyacente presenta atelectasia compresiva. Con la sonda paralela al espacio intercostal se definen mejor los lóculos. Desde la línea axilar posterior, en un corte coronal a través del líquido, busca la prolongación del contorno vertebral festoneado y su sombra acústica por encima del diafragma.',
      },
      {
        zones: ['right-lat-bas'],
        grade: [0, 1],
        finding:
          'En los espacios inferiores, el margen del mismo derrame, con tabiques y ecos internos. El pulmón visible en esta zona conserva la aireación.',
      },
      {
        zones: ['right-post-sup'],
        grade: [0, 3],
        finding: 'En los espacios superiores, líneas A. En los inferiores se alcanza el límite superior del derrame.',
      },
      {
        zones: ['right-ant-sup', 'right-ant-inf', 'right-lat-sup', ...ALL.filter((z) => z.startsWith('left-'))],
        grade: [0, 0],
        finding: 'Deslizamiento pleural presente, con líneas A.',
      },
    ],
    proof: {
      needs: [{ zones: ['right-lat-bas', 'right-post-sup', 'right-post-bas'], sign: 'complexEffusion', count: 1 }],
      missing:
        'La caracterización del derrame, visible en D6 y en D4. Explóralo con la sonda paralela al espacio intercostal hasta identificar los tabiques o los ecos internos, que lo diferencian de un derrame simple.',
    },
    patient: () => ({
      ...defaultPatient(),
      id: 'patient-6',
      label: 'Paciente 6',
      heartRateBpm: P6.heartRateBpm.value,
      respiratoryRateMin: P6.respiratoryRateMin.value,
      position: 'sitting',
      lesions: empyemaLesions(),
    }),
    filling: null,
    answer: {
      diagnosis: 'Derrame paraneumónico complicado, probable empiema.',
      findings:
        'Derrame pleural en la base derecha, lateral y posterior, con tabiques de fibrina y ecos en suspensión, y atelectasia compresiva del pulmón subyacente. Los tabiques indican exudado: un trasudado, como el de la insuficiencia cardiaca, puede contener ecos finos, pero no tabiques. Con fiebre persistente están indicados la toracocentesis precoz y, casi siempre, el drenaje pleural: el tratamiento antibiótico aislado es insuficiente. El resto del parénquima es normal.',
      limits:
        'la ecografía demuestra un derrame complejo, no su carácter purulento, que establecen la toracocentesis, el pH y el cultivo. Un derrame anecoico tampoco garantiza que sea simple. El modelo no representa engrosamiento pleural, colecciones loculadas a distancia de la base ni restricción del movimiento pulmonar, y la consolidación neumónica se confunde aquí con la atelectasia compresiva. El corazón y la vena cava inferior corresponden a un adulto sano.',
    },
  },
  {
    ...entry('patient-7'),
    history: [
      'Mujer. Ingresada hace 2 días por pielonefritis aguda con bacteriemia; presentó hipotensión y requirió reanimación con cristaloides.',
      'Fiebre en descenso; desde anoche, disnea progresiva en reposo.',
      'Previamente sana: sin antecedentes cardiopulmonares ni tabaquismo.',
    ],
    examination:
      'Uso de musculatura accesoria. Crepitantes bilaterales. Sin edema de extremidades inferiores ni ingurgitación yugular. Ecocardiograma de hoy: función sistólica conservada y presiones de llenado normales.',
    vitals: [
      { short: 'SpO₂', name: 'SpO₂, cánula nasal de alto flujo (FiO₂ 0,6)', value: '91 %' },
      { short: 'FR', name: 'Frecuencia respiratoria', value: `${P7.respiratoryRateMin.value}/min` },
      { short: 'PA', name: 'Presión arterial', value: '104/60 mmHg' },
      { short: 'T', name: 'Temperatura', value: '37,9 °C' },
      { short: 'FC', name: 'Frecuencia cardiaca', value: `${P7.heartRateBpm.value} lpm` },
    ],
    task: 'Paciente en decúbito supino. Explora las 12 zonas y determina la causa de la disnea.',
    question: QUESTION('¿Cuál es la causa más probable de la disnea?', 'ards'),
    expected: [
      {
        zones: ZONES('ant-sup', 'ant-inf', 'lat-sup'),
        grade: [1, 2],
        finding:
          'Áreas respetadas con línea pleural regular, líneas A y ausencia de líneas B alternan bruscamente con áreas de líneas B múltiples o coalescentes. En las regiones anteriores afectadas hay pequeñas consolidaciones subpleurales y abolición del deslizamiento.',
      },
      {
        zones: ZONES('lat-bas'),
        grade: [2, 3],
        center: [1, 2],
        finding:
          'Predominan las líneas B coalescentes, con fragmentación de la línea pleural y deslizamiento reducido o abolido. Hacia la región posterior derecha se identifica consolidación.',
      },
      {
        zones: ZONES('post-sup'),
        grade: [3, 3],
        center: [1, 2],
        finding: 'Líneas B coalescentes y línea pleural fragmentada. En el último espacio se alcanza la consolidación basal.',
      },
      {
        zones: ZONES('post-bas'),
        grade: [3, 3],
        finding:
          'Consolidación bilateral, de ecogenicidad similar a la hepática: en decúbito supino es la región declive, donde predomina la pérdida de aireación. A la izquierda, sigue el diafragma hacia la línea axilar posterior y explora en sentido caudal para distinguir la consolidación del bazo, homogéneo, con vasos en el hilio y adyacente al riñón izquierdo.',
      },
    ],
    proof: {
      needs: [...DIFFUSE, { zones: ZONES('ant-sup', 'ant-inf', 'lat-sup', 'lat-bas'), sign: 'noSliding', count: 1 }],
      missing:
        'Busca tres o más líneas B por campo en al menos dos zonas de cada hemitórax y valora el deslizamiento pleural. Si solo identificas líneas A, desplaza la sonda dentro de la zona y compara los espacios intercostales adyacentes en D1, D2, I1 e I2.',
    },
    patient: () => ({
      ...defaultPatient(),
      id: 'patient-7',
      label: 'Paciente 7',
      heartRateBpm: P7.heartRateBpm.value,
      respiratoryRateMin: P7.respiratoryRateMin.value,
      position: 'supine',
      lesions: ardsLesions(),
    }),
    filling: null,
    answer: {
      diagnosis: 'Síndrome de dificultad respiratoria aguda (SDRA) secundario a sepsis de origen urinario.',
      findings:
        'La transición entre áreas respetadas con líneas A y áreas con líneas B densas puede verse en una misma ventana. En las áreas afectadas la línea pleural es irregular, de mayor grosor aparente y con interrupciones segmentarias. Hay pequeñas consolidaciones subpleurales anteriores y consolidaciones extensas en ambas bases posteriores. En el edema cardiogénico suele predominar una distribución más homogénea con gradiente gravitacional, línea pleural regular y deslizamiento conservado. Aquí las adherencias inflamatorias anulan el deslizamiento anterior. Las líneas B excluyen neumotórax en los puntos donde se observan. El perfil B′ del protocolo BLUE orienta a neumonía. El algoritmo carece de una rama específica para el SDRA. El contexto de sepsis e hipoxemia orienta el diagnóstico.',
      limits:
        'la ecografía no establece el diagnóstico por sí sola. Se requieren un inicio en menos de una semana, un factor desencadenante, la valoración del grado de hipoxemia y descartar el origen cardiaco. El grosor aparente de la línea pleural depende de la sonda y de la profundidad. Un área con aireación conservada puede quedar dentro de una adherencia y presentar deslizamiento abolido. El caso no incluye derrame pleural y el corazón y la vena cava inferior corresponden a un adulto sano.',
    },
  },
];

export const CASES: readonly ClinicalCase[] = CLINICAL_CASES.map((c) => ({ ...c, explain: EXPLAIN[c.id] }));

export function caseById(id: string): ClinicalCase {
  const c = CASES.find((x) => x.id === id);
  if (!c) throw new Error(`Paciente desconocido: ${id}`);
  return c;
}
