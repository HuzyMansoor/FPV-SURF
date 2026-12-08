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
import { breakingConfig, oceanConfig, onConfigChange, waterLookConfig } from '../config';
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
/** Breaker patch: rest spacing across the crest (along the wave) and along the crest (m). */
const PATCH_DU = 0.1;
const PATCH_DV = 0.25;
/** Patch half-size (m) along the wave and along the crest. */
const PATCH_HALF_U = 16;
const PATCH_HALF_V = 40;
/** The patch turns to the local wave direction when it differs by more than this (rad). */
const PATCH_TURN = 0.1;
/** The patch slides up to this far (m) along the wave toward where the camera looks. */
const PATCH_LEAD = 8;
const PATCH_LEAD_STEP = 2;
/** The seam sits this far inside the patch, so snapping the patch to its lattice never uncovers it. */
const PATCH_SEAM_INSET = 1;

/**
 * Far-field ocean (spec §4.1): a camera-centred polar grid displaced on the
 * GPU by the same wave function as sampleWave(). Dense near the eye, sparse
 * toward the horizon; components the grid cannot resolve fade out.
 */
export class OceanSurface {
  readonly uniforms: Record<string, IUniform>;
  private geometry: BufferGeometry;
  readonly mesh: Mesh;
  /** Dense wave-aligned mesh around the camera (see oceanConfig.breakerPatch). */
  readonly patch: Mesh;
  private readonly material: MeshStandardMaterial;
  private readonly patchMaterial: MeshStandardMaterial;
  private uploadedVersion = -1;
  private readonly setBuf: SwellSet[] = [];
  private readonly fs = makeFieldSample();
  private readonly lookTmp = new Vector3();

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
      uBreak3: { value: new Vector4() },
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
      uWaterTime: { value: 0 },
      uLook0: { value: new Vector4() },
      uLook1: { value: new Vector4() },
      uLook2: { value: new Vector4() },
      uGlowColor: { value: new Color() },
      uFoamColor: { value: new Color() },
      uPatchCenter: { value: new Vector2() },
      uPatchAxis: { value: new Vector2(0, 1) },
      uPatchSeam: { value: new Vector2() },
      uDebugPatch: { value: 0 },
    };

    this.geometry = buildPolarGrid(oceanConfig.values.meshRadius);
    this.material = this.makeMaterial(false);
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false; // vertices are placed in the shader
    this.mesh.name = 'ocean';
    this.patchMaterial = this.makeMaterial(true);
    this.patch = new Mesh(buildPatchGrid(), this.patchMaterial);
    this.patch.frustumCulled = false;
    this.patch.name = 'ocean-breaker-patch';
    scene.add(this.mesh, this.patch);

    this.applyParams();
    onConfigChange(waterLookConfig, () => this.applyParams());
    onConfigChange(oceanConfig, (key) => {
      this.applyParams();
      if (key === 'meshRadius') {
        this.geometry.dispose();
        this.geometry = buildPolarGrid(oceanConfig.values.meshRadius);
        this.mesh.geometry = this.geometry;
      }
    });
  }

  private makeMaterial(patch: boolean): MeshStandardMaterial {
    const material = new MeshStandardMaterial({ side: DoubleSide, metalness: 0 });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${OCEAN_VERTEX_HEADER}`)
        .replace('#include <beginnormal_vertex>', `vec2 restPos = ${oceanRestPosGlsl(patch)};\n${OCEAN_VERTEX_DISPLACE}`)
        .replace('#include <begin_vertex>', 'vec3 transformed = waterPos;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${patch ? '#define OCEAN_PATCH\n' : ''}${OCEAN_FRAGMENT_HEADER}`)
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${oceanSeamDiscardGlsl(patch)}`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${OCEAN_FRAGMENT_COLOR}`)
        .replace('#include <lights_physical_fragment>', '')
        .replace('#include <lights_fragment_begin>', '')
        .replace('#include <lights_fragment_maps>', '')
        .replace('#include <lights_fragment_end>', '')
        .replace('vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;', '')
        .replace('vec3 totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;', '')
        .replace('vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;', OCEAN_FRAGMENT_SHADE);
      if (!shader.fragmentShader.includes('waterShade(')) console.error('ocean: water shading did not inject');
    };
    // Distinct program per variant (onBeforeCompile output differs).
    material.customProgramCacheKey = () => (patch ? 'ocean-patch' : 'ocean-far');
    return material;
  }

  /** Snap the breaker patch to its own lattice around the camera (vertices never swim). */
  private placePatch(camera: Camera): void {
    const u = this.uniforms;
    const ax = u['uPatchAxis']!.value as Vector2;
    const on = oceanConfig.values.breakerPatch;
    this.patch.visible = on;
    (u['uPatchSeam']!.value as Vector2).set(on ? PATCH_HALF_U - PATCH_SEAM_INSET : 0, on ? PATCH_HALF_V - PATCH_SEAM_INSET : 0);
    const cx = camera.position.x;
    const cz = camera.position.z;
    // Follow the local wave direction (crests wrap round the point), in steps so the lattice holds still.
    const f = this.model.field.sample(cx, cz, this.fs);
    const kl = Math.hypot(f.kx, f.kz);
    if (kl > 1e-6) {
      const kx = f.kx / kl;
      const kz = f.kz / kl;
      if (kx * ax.x + kz * ax.y < Math.cos(PATCH_TURN)) ax.set(kx, kz);
    }
    // Lead toward the side you look at (in coarse steps, so the lattice only moves when you turn a lot).
    camera.getWorldDirection(this.lookTmp);
    const lead = Math.round((PATCH_LEAD * (this.lookTmp.x * ax.x + this.lookTmp.z * ax.y)) / PATCH_LEAD_STEP) * PATCH_LEAD_STEP;
    const pu = Math.round((cx * ax.x + cz * ax.y + lead) / PATCH_DU) * PATCH_DU;
    const pv = Math.round((-cx * ax.y + cz * ax.x) / PATCH_DV) * PATCH_DV;
    (u['uPatchCenter']!.value as Vector2).set(ax.x * pu - ax.y * pv, ax.y * pu + ax.x * pv);
  }

  /** Per rendered frame, with the interpolated render time. */
  update(camera: Camera, t: number): void {
    const u = this.uniforms;
    const m = this.model;
    if (this.uploadedVersion !== m.fieldVersion) this.uploadField();

    (u['uCenter']!.value as Vector2).set(camera.position.x, camera.position.z);
    this.placePatch(camera);
    u['uOmega']!.value = m.omega;
    u['uOmegaT']!.value = (m.omega * t) % TWO_PI;
    u['uWaterTime']!.value = t % 3600;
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
    (u['uBreak3']!.value as Vector4).set(b.foamLife, b.foamTrail, b.crestFoam, 0);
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
    this.uniforms['uDebugPatch']!.value = o.debugPatchTint ? 1 : 0;
    const w = waterLookConfig.values;
    (this.uniforms['uLook0']!.value as Vector4).set(w.fresnelMax, w.reflectionClamp, w.glowStrength, w.glowFocus);
    (this.uniforms['uLook1']!.value as Vector4).set(w.glintStrength, w.glintSharpness, w.glintMax, w.foamSoftness);
    (this.uniforms['uLook2']!.value as Vector4).set(w.rippleStrength, w.rippleScale, w.rippleDistance, w.foamScale);
    (this.uniforms['uGlowColor']!.value as Color).set(w.glowColor);
    (this.uniforms['uFoamColor']!.value as Color).set(w.foamColor);
  }
}

