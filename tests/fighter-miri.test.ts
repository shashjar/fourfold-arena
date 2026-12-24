// Miri Sandoval: every slot does what its text says, sits inside the balance frame and is safe to use anywhere.

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { v3 } from '../src/core/math';
import {
  defineFighter, defineProjectile, defineZone, fighterDef, hasProjectile, hasZone, HitFlag, hitSpec, ICON_IDS, playableFighters,
  Status, TUNING, type Entity, type SimFighter,
} from '../src/sim';
import { MoveMode } from '../src/sim/physics/api';
import { MIRI } from '../src/sim/fighters/miri';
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

/** Miri at the origin looking down −Z at a dummy `dist` metres away. */
function duel(dist = 6): { r: Rig; m: SimFighter; d: SimFighter } {
  const r = makeRig();
  const m = r.add('miri', { pos: v3(0, 0, 0), team: 1 });
  const d = r.add('dummy', { pos: v3(0, 0, -dist), yaw: Math.PI, team: 2 });
  return { r, m, d };
}

/** Click the strike button as fast as the chain allows. */
function slice(r: Rig, f: SimFighter, seconds: number): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    f.intent.strike = f.action === null;
    r.step();
  }
  f.intent.strike = false;
}

const live = (r: Rig, arch: string): Entity[] => [...r.sim.entities.values()].filter((e) => e.alive && e.arch === arch);
const dealt = (r: Rig, victim: SimFighter): number[] => r.seen.hit.filter((h) => h.victim === victim.id && h.damage > 0).map((h) => h.damage);
const cues = (r: Rig, name: string) => r.seen.cue.filter((c) => c.name === name);
const flying = (f: SimFighter): boolean => f.vars['miri.kite'] > 0;

function takeOff(r: Rig, m: SimFighter): void {
  m.ult = 100;
  r.tap(m, 'ultimate');
  r.run(1);
}

