/**
 * Fast marching solver for the eikonal equation |∇T| = s(x) on a regular grid.
 *
 * Used twice per refraction rebuild: once with s = k(depth) to get the wave
 * phase (crests are its iso-lines, so they bend around the point exactly as
 * real swell refracts), and once with s = 1/c_g(depth) to get group travel
 * time (how long a set takes to arrive).
 *
 * Seeds are fixed (Dirichlet) values; they enter the heap like any other
 * trial value so cells are always finalised in increasing order.
 */
export function fastMarch(
  nx: number,
  nz: number,
  cell: number,
  slowness: Float32Array,
  seeds: Float64Array, // NaN where not a seed
): Float64Array {
  const n = nx * nz;
  const value = new Float64Array(n).fill(Infinity);
  const known = new Uint8Array(n);
  const fixed = new Uint8Array(n);
  const heap = new MinHeap(n);

  for (let i = 0; i < n; i++) {
    const s = seeds[i]!;
    if (!Number.isNaN(s)) {
      value[i] = s;
      fixed[i] = 1;
      heap.push(i, s);
    }
  }

  const update = (i: number, ix: number, iz: number): void => {
    if (known[i] || fixed[i]) return;
    const a = Math.min(ix > 0 && known[i - 1] ? value[i - 1]! : Infinity, ix < nx - 1 && known[i + 1] ? value[i + 1]! : Infinity);
    const b = Math.min(iz > 0 && known[i - nx] ? value[i - nx]! : Infinity, iz < nz - 1 && known[i + nx] ? value[i + nx]! : Infinity);
    const sh = slowness[i]! * cell;
    let u: number;
    if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a - b) >= sh) {
      u = Math.min(a, b) + sh;
    } else {
      u = 0.5 * (a + b + Math.sqrt(2 * sh * sh - (a - b) * (a - b)));
    }
    if (u < value[i]!) {
      value[i] = u;
      heap.push(i, u);
    }
  };

  while (heap.size > 0) {
    const i = heap.pop();
    if (known[i]) continue; // stale heap entry
    known[i] = 1;
    const ix = i % nx;
    const iz = (i - ix) / nx;
    if (ix > 0) update(i - 1, ix - 1, iz);
    if (ix < nx - 1) update(i + 1, ix + 1, iz);
    if (iz > 0) update(i - nx, ix, iz - 1);
    if (iz < nz - 1) update(i + nx, ix, iz + 1);
  }
  return value;
}

/** Binary min-heap of (index, key) with duplicates allowed (lazy deletion). */
class MinHeap {
  private idx: Int32Array;
  private key: Float64Array;
  size = 0;

  constructor(capacity: number) {
    this.idx = new Int32Array(Math.max(16, capacity));
    this.key = new Float64Array(Math.max(16, capacity));
  }

  push(i: number, k: number): void {
    if (this.size === this.idx.length) this.grow();
    let p = this.size++;
    while (p > 0) {
      const parent = (p - 1) >> 1;
      if (this.key[parent]! <= k) break;
      this.idx[p] = this.idx[parent]!;
      this.key[p] = this.key[parent]!;
      p = parent;
    }
    this.idx[p] = i;
    this.key[p] = k;
  }

  pop(): number {
    const top = this.idx[0]!;
    const lastI = this.idx[--this.size]!;
    const lastK = this.key[this.size]!;
    let p = 0;
    for (;;) {
      let c = 2 * p + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && this.key[c + 1]! < this.key[c]!) c++;
      if (this.key[c]! >= lastK) break;
      this.idx[p] = this.idx[c]!;
      this.key[p] = this.key[c]!;
      p = c;
    }
    this.idx[p] = lastI;
    this.key[p] = lastK;
    return top;
  }

  private grow(): void {
    const i = new Int32Array(this.idx.length * 2);
    const k = new Float64Array(this.key.length * 2);
    i.set(this.idx);
    k.set(this.key);
    this.idx = i;
    this.key = k;
  }
}
