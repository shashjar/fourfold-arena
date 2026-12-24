// Ines Varga: every slot does what its text says, inside the rules every kit obeys.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/kit';
import { DT, face, lookAt, makeRig, type Button, type Rig } from './helpers/harness';
import { CHASM, LAVA, POOL, WALL_Z } from './helpers/world';
import {
  allProjectiles, allZones, defineFighter, fighterDef, HitFlag, ICON_IDS, SLOTS, Status, TUNING,
  type AbilityDef, type SimFighter, type Slot,
} from '../src/sim';
import { MoveMode } from '../src/sim/physics';
import { v3 } from '../src/core/math';
import { INES } from '../src/sim/fighters/ines';

const POSES = [
  'jabL', 'jabR', 'hook', 'uppercut', 'kick', 'palmL', 'palmR', 'pushBoth', 'whipL', 'whipR', 'sweep', 'overhead', 'slam',
  'stomp', 'raise', 'pull', 'throwR', 'lob', 'point', 'clap', 'spin', 'channel', 'dash', 'cast', 'drink',
];
const ABILITY_SLOTS = SLOTS.filter((s) => s !== 'guard') as Exclude<Slot, 'guard'>[];

/** Ines at the origin looking down −Z at a practice post `dist` metres away. */
function duel(dist: number, pinned = true): { rig: Rig; ines: SimFighter; dummy: SimFighter } {
  const rig = makeRig();
  const ines = rig.add('ines', { pos: v3(0, 0, 0) });
  const dummy = rig.add('dummy', { pos: v3(0, 0, -dist), yaw: Math.PI });
  if (pinned) dummy.mods.knockTaken = 0;
  return { rig, ines, dummy };
}

function mash(rig: Rig, f: SimFighter, seconds: number): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) { f.intent.strike = i % 2 === 0; rig.step(); }
  f.intent.strike = false;
}

const cooldownLeft = (rig: Rig, f: SimFighter, slot: Slot): number => (f.slots[slot].readyAt > 0 ? f.slots[slot].readyAt - rig.sim.time : 0);
const cues = (rig: Rig, name: string) => rig.seen.cue.filter((c) => c.name === name);
const hitsOn = (rig: Rig, f: SimFighter) => rig.seen.hit.filter((h) => h.victim === f.id);
const flat = (a: SimFighter, b: SimFighter): number => Math.hypot(a.body.pos.x - b.body.pos.x, a.body.pos.z - b.body.pos.z);

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => { errors = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => {
  // the simulation reports a throwing kit hook through console.error: none may ever fire
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
});

describe('Ines: definition', () => {
  it('is registered once, with her archetypes', () => {
    expect(fighterDef('ines')).toBe(INES);
    expect(() => defineFighter(INES)).toThrow(/Duplicate/);
    expect(allProjectiles().map((p) => p.arch).filter((a) => a.startsWith('ines.')).sort())
      .toEqual(['ines.bowWave', 'ines.sluice', 'ines.towLine']);
    expect(allZones().map((z) => z.arch).filter((a) => a.startsWith('ines.')).sort())
      .toEqual(['ines.bailOut', 'ines.springTide', 'ines.springTideCrest']);
    expect(INES).toMatchObject({
      name: 'Ines Varga', title: 'the Ferrywoman', school: 'Tidecaller', faction: 'Concord', element: 'water',
      maxHp: 200, difficulty: 1, colors: [0x1f8a8a, 0xe0b43a, 0x1b2a49], quote: 'Everyone crosses eventually. Sit down.',
    });
    expect(INES.hidden).toBeFalsy();
    expect(INES.bio.split('. ').length).toBe(2);
  });

  it('gives every ability a name, a sentence, an icon, poses and bot hints', () => {
    for (const slot of ABILITY_SLOTS) {
      const ab: AbilityDef = INES.abilities[slot];
      expect(ab.slot, slot).toBe(slot);
      expect(ab.id, slot).toMatch(/^ines\.[a-z][A-Za-z]+$/);
      expect(ab.name.length, slot).toBeGreaterThan(2);
      expect(ab.text.length, slot).toBeGreaterThan(30);
      expect(ab.text.trim().endsWith('.'), slot).toBe(true);
      expect(ICON_IDS, slot).toContain(ab.icon);
      expect(ab.icon, slot).not.toBe('null');
      for (const st of ab.steps) expect(POSES, slot).toContain(st.pose);
      expect(ab.ai, slot).toBeDefined();
      expect(ab.ai!.range[0], slot).toBeLessThanOrEqual(ab.ai!.range[1]);
    }
    for (const part of [INES.guard, INES.passive]) {
      expect(part.name.length).toBeGreaterThan(2);
      expect(part.text.length).toBeGreaterThan(20);
    }
    expect(ICON_IDS).toContain(INES.guard.icon);
    expect(new Set(ABILITY_SLOTS.map((s) => INES.abilities[s].id)).size).toBe(7);
  });

  it('obeys the timing rules every kit obeys', () => {
    const a = INES.abilities;
    expect(a.strike.steps.length).toBeGreaterThanOrEqual(2);
    expect(a.strike.steps.length).toBeLessThanOrEqual(4);
    for (const st of a.strike.steps) {
      expect(st.windup).toBeGreaterThanOrEqual(0.08);
      expect(st.windup).toBeLessThanOrEqual(0.2);
    }
    expect(a.heavy.hold).toBeDefined();
    expect(a.heavy.steps[0].windup).toBeGreaterThanOrEqual(0.3);
    for (const slot of ['signature', 'tech1', 'tech2'] as const) expect(a[slot].steps[0].windup, slot).toBeGreaterThanOrEqual(0.28);
    expect(a.ultimate.steps[0].windup).toBeGreaterThanOrEqual(0.5);
    expect([a.signature.cooldown, a.tech1.cooldown, a.tech2.cooldown, a.mobility.cooldown]).toEqual([6, 9, 14, 8]);
    for (const p of allProjectiles().filter((d) => d.arch.startsWith('ines.'))) {
      const speeds = typeof p.speed === 'number' ? [p.speed] : p.speed;
      for (const s of speeds) {
        expect(s, p.arch).toBeGreaterThanOrEqual(14);
        expect(s, p.arch).toBeLessThanOrEqual(55);
      }
    }
  });
});

