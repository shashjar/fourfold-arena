// Chemistry (docs/DESIGN.md §3): verbs react with statuses and with things in
// the world. Verbs change materials; materials never change each other.
//
//  - `reactFighter` is the pure verb-vs-statuses table, run by the victim's owner.
//  - `constructDamage` is the pure verb-vs-construct table, run by the host.
//  - The `chem*` functions are the verb-vs-entity / verb-vs-world rules, run by
//    the owner of the acting projectile or area hit.
//  - The shared archetypes the reactions leave behind are registered here.

import { v3, type Vec3 } from '../core/math';
import { FluidKind, Surface, type FluidSample } from '../world/api';
import type { SimFighter } from './fighter';
import { defineConstruct, defineZone } from './registry';
import type { Sim } from './sim';
import { Status, type ConstructDef, type Projectile, type Verb, type Zone } from './types';

// ---------------------------------------------------------------------------
// Shared archetypes
// ---------------------------------------------------------------------------

/** Steam: blocks sight, blown away by gusts. Left by Scald. */
export const CHEM_STEAM = defineZone({
  arch: 'chem.steam', element: 'steam', verb: 'none',
  radius: 4, height: 3.5, life: 5, affects: 'all',
  obscures: true, blownAway: true, growFrom: 0.4, growTime: 0.5,
});
/** Burning patch: Wildfire and Flashfire. Its ticks carry HEAT, so they thaw, scald and are doused like any fire. */
export const CHEM_FIRE = defineZone({
  arch: 'chem.fire', element: 'fire', verb: 'heat',
  radius: 2.2, height: 2.2, life: 6, affects: 'enemies',
  tickEvery: 0.5,
  hit: { damage: 4, verb: 'heat', element: 'fire', statuses: [[Status.Burning, 2, 5]], unblockable: true },
});
/** Ice sheet over open water or ground: slippery, brittle to IMPACT, melts ×3 to HEAT. */
export const CHEM_ICE = defineConstruct({
  arch: 'chem.ice', element: 'ice', shape: 'sheet',
  size: [6, 0.4, 6], hp: 60, life: 15, riseTime: 0.25,
  surface: Surface.Ice, needsGround: false, tractionMul: 0.15,
});
/** Mud: slows everyone crossing it. Left by a Slumped construct that falls apart. */
export const CHEM_MUD = defineZone({
  arch: 'chem.mud', element: 'earth', verb: 'none',
  radius: 3, height: 1.5, life: 8, affects: 'all',
  speedMul: 0.6,
});
/** Dust: blocks sight and Blinds the enemies of whoever raised it. Blown away by gusts. */
export const CHEM_DUST = defineZone({
  arch: 'chem.dust', element: 'earth', verb: 'none',
  radius: 4, height: 3.5, life: 4, affects: 'enemies',
  obscures: true, blownAway: true, growFrom: 0.5, growTime: 0.4,
  statuses: [[Status.Blinded, 1, 6]],
});

// ---------------------------------------------------------------------------
// Verb vs statuses (pure)
// ---------------------------------------------------------------------------

export interface Reaction {
  /** Damage multiplier. */
  mul: number;
  /** 'scald' | 'thaw' | 'flashfreeze' | 'shatter' | 'windchill' | 'arc', or '' when nothing reacted. */
  name: string;
  /** Statuses the reaction adds: [status, seconds, magnitude?]. */
  add: [Status, number, number?][];
  /** Statuses the reaction ends. */
  remove: Status[];
  /** Statuses carried by the hit that are cancelled and must not be applied. */
  suppress: Status[];
  /** A steam cloud forms where the victim stands. */
  steam: boolean;
  /** Multiplier on the duration of a Shocked status carried by the hit. */
  shockMul: number;
}

