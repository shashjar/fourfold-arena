// Miri Sandoval, "Loose Thread": Galecaller, Ashen Court pickpocket, the skirmisher who owns the vertical.
//
// PRESENTATION NOTES
// ==================
// Miri is small and never still. A folded kite frame rides her back, ribbon tails stream from her wrists and
// ankle bells mark every step and jump. Her wind is mint green (main), with the pink of her ribbons as the
// cutting edge and paper white for flashes. Everything she throws is thin, fast and light: paper, ribbon and
// whistle rather than weight. Hands are knife-hands; the wrist ribbons trail every slice and show the wind.
//
// Moves
// - Paper Cuts (strike, `miri.paperCuts`): right, left, then a two-handed sweep of knife-hands. Each flicks a
//   forearm-long crescent of mint air with a pink leading edge, paper-thin and almost flat, gone in a quarter
//   second. Sound: a paper "fft"; the third is a longer "shhk". Hits leave a short white scratch line, no blast.
// - Gale Palm (heavy, `miri.galePalm`): she draws the right palm back while held (ribbons whip faster and the
//   air round the hand hazes mint), then thrusts it out: a fist-to-barrel sized ball of streaked wind, a low
//   whoosh that rises with the charge, and a white ring where it lands and throws the target back.
// - Thermal (signature, `miri.thermal`): she flicks both hands up and a column of warm shimmering air bursts
//   from the ground around her feet, lifting dust and her ribbons; she goes up with it. Anyone adjacent is
//   picked up too. Sound: a rising flute-like whoop and the ankle bells.
// - Kite Line (tech1, `miri.kiteLine`): she points and a lane of wind unrolls along the ground ahead: long pink
//   ribbon streaks racing in the lane's direction, mint haze, loose paper scraps tumbling along it for 5 s.
//   Allies inside lean into it, hair and cloth blown forward.
// - Pickpocket (tech2, `miri.pickpocket`): a beckoning pull with one hand: a cone of inward-streaming mint
//   lines in front of her and a ribbon that snaps out to each enemy caught and back. Their shield pops like a
//   soap bubble and a small bright mote (the stolen ultimate charge) flies from each of them to her.
// - Skip (mobility, `miri.skip`): a hop that becomes a streak: she blurs 8 m with a ribbon afterimage and a
//   single ankle-bell chime. Held jump afterwards opens the kite (see the passive).
// - Sidewind (guard): she turns side-on behind a slanted sheet of fast air. Shots that reach it bend away
//   past her shoulder with a whistle; a melee attacker gets the sheet in the chest and is blown backwards.
// - Kite Season (ultimate, `miri.kiteSeason`): a spin, the kite frame snaps open full size on her back with a
//   crack of cloth, a gust flattens the grass round her and she hops 2.5 m up as it catches; she is airborne
//   for 8 s, ribbons streaming, a long pink tail behind her. Her slices in flight are wider and pass through
//   people. At the end (or when she crouches at the ground to land early) she folds the kite and drops
//   straight down: a ring of mint wind and dust bursts out 5 m. Over a pit, lava or a very long drop the
//   kite stays open instead and glides her on.
// - Kite Frame (passive): the second jump is a pink ribbon swirl under her feet. Holding jump while falling
//   opens a small kite sail between her arms and back (cloth snap, steady wind hiss) until she lets go or lands.
//
// Projectile archetypes
// - `miri.paperCut`: the strike slice, 55 m/s, 14 m. `charge` 0 = the light slices (about 0.5 m across),
//   1 = the larger third one (0.7 m).
// - `miri.kiteCut`: the same slice thrown during Kite Season: half as wide again, 18 m, passes through up to
//   3 fighters.
// - `miri.galePalm`: the heavy's wind ball, 50 m/s, 20 m. `charge` 0–1 grows it from fist to barrel size.
// Zone archetypes
// - `miri.kiteLine`: the wind lane. `pos` = centre of the lane, `yaw` = the way it blows, `radius` = half its
//   length (7.5 m). The lane is 4 m wide: draw a 15 m by 4 m ribbon of wind, not a disc.
// - `miri.pickpocket`: a quarter-second marker on one enemy who was caught (radius 1.4 m); it is how the
//   ultimate charge is taken from them. Draw the mote leaving them, or nothing.
// Cues (`pos`, `dir`, `scale`, `dur`, `target`)
// - `miri.galePalm`: the palm thrust. pos = her right hand; dir = aim; scale = charge 0–1; dur 0.3.
// - `miri.thermal`: the updraft column. pos = her feet; dir = straight up; scale = radius in metres (2.4);
//   dur 0.7.
// - `miri.kiteLine`: the lane unrolling. pos = its start at her feet; dir = the way it blows (unit, level);
//   scale = its length in metres (15); dur = how long it lasts (5 s).
// - `miri.pickpocket`: the pull. pos = her eye; dir = aim; scale = reach in metres (8); dur 0.35.
// - `miri.pickpocketTake`: one per enemy caught. pos = the enemy's chest; dir = unit direction from them to
//   her; scale = ultimate charge taken (8); dur 0.4; target = the enemy.
// - `miri.skip`: the dash streak. pos = her chest at the start; dir = dash direction (unit); scale = metres
//   (8); dur = seconds the dash takes (0.22).
// - `miri.sidewind`: the guard turned something. pos = her chest; dir = unit direction toward the attacker
//   (her aim when unknown); scale = 1 for a melee attacker blown back, 0 for a shot curving away; dur 0.3;
//   target = the attacker or -1.
// - `telegraph.circle` (wind-up of Kite Season): pos = her feet; scale = take-off gust radius (3.5); dur =
//   seconds until take-off (0.45).
// - `miri.kiteSeason`: take-off, the kite is open. pos = her feet; scale = flight speed (9); dur = flight
//   time (8 s); target = herself (the effect follows her).
// - `telegraph.circle` (end of Kite Season): pos = the ground she is dropping onto; scale = slam radius (5);
//   dur = seconds until she lands.
// - `miri.kiteSeasonSlam`: the landing burst. pos = her feet; scale = radius (5); dur 0.6.
// - `miri.kiteSeasonLoft`: the flight ended with nothing safe below, so the kite stays open and carries her
//   in a glide instead of the drop. pos = her chest; scale = seconds it holds (6); dur = the same.

