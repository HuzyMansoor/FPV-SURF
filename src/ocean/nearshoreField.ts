import { fastMarch } from './fastMarching';
import { deepGroupVelocity, groupVelocity, shoalingCoefficient, wavenumber } from './dispersion';

/** Cells deeper than this never break, even in a storm cleanup set (m). Shared with the breaking model. */
export const BREAK_MAX_DEPTH = 14;
/** Smoothing passes on the readiness field L before taking its gradient. */
const READINESS_SMOOTHING = 2;

/** Depth below which cells are treated as this depth (land, swash). */
const MIN_DEPTH = 0.3;
/** Inflow-edge cells shallower than this are not seeded (they get marched values). */
const SEED_MIN_DEPTH = 20;

export interface FieldInputs {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cell: number;
  periodS: number;
  /** Unit travel direction of the deep-water swell. */
  dirX: number;
  dirZ: number;
  seaLevel: number;
  wrapLoss: number;
  smoothingPasses: number;
  /** x of the takeoff (the point's tip); the lineup is found offshore of it. */
  lineupX: number;
  terrainY: (x: number, z: number) => number;
}

/** Field values at one point. Mutable output struct (avoid GC in hot paths). */
export interface FieldSample {
  phi: number;
  kx: number;
  kz: number;
  tau: number;
  /** Combined shoaling × refraction amplitude factor. */
  k: number;
  depth: number;
  /** Break readiness ln(2K/h): a crest of deep amplitude A breaks where ln A + L = ln γ. */
  l: number;
  lx: number;
  lz: number;
  /** Distance along the crest from the takeoff ray (m), for the peel. */
  s: number;
}

export function makeFieldSample(): FieldSample {
  return { phi: 0, kx: 0, kz: 0, tau: 0, k: 1, depth: 0, l: 0, lx: 0, lz: 0, s: 0 };
}

/**
 * Refraction/shoaling fields over the break, solved once per swell/bathymetry
 * change. Stored as two RGBA float grids that the GPU reads verbatim, so the
 * CPU sampler below and the vertex shader interpolate identical numbers.
 *
 *  grid0 = (phase φ, ∂φ/∂x, ∂φ/∂z, group travel time τ)
 *  grid1 = (amplitude factor K, depth, ∂τ/∂x, ∂τ/∂z)
 *  grid2 = (readiness L = ln(2K/h), ∂L/∂x, ∂L/∂z, along-crest distance S)
 *
 * Outside the grid, values are extrapolated linearly from the nearest edge
 * using the stored gradients: continuous everywhere, and equal to a plain
 * deep-water wave train far offshore.
 */
export class NearshoreField {
  readonly nx: number;
  readonly nz: number;
  readonly minX: number;
  readonly minZ: number;
  readonly cell: number;
  readonly grid0: Float32Array;
  readonly grid1: Float32Array;
  readonly grid2: Float32Array;
  /** Phase range over cells that can break (depth < BREAK_MAX_DEPTH): bounds the crests that need break state. */
  readonly breakPhiMin: number;
  readonly breakPhiMax: number;
  /** Refraction factor at the lineup, used to calibrate face heights. */
  readonly peakKr: number;
  readonly peakX: number;
  readonly peakZ: number;
  readonly buildMs: number;

