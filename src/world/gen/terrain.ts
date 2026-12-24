// Terrain shaping for the Isle of Quire: island outline, caldera, lake bed and
// every region's landforms. Works on the height grid in GenCtx; no three.js.
//
// The big shapes are designed (fixed by layout.ts and LAYOUT_SEED); the world
// seed only changes small detail noise.

import { clamp, clamp01, fbm2, hash32, lerp, noise2, ridged2 } from '../../core/math';
import { LAKE_LEVEL } from '../api';
import {
  BELLOWS, CLAPPER_ROCK, CODA_POINT, DESCANT_RIDGE, DRUMHEAD, FEN, HUB, HUSH_GROVE, KILN, LAKE_BED,
  REEDCROWN, REST, TERRACE_POOLS, TINES, polar, type P2,
} from './layout';
import {
  F_LAVA, F_NOPROP, F_POOL, F_PROTECT, F_RIVER, F_WET, HALF, LAYOUT_SEED, Polyline, RES, RING_N,
  bearingOf, bump, cellOut, cellular, degDiff, h01, h01b, ringAt, ringTable, siHi, siLo, smin, sstep, wc,
  type GenCtx,
} from './gen-util';

const LS = LAYOUT_SEED;

// ---------------------------------------------------------------------------
// Designed constants shared with the other generation stages
// ---------------------------------------------------------------------------

/** One flat lava level for the whole rift. */
export const RIFT_LAVA_LEVEL = 33;
export const RIFT_BANK = RIFT_LAVA_LEVEL + KILN.riftDepth;
export const CRUCIBLE_LAVA_LEVEL = 25;
export const CRUCIBLE_ISLET_TOP = CRUCIBLE_LAVA_LEVEL + 3;
export const FEN_WATER_LEVEL = 2.35;
/** Water levels of the three hot springs (layout order): they step down the foot of the summit massif. */
export const SPRING_LEVELS = [61, 59.5, 70];
/** Height of the Reedcrown plateau where the inner wall tops out. */
export const REEDCROWN_PLATEAU = 59;
export const CANYON_FLOOR = DRUMHEAD.canyonFloor + 0.5;
export const SINKHOLE_DROP = 3.2;
export const QUARRY_BENCHES = 3;

export interface MesaSpec {
  name: string;
  x: number; z: number; rx: number; rz: number; rot: number; top: number;
  /** Outline irregularity in metres (0 = perfect ellipse). */
  wobble: number;
}

/** Every mesa-like block in Drumhead: the round main mesa, the layout's six, and the two blocks the canyons are cut into. */
export const MESAS: MesaSpec[] = [
  { name: 'Drumhead Mesa', x: DRUMHEAD.mesa.x, z: DRUMHEAD.mesa.z, rx: DRUMHEAD.mesa.r, rz: DRUMHEAD.mesa.r, rot: 0, top: DRUMHEAD.mesa.top, wobble: 0 },
  ...DRUMHEAD.mesas.map((m, i) => ({ name: `mesa${i}`, x: m.x, z: m.z, rx: m.rx, rz: m.rz, rot: m.rot, top: m.top, wobble: 2.2 })),
  // The Knuckles: a long block split lengthwise by a boulder-choked canyon.
  { name: 'knuckles', x: DRUMHEAD.knuckles.x, z: DRUMHEAD.knuckles.z, rx: 47, rz: 27, rot: 0.419, top: 57, wobble: 2.6 },
  // The block the Voice's slot canyon is cut into.
  { name: 'voiceBlock', x: -332, z: -98, rx: 38, rz: 30, rot: 0.15, top: 61, wobble: 2.6 },
  // Lesser buttes that thicken the maze.
  { name: 'butte0', x: -180, z: 66, rx: 12, rz: 15, rot: 0.4, top: 55, wobble: 1.6 },
  { name: 'butte1', x: -262, z: 66, rx: 10, rz: 13, rot: -0.5, top: 56, wobble: 1.6 },
  { name: 'butte2', x: -176, z: -112, rx: 11, rz: 9, rot: 0.2, top: 54, wobble: 1.6 },
];

const KN_AXIS = { x: 0.9135, z: 0.4067 }; // along the Knuckles canyon, pointing toward the lake
/** Centre-line of the Knuckles canyon (outer end first). */
export const KNUCKLES_LINE: P2[] = (() => {
  const out: P2[] = [];
  for (let u = -62; u <= 62; u += 4) {
    const w = 5.5 * Math.sin(u / 12.5) * bump(u, 30, 62);
    out.push({
      x: DRUMHEAD.knuckles.x + KN_AXIS.x * u - KN_AXIS.z * w,
      z: DRUMHEAD.knuckles.z + KN_AXIS.z * u + KN_AXIS.x * w,
    });
  }
  return out;
})();
export const KNUCKLES_HALF_WIDTH = 7.5;

/** Centre-line of the dead-end slot canyon to the Drumhead Voice (entrance first). */
export const VOICE_SLOT_LINE: P2[] = [
  { x: -280, z: -108 }, { x: -292, z: -104 }, { x: -303, z: -98.5 }, { x: -315, z: -97 }, { x: -326, z: -92.5 },
  { x: DRUMHEAD.voice.x, z: DRUMHEAD.voice.z },
];
export const VOICE_SLOT_HALF_WIDTH = 2.9;
export const VOICE_CHAMBER_RADIUS = 9.5;

