// Fighter construction and the per-fighter runtime state the simulation keeps
// beside the public `Fighter` contract.

import { v3, type Vec3 } from '../core/math';
import { DEFAULT_MOVE_STATS, type CharacterBody, type MoveInput } from './physics/api';
import {
  SLOTS, STATUS_COUNT, TUNING,
  type AbilityDef, type ActionState, type ElementId, type Fighter, type FighterDef, type FighterStats, type Slot, type SlotState, type StatusState,
} from './types';

/** One decoded snapshot of a remote fighter, kept for interpolation. */
export interface SnapSample {
  t: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  yaw: number; pitch: number;
  flags: number;
  mode: number;
  /** Teleport counter of the sender: a change means "do not interpolate across". */
  tp: number;
}

export const SNAP_BUFFER = 16;

/** A sustain running beside the action state machine (`sustain.background`). */
export interface BackgroundSustain {
  ability: AbilityDef;
  t: number;
}

/** Runtime state that is not part of the public contract. */
export interface FighterRt {
  /** Movement multipliers of the definition; statuses and zones scale these every tick. */
  baseSpeedMul: number;
  baseTractionMul: number;
  /** Where the fighter was first placed: the fallback respawn point. */
  home: Vec3;
  homeYaw: number;
  /** Counter for entity ids owned by this fighter. */
  entCounter: number;
  /** Hit capsule scale: def.scale × mods.scale. */
  scale: number;

  // ---- buttons (previous tick) ----
  pStrike: boolean; pGuard: boolean; pSignature: boolean; pTech1: boolean; pTech2: boolean; pMobility: boolean; pUltimate: boolean;
  /** Buffered press. */
  bufSlot: Slot | null;
  bufAt: number;
  /** The strike button has been held without a break since the press that began the current strike / heavy. */
  strikeHold: boolean;
  /** Seconds since that press. */
  holdT: number;
  /** The button of the current action has been held without a break since it began. */
  actHeld: boolean;
  /** Time the strike chain was last used. */
  chainAt: number;
  /** Reused ActionState object. */
  act: ActionState;
  bg: BackgroundSustain[];

  // ---- guard ----
  guardHeld: boolean;
  guardPressAt: number;
  /** A Turn window is open and its outcome is not decided yet. */
  turnPending: boolean;
  turnCaught: boolean;
  /** Whiff lock-out: no action until this time. */
  lockUntil: number;

  // ---- defence / control ----
  dodgeFrom: number;
  ccActive: boolean;
  ccStart: number;
  shieldDecayAt: number;

  // ---- movement ----
  moveIn: MoveInput;
  zoneSpeed: number;
  zoneTraction: number;
  dashKeep: number;
  dashSpeed: number;
  dashX: number; dashY: number; dashZ: number;
  inDash: boolean;
  wasInLava: boolean;
  outdoors: boolean;
  outdoorsAt: number;
  lastX: number; lastZ: number;
  /** Knocked through the air: where it started (for the longest-launch statistic). */
  launched: boolean;
  launchX: number; launchZ: number;
  /** Time the Launched status was applied (it ends on the first landing after that). */
  launchAt: number;

  // ---- presentation batching of damage over time ----
  hurtAcc: number;
  hurtElem: ElementId;
  hurtBy: number;
  hurtAt: number;
  /** Continuous healing (zones, hot springs) gathered for one `heal` event. */
  healAcc: number;
  healBy: number;
  healAt: number;

  ultReadySent: boolean;
  /** Status bits last announced through `status` events (remote fighters). */
  statusMask: number;

  // ---- remote display ----
  snaps: SnapSample[];
  snapCount: number;
  /** Teleport counter: bumped locally on teleports and respawns, read from snapshots for remotes. */
  tp: number;
  /** Time of the last hit result seen for this fighter: older snapshots do not overwrite its health. */
  hpResAt: number;
  /** Time of the last `act` event seen (snapshots only correct the displayed action when it is stale). */
  actAt: number;
  /** Since when snapshots have disagreed with the KO / respawn events about `alive` (0 = they agree). */
  aliveFixAt: number;
  /** A KO or respawn event has been seen for this fighter. */
  seenAliveEvent: boolean;
  /** Respawn protection lasts until this time, or until the fighter attacks. */
  protectUntil: number;
}

