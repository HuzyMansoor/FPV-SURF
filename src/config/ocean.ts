import { defineSection } from './schema';

/** Phase 0 placeholder: a flat reflective plane. Replaced by the real ocean in Phase 1. */
export const oceanConfig = defineSection(
  'ocean',
  'Ocean (placeholder)',
  {
    seaLevel: 0,
    color: '#0b3a4a',
    roughness: 0.12,
    envIntensity: 1,
    /** Edge length of the camera-following plane (m). Must stay inside the camera far plane. */
    size: 16000,
  },
  {
    seaLevel: { type: 'number', min: -10, max: 10, step: 0.1, label: 'sea level (m)' },
    color: { type: 'color', label: 'water color' },
    roughness: { type: 'number', min: 0, max: 1, step: 0.01, label: 'roughness' },
    envIntensity: { type: 'number', min: 0, max: 3, step: 0.05, label: 'sky reflection' },
    size: { type: 'number', min: 1000, max: 40000, step: 500, label: 'plane size (m)' },
  },
);
