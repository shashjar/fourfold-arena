// Idris Sabbagh: every slot does what its text says, inside the balance framework.

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { v3 } from '../src/core/math';
import {
  defineFighter, fighterDef, hasFighter, hasProjectile, hasZone, HitFlag, hitSpec, ICON_IDS, Status, TUNING,
  type AbilityDef, type Fighter, type Slot,
} from '../src/sim';
import {
  BACKSTAB, BLAST_RANGE, BURROW_SECONDS, DEVIL_LIFE, DEVIL_RADIUS, ERG_DIVE, ERG_LIFE, ERG_RADIUS, ERG_SLOW, GRIT_RANGE, IDRIS,
  KNIFE_BONUS, KNIFE_DAMAGE, KNIFE_DISTANCE, KNIFE_WINDUP, SINKHOLE_LIFE, SINKHOLE_RADIUS, SINKHOLE_REACH, SINKHOLE_SLOW,
  SKIP_DISTANCE,
} from '../src/sim/fighters/idris';
import { MoveMode } from '../src/sim/physics';
import { DT, face, lookAt, makeRig, type Rig } from './helpers/harness';
import './helpers/kit';
import { CHASM, LAVA, POOL, SAND, WALL_Z } from './helpers/world';

/** Yaw that looks along +X, and along −X. */
const EAST = -Math.PI / 2;
const WEST = Math.PI / 2;

/** Idris at the origin looking down −Z, a practice post `dist` metres in front of him, facing him. */
function duel(dist: number, victim = 'dummy', victimYaw = Math.PI): { r: Rig; a: Fighter; b: Fighter } {
  const r = makeRig();
  const a = r.add('idris', { pos: v3(0, 0, 0) });
  const b = r.add(victim, { pos: v3(0, 0, -dist), yaw: victimYaw });
  return { r, a, b };
}

/** Pitch that puts his crosshair on the ground `d` metres ahead. */
const pitchTo = (r: Rig, f: Fighter, d: number): number => -Math.atan2(r.sim.eye(f).y - f.body.pos.y, d);

/** Step until `done()` or `max` seconds have passed; returns the seconds stepped. */
function until(r: Rig, max: number, done: () => boolean): number {
  let t = 0;
  while (t < max && !done()) { r.step(); t += DT; }
  return t;
}

/** Click the strike button steadily for `seconds`. */
function click(r: Rig, f: Fighter, seconds: number): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) { f.intent.strike = i % 6 < 2; r.step(); }
  f.intent.strike = false;
}

/** Click the strike button until `n` darts have left his hands. */
function darts(r: Rig, f: Fighter, n: number): void {
  const thrown = (): number => r.seen.entitySpawn.filter((e) => e.kind === 'proj' && e.owner === f.id).length;
  const from = thrown();
  // one click per beat, so that nothing is left in the input buffer when the last one flies
  for (let i = 0; i < 600 && thrown() - from < n; i++) { f.intent.strike = f.action === null && !f.intent.strike; r.step(); }
  f.intent.strike = false;
}

/** Use Burrow with the forward key down until he is back up; returns the least and greatest x he reached underground. */
function tunnel(r: Rig, f: Fighter, sprint = false): { min: number; max: number } {
  f.intent.move.moveY = 1;
  f.intent.move.sprint = sprint;
  r.tap(f, 'mobility');
  until(r, 0.5, () => f.body.mode === MoveMode.Burrow);
  const span = { min: f.body.pos.x, max: f.body.pos.x };
  for (let i = 0; i < 300 && f.body.mode === MoveMode.Burrow; i++) {
    r.step();
    span.min = Math.min(span.min, f.body.pos.x);
    span.max = Math.max(span.max, f.body.pos.x);
  }
  f.intent.move.moveY = 0;
  f.intent.move.sprint = false;
  return span;
}

/** Seconds a status stays on from now (stepping up to `max`). */
function lasts(r: Rig, f: Fighter, s: Status, max = 4): number {
  let t = 0;
  for (let i = 0; i < Math.round(max / DT); i++) { if (r.sim.hasStatus(f, s)) t += DT; r.step(); }
  return t;
}

const hitsOn = (r: Rig, f: Fighter) => r.seen.hit.filter((h) => h.victim === f.id);
const hurts = (r: Rig, f: Fighter) => r.seen.hit.filter((h) => h.victim === f.id && h.damage > 0);
const liveArch = (r: Rig, arch: string) => [...r.sim.entities.values()].filter((e) => e.alive && e.arch === arch);
const cues = (r: Rig, name: string) => r.seen.cue.filter((c) => c.name === name);
const slow = (r: Rig, from: Fighter, to: Fighter) => r.sim.hit(from, to, hitSpec(0, 'none', 'neutral', { statuses: [[Status.Slowed, 4, 0.3]] }));
const blind = (r: Rig, from: Fighter, to: Fighter) => r.sim.hit(from, to, hitSpec(0, 'none', 'neutral', { statuses: [[Status.Blinded, 4, 4]] }));

let errors: MockInstance;
beforeEach(() => { errors = vi.spyOn(console, 'error').mockImplementation(() => {}); });
// the simulation logs, rather than rethrows, anything a kit callback throws: none may
afterEach(() => {
  const calls = errors.mock.calls.map((c) => c.map(String).join(' '));
  errors.mockRestore();
  expect(calls).toEqual([]);
});

describe('Idris: definitions', () => {
  it('registers the fighter and his archetypes exactly once', () => {
    expect(hasFighter('idris')).toBe(true);
    expect(fighterDef('idris')).toBe(IDRIS);
    expect(() => defineFighter(IDRIS)).toThrow(/Duplicate/);
    expect(hasProjectile('idris.grit')).toBe(true);
    expect(hasProjectile('idris.gritShard')).toBe(true);
    expect(hasZone('idris.sinkhole')).toBe(true);
    expect(hasZone('idris.dustDevil')).toBe(true);
    expect(hasZone('idris.greatErg')).toBe(true);

    expect(IDRIS.name).toBe('Idris Sabbagh');
    expect(IDRIS.title).toBe('the Sifter');
    expect(IDRIS.school).toContain('Stonecaller');
    expect(IDRIS.faction).toBe('Ashen Court');
    expect(IDRIS.role).toBe('Ambusher');
    expect(IDRIS.element).toBe('earth');
    expect(IDRIS.difficulty).toBe(3);
    expect(IDRIS.maxHp).toBe(175);
    expect(IDRIS.colors).toEqual([0xd9b26f, 0x7b3f2a, 0x2f6f6b]);
    expect(IDRIS.quote).toBe("Everything's buried treasure. Even you.");
    expect(IDRIS.bio.split(/[.!?](?:\s|$)/).filter((s) => s.trim().length > 0)).toHaveLength(2);
    expect(IDRIS.hidden).toBeFalsy();
    // fast and fragile: quicker than the default body
    expect(IDRIS.move?.walkSpeed).toBeGreaterThan(5.5);
    expect(IDRIS.move?.sprintSpeed).toBeGreaterThan(7.6);
  });

  it('gives every ability a text, an icon, poses and hints for bots, and obeys the timing rules', () => {
    const abilities = IDRIS.abilities;
    const slots = Object.keys(abilities) as Exclude<Slot, 'guard'>[];
    expect(slots.sort()).toEqual(['heavy', 'mobility', 'signature', 'strike', 'tech1', 'tech2', 'ultimate']);
    const ids = new Set<string>();
    for (const slot of slots) {
      const ab: AbilityDef = abilities[slot];
      expect(ab.slot).toBe(slot);
      expect(ab.id.startsWith('idris.')).toBe(true);
      ids.add(ab.id);
      expect(ab.name.length).toBeGreaterThan(2);
      expect(ab.text.length).toBeGreaterThan(30);
      expect(ICON_IDS).toContain(ab.icon);
      expect(ab.steps.length).toBeGreaterThan(0);
      for (const st of ab.steps) expect(st.pose.length).toBeGreaterThan(0);
      const ai = ab.ai;
      expect(ai).toBeDefined();
      if (ai) expect(ai.range[0]).toBeLessThanOrEqual(ai.range[1]);
    }
    expect(ids.size).toBe(7);

    // strikes: quick, a chain of four with the stronger beat last
    expect(abilities.strike.steps).toHaveLength(4);
    for (const st of abilities.strike.steps) {
      expect(st.windup).toBeGreaterThanOrEqual(0.08);
      expect(st.windup).toBeLessThanOrEqual(0.2);
    }
    // heavy: charged, at least 0.3 s
    expect(abilities.heavy.hold).toBeDefined();
    expect(abilities.heavy.steps[0].windup).toBeGreaterThanOrEqual(0.3);
    // signature and techniques: at least 0.28 s before anything happens
    for (const slot of ['signature', 'tech1', 'tech2'] as const) expect(abilities[slot].steps[0].windup).toBeGreaterThanOrEqual(0.28);
    // Glass Knife can pass 50 damage, so it takes half a second (and shows a line: see its own test)
    expect(KNIFE_DAMAGE + KNIFE_BONUS).toBeGreaterThan(50);
    expect(abilities.tech2.steps[0].windup).toBeGreaterThanOrEqual(0.5);
    expect(abilities.ultimate.steps[0].windup).toBeGreaterThanOrEqual(0.5);
    // cooldowns from the roster
    expect(abilities.signature.cooldown).toBe(9);
    expect(abilities.tech1.cooldown).toBe(13);
    expect(abilities.tech2.cooldown).toBe(7);
    expect(abilities.mobility.cooldown).toBe(10);
    // sand needs no footing: nothing of his demands the ground
    for (const slot of slots) expect(abilities[slot].needsGround).toBeFalsy();

    expect(IDRIS.guard.name).toBe('Veil');
    expect(IDRIS.guard.text.length).toBeGreaterThan(30);
    expect(ICON_IDS).toContain(IDRIS.guard.icon);
    expect(IDRIS.passive.name).toBe('Soft Step');
    expect(IDRIS.passive.text.length).toBeGreaterThan(10);
  });
});

