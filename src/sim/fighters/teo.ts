// Teo Ferreira, "the Lamplighter": Embercaller, Concord, rushdown. Fast staccato fire that snowballs.
//
// PRESENTATION NOTES
// ==================
// Teo is nineteen, lanky and loud: flat cap, long scarf, a lamp pole slung across his back whose glass burns
// lamp-yellow (#FFD866). His fire is street-lamp fire: tight, bright orange (#FF7A1A) with a yellow-white core
// and almost no smoke, against charcoal clothes (#2B2B33). Hands keep a boxing guard; each stack of Kindling
// (`f.vars.stacks`, 0–5, on his own client; remote clients learn it from the `teo.stacks` cue) lights one more
// knuckle, and at five both fists trail sparks. Everything is quick, percussive and close: snare hits, not booms.
//
// Moves
// - Wick Jabs (strike, `teo.wickJabs`): jab left, jab right, hook, kick. Each beat spits a short bolt of flame the
//   size of a fist that dies after ten metres: two thin darts, a wider curling one from the hook, and a fat
//   crescent off the shin for the kick. Sound: tok, tok, TOK, whump, rising in pitch along the chain. The kick
//   leaves its target alight.
// - Flare Up (heavy, `teo.flareUp`): he drops his weight and winds an uppercut; flame gathers under the fist and
//   climbs the forearm with charge (hissing gas-lamp roar that rises). On release a five-metre fan of fire rips
//   upward from knee height and lifts whoever is in it off the ground. Heavy thud plus a whoosh that tails upward.
// - Spark Kick (signature, `teo.sparkKick`): a snap kick that sends one round fireball the size of a football,
//   spinning, with a short spark tail. A clean "pock" on launch, a crackle in flight, a small burst on impact.
// - Chain Lighter (tech1, `teo.chainLighter`): he crouches for a breath, then streaks seven metres as a low line
//   of flame, passing straight through enemies; each one he crosses is slapped by the pole and catches fire.
//   Sound: a struck match, then a fast doppler rip. A thin burning line lingers on his path for a moment.
// - Stoke (tech2, `teo.stoke`): he knocks his knuckles together and blows on them: fists, scarf-ends and the
//   lamp glass burn white-yellow for five seconds, with heat shimmer round the shoulders. A bellows "huff" and a
//   steady hot hum while it lasts. He is visibly more open: embers stream off him when he is hit.
// - Jet Step (mobility, `teo.jetStep`): twin jets from his heels kick him up and along in a flat hop, leaving two
//   short flame streaks and a scorch puff where he left. A sharp "fwip-BAP". Works the same in the air.
// - Snap Flare (guard): the guard is one open palm with a pilot light on it. A successful Turn snaps the
//   fingers: a three-metre ball of white-orange flare pops round him for 0.45 s (magnesium "snap" and sizzle),
//   eats the shot that was Turned and any other enemy shot that enters, and scorches enemies standing in it.
// - Lamplight Mile (ultimate, `teo.lamplightMile`): he swings the lamp pole off his back and plants it; the lamp
//   blazes and a line of lamplight runs thirty metres along the ground ahead. For six seconds every beat of
//   Wick Jabs throws a long, thin lance of yellow-white fire that passes through everyone on the line (a ringing
//   glass "tsing" under each punch). When it ends the lamp gutters, he sags and is Slowed for a moment.
// - Kindling (passive): one more knuckle lights per stack; the stacks gutter out one by one when he stops hitting.
//
// Projectile archetypes
// - `teo.wickJabs`: the jab bolt (beats 1 and 2). 35 m/s, 10 m, small dart of flame.
// - `teo.wickHook`: the hook bolt (beat 3). Same flight, a wider curling flame.
// - `teo.wickKick`: the kick bolt (beat 4). Same flight, a fat crescent; sets its target Burning.
// - `teo.sparkKick`: the fireball. 40 m/s, 25 m.
// - `teo.lamplightLance`: the ultimate's lance. 50 m/s, 30 m, pierces every fighter on its line.
// Zone archetypes
// - `teo.snapFlare`: the 0.45 s flare of a successful Turn: follows Teo, radius 3 m; enemy projectiles that
//   enter it are destroyed. It deals no damage itself (the scorch is a single hit when it appears).
// - `chem.fire` (shared) may appear where his fire touches grass.
// Cues (`pos`, `dir`, `scale`, `dur`, `target`)
// - `telegraph.cone` while Flare Up charges, refreshed every 0.25 s: pos = the ground under him; dir = flat aim;
//   scale = 5 (reach, metres); dur = 0.3 (each refresh replaces the last, so the cone follows him).
// - `telegraph.line` when Chain Lighter winds up: pos = the ground under him; dir = dash direction; scale = dash
//   length in metres (7, less at a ledge); dur = 0.28.
// - `telegraph.line` when Lamplight Mile winds up: pos = the ground under him; dir = flat aim; scale = 30; dur = 0.5.
// - `teo.stacks`: Kindling changed. pos = his chest; scale = the new stack count (0–5); dur = seconds until the
//   next stack gutters out if he lands nothing (0 when the count is 0).
// - `teo.flareUp`: the uppercut fan at release. pos = his chest; dir = aim; scale = reach (5); dur 0.35;
//   target unused. The charge is in the action event.
// - `teo.chainLighter`: the dash begins. pos = where he starts (chest); dir = dash direction; scale = dash length
//   in metres; dur = dash time in seconds (draw the flame line along it).
// - `teo.stoke`: the buff starts. pos = his chest; scale = 0.25 (attack-speed fraction); dur = 5.
// - `teo.jetStep`: the hop begins. pos = his feet at take-off; dir = hop direction (unit, tilted up); scale =
//   metres of the powered part of the hop; dur = its seconds.
// - `teo.snapFlare`: a Turn succeeded. pos = his chest; scale = flare radius (3); dur = 0.45; target = the
//   attacker whose blow was Turned (-1 when unknown).
// - `teo.lamplightMile`: the ultimate begins. pos = his feet (where the pole is planted); dir = flat aim at that
//   moment; scale = lance length (30); dur = 6.
// - `teo.lamplightMileEnd`: the lamp gutters out. pos = his chest; scale = 0.3 (the Slow); dur = 1.5.

