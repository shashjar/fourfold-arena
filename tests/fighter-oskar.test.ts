// Oskar Brandvold: every slot does what its text says, inside the rules every kit obeys.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/kit';
import { DT, face, lookAt, makeRig, type Button, type Rig } from './helpers/harness';
import { CHASM, LAVA, POOL, WALL_Z } from './helpers/world';
import {
  allConstructs, allProjectiles, allZones, defineFighter, fighterDef, HitFlag, ICON_IDS, SLOTS, Status, TUNING,
  type AbilityDef, type SimFighter, type Slot,
} from '../src/sim';
import { MoveMode } from '../src/sim/physics';
import { v3 } from '../src/core/math';
import { OSKAR } from '../src/sim/fighters/oskar';

const POSES = [
  'jabL', 'jabR', 'hook', 'uppercut', 'kick', 'palmL', 'palmR', 'pushBoth', 'whipL', 'whipR', 'sweep', 'overhead', 'slam',
  'stomp', 'raise', 'pull', 'throwR', 'lob', 'point', 'clap', 'spin', 'channel', 'dash', 'cast', 'drink',
];
const ABILITY_SLOTS = SLOTS.filter((s) => s !== 'guard') as Exclude<Slot, 'guard'>[];

/** Oskar at the origin looking down −Z at a practice post `dist` metres away. */
function duel(dist: number, pinned = true): { rig: Rig; oskar: SimFighter; dummy: SimFighter } {
  const rig = makeRig();
  const oskar = rig.add('oskar', { pos: v3(0, 0, 0) });
  const dummy = rig.add('dummy', { pos: v3(0, 0, -dist), yaw: Math.PI });
  if (pinned) dummy.mods.knockTaken = 0;
  return { rig, oskar, dummy };
}

function mash(rig: Rig, f: SimFighter, seconds: number): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) { f.intent.strike = i % 2 === 0; rig.step(); }
  f.intent.strike = false;
}

/** Seconds out of the next `seconds` that `f` spends with `status`. */
function timeWith(rig: Rig, f: SimFighter, status: Status, seconds: number): number {
  let t = 0;
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) { rig.step(); if (rig.sim.hasStatus(f, status)) t += DT; }
  return t;
}

const cooldownLeft = (rig: Rig, f: SimFighter, slot: Slot): number => (f.slots[slot].readyAt > 0 ? f.slots[slot].readyAt - rig.sim.time : 0);
const cues = (rig: Rig, name: string) => rig.seen.cue.filter((c) => c.name === name);
const hitsOn = (rig: Rig, f: SimFighter) => rig.seen.hit.filter((h) => h.victim === f.id);
const spawned = (rig: Rig, arch: string) => rig.seen.entitySpawn.filter((e) => e.arch === arch);

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => { errors = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => {
  // the simulation reports a throwing kit hook through console.error: none may ever fire
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
});

describe('Oskar: definition', () => {
  it('is registered once, with his archetypes', () => {
    expect(fighterDef('oskar')).toBe(OSKAR);
    expect(() => defineFighter(OSKAR)).toThrow(/Duplicate/);
    expect(allProjectiles().map((p) => p.arch).filter((a) => a.startsWith('oskar.')).sort())
      .toEqual(['oskar.blockDrop', 'oskar.chips']);
    expect(allZones().map((z) => z.arch).filter((a) => a.startsWith('oskar.')).sort())
      .toEqual(['oskar.deepWinter', 'oskar.rink', 'oskar.rinkStride', 'oskar.skateIce']);
    expect(allConstructs().map((c) => c.arch).filter((a) => a.startsWith('oskar.'))).toEqual(['oskar.coldStorage']);
    expect(OSKAR).toMatchObject({
      name: 'Oskar Brandvold', title: 'the Icecutter', school: 'Tidecaller · ice', faction: 'Ashen Court', element: 'ice',
      maxHp: 200, difficulty: 2, colors: [0xbfe9f5, 0x3a4e63, 0xf2f2f2], quote: "You're not an enemy. You're inventory.",
    });
    expect(OSKAR.hidden).toBeFalsy();
    expect(OSKAR.bio.split('. ').length).toBe(2);
  });

  it('gives every ability a name, a sentence, an icon, poses and bot hints', () => {
    for (const slot of ABILITY_SLOTS) {
      const ab: AbilityDef = OSKAR.abilities[slot];
      expect(ab.slot, slot).toBe(slot);
      expect(ab.id, slot).toMatch(/^oskar\.[a-z][A-Za-z]+$/);
      expect(ab.name.length, slot).toBeGreaterThan(2);
      expect(ab.text.length, slot).toBeGreaterThan(30);
      expect(ab.text.trim().endsWith('.'), slot).toBe(true);
      expect(ICON_IDS, slot).toContain(ab.icon);
      expect(ab.icon, slot).not.toBe('null');
      for (const st of ab.steps) expect(POSES, slot).toContain(st.pose);
      expect(ab.ai, slot).toBeDefined();
      expect(ab.ai!.range[0], slot).toBeLessThanOrEqual(ab.ai!.range[1]);
    }
    for (const part of [OSKAR.guard, OSKAR.passive]) {
      expect(part.name.length).toBeGreaterThan(2);
      expect(part.text.length).toBeGreaterThan(20);
    }
    expect(ICON_IDS).toContain(OSKAR.guard.icon);
    expect(new Set(ABILITY_SLOTS.map((s) => OSKAR.abilities[s].id)).size).toBe(7);
  });

  it('obeys the timing rules every kit obeys', () => {
    const a = OSKAR.abilities;
    expect(a.strike.steps.length).toBeGreaterThanOrEqual(2);
    expect(a.strike.steps.length).toBeLessThanOrEqual(4);
    for (const st of a.strike.steps) {
      expect(st.windup).toBeGreaterThanOrEqual(0.08);
      expect(st.windup).toBeLessThanOrEqual(0.2);
    }
    expect(a.heavy.hold).toBeDefined();
    expect(a.heavy.steps[0].windup).toBeGreaterThanOrEqual(0.5); // it can pass 50 damage
    for (const slot of ['signature', 'tech1', 'tech2'] as const) expect(a[slot].steps[0].windup, slot).toBeGreaterThanOrEqual(0.28);
    expect(a.ultimate.steps[0].windup).toBeGreaterThanOrEqual(0.5);
    expect([a.signature.cooldown, a.tech1.cooldown, a.tech2.cooldown, a.mobility.cooldown]).toEqual([8, 12, 12, 8]);
    for (const p of allProjectiles().filter((d) => d.arch.startsWith('oskar.'))) {
      const speeds = typeof p.speed === 'number' ? [p.speed] : p.speed;
      for (const s of speeds) {
        expect(s, p.arch).toBeGreaterThanOrEqual(14);
        expect(s, p.arch).toBeLessThanOrEqual(55);
      }
    }
  });
});