describe('Miri: definition', () => {
  it('is registered once, with her roster identity', () => {
    expect(fighterDef('miri')).toBe(MIRI);
    expect(playableFighters()).toContain(MIRI);
    expect(() => defineFighter(MIRI)).toThrow();
    expect(MIRI).toMatchObject({
      id: 'miri', name: 'Miri Sandoval', title: 'Loose Thread', school: 'Galecaller', faction: 'Ashen Court', element: 'air',
      difficulty: 2, maxHp: 175, colors: [0x7fe3c4, 0xf25f8b, 0xf7f3e8], quote: 'Was that yours? Sorry. Was.',
    });
    expect(MIRI.role.toLowerCase()).toContain('skirmisher');
    expect(MIRI.bio.split(/(?<=[.!?])\s+/)).toHaveLength(2);
    expect(MIRI.move).toMatchObject({ airJumps: 1, glideSpeed: 9 });
    for (const arch of ['miri.paperCut', 'miri.kiteCut', 'miri.galePalm']) {
      expect(hasProjectile(arch)).toBe(true);
      expect(() => defineProjectile({ arch, element: 'air', speed: 20, radius: 0.2, life: 1, hit: hitSpec(1, 'gust', 'air') })).toThrow();
    }
    for (const arch of ['miri.kiteLine', 'miri.pickpocket']) {
      expect(hasZone(arch)).toBe(true);
      expect(() => defineZone({ arch, element: 'air', verb: 'none', radius: 1, height: 1, life: 1 })).toThrow();
    }
  });

  it('gives every ability a name, one sentence of text, an icon, poses and ai hints, inside the kit rules', () => {
    const ids = new Set<string>();
    for (const slot of ABILITY_SLOTS) {
      const ab = MIRI.abilities[slot];
      expect(ab.slot).toBe(slot);
      expect(ab.id.startsWith('miri.')).toBe(true);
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
    for (const part of [MIRI.guard, MIRI.passive]) {
      expect(part.name.length).toBeGreaterThan(2);
      expect(part.text.length).toBeGreaterThan(30);
    }
    expect(ICON_IDS).toContain(MIRI.guard.icon);

    const { strike, heavy, signature, tech1, tech2, ultimate } = MIRI.abilities;
    expect(strike.steps.length).toBeGreaterThanOrEqual(2);
    expect(strike.steps.length).toBeLessThanOrEqual(4);
    for (const st of strike.steps) {
      expect(st.windup).toBeGreaterThanOrEqual(0.08);
      expect(st.windup).toBeLessThanOrEqual(0.2);
    }
    expect(heavy.hold).toBeDefined();
    expect(heavy.steps[0].windup).toBeGreaterThanOrEqual(0.3);
    for (const ab of [signature, tech1, tech2, ultimate]) expect(ab.steps[0].windup).toBeGreaterThanOrEqual(0.28);
  });
});

describe('Miri: strike and heavy', () => {
  it('Paper Cuts: 7, 7, 12 at 55 m/s, out to 14 m with falloff', () => {
    const { r, m, d } = duel(5);
    for (let i = 0; i < 3; i++) {
      r.tap(m, 'strike');
      r.run(0.3);
    }
    expect(dealt(r, d)).toEqual([7, 7, 12]);
    const shots = r.seen.entitySpawn.filter((e) => e.arch === 'miri.paperCut');
    expect(shots).toHaveLength(3);
    expect(shots.map((s) => s.charge)).toEqual([0, 0, 1]);
    for (const s of shots) if (s.kind === 'proj') expect(Math.hypot(s.vel.x, s.vel.y, s.vel.z)).toBeCloseTo(55, 5);
    // a light push away from her
    expect(d.body.pos.z).toBeLessThan(-5.2);
    expect(d.body.pos.z).toBeGreaterThan(-8);

    const far = duel(13);
    far.r.tap(far.m, 'strike');
    far.r.run(0.6);
    const weak = dealt(far.r, far.d);
    expect(weak).toHaveLength(1);
    expect(weak[0]).toBeLessThan(6);
    expect(weak[0]).toBeGreaterThan(4);

    const out = duel(15.5);
    out.r.tap(out.m, 'strike');
    out.r.run(0.6);
    expect(dealt(out.r, out.d)).toEqual([]);
  });

  it('Paper Cuts: 30–38 damage per second for 4 Breath a slice', () => {
    const r = makeRig();
    // the dummy stands against the stone wall so the slices do not walk it out of range
    const m = r.add('miri', { pos: v3(0, 0, WALL_Z + 6), team: 1 });
    const d = r.add('dummy', { pos: v3(0, 0, WALL_Z + 1), yaw: Math.PI, team: 2 });
    slice(r, m, 4.8);
    r.run(0.4);
    const dps = (d.maxHp - d.hp) / 4.8;
    expect(dps).toBeGreaterThanOrEqual(30);
    expect(dps).toBeLessThanOrEqual(38);
    expect(dps * 1.15).toBeLessThanOrEqual(38); // airborne, with her passive
    expect(m.breath).toBeCloseTo(TUNING.breathMax - 18 * 4, 3);
  });

  it('Gale Palm: charges 20 → 40, costs heavy Breath and blows the target far back', () => {
    const { r, m, d } = duel(6);
    r.hold(m, 'strike', 1);
    r.step(2);
    expect(m.breath).toBeCloseTo(TUNING.breathMax - TUNING.heavyBreath, 3);
    const shot = r.seen.entitySpawn.find((e) => e.arch === 'miri.galePalm');
    expect(shot && shot.kind === 'proj' ? Math.hypot(shot.vel.x, shot.vel.y, shot.vel.z) : 0).toBeCloseTo(50, 5);
    r.run(2);
    expect(dealt(r, d)).toEqual([40]);
    expect(r.seen.hit[0].weight).toBe('heavy');
    const pushed = -6 - d.body.pos.z;
    expect(pushed).toBeGreaterThan(5);
    expect(pushed).toBeLessThan(11);
    expect(Math.abs(d.body.pos.x)).toBeLessThan(0.5);

    // the shortest hold is the weakest palm
    const quick = duel(6);
    quick.r.hold(quick.m, 'strike', 0.3);
    quick.r.run(2);
    const low = dealt(quick.r, quick.d);
    expect(low).toHaveLength(1);
    expect(low[0]).toBeGreaterThanOrEqual(20);
    expect(low[0]).toBeLessThan(22);
    expect(-6 - quick.d.body.pos.z).toBeLessThan(pushed);

    // a quick click is a strike, never a heavy
    expect(MIRI.abilities.heavy.steps[0].windup).toBeGreaterThanOrEqual(0.3);
  });

  it('Gale Palm breaks a tired guard', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0), team: 1 });
    const e = r.add('test.brawler', { pos: v3(0, 0, -6), yaw: Math.PI, team: 2 });
    r.press(e, 'guard');
    r.run(0.4);
    expect(e.guarding).toBe(true);
    e.breath = 25;
    r.hold(m, 'strike', 1);
    r.run(0.6);
    const hit = r.seen.hit.find((h) => h.victim === e.id);
    expect(hit).toBeDefined();
    expect(hit!.flags & HitFlag.Blocked).toBeTruthy();
    expect(hit!.flags & HitFlag.GuardBroken).toBeTruthy();
  });
});

