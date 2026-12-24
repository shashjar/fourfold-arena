// Bots, headless on the test world: they must win, lose, stay alive on real
// terrain and never write nonsense into a fighter's intent.
//
// Set VITE_BOTS_REPORT=1 to print the measured numbers (win rates, time to KO, cost per tick).

import { describe, expect, it } from 'vitest';
import { v3, type Vec3 } from '../src/core/math';
import { allFighters, HitFlag, Status, type Sim, type SimFighter, type SimNet } from '../src/sim';
import { FluidKind } from '../src/world/api';
import {
  BOT_NAMES, BotBrain, BotManager, createBotDriver, kitInfo, TEMPERAMENT_LABELS, TEMPERAMENTS, type BotGoal, type Temperament,
} from '../src/game/bots';
import { addTo, DT, face, lookAt, newSim } from './helpers/harness';
import { kitLog, landed } from './helpers/kit';
import { CHASM, LAVA, makeTestWorld, POOL } from './helpers/world';

// ---------------------------------------------------------------------------
// Real kits: whatever exists in src/sim/fighters when the tests run
// ---------------------------------------------------------------------------

const kitFiles = import.meta.glob('../src/sim/fighters/*.ts');
const kitLoadFailures: string[] = [];
for (const [path, load] of Object.entries(kitFiles)) {
  try { await load(); } catch { kitLoadFailures.push(path); }
}
const TEST_KITS = ['test.brawler', 'test.mage', 'test.giant'];
const REAL_KITS = allFighters().filter((d) => !d.hidden && !d.id.startsWith('test.') && d.id !== 'dummy').map((d) => d.id).sort();
const ALL_KITS = [...TEST_KITS, ...REAL_KITS];

const REPORT = Boolean(import.meta.env.VITE_BOTS_REPORT);
const report = (line: string): void => { if (REPORT) console.log(`[bots] ${line}`); };

// ---------------------------------------------------------------------------
// A quiet arena
// ---------------------------------------------------------------------------

/** A network that goes nowhere and remembers nothing (long fights send a lot). */
class QuietNet implements SimNet {
  t = 0;
  readonly myId = 1;
  readonly isHost = true;
  now(): number { return this.t; }
  send(): void { /* nobody is listening */ }
}

interface Arena {
  sim: Sim;
  net: QuietNet;
  brains: BotBrain[];
  bot(def: string, id: number, pos: Vec3, o?: { temperament?: Temperament; skill?: number; yaw?: number; team?: number; seed?: number }): BotBrain;
  idle(def: string, id: number, pos: Vec3, o?: { yaw?: number; team?: number }): SimFighter;
  /** Advance one tick: brains first, then the simulation. Checks every bot's intent. */
  tick(): void;
  run(seconds: number, each?: () => boolean | void): number;
}

function intentProblem(f: SimFighter): string {
  const it = f.intent, m = it.move;
  for (const [k, v] of [['moveX', m.moveX], ['moveY', m.moveY], ['yaw', m.yaw], ['pitch', m.pitch]] as const) {
    if (!Number.isFinite(v)) return `${k} is ${v}`;
  }
  if (Math.abs(m.moveX) > 1.0001 || Math.abs(m.moveY) > 1.0001) return `move out of range (${m.moveX}, ${m.moveY})`;
  if (Math.abs(m.pitch) > 1.55) return `pitch out of range (${m.pitch})`;
  for (const k of ['strike', 'guard', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'] as const) {
    if (typeof it[k] !== 'boolean') return `${k} is not a boolean`;
  }
  for (const k of ['jump', 'jumpPressed', 'crouch', 'sprint'] as const) {
    if (typeof m[k] !== 'boolean') return `${k} is not a boolean`;
  }
  const p = f.body.pos;
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) return 'position is not finite';
  return '';
}

function makeArena(seed = 1): Arena {
  kitLog.length = 0;
  landed.length = 0;
  const net = new QuietNet();
  const sim = newSim(makeTestWorld(), net, seed);
  const brains: BotBrain[] = [];
  const arena: Arena = {
    sim, net, brains,
    bot(def, id, pos, o = {}) {
      addTo(sim, def, id, { pos, yaw: o.yaw ?? 0, team: o.team ?? 0, bot: true });
      const brain = new BotBrain(sim, id, { temperament: o.temperament ?? 'brawler', skill: o.skill ?? 0.5, seed: o.seed ?? seed * 977 + id });
      brain.setThinkPhase(brains.length);
      brains.push(brain);
      return brain;
    },
    idle(def, id, pos, o = {}) {
      return addTo(sim, def, id, { pos, yaw: o.yaw ?? 0, team: o.team ?? 0 });
    },
    tick() {
      for (let i = 0; i < brains.length; i++) {
        brains[i].update(DT);
        const f = sim.fighters.get(brains[i].fighterId);
        if (f) {
          const problem = intentProblem(f);
          if (problem) throw new Error(`bot ${f.id} (${f.def.id}) at t=${sim.time.toFixed(2)}: ${problem}`);
        }
      }
      net.t += DT;
      sim.step(DT);
      if (kitLog.length > 4096) kitLog.length = 0;
      if (landed.length > 4096) landed.length = 0;
    },
    run(seconds, each) {
      const n = Math.round(seconds / DT);
      for (let i = 0; i < n; i++) {
        arena.tick();
        if (each && each() === true) return (i + 1) * DT;
      }
      return seconds;
    },
  };
  arena.tick();
  return arena;
}

const fighter = (sim: Sim, id: number): SimFighter => {
  const f = sim.fighters.get(id);
  if (!f) throw new Error(`no fighter ${id}`);
  return f;
};