import { v3, type Vec3 } from '../../core/math';
import { FluidKind } from '../../world/api';
import { MoveMode } from '../physics/api';
import { chain, charged, flatAim, flatDir, forEachEnemyInCone, hitSpec, step } from '../kit';
import { defineFighter, defineProjectile, defineZone } from '../registry';
import { Status, type AbilityDef, type AbilityStep, type Fighter, type GuardDef, type HitSpec, type ISim, type PassiveDef } from '../types';

// `f.vars` keys (all local to her own client)
/** 1 while jump was already held on the previous tick. */
const V_JUMP = 'miri.jump';
/** Session time Kite Season's flight ends (0 = not flying). */
const V_KITE = 'miri.kite';
/** Deadline of a landing slam that is waiting for her to touch down (0 = none). */
const V_SLAM = 'miri.slam';
/** Her `stats.deaths` when that slam was set: a slam never survives a knock-out. */
const V_SLAM_LIFE = 'miri.slamLife';
/** Session time until which the kite stays open without jump held (the safe end of a flight over a drop). */
const V_LOFT = 'miri.loft';

const tA: Vec3 = v3();
const tB: Vec3 = v3();
const UP: Vec3 = v3(0, 1, 0);
const DOWN: Vec3 = v3(0, -1, 0);

function flying(f: Fighter): boolean {
  return f.vars[V_KITE] > 0;
}

function hardControlled(sim: ISim, f: Fighter): boolean {
  return sim.hasStatus(f, Status.Frozen) || sim.hasStatus(f, Status.Rooted) || sim.hasStatus(f, Status.Shocked);
}

// ---------------------------------------------------------------------------
// Strike: Paper Cuts
// ---------------------------------------------------------------------------