describe('Idris: Grit (strike)', () => {
  it('flicks three darts for 9 and a shard for 15 at 45 m/s, for 4 Breath each', () => {
    const { r, a, b } = duel(10);
    b.mods.knockTaken = 0;
    darts(r, a, 4);
    r.run(0.5);
    expect(hitsOn(r, b).map((h) => h.damage)).toEqual([9, 9, 9, 15]);
    expect(hitsOn(r, b).every((h) => h.ability === 'idris.grit')).toBe(true);
    expect(a.breath).toBeCloseTo(TUNING.breathMax - 16, 5);
    expect(a.slots.strike.readyAt).toBe(0); // no cooldown
    const shots = r.seen.entitySpawn.filter((e) => e.kind === 'proj');
    expect(shots.map((e) => e.arch)).toEqual(['idris.grit', 'idris.grit', 'idris.grit', 'idris.gritShard']);
    for (const p of shots) {
      if (p.kind !== 'proj') continue;
      expect(Math.hypot(p.vel.x, p.vel.y, p.vel.z)).toBeCloseTo(45, 3);
      expect(p.vel.z).toBeLessThan(-44); // straight down the crosshair
    }
    // the darts nudge, they do not shove
    expect(r.seen.hitSent[0].spec.knock).toBeGreaterThanOrEqual(2);
    expect(r.seen.hitSent[3].spec.knock).toBeLessThanOrEqual(4);
  });

  it('reaches 18 metres and no further', () => {
    const near = duel(GRIT_RANGE - 0.7);
    darts(near.r, near.a, 1);
    near.r.run(0.6);
    expect(hitsOn(near.r, near.b)).toHaveLength(1);
    const far = duel(GRIT_RANGE + 2);
    darts(far.r, far.a, 1);
    far.r.run(0.8);
    expect(hitsOn(far.r, far.b)).toHaveLength(0);
    expect(far.r.seen.entityRemove.some((e) => e.e.arch === 'idris.grit' && e.reason === 'expire')).toBe(true);
  });

  it('deals ranged strike damage per second inside the framework', () => {
    const { r, a, b } = duel(10);
    b.mods.knockTaken = 0;
    const seconds = 6;
    click(r, a, seconds);
    const dps = (b.maxHp - b.hp) / seconds;
    expect(dps).toBeGreaterThanOrEqual(30);
    expect(dps).toBeLessThanOrEqual(38);
  });
});

describe('Idris: Sandblast (heavy)', () => {
  it('at the shortest hold deals 25, Blinds for 0.8 s, breaks guard and shoves away, with the cone shown while it charges', () => {
    const { r, a, b } = duel(5);
    r.hold(a, 'strike', 0.3); // it lets go by itself at the minimum
    const wait = until(r, 1, () => hitsOn(r, b).length > 0);
    expect(0.3 + wait).toBeCloseTo(0.4, 1);
    const tell = cues(r, 'telegraph.cone');
    expect(tell.length).toBeGreaterThanOrEqual(1);
    expect(tell[0].scale).toBe(BLAST_RANGE);
    expect(tell[0].dir.z).toBeCloseTo(-1, 5);
    expect(cues(r, 'idris.sandblast')).toHaveLength(1);
    const hit = hitsOn(r, b)[0];
    expect(hit.damage).toBeCloseTo(25, 5);
    expect(hit.weight).toBe('heavy');
    expect(hit.ability).toBe('idris.sandblast');
    expect(r.seen.hitSent[0].spec.guardBreak).toBe(true);
    expect(a.breath).toBeCloseTo(TUNING.breathMax - TUNING.heavyBreath, 0);
    const blinded = lasts(r, b, Status.Blinded);
    expect(blinded).toBeGreaterThan(0.75);
    expect(blinded).toBeLessThan(0.85);
    expect(b.body.pos.z).toBeLessThan(-6); // blown back, away from him
    expect(Math.abs(b.body.pos.x)).toBeLessThan(0.3);
  });

  it('fully charged deals 50, inside the heavy budget, and Blinds for 1.5 s', () => {
    const { r, a, b } = duel(5);
    r.hold(a, 'strike', 1.2);
    until(r, 1, () => hitsOn(r, b).length > 0);
    const hit = hitsOn(r, b)[0];
    expect(hit.damage).toBeCloseTo(50, 5);
    expect(hit.damage).toBeGreaterThanOrEqual(40);
    expect(hit.damage).toBeLessThanOrEqual(70);
    expect(b.statuses[Status.Blinded].mag).toBeLessThan(6); // sees less far than the default Blind
    const blinded = lasts(r, b, Status.Blinded);
    expect(blinded).toBeGreaterThan(1.45);
    expect(blinded).toBeLessThan(1.55);
  });

  it('is a cone seven metres long: it misses what is beside him or beyond it', () => {
    const { r, a, b } = duel(6);
    const beside = r.add('dummy', { pos: v3(5, 0, 0) });
    const beyond = r.add('dummy', { pos: v3(0, 0, -9.5) });
    const flank = r.add('dummy', { pos: v3(1.5, 0, -5) }); // inside the cone, off the centre line
    b.mods.knockTaken = 0;
    r.hold(a, 'strike', 0.7);
    r.run(0.4);
    expect(hurts(r, b)).toHaveLength(1);
    expect(hurts(r, flank)).toHaveLength(1);
    expect(beside.hp).toBe(beside.maxHp);
    expect(beyond.hp).toBe(beyond.maxHp);
    // between the two ends of the charge
    expect(hurts(r, b)[0].damage).toBeGreaterThan(25);
    expect(hurts(r, b)[0].damage).toBeLessThan(50);
  });

  it('is a gust of sand: it scatters a dust cloud in its way and raises one over sand', () => {
    const r = makeRig();
    const a = r.add('idris', { pos: v3(SAND.x, 0, SAND.z) });
    face(a, 0, pitchTo(r, a, 3));
    r.tap(a, 'tech1');
    r.run(0.7);
    expect(liveArch(r, 'idris.dustDevil')).toHaveLength(1);
    face(a, 0, 0);
    r.hold(a, 'strike', 0.5);
    r.run(0.3);
    expect(liveArch(r, 'idris.dustDevil')).toHaveLength(0);
    expect(r.seen.entityRemove.some((e) => e.e.arch === 'idris.dustDevil' && e.reason === 'reaction')).toBe(true);
    expect(liveArch(r, 'chem.dust')).toHaveLength(1);

    // on rock there is nothing to raise
    const rock = makeRig();
    const c = rock.add('idris', { pos: v3(0, 0, 0) });
    rock.hold(c, 'strike', 0.5);
    rock.run(0.3);
    expect(liveArch(rock, 'chem.dust')).toHaveLength(0);
  });
});

