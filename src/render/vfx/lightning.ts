// Lightning: a jagged path by midpoint displacement, with forks, drawn on the bolt strip pool.
// The shape is a pure function of (from, to, seed), so every client draws the same bolt.
// It re-jitters a few times while it strikes, then leaves a cooling afterglow that erodes away.

import { ELEMENT_COLORS } from '../shared';
import { StripSystem, type RibbonDef } from './ribbons';
import type { ColorLike, Vec3like } from './types';

export interface LightningDef {
  from: Vec3like;
  to: Vec3like;
  /** Shape seed; send it over the network so everyone sees the same bolt. Default: random. */
  seed?: number;
  /** Width of the glow in metres (the white core is a fraction of it). Default 0.5. */
  width?: number;
  /** Total seconds: the strike (re-jittering) plus the afterglow. Default 0.5. */
  life?: number;
  /** Number of side branches. Default 3 (max 5; fewer on lower quality). */
  forks?: number;
  /** Glow colour. Default lightning violet. */
  color?: ColorLike;
  /** Sideways wander as a fraction of the bolt length. Default 0.13. */
  jaggedness?: number;
  /** Number of distinct shapes during the strike. Default 3. */
  flickers?: number;
  /** Sparks, glow and a light at the `to` end. Default true. */
  impact?: boolean;
}

const MAIN_POINTS = 65;
const FORK_POINTS = 17;
export const MAX_FORKS = 5;
const STRIKE_TIME = 0.15;

class Job {
  active = false;
  fx = 0; fy = 0; fz = 0;
  tx = 0; ty = 0; tz = 0;
  seed = 0;
  width = 0.5;
  jag = 0.13;
  forks = 0;
  t = 0;
  shape = 0;
  shapes = 3;
  interval = 0.05;
  readonly slots = new Int32Array(1 + MAX_FORKS).fill(-1);
  readonly gens = new Int32Array(1 + MAX_FORKS);
}

