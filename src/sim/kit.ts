// Small helpers for writing fighter kits against the contract in ./types,
// and the inert `dummy` fighter (training target, 300 health, never acts).
//
// A kit is plain data plus a few callbacks; everything it does goes through
// `ISim`. A minimal strike chain and a charged heavy look like this:
//
//   const jab = hitSpec(8, 'impact', 'earth', { knock: 3, melee: true });
//   const strike = chain({ id: 'bo.jabs', name: 'Jabs', text: 'Two quick jabs.', icon: 'fist' },
//     step(0.12, 0.22, 'jabL', (sim, f) => { strikeTarget(sim, f, 2.6, 0.6, jab); }),
//     step(0.12, 0.30, 'jabR', (sim, f) => { strikeTarget(sim, f, 2.6, 0.6, jab); }));
//
//   const heavy = charged({ id: 'bo.boulder', name: 'Boulder', text: 'Hold to throw harder.', icon: 'boulder',
//     min: 0.3, max: 1.2, recover: 0.4, pose: 'throwR', moveMul: 0.6 },
//     (sim, f, charge) => { sim.spawnProjectile(f, 'bo.boulder', { charge }); });
//
// Things worth knowing that the types do not say:
//  - Cooldown, Breath and the ultimate meter are paid at release, not at the press.
//  - `release` runs only on the client that simulates the fighter. Whatever it spawns is replicated for you.
//  - Vectors handed to you (and the arrays from the `…InSphere` / `…InCone` queries) may be reused: copy to keep.

import { v3, type Vec3 } from '../core/math';
import { defineFighter } from './registry';
import { lerpRange } from './projectiles';
import type {
  AbilityAi, AbilityDef, AbilityStep, ElementId, Fighter, GuardDef, HitOpts, HitSpec, IconId, ISim, PassiveDef, PoseId,
  Slot, Verb,
} from './types';

export { lerpRange };

// ---------------------------------------------------------------------------
// Hits
// ---------------------------------------------------------------------------

/**
 * A hit. `extra` adds anything else a HitSpec can carry.
 *   hitSpec(14, 'heat', 'fire', { knock: 6, statuses: [[Status.Burning, 3]] })
 */
export function hitSpec(damage: number, verb: Verb, element: ElementId, extra?: Partial<Omit<HitSpec, 'damage' | 'verb' | 'element'>>): HitSpec {
  return extra ? { damage, verb, element, ...extra } : { damage, verb, element };
}

/** A copy of a hit with its damage and knockback scaled (charge, combos). The statuses are shared, not copied. */
export function scaleHit(spec: HitSpec, damageMul: number, knockMul = damageMul): HitSpec {
  const s: HitSpec = { ...spec, damage: spec.damage * damageMul };
  if (spec.knock !== undefined) s.knock = spec.knock * knockMul;
  if (spec.knockUp !== undefined) s.knockUp = spec.knockUp * knockMul;
  return s;
}

// ---------------------------------------------------------------------------
// Abilities
// ---------------------------------------------------------------------------

type Release = AbilityStep['release'];

/** One move of an ability: `windup` seconds to the release, `recover` seconds before the next attack. */
export function step(windup: number, recover: number, pose: PoseId, release: Release): AbilityStep {
  return { windup, recover, pose, release };
}

export interface AbilityHead {
  id: string;
  name: string;
  text: string;
  icon: IconId;
  ai?: AbilityAi;
}

/**
 * The strike chain (left mouse, quick clicks): each use plays the next step, starting over after 0.9 s idle.
 * No cooldown; costs TUNING.strikeBreath per strike unless `breath` says otherwise.
 */
export function chain(head: AbilityHead & { breath?: number }, ...steps: AbilityStep[]): AbilityDef {
  if (steps.length === 0) throw new Error(`chain(${head.id}): needs at least one step`);
  return { ...head, slot: 'strike', cooldown: 0, steps };
}

export interface ChargedHead extends AbilityHead {
  /** Shortest hold before it can be let go (the wind-up). */
  min: number;
  /** Hold time for a full charge. */
  max: number;
  recover: number;
  pose: PoseId;
  /** Slot (default 'heavy': hold the strike button). */
  slot?: Exclude<Slot, 'guard' | 'strike'>;
  cooldown?: number;
  breath?: number;
  /** Movement multiplier while charging. */
  moveMul?: number;
  needsGround?: boolean;
}

/**
 * A hold-to-charge ability. `release` receives the charge, 0 at `min` seconds held up to 1 at `max`.
 * It lets go by itself 0.6 s after reaching full charge.
 */
export function charged(head: ChargedHead, release: Release): AbilityDef {
  const { min, max, recover, pose, slot, cooldown, moveMul, ...rest } = head;
  const def: AbilityDef = {
    ...rest,
    slot: slot ?? 'heavy',
    cooldown: cooldown ?? 0,
    steps: [{ windup: min, recover, pose, release }],
    hold: moveMul !== undefined ? { max: Math.max(max, min), moveMul } : { max: Math.max(max, min) },
  };
  return def;
}

/** An ability that can never be used (for kits with fewer abilities than slots, and the dummy). */
export function inertAbility(slot: Exclude<Slot, 'guard'>, id: string): AbilityDef {
  return {
    id, name: '—', text: '', slot, icon: 'null', cooldown: 0, breath: 0,
    steps: [{ windup: 0.2, recover: 0.2, pose: 'cast', release: () => {} }],
    canUse: () => false,
  };
}

/** The plain guard: TUNING.guardReduction in the frontal arc, nothing special. */
export const PLAIN_GUARD: GuardDef = { name: 'Guard', text: 'Blocks most of a frontal hit.', icon: 'shield' };
/** A passive that does nothing. */
export const NO_PASSIVE: PassiveDef = { name: '—', text: '' };

