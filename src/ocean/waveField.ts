import { Vector3 } from 'three';
import { oceanConfig, onConfigChange, pointBreakConfig, swellConfig } from '../config';
import {
  NO_BREAK_AGE,
  crestAge,
  crestProfile,
  makeBreakConsts,
  makeProfileOut,
  peakedness,
  phaseOfAge,
  readBreakConsts,
  smoothstep,
  type BreakConsts,
  type ProfileOut,
} from './breaking';
import { pointBreakTerrainY } from '../world/breaks/pointBreak';
import { BREAK_MAX_DEPTH, NearshoreField, makeFieldSample, type FieldSample } from './nearshoreField';
import { SwellSchedule, type SwellParams } from './swell';
import { buildChop, type ChopComponent } from './chop';

/**
 * THE SINGLE SOURCE OF WAVE TRUTH (spec §4.4, CLAUDE.md).
 *
 * Physics, AI, audio and spray call `sampleWave()`; the far-field mesh runs
 * the same math in GLSL (`shaders/waveSurface.glsl.ts`) on the same field data.
 * Any change to the surface math must be made in both places; the
 * "mesh vs sampleWave" check in the debug panel catches drift.
 *
 * Swell (refracted, shoaling, peaked in shallow water) + sets + wind chop,
 * and the parametric breaking wave (breaking.ts). Where a lip overhangs,
 * one (x, z) has several surfaces; queries then solve the vertical column
 * in wave space (see `column`). `sampleWave` returns the lowest surface,
 * `sampleWavePoint` answers the full 3D question.
 */

export interface WaveSample {
  /** Water surface height (m, world y). */
  height: number;
  normal: Vector3;
  /** Water particle velocity at the surface (m/s). */
  flowVelocity: Vector3;
  /** 0 swell → 1 steepening → 2 pitching → 3 barrel → 4 broken (spec §4.3). */
  phase: number;
  isInsideTube: boolean;
  foamAmount: number;
  /** Distance to the nearest lip (m); Infinity when no wave is breaking. */
  distanceToLip: number;
  /** Still-water depth below this point (m). Negative on land. */
  depth: number;
  /** Distance along the crest from the takeoff (m). */
  s: number;
  /** Local direction the swell travels (unit, horizontal; y = 0). */
  waveDirection: Vector3;
  /** Local crest (phase) speed of the swell (m/s). */
  waveSpeed: number;
  /** Which upward-facing surface this is: 0 = the lowest (face / floor), 1 = the top of a lip above it. */
  layer: number;
}

export function makeWaveSample(): WaveSample {
  return {
    height: 0,
    normal: new Vector3(0, 1, 0),
    flowVelocity: new Vector3(),
    phase: 0,
    isInsideTube: false,
    foamAmount: 0,
    distanceToLip: Infinity,
    depth: 0,
    s: 0,
    waveDirection: new Vector3(0, 0, 1),
    waveSpeed: 0,
    layer: 0,
  };
}

/** Full 3D query result (spec §4.4). */
export interface WavePointSample {
  isInsideWater: boolean;
  /** In air, under a lip (water above, water below). */
  isInsideTube: boolean;
  nearestSurfacePoint: Vector3;
  /** Normal of the surface at nearestSurfacePoint (points out of the water). */
  normal: Vector3;
  /** Distance to the nearest surface; negative inside water. */
  signedDistance: number;
  flowVelocity: Vector3;
  phase: number;
  foamAmount: number;
  distanceToLip: number;
  /** Wave space: distance along the crest from the takeoff (m). */
  s: number;
  /** Wave space: arc length along the cross-section from the crest to nearestSurfacePoint (m, + toward shore). */
  u: number;
}

export function makeWavePointSample(): WavePointSample {
  return {
    isInsideWater: false,
    isInsideTube: false,
    nearestSurfacePoint: new Vector3(),
    normal: new Vector3(0, 1, 0),
    signedDistance: 0,
    flowVelocity: new Vector3(),
    phase: 0,
    foamAmount: 0,
    distanceToLip: Infinity,
    s: 0,
    u: 0,
  };
}

