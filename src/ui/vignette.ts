import { MathUtils, Quaternion, type Camera } from 'three';
import { comfortConfig } from '../config';

/**
 * Comfort vignette (spec §5.1): darkens the screen edges while the view
 * rotates fast. A CSS overlay, so it costs nothing on the GPU.
 */
export class TurnVignette {
  private readonly el: HTMLDivElement;
  private readonly prev = new Quaternion();
  private has = false;
  private level = 0;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.style.cssText =
      'position:absolute;inset:0;pointer-events:none;opacity:0;' +
      'background:radial-gradient(ellipse at center, rgba(0,0,0,0) 45%, rgba(0,0,0,0.85) 100%);';
    parent.appendChild(this.el);
  }

  update(camera: Camera, realDt: number): void {
    const strength = comfortConfig.values.vignette;
    let rate = 0;
    if (this.has && realDt > 0) {
      const dot = Math.min(1, Math.abs(this.prev.dot(camera.quaternion)));
      rate = (2 * Math.acos(dot)) / realDt;
    }
    this.prev.copy(camera.quaternion);
    this.has = true;
    const want = strength * MathUtils.smoothstep(rate, 1.2, 4);
    this.level += (want - this.level) * (1 - Math.exp(-(want > this.level ? 12 : 4) * realDt));
    this.el.style.opacity = this.level.toFixed(3);
  }
}