/** Counts the times a fighter touches lava (the surface throws a body back up, so it is never "in" it for long). */
function lavaWatch(sim: Sim, id: number): { touches: number } {
  const w = { touches: 0 };
  sim.events.on('body', (e) => { if (e.f.id === id && e.what === 'lavaBounce') w.touches++; });
  sim.events.on('ko', (e) => { if (e.victim.id === id && e.cause === 'lava') w.touches++; });
  return w;
}

interface DuelResult { winner: number; time: number; unstuck: number; whiffs: number; hesitations: number; attacks: number }

/** Two bots, 20 m apart on open ground, until the first KO. `winner` is 1 or 2 (0 = nobody fell in time). */
function duel(o: {
  kitA: string; kitB: string; skillA: number; skillB: number; tempA: Temperament; tempB: Temperament; seed: number; limit?: number;
}): DuelResult {
  const a = makeArena(o.seed);
  const A = a.bot(o.kitA, 1, v3(-10, 0, 110), { temperament: o.tempA, skill: o.skillA, yaw: -Math.PI / 2 });
  const B = a.bot(o.kitB, 2, v3(10, 0, 110), { temperament: o.tempB, skill: o.skillB, yaw: Math.PI / 2 });
  let winner = 0;
  a.sim.events.on('ko', (e) => { if (winner === 0) winner = e.victim.id === 1 ? 2 : 1; });
  const time = a.run(o.limit ?? 60, () => winner !== 0);
  const res = {
    winner, time,
    unstuck: A.debug.unstuck + B.debug.unstuck,
    whiffs: A.debug.whiffs + B.debug.whiffs,
    hesitations: A.debug.hesitations + B.debug.hesitations,
    attacks: A.debug.attacks + B.debug.attacks,
  };
  A.dispose(); B.dispose();
  return res;
}

/**
 * Share of duels the first skill wins against the second, over a small seeded series. Every pairing of temperaments
 * is played twice, the second time with the temperaments swapped, so that a good match-up favours neither skill.
 */
function series(kit: string, skillHi: number, skillLo: number, n: number, seed0: number): { wins: number; losses: number; draws: number; meanTime: number } {
  let wins = 0, losses = 0, draws = 0, time = 0;
  for (let i = 0; i < n; i++) {
    const pair = i >> 1;
    const tempX = TEMPERAMENTS[pair % 4], tempY = TEMPERAMENTS[(pair + (pair >> 2)) % 4];
    const tempHi = (i & 1) === 0 ? tempX : tempY, tempLo = (i & 1) === 0 ? tempY : tempX;
    const flip = (pair & 1) === 1;
    const r = duel(flip
      ? { kitA: kit, kitB: kit, skillA: skillLo, skillB: skillHi, tempA: tempLo, tempB: tempHi, seed: seed0 + i, limit: 75 }
      : { kitA: kit, kitB: kit, skillA: skillHi, skillB: skillLo, tempA: tempHi, tempB: tempLo, seed: seed0 + i, limit: 75 });
    const hiWon = r.winner === (flip ? 2 : 1);
    if (r.winner === 0) draws++; else if (hiWon) wins++; else losses++;
    time += r.time;
  }
  return { wins, losses, draws, meanTime: time / n };
}

// ---------------------------------------------------------------------------

describe('bot names and kits', () => {
  it('has forty distinct two-word names', () => {
    expect(BOT_NAMES.length).toBe(40);
    expect(new Set(BOT_NAMES).size).toBe(40);
    for (const n of BOT_NAMES) expect(n.split(' ').length).toBe(2);
  });

  it('reads a kit without hints from its slots and icons', () => {
    const k = kitInfo(allFighters().find((d) => d.id === 'test.brawler')!);
    const by = Object.fromEntries(k.slots.map((s) => [s.slot, s]));
    expect(by.strike.role).toBe('poke');
    expect(by.strike.melee).toBe(true);
    expect(by.heavy.role).toBe('burst');
    expect(by.heavy.charged).toBe(true);
    expect(by.signature.melee).toBe(false);
    expect(by.signature.speed).toBeGreaterThan(0);
    expect(by.tech2.role).toBe('wall');
    expect(by.mobility.role).toBe('gapclose');
    expect(k.ranged).toBe(true);
  });

  it('uses the hints of every real kit', () => {
    report(`real kits: ${REAL_KITS.length ? REAL_KITS.join(', ') : '(none yet)'}${kitLoadFailures.length ? `; failed to load: ${kitLoadFailures.join(', ')}` : ''}`);
    for (const id of REAL_KITS) {
      const def = allFighters().find((d) => d.id === id)!;
      const k = kitInfo(def);
      for (const s of k.slots) {
        expect(s.hi).toBeGreaterThanOrEqual(s.lo);
        expect(Number.isFinite(s.commit)).toBe(true);
        if (s.ab.ai) { expect(s.hinted).toBe(true); expect(s.role).toBe(s.ab.ai.role); }
      }
    }
  });
});

describe('a bot against an idle opponent', () => {
  for (let i = 0; i < ALL_KITS.length; i++) {
    const kit = ALL_KITS[i];
    it(`${kit} at mid skill wins in reasonable time`, () => {
      const a = makeArena(11 + i);
      const brain = a.bot(kit, 1, v3(-9, 0, 110), { temperament: TEMPERAMENTS[i % 4], skill: 0.5, yaw: -Math.PI / 2 });
      const victim = a.idle('test.brawler', 2, v3(9, 0, 110), { yaw: Math.PI / 2 });
      let ko = false;
      a.sim.events.on('ko', (e) => { if (e.victim === victim) ko = true; });
      const time = a.run(60, () => ko);
      report(`idle opponent: ${kit} (${brain.temperament}) KO in ${time.toFixed(1)} s, ${brain.debug.attacks} attacks, ${brain.debug.whiffs} whiffs, ${brain.debug.hesitations} hesitations`);
      expect(ko).toBe(true);
      expect(fighter(a.sim, 1).alive).toBe(true);
      brain.dispose();
    });
  }
});