/** Displacement + height of the parametric surface at one rest (parameter) point. */
export interface SurfacePoint {
  dx: number;
  dz: number;
  y: number;
  depth: number;
  flowX: number;
  flowY: number;
  flowZ: number;
  /** Any crest affecting this point is at least steepening: the surface may overhang nearby. */
  breaking: boolean;
  /** Crest peakedness used here (for the mesh check's LOD criterion). */
  kappa: number;
  /** Dominant crest's phase offset from this point (rad) and its break state. */
  psi: number;
  kLen: number;
  khx: number;
  khz: number;
  phase: number;
  foam: number;
  hasLip: boolean;
  tipU: number;
  tipY: number;
  s: number;
}

export const makeSurfacePoint = (): SurfacePoint => ({
  dx: 0,
  dz: 0,
  y: 0,
  depth: 0,
  flowX: 0,
  flowY: 0,
  flowZ: 0,
  breaking: false,
  kappa: 0,
  psi: 0,
  kLen: 1,
  khx: 0,
  khz: 1,
  phase: 0,
  foam: 0,
  hasLip: false,
  tipU: 0,
  tipY: 0,
  s: 0,
});

/** One sample of the vertical-plane scan used by `column`. */
interface ScanPoint {
  /** Rest point, and its offset along the scan line (m). */
  px: number;
  pz: number;
  d: number;
  /** Cumulative arc length of the displaced polyline from the first sample (m). */
  arc: number;
  /** Displaced position: along-wave offset from the query, and height. */
  u: number;
  y: number;
}

const TWO_PI = Math.PI * 2;
/** Fixed-point iterations to invert the horizontal displacement where it is single-valued. */
const INVERT_ITERATIONS = 5;
/** Finite-difference step for normals (m). */
const NORMAL_EPS = 0.1;
/** Keeps Gerstner crests from looping: Q·k·a ≤ this. */
export const MAX_QKA = 0.9;
/** Soft cap sharpness: higher = closer to a hard min(a, cap). */
export const CAP_SHARPNESS = 8;
/** Depth over which chop fades to nothing at the shoreline (m). */
export const CHOP_FADE_DEPTH = 0.5;
/** Rest-space samples across a breaking wave when solving a vertical column. */
const COLUMN_STEPS = 160;
const COLUMN_BISECT = 10;
const MAX_ROOTS = 8;
/** Column scan lateral solve: stop when the sample's water lands within this many metres of the line. */
const COLUMN_LAT_TOL = 0.02;
const COLUMN_LAT_ITERS = 3;
/** Ternary-search steps for a lip tip that grazes the column between two scan samples. */
const COLUMN_EXTREMUM_ITERS = 14;

const REBUILD_DELAY_MS = 250;

interface CrestInfo {
  /** Break time at the takeoff (s, absolute sim time). */
  tpk: number;
  /** ln(deep-water amplitude of this crest). */
  lnA: number;
}

export class WaveModel {
  field!: NearshoreField;
  schedule!: SwellSchedule;
  chop: ChopComponent[] = [];
  omega = 1;
  dirX = 0;
  dirZ = 1;
  /** Increments whenever the field grids change (GPU re-upload). */
  fieldVersion = 0;
  /** Snapshot of the breaking tunables, refreshed at each public query. */
  readonly B: BreakConsts = makeBreakConsts();

  private readonly f = makeFieldSample();
  private readonly fPeak = makeFieldSample();
  private readonly s0 = makeSurfacePoint();
  private readonly s1 = makeSurfacePoint();
  private readonly s2 = makeSurfacePoint();
  private readonly sc = makeSurfacePoint();
  private readonly pA = makeProfileOut();
  private readonly pB = makeProfileOut();
  private readonly crests = new Map<number, CrestInfo>();
  private readonly scan: ScanPoint[] = Array.from({ length: COLUMN_STEPS + 1 }, () => ({ px: 0, pz: 0, d: 0, arc: 0, u: 0, y: 0 }));
  private readonly roots: ScanPoint[] = Array.from({ length: MAX_ROOTS }, () => ({ px: 0, pz: 0, d: 0, arc: 0, u: 0, y: 0 }));
  private rootCount = 0;
  private rebuildTimer: number | undefined;

