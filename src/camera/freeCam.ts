import { Euler, MathUtils, Vector3, type PerspectiveCamera } from 'three';
import type { Input } from '../core/input';
import { cameraConfig, freeCamConfig, setConfigValue } from '../config';

const MAX_PITCH = MathUtils.degToRad(89);

/**
 * Debug free-fly camera. Flies anywhere: through the sky, under the water, and
 * (from Phase 1) inside the barrel.
 *
 * Orientation is applied per rendered frame (mouse look must never lag behind
 * the display). Position is integrated in the fixed sim tick and interpolated
 * for rendering, like every other simulated body.
 */
export class FreeCam {
  yaw = 0;
  pitch = 0;
  readonly position = new Vector3();
  private readonly prevPosition = new Vector3();
  private readonly velocity = new Vector3();

  private readonly forward = new Vector3();
  private readonly right = new Vector3();
  private readonly wish = new Vector3();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');

  constructor(start: Vector3, yaw = 0, pitch = 0) {
    this.teleport(start, yaw, pitch);
  }

  teleport(pos: Vector3, yaw = this.yaw, pitch = this.pitch): void {
    this.position.copy(pos);
    this.prevPosition.copy(pos);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = pitch;
  }

  /** Per rendered frame: mouse look and wheel speed. */
  updateFrame(input: Input): void {
    const { dx, dy } = input.consumeLook();
    const sens = cameraConfig.values.mouseSensitivity;
    this.yaw -= dx * sens;
    this.pitch -= dy * sens * (cameraConfig.values.invertY ? -1 : 1);
    this.pitch = MathUtils.clamp(this.pitch, -MAX_PITCH, MAX_PITCH);

    const wheel = input.consumeWheel();
    if (wheel !== 0) {
      const c = freeCamConfig.values;
      setConfigValue(freeCamConfig, 'speed', c.speed * Math.pow(c.wheelSpeedStep, wheel));
    }
  }

  /** Per fixed sim tick. */
  tick(dt: number, input: Input): void {
    const c = freeCamConfig.values;
    this.prevPosition.copy(this.position);

    // Fly along the full look direction (pitch included); up/down are world-vertical.
    this.euler.set(this.pitch, this.yaw, 0);
    this.forward.set(0, 0, -1).applyEuler(this.euler);
    this.right.set(1, 0, 0).applyEuler(this.euler);

    this.wish
      .set(0, 0, 0)
      .addScaledVector(this.forward, input.axis('camBack', 'camForward'))
      .addScaledVector(this.right, input.axis('camLeft', 'camRight'));
    this.wish.y += input.axis('camDown', 'camUp');
    if (this.wish.lengthSq() > 1) this.wish.normalize();

    const speed = c.speed * (input.isDown('camBoost') ? c.boostMultiplier : 1);
    this.wish.multiplyScalar(speed);

    // Frame-rate-independent exponential approach to the target velocity.
    const k = 1 - Math.exp(-c.responsiveness * dt);
    this.velocity.lerp(this.wish, k);
    this.position.addScaledVector(this.velocity, dt);
  }

  /** Per rendered frame, after the sim: write the interpolated pose into the render camera. */
  applyTo(camera: PerspectiveCamera, alpha: number): void {
    camera.position.lerpVectors(this.prevPosition, this.position, alpha);
    this.euler.set(this.pitch, this.yaw, 0);
    camera.quaternion.setFromEuler(this.euler);
  }

  get speed(): number {
    return this.velocity.length();
  }
}
