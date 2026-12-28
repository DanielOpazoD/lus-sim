/**
 * Lo que ocupa el sitio del aire en el tórax (lus-sim, decisión 62): la parte del estado del paciente que describe
 * consolidaciones, derrame pleural, neumotórax, pleuras pegadas y fibrosis subpleural. Como la aireación (`lungAeration.ts`), es un contrato del paciente y
 * no de la imagen: regiones sin aire, un volumen de líquido y regiones fibrosas, nunca un signo, un puntaje ni un hallazgo por
 * zona (guía §5). Lo que se ve (el tejido gris, el borde en jirones, el broncograma, la pleura rota, las líneas B del halo) sale
 * de la física que las lee (`anatomy/organs/lungFill.ts` y las pasadas A0 y B).
 *
 * Solo datos (viaja con el JSON del paciente, `clonePatient`). **Cambiar una lesión es poner otro objeto** en
 * `patient.lesions`: el simulador lo compara por referencia en cada cuadro y vuelve a hornear la escena.
 *
 * Posición: el mapa pleural de la aireación, en mm: `u`, el arco de la piel desde la línea media anterior (negativo a la derecha
 * del paciente; ±420 en la espalda), y `z`, la altura sobre la unión xifoesternal con el pulmón en espiración. La lesión va
 * anclada al pulmón: se mueve con él al respirar.
 */
export interface Consolidation {
  /** Centro sobre la pleura visceral (mm). */
  u: number;
  z: number;
  /** Semiejes de su huella en la pleura (mm). */
  radiusUMm: number;
  radiusZMm: number;
  /** Espesor de pulmón consolidado desde la pleura en el centro (mm). */
  thicknessMm: number;
  /**
   * Lóbulo que la contiene: la cisura oblicua la corta en recto (`lower`, por debajo y detrás de ella; `upper`, por encima y
   * delante). Sin él, ninguna cisura la corta.
   */
  lobe?: 'lower' | 'upper';
  /**
   * Parte del recorrido de los bronquios con aire (0–1): el broncograma. 0 en la atelectasia obstructiva y en las
   * consolidaciones sin bronquios visibles; sin él, `bronchialAirFraction`.
   */
  bronchialAir?: number;
  /** Fracción máxima de acinos con gas residual en la transición al pulmón aireado (0–1). Por omisión, hepatización completa. */
  acinarAir?: number;
  /** Gas del pulmón que la rodea, junto a ella (0–1): el halo de líneas B. Sin él, `haloGasFraction`. */
  haloGas?: number;
}

/**
 * Derrame pleural: el volumen de cada lado (mL). Dónde se acumula lo decide la gravedad con la postura del paciente. Es el volumen clínico, el
 * que daría la separación de las pleuras en la base (regla de Balik); el líquido que la escena llega a contener es entre un 28 y un 40 %
 * menor, salvo sentado con la bolsa subpulmonar de la decisión 102 (`docs/APPROXIMATIONS.md`).
 */
export interface PleuralEffusion {
  rightMl: number;
  leftMl: number;
  /** Tabiques de fibrina (0–1): 0, ninguno, como en un trasudado; 1, todo el líquido partido en celdas. */
  septation?: number;
  /** Células y detrito en suspensión (0–1): el líquido turbio. */
  debris?: number;
}

/**
 * Neumotórax: el aire libre entre las pleuras de cada lado (mL). Dónde se acumula lo decide la gravedad, al revés que el líquido: arriba, así
 * que en decúbito va delante. Donde hay aire el pulmón no toca la pared; donde acaba, está el punto pulmonar.
 */
export interface Pneumothorax {
  rightMl: number;
  leftMl: number;
}

/**
 * Pleuras pegadas: donde la inflamación une la visceral a la parietal, el pulmón no se desliza al respirar, aunque toque la pared y dé líneas B
 * (el perfil B′ del BLUE). Una elipse del mapa pleural, a lo sumo una por lado: dentro no hay deslizamiento y fuera vuelve poco a poco.
 */
export interface PleuralAdhesion {
  u: number;
  z: number;
  radiusUMm: number;
  radiusZMm: number;
}

/**
 * Enfermedad del intersticio de una región, a parches: su propio gas, que ni la postura ni el agua cambian, y la pleura visceral irregular.
 */
export interface FibrosisRegion {
  u: number;
  z: number;
  radiusUMm: number;
  radiusZMm: number;
  /** 0–1: cuánto de la línea pleural se pierde y cuántas consolidaciones milimétricas hay bajo ella. */
  severity: number;
  /** Inflamación aguda sin el relieve de la cicatriz establecida. */
  acute?: boolean;
  /** Agrupaciones de lobulillos que conservan juntos la aireación o se inflaman. En los afectados puede haber focos sin aire. */
  clusters?: { spacingMm: number; sparedFraction: number; seed: number; focusDepthMm: number };
  /** Fracción de gas subpleural donde hay fibrosis (0–1). */
  gas: number;
}