import { v3, type Vec3 } from '../../core/math';
import { FluidKind, type FluidSample } from '../../world/api';
import { chain, charged, flatAim, flatDir, hitSpec, rightOf, step } from '../kit';
import { defineFighter, defineProjectile, defineZone } from '../registry';
import {
  HitFlag, Status,
  type AbilityDef, type Entity, type Fighter, type GuardDef, type HitSpec, type ISim, type PassiveDef,
} from '../types';

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

const STACK_MAX = 5;
/** Damage added per stack of Kindling. */
const STACK_BONUS = 0.04;
/** Seconds without landing a hit before the first stack goes out. */
const STACK_HOLD = 4;
/** After that, one more stack goes out this often. */
const STACK_FADE = 1;

const BURN_SECONDS = 3;
const BURN_DPS = 5;

const FLARE_RANGE = 5;
const FLARE_HALF_ANGLE = 0.55;
const FLARE_MIN = 0.3;
const FLARE_MAX = 1.0;

const LIGHTER_DISTANCE = 7;
const LIGHTER_TIME = 0.2;
/** How close his chest must pass to an enemy's body for Chain Lighter to connect. */
const LIGHTER_REACH = 1.4;

const STOKE_SECONDS = 5;
const STOKE_HASTE = 0.25;
const STOKE_DAMAGE_TAKEN = 1.15;

/** Jet Step: a powered rise along a tilted line, then the fall carries him the rest of the nine metres. */
const JET_POWERED = 5.9;
const JET_TIME = 0.23;
const JET_TILT = 0.2;
const JET_KEEP = 0.27;
const JET_CARRY = 3.1;

const FLARE_RADIUS = 3;
const FLARE_SECONDS = 0.45;

const MILE_SECONDS = 6;
const MILE_RANGE = 30;
const MILE_WINDUP = 0.5;
const MILE_SLOW_SECONDS = 1.5;
const MILE_SLOW = 0.3;