  constructor(inp: FieldInputs) {
    const t0 = performance.now();
    const cell = inp.cell;
    const nx = Math.floor((inp.maxX - inp.minX) / cell) + 1;
    const nz = Math.floor((inp.maxZ - inp.minZ) / cell) + 1;
    this.nx = nx;
    this.nz = nz;
    this.minX = inp.minX;
    this.minZ = inp.minZ;
    this.cell = cell;
    const n = nx * nz;
    const omega = (2 * Math.PI) / inp.periodS;
    const k0 = wavenumber(omega, 1e4);
    const cg0 = deepGroupVelocity(omega);
    const { dirX, dirZ } = inp;

    const depth = new Float32Array(n);
    const slowPhase = new Float32Array(n);
    const slowTime = new Float32Array(n);
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const i = iz * nx + ix;
        const h = inp.seaLevel - inp.terrainY(inp.minX + ix * cell, inp.minZ + iz * cell);
        depth[i] = h;
        const hc = Math.max(h, MIN_DEPTH);
        slowPhase[i] = wavenumber(omega, hc);
        slowTime[i] = 1 / groupVelocity(omega, hc);
      }
    }

    // Seeds: deep-enough cells on the edges the swell flows in through.
    const seedPhi = new Float64Array(n).fill(NaN);
    const seedTau = new Float64Array(n).fill(NaN);
    const seed = (ix: number, iz: number): void => {
      const i = iz * nx + ix;
      if (depth[i]! < SEED_MIN_DEPTH) return;
      const s = dirX * (inp.minX + ix * cell) + dirZ * (inp.minZ + iz * cell);
      seedPhi[i] = k0 * s;
      seedTau[i] = s / cg0;
    };
    if (dirZ > 0) for (let ix = 0; ix < nx; ix++) seed(ix, 0);
    if (dirZ < 0) for (let ix = 0; ix < nx; ix++) seed(ix, nz - 1);
    if (dirX > 0) for (let iz = 0; iz < nz; iz++) seed(0, iz);
    if (dirX < 0) for (let iz = 0; iz < nz; iz++) seed(nx - 1, iz);

    const phi = fastMarch(nx, nz, cell, slowPhase, seedPhi);
    const tau = fastMarch(nx, nz, cell, slowTime, seedTau);
    for (let p = 0; p < inp.smoothingPasses; p++) {
      smoothInterior(phi, nx, nz);
      smoothInterior(tau, nx, nz);
    }

    const g0 = new Float32Array(n * 4);
    const g1 = new Float32Array(n * 4);
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const i = iz * nx + ix;
        const kx = gradX(phi, i, ix, nx, cell);
        const kz = gradZ(phi, i, iz, nx, nz, cell);
        const kLen = Math.hypot(kx, kz) || 1;
        const turn = Math.max(0.05, (kx * dirX + kz * dirZ) / kLen);
        const kr = Math.pow(turn, inp.wrapLoss);
        g0[i * 4] = phi[i]!;
        g0[i * 4 + 1] = kx;
        g0[i * 4 + 2] = kz;
        g0[i * 4 + 3] = tau[i]!;
        g1[i * 4] = shoalingCoefficient(omega, Math.max(depth[i]!, MIN_DEPTH)) * kr;
        g1[i * 4 + 1] = depth[i]!;
        g1[i * 4 + 2] = gradX(tau, i, ix, nx, cell);
        g1[i * 4 + 3] = gradZ(tau, i, iz, nx, nz, cell);
      }
    }
    this.grid0 = g0;
    this.grid1 = g1;

    // Readiness L = ln(2K/h). r = A·e^L/γ is (unbroken amplitude)/(breaking cap) for a crest of deep amplitude A.
    const lGrid = new Float64Array(n);
    let phiMin = Infinity;
    let phiMax = -Infinity;
    for (let i = 0; i < n; i++) {
      lGrid[i] = Math.log((2 * g1[i * 4]!) / Math.max(depth[i]!, MIN_DEPTH));
      if (depth[i]! < BREAK_MAX_DEPTH) {
        phiMin = Math.min(phiMin, phi[i]!);
        phiMax = Math.max(phiMax, phi[i]!);
      }
    }
    for (let p = 0; p < READINESS_SMOOTHING; p++) smoothInterior(lGrid, nx, nz);
    this.breakPhiMin = phiMin;
    this.breakPhiMax = phiMax;

    // Lineup: at the tip's x, the first cell (walking offshore from land) deeper than 2.5 m.
    let peakIz = 0;
    const tipIx = Math.min(nx - 1, Math.max(0, Math.round((inp.lineupX - inp.minX) / cell)));
    for (let iz = nz - 1; iz >= 0; iz--) {
      if (depth[iz * nx + tipIx]! > 2.5) {
        peakIz = iz;
        break;
      }
    }
    const pi = peakIz * nx + tipIx;
    this.peakX = inp.minX + tipIx * cell;
    this.peakZ = inp.minZ + peakIz * cell;
    this.peakKr = g1[pi * 4]! / shoalingCoefficient(omega, Math.max(depth[pi]!, MIN_DEPTH));

    // Along-crest distance S: distance from the takeoff ray (the orthogonal to the crests through the lineup).
    // Crests are perpendicular to rays, so near the break this is distance measured along a crest.
    const seedS = new Float64Array(n).fill(NaN);
    for (const sgn of [1, -1]) {
      let x = this.peakX;
      let z = this.peakZ;
      for (let step = 0; step < 4 * (nx + nz); step++) {
        const ix = Math.round((x - inp.minX) / cell);
        const iz = Math.round((z - inp.minZ) / cell);
        if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) break;
        const i = iz * nx + ix;
        if (sgn > 0 && depth[i]! < 0) break; // reached land
        seedS[i] = 0;
        const gx = g0[i * 4 + 1]!;
        const gz = g0[i * 4 + 2]!;
        const gl = Math.hypot(gx, gz) || 1;
        x += (sgn * 0.5 * cell * gx) / gl;
        z += (sgn * 0.5 * cell * gz) / gl;
      }
    }
    const sGrid = fastMarch(nx, nz, cell, new Float32Array(n).fill(1), seedS);

    const g2 = new Float32Array(n * 4);
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const i = iz * nx + ix;
        g2[i * 4] = lGrid[i]!;
        g2[i * 4 + 1] = gradX(lGrid, i, ix, nx, cell);
        g2[i * 4 + 2] = gradZ(lGrid, i, iz, nx, nz, cell);
        g2[i * 4 + 3] = Number.isFinite(sGrid[i]!) ? sGrid[i]! : 1e4;
      }
    }
    this.grid2 = g2;
    this.buildMs = performance.now() - t0;
  }

  get maxX(): number {
    return this.minX + (this.nx - 1) * this.cell;
  }

  get maxZ(): number {
    return this.minZ + (this.nz - 1) * this.cell;
  }

  /**
   * Bilinear sample with linear extrapolation outside the grid.
   * MUST stay numerically identical to `sampleField` in shaders/waveSurface.glsl.ts.
   */
  sample(x: number, z: number, out: FieldSample): FieldSample {
    const qx = Math.min(Math.max(x, this.minX), this.maxX);
    const qz = Math.min(Math.max(z, this.minZ), this.maxZ);
    const fx = (qx - this.minX) / this.cell;
    const fz = (qz - this.minZ) / this.cell;
    const ix = Math.min(Math.max(Math.floor(fx), 0), this.nx - 2);
    const iz = Math.min(Math.max(Math.floor(fz), 0), this.nz - 2);
    const tx = fx - ix;
    const tz = fz - iz;
    const i00 = (iz * this.nx + ix) * 4;
    const i10 = i00 + 4;
    const i01 = i00 + this.nx * 4;
    const i11 = i01 + 4;
    const w00 = (1 - tx) * (1 - tz);
    const w10 = tx * (1 - tz);
    const w01 = (1 - tx) * tz;
    const w11 = tx * tz;
    const g0 = this.grid0;
    const g1 = this.grid1;
    const g2 = this.grid2;
    const lerp = (g: Float32Array, c: number): number =>
      g[i00 + c]! * w00 + g[i10 + c]! * w10 + g[i01 + c]! * w01 + g[i11 + c]! * w11;

    const dx = x - qx;
    const dz = z - qz;
    out.kx = lerp(g0, 1);
    out.kz = lerp(g0, 2);
    out.phi = lerp(g0, 0) + out.kx * dx + out.kz * dz;
    out.tau = lerp(g0, 3) + lerp(g1, 2) * dx + lerp(g1, 3) * dz;
    out.k = lerp(g1, 0);
    out.depth = lerp(g1, 1);
    out.lx = lerp(g2, 1);
    out.lz = lerp(g2, 2);
    out.l = lerp(g2, 0) + out.lx * dx + out.lz * dz;
    out.s = lerp(g2, 3);
    return out;
  }
}

