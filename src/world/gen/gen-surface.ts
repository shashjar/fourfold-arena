// Per-sample region and surface classification for the Isle of Quire.
// Runs when the terrain and fluids are final. Pure data, no three.js.

import { noise2 } from '../../core/math';
import { FLUID_LAKE, FLUID_SEA, FluidKind, LAKE_LEVEL, Region, Surface, type FluidBody } from '../api';
import { DRUMHEAD, FEN, HUB, HUSH_GROVE, REEDCROWN, RIVERS, TINES } from './layout';
import {
  CELL, F_LAVA, F_PATH, F_POOL, F_RIVER, F_WET, LAYOUT_SEED, RES, bearingOf, ringAt, sstep, wc, type GenCtx,
} from './gen-util';
import { CANYON_FLOOR, FEN_WATER_LEVEL, beachiness } from './terrain';

const LS = LAYOUT_SEED;

/** Bearing of the East String at a radius: the border between Reedcrown and Kiln Chorus. */
const EAST = RIVERS.find((r) => r.id === 'east')!;
const eastPolar = EAST.points.map((p) => ({ r: Math.hypot(p.x, p.z), b: bearingOf(p.x, p.z) }));
function eastStringBearing(r: number): number {
  if (r <= eastPolar[0].r) return eastPolar[0].b;
  for (let i = 1; i < eastPolar.length; i++) {
    if (r <= eastPolar[i].r) {
      const a = eastPolar[i - 1], c = eastPolar[i];
      return a.b + ((c.b - a.b) * (r - a.r)) / (c.r - a.r);
    }
  }
  return eastPolar[eastPolar.length - 1].b;
}

/** Region of a point by the layout alone (ignores sea / coast). */
export function layoutRegion(x: number, z: number): Region {
  const r = Math.hypot(x, z);
  if (Math.hypot(x - HUB.center.x, z - HUB.center.z) < HUB.radius + 6) return Region.Green;
  if (r < 128) return Region.Bowl;
  if (Math.hypot(x - HUSH_GROVE.x, z - HUSH_GROVE.z) < HUSH_GROVE.r + 6) return Region.Reedcrown;
  const b = bearingOf(x, z);
  if (b >= 304 || b < eastStringBearing(r)) return Region.Reedcrown;
  if (b < 125) return Region.Kiln;
  if (b < 204) return Region.Terraces;
  if (b < 246) return Region.Green;
  return Region.Drumhead;
}

/** Stamp a mask around every sample that satisfies `test`, `rad` cells wide. */
function dilate(out: Uint8Array, rad: number, test: (i: number) => boolean): void {
  for (let iz = 0; iz < RES; iz++) {
    for (let ix = 0; ix < RES; ix++) {
      const i = iz * RES + ix;
      if (!test(i)) continue;
      const x0 = Math.max(0, ix - rad), x1 = Math.min(RES - 1, ix + rad);
      const z0 = Math.max(0, iz - rad), z1 = Math.min(RES - 1, iz + rad);
      for (let jz = z0; jz <= z1; jz++) {
        const row = jz * RES;
        for (let jx = x0; jx <= x1; jx++) out[row + jx] = 1;
      }
    }
  }
}

export interface SurfaceMasks {
  /** 1 within a few metres of lava. */
  nearLava: Uint8Array;
  /** 1 within a few metres of still or running fresh water. */
  nearWater: Uint8Array;
}

