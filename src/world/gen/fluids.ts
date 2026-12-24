// Fluids for the Isle of Quire: the four Strings (river channels carved into the
// terrain), the Scale Terraces pools, hot springs, ponds, the fen, lava, and the
// final per-sample fluid marking. Also emits waterfalls. Pure data, no three.js.

import { clamp, lerp, noise2, yawFromDir } from '../../core/math';
import { FLUID_LAKE, FLUID_SEA, FluidKind, LAKE_LEVEL, type FluidBody, type Waterfall } from '../api';
import {
  DRUMHEAD, FEN, KILN, REEDCROWN, RIVERS, TERRACE_POOLS, TIDE_AMPLITUDE, type P2, type RiverSpec,
} from './layout';
import {
  F_NOPROP, F_POOL, F_RIVER, F_WET, LAYOUT_SEED, NS, Polyline, RES, bearingOf, bump, ringAt, roundCorners,
  siHi, siLo, sstep, wc, type GenCtx,
} from './gen-util';
import {
  CANYON_FLOOR, CRUCIBLE_LAVA_LEVEL, FEN_WATER_LEVEL, RIFT_LAVA_LEVEL, RIFT_LINE, SINKHOLE_DROP, SPRING_LEVELS,
  forDisc,
} from './terrain';

const BED_STEP = 0.5;
/** Height of bank above the bed right beside the water. */
const BANK = 1.25;
const BANK_W = 1.6;
/** Sea samples are marked up to the high-tide line so that the tide can cover the beach. */
export const SEA_MARK_HEIGHT = TIDE_AMPLITUDE + 0.1;

export interface RiverFall { s: number; x: number; z: number; top: number; bottom: number; dirX: number; dirZ: number }

export interface RiverCourse {
  spec: RiverSpec;
  /** 1-based river number (riverId in the grid). */
  index: number;
  /** Actual channel centre-line (layout polyline with rounded corners and local detours). */
  poly: Polyline;
  halfW: number;
  depth: number;
  /** Bed height every BED_STEP metres along the centre-line. */
  bed: Float32Array;
  falls: RiverFall[];
  /** Arclength range that is actually carved (the South String is interrupted by the terrace pools). */
  s0: number; s1: number;
}

/** A still body with one flat level: pool, pond, spring, fen, lava. */
export interface FlatBody { name: string; kind: FluidKind; level: number }

export interface FluidPlan {
  rivers: RiverCourse[];
  flats: FlatBody[];
  waterfalls: Waterfall[];
  /** Bed of the North String beside the Voice stack. */
  stackBed: number;
}

interface Knot { s: number; v: number }
const knotAt = (k: Knot[], s: number): number => {
  if (s <= k[0].s) return k[0].v;
  for (let i = 1; i < k.length; i++) {
    if (s <= k[i].s) {
      const a = k[i - 1], b = k[i];
      return b.s === a.s ? b.v : a.v + ((b.v - a.v) * (s - a.s)) / (b.s - a.s);
    }
  }
  return k[k.length - 1].v;
};

interface CourseCfg {
  /** Bed height at each layout vertex. */
  beds: number[];
  /** Valley wall slope (rise per metre) and floor strip width at each layout vertex. */
  wall: number[];
  strip: number[];
  falls: Array<{ at: P2; top: number; bottom: number }>;
  reach: number;
  /** If set, the river stays high and falls into the sea from this bed height at the coast cliff. */
  seaFall?: number;
}

const START_BED = (depth: number): number => LAKE_LEVEL - depth - 0.1;

