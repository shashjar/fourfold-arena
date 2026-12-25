// Ottoline "Nan" Brask: every slot does what its text says, inside the balance framework.

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { v3 } from '../src/core/math';
import {
  defineFighter, fighterDef, hasConstruct, hasFighter, hasProjectile, hasZone, HitFlag, hitSpec, ICON_IDS, Status, TUNING,
  type AbilityDef, type Fighter, type Slot,
} from '../src/sim';
import {
  BUTTRESS_HEIGHT, HOD_REACH, LINTEL_FALL, LINTEL_RADIUS, MORTAR_RANGE, OTTOLINE, RING_LIFE, RING_RADIUS, SHOULDER_DISTANCE,
} from '../src/sim/fighters/ottoline';
import { DT, face, lookAt, makeRig, type Rig } from './helpers/harness';
import './helpers/kit';
import { CHASM, POOL, WALL_Z } from './helpers/world';

const EYE = 1.62;
/** Pitch that puts the crosshair on the ground `d` metres ahead. */
const pitchTo = (d: number): number => -Math.atan2(EYE, d);
/** Yaw that looks along +X. */
const EAST = -Math.PI / 2;

/** Ottoline at the origin looking down −Z, a practice post `dist` metres in front of her, facing her. */
function duel(dist: number, victim = 'dummy'): { r: Rig; a: Fighter; b: Fighter } {
  const r = makeRig();
  const a = r.add('ottoline', { pos: v3(0, 0, 0) });
  const b = r.add(victim, { pos: v3(0, 0, -dist), yaw: Math.PI });
  return { r, a, b };
}

/** Step until `done()` or `max` seconds have passed; returns the seconds stepped. */
function until(r: Rig, max: number, done: () => boolean): number {
  let t = 0;
  while (t < max && !done()) { r.step(); t += DT; }
  return t;
}

const hitsOn = (r: Rig, f: Fighter) => r.seen.hit.filter((h) => h.victim === f.id);
const liveArch = (r: Rig, arch: string) => [...r.sim.entities.values()].filter((e) => e.alive && e.arch === arch);

let errors: MockInstance;
beforeEach(() => { errors = vi.spyOn(console, 'error').mockImplementation(() => {}); });
// the simulation logs, rather than rethrows, anything a kit callback throws: none may
afterEach(() => {
  const calls = errors.mock.calls.map((c) => c.map(String).join(' '));
  errors.mockRestore();
  expect(calls).toEqual([]);
});

