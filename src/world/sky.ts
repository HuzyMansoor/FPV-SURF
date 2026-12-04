import {
  AmbientLight,
  Color,
  DirectionalLight,
  FogExp2,
  MathUtils,
  PMREMGenerator,
  Scene,
  Vector3,
  type Camera,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { onConfigChange, skyConfig } from '../config';

/** Keys whose change alters the sky's look and so the reflection environment. */
const ENV_KEYS = new Set([
  'sunElevation',
  'sunAzimuth',
  'turbidity',
  'rayleigh',
  'mieCoefficient',
  'mieDirectionalG',
  'cloudCoverage',
  'cloudDensity',
  'cloudElevation',
  'cloudScale',
]);
const ENV_REBUILD_DELAY_MS = 120;

/**
 * Physically based sky, sun light, ambient light and fog, plus a prefiltered
 * environment map of the sky for water reflections. The environment is only
 * rebuilt when a sky parameter changes (it is too costly per frame).
 */
export class SkySystem {
  readonly sunDirection = new Vector3();
  private readonly sky = new Sky();
  private readonly sun = new DirectionalLight(0xffffff, 1);
  private readonly ambient = new AmbientLight(0xffffff, 1);
  private readonly fog = new FogExp2(0xffffff, 0);
  private readonly pmrem: PMREMGenerator;
  private envTarget: WebGLRenderTarget | null = null;
  private envTimer: number | undefined;

  constructor(
    private readonly scene: Scene,
    renderer: WebGLRenderer,
  ) {
    this.pmrem = new PMREMGenerator(renderer);
    this.sky.scale.setScalar(1000); // depth is forced to the far plane in the shader; scale only needs to clear the near plane
    this.sky.frustumCulled = false;
    scene.add(this.sky, this.sun, this.sun.target, this.ambient);
    scene.fog = this.fog;

    this.applyParams();
    this.rebuildEnvironment();
    onConfigChange(skyConfig, (key) => {
      this.applyParams();
      if (ENV_KEYS.has(key)) this.scheduleEnvRebuild();
    });
  }

  /** Per rendered frame. */
  update(camera: Camera, simTime: number): void {
    this.sky.position.copy(camera.position);
    this.sky.material.uniforms['time']!.value = simTime;
    // Keep the directional light pointing from the sun toward the viewer's area.
    this.sun.target.position.copy(camera.position);
    this.sun.position.copy(camera.position).addScaledVector(this.sunDirection, 1000);
  }

  /**
   * PHASE 1 ONLY: underwater tint (dense coloured fog, no sky) so the wave can
   * be inspected from below. Pass null to restore. Replaced in Phase 5.
   */
  setUnderwater(tint: { color: string; density: number } | null): void {
    this.underwater = tint;
    this.sky.visible = tint === null;
    this.scene.background = tint ? new Color(tint.color) : null;
    this.applyParams();
  }

  private underwater: { color: string; density: number } | null = null;

  get environment(): Texture | null {
    return this.envTarget?.texture ?? null;
  }

  private applyParams(): void {
    const c = skyConfig.values;
    const phi = MathUtils.degToRad(90 - c.sunElevation);
    const theta = MathUtils.degToRad(c.sunAzimuth);
    this.sunDirection.setFromSphericalCoords(1, phi, theta);

    const u = this.sky.material.uniforms;
    u['sunPosition']!.value.copy(this.sunDirection);
    u['turbidity']!.value = c.turbidity;
    u['rayleigh']!.value = c.rayleigh;
    u['mieCoefficient']!.value = c.mieCoefficient;
    u['mieDirectionalG']!.value = c.mieDirectionalG;
    u['cloudCoverage']!.value = c.cloudCoverage;
    u['cloudDensity']!.value = c.cloudDensity;
    u['cloudElevation']!.value = c.cloudElevation;
    u['cloudScale']!.value = c.cloudScale;
    u['cloudSpeed']!.value = c.cloudSpeed;

    // Sun fades out as it sets so night isn't lit by a below-horizon sun.
    const sunUp = MathUtils.smoothstep(c.sunElevation, -2, 6);
    this.sun.intensity = c.sunIntensity * sunUp;
    this.ambient.intensity = c.ambientIntensity * (0.25 + 0.75 * sunUp);
    this.fog.color.set(this.underwater?.color ?? c.fogColor);
    this.fog.density = this.underwater?.density ?? c.fogDensity;
  }

  private scheduleEnvRebuild(): void {
    window.clearTimeout(this.envTimer);
    this.envTimer = window.setTimeout(() => this.rebuildEnvironment(), ENV_REBUILD_DELAY_MS);
  }

  private rebuildEnvironment(): void {
    // Render the sky alone into a temporary scene; moving the mesh out of the main scene and back is cheap.
    const envScene = new Scene();
    const savedPos = this.sky.position.clone();
    this.sky.position.set(0, 0, 0);
    envScene.add(this.sky);
    const target = this.pmrem.fromScene(envScene, 0, 0.1, 2000);
    this.scene.add(this.sky);
    this.sky.position.copy(savedPos);

    this.envTarget?.dispose();
    this.envTarget = target;
    this.scene.environment = target.texture;
  }
}
