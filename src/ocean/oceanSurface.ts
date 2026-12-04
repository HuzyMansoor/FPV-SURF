import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  DoubleSide,
  FloatType,
  Mesh,
  MeshStandardMaterial,
  NearestFilter,
  RGBAFormat,
  Vector2,
  Vector3,
  Vector4,
  type Camera,
  type IUniform,
  type Scene,
} from 'three';
import { breakingConfig, oceanConfig, onConfigChange } from '../config';
import { MAX_CRESTS } from './breaking';
import { CHOP_COUNT } from './chop';
import { deepGroupVelocity } from './dispersion';
import { makeFieldSample } from './nearshoreField';
import type { SwellSet } from './swell';
import type { WaveModel } from './waveField';
import { MAX_SETS, waveSurfaceGlsl } from './shaders/waveSurface.glsl';

const TWO_PI = Math.PI * 2;
/** Radial spacing near the camera (m). */
const INNER_SPACING = 0.4;
const SEGMENTS = 256;

/**
 * Far-field ocean (spec §4.1): a camera-centred polar grid displaced on the
 * GPU by the same wave function as sampleWave(). Dense near the eye, sparse
 * toward the horizon; components the grid cannot resolve fade out.
 */
export class OceanSurface {
  readonly uniforms: Record<string, IUniform>;
  private geometry: BufferGeometry;
  readonly mesh: Mesh;
  private readonly material: MeshStandardMaterial;
  private uploadedVersion = -1;
  private readonly setBuf: SwellSet[] = [];
  private readonly fs = makeFieldSample();

