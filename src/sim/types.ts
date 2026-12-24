// Combat simulation contract.
//
// The simulation is plain TypeScript (no three.js, no DOM) so the local player,
// host-run bots and unit tests share one implementation. Presentation (effects,
// sound, avatars, HUD) only listens to `SimEvents`.
//
// AUTHORITY (see docs/DESIGN.md §7)
//  - A fighter is simulated ("local") on exactly one client: its player's, or
//    the host's for bots. Everyone else sees it interpolated from snapshots.
//  - Ability code runs only for local fighters. What it spawns (projectiles,
//    zones, constructs, cues) is replicated as small events and then simulated
//    identically on every client, but only the owner's copy has consequences.
//  - The owner of an attack decides that a hit landed and sends a claim; the
//    victim's owner resolves it (guard, Turn, dodge frames, chemistry), applies
//    it and broadcasts the result.
//  - Zones are checked by each local fighter against itself.
//  - The host owns construct health and match rules.
//
// Units: metres, seconds, radians. Time is the session's synchronised clock.

import type { Emitter } from '../core/events';
import type { Rng, Vec3 } from '../core/math';
import type { IWorldQuery, Surface } from '../world/api';
import type { CharacterBody, ICharacterController, ICollisionWorld, MoveInput, MoveMode, MoveStats } from './physics/api';

// ---------------------------------------------------------------------------
// Elements, verbs, statuses
// ---------------------------------------------------------------------------

/** Visual / audio family of an effect. Matches ELEMENT_COLORS in render/shared.ts. */
export type ElementId = 'fire' | 'water' | 'ice' | 'earth' | 'air' | 'lightning' | 'steam' | 'neutral';

/** What a hit does to the world, for chemistry. */
export type Verb = 'none' | 'heat' | 'wet' | 'cold' | 'impact' | 'gust' | 'shock';

export const enum Status {
  /** Damage over time (mag = damage per second). Cleared by Soaked. */
  Burning = 0,
  /** Wet: enables Flash-freeze and Arc, weakens own fire. Cleared by Burning. */
  Soaked = 1,
  /** Slowed by cold (mag = fraction, default 0.25). A second COLD hit freezes. */
  Chilled = 2,
  /** Cannot move or act. Hard control. */
  Frozen = 3,
  /** Cannot move, can act; immune to knockback. Hard control. */
  Rooted = 4,
  /** Cannot act, drifts. Hard control. */
  Shocked = 5,
  /** Vision cut (mag = visible distance in metres). */
  Blinded = 6,
  /** Slowed (mag = fraction). */
  Slowed = 7,
  /** Signature, techniques and ultimate locked. */
  Hushed = 8,
  /** Thrown into the air by a control effect: +25% knockback taken until landing. Hard control for immunity purposes. */
  Launched = 9,
  /** Faster movement and attacks (mag = fraction). */
  Hasted = 10,
  /** Takes less damage (mag = fraction reduced). */
  Fortified = 11,
  /** Cannot be damaged or displaced (respawn protection, some dashes). */
  Invulnerable = 12,
  /** Deals more damage (mag = fraction). */
  Empowered = 13,
}
export const STATUS_COUNT = 14;
export const STATUS_NAMES: string[] = [
  'Burning', 'Soaked', 'Chilled', 'Frozen', 'Rooted', 'Shocked', 'Blinded', 'Slowed', 'Hushed', 'Launched', 'Hasted', 'Fortified', 'Invulnerable', 'Empowered',
];
/** Statuses that count as hard control (capped at HARD_CC_MAX, then HARD_CC_IMMUNITY seconds of immunity). */
export const HARD_CC: readonly Status[] = [Status.Frozen, Status.Rooted, Status.Shocked, Status.Launched];

export interface StatusState {
  /** Session time at which it ends (0 = not active). */
  until: number;
  mag: number;
  /** Fighter id that applied it (-1 for the world). */
  src: number;
}

// ---------------------------------------------------------------------------
// Global tuning (docs/DESIGN.md §3)
// ---------------------------------------------------------------------------