defineProjectile({
  arch: 'miri.paperCut', element: 'air', speed: 55, radius: [0.26, 0.34], life: 0.5, range: 14,
  hit: hitSpec(7, 'gust', 'air', { knock: 2 }),
  damage: [7, 12], knock: [2, 4],
  falloff: { start: 8, end: 14, min: 0.6 },
});

defineProjectile({
  arch: 'miri.kiteCut', element: 'air', speed: 55, radius: [0.4, 0.52], life: 0.6, range: 18,
  hit: hitSpec(7, 'gust', 'air', { knock: 2 }),
  damage: [7, 12], knock: [2, 4],
  falloff: { start: 10, end: 18, min: 0.6 },
  pierce: 3,
});

/** One slice from a hand (`side` -1 left, 0 both, 1 right); `charge` 1 is the larger third beat. */
function cut(side: number, charge: number): AbilityStep['release'] {
  return (sim, f) => {
    const arch = flying(f) ? 'miri.kiteCut' : 'miri.paperCut';
    if (side !== 0) {
      const hand = sim.muzzle(f, side, tA);
      // hugging a wall the hand may be on its far side: then the slice leaves from the centre as usual
      if (sim.lineOfSight(sim.eye(f, tB), hand)) {
        sim.spawnProjectile(f, arch, { origin: hand, charge });
        return;
      }
    }
    sim.spawnProjectile(f, arch, { charge });
  };
}

const paperCuts = chain(
  {
    id: 'miri.paperCuts', name: 'Paper Cuts',
    text: 'Flicks fast, thin slices of air for 7, 7, then 12 damage; they reach 14 m and weaken past 8 m.',
    icon: 'slice', breath: 4,
    ai: { role: 'poke', range: [3, 12], lead: 55 },
  },
  step(0.1, 0.15, 'whipR', cut(1, 0)),
  step(0.1, 0.15, 'whipL', cut(-1, 0)),
  step(0.15, 0.15, 'sweep', cut(0, 1)),
);

// ---------------------------------------------------------------------------
// Heavy: Gale Palm
// ---------------------------------------------------------------------------

defineProjectile({
  arch: 'miri.galePalm', element: 'air', speed: 50, radius: [0.35, 0.6], life: 0.8, range: 20,
  hit: hitSpec(20, 'gust', 'air', { knock: 8, knockUp: 2, weight: 'heavy', guardBreak: true }),
  damage: [20, 40], knock: [8, 14],
  falloff: { start: 12, end: 20, min: 0.7 },
});

const galePalm = charged(
  {
    id: 'miri.galePalm', name: 'Gale Palm',
    text: 'Hold to gather wind, then palm it out: 20 to 40 damage that breaks guard and blows the target far back.',
    icon: 'palm', min: 0.3, max: 0.9, recover: 0.35, pose: 'palmR', moveMul: 0.8,
    ai: { role: 'burst', range: [4, 16], lead: 50, hold: 0.9 },
  },
  (sim, f, charge) => {
    sim.spawnProjectile(f, 'miri.galePalm', { charge });
    sim.cue('miri.galePalm', f, { pos: sim.muzzle(f, 1, tA), scale: charge, dur: 0.3 });
  },
);

// ---------------------------------------------------------------------------
// Signature: Thermal
// ---------------------------------------------------------------------------

const THERMAL_RADIUS = 2.4;
/** Height she is lifted, metres, and the speed that reaches it under her gravity (22 m/s²). */
const THERMAL_LIFT = 6;
const THERMAL_SPEED = Math.sqrt(2 * 22 * THERMAL_LIFT);
/** 8.8 m/s up is 0.8 s in the air. */
const THERMAL_HIT: HitSpec = hitSpec(14, 'gust', 'air', { knock: 1.5, knockUp: 8.8, launch: true });

