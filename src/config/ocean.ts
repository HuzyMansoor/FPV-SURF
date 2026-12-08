import { defineSection } from './schema';

export const oceanConfig = defineSection(
  'ocean',
  'Ocean',
  {
    /** Mean water level (m). Tide moves this in Phase 6. */
    seaLevel: 0,
    /** Gerstner steepness for swell (0 = sine, 1 = sharp crest). Clamped per wave so crests never loop. */
    swellSteepness: 0.6,
    /** Unbroken waves are capped at H = γ·depth (spec: breaking takes over from Phase 1b). */
    breakerIndex: 0.78,
    /** How strongly wrapping around the point drains energy: K_r = cos(turn)^p. */
    wrapLoss: 1,
    /** Smoothing passes on the refraction phase field (removes kinks where wrapped crests meet). */
    phaseSmoothing: 3,
    /** Wind chop (spec §4.1). Direction is the way the wind blows toward, relative to +Z. */
    chopHeight: 0.2,
    chopDirectionDeg: -160,
    chopSpread: 0.6,
    chopSteepness: 0.5,
    chopSeed: 3,
    deepColor: '#06303d',
    shallowColor: '#1d8a8a',
    colorDepthRange: 12,
    roughness: 0.07,
    envIntensity: 0.7,
    /** Radius of the far-field mesh (m). Must stay inside the camera far plane. */
    meshRadius: 15000,
    /** Debug: colour water by surface height (blue trough → red crest) to read sets and refraction. */
    debugHeightView: false,
    debugHeightRange: 1.2,
  },
  {
    seaLevel: { type: 'number', min: -5, max: 5, step: 0.05, label: 'sea level (m)' },
    swellSteepness: { type: 'number', min: 0, max: 1, step: 0.01, label: 'swell steepness' },
    breakerIndex: { type: 'number', min: 0.4, max: 1.2, step: 0.01, label: 'breaker index γ' },
    wrapLoss: { type: 'number', min: 0, max: 3, step: 0.05, label: 'wrap energy loss' },
    phaseSmoothing: { type: 'number', min: 0, max: 10, step: 1, integer: true, label: 'phase smoothing' },
    chopHeight: { type: 'number', min: 0, max: 1, step: 0.01, label: 'chop height (m)' },
    chopDirectionDeg: { type: 'number', min: -180, max: 180, step: 1, label: 'chop direction (°)' },
    chopSpread: { type: 'number', min: 0, max: 3.14, step: 0.01, label: 'chop spread (rad)' },
    chopSteepness: { type: 'number', min: 0, max: 1, step: 0.01, label: 'chop steepness' },
    chopSeed: { type: 'number', min: 0, max: 999999, step: 1, integer: true, label: 'chop seed' },
    deepColor: { type: 'color', label: 'deep color' },
    shallowColor: { type: 'color', label: 'shallow color' },
    colorDepthRange: { type: 'number', min: 1, max: 60, step: 0.5, label: 'color depth range (m)' },
    roughness: { type: 'number', min: 0, max: 1, step: 0.01, label: 'roughness' },
    envIntensity: { type: 'number', min: 0, max: 3, step: 0.05, label: 'sky reflection' },
    meshRadius: { type: 'number', min: 1000, max: 40000, step: 500, label: 'mesh radius (m)' },
    debugHeightView: { type: 'boolean', label: 'debug: height colours' },
    debugHeightRange: { type: 'number', min: 0.1, max: 6, step: 0.1, label: 'debug: height range (m)' },
  },
);

/** Phase-1-only underwater tint so the barrel can be inspected from below. Replaced in Phase 5. */
export const underwaterConfig = defineSection(
  'underwater',
  'Underwater tint (Phase 1 only)',
  {
    enabled: true,
    color: '#0d4a52',
    fogDensity: 0.06,
  },
  {
    enabled: { type: 'boolean', label: 'enabled' },
    color: { type: 'color', label: 'color' },
    fogDensity: { type: 'number', min: 0.001, max: 0.5, step: 0.001, label: 'fog density' },
  },
);