  constructor() {
    this.rebuildField();
    this.rebuildChop();
    const schedule = (): void => {
      window.clearTimeout(this.rebuildTimer);
      this.rebuildTimer = window.setTimeout(() => this.rebuildField(), REBUILD_DELAY_MS);
    };
    onConfigChange(pointBreakConfig, schedule);
    onConfigChange(swellConfig, (key) => {
      if (key === 'periodS' || key === 'angleDeg') schedule();
      else this.rebuildSchedule();
    });
    onConfigChange(oceanConfig, (key) => {
      if (key === 'seaLevel' || key === 'wrapLoss' || key === 'phaseSmoothing') schedule();
      else if (key === 'breakerIndex') this.calibrate();
      else if (key.startsWith('chop')) this.rebuildChop();
    });
  }

  /** Re-solve refraction (slow: ~0.1–0.5 s). */
  rebuildField(): void {
    const b = pointBreakConfig.values;
    const sw = swellConfig.values;
    const ang = (sw.angleDeg * Math.PI) / 180;
    this.dirX = -Math.sin(ang);
    this.dirZ = Math.cos(ang);
    this.omega = (2 * Math.PI) / sw.periodS;
    this.field = new NearshoreField({
      minX: b.domainMinX,
      maxX: b.domainMaxX,
      minZ: b.domainMinZ,
      maxZ: b.domainMaxZ,
      cell: b.fieldCell,
      periodS: sw.periodS,
      dirX: this.dirX,
      dirZ: this.dirZ,
      seaLevel: oceanConfig.values.seaLevel,
      wrapLoss: oceanConfig.values.wrapLoss,
      smoothingPasses: oceanConfig.values.phaseSmoothing,
      lineupX: b.tipX,
      terrainY: pointBreakTerrainY,
    });
    this.field.sample(this.field.peakX, this.field.peakZ, this.fPeak);
    this.fieldVersion++;
    this.rebuildSchedule();
  }

  rebuildSchedule(): void {
    const v = swellConfig.values;
    const params: SwellParams = {
      periodS: v.periodS,
      minFaceFt: v.minFaceFt,
      maxFaceFt: Math.max(v.minFaceFt, v.maxFaceFt),
      storm: v.condition === 'storm',
      wavesPerSetMin: v.wavesPerSetMin,
      wavesPerSetMax: v.wavesPerSetMax,
      lullMinS: v.lullMinS,
      lullMaxS: v.lullMaxS,
      cleanupChance: v.cleanupChance,
      cleanupMultiplier: v.cleanupMultiplier,
      lullWaveFraction: v.lullWaveFraction,
      setShape: v.setShape,
      seed: v.seed,
    };
    this.schedule = new SwellSchedule(params);
    this.calibrate();
  }

  private calibrate(): void {
    this.schedule.calibrate(this.field.peakKr, oceanConfig.values.breakerIndex);
    this.crests.clear();
  }

  private rebuildChop(): void {
    const c = oceanConfig.values;
    this.chop = buildChop({
      height: c.chopHeight,
      directionDeg: c.chopDirectionDeg,
      spread: c.chopSpread,
      steepness: c.chopSteepness,
      seed: c.chopSeed,
    });
  }

  /**
   * Break data of crest n (absolute index: crest n is where φ − ωt = 2πn).
   * A pure function of n, cached. The GPU receives the same numbers (oceanSurface).
   */
  crest(n: number): CrestInfo {
    let c = this.crests.get(n);
    if (c) return c;
    const f0 = this.fPeak;
    const kLen = Math.hypot(f0.kx, f0.kz) || 1e-6;
    const tc0 = (f0.phi - TWO_PI * n) / this.omega;
    const lnA = Math.log(Math.max(this.schedule.envelope(tc0 - f0.tau), 1e-6));
    const gradL = (f0.lx * f0.kx + f0.lz * f0.kz) / kLen;
    const age = crestAge(0, this.omega, kLen, f0.l, gradL, 0, -Infinity, lnA, Math.log(oceanConfig.values.breakerIndex), this.B);
    // With tPeel = −∞ the clamp returns tNat: the natural break time at the takeoff (relative to tc0).
    c = { tpk: tc0 - age, lnA };
    if (this.crests.size > 4096) this.crests.clear();
    this.crests.set(n, c);
    return c;
  }

