// Owns the brains of every bot a host runs: spreads their heavier thinking
// across ticks, hands out names and temperaments, and (optionally) eases a bot
// that keeps beating people or sharpens one that keeps losing to them.

import { makeRng, type Rng } from '../../core/math';
import type { Sim } from '../../sim/sim';
import type { Fighter, SimEvents } from '../../sim/types';
import type { BotDriver } from '../match/types';
import { BotBrain, DUMMY_ID, THINK_TICKS } from './brain';
import { BOT_NAMES } from './names';
import { TEMPERAMENTS, type BotGoal, type Temperament } from './types';

/** Scoreboard labels of the temperaments. */
export const TEMPERAMENT_LABELS: Record<Temperament, string> = {
  brawler: 'Brawler',
  kiter: 'Kiter',
  turtle: 'Turtle',
  showoff: 'Show-off',
};

/** One difficulty tier (docs/ideation/modes-social.md §8). */
const TIER = 0.12;
const NUMERALS: readonly string[] = ['II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];

export interface BotManagerOptions {
  /** Seed for names, temperaments and the brains' own dice. Default 1. */
  seed?: number;
  /** Skill of bots added without one. Default 0.5. */
  skill?: number;
  /**
   * Drift each bot's skill one tier down after it knocks out people twice running, and one tier up after
   * people knock it out twice running (never more than two tiers from where it started). Default false.
   */
  adaptive?: boolean;
}

export interface BotAddOptions {
  temperament?: Temperament;
  skill?: number;
  seed?: number;
}

const clamp01 = (x: number): number => (Number.isFinite(x) ? (x < 0 ? 0 : x > 1 ? 1 : x) : 0.5);

/** True for fighters that are scenery or monsters rather than lobby bots: the training dummy and creatures. */
function isExtra(f: Fighter | undefined): boolean {
  return f !== undefined && (f.def.id === DUMMY_ID || f.def.id.startsWith('creature.'));
}

export class BotManager {
  readonly sim: Sim;
  /** Every brain, in the order added. Do not modify. */
  readonly brains: readonly BotBrain[];

  private readonly list: BotBrain[] = [];
  private readonly byId = new Map<number, BotBrain>();
  private readonly baseSkill = new Map<number, number>();
  private readonly streak = new Map<number, number>();
  private readonly rng: Rng;
  private readonly bag: Temperament[] = [];
  private readonly offs: (() => void)[] = [];
  private skill: number;
  private goal: BotGoal | null = null;
  private readonly adaptive: boolean;

  constructor(sim: Sim, opts: BotManagerOptions = {}) {
    this.sim = sim;
    this.brains = this.list;
    this.rng = makeRng(((opts.seed ?? 1) ^ 0x51ed270b) >>> 0);
    this.skill = clamp01(opts.skill ?? 0.5);
    this.adaptive = opts.adaptive === true;
    this.offs.push(sim.events.on('fighterRemove', (f: Fighter) => this.remove(f.id)));
    this.offs.push(sim.events.on('ko', (e: SimEvents['ko']) => this.onKo(e)));
  }

  get count(): number { return this.list.length; }

  /**
   * Give a fighter a brain. Without options it gets the next temperament out of the bag and the manager's skill.
   * Adding a fighter that already has a brain replaces it.
   */
  add(fighterId: number, opts: BotAddOptions = {}): BotBrain {
    if (this.byId.has(fighterId)) this.remove(fighterId);
    const skill = clamp01(opts.skill ?? this.skill);
    const brain = new BotBrain(this.sim, fighterId, {
      temperament: opts.temperament ?? this.pickTemperament(),
      skill,
      seed: opts.seed ?? Math.floor(this.rng.next() * 0x7fffffff),
    });
    if (this.goal) brain.setGoal(this.goal);
    this.list.push(brain);
    this.byId.set(fighterId, brain);
    this.baseSkill.set(fighterId, skill);
    this.streak.set(fighterId, 0);
    this.restagger();
    return brain;
  }

  remove(fighterId: number): void {
    const brain = this.byId.get(fighterId);
    if (!brain) return;
    brain.dispose();
    this.byId.delete(fighterId);
    this.baseSkill.delete(fighterId);
    this.streak.delete(fighterId);
    const i = this.list.indexOf(brain);
    if (i >= 0) this.list.splice(i, 1);
    this.restagger();
  }

  has(fighterId: number): boolean { return this.byId.has(fighterId); }
  get(fighterId: number): BotBrain | undefined { return this.byId.get(fighterId); }

  /** Run every brain for one tick. Call once per simulation tick, before `sim.step`. */
  update(dt: number): void {
    const list = this.list;
    for (let i = 0; i < list.length; i++) list[i].update(dt);
  }

  /** Set the goal of one bot, or of every bot (and of bots added later) when no id is given. */
  setGoal(goal: BotGoal, fighterId?: number): void {
    if (fighterId !== undefined) { this.byId.get(fighterId)?.setGoal(goal); return; }
    this.goal = goal;
    for (let i = 0; i < this.list.length; i++) this.list[i].setGoal(goal);
  }

  /** Set the skill of one bot, or of every bot (and of bots added later) when no id is given. */
  setSkill(skill: number, fighterId?: number): void {
    const s = clamp01(skill);
    if (fighterId !== undefined) {
      const brain = this.byId.get(fighterId);
      if (brain) { brain.setSkill(s); this.baseSkill.set(fighterId, s); this.streak.set(fighterId, 0); }
      return;
    }
    this.skill = s;
    for (let i = 0; i < this.list.length; i++) {
      const b = this.list[i];
      b.setSkill(s);
      this.baseSkill.set(b.fighterId, s);
      this.streak.set(b.fighterId, 0);
    }
  }

  setTemperament(fighterId: number, temperament: Temperament): void {
    this.byId.get(fighterId)?.setTemperament(temperament);
  }

  /** A bot name nobody in `taken` is using. When all forty are out, a numeral is added. */
  pickName(taken?: Iterable<string>): string {
    const used = new Set<string>();
    if (taken) for (const n of taken) used.add(n);
    const n = BOT_NAMES.length;
    const start = Math.floor(this.rng.next() * n) % n;
    for (let k = 0; k < n; k++) {
      const name = BOT_NAMES[(start + k) % n];
      if (!used.has(name)) return name;
    }
    for (let r = 0; r < NUMERALS.length; r++) {
      for (let k = 0; k < n; k++) {
        const name = `${BOT_NAMES[(start + k) % n]} ${NUMERALS[r]}`;
        if (!used.has(name)) return name;
      }
    }
    return `${BOT_NAMES[start]} ${used.size + 1}`;
  }

  /** The next temperament: all four come round before any repeats. */
  pickTemperament(): Temperament {
    if (this.bag.length === 0) {
      for (let i = 0; i < TEMPERAMENTS.length; i++) this.bag.push(TEMPERAMENTS[i]);
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng.next() * (i + 1)) % (i + 1);
        const t = this.bag[i]; this.bag[i] = this.bag[j]; this.bag[j] = t;
      }
    }
    return this.bag.pop() ?? 'brawler';
  }

  /** How many lobby bots (not dummies or creatures) currently play each temperament. */
  temperamentCount(t: Temperament): number {
    let n = 0;
    for (let i = 0; i < this.list.length; i++) {
      const b = this.list[i];
      if (b.temperament === t && !isExtra(this.sim.fighters.get(b.fighterId))) n++;
    }
    return n;
  }

  /** Remove every brain and stop listening to the simulation. */
  dispose(): void {
    for (let i = 0; i < this.list.length; i++) this.list[i].dispose();
    this.list.length = 0;
    this.byId.clear();
    this.baseSkill.clear();
    this.streak.clear();
    for (let i = 0; i < this.offs.length; i++) this.offs[i]();
    this.offs.length = 0;
  }

  /** Spread the brains' thinking ticks evenly, and let each know the others. */
  private restagger(): void {
    const list = this.list;
    const n = list.length;
    for (let i = 0; i < n; i++) {
      // fewer bots than ticks: spaced out; more: wrapped round, two (or more) to a tick
      list[i].setThinkPhase(n < THINK_TICKS ? Math.floor((i * THINK_TICKS) / n) : i % THINK_TICKS);
      list[i].setPeers(list);
    }
  }

  private onKo(e: SimEvents['ko']): void {
    if (!this.adaptive) return;
    const killer = e.killer;
    if (!killer || killer === e.victim) return;
    // a bot beat a person: twice running and it eases off a tier
    if (!e.victim.isBot && this.byId.has(killer.id)) this.shift(killer.id, 1);
    // a person beat a bot: twice running and it sharpens a tier
    if (!killer.isBot && this.byId.has(e.victim.id)) this.shift(e.victim.id, -1);
  }

  private shift(id: number, sign: number): void {
    const brain = this.byId.get(id);
    if (!brain) return;
    const prev = this.streak.get(id) ?? 0;
    let s = (prev > 0) === (sign > 0) && prev !== 0 ? prev + sign : sign;
    if (Math.abs(s) >= 2) {
      const base = this.baseSkill.get(id) ?? brain.skill;
      const lo = Math.max(0.05, base - 2 * TIER), hi = Math.min(0.95, base + 2 * TIER);
      const next = brain.skill - Math.sign(s) * TIER;
      brain.setSkill(next < lo ? lo : next > hi ? hi : next);
      s = 0;
    }
    this.streak.set(id, s);
  }
}

