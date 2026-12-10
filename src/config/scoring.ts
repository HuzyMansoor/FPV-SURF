import { defineSection } from './schema';

/**
 * Maneuver detector (spec §8). Thresholds on physics telemetry; nothing here
 * reads the controls. Angles are the line on the face (theta, see
 * scoring/telemetry.ts): 0° down the line, +90° up the face, −90° down it.
 */
export const maneuverConfig = defineSection(
  'maneuvers',
  'Maneuver detector',
  {
    /** Debug overlay with the live telemetry and the last maneuvers (dev / playtest builds). */
    overlay: true,
    /** Face measurement: refresh every N ticks, probe step and reach (m), smallest face that counts (m). */
    faceEvery: 3,
    faceStep: 1,
    faceReach: 16,
    minFace: 0.3,
    /** A turn starts above this yaw rate (rad/s) and ends below turnEndRate for turnEndHold (s). */
    turnStartRate: 0.7,
    turnEndRate: 0.4,
    turnEndHold: 0.12,
    /** Smallest heading change that is a maneuver at all (°). */
    minTurn: 30,
    /** Going down / up the face: |theta| beyond this (°). */
    lineAngle: 12,
    /** Bottom turns start below this face position; top turns peak above topFace. */
    bottomFace: 0.55,
    topFace: 0.5,
    /** Top turn → snap: peak yaw rate (rad/s) with the tail released (s of sliding). */
    snapRate: 2.2,
    snapSlide: 0.08,
    /** Top turn → re-entry: within this of the lip (m). */
    reentryLip: 2,
    /** Cutback: turned this far (°) and the line reversed (cos theta beyond ±cutbackCos). */
    cutback: 110,
    cutbackCos: 0.3,
    /** Roundhouse: a cutback followed within this (s) by a turn back to the shoulder. */
    roundhouseGap: 2.5,
    /** Floater: on top of the lip this long (s), and still riding landingTime (s) after. */
    floaterTime: 0.25,
    landingTime: 0.8,
    /** Tube ride: head under the lip this long (s); clean exit = still riding cleanExit (s) after. */
    tubeTime: 0.35,
    tubeGap: 0.25,
    cleanExit: 1,
    /** Pumping: extensions that drove the board (m/s² peak), at least pumpCount within pumpWindow (s). */
    pumpPeak: 0.4,
    pumpCount: 2,
    pumpWindow: 2.2,
  },
  {
    overlay: { type: 'boolean', label: 'show detector overlay' },
    faceEvery: { type: 'number', min: 1, max: 30, step: 1, integer: true, label: 'face sample every (ticks)' },
    faceStep: { type: 'number', min: 0.25, max: 4, step: 0.25, label: 'face probe step (m)' },
    faceReach: { type: 'number', min: 4, max: 40, step: 1, label: 'face probe reach (m)' },
    minFace: { type: 'number', min: 0, max: 3, step: 0.1, label: 'smallest face (m)' },
    turnStartRate: { type: 'number', min: 0.1, max: 3, step: 0.05, label: 'turn start rate (rad/s)' },
    turnEndRate: { type: 'number', min: 0.05, max: 3, step: 0.05, label: 'turn end rate (rad/s)' },
    turnEndHold: { type: 'number', min: 0, max: 1, step: 0.01, label: 'turn end hold (s)' },
    minTurn: { type: 'number', min: 5, max: 120, step: 1, label: 'smallest turn (°)' },
    lineAngle: { type: 'number', min: 0, max: 60, step: 1, label: 'up/down line angle (°)' },
    bottomFace: { type: 'number', min: 0, max: 1, step: 0.05, label: 'bottom turn below face' },
    topFace: { type: 'number', min: 0, max: 1, step: 0.05, label: 'top turn above face' },
    snapRate: { type: 'number', min: 0.5, max: 6, step: 0.1, label: 'snap yaw rate (rad/s)' },
    snapSlide: { type: 'number', min: 0, max: 1, step: 0.01, label: 'snap tail release (s)' },
    reentryLip: { type: 'number', min: 0, max: 6, step: 0.1, label: 're-entry lip distance (m)' },
    cutback: { type: 'number', min: 60, max: 200, step: 5, label: 'cutback turn (°)' },
    cutbackCos: { type: 'number', min: 0, max: 0.9, step: 0.05, label: 'cutback line reversal (cos)' },
    roundhouseGap: { type: 'number', min: 0, max: 6, step: 0.1, label: 'roundhouse gap (s)' },
    floaterTime: { type: 'number', min: 0, max: 2, step: 0.05, label: 'floater time on lip (s)' },
    landingTime: { type: 'number', min: 0, max: 3, step: 0.1, label: 'floater landing (s)' },
    tubeTime: { type: 'number', min: 0, max: 3, step: 0.05, label: 'tube time (s)' },
    tubeGap: { type: 'number', min: 0, max: 1, step: 0.05, label: 'tube gap bridged (s)' },
    cleanExit: { type: 'number', min: 0, max: 3, step: 0.1, label: 'clean exit (s)' },
    pumpPeak: { type: 'number', min: 0, max: 5, step: 0.05, label: 'pump peak (m/s²)' },
    pumpCount: { type: 'number', min: 1, max: 6, step: 1, integer: true, label: 'pumps in a row' },
    pumpWindow: { type: 'number', min: 0.5, max: 6, step: 0.1, label: 'pump window (s)' },
  },
);

/** Last-wave replay (spec §5.4, Phase 3 tuning version). */
export const replayConfig = defineSection(
  'replay',
  'Replay',
  {
    /** Seconds kept before the pop-up and after the ride ends. */
    preRoll: 2,
    postRoll: 2.5,
    /** Orbit camera distance (m) and height (m). */
    distance: 6,
    height: 1.6,
    /** Show the detector's labels over the replay. */
    labels: true,
  },
  {
    preRoll: { type: 'number', min: 0, max: 6, step: 0.5, label: 'pre-roll (s)' },
    postRoll: { type: 'number', min: 0, max: 8, step: 0.5, label: 'post-roll (s)' },
    distance: { type: 'number', min: 2, max: 30, step: 0.5, label: 'camera distance (m)' },
    height: { type: 'number', min: 0, max: 10, step: 0.1, label: 'camera height (m)' },
    labels: { type: 'boolean', label: 'maneuver labels' },
  },
);
