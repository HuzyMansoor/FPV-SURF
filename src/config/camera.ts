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
    thirdPerson: false,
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

/** Third-person chase camera (debug cam, and the comfort option). */
export const chaseCamConfig = defineSection(
  'chaseCam',
  'Chase cam',
  {
    distance: 5,
    height: 1.8,
    /** How fast the camera swings in behind the surfer (1/s). */
    follow: 3,
  },
  {
    distance: { type: 'number', min: 1, max: 30, step: 0.1, label: 'distance (m)' },
    height: { type: 'number', min: 0, max: 15, step: 0.1, label: 'height (m)' },
    follow: { type: 'number', min: 0.2, max: 20, step: 0.1, label: 'follow rate (1/s)' },
  },
);
