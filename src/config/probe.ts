import { defineSection } from './schema';

/** Wave probe (spec §4.4): draws what sampleWave() returns where you aim. */
export const probeConfig = defineSection(
  'probe',
  'Wave probe',
  {
    enabled: true,
    /** Length of the drawn normal (m). */
    normalLength: 2,
    /** Seconds of flow velocity drawn as an arrow. */
    flowScale: 1,
    maxDistance: 400,
  },
  {
    enabled: { type: 'boolean', label: 'enabled' },
    normalLength: { type: 'number', min: 0.2, max: 10, step: 0.1, label: 'normal length (m)' },
    flowScale: { type: 'number', min: 0, max: 5, step: 0.1, label: 'flow arrow (s)' },
    maxDistance: { type: 'number', min: 20, max: 3000, step: 10, label: 'max distance (m)' },
  },
);
