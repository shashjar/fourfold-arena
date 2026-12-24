// Ansel Aldane, "the Quiet": every slot against a dummy or a second fighter, the balance numbers, and the edges.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/kit';
import { DT, face, lookAt, makeCluster, makeRig, type Cluster, type Rig } from './helpers/harness';
import { CHASM, LAVA, POOL, WALL_Z } from './helpers/world';
import { v3 } from '../src/core/math';
import { Surface } from '../src/world/api';
import {
  allFighters, allProjectiles, allZones, defineFighter, fighterDef, hasFighter, hitSpec, HitFlag, Status, TUNING,
  type AbilityDef, type Construct, type Fighter, type HitResult, type HitSpec, type SimFighter,
} from '../src/sim';
import { ANSEL, ANSEL_REACH, QUIET } from '../src/sim/fighters/ansel';

interface Stage { rig: Rig; a: SimFighter }

/** Ansel at the origin looking down −Z, on team 1, with health regeneration off so that sums are exact. */
function stage(): Stage {
  const rig = makeRig();
  rig.sim.rules.hpRegen = false;
  const a = rig.add('ansel', { team: 1 });
  rig.step();
  return { rig, a };
}

const foe = (rig: Rig, x: number, z: number, def = 'dummy'): SimFighter => rig.add(def, { pos: v3(x, 0, z), team: 2 });
const friend = (rig: Rig, x: number, z: number): SimFighter => rig.add('test.brawler', { pos: v3(x, 0, z), team: 1 });

/** A brawler on the other team, facing Ansel. */
function brawler(rig: Rig, a: Fighter, x: number, z: number): SimFighter {
  const b = foe(rig, x, z, 'test.brawler');
  lookAt(b, a.body.pos);
  return b;
}

/** Raise a construct and let it finish rising. */
function raise(rig: Rig, owner: Fighter, arch: string, x: number, z: number, yaw = 0): Construct {
  const c = rig.sim.spawnConstruct(owner, arch, v3(x, 0, z), { yaw });
  expect(c).not.toBeNull();
  rig.run(0.4);
  return c!;
}

const hitsOn = (rig: Rig, v: Fighter): HitResult[] => rig.seen.hit.filter((h) => h.victim === v.id);
const cues = (rig: Rig, name: string) => rig.seen.cue.filter((c) => c.name === name);
const spawned = (rig: Rig, arch: string) => rig.seen.entitySpawn.filter((e) => e.arch === arch);
const removed = (rig: Rig, arch: string) => rig.seen.entityRemove.filter((e) => e.e.arch === arch);
const dist2 = (p: { x: number; z: number }, q: { x: number; z: number }): number => Math.hypot(p.x - q.x, p.z - q.z);
const denied = (rig: Rig, f: Fighter, slot: string): string[] => rig.seen.denied.filter((e) => e.f === f && e.slot === slot).map((e) => e.why);

/** Tap the strike button every other tick, walking after the target (if one is given) to stay in reach. */
function mash(rig: Rig, f: Fighter, seconds: number, target?: Fighter, until?: () => boolean): number {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    f.intent.strike = i % 2 === 0;
    if (target) {
      lookAt(f, target.body.pos);
      f.intent.move.moveY = dist2(f.body.pos, target.body.pos) > 2.2 ? 1 : 0;
    }
    rig.step();
    if (until && until()) { f.intent.strike = false; f.intent.move.moveY = 0; return (i + 1) * DT; }
  }
  f.intent.strike = false;
  f.intent.move.moveY = 0;
  return seconds;
}

/** Step for `seconds` and return how long the fighter carried the status. */
function timeWith(rig: Rig, f: Fighter, s: Status, seconds: number): number {
  let on = 0;
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    rig.step();
    if (rig.sim.hasStatus(f, s)) on += DT;
  }
  return on;
}

/** Walk forward for `seconds`; returns the ground covered. */
function walk(rig: Rig, f: Fighter, seconds: number): number {
  const from = { x: f.body.pos.x, z: f.body.pos.z };
  f.intent.move.moveY = 1;
  rig.run(seconds);
  f.intent.move.moveY = 0;
  return dist2(from, f.body.pos);
}

const statusHit = (status: Status, seconds: number): HitSpec => hitSpec(1, 'none', 'neutral', { statuses: [[status, seconds]] });

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => { errors = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => {
  // the engine swallows exceptions from kit hooks and logs them: none may have happened
  expect(errors.mock.calls).toEqual([]);
  errors.mockRestore();
});

// ---------------------------------------------------------------------------