describe('Ines: Rope Lash and Undertow', () => {
  it('chains 12, 12, 20 at whip range and the third lash Soaks for 4 s', () => {
    const { rig, ines, dummy } = duel(6.5);
    for (let i = 0; i < 3; i++) { rig.tap(ines, 'strike'); rig.run(0.5); }
    expect(hitsOn(rig, dummy).map((h) => h.damage)).toEqual([12, 12, 20]);
    expect(hitsOn(rig, dummy).every((h) => h.element === 'water' && h.weight === 'light')).toBe(true);
    expect(rig.sim.hasStatus(dummy, Status.Soaked)).toBe(true);
    expect(dummy.statuses[Status.Soaked].until - rig.sim.time).toBeGreaterThan(3);
    expect(dummy.statuses[Status.Soaked].until - rig.sim.time).toBeLessThanOrEqual(4);
    // 5 Breath a lash, no cooldown
    expect(ines.breath).toBe(TUNING.breathMax - 3 * TUNING.strikeBreath);
    expect(cooldownLeft(rig, ines, 'strike')).toBe(0);
    // one cue per lash, at the target, carrying the beat
    const lashes = cues(rig, 'ines.ropeLash');
    expect(lashes.map((c) => c.scale)).toEqual([0, 1, 2]);
    expect(lashes.every((c) => c.target === dummy.id)).toBe(true);
    expect(lashes[0].pos.z).toBeCloseTo(-6.5, 1);
  });

  it('reaches about 7 m and no further, and tugs before it shoves', () => {
    const far = duel(9);
    far.rig.tap(far.ines, 'strike');
    far.rig.run(0.5);
    expect(far.rig.seen.hit.length).toBe(0);
    expect(cues(far.rig, 'ines.ropeLash')[0].target).toBe(-1);

    const { rig, ines, dummy } = duel(6, false);
    rig.tap(ines, 'strike');
    rig.run(0.5);
    const tugged = dummy.body.pos.z;
    expect(tugged).toBeGreaterThan(-6); // pulled a little toward her
    rig.tap(ines, 'strike'); rig.run(0.5);
    rig.tap(ines, 'strike'); rig.run(0.6);
    expect(dummy.body.pos.z).toBeLessThan(tugged + 0.4); // the third lash pushes
    expect(flat(ines, dummy)).toBeLessThan(7); // and the chain keeps its target in reach
  });

  it('sustains 30 to 38 damage a second', () => {
    const { rig, ines, dummy } = duel(5);
    dummy.maxHp = 100000; dummy.hp = 100000;
    mash(rig, ines, 6);
    const dps = (100000 - dummy.hp) / 6;
    expect(dps).toBeGreaterThanOrEqual(30);
    expect(dps).toBeLessThanOrEqual(38);
  });

  it('Undertow: 15% more to Soaked targets, and her water puts out fire', () => {
    const { rig, ines, dummy } = duel(5);
    rig.sim.addStatus(dummy, dummy, Status.Soaked, 10);
    rig.tap(ines, 'strike');
    rig.run(0.5);
    expect(hitsOn(rig, dummy)[0].damage).toBeCloseTo(12 * 1.15, 5);

    const fire = duel(5);
    fire.rig.sim.addStatus(fire.dummy, fire.dummy, Status.Burning, 10);
    fire.rig.tap(fire.ines, 'strike');
    fire.rig.run(0.3);
    const lashHit = hitsOn(fire.rig, fire.dummy).find((h) => h.attacker === fire.ines.id)!;
    expect(lashHit.reaction).toBe('scald'); // WET meets Burning
    expect(fire.rig.sim.hasStatus(fire.dummy, Status.Burning)).toBe(false);
  });
});

