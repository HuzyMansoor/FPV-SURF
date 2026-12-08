import { MathUtils, Vector3 } from 'three';
import { catchConfig } from '../config';
import { makeWaveSample, sampleWave } from '../ocean/waveField';
import { approach, wrapAngle } from './boardPhysics';
import { rideStep } from './riding';
import { makeIntent, type SurferIntent } from './stateMachine';
import type { Surfer } from './surfer';

/**
 * Catching & pop-up (spec §6.5). No meters: the board is gliding when it is
 * on the front face, pointed shoreward, and moving with the wave at close to
 * its crest speed. Pop up inside the window after the glide starts; early
 * and the wave passes, late and steep and you pearl.
 *
 * Forgiving mode (the default; spec §15 lists the pop-up window as a
 * difficulty setting) holds an early press until the glide starts, widens
 * the window, and angles the board down the line if you stand up pointed
 * straight at the beach.
 */

const f = new Vector3();
const peelProbe = makeWaveSample();
const assisted = makeIntent();
/** Feet land on the deck at this fraction of the pop-up (matches popUpPose's crouch key). */
export const POPUP_LAND_U = 0.7;

export function forgiving(): boolean {
  return catchConfig.values.assist === 'forgiving';
}

/** Clean pop-up window (s) for the current difficulty. */
export function popupWindow(): number {
  const c = catchConfig.values;
  return c.popupWindow * (forgiving() ? 1 : c.proWindowScale);
}

export function isGliding(s: Surfer): boolean {
  const c = catchConfig.values;
  const b = s.body;
  const w = b.wave;
  const kh = w.waveDirection;
  b.forward(f);
  if (f.x * kh.x + f.z * kh.z < c.minShoreward) return false;
  const face = -b.slopeAlong(kh.x, kh.z); // front face drops toward the beach
  if (face < c.minFaceSlope) return false;
  const along = b.vel.x * kh.x + b.vel.z * kh.z;
  return along >= c.glideRatio * w.waveSpeed;
}

export function beginPopUp(s: Surfer, late: boolean, t: number): void {
  const c = catchConfig.values;
  s.popUpDuration = c.popupTime * (1 + c.popupFatigue * (1 - s.stamina));
  s.popUpLate = late;
  s.popQueued = 0;
  // Which way the wave peels here: toward growing peel distance s.
  const b = s.body;
  const kh = b.wave.waveDirection;
  const sA = sampleWave(b.pos.x - kh.z * 5, b.pos.z + kh.x * 5, t, peelProbe).s;
  const sB = sampleWave(b.pos.x + kh.z * 5, b.pos.z - kh.x * 5, t, peelProbe).s;
  if (sA >= sB) s.peelDir.set(-kh.z, 0, kh.x);
  else s.peelDir.set(kh.z, 0, -kh.x);
  s.assistLeft = forgiving() && c.autoAngle > 0 ? s.popUpDuration + c.autoAngleTime : 0;
  s.enter('popUp');
}

/**
 * Auto-angle (forgiving): standing up within `autoAngle` of straight in, the
 * board is steered that far toward the peel instead, easing out after you're
 * up. Already angled, your line wins. Returns the intent to steer with.
 */
export function assistSteer(s: Surfer, dt: number, intent: SurferIntent): SurferIntent {
  if (s.assistLeft <= 0) return intent;
  const c = catchConfig.values;
  s.assistLeft -= dt;
  const kh = s.body.wave.waveDirection;
  const shoreYaw = Math.atan2(-kh.x, -kh.z);
  const A = c.autoAngle * MathUtils.DEG2RAD;
  if (Math.abs(wrapAngle(intent.steerYaw - shoreYaw)) >= A) return intent;
  const hx = kh.x * Math.cos(A) + s.peelDir.x * Math.sin(A);
  const hz = kh.z * Math.cos(A) + s.peelDir.z * Math.sin(A);
  const target = Math.atan2(-hx, -hz);
  const strength = Math.min(1, s.assistLeft / Math.max(c.autoAngleTime, 1e-3));
  s.assistYaw = target;
  Object.assign(assisted, intent);
  assisted.steerYaw = intent.steerYaw + wrapAngle(target - intent.steerYaw) * strength;
  return assisted;
}

export function tickPopUp(s: Surfer, dt: number, intent: SurferIntent, t: number): void {
  const c = catchConfig.values;
  const b = s.body;
  const u = Math.min(s.stateTime / s.popUpDuration, 1);
  const uPrev = Math.max(0, (s.stateTime - dt) / s.popUpDuration);
  s.advanceStrokes(dt);
  // Planing takes over as you come up; looking down the line sets the angle (spec §6.5).
  rideStep(s, dt, assistSteer(s, dt, intent), { standing: u, turnScale: 0.5 + 0.5 * u });
  s.glide = approach(s.glide, 1, 4, dt);
  s.crouch = MathUtils.lerp(0.8, 0.45, u);
  if (uPrev < POPUP_LAND_U && u >= POPUP_LAND_U) {
    s.sinceLanded = 0;
    s.shake = Math.max(s.shake, 0.25);
  }
  if (s.headInBreakingWater(t)) return s.enter('wipeout', 'lip');
  b.forward(f);
  const noseDown = Math.atan(Math.max(0, -b.slopeAlong(f.x, f.z))) * MathUtils.RAD2DEG;
  if (noseDown > c.pronePearlAngle) return s.enter('wipeout', 'pearl');
  if (u >= 1) s.enter('riding', s.popUpLate ? 'late' : 'caught');
}
