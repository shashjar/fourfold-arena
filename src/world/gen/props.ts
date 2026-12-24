// Scattered scenery for the Isle of Quire: trees, rocks, reeds, karst spires,
// basalt columns… Placement uses hash-jittered grids, so it is deterministic
// for a seed and needs no global random state. Pure data, no three.js.

import { hash2i, hash32, noise2 } from '../../core/math';
import { FLUID_SEA, FluidKind, Region, Surface, type Collider, type FluidBody, type Prop, type PropKind } from '../api';
import { BELLOWS, DRUMHEAD, FEN, HUB, HUSH_GROVE, KILN, REEDCROWN } from './layout';
import {
  F_NOPROP, F_PAD, F_WET, HALF, LAYOUT_SEED, Polyline, RES, bearingOf, h01, h01b, ringAt, sampleField, si,
  type GenCtx,
} from './gen-util';
import { BELLOWS_LINE, CANYON_FLOOR, KNUCKLES_HALF_WIDTH, KNUCKLES_LINE } from './terrain';
import type { SurfaceMasks } from './gen-surface';

/**
 * Size of each prop kind at s = 1, sy = 1, in metres: overall height `h`, overall radius `r`
 * (canopy / body), and the radius `solid` that blocks a player (trunk, rock body).
 * A prop's final height is h * s * sy and its radius r * s.
 */
export const PROP_BASE: Record<PropKind, { h: number; r: number; solid: number }> = {
  tree: { h: 7, r: 2.6, solid: 0.35 },
  treePale: { h: 6.5, r: 2.4, solid: 0.3 },
  treeDead: { h: 6, r: 1.6, solid: 0.3 },
  treeBroadleaf: { h: 9, r: 3.6, solid: 0.45 },
  pine: { h: 10, r: 2.2, solid: 0.35 },
  bush: { h: 1.2, r: 1.0, solid: 0 },
  reedClump: { h: 1.8, r: 0.7, solid: 0 },
  rock: { h: 0.7, r: 0.6, solid: 0 },
  boulder: { h: 1.6, r: 1.0, solid: 0.9 },
  spire: { h: 10, r: 1.5, solid: 1.5 },
  basaltColumn: { h: 3, r: 0.55, solid: 0.55 },
  obsidianShard: { h: 1.6, r: 0.45, solid: 0.4 },
  stalagmite: { h: 2.2, r: 0.5, solid: 0.45 },
  bellSmall: { h: 0.6, r: 0.3, solid: 0 },
  windsock: { h: 6, r: 0.5, solid: 0.1 },
  lantern: { h: 2.2, r: 0.3, solid: 0.12 },
  waystone: { h: 1.8, r: 0.5, solid: 0.45 },
  ventCone: { h: 2.2, r: 2.6, solid: 1.6 },
  driftwood: { h: 0.4, r: 1.4, solid: 0 },
  flowerPatch: { h: 0.35, r: 1.1, solid: 0 },
  mushroom: { h: 0.5, r: 0.35, solid: 0 },
};

interface Site {
  i: number;
  y: number;
  slope: number;
  flags: number;
  /** Fluid depth at rest (0 if dry). */
  depth: number;
  lava: boolean;
  region: Region;
  surface: Surface;
  clear: number;
  r: number;
  bearing: number;
}

