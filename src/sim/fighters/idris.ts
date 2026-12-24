// Idris Sabbagh, "the Sifter": Stonecaller of sand, Ashen Court ambusher.
//
// PRESENTATION NOTES
// ==================
// Idris is wiry and never still: head-wrap and sash, brass sieve-goggles pushed up or down, a shovel blade on
// his back. Sand and cloth in dune yellow (0xD9B26F), leather, shadow and wet sand in burnt umber (0x7B3F2A),
// glass, goggle lenses and every glint in teal (0x2F6F6B). His stone is loose: nothing he Calls keeps a shape
// for long. His hands always have a pinch of sand in them, finger and thumb rubbing; every cast is a sprinkle,
// a flick or a thrown handful, and sounds like a hiss rather than a thud.
// SILENT STEPS: his footsteps make no sound for anyone (the audio layer should skip `body` footstep, land and
// slide sounds for the fighter `idris`); only the faint hiss of sand under him up close.
//
// Moves
// - Grit (strike, `idris.grit`): three flicked darts of packed sand from alternating hands, then a thrown
//   shard of fused glass. Thin yellow streaks with a "tss"; the shard is teal and rings when it lands.
// - Sandblast (heavy, `idris.sandblast`): while held he cups both hands at his mouth and sand spirals into
//   them (a faint cone on the ground shows the reach). Let go and he blows a roaring cone of sand seven
//   metres long; those caught in it wear a crust of sand over the eyes for the length of the Blind. On sand
//   it leaves a dust cloud behind, and it scatters any cloud it passes through, his own included.
// - Sinkhole (signature, `idris.sinkhole`): he sprinkles a pinch toward the spot and the ground there turns
//   to a slow funnel of sliding sand, three metres across at first and widening, with a low grinding hiss.
//   Feet sink to the ankle in it. It fills back in after five seconds.
// - Dust Devil (tech1, `idris.dustDevil`): a handful thrown up becomes a leaning, turning column of dust six
//   metres across. Opaque from outside and from inside for everyone but Idris: for the player who owns the
//   zone, outlines of fighters inside should stay visible (teal, through the goggles).
// - Glass Knife (tech2, `idris.glassKnife`): he draws the hand back and sand fuses along it into a teal
//   glass blade, whining upward for the half-second tell (a thin line on the ground shows the lunge). Then a
//   flat, fast lunge and a stab. The stronger stab (`idris.glassKnifeStab` with scale 1) snaps the blade off
//   in the wound with a bright crack.
// - Burrow (mobility, `idris.burrow`): he drops straight into the ground as if it were water
//   (`idris.burrowDive`). While he is under, the avatar is hidden and only a low running ridge of dust shows
//   where he is (`idris.burrowTrail`, about eight a second). He comes up in a fountain of sand
//   (`idris.burrowErupt`). Where there is nothing to dig into (in the air, on a roof or a pillar, swimming,
//   over lava) he bursts into a puff of sand and re-forms six metres on (`idris.burrowSkip`); out of water
//   or lava that skip is an upward leap, a fan of wet sand or sparks behind him.
// - Veil (guard): a thin curtain of falling sand from his raised forearm. Shots passing through it come out
//   slower and smaller; a fist through it comes back with an eyeful (`idris.veil`).
// - Great Erg (ultimate, `idris.greatErg`): he empties the whole pouch at his feet. A ring races out to nine
//   metres and everything inside it becomes rippled, crawling dunes for eight seconds (zone
//   `idris.greatErg`); he sinks into it, and comes up under a geyser of sand (`idris.greatErgErupt`).
// - Soft Step (passive): a hit from behind adds a teal glint and a dry "tk" (`idris.softStep`).
//
// Projectile archetypes
// - `idris.grit`: dart of sand, 0.12 m, 45 m/s, straight, 18 m.
// - `idris.gritShard`: glass shard, 0.18 m, 45 m/s, straight, 18 m.
// Zone archetypes
// - `idris.sinkhole`: funnel of sliding sand on the ground, radius 3 m (opens from 1.5 m in 0.35 s), 5 s.
// - `idris.dustDevil`: column of dust, radius 3 m, 3.5 m tall (grows from 1.2 m in 0.4 s), 5 s; removed
//   early (reason `reaction`) when a gust scatters it.
// - `idris.greatErg`: quicksand floor, radius 9 m (spreads from 2.7 m in 0.5 s), 8 s.
// Cues (`pos`, `dir`, `scale`, `dur`, `target`)
// - `telegraph.cone` (Sandblast, every 0.25 s while it is charged): pos = ground under him; dir = his aim
//   along the ground; scale = 7 (cone length; half-angle 0.5 rad); dur = 0.3.
// - `idris.sandblast`: the blast. pos = his hands; dir = aim; scale = 7 (length); dur = 0.35.
// - `idris.sinkhole`: the sinkhole opens. pos = its centre on the ground; scale = 3 (radius); dur = 5.
// - `idris.dustDevil`: the cloud rises. pos = its centre on the ground; scale = 3 (radius); dur = 5.
// - `telegraph.line` (Glass Knife, every 0.12 s of its wind-up): pos = ground under him; dir = his aim along
//   the ground; scale = 6 (lunge plus reach); dur = 0.15.
// - `idris.glassKnife`: the lunge starts. pos = his feet; dir = lunge direction; scale = 4 (metres);
//   dur = 0.16 (seconds it lasts).
// - `idris.glassKnifeStab`: the stab landed. pos = the victim's chest; dir = lunge direction; scale = 1 for
//   the stronger stab (Blinded, Slowed or from behind), 0 for the plain one; dur 0.3; target = the victim.
// - `idris.burrowDive`: he goes under. pos = the ground where he went in; scale = 0 for Burrow, 1 for the
//   dive of Great Erg; dur = the longest he can stay under (1.8 or 2).
// - `idris.burrowTrail`: where he is underground. pos = the ground above him; dir = the way he is moving;
//   scale = his speed in m/s; dur = 0.6 (how long that puff of the ridge lingers).
// - `idris.burrowErupt`: he comes up. pos = his feet; scale = 2.6 (burst radius); dur 0.5.
// - `idris.burrowSkip`: the skip used where he cannot dig. pos = where he was; dir = the way he goes (level,
//   or rising about 30 degrees when he leaps out of water or lava); scale = 6 (metres); dur = 0.22.
// - `idris.veil`: a melee attacker was Blinded by the guard. pos = Idris's chest; dir = toward the attacker;
//   scale = Blind seconds (0.5); dur = same; target = the attacker.
// - `telegraph.circle` (Great Erg, at the start of the wind-up): pos = centre on the ground; scale = 9
//   (radius); dur = seconds until the sand spreads.
// - `idris.greatErg`: the erg spreads. pos = its centre; scale = 9 (radius); dur = 8.
// - `idris.greatErgErupt`: the geyser as he comes up (or at the centre, at once, when he could not dig).
//   pos = the ground point; scale = 3.5 (burst radius); dur 0.6.
// - `idris.softStep`: a hit of his landed from behind. pos = impact point; dir = direction of the blow;
//   scale = damage dealt; dur 0.3; target = the victim.

