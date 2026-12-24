// Ansel Aldane, "the Quiet": nullifier of the Ashen Court, anti-caster brawler. They/them.
//
// PRESENTATION NOTES
// ==================
// Ansel gave up their Call and learned to still everyone else's. Quilted grey coat, veiled hat, a small brass
// censer on a chain at the right wrist; bare palms. Their look is the absence of everyone else's: wherever
// Ansel works, colour drains to grey (saturation pulled down around the hands, in their fields, on the
// fighters they Hush) and sound is ducked and low-passed. The one warm note is the wine-red accent
// (#9B2D5E): the censer's ember, the lining of the veil, the flash of a counter.
//
// State for hands and HUD (their own client; remote clients follow the cues):
// - `f.vars.counterUntil`: session time at which the Counter-Current stance ends (0 = not in the stance).
// - `f.vars.greyWalkUntil`: session time at which Grey Walk ends (0 = not walking).
// - `f.vars.nullField`: entity id of their standing Null Field (0 = none).
//
// Moves
// - Dead Hand (strike, `ansel.deadHand`): three unhurried open-palm blows, left, right, then both. No flash,
//   no element: a dull thump like a hand on a drum skin, and a ring of grey washes over the spot struck. The
//   third pops any shield with a glassy "tink".
// - Snuff (heavy, `ansel.snuff`): while held, colour and sound drain toward the drawn-back right palm; on
//   release they glide forward in one long step and press the palm home, the way one pinches out a candle:
//   a soft "pff" and a puff of grey smoke. Constructs in the way fall to dust. At full charge the smoke clings
//   to the victim's mouth and hands (Hushed).
// - Censer (signature, `ansel.censer`): a side-arm whip of the chained censer, trailing a thin line of wine-red
//   smoke; it clacks on the target, the chain snaps taut and the target is reeled in to arm's length.
// - Null Field (tech1, `ansel.nullField`): a palm pressed to the ground; a flat grey disc spreads to 7 m and
//   stands as a faint dome for 5 s. Enemy projectiles that enter gutter out like wet matches; enemy
//   constructs inside crack and crumble over about a second.
// - Counter-Current (tech2, `ansel.counterCurrent`): they stop, palms open and low, veil lifting slightly: a
//   thin wine-red outline for 0.6 s. If something lands in that time it simply is not there (a reversed,
//   swallowed version of its own sound), and a thread of red runs back to whoever sent it, who is Hushed.
// - Grey Walk (mobility, `ansel.greyWalk`): they do not run: they walk, and the world slides by faster. Their
//   outline greys and smears for 1.5 s, footfalls silent. Meeting a construct they pass through it as smoke
//   and re-form on the far side.
// - Lead Veil (guard): the veil drops full length, heavy as lead cloth. Bolts, bursts and beams flatten against
//   it with a dull pat and slide off; a fist goes straight through.
// - Dead Calm (ultimate, `ansel.deadCalm`): both palms rise for a full second while a great ring closes in
//   from 20 m (the tell), then everything inside loses its colour and most of its sound for 6 s. Enemies in it
//   are Hushed: the icons of their signature, techniques and ultimate go dark.
// - The Quiet (passive): afflictions slide off them early (flames gutter, ice sheds, a Hush lifts): whatever
//   effect marks a status on Ansel should fade out at 60% of its usual time.
//
// Projectile archetypes
// - `ansel.censer`: the censer on its chain, 25 m/s, straight, 12 m. Draw the chain from the right hand to it;
//   if it ends without a hit it swings back.
// Zone archetypes
// - `ansel.nullField`: the 7 m grey field, 5 s.
// - `ansel.deadCalm`: the 20 m hush, 6 s.
// - `ansel.greyWalk`: a 0.5 m aura that follows Ansel for 1.5 s (it carries the speed). Draw nothing for the
//   zone itself: the `ansel.greyWalk` cue covers the look.
// - `ansel.censerPull`: an invisible helper that lives 0.4 s where the censer struck and reels the hooked
//   fighter in (its `yaw` field holds that fighter's id, not an angle). Draw nothing.
// Cues (`pos`, `dir`, `scale`, `dur`, `target`)
// - `ansel.snuffCharge`: Snuff's wind-up began. pos = chest; dir = aim; scale = the most the lunge and palm
//   can reach, metres; dur = seconds to full charge.
// - `telegraph.line` (Snuff, at release): pos = feet; dir = the lunge; scale = lunge plus palm reach in metres;
//   dur = seconds until the palm arrives at the far end.
// - `ansel.snuff`: the palm landed. pos = the victim's chest; dir = the lunge; scale = charge 0–1 (1 = it
//   Hushed); dur 0.4; target = the victim.
// - `ansel.censerPull`: the chain went taut. pos = the hooked fighter's chest; dir = unit direction toward
//   Ansel; scale = metres they will be dragged; dur = seconds the drag takes; target = the hooked fighter.
// - `ansel.nullField`: the field was laid. pos = its centre on the ground; scale = radius (7); dur = 5.
// - `ansel.crumble`: a construct inside the field is giving way. pos = the construct; scale = its remaining
//   health as a fraction 0–1 (0 = it just fell); dur 0.25.
// - `ansel.counterStance`: the stance is up. pos = chest; scale 1; dur = how long it lasts (0.6).
// - `ansel.counter`: a hit was swallowed. pos = Ansel's chest; dir = unit direction toward the attacker;
//   scale = seconds the attacker is Hushed (2); dur 0.5; target = the attacker.
// - `ansel.greyWalk`: the walk began. pos = feet; dir = aim; scale = speed multiplier (1.6); dur = 1.5.
// - `ansel.greyWalkPass`: they stepped through a construct. pos = where they entered (chest height); dir =
//   the direction walked; scale = metres crossed; dur 0.2.
// - `telegraph.circle` (Dead Calm, at the start of the wind-up): pos = Ansel's feet; scale = radius (20);
//   dur = seconds until it falls (1).
// - `ansel.deadCalm`: the calm fell. pos = its centre; scale = radius (20); dur = 6.

