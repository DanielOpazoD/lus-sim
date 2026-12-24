import { defineParameters } from '../core/evidence';
import type { HemodynamicInput } from '../physiology/hemodynamics';
import { defaultPatient, type PatientState } from '../physiology/patientState';
import { CASE_LIST, type CaseEntry } from './catalog';

/**
 * Pacientes virtuales (decisión 58; el primero de la fase 4 con enfermedad). Un caso es una causa —el estado del paciente y su
 * presión de llenado— y una ficha: nunca un número de líneas B ni un puntaje (guía §5). Las historias son ficticias.
 */
export interface ClinicalCase extends CaseEntry {
  readonly history: readonly string[];
  readonly vitals: ReadonlyArray<readonly [name: string, value: string]>;
  readonly task: string;
  /** Un estado nuevo en cada llamada. */
  patient(): PatientState;
  /** La presión que llena de agua el pulmón, ya en equilibrio al empezar; null, pulmón normal. */
  readonly filling: HemodynamicInput | null;
  /** Para el docente, o para el alumno al terminar: plegado hasta que se pide. */
  readonly answer: { readonly diagnosis: string; readonly findings: string; readonly limits: string };
}

/** Lo que del paciente 2 entra en el modelo. Los demás datos de su ficha son solo texto. */
export const DYSPNEA_66 = defineParameters('cases.dyspnea66', {
  pcwp: {
    value: 26,
    unit: 'mmHg',
    range: [25, 27],
    evidence: 'estimado',
    sources: ['imanishi-pcwp-2023', 'gargani-eacvi-2023'],
    note:
      'Presión de enclavamiento, sobre la bisagra de la FE reducida (25, Imanishi 2023). Elegida con la GPU real, sentado, barriendo ' +
      '24–34 mmHg: con 26 las 8 zonas suman 46–49, y 39–41 en las 7 evaluables del caso 21 de la base (39, derivado). Es el doble de la ' +
      'mediana de Imanishi con PCWP ≥ 25 (24; máximo 35, cerca del alta): la decisión 58 lo declara',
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
const entry = (id: string): CaseEntry => CASE_LIST.find((c) => c.id === id)!;

export const CASES: readonly ClinicalCase[] = [
  {
    ...entry('patient-1'),
    history: ['Voluntario sin síntomas ni enfermedad conocida.'],
    vitals: [],
    task: 'Reconoce la imagen normal en las 8 zonas: te servirá para comparar.',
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
      'Varón. Falta de aire que empeora desde hace 10 días; anoche durmió sentado.',
      'Infarto hace 4 años. Dejó sus medicamentos hace 10 días y ha subido 6 kg.',
      'Edema de ambas piernas y crépitos en las bases.',
    ],
    vitals: [
      ['Presión arterial', '105/65 mmHg'],
      ['Frecuencia cardiaca', `${P2.heartRateBpm.value} lpm`],
      ['Frecuencia respiratoria', `${P2.respiratoryRateMin.value}/min`],
      ['SpO₂, aire ambiente', '90 %'],
      ['Temperatura', '36,4 °C'],
    ],
    task: 'Explora las 8 zonas y decide qué explica su falta de aire.',
    patient: () => ({
      ...defaultPatient(),
      id: 'patient-2',
      label: 'Paciente 2',
      heartRateBpm: P2.heartRateBpm.value,
      respiratoryRateMin: P2.respiratoryRateMin.value,
      position: 'sitting',
    }),
    filling: { control: { kind: 'pcwp', mmHg: P2.pcwp.value }, phenotype: 'hfref', rapMmHg: P2.rap.value },
    answer: {
      diagnosis: 'Insuficiencia cardiaca descompensada: edema pulmonar.',
      findings:
        'Líneas B a los dos lados, más y más juntas hacia las bases, con pleura fina y deslizamiento conservado: síndrome ' +
        'intersticial difuso (dos o más zonas positivas por lado). Con un clip por zona suelen ser positivas las cuatro inferiores; ' +
        'buscando el peor espacio, casi todas. Apoya un origen cardiaco frente a una neumonía, que suele dejar zonas sanas, pleura ' +
        'irregular o consolidación.',
      limits:
        'el caso supone una fracción de eyección reducida por el infarto; las líneas B no lo dicen, hace falta un ecocardiograma. No hay ' +
        'derrame pleural, que aquí sería frecuente, y el corazón y la vena cava son los de un adulto sano: no sirven para valorar la ' +
        'función cardiaca ni la congestión venosa. Explóralo sentado: acostado, el modelo pierde con las horas las líneas B de ' +
        'delante, y en un paciente real aumentan.',
    },
  },
];

export function caseById(id: string): ClinicalCase {
  const c = CASES.find((x) => x.id === id);
  if (!c) throw new Error(`Paciente desconocido: ${id}`);
  return c;
}