describe('two bots', () => {
  it('fight to a KO within the time limit without getting stuck', () => {
    const lines: string[] = [];
    let n = 0, replays = 0, total = 0, slowest = 0;
    for (let i = 0; i < ALL_KITS.length; i++) {
      const kitA = ALL_KITS[i], kitB = ALL_KITS[(i + 1) % ALL_KITS.length];
      for (let s = 0; s < 2; s++) {
        const o = { kitA, kitB, skillA: 0.5, skillB: 0.5, tempA: TEMPERAMENTS[(i + s) % 4], tempB: TEMPERAMENTS[(i + s + 2) % 4], limit: 90 };
        let r = duel({ ...o, seed: 100 + n });
        if (r.winner === 0) {
          // two careful fighters can keep away from each other for a whole round now and then (about one duel
          // in seventy at equal skill): that may happen, but not twice running and not often
          replays++;
          r = duel({ ...o, seed: 5100 + n });
        }
        n++;
        total += r.time;
        if (r.time > slowest) slowest = r.time;
        lines.push(`${kitA} v ${kitB} ${r.winner ? r.time.toFixed(0) : 'none'}`);
        expect(r.winner, `${kitA} v ${kitB} (seed ${99 + n})`).not.toBe(0);
        expect(r.unstuck).toBeLessThanOrEqual(4);
      }
    }
    report(`bot v bot at 0.5, seconds to KO: ${lines.join(', ')}`);
    report(`bot v bot at 0.5: ${n} duels, mean ${(total / n).toFixed(1)} s to KO, slowest ${slowest.toFixed(1)} s, replayed ${replays}`);
    expect(replays).toBeLessThanOrEqual(Math.max(1, Math.floor(n / 12)));
  });

  it('make deliberate mistakes, fewer with skill', () => {
    let lo = 0, loN = 0, hi = 0, hiN = 0;
    for (let i = 0; i < 4; i++) {
      const a = duel({ kitA: 'test.brawler', kitB: 'test.brawler', skillA: 0.1, skillB: 0.1, tempA: TEMPERAMENTS[i], tempB: TEMPERAMENTS[(i + 1) % 4], seed: 300 + i });
      lo += a.whiffs + a.hesitations; loN += a.attacks + a.whiffs + a.hesitations;
      const b = duel({ kitA: 'test.brawler', kitB: 'test.brawler', skillA: 0.9, skillB: 0.9, tempA: TEMPERAMENTS[i], tempB: TEMPERAMENTS[(i + 1) % 4], seed: 300 + i });
      hi += b.whiffs + b.hesitations; hiN += b.attacks + b.whiffs + b.hesitations;
    }
    report(`fumbled attacks: ${(100 * lo / loN).toFixed(0)}% at skill 0.1, ${(100 * hi / hiN).toFixed(0)}% at skill 0.9`);
    expect(lo).toBeGreaterThan(0);
    expect(hi).toBeGreaterThan(0);
    expect(lo / loN).toBeGreaterThan(hi / hiN);
  });
});

describe('skill', () => {
  it('wins more often the higher it is', () => {
    const n = 32;
    const hiLo = series('test.brawler', 0.85, 0.15, n, 1000);
    const midLo = series('test.brawler', 0.5, 0.15, n, 2000);
    const hiMid = series('test.brawler', 0.85, 0.5, n, 3000);
    const even = series('test.brawler', 0.5, 0.5, n, 4000);
    const fmt = (s: { wins: number; losses: number; draws: number; meanTime: number }): string =>
      `${s.wins}-${s.losses}${s.draws ? ` (${s.draws} unfinished)` : ''}, ${s.meanTime.toFixed(1)} s to KO`;
    report(`win rate over ${n} duels: 0.85 v 0.15 ${fmt(hiLo)}; 0.5 v 0.15 ${fmt(midLo)}; 0.85 v 0.5 ${fmt(hiMid)}; 0.5 v 0.5 ${fmt(even)}`);
    expect(hiLo.wins).toBeGreaterThanOrEqual(Math.ceil(n * 0.7));
    expect(midLo.wins).toBeGreaterThan(midLo.losses);
    expect(hiMid.wins).toBeGreaterThan(hiMid.losses);
    expect(hiLo.draws + midLo.draws + hiMid.draws + even.draws).toBeLessThanOrEqual(n / 2);
    // an even match is roughly even
    expect(Math.abs(even.wins - even.losses)).toBeLessThanOrEqual(n * 0.5);
  });
});