import { v3, type Vec3 } from '../../core/math';
import { FluidKind, type FluidSample } from '../../world/api';
import { MoveMode } from '../physics/api';
import { chain, charged, flatAim, hitSpec, step } from '../kit';
import { defineFighter, defineProjectile, defineZone } from '../registry';
import {
  HitFlag, Status,
  type AbilityDef, type Fighter, type GuardDef, type ISim, type PassiveDef, type Range2,
} from '../types';

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

const GRIT_SPEED = 45;
export const GRIT_RANGE = 18;

export const BLAST_RANGE = 7;
/** Half-angle of the cone, radians. */
const BLAST_HALF = 0.5;
const BLAST_DAMAGE: Range2 = [25, 50];
const BLAST_KNOCK: Range2 = [8, 12];
const BLAST_BLIND: Range2 = [0.8, 1.5];
/** How far a fighter Blinded by the blast still sees, metres. */
const BLAST_SIGHT = 5;

export const SINKHOLE_REACH = 15;
export const SINKHOLE_RADIUS = 3;
export const SINKHOLE_LIFE = 5;
export const SINKHOLE_SLOW = 0.4;
const SINKHOLE_TICK = 0.5;
const SINKHOLE_DPS = 8;

export const DEVIL_REACH = 10;
export const DEVIL_RADIUS = 3;
export const DEVIL_LIFE = 5;
const DEVIL_SIGHT = 3;

export const KNIFE_DISTANCE = 4;
export const KNIFE_WINDUP = 0.5;
const KNIFE_TIME = 0.16;
/** The stab is looked for a little longer than the lunge lasts. */
const KNIFE_WINDOW = KNIFE_TIME + 0.05;
/** The blade reaches a sphere of this radius, this far ahead of his chest. */
const KNIFE_LEAD = 0.5;
const KNIFE_RADIUS = 0.9;
export const KNIFE_DAMAGE = 35;
export const KNIFE_BONUS = 25;

export const BURROW_SECONDS = 1.8;
/** Underground he moves at this multiple of his walking speed, 8 m/s, whether or not he tries to sprint. */
const BURROW_SPEED_MUL = 4 / 3;
/** He cannot come up of his own accord sooner than this. */
const BURROW_MIN = 0.3;
const BURROW_TRAIL_EVERY = 0.12;
const ERUPT_RADIUS = 2.6;
/** He can dive into ground this far below his feet (from a hop, not from a rooftop). */
const DIG_REACH = 2.5;
/** What he stands on must be the ground itself, give or take a step. */
const DIG_COVER = 0.6;
/** Water deeper than this is too wet to dig under. */
const DIG_WADE = 1;
/** Steepest rise or fall of the ground he can follow underground (height per metre): cliffs stop him. */
const DIG_SLOPE = 1.5;
/** The tunnel stops this far short of what it cannot cross, so that he never comes up on the very edge. */
const DIG_MARGIN = 0.7;
export const SKIP_DISTANCE = 6;
const SKIP_TIME = 0.22;
/** In water or lava, or less than this far above its surface, the skip becomes a leap: this much upward per metre forward. */
const SKIP_SURFACE = 2;
const SKIP_LEAP = 0.6;

export const ERG_RADIUS = 9;
export const ERG_LIFE = 8;
export const ERG_SLOW = 0.25;
export const ERG_DIVE = 2;
const ERG_WINDUP = 0.6;
const ERG_ERUPT_RADIUS = 3.5;

const VEIL_BLIND = 0.5;
/** How far a melee attacker Blinded by the veil still sees, metres: less than arm's reach. */
const VEIL_SIGHT = 2;
/** Damage multiplier of Soft Step for a hit from behind. */
export const BACKSTAB = 1.2;