/** Points of the layout polyline, extended past the coast and bent around the Voice stack. */
function coursePoints(spec: RiverSpec): P2[] {
  const pts = spec.points.map((p) => ({ x: p.x, z: p.z }));
  const n = pts.length;
  const a = pts[n - 2], b = pts[n - 1];
  const l = Math.hypot(b.x - a.x, b.z - a.z);
  pts.push({ x: b.x + ((b.x - a.x) / l) * 26, z: b.z + ((b.z - a.z) / l) * 26 });
  if (spec.id !== 'north') return roundCorners(pts, 8);

  // The Voice stack stands on the layout line: swing the channel round its east side.
  const v = REEDCROWN.voiceSpire;
  const clearR = 17.5;
  const dense: P2[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p = pts[i], q = pts[i + 1];
    const len = Math.hypot(q.x - p.x, q.z - p.z);
    const m = Math.max(1, Math.round(len / 3));
    for (let j = 0; j < m; j++) dense.push({ x: lerp(p.x, q.x, j / m), z: lerp(p.z, q.z, j / m) });
  }
  dense.push(pts[pts.length - 1]);
  const out: P2[] = [];
  for (let i = 0; i < dense.length; i++) {
    const p = dense[i];
    const dx = p.x - v.x, dz = p.z - v.z;
    const d = Math.hypot(dx, dz);
    const near = d < clearR + 16;
    if (near) {
      // Push out to a circle round the stack, always on the east side, with a soft lead-in.
      const want = lerp(clearR, d, sstep(clearR, clearR + 16, d));
      const nd = Math.max(d, want);
      let ux = dx / (d || 1), uz = dz / (d || 1);
      if (ux < 0.25) { ux = Math.max(ux, 0.25); const s = Math.hypot(ux, uz); ux /= s; uz /= s; }
      out.push({ x: v.x + ux * nd, z: v.z + uz * nd });
    } else if (i === 0 || i === dense.length - 1 || i % 4 === 0) {
      out.push(p);
    }
  }
  return out;
}

function projectOnto(poly: Polyline, p: P2): number {
  return poly.project(p.x, p.z);
}

function buildCourse(ctx: GenCtx, spec: RiverSpec, index: number, pts: P2[], knots: Knot[], falls: RiverFall[], s0: number, s1: number): RiverCourse {
  const poly = new Polyline(pts);
  const n = Math.floor(poly.length / BED_STEP) + 2;
  const bed = new Float32Array(n);
  let run = Infinity;
  for (let k = 0; k < n; k++) {
    const s = k * BED_STEP;
    const x = poly.xAt(s), z = poly.zAt(s);
    let v = knotAt(knots, s);
    const r = Math.hypot(x, z);
    const b = bearingOf(x, z);
    // Never sit above the land the channel is cut into (lake and sea excepted).
    if (r > ringAt(ctx.shoreRing, b) + 3 && r < ringAt(ctx.coastRing, b) - 3) {
      const i = siLo(z) * RES + siLo(x);
      const t = Math.min(ctx.h[i], ctx.h[i - 1], ctx.h[i - RES], ctx.h[i - RES - 1]);
      if (t - 0.35 < v) v = t - 0.35;
    }
    if (v < run) run = v;
    bed[k] = run;
  }
  return { spec, index, poly, halfW: spec.width * 0.5, depth: spec.depth, bed, falls, s0, s1 };
}

export const bedAt = (c: RiverCourse, s: number): number => {
  const f = clamp(s / BED_STEP, 0, c.bed.length - 1.001);
  const k = Math.floor(f);
  return c.bed[k] + (c.bed[k + 1] - c.bed[k]) * (f - k);
};

function vertexKnots(poly: Polyline, spec: RiverSpec, values: number[], endValue: number): Knot[] {
  const k: Knot[] = [];
  for (let i = 0; i < spec.points.length; i++) k.push({ s: projectOnto(poly, spec.points[i]), v: values[i] });
  k[0].s = 0;
  k.push({ s: poly.length, v: endValue });
  // Projection can reorder close vertices on bent courses: keep them increasing.
  for (let i = 1; i < k.length; i++) if (k[i].s <= k[i - 1].s) k[i].s = k[i - 1].s + 0.01;
  return k;
}

