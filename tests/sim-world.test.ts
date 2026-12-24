// World rules: lava, water, springs, rain, wind, ring-out, slams, regeneration, statistics and the clock.

import { describe, expect, it } from 'vitest';
import { v3 } from '../src/core/math';
import { HitFlag, hitSpec, Status, TUNING } from '../src/sim';
import { MoveMode } from '../src/sim/physics';
import { addTo, DT, face, makeRig, newSim, StubNet } from './helpers/harness';
import { CHASM, GEYSER, LAVA, makeTestWorld, POOL, SPRING, UPDRAFT } from './helpers/world';
import './helpers/kit';

describe('lava', () => {
  it('burns 25 a second, sets you alight and throws you back out', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    r.place(a, LAVA.x, LAVA.z);
    r.step();
    expect(a.hp).toBeCloseTo(100 - TUNING.lavaDps * DT, 6);
    expect(r.sim.hasStatus(a, Status.Burning)).toBe(true);
    expect(a.body.vel.y).toBeGreaterThan(TUNING.lavaBounce * 0.7);
    expect(r.seen.body.some((e) => e.what === 'lavaBounce')).toBe(true);
    let peak = -10;
    for (let i = 0; i < 40; i++) { r.step(); peak = Math.max(peak, a.body.pos.y); }
    expect(peak).toBeGreaterThan(LAVA.level + 0.3); // bounced clear of the surface
    const res = r.seen.hit.find((h) => h.victim === a.id)!;
    expect(res.flags & HitFlag.World).toBeTruthy();
    expect(res.attacker).toBe(-1);
    expect(res.element).toBe('fire');
    expect(a.stats.burnTime).toBeGreaterThan(0.5);
  });

  it('a KO in lava goes to whoever hit the victim in the last 10 s', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    const b = r.add('test.brawler', { pos: v3(0, 0, -3) });
    r.sim.hit(a, b, hitSpec(95, 'none', 'neutral'));
    r.run(1);
    r.place(b, LAVA.x, LAVA.z);
    r.run(2);
    expect(b.alive).toBe(false);
    expect(r.seen.ko[0]).toMatchObject({ cause: 'lava' });
    expect(r.seen.ko[0].killer).toBe(a);
    expect(a.stats.kos).toBe(1);
    expect(b.stats.selfKos).toBe(0);
    expect(r.net.ofType('ko')[0]).toMatchObject({ v: b.id, k: a.id, cause: 'lava' });
    const last = r.seen.hit.filter((h) => h.victim === b.id).at(-1)!;
    expect(last.flags & HitFlag.Killed).toBeTruthy();
  });

  it('with nobody to thank it is the victim\'s own doing', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    const b = r.add('test.brawler', { pos: v3(0, 0, -3) });
    r.sim.hit(a, b, hitSpec(90, 'none', 'neutral'));
    r.sim.rules.hpRegen = false;
    r.run(10.5); // the credit lapses
    r.place(b, LAVA.x, LAVA.z);
    r.run(2);
    expect(b.alive).toBe(false);
    expect(r.seen.ko[0].killer).toBeNull();
    expect(b.stats.selfKos).toBe(1);
    expect(a.stats.kos).toBe(0);
  });
});

describe('water', () => {
  it('swimming soaks you and puts out fire', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    r.sim.addStatus(a, a, Status.Burning, 8);
    r.place(a, POOL.x, POOL.z, 1);
    r.run(1.5);
    expect(a.body.swimming).toBe(true);
    expect(r.sim.hasStatus(a, Status.Soaked)).toBe(true);
    expect(r.sim.hasStatus(a, Status.Burning)).toBe(false);
    expect(a.stats.swimTime).toBeGreaterThan(0.5);
    expect(r.seen.body.some((e) => e.what === 'splash')).toBe(true);
    // out again: Soaked lasts a few seconds more
    r.place(a, 0, 0);
    r.run(3.5);
    expect(r.sim.hasStatus(a, Status.Soaked)).toBe(true);
    r.run(1);
    expect(r.sim.hasStatus(a, Status.Soaked)).toBe(false);
  });

  it('hot springs heal 6 a second', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    a.hp = 40;
    a.lastHurtAt = r.sim.time + 100; // natural regeneration out of the picture
    r.place(a, SPRING.x, SPRING.z);
    r.run(3);
    expect(a.hp).toBeCloseTo(40 + 18, 0);
    expect(r.sim.hasStatus(a, Status.Soaked)).toBe(true); // waist deep
    const heals = r.seen.heal.filter((h) => h.f === a);
    expect(heals.length).toBeGreaterThanOrEqual(5);
    expect(heals.length).toBeLessThanOrEqual(7);
    expect(heals[0].by).toBe(-1);
  });

  it('rain soaks whoever stands under the open sky', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    const b = r.add('test.brawler', { pos: v3(20, 0, 20) });
    expect(r.sim.spawnConstruct(b, 'test.slab', v3(20, 4, 20))).not.toBeNull(); // a roof over B
    r.sim.env.rain = 1;
    r.run(1);
    expect(r.sim.hasStatus(a, Status.Soaked)).toBe(true);
    expect(r.sim.hasStatus(b, Status.Soaked)).toBe(false);
    r.sim.env.rain = 0;
    r.run(2.5);
    expect(r.sim.hasStatus(a, Status.Soaked)).toBe(false);
  });
});

