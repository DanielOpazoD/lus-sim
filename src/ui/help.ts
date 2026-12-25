import { errorLog } from '../app/errorLog';
import { $ } from './controls';
import { Sheet } from './sheet';

/** Se mostraron las pistas de la primera vez. */
const SEEN = 'lus-lab.pistas';

export interface HelpOptions {
  build: string;
  techReport: () => Promise<void>;
  /** Registra y dice lo que no se pudo hacer. */
  failed: (what: string) => (e: unknown) => void;
}

/**
 * El cajón de ayuda; su contenido está en la plantilla `#help-content` de `index.html`. Devuelve cómo enseñar las pistas de la primera
 * visita: las pruebas no las ven salvo que las pidan (`?e2e&pistas=1`).
 */
export function bindHelp({ build, techReport, failed }: HelpOptions): (query: URLSearchParams) => void {
  const toggle = $('help-toggle');
  const sheet = new Sheet({ id: 'help', title: 'Ayuda', place: 'rail', trigger: toggle });
  const content = $<HTMLTemplateElement>('help-content');
  sheet.body.append(content.content.cloneNode(true));
  $('build-info').textContent = build;
  // las tres pistas; el módulo se descarga solo si hacen falta
  const showHints = () =>
    void import('./hints').then(({ runHints }) => runHints(remember)).catch(failed('No se pudieron cargar las pistas'));
  toggle.addEventListener('click', () => sheet.toggle(toggle));
  $('tech-report').addEventListener('click', () => {
    void techReport().catch(failed('No se pudo guardar el diagnóstico'));
  });
  $('hints-again').addEventListener('click', () => {
    sheet.close();
    showHints();
  });
  return (query) => {
    if (query.has('e2e') ? query.get('pistas') === '1' : !seen()) showHints();
  };
}

/** El almacenamiento puede estar vedado (modo privado, permisos): entonces las pistas salen cada vez, y se registra una sola. */
function seen(): boolean {
  try {
    return localStorage.getItem(SEEN) !== null;
  } catch (e) {
    errorLog.report('ui', e);
    return false;
  }
}

function remember(): void {
  try {
    localStorage.setItem(SEEN, '1');
  } catch (e) {
    errorLog.report('ui', e);
  }
}
