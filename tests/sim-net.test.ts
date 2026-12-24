// Snapshots, remote display, the loopback hub, multi-client scenarios and performance.

import { describe, expect, it } from 'vitest';
import { v3 } from '../src/core/math';
import {
  HitFlag, hitSpec, LoopbackHub, SNAPSHOT_BYTES, Status, TUNING,
  type HitResult, type Sim, type SimFighter, type SimNetEvent,
} from '../src/sim';
import { MoveMode } from '../src/sim/physics';
import { addTo, DT, face, lookAt, makeCluster, newSim, StubNet, type Cluster } from './helpers/harness';
import { makeTestWorld } from './helpers/world';
import './helpers/kit';

/** Two unconnected sims: `src` simulates fighter 1, `dst` only displays it. */
function pair(def = 'test.brawler') {
  const world = makeTestWorld();
  const netA = new StubNet(1, true), netB = new StubNet(2, false);
  const src = newSim(world, netA), dst = newSim(world, netB);
  netA.t = 5; netB.t = 5;
  src.step(DT); dst.step(DT);
  const mine = addTo(src, def, 1, { pos: v3(3, 0, -4), yaw: 0.5 });
  const theirs = addTo(dst, def, 1, { local: false, pos: v3(0, 0, 0) });
  const buf = new Uint8Array(SNAPSHOT_BYTES);
  const send = (time: number): void => {
    src.writeSnapshot(mine, buf);
    dst.readSnapshot(theirs, buf, time);
  };
  const tick = (n = 1): void => {
    for (let i = 0; i < n; i++) { netA.t += DT; src.step(DT); }
  };
  return { src, dst, mine, theirs, buf, send, tick, netA, netB };
}