describe('Idris: Sinkhole (signature)', () => {
  it('opens under the crosshair for 5 s, Slowing enemies in it by 40% and hurting them for 8 a second', () => {
    const { r, a, b } = duel(10);
    face(a, 0, pitchTo(r, a, 10));
    r.tap(a, 'signature');
    r.run(0.2);
    expect(liveArch(r, 'idris.sinkhole')).toHaveLength(0); // still winding up
    r.run(0.2);
    const zone = liveArch(r, 'idris.sinkhole')[0];
    if (!zone || zone.kind !== 'zone') throw new Error('no sinkhole');
    const born = zone.born;
    expect(Math.hypot(zone.pos.x, zone.pos.z + 10)).toBeLessThan(0.3);
    expect(zone.pos.y).toBeCloseTo(0, 5);
    expect(zone.until - zone.born).toBeCloseTo(SINKHOLE_LIFE, 5);
    const cue = cues(r, 'idris.sinkhole')[0];
    expect(cue.scale).toBe(SINKHOLE_RADIUS);
    expect(cue.dur).toBe(SINKHOLE_LIFE);
    expect(a.slots.signature.readyAt - r.sim.time).toBeGreaterThan(8.5);
    expect(a.slots.signature.readyAt - r.sim.time).toBeLessThanOrEqual(9);

    r.run(0.5);
    expect(zone.radius).toBeCloseTo(SINKHOLE_RADIUS, 5); // fully open
    expect(r.sim.hasStatus(b, Status.Slowed)).toBe(true);
    expect(b.statuses[Status.Slowed].mag).toBeCloseTo(SINKHOLE_SLOW, 5);
    expect(b.body.stats.speedMul).toBeCloseTo(1 - SINKHOLE_SLOW, 5);
    // two seconds in: 8 a second, in ticks that guard cannot stop
    r.run(born + 2.05 - r.sim.time);
    expect(b.maxHp - b.hp).toBeCloseTo(16, 5);
    expect(hitsOn(r, b).every((h) => (h.flags & HitFlag.World) !== 0 && h.ability === 'idris.sinkhole')).toBe(true);
    // it closes after five seconds and lets go half a second later
    r.run(born + SINKHOLE_LIFE + 0.1 - r.sim.time);
    expect(liveArch(r, 'idris.sinkhole')).toHaveLength(0);
    expect(b.maxHp - b.hp).toBeLessThanOrEqual(8 * SINKHOLE_LIFE);
    expect(b.maxHp - b.hp).toBeGreaterThanOrEqual(8 * SINKHOLE_LIFE - 4);
    r.run(0.6);
    expect(r.sim.hasStatus(b, Status.Slowed)).toBe(false);
    expect(a.hp).toBe(a.maxHp);
  });

  it('reaches 15 metres, spares what stands outside it, and does not Slow him', () => {
    const r = makeRig();
    const a = r.add('idris', { pos: v3(0, 0, 0) });
    const outside = r.add('dummy', { pos: v3(SINKHOLE_RADIUS + 1.5, 0, -SINKHOLE_REACH) });
    face(a, 0, -0.02); // the crosshair meets the ground far beyond its reach
    r.tap(a, 'signature');
    r.run(1.5);
    const zone = liveArch(r, 'idris.sinkhole')[0];
    expect(Math.hypot(zone.pos.x, zone.pos.z)).toBeCloseTo(SINKHOLE_REACH, 1);
    expect(outside.hp).toBe(outside.maxHp);
    expect(r.sim.hasStatus(outside, Status.Slowed)).toBe(false);
    r.place(a, zone.pos.x, zone.pos.z);
    r.run(1.2);
    expect(r.sim.hasStatus(a, Status.Slowed)).toBe(false);
    expect(a.hp).toBe(a.maxHp);
  });
});

describe('Idris: Dust Devil (tech1)', () => {
  it('raises a cloud six metres across for 5 s that hides what is in it and Blinds enemies inside', () => {
    const { r, a, b } = duel(8, 'test.brawler');
    const beside = r.add('test.brawler', { pos: v3(8, 0, 0) });
    face(a, 0, pitchTo(r, a, 8));
    r.tap(a, 'tech1');
    r.run(0.2);
    expect(liveArch(r, 'idris.dustDevil')).toHaveLength(0);
    r.run(0.2);
    const zone = liveArch(r, 'idris.dustDevil')[0];
    if (!zone || zone.kind !== 'zone') throw new Error('no cloud');
    const born = zone.born;
    expect(Math.hypot(zone.pos.x, zone.pos.z + 8)).toBeLessThan(0.3);
    expect(zone.until - zone.born).toBeCloseTo(DEVIL_LIFE, 5);
    expect(zone.def.obscures).toBe(true);
    expect(cues(r, 'idris.dustDevil')[0].scale).toBe(DEVIL_RADIUS);
    expect(a.slots.tech1.readyAt - r.sim.time).toBeGreaterThan(12.5);
    r.run(0.5);
    expect(zone.radius).toBeCloseTo(DEVIL_RADIUS, 5);

    // nobody sees into it; a clear line elsewhere is still clear
    expect(r.sim.obscured(r.sim.eye(a), r.sim.chest(b))).toBe(true);
    expect(r.sim.obscured(r.sim.eye(a), r.sim.chest(beside))).toBe(false);
    // the enemy inside is Blinded to three metres, and takes no damage from it
    expect(r.sim.hasStatus(b, Status.Blinded)).toBe(true);
    expect(b.statuses[Status.Blinded].mag).toBe(3);
    expect(r.sim.hasStatus(beside, Status.Blinded)).toBe(false);
    expect(b.hp).toBe(b.maxHp);
    // he can stand in it unharmed and unblinded
    r.place(a, 1, -8);
    r.run(0.5);
    expect(r.sim.hasStatus(a, Status.Blinded)).toBe(false);
    // stepping out of it clears the eyes within half a second
    r.place(b, 0, -20);
    r.run(0.5);
    expect(r.sim.hasStatus(b, Status.Blinded)).toBe(false);

    r.run(born + DEVIL_LIFE - 0.1 - r.sim.time);
    expect(liveArch(r, 'idris.dustDevil')).toHaveLength(1);
    r.run(0.2);
    expect(liveArch(r, 'idris.dustDevil')).toHaveLength(0);
  });

  it('is blown away by an enemy gust', () => {
    const { r, a, b } = duel(12, 'test.brawler');
    face(a, 0, pitchTo(r, a, 6));
    r.tap(a, 'tech1');
    r.run(1);
    expect(liveArch(r, 'idris.dustDevil')).toHaveLength(1);
    r.sim.spawnProjectile(b, 'test.gust'); // the brawler faces him: the gust flies through the cloud
    r.run(0.5);
    expect(liveArch(r, 'idris.dustDevil')).toHaveLength(0);
  });
});