describe('Oskar: Chips and Clean Break', () => {
  it('throws shards at 40 m/s: the first Chills, the second Freezes for 1 s, the third breaks the ice for 30% more', () => {
    const { rig, oskar, dummy } = duel(12);
    rig.tap(oskar, 'strike');
    rig.run(0.5);
    const shard = spawned(rig, 'oskar.chips')[0];
    expect(shard.kind).toBe('proj');
    if (shard.kind === 'proj') expect(Math.hypot(shard.vel.x, shard.vel.y, shard.vel.z)).toBeCloseTo(40, 3);
    expect(hitsOn(rig, dummy).map((h) => h.damage)).toEqual([10]);
    expect(hitsOn(rig, dummy)[0].element).toBe('ice');
    expect(rig.sim.hasStatus(dummy, Status.Chilled)).toBe(true);
    expect(dummy.statuses[Status.Chilled].until - rig.sim.time).toBeGreaterThan(2);
    expect(dummy.statuses[Status.Chilled].until - rig.sim.time).toBeLessThanOrEqual(3);
    expect(rig.sim.hasStatus(dummy, Status.Frozen)).toBe(false);

    rig.tap(oskar, 'strike');
    rig.run(0.5);
    expect(hitsOn(rig, dummy).map((h) => h.damage)).toEqual([10, 10]);
    expect(rig.sim.hasStatus(dummy, Status.Frozen)).toBe(true); // COLD met Chilled
    expect(dummy.statuses[Status.Frozen].until - rig.sim.time).toBeLessThanOrEqual(1);
    expect(rig.sim.hasStatus(dummy, Status.Chilled)).toBe(false);

    rig.tap(oskar, 'strike');
    rig.run(0.5);
    // the third chip is the big one (14), and Clean Break adds 30% and ends the freeze
    expect(hitsOn(rig, dummy)[2].damage).toBeCloseTo(14 * 1.3, 5);
    expect(rig.sim.hasStatus(dummy, Status.Frozen)).toBe(false);
    const broke = cues(rig, 'oskar.cleanBreak');
    expect(broke.length).toBe(1);
    expect(broke[0].target).toBe(dummy.id);
    expect(spawned(rig, 'oskar.chips').map((p) => (p.kind === 'proj' ? p.charge : -1))).toEqual([0, 0, 1]);
    // 5 Breath a chip, no cooldown
    expect(oskar.breath).toBe(TUNING.breathMax - 3 * TUNING.strikeBreath);
    expect(cooldownLeft(rig, oskar, 'strike')).toBe(0);
  });

  it('reaches 30 m and no further, and a Freeze never lasts past its second', () => {
    const far = duel(34);
    far.rig.tap(far.oskar, 'strike');
    far.rig.run(1.2);
    expect(far.rig.seen.hit.length).toBe(0);

    const { rig, oskar, dummy } = duel(28);
    rig.tap(oskar, 'strike');
    rig.run(0.5);
    rig.tap(oskar, 'strike');
    rig.run(0.9); // 0.7 s of flight at this range
    expect(hitsOn(rig, dummy).length).toBe(2);
    expect(rig.sim.hasStatus(dummy, Status.Frozen)).toBe(true);
    // left alone, the ice lets go by itself
    const frozen = timeWith(rig, dummy, Status.Frozen, 2);
    expect(frozen).toBeGreaterThan(0.3);
    expect(frozen).toBeLessThanOrEqual(1);
    expect(dummy.hp).toBe(280);
  });

  it('sustains 30 to 38 damage a second', () => {
    const { rig, oskar, dummy } = duel(12);
    dummy.maxHp = 100000; dummy.hp = 100000;
    mash(rig, oskar, 6);
    rig.run(0.4);
    const dps = (100000 - dummy.hp) / 6;
    expect(dps).toBeGreaterThanOrEqual(30);
    expect(dps).toBeLessThanOrEqual(38);
  });

  it('Clean Break: 30% more to a Frozen target and the freeze ends; other hits are plain', () => {
    const { rig, oskar, dummy } = duel(10);
    rig.sim.addStatus(dummy, dummy, Status.Frozen, 1.4);
    expect(rig.sim.hasStatus(dummy, Status.Frozen)).toBe(true);
    rig.tap(oskar, 'strike');
    rig.run(0.4);
    expect(hitsOn(rig, dummy)[0].damage).toBeCloseTo(13, 5);
    expect(rig.sim.hasStatus(dummy, Status.Frozen)).toBe(false);
    expect(cues(rig, 'oskar.cleanBreak').length).toBe(1);
    // the same chip against a target that is merely standing there
    const plain = duel(10);
    plain.rig.tap(plain.oskar, 'strike');
    plain.rig.run(0.4);
    expect(hitsOn(plain.rig, plain.dummy)[0].damage).toBe(10);
    expect(cues(plain.rig, 'oskar.cleanBreak').length).toBe(0);
  });
});

