// Tobias Grote: every slot does what its text says, sits inside the balance frame and is safe to use anywhere.

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { v3 } from '../src/core/math';
import {
  defineFighter, defineProjectile, defineZone, fighterDef, hasProjectile, hasZone, HitFlag, hitSpec, ICON_IDS, playableFighters,
  Status, TUNING, type Entity, type SimFighter,
} from '../src/sim';
import { MoveMode } from '../src/sim/physics/api';
import { TOBIAS } from '../src/sim/fighters/tobias';
import { DT, face, lookAt, makeCluster, makeRig, type Button, type Rig } from './helpers/harness';
import { CHASM, POOL, WALL_Z } from './helpers/world';

const ABILITY_SLOTS = ['strike', 'heavy', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'] as const;

// The simulation catches whatever a kit throws and logs it: a logged error is a failed test.
let errors: MockInstance;
beforeEach(() => { errors = vi.spyOn(console, 'error'); });
afterEach(() => {
  const calls = errors.mock.calls.length;
  errors.mockRestore();
  expect(calls).toBe(0);
});

/** Tobias at the origin looking down −Z at a dummy `dist` metres away. */
function duel(dist = 4): { r: Rig; t: SimFighter; d: SimFighter } {
  const r = makeRig();
  const t = r.add('tobias', { pos: v3(0, 0, 0), team: 1 });
  const d = r.add('dummy', { pos: v3(0, 0, -dist), yaw: Math.PI, team: 2 });
  return { r, t, d };
}

/** Click the strike button as fast as the chain allows. */
function clapAway(r: Rig, f: SimFighter, seconds: number): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    f.intent.strike = f.action === null;
    r.step();
  }
  f.intent.strike = false;
}

const live = (r: Rig, arch: string): Entity[] => [...r.sim.entities.values()].filter((e) => e.alive && e.arch === arch);
const hitsOn = (r: Rig, victim: SimFighter) => r.seen.hit.filter((h) => h.victim === victim.id && h.damage > 0);
const dealt = (r: Rig, victim: SimFighter): number[] => hitsOn(r, victim).map((h) => h.damage);
const cues = (r: Rig, name: string) => r.seen.cue.filter((c) => c.name === name);
const orbs = (r: Rig) => r.seen.entitySpawn.filter((e) => e.arch === 'tobias.ringOut');

/** Seconds `f` spends off the ground over the next `seconds`. */
function airTime(r: Rig, f: SimFighter, seconds: number): number {
  let air = 0;
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    r.step();
    if (!f.body.grounded) air += DT;
  }
  return air;
}

describe('Tobias: definition', () => {
  it('is registered once, with his roster identity', () => {
    expect(fighterDef('tobias')).toBe(TOBIAS);
    expect(playableFighters()).toContain(TOBIAS);
    expect(() => defineFighter(TOBIAS)).toThrow();
    expect(TOBIAS).toMatchObject({
      id: 'tobias', name: 'Tobias Grote', title: 'the Carillon', school: 'Galecaller', faction: 'Concord', element: 'air',
      difficulty: 2, maxHp: 225, colors: [0xc98b2b, 0x3d5a80, 0xede6d6], quote: 'I\'ll ask quietly once.',
    });
    expect(TOBIAS.role.toLowerCase()).toContain('bruiser');
    expect(TOBIAS.bio.split(/(?<=[.!?])\s+/)).toHaveLength(2);
    expect(TOBIAS.scale).toBeGreaterThan(1.1); // huge
    expect(TOBIAS.move!.walkSpeed).toBeLessThan(5.5); // and slow
    expect(hasProjectile('tobias.ringOut')).toBe(true);
    expect(() => defineProjectile({ arch: 'tobias.ringOut', element: 'air', speed: 20, radius: 0.2, life: 1, hit: hitSpec(1, 'gust', 'air') })).toThrow();
    for (const arch of ['tobias.damper', 'tobias.standingWave']) {
      expect(hasZone(arch)).toBe(true);
      expect(() => defineZone({ arch, element: 'air', verb: 'none', radius: 1, height: 1, life: 1 })).toThrow();
    }
  });

  it('gives every ability a name, one sentence of text, an icon, poses and ai hints, inside the kit rules', () => {
    const ids = new Set<string>();
    for (const slot of ABILITY_SLOTS) {
      const ab = TOBIAS.abilities[slot];
      expect(ab.slot).toBe(slot);
      expect(ab.id.startsWith('tobias.')).toBe(true);
      ids.add(ab.id);
      expect(ab.name.length).toBeGreaterThan(2);
      expect(ab.text.length).toBeGreaterThan(30);
      expect(ab.text.endsWith('.')).toBe(true);
      expect(ICON_IDS).toContain(ab.icon);
      expect(ab.steps.length).toBeGreaterThan(0);
      for (const st of ab.steps) expect(typeof st.pose).toBe('string');
      expect(ab.ai).toBeDefined();
      expect(ab.ai!.range[0]).toBeLessThanOrEqual(ab.ai!.range[1]);
    }
    expect(ids.size).toBe(7);
    for (const part of [TOBIAS.guard, TOBIAS.passive]) {
      expect(part.name.length).toBeGreaterThan(2);
      expect(part.text.length).toBeGreaterThan(30);
    }
    expect(ICON_IDS).toContain(TOBIAS.guard.icon);

    const { strike, heavy, signature, tech1, tech2, ultimate } = TOBIAS.abilities;
    expect(strike.steps).toHaveLength(2);
    for (const st of strike.steps) {
      expect(st.windup).toBeGreaterThanOrEqual(0.08);
      expect(st.windup).toBeLessThanOrEqual(0.2);
      expect(st.windup + st.recover).toBeCloseTo(0.55, 5); // one palm every 0.55 s
    }
    expect(heavy.hold).toBeDefined();
    expect(heavy.steps[0].windup).toBeGreaterThanOrEqual(0.5);
    for (const ab of [signature, tech1, tech2]) expect(ab.steps[0].windup).toBeGreaterThanOrEqual(0.28);
    expect(ultimate.steps[0].windup).toBeGreaterThanOrEqual(1); // 70 damage: a full second of warning
  });
});