export function classify(ctx: GenCtx, bodies: FluidBody[]): SurfaceMasks {
  const H = ctx.h, F = ctx.flags, S = ctx.surface, R = ctx.region, slope = ctx.slope;
  const fb = ctx.fluidBody;
  const ds = ctx.dseed;

  // Gradient magnitude.
  const inv = 1 / (2 * CELL);
  for (let iz = 0; iz < RES; iz++) {
    const zm = iz > 0 ? -RES : 0, zp = iz < RES - 1 ? RES : 0;
    for (let ix = 0; ix < RES; ix++) {
      const i = iz * RES + ix;
      const xm = ix > 0 ? -1 : 0, xp = ix < RES - 1 ? 1 : 0;
      const gx = (H[i + xp] - H[i + xm]) * inv * (xm && xp ? 1 : 2);
      const gz = (H[i + zp] - H[i + zm]) * inv * (zm && zp ? 1 : 2);
      slope[i] = Math.sqrt(gx * gx + gz * gz);
    }
  }

  const kindOf = (id: number): FluidKind => (id > 0 ? bodies[id - 1].kind : FluidKind.None);
  const nearLava = new Uint8Array(RES * RES);
  const nearWater = new Uint8Array(RES * RES);
  dilate(nearLava, 4, (i) => kindOf(fb[i]) === FluidKind.Lava);
  dilate(nearWater, 3, (i) => fb[i] > FLUID_LAKE && kindOf(fb[i]) !== FluidKind.Lava);

  const quarry = DRUMHEAD.quarry;
  for (let iz = 0; iz < RES; iz++) {
    const z = wc(iz);
    for (let ix = 0; ix < RES; ix++) {
      const x = wc(ix);
      const i = iz * RES + ix;
      const h = H[i];
      const r = Math.hypot(x, z);
      const b = bearingOf(x, z);
      const coastR = ringAt(ctx.coastRing, b);
      const beach = beachiness(b);
      const sl = slope[i];
      const f = F[i];
      const body = fb[i];
      const kind = kindOf(body);

      // ---- region ----
      let reg = layoutRegion(x, z);
      const openSea = body === FLUID_SEA && h < 0.25;
      if (r >= coastR + 1 || openSea) reg = h > 0.6 ? Region.Coast : Region.Sea;
      else if (r > coastR - 35) reg = Region.Coast;
      if (ctx.padRegion[i] !== 255) reg = ctx.padRegion[i];
      R[i] = reg;
      const home = reg === Region.Coast || reg === Region.Sea ? layoutRegion(x, z) : reg;

      // ---- surface ----
      const n1 = noise2(x / 23, z / 23, LS + 90);
      const n2 = noise2(x / 7.5, z / 7.5, ds + 91);
      let s: Surface;
      const wet = body > 0 && ctx.fluidLevel[i] > h;
      if (wet && body === FLUID_SEA) {
        const depth = -h;
        if (home === Region.Kiln && beach < 0.4) s = Surface.Basalt;
        else if (beach > 0.4 || depth > 9) s = Surface.Sand;
        else s = Surface.Rock;
      } else if (wet && body === FLUID_LAKE) {
        const depth = LAKE_LEVEL - h;
        s = r < 36 ? Surface.Basalt : depth < 2.2 ? Surface.Sand : Surface.Mud;
      } else if (wet && kind === FluidKind.Lava) {
        s = Surface.Basalt;
      } else if (wet && ctx.riverId[i] > 0 && (f & F_POOL) === 0) {
        s = r > 176 && home !== Region.Terraces ? Surface.Rock : Surface.Sand;
      } else if (wet && (f & F_WET) !== 0 && Math.hypot(x - FEN.x, z - FEN.z) < FEN.r + 10) {
        s = Surface.Mud;
      } else if (wet) {
        s = home === Region.Drumhead ? Surface.Rock : Surface.Stone;
      } else if ((f & F_PATH) !== 0) {
        s = Surface.Dirt;
      } else if ((f & F_POOL) !== 0) {
        s = home === Region.Drumhead ? Surface.Rock : Surface.Stone;
      } else if ((f & F_LAVA) !== 0 || (nearLava[i] && n2 > -0.55)) {
        s = Surface.Obsidian;
      } else if (r < 19 && h > LAKE_LEVEL - 0.5) {
        s = Surface.Basalt; // the Rest's islet
      } else if (h < 3.3 && r > coastR - 60 && beach > 0.45 && sl < 0.5) {
        s = h < FEN_WATER_LEVEL + 0.2 && (f & F_WET) !== 0 ? Surface.Mud : Surface.Sand;
      } else if (reg === Region.Coast && r >= coastR - 1) {
        s = Surface.Rock; // sea stacks
      } else {
        switch (home) {
          case Region.Bowl:
            s = h < LAKE_LEVEL + 0.9 ? Surface.Sand : sl > 0.85 ? Surface.Rock : Surface.Grass;
            break;
          case Region.Green:
            s = sl > 0.9 ? Surface.Rock : Surface.Grass;
            break;
          case Region.Reedcrown: {
            const hush = Math.hypot(x - HUSH_GROVE.x, z - HUSH_GROVE.z);
            let nearSpring = false;
            for (const sp of REEDCROWN.hotSprings) if (Math.hypot(x - sp.x, z - sp.z) < sp.r + 7) nearSpring = true;
            if (hush < HUSH_GROVE.r + 2 && sl < 0.8) s = Surface.Moss;
            else if (h > 125 && sl < 1.1) s = Surface.Snow;
            else if (h > 116 && sl < 0.7 && n2 > 0.1) s = Surface.Snow;
            else if (sl > 0.62) s = Surface.Rock;
            else if (nearSpring) s = n2 > 0 ? Surface.Moss : Surface.Stone;
            else if ((f & F_RIVER) !== 0) s = Surface.Rock;
            else if (r < 176) s = Surface.Grass;
            else s = n1 + 0.35 * n2 > 0.22 ? Surface.Rock : n1 < -0.42 ? Surface.Dirt : Surface.Grass;
            break;
          }
          case Region.Kiln:
            if (r < 172) s = sl > 0.85 ? Surface.Rock : Surface.Grass;
            else if (r < 186) s = n2 + sstep(172, 186, r) * 2 - 1 > 0 ? Surface.Basalt : Surface.Grass;
            else s = n1 > 0.52 && sl < 0.4 ? Surface.Obsidian : Surface.Basalt;
            break;
          case Region.Terraces: {
            const fen = Math.hypot(x - FEN.x, z - FEN.z);
            const tine = Math.min(Math.hypot(x - TINES.a.x, z - TINES.a.z), Math.hypot(x - TINES.b.x, z - TINES.b.z));
            if (tine < 20) s = Surface.Rock;
            else if (fen < FEN.r + 6 && (f & F_WET) !== 0) s = h < FEN_WATER_LEVEL + 0.13 ? Surface.Mud : n2 > -0.25 ? Surface.Reeds : Surface.Grass;
            else if (nearWater[i] && sl > 0.75) s = Surface.Stone;
            else if (sl > 0.95) s = Surface.Rock;
            else if (nearWater[i] && n2 > 0.25) s = Surface.Reeds;
            else s = Surface.Grass;
            break;
          }
          case Region.Drumhead: {
            const qd = Math.hypot(x - quarry.x, z - quarry.z);
            if (qd < quarry.r + 2.5 && h < CANYON_FLOOR - 0.5) s = sl > 1.2 ? Surface.Rock : Surface.Stone;
            else if (sl > 0.7) s = Surface.Rock;
            else if (h > CANYON_FLOOR + 9) s = n1 > 0.15 ? Surface.Rock : Surface.Dirt;
            else if (r < 168) s = n1 > 0.1 ? Surface.Dirt : Surface.Grass;
            else s = n1 + 0.3 * n2 > 0.12 ? Surface.Dirt : Surface.Sand;
            break;
          }
          default:
            s = sl > 0.85 ? Surface.Rock : Surface.Grass;
        }
        // Generic cliffs anywhere.
        if (sl > 1.25 && s !== Surface.Basalt && s !== Surface.Obsidian && s !== Surface.Stone && s !== Surface.Snow) s = Surface.Rock;
      }
      // The Voice stack is bare rock to its top.
      if (Math.hypot(x - REEDCROWN.voiceSpire.x, z - REEDCROWN.voiceSpire.z) < REEDCROWN.voiceSpire.r + 4 && !wet) s = Surface.Rock;
      if (ctx.padSurface[i] !== 255) s = ctx.padSurface[i];
      S[i] = s;
    }
  }
  return { nearLava, nearWater };
}