// ---------------------------------------------------------------------------
describe('snapshots', () => {
  it('are 34 bytes and round-trip pose, vitals, statuses and flags', () => {
    const { src, dst, mine, theirs, buf } = pair();
    src.teleport(mine, v3(12.25, 0, -7.5), true);
    mine.intent.move.moveY = 1;
    mine.intent.move.sprint = true;
    face(mine, 2.5, -0.4);
    for (let i = 0; i < 20; i++) { (src.net as StubNet).t += DT; src.step(DT); }
    mine.hp = 63.4;
    mine.breath = 41;
    mine.ult = 77;
    src.addShield(mine, mine, 35);
    src.addStatus(mine, mine, Status.Hasted, 5, 0.3);
    src.addStatus(mine, mine, Status.Soaked, 5);
    mine.guarding = true;

    expect(src.writeSnapshot(mine, buf)).toBe(SNAPSHOT_BYTES);
    expect(SNAPSHOT_BYTES).toBe(34);
    dst.readSnapshot(theirs, buf, 5.5);
    dst.updateRemotes(5.5);

    const a = mine.body, b = theirs.body;
    expect(b.pos.x).toBeCloseTo(a.pos.x, 4);
    expect(b.pos.y).toBeCloseTo(a.pos.y, 4);
    expect(b.pos.z).toBeCloseTo(a.pos.z, 4);
    expect(b.vel.x).toBeCloseTo(a.vel.x, 1);
    expect(b.vel.z).toBeCloseTo(a.vel.z, 1);
    expect(b.yaw).toBeCloseTo(2.5, 3);
    expect(b.pitch).toBeCloseTo(-0.4, 3);
    expect(b.grounded).toBe(true);
    expect(b.sprinting).toBe(a.sprinting);
    expect(b.mode).toBe(MoveMode.Normal);
    expect(theirs.hp).toBeCloseTo(63.4, 6);
    expect(theirs.shield).toBe(35);
    expect(theirs.breath).toBeCloseTo(41, 0);
    expect(theirs.ult).toBeCloseTo(77, 0);
    expect(theirs.guarding).toBe(true);
    expect(theirs.alive).toBe(true);
    expect(dst.hasStatus(theirs, Status.Hasted)).toBe(true);
    expect(dst.hasStatus(theirs, Status.Soaked)).toBe(true);
    expect(dst.hasStatus(theirs, Status.Burning)).toBe(false);
  });

  it('write at an offset into a larger buffer and read back from it', () => {
    const { src, dst, mine, theirs } = pair();
    const big = new Uint8Array(8 + SNAPSHOT_BYTES * 2);
    mine.hp = 12.3;
    expect(src.writeSnapshot(mine, big, 8 + SNAPSHOT_BYTES)).toBe(SNAPSHOT_BYTES);
    expect(big.subarray(0, 8 + SNAPSHOT_BYTES).every((x) => x === 0)).toBe(true);
    dst.readSnapshot(theirs, big, 6, 8 + SNAPSHOT_BYTES);
    expect(theirs.hp).toBeCloseTo(12.3, 6);
    // a buffer that is too short is ignored
    theirs.hp = 50;
    dst.readSnapshot(theirs, big.subarray(0, 20), 7);
    expect(theirs.hp).toBe(50);
  });

  it('carry the action for clients that missed the events, the dodge flag and a grown body', () => {
    const { src, dst, mine, theirs, send, tick } = pair();
    mine.intent.signature = true;
    tick(3);
    expect(mine.action?.phase).toBe('windup');
    src.dash(mine, v3(0, 0, -1), 4, 0.2, { dodge: 0.3 });
    mine.mods.scale = 1.5;
    send(5.2);
    expect(theirs.action?.ability.id).toBe('brawler.bolt');
    expect(theirs.action?.phase).toBe('windup');
    expect(theirs.dodgeUntil).toBeGreaterThan(dst.time);
    expect(theirs.mods.scale).toBe(1.5);
    expect(dst.chest(theirs).y - theirs.body.pos.y).toBeCloseTo(1.8 * 0.6 * 1.5, 3);
    mine.intent.signature = false;
    tick(60);
    send(6.3);
    expect(theirs.action).toBeNull();
    expect(theirs.dodgeUntil).toBe(0);
  });

  it('remote fighters are shown between the two snapshots around the render time', () => {
    const { src, dst, mine, theirs, send } = pair();
    src.teleport(mine, v3(0, 0, 0), true);
    send(6.0);
    mine.body.pos.x = 1; mine.body.pos.z = -2; mine.body.yaw = 1;
    send(6.1);
    dst.updateRemotes(6.05);
    expect(theirs.body.pos.x).toBeCloseTo(0.5, 5);
    expect(theirs.body.pos.z).toBeCloseTo(-1, 5);
    dst.updateRemotes(6.075);
    expect(theirs.body.pos.x).toBeCloseTo(0.75, 5);
    dst.updateRemotes(5.9); // before the oldest: hold it
    expect(theirs.body.pos.x).toBeCloseTo(0, 5);
  });

  it('yaw takes the short way round', () => {
    const { dst, mine, theirs, send } = pair();
    mine.body.yaw = 3.0;
    send(6.0);
    mine.body.yaw = -3.0;
    send(6.1);
    dst.updateRemotes(6.05);
    expect(Math.abs(theirs.body.yaw)).toBeGreaterThan(3.0); // through ±π, not through 0
  });

  it('extrapolates along the velocity for at most 0.15 s', () => {
    const { dst, mine, theirs, send } = pair();
    mine.body.pos.x = 10; mine.body.pos.y = 5; mine.body.pos.z = 0;
    mine.body.vel.x = 4; mine.body.vel.y = 2; mine.body.vel.z = 0;
    mine.body.grounded = false;
    send(6.0);
    dst.updateRemotes(6.1);
    expect(theirs.body.pos.x).toBeCloseTo(10.4, 4);
    expect(theirs.body.pos.y).toBeCloseTo(5.2, 4);
    dst.updateRemotes(7.5);
    expect(theirs.body.pos.x).toBeCloseTo(10 + 4 * 0.15, 4);
    // a grounded fighter does not sink while we wait for news
    mine.body.grounded = true;
    mine.body.vel.y = -3;
    send(8.0);
    dst.updateRemotes(8.1);
    expect(theirs.body.pos.y).toBeCloseTo(5, 4);
  });

  it('snaps across teleports instead of gliding', () => {
    const { src, dst, mine, theirs, send } = pair();
    src.teleport(mine, v3(0, 0, 0), true);
    send(6.0);
    src.teleport(mine, v3(30, 0, 0), true); // a blink
    send(6.1);
    dst.updateRemotes(6.05);
    expect(theirs.body.pos.x).toBeCloseTo(0, 5); // still at the old place
    dst.updateRemotes(6.099);
    expect(theirs.body.pos.x).toBeCloseTo(0, 5);
    dst.updateRemotes(6.1);
    expect(theirs.body.pos.x).toBeCloseTo(30, 5); // then at the new one
    // an impossible jump without the counter is treated the same way
    mine.body.pos.x = 300;
    send(6.2);
    dst.updateRemotes(6.15);
    expect(theirs.body.pos.x).toBeCloseTo(30, 5);
  });

  it('ignores late and repeated snapshots', () => {
    const { dst, mine, theirs, send } = pair();
    mine.body.pos.x = 1;
    send(6.1);
    mine.body.pos.x = 99;
    send(6.0); // older than what we have
    send(6.1); // the same again
    dst.updateRemotes(6.1);
    expect(theirs.body.pos.x).toBeCloseTo(1, 5);
  });

  it('health from a hit result outranks an older snapshot', () => {
    const { dst, mine, theirs, send } = pair();
    mine.hp = 100;
    const res: HitResult = {
      victim: 1, attacker: -1, damage: 30, blocked: 0, flags: 0, hp: 70, element: 'neutral', weight: 'light',
      point: v3(0, 1, 0), dir: v3(0, 0, -1), ability: '',
    } as HitResult;
    dst.handleNet({ t: 'res', r: res }, 1);
    expect(theirs.hp).toBe(70);
    send(dst.time - 0.05); // taken before the hit landed
    expect(theirs.hp).toBe(70);
    mine.hp = 68;
    send(dst.time + 0.05);
    expect(theirs.hp).toBe(68);
  });

  it('a snapshot that keeps disagreeing about being alive wins after a second', () => {
    const { src, dst, mine, theirs, send, netB } = pair();
    send(5.1);
    expect(theirs.alive).toBe(true);
    src.kill(mine, -1, 'fall'); // the KO event is lost on the way
    send(5.2);
    expect(theirs.alive).toBe(true); // one snapshot is not enough
    netB.t += 1.1; dst.step(DT);
    send(6.4);
    expect(theirs.alive).toBe(false);
    expect(dst.hasStatus(theirs, Status.Hasted)).toBe(false);
  });

  it('a fighter first seen dead is shown dead at once', () => {
    const { src, mine, theirs, send } = pair();
    src.kill(mine, -1, 'fall');
    send(5.1);
    expect(theirs.alive).toBe(false);
  });

  it('local fighters ignore snapshots of themselves', () => {
    const { src, mine, buf } = pair();
    src.writeSnapshot(mine, buf);
    mine.hp = 40;
    src.readSnapshot(mine, buf, 99);
    expect(mine.hp).toBe(40);
  });
});