describe('Tobias: strike and heavy', () => {
  it('Clapper: 16 then 22 down an 8 m cone that needs no careful aim, fading with distance', () => {
    const r = makeRig();
    const t = r.add('tobias', { pos: v3(0, 0, 0), team: 1 });
    const near = r.add('dummy', { pos: v3(0, 0, -1.2), team: 2 });
    const wide = r.add('dummy', { pos: v3(2.2, 0, -5), team: 2 }); // 24° off his aim
    const far = r.add('dummy', { pos: v3(-1, 0, -7.4), team: 2 });
    const beyond = r.add('dummy', { pos: v3(0, 0, -9.5), team: 2 });
    const beside = r.add('dummy', { pos: v3(5, 0, -3), team: 2 }); // 59° off
    const behind = r.add('dummy', { pos: v3(0, 0, 3), team: 2 });
    r.tap(t, 'strike');
    r.step(10);
    expect(r.seen.hit).toHaveLength(0); // 0.2 s windup
    r.run(0.5);
    expect(dealt(r, near)[0]).toBeGreaterThan(15.4);
    expect(dealt(r, near)[0]).toBeLessThanOrEqual(16);
    expect(dealt(r, wide)[0]).toBeGreaterThan(14);
    expect(dealt(r, far)[0]).toBeGreaterThan(13.5);
    expect(dealt(r, far)[0]).toBeLessThan(dealt(r, wide)[0]);
    for (const out of [beyond, beside, behind]) expect(dealt(r, out)).toEqual([]);
    expect(r.seen.hit[0].weight).toBe('light');
    r.tap(t, 'strike');
    r.run(0.6);
    const second = dealt(r, near)[1];
    expect(second).toBeGreaterThan(21);
    expect(second).toBeLessThanOrEqual(22);
    // each ring pushes a little, away from him
    expect(near.body.pos.z).toBeLessThan(-1.8);
    expect(near.body.pos.z).toBeGreaterThan(-4.5);
    expect(wide.body.pos.x).toBeGreaterThan(2.3);
    expect(cues(r, 'tobias.clapper')).toHaveLength(2);
    expect(cues(r, 'tobias.clapper')[0].scale).toBe(8);
  });

  it('Clapper: 30–38 damage per second at any range it reaches, 5 Breath a palm', () => {
    for (const gap of [2, 4, 6.5]) {
      const r = makeRig();
      // the dummy stands against the stone wall so the rings do not walk it out of range
      const t = r.add('tobias', { pos: v3(0, 0, WALL_Z + 1 + gap), team: 1 });
      const d = r.add('dummy', { pos: v3(0, 0, WALL_Z + 1), yaw: Math.PI, team: 2 });
      clapAway(r, t, 5.5);
      r.run(0.3);
      const dps = (d.maxHp - d.hp) / 5.5;
      expect(dps, `at ${gap} m`).toBeGreaterThanOrEqual(30);
      expect(dps, `at ${gap} m`).toBeLessThanOrEqual(38);
      expect(t.breath).toBeCloseTo(TUNING.breathMax - 10 * TUNING.strikeBreath, 3);
      // light pushes never count as a crash
      expect(r.seen.hit.some((h) => (h.flags & HitFlag.World) !== 0)).toBe(false);
    }
  });

  it('Toll: charges 30 → 60 over 0.5–1.5 s, telegraphs its cone and hurls everyone in it away', () => {
    const quick = duel(1.5);
    quick.r.hold(quick.t, 'strike', 0.5);
    quick.r.run(3);
    const low = dealt(quick.r, quick.d);
    expect(low).toHaveLength(1);
    expect(low[0]).toBeGreaterThan(28.5);
    expect(low[0]).toBeLessThan(32);
    const lowPush = -1.5 - quick.d.body.pos.z;
    expect(lowPush).toBeGreaterThan(2.5);
    expect(lowPush).toBeLessThan(5.5);

    const { r, t, d } = duel(1.5);
    const side = r.add('dummy', { pos: v3(3, 0, -7), team: 2 });
    const out = r.add('dummy', { pos: v3(0, 0, -11.5), team: 2 });
    r.press(t, 'strike');
    r.run(0.3);
    const tell = cues(r, 'telegraph.cone');
    expect(tell).toHaveLength(1);
    expect(tell[0].scale).toBe(10);
    expect(tell[0].target).toBe(t.id);
    r.run(1.3);
    expect(r.seen.hit).toHaveLength(0); // nothing until he lets go
    r.release(t, 'strike');
    r.step(2);
    expect(t.breath).toBeCloseTo(TUNING.breathMax - TUNING.heavyBreath, 3);
    r.run(3);
    const full = hitsOn(r, d);
    expect(full).toHaveLength(1);
    expect(full[0].damage).toBeGreaterThan(57);
    expect(full[0].damage).toBeLessThanOrEqual(60);
    expect(full[0].weight).toBe('heavy');
    expect(full[0].ability).toBe('tobias.toll');
    const push = -1.5 - d.body.pos.z;
    expect(push).toBeGreaterThan(8);
    expect(push).toBeLessThan(14);
    expect(push).toBeGreaterThan(lowPush * 2);
    expect(Math.abs(d.body.pos.x)).toBeLessThan(0.5);
    // the whole cone, fading toward its end
    expect(dealt(r, side)[0]).toBeGreaterThan(48);
    expect(dealt(r, side)[0]).toBeLessThan(54);
    expect(side.body.pos.x).toBeGreaterThan(4); // thrown outward, away from him
    expect(dealt(r, out)).toEqual([]);
    expect(cues(r, 'tobias.toll')).toHaveLength(1);
    // full heavies sit in the 40–70 frame
    expect(full[0].damage).toBeGreaterThanOrEqual(40);
    expect(full[0].damage).toBeLessThanOrEqual(70);
  });

  it('Toll breaks a tired guard', () => {
    const r = makeRig();
    const t = r.add('tobias', { pos: v3(0, 0, 0), team: 1 });
    const e = r.add('test.brawler', { pos: v3(0, 0, -4), yaw: Math.PI, team: 2 });
    r.press(e, 'guard');
    r.run(0.4);
    expect(e.guarding).toBe(true);
    e.breath = 25;
    r.hold(t, 'strike', 1.2);
    r.run(0.4);
    const hit = r.seen.hit.find((h) => h.victim === e.id);
    expect(hit).toBeDefined();
    expect(hit!.flags & HitFlag.Blocked).toBeTruthy();
    expect(hit!.flags & HitFlag.GuardBroken).toBeTruthy();
  });
});