describe('Ines: Sluice', () => {
  it('charges from 25 to 55, costs 25 Breath and shoves the target away', () => {
    const quick = duel(10, false);
    quick.rig.hold(quick.ines, 'strike', 0.42);
    quick.rig.run(1);
    const q = hitsOn(quick.rig, quick.dummy);
    expect(q.length).toBe(1);
    expect(q[0].damage).toBeGreaterThanOrEqual(25);
    expect(q[0].damage).toBeLessThan(29);

    const { rig, ines, dummy } = duel(10, false);
    rig.hold(ines, 'strike', 1.3);
    rig.step(2);
    expect(ines.breath).toBe(TUNING.breathMax - TUNING.heavyBreath);
    const jet = rig.seen.entitySpawn.find((e) => e.arch === 'ines.sluice')!;
    expect(jet.kind).toBe('proj');
    if (jet.kind === 'proj') expect(Math.hypot(jet.vel.x, jet.vel.y, jet.vel.z)).toBeCloseTo(50, 3);
    rig.run(2.5);
    const h = hitsOn(rig, dummy);
    expect(h.length).toBe(1);
    expect(h[0].damage).toBeCloseTo(55, 5); // a full heavy sits inside 40–70
    expect(h[0].weight).toBe('heavy');
    expect(rig.seen.hitSent[0].spec.guardBreak).toBe(true);
    // pushed straight away from her, about 4 m
    const pushed = -10 - dummy.body.pos.z;
    expect(pushed).toBeGreaterThan(3);
    expect(pushed).toBeLessThan(5.5);
    expect(Math.abs(dummy.body.pos.x)).toBeLessThan(0.3);
  });

  it('pierces everyone in its lane and tells before it lands', () => {
    const { rig, ines, dummy } = duel(8);
    const second = rig.add('dummy', { pos: v3(0, 0, -16), yaw: Math.PI });
    const beyond = rig.add('dummy', { pos: v3(0, 0, -34), yaw: Math.PI });
    rig.press(ines, 'strike');
    rig.run(0.3);
    // the charge is announced as soon as the hold becomes the heavy
    const charge = cues(rig, 'ines.sluiceCharge');
    expect(charge.length).toBe(1);
    expect(charge[0].target).toBe(ines.id);
    rig.run(1);
    rig.release(ines, 'strike');
    rig.step(2);
    const line = cues(rig, 'telegraph.line');
    expect(line.length).toBe(1);
    expect(line[0].scale).toBe(30);
    expect(line[0].dur).toBeCloseTo(0.6, 5);
    expect(Math.hypot(line[0].dir.x, line[0].dir.y, line[0].dir.z)).toBeCloseTo(1, 5);
    expect(line[0].dir.z).toBeLessThan(-0.99);
    rig.run(1.5);
    expect(hitsOn(rig, dummy)[0].damage).toBeCloseTo(55, 5);
    expect(hitsOn(rig, second)[0].damage).toBeCloseTo(55, 5);
    expect(hitsOn(rig, beyond).length).toBe(0); // 30 m of reach
  });
});

describe('Ines: Tow Line', () => {
  it('deals 10 and hauls the catch about 5 m toward her, on a 6 s cooldown', () => {
    const { rig, ines, dummy } = duel(10, false);
    rig.tap(ines, 'signature');
    rig.run(0.35);
    expect(cooldownLeft(rig, ines, 'signature')).toBeGreaterThan(5.5);
    expect(cooldownLeft(rig, ines, 'signature')).toBeLessThanOrEqual(6);
    expect(ines.breath).toBe(TUNING.breathMax);
    const line = rig.seen.entitySpawn.find((e) => e.arch === 'ines.towLine')!;
    if (line.kind === 'proj') expect(Math.hypot(line.vel.x, line.vel.y, line.vel.z)).toBeCloseTo(35, 3);
    let top = 0;
    for (let i = 0; i < 150; i++) { rig.step(); top = Math.max(top, dummy.body.pos.y); }
    expect(300 - dummy.hp).toBeCloseTo(10, 5);
    const hauled = dummy.body.pos.z + 10;
    expect(hauled).toBeGreaterThan(4.3);
    expect(hauled).toBeLessThan(6);
    expect(Math.abs(dummy.body.pos.x)).toBeLessThan(0.3);
    expect(top).toBeGreaterThan(0.2); // heels off the ground
    const taut = cues(rig, 'ines.towLineTaut');
    expect(taut.length).toBe(1);
    expect(taut[0].target).toBe(dummy.id);
    expect(taut[0].dir.z).toBeGreaterThan(0.9); // toward Ines
    expect(taut[0].scale).toBeGreaterThan(9);
    // a second throw is refused until the cooldown is over
    rig.tap(ines, 'signature');
    expect(rig.seen.denied.some((d) => d.slot === 'signature' && d.why === 'cooldown')).toBe(true);
  });

  it('hauls the same distance at any health and never past her', () => {
    const weak = duel(10, false);
    weak.dummy.hp = 40;
    weak.rig.tap(weak.ines, 'signature');
    weak.rig.run(2.5);
    const hauled = weak.dummy.body.pos.z + 10;
    expect(hauled).toBeGreaterThan(4.3);
    expect(hauled).toBeLessThan(6);

    const close = duel(3.5, false);
    close.dummy.hp = 40;
    close.rig.tap(close.ines, 'signature');
    close.rig.run(2.5);
    expect(close.dummy.body.pos.z).toBeLessThan(-1.2); // still in front of her
    expect(close.dummy.body.pos.z).toBeGreaterThanOrEqual(-3.5);

    const far = duel(17);
    far.rig.tap(far.ines, 'signature');
    far.rig.run(1.5);
    expect(far.rig.seen.hit.length).toBe(0); // 14 m of line
  });
});

