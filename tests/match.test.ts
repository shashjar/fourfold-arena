// The match layer end to end: real Sessions over the loopback hub, one Match (and one Sim) per client.

import { describe, expect, it } from 'vitest';
import { v3 } from '../src/core/math';
import { LoopbackHub, Session } from '../src/net';
import { CharacterController, CollisionWorld } from '../src/sim/physics';
import { Match } from '../src/game/match/match';
import { ROAM } from '../src/game/match/roam';
import type { BotDriver, ModeDef } from '../src/game/match/types';
import { defineFighter } from '../src/sim/registry';
import { BRAWLER } from './helpers/kit';

// bots choose among the playable (not hidden) fighters
defineFighter({ ...BRAWLER, id: 'test.public', hidden: false });
import { makeTestWorld, TEST_COLLIDERS } from './helpers/world';

const DT = 1 / 60;
let keys = 0;

const TEST_MODE: ModeDef = {
  id: 'scramble',
  name: 'Test Scramble',
  fill: 0,
  rules: { respawnDelay: 1 },
  countdown: 1,
  hud: (m) => ({ mode: 'scramble', name: 'Test', phase: m.mode.phase, timer: m.timeLeft(), scores: [], objective: '' }),
  hostKo(m, ko) { if (ko.killer && ko.killer !== ko.victim) m.addScore(ko.killer.id, 2); },
};

class StubBots implements BotDriver {
  ids = new Set<number>();
  add(id: number): void { this.ids.add(id); }
  remove(id: number): void { this.ids.delete(id); }
  has(id: number): boolean { return this.ids.has(id); }
  update(): void { /* bots stand still */ }
  setGoal(): void { /* none */ }
  setSkill(): void { /* none */ }
  pickName(taken: ReadonlySet<string>): string { let i = 1; while (taken.has(`Bot ${i}`)) i++; return `Bot ${i}`; }
  tag(): string { return 'Stub'; }
}

interface Client { s: Session; m: Match; bots: StubBots }

class Room {
  hub = new LoopbackHub({ seed: 5, latency: 30, jitter: 5 });
  clients: Client[] = [];
  world = makeTestWorld();

  private make(s: Session, withBots: boolean, fill: number): Client {
    const col = new CollisionWorld(this.world, TEST_COLLIDERS);
    const ctl = new CharacterController(col);
    const bots = new StubBots();
    const m = new Match({
      world: this.world, col, ctl, session: s, seed: this.clients.length + 1,
      modes: { roam: { ...ROAM, fill }, scramble: TEST_MODE },
      ...(withBots ? { bots: () => bots } : {}),
    });
    m.start();
    const c = { s, m, bots };
    this.clients.push(c);
    return c;
  }

  async host(fighter = 'test.brawler', withBots = false, fill = 0): Promise<Client> {
    const s = await this.hub.settle(Session.host('ROOM1', { name: 'Host', fighter }, this.hub.transport(), { clientKey: `k${++keys}` }));
    return this.make(s, withBots, fill);
  }

  async join(name: string, fighter = 'test.mage', withBots = false, fill = 0): Promise<Client> {
    const s = await this.hub.settle(Session.join('ROOM1', { name, fighter }, this.hub.transport(), { clientKey: `k${++keys}` }));
    return this.make(s, withBots, fill);
  }

  async run(seconds: number): Promise<void> {
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i++) {
      this.hub.advance(1000 * DT);
      for (const c of this.clients) if (c.s.status !== 'closed') c.m.tick(DT);
      if (i % 6 === 0) for (let k = 0; k < 8; k++) await Promise.resolve();
    }
  }
}