describe('terrain', () => {
  it('walks round a lava pool to reach an enemy, and never steps into it', () => {
    for (const temperament of ['brawler', 'showoff'] as const) {
      const a = makeArena(21);
      const brain = a.bot('test.giant', 1, v3(LAVA.x + 22, 0, 0), { temperament, skill: 0.5, yaw: Math.PI / 2 });
      const victim = a.idle('test.brawler', 2, v3(LAVA.x - 16, 0, 0), { yaw: -Math.PI / 2 });
      const me = fighter(a.sim, 1);
      const lava = lavaWatch(a.sim, 1);
      let closest = 1e9;
      a.run(40, () => {
        closest = Math.min(closest, Math.hypot(me.body.pos.x - victim.body.pos.x, me.body.pos.z - victim.body.pos.z));
        return lava.touches > 0 || closest < 4;
      });
      expect(lava.touches, `${temperament} stepped into lava`).toBe(0);
      expect(closest, `${temperament} never got round the pool`).toBeLessThan(4);
      brain.dispose();
    }
  });

  it('will not wander into lava or off a cliff, wherever it is sent', () => {
    const cases: { name: string; start: Vec3; points: Vec3[] }[] = [
      { name: 'lava', start: v3(LAVA.x + 16, 0, 4), points: [v3(LAVA.x, 0, 0), v3(LAVA.x - 14, 0, 2), v3(LAVA.x + 14, 0, -3), v3(LAVA.x, 0, 6)] },
      { name: 'chasm', start: v3(CHASM.x - 26, 0, 3), points: [v3(CHASM.x, 0, 0), v3(CHASM.x + 26, 0, 2), v3(CHASM.x - 24, 0, -4), v3(CHASM.x, 0, 12)] },
    ];
    for (const c of cases) {
      const a = makeArena(31);
      const brain = a.bot('test.brawler', 1, c.start, { temperament: 'showoff', skill: 0.5 });
      brain.setGoal({ kind: 'wander', points: c.points });
      const me = fighter(a.sim, 1);
      const lava = lavaWatch(a.sim, 1);
      let bad = '';
      let walked = 0, px = me.body.pos.x, pz = me.body.pos.z;
      a.run(75, () => {
        if (lava.touches > 0 || me.body.fluidKind === FluidKind.Lava) bad = 'in lava';
        if (me.body.pos.y < -4) bad = `fell to y=${me.body.pos.y.toFixed(1)}`;
        walked += Math.hypot(me.body.pos.x - px, me.body.pos.z - pz);
        px = me.body.pos.x; pz = me.body.pos.z;
        return bad !== '';
      });
      report(`wander near ${c.name}: walked ${walked.toFixed(0)} m, unstuck ${brain.debug.unstuck}`);
      expect(bad, c.name).toBe('');
      expect(walked).toBeGreaterThan(25);
      expect(me.alive).toBe(true);
      brain.dispose();
    }
  });

  it('goes round a chasm rather than into it when the enemy is on the far side', () => {
    const a = makeArena(41);
    const brain = a.bot('test.giant', 1, v3(CHASM.x - 26, 0, 0), { temperament: 'brawler', skill: 0.6, yaw: -Math.PI / 2 });
    const victim = a.idle('test.brawler', 2, v3(CHASM.x + 26, 0, 0), { yaw: Math.PI / 2 });
    const me = fighter(a.sim, 1);
    let fell = false, closest = 1e9;
    a.run(60, () => {
      if (me.body.pos.y < -4) fell = true;
      closest = Math.min(closest, Math.hypot(me.body.pos.x - victim.body.pos.x, me.body.pos.z - victim.body.pos.z));
      return fell || closest < 4;
    });
    expect(fell).toBe(false);
    expect(closest).toBeLessThan(4);
    brain.dispose();
  });

  it('climbs out of lava if it is thrown in', () => {
    const a = makeArena(51);
    const brain = a.bot('test.giant', 1, v3(LAVA.x + 6, 0, 3), { temperament: 'turtle', skill: 0.5 });
    const me = fighter(a.sim, 1);
    a.sim.teleport(me, v3(LAVA.x + 6, -0.5, 3), false);
    const lava = lavaWatch(a.sim, 1);
    let out = -1;
    a.run(12, () => {
      if (me.body.grounded && me.body.pos.y > -0.2 && Math.abs(me.body.pos.x - LAVA.x) > 10) out = a.sim.time;
      return out >= 0;
    });
    report(`thrown into lava: out after ${out.toFixed(1)} s and ${lava.touches} bounces`);
    expect(out).toBeGreaterThan(0);
    expect(me.alive).toBe(true);
    // and it stays out
    const before = lava.touches;
    a.run(6);
    expect(lava.touches).toBe(before);
    brain.dispose();
  });

  it('swims, and gets out of the water to reach an enemy on the bank', () => {
    const a = makeArena(61);
    const brain = a.bot('test.brawler', 1, v3(POOL.x, -2.5, 0), { temperament: 'brawler', skill: 0.5 });
    const me = fighter(a.sim, 1);
    a.sim.teleport(me, v3(POOL.x, -2.5, 0), false);
    const victim = a.idle('test.giant', 2, v3(POOL.x + 16, 0, 0), { yaw: Math.PI / 2 });
    let hurt = false;
    a.sim.events.on('hit', (r) => { if (r.victim === victim.id && r.attacker === 1 && r.damage > 0) hurt = true; });
    let dry = false;
    a.run(30, () => {
      if (me.body.pos.x > POOL.x + 10.5 && me.body.grounded) dry = true;
      return dry && hurt;
    });
    expect(hurt).toBe(true);
    expect(dry).toBe(true);
    brain.dispose();
  });
});

