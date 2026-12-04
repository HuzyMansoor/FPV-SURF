import type { Camera } from 'three';
import { underwaterConfig } from '../config';
import { makeWaveSample, sampleWave } from '../ocean/waveField';
import type { SkySystem } from './sky';

/**
 * PHASE 1 ONLY (owner decision): when the camera is below the water surface,
 * swap to a dense tinted fog so the wave can be inspected from below.
 * Proper underwater rendering is Phase 5.
 */
export class UnderwaterTint {
  private readonly s = makeWaveSample();
  private under = false;
  private key = '';

  constructor(private readonly sky: SkySystem) {}

  update(camera: Camera, t: number): boolean {
    const c = underwaterConfig.values;
    const h = sampleWave(camera.position.x, camera.position.z, t, this.s).height;
    const under = c.enabled && camera.position.y < h;
    const key = under ? `${c.color}|${c.fogDensity}` : '';
    if (under !== this.under || key !== this.key) {
      this.sky.setUnderwater(under ? { color: c.color, density: c.fogDensity } : null);
      this.under = under;
      this.key = key;
    }
    return under;
  }
}