// tiny deterministic PRNG (mulberry32) with module-level state: no allocation per bolt
let rngState = 1;
const rnd = (): number => {
  rngState = (rngState + 0x6d2b79f5) | 0;
  let t = rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const mainPts = new Float32Array(MAIN_POINTS * 3);
const forkPts = new Float32Array(FORK_POINTS * 3);

/** Fill `out` (n = 2^levels + 1 points) with a displaced path between two points. */
const displace = (out: Float32Array, n: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, amp: number): void => {
  const last = n - 1;
  out[0] = ax; out[1] = ay; out[2] = az;
  out[last * 3] = bx; out[last * 3 + 1] = by; out[last * 3 + 2] = bz;
  // basis perpendicular to the bolt
  let dx = bx - ax, dy = by - ay, dz = bz - az;
  const len = Math.hypot(dx, dy, dz) || 1;
  dx /= len; dy /= len; dz /= len;
  let ux: number, uy: number, uz: number;
  if (Math.abs(dy) < 0.95) { const l = Math.hypot(dz, dx); ux = dz / l; uy = 0; uz = -dx / l; } else { ux = 1; uy = 0; uz = 0; }
  const wx = dy * uz - dz * uy, wy = dz * ux - dx * uz, wz = dx * uy - dy * ux;
  let a = amp;
  for (let step = last; step > 1; step >>= 1) {
    const half = step >> 1;
    for (let i = half; i < last; i += step) {
      const p = (i - half) * 3, q = (i + half) * 3, o = i * 3;
      const phi = rnd() * 6.283185307;
      const r = (rnd() * 2 - 1) * a;
      const cu = Math.cos(phi) * r, cw = Math.sin(phi) * r;
      out[o] = (out[p] + out[q]) * 0.5 + ux * cu + wx * cw;
      out[o + 1] = (out[p + 1] + out[q + 1]) * 0.5 + uy * cu + wy * cw;
      out[o + 2] = (out[p + 2] + out[q + 2]) * 0.5 + uz * cu + wz * cw;
    }
    a *= 0.52;
  }
};

export class LightningSystem {
  private readonly jobs: Job[] = [];
  private readonly mainDef: RibbonDef = {
    mode: 'strip', width: 0.5, life: 0.35, hold: STRIKE_TIME, color: ELEMENT_COLORS.lightning.glow, coreColor: 0xffffff,
    intensity: 2.6, core: 0.16, edgePower: 3.6, erode: [-0.15, 1.05], softness: 0.12, noiseTile: [0.55, 0.4], noiseSpeed: 1.5, taper: 'none',
  };
  private readonly forkDef: RibbonDef = { ...this.mainDef, taper: 'head', intensity: 1.9 };
  private maxForks = MAX_FORKS;

  constructor(private readonly bolts: StripSystem, maxJobs: number) {
    for (let i = 0; i < maxJobs; i++) this.jobs.push(new Job());
  }

  setBudget(maxForks: number): void { this.maxForks = Math.min(MAX_FORKS, maxForks); }

  strike(def: LightningDef, now: number): void {
    let job: Job | null = null;
    for (const j of this.jobs) if (!j.active) { job = j; break; }
    if (!job) {
      // every job busy: reuse the one furthest along
      job = this.jobs[0];
      for (const j of this.jobs) if (j.t > job.t) job = j;
    }
    const life = Math.max(0.12, def.life ?? 0.5);
    const strike = Math.min(STRIKE_TIME, life * 0.4);
    job.active = true;
    job.fx = def.from.x; job.fy = def.from.y; job.fz = def.from.z;
    job.tx = def.to.x; job.ty = def.to.y; job.tz = def.to.z;
    job.seed = (def.seed ?? Math.floor(Math.random() * 0x7fffffff)) | 0;
    job.width = def.width ?? 0.5;
    job.jag = def.jaggedness ?? 0.13;
    job.forks = Math.max(0, Math.min(this.maxForks, Math.round(def.forks ?? 3)));
    job.t = 0;
    job.shape = 0;
    job.shapes = Math.max(1, Math.round(def.flickers ?? 3));
    job.interval = strike / job.shapes;

    const m = this.mainDef as { -readonly [K in keyof RibbonDef]: RibbonDef[K] };
    const f = this.forkDef as { -readonly [K in keyof RibbonDef]: RibbonDef[K] };
    m.width = job.width; f.width = job.width * 0.55;
    m.color = f.color = def.color ?? ELEMENT_COLORS.lightning.body;
    m.hold = f.hold = strike;
    m.life = f.life = life - strike;
    job.slots.fill(-1);
    job.slots[0] = this.bolts.acquire(m, now, true);
    job.gens[0] = this.bolts.genOf(job.slots[0]);
    for (let i = 0; i < job.forks; i++) {
      job.slots[1 + i] = this.bolts.acquire(f, now, true);
      job.gens[1 + i] = this.bolts.genOf(job.slots[1 + i]);
    }
    this.shape(job, true);
  }

  update(dt: number): void {
    for (let i = 0; i < this.jobs.length; i++) {
      const j = this.jobs[i];
      if (!j.active) continue;
      j.t += dt;
      const want = Math.min(j.shapes - 1, Math.floor(j.t / j.interval));
      if (want > j.shape) { j.shape = want; this.shape(j, false); }
      if (j.shape >= j.shapes - 1) j.active = false; // the strips carry the afterglow on their own
    }
  }

  private shape(j: Job, restart: boolean): void {
    rngState = (Math.imul(j.seed, 0x9e3779b1) ^ Math.imul(j.shape + 1, 0x85ebca6b)) | 0;
    const len = Math.hypot(j.tx - j.fx, j.ty - j.fy, j.tz - j.fz);
    displace(mainPts, MAIN_POINTS, j.fx, j.fy, j.fz, j.tx, j.ty, j.tz, len * j.jag);
    this.bolts.setPath(j.slots[0], j.gens[0], mainPts, MAIN_POINTS, restart);
    this.bolts.setWidth(j.slots[0], j.gens[0], j.width * (0.8 + rnd() * 0.5));
    let dx = j.tx - j.fx, dy = j.ty - j.fy, dz = j.tz - j.fz;
    const l = len || 1;
    dx /= l; dy /= l; dz /= l;
    for (let i = 0; i < j.forks; i++) {
      const at = Math.floor((0.12 + 0.68 * rnd()) * (MAIN_POINTS - 1));
      const sx = mainPts[at * 3], sy = mainPts[at * 3 + 1], sz = mainPts[at * 3 + 2];
      // branch direction: the bolt's direction tilted 25°–60° toward a random perpendicular
      let px = rnd() * 2 - 1, py = rnd() * 2 - 1, pz = rnd() * 2 - 1;
      const dot = px * dx + py * dy + pz * dz;
      px -= dx * dot; py -= dy * dot; pz -= dz * dot;
      const pl = Math.hypot(px, py, pz) || 1;
      const tilt = 0.45 + rnd() * 0.6;
      const c = Math.cos(tilt), s = Math.sin(tilt) / pl;
      const bx = dx * c + px * s, by = dy * c + py * s, bz = dz * c + pz * s;
      const fl = len * (0.14 + 0.24 * rnd()) * (1 - (at / MAIN_POINTS) * 0.4);
      displace(forkPts, FORK_POINTS, sx, sy, sz, sx + bx * fl, sy + by * fl, sz + bz * fl, fl * j.jag * 1.4);
      this.bolts.setPath(j.slots[1 + i], j.gens[1 + i], forkPts, FORK_POINTS, restart);
    }
  }
}
