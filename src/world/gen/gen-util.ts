// Shared helpers for world generation: the working context, grid iteration,
// polylines and their distance fields, allocation-free cellular noise.
// Pure data, no three.js.

import { clamp, clamp01, hash2i, lerp } from '../../core/math';
import { CELL_SIZE, HEIGHT_RES, WORLD_HALF } from '../api';
import type { P2 } from './layout';

export const RES = HEIGHT_RES;
export const CELL = CELL_SIZE;
export const INV_CELL = 1 / CELL_SIZE;
export const HALF = WORLD_HALF;
export const NS = RES * RES;

/** Fixed seed for the designed, large-scale shapes: these never change with the world seed. */
export const LAYOUT_SEED = 7411;

/** Per-sample flags written by the terrain stages and read by later ones. */
export const F_RIVER = 1;    // river bed and inner banks
export const F_POOL = 2;     // pools, ponds, springs (bed and lip)
export const F_LAVA = 4;     // lava trench / crucible bed and inner walls
export const F_PATH = 8;     // on a path
export const F_PAD = 16;     // structure pad (terrain is fixed, props cleared)
export const F_NOPROP = 32;  // keep scattered props out
export const F_PROTECT = 64; // designed shape that paths must not cut (mesa tops, stacks)
export const F_WET = 128;    // marsh floor / river margin: reeds welcome

export interface GenCtx {
  seed: number;
  /** Seed for small detail noise (varies with the world seed). */
  dseed: number;
  h: Float32Array;
  flags: Uint8Array;
  surface: Uint8Array;
  region: Uint8Array;
  fluidLevel: Float32Array;
  fluidBody: Uint8Array;
  /** Candidate river surface height per sample (bed + depth), NaN-free: 0 where riverId is 0. */
  riverLevel: Float32Array;
  riverId: Uint8Array;
  /** Flat level of the pool / pond / spring / lava body a sample belongs to (see poolId). */
  poolLevel: Float32Array;
  /** Index + 1 into the generator's pool list, 0 = none. */
  poolId: Uint8Array;
  /** Surface / region overrides from pads (255 = none). */
  padSurface: Uint8Array;
  padRegion: Uint8Array;
  /** Scratch fields (distance, arclength). */
  dist: Float32Array;
  param: Float32Array;
  /** Gradient magnitude (rise over run), filled by the surface stage. */
  slope: Float32Array;
  /** Distance to the nearest designed path centre-line, capped (filled before terrain shaping). */
  pathClear: Float32Array;
  /** Coast radius and lake shore radius per bearing (ring tables). */
  coastRing: Float32Array;
  shoreRing: Float32Array;
}

export function makeCtx(seed: number): GenCtx {
  return {
    seed,
    dseed: (seed ^ 0x5bd1e995) | 0,
    h: new Float32Array(NS),
    flags: new Uint8Array(NS),
    surface: new Uint8Array(NS),
    region: new Uint8Array(NS),
    fluidLevel: new Float32Array(NS),
    fluidBody: new Uint8Array(NS),
    riverLevel: new Float32Array(NS),
    riverId: new Uint8Array(NS),
    poolLevel: new Float32Array(NS),
    poolId: new Uint8Array(NS),
    padSurface: new Uint8Array(NS).fill(255),
    padRegion: new Uint8Array(NS).fill(255),
    dist: new Float32Array(NS),
    param: new Float32Array(NS),
    slope: new Float32Array(NS),
    pathClear: new Float32Array(NS).fill(1e9),
    coastRing: new Float32Array(0),
    shoreRing: new Float32Array(0),
  };
}

/** World coordinate of a sample column / row. */
export const wc = (i: number): number => -HALF + i * CELL;
/** Nearest sample index of a world coordinate, clamped to the grid. */
export const si = (v: number): number => clamp(Math.round((v + HALF) * INV_CELL), 0, RES - 1);
/** First / last sample index covering a world interval. */
export const siLo = (v: number): number => clamp(Math.ceil((v + HALF) * INV_CELL), 0, RES - 1);
export const siHi = (v: number): number => clamp(Math.floor((v + HALF) * INV_CELL), 0, RES - 1);