/** Drops deeper than this are not lunged or skipped over from the ground; he looks this far ahead for one. */
const LEDGE_DROP = 5;
const LEDGE_LOOK = 0.9;

const lerp2 = (r: Range2, t: number): number => r[0] + (r[1] - r[0]) * (t < 0 ? 0 : t > 1 ? 1 : t);

// ---------------------------------------------------------------------------
// Per-fighter scratch
// ---------------------------------------------------------------------------

interface Sift {
  /** Next time a wind-up telegraph (Sandblast cone, Glass Knife line) is refreshed. */
  teleAt: number;
  /** Glass Knife: lunge direction, whether drops are watched for, and whether the stab has been spent. */
  kx: number; ky: number; kz: number;
  kWatch: boolean;
  kDone: boolean;
  /** Underground by one of his own moves; `erg` when it is the dive of Great Erg. */
  under: boolean;
  erg: boolean;
  /** Last underground position that was allowed, and the last spot where there was room to stand. */
  px: number; pz: number;
  lx: number; lz: number;
  trailAt: number;
  /** The skip that stands in for Burrow: in progress, its direction, and whether drops are watched for. */
  skip: boolean;
  sx: number; sz: number;
  sWatch: boolean;
  /** Great Erg: where the sand was poured. */
  ex: number; ey: number; ez: number;
}

const sifts = new WeakMap<Fighter, Sift>();

function siftOf(f: Fighter): Sift {
  let m = sifts.get(f);
  if (!m) {
    m = {
      teleAt: 0, kx: 0, ky: 0, kz: -1, kWatch: false, kDone: true, under: false, erg: false, px: 0, pz: 0, lx: 0, lz: 0,
      trailAt: 0, skip: false, sx: 0, sz: -1, sWatch: false, ex: 0, ey: 0, ez: 0,
    };
    sifts.set(f, m);
  }
  return m;
}

const tA: Vec3 = v3();
const tB: Vec3 = v3();
const tC: Vec3 = v3();
const fluidA: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
const fluidB: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
/** Overlap tests for a body, not a shot. */
const BODY_CAST = { projectile: false } as const;

/** End the sustain that is running, on this tick (the engine ends one when its clock reaches its duration). */
function endSustainNow(f: Fighter, duration: number): void {
  const a = f.action;
  if (a && a.phase === 'sustain') a.t = duration;
}

/** True when `a` stands behind `v`: in the half of the world `v` has its back to. */
function isBehind(a: Fighter, v: Fighter): boolean {
  const dx = a.body.pos.x - v.body.pos.x, dz = a.body.pos.z - v.body.pos.z;
  if (dx * dx + dz * dz < 1e-4) return false;
  const yaw = v.body.yaw;
  return dx * -Math.sin(yaw) + dz * -Math.cos(yaw) < 0;
}

/** The standable ground under a fighter (the ground far below, when he is in the air). */
function groundUnder(sim: ISim, f: Fighter, out: Vec3): Vec3 {
  const pos = f.body.pos;
  out.x = pos.x; out.y = sim.col.groundHeight(pos.x, pos.z, pos.y); out.z = pos.z;
  return out;
}

/** True when the ground just ahead along (dx, dz) falls away too far, or is lava and he is not over lava already. */
function dropAhead(sim: ISim, f: Fighter, dx: number, dz: number): boolean {
  const pos = f.body.pos;
  const x = pos.x + dx * LEDGE_LOOK, z = pos.z + dz * LEDGE_LOOK;
  const ground = sim.col.groundHeight(x, z, pos.y + 0.5);
  if (pos.y - ground > LEDGE_DROP) return true;
  const ahead = sim.world.fluidAt(x, z, fluidA);
  if (!ahead || ahead.kind !== FluidKind.Lava || ahead.level <= ground) return false;
  const here = sim.world.fluidAt(pos.x, pos.z, fluidB);
  return !(here && here.kind === FluidKind.Lava && here.level > sim.world.heightAt(pos.x, pos.z));
}

/** True when he is close enough to solid ground for drops ahead to be worth watching. */
function overGround(sim: ISim, f: Fighter): boolean {
  const pos = f.body.pos;
  return pos.y - sim.col.groundHeight(pos.x, pos.z, pos.y) <= LEDGE_DROP;
}

// ---------------------------------------------------------------------------
// Passive: Soft Step (and the tells of his two wind-ups, which follow his aim)
// ---------------------------------------------------------------------------

/** Set while Glass Knife sends its stab: that blow carries its own bonus from behind. */
let knifeBlow = false;

const softStep: PassiveDef = {
  name: 'Soft Step',
  text: 'His footsteps make no sound, and his hits deal 20% more damage from behind.',
  outgoing: (_sim, f, victim, spec) => {
    if (!knifeBlow && victim !== f && spec.damage > 0 && isBehind(f, victim)) spec.damage *= BACKSTAB;
    return spec;
  },
  landed: (sim, f, res) => {
    if (res.damage <= 0 || res.victim === f.id || (res.flags & HitFlag.FromBehind) === 0 || (res.flags & HitFlag.World) !== 0) return;
    sim.cue('idris.softStep', f, { pos: res.point, dir: res.dir, scale: res.damage, dur: 0.3, target: res.victim });
  },
  tick: (sim, f) => {
    const a = f.action;
    if (!a) return;
    const m = siftOf(f);
    if (sim.time < m.teleAt) return;
    if (a.slot === 'heavy' && a.phase === 'charge') {
      // Sandblast: keep the reach cone on the ground under him while he charges
      m.teleAt = sim.time + 0.25;
      sim.cue('telegraph.cone', f, { pos: groundUnder(sim, f, tA), dir: flatAim(sim, f, tB), scale: BLAST_RANGE, dur: 0.3 });
    } else if (a.slot === 'tech2' && a.phase === 'windup') {
      // Glass Knife: the line of the lunge follows his aim until he goes
      m.teleAt = sim.time + 0.12;
      sim.cue('telegraph.line', f, { pos: groundUnder(sim, f, tA), dir: flatAim(sim, f, tB), scale: KNIFE_DISTANCE + 2, dur: 0.15 });
    }
  },
};

