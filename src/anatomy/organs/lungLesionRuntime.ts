import type { LungAeration } from '../../physiology/lungAeration';
import type { LungLesions } from '../../physiology/lungLesions';
import type { LungFill } from './lungFill';
import type { LungFillGeometry } from './lungFillBake';

/**
 * El código que solo hace falta con lesiones (el horneado de consolidaciones, derrame y fibrosis, y su gas), en un chunk diferido:
 * la aplicación arranca con un pulmón sin lesiones y no lo descarga. Al elegir un paciente que las trae, el examen lo pide antes de
 * ponerlo (`ExamRail.choose`): nunca se ve ni se mide sin ellas, y si la descarga falla se dice y se puede volver a intentar. Por otros
 * caminos (los ganchos, el banco) lo pide la escena, una vez por ficha (`AnatomyScene.syncLungLesions`), y la imagen cambia al llegar; ese
 * rechazo queda sin atender a propósito: lo recoge el registro de errores (`app/errorLog.ts`) y la escena sigue sin la lesión.
 */
export interface LungLesionRuntime {
  bakeLungFill(lesions: LungLesions | undefined, position: 'supine' | 'sitting', g: LungFillGeometry): LungFill;
  composeAeration(water: LungAeration | undefined, lesions: LungLesions | undefined): LungAeration | undefined;
}

let runtime: LungLesionRuntime | null = null;
let loading: Promise<void> | null = null;

/** El código de las lesiones si ya está cargado. */
export const lungLesionRuntime = (): LungLesionRuntime | null => runtime;

/** Lo registra sin descargarlo (las pruebas y los scripts, que lo importan entero). */
export function registerLungLesions(r: LungLesionRuntime): void {
  runtime = r;
}

/** Carga el código de las lesiones, una sola vez; se cumple cuando la escena ya puede hornearlas. Tras un fallo se vuelve a pedir. */
export function loadLungLesions(): Promise<void> {
  loading ??= runtime
    ? Promise.resolve()
    : import('./lungFillBake').then(
        (m) => registerLungLesions(m.LUNG_LESION_RUNTIME),
        (e: unknown) => {
          loading = null;
          throw e;
        },
      );
  return loading;
}
