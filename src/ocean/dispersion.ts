/** Linear wave theory helpers (Airy). All SI units. */

export const G = 9.81;

/** Wavenumber k (rad/m) for angular frequency ω at depth h. Solves ω² = g k tanh(k h). */
export function wavenumber(omega: number, depth: number): number {
  const k0 = (omega * omega) / G;
  if (depth <= 0) return k0 * 50;
  // Fenton & McKee explicit start, then Newton (2 steps reach ~1e-10).
  const kh0 = k0 * depth;
  let kh = kh0 / Math.pow(Math.tanh(Math.pow(kh0, 0.75)), 2 / 3);
  for (let i = 0; i < 3; i++) {
    const t = Math.tanh(kh);
    const f = kh * t - kh0;
    const df = t + kh * (1 - t * t);
    kh -= f / df;
  }
  return kh / depth;
}

/** Group velocity (m/s). */
export function groupVelocity(omega: number, depth: number): number {
  const k = wavenumber(omega, depth);
  const c = omega / k;
  const kh = k * depth;
  const n = kh > 20 ? 0.5 : 0.5 * (1 + (2 * kh) / Math.sinh(2 * kh));
  return n * c;
}

export function deepGroupVelocity(omega: number): number {
  return G / (2 * omega);
}

/** Shoaling coefficient K_s = sqrt(c_g0 / c_g). */
export function shoalingCoefficient(omega: number, depth: number): number {
  return Math.sqrt(deepGroupVelocity(omega) / groupVelocity(omega, Math.max(depth, 0.05)));
}

export const FT_TO_M = 0.3048;