describe('Tobias: Ring Out', () => {
  it('a slow orb that flies 18 m at 20 m/s and bursts on contact for 25 and a 0.8 s Launch', () => {
    const { r, t, d } = duel(10);
    r.tap(t, 'signature');
    r.step(12);
    expect(orbs(r)).toHaveLength(0); // 0.28 s windup
    r.run(0.25);
    expect(orbs(r)).toHaveLength(1);
    const orb = orbs(r)[0];
    expect(orb.kind === 'proj' ? Math.hypot(orb.vel.x, orb.vel.y, orb.vel.z) : 0).toBeCloseTo(20, 5);
    r.run(0.15);
    expect(dealt(r, d)).toEqual([]); // still on its way
    let launched = false;
    let air = 0;
    for (let i = 0; i < 150; i++) {
      r.step();
      if (!d.body.grounded) air += DT;
      if (r.sim.hasStatus(d, Status.Launched)) launched = true;
    }
    expect(dealt(r, d)).toEqual([25]);
    expect(launched).toBe(true);
    expect(air).toBeGreaterThan(0.7);
    expect(air).toBeLessThan(0.95);
    expect(air).toBeLessThanOrEqual(TUNING.hardCcMax);
    expect(live(r, 'tobias.ringOut')).toHaveLength(0);
    const burst = cues(r, 'tobias.ringOut');
    expect(burst).toHaveLength(1);
    expect(burst[0].scale).toBe(4);
    expect(burst[0].pos.z).toBeLessThan(-8.5);

    // nobody in the way: it rings out by itself at 18 m and catches whoever stands there
    const far = makeRig();
    const f = far.add('tobias', { pos: v3(0, 0, 0), team: 1 });
    const edge = far.add('dummy', { pos: v3(2.5, 0, -18), team: 2 });
    far.tap(f, 'signature');
    far.run(0.28 + 0.8);
    expect(live(far, 'tobias.ringOut')).toHaveLength(1);
    expect(dealt(far, edge)).toEqual([]);
    far.run(0.3);
    expect(live(far, 'tobias.ringOut')).toHaveLength(0);
    const end = cues(far, 'tobias.ringOut');
    expect(end).toHaveLength(1);
    expect(-end[0].pos.z).toBeGreaterThan(17);
    expect(-end[0].pos.z).toBeLessThan(19.5);
    expect(dealt(far, edge)[0]).toBeGreaterThan(17);
    expect(dealt(far, edge)[0]).toBeLessThan(25);
    expect(far.sim.hasStatus(edge, Status.Launched)).toBe(true);
  });

  it('pressing again detonates it where it is', () => {
    const r = makeRig();
    const t = r.add('tobias', { pos: v3(0, 0, 0), team: 1 });
    const side = r.add('dummy', { pos: v3(3, 0, -8), team: 2 }); // the orb passes 3 m to its left
    const safe = r.add('dummy', { pos: v3(-6, 0, -8), team: 2 });
    r.tap(t, 'signature');
    r.run(0.4);
    // the slot stays live for the second press
    expect(t.slots.signature.charges).toBe(1);
    expect(live(r, 'tobias.ringOut')).toHaveLength(1);
    r.run(0.2);
    expect(dealt(r, side)).toEqual([]);
    r.tap(t, 'signature');
    // at once, on the press: no second windup to wait for
    expect(live(r, 'tobias.ringOut')).toHaveLength(0);
    r.step(2);
    const got = dealt(r, side);
    expect(got).toHaveLength(1);
    expect(got[0]).toBeGreaterThan(17);
    expect(got[0]).toBeLessThan(25);
    expect(r.sim.hasStatus(side, Status.Launched)).toBe(true);
    expect(dealt(r, safe)).toEqual([]);
    const burst = cues(r, 'tobias.ringOut');
    expect(burst).toHaveLength(1);
    expect(-burst[0].pos.z).toBeGreaterThan(6);
    expect(-burst[0].pos.z).toBeLessThan(10);
    r.run(1.5);
    expect(orbs(r)).toHaveLength(1); // the second press threw nothing
    expect(cues(r, 'tobias.ringOut')).toHaveLength(1);
    expect(r.seen.denied).toHaveLength(0);
  });

  it('has a 7 s cooldown from the throw, however the orb ends', () => {
    const r = makeRig();
    const t = r.add('tobias', { pos: v3(0, 0, 0), team: 1 });
    r.tap(t, 'signature');
    r.run(0.28 + 0.5);
    r.tap(t, 'signature'); // detonate 0.5 s after the throw
    r.run(0.7);
    expect(t.slots.signature.charges).toBe(0);
    const left = t.slots.signature.readyAt - r.sim.time;
    expect(left).toBeGreaterThan(7 - 1.3);
    expect(left).toBeLessThan(7 - 1.1);
    r.tap(t, 'signature');
    expect(r.seen.denied.some((x) => x.slot === 'signature' && x.why === 'cooldown')).toBe(true);
    r.run(left - 0.2);
    expect(t.slots.signature.charges).toBe(0);
    r.run(0.4);
    expect(t.slots.signature.charges).toBe(1);
    // and then a new orb, not a detonation of the old one
    r.tap(t, 'signature');
    r.run(0.4);
    expect(orbs(r)).toHaveLength(2);
    expect(live(r, 'tobias.ringOut')).toHaveLength(1);

    // left alone, the orb's own end starts the same cooldown
    const solo = makeRig();
    const f = solo.add('tobias', { pos: v3(0, 0, 0), team: 1 });
    solo.tap(f, 'signature');
    solo.run(0.28 + 1.2);
    expect(live(solo, 'tobias.ringOut')).toHaveLength(0);
    expect(f.slots.signature.charges).toBe(0);
    const rest = f.slots.signature.readyAt - solo.sim.time;
    expect(rest).toBeGreaterThan(7 - 1.3);
    expect(rest).toBeLessThan(7 - 1.1);
  });
});

