import { defineConfig, devices } from '@playwright/test';
import { GPU, patience } from './e2e/support/software';

/**
 * Pruebas de extremo a extremo sobre el build de producción (`vite preview`). Puerto 6709: el 6609 es de VExUS y esta máquina corre las dos
 * suites. Sin más, Chromium usa SwiftShader (WebGL2 por software): cien veces más lento, y suficiente para comprobar que la cadena funciona.
 *
 * `LUS_E2E_GPU=1` (lus-sim, decisión 21) lanza Chromium con la GPU real (Metal en macOS, como el banco de VExUS): la línea
 * base del banco de fidelidad y las medidas «con GPU real» de las decisiones. En el CI, la e2e entera, en máquinas macOS (decisión 88).
 */
const GL_ARGS = GPU
  ? process.platform === 'darwin'
    ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
    : ['--enable-gpu', '--ignore-gpu-blocklist']
  : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

export default defineConfig({
  testDir: 'e2e',
  timeout: patience(90_000),
  expect: { timeout: patience(15_000) },
  // en CI la e2e se reparte en fragmentos por prueba y no por archivo (`tools/ci/e2e-shards.ts`, decisión 75), y cada fragmento corre con un
  // trabajador: con dos, la GPU de una máquina macOS del CI se queda sin memoria y se pierde el contexto WebGL (decisión 88), y en Linux se
  // estorban los dos SwiftShader (13,6 min frente a 8,5 sumando cada prueba sola). En local, por archivo como siempre.
  fullyParallel: !!process.env.CI,
  workers: process.env.CI ? 1 : undefined,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: 'http://localhost:6709',
    // grabar la traza de cada prueba alarga la e2e del CI un 19 % (decisión 88): allí, solo la del reintento de la que falla
    trace: process.env.CI ? 'on-first-retry' : 'retain-on-failure',
    // el Chromium entero: el recortado que Playwright usa sin ventana (`headless-shell`) no trae Metal
    channel: GPU ? 'chromium' : undefined,
    launchOptions: { args: GL_ARGS },
    viewport: { width: 1280, height: 800 },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    // node + vite.js en vez de npx: en algunos entornos npx no llega a arrancar el servidor
    command: 'node node_modules/vite/bin/vite.js preview --port 6709 --strictPort',
    url: 'http://localhost:6709',
    // Nunca reutilizar: un `vite preview` huérfano en el puerto serviría un dist viejo y la e2e
    // «pasaría» probando otra compilación (lección de VExUS, 23-09-2026)
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
