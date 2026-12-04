import { defineSection } from './schema';

export const cameraConfig = defineSection(
  'camera',
  'Camera',
  {
    /** Spec §5.1: default 85°, adjustable 70–110°. */
    fov: 85,
    near: 0.1,
    far: 20000,
    /** Radians per pixel of mouse movement. */
    mouseSensitivity: 0.0022,
    invertY: false,
  },
  {
    fov: { type: 'number', min: 70, max: 110, step: 1, label: 'FOV (°)' },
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
