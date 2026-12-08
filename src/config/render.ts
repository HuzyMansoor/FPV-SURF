import { defineSection } from './schema';

export const renderConfig = defineSection(
  'render',
  'Render',
  {
    /** Caps devicePixelRatio. Biggest single perf lever on high-DPI laptops. */
    pixelRatioCap: 1.5,
    exposure: 0.45,
    toneMapping: 'ACESFilmic',
  },
  {
    pixelRatioCap: { type: 'number', min: 0.5, max: 3, step: 0.25, label: 'pixel ratio cap' },
    exposure: { type: 'number', min: 0.05, max: 2, step: 0.01, label: 'exposure' },
    toneMapping: { type: 'options', options: ['ACESFilmic', 'AgX', 'Neutral', 'None'], label: 'tone mapping' },
  },
);