/** A hop or dash never ends more than this far below where it began, in lava, or outside the map. */
const MAX_DROP = 12;

// ---------------------------------------------------------------------------
// Scratch
// ---------------------------------------------------------------------------

const sDir: Vec3 = v3();
const sRight: Vec3 = v3();
const sPos: Vec3 = v3();
const sFluid: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
const UP: Vec3 = v3(0, 1, 0);
/** Fighters already struck by the Chain Lighter in progress, per Teo (several can be simulated on one client). */
const lighterHits = new WeakMap<Fighter, number[]>();
const lighterFound: (Fighter | null)[] = [];

// ---------------------------------------------------------------------------
// Footing: keeping dashes and hops out of pits and lava
// ---------------------------------------------------------------------------

/** Height he would come to rest at over (x, z): the ground, or the surface of water. -Infinity where nobody should land. */
function footing(sim: ISim, x: number, z: number, fromY: number): number {
  if (!sim.world.inBounds(x, z)) return -Infinity;
  const g = sim.col.groundHeight(x, z, fromY);
  const fl = sim.world.fluidAt(x, z, sFluid);
  if (fl && fl.level > g + 0.05) return fl.kind === FluidKind.Lava ? -Infinity : fl.level;
  return g < sim.rules.koBelowY + 2 ? -Infinity : g;
}

/**
 * How far (≤ `want` metres) he can travel along the flat unit direction (dx, dz) and still come down somewhere
 * sensible. The full distance is allowed when both its end and the point `carry` metres further (where his
 * momentum lands him) are fine; otherwise the longest shorter distance that stops on good footing, or 0.
 * A fighter who is already over a drop (knocked off a ledge) is never held back: any way out is a good one.
 */
function safeReach(sim: ISim, f: Fighter, dx: number, dz: number, want: number, carry: number): number {
  const p = f.body.pos;
  const y0 = footing(sim, p.x, p.z, p.y + 0.5);
  if (p.y - y0 > MAX_DROP) return want;
  const top = p.y + 1.5;
  if (y0 - footing(sim, p.x + dx * want, p.z + dz * want, top) <= MAX_DROP
    && y0 - footing(sim, p.x + dx * (want + carry), p.z + dz * (want + carry), top) <= MAX_DROP) return want;
  for (let d = want - 0.5; d >= 0.5; d -= 0.5) {
    if (y0 - footing(sim, p.x + dx * d, p.z + dz * d, top) <= MAX_DROP
      && y0 - footing(sim, p.x + dx * (d + 0.6), p.z + dz * (d + 0.6), top) <= MAX_DROP) return d;
  }
  return 0;
}

/** The ground under his feet (his feet themselves when standing), for ground telegraphs. */
function groundUnder(sim: ISim, f: Fighter, out: Vec3): Vec3 {
  const p = f.body.pos;
  out.x = p.x; out.z = p.z;
  out.y = f.body.grounded ? p.y : sim.col.groundHeight(p.x, p.z, p.y + 0.5);
  return out;
}

// ---------------------------------------------------------------------------
// Kindling (passive) and the bookkeeping the kit keeps in `f.vars`
//   stacks   0–5 Kindling stacks (read by the first-person hands)
//   stackAt  session time at which the next stack goes out
//   lives    `stats.deaths` when the stacks were last touched: a respawn starts cold
//   stoke    session time until which Stoke is burning (he takes more damage)
//   mile     session time until which Lamplight Mile is lit (strikes throw lances)
//   tele     session time of the next Flare Up telegraph refresh
// ---------------------------------------------------------------------------

function setStacks(sim: ISim, f: Fighter, n: number, hold: number): void {
  const before = f.vars.stacks ?? 0;
  f.vars.stacks = n;
  f.vars.stackAt = n > 0 ? sim.time + hold : 0;
  if (n !== before) sim.cue('teo.stacks', f, { scale: n, dur: n > 0 ? hold : 0 });
}