describe('Idris: Glass Knife (tech2)', () => {
  it('shows its line for half a second, then lunges four metres and stabs for 35 from the front', () => {
    const { r, a, b } = duel(5);
    b.mods.knockTaken = 0;
    r.tap(a, 'tech2');
    r.run(KNIFE_WINDUP - 0.07);
    expect(hitsOn(r, b)).toHaveLength(0);
    expect(a.body.pos.z).toBeCloseTo(0, 2); // he has not moved yet
    const lines = cues(r, 'telegraph.line');
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const l of lines) {
      expect(l.scale).toBeGreaterThanOrEqual(KNIFE_DISTANCE);
      expect(l.dir.z).toBeCloseTo(-1, 5);
    }
    const wait = until(r, 1, () => hitsOn(r, b).length > 0);
    expect(wait).toBeLessThan(0.3);
    const hit = hitsOn(r, b)[0];
    expect(hit.damage).toBe(KNIFE_DAMAGE);
    expect(hit.ability).toBe('idris.glassKnife');
    expect(r.seen.hitSent[0].spec.melee).toBe(true);
    expect(cues(r, 'idris.glassKnife')).toHaveLength(1);
    expect(cues(r, 'idris.glassKnifeStab')[0].scale).toBe(0);
    expect(cues(r, 'idris.glassKnifeStab')[0].target).toBe(b.id);
    r.run(0.6);
    // he stops at his target, not beyond it
    expect(a.body.pos.z).toBeLessThan(-2.5);
    expect(a.body.pos.z).toBeGreaterThan(-4.6);
    expect(hitsOn(r, b)).toHaveLength(1);
    expect(a.slots.tech2.readyAt - r.sim.time).toBeGreaterThan(5.5);
    expect(a.slots.tech2.readyAt - r.sim.time).toBeLessThanOrEqual(7);
    expect(a.action).toBeNull();
  });

  it('deals 60 to a Slowed or Blinded target, and exactly 60 from behind', () => {
    const slowed = duel(5);
    slow(slowed.r, slowed.a, slowed.b);
    slowed.r.tap(slowed.a, 'tech2');
    slowed.r.run(1);
    expect(hurts(slowed.r, slowed.b).map((h) => h.damage)).toEqual([KNIFE_DAMAGE + KNIFE_BONUS]);
    expect(cues(slowed.r, 'idris.glassKnifeStab')[0].scale).toBe(1);

    const blinded = duel(5);
    blind(blinded.r, blinded.a, blinded.b);
    blinded.r.tap(blinded.a, 'tech2');
    blinded.r.run(1);
    expect(hurts(blinded.r, blinded.b).map((h) => h.damage)).toEqual([60]);

    // the post has its back to him: the knife's own bonus, not Soft Step on top of it
    const behind = duel(5, 'dummy', 0);
    behind.r.tap(behind.a, 'tech2');
    behind.r.run(1);
    const hit = hurts(behind.r, behind.b)[0];
    expect(hit.damage).toBe(60);
    expect(hit.flags & HitFlag.FromBehind).toBe(HitFlag.FromBehind);
    expect(hit.weight).toBe('heavy');
    expect(hurts(behind.r, behind.b)).toHaveLength(1);
  });

  it('whiffs past four metres and follows his aim: a level lunge on the ground, a dive from the air', () => {
    const far = duel(8);
    far.r.tap(far.a, 'tech2');
    far.r.run(1.5);
    expect(far.b.hp).toBe(far.b.maxHp);
    expect(-far.a.body.pos.z).toBeGreaterThan(KNIFE_DISTANCE - 0.2);
    expect(-far.a.body.pos.z).toBeLessThan(KNIFE_DISTANCE + 1.5);
    expect(far.a.body.pos.y).toBeCloseTo(0, 2);

    // looking down at his feet from the ground: he still goes forward
    const down = duel(4);
    face(down.a, 0, -1.2);
    down.r.tap(down.a, 'tech2');
    down.r.run(1);
    expect(hurts(down.r, down.b)).toHaveLength(1);

    // from above: he dives along his aim onto the post
    const r = makeRig();
    const a = r.add('idris', { pos: v3(0, 0, 0) });
    const b = r.add('dummy', { pos: v3(0, 0, -3) });
    r.place(a, 0, 0, 7);
    face(a, 0, -0.9);
    r.tap(a, 'tech2');
    r.run(1.5);
    expect(hurts(r, b).length).toBe(1);
    expect(a.alive).toBe(true);
    expect(a.hp).toBe(a.maxHp);
  });
});

