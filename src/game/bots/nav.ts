// Local navigation for bots: is the next few metres safe to walk, which way
// round an obstacle, is a dash safe, where is dry land. No path-finding: short
// feeler rays, ground samples ahead and a memory of which side worked.

import { v3, type Vec3 } from '../../core/math';
import { FluidKind, Surface, type FluidSample } from '../../world/api';
import type { CastOptions, RayHit } from '../../sim/physics/api';
import type { Sim } from '../../sim/sim';
import { HELPFUL } from '../../sim/statuses';
import type { Fighter, Zone } from '../../sim/types';

export const enum Hazard {
  None = 0,
  /** Deep water: passable (bots swim), but dry ground is preferred. */
  Water = 1,
  /** A harmful zone of an enemy. */
  Zone = 2,
  /** Something upright that cannot be stepped or jumped. */
  Wall = 3,
  /** A drop that is too far, or a fall out of the world. */
  Cliff = 4,
  Lava = 5,
  /** The edge of the map. */
  Edge = 6,
}

/** Largest ledge a jump is trusted to clear (a jump peaks at about 1.3 m). */
export const JUMP_RISE = 1.1;
/** A swimmer hops out over a bank this high. */
const SWIM_RISE = 2;
/** Drop a bot walks off without a reason to. */
export const SAFE_DROP = 2.2;
/** Feet of a floating swimmer sit this far below the surface. */
const FLOAT_DEPTH = 1.45;
/** Surfaces at least this upright count as walls (cosine of the steepest walkable slope, with margin). */
const WALL_NORMAL_Y = 0.66;

const playerCast: CastOptions = { projectile: false };
const COS: readonly number[] = [1, Math.cos(0.7), Math.cos(1.3), Math.cos(2)];
const SIN: readonly number[] = [0, Math.sin(0.7), Math.sin(1.3), Math.sin(2)];
const SAMPLES: readonly number[] = [0.9, 1.8, 2.8];
/** Directions `steer` tries, as (angle index, side) pairs: straight on, then alternating sides. */
const ORDER_OPEN: readonly number[] = [0, 1, 1, 1, 1, -1, 2, 1, 2, -1, 3, 1, 3, -1];
/** The same, keeping to one side first. */
const ORDER_COMMIT: readonly number[] = [0, 1, 1, 1, 2, 1, 3, 1, 1, -1, 2, -1, 3, -1];
const RING: readonly number[] = [2, 4, 7, 11, 16, 24];

/** True if a zone hurts or hinders this fighter while it stands inside. */
export function zoneHarms(sim: Sim, f: Fighter, z: Zone): boolean {
  if (!z.alive) return false;
  const def = z.def;
  const ally = z.owner === f.id || (z.team !== 0 && z.team === f.team);
  const aff = def.affects;
  if (aff === 'allies') return false;
  if (aff !== 'all' && ally) return false;
  if (!ally && !sim.rules.pvp) return false;
  if ((def.speedMul !== undefined && def.speedMul < 1) || (def.tractionMul !== undefined && def.tractionMul < 1)) return true;
  if (def.hit && def.tickEvery && def.tickEvery > 0 && !(ally && z.owner !== f.id && !sim.rules.friendlyFire)) return true;
  const sts = def.statuses;
  if (sts) {
    for (let i = 0; i < sts.length; i++) if (!HELPFUL[sts[i][0]]) return true;
  }
  return !ally && def.onInside !== undefined;
}

export class Nav {
  /** Result of `steer`: the direction to walk (unit, on the ground plane). */
  outX = 0;
  outZ = 0;
  /** The chosen direction needs a jump now (a low ledge, a bank to hop out over). */
  jump = false;
  /** Which way `steer` turned: +1 left, −1 right, 0 straight on. */
  side = 0;
  /** The chosen direction crosses deep water. */
  water = false;
  /** What stopped the direct way (Hazard.None when it was clear). */
  direct: Hazard = Hazard.None;

  private wantJump = false;
  private readonly hit: RayHit = { t: 0, point: v3(), normal: v3(0, 1, 0), kind: 'terrain', surface: Surface.Grass };
  private readonly fluid: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
  private readonly o: Vec3 = v3();
  private readonly d: Vec3 = v3();

  constructor(private readonly sim: Sim) {}

