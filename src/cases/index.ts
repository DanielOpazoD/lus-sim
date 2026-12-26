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
    history: ['Voluntario sin síntomas ni enfermedad conocida.'],
    vitals: [
      { short: 'SpO₂', name: 'SpO₂, aire ambiente', value: '98 %' },
      { short: 'FR', name: 'Frecuencia respiratoria', value: '14/min' },
      { short: 'PA', name: 'Presión arterial', value: '122/76 mmHg' },
      { short: 'T', name: 'Temperatura', value: '36,5 °C' },
    ],
    task: 'Reconoce la imagen normal en las 12 zonas: te servirá para comparar.',
    question: QUESTION('¿Cómo es este pulmón?', 'normal'),
    expected: [{ zones: ALL, grade: [0, 0], finding: 'Pleura fina que se desliza y líneas A; a lo sumo una línea B aislada.' }],
    proof: {
      needs: [{ zones: ALL, grade: 0, count: ALL.length }],
      missing: 'Las demás zonas. Para decir que el pulmón es normal hay que medir las 12: un foco puede estar justo en la que falta.',
    },
    patient: defaultPatient,
    filling: null,
    answer: {
      diagnosis: 'Pulmón normal.',
      findings: 'Deslizamiento pleural y líneas A en todas las zonas; ninguna línea B o alguna aislada.',
      limits: 'El tórax es un cilindro liso: faltan las mamas, los pectorales y la cintura.',
    },
  },
  {
    ...entry('patient-2'),
    history: [
      'Varón. Falta de aire que empeora desde hace 10 días; anoche durmió sentado y solo aguanta tumbado sobre el lado derecho.',
      'Infarto hace 4 años. Dejó sus medicamentos hace 10 días y ha subido 6 kg.',
    ],
    vitals: [
      { short: 'SpO₂', name: 'SpO₂, aire ambiente', value: '90 %' },
      { short: 'FR', name: 'Frecuencia respiratoria', value: `${P2.respiratoryRateMin.value}/min` },
      { short: 'PA', name: 'Presión arterial', value: '105/65 mmHg' },
      { short: 'T', name: 'Temperatura', value: '36,4 °C' },
      { short: 'FC', name: 'Frecuencia cardiaca', value: `${P2.heartRateBpm.value} lpm` },
    ],
    examination:
      'Ingurgitación yugular a 45°, tercer ruido y pulso rápido. Crépitos húmedos en las dos bases, que no se aclaran al toser. En ' +
      'la base derecha, matidez a la percusión y murmullo vesicular abolido. Edema con fóvea hasta las rodillas.',
    task: 'Explora las 12 zonas y decide qué explica su falta de aire.',
    question: QUESTION('¿Qué explica su falta de aire?', 'edema'),
    expected: [
      {
        zones: ZONES('ant-sup', 'lat-sup'),
        grade: [0, 1],
        finding: 'Pocas líneas B separadas (1–4 por campo), más hacia el borde de abajo de la zona: arriba el pulmón aún está casi seco.',
      },
      {
        zones: ZONES('post-sup'),
        grade: [0, 2],
        finding: 'Arriba, pocas líneas B o ninguna. En el último espacio de la zona, ya junto a la base, son múltiples y se juntan.',
      },
      {
        zones: ZONES('ant-inf', 'lat-bas'),
        grade: [1, 2],
        finding: 'Líneas B múltiples y separadas (3–7 por campo), en los dos lados: más abajo, más líneas.',
      },
      {
        zones: ZONES('post-bas'),
        grade: [1, 2],
        finding:
          'Lo más mojado del tórax: líneas B múltiples, en algún espacio muy juntas, y, en la parte declive, líquido pleural —más a la ' +
          'derecha— con el pulmón que flota dentro. Explóralas sentado.',
      },
    ],
    proof: {
      needs: DIFFUSE,
      missing:
        'El edema da líneas B, tres o más por campo, en al menos dos zonas de cada lado, y lo que mediste aún no lo cumple. Empieza ' +
        'por las de abajo: D2, D4, D6, I2, I4 e I6.',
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
      diagnosis: 'Insuficiencia cardiaca descompensada: edema pulmonar.',
      findings:
        'Líneas B a los dos lados, más y más juntas hacia las bases, con pleura fina y deslizamiento conservado: síndrome ' +
        'intersticial difuso (dos o más zonas positivas por lado). Con un clip por zona suelen ser positivas las de abajo, por ' +
        'delante, de lado y por detrás; arriba, casi solo si buscas el peor espacio. En las bases posteriores hay además líquido ' +
        'pleural, mayor a la derecha, con el pulmón flotando dentro. Apoya un origen cardiaco frente a una neumonía, que suele ' +
        'dejar zonas sanas, pleura irregular o consolidación. Al acostarlo aparecen más líneas en unos minutos, y al sentarlo se ' +
        'aclaran: la postura cambia lo que se ve, así que explora siempre igual. Si lo descongestionas con el mando, las líneas B ' +
        'caen en horas y el derrame tarda días: no esperes que bajen a la vez.',
      limits:
        'el caso supone una fracción de eyección reducida por el infarto; las líneas B no lo dicen, hace falta un ecocardiograma. ' +
        'El corazón y la vena cava son los de un adulto sano: no sirven para valorar la función cardiaca ni la congestión venosa. ' +
        'El derrame no tiene tabiques ni ecos en su interior, y con este volumen el pulmón que flota dentro conserva el aire: en uno ' +
        'de más de medio litro, la parte sumergida se colapsa. El protocolo cuenta las líneas B de esas zonas y anota el derrame aparte.',
    },
  },
  {
    ...entry('patient-3'),
    history: [
      'Varón. Hace 3 días, escalofrío intenso y fiebre de comienzo brusco.',
      'Tos con esputo herrumbroso y dolor en el costado derecho al inspirar; desde ayer le falta el aire al caminar.',
      'Fumador. Duerme acostado, no se le hinchan las piernas y no ha subido de peso.',
    ],
    examination: 'Base derecha: matidez, vibraciones vocales aumentadas, soplo tubárico y crepitantes. Sin edema ni ingurgitación yugular.',
    vitals: [
      { short: 'SpO₂', name: 'SpO₂, aire ambiente', value: '91 %' },
      { short: 'FR', name: 'Frecuencia respiratoria', value: `${P3.respiratoryRateMin.value}/min` },
      { short: 'PA', name: 'Presión arterial', value: '124/72 mmHg' },
      { short: 'T', name: 'Temperatura', value: '38,9 °C' },
      { short: 'FC', name: 'Frecuencia cardiaca', value: `${P3.heartRateBpm.value} lpm` },
    ],
    task: 'Explora las 12 zonas y decide qué explica su dolor.',
    question: QUESTION('¿Qué explica su dolor?', 'pneumonia'),
    expected: [
      {
        zones: ['right-lat-bas', 'right-post-bas'],
        grade: [3, 3],
        finding: 'Pulmón sin aire, gris como el hígado, con aire en los bronquios y el borde profundo irregular.',
      },
      {
        zones: ['right-lat-sup', 'right-post-sup'],
        grade: [3, 3],
        center: [0, 1],
        finding:
          'Arriba y en el centro, líneas A o algunas líneas B. En los espacios más bajos de la zona asoma la lesión: pulmón sin aire, como ' +
          'en la base. En D3 entra y sale de la imagen al respirar.',
      },
      {
        zones: ['right-ant-sup', 'right-ant-inf'],
        grade: [0, 1],
        finding: 'Líneas A. En el borde de la axila, junto a la neumonía, algunas líneas B separadas.',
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
      missing: 'El pulmón sin aire, que en lo que mediste no se ve. Está en la base derecha, de lado y por detrás: búscalo en D4 y en D6.',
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
        'Pulmón sin aire en la base derecha, de lado y por detrás: es gris como el hígado, pero dentro se ve el aire de los bronquios. ' +
        'Su borde profundo es irregular y alrededor hay líneas B. El resto del pulmón es normal: es un foco de un solo lado, al revés ' +
        'que el edema cardiaco. Por delante es casi normal: sin mirar el costado y la espalda se escapa.',
      limits:
        'la ecografía muestra la consolidación, no el germen: el neumococo es el más probable por la historia, y lo confirman los ' +
        'cultivos o el antígeno. Una atelectasia, un infarto pulmonar o un tumor también dan pulmón sin aire. Falta el derrame pequeño que ' +
        'acompaña a la mitad de las neumonías, no hay Doppler y el corazón y la vena cava son los de un adulto sano.',
    },
  },
  {
    ...entry('patient-4'),
    history: [
      'Varón, exfumador (30 paquetes-año). Desde hace año y medio le falta el aire al caminar, cada vez más, y tiene tos seca.',
      'Lo trataron dos veces «del corazón»: orinó más y perdió 2 kg, pero siguió igual.',
      'Duerme con una almohada. No se le hinchan las piernas.',
    ],
    examination:
      'Crépitos secos y finos al final de la inspiración en las dos bases, que no cambian al toser. Dedos en palillo de tambor. Sin ' +
      'edema ni ingurgitación yugular.',
    vitals: [
      { short: 'SpO₂', name: 'SpO₂, aire ambiente (86 % al caminar)', value: '92 %' },
      { short: 'FR', name: 'Frecuencia respiratoria', value: `${P4.respiratoryRateMin.value}/min` },
      { short: 'PA', name: 'Presión arterial', value: '128/74 mmHg' },
      { short: 'T', name: 'Temperatura', value: '36,6 °C' },
      { short: 'FC', name: 'Frecuencia cardiaca', value: `${P4.heartRateBpm.value} lpm` },
    ],
    task: 'Explora las 12 zonas y decide qué explica su falta de aire.',
    question: QUESTION('¿Qué explica su falta de aire?', 'fibrosis'),
    expected: [
      {
        zones: ZONES('lat-bas', 'post-bas'),
        grade: [1, 2],
        finding:
          'Líneas B juntas: grado 2 en el peor espacio. La línea pleural se rompe y se hunde a trechos: en algún espacio se ve lisa, así que ' +
          'recorre la zona.',
      },
      {
        zones: ZONES('post-sup'),
        grade: [1, 2],
        finding:
          'Líneas B repartidas de forma desigual, con tramos de pleura normal entre ellas: separadas en unos espacios y juntas en otros.',
      },
      {
        zones: ZONES('lat-sup'),
        grade: [1, 2],
        // el centro de D3 da tres líneas en unos clips y dos en otros
        center: [0, 1],
        finding:
          'Líneas B separadas en el centro y líneas A en lo más alto; en los espacios de abajo, muchas y juntas. El reparto es desigual.',
      },
      {
        zones: ZONES('ant-inf'),
        grade: [1, 2],
        center: [0, 1],
        finding: 'Pocas líneas B separadas en el centro; en otros espacios de la zona, más y más juntas. La pleura ya es irregular.',
      },
      {
        zones: ZONES('ant-sup'),
        grade: [0, 1],
        finding: 'Casi normal, con líneas A: una zona respetada. En su borde de abajo empiezan las líneas B.',
      },
    ],
    proof: {
      needs: DIFFUSE,
      missing:
        'Esta fibrosis da líneas B, tres o más por campo, en al menos dos zonas de cada lado, bajo una línea pleural rota a trechos, y lo que ' +
        'mediste aún no lo cumple. Empieza por las bases: D4, D6, I4 e I6.',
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
      diagnosis: 'Enfermedad pulmonar intersticial fibrosante: patrón de neumonía intersticial usual, aquí fibrosis pulmonar idiopática.',
      findings:
        'Líneas B en los dos lados, sobre todo en las bases y por detrás, con zonas respetadas entre ellas y arriba. La línea pleural ' +
        'es irregular y se rompe a trechos, en los dos lados. No cambian con la postura ni con el tratamiento del corazón. El número de líneas B no la distingue del ' +
        'edema: lo hacen la pleura, el reparto y la evolución.',
      limits:
        'el diagnóstico no lo da la ecografía: hacen falta una tomografía de alta resolución y un equipo de varias especialidades. Las ' +
        'fuentes no coinciden en si hay zonas respetadas; este caso las tiene. El examen solo marca «pleura irregular» en parte de las ' +
        'zonas que la tienen, y no más en las bases: que no la marque no la descarta. El modelo no reduce el deslizamiento de la pleura en las ' +
        'bases ni cambia las líneas B con la frecuencia de la sonda, y el corazón y la vena cava son los de un adulto sano.',
    },
  },
  {
    ...entry('patient-5'),
    history: [
      'Varón, delgado y alto (1,88 m, 66 kg). Fuma desde los 17 años.',
      'Hace 5 horas, sentado en clase, un dolor punzante de golpe en el lado derecho; desde entonces le falta un poco el aire.',
      'Sin fiebre, tos ni golpes. Nunca le había pasado.',
    ],
    examination: 'Murmullo vesicular quizá más débil arriba a la derecha; percusión normal. Tráquea centrada, sin ingurgitación yugular.',
    vitals: [
      { short: 'SpO₂', name: 'SpO₂, aire ambiente', value: '96 %' },
      { short: 'FR', name: 'Frecuencia respiratoria', value: `${P5.respiratoryRateMin.value}/min` },
      { short: 'PA', name: 'Presión arterial', value: '126/78 mmHg' },
      { short: 'T', name: 'Temperatura', value: '36,6 °C' },
      { short: 'FC', name: 'Frecuencia cardiaca', value: `${P5.heartRateBpm.value} lpm` },
    ],
    task: 'Está acostado. Explora por delante y de lado, y compara los dos lados.',
    question: QUESTION('¿Qué explica su dolor?', 'pneumothorax'),
    expected: [
      {
        zones: ['right-ant-sup', 'right-ant-inf'],
        grade: null,
        finding:
          'La pleura no se desliza y hay líneas A sin ninguna línea B. En modo M, franjas quietas de arriba abajo. Aquí no hay pulmón que puntuar: ' +
          'un 0 diría que está sano. Al girar la sonda a lo largo del espacio, hacia la axila aparece el punto pulmonar.',
      },
      {
        zones: ['right-lat-sup', 'right-lat-bas', 'right-post-sup', 'right-post-bas', ...ALL.filter((z) => z.startsWith('left-'))],
        grade: [0, 0],
        finding:
          'La pleura se desliza, con líneas A: aquí el pulmón toca la pared. Es así acostado: si se sienta, el aire sube al vértice, y arriba, en ' +
          'D3, la pleura también se queda quieta.',
      },
    ],
    proof: {
      needs: [{ zones: ALL.filter((z) => z.startsWith('right-')), sign: 'lungPoint', count: 1 }],
      missing:
        'El punto pulmonar. Que la pleura no se deslice lo hace pensar, pero también pasa con adherencias, en una apnea o con el bronquio tapado: ' +
        'lo que lo confirma es ver, en la misma imagen, dónde vuelve a deslizarse. Está en D2, junto a la línea axilar anterior: gira la sonda a ' +
        'lo largo del espacio y avanza hacia la axila.',
    },
    patient: () => ({
      ...defaultPatient(),
      id: 'patient-5',
      label: 'Paciente 5',
      heartRateBpm: P5.heartRateBpm.value,
      respiratoryRateMin: P5.respiratoryRateMin.value,
      position: 'supine',
      lesions: pneumothoraxLesions(),
    }),
    filling: null,
    answer: {
      diagnosis: 'Neumotórax espontáneo primario derecho, parcial.',
      findings:
        'Por delante, a la derecha, la pleura está quieta, solo hay líneas A y falta el pulso pulmonar; en el lado izquierdo se desliza. El aire sube: ' +
        'acostado se junta por delante. Hacia la axila está el punto pulmonar, donde el pulmón vuelve a tocar la pared en cada inspiración: ' +
        'con él, el diagnóstico es seguro. Su lugar habla del tamaño: cuanto más atrás, mayor; aquí, en la línea axilar anterior, es parcial.',
      limits:
        'el tamaño que da el punto pulmonar es aproximado, y no decide solo el tratamiento: cuentan los síntomas. El modelo no tiene enfisema ' +
        'subcutáneo ni bullas, que imitan o esconden este cuadro, ni un neumotórax a tensión, y el pulmón colapsado conserva todo su aire. ' +
        'El corazón y la vena cava son los de un adulto sano.',
    },
  },
  {
    ...entry('patient-6'),
    history: [
      'Mujer con diabetes. Hace 9 días, fiebre y tos: la radiografía mostró una mancha en la base derecha.',
      'Lleva una semana de tratamiento, bien tomado, y la fiebre vuelve cada tarde, con sudores y dolor en el costado derecho.',
      'Come poco y ha perdido 3 kg.',
    ],
    examination:
      'Base derecha: matidez y murmullo abolido; por encima, un soplo. Dientes en mal estado. Sin edema ni ingurgitación yugular.',
    vitals: [
      { short: 'SpO₂', name: 'SpO₂, aire ambiente', value: '93 %' },
      { short: 'FR', name: 'Frecuencia respiratoria', value: `${P6.respiratoryRateMin.value}/min` },
      { short: 'PA', name: 'Presión arterial', value: '112/68 mmHg' },
      { short: 'T', name: 'Temperatura', value: '38,6 °C' },
      { short: 'FC', name: 'Frecuencia cardiaca', value: `${P6.heartRateBpm.value} lpm` },
    ],
    task: 'Explora las 12 zonas y decide por qué sigue con fiebre.',
    question: QUESTION('¿Por qué sigue con fiebre?', 'empyema'),
    expected: [
      {
        zones: ['right-post-bas'],
        grade: [3, 3],
        center: [0, 3],
        finding:
          'Una banda oscura entre la pared y el pulmón que no es negra del todo: lleva ecos finos, y tabiques que la cruzan y se mueven al respirar. ' +
          'El pulmón de debajo, comprimido, ha perdido el aire. Gira la sonda a lo largo del espacio: se ven mejor las celdas.',
      },
      {
        zones: ['right-lat-bas'],
        grade: [0, 1],
        finding:
          'En los espacios de abajo, el borde del mismo derrame, con sus tabiques y sus ecos finos. El pulmón que asoma aquí aún tiene aire.',
      },
      {
        zones: ['right-post-sup'],
        grade: [0, 3],
        finding: 'Arriba, líneas A. En los espacios más bajos llega el borde de arriba del líquido.',
      },
      {
        zones: ['right-ant-sup', 'right-ant-inf', 'right-lat-sup', ...ALL.filter((z) => z.startsWith('left-'))],
        grade: [0, 0],
        finding: 'La pleura se desliza, con líneas A.',
      },
    ],
    proof: {
      needs: [{ zones: ['right-lat-bas', 'right-post-sup', 'right-post-bas'], sign: 'complexEffusion', count: 1 }],
      missing:
        'Lo que lleva dentro el líquido. En D6 y en D4 hay un derrame: míralo a lo largo del espacio, con la sonda girada, hasta ver los tabiques ' +
        'o los ecos finos. Son los que dicen que no es un derrame simple.',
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
        'En la base derecha, de lado y por detrás, un derrame con tabiques de fibrina y ecos en suspensión, y debajo el pulmón comprimido, sin aire. ' +
        'Son los tabiques los que dicen exudado: un trasudado, como el de la insuficiencia cardiaca, puede llevar ecos finos, pero no tabiques. Con fiebre que no cede, hay que ' +
        'puncionarlo ya y casi siempre drenarlo: el antibiótico solo no basta. El resto del pulmón es normal.',
      limits:
        'la ecografía dice que el derrame es complejo, no que tenga pus: eso lo dicen la punción, el pH y el cultivo. Que un derrame sea negro tampoco ' +
        'asegura que sea simple. El modelo no engrosa la pleura, no reparte el líquido en bolsas separadas lejos de la base ni le quita el movimiento al pulmón, ' +
        'y la consolidación de la neumonía se confunde aquí con el pulmón comprimido. El corazón y la vena cava son los de un adulto sano.',
    },
  },
  {
    ...entry('patient-7'),
    history: [
      'Mujer. Ingresó hace 2 días por una infección del riñón que pasó a la sangre; la presión bajó y necesitó suero.',
      'La fiebre va cediendo, pero desde anoche le falta el aire, cada vez más, aunque está quieta en la cama.',
      'Antes estaba sana: sin problemas de corazón ni de pulmón, y nunca ha fumado.',
    ],
    examination:
      'Usa los músculos del cuello para respirar. Crepitantes en los dos lados. Sin edema en las piernas ni ingurgitación yugular. ' +
      'Ecocardiograma de hoy: el corazón se contrae bien y sus presiones de llenado son normales.',
    vitals: [
      { short: 'SpO₂', name: 'SpO₂, con oxígeno de alto flujo al 60 %', value: '91 %' },
      { short: 'FR', name: 'Frecuencia respiratoria', value: `${P7.respiratoryRateMin.value}/min` },
      { short: 'PA', name: 'Presión arterial', value: '104/60 mmHg' },
      { short: 'T', name: 'Temperatura', value: '37,9 °C' },
      { short: 'FC', name: 'Frecuencia cardiaca', value: `${P7.heartRateBpm.value} lpm` },
    ],
    task: 'Está acostada. Explora las 12 zonas y decide qué explica su falta de aire.',
    question: QUESTION('¿Qué explica su falta de aire?', 'ards'),
    expected: [
      {
        zones: ZONES('ant-sup', 'ant-inf', 'lat-sup'),
        grade: [1, 2],
        finding:
          'Tres o más líneas B, separadas, y entre ellas trechos de pulmón con aire: van a parches. La pleura es fina, pero no se desliza: ' +
          'la inflamación la ha pegado.',
      },
      {
        zones: ZONES('lat-bas'),
        grade: [2, 3],
        center: [1, 2],
        finding:
          'En el centro, líneas B y la pleura quieta. Hacia la espalda se juntan, la línea pleural se rompe a trechos y, a la derecha, asoma ' +
          'pulmón sin aire.',
      },
      {
        zones: ZONES('post-sup'),
        grade: [3, 3],
        center: [1, 2],
        finding: 'Líneas B que se juntan y la pleura rota a trechos. En el último espacio asoma el pulmón sin aire de la base.',
      },
      {
        zones: ZONES('post-bas'),
        grade: [3, 3],
        finding:
          'Pulmón sin aire, gris como el hígado, en los dos lados: con el paciente acostado, es la parte que más pesa y más se cierra.',
      },
    ],
    proof: {
      needs: [...DIFFUSE, { zones: ZONES('ant-sup', 'ant-inf', 'lat-sup', 'lat-bas'), sign: 'noSliding', count: 1 }],
      missing:
        'Líneas B, tres o más por campo, en al menos dos zonas de cada lado, y además que la pleura esté quieta: es lo que lo separa del edema ' +
        'del corazón. Mira por delante, en D1, D2, I1 e I2, y fíjate en si la pleura se desliza.',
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
      diagnosis: 'Síndrome de dificultad respiratoria aguda (SDRA) por una sepsis de origen urinario.',
      findings:
        'Líneas B en los dos lados, a parches, con tramos respetados entre ellas; por delante la pleura no se desliza, y en las dos bases hay pulmón ' +
        'sin aire. El edema del corazón también da líneas B en los dos lados, pero su pleura se desliza y suele ser fina. Las líneas B descartan el ' +
        'neumotórax donde se ven: si la pleura está quieta, es que la inflamación la ha pegado. En el BLUE es el perfil B′, que apunta a ' +
        'neumonía: ese árbol no tiene una rama para el SDRA, y es la historia la que dice de dónde viene.',
      limits:
        'la ecografía no pone el nombre sola: hacen falta el comienzo en menos de una semana, una causa, el oxígeno que necesita y que no lo explique el ' +
        'corazón. El modelo pega las pleuras en un área fija de cada lado y deja lisa la de delante; en la mayoría de los pacientes también está rota ' +
        'allí. No hay derrame, que acompaña a dos de cada tres, y el corazón y la vena cava son los de un adulto sano.',
    },
  },
];

export const CASES: readonly ClinicalCase[] = CLINICAL_CASES.map((c) => ({ ...c, explain: EXPLAIN[c.id] }));

export function caseById(id: string): ClinicalCase {
  const c = CASES.find((x) => x.id === id);
  if (!c) throw new Error(`Paciente desconocido: ${id}`);
  return c;
}