describe('Ottoline: definitions', () => {
  it('registers the fighter and her archetypes exactly once', () => {
    expect(hasFighter('ottoline')).toBe(true);
    expect(fighterDef('ottoline')).toBe(OTTOLINE);
    expect(() => defineFighter(OTTOLINE)).toThrow(/Duplicate/);
    expect(hasProjectile('ottoline.hodToss')).toBe(true);
    expect(hasProjectile('ottoline.mortarGrip')).toBe(true);
    expect(hasZone('ottoline.lintel')).toBe(true);
    expect(hasZone('ottoline.keystoneGround')).toBe(true);
    expect(hasConstruct('ottoline.buttress')).toBe(true);
    expect(hasConstruct('ottoline.keystoneRing')).toBe(true);

    expect(OTTOLINE.name).toBe('Ottoline "Nan" Brask');
    expect(OTTOLINE.title).toBe('the Keystone');
    expect(OTTOLINE.school).toBe('Stonecaller');
    expect(OTTOLINE.faction).toBe('Concord');
    expect(OTTOLINE.element).toBe('earth');
    expect(OTTOLINE.difficulty).toBe(1);
    expect(OTTOLINE.maxHp).toBe(250);
    expect(OTTOLINE.colors).toEqual([0xb5651d, 0x7a7f85, 0xf0e2c0]);
    expect(OTTOLINE.quote).toBe('I laid this wall before you were born.');
    expect(OTTOLINE.bio.split(/[.!?](?:\s|$)/).filter((s) => s.trim().length > 0)).toHaveLength(2);
    expect(OTTOLINE.hidden).toBeFalsy();
    // slow and heavy: slower than the default body
    expect(OTTOLINE.move?.walkSpeed).toBeLessThan(5.5);
    expect(OTTOLINE.move?.sprintSpeed).toBeLessThan(7.6);
  });

  it('gives every ability a text, an icon, poses and hints for bots, and obeys the timing rules', () => {
    const abilities = OTTOLINE.abilities;
    const slots = Object.keys(abilities) as Exclude<Slot, 'guard'>[];
    expect(slots.sort()).toEqual(['heavy', 'mobility', 'signature', 'strike', 'tech1', 'tech2', 'ultimate']);
    const ids = new Set<string>();
    for (const slot of slots) {
      const ab: AbilityDef = abilities[slot];
      expect(ab.slot).toBe(slot);
      expect(ab.id.startsWith('ottoline.')).toBe(true);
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

    // strikes: quick, a chain of two with the stronger beat last
    expect(abilities.strike.steps).toHaveLength(2);
    for (const st of abilities.strike.steps) {
      expect(st.windup).toBeGreaterThanOrEqual(0.08);
      expect(st.windup).toBeLessThanOrEqual(0.2);
    }
    // heavy: charged, at least 0.3 s
    expect(abilities.heavy.hold).toBeDefined();
    expect(abilities.heavy.steps[0].windup).toBeGreaterThanOrEqual(0.3);
    // signature and techniques: at least 0.28 s before anything happens; every cast of hers is a stomp
    for (const slot of ['signature', 'tech1', 'tech2'] as const) {
      expect(abilities[slot].steps[0].windup).toBeGreaterThanOrEqual(0.28);
      expect(abilities[slot].steps[0].pose).toBe('stomp');
    }
    expect(abilities.heavy.steps[0].pose).toBe('stomp');
    expect(abilities.ultimate.steps[0].pose).toBe('stomp');
    expect(abilities.ultimate.steps[0].windup).toBeGreaterThanOrEqual(0.5);
    // cooldowns from the roster
    expect(abilities.signature.cooldown).toBe(3);
    expect(abilities.tech1.cooldown).toBe(8);
    expect(abilities.tech2.cooldown).toBe(8);
    expect(abilities.mobility.cooldown).toBe(8);
    // earth constructs need her on the ground
    expect(abilities.tech1.needsGround).toBe(true);
    expect(abilities.ultimate.needsGround).toBe(true);

    expect(OTTOLINE.guard.name).toBe('Garden Wall');
    expect(OTTOLINE.guard.text.length).toBeGreaterThan(30);
    expect(ICON_IDS).toContain(OTTOLINE.guard.icon);
    expect(OTTOLINE.passive.name).toBe('Bedrock');
    expect(OTTOLINE.passive.text.length).toBeGreaterThan(10);
  });
});

describe('Ottoline: Brick Fists (strike)', () => {
  it('jabs for 18 and hooks for 24, shoving the target away, for 5 Breath a blow', () => {
    const { r, a, b } = duel(2.5);
    r.tap(a, 'strike');
    r.run(0.3);
    expect(hitsOn(r, b).map((h) => h.damage)).toEqual([18]);
    expect(hitsOn(r, b)[0].ability).toBe('ottoline.brickFists');
    expect(a.breath).toBeCloseTo(TUNING.breathMax - TUNING.strikeBreath, 5);
    const z1 = b.body.pos.z;
    expect(z1).toBeLessThan(-2.5); // pushed away from her
    r.run(0.25);
    r.tap(a, 'strike');
    r.run(0.35);
    expect(hitsOn(r, b).map((h) => h.damage)).toEqual([18, 24]);
    expect(b.body.pos.z).toBeLessThan(z1);
    expect(a.breath).toBeCloseTo(TUNING.breathMax - 2 * TUNING.strikeBreath, 5);
    expect(a.slots.strike.readyAt).toBe(0); // no cooldown
  });

  it('reaches about three metres and no further', () => {
    const near = duel(3.2);
    near.r.tap(near.a, 'strike');
    near.r.run(0.4);
    expect(hitsOn(near.r, near.b)).toHaveLength(1);
    const far = duel(4.2);
    far.r.tap(far.a, 'strike');
    far.r.run(0.4);
    expect(hitsOn(far.r, far.b)).toHaveLength(0);
  });

  it('deals melee strike damage per second inside the framework', () => {
    const { r, a, b } = duel(2.5);
    b.mods.knockTaken = 0; // keep the post in reach
    const seconds = 5;
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      a.intent.strike = i % 6 < 2; // steady clicking
      r.step();
    }
    const dps = (b.maxHp - b.hp) / seconds;
    expect(dps).toBeGreaterThanOrEqual(40);
    expect(dps).toBeLessThanOrEqual(47);
  });
});

