import { MathUtils, Vector3 } from 'three';
import { catchConfig } from '../config';
import { approach } from './boardPhysics';
import { rideStep } from './riding';
import type { SurferIntent } from './stateMachine';
import type { Surfer } from './surfer';

/**
 * Catching & pop-up (spec §6.5). No meters: the board is gliding when it is
 * on the front face, pointed shoreward, and moving with the wave at close to
 * its crest speed. Pop up inside the window after the glide starts; early
 * and the wave passes, late and steep and you pearl.
 */

const f = new Vector3();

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

export function beginPopUp(s: Surfer, late: boolean): void {
  const c = catchConfig.values;
  s.popUpDuration = c.popupTime * (1 + c.popupFatigue * (1 - s.stamina));
  s.popUpLate = late;
  s.enter('popUp');
}

export function tickPopUp(s: Surfer, dt: number, intent: SurferIntent, t: number): void {
  const c = catchConfig.values;
  const b = s.body;
  const u = Math.min(s.stateTime / s.popUpDuration, 1);
  s.advanceStrokes(dt);
  // Planing takes over as you come up; looking down the line sets the angle (spec §6.5).
  rideStep(s, dt, intent, { standing: u, turnScale: 0.5 + 0.5 * u });
  s.glide = approach(s.glide, 1, 4, dt);
  s.crouch = MathUtils.lerp(0.8, 0.45, u);
  if (s.headInBreakingWater(t)) return s.enter('wipeout', 'lip');
  b.forward(f);
  const noseDown = Math.atan(Math.max(0, -b.slopeAlong(f.x, f.z))) * MathUtils.RAD2DEG;
  if (noseDown > c.pronePearlAngle) return s.enter('wipeout', 'pearl');
  if (u >= 1) s.enter('riding', s.popUpLate ? 'late' : 'caught');
}