const thermal: AbilityDef = {
  id: 'miri.thermal', name: 'Thermal',
  text: 'Bursts an updraft under her feet: she rises 6 m, and enemies within arm\'s reach take 14 and are Launched for 0.8 s.',
  slot: 'signature', icon: 'leap', cooldown: 6,
  steps: [step(0.28, 0.2, 'raise', (sim, f) => {
    const b = f.body;
    tB.x = b.pos.x; tB.y = b.pos.y; tB.z = b.pos.z;
    sim.hitSphere(f, sim.chest(f, tA), THERMAL_RADIUS, THERMAL_HIT);
    if (b.mode === MoveMode.Glide) sim.setMode(f, MoveMode.Normal);
    const add = THERMAL_SPEED - b.vel.y;
    if (add > 0) {
      tA.x = 0; tA.y = add; tA.z = 0;
      sim.impulse(f, tA);
    }
    sim.cue('miri.thermal', f, { pos: tB, dir: UP, scale: THERMAL_RADIUS, dur: 0.7 });
  })],
  ai: { role: 'control', range: [0, 2.2] },
};

// ---------------------------------------------------------------------------
// Technique 1: Kite Line
// ---------------------------------------------------------------------------

const LANE_LENGTH = 15;
const LANE_HALF_WIDTH = 2;
const LANE_LIFE = 5;
const LANE_HASTE = 0.4;
/** Tailwind on airborne allies, m/s² along the lane (walkers get the speed from Hasted). */
const LANE_PUSH = 9;

defineZone({
  arch: 'miri.kiteLine', element: 'air', verb: 'none', radius: LANE_LENGTH / 2, height: 5, life: LANE_LIFE, affects: 'allies',
  onInside(sim, z, f) {
    // the zone is the circle round the lane; the lane itself is the strip along its yaw
    const dx = f.body.pos.x - z.pos.x, dz = f.body.pos.z - z.pos.z;
    const sin = Math.sin(z.yaw), cos = Math.cos(z.yaw);
    const across = dx * cos - dz * sin;
    if (across > LANE_HALF_WIDTH || across < -LANE_HALF_WIDTH) return;
    sim.addStatus(f, f, Status.Hasted, 0.5, LANE_HASTE);
    if (!f.body.grounded) {
      f.body.externalAccel.x += -sin * LANE_PUSH;
      f.body.externalAccel.z += -cos * LANE_PUSH;
    }
  },
});

const kiteLine: AbilityDef = {
  id: 'miri.kiteLine', name: 'Kite Line',
  text: 'Unrolls a 15 m lane of wind ahead for 5 s: she and her allies move and attack 40% faster inside it, and gliders are swept along.',
  slot: 'tech1', icon: 'buff', cooldown: 10,
  steps: [step(0.28, 0.2, 'point', (sim, f) => {
    const p = f.body.pos;
    const dir = flatAim(sim, f, tA);
    tB.x = p.x + dir.x * LANE_LENGTH * 0.5; tB.y = p.y; tB.z = p.z + dir.z * LANE_LENGTH * 0.5;
    sim.spawnZone(f, 'miri.kiteLine', tB);
    sim.cue('miri.kiteLine', f, { pos: p, dir, scale: LANE_LENGTH, dur: LANE_LIFE });
  })],
  ai: { role: 'buff', range: [5, 18] },
};

// ---------------------------------------------------------------------------
// Technique 2: Pickpocket
// ---------------------------------------------------------------------------

const PICK_RANGE = 8;
const PICK_HALF_ANGLE = 0.5;
const PICK_ULT = 8;
const PICK_MAX = 3;
/** Pull speed limits (m/s). A yank of 13 m/s drags a healthy fighter about 3.5 m. */
const PICK_PULL_MIN = 3;
const PICK_PULL_MAX = 13;
/** Metres travelled per m/s of knockback on the ground (measured), to stop the pull just in front of her. */
const PICK_TRAVEL = 0.27;
const PICK_STOP = 1.3;
const PICK_HIT: HitSpec = hitSpec(12, 'gust', 'air', { knock: -PICK_PULL_MAX, stripShield: true });
/** What the cone does to constructs and the air (clouds, flames) once the fighters have been handled. */
const PICK_SWEEP: HitSpec = hitSpec(12, 'gust', 'air');
const pickIds: number[] = [];