describe('Ottoline: Lintel (heavy)', () => {
  it('drops a 35 slab on the marked spot 0.7 s after a telegraph, breaking guard and shoving outward', () => {
    const { r, a, b } = duel(9);
    face(a, 0, pitchTo(8)); // the mark is a metre in front of the post
    r.hold(a, 'strike', 0.3); // a short hold: it lets go by itself at the minimum
    const wait = until(r, 1, () => r.seen.cue.some((c) => c.name === 'telegraph.circle'));
    expect(0.3 + wait).toBeCloseTo(0.6, 1);
    const tell = r.seen.cue.find((c) => c.name === 'telegraph.circle')!;
    expect(tell.scale).toBe(LINTEL_RADIUS);
    expect(tell.dur).toBe(LINTEL_FALL);
    expect(tell.pos.z).toBeCloseTo(-8, 0);
    expect(tell.pos.y).toBeCloseTo(0, 5);
    expect(r.seen.cue.some((c) => c.name === 'ottoline.stomp')).toBe(true);
    expect(a.breath).toBeCloseTo(TUNING.breathMax - TUNING.heavyBreath, 0);
    expect(liveArch(r, 'ottoline.lintel')).toHaveLength(1);

    // nothing happens while the shadow grows
    const fall = until(r, 2, () => hitsOn(r, b).length > 0);
    expect(fall).toBeGreaterThan(LINTEL_FALL - 0.05);
    expect(fall).toBeLessThan(LINTEL_FALL + 0.05);
    const hit = hitsOn(r, b)[0];
    expect(hit.damage).toBeCloseTo(35, 5);
    expect(hit.weight).toBe('heavy');
    expect(hit.ability).toBe('ottoline.lintel');
    expect(r.seen.hitSent[0].spec.guardBreak).toBe(true);
    expect(r.seen.cue.some((c) => c.name === 'ottoline.lintelLand')).toBe(true);
    expect(liveArch(r, 'ottoline.lintel')).toHaveLength(0);
    r.run(1);
    expect(b.body.pos.z).toBeLessThan(-9.5); // shoved out from under the slab, away from its centre
    expect(r.sim.hasStatus(b, Status.Rooted)).toBe(false);
  });

  it('fully charged deals 70, inside the heavy budget, and Roots for a second instead of shoving', () => {
    const { r, a, b } = duel(8);
    const bystander = r.add('dummy', { pos: v3(4, 0, -8) }); // outside the slab
    face(a, 0, pitchTo(8));
    r.hold(a, 'strike', 1.6);
    until(r, 2, () => hitsOn(r, b).length > 0);
    const hit = hitsOn(r, b)[0];
    expect(hit.damage).toBeCloseTo(70, 5);
    expect(hit.damage).toBeGreaterThanOrEqual(40);
    expect(hit.damage).toBeLessThanOrEqual(70);
    expect(r.sim.hasStatus(b, Status.Rooted)).toBe(true);
    let rooted = 0;
    for (let i = 0; i < 120; i++) { if (r.sim.hasStatus(b, Status.Rooted)) rooted += DT; r.step(); }
    expect(rooted).toBeGreaterThan(0.9);
    expect(rooted).toBeLessThanOrEqual(TUNING.hardCcMax);
    expect(b.body.pos.z).toBeCloseTo(-8, 1); // pinned, not thrown
    expect(bystander.hp).toBe(bystander.maxHp);
  });

  it('can be walked out of: the slab only hits what is under it when it lands', () => {
    const { r, a, b } = duel(8);
    face(a, 0, pitchTo(8));
    r.hold(a, 'strike', 1.0);
    until(r, 1, () => r.seen.cue.some((c) => c.name === 'telegraph.circle'));
    r.place(b, 0, -12);
    r.run(1.2);
    expect(b.hp).toBe(b.maxHp);
    expect(r.seen.cue.some((c) => c.name === 'ottoline.lintelLand')).toBe(true);
  });
});

describe('Ottoline: Hod Toss (signature)', () => {
  it('lobs a boulder for 34 that knocks its target about three metres back, on a 3 s cooldown', () => {
    const { r, a, b } = duel(12);
    r.tap(a, 'signature');
    r.run(0.35);
    expect(r.seen.cue.some((c) => c.name === 'ottoline.hodLift')).toBe(true);
    expect(a.slots.signature.charges).toBe(0);
    expect(a.slots.signature.readyAt - r.sim.time).toBeGreaterThan(2.5);
    expect(a.slots.signature.readyAt - r.sim.time).toBeLessThanOrEqual(3);
    until(r, 2, () => hitsOn(r, b).length > 0);
    const hits = hitsOn(r, b);
    expect(hits).toHaveLength(1);
    expect(hits[0].damage).toBe(34);
    expect(hits[0].ability).toBe('ottoline.hodToss');
    r.run(1.5);
    const pushed = -12 - b.body.pos.z;
    expect(pushed).toBeGreaterThan(2);
    expect(pushed).toBeLessThan(4.5);
    expect(Math.abs(b.body.pos.x)).toBeLessThan(0.5);
    // still cooling down
    r.tap(a, 'signature');
    expect(r.seen.denied.some((d) => d.slot === 'signature' && d.why === 'cooldown')).toBe(true);
    r.run(2);
    r.tap(a, 'signature');
    r.run(0.6);
    expect(r.seen.entitySpawn.filter((e) => e.arch === 'ottoline.hodToss')).toHaveLength(2);
  });

  it('comes down on the crosshair, and its rubble catches someone standing next to the impact', () => {
    const r = makeRig();
    const a = r.add('ottoline', { pos: v3(0, 0, 0) });
    face(a, 0, pitchTo(10));
    const want = r.sim.aimPoint(a, HOD_REACH);
    const b = r.add('dummy', { pos: v3(1.2, 0, -10) });
    r.tap(a, 'signature');
    r.run(2.5);
    const end = r.seen.entityRemove.find((e) => e.e.arch === 'ottoline.hodToss')!;
    expect(end.reason).toBe('world');
    expect(Math.hypot(end.pos.x - want.x, end.pos.z - want.z)).toBeLessThan(0.8);
    const splash = hitsOn(r, b);
    expect(splash).toHaveLength(1);
    expect(splash[0].damage).toBeGreaterThan(13);
    expect(splash[0].damage).toBeLessThan(34);
  });
});

