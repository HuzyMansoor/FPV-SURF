import { defineSection } from './schema';

export const simConfig = defineSection(
  'sim',
  'Simulation',
  {
    /** Fixed simulation rate (Hz). Spec §3: physics at 120 Hz. Changing it breaks replay determinism. */
    tickRate: 120,
    /** Max sim steps per rendered frame before backlog is dropped (prevents the spiral of death). */
    maxStepsPerFrame: 8,
    /** Longest real frame the loop will simulate (s). Longer gaps (tab switch, breakpoint) are clamped. */
    maxFrameTime: 0.25,
    /** Debug slow-mo / fast-forward. 1 = real time. */
    timeScale: 1,
    paused: false,
  },
  {
    tickRate: { type: 'number', min: 30, max: 240, step: 1, integer: true, label: 'tick rate (Hz)' },
    maxStepsPerFrame: { type: 'number', min: 1, max: 32, step: 1, integer: true, label: 'max steps/frame' },
    maxFrameTime: { type: 'number', min: 0.05, max: 1, step: 0.01, label: 'max frame time (s)' },
    timeScale: { type: 'number', min: 0, max: 4, step: 0.05, label: 'time scale' },
    paused: { type: 'boolean', label: 'paused' },
  },
);
