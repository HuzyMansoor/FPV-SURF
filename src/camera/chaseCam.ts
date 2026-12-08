import { MathUtils, Vector3, type PerspectiveCamera } from 'three';
import { chaseCamConfig } from '../config';
import { makeWaveSample, sampleWave } from '../ocean/waveField';
import type { SurferVisual } from '../surfer/body';
import type { PlayerController } from '../surfer/playerController';

/**
 * Third-person camera (spec §5.4), a player view: the mouse orbits it behind
 * the surfer, and since look = steer the board goes where the camera faces
 * (hold the right button to orbit without steering). The orbit centre follows
 * the board smoothly; the camera never dips under the water.
 */
export class ChaseCam {
  private readonly centre = new Vector3();
  private readonly pos = new Vector3();
  private readonly water = makeWaveSample();
  private started = false;

  apply(camera: PerspectiveCamera, visual: SurferVisual, ctl: PlayerController, realDt: number, t: number): void {
    const c = chaseCamConfig.values;
    const focus = visual.renderPos;
    const k = this.started ? 1 - Math.exp(-c.follow * realDt) : 1;
    this.centre.lerp(this.pos.set(focus.x, focus.y + c.height, focus.z), k);
    this.started = true;

    const yaw = ctl.lookYaw;
    const el = MathUtils.clamp(c.elevation - c.pitchToElevation * ctl.lookPitch, -0.2, 1.3);
    // Behind the look direction: forward is (−sin yaw, −cos yaw).
    const ce = Math.cos(el);
    this.pos.set(
      this.centre.x + Math.sin(yaw) * ce * c.distance,
      this.centre.y + Math.sin(el) * c.distance,
      this.centre.z + Math.cos(yaw) * ce * c.distance,
    );
    const surface = sampleWave(this.pos.x, this.pos.z, t, this.water).height;
    this.pos.y = Math.max(this.pos.y, surface + c.waterClearance);
    camera.position.copy(this.pos);
    camera.lookAt(this.centre.x - Math.sin(yaw) * c.lookAhead, this.centre.y - 0.3, this.centre.z - Math.cos(yaw) * c.lookAhead);
  }

  reset(): void {
    this.started = false;
  }
}