// ---------------------------------------------------------------------------
describe('loopback hub', () => {
  const ev = (name: string): SimNetEvent => ({
    t: 'cue', c: { name, owner: 1, pos: v3(0, 0, 0), dir: v3(0, 0, -1), scale: 1, dur: 0, target: -1 },
  });

  it('routes to everyone else, to the host, or to the owner of a fighter, after the latency', () => {
    const c = makeCluster(3, { latency: 0.08, snapshotRate: 0 });
    const [fa] = c.add('test.brawler', 1);
    const got: string[] = [];
    c.hub.onDeliver = (e, from, to) => { if (e.t === 'cue') got.push(`${e.c.name}:${from}>${to}`); };
    c.clients[1].net.send(ev('all'), 'all');
    c.clients[1].net.send(ev('host'), 'host');
    c.clients[2].net.send(ev('owner'), fa.id); // fighter 1 is simulated by client index 1 (id 2)
    c.clients[0].net.send(ev('self'), 'host'); // the host to itself: nothing
    c.step(4); // 67 ms
    expect(got).toEqual([]);
    c.step(1); // 83 ms
    expect(got.sort()).toEqual(['all:2>1', 'all:2>3', 'host:2>1', 'owner:3>2']);
    expect(c.hub.pending).toBe(0);
    expect(c.clients[1].net.sent).toBe(2);
    expect(c.clients[0].net.received).toBe(2);
  });

  it('keeps events between two clients in order under jitter, and copies them', () => {
    const hub = new LoopbackHub({ latency: 0.02, jitter: 0.1, snapshotRate: 0 });
    const world = makeTestWorld();
    const a = hub.endpoint(1, true), b = hub.endpoint(2);
    hub.attach(a, newSim(world, a));
    hub.attach(b, newSim(world, b));
    const seen: string[] = [];
    hub.onDeliver = (e) => { if (e.t === 'cue') seen.push(e.c.name); };
    const original = ev('0');
    a.send(original, 'all');
    for (let i = 1; i < 40; i++) a.send(ev(String(i)), 'all');
    (original as Extract<SimNetEvent, { t: 'cue' }>).c.name = 'changed after sending';
    hub.run(0.3);
    expect(seen).toEqual(Array.from({ length: 40 }, (_, i) => String(i)));
  });

  it('a detached endpoint receives nothing more', () => {
    const c = makeCluster(2, { latency: 0.05 });
    c.add('test.brawler', 0);
    c.clients[0].net.send(ev('x'), 'all');
    c.hub.detach(c.clients[1].net);
    c.run(0.2);
    expect(c.clients[1].net.received).toBe(0);
    expect(c.hub.endpoints.length).toBe(1);
  });

  it('exchanges snapshots so that every client displays every fighter', () => {
    const c = makeCluster(3, { latency: 0.08 });
    const a = c.add('test.brawler', 1, { pos: v3(0, 0, 0) });
    a[1].intent.move.moveY = 1;
    c.run(1.5);
    const truth = a[1].body.pos.z;
    expect(truth).toBeLessThan(-5);
    for (const i of [0, 2]) {
      // displayed about 100 ms (interpolation) behind the owner: roughly half a metre at walking pace
      expect(a[i].body.pos.z).toBeGreaterThan(truth);
      expect(a[i].body.pos.z - truth).toBeLessThan(1.2);
      expect(a[i].body.grounded).toBe(true);
    }
    expect(c.clients[0].sim.time).toBeCloseTo(c.clients[2].sim.time, 9);
  });
});