export const TUNING = {
  breathMax: 100,
  breathRegen: 30,
  breathRegenDelay: 0.8,
  strikeBreath: 5,
  heavyBreath: 25,
  turnBreath: 12,
  turnRefund: 20,
  guardHoldDrain: 8,
  guardDrainPerDamage: 0.6,
  guardReduction: 0.7,
  /** Half-angle of the guard arc, radians (140° total). */
  guardHalfAngle: 1.22,
  guardRaise: 0.1,
  guardBreakStagger: 1.2,
  windedStrikeMul: 0.6,
  /** Seconds after pressing guard during which a Turn succeeds. */
  turnWindow: 0.25,
  /** Lock-out after a Turn that caught nothing. */
  turnWhiff: 0.4,
  turnSpeedMul: 1.3,
  /** Holding the strike button this long starts charging the heavy. */
  heavyHoldThreshold: 0.22,
  /** A buffered button press is remembered this long. */
  inputBuffer: 0.25,
  hpRegen: 12,
  hpRegenDelay: 6,
  hardCcMax: 1.5,
  hardCcImmunity: 4,
  /** Knockback multiplier at zero health (linear from 1 at full). */
  knockbackAtZero: 2,
  ultPerDamageDealt: 1 / 8,
  ultPerDamageTaken: 1 / 16,
  ultPerSecond: 0.3,
  lavaDps: 25,
  lavaBounce: 11,
  maxConstructsPerFighter: 6,
  maxConstructs: 48,
  respawnDelay: 3.5,
  respawnProtect: 2,
  /** Impact speed (m/s) into terrain above which a knocked-back fighter takes damage. */
  slamSpeed: 13,
} as const;

// ---------------------------------------------------------------------------
// Hits
// ---------------------------------------------------------------------------

export type HitWeight = 'light' | 'heavy' | 'ult';

/** What an attack does when it connects. Plain data so it can cross the network. */
export interface HitSpec {
  damage: number;
  verb: Verb;
  element: ElementId;
  /** Knockback speed (m/s) along the hit direction, before health scaling. Negative pulls toward the attacker. */
  knock?: number;
  /** Extra upward speed (m/s). */
  knockUp?: number;
  /** Statuses applied to the victim: [status, seconds, magnitude?]. */
  statuses?: [Status, number, number?][];
  /** Feel class: scales hit-stop, camera and sound. Default 'light'. */
  weight?: HitWeight;
  /** Breaks guard: drains double Breath and staggers a winded guard. Heavies set this. */
  guardBreak?: boolean;
  /** Ignores guard entirely (grabs, ground effects). Still dodged by dodge frames. */
  unblockable?: boolean;
  /** Close-range blow: a successful Turn staggers the attacker instead of returning anything. */
  melee?: boolean;
  /** Removes shields before damage. */
  stripShield?: boolean;
  /** Damage multiplier against constructs (default 1). */
  constructMul?: number;
  /** Counts as the control-type Launched (adds the status until landing). */
  launch?: boolean;
}

export const enum HitFlag {
  Blocked = 1,
  Turned = 2,
  Dodged = 4,
  Immune = 8,
  /** A chemistry reaction made it stronger (Shatter, Arc…). */
  Reaction = 16,
  Killed = 32,
  GuardBroken = 64,
  Shielded = 128,
  FromBehind = 256,
  /** Self-inflicted / environmental (lava, fall, zone tick). */
  World = 512,
}

/** Outcome of a resolved hit, broadcast by the victim's owner. */
export interface HitResult {
  victim: number;
  /** -1 for the world. */
  attacker: number;
  damage: number;
  /** Victim health after the hit. */
  hp: number;
  flags: number;
  element: ElementId;
  weight: HitWeight;
  /** Name of the reaction, if any ('scald' | 'thaw' | 'flashfreeze' | 'shatter' | 'arc' | 'windchill' | 'flashfire'). */
  reaction?: string;
  point: Vec3;
  /** Unit direction the blow travelled. */
  dir: Vec3;
  /** Ability id that caused it, when known. */
  ability?: string;
  /** Entity (projectile / zone) that caused it, when there was one. */
  entity?: number;
  /** Damage removed by the victim's guard (for the `blocked` statistic). */
  blocked?: number;
  /** Seconds the attacker is staggered by this result (a melee blow that was Turned). Applied by the attacker's owner. */
  stagger?: number;
}

// ---------------------------------------------------------------------------
// Replicated entities: projectiles, zones, constructs
// ---------------------------------------------------------------------------

/** Linear charge scaling: value = lerp(min, max, charge). */
export type Range2 = [min: number, max: number];