describe('Ottoline: Buttress (tech1)', () => {
  it('raises a pillar under an enemy near the mark: 25 damage and a Launch of about a second', () => {
    const { r, a, b } = duel(8);
    r.place(b, 0.4, -7.6);
    face(a, 0, pitchTo(8));
    r.tap(a, 'tech1');
    const tell = r.seen.cue.find((c) => c.name === 'telegraph.circle')!;
    expect(tell.pos.z).toBeCloseTo(-8, 0);
    expect(tell.dur).toBeGreaterThanOrEqual(0.28);
    expect(b.hp).toBe(b.maxHp);
    until(r, 1, () => hitsOn(r, b).length > 0);
    expect(hitsOn(r, b)[0].damage).toBe(25);
    expect(r.sim.hasStatus(b, Status.Launched)).toBe(true);
    const pillars = liveArch(r, 'ottoline.buttress');
    expect(pillars).toHaveLength(1);
    expect(Math.hypot(pillars[0].pos.x - b.body.pos.x, pillars[0].pos.z - b.body.pos.z)).toBeLessThan(1.1);
    let top = 0, launched = 0;
    for (let i = 0; i < 150; i++) {
      r.step();
      top = Math.max(top, b.body.pos.y);
      if (r.sim.hasStatus(b, Status.Launched)) launched += DT;
    }
    expect(top).toBeGreaterThan(2);
    expect(launched).toBeGreaterThan(0.7);
    expect(launched).toBeLessThanOrEqual(TUNING.hardCcMax);
    expect(b.body.grounded).toBe(true);
    expect(b.body.pos.y).toBeCloseTo(0, 1); // thrown clear of the pillar, back onto the ground
    expect(a.slots.tech1.readyAt - r.sim.time).toBeGreaterThan(5);
    // it stands for eight seconds, four metres tall
    const c = pillars[0];
    if (c.kind !== 'con') throw new Error('not a construct');
    expect(c.until - c.born).toBeCloseTo(8, 5);
    expect(c.def.size[1]).toBe(BUTTRESS_HEIGHT);
    r.run(6);
    expect(liveArch(r, 'ottoline.buttress')).toHaveLength(0);
  });

  it('marked at her own feet it lifts her four metres', () => {
    const r = makeRig();
    const a = r.add('ottoline', { pos: v3(0.3, 0, 0.4) });
    face(a, 0, -1.4);
    r.tap(a, 'tech1');
    r.run(2.5);
    expect(a.body.grounded).toBe(true);
    expect(a.body.pos.y).toBeCloseTo(BUTTRESS_HEIGHT, 1);
    expect(a.hp).toBe(a.maxHp);
    expect(liveArch(r, 'ottoline.buttress')).toHaveLength(1);
  });

  it('needs her feet on the ground, and still bucks the ground when there is no room for a pillar', () => {
    const air = makeRig();
    const a = air.add('ottoline', { pos: v3(0, 0, 0) });
    air.place(a, 0, 0, 5);
    air.tap(a, 'tech1');
    expect(air.seen.denied.some((d) => d.slot === 'tech1' && d.why === 'ground')).toBe(true);
    air.run(1);
    expect(air.seen.entitySpawn).toHaveLength(0);

    // a second fighter straddling the pillar's edge leaves no room for it: both are thrown all the same
    const { r, a: o, b } = duel(8);
    const edge = r.add('dummy', { pos: v3(1.3, 0, -8) });
    const clear = r.add('dummy', { pos: v3(-2.5, 0, -8) });
    face(o, 0, pitchTo(8));
    r.tap(o, 'tech1');
    r.run(0.6);
    expect(liveArch(r, 'ottoline.buttress')).toHaveLength(0);
    expect(r.seen.cue.find((c) => c.name === 'ottoline.buttress')!.scale).toBe(0);
    expect(hitsOn(r, b).map((h) => h.damage)).toEqual([25]);
    expect(hitsOn(r, edge).map((h) => h.damage)).toEqual([25]);
    expect(r.sim.hasStatus(b, Status.Launched)).toBe(true);
    expect(clear.hp).toBe(clear.maxHp);
  });
});

