// The five game modes end to end: real Sessions over the loopback hub, one Match (and one Sim) per client,
// played from `ask('mode', …)` to the awards and back to free roam.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { v3 } from '../src/core/math';
import { LoopbackHub, Session } from '../src/net';
import { CharacterController, CollisionWorld } from '../src/sim/physics';
import { Match } from '../src/game/match/match';
import { ROAM } from '../src/game/match/roam';
import type { AwardsData, BotDriver, BotGoal, ModeDef, ModeHud } from '../src/game/match/types';
import {
  ALL_MODES, CREATURE_KINDS, CREATURE_TEAM, COLOSSUS_TEAM, DEFENDER_TEAM, DUEL_TEAM_A, DUEL_TEAM_B, HUNTER_TEAM, SPECTATOR_TEAM,
  TILE_PROP_BASE, UNRUNG, createColossus, createDuel, createLantern, createLedgefall, createScramble,
} from '../src/game/match/modes';
import { defineFighter } from '../src/sim/registry';
import { hitSpec } from '../src/sim/kit';
import { SLOTS, Status, type Fighter } from '../src/sim/types';
import type { KoCause } from '../src/sim/sim';
import { MODES } from '../src/ui/api';
import type { IWorldQuery, Poi } from '../src/world/api';
import { BRAWLER } from './helpers/kit';
import { makeTestWorld, TEST_COLLIDERS } from './helpers/world';

// people and fill bots play a fighter that is offered at fighter select (bots only pick those)
defineFighter({ ...BRAWLER, id: 'test.public', hidden: false });

const DT = 1 / 60;
let keys = 0;

// ---------------------------------------------------------------------------
// The room
// ---------------------------------------------------------------------------

const HUB = { x: 0, y: 0, z: 0 };
const RING = { x: 0, y: 0, z: 70, r: 11 };
const LEDGE = { x: 100, y: 40, z: 100 };

/** The flat test world with the three places the modes look for. */
function modeWorld(): IWorldQuery {
  const w = makeTestWorld();
  const pois = w.data.pois as Poi[];
  const poi = (p: Record<string, unknown>): Poi => ({ region: 0, ...p }) as unknown as Poi;
  pois.push(
    poi({ id: 'hub:green', kind: 'hub', name: 'The Green', ...HUB, r: 44 }),
    poi({ id: 'hub:duel-ring', kind: 'duelRing', name: 'Duel Ring', x: RING.x, y: RING.y, z: RING.z, r: RING.r, data: { radius: RING.r } }),
    poi({ id: 'arena:ledgefall', kind: 'arena', name: 'Ledgefall', ...LEDGE, r: 15, data: { radius: 15, mode: 'ledgefall' } }),
  );
  return w;
}

class StubBots implements BotDriver {
  ids = new Set<number>();
  goals = new Map<number, BotGoal>();
  skills = new Map<number, number>();
  add(id: number): void { this.ids.add(id); }
  remove(id: number): void { this.ids.delete(id); this.goals.delete(id); }
  has(id: number): boolean { return this.ids.has(id); }
  update(): void { /* bots stand still */ }
  setGoal(id: number, goal: BotGoal): void { this.goals.set(id, goal); }
  setSkill(id: number, skill: number): void { this.skills.set(id, skill); }
  pickName(taken: ReadonlySet<string>): string { let i = 1; while (taken.has(`Bot ${i}`)) i++; return `Bot ${i}`; }
  tag(): string { return 'Stub'; }
}

interface Banner { title: string; subtitle?: string; tone?: string }
interface Client {
  name: string;
  s: Session;
  m: Match;
  bots: StubBots;
  banners: Banner[];
  toasts: string[];
  awards: AwardsData[];
}

class Room {
  hub = new LoopbackHub({ seed: 5, latency: 30, jitter: 5 });
  clients: Client[] = [];
  world = modeWorld();
  private readonly modes: Record<string, ModeDef>;

  constructor(modes: Record<string, ModeDef>, private readonly withBots = true) {
    this.modes = { roam: { ...ROAM, fill: 0 }, ...modes };
  }

  private make(name: string, s: Session): Client {
    const col = new CollisionWorld(this.world, TEST_COLLIDERS);
    const ctl = new CharacterController(col);
    const bots = new StubBots();
    const m = new Match({
      world: this.world, col, ctl, session: s, seed: this.clients.length + 1, modes: this.modes,
      ...(this.withBots ? { bots: () => bots } : {}),
    });
    const c: Client = { name, s, m, bots, banners: [], toasts: [], awards: [] };
    m.events.on('banner', (b) => c.banners.push(b));
    m.events.on('toast', (t) => c.toasts.push(t.text));
    m.events.on('awards', (d) => c.awards.push(d));
    m.start();
    this.clients.push(c);
    return c;
  }

  async host(name = 'Ada'): Promise<Client> {
    const s = await this.hub.settle(Session.host('ROOM1', { name, fighter: 'test.public' }, this.hub.transport(), { clientKey: `k${++keys}` }));
    return this.make(name, s);
  }

  async join(name: string): Promise<Client> {
    const s = await this.hub.settle(Session.join('ROOM1', { name, fighter: 'test.public' }, this.hub.transport(), { clientKey: `k${++keys}` }));
    return this.make(name, s);
  }

  /** The clients still in the room. */
  get here(): Client[] { return this.clients.filter((c) => c.s.status !== 'closed'); }
  get theHost(): Client { return this.here.find((c) => c.s.isHost)!; }

  async run(seconds: number): Promise<void> {
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i++) {
      this.hub.advance(1000 * DT);
      for (const c of this.clients) if (c.s.status !== 'closed') c.m.tick(DT);
      if (i % 6 === 0) for (let k = 0; k < 8; k++) await Promise.resolve();
    }
  }

  /** Run until `ok()` holds; fails the test when it has not after `max` seconds. */
  async until(ok: () => boolean, max = 20, what = 'condition'): Promise<void> {
    for (let t = 0; t < max; t += 0.1) {
      if (ok()) return;
      await this.run(0.1);
    }
    if (!ok()) throw new Error(`${what} did not come true within ${max} s`);
  }

  /** The client that simulates a fighter. */
  owner(id: number): Client {
    const c = this.here.find((x) => x.m.sim.fighters.get(id)?.local);
    if (!c) throw new Error(`nobody simulates fighter ${id}`);
    return c;
  }

  kill(victim: number, killer: number, cause: KoCause = 'hit'): void {
    const c = this.owner(victim);
    c.m.sim.kill(c.m.sim.fighters.get(victim)!, killer, cause);
  }

  move(id: number, x: number, y: number, z: number, snap = true): void {
    const c = this.owner(id);
    c.m.sim.teleport(c.m.sim.fighters.get(id)!, v3(x, y, z), snap);
  }

  /** Mark `victim` as last hit by `attacker`, the way a landed blow does. */
  tag(victim: number, attacker: number): void {
    const c = this.owner(victim);
    const f = c.m.sim.fighters.get(victim)!;
    f.lastAttacker = attacker;
    f.lastAttackerAt = c.m.sim.time;
  }
}

const data = (c: Client): Record<string, any> => c.m.mode.data as Record<string, any>;
const hud = (c: Client): ModeHud => c.m.modeDef.hud(c.m, c.m.me)!;
const score = (c: Client, id: number): number => c.m.scores.get(id)?.score ?? 0;
const from = (f: Fighter, p: { x: number; z: number }): number => Math.hypot(f.body.pos.x - p.x, f.body.pos.z - p.z);
const creatures = (c: Client): Fighter[] => c.m.sim.fighterList.filter((f) => f.def.id.startsWith('creature.'));
const botIds = (c: Client): number[] => [...c.s.players.values()].filter((p) => p.isBot && !p.fighter.startsWith('creature.')).map((p) => p.id);
const lastBanner = (c: Client): Banner => c.banners[c.banners.length - 1];

/** Everything a mode must leave behind when the room is back in free roam. */
function expectCleanRoam(r: Room): void {
  for (const c of r.here) {
    expect(c.m.mode.id).toBe('roam');
    expect(c.m.modeDef.hud(c.m, c.m.me)).toBeNull();
    expect(c.m.props.size).toBe(0);
    expect(c.m.sim.rules.pvp).toBe(true);
    expect(c.m.sim.rules.damageMode).toBe('health');
    expect(c.m.sim.rules.koBelowY).toBe(-100);
    expect(creatures(c).length).toBe(0);
    expect([...c.s.players.values()].filter((p) => p.fighter.startsWith('creature.')).length).toBe(0);
    for (const p of c.s.players.values()) expect(p.team).toBe(0);
    for (const f of c.m.sim.fighterList) {
      expect(f.team).toBe(0);
      expect(f.maxHp).toBe(f.def.maxHp);
      expect(f.mods.scale).toBe(1);
      if (f.local) {
        expect(f.alive).toBe(true);
        expect(f.mods).toEqual({ damage: 1, knockTaken: 1, knockDealt: 1, cooldown: 1, scale: 1, breathRegen: 1 });
      }
    }
  }
}

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => { errors = vi.spyOn(console, 'error'); });
afterEach(() => {
  const calls = errors.mock.calls.map((c: unknown[]) => c.map(String).join(' '));
  errors.mockRestore();
  expect(calls).toEqual([]);
});

// ---------------------------------------------------------------------------
// The set of modes
// ---------------------------------------------------------------------------

describe('modes', () => {
  it('offers every mode of the lobby under its own id and name', () => {
    expect(Object.keys(ALL_MODES).sort()).toEqual(MODES.map((x) => x.id).sort());
    for (const info of MODES) {
      const def = ALL_MODES[info.id];
      expect(def.id).toBe(info.id);
      expect(def.name).toBe(info.name);
    }
    expect(ALL_MODES.roam).toBe(ROAM);
    for (const def of Object.values(ALL_MODES)) {
      if (def.id === 'roam') continue;
      expect(def.countdown).toBeGreaterThan(0);
      expect(def.fill).toBeGreaterThanOrEqual(2);
    }
  });
});

// ---------------------------------------------------------------------------
// Scramble
// ---------------------------------------------------------------------------