import { v3, type Vec3 } from '../../core/math';
import { FluidKind, Surface, type FluidSample } from '../../world/api';
import type { CastOptions, RayHit } from '../physics/api';
import { chain, charged, flatAim, hitSpec, lerpRange, rightOf, step, strikeTarget } from '../kit';
import { defineFighter, defineProjectile, defineZone } from '../registry';
import {
  HitFlag, Status,
  type AbilityDef, type Construct, type Fighter, type GuardDef, type HitOpts, type HitSpec, type ISim, type PassiveDef, type Range2,
} from '../types';

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/** Nothing Ansel throws or swings reaches past this. */
export const ANSEL_REACH = 12;

const HAND_REACH = 3.5;
const HAND_ARC = 0.6;

const SNUFF_LUNGE = 6;
const SNUFF_TIME = 0.24;
/** The palm lands as soon as someone is this close during the lunge… */
const SNUFF_TOUCH = 2.2;
/** …or at its end, on whoever is within this. */
const SNUFF_REACH = 3;
const SNUFF_ARC = 0.9;
const SNUFF_DAMAGE: Range2 = [35, 65];
const SNUFF_KNOCK: Range2 = [8, 12];
const SNUFF_HUSH = 1.5;
/** From the ground the lunge stops short of a drop deeper than this. */
const SNUFF_MAX_DROP = 4;

const CENSER_SPEED = 25;
const CENSER_DAMAGE = 20;
const CENSER_RADIUS = 0.35;
/** The throw starts half a metre out from the eye: the censer's far edge stops at ANSEL_REACH. */
const CENSER_RANGE = ANSEL_REACH - 0.5 - CENSER_RADIUS;
/** A hooked fighter is set down this far in front of Ansel. */
const CENSER_STOP = 2.5;
const CENSER_DRAG_SPEED = 26;

const NULL_RADIUS = 7;
const NULL_SECONDS = 5;
/** Enemy constructs in the field lose this much health every NULL_TICK seconds. */
const NULL_CRUMBLE = 60;
const NULL_TICK = 0.25;

const COUNTER_WINDOW = 0.6;
const COUNTER_HUSH = 2;

const WALK_SECONDS = 1.5;
const WALK_SPEED = 1.6;
/** The thickest construct Grey Walk steps through, metres. */
const WALK_PASS = 5;

const CALM_RADIUS = 20;
const CALM_SECONDS = 6;
const CALM_TELL = 1;

/** Statuses on Ansel last this fraction of their usual time. */
export const QUIET = 0.6;
const QUIET_KEYS: readonly string[] = ['quiet0', 'quiet1', 'quiet2', 'quiet3', 'quiet4', 'quiet5', 'quiet6', 'quiet7', 'quiet8', 'quiet9'];

