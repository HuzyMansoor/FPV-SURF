import { Vector3, type PerspectiveCamera } from 'three';
import { chaseCamConfig } from '../config';
import type { SurferVisual } from '../surfer/body';
import type { Surfer } from '../surfer/surfer';

/**
 * Third-person chase camera (spec §5.4): debug cam in dev builds and the
 * comfort option. Swings in behind the surfer's direction of travel (or the
 * board heading when slow) and looks at the chest.
 */
export class ChaseCam {
  private readonly pos = new Vector3();
  private readonly target = new Vector3();
  private readonly dir = new Vector3(0, 0, -1);
  private started = false;

  apply(camera: PerspectiveCamera, surfer: Surfer, visual: SurferVisual, realDt: number): void {
    const c = chaseCamConfig.values;
    const b = surfer.body;
    const v = b.vel;
    const sp = Math.hypot(v.x, v.z);
    // Direction: velocity when moving, else heading.
    const want = sp > 1.5 ? this.target.set(v.x / sp, 0, v.z / sp) : b.forward(this.target);
    const k = this.started ? 1 - Math.exp(-c.follow * realDt) : 1;
    this.dir.lerp(want, k).setY(0).normalize();
    const focus = visual.renderPos;
    const goal = this.target.copy(focus).addScaledVector(this.dir, -c.distance);
    goal.y = focus.y + c.height;
    if (!this.started) this.pos.copy(goal);
    else this.pos.lerp(goal, 1 - Math.exp(-c.follow * 2 * realDt));
    this.started = true;
    camera.position.copy(this.pos);
    camera.lookAt(focus.x, focus.y + 0.8, focus.z);
  }

  reset(): void {
    this.started = false;
  }
}