describe('defence', () => {
  /** Share of slow projectiles thrown straight at an idle-goal bot that it guards, Turns or avoids. */
  function avoided(skill: number, temperament: Temperament, seed: number, throws: number): { clean: number; guarded: number; missed: number } {
    const a = makeArena(seed);
    const brain = a.bot('test.brawler', 1, v3(0, 0, 110), { temperament, skill, yaw: 0 });
    // standing about: it never attacks, so all it can do about a stone is guard, Turn or step aside
    brain.setGoal({ kind: 'idle' });
    const me = fighter(a.sim, 1);
    const thrower = a.idle('test.giant', 2, v3(0, 0, 82), { yaw: Math.PI });
    let clean = 0, guarded = 0;
    a.sim.events.on('hit', (r) => {
      if (r.victim !== 1 || r.attacker !== 2) return;
      if ((r.flags & (HitFlag.Blocked | HitFlag.Turned | HitFlag.Dodged | HitFlag.Immune)) !== 0) guarded++;
      else if (r.damage > 0) clean++;
    });
    a.run(1);
    for (let i = 0; i < throws; i++) {
      me.hp = me.maxHp;
      thrower.hp = thrower.maxHp;
      // a slow stone from 12 m: two seconds to see it coming
      const from = v3(me.body.pos.x, 0, me.body.pos.z - 12);
      a.sim.teleport(thrower, from, true);
      lookAt(thrower, me.body.pos);
      a.tick();
      a.sim.spawnProjectile(thrower, 'test.slow');
      a.run(2.6);
    }
    brain.dispose();
    return { clean, guarded, missed: throws - clean - guarded };
  }

  it('guards or dodges a share of slow projectiles at high skill and fewer at low skill', () => {
    const throws = 10;
    let hiClean = 0, loClean = 0, hiGuard = 0, loGuard = 0, hiMiss = 0, loMiss = 0;
    for (let i = 0; i < TEMPERAMENTS.length; i++) {
      const hi = avoided(0.9, TEMPERAMENTS[i], 70 + i, throws);
      const lo = avoided(0.1, TEMPERAMENTS[i], 70 + i, throws);
      hiClean += hi.clean; hiGuard += hi.guarded; hiMiss += hi.missed;
      loClean += lo.clean; loGuard += lo.guarded; loMiss += lo.missed;
    }
    const total = throws * TEMPERAMENTS.length;
    report(`slow projectiles (${total} each): skill 0.9 took ${hiClean} clean (${hiGuard} guarded or Turned, ${hiMiss} dodged); skill 0.1 took ${loClean} clean (${loGuard} guarded, ${loMiss} dodged)`);
    expect(hiClean).toBeLessThan(total * 0.5);
    expect(loClean).toBeGreaterThan(total * 0.5);
    expect(hiClean).toBeLessThan(loClean);
    expect(hiGuard + hiMiss).toBeGreaterThan(loGuard + loMiss);
  });

  it('steps out of a telegraphed circle', () => {
    let escaped = 0;
    const n = 6;
    for (let i = 0; i < n; i++) {
      const a = makeArena(80 + i);
      const brain = a.bot('test.brawler', 1, v3(0, 0, 110), { temperament: 'showoff', skill: 0.9 });
      brain.setGoal({ kind: 'idle' });
      const me = fighter(a.sim, 1);
      const foe = a.idle('test.giant', 2, v3(0, 0, 70));
      a.run(0.5);
      const at = v3(me.body.pos.x + 0.6, 0, me.body.pos.z - 0.4);
      a.sim.cue('telegraph.circle', foe, { pos: at, scale: 3, dur: 1.2 });
      a.run(1.2);
      if (Math.hypot(me.body.pos.x - at.x, me.body.pos.z - at.z) > 3) escaped++;
      brain.dispose();
    }
    expect(escaped).toBeGreaterThanOrEqual(n - 2);
  });
});

describe('perception', () => {
  it('cannot see through an obscuring cloud', () => {
    const a = makeArena(91);
    const brain = a.bot('test.brawler', 1, v3(0, 0, 110), { temperament: 'turtle', skill: 0.6, yaw: 0 });
    brain.setGoal({ kind: 'hold', pos: v3(0, 0, 110), radius: 2 });
    const foe = a.idle('test.giant', 2, v3(0, 0, 92), { yaw: Math.PI });
    a.sim.spawnZone(foe, 'test.cloud', v3(0, 0, 101), { life: 6 });
    let seen = false;
    a.run(5, () => { if (brain.debug.target === 2) seen = true; });
    expect(seen).toBe(false);
    a.run(12, () => brain.debug.target === 2);
    expect(brain.debug.target).toBe(2);
    brain.dispose();
  });

  it('turns its view smoothly: no snapping', () => {
    const a = makeArena(95);
    const A = a.bot('test.brawler', 1, v3(-6, 0, 110), { temperament: 'showoff', skill: 1, yaw: 0 });
    const B = a.bot('test.mage', 2, v3(6, 0, 110), { temperament: 'kiter', skill: 1, yaw: 0 });
    const fa = fighter(a.sim, 1);
    let prev = fa.intent.move.yaw, worst = 0;
    a.run(20, () => {
      let d = fa.intent.move.yaw - prev;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      prev = fa.intent.move.yaw;
      if (fa.alive) worst = Math.max(worst, Math.abs(d));
    });
    report(`fastest turn at skill 1: ${(worst / DT * 180 / Math.PI).toFixed(0)}°/s`);
    expect(worst).toBeLessThan(0.36); // 21° in one tick would be a snap
    A.dispose(); B.dispose();
  });
});