// ---------------------------------------------------------------------------
// Strike: Grit
// ---------------------------------------------------------------------------

defineProjectile({
  arch: 'idris.grit', element: 'earth', speed: GRIT_SPEED, radius: 0.12, life: 0.6, range: GRIT_RANGE,
  hit: hitSpec(9, 'impact', 'earth', { knock: 2 }),
});

defineProjectile({
  arch: 'idris.gritShard', element: 'earth', speed: GRIT_SPEED, radius: 0.18, life: 0.6, range: GRIT_RANGE,
  hit: hitSpec(15, 'impact', 'earth', { knock: 4 }),
});

/** One beat of the chain: a dart from the hand on `side` (the middle when a wall is in that hand's way). */
function flick(arch: string, side: number): (sim: ISim, f: Fighter) => void {
  return (sim, f) => {
    const hand = sim.muzzle(f, side, tA);
    if (sim.lineOfSight(sim.eye(f, tB), hand)) sim.spawnProjectile(f, arch, { origin: hand });
    else sim.spawnProjectile(f, arch);
  };
}

const grit = chain(
  {
    id: 'idris.grit', name: 'Grit', icon: 'dart', breath: 4,
    text: 'Click to flick three darts of sand for 9 each and then a glass shard for 15, out to 18 metres.',
    ai: { role: 'poke', range: [3, 16], lead: GRIT_SPEED },
  },
  step(0.1, 0.2, 'palmL', flick('idris.grit', -1)),
  step(0.1, 0.2, 'palmR', flick('idris.grit', 1)),
  step(0.1, 0.2, 'palmL', flick('idris.grit', -1)),
  step(0.12, 0.18, 'throwR', flick('idris.gritShard', 1)),
);

// ---------------------------------------------------------------------------
// Heavy: Sandblast
// ---------------------------------------------------------------------------

const sandblast = charged(
  {
    id: 'idris.sandblast', name: 'Sandblast', icon: 'cone',
    text: 'Hold and let go to blow a seven-metre cone of sand: 25 to 50 damage, breaks guard, and Blinds for 0.8 to 1.5 seconds.',
    min: 0.4, max: 1.0, recover: 0.4, pose: 'pushBoth', moveMul: 0.7,
    ai: { role: 'burst', range: [0, BLAST_RANGE - 1], hold: 1.0 },
  },
  (sim, f, charge) => {
    sim.cue('idris.sandblast', f, { pos: sim.muzzle(f, 0, tA), dir: sim.aimDir(f, tB), scale: BLAST_RANGE, dur: 0.35 });
    // a gust of sand: it scatters clouds in its way and raises one of its own over sand
    sim.hitCone(f, BLAST_RANGE, BLAST_HALF, hitSpec(lerp2(BLAST_DAMAGE, charge), 'gust', 'earth', {
      knock: lerp2(BLAST_KNOCK, charge), weight: 'heavy', guardBreak: true,
      statuses: [[Status.Blinded, lerp2(BLAST_BLIND, charge), BLAST_SIGHT]],
    }));
  },
);

// ---------------------------------------------------------------------------
// Signature: Sinkhole
// ---------------------------------------------------------------------------

defineZone({
  arch: 'idris.sinkhole', element: 'earth', verb: 'none', radius: SINKHOLE_RADIUS, height: 1.5, life: SINKHOLE_LIFE,
  affects: 'enemies', growFrom: 0.5, growTime: 0.35,
  tickEvery: SINKHOLE_TICK,
  hit: hitSpec(SINKHOLE_DPS * SINKHOLE_TICK, 'none', 'earth', { unblockable: true }),
  // refreshed while they stand in it: it lets go half a second after they get out
  statuses: [[Status.Slowed, 0.5, SINKHOLE_SLOW]],
});

const sinkhole: AbilityDef = {
  id: 'idris.sinkhole', name: 'Sinkhole', slot: 'signature', icon: 'pit', cooldown: 9, moveMul: 0.6,
  text: 'Opens a sinkhole on the ground under the crosshair, up to 15 metres away, for 5 seconds: enemies in it are Slowed by 40% and take 8 damage a second.',
  steps: [step(0.3, 0.3, 'cast', (sim, f) => {
    const p = sim.aimGround(f, SINKHOLE_REACH, tA);
    sim.spawnZone(f, 'idris.sinkhole', p);
    sim.cue('idris.sinkhole', f, { pos: p, scale: SINKHOLE_RADIUS, dur: SINKHOLE_LIFE });
  })],
  ai: { role: 'control', range: [2, SINKHOLE_REACH], lead: 0, ground: true },
};

// ---------------------------------------------------------------------------
// Technique 1: Dust Devil
// ---------------------------------------------------------------------------