describe('Ines: Bow Wave', () => {
  it('rolls along the ground for 12 m, dealing 30 and Launching everyone it passes under', () => {
    const { rig, ines, dummy } = duel(6, false);
    const second = rig.add('dummy', { pos: v3(0, 0, -10), yaw: Math.PI });
    const beyond = rig.add('dummy', { pos: v3(0, 0, -15), yaw: Math.PI });
    rig.tap(ines, 'tech1');
    rig.run(0.4);
    expect(cooldownLeft(rig, ines, 'tech1')).toBeGreaterThan(8.5);
    const wave = rig.seen.entitySpawn.find((e) => e.arch === 'ines.bowWave')!;
    expect(wave.kind).toBe('proj');
    if (wave.kind === 'proj') {
      expect(wave.def.hugGround).toBe(true);
      expect(Math.hypot(wave.vel.x, wave.vel.z)).toBeCloseTo(14, 3);
      expect(wave.vel.y).toBe(0);
    }
    let air = 0, top = 0;
    for (let i = 0; i < 180; i++) {
      rig.step();
      if (!dummy.body.grounded) air += DT;
      top = Math.max(top, dummy.body.pos.y);
    }
    expect(hitsOn(rig, dummy).map((h) => h.damage)).toEqual([30]);
    expect(hitsOn(rig, second).map((h) => h.damage)).toEqual([30]);
    expect(hitsOn(rig, beyond).length).toBe(0);
    const launched = rig.seen.status.filter((s) => s.status === Status.Launched && s.on).map((s) => s.f.id);
    expect(launched).toContain(dummy.id);
    expect(launched).toContain(second.id);
    expect(air).toBeGreaterThan(0.45);
    expect(air).toBeLessThan(1); // hard control stays well under 1.5 s
    expect(top).toBeGreaterThan(0.7);
    expect(rig.sim.hasStatus(dummy, Status.Launched)).toBe(false); // it ended on landing
  });
});

describe('Ines: Bail Out', () => {
  it('heals her and nearby allies for 45 over 3 s, and nobody else', () => {
    const rig = makeRig();
    rig.sim.rules.hpRegen = false;
    const ines = rig.add('ines', { pos: v3(0, 0, 0), team: 1 });
    const ally = rig.add('test.brawler', { pos: v3(4, 0, 0), team: 1 });
    const farAlly = rig.add('test.brawler', { pos: v3(12, 0, 0), team: 1 });
    const enemy = rig.add('test.brawler', { pos: v3(-4, 0, 0), team: 2 });
    ines.hp = 100; ally.hp = 40; farAlly.hp = 40; enemy.hp = 40;
    rig.tap(ines, 'tech2');
    rig.run(1.8);
    expect(ines.hp).toBeGreaterThan(115); // over time, not at once
    expect(ines.hp).toBeLessThan(130);
    rig.run(2.2);
    expect(ines.hp).toBeGreaterThan(144);
    expect(ines.hp).toBeLessThan(146);
    expect(ally.hp).toBeGreaterThan(84);
    expect(ally.hp).toBeLessThan(86);
    expect(farAlly.hp).toBe(40);
    expect(enemy.hp).toBe(40);
    // 14 s from the cast: 4 s of this test less the 0.3 s wind-up have gone by
    expect(cooldownLeft(rig, ines, 'tech2')).toBeGreaterThan(10);
    expect(cooldownLeft(rig, ines, 'tech2')).toBeLessThanOrEqual(10.4);
    expect(cues(rig, 'ines.bailOut').length).toBe(1);
  });

  it('douses Burning on her and her allies, and follows her', () => {
    const rig = makeRig();
    const ines = rig.add('ines', { pos: v3(0, 0, 0), team: 1 });
    const ally = rig.add('test.brawler', { pos: v3(3, 0, 0), team: 1 });
    rig.sim.addStatus(ines, ines, Status.Burning, 8);
    rig.sim.addStatus(ally, ally, Status.Burning, 8);
    rig.tap(ines, 'tech2');
    rig.run(0.5);
    expect(rig.sim.hasStatus(ines, Status.Burning)).toBe(false);
    expect(rig.sim.hasStatus(ally, Status.Burning)).toBe(false);
    ines.intent.move.moveY = 1;
    rig.run(1);
    const ring = rig.seen.entitySpawn.find((e) => e.arch === 'ines.bailOut')!;
    expect(ring.pos.z).toBeCloseTo(ines.body.pos.z, 1);
    expect(ines.body.pos.z).toBeLessThan(-3);
  });
});