const BELLOWS_DIR = (() => { const l = Math.hypot(BELLOWS.x, BELLOWS.z); return { x: BELLOWS.x / l, z: BELLOWS.z / l }; })();
/** Bellows gorge centre-line: inner (dead) end to the mouth. */
export const BELLOWS_LINE: [P2, P2] = [
  { x: BELLOWS.x - BELLOWS_DIR.x * BELLOWS.gorgeLength * 0.5, z: BELLOWS.z - BELLOWS_DIR.z * BELLOWS.gorgeLength * 0.5 },
  { x: BELLOWS.x + BELLOWS_DIR.x * (BELLOWS.gorgeLength * 0.5 + 8), z: BELLOWS.z + BELLOWS_DIR.z * (BELLOWS.gorgeLength * 0.5 + 8) },
];

/** Rift centre-line, and the same line extended so terraces can be measured from it everywhere in Kiln. */
export const RIFT_LINE = new Polyline(KILN.rift);
const RIFT_EXT = (() => {
  const p = KILN.rift, n = p.length;
  const ext = (a: P2, b: P2, len: number): P2 => {
    const l = Math.hypot(a.x - b.x, a.z - b.z);
    return { x: a.x + ((a.x - b.x) / l) * len, z: a.z + ((a.z - b.z) / l) * len };
  };
  return new Polyline([ext(p[0], p[1], 150), ...p, ext(p[n - 1], p[n - 2], 150)]);
})();

/** Terrace edges, in metres east of the rift centre-line, and the drop at each. */
const TERRACE_EDGES = [-16, 16, 44, 73, 101, 127];
const TERRACE_DROPS = [RIFT_BANK + 7 - RIFT_BANK, KILN.terraceStep, KILN.terraceStep, KILN.terraceStep, KILN.terraceStep, KILN.terraceStep];
const KILN_RIM_TOP = RIFT_BANK + 7;

// ---------------------------------------------------------------------------
// Ring tables: coast radius, lake shore radius, beachiness per bearing
// ---------------------------------------------------------------------------

const COAST_PTS: Array<[number, number]> = [
  [0, 356], [9, 347], [18, 352], [28, 357], [38, 358], [46, 373], [54, 357], [62, 351], [70, 353], [80, 357], [90, 357],
  [106, 361], [120, 352], [132, 346], [141, 344], [152, 346], [164, 349], [172, 345], [180, 337], [188, 345], [200, 350],
  [212, 345], [226, 331], [240, 348], [248, 362], [254, 372], [260, 366], [264, 359], [270, 367], [279, 373], [285, 377],
  [292, 367], [300, 357], [308, 355], [316, 369], [324, 355], [335, 352], [348, 356],
];
const SHORE_PTS: Array<[number, number]> = [
  [0, 97], [6, 96], [25, 102], [45, 93], [60, 98], [72, 96], [95, 103], [118, 92], [140, 99], [160, 91], [180, 95],
  [200, 101], [215, 98], [225, 99], [240, 93], [262, 96], [285, 103], [305, 92], [325, 100], [345, 91],
];
/** 0 = cliff coast, 1 = beach. */
const BEACH_PTS: Array<[number, number]> = [
  [2, 0], [9, 0.85], [16, 0], [40, 0], [56, 0], [63, 0.35], [70, 0.5], [78, 0.15], [100, 0.12], [118, 0.25], [128, 1],
  [150, 1], [200, 1], [240, 1], [247, 0.5], [252, 0], [270, 0], [300, 0], [330, 0], [352, 0],
];
const COAST_BASE = ringTable(COAST_PTS);
const SHORE_BASE = ringTable(SHORE_PTS);
const BEACH_RING = ringTable(BEACH_PTS);

export function buildRings(ctx: GenCtx): void {
  const coast = new Float32Array(RING_N + 1);
  const shore = new Float32Array(RING_N + 1);
  for (let i = 0; i <= RING_N; i++) {
    const a = (i / RING_N) * Math.PI * 2;
    const cx = Math.sin(a), cz = -Math.cos(a);
    // Designed capes and coves, a fixed wobble, and a little seed-dependent detail.
    coast[i] = COAST_BASE[i] + 5 * noise2(cx * 2.7 + 3.1, cz * 2.7 - 1.7, LS + 1) + 2.2 * noise2(cx * 8 + 9, cz * 8 + 4, ctx.dseed + 1);
    shore[i] = SHORE_BASE[i] + 1.6 * noise2(cx * 6 + 2, cz * 6 + 5, LS + 2);
  }
  coast[RING_N] = coast[0];
  shore[RING_N] = shore[0];
  ctx.coastRing = coast;
  ctx.shoreRing = shore;
}

export const coastRadius = (ctx: GenCtx, bearingDeg: number): number => ringAt(ctx.coastRing, bearingDeg);
export const shoreRadius = (ctx: GenCtx, bearingDeg: number): number => ringAt(ctx.shoreRing, bearingDeg);
export const beachiness = (bearingDeg: number): number => ringAt(BEACH_RING, bearingDeg);

// ---------------------------------------------------------------------------
// Scale Terraces valley helpers (shared with the pool builder)
// ---------------------------------------------------------------------------