  /** Crests that can be breaking anywhere at time t: [lo, hi] (absolute indices). */
  crestRange(t: number): [number, number] {
    const f = this.field;
    return [Math.floor((f.breakPhiMin - this.omega * t) / TWO_PI) - 1, Math.floor((f.breakPhiMax - this.omega * t) / TWO_PI) + 1];
  }

  private crestAgeAt(n: number, psi: number, f: FieldSample, kLen: number, t: number, lo: number, hi: number): number {
    if (n < lo || n > hi || f.depth >= BREAK_MAX_DEPTH) return NO_BREAK_AGE;
    const c = this.crest(n);
    const gradL = (f.lx * f.kx + f.lz * f.kz) / kLen;
    return crestAge(psi, this.omega, kLen, f.l, gradL, f.s, c.tpk - t, c.lnA, Math.log(oceanConfig.values.breakerIndex), this.B);
  }

  /**
   * Surface at rest (parameter) point (px, pz): the water that rests there is
   * displaced to (px + dx, y, pz + dz).
   * MUST match `waveSurface()` in shaders/waveSurface.glsl.ts.
   */
  surfaceAt(px: number, pz: number, t: number, out: SurfacePoint): SurfacePoint {
    const f: FieldSample = this.field.sample(px, pz, this.f);
    const o = oceanConfig.values;
    const B = this.B;
    out.depth = f.depth;
    out.s = f.s;

    // --- swell amplitude, soft-capped. Unbroken crests may stand up to sectionRatio over the
    // breaking limit γh while they wait for the peel; past that they section (breaking.ts). ---
    const aRaw = this.schedule.envelope(t - f.tau) * f.k;
    const cap = 0.5 * o.breakerIndex * Math.exp(B.lnSection) * f.depth;
    let a = 0;
    if (cap > 1e-4) {
      const r = Math.min(aRaw / cap, 100);
      a = (cap * r) / Math.pow(1 + Math.pow(r, CAP_SHARPNESS), 1 / CAP_SHARPNESS);
    }
    const kLen = Math.hypot(f.kx, f.kz) || 1e-6;
    const khx = f.kx / kLen;
    const khz = f.kz / kLen;
    out.kLen = kLen;
    out.khx = khx;
    out.khz = khz;
    const theta = f.phi - this.omega * t;
    const q = a > 0 ? Math.min(o.swellSteepness, MAX_QKA / (kLen * a)) : 0;
    const kappa = peakedness(a, kLen, f.depth, B);
    out.kappa = kappa;

    // --- cross-section: the two crests either side of this point, blended across the trough ---
    const n0 = Math.floor(theta / TWO_PI);
    const fr = theta / TWO_PI - n0;
    const psi0 = TWO_PI * fr;
    const [lo, hi] = this.crestRange(t);
    const age0 = this.crestAgeAt(n0, psi0, f, kLen, t, lo, hi);
    const age1 = this.crestAgeAt(n0 + 1, psi0 - TWO_PI, f, kLen, t, lo, hi);
    out.breaking = age0 > -B.steepenTime || age1 > -B.steepenTime;
    const P0 = crestProfile(psi0, a, q, kappa, kLen, this.omega, f.depth, age0, B, this.pA);
    let X = P0.x;
    let Y = P0.y;
    let flowH = P0.flowH;
    let flowY = P0.flowY;
    let foam = P0.foam;
    let dom: ProfileOut = P0;
    out.psi = psi0;
    out.phase = phaseOfAge(age0, B);
    if (out.breaking) {
      const P1 = crestProfile(psi0 - TWO_PI, a, q, kappa, kLen, this.omega, f.depth, age1, B, this.pB);
      const w = smoothstep(0.4, 0.6, fr);
      X += (P1.x - X) * w;
      Y += (P1.y - Y) * w;
      flowH += (P1.flowH - flowH) * w;
      flowY += (P1.flowY - flowY) * w;
      foam += (P1.foam - foam) * w;
      if (w > 0.5) {
        dom = P1;
        out.psi = psi0 - TWO_PI;
        out.phase = phaseOfAge(age1, B);
      }
    }
    out.dx = khx * X;
    out.dz = khz * X;
    out.y = Y;
    out.flowX = khx * flowH;
    out.flowZ = khz * flowH;
    out.flowY = flowY;
    out.foam = foam;
    out.hasLip = dom.hasLip;
    out.tipU = dom.tipU;
    out.tipY = dom.tipY + o.seaLevel;

    // --- wind chop ---
    const fade = Math.min(Math.max(f.depth / CHOP_FADE_DEPTH, 0), 1);
    for (const c of this.chop) {
      const aj = c.amp * fade;
      const th = c.k * (c.dirX * px + c.dirZ * pz) - c.omega * t;
      const qj = aj > 0 ? Math.min(c.steepness, MAX_QKA / (c.k * aj)) : 0;
      const sj = Math.sin(th);
      const cj = Math.cos(th);
      out.dx -= c.dirX * qj * aj * sj;
      out.dz -= c.dirZ * qj * aj * sj;
      out.y += aj * cj;
      out.flowX += c.dirX * aj * c.omega * cj;
      out.flowZ += c.dirZ * aj * c.omega * cj;
      out.flowY += aj * c.omega * sj;
    }
    out.y += o.seaLevel;
    return out;
  }

