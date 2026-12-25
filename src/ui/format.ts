const comma = (v: number, digits: number): string => v.toFixed(digits).replace('.', ',').replace('-', '−');

/** Profundidad en centímetros: «12 cm»; con decimal solo si la tiene («6,5 cm»: el equipo va de 5 en 5 mm). */
export function formatDepthMm(mm: number): string {
  return `${comma(mm / 10, mm % 10 ? 1 : 0)} cm`;
}

/** Decibelios enteros, con el signo menos tipográfico. */
export const formatDb = (db: number): string => `${comma(db, 0)} dB`;

export { comma as formatNumber };