export const FLASH_FREEZE_SECONDS = 1.2;
export const CHILL_FREEZE_SECONDS = 1;
export const WINDCHILL_SECONDS = 4;
export const SHATTER_MUL = 1.5;
export const ARC_MUL = 1.5;
export const ARC_SHOCK_MUL = 1.5;
export const ARC_SHOCK_SECONDS = 0.6;
export const ARC_CHAIN_RANGE = 6;
export const ARC_CHAIN_FRACTION = 0.5;
export const SLUMP_SECONDS = 6;

const has = (mask: number, s: Status): boolean => (mask & (1 << s)) !== 0;

/**
 * What a verb does to a fighter carrying the statuses in `mask` (bit i = status i active).
 * Pure: the same inputs always give the same answer, and nothing is applied here.
 */
export function reactFighter(verb: Verb, mask: number): Reaction {
  const r: Reaction = { mul: 1, name: '', add: [], remove: [], suppress: [], steam: false, shockMul: 1 };
  switch (verb) {
    case 'heat':
      if (has(mask, Status.Soaked)) {
        // Scald: the fire and the water cancel into steam.
        r.name = 'scald';
        r.remove.push(Status.Soaked);
        r.suppress.push(Status.Burning);
        r.steam = true;
      } else if (has(mask, Status.Frozen)) {
        // Thaw: Frozen ends.
        r.name = 'thaw';
        r.remove.push(Status.Frozen);
      }
      if (has(mask, Status.Chilled)) r.remove.push(Status.Chilled);
      break;
    case 'wet':
      if (has(mask, Status.Burning)) {
        r.name = 'scald';
        r.remove.push(Status.Burning);
        r.suppress.push(Status.Soaked);
        r.steam = true;
      }
      break;
    case 'cold':
      if (has(mask, Status.Soaked)) {
        r.name = 'flashfreeze';
        r.add.push([Status.Frozen, FLASH_FREEZE_SECONDS]);
        r.remove.push(Status.Soaked);
      } else if (has(mask, Status.Chilled)) {
        // A second COLD hit on a Chilled fighter freezes.
        r.name = 'flashfreeze';
        r.add.push([Status.Frozen, CHILL_FREEZE_SECONDS]);
        r.remove.push(Status.Chilled);
        r.suppress.push(Status.Chilled);
      }
      break;
    case 'impact':
      if (has(mask, Status.Frozen)) {
        r.name = 'shatter';
        r.mul = SHATTER_MUL;
        r.remove.push(Status.Frozen);
      }
      break;
    case 'gust':
      if (has(mask, Status.Soaked)) {
        r.name = 'windchill';
        r.add.push([Status.Chilled, WINDCHILL_SECONDS, 0.25]);
      }
      break;
    case 'shock':
      if (has(mask, Status.Soaked)) {
        r.name = 'arc';
        r.mul = ARC_MUL;
        r.shockMul = ARC_SHOCK_MUL;
      }
      break;
    default:
      break;
  }
  return r;
}

// ---------------------------------------------------------------------------
// Verb vs construct (pure; applied by the host, who owns construct health)
// ---------------------------------------------------------------------------

export interface ConstructReaction {
  mul: number;
  /** The hit starts (or refreshes) Slump. */
  slump: boolean;
  name: string;
}

export function constructDamage(def: ConstructDef, verb: Verb, slumped: boolean): ConstructReaction {
  let mul = 1;
  let slump = false;
  let name = '';
  if (def.element === 'earth' && verb === 'wet') { slump = true; name = 'slump'; }
  if (def.element === 'ice') {
    if (verb === 'heat') { mul *= 3; name = 'thaw'; } else if (verb === 'impact') { mul *= 1.5; name = 'shatter'; }
  }
  if (slumped || slump) mul *= 2;
  return { mul, slump, name };
}

// ---------------------------------------------------------------------------
// Verb vs entities and the world (owner of the acting projectile / area hit)
// ---------------------------------------------------------------------------