describe('Oskar: Block Drop', () => {
  it('charges from 30 to 60, costs 25 Breath, bursts over 3 m, Chills and knocks away', () => {
    const quick = duel(12, false);
    lookAt(quick.oskar, v3(0, 1, -12));
    quick.rig.hold(quick.oskar, 'strike', 0.52);
    quick.rig.run(1.5);
    const q = hitsOn(quick.rig, quick.dummy);
    expect(q.length).toBe(1);
    expect(q[0].damage).toBeGreaterThanOrEqual(30);
    expect(q[0].damage).toBeLessThan(34);

    const { rig, oskar, dummy } = duel(12, false);
    const beside = rig.add('dummy', { pos: v3(2.4, 0, -12), yaw: Math.PI });
    const clear = rig.add('dummy', { pos: v3(6, 0, -12), yaw: Math.PI });
    lookAt(oskar, v3(0, 1, -12));
    rig.hold(oskar, 'strike', 1.5);
    rig.step(2);
    expect(oskar.breath).toBe(TUNING.breathMax - TUNING.heavyBreath);
    rig.run(2.5);
    const h = hitsOn(rig, dummy);
    expect(h.length).toBe(1);
    expect(h[0].damage).toBeCloseTo(60, 5); // a full heavy sits inside 40–70
    expect(h[0].weight).toBe('heavy');
    expect(rig.seen.hitSent[0].spec.guardBreak).toBe(true);
    // the burst reaches the one standing beside, weaker with distance, and not the one 6 m off
    const splash = hitsOn(rig, beside);
    expect(splash.length).toBe(1);
    expect(splash[0].damage).toBeGreaterThan(25);
    expect(splash[0].damage).toBeLessThan(55);
    expect(hitsOn(rig, clear).length).toBe(0);
    for (const d of [dummy, beside]) {
      const chill = rig.seen.status.filter((s) => s.f === d && s.status === Status.Chilled && s.on);
      expect(chill.length).toBe(1);
    }
    // knocked away from him, and the bystander away from the burst
    expect(dummy.body.pos.z).toBeLessThan(-14);
    expect(beside.body.pos.x).toBeGreaterThan(2.8);
  });

  it('is lobbed in an arc to the place he looks at, and a ring shows where and when it lands', () => {
    const { rig, oskar, dummy } = duel(18);
    lookAt(oskar, v3(0, 1, -18));
    rig.press(oskar, 'strike');
    rig.run(0.3);
    const grow = cues(rig, 'oskar.blockDropCharge');
    expect(grow.length).toBe(1);
    expect(grow[0].target).toBe(oskar.id);
    rig.run(1.2);
    rig.release(oskar, 'strike');
    rig.step(2);
    const block = spawned(rig, 'oskar.blockDrop')[0];
    expect(block.kind).toBe('proj');
    let top = 0;
    if (block.kind === 'proj') {
      // thrown at 24 m/s, upward (gravity has had two ticks at it)
      expect(Math.hypot(block.vel.x, block.vel.y, block.vel.z)).toBeGreaterThan(22.5);
      expect(Math.hypot(block.vel.x, block.vel.y, block.vel.z)).toBeLessThanOrEqual(24.01);
      expect(block.vel.y).toBeGreaterThan(5);
      expect(block.def.gravity).toBeGreaterThan(0);
      top = block.pos.y;
    }
    const ring = cues(rig, 'telegraph.circle');
    expect(ring.length).toBe(1);
    expect(ring[0].scale).toBe(3);
    expect(ring[0].pos.y).toBeCloseTo(0, 1);
    expect(Math.hypot(ring[0].pos.x, ring[0].pos.z + 18)).toBeLessThan(1);
    const t0 = rig.sim.time;
    let landed = -1;
    for (let i = 0; i < 120 && landed < 0; i++) {
      rig.step();
      if (block.alive) top = Math.max(top, block.pos.y);
      if (hitsOn(rig, dummy).length) landed = rig.sim.time - t0;
    }
    expect(top).toBeGreaterThan(3); // an arc, well over head height
    expect(landed).toBeGreaterThan(0.6);
    expect(Math.abs(landed - ring[0].dur)).toBeLessThan(0.12);
    expect(hitsOn(rig, dummy)[0].damage).toBeCloseTo(60, 5);

    // looking at nothing: it comes down about 20 m away, on the mark
    const open = makeRig();
    const o = open.add('oskar', { pos: v3(0, 0, 0) });
    face(o, 0, 0.5);
    open.hold(o, 'strike', 0.6);
    open.run(2);
    const end = open.seen.entityRemove.find((r) => r.e.arch === 'oskar.blockDrop')!;
    const mark = cues(open, 'telegraph.circle')[0];
    expect(Math.hypot(end.e.pos.x, end.e.pos.z)).toBeGreaterThan(12);
    expect(Math.hypot(end.e.pos.x, end.e.pos.z)).toBeLessThan(20.6);
    expect(Math.hypot(end.e.pos.x - mark.pos.x, end.e.pos.z - mark.pos.z)).toBeLessThan(1);
    expect(o.hp).toBe(200);
  });
});