/** Breaker patch grid in (u along the wave, v along the crest), stored in position.xz. */
export function buildPatchGrid(): BufferGeometry {
  const nu = Math.round((2 * PATCH_HALF_U) / PATCH_DU) + 1;
  const nv = Math.round((2 * PATCH_HALF_V) / PATCH_DV) + 1;
  const pos = new Float32Array(nu * nv * 3);
  const spacing = new Float32Array(nu * nv);
  let v = 0;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      pos[v * 3] = -PATCH_HALF_U + i * PATCH_DU;
      pos[v * 3 + 2] = -PATCH_HALF_V + j * PATCH_DV;
      spacing[v] = PATCH_DU;
      v++;
    }
  }
  const idx = new Uint32Array((nu - 1) * (nv - 1) * 6);
  let k = 0;
  for (let j = 0; j < nv - 1; j++) {
    for (let i = 0; i < nu - 1; i++) {
      const a = j * nu + i;
      const b = a + 1;
      const c = a + nu;
      const d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b;
      idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('aSpacing', new BufferAttribute(spacing, 1));
  g.setIndex(new BufferAttribute(idx, 1));
  return g;
}

/** GLSL expression for a vertex's rest position (uniforms from OceanSurface). */
export function oceanRestPosGlsl(patch: boolean): string {
  return patch
    ? 'uPatchCenter + mat2(uPatchAxis.x, uPatchAxis.y, -uPatchAxis.y, uPatchAxis.x) * position.xz'
    : 'uCenter + position.xz';
}

/** Uniforms the rest mapping and the seam need (declare once per shader). */
export const OCEAN_PATCH_UNIFORMS_GLSL = /* glsl */ `
uniform vec2 uPatchCenter;
uniform vec2 uPatchAxis;
uniform vec2 uPatchSeam;
`;

/** Fragment code: the far grid gives way to the patch inside the seam rectangle (in rest space). Needs varying vRest. */
export function oceanSeamDiscardGlsl(patch: boolean): string {
  return /* glsl */ `
{
  vec2 dRest = vRest - uPatchCenter;
  vec2 lRest = vec2(dot(dRest, uPatchAxis), dot(dRest, vec2(-uPatchAxis.y, uPatchAxis.x)));
  bool inPatch = abs(lRest.x) < uPatchSeam.x && abs(lRest.y) < uPatchSeam.y;
  if (${patch ? '!inPatch' : 'inPatch'}) discard;
}`;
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
${OCEAN_PATCH_UNIFORMS_GLSL}
uniform vec2 uCenter;
attribute float aSpacing;
varying vec2 vRest;
varying float vWaterDepth;

// Depth for colour only: cubic B-spline over 4x4 field cells. Bilinear depth (what the wave math uses)
// has slope jumps at cell edges that a steep colour ramp shows as a staircase. Never used for geometry.
float waterColorDepth(vec2 p) {
  vec2 fi = (p - uFieldGrid.xy) / uFieldGrid.z; // node i sits at minP + i·cell (as in sampleWaveField)
  vec2 i0 = floor(fi);
  vec2 t = fi - i0;
  vec2 t2 = t * t;
  vec2 t3 = t2 * t;
  vec2 w0 = (1.0 - 3.0 * t + 3.0 * t2 - t3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * t2 + 3.0 * t3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * t + 3.0 * t2 - 3.0 * t3) / 6.0;
  vec2 w3 = t3 / 6.0;
  float wx[4] = float[4](w0.x, w1.x, w2.x, w3.x);
  float wz[4] = float[4](w0.y, w1.y, w2.y, w3.y);
  float d = 0.0;
  for (int j = 0; j < 4; j++) {
    for (int i = 0; i < 4; i++) {
      ivec2 c = clamp(ivec2(i0) + ivec2(i - 1, j - 1), ivec2(0), uFieldSize - 1);
      d += wx[i] * wz[j] * texelFetch(uField1, c, 0).y;
    }
  }
  return d;
}
varying float vWaveY;
varying vec3 vWorldPos;
varying vec3 vFoamBendCrest;
varying vec2 vFlow;
`;

/** Replaces <beginnormal_vertex>: displaces the grid point and derives the normal by finite differences, as sampleWave() does. */
const OCEAN_VERTEX_DISPLACE = /* glsl */ `
vRest = restPos;
float wDepth;
float dTmp;
vec3 w0 = waveSurface(restPos, aSpacing, wDepth);
vFoamBendCrest = vec3(gWaveFoam, gWaveBend, gWaveCrest);
vFlow = gWaveFlow;
float eps = max(0.1, aSpacing * 0.5);
vec3 wx = waveSurface(restPos + vec2(eps, 0.0), aSpacing, dTmp);
vec3 wz = waveSurface(restPos + vec2(0.0, eps), aSpacing, dTmp);
vec3 tx = vec3(eps + wx.x - w0.x, wx.y - w0.y, wx.z - w0.z);
vec3 tz = vec3(wz.x - w0.x, wz.y - w0.y, eps + wz.z - w0.z);
vec3 objectNormal = normalize(cross(tz, tx));
vec3 waterPos = vec3(restPos.x + w0.x, w0.y, restPos.y + w0.z);
vWaterDepth = waterColorDepth(restPos);
vWaveY = w0.y - uSeaLevel;
vWorldPos = waterPos;
`;

const OCEAN_FRAGMENT_HEADER = /* glsl */ `
${OCEAN_PATCH_UNIFORMS_GLSL}
varying vec2 vRest;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform float uColorDepthRange;
uniform float uDebugHeight;
uniform float uDebugPatch;
uniform float uWaterTime;
uniform vec4 uLook0; // (fresnelMax, reflectionClamp, glowStrength, glowFocus)
uniform vec4 uLook1; // (glintStrength, glintSharpness, glintMax, foamSoftness)
uniform vec4 uLook2; // (rippleStrength, rippleScale, rippleDistance, foamScale)
uniform vec3 uGlowColor;
uniform vec3 uFoamColor;
varying float vWaterDepth;
varying float vWaveY;
varying vec3 vWorldPos;
varying vec3 vFoamBendCrest;
varying vec2 vFlow;

float waterHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float waterNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = waterHash(i);
  float b = waterHash(i + vec2(1.0, 0.0));
  float c = waterHash(i + vec2(0.0, 1.0));
  float d = waterHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float waterNoiseLayer(vec2 p) { return waterNoise(p) + 0.5 * waterNoise(p * 2.13 + 7.1); }
// Wind riffles: slope (dh/dx, dh/dz) of a few short deep-water waves plus noise riffles,
// in wind patches (cat's paws) so no pattern repeats. Shading only.
vec2 waterRippleSlope(vec2 p, float t) {
  vec2 g = vec2(0.0);
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float ang = -2.8 + fi * 2.39996 + 0.35 * sin(fi * 3.1);
    vec2 d = vec2(cos(ang), sin(ang));
    float lambda = 0.7 * pow(1.61, fi);
    float k = 6.2831853 / lambda;
    float w = sqrt(9.81 * k);
    g += d * (0.28 / (1.0 + 0.3 * fi)) * cos(k * dot(d, p) - w * t + fi * 1.3);
  }
  vec2 q = p * 1.1 + vec2(0.9, 0.4) * t;
  float e = 0.15;
  float n0 = waterNoiseLayer(q);
  g += vec2(waterNoiseLayer(q + vec2(e, 0.0)) - n0, waterNoiseLayer(q + vec2(0.0, e)) - n0) / e * 0.15;
  float paws = 0.35 + 0.9 * waterNoise(p * 0.045 + vec2(0.03, 0.02) * t);
  return g * paws;
}

// Foam pattern 0..1: cells of bubbles with stringy gaps (abs-noise ridges).
float waterFoamPattern(vec2 p) {
  float n = 0.55 * waterNoise(p) + 0.3 * waterNoise(p * 2.7 + 17.0) + 0.15 * waterNoise(p * 7.3 - 5.0);
  float ridge = 1.0 - abs(2.0 * waterNoise(p * 1.6 + 3.0) - 1.0);
  return clamp(0.65 * n + 0.35 * ridge, 0.0, 1.0);
}
// Foam advected with the bore (flow-map: two phases, cross-faded, so it never stretches).
float waterFoamFlow(vec2 p, vec2 flow, float t) {
  const float T = 3.0;
  float ph0 = fract(t / T);
  float ph1 = fract(t / T + 0.5);
  float a = waterFoamPattern(p - flow * ph0 * T);
  float b = waterFoamPattern(p - flow * ph1 * T + vec2(31.7, 12.3));
  return mix(a, b, abs(1.0 - 2.0 * ph0));
}
`;

const OCEAN_FRAGMENT_COLOR = /* glsl */ `
diffuseColor.rgb = mix(uShallowColor, uDeepColor, smoothstep(0.0, uColorDepthRange, vWaterDepth));
`;

/**
 * Replaces three's standard lighting sum (spec §4.6–4.7). View space throughout
 * (normal, geometryViewDir, light directions). Sky reflection is clamped so the
 * sun's halo in the environment map can't wash the sea white; the sun itself
 * comes back as a tight, capped glint.
 */
const OCEAN_FRAGMENT_SHADE = /* glsl */ `
// waterShade(
vec3 wV = normalize(vViewPosition);
vec3 wN = normal;
float wDist = length(vViewPosition);

// Fine ripples, perturbed in world space and faded with distance.
float rStr = uLook2.x * (1.0 - smoothstep(uLook2.z * 0.25, uLook2.z, wDist));
if (rStr > 0.0) {
  vec3 nW = normalize((vec4(wN, 0.0) * viewMatrix).xyz);
  vec2 sl = waterRippleSlope(vWorldPos.xz / uLook2.y, uWaterTime);
  // Riffles live on gently sloped water; on steep faces and the lip (sampled in world xz) they would smear into stripes.
  nW = normalize(nW - rStr * smoothstep(0.55, 0.85, nW.y) * vec3(sl.x, 0.0, sl.y));
  wN = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
}

vec3 sunL = vec3(0.0, 1.0, 0.0);
vec3 sunC = vec3(0.0);
#if NUM_DIR_LIGHTS > 0
  sunL = directionalLights[0].direction;
  sunC = directionalLights[0].color;
#endif
float NdL = dot(wN, sunL);
vec3 irr = ambientLightColor;
#ifdef USE_ENVMAP
  irr += getIBLIrradiance(wN);
#endif

// Water body: depth colour lit by sky and sun from above; the light scatters inside the water, so it
// barely depends on the surface slope (mostly an "up" normal: also hides the 5 m field cells' slope jumps).
vec3 upV = normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0));
vec3 irrUp = ambientLightColor;
#ifdef USE_ENVMAP
  irrUp += getIBLIrradiance(upV);
