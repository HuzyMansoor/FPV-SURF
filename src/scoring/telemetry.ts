import { Vector3 } from 'three';
import { maneuverConfig } from '../config';
import { makeWavePointSample, makeWaveSample, sampleWave, sampleWavePoint } from '../ocean/waveField';
import type { SurferStateName } from '../surfer/stateMachine';
import type { Surfer } from '../surfer/surfer';

/**
 * What the maneuver detector sees each tick (spec §8: "detected from physics
 * data"). Everything here is measured from the surfer's physics state and the
 * wave probe; nothing comes from the controls.
 *
 * Wave frame: `along` is the speed toward the unbroken shoulder (down the line),
 * `up` the speed up the face in the wave's moving frame (crest speed minus the
 * shoreward speed), so `theta = atan2(up, along)` is the line on the face:
 * 0° down the line, +90° straight up the face, −90° straight down it, ±180°
 * back toward the breaking pocket.
 */
export interface TelemetryFrame {
  t: number;
  state: SurferStateName;
  speed: number;
  heading: number;
  yawRate: number;
  slip: number;
  sliding: boolean;
  railAccel: number;
  lean: number;
  weight: number;
  pumpAccel: number;
  handDrag: number;
  grab: number;
  /** 0 trough … 1 crest of the face under the board (NaN where there is no face to speak of). */
  facePos: number;
  /** Face height trough to crest (m). */
  faceHeight: number;
  along: number;
  up: number;
  theta: number;
  /** Toe side faces the wave (frontside). */
  frontside: boolean;
  /** 0 on the face / flats, 1 on top of a lip (floater). */
  layer: number;
  /** The rider's head is in the air under the lip. */
  inTube: boolean;
  phase: number;
  foam: number;
  distanceToLip: number;
  x: number;
  y: number;
  z: number;
}

export function makeTelemetryFrame(): TelemetryFrame {
  return {
    t: 0, state: 'paddling', speed: 0, heading: 0, yawRate: 0, slip: 0, sliding: false, railAccel: 0, lean: 0, weight: 0,
    pumpAccel: 0, handDrag: 0, grab: 0, facePos: Number.NaN, faceHeight: 0, along: 0, up: 0, theta: 0, frontside: true,
    layer: 0, inTube: false, phase: 0, foam: 0, distanceToLip: Infinity, x: 0, y: 0, z: 0,
  };
}

export class TelemetrySampler {
  private readonly ws = makeWaveSample();
  private readonly ps = makeWavePointSample();
  private readonly eye = new Vector3();
  private faceTick = 0;
  private facePos = Number.NaN;
  private faceHeight = 0;
  private dlx = 0;
  private dlz = 0;

  /** Fill `out` for this tick (call after the surfer has ticked). */
  sample(s: Surfer, t: number, out: TelemetryFrame): TelemetryFrame {
    const b = s.body;
    const w = b.wave;
    const c = maneuverConfig.values;
    out.t = t;
    out.state = s.state;
    out.speed = b.speed;
    out.heading = b.heading;
    out.yawRate = b.yawRate;
    out.slip = s.slip;
    out.sliding = s.sliding;
    out.railAccel = s.railAccel;
    out.lean = s.lean;
    out.weight = s.weight;
    out.pumpAccel = s.pumpAccel;
    out.handDrag = s.handDrag;
    out.grab = s.grab;
    out.layer = w.layer;
    out.phase = w.phase;
    out.foam = w.foamAmount;
    out.distanceToLip = w.distanceToLip;
    out.x = b.pos.x;
    out.y = b.pos.y;
    out.z = b.pos.z;
    const kh = w.waveDirection;
    // Face frame: refresh the face position and the shoulder direction a few times a second.
    if (this.faceTick-- <= 0) {
      this.faceTick = c.faceEvery;
      this.measureFace(b.pos.x, b.pos.z, b.pos.y, kh.x, kh.z, t);
    }
    out.facePos = this.facePos;
    out.faceHeight = this.faceHeight;
    const vk = b.vel.x * kh.x + b.vel.z * kh.z;
    out.along = b.vel.x * this.dlx + b.vel.z * this.dlz;
    out.up = w.waveSpeed - vk;
    out.theta = Math.atan2(out.up, out.along);
    // Toe side: board right for regular, left for goofy. Frontside when it faces up the face (−kh).
    const rx = Math.cos(b.heading);
    const rz = -Math.sin(b.heading);
    const toe = s.poseParams.stance;
    out.frontside = -(rx * kh.x + rz * kh.z) * toe > 0;
    out.inTube = false;
    if (s.onBoard && (w.phase >= 1.8 || w.isInsideTube)) {
      s.eyeWorld(this.eye);
      out.inTube = sampleWavePoint(this.eye.x, this.eye.y, this.eye.z, t, this.ps).isInsideTube;
    }
    return out;
  }

  /** Trough and crest along the wave direction through the board, and the shoulder direction (increasing s). */
  private measureFace(x: number, z: number, y: number, khx: number, khz: number, t: number): void {
    const c = maneuverConfig.values;
    let crest = y;
    for (let d = c.faceStep; d <= c.faceReach; d += c.faceStep) {
      const h = sampleWave(x - khx * d, z - khz * d, t, this.ws).height;
      if (h > crest) crest = h;
      else if (h < crest - 0.5) break;
    }
    let trough = y;
    for (let d = c.faceStep; d <= c.faceReach * 1.5; d += c.faceStep) {
      const h = sampleWave(x + khx * d, z + khz * d, t, this.ws).height;
      if (h < trough) trough = h;
      else if (h > trough + 0.5) break;
    }
    this.faceHeight = crest - trough;
    this.facePos = this.faceHeight >= c.minFace ? Math.min(Math.max((y - trough) / this.faceHeight, 0), 1) : Number.NaN;
    const ex = -khz;
    const ez = khx;
    const sA = sampleWave(x + ex * 3, z + ez * 3, t, this.ws).s;
    const sB = sampleWave(x - ex * 3, z - ez * 3, t, this.ws).s;
    const sg = sA >= sB ? 1 : -1;
    this.dlx = ex * sg;
    this.dlz = ez * sg;
  }

  reset(): void {
    this.faceTick = 0;
  }
}