  /**
   * What walking from the fighter's feet along (dx, dz) would meet in the next three metres.
   * `maxDrop` is the largest drop accepted. `zones` also refuses harmful zones the fighter is not already in.
   */
  probe(f: Fighter, dx: number, dz: number, maxDrop: number, zones: boolean): Hazard {
    const sim = this.sim, col = sim.col, world = sim.world;
    const body = f.body;
    const x = body.pos.x, y = body.pos.y, z = body.pos.z;
    const swimming = body.swimming;
    const maxRise = swimming ? SWIM_RISE : JUMP_RISE;
    this.wantJump = false;

    // ---- something upright in the way? ----
    const o = this.o, d = this.d, hit = this.hit;
    o.x = x; o.y = y + 0.7; o.z = z;
    d.x = dx; d.y = 0; d.z = dz;
    const low = col.raycast(o, d, 1.4, playerCast, hit);
    if (low && low.normal.y < WALL_NORMAL_Y) {
      const near = low.t;
      o.y = y + maxRise + 0.15;
      const high = col.raycast(o, d, near + 0.9, playerCast, hit);
      if (high && high.normal.y < WALL_NORMAL_Y) return Hazard.Wall;
      // low enough to hop: do it when close
      if (near < 1.1) this.wantJump = true;
    }

    // ---- the ground ahead ----
    const koY = sim.rules.koBelowY;
    const fl = this.fluid;
    let ref = y;
    let water = false;
    for (let i = 0; i < SAMPLES.length; i++) {
      const s = SAMPLES[i];
      const px = x + dx * s, pz = z + dz * s;
      if (!world.inBounds(px, pz)) return Hazard.Edge;
      const g = col.groundHeight(px, pz, ref + 1);
      const fluid = world.fluidAt(px, pz, fl);
      let floor = g;
      if (fluid && fluid.level > g + 0.05) {
        if (fluid.kind === FluidKind.Lava) return Hazard.Lava;
        const float = fluid.level - FLOAT_DEPTH;
        if (float > g) { floor = float; water = true; }
      }
      if (floor < koY + 2) return Hazard.Cliff;
      if (ref - floor > maxDrop) return Hazard.Cliff;
      if (floor - ref > maxRise + 0.2) {
        // a step in the terrain too tall to climb (the first sample decides; farther ones are another step's problem)
        if (i === 0) return Hazard.Wall;
        break;
      }
      if (floor - ref > body.stats.stepHeight + 0.05 && i === 0 && !swimming) this.wantJump = true;
      ref = floor;
      if (zones && this.zoneAt(f, px, floor, pz, x, y, z)) return Hazard.Zone;
    }
    return water ? Hazard.Water : Hazard.None;
  }

  /** A harmful zone covers (px, py, pz) and does not already cover the fighter. */
  private zoneAt(f: Fighter, px: number, py: number, pz: number, x: number, y: number, z: number): boolean {
    const zones = this.sim.zoneList;
    for (let i = 0; i < zones.length; i++) {
      const zn = zones[i];
      if (!zn.alive) continue;
      const r2 = zn.radius * zn.radius;
      const ax = px - zn.pos.x, az = pz - zn.pos.z;
      if (ax * ax + az * az > r2 || py < zn.pos.y - 1 || py > zn.pos.y + zn.def.height) continue;
      const bx = x - zn.pos.x, bz = z - zn.pos.z;
      if (bx * bx + bz * bz <= r2 && y >= zn.pos.y - 1 && y <= zn.pos.y + zn.def.height) continue; // already inside: leaving is fine
      if (zoneHarms(this.sim, f, zn)) return true;
    }
    return false;
  }

  /**
   * Choose a safe direction as close as possible to (dx, dz) (unit). `prefer` (+1 left, −1 right) is the side tried
   * first when the direct way is blocked; with `commit` every angle on that side is tried before the other side
   * (which is how a bot gets round something wide instead of dithering in front of it).
   * `swim` accepts deep water without looking for a dry way round.
   * Returns false when every direction tried is unsafe. Fills outX / outZ / jump / side / water / direct.
   */
  steer(f: Fighter, dx: number, dz: number, maxDrop: number, prefer: number, zones: boolean, swim: boolean, commit: boolean): boolean {
    this.side = 0;
    this.jump = false;
    this.water = false;
    let wetX = 0, wetZ = 0, wetSide = 0, wetJump = false, wet = false;
    const first = prefer < 0 ? -1 : 1;
    const order = commit ? ORDER_COMMIT : ORDER_OPEN;
    for (let n = 0; n < order.length; n += 2) {
      const i = order[n];
      const sg = order[n + 1] * first;
      const c = COS[i], s = SIN[i];
      // +1 turns left: yaw grows counter-clockwise seen from above (x toward −z)
      const rx = dx * c + dz * s * sg;
      const rz = dz * c - dx * s * sg;
      const h = this.probe(f, rx, rz, maxDrop, zones);
      if (i === 0) this.direct = h;
      if (h === Hazard.None || (h === Hazard.Water && (swim || f.body.swimming))) {
        this.outX = rx; this.outZ = rz; this.jump = this.wantJump; this.side = i === 0 ? 0 : sg; this.water = h === Hazard.Water;
        return true;
      }
      if (h === Hazard.Water && !wet) {
        wet = true; wetX = rx; wetZ = rz; wetSide = i === 0 ? 0 : sg; wetJump = this.wantJump;
      }
    }
    if (wet) {
      this.outX = wetX; this.outZ = wetZ; this.jump = wetJump; this.side = wetSide; this.water = true;
      return true;
    }
    return false;
  }