describe('Ines: Wake', () => {
  it('surfs about 10 m the way she looks, turns with her and lets her attack', () => {
    const { rig, ines, dummy } = duel(40);
    rig.tap(ines, 'mobility');
    rig.run(0.15);
    expect(ines.body.mode).toBe(MoveMode.Surf);
    expect(cooldownLeft(rig, ines, 'mobility')).toBeGreaterThan(7.5);
    rig.tap(ines, 'strike');
    rig.run(0.2);
    expect(ines.body.mode).toBe(MoveMode.Surf);
    expect(cues(rig, 'ines.ropeLash').length).toBe(1); // a lash thrown from the wave
    rig.run(2);
    expect(ines.body.mode).toBe(MoveMode.Normal);
    const moved = -ines.body.pos.z;
    expect(moved).toBeGreaterThan(9);
    expect(moved).toBeLessThan(11.5);
    // metres per cooldown-second: the standard 1.0–1.3
    expect(moved / INES.abilities.mobility.cooldown).toBeGreaterThanOrEqual(1);
    expect(moved / INES.abilities.mobility.cooldown).toBeLessThanOrEqual(1.4);
    expect(dummy.hp).toBe(300);

    const turn = makeRig();
    const t = turn.add('ines', { pos: v3(0, 0, 0) });
    turn.tap(t, 'mobility');
    turn.run(0.1);
    face(t, -Math.PI / 2); // look east mid-ride
    turn.run(1.5);
    expect(t.body.pos.x).toBeGreaterThan(5);

    const rooted = makeRig();
    const r = rooted.add('ines', { pos: v3(0, 0, 0) });
    rooted.sim.addStatus(r, r, Status.Rooted, 1);
    rooted.tap(r, 'mobility');
    rooted.run(0.5);
    expect(Math.hypot(r.body.pos.x, r.body.pos.z)).toBeLessThan(0.1);
    expect(cooldownLeft(rooted, r, 'mobility')).toBe(0);
  });

  it('is safe in the air and against a wall', () => {
    const rig = makeRig();
    const a = rig.add('ines', { pos: v3(0, 0, 0) });
    rig.sim.teleport(a, v3(0, 20, 0), false);
    rig.step(20);
    const y0 = a.body.pos.y;
    rig.tap(a, 'mobility');
    rig.run(0.3);
    expect(a.body.pos.y).toBeGreaterThan(y0 - 1.5); // the wave carries her level for a moment
    rig.run(3);
    expect(a.alive).toBe(true);
    expect(a.hp).toBe(200);
    expect(a.body.grounded).toBe(true);
    expect(a.body.pos.y).toBeCloseTo(0, 1);
    expect(-a.body.pos.z).toBeGreaterThan(8);

    const wall = makeRig();
    const w = wall.add('ines', { pos: v3(0, 0, 0) });
    wall.place(w, 0, WALL_Z + 3);
    wall.tap(w, 'mobility');
    wall.run(1.5);
    expect(w.body.pos.z).toBeGreaterThan(WALL_Z + 0.5); // stopped by the wall, not through it
    expect(w.body.pos.z).toBeLessThan(WALL_Z + 3);
    expect(w.hp).toBe(200);
    expect(w.body.mode).toBe(MoveMode.Normal);
  });

  it('will not carry her off a cliff or into lava, and rides across water', () => {
    const cliff = makeRig();
    const c = cliff.add('ines', { pos: v3(0, 0, 0) });
    cliff.place(c, CHASM.x - 25, 0);
    face(c, -Math.PI / 2);
    cliff.tap(c, 'mobility');
    cliff.run(2);
    expect(c.body.pos.x).toBeGreaterThan(CHASM.x - 24); // she did ride
    expect(c.body.pos.x).toBeLessThan(CHASM.x - 20); // and stopped at the edge
    expect(c.body.pos.y).toBeCloseTo(0, 1);
    expect(cues(cliff, 'ines.wakeBreak').length).toBe(1);

    // standing on the very edge: nothing happens and the cooldown comes back
    const edge = makeRig();
    const e = edge.add('ines', { pos: v3(0, 0, 0) });
    edge.place(e, CHASM.x - 20.5, 0);
    face(e, -Math.PI / 2);
    edge.tap(e, 'mobility');
    edge.run(1.5);
    expect(e.body.pos.x).toBeLessThan(CHASM.x - 20);
    expect(e.body.pos.y).toBeCloseTo(0, 1);
    expect(cooldownLeft(edge, e, 'mobility')).toBe(0);

    const lava = makeRig();
    const l = lava.add('ines', { pos: v3(0, 0, 0) });
    lava.place(l, LAVA.x + 14, 0);
    face(l, Math.PI / 2);
    lava.tap(l, 'mobility');
    lava.run(2);
    expect(l.body.pos.x).toBeGreaterThan(LAVA.x + 10);
    expect(l.hp).toBe(200);
    expect(lava.sim.hasStatus(l, Status.Burning)).toBe(false);

    const pool = makeRig();
    const p = pool.add('ines', { pos: v3(0, 0, 0) });
    pool.place(p, POOL.x - 12, 0);
    face(p, -Math.PI / 2);
    pool.tap(p, 'mobility');
    let lowest = 0;
    for (let i = 0; i < 26; i++) { pool.step(); lowest = Math.min(lowest, p.body.pos.y); }
    expect(p.body.mode).toBe(MoveMode.Surf);
    expect(p.body.pos.x).toBeGreaterThan(POOL.x - 9); // out over the pool
    expect(lowest).toBeGreaterThan(-0.05); // on the surface, not in it
    pool.run(2);
    expect(p.body.pos.x).toBeGreaterThan(POOL.x - 3);
    expect(p.alive).toBe(true);
    expect(p.hp).toBe(200);

    // from a swim the wave lifts her back onto the surface
    const swim = makeRig();
    const s = swim.add('ines', { pos: v3(0, 0, 0) });
    swim.place(s, POOL.x - 5, 0);
    face(s, -Math.PI / 2);
    swim.run(1);
    expect(s.body.swimming).toBe(true);
    swim.tap(s, 'mobility');
    swim.run(0.3);
    expect(s.body.pos.y).toBeGreaterThan(-0.05);
    expect(s.body.pos.x).toBeGreaterThan(POOL.x - 2);
  });
});

