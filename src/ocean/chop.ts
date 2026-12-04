import { Rng } from '../core/rng';
import { G } from './dispersion';

/** Number of wind-chop components. Shared with the shader. */
export const CHOP_COUNT = 8;
/** Shorter ripples belong in a normal map (Phase 1c), not in geometry the mesh can't resolve. */
const MIN_WAVELENGTH = 3;
const MAX_WAVELENGTH = 14;

export interface ChopComponent {
  dirX: number;
  dirZ: number;
  k: number;
  omega: number;
  /** Amplitude (m) before the shallow-water fade. */
  amp: number;
  steepness: number;
}

export interface ChopParams {
  height: number;
  directionDeg: number;
  spread: number;
  steepness: number;
  seed: number;
}

/**
 * Small deep-water Gerstner components for wind chop (spec §4.1).
 * Amplitude ∝ wavelength (constant steepness), normalised so the sum of
 * amplitudes is half the requested chop height.
 */
export function buildChop(p: ChopParams): ChopComponent[] {
  const rng = new Rng(p.seed);
  const base = (p.directionDeg * Math.PI) / 180;
  const raw: ChopComponent[] = [];
  let ampSum = 0;
  for (let i = 0; i < CHOP_COUNT; i++) {
    const t = (i + rng.next()) / CHOP_COUNT;
    const lambda = MIN_WAVELENGTH * Math.pow(MAX_WAVELENGTH / MIN_WAVELENGTH, t);
    const ang = base + rng.range(-p.spread, p.spread);
    const k = (2 * Math.PI) / lambda;
    // Direction measured from +Z toward -X, matching the swell angle convention.
    raw.push({ dirX: -Math.sin(ang), dirZ: Math.cos(ang), k, omega: Math.sqrt(G * k), amp: lambda, steepness: p.steepness });
    ampSum += lambda;
  }
  const scale = ampSum > 0 ? (0.5 * p.height) / ampSum : 0;
  for (const c of raw) c.amp *= scale;
  return raw;
}
