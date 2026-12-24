// Projectiles, zones and constructs.

import { describe, expect, it } from 'vitest';
import { v3 } from '../src/core/math';
import { HitFlag, hitSpec, Status, TUNING } from '../src/sim';
import { PART_STRIDE, type SimConstruct } from '../src/sim/constructs';
import { DT, face, makeRig, type Rig } from './helpers/harness';
import { kitLog } from './helpers/kit';
import { POOL } from './helpers/world';

function range(n = 10) {
  const r = makeRig();
  const a = r.add('test.brawler', { pos: v3(0, 0, 0), yaw: 0 });
  const b = r.add('dummy', { pos: v3(0, 0, -n), yaw: Math.PI });
  return { r, a, b };
}

const speedOf = (v: { x: number; y: number; z: number }): number => Math.hypot(v.x, v.y, v.z);
const removed = (r: Rig, id: number) => r.seen.entityRemove.find((e) => e.e.id === id);

// ---------------------------------------------------------------------------
describe('projectiles', () => {
  it('leave the muzzle along the aim at their speed and hit the first enemy in the way', () => {
    const { r, a, b } = range(10);
    const m = r.sim.muzzle(a, 0);
    const p = r.sim.spawnProjectile(a, 'test.pebble');
    expect(p.pos).toEqual(m);
    expect(speedOf(p.vel)).toBeCloseTo(20, 6);
    expect(p.local).toBe(true);
    expect(r.sim.entities.get(p.id)).toBe(p);
    expect(r.seen.entitySpawn).toEqual([p]);
    const sp = r.net.ofType('sp')[0];
    expect(sp).toMatchObject({ id: p.id, a: 'test.pebble', o: a.id, c: 0, dm: 1, tg: -1, tn: 0 });
    expect(sp.tm).toBeCloseTo(r.sim.time, 9);
    r.step(6);
    expect(p.travelled).toBeCloseTo(2, 6);
    expect(m.z - p.pos.z).toBeCloseTo(2 * Math.abs(p.vel.z) / 20, 6);
    // contact when the surfaces touch: 0.4 (body) + 0.2 (pebble) short of the victim's axis
    const flight = (Math.abs(-10 - m.z) - 0.6) / 20;
    r.run(flight - 6 * DT - 0.04);
    expect(b.hp).toBe(300);
    r.run(0.1);
    expect(b.hp).toBe(290);
    expect(p.alive).toBe(false);
    expect(removed(r, p.id)!.reason).toBe('hit');
    expect(r.net.ofType('rm')[0]).toMatchObject({ id: p.id, r: 'hit' });
    expect(r.sim.entities.has(p.id)).toBe(false);
    const res = r.seen.hit.at(-1)!;
    expect(res.entity).toBe(p.id);
    expect(res.ability).toBe('test.pebble');
  });

  it('converge on the crosshair when thrown from the side', () => {
    const { r, a } = range(30);
    const p = r.sim.spawnProjectile(a, 'test.pebble', { origin: r.sim.muzzle(a, 1) });
    expect(p.vel.x).toBeLessThan(0); // from the right hand, angled back to the centre line
    r.run(1.2);
    expect(Math.abs(p.pos.x)).toBeLessThan(0.15);
  });

  it('fall under gravity along the parabola and end on the ground', () => {
    const { r, a, b } = range(60);
    const m = r.sim.muzzle(a, 0);
    const p = r.sim.spawnProjectile(a, 'test.lob', { dir: v3(0, 0, -1) });
    r.run(0.25);
    expect(p.pos.y).toBeCloseTo(m.y - 0.5 * 20 * 0.25 * 0.25, 0);
    expect(m.z - p.pos.z).toBeCloseTo(12 * 0.25, 3);
    r.run(1);
    expect(p.alive).toBe(false);
    const end = removed(r, p.id)!;
    expect(end.reason).toBe('world');
    expect(end.pos.y).toBeCloseTo(0, 1);
    const fall = Math.sqrt((2 * (m.y - 0.2)) / 20);
    expect(m.z - end.pos.z).toBeCloseTo(12 * fall, 0);
    expect(end.normal!.y).toBeCloseTo(1, 3);
    expect(b.hp).toBe(300);
  });

  it('expire at the end of their life or range', () => {
    const { r, a } = range(80);
    face(a, Math.PI); // away from the dummy, over open ground
    const slow = r.sim.spawnProjectile(a, 'test.slow');
    const ranged = r.sim.spawnProjectile(a, 'test.ranged');
    r.run(0.45);
    expect(ranged.alive).toBe(true);
    r.run(0.1);
    expect(ranged.alive).toBe(false);
    expect(removed(r, ranged.id)!.reason).toBe('expire');
    expect(ranged.travelled).toBeCloseTo(10, 6);
    r.run(5.4);
    expect(slow.alive).toBe(true);
    r.run(0.1);
    expect(slow.alive).toBe(false);
    expect(removed(r, slow.id)!.reason).toBe('expire');
    expect(slow.travelled).toBeCloseTo(36, 0);
  });

  it('stop at walls', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { pos: v3(0, 0, -30) });
    const behind = r.add('dummy', { pos: v3(0, 0, -44) });
    const p = r.sim.spawnProjectile(a, 'test.pebble');
    r.run(1);
    expect(p.alive).toBe(false);
    const end = removed(r, p.id)!;
    expect(end.reason).toBe('world');
    expect(end.pos.z).toBeCloseTo(-39.5, 1);
    expect(end.normal!.z).toBeCloseTo(1, 3);
    expect(behind.hp).toBe(300);
  });

  it('pierce: passes through that many fighters and stops in the next', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    const row = [-5, -8, -11, -14].map((z) => r.add('dummy', { pos: v3(0, 0, z) }));
    const p = r.sim.spawnProjectile(a, 'test.pierce');
    r.run(0.6);
    expect(row.map((f) => f.hp)).toEqual([292, 292, 292, 300]);
    expect(p.alive).toBe(false);
    expect(p.hitIds).toEqual([row[0].id, row[1].id, row[2].id]);
    expect(removed(r, p.id)!.reason).toBe('hit');
  });

  it('never hits the same fighter twice, its owner or (without friendly fire) allies', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { team: 1 });
    const ally = r.add('dummy', { team: 1, pos: v3(0, 0, -5) });
    const foe = r.add('dummy', { team: 2, pos: v3(0, 0, -9) });
    r.sim.spawnProjectile(a, 'test.pebble');
    r.run(0.6);
    expect(ally.hp).toBe(300);
    expect(foe.hp).toBe(290);
    r.sim.rules.friendlyFire = true;
    r.sim.spawnProjectile(a, 'test.pebble');
    r.run(0.6);
    expect(ally.hp).toBe(290);
    expect(foe.hp).toBe(290);
  });

  it('bounce: reflects off the world, losing speed, then ends', () => {
    const { r, a } = range(80);
    face(a, Math.PI, -0.6); // down at the open ground behind
    const p = r.sim.spawnProjectile(a, 'test.bounce');
    let last = p.vel.y;
    let flips = 0;
    for (let i = 0; i < 400 && p.alive; i++) {
      r.step();
      if (last < 0 && p.vel.y > 0) flips++;
      last = p.vel.y;
    }
    expect(r.seen.projectileBounce.length).toBe(2);
    expect(flips).toBe(2);
    expect(r.seen.projectileBounce[0].normal.y).toBeCloseTo(1, 3);
    expect(r.seen.projectileBounce[0].pos.y).toBeCloseTo(0.27, 1);
    expect(r.seen.projectileBounce[1].pos.z).toBeGreaterThan(r.seen.projectileBounce[0].pos.z + 1);
    expect(removed(r, p.id)!.reason).toBe('world');
  });

  it('explode: the struck fighter takes the hit, everyone else in the radius the blast with falloff', () => {
    const { r, a, b } = range(10);
    const near = r.add('dummy', { pos: v3(2, 0, -10) });
    const edge = r.add('dummy', { pos: v3(-3.6, 0, -10) });
    const out = r.add('dummy', { pos: v3(0, 0, -16) });
    r.sim.spawnProjectile(a, 'test.bomb');
    r.run(1);
    expect(b.hp).toBe(270); // the direct hit, once
    expect(near.hp).toBeLessThan(290);
    expect(near.hp).toBeGreaterThan(270);
    expect(edge.hp).toBeLessThan(near.hp + 30); // hurt
    expect(300 - edge.hp).toBeLessThan(300 - near.hp); // less, further out
    expect(300 - edge.hp).toBeGreaterThanOrEqual(15); // never below the falloff floor
    expect(out.hp).toBe(300);
    expect(a.hp).toBe(100);
    const blast = r.seen.hit.find((h) => h.victim === near.id)!;
    expect(blast.dir.x).toBeGreaterThan(0.5); // pushed away from the centre
  });

  it('explode on the world: a blast where it lands; `self` includes the thrower', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    const b = r.add('dummy', { pos: v3(1.5, 0, -4) });
    face(a, 0, -0.5);
    r.sim.spawnProjectile(a, 'test.bomb');
    r.run(0.5);
    expect(b.hp).toBeLessThan(300);
    expect(a.hp).toBe(100);
    r.sim.spawnProjectile(a, 'test.selfbomb');
    r.run(0.5);
    expect(a.hp).toBeLessThan(100); // its own blast (12 at the centre, fading to half at the edge)
    expect(a.hp).toBeGreaterThanOrEqual(88);
  });

  it('leaveZone and leaveConstruct appear where it ends', () => {
    const { r, a } = range(60);
    face(a, Math.PI, -0.5);
    r.sim.spawnProjectile(a, 'test.puddle');
    r.run(0.5);
    const z = r.sim.zoneList.find((q) => q.arch === 'test.slowzone')!;
    expect(z).toBeDefined();
    expect(z.pos.y).toBeCloseTo(0, 3);
    expect(z.pos.z).toBeGreaterThan(1.5);
    expect(z.owner).toBe(a.id);

    face(a, Math.PI / 2, -0.4);
    r.sim.spawnProjectile(a, 'test.seed');
    r.run(0.6);
    const c = r.sim.constructList.find((q) => q.arch === 'test.pillar')!;
    expect(c).toBeDefined();
    expect(c.pos.x).toBeLessThan(-2);
    expect(Number.isInteger(c.pos.x) && Number.isInteger(c.pos.z)).toBe(true);
  });

  it('nothing is left behind by a projectile that is cancelled or ends high in the air', () => {
    const { r, a } = range(60);
    face(a, Math.PI);
    const p = r.sim.spawnProjectile(a, 'test.puddle');
    r.step(5);
    r.sim.removeEntity(p, 'cancel');
    expect(p.alive).toBe(false);
    face(a, Math.PI, 1.2); // nearly straight up: it expires 50 m overhead
    r.sim.spawnProjectile(a, 'test.puddle');
    r.run(4.5);
    expect(r.sim.zoneList.length).toBe(0);
  });

  it('hugGround: runs along the ground, hits what stands on it, and stops at walls and drops', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { pos: v3(0, 0, -20) });
    const b = r.add('dummy', { pos: v3(0, 0, -28) });
    face(a, 0, 0.6); // aiming up: it still runs flat
    const p = r.sim.spawnProjectile(a, 'test.wave');
    expect(p.pos.y).toBeCloseTo(0.5, 6);
    expect(p.vel.y).toBe(0);
    expect(speedOf(p.vel)).toBeCloseTo(15, 6);
    r.run(0.3);
    expect(p.pos.y).toBeCloseTo(0.5, 6);
    r.run(0.4);
    expect(b.hp).toBe(288);
    expect(b.body.vel.y).toBeGreaterThan(0);
    expect(p.alive).toBe(false);

    r.place(b, 30, 30);
    const q = r.sim.spawnProjectile(a, 'test.wave');
    r.run(1.6);
    expect(q.alive).toBe(false);
    const end = removed(r, q.id)!;
    expect(end.reason).toBe('world');
    expect(end.pos.z).toBeGreaterThan(-39.6);
    expect(end.pos.z).toBeLessThan(-38.5); // the stone wall

    r.place(a, 140, 0);
    face(a, -Math.PI / 2); // east, toward the chasm
    const w = r.sim.spawnProjectile(a, 'test.wave');
    r.run(1.5);
    expect(w.alive).toBe(false);
    expect(removed(r, w.id)!.pos.x).toBeLessThan(150.3); // it does not run off the edge
    expect(removed(r, w.id)!.pos.x).toBeGreaterThan(149);
  });

  it('homing: turns toward its target at the given rate', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    const b = r.add('dummy', { pos: v3(12, 0, -12) });
    const straight = r.sim.spawnProjectile(a, 'test.homing', { dir: v3(0, 0, -1) });
    const seeker = r.sim.spawnProjectile(a, 'test.homing', { dir: v3(0, 0, -1), target: b.id });
    r.step(15);
    expect(straight.vel.x).toBe(0);
    const turned = Math.atan2(seeker.vel.x, -seeker.vel.z);
    expect(turned).toBeGreaterThan(0.5);
    expect(turned).toBeLessThanOrEqual(4 * 0.25 + 1e-6); // at most 4 rad/s
    expect(speedOf(seeker.vel)).toBeCloseTo(12, 6);
    r.run(2.5);
    expect(b.hp).toBe(291);
    expect(r.net.ofType('sp').at(-1)!.tg).toBe(b.id);
  });

  it('charge scales speed, radius, damage and knockback', () => {
    const { r, a, b } = range(8);
    const p = r.sim.spawnProjectile(a, 'test.charge', { charge: 0.5 });
    expect(speedOf(p.vel)).toBeCloseTo(20, 6);
    expect(p.radius).toBeCloseTo(0.4, 6);
    for (let i = 0; i < 60 && b.hp === 300; i++) r.step();
    expect(b.hp).toBe(275);
    expect(-b.body.vel.z).toBeGreaterThan(5.5); // knock 6, scaled a little by the missing health
    expect(-b.body.vel.z).toBeLessThan(6.6);
    r.run(0.5);
    const full = r.sim.spawnProjectile(a, 'test.charge', { charge: 1, damageMul: 0.5 });
    expect(speedOf(full.vel)).toBeCloseTo(30, 6);
    r.run(0.6);
    expect(b.hp).toBe(255);
  });

  it('falloff: damage fades with distance travelled', () => {
    const at = (dist: number): number => {
      const { r, a, b } = range(dist);
      r.sim.spawnProjectile(a, 'test.falloff');
      r.run(1);
      return 300 - b.hp;
    };
    expect(at(4)).toBe(20);
    expect(at(11.1)).toBeCloseTo(15, 0);
    expect(at(25)).toBe(10);
  });

  it('enemy zones can weaken or stop projectiles', () => {
    const { r, a, b } = range(20);
    r.sim.spawnZone(b, 'test.damp', v3(0, 0, -8));
    const p = r.sim.spawnProjectile(a, 'test.pebble');
    r.run(0.5);
    expect(speedOf(p.vel)).toBeCloseTo(10, 6);
    expect(p.damageMul).toBeCloseTo(0.5, 6);
    r.run(1.5);
    expect(b.hp).toBe(295);
    // the owner's own shots pass untouched
    const own = r.sim.spawnProjectile(b, 'test.pebble');
    r.run(1.2);
    expect(own.damageMul).toBe(1);
    expect(a.hp).toBe(90);

    r.sim.spawnZone(b, 'test.null', v3(0, 0, -4));
    const q = r.sim.spawnProjectile(a, 'test.pebble');
    r.run(0.5);
    expect(q.alive).toBe(false);
    expect(removed(r, q.id)!.reason).toBe('cancel');
    expect(b.hp).toBe(295);
  });

  it('hooks: onTick, onHitFighter and onEnd run on the owner\'s copy', () => {
    const { r, a, b } = range(6);
    const p = r.sim.spawnProjectile(a, 'test.hooked');
    r.step(3);
    expect(p.charge).toBeCloseTo(0.03, 6);
    r.run(0.5);
    expect(kitLog).toEqual([`hook.hit:${a.id}>${b.id}`, 'hook.end:hit']);
    face(a, Math.PI);
    r.sim.spawnProjectile(a, 'test.hooked');
    r.run(1.1);
    expect(kitLog.at(-1)).toBe('hook.end:expire');
  });

  it('strike an enemy construct, hurt it and stop; pass none of that to their own', () => {
    const { r, a, b } = range(20);
    const wall = r.sim.spawnConstruct(b, 'test.wall', v3(0, 0, -8))!;
    r.run(0.5);
    const p = r.sim.spawnProjectile(a, 'test.pebble');
    r.run(0.6);
    expect(p.alive).toBe(false);
    expect(removed(r, p.id)!.reason).toBe('world');
    expect(wall.hp).toBe(90);
    expect(b.hp).toBe(300);
    expect(r.seen.constructHit.at(-1)).toMatchObject({ damage: 10, hp: 90, by: a.id });
    // the builder's own shot is stopped by it too, and does not chip it
    const own = r.sim.spawnProjectile(b, 'test.pebble');
    r.run(0.8);
    expect(own.alive).toBe(false);
    expect(wall.hp).toBe(90);
    expect(a.hp).toBe(100);
  });

  it('a copy of someone else\'s projectile flies but has no consequences here', () => {
    const r = makeRig();
    const mine = r.add('dummy', { pos: v3(0, 0, -6) });
    const theirs = r.add('test.brawler', { local: false, pos: v3(0, 0, 0) });
    r.sim.handleNet({ t: 'sp', id: 5000, a: 'test.pebble', o: theirs.id, tm: r.sim.time, p: [0, 1.2, -1], d: [0, 0, -1], c: 0, dm: 1, tg: -1, tn: 0 }, 2);
    const p = r.sim.projList[0];
    expect(p.local).toBe(false);
    r.run(1);
    expect(mine.hp).toBe(300); // only its owner may claim the hit
    expect(p.alive).toBe(true);
    r.sim.handleNet({ t: 'rm', id: 5000, r: 'hit', p: [0, 1.2, -5.5] }, 2);
    expect(p.alive).toBe(false);
    expect(() => r.sim.spawnProjectile(theirs, 'test.pebble')).toThrow();
  });

  it('a late spawn event is fast-forwarded by its age', () => {
    const r = makeRig();
    const theirs = r.add('test.brawler', { local: false });
    r.sim.handleNet({ t: 'sp', id: 5001, a: 'test.pebble', o: theirs.id, tm: r.sim.time - 0.2, p: [0, 1.2, 0], d: [0, 0, -1], c: 0, dm: 1, tg: -1, tn: 0 }, 2);
    expect(r.sim.projList[0].pos.z).toBeCloseTo(-4, 1);
  });
});

