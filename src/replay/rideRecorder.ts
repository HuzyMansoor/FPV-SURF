import { Quaternion, Vector3 } from 'three';
import { replayConfig } from '../config';
import { ManeuverDetector, type Maneuver } from '../scoring/maneuverDetector';
import { TelemetrySampler, makeTelemetryFrame, type TelemetryFrame } from '../scoring/telemetry';
import type { Pose } from '../surfer/pose';
import type { SurferStateName } from '../surfer/stateMachine';
import type { Surfer } from '../surfer/surfer';

const JOINTS: ReadonlyArray<keyof Pose> = [
  'pelvis', 'chest', 'neck', 'head', 'eye', 'lShoulder', 'rShoulder', 'lHand', 'rHand', 'lHip', 'rHip', 'lFoot', 'rFoot', 'elbowPole', 'kneePole',
];
/** Floats per frame: body pos 3 + quat 4, loose board pos 3 + quat 4, on board 1, stance 1, joints 15 × 3. */
export const FRAME_FLOATS = 16 + JOINTS.length * 3;

/** One recorded wave: visual state and telemetry per sim tick, and what the detector saw. */
export interface Recording {
  dt: number;
  t0: number;
  frames: Float32Array[];
  telemetry: TelemetryFrame[];
  maneuvers: Maneuver[];
  /** Sim time of the pop-up and of the ride's end. */
  rideStart: number;
  rideEnd: number;
  end: string;
}

/**
 * Records every ridden wave (spec §5.4, Phase 3: last-wave replay for tuning)
 * and runs the maneuver detector live. Records the state each tick, not the
 * inputs: the ocean is a pure function of time, so playback re-poses the real
 * wave exactly, and a recording still plays after tunables change.
 */
export class RideRecorder {
  readonly detector = new ManeuverDetector();
  readonly live: TelemetryFrame = makeTelemetryFrame();
  /** The last finished wave, if any. */
  last: Recording | null = null;
  private readonly sampler = new TelemetrySampler();
  private rec: Recording | null = null;
  /** Rolling pre-roll while not recording. */
  private readonly ring: Array<{ f: Float32Array; tel: TelemetryFrame }> = [];
  private prevState: SurferStateName = 'paddling';
  private offSince = Number.NaN;

  /** Call after every sim tick. */
  tick(s: Surfer, t: number, dt: number): void {
    const c = replayConfig.values;
    const tel = this.sampler.sample(s, t, makeTelemetryFrame());
    Object.assign(this.live, tel);
    if (s.state !== this.prevState) {
      this.detector.onStateChange(this.prevState, s.state, s.outcome, t);
      if (s.state === 'popUp') this.begin(t, dt);
    }
    this.detector.push(tel);
    const frame = packFrame(s, new Float32Array(FRAME_FLOATS));
    const rec = this.rec;
    if (rec) {
      rec.frames.push(frame);
      rec.telemetry.push(tel);
      const riding = s.state === 'popUp' || s.state === 'riding';
      if (this.prevState === 'riding' && !riding) {
        rec.rideEnd = t;
        rec.end = s.outcome;
      }
      if (riding) this.offSince = Number.NaN;
      else if (Number.isNaN(this.offSince)) this.offSince = t;
      if (!riding && t - this.offSince >= c.postRoll) this.finish();
    } else {
      this.ring.push({ f: frame, tel });
      while (this.ring.length > 0 && this.ring[0]!.tel.t < t - c.preRoll) this.ring.shift();
    }
    this.prevState = s.state;
  }

  /** The recording in progress (for the live overlay), else the last one. */
  get current(): Recording | null {
    return this.rec ?? this.last;
  }

  get recording(): boolean {
    return this.rec !== null;
  }

  private begin(t: number, dt: number): void {
    if (this.rec) this.finish();
    this.detector.reset();
    const pre = this.ring.splice(0);
    this.rec = {
      dt,
      t0: pre.length > 0 ? pre[0]!.tel.t : t,
      frames: pre.map((p) => p.f),
      telemetry: pre.map((p) => p.tel),
      maneuvers: this.detector.maneuvers,
      rideStart: t,
      rideEnd: Number.NaN,
      end: '',
    };
    this.offSince = Number.NaN;
  }

  private finish(): void {
    const rec = this.rec;
    if (!rec) return;
    if (Number.isNaN(rec.rideEnd)) rec.rideEnd = rec.telemetry[rec.telemetry.length - 1]?.t ?? rec.t0;
    rec.maneuvers = this.detector.maneuvers.slice();
    this.last = rec;
    this.rec = null;
  }
}

export function packFrame(s: Surfer, out: Float32Array): Float32Array {
  const b = s.body;
  const l = s.loose;
  out[0] = b.pos.x;
  out[1] = b.pos.y;
  out[2] = b.pos.z;
  out[3] = b.quat.x;
  out[4] = b.quat.y;
  out[5] = b.quat.z;
  out[6] = b.quat.w;
  out[7] = l.pos.x;
  out[8] = l.pos.y;
  out[9] = l.pos.z;
  out[10] = l.quat.x;
  out[11] = l.quat.y;
  out[12] = l.quat.z;
  out[13] = l.quat.w;
  out[14] = s.onBoard ? 1 : 0;
  out[15] = s.poseParams.stance;
  let k = 16;
  for (const j of JOINTS) {
    const v = s.pose[j];
    out[k++] = v.x;
    out[k++] = v.y;
    out[k++] = v.z;
  }
  return out;
}

/** Interpolate two packed frames into a view the surfer visual can draw. */
export function unpackFrame(a: Float32Array, b: Float32Array, u: number, out: ReplayView): ReplayView {
  out.body.pos.set(a[0]!, a[1]!, a[2]!).lerp(tv.set(b[0]!, b[1]!, b[2]!), u);
  out.body.quat.set(a[3]!, a[4]!, a[5]!, a[6]!).slerp(tq.set(b[3]!, b[4]!, b[5]!, b[6]!), u);
  out.loose.pos.set(a[7]!, a[8]!, a[9]!).lerp(tv.set(b[7]!, b[8]!, b[9]!), u);
  out.loose.quat.set(a[10]!, a[11]!, a[12]!, a[13]!).slerp(tq.set(b[10]!, b[11]!, b[12]!, b[13]!), u);
  out.body.prevPos.copy(out.body.pos);
  out.body.prevQuat.copy(out.body.quat);
  out.loose.prevPos.copy(out.loose.pos);
  out.loose.prevQuat.copy(out.loose.quat);
  const src = u < 0.5 ? a : b;
  out.onBoard = src[14]! > 0.5;
  out.poseParams.stance = src[15]!;
  let k = 16;
  for (const j of JOINTS) {
    out.pose[j].set(a[k]!, a[k + 1]!, a[k + 2]!).lerp(tv.set(b[k]!, b[k + 1]!, b[k + 2]!), u);
    k += 3;
  }
  return out;
}

const tv = new Vector3();
const tq = new Quaternion();

export interface ReplayView {
  body: { prevPos: Vector3; pos: Vector3; prevQuat: Quaternion; quat: Quaternion };
  loose: { prevPos: Vector3; pos: Vector3; prevQuat: Quaternion; quat: Quaternion };
  pose: Pose;
  onBoard: boolean;
  poseParams: { stance: number };
}