function withFalls(poly: Polyline, base: Knot[], falls: Array<{ s: number; top: number; bottom: number }>, out: RiverFall[]): Knot[] {
  let k = base.slice();
  const dir = { x: 0, z: 0 };
  for (const f of falls) {
    k = k.filter((q) => q.s < f.s - 1.6 || q.s > f.s + 1.9);
    k.push({ s: f.s - 1.2, v: f.top }, { s: f.s + 1.4, v: f.bottom });
    poly.tangentAt(f.s, dir);
    out.push({ s: f.s, x: poly.xAt(f.s), z: poly.zAt(f.s), top: f.top, bottom: f.bottom, dirX: dir.x, dirZ: dir.z });
  }
  k.sort((a, b) => a.s - b.s);
  return k;
}

const CFG: Record<string, CourseCfg> = {
  north: {
    beds: [0, 30.75, 30.2, 15.3, 15.0, 14.6, 14.2], wall: [0.4, 0.45, 2.6, 5, 5, 5, 5], strip: [3, 3, 3.5, 4, 4, 4, 4],
    falls: [{ at: REEDCROWN.tremoloFalls, top: 29.9, bottom: 15.5 }], reach: 40, seaFall: 14.2,
  },
  east: {
    beds: [0, 30.6, 29.8, 22.4, 9, -2.2], wall: [0.4, 0.5, 1.7, 1.9, 1.6, 1.0], strip: [3, 3, 2.5, 2.5, 3, 4],
    falls: [{ at: { x: 200.9, z: -108 }, top: 28.4, bottom: 23.6 }, { at: { x: 245.3, z: -123.5 }, top: 18.5, bottom: 12.5 }], reach: 46,
  },
  west: {
    beds: [0, 30.7, 30.2, 29.6, 29.0, 28.4], wall: [0.4, 0.5, 1.3, 2.6, 2.6, 2.6], strip: [3, 3, 3, 2.5, 2.5, 2.5],
    falls: [], reach: 40, seaFall: 27.8,
  },
};

const wallAt = (k: Knot[], s: number): number => knotAt(k, s);

/** Carve one course into the terrain and record its water surface. */
function carveCourse(ctx: GenCtx, c: RiverCourse, wall: Knot[], strip: Knot[], reach: number): void {
  const H = ctx.h, F = ctx.flags;
  ctx.dist.fill(1e9);
  const [x0, z0, x1, z1] = c.poly.rasterise(ctx, reach);
  const hw = c.halfW;
  for (let iz = z0; iz <= z1; iz++) {
    const z = wc(iz);
    for (let ix = x0; ix <= x1; ix++) {
      const i = iz * RES + ix;
      const d = ctx.dist[i];
      if (d > reach) continue;
      const s = ctx.param[i];
      if (s < c.s0 || s > c.s1) continue;
      // Square off the carved range so the ends do not bulge.
      if ((s <= c.s0 + 0.01 || s >= c.s1 - 0.01) && d > 0.01) continue;
      const x = wc(ix);
      const r = Math.hypot(x, z);
      const b = bearingOf(x, z);
      if (r < ringAt(ctx.shoreRing, b) - 1) continue; // inside the lake
      const bed = bedAt(c, s);
      const fw = knotAt(strip, s);
      let env: number;
      if (d <= hw) env = bed;
      else if (d <= hw + BANK_W) env = bed + BANK * sstep(hw, hw + BANK_W, d);
      else if (d <= hw + BANK_W + fw) env = bed + BANK + 0.1 * (d - hw - BANK_W);
      else {
        const q = d - (hw + BANK_W + fw);
        const S = wallAt(wall, s);
        // Ease into the wall over the first couple of metres.
        env = bed + BANK + 0.1 * fw + S * (q - 1.2 * (1 - Math.exp(-q / 1.2)));
      }
      const sea = r > ringAt(ctx.coastRing, b) - 5 && H[i] < 0.4;
      if (d <= hw + BANK_W) {
        if (!(sea && H[i] < env)) H[i] = env;
        F[i] |= F_RIVER | F_NOPROP;
      } else if (env < H[i]) {
        H[i] = env;
      } else if (d <= hw + 4.6 && !sea && H[i] < bed + c.depth + 0.35) {
        H[i] = bed + c.depth + 0.35;
      }
      if (d <= hw + 2.6) {
        ctx.riverLevel[i] = bed + c.depth;
        ctx.riverId[i] = c.index;
        if (d > hw) F[i] |= F_WET;
      }
    }
  }
}

