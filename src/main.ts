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
import * as configModule from './config';
import { cameraConfig, onConfigChange, renderConfig, simConfig } from './config';
import { FixedStepLoop } from './core/loop';
import { Input } from './core/input';
import { FreeCam } from './camera/freeCam';
import { SkySystem } from './world/sky';
import { OceanSurface } from './ocean/oceanSurface';
import { initWaveModel, makeWavePointSample, sampleWave, sampleWavePoint } from './ocean/waveField';
import { makeFieldSample } from './ocean/nearshoreField';
import type { SwellSet } from './ocean/swell';
import { Terrain } from './world/terrain';
import { UnderwaterTint } from './world/underwater';
import { WaveProbe } from './debug/waveProbe';
import { MeshCheck, type BandStats } from './debug/meshCheck';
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
const waves = initWaveModel();
const sky = new SkySystem(scene, renderer);
const ocean = new OceanSurface(scene, waves);
new Terrain(scene);
const underwater = new UnderwaterTint(sky);
const helpers = new DebugHelpers(scene);
const probe = new WaveProbe(scene);
const perf = new PerfOverlay(renderer);

// Spawn in the channel beside the takeoff, looking out to sea toward the sets (sun behind them).
const peak = waves.field;
const freeCam = new FreeCam(new Vector3(peak.peakX + 140, 3, peak.peakZ - 20), 0.35, -0.05);

// ---- simulation -----------------------------------------------------------

const loop = new FixedStepLoop(simConfig.values, (dt) => {
  freeCam.tick(dt, input);
  input.endTick();
});

// ---- debug panel (dev builds only) ----------------------------------------

const monitors: Monitors = { position: '', speed: 0, nextSet: '', probe: '', camera: '', field: '' };
const camSample = makeWavePointSample();
/** Dev server, or a production build made with `npm run build:debug` (for playtest builds). */
const DEBUG_UI = import.meta.env.DEV || import.meta.env['VITE_DEBUG_UI'] === '1';
const panel = DEBUG_UI ? new DebugPanel(monitors) : null;
let renderT = 0;
if (panel) {
  const check = new MeshCheck(renderer, ocean);
  panel.addCheck('Mesh vs sampleWave()', () => {
    const r = check.run(camera, renderT);
    Object.assign(window, { __lastCheck: r, __lastCheckT: renderT });
    const fmt = (n: string, b: BandStats): string =>
      `${n}: n=${b.count} median ${(b.median * 100).toFixed(1)} cm, p95 ${(b.p95 * 100).toFixed(1)} cm, max ${(b.max * 100).toFixed(1)} cm`;
    const text = [`samples ${r.samples} (+${r.lodFaded} LOD-faded, skipped), >10 cm: ${r.over10cm}`, fmt('<50 m', r.near), fmt('50–300 m', r.mid), fmt('>300 m', r.far), `worst @(${r.worst.x.toFixed(1)}, ${r.worst.z.toFixed(1)}) dist ${r.worst.dist.toFixed(0)} m depth ${r.worst.depth.toFixed(2)} m: mesh ${r.worst.meshY.toFixed(2)} vs ${r.worst.truthY.toFixed(2)}`].join('\n');
    console.info('[mesh check]\n' + text);
    return text;
  });
  panel.addCheck('Jump to next set (watch it peel)', () => {
    const f = waves.field;
    const tauPeak = f.sample(f.peakX, f.peakZ, fieldTmp).tau;
    const now = loop.simTime;
    // setsBetween returns every set overlapping the window, the one already arriving included: take the first still ahead.
    const sets = waves.schedule.setsBetween(now - tauPeak, now - tauPeak + 5000, setTmp);
    // A set's first big waves reach the takeoff about a quarter of the way through its window.
    const s = sets.find((c) => c.start + tauPeak + 0.25 * c.duration - JUMP_LEAD > now + 1);
    if (!s) return 'no set scheduled';
    const tArrive = s.start + tauPeak + 0.25 * s.duration;
    loop.jumpTo(tArrive - JUMP_LEAD);
    const vp = breakViewpoint();
    freeCam.teleport(vp, Math.atan2(-(f.peakX - vp.x), -(f.peakZ - vp.z)), -0.25);
    return `jumped to t=${(tArrive - JUMP_LEAD).toFixed(0)} s: ${s.waves} waves, ${waves.schedule.faceFt(s).toFixed(1)} ft`;
  });
  panel.addCheck('Teleport to lineup', () => {
    freeCam.teleport(new Vector3(waves.field.peakX + 140, 3, waves.field.peakZ - 20), 0.35, -0.05);
    return 'teleported';
  });
}