const kindling: PassiveDef = {
  name: 'Kindling',
  text: 'Each hit he lands adds 4% damage, up to five stacks; they go out one by one after four seconds without a hit.',
  outgoing: (_sim, f, _victim, spec) => {
    const n = f.vars.stacks ?? 0;
    if (n > 0) spec.damage *= 1 + STACK_BONUS * n;
    return spec;
  },
  incoming: (sim, f, _attacker, spec) => {
    if ((f.vars.stoke ?? 0) > sim.time) spec.damage *= STOKE_DAMAGE_TAKEN;
    return spec;
  },
  landed: (sim, f, res) => {
    if (res.victim === f.id || !(res.damage > 0)) return;
    if (res.flags & (HitFlag.Blocked | HitFlag.Turned | HitFlag.Dodged | HitFlag.Immune | HitFlag.World)) return;
    const n = f.vars.stacks ?? 0;
    setStacks(sim, f, n < STACK_MAX ? n + 1 : STACK_MAX, STACK_HOLD);
  },
  tick: (sim, f) => {
    const vars = f.vars;
    if (vars.lives !== f.stats.deaths) {
      // first tick of a new life: no stacks, no leftover buffs
      vars.lives = f.stats.deaths;
      vars.stoke = 0;
      vars.mile = 0;
      if ((vars.stacks ?? 0) > 0) setStacks(sim, f, 0, 0);
    }
    const n = vars.stacks ?? 0;
    if (n > 0 && sim.time >= vars.stackAt) setStacks(sim, f, n - 1, STACK_FADE);
    // Flare Up: keep the reach cone on the ground under him while he charges
    const a = f.action;
    if (a && a.slot === 'heavy' && a.phase === 'charge' && sim.time >= (vars.tele ?? 0)) {
      vars.tele = sim.time + 0.25;
      sim.cue('telegraph.cone', f, { pos: groundUnder(sim, f, sPos), dir: flatAim(sim, f, sDir), scale: FLARE_RANGE, dur: 0.3 });
    }
  },
};

// ---------------------------------------------------------------------------
// Wick Jabs (strike) and the lances of Lamplight Mile
// ---------------------------------------------------------------------------

const BURN: [Status, number, number] = [Status.Burning, BURN_SECONDS, BURN_DPS];

defineProjectile({
  arch: 'teo.wickJabs', element: 'fire', speed: 35, radius: 0.22, life: 0.5, range: 10,
  hit: hitSpec(10, 'heat', 'fire', { knock: 2 }),
});
defineProjectile({
  arch: 'teo.wickHook', element: 'fire', speed: 35, radius: 0.26, life: 0.5, range: 10,
  hit: hitSpec(12, 'heat', 'fire', { knock: 3 }),
});
defineProjectile({
  arch: 'teo.wickKick', element: 'fire', speed: 35, radius: 0.3, life: 0.5, range: 10,
  hit: hitSpec(18, 'heat', 'fire', { knock: 4, statuses: [BURN] }),
});
defineProjectile({
  arch: 'teo.lamplightLance', element: 'fire', speed: 50, radius: 0.3, life: 0.8, range: MILE_RANGE, pierce: 64,
  hit: hitSpec(20, 'heat', 'fire', { knock: 3, weight: 'ult' }),
});

/** One beat of the chain: its own bolt, or a lance while Lamplight Mile is lit. */
function wick(arch: string): (sim: ISim, f: Fighter) => void {
  return (sim, f) => {
    sim.spawnProjectile(f, (f.vars.mile ?? 0) > sim.time ? 'teo.lamplightLance' : arch);
  };
}

const wickJabs = chain(
  {
    id: 'teo.wickJabs', name: 'Wick Jabs', icon: 'fist',
    text: 'Jab, jab, hook, kick: short fire bolts that reach ten metres, the last of which sets the target Burning.',
    ai: { role: 'poke', range: [0, 9], lead: 35 },
  },
  step(0.1, 0.2, 'jabL', wick('teo.wickJabs')),
  step(0.1, 0.2, 'jabR', wick('teo.wickJabs')),
  step(0.12, 0.2, 'hook', wick('teo.wickHook')),
  step(0.16, 0.24, 'kick', wick('teo.wickKick')),
);

// ---------------------------------------------------------------------------
// Flare Up (heavy)
// ---------------------------------------------------------------------------