describe('wind', () => {
  it('an updraft lifts whoever stands in it', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    const b = r.add('test.brawler', { pos: v3(UPDRAFT.x + 6, 0, UPDRAFT.z) });
    r.place(a, UPDRAFT.x, UPDRAFT.z);
    r.run(1);
    expect(a.body.pos.y).toBeGreaterThan(4);
    expect(b.body.pos.y).toBeCloseTo(0, 3); // outside its radius
    expect(a.stats.airTime).toBeGreaterThan(0.8);
  });

  it('a geyser blows only during its active second', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    r.run(1.2 - r.sim.time); // past the first burst
    r.place(a, GEYSER.x, GEYSER.z);
    r.run(2.5);
    expect(a.body.pos.y).toBeCloseTo(0, 3);
    r.run(4.5 - r.sim.time);
    expect(a.body.pos.y).toBeGreaterThan(1);
  });

  it('strong wind in the air makes updrafts stronger', () => {
    const rise = (wind: number): number => {
      const r = makeRig();
      const a = r.add('test.brawler');
      r.sim.env.wind = wind;
      r.place(a, UPDRAFT.x, UPDRAFT.z);
      r.run(0.8);
      return a.body.pos.y;
    };
    expect(rise(1)).toBeGreaterThan(rise(0) * 1.2);
  });
});

describe('ring-out', () => {
  it('falling below koBelowY is a KO for the last attacker', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    const b = r.add('test.brawler', { pos: v3(0, 0, -3) });
    r.sim.rules.koBelowY = -20;
    r.sim.hit(a, b, hitSpec(5, 'none', 'neutral'));
    r.place(b, CHASM.x, CHASM.z, 0);
    r.run(3);
    expect(b.alive).toBe(false);
    expect(r.seen.ko[0]).toMatchObject({ cause: 'ringout' });
    expect(r.seen.ko[0].killer).toBe(a);
    expect(r.seen.ko[0].pos.y).toBeLessThan(-20);
    expect(a.stats.kos).toBe(1);
    // and the fighter comes back at a spawn, not in the pit
    r.run(TUNING.respawnDelay + 0.1);
    expect(b.alive).toBe(true);
    expect(b.body.pos.y).toBeCloseTo(0, 2);
  });

  it('a hit that knocks someone out of the arena earns the KO', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { pos: v3(140, 0, 0), yaw: -Math.PI / 2 });
    const b = r.add('test.brawler', { pos: v3(144, 0, 0) });
    r.sim.rules.koBelowY = -20;
    r.sim.rules.damageMode = 'knockback';
    b.strain = 150;
    r.sim.hit(a, b, hitSpec(10, 'impact', 'earth', { knock: 6, knockUp: 4 })); // ×2.6 at 160 strain
    r.run(4);
    expect(b.alive).toBe(false);
    expect(r.seen.ko[0].killer).toBe(a);
    expect(r.seen.ko[0].cause).toBe('ringout');
    r.run(TUNING.respawnDelay + 0.1);
    expect(b.alive).toBe(true);
    expect(b.strain).toBe(0); // strain starts over
  });

  it('jumping off alone is a self-KO', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    r.sim.rules.koBelowY = -20;
    r.place(a, CHASM.x, CHASM.z, 0);
    r.run(3);
    expect(a.alive).toBe(false);
    expect(r.seen.ko[0].killer).toBeNull();
    expect(a.stats.selfKos).toBe(1);
    expect(a.stats.deaths).toBe(1);
  });
});

