import { DirectionalLight, Group, PCFShadowMap, PMREMGenerator, type Scene, type Texture, type WebGLRenderer } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/** Luz de estudio: principal cálida con sombra, relleno frío y dos contras que recortan la silueta. Gira con la cámara, no con el cuerpo. */
export class StudioLights {
  readonly root = new Group();
  readonly key: DirectionalLight;
  private readonly environment: Texture;

  constructor(
    private readonly renderer: WebGLRenderer,
    scene: Scene,
    shadows: boolean,
  ) {
    const pmrem = new PMREMGenerator(renderer);
    this.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    scene.environment = this.environment;
    scene.environmentIntensity = 0.36;
    const light = (color: number, intensity: number, x: number, y: number, z: number) => {
      const l = new DirectionalLight(color, intensity);
      l.position.set(x, y, z);
      this.root.add(l, l.target);
      return l;
    };
    this.key = light(0xfff0e4, 2.3, -0.5, 0.66, 0.62);
    light(0xbfd6ff, 0.5, 0.8, 0.15, 0.5);
    light(0xd3e2f2, 1.05, 0.55, 0.5, -0.85);
    light(0xffe6d6, 0.65, -0.8, 0.2, -0.6);
    renderer.shadowMap.enabled = shadows;
    if (shadows) {
      renderer.shadowMap.type = PCFShadowMap;
      renderer.shadowMap.autoUpdate = false;
      this.key.castShadow = true;
      const { shadow } = this.key;
      shadow.mapSize.set(2048, 2048);
      Object.assign(shadow.camera, { left: -0.34, right: 0.34, top: 0.36, bottom: -0.36, near: 0.1, far: 2 });
      shadow.bias = -0.0004;
      shadow.normalBias = 0.0025;
      shadow.radius = 5;
    }
    scene.add(this.root);
  }

  /** Coloca las luces para una cámara a ese acimut; la sombra se rehace solo si hace falta. */
  follow(azimuth: number, shadowsMatter: boolean): void {
    if (this.root.rotation.y !== azimuth) {
      this.root.rotation.y = azimuth;
      this.root.updateMatrixWorld(true);
    }
    this.renderer.shadowMap.needsUpdate = shadowsMatter;
  }

  dispose(): void {
    this.environment.dispose();
    this.key.shadow.map?.dispose();
  }
}