defineZone({
  arch: 'miri.pickpocket', element: 'air', verb: 'none', radius: 1.4, height: 2.6, life: 0.25, affects: 'enemies',
  // Runs on the client of whoever stands in it: that is where their ultimate meter can be changed.
  onInside(sim, z, f) {
    if (f.vars['miri.pickpocket'] === z.id) return;
    f.vars['miri.pickpocket'] = z.id;
    if (!sim.rules.pvp || sim.hasStatus(f, Status.Invulnerable)) return;
    sim.addUlt(f, -PICK_ULT);
  },
});

const pickpocket: AbilityDef = {
  id: 'miri.pickpocket', name: 'Pickpocket',
  text: 'Yanks enemies in an 8 m cone toward her for 12, strips their shields and steals 8% ultimate charge from each.',
  slot: 'tech2', icon: 'pull', cooldown: 12,
  steps: [step(0.28, 0.25, 'pull', (sim, f) => {
    pickIds.length = 0;
    const me = f.body.pos;
    sim.cue('miri.pickpocket', f, { pos: sim.eye(f, tA), scale: PICK_RANGE, dur: 0.35 });
    forEachEnemyInCone(sim, f, PICK_RANGE, PICK_HALF_ANGLE, (e) => {
      pickIds.push(e.id);
      const ep = e.body.pos;
      const dx = me.x - ep.x, dz = me.z - ep.z;
      const dist = Math.hypot(dx, dz);
      // pull hard enough to bring them to her, never through her
      const want = (dist - PICK_STOP) / PICK_TRAVEL;
      const pull = want < PICK_PULL_MIN ? PICK_PULL_MIN : want > PICK_PULL_MAX ? PICK_PULL_MAX : want;
      const spec: HitSpec = { ...PICK_HIT, knock: -pull };
      sim.hit(f, e, spec);
      if (sim.rules.pvp && pickIds.length <= PICK_MAX) {
        sim.addUlt(f, PICK_ULT);
        sim.spawnZone(f, 'miri.pickpocket', ep, { yaw: 0 });
        if (dist > 1e-3) { tB.x = dx / dist; tB.y = 0; tB.z = dz / dist; } else { tB.x = 0; tB.y = 0; tB.z = -1; }
        sim.cue('miri.pickpocketTake', f, { pos: sim.chest(e, tA), dir: tB, scale: PICK_ULT, dur: 0.4, target: e.id });
      }
    });
    // constructs in the cone, and the gust itself (clears clouds, fans flames)
    sim.hitCone(f, PICK_RANGE, PICK_HALF_ANGLE, PICK_SWEEP, { ignore: pickIds });
  })],
  ai: { role: 'control', range: [3, 7.5] },
};

// ---------------------------------------------------------------------------
// Mobility: Skip
// ---------------------------------------------------------------------------

const SKIP_DISTANCE = 8;
const SKIP_TIME = 0.22;

/** Where a Skip goes: along the aim (so it climbs and dives in the air), or the way she steers sideways or back. */
function skipDir(sim: ISim, f: Fighter, out: Vec3): Vec3 {
  const mv = f.intent.move;
  const mx = mv.moveX, my = mv.moveY;
  sim.aimDir(f, out);
  const steering = Math.hypot(mx, my) > 0.3;
  if (steering && !(my > 0.3 && Math.abs(mx) < 0.5)) {
    const sin = Math.sin(mv.yaw), cos = Math.cos(mv.yaw);
    const x = -sin * my + cos * mx, z = -cos * my - sin * mx;
    const l = Math.hypot(x, z);
    out.x = x / l; out.y = 0; out.z = z / l;
  } else if (f.body.grounded && out.y < 0.12) {
    // standing: a level or downward aim is a dash along the ground, not into it
    flatDir(out, out);
  }
  return out;
}

