import { valueNoise2 } from '../../core/rng';
import { pointBreakConfig } from '../../config';

/**
 * Terrain height (m, absolute, y-up) of the point break at (x, z). Below sea
 * level this is the seabed. Pure function of the config: the refraction field,
 * the terrain mesh and (from Phase 1b) the breaking model all sample it.
 */
/** 1 at the headland → 0 deep in the bay. Drives cobble vs sand. */
export function pointBreakPointness(x: number): number {
  const c = pointBreakConfig.values;
  const dx = x - c.tipX;
  const len = dx < 0 ? c.bayLength : c.upcoastLength;
  return Math.exp(-(dx * dx) / (len * len));
}

export function pointBreakTerrainY(x: number, z: number): number {
  const c = pointBreakConfig.values;

  // Coastline: bay shore at shoreZ, headland bulging seaward around tipX.
  const dx = x - c.tipX;
  const len = dx < 0 ? c.bayLength : c.upcoastLength;
  const bulge = Math.exp(-(dx * dx) / (len * len));
  const coastZ = c.shoreZ - c.reach * bulge;

  // 0 in the bay → 1 at the headland: blends cobble point vs sand bay character.
  const pointness = bulge;
  // Signed distance offshore (+) / inland (−), measured along -Z.
  const d = coastZ - z;

  if (d < 0) {
    // Land: beach rising to a bluff.
    const top = c.landHeightBay + (c.landHeightPoint - c.landHeightBay) * pointness;
    const rise = Math.min(top, -d * c.beachSlope);
    return rise + 0.6 * valueNoise2(x / 40, z / 40, c.seed + 11) * Math.min(1, -d / 30);
  }

  // Seabed: shallow shelf, then a steeper drop-off.
  // Upcoast of the tip the shelf narrows to a steep rocky edge (no break there).
  const upcoast = dx > 0 ? Math.min(1, dx / c.upcoastLength) : 0;
  const shelfW = (c.shelfWidthBay + (c.shelfWidthPoint - c.shelfWidthBay) * pointness) * (1 - 0.85 * upcoast);
  const shelfS = c.shelfSlopeBay + (c.shelfSlopePoint - c.shelfSlopeBay) * pointness;
  let depth = d <= shelfW ? d * shelfS : shelfW * shelfS + (d - shelfW) * c.offshoreSlope;

  // Paddle-out channel beside the takeoff.
  const ch = (x - (c.tipX + c.channelOffsetX)) / c.channelWidth;
  depth += c.channelDepth * Math.exp(-ch * ch) * Math.min(1, d / 20);

  // Irregular seabed → sections. Fades out in deep water where it doesn't matter.
  const n = valueNoise2(x / c.reefNoiseScale, z / c.reefNoiseScale, c.seed);
  // Never more than 30% of the local depth, so flat sand shelves don't sprout islands.
  depth += Math.min(c.reefNoiseAmp, 0.3 * depth) * n * Math.max(0, 1 - depth / 30);

  return -Math.min(depth, c.maxDepth);
}