describe('Ottoline: Mortar Grip (tech2)', () => {
  it('runs a wave along the ground that deals 20, Roots for 1.5 s and drags its catch four metres in', () => {
    const { r, a, b } = duel(9);
    r.tap(a, 'tech2');
    const tell = r.seen.cue.find((c) => c.name === 'telegraph.line')!;
    expect(tell.scale).toBe(MORTAR_RANGE);
    expect(tell.dir.z).toBeCloseTo(-1, 5);
    expect(b.hp).toBe(b.maxHp);
    until(r, 2, () => hitsOn(r, b).length > 0);
    const hit = hitsOn(r, b)[0];
    expect(hit.damage).toBe(20);
    expect(hit.ability).toBe('ottoline.mortarGrip');
    const caught = r.seen.cue.find((c) => c.name === 'ottoline.mortarGripCatch')!;
    expect(caught.target).toBe(b.id);
    expect(caught.dir.z).toBeCloseTo(1, 5); // dragged back toward her
    let rooted = 0;
    for (let i = 0; i < 150; i++) { if (r.sim.hasStatus(b, Status.Rooted)) rooted += DT; r.step(); }
    expect(rooted).toBeGreaterThan(1.4);
    expect(rooted).toBeLessThanOrEqual(TUNING.hardCcMax + 2 * DT);
    const dragged = b.body.pos.z - -9;
    expect(dragged).toBeGreaterThan(3.2);
    expect(dragged).toBeLessThan(4.8);
    expect(a.slots.tech2.readyAt - r.sim.time).toBeGreaterThan(4.5);
    expect(a.slots.tech2.readyAt - r.sim.time).toBeLessThanOrEqual(8);
  });

  it('cannot be guarded, does not reach past ten metres and does not haul a close catch through her', () => {
    const guarded = duel(7, 'test.brawler');
    guarded.b.intent.guard = true;
    guarded.r.run(0.5);
    expect(guarded.b.guarding).toBe(true);
    guarded.r.tap(guarded.a, 'tech2');
    guarded.r.run(1.2);
    const hit = hitsOn(guarded.r, guarded.b)[0];
    expect(hit.damage).toBe(20);
    expect(hit.flags & HitFlag.Blocked).toBe(0);
    expect(guarded.r.sim.hasStatus(guarded.b, Status.Rooted)).toBe(true);

    const far = duel(11.5);
    far.r.tap(far.a, 'tech2');
    far.r.run(2);
    expect(far.b.hp).toBe(far.b.maxHp);

    for (const dist of [2, 3.5, 5]) {
      const close = duel(dist);
      close.r.tap(close.a, 'tech2');
      close.r.run(2.5);
      expect(close.b.hp).toBe(close.b.maxHp - 20);
      expect(close.b.body.pos.z).toBeLessThan(-1); // still in front of her
      expect(close.b.body.pos.z).toBeGreaterThanOrEqual(-dist); // and no further away than it was
    }
  });
});

