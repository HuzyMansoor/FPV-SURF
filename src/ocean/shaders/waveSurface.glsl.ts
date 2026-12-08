import { CHOP_COUNT } from '../chop';
import { CAP_SHARPNESS, CHOP_FADE_DEPTH, MAX_QKA } from '../waveField';
import { BARREL_R0, BARREL_R1, KAPPA_MIN, LEAN_MAX, LIP_THICKNESS, MAX_CRESTS, PEAK_LOD, NO_BREAK_AGE, READINESS_GRAD_MIN } from '../breaking';
import { BREAK_MAX_DEPTH } from '../nearshoreField';

/** Max swell sets the shader evaluates at once (those whose envelope can be in view). */
export const MAX_SETS = 32;

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/**
 * GLSL twin of WaveModel.surfaceAt() + NearshoreField.sample() + the swell
 * envelope + the breaking model. Every line here has a TypeScript
 * counterpart in waveField.ts, nearshoreField.ts, swell.ts or breaking.ts;
 * keep them in lockstep.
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
#define WAVE_MAX_CRESTS ${MAX_CRESTS}
#define WAVE_BREAK_MAX_DEPTH ${f(BREAK_MAX_DEPTH)}
#define WAVE_GRAD_MIN ${f(READINESS_GRAD_MIN)}
#define WAVE_LEAN_MAX ${f(LEAN_MAX)}
#define WAVE_BARREL_R0 ${f(BARREL_R0)}
#define WAVE_BARREL_R1 ${f(BARREL_R1)}
#define WAVE_LIP_THICKNESS ${f(LIP_THICKNESS)}
#define WAVE_KAPPA_MIN ${f(KAPPA_MIN)}
#define WAVE_PEAK_LOD ${f(PEAK_LOD)}
#define WAVE_NO_BREAK ${f(NO_BREAK_AGE)}
#define WAVE_TWO_PI 6.283185307179586

uniform highp sampler2D uField0;   // (phi, dphi/dx, dphi/dz, tau)
uniform highp sampler2D uField1;   // (K, depth, dtau/dx, dtau/dz)
uniform highp sampler2D uField2;   // (L, dL/dx, dL/dz, S)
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
uniform vec2 uCrests[WAVE_MAX_CRESTS]; // (takeoff break time - t, ln A) for crest uCrestBase + i
uniform int uCrestBase;              // index of uCrests[0] in the wrapped phase frame (phi - uOmegaT)
uniform int uCrestCount;
uniform float uLnGamma;
uniform vec4 uBreak0;                // (peelSpeed, hollowness, ln sectionRatio, boreIndex)
uniform vec4 uBreak1;                // (steepenTime, pitchTime, tubeTime, collapseTime)
uniform vec4 uBreak3;                // (foamLife, foamTrail, crestFoam, unused)

// Side outputs of waveCrestProfile / waveSurface (shading only; set by the last call).
float gProfFoam;
float gProfBend;
float gProfCrest;
float gWaveFoam;   // foam 0..1 (same as sampleWave().foamAmount, before the min(·, 1))
float gWaveBend;   // how far round the lip this water has been thrown, 0..1
float gWaveCrest;  // 1 at a crest, 0 in the trough (profile shape G), scaled by wave size
vec2 gWaveFlow;    // horizontal velocity foam drifts with (m/s): the bore's speed on whitewater, ~0 on trails
uniform vec2 uBreak2;                // (peakScale, peakMax)

struct WaveField { float phi; float kx; float kz; float tau; float k; float depth; float l; float lx; float lz; float s; };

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
  vec4 c00 = texelFetch(uField2, i0, 0);
  vec4 c10 = texelFetch(uField2, i0 + ivec2(1, 0), 0);
  vec4 c01 = texelFetch(uField2, i0 + ivec2(0, 1), 0);
  vec4 c11 = texelFetch(uField2, i0 + ivec2(1, 1), 0);
  vec4 a = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
  vec4 b = b00 * w00 + b10 * w10 + b01 * w01 + b11 * w11;
  vec4 c = c00 * w00 + c10 * w10 + c01 * w01 + c11 * w11;
  vec2 d = p - q;
  WaveField f;
  f.kx = a.y;
  f.kz = a.z;
  f.phi = a.x + a.y * d.x + a.z * d.y;
  f.tau = a.w + b.z * d.x + b.w * d.y;
  f.k = b.x;
  f.depth = b.y;
  f.lx = c.y;
  f.lz = c.z;
  f.l = c.x + c.y * d.x + c.z * d.y;
  f.s = c.w;
  return f;
}

float waveMeanPeak(float kappa) {
  if (kappa < 3.75) {
    float y = (kappa / 3.75) * (kappa / 3.75);
    float i0 = 1.0 + y * (3.5156229 + y * (3.0899424 + y * (1.2067492 + y * (0.2659732 + y * (0.0360768 + y * 0.0045813)))));
    return exp(-kappa) * i0;
  }
  float u = 3.75 / kappa;
  float p = 0.39894228 + u * (0.01328592 + u * (0.00225319 + u * (-0.00157565 + u * (0.00916281 + u * (-0.02057706 + u * (0.02635537 + u * (-0.01647633 + u * 0.00392377)))))));
  return p / sqrt(kappa);
}

float wavePeakedness(float a, float kLen, float depth) {
  float lambda = WAVE_TWO_PI / kLen;
  float h = max(depth, 0.3);
  float ursell = 2.0 * a * lambda * lambda / (h * h * h);
  return min(max(uBreak2.x * ursell, WAVE_KAPPA_MIN), max(uBreak2.y, WAVE_KAPPA_MIN));
}

float waveCrestAge(int j, float psi, WaveField f, float kLen) {
  int idx = j - uCrestBase;
  if (idx < 0 || idx >= uCrestCount || f.depth >= WAVE_BREAK_MAX_DEPTH) return WAVE_NO_BREAK;
  vec2 cr = uCrests[idx];
  float gradL = (f.lx * f.kx + f.lz * f.kz) / kLen;
  float tc = psi / uOmega;
  float cG = (uOmega / kLen) * max(gradL, WAVE_GRAD_MIN);
  float tNat = tc - (cr.y + f.l - uLnGamma) / cG;
  float tSec = tNat + uBreak0.z / cG;
  float tPeel = cr.x + abs(f.s) / uBreak0.x;
  return -min(max(tPeel, tNat), tSec);
}

// See bendFrame in breaking.ts: hinge-frame point (d up the face, n behind it) onto the lip arc.
vec2 waveBendFrame(float d, float n0, vec2 H, vec2 T, vec2 F, float kb, float stretch, float nMin) {
  float n = max(n0, nMin);
  float ds = d * stretch;
  float al = kb * ds;
  float s1;
  float c1;
  if (al < 1e-5) {
    s1 = ds;
    c1 = 0.5 * al * ds;
  } else {
    float sh = sin(0.5 * al);
    s1 = ds * sin(al) / al;
    c1 = ds * 2.0 * sh * sh / al;
  }
  float ca = cos(al);
  float sa = sin(al);
  return H + F * (c1 - n * ca) + T * (s1 + n * sa);
}

// Cross-section of one crest (see crestProfile in breaking.ts). Returns (along-wave displacement, height).
vec2 waveCrestProfile(float psi, float a, float q, float kappa, float kLen, float depth, float age) {
  float pt = uBreak1.y;
  float tt = uBreak1.z;
  float hol = uBreak0.y;
  float col = smoothstep(pt + tt, pt + tt + uBreak1.w, age);
  float amp = a + (min(a, 0.5 * uBreak0.w * max(depth, 0.0)) - a) * col;
  float steep = smoothstep(-uBreak1.x, 0.0, age);

  float e2 = exp(-2.0 * kappa);
  float inv = 1.0 / (1.0 - e2);
  float mE = waveMeanPeak(kappa);
  float hf = 0.5 - 0.35 * hol;
  float ch = clamp(1.0 + log(hf * (1.0 - e2) + e2) / kappa, -1.0, 1.0);
  float shh = sqrt(max(1.0 - ch * ch, 0.0));
  float psiH = acos(ch);
  float lean = steep * WAVE_LEAN_MAX * (0.6 + 0.5 * hol + (0.5 - 0.6 - 0.5 * hol) * col) * psiH / (kLen * (1.0 - hf));

  float E = exp(kappa * (cos(psi) - 1.0));
  float G = (E - e2) * inv;
  float x = -q * amp * sin(psi) + lean * G;
  float y = 2.0 * amp * (E - mE) * inv;

  // Foam: see profileFoam in breaking.ts.
  float land = pt + tt;
  float white = age > land ? exp(-(age - land) / uBreak3.x) : 0.0;
  float fshape = psi >= 0.0 ? 0.4 + 0.6 * G : uBreak3.y + (1.0 - uBreak3.y) * G;
  float g4 = G * G * G * G;
  float feather = smoothstep(-0.3 * uBreak1.x, 0.0, age) * (1.0 - smoothstep(0.0, 0.5 * pt, age)) * g4 * g4;
  gProfFoam = max(white * fshape, uBreak3.z * feather);
  gProfBend = 0.0;
  gProfCrest = G * smoothstep(0.15, 0.6, amp);

  float curl = smoothstep(0.0, pt + tt, age) * (1.0 - col);
  if (curl <= 0.0 || amp < 1e-3) return vec2(x, y);

  float eh = exp(kappa * (ch - 1.0));
  float gh = (eh - e2) * inv;
  float dG = -kappa * shh * eh * inv;
  vec2 H = vec2(psiH / kLen - q * amp * shh + lean * gh, 2.0 * amp * (eh - mE) * inv);
  vec2 dH = vec2(1.0 / kLen - q * amp * ch + lean * dG, 2.0 * amp * dG);
  float len = length(dH);
  vec2 T = len > 0.0 ? -dH / len : vec2(0.0, 1.0);
  vec2 F = vec2(T.y, -T.x);
  float yCrest = 2.0 * amp * (1.0 - mE) * inv;
  float above = max(yCrest - H.y, 1e-3);
  vec2 C = vec2(lean, yCrest) - H;
  float dC = max(dot(C, T), 1e-3);
  float nC = -dot(C, F);
  float rr = (WAVE_BARREL_R0 + (WAVE_BARREL_R1 - WAVE_BARREL_R0) * hol) * above / (1.0 + max(F.y, 0.0));
  float thetaMax = WAVE_PI * (0.55 + 0.6 * hol);
  float stretch = 1.0 + (max(thetaMax * rr / dC, 1.0) - 1.0) * curl * curl * (1.0 - col);
  float kb = curl * thetaMax / (dC * stretch);
  float nMin = -0.6 * rr;

  float morph = smoothstep(0.0, 0.25, curl) * (1.0 - col);
  float u0 = psi / kLen;
  vec2 R = vec2(u0 + x, y) - H;
  float d = dot(R, T);
  if (psi >= 0.0) {
    if (d > 0.0) {
      vec2 B = waveBendFrame(d, -dot(R, F) * (1.0 - morph), H, T, F, kb, stretch, nMin);
      gProfBend = min(kb * d * stretch / thetaMax, 1.0);
      gProfFoam = max(gProfFoam, uBreak3.z * smoothstep(0.92, 1.0, gProfBend) * (1.0 - col));
      return vec2(B.x - u0, B.y);
    }
    return vec2(x, y);
  }
  float psiC = acos(max(1.0 + log(0.5) / kappa, -1.0));
  float rw = smoothstep(-2.0 * psiC, -psiC, psi) * morph;
  if (rw <= 0.0) return vec2(x, y);
  float sig = clamp(1.0 + psi / psiC, 0.0, 1.0);
  float aTip = kb * stretch * dC;
  float dTop = kb > 0.0 ? min(0.5 * min(WAVE_PI, aTip) / (kb * stretch), dC) : dC;
  float thick = WAVE_LIP_THICKNESS * above * pow(1.0 - sig, 0.6);
  float dB = dTop + (dC - dTop) * sig;
  vec2 B = waveBendFrame(dB, thick, H, T, F, kb, stretch, nMin);
  gProfBend = min(kb * dB * stretch / thetaMax, 1.0) * rw;
  gProfFoam = max(gProfFoam, uBreak3.z * smoothstep(0.92, 1.0, gProfBend) * (1.0 - col));
  return mix(vec2(x, y), vec2(B.x - u0, B.y), rw);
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
  // Unbroken crests may stand up to sectionRatio over the breaking limit while they wait for the peel.
  float cap = 0.5 * uBreakerIndex * exp(uBreak0.z) * f.depth;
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
  float kappa = wavePeakedness(a, kLen, f.depth);
  float lodR = WAVE_PEAK_LOD * lambda / max(lodSpacing, 1e-6);
  kappa = min(kappa, max(WAVE_KAPPA_MIN, lodR * lodR)); // rendering LOD only (see peakLodCap)

  float fj = floor(theta / WAVE_TWO_PI);
  int j0 = int(fj);
  float fr = theta / WAVE_TWO_PI - fj;
  float psi0 = WAVE_TWO_PI * fr;
  float age0 = waveCrestAge(j0, psi0, f, kLen);
  float age1 = waveCrestAge(j0 + 1, psi0 - WAVE_TWO_PI, f, kLen);
  vec2 P = waveCrestProfile(psi0, a, q, kappa, kLen, f.depth, age0);
  gWaveFoam = gProfFoam;
  gWaveBend = gProfBend;
  gWaveCrest = gProfCrest;
  if (age0 > -uBreak1.x || age1 > -uBreak1.x) {
    vec2 P1 = waveCrestProfile(psi0 - WAVE_TWO_PI, a, q, kappa, kLen, f.depth, age1);
    float w = smoothstep(0.4, 0.6, fr);
    P = mix(P, P1, w);
    gWaveFoam = mix(gWaveFoam, gProfFoam, w);
    gWaveBend = mix(gWaveBend, gProfBend, w);
    gWaveCrest = mix(gWaveCrest, gProfCrest, w);
  }
  vec3 r = vec3(kh.x * P.x, P.y, kh.y * P.x);
  gWaveFlow = kh * (uOmega / kLen) * clamp(gWaveCrest * 1.5 - 0.3, 0.0, 1.0) * step(1e-3, gWaveFoam);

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