// ---------------------------------------------------------------------------
describe('zones', () => {
  it('tick damage arrives on the zone\'s beat and credits its owner', () => {
    const { r, a, b } = range(10);
    const z = r.sim.spawnZone(a, 'test.fire', v3(0, 0, -10));
    expect(r.net.ofType('sz')[0]).toMatchObject({ id: z.id, a: 'test.fire', o: a.id, r: 3, l: 5 });
    r.run(0.45);
    expect(b.hp).toBe(300);
    r.run(0.1);
    expect(b.hp).toBe(295);
    r.run(2);
    expect(b.hp).toBe(275); // 0.5, 1.0, 1.5, 2.0, 2.5
    expect(a.hp).toBe(100);
    expect(b.lastAttacker).toBe(a.id);
    const res = r.seen.hit.at(-1)!;
    expect(res.attacker).toBe(a.id);
    expect(res.ability).toBe('test.fire');
    expect(a.stats.damageDealt).toBe(25);
    r.run(3);
    expect(z.alive).toBe(false);
    expect(removed(r, z.id)!.reason).toBe('expire');
    expect(b.hp).toBe(250); // ten ticks in all: 5 s at two a second
  });

  it('does not touch its owner or allies unless told to', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { team: 1 });
    const ally = r.add('dummy', { team: 1, pos: v3(1, 0, 0) });
    const foe = r.add('dummy', { team: 2, pos: v3(-1, 0, 0) });
    r.sim.spawnZone(a, 'test.fire', v3(0, 0, 0));
    r.run(1.1);
    expect(a.hp).toBe(100);
    expect(ally.hp).toBe(300);
    expect(foe.hp).toBe(290);
  });

  it('a zone that affects everyone burns its owner too, and allies only with friendly fire', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { team: 1 });
    const ally = r.add('dummy', { team: 1, pos: v3(1, 0, 0) });
    const foe = r.add('dummy', { team: 2, pos: v3(-1, 0, 0) });
    r.sim.spawnZone(a, 'test.allfire', v3(0, 0, 0));
    r.run(1.1);
    expect(a.hp).toBe(90);
    expect(foe.hp).toBe(290);
    expect(ally.hp).toBe(300);
    expect(r.seen.hit.filter((h) => h.victim === ally.id).length).toBe(0); // and nothing is announced for them
    r.sim.rules.friendlyFire = true;
    r.run(1);
    expect(ally.hp).toBe(290);
    expect(a.lastAttacker).toBe(-1); // your own fire is nobody's credit
  });

  it('a KO by a zone names the zone and credits its owner', () => {
    const { r, a, b } = range(10);
    b.hp = 4;
    r.sim.rules.hpRegen = false;
    r.sim.spawnZone(a, 'test.fire', v3(0, 0, -10));
    r.run(0.6);
    expect(b.alive).toBe(false);
    expect(r.seen.ko[0]).toMatchObject({ cause: 'zone', ability: 'test.fire' });
    expect(r.seen.ko[0].killer).toBe(a);
    const last = r.seen.hit.at(-1)!;
    expect(last.flags & HitFlag.Killed).toBeTruthy();
    expect(last.flags & HitFlag.World).toBeTruthy();
  });

  it('slows everyone inside (affects: all) and lets go at the edge', () => {
    const { r, a } = range(60);
    face(a, Math.PI);
    a.intent.move.moveY = 1;
    r.run(1);
    const walk = speedOf(a.body.vel);
    r.sim.spawnZone(a, 'test.slowzone', v3(0, 0, a.body.pos.z + 2));
    r.run(0.6);
    expect(speedOf(a.body.vel)).toBeCloseTo(walk * 0.5, 1);
    r.run(2.5);
    expect(speedOf(a.body.vel)).toBeCloseTo(walk, 1);
  });

  it('heals allies over time, in batches, never past full', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { team: 1 });
    const ally = r.add('test.brawler', { team: 1, pos: v3(1, 0, 0) });
    const foe = r.add('test.brawler', { team: 2, pos: v3(-1, 0, 0) });
    ally.hp = 50; foe.hp = 50; a.hp = 95;
    ally.lastHurtAt = foe.lastHurtAt = a.lastHurtAt = r.sim.time; // no natural regeneration yet
    r.sim.spawnZone(a, 'test.heal', v3(0, 0, 0));
    r.run(2);
    expect(ally.hp).toBeCloseTo(70, 0);
    expect(foe.hp).toBe(50);
    expect(a.hp).toBe(100);
    expect(a.stats.healing).toBeGreaterThan(19);
    const heals = r.seen.heal.filter((h) => h.f === ally);
    expect(heals.length).toBeGreaterThanOrEqual(3);
    expect(heals.length).toBeLessThanOrEqual(5);
    expect(heals[0].by).toBe(a.id);
  });

  it('blownAway zones end in a gust; wind in the air shortens their life', () => {
    const { r, a, b } = range(30);
    const cloud = r.sim.spawnZone(b, 'test.cloud', v3(0, 0, -10));
    r.sim.hitCone(a, 12, 0.5, hitSpec(0, 'gust', 'air'));
    expect(cloud.alive).toBe(false);
    expect(removed(r, cloud.id)!.reason).toBe('reaction');
    expect(r.net.ofType('rm').some((e) => e.id === cloud.id)).toBe(true);

    r.sim.env.wind = 1;
    const thin = r.sim.spawnZone(b, 'test.cloud', v3(0, 0, -10));
    expect(thin.until - thin.born).toBeCloseTo(4, 6);
    const fire = r.sim.spawnZone(b, 'test.fire', v3(0, 0, -20));
    expect(fire.until - fire.born).toBeCloseTo(5, 6);
  });

  it('grows from growFrom to full size over growTime', () => {
    const { r, a } = range(30);
    const z = r.sim.spawnZone(a, 'test.grow', v3(0, 0, 0));
    expect(z.radius).toBeCloseTo(1, 6);
    r.run(0.5);
    expect(z.radius).toBeCloseTo(1 + 3 * 0.5, 1);
    r.run(0.6);
    expect(z.radius).toBe(4);
    const big = r.sim.spawnZone(a, 'test.fire', v3(0, 0, 0), { radius: 7, life: 1 });
    expect(big.radius).toBe(7);
    expect(big.until - big.born).toBe(1);
  });

  it('follow: stays on its owner and buffs allies near them', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { team: 1 });
    const ally = r.add('test.brawler', { team: 1, pos: v3(1, 0, -1), yaw: 0 });
    const z = r.sim.spawnZone(a, 'test.aura', v3(0, 0, 0));
    a.intent.move.moveY = 1;
    ally.intent.move.moveY = 1;
    r.run(1.5);
    expect(a.body.pos.z).toBeLessThan(-5);
    expect(z.pos.z).toBeCloseTo(a.body.pos.z, 1);
    expect(r.sim.hasStatus(a, Status.Hasted)).toBe(true);
    expect(r.sim.hasStatus(ally, Status.Hasted)).toBe(true);
    ally.intent.move.moveY = 0;
    r.run(1.2);
    expect(r.sim.hasStatus(ally, Status.Hasted)).toBe(false); // left behind
  });

  it('lift and push move the bodies inside', () => {
    const { r, a, b } = range(30);
    r.sim.spawnZone(a, 'test.lift', v3(0, 0, 0));
    r.run(0.6);
    expect(a.body.grounded).toBe(false);
    expect(a.body.pos.y).toBeGreaterThan(1);
    r.sim.spawnZone(a, 'test.lane', v3(0, 0, -30), { yaw: Math.PI / 2 }); // blowing toward −X
    r.run(0.5);
    expect(b.body.pos.x).toBeLessThan(-0.25); // traction resists: a standing body is pushed slowly
    expect(Math.abs(b.body.pos.z + 30)).toBeLessThan(0.3);
  });

  it('statuses are refreshed while inside and run out after leaving', () => {
    const { r, a, b } = range(10);
    r.sim.spawnZone(a, 'test.pond', v3(0, 0, -10));
    r.run(0.3);
    expect(r.sim.hasStatus(b, Status.Soaked)).toBe(true);
    expect(r.sim.hasStatus(a, Status.Soaked)).toBe(false);
    r.run(3);
    expect(r.sim.hasStatus(b, Status.Soaked)).toBe(true);
    r.place(b, 20, -10);
    r.run(1.2);
    expect(r.sim.hasStatus(b, Status.Soaked)).toBe(false);
  });

  it('low traction makes a body slide', () => {
    const { r, a } = range(60);
    face(a, Math.PI);
    a.intent.move.moveY = 1;
    r.run(1);
    r.sim.spawnZone(a, 'test.ice', v3(0, 0, a.body.pos.z + 1.5));
    r.step(2);
    a.intent.move.moveY = 0;
    r.run(0.4);
    expect(speedOf(a.body.vel)).toBeGreaterThan(2); // still gliding
    const { r: r2, a: a2 } = range(60);
    face(a2, Math.PI);
    a2.intent.move.moveY = 1;
    r2.run(1);
    a2.intent.move.moveY = 0;
    r2.run(0.4);
    expect(speedOf(a2.body.vel)).toBeLessThan(0.5); // on rock it stops
  });

  it('hooks: onSpawn, onInside and onExpire', () => {
    const { r, a, b } = range(10);
    r.sim.spawnZone(a, 'test.hookzone', v3(0, 0, -10));
    expect(kitLog).toEqual(['zone.spawn']);
    r.run(0.7);
    expect(kitLog).toEqual(['zone.spawn', 'zone.expire']);
    expect(b.vars.inside).toBeGreaterThanOrEqual(28);
    expect(a.vars.inside).toBeUndefined();
  });

  it('zonesAt and the cylinder: height matters', () => {
    const { r, a } = range(30);
    const z = r.sim.spawnZone(a, 'test.fire', v3(0, 0, 0));
    expect(r.sim.zonesAt(v3(2, 1, 0)).slice()).toEqual([z]);
    expect(r.sim.zonesAt(v3(2, 3.5, 0)).length).toBe(0);
    expect(r.sim.zonesAt(v3(3.5, 1, 0)).length).toBe(0);
  });

  it('with pvp off an enemy zone neither hurts nor hinders', () => {
    const { r, a, b } = range(10);
    r.sim.rules.pvp = false;
    r.sim.spawnZone(a, 'test.fire', v3(0, 0, -10));
    r.sim.spawnZone(a, 'test.pond', v3(0, 0, -10));
    r.run(1.2);
    expect(b.hp).toBe(300);
    expect(r.sim.hasStatus(b, Status.Soaked)).toBe(false);
  });

  it('a zone from another client is applied here to the fighters simulated here', () => {
    const r = makeRig();
    const mine = r.add('dummy', { pos: v3(0, 0, 0) });
    const theirs = r.add('test.brawler', { local: false, pos: v3(20, 0, 0) });
    r.sim.handleNet({ t: 'sz', id: 7000, a: 'test.fire', o: theirs.id, tm: r.sim.time, p: [0, 0, 0], y: 0, r: 3, l: 5, c: 0 }, 2);
    r.run(0.6);
    expect(mine.hp).toBe(295);
    const res = r.net.ofType('res').at(-1)!;
    expect(res.r).toMatchObject({ victim: mine.id, attacker: theirs.id, damage: 5 });
    expect(() => r.sim.spawnZone(theirs, 'test.fire', v3(0, 0, 0))).toThrow();
  });
});

