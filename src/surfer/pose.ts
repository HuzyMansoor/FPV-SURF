import { MathUtils, Vector3 } from 'three';
import { boardDims } from './boardPhysics';

/**
 * Procedural body pose (spec §5.2), as joint positions in a local frame:
 *  - on the board: the board frame (x right rail, y up from the bottom, −z nose);
 *  - free (wipeout): a body frame centred on the chest.
 * The visible rig draws limbs between these joints (elbows and knees by IK);
 * the camera sits at `eye`. Physics uses `eye` too (a lip over the head).
 */
export interface Pose {
  pelvis: Vector3;
  chest: Vector3;
  neck: Vector3;
  head: Vector3;
  eye: Vector3;
  lShoulder: Vector3;
  rShoulder: Vector3;
  lHand: Vector3;
  rHand: Vector3;
  lHip: Vector3;
  rHip: Vector3;
  lFoot: Vector3;
  rFoot: Vector3;
  /** Which way elbows and knees bend (local direction). */
  elbowPole: Vector3;
  kneePole: Vector3;
}

export function makePose(): Pose {
  const v = (): Vector3 => new Vector3();
  return {
    pelvis: v(),
    chest: v(),
    neck: v(),
    head: v(),
    eye: v(),
    lShoulder: v(),
    rShoulder: v(),
    lHand: v(),
    rHand: v(),
    lHip: v(),
    rHip: v(),
    lFoot: v(),
    rFoot: v(),
    elbowPole: v(),
    kneePole: v(),
  };
}

const JOINTS = ['pelvis', 'chest', 'neck', 'head', 'eye', 'lShoulder', 'rShoulder', 'lHand', 'rHand', 'lHip', 'rHip', 'lFoot', 'rFoot', 'elbowPole', 'kneePole'] as const;

export function lerpPose(a: Pose, b: Pose, t: number, out: Pose): Pose {
  for (const j of JOINTS) out[j].lerpVectors(a[j], b[j], t);
  return out;
}

export function copyPose(a: Pose, out: Pose): Pose {
  for (const j of JOINTS) out[j].copy(a[j]);
  return out;
}

/** Stroke arm state for the paddling animation. */
export interface ArmStroke {
  /** Time since this arm's stroke started (s); Infinity = resting. */
  t: number;
}

/** Inputs the pose needs, filled by the surfer each tick. */
export interface PoseParams {
  /** Seconds of the power (pull) and recovery phases of a stroke. */
  strokePower: number;
  strokeRecover: number;
  left: ArmStroke;
  right: ArmStroke;
  /** 0 standing tall … 1 deep crouch. */
  crouch: number;
  /** −1 back foot … +1 front foot. */
  weight: number;
  /** Look direction relative to the board heading (rad). */
  lookYaw: number;
  /** +1 regular (left foot forward), −1 goofy. */
  stance: number;
  /** Seconds of animation clock (leg sculling, idle sway). */
  clock: number;
  /** Riding: hand trailing in the face (0…1), on board side handSide (+1 = right). */
  handDrag: number;
  handSide: number;
  /** Riding: hand on the rail (0…1), rail grabSide (+1 = right). */
  grab: number;
  grabSide: number;
}

const tmpA = new Vector3();

/** Deck height above the board bottom (m). */
export function deckY(): number {
  return boardDims().thickness;
}

export function pronePose(p: PoseParams, out: Pose): Pose {
  const d = deckY();
  // Chest up, chin over the shoulders (eyes ~0.28 m above the deck), so the
  // hands reaching forward to the catch come into a first-person view.
  out.pelvis.set(0, d + 0.12, 0.3);
  out.chest.set(0, d + 0.15, -0.12);
  out.neck.set(0, d + 0.2, -0.3);
  out.head.set(0, d + 0.25, -0.34);
  eyeFrom(out.head, p.lookYaw, 0.08, out.eye);
  out.lShoulder.set(-0.19, d + 0.16, -0.27);
  out.rShoulder.set(0.19, d + 0.16, -0.27);
  out.lHip.set(-0.1, d + 0.11, 0.34);
  out.rHip.set(0.1, d + 0.11, 0.34);
  out.lFoot.set(-0.13, d + 0.14, 1.17);
  out.rFoot.set(0.13, d + 0.14, 1.17);
  strokeHand(p.left, p, -1, d, out.lHand);
  strokeHand(p.right, p, 1, d, out.rHand);
  out.elbowPole.set(0, 1, 0.3);
  out.kneePole.set(0, -1, 0);
  return out;
}

