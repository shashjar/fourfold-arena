// Tobias Grote, "the Carillon": Galecaller of sound, Concord bell-ringer, the displacement bruiser.
//
// PRESENTATION NOTES
// ==================
// Tobias is huge, gentle and slow: bell-shaped bronze pauldrons, a bell-rope sash, ear-muffs. He Calls sound,
// which the game treats as air. Every move is a clap or an open palm, and every clap throws a visible ring:
// bronze (main) rims with a slate-blue pressure haze inside and parchment-white flashes on impact. Rings are
// thick, round and heavy, they travel as expanding arcs and they wobble the ground dust as they pass. Sound
// design is bells throughout: hand-bell for small things, tenor bell for the heavy, a cathedral bourdon for
// the ultimate. Nothing he does is sharp or fast; it is weight and after-ring.
//
// Moves
// - Clapper (strike, `tobias.clapper`): a left palm thrust, then a harder right one. Each pushes a bronze
//   half-ring out in front of him that widens to the cone and fades at 8 m. Sound: a muffled "tonk", then a
//   fuller "dong". The second ring is thicker and leaves a white flash on whoever it hits.
// - Toll (heavy, `tobias.toll`): he draws both arms wide while held (a low hum climbs, bronze light gathers
//   between the palms, the pauldrons start to ring) and claps: a wall-sized ring blasts down a 10 m cone,
//   flattening grass and throwing people. Sound: one full tenor-bell stroke with a long tail.
// - Ring Out (signature, `tobias.ringOut`): a clap sends out a slow, humming orb of nested bronze rings the
//   size of a beach ball. On contact, at 18 m, or when he claps again, it rings out: a 4 m sphere of
//   concentric rings and a rising "dinnng" that lifts everyone caught off their feet.
// - Damper (tech1, `tobias.damper`): palms pressed down flat: a 6 m dome of slate-blue hush settles round
//   him, its surface like the skin of a drum. Sound inside is muffled. Shots that enter visibly slow, shrink
//   and lose their glow, with a soft "thup".
// - Rally Peal (tech2, `tobias.rallyPeal`): he raises a fist and rings it like a hand-bell: a bright, quick
//   bronze ring runs out 10 m along the ground, and each ally it passes gets a thin bell-shaped shimmer
//   (the shield) while ice, roots and mud shake off them.
// - Sound Barrier (mobility, `tobias.soundBarrier`): a shoulder-first lunge with a white vapour cone at the
//   front and a flat "boom". Enemies he reaches near its end are bowled ahead of him; ones he meets early
//   are thrown clear to the side. On the ground he pulls up short at the brink of a deep drop or lava.
// - Standing Wave (guard): he holds both palms out and the air in front of him stands in visible ripples, a
//   3 m frontal arc of slow bronze bands (it forms a quarter second after the guard goes up). Shots that
//   touch it ping away; enemies who walk into it are leaned back out as if into a gale.
// - Grand Peal (ultimate, `tobias.grandPeal`): a ghostly bronze bell, 14 m across the lip, fades in over him
//   during the one-second wind-up while the ground marker fills; he swings both fists down and the bell
//   strikes: one enormous bourdon note, a ground ring racing to 14 m, everyone in sight of him tossed,
//   constructs burst. Solid cover between him and a target shelters them (a construct only this once).
// - Resonance (passive): when someone he threw meets terrain hard, a second bronze ring pops at the point of
//   impact with a short, bright "ting" (the extra 20).
//
// Projectile archetypes
// - `tobias.ringOut`: the slow orb (20 m/s, 18 m). Removed with reason 'hit', 'world' or 'expire' when it
//   rings out ('expire' also when he detonates it); 'turned' / 'cancel' when it is taken from him quietly.
// Zone archetypes
// - `tobias.damper`: the hush dome, radius 6 m, 4 s, standing where he cast it.
// - `tobias.standingWave`: exists while he holds his guard (from 0.25 s in) and follows his feet; radius 3 m.
//   Only its frontal arc (70° either side of where he faces) is real: draw the rippled arc in front of him,
//   not a full disc.
// Cues (`pos`, `dir`, `scale`, `dur`, `target`)
// - `tobias.clapper`: a strike ring. pos = his hands; dir = aim; scale = reach in metres (8); dur 0.25 for
//   the first palm, 0.35 for the stronger second. The cone is 25° either side of dir.
// - `telegraph.cone` (Toll is charging): pos = his chest; dir = aim; scale = cone length (10); dur = seconds
//   until the earliest release; target = himself (the cone turns with him).
// - `tobias.toll`: the clap. pos = his hands; dir = aim; scale = cone length (10); dur 0.3 to 0.6 with charge.
//   Toll's cone (and its telegraph) is 29° either side of dir.
// - `tobias.ringOut`: the orb rings out. pos = centre of the burst; scale = burst radius (4); dur 0.5.
// - `tobias.damper`: the dome settles. pos = its centre on the ground; scale = radius (6); dur = 4 s.
// - `tobias.rallyPeal`: the ground ring. pos = his chest; scale = radius (10); dur 0.6.
// - `tobias.rallyPealShield`: one per fighter shielded (himself included). pos = their chest; scale = shield
//   given (25); dur 0.5; target = that fighter.
// - `tobias.soundBarrier`: the lunge. pos = his chest at the start; dir = dash direction (unit); scale =
//   metres he will travel (9; less, down to 0, when a brink stops him); dur = seconds it takes.
// - `tobias.standingWave`: the guard caught a hit. pos = his chest; dir = unit direction toward the attacker
//   (his aim when unknown); scale = damage turned aside; dur 0.3; target = the attacker or -1.
// - `telegraph.circle` + `tobias.grandPeal` (wind-up of Grand Peal): pos = his feet; scale = radius (14);
//   dur = seconds until the strike (1); target = himself.
// - `tobias.grandPealStrike`: the bell strikes. pos = his feet; scale = radius (14); dur 0.8.
// - `tobias.resonance`: the passive's extra damage. pos = where the victim hit terrain; scale = damage (20);
//   dur 0.4; target = the victim.

