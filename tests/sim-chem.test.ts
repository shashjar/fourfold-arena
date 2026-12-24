// Chemistry: verbs against statuses, entities and the world (docs/DESIGN.md §3).

import { describe, expect, it } from 'vitest';
import { v3 } from '../src/core/math';
import {
  constructDamage, constructDef, HitFlag, hitSpec, reactFighter, Status,
  type Fighter, type HitSpec, type Verb,
} from '../src/sim';
import { face, makeRig, type Rig } from './helpers/harness';
import { GRASS, POOL, SAND } from './helpers/world';
import './helpers/kit';

const bit = (...s: Status[]): number => s.reduce((m, x) => m | (1 << x), 0);
const give = (r: Rig, from: Fighter, to: Fighter, s: Status, seconds: number, mag?: number): void => {
  r.sim.hit(from, to, hitSpec(0, 'none', 'neutral', { statuses: [[s, seconds, mag]] }));
};
const verbHit = (verb: Verb, damage = 20, extra?: Partial<HitSpec>): HitSpec => hitSpec(damage, verb, 'neutral', extra);

function duel() {
  const r = makeRig();
  const a = r.add('test.brawler', { pos: v3(0, 0, 0), yaw: 0 });
  const b = r.add('dummy', { pos: v3(0, 0, -4), yaw: Math.PI });
  return { r, a, b };
}

describe('verb against statuses: the table', () => {
  it('Scald: HEAT on Soaked, and WET on Burning, cancel into steam', () => {
    const heat = reactFighter('heat', bit(Status.Soaked));
    expect(heat).toMatchObject({ name: 'scald', mul: 1, steam: true });
    expect(heat.remove).toEqual([Status.Soaked]);
    expect(heat.suppress).toEqual([Status.Burning]);
    const wet = reactFighter('wet', bit(Status.Burning));
    expect(wet).toMatchObject({ name: 'scald', mul: 1, steam: true });
    expect(wet.remove).toEqual([Status.Burning]);
    expect(wet.suppress).toEqual([Status.Soaked]);
  });

  it('Thaw: HEAT ends Frozen and Chilled', () => {
    expect(reactFighter('heat', bit(Status.Frozen))).toMatchObject({ name: 'thaw', remove: [Status.Frozen], steam: false });
    expect(reactFighter('heat', bit(Status.Chilled)).remove).toEqual([Status.Chilled]);
    expect(reactFighter('heat', bit(Status.Frozen, Status.Chilled)).remove).toEqual([Status.Frozen, Status.Chilled]);
  });

  it('Flash-freeze: COLD on Soaked freezes for 1.2 s; COLD on Chilled for 1 s', () => {
    const soaked = reactFighter('cold', bit(Status.Soaked));
    expect(soaked.name).toBe('flashfreeze');
    expect(soaked.add).toEqual([[Status.Frozen, 1.2]]);
    expect(soaked.remove).toEqual([Status.Soaked]);
    const chilled = reactFighter('cold', bit(Status.Chilled));
    expect(chilled.name).toBe('flashfreeze');
    expect(chilled.add).toEqual([[Status.Frozen, 1]]);
    expect(chilled.remove).toEqual([Status.Chilled]);
  });

  it('Shatter: IMPACT on Frozen is ×1.5 and ends the freeze', () => {
    expect(reactFighter('impact', bit(Status.Frozen))).toMatchObject({ name: 'shatter', mul: 1.5, remove: [Status.Frozen] });
  });

  it('Windchill: GUST on Soaked chills for 4 s', () => {
    const r = reactFighter('gust', bit(Status.Soaked));
    expect(r.name).toBe('windchill');
    expect(r.add).toEqual([[Status.Chilled, 4, 0.25]]);
    expect(r.remove).toEqual([]);
  });

  it('Arc: SHOCK on Soaked is ×1.5 with a longer shock', () => {
    expect(reactFighter('shock', bit(Status.Soaked))).toMatchObject({ name: 'arc', mul: 1.5, shockMul: 1.5 });
  });

  it('nothing reacts otherwise, and the function is pure', () => {
    const verbs: Verb[] = ['none', 'heat', 'wet', 'cold', 'impact', 'gust', 'shock'];
    for (const v of verbs) {
      expect(reactFighter(v, 0)).toEqual({ mul: 1, name: '', add: [], remove: [], suppress: [], steam: false, shockMul: 1 });
    }
    expect(reactFighter('impact', bit(Status.Soaked, Status.Burning, Status.Chilled)).name).toBe('');
    expect(reactFighter('none', bit(Status.Soaked, Status.Frozen)).name).toBe('');
    expect(reactFighter('cold', bit(Status.Soaked))).toEqual(reactFighter('cold', bit(Status.Soaked)));
  });

  it('constructs: WET slumps earth (double damage), HEAT melts ice ×3, IMPACT cracks ice ×1.5', () => {
    const earth = constructDef('test.wall');
    const ice = constructDef('chem.ice');
    expect(constructDamage(earth, 'impact', false)).toEqual({ mul: 1, slump: false, name: '' });
    expect(constructDamage(earth, 'wet', false)).toEqual({ mul: 2, slump: true, name: 'slump' });
    expect(constructDamage(earth, 'impact', true)).toMatchObject({ mul: 2, slump: false });
    expect(constructDamage(ice, 'heat', false)).toMatchObject({ mul: 3, name: 'thaw' });
    expect(constructDamage(ice, 'impact', false)).toMatchObject({ mul: 1.5, name: 'shatter' });
    expect(constructDamage(ice, 'wet', false)).toMatchObject({ mul: 1, slump: false });
  });
});