describe('temperaments', () => {
  it('differ: the Kiter stands farther off than the Brawler', () => {
    const mean = (temperament: Temperament): number => {
      const a = makeArena(97);
      const brain = a.bot('test.brawler', 1, v3(-9, 0, 110), { temperament, skill: 0.5, yaw: -Math.PI / 2 });
      const foe = a.idle('test.giant', 2, v3(9, 0, 110), { yaw: Math.PI / 2 });
      const me = fighter(a.sim, 1);
      let sum = 0, n = 0;
      a.run(14, () => {
        foe.hp = foe.maxHp;
        if (a.sim.time > 4) { sum += Math.hypot(me.body.pos.x - foe.body.pos.x, me.body.pos.z - foe.body.pos.z); n++; }
      });
      brain.dispose();
      return sum / n;
    };
    const brawler = mean('brawler'), kiter = mean('kiter');
    report(`mean distance to an idle target: brawler ${brawler.toFixed(1)} m, kiter ${kiter.toFixed(1)} m`);
    expect(kiter).toBeGreaterThan(brawler + 1.5);
  });

  it('the Show-off stands open for a moment after a KO', () => {
    const a = makeArena(98);
    const brain = a.bot('test.brawler', 1, v3(-3, 0, 110), { temperament: 'showoff', skill: 0.6, yaw: -Math.PI / 2 });
    const foe = a.idle('test.brawler', 2, v3(3, 0, 110), { yaw: Math.PI / 2 });
    const other = a.idle('test.giant', 3, v3(6, 0, 114), { yaw: Math.PI / 2 });
    foe.hp = 15;
    let ko = false;
    a.sim.events.on('ko', (e) => { if (e.victim === foe && e.killer && e.killer.id === 1) ko = true; });
    a.run(20, () => { foe.hp = Math.min(foe.hp, 15); return ko; });
    expect(ko).toBe(true);
    const me = fighter(a.sim, 1);
    let acted = false;
    a.run(1.3, () => {
      const it = me.intent;
      if (it.strike || it.guard || it.signature || it.tech1 || it.tech2 || it.mobility || it.ultimate) acted = true;
      if (Math.abs(it.move.moveX) > 0.01 || Math.abs(it.move.moveY) > 0.01) acted = true;
    });
    expect(acted).toBe(false);
    // and then it gets on with it
    let resumed = false;
    a.run(8, () => { if (brain.debug.target === other.id) resumed = true; return resumed; });
    expect(resumed).toBe(true);
    brain.dispose();
  });
});

describe('goals', () => {
  it('holds a spot, returns to a defended place, follows a leader and idles', () => {
    const a = makeArena(99);
    const holder = a.bot('test.brawler', 1, v3(0, 0, 110), { temperament: 'brawler', skill: 0.5, team: 1 });
    holder.setGoal({ kind: 'hold', pos: v3(20, 0, 120), radius: 3 });
    const defender = a.bot('test.brawler', 2, v3(-30, 0, 90), { temperament: 'kiter', skill: 0.5, team: 1 });
    defender.setGoal({ kind: 'defend', pos: v3(-20, 0, 130), radius: 8 });
    const idler = a.bot('test.mage', 3, v3(0, 0, 140), { temperament: 'showoff', skill: 0.5, team: 1 });
    idler.setGoal({ kind: 'idle' });
    const leader = a.idle('test.giant', 4, v3(30, 0, 150), { team: 1 });
    const follower = a.bot('test.brawler', 5, v3(0, 0, 100), { temperament: 'turtle', skill: 0.5, team: 1 });
    follower.setGoal({ kind: 'follow', fighterId: leader.id });
    const idleStart = { x: fighter(a.sim, 3).body.pos.x, z: fighter(a.sim, 3).body.pos.z };
    a.run(25);
    const dist = (id: number, x: number, z: number): number => Math.hypot(fighter(a.sim, id).body.pos.x - x, fighter(a.sim, id).body.pos.z - z);
    expect(dist(1, 20, 120)).toBeLessThan(3.2);
    expect(dist(2, -20, 130)).toBeLessThan(8.5);
    expect(dist(3, idleStart.x, idleStart.z)).toBeLessThan(0.5);
    expect(dist(5, leader.body.pos.x, leader.body.pos.z)).toBeLessThan(7);
    // an enemy walks up to the idler: it does not attack
    const foe = a.idle('test.giant', 6, v3(2, 0, 140), { team: 2 });
    let attacked = false;
    a.sim.events.on('hit', (r) => { if (r.victim === foe.id && r.attacker === 3) attacked = true; });
    a.run(4);
    expect(attacked).toBe(false);
    for (const b of a.brains) b.dispose();
  });

  it('wanders between the points it is given', () => {
    const a = makeArena(100);
    const brain = a.bot('test.brawler', 1, v3(0, 0, 110), { temperament: 'kiter', skill: 0.5 });
    const points = [v3(18, 0, 118), v3(-16, 0, 124), v3(4, 0, 96)];
    brain.setGoal({ kind: 'wander', points });
    const me = fighter(a.sim, 1);
    const visited = new Set<number>();
    a.run(90, () => {
      for (let i = 0; i < points.length; i++) if (Math.hypot(me.body.pos.x - points[i].x, me.body.pos.z - points[i].z) < 2.5) visited.add(i);
      return visited.size === points.length;
    });
    expect(visited.size).toBeGreaterThanOrEqual(2);
    brain.dispose();
  });
});