const POOL_Z0 = TERRACE_POOLS[0].z;
const POOL_DZ = TERRACE_POOLS[1].z - TERRACE_POOLS[0].z;
const POOL_STEP = TERRACE_POOLS[0].level - TERRACE_POOLS[1].level;
/** Valley axis x and pool half-width, interpolated between pools along z. */
export function valleyAxis(z: number, out: { x: number; hw: number }): void {
  const f = (z - POOL_Z0) / POOL_DZ;
  const n = TERRACE_POOLS.length;
  if (f <= 0) {
    const t = clamp01(-f / 0.6);
    out.x = TERRACE_POOLS[0].x * (1 - t); out.hw = lerp(TERRACE_POOLS[0].halfWidth, 9, t);
  } else if (f >= n - 1) {
    const t = clamp01((f - (n - 1)) / 1.2);
    out.x = lerp(TERRACE_POOLS[n - 1].x, 6, t); out.hw = lerp(TERRACE_POOLS[n - 1].halfWidth, 16, t);
  } else {
    const i = Math.floor(f), t = f - i, s = t * t * (3 - 2 * t);
    out.x = lerp(TERRACE_POOLS[i].x, TERRACE_POOLS[i + 1].x, s);
    out.hw = lerp(TERRACE_POOLS[i].halfWidth, TERRACE_POOLS[i + 1].halfWidth, s);
  }
}
/** Height of the smooth grass ramp the pools are set into, along the valley axis. */
export function valleyRamp(z: number): number {
  let r = TERRACE_POOLS[0].level + 1.0 - (POOL_STEP / POOL_DZ) * (z - POOL_Z0);
  if (z < 118) r += 0.36 * (118 - z);
  return r;
}

// ---------------------------------------------------------------------------
// Stage 1: island base, caldera and lake, region landforms
// ---------------------------------------------------------------------------

const SECT_B = [44, 59, 124, 162, 202, 244, 300, 316];
const SECT_SOFT = 5;
const S_REED = 0, S_NE = 1, S_KILN = 2, S_SE = 3, S_S = 4, S_SW = 5, S_W = 6; // 7: the north-west, Hush Grove's plateau

const bench = (r: number): number => 37 + 3.5 * sstep(125, 146, r);
const easeLin = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return 0.5 * t + 0.5 * t * t * (3 - 2 * t);
};

const SUMMIT = REEDCROWN.summit;
/** Smooth height of the Reedcrown summit massif above the plateau at a point (0 outside it). */
export const MASSIF = { west: 108, east: 72, south: 80, north: 62 };
export function massifRise(x: number, z: number): number {
  const dx = x - SUMMIT.x, dz = z - SUMMIT.z;
  const ax = dx < 0 ? MASSIF.west : MASSIF.east, az = dz > 0 ? MASSIF.south : MASSIF.north;
  const t = Math.sqrt((dx / ax) * (dx / ax) + (dz / az) * (dz / az));
  if (t >= 1) return 0;
  // A dome: gentle on top, steep on the flanks, so trails have room to traverse low down.
  return (SUMMIT.height - REEDCROWN_PLATEAU) * Math.pow(1 - t * t, 1.6);
}

function kilnTerraces(e: number, x: number, z: number): number {
  let h = KILN_RIM_TOP;
  for (let k = 0; k < TERRACE_EDGES.length; k++) {
    const wild = k < 2 ? 0.35 : 1;
    const off = wild * (4.2 * noise2(x / 62 + k * 3.7, z / 62 - k * 1.9, LS + 11) + 1.6 * noise2(x / 17 + k * 5.1, z / 17, LS + 12));
    // In places the riser has collapsed into a ramp that can be walked.
    const rampN = noise2(x / 34 + k * 11.3, z / 34 + k * 7.7, LS + 13);
    const w = lerp(2.4, 17, sstep(0.28, 0.5, rampN));
    const edge = TERRACE_EDGES[k] + off;
    h -= TERRACE_DROPS[k] * sstep(edge - w * 0.5, edge + w * 0.5, e);
  }
  return h;
}

// The lower North String runs in an open vale: the land east of it tilts down to the water,
// and the strip between the summit massif and the north cliffs ramps down to its mouth.
const VALE_A = polar(12, 262), VALE_B = polar(8, 310), VALE_C = polar(10, 420);
/** Floor of the vale beside the lower North String. */
export const VALE_FLOOR = 16.6;
function segDist(px: number, pz: number, a: P2, b: P2): number {
  const ex = b.x - a.x, ez = b.z - a.z;
  const t = clamp01(((px - a.x) * ex + (pz - a.z) * ez) / (ex * ex + ez * ez));
  return Math.hypot(px - a.x - ex * t, pz - a.z - ez * t);
}
/** Upper bound on the terrain height around the lower North String. */
export function valeEnvelope(x: number, z: number): number {
  const dA = segDist(x, z, VALE_A, VALE_B), dB = segDist(x, z, VALE_B, VALE_C);
  const d = Math.min(dA, dB);
  // East or west of the channel?
  const ref = z > VALE_B.z ? VALE_A : VALE_B, to = z > VALE_B.z ? VALE_B : VALE_C;
  const east = (to.x - ref.x) * (z - ref.z) - (to.z - ref.z) * (x - ref.x) > 0;
  const slope = east ? lerp(1.0, 0.33, sstep(-262, -300, z)) : lerp(5, 0.31, sstep(-300, -322, z));
  return VALE_FLOOR + slope * Math.max(0, d - 9);
}