import { v3, type Vec3 } from '../../core/math';
import { FluidKind, type FluidSample } from '../../world/api';
import { chain, charged, flatAim, flatDir, forEachAllyInSphere, hitSpec, step } from '../kit';
import { defineFighter, defineProjectile, defineZone } from '../registry';
import {
  HitFlag, Status, TUNING,
  type AbilityDef, type AbilityStep, type Fighter, type GuardDef, type HitSpec, type ISim, type PassiveDef, type Projectile,
} from '../types';

// `f.vars` keys (all local to his own client)
/** Entity id of the Ring Out orb in flight (0 = none). */
const V_ORB = 'tobias.orb';
/** 1 when the press in progress detonated the orb instead of throwing one. */
const V_DETONATED = 'tobias.orbDetonated';
/** Entity id of the Standing Wave zone while he guards (0 = none). */
const V_WAVE = 'tobias.wave';
/** Session time the guard in progress was raised (0 = not guarding). */
const V_WAVE_AT = 'tobias.waveAt';
/** Metres the Sound Barrier lunge in progress will cover. */
const V_RUN = 'tobias.run';
/** Last victim of the passive and when, so one crash is paid for once. */
const V_RES_ID = 'tobias.resId';
const V_RES_AT = 'tobias.resAt';

const tA: Vec3 = v3();
const tB: Vec3 = v3();
const UP: Vec3 = v3(0, 1, 0);
const fluidS: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };

// ---------------------------------------------------------------------------
// Strike: Clapper
// ---------------------------------------------------------------------------

const CLAP_RANGE = 8;
/** 25° either side of his aim. */
const CLAP_HALF_ANGLE = 0.44;
/** Damage and push at the far end of a ring, as a fraction of point-blank. */
const CLAP_FALLOFF = 0.85;
const CLAP_ONE: HitSpec = hitSpec(16, 'gust', 'air', { knock: 3 });
const CLAP_TWO: HitSpec = hitSpec(22, 'impact', 'air', { knock: 4, knockUp: 1.5 });

function clap(spec: HitSpec, side: number, dur: number): AbilityStep['release'] {
  return (sim, f) => {
    sim.cue('tobias.clapper', f, { pos: sim.muzzle(f, side, tA), scale: CLAP_RANGE, dur });
    sim.hitCone(f, CLAP_RANGE, CLAP_HALF_ANGLE, spec, { falloff: CLAP_FALLOFF });
  };
}