describe('Miri: abilities', () => {
  it('Thermal: lifts her 6 m and Launches adjacent enemies for 0.8 s, on a 6 s cooldown', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0), team: 1 });
    const near = r.add('dummy', { pos: v3(1.6, 0, 0), team: 2 });
    const away = r.add('dummy', { pos: v3(0, 0, -5), team: 2 });
    r.tap(m, 'signature');
    r.step(10);
    expect(dealt(r, near)).toEqual([]); // still winding up (0.28 s)
    let top = 0, nearTop = 0, launched = 0;
    for (let i = 0; i < 180; i++) {
      r.step();
      top = Math.max(top, m.body.pos.y);
      nearTop = Math.max(nearTop, near.body.pos.y);
      if (r.sim.hasStatus(near, Status.Launched)) launched += DT;
    }
    expect(top).toBeGreaterThan(5.6);
    expect(top).toBeLessThan(6.4);
    expect(dealt(r, near)).toEqual([14]);
    expect(dealt(r, away)).toEqual([]);
    expect(nearTop).toBeGreaterThan(1.2);
    expect(launched).toBeGreaterThan(0.6);
    expect(launched).toBeLessThanOrEqual(TUNING.hardCcMax);
    expect(cues(r, 'miri.thermal')).toHaveLength(1);
    expect(m.breath).toBe(TUNING.breathMax);

    // cooldown
    expect(m.slots.signature.charges).toBe(0);
    r.tap(m, 'signature');
    expect(r.seen.denied.some((x) => x.slot === 'signature' && x.why === 'cooldown')).toBe(true);
    r.run(2.9);
    expect(m.slots.signature.charges).toBe(0);
    r.run(0.4);
    expect(m.slots.signature.charges).toBe(1); // 6 s after the release

    // in the air it lifts just the same
    r.sim.teleport(m, v3(20, 10, 20), false);
    r.tap(m, 'signature');
    top = 0;
    for (let i = 0; i < 120; i++) { r.step(); top = Math.max(top, m.body.pos.y); }
    expect(top).toBeGreaterThan(13);
  });

  it('Kite Line: a 15 m lane for 5 s that hastens her and her allies by 40%, not her enemies', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0), team: 1 });
    const ally = r.add('dummy', { pos: v3(0.5, 0, -13), team: 1 });
    const beside = r.add('dummy', { pos: v3(4, 0, -7), team: 1 }); // inside the circle, outside the 4 m wide lane
    const beyond = r.add('dummy', { pos: v3(0, 0, -16.5), team: 1 });
    const enemy = r.add('dummy', { pos: v3(-0.5, 0, -6), team: 2 });
    r.tap(m, 'tech1');
    r.run(0.5);
    const lanes = live(r, 'miri.kiteLine');
    expect(lanes).toHaveLength(1);
    const lane = lanes[0];
    expect(lane.kind).toBe('zone');
    if (lane.kind === 'zone') {
      expect(lane.radius * 2).toBeCloseTo(15, 5);
      expect(lane.until - lane.born).toBeCloseTo(5, 5);
      expect(lane.pos.z).toBeCloseTo(-7.5, 3);
      expect(lane.yaw).toBeCloseTo(0, 5);
    }
    expect(r.sim.hasStatus(m, Status.Hasted)).toBe(true);
    expect(m.statuses[Status.Hasted].mag).toBeCloseTo(0.4, 5);
    expect(r.sim.hasStatus(ally, Status.Hasted)).toBe(true);
    expect(ally.statuses[Status.Hasted].mag).toBeCloseTo(0.4, 5);
    expect(r.sim.hasStatus(beside, Status.Hasted)).toBe(false);
    expect(r.sim.hasStatus(beyond, Status.Hasted)).toBe(false);
    expect(r.sim.hasStatus(enemy, Status.Hasted)).toBe(false);

    // she runs faster along it
    m.intent.move.moveY = 1;
    r.run(0.5);
    expect(Math.hypot(m.body.vel.x, m.body.vel.z)).toBeCloseTo(5.9 * 1.4, 1);
    m.intent.move.moveY = 0;

    expect(m.slots.tech1.charges).toBe(0);
    expect(m.slots.tech1.readyAt - r.sim.time).toBeGreaterThan(8.5);
    r.run(5);
    expect(live(r, 'miri.kiteLine')).toHaveLength(0);
    expect(r.sim.hasStatus(ally, Status.Hasted)).toBe(false);
  });

  it('Kite Line: sweeps a glider along and can be strung in the air', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0), team: 1 });
    r.sim.teleport(m, v3(0, 12, 0), false);
    r.tap(m, 'tech1');
    r.run(0.4);
    const lane = live(r, 'miri.kiteLine')[0];
    expect(lane).toBeDefined();
    expect(lane.pos.y).toBeGreaterThan(8); // strung where she was, not on the ground
    m.intent.move.jump = true;
    r.run(1);
    expect(m.body.mode).toBe(MoveMode.Glide);
    expect(Math.hypot(m.body.vel.x, m.body.vel.z)).toBeGreaterThan(10); // faster than her 9 m/s glide
    m.intent.move.jump = false;
    r.run(4);
    expect(m.alive).toBe(true);
    expect(m.hp).toBe(175);
  });

  it('Pickpocket: yanks toward her for 12, strips shields and steals 8% ultimate, on a 12 s cooldown', () => {
    const { r, m, d } = duel(7.5);
    const behind = r.add('dummy', { pos: v3(0, 0, 5), team: 2 });
    r.sim.addShield(d, d, 30);
    d.ult = 50;
    behind.ult = 50;
    r.tap(m, 'tech2');
    r.step(10);
    expect(d.shield).toBe(30); // still winding up
    r.run(2);
    expect(d.shield).toBe(0);
    expect(dealt(r, d)).toEqual([12]);
    expect(d.hp).toBe(d.maxHp - 12);
    // dragged about 3.5 m straight toward her, and not through her
    expect(d.body.pos.z).toBeGreaterThan(-5);
    expect(d.body.pos.z).toBeLessThan(-1);
    expect(Math.abs(d.body.pos.x)).toBeLessThan(0.3);
    // 8% changes hands (on top of the usual trickle for damage and time)
    expect(m.ult).toBeGreaterThan(9);
    expect(m.ult).toBeLessThan(11);
    expect(d.ult).toBeGreaterThan(42);
    expect(d.ult).toBeLessThan(44);
    expect(behind.ult).toBeGreaterThan(50); // not in the cone
    expect(dealt(r, behind)).toEqual([]);
    expect(cues(r, 'miri.pickpocketTake').map((c) => c.target)).toEqual([d.id]);
    expect(m.slots.tech2.charges).toBe(0);
    expect(m.slots.tech2.readyAt - r.sim.time).toBeGreaterThan(9);

    // close targets are drawn in, never thrown past her
    for (const dist of [2, 3.5, 5]) {
      const c = duel(dist);
      c.r.tap(c.m, 'tech2');
      c.r.run(2);
      expect(c.d.body.pos.z).toBeLessThan(-0.9);
      expect(c.d.body.pos.z).toBeGreaterThanOrEqual(-dist - 0.01);
    }
  });

  it('Pickpocket: the theft reaches a victim simulated on another client', () => {
    const c = makeCluster(2);
    const [m0] = c.add('miri', 0, { pos: v3(0, 0, 0), team: 1 });
    const [, v1] = c.add('test.brawler', 1, { pos: v3(0, 0, -6), yaw: Math.PI, team: 2 });
    c.run(0.5);
    c.clients[1].sim.addShield(v1, v1, 30);
    v1.ult = 50;
    m0.intent.tech2 = true;
    c.step();
    m0.intent.tech2 = false;
    c.run(1.5);
    expect(v1.shield).toBe(0);
    expect(v1.hp).toBe(v1.maxHp - 12);
    expect(v1.ult).toBeLessThan(44);
    expect(v1.ult).toBeGreaterThan(41.5);
    expect(m0.ult).toBeGreaterThan(9);
    expect(v1.body.pos.z).toBeGreaterThan(-5);
  });
});

