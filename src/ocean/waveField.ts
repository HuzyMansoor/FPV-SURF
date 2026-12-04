import { Vector3 } from 'three';
import { oceanConfig, onConfigChange, pointBreakConfig, swellConfig } from '../config';
import { pointBreakTerrainY } from '../world/breaks/pointBreak';
import { NearshoreField, makeFieldSample, type FieldSample } from './nearshoreField';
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
 * Phase 1a: refracted, shoaling swell + sets + wind chop (unbroken water).
 * Phase 1b adds the breaking wave and `sampleWavePoint()` (spec §4.4).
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
  };
}

/** Horizontal displacement + height of the parametric surface at one parameter point. */
interface SurfacePoint {
  dx: number;
  dz: number;
  y: number;
  /** Swell amplitude before/after the depth cap, for phase. */
  capRatio: number;
  depth: number;
  flowX: number;
  flowY: number;
  flowZ: number;
}

const makeSurfacePoint = (): SurfacePoint => ({ dx: 0, dz: 0, y: 0, capRatio: 0, depth: 0, flowX: 0, flowY: 0, flowZ: 0 });

/** Fixed-point iterations to invert the Gerstner horizontal displacement. */
const INVERT_ITERATIONS = 5;
/** Finite-difference step for normals (m). */
const NORMAL_EPS = 0.1;
/** Keeps Gerstner crests from looping: Q·k·a ≤ this. */
export const MAX_QKA = 0.9;
/** Soft cap sharpness: higher = closer to a hard min(a, cap). */
export const CAP_SHARPNESS = 8;
/** Depth over which chop fades to nothing at the shoreline (m). */
export const CHOP_FADE_DEPTH = 0.5;

const REBUILD_DELAY_MS = 250;

export class WaveModel {
  field!: NearshoreField;
  schedule!: SwellSchedule;
  chop: ChopComponent[] = [];
  omega = 1;
  dirX = 0;
  dirZ = 1;
  /** Increments whenever the field grids change (GPU re-upload). */
  fieldVersion = 0;

  private readonly f = makeFieldSample();
  private readonly s0 = makeSurfacePoint();
  private readonly s1 = makeSurfacePoint();
  private readonly s2 = makeSurfacePoint();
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
   * Surface at parameter point (px, pz): the water particle that rests at
   * (px, pz) is displaced to (px + dx, y, pz + dz).
   * MUST match `waveSurface()` in shaders/waveSurface.glsl.ts.
   */
  surfaceAt(px: number, pz: number, t: number, out: SurfacePoint): SurfacePoint {
    const f: FieldSample = this.field.sample(px, pz, this.f);
    const o = oceanConfig.values;
    out.depth = f.depth;

    // --- swell ---
    const aRaw = this.schedule.envelope(t - f.tau) * f.k;
    const cap = 0.5 * o.breakerIndex * f.depth;
    let a = 0;
    if (cap > 1e-4) {
      const r = Math.min(aRaw / cap, 100);
      a = (cap * r) / Math.pow(1 + Math.pow(r, CAP_SHARPNESS), 1 / CAP_SHARPNESS);
      out.capRatio = aRaw / cap;
    } else {
      out.capRatio = aRaw > 0 ? 100 : 0;
    }
    const kLen = Math.hypot(f.kx, f.kz) || 1e-6;
    const khx = f.kx / kLen;
    const khz = f.kz / kLen;
    const theta = f.phi - this.omega * t;
    const q = a > 0 ? Math.min(o.swellSteepness, MAX_QKA / (kLen * a)) : 0;
    const sn = Math.sin(theta);
    const cs = Math.cos(theta);
    out.dx = -khx * q * a * sn;
    out.dz = -khz * q * a * sn;
    out.y = a * cs;
    // Linear-theory surface orbital velocity (horizontal amplified in shallow water).
    const horiz = (a * this.omega * cs) / Math.tanh(Math.max(kLen * Math.max(f.depth, 0.05), 1e-3));
    out.flowX = khx * horiz;
    out.flowZ = khz * horiz;
    out.flowY = a * this.omega * sn;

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

  /** See the exported `sampleWave`. */
  sample(x: number, z: number, t: number, out: WaveSample): WaveSample {
    // Invert the horizontal displacement: find the rest point whose particle sits at (x, z).
    let px = x;
    let pz = z;
    const s = this.s0;
    for (let i = 0; i < INVERT_ITERATIONS; i++) {
      this.surfaceAt(px, pz, t, s);
      px = x - s.dx;
      pz = z - s.dz;
    }
    this.surfaceAt(px, pz, t, s);
    const sx = this.surfaceAt(px + NORMAL_EPS, pz, t, this.s1);
    const sz = this.surfaceAt(px, pz + NORMAL_EPS, t, this.s2);
    // Tangents along +x and +z of the displaced surface; normal = tz × tx (points up).
    const t1x = NORMAL_EPS + sx.dx - s.dx;
    const t1y = sx.y - s.y;
    const t1z = sx.dz - s.dz;
    const t2x = sz.dx - s.dx;
    const t2y = sz.y - s.y;
    const t2z = NORMAL_EPS + sz.dz - s.dz;
    out.normal.set(t2y * t1z - t2z * t1y, t2z * t1x - t2x * t1z, t2x * t1y - t2y * t1x).normalize();

    out.height = s.y;
    out.flowVelocity.set(s.flowX, s.flowY, s.flowZ);
    out.phase = Math.min(Math.max((s.capRatio - 0.6) / 0.4, 0), 1);
    out.isInsideTube = false;
    out.foamAmount = 0;
    out.distanceToLip = Infinity;
    out.depth = s.depth;
    return out;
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
 * only; for anything that can be under a lip use `sampleWavePoint()` (Phase 1b).
 */
export function sampleWave(x: number, z: number, t: number, out: WaveSample = makeWaveSample()): WaveSample {
  return getWaveModel().sample(x, z, t, out);
}
