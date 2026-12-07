import { oceanConfig, swellConfig } from '../config';
import { makeFieldSample } from '../ocean/nearshoreField';
import type { getWaveModel } from '../ocean/waveField';

type WaveModel = ReturnType<typeof getWaveModel>;

export interface Spawn {
  x: number;
  z: number;
  /** Board heading (yaw, camera convention). */
  heading: number;
}

/** Sit where the average set wave is still a little short of breaking: depth = mean face / (this × γ). */
const LINEUP_BREAK_MARGIN = 0.85;
const FT = 0.3048;
/** Inside start: shoreward of the peak and down the line, in the channel (m). */
const INSIDE_SHOREWARD = 35;
const INSIDE_DOWNLINE = 75;

const fs = makeFieldSample();

/** Local swell direction at the takeoff, and the down-the-line direction (the side the peel runs to). */
function frame(w: WaveModel): { khx: number; khz: number; dlx: number; dlz: number } {
  const f = w.field;
  const p = f.sample(f.peakX, f.peakZ, fs);
  const k = Math.hypot(p.kx, p.kz) || 1;
  const khx = p.kx / k;
  const khz = p.kz / k;
  const sPlus = f.sample(f.peakX - khz * 30, f.peakZ + khx * 30, fs).s;
  const sMinus = f.sample(f.peakX + khz * 30, f.peakZ - khx * 30, fs).s;
  const side = sPlus >= sMinus ? 1 : -1;
  return { khx, khz, dlx: -khz * side, dlz: khx * side };
}

/**
 * Sitting at the lineup, facing out to sea toward the sets. Waves break where
 * depth ≈ face height / γ, so the lineup follows the swell size: walk the line
 * through the takeoff peak to the depth where the average set wave is just
 * short of breaking.
 */
export function lineupSpawn(w: WaveModel): Spawn {
  const f = w.field;
  const { khx, khz } = frame(w);
  const sw = swellConfig.values;
  const meanFace = 0.5 * (sw.minFaceFt + sw.maxFaceFt) * (sw.condition === 'storm' ? 2 : 1) * FT;
  const sitDepth = meanFace / (LINEUP_BREAK_MARGIN * oceanConfig.values.breakerIndex);
  let d = -60;
  for (; d < 60; d += 0.5) {
    if (f.sample(f.peakX + khx * d, f.peakZ + khz * d, fs).depth <= sitDepth) break;
  }
  return { x: f.peakX + khx * d, z: f.peakZ + khz * d, heading: Math.atan2(khx, khz) };
}

/** Inside, down the line from the takeoff, pointed back out toward the lineup: the paddle out. */
export function insideSpawn(w: WaveModel): Spawn {
  const f = w.field;
  const { khx, khz, dlx, dlz } = frame(w);
  const x = f.peakX + khx * INSIDE_SHOREWARD + dlx * INSIDE_DOWNLINE;
  const z = f.peakZ + khz * INSIDE_SHOREWARD + dlz * INSIDE_DOWNLINE;
  const lu = lineupSpawn(w);
  return { x, z, heading: Math.atan2(-(lu.x - x), -(lu.z - z)) };
}