#endif
vec3 bodyLight = mix(irrUp + sunC * (0.35 + 0.65 * max(dot(upV, sunL), 0.0)), irr + sunC * (0.35 + 0.65 * max(NdL, 0.0)), 0.25);
vec3 body = diffuseColor.rgb * RECIPROCAL_PI * bodyLight;

// Light through thin water: crest tops and the lip, strongest looking toward the sun.
float foamA = clamp(vFoamBendCrest.x, 0.0, 1.0);
float thin = clamp(0.55 * vFoamBendCrest.z * vFoamBendCrest.z + vFoamBendCrest.y, 0.0, 1.0);
float toSun = max(dot(-wV, sunL), 0.0);
float through = 0.5 + 0.5 * smoothstep(0.3, -0.3, NdL);
vec3 glow = uGlowColor * sunC * RECIPROCAL_PI * uLook0.z * thin * through * (pow(toSun, uLook0.w) + 0.12);

// Sky reflection (Fresnel, capped) and the sun's glint.
float NdV = clamp(dot(wN, wV), 0.0, 1.0);
float F = min(0.02 + 0.98 * pow(1.0 - NdV, 5.0), uLook0.x);
vec3 refl = vec3(0.0);
#ifdef USE_ENVMAP
  refl = min(getIBLRadiance(wV, wN, roughnessFactor), vec3(uLook0.y));