const skip: AbilityDef = {
  id: 'miri.skip', name: 'Skip',
  text: 'Dashes 8 m where she aims (or the way she steers), on the ground or in the air, slipping hits on the way; holds two charges.',
  slot: 'mobility', icon: 'dash', cooldown: 5, charges: 2,
  steps: [step(0.05, 0.12, 'dash', (sim, f) => {
    const dir = skipDir(sim, f, tA);
    sim.cue('miri.skip', f, { dir, scale: SKIP_DISTANCE, dur: SKIP_TIME });
    sim.dash(f, dir, SKIP_DISTANCE, SKIP_TIME, { dodge: 0.2, keep: 0.2 });
  })],
  // a Rooted fighter cannot dash: refuse the press instead of spending a charge on nothing
  canUse: (sim, f) => !sim.hasStatus(f, Status.Rooted),
  ai: { role: 'escape', range: [0, 8] },
};

// ---------------------------------------------------------------------------
// Ultimate: Kite Season
// ---------------------------------------------------------------------------

const KITE_TIME = 8;
const KITE_WINDUP = 0.45;
const TAKEOFF_RADIUS = 3.5;
const TAKEOFF_HIT: HitSpec = hitSpec(10, 'gust', 'air', { knock: 8, knockUp: 3, weight: 'ult' });
const SLAM_RADIUS = 5;
const SLAM_HIT: HitSpec = hitSpec(40, 'gust', 'air', { knock: 10, knockUp: 6, weight: 'ult' });
/** Speed of the drop that ends the flight, and the farthest she will drop. */
const DIVE_SPEED = 30;
const DIVE_MAX = 45;
/** The drop is never shorter than this, so the slam always shows its circle first. */
const DIVE_MIN_TIME = 0.35;
/** Feet this close to the ground with crouch held is a landing, once she has flown this long. */
const TOUCH_DOWN = 1;
const LAND_EARLY_AFTER = 0.75;
const LOFT_TIME = 6;
/** Take-off: a hop straight up before the kite catches. */
const TAKEOFF_HOP = 2.5;
const TAKEOFF_HOP_TIME = 0.25;

function slam(sim: ISim, f: Fighter): void {
  const p = f.body.pos;
  tA.x = p.x; tA.y = p.y; tA.z = p.z;
  sim.hitSphere(f, tA, SLAM_RADIUS, SLAM_HIT, { falloff: 0.6, ability: 'miri.kiteSeason' });
  sim.cue('miri.kiteSeasonSlam', f, { pos: tA, dir: UP, scale: SLAM_RADIUS, dur: 0.6 });
}

/** The slam lands when she next touches down, if that is before `deadline`. */
function awaitSlam(f: Fighter, deadline: number): void {
  f.vars[V_SLAM] = deadline;
  f.vars[V_SLAM_LIFE] = f.stats.deaths;
}

/** The flight is over: fold the kite and drop onto whatever is below, or keep gliding when nothing safe is. */
function drop(sim: ISim, f: Fighter): void {
  const b = f.body;
  const now = sim.time;
  if (b.mode === MoveMode.Fly) sim.setMode(f, MoveMode.Normal);
  if (b.mode !== MoveMode.Normal) {
    // mid-dash or frozen solid: she slams wherever she comes down
    awaitSlam(f, now + 3);
    return;
  }
  const p = b.pos;
  const ground = sim.col.groundHeight(p.x, p.z, p.y);
  const height = p.y - ground;
  const fluid = sim.world.fluidAt(p.x, p.z);
  const lava = fluid !== null && fluid.kind === FluidKind.Lava && fluid.level > ground;
  if (height > DIVE_MAX || ground < sim.rules.koBelowY + 5 || lava) {
    // nothing safe below: the kite stays open and carries her instead of dropping her
    sim.setMode(f, MoveMode.Glide);
    f.vars[V_LOFT] = now + LOFT_TIME;
    sim.cue('miri.kiteSeasonLoft', f, { scale: LOFT_TIME, dur: LOFT_TIME });
    return;
  }
  const dur = Math.min(1.5, Math.max(DIVE_MIN_TIME, height / DIVE_SPEED));
  tA.x = p.x; tA.y = ground; tA.z = p.z;
  sim.cue('telegraph.circle', f, { pos: tA, dir: UP, scale: SLAM_RADIUS, dur });
  sim.dash(f, DOWN, Math.max(height, 0.05), dur, { keep: 0.2 });
  awaitSlam(f, now + dur + 1.5);
}

