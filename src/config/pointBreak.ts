import { defineSection } from './schema';

/**
 * Home break bathymetry (spec §4.5): a right-hand point. Shore is toward +Z,
 * open ocean toward -Z. A headland at `tipX` juts seaward; swell wraps around
 * it and peels along the cobblestone shelf into the bay toward -X.
 */
export const pointBreakConfig = defineSection(
  'pointBreak',
  'Point break (bathymetry)',
  {
    /** Bay shoreline z (m) far down the line. */
    shoreZ: 200,
    tipX: 300,
    /** How far the headland juts seaward of the bay shoreline (m). */
    reach: 350,
    /** Coast curvature on the bay side of the tip (m). Longer = longer, more gradual point. */
    bayLength: 650,
    /** Coast curvature on the upcoast side (m). Short = steep-sided headland. */
    upcoastLength: 180,
    /** Cobblestone shelf width at the point (m) and its slope (rise/run). */
    shelfWidthPoint: 130,
    shelfSlopePoint: 0.04,
    /** Sand shelf in the bay. */
    shelfWidthBay: 220,
    shelfSlopeBay: 0.02,
    /** Seabed slope beyond the shelf edge. */
    offshoreSlope: 0.09,
    maxDepth: 120,
    /** Deep paddle-out channel beside the takeoff, upcoast of the tip. */
    channelOffsetX: 230,
    channelWidth: 70,
    channelDepth: 5,
    /** Seabed irregularity (m) and its scale (m): these become sections in Phase 1b. */
    reefNoiseAmp: 0.45,
    reefNoiseScale: 55,
    landHeightBay: 5,
    landHeightPoint: 11,
    beachSlope: 0.08,
    seed: 7,
    /** Region where wave refraction is solved; outside it fields are extrapolated. */
    domainMinX: -1300,
    domainMaxX: 900,
    domainMinZ: -1300,
    domainMaxZ: 450,
    /** Refraction grid cell size (m). Smaller = more accurate, slower rebuilds. */
    fieldCell: 5,
  },
  {
    shoreZ: { type: 'number', min: 0, max: 400, step: 5, label: 'bay shore z (m)' },
    tipX: { type: 'number', min: -200, max: 600, step: 5, label: 'tip x (m)' },
    reach: { type: 'number', min: 0, max: 700, step: 5, label: 'headland reach (m)' },
    bayLength: { type: 'number', min: 100, max: 1500, step: 10, label: 'bay-side length (m)' },
    upcoastLength: { type: 'number', min: 50, max: 800, step: 10, label: 'upcoast length (m)' },
    shelfWidthPoint: { type: 'number', min: 10, max: 400, step: 5, label: 'point shelf width (m)' },
    shelfSlopePoint: { type: 'number', min: 0.005, max: 0.2, step: 0.001, label: 'point shelf slope' },
    shelfWidthBay: { type: 'number', min: 10, max: 500, step: 5, label: 'bay shelf width (m)' },
    shelfSlopeBay: { type: 'number', min: 0.005, max: 0.2, step: 0.001, label: 'bay shelf slope' },
    offshoreSlope: { type: 'number', min: 0.01, max: 0.5, step: 0.005, label: 'offshore slope' },
    maxDepth: { type: 'number', min: 20, max: 300, step: 5, label: 'max depth (m)' },
    channelOffsetX: { type: 'number', min: -600, max: 600, step: 5, label: 'channel offset x (m)' },
    channelWidth: { type: 'number', min: 10, max: 300, step: 5, label: 'channel width (m)' },
    channelDepth: { type: 'number', min: 0, max: 20, step: 0.5, label: 'channel extra depth (m)' },
    reefNoiseAmp: { type: 'number', min: 0, max: 3, step: 0.05, label: 'seabed noise (m)' },
    reefNoiseScale: { type: 'number', min: 10, max: 300, step: 5, label: 'seabed noise scale (m)' },
    landHeightBay: { type: 'number', min: 1, max: 40, step: 0.5, label: 'bay land height (m)' },
    landHeightPoint: { type: 'number', min: 1, max: 60, step: 0.5, label: 'point land height (m)' },
    beachSlope: { type: 'number', min: 0.01, max: 0.5, step: 0.005, label: 'beach slope' },
    seed: { type: 'number', min: 0, max: 999999, step: 1, integer: true, label: 'seed' },
    domainMinX: { type: 'number', min: -5000, max: 0, step: 50, label: 'domain min x (m)' },
    domainMaxX: { type: 'number', min: 0, max: 5000, step: 50, label: 'domain max x (m)' },
    domainMinZ: { type: 'number', min: -5000, max: 0, step: 50, label: 'domain min z (m)' },
    domainMaxZ: { type: 'number', min: 0, max: 5000, step: 50, label: 'domain max z (m)' },
    fieldCell: { type: 'number', min: 2, max: 20, step: 0.5, label: 'field cell (m)' },
  },
);