const SOUTH_UPPER: P2[] = [{ x: 0, z: 92 }, { x: 0, z: 117.6 }];
const southCreek = (): P2[] => {
  const last = TERRACE_POOLS[TERRACE_POOLS.length - 1];
  return roundCorners([{ x: last.x + 0.5, z: last.z + last.halfLength + 1.4 }, { x: 9.5, z: 333 }, { x: 11.9, z: 339.8 }, { x: 0, z: 364 }, { x: -12, z: 388 }], 6);
};

/**
 * Centre-lines of the channels as carved (they differ a little from the layout: corners are
 * rounded and the North String swings round the Voice stack). The South String is two reaches,
 * with the terrace pools between them. Independent of the seed.
 */
export function getRiverCourses(): Array<{ id: string; name: string; points: P2[] }> {
  const out: Array<{ id: string; name: string; points: P2[] }> = [];
  for (const spec of RIVERS) {
    if (spec.id === 'south') {
      out.push({ id: 'south', name: spec.name, points: SOUTH_UPPER.slice() });
      out.push({ id: 'south-creek', name: spec.name, points: southCreek() });
    } else out.push({ id: spec.id, name: spec.name, points: coursePoints(spec) });
  }
  return out;
}

/** Carve the four Strings. Must run after the island is shaped and before pools and pits. */
export function carveRivers(ctx: GenCtx): FluidPlan {
  const plan: FluidPlan = { rivers: [], flats: [], waterfalls: [], stackBed: 8 };

  for (let ri = 0; ri < RIVERS.length; ri++) {
    const spec = RIVERS[ri];
    const index = ri + 1;
    if (spec.id === 'south') {
      // Upstream reach: lake to the first pool, ending in a short chute.
      const upPts = SOUTH_UPPER.slice();
      const upKnots: Knot[] = [{ s: 0, v: START_BED(spec.depth) }, { s: 20.5, v: 30.9 }, { s: 24.2, v: 27.5 }, { s: 25.6, v: 27.4 }];
      const up = buildCourse(ctx, spec, index, upPts, upKnots, [], 0, 25.6);
      const cw: Knot[] = [{ s: 0, v: 0.5 }], cs: Knot[] = [{ s: 0, v: 3 }];
      carveCourse(ctx, up, cw, cs, 26);
      plan.rivers.push(up);
      // Downstream reach: from below the last pool's lip out to sea (a tidal creek).
      const dnPts = southCreek();
      const dnPoly = new Polyline(dnPts);
      const dnKnots: Knot[] = [{ s: 0, v: -0.75 }, { s: dnPoly.length, v: -2.6 }];
      const dn = buildCourse(ctx, spec, index, dnPts, dnKnots, [], 0, dnPoly.length);
      carveCourse(ctx, dn, [{ s: 0, v: 0.35 }], [{ s: 0, v: 5 }], 30);
      plan.rivers.push(dn);
      continue;
    }
    const cfg = CFG[spec.id];
    const pts = coursePoints(spec);
    const poly = new Polyline(pts);
    const beds = cfg.beds.slice();
    beds[0] = START_BED(spec.depth);
    const falls: Array<{ s: number; top: number; bottom: number }> = cfg.falls.map((f) => ({ s: projectOnto(poly, f.at), top: f.top, bottom: f.bottom }));
    let endBed = -2.6;
    if (cfg.seaFall !== undefined) {
      // The String stays high and drops off the sea cliff.
      let sc = poly.length - 30;
      for (let s = poly.length * 0.6; s < poly.length; s += 0.5) {
        const x = poly.xAt(s), z = poly.zAt(s);
        if (Math.hypot(x, z) >= ringAt(ctx.coastRing, bearingOf(x, z)) - 11) { sc = s; break; }
      }
      falls.push({ s: sc, top: cfg.seaFall, bottom: -1.6 });
      endBed = -2.8;
    }
    const outFalls: RiverFall[] = [];
    let knots = vertexKnots(poly, spec, beds, endBed);
    if (cfg.seaFall !== undefined) knots = knots.filter((_k, i) => i < spec.points.length - 1 || i === knots.length - 1);
    knots = withFalls(poly, knots, falls, outFalls);
    const c = buildCourse(ctx, spec, index, pts, knots, outFalls, 0, poly.length);
    const wallK = vertexKnots(poly, spec, cfg.wall, cfg.wall[cfg.wall.length - 1]);
    const stripK = vertexKnots(poly, spec, cfg.strip, cfg.strip[cfg.strip.length - 1]);
    carveCourse(ctx, c, wallK, stripK, cfg.reach);
    plan.rivers.push(c);
    if (spec.id === 'north') {
      const v = REEDCROWN.voiceSpire;
      plan.stackBed = bedAt(c, projectOnto(poly, v));
    }
  }

  // Waterfalls on the rivers.
  for (const c of plan.rivers) {
    for (const f of c.falls) {
      plan.waterfalls.push({
        x: f.x + f.dirX * 0.4, z: f.z + f.dirZ * 0.4,
        topY: f.top + c.depth, bottomY: Math.max(f.bottom + c.depth, 0),
        width: c.spec.width, yaw: yawFromDir(f.dirX, f.dirZ),
      });
    }
  }
  return plan;
}