export function shapeIsland(ctx: GenCtx): void {
  const H = ctx.h;
  const ds = ctx.dseed;
  const axis = { x: 0, hw: 0 };
  const sum = SUMMIT;

  const sector = (s: number, r: number, b: number, x: number, z: number): number => {
    switch (s) {
      case S_REED: {
        let h = bench(r) + (REEDCROWN_PLATEAU - 40.5) * sstep(157, 184, r);
        h += 3 * sstep(184, 215, r) * noise2(x / 95, z / 95, LS + 3);
        h -= 8 * sstep(298, 346, r);
        return h + massifRise(x, z);
      }
      case S_NE: {
        let h = bench(r) + 15.5 * sstep(160, 204, r);
        h -= 2 * sstep(210, 262, r);
        h -= 23.5 * sstep(284, 304, r);
        h -= 3.5 * sstep(290, 360, r);
        return h;
      }
      case S_KILN: {
        const wall = bench(r) + (KILN_RIM_TOP - 40.5) * sstep(160, 192, r);
        if (r < 175) return wall;
        RIFT_EXT.project(x, z);
        const e = -RIFT_EXT.projSide * RIFT_EXT.projDist;
        return Math.min(wall, kilnTerraces(e, x, z));
      }
      case S_SE: {
        let h = bench(r) + 7.5 * sstep(160, 200, r);
        h -= 44.8 * sstep(206, 262, r);
        return h;
      }
      case S_S: {
        let h = bench(r) + 5.5 * sstep(160, 200, r);
        h -= 42.5 * easeLin(210, 322, r);
        return h;
      }
      case S_SW: {
        const crest = 50 - 10 * bump(degDiff(b, 225), 4, 15);
        let h = bench(r) + (crest - 40.5) * sstep(160, 204, r);
        h -= (crest - 3.2) * easeLin(210, 306, r);
        return h;
      }
      case S_W: {
        return bench(r) - 2 * sstep(160, 215, r) + 1.0 * sstep(165, 200, r) * noise2(x / 70, z / 70, LS + 4);
      }
      default: {
        let h = bench(r) + 11 * sstep(160, 200, r);
        h -= 5.5 * sstep(215, 340, r);
        return h;
      }
    }
  };

  for (let iz = 0; iz < RES; iz++) {
    const z = wc(iz);
    for (let ix = 0; ix < RES; ix++) {
      const x = wc(ix);
      const i = iz * RES + ix;
      const r = Math.hypot(x, z);
      const b = bearingOf(x, z);
      const coastR = ringAt(ctx.coastRing, b);
      const beach = ringAt(BEACH_RING, b);

      // ---- open sea ----
      if (r >= coastR) {
        const d = r - coastR;
        let f = -lerp(2 + 0.6 * d, 0.06 * d + 0.004 * d * d, beach);
        if (f < -3) f += 0.9 * noise2(x / 31, z / 31, ds + 7);
        if (f < -30) f = -30;
        const m = Math.max(Math.abs(x), Math.abs(z));
        if (m > HALF - 26) f = lerp(f, -30, sstep(HALF - 26, HALF - 3, m));
        H[i] = f;
        continue;
      }

      // ---- lake and shelf ----
      const shoreR = ringAt(ctx.shoreRing, b);
      if (r < shoreR) {
        let h: number;
        if (r < 10.5) h = REST.isletTop;
        else if (r < REST.isletRadius) h = REST.isletTop - (REST.isletTop - LAKE_LEVEL) * ((r - 10.5) / (REST.isletRadius - 10.5));
        else if (r < 22) h = LAKE_LEVEL - (LAKE_LEVEL - LAKE_BED) * sstep(REST.isletRadius, 22, r);
        else if (r < 26) h = LAKE_BED;
        else if (r < 34) h = LAKE_BED + 9.5 * sstep(26, 34, r);
        else {
          const u = (shoreR - r) / (shoreR - 34);
          h = LAKE_LEVEL - (LAKE_LEVEL - LAKE_BED - 9.5) * (1 - Math.pow(1 - u, 1.5));
          h += 0.35 * noise2(x / 13, z / 13, ds + 8) * sstep(0, 0.25, u);
        }
        H[i] = h;
        continue;
      }
      let h: number;
      if (r < 125) {
        const s = r - shoreR;
        h = LAKE_LEVEL + 1.3 * sstep(0, 4, s) + 3.7 * clamp01((s - 4) / (125 - shoreR - 4));
      } else {
        // ---- sector blend ----
        let k = 0;
        while (k < 8 && b >= SECT_B[k]) k++;
        const sA = k % 8;
        const lo = k === 0 ? SECT_B[7] - 360 : SECT_B[k - 1];
        const hi = k === 8 ? SECT_B[0] + 360 : SECT_B[k];
        let wB = 0, sB = sA;
        if (b - lo < SECT_SOFT) { wB = 1 - sstep(-SECT_SOFT, SECT_SOFT, b - lo); sB = (sA + 7) % 8; }
        else if (hi - b < SECT_SOFT) { wB = sstep(-SECT_SOFT, SECT_SOFT, b - hi); sB = (sA + 1) % 8; }
        h = sector(sA, r, b, x, z);
        if (wB > 0) h = lerp(h, sector(sB, r, b, x, z), wB);
        const wReed = (sA === S_REED ? 1 - wB : 0) + (sB === S_REED && sB !== sA ? wB : 0);
        const wWest = (sA === S_W ? 1 - wB : 0) + (sB === S_W && sB !== sA ? wB : 0);
        const wKiln = (sA === S_KILN ? 1 - wB : 0) + (sB === S_KILN && sB !== sA ? wB : 0);

        // ---- Scale Terraces: a broad valley breaching the rim ----
        if (z > 96 && x > -140 && x < 140) {
          valleyAxis(z, axis);
          const d = Math.abs(x - axis.x) - (axis.hw + 6);
          const v = valleyRamp(z) + (d > 0 ? 0.13 * d + 0.008 * d * d : 0);
          h = smin(h, v, 3);
        }

        // ---- Descant Ridge: an arc of high ground on Reedcrown's north-east shoulder ----
        {
          const dx = x - DESCANT_RIDGE.x, dz = z - DESCANT_RIDGE.z;
          if (dx * dx + dz * dz < 75 * 75) {
            const u = dx * 0.848 + dz * 0.53, v = dx * 0.53 - dz * 0.848;
            const wv = v > 0 ? 8 : 15;
            h += 15 * bump(u, 18, 60) * Math.exp(-(v * v) / (wv * wv));
          }
        }

        // ---- the vale of the lower North String ----
        if (wReed > 0 && z < -236 && x > -130 && x < 215) {
          const env = valeEnvelope(x, z);
          if (env < h + 9) h = lerp(h, smin(h, env, 2.5), wReed);
        }

        // ---- Karst towers and hummocks on Reedcrown ----
        if (wReed > 0 && r > 174) {
          const sdx = x - sum.x, sdz = z - sum.z;
          const rho = Math.hypot(sdx, sdz);
          let m = wReed * sstep(176, 192, r) * sstep(coastR - 8, coastR - 24, r);
          m *= sstep(22, 36, rho) * sstep(6.5, 13, ctx.pathClear[i]);
          for (let k = 0; k < REEDCROWN.hotSprings.length; k++) {
            const sp = REEDCROWN.hotSprings[k];
            m *= sstep(sp.r + 8, sp.r + 20, Math.hypot(x - sp.x, z - sp.z));
          }
          if (m > 0.001) {
            const wx = 0.33 * noise2(x / 52, z / 52, LS + 21), wz = 0.33 * noise2(x / 52 + 7.7, z / 52 - 3.3, LS + 22);
            cellular(x / 31 + wx, z / 31 + wz, LS + 20);
            const id = cellOut.id;
            if (h01(id) < 0.78) {
              const R = 0.17 + 0.15 * h01b(id);
              const tall = Math.pow(h01(hash32(id)), 1.5);
              const top = 9 + 25 * tall;
              const f1 = cellOut.f1;
              if (f1 < R) {
                const p = 1 - sstep(R * 0.6, R, f1);
                h += m * p * top * (0.9 + 0.1 * (1 - (f1 / R) * (f1 / R)));
              }
            }
            h += m * 2.4 * (ridged2(x / 26, z / 26, 2, 2, 0.5, LS + 23) - 0.45);
          }
        }

        // ---- detail noise (seed-dependent) ----
        const rough = 0.22 + 0.75 * wReed * sstep(170, 190, r) + 0.2 * wKiln + 0.12 * wWest;
        h += rough * fbm2(x / 15, z / 15, 3, 2, 0.5, ds + 9) * sstep(125, 135, r) * 1.4;

        // ---- coast: cliffs or beach ----
        const D = coastR - r;
        if (D < 150) {
          const cw = 6 + 0.2 * Math.max(h, 0);
          const t = clamp01(D / cw);
          const cliffed = h * (1 - Math.pow(1 - t, 2.2));
          if (beach > 0.001) {
            // Beach, then a hinterland that climbs steadily to the rim.
            let env: number;
            if (D <= 40) env = 0.065 * D + 0.001 * D * D;
            else {
              const u = D - 40;
              env = 4.2 + 0.145 * u + 0.375 * (u - 20 * (1 - Math.exp(-u / 20)));
            }
            // A low dune bar keeps the fen apart from the sea.
            env += 0.9 * bump(D - 27, 3, 9) * bump(degDiff(b, 141), 8, 16);
            const beached = smin(h, env, 1.5);
            h = lerp(cliffed, Math.max(beached, 0), beach);
          } else {
            h = cliffed;
          }
        }
      }
      H[i] = h;
    }
  }

  capes(ctx);
  fenBasin(ctx);
  blendDisc(ctx, HUSH_GROVE.x, HUSH_GROVE.z, 36, 62, (x, z) => HUSH_GROVE.height + 0.9 * noise2(x / 24, z / 24, LS + 30) + 0.25 * noise2(x / 7, z / 7, ds + 31));
  blendDisc(ctx, HUB.center.x, HUB.center.z, HUB.radius + 1.5, HUB.radius + 24, (x, z) => HUB.height + 0.13 * noise2(x / 9, z / 9, ds + 32));
  for (let k = 0; k < REEDCROWN.hotSprings.length; k++) {
    const sp = REEDCROWN.hotSprings[k];
    blendDisc(ctx, sp.x, sp.z, sp.r + 3.5, sp.r + 15, () => SPRING_LEVELS[k] + 0.3);
  }
  for (let m = 0; m < MESAS.length; m++) raiseMesa(ctx, MESAS[m], m);
  carveLine(ctx, new Polyline(KNUCKLES_LINE), KNUCKLES_HALF_WIDTH, CANYON_FLOOR, 5.5, 26, 0);
  carveLine(ctx, new Polyline(VOICE_SLOT_LINE), VOICE_SLOT_HALF_WIDTH, CANYON_FLOOR + 0.3, 9, 12, 0);
  carveDisc(ctx, DRUMHEAD.voice.x, DRUMHEAD.voice.z, VOICE_CHAMBER_RADIUS, CANYON_FLOOR + 0.3, 9);
  carveLine(ctx, new Polyline(BELLOWS_LINE), BELLOWS.gorgeWidth * 0.5, BELLOWS.floor, 6, 14, 0);
  tines(ctx);
  summitCap(ctx);
}