export interface LungLesions {
  consolidations?: Consolidation[];
  effusion?: PleuralEffusion;
  pneumothorax?: Pneumothorax;
  adhesions?: PleuralAdhesion[];
  fibrosis?: FibrosisRegion[];
}

/** ¿Hay algo que ocupe el sitio del aire? */
export function hasLesions(l: LungLesions | undefined): l is LungLesions {
  if (!l) return false;
  const some = (v: PleuralEffusion | Pneumothorax | undefined): boolean => !!v && v.rightMl + v.leftMl > 0;
  return !!l.consolidations?.length || !!l.fibrosis?.length || !!l.adhesions?.length || some(l.effusion) || some(l.pneumothorax);
}

/** Comprueba dominios; lanza con el motivo. */
export function validateLesions(l: LungLesions): void {
  const inRange = (v: number, lo: number, hi: number, name: string): void => {
    if (!(v >= lo && v <= hi)) throw new Error(`LungLesions.${name} = ${v} fuera de [${lo}, ${hi}]`);
  };
  const region = (r: { u: number; z: number; radiusUMm: number; radiusZMm: number }, name: string): void => {
    inRange(r.u, -420, 420, `${name}.u`);
    inRange(r.z, -220, 260, `${name}.z`);
    inRange(r.radiusUMm, 4, 420, `${name}.radiusUMm`);
    inRange(r.radiusZMm, 4, 300, `${name}.radiusZMm`);
  };
  for (const [i, c] of (l.consolidations ?? []).entries()) {
    region(c, `consolidations[${i}]`);
    inRange(c.thicknessMm, 2, 120, `consolidations[${i}].thicknessMm`);
    for (const key of ['bronchialAir', 'acinarAir', 'haloGas'] as const)
      if (c[key] !== undefined) inRange(c[key], 0, 1, `consolidations[${i}].${key}`);
  }
  for (const [i, f] of (l.fibrosis ?? []).entries()) {
    region(f, `fibrosis[${i}]`);
    inRange(f.severity, 0, 1, `fibrosis[${i}].severity`);
    inRange(f.gas, 0, 1, `fibrosis[${i}].gas`);
    if (f.clusters) {
      const key = `fibrosis[${i}].clusters`;
      inRange(f.clusters.spacingMm, 4, 420, `${key}.spacingMm`);
      inRange(f.clusters.sparedFraction, 0, 1, `${key}.sparedFraction`);
      inRange(f.clusters.seed, 0, 0xffffffff, `${key}.seed`);
      if (!Number.isInteger(f.clusters.seed)) throw new Error(`${key}.seed debe ser entero`);
      inRange(f.clusters.focusDepthMm, 2, 10, `${key}.focusDepthMm`);
    }
  }
  for (const [i, a] of (l.adhesions ?? []).entries()) {
    region(a, `adhesions[${i}]`);
    // el borde donde vuelve el deslizamiento no puede ser más corto que lo que baja el pulmón: la pleura se plegaría sobre sí misma
    for (const r of ['radiusUMm', 'radiusZMm'] as const) inRange(a[r], 80, 420, `adhesions[${i}].${r}`);
    if (l.adhesions!.some((b, k) => k < i && b.u < 0 === a.u < 0))
      throw new Error('LungLesions: más de una pleura pegada en el mismo lado');
  }
  if (l.effusion) {
    inRange(l.effusion.rightMl, 0, 3000, 'effusion.rightMl');
    inRange(l.effusion.leftMl, 0, 3000, 'effusion.leftMl');
    inRange(l.effusion.septation ?? 0, 0, 1, 'effusion.septation');
    inRange(l.effusion.debris ?? 0, 0, 1, 'effusion.debris');
  }
  if (l.pneumothorax) {
    inRange(l.pneumothorax.rightMl, 0, 3000, 'pneumothorax.rightMl');
    inRange(l.pneumothorax.leftMl, 0, 3000, 'pneumothorax.leftMl');
    // el nivel entre aire y líquido de un hidroneumotórax no está en el modelo: mejor no dibujarlo que dibujarlo mal
    for (const side of ['rightMl', 'leftMl'] as const) {
      if (l.pneumothorax[side] === 0) continue;
      if ((l.effusion?.[side] ?? 0) > 0)
        throw new Error(`LungLesions: neumotórax y derrame en el mismo lado (${side}): el hidroneumotórax no está modelado`);
      // ni un pulmón que cuelga de sus adherencias con el aire alrededor
      if (l.adhesions?.some((a) => (a.u < 0 ? 'rightMl' : 'leftMl') === side))
        throw new Error(`LungLesions: neumotórax y pleuras pegadas en el mismo lado (${side}): no está modelado`);
    }
  }
}
