// The kit helpers, the dummy, and robustness against bad input.

import { describe, expect, it, vi } from 'vitest';
import { v3 } from '../src/core/math';
import {
  along, chain, charged, fighterDef, flatAim, flatDir, forEachAllyInSphere, forEachEnemyInCone, forEachEnemyInSphere,
  groundAhead, hasFighter, hitSpec, inertAbility, lerpRange, rightOf, scaleHit, Status, step, strikeTarget,
  type SimNetEvent,
} from '../src/sim';
import { face, makeRig } from './helpers/harness';
import { JAB, kitLog } from './helpers/kit';
import { POOL } from './helpers/world';

describe('kit helpers', () => {
  it('hitSpec and scaleHit build plain data without touching the original', () => {
    const base = hitSpec(10, 'impact', 'earth', { knock: 4, knockUp: 2, statuses: [[Status.Slowed, 1, 0.3]] });
    expect(base).toEqual({ damage: 10, verb: 'impact', element: 'earth', knock: 4, knockUp: 2, statuses: [[Status.Slowed, 1, 0.3]] });
    const big = scaleHit(base, 2, 1.5);
    expect(big.damage).toBe(20);
    expect(big.knock).toBe(6);
    expect(big.knockUp).toBe(3);
    expect(base.damage).toBe(10);
    expect(scaleHit(hitSpec(5, 'none', 'air'), 3)).toEqual({ damage: 15, verb: 'none', element: 'air' });
    expect(JSON.parse(JSON.stringify(base))).toEqual(base); // crosses the network as it is
  });

  it('lerpRange reads a number or a [min, max] pair by charge', () => {
    expect(lerpRange(7, 0.5)).toBe(7);
    expect(lerpRange([10, 30], 0)).toBe(10);
    expect(lerpRange([10, 30], 0.25)).toBe(15);
    expect(lerpRange([10, 30], 2)).toBe(30);
    expect(lerpRange([10, 30], -1)).toBe(10);
  });

  it('chain and charged produce abilities in the right slots', () => {
    const c = chain({ id: 'k.jabs', name: 'Jabs', text: '', icon: 'fist' }, step(0.1, 0.2, 'jabL', () => {}), step(0.1, 0.2, 'jabR', () => {}));
    expect(c.slot).toBe('strike');
    expect(c.cooldown).toBe(0);
    expect(c.steps.length).toBe(2);
    expect(() => chain({ id: 'k.none', name: '', text: '', icon: 'fist' })).toThrow();
    const h = charged({ id: 'k.heavy', name: 'Heavy', text: '', icon: 'fist', min: 0.3, max: 1.1, recover: 0.4, pose: 'hook' }, () => {});
    expect(h.slot).toBe('heavy');
    expect(h.steps[0].windup).toBe(0.3);
    expect(h.hold).toEqual({ max: 1.1 });
    const sig = charged({ id: 'k.sig', name: 'Sig', text: '', icon: 'fist', min: 0.2, max: 1, recover: 0.3, pose: 'hook', slot: 'signature', cooldown: 6, breath: 20 }, () => {});
    expect(sig).toMatchObject({ slot: 'signature', cooldown: 6, breath: 20 });
    const inert = inertAbility('tech1', 'k.inert');
    expect(inert.slot).toBe('tech1');
    expect(inert.canUse!(null as never, null as never)).toBe(false);
  });

  it('directions: flatDir, rightOf, along, flatAim, groundAhead', () => {
    expect(flatDir(v3(3, 9, -4))).toEqual({ x: 0.6, y: 0, z: -0.8 });
    expect(flatDir(v3(0, 1, 0))).toEqual({ x: 0, y: 0, z: -1 });
    const right = rightOf(v3(0, 0, -1));
    expect(right.x).toBeCloseTo(1, 9); // looking down −Z, right is +X
    expect(right.z).toBeCloseTo(0, 9);
    expect(along(v3(1, 2, 3), v3(0, 0, -1), 5)).toEqual({ x: 1, y: 2, z: -2 });
    const r = makeRig();
    const a = r.add('test.brawler', { pos: v3(35, 0, 0) });
    face(a, -Math.PI / 2, -0.7); // east and steeply down
    const aim = flatAim(r.sim, a);
    expect(aim.x).toBeCloseTo(1, 6);
    expect(aim.y).toBe(0);
    expect(groundAhead(r.sim, a, 3)).toEqual({ x: 38, y: 0, z: expect.closeTo(0, 6) });
    expect(groundAhead(r.sim, a, 10).y).toBeCloseTo(-3, 6); // the pool floor
    expect(groundAhead(r.sim, a, 10).x).toBeCloseTo(POOL.x - 5, 6);
  });

  it('forEach… helpers visit enemies and allies and tolerate hits inside the loop', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { team: 1 });
    const ally = r.add('dummy', { team: 1, pos: v3(1.5, 0, -3) });
    const foe1 = r.add('dummy', { team: 2, pos: v3(0, 0, -3) });
    const foe2 = r.add('dummy', { team: 2, pos: v3(-1.5, 0, -4) });
    const seen: number[] = [];
    const n = forEachEnemyInCone(r.sim, a, 8, 0.6, (e, i) => {
      seen.push(e.id);
      r.sim.hitSphere(a, r.sim.chest(e), 1, hitSpec(5, 'none', 'neutral')); // re-enters the shared query arrays
      expect(i).toBe(seen.length - 1);
    });
    expect(n).toBe(2);
    expect(seen.sort()).toEqual([foe1.id, foe2.id]);
    expect(foe1.hp).toBe(295);
    expect(foe2.hp).toBe(295);
    expect(forEachEnemyInSphere(r.sim, a, v3(0, 1, -3), 2.5, () => {})).toBe(2);
    const allies: number[] = [];
    expect(forEachAllyInSphere(r.sim, a, v3(0, 1, -2), 6, (f) => { allies.push(f.id); })).toBe(1);
    expect(allies).toEqual([ally.id]); // not the caster, not the enemies
  });

  it('strikeTarget hits the enemy nearest the crosshair, or an enemy construct straight ahead', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    const left = r.add('dummy', { pos: v3(-1.2, 0, -2.2) });
    const centre = r.add('dummy', { pos: v3(0.1, 0, -2.6) });
    expect(strikeTarget(r.sim, a, 3, 0.6, JAB)).toBe(centre);
    expect(centre.hp).toBe(290);
    expect(left.hp).toBe(300);
    face(a, Math.PI);
    expect(strikeTarget(r.sim, a, 3, 0.6, JAB)).toBeNull();

    const theirs = r.sim.spawnConstruct(centre, 'test.wall', v3(0, 0, 3), { yaw: 0 })!;
    r.run(0.5);
    expect(strikeTarget(r.sim, a, 3, 0.6, JAB)).toBeNull();
    expect(theirs.hp).toBe(90);
    expect(strikeTarget(r.sim, a, 3, 0.6, hitSpec(10, 'impact', 'earth', { constructMul: 2 }))).toBeNull();
    expect(theirs.hp).toBe(70);
    r.sim.removeEntity(theirs);
    const mine = r.sim.spawnConstruct(a, 'test.wall', v3(0, 0, 3), { yaw: 0 })!;
    r.run(0.5);
    strikeTarget(r.sim, a, 3, 0.6, JAB);
    expect(mine.hp).toBe(100); // your own wall is not chipped by your fists
    r.place(a, 0, 20);
    strikeTarget(r.sim, a, 3, 0.6, JAB); // out of reach of anything
    expect(mine.hp).toBe(100);
  });

  it('a strike chain can break out of an enemy dome', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { pos: v3(20, 0, 20) });
    const b = r.add('dummy', { pos: v3(40, 0, 40) });
    const dome = r.sim.raiseConstruct(b, 'test.dome', v3(20, 0, 20), { life: 60 }, true)!;
    expect(dome).not.toBeNull();
    r.run(0.5);
    for (let i = 0; i < 30 && dome.alive; i++) { r.tap(a, 'strike'); r.run(0.5); }
    expect(dome.alive).toBe(false); // 200 health, ten or fourteen a blow
  });
});