describe('Oskar: Flash Freeze', () => {
  it('breathes an 8 m cone for 15 that Chills, with a tell, on an 8 s cooldown', () => {
    const { rig, oskar, dummy } = duel(6, false);
    const behind = rig.add('dummy', { pos: v3(0, 0, 5) });
    const beyond = rig.add('dummy', { pos: v3(0, 0, -10.5), yaw: Math.PI });
    const wide = rig.add('dummy', { pos: v3(6, 0, -3), yaw: Math.PI });
    rig.tap(oskar, 'signature');
    const tell = cues(rig, 'telegraph.cone');
    expect(tell.length).toBe(1);
    expect(tell[0].scale).toBe(8);
    expect(tell[0].dur).toBeCloseTo(0.3, 5);
    rig.run(0.25);
    expect(rig.seen.hit.length).toBe(0); // still winding up
    rig.run(0.25);
    expect(cooldownLeft(rig, oskar, 'signature')).toBeGreaterThan(7.5);
    expect(cooldownLeft(rig, oskar, 'signature')).toBeLessThanOrEqual(8);
    expect(oskar.breath).toBe(TUNING.breathMax);
    expect(hitsOn(rig, dummy).map((h) => h.damage)).toEqual([15]);
    expect(rig.sim.hasStatus(dummy, Status.Chilled)).toBe(true);
    expect(rig.sim.hasStatus(dummy, Status.Frozen)).toBe(false);
    for (const d of [behind, beyond, wide]) expect(hitsOn(rig, d).length).toBe(0);
    expect(cues(rig, 'oskar.flashFreeze').length).toBe(1);
    rig.run(0.5);
    expect(dummy.body.pos.z).toBeLessThan(-6); // nudged away
    rig.tap(oskar, 'signature');
    expect(rig.seen.denied.some((d) => d.slot === 'signature' && d.why === 'cooldown')).toBe(true);
  });

  it('Freezes Soaked targets for 1.2 s and Chilled ones for 1 s', () => {
    const wet = duel(5);
    wet.rig.sim.addStatus(wet.dummy, wet.dummy, Status.Soaked, 6);
    wet.rig.tap(wet.oskar, 'signature');
    const soakedFor = timeWith(wet.rig, wet.dummy, Status.Frozen, 3);
    expect(soakedFor).toBeGreaterThan(1.1);
    expect(soakedFor).toBeLessThan(1.3);
    expect(hitsOn(wet.rig, wet.dummy)[0].reaction).toBe('flashfreeze');
    expect(hitsOn(wet.rig, wet.dummy)[0].damage).toBe(15);

    const cold = duel(5);
    cold.rig.sim.addStatus(cold.dummy, cold.dummy, Status.Chilled, 6);
    cold.rig.tap(cold.oskar, 'signature');
    const chilledFor = timeWith(cold.rig, cold.dummy, Status.Frozen, 3);
    expect(chilledFor).toBeGreaterThan(0.9);
    expect(chilledFor).toBeLessThan(1.1);
  });
});

describe('Oskar: Rink', () => {
  it('lays an 8 m sheet for 8 s where enemies slide while he keeps his feet and speeds up', () => {
    const rig = makeRig();
    const oskar = rig.add('oskar', { pos: v3(0, 0, 0), team: 1 });
    const foe = rig.add('test.brawler', { pos: v3(0, 0, -14), yaw: Math.PI, team: 2 });
    const outside = rig.add('test.brawler', { pos: v3(12, 0, -8), team: 2 });
    face(oskar, 0, -0.2);
    rig.tap(oskar, 'tech1');
    rig.run(0.6);
    expect(cooldownLeft(rig, oskar, 'tech1')).toBeGreaterThan(11);
    const sheet = spawned(rig, 'oskar.rink')[0];
    expect(sheet.kind).toBe('zone');
    if (sheet.kind === 'zone') expect(sheet.def.radius).toBe(4);
    expect(sheet.pos.z).toBeLessThan(-6);
    expect(sheet.pos.z).toBeGreaterThan(-9);
    const laid = cues(rig, 'oskar.rink')[0];
    expect(laid.scale).toBe(4);
    expect(laid.dur).toBe(8);

    // the enemy runs onto the ice and lets go of the stick: he keeps going
    foe.intent.move.moveY = 1;
    for (let i = 0; i < 300 && foe.body.pos.z < sheet.pos.z - 1; i++) rig.step();
    expect(foe.body.stats.tractionMul).toBeCloseTo(0.15, 5);
    expect(outside.body.stats.tractionMul).toBe(1);
    foe.intent.move.moveY = 0;
    const from = foe.body.pos.z;
    rig.run(0.6);
    expect(foe.body.pos.z - from).toBeGreaterThan(1.5); // on rock he would stop within half a metre

    // Oskar himself: full grip and 30% more speed
    lookAt(oskar, v3(0, 1.6, -20));
    oskar.intent.move.moveY = 1;
    rig.run(1.2);
    expect(oskar.body.pos.z).toBeLessThan(sheet.pos.z + 4);
    expect(oskar.body.stats.tractionMul).toBe(1);
    expect(oskar.body.stats.speedMul).toBeCloseTo(1.3, 5);
    expect(Math.hypot(oskar.body.vel.x, oskar.body.vel.z)).toBeCloseTo(5.5 * 1.3, 1);
    oskar.intent.move.moveY = 0;

    rig.run(7);
    const gone = rig.seen.entityRemove.filter((r) => r.e.arch.startsWith('oskar.rink'));
    expect(gone.length).toBe(2);
    expect(gone.every((r) => r.reason === 'expire')).toBe(true);
    expect(foe.body.stats.tractionMul).toBe(1);
    expect(oskar.body.stats.speedMul).toBe(1);
  });

  it('sets open water into a floe to stand on', () => {
    const rig = makeRig();
    const oskar = rig.add('oskar', { pos: v3(0, 0, 0) });
    rig.place(oskar, POOL.x - 14, 0);
    face(oskar, -Math.PI / 2, -0.15);
    rig.tap(oskar, 'tech1');
    rig.run(1);
    const floe = spawned(rig, 'chem.ice');
    expect(floe.length).toBe(1);
    expect(floe[0].pos.x).toBeGreaterThan(POOL.x - 10); // out on the water
    const sheet = spawned(rig, 'oskar.rink')[0];
    expect(sheet.pos.y).toBeCloseTo(0, 2); // on the surface, not the bed
    expect(Math.hypot(sheet.pos.x - floe[0].pos.x, sheet.pos.z - floe[0].pos.z)).toBeLessThan(1);
    expect(cues(rig, 'chem.freeze').length).toBe(1);
  });
});