export interface SimFighter extends Fighter {
  rt: FighterRt;
}

export interface FighterInfo {
  id: number;
  def: string;
  name: string;
  team: number;
  isBot: boolean;
  local: boolean;
}

const newStats = (): FighterStats => ({
  kos: 0, deaths: 0, damageDealt: 0, damageTaken: 0, healing: 0, blocked: 0, turns: 0, airTime: 0, burnTime: 0,
  frozenTime: 0, swimTime: 0, distance: 0, longestLaunch: 0, selfKos: 0, constructsBuilt: 0, constructsBroken: 0, ultsUsed: 0,
});

export function clearStats(s: FighterStats): void {
  s.kos = 0; s.deaths = 0; s.damageDealt = 0; s.damageTaken = 0; s.healing = 0; s.blocked = 0; s.turns = 0; s.airTime = 0;
  s.burnTime = 0; s.frozenTime = 0; s.swimTime = 0; s.distance = 0; s.longestLaunch = 0; s.selfKos = 0;
  s.constructsBuilt = 0; s.constructsBroken = 0; s.ultsUsed = 0;
}

const newMoveInput = (yaw: number): MoveInput => ({
  moveX: 0, moveY: 0, yaw, pitch: 0, jump: false, jumpPressed: false, crouch: false, sprint: false,
});

/** Stored uses of a slot for a definition. */
export function maxCharges(def: FighterDef, slot: Slot): number {
  if (slot === 'guard') return 1;
  const c = def.abilities[slot].charges;
  return c !== undefined && c > 0 ? Math.floor(c) : 1;
}

function newSlots(def: FighterDef): Record<Slot, SlotState> {
  const out = {} as Record<Slot, SlotState>;
  for (const s of SLOTS) out[s] = { readyAt: 0, charges: maxCharges(def, s) };
  return out;
}

/** Apply a definition's movement overrides to a body and remember the base multipliers. */
export function applyDefToBody(f: SimFighter): void {
  // Start from the defaults so that swapping fighters never leaks the previous overrides.
  Object.assign(f.body.stats, DEFAULT_MOVE_STATS);
  if (f.def.move) Object.assign(f.body.stats, f.def.move);
  f.rt.baseSpeedMul = f.body.stats.speedMul;
  f.rt.baseTractionMul = f.body.stats.tractionMul;
  f.rt.scale = (f.def.scale ?? 1) * f.mods.scale;
}

