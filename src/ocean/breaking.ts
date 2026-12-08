import { breakingConfig } from '../config';

/**
 * Parametric breaking wave (spec §4.3), in wave space.
 *
 * Every crest n carries one number per point along it: its break onset time
 * t_b. "Age" = t − t_b drives the cross-section through the phases
 *   0 swell → 1 steepening → 2 lip pitching → 3 barrel → 4 broken (bore).
 *
 * Onset at a point is the clamp of three times:
 *   t_nat  — the crest's own amplitude reaches the breaking cap here (bathymetry),
 *   t_peel — the peel arrives: break time at the takeoff + |s| / peelSpeed,
 *   t_sec  — water so shallow (r ≥ sectionRatio) it breaks ahead of the peel (a section).
 *   t_b = clamp(t_peel, t_nat, t_sec): never before the crest can break, never
 *   later than the bathymetry forces it.
 *
 * The cross-section is a peaked (cnoidal-like) profile whose upper part is
 * leaned forward and then bent around a hinge on the face — the lip — so the
 * barrel is a real overhang with water above and air inside.
 *
 * Everything here has a GLSL twin in shaders/waveSurface.glsl.ts. Keep in lockstep.
 */

/** Minimum readiness gradient along the ray (1/m): keeps onset extrapolation finite over flats and channels. */
export const READINESS_GRAD_MIN = 0.002;
/** Forward lean of the crest at full steepening, as a fraction of what makes the face above the hinge vertical. */
export const LEAN_MAX = 1;
/** Barrel radius at full curl as a fraction of the face height above the hinge (at hollowness 0 / 1). */
export const BARREL_R0 = 0.8;
export const BARREL_R1 = 1.0;
/** Lip thickness where it leaves the top of the wave, as a fraction of the face height above the hinge. */
export const LIP_THICKNESS = 0.28;
/** Peakedness floor: below this the profile is a plain cosine to numerical precision. */
export const KAPPA_MIN = 0.05;
/** Rendering LOD: the mesh caps peakedness so a crest stays ≥ ~2 grid cells wide (see peakLodCap). */
export const PEAK_LOD = 0.19;

/** Largest peakedness a mesh with this vertex spacing can show without aliasing (rendering only; sampleWave never caps). */
export function peakLodCap(lambda: number, spacing: number): number {
  const r = (PEAK_LOD * lambda) / Math.max(spacing, 1e-6);
  return Math.max(KAPPA_MIN, r * r);
}

/** Crests the GPU holds break state for. */
export const MAX_CRESTS = 48;
/** Age of a crest that is not breaking anywhere near. */
export const NO_BREAK_AGE = -1e6;

/** Snapshot of the tunables, read once per sample (avoid property lookups in hot loops). */
export interface BreakConsts {
  peelSpeed: number;
  hollowness: number;
  lnSection: number;
  boreIndex: number;
  steepenTime: number;
  pitchTime: number;
  tubeTime: number;
  collapseTime: number;
  foamLife: number;
  foamTrail: number;
  crestFoam: number;
  peakScale: number;
  peakMax: number;
}

export function readBreakConsts(out: BreakConsts): BreakConsts {
  const c = breakingConfig.values;
  out.peelSpeed = c.peelSpeed;
  out.hollowness = c.hollowness;
  out.lnSection = Math.log(c.sectionRatio);
  out.boreIndex = c.boreIndex;
  out.steepenTime = c.steepenTime;
  out.pitchTime = c.pitchTime;
  out.tubeTime = c.tubeTime;
  out.collapseTime = c.collapseTime;
  out.foamLife = c.foamLife;
  out.foamTrail = c.foamTrail;
  out.crestFoam = c.crestFoam;
  out.peakScale = c.peakScale;
  out.peakMax = c.peakMax;
  return out;
}

export function makeBreakConsts(): BreakConsts {
  return readBreakConsts({} as BreakConsts);
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
}