describe('Miri: mobility', () => {
  it('Skip: an 8 m dash with two charges, 5 s each (1.6 m per cooldown-second)', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0), team: 1 });
    r.tap(m, 'mobility');
    r.step(2);
    r.run(0.3);
    expect(-m.body.pos.z).toBeGreaterThan(7.6);
    r.run(0.7);
    expect(-m.body.pos.z).toBeLessThan(9.5);
    expect(m.body.mode).toBe(MoveMode.Normal);
    expect(cues(r, 'miri.skip')).toHaveLength(1);
    const ab = MIRI.abilities.mobility;
    expect(ab.charges).toBe(2);
    expect(8 / ab.cooldown).toBeGreaterThanOrEqual(1.5);
    expect(8 / ab.cooldown).toBeLessThanOrEqual(2);

    // the second charge, steered back the way she came
    expect(m.slots.mobility.charges).toBe(1);
    const z0 = m.body.pos.z;
    m.intent.move.moveY = -1;
    r.tap(m, 'mobility');
    r.run(0.4);
    m.intent.move.moveY = 0;
    expect(m.body.pos.z - z0).toBeGreaterThan(7.6);
    expect(m.slots.mobility.charges).toBe(0);
    r.tap(m, 'mobility');
    expect(r.seen.denied.some((x) => x.slot === 'mobility' && x.why === 'cooldown')).toBe(true);
    r.run(4);
    expect(m.slots.mobility.charges).toBe(1);
    r.run(5);
    expect(m.slots.mobility.charges).toBe(2);
  });

  it('Skip: slips hits on the way and refuses to waste a charge while Rooted', () => {
    const { r, m, d } = duel(6);
    r.tap(m, 'mobility');
    r.step(4);
    expect(m.body.mode).toBe(MoveMode.Dash);
    r.sim.hit(d, m, hitSpec(30, 'impact', 'earth'));
    expect(r.seen.hit[r.seen.hit.length - 1].flags & HitFlag.Dodged).toBeTruthy();
    expect(m.hp).toBe(175);
    r.run(1);

    r.sim.addStatus(m, m, Status.Rooted, 1);
    r.tap(m, 'mobility');
    expect(m.slots.mobility.charges).toBe(1);
    expect(r.seen.denied.some((x) => x.slot === 'mobility')).toBe(true);
  });

  it('Skip: safe in the air, against a wall, off a cliff edge and in water', () => {
    // in the air, along the aim: up and forward
    const air = makeRig();
    const a = air.add('miri', { pos: v3(0, 0, 0) });
    air.sim.teleport(a, v3(0, 10, 0), false);
    face(a, 0, 0.6);
    air.tap(a, 'mobility');
    air.run(0.3);
    expect(a.body.pos.y).toBeGreaterThan(13);
    expect(-a.body.pos.z).toBeGreaterThan(5.5);
    air.run(4);
    expect(a.body.grounded).toBe(true);
    expect(a.hp).toBe(175);

    // into the stone wall: she stops at it, unhurt and free to move
    const wall = makeRig();
    const w = wall.add('miri', { pos: v3(0, 0, WALL_Z + 3) });
    wall.tap(w, 'mobility');
    wall.run(1);
    expect(w.body.pos.z).toBeGreaterThan(WALL_Z + 0.5);
    expect(w.body.pos.z).toBeLessThan(WALL_Z + 1.5);
    expect(w.hp).toBe(175);
    expect(w.body.mode).toBe(MoveMode.Normal);
    w.intent.move.moveY = -1;
    wall.run(0.5);
    expect(w.body.pos.z).toBeGreaterThan(WALL_Z + 2);

    // off the cliff: she is over the chasm with her glide in hand, and can turn back to the rim
    const cliff = makeRig();
    const c = cliff.add('miri', { pos: v3(CHASM.x - 20.6, 0, 0), yaw: -Math.PI / 2 });
    cliff.tap(c, 'mobility');
    cliff.run(0.4);
    expect(c.body.pos.x).toBeGreaterThan(CHASM.x - 20 + 5);
    expect(c.body.grounded).toBe(false);
    face(c, Math.PI / 2);
    cliff.tap(c, 'mobility'); // the second charge carries her back
    cliff.run(0.5);
    c.intent.move.jump = true;
    c.intent.move.moveY = 1;
    cliff.run(3);
    c.intent.move.jump = false;
    cliff.run(1);
    expect(c.alive).toBe(true);
    expect(c.hp).toBe(175);
    expect(c.body.grounded).toBe(true);
    expect(c.body.pos.y).toBeGreaterThan(-0.5); // back on the rim, not at the bottom

    // in deep water
    const pool = makeRig();
    const p = pool.add('miri', { pos: v3(POOL.x - 6, 0, 0) });
    pool.sim.teleport(p, v3(POOL.x - 6, -1.4, 0), false);
    pool.run(0.5);
    expect(p.body.swimming).toBe(true);
    face(p, -Math.PI / 2);
    pool.tap(p, 'mobility');
    pool.run(1.5);
    expect(p.body.pos.x).toBeGreaterThan(POOL.x - 6 + 5);
    expect(p.alive).toBe(true);
    expect(p.hp).toBe(175);
    expect(Number.isFinite(p.body.pos.y)).toBe(true);
  });
});