/** Catch point of a stroke (board frame): as far forward as the arm reaches, just in the water. */
const CATCH_Z = -0.8;
const EXIT_Z = 0.25;

/**
 * Hand path of one paddle stroke: catch ahead of the shoulder, pull under the
 * board to the hip, then recover high and wide, reaching forward again (the
 * hand is visible in first person over the last part of the swing).
 */
function strokeHand(arm: ArmStroke, p: PoseParams, side: number, d: number, out: Vector3): Vector3 {
  const rest = tmpA.set(side * 0.27, d + 0.04, -0.3);
  const t = arm.t;
  if (!Number.isFinite(t)) return out.copy(rest);
  const P = p.strokePower;
  const R = p.strokeRecover;
  if (t < P) {
    // Pull: entry ahead → deep under the chest → exit at the hip.
    const u = t / P;
    const z = MathUtils.lerp(CATCH_Z, EXIT_Z, u);
    const y = -0.02 - 0.3 * Math.sin(Math.PI * u);
    return out.set(side * (0.26 + 0.04 * Math.sin(Math.PI * u)), y, z);
  }
  if (t < P + R) {
    // Recovery: elbow out of the water, swing forward, hand drops in ahead.
    const u = (t - P) / R;
    const z = MathUtils.lerp(EXIT_Z, CATCH_Z, MathUtils.smootherstep(u, 0, 1));
    const lift = Math.sin(Math.PI * Math.pow(u, 0.8));
    return out.set(side * (0.27 + 0.12 * lift), -0.02 + 0.3 * lift, z);
  }
  // Settle back onto the rail.
  const u = MathUtils.smoothstep(t - P - R, 0, 0.2);
  return out.set(side * 0.26, -0.02, CATCH_Z).lerp(rest, u);
}

export function sittingPose(p: PoseParams, out: Pose): Pose {
  const d = deckY();
  const sway = 0.015 * Math.sin(p.clock * 1.3);
  out.pelvis.set(0, d + 0.1, 0.14);
  out.chest.set(sway, d + 0.56, 0.1);
  out.neck.set(sway, d + 0.72, 0.08);
  out.head.set(sway, d + 0.84, 0.06);
  eyeFrom(out.head, p.lookYaw, 0.09, out.eye);
  out.lShoulder.set(-0.19 + sway, d + 0.62, 0.1);
  out.rShoulder.set(0.19 + sway, d + 0.62, 0.1);
  out.lHand.set(-0.27, d + 0.05, -0.12);
  out.rHand.set(0.27, d + 0.05, -0.12);
  out.lHip.set(-0.1, d + 0.1, 0.16);
  out.rHip.set(0.1, d + 0.1, 0.16);
  // Legs dangle either side of the board, sculling slowly.
  const k = 0.08 * Math.sin(p.clock * 2.1);
  out.lFoot.set(-0.3, -0.55, -0.05 + k);
  out.rFoot.set(0.3, -0.55, -0.05 - k);
  out.elbowPole.set(0, 0, 1);
  out.kneePole.set(0, 0.3, -1);
  return out;
}