const flareUp = charged(
  {
    id: 'teo.flareUp', name: 'Flare Up', icon: 'flame',
    text: 'Hold to charge an uppercut of flame that hits everyone within five metres ahead, breaks guard and launches them.',
    min: FLARE_MIN, max: FLARE_MAX, recover: 0.35, pose: 'uppercut', moveMul: 0.7,
    ai: { role: 'burst', range: [0, 4.5], hold: 0.7 },
  },
  (sim, f, charge) => {
    const spec = hitSpec(30 + 25 * charge, 'heat', 'fire', {
      knock: 3, knockUp: 6 + 2 * charge, launch: true, guardBreak: true, weight: 'heavy',
    });
    sim.cue('teo.flareUp', f, { scale: FLARE_RANGE, dur: 0.35 });
    sim.hitCone(f, FLARE_RANGE, FLARE_HALF_ANGLE, spec);
  },
);

// ---------------------------------------------------------------------------
// Spark Kick (signature)
// ---------------------------------------------------------------------------

defineProjectile({
  arch: 'teo.sparkKick', element: 'fire', speed: 40, radius: 0.35, life: 0.8, range: 25,
  hit: hitSpec(22, 'heat', 'fire', { knock: 4 }),
});

const sparkKick: AbilityDef = {
  id: 'teo.sparkKick', name: 'Spark Kick', slot: 'signature', icon: 'orb', cooldown: 2.5,
  text: 'Kicks a fast fireball that hits for 22 out to twenty-five metres.',
  steps: [step(0.28, 0.24, 'kick', (sim, f) => { sim.spawnProjectile(f, 'teo.sparkKick'); })],
  ai: { role: 'poke', range: [6, 24], lead: 40 },
};

// ---------------------------------------------------------------------------
// Chain Lighter (tech1)
// ---------------------------------------------------------------------------

const LIGHTER_HIT: HitSpec = hitSpec(25, 'heat', 'fire', { knock: 2, statuses: [BURN] });

/** Direction of the dash: along the ground when he stands on it, straight down the crosshair in the air. */
function lighterDir(sim: ISim, f: Fighter, out: Vec3): Vec3 {
  return f.body.grounded ? flatAim(sim, f, out) : sim.aimDir(f, out);
}

const chainLighter: AbilityDef = {
  id: 'teo.chainLighter', name: 'Chain Lighter', slot: 'tech1', icon: 'dash', cooldown: 8, charges: 2,
  text: 'Dashes seven metres through enemies, hitting each one he crosses for 25 and setting them Burning; holds two charges.',
  start: (sim, f) => {
    const d = lighterDir(sim, f, sDir);
    const flat = Math.hypot(d.x, d.z);
    const reach = flat > 1e-3 ? safeReach(sim, f, d.x / flat, d.z / flat, LIGHTER_DISTANCE * flat, 1.5) : 0;
    sim.cue('telegraph.line', f, { pos: groundUnder(sim, f, sPos), dir: flatDir(d, sRight), scale: Math.max(reach, 0.5), dur: 0.28 });
  },
  steps: [step(0.28, 0.25, 'dash', (sim, f) => {
    let hits = lighterHits.get(f);
    if (!hits) { hits = []; lighterHits.set(f, hits); }
    hits.length = 0;
    const d = lighterDir(sim, f, sDir);
    const flat = Math.hypot(d.x, d.z);
    let dist = LIGHTER_DISTANCE;
    let short = false;
    if (flat > 1e-3) {
      // never off a ledge into a pit or lava: stop on the last good footing instead
      const want = LIGHTER_DISTANCE * flat;
      const reach = safeReach(sim, f, d.x / flat, d.z / flat, want, 1.5);
      if (reach < want) { dist = reach / flat; short = true; }
    }
    sim.cue('teo.chainLighter', f, { dir: d, scale: dist, dur: LIGHTER_TIME * (dist / LIGHTER_DISTANCE) });
    if (dist > 0.3) sim.dash(f, d, dist, LIGHTER_TIME * (dist / LIGHTER_DISTANCE), short ? { keep: 0 } : undefined);
  })],
  sustain: {
    duration: LIGHTER_TIME,
    tick: (sim, f) => {
      const hits = lighterHits.get(f);
      if (!hits) return;
      const near = sim.fightersInSphere(sim.chest(f, sPos), LIGHTER_REACH);
      let n = 0;
      for (let i = 0; i < near.length; i++) {
        const o = near[i];
        if (sim.isEnemy(f, o) && hits.indexOf(o.id) < 0) lighterFound[n++] = o;
      }
      for (let i = 0; i < n; i++) {
        const o = lighterFound[i]!;
        lighterFound[i] = null;
        hits.push(o.id);
        sim.hit(f, o, LIGHTER_HIT, { ability: 'teo.chainLighter' });
      }
    },
  },
  ai: { role: 'gapclose', range: [2, 7.5] },
};