/** Headland knobs at Coda Point and Clapper Rock. */
function capes(ctx: GenCtx): void {
  const H = ctx.h;
  const knobs = [
    { x: CODA_POINT.x * 1.045, z: CODA_POINT.z * 1.045, r: 20, add: 9 },
    { x: CLAPPER_ROCK.x * 1.05, z: CLAPPER_ROCK.z * 1.05, r: 17, add: 13 },
  ];
  for (const k of knobs) {
    forDisc(k.x, k.z, k.r, (i, d) => {
      if (H[i] > 8) H[i] += k.add * (1 - sstep(k.r * 0.25, k.r, d)) * sstep(8, 20, H[i]);
    });
  }
}

/** Iterate samples within `radius` of a point: fn(index, distance, x, z). */
export function forDisc(cx: number, cz: number, radius: number, fn: (i: number, d: number, x: number, z: number) => void): void {
  const ix0 = siLo(cx - radius), ix1 = siHi(cx + radius), iz0 = siLo(cz - radius), iz1 = siHi(cz + radius);
  const r2 = radius * radius;
  for (let iz = iz0; iz <= iz1; iz++) {
    const z = wc(iz), dz = z - cz;
    for (let ix = ix0; ix <= ix1; ix++) {
      const x = wc(ix), dx = x - cx;
      const d2 = dx * dx + dz * dz;
      if (d2 <= r2) fn(iz * RES + ix, Math.sqrt(d2), x, z);
    }
  }
}

