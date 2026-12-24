// Tamsin Okoro, "the Bottler": every slot against a dummy or a second fighter, the balance numbers, and the edges.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/kit';
import { DT, face, lookAt, makeCluster, makeRig, type Cluster, type Rig } from './helpers/harness';
import { CHASM, LAVA, POOL, WALL_Z } from './helpers/world';
import { v3 } from '../src/core/math';
import {
  allFighters, allProjectiles, allZones, defineFighter, fighterDef, hasFighter, hitSpec, HitFlag, Status, TUNING,
  type AbilityDef, type Fighter, type HitResult, type SimFighter, type Zone,
} from '../src/sim';
import { EMBER, GALE, loadedJar, STONE, TAMSIN, TIDE, UMBRELLA_HP, umbrellaHp } from '../src/sim/fighters/tamsin';

const JAR_ARCH = ['tamsin.jarTide', 'tamsin.jarEmber', 'tamsin.jarStone', 'tamsin.jarGale'];
const TRAP_ARCH = ['tamsin.trapTide', 'tamsin.trapEmber', 'tamsin.trapStone', 'tamsin.trapGale'];
const RACK_ARCH = ['tamsin.rackTide', 'tamsin.rackEmber', 'tamsin.rackStone', 'tamsin.rackGale'];
const BURST = ['tamsin.burstTide', 'tamsin.burstEmber', 'tamsin.burstStone', 'tamsin.burstGale'];
const HARD = [Status.Frozen, Status.Rooted, Status.Shocked, Status.Launched];

interface Stage { rig: Rig; t: SimFighter }

/** Tamsin at the origin looking down −Z, on team 1, with health regeneration off so that sums are exact. */
function stage(): Stage {
  const rig = makeRig();
  rig.sim.rules.hpRegen = false;
  const t = rig.add('tamsin', { team: 1 });
  rig.step(); // the passive's first tick sets up the rack and the umbrella
  return { rig, t };
}

const foe = (rig: Rig, x: number, z: number, def = 'dummy'): SimFighter => rig.add(def, { pos: v3(x, 0, z), team: 2 });

/** Tap the strike button every other tick. */
function mash(rig: Rig, f: Fighter, seconds: number, until?: () => boolean): number {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    f.intent.strike = i % 2 === 0;
    rig.step();
    if (until && until()) { f.intent.strike = false; return (i + 1) * DT; }
  }
  f.intent.strike = false;
  return seconds;
}

function load(rig: Rig, t: SimFighter, jar: number): void {
  for (let i = 0; i < 4 && loadedJar(t) !== jar; i++) { rig.tap(t, 'signature'); rig.run(0.35); }
  expect(loadedJar(t)).toBe(jar);
}

const hitsOn = (rig: Rig, v: Fighter): HitResult[] => rig.seen.hit.filter((h) => h.victim === v.id);
const cues = (rig: Rig, name: string) => rig.seen.cue.filter((c) => c.name === name);
const spawned = (rig: Rig, arch: string) => rig.seen.entitySpawn.filter((e) => e.arch === arch);
const dist2 = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Step for `seconds`, noting which statuses the fighter carried, for how long, and how high it went. */
function observe(rig: Rig, v: Fighter, seconds: number): { seen: Set<Status>; time: Map<Status, number>; maxY: number } {
  const seen = new Set<Status>();
  const time = new Map<Status, number>();
  let maxY = v.body.pos.y;
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    rig.step();
    maxY = Math.max(maxY, v.body.pos.y);
    for (let s = Status.Burning as number; s <= Status.Empowered; s++) {
      if (!rig.sim.hasStatus(v, s as Status)) continue;
      seen.add(s as Status);
      time.set(s as Status, (time.get(s as Status) ?? 0) + DT);
    }
  }
  return { seen, time, maxY };
}

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => { errors = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => {
  // the engine swallows exceptions from kit hooks and logs them: none may have happened
  expect(errors.mock.calls).toEqual([]);
  errors.mockRestore();
});

// ---------------------------------------------------------------------------