describe('Tobias: techniques', () => {
  it('Damper: a 6 m dome for 4 s in which enemy projectiles lose 60% of their speed and damage', () => {
    const r = makeRig();
    const t = r.add('tobias', { pos: v3(0, 0, 0), team: 1 });
    const e = r.add('test.brawler', { pos: v3(0, 0, -12), yaw: Math.PI, team: 2 });
    const friend = r.add('test.brawler', { pos: v3(0, 0, 12), yaw: 0, team: 1 });
    r.tap(t, 'tech1');
    r.run(0.5);
    const domes = live(r, 'tobias.damper');
    expect(domes).toHaveLength(1);
    const dome = domes[0];
    if (dome.kind === 'zone') {
      expect(dome.radius).toBe(6);
      expect(dome.until - dome.born).toBeCloseTo(4, 5);
      expect(dome.pos.x).toBeCloseTo(0, 3);
      expect(dome.pos.z).toBeCloseTo(0, 3);
    }
    expect(cues(r, 'tobias.damper')[0]).toMatchObject({ scale: 6, dur: 4 });

    const bolt = r.sim.spawnProjectile(e, 'test.bolt');
    r.step(6);
    expect(Math.hypot(bolt.vel.x, bolt.vel.y, bolt.vel.z)).toBeCloseTo(30, 3); // still outside
    r.run(0.3);
    expect(bolt.alive).toBe(true);
    expect(Math.hypot(bolt.vel.x, bolt.vel.y, bolt.vel.z)).toBeCloseTo(12, 3);
    r.run(0.6);
    const hit = hitsOn(r, t);
    expect(hit).toHaveLength(1);
    expect(hit[0].damage).toBeCloseTo(8, 3);

    // his side's shots pass untouched
    const own = r.sim.spawnProjectile(friend, 'test.bolt', { dir: v3(0, 0, -1) });
    r.run(0.3);
    expect(Math.hypot(own.vel.x, own.vel.y, own.vel.z)).toBeCloseTo(30, 3);

    expect(t.slots.tech1.charges).toBe(0);
    expect(t.slots.tech1.readyAt - r.sim.time).toBeGreaterThan(11.5);
    r.run(2.6);
    expect(live(r, 'tobias.damper')).toHaveLength(0);
    r.sim.spawnProjectile(e, 'test.bolt');
    r.run(0.6);
    expect(hitsOn(r, t)[1].damage).toBe(20); // the dome is gone
  });

  it('Rally Peal: 25 shield for him and allies within 10 m, and Slowed, Rooted and Chilled shaken off', () => {
    const r = makeRig();
    const t = r.add('tobias', { pos: v3(0, 0, 0), team: 1 });
    const ally = r.add('dummy', { pos: v3(8, 0, 0), team: 1 });
    const farAlly = r.add('dummy', { pos: v3(0, 0, 11.5), team: 1 });
    const enemy = r.add('dummy', { pos: v3(-3, 0, 0), team: 2 });
    const foe = r.add('dummy', { pos: v3(-30, 0, 0), team: 3 });
    const mud = hitSpec(0, 'none', 'neutral', { statuses: [[Status.Slowed, 6, 0.4], [Status.Chilled, 6, 0.3]] });
    for (const f of [t, ally, farAlly, enemy]) r.sim.hit(foe, f, mud);
    r.sim.hit(foe, ally, hitSpec(0, 'none', 'neutral', { statuses: [[Status.Rooted, 1.4], [Status.Blinded, 6]] }));
    r.step(2);
    for (const f of [t, ally, farAlly, enemy]) {
      expect(r.sim.hasStatus(f, Status.Slowed)).toBe(true);
      expect(r.sim.hasStatus(f, Status.Chilled)).toBe(true);
    }
    expect(r.sim.hasStatus(ally, Status.Rooted)).toBe(true);
    r.tap(t, 'tech2');
    r.step(12);
    expect(ally.shield).toBe(0); // 0.28 s windup
    r.run(0.2);
    for (const f of [t, ally]) {
      expect(f.shield).toBe(25);
      expect(r.sim.hasStatus(f, Status.Slowed)).toBe(false);
      expect(r.sim.hasStatus(f, Status.Chilled)).toBe(false);
      expect(r.sim.hasStatus(f, Status.Rooted)).toBe(false);
    }
    expect(r.sim.hasStatus(ally, Status.Blinded)).toBe(true); // not a cure-all
    for (const f of [farAlly, enemy]) {
      expect(f.shield).toBe(0);
      expect(r.sim.hasStatus(f, Status.Slowed)).toBe(true);
      expect(r.sim.hasStatus(f, Status.Chilled)).toBe(true);
    }
    expect(cues(r, 'tobias.rallyPeal')).toHaveLength(1);
    expect(cues(r, 'tobias.rallyPeal')[0].scale).toBe(10);
    expect(cues(r, 'tobias.rallyPealShield').map((c) => c.target).sort()).toEqual([t.id, ally.id].sort());
    expect(t.slots.tech2.charges).toBe(0);
    expect(t.slots.tech2.readyAt - r.sim.time).toBeGreaterThan(12);
    // the shield soaks the next blow
    r.sim.hit(enemy, ally, hitSpec(20, 'impact', 'earth'));
    expect(ally.hp).toBe(ally.maxHp);
    expect(ally.shield).toBe(5);
  });
});