// ---------------------------------------------------------------------------
// Directions
// ---------------------------------------------------------------------------

/** A direction flattened onto the ground and normalised (facing −Z when it was vertical). */
export function flatDir(dir: Vec3, out: Vec3 = v3()): Vec3 {
  const l = Math.hypot(dir.x, dir.z);
  if (l < 1e-6) { out.x = 0; out.y = 0; out.z = -1; return out; }
  out.x = dir.x / l; out.y = 0; out.z = dir.z / l;
  return out;
}

/** The fighter's look direction along the ground. */
export function flatAim(sim: ISim, f: Fighter, out: Vec3 = v3()): Vec3 {
  return flatDir(sim.aimDir(f, out), out);
}

/** The horizontal unit vector to the right of a direction. */
export function rightOf(dir: Vec3, out: Vec3 = v3()): Vec3 {
  const l = Math.hypot(dir.x, dir.z);
  if (l < 1e-6) { out.x = 1; out.y = 0; out.z = 0; return out; }
  const x = -dir.z / l, z = dir.x / l;
  out.x = x; out.y = 0; out.z = z;
  return out;
}

/** `origin + dir × dist` (dir need not be unit length: it is used as given). */
export function along(origin: Vec3, dir: Vec3, dist: number, out: Vec3 = v3()): Vec3 {
  out.x = origin.x + dir.x * dist; out.y = origin.y + dir.y * dist; out.z = origin.z + dir.z * dist;
  return out;
}

/** The ground point `dist` metres ahead of the fighter along its look direction. */
export function groundAhead(sim: ISim, f: Fighter, dist: number, out: Vec3 = v3()): Vec3 {
  flatAim(sim, f, out);
  const x = f.body.pos.x + out.x * dist, z = f.body.pos.z + out.z * dist;
  out.x = x; out.z = z;
  out.y = sim.col.groundHeight(x, z, f.body.pos.y + 1);
  return out;
}

// ---------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------

/** Call `fn` for each living enemy in a cone from the eye along the aim. Safe to hit, heal or spawn from inside. */
export function forEachEnemyInCone(sim: ISim, f: Fighter, range: number, halfAngle: number, fn: (enemy: Fighter, index: number) => void): number {
  const list = sim.enemiesInCone(f, range, halfAngle).slice();
  for (let i = 0; i < list.length; i++) fn(list[i], i);
  return list.length;
}

/** Call `fn` for each living enemy whose body touches a sphere. */
export function forEachEnemyInSphere(sim: ISim, f: Fighter, center: Vec3, radius: number, fn: (enemy: Fighter, index: number) => void): number {
  const list = sim.fightersInSphere(center, radius).slice();
  let n = 0;
  for (let i = 0; i < list.length; i++) if (sim.isEnemy(f, list[i])) fn(list[i], n++);
  return n;
}

/** Call `fn` for each living ally (not the fighter itself) whose body touches a sphere. */
export function forEachAllyInSphere(sim: ISim, f: Fighter, center: Vec3, radius: number, fn: (ally: Fighter, index: number) => void): number {
  const list = sim.fightersInSphere(center, radius).slice();
  let n = 0;
  for (let i = 0; i < list.length; i++) if (list[i] !== f && !sim.isEnemy(f, list[i])) fn(list[i], n++);
  return n;
}

const strikePoint: Vec3 = v3();

/**
 * The usual single-target strike: hit the enemy nearest the crosshair within reach.
 * With nobody there, the blow lands on an enemy's construct straight ahead instead
 * (so that walls and domes can be broken by hand). Returns the fighter hit, or null.
 */
export function strikeTarget(sim: ISim, f: Fighter, range: number, halfAngle: number, spec: HitSpec, opts?: HitOpts): Fighter | null {
  const t = sim.targetInCone(f, range, halfAngle);
  if (t) {
    sim.hit(f, t, spec, opts);
    return t;
  }
  const dmg = spec.damage * (spec.constructMul ?? 1) * (opts && opts.scale !== undefined ? opts.scale : 1);
  if (dmg > 0 || spec.verb !== 'none') {
    const p = sim.aimPoint(f, range, strikePoint);
    const list = sim.constructsInSphere(p, 0.35);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const owner = sim.fighters.get(c.owner);
      if (c.owner === f.id || (owner && !sim.isEnemy(f, owner))) continue;
      sim.damageConstruct(f, c, dmg, spec.verb, p);
      break;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// The dummy
// ---------------------------------------------------------------------------

/** Hidden training target: 300 health, no abilities, never acts. Add it with `sim.addFighter({ def: 'dummy', … })`. */
export const DUMMY = defineFighter({
  id: 'dummy',
  name: 'Practice Post',
  title: 'the Patient',
  school: 'None',
  faction: 'Wild',
  role: 'Target',
  difficulty: 1,
  quote: '…',
  bio: 'A weighted post that takes whatever you give it.',
  element: 'neutral',
  colors: [0x9a8f7a, 0x5c5548, 0xd8cfb8],
  maxHp: 300,
  hidden: true,
  abilities: {
    strike: inertAbility('strike', 'dummy.strike'),
    heavy: inertAbility('heavy', 'dummy.heavy'),
    signature: inertAbility('signature', 'dummy.signature'),
    tech1: inertAbility('tech1', 'dummy.tech1'),
    tech2: inertAbility('tech2', 'dummy.tech2'),
    mobility: inertAbility('mobility', 'dummy.mobility'),
    ultimate: inertAbility('ultimate', 'dummy.ultimate'),
  },
  guard: PLAIN_GUARD,
  passive: NO_PASSIVE,
});