export function scatterProps(ctx: GenCtx, bodies: FluidBody[], masks: SurfaceMasks, props: Prop[], colliders: Collider[]): void {
  const H = ctx.h;
  const seed = ctx.seed | 0;
  const site: Site = { i: 0, y: 0, slope: 0, flags: 0, depth: 0, lava: false, region: Region.Sea, surface: Surface.Grass, clear: 0, r: 0, bearing: 0 };

  const look = (x: number, z: number): boolean => {
    if (x < -HALF + 2 || x > HALF - 2 || z < -HALF + 2 || z > HALF - 2) return false;
    const i = si(z) * RES + si(x);
    site.i = i;
    site.y = sampleField(H, x, z);
    site.slope = ctx.slope[i];
    site.flags = ctx.flags[i];
    const b = ctx.fluidBody[i];
    site.depth = b > 0 ? Math.max(0, ctx.fluidLevel[i] - site.y) : 0;
    site.lava = b > 0 && bodies[b - 1].kind === FluidKind.Lava;
    site.region = ctx.region[i] as Region;
    site.surface = ctx.surface[i] as Surface;
    site.clear = ctx.pathClear[i];
    site.r = Math.hypot(x, z);
    site.bearing = bearingOf(x, z);
    return true;
  };
  /** Dry, off paths and pads, away from lava. */
  const open = (maxDepth = 0.15): boolean => (site.flags & F_NOPROP) === 0 && !site.lava && site.depth <= maxDepth;

  const put = (kind: PropKind, x: number, z: number, y: number, s: number, sy: number, h: number): Prop => {
    const p: Prop = { kind, x, y, z, s, sy, yaw: h01(hash32(h ^ 0x51ed)) * Math.PI * 2, tint: h01b(hash32(h ^ 0x2f1b)) };
    props.push(p);
    return p;
  };

  /** Visit one jittered point per grid cell over a box. */
  const grid = (salt: number, cell: number, x0: number, z0: number, x1: number, z1: number, fn: (x: number, z: number, h: number) => void): void => {
    const gx0 = Math.floor(x0 / cell), gx1 = Math.floor(x1 / cell), gz0 = Math.floor(z0 / cell), gz1 = Math.floor(z1 / cell);
    for (let gz = gz0; gz <= gz1; gz++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        const h = hash2i(gx, gz, seed + salt * 7919);
        const x = (gx + 0.12 + 0.76 * h01(h)) * cell, z = (gz + 0.12 + 0.76 * h01b(h)) * cell;
        fn(x, z, hash32(h + 17));
      }
    }
  };
  const W = HALF - 4;
  const trunk = (kind: PropKind, x: number, y: number, z: number, s: number, sy: number): void => {
    const b = PROP_BASE[kind];
    colliders.push({ kind: 'cyl', x, y: y - 0.3, z, r: b.solid * s, h: b.h * s * sy * 0.55, mat: Surface.Wood, tag: 'tree' });
  };

  const hubD = (x: number, z: number): number => Math.hypot(x - HUB.center.x, z - HUB.center.z);
  const hushD = (x: number, z: number): number => Math.hypot(x - HUSH_GROVE.x, z - HUSH_GROVE.z);
  const fenD = (x: number, z: number): number => Math.hypot(x - FEN.x, z - FEN.z);

  // ---- round-canopy trees and broadleafs: Green edges, lake shelf, Terraces banks, south coast ----
  grid(1, 7.3, -W, -W, W, W, (x, z, h) => {
    if (!look(x, z) || !open(0) || site.surface !== Surface.Grass || site.slope > 0.55 || site.clear < 2.6) return;
    const hd = hubD(x, z);
    let p = 0;
    if (site.region === Region.Bowl) p = 0.5;
    else if (site.region === Region.Green) p = hd < HUB.radius - 7 ? 0 : hd < HUB.radius + 8 ? 0.8 : site.r > 186 ? 0.55 : 0.4;
    else if (site.region === Region.Terraces) p = fenD(x, z) < FEN.r ? 0.05 : 0.62;
    else if (site.region === Region.Coast && site.bearing > 150 && site.bearing < 246) p = 0.5;
    else if (site.region === Region.Kiln || site.region === Region.Drumhead) p = site.r < 170 ? 0.4 : 0;
    if (p <= 0) return;
    p *= 0.55 + 0.75 * (0.5 + 0.5 * noise2(x / 38, z / 38, LAYOUT_SEED + 101));
    if (h01(h) > p) return;
    const broad = h01b(h) < 0.36;
    const kind: PropKind = broad ? 'treeBroadleaf' : 'tree';
    const s = 0.8 + 0.5 * h01(hash32(h + 3));
    const sy = 0.9 + 0.25 * h01(hash32(h + 4));
    put(kind, x, z, site.y - 0.1, s, sy, h);
    trunk(kind, x, site.y, z, s, sy);
  });

  // ---- pines: Reedcrown's lower slopes and the north coast ----
  grid(2, 7.7, -W, -W, W, 40, (x, z, h) => {
    if (!look(x, z) || !open(0) || site.slope > 0.7 || site.clear < 2.4) return;
    if (site.surface !== Surface.Grass && site.surface !== Surface.Dirt) return;
    const north = site.bearing > 296 || site.bearing < 60;
    if (!north) return;
    let p = 0;
    if (site.region === Region.Reedcrown) {
      if (hushD(x, z) < HUSH_GROVE.r + 4) return;
      p = site.r < 200 ? 0.75 : site.y < 68 ? 0.36 : 0.12;
    } else if (site.region === Region.Coast) p = 0.6;
    else if (site.region === Region.Drumhead && site.r < 170) p = 0.3;
    if (h01(h) > p * (0.6 + 0.7 * (0.5 + 0.5 * noise2(x / 33, z / 33, LAYOUT_SEED + 102)))) return;
    const s = 0.75 + 0.6 * h01(hash32(h + 3));
    const sy = 0.95 + 0.35 * h01(hash32(h + 4));
    put('pine', x, z, site.y - 0.1, s, sy, h);
    trunk('pine', x, site.y, z, s, sy);
  });

  // ---- pale trees: Hush Grove ----
  grid(3, 6.4, HUSH_GROVE.x - 60, HUSH_GROVE.z - 60, HUSH_GROVE.x + 60, HUSH_GROVE.z + 60, (x, z, h) => {
    const d = hushD(x, z);
    if (d > HUSH_GROVE.r + 3 || !look(x, z) || !open(0) || site.slope > 0.55 || site.clear < 2.2) return;
    if (h01(h) > 0.88 - 0.25 * (d / HUSH_GROVE.r)) return;
    const s = 0.8 + 0.55 * h01(hash32(h + 3));
    const sy = 0.9 + 0.3 * h01(hash32(h + 4));
    put('treePale', x, z, site.y - 0.1, s, sy, h);
    trunk('treePale', x, site.y, z, s, sy);
  });

  // ---- dead trees: around Kiln and the Fen ----
  grid(4, 10.5, 120, -200, W, 300, (x, z, h) => {
    if (!look(x, z) || !open(0.25) || site.slope > 0.5 || site.clear < 2.2) return;
    const inFen = fenD(x, z) < FEN.r + 4;
    const kiln = site.region === Region.Kiln && (site.surface === Surface.Basalt || site.surface === Surface.Grass) && !masks.nearLava[site.i];
    if (!inFen && !kiln) return;
    if (h01(h) > (inFen ? 0.75 : 0.2)) return;
    const s = 0.75 + 0.55 * h01(hash32(h + 3));
    put('treeDead', x, z, site.y - 0.1, s, 0.9 + 0.3 * h01b(h), h);
    trunk('treeDead', x, site.y, z, s, 1);
  });

  // ---- bushes ----
  grid(5, 8.2, -W, -W, W, W, (x, z, h) => {
    if (!look(x, z) || !open(0) || site.slope > 0.75 || site.clear < 1.2) return;
    let p = 0;
    switch (site.surface) {
      case Surface.Grass: p = site.region === Region.Green && hubD(x, z) < HUB.radius - 4 ? 0.04 : 0.36; break;
      case Surface.Moss: p = 0.3; break;
      case Surface.Dirt: p = 0.2; break;
      case Surface.Sand: p = site.region === Region.Drumhead ? 0.16 : 0.05; break;
      case Surface.Reeds: p = 0.25; break;
      case Surface.Rock: p = site.slope < 0.4 ? 0.07 : 0; break;
      default: p = 0;
    }
    if (h01(h) > p) return;
    put('bush', x, z, site.y - 0.05, 0.7 + 0.8 * h01(hash32(h + 3)), 0.8 + 0.4 * h01b(h), h);
  });

  // ---- reed clumps: the Fen, pool and river margins ----
  grid(6, 2.6, FEN.x - FEN.r - 8, FEN.z - FEN.r - 8, FEN.x + FEN.r + 8, FEN.z + FEN.r + 8, (x, z, h) => {
    if (fenD(x, z) > FEN.r + 6 || !look(x, z) || !open(0.5) || (site.flags & F_WET) === 0) return;
    const patch = 0.5 + 0.5 * noise2(x / 12, z / 12, seed + 61);
    if (h01(h) > 0.25 + 0.6 * patch) return;
    put('reedClump', x, z, site.y - 0.05, 0.7 + 0.7 * h01(hash32(h + 3)), 0.8 + 0.6 * h01b(h), h);
  });
  grid(7, 2.6, -W, -W, W, W, (x, z, h) => {
    if (fenD(x, z) <= FEN.r + 6 || !look(x, z)) return;
    if (!masks.nearWater[site.i] || site.lava || site.depth > 0.5 || (site.flags & F_PAD) !== 0 || site.clear < 0.6) return;
    if (site.surface === Surface.Rock || site.surface === Surface.Basalt || site.surface === Surface.Obsidian || site.surface === Surface.Snow) return;
    if (site.region === Region.Drumhead || site.slope > 0.9) return;
    if (h01(h) > 0.2 + 0.25 * (0.5 + 0.5 * noise2(x / 9, z / 9, seed + 62))) return;
    put('reedClump', x, z, site.y - 0.05, 0.6 + 0.6 * h01(hash32(h + 3)), 0.8 + 0.5 * h01b(h), h);
  });
  // Lake-shore reed beds, in patches.
  grid(8, 2.8, -118, -118, 118, 118, (x, z, h) => {
    if (!look(x, z) || site.region !== Region.Bowl || site.depth > 0.45 || site.y > 32.5 || site.y < 31.4 || (site.flags & F_NOPROP) !== 0) return;
    if (noise2(x / 26, z / 26, LAYOUT_SEED + 103) < 0.12 || h01(h) > 0.5) return;
    put('reedClump', x, z, site.y - 0.05, 0.7 + 0.6 * h01(hash32(h + 3)), 0.9 + 0.5 * h01b(h), h);
  });

  // ---- small rocks everywhere ----
  grid(9, 11.4, -W, -W, W, W, (x, z, h) => {
    if (!look(x, z) || !open(0.1) || site.clear < 0.7 || site.region === Region.Sea) return;
    let p = 0.26;
    if (site.region === Region.Reedcrown || site.region === Region.Drumhead || site.region === Region.Kiln) p = 0.5;
    else if (site.region === Region.Coast) p = 0.42;
    else if (site.region === Region.Green && hubD(x, z) < HUB.radius) p = 0.05;
    if (site.surface === Surface.Snow || site.surface === Surface.Moss) p *= 0.5;
    if (h01(h) > p) return;
    put('rock', x, z, site.y - 0.12, 0.5 + 1.4 * Math.pow(h01(hash32(h + 3)), 2), 0.7 + 0.6 * h01b(h), h);
  });

  // ---- boulders (2–6 m), with colliders ----
  const boulder = (x: number, z: number, y: number, size: number, h: number): void => {
    const s = size / 2;
    const sy = 0.75 + 0.4 * h01b(h);
    put('boulder', x, z, y - 0.25 * s, s, sy, h);
    colliders.push({ kind: 'sphere', x, y: y + 0.35 * s * sy, z, r: PROP_BASE.boulder.solid * s, mat: Surface.Rock, tag: 'boulder' });
  };
  {
    // The Knuckles: choked with them.
    const line = new Polyline(KNUCKLES_LINE);
    grid(10, 5.6, DRUMHEAD.knuckles.x - 70, DRUMHEAD.knuckles.z - 50, DRUMHEAD.knuckles.x + 70, DRUMHEAD.knuckles.z + 50, (x, z, h) => {
      const s = line.project(x, z);
      if (line.projDist > KNUCKLES_HALF_WIDTH - 0.6 || s < 6 || s > line.length - 6) return;
      if (!look(x, z) || !open(0) || site.slope > 0.8 || h01(h) > 0.74) return;
      boulder(x, z, site.y, 2.2 + 3.8 * Math.pow(h01(hash32(h + 3)), 1.6), h);
    });
  }
  grid(11, 15, -W, -W, W, W, (x, z, h) => {
    if (!look(x, z) || !open(0.15) || site.clear < 3 || site.slope > 0.9) return;
    let p = 0;
    if (site.region === Region.Drumhead) p = site.y < CANYON_FLOOR + 6 && site.r > 165 ? 0.36 : 0.08;
    else if (site.region === Region.Coast) p = site.y < 6 ? 0.34 : 0.1;
    else if (site.region === Region.Reedcrown) p = site.slope > 0.3 ? 0.3 : 0.1;
    else if (site.region === Region.Terraces && site.slope > 0.45) p = 0.3;
    else if (site.region === Region.Kiln && site.r > 190) p = 0.08;
    if (h01(h) > p) return;
    boulder(x, z, site.y, 2 + 4 * Math.pow(h01(hash32(h + 3)), 2), h);
  });

  // ---- karst spires ----
  const spire = (x: number, z: number, centre: number, height: number, h: number): void => {
    const rad = 1.7 + height * 0.062;
    // Root it at the lowest ground under its foot, so it never floats on a slope.
    let base = centre;
    for (let q = 0; q < 4; q++) {
      const g = sampleField(H, x + (q === 0 ? rad : q === 1 ? -rad : 0) * 0.8, z + (q === 2 ? rad : q === 3 ? -rad : 0) * 0.8);
      if (g < base) base = g;
    }
    height += centre - base;
    const s = rad / PROP_BASE.spire.r;
    const sy = height / (PROP_BASE.spire.h * s);
    put('spire', x, z, base - 1.5, s, sy, h);
    // Stacked cylinders, narrowing upward.
    const tiers = height > 24 ? 3 : 2;
    const cut = tiers === 3 ? [0, 0.4, 0.74, 1] : [0, 0.55, 1];
    const wid = tiers === 3 ? [1, 0.7, 0.4] : [0.92, 0.5];
    for (let t = 0; t < tiers; t++) {
      colliders.push({ kind: 'cyl', x, y: base - 1.5 + cut[t] * height, z, r: rad * wid[t], h: (cut[t + 1] - cut[t]) * height, mat: Surface.Rock, tag: 'spire' });
    }
  };
  {
    // The crown: nine great spires ringing the summit.
    const sm = REEDCROWN.summit;
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2 + 0.22;
      const h = hash2i(k, 77, seed + 9001);
      const rr = 21.5 + 3 * h01(h);
      const tall = 46 + 22 * h01b(h);
      // Step aside for the summit trail.
      let x = 0, z = 0;
      for (let t = 0; t < 9; t++) {
        const aa = a + (t === 0 ? 0 : (t % 2 === 1 ? 1 : -1) * Math.ceil(t / 2) * 0.09);
        x = sm.x + Math.sin(aa) * rr; z = sm.z - Math.cos(aa) * rr;
        if (ctx.pathClear[si(z) * RES + si(x)] > 1.7 + tall * 0.062 + 1.5) break;
      }
      spire(x, z, sampleField(H, x, z), tall, h);
    }
    // The field.
    grid(12, 15, -260, -360, 270, -150, (x, z, h) => {
      if (!look(x, z) || !open(0) || site.region !== Region.Reedcrown || site.clear < 4.5 || site.r < 186) return;
      if (hushD(x, z) < HUSH_GROVE.r + 8 || site.surface === Surface.Moss) return;
      if (Math.hypot(x - sm.x, z - sm.z) < 34) return;
      const v = REEDCROWN.voiceSpire;
      if (Math.hypot(x - v.x, z - v.z) < 22) return;
      const want = site.bearing > 318 || site.bearing < 44 ? 0.5 : 0.28;
      if (h01(h) > want) return;
      spire(x, z, site.y, 12 + 34 * Math.pow(h01(hash32(h + 3)), 1.7), h);
    });
    // A few standing in the sea off the north coast.
    for (let k = 0; k < 7; k++) {
      const h = hash2i(k, 91, seed + 9002);
      const bDeg = -34 + k * 11.5 + 5 * h01(h);
      const b = ((bDeg + 360) % 360);
      const rr = Math.min(382, ringAt(ctx.coastRing, b) + 9 + 15 * h01b(h));
      const a = (b * Math.PI) / 180;
      const x = Math.sin(a) * rr, z = -Math.cos(a) * rr;
      if (!look(x, z)) continue;
      const floor = site.y;
      spire(x, z, floor, -floor + 14 + 20 * h01(hash32(h + 5)), h);
    }
  }

  // ---- basalt columns: clusters along Kiln terrace edges ----
  grid(13, 11, 150, -200, W, 200, (x, z, h) => {
    if (!look(x, z) || site.region !== Region.Kiln || site.r < 190 || site.clear < 3.5) return;
    if (site.slope < 0.55 || site.slope > 3.5 || site.lava || (site.flags & F_NOPROP) !== 0) return;
    if (h01(h) > 0.72) return;
    const n = 4 + Math.floor(4 * h01b(h));
    const s0 = 0.85 + 0.6 * h01(hash32(h + 3));
    for (let k = 0; k < n; k++) {
      const hk = hash32(h + 31 * (k + 1));
      // Hexagonal packing around the cluster centre.
      const ring = k === 0 ? 0 : 1 + (k > 6 ? 1 : 0);
      const ang = (k * Math.PI) / 3 + h01(h) * 6.28;
      const cx = x + Math.cos(ang) * ring * 1.02 * s0, cz = z + Math.sin(ang) * ring * 1.02 * s0;
      if (!look(cx, cz) || (site.flags & F_NOPROP) !== 0 || site.lava) continue;
      const sy = 0.7 + 1.5 * h01(hk);
      const s = s0 * (0.9 + 0.2 * h01b(hk));
      put('basaltColumn', cx, cz, site.y - 0.6, s, sy, hk);
      colliders.push({ kind: 'cyl', x: cx, y: site.y - 0.6, z: cz, r: PROP_BASE.basaltColumn.solid * s, h: PROP_BASE.basaltColumn.h * s * sy, mat: Surface.Basalt, tag: 'column' });
    }
  });

  // ---- obsidian shards near the lava ----
  grid(14, 3.6, 180, -130, W, 140, (x, z, h) => {
    if (!look(x, z) || !masks.nearLava[site.i] || !open(0) || site.clear < 1.6 || site.slope > 1.2) return;
    if (h01(h) > 0.5) return;
    const s = 0.7 + 1.1 * h01(hash32(h + 3));
    const sy = 0.8 + 0.9 * h01b(h);
    put('obsidianShard', x, z, site.y - 0.2, s, sy, h);
    colliders.push({ kind: 'cyl', x, y: site.y - 0.2, z, r: PROP_BASE.obsidianShard.solid * s, h: PROP_BASE.obsidianShard.h * s * sy, mat: Surface.Obsidian, tag: 'shard' });
  });

  // ---- stalagmites: the Bellows floor and the quarry ----
  const stalagmite = (x: number, z: number, y: number, h: number): void => {
    const s = 0.8 + 1.0 * h01(hash32(h + 3));
    const sy = 0.9 + 0.8 * h01b(h);
    put('stalagmite', x, z, y - 0.15, s, sy, h);
    colliders.push({ kind: 'cyl', x, y: y - 0.15, z, r: PROP_BASE.stalagmite.solid * s, h: PROP_BASE.stalagmite.h * s * sy * 0.8, mat: Surface.Rock, tag: 'stalagmite' });
  };
  {
    const line = new Polyline(BELLOWS_LINE);
    grid(15, 3.8, BELLOWS.x - 60, BELLOWS.z - 60, BELLOWS.x + 60, BELLOWS.z + 60, (x, z, h) => {
      const s = line.project(x, z);
      const d = line.projDist;
      if (d < 3.4 || d > BELLOWS.gorgeWidth * 0.5 - 0.5 || s < 1 || s > BELLOWS.gorgeLength) return;
      if (!look(x, z) || !open(0) || site.clear < 1 || h01(h) > 0.85) return;
      stalagmite(x, z, site.y, h);
    });
    const q = DRUMHEAD.quarry;
    grid(16, 5.4, q.x - q.r, q.z - q.r, q.x + q.r, q.z + q.r, (x, z, h) => {
      const d = Math.hypot(x - q.x, z - q.z);
      if (d > q.r * 0.82 || !look(x, z) || !open(0) || site.slope > 0.35 || site.clear < 1 || h01(h) > 0.5) return;
      stalagmite(x, z, site.y, h);
    });
  }

  // ---- vent cones at the vents, plus fumaroles ----
  for (let k = 0; k < KILN.vents.length; k++) {
    const v = KILN.vents[k];
    const y = sampleField(H, v.x, v.z);
    const h = hash2i(k, 5, seed + 9003);
    put('ventCone', v.x, v.z, y - 0.3, 1.25, 1, h);
    colliders.push({ kind: 'cyl', x: v.x, y: y - 0.3, z: v.z, r: PROP_BASE.ventCone.solid * 1.25, h: PROP_BASE.ventCone.h * 1.25 * 0.8, mat: Surface.Basalt, tag: 'vent' });
  }
  {
    let fumaroles = 0;
    grid(17, 21, 190, -150, W, 150, (x, z, h) => {
      if (fumaroles >= 12 || !look(x, z) || site.region !== Region.Kiln || !open(0) || site.clear < 3 || site.slope > 0.3) return;
      if (site.surface !== Surface.Basalt && site.surface !== Surface.Obsidian) return;
      for (const v of KILN.vents) if (Math.hypot(x - v.x, z - v.z) < 14) return;
      if (h01(h) > 0.45) return;
      const s = 0.45 + 0.3 * h01b(h);
      put('ventCone', x, z, site.y - 0.15, s, 0.9, h);
      colliders.push({ kind: 'cyl', x, y: site.y - 0.15, z, r: PROP_BASE.ventCone.solid * s, h: PROP_BASE.ventCone.h * s * 0.7, mat: Surface.Basalt, tag: 'fumarole' });
      fumaroles++;
    });
  }

  // ---- driftwood on the beaches ----
  grid(18, 12, -W, -W, W, W, (x, z, h) => {
    if (!look(x, z) || site.surface !== Surface.Sand || site.region !== Region.Coast || site.y < 0.7 || site.y > 2.6) return;
    if (site.depth > 0.05 && ctx.fluidBody[site.i] !== FLUID_SEA) return;
    if ((site.flags & F_NOPROP) !== 0 || site.clear < 1 || h01(h) > 0.34) return;
    put('driftwood', x, z, site.y, 0.7 + 0.9 * h01(hash32(h + 3)), 1, h);
  });

  // ---- flower patches and mushrooms ----
  grid(19, 7.6, -W, -W, W, W, (x, z, h) => {
    if (!look(x, z) || !open(0) || site.slope > 0.4 || site.clear < 0.5) return;
    if (site.surface !== Surface.Grass && site.surface !== Surface.Moss) return;
    let p = 0;
    if (site.region === Region.Green) p = 0.3;
    else if (site.region === Region.Bowl) p = 0.16;
    else if (site.region === Region.Terraces) p = 0.14;
    else if (site.surface === Surface.Moss) p = 0.2;
    p *= 0.3 + 1.4 * (0.5 + 0.5 * noise2(x / 21, z / 21, seed + 63));
    if (h01(h) > p) return;
    put('flowerPatch', x, z, site.y, 0.7 + 0.8 * h01(hash32(h + 3)), 1, h);
  });
  grid(20, 5.2, HUSH_GROVE.x - 60, HUSH_GROVE.z - 60, HUSH_GROVE.x + 60, HUSH_GROVE.z + 60, (x, z, h) => {
    if (hushD(x, z) > HUSH_GROVE.r || !look(x, z) || !open(0) || site.clear < 0.5 || h01(h) > 0.4) return;
    put('mushroom', x, z, site.y, 0.6 + 1.3 * h01(hash32(h + 3)), 0.8 + 0.5 * h01b(h), h);
  });
  grid(21, 11, -W, -W, W, W, (x, z, h) => {
    if (!look(x, z) || !open(0) || site.surface !== Surface.Grass || site.slope > 0.4 || site.clear < 0.5) return;
    if (site.region !== Region.Bowl && site.region !== Region.Terraces) return;
    if (h01(h) > 0.09) return;
    put('mushroom', x, z, site.y, 0.6 + 0.9 * h01(hash32(h + 3)), 1, h);
  });

}