// ---------------------------------------------------------------------------
// Scratch (never handed out)
// ---------------------------------------------------------------------------

const sA: Vec3 = v3();
const sB: Vec3 = v3();
const sC: Vec3 = v3();
const sD: Vec3 = v3();
const sFluid: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
const sHit: RayHit = { t: 0, point: v3(), normal: v3(0, 1, 0), kind: 'terrain', surface: Surface.Rock };
const sCons: Construct[] = [];
/** Casts for a walking body: constructs that players can pass anyway are skipped. */
const CAST_CONSTRUCTS: CastOptions = { ignoreStatic: true, projectile: false };
const CAST_BODY: CastOptions = { projectile: false };

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** A construct Ansel's work undoes: an enemy's, or nobody's. */
function hostile(sim: ISim, f: Fighter, c: Construct): boolean {
  if (c.owner === f.id) return false;
  const owner = sim.fighters.get(c.owner);
  return owner ? sim.isEnemy(f, owner) : true;
}

/** True where a fighter cannot be set down at (x, z): lava, or ground more than `drop` below `y`. */
function badFooting(sim: ISim, x: number, z: number, y: number, drop: number): boolean {
  const ground = sim.col.groundHeight(x, z, y + 0.6);
  const fl = sim.world.fluidAt(x, z, sFluid);
  if (fl && fl.level > ground) return fl.kind === FluidKind.Lava; // water holds them up
  return y - ground > drop || ground < sim.rules.koBelowY + 2;
}

// ---------------------------------------------------------------------------
// Dead Hand (strike)
// ---------------------------------------------------------------------------

const PALM: HitSpec = hitSpec(16, 'impact', 'neutral', { melee: true, knock: 2 });
const BOTH_PALMS: HitSpec = hitSpec(24, 'impact', 'neutral', { melee: true, knock: 4, stripShield: true });

const deadHand = chain(
  {
    id: 'ansel.deadHand', name: 'Dead Hand', icon: 'palm',
    text: 'Three open-palm blows within 3.5 m for 16, 16 and 24; the third strips shields.',
    ai: { role: 'poke', range: [0, 3.2] },
  },
  step(0.12, 0.28, 'palmL', (sim, f) => { strikeTarget(sim, f, HAND_REACH, HAND_ARC, PALM); }),
  step(0.12, 0.28, 'palmR', (sim, f) => { strikeTarget(sim, f, HAND_REACH, HAND_ARC, PALM); }),
  step(0.16, 0.26, 'pushBoth', (sim, f) => { strikeTarget(sim, f, HAND_REACH, HAND_ARC, BOTH_PALMS); }),
);

// ---------------------------------------------------------------------------
// Snuff (heavy): a lunge that ends in a palm
// ---------------------------------------------------------------------------

// Hits made after the release (during the lunge, or a tick later) have to say which move they belong to.
const SNUFF_HIT: HitOpts = { ability: 'ansel.snuff' };
const COUNTER_HIT: HitOpts = { ability: 'ansel.counterCurrent' };

function snuffSpec(charge: number): HitSpec {
  const spec = hitSpec(lerpRange(SNUFF_DAMAGE, charge), 'impact', 'neutral', {
    melee: true, guardBreak: true, weight: 'heavy', knock: lerpRange(SNUFF_KNOCK, charge),
  });
  if (charge >= 0.999) spec.statuses = [[Status.Hushed, SNUFF_HUSH]];
  return spec;
}

/**
 * How far a lunge along `(dx, dz)` may carry them: up to the first deep drop or lava, measured from the ground
 * they stand on or jumped from. Someone already over a pit or in lava has nothing left to protect and gets it all.
 */
function lungeRoom(sim: ISim, f: Fighter, dx: number, dz: number): number {
  const p = f.body.pos;
  const under = sim.col.groundHeight(p.x, p.z, p.y + 0.6);
  if (p.y - under > SNUFF_MAX_DROP + 2 || badFooting(sim, p.x, p.z, under, SNUFF_MAX_DROP)) return SNUFF_LUNGE;
  for (let d = 1; d <= SNUFF_LUNGE; d += 1) {
    if (badFooting(sim, p.x + dx * d, p.z + dz * d, under, SNUFF_MAX_DROP)) return d - 1;
  }
  return SNUFF_LUNGE;
}