const clapper = chain(
  {
    id: 'tobias.clapper', name: 'Clapper',
    text: 'Pushes a ring of sound down an 8 m cone with each palm, for 16 then 22; it needs no careful aim and fades with distance.',
    icon: 'palm',
    ai: { role: 'poke', range: [0, 6.5] },
  },
  step(0.2, 0.35, 'palmL', clap(CLAP_ONE, -1, 0.25)),
  step(0.2, 0.35, 'palmR', clap(CLAP_TWO, 1, 0.35)),
);

// ---------------------------------------------------------------------------
// Heavy: Toll
// ---------------------------------------------------------------------------

const TOLL_RANGE = 10;
const TOLL_HALF_ANGLE = 0.5;
const TOLL_MIN = 0.5;
const TOLL_MAX = 1.5;
const TOLL_FALLOFF = 0.8;

const toll: AbilityDef = {
  ...charged(
    {
      id: 'tobias.toll', name: 'Toll',
      text: 'Hold, then clap: a blast down a 10 m cone for 30 to 60 that breaks guard and hurls everyone in it away.',
      icon: 'clap', min: TOLL_MIN, max: TOLL_MAX, recover: 0.5, pose: 'clap', moveMul: 0.5,
      ai: { role: 'burst', range: [0, 8], hold: 1.3 },
    },
    (sim, f, charge) => {
      const spec = hitSpec(30 + 30 * charge, 'gust', 'air', {
        knock: 8 + 6 * charge, knockUp: 3 + 2 * charge, weight: 'heavy', guardBreak: true,
      });
      sim.cue('tobias.toll', f, { pos: sim.muzzle(f, 0, tA), scale: TOLL_RANGE, dur: 0.3 + 0.3 * charge });
      sim.hitCone(f, TOLL_RANGE, TOLL_HALF_ANGLE, spec, { falloff: TOLL_FALLOFF });
    },
  ),
  // the charge is timed from the press: by the time the hold becomes a heavy this much of the minimum is left
  start: (sim, f) => {
    sim.cue('telegraph.cone', f, { scale: TOLL_RANGE, dur: TOLL_MIN - TUNING.heavyHoldThreshold, target: f.id });
  },
};

// ---------------------------------------------------------------------------
// Signature: Ring Out
// ---------------------------------------------------------------------------

const RING_COOLDOWN = 7;
const RING_RADIUS = 4;
/** 8.8 m/s up is 0.8 s in the air. */
const RING_HIT: HitSpec = hitSpec(25, 'impact', 'air', { knock: 3, knockUp: 8.8, launch: true });

/** His orb in flight, or null (also forgetting an id that has gone stale). */
function liveOrb(sim: ISim, f: Fighter): Projectile | null {
  const id = f.vars[V_ORB];
  if (!(id > 0)) return null;
  const e = sim.entities.get(id);
  if (e && e.alive && e.kind === 'proj' && e.local && e.owner === f.id && e.arch === 'tobias.ringOut') return e;
  f.vars[V_ORB] = 0;
  return null;
}

defineProjectile({
  arch: 'tobias.ringOut', element: 'air', speed: 20, radius: 0.55, life: 1.5, range: 18,
  hit: RING_HIT,
  explode: { radius: RING_RADIUS, falloff: 0.7 },
  onEnd(sim, p, reason, pos) {
    const o = sim.fighters.get(p.owner);
    if (!o) return;
    if (reason === 'hit' || reason === 'world' || reason === 'expire') {
      sim.cue('tobias.ringOut', o, { pos, dir: UP, scale: RING_RADIUS, dur: 0.5 });
    }
    // a copy sent back by a Turn belongs to someone else: only his own orb holds his cooldown
    if (o.vars[V_ORB] !== p.id) return;
    o.vars[V_ORB] = 0;
    // the slot was left live for the second press; the cooldown runs from the throw
    const left = RING_COOLDOWN * o.mods.cooldown - (sim.time - p.born);
    sim.adjustCooldown(o, 'signature', left > 0.1 ? left : 0.1);
  },
});