/** One 3×3 binomial pass on interior cells. Edges keep their values (preserves seeds and extrapolation). */
function smoothInterior(v: Float64Array, nx: number, nz: number): void {
  const src = v.slice();
  for (let iz = 1; iz < nz - 1; iz++) {
    for (let ix = 1; ix < nx - 1; ix++) {
      const i = iz * nx + ix;
      v[i] =
        (4 * src[i]! +
          2 * (src[i - 1]! + src[i + 1]! + src[i - nx]! + src[i + nx]!) +
          src[i - nx - 1]! +
          src[i - nx + 1]! +
          src[i + nx - 1]! +
          src[i + nx + 1]!) /
        16;
    }
  }
}

function gradX(v: Float64Array, i: number, ix: number, nx: number, cell: number): number {
  if (ix === 0) return (v[i + 1]! - v[i]!) / cell;
  if (ix === nx - 1) return (v[i]! - v[i - 1]!) / cell;
  return (v[i + 1]! - v[i - 1]!) / (2 * cell);
}

function gradZ(v: Float64Array, i: number, iz: number, nx: number, nz: number, cell: number): number {
  if (iz === 0) return (v[i + nx]! - v[i]!) / cell;
  if (iz === nz - 1) return (v[i]! - v[i - nx]!) / cell;
  return (v[i + nx]! - v[i - nx]!) / (2 * cell);
}