// ---------------------------------------------------------------------------
// Stoke (tech2)
// ---------------------------------------------------------------------------

const stoke: AbilityDef = {
  id: 'teo.stoke', name: 'Stoke', slot: 'tech2', icon: 'buff', cooldown: 14,
  text: 'For five seconds he attacks and moves 25% faster, but takes 15% more damage.',
  steps: [step(0.3, 0.2, 'clap', (sim, f) => {
    f.vars.stoke = sim.time + STOKE_SECONDS;
    sim.addStatus(f, f, Status.Hasted, STOKE_SECONDS, STOKE_HASTE);
    sim.cue('teo.stoke', f, { scale: STOKE_HASTE, dur: STOKE_SECONDS });
  })],
  sustain: {
    duration: STOKE_SECONDS, background: true,
    end: (_sim, f) => { f.vars.stoke = 0; },
  },
  ai: { role: 'buff', range: [0, 12] },
};

// ---------------------------------------------------------------------------
// Jet Step (mobility)
// ---------------------------------------------------------------------------

const jetStep: AbilityDef = {
  id: 'teo.jetStep', name: 'Jet Step', slot: 'mobility', icon: 'leap', cooldown: 6,
  text: 'A nine-metre jet-propelled hop the way he is moving (forward if standing still), usable in the air.',
  // Rooted feet cannot jet: refuse rather than waste the cooldown
  canUse: (sim, f) => !sim.hasStatus(f, Status.Rooted),
  steps: [step(0.05, 0.12, 'dash', (sim, f) => {
    // the way he is moving, else the way he looks
    const fwd = flatAim(sim, f, sDir);
    const right = rightOf(fwd, sRight);
    const m = f.intent.move;
    let x = fwd.x * m.moveY + right.x * m.moveX, z = fwd.z * m.moveY + right.z * m.moveX;
    const l = Math.hypot(x, z);
    if (l < 0.2) { x = fwd.x; z = fwd.z; } else { x /= l; z /= l; }
    const reach = safeReach(sim, f, x, z, JET_POWERED, JET_CARRY + 0.5);
    const from = v3(f.body.pos.x, f.body.pos.y, f.body.pos.z);
    if (reach < 0.5) {
      // nowhere good to land ahead: a short hop on the spot
      sim.cue('teo.jetStep', f, { pos: from, dir: UP, scale: 1.2, dur: 0.14 });
      sim.dash(f, UP, 1.2, 0.14, { keep: 0 });
      return;
    }
    const tl = Math.hypot(1, JET_TILT);
    sDir.x = x / tl; sDir.y = JET_TILT / tl; sDir.z = z / tl;
    const path = reach * tl;
    const time = JET_TIME * (reach / JET_POWERED);
    sim.cue('teo.jetStep', f, { pos: from, dir: sDir, scale: path, dur: time });
    sim.dash(f, sDir, path, time, { keep: reach < JET_POWERED ? 0 : JET_KEEP });
  })],
  ai: { role: 'gapclose', range: [7, 16] },
};

// ---------------------------------------------------------------------------
// Snap Flare (guard)
// ---------------------------------------------------------------------------

defineZone({
  arch: 'teo.snapFlare', element: 'fire', verb: 'none', radius: FLARE_RADIUS, height: 3, life: FLARE_SECONDS,
  follow: true, projectileMul: 0,
});