const MAX_CHEM_ZONES_PER_OWNER = 5;
/** Marker in a projectile's `zonesSeen`: it has already fanned a flame. */
const FLASHFIRE_DONE = -1;
const scratchFluid: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
const tmpA: Vec3 = v3();
const tmpB: Vec3 = v3();

const flammable = (s: Surface): boolean => s === Surface.Grass || s === Surface.Reeds || s === Surface.Wood || s === Surface.Moss;

/** Spawn one of the shared zones unless one of the same kind already covers the spot or the owner has too many. */
export function spawnChemZone(sim: Sim, owner: SimFighter, arch: string, pos: Vec3, life?: number): Zone | null {
  if (!owner.local) return null;
  const zones = sim.zoneList;
  let mine = 0;
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (!z.alive || z.arch !== arch) continue;
    if (z.owner === owner.id) mine++;
    const dx = z.pos.x - pos.x, dz = z.pos.z - pos.z;
    const near = z.fullRadius * 0.6;
    if (dx * dx + dz * dz < near * near && Math.abs(z.pos.y - pos.y) < 2.5) return null;
  }
  if (mine >= MAX_CHEM_ZONES_PER_OWNER) return null;
  return sim.spawnZone(owner, arch, pos, life !== undefined ? { life } : undefined);
}

/** Scald: a steam cloud. */
export function steamAt(sim: Sim, owner: SimFighter, pos: Vec3): void {
  if (spawnChemZone(sim, owner, 'chem.steam', pos)) sim.cue('chem.scald', owner, { pos, scale: 4, dur: 0.6 });
}

/** Flashfire: a tongue of flame from `from` along the gust. */
export function flashfire(sim: Sim, owner: SimFighter, from: Vec3, dir: Vec3): void {
  let dx = dir.x, dz = dir.z;
  const l = Math.hypot(dx, dz);
  if (l < 1e-4) return;
  dx /= l; dz /= l;
  let made = false;
  for (let k = 1; k <= 2; k++) {
    tmpA.x = from.x + dx * 2.6 * k; tmpA.z = from.z + dz * 2.6 * k;
    tmpA.y = sim.col.groundHeight(tmpA.x, tmpA.z, from.y + 1.5);
    if (Math.abs(tmpA.y - from.y) > 3) break;
    if (spawnChemZone(sim, owner, 'chem.fire', tmpA, 3)) made = true;
  }
  if (made) sim.cue('chem.flashfire', owner, { pos: from, dir: v3(dx, 0, dz), scale: 5.2, dur: 0.6 });
}

function overWater(sim: Sim, pos: Vec3, reach: number): FluidSample | null {
  const f = sim.world.fluidAt(pos.x, pos.z, scratchFluid);
  if (!f || f.kind === FluidKind.Lava) return null;
  if (pos.y - f.level > reach || f.level - pos.y > f.depth + 0.5) return null;
  return f;
}

/**
 * What a verb does to the ground or water at a point: Scald on water, Wildfire on
 * grass and wood, an ice sheet over open water, a dust cloud off sand.
 */