/** Blend the terrain to a target surface: fully inside `rIn`, fading to nothing at `rOut`. */
export function blendDisc(ctx: GenCtx, cx: number, cz: number, rIn: number, rOut: number, target: (x: number, z: number) => number): void {
  const H = ctx.h;
  forDisc(cx, cz, rOut, (i, d, x, z) => {
    const w = 1 - sstep(rIn, rOut, d);
    H[i] = lerp(H[i], target(x, z), w);
  });
}

function fenBasin(ctx: GenCtx): void {
  const H = ctx.h, F = ctx.flags;
  const ds = ctx.dseed;
  forDisc(FEN.x, FEN.z, FEN.r + 10, (i, d, x, z) => {
    if (H[i] < 0.9) return; // leave the beach and sea alone
    const w = (1 - sstep(FEN.r - 18, FEN.r + 8, d)) * sstep(0.9, 2.2, H[i]);
    // Hummocks and winding channels.
    const n = fbm2(x / 17, z / 17, 3, 2, 0.5, ds + 50) * 1.5 + 0.35 * noise2(x / 5.5, z / 5.5, ds + 51);
    const floor = FEN_WATER_LEVEL + clamp(n + 0.06, -0.6, 0.55);
    H[i] = lerp(H[i], floor, w);
    if (w > 0.55) F[i] |= F_WET;
  });
}

/** Raise a flat-topped, steep-sided block. Only ever raises terrain. */
function raiseMesa(ctx: GenCtx, m: MesaSpec, idx: number, restore = false): void {
  const H = ctx.h, F = ctx.flags;
  const c = Math.cos(m.rot), s = Math.sin(m.rot);
  const reach = Math.max(m.rx, m.rz) + 16;
  const rmin = Math.min(m.rx, m.rz);
  forDisc(m.x, m.z, reach, (i, _d, x, z) => {
    const dx = x - m.x, dz = z - m.z;
    const lx = dx * c + dz * s, lz = -dx * s + dz * c;
    const f = Math.sqrt((lx / m.rx) * (lx / m.rx) + (lz / m.rz) * (lz / m.rz));
    let d: number;
    if (f < 0.05) d = -rmin;
    else {
      const g = Math.sqrt((lx * lx) / (m.rx * m.rx * m.rx * m.rx) + (lz * lz) / (m.rz * m.rz * m.rz * m.rz)) / f;
      d = (f - 1) / g;
    }
    if (m.wobble > 0) d += m.wobble * noise2(x / 12 + idx * 9.1, z / 12, LS + 40) + 0.45 * m.wobble * noise2(x / 4.6, z / 4.6 + idx * 3.3, LS + 41);
    if (d > 13) return;
    const base = H[i];
    // Restoring after the rivers: leave the channel itself alone.
    if (restore && d > 0.5 && ((F[i] & F_RIVER) !== 0 || ctx.riverId[i] !== 0)) return;
    // Do not build out over the sea cliffs.
    const land = restore ? 1 : sstep(20, 33, base);
    if (land <= 0) return;
    let target: number;
    if (d <= 0) {
      target = m.top + (m.wobble > 0 ? 0.5 * noise2(x / 14, z / 14, LS + 42 + idx) : 0.1 * noise2(x / 6, z / 6, ctx.dseed + 43));
    } else {
      const wall = 1 - sstep(0, 2.8, d);
      const talus = 5.5 * (1 - sstep(1.8, 10.5, d));
      target = Math.max(CANYON_FLOOR + (m.top - CANYON_FLOOR) * wall, CANYON_FLOOR + talus);
    }
    if (target > base) H[i] = lerp(base, target, land);
    if (idx === 0 && d <= 0.9) F[i] |= F_PROTECT;
  });
}

/**
 * Cut a flat-floored, steep-walled trench along a polyline. Only ever lowers terrain.
 * `wall` is the wall slope (rise per metre) beyond the half-width.
 */
export function carveLine(ctx: GenCtx, line: Polyline, halfWidth: number, floor: number, wall: number, reach: number, flag: number): void {
  const H = ctx.h, F = ctx.flags;
  ctx.dist.fill(1e9);
  const [x0, z0, x1, z1] = line.rasterise(ctx, halfWidth + reach);
  for (let iz = z0; iz <= z1; iz++) {
    for (let ix = x0; ix <= x1; ix++) {
      const i = iz * RES + ix;
      const d = ctx.dist[i];
      if (d > halfWidth + reach) continue;
      const env = floor + (d > halfWidth ? wall * (d - halfWidth) : 0);
      if (env < H[i]) H[i] = env;
      if (flag && d <= halfWidth) F[i] |= flag;
    }
  }
}