describe('match', () => {
  it('gives every player a fighter on every client and keeps them in step', async () => {
    const r = new Room();
    const a = await r.host();
    const b = await r.join('Bea');
    await r.run(1);
    expect(a.m.sim.fighters.size).toBe(2);
    expect(b.m.sim.fighters.size).toBe(2);
    const aOnA = a.m.me!, aOnB = b.m.sim.fighters.get(a.s.myId)!;
    expect(aOnA.local).toBe(true);
    expect(aOnB.local).toBe(false);
    expect(aOnB.def.id).toBe('test.brawler');
    expect(b.m.me!.def.id).toBe('test.mage');
    // walk the host's fighter and watch it from the other client
    a.m.sim.teleport(aOnA, v3(0, 0, 0), true);
    aOnA.intent.move.moveY = 1;
    await r.run(1.5);
    aOnA.intent.move.moveY = 0;
    await r.run(0.6);
    const d = Math.hypot(aOnA.body.pos.x - aOnB.body.pos.x, aOnA.body.pos.z - aOnB.body.pos.z);
    expect(Math.hypot(aOnA.body.pos.x, aOnA.body.pos.z)).toBeGreaterThan(4);
    expect(d).toBeLessThan(0.3);
  });

  it('carries hits, knock-outs and scores across clients', async () => {
    const r = new Room();
    const a = await r.host();
    const b = await r.join('Bea');
    await r.run(0.5);
    const fa = a.m.me!, fb = b.m.me!;
    a.m.sim.teleport(fa, v3(0, 0, 0), true);
    b.m.sim.teleport(fb, v3(0, 0, -2), true);
    fa.intent.move.yaw = 0; fa.body.yaw = 0;
    await r.run(0.5);
    const before = fb.hp;
    for (let i = 0; i < 3; i++) {
      fa.intent.strike = true; await r.run(0.05); fa.intent.strike = false; await r.run(0.45);
    }
    expect(fb.hp).toBeLessThan(before);
    expect(a.m.sim.fighters.get(fb.id)!.hp).toBeCloseTo(fb.hp, 0);

    b.m.sim.kill(fb, fa.id, 'hit');
    await r.run(0.6);
    expect(a.m.sim.fighters.get(fb.id)!.alive).toBe(false);
    expect(a.m.scores.get(fa.id)).toEqual({ score: 1, kos: 1, deaths: 0 });
    expect(b.m.scores.get(fa.id)).toEqual({ score: 1, kos: 1, deaths: 0 });
    expect(b.m.scores.get(fb.id)?.deaths).toBe(1);
    // free roam brings them back by itself
    await r.run(5);
    expect(fb.alive).toBe(true);
    expect(a.m.sim.fighters.get(fb.id)!.alive).toBe(true);
  });

  it('runs a mode from countdown to awards and back to free roam', async () => {
    const r = new Room();
    const a = await r.host('test.public');
    const b = await r.join('Bea', 'test.public');
    await r.run(0.5);
    const awards: unknown[] = [];
    b.m.events.on('awards', (d) => awards.push(d));
    a.m.ask('mode', 'scramble');
    await r.run(0.3);
    expect(b.m.mode.id).toBe('scramble');
    expect(b.m.mode.phase).toBe('starting');
    expect(b.m.sim.rules.pvp).toBe(false);
    expect(b.m.sim.rules.respawnDelay).toBe(1);
    await r.run(1.2);
    expect(b.m.mode.phase).toBe('live');
    expect(b.m.sim.rules.pvp).toBe(true);
    b.m.sim.kill(b.m.me!, a.m.myId, 'hit');
    await r.run(0.6);
    expect(b.m.scores.get(a.m.myId)?.score).toBe(2);
    a.m.endMode('Host takes it');
    await r.run(2);
    expect(b.m.mode.phase).toBe('ended');
    expect(awards.length).toBe(1);
    expect((awards[0] as { headline: string; standings: unknown[] }).headline).toBe('Host takes it');
    expect((awards[0] as { standings: unknown[] }).standings.length).toBe(2);
    await r.run(17);
    expect(b.m.mode.id).toBe('roam');
    expect(b.m.sim.rules.pvp).toBe(true);
    // a non-host cannot start a mode
    b.m.ask('mode', 'scramble');
    await r.run(0.5);
    expect(a.m.mode.id).toBe('roam');
  });

  it('fills the room with bots that the host simulates, and hands them over when the host leaves', async () => {
    const r = new Room();
    const a = await r.host('test.brawler', true, 4);
    const b = await r.join('Bea', 'test.mage', true, 4);
    await r.run(3);
    expect(a.m.sim.fighters.size).toBe(4);
    expect(b.m.sim.fighters.size).toBe(4);
    const botIds = [...a.s.players.values()].filter((p) => p.isBot).map((p) => p.id);
    expect(botIds.length).toBe(2);
    for (const id of botIds) {
      expect(a.m.sim.fighters.get(id)!.local).toBe(true);
      expect(b.m.sim.fighters.get(id)!.local).toBe(false);
      expect(a.bots.has(id)).toBe(true);
      expect(b.bots.has(id)).toBe(false);
    }
    a.m.setBotCount(3);
    await r.run(2);
    expect(b.m.sim.fighters.size).toBe(5);

    a.s.leave();
    await r.run(8);
    expect(b.s.isHost).toBe(true);
    const left = [...b.s.players.values()];
    expect(left.filter((p) => !p.isBot).length).toBe(1);
    for (const p of left) {
      const f = b.m.sim.fighters.get(p.id)!;
      expect(f).toBeDefined();
      expect(f.local).toBe(true);
      if (p.isBot) expect(b.bots.has(p.id)).toBe(true);
    }
    expect(b.m.sim.fighters.size).toBe(left.length);
  });

  it('brings a late joiner up to date and relays chat', async () => {
    const r = new Room();
    const a = await r.host();
    await r.run(0.5);
    const fa = a.m.me!;
    a.m.sim.teleport(fa, v3(0, 0, 0), true);
    await r.run(0.3);
    fa.intent.tech2 = true; await r.run(0.05); fa.intent.tech2 = false;
    await r.run(1);
    expect(a.m.sim.constructList.length).toBeGreaterThan(0);
    const c = await r.join('Cal');
    await r.run(1);
    expect(c.m.sim.constructList.length).toBe(a.m.sim.constructList.length);
    expect(c.m.mode.id).toBe('roam');
    expect(c.m.dayFraction()).toBeCloseTo(a.m.dayFraction(), 2);
    const heard: string[] = [];
    a.m.events.on('chat', (e) => heard.push(`${e.name}: ${e.text}`));
    c.m.events.on('chat', (e) => heard.push(`${e.name}: ${e.text}`));
    c.m.chat('  hello island  ');
    await r.run(0.5);
    expect(heard).toEqual(['Cal: hello island', 'Cal: hello island']);
    c.m.pickFighter('test.brawler');
    await r.run(0.5);
    expect(a.m.sim.fighters.get(c.m.myId)!.def.id).toBe('test.brawler');
    expect(c.m.me!.def.id).toBe('test.brawler');
  });
});