/** Constructs in the lunge's way fall to dust. */
function snuffConstructs(sim: ISim, f: Fighter): void {
  const b = f.body;
  sA.x = b.pos.x + f.vars.snuffX * 0.8; sA.y = b.pos.y + b.height * 0.5; sA.z = b.pos.z + f.vars.snuffZ * 0.8;
  const near = sim.constructsInSphere(sA, 1.5);
  sCons.length = 0;
  for (let i = 0; i < near.length; i++) if (hostile(sim, f, near[i])) sCons.push(near[i]);
  for (let i = 0; i < sCons.length; i++) sim.damageConstruct(f, sCons[i], 100000, 'impact', sCons[i].pos);
  sCons.length = 0;
}

/** The palm arrives: hit, mark the lunge as spent and stop dead in front of the victim. */
function snuffLand(sim: ISim, f: Fighter, victim: Fighter): void {
  const charge = f.vars.snuffCharge;
  f.vars.snuffDone = 1;
  sB.x = f.vars.snuffX; sB.y = 0; sB.z = f.vars.snuffZ;
  sim.cue('ansel.snuff', f, { pos: sim.chest(victim, sC), dir: sB, scale: charge, dur: 0.4, target: victim.id });
  sim.hit(f, victim, snuffSpec(charge), SNUFF_HIT);
  sim.dash(f, sB, 0.02, 0.02, { keep: 0 });
}

const snuff: AbilityDef = {
  ...charged(
    {
      id: 'ansel.snuff', name: 'Snuff', icon: 'lance',
      text: 'Hold, then lunge up to 6 m and press a palm home for 35 to 65, breaking constructs in the way; a full charge Hushes for 1.5 seconds.',
      min: 0.4, max: 1.2, recover: 0.35, pose: 'palmR', moveMul: 0.5,
      ai: { role: 'burst', range: [2, 8], hold: 0.9 },
    },
    (sim, f, charge) => {
      const dir = flatAim(sim, f, sA);
      const dx = dir.x, dz = dir.z;
      const room = lungeRoom(sim, f, dx, dz);
      f.vars.snuffCharge = charge;
      f.vars.snuffDone = 0;
      f.vars.snuffX = dx; f.vars.snuffZ = dz;
      const feet = f.body.pos;
      sB.x = feet.x; sB.y = feet.y; sB.z = feet.z;
      sC.x = dx; sC.y = 0; sC.z = dz;
      sim.cue('telegraph.line', f, { pos: sB, dir: sC, scale: room + SNUFF_REACH, dur: SNUFF_TIME });
      if (room > 0.3) sim.dash(f, sC, room, SNUFF_TIME * (room / SNUFF_LUNGE), { keep: 0.1 });
    },
  ),
  start: (sim, f) => { sim.cue('ansel.snuffCharge', f, { scale: SNUFF_LUNGE + SNUFF_REACH, dur: 1.2 }); },
  sustain: {
    duration: SNUFF_TIME + 0.02,
    tick: (sim, f) => {
      if (f.vars.snuffDone) return;
      snuffConstructs(sim, f);
      const victim = sim.targetInCone(f, SNUFF_TOUCH, SNUFF_ARC);
      if (victim) snuffLand(sim, f, victim);
    },
    end: (sim, f, interrupted) => {
      if (f.vars.snuffDone || interrupted) { f.vars.snuffDone = 1; return; }
      // nobody met on the way: the palm goes out at the end of the step
      snuffConstructs(sim, f);
      const victim = sim.targetInCone(f, SNUFF_REACH, SNUFF_ARC);
      if (victim) snuffLand(sim, f, victim);
      f.vars.snuffDone = 1;
    },
  },
};

// ---------------------------------------------------------------------------
// Censer (signature): a chain throw that reels the target in
// ---------------------------------------------------------------------------

// No knockback of its own: the reel does the moving (and a staggered body would not stop where the chain sets it).
defineProjectile({
  arch: 'ansel.censer', element: 'neutral', speed: CENSER_SPEED, radius: CENSER_RADIUS, life: 0.6, range: CENSER_RANGE,
  hit: hitSpec(CENSER_DAMAGE, 'impact', 'neutral'),
});

/** Seconds the reel takes over `drag` metres. */
const dragTime = (drag: number): number => Math.min(0.36, Math.max(0.14, drag / CENSER_DRAG_SPEED));