#endif
// Reflections that point down (lip ceiling, steep faces) see water, not the sky below the horizon.
float reflUp = (vec4(reflect(-wV, wN), 0.0) * viewMatrix).y;
refl = mix(body * 0.6, refl, smoothstep(-0.12, 0.04, reflUp));
float RdL = max(dot(reflect(-wV, wN), sunL), 0.0);
vec3 glint = sunC * min(uLook1.x * pow(RdL, uLook1.y), uLook1.z) * step(0.0, NdL);

vec3 water = mix(body + glow, refl, F) + glint;

// Foam: coverage grows with foam amount; patches drift with the bore, trails stay put.
float cov = 0.0;
if (foamA > 0.002) {
  // Triplanar on steep sheets (lip, curtain), so the pattern isn't smeared down them.
  vec3 nF = abs(normalize((vec4(wN, 0.0) * viewMatrix).xyz));
  vec3 tw = pow(nF, vec3(4.0));
  tw /= tw.x + tw.y + tw.z;
  float fs = 0.35 / uLook2.w;
  float pat = waterFoamFlow(vWorldPos.xz * fs, vFlow * fs, uWaterTime) * tw.y;
  if (tw.x > 0.02) pat += waterFoamPattern(vWorldPos.zy * fs + vec2(11.0, 0.0)) * tw.x;
  if (tw.z > 0.02) pat += waterFoamPattern(vWorldPos.xy * fs + vec2(0.0, 23.0)) * tw.z;
  float thr = 1.0 - foamA;
  cov = smoothstep(thr - uLook1.w, thr + uLook1.w, pat) * smoothstep(0.0, 0.08, foamA);
  cov = max(cov, smoothstep(0.75, 1.0, foamA)); // solid white in the bore
}
vec3 foamLit = uFoamColor * RECIPROCAL_PI * (irr + sunC * (0.45 + 0.55 * max(NdL, 0.0)));
vec3 outgoingLight = mix(water, foamLit, cov) + totalEmissiveRadiance;

#ifdef OCEAN_PATCH
  if (uDebugPatch > 0.0) outgoingLight = mix(outgoingLight, vec3(0.6, 0.05, 0.1), 0.45);
#endif
if (uDebugHeight > 0.0) {
  float hN = clamp(vWaveY / uDebugHeight, -1.0, 1.0);
  vec3 dc = hN < 0.0 ? mix(vec3(0.9), vec3(0.0, 0.15, 0.9), -hN) : mix(vec3(0.9), vec3(0.9, 0.05, 0.0), hN);
  outgoingLight = dc * RECIPROCAL_PI * (irr + sunC * max(NdL, 0.0));
}
`;
