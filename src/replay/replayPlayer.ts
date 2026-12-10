import { MathUtils, Quaternion as MathQuat, Vector3, type PerspectiveCamera } from 'three';
import { cameraConfig, replayConfig } from '../config';
import type { Input } from '../core/input';
import { makeWaveSample, sampleWave } from '../ocean/waveField';
import { makePose } from '../surfer/pose';
import type { Maneuver } from '../scoring/maneuverDetector';
import { unpackFrame, type Recording, type ReplayView } from './rideRecorder';

const SPEEDS = [0.125, 0.25, 0.5, 1, 2];

const KIND_COLOR: Record<string, string> = {
  bottomTurn: '#4fc3f7',
  topTurn: '#ffb74d',
  snap: '#ff7043',
  reentry: '#ff5252',
  cutback: '#ba68c8',
  roundhouse: '#ce93d8',
  carve: '#90a4ae',
  floater: '#fff176',
  tube: '#69f0ae',
  pumping: '#a1887f',
  kickOut: '#e0e0e0',
  wipeout: '#ef5350',
};

/**
 * Last-wave replay (spec §5.4; Phase 3 version, a tuning tool): third-person
 * orbit camera around the recorded surfer, the real wave re-posed at the
 * recorded time, the detector's labels on a timeline. Space pause, ←/→ scrub,
 * ↑/↓ speed, mouse orbits, click the timeline to jump, R to leave.
 */