describe('Ines: Slack Water', () => {
  it('swallows frontal projectiles whole and feeds half to the next Sluice', () => {
    const rig = makeRig();
    const ines = rig.add('ines', { pos: v3(0, 0, 0) });
    const foe = rig.add('test.brawler', { pos: v3(0, 0, -10), yaw: Math.PI });
    foe.mods.knockTaken = 0;
    rig.press(ines, 'guard');
    rig.run(0.4); // past the Turn window: this is the held guard
    expect(ines.guarding).toBe(true);
    rig.sim.spawnProjectile(foe, 'test.bolt');
    rig.run(0.6);
    expect(ines.hp).toBe(200);
    const swallowed = hitsOn(rig, ines)[0];
    expect(swallowed.damage).toBe(0);
    expect(swallowed.flags & HitFlag.Blocked).toBeTruthy();
    expect(swallowed.blocked).toBeCloseTo(20, 5);
    expect(ines.vars.slack).toBeCloseTo(10, 5);
    const gulp = cues(rig, 'ines.slackWater');
    expect(gulp.length).toBe(1);
    expect(gulp[0].scale).toBeCloseTo(10, 5);
    expect(gulp[0].target).toBe(foe.id);
    rig.release(ines, 'guard');
    rig.run(0.2);

    rig.hold(ines, 'strike', 1.3);
    rig.run(1);
    expect(hitsOn(rig, foe)[0].damage).toBeCloseTo(65, 5); // 55 and the 10 she kept
    expect(ines.vars.slack).toBe(0);
    expect(cues(rig, 'ines.sluiceSurge')[0].scale).toBeCloseTo(10, 5);
    // the store is spent: the next jet is plain
    foe.hp = 100;
    rig.run(1);
    rig.hold(ines, 'strike', 1.3);
    rig.run(1);
    expect(hitsOn(rig, foe)[1].damage).toBeCloseTo(55, 5);
  });

  it('keeps at most 20, so even the quickest jet stays under 50', () => {
    const rig = makeRig();
    const ines = rig.add('ines', { pos: v3(0, 0, 0) });
    const foe = rig.add('test.brawler', { pos: v3(0, 0, -10), yaw: Math.PI });
    foe.maxHp = 1000; foe.hp = 1000; foe.mods.knockTaken = 0;
    rig.press(ines, 'guard');
    rig.run(0.4);
    for (let i = 0; i < 4; i++) { rig.sim.spawnProjectile(foe, 'test.bolt'); rig.run(0.45); }
    expect(ines.hp).toBe(200);
    expect(ines.vars.slack).toBe(20);
    expect(cues(rig, 'ines.slackWater').map((c) => c.scale)).toEqual([10, 20, 20, 20]);
    expect(ines.breath).toBeGreaterThan(0);
    rig.release(ines, 'guard');
    rig.run(0.2);
    rig.hold(ines, 'strike', 0.42); // under half a second of wind-up
    rig.run(1);
    const quick = hitsOn(rig, foe)[0].damage;
    expect(quick).toBeGreaterThan(45);
    expect(quick).toBeLessThan(50);
    expect(ines.vars.slack).toBe(0);
  });

  it('only halves blows, and does nothing about a shot in the back', () => {
    const rig = makeRig();
    const ines = rig.add('ines', { pos: v3(0, 0, 0) });
    const foe = rig.add('test.brawler', { pos: v3(0, 0, -2.4), yaw: Math.PI });
    rig.press(ines, 'guard');
    rig.run(0.4);
    rig.tap(foe, 'strike');
    rig.run(0.3);
    expect(ines.hp).toBe(195); // a 10-damage jab, halved
    expect(ines.vars.slack ?? 0).toBe(0);

    const back = makeRig();
    const b = back.add('ines', { pos: v3(0, 0, 0) });
    const sniper = back.add('test.brawler', { pos: v3(0, 0, 10), yaw: 0 });
    back.press(b, 'guard');
    back.run(0.4);
    back.sim.spawnProjectile(sniper, 'test.bolt');
    back.run(0.6);
    expect(b.hp).toBe(180);
    expect(b.vars.slack ?? 0).toBe(0);
  });
});