export function chemWorld(sim: Sim, owner: SimFighter, verb: Verb, pos: Vec3, reach: number): void {
  if (!owner.local) return;
  if (verb === 'heat') {
    const w = overWater(sim, pos, reach);
    if (w) {
      tmpB.x = pos.x; tmpB.y = w.level; tmpB.z = pos.z;
      steamAt(sim, owner, tmpB);
      return;
    }
    if (sim.env.rain > 0.5) return;
    const g = sim.col.groundHeight(pos.x, pos.z, pos.y + 0.5);
    if (pos.y - g > reach) return;
    if (!flammable(sim.world.surfaceAt(pos.x, pos.z)) || Math.abs(g - sim.world.heightAt(pos.x, pos.z)) > 0.3) return;
    tmpB.x = pos.x; tmpB.y = g; tmpB.z = pos.z;
    if (spawnChemZone(sim, owner, 'chem.fire', tmpB)) sim.cue('chem.wildfire', owner, { pos: tmpB, scale: 2.2, dur: 0.6 });
  } else if (verb === 'cold') {
    const w = overWater(sim, pos, reach);
    if (!w || w.depth < 0.3) return;
    const cons = sim.constructList;
    for (let i = 0; i < cons.length; i++) {
      const c = cons[i];
      if (!c.alive || c.arch !== 'chem.ice') continue;
      const dx = c.pos.x - pos.x, dz = c.pos.z - pos.z;
      if (dx * dx + dz * dz < 9) return;
    }
    tmpB.x = pos.x; tmpB.y = w.level; tmpB.z = pos.z;
    if (sim.spawnConstruct(owner, 'chem.ice', tmpB)) sim.cue('chem.freeze', owner, { pos: tmpB, scale: 3, dur: 0.6 });
  } else if (verb === 'gust') {
    const g = sim.col.groundHeight(pos.x, pos.z, pos.y + 0.5);
    if (pos.y - g > reach) return;
    if (sim.world.surfaceAt(pos.x, pos.z) !== Surface.Sand || Math.abs(g - sim.world.heightAt(pos.x, pos.z)) > 0.3) return;
    if (sim.world.fluidAt(pos.x, pos.z, scratchFluid)) return;
    tmpB.x = pos.x; tmpB.y = g; tmpB.z = pos.z;
    if (spawnChemZone(sim, owner, 'chem.dust', tmpB)) sim.cue('chem.gritstorm', owner, { pos: tmpB, scale: 4, dur: 0.6 });
  }
}

const zoneTouches = (z: Zone, pos: Vec3, radius: number): boolean => {
  const dx = z.pos.x - pos.x, dz = z.pos.z - pos.z;
  const r = z.radius + radius;
  return dx * dx + dz * dz <= r * r && pos.y + radius >= z.pos.y - 1 && pos.y - radius <= z.pos.y + z.def.height;
};

/**
 * An area hit (sphere / cone) carrying a verb: douses or boils zones, clears clouds,
 * fans flames, catches opposing shots, and then touches the world.
 */
export function chemArea(sim: Sim, owner: SimFighter, verb: Verb, center: Vec3, radius: number, dir: Vec3 | null): void {
  if (!owner.local || verb === 'none' || verb === 'impact' || verb === 'shock') return;
  const zones = sim.zoneList;
  const zoneCount = zones.length; // zones spawned by the reactions below are not revisited
  for (let i = 0; i < zoneCount; i++) {
    const z = zones[i];
    if (!z.alive || !zoneTouches(z, center, radius)) continue;
    const zv = z.def.verb;
    if ((verb === 'heat' && zv === 'wet') || (verb === 'wet' && zv === 'heat')) {
      tmpA.x = z.pos.x; tmpA.y = z.pos.y; tmpA.z = z.pos.z;
      sim.removeEntity(z, 'reaction');
      steamAt(sim, owner, tmpA);
    } else if (verb === 'gust') {
      if (z.def.blownAway) {
        sim.cue('chem.clear', owner, { pos: z.pos, scale: z.radius, dur: 0.5 });
        sim.removeEntity(z, 'reaction');
      } else if (zv === 'heat' && dir) {
        flashfire(sim, owner, z.pos, dir);
      }
    }
  }
  if (verb !== 'cold') {
    const want: Verb = verb === 'heat' ? 'wet' : 'heat';
    if ((want === 'wet' ? sim.wetProjectiles : sim.heatProjectiles) > 0) {
      const list = sim.projList;
      for (let i = 0; i < list.length; i++) {
        const q = list[i];
        if (!q.alive || q.owner === owner.id || q.def.hit.verb !== want) continue;
        const dx = q.pos.x - center.x, dy = q.pos.y - center.y, dz = q.pos.z - center.z;
        const r = radius + q.radius;
        if (dx * dx + dy * dy + dz * dz > r * r) continue;
        tmpA.x = q.pos.x; tmpA.y = q.pos.y; tmpA.z = q.pos.z;
        sim.removeEntity(q, 'reaction');
        if (verb === 'gust') { if (dir) flashfire(sim, owner, tmpA, dir); } else steamAt(sim, owner, tmpA);
      }
    }
  }
  chemWorld(sim, owner, verb, center, radius + 1);
}