describe('robustness', () => {
  it('writes sane intents alone, when its target dies, and when Frozen, Hushed or dead', () => {
    const a = makeArena(110);
    const brain = a.bot('test.brawler', 1, v3(-6, 0, 110), { temperament: 'showoff', skill: 0.7, yaw: -Math.PI / 2 });
    const me = fighter(a.sim, 1);
    // alone
    a.run(6);
    expect(brain.debug.target).toBe(-1);
    // company, then the target dies under it
    const foe = a.idle('test.giant', 2, v3(6, 0, 110), { yaw: Math.PI / 2 });
    a.run(3);
    expect(brain.debug.target).toBe(2);
    a.sim.kill(foe, 1, 'hit');
    a.tick();
    expect(brain.debug.target).toBe(-1);
    a.run(7); // through the respawn and its protection
    // Frozen: nothing is pressed
    a.sim.addStatus(foe, me, Status.Frozen, 1.5);
    a.run(0.2);
    let pressed = false;
    a.run(1.1, () => {
      const it = me.intent;
      if (it.strike || it.guard || it.signature || it.tech1 || it.tech2 || it.mobility || it.ultimate) pressed = true;
    });
    expect(pressed).toBe(false);
    a.run(1);
    // Hushed: no abilities, only blows, guard and feet
    a.sim.addStatus(foe, me, Status.Hushed, 4);
    a.run(0.3);
    let cast = false;
    a.run(3.4, () => { if (me.intent.signature || me.intent.tech1 || me.intent.tech2 || me.intent.ultimate) cast = true; });
    expect(cast).toBe(false);
    // dead: everything let go until it is back
    a.sim.kill(me, 2, 'hit');
    let moved = false, ticks = 0;
    a.run(2, () => {
      ticks++;
      const it = me.intent;
      if (ticks > 1 && !me.alive && (it.strike || it.guard || it.mobility || it.move.moveX !== 0 || it.move.moveY !== 0 || it.move.jump)) moved = true;
    });
    expect(moved).toBe(false);
    expect(brain.debug.state).toBe('dead');
    a.run(6);
    expect(me.alive).toBe(true);
    expect(brain.debug.state).not.toBe('dead');
    // the fighter is taken away
    a.sim.removeFighter(1);
    a.run(0.5);
    expect(brain.debug.state).toBe('gone');
    brain.dispose();
  });

  it('copes under water and at the edge of the world', () => {
    const a = makeArena(120);
    const diver = a.bot('test.mage', 1, v3(POOL.x, -2.8, 2), { temperament: 'kiter', skill: 0.5 });
    a.sim.teleport(fighter(a.sim, 1), v3(POOL.x, -2.8, 2), false);
    const edge = a.bot('test.brawler', 2, v3(197, 0, 197), { temperament: 'brawler', skill: 0.5 });
    const foe = a.idle('test.giant', 3, v3(199.2, 0, 199.2));
    const e = fighter(a.sim, 2);
    let out = false;
    a.run(20, () => {
      foe.hp = foe.maxHp;
      if (!a.sim.world.inBounds(e.body.pos.x, e.body.pos.z) || e.body.pos.y < -2) out = true;
    });
    expect(out).toBe(false);
    expect(fighter(a.sim, 1).alive).toBe(true);
    diver.dispose(); edge.dispose();
  });

  it('survives a free-for-all of every kit with pvp switched off and on', () => {
    const a = makeArena(130);
    const mgr = new BotManager(a.sim, { seed: 5, skill: 0.5 });
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      addTo(a.sim, ALL_KITS[i % ALL_KITS.length], i + 1, { pos: v3(Math.cos(ang) * 10, 0, 110 + Math.sin(ang) * 10), bot: true });
      mgr.add(i + 1);
    }
    const loop = (seconds: number): void => {
      const n = Math.round(seconds / DT);
      for (let k = 0; k < n; k++) {
        mgr.update(DT);
        for (const f of a.sim.fighterList) { const p = intentProblem(f); if (p) throw new Error(`fighter ${f.id}: ${p}`); }
        a.net.t += DT;
        a.sim.step(DT);
      }
    };
    a.sim.rules.pvp = false;
    let hits = 0;
    a.sim.events.on('hit', (r) => { if (r.attacker >= 0 && r.damage > 0) hits++; });
    loop(5);
    expect(hits).toBe(0);
    for (const b of mgr.brains) expect(b.debug.target).toBe(-1);
    a.sim.rules.pvp = true;
    loop(25);
    expect(hits).toBeGreaterThan(10);
    mgr.dispose();
  });
});

describe('training dummies', () => {
  it('a brain on a dummy does nothing, and no bot fights a dummy', () => {
    const a = makeArena(140);
    const mgr = new BotManager(a.sim, { seed: 3 });
    const dummy = addTo(a.sim, 'dummy', 1, { pos: v3(0, 0, 110), yaw: 1.1, bot: true });
    const dummyBrain = mgr.add(1);
    addTo(a.sim, 'test.brawler', 2, { pos: v3(5, 0, 112), yaw: Math.PI / 2, bot: true });
    const bot = mgr.add(2, { temperament: 'brawler', skill: 0.8 });
    let targeted = false, stirred = false;
    for (let k = 0; k < 15 * 60; k++) {
      mgr.update(DT);
      a.net.t += DT;
      a.sim.step(DT);
      if (bot.debug.target === 1) targeted = true;
      const it = dummy.intent;
      if (it.strike || it.guard || it.signature || it.tech1 || it.tech2 || it.mobility || it.ultimate || it.move.jump
        || it.move.moveX !== 0 || it.move.moveY !== 0 || it.move.yaw !== 1.1 || it.move.pitch !== 0) stirred = true;
    }
    expect(targeted).toBe(false);
    expect(stirred).toBe(false);
    expect(dummy.hp).toBe(dummy.maxHp);
    expect(dummyBrain.dormant).toBe(true);
    expect(dummyBrain.debug.thinks).toBe(0);
    expect(bot.debug.thinks).toBeGreaterThan(100);
    expect(Math.hypot(dummy.body.pos.x, dummy.body.pos.z - 110)).toBeLessThan(0.01);
    mgr.dispose();
  });
});