// ---------------------------------------------------------------------------
// Basins: pools, springs
// ---------------------------------------------------------------------------

function addFlat(plan: FluidPlan, name: string, kind: FluidKind, level: number): number {
  plan.flats.push({ name, kind, level });
  return plan.flats.length; // poolId
}

/**
 * Set a basin into the terrain. `sd(x, z)` is the signed distance to the water's edge (positive outside).
 * The bed is flat, rising to a lip just above the water; outside the lip the ground blends back.
 */
function basin(
  ctx: GenCtx, poolId: number, level: number, depth: number, inner: number, lipH: number,
  x0: number, z0: number, x1: number, z1: number,
  sd: (x: number, z: number) => number, notch: ((x: number, z: number) => number) | null,
): void {
  const H = ctx.h, F = ctx.flags;
  const ia = siLo(x0), ib = siHi(x1), ja = siLo(z0), jb = siHi(z1);
  for (let iz = ja; iz <= jb; iz++) {
    const z = wc(iz);
    for (let ix = ia; ix <= ib; ix++) {
      const x = wc(ix);
      const d = sd(x, z);
      if (d > 4.5) continue;
      const i = iz * RES + ix;
      let lip = level + lipH;
      if (notch) lip = lerp(lip, level - 0.14, notch(x, z));
      const bed = level - depth;
      if (d <= -inner) H[i] = bed;
      else if (d <= 0.8) H[i] = lerp(bed, lip, sstep(-inner, 0.8, d));
      else if (d <= 2.0) H[i] = lip;
      else H[i] = lerp(lip, H[i], sstep(2.0, 4.5, d));
      if (d <= 2.0) {
        ctx.poolId[i] = poolId;
        ctx.poolLevel[i] = level;
        F[i] |= F_POOL | F_NOPROP;
        ctx.riverId[i] = 0;
      }
    }
  }
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
const LIP_DROP = 25;
const LIP_POW = 2.2;
const BACK_OFF = 13.7;

/** Signed distance (positive outside) to terrace pool `i`'s crescent. */
export function terracePoolSd(i: number, x: number, z: number): number {
  const p = TERRACE_POOLS[i];
  const u = x - p.x;
  const a = Math.abs(u) / p.halfWidth;
  const lipZ = p.z + p.halfLength - LIP_DROP * Math.pow(a, LIP_POW);
  const dLip = (LIP_DROP * LIP_POW * Math.pow(a, LIP_POW - 1)) / p.halfWidth;
  const backZ = p.z - BACK_OFF - 4 * a * a;
  const dBack = (8 * a) / p.halfWidth;
  const s1 = (z - lipZ) / Math.sqrt(1 + dLip * dLip);
  const s2 = (backZ - z) / Math.sqrt(1 + dBack * dBack);
  const s3 = Math.abs(u) - p.halfWidth;
  return Math.max(s1, s2, s3);
}

/** The Scale Terraces pools and the hot springs. Runs after the rivers. */
export function buildPools(ctx: GenCtx, plan: FluidPlan): void {
  const south = RIVERS.find((r) => r.id === 'south')!;
  // Downstream first, so each higher pool's lip wall falls into the pool below it.
  const ids: number[] = [];
  for (let i = 0; i < TERRACE_POOLS.length; i++) ids.push(addFlat(plan, `Scale Pool ${ROMAN[i]}`, FluidKind.Water, TERRACE_POOLS[i].level));
  for (let i = TERRACE_POOLS.length - 1; i >= 0; i--) {
    const p = TERRACE_POOLS[i];
    basin(
      ctx, ids[i], p.level, 1.0, 2.6, 0.3,
      p.x - p.halfWidth - 6, p.z - BACK_OFF - 10, p.x + p.halfWidth + 6, p.z + p.halfLength + 6,
      (x, z) => terracePoolSd(i, x, z),
      (x, z) => (z > p.z ? bump(x - p.x, 2.4, 4.4) : 0),
    );
    const below = i + 1 < TERRACE_POOLS.length ? TERRACE_POOLS[i + 1].level : 0;
    plan.waterfalls.push({ x: p.x, z: p.z + p.halfLength + 2.4, topY: p.level, bottomY: below, width: 7, yaw: yawFromDir(0, 1) });
  }
  // The South String's chute into the first pool.
  plan.waterfalls.push({ x: 0, z: 115.2, topY: 30.9 + south.depth, bottomY: TERRACE_POOLS[0].level, width: south.width, yaw: yawFromDir(0, 1) });

  // Hot springs: three small pools stepping down the foot of the summit massif.
  for (let k = 0; k < REEDCROWN.hotSprings.length; k++) {
    const s = REEDCROWN.hotSprings[k];
    const level = SPRING_LEVELS[k];
    const id = addFlat(plan, ['Middle Hot Spring', 'Lower Hot Spring', 'Upper Hot Spring'][k], FluidKind.Spring, level);
    basin(ctx, id, level, 0.75, Math.min(2.4, s.r * 0.5), 0.25, s.x - s.r - 6, s.z - s.r - 6, s.x + s.r + 6, s.z + s.r + 6,
      (x, z) => Math.hypot(x - s.x, z - s.z) - s.r, null);
  }
}

/** Register the still bodies whose basins the terrain stage cut: sinkholes, fen, rift, Crucible. */
export function registerPitFluids(ctx: GenCtx, plan: FluidPlan): void {
  const F = ctx.flags;
  for (let k = 0; k < DRUMHEAD.sinkholes.length; k++) {
    const p = DRUMHEAD.sinkholes[k];
    const level = CANYON_FLOOR - SINKHOLE_DROP;
    const id = addFlat(plan, k === 0 ? 'East Sinkhole' : 'West Sinkhole', FluidKind.Water, level);
    forDisc(p.x, p.z, p.r + 10, (i) => { ctx.poolId[i] = id; ctx.poolLevel[i] = level; });
  }
  {
    const id = addFlat(plan, 'Sighing Fen', FluidKind.Water, FEN_WATER_LEVEL);
    forDisc(FEN.x, FEN.z, FEN.r + 10, (i) => {
      if ((F[i] & F_WET) !== 0 && ctx.poolId[i] === 0 && ctx.riverId[i] === 0) { ctx.poolId[i] = id; ctx.poolLevel[i] = FEN_WATER_LEVEL; }
    });
  }
  {
    const id = addFlat(plan, 'Kiln Rift', FluidKind.Lava, RIFT_LAVA_LEVEL);
    ctx.dist.fill(1e9);
    const [x0, z0, x1, z1] = RIFT_LINE.rasterise(ctx, 9);
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const i = iz * RES + ix;
        if (ctx.dist[i] <= 8.6) { ctx.poolId[i] = id; ctx.poolLevel[i] = RIFT_LAVA_LEVEL; }
      }
    }
  }
  {
    const c = KILN.crucible;
    const id = addFlat(plan, 'The Crucible', FluidKind.Lava, CRUCIBLE_LAVA_LEVEL);
    forDisc(c.x, c.z, c.r + 1.5, (i) => { ctx.poolId[i] = id; ctx.poolLevel[i] = CRUCIBLE_LAVA_LEVEL; });
  }
}