describe('verb against statuses: applied', () => {
  it('Scald: a HEAT hit on a Soaked fighter leaves steam, no Soaked and no Burning', () => {
    const { r, a, b } = duel();
    give(r, a, b, Status.Soaked, 6);
    r.sim.hit(a, b, verbHit('heat', 20, { statuses: [[Status.Burning, 4]] }));
    const res = r.seen.hit.at(-1)!;
    expect(res.reaction).toBe('scald');
    expect(res.damage).toBe(20);
    expect(r.sim.hasStatus(b, Status.Soaked)).toBe(false);
    expect(r.sim.hasStatus(b, Status.Burning)).toBe(false);
    const steam = r.sim.zoneList.filter((z) => z.arch === 'chem.steam');
    expect(steam.length).toBe(1);
    expect(steam[0].pos.z).toBeCloseTo(b.body.pos.z, 3);
    expect(r.seen.cue.some((c) => c.name === 'chem.scald')).toBe(true);
    expect(r.net.ofType('sz').some((e) => e.a === 'chem.steam')).toBe(true);
  });

  it('Scald the other way: WET puts out Burning', () => {
    const { r, a, b } = duel();
    give(r, a, b, Status.Burning, 6);
    r.sim.hit(a, b, verbHit('wet', 5, { statuses: [[Status.Soaked, 4]] }));
    expect(r.seen.hit.at(-1)!.reaction).toBe('scald');
    expect(r.sim.hasStatus(b, Status.Burning)).toBe(false);
    expect(r.sim.hasStatus(b, Status.Soaked)).toBe(false);
    expect(r.sim.zoneList.some((z) => z.arch === 'chem.steam')).toBe(true);
  });

  it('Thaw: HEAT frees a Frozen fighter', () => {
    const { r, a, b } = duel();
    give(r, a, b, Status.Frozen, 1.4);
    expect(r.sim.hasStatus(b, Status.Frozen)).toBe(true);
    r.sim.hit(a, b, verbHit('heat', 10));
    expect(r.seen.hit.at(-1)!.reaction).toBe('thaw');
    expect(r.sim.hasStatus(b, Status.Frozen)).toBe(false);
  });

  it('Flash-freeze: COLD on Soaked freezes for 1.2 s and dries', () => {
    const { r, a, b } = duel();
    give(r, a, b, Status.Soaked, 6);
    r.sim.hit(a, b, verbHit('cold', 5));
    expect(r.seen.hit.at(-1)!.reaction).toBe('flashfreeze');
    expect(r.sim.hasStatus(b, Status.Soaked)).toBe(false);
    expect(b.statuses[Status.Frozen].until).toBeCloseTo(r.sim.time + 1.2, 6);
    r.run(1.1);
    expect(r.sim.hasStatus(b, Status.Frozen)).toBe(true);
    r.run(0.2);
    expect(r.sim.hasStatus(b, Status.Frozen)).toBe(false);
  });

  it('a second COLD hit on a Chilled fighter freezes for 1 s', () => {
    const { r, a, b } = duel();
    const frost = verbHit('cold', 5, { statuses: [[Status.Chilled, 4, 0.25]] });
    r.sim.hit(a, b, frost);
    expect(r.seen.hit.at(-1)!.reaction).toBeUndefined();
    expect(r.sim.hasStatus(b, Status.Chilled)).toBe(true);
    r.sim.hit(a, b, frost);
    expect(r.seen.hit.at(-1)!.reaction).toBe('flashfreeze');
    expect(b.statuses[Status.Frozen].until).toBeCloseTo(r.sim.time + 1, 6);
    expect(r.sim.hasStatus(b, Status.Chilled)).toBe(false); // spent on the freeze, not re-applied
  });

  it('Shatter: IMPACT on Frozen deals ×1.5 and ends the freeze', () => {
    const { r, a, b } = duel();
    give(r, a, b, Status.Frozen, 1.4);
    r.sim.hit(a, b, verbHit('impact', 20));
    const res = r.seen.hit.at(-1)!;
    expect(res.reaction).toBe('shatter');
    expect(res.damage).toBe(30);
    expect(res.flags & HitFlag.Reaction).toBeTruthy();
    expect(r.sim.hasStatus(b, Status.Frozen)).toBe(false);
    expect(r.seen.cue.some((c) => c.name === 'chem.shatter')).toBe(true);
  });

  it('Windchill: GUST on Soaked chills for 4 s and leaves them wet', () => {
    const { r, a, b } = duel();
    give(r, a, b, Status.Soaked, 6);
    r.sim.hit(a, b, verbHit('gust', 5));
    expect(r.seen.hit.at(-1)!.reaction).toBe('windchill');
    expect(b.statuses[Status.Chilled].until).toBeCloseTo(r.sim.time + 4, 6);
    expect(r.sim.hasStatus(b, Status.Soaked)).toBe(true);
  });

  it('Arc: SHOCK on Soaked is ×1.5, shocks longer and jumps to Soaked enemies within 6 m at half', () => {
    const { r, a, b } = duel();
    const near = r.add('dummy', { pos: v3(4, 0, -4) });
    const dry = r.add('dummy', { pos: v3(-3, 0, -4) });
    const far = r.add('dummy', { pos: v3(0, 0, -12) });
    give(r, a, b, Status.Soaked, 6);
    give(r, a, near, Status.Soaked, 6);
    give(r, a, far, Status.Soaked, 6);
    r.sim.hit(a, b, verbHit('shock', 20, { statuses: [[Status.Shocked, 0.4]] }));
    const first = r.seen.hit.find((h) => h.victim === b.id && h.damage > 0)!;
    expect(first.reaction).toBe('arc');
    expect(first.damage).toBe(30);
    expect(first.flags & HitFlag.Reaction).toBeTruthy();
    expect(b.statuses[Status.Shocked].until).toBeCloseTo(r.sim.time + 0.6, 6);
    expect(near.hp).toBe(300 - 15);
    expect(r.sim.hasStatus(near, Status.Shocked)).toBe(true);
    expect(dry.hp).toBe(300);
    expect(far.hp).toBe(300);
    expect(r.seen.cue.filter((c) => c.name === 'chem.arc').length).toBe(1);
    // the jump carries no verb: it does not arc again
    expect(r.seen.hit.filter((h) => h.reaction === 'arc').length).toBe(1);
  });

  it('Arc adds a short shock even when the hit carried none', () => {
    const { r, a, b } = duel();
    give(r, a, b, Status.Soaked, 6);
    r.sim.hit(a, b, verbHit('shock', 10));
    expect(b.statuses[Status.Shocked].until).toBeCloseTo(r.sim.time + 0.6, 6);
  });

  it('Burning and Soaked cancel each other as statuses', () => {
    const { r, a, b } = duel();
    give(r, a, b, Status.Burning, 5);
    give(r, a, b, Status.Soaked, 5);
    expect(r.sim.hasStatus(b, Status.Burning)).toBe(false);
    expect(r.sim.hasStatus(b, Status.Soaked)).toBe(false);
    give(r, a, b, Status.Soaked, 5);
    give(r, a, b, Status.Burning, 5);
    expect(r.sim.hasStatus(b, Status.Burning)).toBe(false);
    expect(r.sim.hasStatus(b, Status.Soaked)).toBe(false);
  });

  it('Burning hurts over time and credits whoever lit it', () => {
    const { r, a, b } = duel();
    give(r, a, b, Status.Burning, 2, 10);
    r.run(2.2);
    expect(b.hp).toBeCloseTo(300 - 20, 0);
    expect(b.stats.burnTime).toBeCloseTo(2, 1);
    expect(b.lastAttacker).toBe(a.id);
    const burns = r.seen.hit.filter((h) => h.victim === b.id && h.flags & HitFlag.World);
    expect(burns.length).toBeGreaterThanOrEqual(3); // announced in batches, not every tick
    expect(burns.length).toBeLessThanOrEqual(6);
    expect(burns.reduce((s, h) => s + h.damage, 0)).toBeCloseTo(20, 0);
    expect(burns[0].element).toBe('fire');
  });

  it('a Soaked attacker\'s fire is weakened', () => {
    const { r, a, b } = duel();
    r.sim.addStatus(a, a, Status.Soaked, 5);
    r.sim.hit(a, b, verbHit('heat', 20));
    expect(b.hp).toBeCloseTo(300 - 14, 6);
    r.sim.hit(a, b, verbHit('impact', 20));
    expect(b.hp).toBeCloseTo(300 - 34, 6);
  });

  it('heat in the air dries Soaked sooner', () => {
    const { r, a } = duel();
    r.sim.env.heat = 1;
    r.sim.addStatus(a, a, Status.Soaked, 4);
    expect(a.statuses[Status.Soaked].until).toBeCloseTo(r.sim.time + 2, 6);
  });
});