describe('Tobias: mobility', () => {
  it('Sound Barrier: a 9 m lunge on a 9 s cooldown that bowls an enemy 3 m ahead of him for 10', () => {
    const { r, t, d } = duel(8);
    r.tap(t, 'mobility');
    r.step(4);
    expect(t.body.pos.z).toBeCloseTo(0, 2); // 0.1 s windup
    r.run(0.45);
    expect(-t.body.pos.z).toBeGreaterThan(8.6);
    r.run(1.5);
    expect(-t.body.pos.z).toBeLessThan(10.2);
    expect(t.body.mode).toBe(MoveMode.Normal);
    const hit = hitsOn(r, d);
    expect(hit).toHaveLength(1); // once, however long they stay in his way
    expect(hit[0].damage).toBe(10);
    expect(hit[0].ability).toBe('tobias.soundBarrier');
    // shoved straight on: about 3 m, and still in front of him
    const shove = -8 - d.body.pos.z;
    expect(shove).toBeGreaterThan(2.3);
    expect(shove).toBeLessThan(4.2);
    expect(Math.abs(d.body.pos.x)).toBeLessThan(0.4);
    expect(d.body.pos.z).toBeLessThan(t.body.pos.z - 0.5);
    expect(cues(r, 'tobias.soundBarrier')[0]).toMatchObject({ scale: 9 });
    const ab = TOBIAS.abilities.mobility;
    expect(9 / ab.cooldown).toBeGreaterThanOrEqual(0.8);
    expect(9 / ab.cooldown).toBeLessThanOrEqual(1.3);
    expect(t.slots.mobility.charges).toBe(0);
    r.tap(t, 'mobility');
    expect(r.seen.denied.some((x) => x.slot === 'mobility' && x.why === 'cooldown')).toBe(true);
    r.run(6.5);
    expect(t.slots.mobility.charges).toBe(0);
    r.run(0.8);
    expect(t.slots.mobility.charges).toBe(1);
  });

  it('Sound Barrier: someone early in his path is thrown clear to their own side, not trampled', () => {
    const r = makeRig();
    const t = r.add('tobias', { pos: v3(0, 0, 0), team: 1 });
    const left = r.add('dummy', { pos: v3(-0.5, 0, -3), team: 2 });
    const right = r.add('dummy', { pos: v3(0.6, 0, -4.5), team: 2 });
    const friend = r.add('dummy', { pos: v3(0, 0, -6), team: 1 });
    r.tap(t, 'mobility');
    r.run(2);
    expect(dealt(r, left)).toEqual([10]);
    expect(dealt(r, right)).toEqual([10]);
    expect(left.body.pos.x).toBeLessThan(-1.8);
    expect(right.body.pos.x).toBeGreaterThan(1.5);
    expect(-t.body.pos.z).toBeGreaterThan(8.6);
    expect(friend.hp).toBe(friend.maxHp); // allies are not in his way
    expect(Math.abs(friend.body.pos.x)).toBeLessThan(0.5);
  });

  it('Sound Barrier: safe in the air, against a wall, at a cliff edge and in water', () => {
    // in the air, along the aim
    const air = makeRig();
    const a = air.add('tobias', { pos: v3(0, 0, 0) });
    air.sim.teleport(a, v3(0, 10, 0), false);
    face(a, 0, 0.5);
    air.tap(a, 'mobility');
    air.run(0.45);
    expect(a.body.pos.y).toBeGreaterThan(12.5);
    expect(-a.body.pos.z).toBeGreaterThan(6.5);
    air.run(4);
    expect(a.body.grounded).toBe(true);
    expect(a.hp).toBe(225);

    // into the stone wall: he stops at it, unhurt and free to move
    const wall = makeRig();
    const w = wall.add('tobias', { pos: v3(0, 0, WALL_Z + 3.5) });
    wall.tap(w, 'mobility');
    wall.run(1.2);
    expect(w.body.pos.z).toBeGreaterThan(WALL_Z + 0.5);
    expect(w.body.pos.z).toBeLessThan(WALL_Z + 1.8);
    expect(w.hp).toBe(225);
    expect(w.body.mode).toBe(MoveMode.Normal);
    w.intent.move.moveY = -1;
    wall.run(0.6);
    expect(w.body.pos.z).toBeGreaterThan(WALL_Z + 2);

    // toward a deep drop he stops at the brink
    const cliff = makeRig();
    const c = cliff.add('tobias', { pos: v3(CHASM.x - 20 - 4.5, 0, 0), yaw: -Math.PI / 2 });
    cliff.tap(c, 'mobility');
    cliff.run(1.5);
    expect(c.body.pos.x).toBeGreaterThan(CHASM.x - 20 - 2.5);
    expect(c.body.pos.x).toBeLessThan(CHASM.x - 20);
    expect(c.body.grounded).toBe(true);
    expect(c.body.pos.y).toBeCloseTo(0, 1);
    expect(cues(cliff, 'tobias.soundBarrier')[0].scale).toBeLessThan(5);
    // standing right on it there is nowhere to go: he stays, and gets the lunge back in a second
    cliff.run(9);
    const x = c.body.pos.x;
    cliff.tap(c, 'mobility');
    cliff.run(0.9);
    expect(c.body.pos.x).toBeCloseTo(x, 0);
    expect(c.body.grounded).toBe(true);
    expect(c.slots.mobility.charges).toBe(0);
    cliff.run(0.5);
    expect(c.slots.mobility.charges).toBe(1);
    // but along the rim it runs its full length
    face(c, 0);
    cliff.tap(c, 'mobility');
    cliff.run(1);
    expect(-c.body.pos.z).toBeGreaterThan(8.6);
    expect(c.hp).toBe(225);

    // in deep water
    const pool = makeRig();
    const p = pool.add('tobias', { pos: v3(POOL.x - 6, 0, 0) });
    pool.sim.teleport(p, v3(POOL.x - 6, -1.4, 0), false);
    pool.run(0.5);
    expect(p.body.swimming).toBe(true);
    face(p, -Math.PI / 2);
    pool.tap(p, 'mobility');
    pool.run(1.5);
    expect(p.body.pos.x).toBeGreaterThan(POOL.x - 6 + 5);
    expect(p.alive).toBe(true);
    expect(p.hp).toBe(225);
    expect(Number.isFinite(p.body.pos.y)).toBe(true);

    // Rooted: the press is refused and nothing is spent
    const root = makeRig();
    const f = root.add('tobias', { pos: v3(0, 0, 0) });
    root.sim.addStatus(f, f, Status.Rooted, 1);
    root.tap(f, 'mobility');
    expect(f.slots.mobility.charges).toBe(1);
    expect(root.seen.denied.some((x) => x.slot === 'mobility')).toBe(true);
  });
});