describe('the dummy', () => {
  it('is registered, hidden, has 300 health and never acts', () => {
    expect(hasFighter('dummy')).toBe(true);
    const def = fighterDef('dummy');
    expect(def.hidden).toBe(true);
    expect(def.maxHp).toBe(300);
    const r = makeRig();
    const d = r.add('dummy');
    const foe = r.add('test.brawler', { pos: v3(0, 0, -2) });
    d.ult = 100;
    for (const b of ['strike', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'] as const) {
      r.tap(d, b);
      r.run(0.5);
    }
    r.hold(d, 'strike', 1);
    r.run(1);
    expect(d.action).toBeNull();
    expect(foe.hp).toBe(100);
    expect(r.net.ofType('act').length).toBe(0);
    expect(r.net.ofType('sp').length).toBe(0);
    // it can still guard, like anyone
    r.press(d, 'guard');
    r.run(0.3);
    expect(d.guarding).toBe(true);
  });
});

describe('robustness', () => {
  it('malformed network events are dropped without stopping the simulation', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const junk: unknown[] = [
      null, undefined, 7, 'x', {}, { t: 'nope' },
      { t: 'sp' }, { t: 'sp', id: 1, a: 'no.such', o: 1 }, { t: 'sp', id: 2, a: 'test.pebble', o: 99, p: 'x', d: null, c: NaN, dm: 'big' },
      { t: 'sz', id: 3, a: 'test.fire', o: 99, p: [NaN, 0, 0], r: -5, l: Infinity }, { t: 'sc', id: 4, a: 'test.wall', o: 99 },
      { t: 'rm', id: 2 }, { t: 'rm' },
      { t: 'hit', to: a.id }, { t: 'hit', to: a.id, from: 'me', s: { damage: 'lots', verb: 'banana', statuses: 5 }, d: [0, 0, 0], p: [] },
      { t: 'hit', to: a.id, from: 2, s: { damage: 5, verb: 'heat', element: 'fire', statuses: [[99, 1], [-1, 2], 'x', [Status.Burning, 'long']] } },
      { t: 'res' }, { t: 'res', r: { victim: 12345 } }, { t: 'res', r: { victim: a.id, hp: 'full', flags: null } },
      { t: 'cd', id: 4, dmg: -1 }, { t: 'chp', id: 4, hp: NaN }, { t: 'heal', to: a.id, amt: -5, sh: 'x' },
      { t: 'st', to: a.id, s: 999, dur: 5 }, { t: 'st', to: a.id, s: 1.5, dur: 5 }, { t: 'st', to: a.id, s: Status.Rooted, dur: 5 },
      { t: 'act', f: a.id }, { t: 'act', f: 99, ab: 5, ph: 'weird' }, { t: 'cue' }, { t: 'cue', c: { name: 5 } },
      { t: 'ko', v: 99 }, { t: 'ko', v: a.id, k: 'x' }, { t: 'spawn', f: 99 }, { t: 'guard', f: 99 },
    ];
    for (const ev of junk) expect(() => r.sim.handleNet(ev as SimNetEvent, 9)).not.toThrow();
    expect(() => r.run(1)).not.toThrow();
    quiet.mockRestore();
    expect(a.alive).toBe(true);
    // the usable parts of the two half-valid hits were applied: 5 fire damage and the one good status entry? no:
    // its duration was not a number, so nothing but the damage
    expect(a.hp).toBe(95);
    expect(r.sim.hasStatus(a, Status.Burning)).toBe(false);
    expect(Number.isFinite(a.body.pos.x + a.body.vel.x + a.breath + a.ult)).toBe(true);
    expect(Number.isFinite(a.hp)).toBe(true);
    expect(r.sim.hasStatus(a, Status.Rooted)).toBe(false); // harmful statuses only come through hits
    for (const e of r.sim.entities.values()) {
      expect(Number.isFinite(e.pos.x + e.pos.y + e.pos.z)).toBe(true);
    }
    // a status magnitude that is not a number never reaches the body
    r.sim.handleNet({
      t: 'hit', to: a.id, from: 2, s: { damage: 0, verb: 'none', element: 'neutral', statuses: [[Status.Slowed, 2, 'x' as never]], knock: Infinity },
      d: [0, 0, -1], p: [0, 1, 0], e: 0, ab: '', tm: r.sim.time,
    }, 9);
    a.intent.move.moveY = 1;
    r.run(0.5);
    a.intent.move.moveY = 0;
    expect(Number.isFinite(a.body.pos.z)).toBe(true);
    expect(a.body.pos.z).toBeLessThan(-0.5); // Slowed at its default strength, still walking
    r.run(2);
    // and the sim still works
    r.tap(a, 'strike');
    r.run(0.3);
    expect(kitLog).toContain('strike0');
  });

  it('a kit callback that throws does not take the simulation down', () => {
    const r = makeRig();
    const a = r.add('test.mage');
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const passive = a.def.passive;
    const tick = passive.tick;
    passive.tick = () => { throw new Error('kit bug'); };
    try {
      expect(() => r.run(0.2)).not.toThrow();
      expect(quiet).toHaveBeenCalled();
    } finally {
      passive.tick = tick;
      quiet.mockRestore();
    }
  });

  it('unknown fighters and archetypes are refused loudly at the call site', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    expect(() => r.add('no.such.fighter')).toThrow();
    expect(() => r.sim.spawnProjectile(a, 'no.such')).toThrow();
    expect(() => r.sim.spawnZone(a, 'no.such', v3())).toThrow();
    expect(() => r.sim.spawnConstruct(a, 'no.such', v3())).toThrow();
    expect(r.sim.fighters.size).toBe(1);
  });

  it('adding a fighter under an id already in use replaces the old one and its things', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    r.sim.spawnZone(a, 'test.cloud', v3(0, 0, 0));
    expect(() => r.sim.addFighter({ id: a.id, def: 'no.such', name: 'x', team: 0, isBot: false, local: true })).toThrow();
    expect(r.sim.fighters.get(a.id)).toBe(a); // a failed add changes nothing
    const again = r.sim.addFighter({ id: a.id, def: 'dummy', name: 'again', team: 0, isBot: false, local: true });
    expect(r.sim.fighters.size).toBe(1);
    expect(r.sim.fighters.get(a.id)).toBe(again);
    expect(again.def.id).toBe('dummy');
    expect(r.sim.entities.size).toBe(0);
    expect(() => r.run(0.2)).not.toThrow();
  });
});
