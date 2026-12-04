import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  NeutralToneMapping,
  NoToneMapping,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
  type ToneMapping,
} from 'three';
import { cameraConfig, onConfigChange, renderConfig, simConfig } from './config';
import { FixedStepLoop } from './core/loop';
import { Input } from './core/input';
import { FreeCam } from './camera/freeCam';
import { SkySystem } from './world/sky';
import { PlaceholderOcean } from './ocean/oceanSurface';
import { DebugHelpers } from './debug/helpers';
import { PerfOverlay } from './debug/perfOverlay';
import { DebugPanel, type Monitors } from './debug/panel';

const TONE_MAPPINGS: Record<string, ToneMapping> = {
  ACESFilmic: ACESFilmicToneMapping,
  AgX: AgXToneMapping,
  Neutral: NeutralToneMapping,
  None: NoToneMapping,
};

// ---- renderer -------------------------------------------------------------

const app = document.getElementById('app');
if (!app) throw new Error('#app missing from index.html');

const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
app.appendChild(renderer.domElement);

const scene = new Scene();
const camera = new PerspectiveCamera(cameraConfig.values.fov, 1, cameraConfig.values.near, cameraConfig.values.far);

function resize(): void {
  const w = app!.clientWidth;
  const h = app!.clientHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, renderConfig.values.pixelRatioCap));
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
onConfigChange(renderConfig, (key) => key === 'pixelRatioCap' && resize());
resize();

function applyRenderParams(): void {
  const r = renderConfig.values;
  renderer.toneMapping = TONE_MAPPINGS[r.toneMapping] ?? ACESFilmicToneMapping;
  renderer.toneMappingExposure = r.exposure;
  const c = cameraConfig.values;
  camera.fov = c.fov;
  camera.near = c.near;
  camera.far = c.far;
  camera.updateProjectionMatrix();
}
onConfigChange(renderConfig, applyRenderParams);
onConfigChange(cameraConfig, applyRenderParams);
applyRenderParams();

// ---- world ----------------------------------------------------------------

const input = new Input(renderer.domElement);
// Spawn a few metres above the water, facing the default sun (-Z).
const freeCam = new FreeCam(new Vector3(0, 4, 20));
const sky = new SkySystem(scene, renderer);
const ocean = new PlaceholderOcean(scene);
const helpers = new DebugHelpers(scene);
const perf = new PerfOverlay(renderer);

// ---- simulation -----------------------------------------------------------

const loop = new FixedStepLoop(simConfig.values, (dt) => {
  freeCam.tick(dt, input);
  input.endTick();
});

// ---- debug panel (dev builds only) ----------------------------------------

const monitors: Monitors = { position: '', speed: 0, heading: 0 };
const panel = import.meta.env.DEV ? new DebugPanel(monitors) : null;

// ---- frame ----------------------------------------------------------------

renderer.setAnimationLoop((now: number) => {
  const cpuStart = performance.now();

  if (input.pressedThisFrame('toggleDebugPanel')) panel?.toggle();
  freeCam.updateFrame(input);

  const frame = loop.frame(now);
  const simTime = loop.simTime;

  freeCam.applyTo(camera, frame.alpha);
  sky.update(camera, simTime);
  ocean.update(camera);
  helpers.update(camera);
  renderer.render(scene, camera);

  const p = camera.position;
  monitors.position = `${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`;
  monitors.speed = Number(freeCam.speed.toFixed(2));
  monitors.heading = Math.round(((((-freeCam.yaw * 180) / Math.PI) % 360) + 360) % 360);

  perf.update({
    frameDt: frame.realDt,
    cpuMs: performance.now() - cpuStart,
    simSteps: frame.steps,
    droppedBacklog: frame.droppedBacklog,
    simTime,
    tickRate: simConfig.values.tickRate,
    extra: `cam   ${monitors.position}  ${monitors.speed} m/s${input.isPointerLocked ? '' : '  (click to look)'}`,
  });
  input.endFrame();
});

// Dev-only handle for console poking and automated smoke tests. Stripped from production builds.
if (import.meta.env.DEV) {
  Object.assign(window, { __fpv: { camera, freeCam, loop, renderer, scene } });
}