/** e^{−κ}·I0(κ): mean of exp(κ(cos ψ − 1)) over a period (Abramowitz & Stegun 9.8.1/9.8.2). */
export function meanPeak(kappa: number): number {
  if (kappa < 3.75) {
    const y = (kappa / 3.75) * (kappa / 3.75);
    const i0 = 1 + y * (3.5156229 + y * (3.0899424 + y * (1.2067492 + y * (0.2659732 + y * (0.0360768 + y * 0.0045813)))));
    return Math.exp(-kappa) * i0;
  }
  const u = 3.75 / kappa;
  const p =
    0.39894228 +
    u * (0.01328592 + u * (0.00225319 + u * (-0.00157565 + u * (0.00916281 + u * (-0.02057706 + u * (0.02635537 + u * (-0.01647633 + u * 0.00392377)))))));
  return p / Math.sqrt(kappa);
}

/** Crest peakedness κ from the Ursell number H·λ²/h³ (shallow-water waves are peaked with flat troughs). */
export function peakedness(a: number, kLen: number, depth: number, B: BreakConsts): number {
  const lambda = (2 * Math.PI) / kLen;
  const h = Math.max(depth, 0.3);
  const ursell = (2 * a * lambda * lambda) / (h * h * h);
  return Math.min(Math.max(B.peakScale * ursell, KAPPA_MIN), Math.max(B.peakMax, KAPPA_MIN));
}

/**
 * Age (s) of the crest whose phase offset from this point is psi (rad; crest
 * arrives here in psi/ω seconds), from local fields. tpkRel = takeoff break
 * time − t; lnA = ln(crest deep-water amplitude); lnGamma = ln(breaker index).
 */
export function crestAge(
  psi: number,
  omega: number,
  kLen: number,
  l: number,
  gradL: number,
  s: number,
  tpkRel: number,
  lnA: number,
  lnGamma: number,
  B: BreakConsts,
): number {
  const tc = psi / omega;
  const cG = (omega / kLen) * Math.max(gradL, READINESS_GRAD_MIN);
  const tNat = tc - (lnA + l - lnGamma) / cG;
  const tSec = tNat + B.lnSection / cG;
  const tPeel = tpkRel + Math.abs(s) / B.peelSpeed;
  return -Math.min(Math.max(tPeel, tNat), tSec);
}

/** Continuous phase number 0…4 for a crest age (spec §4.3). */
export function phaseOfAge(age: number, B: BreakConsts): number {
  const pt = B.pitchTime;
  const tt = B.tubeTime;
  const ct = B.collapseTime;
  if (age < -B.steepenTime) return 0;
  if (age < 0) return 1 + age / B.steepenTime;
  if (age < pt) return 1 + age / pt;
  if (age < pt + tt) return 2 + (age - pt) / tt;
  if (age < pt + tt + ct) return 3 + (age - pt - tt) / ct;
  return 4;
}

export interface ProfileOut {
  /** Horizontal displacement along the wave direction (m) and height above sea level (m). */
  x: number;
  y: number;
  /** Surface water velocity along the wave direction and vertical (m/s). */
  flowH: number;
  flowY: number;
  foam: number;
  /** How far round the lip this point has been thrown, 0…1. */
  bend: number;
  /** Lip tip relative to this rest point (along-wave, height); valid when hasLip. */
  tipU: number;
  tipY: number;
  hasLip: boolean;
}

export function makeProfileOut(): ProfileOut {
  return { x: 0, y: 0, flowH: 0, flowY: 0, foam: 0, bend: 0, tipU: 0, tipY: 0, hasLip: false };
}

/**
 * Foam on one crest's cross-section. MUST match the foam lines in `waveCrestProfile` (shader).
 * Whitewater: after the lip lands, full on the bore's crest, decaying over foamLife; the bore's
 * face in front stays white (0.4 + 0.6·G, unchanged from 1b: riding.ts counts it as wave), behind
 * it leaves a trail (foamTrail). Crest foam: the
 * very top feathers just before it throws, and the leading edge of a thrown lip (bend → 1) goes
 * white; the rest of the lip stays clear water.
 */