export interface ProjectileDef {
  /** Unique archetype name, e.g. 'teo.sparkKick'. Also the key for its visual skin. */
  arch: string;
  element: ElementId;
  speed: number | Range2;
  /** Downward acceleration (0 = straight). */
  gravity?: number;
  /** Collision radius against the world and fighters. */
  radius: number | Range2;
  /** Seconds before it fizzles. */
  life: number;
  /** Maximum travel distance (metres); fizzles beyond. */
  range?: number;
  hit: HitSpec;
  /** Charge scaling of hit.damage / hit.knock (replaces the base values). */
  damage?: Range2;
  knock?: Range2;
  /** Damage multiplier falls linearly to `min` between `start` and `end` metres travelled. */
  falloff?: { start: number; end: number; min: number };
  /** Passes through this many fighters before stopping (default 0). */
  pierce?: number;
  /** Bounces off the world this many times. */
  bounces?: number;
  /** Runs along the ground (ground waves): follows terrain height, dies on walls and drops over 3 m. */
  hugGround?: boolean;
  /** Passes through constructs / the world (rare; beams of sound, ghosts). */
  ignoreWorld?: boolean;
  /** Area damage where it ends. `falloff` is the damage fraction at the edge (default 0.5). */
  explode?: { radius: number | Range2; hit?: HitSpec; falloff?: number; self?: boolean };
  /** Zone / construct archetype left where it ends (on the ground below the impact). */
  leaveZone?: string;
  leaveConstruct?: string;
  /** Can be sent back by a Turn (default true). */
  turnable?: boolean;
  /** Steering toward `target` in radians per second. */
  homing?: number;
  /** Owner-side hooks (run only where the owner is simulated). */
  onHitFighter?(sim: ISim, p: Projectile, victim: Fighter): void;
  onEnd?(sim: ISim, p: Projectile, reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void;
  onTick?(sim: ISim, p: Projectile, dt: number): void;
}

export interface ZoneDef {
  arch: string;
  element: ElementId;
  verb: Verb;
  /** Cylinder radius and height (centred on pos.y, reaching `height` up and 1 m down). */
  radius: number;
  height: number;
  life: number;
  /** Who it affects. Default 'enemies'. */
  affects?: 'enemies' | 'allies' | 'all';
  /** Applied every `tickEvery` seconds to affected fighters inside (no knock by default). */
  tickEvery?: number;
  hit?: HitSpec;
  /** Healing per second for affected fighters. */
  heal?: number;
  /** Statuses refreshed while inside: [status, seconds, magnitude?]. */
  statuses?: [Status, number, number?][];
  /** Movement speed multiplier while inside. */
  speedMul?: number;
  /** Ground traction multiplier while inside (ice 0.15). */
  tractionMul?: number;
  /** Acceleration applied to bodies inside: along the zone's yaw (lanes) and upward (updrafts). */
  push?: number;
  lift?: number;
  /** Blocks sight for bots and hides fighters' outlines (steam, dust). */
  obscures?: boolean;
  /** Enemy projectiles entering are destroyed / slowed (multiplier on speed and damage; 0 destroys). */
  projectileMul?: number;
  /** A GUST hit or projectile passing through removes it (clouds). */
  blownAway?: boolean;
  /** Radius grows from this fraction to full over `growTime` seconds. */
  growFrom?: number;
  growTime?: number;
  /** The centre follows its owner's (displayed) feet: auras, storms carried by a fighter. */
  follow?: boolean;
  /** Owner-of-the-victim hook, each tick a local fighter is inside. */
  onInside?(sim: ISim, z: Zone, f: Fighter, dt: number): void;
  /** Zone-owner hooks. */
  onSpawn?(sim: ISim, z: Zone): void;
  onExpire?(sim: ISim, z: Zone): void;
}

export type ConstructShape = 'wall' | 'pillar' | 'slab' | 'sheet' | 'dome' | 'ring';

export interface ConstructDef {
  arch: string;
  element: ElementId;
  shape: ConstructShape;
  /** wall: width, height, thickness. pillar: diameter, height, diameter. slab/sheet: width, thickness, depth. dome/ring: diameter, height, diameter. */
  size: [number, number, number];
  hp: number;
  life: number;
  /** Seconds to rise out of the ground. While rising it carries and then launches whoever stands on it. */
  riseTime: number;
  surface: Surface;
  /** Needs its owner on the ground to cast (earth). Default true. */
  needsGround?: boolean;
  /** Fighters walk through; only projectiles are stopped (thin veils). */
  noPlayer?: boolean;
  /** Ring: number of pillars placed around the circle. */
  count?: number;
  /** Hit applied once to enemies standing where it rises. */
  riseHit?: HitSpec;
  /** Traction multiplier for bodies standing on it (ice sheet 0.15). */
  tractionMul?: number;
  onDestroy?(sim: ISim, c: Construct, by: number): void;
}

export type RemoveReason = 'hit' | 'world' | 'expire' | 'destroyed' | 'turned' | 'cancel' | 'reaction';

export interface EntityBase {
  /** (owner id << 20) | counter: unique without coordination. */
  id: number;
  arch: string;
  owner: number;
  /** Team of the owner at spawn (0 = no team). */
  team: number;
  born: number;
  pos: Vec3;
  /** True on the client that simulates the owner. */
  local: boolean;
  alive: boolean;
  /** 0–1 charge it was cast with. */
  charge: number;
}
export interface Projectile extends EntityBase {
  kind: 'proj';
  def: ProjectileDef;
  vel: Vec3;
  radius: number;
  travelled: number;
  damageMul: number;
  /** Fighter ids already hit (pierce). */
  hitIds: number[];
  bouncesLeft: number;
  /** Times it has been returned by a Turn. */
  turns: number;
  /** Homing target fighter id, or -1. */
  target: number;
  /** A non-owner copy that has reached the world: it stays put (hide it) until the owner's removal arrives. */
  stopped?: boolean;
}
export interface Zone extends EntityBase {
  kind: 'zone';
  def: ZoneDef;
  yaw: number;
  radius: number;
  until: number;
}
export interface Construct extends EntityBase {
  kind: 'con';
  def: ConstructDef;
  yaw: number;
  scale: number;
  hp: number;
  until: number;
  /** 0–1 how far it has risen. */
  rise: number;
  /** Session time until which it is Slumped (takes double damage); 0 = not Slumped. */
  slumpUntil: number;
}
export type Entity = Projectile | Zone | Construct;

// ---------------------------------------------------------------------------
// Abilities and fighters
// ---------------------------------------------------------------------------

export type Slot = 'strike' | 'heavy' | 'signature' | 'tech1' | 'tech2' | 'mobility' | 'guard' | 'ultimate';
export const SLOTS: readonly Slot[] = ['strike', 'heavy', 'signature', 'tech1', 'tech2', 'mobility', 'guard', 'ultimate'];

/** Body language for avatars and first-person hands. */
export type PoseId =
  | 'jabL' | 'jabR' | 'hook' | 'uppercut' | 'kick' | 'palmL' | 'palmR' | 'pushBoth' | 'whipL' | 'whipR' | 'sweep'
  | 'overhead' | 'slam' | 'stomp' | 'raise' | 'pull' | 'throwR' | 'lob' | 'point' | 'clap' | 'spin' | 'channel'
  | 'dash' | 'cast' | 'drink';

/** Glyph shown on the ability bar. The UI draws one icon per name. */
export type IconId =
  | 'fist' | 'palm' | 'kick' | 'whip' | 'jet' | 'wave' | 'orb' | 'bolt' | 'beam' | 'lance' | 'cone' | 'slice' | 'dart'
  | 'boulder' | 'slab' | 'pillar' | 'wall' | 'ring' | 'pit' | 'cloud' | 'flame' | 'spark' | 'snow' | 'shard' | 'sheet'
  | 'heal' | 'tonic' | 'shield' | 'veil' | 'dash' | 'leap' | 'burrow' | 'blink' | 'glide' | 'fly' | 'pull' | 'buff'
  | 'trap' | 'jar' | 'bell' | 'storm' | 'flood' | 'null' | 'counter' | 'target' | 'clap' | 'dome' | 'umbrella';
export const ICON_IDS: readonly IconId[] = [
  'fist', 'palm', 'kick', 'whip', 'jet', 'wave', 'orb', 'bolt', 'beam', 'lance', 'cone', 'slice', 'dart',
  'boulder', 'slab', 'pillar', 'wall', 'ring', 'pit', 'cloud', 'flame', 'spark', 'snow', 'shard', 'sheet',
  'heal', 'tonic', 'shield', 'veil', 'dash', 'leap', 'burrow', 'blink', 'glide', 'fly', 'pull', 'buff',
  'trap', 'jar', 'bell', 'storm', 'flood', 'null', 'counter', 'target', 'clap', 'dome', 'umbrella',
];

/** Hints for bots: when and how to use an ability. */
export interface AbilityAi {
  role: 'poke' | 'burst' | 'control' | 'gapclose' | 'escape' | 'heal' | 'zone' | 'wall' | 'buff';
  /** Preferred distance to the target, metres. */
  range: [number, number];
  /** Projectile speed for aim lead (0 = instant / at the target's feet). */
  lead?: number;
  /** Gravity of the projectile, for lobbed aim. */
  arc?: number;
  /** Aim at the ground under the target instead of the body. */
  ground?: boolean;
  /** Seconds to hold a charge (bots). */
  hold?: number;
}

export interface AbilityStep {
  /** Seconds from start to release. */
  windup: number;
  /** Seconds after release before another attack may start (movement is always allowed). */
  recover: number;
  pose: PoseId;
  release(sim: ISim, f: Fighter, charge: number): void;
}

export interface AbilityDef {
  /** Unique, e.g. 'teo.flareUp'. */
  id: string;
  name: string;
  /** One sentence for the kit screen. */
  text: string;
  slot: Slot;
  icon: IconId;
  cooldown: number;
  /** Stored uses (default 1). */
  charges?: number;
  /** Breath cost (defaults: strike and heavy use TUNING). */
  breath?: number;
  /**
   * The moves. One step for most abilities; several for the strike chain
   * (advances on each use, resets after 0.9 s idle).
   * In any other slot several steps are one scripted combo: a single press plays
   * them in order (windup → release → recover → next windup…), paying the
   * cooldown and Breath once, at the first release.
   */
  steps: AbilityStep[];
  /**
   * Charged: the windup of step 0 is the minimum hold; release happens on
   * button-up (or at `max`). `charge` passed to release() is 0–1.
   */
  hold?: { max: number; moveMul?: number };
  /**
   * Sustained: after release, `tick` runs every frame for `duration` seconds (dashes, channels, flight).
   * By default the fighter is busy for the whole sustain (no other action can start) and a stagger, freeze or
   * KO interrupts it (`end(…, true)`). With `background` the sustain runs beside everything else instead
   * (buffs, heal-over-time, flight you can attack from): the action goes straight to recovery, only a KO or a
   * fighter change interrupts it, and `cancelOnRelease` is ignored.
   */
  sustain?: { duration: number; tick?(sim: ISim, f: Fighter, dt: number, t: number): void; end?(sim: ISim, f: Fighter, interrupted: boolean): void; cancelOnRelease?: boolean; background?: boolean };
  /** Movement speed multiplier during windup and sustain (default 1; 0 roots). */
  moveMul?: number;
  /** Must be standing on the ground to start. */
  needsGround?: boolean;
  /** Extra condition. */
  canUse?(sim: ISim, f: Fighter): boolean;
  /** Called when the windup begins (telegraphs). */
  start?(sim: ISim, f: Fighter): void;
  ai?: AbilityAi;
}

export interface GuardDef {
  name: string;
  text: string;
  icon: IconId;
  /** Fraction of damage removed from frontal hits (default TUNING.guardReduction). */
  reduction?: number;
  /** Override of `reduction` for hits struck by a projectile (1 swallows them whole). */
  projectileReduction?: number;
  /** Override of `reduction` for `melee` hits (0 lets them land fully). */
  meleeReduction?: number;
  /** Movement multiplier while guarding (default 0.55). */
  moveMul?: number;
  /** Victim-owner hooks. */
  onBlock?(sim: ISim, f: Fighter, attacker: Fighter | null, spec: HitSpec, blocked: number): void;
  onTurn?(sim: ISim, f: Fighter, attacker: Fighter | null, spec: HitSpec): void;
}

export interface PassiveDef {
  name: string;
  text: string;
  /** Attacker-owner: adjust a hit before it is sent. Return the spec to use (may be the same object mutated on a copy). */
  outgoing?(sim: ISim, f: Fighter, victim: Fighter, spec: HitSpec): HitSpec;
  /** Victim-owner: adjust an incoming hit before guard and chemistry. */
  incoming?(sim: ISim, f: Fighter, attacker: Fighter | null, spec: HitSpec): HitSpec;
  /** Attacker-owner: a hit of ours was resolved. */
  landed?(sim: ISim, f: Fighter, res: HitResult): void;
  /** Every tick for the local fighter. */
  tick?(sim: ISim, f: Fighter, dt: number): void;
}

export interface FighterDef {
  id: string;
  name: string;
  /** Epithet, e.g. 'the Ferrywoman'. */
  title: string;
  school: string;
  faction: 'Concord' | 'Ashen Court' | 'Wild';
  role: string;
  /** 1–3. */
  difficulty: number;
  quote: string;
  bio: string;
  element: ElementId;
  /** Main, secondary, accent as 0xRRGGBB. */
  colors: [number, number, number];
  maxHp: number;
  move?: Partial<MoveStats>;
  /** Body scale (1 = 1.8 m). */
  scale?: number;
  abilities: Record<Exclude<Slot, 'guard'>, AbilityDef>;
  guard: GuardDef;
  passive: PassiveDef;
  /** Not offered at fighter select (creatures, dummies). */
  hidden?: boolean;
}

/** Per-tick intent from the input layer or a bot brain. Buttons are "held" states; the sim finds the edges. */
export interface FighterIntent {
  move: MoveInput;
  strike: boolean;
  guard: boolean;
  signature: boolean;
  tech1: boolean;
  tech2: boolean;
  mobility: boolean;
  ultimate: boolean;
}

export type ActionPhase = 'windup' | 'charge' | 'sustain' | 'recover';

export interface ActionState {
  ability: AbilityDef;
  slot: Slot;
  /** Index into ability.steps. */
  step: number;
  phase: ActionPhase;
  /** Seconds in the current phase. */
  t: number;
  /** 0–1 while charging / at release. */
  charge: number;
}

export interface SlotState {
  /** Session time the next charge is ready (0 = ready). */
  readyAt: number;
  charges: number;
}

/** Counters for awards and the scoreboard. */
export interface FighterStats {
  kos: number;
  deaths: number;
  damageDealt: number;
  damageTaken: number;
  healing: number;
  blocked: number;
  turns: number;
  airTime: number;
  burnTime: number;
  frozenTime: number;
  swimTime: number;
  distance: number;
  longestLaunch: number;
  selfKos: number;
  constructsBuilt: number;
  constructsBroken: number;
  ultsUsed: number;
}

export interface Fighter {
  id: number;
  def: FighterDef;
  name: string;
  /** 0 = no team (everyone is an enemy); equal non-zero teams are allies. */
  team: number;
  isBot: boolean;
  /** Simulated on this client. */
  local: boolean;
  /** Local: simulated. Remote: pos / vel / yaw / pitch / grounded / crouching / mode are interpolated. */
  body: CharacterBody;
  alive: boolean;
  hp: number;
  maxHp: number;
  /** Extra health that absorbs damage first and decays. */
  shield: number;
  breath: number;
  /** 0–100. */
  ult: number;
  statuses: StatusState[];
  ccImmuneUntil: number;
  slots: Record<Slot, SlotState>;
  action: ActionState | null;
  /** Index of the next strike-chain step. */
  chain: number;
  guarding: boolean;
  /** Turn window is open until this time. */
  turnUntil: number;
  /** Projectile / hit immunity from a dash until this time. */
  dodgeUntil: number;
  /** Cannot act until this time (guard break, clash). */
  staggerUntil: number;
  respawnAt: number;
  lastHurtAt: number;
  lastSpendAt: number;
  /** Who last damaged us and when (for KO credit and the ring-out rule). */
  lastAttacker: number;
  lastAttackerAt: number;
  /** Accumulated damage in knockback-only modes. */
  strain: number;
  /** Free-form numbers for passives and abilities (stacks, stored charge…). Replicated keys are listed in FighterDef docs. */
  vars: Record<string, number>;
  /** Modifiers set by modes (Colossus, Second Wind, sprout shield). */
  mods: { damage: number; knockTaken: number; knockDealt: number; cooldown: number; scale: number; breathRegen: number };
  stats: FighterStats;
  intent: FighterIntent;
}

// ---------------------------------------------------------------------------
// Rules set by the current mode
// ---------------------------------------------------------------------------

export interface SimRules {
  /** 'health': damage reduces health. 'knockback': health never drops; damage adds strain that multiplies knockback. */
  damageMode: 'health' | 'knockback';
  /** Fighters can hurt each other (off during countdowns and ceremonies). */
  pvp: boolean;
  friendlyFire: boolean;
  hpRegen: boolean;
  /** Seconds before a KO'd fighter respawns; < 0 means the mode respawns them itself. */
  respawnDelay: number;
  /** Falling below this height is a KO (ring-out). -Infinity to disable. */
  koBelowY: number;
  /** Multiplier on ultimate charge rate. */
  ultRate: number;
  /** Global knockback multiplier. */
  knockback: number;
}

// ---------------------------------------------------------------------------
// Events for presentation
// ---------------------------------------------------------------------------

export interface SimEvents {
  fighterAdd: Fighter;
  fighterRemove: Fighter;
  entitySpawn: Entity;
  entityRemove: { e: Entity; reason: RemoveReason; pos: Vec3; normal: Vec3 | null; surface: Surface | null };
  projectileBounce: { p: Projectile; pos: Vec3; normal: Vec3 };
  /** A fighter's action changed phase (local and remote fighters). */
  action: { f: Fighter; ability: AbilityDef; step: number; phase: 'windup' | 'release' | 'sustainEnd' | 'cancel'; charge: number; pose: PoseId };
  /** A resolved hit on a fighter. */
  hit: HitResult;
  /** A hit of the local player's that has been sent but not yet confirmed (instant soft feedback). */
  hitSent: { attacker: Fighter; victim: Fighter; spec: HitSpec; point: Vec3 };
  constructHit: { c: Construct; damage: number; hp: number; pos: Vec3; by: number };
  heal: { f: Fighter; amount: number; by: number };
  status: { f: Fighter; status: Status; on: boolean };
  guard: { f: Fighter; what: 'up' | 'down' | 'block' | 'break' | 'turn' | 'whiff'; pos: Vec3 };
  ko: { victim: Fighter; killer: Fighter | null; cause: 'hit' | 'lava' | 'ringout' | 'fall' | 'burn' | 'zone'; pos: Vec3; ability?: string };
  respawn: { f: Fighter };
  /** Ability-specific presentation cue, replicated to everyone. */
  cue: Cue;
  /** Local body events worth sound / camera: jump, land, footstep, splash, slide, slam. */
  body: { f: Fighter; what: 'jump' | 'airJump' | 'land' | 'footstep' | 'splash' | 'emerge' | 'slide' | 'slam' | 'lavaBounce' | 'dash'; power: number; surface: Surface };
  /** The local player tried something that was refused. */
  denied: { f: Fighter; slot: Slot; why: 'cooldown' | 'breath' | 'ult' | 'hushed' | 'ground' | 'stagger' };
  ultReady: { f: Fighter };
}

export interface Cue {
  /** Cue name, e.g. 'ines.bailOut' or the shared 'telegraph.circle'. */
  name: string;
  owner: number;
  pos: Vec3;
  dir: Vec3;
  /** Free meaning per cue: usually a radius or a 0–1 strength. */
  scale: number;
  /** Seconds the effect should last (telegraphs). */
  dur: number;
  /** Target fighter id or -1. */
  target: number;
}

// ---------------------------------------------------------------------------
// Network seam
// ---------------------------------------------------------------------------

/**
 * Combat events on the reliable channel. Compact keys: these are sent often.
 * `tm` is always the sender's session time: the spawn time of an entity (receivers fast-forward
 * their copy by its age) or the time a hit was claimed (compared with dodge frames).
 * The team of an entity is the team of its owner `o` on the receiving client.
 */
export type SimNetEvent =
  /** Spawn projectile. */
  | { t: 'sp'; id: number; a: string; o: number; tm: number; p: number[]; d: number[]; c: number; dm: number; tg: number; tn: number }
  /** Spawn zone. */
  | { t: 'sz'; id: number; a: string; o: number; tm: number; p: number[]; y: number; r: number; l: number; c: number }
  /** Spawn construct. */
  | { t: 'sc'; id: number; a: string; o: number; tm: number; p: number[]; y: number; s: number; l: number }
  /** Remove entity. */
  | { t: 'rm'; id: number; r: RemoveReason; p: number[]; n?: number[] }
  /** Hit claim, sent to the victim's owner. `e` is the entity that struck (0 = none); negative when the entity only caused the hit (explosion, zone) and so cannot be Turned back. */
  | { t: 'hit'; to: number; from: number; s: HitSpec; d: number[]; p: number[]; e: number; ab: string; tm: number }
  /** Hit result, broadcast by the victim's owner. */
  | { t: 'res'; r: HitResult }
  /** Damage to a construct, sent to the host; the host broadcasts 'chp'. */
  | { t: 'cd'; id: number; from: number; dmg: number; v: Verb; p: number[] }
  | { t: 'chp'; id: number; hp: number; dmg: number; by: number; p: number[]; sl: number }
  /** Heal / shield (`sh`) / helpful status request, sent to the target's owner. An 'st' with dur <= 0 clears the status. */
  | { t: 'heal'; to: number; from: number; amt: number; sh?: number }
  | { t: 'st'; to: number; from: number; s: Status; dur: number; mag: number }
  /** Action phase change of a fighter, for avatars. */
  | { t: 'act'; f: number; ab: string; st: number; ph: 'windup' | 'release' | 'sustainEnd' | 'cancel'; c: number }
  | { t: 'cue'; c: Cue }
  | { t: 'ko'; v: number; k: number; cause: string; p: number[]; ab?: string }
  | { t: 'spawn'; f: number; p: number[]; y: number }
  | { t: 'guard'; f: number; w: 'block' | 'break' | 'turn' | 'whiff'; p: number[] };

export interface SimNet {
  readonly myId: number;
  readonly isHost: boolean;
  /** Synchronised session clock, seconds. */
  now(): number;
  /** target: 'all' = every other client; 'host'; or a fighter id (delivered to the client that simulates it). */
  send(ev: SimNetEvent, target: 'all' | 'host' | number): void;
}

/** Size in bytes of an encoded fighter snapshot. */
export const SNAPSHOT_BYTES = 34;

// ---------------------------------------------------------------------------
// The simulation, as seen by abilities, bots, modes and presentation
// ---------------------------------------------------------------------------

export interface SpawnProjectileOpts {
  /** Default: muzzle(f, 0). */
  origin?: Vec3;
  /** Default: toward aimPoint from the origin (so shots converge on the crosshair). */
  dir?: Vec3;
  /** 0–1 charge (default 0). */
  charge?: number;
  damageMul?: number;
  /** Homing target fighter id. */
  target?: number;
  /** Times it has already been returned by a Turn (each multiplies speed by TUNING.turnSpeedMul). */
  turns?: number;
}

export interface HitOpts {
  /** Knockback direction (default: attacker → victim, flattened). */
  dir?: Vec3;
  /** Impact point (default: victim chest). */
  point?: Vec3;
  /** Entity that caused it. */
  entity?: number;
  /** Multiplier on damage and knock (falloff). */
  scale?: number;
  ability?: string;
}

export interface AreaOpts extends HitOpts {
  /** Damage/knock fraction at the edge (default 1 = no falloff). */
  falloff?: number;
  /** Also hit allies (never the attacker unless `self`). */
  allies?: boolean;
  self?: boolean;
  /** Require line of sight from the centre (default true). */
  los?: boolean;
  /** Also damage constructs (default true). */
  constructs?: boolean;
  /** Fighter ids to skip. */
  ignore?: number[];
}

export interface ISim {
  /** Synchronised session time of the current tick. */
  readonly time: number;
  readonly dt: number;
  readonly world: IWorldQuery;
  readonly col: ICollisionWorld;
  readonly ctl: ICharacterController;
  readonly net: SimNet;
  readonly rng: Rng;
  readonly events: Emitter<SimEvents>;
  readonly fighters: ReadonlyMap<number, Fighter>;
  readonly entities: ReadonlyMap<number, Entity>;
  rules: SimRules;

