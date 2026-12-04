import { defineSection } from './schema';

/**
 * Primary swell and set timing (spec §4.2). Heights are FACE heights at the
 * break in feet, as surfers quote them; the model back-solves the deep-water
 * amplitude that produces them at the lineup.
 */
export const swellConfig = defineSection(
  'swell',
  'Swell & sets',
  {
    /** 'normal' = min..max face ft; 'storm' doubles both (owner decision). */
    condition: 'normal',
    minFaceFt: 4,
    maxFaceFt: 6,
    periodS: 12,
    /** Travel direction relative to shore-normal (+Z). Positive = arriving from the point side (+X), wrapping into the bay. */
    angleDeg: 25,
    wavesPerSetMin: 3,
    wavesPerSetMax: 7,
    lullMinS: 40,
    lullMaxS: 100,
    /** Chance that a set is a clean-up set. */
    cleanupChance: 0.12,
    cleanupMultiplier: 1.4,
    /** Height of lull waves between sets, as a fraction of minFaceFt. */
    lullWaveFraction: 0.3,
    /** Set envelope exponent: 0.5 = flat-topped (N waves ≈ N rideable waves), 2 = one or two bombs. */
    setShape: 0.5,
    seed: 1,
  },
  {
    condition: { type: 'options', options: ['normal', 'storm'], label: 'condition' },
    minFaceFt: { type: 'number', min: 0.5, max: 40, step: 0.5, label: 'min face (ft)' },
    maxFaceFt: { type: 'number', min: 0.5, max: 40, step: 0.5, label: 'max face (ft)' },
    periodS: { type: 'number', min: 6, max: 20, step: 0.5, label: 'period (s)' },
    angleDeg: { type: 'number', min: -60, max: 60, step: 1, label: 'angle (°)' },
    wavesPerSetMin: { type: 'number', min: 1, max: 10, step: 1, integer: true, label: 'waves/set min' },
    wavesPerSetMax: { type: 'number', min: 1, max: 12, step: 1, integer: true, label: 'waves/set max' },
    lullMinS: { type: 'number', min: 0, max: 600, step: 5, label: 'lull min (s)' },
    lullMaxS: { type: 'number', min: 0, max: 900, step: 5, label: 'lull max (s)' },
    cleanupChance: { type: 'number', min: 0, max: 1, step: 0.01, label: 'clean-up chance' },
    cleanupMultiplier: { type: 'number', min: 1, max: 3, step: 0.05, label: 'clean-up ×' },
    lullWaveFraction: { type: 'number', min: 0, max: 1, step: 0.01, label: 'lull wave fraction' },
    setShape: { type: 'number', min: 0.2, max: 4, step: 0.05, label: 'set shape' },
    seed: { type: 'number', min: 0, max: 999999, step: 1, integer: true, label: 'seed' },
  },
);