const ringOut: AbilityDef = {
  id: 'tobias.ringOut', name: 'Ring Out',
  text: 'Claps out a slow orb that flies 18 m and bursts on contact, or when he presses again, for 25 and a 0.8 s Launch.',
  slot: 'signature', icon: 'orb', cooldown: RING_COOLDOWN,
  // A press with an orb in flight is the second clap: it rings out at once and the rest of the move is only the gesture.
  start: (sim, f) => {
    const orb = liveOrb(sim, f);
    if (orb) {
      f.vars[V_DETONATED] = 1;
      sim.removeEntity(orb, 'expire');
    } else {
      f.vars[V_DETONATED] = 0;
    }
  },
  steps: [step(0.28, 0.25, 'clap', (sim, f) => {
    if (f.vars[V_DETONATED] === 1) {
      f.vars[V_DETONATED] = 0;
      return;
    }
    const orb = sim.spawnProjectile(f, 'tobias.ringOut');
    f.vars[V_ORB] = orb.id;
    // keep the slot ready while the orb flies, so the next press reaches `start`; its end starts the cooldown
    sim.adjustCooldown(f, 'signature', -1e6);
  })],
  ai: { role: 'control', range: [3, 15], lead: 20 },
};

// ---------------------------------------------------------------------------
// Technique 1: Damper
// ---------------------------------------------------------------------------

const DAMPER_RADIUS = 6;
const DAMPER_LIFE = 4;

defineZone({
  arch: 'tobias.damper', element: 'air', verb: 'none', radius: DAMPER_RADIUS, height: 6, life: DAMPER_LIFE,
  projectileMul: 0.4,
});

const damper: AbilityDef = {
  id: 'tobias.damper', name: 'Damper',
  text: 'Settles a 6 m dome of hush around himself for 4 s: enemy projectiles that enter lose 60% of their speed and damage.',
  slot: 'tech1', icon: 'dome', cooldown: 14,
  steps: [step(0.28, 0.25, 'pushBoth', (sim, f) => {
    const p = f.body.pos;
    sim.spawnZone(f, 'tobias.damper', p);
    sim.cue('tobias.damper', f, { pos: p, dir: UP, scale: DAMPER_RADIUS, dur: DAMPER_LIFE });
  })],
  ai: { role: 'wall', range: [8, 30] },
};

// ---------------------------------------------------------------------------
// Technique 2: Rally Peal
// ---------------------------------------------------------------------------

const RALLY_RADIUS = 10;
const RALLY_SHIELD = 25;

function rally(sim: ISim, f: Fighter, who: Fighter): void {
  sim.addShield(f, who, RALLY_SHIELD);
  sim.clearStatus(who, Status.Slowed);
  sim.clearStatus(who, Status.Rooted);
  sim.clearStatus(who, Status.Chilled);
  sim.cue('tobias.rallyPealShield', f, { pos: sim.chest(who, tB), dir: UP, scale: RALLY_SHIELD, dur: 0.5, target: who.id });
}

const rallyPeal: AbilityDef = {
  id: 'tobias.rallyPeal', name: 'Rally Peal',
  text: 'Rings a peal that gives him and allies within 10 m a 25 shield and shakes off Slowed, Rooted and Chilled.',
  slot: 'tech2', icon: 'shield', cooldown: 13,
  steps: [step(0.28, 0.25, 'raise', (sim, f) => {
    const c = sim.chest(f, tA);
    sim.cue('tobias.rallyPeal', f, { pos: c, dir: UP, scale: RALLY_RADIUS, dur: 0.6 });
    forEachAllyInSphere(sim, f, c, RALLY_RADIUS, (ally) => rally(sim, f, ally));
    rally(sim, f, f);
  })],
  ai: { role: 'buff', range: [0, 10] },
};

// ---------------------------------------------------------------------------
// Mobility: Sound Barrier
// ---------------------------------------------------------------------------

const BARRIER_DISTANCE = 9;
const BARRIER_TIME = 0.3;
const BARRIER_SPEED = BARRIER_DISTANCE / BARRIER_TIME;
/** A lunge that the brink cut to less than this gives its cooldown back, all but a second. */
const BARRIER_REFUND_UNDER = 1.5;
/** Enemies whose body comes this close to his chest during the lunge are shoved. */
const BARRIER_REACH = 1.7;
/** 8.5 m/s with a little lift shoves a healthy fighter about 3 m. */
const BARRIER_HIT: HitSpec = hitSpec(10, 'gust', 'air', { knock: 8.5, knockUp: 2 });
/** A ground lunge will not carry him over a drop deeper than this (or into lava): it stops at the brink. */
const BARRIER_SAFE_DROP = 6;

/** Ids already shoved by the lunge in progress, per fighter. */
const shoved = new WeakMap<Fighter, number[]>();
const targets: Fighter[] = [];