/** Standing in stance (spec §5.2): feet across the stringer, chest to the toe-side rail. */
export function standingPose(p: PoseParams, out: Pose): Pose {
  const d = deckY();
  const toe = p.stance; // +x is the toe side for regular, −x for goofy
  const zBack = 0.58;
  const zFront = -0.05;
  const lean = p.weight * 0.09;
  const h = 0.95 - 0.32 * p.crouch;
  const zMid = 0.5 * (zBack + zFront) - lean;
  out.pelvis.set(0.05 * toe, d + h, zMid);
  out.chest.set(0.1 * toe, d + h + 0.42 - 0.06 * p.crouch, zMid - 0.04 - lean);
  out.neck.set(0.11 * toe, out.chest.y + 0.16, out.chest.z - 0.02);
  out.head.set(0.11 * toe, out.neck.y + 0.12, out.neck.z - 0.02);
  eyeFrom(out.head, p.lookYaw, 0.09, out.eye);
  // Regular: left foot (front) toward the nose. Goofy mirrors.
  const front = toe > 0 ? 'l' : 'r';
  const fs = front === 'l' ? out.lShoulder : out.rShoulder;
  const bs = front === 'l' ? out.rShoulder : out.lShoulder;
  fs.set(out.chest.x, out.chest.y + 0.06, out.chest.z - 0.19);
  bs.set(out.chest.x, out.chest.y + 0.06, out.chest.z + 0.19);
  const fh = front === 'l' ? out.lHand : out.rHand;
  const bh = front === 'l' ? out.rHand : out.lHand;
  // Front arm out over the nose, low (balance); back arm trails by the hip.
  fh.set(0.3 * toe, out.chest.y - 0.32, zFront - 0.36);
  bh.set(0.3 * toe, out.pelvis.y - 0.02, zBack + 0.18);
  // Hand drag: the back hand reaches down into the face beside the board.
  if (p.handDrag > 0) bh.lerp(tmpA.set(0.5 * p.handSide, -0.02, zMid + 0.15), p.handDrag);
  // Grab rail: the hand on that side takes the rail, just ahead of the front foot (toe side) or by the knees.
  if (p.grab > 0) {
    const gh = (p.grabSide > 0) === (front === 'r') ? fh : bh;
    gh.lerp(tmpA.set(0.26 * p.grabSide, d + 0.02, zMid - 0.12), p.grab);
  }
  const fHip = front === 'l' ? out.lHip : out.rHip;
  const bHip = front === 'l' ? out.rHip : out.lHip;
  fHip.set(out.pelvis.x, out.pelvis.y - 0.05, zMid - 0.11);
  bHip.set(out.pelvis.x, out.pelvis.y - 0.05, zMid + 0.11);
  const fFoot = front === 'l' ? out.lFoot : out.rFoot;
  const bFoot = front === 'l' ? out.rFoot : out.lFoot;
  fFoot.set(0, d + 0.04, zFront);
  bFoot.set(0, d + 0.04, zBack);
  out.elbowPole.set(0.3 * toe, -1, 0);
  out.kneePole.set(toe, 0.2, 0);
  return out;
}

const press = makePose();
const crouchKey = makePose();

/**
 * Pop-up (spec §6.5) in three beats: press the chest up on straight arms
 * (hips stay on the deck), snap the feet under into a low crouch with the
 * hands still near the rails, then rise into the riding stance.
 */