describe('slam', () => {
  it('a knocked-back fighter who meets a wall fast takes 10 to 25', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { pos: v3(0, 0, -34) });
    const b = r.add('dummy', { pos: v3(0, 0, -37) });
    r.sim.hit(a, b, hitSpec(0, 'impact', 'earth', { knock: 30 }));
    r.run(0.5);
    const slam = r.seen.body.find((e) => e.what === 'slam')!;
    expect(slam).toBeDefined();
    expect(slam.power).toBeGreaterThan(TUNING.slamSpeed);
    const lost = 300 - b.hp;
    expect(lost).toBeGreaterThanOrEqual(10);
    expect(lost).toBeLessThanOrEqual(25);
    const res = r.seen.hit.find((h) => h.victim === b.id && h.flags & HitFlag.World)!;
    expect(res.attacker).toBe(a.id); // credited to whoever threw them
    expect(res.damage).toBeCloseTo(lost, 6);
  });

  it('a gentle shove, or running into a wall yourself, costs nothing', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { pos: v3(0, 0, -34) });
    const b = r.add('dummy', { pos: v3(0, 0, -37) });
    r.sim.hit(a, b, hitSpec(0, 'impact', 'earth', { knock: 8 }));
    a.intent.move.moveY = 1;
    a.intent.move.sprint = true;
    r.run(2);
    expect(b.hp).toBe(300);
    expect(a.hp).toBe(100);
    expect(r.seen.body.some((e) => e.what === 'slam')).toBe(false);
  });
});

describe('regeneration and rules', () => {
  it('health returns 12 a second after 6 s without damage', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    const b = r.add('test.brawler', { pos: v3(0, 0, -3) });
    r.sim.hit(a, b, hitSpec(60, 'none', 'neutral'));
    r.run(5.9);
    expect(b.hp).toBe(40);
    r.run(1.1);
    expect(b.hp).toBeCloseTo(40 + 12, 0);
    r.sim.hit(a, b, hitSpec(2, 'none', 'neutral')); // any damage restarts the wait
    const hp = b.hp;
    r.run(3);
    expect(b.hp).toBe(hp);
    r.sim.rules.hpRegen = false;
    r.run(6);
    expect(b.hp).toBe(hp);
  });

  it('mods.breathRegen scales Breath regeneration', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    a.breath = 0;
    a.mods.breathRegen = 2;
    r.run(1);
    expect(a.breath).toBeCloseTo(60, 0);
  });

  it('setTeam changes who is an enemy, entities included', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { team: 1 });
    const b = r.add('dummy', { team: 2, pos: v3(0, 0, -3) });
    const zone = r.sim.spawnZone(a, 'test.fire', v3(0, 0, -3));
    expect(r.sim.isEnemy(a, b)).toBe(true);
    r.sim.setTeam(b.id, 1);
    expect(r.sim.isEnemy(a, b)).toBe(false);
    r.run(1.2);
    expect(b.hp).toBe(300);
    r.sim.setTeam(a.id, 3);
    expect(zone.team).toBe(3);
    r.run(1);
    expect(b.hp).toBeLessThan(300);
    // team 0 is everyone for themselves
    r.sim.setTeam(a.id, 0);
    r.sim.setTeam(b.id, 0);
    expect(r.sim.isEnemy(a, b)).toBe(true);
    expect(r.sim.isEnemy(a, a)).toBe(false);
  });

  it('helpful statuses go to allies; harmful ones only through hits', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { team: 1 });
    const ally = r.add('test.brawler', { team: 1, pos: v3(2, 0, 0) });
    const foe = r.add('test.brawler', { team: 2, pos: v3(-2, 0, 0) });
    r.sim.addStatus(a, ally, Status.Hasted, 3, 0.3);
    r.sim.addStatus(a, ally, Status.Slowed, 3, 0.3);
    r.sim.addStatus(a, foe, Status.Hasted, 3, 0.3);
    r.sim.addStatus(a, foe, Status.Rooted, 3);
    expect(r.sim.hasStatus(ally, Status.Hasted)).toBe(true);
    expect(r.sim.hasStatus(ally, Status.Slowed)).toBe(false);
    expect(r.sim.hasStatus(foe, Status.Hasted)).toBe(false);
    expect(r.sim.hasStatus(foe, Status.Rooted)).toBe(false);
    r.sim.addStatus(a, a, Status.Slowed, 1, 0.5); // anything on yourself
    expect(r.sim.hasStatus(a, Status.Slowed)).toBe(true);
    const on = r.seen.status.filter((s) => s.on).map((s) => `${s.f.id}:${s.status}`);
    expect(on).toEqual([`${ally.id}:${Status.Hasted}`, `${a.id}:${Status.Slowed}`]);
    r.run(1.1);
    expect(r.seen.status.some((s) => !s.on && s.f === a && s.status === Status.Slowed)).toBe(true);
  });

  it('shields, healing and Breath helpers respect their limits', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    r.sim.addShield(a, a, 400);
    expect(a.shield).toBe(250);
    a.hp = 90;
    r.sim.heal(a, a, 50);
    expect(a.hp).toBe(100);
    expect(a.stats.healing).toBe(10);
    r.sim.spendBreath(a, 130);
    expect(a.breath).toBe(0);
    r.sim.addBreath(a, 500);
    expect(a.breath).toBe(100);
    r.sim.addUlt(a, 250);
    expect(a.ult).toBe(100);
  });

  it('adjustCooldown shortens or lengthens what is left', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    r.tap(a, 'signature');
    r.run(0.4);
    const ready = a.slots.signature.readyAt;
    r.sim.adjustCooldown(a, 'signature', -2);
    expect(a.slots.signature.readyAt).toBeCloseTo(ready - 2, 6);
    r.sim.adjustCooldown(a, 'signature', -10);
    r.step();
    expect(a.slots.signature.charges).toBe(1);
    r.sim.adjustCooldown(a, 'signature', 5); // ready: lengthening puts a use on cooldown
    expect(a.slots.signature.charges).toBe(0);
    expect(a.slots.signature.readyAt).toBeCloseTo(r.sim.time + 5, 6);
  });

  it('setMode with a duration returns to normal by itself; ghosts are not hit', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    const b = r.add('test.brawler', { pos: v3(0, 0, -3) });
    r.sim.setMode(b, MoveMode.Ghost, 0.5);
    r.sim.hit(a, b, hitSpec(20, 'none', 'neutral'));
    expect(r.seen.hit.length).toBe(0); // nothing to hit
    expect(r.sim.targetInCone(a, 8, 0.5)).toBeNull();
    // a claim from another client that arrives while it is a ghost is dodged
    r.sim.handleNet({ t: 'hit', to: b.id, from: a.id, s: hitSpec(20, 'none', 'neutral'), d: [0, 0, -1], p: [0, 1, -3], e: 0, ab: '', tm: r.sim.time }, 2);
    expect(r.seen.hit.at(-1)!.flags & HitFlag.Dodged).toBeTruthy();
    expect(b.hp).toBe(100);
    r.run(0.6);
    expect(b.body.mode).toBe(MoveMode.Normal);
    r.sim.hit(a, b, hitSpec(20, 'none', 'neutral'));
    expect(b.hp).toBe(80);
  });

  it('impulse moves the caster and can stagger', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    r.sim.impulse(a, v3(0, 8, -6));
    r.step();
    expect(a.body.grounded).toBe(false);
    expect(a.body.vel.z).toBeLessThan(-4);
    r.run(2);
    expect(a.body.pos.z).toBeLessThan(-3);
    expect(a.stats.airTime).toBeGreaterThan(0.4);
  });
});