describe('Oskar: Cold Storage', () => {
  it('raises a 6 by 3 m wall of 200 health across his aim that stops shots and falls after 6 s', () => {
    const rig = makeRig();
    const oskar = rig.add('oskar', { pos: v3(0, 0, 0) });
    const foe = rig.add('test.brawler', { pos: v3(0, 0, -20), yaw: Math.PI });
    rig.tap(oskar, 'tech2');
    rig.run(0.25);
    expect(rig.seen.entitySpawn.length).toBe(0); // still winding up
    rig.run(0.6);
    expect(cooldownLeft(rig, oskar, 'tech2')).toBeGreaterThan(11);
    expect(oskar.breath).toBe(TUNING.breathMax);
    const wall = spawned(rig, 'oskar.coldStorage')[0];
    expect(wall.kind).toBe('con');
    if (wall.kind !== 'con') return;
    expect(wall.def.size).toEqual([6, 3, 0.8]);
    expect(wall.def.shape).toBe('wall');
    expect(wall.hp).toBe(200);
    expect(wall.pos.z).toBeCloseTo(-10, 0);
    expect(Math.abs(wall.pos.x)).toBeLessThan(0.6);
    expect(Math.abs(Math.sin(wall.yaw))).toBeLessThan(0.01); // it runs across his aim
    const rose = cues(rig, 'oskar.coldStorage')[0];
    expect(rose.scale).toBe(6);
    expect(rose.dur).toBe(6);

    // a shot from the far side breaks on the wall
    rig.sim.spawnProjectile(foe, 'test.bolt');
    rig.run(1);
    expect(oskar.hp).toBe(200);
    expect(wall.hp).toBeLessThan(200);
    expect(wall.alive).toBe(true);
    rig.run(5);
    expect(wall.alive).toBe(false);
    expect(rig.seen.entityRemove.find((r) => r.e === wall)!.reason).toBe('expire');
    // and with the wall gone the same shot lands
    rig.sim.spawnProjectile(foe, 'test.bolt');
    rig.run(1);
    expect(oskar.hp).toBe(180);
  });

  it('needs no footing, keeps its distance, and gives the cooldown back when nothing can rise', () => {
    const sky = makeRig();
    const s = sky.add('oskar', { pos: v3(0, 0, 0) });
    sky.sim.teleport(s, v3(0, 10, 0), false);
    sky.step(3);
    face(s, 0, -0.6);
    sky.tap(s, 'tech2');
    sky.run(1);
    const high = spawned(sky, 'oskar.coldStorage');
    expect(high.length).toBe(1);
    expect(high[0].pos.y).toBeCloseTo(0, 1); // on the ground below, raised from the air

    // looking at his own feet: it still rises 3 m out, never on top of him
    const near = makeRig();
    const n = near.add('oskar', { pos: v3(0, 0, 0) });
    face(n, 0, -1.3);
    near.tap(n, 'tech2');
    near.run(1.5);
    const close = spawned(near, 'oskar.coldStorage')[0];
    expect(close.pos.z).toBeCloseTo(-3, 0);
    expect(n.body.pos.y).toBeCloseTo(0, 1);
    expect(Math.hypot(n.body.pos.x, n.body.pos.z)).toBeLessThan(0.5);

    // swimming in the middle of the pool and aiming at the water around him: no ground there to raise it from
    const wet = makeRig();
    const w = wet.add('oskar', { pos: v3(0, 0, 0) });
    wet.place(w, POOL.x, 0);
    wet.run(1);
    face(w, 0, -1.3);
    wet.tap(w, 'tech2');
    wet.run(0.6);
    expect(spawned(wet, 'oskar.coldStorage').length).toBe(0);
    expect(cues(wet, 'oskar.coldStorage')[0].scale).toBe(0);
    expect(cooldownLeft(wet, w, 'tech2')).toBeLessThanOrEqual(1);
  });
});

