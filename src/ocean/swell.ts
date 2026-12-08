import { Rng } from '../core/rng';
import { FT_TO_M, shoalingCoefficient } from './dispersion';

/** Emission time from which the schedule is generated (s). Covers waves already near shore at t = 0. */
const SCHEDULE_START = -3000;

export interface SwellParams {
  periodS: number;
  minFaceFt: number;
  maxFaceFt: number;
  storm: boolean;
  wavesPerSetMin: number;
  wavesPerSetMax: number;
  lullMinS: number;
  lullMaxS: number;
  cleanupChance: number;
  cleanupMultiplier: number;
  lullWaveFraction: number;
  /** Exponent on the set window: 2 = peaky (few big waves), 0.5 = flat-topped (most waves near full size). */
  setShape: number;
  seed: number;
}

export interface SwellSet {
  /** Emission time (s) at the deep-water reference line. */
  start: number;
  duration: number;
  waves: number;
  /** 0..1 position between min and max face height. */
  sizeRoll: number;
  cleanup: boolean;
  /** Envelope skew: <1 biggest waves early in the set, >1 late. */
  skew: number;
  /** Deep-water amplitude (m) that yields this set's face height at the lineup. */
  a0: number;
}

/**
 * Set & lull generator (spec §4.2). Sets are an amplitude envelope over
 * emission time; the envelope travels at group velocity while individual
 * crests travel at phase velocity, so (as in the real ocean) waves move
 * through a set and the set itself arrives later than its leading crests.
 *
 * Deterministic: the schedule is a pure function of the params and seed.
 */
export class SwellSchedule {
  readonly sets: SwellSet[] = [];
  /** Deep-water amplitude of lull waves between sets. */
  lullA0 = 0;
  private rng: Rng;
  private cursor = SCHEDULE_START;

  constructor(readonly params: SwellParams) {
    this.rng = new Rng(params.seed);
  }

  /** Make sure sets exist up to emission time `te`. */
  ensure(te: number): void {
    const p = this.params;
    while (this.cursor < te) {
      const lull = this.rng.range(p.lullMinS, Math.max(p.lullMinS, p.lullMaxS));
      const waves = this.rng.int(p.wavesPerSetMin, Math.max(p.wavesPerSetMin, p.wavesPerSetMax));
      const set: SwellSet = {
        start: this.cursor + lull,
        duration: waves * p.periodS,
        waves,
        sizeRoll: this.rng.next(),
        cleanup: this.rng.chance(p.cleanupChance),
        skew: this.rng.range(0.7, 1.4),
        a0: 0,
      };
      this.sets.push(set);
      this.cursor = set.start + set.duration;
      this.calibrateSet(set);
    }
  }

  /**
   * Recompute deep-water amplitudes so face heights at the lineup match the
   * requested feet. Cheap; called when sizes or the refraction field change.
   */
  calibrate(peakKr: number, breakerIndex: number): void {
    this.peakKr = peakKr;
    this.breakerIndex = breakerIndex;
    for (const s of this.sets) this.calibrateSet(s);
    const p = this.params;
    this.lullA0 = this.deepAmplitudeForFace(p.minFaceFt * this.stormScale * p.lullWaveFraction);
  }

  /** Deep-water amplitude at emission time te. MUST match `swellEnvelope` in the shader. */
  envelope(te: number): number {
    this.ensure(te + 1);
    const set = this.setAt(te);
    const lull = this.lullA0;
    if (!set) return lull;
    const w = setWindow((te - set.start) / set.duration, set.skew, this.params.setShape);
    const a = set.a0 * w;
    return Math.sqrt(lull * lull + a * a);
  }

  /** Sets whose emission window overlaps [teMin, teMax]. */
  setsBetween(teMin: number, teMax: number, out: SwellSet[]): SwellSet[] {
    this.ensure(teMax + 1);
    out.length = 0;
    let i = this.firstSetEndingAfter(teMin);
    for (; i < this.sets.length; i++) {
      const s = this.sets[i]!;
      if (s.start > teMax) break;
      out.push(s);
    }
    return out;
  }

  /** Face height (ft) a set delivers at the lineup. */
  faceFt(set: SwellSet): number {
    const p = this.params;
    const ft = p.minFaceFt + (p.maxFaceFt - p.minFaceFt) * set.sizeRoll;
    return ft * this.stormScale * (set.cleanup ? p.cleanupMultiplier : 1);
  }

  /** Face height (ft) at the lineup of a crest with deep-water amplitude a0: the calibration inverted by bisection. */
  faceFtForAmplitude(a0: number): number {
    if (a0 <= 0) return 0;
    let lo = 0;
    let hi = 60;
    for (let i = 0; i < 24; i++) {
      const mid = 0.5 * (lo + hi);
      if (this.deepAmplitudeForFace(mid) < a0) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  }

  private peakKr = 1;
  private breakerIndex = 0.78;

  private get stormScale(): number {
    return this.params.storm ? 2 : 1;
  }

  private calibrateSet(set: SwellSet): void {
    set.a0 = this.deepAmplitudeForFace(this.faceFt(set));
  }

  /** a0 such that a0 · K_s(h_b) · K_r(peak) = H/2, with h_b = H/γ the breaking depth. */
  private deepAmplitudeForFace(faceFt: number): number {
    const h = faceFt * FT_TO_M;
    if (h <= 0) return 0;
    const omega = (2 * Math.PI) / this.params.periodS;
    const breakDepth = h / this.breakerIndex;
    return h / (2 * shoalingCoefficient(omega, breakDepth) * Math.max(this.peakKr, 0.05));
  }

  private setAt(te: number): SwellSet | undefined {
    const i = this.firstSetEndingAfter(te);
    const s = this.sets[i];
    return s && s.start <= te ? s : undefined;
  }

  /** Binary search: first set with start + duration > te. */
  private firstSetEndingAfter(te: number): number {
    let lo = 0;
    let hi = this.sets.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const s = this.sets[mid]!;
      if (s.start + s.duration > te) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }
}

/** sin(π·u^skew)^shape on u ∈ (0, 1), 0 outside. MUST match swellEnvelope() in the shader. */
export function setWindow(u: number, skew: number, shape: number): number {
  if (u <= 0 || u >= 1) return 0;
  return Math.pow(Math.max(Math.sin(Math.PI * Math.pow(u, skew)), 0), shape);
}