export function carveDisc(ctx: GenCtx, cx: number, cz: number, radius: number, floor: number, wall: number): void {
  const H = ctx.h;
  forDisc(cx, cz, radius + 12, (i, d) => {
    const env = floor + (d > radius ? wall * (d - radius) : 0);
    if (env < H[i]) H[i] = env;
  });
}

/** The Tines: two flat-topped sea stacks and the low-tide causeway out to them. */
function tines(ctx: GenCtx): void {
  const H = ctx.h, F = ctx.flags;
  const line = new Polyline([TINES.causewayFrom, { x: TINES.a.x, z: TINES.a.z }, { x: TINES.b.x, z: TINES.b.z }]);
  ctx.dist.fill(1e9);
  const [x0, z0, x1, z1] = line.rasterise(ctx, 12);
  for (let iz = z0; iz <= z1; iz++) {
    for (let ix = x0; ix <= x1; ix++) {
      const i = iz * RES + ix;
      const d = ctx.dist[i];
      if (d > 12) continue;
      const ridge = TINES.causewayHeight - (d > 2.3 ? 0.55 * (d - 2.3) : 0) + (d <= 2.3 ? 0.04 * noise2(wc(ix) / 3, wc(iz) / 3, LS + 60) : 0);
      if (ridge > H[i] && H[i] < 0.4) H[i] = ridge;
    }
  }
  for (const t of [TINES.a, TINES.b]) {
    forDisc(t.x, t.z, t.r + 9, (i, d, x, z) => {
      let h: number;
      if (d <= t.r) h = t.top + 0.25 * noise2(x / 5, z / 5, LS + 61);
      else if (d <= t.r + 2.6) h = lerp(t.top, 0.9, sstep(t.r, t.r + 2.6, d));
      else if (d <= t.r + 6) h = 0.9 - 0.05 * (d - t.r - 2.6);
      else h = 0.73 - 2.2 * (d - t.r - 6);
      if (h > H[i]) H[i] = h;
      if (d <= t.r + 2.6) F[i] |= F_PROTECT | F_NOPROP;
    });
  }
}

/** Flat cap on the very top of Reedcrown so the summit height is exact. */
export function summitCap(ctx: GenCtx): void {
  const H = ctx.h;
  forDisc(SUMMIT.x, SUMMIT.z, 13, (i, d) => {
    const w = 1 - sstep(5.5, 13, d);
    H[i] = lerp(H[i], SUMMIT.height - 0.08 * d, w);
  });
}

// ---------------------------------------------------------------------------
// Stage 2 (after the rivers): lava rift, the Crucible, vents, quarry, sinkholes,
// the Voice stack, and restoring exact designed shapes
// ---------------------------------------------------------------------------

export interface PitInfo {
  /** Bed height of the North String where it passes the Voice stack. */
  stackBed: number;
}