describe('scramble', () => {
  it('plays from the countdown to the awards: bots fill to four, the leader is marked and worth two', async () => {
    const r = new Room({ scramble: createScramble({ countdown: 2, seconds: 60, target: 4 }) });
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    await r.run(0.5);
    a.m.ask('mode', 'scramble');
    await r.run(0.4);
    expect(b.m.mode.id).toBe('scramble');
    expect(b.m.mode.phase).toBe('starting');
    expect(b.m.sim.rules.pvp).toBe(false);
    const start = hud(b);
    expect(start.name).toBe('Scramble');
    expect(start.phase).toBe('starting');
    expect(start.timer).toBeGreaterThan(0);
    expect(start.hint).toMatch(/leader/i);
    expect(start.objective).toMatch(/first to 4/i);
    // both were moved onto the Green, apart from each other
    expect(from(a.m.me!, HUB)).toBeLessThan(45);
    expect(from(b.m.me!, HUB)).toBeLessThan(45);
    expect(Math.hypot(a.m.me!.body.pos.x - b.m.me!.body.pos.x, a.m.me!.body.pos.z - b.m.me!.body.pos.z)).toBeGreaterThan(8);

    await r.run(2.4);
    expect(b.m.mode.phase).toBe('live');
    expect(b.m.sim.rules.pvp).toBe(true);
    expect(b.m.sim.rules.respawnDelay).toBe(3);
    expect(a.m.sim.fighters.size).toBe(4);
    expect(b.m.sim.fighters.size).toBe(4);
    const bots = botIds(a);
    expect(bots.length).toBe(2);
    for (const id of bots) expect(a.bots.goals.get(id)).toEqual({ kind: 'fight' });
    expect(hud(b).timer).toBeGreaterThan(50);
    expect(data(b).leader).toBe(-1);
    expect(hud(a).scores.length).toBe(4);
    expect(hud(a).scores.filter((s) => s.me).map((s) => s.label)).toEqual(['Ada']);

    // Ada scores: she leads, glows, and is worth two
    r.kill(b.m.myId, a.m.myId);
    await r.run(0.6);
    for (const c of [a, b]) {
      expect(score(c, a.m.myId)).toBe(1);
      expect(data(c).leader).toBe(a.m.myId);
    }
    expect(hud(b).scores[0]).toMatchObject({ label: 'Ada', value: '1', lead: true });
    expect(hud(b).objective).toMatch(/Ada.*two/);
    expect(hud(a).objective).toMatch(/You lead/);
    expect(b.toasts.some((t) => /Ada takes the lead/.test(t))).toBe(true);

    // Bea comes back by herself, on the Green, and takes the leader down for two
    await r.run(3.4);
    expect(b.m.me!.alive).toBe(true);
    expect(from(b.m.me!, HUB)).toBeLessThan(45);
    r.kill(a.m.myId, b.m.myId);
    await r.run(0.6);
    expect(score(a, b.m.myId)).toBe(2);
    expect(data(a).leader).toBe(b.m.myId);
    expect(a.toasts.some((t) => /toppled the leader/.test(t))).toBe(true);

    // a knock-out nobody earned scores nothing
    r.kill(bots[0], -1, 'lava');
    await r.run(0.4);
    expect(score(a, b.m.myId)).toBe(2);

    // two more and she has four
    await r.run(3.4);
    r.kill(bots[0], b.m.myId);
    await r.run(0.4);
    expect(b.m.mode.phase).toBe('live');
    r.kill(bots[1], b.m.myId);
    await r.run(2);
    for (const c of [a, b]) {
      expect(c.m.mode.phase).toBe('ended');
      expect(c.m.sim.rules.pvp).toBe(false);
      expect(c.awards.length).toBe(1);
      expect(c.awards[0].headline).toBe('Bea wins the Scramble');
      expect(c.awards[0].standings[0]).toMatchObject({ name: 'Bea', score: 4 });
      expect(hud(c).phase).toBe('ended');
      expect(hud(c).objective).toMatch(/Bea wins/);
    }
    expect(b.banners.some((x) => x.title === 'Bea wins the Scramble' && x.tone === 'win')).toBe(true);
    expect(a.banners.some((x) => x.title === 'Bea wins the Scramble' && x.tone === 'loss')).toBe(true);

    await r.run(18);
    expectCleanRoam(r);
  });

  it('gives a Second Wind after three knock-outs in a row without one of your own', async () => {
    const r = new Room({ scramble: createScramble({ countdown: 0.5, seconds: 120, target: 30, windSeconds: 2 }) }, false);
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    await r.run(0.5);
    a.m.ask('mode', 'scramble');
    await r.run(1.2);
    expect(a.m.mode.phase).toBe('live');
    const down = async (): Promise<void> => { r.kill(a.m.myId, b.m.myId); await r.run(3.6); expect(a.m.me!.alive).toBe(true); };

    // twice down, then a knock-out of her own: the streak starts again
    await down();
    await down();
    r.kill(b.m.myId, a.m.myId);
    await r.run(3.6);
    await down();
    await down();
    expect(a.m.me!.mods.damage).toBe(1);
    expect(a.toasts.some((t) => /Second Wind/.test(t))).toBe(false);

    // the third in a row: the buff arrives with the respawn
    await down();
    expect(a.m.me!.mods.damage).toBeCloseTo(1.15);
    expect(a.m.me!.mods.breathRegen).toBeCloseTo(1.6);
    expect(a.toasts.filter((t) => /Second Wind/.test(t)).length).toBe(1);
    expect(b.toasts.some((t) => /Second Wind/.test(t))).toBe(false);
    expect(data(b).wind[a.m.myId]).toBeGreaterThan(0);
    expect(b.m.me!.mods.damage).toBe(1);

    // and wears off
    await r.run(2.5);
    expect(a.m.me!.mods.damage).toBe(1);
    expect(a.m.me!.mods.breathRegen).toBe(1);
    expect(data(b).wind[a.m.myId]).toBeUndefined();

    // the same for a fighter the host does not simulate; a fall nobody caused counts toward the streak too
    for (let i = 0; i < 3; i++) {
      r.kill(b.m.myId, i === 1 ? -1 : a.m.myId, i === 1 ? 'lava' : 'hit');
      await r.run(3.6);
      expect(b.m.me!.alive).toBe(true);
      expect(b.m.me!.mods.damage).toBeCloseTo(i === 2 ? 1.15 : 1);
    }
    expect(b.toasts.filter((t) => /Second Wind/.test(t)).length).toBe(1);
    expect(a.toasts.filter((t) => /Second Wind/.test(t)).length).toBe(1);
    expect(a.m.sim.fighters.get(b.m.myId)!.maxHp).toBe(100);
  });

  it('ends on time for the leader, and goes to sudden death on a tie', async () => {
    // a leader when the clock runs out
    const r1 = new Room({ scramble: createScramble({ countdown: 0.5, seconds: 3, target: 30 }) }, false);
    const a1 = await r1.host('Ada');
    const b1 = await r1.join('Bea');
    await r1.run(0.5);
    a1.m.ask('mode', 'scramble');
    await r1.run(1);
    r1.kill(a1.m.myId, b1.m.myId);
    await r1.run(1);
    expect(a1.m.mode.phase).toBe('live');
    await r1.run(3);
    expect(a1.m.mode.phase).toBe('ended');
    expect(a1.awards[0].headline).toBe('Bea wins the Scramble');
    expect(a1.awards[0].highlight).toBe('1 point');

    // level at time: the next knock-out that breaks the tie wins
    const r2 = new Room({ scramble: createScramble({ countdown: 0.5, seconds: 3, target: 30, suddenSeconds: 30 }) }, false);
    const a2 = await r2.host('Ada');
    const b2 = await r2.join('Bea');
    await r2.run(0.5);
    a2.m.ask('mode', 'scramble');
    await r2.run(4.5);
    expect(b2.m.mode.phase).toBe('live');
    expect(data(b2).sudden).toBe(true);
    expect(hud(b2).round).toBe('Sudden death');
    expect(hud(b2).objective).toMatch(/Sudden death/);
    expect(b2.banners.some((x) => x.title === 'Sudden death')).toBe(true);
    r2.kill(b2.m.myId, a2.m.myId);
    await r2.run(2);
    expect(b2.m.mode.phase).toBe('ended');
    expect(b2.awards[0].headline).toBe('Ada wins the Scramble');

    // nobody breaks the tie: the match is shared
    const r3 = new Room({ scramble: createScramble({ countdown: 0.5, seconds: 2, target: 30, suddenSeconds: 2 }) }, false);
    const a3 = await r3.host('Ada');
    const b3 = await r3.join('Bea');
    await r3.run(0.5);
    a3.m.ask('mode', 'scramble');
    await r3.run(7);
    expect(b3.m.mode.phase).toBe('ended');
    expect(b3.awards[0].headline).toBe('Ada and Bea share the Scramble');
    expect(lastBanner(b3).tone).toBe('neutral');
  });

  it('takes a join, a leave and a change of host in its stride', async () => {
    const r = new Room({ scramble: createScramble({ countdown: 0.5, seconds: 90, target: 3 }) });
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    await r.run(0.5);
    a.m.ask('mode', 'scramble');
    await r.run(2.5);
    expect(a.m.sim.fighters.size).toBe(4);
    r.kill(b.m.myId, a.m.myId);
    await r.run(0.5);

    // a late joiner sees the match as it stands, and one bot makes room
    const c = await r.join('Cal');
    await r.run(2);
    expect(c.m.mode.id).toBe('scramble');
    expect(c.m.mode.phase).toBe('live');
    expect(score(c, a.m.myId)).toBe(1);
    expect(data(c).leader).toBe(a.m.myId);
    expect(hud(c).scores[0]).toMatchObject({ label: 'Ada', lead: true });
    expect(c.m.sim.fighters.size).toBe(4);
    r.kill(a.m.myId, c.m.myId);
    await r.run(0.5);
    expect(score(b, c.m.myId)).toBe(2);
    expect(data(b).leader).toBe(c.m.myId);

    // someone leaves: a bot takes the place
    b.s.leave();
    await r.run(3);
    expect(c.m.sim.fighters.has(b.m.myId)).toBe(false);
    expect(c.m.sim.fighters.size).toBe(4);

    // the host leaves: the match carries on under the new one, clock and scores intact
    const left = c.m.timeLeft()!;
    a.s.leave();
    await r.run(8);
    expect(c.s.isHost).toBe(true);
    expect(c.m.mode.id).toBe('scramble');
    expect(c.m.mode.phase).toBe('live');
    expect(c.m.timeLeft()!).toBeLessThan(left - 7);
    expect(c.m.timeLeft()!).toBeGreaterThan(left - 10);
    expect(score(c, c.m.myId)).toBe(2);
    expect(data(c).leader).toBe(c.m.myId);
    await r.run(2);
    const bots = botIds(c);
    expect(bots.length).toBe(3);
    for (const id of bots) expect(c.bots.goals.get(id)).toEqual({ kind: 'fight' });
    r.kill(bots[0], c.m.myId);
    await r.run(2);
    expect(c.m.mode.phase).toBe('ended');
    expect(c.awards[0].headline).toBe('Cal wins the Scramble');
    await r.run(18);
    expectCleanRoam(r);
  });
});