describe('Idris: Burrow (mobility)', () => {
  it('tunnels at 8 m/s for 1.8 s out of reach of everything, under a dust trail, and erupts for 15', () => {
    const r = makeRig();
    const a = r.add('idris', { pos: v3(0, 0, 0) });
    const foe = r.add('test.brawler', { pos: v3(3, 0, -4) });
    a.intent.move.moveY = 1;
    r.run(0.3); // already walking
    r.tap(a, 'mobility');
    until(r, 0.5, () => a.body.mode === MoveMode.Burrow);
    expect(a.body.mode).toBe(MoveMode.Burrow);
    expect(a.body.pos.y).toBeLessThan(-1);
    const dive = cues(r, 'idris.burrowDive')[0];
    expect(dive.scale).toBe(0);
    expect(dive.dur).toBe(BURROW_SECONDS);
    expect(a.slots.mobility.readyAt - r.sim.time).toBeGreaterThan(9.5);
    const t0 = r.sim.time;

    // nothing reaches him down there: not a blow, not a zone
    r.sim.hit(foe, a, hitSpec(50, 'impact', 'neutral', { statuses: [[Status.Rooted, 1]] }));
    r.sim.spawnZone(foe, 'test.fire', a.body.pos);
    r.run(0.7);
    expect(a.hp).toBe(a.maxHp);
    expect(r.sim.hasStatus(a, Status.Rooted)).toBe(false);
    expect(hitsOn(r, a).every((h) => (h.flags & HitFlag.Dodged) !== 0)).toBe(true);
    expect(Math.hypot(a.body.vel.x, a.body.vel.z)).toBeCloseTo(8, 1);

    // a post waits where he will come up
    const post = r.add('dummy', { pos: v3(0, 0, dive.pos.z - 8 * BURROW_SECONDS - 1.2), yaw: Math.PI });
    until(r, 2, () => a.body.mode !== MoveMode.Burrow);
    expect(r.sim.time - t0).toBeGreaterThan(BURROW_SECONDS - 0.1);
    expect(r.sim.time - t0).toBeLessThan(BURROW_SECONDS + 0.1);
    a.intent.move.moveY = 0;
    const up = cues(r, 'idris.burrowErupt')[0];
    expect(up).toBeDefined();
    const dug = dive.pos.z - up.pos.z;
    expect(dug).toBeGreaterThan(13.5);
    expect(dug).toBeLessThan(8 * BURROW_SECONDS + 0.3);
    // a skirmisher's mobility: about 1.5 m per second of cooldown
    expect(dug / IDRIS.abilities.mobility.cooldown).toBeGreaterThan(1.3);
    expect(dug / IDRIS.abilities.mobility.cooldown).toBeLessThan(2);
    // the ridge of dust that gives him away, all the way along
    const trail = cues(r, 'idris.burrowTrail');
    expect(trail.length).toBeGreaterThanOrEqual(12);
    expect(trail[trail.length - 1].pos.y).toBeCloseTo(0, 5);
    expect(trail[trail.length - 1].dir.z).toBeCloseTo(-1, 3);
    expect(trail[trail.length - 1].pos.z).toBeLessThan(trail[0].pos.z - 10);

    // the eruption: 15 to the post in front of him, popped off its feet
    r.run(0.1);
    expect(a.body.pos.y).toBeCloseTo(0, 2);
    const hit = hurts(r, post)[0];
    expect(hit.damage).toBe(15);
    expect(hit.ability).toBe('idris.burrow');
    let top = 0;
    for (let i = 0; i < 60; i++) { r.step(); top = Math.max(top, post.body.pos.y); }
    expect(top).toBeGreaterThan(0.3);
    expect(post.body.pos.z).toBeLessThan(dive.pos.z - 8 * BURROW_SECONDS - 1.2); // and away from him
    expect(a.body.grounded).toBe(true);
    expect(a.action).toBeNull();
    expect(foe.hp).toBe(foe.maxHp); // far behind: untouched
  });

  it('goes at one pace whether or not he sprints, steers with the keys, and comes up early on a jump', () => {
    const r = makeRig();
    const a = r.add('idris', { pos: v3(0, 0, 0) });
    a.intent.move.moveY = 1;
    a.intent.move.sprint = true;
    r.tap(a, 'mobility');
    until(r, 0.5, () => a.body.mode === MoveMode.Burrow);
    r.run(0.6);
    expect(Math.hypot(a.body.vel.x, a.body.vel.z)).toBeLessThan(8.8);
    expect(Math.hypot(a.body.vel.x, a.body.vel.z)).toBeGreaterThan(7.8);
    // turn right: the tunnel turns with him
    a.intent.move.sprint = false;
    face(a, EAST, 0);
    r.run(0.5);
    expect(a.body.vel.x).toBeGreaterThan(7);
    expect(Math.abs(a.body.vel.z)).toBeLessThan(1);
    // jump: up he comes, well before the 1.8 s are out
    a.intent.move.moveY = 0;
    a.intent.move.jump = true;
    r.step(2);
    a.intent.move.jump = false;
    expect(a.body.mode).toBe(MoveMode.Normal);
    expect(cues(r, 'idris.burrowErupt')).toHaveLength(1);
    r.run(1.5);
    expect(a.body.grounded).toBe(true);
    expect(a.body.pos.y).toBeCloseTo(0, 2);

    // standing still underground is allowed too: he comes up where he went down
    const still = makeRig();
    const s = still.add('idris', { pos: v3(4, 0, 4) });
    still.tap(s, 'mobility');
    still.run(BURROW_SECONDS + 0.5);
    expect(s.body.mode).toBe(MoveMode.Normal);
    expect(Math.hypot(s.body.pos.x - 4, s.body.pos.z - 4)).toBeLessThan(0.1);
    expect(s.body.pos.y).toBeCloseTo(0, 2);
  });

  it('passes under a wall and never comes up inside one', () => {
    // far enough from the wall to pass right under it
    const under = makeRig();
    const a = under.add('idris', { pos: v3(0, 0, WALL_Z + 8) });
    a.intent.move.moveY = 1;
    under.tap(a, 'mobility');
    until(under, 3, () => cues(under, 'idris.burrowErupt').length > 0);
    a.intent.move.moveY = 0;
    under.run(0.5);
    expect(a.body.pos.z).toBeLessThan(WALL_Z - 1);
    expect(a.body.pos.y).toBeCloseTo(0, 2);

    // timed to run out right under it: he comes up at the last clear spot of the tunnel
    for (const start of [WALL_Z + 13.6, WALL_Z + 14.2, WALL_Z + 14.8]) {
      const r = makeRig();
      const c = r.add('idris', { pos: v3(0, 0, start) });
      c.intent.move.moveY = 1;
      r.tap(c, 'mobility');
      until(r, 3, () => cues(r, 'idris.burrowErupt').length > 0);
      c.intent.move.moveY = 0;
      r.run(0.5);
      expect(c.body.mode).toBe(MoveMode.Normal);
      expect(c.body.pos.y).toBeCloseTo(0, 2);
      expect(c.body.grounded).toBe(true);
      // clear of the wall, whose faces are half a metre either side of WALL_Z
      expect(Math.abs(c.body.pos.z - WALL_Z)).toBeGreaterThan(0.5 + 0.3);
      // and free to walk away
      const z = c.body.pos.z;
      face(c, z > WALL_Z ? Math.PI : 0, 0);
      c.intent.move.moveY = 1;
      r.run(0.5);
      expect(Math.abs(c.body.pos.z - z)).toBeGreaterThan(1.5);
    }
  });

  it('stops short of cliffs, lava and deep water, and slides along them', () => {
    // straight at the chasm (it opens at x = CHASM.x - 20), sprinting
    const cliff = makeRig();
    const edge = CHASM.x - 20;
    const a = cliff.add('idris', { pos: v3(edge - 5, 0, 0), yaw: EAST });
    let span = tunnel(cliff, a, true);
    cliff.run(1);
    expect(span.max).toBeLessThan(edge - 0.3);
    expect(span.max).toBeGreaterThan(edge - 1.5); // but he did get there
    expect(a.body.pos.x).toBeLessThan(edge - 0.3);
    expect(a.body.pos.y).toBeCloseTo(0, 2);
    expect(a.body.mode).toBe(MoveMode.Normal);
    expect(a.alive).toBe(true);
    expect(cues(cliff, 'idris.burrowErupt')).toHaveLength(1);

    // at an angle to it: he slides along the edge instead of stopping dead
    const slide = makeRig();
    const d = slide.add('idris', { pos: v3(edge - 2, 0, 0), yaw: -Math.PI / 4 });
    span = tunnel(slide, d);
    slide.run(1);
    expect(span.max).toBeLessThan(edge - 0.3);
    expect(d.body.pos.z).toBeLessThan(-6);
    expect(d.body.pos.y).toBeCloseTo(0, 2);

    // toward the lava pit (it starts at x = LAVA.x + 10)
    const lava = makeRig();
    const brink = LAVA.x + 10;
    const l = lava.add('idris', { pos: v3(brink + 4, 0, 0), yaw: WEST });
    span = tunnel(lava, l);
    lava.run(1);
    expect(span.min).toBeGreaterThan(brink + 0.3);
    expect(span.min).toBeLessThan(brink + 1.5);
    expect(l.hp).toBe(l.maxHp);
    expect(l.body.pos.y).toBeCloseTo(0, 2);

    // toward the deep pool (it starts at x = POOL.x - 10)
    const pool = makeRig();
    const shore = POOL.x - 10;
    const p = pool.add('idris', { pos: v3(shore - 4, 0, 0), yaw: EAST });
    span = tunnel(pool, p);
    pool.run(1);
    expect(span.max).toBeLessThan(shore - 0.3);
    expect(span.max).toBeGreaterThan(shore - 1.5);
    expect(p.body.pos.y).toBeCloseTo(0, 2);
  });

  it('never comes up over an edge, whenever the dive runs out and whichever way he came', () => {
    const edge = CHASM.x - 20;
    for (const yaw of [EAST, EAST + 0.5, EAST - 0.9]) {
      for (let s = 1.5; s <= 18; s += 0.25) {
        const r = makeRig();
        const a = r.add('idris', { pos: v3(edge - s, 0, 0), yaw });
        tunnel(r, a, s % 0.5 === 0); // sprinting on every other run
        r.run(1.2); // keys let go as he comes up: whatever speed he has left must not carry him over
        expect(a.body.pos.x).toBeLessThan(edge - 0.2);
        expect(a.body.pos.y).toBeCloseTo(0, 2);
      }
    }
    const brink = LAVA.x + 10;
    for (const yaw of [WEST, WEST + 0.6]) {
      for (let s = 1.5; s <= 18; s += 0.25) {
        const r = makeRig();
        const a = r.add('idris', { pos: v3(brink + s, 0, 0), yaw });
        tunnel(r, a);
        r.run(1.2);
        expect(a.body.pos.x).toBeGreaterThan(brink + 0.2);
        expect(a.hp).toBe(a.maxHp);
      }
    }
    // on open ground he does come up still moving
    const open = makeRig();
    const o = open.add('idris', { pos: v3(0, 0, 0), yaw: EAST });
    tunnel(open, o);
    expect(Math.hypot(o.body.vel.x, o.body.vel.z)).toBeGreaterThan(4);
  });

  it('where he cannot dig (in the air, on a pillar, swimming, in lava) he skips six metres instead, untouchable on the way', () => {
    // in the air
    const air = makeRig();
    const a = air.add('idris', { pos: v3(0, 0, 0) });
    const foe = air.add('test.brawler', { pos: v3(0, 0, 5) });
    air.place(a, 0, 0, 8);
    air.tap(a, 'mobility');
    air.run(0.2);
    expect(a.body.mode).not.toBe(MoveMode.Burrow);
    const skip = cues(air, 'idris.burrowSkip')[0];
    expect(skip.scale).toBe(SKIP_DISTANCE);
    expect(skip.dir.z).toBeCloseTo(-1, 5);
    air.sim.hit(foe, a, hitSpec(30, 'impact', 'neutral'));
    expect(hitsOn(air, a)[0].flags & HitFlag.Dodged).toBe(HitFlag.Dodged);
    air.run(0.2);
    expect(-a.body.pos.z).toBeGreaterThan(SKIP_DISTANCE - 0.5);
    expect(a.body.pos.y).toBeGreaterThan(6); // level, not a dive
    air.run(2.5);
    expect(a.body.grounded).toBe(true);
    expect(a.body.pos.y).toBeCloseTo(0, 2);
    expect(-a.body.pos.z).toBeLessThan(SKIP_DISTANCE + 8);
    expect(a.hp).toBe(a.maxHp);
    expect(a.action).toBeNull();
    expect(cues(air, 'idris.burrowErupt')).toHaveLength(0); // nothing to erupt from
    expect(a.slots.mobility.readyAt - air.sim.time).toBeGreaterThan(6);

    // the skip goes the way he is moving, when he is
    const strafe = makeRig();
    const s = strafe.add('idris', { pos: v3(0, 0, 0) });
    strafe.place(s, 0, 0, 8);
    s.intent.move.moveX = 1;
    strafe.tap(s, 'mobility');
    strafe.run(0.45);
    expect(s.body.pos.x).toBeGreaterThan(SKIP_DISTANCE - 0.5);
    expect(Math.abs(s.body.pos.z)).toBeLessThan(0.5);

    // on top of somebody's pillar: the ground is three metres down
    const top = makeRig();
    const t = top.add('idris', { pos: v3(0, 0, 0) });
    const mason = top.add('test.brawler', { pos: v3(20, 0, 0) });
    expect(top.sim.spawnConstruct(mason, 'test.pillar', v3(20, 0, -6))).not.toBeNull();
    top.run(0.6);
    top.place(t, 20, -6);
    expect(t.body.pos.y).toBeCloseTo(3, 1);
    top.tap(t, 'mobility');
    top.run(0.3);
    expect(t.body.mode).not.toBe(MoveMode.Burrow);
    expect(cues(top, 'idris.burrowSkip')).toHaveLength(1);
    top.run(2);
    expect(t.body.pos.y).toBeCloseTo(0, 2); // off the pillar and down, unharmed
    expect(t.hp).toBe(t.maxHp);

    // swimming
    const pool = makeRig();
    const w = pool.add('idris', { pos: v3(POOL.x, 0, POOL.z) });
    pool.run(1);
    pool.tap(w, 'mobility');
    pool.run(2.5);
    expect(cues(pool, 'idris.burrowSkip')).toHaveLength(1);
    expect(w.body.mode).toBe(MoveMode.Normal);
    expect(-w.body.pos.z).toBeGreaterThan(4);
    expect(w.alive).toBe(true);

    // in the lava pit: a way out, not a way under
    const pit = makeRig();
    const l = pit.add('idris', { pos: v3(LAVA.x + 7, 0, 0), yaw: EAST });
    pit.run(0.3);
    pit.tap(l, 'mobility');
    pit.run(0.5);
    expect(cues(pit, 'idris.burrowSkip')).toHaveLength(1);
    expect(l.body.mode).not.toBe(MoveMode.Burrow);
    expect(l.body.pos.x).toBeGreaterThan(LAVA.x + 10.5); // out of the pit (it ends at x = LAVA.x + 10)
    expect(l.alive).toBe(true);
  });

  it('cannot be started while Rooted, and is safe nose to a wall', () => {
    const { r, a, b } = duel(3, 'test.brawler');
    r.sim.hit(b, a, hitSpec(1, 'none', 'neutral', { statuses: [[Status.Rooted, 1]] }));
    r.tap(a, 'mobility');
    expect(r.seen.denied.some((d) => d.slot === 'mobility')).toBe(true);
    r.run(0.5);
    expect(a.body.mode).toBe(MoveMode.Normal);

    // a hop short of the chasm, skipping toward it: he pulls up before the edge
    const cliff = makeRig();
    const edge = CHASM.x - 20;
    const c = cliff.add('idris', { pos: v3(edge - 3, 0, 0), yaw: EAST });
    cliff.place(c, edge - 3, 0, 3.5);
    cliff.tap(c, 'mobility');
    cliff.run(2);
    expect(cues(cliff, 'idris.burrowSkip')).toHaveLength(1);
    expect(c.body.pos.x).toBeLessThan(edge);
    expect(c.body.pos.x).toBeGreaterThan(edge - 3 + 0.5); // he did go
    expect(c.body.pos.y).toBeCloseTo(0, 2);

    // in the air against the wall: the skip stops at it
    const wall = makeRig();
    const w = wall.add('idris', { pos: v3(0, 0, WALL_Z + 2) });
    wall.place(w, 0, WALL_Z + 2, 2.8);
    wall.tap(w, 'mobility');
    wall.run(2);
    expect(w.body.pos.z).toBeGreaterThan(WALL_Z + 0.5 + 0.3);
    expect(w.body.grounded).toBe(true);
    expect(w.hp).toBe(w.maxHp);
  });
});