export function profileFoam(psi: number, age: number, G: number, col: number, bend: number, B: BreakConsts): number {
  const land = B.pitchTime + B.tubeTime;
  const white = age > land ? Math.exp(-(age - land) / B.foamLife) : 0;
  const shape = psi >= 0 ? 0.4 + 0.6 * G : B.foamTrail + (1 - B.foamTrail) * G;
  const g4 = G * G * G * G;
  const feather = smoothstep(-0.3 * B.steepenTime, 0, age) * (1 - smoothstep(0, 0.5 * B.pitchTime, age)) * g4 * g4;
  const tip = smoothstep(0.92, 1, bend) * (1 - col);
  return Math.max(white * shape, B.crestFoam * Math.max(feather, tip));
}

/** Hinge frame for the lip bend (scratch, reused). */
const hinge = { u: 0, y: 0, tx: 0, ty: 0, fx: 0, fy: 0, kb: 0, stretch: 1, nMin: 0 };
const bent = { u: 0, y: 0, a: 0 };

/**
 * Bend a point given in hinge-frame coordinates (d up the face from the hinge,
 * n behind the face) onto the lip arc: arc length d·stretch along a circle of
 * curvature kb, at radius offset n. Result in `bent` (a = bend angle).
 */
function bendFrame(d: number, n0: number): void {
  const h = hinge;
  const n = Math.max(n0, h.nMin);
  const ds = d * h.stretch;
  const al = h.kb * ds;
  let s1: number;
  let c1: number;
  if (al < 1e-5) {
    s1 = ds;
    c1 = 0.5 * al * ds;
  } else {
    const sh = Math.sin(0.5 * al);
    s1 = (ds * Math.sin(al)) / al;
    c1 = (ds * 2 * sh * sh) / al;
  }
  const ca = Math.cos(al);
  const sa = Math.sin(al);
  bent.u = h.u + h.fx * (c1 - n * ca) + h.tx * (s1 + n * sa);
  bent.y = h.y + h.fy * (c1 - n * ca) + h.ty * (s1 + n * sa);
  bent.a = al;
}

/**
 * Cross-section of one crest at phase offset psi from it (rad, + = shoreward
 * of the crest, i.e. on its face). a = unbroken amplitude, q = Gerstner
 * steepness, kappa = peakedness. MUST match `crestProfile` in the shader.
 */