/** Aim, kept level when he stands and looks level or down (so the lunge runs along the ground, not into it). */
function barrierDir(sim: ISim, f: Fighter, out: Vec3): Vec3 {
  sim.aimDir(f, out);
  if (f.body.grounded && out.y < 0.12) flatDir(out, out);
  return out;
}

/**
 * How far a lunge from the ground may go: the full distance when there is ground to land on at its end,
 * otherwise as far as the last metre that still has footing.
 */
function safeRun(sim: ISim, f: Fighter, dir: Vec3, distance: number): number {
  const p = f.body.pos;
  const flat = Math.hypot(dir.x, dir.z);
  if (flat < 0.2) return distance; // straight up: he comes back down where he stood
  let last = 0;
  let end = false;
  const n = Math.ceil(distance);
  for (let i = 1; i <= n; i++) {
    const d = i < n ? i : distance;
    const x = p.x + dir.x * d, z = p.z + dir.z * d;
    const ground = sim.col.groundHeight(x, z, p.y + 1 + Math.max(0, dir.y) * d);
    const fluid = sim.world.fluidAt(x, z, fluidS);
    const lava = fluid !== null && fluid.kind === FluidKind.Lava && fluid.level > ground;
    const ok = p.y - ground <= BARRIER_SAFE_DROP && !lava && sim.world.inBounds(x, z);
    if (ok) last = d;
    end = ok;
  }
  return end ? distance : Math.max(0, last - 0.5);
}

function shoveTick(sim: ISim, f: Fighter, _dt: number, t: number): void {
  const done = shoved.get(f);
  if (!done) return;
  const near = sim.fightersInSphere(sim.chest(f, tA), BARRIER_REACH);
  let n = 0;
  for (let i = 0; i < near.length; i++) {
    const e = near[i];
    if (e !== f && sim.isEnemy(f, e) && done.indexOf(e.id) < 0) targets[n++] = e;
  }
  if (n === 0) return;
  // the way he is going
  const v = f.body.vel;
  const speed = Math.hypot(v.x, v.z);
  let fx: number, fz: number;
  if (speed > 1) { fx = v.x / speed; fz = v.z / speed; } else { flatAim(sim, f, tB); fx = tB.x; fz = tB.z; }
  // Near the end of the lunge they are bowled straight ahead and land in front of him; with most of it still
  // to run he would only trample them, so they are thrown clear to their own side of his path instead.
  const left = f.vars[V_RUN] - BARRIER_SPEED * t;
  const aside = left > 3 ? Math.min(1, (left - 3) / 3) * 1.5 : 0;
  const p = f.body.pos;
  for (let k = 0; k < n; k++) {
    const e = targets[k];
    done.push(e.id);
    // (fz, 0, -fx) is his left; which side of the path they stand on
    const side = (e.body.pos.x - p.x) * fz - (e.body.pos.z - p.z) * fx >= 0 ? aside : -aside;
    tB.x = fx + fz * side; tB.y = 0; tB.z = fz - fx * side;
    sim.hit(f, e, BARRIER_HIT, { dir: flatDir(tB, tB), ability: 'tobias.soundBarrier' });
  }
  targets.length = 0;
}

const soundBarrier: AbilityDef = {
  id: 'tobias.soundBarrier', name: 'Sound Barrier',
  text: 'Lunges 9 m where he aims with a boom, shoving every enemy he runs into 3 m out of his way for 10; on the ground he stops at a cliff\'s brink.',
  slot: 'mobility', icon: 'dash', cooldown: 9,
  steps: [step(0.1, 0.2, 'dash', (sim, f) => {
    let done = shoved.get(f);
    if (!done) { done = []; shoved.set(f, done); }
    done.length = 0;
    const dir = barrierDir(sim, f, tA);
    const dist = f.body.grounded ? safeRun(sim, f, dir, BARRIER_DISTANCE) : BARRIER_DISTANCE;
    const time = dist / BARRIER_SPEED;
    f.vars[V_RUN] = dist;
    sim.cue('tobias.soundBarrier', f, { dir, scale: dist, dur: time });
    if (dist > 0.3) sim.dash(f, dir, dist, Math.max(time, 0.05), { keep: 0.25 });
    // stopped short by a brink: the boom still shoves whoever is beside him, and the lunge is his again in a second
    const wait = f.slots.mobility.readyAt - sim.time;
    if (dist < BARRIER_REFUND_UNDER && wait > 1) sim.adjustCooldown(f, 'mobility', 1 - wait);
  })],
  sustain: { duration: BARRIER_TIME, tick: shoveTick },
  // a Rooted fighter cannot lunge: refuse the press instead of spending the cooldown on nothing
  canUse: (sim, f) => !sim.hasStatus(f, Status.Rooted),
  ai: { role: 'gapclose', range: [4, 10] },
};