/** Bilinear sample of a grid field at a world position (clamped to the grid). */
export function sampleField(f: Float32Array, x: number, z: number): number {
  const fx = clamp((x + HALF) * INV_CELL, 0, RES - 1.0001);
  const fz = clamp((z + HALF) * INV_CELL, 0, RES - 1.0001);
  const ix = Math.floor(fx), iz = Math.floor(fz);
  const tx = fx - ix, tz = fz - iz;
  const i = iz * RES + ix;
  return (f[i] + (f[i + 1] - f[i]) * tx) * (1 - tz) + (f[i + RES] + (f[i + RES + 1] - f[i + RES]) * tx) * tz;
}

/** Bearing in degrees clockwise from north, [0, 360). */
export const bearingOf = (x: number, z: number): number => {
  const b = Math.atan2(x, -z) * 57.29577951308232;
  return b < 0 ? b + 360 : b;
};
/** Signed smallest difference a - b in degrees, (-180, 180]. */
export const degDiff = (a: number, b: number): number => {
  let d = (a - b) % 360;
  if (d > 180) d -= 360; else if (d <= -180) d += 360;
  return d;
};

export const sstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Smooth bump: 1 at |x| <= inner, 0 at |x| >= outer. */
export const bump = (x: number, inner: number, outer: number): number => 1 - sstep(inner, outer, Math.abs(x));
/** Polynomial smooth minimum (k = blend distance). */
export const smin = (a: number, b: number, k: number): number => {
  const t = clamp01(0.5 + (0.5 * (b - a)) / k);
  return lerp(b, a, t) - k * t * (1 - t);
};
export const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);

// ---------------------------------------------------------------------------
// Bearing tables: a designed value per bearing, sampled into a ring lookup.
// ---------------------------------------------------------------------------

export const RING_N = 2880; // 1/8 degree
/** Build a ring table from [bearingDeg, value] control points (smoothly interpolated, wraps around). */
export function ringTable(points: Array<[number, number]>): Float32Array {
  const pts = points.map(([b, v]) => [((b % 360) + 360) % 360, v] as [number, number]).sort((p, q) => p[0] - q[0]);
  const out = new Float32Array(RING_N + 1);
  const n = pts.length;
  for (let i = 0; i <= RING_N; i++) {
    const b = (i / RING_N) * 360;
    let k = 0;
    while (k < n && pts[k][0] <= b) k++;
    const p0 = pts[(k - 1 + n) % n], p1 = pts[k % n];
    let b0 = p0[0], b1 = p1[0];
    if (k === 0) b0 -= 360;
    if (k === n) b1 += 360;
    const t = b1 === b0 ? 0 : (b - b0) / (b1 - b0);
    out[i] = lerp(p0[1], p1[1], t * t * (3 - 2 * t));
  }
  return out;
}
export const ringAt = (t: Float32Array, bearingDeg: number): number => {
  const f = bearingDeg * (RING_N / 360);
  const i = Math.floor(f);
  const a = t[i], b = t[i + 1 > RING_N ? RING_N : i + 1];
  return a + (b - a) * (f - i);
};

// ---------------------------------------------------------------------------
// Polylines
// ---------------------------------------------------------------------------

export class Polyline {
  readonly n: number;
  readonly x: Float64Array;
  readonly z: Float64Array;
  /** Cumulative length at each vertex. */
  readonly cum: Float64Array;
  readonly length: number;

  constructor(pts: readonly P2[]) {
    this.n = pts.length;
    this.x = new Float64Array(this.n);
    this.z = new Float64Array(this.n);
    this.cum = new Float64Array(this.n);
    let len = 0;
    for (let i = 0; i < this.n; i++) {
      this.x[i] = pts[i].x; this.z[i] = pts[i].z;
      if (i > 0) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      this.cum[i] = len;
    }
    this.length = len;
  }

