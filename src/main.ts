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
import { cameraConfig, comfortConfig, notifyConfigChange, onConfigChange, renderConfig, simConfig, tutorialConfig } from './config';
import { FixedStepLoop } from './core/loop';
import { Input } from './core/input';
import { FreeCam } from './camera/freeCam';
import { FirstPersonRig, verticalFov } from './camera/firstPersonRig';
import { ChaseCam } from './camera/chaseCam';
import { Surfer } from './surfer/surfer';
import { SurferVisual } from './surfer/body';
import { PlayerController } from './surfer/playerController';
import { makeIntent } from './surfer/stateMachine';
import { TurnVignette } from './ui/vignette';
import { Coach } from './surfer/coach';
import { CoachView } from './ui/coachView';
import { ControlsCard } from './ui/controlsCard';
import { insideSpawn, lineupSpawn } from './world/spawn';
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
import { RideRecorder } from './replay/rideRecorder';
import { ReplayPlayer } from './replay/replayPlayer';
import { ManeuverOverlay } from './ui/maneuverOverlay';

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
  setFov(0);
}

/** Config FOV is horizontal (spec §5.1); three.js wants vertical. `push` adds degrees (catch feedback). */
let fovKey = '';
function setFov(push: number): void {
  const fov = verticalFov(cameraConfig.values.fov + push, camera.aspect);
  const key = `${fov.toFixed(3)}|${camera.near}|${camera.far}|${camera.aspect}`;
  if (key === fovKey) return;
  fovKey = key;
  camera.fov = fov;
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
  camera.near = c.near;
  camera.far = c.far;
  fovKey = '';
  setFov(0);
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

// Debug free cam starts in the channel beside the takeoff, looking out to sea toward the sets (sun behind them).
const peak = waves.field;
const freeCam = new FreeCam(new Vector3(peak.peakX + 140, 3, peak.peakZ - 20), 0.35, -0.05);

// The surfer starts inside, to paddle out to the lineup.
const surfer = new Surfer();
const visual = new SurferVisual(scene);
const controller = new PlayerController();
const fpRig = new FirstPersonRig();
const chaseCam = new ChaseCam();
const vignette = new TurnVignette(app);
const idleIntent = makeIntent();
// Every ridden wave is recorded, and the maneuver detector runs on it live (R replays the last one).
const recorder = new RideRecorder();
const replay = new ReplayPlayer(document.body);

/**
 * Which view drives the camera. 'first' is the player's view, which is
 * third-person when the comfort option says so (V or the controls card
 * toggle it); 'free' is the debug fly cam.
 */
type ViewMode = 'first' | 'third' | 'free';
let viewMode: ViewMode = 'first';
function activeView(): ViewMode {
  return viewMode === 'first' && comfortConfig.values.thirdPerson ? 'third' : viewMode;
}
function setThirdPerson(on: boolean): void {
  comfortConfig.values.thirdPerson = on;
  notifyConfigChange(comfortConfig, 'thirdPerson');
}

function spawnSurfer(where: 'inside' | 'lineup'): void {
  const sp = where === 'inside' ? insideSpawn(waves) : lineupSpawn(waves);
  surfer.spawn(sp.x, sp.z, sp.heading, loop.simTime);
  if (where === 'lineup') surfer.enter('sitting');
  controller.reset(sp.heading);
  chaseCam.reset();
}

// ---- simulation -----------------------------------------------------------

const loop = new FixedStepLoop(simConfig.values, (dt, tick) => {
  const t = tick * dt;
  if (activeView() === 'free') {
    freeCam.tick(dt, input);
    idleIntent.steerYaw = idleIntent.lookYaw = surfer.body.heading;
    surfer.tick(dt, idleIntent, t);
  } else {
    surfer.tick(dt, controller.tick(dt, input, surfer), t);
  }
  recorder.tick(surfer, t, dt);
  input.endTick();
});
spawnSurfer('inside');

// ---- lesson prompts and the controls card ----------------------------------

const coach = new Coach(waves);
const coachView = new CoachView(document.body);

// ---- debug panel (dev builds only) ----------------------------------------

const monitors: Monitors = { surfer: '', lastRide: '', position: '', speed: 0, nextSet: '', probe: '', camera: '', field: '' };
const camSample = makeWavePointSample();
/** Dev server, or a production build made with `npm run build:debug` (for playtest builds). */
const DEBUG_UI = import.meta.env.DEV || import.meta.env['VITE_DEBUG_UI'] === '1';
const controlsCard = new ControlsCard(
  document.body,
  () => {
    spawnSurfer('lineup');
    viewMode = 'first';
  },
  DEBUG_UI,
);
const panel = DEBUG_UI ? new DebugPanel(monitors) : null;
const maneuverOverlay = DEBUG_UI ? new ManeuverOverlay(document.body) : null;
// Playtest builds start with the tuning panel closed (` opens it); the dev server keeps it open.
if (panel && !import.meta.env.DEV) panel.visible = false;
let renderT = 0;
if (panel) {
  const check = new MeshCheck(renderer, ocean);
  Object.assign(window, { __meshCheck: () => ({ result: check.run(camera, renderT), world: check.lastWorld, size: MeshCheck.size }) });
  panel.addCheck('Mesh vs sampleWave()', () => {
    const r = check.run(camera, renderT);
    Object.assign(window, { __lastCheck: r, __lastCheckT: renderT });
    const fmt = (n: string, b: BandStats): string =>
      `${n}: n=${b.count} median ${(b.median * 100).toFixed(1)} cm, p95 ${(b.p95 * 100).toFixed(1)} cm, max ${(b.max * 100).toFixed(1)} cm`;
    const text = [`samples ${r.samples} (+${r.lodFaded} LOD-faded, skipped), >10 cm: ${r.over10cm}`, fmt('<50 m', r.near), fmt('50–300 m', r.mid), fmt('>300 m', r.far), `worst @(${r.worst.x.toFixed(1)}, ${r.worst.z.toFixed(1)}) dist ${r.worst.dist.toFixed(0)} m depth ${r.worst.depth.toFixed(2)} m: mesh ${r.worst.meshY.toFixed(2)} vs ${r.worst.truthY.toFixed(2)}`].join('\n');
    console.info('[mesh check]\n' + text);
    return text;
  });
  panel.addCheck('Respawn: paddle out from inside', () => {
    spawnSurfer('inside');
    viewMode = 'first';
    return 'respawned inside: paddle out to the lineup';
  });
  panel.addCheck('Respawn at the lineup, next set in ~12 s', () => {
    const f = waves.field;
    const tauPeak = f.sample(f.peakX, f.peakZ, fieldTmp).tau;
    const now = loop.simTime;
    const sets = waves.schedule.setsBetween(now - tauPeak, now - tauPeak + 5000, setTmp);
    const s = sets.find((c) => c.start + tauPeak + 0.25 * c.duration - LINEUP_LEAD > now + 1);
    if (s) loop.jumpTo(s.start + tauPeak + 0.25 * s.duration - LINEUP_LEAD);
    spawnSurfer('lineup');
    viewMode = 'first';
    return s ? `at the lineup; ${s.waves} waves, ${waves.schedule.faceFt(s).toFixed(1)} ft arriving` : 'no set scheduled';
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
    viewMode = 'free';
    const vp = breakViewpoint();
    freeCam.teleport(vp, Math.atan2(-(f.peakX - vp.x), -(f.peakZ - vp.z)), -0.25);
    return `jumped to t=${(tArrive - JUMP_LEAD).toFixed(0)} s: ${s.waves} waves, ${waves.schedule.faceFt(s).toFixed(1)} ft`;
  });
  panel.addCheck('Free cam: teleport to lineup', () => {
    viewMode = 'free';
    freeCam.teleport(new Vector3(waves.field.peakX + 140, 3, waves.field.peakZ - 20), 0.35, -0.05);
    return 'teleported';
  });
}

/** Seconds before the set's first big wave reaches the takeoff that the jump lands. */
const JUMP_LEAD = 8;
/** Same for "respawn at the lineup": time to turn and paddle. */
const LINEUP_LEAD = 12;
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
  if (input.pressedThisFrame('toggleHelp')) controlsCard.toggle();
  // R: replay the last wave (not mid-ride); R again goes back to the water where you left it.
  if (input.pressedThisFrame('replay')) {
    if (replay.active) {
      replay.stop();
      loop.held = false;
      input.endTick(); // drop presses made during the replay (Space there means pause, not pop-up)
      chaseCam.reset();
    } else if (recorder.last && surfer.state !== 'riding' && surfer.state !== 'popUp') {
      replay.start(recorder.last, surfer.body.heading);
      loop.held = true;
    }
  }
  if (input.pressedThisFrame('cycleCamera')) {
    // First person → third person → (playtest builds) free cam → first person.
    if (viewMode === 'free') {
      viewMode = 'first';
      setThirdPerson(false);
    } else if (!comfortConfig.values.thirdPerson) {
      setThirdPerson(true);
    } else if (DEBUG_UI) {
      viewMode = 'free';
      freeCam.teleport(camera.position.clone(), controller.lookYaw, controller.lookPitch);
    } else {
      setThirdPerson(false);
    }
    chaseCam.reset();
  }
  const view = activeView();
  if (replay.active) {
    // Look input belongs to the replay's orbit camera.
  } else if (view === 'free') freeCam.updateFrame(input);
  else controller.updateFrame(input, surfer);

  const frame = loop.frame(now);
  const simTime = loop.simTime;
  renderT = replay.active ? replay.update(input, frame.realDt) : loop.renderTime(frame.alpha);

  let push = 0;
  if (replay.active) {
    visual.update(replay.view, 1, false);
    replay.applyCamera(camera, frame.realDt, renderT);
  } else {
    visual.update(surfer, frame.alpha, view === 'first');
    if (view === 'free') freeCam.applyTo(camera, frame.alpha);
    else if (view === 'third') chaseCam.apply(camera, visual, controller, frame.realDt, renderT);
    else {
      fpRig.apply(camera, surfer, visual, controller, frame.realDt);
      push = fpRig.fovPush;
    }
  }
  setFov(push);
  vignette.update(camera, frame.realDt);
  coach.update(surfer, simTime);
  coachView.update(coach.cue, surfer, coach.active && view !== 'free' && !replay.active, controller.lookYaw, tutorialConfig.values.turnLead);
  maneuverOverlay?.update(recorder, view !== 'free' && !replay.active);
  controlsCard.update(surfer.state === 'riding' || surfer.state === 'popUp', (code) => input.isKeyDown(code));
  sky.update(camera, renderT);
  ocean.update(camera, renderT);
  underwater.update(camera, renderT);
  // Debug helpers and the wave probe belong to the free cam; they would clutter the surfer's view.
  helpers.setVisible(view === 'free');
  helpers.update(camera);
  probe.setEnabled(view === 'free');
  probe.update(camera, renderT);
  renderer.render(scene, camera);

  const p = camera.position;
  monitors.position = `${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`;
  monitors.speed = Number((view === 'free' ? freeCam.speed : surfer.body.speed).toFixed(2));
  monitors.surfer = `${surfer.describe()}  [${surfer.outcome}]`;
  const lr = surfer.lastRide;
  monitors.lastRide = lr.end === 'none' ? '—' : `${lr.waveTime.toFixed(1)} s on the wave (${lr.time.toFixed(1)} s up), ${lr.distance.toFixed(0)} m, top ${lr.maxSpeed.toFixed(1)} m/s, ended: ${lr.end}`;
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
    extra: `view  ${view}  ${monitors.position}  ${monitors.speed} m/s${input.isPointerLocked ? '' : '  (click to look)'}\nsurf  ${monitors.surfer}`,
  });
  input.endFrame();
});

// Dev-only handle for console poking and automated smoke tests. Stripped from production builds.
if (DEBUG_UI) {
  Object.assign(window, {
    __fpv: {
      camera, freeCam, loop, renderer, scene, waves, sampleWave, sampleWavePoint, probe, monitors, surfer, controller, input,
      spawnSurfer, coach, setView: (v: ViewMode) => (viewMode = v), config: { ...configModule }, recorder, replay,
    },
  });
}