defineZone({
  arch: 'idris.dustDevil', element: 'earth', verb: 'none', radius: DEVIL_RADIUS, height: 3.5, life: DEVIL_LIFE,
  affects: 'enemies', obscures: true, blownAway: true, growFrom: 0.4, growTime: 0.4,
  // refreshed while they are inside
  statuses: [[Status.Blinded, 0.4, DEVIL_SIGHT]],
});

const dustDevil: AbilityDef = {
  id: 'idris.dustDevil', name: 'Dust Devil', slot: 'tech1', icon: 'cloud', cooldown: 13, moveMul: 0.6,
  text: 'Raises a dust cloud six metres across for 5 seconds on the ground under the crosshair, up to 10 metres away: nobody can see into or through it, and enemies inside are Blinded.',
  steps: [step(0.3, 0.3, 'raise', (sim, f) => {
    const p = sim.aimGround(f, DEVIL_REACH, tA);
    sim.spawnZone(f, 'idris.dustDevil', p);
    sim.cue('idris.dustDevil', f, { pos: p, scale: DEVIL_RADIUS, dur: DEVIL_LIFE });
  })],
  ai: { role: 'control', range: [0, DEVIL_REACH], lead: 0, ground: true },
};

// ---------------------------------------------------------------------------
// Technique 2: Glass Knife
// ---------------------------------------------------------------------------

const KNIFE_STAB = hitSpec(KNIFE_DAMAGE, 'impact', 'earth', { knock: 4, melee: true });
const KNIFE_TWIST = hitSpec(KNIFE_DAMAGE + KNIFE_BONUS, 'impact', 'earth', { knock: 6, melee: true, weight: 'heavy' });

function knifeTick(sim: ISim, f: Fighter): void {
  const m = siftOf(f);
  if (m.kDone) return;

  // a long drop or lava ahead: he pulls up rather than lunge over it
  if (m.kWatch && dropAhead(sim, f, m.kx, m.kz)) {
    m.kWatch = false;
    tA.x = m.kx; tA.y = m.ky; tA.z = m.kz;
    sim.dash(f, tA, 0.05, 0.05, { keep: 0 });
  }

  // the nearest enemy the blade reaches takes it, and the lunge stops there
  const reach = sim.chest(f, tA);
  const cx = reach.x, cy = reach.y, cz = reach.z;
  reach.x += m.kx * KNIFE_LEAD; reach.y += m.ky * KNIFE_LEAD; reach.z += m.kz * KNIFE_LEAD;
  const near = sim.fightersInSphere(reach, KNIFE_RADIUS);
  let victim: Fighter | null = null;
  let best = Infinity;
  for (let i = 0; i < near.length; i++) {
    const e = near[i];
    if (!sim.isEnemy(f, e)) continue;
    const p = e.body.pos;
    const d = (p.x - cx) * (p.x - cx) + (p.y - cy) * (p.y - cy) + (p.z - cz) * (p.z - cz);
    if (d < best) { best = d; victim = e; }
  }
  if (!victim) return;
  m.kDone = true;
  const twist = sim.hasStatus(victim, Status.Blinded) || sim.hasStatus(victim, Status.Slowed) || isBehind(f, victim);
  const dir = tB;
  dir.x = m.kx; dir.y = m.ky; dir.z = m.kz;
  sim.cue('idris.glassKnifeStab', f, { pos: sim.chest(victim, tC), dir, scale: twist ? 1 : 0, dur: 0.3, target: victim.id });
  knifeBlow = true;
  try {
    sim.hit(f, victim, twist ? KNIFE_TWIST : KNIFE_STAB, { ability: 'idris.glassKnife' });
  } finally {
    knifeBlow = false;
  }
  sim.dash(f, dir, 0.05, 0.05, { keep: 0 });
  endSustainNow(f, KNIFE_WINDOW);
}

const glassKnife: AbilityDef = {
  id: 'idris.glassKnife', name: 'Glass Knife', slot: 'tech2', icon: 'slice', cooldown: 7, moveMul: 0.5,
  text: 'After a half-second tell, lunges four metres along his aim and stabs for 35 damage, or 60 if the target is Blinded, Slowed or struck from behind.',
  start: (_sim, f) => { siftOf(f).teleAt = 0; },
  steps: [step(KNIFE_WINDUP, 0.3, 'jabR', (sim, f) => {
    const m = siftOf(f);
    const body = f.body;
    const d = sim.aimDir(f, tA);
    if (body.grounded && d.y < 0) {
      // from the ground he lunges along it, not into it
      const l = Math.hypot(d.x, d.z);
      if (l > 1e-6) { d.x /= l; d.z /= l; } else { d.x = -Math.sin(body.yaw); d.z = -Math.cos(body.yaw); }
      d.y = 0;
    }
    m.kx = d.x; m.ky = d.y; m.kz = d.z;
    m.kDone = false;
    // drops are only watched for on a level lunge that starts over solid ground
    m.kWatch = Math.abs(d.y) < 0.35 && overGround(sim, f);
    sim.cue('idris.glassKnife', f, { pos: body.pos, dir: d, scale: KNIFE_DISTANCE, dur: KNIFE_TIME });
    sim.dash(f, d, KNIFE_DISTANCE, KNIFE_TIME, { keep: 0.25 });
  })],
  sustain: {
    duration: KNIFE_WINDOW,
    tick: knifeTick,
    end: (_sim, f) => { siftOf(f).kDone = true; },
  },
  ai: { role: 'burst', range: [1.5, KNIFE_DISTANCE + 1.5] },
};