  private seg(s: number): number {
    let lo = 0, hi = this.n - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cum[mid] <= s) lo = mid; else hi = mid - 1;
    }
    return lo;
  }
  xAt(s: number): number {
    s = clamp(s, 0, this.length);
    const k = this.seg(s);
    const l = this.cum[k + 1] - this.cum[k];
    const t = l > 1e-9 ? (s - this.cum[k]) / l : 0;
    return this.x[k] + (this.x[k + 1] - this.x[k]) * t;
  }
  zAt(s: number): number {
    s = clamp(s, 0, this.length);
    const k = this.seg(s);
    const l = this.cum[k + 1] - this.cum[k];
    const t = l > 1e-9 ? (s - this.cum[k]) / l : 0;
    return this.z[k] + (this.z[k + 1] - this.z[k]) * t;
  }
  /** Unit tangent at arclength s. */
  tangentAt(s: number, out: P2): P2 {
    const k = this.seg(clamp(s, 0, this.length));
    const dx = this.x[k + 1] - this.x[k], dz = this.z[k + 1] - this.z[k];
    const l = Math.hypot(dx, dz) || 1;
    out.x = dx / l; out.z = dz / l;
    return out;
  }

  /** Arclength of the closest point; the distance is left in `projDist`, the side (+1 right of travel, -1 left) in `projSide`. */
  project(px: number, pz: number): number {
    let best = Infinity, bestS = 0, side = 1;
    for (let k = 0; k < this.n - 1; k++) {
      const ax = this.x[k], az = this.z[k];
      const dx = this.x[k + 1] - ax, dz = this.z[k + 1] - az;
      const l2 = dx * dx + dz * dz;
      const t = l2 > 1e-12 ? clamp01(((px - ax) * dx + (pz - az) * dz) / l2) : 0;
      const qx = ax + dx * t - px, qz = az + dz * t - pz;
      const d2 = qx * qx + qz * qz;
      if (d2 < best) {
        best = d2;
        bestS = this.cum[k] + Math.sqrt(l2) * t;
        side = (px - ax) * dz - (pz - az) * dx > 0 ? -1 : 1;
      }
    }
    this.projDist = Math.sqrt(best);
    this.projSide = side;
    return bestS;
  }
  projDist = 0;
  projSide = 1;

  /**
   * Rasterise the distance field of this polyline into ctx.dist / ctx.param for every sample
   * within `radius`. Returns the sample bounding box touched [ix0, iz0, ix1, iz1].
   * Caller must have reset ctx.dist to a large value beforehand (see `resetDist`).
   */
  rasterise(ctx: GenCtx, radius: number): [number, number, number, number] {
    const dist = ctx.dist, param = ctx.param;
    let bx0 = RES, bz0 = RES, bx1 = -1, bz1 = -1;
    for (let k = 0; k < this.n - 1; k++) {
      const ax = this.x[k], az = this.z[k];
      const dx = this.x[k + 1] - ax, dz = this.z[k + 1] - az;
      const l2 = dx * dx + dz * dz;
      if (l2 < 1e-12) continue;
      const l = Math.sqrt(l2);
      const ix0 = siLo(Math.min(ax, ax + dx) - radius), ix1 = siHi(Math.max(ax, ax + dx) + radius);
      const iz0 = siLo(Math.min(az, az + dz) - radius), iz1 = siHi(Math.max(az, az + dz) + radius);
      if (ix0 < bx0) bx0 = ix0; if (ix1 > bx1) bx1 = ix1;
      if (iz0 < bz0) bz0 = iz0; if (iz1 > bz1) bz1 = iz1;
      const c0 = this.cum[k];
      for (let iz = iz0; iz <= iz1; iz++) {
        const pz = wc(iz) - az;
        let i = iz * RES + ix0;
        for (let ix = ix0; ix <= ix1; ix++, i++) {
          const px = wc(ix) - ax;
          let t = (px * dx + pz * dz) / l2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const qx = px - dx * t, qz = pz - dz * t;
          const d = Math.sqrt(qx * qx + qz * qz);
          if (d < dist[i]) { dist[i] = d; param[i] = c0 + l * t; }
        }
      }
    }
    return [bx0, bz0, bx1, bz1];
  }
}