describe('Ansel: definition', () => {
  it('is registered once, with their archetypes', () => {
    expect(hasFighter('ansel')).toBe(true);
    expect(fighterDef('ansel')).toBe(ANSEL);
    expect(allFighters().filter((f) => f.id === 'ansel')).toHaveLength(1);
    expect(() => defineFighter(ANSEL)).toThrow();
    expect(allProjectiles().map((p) => p.arch).filter((n) => n.startsWith('ansel.'))).toEqual(['ansel.censer']);
    const zones = allZones().map((z) => z.arch).filter((n) => n.startsWith('ansel.')).sort();
    expect(zones).toEqual(['ansel.censerPull', 'ansel.deadCalm', 'ansel.greyWalk', 'ansel.nullField']);
  });

  it('carries the roster sheet, and calls Ansel "they"', () => {
    expect(ANSEL).toMatchObject({
      id: 'ansel', name: 'Ansel Aldane', title: 'the Quiet', faction: 'Ashen Court', school: 'Nullifier', element: 'neutral',
      difficulty: 2, maxHp: 225, colors: [0x6b6f76, 0xd8d2c4, 0x9b2d5e], quote: 'Shh. It\'s only the world going still.',
    });
    expect(ANSEL.role.length).toBeGreaterThan(3);
    expect(ANSEL.bio.split('. ').length).toBe(2);
    const words = [ANSEL.bio, ANSEL.guard.text, ANSEL.passive.text, ...Object.values(ANSEL.abilities).map((ab) => ab.text)].join(' ');
    expect(words).not.toMatch(/\b(he|she|him|his|her|hers|himself|herself)\b/i);
    expect(ANSEL.bio).toMatch(/\b(they|their)\b/i);
  });

  it('gives every ability a name, one sentence of text, an icon, poses and ai hints', () => {
    const slots = ['strike', 'heavy', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'] as const;
    for (const slot of slots) {
      const ab: AbilityDef = ANSEL.abilities[slot];
      expect(ab.slot).toBe(slot);
      expect(ab.id).toMatch(/^ansel\.[a-z][A-Za-z]+$/);
      expect(ab.name.length).toBeGreaterThan(2);
      expect(ab.text).toMatch(/^[A-Z].*\.$/);
      expect(ab.text.slice(0, -1)).not.toMatch(/[.!?] /);
      expect(ab.icon).toBeTruthy();
      expect(ab.steps.length).toBeGreaterThan(0);
      for (const st of ab.steps) expect(st.pose).toBeTruthy();
      expect(ab.ai).toBeDefined();
      const ai = ab.ai!;
      expect(ai.role).toBeTruthy();
      expect(ai.range).toHaveLength(2);
      expect(ai.range[1]).toBeGreaterThanOrEqual(ai.range[0]);
      expect(ai.range[1]).toBeLessThanOrEqual(20);
    }
    // the roster's hands: bare palms
    expect(ANSEL.abilities.strike.steps.map((s) => s.pose)).toEqual(['palmL', 'palmR', 'pushBoth']);
    expect(ANSEL.abilities.heavy.steps[0].pose).toBe('palmR');
    expect(ANSEL.guard).toMatchObject({ name: 'Lead Veil', icon: 'veil' });
    expect(ANSEL.guard.text.length).toBeGreaterThan(20);
    expect(ANSEL.passive.name).toBe('The Quiet');
    expect(ANSEL.passive.text.length).toBeGreaterThan(20);
  });

  it('keeps to the rules every kit obeys', () => {
    const ab = ANSEL.abilities;
    expect(ab.strike.steps).toHaveLength(3);
    for (const st of ab.strike.steps) {
      expect(st.windup).toBeGreaterThanOrEqual(0.08);
      expect(st.windup).toBeLessThanOrEqual(0.2);
    }
    expect(ab.strike.cooldown).toBe(0);
    expect(ab.heavy.steps[0].windup).toBe(0.4); // the shortest hold
    expect(ab.heavy.hold!.max).toBe(1.2);
    for (const slot of ['signature', 'tech1', 'tech2'] as const) expect(ab[slot].steps[0].windup).toBeGreaterThanOrEqual(0.28);
    expect(ab.ultimate.steps[0].windup).toBe(1);
    expect([ab.signature.cooldown, ab.tech1.cooldown, ab.tech2.cooldown, ab.mobility.cooldown]).toEqual([7, 14, 10, 9]);
    const censer = allProjectiles().find((p) => p.arch === 'ansel.censer')!;
    expect(censer.speed).toBe(25);
    expect(censer.range! + 0.5 + (censer.radius as number)).toBeLessThanOrEqual(ANSEL_REACH);
    expect(censer.hit.damage).toBe(20);
    // nothing of theirs does damage from a zone
    for (const z of allZones().filter((d) => d.arch.startsWith('ansel.'))) expect(z.hit).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------

describe('Ansel: Dead Hand (strike)', () => {
  it('lands three palms for 16, 16 and 24, five Breath each, and nudges the target away', () => {
    const { rig, a } = stage();
    const d = foe(rig, 0, -2.5);
    rig.tap(a, 'strike');
    rig.run(0.2);
    expect(hitsOn(rig, d).map((h) => h.damage)).toEqual([16]);
    expect(a.breath).toBeCloseTo(100 - TUNING.strikeBreath, 5);
    mash(rig, a, 1.1);
    const hits = hitsOn(rig, d);
    expect(hits.map((h) => h.damage)).toEqual([16, 16, 24]);
    for (const h of hits) expect(h).toMatchObject({ ability: 'ansel.deadHand', element: 'neutral', weight: 'light', attacker: a.id });
    expect(d.hp).toBe(300 - 56);
    expect(d.body.pos.z).toBeLessThan(-2.6); // pushed away from Ansel
    expect(Math.abs(d.body.pos.x)).toBeLessThan(0.2);
    expect(rig.seen.entitySpawn).toHaveLength(0); // a bare hand: nothing is thrown
  });

  it('reaches 3.5 m and no farther', () => {
    const near = stage();
    const d1 = foe(near.rig, 0, -3.6);
    near.rig.tap(near.a, 'strike');
    near.rig.run(0.3);
    expect(hitsOn(near.rig, d1)).toHaveLength(1);

    const far = stage();
    const d2 = foe(far.rig, 0, -4.6);
    mash(far.rig, far.a, 1.4);
    expect(hitsOn(far.rig, d2)).toHaveLength(0);
  });

  it('the third palm strips a shield before it lands; the first two only wear it', () => {
    const { rig, a } = stage();
    const d = foe(rig, 0, -2.5);
    rig.sim.addShield(d, d, 100);
    rig.step();
    expect(d.shield).toBe(100);
    rig.tap(a, 'strike');
    rig.run(0.45);
    rig.tap(a, 'strike');
    rig.run(0.45);
    expect(hitsOn(rig, d)).toHaveLength(2);
    expect(d.shield).toBe(100 - 32);
    expect(d.hp).toBe(300);
    rig.tap(a, 'strike');
    rig.run(0.45);
    expect(hitsOn(rig, d)).toHaveLength(3);
    expect(d.shield).toBe(0);
    expect(d.hp).toBe(300 - 24);
  });

  it('deals 42–47 damage a second, like every melee primary', () => {
    const { rig, a } = stage();
    const d = foe(rig, 0, -2.5);
    const at: number[] = [];
    mash(rig, a, 8, d, () => {
      if (hitsOn(rig, d).length > at.length) at.push(rig.sim.time);
      return at.length >= 16;
    });
    expect(at).toHaveLength(16);
    // five whole chains, from the first palm of one to the first palm of the sixth
    const dps = (5 * 56) / (at[15] - at[0]);
    expect(dps).toBeGreaterThanOrEqual(42);
    expect(dps).toBeLessThanOrEqual(47);
  });

  it('wears down a hostile construct under the crosshair', () => {
    const { rig, a } = stage();
    const b = foe(rig, 30, 30, 'test.brawler');
    const wall = raise(rig, b, 'test.wall', 0, -2.5);
    mash(rig, a, 1.3);
    expect(wall.hp).toBeLessThan(100);
  });
});

// ---------------------------------------------------------------------------

describe('Ansel: Snuff (heavy)', () => {
  it('a held strike lunges and palms for 35 at the shortest hold and 65 at the longest, for 25 Breath', () => {
    const { rig, a } = stage();
    const d = foe(rig, 0, -5);
    rig.hold(a, 'strike', 0.4);
    rig.step(3);
    expect(a.breath).toBeCloseTo(100 - TUNING.heavyBreath, 5);
    rig.run(0.6);
    const quick = hitsOn(rig, d)[0];
    expect(quick.damage).toBeGreaterThanOrEqual(35);
    expect(quick.damage).toBeLessThan(38);
    expect(quick).toMatchObject({ weight: 'heavy', ability: 'ansel.snuff', element: 'neutral' });
    expect(d.body.pos.z).toBeLessThan(-7); // knocked well back, straight away from Ansel
    expect(Math.abs(d.body.pos.x)).toBeLessThan(0.3);
    expect(a.body.pos.z).toBeLessThan(-1.5); // and Ansel came forward to do it

    rig.run(2);
    lookAt(a, d.body.pos);
    rig.hold(a, 'strike', 1.3);
    rig.run(0.6);
    const full = hitsOn(rig, d)[1];
    expect(full.damage).toBeCloseTo(65, 5);
    // inside the budget for a full heavy
    expect(full.damage).toBeGreaterThanOrEqual(40);
    expect(full.damage).toBeLessThanOrEqual(70);
  });

  it('carries them 6 m when nobody is in the way, and tells everyone where it is going', () => {
    const { rig, a } = stage();
    rig.hold(a, 'strike', 0.6);
    rig.run(1.2);
    expect(-a.body.pos.z).toBeGreaterThan(5.5);
    expect(-a.body.pos.z).toBeLessThan(6.6);
    const charge = cues(rig, 'ansel.snuffCharge');
    expect(charge).toHaveLength(1);
    expect(charge[0].dur).toBeCloseTo(1.2, 5);
    const line = cues(rig, 'telegraph.line');
    expect(line).toHaveLength(1);
    expect(line[0].scale).toBeCloseTo(9, 5);
    expect(line[0].dir.z).toBeCloseTo(-1, 5);
    expect(line[0].dur).toBeGreaterThan(0.1);
    expect(rig.seen.hit).toHaveLength(0);
  });

  it('reaches a target 8.5 m away but not one at 10 m', () => {
    const near = stage();
    const d1 = foe(near.rig, 0, -8.5);
    near.rig.hold(near.a, 'strike', 0.6);
    near.rig.run(1);
    expect(hitsOn(near.rig, d1)).toHaveLength(1);

    const far = stage();
    const d2 = foe(far.rig, 0, -10);
    far.rig.hold(far.a, 'strike', 0.6);
    far.rig.run(1);
    expect(hitsOn(far.rig, d2)).toHaveLength(0);
  });

  it('Hushes for 1.5 s at full charge only, and a Hushed fighter cannot use signature, techniques or ultimate', () => {
    const half = stage();
    const d1 = foe(half.rig, 0, -5);
    half.rig.hold(half.a, 'strike', 0.9);
    expect(timeWith(half.rig, d1, Status.Hushed, 2)).toBe(0);
    expect(hitsOn(half.rig, d1)).toHaveLength(1);

    const whole = stage();
    const d2 = foe(whole.rig, 0, -5);
    whole.rig.hold(whole.a, 'strike', 1.3);
    const hushed = timeWith(whole.rig, d2, Status.Hushed, 3);
    expect(hushed).toBeGreaterThan(1.4);
    expect(hushed).toBeLessThan(1.6);

    const { rig, a } = stage();
    const b = brawler(rig, a, 0, -5);
    b.ult = 100;
    rig.hold(a, 'strike', 1.3);
    rig.run(0.4);
    expect(hitsOn(rig, b)).toHaveLength(1);
    expect(rig.sim.hasStatus(b, Status.Hushed)).toBe(true);
    expect(cues(rig, 'ansel.snuff')[0]).toMatchObject({ target: b.id, scale: 1 });
    rig.run(0.5); // let the stagger pass
    for (const slot of ['signature', 'tech1', 'tech2', 'ultimate'] as const) {
      rig.tap(b, slot);
      rig.step(2);
      expect(denied(rig, b, slot)).toContain('hushed');
    }
    expect(b.ult).toBe(100);
  });

  it('is a guard-breaker: a blocked Snuff drains twice the Breath, and breaks a tired guard', () => {
    const { rig, a } = stage();
    const b = brawler(rig, a, 0, -4);
    rig.press(b, 'guard');
    rig.hold(a, 'strike', 0.4);
    let before = b.breath;
    let hit: HitResult | undefined;
    for (let i = 0; i < 40 && !hit; i++) { before = b.breath; rig.step(); hit = hitsOn(rig, b)[0]; }
    expect(hit!.flags & HitFlag.Blocked).toBeTruthy();
    expect(hit!.flags & HitFlag.GuardBroken).toBeFalsy();
    expect(hit!.blocked).toBeGreaterThan(20);
    expect(before - b.breath).toBeGreaterThanOrEqual(hit!.blocked! * TUNING.guardDrainPerDamage * 2);

    const tired = stage();
    const c = brawler(tired.rig, tired.a, 0, -4);
    tired.rig.press(c, 'guard');
    tired.rig.step(2);
    c.breath = 25;
    tired.rig.hold(tired.a, 'strike', 0.4);
    tired.rig.run(0.6);
    expect(hitsOn(tired.rig, c)[0].flags & HitFlag.GuardBroken).toBeTruthy();
  });

  it('breaks the constructs in its way and still lands on whoever stood behind them', () => {
    const { rig, a } = stage();
    const b = foe(rig, 30, 30, 'test.brawler');
    const wall = raise(rig, b, 'test.wall', 0, -3.5);
    const d = foe(rig, 0, -7);
    rig.hold(a, 'strike', 1.3);
    rig.run(0.8);
    expect(wall.alive).toBe(false);
    expect(removed(rig, 'test.wall').map((e) => e.reason)).toEqual(['destroyed']);
    expect(hitsOn(rig, d)).toHaveLength(1);
    expect(hitsOn(rig, d)[0].damage).toBeCloseTo(65, 5);
    expect(a.body.pos.z).toBeLessThan(-3.5); // they went through where the wall stood
  });

  it('stops short of a cliff or lava when started from the ground', () => {
    const cliff = stage();
    cliff.rig.place(cliff.a, CHASM.x - 22.5, 0);
    face(cliff.a, -Math.PI / 2, 0);
    cliff.rig.run(0.2);
    cliff.rig.hold(cliff.a, 'strike', 1.3);
    cliff.rig.run(3);
    expect(cliff.a.alive).toBe(true);
    expect(cliff.a.body.pos.y).toBeGreaterThan(-0.5);
    expect(cliff.a.body.pos.x).toBeGreaterThan(CHASM.x - 22.4); // it still moved
    expect(cliff.a.body.pos.x).toBeLessThan(CHASM.x - 20);

    const lava = stage();
    lava.rig.place(lava.a, LAVA.x + 12.5, 0);
    face(lava.a, Math.PI / 2, 0);
    lava.rig.run(0.2);
    lava.rig.hold(lava.a, 'strike', 1.3);
    lava.rig.run(3);
    expect(lava.a.hp).toBe(225);
    expect(lava.a.body.pos.x).toBeLessThan(LAVA.x + 12.4); // it still moved
    expect(lava.a.body.pos.x).toBeGreaterThan(LAVA.x + 10);
    expect(lava.rig.sim.hasStatus(lava.a, Status.Burning)).toBe(false);
  });
});

// ---------------------------------------------------------------------------

describe('Ansel: Censer (signature)', () => {
  it('throws the censer at 25 m/s for 20 and reels the target in to arm\'s length, on a 7 s cooldown', () => {
    const { rig, a } = stage();
    const d = foe(rig, 0, -8);
    rig.tap(a, 'signature');
    rig.run(0.25);
    expect(spawned(rig, 'ansel.censer')).toHaveLength(0); // still winding up
    rig.run(0.1);
    expect(spawned(rig, 'ansel.censer')).toHaveLength(1);
    const t0 = rig.sim.time;
    let hitAt = 0;
    for (let i = 0; i < 60 && !hitAt; i++) { rig.step(); if (hitsOn(rig, d).length) hitAt = rig.sim.time; }
    expect(hitAt - t0).toBeGreaterThan(0.2); // about 7 m at 25 m/s
    expect(hitAt - t0).toBeLessThan(0.4);
    expect(hitsOn(rig, d)[0]).toMatchObject({ damage: 20, ability: 'ansel.censer', element: 'neutral' });
    rig.run(1);
    expect(hitsOn(rig, d)).toHaveLength(1);
    const gap = dist2(a.body.pos, d.body.pos);
    expect(gap).toBeGreaterThan(2);
    expect(gap).toBeLessThan(3.2); // inside Dead Hand's reach
    expect(Math.abs(d.body.pos.x)).toBeLessThan(0.3);
    const pull = cues(rig, 'ansel.censerPull');
    expect(pull).toHaveLength(1);
    expect(pull[0].target).toBe(d.id);
    expect(pull[0].scale).toBeCloseTo(5.5, 1);
    expect(pull[0].dir.z).toBeGreaterThan(0.95); // toward Ansel
    expect(a.slots.signature.readyAt - rig.sim.time).toBeGreaterThan(5);
    expect(a.slots.signature.readyAt - rig.sim.time).toBeLessThan(7);
    rig.tap(a, 'signature');
    rig.step(2);
    expect(denied(rig, a, 'signature')).toContain('cooldown');
  });

  it('pulls to the same spot whatever the target\'s health, and sets them down standing still', () => {
    for (const hp of [300, 25]) {
      const { rig, a } = stage();
      const d = foe(rig, 0, -10);
      d.hp = hp;
      rig.tap(a, 'signature');
      rig.run(1.5);
      const gap = dist2(a.body.pos, d.body.pos);
      expect(gap).toBeGreaterThan(2.2);
      expect(gap).toBeLessThan(3.2);
      expect(Math.hypot(d.body.vel.x, d.body.vel.z)).toBeLessThan(0.5);
      expect(d.alive).toBe(true);
    }
  });

  it('reaches 12 m and no farther', () => {
    const near = stage();
    const d1 = foe(near.rig, 0, -11.6);
    near.rig.tap(near.a, 'signature');
    near.rig.run(1.5);
    expect(hitsOn(near.rig, d1)).toHaveLength(1);

    const far = stage();
    const d2 = foe(far.rig, 0, -13);
    far.rig.tap(far.a, 'signature');
    far.rig.run(1.5);
    expect(hitsOn(far.rig, d2)).toHaveLength(0);
    expect(removed(far.rig, 'ansel.censer').map((e) => e.reason)).toEqual(['expire']);
    const end = removed(far.rig, 'ansel.censer')[0].pos;
    expect(Math.hypot(end.x, end.z)).toBeLessThanOrEqual(ANSEL_REACH);
    expect(Math.hypot(end.x, end.z)).toBeGreaterThan(ANSEL_REACH - 1.5);
  });

  it('does not reel in a target who blocked it', () => {
    const { rig, a } = stage();
    const b = brawler(rig, a, 0, -8);
    rig.press(b, 'guard');
    rig.tap(a, 'signature');
    rig.run(1.5);
    const hit = hitsOn(rig, b)[0];
    expect(hit.flags & HitFlag.Blocked).toBeTruthy();
    expect(dist2(a.body.pos, b.body.pos)).toBeGreaterThan(7.5);
    expect(cues(rig, 'ansel.censerPull')).toHaveLength(0);
    expect(spawned(rig, 'ansel.censerPull')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------

describe('Ansel: Null Field (tech1)', () => {
  it('lays a 7 m field for 5 s in which enemy projectiles fizzle, on a 14 s cooldown', () => {
    const { rig, a } = stage();
    const b = brawler(rig, a, 0, -15);
    rig.tap(a, 'tech1');
    rig.run(0.3);
    expect(spawned(rig, 'ansel.nullField')).toHaveLength(0); // still winding up
    rig.run(0.2);
    const zone = spawned(rig, 'ansel.nullField');
    expect(zone).toHaveLength(1);
    expect(zone[0]).toMatchObject({ kind: 'zone', radius: 7, owner: a.id });
    expect(a.vars.nullField).toBe(zone[0].id);
    expect(cues(rig, 'ansel.nullField')[0]).toMatchObject({ scale: 7, dur: 5 });
    expect(a.slots.tech1.readyAt - rig.sim.time).toBeGreaterThan(13);

    rig.tap(b, 'signature');
    rig.run(1.2);
    expect(spawned(rig, 'test.bolt')).toHaveLength(1);
    expect(removed(rig, 'test.bolt').map((e) => e.reason)).toEqual(['cancel']);
    const fizzle = removed(rig, 'test.bolt')[0].pos;
    expect(Math.hypot(fizzle.x, fizzle.z)).toBeGreaterThan(6); // at the edge of the field, not on Ansel
    expect(a.hp).toBe(225);

    // five seconds after it was laid the field is gone and bolts land again
    rig.run(3.9);
    expect(zone[0].alive).toBe(false);
    expect(removed(rig, 'ansel.nullField').map((e) => e.reason)).toEqual(['expire']);
    rig.step(2);
    expect(a.vars.nullField).toBe(0);
    rig.tap(b, 'signature');
    rig.run(1.2);
    expect(hitsOn(rig, a).map((h) => h.damage)).toEqual([20]);
  });

  it('leaves their own and their allies\' projectiles alone', () => {
    const { rig, a } = stage();
    const d = foe(rig, 0, -6);
    const ally = friend(rig, 3, 0);
    lookAt(ally, d.body.pos);
    rig.tap(a, 'tech1');
    rig.run(0.8);
    rig.tap(ally, 'signature');
    rig.run(0.6);
    rig.tap(a, 'signature');
    rig.run(1);
    expect(hitsOn(rig, d).map((h) => h.ability)).toEqual(['brawler.bolt', 'ansel.censer']);
  });

  it('crumbles enemy constructs inside it, and only those', () => {
    const { rig, a } = stage();
    const b = foe(rig, 30, 30, 'test.brawler');
    const ally = friend(rig, 30, -30);
    const wall = raise(rig, b, 'test.wall', 3, -3);
    const dome = raise(rig, b, 'test.dome', -5, 4);
    const outside = raise(rig, b, 'test.wall', 0, -12);
    const friendly = raise(rig, ally, 'test.wall', 0, 5);
    rig.tap(a, 'tech1');
    rig.run(0.3);
    expect(wall.hp).toBe(100);
    rig.run(0.4);
    expect(wall.alive).toBe(false); // 100 health: gone a quarter of a second after the field lands
    expect(dome.alive).toBe(true);
    expect(dome.hp).toBeLessThan(200);
    rig.run(0.6);
    expect(dome.alive).toBe(false); // 200 health: three quarters of a second
    expect(cues(rig, 'ansel.crumble').length).toBeGreaterThanOrEqual(5);
    expect(cues(rig, 'ansel.crumble').some((c) => c.scale === 0)).toBe(true);
    // one raised into the standing field goes the same way
    const late = raise(rig, b, 'test.wall', -3, -3);
    rig.run(0.5);
    expect(late.alive).toBe(false);
    rig.run(3);
    expect(outside.hp).toBe(100);
    expect(friendly.hp).toBe(100);
    expect(removed(rig, 'test.wall').filter((e) => e.reason === 'destroyed')).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------

describe('Ansel: Counter-Current (tech2)', () => {
  const blow = (): HitSpec => hitSpec(30, 'heat', 'fire', { knock: 8, statuses: [[Status.Burning, 3, 5]] });

  it('swallows the next enemy hit whole and Hushes whoever sent it for 2 s, on a 10 s cooldown', () => {
    const { rig, a } = stage();
    const b = brawler(rig, a, 0, -3);
    rig.tap(a, 'tech2');
    rig.run(0.4);
    expect(a.vars.counterUntil).toBeGreaterThan(rig.sim.time);
    expect(cues(rig, 'ansel.counterStance')[0]).toMatchObject({ dur: 0.6 });
    rig.sim.hit(b, a, blow());
    rig.step(2);
    const hit = hitsOn(rig, a)[0];
    expect(hit.damage).toBe(0);
    expect(a.hp).toBe(225);
    expect(rig.sim.hasStatus(a, Status.Burning)).toBe(false);
    expect(Math.hypot(a.body.pos.x, a.body.pos.z)).toBeLessThan(0.05); // not moved an inch
    expect(a.vars.counterUntil).toBe(0);
    const cue = cues(rig, 'ansel.counter');
    expect(cue).toHaveLength(1);
    expect(cue[0]).toMatchObject({ target: b.id, scale: 2 });
    expect(cue[0].dir.z).toBeLessThan(-0.9); // points at the attacker
    expect(rig.sim.hasStatus(b, Status.Hushed)).toBe(true);
    rig.tap(b, 'signature');
    rig.step(2);
    expect(denied(rig, b, 'signature')).toContain('hushed');
    const hushed = timeWith(rig, b, Status.Hushed, 3);
    expect(hushed).toBeGreaterThan(1.8);
    expect(hushed).toBeLessThan(2.1);
    expect(b.hp).toBe(b.maxHp); // the Hush is not a blow
    expect(a.slots.tech2.readyAt - rig.sim.time).toBeGreaterThan(5);
    expect(a.slots.tech2.readyAt - rig.sim.time).toBeLessThan(10);
  });

  it('takes one hit only: the second lands', () => {
    const { rig, a } = stage();
    const b = brawler(rig, a, 0, -3);
    rig.tap(a, 'tech2');
    rig.run(0.4);
    rig.sim.hit(b, a, blow());
    rig.step();
    rig.sim.hit(b, a, hitSpec(30, 'impact', 'neutral'));
    rig.step();
    expect(hitsOn(rig, a).map((h) => h.damage)).toEqual([0, 30]);
    expect(a.hp).toBe(195);
  });

  it('does nothing before the stance is up or after its 0.6 s', () => {
    const early = stage();
    const b1 = brawler(early.rig, early.a, 0, -3);
    early.rig.tap(early.a, 'tech2');
    early.rig.run(0.15); // still drawing breath
    early.rig.sim.hit(b1, early.a, hitSpec(30, 'impact', 'neutral'));
    early.rig.run(0.5);
    expect(early.a.hp).toBe(195);
    expect(early.rig.sim.hasStatus(b1, Status.Hushed)).toBe(false);

    const late = stage();
    const b2 = brawler(late.rig, late.a, 0, -3);
    late.rig.tap(late.a, 'tech2');
    late.rig.run(0.28 + 0.6 + 0.1);
    expect(late.a.vars.counterUntil).toBe(0);
    late.rig.sim.hit(b2, late.a, hitSpec(30, 'impact', 'neutral'));
    late.rig.run(0.5);
    expect(late.a.hp).toBe(195);
    expect(late.rig.sim.hasStatus(b2, Status.Hushed)).toBe(false);
    expect(cues(late.rig, 'ansel.counter')).toHaveLength(0);
  });

  it('answers a real thrown bolt, from any range', () => {
    const { rig, a } = stage();
    const b = brawler(rig, a, 0, -14);
    rig.press(b, 'signature'); // lands about 0.65 s from now
    rig.tap(a, 'tech2'); // up from 0.28 s to 0.88 s
    rig.release(b, 'signature');
    rig.run(1);
    expect(hitsOn(rig, a).map((h) => h.damage)).toEqual([0]);
    expect(a.hp).toBe(225);
    expect(rig.sim.hasStatus(b, Status.Hushed)).toBe(true);
    expect(dist2(a.body.pos, b.body.pos)).toBeGreaterThan(ANSEL_REACH); // the one thing of theirs that travels
  });
});

// ---------------------------------------------------------------------------

describe('Ansel: Grey Walk (mobility)', () => {
  it('moves them 60% faster for 1.5 s, then lets go, on a 9 s cooldown', () => {
    const plain = stage();
    plain.rig.run(0.3);
    const base = walk(plain.rig, plain.a, 1.5);
    plain.rig.run(0.2);
    const baseAfter = walk(plain.rig, plain.a, 1);

    const { rig, a } = stage();
    rig.run(0.3);
    rig.tap(a, 'mobility');
    expect(spawned(rig, 'ansel.greyWalk')).toHaveLength(1); // no wind-up
    expect(cues(rig, 'ansel.greyWalk')[0]).toMatchObject({ scale: 1.6, dur: 1.5 });
    expect(a.vars.greyWalkUntil).toBeGreaterThan(rig.sim.time + 1.4);
    const fast = walk(rig, a, 1.5);
    expect(fast / base).toBeGreaterThan(1.5);
    expect(fast / base).toBeLessThan(1.65);
    expect(fast).toBeGreaterThan(12); // against 8 m at a plain walk
    rig.run(0.2); // let the extra speed bleed off
    const after = walk(rig, a, 1);
    expect(after / baseAfter).toBeGreaterThan(0.95);
    expect(after / baseAfter).toBeLessThan(1.05);
    expect(a.vars.greyWalkUntil).toBe(0);
    expect(removed(rig, 'ansel.greyWalk').map((e) => e.reason)).toEqual(['expire']);
    expect(a.slots.mobility.readyAt - rig.sim.time).toBeGreaterThan(5);
    expect(a.slots.mobility.readyAt - rig.sim.time).toBeLessThan(9);
    expect(a.breath).toBe(100); // it costs no Breath
    rig.tap(a, 'mobility');
    rig.step(2);
    expect(denied(rig, a, 'mobility')).toContain('cooldown');
  });

  it('leaves their hands as they were: Dead Hand is no faster during the walk', () => {
    const span = (walking: boolean): number => {
      const { rig, a } = stage();
      const d = foe(rig, 0, -2.5);
      if (walking) rig.tap(a, 'mobility'); else rig.step();
      const at: number[] = [];
      mash(rig, a, 1.4, d, () => { if (hitsOn(rig, d).length > at.length) at.push(rig.sim.time); return false; });
      expect(at.length).toBeGreaterThanOrEqual(3);
      return at[2] - at[0];
    };
    expect(span(true)).toBeCloseTo(span(false), 5);
  });

  it('steps through a construct in the way, enemy or friendly, without harming it', () => {
    for (const side of ['enemy', 'friendly']) {
      const { rig, a } = stage();
      const owner = side === 'enemy' ? foe(rig, 30, 30, 'test.brawler') : friend(rig, 30, 30);
      const wall = raise(rig, owner, 'test.wall', 0, -4);
      // without the walk the wall holds them
      walk(rig, a, 1.5);
      expect(a.body.pos.z).toBeGreaterThan(-3.6);
      rig.place(a, 0, 0);
      rig.run(0.3);
      rig.tap(a, 'mobility');
      walk(rig, a, 1.5);
      expect(a.body.pos.z).toBeLessThan(-8);
      expect(wall.alive).toBe(true);
      expect(wall.hp).toBe(100);
      const pass = cues(rig, 'ansel.greyWalkPass');
      expect(pass).toHaveLength(1);
      expect(pass[0].scale).toBeGreaterThan(1.5);
      expect(pass[0].scale).toBeLessThan(5);
      expect(pass[0].dir.z).toBeCloseTo(-1, 3);
      expect(a.body.pos.y).toBeLessThan(0.5); // through it, not over it
    }
  });

  it('does not pass the arena\'s own walls or a solid prop', () => {
    const wall = stage();
    wall.rig.place(wall.a, 0, WALL_Z + 5);
    wall.rig.run(0.2);
    wall.rig.tap(wall.a, 'mobility');
    walk(wall.rig, wall.a, 1.5);
    expect(wall.a.body.pos.z).toBeGreaterThan(WALL_Z + 0.5);
    expect(cues(wall.rig, 'ansel.greyWalkPass')).toHaveLength(0);

    const prop = stage();
    prop.rig.sim.col.addDynamic({
      id: 9_000_001, vy: 0, owner: -1,
      shape: { kind: 'box', x: 0, y: 1.5, z: -4, hx: 3, hy: 1.5, hz: 0.5, yaw: 0, mat: Surface.Rock, tag: 'prop:test' },
    });
    prop.rig.tap(prop.a, 'mobility');
    walk(prop.rig, prop.a, 1.5);
    expect(prop.a.body.pos.z).toBeGreaterThan(-3.6);
    expect(prop.a.body.pos.z).toBeLessThan(-2.5); // it is solid, and they did walk up to it
    expect(cues(prop.rig, 'ansel.greyWalkPass')).toHaveLength(0);
  });

  it('will not step through a wall whose far side is a drop', () => {
    const { rig, a } = stage();
    const b = foe(rig, 30, 30, 'test.brawler');
    rig.place(a, CHASM.x - 25, 0);
    face(a, -Math.PI / 2, 0);
    // a wall lying along their path, its far end out over the chasm: 4 m of it, and nothing to stand on behind
    const wall = raise(rig, b, 'test.wall', CHASM.x - 21, 0, 0);
    rig.tap(a, 'mobility');
    walk(rig, a, 1.5);
    rig.run(2);
    expect(wall.alive).toBe(true);
    expect(a.alive).toBe(true);
    expect(a.body.pos.y).toBeGreaterThan(-0.5);
    expect(a.body.pos.x).toBeGreaterThan(CHASM.x - 24); // walked up to it
    expect(a.body.pos.x).toBeLessThan(CHASM.x - 23);
    expect(cues(rig, 'ansel.greyWalkPass')).toHaveLength(0);
  });

  it('nor in mid-jump: a hop does not get them through a wall at the brink', () => {
    /** Jump, then walk forward for `seconds`; returns whether they were in the air when (if) they passed through. */
    const hopAndWalk = (rig: Rig, a: SimFighter, seconds: number): boolean | null => {
      rig.tap(a, 'mobility');
      a.intent.move.jump = true;
      a.intent.move.jumpPressed = true;
      rig.step();
      a.intent.move.jumpPressed = false;
      rig.step(3);
      expect(a.body.grounded).toBe(false);
      a.intent.move.moveY = 1;
      let passedInAir: boolean | null = null;
      for (let i = 0; i < Math.round(seconds / DT); i++) {
        const airborne = !a.body.grounded;
        rig.step();
        if (passedInAir === null && cues(rig, 'ansel.greyWalkPass').length > 0) passedInAir = airborne;
        if (i === 20) a.intent.move.jump = false;
      }
      a.intent.move.moveY = 0;
      return passedInAir;
    };

    const { rig, a } = stage();
    const b = foe(rig, 30, 30, 'test.brawler');
    rig.place(a, CHASM.x - 24, 0);
    face(a, -Math.PI / 2, 0);
    const wall = raise(rig, b, 'test.wall', CHASM.x - 21, 0, 0);
    expect(hopAndWalk(rig, a, 1.4)).toBeNull();
    rig.run(2);
    expect(wall.alive).toBe(true);
    expect(a.alive).toBe(true);
    expect(a.body.pos.y).toBeGreaterThan(-0.5);
    expect(a.body.pos.x).toBeLessThan(CHASM.x - 23);

    // while a hop through a wall on open ground is fine
    const open = stage();
    const c = foe(open.rig, 30, 30, 'test.brawler');
    raise(open.rig, c, 'test.wall', 0, -3);
    expect(hopAndWalk(open.rig, open.a, 1.4)).toBe(true);
    expect(open.a.body.pos.z).toBeLessThan(-6);
  });

  it('is refused while they are rooted, and keeps its cooldown', () => {
    const { rig, a } = stage();
    const b = brawler(rig, a, 0, -5);
    rig.sim.hit(b, a, statusHit(Status.Rooted, 1.5));
    rig.step(2);
    rig.tap(a, 'mobility');
    rig.step(2);
    expect(spawned(rig, 'ansel.greyWalk')).toHaveLength(0);
    expect(a.slots.mobility.readyAt).toBeLessThanOrEqual(rig.sim.time);
    rig.run(1); // the root is over early (The Quiet)
    rig.tap(a, 'mobility');
    rig.step(2);
    expect(spawned(rig, 'ansel.greyWalk')).toHaveLength(1);
  });

  it('is safe in the air and in water', () => {
    const air = stage();
    air.rig.sim.teleport(air.a, v3(0, 12, 0), false);
    air.rig.step(2);
    air.rig.tap(air.a, 'mobility');
    walk(air.rig, air.a, 1.5);
    air.rig.run(3);
    expect(air.a.alive).toBe(true);
    expect(air.a.body.grounded).toBe(true);
    expect(air.a.hp).toBe(225);

    const water = stage();
    water.rig.place(water.a, POOL.x, POOL.z);
    water.rig.run(0.5);
    water.rig.tap(water.a, 'mobility');
    walk(water.rig, water.a, 1.5);
    expect(water.a.alive).toBe(true);
    expect(water.a.hp).toBe(225);
  });
});

// ---------------------------------------------------------------------------

describe('Ansel: Lead Veil (guard)', () => {
  it('sheds 85% of a bolt or a burst from the front, and nothing of a melee blow', () => {
    const { rig, a } = stage();
    const b = brawler(rig, a, 0, -6);
    rig.press(a, 'guard');
    rig.run(0.5);
    expect(a.guarding).toBe(true);
    rig.tap(b, 'signature');
    rig.run(0.8);
    expect(hitsOn(rig, a)[0].damage).toBeCloseTo(3, 5); // 20 from the bolt
    expect(hitsOn(rig, a)[0].flags & HitFlag.Blocked).toBeTruthy();
    rig.sim.hit(b, a, hitSpec(40, 'gust', 'air'));
    rig.step();
    expect(hitsOn(rig, a)[1].damage).toBeCloseTo(6, 5);
    rig.sim.hit(b, a, hitSpec(20, 'impact', 'neutral', { melee: true }));
    rig.step();
    expect(hitsOn(rig, a)[2].damage).toBe(20);
    expect(a.hp).toBeCloseTo(225 - 3 - 6 - 20, 5);
    expect(ANSEL.guard).toMatchObject({ projectileReduction: 0.85, meleeReduction: 0 });
  });

  it('lets a real jab through while it is up', () => {
    const { rig, a } = stage();
    const b = brawler(rig, a, 0, -2.2);
    rig.press(a, 'guard');
    rig.run(0.3);
    rig.tap(b, 'strike');
    rig.run(0.3);
    expect(hitsOn(rig, a)[0].damage).toBe(10);
  });

  it('is frontal: a bolt in the back lands in full', () => {
    const { rig, a } = stage();
    const b = brawler(rig, a, 0, 6); // behind them
    rig.press(a, 'guard');
    rig.run(0.5);
    rig.tap(b, 'signature');
    rig.run(0.8);
    expect(hitsOn(rig, a)[0].damage).toBe(20);
  });
});

// ---------------------------------------------------------------------------

describe('Ansel: Dead Calm (ultimate)', () => {
  it('needs a full meter', () => {
    const { rig, a } = stage();
    a.ult = 99;
    rig.tap(a, 'ultimate');
    rig.run(1.3);
    expect(denied(rig, a, 'ultimate')).toContain('ult');
    expect(rig.seen.entitySpawn).toHaveLength(0);
    expect(cues(rig, 'telegraph.circle')).toHaveLength(0);
    a.ult = 100;
    rig.tap(a, 'ultimate');
    rig.run(1.3);
    expect(spawned(rig, 'ansel.deadCalm')).toHaveLength(1);
    expect(a.ult).toBeLessThan(5);
  });

  it('shows a 20 m ring for a second, then Hushes every enemy inside without hurting anyone', () => {
    const { rig, a } = stage();
    const near = brawler(rig, a, 0, -15);
    const far = brawler(rig, a, 0, -25);
    const ally = friend(rig, 5, 5);
    a.ult = 100;
    rig.tap(a, 'ultimate');
    rig.step(2);
    const tell = cues(rig, 'telegraph.circle');
    expect(tell).toHaveLength(1);
    expect(tell[0]).toMatchObject({ scale: 20, dur: 1 });
    expect(Math.hypot(tell[0].pos.x, tell[0].pos.z)).toBeLessThan(0.1);
    rig.run(0.9);
    expect(spawned(rig, 'ansel.deadCalm')).toHaveLength(0);
    expect(rig.sim.hasStatus(near, Status.Hushed)).toBe(false);
    rig.run(0.2);
    expect(spawned(rig, 'ansel.deadCalm')[0]).toMatchObject({ kind: 'zone', radius: 20 });
    expect(cues(rig, 'ansel.deadCalm')[0]).toMatchObject({ scale: 20, dur: 6 });
    expect(rig.sim.hasStatus(near, Status.Hushed)).toBe(true);
    expect(rig.sim.hasStatus(far, Status.Hushed)).toBe(false);
    expect(rig.sim.hasStatus(ally, Status.Hushed)).toBe(false);
    expect(rig.sim.hasStatus(a, Status.Hushed)).toBe(false);
    rig.run(1);
    expect(rig.seen.hit).toHaveLength(0);
    expect(near.hp).toBe(near.maxHp);
  });

  it('locks signature, techniques and a full ultimate, but not fists', () => {
    const { rig, a } = stage();
    const b = brawler(rig, a, 0, -2.5);
    a.ult = 100;
    b.ult = 100;
    rig.tap(a, 'ultimate');
    rig.run(1.2);
    for (const slot of ['signature', 'tech1', 'tech2', 'ultimate'] as const) {
      rig.tap(b, slot);
      rig.step(2);
      expect(denied(rig, b, slot)).toContain('hushed');
    }
    expect(b.ult).toBe(100);
    rig.tap(b, 'strike');
    rig.run(0.3);
    expect(hitsOn(rig, a)).toHaveLength(1);
  });

  it('lasts 6 s, lets go of anyone who leaves, and takes hold of anyone who comes in', () => {
    const { rig, a } = stage();
    const stays = foe(rig, 0, -18);
    const leaves = foe(rig, 10, 0);
    const comes = foe(rig, 0, 30);
    a.ult = 100;
    rig.tap(a, 'ultimate');
    rig.run(1.1);
    expect(rig.sim.hasStatus(leaves, Status.Hushed)).toBe(true);
    expect(rig.sim.hasStatus(comes, Status.Hushed)).toBe(false);
    rig.place(leaves, 40, 0);
    rig.place(comes, 0, 12);
    rig.run(0.6);
    expect(rig.sim.hasStatus(leaves, Status.Hushed)).toBe(false);
    expect(rig.sim.hasStatus(comes, Status.Hushed)).toBe(true);
    const held = 0.6 + timeWith(rig, stays, Status.Hushed, 8);
    expect(held).toBeGreaterThan(5.8);
    expect(held).toBeLessThan(6.6);
    expect(removed(rig, 'ansel.deadCalm').map((e) => e.reason)).toEqual(['expire']);
    expect(rig.sim.hasStatus(comes, Status.Hushed)).toBe(false);
  });
});

// ---------------------------------------------------------------------------

describe('Ansel: The Quiet (passive)', () => {
  it('cuts every harmful status on them to 60% of its time', () => {
    const cases: [Status, number][] = [
      [Status.Rooted, 1], [Status.Slowed, 3], [Status.Burning, 3], [Status.Hushed, 2], [Status.Frozen, 1.5], [Status.Soaked, 4], [Status.Blinded, 2],
    ];
    for (const [status, asked] of cases) {
      const { rig, a } = stage();
      const b = brawler(rig, a, 0, -5);
      rig.sim.hit(b, a, statusHit(status, asked));
      const lasted = timeWith(rig, a, status, asked + 1);
      expect(lasted).toBeGreaterThan(asked * QUIET - 0.06);
      expect(lasted).toBeLessThan(asked * QUIET + 0.06);
      // the same on a fighter without the passive runs its full time
      rig.sim.hit(a, b, statusHit(status, asked));
      const full = timeWith(rig, b, status, asked + 1);
      expect(full).toBeGreaterThan(asked - 0.06);
    }
    expect(QUIET).toBe(0.6);
  });

  it('cuts a renewal too, and never lengthens what is already running', () => {
    const { rig, a } = stage();
    const b = brawler(rig, a, 0, -5);
    rig.sim.hit(b, a, statusHit(Status.Slowed, 3)); // would end at 3 s: ends at 1.8 s
    let on = timeWith(rig, a, Status.Slowed, 1);
    rig.sim.hit(b, a, statusHit(Status.Slowed, 3)); // renewed at 1 s: 1.8 s more
    on += timeWith(rig, a, Status.Slowed, 4);
    expect(on).toBeGreaterThan(2.74);
    expect(on).toBeLessThan(2.86);

    rig.sim.hit(b, a, statusHit(Status.Slowed, 5)); // ends 3 s from now
    rig.run(1);
    rig.sim.hit(b, a, statusHit(Status.Slowed, 1)); // a shorter one on top changes nothing
    const rest = timeWith(rig, a, Status.Slowed, 4);
    expect(rest).toBeGreaterThan(1.94);
    expect(rest).toBeLessThan(2.06);
  });

  it('leaves helpful statuses at full length', () => {
    const { rig, a } = stage();
    rig.sim.addStatus(a, a, Status.Hasted, 3);
    const lasted = timeWith(rig, a, Status.Hasted, 4);
    expect(lasted).toBeGreaterThan(2.9);
  });

  it('none of their attacks touches a target 13 m away', () => {
    const { rig, a } = stage();
    const d = foe(rig, 0, -13);
    const wall = raise(rig, foe(rig, 30, 30, 'test.brawler'), 'test.wall', 6, -13.5);
    mash(rig, a, 1.3);
    rig.tap(a, 'signature');
    rig.run(1);
    rig.tap(a, 'tech1');
    rig.run(1);
    rig.tap(a, 'tech2');
    rig.run(1.2);
    expect(hitsOn(rig, d)).toHaveLength(0);
    expect(d.hp).toBe(300);
    expect(wall.hp).toBe(100);
    expect(dist2(a.body.pos, d.body.pos)).toBeGreaterThan(12.5);
  });
});

// ---------------------------------------------------------------------------

describe('Ansel: balance and robustness', () => {
  it('takes 4–9 s of sensible play to deal 200 damage to a dummy', () => {
    // palms only, walking after the target
    const p = stage();
    const d1 = foe(p.rig, 0, -2.5);
    const palms = mash(p.rig, p.a, 12, d1, () => d1.hp <= 100);
    expect(palms).toBeGreaterThanOrEqual(4);
    expect(palms).toBeLessThanOrEqual(9);

    // the kit: reel them in with the censer, a full Snuff, then palms
    const k = stage();
    const d2 = foe(k.rig, 0, -10);
    const t0 = k.rig.sim.time;
    k.rig.tap(k.a, 'signature');
    k.rig.run(1);
    lookAt(k.a, d2.body.pos);
    k.rig.hold(k.a, 'strike', 1.25);
    k.rig.run(0.7);
    mash(k.rig, k.a, 12, d2, () => d2.hp <= 100);
    const kit = k.rig.sim.time - t0;
    expect(kit).toBeGreaterThanOrEqual(4);
    expect(kit).toBeLessThanOrEqual(9);
  });

  it('every move is harmless to use with no target: on open ground, at a cliff edge, in the air, in water, at a wall', () => {
    const places: [string, (rig: Rig, a: SimFighter) => void][] = [
      ['open ground', () => {}],
      ['cliff edge', (rig, a) => { rig.place(a, CHASM.x - 20.6, 0); face(a, -Math.PI / 2, -0.4); }],
      ['lava edge', (rig, a) => { rig.place(a, LAVA.x + 10.8, 0); face(a, Math.PI / 2, -0.2); }],
      ['water', (rig, a) => { rig.place(a, POOL.x, POOL.z); face(a, 0, -0.5); }],
      ['wall', (rig, a) => { rig.place(a, 0, WALL_Z + 1); face(a, 0, 0.2); }],
      ['looking straight down', (_rig, a) => { face(a, 0, -1.5); }],
      ['looking straight up', (_rig, a) => { face(a, 0, 1.5); }],
    ];
    const buttons = ['strike', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'] as const;
    for (const [name, put] of places) {
      for (const airborne of [false, true]) {
        const { rig, a } = stage();
        put(rig, a);
        rig.run(0.2);
        const lift = (): void => {
          if (!airborne) return;
          const p = a.body.pos;
          rig.sim.teleport(a, v3(p.x, p.y + 15, p.z), false);
          rig.step(2);
        };
        a.ult = 100;
        for (const b of buttons) {
          lift();
          rig.tap(a, b);
          rig.run(1.3);
        }
        lift();
        rig.hold(a, 'strike', 0.5); // a quick Snuff
        rig.run(0.8);
        lift();
        rig.hold(a, 'strike', 1.3); // and a full one
        rig.run(0.8);
        lift();
        rig.hold(a, 'guard', 0.5);
        rig.run(4);
        expect(errors.mock.calls).toEqual([]);
        expect(rig.seen.hit.filter((h) => h.victim === a.id && h.attacker === a.id)).toHaveLength(0); // nothing of theirs hurts them
        expect(Number.isFinite(a.body.pos.x + a.body.pos.y + a.body.pos.z)).toBe(true);
        // from the ground nothing of theirs takes them over an edge; a lunge started in mid-air over a pit is their own lookout
        if (!airborne || !name.endsWith('edge')) {
          expect(a.alive).toBe(true);
          expect(a.hp).toBe(225);
        }
      }
    }
  });

  it('starts over cleanly after a reset, and a stale stance swallows nothing', () => {
    const { rig, a } = stage();
    const b = brawler(rig, a, 0, -3);
    rig.tap(a, 'tech1');
    rig.run(0.6);
    rig.tap(a, 'tech2');
    rig.run(0.35);
    expect(a.vars.counterUntil).toBeGreaterThan(0);
    rig.sim.resetFighter(a);
    rig.step(2);
    expect(a.vars.counterUntil ?? 0).toBe(0);
    expect(a.vars.nullField ?? 0).toBe(0);
    rig.sim.hit(b, a, hitSpec(30, 'impact', 'neutral'));
    rig.step(2);
    expect(a.hp).toBe(195);
    expect(rig.sim.hasStatus(b, Status.Hushed)).toBe(false);
    // and the passive still works from a clean slate
    rig.sim.hit(b, a, statusHit(Status.Slowed, 2));
    const slowed = timeWith(rig, a, Status.Slowed, 3);
    expect(slowed).toBeGreaterThan(1.14);
    expect(slowed).toBeLessThan(1.26);
  });
});

// ---------------------------------------------------------------------------

describe('Ansel: against a fighter simulated on another client', () => {
  /** Ansel on client 0, a brawler facing them on client 1; `[0]` is each fighter as client 0 sees it, `[1]` as client 1 does. */
  function duel(z: number, latency = 0): { c: Cluster; ansel: SimFighter[]; foe: SimFighter[] } {
    const c = makeCluster(2, { latency });
    for (const cl of c.clients) cl.sim.rules.hpRegen = false;
    const ansel = c.add('ansel', 0, { pos: v3(0, 0, 0), team: 1 });
    const other = c.add('test.brawler', 1, { pos: v3(0, 0, z), yaw: Math.PI, team: 2 });
    c.run(0.5);
    return { c, ansel, foe: other };
  }
  const tap = (c: Cluster, f: Fighter, b: 'strike' | 'signature' | 'tech1' | 'tech2' | 'mobility' | 'ultimate'): void => {
    f.intent[b] = true; c.step(); f.intent[b] = false;
  };

  it('the censer reels them in on their own client, with or without lag', () => {
    for (const latency of [0, 0.08]) {
      const { c, ansel, foe: [b0, b1] } = duel(-9, latency);
      tap(c, ansel[0], 'signature');
      c.run(2);
      expect(b1.hp).toBe(b1.maxHp - 20);
      const gap = dist2(ansel[1].body.pos, b1.body.pos);
      expect(gap).toBeGreaterThan(2);
      expect(gap).toBeLessThan(3.3);
      expect(dist2(ansel[0].body.pos, b0.body.pos)).toBeLessThan(3.6); // and Ansel's client sees them arrive
      expect(c.clients[1].seen.cue.filter((q) => q.name === 'ansel.censerPull')).toHaveLength(1);
    }
  });

  it('Snuff lands and Hushes; Dead Calm locks their abilities where they are played', () => {
    const { c, ansel: [a0], foe: [, b1] } = duel(-5);
    a0.intent.strike = true;
    c.run(1.3);
    a0.intent.strike = false;
    c.run(0.5);
    const hits = c.clients[1].seen.hit.filter((h) => h.victim === b1.id);
    expect(hits.map((h) => h.damage)).toEqual([65]);
    expect(hits[0].ability).toBe('ansel.snuff');
    expect(c.clients[1].sim.hasStatus(b1, Status.Hushed)).toBe(true);

    const calm = duel(-12);
    const [c0] = calm.ansel;
    const [, d1] = calm.foe;
    c0.ult = 100;
    d1.ult = 100;
    tap(calm.c, c0, 'ultimate');
    calm.c.run(1.3);
    expect(calm.c.clients[1].sim.hasStatus(d1, Status.Hushed)).toBe(true);
    tap(calm.c, d1, 'ultimate');
    calm.c.step(2);
    expect(calm.c.clients[1].seen.denied.some((e) => e.f === d1 && e.slot === 'ultimate' && e.why === 'hushed')).toBe(true);
    expect(d1.ult).toBe(100);
    calm.c.run(6.5);
    expect(calm.c.clients[1].sim.hasStatus(d1, Status.Hushed)).toBe(false);
  });

  it('Null Field snuffs their bolt and crumbles their wall; Counter-Current sends the Hush back', () => {
    const { c, ansel: [a0], foe: [b0, b1] } = duel(-12);
    tap(c, b1, 'tech2'); // their wall, 6 m in front of them: inside the field to come
    c.run(0.6);
    const walls = (i: number): number => [...c.clients[i].sim.entities.values()].filter((e) => e.kind === 'con' && e.alive).length;
    expect(walls(0)).toBe(1);
    expect(walls(1)).toBe(1);
    tap(c, a0, 'tech1');
    c.run(1.2);
    expect(walls(0)).toBe(0);
    expect(walls(1)).toBe(0);
    tap(c, b1, 'signature');
    c.run(1.2);
    expect(c.clients[1].seen.entityRemove.filter((e) => e.e.arch === 'test.bolt').map((e) => e.reason)).toEqual(['cancel']);
    expect(a0.hp).toBe(225);

    c.run(4); // the field ends
    b1.intent.signature = true; // a bolt on its way: about 0.6 s
    tap(c, a0, 'tech2');
    b1.intent.signature = false;
    c.run(1);
    expect(a0.hp).toBe(225);
    expect(c.clients[0].seen.hit.filter((h) => h.victim === a0.id).map((h) => h.damage)).toEqual([0]);
    expect(c.clients[1].sim.hasStatus(b1, Status.Hushed)).toBe(true);
    expect(c.clients[0].sim.hasStatus(b0, Status.Hushed)).toBe(true); // mirrored for Ansel's HUD
    expect(b1.hp).toBe(b1.maxHp);
  });

  it('a status sent from another client still lasts 40% less', () => {
    const { c, ansel: [a0, a1], foe: [, b1] } = duel(-5);
    c.clients[1].sim.hit(b1, a1, statusHit(Status.Slowed, 3));
    let on = 0;
    for (let i = 0; i < 240; i++) { c.step(); if (c.clients[0].sim.hasStatus(a0, Status.Slowed)) on += DT; }
    expect(on).toBeGreaterThan(1.7);
    expect(on).toBeLessThan(1.9);
  });
});