function kiteTick(sim: ISim, f: Fighter, _dt: number, t: number): void {
  const until = f.vars[V_KITE];
  if (!(until > 0)) return; // she landed early
  const b = f.body;
  const mode = b.mode;
  if (mode === MoveMode.Normal || mode === MoveMode.Glide) {
    // the take-off hop is over, or a Skip or a thaw dropped her out of the air: the kite catches
    sim.setMode(f, MoveMode.Fly, until - sim.time + 0.25);
  } else if (mode === MoveMode.Fly && f.intent.move.crouch && t >= LAND_EARLY_AFTER) {
    const p = b.pos;
    if (p.y - sim.col.groundHeight(p.x, p.z, p.y) <= TOUCH_DOWN) {
      f.vars[V_KITE] = 0;
      drop(sim, f);
    }
  }
}

function kiteEnd(sim: ISim, f: Fighter, interrupted: boolean): void {
  const until = f.vars[V_KITE];
  f.vars[V_KITE] = 0;
  if (!(until > 0)) return; // she landed early
  if (interrupted || !f.alive) {
    if (f.body.mode === MoveMode.Fly) sim.setMode(f, MoveMode.Normal);
    return;
  }
  drop(sim, f);
}

const kiteSeason: AbilityDef = {
  id: 'miri.kiteSeason', name: 'Kite Season',
  text: 'Takes off in a gust and flies freely for 8 s, her strikes piercing, then drops to slam the ground for 40; crouch at the ground to land early.',
  slot: 'ultimate', icon: 'fly', cooldown: 0, moveMul: 0.3,
  steps: [step(KITE_WINDUP, 0.2, 'spin', (sim, f) => {
    const p = f.body.pos;
    tB.x = p.x; tB.y = p.y; tB.z = p.z;
    sim.hitSphere(f, tB, TAKEOFF_RADIUS, TAKEOFF_HIT, { falloff: 0.7 });
    f.vars[V_KITE] = sim.time + KITE_TIME;
    f.vars[V_SLAM] = 0;
    f.vars[V_LOFT] = 0;
    // hop up; `kiteTick` opens the kite when the hop ends (at once if she cannot be moved)
    sim.dash(f, UP, TAKEOFF_HOP, TAKEOFF_HOP_TIME, { keep: 0 });
    sim.cue('miri.kiteSeason', f, { pos: tB, dir: UP, scale: f.body.stats.glideSpeed, dur: KITE_TIME, target: f.id });
  })],
  start: (sim, f) => {
    sim.cue('telegraph.circle', f, { pos: f.body.pos, dir: UP, scale: TAKEOFF_RADIUS, dur: KITE_WINDUP });
  },
  sustain: { duration: KITE_TIME, background: true, tick: kiteTick, end: kiteEnd },
  ai: { role: 'burst', range: [0, 14] },
};

// ---------------------------------------------------------------------------
// Guard: Sidewind
// ---------------------------------------------------------------------------

/** 12 m/s blows a healthy attacker about 3 m back. */
const SIDEWIND_PUSH: HitSpec = hitSpec(0, 'gust', 'air', { knock: 12 });

const sidewind: GuardDef = {
  name: 'Sidewind',
  text: 'Frontal projectiles curve away harmlessly and melee attackers are blown 3 m back; other hits are blocked as usual.',
  icon: 'veil',
  projectileReduction: 1,
  moveMul: 0.7,
  onBlock(sim, f, attacker, spec) {
    const melee = spec.melee === true && attacker !== null && attacker !== f && attacker.alive;
    if (attacker && attacker !== f) {
      tA.x = attacker.body.pos.x - f.body.pos.x; tA.y = 0; tA.z = attacker.body.pos.z - f.body.pos.z;
      sim.cue('miri.sidewind', f, { dir: flatDir(tA, tA), scale: melee ? 1 : 0, dur: 0.3, target: attacker.id });
    } else {
      sim.cue('miri.sidewind', f, { scale: 0, dur: 0.3 });
    }
    if (melee && attacker) sim.hit(f, attacker, SIDEWIND_PUSH, { ability: 'miri.sidewind' });
  },
};

