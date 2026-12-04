import { CHOP_COUNT } from '../chop';
import { CAP_SHARPNESS, CHOP_FADE_DEPTH, MAX_QKA } from '../waveField';

/** Max swell sets the shader evaluates at once (those whose envelope can be in view). */
export const MAX_SETS = 32;

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/**
 * GLSL twin of WaveModel.surfaceAt() + NearshoreField.sample() + the swell
 * envelope. Every line here has a TypeScript counterpart in waveField.ts,
 * nearshoreField.ts or swell.ts; keep them in lockstep.
 *
 * `lodSpacing` is the only addition: the mesh fades out wave components it
 * is too coarse to represent (rendering only; sampleWave() never fades).
 */
export const waveSurfaceGlsl = /* glsl */ `
#define WAVE_MAX_SETS ${MAX_SETS}
#define WAVE_CHOP_COUNT ${CHOP_COUNT}
#define WAVE_PI 3.141592653589793
#define WAVE_MAX_QKA ${f(MAX_QKA)}
#define WAVE_CAP_SHARPNESS ${f(CAP_SHARPNESS)}
#define WAVE_CHOP_FADE_DEPTH ${f(CHOP_FADE_DEPTH)}

uniform highp sampler2D uField0;   // (phi, dphi/dx, dphi/dz, tau)
uniform highp sampler2D uField1;   // (K, depth, dtau/dx, dtau/dz)
uniform vec3 uFieldGrid;           // (minX, minZ, cell)
uniform ivec2 uFieldSize;          // (nx, nz)
uniform float uOmega;
uniform float uOmegaT;             // omega * t, wrapped to [0, 2pi)
uniform vec4 uSets[WAVE_MAX_SETS]; // (start - t, duration, a0, skew)
uniform int uSetCount;
uniform float uLullA0;
uniform float uSetShape;
uniform float uSwellSteepness;
uniform float uBreakerIndex;
uniform float uSeaLevel;
uniform vec4 uChopA[WAVE_CHOP_COUNT]; // (dirX, dirZ, k, omega * t wrapped)
uniform vec2 uChopB[WAVE_CHOP_COUNT]; // (amp, steepness)

struct WaveField { float phi; float kx; float kz; float tau; float k; float depth; };

WaveField sampleWaveField(vec2 p) {
  vec2 minP = uFieldGrid.xy;
  float cell = uFieldGrid.z;
  vec2 maxP = minP + vec2(uFieldSize - 1) * cell;
  vec2 q = clamp(p, minP, maxP);
  vec2 fi = (q - minP) / cell;
  ivec2 i0 = clamp(ivec2(floor(fi)), ivec2(0), uFieldSize - 2);
  vec2 t = fi - vec2(i0);
  vec4 a00 = texelFetch(uField0, i0, 0);
  vec4 a10 = texelFetch(uField0, i0 + ivec2(1, 0), 0);
  vec4 a01 = texelFetch(uField0, i0 + ivec2(0, 1), 0);
  vec4 a11 = texelFetch(uField0, i0 + ivec2(1, 1), 0);
  vec4 b00 = texelFetch(uField1, i0, 0);
  vec4 b10 = texelFetch(uField1, i0 + ivec2(1, 0), 0);
  vec4 b01 = texelFetch(uField1, i0 + ivec2(0, 1), 0);
  vec4 b11 = texelFetch(uField1, i0 + ivec2(1, 1), 0);
  float w00 = (1.0 - t.x) * (1.0 - t.y);
  float w10 = t.x * (1.0 - t.y);
  float w01 = (1.0 - t.x) * t.y;
  float w11 = t.x * t.y;
  vec4 a = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
  vec4 b = b00 * w00 + b10 * w10 + b01 * w01 + b11 * w11;
  vec2 d = p - q;
  WaveField f;
  f.kx = a.y;
  f.kz = a.z;
  f.phi = a.x + a.y * d.x + a.z * d.y;
  f.tau = a.w + b.z * d.x + b.w * d.y;
  f.k = b.x;
  f.depth = b.y;
  return f;
}

float swellEnvelope(float teRel) {
  float sum = 0.0;
  for (int i = 0; i < WAVE_MAX_SETS; i++) {
    if (i >= uSetCount) break;
    vec4 s = uSets[i];
    float u = (teRel - s.x) / s.y;
    if (u > 0.0 && u < 1.0) {
      float w = pow(max(sin(WAVE_PI * pow(u, s.w)), 0.0), uSetShape);
      float a = s.z * w;
      sum += a * a;
    }
  }
  return sqrt(uLullA0 * uLullA0 + sum);
}

// Returns (dx, y, dz): horizontal displacement and absolute surface height.
vec3 waveSurface(vec2 p, float lodSpacing, out float depth) {
  WaveField f = sampleWaveField(p);
  depth = f.depth;

  float aRaw = swellEnvelope(-f.tau) * f.k;
  float cap = 0.5 * uBreakerIndex * f.depth;
  float a = 0.0;
  if (cap > 1e-4) {
    float r = min(aRaw / cap, 100.0);
    a = cap * r / pow(1.0 + pow(r, WAVE_CAP_SHARPNESS), 1.0 / WAVE_CAP_SHARPNESS);
  }
  float kLen = max(length(vec2(f.kx, f.kz)), 1e-6);
  vec2 kh = vec2(f.kx, f.kz) / kLen;
  float lambda = 2.0 * WAVE_PI / kLen;
  a *= 1.0 - smoothstep(lambda * 0.25, lambda * 0.5, lodSpacing);
  float theta = f.phi - uOmegaT;
  float q = a > 0.0 ? min(uSwellSteepness, WAVE_MAX_QKA / (kLen * a)) : 0.0;
  float sn = sin(theta);
  vec3 r = vec3(-kh.x * q * a * sn, a * cos(theta), -kh.y * q * a * sn);

  float fade = clamp(f.depth / WAVE_CHOP_FADE_DEPTH, 0.0, 1.0);
  for (int j = 0; j < WAVE_CHOP_COUNT; j++) {
    vec4 ca = uChopA[j];
    float lj = 2.0 * WAVE_PI / ca.z;
    float aj = uChopB[j].x * fade * (1.0 - smoothstep(lj * 0.25, lj * 0.5, lodSpacing));
    float th = ca.z * (ca.x * p.x + ca.y * p.y) - ca.w;
    float qj = aj > 0.0 ? min(uChopB[j].y, WAVE_MAX_QKA / (ca.z * aj)) : 0.0;
    float sj = sin(th);
    r += vec3(-ca.x * qj * aj * sj, aj * cos(th), -ca.y * qj * aj * sj);
  }
  r.y += uSeaLevel;
  return r;
}
`;