// ---------------------------------------------------------------------------
describe('three clients, 80 ms latency', () => {
  /** Host (client 0) simulates a bystander, client 1 simulates A, client 2 simulates B. */
  function arena() {
    const c = makeCluster(3, { latency: 0.08 });
    const A = c.add('test.brawler', 1, { pos: v3(0, 0, 0), yaw: 0 });
    const B = c.add('test.brawler', 2, { pos: v3(0, 0, -12), yaw: Math.PI });
    const C = c.add('dummy', 0, { pos: v3(25, 0, 25), bot: true });
    for (const cl of c.clients) cl.sim.rules.hpRegen = false;
    c.run(0.6);
    return { c, A, B, C, simA: c.clients[1].sim, simB: c.clients[2].sim };
  }
  const agree = (c: Cluster, copies: SimFighter[], hp: number): void => {
    copies.forEach((f) => expect(f.hp).toBeCloseTo(hp, 1));
  };
  const hitsOn = (c: Cluster, id: number): HitResult[][] => c.clients.map((cl) => cl.seen.hit.filter((h) => h.victim === id));

  it('A\'s projectile hits B where A sees B; B\'s client resolves it; everyone agrees', () => {
    const { c, A, B, simA, simB } = arena();
    // B runs sideways, fast: what A sees lags the truth by the interpolation delay
    simB.addStatus(B[2], B[2], Status.Hasted, 6, 1);
    B[2].intent.move.moveX = 1;
    c.run(1);
    const shown = B[1].body; // B as A's client displays it
    // lead the shot: where the shown body will be when a 20 m/s pebble gets there
    let flight = 0.6;
    for (let i = 0; i < 8; i++) {
      flight = (Math.hypot(shown.pos.x + shown.vel.x * flight, shown.pos.z + shown.vel.z * flight) - 1.1) / 20;
    }
    lookAt(A[1], v3(shown.pos.x + shown.vel.x * flight, 0, shown.pos.z + shown.vel.z * flight));
    let gapAtHit = -1, missOfShown = -1;
    simA.events.on('hitSent', (h) => {
      gapAtHit = Math.hypot(B[2].body.pos.x - B[1].body.pos.x, B[2].body.pos.z - B[1].body.pos.z);
      missOfShown = Math.hypot(h.point.x - B[1].body.pos.x, h.point.z - B[1].body.pos.z);
    });
    const p = simA.spawnProjectile(A[1], 'test.pebble');
    c.run(0.3);
    // every client flies its own copy of it
    for (const cl of c.clients) expect(cl.sim.entities.has(p.id)).toBe(true);
    expect(c.clients[2].sim.entities.get(p.id)!.local).toBe(false);
    c.run(1.2);
    B[2].intent.move.moveX = 0;
    c.run(0.5);

    expect(missOfShown).toBeGreaterThanOrEqual(0);
    expect(missOfShown).toBeLessThan(0.7); // it struck the body A was shown
    expect(gapAtHit).toBeGreaterThan(0.7); // which was not where B really stood by then
    agree(c, B, 90);
    expect(B[2].hp).toBe(90);
    for (const hits of hitsOn(c, B[0].id)) {
      expect(hits.length).toBe(1);
      expect(hits[0]).toMatchObject({ attacker: A[0].id, damage: 10, hp: 90, entity: p.id });
    }
    for (const cl of c.clients) expect(cl.sim.entities.has(p.id)).toBe(false);
    expect(A[1].stats.damageDealt).toBe(10);
    expect(B[2].stats.damageTaken).toBe(10);
    expect(simB.fighters.get(A[0].id)!.stats.damageDealt).toBe(10); // scoreboards agree too
    expect(B[2].lastAttacker).toBe(A[0].id);
  });

  it('B guards: the block is decided on B\'s client and seen by all', () => {
    const { c, A, B, simA } = arena();
    B[2].intent.guard = true;
    c.run(0.6);
    expect(B[0].guarding).toBe(true); // the host sees the guard up
    expect(B[1].guarding).toBe(true);
    const breath = B[2].breath;
    const p = simA.spawnProjectile(A[1], 'test.pebble');
    c.run(1.2);
    B[2].intent.guard = false;
    c.run(0.4);

    expect(B[2].hp).toBeCloseTo(97, 6);
    agree(c, B, 97);
    for (const hits of hitsOn(c, B[0].id)) {
      expect(hits.length).toBe(1);
      expect(hits[0].flags & HitFlag.Blocked).toBeTruthy();
      expect(hits[0].damage).toBeCloseTo(3, 6);
      expect(hits[0].blocked).toBeCloseTo(7, 6);
      expect(hits[0].entity).toBe(p.id);
    }
    expect(breath - B[2].breath).toBeGreaterThan(7 * TUNING.guardDrainPerDamage - 0.01);
    for (const cl of c.clients) {
      expect(cl.seen.guard.some((g) => g.f.id === B[0].id && g.what === 'block')).toBe(true);
      expect(cl.sim.projList.length).toBe(0);
    }
    expect(B[2].stats.blocked).toBeCloseTo(7, 6);
    agree(c, A, 100);
  });

  it('B Turns it: the projectile comes back as B\'s and hits A; everyone agrees', () => {
    const { c, A, B, simA } = arena();
    const p = simA.spawnProjectile(A[1], 'test.pebble');
    c.run(0.45);
    B[2].intent.guard = true; // B sees it coming and taps guard
    c.step(3);
    B[2].intent.guard = false;
    c.run(2);

    // B took nothing; the Turn was announced everywhere
    expect(B[2].hp).toBe(100);
    agree(c, B, 100);
    for (const hits of hitsOn(c, B[0].id)) {
      expect(hits.length).toBe(1);
      expect(hits[0].flags & HitFlag.Turned).toBeTruthy();
      expect(hits[0].entity).toBe(p.id);
    }
    for (const cl of c.clients) expect(cl.seen.guard.some((g) => g.f.id === B[0].id && g.what === 'turn')).toBe(true);
    expect(B[2].stats.turns).toBe(1);

    // the returned pebble belonged to B, flew on every client and struck A
    for (const cl of c.clients) {
      const back = cl.seen.entitySpawn.filter((e) => e.kind === 'proj' && e.owner === B[0].id);
      expect(back.length).toBe(1);
      expect(back[0].arch).toBe('test.pebble');
    }
    expect(A[1].hp).toBe(90);
    agree(c, A, 90);
    for (const hits of hitsOn(c, A[0].id)) {
      expect(hits.length).toBe(1);
      expect(hits[0]).toMatchObject({ attacker: B[0].id, damage: 10, hp: 90 });
    }
    for (const cl of c.clients) expect(cl.sim.projList.length).toBe(0);
    expect(B[2].stats.damageDealt).toBe(10);
    // no whiff: the Turn caught something
    for (const cl of c.clients) expect(cl.seen.guard.some((g) => g.what === 'whiff')).toBe(false);
  });

  it('a melee strike Turned on B\'s client staggers A on A\'s', () => {
    const { c, A, B } = arena();
    c.clients[1].sim.teleport(A[1], v3(0, 0, -9.5), true);
    c.run(0.5);
    A[1].intent.strike = true; c.step(1); A[1].intent.strike = false;
    c.step(3);
    B[2].intent.guard = true; c.step(2); B[2].intent.guard = false; // B reads the wind-up
    c.run(0.6);
    expect(B[2].hp).toBe(100);
    const res = c.clients[1].seen.hit.find((h) => h.victim === B[0].id)!;
    expect(res.flags & HitFlag.Turned).toBeTruthy();
    expect(res.stagger).toBe(0.6);
    expect(A[1].staggerUntil).toBeGreaterThan(c.clients[1].sim.time - 0.5);
    expect(A[1].staggerUntil).toBeLessThan(c.clients[1].sim.time + 0.6);
  });

  it('actions, statuses and KOs replicate: every client shows the same fight', () => {
    const { c, A, B, simA } = arena();
    A[1].intent.signature = true; c.step(1); A[1].intent.signature = false;
    c.step(7);
    expect(A[0].action?.ability.id).toBe('brawler.bolt'); // the host sees the wind-up
    expect(A[2].action?.phase).toBe('windup');
    for (const cl of c.clients) {
      expect(cl.seen.action.some((e) => e.f.id === A[0].id && e.phase === 'windup')).toBe(true);
    }
    c.run(1.5); // the bolt (20 fire) flies and lands
    agree(c, B, 80);
    for (const copy of A) expect(copy.action).toBeNull(); // and the throw is over on every screen
    // a held heavy shows as a charge elsewhere, and its release carries the charge
    A[1].intent.strike = true;
    c.run(0.7);
    expect(A[1].action?.phase).toBe('charge');
    expect(A[0].action?.slot).toBe('heavy');
    expect(A[2].action?.slot).toBe('heavy');
    A[1].intent.strike = false;
    c.run(0.3);
    for (const cl of c.clients) {
      const rel = cl.seen.action.filter((e) => e.f.id === A[0].id && e.ability.slot === 'heavy' && e.phase === 'release');
      expect(rel.length).toBe(1);
      expect(rel[0].charge).toBeGreaterThan(0.4);
      expect(rel[0].charge).toBeCloseTo(c.clients[1].seen.action.find((e) => e.ability.slot === 'heavy' && e.phase === 'release')!.charge, 6);
    }
    c.run(0.6);
    for (const copy of A) expect(copy.action).toBeNull();
    simA.hit(A[1], B[1], hitSpec(0, 'none', 'neutral', { statuses: [[Status.Slowed, 3, 0.5]] }));
    c.run(0.3);
    for (const copy of B) expect(c.clients[B.indexOf(copy)].sim.hasStatus(copy, Status.Slowed)).toBe(true);

    simA.hit(A[1], B[1], hitSpec(200, 'impact', 'earth'), { ability: 'test.finisher' });
    c.run(0.4);
    for (const copy of B) expect(copy.alive).toBe(false);
    for (const cl of c.clients) {
      expect(cl.seen.ko.length).toBe(1);
      expect(cl.seen.ko[0].killer!.id).toBe(A[0].id);
      expect(cl.seen.ko[0].ability).toBe('test.finisher');
      expect(cl.sim.fighters.get(A[0].id)!.stats.kos).toBe(1);
      expect(cl.sim.fighters.get(B[0].id)!.stats.deaths).toBe(1);
    }
    c.run(TUNING.respawnDelay + 0.5);
    for (const copy of B) {
      expect(copy.alive).toBe(true);
      expect(copy.hp).toBeCloseTo(100, 1);
    }
    for (const cl of c.clients) expect(cl.seen.respawn.length).toBe(1);
    // the respawned fighter is shown at its spawn at once, not gliding there from where it fell
    const at = B[2].body.pos;
    for (const i of [0, 1]) expect(Math.hypot(B[i].body.pos.x - at.x, B[i].body.pos.z - at.z)).toBeLessThan(0.5);
  });

  it('zones hurt on the victim\'s client; healing and helpful statuses are requests to the owner', () => {
    const { c, A, B, C, simA } = arena();
    const z = simA.spawnZone(A[1], 'test.fire', v3(0, 0, -12));
    c.run(1.3);
    for (const cl of c.clients) expect(cl.sim.entities.has(z.id)).toBe(true);
    expect(B[2].hp).toBeLessThanOrEqual(95);
    const hp = B[2].hp;
    agree(c, B, hp);
    expect(C[0].hp).toBe(300);
    // A (on its own client) heals B and hastes it: B's client applies both
    for (const cl of c.clients) { cl.sim.setTeam(A[0].id, 1); cl.sim.setTeam(B[0].id, 1); }
    c.run(0.2);
    const before = B[2].hp;
    simA.heal(A[1], B[1], 4);
    simA.addStatus(A[1], B[1], Status.Hasted, 3, 0.3);
    simA.addStatus(A[1], B[1], Status.Fortified, 3); // no magnitude given: the default travels
    simA.addShield(A[1], B[1], 20);
    c.run(0.3);
    expect(B[2].statuses[Status.Fortified].mag).toBe(0.3);
    expect(B[2].statuses[Status.Hasted].mag).toBe(0.3);
    expect(B[2].hp).toBeCloseTo(before + 4, 6);
    expect(B[2].shield).toBe(20);
    expect(c.clients[2].sim.hasStatus(B[2], Status.Hasted)).toBe(true);
    expect(c.clients[0].sim.hasStatus(B[0], Status.Hasted)).toBe(true); // and everyone sees it
    agree(c, B, before + 4);
  });

  it('constructs: built on one client, damaged from another, health kept by the host', () => {
    const { c, A, B, simA, simB } = arena();
    const wall = simB.spawnConstruct(B[2], 'test.wall', v3(0, 0, -6), { yaw: 0 })!;
    expect(wall).not.toBeNull();
    c.run(0.6);
    const copies = c.clients.map((cl) => cl.sim.constructList.find((k) => k.id === wall.id)!);
    for (const k of copies) {
      expect(k).toBeDefined();
      expect(k.pos).toEqual(wall.pos);
      expect(k.rise).toBe(1);
    }
    expect(copies[0].local).toBe(false);
    // every client's world has the same obstacle
    for (const cl of c.clients) expect(cl.sim.lineOfSight(v3(0, 1.5, -2), v3(0, 1.5, -10))).toBe(false);

    simA.spawnProjectile(A[1], 'test.water'); // WET: Slump
    c.run(0.8);
    simA.spawnProjectile(A[1], 'test.pebble');
    c.run(0.8);
    for (const k of copies) {
      expect(k.hp).toBe(100 - 12 - 20);
      expect(k.slumpUntil).toBeCloseTo(copies[0].slumpUntil, 9);
    }
    expect(B[2].hp).toBe(100); // it shielded its builder
    simA.damageConstruct(A[1], copies[1], 500, 'impact');
    c.run(0.4);
    for (const k of copies) expect(k.alive).toBe(false);
    for (const cl of c.clients) {
      expect(cl.sim.lineOfSight(v3(0, 1.5, -2), v3(0, 1.5, -10))).toBe(true);
      expect(cl.sim.zoneList.filter((q) => q.arch === 'chem.mud').length).toBe(1); // Slumped earth leaves mud
      expect(cl.sim.fighters.get(A[0].id)!.stats.constructsBroken).toBe(1);
    }
  });

  it('cues reach every client once', () => {
    const { c, A, simA } = arena();
    simA.cue('test.flash', A[1], { pos: v3(1, 2, 3), scale: 2, dur: 0.5, target: 7 });
    c.run(0.2);
    for (const cl of c.clients) {
      const cues = cl.seen.cue.filter((q) => q.name === 'test.flash');
      expect(cues.length).toBe(1);
      expect(cues[0]).toMatchObject({ owner: A[0].id, pos: { x: 1, y: 2, z: 3 }, scale: 2, dur: 0.5, target: 7 });
    }
  });

  it('a fighter that leaves takes its things with it on every client', () => {
    const { c, A, simA } = arena();
    simA.spawnZone(A[1], 'test.cloud', v3(0, 0, 0));
    c.run(0.3);
    for (const cl of c.clients) cl.sim.removeFighter(A[0].id);
    for (const cl of c.clients) {
      expect(cl.sim.zoneList.filter((z) => z.alive).length).toBe(0);
      expect(cl.sim.fighters.has(A[0].id)).toBe(false);
    }
    c.run(0.5); // late messages about a fighter that is gone do no harm
  });
});