// ---------------------------------------------------------------------------
// Ultimate: Grand Peal
// ---------------------------------------------------------------------------

const PEAL_RADIUS = 14;
const PEAL_WINDUP = 1;
/** 11 m/s up is the most a launch may be: a second in the air. Twenty times damage shatters any construct. */
const PEAL_HIT: HitSpec = hitSpec(70, 'impact', 'air', { knock: 6, knockUp: 11, launch: true, weight: 'ult', constructMul: 20 });

const grandPeal: AbilityDef = {
  id: 'tobias.grandPeal', name: 'Grand Peal',
  text: 'Stands a second under a giant bell, then strikes it: 70 at his side fading to 42 at 14 m, a 1 s Launch, and every enemy construct in reach destroyed.',
  slot: 'ultimate', icon: 'bell', cooldown: 0, moveMul: 0,
  start: (sim, f) => {
    const p = f.body.pos;
    sim.cue('telegraph.circle', f, { pos: p, dir: UP, scale: PEAL_RADIUS, dur: PEAL_WINDUP, target: f.id });
    sim.cue('tobias.grandPeal', f, { pos: p, dir: UP, scale: PEAL_RADIUS, dur: PEAL_WINDUP, target: f.id });
  },
  steps: [step(PEAL_WINDUP, 0.5, 'slam', (sim, f) => {
    sim.cue('tobias.grandPealStrike', f, { pos: f.body.pos, dir: UP, scale: PEAL_RADIUS, dur: 0.8 });
    sim.hitSphere(f, sim.chest(f, tA), PEAL_RADIUS, PEAL_HIT, { falloff: 0.6 });
  })],
  ai: { role: 'burst', range: [0, 10] },
};

// ---------------------------------------------------------------------------
// Guard: Standing Wave
// ---------------------------------------------------------------------------

const WAVE_RADIUS = 3;
const COS_WAVE = Math.cos(TUNING.guardHalfAngle);
/** Enemies inside the wave are leaned outward at this speed (m/s)… */
const WAVE_SPEED = 2.5;
/** …by at most this much acceleration (m/s²): enough to stop a sprint within a step, not a dash. */
const WAVE_ACCEL = 200;
/** The wave stands once the guard has been held past the Turn window. */
const WAVE_DELAY = TUNING.turnWindow;

defineZone({
  arch: 'tobias.standingWave', element: 'air', verb: 'none', radius: WAVE_RADIUS, height: 3, life: 20, affects: 'enemies',
  follow: true,
  // Runs for each enemy on that enemy's own client: a steady outward lean, only in front of him, only while he guards.
  onInside(sim, z, f, dt) {
    const o = sim.fighters.get(z.owner);
    if (!o || !o.alive || !o.guarding || !sim.rules.pvp || !(dt > 0)) return;
    const b = f.body;
    const yaw = o.body.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    let dx = b.pos.x - z.pos.x, dz = b.pos.z - z.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-3) { dx /= d; dz /= d; } else { dx = fx; dz = fz; }
    if (dx * fx + dz * fz < COS_WAVE) return; // beside or behind him
    const out = b.vel.x * dx + b.vel.z * dz;
    if (out >= WAVE_SPEED) return;
    let a = (WAVE_SPEED - out) / dt;
    if (a > WAVE_ACCEL) a = WAVE_ACCEL;
    b.externalAccel.x += dx * a;
    b.externalAccel.z += dz * a;
  },
});

const standingWave: GuardDef = {
  name: 'Standing Wave',
  text: 'Frontal projectiles are deflected for nothing, and enemies in front of him are held 3 m away while he guards.',
  icon: 'wave',
  projectileReduction: 1,
  moveMul: 0.5,
  onBlock(sim, f, attacker, _spec, blocked) {
    if (attacker && attacker !== f) {
      tA.x = attacker.body.pos.x - f.body.pos.x; tA.y = 0; tA.z = attacker.body.pos.z - f.body.pos.z;
      sim.cue('tobias.standingWave', f, { dir: flatDir(tA, tA), scale: blocked, dur: 0.3, target: attacker.id });
    } else {
      sim.cue('tobias.standingWave', f, { scale: blocked, dur: 0.3 });
    }
  },
};

