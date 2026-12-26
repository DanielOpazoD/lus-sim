/**
 * Los pacientes del selector (decisión 58): lo único que carga la entrada; la ficha y su fisiología van en un chunk diferido.
 * El texto lo lee el alumno antes de explorar: dice por qué consulta, nunca el diagnóstico.
 */
export interface CaseEntry {
  readonly id: string;
  /** Cómo se llama en la imagen y en la ficha. */
  readonly name: string;
  readonly reason: string;
}

export const CASE_LIST: readonly CaseEntry[] = [
  { id: 'patient-1', name: 'Paciente 1', reason: 'adulto sano, referencia' },
  { id: 'patient-2', name: 'Paciente 2', reason: '66 años, disnea progresiva' },
  { id: 'patient-3', name: 'Paciente 3', reason: '58 años, tos y dolor pleurítico' },
  { id: 'patient-4', name: 'Paciente 4', reason: '74 años, disnea de esfuerzo' },
  { id: 'patient-5', name: 'Paciente 5', reason: '23 años, dolor torácico súbito' },
  { id: 'patient-6', name: 'Paciente 6', reason: '47 años, fiebre persistente' },
  { id: 'patient-7', name: 'Paciente 7', reason: '52 años, sepsis y disnea' },
];