describe('Oskar: Skate', () => {
  it('glides about 10 m, turns with him and leaves ice that only enemies slide on', () => {
    const rig = makeRig();
    const oskar = rig.add('oskar', { pos: v3(0, 0, 0), team: 1 });
    const foe = rig.add('test.brawler', { pos: v3(0.5, 0, -5), team: 2 });
    rig.tap(oskar, 'mobility');
    rig.run(0.15);
    expect(oskar.body.mode).toBe(MoveMode.Surf);
    expect(cooldownLeft(rig, oskar, 'mobility')).toBeGreaterThan(7.5);
    rig.run(2);
    expect(oskar.body.mode).toBe(MoveMode.Normal);
    const moved = -oskar.body.pos.z;
    expect(moved).toBeGreaterThan(9);
    expect(moved).toBeLessThan(11.5);
    // metres per cooldown-second: the standard 1.0–1.3
    expect(moved / OSKAR.abilities.mobility.cooldown).toBeGreaterThanOrEqual(1);
    expect(moved / OSKAR.abilities.mobility.cooldown).toBeLessThanOrEqual(1.4);
    // the ribbon: patches from where he started to where he stepped off
    const ribbon = spawned(rig, 'oskar.skateIce');
    expect(ribbon.length).toBeGreaterThanOrEqual(4);
    expect(ribbon[0].pos.z).toBeCloseTo(0, 1);
    expect(ribbon[ribbon.length - 1].pos.z).toBeLessThan(-8.5);
    for (let i = 1; i < ribbon.length; i++) expect(ribbon[i - 1].pos.z - ribbon[i].pos.z).toBeLessThan(3.6); // no gaps
    expect(foe.body.stats.tractionMul).toBeCloseTo(0.15, 5);
    expect(oskar.body.stats.tractionMul).toBe(1);
    expect(foe.hp).toBe(foe.maxHp);
    rig.run(5);
    expect(rig.seen.entityRemove.filter((r) => r.e.arch === 'oskar.skateIce').length).toBe(ribbon.length);
    expect(foe.body.stats.tractionMul).toBe(1);

    const turn = makeRig();
    const t = turn.add('oskar', { pos: v3(0, 0, 0) });
    turn.tap(t, 'mobility');
    turn.run(0.1);
    face(t, -Math.PI / 2); // look east mid-glide
    turn.run(1.5);
    expect(t.body.pos.x).toBeGreaterThan(5);

    const rooted = makeRig();
    const r = rooted.add('oskar', { pos: v3(0, 0, 0) });
    rooted.sim.addStatus(r, r, Status.Rooted, 1);
    rooted.tap(r, 'mobility');
    rooted.run(0.5);
    expect(Math.hypot(r.body.pos.x, r.body.pos.z)).toBeLessThan(0.1);
    expect(cooldownLeft(rooted, r, 'mobility')).toBe(0);
  });

  it('is safe in the air and against a wall', () => {
    const rig = makeRig();
    const a = rig.add('oskar', { pos: v3(0, 0, 0) });
    rig.sim.teleport(a, v3(0, 20, 0), false);
    rig.step(20);
    const y0 = a.body.pos.y;
    rig.tap(a, 'mobility');
    rig.run(0.3);
    expect(a.body.pos.y).toBeGreaterThan(y0 - 1.5); // the glide carries him level for a moment
    rig.run(3);
    expect(a.alive).toBe(true);
    expect(a.hp).toBe(200);
    expect(a.body.grounded).toBe(true);
    expect(a.body.pos.y).toBeCloseTo(0, 1);
    expect(-a.body.pos.z).toBeGreaterThan(8);

    const wall = makeRig();
    const w = wall.add('oskar', { pos: v3(0, 0, 0) });
    wall.place(w, 0, WALL_Z + 3);
    wall.tap(w, 'mobility');
    wall.run(1.5);
    expect(w.body.pos.z).toBeGreaterThan(WALL_Z + 0.5); // stopped by the wall, not through it
    expect(w.body.pos.z).toBeLessThan(WALL_Z + 3);
    expect(w.hp).toBe(200);
    expect(w.body.mode).toBe(MoveMode.Normal);
  });

  it('will not carry him off a cliff or into lava, and crosses water on floes of his own', () => {
    const cliff = makeRig();
    const c = cliff.add('oskar', { pos: v3(0, 0, 0) });
    cliff.place(c, CHASM.x - 25, 0);
    face(c, -Math.PI / 2);
    cliff.tap(c, 'mobility');
    cliff.run(2);
    expect(c.body.pos.x).toBeGreaterThan(CHASM.x - 24); // he did glide
    expect(c.body.pos.x).toBeLessThan(CHASM.x - 20); // and stopped at the edge
    expect(c.body.pos.y).toBeCloseTo(0, 1);
    expect(cues(cliff, 'oskar.skateBreak').length).toBe(1);

    // standing on the very edge: nothing happens and the cooldown comes back
    const edge = makeRig();
    const e = edge.add('oskar', { pos: v3(0, 0, 0) });
    edge.place(e, CHASM.x - 20.5, 0);
    face(e, -Math.PI / 2);
    edge.tap(e, 'mobility');
    edge.run(1.5);
    expect(e.body.pos.x).toBeLessThan(CHASM.x - 20);
    expect(e.body.pos.y).toBeCloseTo(0, 1);
    expect(cooldownLeft(edge, e, 'mobility')).toBe(0);

    const lava = makeRig();
    const l = lava.add('oskar', { pos: v3(0, 0, 0) });
    lava.place(l, LAVA.x + 14, 0);
    face(l, Math.PI / 2);
    lava.tap(l, 'mobility');
    lava.run(2);
    expect(l.body.pos.x).toBeGreaterThan(LAVA.x + 10);
    expect(l.hp).toBe(200);
    expect(lava.sim.hasStatus(l, Status.Burning)).toBe(false);

    // out over the pool: floes set behind him and he ends standing on one, dry
    const pool = makeRig();
    const p = pool.add('oskar', { pos: v3(0, 0, 0) });
    pool.place(p, POOL.x - 12, 0);
    face(p, -Math.PI / 2);
    pool.tap(p, 'mobility');
    let lowest = 0;
    for (let i = 0; i < 300; i++) { pool.step(); lowest = Math.min(lowest, p.body.pos.y); }
    expect(p.body.pos.x).toBeGreaterThan(POOL.x - 4);
    expect(lowest).toBeGreaterThan(-0.3); // never under
    expect(p.body.swimming).toBe(false);
    expect(p.body.grounded).toBe(true);
    expect(pool.sim.hasStatus(p, Status.Soaked)).toBe(false);
    const floes = spawned(pool, 'chem.ice');
    expect(floes.length).toBeGreaterThanOrEqual(1);
    expect(floes.length).toBeLessThanOrEqual(3);
    expect(floes.some((f) => Math.abs(f.pos.x - p.body.pos.x) <= 3 && Math.abs(f.pos.z - p.body.pos.z) <= 3)).toBe(true);
    expect(p.hp).toBe(200);

    // from a swim the glide lifts him back onto the surface
    const swim = makeRig();
    const s = swim.add('oskar', { pos: v3(0, 0, 0) });
    swim.place(s, POOL.x - 5, 0);
    face(s, -Math.PI / 2);
    swim.run(1);
    expect(s.body.swimming).toBe(true);
    swim.tap(s, 'mobility');
    swim.run(0.3);
    expect(s.body.pos.y).toBeGreaterThan(-0.3);
    expect(s.body.pos.x).toBeGreaterThan(POOL.x - 2.5);
    swim.run(2);
    expect(s.alive).toBe(true);
    expect(s.hp).toBe(200);
  });
});