/**
 * Per-tick chemistry of a flying projectile (owner's copy). Returns true when the
 * projectile was consumed by a reaction.
 */
export function chemProjectile(sim: Sim, p: Projectile & { zonesSeen: number[] }, owner: SimFighter): boolean {
  const verb = p.def.hit.verb;
  if (verb !== 'heat' && verb !== 'wet' && verb !== 'gust') return false;
  const zones = sim.zoneList;
  const zoneCount = zones.length;
  for (let i = 0; i < zoneCount; i++) {
    const z = zones[i];
    if (!z.alive || !zoneTouches(z, p.pos, p.radius)) continue;
    const zv = z.def.verb;
    if ((verb === 'heat' && zv === 'wet') || (verb === 'wet' && zv === 'heat')) {
      tmpA.x = p.pos.x; tmpA.y = z.pos.y; tmpA.z = p.pos.z;
      sim.removeEntity(z, 'reaction');
      sim.removeEntity(p, 'reaction');
      steamAt(sim, owner, tmpA);
      return true;
    }
    if (verb === 'gust') {
      if (z.def.blownAway) {
        sim.cue('chem.clear', owner, { pos: z.pos, scale: z.radius, dur: 0.5 });
        sim.removeEntity(z, 'reaction');
      } else if (zv === 'heat' && p.zonesSeen.indexOf(FLASHFIRE_DONE) < 0) {
        // one tongue of flame per gust, or it would chase its own fire
        p.zonesSeen.push(FLASHFIRE_DONE);
        flashfire(sim, owner, z.pos, p.vel);
      }
    }
  }
  if (verb === 'wet') return false; // the HEAT side acts when two shots meet
  const want: Verb = verb === 'heat' ? 'wet' : 'heat';
  if ((want === 'wet' ? sim.wetProjectiles : sim.heatProjectiles) === 0) return false;
  const list = sim.projList;
  for (let i = 0; i < list.length; i++) {
    const q = list[i];
    if (!q.alive || q === p || q.owner === p.owner || q.def.hit.verb !== want) continue;
    const dx = q.pos.x - p.pos.x, dy = q.pos.y - p.pos.y, dz = q.pos.z - p.pos.z;
    const r = p.radius + q.radius + 0.25;
    if (dx * dx + dy * dy + dz * dz > r * r) continue;
    if (verb === 'heat') {
      tmpA.x = (p.pos.x + q.pos.x) * 0.5; tmpA.y = (p.pos.y + q.pos.y) * 0.5; tmpA.z = (p.pos.z + q.pos.z) * 0.5;
      sim.removeEntity(q, 'reaction');
      sim.removeEntity(p, 'reaction');
      tmpA.y = Math.max(tmpA.y - 1.5, sim.col.groundHeight(tmpA.x, tmpA.z, tmpA.y));
      steamAt(sim, owner, tmpA);
      return true;
    }
    // gust meets a fire shot: it becomes a tongue of flame along the gust
    tmpA.x = q.pos.x; tmpA.z = q.pos.z;
    tmpA.y = sim.col.groundHeight(q.pos.x, q.pos.z, q.pos.y);
    sim.removeEntity(q, 'reaction');
    if (p.zonesSeen.indexOf(FLASHFIRE_DONE) < 0) {
      p.zonesSeen.push(FLASHFIRE_DONE);
      flashfire(sim, owner, tmpA, p.vel);
    }
  }
  return false;
}
