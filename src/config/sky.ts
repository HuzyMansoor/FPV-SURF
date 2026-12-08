import { defineSection } from './schema';

export const skyConfig = defineSection(
  'sky',
  'Sky & light',
  {
    /**
     * Degrees above the horizon. Low and behind the waves so light comes
     * through the lip (spec §4.7). Phase 2 raised it to 35 because the glare
     * blinded the lineup; 1c tames the glare in the water shader instead
     * (clamped sky reflection, tight sun glint), so it is low again.
     */
    sunElevation: 12,
    /** Degrees; 180 = straight out to sea (−Z). Swell arrives from ≈144; 160 puts the sun behind the sets, just off centre. */
    sunAzimuth: 160,
    turbidity: 4,
    rayleigh: 1.2,
    mieCoefficient: 0.0018,
    mieDirectionalG: 0.75,
    cloudCoverage: 0.35,
    cloudDensity: 0.4,
    cloudElevation: 0.5,
    cloudScale: 0.0002,
    cloudSpeed: 0.00002,
    sunIntensity: 2.2,
    ambientIntensity: 0.6,
    fogColor: '#a9c4d6',
    /** Exponential fog density (1/m). Hides the far edge of the placeholder ocean. */
    fogDensity: 0.00012,
  },
  {
    sunElevation: { type: 'number', min: -5, max: 90, step: 0.5, label: 'sun elevation (°)' },
    sunAzimuth: { type: 'number', min: 0, max: 360, step: 1, label: 'sun azimuth (°)' },
    turbidity: { type: 'number', min: 0, max: 20, step: 0.1, label: 'turbidity' },
    rayleigh: { type: 'number', min: 0, max: 4, step: 0.01, label: 'rayleigh' },
    mieCoefficient: { type: 'number', min: 0, max: 0.1, step: 0.001, label: 'mie coefficient' },
    mieDirectionalG: { type: 'number', min: 0, max: 1, step: 0.01, label: 'mie directional G' },
    cloudCoverage: { type: 'number', min: 0, max: 1, step: 0.01, label: 'cloud coverage' },
    cloudDensity: { type: 'number', min: 0, max: 1, step: 0.01, label: 'cloud density' },
    cloudElevation: { type: 'number', min: 0, max: 1, step: 0.01, label: 'cloud elevation' },
    cloudScale: { type: 'number', min: 0.00005, max: 0.001, step: 0.00001, label: 'cloud scale' },
    cloudSpeed: { type: 'number', min: 0, max: 0.0002, step: 0.000005, label: 'cloud speed' },
    sunIntensity: { type: 'number', min: 0, max: 10, step: 0.05, label: 'sun light' },
    ambientIntensity: { type: 'number', min: 0, max: 3, step: 0.05, label: 'ambient light' },
    fogColor: { type: 'color', label: 'fog color' },
    fogDensity: { type: 'number', min: 0, max: 0.002, step: 0.00001, label: 'fog density' },
  },
);
