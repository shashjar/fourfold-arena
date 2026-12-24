// What a bot knows about a fighter kit, worked out from the definitions alone:
// the `ai` hints where the kit gives them, and otherwise the slot, the icon and
// the timing of each ability. Nothing here looks at fighter ids.

import { TUNING, type AbilityDef, type FighterDef, type IconId, type Slot } from '../../sim/types';
import type { AiRole } from './persona';

export type AbilitySlot = Exclude<Slot, 'guard'>;

export const ABILITY_SLOTS: readonly AbilitySlot[] = ['strike', 'heavy', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'];
export const SLOT_STRIKE = 0;
export const SLOT_HEAVY = 1;
export const SLOT_MOBILITY = 5;
export const SLOT_ULTIMATE = 6;

/** How a bot points an ability. */
export const enum AimMode {
  /** At the body (melee, cones, beams). */
  Body = 0,
  /** At the body, ahead of a moving target by the projectile's flight time. */
  Lead = 1,
  /** Lobbed: pitched up for a projectile that falls. */
  Arc = 2,
  /** At the ground under the target. */
  Ground = 3,
  /** At the ground between the bot and its target (walls). */
  Between = 4,
  /** Wherever the bot is going (self buffs, heals, dashes). */
  Free = 5,
}

export interface SlotInfo {
  index: number;
  slot: AbilitySlot;
  ab: AbilityDef;
  role: AiRole;
  /** Preferred distance band to the target, metres. */
  lo: number;
  hi: number;
  aim: AimMode;
  /** Projectile speed for lead (0 = instant). */
  speed: number;
  /** Projectile gravity for lobbed aim. */
  gravity: number;
  /** Hold-to-charge: shortest and full hold, and the kit's hint (-1 = none). */
  charged: boolean;
  holdMin: number;
  holdMax: number;
  holdHint: number;
  /** Ends when the button comes up: hold it for the whole sustain. */
  channel: boolean;
  channelTime: number;
  /** Seconds from the press until the fighter is free again (a rough commitment). */
  commit: number;
  /** Breath it costs. */
  cost: number;
  /** Reaches about arm's length. */
  melee: boolean;
  /** Does damage or control to a target (as opposed to helping its user). */
  offensive: boolean;
  /** The kit gave `ai` hints for it. */
  hinted: boolean;
}

export interface KitInfo {
  def: FighterDef;
  slots: SlotInfo[];
  /** Farthest reach of anything offensive without a cooldown, and of anything at all. */
  strikeReach: number;
  maxReach: number;
  /** Has an offensive ability that reaches past melee. */
  ranged: boolean;
}

const MELEE_ICONS: readonly IconId[] = ['fist', 'palm', 'kick', 'slice', 'clap'];
const SHORT_ICONS: readonly IconId[] = ['whip', 'cone'];
const SHOT_ICONS: readonly IconId[] = [
  'jet', 'wave', 'orb', 'bolt', 'beam', 'lance', 'dart', 'boulder', 'shard', 'flame', 'spark', 'snow', 'jar', 'bell', 'target',
];
const AREA_ICONS: readonly IconId[] = ['slab', 'pillar', 'pit', 'trap', 'cloud', 'sheet', 'ring', 'storm', 'flood', 'dome'];
const HEAL_ICONS: readonly IconId[] = ['heal', 'tonic'];
const BUFF_ICONS: readonly IconId[] = ['shield', 'veil', 'buff', 'umbrella', 'counter', 'null'];
const MOVE_ICONS: readonly IconId[] = ['dash', 'leap', 'burrow', 'blink', 'glide', 'fly'];

/** A typical projectile speed, assumed when a kit gives no hint (docs/DESIGN.md §3: 14–55 m/s). */
const DEFAULT_SHOT_SPEED = 30;
const MELEE_REACH = 4.6;

function infer(info: SlotInfo): void {
  const ab = info.ab;
  const icon = ab.icon;
  const slot = info.slot;
  info.aim = AimMode.Body;
  info.speed = 0;
  info.gravity = 0;
  if (MOVE_ICONS.indexOf(icon) >= 0 || slot === 'mobility') {
    info.role = 'gapclose'; info.lo = 5; info.hi = 13; info.aim = AimMode.Free;
  } else if (HEAL_ICONS.indexOf(icon) >= 0) {
    info.role = 'heal'; info.lo = 0; info.hi = 99; info.aim = AimMode.Free;
  } else if (icon === 'wall') {
    info.role = 'wall'; info.lo = 4; info.hi = 18; info.aim = AimMode.Between;
  } else if (BUFF_ICONS.indexOf(icon) >= 0 && slot !== 'strike' && slot !== 'heavy') {
    info.role = 'buff'; info.lo = 0; info.hi = 14; info.aim = AimMode.Free;
  } else if (AREA_ICONS.indexOf(icon) >= 0) {
    info.role = 'zone'; info.lo = 2; info.hi = 13; info.aim = AimMode.Ground;
  } else if (icon === 'pull') {
    info.role = 'control'; info.lo = 3; info.hi = 13; info.aim = AimMode.Lead; info.speed = DEFAULT_SHOT_SPEED;
  } else {
    info.role = slot === 'heavy' || slot === 'ultimate' ? 'burst' : 'poke';
    if (SHOT_ICONS.indexOf(icon) >= 0) {
      info.lo = 3; info.hi = 22; info.aim = AimMode.Lead; info.speed = DEFAULT_SHOT_SPEED;
    } else if (SHORT_ICONS.indexOf(icon) >= 0) {
      info.lo = 0; info.hi = 6;
    } else if (MELEE_ICONS.indexOf(icon) >= 0) {
      info.lo = 0; info.hi = slot === 'ultimate' ? 4.5 : 2.9;
    } else {
      info.lo = 0; info.hi = slot === 'strike' || slot === 'heavy' ? 2.9 : 8;
    }
  }
}

function describe(def: FighterDef, slot: AbilitySlot, index: number): SlotInfo {
  const ab = def.abilities[slot];
  const info: SlotInfo = {
    index, slot, ab, role: 'poke', lo: 0, hi: 3, aim: AimMode.Body, speed: 0, gravity: 0,
    charged: false, holdMin: 0, holdMax: 0, holdHint: -1, channel: false, channelTime: 0, commit: 0,
    cost: ab.breath !== undefined ? Math.max(0, ab.breath) : slot === 'strike' ? TUNING.strikeBreath : slot === 'heavy' ? TUNING.heavyBreath : 0,
    melee: false, offensive: true, hinted: false,
  };
  const ai = ab.ai;
  if (ai) {
    info.hinted = true;
    info.role = ai.role;
    const a = Number.isFinite(ai.range[0]) ? Math.max(0, ai.range[0]) : 0;
    const b = Number.isFinite(ai.range[1]) ? Math.max(0, ai.range[1]) : a;
    info.lo = Math.min(a, b);
    info.hi = Math.max(a, b);
    info.speed = ai.lead !== undefined && ai.lead > 0 ? ai.lead : 0;
    info.gravity = ai.arc !== undefined && ai.arc > 0 ? ai.arc : 0;
    const role = ai.role;
    if (role === 'heal' || role === 'buff' || role === 'escape' || role === 'gapclose') info.aim = AimMode.Free;
    else if (role === 'wall') info.aim = AimMode.Between;
    else if (ai.ground) info.aim = AimMode.Ground;
    else if (info.gravity > 0 && info.speed > 0) info.aim = AimMode.Arc;
    else if (info.speed > 0) info.aim = AimMode.Lead;
    else info.aim = AimMode.Body;
    if (ai.hold !== undefined && ai.hold >= 0) info.holdHint = ai.hold;
  } else {
    infer(info);
  }
  const steps = ab.steps;
  let commit = 0;
  for (let i = 0; i < steps.length; i++) commit += steps[i].windup + steps[i].recover;
  if (slot === 'strike' && steps.length > 0) commit = steps[0].windup + steps[0].recover;
  if (ab.hold) {
    info.charged = true;
    info.holdMin = steps.length > 0 ? steps[0].windup : 0;
    info.holdMax = Math.max(ab.hold.max, info.holdMin);
  }
  const sus = ab.sustain;
  if (sus && !sus.background) {
    commit += sus.duration;
    if (sus.cancelOnRelease) { info.channel = true; info.channelTime = sus.duration; }
  }
  info.commit = commit;
  const role = info.role;
  info.offensive = role === 'poke' || role === 'burst' || role === 'control' || role === 'zone';
  info.melee = info.offensive && info.hi <= MELEE_REACH;
  return info;
}

const cache = new WeakMap<FighterDef, KitInfo>();

/** The bot's reading of a kit. Cached per definition. */
export function kitInfo(def: FighterDef): KitInfo {
  let k = cache.get(def);
  if (k) return k;
  const slots: SlotInfo[] = [];
  for (let i = 0; i < ABILITY_SLOTS.length; i++) slots.push(describe(def, ABILITY_SLOTS[i], i));
  let maxReach = 0;
  let ranged = false;
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    if (!s.offensive) continue;
    if (s.hi > maxReach) maxReach = s.hi;
    if (!s.melee) ranged = true;
  }
  const strike = slots[SLOT_STRIKE];
  k = { def, slots, strikeReach: strike.offensive ? strike.hi : 3, maxReach: maxReach > 0 ? maxReach : 3, ranged };
  cache.set(def, k);
  return k;
}