  // ---- queries -----------------------------------------------------------
  eye(f: Fighter, out?: Vec3): Vec3;
  /** Unit look direction. */
  aimDir(f: Fighter, out?: Vec3): Vec3;
  /** Where the crosshair lands: first solid thing or fighter within maxDist, else the point at maxDist. */
  aimPoint(f: Fighter, maxDist: number, out?: Vec3): Vec3;
  /** Ground point under the crosshair, clamped to maxDist horizontally from the fighter and snapped to standable ground. */
  aimGround(f: Fighter, maxDist: number, out?: Vec3): Vec3;
  /** Cast origin near the hands: side -1 left, 0 centre, 1 right. */
  muzzle(f: Fighter, side: number, out?: Vec3): Vec3;
  /** Chest position (pos + ~60% height). */
  chest(f: Fighter, out?: Vec3): Vec3;
  isEnemy(a: Fighter, b: Fighter): boolean;
  hasStatus(f: Fighter, s: Status): boolean;
  /** Living fighters whose capsule touches the sphere. The returned array is reused: copy it to keep it. */
  fightersInSphere(center: Vec3, radius: number): Fighter[];
  /** Living enemies of `f` inside a cone from its eye along its aim. Reused array. */
  enemiesInCone(f: Fighter, range: number, halfAngle: number, los?: boolean): Fighter[];
  /** Best enemy near the crosshair (smallest angle), or null. */
  targetInCone(f: Fighter, range: number, halfAngle: number): Fighter | null;
  constructsInSphere(center: Vec3, radius: number): Construct[];
  zonesAt(pos: Vec3): Zone[];
  lineOfSight(a: Vec3, b: Vec3): boolean;
  /** True if an obscuring zone (steam, dust) lies between two points. For bots and outlines. */
  obscured(a: Vec3, b: Vec3): boolean;

