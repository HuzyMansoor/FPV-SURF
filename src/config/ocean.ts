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
    /**
     * Dense wave-aligned mesh around the camera (0.1 m across the crest): the lip is a thin strip
     * of the face thrown onto an arc, and the far-field grid is too coarse to draw it cleanly.
     */
    breakerPatch: true,
    /** Debug: tint the breaker patch so its seam with the far grid shows. */
    debugPatchTint: false,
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
    breakerPatch: { type: 'boolean', label: 'dense breaker mesh' },
    debugPatchTint: { type: 'boolean', label: 'debug: tint breaker mesh' },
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

/**
 * Water shading (spec §4.6–4.7): sky reflection by Fresnel, a tight sun glint,
 * depth colour, fine ripples, light through thin water (backlit lip) and foam.
 */
export const waterLookConfig = defineSection(
  'water',
  'Water look',
  {
    /** Grazing reflection is capped here so the water keeps its colour toward the horizon. */
    fresnelMax: 0.75,
    /** Brightest sky radiance the water reflects: stops the sun's halo smearing into a white sheet. */
    reflectionClamp: 1.4,
    /** Direct sun glint on the water: strength, tightness, and a cap on any one pixel. */
    glintStrength: 4,
    glintSharpness: 1800,
    glintMax: 6,
    /** Fine ripple normals (wind riffles) too small for the mesh. */
    rippleStrength: 0.35,
    rippleScale: 1,
    /** Ripples fade out by this distance (m) to avoid shimmer. */
    rippleDistance: 160,
    /** Light through thin water (lip, crest tops): strongest when the sun is behind the wave. */
    glowColor: '#38d6a4',
    glowStrength: 2.2,
    /** Higher = glow only when looking almost straight at the sun through the water. */
    glowFocus: 3,
    foamColor: '#eef4f2',
    /** Foam texture scale (1 = default size of foam patches). */
    foamScale: 1,
    /** Softness of foam patch edges (0 = hard). */
    foamSoftness: 0.18,
  },
  {
    fresnelMax: { type: 'number', min: 0.1, max: 1, step: 0.01, label: 'max reflection' },
    reflectionClamp: { type: 'number', min: 0.1, max: 10, step: 0.05, label: 'reflection clamp' },
    glintStrength: { type: 'number', min: 0, max: 20, step: 0.1, label: 'sun glint' },
    glintSharpness: { type: 'number', min: 50, max: 8000, step: 50, label: 'glint tightness' },
    glintMax: { type: 'number', min: 0, max: 40, step: 0.5, label: 'glint cap' },
    rippleStrength: { type: 'number', min: 0, max: 1.5, step: 0.01, label: 'ripples' },
    rippleScale: { type: 'number', min: 0.2, max: 5, step: 0.05, label: 'ripple scale' },
    rippleDistance: { type: 'number', min: 10, max: 1000, step: 10, label: 'ripple distance (m)' },
    glowColor: { type: 'color', label: 'glow color' },
    glowStrength: { type: 'number', min: 0, max: 10, step: 0.05, label: 'lip glow' },
    glowFocus: { type: 'number', min: 0.5, max: 16, step: 0.5, label: 'glow focus' },
    foamColor: { type: 'color', label: 'foam color' },
    foamScale: { type: 'number', min: 0.2, max: 5, step: 0.05, label: 'foam scale' },
    foamSoftness: { type: 'number', min: 0.01, max: 0.6, step: 0.01, label: 'foam softness' },
  },
);
