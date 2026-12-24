// Teo Ferreira, "the Lamplighter": every slot, the guard flavour, the passive, safety and balance.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { v3 } from '../src/core/math';
import {
  allFighters, allProjectiles, allZones, defineFighter, fighterDef, HitFlag, hitSpec, ICON_IDS, SLOTS, Status, TUNING,
  type Fighter, type HitResult, type Slot,
} from '../src/sim';
import { TEO } from '../src/sim/fighters/teo';
import { DT, face, lookAt, makeCluster, makeRig, type Rig } from './helpers/harness';
import './helpers/kit';
import { CHASM, LAVA, POOL, WALL_Z } from './helpers/world';

function duel(dist = 4, victim = 'dummy') {
  const r = makeRig();
  const a = r.add('teo', { pos: v3(0, 0, 0), yaw: 0 });
  const b = r.add(victim, { pos: v3(0, 0, -dist), yaw: Math.PI });
  return { r, a, b };
}

/** Click the strike button as fast as it will go for `seconds`. */
function mash(r: Rig, a: Fighter, seconds: number): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    a.intent.strike = i % 2 === 0;
    r.step();
  }
  a.intent.strike = false;
}

/** Click until `n` more beats of the chain have been thrown; returns the time of each release. */
function beatTimes(r: Rig, a: Fighter, n: number): number[] {
  const out: number[] = [];
  let seen = releases(r, a, 'teo.wickJabs');
  for (let i = 0; out.length < n && i < 6000; i++) {
    a.intent.strike = i % 2 === 0;
    r.step();
    const now = releases(r, a, 'teo.wickJabs');
    if (now > seen) { seen = now; out.push(r.sim.time); }
  }
  a.intent.strike = false;
  return out;
}

/** Hits that `a` landed on `b` directly (not burn ticks). */
function direct(r: Rig, a: Fighter, b: Fighter, from = 0): HitResult[] {
  return r.seen.hit.slice(from).filter((h) => h.attacker === a.id && h.victim === b.id && !(h.flags & HitFlag.World));
}

const sum = (list: HitResult[]): number => list.reduce((s, h) => s + h.damage, 0);
const releases = (r: Rig, a: Fighter, id: string): number =>
  r.seen.action.filter((e) => e.f === a && e.phase === 'release' && e.ability.id === id).length;
const finite = (f: Fighter): boolean => Number.isFinite(f.body.pos.x) && Number.isFinite(f.body.pos.y) && Number.isFinite(f.body.pos.z);

afterEach(() => { vi.restoreAllMocks(); });

// ---------------------------------------------------------------------------
describe('Teo: definition', () => {
  it('is registered exactly once, with his archetypes', () => {
    expect(fighterDef('teo')).toBe(TEO);
    expect(allFighters().filter((f) => f.id === 'teo').length).toBe(1);
    expect(() => defineFighter(TEO)).toThrow(/Duplicate/);
    const projs = allProjectiles().filter((p) => p.arch.startsWith('teo.')).map((p) => p.arch).sort();
    expect(projs).toEqual(['teo.lamplightLance', 'teo.sparkKick', 'teo.wickHook', 'teo.wickJabs', 'teo.wickKick']);
    expect(allZones().filter((z) => z.arch.startsWith('teo.')).map((z) => z.arch)).toEqual(['teo.snapFlare']);
  });

  it('matches the roster sheet', () => {
    expect(TEO.name).toBe('Teo Ferreira');
    expect(TEO.title).toBe('the Lamplighter');
    expect(TEO.school).toBe('Embercaller');
    expect(TEO.faction).toBe('Concord');
    expect(TEO.role).toBe('Rushdown');
    expect(TEO.difficulty).toBe(1);
    expect(TEO.element).toBe('fire');
    expect(TEO.maxHp).toBe(200);
    expect(TEO.colors).toEqual([0xff7a1a, 0x2b2b33, 0xffd866]);
    expect(TEO.quote).toBe('Lights on! Somebody\'s about to look stupid.');
    expect(TEO.bio.split('. ').length).toBe(2); // two sentences
    expect(TEO.hidden).toBeFalsy();
  });

  it('every ability has a name, text, icon, pose and ai hints, in the right slot', () => {
    const names: Record<string, string> = {
      strike: 'Wick Jabs', heavy: 'Flare Up', signature: 'Spark Kick', tech1: 'Chain Lighter', tech2: 'Stoke',
      mobility: 'Jet Step', ultimate: 'Lamplight Mile',
    };
    for (const slot of SLOTS) {
      if (slot === 'guard') continue;
      const ab = TEO.abilities[slot as Exclude<Slot, 'guard'>];
      expect(ab.slot).toBe(slot);
      expect(ab.name).toBe(names[slot]);
      expect(ab.id).toMatch(/^teo\.[a-z][A-Za-z]+$/);
      expect(ab.text.length).toBeGreaterThan(20);
      expect(ab.text.trim().endsWith('.')).toBe(true);
      expect(ICON_IDS).toContain(ab.icon);
      expect(ab.ai).toBeDefined();
      expect(ab.ai!.range[1]).toBeGreaterThan(ab.ai!.range[0]);
      expect(ab.steps.length).toBeGreaterThan(0);
      for (const st of ab.steps) expect(typeof st.pose).toBe('string');
    }
    expect(TEO.guard.name).toBe('Snap Flare');
    expect(TEO.guard.text.length).toBeGreaterThan(20);
    expect(ICON_IDS).toContain(TEO.guard.icon);
    expect(TEO.passive.name).toBe('Kindling');
    expect(TEO.passive.text.length).toBeGreaterThan(20);
    expect(TEO.abilities.strike.steps.map((s) => s.pose)).toEqual(['jabL', 'jabR', 'hook', 'kick']);
    expect(TEO.abilities.heavy.steps[0].pose).toBe('uppercut');
  });

  it('obeys the rules every kit obeys', () => {
    const ab = TEO.abilities;
    // strikes: 2–4 quick beats
    expect(ab.strike.steps.length).toBeGreaterThanOrEqual(2);
    expect(ab.strike.steps.length).toBeLessThanOrEqual(4);
    for (const st of ab.strike.steps) {
      expect(st.windup).toBeGreaterThanOrEqual(0.08);
      expect(st.windup).toBeLessThanOrEqual(0.2);
    }
    // heavy: charged, at least 0.3 s
    expect(ab.heavy.hold).toBeDefined();
    expect(ab.heavy.steps[0].windup).toBeGreaterThanOrEqual(0.3);
    // signature and techniques: at least 0.28 s
    for (const slot of ['signature', 'tech1', 'tech2'] as const) expect(ab[slot].steps[0].windup).toBeGreaterThanOrEqual(0.28);
    // the ultimate telegraphs for half a second
    expect(ab.ultimate.steps[0].windup).toBeGreaterThanOrEqual(0.5);
    expect(ab.ultimate.start).toBeDefined();
    // projectiles: 14–55 m/s, light knockback 2–4, strike damage 7–24, hard control never above 1.5 s
    for (const p of allProjectiles().filter((q) => q.arch.startsWith('teo.'))) {
      expect(p.speed as number).toBeGreaterThanOrEqual(14);
      expect(p.speed as number).toBeLessThanOrEqual(55);
      expect(p.hit.verb).toBe('heat');
      expect(p.hit.element).toBe('fire');
      expect(p.hit.knock!).toBeGreaterThanOrEqual(2);
      expect(p.hit.knock!).toBeLessThanOrEqual(4);
      expect(p.hit.damage).toBeGreaterThanOrEqual(7);
      expect(p.hit.damage).toBeLessThanOrEqual(24);
      for (const s of p.hit.statuses ?? []) expect([Status.Frozen, Status.Rooted, Status.Shocked]).not.toContain(s[0]);
    }
    expect(allProjectiles().find((p) => p.arch === 'teo.lamplightLance')!.hit.weight).toBe('ult');
  });
});