describe('Tobias: guard and passive', () => {
  it('Standing Wave: frontal projectiles are deflected for nothing', () => {
    const r = makeRig();
    const t = r.add('tobias', { pos: v3(0, 0, 0), team: 1 });
    const e = r.add('test.brawler', { pos: v3(0, 0, -8), yaw: Math.PI, team: 2 });
    r.press(t, 'guard');
    r.run(0.4);
    expect(t.guarding).toBe(true);
    r.sim.spawnProjectile(e, 'test.bolt');
    r.run(0.6);
    const front = r.seen.hit.find((h) => h.victim === t.id)!;
    expect(front.damage).toBe(0);
    expect(front.blocked).toBe(20);
    expect(front.flags & HitFlag.Blocked).toBeTruthy();
    expect(t.hp).toBe(225);
    expect(t.body.pos.z).toBeCloseTo(0, 1);
    const ping = cues(r, 'tobias.standingWave');
    expect(ping).toHaveLength(1);
    expect(ping[0]).toMatchObject({ scale: 20, target: e.id });
    expect(ping[0].dir.z).toBeCloseTo(-1, 3); // toward the shooter

    // other blows from the front are an ordinary guard
    r.sim.hit(e, t, hitSpec(20, 'impact', 'earth', { melee: true }));
    expect(t.hp).toBeCloseTo(225 - 20 * (1 - TUNING.guardReduction), 5);
    // from behind there is no wave
    const back = r.add('test.brawler', { pos: v3(0, 0, 8), yaw: 0, team: 2 });
    const hp = t.hp;
    r.sim.spawnProjectile(back, 'test.bolt');
    r.run(0.6);
    expect(t.hp).toBe(hp - 20);
  });

  it('Standing Wave: enemies in front are held 3 m away while he guards', () => {
    const r = makeRig();
    const t = r.add('tobias', { pos: v3(0, 0, 0), team: 1 });
    const e = r.add('test.brawler', { pos: v3(0, 0, -8), yaw: Math.PI, team: 2 });
    const friend = r.add('test.brawler', { pos: v3(3, 0, -8), yaw: Math.PI, team: 1 });
    const sneak = r.add('test.brawler', { pos: v3(0, 0, 8), yaw: 0, team: 2 });
    // a quick tap of the guard (a Turn attempt) raises no wave
    r.press(t, 'guard');
    r.run(0.2);
    r.release(t, 'guard');
    r.run(0.4);
    expect(r.seen.entitySpawn.filter((x) => x.arch === 'tobias.standingWave')).toHaveLength(0);
    r.press(t, 'guard');
    r.run(0.5);
    expect(live(r, 'tobias.standingWave')).toHaveLength(1);
    for (const f of [e, friend, sneak]) { f.intent.move.moveY = 1; f.intent.move.sprint = true; }
    lookAt(friend, t.body.pos);
    let closest = 99, friendClosest = 99, sneakClosest = 99;
    for (let i = 0; i < 240; i++) {
      r.step();
      closest = Math.min(closest, -e.body.pos.z);
      friendClosest = Math.min(friendClosest, Math.hypot(friend.body.pos.x, friend.body.pos.z));
      sneakClosest = Math.min(sneakClosest, Math.hypot(sneak.body.pos.x, sneak.body.pos.z));
    }
    expect(closest).toBeGreaterThan(2.5);
    expect(-e.body.pos.z).toBeGreaterThan(2.8);
    expect(-e.body.pos.z).toBeLessThan(3.4);
    expect(e.hp).toBe(e.maxHp); // held, not hurt
    // allies walk through it, and it does nothing behind him
    expect(friendClosest).toBeLessThan(1.5);
    expect(sneakClosest).toBeLessThan(1.5);
    // someone already close is leaned back out
    r.place(e, 0, -1.5);
    e.intent.move.moveY = 0;
    r.run(1);
    expect(-e.body.pos.z).toBeGreaterThan(2.8);
    expect(live(r, 'tobias.standingWave')).toHaveLength(1);

    // the moment he lowers his hands it is gone
    e.intent.move.moveY = 1;
    r.release(t, 'guard');
    r.step(3);
    expect(live(r, 'tobias.standingWave')).toHaveLength(0);
    r.run(1.5);
    expect(-e.body.pos.z).toBeLessThan(2);
  });

  it('Resonance: an enemy he throws into a wall takes 20 more', () => {
    const r = makeRig();
    const t = r.add('tobias', { pos: v3(0, 0, WALL_Z + 5), team: 1 });
    const d = r.add('dummy', { pos: v3(0, 0, WALL_Z + 3), yaw: Math.PI, team: 2 });
    r.hold(t, 'strike', 1.6);
    r.run(3);
    const hits = hitsOn(r, d);
    expect(hits).toHaveLength(3);
    expect(hits[0].ability).toBe('tobias.toll');
    expect(hits[1].flags & HitFlag.World).toBeTruthy(); // the wall itself
    expect(hits[2].ability).toBe('tobias.resonance');
    expect(hits[2].damage).toBe(20);
    expect(hits[2].attacker).toBe(t.id);
    const ring = cues(r, 'tobias.resonance');
    expect(ring).toHaveLength(1);
    expect(ring[0]).toMatchObject({ scale: 20, target: d.id });
    expect(ring[0].pos.z).toBeLessThan(WALL_Z + 2); // at the wall
    expect(d.hp).toBeGreaterThan(d.maxHp - 110); // a wall combo, not a knock-out

    // guarding does not save them from the wall
    const g = makeRig();
    const tg = g.add('tobias', { pos: v3(0, 0, WALL_Z + 5), team: 1 });
    const e = g.add('test.brawler', { pos: v3(0, 0, WALL_Z + 3), yaw: Math.PI, team: 2 });
    g.sim.hit(tg, e, hitSpec(1, 'gust', 'air', { knock: 30 }));
    g.press(e, 'guard');
    g.run(1.5);
    expect(g.seen.hit.filter((h) => h.ability === 'tobias.resonance').map((h) => h.damage)).toEqual([20]);
  });

  it('Resonance: only for crashes he caused, and only real ones', () => {
    // open ground: thrown just as hard, nothing to hit
    const open = duel(2);
    open.r.hold(open.t, 'strike', 1.6);
    open.r.run(3);
    expect(hitsOn(open.r, open.d)).toHaveLength(1);
    expect(cues(open.r, 'tobias.resonance')).toHaveLength(0);

    // someone else throws his enemy into the wall
    const r = makeRig();
    const t = r.add('tobias', { pos: v3(6, 0, WALL_Z + 6), team: 1 });
    const other = r.add('test.brawler', { pos: v3(0, 0, WALL_Z + 5), team: 1 });
    const d = r.add('dummy', { pos: v3(0, 0, WALL_Z + 3), yaw: Math.PI, team: 2 });
    r.sim.hit(other, d, hitSpec(5, 'impact', 'earth', { knock: 30 }));
    r.run(1.5);
    expect(r.seen.hit.some((h) => h.victim === d.id && (h.flags & HitFlag.World) !== 0)).toBe(true);
    expect(cues(r, 'tobias.resonance')).toHaveLength(0);
    expect(t.stats.damageDealt).toBe(0);

    // a gentle push against the wall is no crash
    const soft = makeRig();
    const ts = soft.add('tobias', { pos: v3(0, 0, WALL_Z + 4), team: 1 });
    const ds = soft.add('dummy', { pos: v3(0, 0, WALL_Z + 1.5), yaw: Math.PI, team: 2 });
    soft.tap(ts, 'strike');
    soft.run(1.5);
    expect(hitsOn(soft, ds)).toHaveLength(1);
    expect(cues(soft, 'tobias.resonance')).toHaveLength(0);
  });

  it('Resonance and Standing Wave reach an enemy simulated on another client', () => {
    const c = makeCluster(2);
    const [t0] = c.add('tobias', 0, { pos: v3(0, 0, WALL_Z + 5), team: 1 });
    const [, v1] = c.add('test.brawler', 1, { pos: v3(0, 0, WALL_Z + 3), yaw: Math.PI, team: 2 });
    c.run(0.5);
    t0.intent.strike = true;
    c.run(1.6);
    t0.intent.strike = false;
    c.run(2);
    const seen = c.clients[1].seen.hit.filter((h) => h.victim === v1.id && h.damage > 0);
    expect(seen.map((h) => h.ability)).toContain('tobias.toll');
    expect(seen.some((h) => (h.flags & HitFlag.World) !== 0)).toBe(true);
    expect(seen.filter((h) => h.ability === 'tobias.resonance').map((h) => h.damage)).toEqual([20]);

    // the wave: he guards on his client, the other walks into it on theirs
    const w = makeCluster(2);
    const [g0] = w.add('tobias', 0, { pos: v3(0, 0, 0), team: 1 });
    const [, e1] = w.add('test.brawler', 1, { pos: v3(0, 0, -8), yaw: Math.PI, team: 2 });
    w.run(0.3);
    g0.intent.guard = true;
    w.run(0.5);
    e1.intent.move.moveY = 1;
    e1.intent.move.sprint = true;
    w.run(4);
    expect(-e1.body.pos.z).toBeGreaterThan(2.7);
    expect(-e1.body.pos.z).toBeLessThan(3.6);
    g0.intent.guard = false;
    w.run(2);
    expect(-e1.body.pos.z).toBeLessThan(2);
  });
});