describe('statistics', () => {
  it('distance, frozen time and the longest launch are counted', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    const b = r.add('test.brawler', { pos: v3(0, 0, -3) });
    a.intent.move.moveX = 1;
    r.run(2);
    a.intent.move.moveX = 0;
    expect(a.stats.distance).toBeGreaterThan(8);
    expect(a.stats.distance).toBeLessThan(13);
    r.sim.hit(a, b, hitSpec(0, 'none', 'neutral', { statuses: [[Status.Frozen, 1]] }));
    r.run(1.2);
    expect(b.stats.frozenTime).toBeCloseTo(1, 1);
    r.run(5);
    const from = b.body.pos.z;
    face(a, 0);
    r.place(a, 0, b.body.pos.z + 3);
    r.sim.hit(a, b, hitSpec(1, 'impact', 'earth', { knock: 14, knockUp: 7 }));
    r.run(3);
    expect(b.stats.longestLaunch).toBeGreaterThan(4);
    expect(Math.abs(b.stats.longestLaunch - Math.abs(b.body.pos.z - from))).toBeLessThan(1.5); // measured where the flight ended
  });
});

describe('the clock', () => {
  it('follows the session clock: snaps when far off, drifts gently otherwise', () => {
    const net = new StubNet();
    const sim = newSim(makeTestWorld(), net);
    net.t = 50;
    sim.step(DT);
    expect(sim.time).toBe(50); // first step: adopt it
    net.t = 50 + DT + 0.01; // 10 ms ahead of where the next tick lands
    sim.step(DT);
    expect(sim.time).toBeCloseTo(50 + DT + 0.001, 9); // closes the gap by 1 ms per tick
    net.t = 80; // far off: snap
    sim.step(DT);
    expect(sim.time).toBe(80);
    expect(sim.dt).toBe(DT);
    sim.step(0); // nothing happens without time
    expect(sim.time).toBe(80);
  });

  it('cooldowns and statuses are told in session time', () => {
    const net = new StubNet();
    const sim = newSim(makeTestWorld(), net);
    net.t = 1000;
    sim.step(DT);
    const a = addTo(sim, 'test.brawler', 1);
    sim.addStatus(a, a, Status.Hasted, 2);
    expect(a.statuses[Status.Hasted].until).toBeCloseTo(1002, 6);
  });
});