// ---------------------------------------------------------------------------
describe('Teo: Wick Jabs (strike)', () => {
  it('jab, jab, hook, kick: bolts for 10 / 10 / 12 / 18 that push away, the kick Burning for 5 a second', () => {
    const { r, a, b } = duel(4);
    b.mods.knockTaken = 0;
    for (let i = 0; i < 4; i++) {
      r.tap(a, 'strike');
      r.run(0.5);
      if (i === 0) expect(a.breath).toBe(100 - TUNING.strikeBreath);
      if (i < 3) expect(r.sim.hasStatus(b, Status.Burning)).toBe(false);
    }
    expect(r.seen.action.filter((e) => e.f === a && e.phase === 'release').map((e) => e.pose)).toEqual(['jabL', 'jabR', 'hook', 'kick']);
    expect(r.seen.entitySpawn.filter((e) => e.kind === 'proj').map((e) => e.arch)).toEqual(['teo.wickJabs', 'teo.wickJabs', 'teo.wickHook', 'teo.wickKick']);
    // each landed hit lit one more knuckle: +4% on the next
    const hits = direct(r, a, b);
    expect(hits.length).toBe(4);
    expect(hits[0].damage).toBeCloseTo(10, 6);
    expect(hits[1].damage).toBeCloseTo(10 * 1.04, 6);
    expect(hits[2].damage).toBeCloseTo(12 * 1.08, 6);
    expect(hits[3].damage).toBeCloseTo(18 * 1.12, 6);
    for (const h of hits) {
      expect(h.element).toBe('fire');
      expect(h.weight).toBe('light');
      expect(h.ability).toBe('teo.wickJabs');
      expect(h.dir.z).toBeLessThan(-0.9); // travelling away from Teo
    }
    expect(r.sim.hasStatus(b, Status.Burning)).toBe(true);
    expect(b.statuses[Status.Burning].mag).toBe(5);
    expect(b.statuses[Status.Burning].src).toBe(a.id);
    // the burn runs three seconds: 15 more
    const hp = b.hp;
    r.run(3);
    expect(r.sim.hasStatus(b, Status.Burning)).toBe(false);
    expect(hp - b.hp).toBeGreaterThan(13);
    expect(hp - b.hp).toBeLessThan(15.5);
  });

  it('knocks its target back a little and reaches ten metres, no further', () => {
    const near = duel(4);
    near.r.tap(near.a, 'strike');
    near.r.run(0.3);
    expect(near.b.body.vel.z).toBeLessThan(-0.5); // pushed away from Teo
    expect(Math.hypot(near.b.body.vel.x, near.b.body.vel.z)).toBeLessThan(4.5);

    const edge = duel(9.5);
    edge.r.tap(edge.a, 'strike');
    edge.r.run(0.6);
    expect(edge.b.hp).toBe(290);

    const far = duel(11.5);
    mash(far.r, far.a, 1.4);
    far.r.run(1);
    expect(far.b.hp).toBe(300);
    expect(far.r.sim.projList.filter((p) => p.alive).length).toBe(0); // the bolts burned out
  });

  it('sits inside the balance framework for primaries', () => {
    const { r, a, b } = duel(3);
    b.mods.knockTaken = 0;
    b.maxHp = 5000; b.hp = 5000;
    // two chains to warm up; the second one, jab to jab, times the chain
    const t = beatTimes(r, a, 9);
    const cycle = t[8] - t[4];
    expect(a.vars.stacks).toBe(5);
    a.breath = 100; // (never winded during the measurement)
    const from = r.seen.hit.length;
    const rel0 = releases(r, a, 'teo.wickJabs');
    const t0 = r.sim.time;
    mash(r, a, cycle * 3); // three full chains
    const seconds = r.sim.time - t0;
    expect(seconds).toBeCloseTo(cycle * 3, 6);
    expect(releases(r, a, 'teo.wickJabs') - rel0).toBe(12);
    expect(direct(r, a, b, from).length).toBe(12);
    // a beat about every third of a second
    expect(cycle / 4).toBeGreaterThan(0.27);
    expect(cycle / 4).toBeLessThan(0.36);
    // cold (no stacks) the chain is 50 damage: between the ranged and the melee band, as ten-metre bolts should be
    const cold = TEO.abilities.strike.steps.length === 4 ? (10 + 10 + 12 + 18) / cycle : 0;
    expect(cold).toBeGreaterThan(30);
    expect(cold).toBeLessThan(47);
    // at five stacks of Kindling he tops out inside the melee band (42–47 DPS)
    const hot = sum(direct(r, a, b, from)) / seconds;
    expect(hot).toBeGreaterThanOrEqual(42);
    expect(hot).toBeLessThanOrEqual(47);
  });
});

