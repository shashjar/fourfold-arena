// The action state machine, Breath, guard, Turn, dodge frames and the hit pipeline.

import { describe, expect, it } from 'vitest';
import { v3 } from '../src/core/math';
import { HitFlag, hitSpec, Status, TUNING, type HitSpec } from '../src/sim';
import { MoveMode } from '../src/sim/physics';
import { DT, face, makeRig, type Rig } from './helpers/harness';
import { kitLog, landed } from './helpers/kit';

/** Ticks until the kit log reaches `n` entries (at most `max`). */
function ticksUntilLog(r: Rig, n: number, max = 600): number {
  for (let i = 1; i <= max; i++) {
    r.step();
    if (kitLog.length >= n) return i;
  }
  return -1;
}

/** Attacker at the origin looking down −Z at a victim 2.5 m away who looks back. */
function duel(attacker = 'test.brawler', victim = 'dummy', dist = 2.5) {
  const r = makeRig();
  const a = r.add(attacker, { pos: v3(0, 0, 0), yaw: 0 });
  const b = r.add(victim, { pos: v3(0, 0, -dist), yaw: Math.PI });
  return { r, a, b };
}

const PLAIN: HitSpec = hitSpec(20, 'none', 'neutral');

// ---------------------------------------------------------------------------
describe('strike chain', () => {
  it('a click throws the strike after exactly its wind-up, with no added delay', () => {
    const { r, a, b } = duel();
    r.tap(a, 'strike'); // tick 1 of the 0.1 s wind-up
    expect(a.action?.phase).toBe('windup');
    expect(kitLog).toEqual([]);
    r.step(4);
    expect(kitLog).toEqual([]);
    r.step(1); // sixth tick: 0.1 s
    expect(kitLog).toEqual(['strike0']);
    expect(b.hp).toBe(290);
    expect(a.action?.phase).toBe('recover');
    const acts = r.seen.action.filter((e) => e.f === a);
    expect(acts.map((e) => e.phase)).toEqual(['windup', 'release']);
    expect(acts[0].pose).toBe('jabL');
    expect(r.net.ofType('act').map((e) => [e.ab, e.st, e.ph])).toEqual([
      ['brawler.strike', 0, 'windup'], ['brawler.strike', 0, 'release'],
    ]);
  });

  it('advances with each use and wraps around', () => {
    const { r, a, b } = duel();
    b.mods.knockTaken = 0; // stay in reach
    for (let i = 0; i < 4; i++) {
      r.tap(a, 'strike');
      r.run(0.55);
    }
    expect(kitLog).toEqual(['strike0', 'strike1', 'strike2', 'strike0']);
    expect(b.hp).toBe(300 - 10 - 10 - 14 - 10);
    expect(r.seen.action.filter((e) => e.phase === 'release').map((e) => e.pose)).toEqual(['jabL', 'jabR', 'kick', 'jabL']);
  });

  it('starts over after 0.9 s idle, and not before', () => {
    const { r, a } = duel();
    r.tap(a, 'strike');
    r.run(0.3); // strike 0 done (0.1 wind-up + 0.2 recovery)
    expect(a.action).toBeNull();
    r.run(0.8);
    expect(a.chain).toBe(1);
    r.tap(a, 'strike');
    r.run(0.4);
    expect(kitLog).toEqual(['strike0', 'strike1']);
    r.run(1.0);
    expect(a.chain).toBe(0);
    r.tap(a, 'strike');
    r.run(0.4);
    expect(kitLog).toEqual(['strike0', 'strike1', 'strike0']);
  });

  it('buffers a press made late in recovery and plays it the moment recovery ends', () => {
    const { r, a } = duel();
    r.tap(a, 'strike'); // tick 1
    r.step(11); // tick 12: 0.1 s into the 0.2 s recovery
    expect(kitLog).toEqual(['strike0']);
    r.tap(a, 'strike'); // tick 13: buffered
    expect(a.action?.phase).toBe('recover');
    // recovery ends at tick 18; the buffered strike winds up from tick 19 and lands 0.1 s later
    expect(ticksUntilLog(r, 2)).toBe(24 - 13);
    expect(kitLog).toEqual(['strike0', 'strike1']);
  });

  it('forgets a buffered press after TUNING.inputBuffer', () => {
    const { r, a } = duel();
    r.tap(a, 'strike'); r.run(0.4);
    r.tap(a, 'strike'); r.run(0.4);
    r.tap(a, 'strike'); // strike 2: 0.16 wind-up, 0.3 recovery
    r.step(10); // released at tick 10
    expect(kitLog.length).toBe(3);
    r.tap(a, 'strike'); // 0.28 s of recovery left: more than the 0.25 s buffer
    r.run(1);
    expect(kitLog.length).toBe(3);
  });
});