/**
 * The reel. It runs where the hooked fighter is simulated, so the drag is exact whatever their health or footing:
 * one scripted slide that sets them down CENSER_STOP in front of Ansel. `yaw` carries the hooked fighter's id.
 */
defineZone({
  arch: 'ansel.censerPull', element: 'neutral', verb: 'none', radius: 3, height: 5, life: 0.4, affects: 'enemies',
  onInside: (sim, z, v) => {
    if (z.yaw !== v.id || v.vars.anselCenser === z.id) return;
    v.vars.anselCenser = z.id;
    const owner = sim.fighters.get(z.owner);
    if (!owner || !owner.alive) return;
    const a = owner.body.pos, p = v.body.pos;
    const dx = a.x - p.x, dy = a.y - p.y, dz = a.z - p.z;
    const dist = Math.hypot(dx, dy, dz);
    const drag = dist - CENSER_STOP;
    if (drag < 0.3) return;
    sD.x = dx / dist; sD.y = dy / dist; sD.z = dz / dist;
    sim.dash(v, sD, drag, dragTime(drag), { keep: 0 });
  },
});

const censer: AbilityDef = {
  id: 'ansel.censer', name: 'Censer', slot: 'signature', icon: 'pull', cooldown: 7,
  text: 'Throw the chained censer up to 12 m: it hits for 20 and reels the target in to arm\'s length.',
  steps: [step(0.3, 0.3, 'whipR', (sim, f) => { sim.spawnProjectile(f, 'ansel.censer', { origin: sim.muzzle(f, 1, sA) }); })],
  ai: { role: 'control', range: [4, 11], lead: CENSER_SPEED },
};

/** Attacker side: the censer struck home (not blocked, turned, dodged or swallowed), so the chain goes taut. */
function censerLanded(sim: ISim, f: Fighter, victimId: number, damage: number, flags: number): void {
  if ((flags & (HitFlag.Blocked | HitFlag.Turned | HitFlag.Dodged | HitFlag.Immune | HitFlag.Killed)) !== 0) return;
  if (!(damage > 0) && (flags & HitFlag.Shielded) === 0) return;
  const victim = sim.fighters.get(victimId);
  if (!victim || !victim.alive) return;
  const a = f.body.pos, p = victim.body.pos;
  const dist = Math.hypot(a.x - p.x, a.y - p.y, a.z - p.z);
  const drag = dist - CENSER_STOP;
  if (drag < 0.3) return;
  sA.x = (a.x - p.x) / dist; sA.y = (a.y - p.y) / dist; sA.z = (a.z - p.z) / dist;
  sim.cue('ansel.censerPull', f, { pos: sim.chest(victim, sB), dir: sA, scale: drag, dur: dragTime(drag), target: victim.id });
  sim.spawnZone(f, 'ansel.censerPull', p, { yaw: victim.id });
}

// ---------------------------------------------------------------------------
// Null Field (tech1)
// ---------------------------------------------------------------------------

defineZone({
  arch: 'ansel.nullField', element: 'neutral', verb: 'none', radius: NULL_RADIUS, height: 8, life: NULL_SECONDS,
  affects: 'enemies', projectileMul: 0,
});

/** Enemy constructs touching the field give way a little more. */
function crumble(sim: ISim, f: Fighter, centre: Vec3, radius: number): void {
  const near = sim.constructsInSphere(centre, radius);
  sCons.length = 0;
  for (let i = 0; i < near.length; i++) if (hostile(sim, f, near[i])) sCons.push(near[i]);
  for (let i = 0; i < sCons.length; i++) {
    const c = sCons[i];
    const left = Math.max(0, c.hp - NULL_CRUMBLE) / Math.max(1, c.def.hp);
    sim.cue('ansel.crumble', f, { pos: c.pos, scale: left, dur: NULL_TICK });
    sim.damageConstruct(f, c, NULL_CRUMBLE, 'none', c.pos);
  }
  sCons.length = 0;
}

/** Owner side, every tick: the standing field works on constructs every NULL_TICK seconds. */
function tickNullField(sim: ISim, f: Fighter): void {
  const id = f.vars.nullField;
  if (!id) return;
  const z = sim.entities.get(id);
  if (!z || !z.alive || z.kind !== 'zone') { f.vars.nullField = 0; return; }
  const now = sim.time;
  if (now < f.vars.nullNext) return;
  const next = f.vars.nullNext + NULL_TICK;
  f.vars.nullNext = next > now ? next : now + NULL_TICK; // keep the beat, but never try to catch up after a hitch
  crumble(sim, f, z.pos, z.radius);
}