// ---------------------------------------------------------------------------
// Passive: Kite Frame
// ---------------------------------------------------------------------------

const AIR_BONUS = 1.15;
/** Glide opens only once she is properly in the air and falling. */
const GLIDE_AIR_TIME = 0.2;
const GLIDE_FALL = -0.5;

const kiteFrame: PassiveDef = {
  name: 'Kite Frame',
  text: 'Jumps twice, glides while jump is held in the air, and deals 15% more damage while airborne.',
  outgoing(_sim, f, _victim, spec) {
    if (!f.body.grounded && !f.body.swimming) spec.damage *= AIR_BONUS;
    return spec;
  },
  tick(sim, f) {
    const b = f.body, vars = f.vars, now = sim.time;
    const held = f.intent.move.jump;
    const was = vars[V_JUMP] === 1;
    vars[V_JUMP] = held ? 1 : 0;

    // ---- a landing slam waiting for the ground (end of Kite Season) ----
    const due = vars[V_SLAM];
    if (due > 0) {
      if (now > due || vars[V_SLAM_LIFE] !== f.stats.deaths) {
        vars[V_SLAM] = 0;
      } else if (b.mode !== MoveMode.Dash && (b.grounded || b.swimming || b.waterDepth > 0.6)) {
        vars[V_SLAM] = 0;
        slam(sim, f);
      }
    }

    if (vars[V_KITE] > 0) return; // in flight: Kite Season owns the body

    // ---- hold jump to glide ----
    const mode = b.mode;
    if (mode === MoveMode.Glide) {
      const loft = vars[V_LOFT] > now;
      // let go, knocked about or pinned: the kite folds. A fresh press also folds a kite that was holding itself open.
      if (b.stagger > 0 || hardControlled(sim, f) || (loft ? held && !was : !held)) {
        vars[V_LOFT] = 0;
        sim.setMode(f, MoveMode.Normal);
      }
    } else if (mode === MoveMode.Normal) {
      if (vars[V_LOFT] > 0) vars[V_LOFT] = 0; // landed (or otherwise out of the glide)
      // `was`: the tick of the press itself belongs to the second jump
      if (held && was && !b.grounded && !b.swimming && b.waterDepth < 0.5 && b.airTime >= GLIDE_AIR_TIME
        && b.vel.y < GLIDE_FALL && b.stagger <= 0 && !hardControlled(sim, f)) {
        sim.setMode(f, MoveMode.Glide);
      }
    }
  },
};

// ---------------------------------------------------------------------------
// The fighter
// ---------------------------------------------------------------------------

export const MIRI = defineFighter({
  id: 'miri',
  name: 'Miri Sandoval',
  title: 'Loose Thread',
  school: 'Galecaller',
  faction: 'Ashen Court',
  role: 'Skirmisher',
  difficulty: 2,
  quote: 'Was that yours? Sorry. Was.',
  bio: 'Miri learned the wind by lifting purses from people who could afford to chase her, and the Ashen Court pays her to keep at it. '
    + 'She wears a kite on her back and bells on her ankles, because being heard coming has never once helped anyone catch her.',
  element: 'air',
  colors: [0x7fe3c4, 0xf25f8b, 0xf7f3e8],
  maxHp: 175,
  scale: 0.92,
  move: {
    walkSpeed: 5.9,
    sprintSpeed: 8.2,
    airMaxSpeed: 6.8,
    airJumps: 1,
    glideSpeed: 9,
    glideFallSpeed: 2,
  },
  abilities: {
    strike: paperCuts,
    heavy: galePalm,
    signature: thermal,
    tech1: kiteLine,
    tech2: pickpocket,
    mobility: skip,
    ultimate: kiteSeason,
  },
  guard: sidewind,
  passive: kiteFrame,
});
