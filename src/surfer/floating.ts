import { MathUtils } from 'three';
import { paddleConfig } from '../config';
import type { SurferIntent } from './stateMachine';
import type { Surfer } from './surfer';

export interface FloatOpts {
  draft: number;
  /** Share of the water's surface flow the body feels. */
  flowShare: number;
  slope: number;
  dragScale: number;
  turnRate: number;
  extraYaw: number;
}

/** Shared floating step: heave, slope push, drag relative to the water, steering, integration. */
export function floatStep(s: Surfer, dt: number, intent: SurferIntent, o: FloatOpts): void {
  const p = paddleConfig.values;
  const b = s.body;
  const w = b.wave;
  b.heave(dt, w.height - o.draft, w.flowVelocity.y * o.flowShare);
  b.applySlope(dt, p.slopeCoupling * o.slope);
  // Whitewater grabs harder; planing on a face (prone) cuts drag.
  const rel = Math.hypot(b.vel.x - w.flowVelocity.x, b.vel.z - w.flowVelocity.z);
  const plane = 1 - p.planeDragCut * MathUtils.smoothstep(rel, p.planeStart, p.planeFull);
  const foam = 1 + (p.foamGrip - 1) * w.foamAmount * o.flowShare;
  const shallow = w.depth < 0.4 ? 1 + 6 * (0.4 - Math.max(w.depth, 0)) : 1; // sand drag on the inside
  const kL = p.proneDrag * plane * o.dragScale * foam * shallow;
  const bL = p.proneLinearDrag * o.dragScale * foam * shallow;
  b.applyDrag(dt, o.flowShare, kL, bL, p.lateralDrag * foam, p.lateralLinearDrag * foam);
  b.steer(dt, intent.steerYaw, 3, o.turnRate, 6, o.extraYaw);
  b.integrate(dt, true);
  b.updateOrientation(dt, 6);
}

