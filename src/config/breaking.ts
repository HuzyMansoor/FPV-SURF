import { defineSection } from './schema';

/** Breaking wave (spec §4.3). Times are seconds at one spot along the crest. */
export const breakingConfig = defineSection(
  'breaking',
  'Breaking wave',
  {
    /** How fast the break point runs down the point (m/s). Too fast = closeout, too slow = mushy. */
    peelSpeed: 9,
    /** 0 = spilling/mushy, 1 = throwing square barrel. */
    hollowness: 0.75,
    /** Water this much shallower than needed to break makes a section that breaks ahead of the peel. */
    sectionRatio: 1.6,
    /** Bore (whitewater) height as a fraction of depth after breaking. */
    boreIndex: 0.5,
    steepenTime: 2.5,
    pitchTime: 0.7,
    tubeTime: 1.0,
    collapseTime: 1.2,
    /** How long whitewater foam persists after the lip lands (s). */
    foamLife: 10,
    /** Foam left behind the whitewater (trail), as a fraction of the band's own foam. */
    foamTrail: 0.55,
    /** White feathering on the crest while it pitches (0 = none). */
    crestFoam: 0.6,
    /** Peaked (cnoidal-like) crests in shallow water: κ = scale · Ursell number, capped. */
    peakScale: 0.03,
    peakMax: 12,
  },
  {
    peelSpeed: { type: 'number', min: 2, max: 40, step: 0.5, label: 'peel speed (m/s)' },
    hollowness: { type: 'number', min: 0, max: 1, step: 0.01, label: 'hollowness' },
    sectionRatio: { type: 'number', min: 1.05, max: 3, step: 0.05, label: 'section ratio' },
    boreIndex: { type: 'number', min: 0.2, max: 0.8, step: 0.01, label: 'bore index' },
    steepenTime: { type: 'number', min: 0.2, max: 6, step: 0.1, label: 'steepen time (s)' },
    pitchTime: { type: 'number', min: 0.2, max: 3, step: 0.05, label: 'pitch time (s)' },
    tubeTime: { type: 'number', min: 0.1, max: 4, step: 0.05, label: 'tube time (s)' },
    collapseTime: { type: 'number', min: 0.2, max: 4, step: 0.05, label: 'collapse time (s)' },
    foamLife: { type: 'number', min: 0.5, max: 60, step: 0.5, label: 'foam life (s)' },
    foamTrail: { type: 'number', min: 0, max: 1, step: 0.01, label: 'foam trail' },
    crestFoam: { type: 'number', min: 0, max: 1, step: 0.01, label: 'crest foam' },
    peakScale: { type: 'number', min: 0, max: 0.2, step: 0.001, label: 'crest peakiness' },
    peakMax: { type: 'number', min: 0, max: 16, step: 0.5, label: 'max peakiness' },
  },
);