export function resetDist(ctx: GenCtx): void {
  ctx.dist.fill(1e9);
}

/** Catmull-Rom resample of a point list at roughly `step` metre spacing. `closed` wraps around. */
export function smoothPath(pts: readonly P2[], step: number, closed = false): P2[] {
  const n = pts.length;
  const out: P2[] = [];
  const get = (i: number): P2 => (closed ? pts[((i % n) + n) % n] : pts[clamp(i, 0, n - 1)]);
  const segs = closed ? n : n - 1;
  for (let k = 0; k < segs; k++) {
    const p0 = get(k - 1), p1 = get(k), p2 = get(k + 1), p3 = get(k + 2);
    const len = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const m = Math.max(1, Math.round(len / step));
    for (let j = 0; j < m; j++) {
      const t = j / m, t2 = t * t, t3 = t2 * t;
      out.push({
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        z: 0.5 * (2 * p1.z + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
      });
    }
  }
  out.push(closed ? { x: out[0].x, z: out[0].z } : { x: pts[n - 1].x, z: pts[n - 1].z });
  return out;
}

/** Replace each interior corner with a short quadratic arc starting / ending `r` metres from the vertex. */
export function roundCorners(pts: readonly P2[], r: number): P2[] {
  const out: P2[] = [{ x: pts[0].x, z: pts[0].z }];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i], a = pts[i - 1], b = pts[i + 1];
    const la = Math.hypot(a.x - p.x, a.z - p.z), lb = Math.hypot(b.x - p.x, b.z - p.z);
    const ra = Math.min(r, la * 0.45), rb = Math.min(r, lb * 0.45);
    const s = { x: p.x + ((a.x - p.x) / la) * ra, z: p.z + ((a.z - p.z) / la) * ra };
    const e = { x: p.x + ((b.x - p.x) / lb) * rb, z: p.z + ((b.z - p.z) / lb) * rb };
    for (let j = 0; j <= 6; j++) {
      const t = j / 6, u = 1 - t;
      out.push({ x: u * u * s.x + 2 * u * t * p.x + t * t * e.x, z: u * u * s.z + 2 * u * t * p.z + t * t * e.z });
    }
  }
  const last = pts[pts.length - 1];
  out.push({ x: last.x, z: last.z });
  return out;
}

// ---------------------------------------------------------------------------
// Cellular noise without allocation. Results are left in the `cell*` fields.
// ---------------------------------------------------------------------------

export const cellOut = { f1: 0, f2: 0, id: 0, px: 0, py: 0 };
/** Worley noise in cell units: nearest (f1) and second nearest (f2) feature distance, the nearest cell's hash and point. */
export function cellular(x: number, y: number, seed: number): void {
  const xi = Math.floor(x), yi = Math.floor(y);
  let f1 = 9, f2 = 9, id = 0, bx = 0, by = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const h = hash2i(xi + dx, yi + dy, seed);
      const px = xi + dx + 0.15 + 0.7 * ((h & 0xffff) / 65536);
      const py = yi + dy + 0.15 + 0.7 * (((h >>> 16) & 0xffff) / 65536);
      const ex = px - x, ey = py - y;
      const d = ex * ex + ey * ey;
      if (d < f1) { f2 = f1; f1 = d; id = h; bx = px; by = py; } else if (d < f2) { f2 = d; }
    }
  }
  cellOut.f1 = Math.sqrt(f1); cellOut.f2 = Math.sqrt(f2); cellOut.id = id; cellOut.px = bx; cellOut.py = by;
}

/** Uniform [0,1) from an integer hash. */
export const h01 = (h: number): number => (h >>> 8) / 16777216;
/** Derive a second uniform from the same hash. */
export const h01b = (h: number): number => (Math.imul(h, 0x9e3779b1) >>> 8) / 16777216;