  /** Rest point whose water sits at (x, z), by fixed-point iteration (valid where the surface is single-valued). */
  private invert(x: number, z: number, t: number, s: SurfacePoint): SurfacePoint {
    let px = x;
    let pz = z;
    for (let i = 0; i < INVERT_ITERATIONS; i++) {
      this.surfaceAt(px, pz, t, s);
      px = x - s.dx;
      pz = z - s.dz;
    }
    this.restX = px;
    this.restZ = pz;
    return this.surfaceAt(px, pz, t, s);
  }
  private restX = 0;
  private restZ = 0;

  /** Along-line offset u of the water from rest point (px, pz), relative to the line through (x, z). */
  private uAt(px: number, pz: number, x: number, z: number, t: number, khx: number, khz: number): number {
    const s = this.surfaceAt(px, pz, t, this.sc);
    return (px + s.dx - x) * khx + (pz + s.dz - z) * khz;
  }

  /** Bisect the crossing of u = 0 between rest points a and b (u(a) ≤ 0 iff aNeg) and store it as a root. */
  private addRoot(ax: number, az: number, bx: number, bz: number, aNeg: boolean, x: number, z: number, t: number, khx: number, khz: number, count: number): number {
    if (count >= MAX_ROOTS) return count;
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < COLUMN_BISECT; k++) {
      const m = 0.5 * (lo + hi);
      if (this.uAt(ax + (bx - ax) * m, az + (bz - az) * m, x, z, t, khx, khz) <= 0 === aNeg) lo = m;
      else hi = m;
    }
    const m = 0.5 * (lo + hi);
    const r = this.roots[count]!;
    r.px = ax + (bx - ax) * m;
    r.pz = az + (bz - az) * m;
    const s = this.surfaceAt(r.px, r.pz, t, this.sc);
    r.u = (r.px + s.dx - x) * khx + (r.pz + s.dz - z) * khz;
    r.y = s.y;
    return count + 1;
  }

  /**
   * All surfaces crossing the vertical line at (x, z), for where a lip may
   * overhang. Scans rest points along the wave direction through (x, z),
   * finds every place the displaced surface crosses the line and refines it
   * by bisection. Fills this.scan (the cross-section polyline) and this.roots
   * (sorted bottom to top). Returns the root count (odd unless the scan
   * window clipped a lip).
   */
  private column(x: number, z: number, t: number): number {
    const f = this.field.sample(x, z, this.f);
    const kLen = Math.hypot(f.kx, f.kz) || 1e-6;
    const khx = f.kx / kLen;
    const khz = f.kz / kLen;
    const ex = -khz;
    const ez = khx;
    const amp = Math.max(0.5 * oceanConfig.values.breakerIndex * Math.exp(this.B.lnSection) * Math.max(f.depth, 0), 0.3);
    // Window must cover every rest point whose water can land on this line: Gerstner + lean (≲ λ/4) + the thrown lip.
    const D = 3 + 4 * amp + (0.25 * TWO_PI) / kLen;
    const s = this.sc;
    let lat = 0;
    let count = 0;
    for (let i = 0; i <= COLUMN_STEPS; i++) {
      const d = -D + (2 * D * i) / COLUMN_STEPS;
      // Per-sample lateral solve (fixed point, warm-started from the last sample): the lip
      // moves sideways fast, so one correction carried over from the previous step lags and
      // the scan line slides past a thin lip instead of through it.
      let px = 0;
      let pz = 0;
      let wx = 0;
      let wz = 0;
      for (let it = 0; ; it++) {
        px = x + khx * d + ex * lat;
        pz = z + khz * d + ez * lat;
        this.surfaceAt(px, pz, t, s);
        wx = px + s.dx - x;
        wz = pz + s.dz - z;
        const wl = wx * ex + wz * ez;
        if (Math.abs(wl) < COLUMN_LAT_TOL || it === COLUMN_LAT_ITERS) break;
        lat -= wl;
      }
      const sp = this.scan[i]!;
      sp.px = px;
      sp.pz = pz;
      sp.d = d;
      sp.u = wx * khx + wz * khz;
      sp.y = s.y;
      sp.arc = 0;
      if (i > 0) {
        const prev = this.scan[i - 1]!;
        sp.arc = prev.arc + Math.hypot(sp.u - prev.u, sp.y - prev.y);
        if (prev.u <= 0 !== sp.u <= 0) {
          count = this.addRoot(prev.px, prev.pz, sp.px, sp.pz, prev.u <= 0, x, z, t, khx, khz, count);
        } else if (i > 1) {
          // A lip tip that only grazes the line crosses and comes back between two samples,
          // leaving no sign change. Catch it at a local extremum of u near zero.
          const pp = this.scan[i - 2]!;
          const isExt = (prev.u - pp.u) * (sp.u - prev.u) < 0 && (pp.u <= 0) === (prev.u <= 0);
          if (isExt && Math.abs(prev.u) < Math.max(Math.abs(prev.u - pp.u), Math.abs(sp.u - prev.u))) {
            const seekMax = prev.u <= 0;
            let lo = 0;
            let hi = 1;
            for (let k = 0; k < COLUMN_EXTREMUM_ITERS; k++) {
              const m1 = lo + (hi - lo) / 3;
              const m2 = hi - (hi - lo) / 3;
              const u1 = this.uAt(pp.px + (sp.px - pp.px) * m1, pp.pz + (sp.pz - pp.pz) * m1, x, z, t, khx, khz);
              const u2 = this.uAt(pp.px + (sp.px - pp.px) * m2, pp.pz + (sp.pz - pp.pz) * m2, x, z, t, khx, khz);
              if (u1 < u2 === seekMax) lo = m1;
              else hi = m2;
            }
            const m = 0.5 * (lo + hi);
            const ex2 = pp.px + (sp.px - pp.px) * m;
            const ez2 = pp.pz + (sp.pz - pp.pz) * m;
            if (this.uAt(ex2, ez2, x, z, t, khx, khz) <= 0 !== seekMax) {
              const neg = pp.u <= 0;
              count = this.addRoot(pp.px, pp.pz, ex2, ez2, neg, x, z, t, khx, khz, count);
              count = this.addRoot(ex2, ez2, sp.px, sp.pz, !neg, x, z, t, khx, khz, count);
            }
          }
        }
      }
    }
    // Sort roots bottom to top (insertion sort; count ≤ MAX_ROOTS).
    for (let i = 1; i < count; i++) {
      const r = this.roots[i]!;
      let j = i - 1;
      while (j >= 0 && this.roots[j]!.y > r.y) {
        this.roots[j + 1] = this.roots[j]!;
        j--;
      }
      this.roots[j + 1] = r;
    }
    this.rootCount = count;
    return count;
  }

  /** Normal at a rest point by finite differences of the parametric surface (s must hold surfaceAt(px, pz)). */
  private normalAt(px: number, pz: number, t: number, s: SurfacePoint, out: Vector3): void {
    const sx = this.surfaceAt(px + NORMAL_EPS, pz, t, this.s1);
    const sz = this.surfaceAt(px, pz + NORMAL_EPS, t, this.s2);
    // Tangents along +x and +z of the displaced surface; normal = tz × tx (points out of the water).
    const t1x = NORMAL_EPS + sx.dx - s.dx;
    const t1y = sx.y - s.y;
    const t1z = sx.dz - s.dz;
    const t2x = sz.dx - s.dx;
    const t2y = sz.y - s.y;
    const t2z = NORMAL_EPS + sz.dz - s.dz;
    out.set(t2y * t1z - t2z * t1y, t2z * t1x - t2x * t1z, t2x * t1y - t2y * t1x).normalize();
  }

  /** Distance from a world point to the lip tip of the crest at rest point (s holds surfaceAt there). */
  private lipDistance(px: number, pz: number, s: SurfacePoint, x: number, y: number, z: number): number {
    if (!s.hasLip) return Infinity;
    const tx = px + s.khx * s.tipU;
    const tz = pz + s.khz * s.tipU;
    return Math.hypot(x - tx, y - s.tipY, z - tz);
  }

  /** Heights of every surface crossing the vertical at (x, z), bottom to top (mesh check, debugging). */
  columnHeights(x: number, z: number, t: number, out: number[]): number[] {
    readBreakConsts(this.B);
    const s = this.invert(x, z, t, this.s0);
    out.length = 0;
    if (!s.breaking) {
      out.push(s.y);
      return out;
    }
    this.column(x, z, t);
    for (let i = 0; i < this.rootCount; i++) out.push(this.roots[i]!.y);
    if (out.length === 0) out.push(s.y);
    return out;
  }

  /** See the exported `sampleWave` / `sampleWaveNear`. */
  sample(x: number, z: number, t: number, out: WaveSample, yRef?: number): WaveSample {
    readBreakConsts(this.B);
    let s = this.invert(x, z, t, this.s0);
    let px = this.restX;
    let pz = this.restZ;
    let tube = false;
    out.layer = 0;
    if (s.breaking) {
      const n = this.column(x, z, t);
      if (n > 0) {
        // Upward-facing surfaces are the even roots (face, lip top, …); odd ones are lip undersides.
        let pick = 0;
        if (yRef !== undefined) {
          for (let i = 2; i < n; i += 2) if (Math.abs(this.roots[i]!.y - yRef) < Math.abs(this.roots[pick]!.y - yRef)) pick = i;
        }
        const r = this.roots[pick]!;
        px = r.px;
        pz = r.pz;
        tube = pick === 0 && n >= 3;
        out.layer = pick >> 1;
        s = this.surfaceAt(px, pz, t, this.s0);
      }
    }
    this.normalAt(px, pz, t, s, out.normal);
    out.height = s.y;
    out.flowVelocity.set(s.flowX, s.flowY, s.flowZ);
    out.phase = s.phase;
    out.isInsideTube = tube;
    out.foamAmount = Math.min(s.foam, 1);
    out.distanceToLip = this.lipDistance(px, pz, s, x, s.y, z);
    out.depth = s.depth;
    out.s = s.s;
    out.waveDirection.set(s.khx, 0, s.khz);
    out.waveSpeed = this.omega / s.kLen;
    return out;
  }

  /** See the exported `sampleWavePoint`. */
  samplePoint(x: number, y: number, z: number, t: number, out: WavePointSample): WavePointSample {
    readBreakConsts(this.B);
    let s = this.invert(x, z, t, this.s0);
    let px = this.restX;
    let pz = this.restZ;
    if (!s.breaking) {
      // Single-valued surface: plane approximation is exact to first order.
      this.normalAt(px, pz, t, s, out.normal);
      const dist = (y - s.y) * out.normal.y;
      out.isInsideWater = y < s.y;
      out.isInsideTube = false;
      out.signedDistance = dist;
      out.nearestSurfacePoint.set(x, y, z).addScaledVector(out.normal, -dist);
      out.u = s.psi / s.kLen;
    } else {
      const n = this.column(x, z, t);
      let above = 0;
      for (let i = 0; i < n; i++) if (this.roots[i]!.y > y) above++;
      out.isInsideWater = above % 2 === 1;
      out.isInsideTube = !out.isInsideWater && above >= 2;
      // Nearest point on the cross-section polyline (the vertical plane along the wave through x, z).
      let best = Infinity;
      let bi = 0;
      let bm = 0;
      for (let i = 0; i < COLUMN_STEPS; i++) {
        const a = this.scan[i]!;
        const b = this.scan[i + 1]!;
        const du = b.u - a.u;
        const dy = b.y - a.y;
        const l2 = du * du + dy * dy;
        const m = l2 > 1e-12 ? Math.min(Math.max((-a.u * du + (y - a.y) * dy) / l2, 0), 1) : 0;
        const eu = a.u + du * m;
        const ey = a.y + dy * m - y;
        const d2 = eu * eu + ey * ey;
        if (d2 < best) {
          best = d2;
          bi = i;
          bm = m;
        }
      }
      const a = this.scan[bi]!;
      const b = this.scan[bi + 1]!;
      px = a.px + (b.px - a.px) * bm;
      pz = a.pz + (b.pz - a.pz) * bm;
      s = this.surfaceAt(px, pz, t, this.s0);
      this.normalAt(px, pz, t, s, out.normal);
      out.nearestSurfacePoint.set(px + s.dx, s.y, pz + s.dz);
      const dist = Math.sqrt(best);
      out.signedDistance = out.isInsideWater ? -dist : dist;
      // u: arc length along the scanned profile from this crest's crest point (rest offset psi/k behind).
      const restD = a.d + (b.d - a.d) * bm;
      out.u = this.arcBetween(restD - s.psi / s.kLen, restD);
    }
    out.flowVelocity.set(s.flowX, s.flowY, s.flowZ);
    out.phase = s.phase;
    out.foamAmount = Math.min(s.foam, 1);
    out.distanceToLip = this.lipDistance(px, pz, s, x, y, z);
    out.s = s.s;
    return out;
  }

  /**
   * Arc length along the scanned cross-section between two rest offsets
   * (positions along the scan's rest line, see ScanPoint.d). Outside the scan
   * window the remainder is measured in rest space.
   */
  private arcBetween(dFrom: number, dTo: number): number {
    return this.arcAt(dTo) - this.arcAt(dFrom);
  }

  /** Cumulative arc length of the scan polyline at rest offset d. */
  private arcAt(d: number): number {
    const sc = this.scan;
    const first = sc[0]!;
    const last = sc[COLUMN_STEPS]!;
    if (d <= first.d) return d - first.d;
    if (d >= last.d) return last.arc + (d - last.d);
    const step = (last.d - first.d) / COLUMN_STEPS;
    const i = Math.min(Math.floor((d - first.d) / step), COLUMN_STEPS - 1);
    const a = sc[i]!;
    const b = sc[i + 1]!;
    return a.arc + ((b.arc - a.arc) * (d - a.d)) / (b.d - a.d || 1e-9);
  }
}