describe('Idris: Veil (guard) and Soft Step (passive)', () => {
  it('halves frontal hits and projectiles, Blinds a melee attacker for half a second, and keeps him quick on his feet', () => {
    const { r, a, b } = duel(3, 'test.brawler');
    a.intent.guard = true;
    r.run(0.5);
    expect(a.guarding).toBe(true);
    r.sim.hit(b, a, hitSpec(40, 'impact', 'neutral'));
    const plain = hitsOn(r, a)[0];
    expect(plain.damage).toBeCloseTo(20, 5);
    expect(plain.flags & HitFlag.Blocked).toBe(HitFlag.Blocked);
    expect(r.sim.hasStatus(b, Status.Blinded)).toBe(false); // not a melee blow

    r.sim.spawnProjectile(b, 'test.pebble'); // 10 damage
    r.run(0.5);
    const shot = hitsOn(r, a)[1];
    expect(shot.damage).toBeCloseTo(5, 5);
    expect(shot.flags & HitFlag.Blocked).toBe(HitFlag.Blocked);

    r.sim.hit(b, a, hitSpec(20, 'impact', 'neutral', { melee: true }));
    expect(hitsOn(r, a)[2].damage).toBeCloseTo(10, 5);
    expect(r.sim.hasStatus(b, Status.Blinded)).toBe(true);
    expect(b.statuses[Status.Blinded].mag).toBeLessThan(2.6); // they lose sight of him at arm's length
    expect(b.hp).toBe(b.maxHp); // an eyeful, not a wound
    const cue = cues(r, 'idris.veil')[0];
    expect(cue.target).toBe(b.id);
    expect(cue.dir.z).toBeCloseTo(-1, 5);
    const blinded = lasts(r, b, Status.Blinded, 1.5);
    expect(blinded).toBeGreaterThan(0.45);
    expect(blinded).toBeLessThan(0.55);

    // from behind the veil does nothing
    r.place(b, 0, 3);
    a.breath = TUNING.breathMax;
    r.sim.hit(b, a, hitSpec(20, 'impact', 'neutral', { melee: true }));
    const back = hitsOn(r, a)[3];
    expect(back.damage).toBe(20);
    expect(back.flags & HitFlag.Blocked).toBe(0);
    expect(r.sim.hasStatus(b, Status.Blinded)).toBe(false);

    const speedOf = (guard: boolean): number => {
      const rig = makeRig();
      const f = rig.add('idris', { pos: v3(0, 0, 0) });
      f.intent.guard = guard;
      f.intent.move.moveY = 1;
      rig.run(1.5);
      return Math.hypot(f.body.vel.x, f.body.vel.z);
    };
    const walk = speedOf(false), guarded = speedOf(true);
    expect(walk).toBeCloseTo(IDRIS.move?.walkSpeed ?? 0, 1);
    expect(guarded / walk).toBeCloseTo(0.8, 1);
  });

  it('hits 20% harder from behind, and not from the front or through his zones', () => {
    // darts into a turned back
    const back = duel(10, 'dummy', 0);
    back.b.mods.knockTaken = 0;
    darts(back.r, back.a, 4);
    back.r.run(0.5);
    const hits = hitsOn(back.r, back.b);
    expect(hits.map((h) => Math.round(h.damage * 100) / 100)).toEqual([10.8, 10.8, 10.8, 18]);
    expect(hits.every((h) => (h.flags & HitFlag.FromBehind) !== 0)).toBe(true);
    const glints = cues(back.r, 'idris.softStep');
    expect(glints).toHaveLength(4);
    expect(glints[0].target).toBe(back.b.id);
    expect(glints[0].scale).toBeCloseTo(9 * BACKSTAB, 5);

    // the same darts from the front
    const front = duel(10);
    darts(front.r, front.a, 1);
    front.r.run(0.5);
    expect(hitsOn(front.r, front.b)[0].damage).toBe(9);
    expect(cues(front.r, 'idris.softStep')).toHaveLength(0);

    // a full Sandblast into a turned back
    const blast = duel(4, 'dummy', 0);
    blast.r.hold(blast.a, 'strike', 1.2);
    blast.r.run(0.3);
    expect(hurts(blast.r, blast.b)[0].damage).toBeCloseTo(50 * BACKSTAB, 5);

    // the sinkhole grinds the same whichever way they face
    const pit = duel(8, 'dummy', 0);
    face(pit.a, 0, pitchTo(pit.r, pit.a, 8));
    pit.r.tap(pit.a, 'signature');
    pit.r.run(1.5);
    expect(hurts(pit.r, pit.b).length).toBeGreaterThanOrEqual(2);
    expect(hurts(pit.r, pit.b).every((h) => h.damage === 4)).toBe(true);
    expect(cues(pit.r, 'idris.softStep')).toHaveLength(0);
  });
});