const nullField: AbilityDef = {
  id: 'ansel.nullField', name: 'Null Field', slot: 'tech1', icon: 'null', cooldown: 14,
  text: 'Lay a 7 m field around you for 5 seconds: enemy projectiles that enter it fizzle and enemy constructs inside crumble.',
  steps: [step(0.35, 0.3, 'slam', (sim, f) => {
    const p = f.body.pos;
    sA.x = p.x; sA.z = p.z;
    sA.y = Math.max(sim.col.groundHeight(p.x, p.z, p.y + 0.6), p.y - 3); // on the ground under them, or just below a jump
    const z = sim.spawnZone(f, 'ansel.nullField', sA);
    f.vars.nullField = z.id;
    f.vars.nullNext = sim.time + NULL_TICK;
    sim.cue('ansel.nullField', f, { pos: z.pos, scale: NULL_RADIUS, dur: NULL_SECONDS });
    crumble(sim, f, z.pos, z.radius);
  })],
  ai: { role: 'buff', range: [0, 16] },
};

// ---------------------------------------------------------------------------
// Counter-Current (tech2)
// ---------------------------------------------------------------------------

const counterCurrent: AbilityDef = {
  id: 'ansel.counterCurrent', name: 'Counter-Current', slot: 'tech2', icon: 'counter', cooldown: 10, moveMul: 0.4,
  text: 'Hold a still stance for 0.6 seconds: the next enemy hit in that time does nothing, and whoever sent it is Hushed for 2 seconds.',
  steps: [step(0.28, 0.1, 'channel', (sim, f) => {
    f.vars.counterUntil = sim.time + COUNTER_WINDOW;
    sim.cue('ansel.counterStance', f, { scale: 1, dur: COUNTER_WINDOW });
  })],
  sustain: {
    duration: COUNTER_WINDOW,
    end: (_sim, f) => { f.vars.counterUntil = 0; },
  },
  ai: { role: 'wall', range: [0, 20] },
};

/** Owner side, the tick after a hit was swallowed: the Hush goes back up the line to whoever sent it. */
function tickCounter(sim: ISim, f: Fighter): void {
  const who = f.vars.counterHit;
  if (!who) return;
  f.vars.counterHit = 0;
  const attacker = sim.fighters.get(who - 1);
  if (!attacker || !attacker.alive || !sim.isEnemy(f, attacker)) return;
  sim.hit(f, attacker, hitSpec(0, 'none', 'neutral', { statuses: [[Status.Hushed, COUNTER_HUSH]], unblockable: true }), COUNTER_HIT);
}

// ---------------------------------------------------------------------------
// Grey Walk (mobility)
// ---------------------------------------------------------------------------

/** The speed: an aura on Ansel's feet. (Hasted would quicken their hands as well.) */
defineZone({
  arch: 'ansel.greyWalk', element: 'neutral', verb: 'none', radius: 0.5, height: 2.5, life: WALK_SECONDS,
  affects: 'allies', follow: true, speedMul: WALK_SPEED,
});

/** True if a standing body fits at the point (feet). */
function fits(sim: ISim, x: number, y: number, z: number, radius: number, height: number): boolean {
  const r = radius * 0.9;
  sD.x = x; sD.z = z;
  sD.y = y + r + 0.12;
  if (sim.col.overlapsSphere(sD, r, CAST_BODY)) return false;
  sD.y = y + height * 0.5;
  if (sim.col.overlapsSphere(sD, r, CAST_BODY)) return false;
  sD.y = y + height - r;
  return !sim.col.overlapsSphere(sD, r, CAST_BODY);
}

/**
 * The engine has no way to let one body through a collider, so the walk does it by hand: when a construct is in
 * the way of where they are heading, they are set down in the first free spot on its far side. The path there
 * may cross construct matter only (never rock, a building or an arena gate), is at most WALK_PASS long, and
 * never ends over lava or a drop (unless they are over one already).
 */