// ---------------------------------------------------------------------------
// Colossus
// ---------------------------------------------------------------------------

describe('colossus', () => {
  it('crowns a Colossus, lets only it score, and passes the crown to whoever fells it', async () => {
    const r = new Room({ colossus: createColossus({ countdown: 0.5, seconds: 120, target: 2 }) }, false);
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    const c = await r.join('Cal');
    const all = [a, b, c];
    await r.run(0.5);
    a.m.ask('mode', 'colossus');
    await r.run(0.3);
    expect(hud(c).phase).toBe('starting');
    expect(hud(c).hint).toMatch(/triple health/);
    for (const x of all) expect(x.m.me!.mods.scale).toBe(1);
    await r.run(1.2);
    expect(c.m.mode.phase).toBe('live');
    expect(hud(c).timer).toBeGreaterThan(100);

    // the first Colossus is one of the three, and everyone agrees who
    const first = data(a).colossus as number;
    const big = all.find((x) => x.m.myId === first)!;
    const hunters = all.filter((x) => x !== big);
    expect(big).toBeDefined();
    for (const x of all) {
      expect(data(x).colossus).toBe(first);
      for (const f of x.m.sim.fighterList) expect(f.team).toBe(f.id === first ? COLOSSUS_TEAM : HUNTER_TEAM);
      expect(x.m.sim.fighters.get(first)!.maxHp).toBe(300);
      expect(x.m.sim.fighters.get(first)!.mods.scale).toBe(1.75);
    }
    expect(big.m.me!.hp).toBe(300);
    expect(big.m.me!.mods).toMatchObject({ scale: 1.75, knockTaken: 0.4, cooldown: 1.3 });
    expect(hunters[0].m.sim.isEnemy(hunters[0].m.me!, hunters[0].m.sim.fighters.get(hunters[1].m.myId)!)).toBe(false);
    expect(hunters[0].m.sim.isEnemy(hunters[0].m.me!, hunters[0].m.sim.fighters.get(first)!)).toBe(true);
    expect(big.banners.some((x) => x.title === 'You are the Colossus' && x.tone === 'win')).toBe(true);
    for (const h of hunters) {
      expect(h.banners.some((x) => x.title === `${big.name} is the Colossus`)).toBe(true);
      expect(h.banners.some((x) => x.title === 'You are the Colossus')).toBe(false);
      expect(hud(h).objective).toContain(big.name);
    }
    expect(hud(big).objective).toMatch(/You are the Colossus/);
    expect(hud(big).round).toBe(`Colossus: ${big.name}`);

    // only the Colossus scores
    r.kill(hunters[0].m.myId, hunters[1].m.myId);
    await r.run(0.5);
    expect(score(a, hunters[1].m.myId)).toBe(0);
    r.kill(hunters[1].m.myId, first);
    await r.run(0.5);
    for (const x of all) expect(score(x, first)).toBe(1);
    await r.run(3.4);
    expect(hunters[0].m.me!.alive).toBe(true);
    expect(from(hunters[0].m.me!, HUB)).toBeLessThan(45);

    // the final blow makes the hunter the Colossus; the old one shrinks back and joins the hunt
    const heir = hunters[0];
    r.kill(first, heir.m.myId);
    await r.run(0.6);
    for (const x of all) {
      expect(data(x).colossus).toBe(heir.m.myId);
      expect(x.m.sim.fighters.get(heir.m.myId)!.team).toBe(COLOSSUS_TEAM);
      expect(x.m.sim.fighters.get(first)!.team).toBe(HUNTER_TEAM);
      expect(x.m.sim.fighters.get(heir.m.myId)!.maxHp).toBe(300);
      expect(x.m.sim.fighters.get(first)!.maxHp).toBe(100);
      expect(x.m.sim.fighters.get(first)!.mods.scale).toBe(1);
    }
    expect(heir.m.me!.hp).toBe(300);
    expect(heir.m.me!.mods.scale).toBe(1.75);
    expect(big.m.me!.mods).toMatchObject({ scale: 1, knockTaken: 1, cooldown: 1 });
    expect(heir.banners.some((x) => x.title === 'You are the Colossus')).toBe(true);
    expect(big.toasts.some((t) => /felled the Colossus/.test(t))).toBe(true);
    expect(score(a, heir.m.myId)).toBe(0); // felling it is its own reward

    // a Colossus that falls by itself passes the crown to someone else
    await r.run(3.4);
    r.kill(heir.m.myId, -1, 'lava');
    await r.run(0.6);
    const third = data(a).colossus as number;
    expect(third).not.toBe(heir.m.myId);
    const top = all.find((x) => x.m.myId === third)!;
    await r.run(3.4);

    // two knock-outs as the Colossus win it
    const prey = all.filter((x) => x !== top);
    r.kill(prey[0].m.myId, third);
    await r.run(0.5);
    r.kill(prey[1].m.myId, third);
    await r.run(2);
    const winner = score(a, third) >= 2 ? top : big;
    for (const x of all) {
      expect(x.m.mode.phase).toBe('ended');
      expect(x.awards.length).toBe(1);
      expect(x.awards[0].headline).toBe(`${winner.name} stands tallest`);
    }
    expect(winner.banners.some((x) => x.tone === 'win' && /stands tallest/.test(x.title))).toBe(true);
    await r.run(18);
    expectCleanRoam(r);
  });

  it('finds a new Colossus when one leaves, welcomes a late joiner and survives a change of host', async () => {
    const r = new Room({ colossus: createColossus({ countdown: 0.5, seconds: 200, target: 1 }) });
    const a = await r.host('Ada');
    await r.join('Bea');
    await r.run(0.5);
    a.m.ask('mode', 'colossus');
    await r.run(3);
    expect(a.m.sim.fighters.size).toBe(4);
    expect(a.m.mode.phase).toBe('live');
    for (const id of botIds(a)) expect(a.bots.goals.get(id)).toEqual({ kind: 'fight' });

    // a late joiner is a hunter and sees the Colossus at its full size
    const c = await r.join('Cal');
    await r.run(2);
    const first = data(c).colossus as number;
    expect(c.m.sim.fighters.has(first)).toBe(true);
    expect(c.m.sim.fighters.get(first)!.maxHp).toBe(300);
    expect(c.m.sim.fighters.get(first)!.mods.scale).toBe(1.75);
    if (first !== c.m.myId) expect(c.m.me!.team).toBe(HUNTER_TEAM);

    // the Colossus leaves the room: another rises at once
    const holder = r.here.find((x) => x.m.myId === first);
    if (holder && holder !== a) holder.s.leave();
    else if (!holder) a.m.session.removeBot(first);
    else a.s.leave();
    await r.run(8);
    const host = r.theHost;
    const second = data(host).colossus as number;
    expect(second).not.toBe(first);
    expect(host.m.sim.fighters.has(second)).toBe(true);
    for (const x of r.here) {
      expect(data(x).colossus).toBe(second);
      expect(x.m.sim.fighterList.filter((f) => f.team === COLOSSUS_TEAM).map((f) => f.id)).toEqual([second]);
      expect(x.m.sim.fighters.get(second)!.maxHp).toBe(300);
    }

    // now the host goes (if it has not already): the next one carries the match on
    if (a.s.status !== 'closed') {
      a.s.leave();
      await r.run(8);
    }
    const next = r.theHost;
    expect(next).not.toBe(a);
    expect(next.m.mode.id).toBe('colossus');
    expect(next.m.mode.phase).toBe('live');
    const third = data(next).colossus as number;
    const f3 = r.owner(third).m.sim.fighters.get(third)!;
    expect(f3.maxHp).toBe(300);
    expect(f3.mods.scale).toBe(1.75);
    if (f3.isBot) expect(f3.hp).toBe(300); // a bot Colossus handed over gets its health back
    for (const id of botIds(next)) expect(next.bots.goals.get(id)).toEqual({ kind: 'fight' });

    // and it can still be won
    const prey = next.m.sim.fighterList.find((f) => f.id !== third)!;
    r.kill(prey.id, third);
    await r.run(2);
    expect(next.m.mode.phase).toBe('ended');
    expect(next.awards[0].headline).toBe(`${f3.name} stands tallest`);
    await r.run(18);
    expectCleanRoam(r);
  });

  it('goes to sudden death when the clock runs out level', async () => {
    const r = new Room({ colossus: createColossus({ countdown: 0.5, seconds: 2, target: 9, suddenSeconds: 30 }) }, false);
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    await r.run(0.5);
    a.m.ask('mode', 'colossus');
    await r.run(3.5);
    expect(b.m.mode.phase).toBe('live');
    expect(data(b).sudden).toBe(true);
    expect(hud(b).objective).toMatch(/Sudden death/);
    const big = data(b).colossus as number;
    const other = big === a.m.myId ? b : a;
    r.kill(other.m.myId, big);
    await r.run(2);
    expect(b.m.mode.phase).toBe('ended');
    expect(b.awards[0].headline).toMatch(/stands tallest/);
    expect(b.awards[0].highlight).toBe('1 knock-out as the Colossus');

    // ahead when the clock runs out: that is the win; nobody breaks a tie in sudden death: it stays level
    const r2 = new Room({ colossus: createColossus({ countdown: 0.5, seconds: 3, target: 9 }) }, false);
    const a2 = await r2.host('Ada');
    const b2 = await r2.join('Bea');
    await r2.run(0.5);
    a2.m.ask('mode', 'colossus');
    await r2.run(1.2);
    const big2 = data(b2).colossus as number;
    const top = big2 === a2.m.myId ? a2 : b2;
    r2.kill(top === a2 ? b2.m.myId : a2.m.myId, big2);
    await r2.run(1);
    expect(b2.m.mode.phase).toBe('live');
    await r2.run(3.5);
    expect(b2.m.mode.phase).toBe('ended');
    expect(b2.awards[0].headline).toBe(`${top.name} stands tallest`);

    const r3 = new Room({ colossus: createColossus({ countdown: 0.5, seconds: 1, target: 9, suddenSeconds: 1.5 }) }, false);
    const a3 = await r3.host('Ada');
    const b3 = await r3.join('Bea');
    await r3.run(0.5);
    a3.m.ask('mode', 'colossus');
    await r3.run(5.5);
    expect(b3.m.mode.phase).toBe('ended');
    expect(b3.awards[0].headline).toBe('Ada and Bea stand level');
    expect(lastBanner(a3).tone).toBe('neutral');
    await r3.run(18);
    expectCleanRoam(r3);
  });
});