export function carvePits(ctx: GenCtx, info: PitInfo): void {
  const H = ctx.h, F = ctx.flags;

  // ---- lava rift: a trench with one flat lava level ----
  ctx.dist.fill(1e9);
  {
    const half = KILN.riftWidth * 0.5;
    const [x0, z0, x1, z1] = RIFT_LINE.rasterise(ctx, half + 6);
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const i = iz * RES + ix;
        const d = ctx.dist[i];
        if (d > half + 6) continue;
        // Taper the two tips.
        const s = ctx.param[i];
        const tip = Math.min(1, Math.min(s, RIFT_LINE.length - s) / 14);
        const hw = half * (0.45 + 0.55 * tip);
        if (d < hw + 0.6) {
          const bed = RIFT_LAVA_LEVEL - 1.6;
          const env = lerp(bed, RIFT_BANK, sstep(hw - 2.0, hw + 0.4, d));
          if (env < H[i]) H[i] = env;
          F[i] |= F_LAVA | F_NOPROP;
        } else if (d < hw + 5) {
          // Level the banks so the lava reads as a clean channel.
          H[i] = lerp(RIFT_BANK + (H[i] - RIFT_BANK) * 0.35, H[i], sstep(hw + 1.5, hw + 5, d));
        }
      }
    }
  }

  // ---- the Crucible ----
  {
    const c = KILN.crucible;
    forDisc(c.x, c.z, c.r + 16, (i, d, x, z) => {
      const lava = CRUCIBLE_LAVA_LEVEL;
      const rimH = lava + 3.6 + 0.5 * noise2(x / 9, z / 9, LS + 70);
      if (d <= c.isletR) {
        H[i] = CRUCIBLE_ISLET_TOP + 0.06 * noise2(x / 4, z / 4, LS + 71);
        F[i] |= F_PROTECT;
      } else if (d <= c.isletR + 1.6) {
        H[i] = lerp(CRUCIBLE_ISLET_TOP, lava - 2, sstep(c.isletR, c.isletR + 1.6, d));
        F[i] |= F_LAVA | F_NOPROP;
      } else if (d <= c.r - 1.2) {
        H[i] = lava - 2;
        F[i] |= F_LAVA | F_NOPROP;
      } else if (d <= c.r + 1.0) {
        H[i] = lerp(lava - 2, rimH, sstep(c.r - 1.2, c.r + 1.0, d));
        F[i] |= F_LAVA | F_NOPROP;
      } else if (d <= c.r + 4) {
        H[i] = rimH;
        F[i] |= F_NOPROP;
      } else {
        H[i] = lerp(rimH, H[i], sstep(c.r + 4, c.r + 16, d));
      }
    });
  }

  // ---- vent mounds ----
  for (let v = 0; v < KILN.vents.length; v++) {
    const p = KILN.vents[v];
    forDisc(p.x, p.z, 7.5, (i, d) => {
      const cone = 2.8 * (1 - sstep(1.6, 7.5, d));
      const crater = 1.5 * (1 - sstep(0.3, 2.0, d));
      H[i] += cone - crater;
    });
  }

  // ---- sinkhole ponds ----
  for (let k = 0; k < DRUMHEAD.sinkholes.length; k++) {
    const p = DRUMHEAD.sinkholes[k];
    const level = CANYON_FLOOR - SINKHOLE_DROP;
    const rampDir = k === 0 ? 0.6 : 0.2; // radians: the side with a walkable ramp
    forDisc(p.x, p.z, p.r + 14, (i, d, x, z) => {
      const a = Math.atan2(z - p.z, x - p.x);
      let da = a - rampDir;
      while (da > Math.PI) da -= 2 * Math.PI;
      while (da < -Math.PI) da += 2 * Math.PI;
      const ramp = bump(da, 0.3, 0.9);
      const outer = p.r + 0.6 + 8.5 * ramp;
      const inner = p.r - 2.2;
      const bed = level - 3.2;
      let env: number;
      if (d <= inner) env = bed;
      else if (d <= outer) env = lerp(bed, CANYON_FLOOR, Math.pow(clamp01((d - inner) / (outer - inner)), ramp > 0.5 ? 1 : 0.8));
      else return;
      if (env < H[i]) H[i] = env;
      if (d <= p.r + 1) F[i] |= F_POOL | F_NOPROP;
    });
  }

  // ---- Half-Cast Quarry: a round stepped pit with a ramp from each bench to the next ----
  {
    const q = DRUMHEAD.quarry;
    const stepH = (CANYON_FLOOR - q.floor) / QUARRY_BENCHES;
    // Ring k lies outside radius rr[k-1]: ring 0 is the floor, the last ring is the rim.
    const rr = [q.r * 0.46, q.r * 0.66, q.r * 0.86];
    const riser = 1.7;
    const rampStart = [0.34, 0.1, 0.9];
    const rampSpan = [0.25, 0.2, 0.16];
    // Height of ring k at an angle: its bench level, except where its ramp descends to the ring inside it.
    const ringH = (k: number, ang: number): number => {
      const base = q.floor + stepH * k;
      if (k === 0) return base;
      const t = (ang - rampStart[k - 1] + 1) % 1;
      return t < rampSpan[k - 1] ? base - stepH * sstep(0.03, 0.97, t / rampSpan[k - 1]) : base;
    };
    forDisc(q.x, q.z, q.r + 4, (i, d, x, z) => {
      const ang = (Math.atan2(z - q.z, x - q.x) + Math.PI) / (2 * Math.PI); // 0 = west, 0.25 = north
      let k = 0;
      while (k < QUARRY_BENCHES && d > rr[k]) k++;
      let env = ringH(k, ang);
      if (k > 0 && d < rr[k - 1] + riser) env = lerp(ringH(k - 1, ang), env, sstep(rr[k - 1], rr[k - 1] + riser, d));
      if (d > q.r + 2.5) env = lerp(env, Math.max(env, H[i]), sstep(q.r + 2.5, q.r + 4, d));
      if (env < H[i]) H[i] = env;
    });
  }

  // ---- restore the perfect round mesa after the river passed its foot ----
  raiseMesa(ctx, MESAS[0], 0, true);

  // ---- the Voice stack: a flat-topped karst tower standing in a widened basin of the gorge ----
  {
    const v = REEDCROWN.voiceSpire;
    const floor = info.stackBed + 1.5;
    forDisc(v.x, v.z, 40, (i, d, x, z) => {
      // Basin: a round floor with sheer walls.
      const wob = 3 * noise2(x / 13, z / 13, LS + 80);
      const env = floor + 0.05 * d + (d > 25 + wob ? 4.5 * (d - 25 - wob) : 0);
      if (env < H[i] && ctx.riverId[i] === 0) H[i] = env;
    });
    forDisc(v.x, v.z, 13, (i, d, x, z) => {
      let h: number;
      if (d <= v.r) h = v.top + 0.08 * noise2(x / 4, z / 4, LS + 81);
      else h = v.top - (v.top - floor) * Math.pow(clamp01((d - v.r) / 5.4), 0.75);
      if (h > H[i]) H[i] = h;
      if (d <= v.r + 5.4) F[i] |= F_PROTECT | F_NOPROP;
    });
  }

  summitCap(ctx);
}

/** Remove one-sample spikes and pits (a sample far outside the range of all its neighbours). */
export function despike(ctx: GenCtx): void {
  const H = ctx.h;
  const lim = 0.9;
  for (let iz = 1; iz < RES - 1; iz++) {
    for (let ix = 1; ix < RES - 1; ix++) {
      const i = iz * RES + ix;
      const h = H[i];
      let lo = Infinity, hi = -Infinity;
      for (let dz = -RES; dz <= RES; dz += RES) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const v = H[i + dz + dx];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      if (h > hi + lim) H[i] = hi + lim;
      else if (h < lo - lim) H[i] = lo - lim;
    }
  }
}

