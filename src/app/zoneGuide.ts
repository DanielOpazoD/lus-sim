import type { ProtocolId } from '../lus/protocols';

/**
 * Lo que el examen comparte entre la ficha del paciente y el tórax (decisión 56): el protocolo cuyas zonas se dibujan, las que ya
 * tienen un clip y la que el alumno se propuso buscar. La señala; no mueve la sonda (decisión 47).
 */
export class ZoneGuide {
  /** Sube con cada cambio: el navegador lo compara en su propio ciclo, sin oyentes. */
  version = 0;
  /** `blue`: los seis puntos del BLUE, mientras su cajón está abierto (decisión 81). */
  protocol: ProtocolId | 'blue' = 'lus12';
  /** Lo medido en cada zona: con `lus12`, su grado 0–3; las que faltan no están. */
  values: ReadonlyMap<string, number | 'NE'> = new Map();
  /** Lo que se escribe en su rótulo si no es su valor: las letras del BLUE. */
  texts: ReadonlyMap<string, string> = new Map();
  target: string | null = null;

  set(patch: Partial<Pick<ZoneGuide, 'protocol' | 'values' | 'texts' | 'target'>>): void {
    Object.assign(this, { texts: new Map() }, patch);
    this.version++;
  }
}