/** 5 on the spot and 15 more as it burns: 20 in all. */
const SNAP_HIT: HitSpec = hitSpec(5, 'heat', 'fire', { knock: 3, statuses: [BURN] });

const snapFlare: GuardDef = {
  name: 'Snap Flare', icon: 'spark', reduction: 0.5,
  text: 'A thin guard (half damage); a well-timed Turn snaps a flare that destroys the shot and enemy projectiles near him and burns close enemies for 20.',
  onTurn: (sim, f, attacker) => {
    // The engine has just sent the shot back: Teo's flare burns it up instead.
    let back: Entity | null = null;
    for (const e of sim.entities.values()) {
      if (e.kind === 'proj' && e.alive && e.owner === f.id && e.turns > 0 && e.born === sim.time) { back = e; break; }
    }
    if (back) sim.removeEntity(back, 'cancel');
    sim.spawnZone(f, 'teo.snapFlare', f.body.pos);
    sim.cue('teo.snapFlare', f, { scale: FLARE_RADIUS, dur: FLARE_SECONDS, target: attacker ? attacker.id : -1 });
    sim.hitSphere(f, sim.chest(f, sPos), FLARE_RADIUS, SNAP_HIT, { ability: 'teo.snapFlare', constructs: false });
  },
};

// ---------------------------------------------------------------------------
// Lamplight Mile (ultimate)
// ---------------------------------------------------------------------------

const lamplightMile: AbilityDef = {
  id: 'teo.lamplightMile', name: 'Lamplight Mile', slot: 'ultimate', icon: 'lance', cooldown: 0, moveMul: 0.5,
  text: 'For six seconds every beat of Wick Jabs throws a thirty-metre lance of fire that pierces everyone in line; he is Slowed when it ends.',
  start: (sim, f) => {
    sim.cue('telegraph.line', f, { pos: groundUnder(sim, f, sPos), dir: flatAim(sim, f, sDir), scale: MILE_RANGE, dur: MILE_WINDUP });
  },
  steps: [step(MILE_WINDUP, 0.2, 'raise', (sim, f) => {
    f.vars.mile = sim.time + MILE_SECONDS;
    sim.cue('teo.lamplightMile', f, { pos: groundUnder(sim, f, sPos), dir: flatAim(sim, f, sDir), scale: MILE_RANGE, dur: MILE_SECONDS });
    // the lamp's first light runs down the line he marked
    sim.spawnProjectile(f, 'teo.lamplightLance');
  })],
  sustain: {
    duration: MILE_SECONDS, background: true,
    end: (sim, f, interrupted) => {
      f.vars.mile = 0;
      if (interrupted) return;
      sim.addStatus(f, f, Status.Slowed, MILE_SLOW_SECONDS, MILE_SLOW);
      sim.cue('teo.lamplightMileEnd', f, { scale: MILE_SLOW, dur: MILE_SLOW_SECONDS });
    },
  },
  ai: { role: 'burst', range: [3, 26], lead: 50 },
};

// ---------------------------------------------------------------------------
// The fighter
// ---------------------------------------------------------------------------

export const TEO = defineFighter({
  id: 'teo',
  name: 'Teo Ferreira',
  title: 'the Lamplighter',
  school: 'Embercaller',
  faction: 'Concord',
  role: 'Rushdown',
  difficulty: 1,
  quote: 'Lights on! Somebody\'s about to look stupid.',
  bio: 'Nineteen, quick and sure of it, Teo lit the Concord\'s street lamps until he found out the pole was good for more than wicks. He gets in close, keeps hitting, and burns brighter the longer nobody stops him.',
  element: 'fire',
  colors: [0xff7a1a, 0x2b2b33, 0xffd866],
  maxHp: 200,
  move: { walkSpeed: 5.8, sprintSpeed: 8 },
  abilities: {
    strike: wickJabs,
    heavy: flareUp,
    signature: sparkKick,
    tech1: chainLighter,
    tech2: stoke,
    mobility: jetStep,
    ultimate: lamplightMile,
  },
  guard: snapFlare,
  passive: kindling,
});