describe('verb against entities and the world', () => {
  it('a HEAT projectile meeting a water zone: both end in a steam cloud', () => {
    const { r, a, b } = duel();
    r.place(b, 0, -20);
    const pond = r.sim.spawnZone(b, 'test.pond', v3(0, 0, -8));
    const bolt = r.sim.spawnProjectile(a, 'test.bolt');
    r.run(0.5);
    expect(bolt.alive).toBe(false);
    expect(pond.alive).toBe(false);
    expect(r.seen.entityRemove.filter((e) => e.reason === 'reaction').length).toBe(2);
    const steam = r.sim.zoneList.filter((z) => z.arch === 'chem.steam');
    expect(steam.length).toBe(1);
    expect(steam[0].pos.z).toBeLessThan(-4);
    expect(b.hp).toBe(300); // it never arrived
  });

  it('a HEAT projectile meeting a WET projectile: both end in steam', () => {
    const { r, a } = duel();
    const c = r.add('test.brawler', { pos: v3(0, 0, -24), yaw: Math.PI });
    const b = r.sim.fighters.get(2)!;
    r.place(b, 30, 30);
    const fire = r.sim.spawnProjectile(a, 'test.bolt');
    const water = r.sim.spawnProjectile(c, 'test.water');
    r.run(1);
    expect(fire.alive).toBe(false);
    expect(water.alive).toBe(false);
    expect(a.hp).toBe(100);
    expect(c.hp).toBe(100);
    expect(r.sim.zoneList.filter((z) => z.arch === 'chem.steam').length).toBe(1);
    expect(r.sim.wetProjectiles).toBe(0);
    expect(r.sim.heatProjectiles).toBe(0);
  });

  it('GUST blows clouds away: by projectile and by area', () => {
    const { r, a, b } = duel();
    r.place(b, 0, -30);
    const cloud = r.sim.spawnZone(b, 'test.cloud', v3(0, 0, -10));
    expect(r.sim.obscured(r.sim.chest(a), r.sim.chest(b))).toBe(true);
    const gust = r.sim.spawnProjectile(a, 'test.gust');
    r.run(0.6);
    expect(cloud.alive).toBe(false);
    expect(gust.alive).toBe(true); // the gust carries on
    expect(r.seen.cue.some((c) => c.name === 'chem.clear')).toBe(true);
    expect(r.sim.obscured(r.sim.chest(a), r.sim.chest(b))).toBe(false);

    const cloud2 = r.sim.spawnZone(b, 'test.cloud', v3(20, 0, 0));
    const pond = r.sim.spawnZone(b, 'test.pond', v3(20, 0, 2));
    r.sim.hitSphere(a, v3(18, 1, 0), 3, verbHit('gust', 0));
    expect(cloud2.alive).toBe(false);
    expect(pond.alive).toBe(true); // water is not blown away
  });

  it('GUST stretches a fire zone downwind (Flashfire)', () => {
    const { r, a, b } = duel();
    r.place(b, 0, -40.5 + 60); // out of the way
    const fire = r.sim.spawnZone(b, 'test.fire', v3(0, 0, -8));
    r.sim.spawnProjectile(a, 'test.gust');
    r.run(0.6);
    expect(fire.alive).toBe(true);
    const tongues = r.sim.zoneList.filter((z) => z.arch === 'chem.fire');
    expect(tongues.length).toBe(2);
    expect(tongues.map((z) => Math.round(z.pos.z * 10) / 10).sort((x, y) => x - y)).toEqual([-13.2, -10.6]);
    expect(r.seen.cue.filter((c) => c.name === 'chem.flashfire').length).toBe(1); // one tongue per gust
  });

  it('WET on an earth construct: Slump, double damage for 6 s, and mud when it falls', () => {
    const { r, a, b } = duel();
    r.place(b, 0, -14);
    const wall = r.sim.spawnConstruct(b, 'test.wall', v3(0, 0, -7))!;
    expect(wall).not.toBeNull();
    r.run(0.5);
    r.sim.spawnProjectile(a, 'test.water');
    r.run(0.5);
    expect(wall.hp).toBe(100 - 12); // 6, doubled by the slump it started
    expect(wall.slumpUntil).toBeGreaterThan(r.sim.time + 5);
    expect(r.seen.cue.some((c) => c.name === 'chem.slump')).toBe(true);
    r.sim.spawnProjectile(a, 'test.pebble');
    r.run(0.5);
    expect(wall.hp).toBe(88 - 20);
    r.run(6);
    r.sim.spawnProjectile(a, 'test.pebble');
    r.run(0.5);
    expect(wall.hp).toBe(68 - 10); // dried out
    r.sim.damageConstruct(a, wall, 1, 'wet');
    r.sim.damageConstruct(a, wall, 100, 'impact');
    expect(wall.alive).toBe(false);
    const mud = r.sim.zoneList.filter((z) => z.arch === 'chem.mud');
    expect(mud.length).toBe(1);
    expect(mud[0].def.speedMul).toBe(0.6);
  });

  it('HEAT melts ice ×3 and IMPACT cracks it ×1.5', () => {
    const { r, a, b } = duel();
    const ice = r.sim.spawnConstruct(b, 'chem.ice', v3(POOL.x, 0, POOL.z))!;
    expect(ice.hp).toBe(60);
    r.sim.damageConstruct(a, ice, 10, 'heat');
    expect(ice.hp).toBe(30);
    r.sim.damageConstruct(a, ice, 10, 'impact');
    expect(ice.hp).toBe(15);
    r.sim.damageConstruct(a, ice, 10, 'none');
    expect(ice.hp).toBe(5);
  });

  it('COLD over open water lays an ice sheet you can stand on', () => {
    const { r, a } = duel();
    r.sim.hitSphere(a, v3(POOL.x, 0.2, POOL.z), 2, verbHit('cold', 5));
    const ice = r.sim.constructList.filter((c) => c.arch === 'chem.ice');
    expect(ice.length).toBe(1);
    expect(ice[0].pos.x).toBe(POOL.x);
    expect(r.seen.cue.some((c) => c.name === 'chem.freeze')).toBe(true);
    r.sim.hitSphere(a, v3(POOL.x + 1, 0.2, POOL.z), 2, verbHit('cold', 5));
    expect(r.sim.constructList.filter((c) => c.arch === 'chem.ice').length).toBe(1); // not stacked
    r.run(0.5);
    r.place(a, POOL.x, POOL.z, 1.5);
    r.run(1);
    expect(a.body.grounded).toBe(true);
    expect(a.body.pos.y).toBeCloseTo(0.06, 1); // on the sheet, not in the water
    expect(a.body.swimming).toBe(false);
    expect(a.body.stats.tractionMul).toBeCloseTo(0.15, 6); // and it is slippery
    // COLD over dry ground does nothing
    r.sim.hitSphere(a, v3(0, 0.2, 30), 2, verbHit('cold', 5));
    expect(r.sim.constructList.filter((c) => c.arch === 'chem.ice').length).toBe(1);
  });

  it('a COLD projectile freezes the water where it lands; a HEAT one boils it', () => {
    const { r, a } = duel();
    r.place(a, 37, 0);
    face(a, -Math.PI / 2, -0.3); // looking east and down, into the pool
    const frost = r.sim.spawnProjectile(a, 'test.frost');
    r.run(0.6);
    expect(frost.alive).toBe(false);
    const ice = r.sim.constructList.filter((c) => c.arch === 'chem.ice');
    expect(ice.length).toBe(1);
    expect(ice[0].pos.x).toBeGreaterThanOrEqual(40);

    r.place(a, 37, 8);
    face(a, -Math.PI / 2, -0.3);
    const bolt = r.sim.spawnProjectile(a, 'test.bolt');
    r.run(0.6);
    expect(bolt.alive).toBe(false);
    const steam = r.sim.zoneList.filter((z) => z.arch === 'chem.steam');
    expect(steam.length).toBe(1);
    expect(steam[0].pos.y).toBeCloseTo(POOL.level, 3);
  });

  it('Wildfire: HEAT lights grass, not rock, and not in the rain', () => {
    const { r, a } = duel();
    r.place(a, GRASS.x, GRASS.z);
    face(a, 0, -0.4);
    r.sim.spawnProjectile(a, 'test.bolt');
    r.run(0.5);
    const fires = r.sim.zoneList.filter((z) => z.arch === 'chem.fire');
    expect(fires.length).toBe(1);
    expect(r.seen.cue.some((c) => c.name === 'chem.wildfire')).toBe(true);
    // it burns whoever stands in it (but not the one who lit it)
    const foe = r.add('dummy', { pos: v3(fires[0].pos.x, 0, fires[0].pos.z) });
    r.run(1.2);
    expect(foe.hp).toBeLessThan(300);
    expect(r.sim.hasStatus(foe, Status.Burning)).toBe(true);

    r.place(a, 0, 0);
    face(a, 0, -0.4);
    r.sim.spawnProjectile(a, 'test.bolt');
    r.run(0.5);
    expect(r.sim.zoneList.filter((z) => z.arch === 'chem.fire').length).toBe(1); // rock does not burn

    r.sim.env.rain = 1;
    r.place(a, GRASS.x + 10, GRASS.z);
    face(a, 0, -0.4);
    r.sim.spawnProjectile(a, 'test.bolt');
    r.run(0.5);
    expect(r.sim.zoneList.filter((z) => z.arch === 'chem.fire').length).toBe(1);
  });

  it('Gritstorm: GUST off sand raises a blinding dust cloud', () => {
    const { r, a } = duel();
    r.place(a, SAND.x, SAND.z);
    face(a, 0, -0.4);
    r.sim.spawnProjectile(a, 'test.gust');
    r.run(0.5);
    const dust = r.sim.zoneList.filter((z) => z.arch === 'chem.dust');
    expect(dust.length).toBe(1);
    const foe = r.add('dummy', { pos: v3(dust[0].pos.x, 0, dust[0].pos.z) });
    r.step(2);
    expect(r.sim.hasStatus(foe, Status.Blinded)).toBe(true);
    expect(r.sim.hasStatus(a, Status.Blinded)).toBe(false);
  });

  it('steam hides what is behind it and a gust clears it', () => {
    const { r, a, b } = duel();
    r.place(b, 0, -12);
    give(r, a, b, Status.Soaked, 6);
    r.sim.hit(a, b, verbHit('heat', 5));
    r.run(0.6);
    expect(r.sim.obscured(r.sim.chest(a), r.sim.chest(b))).toBe(true);
    expect(r.sim.lineOfSight(r.sim.chest(a), r.sim.chest(b))).toBe(true); // it is not solid
    r.sim.hitCone(a, 14, 0.4, verbHit('gust', 0));
    expect(r.sim.zoneList.some((z) => z.alive && z.arch === 'chem.steam')).toBe(false);
  });
});