describe('BotManager and the match driver', () => {
  it('hands out names and temperaments, staggers thinking and tidies up', () => {
    const a = makeArena(150);
    const mgr = new BotManager(a.sim, { seed: 9, skill: 0.4 });
    const taken = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const name = mgr.pickName(taken);
      expect(BOT_NAMES).toContain(name);
      expect(taken.has(name)).toBe(false);
      taken.add(name);
    }
    const extra = mgr.pickName(taken);
    expect(taken.has(extra)).toBe(false);
    expect(new Set([mgr.pickTemperament(), mgr.pickTemperament(), mgr.pickTemperament(), mgr.pickTemperament()]).size).toBe(4);
    for (let i = 0; i < 8; i++) {
      addTo(a.sim, 'test.brawler', i + 1, { pos: v3(i * 4 - 14, 0, 110), bot: true, team: 1 });
      mgr.add(i + 1);
    }
    expect(mgr.count).toBe(8);
    expect(mgr.get(3)?.skill).toBeCloseTo(0.4);
    mgr.setSkill(0.9, 3);
    expect(mgr.get(3)?.skill).toBeCloseTo(0.9);
    mgr.setSkill(0.2);
    expect(mgr.get(5)?.skill).toBeCloseTo(0.2);
    // thinking is spread out: after six ticks every brain has thought exactly once
    for (let k = 0; k < 6; k++) { mgr.update(DT); a.net.t += DT; a.sim.step(DT); }
    for (const b of mgr.brains) expect(b.debug.thinks).toBe(1);
    a.sim.removeFighter(4);
    expect(mgr.has(4)).toBe(false);
    expect(mgr.count).toBe(7);
    mgr.dispose();
    expect(mgr.count).toBe(0);
  });

  it('drifts a bot down a tier when it keeps beating people, when asked to', () => {
    const a = makeArena(155);
    const mgr = new BotManager(a.sim, { seed: 2, skill: 0.5, adaptive: true });
    addTo(a.sim, 'test.brawler', 1, { pos: v3(0, 0, 110), bot: true });
    const person = addTo(a.sim, 'test.brawler', 2, { pos: v3(30, 0, 110) });
    const brain = mgr.add(1, { temperament: 'turtle' });
    brain.setGoal({ kind: 'idle' });
    for (let round = 0; round < 2; round++) {
      a.sim.kill(person, 1, 'hit');
      for (let k = 0; k < 6 * 60; k++) { mgr.update(DT); a.net.t += DT; a.sim.step(DT); }
    }
    expect(brain.skill).toBeCloseTo(0.38);
    const bot = fighter(a.sim, 1);
    for (let round = 0; round < 4; round++) {
      a.sim.kill(bot, 2, 'hit');
      for (let k = 0; k < 6 * 60; k++) { mgr.update(DT); a.net.t += DT; a.sim.step(DT); }
    }
    expect(brain.skill).toBeCloseTo(0.62);
    mgr.dispose();
  });

  it('createBotDriver drives two bots to a KO and labels them for the scoreboard', () => {
    const a = makeArena(160);
    const bots = createBotDriver(a.sim, { skill: 0.55 });
    addTo(a.sim, 'test.brawler', 1, { pos: v3(-8, 0, 110), yaw: -Math.PI / 2, bot: true });
    addTo(a.sim, 'test.mage', 2, { pos: v3(8, 0, 110), yaw: Math.PI / 2, bot: true });
    addTo(a.sim, 'dummy', 3, { pos: v3(0, 0, 130), bot: true });
    bots.add(1, 7936);
    bots.add(2, 15855);
    bots.add(3, 23774);
    expect(bots.has(1) && bots.has(2) && bots.has(3)).toBe(true);
    expect(bots.has(9)).toBe(false);
    const labels = Object.values(TEMPERAMENT_LABELS);
    expect(labels).toContain(bots.tag(1));
    expect(labels).toContain(bots.tag(2));
    expect(bots.tag(1)).not.toBe(bots.tag(2)); // a lobby gets a mix
    expect(bots.tag(3)).toBe('');
    expect(bots.tag(9)).toBe('');
    const name = bots.pickName(new Set(BOT_NAMES.slice(0, 39)));
    expect(name).toBe(BOT_NAMES[39]);
    const goal: BotGoal = { kind: 'fight' };
    bots.setGoal(1, goal);
    bots.setSkill(2, 0.6);
    let ko = 0;
    const dummy = fighter(a.sim, 3);
    a.sim.events.on('ko', () => { ko++; });
    for (let k = 0; k < 90 * 60 && ko === 0; k++) {
      bots.update(DT);
      for (const id of [1, 2]) { const p = intentProblem(fighter(a.sim, id)); if (p) throw new Error(p); }
      a.net.t += DT;
      a.sim.step(DT);
    }
    expect(ko).toBeGreaterThan(0);
    expect(dummy.hp).toBe(dummy.maxHp);
    bots.remove(1);
    expect(bots.has(1)).toBe(false);
    bots.update(DT);
  });
});

describe('cost', () => {
  it('eight bots cost a small fraction of a tick', () => {
    const a = makeArena(170);
    const mgr = new BotManager(a.sim, { seed: 4, skill: 0.6 });
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      addTo(a.sim, ALL_KITS[i % ALL_KITS.length], i + 1, { pos: v3(Math.cos(ang) * 14, 0, 110 + Math.sin(ang) * 14), bot: true });
      mgr.add(i + 1);
    }
    const run = (ticks: number): { bots: number; sim: number; worst: number } => {
      let bots = 0, simT = 0, worst = 0;
      for (let k = 0; k < ticks; k++) {
        const t0 = performance.now();
        mgr.update(DT);
        const t1 = performance.now();
        a.net.t += DT;
        a.sim.step(DT);
        const t2 = performance.now();
        bots += t1 - t0; simT += t2 - t1;
        if (t1 - t0 > worst) worst = t1 - t0;
      }
      return { bots: bots / ticks, sim: simT / ticks, worst };
    };
    run(300); // warm up
    const m = run(1500);
    report(`8 bots: ${(m.bots * 1000).toFixed(0)} µs per tick on average (worst tick ${(m.worst * 1000).toFixed(0)} µs); the simulation itself ${(m.sim * 1000).toFixed(0)} µs`);
    // a tick is 16.7 ms; bots should use a few percent of it at most, even on a slow machine
    expect(m.bots).toBeLessThan(1.5);
    mgr.dispose();
  });
});
