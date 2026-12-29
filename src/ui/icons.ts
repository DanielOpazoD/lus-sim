/** Trazos de los iconos que se crean desde el código (24 × 24, sin relleno); los fijos están en `index.html`. */
const PATHS = {
  scan: 'M3 8V4h5M16 4h5v4M3 16v4h5M16 20h5v-4M3 12h5l2-4 4 8 2-4h5',
  back: 'm14 6-6 6 6 6',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  close: 'm7 7 10 10M17 7 7 17',
  cross: 'm7 7 10 10M17 7 7 17',
  next: 'm10 6 6 6-6 6',
  pause: 'M9 6v12M15 6v12',
  play: 'M8 5.5v13l10.5-6.5z',
} as const;

export function icon(name: keyof typeof PATHS): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}
