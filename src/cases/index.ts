import { defineParameters } from '../core/evidence';
import type { HemodynamicInput } from '../physiology/hemodynamics';
import { defaultPatient, type PatientState } from '../physiology/patientState';
import { CASE_LIST, type CaseEntry } from './catalog';
import { EXPLAIN } from './explain';
import { FIBROSIS_74, fibrosisLesions, PNEUMONIA_58, pneumoniaLesions } from './lesions';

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
  /** El grado de la zona: el de su peor espacio. */
  readonly grade: GradeRange;
  /** Lo que da el centro, donde la sonda queda al tocar la zona, si puede no llegar a ese grado: ahí se ve menos de lo que hay. */
  readonly center?: GradeRange;
  readonly finding: string;
}

/** Lo que hay que haber medido para afirmar el diagnóstico con la imagen; sin eso, acertar es haber leído la historia. */
export interface Proof {
  /** De esas zonas, cuántas con ese grado o más. Hacen falta todos los grupos. */
  readonly needs: ReadonlyArray<{ readonly zones: readonly string[]; readonly grade: Grade; readonly count: number }>;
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
      'clip en el centro de cada zona, como mide el alumno: las 8 zonas suman 31 (28–36 en 24 rondas; 32 sin derrame), dentro del rango ' +
      'intercuartílico de Palazzuoli 2022 (32, RIC 27–38) y cerca de la mediana de Imanishi con PCWP ≥ 25 (24; máximo 35). A los 5 ' +
      'min de acostarlo, 36. Con 26 mmHg la suma es 24 y con 27, 39: medio mmHg la mueve de 7 a 8 líneas',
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

const DIAGNOSES = [
  { id: 'normal', label: 'Pulmón normal' },
  { id: 'edema', label: 'Insuficiencia cardiaca con edema pulmonar' },
  { id: 'pneumonia', label: 'Neumonía bacteriana' },
  { id: 'fibrosis', label: 'Enfermedad pulmonar intersticial' },
  // sin paciente propio: con una opción por paciente, el último saldría por descarte
  { id: 'effusion', label: 'Derrame pleural aislado' },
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
        zones: ZONES('ant-sup', 'lat-sup', 'post-sup'),
        grade: [0, 1],
        finding: 'Pocas líneas B separadas (1–4 por campo), más hacia el borde de abajo de la zona: arriba el pulmón aún está casi seco.',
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
          'en la base. En D3 entra y sale de la imagen al respirar: si no la ves, vuelve a medir.',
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
];

export const CASES: readonly ClinicalCase[] = CLINICAL_CASES.map((c) => ({ ...c, explain: EXPLAIN[c.id] }));

export function caseById(id: string): ClinicalCase {
  const c = CASES.find((x) => x.id === id);
  if (!c) throw new Error(`Paciente desconocido: ${id}`);
  return c;
}
