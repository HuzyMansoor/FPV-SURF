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
import { OCEAN_PATCH_UNIFORMS_GLSL, oceanRestPosGlsl, oceanSeamDiscardGlsl, type OceanSurface } from '../ocean/oceanSurface';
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
  private readonly patchMesh: Mesh;
  private readonly restPatch: Mesh;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly ocean: OceanSurface,
  ) {
    // Far grid and breaker patch, each with the same rest mapping and seam as the ocean itself.
    const make = (patch: boolean, rest: boolean): ShaderMaterial =>
      new ShaderMaterial({
        glslVersion: GLSL3,
        uniforms: ocean.uniforms,
        vertexShader: /* glsl */ `
        ${waveSurfaceGlsl}
        ${OCEAN_PATCH_UNIFORMS_GLSL}
        uniform vec2 uCenter;
        in float aSpacing;
        out vec3 vWorld;
        out vec2 vRest;
        out float vSpacing;
        void main() {
          vec2 restPos = ${oceanRestPosGlsl(patch)};
          float wDepth;
          vec3 w0 = waveSurface(restPos, aSpacing, wDepth);
          vRest = restPos;
          vSpacing = aSpacing;
          vWorld = vec3(restPos.x + w0.x, w0.y, restPos.y + w0.z);
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        }`,
        fragmentShader: /* glsl */ `
        ${OCEAN_PATCH_UNIFORMS_GLSL}
        in vec3 vWorld;
        in vec2 vRest;
        in float vSpacing;
        out vec4 outColor;
        void main() {
          ${oceanSeamDiscardGlsl(patch)}
          outColor = ${rest ? 'vec4(vRest, vSpacing, 1.0)' : 'vec4(vWorld, 1.0)'};
        }`,
        side: DoubleSide,
      });
    this.mesh = new Mesh(ocean.mesh.geometry, make(false, false));
    this.patchMesh = new Mesh(ocean.patch.geometry, make(true, false));
    this.restMesh = new Mesh(ocean.mesh.geometry, make(false, true));
    this.restPatch = new Mesh(ocean.patch.geometry, make(true, true));
    for (const m of [this.mesh, this.patchMesh, this.restMesh, this.restPatch]) m.frustumCulled = false;
    this.scene.add(this.mesh, this.patchMesh);
    this.restScene.add(this.restMesh, this.restPatch);
  }

  /** World position (xyz, w = 1 where water) per pixel of the last run, W×H, row 0 at the bottom. */
  lastWorld: Float32Array | null = null;
  static readonly size = { w: W, h: H };

  /** Call right after the frame was rendered, with the same camera and render time. */
  run(camera: PerspectiveCamera, t: number): MeshCheckResult {
    this.mesh.geometry = this.restMesh.geometry = this.ocean.mesh.geometry;
    this.patchMesh.visible = this.restPatch.visible = this.ocean.patch.visible;
    const prevTarget = this.renderer.getRenderTarget();
    const prevColor = this.renderer.getClearAlpha();
    this.renderer.setRenderTarget(this.target);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
    this.renderer.render(this.scene, camera);
    const buf = new Float32Array(W * H * 4);
    this.renderer.readRenderTargetPixels(this.target, 0, 0, W, H, buf);
    this.lastWorld = buf;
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