describe('Tobias: ultimate', () => {
  it('Grand Peal: needs a full meter and gives a full second of warning', () => {
    const { r, t, d } = duel(3);
    t.ult = 99;
    r.tap(t, 'ultimate');
    expect(r.seen.denied.some((x) => x.slot === 'ultimate' && x.why === 'ult')).toBe(true);
    r.run(1.5);
    expect(dealt(r, d)).toEqual([]);

    t.ult = 100;
    r.tap(t, 'ultimate');
    const tell = cues(r, 'telegraph.circle');
    expect(tell).toHaveLength(1);
    expect(tell[0]).toMatchObject({ scale: 14, dur: 1, target: t.id });
    expect(tell[0].pos.y).toBeCloseTo(0, 3);
    expect(cues(r, 'tobias.grandPeal')).toHaveLength(1);
    // rooted under the bell
    t.intent.move.moveY = 1;
    r.step(56);
    t.intent.move.moveY = 0;
    expect(Math.abs(t.body.pos.z)).toBeLessThan(0.3);
    expect(dealt(r, d)).toEqual([]); // 0.93 s in: not yet
    expect(t.ult).toBeGreaterThan(99); // and the meter is only spent on the strike
    r.step(6);
    expect(dealt(r, d)).toHaveLength(1);
    expect(t.ult).toBeLessThan(20);
    expect(t.stats.ultsUsed).toBe(1);
    expect(cues(r, 'tobias.grandPealStrike')).toHaveLength(1);
    // shocked out of the windup, the bell never falls and the meter is kept
    const s = duel(3);
    s.t.ult = 100;
    s.r.tap(s.t, 'ultimate');
    s.r.run(0.5);
    s.r.sim.hit(s.d, s.t, hitSpec(10, 'impact', 'earth', { statuses: [[Status.Shocked, 0.5]] }));
    s.r.run(1.5);
    expect(dealt(s.r, s.d)).toEqual([]);
    expect(cues(s.r, 'tobias.grandPealStrike')).toHaveLength(0);
    expect(s.t.ult).toBeGreaterThan(99);
  });

  it('Grand Peal: 70 fading over 14 m, a Launch of about a second, and enemy constructs destroyed', () => {
    const r = makeRig();
    const t = r.add('tobias', { pos: v3(0, 0, 0), team: 1 });
    const near = r.add('dummy', { pos: v3(0, 0, -1.5), team: 2 });
    const mid = r.add('dummy', { pos: v3(7, 0, 0), team: 2 });
    const rim = r.add('dummy', { pos: v3(0, 0, 13), team: 2 });
    const out = r.add('dummy', { pos: v3(-15.5, 0, 0), team: 2 });
    const friend = r.add('dummy', { pos: v3(-3, 0, 0), team: 1 });
    const wall = r.sim.spawnConstruct(mid, 'test.wall', v3(0, 0, -9), {})!;
    const dome = r.sim.spawnConstruct(mid, 'test.dome', v3(-8, 0, -6), {})!;
    const mine = r.sim.spawnConstruct(friend, 'test.wall', v3(4, 0, 8), {})!;
    r.run(0.5);
    t.ult = 100;
    r.tap(t, 'ultimate');
    r.run(1.05);
    const a = hitsOn(r, near)[0];
    expect(a.damage).toBeGreaterThan(65);
    expect(a.damage).toBeLessThanOrEqual(70);
    expect(a.weight).toBe('ult');
    expect(a.ability).toBe('tobias.grandPeal');
    expect(dealt(r, mid)[0]).toBeGreaterThan(54);
    expect(dealt(r, mid)[0]).toBeLessThan(58);
    expect(dealt(r, rim)[0]).toBeGreaterThan(42);
    expect(dealt(r, rim)[0]).toBeLessThan(46);
    expect(dealt(r, out)).toEqual([]);
    expect(friend.hp).toBe(friend.maxHp);
    for (const f of [near, mid, rim]) expect(r.sim.hasStatus(f, Status.Launched)).toBe(true);
    const air = airTime(r, near, 2.5);
    expect(air).toBeGreaterThan(0.9);
    expect(air).toBeLessThan(1.25);
    expect(air).toBeLessThanOrEqual(TUNING.hardCcMax);
    // thrown up and outward
    expect(-near.body.pos.z).toBeGreaterThan(2.5);
    expect(mid.body.pos.x).toBeGreaterThan(8);
    // every enemy construct in reach, whatever its health; his side's stand
    expect(wall.alive).toBe(false);
    expect(dome.alive).toBe(false);
    expect(mine.alive).toBe(true);
    // never a one-shot, even on the lightest fighter
    expect(a.damage).toBeLessThan(175 * 0.5);
    // and a clean launch is not a crash
    expect(cues(r, 'tobias.resonance')).toHaveLength(0);
  });
});