// ---------------------------------------------------------------------------
describe('constructs', () => {
  it('snap to the 1 m grid and 15° of yaw, and build colliders the world can feel', () => {
    const { r, a } = range(30);
    const c = r.sim.spawnConstruct(a, 'test.wall', v3(3.4, 0, -6.6), { yaw: 0.3 })! as SimConstruct;
    expect(c).not.toBeNull();
    expect(c.pos).toEqual({ x: 3, y: 0, z: -7 });
    expect(c.yaw).toBeCloseTo(Math.PI / 12, 9);
    expect(c.parts.length).toBe(1);
    expect(c.parts[0].id).toBe(c.id * PART_STRIDE);
    expect(r.net.ofType('sc')[0]).toMatchObject({ id: c.id, a: 'test.wall', o: a.id, p: [3, 0, -7], s: 1, l: 10 });
    expect(a.stats.constructsBuilt).toBe(1);
    r.run(0.5);
    expect(c.rise).toBe(1);
    // a ray through where it stands is stopped by it
    expect(r.sim.lineOfSight(v3(3, 1.5, -3), v3(3, 1.5, -12))).toBe(false);
    expect(r.sim.lineOfSight(v3(8, 1.5, -3), v3(8, 1.5, -12))).toBe(true);
    expect(r.sim.col.groundHeight(3, -7, 10)).toBeCloseTo(3, 3); // and can be stood on
    expect(r.sim.constructByCollider(c.parts[0].id)).toBe(c);
    expect(r.sim.constructsInSphere(v3(3, 1, -6), 1.5).slice()).toEqual([c]);
    expect(r.sim.constructsInSphere(v3(3, 1, 0), 1.5).length).toBe(0);
  });

  it('default yaw faces the way the builder looks', () => {
    const { r, a } = range(30);
    face(a, 1.0);
    const c = r.sim.spawnConstruct(a, 'test.wall', v3(5, 0, 5))!;
    expect(c.yaw).toBeCloseTo(Math.round(1.0 / (Math.PI / 12)) * (Math.PI / 12), 9);
  });

  it('blocks movement once risen', () => {
    const { r, a } = range(30);
    r.sim.spawnConstruct(a, 'test.wall', v3(0, 0, -4), { yaw: 0 });
    r.run(0.5);
    a.intent.move.moveY = 1;
    r.run(2);
    expect(a.body.pos.z).toBeGreaterThan(-3.3); // 0.5 (half thickness) + 0.4 (body) short of z = −4
    expect(a.body.pos.z).toBeLessThan(-2.9);
  });

  it('rise: carries whoever stands on the spot and launches them at the top', () => {
    const { r, a, b } = range(8);
    const c = r.sim.spawnConstruct(a, 'test.pillar', v3(0, 0, -8))!;
    expect(c).not.toBeNull();
    expect(c.rise).toBe(0);
    let top = 0;
    for (let i = 0; i < 90; i++) {
      r.step();
      top = Math.max(top, b.body.pos.y);
    }
    expect(c.rise).toBe(1);
    expect(top).toBeGreaterThan(3.3); // thrown above the 3 m top by the 12 m/s rise
    r.run(2);
    expect(b.body.grounded).toBe(true);
    expect(b.body.pos.y).toBeCloseTo(3, 1); // and comes to rest on it
    expect(b.hp).toBe(292); // riseHit
    expect(r.seen.hit.find((h) => h.victim === b.id)!.entity).toBe(c.id);
  });

  it('is refused inside a fighter, in the air (for the builder) and on bad ground', () => {
    const { r, a, b } = range(8);
    // overlapping the edge of B, not squarely under it
    r.place(b, -0.2, -8);
    expect(r.sim.spawnConstruct(a, 'test.wall', v3(2, 0, -8), { yaw: 0 })).toBeNull();
    expect(r.sim.spawnConstruct(a, 'test.wall', v3(8, 0, -8), { yaw: 0 })).not.toBeNull();
    // a slab appears at once: never inside someone
    expect(r.sim.spawnConstruct(a, 'test.slab', v3(0, 0, -8))).toBeNull();
    // lava and deep water
    expect(r.sim.spawnConstruct(a, 'test.wall', v3(-50, -1.5, 0))).toBeNull();
    expect(r.sim.spawnConstruct(a, 'test.wall', v3(POOL.x, -3, POOL.z))).toBeNull();
    // the builder must stand on the ground
    r.sim.teleport(a, v3(0, 6, 0));
    r.step();
    expect(r.sim.spawnConstruct(a, 'test.wall', v3(0, 0, 8))).toBeNull();
    expect(r.sim.spawnConstruct(a, 'test.slab', v3(0, 4, 8))).not.toBeNull(); // needsGround: false
    expect(r.sim.entities.size).toBe(2);
    expect(b.hp).toBe(300);
  });

  it('a slab laid in the air is a bridge', () => {
    const { r, a } = range(30);
    const c = r.sim.spawnConstruct(a, 'test.slab', v3(10, 4.1, 10))!;
    expect(c.pos.y).toBe(4);
    expect(c.rise).toBe(1);
    r.place(a, 10, 10, 6);
    r.run(1.5);
    expect(a.body.grounded).toBe(true);
    expect(a.body.pos.y).toBeCloseTo(4.5, 2);
  });

  it('caps: the oldest crumbles past six per fighter', () => {
    const { r, a } = range(60);
    const made: SimConstruct[] = [];
    for (let i = 0; i < 7; i++) {
      made.push(r.sim.spawnConstruct(a, 'test.short', v3(4 + i * 3, 0, 6), { life: 30 })! as SimConstruct);
      r.step();
    }
    expect(made.every((c) => c !== null)).toBe(true);
    expect(made[0].alive).toBe(false);
    expect(made.slice(1).every((c) => c.alive)).toBe(true);
    expect(r.sim.constructList.filter((c) => c.alive).length).toBe(TUNING.maxConstructsPerFighter);
    expect(removed(r, made[0].id)!.reason).toBe('destroyed');
    // its collider went with it
    expect(r.sim.col.groundHeight(4, 6, 10)).toBeCloseTo(0, 3);
  });

  it('caps: 48 in the world', () => {
    const r = makeRig();
    const builders = Array.from({ length: 9 }, (_, i) => r.add('test.brawler', { pos: v3(-80 + i * 20, 0, 120) }));
    let first: SimConstruct | null = null;
    for (let k = 0; k < 6; k++) {
      for (const f of builders) {
        const c = r.sim.spawnConstruct(f, 'test.short', v3(f.body.pos.x + 3 + k * 2, 0, 124), { life: 60 }) as SimConstruct;
        expect(c).not.toBeNull();
        if (!first) first = c;
        r.step();
      }
    }
    expect(r.sim.constructList.filter((c) => c.alive).length).toBe(TUNING.maxConstructs);
    expect(first!.alive).toBe(false);
  });

  it('expires after its life and frees the space', () => {
    const { r, a } = range(30);
    const c = r.sim.spawnConstruct(a, 'test.short', v3(5, 0, 5))!;
    r.run(0.4);
    expect(c.alive).toBe(true);
    expect(r.sim.col.groundHeight(5, 5, 10)).toBeCloseTo(2, 3);
    r.run(0.2);
    expect(c.alive).toBe(false);
    expect(removed(r, c.id)!.reason).toBe('expire');
    expect(r.sim.col.groundHeight(5, 5, 10)).toBeCloseTo(0, 3);
    expect(r.sim.entities.has(c.id)).toBe(false);
  });

  it('health belongs to the host: claims go there, and its word is applied', () => {
    // not the host: a claim is sent, nothing changes until the host answers
    const r = makeRig({ host: false });
    const a = r.add('test.brawler');
    const b = r.add('dummy', { pos: v3(0, 0, -20) });
    const wall = r.sim.spawnConstruct(b, 'test.wall', v3(0, 0, -8))!;
    r.run(0.5);
    r.sim.damageConstruct(a, wall, 25, 'impact');
    expect(wall.hp).toBe(100);
    const cd = r.net.sent.find((s) => s.ev.t === 'cd')!;
    expect(cd.target).toBe('host');
    expect(cd.ev).toMatchObject({ id: wall.id, from: a.id, dmg: 25, v: 'impact' });
    r.sim.handleNet({ t: 'chp', id: wall.id, hp: 75, dmg: 25, by: a.id, p: [0, 1, -8], sl: 0 }, 9);
    expect(wall.hp).toBe(75);
    expect(r.seen.constructHit.at(-1)).toMatchObject({ damage: 25, hp: 75, by: a.id });
    r.sim.handleNet({ t: 'chp', id: wall.id, hp: 0, dmg: 75, by: a.id, p: [0, 1, -8], sl: 0 }, 9);
    expect(wall.alive).toBe(false);
    expect(a.stats.constructsBroken).toBe(1);

    // the host: applies the claim and announces the result
    const h = makeRig({ host: true });
    const ha = h.add('test.brawler');
    const hb = h.add('dummy', { pos: v3(0, 0, -20) });
    const hw = h.sim.spawnConstruct(hb, 'test.pillar', v3(0, 0, -8))!;
    h.sim.handleNet({ t: 'cd', id: hw.id, from: ha.id, dmg: 30, v: 'impact', p: [0, 1, -8] }, 2);
    expect(hw.hp).toBe(50);
    expect(h.net.ofType('chp').at(-1)).toMatchObject({ id: hw.id, hp: 50, dmg: 30, by: ha.id });
    h.sim.damageConstruct(ha, hw, 60, 'impact');
    expect(hw.alive).toBe(false);
    expect(kitLog).toEqual([`destroyed:test.pillar:${ha.id}`]);
    expect(removed(h, hw.id)!.reason).toBe('destroyed');
  });

  it('area attacks hurt enemy constructs in reach, with constructMul', () => {
    const { r, a, b } = range(20);
    const theirs = r.sim.spawnConstruct(b, 'test.wall', v3(0, 0, -5), { yaw: 0 })!;
    const mine = r.sim.spawnConstruct(a, 'test.wall', v3(5, 0, 0), { yaw: Math.PI / 2 })!;
    r.run(0.5);
    r.sim.hitSphere(a, v3(0, 1, -3), 6, hitSpec(10, 'impact', 'earth', { constructMul: 3 }));
    expect(theirs.hp).toBe(70);
    expect(mine.hp).toBe(100);
    r.sim.hitCone(a, 8, 0.5, hitSpec(10, 'impact', 'earth'));
    expect(theirs.hp).toBe(60);
  });

  it('domes are hollow shells; rings are circles of pillars; veils stop only projectiles', () => {
    const { r, a, b } = range(40);
    r.place(a, 20, 20);
    const dome = r.sim.spawnConstruct(a, 'test.dome', v3(20, 0, 20))! as SimConstruct;
    expect(dome).not.toBeNull(); // the builder stands squarely inside the shell
    expect(dome.parts.length).toBe(9);
    r.run(0.5);
    a.intent.move.moveY = 1;
    r.run(2);
    expect(Math.hypot(a.body.pos.x - 20, a.body.pos.z - 20)).toBeLessThan(2.7); // held in
    a.intent.move.moveY = 0;
    expect(r.sim.lineOfSight(v3(20, 1, 20), v3(20, 1, 30))).toBe(false);

    r.place(b, -20, 20);
    const ring = r.sim.spawnConstruct(a, 'test.ring', v3(-20, 0, 20), undefined)! as SimConstruct;
    expect(ring.parts.length).toBe(6);
    const s0 = ring.parts[0].shape;
    expect(Math.hypot(s0.x + 20, s0.z - 20)).toBeCloseTo(4, 6);

    r.sim.rules.pvp = true;
    r.place(b, 0, 60);
    const veil = r.sim.spawnConstruct(b, 'test.veil', v3(0, 0, 60))!;
    expect(veil).not.toBeNull(); // noPlayer: may stand around a fighter
    r.place(a, 0, 52);
    face(a, Math.PI);
    a.intent.move.moveY = 0;
    const p = r.sim.spawnProjectile(a, 'test.pebble');
    r.run(0.6);
    expect(p.alive).toBe(false);
    expect(b.hp).toBe(300);
    expect(veil.hp).toBe(40);
    a.intent.move.moveY = 1;
    r.run(1.2);
    expect(a.body.pos.z).toBeGreaterThan(57.6); // walked straight through the veil
  });

  it('clearEntities removes everything and its colliders', () => {
    const { r, a } = range(30);
    r.sim.spawnConstruct(a, 'test.wall', v3(0, 0, -6));
    r.sim.spawnZone(a, 'test.fire', v3(0, 0, 6));
    r.sim.spawnProjectile(a, 'test.slow');
    r.run(0.5);
    expect(r.sim.entities.size).toBe(3);
    r.sim.clearEntities();
    expect(r.sim.entities.size).toBe(0);
    expect(r.sim.projList.length + r.sim.zoneList.length + r.sim.constructList.length).toBe(0);
    expect(r.sim.lineOfSight(v3(0, 1.5, -3), v3(0, 1.5, -12))).toBe(true);
  });

  it('late joiners get the standing zones and constructs', () => {
    const { r, a } = range(30);
    const wall = r.sim.spawnConstruct(a, 'test.wall', v3(0, 0, -6))!;
    r.sim.spawnZone(a, 'test.fire', v3(0, 0, 6));
    r.sim.spawnProjectile(a, 'test.slow');
    r.run(0.5);
    r.sim.damageConstruct(a, wall, 30, 'wet');
    const evs = r.sim.entityEvents();
    expect(evs.map((e) => e.t).sort()).toEqual(['chp', 'sc', 'sz']);

    const j = makeRig({ host: false });
    j.add('test.brawler', { id: a.id, local: false });
    j.net.t = r.net.t; j.step();
    for (const e of evs) j.sim.handleNet(JSON.parse(JSON.stringify(e)), 1);
    expect(j.sim.constructList.length).toBe(1);
    expect(j.sim.zoneList.length).toBe(1);
    const copy = j.sim.constructList[0];
    expect(copy.pos).toEqual(wall.pos);
    expect(copy.hp).toBe(wall.hp);
    expect(copy.slumpUntil).toBe(wall.slumpUntil);
    expect(copy.rise).toBe(1); // already risen: it was born half a second ago
    expect(copy.local).toBe(false);
  });
});
