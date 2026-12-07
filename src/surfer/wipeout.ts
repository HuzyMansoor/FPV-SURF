import { Matrix4, Vector3 } from 'three';
import { wipeoutConfig } from '../config';
import { sampleWave } from '../ocean/waveField';
import { G, approach, wrapAngle } from './boardPhysics';
import type { SurferIntent } from './stateMachine';
import type { Surfer } from './surfer';

/**
 * Simple wipeout (spec §6.1, Phase 2): held under for a time that grows with
 * the wave, carried by the whitewater's flow, tumbling; then swim up, pull
 * the board back in on the leash, and lie back down to paddle.
 * Off the board, `body.pos` is the surfer's chest; the board floats free.
 */

const tmp = new Vector3();
const m = new Matrix4();
const fwd = new Vector3();
const right = new Vector3();
const back = new Vector3();

/** Called on entering a wipeout: how long the wave holds you down. */
export function holdDownFor(s: Surfer): number {
  const c = wipeoutConfig.values;
  return c.holdDownBase + c.holdDownPerMetre * Math.max(0, s.body.wave.height);
}

/** Underwater flow: drag toward a share of the surface flow (aerated whitewater). */
function swimDrag(s: Surfer, dt: number, share: number): void {
  s.body.applyDrag(dt, share, 0.6, 2.5, 0.6, 2.5);
}

export function tickWipeout(s: Surfer, dt: number, _intent: SurferIntent, _t: number): void {
  const c = wipeoutConfig.values;
  const b = s.body;
  const w = b.wave;
  if (s.stateTime <= dt) s.holdTime = holdDownFor(s);
  b.heave(dt, w.height - c.holdDepth, 0);
  swimDrag(s, dt, c.flowCoupling);
  b.integrate(dt, true);
  const u = Math.min(s.stateTime / Math.max(s.holdTime, 0.1), 1);
  const rate = c.tumbleRate * (1 - 0.7 * u);
  s.tumblePitch += rate * dt;
  s.tumbleRoll += 0.6 * rate * dt;
  s.setFreeOrientation();
  s.stamina = Math.max(0, s.stamina - c.holdDownDrain * dt);
  if (s.stateTime >= s.holdTime) s.enter('resurfacing');
}

export function tickResurfacing(s: Surfer, dt: number, _intent: SurferIntent, _t: number): void {
  const c = wipeoutConfig.values;
  const b = s.body;
  b.vel.y = c.riseSpeed;
  swimDrag(s, dt, c.flowCoupling);
  b.integrate(dt, true);
  s.tumblePitch = approach(wrapAngle(s.tumblePitch), 0, 3, dt);
  s.tumbleRoll = approach(wrapAngle(s.tumbleRoll), 0, 3, dt);
  s.setFreeOrientation();
  if (b.pos.y >= b.wave.height - 0.35 || s.stateTime > 6) s.enter('recovering');
}

export function tickRecovering(s: Surfer, dt: number, intent: SurferIntent, t: number): void {
  const c = wipeoutConfig.values;
  const b = s.body;
  // Treading water, head out; turn toward where you look.
  b.heave(dt, b.wave.height - 0.35, b.wave.flowVelocity.y);
  swimDrag(s, dt, 1);
  b.integrate(dt, true);
  b.steer(dt, intent.steerYaw, 3, 2, 6);
  s.tumblePitch = approach(s.tumblePitch, 0, 4, dt);
  s.tumbleRoll = approach(s.tumbleRoll, 0, 4, dt);
  s.setFreeOrientation();
  if (s.stateTime >= c.recoverTime) climbOn(s, t);
}

/** Back on the board where it floats, prone, facing the way you were looking. */
function climbOn(s: Surfer, t: number): void {
  const l = s.loose;
  const heading = s.body.heading;
  s.body.place(l.pos.x, l.pos.z, heading, t);
  s.body.vel.copy(l.vel).setY(0);
  s.tumblePitch = s.tumbleRoll = 0;
  s.left.t = s.right.t = Infinity;
  s.enter('paddling');
}

/** Board on the leash: floats on the surface, carried by the water, held within leash length of the surfer. */
export function tickLooseBoard(s: Surfer, dt: number, t: number): void {
  const c = wipeoutConfig.values;
  const l = s.loose;
  const w = sampleWave(l.pos.x, l.pos.z, t, l.wave);
  const k = 1 - Math.exp(-2 * dt);
  l.vel.x += (w.flowVelocity.x - l.vel.x) * k + G * w.normal.y * w.normal.x * dt;
  l.vel.z += (w.flowVelocity.z - l.vel.z) * k + G * w.normal.y * w.normal.z * dt;
  l.pos.x += l.vel.x * dt;
  l.pos.z += l.vel.z * dt;
  l.pos.y = w.height;
  // Leash.
  const p = s.body.pos;
  tmp.set(l.pos.x - p.x, 0, l.pos.z - p.z);
  const d = tmp.length();
  if (d > c.leashLength) {
    tmp.multiplyScalar(1 / d);
    l.pos.x = p.x + tmp.x * c.leashLength;
    l.pos.z = p.z + tmp.z * c.leashLength;
    const out = l.vel.x * tmp.x + l.vel.z * tmp.z;
    if (out > 0) {
      l.vel.x -= out * tmp.x;
      l.vel.z -= out * tmp.z;
    }
  }
  // Orientation: heading on the water normal.
  const n = w.normal;
  fwd.set(-Math.sin(l.heading), 0, -Math.cos(l.heading));
  fwd.addScaledVector(n, -fwd.dot(n)).normalize();
  right.crossVectors(fwd, n).normalize();
  back.copy(fwd).negate();
  m.makeBasis(right, n, back);
  l.quat.setFromRotationMatrix(m);
}