// ---------------------------------------------------------------------------
// Passive: Resonance
// ---------------------------------------------------------------------------

const RESONANCE_DAMAGE = 20;
/** Terrain cannot be guarded. No push of its own. */
const RESONANCE_HIT: HitSpec = hitSpec(RESONANCE_DAMAGE, 'impact', 'air', { unblockable: true });
/** One crash is paid for once: the same victim again within this many seconds is ignored. */
const RESONANCE_GAP = 0.75;

const resonance: PassiveDef = {
  name: 'Resonance',
  text: 'An enemy he has thrown takes 20 more when they crash into a wall or the ground hard enough to be hurt by it.',
  // The engine reports a slam (a knocked-back body meeting terrain above TUNING.slamSpeed) as a World result
  // of the neutral element, credited to whoever hit the victim last. When that is him, the bell rings again.
  landed(sim, f, res) {
    if ((res.flags & HitFlag.World) === 0 || res.element !== 'neutral' || res.attacker !== f.id || !(res.damage > 0)) return;
    if ((res.flags & HitFlag.Killed) !== 0) return;
    const victim = sim.fighters.get(res.victim);
    if (!victim || victim === f || !victim.alive || !sim.isEnemy(f, victim)) return;
    const now = sim.time;
    if (f.vars[V_RES_ID] === victim.id && now - f.vars[V_RES_AT] < RESONANCE_GAP) return;
    f.vars[V_RES_ID] = victim.id;
    f.vars[V_RES_AT] = now;
    sim.cue('tobias.resonance', f, { pos: res.point, dir: UP, scale: RESONANCE_DAMAGE, dur: 0.4, target: victim.id });
    sim.hit(f, victim, RESONANCE_HIT, { point: res.point, dir: UP, ability: 'tobias.resonance' });
  },
  // Standing Wave: the zone exists while the guard is held (a quick tap for a Turn raises no wave).
  tick(sim, f) {
    const vars = f.vars;
    const id = vars[V_WAVE];
    if (f.guarding) {
      const now = sim.time;
      if (!(vars[V_WAVE_AT] > 0)) vars[V_WAVE_AT] = now;
      if (!(id > 0)) {
        if (now - vars[V_WAVE_AT] >= WAVE_DELAY) vars[V_WAVE] = sim.spawnZone(f, 'tobias.standingWave', f.body.pos).id;
      } else {
        const z = sim.entities.get(id);
        if (!z || !z.alive) vars[V_WAVE] = 0; // ran out: a new one next tick
      }
    } else {
      if (vars[V_WAVE_AT] > 0) vars[V_WAVE_AT] = 0;
      if (id > 0) {
        const z = sim.entities.get(id);
        if (z && z.alive && z.owner === f.id && z.arch === 'tobias.standingWave') sim.removeEntity(z, 'cancel');
        vars[V_WAVE] = 0;
      }
    }
  },
};

// ---------------------------------------------------------------------------
// The fighter
// ---------------------------------------------------------------------------

export const TOBIAS = defineFighter({
  id: 'tobias',
  name: 'Tobias Grote',
  title: 'the Carillon',
  school: 'Galecaller',
  faction: 'Concord',
  role: 'Displacement bruiser',
  difficulty: 2,
  quote: 'I\'ll ask quietly once.',
  bio: 'Tobias rang the great bells of the Concord for twenty years and never needed to raise his voice over them. '
    + 'He left the ropes behind and kept the sound, and he would still much rather you simply stepped aside.',
  element: 'air',
  colors: [0xc98b2b, 0x3d5a80, 0xede6d6],
  maxHp: 225,
  scale: 1.18,
  move: {
    walkSpeed: 5,
    sprintSpeed: 6.9,
    airMaxSpeed: 5.6,
    jumpSpeed: 7.2,
  },
  abilities: {
    strike: clapper,
    heavy: toll,
    signature: ringOut,
    tech1: damper,
    tech2: rallyPeal,
    mobility: soundBarrier,
    ultimate: grandPeal,
  },
  guard: standingWave,
  passive: resonance,
});