describe('Ottoline: Shoulder Through (mobility)', () => {
  it('charges eight metres, barging an enemy for 30 along the charge, on an 8 s cooldown', () => {
    const free = makeRig();
    const o = free.add('ottoline', { pos: v3(0, 0, 0) });
    free.tap(o, 'mobility');
    free.run(0.3);
    expect(free.seen.cue.some((c) => c.name === 'ottoline.shoulderThrough')).toBe(true);
    free.run(1.5);
    const covered = -o.body.pos.z;
    expect(covered).toBeGreaterThan(SHOULDER_DISTANCE - 0.3);
    expect(covered).toBeLessThan(SHOULDER_DISTANCE + 1);
    expect(Math.abs(o.body.pos.x)).toBeLessThan(0.05);
    expect(o.action).toBeNull();
    // an anchor's mobility: about a metre per second of cooldown
    const perSecond = covered / OTTOLINE.abilities.mobility.cooldown;
    expect(perSecond).toBeGreaterThan(0.8);
    expect(perSecond).toBeLessThan(1.1);
    expect(o.slots.mobility.readyAt - free.sim.time).toBeGreaterThan(6);

    const { r, a, b } = duel(5);
    r.tap(a, 'mobility');
    r.run(2);
    const hits = hitsOn(r, b);
    expect(hits).toHaveLength(1); // once, however long she is in contact
    expect(hits[0].damage).toBe(30);
    expect(hits[0].ability).toBe('ottoline.shoulderThrough');
    expect(b.body.pos.z).toBeLessThan(-6.5); // shoved the way she was going
    expect(a.body.pos.z).toBeLessThan(-7.5); // and she went through
  });

  it('smashes an enemy construct in the way and carries on, but not her own', () => {
    const { r, a, b } = duel(20, 'test.brawler');
    const wall = r.sim.spawnConstruct(b, 'test.wall', v3(0, 0, -4), { yaw: 0 })!;
    expect(wall).not.toBeNull();
    r.run(0.6);
    r.tap(a, 'mobility');
    r.run(1.5);
    expect(wall.alive).toBe(false);
    expect(r.seen.cue.some((c) => c.name === 'ottoline.shoulderSmash')).toBe(true);
    expect(a.body.pos.z).toBeLessThan(-6); // through where the wall stood
    expect(a.stats.constructsBroken).toBe(1);

    const own = makeRig();
    const o = own.add('ottoline', { pos: v3(0, 0, 0) });
    const pillar = own.sim.spawnConstruct(o, 'ottoline.buttress', v3(0, 0, -4))!;
    own.run(0.6);
    own.tap(o, 'mobility');
    own.run(1.5);
    expect(pillar.alive).toBe(true);
    expect(o.body.pos.z).toBeGreaterThan(-3.5); // stopped by her own masonry
  });

  it('is safe in the air, against a wall and at a cliff edge', () => {
    // in the air: a level charge, then she drops to the ground
    const air = makeRig();
    const a = air.add('ottoline', { pos: v3(0, 0, 0) });
    air.place(a, 0, 0, 6);
    air.tap(a, 'mobility');
    air.run(0.45);
    expect(a.body.pos.y).toBeGreaterThan(4.5); // it does not dive
    air.run(2);
    expect(-a.body.pos.z).toBeGreaterThan(SHOULDER_DISTANCE - 1);
    expect(a.body.grounded).toBe(true);
    expect(a.body.pos.y).toBeCloseTo(0, 2);
    expect(a.hp).toBe(a.maxHp);

    // against the wall (its near face is at z = WALL_Z + 0.5): she stops at it, on her own side
    const wall = makeRig();
    const w = wall.add('ottoline', { pos: v3(0, 0, WALL_Z + 3) });
    wall.tap(w, 'mobility');
    wall.run(2);
    expect(w.body.pos.z).toBeGreaterThan(WALL_Z + 0.5 + 0.35);
    expect(w.body.pos.z).toBeLessThan(WALL_Z + 2);
    expect(w.body.grounded).toBe(true);
    w.intent.move.moveY = -1; // and can walk away again
    wall.run(1);
    expect(w.body.pos.z).toBeGreaterThan(WALL_Z + 3);

    // at the edge of the chasm (it opens at x = CHASM.x - 20): she digs her heels in
    const cliff = makeRig();
    const edge = CHASM.x - 20;
    const c = cliff.add('ottoline', { pos: v3(edge - 4, 0, 0), yaw: EAST });
    cliff.tap(c, 'mobility');
    cliff.run(3);
    expect(c.body.pos.x).toBeGreaterThan(edge - 2.5); // she did charge
    expect(c.body.pos.x).toBeLessThan(edge); // but not over
    expect(c.body.pos.y).toBeCloseTo(0, 2);
    expect(c.alive).toBe(true);
    expect(c.action).toBeNull();
  });
});

describe('Ottoline: Garden Wall (guard) and Bedrock (passive)', () => {
  it('stops nine tenths of a frontal hit, nothing from behind, and halves her walking speed', () => {
    const { r, a, b } = duel(3, 'test.brawler');
    a.intent.guard = true;
    r.run(0.5);
    expect(a.guarding).toBe(true);
    r.sim.hit(b, a, hitSpec(40, 'impact', 'neutral'));
    const front = hitsOn(r, a)[0];
    expect(front.damage).toBeCloseTo(3.4, 5); // nine tenths stopped by the wall, then Bedrock's 15%
    expect(front.flags & HitFlag.Blocked).toBe(HitFlag.Blocked);
    expect(front.blocked).toBeCloseTo(30.6, 5);
    r.place(b, 0, 3); // behind her
    r.sim.hit(b, a, hitSpec(40, 'impact', 'neutral'));
    const back = hitsOn(r, a)[1];
    expect(back.damage).toBe(34); // nothing stopped by the wall: only Bedrock's 15%
    expect(back.flags & HitFlag.Blocked).toBe(0);

    const speedOf = (guard: boolean): number => {
      const rig = makeRig();
      const f = rig.add('ottoline', { pos: v3(0, 0, 0) });
      f.intent.guard = guard;
      f.intent.move.moveY = 1;
      rig.run(1.5);
      return Math.hypot(f.body.vel.x, f.body.vel.z);
    };
    const walk = speedOf(false), guarded = speedOf(true);
    expect(walk).toBeCloseTo(OTTOLINE.move?.walkSpeed ?? 0, 1);
    expect(guarded / walk).toBeCloseTo(0.5, 1);
  });

  it('cannot be knocked back, pulled or Launched, but is still hurt and can still be Rooted', () => {
    const blow = hitSpec(20, 'impact', 'neutral', { knock: 14, knockUp: 9, launch: true, statuses: [[Status.Launched, 1]] });
    // the same blow moves a practice post a long way
    const ref = duel(3, 'test.brawler');
    const post = ref.r.add('dummy', { pos: v3(0, 0, 3) });
    ref.r.sim.hit(ref.b, post, blow);
    ref.r.run(1.5);
    expect(post.body.pos.z).toBeGreaterThan(6);

    const { r, a, b } = duel(3, 'test.brawler');
    r.sim.hit(b, a, blow);
    r.sim.hit(b, a, hitSpec(10, 'none', 'neutral', { knock: -15 })); // a pull
    let moved = 0, launched = false;
    for (let i = 0; i < 90; i++) {
      r.step();
      moved = Math.max(moved, Math.hypot(a.body.pos.x, a.body.pos.y, a.body.pos.z));
      launched = launched || r.sim.hasStatus(a, Status.Launched);
    }
    expect(moved).toBeLessThan(0.01);
    expect(launched).toBe(false);
    expect(a.body.grounded).toBe(true);
    expect(a.hp).toBe(a.maxHp - 30 * 0.85); // Bedrock takes 15% off
    r.sim.hit(b, a, hitSpec(5, 'none', 'neutral', { statuses: [[Status.Rooted, 1]] }));
    expect(r.sim.hasStatus(a, Status.Rooted)).toBe(true);
  });
});