// ---------------------------------------------------------------------------
// Final marking
// ---------------------------------------------------------------------------

const FIRST_RIVER_BODY = 3;

/** Fill fluidBody / fluidLevel and return the body list. Runs after pads and paths, when the terrain is final. */
export function markFluids(ctx: GenCtx, plan: FluidPlan): FluidBody[] {
  const H = ctx.h, body = ctx.fluidBody, level = ctx.fluidLevel;
  const bodies: FluidBody[] = [
    { id: FLUID_SEA, kind: FluidKind.Water, name: 'The Sea', offset: 0, flat: true, flowX: 0, flowZ: 0 },
    { id: FLUID_LAKE, kind: FluidKind.Water, name: 'The Bowl', offset: 0, flat: true, flowX: 0, flowZ: 0 },
  ];
  for (const spec of RIVERS) {
    const a = spec.points[0], b = spec.points[spec.points.length - 1];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    bodies.push({ id: bodies.length + 1, kind: FluidKind.Water, name: spec.name, offset: 0, flat: false, flowX: (b.x - a.x) / l, flowZ: (b.z - a.z) / l });
  }
  const firstFlat = bodies.length + 1;
  for (const f of plan.flats) bodies.push({ id: bodies.length + 1, kind: f.kind, name: f.name, offset: 0, flat: true, flowX: 0, flowZ: 0 });

  body.fill(0);
  level.fill(0);
  for (let iz = 0; iz < RES; iz++) {
    const z = wc(iz);
    for (let ix = 0; ix < RES; ix++) {
      const i = iz * RES + ix;
      const h = H[i];
      const pid = ctx.poolId[i];
      if (pid > 0 && h < ctx.poolLevel[i] - 0.015) {
        body[i] = firstFlat + pid - 1;
        level[i] = ctx.poolLevel[i];
        continue;
      }
      const rid = ctx.riverId[i];
      if (rid > 0) {
        const rl = ctx.riverLevel[i];
        if (rl > h + 0.02 && rl > SEA_MARK_HEIGHT) {
          body[i] = FIRST_RIVER_BODY + rid - 1;
          level[i] = rl;
        }
      }
      if (h < LAKE_LEVEL) {
        const x = wc(ix);
        const r2 = x * x + z * z;
        if (r2 < 112 * 112) {
          const r = Math.sqrt(r2);
          if (r < ringAt(ctx.shoreRing, bearingOf(x, z)) + 5) { body[i] = FLUID_LAKE; level[i] = LAKE_LEVEL; }
        }
      }
    }
  }

  // The sea: everything below the high-tide line that connects to the open water at the map edge.
  const queue = new Int32Array(NS);
  let qh = 0, qt = 0;
  const push = (i: number): void => {
    if (body[i] === 0 && H[i] < SEA_MARK_HEIGHT) { body[i] = FLUID_SEA; level[i] = 0; queue[qt++] = i; }
  };
  for (let k = 0; k < RES; k++) { push(k); push((RES - 1) * RES + k); push(k * RES); push(k * RES + RES - 1); }
  while (qh < qt) {
    const i = queue[qh++];
    const ix = i % RES, iz = (i - ix) / RES;
    if (ix > 0) push(i - 1);
    if (ix < RES - 1) push(i + 1);
    if (iz > 0) push(i - RES);
    if (iz < RES - 1) push(i + RES);
  }
  return bodies;
}

/** Roughen the fen's water mosaic a little along its margins so reeds have somewhere to stand. */
export function fenMargin(x: number, z: number): number {
  return noise2(x / 9, z / 9, LAYOUT_SEED + 55);
}

