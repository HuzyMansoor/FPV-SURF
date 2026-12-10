import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { makeWaveSample, sampleWave, sampleWaveNear, type WaveSample } from '../ocean/waveField';
import { boardConfig, paddleConfig } from '../config';

export const G = 9.81;
const FT = 0.3048;
const IN = 0.0254;

/** Board dimensions in metres, from the board config. */
export function boardDims(): { length: number; width: number; thickness: number } {
  const b = boardConfig.values;
  return { length: b.lengthFt * FT, width: b.widthIn * IN, thickness: b.thicknessIn * IN };
}

/**
 * Board + surfer as one body (spec §6). Everything is per unit mass.
 *
 * `pos` is the board's reference point: the middle of its bottom. The board
 * points along `heading` (yaw; forward = (−sin, 0, −cos), the camera
 * convention) and tilts with the smoothed water normal `up`, plus visual
 * offsets (sitting nose-up, banking). Water comes only from `sampleWave`.
 */
export class SurferBody {
  readonly pos = new Vector3();
  readonly prevPos = new Vector3();
  readonly vel = new Vector3();
  heading = 0;
  prevHeading = 0;
  yawRate = 0;
  /** Smoothed board-up (water normal). */
  readonly up = new Vector3(0, 1, 0);
  /** Extra board pitch (rad, + = nose up) and roll (rad, + = right rail down) on top of the water normal. */
  pitchOffset = 0;
  rollOffset = 0;
  readonly quat = new Quaternion();
  readonly prevQuat = new Quaternion();
  /** Water under the board this tick. */
  readonly wave: WaveSample = makeWaveSample();

  private readonly m = new Matrix4();
  private readonly f = new Vector3();
  private readonly r = new Vector3();
  private readonly b = new Vector3();
  private readonly qTmp = new Quaternion();
  private readonly axis = new Vector3();

  place(x: number, z: number, heading: number, t: number): void {
    sampleWave(x, z, t, this.wave);
    this.pos.set(x, this.wave.height - paddleConfig.values.proneDraft, z);
    this.prevPos.copy(this.pos);
    this.vel.set(0, 0, 0);
    this.heading = this.prevHeading = heading;
    this.yawRate = 0;
    this.up.copy(this.wave.normal);
    this.pitchOffset = this.rollOffset = 0;
    this.updateOrientation(0);
    this.prevQuat.copy(this.quat);
  }

  /**
   * Start of every tick: remember the last pose (for render interpolation) and sample the water.
   * `track`: riding on the surface, so stay on the surface nearest the board (face or lip top).
   */
  begin(t: number, track = false): WaveSample {
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    this.prevHeading = this.heading;
    if (track) return sampleWaveNear(this.pos.x, this.pos.z, t, this.pos.y, this.wave);
    return sampleWave(this.pos.x, this.pos.z, t, this.wave);
  }

  forward(out: Vector3): Vector3 {
    return out.set(-Math.sin(this.heading), 0, -Math.cos(this.heading));
  }

  right(out: Vector3): Vector3 {
    return out.set(Math.cos(this.heading), 0, -Math.sin(this.heading));
  }

  /** Horizontal speed (m/s). */
  get speed(): number {
    return Math.hypot(this.vel.x, this.vel.z);
  }

  /** Board-up follows the water normal with response `rate` (1/s); rebuild the orientation. */
  updateOrientation(dt: number, rate = 12): void {
    const k = dt > 0 ? 1 - Math.exp(-rate * dt) : 1;
    this.up.lerp(this.wave.normal, k).normalize();
    // Basis: forward projected onto the plane normal to up.
    this.forward(this.f);
    this.f.addScaledVector(this.up, -this.f.dot(this.up)).normalize();
    this.r.crossVectors(this.f, this.up).normalize();
    this.b.copy(this.f).negate();
    this.m.makeBasis(this.r, this.up, this.b);
    this.quat.setFromRotationMatrix(this.m);
    if (this.pitchOffset !== 0) this.quat.multiply(this.qTmp.setFromAxisAngle(this.axis.set(1, 0, 0), this.pitchOffset));
    if (this.rollOffset !== 0) this.quat.multiply(this.qTmp.setFromAxisAngle(this.axis.set(0, 0, 1), -this.rollOffset));
  }