// ---------------------------------------------------------------------------
// Going underground (Burrow and the dive of Great Erg)
// ---------------------------------------------------------------------------

const BURROW_ERUPT = hitSpec(15, 'impact', 'earth', { knock: 4, knockUp: 5 });
const ERG_ERUPT = hitSpec(40, 'impact', 'earth', { knock: 5, knockUp: 9, launch: true, weight: 'ult' });

/** True when the ground at (x, z), of height `h`, can be dug under: not below lava, nor below more than a wade of water. */
function diggable(sim: ISim, x: number, z: number, h: number): boolean {
  const fl = sim.world.fluidAt(x, z, fluidA);
  if (!fl || fl.level <= h) return true;
  if (fl.kind === FluidKind.Lava) return false;
  return fl.level - h <= DIG_WADE;
}

/** True when he can go under from where he is: the ground itself is at (or just below) his feet. */
function canDig(sim: ISim, f: Fighter): boolean {
  const pos = f.body.pos;
  const h = sim.world.heightAt(pos.x, pos.z);
  if (pos.y - h > DIG_REACH) return false;
  // standing on a roof, a pillar or a sheet of ice is not standing on the ground
  if (sim.col.groundHeight(pos.x, pos.z, pos.y) - h > DIG_COVER) return false;
  return diggable(sim, pos.x, pos.z, h);
}

/** True when the ground at (x, z) carries on from ground of height `h` a margin away: no cliff, and it can be dug under. */
function firm(sim: ISim, x: number, z: number, h: number): boolean {
  const h2 = sim.world.heightAt(x, z);
  return Math.abs(h2 - h) <= DIG_SLOPE * DIG_MARGIN + 0.05 && diggable(sim, x, z, h2);
}

/**
 * True when the tunnel may run from (px, pz) to (x, z): no cliff between them, ground that can be dug under,
 * and firm ground a short step further on each axis he is moving along (so he cannot creep up to an edge sideways).
 */
function passable(sim: ISim, px: number, pz: number, x: number, z: number): boolean {
  const dx = x - px, dz = z - pz;
  const h0 = sim.world.heightAt(px, pz), h1 = sim.world.heightAt(x, z);
  if (Math.abs(h1 - h0) > DIG_SLOPE * Math.hypot(dx, dz) + 0.05 || !diggable(sim, x, z, h1)) return false;
  if (dx !== 0 && !firm(sim, x + (dx > 0 ? DIG_MARGIN : -DIG_MARGIN), z, h1)) return false;
  if (dz !== 0 && !firm(sim, x, z + (dz > 0 ? DIG_MARGIN : -DIG_MARGIN), h1)) return false;
  return true;
}

/** True when there is room for him to stand on the ground at (x, z): no wall, building or construct there. */
function standable(sim: ISim, x: number, z: number): boolean {
  const h = sim.world.heightAt(x, z);
  tC.x = x; tC.z = z;
  tC.y = h + 0.7;
  if (sim.col.overlapsSphere(tC, 0.3, BODY_CAST)) return false;
  tC.y = h + 1.35;
  return !sim.col.overlapsSphere(tC, 0.3, BODY_CAST);
}

/** Go under for up to `seconds`. Returns false when the ground would not take him. */
function dive(sim: ISim, f: Fighter, seconds: number, erg: boolean): boolean {
  const m = siftOf(f);
  const pos = f.body.pos;
  tA.x = pos.x; tA.y = sim.world.heightAt(pos.x, pos.z); tA.z = pos.z;
  // (the mode would end by itself a little later: a net under the sustain that normally ends it)
  sim.setMode(f, MoveMode.Burrow, seconds + 0.5);
  if (f.body.mode !== MoveMode.Burrow) return false;
  m.under = true;
  m.erg = erg;
  m.px = pos.x; m.pz = pos.z;
  m.lx = pos.x; m.lz = pos.z;
  m.trailAt = sim.time;
  sim.cue('idris.burrowDive', f, { pos: tA, scale: erg ? 1 : 0, dur: seconds });
  return true;
}

/** One tick underground (or of the skip that stands in for it). `t` is the time since he went, `duration` the longest he may stay. */
function underTick(sim: ISim, f: Fighter, t: number, duration: number): void {
  const m = siftOf(f);
  const body = f.body;
  if (m.skip) {
    if (m.sWatch && dropAhead(sim, f, m.sx, m.sz)) {
      m.sWatch = false;
      tA.x = m.sx; tA.y = 0; tA.z = m.sz;
      sim.dash(f, tA, 0.05, 0.05, { keep: 0 });
    }
    if (t >= SKIP_TIME) endSustainNow(f, duration);
    return;
  }
  if (!m.under || body.mode !== MoveMode.Burrow) {
    // nothing to wait for (he never went under, or something else has already brought him up)
    endSustainNow(f, duration);
    return;
  }

  // one pace underground whether or not he is trying to sprint
  const vel = body.vel;
  const cap = body.stats.walkSpeed * body.stats.speedMul;
  let speed = Math.hypot(vel.x, vel.z);
  if (speed > cap && speed > 1e-6) {
    vel.x *= cap / speed; vel.z *= cap / speed;
    speed = cap;
  }

  // the tunnel stops at cliffs, lava and deep water: slide along them, or stay put
  const pos = body.pos;
  let x = pos.x, z = pos.z;
  if (!passable(sim, m.px, m.pz, x, z)) {
    if (x !== m.px && passable(sim, m.px, m.pz, x, m.pz)) { z = m.pz; vel.z = 0; }
    else if (z !== m.pz && passable(sim, m.px, m.pz, m.px, z)) { x = m.px; vel.x = 0; }
    else { x = m.px; z = m.pz; vel.x = 0; vel.z = 0; }
    speed = Math.hypot(vel.x, vel.z);
    tA.x = x; tA.y = pos.y; tA.z = z;
    sim.teleport(f, tA);
  }
  m.px = x; m.pz = z;
  // remember the last place with room to come up
  if (standable(sim, x, z)) { m.lx = x; m.lz = z; }

  // the ridge of dust that gives him away
  if (sim.time >= m.trailAt) {
    m.trailAt = sim.time + BURROW_TRAIL_EVERY;
    tA.x = x; tA.y = sim.world.heightAt(x, z); tA.z = z;
    if (speed > 0.1) { tB.x = vel.x / speed; tB.y = 0; tB.z = vel.z / speed; } else flatAim(sim, f, tB);
    sim.cue('idris.burrowTrail', f, { pos: tA, dir: tB, scale: speed, dur: 0.6 });
  }

  // jump to come up early
  if (t >= BURROW_MIN && f.intent.move.jump) endSustainNow(f, duration);
}

