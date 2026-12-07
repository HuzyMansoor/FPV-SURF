import { Euler, MathUtils, Quaternion, Vector3, type PerspectiveCamera } from 'three';
import { catchConfig, comfortConfig, paddleConfig } from '../config';
import type { PlayerController } from '../surfer/playerController';
import type { SurferVisual } from '../surfer/body';
import type { Surfer } from '../surfer/surfer';

const UP = new Vector3(0, 1, 0);

/**
 * First-person camera (spec §5.1): at the surfer's eyes on the simulated body.
 * Look direction comes from the controller; the board's pitch and roll from
 * the water are partly kept off the view (horizon stabilization), banking
 * into turns rolls the head (roll intensity), strokes bob it (head bob).
 * Catching pushes the FOV a little; wipeouts tumble the view.
 */
export class FirstPersonRig {
  /** Extra horizontal FOV this frame (°), added by the caller. */
  fovPush = 0;
  private readonly look = new Quaternion();
  private readonly tilt = new Quaternion();
  private readonly tmpQ = new Quaternion();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly upNow = new Vector3();
  private readonly eye = new Vector3();
  private t = 0;

  apply(camera: PerspectiveCamera, surfer: Surfer, visual: SurferVisual, ctl: PlayerController, realDt: number): void {
    const c = comfortConfig.values;
    this.t += realDt;
    visual.eyeWorld(surfer, this.eye);
    this.euler.set(ctl.lookPitch, ctl.lookYaw, 0);
    this.look.setFromEuler(this.euler);

    if (surfer.onBoard) {
      // Board tilt from the water (not the deliberate bank): rotation from world up to the board's up.
      const unstab = 1 - c.stabilization;
      this.upNow.copy(surfer.body.up);
      this.tilt.setFromUnitVectors(UP, this.upNow);
      this.tmpQ.identity().slerp(this.tilt, unstab);
      // Sitting nose-up and duck-dive pitch also come through, unstabilized share only.
      const pitch = surfer.body.pitchOffset * unstab;
      // Head leans into turns: half the board's bank, scaled by roll intensity.
      const bank = -surfer.body.rollOffset * 0.5 * c.rollIntensity;
      this.euler.set(pitch, 0, bank);
      camera.quaternion.copy(this.tmpQ).multiply(this.look).multiply(this.tmpQ.setFromEuler(this.euler));
      // Head bob from paddle strokes.
      const p = paddleConfig.values;
      const pulling = Math.max(pull(surfer.left.t, p.strokePower), pull(surfer.right.t, p.strokePower));
      this.eye.y += -0.025 * pulling * c.headBob;
    } else {
      // Tumbling: the view spins with the body, scaled by roll intensity.
      this.euler.set(surfer.tumblePitch * c.rollIntensity, 0, surfer.tumbleRoll * c.rollIntensity);
      camera.quaternion.copy(this.look).multiply(this.tmpQ.setFromEuler(this.euler));
    }

    if (c.cameraShake && surfer.shake > 0) {
      const a = surfer.shake * surfer.shake;
      this.eye.x += 0.04 * a * Math.sin(this.t * 53);
      this.eye.y += 0.04 * a * Math.sin(this.t * 61 + 1);
      this.euler.set(0.02 * a * Math.sin(this.t * 47), 0, 0.03 * a * Math.sin(this.t * 59 + 2));
      camera.quaternion.multiply(this.tmpQ.setFromEuler(this.euler));
    }
    camera.position.copy(this.eye);
    this.fovPush = catchConfig.values.fovPush * surfer.glide;
  }
}

/** 0→1→0 over a stroke's pull. */
function pull(t: number, power: number): number {
  return t < power ? Math.sin((Math.PI * t) / power) : 0;
}

/** Horizontal FOV (°) → three.js vertical FOV (°) for this aspect ratio. */
export function verticalFov(horizontalDeg: number, aspect: number): number {
  const h = MathUtils.degToRad(horizontalDeg);
  return MathUtils.radToDeg(2 * Math.atan(Math.tan(h / 2) / Math.max(aspect, 1e-3)));
}