let active: WaveModel | null = null;

export function initWaveModel(): WaveModel {
  active = new WaveModel();
  return active;
}

export function getWaveModel(): WaveModel {
  if (!active) throw new Error('initWaveModel() not called');
  return active;
}

/**
 * Water surface at world (x, z) and sim time t (spec §4.4). Lowest surface
 * only; for anything that can be under a lip use `sampleWavePoint()`.
 */
export function sampleWave(x: number, z: number, t: number, out: WaveSample = makeWaveSample()): WaveSample {
  return getWaveModel().sample(x, z, t, out);
}

/**
 * Like `sampleWave`, but where a lip overhangs, the upward-facing surface
 * nearest height `yRef`: the face under the lip, or the top of the lip.
 * Something riding the water (a board) passes its own height and so stays on
 * the surface it is on: under the lip it rides the face (the barrel), over
 * the crest it rides onto the lip (a floater).
 */
export function sampleWaveNear(x: number, z: number, t: number, yRef: number, out: WaveSample = makeWaveSample()): WaveSample {
  return getWaveModel().sample(x, z, t, out, yRef);
}

/** Full 3D query (spec §4.4): inside water / inside the tube, nearest surface, wave-space (s, u). */
export function sampleWavePoint(x: number, y: number, z: number, t: number, out: WavePointSample = makeWavePointSample()): WavePointSample {
  return getWaveModel().samplePoint(x, y, z, t, out);
}