describe('Miri: guard and passive', () => {
  it('Sidewind: frontal projectiles curve away for nothing', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0), team: 1 });
    const e = r.add('test.brawler', { pos: v3(0, 0, -8), yaw: Math.PI, team: 2 });
    r.press(m, 'guard');
    r.run(0.4);
    expect(m.guarding).toBe(true);
    r.sim.spawnProjectile(e, 'test.bolt');
    r.run(0.6);
    const front = r.seen.hit.find((h) => h.victim === m.id)!;
    expect(front.damage).toBe(0);
    expect(front.blocked).toBe(20);
    expect(front.flags & HitFlag.Blocked).toBeTruthy();
    expect(m.hp).toBe(175);
    expect(m.body.pos.z).toBeCloseTo(0, 1); // no knockback either
    expect(cues(r, 'miri.sidewind').map((c) => c.scale)).toEqual([0]);

    // from behind there is no wind to turn it
    const back = r.add('test.brawler', { pos: v3(0, 0, 8), yaw: 0, team: 2 });
    r.sim.spawnProjectile(back, 'test.bolt');
    r.run(0.6);
    expect(m.hp).toBe(155);
  });

  it('Sidewind: a melee attacker is blown about 3 m back', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0), team: 1 });
    const e = r.add('test.brawler', { pos: v3(0, 0, -2), yaw: Math.PI, team: 2 });
    r.press(m, 'guard');
    r.run(0.4);
    r.sim.hit(e, m, hitSpec(20, 'impact', 'earth', { melee: true }));
    r.run(1.5);
    expect(m.hp).toBeCloseTo(175 - 20 * (1 - TUNING.guardReduction), 5);
    const pushed = -2 - e.body.pos.z;
    expect(pushed).toBeGreaterThan(2.4);
    expect(pushed).toBeLessThan(4);
    expect(e.hp).toBe(e.maxHp); // a shove, not a blow
    expect(cues(r, 'miri.sidewind').map((c) => [c.scale, c.target])).toEqual([[1, e.id]]);

    // a blocked blow that is not melee pushes nobody
    const z = e.body.pos.z;
    r.sim.hit(e, m, hitSpec(10, 'impact', 'earth'));
    r.run(0.5);
    expect(e.body.pos.z).toBeCloseTo(z, 2);
  });

  it('Kite Frame: jumps twice', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0) });
    const mv = m.intent.move;
    mv.jump = true; mv.jumpPressed = true;
    r.step();
    mv.jumpPressed = false;
    r.run(0.3);
    const single = m.body.pos.y;
    mv.jump = false;
    r.step(2);
    mv.jump = true; mv.jumpPressed = true;
    r.step();
    mv.jumpPressed = false;
    expect(r.seen.body.some((b) => b.what === 'airJump')).toBe(true);
    let top = 0;
    for (let i = 0; i < 30; i++) { r.step(); top = Math.max(top, m.body.pos.y); }
    expect(top).toBeGreaterThan(single + 1);
    // only one extra jump
    mv.jump = false;
    r.step(2);
    mv.jump = true; mv.jumpPressed = true;
    r.step();
    mv.jumpPressed = false;
    expect(r.seen.body.filter((b) => b.what === 'airJump')).toHaveLength(1);
    mv.jump = false;
    r.run(2);
    expect(m.body.grounded).toBe(true);
  });

  it('Kite Frame: holding jump in the air glides until release or landing', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0) });
    const mv = m.intent.move;
    r.sim.teleport(m, v3(0, 14, 0), false);
    r.run(0.4);
    expect(m.body.mode).toBe(MoveMode.Normal); // just falling
    mv.jump = true; mv.jumpPressed = true;
    r.step();
    mv.jumpPressed = false;
    // that press was her second jump; the kite opens once she is falling again
    expect(r.seen.body.some((b) => b.what === 'airJump')).toBe(true);
    expect(m.body.mode).toBe(MoveMode.Normal);
    r.run(1.5);
    expect(m.body.mode).toBe(MoveMode.Glide);
    expect(m.body.vel.y).toBeGreaterThan(-2.2); // a slow fall
    expect(m.body.vel.y).toBeLessThan(0);
    expect(Math.hypot(m.body.vel.x, m.body.vel.z)).toBeCloseTo(9, 0); // carried forward
    expect(m.body.vel.z).toBeLessThan(-8);

    // let go: she drops
    mv.jump = false;
    r.step(2);
    expect(m.body.mode).toBe(MoveMode.Normal);
    r.run(0.3);
    expect(m.body.vel.y).toBeLessThan(-4);

    // hold again: no jump left, so the kite opens at once; it folds by itself on landing
    mv.jump = true;
    r.step(3);
    expect(m.body.mode).toBe(MoveMode.Glide);
    r.run(8);
    expect(m.body.grounded).toBe(true);
    expect(m.body.mode).toBe(MoveMode.Normal);
    expect(m.hp).toBe(175);
    mv.jump = false;

    // a knock folds the kite
    r.sim.teleport(m, v3(0, 14, 0), false);
    const e = r.add('test.brawler', { pos: v3(0, 0, 3), team: 0 });
    r.run(0.3);
    mv.jump = true;
    r.run(0.5);
    expect(m.body.mode).toBe(MoveMode.Glide);
    r.sim.hit(e, m, hitSpec(5, 'impact', 'earth', { knock: 9 }));
    r.step(2);
    expect(m.body.mode).toBe(MoveMode.Normal);
  });

  it('Kite Frame: holding jump from a ground jump opens the kite at the top, and she never glides in water', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0) });
    m.intent.move.jump = true;
    let opened = -1;
    for (let i = 0; i < 40 && opened < 0; i++) {
      r.step();
      if (m.body.mode === MoveMode.Glide) opened = m.body.pos.y;
    }
    expect(opened).toBeGreaterThan(1); // near the apex of a 1.3 m jump
    r.run(2);
    expect(m.body.grounded).toBe(true);
    expect(m.body.mode).toBe(MoveMode.Normal);

    const pool = makeRig();
    const p = pool.add('miri', { pos: v3(POOL.x, 0, 0) });
    pool.sim.teleport(p, v3(POOL.x, -1.4, 0), false);
    p.intent.move.jump = true;
    let swam = 0;
    for (let i = 0; i < 240; i++) {
      pool.step();
      if (p.body.swimming) {
        swam++;
        expect(p.body.mode).toBe(MoveMode.Normal);
      }
    }
    expect(swam).toBeGreaterThan(60);
    expect(p.alive).toBe(true);
  });

  it('Kite Frame: 15% more damage while airborne', () => {
    const { r, m, d } = duel(4);
    r.sim.hit(m, d, hitSpec(20, 'gust', 'air'));
    r.sim.teleport(m, v3(0, 6, 0), false);
    r.step(3);
    expect(m.body.grounded).toBe(false);
    r.sim.hit(m, d, hitSpec(20, 'gust', 'air'));
    const got = dealt(r, d);
    expect(got[0]).toBe(20);
    expect(got[1]).toBeCloseTo(23, 5);
  });
});