// ---------------------------------------------------------------------------
// Duel Ring
// ---------------------------------------------------------------------------

const quickDuel = (extra: Record<string, number> = {}): ModeDef =>
  createDuel({ countdown: 0.5, introSeconds: 0.5, gapSeconds: 0.5, roundSeconds: 5, waitSeconds: 4, ...extra });

describe('duel ring', () => {
  it('fights a best of three in the ring: a knock-out, a ring-out, and the winner holds it', async () => {
    const r = new Room({ duel: quickDuel() }, false);
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    await r.run(0.5);
    a.m.ask('mode', 'duel');
    await r.run(0.35);
    // before the first round everyone is brought to the ring's edge
    for (const c of [a, b]) {
      expect(c.m.mode.phase).toBe('starting');
      expect(data(c).ring).toEqual([RING.x, RING.y, RING.z, RING.r]);
      expect(from(c.m.me!, RING)).toBeGreaterThan(RING.r + 1.3);
      expect(from(c.m.me!, RING)).toBeLessThan(RING.r + 6);
      // twelve posts mark the line a duellist must not cross
      expect(c.m.props.size).toBe(12);
      for (const p of c.m.props.values()) {
        expect(p).toMatchObject({ look: 'marker', solid: false, glow: 0.35 });
        expect(Math.hypot(p.x - RING.x, p.z - RING.z)).toBeCloseTo(RING.r + 0.9);
      }
    }
    expect(hud(b).hint).toMatch(/Best of 3/);
    await r.until(() => data(b).stage === 'fight', 5, 'round 1');
    const ida = a.m.myId, idb = b.m.myId;
    for (const c of [a, b]) {
      expect(data(c).a).toBe(ida);
      expect(data(c).b).toBe(idb);
      expect(c.m.sim.fighters.get(ida)!.team).toBe(DUEL_TEAM_A);
      expect(c.m.sim.fighters.get(idb)!.team).toBe(DUEL_TEAM_B);
      expect(c.m.sim.rules.pvp).toBe(true);
      expect(c.m.sim.rules.respawnDelay).toBe(-1);
      expect(c.m.sim.rules.hpRegen).toBe(false);
    }
    // inside, apart, and able to act
    expect(from(a.m.me!, RING)).toBeLessThan(RING.r - 2);
    expect(from(b.m.me!, RING)).toBeLessThan(RING.r - 2);
    expect(Math.hypot(a.m.me!.body.pos.x - b.m.me!.body.pos.x, a.m.me!.body.pos.z - b.m.me!.body.pos.z)).toBeGreaterThan(8);
    await r.run(0.7);
    expect(a.m.me!.staggerUntil).toBeLessThan(a.m.now);
    for (const p of b.m.props.values()) expect(p.glow).toBe(0.9); // the posts burn brighter during a round
    const h = hud(a);
    expect(h.round).toBe('Round 1 of 3');
    expect(h.timer).toBeGreaterThan(3);
    expect(h.timer).toBeLessThanOrEqual(5);
    expect(h.scores).toMatchObject([{ label: 'Ada', value: '0', me: true }, { label: 'Bea', value: '0', me: false }]);
    expect(h.objective).toMatch(/Bea/);

    // round 1 by knock-out
    r.kill(idb, ida);
    await r.run(0.3);
    expect(data(b).stage).toBe('gap');
    expect(data(b).wins).toEqual([1, 0]);
    expect(a.banners.some((x) => x.title === 'Ada takes round 1' && x.tone === 'win' && x.subtitle === 'by knock-out')).toBe(true);
    expect(b.banners.some((x) => x.title === 'Ada takes round 1' && x.tone === 'loss')).toBe(true);
    expect(b.m.sim.rules.pvp).toBe(false);

    // round 2: Bea is back on her feet in the ring, then steps out of it
    await r.until(() => data(b).stage === 'fight' && data(b).round === 2, 5, 'round 2');
    expect(b.m.me!.alive).toBe(true);
    expect(b.m.me!.hp).toBe(b.m.me!.maxHp);
    expect(from(b.m.me!, RING)).toBeLessThan(RING.r);
    expect(hud(b).scores[0]).toMatchObject({ label: 'Ada', value: '1', lead: true });
    r.move(idb, RING.x + RING.r + 2.5, 0, RING.z);
    await r.run(0.4);
    expect(data(a).stage).toBe('gap');
    expect(data(a).wins).toEqual([2, 0]);
    expect(data(a).holder).toBe(ida);
    expect(String(data(a).note)).toMatch(/Ada wins the set 2–0/);

    // two players: one set and it is over
    await r.until(() => a.m.mode.phase === 'ended', 5, 'the end');
    await r.run(2);
    for (const c of [a, b]) {
      expect(c.awards.length).toBe(1);
      expect(c.awards[0].headline).toBe('Ada holds the Duel Ring');
      expect(c.awards[0].highlight).toBe('1 set won');
      expect(score(c, ida)).toBe(2);
      expect(hud(c).objective).toBe('Ada holds the Duel Ring.');
    }
    expect(a.banners.some((x) => x.title === 'Ada holds the Duel Ring' && x.tone === 'win')).toBe(true);
    await r.run(18);
    expectCleanRoam(r);
    expect(a.m.me!.staggerUntil).toBeLessThan(a.m.now);
  });

  it('keeps spectators harmless, unharmed and out; decides on health at time; rotates the challenger in', async () => {
    const r = new Room({ duel: quickDuel() }, false);
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    const c = await r.join('Cal');
    await r.run(0.5);
    a.m.ask('mode', 'duel');
    await r.until(() => data(c).stage === 'fight', 5, 'round 1');
    const ida = a.m.myId, idb = b.m.myId, idc = c.m.myId;
    expect(data(c).a).toBe(ida);
    expect(data(c).b).toBe(idb);

    // Cal watches from the edge: cannot act, cannot be hurt, cannot step in
    await r.run(0.5);
    const fc = c.m.me!;
    expect(fc.team).toBe(SPECTATOR_TEAM);
    expect(from(fc, RING)).toBeGreaterThan(RING.r + 1.3);
    expect(from(fc, RING)).toBeLessThan(RING.r + 6);
    expect(hud(c).objective).toMatch(/Ada against Bea/);
    expect(c.m.sim.hasStatus(fc, Status.Invulnerable)).toBe(true);
    a.m.sim.hit(a.m.me!, a.m.sim.fighters.get(idc)!, hitSpec(40, 'impact', 'neutral', { knock: 8 }));
    fc.intent.strike = true;
    await r.run(0.1);
    fc.intent.strike = false;
    await r.run(0.3);
    expect(fc.hp).toBe(fc.maxHp);
    expect(fc.action).toBeNull();
    expect(fc.staggerUntil).toBeGreaterThan(c.m.now);
    r.move(idc, RING.x + 1, 0, RING.z);
    await r.run(0.2);
    expect(from(fc, RING)).toBeGreaterThan(RING.r + 1.3);

    // nobody falls: at time the one with more health takes the round
    a.m.me!.hp = 40;
    await r.until(() => data(c).stage === 'gap', 6, 'time-up');
    expect(data(c).wins).toEqual([0, 1]);
    expect(String(data(c).note)).toMatch(/Bea takes round 1 on health/);
    expect(c.banners.some((x) => x.title === 'Bea takes round 1' && x.tone === 'neutral')).toBe(true);

    // Bea takes the set; she stays, Cal steps in, Ada joins the crowd (and is back on her feet)
    await r.until(() => data(c).stage === 'fight' && data(c).round === 2, 5, 'round 2');
    r.kill(ida, idb);
    await r.until(() => data(c).stage === 'fight' && data(c).set === 2, 6, 'set 2');
    for (const x of [a, b, c]) {
      expect(data(x).a).toBe(idb);
      expect(data(x).b).toBe(idc);
      expect(data(x).holder).toBe(idb);
      expect(data(x).played).toEqual([ida, idb]);
      expect(score(x, idb)).toBe(1);
    }
    await r.run(0.5);
    expect(hud(c).round).toBe('Set 2 · Round 1 of 3');
    expect(from(c.m.me!, RING)).toBeLessThan(RING.r);
    expect(c.m.me!.team).toBe(DUEL_TEAM_B);
    expect(c.m.me!.staggerUntil).toBeLessThan(c.m.now);
    expect(a.m.me!.alive).toBe(true);
    expect(a.m.me!.team).toBe(SPECTATOR_TEAM);
    expect(from(a.m.me!, RING)).toBeGreaterThan(RING.r + 1.3);
    expect(from(a.m.me!, RING)).toBeLessThan(RING.r + 6);

    // a duellist who leaves gives the set away; everyone has had a turn, so that is the match
    c.s.leave();
    await r.until(() => a.m.mode.phase === 'ended', 12, 'the end');
    await r.run(2);
    expect(String(data(a).note)).toMatch(/Bea wins the set by forfeit/);
    expect(a.awards[0].headline).toBe('Bea holds the Duel Ring');
    expect(a.awards[0].highlight).toBe('2 sets won');
    expect(score(a, idb)).toBe(3);
    expect(b.banners.some((x) => x.title === 'Bea holds the Duel Ring' && x.tone === 'win')).toBe(true);
    expect(a.banners.some((x) => x.title === 'Bea holds the Duel Ring' && x.tone === 'loss')).toBe(true);
    await r.run(18);
    expectCleanRoam(r);
  });

  it('gives a lone player a bot to fight, replays a dead heat, and gives up when nobody comes', async () => {
    const r = new Room({ duel: quickDuel() });
    const a = await r.host('Ada');
    await r.run(0.5);
    a.m.ask('mode', 'duel');
    await r.until(() => data(a).stage === 'fight', 6, 'round 1');
    const bot = botIds(a)[0];
    expect(botIds(a).length).toBe(1);
    expect(data(a).a).toBe(a.m.myId);
    expect(data(a).b).toBe(bot);
    const fb = a.m.sim.fighters.get(bot)!;
    expect(from(fb, RING)).toBeLessThan(RING.r - 2);
    await r.run(0.5);
    expect(a.bots.goals.get(bot)).toMatchObject({ kind: 'hold', pos: { x: RING.x, z: RING.z } });

    // both at full health when the time runs out: fought again, nothing scored
    await r.until(() => data(a).stage === 'gap', 6, 'time-up');
    expect(data(a).wins).toEqual([0, 0]);
    expect(String(data(a).note)).toMatch(/Dead heat/);
    await r.until(() => data(a).stage === 'fight', 5, 'the replay');
    expect(data(a).round).toBe(1);

    r.kill(bot, a.m.myId);
    await r.until(() => data(a).stage === 'fight' && data(a).round === 2, 5, 'round 2');
    r.kill(bot, a.m.myId);
    await r.until(() => a.m.mode.phase === 'ended', 5, 'the end');
    await r.run(2);
    expect(a.awards[0].headline).toBe('Ada holds the Duel Ring');
    await r.run(18);
    expectCleanRoam(r);

    // no bots and nobody else: the wait runs out
    const r2 = new Room({ duel: quickDuel() }, false);
    const a2 = await r2.host('Ada');
    await r2.run(0.5);
    a2.m.ask('mode', 'duel');
    await r2.run(1.5);
    expect(data(a2).stage).toBe('wait');
    expect(hud(a2).objective).toBe('Waiting for a challenger.');
    await r2.until(() => a2.m.mode.phase === 'ended', 6, 'giving up');
    await r2.run(2);
    expect(a2.awards[0].headline).toBe('No challenger came to the Duel Ring');
  });

  it('settles a second dead heat by the toss of a coin, and stops after the most sets allowed', async () => {
    // four who never lift a hand, and at most two sets
    const r = new Room({ duel: quickDuel({ roundSeconds: 1, maxSets: 2 }) }, false);
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    const c = await r.join('Cal');
    const d = await r.join('Dee');
    await r.run(0.5);
    a.m.ask('mode', 'duel');
    await r.until(() => a.m.mode.phase === 'ended', 60, 'the end');
    await r.run(2);
    // every set: one dead heat fought again, then coins
    expect(d.banners.filter((x) => x.title === 'Dead heat').length).toBe(2);
    const tossed = d.banners.filter((x) => x.subtitle === 'on the toss of a coin').length;
    expect(tossed).toBeGreaterThanOrEqual(2);
    expect(tossed).toBeLessThanOrEqual(4);
    expect(data(d).set).toBe(2);
    expect((data(d).played as number[]).length).toBe(3); // the fourth never got a turn: two sets is the limit
    const holder = data(d).holder as number;
    expect([a.m.myId, b.m.myId, c.m.myId]).toContain(holder);
    const name = [a, b, c, d].find((x) => x.m.myId === holder)!.name;
    for (const x of [a, b, c, d]) {
      expect(x.awards.length).toBe(1);
      expect(x.awards[0].headline).toBe(`${name} holds the Duel Ring`);
      expect(x.m.me!.hp).toBe(x.m.me!.maxHp);
    }
    await r.run(18);
    expectCleanRoam(r);
  });

  it('puts a late joiner at the edge and carries on when the host, a duellist, leaves', async () => {
    const r = new Room({ duel: quickDuel({ roundSeconds: 30 }) }, false);
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    const c = await r.join('Cal');
    await r.run(0.5);
    a.m.ask('mode', 'duel');
    await r.until(() => data(c).stage === 'fight', 5, 'round 1');
    const ida = a.m.myId, idb = b.m.myId, idc = c.m.myId;

    const d = await r.join('Dee');
    await r.run(1.5);
    const idd = d.m.myId;
    expect(d.m.mode.id).toBe('duel');
    expect(data(d).a).toBe(ida);
    expect(d.m.me!.team).toBe(SPECTATOR_TEAM);
    expect(from(d.m.me!, RING)).toBeGreaterThan(RING.r + 1.3);
    expect(from(d.m.me!, RING)).toBeLessThan(RING.r + 6);
    expect(d.m.props.size).toBe(12);

    // the host is one of the duellists: when it goes, the set is forfeit and the next one starts under the new host
    a.s.leave();
    await r.run(8);
    const host = r.theHost;
    expect(host).not.toBe(a);
    expect(host.m.mode.id).toBe('duel');
    await r.until(() => data(d).stage === 'fight' && data(d).set === 2, 12, 'set 2');
    for (const x of r.here) {
      expect(data(x).holder).toBe(idb);
      expect(data(x).a).toBe(idb);
      expect(data(x).b).toBe(idc);
      expect(score(x, idb)).toBe(1);
    }
    expect(String(data(d).note)).toBe('');
    expect(from(b.m.me!, RING)).toBeLessThan(RING.r);
    expect(from(c.m.me!, RING)).toBeLessThan(RING.r);

    // Cal beats Bea, then Dee has her turn against Cal, and then everyone has played
    r.kill(idb, idc);
    await r.until(() => data(d).stage === 'fight' && data(d).round === 2, 6, 'set 2 round 2');
    r.kill(idb, idc);
    await r.until(() => data(d).stage === 'fight' && data(d).set === 3, 8, 'set 3');
    expect(data(d).a).toBe(idc);
    expect(data(d).b).toBe(idd);
    expect(b.m.me!.alive).toBe(true);
    expect(b.m.me!.team).toBe(SPECTATOR_TEAM);
    r.kill(idc, idd);
    await r.until(() => data(d).stage === 'fight' && data(d).round === 2, 6, 'set 3 round 2');
    r.kill(idc, idd);
    await r.until(() => d.m.mode.phase === 'ended', 8, 'the end');
    await r.run(2);
    for (const x of r.here) {
      expect(x.awards.length).toBe(1);
      expect(x.awards[0].headline).toBe('Dee holds the Duel Ring');
      expect(score(x, idd)).toBe(2);
      expect(x.m.me!.alive).toBe(true);
    }
    await r.run(18);
    expectCleanRoam(r);
  });
});