  // ---- consequences (attacker must be local) -------------------------------
  hit(attacker: Fighter, victim: Fighter, spec: HitSpec, opts?: HitOpts): void;
  /** Hits enemies (and constructs) in a sphere. Returns fighters hit. */
  hitSphere(attacker: Fighter, center: Vec3, radius: number, spec: HitSpec, opts?: AreaOpts): number;
  /** Hits enemies (and constructs) in a cone from the eye along the aim. Returns fighters hit. */
  hitCone(attacker: Fighter, range: number, halfAngle: number, spec: HitSpec, opts?: AreaOpts): number;
  damageConstruct(attacker: Fighter, c: Construct, damage: number, verb: Verb, point?: Vec3): void;
  heal(source: Fighter, target: Fighter, amount: number): void;
  /** Give a helpful status to yourself or an ally, or (for local fighters) any status to yourself. */
  addStatus(source: Fighter, target: Fighter, status: Status, duration: number, mag?: number): void;
  clearStatus(f: Fighter, status: Status): void;
  addShield(source: Fighter, target: Fighter, amount: number): void;

  spawnProjectile(owner: Fighter, arch: string, opts?: SpawnProjectileOpts): Projectile;
  spawnZone(owner: Fighter, arch: string, pos: Vec3, opts?: { yaw?: number; radius?: number; life?: number; charge?: number }): Zone;
  /** Returns null when refused (owner airborne for earth, overlapping a fighter, bad ground). */
  spawnConstruct(owner: Fighter, arch: string, pos: Vec3, opts?: { yaw?: number; scale?: number; life?: number }): Construct | null;
  removeEntity(e: Entity, reason?: RemoveReason): void;
  /** Replicated presentation cue. */
  cue(name: string, owner: Fighter, opts?: { pos?: Vec3; dir?: Vec3; scale?: number; dur?: number; target?: number }): void;

  // ---- the caster's own body (local fighters) -------------------------------
  impulse(f: Fighter, vel: Vec3, stagger?: number): void;
  /** Scripted dash along `dir` covering `distance` in `duration`; `dodge` = seconds of hit immunity. */
  dash(f: Fighter, dir: Vec3, distance: number, duration: number, opts?: { dodge?: number; keep?: number }): void;
  setMode(f: Fighter, mode: MoveMode, duration?: number): void;
  /** Blink: move the body at once (remote avatars snap instead of gliding). `snap` drops it onto the ground below. */
  teleport(f: Fighter, pos: Vec3, snap?: boolean): void;
  spendBreath(f: Fighter, amount: number): void;
  addBreath(f: Fighter, amount: number): void;
  addUlt(f: Fighter, percent: number): void;
  /** Shorten (negative) or lengthen the remaining cooldown of a slot. */
  adjustCooldown(f: Fighter, slot: Slot, seconds: number): void;
}
