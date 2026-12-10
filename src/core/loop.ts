/**
 * Fixed-timestep simulation with interpolated rendering (spec §3).
 * Real time is accumulated and consumed in fixed `dt` ticks; the leftover
 * fraction (`alpha`) lets the renderer blend between the last two sim states.
 */

export interface LoopSettings {
  readonly tickRate: number;
  readonly maxStepsPerFrame: number;
  readonly maxFrameTime: number;
  readonly timeScale: number;
  readonly paused: boolean;
}

export interface FrameResult {
  /** Sim ticks run this frame. */
  steps: number;
  /** Interpolation factor in [0, 1) between the previous and current sim state. */
  alpha: number;
  /** Real seconds since the last frame (unclamped, unscaled). */
  realDt: number;
  /** True if backlog was dropped because maxStepsPerFrame was hit. */
  droppedBacklog: boolean;
}

export class FixedStepLoop {
  /** Ticks simulated since start. Sim time is derived from this, so it never drifts. */
  tick = 0;
  /** Held (e.g. while watching a replay): the sim does not advance; real time is not banked. */
  held = false;
  private accumulator = 0;
  private lastTime: number | null = null;
  private dt: number;

  constructor(
    private readonly settings: LoopSettings,
    private readonly step: (dt: number, tick: number) => void,
  ) {
    this.dt = 1 / settings.tickRate;
  }

  /** Fixed tick length (s) currently in use. */
  get stepSeconds(): number {
    return this.dt;
  }

  /** Sim time (s). Ticks × dt, never a running float sum. */
  /** Debug: move sim time (e.g. to just before a set). Bodies are not re-simulated. */
  jumpTo(t: number): void {
    this.tick = Math.max(0, Math.round(t / this.dt));
  }

  get simTime(): number {
    return this.tick * this.dt;
  }

  /**
   * Time the renderer should show for interpolation factor `alpha`: between
   * the previous tick and the current one, matching interpolated bodies.
   */
  renderTime(alpha: number): number {
    return (this.tick - 1 + alpha) * this.dt;
  }

  /** Call once per rendered frame with a timestamp in ms. */
  frame(nowMs: number): FrameResult {
    const s = this.settings;
    const realDt = this.lastTime === null ? 0 : (nowMs - this.lastTime) / 1000;
    this.lastTime = nowMs;

    const newDt = 1 / s.tickRate;
    if (newDt !== this.dt) {
      // Keep sim time continuous across a tick-rate change.
      const t = this.simTime;
      this.dt = newDt;
      this.tick = Math.round(t / newDt);
      this.accumulator = 0;
    }

    if (!s.paused && !this.held) this.accumulator += Math.min(realDt, s.maxFrameTime) * s.timeScale;

    let steps = 0;
    while (this.accumulator >= this.dt && steps < s.maxStepsPerFrame) {
      this.step(this.dt, this.tick);
      this.tick++;
      this.accumulator -= this.dt;
      steps++;
    }
    const droppedBacklog = this.accumulator >= this.dt;
    if (droppedBacklog) this.accumulator %= this.dt;

    return { steps, alpha: this.accumulator / this.dt, realDt, droppedBacklog };
  }
}