// ---------------------------------------------------------------------------
describe('click versus hold', () => {
  it('holding past the threshold abandons the strike and charges the heavy from the press', () => {
    const { r, a, b } = duel();
    r.hold(a, 'strike', 0.5);
    expect(a.action?.slot).toBe('heavy');
    expect(a.action?.phase).toBe('charge');
    expect(kitLog).toEqual([]); // the strike never came out
    r.step();
    expect(kitLog.length).toBe(1);
    const charge = Number(kitLog[0].split(':')[1]);
    expect(kitLog[0].startsWith('heavy:')).toBe(true);
    // held 0.5 s (+1 tick to see the button come up); 0.3 s is the minimum, 1.0 s is full
    expect(charge).toBeCloseTo((0.5 + DT - 0.3) / 0.7, 1);
    expect(b.hp).toBeCloseTo(300 - (20 + 20 * ((0.5 + DT - 0.3) / 0.7)), 0);
    const phases = r.seen.action.filter((e) => e.f === a).map((e) => `${e.ability.slot}:${e.phase}`);
    expect(phases).toEqual(['strike:windup', 'strike:cancel', 'heavy:windup', 'heavy:release']);
    expect(a.chain).toBe(0); // the abandoned strike did not advance the chain
  });

  it('converts at TUNING.heavyHoldThreshold', () => {
    const { r, a } = duel();
    r.press(a, 'strike');
    r.step(13); // 0.2167 s held
    expect(a.action?.slot).toBe('strike');
    r.step(1); // 0.2333 s
    expect(a.action?.slot).toBe('heavy');
    expect(a.action?.t).toBeCloseTo(14 * DT, 6); // the charge counts from the press
  });

  it('a hold let go before the heavy wind-up still releases at the minimum, uncharged', () => {
    const { r, a, b } = duel();
    r.hold(a, 'strike', 0.25);
    expect(kitLog).toEqual([]);
    const n = ticksUntilLog(r, 1);
    expect(kitLog).toEqual(['heavy:0.00']);
    expect((15 + n) * DT).toBeCloseTo(0.3, 2);
    expect(b.hp).toBe(280);
  });

  it('reaches full charge at hold.max and lets go by itself 0.6 s later', () => {
    const { r, a, b } = duel();
    r.press(a, 'strike');
    const n = ticksUntilLog(r, 1);
    expect(kitLog).toEqual(['heavy:1.00']);
    expect(n * DT).toBeCloseTo(1.0 + 0.6, 1);
    expect(b.hp).toBe(260);
    r.run(1);
    expect(kitLog.length).toBe(1); // still held: nothing new starts without a fresh press
  });

  it('a quick click on a strike with a very short wind-up is still a strike', () => {
    const { r, a } = duel('test.mage');
    r.tap(a, 'strike');
    expect(ticksUntilLog(r, 1)).toBe(2); // 0.05 s = 3 ticks from the press
    expect(kitLog).toEqual(['flick']);
  });

  it('a short-wind-up strike waits for the button, so a hold is always the heavy', () => {
    const { r, a } = duel('test.mage');
    r.press(a, 'strike');
    r.step(9); // 0.15 s: past the 0.05 s wind-up, under the threshold
    expect(kitLog).toEqual([]);
    r.release(a, 'strike');
    r.step();
    expect(kitLog).toEqual(['flick']); // let go under the threshold: the strike

    const d = duel('test.mage');
    d.r.hold(d.a, 'strike', 0.4);
    d.r.step();
    expect(kitLog.length).toBe(1);
    expect(kitLog[0].startsWith('orb:')).toBe(true); // held past it: only the heavy
  });

  it('throws the strike instead when the heavy is unavailable', () => {
    const { r, a } = duel('test.mage');
    r.hold(a, 'strike', 0.4);
    r.run(0.5);
    expect(kitLog.length).toBe(1); // orb, now on a 2 s cooldown
    r.hold(a, 'strike', 0.4);
    expect(kitLog).toContain('flick');
    expect(r.seen.denied.some((d) => d.slot === 'heavy' && d.why === 'cooldown')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('cooldowns, charges and costs', () => {
  it('pays cooldown and Breath at release and refuses until ready', () => {
    const { r, a } = duel();
    r.tap(a, 'signature');
    expect(a.slots.signature.charges).toBe(1); // winding up: nothing paid yet
    expect(a.breath).toBe(100);
    r.step(11);
    expect(kitLog).toEqual(['signature']);
    expect(a.slots.signature.charges).toBe(0);
    expect(a.breath).toBe(80);
    const readyAt = a.slots.signature.readyAt;
    expect(readyAt).toBeCloseTo(r.sim.time + 4, 1);
    r.run(1);
    r.tap(a, 'signature');
    expect(r.seen.denied.at(-1)).toMatchObject({ slot: 'signature', why: 'cooldown' });
    r.run(readyAt - r.sim.time + 0.05);
    expect(a.slots.signature.charges).toBe(1);
    expect(a.slots.signature.readyAt).toBe(0);
    r.tap(a, 'signature');
    r.run(0.3);
    expect(kitLog).toEqual(['signature', 'signature']);
  });

  it('stores charges and gives them back one cooldown at a time', () => {
    const { r, a } = duel();
    r.tap(a, 'tech1'); r.run(0.3);
    const firstRelease = r.sim.time - 0.3 + 0.1;
    r.tap(a, 'tech1'); r.run(0.3);
    expect(kitLog).toEqual(['tech1', 'tech1']);
    expect(a.slots.tech1.charges).toBe(0);
    r.tap(a, 'tech1');
    expect(r.seen.denied.at(-1)).toMatchObject({ slot: 'tech1', why: 'cooldown' });
    r.run(firstRelease + 3 - r.sim.time + 0.05);
    expect(a.slots.tech1.charges).toBe(1);
    r.run(3);
    expect(a.slots.tech1.charges).toBe(2);
    expect(a.slots.tech1.readyAt).toBe(0);
  });

  it('an interrupted wind-up costs nothing', () => {
    const { r, a } = duel();
    r.tap(a, 'signature');
    r.step(3);
    a.staggerUntil = r.sim.time + 0.5;
    r.step();
    expect(a.action).toBeNull();
    expect(r.seen.action.at(-1)).toMatchObject({ phase: 'cancel' });
    expect(a.slots.signature.charges).toBe(1);
    expect(a.breath).toBe(100);
    r.run(1);
    expect(kitLog).toEqual([]);
  });

  it('the ultimate needs a full meter, empties it, and its sustain keeps the fighter busy', () => {
    const { r, a, b } = duel();
    a.ult = 50;
    r.tap(a, 'ultimate');
    expect(r.seen.denied.at(-1)).toMatchObject({ slot: 'ultimate', why: 'ult' });
    r.step();
    a.ult = 100;
    r.tap(a, 'ultimate');
    r.run(0.3);
    expect(kitLog).toEqual(['ultimate']);
    expect(a.ult).toBeLessThan(10);
    expect(a.stats.ultsUsed).toBe(1);
    expect(a.action?.phase).toBe('sustain');
    expect(b.hp).toBe(250);
    r.tap(a, 'strike'); // busy: buffered, then forgotten
    r.run(0.5);
    expect(kitLog).toEqual(['ultimate']);
    r.run(0.6);
    expect(kitLog).toEqual(['ultimate', 'ultEnd:false']);
    expect(a.vars.ultTicks).toBeGreaterThanOrEqual(59);
    expect(a.vars.ultTicks).toBeLessThanOrEqual(61);
    expect(r.seen.action.some((e) => e.phase === 'sustainEnd')).toBe(true);
  });

  it('a stagger interrupts a sustain and tells the ability', () => {
    const { r, a } = duel();
    a.ult = 100;
    r.tap(a, 'ultimate');
    r.run(0.5);
    a.staggerUntil = r.sim.time + 0.3;
    r.step();
    expect(kitLog).toEqual(['ultimate', 'ultEnd:true']);
    expect(a.action).toBeNull();
  });

  it('refuses needsGround in the air and honours canUse', () => {
    const { r, a } = duel();
    r.sim.teleport(a, v3(0, 5, 0));
    r.step();
    expect(a.body.grounded).toBe(false);
    r.tap(a, 'tech2');
    expect(r.seen.denied.at(-1)).toMatchObject({ slot: 'tech2', why: 'ground' });

    const d = duel('test.mage');
    d.a.vars.locked = 1;
    d.r.tap(d.a, 'mobility');
    expect(d.r.seen.denied.at(-1)).toMatchObject({ slot: 'mobility' });
    d.r.run(0.5);
    expect(kitLog).toEqual([]);
    d.a.vars.locked = 0;
    d.r.tap(d.a, 'mobility');
    d.r.run(0.5);
    expect(kitLog).toEqual(['blinkStart', 'blink']);
  });

  it('Hushed locks signature, techniques and ultimate, not strikes or mobility', () => {
    const { r, a } = duel();
    a.ult = 100;
    r.sim.addStatus(a, a, Status.Hushed, 5);
    for (const b of ['signature', 'tech1', 'tech2', 'ultimate'] as const) {
      r.tap(a, b);
      expect(r.seen.denied.at(-1)).toMatchObject({ slot: b, why: 'hushed' });
    }
    r.tap(a, 'strike'); r.run(0.4);
    r.tap(a, 'mobility'); r.run(0.4);
    expect(kitLog).toEqual(['strike0', 'mobility']);
  });

  it('a multi-step ability outside the strike slot is one combo that pays once', () => {
    const { r, a } = duel('test.mage');
    r.tap(a, 'signature');
    r.run(1);
    expect(kitLog).toEqual(['combo0', 'combo1', 'combo2']);
    expect(a.slots.signature.charges).toBe(0);
    expect(a.breath).toBeGreaterThanOrEqual(70);
    expect(a.breath).toBeLessThan(80); // 30 once, a little regen since
    const steps = r.seen.action.filter((e) => e.phase === 'release').map((e) => e.step);
    expect(steps).toEqual([0, 1, 2]);
  });

  it('a channel ends when the button comes up, and moveMul 0 holds the fighter still', () => {
    const { r, a } = duel('test.mage');
    a.intent.move.moveY = 1;
    r.press(a, 'tech1');
    r.run(0.6);
    expect(kitLog).toEqual(['channel']);
    expect(a.action?.phase).toBe('sustain');
    const z = a.body.pos.z;
    r.run(0.2);
    expect(Math.abs(a.body.pos.z - z)).toBeLessThan(0.05);
    r.release(a, 'tech1');
    r.step();
    expect(kitLog).toEqual(['channel', 'channelEnd:false']);
    expect(a.vars.channel).toBeGreaterThan(40);
    r.run(0.5);
    expect(a.body.pos.z).toBeLessThan(z - 1); // free to walk again
  });

  it('a background sustain runs beside other actions', () => {
    const { r, a } = duel('test.mage');
    r.tap(a, 'tech2');
    r.run(0.3);
    expect(kitLog).toEqual(['buff']);
    expect(a.action).toBeNull(); // not busy
    r.tap(a, 'strike');
    r.run(0.3);
    expect(kitLog).toEqual(['buff', 'flick']);
    r.run(1.2);
    expect(kitLog).toEqual(['buff', 'flick', 'buffEnd:false']);
    expect(a.vars.buff).toBeGreaterThanOrEqual(89);
    expect(a.vars.buff).toBeLessThanOrEqual(91);
  });

  it('mobility may cut a strike recovery short; other abilities wait for it', () => {
    const { r, a } = duel();
    r.tap(a, 'strike');
    r.step(5);
    expect(a.action?.phase).toBe('recover');
    r.tap(a, 'mobility');
    r.step();
    expect(kitLog).toEqual(['strike0', 'mobility']);

    const d = duel();
    d.r.tap(d.a, 'strike');
    d.r.step(5);
    d.r.tap(d.a, 'signature'); // tick 7: buffered behind 0.2 s of recovery
    d.r.step(2);
    expect(d.a.action?.slot).toBe('strike');
    d.r.run(0.5);
    expect(kitLog).toEqual(['strike0', 'signature']);
  });

  it('no new action starts during a wind-up', () => {
    const { r, a } = duel();
    r.tap(a, 'signature'); // 0.2 s wind-up
    r.step(2);
    r.tap(a, 'mobility');
    r.step(2);
    expect(kitLog).toEqual([]); // the dash did not cut in
    r.run(1);
    expect(kitLog[0]).toBe('signature');
  });

  it('movement is never locked by recovery', () => {
    const { r, a } = duel('test.brawler', 'dummy', 20);
    r.tap(a, 'strike');
    r.step(5);
    expect(a.action?.phase).toBe('recover');
    const z = a.body.pos.z;
    a.intent.move.moveY = 1;
    r.step(10);
    expect(a.action?.phase).toBe('recover');
    expect(a.body.pos.z).toBeLessThan(z - 0.5);
  });

  it('Frozen, Shocked and staggered fighters cannot act; a late press is buffered', () => {
    const { r, a } = duel();
    r.sim.addStatus(a, a, Status.Shocked, 1);
    r.tap(a, 'strike');
    expect(r.seen.denied.at(-1)).toMatchObject({ slot: 'strike', why: 'stagger' });
    r.run(0.8); // 0.2 s of Shocked left
    r.tap(a, 'strike');
    expect(a.action).toBeNull();
    r.run(0.4);
    expect(kitLog).toEqual(['strike0']); // came out once the shock ended

    const d = duel();
    d.r.sim.addStatus(d.a, d.a, Status.Frozen, 1);
    d.r.tap(d.a, 'mobility');
    d.r.run(0.5);
    expect(kitLog).toEqual([]);
    expect(d.a.body.mode).toBe(MoveMode.Locked);
    d.r.run(0.6);
    expect(d.a.body.mode).toBe(MoveMode.Normal);
  });
});

// ---------------------------------------------------------------------------
describe('Breath', () => {
  it('strikes cost 5, heavies 25; regen waits 0.8 s then gives 30 per second', () => {
    const { r, a } = duel();
    r.tap(a, 'strike');
    r.step(5);
    expect(a.breath).toBe(95);
    const spentAt = r.sim.time;
    r.run(0.75);
    expect(a.breath).toBe(95);
    r.run(spentAt + 0.8 - r.sim.time);
    const b0 = a.breath;
    r.run(0.1);
    expect(a.breath - b0).toBeCloseTo(3, 0);
    r.run(1);
    expect(a.breath).toBe(100);

    r.hold(a, 'strike', 0.4);
    r.step();
    expect(a.breath).toBe(75);
  });

  it('abilities are refused without the Breath; strikes never are', () => {
    const { r, a } = duel();
    a.breath = 10;
    a.lastSpendAt = r.sim.time + 100; // no regen during this test
    r.tap(a, 'signature');
    expect(r.seen.denied.at(-1)).toMatchObject({ slot: 'signature', why: 'breath' });
    r.tap(a, 'strike');
    r.run(0.2);
    expect(kitLog).toEqual(['strike0']);
    expect(a.breath).toBe(5);
  });

  it('winded: at zero Breath a strike lands at 60%', () => {
    const { r, a, b } = duel();
    a.breath = 0;
    a.lastSpendAt = r.sim.time + 100;
    r.tap(a, 'strike');
    r.run(0.2);
    expect(b.hp).toBeCloseTo(300 - 10 * TUNING.windedStrikeMul, 6);
  });

  it('a winded projectile stays weak in flight', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    a.breath = 0;
    const prev = r.sim.releaseFighter;
    r.sim.releaseFighter = a; r.sim.releaseMul = TUNING.windedStrikeMul;
    const p = r.sim.spawnProjectile(a, 'test.pebble');
    r.sim.releaseFighter = prev; r.sim.releaseMul = 1;
    expect(p.damageMul).toBeCloseTo(0.6, 6);
    expect(r.net.ofType('sp')[0].dm).toBeCloseTo(0.6, 6);
  });
});

// ---------------------------------------------------------------------------
describe('guard', () => {
  /** B guards, facing A, with the Turn window already closed. */
  function guarded(victim = 'test.brawler') {
    const d = duel('test.brawler', victim);
    d.r.press(d.b, 'guard');
    d.r.run(0.4);
    expect(d.b.guarding).toBe(true);
    return d;
  }

  it('rises after TUNING.guardRaise', () => {
    const { r, b } = duel('test.brawler', 'test.brawler');
    r.press(b, 'guard');
    r.step(5);
    expect(b.guarding).toBe(false);
    r.step(2);
    expect(b.guarding).toBe(true);
    expect(r.seen.guard.map((g) => g.what)).toEqual(['up']);
    r.release(b, 'guard');
    r.step();
    expect(b.guarding).toBe(false);
    expect(r.seen.guard.map((g) => g.what)).toEqual(['up', 'down']);
  });

  it('removes 70% of a frontal hit and drains Breath for what it blocked', () => {
    const { r, a, b } = guarded();
    const breath = b.breath;
    r.sim.hit(a, b, PLAIN);
    const res = r.seen.hit.at(-1)!;
    expect(res.damage).toBeCloseTo(6, 6);
    expect(res.blocked).toBeCloseTo(14, 6);
    expect(res.flags & HitFlag.Blocked).toBeTruthy();
    expect(b.hp).toBeCloseTo(94, 6);
    expect(breath - b.breath).toBeCloseTo(14 * TUNING.guardDrainPerDamage, 6);
    expect(b.stats.blocked).toBeCloseTo(14, 6);
    expect(r.seen.guard.at(-1)!.what).toBe('block');
  });

  it('covers only the frontal arc (70° either side)', () => {
    const { r, a, b } = guarded();
    const hitFrom = (deg: number): number => {
      const before = b.hp;
      const rad = (deg * Math.PI) / 180;
      // B looks down +Z (yaw π); a blow arriving from `deg` off its facing travels the other way
      const from = v3(Math.sin(rad), 0, Math.cos(rad));
      r.sim.hit(a, b, hitSpec(10, 'none', 'neutral'), { dir: v3(-from.x, 0, -from.z) });
      return before - b.hp;
    };
    expect(hitFrom(0)).toBeCloseTo(3, 6);
    expect(hitFrom(60)).toBeCloseTo(3, 6);
    expect(hitFrom(-65)).toBeCloseTo(3, 6);
    expect(hitFrom(80)).toBeCloseTo(10, 6);
    expect(hitFrom(180)).toBeCloseTo(10, 6);
    expect(r.seen.hit.at(-1)!.flags & HitFlag.FromBehind).toBeTruthy();
  });

  it('holding it drains 8 Breath per second and stops regeneration', () => {
    const { r, b } = guarded();
    const b0 = b.breath;
    r.run(1);
    expect(b0 - b.breath).toBeCloseTo(TUNING.guardHoldDrain, 1);
  });

  it('breaks when a blocked hit empties Breath: 1.2 s stagger', () => {
    const { r, a, b } = guarded();
    b.breath = 5;
    r.sim.hit(a, b, PLAIN);
    const res = r.seen.hit.at(-1)!;
    expect(res.flags & HitFlag.GuardBroken).toBeTruthy();
    expect(res.damage).toBeCloseTo(6, 6); // this hit was still blocked
    expect(b.breath).toBe(0);
    expect(b.guarding).toBe(false);
    expect(b.staggerUntil).toBeCloseTo(r.sim.time + TUNING.guardBreakStagger, 6);
    expect(r.seen.guard.at(-1)!.what).toBe('break');
    r.run(0.5);
    expect(b.guarding).toBe(false); // still staggered although the button is down
  });

  it('guardBreak hits drain double', () => {
    const { r, a, b } = guarded();
    const b0 = b.breath;
    r.sim.hit(a, b, hitSpec(20, 'none', 'neutral', { guardBreak: true }));
    expect(b0 - b.breath).toBeCloseTo(14 * TUNING.guardDrainPerDamage * 2, 6);
  });

  it('unblockable hits ignore it', () => {
    const { r, a, b } = guarded();
    r.sim.hit(a, b, hitSpec(20, 'none', 'neutral', { unblockable: true }));
    expect(b.hp).toBe(80);
    expect(r.seen.hit.at(-1)!.flags & HitFlag.Blocked).toBeFalsy();
  });

  it('a blocked hit carries no statuses or chemistry and little knockback', () => {
    const { r, a, b } = guarded();
    r.sim.hit(a, b, hitSpec(10, 'heat', 'fire', { knock: 10, statuses: [[Status.Burning, 3]] }));
    expect(r.sim.hasStatus(b, Status.Burning)).toBe(false);
    expect(Math.hypot(b.body.vel.x, b.body.vel.z)).toBeCloseTo(10 * 0.3 * (1 + (1 - b.hp / b.maxHp)), 1);
  });

  it('a custom guard swallows projectiles whole and halves blows', () => {
    const { r, a, b } = guarded('test.mage');
    const p = r.sim.spawnProjectile(a, 'test.pebble');
    r.run(0.4);
    expect(p.alive).toBe(false);
    expect(b.hp).toBe(120);
    expect(kitLog).toContain('block:10.0');
    r.sim.hit(a, b, hitSpec(20, 'none', 'neutral', { melee: true }));
    expect(b.hp).toBe(110);
  });

  it('a tap that catches nothing is a whiff: 0.4 s lock-out', () => {
    const { r, b } = duel('test.brawler', 'test.brawler');
    r.tap(b, 'guard');
    r.step(13);
    expect(r.seen.guard.map((g) => g.what)).toEqual([]);
    r.step(2); // the 0.25 s window closes
    expect(r.seen.guard.map((g) => g.what)).toEqual(['whiff']);
    expect(b.slots.guard.readyAt).toBeCloseTo(r.sim.time + TUNING.turnWhiff, 1);
    r.tap(b, 'strike'); // locked out for longer than a press is remembered: lost
    r.step(11);
    expect(b.action).toBeNull();
    r.tap(b, 'strike'); // 0.2 s of lock left: remembered, and played when it ends
    r.step(6);
    expect(b.action).toBeNull();
    r.run(0.4);
    expect(kitLog).toEqual(['strike0']);
    expect(b.slots.guard.readyAt).toBe(0);
  });

  it('holding guard through the window is not a whiff', () => {
    const { r, b } = duel('test.brawler', 'test.brawler');
    r.hold(b, 'guard', 0.5);
    r.run(0.5);
    expect(r.seen.guard.map((g) => g.what)).toEqual(['up', 'down']);
    expect(b.slots.guard.readyAt).toBe(0);
  });

  it('slows movement while raised', () => {
    const { r, b } = duel('test.brawler', 'test.brawler', 30);
    b.intent.move.moveY = 1;
    r.run(1);
    const walk = Math.hypot(b.body.vel.x, b.body.vel.z);
    r.press(b, 'guard');
    r.run(1);
    expect(Math.hypot(b.body.vel.x, b.body.vel.z)).toBeCloseTo(walk * 0.55, 1);
  });
});

// ---------------------------------------------------------------------------
describe('Turn', () => {
  it('sends a projectile back as the victim\'s own, 30% faster, along the victim\'s aim', () => {
    const { r, a, b } = duel('test.brawler', 'test.brawler', 10);
    const p = r.sim.spawnProjectile(a, 'test.pebble');
    r.run(0.35);
    b.breath = 50;
    b.lastSpendAt = r.sim.time + 100; // no regeneration in this test
    const breath = b.breath;
    r.press(b, 'guard'); // inside the window when it arrives
    r.run(0.25);
    const res = r.seen.hit.find((h) => h.victim === b.id)!;
    expect(res.flags & HitFlag.Turned).toBeTruthy();
    expect(res.damage).toBe(0);
    expect(b.hp).toBe(100);
    expect(p.alive).toBe(false);
    expect(b.stats.turns).toBe(1);
    expect(r.seen.guard.some((g) => g.what === 'turn')).toBe(true);
    // 12 to try, 20 back, less a little held-guard drain
    expect(b.breath).toBeGreaterThan(breath - TUNING.turnBreath + TUNING.turnRefund - 3);
    expect(b.breath).toBeLessThanOrEqual(breath - TUNING.turnBreath + TUNING.turnRefund);
    const back = r.sim.projList.find((q) => q.alive && q.owner === b.id)!;
    expect(back).toBeDefined();
    expect(back.arch).toBe('test.pebble');
    expect(back.turns).toBe(1);
    expect(Math.hypot(back.vel.x, back.vel.y, back.vel.z)).toBeCloseTo(20 * TUNING.turnSpeedMul, 4);
    expect(back.vel.z).toBeGreaterThan(0); // B looks down +Z, toward A
    r.release(b, 'guard');
    r.run(0.6);
    expect(a.hp).toBe(90); // and it hits its sender
    expect(r.seen.guard.some((g) => g.what === 'whiff')).toBe(false);
  });

  it('staggers a melee attacker for 0.6 s instead', () => {
    const { r, a, b } = duel('test.brawler', 'test.mage');
    r.tap(a, 'strike');
    r.step(2);
    r.tap(b, 'guard');
    expect(ticksUntilLog(r, 1)).toBe(2); // the strike lands inside the window
    expect(kitLog).toContain('strike0');
    const res = r.seen.hit.at(-1)!;
    expect(res.flags & HitFlag.Turned).toBeTruthy();
    expect(res.stagger).toBe(0.6);
    expect(b.hp).toBe(120);
    expect(a.staggerUntil).toBeCloseTo(r.sim.time + 0.6, 6);
    expect(a.action).toBeNull();
    expect(kitLog).toContain(`turn:${a.id}`);
    r.tap(a, 'strike');
    expect(r.seen.denied.at(-1)).toMatchObject({ slot: 'strike', why: 'stagger' });
  });

  it('does not work from behind, on unblockable hits or on unturnable projectiles', () => {
    const { r, a, b } = duel('test.brawler', 'test.brawler');
    r.tap(b, 'guard');
    r.sim.hit(a, b, hitSpec(10, 'none', 'neutral'), { dir: v3(0, 0, 1) }); // arriving from behind B
    expect(b.hp).toBe(90);
    r.sim.hit(a, b, hitSpec(10, 'none', 'neutral', { unblockable: true }));
    expect(b.hp).toBe(80);
    r.run(1);

    const d = duel('test.brawler', 'test.brawler', 10);
    d.r.sim.spawnProjectile(d.a, 'test.unturnable'); // arrives after about 0.45 s
    d.r.run(0.28);
    d.r.press(d.b, 'guard'); // window open and guard up when it lands
    d.r.run(0.4);
    const res = d.r.seen.hit.find((h) => h.victim === d.b.id)!;
    expect(res.flags & HitFlag.Turned).toBeFalsy();
    expect(res.flags & HitFlag.Blocked).toBeTruthy(); // the raised guard still blocked it
    expect(d.r.sim.projList.some((q) => q.alive && q.owner === d.b.id)).toBe(false);
  });

  it('costs 12 Breath on the press and is refused below that, though the guard still rises', () => {
    const { r, a, b } = duel('test.brawler', 'test.brawler');
    r.press(b, 'guard');
    r.step();
    expect(b.breath).toBeCloseTo(100 - TUNING.turnBreath, 6);
    expect(b.turnUntil).toBeGreaterThan(r.sim.time);
    r.release(b, 'guard');
    r.run(2);

    b.breath = 8;
    b.lastSpendAt = r.sim.time + 100;
    r.press(b, 'guard');
    r.step();
    expect(b.turnUntil).toBe(0);
    r.sim.hit(a, b, PLAIN);
    expect(r.seen.hit.at(-1)!.flags & HitFlag.Turned).toBeFalsy();
    r.step(8);
    expect(b.guarding).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('dodge frames', () => {
  it('a dash with dodge frames makes hits miss until they run out', () => {
    const { r, a, b } = duel('test.brawler', 'test.brawler', 12);
    r.tap(b, 'mobility');
    expect(kitLog).toEqual(['mobility']);
    expect(b.dodgeUntil).toBeCloseTo(r.sim.time + 0.3, 6);
    r.sim.hit(a, b, PLAIN);
    expect(r.seen.hit.at(-1)!.flags & HitFlag.Dodged).toBeTruthy();
    expect(b.hp).toBe(100);
    r.run(0.35);
    r.sim.hit(a, b, PLAIN);
    expect(b.hp).toBe(80);
  });

  it('a claim made during the dodge is dodged even when it arrives after', () => {
    const { r, a, b } = duel('test.brawler', 'test.brawler', 12);
    r.tap(b, 'mobility');
    const during = r.sim.time + 0.1;
    r.run(0.5);
    const claim = { t: 'hit' as const, to: b.id, from: a.id, s: { ...PLAIN }, d: [0, 0, -1], p: [0, 1, 0], e: 0, ab: '' };
    r.sim.handleNet({ ...claim, tm: during }, 2);
    expect(r.seen.hit.at(-1)!.flags & HitFlag.Dodged).toBeTruthy();
    expect(b.hp).toBe(100);
    r.sim.handleNet({ ...claim, tm: r.sim.time }, 2);
    expect(b.hp).toBe(80);
  });

  it('the dash covers its distance and passes through the dodge', () => {
    const { r, b } = duel('test.brawler', 'test.brawler', 12);
    const z = b.body.pos.z;
    r.tap(b, 'mobility');
    r.run(0.25);
    expect(b.body.pos.z - z).toBeGreaterThan(5.5); // B faces +Z
    expect(b.body.pos.z - z).toBeLessThan(7.5);
    expect(r.seen.body.some((e) => e.what === 'dash')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('hit pipeline', () => {
  it('attacker side: Empowered, mods and the passive scale the hit', () => {
    const { r, a, b } = duel('test.mage', 'dummy');
    r.sim.hit(a, b, PLAIN);
    expect(b.hp).toBe(280);
    a.mods.damage = 1.5;
    r.sim.hit(a, b, PLAIN);
    expect(b.hp).toBe(250);
    a.mods.damage = 1;
    r.sim.addStatus(a, a, Status.Empowered, 5, 0.25);
    r.sim.hit(a, b, PLAIN);
    expect(b.hp).toBe(225);
    a.vars.amp = 1; // passive.outgoing doubles
    r.sim.hit(a, b, PLAIN);
    expect(b.hp).toBe(175);
    expect(PLAIN.damage).toBe(20); // the shared spec was never mutated
    expect(r.seen.hitSent.length).toBe(4);
    expect(landed.length).toBe(4); // passive.landed saw each result
    expect(landed[3].damage).toBe(50);
  });

  it('mods.knockDealt and mods.knockTaken scale knockback', () => {
    const { r, a, b } = duel();
    const push = hitSpec(0, 'none', 'neutral', { knock: 10 });
    r.sim.hit(a, b, push);
    expect(b.body.vel.z).toBeCloseTo(-10, 4);
    b.body.vel.z = 0;
    a.mods.knockDealt = 1.5;
    b.mods.knockTaken = 0.5;
    r.sim.hit(a, b, push);
    expect(b.body.vel.z).toBeCloseTo(-7.5, 4);
  });

  it('victim side: passive, Fortified, then shield, then health', () => {
    const { r, a, b } = duel('test.brawler', 'test.mage');
    b.vars.armor = 0.5;
    r.sim.addStatus(b, b, Status.Fortified, 5, 0.5);
    r.sim.addShield(b, b, 4);
    r.sim.hit(a, b, hitSpec(40, 'none', 'neutral'));
    const res = r.seen.hit.at(-1)!;
    expect(res.damage).toBeCloseTo(10, 6); // 40 → 20 (passive) → 10 (Fortified)
    expect(res.flags & HitFlag.Shielded).toBeTruthy();
    expect(b.shield).toBe(0);
    expect(b.hp).toBeCloseTo(120 - 6, 6);
  });

  it('stripShield removes the shield before damage', () => {
    const { r, a, b } = duel();
    r.sim.addShield(b, b, 50);
    r.sim.hit(a, b, hitSpec(10, 'none', 'neutral', { stripShield: true }));
    expect(b.shield).toBe(0);
    expect(b.hp).toBe(290);
  });

  it('shields decay after a few seconds', () => {
    const { r, b } = duel();
    r.sim.addShield(b, b, 30);
    r.run(2.5);
    expect(b.shield).toBe(30);
    r.run(2);
    expect(b.shield).toBeLessThan(20);
    r.run(3);
    expect(b.shield).toBe(0);
  });

  it('respects pvp and friendly-fire rules', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { team: 1 });
    const ally = r.add('dummy', { team: 1, pos: v3(2, 0, 0) });
    const foe = r.add('dummy', { team: 2, pos: v3(-2, 0, 0) });
    r.sim.hit(a, ally, PLAIN);
    expect(ally.hp).toBe(300);
    expect(r.seen.hitSent.length).toBe(0);
    r.sim.rules.friendlyFire = true;
    r.sim.hit(a, ally, PLAIN);
    expect(ally.hp).toBe(280);
    r.sim.rules.pvp = false;
    r.sim.hit(a, foe, PLAIN);
    expect(foe.hp).toBe(300);
    r.sim.rules.pvp = true;
    r.sim.hit(a, foe, PLAIN);
    expect(foe.hp).toBe(280);
    expect(r.sim.isEnemy(a, ally)).toBe(false);
    expect(r.sim.isEnemy(a, foe)).toBe(true);
  });

  it('a victim on a stricter client still refuses: pvp off answers Immune', () => {
    const { r, a, b } = duel();
    r.sim.rules.pvp = false;
    r.sim.handleNet({ t: 'hit', to: b.id, from: a.id, s: { ...PLAIN }, d: [0, 0, -1], p: [0, 1, 0], e: 0, ab: '', tm: r.sim.time }, 2);
    expect(r.seen.hit.at(-1)!.flags & HitFlag.Immune).toBeTruthy();
    expect(b.hp).toBe(300);
  });

  it('Invulnerable victims take nothing', () => {
    const { r, a, b } = duel();
    r.sim.addStatus(b, b, Status.Invulnerable, 1);
    r.sim.hit(a, b, hitSpec(20, 'heat', 'fire', { knock: 10, statuses: [[Status.Burning, 3]] }));
    expect(r.seen.hit.at(-1)!.flags & HitFlag.Immune).toBeTruthy();
    expect(b.hp).toBe(300);
    expect(r.sim.hasStatus(b, Status.Burning)).toBe(false);
    expect(b.body.vel.z).toBe(0);
  });

  it('knockback grows with missing health, up to double at zero', () => {
    const { r, a, b } = duel();
    const push = hitSpec(0, 'none', 'neutral', { knock: 10 });
    r.sim.hit(a, b, push);
    expect(b.body.vel.z).toBeCloseTo(-10, 4);
    b.body.vel.z = 0;
    b.hp = 150;
    r.sim.hit(a, b, push);
    expect(b.body.vel.z).toBeCloseTo(-15, 4);
    b.body.vel.z = 0;
    b.hp = 30;
    r.sim.hit(a, b, push);
    expect(b.body.vel.z).toBeCloseTo(-19, 4);
    b.body.vel.z = 0;
    r.sim.rules.knockback = 2;
    r.sim.hit(a, b, hitSpec(0, 'none', 'neutral', { knock: 5, knockUp: 3 }));
    expect(b.body.vel.z).toBeCloseTo(-19, 4);
    expect(b.body.vel.y).toBeCloseTo(3 * 1.9 * 2, 4);
  });

  it('a negative knock pulls toward the attacker', () => {
    const { r, a, b } = duel();
    r.sim.hit(a, b, hitSpec(0, 'none', 'neutral', { knock: -6 }));
    expect(b.body.vel.z).toBeCloseTo(6, 4);
  });

  it('knockback mode: health never drops, strain multiplies knockback', () => {
    const { r, a, b } = duel();
    r.sim.rules.damageMode = 'knockback';
    r.sim.hit(a, b, hitSpec(50, 'none', 'neutral', { knock: 10 }));
    expect(b.hp).toBe(300);
    expect(b.strain).toBe(50);
    expect(b.body.vel.z).toBeCloseTo(-15, 4);
    r.sim.hit(a, b, hitSpec(50, 'none', 'neutral'));
    expect(b.strain).toBe(100);
    expect(b.alive).toBe(true);
    r.sim.heal(a, b, 30); // healing eases strain here
    expect(b.strain).toBe(70);
  });

  it('Rooted fighters do not budge; Launched ones fly 25% further', () => {
    const { r, a, b } = duel();
    const push = hitSpec(0, 'none', 'neutral', { knock: 10 });
    r.sim.hit(a, b, hitSpec(0, 'none', 'neutral', { statuses: [[Status.Rooted, 1]] }));
    r.sim.hit(a, b, push);
    expect(b.body.vel.z).toBe(0);
    r.run(5.5); // root and its immunity pass
    r.sim.hit(a, b, hitSpec(0, 'none', 'neutral', { knockUp: 8, launch: true }));
    expect(r.sim.hasStatus(b, Status.Launched)).toBe(true);
    r.step(3);
    const vz = b.body.vel.z;
    r.sim.hit(a, b, push);
    expect(b.body.vel.z - vz).toBeCloseTo(-12.5, 3);
    r.run(2);
    expect(b.body.grounded).toBe(true);
    expect(r.sim.hasStatus(b, Status.Launched)).toBe(false); // ends on landing
  });

  it('charges the ultimate: 1% per 8 dealt, 1% per 16 taken', () => {
    const { r, a, b } = duel('test.brawler', 'test.brawler');
    const a0 = a.ult, b0 = b.ult;
    r.sim.hit(a, b, hitSpec(40, 'none', 'neutral'));
    expect(a.ult - a0).toBeCloseTo(5, 6);
    expect(b.ult - b0).toBeCloseTo(2.5, 6);
    r.sim.rules.ultRate = 2;
    r.sim.hit(a, b, hitSpec(40, 'none', 'neutral'));
    expect(a.ult - a0).toBeCloseTo(15, 6);
  });

  it('the meter also fills slowly by itself and announces when full', () => {
    const { r, a } = duel();
    const u0 = a.ult;
    r.run(10);
    expect(a.ult - u0).toBeCloseTo(3, 1);
    a.ult = 99.9;
    r.run(1);
    expect(a.ult).toBe(100);
    expect(r.seen.ultReady.filter((e) => e.f === a).length).toBe(1);
  });

  it('a hit result reports what happened', () => {
    const { r, a, b } = duel();
    r.sim.hit(a, b, hitSpec(12, 'impact', 'earth', { weight: 'heavy' }), { ability: 'x.y', point: v3(1, 2, 3) });
    const res = r.seen.hit.at(-1)!;
    expect(res).toMatchObject({ victim: b.id, attacker: a.id, damage: 12, hp: 288, element: 'earth', weight: 'heavy', ability: 'x.y' });
    expect(res.point).toEqual({ x: 1, y: 2, z: 3 });
    expect(res.dir.z).toBeCloseTo(-1, 6);
    expect(r.net.ofType('res').length).toBe(1);
    expect(a.stats.damageDealt).toBe(12);
    expect(b.stats.damageTaken).toBe(12);
  });
});

// ---------------------------------------------------------------------------
describe('KO and respawn', () => {
  it('zero health is a KO credited to the attacker; the fighter returns after the delay, protected', () => {
    const { r, a, b } = duel('test.brawler', 'test.brawler');
    r.sim.hit(a, b, hitSpec(150, 'none', 'neutral'), { ability: 'brawler.heavy' });
    expect(b.alive).toBe(false);
    expect(b.hp).toBe(0);
    expect(r.seen.hit.at(-1)!.flags & HitFlag.Killed).toBeTruthy();
    expect(r.seen.ko.length).toBe(1);
    expect(r.seen.ko[0]).toMatchObject({ cause: 'hit', ability: 'brawler.heavy' });
    expect(r.seen.ko[0].killer).toBe(a);
    expect(a.stats.kos).toBe(1);
    expect(b.stats.deaths).toBe(1);
    expect(b.body.mode).toBe(MoveMode.Ghost);
    expect(r.net.ofType('ko')[0]).toMatchObject({ v: b.id, k: a.id, cause: 'hit' });
    expect(b.respawnAt).toBeCloseTo(r.sim.time + TUNING.respawnDelay, 6);
    r.sim.hit(a, b, PLAIN); // the dead take no hits
    expect(r.seen.hit.length).toBe(1);

    r.run(TUNING.respawnDelay - 0.1);
    expect(b.alive).toBe(false);
    r.run(0.2);
    expect(b.alive).toBe(true);
    expect(b.hp).toBe(100);
    expect(b.breath).toBe(100);
    expect(b.body.mode).toBe(MoveMode.Normal);
    expect(r.seen.respawn.length).toBe(1);
    expect(r.net.ofType('spawn').length).toBe(1);
    // the world spawn farthest from the enemy at the origin... all four are 10 m away: any of them
    expect(Math.hypot(b.body.pos.x, b.body.pos.z)).toBeCloseTo(10, 3);
    expect(r.sim.hasStatus(b, Status.Invulnerable)).toBe(true);
    r.sim.hit(a, b, PLAIN);
    expect(b.hp).toBe(100);
    r.run(TUNING.respawnProtect + 0.1);
    expect(r.sim.hasStatus(b, Status.Invulnerable)).toBe(false);
  });

  it('attacking gives up respawn protection', () => {
    const { r, a } = duel('test.brawler', 'test.brawler');
    r.sim.respawn(a, v3(5, 0, 5), 0);
    expect(r.sim.hasStatus(a, Status.Invulnerable)).toBe(true);
    r.tap(a, 'strike');
    r.run(0.2);
    expect(r.sim.hasStatus(a, Status.Invulnerable)).toBe(false);
  });

  it('pickSpawn chooses the place; a negative delay leaves respawning to the mode', () => {
    const { r, a, b } = duel('test.brawler', 'test.brawler');
    r.sim.pickSpawn = () => ({ pos: v3(30, 0, 30), yaw: 1 });
    r.sim.kill(b, a.id, 'hit');
    r.run(TUNING.respawnDelay + 0.1);
    expect(b.body.pos.x).toBeCloseTo(30, 3);
    expect(b.body.yaw).toBeCloseTo(1, 6);

    r.sim.rules.respawnDelay = -1;
    r.sim.kill(b, -1, 'fall');
    expect(b.stats.selfKos).toBe(1);
    r.run(10);
    expect(b.alive).toBe(false);
    r.sim.respawn(b, v3(0, 0, 20), 0);
    expect(b.alive).toBe(true);
  });

  it('a KO ends sustains and clears statuses', () => {
    const { r, a, b } = duel('test.mage', 'test.brawler');
    r.tap(a, 'tech2');
    r.run(0.3);
    r.sim.addStatus(a, a, Status.Fortified, 9);
    r.sim.kill(a, b.id, 'hit');
    expect(kitLog).toEqual(['buff', 'buffEnd:true']);
    expect(r.sim.hasStatus(a, Status.Fortified)).toBe(false);
    expect(r.sim.hasStatus(a, Status.Hasted)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('hard control', () => {
  it('chains are capped at 1.5 s and followed by 4 s of immunity', () => {
    const { r, a, b } = duel();
    const t0 = r.sim.time;
    r.sim.hit(a, b, hitSpec(0, 'none', 'neutral', { statuses: [[Status.Frozen, 1]] }));
    expect(b.statuses[Status.Frozen].until).toBeCloseTo(t0 + 1, 6);
    r.run(0.8);
    r.sim.hit(a, b, hitSpec(0, 'none', 'neutral', { statuses: [[Status.Shocked, 1]] }));
    expect(b.statuses[Status.Shocked].until).toBeCloseTo(t0 + TUNING.hardCcMax, 6); // cut short by the cap
    r.run(0.75);
    expect(r.sim.hasStatus(b, Status.Shocked)).toBe(false);
    expect(b.ccImmuneUntil).toBeCloseTo(t0 + TUNING.hardCcMax + TUNING.hardCcImmunity, 1);
    r.sim.hit(a, b, hitSpec(0, 'none', 'neutral', { statuses: [[Status.Rooted, 1], [Status.Slowed, 2, 0.5]] }));
    expect(r.sim.hasStatus(b, Status.Rooted)).toBe(false); // immune
    expect(r.sim.hasStatus(b, Status.Slowed)).toBe(true); // soft control is not
    r.run(TUNING.hardCcImmunity);
    r.sim.hit(a, b, hitSpec(0, 'none', 'neutral', { statuses: [[Status.Rooted, 1]] }));
    expect(r.sim.hasStatus(b, Status.Rooted)).toBe(true);
  });

  it('Frozen holds the body still; Rooted stops the feet but not the hands', () => {
    const { r, a } = duel('test.brawler', 'dummy', 30);
    a.intent.move.moveY = 1;
    r.sim.addStatus(a, a, Status.Rooted, 1);
    r.run(0.3);
    const z = a.body.pos.z;
    r.tap(a, 'strike');
    r.run(0.3);
    expect(kitLog).toEqual(['strike0']);
    expect(a.body.pos.z).toBeCloseTo(z, 3);
    r.tap(a, 'mobility'); // a rooted fighter cannot dash
    r.run(0.3);
    expect(a.body.pos.z).toBeCloseTo(z, 3);
    r.run(0.5);
    expect(a.body.pos.z).toBeLessThan(z - 1);
  });

  it('slows stack multiplicatively; Hasted speeds movement and attacks', () => {
    const { r, a } = duel('test.brawler', 'dummy', 80);
    a.intent.move.moveY = 1;
    r.run(1);
    const walk = Math.hypot(a.body.vel.x, a.body.vel.z);
    r.sim.addStatus(a, a, Status.Chilled, 3, 0.25);
    r.sim.addStatus(a, a, Status.Slowed, 3, 0.5);
    r.run(1);
    expect(Math.hypot(a.body.vel.x, a.body.vel.z)).toBeCloseTo(walk * 0.75 * 0.5, 1);
    r.sim.clearStatus(a, Status.Chilled);
    r.sim.clearStatus(a, Status.Slowed);
    r.sim.addStatus(a, a, Status.Hasted, 3, 0.5);
    r.run(1);
    expect(Math.hypot(a.body.vel.x, a.body.vel.z)).toBeCloseTo(walk * 1.5, 1);
    a.intent.move.moveY = 0;
    r.tap(a, 'strike');
    expect(ticksUntilLog(r, 1)).toBe(3); // 0.1 s wind-up at 1.5× speed: 4 ticks from the press
  });
});

// ---------------------------------------------------------------------------
describe('fighters', () => {
  it('applies the definition: health, movement overrides, scale', () => {
    const r = makeRig();
    const g = r.add('test.giant');
    expect(g.maxHp).toBe(200);
    expect(g.body.stats.walkSpeed).toBe(4);
    expect(r.sim.chest(g).y).toBeCloseTo(1.8 * 0.6 * 1.5, 6);
    r.sim.setFighterDef(g.id, 'test.mage');
    expect(g.def.id).toBe('test.mage');
    expect(g.maxHp).toBe(120);
    expect(g.hp).toBe(120);
    expect(g.body.stats.walkSpeed).toBe(5.5);
    r.step();
    expect(r.sim.chest(g).y).toBeCloseTo(1.8 * 0.6, 6);
  });

  it('setFighterDef resets kit state', () => {
    const { r, a } = duel();
    r.tap(a, 'signature'); r.run(0.5);
    a.vars.something = 3;
    a.ult = 60;
    r.sim.setFighterDef(a.id, 'test.mage');
    expect(a.slots.signature.charges).toBe(1);
    expect(a.slots.signature.readyAt).toBe(0);
    expect(a.vars).toEqual({});
    expect(a.ult).toBe(0);
    expect(a.breath).toBe(100);
    r.tap(a, 'strike'); r.run(0.3);
    expect(kitLog.at(-1)).toBe('flick');
  });

  it('removeFighter takes its entities with it; localPlayer follows the human', () => {
    const r = makeRig();
    const a = r.add('test.brawler');
    const bot = r.add('dummy', { bot: true, pos: v3(20, 0, 0) });
    expect(r.sim.localPlayer).toBe(a);
    r.sim.spawnZone(a, 'test.cloud', v3(0, 0, 0));
    r.sim.spawnProjectile(a, 'test.slow');
    r.sim.spawnZone(bot, 'test.cloud', v3(20, 0, 0));
    expect(r.sim.entities.size).toBe(3);
    r.sim.removeFighter(a.id);
    expect(r.sim.entities.size).toBe(1);
    expect(r.sim.fighters.has(a.id)).toBe(false);
    expect(r.sim.localPlayer).toBeNull();
    r.step();
    expect(r.sim.zoneList.length).toBe(1);
  });

  it('resetFighter restores a clean state and can clear statistics', () => {
    const { r, a, b } = duel('test.brawler', 'test.brawler');
    r.sim.hit(a, b, hitSpec(40, 'heat', 'fire', { statuses: [[Status.Burning, 5]] }));
    r.tap(b, 'signature'); r.run(0.4);
    b.ult = 70;
    r.sim.resetFighter(b, true);
    expect(b.hp).toBe(100);
    expect(b.ult).toBe(0);
    expect(r.sim.hasStatus(b, Status.Burning)).toBe(false);
    expect(b.slots.signature.charges).toBe(1);
    expect(b.stats.damageTaken).toBe(0);
    expect(a.stats.damageDealt).toBeGreaterThan(0);
  });

  it('queries: eye, aim, muzzle, cone and sphere lookups', () => {
    const { r, a, b } = duel('test.brawler', 'dummy', 5);
    expect(r.sim.eye(a).y).toBeCloseTo(1.62, 2);
    expect(r.sim.aimDir(a)).toMatchObject({ x: -0, y: 0, z: -1 });
    const m = r.sim.muzzle(a, 1);
    expect(m.x).toBeCloseTo(0.3, 6); // right of a fighter looking down −Z is +X
    expect(m.z).toBeCloseTo(-0.5, 6);
    // stops at B's body: the eye-level ray meets the rounded top of the capsule
    expect(r.sim.aimPoint(a, 50).z).toBeCloseTo(-5 + Math.sqrt(0.4 * 0.4 - 0.22 * 0.22), 2);
    expect(r.sim.targetInCone(a, 8, 0.3)).toBe(b);
    expect(r.sim.targetInCone(a, 3, 0.3)).toBeNull();
    expect(r.sim.enemiesInCone(a, 8, 0.3)).toEqual([b]);
    face(a, Math.PI / 2);
    expect(r.sim.enemiesInCone(a, 8, 0.3)).toEqual([]);
    expect(r.sim.fightersInSphere(v3(0, 1, -5), 1).slice()).toEqual([b]);
    expect(r.sim.fightersInSphere(v3(0, 1, -2.5), 5).length).toBe(2);
    face(a, 0, -0.5);
    const g = r.sim.aimGround(a, 20);
    expect(g.y).toBeCloseTo(0, 3);
    expect(g.z).toBeCloseTo(-1.62 / Math.tan(0.5), 1);
    face(a, 0, 0.5); // looking at the sky: the ground at full reach
    expect(r.sim.aimGround(a, 20).z).toBeCloseTo(-20, 3);
  });

  it('line of sight is blocked by the world, hits behind walls do not land', () => {
    const r = makeRig();
    const a = r.add('test.brawler', { pos: v3(0, 0, -36) }); // 3.5 m in front of the stone wall at z = −40
    const b = r.add('dummy', { pos: v3(0, 0, -44), yaw: Math.PI });
    expect(r.sim.lineOfSight(r.sim.chest(a), r.sim.chest(b))).toBe(false);
    expect(r.sim.targetInCone(a, 20, 0.5)).toBeNull();
    expect(r.sim.hitSphere(a, v3(0, 1, -38), 10, PLAIN)).toBe(0);
    expect(r.sim.hitSphere(a, v3(0, 1, -38), 10, PLAIN, { los: false })).toBe(1);
    expect(r.sim.aimPoint(a, 50).z).toBeCloseTo(-39.5, 2);
  });
});