function passThrough(sim: ISim, f: Fighter): void {
  const b = f.body;
  const fwd = flatAim(sim, f, sA);
  const right = rightOf(fwd, sB);
  const mi = f.intent.move;
  let dx = fwd.x * mi.moveY + right.x * mi.moveX, dz = fwd.z * mi.moveY + right.z * mi.moveX;
  let l = Math.hypot(dx, dz);
  if (l < 0.2) {
    dx = b.vel.x; dz = b.vel.z;
    l = Math.hypot(dx, dz);
    if (l < 1) return;
  }
  dx /= l; dz /= l;
  const r = b.radius, h = b.height;
  const probe = r * 0.8;
  const midY = b.pos.y + h * 0.5;
  sC.x = b.pos.x; sC.y = midY; sC.z = b.pos.z;
  sB.x = dx; sB.y = 0; sB.z = dz;
  const hit = sim.col.sphereCast(sC, sB, r + 0.4, probe, CAST_CONSTRUCTS, sHit);
  if (!hit || hit.kind !== 'dynamic') return;
  if (sim.constructsInSphere(hit.point, 0.3).length === 0) return; // solid, but nobody's construct
  const under = sim.col.groundHeight(b.pos.x, b.pos.z, b.pos.y + 0.6);
  const careful = b.pos.y - under <= 6 && !badFooting(sim, b.pos.x, b.pos.z, under, 1);
  const drop = b.grounded ? 1 : 3;
  for (let d = hit.t + 0.3; d <= hit.t + WALK_PASS; d += 0.3) {
    const x = b.pos.x + dx * d, z = b.pos.z + dz * d;
    sD.x = x; sD.y = midY; sD.z = z;
    if (sim.col.overlapsSphere(sD, probe, CAST_BODY)) {
      if (sim.constructsInSphere(sD, probe + 0.1).length === 0) return; // something else is in there: the walk stops
      continue;
    }
    if (careful && badFooting(sim, x, z, under, drop)) continue;
    let y = b.pos.y;
    if (b.grounded) {
      const ground = sim.col.groundHeight(x, z, y + 0.6);
      if (ground > y) y = ground;
    }
    if (!fits(sim, x, y, z, r, h)) continue;
    sim.cue('ansel.greyWalkPass', f, { pos: sC, dir: sB, scale: d, dur: 0.2 });
    sA.x = x; sA.y = y; sA.z = z;
    sim.teleport(f, sA, false);
    return;
  }
}

const greyWalk: AbilityDef = {
  id: 'ansel.greyWalk', name: 'Grey Walk', slot: 'mobility', icon: 'dash', cooldown: 9,
  text: 'Move 60% faster for 1.5 seconds and step straight through any construct in your way.',
  canUse: (sim, f) => !sim.hasStatus(f, Status.Rooted) && !sim.hasStatus(f, Status.Frozen),
  steps: [step(0, 0.1, 'dash', (sim, f) => {
    const feet = f.body.pos;
    sC.x = feet.x; sC.y = feet.y; sC.z = feet.z;
    f.vars.greyWalkUntil = sim.time + WALK_SECONDS;
    sim.spawnZone(f, 'ansel.greyWalk', sC);
    sim.cue('ansel.greyWalk', f, { pos: sC, dir: flatAim(sim, f, sA), scale: WALK_SPEED, dur: WALK_SECONDS });
  })],
  sustain: {
    duration: WALK_SECONDS, background: true,
    tick: (sim, f) => { passThrough(sim, f); },
    end: (_sim, f) => { f.vars.greyWalkUntil = 0; },
  },
  ai: { role: 'gapclose', range: [5, 16] },
};

// ---------------------------------------------------------------------------
// Dead Calm (ultimate)
// ---------------------------------------------------------------------------

defineZone({
  arch: 'ansel.deadCalm', element: 'neutral', verb: 'none', radius: CALM_RADIUS, height: 14, life: CALM_SECONDS,
  affects: 'enemies', statuses: [[Status.Hushed, 0.4]],
});

const deadCalm: AbilityDef = {
  id: 'ansel.deadCalm', name: 'Dead Calm', slot: 'ultimate', icon: 'dome', cooldown: 0, moveMul: 0.4,
  text: 'After a one-second tell, still everything within 20 m for 6 seconds: enemies inside are Hushed, their ultimates included.',
  start: (sim, f) => {
    const feet = f.body.pos;
    sA.x = feet.x; sA.y = feet.y; sA.z = feet.z;
    sim.cue('telegraph.circle', f, { pos: sA, scale: CALM_RADIUS, dur: CALM_TELL });
  },
  steps: [step(CALM_TELL, 0.4, 'raise', (sim, f) => {
    const p = f.body.pos;
    sA.x = p.x; sA.z = p.z;
    sA.y = Math.max(sim.col.groundHeight(p.x, p.z, p.y + 0.6), p.y - 6);
    const z = sim.spawnZone(f, 'ansel.deadCalm', sA);
    sim.cue('ansel.deadCalm', f, { pos: z.pos, scale: CALM_RADIUS, dur: CALM_SECONDS });
  })],
  ai: { role: 'control', range: [0, 16] },
};

