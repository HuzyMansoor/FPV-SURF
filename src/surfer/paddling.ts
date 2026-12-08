import { MathUtils, Vector3 } from 'three';
import { catchConfig, paddleConfig } from '../config';
import { approach } from './boardPhysics';
import { floatStep } from './floating';
import { beginPopUp, forgiving, isGliding, popupWindow } from './popup';
import type { SurferIntent } from './stateMachine';
import type { Surfer } from './surfer';

/**
 * Paddling (spec §6.4): alternating strokes (A/D, rhythm = speed), hold W to
 * auto-paddle, steer with look direction + asymmetric strokes, sit up (S),
 * duck dive (Space facing out). Catching (spec §6.5) is prone paddling while
 * the wave carries the board.
 */

const tmpF = new Vector3();

/** Read stroke inputs and start strokes. */
function handleStrokes(s: Surfer, dt: number, intent: SurferIntent): void {
  const p = paddleConfig.values;
  s.advanceStrokes(dt);
  if (s.lockout > 0) {
    s.lockout -= dt;
    return;
  }
  if (intent.paddleLeft) s.startStroke(-1, 1);
  if (intent.paddleRight) s.startStroke(1, 1);
  if (intent.autoPaddle) {
    s.autoTimer -= dt;
    if (s.autoTimer <= 0) {
      if (s.startStroke(s.lastArm < 0 ? 1 : -1, p.autoEfficiency)) s.autoTimer = 1 / p.autoCadence;
    }
  } else {
    s.autoTimer = 0;
  }
}

/** Prone paddling thrust including the catch assist on a face. */
function paddleThrust(s: Surfer, dt: number): number {
  const b = s.body;
  const out = s.strokeOutput();
  let thrust = out.thrust;
  if (s.stroking && s.forWave) {
    const f = b.forward(tmpF);
    const downhill = Math.max(0, -b.slopeAlong(f.x, f.z));
    thrust += catchConfig.values.catchAssist * Math.min(downhill, 1);
  }
  b.push(dt, thrust);
  return out.yaw;
}

function updateForWave(s: Surfer): void {
  const f = s.body.forward(tmpF);
  const kh = s.body.wave.waveDirection;
  s.forWave = f.x * kh.x + f.z * kh.z >= 0;
}

/** Space is both duck dive and pop-up by default: pointed out to sea it dives, pointed at the beach it pops up. */
function spaceIntent(s: Surfer, intent: SurferIntent): 'duck' | 'pop' | null {
  if (intent.duckDive && intent.popUp) return s.forWave ? 'pop' : 'duck';
  if (intent.duckDive) return 'duck';
  if (intent.popUp) return 'pop';
  return null;
}

export function tickPaddling(s: Surfer, dt: number, intent: SurferIntent, t: number): void {
  const p = paddleConfig.values;
  const b = s.body;
  updateForWave(s);
  handleStrokes(s, dt, intent);
  const yaw = paddleThrust(s, dt);
  b.pitchOffset = approach(b.pitchOffset, 0, 4, dt);
  floatStep(s, dt, intent, { draft: p.proneDraft, flowShare: 1, slope: 1, dragScale: 1, turnRate: p.proneTurnRate, extraYaw: yaw });
  s.glide = approach(s.glide, 0, 3, dt);
  if (!s.stroking) s.stamina = Math.min(1, s.stamina + p.recoverProne * dt);

  if (s.headInBreakingWater(t, true)) return s.enter('wipeout', 'lip');
  if (intent.sitToggle) return s.enter('sitting');
  const space = spaceIntent(s, intent);
  if (space === 'duck') {
    s.stamina = Math.max(0, s.stamina - p.duckCost);
    return s.enter('duckDive');
  }
  if (space === 'pop') {
    if (!isGliding(s)) {
      // Forgiving: hold the press and stand the moment the wave takes you.
      if (forgiving() && s.popQueued <= 0) s.popQueued = catchConfig.values.popupBuffer;
      // Strict: too early, the wave isn't carrying you yet. You stop paddling to stand and it passes (spec §6.5).
      else if (!forgiving()) return earlyPress(s);
      return;
    }
    s.glideTime = 0;
    return beginPopUp(s, false, t);
  }
  if (s.popQueued > 0) {
    if (isGliding(s)) {
      s.glideTime = 0;
      return beginPopUp(s, false, t);
    }
    if ((s.popQueued -= dt) <= 0) return earlyPress(s);
  }
  if (isGliding(s)) {
    s.glideTime = 0;
    s.glideLost = 0;
    s.enter('catching');
  }
}