describe('Tamsin: definition', () => {
  it('is registered once, with her archetypes', () => {
    expect(hasFighter('tamsin')).toBe(true);
    expect(fighterDef('tamsin')).toBe(TAMSIN);
    expect(allFighters().filter((f) => f.id === 'tamsin')).toHaveLength(1);
    expect(() => defineFighter(TAMSIN)).toThrow();
    const projectiles = allProjectiles().map((p) => p.arch).filter((a) => a.startsWith('tamsin.')).sort();
    expect(projectiles).toEqual(['tamsin.slingPellet', ...JAR_ARCH, ...RACK_ARCH].sort());
    const zones = allZones().map((z) => z.arch).filter((a) => a.startsWith('tamsin.')).sort();
    expect(zones).toEqual([...TRAP_ARCH].sort());
  });

  it('carries the roster sheet', () => {
    expect(TAMSIN).toMatchObject({
      id: 'tamsin', name: 'Tamsin Okoro', title: 'the Bottler', faction: 'Concord', element: 'neutral', difficulty: 2, maxHp: 200,
      colors: [0x8e5bd9, 0x3ec1a1, 0xe8d8b0], quote: 'Two for one! Second one\'s in your face.',
    });
    expect(TAMSIN.role.length).toBeGreaterThan(3);
    expect(TAMSIN.school.length).toBeGreaterThan(3);
    expect(TAMSIN.bio.split('. ').length).toBe(2);
  });

  it('gives every ability a name, one sentence of text, an icon, poses and ai hints', () => {
    const slots = ['strike', 'heavy', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'] as const;
    for (const slot of slots) {
      const ab: AbilityDef = TAMSIN.abilities[slot];
      expect(ab.slot).toBe(slot);
      expect(ab.id).toMatch(/^tamsin\.[a-z][A-Za-z]+$/);
      expect(ab.name.length).toBeGreaterThan(2);
      expect(ab.text).toMatch(/^[A-Z].*\.$/);
      expect(ab.text.slice(0, -1)).not.toMatch(/[.!?] /);
      expect(ab.icon).toBeTruthy();
      expect(ab.steps.length).toBeGreaterThan(0);
      for (const st of ab.steps) expect(st.pose).toBeTruthy();
      expect(ab.ai).toBeDefined();
      const ai = ab.ai!;
      expect(ai.role).toBeTruthy();
      expect(ai.range).toHaveLength(2);
      expect(ai.range[1]).toBeGreaterThanOrEqual(ai.range[0]);
    }
    // the roster's hands: the right whirls the sling, the left handles the jars
    expect(TAMSIN.abilities.strike.steps.map((s) => s.pose)).toEqual(['whipR', 'whipR', 'whipR']);
    expect(TAMSIN.abilities.heavy.steps[0].pose).toBe('lob');
    expect(TAMSIN.abilities.tech2.steps[0].pose).toBe('drink');
    expect(TAMSIN.guard).toMatchObject({ name: 'Patent Umbrella', icon: 'umbrella' });
    expect(TAMSIN.guard.text.length).toBeGreaterThan(20);
    expect(TAMSIN.passive.name).toBe('Two for One');
    expect(TAMSIN.passive.text.length).toBeGreaterThan(20);
  });

  it('keeps to the rules every kit obeys', () => {
    const a = TAMSIN.abilities;
    expect(a.strike.steps.length).toBeGreaterThanOrEqual(2);
    expect(a.strike.steps.length).toBeLessThanOrEqual(4);
    for (const st of a.strike.steps) {
      expect(st.windup).toBeGreaterThanOrEqual(0.08);
      expect(st.windup).toBeLessThanOrEqual(0.2);
    }
    expect(a.strike.cooldown).toBe(0);
    expect(a.heavy.steps[0].windup).toBe(0.5); // the shortest shake
    expect(a.heavy.hold!.max).toBe(1.2);
    for (const slot of ['tech1', 'tech2'] as const) expect(a[slot].steps[0].windup).toBeGreaterThanOrEqual(0.28);
    expect(a.ultimate.steps[0].windup).toBeGreaterThanOrEqual(0.5);
    // Swap is the brief's one exception: instant, because it hurts nobody
    expect(a.signature.steps[0].windup).toBe(0);
    expect([a.signature.cooldown, a.tech1.cooldown, a.tech2.cooldown, a.mobility.cooldown]).toEqual([0.3, 8, 14, 9]);
    for (const p of allProjectiles().filter((d) => d.arch.startsWith('tamsin.'))) {
      const [lo, hi] = typeof p.speed === 'number' ? [p.speed, p.speed] : p.speed;
      expect(lo).toBeGreaterThanOrEqual(14);
      expect(hi).toBeLessThanOrEqual(55);
      for (const s of p.hit.statuses ?? []) if (HARD.includes(s[0])) expect(s[1]).toBeLessThanOrEqual(1.5);
      expect(p.hit.damage).toBeLessThanOrEqual(50);
    }
    for (const arch of JAR_ARCH) {
      const hit = allProjectiles().find((p) => p.arch === arch)!.hit;
      expect(hit).toMatchObject({ weight: 'heavy', guardBreak: true });
    }
    for (const arch of RACK_ARCH) expect(allProjectiles().find((p) => p.arch === arch)!.hit.weight).toBe('ult');
  });
});

// ---------------------------------------------------------------------------

describe('Tamsin: Sling (strike)', () => {
  it('snaps arcing pellets for 12, 12 and 18, five Breath each, and nudges the target away', () => {
    const { rig, t } = stage();
    const d = foe(rig, 0, -20);
    const dealt: number[] = [];
    for (let i = 0; i < 3; i++) {
      const breath = t.breath;
      rig.tap(t, 'strike');
      rig.run(0.2);
      expect(t.breath).toBeCloseTo(breath - TUNING.strikeBreath, 5);
      rig.run(0.55);
      dealt.push(hitsOn(rig, d)[i].damage);
    }
    expect(dealt).toEqual([12, 12, 18]);
    expect(spawned(rig, 'tamsin.slingPellet')).toHaveLength(3);
    expect(hitsOn(rig, d).every((h) => h.ability === 'tamsin.sling' && h.weight === 'light')).toBe(true);
    expect(d.body.pos.z).toBeLessThan(-20.2); // pushed along the shot
    expect(Math.abs(d.body.pos.x)).toBeLessThan(0.2);
    expect(rig.seen.action.filter((a) => a.phase === 'release').map((a) => a.pose)).toEqual(['whipR', 'whipR', 'whipR']);
  });

  it('arcs: the pellet climbs above the hand on the way to a far target, and reaches 35 m but not 40', () => {
    const { rig, t } = stage();
    const far = foe(rig, 0, -34);
    rig.tap(t, 'strike');
    let top = -Infinity;
    const start = rig.sim.muzzle(t, 1).y;
    for (let i = 0; i < 80; i++) {
      rig.step();
      for (const e of rig.sim.entities.values()) if (e.arch === 'tamsin.slingPellet') top = Math.max(top, e.pos.y);
    }
    expect(top).toBeGreaterThan(start + 0.15);
    expect(hitsOn(rig, far)).toHaveLength(1);

    const b = stage();
    const beyond = foe(b.rig, 0, -40);
    b.rig.tap(b.t, 'strike');
    b.rig.run(1.5);
    expect(hitsOn(b.rig, beyond)).toHaveLength(0);
  });

  it('deals 30–38 damage a second, like every ranged primary', () => {
    for (const range of [8, 18, 28]) {
      const { rig, t } = stage();
      const d = foe(rig, 0, -range);
      mash(rig, t, 6);
      rig.run(1);
      const dps = (300 - d.hp) / 6;
      expect(dps).toBeGreaterThanOrEqual(30);
      expect(dps).toBeLessThanOrEqual(38);
    }
  });
});

// ---------------------------------------------------------------------------

describe('Tamsin: Shaken Jar (heavy) and Swap (signature)', () => {
  it('a held strike lobs the loaded jar: 30 at the shortest shake, 50 at the longest, for 25 Breath', () => {
    const { rig, t } = stage();
    const d = foe(rig, 0, -12);
    rig.hold(t, 'strike', 0.5);
    rig.step(2);
    expect(spawned(rig, 'tamsin.jarTide')).toHaveLength(1);
    expect(spawned(rig, 'tamsin.slingPellet')).toHaveLength(0);
    expect(t.breath).toBeCloseTo(100 - TUNING.heavyBreath, 5);
    rig.run(1.2);
    const quick = hitsOn(rig, d)[0];
    expect(quick.damage).toBeGreaterThanOrEqual(30);
    expect(quick.damage).toBeLessThan(33);
    expect(quick).toMatchObject({ weight: 'heavy', ability: 'tamsin.shakenJar', element: 'water' });

    rig.run(2);
    rig.hold(t, 'strike', 1.3);
    rig.run(1.5);
    expect(hitsOn(rig, d)[1].damage).toBeCloseTo(50, 5);
  });

  it('a full shake of any jar stays inside the heavy budget of 40–70', () => {
    const want = [50, 40, 50, 40];
    for (const jar of [TIDE, EMBER, STONE, GALE]) {
      const { rig, t } = stage();
      const d = foe(rig, 0, -12);
      load(rig, t, jar);
      rig.hold(t, 'strike', 1.3);
      rig.run(1.2);
      const first = hitsOn(rig, d)[0];
      expect(first.damage).toBeCloseTo(want[jar], 5);
      expect(first.damage).toBeGreaterThanOrEqual(40);
      expect(first.damage).toBeLessThanOrEqual(70);
      expect(spawned(rig, JAR_ARCH[jar])).toHaveLength(1);
      expect(cues(rig, BURST[jar])).toHaveLength(1);
    }
  });

  it('comes down where the crosshair rests on the ground, out to 22 m', () => {
    for (const pitch of [-0.5, -0.2, -0.1, -0.075]) {
      const { rig, t } = stage();
      face(t, 0, pitch);
      const aim = rig.sim.aimPoint(t, 22);
      expect(aim.y).toBeCloseTo(0, 3);
      rig.hold(t, 'strike', 0.8);
      rig.run(2.5);
      const burst = cues(rig, 'tamsin.burstTide');
      expect(burst).toHaveLength(1);
      expect(dist2(burst[0].pos, aim)).toBeLessThan(0.6);
      expect(burst[0].scale).toBeGreaterThanOrEqual(2.6);
      expect(burst[0].scale).toBeLessThanOrEqual(3.4);
    }
    // thrown as far as she can, it still lands within a few metres of that
    const { rig, t } = stage();
    face(t, 0, 0.4);
    rig.hold(t, 'strike', 0.8);
    rig.run(3);
    const reach = -cues(rig, 'tamsin.burstTide')[0].pos.z;
    expect(reach).toBeGreaterThan(20);
    expect(reach).toBeLessThan(25);
  });

  it('Tide soaks and slows, and washes the target back', () => {
    const { rig, t } = stage();
    const d = foe(rig, 0, -12);
    rig.hold(t, 'strike', 0.6);
    const o = observe(rig, d, 1.5);
    expect(o.seen.has(Status.Soaked)).toBe(true);
    expect(o.seen.has(Status.Slowed)).toBe(true);
    expect(d.body.pos.z).toBeLessThan(-13);
    expect(HARD.some((s) => o.seen.has(s))).toBe(false);
  });

  it('Ember sets the target alight and leaves a burning pool for four seconds', () => {
    const { rig, t } = stage();
    const d = foe(rig, 0, -12);
    load(rig, t, EMBER);
    rig.hold(t, 'strike', 0.6);
    const o = observe(rig, d, 1.2);
    expect(o.seen.has(Status.Burning)).toBe(true);
    const pool = spawned(rig, 'chem.fire') as Zone[];
    expect(pool).toHaveLength(1);
    expect(pool[0].owner).toBe(t.id);
    expect(pool[0].until - pool[0].born).toBeCloseTo(4, 1);
    expect(dist2(pool[0].pos, v3(0, 0, -12))).toBeLessThan(1.5);
    // the post does not walk out: the pool keeps biting until it burns down
    rig.run(4.5);
    const ticks = hitsOn(rig, d).filter((h) => (h.flags & HitFlag.World) !== 0 && h.element === 'fire');
    expect(ticks.length).toBeGreaterThanOrEqual(6);
    expect(pool[0].alive).toBe(false);
    expect(hitsOn(rig, d)[0].element).toBe('fire');
  });

  it('Stone roots for a second without moving the target', () => {
    const { rig, t } = stage();
    const d = foe(rig, 0, -12);
    load(rig, t, STONE);
    rig.hold(t, 'strike', 0.6);
    const o = observe(rig, d, 3);
    expect(o.seen.has(Status.Rooted)).toBe(true);
    expect(o.time.get(Status.Rooted)!).toBeGreaterThan(0.9);
    expect(o.time.get(Status.Rooted)!).toBeLessThanOrEqual(1.05);
    expect(dist2(d.body.pos, v3(0, 0, -12))).toBeLessThan(0.05);
  });

  it('Gale launches: up, away, and Launched for no more than 1.5 s', () => {
    const { rig, t } = stage();
    const d = foe(rig, 0, -12);
    load(rig, t, GALE);
    rig.hold(t, 'strike', 0.6);
    const o = observe(rig, d, 3.5);
    expect(o.seen.has(Status.Launched)).toBe(true);
    expect(o.time.get(Status.Launched)!).toBeLessThanOrEqual(1.5 + DT);
    expect(o.maxY).toBeGreaterThan(1.2);
    expect(d.body.pos.z).toBeLessThan(-16);
    expect(d.body.pos.y).toBeCloseTo(0, 2);
  });

  it('Swap cycles Tide, Ember, Stone, Gale at once, costs nothing, and tells everyone which jar is up', () => {
    const { rig, t } = stage();
    const d = foe(rig, 0, -3);
    expect(t.vars.jar).toBe(TIDE);
    rig.tap(t, 'signature'); // no wind-up: it happens on the tick of the press
    expect(t.vars.jar).toBe(EMBER);
    expect(t.breath).toBe(100);
    // 0.3 s between swaps
    rig.run(0.1);
    rig.tap(t, 'signature');
    expect(t.vars.jar).toBe(EMBER);
    expect(rig.seen.denied.some((e) => e.f === t && e.slot === 'signature' && e.why === 'cooldown')).toBe(true);
    for (const next of [STONE, GALE, TIDE, EMBER]) {
      rig.run(0.3);
      rig.tap(t, 'signature');
      expect(t.vars.jar).toBe(next);
    }
    expect(cues(rig, 'tamsin.swap').map((c) => c.scale)).toEqual([EMBER, STONE, GALE, TIDE, EMBER]);
    expect(hitsOn(rig, d)).toHaveLength(0);
    expect(d.hp).toBe(300);
    // and the next lob is the jar she switched to
    rig.run(0.3);
    rig.hold(t, 'strike', 0.6);
    rig.step(2);
    expect(spawned(rig, 'tamsin.jarEmber')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------

describe('Tamsin: Doorstep (tech1)', () => {
  it('plants the loaded jar under the crosshair as a zone, on an 8 s cooldown', () => {
    for (const jar of [TIDE, EMBER, STONE, GALE]) {
      const { rig, t } = stage();
      load(rig, t, jar);
      face(t, 0, -0.3);
      const want = rig.sim.aimGround(t, 8);
      rig.tap(t, 'tech1');
      rig.run(0.25);
      expect(spawned(rig, TRAP_ARCH[jar])).toHaveLength(0); // still crouching: 0.3 s wind-up
      rig.run(0.1);
      const trap = spawned(rig, TRAP_ARCH[jar]);
      expect(trap).toHaveLength(1);
      expect(dist2(trap[0].pos, want)).toBeLessThan(0.05);
      expect(dist2(trap[0].pos, t.body.pos)).toBeLessThanOrEqual(8.01);
      expect(t.vars.trapA).toBe(trap[0].id);
      expect(t.vars.trapB).toBe(0);
      expect(t.slots.tech1.charges).toBe(0);
      expect(t.slots.tech1.readyAt - rig.sim.time).toBeGreaterThan(7.8);
      expect(cues(rig, 'tamsin.doorstep')).toHaveLength(1);
    }
    // never farther than 8 m, however far she looks
    const { rig, t } = stage();
    rig.tap(t, 'tech1');
    rig.run(0.4);
    expect(dist2(spawned(rig, 'tamsin.trapTide')[0].pos, t.body.pos)).toBeCloseTo(8, 1);
  });

  it('arms after a second and bursts once on the first enemy inside', () => {
    const { rig, t } = stage();
    const d = foe(rig, 0, -5.5); // standing on the doorstep already
    const ally = rig.add('dummy', { pos: v3(1, 0, -5), team: 1 });
    face(t, 0, -0.3);
    rig.tap(t, 'tech1');
    rig.run(0.35);
    const trap = spawned(rig, 'tamsin.trapTide')[0];
    rig.run(0.9);
    expect(hitsOn(rig, d)).toHaveLength(0); // not armed yet
    expect(trap.alive).toBe(true);
    rig.run(0.2);
    expect(cues(rig, 'tamsin.doorstepArm')).toHaveLength(1);
    const hits = hitsOn(rig, d);
    expect(hits).toHaveLength(1);
    expect(hits[0].ability).toBe('tamsin.doorstep');
    expect(hits[0].damage).toBeGreaterThan(24);
    expect(hits[0].damage).toBeLessThanOrEqual(30);
    expect(rig.sim.hasStatus(d, Status.Soaked)).toBe(true);
    expect(trap.alive).toBe(false);
    expect(rig.seen.entityRemove.find((e) => e.e === trap)!.reason).toBe('hit');
    expect(cues(rig, 'tamsin.doorstepSpring')[0].target).toBe(d.id);
    expect(cues(rig, 'tamsin.burstTide')).toHaveLength(1);
    expect(t.vars.trapA).toBe(0);
    expect(hitsOn(rig, ally)).toHaveLength(0);
    rig.run(3);
    expect(hitsOn(rig, d)).toHaveLength(1); // once
  });

  it('waits for an enemy: allies and Tamsin herself may stand on it', () => {
    const { rig, t } = stage();
    const ally = rig.add('dummy', { pos: v3(0, 0, -5), team: 1 });
    const d = foe(rig, 30, 30);
    load(rig, t, STONE);
    face(t, 0, -0.3);
    rig.tap(t, 'tech1');
    rig.run(0.4);
    const trap = spawned(rig, 'tamsin.trapStone')[0];
    rig.place(t, trap.pos.x, trap.pos.z + 0.5);
    rig.run(3);
    expect(trap.alive).toBe(true);
    expect(rig.seen.hit).toHaveLength(0);
    // then somebody else's problem: the Stone jar roots
    rig.place(ally, 20, 20);
    rig.place(t, 0, 10);
    rig.place(d, trap.pos.x + 1, trap.pos.z);
    const o = observe(rig, d, 0.5);
    expect(trap.alive).toBe(false);
    expect(o.seen.has(Status.Rooted)).toBe(true);
    expect(hitsOn(rig, d)[0].element).toBe('earth');
  });

  it('keeps two at most: a third replaces the oldest', () => {
    const { rig, t } = stage();
    const spots = [0, Math.PI / 2, Math.PI];
    const traps: Zone[] = [];
    for (let i = 0; i < 3; i++) {
      face(t, spots[i], -0.3);
      rig.sim.adjustCooldown(t, 'tech1', -100);
      rig.step();
      rig.tap(t, 'tech1');
      rig.run(0.5);
      traps.push(rig.seen.entitySpawn.filter((e) => e.kind === 'zone')[i] as Zone);
    }
    expect(traps.map((z) => z.alive)).toEqual([false, true, true]);
    expect(rig.seen.entityRemove.find((e) => e.e === traps[0])!.reason).toBe('cancel');
    expect([t.vars.trapA, t.vars.trapB]).toEqual([traps[1].id, traps[2].id]);
    expect(rig.seen.hit).toHaveLength(0);
    // both survivors still work
    const d = foe(rig, traps[2].pos.x, traps[2].pos.z);
    rig.run(1.2);
    expect(hitsOn(rig, d)).toHaveLength(1);
    expect([t.vars.trapA, t.vars.trapB]).toEqual([traps[1].id, 0]);
  });
});

// ---------------------------------------------------------------------------

describe('Tamsin: Tonic (tech2)', () => {
  it('heals her 50 over four seconds, on a 14 s cooldown', () => {
    const { rig, t } = stage();
    t.hp = 100;
    rig.tap(t, 'tech2');
    rig.run(0.25);
    expect(t.hp).toBe(100); // still uncorking
    rig.run(0.1);
    expect(t.slots.tech2.readyAt - rig.sim.time).toBeGreaterThan(13.8);
    rig.run(2);
    expect(t.hp).toBeGreaterThan(118);
    expect(t.hp).toBeLessThan(132);
    rig.run(2.5);
    expect(t.hp).toBeCloseTo(150, 5);
    rig.run(3);
    expect(t.hp).toBeCloseTo(150, 5);
    expect(cues(rig, 'tamsin.tonic')[0]).toMatchObject({ target: t.id, scale: 50, dur: 4 });
    expect(cues(rig, 'tamsin.tonicThrow')).toHaveLength(0);
    expect(rig.seen.action.find((a) => a.ability.id === 'tamsin.tonic')!.pose).toBe('drink');
  });

  it('is thrown to an ally under the crosshair within 15 m instead', () => {
    const { rig, t } = stage();
    const ally = rig.add('dummy', { pos: v3(0, 0, -12), team: 1 });
    t.hp = 100; ally.hp = 100;
    rig.tap(t, 'tech2');
    rig.run(5);
    expect(ally.hp).toBeCloseTo(150, 5);
    expect(t.hp).toBe(100);
    const thrown = cues(rig, 'tamsin.tonicThrow');
    expect(thrown).toHaveLength(1);
    expect(thrown[0].target).toBe(ally.id);
    expect(thrown[0].scale).toBeGreaterThan(10);
    expect(thrown[0].scale).toBeLessThan(13);
    expect(cues(rig, 'tamsin.tonic')[0].target).toBe(ally.id);
  });

  it('stays with her when the ally is too far, off the crosshair, or not an ally', () => {
    const cases: [string, number, number, number][] = [['far', 0, -18, 1], ['aside', 6, -8, 1], ['enemy', 0, -8, 2]];
    for (const [, x, z, team] of cases) {
      const { rig, t } = stage();
      const other = rig.add('dummy', { pos: v3(x, 0, z), team });
      t.hp = 100; other.hp = 100;
      rig.tap(t, 'tech2');
      rig.run(5);
      expect(t.hp).toBeCloseTo(150, 5);
      expect(other.hp).toBe(100);
    }
  });
});

// ---------------------------------------------------------------------------

describe('Tamsin: Cork Pop (mobility)', () => {
  it('throws her 7 m the way she is moving, forward by default, on a 9 s cooldown', () => {
    const dirs: [number, number, number, number][] = [[0, 0, 0, -1], [0, -1, 0, 1], [1, 0, 1, 0], [-1, 0, -1, 0]];
    for (const [mx, my, wx, wz] of dirs) {
      const { rig, t } = stage();
      t.intent.move.moveX = mx; t.intent.move.moveY = my;
      rig.tap(t, 'mobility');
      t.intent.move.moveX = 0; t.intent.move.moveY = 0;
      expect(t.slots.mobility.readyAt - rig.sim.time).toBeGreaterThan(8.9);
      const o = observe(rig, t, 1.5);
      const p = t.body.pos;
      expect(o.maxY).toBeGreaterThan(1.5); // up and over
      expect(p.y).toBeCloseTo(0, 2);
      expect(p.x * wx + p.z * wz).toBeGreaterThan(6.5);
      expect(p.x * wx + p.z * wz).toBeLessThan(8);
      expect(Math.abs(p.x * wz - p.z * wx)).toBeLessThan(0.2);
      expect(t.hp).toBe(200);
      expect(cues(rig, 'tamsin.corkPop')[0].scale).toBe(7);
    }
  });

  it('works in the air and sets her down unhurt', () => {
    const { rig, t } = stage();
    rig.sim.teleport(t, v3(0, 12, 0), false);
    rig.step(3);
    expect(t.body.grounded).toBe(false);
    const y0 = t.body.pos.y;
    rig.tap(t, 'mobility');
    rig.run(0.25);
    expect(t.body.pos.y).toBeGreaterThan(y0 + 1.5); // the pop lifts her even while falling
    rig.run(3);
    expect(t.body.grounded).toBe(true);
    expect(-t.body.pos.z).toBeGreaterThan(6.5);
    expect(t.hp).toBe(200);
    expect(t.alive).toBe(true);
  });

  it('stops at a wall instead of going through it', () => {
    const { rig, t } = stage();
    rig.place(t, 0, WALL_Z + 2.5);
    rig.tap(t, 'mobility');
    rig.run(2);
    expect(t.body.pos.z).toBeGreaterThan(WALL_Z + 0.5);
    expect(t.body.pos.z).toBeLessThan(WALL_Z + 2.5);
    expect(t.body.pos.y).toBeCloseTo(0, 2);
    expect(t.hp).toBe(200);
  });

  it('never carries her off a cliff or into lava from the ground', () => {
    // 1.5 m and 4 m from the chasm's lip, facing it; then the same at the lava pit
    const edges: [number, number, number, (x: number) => boolean][] = [
      [CHASM.x - 21.5, -Math.PI / 2, 1, (x) => x < CHASM.x - 20],
      [CHASM.x - 24, -Math.PI / 2, 1, (x) => x < CHASM.x - 20],
      [LAVA.x + 11.5, Math.PI / 2, -1, (x) => x > LAVA.x + 10],
      [LAVA.x + 14, Math.PI / 2, -1, (x) => x > LAVA.x + 10],
    ];
    for (const [x0, yaw, sign, safe] of edges) {
      const { rig, t } = stage();
      rig.place(t, x0, 0);
      face(t, yaw);
      expect(rig.sim.aimDir(t).x * sign).toBeGreaterThan(0.99); // looking at the hazard
      rig.tap(t, 'mobility');
      const o = observe(rig, t, 3);
      expect(o.maxY).toBeGreaterThan(1.5); // it still pops
      expect(safe(t.body.pos.x)).toBe(true);
      expect(t.body.pos.y).toBeCloseTo(0, 2);
      expect(t.hp).toBe(200);
      expect(t.alive).toBe(true);
      expect((t.body.pos.x - x0) * sign).toBeGreaterThanOrEqual(-0.01); // never backwards either
    }
    // with room to land she uses it
    const { rig, t } = stage();
    rig.place(t, CHASM.x - 24, 0);
    face(t, -Math.PI / 2);
    rig.tap(t, 'mobility');
    rig.run(3);
    expect(t.body.pos.x - (CHASM.x - 24)).toBeGreaterThan(1);
  });

  it('will hop into water, which is safe to land in', () => {
    const { rig, t } = stage();
    rig.place(t, POOL.x - 11.5, POOL.z);
    face(t, -Math.PI / 2);
    rig.tap(t, 'mobility');
    rig.run(2.5);
    expect(t.body.pos.x).toBeGreaterThan(POOL.x - 10); // in the pool
    expect(cues(rig, 'tamsin.corkPop')[0].scale).toBe(7);
    expect(t.hp).toBe(200);
  });

  it('is refused while she is rooted, and keeps its cooldown', () => {
    const { rig, t } = stage();
    const b = foe(rig, 0, -3, 'test.brawler');
    rig.sim.hit(b, t, hitSpec(1, 'impact', 'earth', { statuses: [[Status.Rooted, 1]] }));
    rig.step();
    rig.tap(t, 'mobility');
    rig.run(0.5);
    expect(rig.seen.denied.some((e) => e.f === t && e.slot === 'mobility')).toBe(true);
    expect(t.slots.mobility.charges).toBe(1);
    expect(dist2(t.body.pos, v3(0, 0, 0))).toBeLessThan(0.3);
  });
});

// ---------------------------------------------------------------------------

describe('Tamsin: Patent Umbrella (guard)', () => {
  function guarded(): Stage & { b: SimFighter } {
    const s = stage();
    const b = foe(s.rig, 0, -3, 'test.brawler');
    lookAt(b, s.t.body.pos);
    s.rig.press(s.t, 'guard');
    s.rig.run(0.6); // past the Turn window: this is the umbrella, not a parry
    expect(s.t.guarding).toBe(true);
    return { ...s, b };
  }

  it('stops frontal hits outright and pays for them from its own 150 health, not her Breath', () => {
    const { rig, t, b } = guarded();
    expect(umbrellaHp(t)).toBe(UMBRELLA_HP);
    const breath = t.breath;
    rig.sim.hit(b, t, hitSpec(20, 'impact', 'neutral', { knock: 6, statuses: [[Status.Slowed, 2, 0.3]] }));
    expect(t.hp).toBe(200);
    expect(umbrellaHp(t)).toBe(130);
    expect(t.breath).toBeCloseTo(breath, 5);
    expect(rig.sim.hasStatus(t, Status.Slowed)).toBe(false);
    const res = hitsOn(rig, t)[0];
    expect(res.damage).toBe(0);
    expect(res.blocked).toBe(20);
    expect(res.flags & HitFlag.Blocked).toBeTruthy();
    rig.run(0.5);
    expect(dist2(t.body.pos, v3(0, 0, 0))).toBeLessThan(0.05); // not budged
    // projectiles too
    lookAt(b, t.body.pos);
    rig.tap(b, 'signature');
    rig.run(1);
    expect(t.hp).toBe(200);
    expect(umbrellaHp(t)).toBe(110);
  });

  it('is frontal: a blow from behind lands in full', () => {
    const { rig, t } = guarded();
    const back = foe(rig, 0, 3, 'test.brawler');
    rig.sim.hit(back, t, hitSpec(20, 'impact', 'neutral'));
    expect(t.hp).toBe(180);
    expect(umbrellaHp(t)).toBe(UMBRELLA_HP);
  });

  it('wears twice as fast under guard-breaking heavies', () => {
    const { rig, t, b } = guarded();
    rig.sim.hit(b, t, hitSpec(40, 'impact', 'neutral', { guardBreak: true, weight: 'heavy' }));
    expect(t.hp).toBe(200);
    expect(umbrellaHp(t)).toBe(70);
    expect(t.guarding).toBe(true);
  });

  it('breaks when its health runs out, staggers her, stops nothing for six seconds, then is whole again', () => {
    const { rig, t, b } = guarded();
    for (let i = 0; i < 7; i++) rig.sim.hit(b, t, hitSpec(20, 'impact', 'neutral'));
    expect(umbrellaHp(t)).toBe(10);
    expect(cues(rig, 'tamsin.umbrellaBreak')).toHaveLength(0);
    const breath = t.breath;
    rig.sim.hit(b, t, hitSpec(20, 'impact', 'neutral'));
    const brokeAt = rig.sim.time;
    expect(t.hp).toBe(200); // the last blow is still the canopy's
    expect(umbrellaHp(t)).toBe(0);
    expect(cues(rig, 'tamsin.umbrellaBreak')).toHaveLength(1);
    expect(rig.seen.guard.some((g) => g.f === t && g.what === 'break')).toBe(true);
    expect(t.guarding).toBe(false);
    expect(t.staggerUntil - rig.sim.time).toBeCloseTo(TUNING.guardBreakStagger, 1);
    rig.step(2);
    expect(t.breath).toBeGreaterThan(breath - 2); // her Breath comes straight back
    // she raises it again after the stagger: the limp umbrella goes up and blocks nothing
    rig.release(t, 'guard');
    rig.run(1.3);
    rig.press(t, 'guard');
    rig.run(0.6);
    expect(t.guarding).toBe(true);
    rig.sim.hit(b, t, hitSpec(20, 'impact', 'neutral'));
    expect(t.hp).toBe(180);
    rig.run(brokeAt + 6 - rig.sim.time + 0.1);
    expect(cues(rig, 'tamsin.umbrellaMend')).toHaveLength(1);
    expect(umbrellaHp(t)).toBe(UMBRELLA_HP);
    rig.sim.hit(b, t, hitSpec(20, 'impact', 'neutral'));
    expect(t.hp).toBe(180);
    expect(umbrellaHp(t)).toBe(130);
  });

  it('is whole again when she comes back from a KO', () => {
    const { rig, t, b } = guarded();
    for (let i = 0; i < 8; i++) rig.sim.hit(b, t, hitSpec(20, 'impact', 'neutral'));
    expect(umbrellaHp(t)).toBe(0);
    rig.release(t, 'guard');
    rig.sim.kill(t, b.id, 'hit');
    expect(t.alive).toBe(false);
    rig.run(TUNING.respawnDelay + 0.2);
    expect(t.alive).toBe(true);
    expect(umbrellaHp(t)).toBe(UMBRELLA_HP);
    expect(t.vars.umbrellaBroken).toBe(0);
  });

  it('mends by itself once it has been down a while', () => {
    const { rig, t, b } = guarded();
    for (let i = 0; i < 3; i++) rig.sim.hit(b, t, hitSpec(20, 'impact', 'neutral'));
    expect(umbrellaHp(t)).toBe(90);
    rig.release(t, 'guard');
    rig.run(2);
    expect(umbrellaHp(t)).toBe(90); // not yet
    rig.run(2);
    expect(umbrellaHp(t)).toBeGreaterThan(110);
    rig.run(3);
    expect(umbrellaHp(t)).toBe(UMBRELLA_HP);
  });
});

// ---------------------------------------------------------------------------

describe('Tamsin: Two for One (passive)', () => {
  const soak = () => hitSpec(10, 'wet', 'water', { statuses: [[Status.Soaked, 6]] });
  const root = () => hitSpec(10, 'impact', 'earth', { statuses: [[Status.Rooted, 1]] });
  const slow = () => hitSpec(10, 'none', 'neutral', { statuses: [[Status.Slowed, 3, 0.3]] });

  it('adds 25 when a hit puts a second, different status on the target', () => {
    const { rig, t } = stage();
    const d = foe(rig, 0, -5);
    rig.sim.hit(t, d, soak());
    expect(hitsOn(rig, d)[0].damage).toBe(10); // the first status is only a status
    rig.sim.hit(t, d, soak());
    expect(hitsOn(rig, d)[1].damage).toBe(10); // the same one again: nothing
    rig.sim.hit(t, d, hitSpec(10, 'impact', 'neutral'));
    expect(hitsOn(rig, d)[2].damage).toBe(10); // no status at all: nothing
    rig.sim.hit(t, d, root());
    expect(hitsOn(rig, d)[3].damage).toBe(35);
    const cue = cues(rig, 'tamsin.twoForOne');
    expect(cue).toHaveLength(1);
    expect(cue[0]).toMatchObject({ target: d.id, scale: 25 });
    expect(d.hp).toBe(300 - 65);
  });

  it('pays once per target every 1.5 s, and counts a launch as a status', () => {
    const { rig, t } = stage();
    const d = foe(rig, 0, -5);
    const other = foe(rig, 3, -5);
    rig.sim.hit(t, d, soak());
    rig.sim.hit(t, other, soak());
    rig.sim.hit(t, d, slow());
    rig.sim.hit(t, d, root()); // a third status in the same instant: no second bonus
    rig.sim.hit(t, other, slow()); // but another target has its own
    expect(hitsOn(rig, d).map((h) => h.damage)).toEqual([10, 35, 10]);
    expect(hitsOn(rig, other).map((h) => h.damage)).toEqual([10, 35]);
    rig.run(1.6);
    rig.sim.hit(t, d, hitSpec(10, 'gust', 'air', { knockUp: 8, launch: true }));
    expect(hitsOn(rig, d)[3].damage).toBe(35);
    expect(cues(rig, 'tamsin.twoForOne')).toHaveLength(3);
  });

  it('works through her own jars: Tide, then Stone', () => {
    const { rig, t } = stage();
    const d = foe(rig, 0, -12);
    rig.hold(t, 'strike', 0.5);
    rig.run(0.3);
    load(rig, t, STONE);
    rig.hold(t, 'strike', 0.5);
    rig.run(1.5);
    const hits = hitsOn(rig, d);
    expect(hits).toHaveLength(2);
    expect(hits[0].damage).toBeLessThan(33);
    expect(hits[1].damage).toBeGreaterThan(54);
    expect(hits[1].damage).toBeLessThan(58);
    expect(cues(rig, 'tamsin.twoForOne')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------

describe('Tamsin: Whole Rack (ultimate)', () => {
  it('needs a full meter', () => {
    const { rig, t } = stage();
    t.ult = 99;
    rig.tap(t, 'ultimate');
    rig.run(1);
    expect(rig.seen.denied.some((e) => e.f === t && e.slot === 'ultimate' && e.why === 'ult')).toBe(true);
    expect(rig.seen.entitySpawn).toHaveLength(0);
    expect(cues(rig, 'tamsin.wholeRack')).toHaveLength(0);
    t.ult = 100;
    rig.tap(t, 'ultimate');
    rig.run(1);
    expect(rig.seen.entitySpawn.filter((e) => e.kind === 'proj')).toHaveLength(4);
    expect(t.ult).toBeLessThan(5);
  });

  it('telegraphs, then lands all four jars together one second after the throw, each on its marked circle', () => {
    const { rig, t } = stage();
    t.ult = 100;
    face(t, 0, -0.1);
    const centre = rig.sim.aimGround(t, 16);
    rig.tap(t, 'ultimate');
    expect(cues(rig, 'tamsin.wholeRack')).toHaveLength(1); // the tell starts with the wind-up
    expect(cues(rig, 'tamsin.wholeRack')[0].dur).toBeGreaterThanOrEqual(0.5);
    rig.run(0.45);
    expect(rig.seen.entitySpawn).toHaveLength(0);
    rig.run(0.1);
    const thrownAt = rig.sim.time;
    expect(rig.seen.entitySpawn.map((e) => e.arch).sort()).toEqual([...RACK_ARCH].sort());
    const marks = cues(rig, 'telegraph.circle');
    expect(marks).toHaveLength(4);
    for (const m of marks) expect(m).toMatchObject({ scale: 4, dur: 1 });
    // a fan across the aim: 3.5 m apart, centred on the crosshair
    const xs = marks.map((m) => m.pos.x).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(centre.x - 5.25, 1);
    expect(xs[3]).toBeCloseTo(centre.x + 5.25, 1);
    for (const m of marks) expect(m.pos.z).toBeCloseTo(centre.z, 1);

    rig.run(0.85);
    expect(rig.seen.cue.filter((c) => BURST.includes(c.name))).toHaveLength(0);
    rig.run(0.3);
    const bursts = rig.seen.cue.filter((c) => BURST.includes(c.name));
    expect(bursts.map((c) => c.name).sort()).toEqual([...BURST].sort());
    for (const burst of bursts) {
      expect(burst.scale).toBe(4);
      expect(Math.min(...marks.map((m) => dist2(m.pos, burst.pos)))).toBeLessThan(0.5);
    }
    expect(rig.sim.time - thrownAt).toBeLessThan(1.2);
    // left to right: Tide, Gale, Stone, Ember
    const order = [...bursts].sort((a, b) => a.pos.x - b.pos.x).map((c) => c.name);
    expect(order).toEqual(['tamsin.burstTide', 'tamsin.burstGale', 'tamsin.burstStone', 'tamsin.burstEmber']);
    expect(spawned(rig, 'chem.fire')).toHaveLength(1);
  });

  it('each jar hits for 40 with its own effect', () => {
    const want: [number, Status][] = [[-5.25, Status.Soaked], [-1.75, Status.Launched], [1.75, Status.Rooted], [5.25, Status.Burning]];
    for (const [x, status] of want) {
      const { rig, t } = stage();
      t.ult = 100;
      const d = foe(rig, x, -16);
      face(t, 0, -0.1);
      rig.tap(t, 'ultimate');
      const o = observe(rig, d, 2.2);
      const hits = hitsOn(rig, d).filter((h) => (h.flags & HitFlag.World) === 0);
      expect(hits[0].damage).toBeCloseTo(40, 5);
      expect(hits[0]).toMatchObject({ weight: 'ult', ability: 'tamsin.wholeRack' });
      expect(o.seen.has(status)).toBe(true);
      for (const s of HARD) expect(o.time.get(s) ?? 0).toBeLessThanOrEqual(1.5 + DT);
    }
  });

  it('never takes a full-health fighter down, wherever they stand in it', () => {
    let worst = 0;
    for (let x = -7; x <= 7; x += 0.875) {
      const { rig, t } = stage();
      t.ult = 100;
      const d = foe(rig, x, -16);
      face(t, 0, -0.1);
      rig.tap(t, 'ultimate');
      rig.run(8); // standing in the fire to the end, like no player would
      worst = Math.max(worst, 300 - d.hp);
    }
    expect(worst).toBeGreaterThan(80);
    expect(worst).toBeLessThan(175); // the lightest fighters have 175
  });
});

// ---------------------------------------------------------------------------

describe('Tamsin: balance and robustness', () => {
  it('takes 4–9 s of sensible play to deal 200 damage to a dummy', () => {
    // slinging only
    const a = stage();
    const d1 = foe(a.rig, 0, -12);
    const slingOnly = mash(a.rig, a.t, 12, () => d1.hp <= 100);
    expect(slingOnly).toBeGreaterThanOrEqual(4);
    expect(slingOnly).toBeLessThanOrEqual(9);

    // the toolbox: a full Tide jar, swap, a quick Stone jar for the bonus, then the sling
    const b = stage();
    const d2 = foe(b.rig, 0, -12);
    const t0 = b.rig.sim.time;
    b.rig.hold(b.t, 'strike', 1.25);
    b.rig.run(0.2);
    b.rig.tap(b.t, 'signature'); // buffered through the last of the throw's recovery
    b.rig.run(0.5);
    b.rig.tap(b.t, 'signature');
    expect(loadedJar(b.t)).toBe(STONE);
    b.rig.run(0.1);
    b.rig.hold(b.t, 'strike', 0.55);
    b.rig.run(0.35);
    mash(b.rig, b.t, 12, () => d2.hp <= 100);
    const combo = b.rig.sim.time - t0;
    expect(combo).toBeGreaterThanOrEqual(4);
    expect(combo).toBeLessThanOrEqual(9);
    expect(combo).toBeLessThan(slingOnly + 1.5);
  });

  it('every move is harmless to use with no target: on open ground, at a cliff edge, in the air, in water, at a wall', () => {
    const places: [string, (rig: Rig, t: SimFighter) => void][] = [
      ['open ground', () => {}],
      ['cliff edge', (rig, t) => { rig.place(t, CHASM.x - 20.6, 0); face(t, -Math.PI / 2, -0.4); }],
      ['water', (rig, t) => { rig.place(t, POOL.x, POOL.z); face(t, 0, -0.5); }],
      ['wall', (rig, t) => { rig.place(t, 0, WALL_Z + 1); face(t, 0, 0.2); }],
      ['looking straight down', (_rig, t) => { face(t, 0, -1.5); }],
      ['looking straight up', (_rig, t) => { face(t, 0, 1.5); }],
    ];
    const buttons = ['strike', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'] as const;
    for (const [, put] of places) {
      for (const airborne of [false, true]) {
        const { rig, t } = stage();
        put(rig, t);
        rig.run(0.2);
        const lift = (): void => {
          if (!airborne) return;
          const p = t.body.pos;
          rig.sim.teleport(t, v3(p.x, p.y + 15, p.z), false);
          rig.step(2);
        };
        t.ult = 100;
        for (const b of buttons) {
          lift();
          rig.tap(t, b);
          rig.run(0.9);
        }
        lift();
        rig.hold(t, 'strike', 0.8); // a jar
        rig.run(0.6);
        lift();
        rig.hold(t, 'guard', 0.5);
        for (let jar = 0; jar < 3; jar++) { // and the other three jars, thrown and planted
          lift();
          rig.sim.adjustCooldown(t, 'tech1', -100);
          rig.tap(t, 'signature');
          rig.hold(t, 'strike', 0.6);
          rig.run(0.5);
          rig.tap(t, 'tech1');
          rig.run(0.6);
        }
        rig.run(4);
        expect(errors.mock.calls).toEqual([]);
        expect(t.alive).toBe(true);
        expect(Number.isFinite(t.body.pos.x + t.body.pos.y + t.body.pos.z)).toBe(true);
        expect(rig.seen.hit.filter((h) => h.victim === t.id && h.attacker === t.id)).toHaveLength(0); // nothing of hers hurts her
      }
    }
  });

  it('an Ember jar that bursts over water leaves no fire', () => {
    const { rig, t } = stage();
    rig.place(t, POOL.x - 14, POOL.z);
    face(t, -Math.PI / 2, -0.1);
    load(rig, t, EMBER);
    rig.hold(t, 'strike', 0.8);
    rig.run(2.5);
    const burst = cues(rig, 'tamsin.burstEmber');
    expect(burst).toHaveLength(1);
    expect(burst[0].pos.x).toBeGreaterThan(POOL.x - 10);
    expect(spawned(rig, 'chem.fire')).toHaveLength(0);
  });

  it('starts over cleanly after a reset: whole umbrella, first jar, traps still hers', () => {
    const { rig, t } = stage();
    const d = foe(rig, 30, 30);
    load(rig, t, GALE);
    face(t, 0, -0.3);
    rig.tap(t, 'tech1');
    rig.run(0.5);
    const trap = spawned(rig, 'tamsin.trapGale')[0];
    t.vars.umbrella = 20;
    rig.sim.resetFighter(t);
    rig.step(2);
    expect(t.vars.jar).toBe(TIDE);
    expect(umbrellaHp(t)).toBe(UMBRELLA_HP);
    if (trap.alive) {
      expect(t.vars.trapA).toBe(trap.id);
      rig.place(d, trap.pos.x, trap.pos.z);
      rig.run(1.2);
      expect(hitsOn(rig, d)).toHaveLength(1);
    }
  });
});

// ---------------------------------------------------------------------------

describe('Tamsin: with fighters simulated on another client', () => {
  /** Tamsin on client 0 and a dummy on client 1; `[0]` is each fighter as client 0 sees it, `[1]` as client 1 does. */
  function pair(z: number, team: number): { c: Cluster; tam: SimFighter[]; other: SimFighter[] } {
    const c = makeCluster(2);
    for (const cl of c.clients) cl.sim.rules.hpRegen = false;
    const tam = c.add('tamsin', 0, { pos: v3(0, 0, 0), team: 1 });
    const other = c.add('dummy', 1, { pos: v3(0, 0, z), team });
    c.run(0.3);
    return { c, tam, other };
  }
  const tap = (c: Cluster, f: Fighter, b: 'signature' | 'tech1' | 'tech2' | 'ultimate'): void => {
    f.intent[b] = true; c.step(); f.intent[b] = false;
  };
  const hold = (c: Cluster, f: Fighter, seconds: number): void => {
    f.intent.strike = true; c.run(seconds); f.intent.strike = false;
  };

  it('jars put their statuses on a remote enemy, and the second one pays Two for One', () => {
    const { c, tam: [t0], other: [d0, d1] } = pair(-12, 2);
    const there = c.clients[1];
    hold(c, t0, 0.5); // a quick Tide jar
    c.run(0.3);
    tap(c, t0, 'signature');
    c.run(0.35);
    tap(c, t0, 'signature');
    c.run(0.6);
    expect(loadedJar(t0)).toBe(STONE);
    expect(there.sim.hasStatus(d1, Status.Soaked)).toBe(true);
    expect(c.clients[0].sim.hasStatus(d0, Status.Soaked)).toBe(true); // mirrored to her client, where the passive looks
    lookAt(t0, d0.body.pos);
    hold(c, t0, 0.5);
    c.run(1.5);
    const hits = there.seen.hit.filter((h) => h.victim === d1.id);
    expect(hits).toHaveLength(2);
    expect(hits[0].damage).toBeLessThan(33);
    expect(hits[1].damage).toBeGreaterThan(54);
    expect(hits[1].damage).toBeLessThan(58);
    expect(c.clients[0].seen.cue.filter((q) => q.name === 'tamsin.twoForOne')).toHaveLength(1);
    expect(there.seen.status.some((e) => e.f === d1 && e.status === Status.Rooted && e.on)).toBe(true);
  });

  it('a Doorstep trap springs on a remote enemy who walks onto it', () => {
    const { c, tam: [t0], other: [, d1] } = pair(-30, 2);
    face(t0, 0, -0.3);
    tap(c, t0, 'tech1');
    c.run(1.6); // planted and armed
    const trap = [...c.clients[0].sim.entities.values()].find((e) => e.arch === 'tamsin.trapTide')!;
    expect(trap.alive).toBe(true);
    c.clients[1].sim.teleport(d1, v3(trap.pos.x, 0, trap.pos.z), true);
    c.run(0.6);
    expect(trap.alive).toBe(false);
    const hits = c.clients[1].seen.hit.filter((h) => h.victim === d1.id);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ ability: 'tamsin.doorstep', element: 'water' });
    expect(c.clients[1].sim.hasStatus(d1, Status.Soaked)).toBe(true);
    expect([...c.clients[1].sim.entities.values()].some((e) => e.arch === 'tamsin.trapTide' && e.alive)).toBe(false);
  });

  it('a thrown Tonic heals a remote ally', () => {
    const { c, tam: [t0], other: [, ally1] } = pair(-10, 1);
    ally1.hp = 100;
    c.run(0.3);
    tap(c, t0, 'tech2');
    c.run(5);
    expect(ally1.hp).toBeCloseTo(150, 3);
    expect(t0.hp).toBe(200);
  });
});
