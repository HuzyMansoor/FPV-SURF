import { MathUtils } from 'three';
import { FIN_SETUPS, boardConfig, paddleConfig, rideConfig, type FinSetup } from '../config';
import { G, approach, wrapAngle } from './boardPhysics';
import { floatStep } from './floating';
import { assistSteer } from './popup';
import type { SurferIntent } from './stateMachine';
import type { Surfer } from './surfer';

/**
 * Riding (spec §6.3). Forces: gravity along the face (the engine), drag
 * relative to the water's flow (so the wave's moving water carries you),
 * planing drag along the board scaled by weight front/back and the fins, and
 * rail + fin grip across it.
 *
 * Turning: the board yaws toward the steer direction at a rate the rider can
 * drive (turn accel / speed; lean, back foot and fins scale it). The rails
 * then have to bend the path to follow the board. If that needs more sideways
 * acceleration than the grip holds, the tail lets go: the rails hold only the
 * lower sliding grip, the board skids at a slip angle to its path, and the
 * sideways scrub plus tail drag bleed speed. A carve inside the grip keeps
 * its speed; an over-cooked one pays for it. Rail assist decides what happens
 * past that (forgiving re-grip vs pro spin-out).
 *
 * Pumping: compress (Shift held) then extend (release). Extending pushes the
 * board into the water; while the board is going down the face that drives it
 * forward, while it climbs it costs speed. Rhythm matched to the wave is speed.
 */

const slid = { value: false, slip: 0 };

export interface RideOpts {
  /** 0 prone drag … 1 planing drag (blends through the pop-up). */
  standing: number;
  turnScale: number;
}

