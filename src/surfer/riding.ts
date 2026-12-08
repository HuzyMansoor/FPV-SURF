import { MathUtils } from 'three';
import { paddleConfig, rideConfig } from '../config';
import { G, approach } from './boardPhysics';
import { floatStep } from './floating';
import { assistSteer } from './popup';
import type { SurferIntent } from './stateMachine';
import type { Surfer } from './surfer';

/**
 * Riding (spec §6.3), Phase 2 subset: trimming down the line.
 * Forces: gravity along the face (the engine), drag relative to the water's
 * flow (so the wave's moving water carries you), planing drag along the
 * board scaled by weight front/back, and rail grip across it, capped (beyond
 * the cap the board slides). The board yaws toward the steer direction at a
 * rate limited by available sideways grip: turn rate = accel / speed.
 */

const slid = { value: false };

export interface RideOpts {
  /** 0 prone drag … 1 planing drag (blends through the pop-up). */
  standing: number;
  turnScale: number;
}

export function rideStep(s: Surfer, dt: number, intent: SurferIntent, o: RideOpts): void {
  const r = rideConfig.values;
  const p = paddleConfig.values;
  const b = s.body;
  const w = b.wave;
  s.weight = approach(s.weight, intent.weight, 8, dt);
  s.lean = approach(s.lean, Math.abs(intent.lean), 8, dt);
  const wt = s.weight;
  const dragScale = wt >= 0 ? MathUtils.lerp(1, r.frontFootDrag, wt) : MathUtils.lerp(1, r.backFootDrag, -wt);
  const turnScale = (wt < 0 ? MathUtils.lerp(1, r.backFootTurn, -wt) : MathUtils.lerp(1, r.frontFootTurn, wt)) * o.turnScale;

  b.applySlope(dt, 1);
  const shallow = w.depth < 0.4 ? 1 + 6 * (0.4 - Math.max(w.depth, 0)) : 1;
  const kL = MathUtils.lerp(p.proneDrag, r.rideDrag * dragScale, o.standing) * shallow;
  const bL = MathUtils.lerp(p.proneLinearDrag, r.rideLinearDrag * dragScale, o.standing) * shallow;
  const grip = r.gripBase + r.gripLean * s.lean;
  const aT = b.applyDrag(dt, 1, kL, bL, r.railDrag, r.railLinearDrag, grip, slid);
  s.railAccel = aT;
  s.sliding = slid.value;

  const speed = b.speed;
  const maxRate = Math.max(r.minTurnRate, ((r.turnAccel + r.turnAccelLean * s.lean) * turnScale) / Math.max(speed, 1));
  b.steer(dt, intent.steerYaw, r.steerGain, maxRate, r.yawResponse);
  b.integrate(dt, false);
  b.glue(dt);
  b.rollOffset = approach(b.rollOffset, -Math.atan(aT / G) * r.bankVisual, 10, dt);
  b.pitchOffset = approach(b.pitchOffset, 0, 6, dt);
  b.updateOrientation(dt, 14);
}

export function tickRiding(s: Surfer, dt: number, intent: SurferIntent, t: number): void {
  const r = rideConfig.values;
  const b = s.body;
  rideStep(s, dt, assistSteer(s, dt, intent), { standing: 1, turnScale: 1 });
  s.crouch = approach(s.crouch, 0.35 + 0.35 * s.lean, 6, dt);
  s.glide = approach(s.glide, 0, 1, dt);
  s.stamina = Math.min(1, s.stamina + paddleConfig.values.recoverRiding * dt);
  const speed = b.speed;
  s.ride.time += dt;
  s.ride.distance += speed * dt;
  s.ride.maxSpeed = Math.max(s.ride.maxSpeed, speed);

  if (intent.kickOut) return s.enter('kickOut', 'kickOut');
  if (s.headInBreakingWater(t)) {
    s.shake = 1;
    return s.enter('wipeout', 'lip');
  }
  const w = b.wave;
  if (b.faceAngle > r.maxFaceAngle * MathUtils.DEG2RAD && w.phase >= 1.8) {
    s.shake = 1;
    return s.enter('wipeout', 'pitched');
  }
  // On the wave: on its front face, or carried by its whitewater.
  const kh = w.waveDirection;
  const face = -b.slopeAlong(kh.x, kh.z);
  const carried = b.vel.x * kh.x + b.vel.z * kh.z > 0.6 * w.waveSpeed;
  const onWave = (face > 0.05 && carried) || (w.phase >= 3 && w.foamAmount > 0.2);
  if (onWave) s.ride.waveTime += dt;
  // Ride over: off the wave and too slow to plane, or run aground.
  if (!onWave && speed < r.endSpeed) s.slowTime += dt;
  else s.slowTime = 0;
  if (s.slowTime > r.endTime || w.depth < 0.25) {
    s.slowTime = 0;
    s.enter('paddling', 'rideOver');
  }
}

/** Kick out (spec §6.6): drop to the board and let the wave pass under, turning back out to sea. */
export function tickKickOut(s: Surfer, dt: number, intent: SurferIntent, _t: number): void {
  const p = paddleConfig.values;
  const b = s.body;
  const kh = b.wave.waveDirection;
  const seaward = Math.atan2(kh.x, kh.z); // yaw whose forward is −kh
  s.advanceStrokes(dt);
  s.crouch = approach(s.crouch, 1, 6, dt);
  b.rollOffset = approach(b.rollOffset, 0, 6, dt);
  floatStep(s, dt, { ...intent, steerYaw: seaward }, {
    draft: p.proneDraft,
    flowShare: 1,
    slope: 0.5,
    dragScale: 2.5,
    turnRate: 3,
    extraYaw: 0,
  });
  if (s.stateTime >= rideConfig.values.kickOutTime) s.enter('paddling');
}
