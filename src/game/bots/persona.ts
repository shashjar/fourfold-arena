// Temperaments and skill: the numbers that make one bot play differently from another.

import { DEG } from '../../core/math';
import type { AbilityAi } from '../../sim/types';
import type { Temperament } from './types';

export type AiRole = AbilityAi['role'];

export interface Persona {
  /** Where it likes to stand inside an ability's range band: 0 = as close as the band allows, 1 = as far. */
  rangeBias: number;
  /** How much it circles while in range (0–1 of walking speed). */
  strafe: number;
  /** Sideways weave while closing (0–1). */
  weave: number;
  /** Sprints to close the distance. */
  sprint: boolean;
  /** Multiplier on the chance of answering a threat at all. */
  defend: number;
  /** Mix of answers to an incoming projectile or wind-up. */
  wGuard: number;
  wTurn: number;
  wDodge: number;
  /** Multiplier on the worth of heavies. */
  heavy: number;
  /** How far it charges a hold when the kit gives no hint: 0 = minimum, 1 = full. */
  hold: number;
  /** Backs off below this health fraction when it is losing. */
  retreatHp: number;
  /** Stylistic hops per second while fighting. */
  hops: number;
  /** Multiplier on the pause between actions. */
  gap: number;
  /** Chance per decision of raising guard just because an enemy is near and facing it. */
  overGuard: number;
  /** Stops guarding below this much Breath. */
  guardFloor: number;
  /** Worth of each kind of ability to this temperament. */
  roles: Record<AiRole, number>;
  /** Target choice weights. */
  wNear: number;
  wRevenge: number;
  wWeak: number;
  wLeader: number;
  /** Penalty on using the same ability twice running (variety). */
  variety: number;
  /** Out of Breath, it waits until it has this much back before attacking again. */
  breathBack: number;
  /** Liking for standing where its close-range, or its long-range, abilities work. */
  tasteMelee: number;
  tasteRanged: number;
}

export const PERSONAS: Record<Temperament, Persona> = {
  brawler: {
    rangeBias: 0.15, strafe: 0.25, weave: 0.1, sprint: true,
    defend: 0.75, wGuard: 0.35, wTurn: 0.1, wDodge: 0.55,
    heavy: 1.2, hold: 0.85, retreatHp: 0, hops: 0.05, gap: 0.6, overGuard: 0, guardFloor: 25,
    roles: { poke: 0.9, burst: 1.3, control: 1, gapclose: 1.6, escape: 0.2, heal: 0.6, zone: 0.7, wall: 0.4, buff: 1.1 },
    wNear: 1.5, wRevenge: 1.2, wWeak: 0.6, wLeader: 0.5, variety: 0.1, tasteMelee: 1.35, tasteRanged: 0.8, breathBack: 30,
  },
  kiter: {
    rangeBias: 0.82, strafe: 0.9, weave: 0.5, sprint: false,
    defend: 1, wGuard: 0.3, wTurn: 0.1, wDodge: 0.6,
    heavy: 1, hold: 0.45, retreatHp: 0.55, hops: 0.08, gap: 1, overGuard: 0, guardFloor: 25,
    roles: { poke: 1.4, burst: 0.8, control: 1.3, gapclose: 0.25, escape: 1.6, heal: 1.2, zone: 1.3, wall: 1.3, buff: 0.9 },
    wNear: 0.7, wRevenge: 0.8, wWeak: 1.3, wLeader: 0.6, variety: 0.15, tasteMelee: 0.55, tasteRanged: 1.4, breathBack: 50,
  },
  turtle: {
    rangeBias: 0.3, strafe: 0.4, weave: 0.15, sprint: false,
    defend: 1.5, wGuard: 0.7, wTurn: 0.35, wDodge: 0.25,
    heavy: 1.2, hold: 0.6, retreatHp: 0.2, hops: 0, gap: 0.85, overGuard: 0.35, guardFloor: 18,
    roles: { poke: 0.9, burst: 1.2, control: 1.2, gapclose: 0.5, escape: 0.7, heal: 1.4, zone: 1, wall: 1.5, buff: 1.2 },
    wNear: 1, wRevenge: 1.6, wWeak: 0.7, wLeader: 0.4, variety: 0.1, tasteMelee: 1.1, tasteRanged: 1, breathBack: 55,
  },
  showoff: {
    rangeBias: 0.5, strafe: 0.8, weave: 0.6, sprint: true,
    defend: 0.6, wGuard: 0.2, wTurn: 0.5, wDodge: 0.3,
    heavy: 1.3, hold: 1, retreatHp: 0, hops: 0.3, gap: 1.35, overGuard: 0, guardFloor: 25,
    roles: { poke: 1, burst: 1.3, control: 1.1, gapclose: 1.3, escape: 0.8, heal: 0.8, zone: 1.1, wall: 0.9, buff: 1.3 },
    wNear: 0.8, wRevenge: 0.9, wWeak: 1.2, wLeader: 1.6, variety: 0.55, tasteMelee: 1, tasteRanged: 1, breathBack: 42,
  },
};

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Everything skill changes, derived once when it is set. */
export interface SkillParams {
  skill: number;
  /** Seconds between seeing something and acting on it. */
  reaction: number;
  /** Aim error, radians (the offset wanders within about this much). */
  aimError: number;
  /** Aim smoothing time and top turning speed (rad/s). */
  aimSmooth: number;
  aimRate: number;
  /** How well it extrapolates a moving target and leads its shots (0–1). */
  lead: number;
  /** Chance that an attack is fumbled: half hesitations, half whiffs. */
  mistake: number;
  /** Mean pause between actions, and between the beats of a strike chain. */
  gap: number;
  rhythm: number;
  /** Chance of answering an incoming projectile or wind-up (before temperament). */
  defend: number;
  /** Share of those answers that try for a Turn, and the timing scatter of the press (seconds). */
  turn: number;
  turnJitter: number;
  /** Chance of stepping out of a telegraphed area or a harmful zone. */
  dodgeArea: number;
  /** Seconds it remembers a target it can no longer see. */
  memory: number;
}

export function skillParams(skillIn: number, out?: SkillParams): SkillParams {
  const s = Number.isFinite(skillIn) ? (skillIn < 0 ? 0 : skillIn > 1 ? 1 : skillIn) : 0.5;
  const o = out ?? ({} as SkillParams);
  o.skill = s;
  o.reaction = lerp(0.45, 0.25, s);
  o.aimError = lerp(10, 4, s) * DEG;
  o.aimSmooth = lerp(0.2, 0.085, s);
  o.aimRate = lerp(4.5, 11, s);
  o.lead = lerp(0.72, 1, s);
  o.mistake = lerp(0.3, 0.15, s);
  o.gap = lerp(0.62, 0.07, s);
  o.rhythm = lerp(0.2, 0.03, s);
  o.defend = lerp(0.08, 0.86, s);
  o.turn = lerp(0, 0.45, s);
  o.turnJitter = lerp(0.16, 0.035, s);
  o.dodgeArea = lerp(0.35, 0.97, s);
  o.memory = lerp(3, 6, s);
  return o;
}