// ---------------------------------------------------------------------------
// Ledgefall
// ---------------------------------------------------------------------------

const tileIds = (c: Client): number[] => [...c.m.props.keys()].sort((x, y) => x - y);

/**
 * Every client's platform is exactly what the shared fall times say it is at this moment of session time
 * (a tile due within three ticks of now may be either). False while a change of the tile list is still on
 * its way to someone.
 */
function sameTiles(r: Room): boolean {
  const tiles = data(r.theHost).tiles as number[];
  const ref = JSON.stringify(tiles);
  if (!r.here.every((c) => JSON.stringify(data(c).tiles) === ref)) return false;
  for (const c of r.here) {
    const now = c.m.now;
    for (let i = 0; i < tiles.length; i++) {
      const at = tiles[i];
      const has = c.m.props.has(TILE_PROP_BASE + i);
      if (at === 0 || at > now + 0.05) expect(has, `${c.name} tile ${i} standing`).toBe(true);
      else if (at < now - 0.05) expect(has, `${c.name} tile ${i} fallen`).toBe(false);
    }
  }
  return true;
}
const onLedge = (f: Fighter): boolean => from(f, LEDGE) < 11.5 && Math.abs(f.body.pos.y - LEDGE.y) < 0.4;

describe('ledgefall', () => {
  it('builds the platform for everyone and crumbles it identically, from the outside in', async () => {
    const r = new Room({ ledgefall: createLedgefall({ countdown: 0.5, crumbleAfter: 1.5, crumbleEvery: 0.4, warnSeconds: 0.6, target: 9 }) }, false);
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    const c = await r.join('Cal');
    const all = [a, b, c];
    await r.run(0.5);
    a.m.ask('mode', 'ledgefall');
    await r.run(0.4);
    for (const x of all) {
      expect(x.m.mode.phase).toBe('starting');
      expect(x.m.props.size).toBe(37);
      for (const p of x.m.props.values()) {
        expect(p.look).toBe('tile');
        expect(p.solid).toBe(true);
        expect(p.shape).toBe('cyl');
        expect(p.y + p.sy).toBeCloseTo(LEDGE.y);
        expect(Math.hypot(p.x - LEDGE.x, p.z - LEDGE.z)).toBeLessThan(10);
      }
      expect(onLedge(x.m.me!)).toBe(true);
      expect(x.m.sim.rules.damageMode).toBe('knockback');
      expect(x.m.sim.rules.koBelowY).toBe(LEDGE.y - 5);
      expect(x.m.sim.rules.pvp).toBe(false);
      expect(data(x).centre).toEqual([LEDGE.x, LEDGE.y, LEDGE.z]);
      expect(data(x).tiles.length).toBe(37);
    }
    expect(data(a).radius).toBeGreaterThan(10);
    expect(data(a).radius).toBeLessThan(12);
    expect(hud(c).hint).toMatch(/crumble/);
    await r.run(0.4);
    expect(c.m.mode.phase).toBe('live');
    expect(c.m.sim.rules.koBelowY).toBe(LEDGE.y - 5);
    expect(c.m.sim.rules.pvp).toBe(true);
    expect(hud(c).round).toBe('First to 9');

    // keep the three in the middle so nobody goes down with a tile
    const gather = (): void => {
      r.move(a.m.myId, LEDGE.x, LEDGE.y + 0.1, LEDGE.z);
      r.move(b.m.myId, LEDGE.x + 0.9, LEDGE.y + 0.1, LEDGE.z);
      r.move(c.m.myId, LEDGE.x - 0.9, LEDGE.y + 0.1, LEDGE.z);
    };
    gather();

    // a tile shakes before it goes…
    await r.until(() => [...c.m.props.values()].some((p) => p.wear > 0), 4, 'the first warning');
    expect(c.m.props.size).toBe(37);
    const shaking = [...c.m.props.values()].filter((p) => p.wear > 0).map((p) => p.id);
    expect(shaking.length).toBe(1);
    expect(data(c).tiles[shaking[0] - TILE_PROP_BASE]).toBeGreaterThan(c.m.now);
    await r.until(() => c.m.props.size === 36, 2, 'the first fall');
    expect(c.m.props.has(shaking[0])).toBe(false);

    // …and from then on, tick by tick, every client drops the same tile at the same session time: outer ring first
    const due = new Map<number, number>();
    const fell = all.map(() => new Map<number, number>());
    let checks = 0, ticks = 0;
    for (; ticks < 1200 && a.m.props.size > 10; ticks++) {
      await r.run(DT);
      (data(a).tiles as number[]).forEach((at, i) => { if (at > 0) due.set(i, at); });
      all.forEach((x, k) => {
        for (let i = 0; i < 37; i++) if (!x.m.props.has(TILE_PROP_BASE + i) && !fell[k].has(i)) fell[k].set(i, x.m.now);
        expect(x.m.props.has(TILE_PROP_BASE)).toBe(true); // the middle one never falls
        // nothing but the 18 outermost goes while any of them still stands
        if (x.m.props.size > 19) for (let i = 0; i < 19; i++) expect(x.m.props.has(TILE_PROP_BASE + i)).toBe(true);
      });
      if (sameTiles(r)) checks++;
    }
    expect(a.m.props.size).toBeLessThanOrEqual(10);
    expect(checks).toBeGreaterThan(ticks * 0.6);
    expect(fell[0].size).toBeGreaterThanOrEqual(27);
    for (const [i, t] of fell[0]) {
      // the host's own copy goes at the appointed time, and so does everyone else's
      expect(Math.abs(t - due.get(i)!), `tile ${i} on the host`).toBeLessThan(0.04);
      for (let k = 1; k < all.length; k++) {
        expect(fell[k].has(i), `tile ${i} on ${all[k].name}`).toBe(true);
        expect(Math.abs(fell[k].get(i)! - due.get(i)!), `tile ${i} on ${all[k].name}`).toBeLessThan(0.04);
      }
    }
    await r.run(0.5);
    expect(tileIds(b)).toEqual(tileIds(a));
    expect(tileIds(c)).toEqual(tileIds(a));
    for (const x of all) {
      expect(x.m.me!.alive).toBe(true);
      expect(onLedge(x.m.me!)).toBe(true);
    }
    expect(a.m.scores.size === 0 || [...a.m.scores.values()].every((s) => s.score === 0)).toBe(true);
  });

  it('scores a fall for the last attacker, respawns on a standing tile and is won at the target', async () => {
    const r = new Room({ ledgefall: createLedgefall({ countdown: 0.5, crumbleAfter: 500, target: 2 }) }, false);
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    await r.run(0.5);
    a.m.ask('mode', 'ledgefall');
    await r.run(1.4);
    expect(b.m.mode.phase).toBe('live');
    const ida = a.m.myId, idb = b.m.myId;
    const fa = a.m.me!, fb = b.m.me!;

    // real blows: no health is lost, strain builds
    r.move(ida, LEDGE.x, LEDGE.y + 0.1, LEDGE.z);
    r.move(idb, LEDGE.x, LEDGE.y + 0.1, LEDGE.z - 2);
    fa.intent.move.yaw = 0; fa.body.yaw = 0;
    await r.run(2.2); // respawn protection wears off
    for (let i = 0; i < 3; i++) {
      fa.intent.strike = true; await r.run(0.05); fa.intent.strike = false; await r.run(0.45);
    }
    expect(fb.hp).toBe(fb.maxHp);
    expect(fb.strain).toBeGreaterThan(0);
    expect(fb.lastAttacker).toBe(ida);

    // off the edge: out below the platform, and the point goes to whoever hit last
    r.move(idb, LEDGE.x + 16, LEDGE.y + 0.5, LEDGE.z, false);
    await r.until(() => !fb.alive, 3, 'the fall');
    expect(fb.body.pos.y).toBeLessThan(LEDGE.y - 4.5);
    expect(fb.body.pos.y).toBeGreaterThan(LEDGE.y - 9);
    await r.run(0.5);
    for (const c of [a, b]) {
      expect(score(c, ida)).toBe(1);
      expect(c.m.scores.get(idb)?.deaths).toBe(1);
    }
    expect(b.toasts.some((t) => t === 'Ada sent Bea over the edge')).toBe(true);
    expect(hud(b).scores[0]).toMatchObject({ label: 'Ada', value: '1', lead: true });

    // back on a tile two seconds later, with a clean slate
    await r.run(2.2);
    expect(fb.alive).toBe(true);
    expect(onLedge(fb)).toBe(true);
    expect(fb.strain).toBe(0);

    // a fall nobody caused scores nothing
    r.move(ida, LEDGE.x - 16, LEDGE.y + 0.5, LEDGE.z, false);
    await r.until(() => !fa.alive, 3, 'the slip');
    await r.run(0.5);
    expect(score(b, idb)).toBe(0);
    expect(score(b, ida)).toBe(1);
    await r.run(2.2);
    expect(onLedge(fa)).toBe(true);

    // the second ring-out wins it
    r.tag(idb, ida);
    r.move(idb, LEDGE.x, LEDGE.y + 0.5, LEDGE.z + 16, false);
    await r.until(() => b.m.mode.phase === 'ended', 4, 'the end');
    await r.run(2);
    for (const c of [a, b]) {
      expect(c.awards[0].headline).toBe('Ada rules the ledge');
      expect(c.awards[0].highlight).toBe('2 ring-outs');
      expect(c.m.sim.rules.koBelowY).toBe(LEDGE.y - 5); // a slip during the ceremony still ends on a tile
    }
    expect(a.banners.some((x) => x.title === 'Ada rules the ledge' && x.tone === 'win')).toBe(true);
    await r.run(3);
    expect(onLedge(fb)).toBe(true);

    // free roam again: the platform is gone and everyone is back at the hub
    await r.run(15);
    expectCleanRoam(r);
    for (const c of [a, b]) {
      expect(from(c.m.me!, HUB)).toBeLessThan(12);
      expect(Math.abs(c.m.me!.body.pos.y)).toBeLessThan(0.5);
    }
  });

  it('goes to whoever has most ring-outs when the time runs out, and is shared when level', async () => {
    const r = new Room({ ledgefall: createLedgefall({ countdown: 0.5, crumbleAfter: 500, target: 9, seconds: 4 }) }, false);
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    await r.run(0.5);
    a.m.ask('mode', 'ledgefall');
    await r.run(1.2);
    expect(hud(b).timer).toBeGreaterThan(3);
    r.tag(a.m.myId, b.m.myId);
    r.move(a.m.myId, LEDGE.x + 16, LEDGE.y + 0.5, LEDGE.z, false);
    await r.until(() => score(a, b.m.myId) === 1, 3, 'the ring-out');
    await r.until(() => a.m.mode.phase === 'ended', 5, 'time-up');
    await r.run(2);
    expect(a.awards[0].headline).toBe('Bea rules the ledge');
    expect(a.awards[0].highlight).toBe('1 ring-out');
    expect(b.banners.some((x) => x.title === 'Bea rules the ledge' && x.tone === 'win')).toBe(true);

    const r2 = new Room({ ledgefall: createLedgefall({ countdown: 0.5, crumbleAfter: 500, target: 9, seconds: 2 }) }, false);
    const a2 = await r2.host('Ada');
    const b2 = await r2.join('Bea');
    await r2.run(0.5);
    a2.m.ask('mode', 'ledgefall');
    await r2.until(() => b2.m.mode.phase === 'ended', 6, 'time-up');
    await r2.run(2);
    expect(b2.awards[0].headline).toBe('Ada and Bea share the ledge');
    expect(lastBanner(b2).tone).toBe('neutral');
    expect(hud(b2).objective).toBe('The ledge is shared.');
    await r2.run(18);
    expectCleanRoam(r2);
  });

  it('re-forms when someone scores on a half-gone platform, shows a late joiner the right tiles, survives a new host', async () => {
    const r = new Room({ ledgefall: createLedgefall({ countdown: 0.5, crumbleAfter: 0.5, crumbleEvery: 0.4, warnSeconds: 0.3, target: 9 }) }, false);
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    await r.run(0.5);
    a.m.ask('mode', 'ledgefall');
    await r.run(1.2);
    const centre = (c: Client, dx: number): void => r.move(c.m.myId, LEDGE.x + dx, LEDGE.y + 0.1, LEDGE.z);
    centre(a, 0); centre(b, 0.9);
    await r.until(() => a.m.props.size <= 30, 6, 'some tiles gone');

    // someone arrives late: the same platform, and a tile under their feet
    const c = await r.join('Cal');
    await r.run(1);
    await r.until(() => sameTiles(r), 1, 'the same tiles for the late joiner');
    expect(tileIds(c).length).toBeLessThanOrEqual(30);
    expect(tileIds(c).length).toBe(tileIds(a).length);
    expect(c.m.me!.alive).toBe(true);
    expect(Math.abs(c.m.me!.body.pos.y - LEDGE.y)).toBeLessThan(0.4);
    expect(from(c.m.me!, LEDGE)).toBeLessThan(11.5);
    centre(c, -0.9);

    // more than half gone, then a ring-out: the whole platform comes back for everyone
    await r.until(() => a.m.props.size < 18, 14, 'half gone');
    expect(data(c).resets).toBe(0);
    r.tag(c.m.myId, a.m.myId);
    r.move(c.m.myId, LEDGE.x + 18, LEDGE.y + 0.5, LEDGE.z, false);
    await r.until(() => score(b, a.m.myId) === 1, 4, 'the ring-out');
    await r.run(0.3);
    for (const x of [a, b, c]) {
      expect(x.m.props.size).toBeGreaterThanOrEqual(36);
      expect(data(x).resets).toBe(1);
      expect(x.toasts).toContain('The ledge re-forms');
    }
    await r.until(() => sameTiles(r), 1, 'the same tiles after re-forming');
    await r.run(2.5);
    centre(c, -0.9);

    // the host leaves: the tiles keep falling under the new one, the same for those who remain
    a.s.leave();
    await r.run(8);
    const host = r.theHost;
    expect(host.m.mode.id).toBe('ledgefall');
    expect(host.m.mode.phase).toBe('live');
    centre(b, 0.9); centre(c, -0.9);
    const before = b.m.props.size;
    expect(before).toBeLessThan(36);
    expect(before).toBeGreaterThan(8);
    await r.until(() => b.m.props.size <= before - 3, 10, 'crumbling under the new host');
    await r.until(() => sameTiles(r), 1, 'the same tiles under the new host');
    expect(c.m.props.size).toBe(b.m.props.size);
    expect(b.m.sim.rules.koBelowY).toBe(LEDGE.y - 5);

    // and falls still score
    r.tag(c.m.myId, b.m.myId);
    r.move(c.m.myId, LEDGE.x, LEDGE.y + 0.5, LEDGE.z - 18, false);
    await r.until(() => score(c, b.m.myId) === 1, 4, 'a ring-out under the new host');
    await r.run(2.3);
    expect(c.m.me!.alive).toBe(true);
    expect(c.m.props.has([...c.m.props.keys()].find((id) => {
      const p = c.m.props.get(id)!;
      return Math.hypot(p.x - c.m.me!.body.pos.x, p.z - c.m.me!.body.pos.z) < 1.9;
    }) ?? -1)).toBe(true);

    // someone else goes too: the last two play on
    b.s.leave();
    await r.run(8);
    expect(c.s.isHost).toBe(true);
    expect(c.m.mode.phase).toBe('live');
    c.m.ask('stop');
    await r.run(1);
    expectCleanRoam(r);
    expect(from(c.m.me!, HUB)).toBeLessThan(12);
  });
});