export class ReplayPlayer {
  active = false;
  time = 0;
  private rec: Recording | null = null;
  private playing = true;
  private speedIdx = 3;
  private yaw = 0;
  private pitch = 0.25;
  private readonly target = new Vector3();
  private readonly camPos = new Vector3();
  private started = false;
  private readonly water = makeWaveSample();
  readonly view: ReplayView = {
    body: { prevPos: new Vector3(), pos: new Vector3(), prevQuat: new MathQuat(), quat: new MathQuat() },
    loose: { prevPos: new Vector3(), pos: new Vector3(), prevQuat: new MathQuat(), quat: new MathQuat() },
    pose: makePose(),
    onBoard: true,
    poseParams: { stance: 1 },
  };
  private readonly el: HTMLDivElement;
  private readonly head: HTMLDivElement;
  private readonly now: HTMLDivElement;
  private readonly tel: HTMLDivElement;
  private readonly bar: HTMLDivElement;
  private readonly cursor: HTMLDivElement;
  private readonly list: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.el = div(parent, 'replay hidden');
    this.head = div(this.el, 'rp-head');
    this.now = div(this.el, 'rp-now');
    this.tel = div(this.el, 'rp-tel');
    this.bar = div(this.el, 'rp-bar');
    this.cursor = div(this.bar, 'rp-cursor');
    this.list = div(this.el, 'rp-list');
    this.bar.addEventListener('mousedown', (e) => {
      if (!this.rec) return;
      const r = this.bar.getBoundingClientRect();
      this.time = this.rec.t0 + ((e.clientX - r.left) / r.width) * this.duration;
      e.stopPropagation();
    });
  }

  get duration(): number {
    return this.rec ? this.rec.frames.length * this.rec.dt : 0;
  }

  start(rec: Recording, heading: number): void {
    this.rec = rec;
    this.active = true;
    this.time = Math.max(rec.t0, rec.rideStart - 1);
    this.playing = true;
    this.speedIdx = 3;
    this.yaw = heading + Math.PI * 0.7;
    this.pitch = 0.25;
    this.started = false;
    this.el.classList.remove('hidden');
    this.buildTimeline(rec);
  }

  stop(): void {
    this.active = false;
    this.el.classList.add('hidden');
  }

  /** Per rendered frame. Returns the time to render the world at. */
  update(input: Input, realDt: number): number {
    const rec = this.rec;
    if (!rec) return this.time;
    if (input.pressedThisFrame('replayPause')) this.playing = !this.playing;
    if (input.pressedThisFrame('replayFaster')) this.speedIdx = Math.min(this.speedIdx + 1, SPEEDS.length - 1);
    if (input.pressedThisFrame('replaySlower')) this.speedIdx = Math.max(this.speedIdx - 1, 0);
    const speed = SPEEDS[this.speedIdx]!;
    const scrub = input.axis('replayBack', 'replayForward');
    if (scrub !== 0) this.time += scrub * realDt * 2;
    else if (this.playing) this.time += realDt * speed;
    const end = rec.t0 + (rec.frames.length - 1) * rec.dt;
    if (this.time >= end) {
      this.time = end;
      this.playing = false;
    }
    this.time = Math.max(this.time, rec.t0);
    const { dx, dy } = input.consumeLook();
    const sens = cameraConfig.values.mouseSensitivity;
    this.yaw -= dx * sens;
    this.pitch = MathUtils.clamp(this.pitch + dy * sens, -0.1, 1.3);
    input.consumeWheel();

    const f = (this.time - rec.t0) / rec.dt;
    const i = Math.min(Math.floor(f), rec.frames.length - 1);
    const j = Math.min(i + 1, rec.frames.length - 1);
    unpackFrame(rec.frames[i]!, rec.frames[j]!, f - i, this.view);

    this.cursor.style.left = `${((this.time - rec.t0) / this.duration) * 100}%`;
    this.head.textContent = `REPLAY  ×${speed}${this.playing ? '' : '  (paused)'}   Space pause · ←/→ scrub · ↑/↓ speed · mouse orbits · click the bar to jump · R exit`;
    const tl = rec.telemetry[i];
    const showLabels = replayConfig.values.labels;
    const active = showLabels ? rec.maneuvers.filter((m) => this.time >= m.t0 && this.time <= m.t1 + 0.6) : [];
    this.now.textContent = active.map((m) => m.label).join('  ·  ');
    if (tl) {
      this.tel.textContent =
        `t ${(this.time - rec.rideStart).toFixed(2)} s  ${tl.state}  ${tl.speed.toFixed(1)} m/s  slip ${(tl.slip * 57.3).toFixed(0)}°${tl.sliding ? ' SKID' : ''}  ` +
        `face ${Number.isNaN(tl.facePos) ? '—' : tl.facePos.toFixed(2)} of ${tl.faceHeight.toFixed(1)} m  line ${(tl.theta * 57.3).toFixed(0)}°  yaw ${tl.yawRate.toFixed(1)} rad/s  ` +
        `rail ${tl.railAccel.toFixed(1)} m/s²${tl.pumpAccel > 0.05 ? `  pump +${tl.pumpAccel.toFixed(1)}` : ''}${tl.inTube ? '  IN TUBE' : ''}${tl.layer > 0 ? '  ON LIP' : ''}`;
    }
    return this.time;
  }

  /** Orbit camera around the recorded surfer. */
  applyCamera(camera: PerspectiveCamera, realDt: number, t: number): void {
    const c = replayConfig.values;
    const p = this.view.onBoard ? this.view.body.pos : this.view.body.pos;
    const k = this.started ? 1 - Math.exp(-8 * realDt) : 1;
    this.target.lerp(this.camPos.set(p.x, p.y + 0.9, p.z), k);
    this.started = true;
    const ce = Math.cos(this.pitch);
    this.camPos.set(
      this.target.x + Math.sin(this.yaw) * ce * c.distance,
      this.target.y + c.height + Math.sin(this.pitch) * c.distance,
      this.target.z + Math.cos(this.yaw) * ce * c.distance,
    );
    const surface = sampleWave(this.camPos.x, this.camPos.z, t, this.water).height;
    this.camPos.y = Math.max(this.camPos.y, surface + 0.4);
    camera.position.copy(this.camPos);
    camera.lookAt(this.target);
  }

  private buildTimeline(rec: Recording): void {
    for (const el of Array.from(this.bar.querySelectorAll('.rp-seg'))) el.remove();
    this.list.textContent = '';
    const D = this.duration;
    const ride = div(this.bar, 'rp-seg rp-ride');
    const re = Number.isNaN(rec.rideEnd) ? rec.t0 + D : rec.rideEnd;
    ride.style.left = `${((rec.rideStart - rec.t0) / D) * 100}%`;
    ride.style.width = `${((re - rec.rideStart) / D) * 100}%`;
    const rows: number[] = [];
    for (const m of rec.maneuvers) {
      // Stack overlapping labels in rows.
      let row = 0;
      while ((rows[row] ?? -Infinity) > m.t0) row++;
      rows[row] = m.t1 + 0.4;
      const seg = div(this.bar, 'rp-seg');
      seg.style.left = `${((m.t0 - rec.t0) / D) * 100}%`;
      seg.style.width = `${Math.max(((m.t1 - m.t0) / D) * 100, 0.6)}%`;
      seg.style.top = `${14 + row * 13}px`;
      seg.style.background = KIND_COLOR[m.kind] ?? '#fff';
      seg.title = `${m.label}: ${m.detail}`;
      seg.textContent = m.label;
      if (!m.made) seg.classList.add('rp-miss');
      const li = div(this.list, 'rp-item');
      li.textContent = `${(m.t0 - rec.rideStart).toFixed(1)} s  ${m.label}${m.made ? '' : ' ✗'}  — ${m.detail}`;
      li.style.borderLeftColor = KIND_COLOR[m.kind] ?? '#fff';
      li.addEventListener('mousedown', (e) => {
        this.time = Math.max(rec.t0, m.t0 - 0.8);
        this.playing = true;
        e.stopPropagation();
      });
    }
    this.bar.style.height = `${18 + Math.max(rows.length, 1) * 13}px`;
    if (rec.maneuvers.length === 0) div(this.list, 'rp-item').textContent = 'No maneuvers detected on this wave.';
    const end = div(this.list, 'rp-item');
    end.textContent = `Ride ended: ${rec.end || '—'}`;
  }

  /** Maneuvers of the replayed wave (for tests). */
  get maneuvers(): readonly Maneuver[] {
    return this.rec?.maneuvers ?? [];
  }
}

function div(parent: HTMLElement, cls: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  parent.appendChild(d);
  return d;
}
