import {
  DoubleSide,
  FloatType,
  GLSL3,
  Mesh,
  NearestFilter,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  WebGLRenderTarget,
  type PerspectiveCamera,
  type WebGLRenderer,
} from 'three';
import type { OceanSurface } from '../ocean/oceanSurface';
import { waveSurfaceGlsl } from '../ocean/shaders/waveSurface.glsl';
import { getWaveModel, makeSurfacePoint } from '../ocean/waveField';
import { peakLodCap } from '../ocean/breaking';
import { makeFieldSample } from '../ocean/nearshoreField';

const W = 320;
const H = 180;

export interface MeshCheckResult {
  samples: number;
  /** Pixels skipped because the mesh intentionally fades swell it cannot resolve there. */
  lodFaded: number;
  /** Resolvable pixels with error > 10 cm (should be 0). */
  over10cm: number;
  /** |mesh y − sampleWave height| in metres, by distance band from the camera. */
  near: BandStats;
  mid: BandStats;
  far: BandStats;
  /** Location of the largest error, for investigation. */
  worst: { x: number; z: number; meshY: number; truthY: number; depth: number; layers: number; dist: number; pixel: number; restX: number; restZ: number };
}
export interface BandStats {
  count: number;
  median: number;
  p95: number;
  max: number;
}

/**
 * Mesh-vs-truth check (spec §4.4, §17 risk #1): renders the GPU ocean's world
 * positions into a float target and compares every pixel's height with
 * the nearest surface the CPU model puts on that vertical line (one, or
 * several under a lip). Any GLSL/TS drift shows up as error here.
 *
 * Expected residual: triangle interpolation between vertices (grows with
 * distance as the grid coarsens) and float32 vs float64. Near-camera
 * error should be millimetres to a few centimetres.
 */
export class MeshCheck {
  private readonly scene = new Scene();
  private readonly target = new WebGLRenderTarget(W, H, {
    type: FloatType,
    format: RGBAFormat,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    depthBuffer: true,
  });
  private readonly mesh: Mesh;
  private readonly restScene = new Scene();
  private readonly restMesh: Mesh;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly ocean: OceanSurface,
  ) {
    const material = new ShaderMaterial({
      glslVersion: GLSL3,
      uniforms: ocean.uniforms,
      vertexShader: /* glsl */ `
        ${waveSurfaceGlsl}
        uniform vec2 uCenter;
        in float aSpacing;
        out vec3 vWorld;
        void main() {
          vec2 restPos = uCenter + position.xz;
          float wDepth;
          vec3 w0 = waveSurface(restPos, aSpacing, wDepth);
          vWorld = vec3(restPos.x + w0.x, w0.y, restPos.y + w0.z);
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        in vec3 vWorld;
        out vec4 outColor;
        void main() { outColor = vec4(vWorld, 1.0); }`,
      side: DoubleSide,
    });
    this.mesh = new Mesh(ocean.mesh.geometry, material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);

    // Same raster, but outputs the rest (parameter) point each fragment came from.
    const restMaterial = material.clone();
    restMaterial.uniforms = ocean.uniforms;
    restMaterial.vertexShader = material.vertexShader
      .replace('out vec3 vWorld;', 'out vec3 vWorld;\n        out vec2 vRest;\n        out float vSpacing;')
      .replace('vWorld = vec3(', 'vRest = restPos;\n          vSpacing = aSpacing;\n          vWorld = vec3(');
    restMaterial.fragmentShader = /* glsl */ `
        in vec3 vWorld;
        in vec2 vRest;
        out vec4 outColor;
        in float vSpacing;
        void main() { outColor = vec4(vRest, vSpacing, 1.0); }`;
    this.restMesh = new Mesh(ocean.mesh.geometry, restMaterial);
    this.restMesh.frustumCulled = false;
    this.restScene.add(this.restMesh);
  }


  /** Call right after the frame was rendered, with the same camera and render time. */
  run(camera: PerspectiveCamera, t: number): MeshCheckResult {
    this.mesh.geometry = this.ocean.mesh.geometry;
    const prevTarget = this.renderer.getRenderTarget();
    const prevColor = this.renderer.getClearAlpha();
    this.renderer.setRenderTarget(this.target);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
    this.renderer.render(this.scene, camera);
    const buf = new Float32Array(W * H * 4);
    this.renderer.readRenderTargetPixels(this.target, 0, 0, W, H, buf);
    this.mesh.geometry = this.restMesh.geometry = this.ocean.mesh.geometry;
    this.renderer.clear();
    this.renderer.render(this.restScene, camera);
    const rest = new Float32Array(W * H * 4);
    this.renderer.readRenderTargetPixels(this.target, 0, 0, W, H, rest);
    this.renderer.setRenderTarget(prevTarget);
    this.renderer.setClearAlpha(prevColor);

    const near: number[] = [];
    const mid: number[] = [];
    const far: number[] = [];
    const heights: number[] = [];
    const sp = makeSurfacePoint();
    const model = getWaveModel();
    const cp = camera.position;
    const field = getWaveModel().field;
    const fs = makeFieldSample();
    let lodFaded = 0;
    let over10cm = 0;
    const worst = { x: 0, z: 0, meshY: 0, truthY: 0, depth: 0, layers: 0, dist: 0, pixel: 0, restX: 0, restZ: 0 };
    let worstErr = -1;
    for (let i = 0; i < W * H; i++) {
      if (buf[i * 4 + 3]! < 0.5) continue; // no water at this pixel
      const x = buf[i * 4]!;
      const y = buf[i * 4 + 1]!;
      const z = buf[i * 4 + 2]!;
      // Skip pixels where the grid spacing exceeds a quarter swell wavelength: the shader fades swell there by design.
      const spacingHere = rest[i * 4 + 2]!;
      field.sample(rest[i * 4]!, rest[i * 4 + 1]!, fs);
      const lambda = (2 * Math.PI) / Math.max(Math.hypot(fs.kx, fs.kz), 1e-6);
      // Skip where the mesh softens the wave by design: swell faded (spacing > λ/4) or crest peakedness capped.
      if (spacingHere > 0.25 * lambda || model.surfaceAt(rest[i * 4]!, rest[i * 4 + 1]!, t, sp).kappa > peakLodCap(lambda, spacingHere)) {
        lodFaded++;
        continue;
      }
      // Under a lip the column has several surfaces; the pixel must lie on one of them.
      model.columnHeights(x, z, t, heights);
      let truthY = heights[0]!;
      for (const h of heights) if (Math.abs(h - y) < Math.abs(truthY - y)) truthY = h;
      const err = Math.abs(y - truthY);
      if (err > 0.1) over10cm++;
      const d = Math.hypot(x - cp.x, z - cp.z);
      if (err > worstErr) {
        worstErr = err;
        Object.assign(worst, { x, z, meshY: y, truthY, depth: fs.depth, layers: heights.length, dist: d, pixel: i, restX: rest[i * 4]!, restZ: rest[i * 4 + 1]! });
      }
      (d < 50 ? near : d < 300 ? mid : far).push(err);
    }
    return { samples: near.length + mid.length + far.length, lodFaded, over10cm, near: stats(near), mid: stats(mid), far: stats(far), worst };
  }
}

function stats(v: number[]): BandStats {
  if (v.length === 0) return { count: 0, median: 0, p95: 0, max: 0 };
  v.sort((a, b) => a - b);
  return { count: v.length, median: v[v.length >> 1]!, p95: v[Math.floor(v.length * 0.95)]!, max: v[v.length - 1]! };
}