export function popUpPose(_p: PoseParams, u: number, prone: Pose, standing: Pose, out: Pose): Pose {
  const d = deckY();
  // Press: hands under the shoulders, chest up at arms' length.
  copyPose(prone, press);
  press.chest.set(0, d + 0.48, -0.1);
  press.neck.set(0, d + 0.6, -0.22);
  press.head.set(0, d + 0.7, -0.3);
  press.eye.copy(press.head).add(tmpA.set(prone.eye.x - prone.head.x, 0.03, prone.eye.z - prone.head.z));
  press.lShoulder.set(-0.19, d + 0.52, -0.16);
  press.rShoulder.set(0.19, d + 0.52, -0.16);
  press.lHand.set(-0.2, d + 0.02, -0.12);
  press.rHand.set(0.2, d + 0.02, -0.12);
  press.pelvis.set(0, d + 0.18, 0.3);
  press.elbowPole.set(0, 0, 1);
  // Crouch: feet where they will stand, hips low, hands just off the deck.
  copyPose(standing, crouchKey);
  const drop = Math.max(0, standing.pelvis.y - (d + 0.45));
  for (const j of ['pelvis', 'chest', 'neck', 'head', 'eye', 'lShoulder', 'rShoulder', 'lHip', 'rHip'] as const) {
    crouchKey[j].y -= drop;
  }
  crouchKey.chest.z -= 0.08;
  crouchKey.lHand.set(-0.24, d + 0.12, standing.pelvis.z - 0.25);
  crouchKey.rHand.set(0.24, d + 0.12, standing.pelvis.z - 0.25);

  if (u < 0.35) return lerpPose(prone, press, MathUtils.smoothstep(u, 0, 0.35), out);
  if (u < 0.7) {
    const e = MathUtils.smoothstep(u, 0.35, 0.7);
    lerpPose(press, crouchKey, e, out);
    // The hop: hips lift so the feet can swing through under the chest, clear of the deck.
    const hop = Math.sin(Math.PI * e);
    out.pelvis.y += 0.14 * hop;
    out.lHip.y += 0.14 * hop;
    out.rHip.y += 0.14 * hop;
    out.lFoot.y += 0.12 * hop;
    out.rFoot.y += 0.12 * hop;
    out.kneePole.set(0, 0.6, -1).lerp(crouchKey.kneePole, e);
    // Hands stay planted until the feet land.
    const plant = 1 - MathUtils.smoothstep(e, 0.6, 1);
    out.lHand.lerp(press.lHand, plant);
    out.rHand.lerp(press.rHand, plant);
    return out;
  }
  return lerpPose(crouchKey, standing, MathUtils.smoothstep(u, 0.7, 1), out);
}

/** Free body (wipeout): limbs thrown out, centred on the chest; `t` animates the flail. */
export function tumblePose(p: PoseParams, out: Pose): Pose {
  const f = Math.sin(p.clock * 7) * 0.15;
  out.chest.set(0, 0, 0);
  out.pelvis.set(0, -0.42, 0.05);
  out.neck.set(0, 0.16, 0);
  out.head.set(0, 0.28, -0.02);
  eyeFrom(out.head, p.lookYaw, 0.09, out.eye);
  out.lShoulder.set(-0.19, 0.06, 0);
  out.rShoulder.set(0.19, 0.06, 0);
  out.lHand.set(-0.62, 0.25 + f, -0.1);
  out.rHand.set(0.62, 0.2 - f, 0.1);
  out.lHip.set(-0.1, -0.46, 0.05);
  out.rHip.set(0.1, -0.46, 0.05);
  out.lFoot.set(-0.3, -1.25, 0.2 - f);
  out.rFoot.set(0.25, -1.2, -0.25 + f);
  out.elbowPole.set(0, 0, 1);
  out.kneePole.set(0, 0, -1);
  return out;
}

/** Treading water at the surface, head out (resurfacing / recovering). */
export function treadPose(p: PoseParams, out: Pose): Pose {
  tumblePose(p, out);
  const k = Math.sin(p.clock * 3);
  out.lHand.set(-0.45, -0.05 + 0.08 * k, -0.25);
  out.rHand.set(0.45, -0.05 - 0.08 * k, -0.25);
  out.lFoot.set(-0.18, -1.2, 0.1 * k);
  out.rFoot.set(0.18, -1.2, -0.1 * k);
  return out;
}

/** Eyes sit a little in front of the head centre, in the look direction (board-local yaw). */
function eyeFrom(head: Vector3, lookYaw: number, ahead: number, out: Vector3): Vector3 {
  return out.set(head.x - Math.sin(lookYaw) * ahead, head.y + 0.03, head.z - Math.cos(lookYaw) * ahead);
}