describe('Idris: Great Erg (ultimate)', () => {
  it('needs a full meter', () => {
    const { r, a } = duel(4);
    a.ult = 60;
    r.tap(a, 'ultimate');
    expect(r.seen.denied.some((d) => d.slot === 'ultimate' && d.why === 'ult')).toBe(true);
    r.run(1.5);
    expect(r.seen.entitySpawn).toHaveLength(0);
    expect(a.body.mode).toBe(MoveMode.Normal);
    expect(a.ult).toBeGreaterThanOrEqual(60);
  });

  it('after a telegraph turns nine metres of ground to quicksand for 8 s, Slowing enemies by 25%, and he dives and erupts for 40', () => {
    const { r, a, b } = duel(2);
    const edge = r.add('dummy', { pos: v3(ERG_RADIUS - 1, 0, 0) });
    const outside = r.add('dummy', { pos: v3(0, 0, ERG_RADIUS + 3) });
    a.ult = 100;
    r.tap(a, 'ultimate');
    const tell = cues(r, 'telegraph.circle')[0];
    expect(tell.scale).toBe(ERG_RADIUS);
    expect(tell.dur).toBeGreaterThanOrEqual(0.5);
    expect(Math.hypot(tell.pos.x, tell.pos.z)).toBeLessThan(0.01);
    r.run(0.5);
    expect(liveArch(r, 'idris.greatErg')).toHaveLength(0); // still winding up
    expect(a.body.mode).toBe(MoveMode.Normal);
    until(r, 0.5, () => liveArch(r, 'idris.greatErg').length > 0);
    const zone = liveArch(r, 'idris.greatErg')[0];
    if (zone.kind !== 'zone') throw new Error('not a zone');
    const born = zone.born;
    expect(zone.until - zone.born).toBeCloseTo(ERG_LIFE, 5);
    expect(a.ult).toBeLessThan(5); // spent
    expect(a.stats.ultsUsed).toBe(1);
    r.step(2);
    expect(a.body.mode).toBe(MoveMode.Burrow);
    expect(cues(r, 'idris.burrowDive')[0].scale).toBe(1);
    expect(cues(r, 'idris.burrowDive')[0].dur).toBe(ERG_DIVE);

    // once it has spread: everyone on it is Slowed by a quarter, nobody off it
    r.run(0.7);
    expect(zone.radius).toBeCloseTo(ERG_RADIUS, 5);
    for (const f of [b, edge]) {
      expect(r.sim.hasStatus(f, Status.Slowed)).toBe(true);
      expect(f.statuses[Status.Slowed].mag).toBeCloseTo(ERG_SLOW, 5);
      expect(f.body.stats.speedMul).toBeCloseTo(1 - ERG_SLOW, 5);
    }
    expect(r.sim.hasStatus(outside, Status.Slowed)).toBe(false);
    expect(b.hp).toBe(b.maxHp); // quicksand does not hurt

    // two seconds under, then the geyser
    until(r, 3, () => a.body.mode !== MoveMode.Burrow);
    expect(r.sim.time - born).toBeGreaterThan(ERG_DIVE - 0.1);
    expect(r.sim.time - born).toBeLessThan(ERG_DIVE + 0.1);
    r.step(2);
    const hit = hurts(r, b)[0];
    expect(hit.damage).toBe(40);
    expect(hit.weight).toBe('ult');
    expect(hit.ability).toBe('idris.greatErg');
    expect(cues(r, 'idris.greatErgErupt')).toHaveLength(1);
    expect(r.sim.hasStatus(b, Status.Launched)).toBe(true);
    let top = 0, launched = 0;
    for (let i = 0; i < 150; i++) {
      r.step();
      top = Math.max(top, b.body.pos.y);
      if (r.sim.hasStatus(b, Status.Launched)) launched += DT;
    }
    expect(top).toBeGreaterThan(1.5);
    expect(launched).toBeGreaterThan(0.5);
    expect(launched).toBeLessThanOrEqual(TUNING.hardCcMax);
    expect(edge.hp).toBe(edge.maxHp); // the geyser is where he comes up, not everywhere
    expect(a.body.pos.y).toBeCloseTo(0, 2);
    expect(a.hp).toBe(a.maxHp);

    // the sand stays for its eight seconds
    r.run(born + ERG_LIFE - 0.1 - r.sim.time);
    expect(liveArch(r, 'idris.greatErg')).toHaveLength(1);
    expect(r.sim.hasStatus(edge, Status.Slowed)).toBe(true);
    r.run(0.2);
    expect(liveArch(r, 'idris.greatErg')).toHaveLength(0);
    r.run(0.6);
    expect(r.sim.hasStatus(edge, Status.Slowed)).toBe(false);
  });

  it('lets him tunnel across it and come up where he likes, and never one-shots', () => {
    const r = makeRig();
    const a = r.add('idris', { pos: v3(0, 0, 0) });
    const b = r.add('test.brawler', { pos: v3(0, 0, -7.5), yaw: Math.PI }); // 100 health
    a.ult = 100;
    r.tap(a, 'ultimate');
    until(r, 1, () => a.body.mode === MoveMode.Burrow);
    a.intent.move.moveY = 1;
    until(r, 2, () => a.body.pos.z < -6.4);
    a.intent.move.moveY = 0;
    a.intent.move.jump = true;
    r.step(2);
    a.intent.move.jump = false;
    expect(a.body.mode).toBe(MoveMode.Normal);
    r.run(1.5);
    expect(hurts(r, b).map((h) => h.damage)).toEqual([40]);
    expect(b.alive).toBe(true);
    expect(b.hp).toBe(60);
    expect(liveArch(r, 'idris.greatErg')[0].pos.z).toBeCloseTo(0, 5); // the sand stayed where he poured it
  });

  it('cast from the air it spreads on the ground below and the geyser goes up there at once', () => {
    const r = makeRig();
    const a = r.add('idris', { pos: v3(0, 0, 0) });
    const b = r.add('dummy', { pos: v3(1.5, 0, 0) });
    r.place(a, 0, 0, 14);
    a.ult = 100;
    r.tap(a, 'ultimate');
    until(r, 1.2, () => liveArch(r, 'idris.greatErg').length > 0);
    r.step(3);
    const zone = liveArch(r, 'idris.greatErg')[0];
    expect(zone.pos.y).toBeCloseTo(0, 5);
    expect(a.body.mode).not.toBe(MoveMode.Burrow); // too high to dive
    expect(a.body.pos.y).toBeGreaterThan(3);
    expect(hurts(r, b).map((h) => h.damage)).toEqual([40]);
    expect(cues(r, 'idris.greatErgErupt')[0].pos.y).toBeCloseTo(0, 5);
    r.run(3);
    expect(a.body.grounded).toBe(true);
    expect(a.action).toBeNull();
    expect(a.alive).toBe(true);
  });
});