  /** True while lava lies under the fighter and nothing solid is between them (standing in it, or bouncing on it). */
  overLava(f: Fighter): boolean {
    const p = f.body.pos;
    const fluid = this.sim.world.fluidAt(p.x, p.z, this.fluid);
    if (!fluid || fluid.kind !== FluidKind.Lava) return false;
    const g = this.sim.col.groundHeight(p.x, p.z, p.y + 0.5);
    if (fluid.level <= g + 0.05) return false; // a bridge, a slab, a rock above the surface
    return p.y - fluid.level < 8;
  }

  /** True if a dash of `dist` metres along (dx, dz) ends somewhere sensible: no lava, no long drop, inside the map. */
  dashSafe(f: Fighter, dx: number, dz: number, dist: number, maxDrop: number): boolean {
    const sim = this.sim, col = sim.col, world = sim.world;
    const p = f.body.pos;
    const fl = this.fluid;
    const y0 = f.body.grounded ? p.y : col.groundHeight(p.x, p.z, p.y);
    const koY = sim.rules.koBelowY;
    const end = dist + 1.5;
    for (let s = 2; s <= end + 1.99; s += 2) {
      const t = s > end ? end : s;
      const px = p.x + dx * t, pz = p.z + dz * t;
      if (!world.inBounds(px, pz)) return false;
      const g = col.groundHeight(px, pz, p.y + 1.5);
      const fluid = world.fluidAt(px, pz, fl);
      if (fluid && fluid.kind === FluidKind.Lava && fluid.level > g + 0.05) return false;
      const floor = fluid && fluid.level > g ? fluid.level - FLOAT_DEPTH : g;
      if (floor < koY + 2 || y0 - floor > maxDrop) return false;
    }
    return true;
  }

  /**
   * Direction (unit, in outX / outZ) to the nearest ground that is not under lava. Returns false if none within 24 m.
   */
  findDryLand(f: Fighter): boolean {
    const sim = this.sim, col = sim.col, world = sim.world;
    const p = f.body.pos;
    const fl = this.fluid;
    for (let r = 0; r < RING.length; r++) {
      const rad = RING[r];
      let bestX = 0, bestZ = 0, found = false;
      for (let k = 0; k < 8; k++) {
        const a = (k + (r & 1) * 0.5) * (Math.PI / 4);
        const dx = Math.cos(a), dz = Math.sin(a);
        const px = p.x + dx * rad, pz = p.z + dz * rad;
        if (!world.inBounds(px, pz)) continue;
        const g = col.groundHeight(px, pz, p.y + 4);
        const fluid = world.fluidAt(px, pz, fl);
        if (fluid && fluid.kind === FluidKind.Lava && fluid.level > g + 0.05) continue;
        if (g < sim.rules.koBelowY + 2) continue;
        // prefer the candidate nearest the way the body is already moving
        if (!found || dx * f.body.vel.x + dz * f.body.vel.z > bestX * f.body.vel.x + bestZ * f.body.vel.z) {
          bestX = dx; bestZ = dz; found = true;
        }
      }
      if (found) { this.outX = bestX; this.outZ = bestZ; return true; }
    }
    return false;
  }

  /** True if the point is somewhere a bot may stand around: inside the map, not lava, not deep water. */
  standable(x: number, z: number, fromY: number): boolean {
    const sim = this.sim;
    if (!sim.world.inBounds(x, z)) return false;
    const g = sim.col.groundHeight(x, z, fromY + 3);
    if (g < sim.rules.koBelowY + 2) return false;
    const fluid = sim.world.fluidAt(x, z, this.fluid);
    if (fluid && fluid.level > g + 0.05 && (fluid.kind === FluidKind.Lava || fluid.level - g > 1)) return false;
    return Math.abs(g - fromY) < 12;
  }
}