/** The sustain is over: come up where there is room, and (unless it was cut short) erupt. */
function underEnd(sim: ISim, f: Fighter, interrupted: boolean): void {
  const m = siftOf(f);
  m.skip = false;
  if (!m.under) return;
  m.under = false;
  if (!f.alive) return; // the engine has already taken the body
  const body = f.body;
  if (body.mode === MoveMode.Burrow) sim.setMode(f, MoveMode.Normal);
  if (body.mode === MoveMode.Burrow) return; // held under (frozen solid): the mode's own timer brings him up
  const pos = body.pos;
  if (!standable(sim, pos.x, pos.z)) {
    // under a wall or a pillar: he comes up at the last clear spot of the tunnel instead
    tA.x = m.lx; tA.y = sim.world.heightAt(m.lx, m.lz) + 0.05; tA.z = m.lz;
    sim.teleport(f, tA, true);
  } else {
    // he comes up still moving, unless that would slide him off or into what the tunnel would not cross
    const vel = body.vel;
    const speed = Math.hypot(vel.x, vel.z);
    if (speed > 0.5) {
      const dx = vel.x / speed, dz = vel.z / speed;
      const h = sim.world.heightAt(pos.x, pos.z);
      if (!firm(sim, pos.x + dx * DIG_MARGIN, pos.z + dz * DIG_MARGIN, h) || !firm(sim, pos.x + dx * 2 * DIG_MARGIN, pos.z + dz * 2 * DIG_MARGIN, h)) {
        vel.x = 0; vel.z = 0;
      }
    }
  }
  if (interrupted) return;
  const radius = m.erg ? ERG_ERUPT_RADIUS : ERUPT_RADIUS;
  sim.cue(m.erg ? 'idris.greatErgErupt' : 'idris.burrowErupt', f, { pos, scale: radius, dur: m.erg ? 0.6 : 0.5 });
  tA.x = pos.x; tA.y = pos.y + 0.8; tA.z = pos.z;
  sim.hitSphere(f, tA, radius, m.erg ? ERG_ERUPT : BURROW_ERUPT, { ability: m.erg ? 'idris.greatErg' : 'idris.burrow' });
}

// ---------------------------------------------------------------------------
// Mobility: Burrow
// ---------------------------------------------------------------------------

/**
 * Where there is nothing to dig into (in the air, on a roof, swimming, over lava): a skip the way he is going.
 * Out of water or lava it is a leap, steep enough to clear the bank.
 */
function sandSkip(sim: ISim, f: Fighter): void {
  const m = siftOf(f);
  const body = f.body;
  const mv = f.intent.move;
  const sy = Math.sin(body.yaw), cy = Math.cos(body.yaw);
  let dx = -sy * mv.moveY + cy * mv.moveX, dz = -cy * mv.moveY - sy * mv.moveX;
  const l = Math.hypot(dx, dz);
  if (l > 0.3) { dx /= l; dz /= l; } else { const d = flatAim(sim, f, tA); dx = d.x; dz = d.z; }
  const fl = sim.world.fluidAt(body.pos.x, body.pos.z, fluidA);
  const leap = fl !== null && fl.level > sim.world.heightAt(body.pos.x, body.pos.z) && body.pos.y - fl.level < SKIP_SURFACE;
  m.skip = true;
  m.sx = dx; m.sz = dz;
  m.sWatch = overGround(sim, f);
  tA.x = dx; tA.y = leap ? SKIP_LEAP : 0; tA.z = dz;
  const n = 1 / Math.hypot(1, tA.y);
  tA.x *= n; tA.y *= n; tA.z *= n;
  sim.cue('idris.burrowSkip', f, { pos: body.pos, dir: tA, scale: SKIP_DISTANCE, dur: SKIP_TIME });
  sim.dash(f, tA, SKIP_DISTANCE, SKIP_TIME, { dodge: SKIP_TIME, keep: 0.2 });
}

