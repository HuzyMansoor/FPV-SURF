import type { WebGLRenderer } from 'three';
import { debugConfig } from '../config';

const WINDOW_SECONDS = 0.5;

export interface PerfSample {
  /** Real time since the previous frame (s). */
  frameDt: number;
  /** JS time spent in sim + render submission this frame (ms). */
  cpuMs: number;
  simSteps: number;
  droppedBacklog: boolean;
  simTime: number;
  tickRate: number;
  extra: string;
}

/**
 * Always-on-top stats: FPS, frame time (avg / worst over the window), CPU time,
 * sim steps per frame, draw calls, triangles. Averages over a short window so
 * numbers are readable rather than flickering.
 */
export class PerfOverlay {
  private readonly el = document.createElement('div');
  private frames = 0;
  private elapsed = 0;
  private worstDt = 0;
  private cpuSum = 0;
  private steps = 0;
  private drops = 0;

  constructor(private readonly renderer: WebGLRenderer) {
    this.el.className = 'perf-overlay';
    document.body.appendChild(this.el);
  }

  update(s: PerfSample): void {
    this.el.style.display = debugConfig.values.showPerf ? '' : 'none';
    this.frames++;
    this.elapsed += s.frameDt;
    this.worstDt = Math.max(this.worstDt, s.frameDt);
    this.cpuSum += s.cpuMs;
    this.steps += s.simSteps;
    if (s.droppedBacklog) this.drops++;
    if (this.elapsed < WINDOW_SECONDS) return;

    const info = this.renderer.info;
    const fps = this.frames / this.elapsed;
    this.el.textContent = [
      `FPS   ${fps.toFixed(1)}`,
      `frame ${((this.elapsed / this.frames) * 1000).toFixed(2)} ms  worst ${(this.worstDt * 1000).toFixed(1)} ms`,
      `cpu   ${(this.cpuSum / this.frames).toFixed(2)} ms`,
      `sim   ${(this.steps / this.frames).toFixed(2)} ticks/frame @ ${s.tickRate} Hz${this.drops ? `  DROPPED ${this.drops}` : ''}`,
      `t     ${s.simTime.toFixed(2)} s`,
      `draws ${info.render.calls}  tris ${info.render.triangles}`,
      `res   ${this.renderer.domElement.width}×${this.renderer.domElement.height}`,
      s.extra,
    ].join('\n');

    this.frames = 0;
    this.elapsed = 0;
    this.worstDt = 0;
    this.cpuSum = 0;
    this.steps = 0;
    this.drops = 0;
  }
}