  /** Turn toward `targetYaw` at up to `maxRate` (rad/s), yaw rate easing with `response` (1/s); `extraYaw` adds a direct yaw rate. */
  steer(dt: number, targetYaw: number, gain: number, maxRate: number, response: number, extraYaw = 0): void {
    const diff = wrapAngle(targetYaw - this.heading);
    const want = MathUtils.clamp(gain * diff, -maxRate, maxRate) + extraYaw;
    this.yawRate += (want - this.yawRate) * (1 - Math.exp(-response * dt));
    this.heading = wrapAngle(this.heading + this.yawRate * dt);
  }

  /**
   * Surface-slope push: the part of gravity along the water surface, which is
   * also what accelerates the water itself (Froude–Krylov). On a steep front
   * face it surfs the body toward the trough; this is what catches a wave.
   */
  applySlope(dt: number, coupling: number): void {
    const n = this.wave.normal;
    const a = G * n.y * coupling;
    this.vel.x += a * n.x * dt;
    this.vel.z += a * n.z * dt;
  }

  /**
   * Water drag on the horizontal velocity relative to the water (flow × flowShare),
   * split along and across the board. Semi-implicit: v ← v / (1 + dt·(k|v| + b)).
   * Returns the sideways acceleration the rails had to supply (m/s²).
   * `gripMax` caps it: beyond, the board slides (returned through `slid`) and the
   * rails hold only `gripMax × slideGrip` (sliding grip is lower than holding grip).
   * `slid.slip` returns the slip angle (rad, signed: + = sliding toward the board's right).
   */
  applyDrag(
    dt: number,
    flowShare: number,
    kL: number,
    bL: number,
    kT: number,
    bT: number,
    gripMax = Infinity,
    slid?: { value: boolean; slip?: number },
    slideGrip = 1,
  ): number {
    const fl = this.wave.flowVelocity;
    const rx = this.vel.x - fl.x * flowShare;
    const rz = this.vel.z - fl.z * flowShare;
    this.forward(this.f);
    const vL = rx * this.f.x + rz * this.f.z;
    const vT = rx * -this.f.z + rz * this.f.x; // right = (−f.z, 0, f.x)
    if (slid) slid.slip = Math.atan2(vT, Math.max(vL, 0.5));
    const nL = vL / (1 + dt * (kL * Math.abs(vL) + bL));
    let nT = vT / (1 + dt * (kT * Math.abs(vT) + bT));
    let aT = (vT - nT) / dt;
    if (slid) slid.value = false;
    if (aT > gripMax || aT < -gripMax) {
      aT = Math.sign(aT) * gripMax * slideGrip;
      nT = vT - aT * dt;
      if (slid) slid.value = true;
    }
    this.vel.x = fl.x * flowShare + nL * this.f.x - nT * this.f.z;
    this.vel.z = fl.z * flowShare + nL * this.f.z + nT * this.f.x;
    return aT;
  }

  /** Thrust along the board (m/s² × dt). */
  push(dt: number, accel: number): void {
    this.forward(this.f);
    this.vel.x += this.f.x * accel * dt;
    this.vel.z += this.f.z * accel * dt;
  }

  /** Floating: the board bottom follows `targetY` with a damped heave spring, relative to the surface's vertical motion. */
  heave(dt: number, targetY: number, surfaceVy: number): void {
    const p = paddleConfig.values;
    const w = p.heaveFreq;
    if (this.pos.y > this.wave.height + 0.3) {
      this.vel.y -= G * dt; // clear of the water: falling
    } else {
      this.vel.y += (w * w * (targetY - this.pos.y) - 2 * p.heaveDamping * w * (this.vel.y - surfaceVy)) * dt;
    }
  }

  /** Planing: the board rides on the surface. */
  glue(dt: number): void {
    const y = this.wave.height;
    this.vel.y = dt > 0 ? (y - this.pos.y) / dt : 0;
    this.pos.y = y;
  }

  /** Move horizontally (and vertically unless glued this tick). */
  integrate(dt: number, vertical: boolean): void {
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    if (vertical) this.pos.y += this.vel.y * dt;
  }

  /** Slope of the water under the board along a horizontal unit direction (rise per run, + = uphill). */
  slopeAlong(dx: number, dz: number): number {
    const n = this.wave.normal;
    return -(n.x * dx + n.z * dz) / Math.max(n.y, 1e-3);
  }

  /** Angle of the water surface from horizontal (rad). */
  get faceAngle(): number {
    return Math.acos(MathUtils.clamp(this.wave.normal.y, -1, 1));
  }
}

export function wrapAngle(a: number): number {
  return a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
}

/** Frame-rate-independent exponential approach of `cur` toward `target` at `rate` (1/s). */
export function approach(cur: number, target: number, rate: number, dt: number): number {
  return cur + (target - cur) * (1 - Math.exp(-rate * dt));
}