export function createFighter(info: FighterInfo, def: FighterDef, body: CharacterBody): SimFighter {
  const statuses: StatusState[] = [];
  for (let i = 0; i < STATUS_COUNT; i++) statuses.push({ until: 0, mag: 0, src: -1 });
  const snaps: SnapSample[] = [];
  for (let i = 0; i < SNAP_BUFFER; i++) {
    snaps.push({ t: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, flags: 0, mode: 0, tp: 0 });
  }
  const strike = def.abilities.strike;
  const f: SimFighter = {
    id: info.id,
    def,
    name: info.name,
    team: info.team,
    isBot: info.isBot,
    local: info.local,
    body,
    alive: true,
    hp: def.maxHp,
    maxHp: def.maxHp,
    shield: 0,
    breath: TUNING.breathMax,
    ult: 0,
    statuses,
    ccImmuneUntil: 0,
    slots: newSlots(def),
    action: null,
    chain: 0,
    guarding: false,
    turnUntil: 0,
    dodgeUntil: 0,
    staggerUntil: 0,
    respawnAt: 0,
    lastHurtAt: -1e9,
    lastSpendAt: -1e9,
    lastAttacker: -1,
    lastAttackerAt: -1e9,
    strain: 0,
    vars: {},
    mods: { damage: 1, knockTaken: 1, knockDealt: 1, cooldown: 1, scale: 1, breathRegen: 1 },
    stats: newStats(),
    intent: {
      move: newMoveInput(body.yaw),
      strike: false, guard: false, signature: false, tech1: false, tech2: false, mobility: false, ultimate: false,
    },
    rt: {
      baseSpeedMul: 1, baseTractionMul: 1,
      home: v3(body.pos.x, body.pos.y, body.pos.z), homeYaw: body.yaw,
      entCounter: 0,
      scale: 1,
      pStrike: false, pGuard: false, pSignature: false, pTech1: false, pTech2: false, pMobility: false, pUltimate: false,
      bufSlot: null, bufAt: 0,
      strikeHold: false, holdT: 0, actHeld: false, chainAt: -1e9,
      act: { ability: strike, slot: 'strike', step: 0, phase: 'windup', t: 0, charge: 0 },
      bg: [],
      guardHeld: false, guardPressAt: 0, turnPending: false, turnCaught: false, lockUntil: 0,
      dodgeFrom: 0, ccActive: false, ccStart: 0, shieldDecayAt: 0,
      moveIn: newMoveInput(body.yaw),
      zoneSpeed: 1, zoneTraction: 1,
      dashKeep: -1, dashSpeed: 0, dashX: 0, dashY: 0, dashZ: 0, inDash: false,
      wasInLava: false, outdoors: true, outdoorsAt: 0,
      lastX: body.pos.x, lastZ: body.pos.z,
      launched: false, launchX: 0, launchZ: 0, launchAt: 0,
      hurtAcc: 0, hurtElem: 'neutral', hurtBy: -1, hurtAt: 0,
      healAcc: 0, healBy: -1, healAt: 0,
      ultReadySent: false,
      statusMask: 0,
      snaps, snapCount: 0, tp: 0, hpResAt: -1e9, actAt: -1e9,
      aliveFixAt: 0, seenAliveEvent: false, protectUntil: 0,
    },
  };
  applyDefToBody(f);
  return f;
}

/**
 * Back to a clean combat state: full health and Breath, no statuses, no action, cooldowns ready.
 * Keeps identity, team, statistics and (unless `ult` is set) the ultimate meter.
 */
export function resetCombatState(f: SimFighter, ult: boolean, vars: boolean): void {
  const rt = f.rt;
  f.hp = f.maxHp;
  f.shield = 0;
  f.breath = TUNING.breathMax;
  if (ult) { f.ult = 0; rt.ultReadySent = false; }
  for (let i = 0; i < f.statuses.length; i++) { const s = f.statuses[i]; s.until = 0; s.mag = 0; s.src = -1; }
  rt.statusMask = 0;
  f.ccImmuneUntil = 0;
  for (const s of SLOTS) { f.slots[s].readyAt = 0; f.slots[s].charges = maxCharges(f.def, s); }
  f.action = null;
  f.chain = 0;
  f.guarding = false;
  f.turnUntil = 0;
  f.dodgeUntil = 0;
  f.staggerUntil = 0;
  f.lastHurtAt = -1e9;
  f.lastSpendAt = -1e9;
  f.lastAttacker = -1;
  f.lastAttackerAt = -1e9;
  f.strain = 0;
  if (vars) f.vars = {};
  rt.bufSlot = null;
  rt.strikeHold = false; rt.holdT = 0; rt.actHeld = false; rt.chainAt = -1e9;
  rt.bg.length = 0;
  rt.guardHeld = false; rt.turnPending = false; rt.turnCaught = false; rt.lockUntil = 0;
  rt.dodgeFrom = 0; rt.ccActive = false; rt.ccStart = 0; rt.shieldDecayAt = 0;
  rt.zoneSpeed = 1; rt.zoneTraction = 1;
  rt.dashKeep = -1; rt.inDash = false;
  rt.wasInLava = false;
  rt.launched = false;
  rt.hurtAcc = 0;
  rt.healAcc = 0;
}