describe('Oskar: Frost Shell', () => {
  it('takes 60% off frontal hits, pins him in place and Chills whoever strikes it in melee', () => {
    const rig = makeRig();
    const oskar = rig.add('oskar', { pos: v3(0, 0, 0) });
    const foe = rig.add('test.brawler', { pos: v3(0, 0, -2.4), yaw: Math.PI });
    oskar.mods.knockTaken = 0;
    rig.press(oskar, 'guard');
    rig.run(0.4); // past the Turn window: this is the held guard
    expect(oskar.guarding).toBe(true);
    // he cannot walk or jump out of it
    oskar.intent.move.moveY = 1;
    oskar.intent.move.jump = true;
    rig.run(0.5);
    expect(Math.hypot(oskar.body.pos.x, oskar.body.pos.z)).toBeLessThan(0.05);
    expect(oskar.body.pos.y).toBeCloseTo(0, 2);
    oskar.intent.move.jump = false;

    rig.tap(foe, 'strike');
    rig.run(0.3);
    expect(oskar.hp).toBe(196); // a 10-damage jab, 60% off
    const blocked = hitsOn(rig, oskar)[0];
    expect(blocked.flags & HitFlag.Blocked).toBeTruthy();
    expect(blocked.blocked).toBeCloseTo(6, 5);
    expect(rig.sim.hasStatus(foe, Status.Chilled)).toBe(true);
    expect(foe.statuses[Status.Chilled].until - rig.sim.time).toBeGreaterThan(2.5);
    expect(foe.hp).toBe(foe.maxHp); // frost, not a wound
    const bite = cues(rig, 'oskar.frostShell');
    expect(bite.length).toBe(1);
    expect(bite[0].target).toBe(foe.id);

    // a shot is dulled the same way, but its owner is out of the frost's reach
    const range = makeRig();
    const o = range.add('oskar', { pos: v3(0, 0, 0) });
    const shooter = range.add('test.brawler', { pos: v3(0, 0, -10), yaw: Math.PI });
    range.press(o, 'guard');
    range.run(0.4);
    range.sim.spawnProjectile(shooter, 'test.bolt');
    range.run(0.6);
    expect(o.hp).toBe(192);
    expect(range.sim.hasStatus(shooter, Status.Chilled)).toBe(false);
    expect(cues(range, 'oskar.frostShell').length).toBe(0);

    // and the shell has no back
    const back = makeRig();
    const b = back.add('oskar', { pos: v3(0, 0, 0) });
    const sneak = back.add('test.brawler', { pos: v3(0, 0, 10), yaw: 0 });
    back.press(b, 'guard');
    back.run(0.4);
    back.sim.spawnProjectile(sneak, 'test.bolt');
    back.run(0.6);
    expect(b.hp).toBe(180);
  });
});

