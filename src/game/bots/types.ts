// Public types of the bot brains.

import type { Vec3 } from '../../core/math';
import type { Slot } from '../../sim/types';

/**
 * How a bot plays. Each has a tell a player can read and a flaw a player can use:
 *  - brawler:  sprints straight in and loves long heavies; never guards right after its own heavy.
 *  - kiter:    keeps its distance and pokes; panics when you get close.
 *  - turtle:   guards far too much (and runs out of Breath doing it), then punishes.
 *  - showoff:  jumps, Turns and varies its moves; stands open for 1.5 s after a KO.
 */
export type Temperament = 'brawler' | 'kiter' | 'turtle' | 'showoff';

export const TEMPERAMENTS: readonly Temperament[] = ['brawler', 'kiter', 'turtle', 'showoff'];

export type BotGoal =
  /** Find enemies and fight them. */
  | { kind: 'fight' }
  /** Guard a place: fight what comes near it and come back when pulled away. */
  | { kind: 'defend'; pos: Vec3; radius: number }
  /** Stand on a spot: never leaves the circle, fights only what it can reach from inside it. */
  | { kind: 'hold'; pos: Vec3; radius: number }
  /** Stroll between points of interest (or around where it stands), fighting only what comes close or attacks it. */
  | { kind: 'wander'; points?: readonly Vec3[]; /** Sparring manners: fight other bots, but a person only once they have hit this bot. */ spar?: boolean }
  /** Stay near a fighter and fight beside it. */
  | { kind: 'follow'; fighterId: number }
  /** Stand and look around. Never attacks; still steps out of danger. */
  | { kind: 'idle' };

export interface BotOptions {
  temperament: Temperament;
  /** 0 (new player can win) … 1. About 0.5 trades evenly; 0.85 is hard but human. */
  skill: number;
  seed: number;
}

/** What the brain is doing, for overlays and tests. */
export type BotState =
  | 'idle' | 'wander' | 'travel' | 'hunt' | 'search' | 'approach' | 'fight' | 'backoff' | 'retreat' | 'evade' | 'panic'
  | 'celebrate' | 'stunned' | 'dead' | 'gone';

/** Live view of a brain. The object is reused: read it, do not keep it. */
export interface BotDebug {
  state: BotState;
  /** Fighter id of the current target, or -1. */
  target: number;
  /** True while the target is in sight. */
  targetVisible: boolean;
  /** Id of the ability the bot intends to use next ('' when none). */
  ability: string;
  slot: Slot | '';
  /** What the bot believes the distance to its target is, metres (-1 without a target). */
  distance: number;
  /** Last defensive reflex chosen: '' | 'guard' | 'turn' | 'dodge' | 'jump' | 'mobility' | 'back' | 'ignore'. */
  reflex: string;
  /** Running counters. */
  thinks: number;
  attacks: number;
  hesitations: number;
  whiffs: number;
  guards: number;
  turns: number;
  dodges: number;
  unstuck: number;
}