/** Pressed too early: paddling locks while you settle back down, and the wave passes. */
function earlyPress(s: Surfer): void {
  s.popQueued = 0;
  s.lockout = catchConfig.values.earlyLockout;
  s.note('early');
}

export function tickCatching(s: Surfer, dt: number, intent: SurferIntent, t: number): void {
  const p = paddleConfig.values;
  const c = catchConfig.values;
  const b = s.body;
  updateForWave(s);
  handleStrokes(s, dt, intent);
  const yaw = paddleThrust(s, dt);
  floatStep(s, dt, intent, { draft: p.proneDraft, flowShare: 1, slope: 1, dragScale: 1, turnRate: p.proneTurnRate, extraYaw: yaw });
  s.glideTime += dt;
  s.glide = approach(s.glide, 1, 4, dt);

  if (s.headInBreakingWater(t, true)) return s.enter('wipeout', 'lip');
  const f = b.forward(tmpF);
  const noseDown = Math.atan(Math.max(0, -b.slopeAlong(f.x, f.z))) * MathUtils.RAD2DEG;
  const window = popupWindow();
  if (spaceIntent(s, intent) === 'pop' || s.popQueued > 0) {
    const late = s.glideTime > window;
    if (late && noseDown > c.pearlAngle) return s.enter('wipeout', 'pearl');
    return beginPopUp(s, late, t);
  }
  // Stayed down too long on a steep face, or the nose is buried outright: pearl (spec §6.5).
  if ((s.glideTime > window && noseDown > c.pearlAngle) || noseDown > c.pronePearlAngle) return s.enter('wipeout', 'pearl');
  if (isGliding(s)) s.glideLost = 0;
  else if ((s.glideLost += dt) > c.glideLossTime) return s.enter('paddling', 'missed');
}

export function tickSitting(s: Surfer, dt: number, intent: SurferIntent, t: number): void {
  const p = paddleConfig.values;
  const b = s.body;
  updateForWave(s);
  s.advanceStrokes(dt);
  b.pitchOffset = approach(b.pitchOffset, p.sitPitch * MathUtils.DEG2RAD, 4, dt);
  floatStep(s, dt, intent, { draft: p.sitDraft, flowShare: 1, slope: 0.7, dragScale: p.sitDragScale, turnRate: p.sitTurnRate, extraYaw: 0 });
  s.glide = approach(s.glide, 0, 3, dt);
  s.stamina = Math.min(1, s.stamina + p.recoverSitting * dt);
  if (s.headInBreakingWater(t, true)) return s.enter('wipeout', 'lip');
  // Lie back down: S, or just start paddling.
  if (intent.sitToggle || intent.paddleLeft || intent.paddleRight || intent.autoPaddle) {
    s.enter('paddling');
    if (intent.paddleLeft) s.startStroke(-1, 1);
    if (intent.paddleRight) s.startStroke(1, 1);
  }
}

export function tickDuckDive(s: Surfer, dt: number, intent: SurferIntent, _t: number): void {
  const p = paddleConfig.values;
  const b = s.body;
  const u = Math.min(s.stateTime / p.duckTime, 1);
  const under = Math.sin(Math.PI * u);
  s.advanceStrokes(dt);
  // Nose down to push under, nose up to come out behind the wave.
  b.pitchOffset = -0.35 * Math.cos(Math.PI * u);
  b.push(dt, 0.6 * under);
  floatStep(s, dt, intent, {
    draft: p.proneDraft + p.duckDepth * under,
    flowShare: MathUtils.lerp(1, p.duckFlowCoupling, under),
    slope: MathUtils.lerp(1, p.duckFlowCoupling, under),
    dragScale: 1,
    turnRate: p.proneTurnRate * 0.3,
    extraYaw: 0,
  });
  if (u >= 1) s.enter('paddling');
}