// ---------------------------------------------------------------------------
// Last Lantern
// ---------------------------------------------------------------------------

const quickLantern = (extra: Record<string, number> = {}): ModeDef =>
  createLantern({ countdown: 0.5, firstPrep: 0.5, prepSeconds: 0.5, spawnEvery: 0.2, horde: 0.2, ...extra });

/** Run until wave `n` is being fought and all of its echoes have arrived. */
async function waveOut(r: Room, c: Client, n: number): Promise<Fighter[]> {
  await r.until(() => data(c).stage === 'wave' && data(c).wave === n, 8, `wave ${n}`);
  await r.until(() => (data(c).queue as number[]).every((q) => q === 0) && creatures(c).length > 0 && creatures(c).length === data(c).left, 8, `the echoes of wave ${n}`);
  return creatures(r.theHost);
}

describe('last lantern', () => {
  it('defines four complete, hidden creature kits that can fight', async () => {
    expect(CREATURE_KINDS.map((k) => k.def.id)).toEqual(['creature.ashmote', 'creature.brinecough', 'creature.slagback', 'creature.unrung']);
    const hp = CREATURE_KINDS.map((k) => k.def.maxHp);
    expect(hp[0]).toBeLessThan(hp[1]);
    expect(hp[1]).toBeLessThan(hp[2]);
    expect(hp[2]).toBeLessThan(hp[3]);
    expect(hp[0]).toBeLessThanOrEqual(40);
    for (const k of CREATURE_KINDS) {
      const d = k.def;
      expect(d.hidden).toBe(true);
      expect(d.name.length).toBeGreaterThan(3);
      expect(d.bio.length).toBeGreaterThan(40);
      expect(d.guard.name).toBeTruthy();
      let usable = 0;
      for (const slot of SLOTS) {
        if (slot === 'guard') continue;
        const ab = d.abilities[slot];
        expect(ab, `${d.id}.${slot}`).toBeDefined();
        expect(ab.slot).toBe(slot);
        expect(ab.id.startsWith(d.id)).toBe(true);
        if (ab.icon === 'null') continue;
        usable++;
        expect(ab.text.length, ab.id).toBeGreaterThan(20);
        expect(ab.ai, ab.id).toBeDefined();
        expect(ab.ai!.range[1]).toBeGreaterThan(ab.ai!.range[0]);
      }
      expect(d.abilities.strike.icon).not.toBe('null');
      expect(usable).toBeGreaterThanOrEqual(2);
    }

    // put one of each in a room and make them use what they have on a player
    const r = new Room({}, false);
    const a = await r.host('Ada');
    await r.run(0.3);
    const me = a.m.me!;
    r.move(me.id, 0, 0, 100);
    const press = async (f: Fighter, slot: 'strike' | 'signature' | 'tech1' | 'mobility' | 'ultimate', hold: number, rest: number): Promise<void> => {
      f.intent[slot] = true; await r.run(hold); f.intent[slot] = false; await r.run(rest);
    };
    const stand = (f: Fighter, d: number): void => {
      a.m.sim.teleport(f, v3(0, 0, 100 + d), true);
      f.intent.move.yaw = 0; f.body.yaw = 0; f.intent.move.pitch = 0; f.body.pitch = 0;
    };
    const bring = async (kind: number, d: number): Promise<Fighter> => {
      const def = CREATURE_KINDS[kind].def;
      const id = a.m.session.addBot({ name: def.name, fighter: def.id, team: CREATURE_TEAM });
      const f = a.m.sim.fighters.get(id)!;
      expect(f.def).toBe(def);
      expect(f.maxHp).toBe(def.maxHp);
      stand(f, d);
      me.hp = me.maxHp;
      await r.run(0.3);
      return f;
    };
    const gone = async (f: Fighter): Promise<void> => { a.m.session.removeBot(f.id); a.m.sim.clearEntities(); await r.run(0.2); };

    // Ashmote: nips, and scatters five metres
    let f = await bring(0, 1.6);
    await press(f, 'strike', 0.05, 0.6);
    await press(f, 'strike', 0.05, 0.7);
    expect(me.hp).toBe(me.maxHp - 10);
    const z0 = f.body.pos.z;
    await press(f, 'mobility', 0.05, 0.8);
    expect(z0 - f.body.pos.z).toBeGreaterThan(3);
    await gone(f);

    // Brinecough: spits from range and soaks, lays a salt pan
    f = await bring(1, 9);
    f.intent.move.pitch = 0.05; f.body.pitch = 0.05;
    await press(f, 'strike', 0.05, 1.2);
    expect(me.hp).toBe(me.maxHp - 8);
    expect(a.m.sim.hasStatus(me, Status.Soaked)).toBe(true);
    await press(f, 'tech1', 0.05, 2);
    expect(a.m.sim.zoneList.some((z) => z.arch === 'creature.brinecough.pan')).toBe(true);
    await gone(f);

    // Slagback: fists, a charged hammer, a shoulder barge
    f = await bring(2, 2.2);
    await press(f, 'strike', 0.05, 0.8);
    expect(me.hp).toBe(me.maxHp - 12);
    me.hp = me.maxHp;
    r.move(me.id, 0, 0, 100);
    stand(f, 2.2);
    await press(f, 'strike', 1.3, 0.9); // held: the heavy
    expect(me.maxHp - me.hp).toBeGreaterThanOrEqual(26);
    r.move(me.id, 0, 0, 100);
    stand(f, 6);
    me.hp = me.maxHp;
    await press(f, 'signature', 0.05, 1.5);
    expect(me.hp).toBe(me.maxHp - 16);
    await gone(f);

    // The Unrung: sweep, static ring, slag spit, and the ultimate once its meter is full
    r.move(me.id, 0, 0, 100);
    f = await bring(3, 3);
    await press(f, 'strike', 0.05, 0.9);
    expect(me.hp).toBe(me.maxHp - 15);
    me.hp = me.maxHp;
    r.move(me.id, 0, 0, 100);
    stand(f, 3);
    await press(f, 'signature', 0.05, 1.6);
    expect(me.hp).toBeLessThan(me.maxHp);
    await press(f, 'tech1', 0.05, 0.9);
    expect(f.slots.tech1.readyAt).toBeGreaterThan(a.m.now);
    await r.run(2.5);
    me.hp = me.maxHp;
    r.move(me.id, 0, 0, 100);
    stand(f, 3);
    await press(f, 'ultimate', 0.05, 0.5);
    expect(f.action).toBeNull(); // no meter, no ultimate
    f.ult = 100;
    await press(f, 'ultimate', 0.05, 2.4);
    expect(me.maxHp - me.hp).toBeGreaterThan(20);
    expect(f.ult).toBeLessThan(50);
    await gone(f);

    // too heavy to throw far: the same shove moves the bell much less than it moves a Slagback
    const shoved = async (kind: number): Promise<number> => {
      r.move(me.id, 0, 0, 100);
      const g = await bring(kind, -4);
      await r.run(2.2); // arrival protection wears off
      const z0 = g.body.pos.z;
      a.m.sim.hit(me, g, hitSpec(1, 'impact', 'neutral', { knock: 14 }), { dir: v3(0, 0, -1) });
      await r.run(1.2);
      const moved = Math.abs(g.body.pos.z - z0);
      await gone(g);
      return moved;
    };
    const brute = await shoved(2);
    const bell = await shoved(3);
    expect(brute).toBeGreaterThan(1.5);
    expect(bell).toBeGreaterThan(0.1);
    expect(bell).toBeLessThan(brute * 0.6);
  });

  it('runs ten waves with a great echo at five and ten, and the lantern burns till morning', async () => {
    const r = new Room({ lantern: quickLantern() });
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    await r.run(0.5);
    a.m.ask('mode', 'lantern');
    await r.run(0.4);
    for (const c of [a, b]) {
      expect(c.m.mode.phase).toBe('starting');
      expect(data(c).lantern).toEqual([HUB.x, HUB.y, HUB.z]);
      expect(data(c).max).toBe(1300);
      expect(data(c).hp).toBe(1300);
      expect(c.m.props.get(1)).toMatchObject({ look: 'lantern', solid: true, glow: 1, wear: 0 });
      expect(c.m.props.get(2)).toMatchObject({ look: 'marker', solid: false });
      expect(from(c.m.me!, HUB)).toBeLessThan(8);
      expect(from(c.m.me!, HUB)).toBeGreaterThan(2);
      expect(c.m.me!.team).toBe(DEFENDER_TEAM);
      const h = hud(c);
      expect(h.name).toBe('Last Lantern');
      expect(h.round).toBe('10 waves');
      expect(h.scores[0]).toMatchObject({ label: 'Lantern', value: '100%' });
      expect(h.hint).toMatch(/dim the lantern/);
    }
    expect(botIds(a).length).toBe(0); // two people: no ally bot

    let sent = 0;
    for (let w = 1; w <= 10; w++) {
      const list = await waveOut(r, b, w);
      const boss = w === 5 || w === 10;
      expect(data(b).boss).toBe(boss);
      expect(hud(b).round).toBe(`Wave ${w} of 10`);
      expect(hud(b).scores[1]).toMatchObject({ label: 'Echoes', value: String(list.length) });
      expect(hud(b).objective).toMatch(boss ? /Unrung/ : /echoes away/);
      expect(b.banners.some((x) => x.title.startsWith(`Wave ${w}`))).toBe(true);
      expect(list.some((f) => f.def === UNRUNG)).toBe(boss);
      for (const f of list) {
        // host-run bots on the echoes' side, arriving at the edge of the night with a goal
        expect(f.local).toBe(true);
        expect(f.isBot).toBe(true);
        expect(f.def.hidden).toBe(true);
        expect(a.bots.has(f.id)).toBe(true);
        expect(b.m.sim.fighters.get(f.id)!.team).toBe(CREATURE_TEAM);
        expect(b.m.sim.isEnemy(b.m.me!, b.m.sim.fighters.get(f.id)!)).toBe(true);
        expect(from(f, HUB)).toBeGreaterThan(20);
        expect(from(f, HUB)).toBeLessThan(34);
        const goal = a.bots.goals.get(f.id)!;
        expect(['hold', 'defend', 'fight']).toContain(goal.kind);
        if (goal.kind !== 'fight') expect(goal).toMatchObject({ pos: { x: HUB.x, z: HUB.z } });
        expect(a.bots.skills.get(f.id)).toBeGreaterThan(0.2);
      }
      if (w === 1) expect(list.map((f) => f.def.id)).toEqual(['creature.ashmote']);
      if (boss) {
        const big = list.find((f) => f.def === UNRUNG)!;
        const want = w === 10 ? Math.round(900 * 1.3 * 1.4) : Math.round(900 * 1.3);
        expect(data(b).bossHp).toBe(want);
        expect(big.maxHp).toBe(want);
        expect(big.hp).toBe(want);
        expect(b.m.sim.fighters.get(big.id)!.maxHp).toBe(want);
      }
      // far from the lantern they do it no harm
      await r.run(0.3);
      expect(data(b).hp).toBe(1300);
      for (const f of list) { r.kill(f.id, sent % 2 === 0 ? a.m.myId : b.m.myId); sent++; }
      await r.run(0.4);
      expect(score(b, a.m.myId) + score(b, b.m.myId)).toBe(sent);
      if (w < 10) {
        await r.until(() => data(b).stage === 'prep', 5, `wave ${w} cleared`);
        expect(creatures(b).length).toBe(0);
        expect(b.banners.some((x) => x.title === `Wave ${w} cleared` && x.tone === 'win')).toBe(true);
        expect(hud(b).timer).not.toBeNull();
      }
    }
    expect(sent).toBeGreaterThan(25);

    await r.until(() => b.m.mode.phase === 'ended', 5, 'morning');
    await r.run(2);
    for (const c of [a, b]) {
      expect(data(c).stage).toBe('won');
      expect(c.awards.length).toBe(1);
      expect(c.awards[0].headline).toBe('The lantern burns till morning');
      expect(c.awards[0].highlight).toBe(`${sent} echoes sent back`);
      expect(c.awards[0].standings.map((s) => s.name).sort()).toEqual(['Ada', 'Bea']);
      expect(c.banners.some((x) => x.title === 'The lantern burns till morning' && x.tone === 'win')).toBe(true);
      expect(hud(c).objective).toBe('The lantern burns till morning.');
      // the echoes are gone from the room, and from the scores
      expect(creatures(c).length).toBe(0);
      expect([...c.s.players.values()].every((p) => !p.fighter.startsWith('creature.'))).toBe(true);
      expect([...c.m.scores.keys()].sort()).toEqual([a.m.myId, b.m.myId].sort());
    }
    await r.run(18);
    expectCleanRoam(r);
  });

  it('keeps the fallen down until the wave is cleared, and is lost when everyone is down at once', async () => {
    const r = new Room({ lantern: quickLantern() });
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    await r.run(0.5);
    a.m.ask('mode', 'lantern');
    let list = await waveOut(r, b, 1);
    r.kill(b.m.myId, list[0].id);
    await r.run(4);
    expect(b.m.me!.alive).toBe(false);
    expect(a.m.mode.phase).toBe('live');
    expect(hud(b).objective).toMatch(/You are down/);
    expect(a.toasts).toContain('Bea is down');
    expect(score(a, list[0].id)).toBe(0);

    // the wave is cleared: Bea is back by the lantern
    for (const f of list) r.kill(f.id, a.m.myId);
    await r.until(() => data(b).stage === 'prep' || data(b).wave === 2, 5, 'wave 1 cleared');
    await r.run(0.4);
    expect(b.m.me!.alive).toBe(true);
    expect(from(b.m.me!, HUB)).toBeLessThan(8);
    expect(b.m.me!.hp).toBe(b.m.me!.maxHp);

    // both down at once: the night is lost, and the echoes go
    list = await waveOut(r, b, 2);
    expect(list.length).toBe(2);
    r.kill(a.m.myId, list[0].id);
    r.kill(b.m.myId, list[1].id);
    await r.until(() => b.m.mode.phase === 'ended', 3, 'the loss');
    await r.run(2);
    for (const c of [a, b]) {
      expect(data(c).stage).toBe('lost');
      expect(c.awards[0].headline).toBe('The defenders fell on wave 2');
      expect(c.awards[0].highlight).toBe('1 echo sent back');
      expect(lastBanner(c)).toMatchObject({ title: 'The defenders fell on wave 2', tone: 'loss' });
      expect(hud(c).objective).toBe('The defenders have fallen.');
      expect(creatures(c).length).toBe(0);
      expect([...c.s.players.values()].every((p) => !p.fighter.startsWith('creature.'))).toBe(true);
      expect(c.m.me!.alive).toBe(true);
    }
    await r.run(18);
    expectCleanRoam(r);
  });

  it('loses the lantern to echoes that stand near it', async () => {
    const r = new Room({ lantern: quickLantern({ dimming: 300 }) });
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    await r.run(0.5);
    a.m.ask('mode', 'lantern');
    const list = await waveOut(r, b, 1);
    await r.run(0.5);
    expect(data(b).hp).toBe(1300);

    // one ashmote reaches the light
    a.m.sim.teleport(list[0], v3(HUB.x + 2.5, 0, HUB.z), true);
    await r.run(0.8);
    const hp = data(b).hp as number;
    expect(hp).toBeLessThan(1300);
    expect(hp).toBeGreaterThan(0);
    expect(b.m.props.get(1)!.glow).toBeLessThan(1);
    expect(b.m.props.get(1)!.wear).toBeGreaterThan(0);
    expect(hud(b).scores[0].value).not.toBe('100%');
    await r.until(() => b.m.mode.phase === 'ended', 6, 'the dark');
    await r.run(2);
    expect(b.toasts).toContain('The lantern is down to half its light');
    expect(b.toasts).toContain('The lantern is guttering');
    for (const c of [a, b]) {
      expect(data(c).stage).toBe('lost');
      expect(data(c).hp).toBe(0);
      expect(c.m.props.get(1)!.glow).toBe(0);
      expect(c.awards[0].headline).toBe('The lantern went dark on wave 1');
      expect(lastBanner(c).tone).toBe('loss');
      expect(hud(c).objective).toBe('The lantern has gone dark.');
      expect(creatures(c).length).toBe(0);
      expect([...c.s.players.values()].every((p) => !p.fighter.startsWith('creature.'))).toBe(true);
    }
    await r.run(18);
    expectCleanRoam(r);
  });

  it('brings in echoes that lose their way, so a wave can always be finished', async () => {
    const r = new Room({ lantern: quickLantern() });
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    await r.run(0.5);
    a.m.ask('mode', 'lantern');
    const list = await waveOut(r, b, 1);
    expect(list.length).toBe(1);
    const f = list[0];
    // led off into the hills
    a.m.sim.teleport(f, v3(-150, 0, 120), true);
    a.bots.goals.set(f.id, { kind: 'fight' });
    await r.run(10);
    expect(from(f, HUB)).toBeGreaterThan(100);
    // …it steps out of the dark near the lantern again, bound for it
    await r.until(() => from(f, HUB) < 14, 8, 'the echo coming back');
    expect(from(f, HUB)).toBeGreaterThan(11);
    expect(a.bots.goals.get(f.id)).toMatchObject({ kind: 'hold', pos: { x: HUB.x, z: HUB.z } });
    await r.run(0.5);
    expect(from(b.m.sim.fighters.get(f.id)!, HUB)).toBeLessThan(16); // and everyone sees it there
    expect(data(b).hp).toBe(1300);
    // still not there (these stub bots never walk): the next time it is set down beside the lantern and dims it
    await r.until(() => from(f, HUB) < 4, 18, 'the echo beside the lantern');
    await r.run(1.5);
    expect(data(b).hp).toBeLessThan(1300);
    // one that is being fought is left where it is
    const hp = data(b).hp as number;
    r.kill(f.id, b.m.myId);
    await r.until(() => data(b).stage === 'wave' && data(b).wave === 2 && creatures(a).length === 2, 8, 'wave 2');
    const g = creatures(a)[0];
    for (let i = 0; i < 20; i++) {
      g.lastAttacker = b.m.myId; g.lastAttackerAt = a.m.sim.time;
      await r.run(1);
    }
    expect(from(g, HUB)).toBeGreaterThan(20);
    expect(from(creatures(a)[1], HUB)).toBeLessThan(14);
    expect(data(b).hp).toBeGreaterThanOrEqual(hp);
  });

  it('takes a join, a change of host and a leave mid-wave, and gives a lone defender an ally', async () => {
    const r = new Room({ lantern: quickLantern({ horde: 0.5 }) });
    const a = await r.host('Ada');
    const b = await r.join('Bea');
    await r.run(0.5);
    a.m.ask('mode', 'lantern');
    const list = await waveOut(r, b, 1);
    expect(list.length).toBe(3);
    r.kill(list[0].id, b.m.myId);
    await r.run(1.6);
    expect(creatures(b).length).toBe(2);
    expect(data(b).left).toBe(2);

    // a third defender arrives mid-wave
    const c = await r.join('Cal');
    await r.run(1.5);
    expect(c.m.mode.id).toBe('lantern');
    expect(c.m.me!.team).toBe(DEFENDER_TEAM);
    expect(c.m.props.get(1)?.look).toBe('lantern');
    expect(creatures(c).length).toBe(2);
    expect(score(c, b.m.myId)).toBe(1);
    expect(hud(c).round).toBe('Wave 1 of 10');

    // the host leaves mid-wave: the echoes stay in the room and the new host runs them
    a.s.leave();
    await r.run(8);
    const host = r.theHost;
    expect(host).not.toBe(a);
    expect(host.m.mode.id).toBe('lantern');
    expect(data(host).stage).toBe('wave');
    expect(data(host).wave).toBe(1);
    const mine = creatures(host);
    expect(mine.length).toBe(2);
    for (const f of mine) {
      expect(f.local).toBe(true);
      expect(host.bots.has(f.id)).toBe(true);
      expect(host.bots.goals.get(f.id)).toBeDefined();
      expect(from(f, HUB)).toBeGreaterThan(20);
    }
    await r.run(0.6);
    expect(data(host).left).toBe(2);
    expect(data(host).hp).toBe(1300);

    // the new host's wave can be cleared and the next one comes
    for (const f of mine) r.kill(f.id, host.m.myId);
    const next = await waveOut(r, host, 2);
    expect(next.length).toBeGreaterThan(0);
    expect(score(host, host.m.myId)).toBe(host === b ? 3 : 2);
    expect(score(host, b.m.myId)).toBe(host === b ? 3 : 1);

    // the other defender leaves: the last one gets an ally bot, and the night goes on
    const other = r.here.find((x) => x !== host)!;
    other.s.leave();
    await r.run(3);
    expect(host.m.mode.phase).toBe('live');
    const allies = botIds(host);
    expect(allies.length).toBe(1);
    expect(host.m.sim.fighters.get(allies[0])!.team).toBe(DEFENDER_TEAM);
    expect(host.bots.goals.get(allies[0])).toMatchObject({ kind: 'defend', pos: { x: HUB.x, z: HUB.z } });
    for (const f of creatures(host)) r.kill(f.id, host.m.myId);
    await waveOut(r, host, 3);

    // stopping the mode sends the echoes away
    host.m.ask('stop');
    await r.run(1.5);
    expectCleanRoam(r);
  });
});