  constructor(
    scene: Scene,
    private readonly model: WaveModel,
  ) {
    this.uniforms = {
      uField0: { value: null },
      uField1: { value: null },
      uField2: { value: null },
      uCrests: { value: Array.from({ length: MAX_CRESTS }, () => new Vector2()) },
      uCrestBase: { value: 0 },
      uCrestCount: { value: 0 },
      uLnGamma: { value: 0 },
      uBreak0: { value: new Vector4() },
      uBreak1: { value: new Vector4() },
      uBreak2: { value: new Vector2() },
      uFieldGrid: { value: new Vector3() },
      uFieldSize: { value: new Vector2() },
      uOmega: { value: 1 },
      uOmegaT: { value: 0 },
      uSets: { value: Array.from({ length: MAX_SETS }, () => new Vector4(0, 1, 0, 1)) },
      uSetCount: { value: 0 },
      uLullA0: { value: 0 },
      uSetShape: { value: 0.5 },
      uSwellSteepness: { value: 0.5 },
      uBreakerIndex: { value: 0.78 },
      uSeaLevel: { value: 0 },
      uChopA: { value: Array.from({ length: CHOP_COUNT }, () => new Vector4()) },
      uChopB: { value: Array.from({ length: CHOP_COUNT }, () => new Vector2()) },
      uCenter: { value: new Vector2() },
      uDeepColor: { value: new Color() },
      uShallowColor: { value: new Color() },
      uColorDepthRange: { value: 10 },
      uDebugHeight: { value: 0 },
    };

    this.geometry = buildPolarGrid(oceanConfig.values.meshRadius);
    this.material = new MeshStandardMaterial({ side: DoubleSide, metalness: 0 });
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${OCEAN_VERTEX_HEADER}`)
        .replace('#include <beginnormal_vertex>', OCEAN_VERTEX_DISPLACE)
        .replace('#include <begin_vertex>', 'vec3 transformed = waterPos;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${OCEAN_FRAGMENT_HEADER}`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${OCEAN_FRAGMENT_COLOR}`);
    };
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false; // vertices are placed in the shader
    this.mesh.name = 'ocean';
    scene.add(this.mesh);

    this.applyParams();
    onConfigChange(oceanConfig, (key) => {
      this.applyParams();
      if (key === 'meshRadius') {
        this.geometry.dispose();
        this.geometry = buildPolarGrid(oceanConfig.values.meshRadius);
        this.mesh.geometry = this.geometry;
      }
    });
  }

  /** Per rendered frame, with the interpolated render time. */
  update(camera: Camera, t: number): void {
    const u = this.uniforms;
    const m = this.model;
    if (this.uploadedVersion !== m.fieldVersion) this.uploadField();

    (u['uCenter']!.value as Vector2).set(camera.position.x, camera.position.z);
    u['uOmega']!.value = m.omega;
    u['uOmegaT']!.value = (m.omega * t) % TWO_PI;
    this.uploadCrests(t);

    // Sets whose envelope can be anywhere on the mesh right now.
    const tauCam = m.field.sample(camera.position.x, camera.position.z, this.fs).tau;
    const span = oceanConfig.values.meshRadius / deepGroupVelocity(m.omega) + 60;
    const teCam = t - tauCam;
    const sets = m.schedule.setsBetween(teCam - span, teCam + span, this.setBuf);
    if (sets.length > MAX_SETS) {
      // Keep the sets nearest the camera in time.
      sets.sort((a, b) => Math.abs(a.start - teCam) - Math.abs(b.start - teCam));
      sets.length = MAX_SETS;
    }
    const arr = u['uSets']!.value as Vector4[];
    sets.forEach((s, i) => arr[i]!.set(s.start - t, s.duration, s.a0, s.skew));
    u['uSetCount']!.value = sets.length;
    u['uLullA0']!.value = m.schedule.lullA0;
    u['uSetShape']!.value = m.schedule.params.setShape;

    const o = oceanConfig.values;
    u['uSwellSteepness']!.value = o.swellSteepness;
    u['uBreakerIndex']!.value = o.breakerIndex;
    u['uSeaLevel']!.value = o.seaLevel;
    const ca = u['uChopA']!.value as Vector4[];
    const cb = u['uChopB']!.value as Vector2[];
    m.chop.forEach((c, j) => {
      ca[j]!.set(c.dirX, c.dirZ, c.k, (c.omega * t) % TWO_PI);
      cb[j]!.set(c.amp, c.steepness);
    });
  }

  /**
   * Break state of every crest that can be breaking now. The shader indexes
   * crests in the wrapped frame phi − (ωt mod 2π); crest j there is absolute
   * crest j − floor(ωt / 2π).
   */
  private uploadCrests(t: number): void {
    const u = this.uniforms;
    const m = this.model;
    const wt = m.omega * t;
    const wrap = Math.floor(wt / TWO_PI);
    const wtMod = wt % TWO_PI;
    const jLo = Math.floor((m.field.breakPhiMin - wtMod) / TWO_PI) - 1;
    const jHi = Math.floor((m.field.breakPhiMax - wtMod) / TWO_PI) + 1;
    const count = Math.max(0, Math.min(jHi - jLo + 1, MAX_CRESTS));
    if (jHi - jLo + 1 > MAX_CRESTS && !this.warnedCrests) {
      this.warnedCrests = true;
      console.warn(`ocean: ${jHi - jLo + 1} breakable crests > MAX_CRESTS ${MAX_CRESTS}; far crests will not break on the mesh`);
    }
    const arr = u['uCrests']!.value as Vector2[];
    for (let i = 0; i < count; i++) {
      const c = m.crest(jLo + i - wrap);
      arr[i]!.set(c.tpk - t, c.lnA);
    }
    u['uCrestBase']!.value = jLo;
    u['uCrestCount']!.value = count;
    u['uLnGamma']!.value = Math.log(oceanConfig.values.breakerIndex);
    const b = breakingConfig.values;
    (u['uBreak0']!.value as Vector4).set(b.peelSpeed, b.hollowness, Math.log(b.sectionRatio), b.boreIndex);
    (u['uBreak1']!.value as Vector4).set(b.steepenTime, b.pitchTime, b.tubeTime, b.collapseTime);
    (u['uBreak2']!.value as Vector2).set(b.peakScale, b.peakMax);
  }
  private warnedCrests = false;

  private uploadField(): void {
    const fld = this.model.field;
    const make = (data: Float32Array): DataTexture => {
      const tex = new DataTexture(data, fld.nx, fld.nz, RGBAFormat, FloatType);
      tex.magFilter = NearestFilter;
      tex.minFilter = NearestFilter;
      tex.generateMipmaps = false;
      tex.needsUpdate = true;
      return tex;
    };
    (this.uniforms['uField0']!.value as DataTexture | null)?.dispose();
    (this.uniforms['uField1']!.value as DataTexture | null)?.dispose();
    (this.uniforms['uField2']!.value as DataTexture | null)?.dispose();
    this.uniforms['uField0']!.value = make(fld.grid0);
    this.uniforms['uField1']!.value = make(fld.grid1);
    this.uniforms['uField2']!.value = make(fld.grid2);
    (this.uniforms['uFieldGrid']!.value as Vector3).set(fld.minX, fld.minZ, fld.cell);
    (this.uniforms['uFieldSize']!.value as Vector2).set(fld.nx, fld.nz);
    this.uploadedVersion = this.model.fieldVersion;
  }

  private applyParams(): void {
    const o = oceanConfig.values;
    this.material.roughness = o.roughness;
    this.material.envMapIntensity = o.envIntensity;
    (this.uniforms['uDeepColor']!.value as Color).set(o.deepColor);
    (this.uniforms['uShallowColor']!.value as Color).set(o.shallowColor);
    this.uniforms['uColorDepthRange']!.value = o.colorDepthRange;
    this.uniforms['uDebugHeight']!.value = o.debugHeightView ? o.debugHeightRange : 0;
  }
}

/** Polar grid in local xz (y unused): rings tighten near the centre. aSpacing = local vertex spacing (m). */
export function buildPolarGrid(radius: number): BufferGeometry {
  const growth = TWO_PI / SEGMENTS; // radial step ≈ tangential step once r is large
  const rings: number[] = [0];
  let r = 0;
  while (r < radius) {
    r += Math.max(INNER_SPACING, r * growth);
    rings.push(Math.min(r, radius));
  }
  const ringCount = rings.length;
  const vertCount = 1 + (ringCount - 1) * SEGMENTS;
  const pos = new Float32Array(vertCount * 3);
  const spacing = new Float32Array(vertCount);
  spacing[0] = INNER_SPACING;
  let v = 1;
  for (let ri = 1; ri < ringCount; ri++) {
    const rr = rings[ri]!;
    const radial = rr - rings[ri - 1]!;
    const tang = rr * growth;
    for (let s = 0; s < SEGMENTS; s++) {
      const a = (s / SEGMENTS) * TWO_PI;
      pos[v * 3] = Math.cos(a) * rr;
      pos[v * 3 + 2] = Math.sin(a) * rr;
      spacing[v] = Math.max(radial, tang);
      v++;
    }
  }
  const idx: number[] = [];
  for (let s = 0; s < SEGMENTS; s++) idx.push(0, 1 + ((s + 1) % SEGMENTS), 1 + s);
  for (let ri = 1; ri < ringCount - 1; ri++) {
    const a0 = 1 + (ri - 1) * SEGMENTS;
    const b0 = 1 + ri * SEGMENTS;
    for (let s = 0; s < SEGMENTS; s++) {
      const s1 = (s + 1) % SEGMENTS;
      idx.push(a0 + s, a0 + s1, b0 + s, a0 + s1, b0 + s1, b0 + s);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('aSpacing', new BufferAttribute(spacing, 1));
  g.setIndex(idx);
  return g;
}

const OCEAN_VERTEX_HEADER = /* glsl */ `
${waveSurfaceGlsl}
uniform vec2 uCenter;
attribute float aSpacing;
varying float vWaterDepth;
varying float vWaveY;
`;

/** Replaces <beginnormal_vertex>: displaces the grid point and derives the normal by finite differences, as sampleWave() does. */
const OCEAN_VERTEX_DISPLACE = /* glsl */ `
vec2 restPos = uCenter + position.xz;
float wDepth;
float dTmp;
vec3 w0 = waveSurface(restPos, aSpacing, wDepth);
float eps = max(0.1, aSpacing * 0.5);
vec3 wx = waveSurface(restPos + vec2(eps, 0.0), aSpacing, dTmp);
vec3 wz = waveSurface(restPos + vec2(0.0, eps), aSpacing, dTmp);
vec3 tx = vec3(eps + wx.x - w0.x, wx.y - w0.y, wx.z - w0.z);
vec3 tz = vec3(wz.x - w0.x, wz.y - w0.y, eps + wz.z - w0.z);
vec3 objectNormal = normalize(cross(tz, tx));
vec3 waterPos = vec3(restPos.x + w0.x, w0.y, restPos.y + w0.z);
vWaterDepth = wDepth;
vWaveY = w0.y - uSeaLevel;
`;

const OCEAN_FRAGMENT_HEADER = /* glsl */ `
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform float uColorDepthRange;
uniform float uDebugHeight;
varying float vWaterDepth;
varying float vWaveY;
`;

const OCEAN_FRAGMENT_COLOR = /* glsl */ `
diffuseColor.rgb = mix(uShallowColor, uDeepColor, smoothstep(0.0, uColorDepthRange, vWaterDepth));
if (uDebugHeight > 0.0) {
  float hN = clamp(vWaveY / uDebugHeight, -1.0, 1.0);
  diffuseColor.rgb = hN < 0.0 ? mix(vec3(0.9), vec3(0.0, 0.15, 0.9), -hN) : mix(vec3(0.9), vec3(0.9, 0.05, 0.0), hN);
}
`;