describe('Idris: robustness and pace', () => {
  const BUTTONS = ['strike', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'] as const;

  /** Use every move once from where `reset` puts him; `after` runs when each is over. With `roam`, also while running about. */
  function everything(r: Rig, a: Fighter, reset: () => void, roam: boolean, after: () => void = () => {}): void {
    for (const b of BUTTONS) {
      reset();
      a.ult = 100;
      r.tap(a, b);
      r.run(2.6);
      after();
    }
    reset();
    r.hold(a, 'strike', 0.6); // the heavy
    r.run(1);
    reset();
    r.hold(a, 'strike', 1.8); // fully charged, let go by itself
    r.run(1);
    reset();
    r.hold(a, 'guard', 0.6);
    r.run(0.4);
    after();
    if (!roam) return;
    // moving and steering while he does it
    reset();
    a.intent.move.moveY = 1;
    a.intent.move.moveX = -1;
    a.intent.move.sprint = true;
    a.ult = 100;
    r.tap(a, 'ultimate');
    r.run(3);
    r.tap(a, 'mobility');
    r.run(2.5);
    r.tap(a, 'tech2');
    r.run(1);
    a.intent.move.moveY = 0;
    a.intent.move.moveX = 0;
    a.intent.move.sprint = false;
    r.run(0.5);
    after();
  }

  it('using every move with no target, in the air, in water, against a wall and at a cliff edge throws nothing', () => {
    // open ground, nobody about
    const open = makeRig();
    const a = open.add('idris', { pos: v3(0, 0, 0) });
    everything(open, a, () => { open.place(a, 0, 0); face(a, 0, -0.3); }, true);
    expect(a.alive).toBe(true);
    expect(a.body.mode).toBe(MoveMode.Normal);
    expect(a.action).toBeNull();

    // in the air
    const air = makeRig();
    const b = air.add('idris', { pos: v3(0, 0, 0) });
    everything(air, b, () => { air.place(b, 0, 0, 9); face(b, 0, -0.5); }, true);
    expect(b.alive).toBe(true);
    expect(b.hp).toBe(b.maxHp);
    expect(air.seen.denied.filter((d) => d.why === 'ground')).toHaveLength(0); // nothing of his needs the ground

    // swimming in the pool
    const pool = makeRig();
    const c = pool.add('idris', { pos: v3(POOL.x, 0, POOL.z) });
    pool.run(1);
    everything(pool, c, () => { pool.place(c, POOL.x, POOL.z, -1); face(c, 0.7, -0.4); }, true);
    expect(c.alive).toBe(true);
    expect(c.body.mode).toBe(MoveMode.Normal);

    // nose against the wall
    const wall = makeRig();
    const d = wall.add('idris', { pos: v3(0, 0, WALL_Z + 1.2) });
    everything(wall, d, () => { wall.place(d, 0, WALL_Z + 1.2); face(d, 0, -0.2); }, true, () => {
      expect(d.body.mode).toBe(MoveMode.Normal);
      expect(Math.abs(d.body.pos.z - WALL_Z)).toBeGreaterThan(0.5 + 0.3); // never left inside it
    });
    expect(d.alive).toBe(true);
    expect(d.body.pos.y).toBeCloseTo(0, 1);

    // toes over the chasm, looking out across it and down into it: nothing of his carries him over
    const cliff = makeRig();
    const edge = CHASM.x - 20;
    const e = cliff.add('idris', { pos: v3(edge - 0.6, 0, 0), yaw: EAST });
    everything(cliff, e, () => { cliff.place(e, edge - 0.6, 0); face(e, EAST, -0.6); }, false, () => {
      expect(e.body.pos.x).toBeLessThan(edge);
      expect(e.body.pos.y).toBeGreaterThan(-0.5);
    });
    expect(e.alive).toBe(true);
    expect(e.stats.deaths).toBe(0);

    // on the brink of the lava pit, looking into it
    const lava = makeRig();
    const brink = LAVA.x + 10;
    const g = lava.add('idris', { pos: v3(brink + 0.6, 0, 0), yaw: WEST });
    everything(lava, g, () => { lava.place(g, brink + 0.6, 0); face(g, WEST, -0.6); }, false, () => {
      expect(g.body.pos.x).toBeGreaterThan(brink);
    });
    expect(g.hp).toBe(g.maxHp);
  });

  it('defeats a 200-health target in 4 to 9 seconds with sensible play', () => {
    const { r, a, b } = duel(9);
    b.hp = 200;
    let t = 0;
    let opened = false;
    while (b.alive && t < 20) {
      const dist = Math.hypot(b.body.pos.x - a.body.pos.x, b.body.pos.z - a.body.pos.z);
      const sunk = cues(r, 'idris.sinkhole').length > 0;
      lookAt(a, b.body.pos, sunk ? 0 : pitchTo(r, a, dist)); // at their feet until the sinkhole is down
      a.intent.move.moveY = dist > 4 ? 1 : 0;
      a.intent.strike = false; a.intent.signature = false; a.intent.tech2 = false;
      const free = a.action === null;
      if (!opened) { a.intent.signature = true; opened = true; } // open with the sinkhole under them
      else if (!sunk) { /* casting */ }
      else if (free && dist <= KNIFE_DISTANCE + 1 && a.slots.tech2.charges > 0) a.intent.tech2 = true; // the knife while they are Slowed
      else a.intent.strike = Math.round(t / DT) % 6 < 2; // darts the rest of the time
      r.step();
      t += DT;
    }
    expect(b.alive).toBe(false);
    expect(t).toBeGreaterThanOrEqual(4);
    expect(t).toBeLessThanOrEqual(9);
    expect(hurts(r, b).some((h) => h.ability === 'idris.glassKnife' && h.damage === KNIFE_DAMAGE + KNIFE_BONUS)).toBe(true);
  });
});