describe('Ines: Spring Tide', () => {
  it('needs a full meter and empties it', () => {
    const { rig, ines } = duel(8);
    ines.ult = 60;
    rig.tap(ines, 'ultimate');
    rig.run(1);
    expect(rig.seen.denied.some((d) => d.slot === 'ultimate' && d.why === 'ult')).toBe(true);
    expect(rig.seen.entitySpawn.length).toBe(0);
    ines.ult = 100;
    rig.tap(ines, 'ultimate');
    rig.run(0.7);
    expect(ines.ult).toBeLessThan(1);
    expect(ines.stats.ultsUsed).toBe(1);
    expect(rig.seen.entitySpawn.map((e) => e.arch)).toEqual(['ines.springTide']);
  });

  it('floods 14 m for 7 s (Slowed 30%, Soaked), then crashes for 50 and Launches, with a tell each time', () => {
    const rig = makeRig();
    const ines = rig.add('ines', { pos: v3(0, 0, 0), team: 1 });
    const ally = rig.add('test.brawler', { pos: v3(2, 0, -9), team: 1 });
    const dummy = rig.add('dummy', { pos: v3(0, 0, -8), yaw: Math.PI, team: 2 });
    const edge = rig.add('dummy', { pos: v3(6, 0, -10), yaw: Math.PI, team: 2 });
    const outside = rig.add('dummy', { pos: v3(0, 0, -25), yaw: Math.PI, team: 2 });
    ines.ult = 100;
    rig.tap(ines, 'ultimate');
    // the wind-up tell: a ring where the flood will be, for as long as the wind-up
    const first = cues(rig, 'telegraph.circle');
    expect(first.length).toBe(1);
    expect(first[0].scale).toBe(7);
    expect(first[0].dur).toBeCloseTo(0.6, 5);
    expect(first[0].pos.z).toBeCloseTo(-10, 1);
    expect(cues(rig, 'ines.springTide').length).toBe(1);
    rig.run(0.5);
    expect(rig.seen.entitySpawn.length).toBe(0); // still winding up
    rig.run(1.5);
    const flood = rig.seen.entitySpawn.find((e) => e.arch === 'ines.springTide')!;
    expect(flood.pos.z).toBeCloseTo(-10, 1);
    for (const d of [dummy, edge]) {
      expect(rig.sim.hasStatus(d, Status.Soaked)).toBe(true);
      expect(rig.sim.hasStatus(d, Status.Slowed)).toBe(true);
      expect(d.statuses[Status.Slowed].mag).toBeCloseTo(0.3, 5);
    }
    for (const f of [ines, ally, outside]) {
      expect(rig.sim.hasStatus(f, Status.Soaked)).toBe(false);
      expect(rig.sim.hasStatus(f, Status.Slowed)).toBe(false);
    }
    rig.run(4.2); // 6.2 s in: the flood itself does no damage
    expect(dummy.hp).toBe(300);
    expect(rig.seen.hit.length).toBe(0);
    expect(cues(rig, 'telegraph.circle').length).toBe(1);
    rig.run(0.6); // 6.8 s: the water has drawn back and the crash is announced a second ahead
    const second = cues(rig, 'telegraph.circle')[1];
    expect(second.dur).toBe(1);
    expect(second.scale).toBe(7);
    expect(rig.seen.entitySpawn.some((e) => e.arch === 'ines.springTideCrest')).toBe(true);
    expect(dummy.hp).toBe(300);
    let top = 0;
    for (let i = 0; i < 90; i++) { rig.step(); top = Math.max(top, dummy.body.pos.y); }
    // 50, and Undertow's 15% because the flood left them Soaked
    for (const d of [dummy, edge]) {
      const h = hitsOn(rig, d);
      expect(h.length).toBe(1);
      expect(h[0].damage).toBeCloseTo(57.5, 5);
      expect(h[0].weight).toBe('ult');
      expect(h[0].ability).toBe('ines.springTide');
    }
    expect(hitsOn(rig, dummy)[0].damage).toBeLessThan(175); // never a one-shot
    expect(hitsOn(rig, outside).length).toBe(0);
    expect(hitsOn(rig, ally).length).toBe(0);
    expect(top).toBeGreaterThan(1.5);
    expect(rig.seen.status.some((s) => s.f === dummy && s.status === Status.Launched && s.on)).toBe(true);
    expect(cues(rig, 'ines.springTideCrash').length).toBe(1);
    rig.run(2);
    expect(rig.seen.entityRemove.filter((r) => r.e.arch.startsWith('ines.springTide')).length).toBe(2);
    expect(rig.sim.hasStatus(dummy, Status.Launched)).toBe(false);
  });
});