// ---------------------------------------------------------------------------
describe('performance', () => {
  it('8 fighters, 150 projectiles and 30 zones: 600 ticks well under a second', () => {
    const world = makeTestWorld();
    const net = new StubNet();
    const sim: Sim = newSim(world, net);
    net.t += DT; sim.step(DT);
    const fighters: SimFighter[] = [];
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      fighters.push(addTo(sim, i % 2 ? 'test.brawler' : 'test.mage', i + 1, {
        pos: v3(Math.cos(ang) * 14, 0, 110 + Math.sin(ang) * 14), yaw: ang, bot: i > 0,
      }));
    }
    const zoneKinds = ['test.fire', 'test.slowzone', 'test.cloud', 'test.heal', 'test.pond', 'test.damp'];
    const projKinds = ['test.slow', 'test.lob', 'test.bounce', 'test.homing', 'test.wave', 'test.pierce'];
    let spawned = 0;
    const topUp = (): void => {
      while (sim.zoneList.length < 30) {
        const k = sim.zoneList.length;
        const o = fighters[k % 8];
        sim.spawnZone(o, zoneKinds[k % zoneKinds.length], v3(-24 + (k % 6) * 9, 0, 90 + Math.floor(k / 6) * 9));
      }
      while (sim.projList.length < 150) {
        const o = fighters[spawned % 8];
        const a = spawned * 0.61;
        sim.spawnProjectile(o, projKinds[spawned % projKinds.length], {
          dir: v3(Math.cos(a), 0.15 + 0.3 * Math.sin(a * 1.7), Math.sin(a)), target: fighters[(spawned + 3) % 8].id,
        });
        spawned++;
      }
    };
    const frame = (i: number): void => {
      for (let k = 0; k < 8; k++) {
        const f = fighters[k];
        const m = f.intent.move;
        m.moveY = 1;
        m.moveX = (i + k * 7) % 90 < 45 ? 1 : -1;
        m.yaw += 0.03;
        m.jumpPressed = (i + k * 13) % 120 === 0;
        m.jump = m.jumpPressed;
        f.intent.strike = (i + k * 5) % 40 < 2;
        f.intent.guard = (i + k * 11) % 200 > 180;
        f.intent.signature = (i + k * 17) % 150 === 0;
      }
      topUp();
      net.t += DT;
      sim.step(DT);
    };
    for (let i = 0; i < 120; i++) frame(i); // warm up
    // two windows of 600 ticks, the quicker one counts: other test files share the machine
    let ms = Infinity;
    for (let w = 0; w < 2; w++) {
      const t0 = performance.now();
      for (let i = 0; i < 600; i++) frame(120 + w * 600 + i);
      ms = Math.min(ms, performance.now() - t0);
    }
    expect(sim.projList.length).toBeGreaterThan(100);
    expect(sim.zoneList.length).toBeGreaterThanOrEqual(25);
    expect(spawned).toBeGreaterThan(600); // projectiles really did come and go
    expect(fighters.some((f) => f.stats.damageTaken > 0)).toBe(true);
    console.log(`[perf] 600 ticks: ${ms.toFixed(0)} ms (${(ms / 600).toFixed(3)} ms per tick), ${spawned} projectiles spawned`);
    expect(ms).toBeLessThan(1000);
  });
});
