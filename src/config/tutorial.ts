import { defineSection } from './schema';

/**
 * Lesson prompts and the controls card (spec §15 onboarding: contextual
 * prompts that disappear once the action is done). Owner asked for them in
 * Phase 2 so a first-timer can catch a wave without help.
 */
export const tutorialConfig = defineSection(
  'tutorial',
  'Tutorial & prompts',
  {
    /** auto: prompts fade out once you've caught `lessonCatches` waves; always; off. */
    prompts: 'auto',
    lessonCatches: 3,
    /** Show the keyboard card when the game starts. */
    showControlsAtStart: true,
    /** Smallest wave worth calling (face ft at the lineup). */
    minFaceFt: 2.5,
    /** Seconds before a good wave reaches you: "turn to the beach". */
    turnLead: 8,
    /** Seconds before it reaches you: "paddle!". */
    paddleLead: 5.5,
    /** Keep the paddle cue this long after the crest passes (s). */
    paddleAfter: 1.5,
    /** Takeoff zone around the lineup spot (m): seaward / shoreward along the swell, and sideways. */
    zoneSeaward: 12,
    zoneShoreward: 10,
    zoneSideways: 22,
    /** How long a tip after a miss or wipeout stays up (s). */
    tipTime: 5,
  },
  {
    prompts: { type: 'options', options: ['auto', 'always', 'off'], label: 'lesson prompts' },
    lessonCatches: { type: 'number', min: 1, max: 20, step: 1, integer: true, label: 'catches before prompts fade' },
    showControlsAtStart: { type: 'boolean', label: 'controls card at start' },
    minFaceFt: { type: 'number', min: 0.5, max: 10, step: 0.1, label: 'smallest wave called (ft)' },
    turnLead: { type: 'number', min: 2, max: 20, step: 0.5, label: '"turn" lead (s)' },
    paddleLead: { type: 'number', min: 1, max: 8, step: 0.1, label: '"paddle" lead (s)' },
    paddleAfter: { type: 'number', min: 0, max: 5, step: 0.1, label: '"paddle" hold after crest (s)' },
    zoneSeaward: { type: 'number', min: 2, max: 40, step: 1, label: 'takeoff zone seaward (m)' },
    zoneShoreward: { type: 'number', min: 2, max: 40, step: 1, label: 'takeoff zone shoreward (m)' },
    zoneSideways: { type: 'number', min: 5, max: 60, step: 1, label: 'takeoff zone sideways (m)' },
    tipTime: { type: 'number', min: 1, max: 15, step: 0.5, label: 'tip time (s)' },
  },
);