describe('Tobias: balance and robustness', () => {
  it('defeats a 200-health target in 4–9 s with sensible play', () => {
    const { r, t, d } = duel(4);
    const hp0 = d.hp;
    let time = 0;
    const tick = (): void => { r.step(); time += DT; };
    // open with a full Toll, lunge after the target, then keep clapping and ring it out when the orb is up
    t.intent.strike = true;
    for (let i = 0; i < 92; i++) tick();
    t.intent.strike = false;
    while (hp0 - d.hp < 200 && time < 15) {
      lookAt(t, d.body.pos);
      const dist = Math.hypot(d.body.pos.x - t.body.pos.x, d.body.pos.z - t.body.pos.z);
      t.intent.move.moveY = dist > 5 ? 1 : 0;
      t.intent.move.sprint = dist > 5;
      const free = t.action === null;
      t.intent.mobility = free && dist > 8 && t.slots.mobility.charges > 0;
      t.intent.signature = free && !t.intent.mobility && dist < 12 && t.slots.signature.charges > 0 && !(t.vars['tobias.orb'] > 0);
      t.intent.strike = free && !t.intent.mobility && !t.intent.signature && dist < 7.5;
      tick();
    }
    expect(hp0 - d.hp).toBeGreaterThanOrEqual(200);
    expect(time).toBeGreaterThanOrEqual(4);
    expect(time).toBeLessThanOrEqual(9);
  });

  it('ability damage sits at or under the 20–35 frame: he moves people more than he hurts them', () => {
    const r = makeRig();
    const t = r.add('tobias', { pos: v3(0, 0, 0), team: 1 });
    const d = r.add('dummy', { pos: v3(0, 0, -3), yaw: Math.PI, team: 2 });
    const buttons: Button[] = ['signature', 'tech1', 'tech2', 'mobility'];
    for (const b of buttons) {
      r.place(t, 0, 0);
      r.place(d, 0, -3);
      face(t, 0);
      r.tap(t, b);
      r.run(2);
    }
    const got = dealt(r, d).sort((x, y) => x - y);
    expect(got).toEqual([10, 25]); // Sound Barrier and Ring Out; Damper and Rally Peal hurt nobody
  });

  it('every move is harmless to use with no target, at a cliff edge, against a wall and in the air', () => {
    const spots: { name: string; pos: [number, number, number]; yaw: number; air: boolean }[] = [
      { name: 'open ground', pos: [0, 0, 0], yaw: 0, air: false },
      { name: 'cliff edge', pos: [CHASM.x - 20.5, 0, 0], yaw: -Math.PI / 2, air: false },
      { name: 'wall', pos: [0, 0, WALL_Z + 1.2], yaw: 0, air: false },
      { name: 'airborne', pos: [0, 15, 30], yaw: 0, air: true },
      { name: 'water', pos: [POOL.x, -1.4, 0], yaw: 0, air: true },
    ];
    const moves: { b: Button; hold: number; again?: boolean }[] = [
      { b: 'strike', hold: 0 }, { b: 'strike', hold: 1.7 }, { b: 'signature', hold: 0 }, { b: 'signature', hold: 0, again: true },
      { b: 'tech1', hold: 0 }, { b: 'tech2', hold: 0 }, { b: 'mobility', hold: 0 }, { b: 'guard', hold: 0.6 }, { b: 'ultimate', hold: 0 },
    ];
    for (const spot of spots) {
      for (const mv of moves) {
        const r = makeRig();
        const t = r.add('tobias', { pos: v3(spot.pos[0], 0, spot.pos[2]), yaw: spot.yaw });
        if (spot.air) r.sim.teleport(t, v3(spot.pos[0], spot.pos[1], spot.pos[2]), false);
        t.ult = 100;
        if (mv.hold > 0) r.hold(t, mv.b, mv.hold); else r.tap(t, mv.b);
        r.run(0.6);
        if (mv.again) r.tap(t, mv.b);
        r.run(5);
        const where = `${mv.b}${mv.hold > 0 ? ' (held)' : ''}${mv.again ? ' (twice)' : ''} @ ${spot.name}`;
        expect(t.alive, where).toBe(true);
        expect(t.hp, where).toBe(225);
        const p = t.body.pos;
        expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z), where).toBe(true);
        expect(p.y, where).toBeGreaterThan(-4); // never at the bottom of the chasm
        expect(t.body.mode, where).toBe(MoveMode.Normal);
        expect(live(r, 'tobias.standingWave'), where).toHaveLength(0);
        expect(errors.mock.calls.length, where).toBe(0);
      }
    }
  });
});