export function rideStep(s: Surfer, dt: number, intent: SurferIntent, o: RideOpts): void {
  const r = rideConfig.values;
  const p = paddleConfig.values;
  const fin = FIN_SETUPS[boardConfig.values.fins as FinSetup] ?? FIN_SETUPS.thruster;
  const b = s.body;
  const w = b.wave;
  const u = o.standing;
  s.weight = approach(s.weight, intent.weight, 8, dt);
  s.lean = approach(s.lean, Math.abs(intent.lean), 8, dt);
  // Hands: drag on the inside of the turn, grab a chosen rail. Only once standing.
  s.handDrag = approach(s.handDrag, intent.handDrag && u >= 1 ? 1 : 0, 10, dt);
  if (Math.abs(b.yawRate) > 0.15) s.handSide = b.yawRate > 0 ? -1 : 1; // inside of the turn (+yaw = turning left)
  s.grab = approach(s.grab, intent.grabRail !== 0 && u >= 1 ? 1 : 0, 10, dt);
  if (intent.grabRail !== 0) s.grabSide = intent.grabRail;
  const wt = s.weight;
  const dragScale = (wt >= 0 ? MathUtils.lerp(1, r.frontFootDrag, wt) : MathUtils.lerp(1, r.backFootDrag, -wt)) * fin.drag;
  const turnScale =
    (wt < 0 ? MathUtils.lerp(1, r.backFootTurn, -wt) : MathUtils.lerp(1, r.frontFootTurn, wt)) *
    o.turnScale *
    fin.pivot *
    MathUtils.lerp(1, r.handDragTurn, s.handDrag) *
    MathUtils.lerp(1, r.grabRailTurn, s.grab);

  b.applySlope(dt, 1);
  // Pump: the extension rate this tick, signed by whether the board is descending.
  const prevC = s.compress;
  s.compress = approach(s.compress, intent.pump && u >= 1 ? 1 : 0, intent.pump ? r.pumpCompressRate : r.pumpExtendRate, dt);
  const extendRate = Math.max(0, (prevC - s.compress) / dt);
  const speed0 = b.speed;
  let descent = 0;
  if (speed0 > 0.5) {
    const slope = b.slopeAlong(b.vel.x / speed0, b.vel.z / speed0);
    descent = -slope / Math.sqrt(1 + slope * slope); // sin of the descent angle along the path
  }
  s.pumpAccel = r.pumpGain * extendRate * descent * u;
  if (s.pumpAccel !== 0) b.push(dt, s.pumpAccel);
  if (extendRate > 0) s.stamina = Math.max(0, s.stamina - r.pumpCost * extendRate * dt);

  const shallow = w.depth < 0.4 ? 1 + 6 * (0.4 - Math.max(w.depth, 0)) : 1;
  const skid = r.skidDrag * Math.abs(Math.sin(s.slip)) * u;
  const kL = MathUtils.lerp(p.proneDrag, r.rideDrag * dragScale, u) * shallow + skid;
  const bL = MathUtils.lerp(p.proneLinearDrag, r.rideLinearDrag * dragScale, u) * shallow + r.handDragDrag * s.handDrag;
  const grip = (r.gripBase + r.gripLean * s.lean) * fin.grip * MathUtils.lerp(1, r.grabRailGrip, s.grab);
  const aT = b.applyDrag(dt, 1, kL, bL, r.railDrag, r.railLinearDrag, grip, slid, r.slideGrip * fin.release);
  s.railAccel = aT;
  s.sliding = slid.value;
  s.slip = slid.slip;

  const speed = b.speed;
  const maxRate = Math.max(r.minTurnRate, ((r.turnAccel + r.turnAccelLean * s.lean) * turnScale) / Math.max(speed, 1));
  b.steer(dt, intent.steerYaw, r.steerGain, maxRate, r.yawResponse);
  // Forgiving: past the re-grip angle the tail bites again, pulling the board back in line with its path.
  if (r.railAssist !== 'pro' && speed > 1) {
    const max = r.forgivingMaxSlip * MathUtils.DEG2RAD;
    const fl = w.flowVelocity;
    const slipNow = wrapAngle(Math.atan2(-(b.vel.x - fl.x), -(b.vel.z - fl.z)) - b.heading); // path yaw − heading
    if (Math.abs(slipNow) > max) {
      const back = slipNow - Math.sign(slipNow) * max;
      b.heading = wrapAngle(b.heading + back * (1 - Math.exp(-12 * dt)));
      b.yawRate *= Math.exp(-6 * dt);
    }
  }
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
  // Crouch: lean, pump compression, hand in the water, hand on the rail (barrel stance).
  const crouch = Math.max(0.35 + 0.35 * s.lean + r.pumpDepth * s.compress + 0.2 * s.handDrag, r.grabRailCrouch * s.grab);
  s.crouch = approach(s.crouch, Math.min(crouch, 1), 10, dt);
  s.glide = approach(s.glide, 0, 1, dt);
  s.stamina = Math.min(1, s.stamina + paddleConfig.values.recoverRiding * dt);
  const speed = b.speed;
  s.ride.time += dt;
  s.ride.distance += speed * dt;
  s.ride.maxSpeed = Math.max(s.ride.maxSpeed, speed);

  if (intent.kickOut) return s.enter('kickOut', 'kickOut');
  if (s.headInBreakingWater(t)) {
    s.lipTime += dt;
    if (s.lipTime > r.lipGrace * MathUtils.lerp(1, r.grabRailLipGrace, s.grab)) {
      s.lipTime = 0;
      s.shake = 1;
      return s.enter('wipeout', 'lip');
    }
  } else s.lipTime = 0;
  const w = b.wave;
  // Pro rail assist: a skid held way past the line spins you out.
  if (Math.abs(s.slip) > r.spinOutSlip * MathUtils.DEG2RAD && s.sliding) s.spinTime += dt;
  else s.spinTime = Math.max(0, s.spinTime - 2 * dt);
  if (r.railAssist === 'pro' && s.spinTime > r.spinOutTime) {
    s.spinTime = 0;
    s.shake = 0.7;
    return s.enter('wipeout', 'spinOut');
  }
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