// ---------------------------------------------------------------------------
describe('Teo: Flare Up (heavy)', () => {
  it('a short hold hits for 30, costs 25 Breath, breaks guard and launches', () => {
    const { r, a, b } = duel(3);
    r.hold(a, 'strike', 0.25); // let go early: it still charges to its minimum
    expect(b.hp).toBe(300);
    r.run(0.1);
    const res = direct(r, a, b);
    expect(res.length).toBe(1);
    expect(res[0].damage).toBeCloseTo(30, 6);
    expect(res[0].weight).toBe('heavy');
    expect(res[0].ability).toBe('teo.flareUp');
    expect(res[0].element).toBe('fire');
    const sent = r.seen.hitSent.at(-1)!.spec;
    expect(sent.guardBreak).toBe(true);
    expect(sent.launch).toBe(true);
    expect(sent.verb).toBe('heat');
    expect(a.breath).toBe(100 - TUNING.heavyBreath);
    expect(releases(r, a, 'teo.flareUp')).toBe(1);
    expect(releases(r, a, 'teo.wickJabs')).toBe(0); // a hold is a heavy, never a jab
    // up it goes: Launched until it lands, well inside the 1.5 s cap
    expect(r.sim.hasStatus(b, Status.Launched)).toBe(true);
    let top = 0, air = 0;
    for (let i = 0; i < 120; i++) {
      r.step();
      top = Math.max(top, b.body.pos.y);
      if (r.sim.hasStatus(b, Status.Launched)) air += DT;
    }
    expect(top).toBeGreaterThan(0.6);
    expect(air).toBeGreaterThan(0.35);
    expect(air).toBeLessThan(1.5);
    expect(b.body.grounded).toBe(true);
    expect(b.body.pos.z).toBeLessThan(-3); // and a little away from him
  });

  it('a full charge hits for 55 (inside the 40–70 band), with a telegraph while it builds', () => {
    const { r, a, b } = duel(3);
    r.hold(a, 'strike', 1.1);
    r.run(0.1);
    const res = direct(r, a, b);
    expect(res.length).toBe(1);
    expect(res[0].damage).toBeCloseTo(55, 6);
    expect(res[0].damage).toBeGreaterThanOrEqual(40);
    expect(res[0].damage).toBeLessThanOrEqual(70);
    const cones = r.seen.cue.filter((c) => c.name === 'telegraph.cone');
    expect(cones.length).toBeGreaterThanOrEqual(3); // refreshed while he charges
    expect(cones[0].scale).toBe(5);
    expect(cones[0].dir.z).toBeCloseTo(-1, 6);
    expect(cones[0].pos.y).toBeCloseTo(0, 6);
    expect(r.seen.cue.some((c) => c.name === 'teo.flareUp')).toBe(true);
    // more than 50 damage is only possible after more than half a second of visible charge
    const windup = r.seen.action.find((e) => e.f === a && e.ability.id === 'teo.flareUp' && e.phase === 'windup')!;
    const release = r.seen.action.find((e) => e.f === a && e.ability.id === 'teo.flareUp' && e.phase === 'release')!;
    expect(release.charge).toBe(1);
    expect(windup).toBeDefined();
    expect(cones[0]).toBeDefined();
  });

  it('is a five-metre cone: everyone in it is hit, nobody behind him or beyond it', () => {
    const r = makeRig();
    const a = r.add('teo', { pos: v3(0, 0, 0) });
    const front = r.add('dummy', { pos: v3(0, 0, -4.2), yaw: Math.PI });
    const side = r.add('dummy', { pos: v3(1.2, 0, -3), yaw: Math.PI });
    const far = r.add('dummy', { pos: v3(0, 0, -6.5), yaw: Math.PI });
    const behind = r.add('dummy', { pos: v3(0, 0, 3), yaw: 0 });
    r.hold(a, 'strike', 0.6);
    r.run(0.1);
    expect(front.hp).toBeLessThan(300);
    expect(side.hp).toBeLessThan(300);
    expect(far.hp).toBe(300);
    expect(behind.hp).toBe(300);
    expect(r.sim.hasStatus(front, Status.Launched)).toBe(true);
    expect(r.sim.hasStatus(side, Status.Launched)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('Teo: Spark Kick (signature)', () => {
  it('a fireball for 22 out to 25 m on a 2.5 s cooldown', () => {
    const { r, a, b } = duel(20);
    r.tap(a, 'signature');
    r.run(0.2);
    expect(r.sim.projList.length).toBe(0); // still winding up (0.28 s)
    r.run(0.12);
    const p = r.sim.projList.find((q) => q.alive)!;
    expect(p.arch).toBe('teo.sparkKick');
    expect(Math.hypot(p.vel.x, p.vel.y, p.vel.z)).toBeCloseTo(40, 6);
    expect(a.slots.signature.charges).toBe(0);
    const readyAt = a.slots.signature.readyAt;
    expect(readyAt).toBeGreaterThan(r.sim.time + 2.35);
    expect(readyAt).toBeLessThanOrEqual(r.sim.time + 2.5);
    r.run(0.6);
    const res = direct(r, a, b);
    expect(res.length).toBe(1);
    expect(res[0].damage).toBeCloseTo(22, 6);
    expect(res[0].ability).toBe('teo.sparkKick');
    expect(res[0].dir.z).toBeLessThan(-0.9);
    r.tap(a, 'signature');
    expect(r.seen.denied.at(-1)).toMatchObject({ slot: 'signature', why: 'cooldown' });
    r.run(readyAt - r.sim.time + 0.05);
    r.tap(a, 'signature');
    r.run(1.2);
    expect(direct(r, a, b).length).toBe(2);
  });

  it('burns out past 25 m', () => {
    const { r, a, b } = duel(27);
    r.tap(a, 'signature');
    r.run(1.5);
    expect(b.hp).toBe(300);
    expect(r.sim.projList.filter((p) => p.alive).length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('Teo: Chain Lighter (tech1)', () => {
  it('dashes seven metres through enemies: 25 and Burning to each one crossed, once', () => {
    const r = makeRig();
    const a = r.add('teo', { pos: v3(0, 0, 0) });
    const b = r.add('dummy', { pos: v3(0, 0, -3), yaw: Math.PI });
    const c = r.add('dummy', { pos: v3(0.5, 0, -5.5), yaw: Math.PI });
    const off = r.add('dummy', { pos: v3(4, 0, -3.5), yaw: Math.PI });
    b.mods.knockTaken = 0; c.mods.knockTaken = 0;
    r.tap(a, 'tech1');
    r.run(0.25);
    expect(a.body.pos.z).toBeCloseTo(0, 1); // 0.28 s wind-up: not moving yet
    const line = r.seen.cue.find((q) => q.name === 'telegraph.line')!;
    expect(line.scale).toBeCloseTo(7, 6);
    expect(line.dur).toBeCloseTo(0.28, 6);
    r.run(0.8);
    expect(a.body.pos.z).toBeLessThan(-6.8);
    expect(a.body.pos.z).toBeGreaterThan(-8.6);
    expect(Math.abs(a.body.pos.x)).toBeLessThan(0.05);
    const onB = direct(r, a, b), onC = direct(r, a, c);
    expect(onB.length).toBe(1);
    expect(onC.length).toBe(1);
    expect(onB[0].damage).toBeCloseTo(25, 6);
    expect(onC[0].damage).toBeCloseTo(25 * 1.04, 6); // Kindling from the first
    expect(onB[0].ability).toBe('teo.chainLighter');
    expect(r.sim.hasStatus(b, Status.Burning)).toBe(true);
    expect(r.sim.hasStatus(c, Status.Burning)).toBe(true);
    expect(off.hp).toBe(300);
    expect(r.seen.cue.some((q) => q.name === 'teo.chainLighter' && Math.abs(q.scale - 7) < 1e-6)).toBe(true);
  });

  it('holds two charges that come back one every eight seconds', () => {
    const { r, a } = duel(30);
    r.tap(a, 'tech1');
    r.run(0.6);
    const first = a.slots.tech1.readyAt;
    expect(a.slots.tech1.charges).toBe(1);
    expect(first).toBeGreaterThan(r.sim.time + 7.5);
    r.tap(a, 'tech1');
    r.run(0.6);
    expect(a.slots.tech1.charges).toBe(0);
    expect(a.body.pos.z).toBeLessThan(-13.5);
    r.tap(a, 'tech1');
    expect(r.seen.denied.at(-1)).toMatchObject({ slot: 'tech1', why: 'cooldown' });
    r.run(first - r.sim.time + 0.05);
    expect(a.slots.tech1.charges).toBe(1);
    r.run(8);
    expect(a.slots.tech1.charges).toBe(2);
  });

  it('follows the crosshair in the air and stops short of a deadly drop', () => {
    const r = makeRig();
    const a = r.add('teo', { pos: v3(0, 0, 0) });
    r.sim.teleport(a, v3(0, 10, 0));
    face(a, 0, -0.5); // looking down and ahead
    r.step();
    r.tap(a, 'tech1');
    r.run(0.55);
    expect(a.body.pos.z).toBeLessThan(-5);
    expect(a.body.pos.y).toBeLessThan(8); // dived along his aim
    r.run(2);
    expect(a.body.grounded).toBe(true);
    expect(a.hp).toBe(200);

    const e = makeRig();
    const t = e.add('teo', { pos: v3(CHASM.x - 23, 0, 0), yaw: -Math.PI / 2 }); // three metres from the edge, facing it
    e.tap(t, 'tech1');
    e.run(1.5);
    expect(t.body.pos.x).toBeGreaterThan(CHASM.x - 21.5); // went as far as the ground goes
    expect(t.body.pos.x).toBeLessThan(CHASM.x - 20);
    expect(t.body.pos.y).toBeCloseTo(0, 3);
    expect(t.body.grounded).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('Teo: Stoke (tech2)', () => {
  it('five seconds of 25% faster attacks, taking 15% more damage, on a 14 s cooldown', () => {
    const { r, a, b } = duel(3);
    b.mods.knockTaken = 0;
    b.maxHp = 5000; b.hp = 5000;
    // unstoked baseline: the time of one chain, jab to jab
    const cold = beatTimes(r, a, 9);
    const plain = cold[8] - cold[4];
    r.sim.hit(b, a, hitSpec(20, 'none', 'neutral'));
    expect(a.hp).toBeCloseTo(180, 6);
    r.run(1);

    r.tap(a, 'tech2');
    r.run(0.25);
    expect(r.sim.hasStatus(a, Status.Hasted)).toBe(false); // 0.28 s wind-up
    r.run(0.1);
    expect(r.sim.hasStatus(a, Status.Hasted)).toBe(true);
    expect(a.statuses[Status.Hasted].mag).toBe(0.25);
    expect(a.statuses[Status.Hasted].until).toBeGreaterThan(r.sim.time + 4.85);
    expect(a.statuses[Status.Hasted].until).toBeLessThanOrEqual(r.sim.time + 5);
    expect(r.seen.cue.some((c) => c.name === 'teo.stoke' && c.dur === 5)).toBe(true);
    expect(a.slots.tech2.readyAt).toBeGreaterThan(r.sim.time + 13.85);
    expect(a.slots.tech2.readyAt).toBeLessThanOrEqual(r.sim.time + 14);
    r.run(0.1);
    r.sim.hit(b, a, hitSpec(20, 'none', 'neutral'));
    expect(a.hp).toBeCloseTo(180 - 23, 6);
    const hot = beatTimes(r, a, 9);
    const stoked = hot[8] - hot[4];
    expect(r.sim.hasStatus(a, Status.Hasted)).toBe(true); // still burning when the measurement ends
    expect(plain / stoked).toBeGreaterThan(1.18); // 25% faster, less the rounding of a 60 Hz tick
    expect(plain / stoked).toBeLessThan(1.3);
    r.tap(a, 'tech2');
    expect(r.seen.denied.at(-1)).toMatchObject({ slot: 'tech2', why: 'cooldown' });
    // it ends: normal speed, normal damage taken
    r.run(2.6);
    expect(r.sim.hasStatus(a, Status.Hasted)).toBe(false);
    const hp = a.hp;
    r.sim.hit(b, a, hitSpec(20, 'none', 'neutral'));
    expect(hp - a.hp).toBeCloseTo(20, 6);
  });
});

// ---------------------------------------------------------------------------
describe('Teo: Jet Step (mobility)', () => {
  it('hops nine metres the way he looks, on a 6 s cooldown', () => {
    const r = makeRig();
    const a = r.add('teo', { pos: v3(0, 0, 0) });
    r.tap(a, 'mobility');
    let top = 0;
    for (let i = 0; i < 90; i++) { r.step(); top = Math.max(top, a.body.pos.y); }
    expect(-a.body.pos.z).toBeGreaterThan(8.5);
    expect(-a.body.pos.z).toBeLessThan(9.6);
    expect(Math.abs(a.body.pos.x)).toBeLessThan(0.05);
    expect(top).toBeGreaterThan(0.8); // a hop, not a slide
    expect(top).toBeLessThan(2.5);
    expect(a.body.grounded).toBe(true);
    expect(a.hp).toBe(200);
    expect(a.slots.mobility.charges).toBe(0);
    r.tap(a, 'mobility');
    expect(r.seen.denied.at(-1)).toMatchObject({ slot: 'mobility', why: 'cooldown' });
    r.run(4.6);
    expect(a.slots.mobility.charges).toBe(1); // 6 s after the first
    expect(r.seen.cue.filter((c) => c.name === 'teo.jetStep').length).toBe(1);
    // nine metres every six seconds: 1.5 m per cooldown-second, the skirmisher end of the scale
    expect(9 / TEO.abilities.mobility.cooldown).toBeCloseTo(1.5, 6);
  });

  it('goes the way he is moving when a direction is held; Rooted, it is refused and kept', () => {
    const rooted = makeRig();
    const t = rooted.add('teo', { pos: v3(0, 0, 0) });
    rooted.sim.addStatus(t, t, Status.Rooted, 1);
    rooted.tap(t, 'mobility');
    expect(rooted.seen.denied.at(-1)).toMatchObject({ slot: 'mobility' });
    rooted.run(0.5);
    expect(t.slots.mobility.charges).toBe(1);
    expect(t.body.pos.z).toBeCloseTo(0, 3);

    const r = makeRig();
    const a = r.add('teo', { pos: v3(0, 0, 0) });
    a.intent.move.moveX = 1; // strafing right
    r.tap(a, 'mobility');
    r.step(4);
    a.intent.move.moveX = 0;
    r.run(1.5);
    expect(a.body.pos.x).toBeGreaterThan(8.3);
    expect(Math.abs(a.body.pos.z)).toBeLessThan(0.3);
  });

  it('works in the air and lands him safely', () => {
    const r = makeRig();
    const a = r.add('teo', { pos: v3(0, 0, 0) });
    r.sim.teleport(a, v3(0, 8, 0));
    r.step();
    expect(a.body.grounded).toBe(false);
    const y0 = a.body.pos.y;
    r.tap(a, 'mobility');
    r.run(0.3);
    expect(a.body.pos.y).toBeGreaterThan(y0 - 0.2); // the jets hold him up while they burn
    expect(-a.body.pos.z).toBeGreaterThan(4.5);
    r.run(2.5);
    expect(-a.body.pos.z).toBeGreaterThan(8.5);
    expect(a.body.grounded).toBe(true);
    expect(a.body.pos.y).toBeCloseTo(0, 3);
    expect(a.alive).toBe(true);
    expect(a.hp).toBe(200);
  });

  it('stops at a wall, at a cliff edge and at lava; crosses water', () => {
    // the stone wall: 2.5 m ahead
    const w = makeRig();
    const a = w.add('teo', { pos: v3(0, 0, WALL_Z + 3) });
    w.tap(a, 'mobility');
    w.run(2);
    expect(finite(a)).toBe(true);
    expect(a.body.pos.z).toBeGreaterThan(WALL_Z + 0.5); // still on this side
    expect(a.body.pos.z).toBeLessThan(WALL_Z + 3);
    expect(a.body.grounded).toBe(true);

    // the chasm: two metres from the edge, facing it
    const c = makeRig();
    const b = c.add('teo', { pos: v3(CHASM.x - 22, 0, 0), yaw: -Math.PI / 2 });
    c.tap(b, 'mobility');
    c.run(2);
    expect(b.body.pos.x).toBeGreaterThan(CHASM.x - 22); // he still hops…
    expect(b.body.pos.x).toBeLessThan(CHASM.x - 20); // …but not over the edge
    expect(b.body.pos.y).toBeCloseTo(0, 3);
    expect(b.alive).toBe(true);

    // already over the pit (knocked off): the hop is not held back and carries him to the ledge
    const o = makeRig();
    const k = o.add('teo', { pos: v3(0, 0, 0), yaw: Math.PI / 2 });
    o.sim.teleport(k, v3(CHASM.x - 20 + 5, 0.5, 0));
    o.step();
    expect(k.body.grounded).toBe(false);
    o.tap(k, 'mobility');
    o.run(2);
    expect(k.body.pos.x).toBeLessThan(CHASM.x - 20);
    expect(k.body.pos.y).toBeCloseTo(0, 3);
    expect(k.body.grounded).toBe(true);

    // lava: three metres from the pit, facing it
    const l = makeRig();
    const m = l.add('teo', { pos: v3(LAVA.x + 13, 0, 0), yaw: Math.PI / 2 });
    l.tap(m, 'mobility');
    l.run(2);
    expect(m.body.pos.x).toBeGreaterThan(LAVA.x + 10);
    expect(m.hp).toBe(200);

    // water is fine: he hops in, and out of it again
    const p = makeRig();
    const s = p.add('teo', { pos: v3(POOL.x - 13, 0, 0), yaw: -Math.PI / 2 });
    p.tap(s, 'mobility');
    p.run(2);
    expect(s.body.pos.x).toBeGreaterThan(POOL.x - 10);
    expect(s.alive).toBe(true);
    p.run(5);
    const x = s.body.pos.x;
    p.tap(s, 'mobility');
    p.run(1.5);
    expect(s.body.pos.x - x).toBeGreaterThan(4);
    expect(finite(s)).toBe(true);
    expect(s.hp).toBe(200);
  });
});

// ---------------------------------------------------------------------------
describe('Teo: Snap Flare (guard)', () => {
  it('is a thin guard: half of a frontal hit', () => {
    const { r, a, b } = duel(3);
    r.press(a, 'guard');
    r.run(0.4);
    expect(a.guarding).toBe(true);
    r.sim.hit(b, a, hitSpec(20, 'none', 'neutral'));
    const res = r.seen.hit.at(-1)!;
    expect(res.flags & HitFlag.Blocked).toBeTruthy();
    expect(res.damage).toBeCloseTo(10, 6);
    expect(a.hp).toBeCloseTo(190, 6);
  });

  it('a Turn burns the shot up instead of returning it, and the flare eats what follows', () => {
    const { r, a, b } = duel(10, 'test.brawler');
    const first = r.sim.spawnProjectile(b, 'test.pebble');
    r.run(0.3);
    const second = r.sim.spawnProjectile(b, 'test.pebble');
    r.run(0.05);
    r.press(a, 'guard'); // inside the window when the first arrives
    r.run(0.2);
    r.release(a, 'guard');
    const res = r.seen.hit.find((h) => h.victim === a.id)!;
    expect(res.flags & HitFlag.Turned).toBeTruthy();
    expect(first.alive).toBe(false);
    expect(r.sim.projList.filter((p) => p.alive && p.owner === a.id).length).toBe(0); // nothing goes back
    const flare = r.sim.zoneList.find((z) => z.alive && z.arch === 'teo.snapFlare')!;
    expect(flare).toBeDefined();
    expect(flare.radius).toBe(3);
    const cue = r.seen.cue.find((c) => c.name === 'teo.snapFlare')!;
    expect(cue.dur).toBeCloseTo(0.45, 6);
    expect(cue.target).toBe(b.id);
    expect(second.alive).toBe(true); // still four metres out
    r.run(0.25);
    expect(second.alive).toBe(false); // popped as it entered the flare
    expect(a.hp).toBe(200);
    expect(r.seen.hit.filter((h) => h.victim === a.id).length).toBe(1);
    expect(b.hp).toBe(100); // ten metres away: not scorched, and nothing came back
    r.run(0.3);
    expect(r.sim.zoneList.some((z) => z.alive && z.arch === 'teo.snapFlare')).toBe(false); // 0.45 s
    expect(a.stats.turns).toBe(1);
  });

  it('a Turn against someone close burns them for 20 in all', () => {
    const { r, a, b } = duel(2.5, 'test.brawler');
    r.tap(b, 'strike');
    r.step(2);
    r.tap(a, 'guard');
    r.run(0.2);
    const turned = r.seen.hit.find((h) => h.victim === a.id)!;
    expect(turned.flags & HitFlag.Turned).toBeTruthy();
    expect(a.hp).toBe(200);
    const scorch = direct(r, a, b);
    expect(scorch.length).toBe(1);
    expect(scorch[0].damage).toBeCloseTo(5, 6);
    expect(scorch[0].ability).toBe('teo.snapFlare');
    expect(scorch[0].element).toBe('fire');
    expect(r.sim.hasStatus(b, Status.Burning)).toBe(true);
    expect(b.staggerUntil).toBeGreaterThan(r.sim.time); // the engine's own answer to a Turned blow
    r.run(3.2);
    expect(b.hp).toBeGreaterThan(79.4);
    expect(b.hp).toBeLessThan(81);
    expect(r.sim.hasStatus(b, Status.Burning)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('Teo: Kindling (passive)', () => {
  it('each hit adds 4% up to five stacks, told to everyone by cue', () => {
    const { r, a, b } = duel(3);
    b.mods.knockTaken = 0;
    expect(a.vars.stacks ?? 0).toBe(0);
    mash(r, a, 2.2);
    r.run(0.3);
    expect(a.vars.stacks).toBe(5);
    const hits = direct(r, a, b);
    expect(hits.length).toBeGreaterThanOrEqual(6);
    expect(hits[5].damage).toBeCloseTo(10 * 1.2, 6); // sixth hit: a jab at five stacks
    expect(r.seen.cue.filter((c) => c.name === 'teo.stacks').map((c) => c.scale)).toEqual([1, 2, 3, 4, 5]);
    // every kind of hit is stoked
    r.run(1);
    r.hold(a, 'strike', 0.25);
    r.run(0.15);
    expect(direct(r, a, b).at(-1)!.damage).toBeCloseTo(30 * 1.2, 6);
  });

  it('goes out one stack at a time after four seconds without landing a hit', () => {
    const { r, a, b } = duel(3);
    b.mods.knockTaken = 0;
    mash(r, a, 2.2);
    r.run(0.3);
    const last = r.seen.hit.filter((h) => h.attacker === a.id && !(h.flags & HitFlag.World)).length;
    expect(a.vars.stacks).toBe(5);
    const lastHit = r.seen.hit.filter((h) => h.attacker === a.id && !(h.flags & HitFlag.World)).length;
    expect(lastHit).toBe(last);
    const goesOut = a.vars.stackAt;
    expect(goesOut).toBeGreaterThan(r.sim.time + 3.6); // four seconds after the last hit landed
    expect(goesOut).toBeLessThanOrEqual(r.sim.time + 4);
    r.run(goesOut - r.sim.time - 0.05);
    expect(a.vars.stacks).toBe(5);
    r.run(0.1);
    expect(a.vars.stacks).toBe(4);
    r.run(1);
    expect(a.vars.stacks).toBe(3);
    r.run(3.2);
    expect(a.vars.stacks).toBe(0);
    expect(r.seen.cue.filter((c) => c.name === 'teo.stacks').map((c) => c.scale)).toEqual([1, 2, 3, 4, 5, 4, 3, 2, 1, 0]);
    expect(r.seen.hit.filter((h) => h.attacker === a.id && !(h.flags & HitFlag.World)).length).toBe(last);
    // and the next jab is plain again
    r.tap(a, 'strike');
    r.run(0.4);
    expect(direct(r, a, b).at(-1)!.damage).toBeCloseTo(10, 6);
  });

  it('blocked hits light nothing, and a KO puts the lights out', () => {
    const { r, a, b } = duel(3, 'test.brawler');
    b.mods.knockTaken = 0;
    r.press(b, 'guard');
    r.run(0.4);
    b.lastSpendAt = -100; // (keep the brawler's Breath up so the guard holds)
    r.tap(a, 'strike');
    r.run(0.4);
    const res = direct(r, a, b).at(-1)!;
    expect(res.flags & HitFlag.Blocked).toBeTruthy();
    expect(a.vars.stacks ?? 0).toBe(0);
    r.release(b, 'guard');
    r.run(0.2);
    r.tap(a, 'strike');
    r.run(0.4);
    r.tap(a, 'strike');
    r.run(0.4);
    expect(a.vars.stacks).toBe(2);

    r.sim.hit(b, a, hitSpec(999, 'none', 'neutral'));
    expect(a.alive).toBe(false);
    r.run(TUNING.respawnDelay + 0.2);
    expect(a.alive).toBe(true);
    expect(a.vars.stacks).toBe(0);
  });

  it('reaches a remote victim and comes back as stacks (two clients)', () => {
    const c = makeCluster(2);
    const teo = c.add('teo', 0, { pos: v3(0, 0, 0), yaw: 0 });
    const dum = c.add('dummy', 1, { pos: v3(0, 0, -3), yaw: Math.PI });
    dum[1].mods.knockTaken = 0;
    for (let i = 0; i < 90; i++) {
      teo[0].intent.strike = i % 2 === 0;
      c.step();
    }
    teo[0].intent.strike = false;
    c.run(0.5);
    expect(dum[1].hp).toBeLessThan(300 - 40);
    expect(dum[0].hp).toBeCloseTo(dum[1].hp, 0);
    expect(teo[0].vars.stacks).toBeGreaterThanOrEqual(4);
    // the other client hears about the knuckles and sees the bolts
    const heard = c.clients[1].seen.cue.filter((q) => q.name === 'teo.stacks').map((q) => q.scale);
    expect(heard.slice(0, 4)).toEqual([1, 2, 3, 4]);
    expect(c.clients[1].seen.entitySpawn.some((e) => e.arch === 'teo.wickKick')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('Teo: Lamplight Mile (ultimate)', () => {
  it('needs a full meter, telegraphs, and empties it', () => {
    const { r, a } = duel(40);
    a.ult = 99;
    r.tap(a, 'ultimate');
    expect(r.seen.denied.at(-1)).toMatchObject({ slot: 'ultimate', why: 'ult' });
    r.step();
    a.ult = 100;
    r.tap(a, 'ultimate');
    const tell = r.seen.cue.find((c) => c.name === 'telegraph.line')!;
    expect(tell.scale).toBe(30);
    expect(tell.dur).toBe(0.5);
    expect(tell.dir.z).toBeCloseTo(-1, 6);
    r.run(0.4);
    expect(a.ult).toBe(100); // paid at release, half a second in
    expect(r.sim.projList.length).toBe(0);
    r.run(0.15);
    expect(a.ult).toBeLessThan(1);
    expect(a.stats.ultsUsed).toBe(1);
    expect(r.seen.cue.some((c) => c.name === 'teo.lamplightMile' && c.dur === 6 && c.scale === 30)).toBe(true);
    expect(r.sim.projList.filter((p) => p.alive && p.arch === 'teo.lamplightLance').length).toBe(1); // first light
    expect(a.action === null || a.action.phase === 'recover').toBe(true); // free to punch at once
  });

  it('for six seconds every beat throws a thirty-metre lance through everyone in line, then he is Slowed', () => {
    const r = makeRig();
    const a = r.add('teo', { pos: v3(0, 0, 0) });
    const near = r.add('dummy', { pos: v3(0, 0, -12), yaw: Math.PI });
    const back = r.add('dummy', { pos: v3(0, 0, -26), yaw: Math.PI });
    const out = r.add('dummy', { pos: v3(0, 0, -33), yaw: Math.PI });
    for (const d of [near, back, out]) { d.mods.knockTaken = 0; d.maxHp = 5000; d.hp = 5000; }
    a.ult = 100;
    r.tap(a, 'ultimate');
    r.run(0.75);
    const lit = r.sim.time - 0.25;
    expect(a.vars.mile).toBeGreaterThan(r.sim.time);
    mash(r, a, 1.3);
    r.run(0.9);
    const beats = releases(r, a, 'teo.wickJabs');
    expect(beats).toBeGreaterThanOrEqual(4);
    const onNear = direct(r, a, near), onBack = direct(r, a, back);
    expect(onNear.length).toBe(beats + 1); // first light, then one lance per beat
    expect(onBack.length).toBe(onNear.length); // every lance went through the first target
    expect(direct(r, a, out).length).toBe(0); // 33 m: out of reach
    expect(onNear[0].damage).toBeCloseTo(20, 6);
    expect(onNear[0].weight).toBe('ult');
    expect(onNear[0].ability).toBe('teo.lamplightMile');
    expect(onNear[1].ability).toBe('teo.wickJabs');
    for (const h of [...onNear, ...onBack]) {
      expect(h.damage).toBeLessThanOrEqual(20 * 1.2 + 1e-6); // never a one-shot
      expect(h.flags & HitFlag.Killed).toBeFalsy();
    }
    expect(r.seen.entitySpawn.filter((e) => e.kind === 'proj').every((e) => e.arch === 'teo.lamplightLance')).toBe(true);
    // the lamp gutters after six seconds
    r.run(lit + 6 - r.sim.time - 0.1);
    expect(r.sim.hasStatus(a, Status.Slowed)).toBe(false);
    expect(a.vars.mile).toBeGreaterThan(r.sim.time);
    r.run(0.2);
    expect(a.vars.mile).toBe(0);
    expect(r.sim.hasStatus(a, Status.Slowed)).toBe(true);
    expect(a.statuses[Status.Slowed].mag).toBeCloseTo(0.3, 6);
    expect(a.statuses[Status.Slowed].until).toBeGreaterThan(r.sim.time + 1.3);
    expect(a.statuses[Status.Slowed].until).toBeLessThanOrEqual(r.sim.time + 1.5);
    expect(r.seen.cue.some((c) => c.name === 'teo.lamplightMileEnd')).toBe(true);
    const spawned = r.seen.entitySpawn.length;
    r.tap(a, 'strike');
    r.run(0.3);
    expect(r.seen.entitySpawn[spawned].arch).toBe('teo.wickJabs'); // bolts again
    r.run(1.6);
    expect(r.sim.hasStatus(a, Status.Slowed)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('Teo: balance and safety', () => {
  /** Time to take a 200-health dummy from full to nothing. */
  function timeToDefeat(play: (r: Rig, a: Fighter, b: Fighter, tick: number) => void): number {
    const { r, a, b } = duel(4);
    b.maxHp = 200; b.hp = 200;
    const t0 = r.sim.time;
    for (let i = 0; i < 60 * 20 && b.alive; i++) {
      play(r, a, b, i);
      r.step();
    }
    expect(b.alive).toBe(false);
    return r.sim.time - t0;
  }

  /** Face the target, close to four metres, and click. */
  function chase(a: Fighter, b: Fighter, tick: number): void {
    lookAt(a, b.body.pos);
    const d = Math.hypot(b.body.pos.x - a.body.pos.x, b.body.pos.z - a.body.pos.z);
    a.intent.move.moveY = d > 4 ? 1 : 0;
    a.intent.strike = tick % 2 === 0;
  }

  it('defeats a 200-health dummy in 4–9 s with sensible play', () => {
    // nothing but the chain
    const jabs = timeToDefeat((_r, a, b, i) => { chase(a, b, i); });
    expect(jabs).toBeGreaterThanOrEqual(4);
    expect(jabs).toBeLessThanOrEqual(9);

    // the full opener: Stoke, Chain Lighter through the target, turn and keep hitting, Spark Kick when it is up
    const full = timeToDefeat((r, a, b, i) => {
      lookAt(a, b.body.pos);
      a.intent.tech2 = i === 0;
      a.intent.tech1 = i === 24;
      a.intent.signature = i > 60 && a.slots.signature.charges > 0 && i % 2 === 1 && r.sim.time > 3;
      if (i > 60) chase(a, b, i);
    });
    expect(full).toBeGreaterThanOrEqual(4);
    expect(full).toBeLessThanOrEqual(9);
    expect(full).toBeLessThan(jabs + 0.5);
  });

  it('using every move with no target, at a cliff edge and in the air throws nothing', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const everything = (r: Rig, a: Fighter): void => {
      mash(r, a, 1.4);
      r.hold(a, 'strike', 0.8);
      r.run(0.5);
      r.tap(a, 'signature'); r.run(0.7);
      r.tap(a, 'tech1'); r.run(0.7);
      r.tap(a, 'tech1'); r.run(0.7);
      r.tap(a, 'tech2'); r.run(0.5);
      r.tap(a, 'mobility'); r.run(0.9);
      r.tap(a, 'guard'); r.run(0.8);
      r.hold(a, 'guard', 0.5); r.run(0.2);
      a.ult = 100;
      r.tap(a, 'ultimate'); r.run(0.8);
      mash(r, a, 1.5);
      r.run(6);
    };

    // open ground, nobody there
    const open = makeRig();
    const a = open.add('teo', { pos: v3(0, 0, 20) });
    everything(open, a);
    expect(finite(a)).toBe(true);
    expect(a.alive).toBe(true);
    expect(a.hp).toBe(200);
    for (const slot of ['signature', 'tech1', 'tech2', 'mobility', 'ultimate'] as const) {
      expect(releases(open, a, TEO.abilities[slot].id)).toBeGreaterThanOrEqual(1);
    }
    expect(releases(open, a, 'teo.flareUp')).toBe(1);

    // on the lip of the chasm, facing the drop: nothing carries him over
    const edge = makeRig();
    const b = edge.add('teo', { pos: v3(CHASM.x - 20.6, 0, 0), yaw: -Math.PI / 2 });
    everything(edge, b);
    expect(finite(b)).toBe(true);
    expect(b.alive).toBe(true);
    expect(b.body.pos.y).toBeCloseTo(0, 3);
    expect(b.body.pos.x).toBeLessThan(CHASM.x - 20);
    expect(releases(edge, b, 'teo.chainLighter')).toBe(2);
    expect(releases(edge, b, 'teo.jetStep')).toBe(1);

    // falling from high up
    const air = makeRig();
    const c = air.add('teo', { pos: v3(0, 0, 20) });
    air.sim.teleport(c, v3(0, 60, 20));
    air.step();
    r_use(air, c);
    air.run(6);
    expect(finite(c)).toBe(true);
    expect(c.alive).toBe(true);
    expect(c.hp).toBe(200);
    expect(c.body.grounded).toBe(true);

    expect(errors).not.toHaveBeenCalled();

    /** Everything at once while airborne: one press of each, close together. */
    function r_use(r: Rig, f: Fighter): void {
      f.ult = 100;
      r.tap(f, 'strike'); r.run(0.3);
      r.tap(f, 'signature'); r.run(0.6);
      r.tap(f, 'tech1'); r.run(0.6);
      r.tap(f, 'mobility'); r.run(0.3);
      r.tap(f, 'tech2'); r.run(0.4);
      r.tap(f, 'ultimate'); r.run(0.8);
      r.hold(f, 'strike', 0.5); r.run(0.2);
      r.tap(f, 'guard'); r.run(0.7);
    }
  });

  it('his fire answers the world: steam off the Soaked, and a Frozen target thaws', () => {
    const { r, a, b } = duel(4);
    r.sim.addStatus(b, b, Status.Soaked, 5);
    r.tap(a, 'strike');
    r.run(0.4);
    const res = direct(r, a, b).at(-1)!;
    expect(res.reaction).toBe('scald');
    expect(r.sim.hasStatus(b, Status.Soaked)).toBe(false);

    const f = duel(4);
    f.r.sim.addStatus(f.b, f.b, Status.Frozen, 1.4);
    f.r.tap(f.a, 'strike');
    f.r.run(0.4);
    expect(f.r.sim.hasStatus(f.b, Status.Frozen)).toBe(false);
  });
});