describe('Miri: ultimate', () => {
  it('Kite Season: needs a full meter, telegraphs and takes off in a gust', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0), team: 1 });
    const d = r.add('dummy', { pos: v3(2, 0, 0), team: 2 });
    m.ult = 99;
    r.tap(m, 'ultimate');
    expect(r.seen.denied.some((x) => x.slot === 'ultimate' && x.why === 'ult')).toBe(true);
    r.run(1);
    expect(flying(m)).toBe(false);
    expect(m.body.mode).toBe(MoveMode.Normal);

    m.ult = 100;
    r.tap(m, 'ultimate');
    const tell = cues(r, 'telegraph.circle');
    expect(tell).toHaveLength(1);
    expect(tell[0].scale).toBeCloseTo(3.5, 5);
    expect(tell[0].dur).toBeCloseTo(0.45, 5);
    r.step(20);
    expect(dealt(r, d)).toEqual([]); // still winding up
    r.run(1);
    expect(m.ult).toBeLessThan(3); // the meter was spent
    expect(m.stats.ultsUsed).toBe(1);
    const gust = r.seen.hit.find((h) => h.victim === d.id)!;
    expect(gust.weight).toBe('ult');
    expect(gust.damage).toBeGreaterThan(7);
    expect(gust.damage).toBeLessThanOrEqual(10);
    expect(d.body.pos.x).toBeGreaterThan(3); // blown away from her
    expect(flying(m)).toBe(true);
    expect(m.body.mode).toBe(MoveMode.Fly);
    expect(m.body.pos.y).toBeGreaterThan(2);
    const start = cues(r, 'miri.kiteSeason');
    expect(start).toHaveLength(1);
    expect(start[0].dur).toBe(8);
  });

  it('Kite Season: 8 s of free flight at 9 m/s with piercing slices', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0), team: 1 });
    takeOff(r, m);
    // forward and up along the look direction
    face(m, 0, 0.5);
    m.intent.move.moveY = 1;
    r.run(1);
    expect(Math.hypot(m.body.vel.x, m.body.vel.y, m.body.vel.z)).toBeCloseTo(9, 1);
    expect(m.body.vel.y).toBeGreaterThan(3);
    m.intent.move.moveY = 0;
    r.run(0.5);
    expect(Math.hypot(m.body.vel.x, m.body.vel.y, m.body.vel.z)).toBeLessThan(0.5); // hovers
    const y = m.body.pos.y;
    expect(y).toBeGreaterThan(5);

    // strikes are the piercing slices while she flies
    r.tap(m, 'strike');
    r.run(0.3);
    expect(r.seen.entitySpawn.filter((e) => e.arch === 'miri.kiteCut')).toHaveLength(1);
    expect(r.seen.entitySpawn.filter((e) => e.arch === 'miri.paperCut')).toHaveLength(0);

    // a Skip does not end the flight
    r.tap(m, 'mobility');
    r.run(0.6);
    expect(m.body.mode).toBe(MoveMode.Fly);

    // still up at 7.5 s, down just after 8
    r.run(4.6);
    expect(flying(m)).toBe(true);
    expect(m.body.mode).toBe(MoveMode.Fly);
    r.run(2.5);
    expect(flying(m)).toBe(false);
    expect(m.body.mode).toBe(MoveMode.Normal);
    expect(m.body.grounded).toBe(true);
    expect(m.hp).toBe(175);
    r.tap(m, 'strike');
    r.run(0.3);
    expect(r.seen.entitySpawn.filter((e) => e.arch === 'miri.paperCut')).toHaveLength(1);
  });

  it('Kite Season: a flying slice passes through a line of enemies', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0), team: 1 });
    const d1 = r.add('dummy', { pos: v3(0, 0, -5), team: 2 });
    const d2 = r.add('dummy', { pos: v3(0, 0, -8), team: 2 });
    const d3 = r.add('dummy', { pos: v3(0, 0, -14), team: 2 });
    r.sim.spawnProjectile(m, 'miri.kiteCut', { origin: v3(0, 1.1, -1), dir: v3(0, 0, -1), charge: 1 });
    r.run(0.5);
    expect(dealt(r, d1)).toEqual([12]);
    expect(dealt(r, d2)).toEqual([12]);
    expect(dealt(r, d3)[0]).toBeLessThan(12); // past 10 m it has begun to fade
    expect(dealt(r, d3)[0]).toBeGreaterThan(9);
    // the ordinary slice stops at the first
    r.sim.spawnProjectile(m, 'miri.paperCut', { origin: v3(0, 1.1, -1), dir: v3(0, 0, -1) });
    r.run(0.5);
    expect(dealt(r, d1)).toEqual([12, 7]);
    expect(dealt(r, d2)).toEqual([12]);
  });

  it('Kite Season: ends in a telegraphed drop and a 40 damage slam', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0), team: 1 });
    const d = r.add('dummy', { pos: v3(30, 0, 0), team: 2 });
    takeOff(r, m);
    face(m, 0, 0.9);
    m.intent.move.moveY = 1;
    r.run(1.5);
    m.intent.move.moveY = 0;
    r.run(4.5);
    const height = m.body.pos.y;
    expect(height).toBeGreaterThan(8);
    // someone walks underneath
    r.place(d, m.body.pos.x + 1.5, m.body.pos.z);
    const before = r.seen.cue.length;
    while (flying(m)) r.step();
    const tell = r.seen.cue.slice(before).filter((c) => c.name === 'telegraph.circle');
    expect(tell).toHaveLength(1);
    expect(tell[0].scale).toBe(5);
    expect(tell[0].dur).toBeGreaterThanOrEqual(0.35);
    expect(tell[0].pos.y).toBeCloseTo(0, 3);
    expect(tell[0].pos.x).toBeCloseTo(m.body.pos.x, 3);
    expect(dealt(r, d)).toEqual([]);
    const ticks = Math.round(tell[0].dur / DT);
    r.step(ticks - 2);
    expect(dealt(r, d)).toEqual([]); // not before the circle closes
    r.step(8);
    const slam = r.seen.hit.find((h) => h.victim === d.id)!;
    expect(slam.weight).toBe('ult');
    expect(slam.ability).toBe('miri.kiteSeason');
    expect(slam.damage).toBeGreaterThan(32);
    expect(slam.damage).toBeLessThanOrEqual(40);
    expect(cues(r, 'miri.kiteSeasonSlam')).toHaveLength(1);
    expect(m.body.grounded).toBe(true);
    expect(m.body.mode).toBe(MoveMode.Normal);
    expect(m.hp).toBe(175); // the drop never hurts her
    expect(d.hp).toBeGreaterThan(0); // and the ultimate does not one-shot
    r.run(3);
    expect(cues(r, 'miri.kiteSeasonSlam')).toHaveLength(1);
  });

  it('Kite Season: crouching at the ground lands early with the slam', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0), team: 1 });
    const d = r.add('dummy', { pos: v3(0, 0, -9), team: 2 });
    takeOff(r, m);
    face(m, 0, 0);
    m.intent.move.moveY = 1;
    r.run(0.8); // over the dummy
    m.intent.move.moveY = 0;
    m.intent.move.crouch = true;
    r.run(1.2);
    m.intent.move.crouch = false;
    expect(flying(m)).toBe(false);
    expect(m.body.mode).not.toBe(MoveMode.Fly);
    r.run(0.5);
    expect(m.body.grounded).toBe(true);
    expect(cues(r, 'miri.kiteSeasonSlam')).toHaveLength(1);
    expect(dealt(r, d).some((x) => x > 30)).toBe(true);
    // the rest of the eight seconds does nothing more
    r.run(7);
    expect(m.body.mode).toBe(MoveMode.Normal);
    expect(cues(r, 'miri.kiteSeasonSlam')).toHaveLength(1);
  });

  it('Kite Season: over a drop the kite stays open instead of dropping her, and a KO ends it cleanly', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(CHASM.x - 30, 0, 0), yaw: -Math.PI / 2, team: 1 });
    takeOff(r, m);
    r.sim.teleport(m, v3(CHASM.x - 12, 4, 0), false); // out over the chasm, near its rim
    r.run(6.4);
    expect(flying(m)).toBe(true);
    face(m, Math.PI / 2); // looking back at the rim
    r.run(1.2);
    expect(flying(m)).toBe(false);
    expect(m.body.mode).toBe(MoveMode.Glide);
    expect(cues(r, 'miri.kiteSeasonLoft')).toHaveLength(1);
    expect(cues(r, 'miri.kiteSeasonSlam')).toHaveLength(0);
    r.run(3); // hands off: the kite carries her back over solid ground
    expect(m.alive).toBe(true);
    expect(m.body.grounded).toBe(true);
    expect(m.body.pos.y).toBeGreaterThan(-0.5);
    expect(m.hp).toBe(175);
    expect(cues(r, 'miri.kiteSeasonSlam')).toHaveLength(0);

    // knocked out in flight
    const k = makeRig();
    const f = k.add('miri', { pos: v3(0, 0, 0), team: 1 });
    takeOff(k, f);
    expect(flying(f)).toBe(true);
    k.sim.kill(f, -1, 'hit');
    expect(flying(f)).toBe(false);
    k.run(6);
    expect(f.alive).toBe(true);
    expect(f.body.mode).toBe(MoveMode.Normal);
    k.run(4);
    expect(cues(k, 'miri.kiteSeasonSlam')).toHaveLength(0);
  });
});

