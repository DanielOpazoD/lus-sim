import { registerCardiac } from '../../anatomy/organs/heart';
import { LUNG_LESION_RUNTIME } from '../../anatomy/organs/lungFillBake';
import { registerLungLesions } from '../../anatomy/organs/lungLesionRuntime';
import { attachEchoTwinHeart } from '../../anatomy/heart/cardiacRuntime';
import { registerHeartBaker } from '../../ultrasound/renderer';
import { startHeartBake } from '../../ultrasound/heartBake';
import { registerBeatModel } from '../../physiology/cardiacBeat';
import { echoTwinBeatModel } from '../../physiology/echoTwinBeat';

/**
 * Las pruebas tienen el corazón de EchoTwin desde el principio (decisión 49): la aplicación lo carga en su propio chunk después
 * del primer cuadro (`app/session.ts`), con su horneado; aquí se registran antes de que se construya ninguna escena (`setupFiles` de vitest).
 */
registerCardiac(attachEchoTwinHeart);
registerHeartBaker(startHeartBake);
registerBeatModel(echoTwinBeatModel());
// y el código de las lesiones del pulmón, que la aplicación descarga con el primer paciente que trae una
registerLungLesions(LUNG_LESION_RUNTIME);