// ---------------------------------------------------------------------------
// Lead Veil (guard)
// ---------------------------------------------------------------------------

const leadVeil: GuardDef = {
  name: 'Lead Veil', icon: 'veil', reduction: 0.85, projectileReduction: 0.85, meleeReduction: 0, moveMul: 0.7,
  text: 'Hold to shed 85% of bolts, bursts and beams from the front; a melee blow passes straight through it.',
};

// ---------------------------------------------------------------------------
// The Quiet (passive)
// ---------------------------------------------------------------------------

/**
 * Statuses on Ansel last 40% less, whatever put them there (a hit, a zone, chemistry, the rain). A status whose
 * end has moved was just applied or renewed for `end − now` seconds: it is cut to QUIET of that, once.
 */
function quieten(sim: ISim, f: Fighter): void {
  const now = sim.time;
  const list = f.statuses;
  for (let s = Status.Burning as number; s <= Status.Launched; s++) {
    const st = list[s];
    const key = QUIET_KEYS[s];
    const seen = f.vars[key] ?? 0;
    if (st.until <= now) {
      if (seen !== 0) f.vars[key] = 0;
      continue;
    }
    if (st.until <= seen + 1e-6) continue;
    const cut = Math.max(seen, now + (st.until - now) * QUIET);
    st.until = cut;
    f.vars[key] = cut;
  }
}

const theQuiet: PassiveDef = {
  name: 'The Quiet',
  text: 'Statuses on Ansel last 40% less, but none of their attacks reaches past 12 m.',
  incoming: (sim, f, attacker, spec) => {
    // Counter-Current: the next hit an enemy lands in the stance is swallowed whole
    if (!attacker || attacker === f || !(sim.time < f.vars.counterUntil) || !sim.isEnemy(f, attacker)) return spec;
    f.vars.counterUntil = 0;
    f.vars.counterHit = attacker.id + 1;
    const a = attacker.body.pos, p = f.body.pos;
    const l = Math.hypot(a.x - p.x, a.y - p.y, a.z - p.z);
    sD.x = l > 1e-6 ? (a.x - p.x) / l : 0; sD.y = l > 1e-6 ? (a.y - p.y) / l : 1; sD.z = l > 1e-6 ? (a.z - p.z) / l : 0;
    sim.cue('ansel.counter', f, { dir: sD, scale: COUNTER_HUSH, dur: 0.5, target: attacker.id });
    return { damage: 0, verb: 'none', element: spec.element, weight: spec.weight };
  },
  landed: (sim, f, res) => {
    if (res.ability === 'ansel.censer') censerLanded(sim, f, res.victim, res.damage, res.flags);
  },
  tick: (sim, f) => {
    quieten(sim, f);
    tickCounter(sim, f);
    tickNullField(sim, f);
  },
};

// ---------------------------------------------------------------------------
// The fighter
// ---------------------------------------------------------------------------

export const ANSEL = defineFighter({
  id: 'ansel',
  name: 'Ansel Aldane',
  title: 'the Quiet',
  school: 'Nullifier',
  faction: 'Ashen Court',
  role: 'Anti-caster brawler',
  difficulty: 2,
  quote: 'Shh. It\'s only the world going still.',
  bio: 'Once a Caller and a warden of the Ashen Court\'s silent cells, Ansel gave up their own Call to learn how to still everyone else\'s. '
    + 'They come to the Reckoning unhurried and veiled, a censer on its chain, sure that every loud thing ends the same way.',
  element: 'neutral',
  colors: [0x6b6f76, 0xd8d2c4, 0x9b2d5e],
  maxHp: 225,
  abilities: {
    strike: deadHand,
    heavy: snuff,
    signature: censer,
    tech1: nullField,
    tech2: counterCurrent,
    mobility: greyWalk,
    ultimate: deadCalm,
  },
  guard: leadVeil,
  passive: theQuiet,
});
