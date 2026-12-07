import {
  ArrowHelper,
  BufferGeometry,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  Vector3,
  type PerspectiveCamera,
  type Scene,
} from 'three';
import { probeConfig } from '../config';
import { makeWavePointSample, makeWaveSample, sampleWave, sampleWavePoint, type WavePointSample, type WaveSample } from '../ocean/waveField';

const MIN_STEP = 0.2;
const MAX_STEP = 25;
const BISECT_ITERATIONS = 14;

/**
 * Wave probe (spec §4.4): finds where the view ray first enters the water
 * that sampleWavePoint() describes (lip, face or flat water alike), and
 * draws that point, its normal and its flow velocity over the rendered mesh.
 * If the marker floats above or sinks into the mesh, the GPU and CPU wave
 * models disagree.
 */
export class WaveProbe {
  /** 3D sample at the hit point. */
  readonly sample: WavePointSample = makeWavePointSample();
  /** Lowest-surface sample under the hit point (height, depth). */
  readonly column: WaveSample = makeWaveSample();
  hit = false;
  readonly point = new Vector3();
  distance = 0;

  private readonly marker = new Mesh(new SphereGeometry(0.12, 12, 8), new MeshBasicMaterial({ color: 0xff3366, depthTest: false }));
  private readonly normalLine: Line;
  private readonly flowArrow = new ArrowHelper(new Vector3(1, 0, 0), new Vector3(), 1, 0xffd400, 0.3, 0.15);
  private readonly dir = new Vector3();
  private readonly tmp = makeWavePointSample();
  private readonly crosshair = document.createElement('div');

  constructor(scene: Scene) {
    const g = new BufferGeometry().setFromPoints([new Vector3(), new Vector3(0, 1, 0)]);
    this.normalLine = new Line(g, new LineBasicMaterial({ color: 0x33ff99, depthTest: false }));
    for (const o of [this.marker, this.normalLine, this.flowArrow]) {
      o.renderOrder = 999;
      scene.add(o);
    }
    this.crosshair.style.cssText =
      'position:fixed;left:50%;top:50%;width:6px;height:6px;margin:-3px 0 0 -3px;border-radius:50%;background:#fff;box-shadow:0 0 2px #000;pointer-events:none;z-index:5';
    document.body.appendChild(this.crosshair);
  }

  private allowed = true;

  /** Switch the probe off regardless of config (e.g. outside the free cam). */
  setEnabled(on: boolean): void {
    this.allowed = on;
  }

  /** Per rendered frame at the render time the mesh was drawn with. */
  update(camera: PerspectiveCamera, t: number): void {
    const c = probeConfig.values;
    const on = c.enabled && this.allowed;
    this.crosshair.style.display = on ? '' : 'none';
    this.hit = on && this.raycast(camera, t, c.maxDistance);
    this.marker.visible = this.normalLine.visible = this.flowArrow.visible = this.hit;
    if (!this.hit) return;

    const s = this.sample;
    this.marker.position.copy(this.point);
    this.normalLine.position.copy(this.point);
    this.normalLine.scale.setScalar(c.normalLength);
    this.normalLine.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), s.normal);
    const speed = s.flowVelocity.length();
    this.flowArrow.visible = speed * c.flowScale > 0.05;
    this.flowArrow.position.copy(this.point);
    if (speed > 1e-6) this.flowArrow.setDirection(this.dir.copy(s.flowVelocity).divideScalar(speed));
    this.flowArrow.setLength(Math.max(speed * c.flowScale, 0.31), 0.3, 0.15);
  }

  /** March along the view ray until it crosses the sampled surface, then bisect. */
  private raycast(camera: PerspectiveCamera, t: number, maxDist: number): boolean {
    const o = camera.position;
    camera.getWorldDirection(this.dir);
    const d = this.dir;
    // Signed distance along the ray: positive in air. Step by a fraction of it (sphere tracing, clamped).
    const at = (s: number): WavePointSample => sampleWavePoint(o.x + d.x * s, o.y + d.y * s, o.z + d.z * s, t, this.tmp);
    let s0 = 0;
    let p0 = at(0);
    const startWet = p0.isInsideWater;
    let g0 = Math.abs(p0.signedDistance);
    while (s0 < maxDist) {
      const step = Math.min(MAX_STEP, Math.max(MIN_STEP, g0 * 0.5));
      const s1 = Math.min(maxDist, s0 + step);
      p0 = at(s1);
      if (p0.isInsideWater !== startWet) {
        let lo = s0;
        let hi = s1;
        for (let i = 0; i < BISECT_ITERATIONS; i++) {
          const mid = 0.5 * (lo + hi);
          if (at(mid).isInsideWater === startWet) lo = mid;
          else hi = mid;
        }
        this.distance = 0.5 * (lo + hi);
        this.point.copy(o).addScaledVector(d, this.distance);
        sampleWavePoint(this.point.x, this.point.y, this.point.z, t, this.sample);
        this.point.copy(this.sample.nearestSurfacePoint);
        sampleWave(this.point.x, this.point.z, t, this.column);
        return true;
      }
      if (s1 >= maxDist) break;
      s0 = s1;
      g0 = Math.abs(p0.signedDistance);
    }
    return false;
  }
}