/** Seconds before the set's first big wave reaches the takeoff that the jump lands. */
const JUMP_LEAD = 8;
/**
 * Viewpoint for watching a set peel: 8 m up, 25 m seaward of the takeoff and 35 m to its
 * downline side (the side where the peel distance s grows), so the wave peels toward the camera.
 */
function breakViewpoint(): Vector3 {
  const f = waves.field;
  const p = f.sample(f.peakX, f.peakZ, fieldTmp);
  const kLen = Math.hypot(p.kx, p.kz) || 1;
  const khx = p.kx / kLen;
  const khz = p.kz / kLen;
  const sPlus = f.sample(f.peakX - khz * 35, f.peakZ + khx * 35, fieldTmp).s;
  const sMinus = f.sample(f.peakX + khz * 35, f.peakZ - khx * 35, fieldTmp).s;
  const side = sPlus >= sMinus ? 1 : -1;
  return new Vector3(f.peakX - khx * 25 - khz * 35 * side, 8, f.peakZ - khz * 25 + khx * 35 * side);
}

function nextSetText(t: number): string {
  const f = waves.field;
  const teLineup = t - f.sample(f.peakX, f.peakZ, fieldTmp).tau;
  const sets = waves.schedule.setsBetween(teLineup - 1, teLineup + 1200, setTmp);
  const s = sets[0];
  if (!s) return 'none scheduled';
  const desc = `${s.waves} waves, ${waves.schedule.faceFt(s).toFixed(1)} ft${s.cleanup ? ' CLEAN-UP' : ''}`;
  return s.start <= teLineup ? `IN NOW (${desc})` : `in ${(s.start - teLineup).toFixed(0)} s (${desc})`;
}
const fieldTmp = makeFieldSample();
const setTmp: SwellSet[] = [];

// ---- frame ----------------------------------------------------------------

renderer.setAnimationLoop((now: number) => {
  const cpuStart = performance.now();

  if (input.pressedThisFrame('toggleDebugPanel')) panel?.toggle();
  freeCam.updateFrame(input);

  const frame = loop.frame(now);
  const simTime = loop.simTime;
  renderT = loop.renderTime(frame.alpha);

  freeCam.applyTo(camera, frame.alpha);
  sky.update(camera, renderT);
  ocean.update(camera, renderT);
  underwater.update(camera, renderT);
  helpers.update(camera);
  probe.update(camera, renderT);
  renderer.render(scene, camera);

  const p = camera.position;
  monitors.position = `${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`;
  monitors.speed = Number(freeCam.speed.toFixed(2));
  monitors.nextSet = nextSetText(renderT);
  const ps = probe.sample;
  monitors.probe = probe.hit
    ? `y ${probe.point.y.toFixed(2)} m  depth ${probe.column.depth.toFixed(1)} m  phase ${ps.phase.toFixed(2)}  foam ${ps.foamAmount.toFixed(2)}  flow ${ps.flowVelocity.length().toFixed(1)} m/s\n` +
      `s ${ps.s.toFixed(0)} m  u ${ps.u.toFixed(1)} m  lip ${Number.isFinite(ps.distanceToLip) ? ps.distanceToLip.toFixed(1) + ' m' : '—'}  @${probe.distance.toFixed(0)} m`
    : 'no hit';
  const cs = camSample;
  sampleWavePoint(p.x, p.y, p.z, renderT, cs);
  monitors.camera = `${cs.isInsideWater ? 'IN WATER' : cs.isInsideTube ? 'IN THE TUBE' : 'air'}  d ${cs.signedDistance.toFixed(2)} m  phase ${cs.phase.toFixed(2)}`;
  monitors.field = `${waves.field.nx}×${waves.field.nz} cells, built in ${waves.field.buildMs.toFixed(0)} ms`;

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
if (DEBUG_UI) {
  Object.assign(window, { __fpv: { camera, freeCam, loop, renderer, scene, waves, sampleWave, sampleWavePoint, probe, monitors, config: { ...configModule } } });
}