describe('Oskar: Deep Winter', () => {
  it('needs a full meter and empties it', () => {
    const { rig, oskar } = duel(8);
    oskar.ult = 60;
    rig.tap(oskar, 'ultimate');
    rig.run(1);
    expect(rig.seen.denied.some((d) => d.slot === 'ultimate' && d.why === 'ult')).toBe(true);
    expect(rig.seen.entitySpawn.length).toBe(0);
    oskar.ult = 100;
    rig.tap(oskar, 'ultimate');
    rig.run(0.8);
    expect(oskar.ult).toBeLessThan(1);
    expect(oskar.stats.ultsUsed).toBe(1);
    expect(rig.seen.entitySpawn.map((e) => e.arch)).toEqual(['oskar.deepWinter']);
  });

  it('drops a 16 m blizzard for 8 s that cuts sight to 10 m and Chills every 1.5 s', () => {
    const rig = makeRig();
    const oskar = rig.add('oskar', { pos: v3(0, 0, 0), team: 1 });
    const ally = rig.add('test.brawler', { pos: v3(2, 0, -10), team: 1 });
    const dummy = rig.add('dummy', { pos: v3(0, 0, -8), yaw: Math.PI, team: 2 });
    const rim = rig.add('dummy', { pos: v3(7, 0, -11.5), yaw: Math.PI, team: 2 });
    const outside = rig.add('dummy', { pos: v3(0, 0, -30), yaw: Math.PI, team: 2 });
    oskar.ult = 100;
    rig.tap(oskar, 'ultimate');
    // the tell: a ring where the storm will be, for as long as the wind-up
    const tell = cues(rig, 'telegraph.circle');
    expect(tell.length).toBe(1);
    expect(tell[0].scale).toBe(8);
    expect(tell[0].dur).toBeCloseTo(0.7, 5);
    expect(tell[0].pos.z).toBeCloseTo(-12, 1);
    expect(cues(rig, 'oskar.deepWinter').length).toBe(1);
    rig.run(0.6);
    expect(rig.seen.entitySpawn.length).toBe(0); // still winding up
    rig.run(1);
    const storm = spawned(rig, 'oskar.deepWinter')[0];
    expect(storm.kind).toBe('zone');
    if (storm.kind === 'zone') {
      expect(storm.def.radius).toBe(8);
      expect(storm.def.life).toBe(8);
    }
    expect(storm.pos.z).toBeCloseTo(-12, 1);
    // inside: sight cut to 10 m at once; no damage yet
    for (const d of [dummy, rim]) {
      expect(rig.sim.hasStatus(d, Status.Blinded)).toBe(true);
      expect(d.statuses[Status.Blinded].mag).toBe(10);
    }
    for (const f of [oskar, ally, outside]) expect(rig.sim.hasStatus(f, Status.Blinded)).toBe(false);
    expect(rig.seen.hit.length).toBe(0);

    // the gusts: one every 1.5 s, 8 damage, Chilled; two in a row case the target in ice once
    let frozen = 0, chilled = 0, blind = 0;
    for (let i = 0; i < 60 * 8; i++) {
      rig.step();
      if (rig.sim.hasStatus(dummy, Status.Frozen)) frozen += DT;
      if (rig.sim.hasStatus(dummy, Status.Chilled)) chilled += DT;
      if (rig.sim.hasStatus(dummy, Status.Blinded)) blind += DT;
    }
    for (const d of [dummy, rim]) {
      const gusts = hitsOn(rig, d);
      expect(gusts.length).toBe(5);
      expect(gusts.every((h) => h.damage === 8 && h.weight === 'ult' && h.element === 'ice')).toBe(true);
    }
    expect(300 - dummy.hp).toBe(40); // a storm, not an execution
    expect(hitsOn(rig, outside).length).toBe(0);
    expect(hitsOn(rig, ally).length).toBe(0);
    expect(ally.hp).toBe(ally.maxHp);
    expect(chilled).toBeGreaterThan(3);
    expect(frozen).toBeGreaterThan(0.8);
    expect(frozen).toBeLessThanOrEqual(1.5); // the storm's own gusts do not break the ice, nor pile it up
    expect(blind).toBeGreaterThan(6);
    expect(cues(rig, 'oskar.cleanBreak').length).toBe(0);

    // it blows itself out, and sight comes back
    rig.run(1.5);
    expect(rig.seen.entityRemove.filter((r) => r.e.arch === 'oskar.deepWinter').length).toBe(1);
    expect(rig.sim.hasStatus(dummy, Status.Blinded)).toBe(false);
  });
});

describe('Oskar: the whole kit', () => {
  it('defeats a 200-health target in 4 to 9 s of sensible play', () => {
    const { rig, oskar, dummy } = duel(12, false);
    dummy.maxHp = 200; dummy.hp = 200;
    let t = 0;
    while (t < 12 && rig.seen.ko.length === 0) {
      lookAt(oskar, v3(dummy.body.pos.x, dummy.body.pos.y + 1, dummy.body.pos.z));
      // a full Block Drop to open, then chips
      oskar.intent.strike = t < 1.5 ? true : t < 2 ? false : Math.round(t / DT) % 2 === 0;
      rig.step();
      t += DT;
    }
    expect(rig.seen.ko.length).toBe(1);
    expect(rig.seen.ko[0].victim).toBe(dummy);
    expect(rig.seen.ko[0].killer).toBe(oskar);
    expect(t).toBeGreaterThanOrEqual(4);
    expect(t).toBeLessThanOrEqual(9);
    const used = new Set(hitsOn(rig, dummy).map((h) => h.ability));
    for (const id of ['oskar.blockDrop', 'oskar.chips']) expect(used).toContain(id);
  });

  it('throws nothing with no target, at a cliff edge or in the air', () => {
    const buttons: Button[] = ['strike', 'strike', 'strike', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'];
    const everything = (rig: Rig, f: SimFighter, before?: () => void): void => {
      for (const b of buttons) {
        before?.();
        f.ult = 100;
        rig.tap(f, b);
        rig.run(0.9);
      }
      before?.();
      rig.hold(f, 'strike', 1.5);
      rig.run(1);
      before?.();
      rig.hold(f, 'guard', 0.5);
      rig.run(9); // the storm blows itself out over nobody
    };

    const empty = makeRig();
    const a = empty.add('oskar', { pos: v3(0, 0, 0) });
    everything(empty, a);
    expect(a.alive).toBe(true);
    expect(a.hp).toBe(200);
    expect(empty.seen.hit.length).toBe(0);
    expect(spawned(empty, 'oskar.coldStorage').length).toBe(1);

    const cliff = makeRig();
    const c = cliff.add('oskar', { pos: v3(0, 0, 0) });
    cliff.place(c, CHASM.x - 20.6, 0);
    face(c, -Math.PI / 2);
    everything(cliff, c);
    expect(c.alive).toBe(true);
    expect(c.body.pos.y).toBeGreaterThan(-0.5); // still on the ledge
    expect(c.hp).toBe(200);
    // no wall at the bottom of the chasm: nothing rose and the cooldown came back
    expect(spawned(cliff, 'oskar.coldStorage').length).toBe(0);

    const sky = makeRig();
    const s = sky.add('oskar', { pos: v3(0, 0, 0) });
    everything(sky, s, () => { sky.sim.teleport(s, v3(0, 25, 0), false); sky.step(3); });
    expect(s.alive).toBe(true);
    expect(s.hp).toBe(200);
    expect(s.body.grounded).toBe(true);
  });
});