describe('Ottoline: Keystone Ring (ultimate)', () => {
  it('needs a full meter', () => {
    const { r, a } = duel(4);
    a.ult = 60;
    r.tap(a, 'ultimate');
    expect(r.seen.denied.some((d) => d.slot === 'ultimate' && d.why === 'ult')).toBe(true);
    r.run(1.5);
    expect(r.seen.entitySpawn).toHaveLength(0);
    expect(a.ult).toBeGreaterThanOrEqual(60);
  });

  it('raises a ten-metre ring for 7 s after a telegraph, quaking and dragging in the enemies inside', () => {
    const { r, a, b } = duel(4);
    const outside = r.add('dummy', { pos: v3(8, 0, 0) });
    a.ult = 100;
    r.tap(a, 'ultimate');
    const tell = r.seen.cue.find((c) => c.name === 'telegraph.circle')!;
    expect(tell.scale).toBe(RING_RADIUS);
    expect(tell.dur).toBeGreaterThanOrEqual(0.5);
    r.run(0.5);
    expect(b.hp).toBe(b.maxHp); // still winding up
    until(r, 1, () => hitsOn(r, b).length > 0);
    const t0 = r.sim.time;
    const quake = hitsOn(r, b)[0];
    expect(quake.damage).toBe(25);
    expect(quake.weight).toBe('ult');
    expect(a.ult).toBeLessThan(10); // spent
    expect(a.stats.ultsUsed).toBe(1);
    const ring = liveArch(r, 'ottoline.keystoneRing')[0];
    if (!ring || ring.kind !== 'con') throw new Error('no ring');
    expect(ring.def.size[0] * ring.scale).toBeCloseTo(2 * RING_RADIUS, 5);
    expect(ring.until - ring.born).toBeCloseTo(RING_LIFE, 5);
    expect(liveArch(r, 'ottoline.keystoneGround')).toHaveLength(1);
    r.run(1.5);
    expect(b.body.pos.z).toBeGreaterThan(-3.5); // dragged toward the middle
    expect(outside.hp).toBe(outside.maxHp);
    expect(outside.body.pos.x).toBeCloseTo(8, 2);
    // it all goes after seven seconds
    r.run(RING_LIFE - (r.sim.time - t0) - 0.2);
    expect(liveArch(r, 'ottoline.keystoneRing')).toHaveLength(1);
    r.run(0.4);
    expect(liveArch(r, 'ottoline.keystoneRing')).toHaveLength(0);
    expect(liveArch(r, 'ottoline.keystoneGround')).toHaveLength(0);
    r.run(0.5);
    expect(r.sim.hasStatus(a, Status.Fortified)).toBe(false);
  });

  it('shuts enemies in with her and makes her 30% harder to hurt while she stands inside', () => {
    const { r, a, b } = duel(3, 'test.brawler');
    a.ult = 100;
    r.tap(a, 'ultimate');
    r.run(1.5);
    expect(r.sim.hasStatus(a, Status.Fortified)).toBe(true);
    expect(r.sim.hasStatus(b, Status.Fortified)).toBe(false); // her ground, not theirs
    r.sim.hit(b, a, hitSpec(100, 'none', 'neutral'));
    expect(hitsOn(r, a)[0].damage).toBeCloseTo(59.5, 5); // 30% off inside the ring, then Bedrock's 15%

    // the enemy walks at the ring for three seconds and stays inside
    face(b, Math.PI, 0); // looking down +Z: away from the middle is behind it
    b.intent.move.moveY = -1;
    r.run(3);
    const ring = liveArch(r, 'ottoline.keystoneRing')[0];
    expect(Math.hypot(b.body.pos.x - ring.pos.x, b.body.pos.z - ring.pos.z)).toBeLessThan(RING_RADIUS);
    expect(Math.hypot(b.body.pos.x - ring.pos.x, b.body.pos.z - ring.pos.z)).toBeGreaterThan(RING_RADIUS - 1.5);

    // outside the ring she is as soft as ever
    r.place(a, 20, 0);
    r.run(0.5);
    expect(r.sim.hasStatus(a, Status.Fortified)).toBe(false);
    r.sim.hit(b, a, hitSpec(100, 'none', 'neutral'));
    expect(hitsOn(r, a)[1].damage).toBe(85); // only Bedrock's 15% once she has left the ring
  });

  it('never one-shots: a full-health fighter standing where a pillar rises survives quake and pillar together', () => {
    const r = makeRig();
    const a = r.add('ottoline', { pos: v3(0, 0, 0) });
    const b = r.add('test.brawler', { pos: v3(RING_RADIUS, 0, 0) }); // 100 health, right on the circle
    a.ult = 100;
    r.tap(a, 'ultimate');
    r.run(3);
    expect(liveArch(r, 'ottoline.keystoneRing')).toHaveLength(1); // a placement was found
    expect(b.alive).toBe(true);
    expect(b.hp).toBeGreaterThan(40);
  });
});

