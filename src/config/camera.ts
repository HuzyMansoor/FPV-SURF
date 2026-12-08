import { defineSection } from './schema';

export const cameraConfig = defineSection(
  'camera',
  'Camera',
  {
    /**
     * Horizontal FOV (converted to three.js's vertical FOV for the current
     * aspect). Spec §5.1 says default 85°, adjustable 70–110°; the owner asked
     * for wider, so 95°. Players change it on the controls card (H).
     */
    fov: 95,
    near: 0.1,
    far: 20000,
    /** Radians per pixel of mouse movement. */
    mouseSensitivity: 0.0022,
    invertY: false,
  },
  {
    fov: { type: 'number', min: 70, max: 110, step: 1, label: 'horizontal FOV (°)' },
    near: { type: 'number', min: 0.01, max: 1, step: 0.01, label: 'near plane (m)' },
    far: { type: 'number', min: 1000, max: 50000, step: 100, label: 'far plane (m)' },
    mouseSensitivity: { type: 'number', min: 0.0002, max: 0.01, step: 0.0001, label: 'mouse sensitivity' },
    invertY: { type: 'boolean', label: 'invert Y' },
  },
);

export const freeCamConfig = defineSection(
  'freeCam',
  'Free cam (debug)',
  {
    /** Cruise speed (m/s). Mouse wheel scales it. */
    speed: 12,
    boostMultiplier: 6,
    /** Velocity response rate (1/s). Higher = snappier start/stop. */
    responsiveness: 8,
    /** Wheel multiplies speed by this per notch. */
    wheelSpeedStep: 1.15,
  },
  {
    speed: { type: 'number', min: 0.5, max: 400, step: 0.5, label: 'speed (m/s)' },
    boostMultiplier: { type: 'number', min: 1, max: 20, step: 0.5, label: 'boost ×' },
    responsiveness: { type: 'number', min: 1, max: 40, step: 0.5, label: 'responsiveness' },
    wheelSpeedStep: { type: 'number', min: 1.01, max: 2, step: 0.01, label: 'wheel speed step' },
  },
);

/** Comfort options (spec §5.1): ship from day one, not Phase 9. */
export const comfortConfig = defineSection(
  'comfort',
  'Comfort',
  {
    /** How much board pitch/roll is kept off the view (0 = view rides the board, 1 = level horizon). */
    stabilization: 0.7,
    /** Head bob from paddle strokes and bumps (×). */
    headBob: 1,
    /** View roll from banking into turns and from tumbling in wipeouts (×). */
    rollIntensity: 1,
    /** Darken the screen edges during fast view rotation (0 = off). */
    vignette: 0.5,
    cameraShake: true,
    /** Accessibility: third-person chase view instead of first person (spec §5.4). */
    thirdPerson: false as boolean,
  },
  {
    stabilization: { type: 'number', min: 0, max: 1, step: 0.05, label: 'horizon stabilization' },
    headBob: { type: 'number', min: 0, max: 2, step: 0.05, label: 'head bob ×' },
    rollIntensity: { type: 'number', min: 0, max: 2, step: 0.05, label: 'roll intensity ×' },
    vignette: { type: 'number', min: 0, max: 1, step: 0.05, label: 'turn vignette' },
    cameraShake: { type: 'boolean', label: 'camera shake' },
    thirdPerson: { type: 'boolean', label: 'third-person view' },
  },
);

/** Third-person camera (spec §5.4): orbits with the mouse behind the surfer. */
export const chaseCamConfig = defineSection(
  'chaseCam',
  'Third-person camera',
  {
    distance: 4.5,
    /** Height of the orbit centre above the board (m). */
    height: 1.1,
    /** Orbit elevation (rad) when looking level, and how much looking down raises it (× look pitch). */
    elevation: 0.18,
    pitchToElevation: 0.6,
    /** The camera aims this far ahead of the surfer along the look (m). */
    lookAhead: 2,
    /** How fast the orbit centre follows the board (1/s): smooths bobbing. */
    follow: 8,
    /** Keep the camera at least this far above the water (m). */
    waterClearance: 0.4,
  },
  {
    distance: { type: 'number', min: 1, max: 30, step: 0.1, label: 'distance (m)' },
    height: { type: 'number', min: 0, max: 15, step: 0.1, label: 'height (m)' },
    elevation: { type: 'number', min: -0.3, max: 1.2, step: 0.01, label: 'elevation (rad)' },
    pitchToElevation: { type: 'number', min: 0, max: 2, step: 0.05, label: 'look-down → elevation ×' },
    lookAhead: { type: 'number', min: 0, max: 10, step: 0.1, label: 'look ahead (m)' },
    follow: { type: 'number', min: 0.5, max: 30, step: 0.5, label: 'follow rate (1/s)' },
    waterClearance: { type: 'number', min: 0, max: 3, step: 0.05, label: 'water clearance (m)' },
  },
);