describe('Ines: the whole kit', () => {
  it('defeats a 200-health target in 4 to 9 s of sensible play', () => {
    const { rig, ines, dummy } = duel(6, false);
    dummy.maxHp = 200; dummy.hp = 200;
    let t = 0;
    while (t < 12 && rig.seen.ko.length === 0) {
      lookAt(ines, dummy.body.pos);
      ines.intent.move.moveY = flat(ines, dummy) > 5.5 ? 1 : 0;
      // a full Sluice, a Tow Line to bring them back, a Bow Wave, then lashes
      ines.intent.strike = t < 1.25 ? true : t < 3.1 ? false : Math.round(t / DT) % 2 === 0;
      ines.intent.signature = t >= 1.7 && t < 1.75;
      ines.intent.tech1 = t >= 2.35 && t < 2.4;
      rig.step();
      t += DT;
    }
    expect(rig.seen.ko.length).toBe(1);
    expect(rig.seen.ko[0].victim).toBe(dummy);
    expect(rig.seen.ko[0].killer).toBe(ines);
    expect(t).toBeGreaterThanOrEqual(4);
    expect(t).toBeLessThanOrEqual(9);
    const used = new Set(hitsOn(rig, dummy).map((h) => h.ability));
    for (const id of ['ines.sluice', 'ines.towLine', 'ines.bowWave', 'ines.ropeLash']) expect(used).toContain(id);
  });

  it('throws nothing with no target, at a cliff edge or in the air', () => {
    const buttons: Button[] = ['strike', 'strike', 'strike', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'];
    const everything = (rig: Rig, f: SimFighter, before?: () => void): void => {
      for (const b of buttons) {
        before?.();
        f.ult = 100;
        rig.tap(f, b);
        rig.run(0.8);
      }
      before?.();
      rig.hold(f, 'strike', 1.3);
      rig.run(0.6);
      before?.();
      rig.hold(f, 'guard', 0.5);
      rig.run(9); // the flood runs its course and crashes on nobody
    };

    const empty = makeRig();
    const a = empty.add('ines', { pos: v3(0, 0, 0) });
    everything(empty, a);
    expect(a.alive).toBe(true);
    expect(a.hp).toBe(200);
    expect(empty.seen.hit.length).toBe(0);

    const cliff = makeRig();
    const c = cliff.add('ines', { pos: v3(0, 0, 0) });
    cliff.place(c, CHASM.x - 20.6, 0);
    face(c, -Math.PI / 2);
    everything(cliff, c);
    expect(c.alive).toBe(true);
    expect(c.body.pos.y).toBeGreaterThan(-0.5); // still on the ledge
    expect(c.hp).toBe(200);

    const sky = makeRig();
    const s = sky.add('ines', { pos: v3(0, 0, 0) });
    everything(sky, s, () => { sky.sim.teleport(s, v3(0, 25, 0), false); sky.step(3); });
    expect(s.alive).toBe(true);
    expect(s.hp).toBe(200);
    expect(s.body.grounded).toBe(true);
    // the wave still found the ground below her
    const wave = sky.seen.entitySpawn.find((e) => e.arch === 'ines.bowWave')!;
    expect(wave.pos.y).toBeLessThan(1.5);
  });
});