export function crestProfile(
  psi: number,
  a: number,
  q: number,
  kappa: number,
  kLen: number,
  omega: number,
  depth: number,
  age: number,
  B: BreakConsts,
  out: ProfileOut,
): ProfileOut {
  const pt = B.pitchTime;
  const tt = B.tubeTime;
  const hol = B.hollowness;
  const col = smoothstep(pt + tt, pt + tt + B.collapseTime, age);
  const amp = a + (Math.min(a, 0.5 * B.boreIndex * Math.max(depth, 0)) - a) * col;
  const steep = smoothstep(-B.steepenTime, 0, age);

  const e2 = Math.exp(-2 * kappa);
  const inv = 1 / (1 - e2);
  const mE = meanPeak(kappa);
  // Hinge on the face where the profile is at fraction hf of its height; the lip is bent about it.
  const hf = 0.5 - 0.35 * hol;
  const ch = Math.min(Math.max(1 + Math.log(hf * (1 - e2) + e2) / kappa, -1), 1);
  const shh = Math.sqrt(Math.max(1 - ch * ch, 0));
  const psiH = Math.acos(ch);
  // Lean (m): shifts the crest forward; at 1 the face above the hinge stands vertical.
  const lean = (steep * LEAN_MAX * (0.6 + 0.5 * hol + (0.5 - 0.6 - 0.5 * hol) * col) * psiH) / (kLen * (1 - hf));

  const cs = Math.cos(psi);
  const sn = Math.sin(psi);
  const E = Math.exp(kappa * (cs - 1));
  const G = (E - e2) * inv;
  const x = -q * amp * sn + lean * G;
  const y = 2 * amp * (E - mE) * inv;
  out.x = x;
  out.y = y;
  out.bend = 0;
  out.hasLip = false;
  out.tipU = 0;
  out.tipY = 0;

  const c = omega / kLen;
  out.flowH = (omega * y) / Math.tanh(Math.max(kLen * Math.max(depth, 0.05), 1e-3)) + c * col * G;
  out.flowY = 2 * amp * kappa * sn * E * inv * omega;
  out.foam = profileFoam(psi, age, G, col, 0, B);

  // The lip throws over pitch + tube; on collapse it lands and the wave shrinks into a bore (whitewater covers this in 1c).
  const curl = smoothstep(0, pt + tt, age) * (1 - col);
  if (curl <= 0 || amp < 1e-3) return out;

  const eh = Math.exp(kappa * (ch - 1));
  const gh = (eh - e2) * inv;
  const dG = -kappa * shh * eh * inv;
  const h = hinge;
  h.u = psiH / kLen - q * amp * shh + lean * gh;
  h.y = 2 * amp * (eh - mE) * inv;
  const du = 1 / kLen - q * amp * ch + lean * dG;
  const dy = 2 * amp * dG;
  const len = Math.hypot(du, dy) || 1;
  h.tx = -du / len;
  h.ty = -dy / len;
  h.fx = h.ty;
  h.fy = -h.tx;
  // Lip: the face above the hinge is thrown onto a circle of radius r (top ≈ crest height), sweeping
  // thetaMax at full curl; it stretches to the arc length that takes (thin lip, like real water).
  const yCrest = 2 * amp * (1 - mE) * inv;
  const above = Math.max(yCrest - h.y, 1e-3);
  const cu = lean - h.u;
  const cy = yCrest - h.y;
  const dC = Math.max(cu * h.tx + cy * h.ty, 1e-3); // crest's distance up the face
  const nC = -(cu * h.fx + cy * h.fy); // crest's offset behind the hinge tangent (< 0 when leaning over)
  const r = ((BARREL_R0 + (BARREL_R1 - BARREL_R0) * hol) * above) / (1 + Math.max(h.fy, 0));
  const thetaMax = Math.PI * (0.55 + 0.6 * hol);
  h.stretch = 1 + (Math.max((thetaMax * r) / dC, 1) - 1) * curl * curl * (1 - col);
  h.kb = (curl * thetaMax) / (dC * h.stretch);
  h.nMin = -0.6 * r;

  // 0 → 1 as the lip forms: the face and the back of the crest are re-shaped into the lip.
  const morph = smoothstep(0, 0.25, curl) * (1 - col);
  const u0 = psi / kLen;
  const pu = u0 + x;
  const ru = pu - h.u;
  const ry = y - h.y;
  const d = ru * h.tx + ry * h.ty;
  if (psi >= 0) {
    // Face: above the hinge it becomes the underside of the lip (the barrel's ceiling).
    if (d > 0) {
      // As the lip forms, the face straightens onto the arc itself (offset → 0): a clean barrel ceiling.
      bendFrame(d, -(ru * h.fx + ry * h.fy) * (1 - morph));
      out.x = bent.u - u0;
      out.y = bent.y;
      out.bend = Math.min(bent.a / thetaMax, 1);
    }
  } else {
    // Back of the crest: becomes the lip's outer skin, from the top of the arc out to the tip,
    // thinning to nothing at the tip. Further back it ramps down into the unbroken back.
    const psiC = Math.acos(Math.max(1 + Math.log(0.5) / kappa, -1));
    const rw = smoothstep(-2 * psiC, -psiC, psi) * morph;
    if (rw > 0) {
      const sig = Math.min(Math.max(1 + psi / psiC, 0), 1);
      const aTip = h.kb * h.stretch * dC;
      const dTop = h.kb > 0 ? Math.min((0.5 * Math.min(Math.PI, aTip)) / (h.kb * h.stretch), dC) : dC;
      const thick = LIP_THICKNESS * above * Math.pow(1 - sig, 0.6);
      bendFrame(dTop + (dC - dTop) * sig, thick);
      out.x += (bent.u - u0 - out.x) * rw;
      out.y += (bent.y - out.y) * rw;
      out.bend = Math.min(bent.a / thetaMax, 1) * rw;
    }
  }
  out.flowH += c * out.bend;
  out.foam = profileFoam(psi, age, G, col, out.bend, B);

  // Lip tip: the bent crest point.
  bendFrame(dC, nC * (1 - morph));
  out.tipU = bent.u - u0;
  out.tipY = bent.y;
  out.hasLip = true;
  return out;
}
