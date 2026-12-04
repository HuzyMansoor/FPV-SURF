import type { Camera } from 'three';
import { underwaterConfig } from '../config';
import { makeWavePointSample, sampleWavePoint } from '../ocean/waveField';
import type { SkySystem } from './sky';

/**
 * PHASE 1 ONLY (owner decision): when the camera is below the water surface,
 * swap to a dense tinted fog so the wave can be inspected from below.
 * Proper underwater rendering is Phase 5.
 */
export class UnderwaterTint {
  private readonly s = makeWavePointSample();
  private under = false;
  private key = '';

  constructor(private readonly sky: SkySystem) {}

  update(camera: Camera, t: number): boolean {
    const c = underwaterConfig.values;
    const p = camera.position;
    const under = c.enabled && sampleWavePoint(p.x, p.y, p.z, t, this.s).isInsideWater;
    const key = under ? `${c.color}|${c.fogDensity}` : '';
    if (under !== this.under || key !== this.key) {
      this.sky.setUnderwater(under ? { color: c.color, density: c.fogDensity } : null);
      this.under = under;
      this.key = key;
    }
    return under;
  }
}
