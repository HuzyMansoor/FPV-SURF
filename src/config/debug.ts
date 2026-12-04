import { defineSection } from './schema';

export const debugConfig = defineSection(
  'debug',
  'Debug',
  {
    showPerf: true,
    showGrid: false,
    /** Grid cell size (m). Gives the flat placeholder ocean a sense of speed and scale. */
    gridCell: 10,
    showAxes: true,
  },
  {
    showPerf: { type: 'boolean', label: 'perf overlay' },
    showGrid: { type: 'boolean', label: 'reference grid' },
    gridCell: { type: 'number', min: 1, max: 100, step: 1, integer: true, label: 'grid cell (m)' },
    showAxes: { type: 'boolean', label: 'origin axes' },
  },
);
