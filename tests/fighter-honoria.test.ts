// Honoria Morcant, "the Verdict": every slot, the guard flavour, the passive, safety and balance.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { v3 } from '../src/core/math';
import {
  allFighters, allProjectiles, allZones, defineFighter, fighterDef, HitFlag, hitSpec, ICON_IDS, SLOTS, Status, TUNING,
  type Fighter, type HitResult, type Slot,
} from '../src/sim';
import { HONORIA } from '../src/sim/fighters/honoria';
import { DT, face, lookAt, makeCluster, makeRig, type Rig } from './helpers/harness';
import './helpers/kit';
import { CHASM, LAVA, POOL, WALL_Z } from './helpers/world';

/** Honoria at (0, 0, 100) looking down −Z at a victim `dist` metres away: open ground all the way. */
function duel(dist = 20, victim = 'dummy') {
  const r = makeRig();
  const a = r.add('honoria', { pos: v3(0, 0, 100), yaw: 0 });
  const b = r.add(victim, { pos: v3(0, 0, 100 - dist), yaw: Math.PI });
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

/** Hits that `a` landed on `b` directly (not damage over time). */
function direct(r: Rig, a: Fighter, b: Fighter, from = 0): HitResult[] {
  return r.seen.hit.slice(from).filter((h) => h.attacker === a.id && h.victim === b.id && !(h.flags & HitFlag.World));
}

const sum = (list: HitResult[]): number => list.reduce((s, h) => s + h.damage, 0);
const releases = (r: Rig, a: Fighter, id: string): number =>
  r.seen.action.filter((e) => e.f === a && e.phase === 'release' && e.ability.id === id).length;
const cues = (r: Rig, name: string) => r.seen.cue.filter((c) => c.name === name);
const finite = (f: Fighter): boolean => Number.isFinite(f.body.pos.x) && Number.isFinite(f.body.pos.y) && Number.isFinite(f.body.pos.z);
const flat = (f: Fighter, x: number, z: number): number => Math.hypot(f.body.pos.x - x, f.body.pos.z - z);

/**
 * Hold the heavy for `seconds`, then let go and wait for the beam. With `strafe` she walks sideways the whole
 * time (so Standing Order stays off), keeping her eyes on `at`. Returns the seconds from press to release.
 */
function judge(r: Rig, a: Fighter, seconds: number, at: Fighter | null, strafe = false): number {
  const before = releases(r, a, 'honoria.summaryJudgment');
  const t0 = r.sim.time;
  let released = -1;
  const n = Math.round(seconds / DT);
  a.intent.move.moveX = strafe ? 1 : 0;
  a.intent.strike = true;
  for (let i = 0; i < 400 && released < 0; i++) {
    if (i >= n) a.intent.strike = false;
    if (at) lookAt(a, at.body.pos);
    r.step();
    if (releases(r, a, 'honoria.summaryJudgment') > before) released = r.sim.time - t0;
  }
  a.intent.strike = false;
  a.intent.move.moveX = 0;
  r.run(0.35);
  return released;
}

afterEach(() => { vi.restoreAllMocks(); });

// ---------------------------------------------------------------------------
describe('Honoria: definition', () => {
  it('is registered exactly once, with her archetypes', () => {
    expect(fighterDef('honoria')).toBe(HONORIA);
    expect(allFighters().filter((f) => f.id === 'honoria').length).toBe(1);
    expect(() => defineFighter(HONORIA)).toThrow(/Duplicate/);
    const projs = allProjectiles().filter((p) => p.arch.startsWith('honoria.')).map((p) => p.arch).sort();
    expect(projs).toEqual(['honoria.citation', 'honoria.citationThird', 'honoria.summaryJudgment']);
    const zones = allZones().filter((z) => z.arch.startsWith('honoria.')).map((z) => z.arch).sort();
    expect(zones).toEqual(['honoria.arcFence', 'honoria.capitalSession', 'honoria.discharge', 'honoria.warrant']);
  });

  it('matches the roster sheet', () => {
    expect(HONORIA.name).toBe('Honoria Morcant');
    expect(HONORIA.title).toBe('the Verdict');
    expect(HONORIA.school).toBe('Embercaller · lightning');
    expect(HONORIA.faction).toBe('Ashen Court');
    expect(HONORIA.role).toBe('Artillery');
    expect(HONORIA.difficulty).toBe(3);
    expect(HONORIA.element).toBe('lightning');
    expect(HONORIA.maxHp).toBe(175);
    expect(HONORIA.colors).toEqual([0x6a1b2e, 0xf4e04d, 0xc0c5ce]);
    expect(HONORIA.quote).toBe('I do not miss. I adjourn.');
    expect(HONORIA.bio.split('. ').length).toBe(2); // two sentences
    expect(HONORIA.hidden).toBeFalsy();
    // slow on her feet
    expect(HONORIA.move!.walkSpeed!).toBeLessThan(5.5);
    expect(HONORIA.move!.sprintSpeed!).toBeLessThan(7.6);
  });

  it('every ability has a name, text, icon, pose and ai hints, in the right slot', () => {
    const names: Record<string, string> = {
      strike: 'Citation', heavy: 'Summary Judgment', signature: 'Arc Fence', tech1: 'Warrant', tech2: 'Ground Out',
      mobility: 'Recess', ultimate: 'Capital Session',
    };
    const icons: Record<string, string> = {
      strike: 'bolt', heavy: 'beam', signature: 'trap', tech1: 'target', tech2: 'ring', mobility: 'blink', ultimate: 'storm',
    };
    for (const slot of SLOTS) {
      if (slot === 'guard') continue;
      const ab = HONORIA.abilities[slot as Exclude<Slot, 'guard'>];
      expect(ab.slot).toBe(slot);
      expect(ab.name).toBe(names[slot]);
      expect(ab.icon).toBe(icons[slot]);
      expect(ab.id).toMatch(/^honoria\.[a-z][A-Za-z]+$/);
      expect(ab.text.length).toBeGreaterThan(20);
      expect(ab.text.trim().endsWith('.')).toBe(true);
      expect(ICON_IDS).toContain(ab.icon);
      expect(ab.ai).toBeDefined();
      expect(ab.ai!.range[1]).toBeGreaterThan(ab.ai!.range[0]);
      expect(ab.steps.length).toBeGreaterThan(0);
      for (const st of ab.steps) expect(typeof st.pose).toBe('string');
    }
    expect(HONORIA.guard.name).toBe('Discharge');
    expect(HONORIA.guard.text.length).toBeGreaterThan(20);
    expect(ICON_IDS).toContain(HONORIA.guard.icon);
    expect(HONORIA.passive.name).toBe('Standing Order');
    expect(HONORIA.passive.text.length).toBeGreaterThan(20);
    // the two-finger point
    expect(HONORIA.abilities.strike.steps.map((s) => s.pose)).toEqual(['point', 'point', 'point']);
    expect(HONORIA.abilities.heavy.steps[0].pose).toBe('point');
    expect(HONORIA.abilities.tech1.steps[0].pose).toBe('point');
    // she fights from range and runs with her blink
    expect(HONORIA.abilities.strike.ai!.range[1]).toBeGreaterThan(30);
    expect(HONORIA.abilities.heavy.ai!.hold).toBeGreaterThan(1);
    expect(HONORIA.abilities.mobility.ai!.role).toBe('escape');
  });

  it('obeys the rules every kit obeys', () => {
    const ab = HONORIA.abilities;
    // strikes: 2–4 quick beats
    expect(ab.strike.steps.length).toBeGreaterThanOrEqual(2);
    expect(ab.strike.steps.length).toBeLessThanOrEqual(4);
    for (const st of ab.strike.steps) {
      expect(st.windup).toBeGreaterThanOrEqual(0.08);
      expect(st.windup).toBeLessThanOrEqual(0.2);
    }
    // heavy: charged, slowed while she holds it
    expect(ab.heavy.hold).toBeDefined();
    expect(ab.heavy.steps[0].windup).toBe(0.8);
    expect(ab.heavy.hold!.max).toBe(2);
    expect(ab.heavy.hold!.moveMul!).toBeLessThan(0.5);
    // signature, techniques and the blink's tell: at least 0.28 s
    for (const slot of ['signature', 'tech1', 'tech2', 'mobility'] as const) expect(ab[slot].steps[0].windup).toBeGreaterThanOrEqual(0.28);
    // the ultimate telegraphs for half a second or more
    expect(ab.ultimate.steps[0].windup).toBeGreaterThanOrEqual(0.5);
    expect(ab.ultimate.start).toBeDefined();
    // sparks: at most 55 m/s, light knockback, strike damage, a one-second Shock on the third only
    const proj = (arch: string) => allProjectiles().find((p) => p.arch === arch)!;
    for (const arch of ['honoria.citation', 'honoria.citationThird']) {
      const p = proj(arch);
      expect(p.speed as number).toBeGreaterThanOrEqual(14);
      expect(p.speed as number).toBeLessThanOrEqual(55);
      expect(p.range).toBe(40);
      expect(p.hit.damage).toBe(16);
      expect(p.hit.knock!).toBeGreaterThanOrEqual(2);
      expect(p.hit.knock!).toBeLessThanOrEqual(4);
    }
    expect(proj('honoria.citation').hit.statuses ?? []).toEqual([]);
    expect(proj('honoria.citationThird').hit.statuses).toEqual([[Status.Shocked, 1]]);
    // the beam: lightning after a charge may outrun everything; heavy knockback 8–14
    const beam = proj('honoria.summaryJudgment');
    expect(beam.speed as number).toBeGreaterThan(200);
    expect(beam.range).toBe(60);
    expect(beam.damage).toEqual([45, 110]);
    expect(beam.knock).toEqual([8, 14]);
    expect(beam.hit.guardBreak).toBe(true);
    expect(beam.hit.weight).toBe('heavy');
    // everything she throws is lightning that shocks
    for (const p of allProjectiles().filter((q) => q.arch.startsWith('honoria.'))) {
      expect(p.hit.verb).toBe('shock');
      expect(p.hit.element).toBe('lightning');
      for (const s of p.hit.statuses ?? []) expect(s[1]).toBeLessThanOrEqual(TUNING.hardCcMax);
    }
  });
});

// ---------------------------------------------------------------------------
describe('Honoria: Citation (strike)', () => {
  it('thin sparks for 16 each; the third in a row Shocks for a second', () => {
    const { r, a, b } = duel(20);
    b.mods.knockTaken = 0;
    for (let i = 0; i < 3; i++) {
      r.tap(a, 'strike');
      r.run(0.6);
      if (i === 0) expect(a.breath).toBe(100 - TUNING.strikeBreath);
      if (i < 2) expect(r.sim.hasStatus(b, Status.Shocked)).toBe(false);
    }
    expect(r.seen.action.filter((e) => e.f === a && e.phase === 'release').map((e) => e.pose)).toEqual(['point', 'point', 'point']);
    expect(r.seen.entitySpawn.filter((e) => e.kind === 'proj').map((e) => e.arch)).toEqual(['honoria.citation', 'honoria.citation', 'honoria.citationThird']);
    const hits = direct(r, a, b);
    expect(hits.map((h) => h.damage)).toEqual([16, 16, 16]);
    expect(hits[0].element).toBe('lightning');
    expect(hits[0].ability).toBe('honoria.citation');
    expect(hits[0].dir.z).toBeLessThan(-0.9); // pushed straight away from her
    // Shocked by the third: one second from the moment it landed
    expect(r.sim.hasStatus(b, Status.Shocked)).toBe(true);
    expect(r.seen.status.filter((s) => s.f === b && s.status === Status.Shocked && s.on).length).toBe(1);
    expect(b.statuses[Status.Shocked].until).toBeGreaterThan(r.sim.time + 0.5);
    expect(b.statuses[Status.Shocked].until).toBeLessThanOrEqual(r.sim.time + 1);
    r.run(1);
    expect(r.sim.hasStatus(b, Status.Shocked)).toBe(false);
  });

  it('flies forty metres and no further, at 55 m/s', () => {
    const near = duel(39);
    near.b.mods.knockTaken = 0;
    near.r.tap(near.a, 'strike');
    let landed = -1;
    for (let i = 0; i < 90 && landed < 0; i++) {
      near.r.step();
      if (direct(near.r, near.a, near.b).length > 0) landed = near.r.sim.time;
    }
    const thrown = near.r.seen.entitySpawn.find((e) => e.kind === 'proj')!.born;
    expect(landed - thrown).toBeGreaterThan(38 / 55 - 0.05);
    expect(landed - thrown).toBeLessThan(39 / 55 + 0.05);

    const far = duel(41.5);
    mash(far.r, far.a, 1.6);
    far.r.run(1.5);
    expect(direct(far.r, far.a, far.b).length).toBe(0);
    expect(far.b.hp).toBe(300);
    expect(far.r.sim.projList.filter((p) => p.alive).length).toBe(0);
  });

  it('a beat every half second: 32 damage a second, inside the ranged band', () => {
    const { r, a, b } = duel(20);
    b.mods.knockTaken = 0;
    a.lastSpendAt = 1e9; // (Breath is not the subject here)
    const times: number[] = [];
    let seen = 0;
    for (let i = 0; times.length < 10 && i < 2000; i++) {
      a.breath = 100;
      a.intent.strike = i % 2 === 0;
      r.step();
      const now = releases(r, a, 'honoria.citation');
      if (now > seen) { seen = now; times.push(r.sim.time); }
    }
    a.intent.strike = false;
    const cycle = times[9] - times[6]; // one chain of three
    expect(cycle / 3).toBeGreaterThan(0.45);
    expect(cycle / 3).toBeLessThan(0.55);
    const dps = 48 / cycle;
    expect(dps).toBeGreaterThanOrEqual(30);
    expect(dps).toBeLessThanOrEqual(38);
    r.run(1);
    expect(direct(r, a, b).length).toBe(10);
  });
});

// ---------------------------------------------------------------------------
describe('Honoria: Summary Judgment (heavy)', () => {
  it('a short hold still charges to the minimum: 0.8 s, 45 damage, breaking guard, for 25 Breath', () => {
    const { r, a, b } = duel(30);
    const t = judge(r, a, 0.25, b, true);
    expect(t).toBeGreaterThan(0.78);
    expect(t).toBeLessThan(0.86);
    const res = direct(r, a, b);
    expect(res.length).toBe(1);
    expect(res[0].damage).toBeGreaterThanOrEqual(45);
    expect(res[0].damage).toBeLessThan(48);
    expect(res[0].weight).toBe('heavy');
    expect(res[0].ability).toBe('honoria.summaryJudgment');
    expect(res[0].element).toBe('lightning');
    const sent = r.seen.hitSent.at(-1)!.spec;
    expect(sent.guardBreak).toBe(true);
    expect(sent.verb).toBe('shock');
    expect(a.breath).toBeGreaterThanOrEqual(100 - TUNING.heavyBreath);
    expect(a.breath).toBeLessThan(100 - TUNING.heavyBreath + 12);
    expect(releases(r, a, 'honoria.citation')).toBe(0); // a hold is the beam, never a spark
  });

  it('two seconds of charge: 110 at sixty metres, there almost at once, thrown hard along the beam', () => {
    const { r, a, b } = duel(58);
    const z0 = b.body.pos.z;
    a.intent.move.moveX = 1;
    a.intent.strike = true;
    let released = -1, landed = -1;
    const t0 = r.sim.time;
    for (let i = 0; i < 400 && landed < 0; i++) {
      if (i >= Math.round(2.05 / DT)) a.intent.strike = false;
      lookAt(a, b.body.pos);
      r.step();
      if (released < 0 && releases(r, a, 'honoria.summaryJudgment') > 0) released = r.sim.time - t0;
      if (direct(r, a, b).length > 0) landed = r.sim.time - t0;
    }
    a.intent.move.moveX = 0;
    expect(released).toBeGreaterThan(2);
    expect(released).toBeLessThan(2.12);
    // near-instant: under a quarter of a second to cross fifty-eight metres
    expect(landed - released).toBeLessThan(0.25);
    const res = direct(r, a, b)[0];
    expect(res.damage).toBeCloseTo(110, 6);
    expect(b.hp).toBeCloseTo(190, 6);
    r.run(1.5);
    expect(z0 - b.body.pos.z).toBeGreaterThan(3.5); // knocked further away
    expect(Math.abs(b.body.pos.x)).toBeLessThan(2.5);
    // never a one-shot, even of the frailest of the roster
    expect(110).toBeLessThan(175);
  });

  it('shows its aim line all through the charge, slows her, and leaves a beam cue from hand to target', () => {
    const { r, a, b } = duel(30);
    a.intent.strike = true;
    r.run(1.5);
    const lines = cues(r, 'telegraph.line');
    expect(lines.length).toBeGreaterThanOrEqual(5); // every quarter second from the moment the hold becomes a charge
    expect(lines.length).toBeLessThanOrEqual(7);
    for (const c of lines) {
      expect(c.scale).toBe(60);
      expect(c.dur).toBeCloseTo(0.3, 6);
      expect(c.pos.y).toBeCloseTo(0, 3);
      expect(c.dir.y).toBeCloseTo(0, 6);
      expect(c.dir.z).toBeCloseTo(-1, 6);
    }
    const aims = cues(r, 'honoria.summaryJudgmentAim');
    expect(aims.length).toBe(lines.length);
    for (const c of aims) {
      expect(c.scale).toBeGreaterThan(28);
      expect(c.scale).toBeLessThan(30.5); // from her hand to the dummy in the crosshair
    }
    expect(direct(r, a, b).length).toBe(0); // nothing has been fired yet
    expect(cues(r, 'honoria.summaryJudgment').length).toBe(0);
    a.intent.strike = false;
    r.run(0.4);
    const beam = cues(r, 'honoria.summaryJudgment');
    expect(beam.length).toBe(1);
    expect(beam[0].scale).toBeGreaterThan(28);
    expect(beam[0].scale).toBeLessThan(30.5);
    expect(beam[0].dur).toBeCloseTo(0.25, 6);
    expect(Math.hypot(beam[0].dir.x, beam[0].dir.y, beam[0].dir.z)).toBeCloseTo(1, 6);
    expect(beam[0].dir.z).toBeLessThan(-0.99);
    const end = cues(r, 'honoria.summaryJudgmentEnd');
    expect(end.length).toBe(1);
    expect(end[0].pos.z).toBeGreaterThan(69);
    expect(end[0].pos.z).toBeLessThan(71.5); // on the dummy, thirty metres out
    expect(direct(r, a, b).length).toBe(1);
    expect(cues(r, 'telegraph.line').length).toBe(lines.length); // the line goes when the beam does
    // and then a long recovery: no spark for a second
    r.tap(a, 'strike');
    r.run(0.6);
    expect(releases(r, a, 'honoria.citation')).toBe(0);
    r.run(0.6);
    r.tap(a, 'strike');
    r.run(0.3);
    expect(releases(r, a, 'honoria.citation')).toBe(1);

    // she crawls while she charges: a third of her walking pace
    const slow = duel(30);
    slow.a.intent.move.moveX = 1;
    slow.r.run(0.5);
    slow.a.intent.strike = true;
    slow.r.run(0.4); // (the hold has become the charge)
    const x0 = slow.a.body.pos.x;
    slow.r.run(1);
    const crawled = slow.a.body.pos.x - x0;
    expect(crawled).toBeGreaterThan(5 * 0.35 * 0.8);
    expect(crawled).toBeLessThan(5 * 0.35 * 1.2);
    slow.a.intent.strike = false;
    slow.a.intent.move.moveX = 0;
  });

  it('stops at sixty metres and at walls', () => {
    const far = duel(62.5);
    judge(far.r, far.a, 2.1, far.b, true);
    expect(far.b.hp).toBe(300);
    expect(cues(far.r, 'honoria.summaryJudgment')[0].scale).toBeCloseTo(60, 0);

    // the wall at z = -40 stands between them
    const r = makeRig();
    const a = r.add('honoria', { pos: v3(0, 0, -20), yaw: 0 });
    const b = r.add('dummy', { pos: v3(0, 0, -50), yaw: Math.PI });
    judge(r, a, 2.1, null);
    expect(b.hp).toBe(300);
    const beam = cues(r, 'honoria.summaryJudgment')[0];
    expect(beam.scale).toBeGreaterThan(18.5);
    expect(beam.scale).toBeLessThan(20);
    const end = cues(r, 'honoria.summaryJudgmentEnd')[0];
    expect(end.pos.z).toBeGreaterThan(WALL_Z);
    expect(end.pos.z).toBeLessThan(WALL_Z + 1.2);
  });

  it('goes through a raised guard', () => {
    const { r, a, b } = duel(25, 'test.brawler');
    b.maxHp = 300; b.hp = 300;
    r.press(b, 'guard');
    r.run(0.6); // long past the Turn window
    judge(r, a, 2.1, b, true);
    const res = direct(r, a, b)[0];
    expect(res.flags & HitFlag.GuardBroken).toBeTruthy();
    expect(res.flags & HitFlag.Turned).toBeFalsy();
    expect(b.hp).toBeLessThan(300);
  });
});

// ---------------------------------------------------------------------------
describe('Honoria: Arc Fence (signature)', () => {
  const posts = (r: Rig) => r.sim.zoneList.filter((z) => z.alive && z.arch === 'honoria.arcFence');

  /** She stands at the origin looking down −Z and a little down: the fence is strung about 5.2 m ahead, along X. */
  function fenced() {
    const r = makeRig();
    const a = r.add('honoria', { pos: v3(0, 0, 0), yaw: 0 });
    face(a, 0, -0.3);
    r.tap(a, 'signature');
    r.run(0.6);
    expect(releases(r, a, 'honoria.arcFence')).toBe(1);
    expect(posts(r).length).toBe(0); // still being strung: 0.4 s after the release
    r.run(0.2);
    const zone = posts(r)[0];
    return { r, a, zone };
  }

  it('strings eight metres of fence across her aim for eight seconds, on a 12 s cooldown', () => {
    const { r, a, zone } = fenced();
    // live: a row of eight posts a metre apart, across her line of sight
    const row = posts(r);
    expect(row.length).toBe(8);
    expect(row.map((z) => Math.round(z.pos.x * 10) / 10).sort((p, q) => p - q)).toEqual([-3.5, -2.5, -1.5, -0.5, 0.5, 1.5, 2.5, 3.5]);
    for (const z of row) {
      expect(z.radius).toBe(0.5);
      expect(z.pos.z).toBeGreaterThan(-5.6);
      expect(z.pos.z).toBeLessThan(-4.8);
      expect(z.pos.y).toBeCloseTo(0, 3);
      expect(z.yaw).toBeCloseTo(0, 6);
      expect(z.owner).toBe(a.id);
      expect(z.def.statuses).toEqual([[Status.Shocked, 1.5]]); // harmful ground: bots steer round it
    }
    const strung = cues(r, 'honoria.arcFence')[0];
    expect(strung.scale).toBe(8);
    expect(strung.dur).toBeCloseTo(8.4, 6);
    expect(Math.abs(strung.dir.x)).toBeCloseTo(1, 6); // along X: across her line of sight
    expect(strung.dir.z).toBeCloseTo(0, 6);
    const tell = cues(r, 'telegraph.line')[0];
    expect(tell.scale).toBe(8);
    expect(tell.dur).toBeCloseTo(0.4, 6);
    expect(Math.abs(tell.pos.x)).toBeCloseTo(4, 3); // from one end
    expect(a.slots.signature.readyAt).toBeGreaterThan(r.sim.time + 10.5);
    expect(a.slots.signature.readyAt).toBeLessThanOrEqual(r.sim.time + 12);
    r.tap(a, 'signature');
    expect(r.seen.denied.at(-1)).toMatchObject({ slot: 'signature', why: 'cooldown' });
    // eight seconds live (after 0.4 s of stringing), then gone
    r.run(7.5);
    expect(posts(r).length).toBe(8);
    r.run(0.6);
    expect(posts(r).length).toBe(0);
    expect(zone.alive).toBe(false);
    const late = r.add('test.brawler', { pos: v3(0, 0, -8), yaw: Math.PI });
    late.intent.move.moveY = 1;
    r.run(1.5);
    expect(late.body.pos.z).toBeGreaterThan(-4);
    expect(late.hp).toBe(100);
  });

  it('whoever crosses takes 20 and is Shocked for 1.5 s; going round it costs nothing', () => {
    const { r, a, zone } = fenced();
    const through = r.add('test.brawler', { pos: v3(1, 0, -9), yaw: Math.PI });
    const round = r.add('test.brawler', { pos: v3(6, 0, -9), yaw: Math.PI });
    through.intent.move.moveY = 1;
    round.intent.move.moveY = 1;
    let at = -1;
    for (let i = 0; i < 120 && at < 0; i++) {
      r.step();
      if (direct(r, a, through).length > 0) at = r.sim.time;
    }
    expect(at).toBeGreaterThan(0);
    const res = direct(r, a, through)[0];
    expect(res.damage).toBeCloseTo(20, 6);
    expect(res.ability).toBe('honoria.arcFence');
    expect(res.element).toBe('lightning');
    expect(Math.abs(through.body.pos.z - zone.pos.z)).toBeLessThan(0.8); // caught on the line
    expect(r.sim.hasStatus(through, Status.Shocked)).toBe(true);
    expect(through.statuses[Status.Shocked].until).toBeCloseTo(r.sim.time + 1.5, 1);
    const zap = cues(r, 'honoria.arcFenceShock')[0];
    expect(zap.target).toBe(through.id);
    expect(zap.dir.z).toBeGreaterThan(0.99); // the way he was walking
    // rigid on the line for a second and a half; hit once, not once a tick
    r.run(1.4);
    expect(Math.abs(through.body.pos.z - zone.pos.z)).toBeLessThan(0.8);
    r.run(1.6);
    expect(direct(r, a, through).length).toBe(1);
    expect(through.body.pos.z).toBeGreaterThan(zone.pos.z + 2); // walked on
    // the one who went round the end was never touched
    expect(round.body.pos.z).toBeGreaterThan(0);
    expect(round.hp).toBe(100);
    expect(direct(r, a, round).length).toBe(0);
  });

  it('catches a dash straight through it, ignores her own side, and is not live while it is being strung', () => {
    const { r, a, zone } = fenced();
    const b = r.add('test.brawler', { pos: v3(-2, 0, -9), yaw: Math.PI });
    r.sim.dash(b, v3(0, 0, 1), 8, 0.2); // 40 m/s: across the line between two ticks
    r.run(0.4);
    expect(direct(r, a, b).length).toBe(1);
    expect(r.sim.hasStatus(b, Status.Shocked)).toBe(true);

    // she walks through her own fence, and so does a team-mate
    const own = makeRig();
    const h = own.add('honoria', { pos: v3(0, 0, 0), yaw: 0, team: 1 });
    const mate = own.add('test.brawler', { pos: v3(2, 0, 0), yaw: 0, team: 1 });
    face(h, 0, -0.3);
    own.tap(h, 'signature');
    own.run(0.8);
    h.intent.move.moveY = 1;
    mate.intent.move.moveY = 1;
    own.run(2.5);
    expect(h.body.pos.z).toBeLessThan(-8);
    expect(mate.body.pos.z).toBeLessThan(-8);
    expect(own.seen.hit.length).toBe(0);
    expect(h.hp).toBe(175);

    // someone standing where it is strung is caught only when it comes alive, 0.4 s after the release
    const early = makeRig();
    const e = early.add('honoria', { pos: v3(0, 0, 0), yaw: 0 });
    const d = early.add('dummy', { pos: v3(0, 0, -5.2), yaw: Math.PI });
    face(e, 0, -0.3);
    early.tap(e, 'signature');
    early.run(0.35 + 0.3);
    expect(releases(early, e, 'honoria.arcFence')).toBe(1);
    expect(d.hp).toBe(300);
    early.run(0.25);
    expect(d.hp).toBe(280);
    expect(early.sim.hasStatus(d, Status.Shocked)).toBe(true);
    expect(zone.alive).toBe(true);

    // it falls with her
    expect(posts(r).length).toBe(8);
    r.sim.hit(b, a, hitSpec(999, 'none', 'neutral'));
    expect(a.alive).toBe(false);
    r.step(2);
    expect(posts(r).length).toBe(0);
  });

  it('works across the network: a remote fighter who crosses is hit on every client', () => {
    const c = makeCluster(2);
    const hon = c.add('honoria', 0, { pos: v3(0, 0, 0), yaw: 0 });
    const vic = c.add('test.brawler', 1, { pos: v3(0, 0, -10), yaw: Math.PI });
    face(hon[0], 0, -0.3);
    hon[0].intent.signature = true;
    c.step();
    hon[0].intent.signature = false;
    c.run(0.9);
    expect(c.clients[1].sim.zoneList.filter((z) => z.alive && z.arch === 'honoria.arcFence').length).toBe(8);
    vic[1].intent.move.moveY = 1;
    c.run(1.6);
    expect(vic[1].hp).toBe(80);
    expect(vic[0].hp).toBe(80);
    expect(c.clients[1].sim.hasStatus(vic[1], Status.Shocked)).toBe(true);
    expect(c.clients[1].seen.cue.some((q) => q.name === 'honoria.arcFenceShock' && q.target === vic[1].id)).toBe(true);
    // her passive is told too: she has been standing still
    expect(c.clients[1].seen.cue.some((q) => q.name === 'honoria.standingOrder' && q.scale === 1)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('Honoria: Warrant (tech1)', () => {
  it('marks a five-metre ring under the crosshair and strikes it for 50 after 1.2 s, on a 10 s cooldown', () => {
    const { r, a, b } = duel(30);
    const edge = r.add('dummy', { pos: v3(4, 0, 70), yaw: Math.PI });   // inside the ring
    const out = r.add('dummy', { pos: v3(6.5, 0, 70), yaw: Math.PI });  // just outside
    r.tap(a, 'tech1');
    r.run(0.3);
    expect(releases(r, a, 'honoria.warrant')).toBe(1);
    const ring = cues(r, 'telegraph.circle')[0];
    expect(ring.scale).toBe(5);
    expect(ring.dur).toBeCloseTo(1.2, 6);
    expect(ring.pos.y).toBeCloseTo(0, 3);
    expect(Math.hypot(ring.pos.x - b.body.pos.x, ring.pos.z - b.body.pos.z)).toBeLessThan(0.8); // under the one she pointed at
    const zone = r.sim.zoneList.find((z) => z.alive && z.arch === 'honoria.warrant')!;
    expect(zone.radius).toBe(5);
    r.run(1.1);
    expect(r.seen.hit.length).toBe(0); // 1.2 s of warning
    r.run(0.2);
    expect(direct(r, a, b).map((h) => h.damage)).toEqual([50]);
    expect(direct(r, a, edge).map((h) => h.damage)).toEqual([50]);
    expect(direct(r, a, b)[0].ability).toBe('honoria.warrant');
    expect(direct(r, a, b)[0].element).toBe('lightning');
    expect(out.hp).toBe(300);
    expect(cues(r, 'honoria.warrant').length).toBe(1);
    expect(zone.alive).toBe(false);
    expect(a.slots.tech1.readyAt).toBeGreaterThan(r.sim.time + 8);
    expect(a.slots.tech1.readyAt).toBeLessThanOrEqual(r.sim.time + 10);
  });

  it('reaches thirty-five metres and no further, and can be walked out of', () => {
    const { r, a, b } = duel(50);
    r.tap(a, 'tech1');
    r.run(0.4);
    const ring = cues(r, 'telegraph.circle')[0];
    expect(flat(a, ring.pos.x, ring.pos.z)).toBeCloseTo(35, 1);
    r.run(1.5);
    expect(b.hp).toBe(300);

    const w = duel(20, 'test.brawler');
    w.r.tap(w.a, 'tech1');
    w.r.run(0.3);
    w.b.intent.move.moveX = 1; // sees the ring, walks out sideways
    w.r.run(1.5);
    expect(cues(w.r, 'honoria.warrant').length).toBe(1);
    expect(w.b.hp).toBe(100);
    expect(w.r.seen.hit.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('Honoria: Ground Out (tech2)', () => {
  it('hits everyone within five metres for 20 and throws them about six metres straight away from her', () => {
    const r = makeRig();
    const a = r.add('honoria', { pos: v3(0, 0, 0), yaw: 0 });
    const north = r.add('dummy', { pos: v3(0, 0, -3), yaw: Math.PI });
    const east = r.add('dummy', { pos: v3(4.5, 0, 0), yaw: Math.PI });
    const behind = r.add('dummy', { pos: v3(0, 0, 2), yaw: 0 });
    const far = r.add('dummy', { pos: v3(-6, 0, 0), yaw: 0 });
    r.tap(a, 'tech2');
    r.run(0.2);
    expect(r.seen.hit.length).toBe(0); // 0.28 s of wind-up
    r.run(0.15);
    for (const d of [north, east, behind]) {
      const h = direct(r, a, d);
      expect(h.length).toBe(1);
      expect(h[0].damage).toBeCloseTo(20, 6);
      expect(h[0].ability).toBe('honoria.groundOut');
    }
    expect(far.hp).toBe(300);
    const burst = cues(r, 'honoria.groundOut')[0];
    expect(burst.scale).toBe(5);
    expect(burst.pos.y).toBeCloseTo(0, 3);
    r.run(2.5);
    // thrown radially: about six metres each
    expect(-north.body.pos.z - 3).toBeGreaterThan(5);
    expect(-north.body.pos.z - 3).toBeLessThan(7.5);
    expect(Math.abs(north.body.pos.x)).toBeLessThan(0.5);
    expect(east.body.pos.x - 4.5).toBeGreaterThan(5);
    expect(east.body.pos.x - 4.5).toBeLessThan(7.5);
    expect(Math.abs(east.body.pos.z)).toBeLessThan(0.5);
    expect(behind.body.pos.z - 2).toBeGreaterThan(5);
    expect(flat(far, -6, 0)).toBeLessThan(0.01);
    expect(flat(a, 0, 0)).toBeLessThan(0.01); // she does not move
    expect(a.slots.tech2.readyAt).toBeGreaterThan(r.sim.time + 6.5);
    expect(a.slots.tech2.readyAt).toBeLessThanOrEqual(r.sim.time + 10);
    for (const d of [north, east, behind, far]) expect(d.body.grounded).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('Honoria: Recess (mobility)', () => {
  /** One blink from `pos` facing `yaw` with (moveX, moveY) held when the button goes down. */
  function blink(pos: [number, number, number], yaw: number, move: [number, number] = [0, 0], air = false) {
    const r = makeRig();
    const a = r.add('honoria', { pos: v3(pos[0], air ? 0 : pos[1], pos[2]), yaw });
    if (air) { r.sim.teleport(a, v3(pos[0], pos[1], pos[2])); r.step(); }
    const from = v3(a.body.pos.x, a.body.pos.y, a.body.pos.z);
    a.intent.move.moveX = move[0]; a.intent.move.moveY = move[1];
    r.tap(a, 'mobility');
    a.intent.move.moveX = 0; a.intent.move.moveY = 0;
    return { r, a, from };
  }

  it('after a 0.3 s tell she is eight metres away: the way she moves, or straight back; 10 s cooldown', () => {
    const back = blink([0, 0, 0], 0);
    const tell = cues(back.r, 'honoria.recess')[0];
    expect(tell.scale).toBe(8);
    expect(tell.dur).toBeCloseTo(0.3, 6);
    expect(tell.dir.z).toBeCloseTo(1, 6); // she looks down -Z: back is +Z
    back.r.run(0.25);
    expect(flat(back.a, 0, 0)).toBeLessThan(0.5); // still here: the tell
    expect(cues(back.r, 'honoria.recessOut').length).toBe(0);
    back.r.run(0.1);
    expect(back.a.body.pos.z).toBeCloseTo(8, 1);
    expect(back.a.body.pos.x).toBeCloseTo(0, 3);
    expect(back.a.body.grounded).toBe(true);
    expect(cues(back.r, 'honoria.recessOut')[0].scale).toBeCloseTo(8, 6);
    expect(cues(back.r, 'honoria.recessOut')[0].pos.z).toBeLessThan(0.5);
    expect(cues(back.r, 'honoria.recessIn')[0].pos.z).toBeCloseTo(8, 1);
    expect(back.a.slots.mobility.readyAt).toBeGreaterThan(back.r.sim.time + 9);
    expect(back.a.slots.mobility.readyAt).toBeLessThanOrEqual(back.r.sim.time + 10);
    back.r.tap(back.a, 'mobility');
    expect(back.r.seen.denied.at(-1)).toMatchObject({ slot: 'mobility', why: 'cooldown' });
    // eight metres every ten seconds: artillery pace
    expect(8 / HONORIA.abilities.mobility.cooldown).toBeCloseTo(0.8, 6);

    const fwd = blink([0, 0, 0], 0, [0, 1]);
    fwd.r.run(0.4);
    expect(fwd.a.body.pos.z).toBeLessThan(-7.9);
    expect(fwd.a.body.pos.z).toBeGreaterThan(-8.3);
    const side = blink([0, 0, 0], 0, [1, 0]);
    side.r.run(0.4);
    expect(side.a.body.pos.x).toBeGreaterThan(7.9);
    expect(side.a.body.pos.x).toBeLessThan(8.3);
    expect(Math.abs(side.a.body.pos.z)).toBeLessThan(0.2);
    // the way is the one shown by the tell, even if she lets go of the stick
    const kept = blink([0, 0, 0], 0, [-1, 0]);
    kept.a.intent.move.moveY = -1;
    kept.r.run(0.4);
    expect(kept.a.body.pos.x).toBeLessThan(-7.5);
  });

  it('is safe against a wall, at a ledge, beside lava, at the edge of the map and into water', () => {
    // a wall four metres ahead: she stops in front of it, not in it and not behind it
    const wall = blink([0, 0, WALL_Z + 4], 0, [0, 1]);
    wall.r.run(1);
    expect(wall.a.body.pos.z).toBeGreaterThan(WALL_Z + 0.5 + 0.3);
    expect(wall.a.body.pos.z).toBeLessThan(WALL_Z + 2);
    expect(wall.a.body.pos.y).toBeCloseTo(0, 3);
    // nose against it: she goes nowhere, and along it she goes the whole way
    const nose = blink([0, 0, WALL_Z + 0.95], 0, [0, 1]);
    nose.r.run(1);
    expect(nose.a.body.pos.z).toBeGreaterThan(WALL_Z + 0.8);
    expect(nose.a.body.pos.y).toBeCloseTo(0, 3);
    const along = blink([0, 0, WALL_Z + 0.95], 0, [1, 0]);
    along.r.run(1);
    expect(along.a.body.pos.x).toBeGreaterThan(7.9);

    // the chasm: forward, and blind backwards, she stops short of the lip
    const lip = CHASM.x - 20;
    for (const [x, yaw, move] of [[lip - 3, -Math.PI / 2, [0, 1]], [lip - 0.6, -Math.PI / 2, [0, 1]], [lip - 2, Math.PI / 2, [0, 0]]] as const) {
      const c = blink([x, 0, 0], yaw, [move[0], move[1]]);
      c.r.run(2);
      expect(c.a.alive).toBe(true);
      expect(c.a.body.pos.y).toBeCloseTo(0, 3);
      expect(c.a.body.pos.x).toBeLessThan(lip - 0.4);
      expect(c.a.body.pos.x).toBeGreaterThanOrEqual(x - 0.01);
      expect(c.a.hp).toBe(175);
    }

    // lava: never into it
    const hot = blink([LAVA.x + 13, 0, 0], Math.PI / 2, [0, 1]);
    hot.r.run(2);
    expect(hot.a.body.pos.x).toBeGreaterThan(LAVA.x + 10.4);
    expect(hot.a.body.pos.x).toBeLessThan(LAVA.x + 13);
    expect(hot.a.hp).toBe(175);

    // the end of the map is a wall
    const rim = blink([197, 0, 100], -Math.PI / 2, [0, 1]);
    rim.r.run(1);
    expect(rim.a.body.pos.x).toBeGreaterThan(198);
    expect(rim.a.body.pos.x).toBeLessThanOrEqual(200);
    expect(finite(rim.a)).toBe(true);

    // water: she arrives afloat, not on the bottom, and can swim on
    const wet = blink([POOL.x - 13, 0, 0], -Math.PI / 2, [0, 1]);
    wet.r.run(0.5);
    expect(wet.a.body.pos.x).toBeGreaterThan(POOL.x - 5.5);
    expect(wet.a.body.swimming).toBe(true);
    expect(wet.a.body.pos.y).toBeGreaterThan(-2);
    wet.r.run(2);
    expect(wet.a.alive).toBe(true);
    expect(wet.a.hp).toBe(175);
    expect(wet.a.body.pos.y).toBeGreaterThan(-2);
  });

  it('works in the air, keeping her height, and is refused (and kept) while Rooted', () => {
    const air = blink([0, 30, 20], 0, [0, 1], true);
    const y0 = air.a.body.pos.y;
    air.r.run(0.3);
    const before = air.a.body.pos.y;
    air.r.step(2);
    expect(air.a.body.pos.z).toBeLessThan(20 - 7.5);
    expect(air.a.body.pos.y).toBeLessThan(y0);
    expect(air.a.body.pos.y).toBeGreaterThan(before - 1.5); // no sudden drop to the ground
    expect(air.a.body.grounded).toBe(false);
    air.r.run(4);
    expect(air.a.body.grounded).toBe(true);
    expect(air.a.alive).toBe(true);
    expect(finite(air.a)).toBe(true);

    // falling into the chasm she may still blink (anywhere is better)
    const fall = blink([CHASM.x, 20, 0], -Math.PI / 2, [0, 1], true);
    fall.r.run(0.5);
    expect(fall.a.body.pos.x).toBeGreaterThan(CHASM.x + 7);
    expect(finite(fall.a)).toBe(true);

    const rooted = makeRig();
    const t = rooted.add('honoria', { pos: v3(0, 0, 0) });
    rooted.sim.addStatus(t, t, Status.Rooted, 1);
    rooted.tap(t, 'mobility');
    expect(rooted.seen.denied.at(-1)).toMatchObject({ slot: 'mobility' });
    rooted.run(0.5);
    expect(t.slots.mobility.charges).toBe(1);
    expect(flat(t, 0, 0)).toBeLessThan(0.01);
  });
});

// ---------------------------------------------------------------------------
describe('Honoria: Discharge (guard)', () => {
  it('held, it is the standard guard', () => {
    const { r, a, b } = duel(3);
    r.press(a, 'guard');
    r.run(0.4);
    expect(a.guarding).toBe(true);
    r.sim.hit(b, a, hitSpec(20, 'none', 'neutral'));
    const res = r.seen.hit.at(-1)!;
    expect(res.flags & HitFlag.Blocked).toBeTruthy();
    expect(res.damage).toBeCloseTo(20 * (1 - TUNING.guardReduction), 6);
  });

  it('a Turn pops the shot instead of returning it, and the crackle pops what follows', () => {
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
    const crackle = r.sim.zoneList.find((z) => z.alive && z.arch === 'honoria.discharge')!;
    expect(crackle).toBeDefined();
    expect(crackle.radius).toBe(3);
    const cue = cues(r, 'honoria.discharge')[0];
    expect(cue.dur).toBeCloseTo(0.45, 6);
    expect(cue.scale).toBe(3);
    expect(cue.target).toBe(b.id);
    expect(second.alive).toBe(true); // still four metres out
    r.run(0.25);
    expect(second.alive).toBe(false); // popped as it entered the crackle
    expect(a.hp).toBe(175);
    expect(r.seen.hit.filter((h) => h.victim === a.id).length).toBe(1);
    // a shot from ten metres away Shocks nobody
    expect(b.hp).toBe(100);
    expect(r.sim.hasStatus(b, Status.Shocked)).toBe(false);
    r.run(0.3);
    expect(r.sim.zoneList.some((z) => z.alive && z.arch === 'honoria.discharge')).toBe(false); // 0.45 s
    expect(a.stats.turns).toBe(1);
  });

  it('a Turned melee blow Shocks the attacker for a second', () => {
    const { r, a, b } = duel(2.5, 'test.brawler');
    r.tap(b, 'strike');
    r.step(2);
    r.tap(a, 'guard');
    r.run(0.2);
    const turned = r.seen.hit.find((h) => h.victim === a.id)!;
    expect(turned.flags & HitFlag.Turned).toBeTruthy();
    expect(a.hp).toBe(175);
    const zap = direct(r, a, b);
    expect(zap.length).toBe(1);
    expect(zap[0].damage).toBeCloseTo(6, 6);
    expect(zap[0].ability).toBe('honoria.discharge');
    expect(zap[0].element).toBe('lightning');
    expect(r.sim.hasStatus(b, Status.Shocked)).toBe(true);
    expect(b.statuses[Status.Shocked].until).toBeGreaterThan(r.sim.time + 0.7);
    expect(b.statuses[Status.Shocked].until).toBeLessThanOrEqual(r.sim.time + 1);
    r.run(1.1);
    expect(r.sim.hasStatus(b, Status.Shocked)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('Honoria: Standing Order (passive)', () => {
  it('a second of standing still switches it on; a step switches it off', () => {
    const r = makeRig();
    const a = r.add('honoria', { pos: v3(0, 0, 100) });
    r.run(0.9);
    expect(a.vars.order ?? 0).toBe(0);
    r.run(0.2);
    expect(a.vars.order).toBe(1);
    expect(cues(r, 'honoria.standingOrder').map((c) => c.scale)).toEqual([1]);
    a.intent.move.moveY = 1;
    r.run(0.3);
    expect(a.vars.order).toBe(0);
    expect(cues(r, 'honoria.standingOrder').map((c) => c.scale)).toEqual([1, 0]);
    a.intent.move.moveY = 0;
    r.run(0.6);
    expect(a.vars.order).toBe(0); // the second starts again once she has stopped
    r.run(1);
    expect(a.vars.order).toBe(1);
    // nothing to stand on: no order
    r.sim.teleport(a, v3(0, 20, 100));
    r.run(0.3);
    expect(a.vars.order).toBe(0);
    // sparks and techniques do not break it
    r.run(3);
    expect(a.vars.order).toBe(1);
    r.tap(a, 'strike'); r.run(0.6);
    r.tap(a, 'tech1'); r.run(0.9);
    expect(a.vars.order).toBe(1);
  });

  it('standing still, Summary Judgment charges 30% faster: full in 1.54 s instead of 2', () => {
    // moving: 1.6 s of hold is two thirds of the charge
    const walk = duel(30);
    const tw = judge(walk.r, walk.a, 1.6, walk.b, true);
    expect(tw).toBeGreaterThan(1.58);
    expect(tw).toBeLessThan(1.66);
    const moving = direct(walk.r, walk.a, walk.b)[0].damage;
    expect(moving).toBeGreaterThan(45 + 65 * 0.62);
    expect(moving).toBeLessThan(45 + 65 * 0.74);

    // still for a second first: the same hold is a full charge
    const still = duel(30);
    still.r.run(1.2);
    expect(still.a.vars.order).toBe(1);
    judge(still.r, still.a, 1.6, null);
    expect(direct(still.r, still.a, still.b)[0].damage).toBeCloseTo(110, 6);

    // and the least it can do comes sooner too: 0.8 / 1.3 s
    const quick = duel(30);
    quick.r.run(1.2);
    const tq = judge(quick.r, quick.a, 0.25, null);
    expect(tq).toBeGreaterThan(0.6);
    expect(tq).toBeLessThan(0.67);
    expect(direct(quick.r, quick.a, quick.b)[0].damage).toBeLessThan(48);

    // a KO starts the second again
    const ko = duel(30);
    ko.r.run(1.2);
    ko.r.sim.hit(ko.b, ko.a, hitSpec(999, 'none', 'neutral'));
    expect(ko.a.alive).toBe(false);
    ko.r.run(TUNING.respawnDelay + 0.3);
    expect(ko.a.alive).toBe(true);
    expect(ko.a.vars.order).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('Honoria: Capital Session (ultimate)', () => {
  it('needs a full meter, telegraphs, and empties it', () => {
    const { r, a } = duel(60);
    a.ult = 99;
    r.tap(a, 'ultimate');
    expect(r.seen.denied.at(-1)).toMatchObject({ slot: 'ultimate', why: 'ult' });
    r.step();
    a.ult = 100;
    r.tap(a, 'ultimate');
    const tell = cues(r, 'telegraph.circle')[0];
    expect(tell.scale).toBe(3);
    expect(tell.dur).toBeCloseTo(0.6, 6);
    expect(tell.pos.y).toBeCloseTo(0, 3);
    r.run(0.4);
    expect(a.ult).toBe(100); // paid at release, 0.6 s in
    expect(cues(r, 'honoria.capitalSession').length).toBe(0);
    r.run(0.3);
    expect(a.ult).toBeLessThan(1);
    const begin = cues(r, 'honoria.capitalSession')[0];
    expect(begin.scale).toBe(50);
    expect(begin.dur).toBe(5);
    expect(releases(r, a, 'honoria.capitalSession')).toBe(1);
  });

  it('for five seconds, once a second, rings every enemy she can see within fifty metres and strikes 0.8 s later for 30', () => {
    const r = makeRig();
    const a = r.add('honoria', { pos: v3(0, 0, -10), yaw: 0 });
    const near = r.add('dummy', { pos: v3(10, 0, 0), yaw: 0 });            // 14 m
    const far = r.add('dummy', { pos: v3(-30, 0, 25), yaw: 0 });           // 46 m
    const tooFar = r.add('dummy', { pos: v3(0, 0, 45), yaw: 0 });          // 55 m
    const hidden = r.add('dummy', { pos: v3(0, 0, WALL_Z - 3), yaw: 0 });  // 33 m, behind the wall
    for (const d of [near, far]) d.mods.knockTaken = 0;
    a.ult = 100;
    const t0 = r.sim.time;
    r.tap(a, 'ultimate');
    const x0 = a.body.pos.x;
    a.intent.move.moveX = 1;
    const times: number[] = [];
    for (let i = 0; i < 60 * 7; i++) {
      r.step();
      const n = direct(r, a, near).length;
      if (n > times.length) times.push(r.sim.time - t0);
      if (i === 200) {
        // mid-channel: busy, and barely moving
        expect(a.action !== null && a.action.phase).toBe('sustain');
        expect(a.body.pos.x - x0).toBeGreaterThan(3);
        expect(a.body.pos.x - x0).toBeLessThan(3.4 * 5 * 0.3 * 1.25);
        a.intent.move.moveX = 0;
        r.tap(a, 'strike');
      }
    }
    // five bolts, a second apart, the first 0.8 s after the 0.6 s wind-up
    expect(times.length).toBe(5);
    expect(times[0]).toBeGreaterThan(1.38);
    expect(times[0]).toBeLessThan(1.5);
    for (let i = 1; i < 5; i++) expect(times[i] - times[i - 1]).toBeCloseTo(1, 1);
    const hits = direct(r, a, near);
    for (const h of hits) {
      expect(h.damage).toBeCloseTo(30, 6);
      expect(h.weight).toBe('ult');
      expect(h.ability).toBe('honoria.capitalSession');
    }
    // 150 in all: never a one-shot
    expect(sum(hits)).toBeCloseTo(150, 6);
    expect(sum(hits)).toBeLessThan(175);
    expect(direct(r, a, far).length).toBe(5);
    expect(tooFar.hp).toBe(300);
    expect(hidden.hp).toBe(300);
    // every bolt was announced by a three-metre ring 0.8 s ahead
    const rings = cues(r, 'telegraph.circle').filter((c) => c.dur === 0.8);
    expect(rings.length).toBe(10);
    for (const c of rings) expect(c.scale).toBe(3);
    expect(rings.filter((c) => c.target === near.id).length).toBe(5);
    expect(cues(r, 'honoria.capitalSessionStrike').length).toBe(10);
    // she threw nothing else meanwhile, and is free again afterwards
    expect(releases(r, a, 'honoria.citation')).toBe(0);
    expect(a.action).toBe(null);
    r.tap(a, 'strike');
    r.run(0.3);
    expect(releases(r, a, 'honoria.citation')).toBe(1);
  });

  it('leads a target walking in a straight line, and a KO ends the session', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { r, a, b } = duel(25, 'test.brawler');
    b.maxHp = 300; b.hp = 300;
    b.body.yaw = -Math.PI / 2; b.intent.move.yaw = -Math.PI / 2; // walks along +X, across her view
    b.intent.move.moveY = 1;
    r.run(0.5);
    a.ult = 100;
    r.tap(a, 'ultimate');
    r.run(2.7);
    expect(direct(r, a, b).length).toBe(2); // both bolts so far found him
    const rings = cues(r, 'telegraph.circle').filter((c) => c.dur === 0.8);
    expect(rings.length).toBe(3);
    r.sim.hit(b, a, hitSpec(999, 'none', 'neutral'));
    expect(a.alive).toBe(false);
    r.run(3);
    expect(cues(r, 'telegraph.circle').filter((c) => c.dur === 0.8).length).toBe(3); // no more rings
    expect(a.action).toBe(null);
    expect(errors).not.toHaveBeenCalled(); // the ring already on the ground ran its course without trouble
  });
});

// ---------------------------------------------------------------------------
describe('Honoria: balance and safety', () => {
  /** Time to take a 200-health dummy, 25 m away, from full to nothing. */
  function timeToDefeat(play: (r: Rig, a: Fighter, b: Fighter, tick: number) => void): number {
    const { r, a, b } = duel(25);
    b.maxHp = 200; b.hp = 200;
    r.run(1.2); // she has taken her stance
    const t0 = r.sim.time;
    for (let i = 0; i < 60 * 20 && b.alive; i++) {
      play(r, a, b, i);
      r.step();
    }
    expect(b.alive).toBe(false);
    return r.sim.time - t0;
  }

  it('defeats a 200-health dummy in 4–9 s with sensible play', () => {
    // nothing but sparks
    const sparks = timeToDefeat((_r, a, b, i) => {
      lookAt(a, b.body.pos);
      a.intent.strike = i % 2 === 0;
    });
    expect(sparks).toBeGreaterThanOrEqual(4);
    expect(sparks).toBeLessThanOrEqual(9);

    // the opening she is built for: Warrant, a full Summary Judgment, then sparks
    const opener = timeToDefeat((r, a, b, i) => {
      lookAt(a, b.body.pos);
      a.intent.tech1 = i === 0;
      const beams = releases(r, a, 'honoria.summaryJudgment');
      if (i < 50) a.intent.strike = false;
      else if (beams === 0) a.intent.strike = true; // held until it lets go by itself, fully charged
      else a.intent.strike = i % 2 === 0;
    });
    expect(opener).toBeGreaterThanOrEqual(4);
    expect(opener).toBeLessThanOrEqual(9);
    expect(opener).toBeLessThan(sparks);

    // the fastest she can possibly be: Warrant, a full beam let go the instant it is full, then a snap beam
    const fastest = timeToDefeat((r, a, b, i) => {
      lookAt(a, b.body.pos);
      a.intent.tech1 = i === 0;
      const act = a.action;
      const full = releases(r, a, 'honoria.summaryJudgment') === 0 ? 2 : 0.8;
      if (i < 48) a.intent.strike = false;
      else if (act === null) a.intent.strike = true; // press
      else if (act.phase === 'recover') a.intent.strike = false;
      else a.intent.strike = !(act.slot === 'heavy' && act.phase === 'charge' && act.t >= full); // let go when it is charged
    });
    expect(fastest).toBeGreaterThanOrEqual(4);
    expect(fastest).toBeLessThanOrEqual(opener);
  });

  it('using every move with no target, at a cliff edge and in the air throws nothing', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const everything = (r: Rig, a: Fighter): void => {
      mash(r, a, 1.8);
      r.hold(a, 'strike', 1.2);
      r.run(1.5);
      r.tap(a, 'signature'); r.run(0.8);
      r.tap(a, 'tech1'); r.run(1);
      r.tap(a, 'tech2'); r.run(0.7);
      r.tap(a, 'mobility'); r.run(0.6);
      r.tap(a, 'guard'); r.run(0.8);
      r.hold(a, 'guard', 0.5); r.run(0.2);
      a.ult = 100;
      r.tap(a, 'ultimate'); r.run(6.2);
      mash(r, a, 1.2);
      r.run(3);
    };

    // open ground, nobody there
    const open = makeRig();
    const a = open.add('honoria', { pos: v3(0, 0, 100) });
    everything(open, a);
    expect(finite(a)).toBe(true);
    expect(a.alive).toBe(true);
    expect(a.hp).toBe(175);
    for (const slot of ['heavy', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'] as const) {
      expect(releases(open, a, HONORIA.abilities[slot].id)).toBe(1);
    }
    expect(open.seen.hit.length).toBe(0);
    expect(open.sim.zoneList.filter((z) => z.alive).length).toBe(0);
    expect(open.sim.projList.filter((p) => p.alive).length).toBe(0);

    // on the lip of the chasm, facing the drop and with her back to it: she stays on it
    for (const yaw of [-Math.PI / 2, Math.PI / 2]) {
      const edge = makeRig();
      const b = edge.add('honoria', { pos: v3(CHASM.x - 20.6, 0, 0), yaw });
      everything(edge, b);
      expect(finite(b)).toBe(true);
      expect(b.alive).toBe(true);
      expect(b.body.pos.y).toBeCloseTo(0, 3);
      expect(b.body.pos.x).toBeLessThan(CHASM.x - 20);
      expect(releases(edge, b, 'honoria.recess')).toBe(1);
    }

    // falling from high up: one press of each, close together
    const air = makeRig();
    const c = air.add('honoria', { pos: v3(0, 0, 100) });
    air.sim.teleport(c, v3(0, 60, 100));
    air.step();
    c.ult = 100;
    air.tap(c, 'strike'); air.run(0.3);
    air.tap(c, 'signature'); air.run(0.7);
    air.tap(c, 'tech1'); air.run(0.9);
    air.tap(c, 'tech2'); air.run(0.6);
    air.tap(c, 'mobility'); air.run(0.5);
    air.hold(c, 'strike', 0.5); air.run(0.2);
    air.tap(c, 'ultimate'); air.run(0.8);
    air.tap(c, 'guard'); air.run(8);
    expect(finite(c)).toBe(true);
    expect(c.alive).toBe(true);
    expect(c.body.grounded).toBe(true);

    // in the pool, swimming
    const pool = makeRig();
    const d = pool.add('honoria', { pos: v3(POOL.x, 0, 0) });
    pool.run(1);
    everything(pool, d);
    expect(finite(d)).toBe(true);
    expect(d.alive).toBe(true);
    expect(d.hp).toBe(175);

    expect(errors).not.toHaveBeenCalled();
  });

  it('her lightning answers the world: it arcs through the Soaked', () => {
    const { r, a, b } = duel(20);
    const wet = r.add('dummy', { pos: v3(3, 0, 80), yaw: Math.PI });
    r.sim.addStatus(b, b, Status.Soaked, 5);
    r.sim.addStatus(wet, wet, Status.Soaked, 5);
    r.tap(a, 'strike');
    r.run(0.6);
    const res = direct(r, a, b).at(-1)!;
    expect(res.reaction).toBe('arc');
    expect(res.damage).toBeCloseTo(24, 6); // half as much again
    expect(direct(r, a, wet).length).toBe(1); // and it jumped to the one beside him
  });
});