/**
 * The bot system as the match layer sees it (`BotDriver` in src/game/match/types.ts).
 * `add(fighterId, seed)` chooses the bot's temperament and its skill (a little either side of `opts.skill`,
 * default 0.5) from the seed; lobbies get a mix of temperaments rather than four of a kind.
 */
export function createBotDriver(sim: Sim, opts: { skill?: number } = {}): BotDriver {
  const base = clamp01(opts.skill ?? 0.5);
  const mgr = new BotManager(sim, { skill: base });
  return {
    add(fighterId: number, seed: number): void {
      const s = (Number.isFinite(seed) ? seed : fighterId) >>> 0;
      const rng = makeRng((s ^ 0x2f6b1d35) >>> 0);
      // from the seed, among the temperaments the lobby has fewest of
      let least = Infinity;
      for (let i = 0; i < TEMPERAMENTS.length; i++) least = Math.min(least, mgr.temperamentCount(TEMPERAMENTS[i]));
      const options: Temperament[] = [];
      for (let i = 0; i < TEMPERAMENTS.length; i++) if (mgr.temperamentCount(TEMPERAMENTS[i]) === least) options.push(TEMPERAMENTS[i]);
      const temperament = options[Math.floor(rng.next() * options.length) % options.length];
      const skill = Math.min(0.97, Math.max(0.03, base + (rng.next() * 2 - 1) * 0.08));
      mgr.add(fighterId, { temperament, skill, seed: s });
    },
    remove(fighterId: number): void { mgr.remove(fighterId); },
    has(fighterId: number): boolean { return mgr.has(fighterId); },
    update(dt: number): void { mgr.update(dt); },
    setGoal(fighterId: number, goal: BotGoal): void { mgr.setGoal(goal, fighterId); },
    setSkill(fighterId: number, skill: number): void { mgr.setSkill(skill, fighterId); },
    pickName(taken: ReadonlySet<string>): string { return mgr.pickName(taken); },
    tag(fighterId: number): string {
      const brain = mgr.get(fighterId);
      if (!brain || brain.dormant || isExtra(sim.fighters.get(fighterId))) return '';
      return TEMPERAMENT_LABELS[brain.temperament];
    },
  };
}