describe('Miri: balance and robustness', () => {
  it('defeats a 200-health target in 4–9 s with sensible play', () => {
    const { r, m, d } = duel(6);
    const hp0 = d.hp;
    let t = 0;
    const tick = (): void => { r.step(); t += DT; };
    // open with a full Gale Palm, then chase and keep slicing, dragging the target back in with Pickpocket
    m.intent.strike = true;
    for (let i = 0; i < 57; i++) tick();
    m.intent.strike = false;
    while (hp0 - d.hp < 200 && t < 15) {
      lookAt(m, d.body.pos);
      const dist = Math.hypot(d.body.pos.x - m.body.pos.x, d.body.pos.z - m.body.pos.z);
      m.intent.move.moveY = dist > 6 ? 1 : 0;
      m.intent.move.sprint = dist > 6;
      const free = m.action === null;
      m.intent.tech2 = free && m.slots.tech2.charges > 0 && dist > 4.5 && dist < 7.8;
      m.intent.strike = free && !m.intent.tech2;
      tick();
    }
    expect(hp0 - d.hp).toBeGreaterThanOrEqual(200);
    expect(t).toBeGreaterThanOrEqual(4);
    expect(t).toBeLessThanOrEqual(9);
  });

  it('ability damage stays under the 20–35 frame (air trades damage for displacement) and far from a one-shot', () => {
    const r = makeRig();
    const m = r.add('miri', { pos: v3(0, 0, 0), team: 1 });
    const d = r.add('dummy', { pos: v3(0, 0, -1.8), yaw: Math.PI, team: 2 });
    const buttons: Button[] = ['signature', 'tech1', 'tech2', 'mobility', 'ultimate'];
    for (const b of buttons) {
      r.place(m, 0, 0);
      r.place(d, 0, -1.8);
      face(m, 0);
      m.ult = 100;
      r.tap(m, b);
      r.run(1.5);
      if (b === 'ultimate') r.run(9);
    }
    const hits = dealt(r, d);
    expect(hits).toContain(14); // Thermal
    expect(hits).toContain(12); // Pickpocket
    expect(hits.length).toBeGreaterThanOrEqual(3);
    for (const h of hits) expect(h).toBeLessThanOrEqual(40);
    expect(d.maxHp - d.hp).toBeLessThan(175);
  });

  it('every move is harmless to use with no target, at a cliff edge, against a wall and in the air', () => {
    const spots: { name: string; pos: [number, number, number]; yaw: number; air: boolean }[] = [
      { name: 'open ground', pos: [0, 0, 0], yaw: 0, air: false },
      { name: 'cliff edge', pos: [CHASM.x - 20.5, 0, 0], yaw: -Math.PI / 2, air: false },
      { name: 'wall', pos: [0, 0, WALL_Z + 1.2], yaw: 0, air: false },
      { name: 'airborne', pos: [0, 15, 30], yaw: 0, air: true },
    ];
    const moves: { b: Button; hold: number }[] = [
      { b: 'strike', hold: 0 }, { b: 'strike', hold: 1.1 }, { b: 'signature', hold: 0 }, { b: 'tech1', hold: 0 },
      { b: 'tech2', hold: 0 }, { b: 'mobility', hold: 0 }, { b: 'guard', hold: 0.6 }, { b: 'ultimate', hold: 0 },
    ];
    for (const spot of spots) {
      for (const mv of moves) {
        const r = makeRig();
        const m = r.add('miri', { pos: v3(spot.pos[0], 0, spot.pos[2]), yaw: spot.yaw });
        if (spot.air) r.sim.teleport(m, v3(spot.pos[0], spot.pos[1], spot.pos[2]), false);
        m.ult = 100;
        if (mv.hold > 0) r.hold(m, mv.b, mv.hold); else r.tap(m, mv.b);
        r.run(1.5);
        m.intent.move.jump = true; // and hold the kite open for a while afterwards
        r.run(1);
        m.intent.move.jump = false;
        r.run(mv.b === 'ultimate' ? 12 : 4);
        const where = `${mv.b}${mv.hold > 0 ? ' (held)' : ''} @ ${spot.name}`;
        expect(m.alive, where).toBe(true);
        expect(m.hp, where).toBe(175);
        const p = m.body.pos;
        expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z), where).toBe(true);
        expect(m.body.mode, where).toBe(MoveMode.Normal);
        expect(errors.mock.calls.length, where).toBe(0);
      }
    }
  });
});