const burrow: AbilityDef = {
  id: 'idris.burrow', name: 'Burrow', slot: 'mobility', icon: 'burrow', cooldown: 10, moveMul: BURROW_SPEED_MUL,
  text: 'Dives underground for up to 1.8 seconds, tunnelling where he steers at 8 metres a second and out of reach of everything, then erupts for 15 (jump to come up early); where he cannot dig he skips six metres instead.',
  canUse: (sim, f) => !sim.hasStatus(f, Status.Rooted),
  steps: [step(0.12, 0.2, 'slam', (sim, f) => {
    if (!canDig(sim, f) || !dive(sim, f, BURROW_SECONDS, false)) sandSkip(sim, f);
  })],
  sustain: {
    duration: BURROW_SECONDS,
    tick: (sim, f, _dt, t) => { underTick(sim, f, t, BURROW_SECONDS); },
    end: underEnd,
  },
  ai: { role: 'gapclose', range: [6, 16] },
};

// ---------------------------------------------------------------------------
// Ultimate: Great Erg
// ---------------------------------------------------------------------------

defineZone({
  arch: 'idris.greatErg', element: 'earth', verb: 'none', radius: ERG_RADIUS, height: 3, life: ERG_LIFE,
  affects: 'enemies', growFrom: 0.3, growTime: 0.5,
  statuses: [[Status.Slowed, 0.5, ERG_SLOW]],
});

const greatErg: AbilityDef = {
  id: 'idris.greatErg', name: 'Great Erg', slot: 'ultimate', icon: 'storm', cooldown: 0, moveMul: BURROW_SPEED_MUL,
  text: 'Turns the ground 9 metres around him to quicksand for 8 seconds, Slowing enemies on it by 25%, and dives into it for up to 2 seconds to erupt for 40 and Launch whoever is above him.',
  start: (sim, f) => {
    // the sand spreads from where he pours it, wherever he has got to by the time he goes under
    const m = siftOf(f);
    const p = groundUnder(sim, f, tA);
    m.ex = p.x; m.ey = p.y; m.ez = p.z;
    sim.cue('telegraph.circle', f, { pos: p, scale: ERG_RADIUS, dur: ERG_WINDUP });
  },
  steps: [step(ERG_WINDUP, 0.3, 'slam', (sim, f) => {
    const m = siftOf(f);
    const centre = tB;
    centre.x = m.ex; centre.y = m.ey; centre.z = m.ez;
    sim.spawnZone(f, 'idris.greatErg', centre);
    sim.cue('idris.greatErg', f, { pos: centre, scale: ERG_RADIUS, dur: ERG_LIFE });
    if (canDig(sim, f) && dive(sim, f, ERG_DIVE, true)) return;
    // nothing under him to dive into: the geyser goes up at once, where the sand was poured
    centre.x = m.ex; centre.y = m.ey; centre.z = m.ez;
    sim.cue('idris.greatErgErupt', f, { pos: centre, scale: ERG_ERUPT_RADIUS, dur: 0.6 });
    centre.y += 0.8;
    sim.hitSphere(f, centre, ERG_ERUPT_RADIUS, ERG_ERUPT);
  })],
  sustain: {
    duration: ERG_DIVE,
    tick: (sim, f, _dt, t) => { underTick(sim, f, t, ERG_DIVE); },
    end: underEnd,
  },
  ai: { role: 'zone', range: [0, ERG_RADIUS - 1] },
};

// ---------------------------------------------------------------------------
// Guard: Veil
// ---------------------------------------------------------------------------

const VEIL_EYEFUL = hitSpec(0, 'none', 'earth', { unblockable: true, statuses: [[Status.Blinded, VEIL_BLIND, VEIL_SIGHT]] });

const veil: GuardDef = {
  name: 'Veil', icon: 'veil', reduction: 0.5, moveMul: 0.8,
  text: 'Hold to raise a veil of sand: it halves frontal damage, projectiles included, and a melee attacker who strikes it is Blinded for half a second.',
  onBlock: (sim, f, attacker, spec) => {
    if (!attacker || attacker === f || !attacker.alive || spec.melee !== true) return;
    tA.x = attacker.body.pos.x - f.body.pos.x; tA.y = 0; tA.z = attacker.body.pos.z - f.body.pos.z;
    const l = Math.hypot(tA.x, tA.z);
    if (l > 1e-6) { tA.x /= l; tA.z /= l; } else flatAim(sim, f, tA);
    sim.cue('idris.veil', f, { pos: sim.chest(f, tB), dir: tA, scale: VEIL_BLIND, dur: VEIL_BLIND, target: attacker.id });
    sim.hit(f, attacker, VEIL_EYEFUL, { ability: 'idris.veil' });
  },
};

// ---------------------------------------------------------------------------
// The fighter
// ---------------------------------------------------------------------------

export const IDRIS = defineFighter({
  id: 'idris',
  name: 'Idris Sabbagh',
  title: 'the Sifter',
  school: 'Stonecaller · sand',
  faction: 'Ashen Court',
  role: 'Ambusher',
  difficulty: 3,
  quote: "Everything's buried treasure. Even you.",
  bio: 'Tomb-broker to the Ashen Court, twenty-nine, with a grin that has sold the same grave three times. Idris never meets a fight head on: he blinds it, goes under it, and comes up behind whatever it was looking at.',
  element: 'earth',
  colors: [0xd9b26f, 0x7b3f2a, 0x2f6f6b],
  maxHp: 175,
  scale: 0.96,
  move: { walkSpeed: 6, sprintSpeed: 8.3 },
  abilities: {
    strike: grit,
    heavy: sandblast,
    signature: sinkhole,
    tech1: dustDevil,
    tech2: glassKnife,
    mobility: burrow,
    ultimate: greatErg,
  },
  guard: veil,
  passive: softStep,
});