describe('Ottoline: robustness and pace', () => {
  const BUTTONS = ['strike', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'] as const;

  /** Use every move once from where `reset` puts her. */
  function everything(r: Rig, a: Fighter, reset: () => void): void {
    for (const b of BUTTONS) {
      reset();
      a.ult = 100;
      r.tap(a, b);
      r.run(1.6);
    }
    reset();
    r.hold(a, 'strike', 0.8); // the heavy
    r.run(1.6);
    reset();
    r.hold(a, 'strike', 1.7); // fully charged
    r.run(1.6);
    reset();
    r.hold(a, 'guard', 0.6);
    r.run(0.4);
  }

  it('using every move with no target, in the air, in water, against a wall and at a cliff edge throws nothing', () => {
    // open ground, nobody about
    const open = makeRig();
    const a = open.add('ottoline', { pos: v3(0, 0, 0) });
    everything(open, a, () => { open.place(a, 0, 0); face(a, 0, -0.3); });
    expect(a.alive).toBe(true);

    // in the air
    const air = makeRig();
    const b = air.add('ottoline', { pos: v3(0, 0, 0) });
    everything(air, b, () => { air.place(b, 0, 0, 7); face(b, 0, -0.5); });
    expect(b.alive).toBe(true);
    expect(air.seen.denied.some((d) => d.slot === 'tech1' && d.why === 'ground')).toBe(true);
    expect(air.seen.denied.some((d) => d.slot === 'ultimate' && d.why === 'ground')).toBe(true);

    // swimming in the pool
    const pool = makeRig();
    const c = pool.add('ottoline', { pos: v3(POOL.x, 0, POOL.z) });
    pool.run(1);
    everything(pool, c, () => { face(c, 0.7, -0.4); });
    expect(c.alive).toBe(true);

    // nose against the wall
    const wall = makeRig();
    const d = wall.add('ottoline', { pos: v3(0, 0, WALL_Z + 1.2) });
    everything(wall, d, () => { wall.place(d, 0, WALL_Z + 1.2); face(d, 0, -0.2); });
    expect(d.alive).toBe(true);
    expect(d.body.pos.z).toBeGreaterThan(WALL_Z + 0.5);

    // toes over the chasm, looking out across it and down into it
    const cliff = makeRig();
    const edge = CHASM.x - 20;
    const e = cliff.add('ottoline', { pos: v3(edge - 0.6, 0, 0), yaw: EAST });
    everything(cliff, e, () => { cliff.place(e, edge - 0.6, 0); face(e, EAST, -0.6); });
    expect(e.alive).toBe(true);
    expect(e.body.pos.y).toBeGreaterThan(-0.5);
    expect(e.body.pos.x).toBeLessThan(edge);
  });

  it('defeats a 200-health target in 4 to 9 seconds with sensible play', () => {
    const { r, a, b } = duel(8);
    b.hp = 200;
    let t = 0;
    let opened = false;
    while (b.alive && t < 20) {
      const dist = Math.hypot(b.body.pos.x - a.body.pos.x, b.body.pos.z - a.body.pos.z);
      lookAt(a, b.body.pos, 0);
      a.intent.move.moveY = dist > 2.4 ? 1 : 0;
      a.intent.strike = false; a.intent.tech2 = false; a.intent.signature = false;
      const free = a.action === null;
      if (!opened) { a.intent.tech2 = true; opened = true; } // open with the grip: it brings them to her
      else if (free && dist > 3.4 && a.slots.signature.charges > 0) a.intent.signature = true; // a boulder on the way in
      else if (dist <= 3.2) a.intent.strike = Math.round(t / DT) % 6 < 2; // then fists
      r.step();
      t += DT;
    }
    expect(b.alive).toBe(false);
    expect(t).toBeGreaterThanOrEqual(4);
    expect(t).toBeLessThanOrEqual(9);
  });
});
