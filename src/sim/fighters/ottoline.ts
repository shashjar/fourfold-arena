// Ottoline "Nan" Brask, "the Keystone": Stonecaller master mason, Concord anchor and grappler.
//
// PRESENTATION NOTES
// ==================
// Nan is barrel-wide and unhurried: headscarf, mason's apron in burnt orange (0xB5651D), stone gauntlets and
// everything she Calls in slate grey (0x7A7F85), mortar, dust and chalk lines in cream (0xF0E2C0). Her stone is
// dressed stone, not raw rock: squared blocks, visible courses, mortar seams. Every cast is the same two-beat:
// the leg comes up through the wind-up (pose `stomp`) and the heel comes down at the release with a dull
// "dhoom", a ring of cream dust and a hairline crack running toward whatever she called (`ottoline.stomp`).
// Nothing she does is quick; all of it is heavy.
//
// Moves
// - Brick Fists (strike, `ottoline.brickFists`): a straight left then a wide right hook in the stone
//   gauntlets. Each lands with a brick-on-brick "clack" and a puff of grit; the hook is the louder, lower one.
// - Lintel (heavy, `ottoline.lintel`): while held the leg is up and a chalk rectangle sketches itself round
//   her raised hand, brighter with charge. On the stomp a door-lintel slab appears eight metres above the
//   marked spot and falls for 0.55 s over a darkening square shadow (zone `ottoline.lintel`, drawn as shadow
//   plus falling slab). It lands flat with a floor-shaking slam and breaks into blocks that fade
//   (`ottoline.lintelLand`); at full charge the blocks stay a second as a collar pinning the feet.
// - Hod Toss (signature, `ottoline.hodToss`): stomp, and a head-sized boulder pops out of the ground to her
//   right hand (`ottoline.hodLift`); she lobs it underarm like a brick up to a scaffold. It tumbles slowly in
//   a visible arc, trailing crumbs, and bursts into rubble with a "tock-crumble".
// - Buttress (tech1, `ottoline.buttress`): a cream chalk circle on the ground during the wind-up, then a
//   square-cut pillar of coursed stone punches up four metres in 0.4 s, grinding, throwing whoever stood
//   there (or carrying her up when she marked her own feet). It stands 8 s and crumbles from the top.
// - Mortar Grip (tech2, `ottoline.mortarGrip`): a chalk line along the ground, then a low bow-wave of wet
//   grey mortar races out along it (the projectile). Where it catches someone, mortar hands close round the
//   ankles and haul them toward her along a smeared trail (`ottoline.mortarGripCatch`), setting hard for
//   the length of the Root.
// - Shoulder Through (mobility, `ottoline.shoulderThrough`): head down, right shoulder first, apron flying,
//   a straight eight-metre charge with heavy footfalls and a rising grunt. Bodies are barged aside with a
//   meaty thud; a construct in the way explodes into blocks and dust (`ottoline.shoulderSmash`) and she
//   keeps going through the gap.
// - Garden Wall (guard): she hauls a chest-high, four-metre run of dry-stone wall out of the ground in front
//   of her and walks it forward. Hits knock single stones out of it; it sinks back when she lets go.
// - Keystone Ring (ultimate, `ottoline.keystoneRing`): the long wind-up draws a ten-metre chalk circle
//   round her. The stomp sends a visible ripple inward across the floor (the quake) and a ring of eighteen
//   pillars grinds up, their tops joined by a faint cream arc with a keystone over her head. The floor
//   inside glows faintly cream while it stands (zone `ottoline.keystoneGround`); she glows the same while
//   she is on it. After 7 s the pillars sink back all at once.
// - Bedrock (passive): hits that would move her raise a flat ring of dust at her feet instead and she only
//   leans into them.
//
// Projectile archetypes
// - `ottoline.hodToss`: tumbling boulder, 0.45 m radius, 28 m/s on a steep arc; bursts in a 2.3 m rubble puff.
// - `ottoline.mortarGrip`: ground wave of mortar, 0.7 m radius, 16 m/s, 10 m. Its `charge` rises with the
//   distance travelled on the owner's client only (it sets how far the catch drags): ignore it for looks.
// Zone archetypes
// - `ottoline.lintel`: the falling slab and its shadow; radius 2.4 m, lasts exactly the 0.55 s fall. `charge`
//   0–1 = how long it was held (a thicker slab; 1 = the pinning collar). Does nothing until it lands.
// - `ottoline.keystoneGround`: the floor of the ring (radius a little inside the pillars), 7 s.
// Construct archetypes
// - `ottoline.buttress`: square pillar, 2.2 m across, 4 m tall, rises in 0.4 s, 8 s.
// - `ottoline.keystoneRing`: ring of 18 pillars, 10 m across (scale 0.9–1.1), 4 m tall, rises in 0.5 s, 7 s.
// Cues (`pos`, `dir`, `scale`, `dur`, `target`)
// - `ottoline.stomp`: the heel comes down (every cast, at its release). pos = her feet; dir = the way the
//   crack runs (her aim along the ground); scale = strength 0–1 (0.4 Hod Toss … 1 Keystone Ring); dur 0.3.
// - `telegraph.circle` (Lintel, at the release): pos = the marked ground point; scale = 2.4 (radius);
//   dur = 0.7 (seconds until the slab lands).
// - `ottoline.lintelLand`: the slab landed. pos = the ground point; scale = radius (2.4); dur = 0.5, or the
//   Root seconds (1) when it was fully charged; dir unused.
// - `ottoline.hodLift`: the boulder pops up to her hand. pos = her right hand; scale = boulder radius;
//   dur = seconds until it is thrown.
// - `telegraph.circle` (Buttress, at the start of the wind-up): pos = the marked ground point; scale = 1.1
//   (pillar radius); dur = seconds until it erupts.
// - `ottoline.buttress`: the eruption. pos = base centre of the pillar; scale = 1 when a pillar rose, 0 when
//   the ground only bucked (no room for a pillar); dur = rise time (0.4).
// - `telegraph.line` (Mortar Grip, at the start of the wind-up): pos = her feet; dir = the wave's direction;
//   scale = 10 (length); dur = seconds until the wave leaves.
// - `ottoline.mortarGripCatch`: the wave caught someone. pos = the victim's feet; dir = unit direction of
//   the drag (back along the wave); scale = Root seconds (1.5); dur = same; target = the victim.
// - `ottoline.shoulderThrough`: the charge starts. pos = her feet; dir = charge direction; scale = 8
//   (metres); dur = 0.42 (seconds it lasts).
// - `ottoline.shoulderSmash`: a construct was smashed. pos = its base; scale = its height; dur 0.4.
// - `telegraph.circle` (Keystone Ring, at the start of the wind-up): pos = her feet; scale = 5 (ring
//   radius); dur = seconds until it rises.
// - `ottoline.keystoneRing`: the ring rose. pos = ring centre; scale = ring radius; dur = 7.
// - `ottoline.keystoneFail`: there was no room for the ring (the meter is handed back). pos = her feet;
//   scale = 5; dur 0.4.

import { v3, type Vec3 } from '../../core/math';
import { FluidKind, Surface, type FluidSample } from '../../world/api';
import { chain, charged, flatAim, hitSpec, step, strikeTarget } from '../kit';
import { defineConstruct, defineFighter, defineProjectile, defineZone } from '../registry';
import {
  Status,
  type AbilityDef, type Construct, type Fighter, type GuardDef, type HitSpec, type ISim, type PassiveDef, type Range2,
} from '../types';

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

const FIST_REACH = 3.3;
const FIST_ARC = 0.6;
/** Bedrock: the share of every hit that gets through to her. */
const BEDROCK_TOUGH = 0.85;

/** Lintel: how far away the slab can be dropped, its radius and the seconds it takes to fall. */
export const LINTEL_REACH = 12;
export const LINTEL_RADIUS = 2.4;
export const LINTEL_FALL = 0.55;
const LINTEL_DAMAGE: Range2 = [35, 70];
const LINTEL_KNOCK: Range2 = [8, 11];
const LINTEL_ROOT = 1;
/** Held this far it counts as fully charged (pins instead of shoving). */
const FULL_CHARGE = 0.999;

const HOD_SPEED = 28;
const HOD_GRAVITY = 22;
const HOD_RADIUS = 0.45;
/** The lob is solved to come down on the crosshair out to this far. */
export const HOD_REACH = 18;

export const BUTTRESS_REACH = 10;
/** Pillar radius: who stands within it is thrown. */
const BUTTRESS_RADIUS = 1.1;
export const BUTTRESS_HEIGHT = 4;
const BUTTRESS_RISE = 0.4;
const BUTTRESS_WINDUP = 0.32;
/** Marked this close to her own feet, the pillar comes up under her. */
const BUTTRESS_SELF = 1.5;
/** The pillar settles under an enemy standing this close to the mark. */
const BUTTRESS_SNAP = 1.5;
/** Enemies whose feet are higher than this above the base are over it, not on it. */
const BUTTRESS_HOP = 1.2;

/** How far the wave reaches from her feet. */
export const MORTAR_RANGE = 10;
/** Distance the wave itself runs: it starts a step ahead of her and has some width. */
const MORTAR_RUN = MORTAR_RANGE - 1.6;
const MORTAR_SPEED = 16;
const MORTAR_WINDUP = 0.34;
const MORTAR_ROOT = 1.5;
/** Pull speed by distance travelled: a nudge up close, the full four-metre drag from six metres out. */
const MORTAR_PULL: Range2 = [-4, -15];
const MORTAR_PULL_FROM = 2.2;
const MORTAR_PULL_SPAN = 3.4;

export const SHOULDER_DISTANCE = 8;
export const SHOULDER_TIME = 0.42;
const SHOULDER_SPEED = SHOULDER_DISTANCE / SHOULDER_TIME;
/** Fraction of the charge's speed she keeps when it ends. */
const SHOULDER_KEEP = 0.2;
/** The barge reaches this far ahead of her chest, in a sphere of this radius. */
const SHOULDER_LEAD = 0.8;
const SHOULDER_RADIUS = 1.2;
/** Far more than any construct has: it goes down in one. */
const SHOULDER_SMASH = 5000;
/** She will not charge over a drop deeper than this, and looks this far ahead for one. */
const LEDGE_DROP = 5;
const LEDGE_LOOK = 0.9;

export const RING_RADIUS = 5;
export const RING_LIFE = 7;
const RING_WINDUP = 0.7;
const RING_FORTIFY = 0.3;
/** Placements tried when a fighter stands where a pillar would rise. */
const RING_SCALES: readonly number[] = [1, 0.9, 1.1];
const RING_YAWS: readonly number[] = [0, Math.PI / 12, Math.PI / 6, Math.PI / 4];

const lerp2 = (r: Range2, t: number): number => r[0] + (r[1] - r[0]) * (t < 0 ? 0 : t > 1 ? 1 : t);

// ---------------------------------------------------------------------------
// Per-fighter scratch: what a wind-up marked, and the charge in progress
// ---------------------------------------------------------------------------

interface Marks {
  /** Buttress: the marked ground point. */
  bx: number; by: number; bz: number;
  /** Mortar Grip: the marked direction. */
  gx: number; gz: number;
  /** Shoulder Through: direction, whether drops are watched for, and whether it has been braked. */
  dx: number; dz: number;
  watchDrop: boolean;
  braked: boolean;
  /** Fighter ids already barged by this charge. */
  struck: number[];
  /** Construct ids smashed by this charge and not yet seen to fall. */
  breaking: number[];
}

const marks = new WeakMap<Fighter, Marks>();

function marksOf(f: Fighter): Marks {
  let m = marks.get(f);
  if (!m) {
    m = { bx: 0, by: 0, bz: 0, gx: 0, gz: -1, dx: 0, dz: -1, watchDrop: false, braked: false, struck: [], breaking: [] };
    marks.set(f, m);
  }
  return m;
}

const tA: Vec3 = v3();
const tB: Vec3 = v3();
const tC: Vec3 = v3();
const tD: Vec3 = v3();
const fluidA: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
const fluidB: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
/** Targets gathered before hitting them (a hit may reuse the arrays the queries hand out). Emptied after use. */
const fighterS: Fighter[] = [];
const constructS: Construct[] = [];

/** The heel comes down: every cast of hers starts here. */
function stomp(sim: ISim, f: Fighter, strength: number): void {
  sim.cue('ottoline.stomp', f, { pos: f.body.pos, dir: flatAim(sim, f, tD), scale: strength, dur: 0.3 });
}

/** End the sustain that is running, on this tick (the engine ends one when its clock reaches its duration). */
function endSustainNow(f: Fighter, duration: number): void {
  const a = f.action;
  if (a && a.phase === 'sustain') a.t = duration;
}

// ---------------------------------------------------------------------------
// Strike: Brick Fists
// ---------------------------------------------------------------------------

const FIST_JAB = hitSpec(18, 'impact', 'earth', { knock: 3, melee: true });
const FIST_HOOK = hitSpec(24, 'impact', 'earth', { knock: 4, melee: true });

const brickFists = chain(
  {
    id: 'ottoline.brickFists', name: 'Brick Fists', icon: 'fist',
    text: 'Click for a jab and then a harder hook in stone gauntlets, reaching three metres.',
    ai: { role: 'poke', range: [0, 3.1] },
  },
  step(0.18, 0.32, 'jabL', (sim, f) => { strikeTarget(sim, f, FIST_REACH, FIST_ARC, FIST_JAB); }),
  step(0.2, 0.3, 'hook', (sim, f) => { strikeTarget(sim, f, FIST_REACH, FIST_ARC, FIST_HOOK); }),
);

// ---------------------------------------------------------------------------
// Heavy: Lintel
// ---------------------------------------------------------------------------

/** The hit of a slab held for `charge`: a shove outward, or at full charge a Root with no shove. */
function lintelHit(charge: number): HitSpec {
  const damage = lerp2(LINTEL_DAMAGE, charge);
  if (charge >= FULL_CHARGE) {
    return hitSpec(damage, 'impact', 'earth', { weight: 'heavy', guardBreak: true, constructMul: 2, statuses: [[Status.Rooted, LINTEL_ROOT]] });
  }
  return hitSpec(damage, 'impact', 'earth', { weight: 'heavy', guardBreak: true, constructMul: 2, knock: lerp2(LINTEL_KNOCK, charge) });
}

defineZone({
  arch: 'ottoline.lintel', element: 'earth', verb: 'none', radius: LINTEL_RADIUS, height: 8, life: LINTEL_FALL,
  // the zone is only the falling slab: it lands when the zone runs out
  onExpire: (sim, z) => {
    const owner = sim.fighters.get(z.owner);
    if (!owner) return;
    const full = z.charge >= FULL_CHARGE;
    tA.x = z.pos.x; tA.y = z.pos.y + 1; tA.z = z.pos.z;
    sim.hitSphere(owner, tA, LINTEL_RADIUS, lintelHit(z.charge), { ability: 'ottoline.lintel', entity: z.id });
    sim.cue('ottoline.lintelLand', owner, { pos: z.pos, scale: LINTEL_RADIUS, dur: full ? LINTEL_ROOT : 0.5 });
  },
});

const lintel = charged(
  {
    id: 'ottoline.lintel', name: 'Lintel', icon: 'slab',
    text: 'Hold to mark a spot within 12 metres and let go to drop a stone slab on it after a short shadow: 35 to 70 damage, and fully charged it Roots for a second.',
    min: 0.6, max: 1.5, recover: 0.45, pose: 'stomp', moveMul: 0.35,
    ai: { role: 'burst', range: [2, LINTEL_REACH], lead: 0, ground: true, hold: 1.5 },
  },
  (sim, f, charge) => {
    stomp(sim, f, 0.5 + 0.5 * charge);
    const p = sim.aimGround(f, LINTEL_REACH, tA);
    sim.cue('telegraph.circle', f, { pos: p, scale: LINTEL_RADIUS, dur: LINTEL_FALL });
    sim.spawnZone(f, 'ottoline.lintel', p, { charge });
  },
);

// ---------------------------------------------------------------------------
// Signature: Hod Toss
// ---------------------------------------------------------------------------

defineProjectile({
  arch: 'ottoline.hodToss', element: 'earth', speed: HOD_SPEED, gravity: HOD_GRAVITY, radius: HOD_RADIUS, life: 3,
  // the shove is along its flight, which comes in flat up close and steep from afar: no lift, so both carry about 3 m
  hit: hitSpec(34, 'impact', 'earth', { knock: 12, weight: 'heavy', constructMul: 1.5 }),
  explode: { radius: 2.3, falloff: 0.5 },
});

/**
 * Unit launch direction that brings a lob from `from` down on `to` (the flatter of the two arcs).
 * Out of reach it throws at 45°; too close to matter it throws along `aim`.
 */
function lobDir(from: Vec3, to: Vec3, speed: number, gravity: number, aim: Vec3, out: Vec3): Vec3 {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const d = Math.hypot(dx, dz);
  if (d < 1.5) { out.x = aim.x; out.y = aim.y; out.z = aim.z; return out; }
  const s2 = speed * speed;
  const disc = s2 * s2 - gravity * (gravity * d * d + 2 * dy * s2);
  const tan = disc < 0 ? 1 : (s2 - Math.sqrt(disc)) / (gravity * d);
  const cos = 1 / Math.sqrt(1 + tan * tan);
  out.x = (dx / d) * cos; out.y = tan * cos; out.z = (dz / d) * cos;
  return out;
}

const hodToss: AbilityDef = {
  id: 'ottoline.hodToss', name: 'Hod Toss', slot: 'signature', icon: 'boulder', cooldown: 3, moveMul: 0.5,
  text: 'Stomps a boulder out of the ground and lobs it onto the crosshair, up to 18 metres away, for 34 damage and a three-metre knockback.',
  steps: [
    step(0.28, 0.04, 'stomp', (sim, f) => {
      stomp(sim, f, 0.4);
      sim.cue('ottoline.hodLift', f, { pos: sim.muzzle(f, 1, tA), scale: HOD_RADIUS, dur: 0.2 });
    }),
    step(0.16, 0.34, 'lob', (sim, f) => {
      const eye = sim.eye(f, tB);
      const origin = sim.muzzle(f, 1, tA);
      // hugging a wall: never start on its far side
      if (!sim.lineOfSight(eye, origin)) { origin.x = eye.x; origin.y = eye.y - 0.25; origin.z = eye.z; }
      const target = sim.aimPoint(f, HOD_REACH, tC);
      // aimed at the ground, the boulder's underside (not its centre) comes down on the crosshair
      if (target.y - sim.col.groundHeight(target.x, target.z, target.y + 0.3) < 0.3) target.y += HOD_RADIUS + 0.1;
      const dir = lobDir(origin, target, HOD_SPEED, HOD_GRAVITY, sim.aimDir(f, tD), tB);
      sim.spawnProjectile(f, 'ottoline.hodToss', { origin, dir });
    }),
  ],
  ai: { role: 'poke', range: [4, HOD_REACH], lead: HOD_SPEED },
};

// ---------------------------------------------------------------------------
// Technique 1: Buttress
// ---------------------------------------------------------------------------

const BUTTRESS_HIT = hitSpec(25, 'impact', 'earth', { knock: 5, knockUp: 10, launch: true });

defineConstruct({
  arch: 'ottoline.buttress', element: 'earth', shape: 'pillar', size: [BUTTRESS_RADIUS * 2, BUTTRESS_HEIGHT, BUTTRESS_RADIUS * 2],
  hp: 140, life: 8, riseTime: BUTTRESS_RISE, surface: Surface.Stone,
});

function raiseButtress(sim: ISim, f: Fighter): void {
  const m = marksOf(f);
  const pos = f.body.pos;
  stomp(sim, f, 0.6);
  let x = m.bx, y = m.by, z = m.bz;
  if (Math.hypot(x - pos.x, z - pos.z) <= BUTTRESS_SELF) {
    // marked at her own feet: it comes up under her
    x = pos.x; y = pos.y; z = pos.z;
  } else {
    // it settles under the enemy standing nearest the mark
    tA.x = x; tA.y = y + 0.9; tA.z = z;
    const near = sim.fightersInSphere(tA, BUTTRESS_SNAP + 0.5);
    let best = BUTTRESS_SNAP;
    let bx = x, bz = z;
    for (let i = 0; i < near.length; i++) {
      const e = near[i];
      if (!sim.isEnemy(f, e) || e.body.pos.y - y > BUTTRESS_HOP) continue;
      const d = Math.hypot(e.body.pos.x - m.bx, e.body.pos.z - m.bz);
      if (d < best) { best = d; bx = e.body.pos.x; bz = e.body.pos.z; }
    }
    x = bx; z = bz;
  }
  tA.x = x; tA.y = y; tA.z = z;
  let c = sim.spawnConstruct(f, 'ottoline.buttress', tA);
  if (!c && (x !== m.bx || z !== m.bz)) {
    // no room under that enemy (someone straddles the edge): try the mark itself
    tA.x = m.bx; tA.y = m.by; tA.z = m.bz;
    c = sim.spawnConstruct(f, 'ottoline.buttress', tA);
    if (c) { x = m.bx; z = m.bz; }
  }
  // where it rose (constructs settle on a one-metre grid), or the mark when there was no room for one
  if (c) { x = c.pos.x; y = c.pos.y; z = c.pos.z; }
  tA.x = x; tA.y = y; tA.z = z;
  sim.cue('ottoline.buttress', f, { pos: tA, scale: c ? 1 : 0, dur: BUTTRESS_RISE });
  // whoever stands on it is thrown; with no pillar the ground still bucks under them
  tA.y = y + 0.9;
  const on = sim.fightersInSphere(tA, BUTTRESS_RADIUS);
  let n = 0;
  for (let i = 0; i < on.length; i++) {
    const e = on[i];
    if (sim.isEnemy(f, e) && e.body.pos.y - y <= BUTTRESS_HOP) fighterS[n++] = e;
  }
  for (let i = 0; i < n; i++) sim.hit(f, fighterS[i], BUTTRESS_HIT);
  fighterS.length = 0;
}

const buttress: AbilityDef = {
  id: 'ottoline.buttress', name: 'Buttress', slot: 'tech1', icon: 'pillar', cooldown: 8, needsGround: true, moveMul: 0,
  text: 'Raises a four-metre pillar for 8 seconds on a marked spot within 10 metres: enemies standing there take 25 and are Launched, and marked at her own feet it lifts her instead.',
  start: (sim, f) => {
    const m = marksOf(f);
    const p = sim.aimGround(f, BUTTRESS_REACH, tA);
    m.bx = p.x; m.by = p.y; m.bz = p.z;
    sim.cue('telegraph.circle', f, { pos: p, scale: BUTTRESS_RADIUS, dur: BUTTRESS_WINDUP });
  },
  steps: [step(BUTTRESS_WINDUP, 0.35, 'stomp', raiseButtress)],
  ai: { role: 'control', range: [1.5, BUTTRESS_REACH], lead: 0, ground: true },
};

// ---------------------------------------------------------------------------
// Technique 2: Mortar Grip
// ---------------------------------------------------------------------------

defineProjectile({
  arch: 'ottoline.mortarGrip', element: 'earth', speed: MORTAR_SPEED, radius: 0.7, life: 1.5, range: MORTAR_RUN,
  hugGround: true, pierce: 2, turnable: false,
  hit: hitSpec(20, 'impact', 'earth', { knock: MORTAR_PULL[1], unblockable: true, statuses: [[Status.Rooted, MORTAR_ROOT]] }),
  // the drag grows with the distance run, so that a catch up close is not hauled through her
  knock: MORTAR_PULL,
  onTick: (_sim, p) => {
    const k = (p.travelled - MORTAR_PULL_FROM) / MORTAR_PULL_SPAN;
    p.charge = k < 0 ? 0 : k > 1 ? 1 : k;
  },
  onHitFighter: (sim, p, victim) => {
    const owner = sim.fighters.get(p.owner);
    if (!owner) return;
    const l = Math.hypot(p.vel.x, p.vel.z);
    tA.x = l > 1e-6 ? -p.vel.x / l : 0; tA.y = 0; tA.z = l > 1e-6 ? -p.vel.z / l : 1;
    sim.cue('ottoline.mortarGripCatch', owner, { pos: victim.body.pos, dir: tA, scale: MORTAR_ROOT, dur: MORTAR_ROOT, target: victim.id });
  },
});

const mortarGrip: AbilityDef = {
  id: 'ottoline.mortarGrip', name: 'Mortar Grip', slot: 'tech2', icon: 'pull', cooldown: 8, moveMul: 0,
  text: 'Sends a wave of mortar 10 metres along the ground that cannot be guarded: it deals 20, Roots for 1.5 seconds and drags its catch up to four metres toward her.',
  start: (sim, f) => {
    const m = marksOf(f);
    const d = flatAim(sim, f, tA);
    m.gx = d.x; m.gz = d.z;
    sim.cue('telegraph.line', f, { pos: f.body.pos, dir: d, scale: MORTAR_RANGE, dur: MORTAR_WINDUP });
  },
  steps: [step(MORTAR_WINDUP, 0.4, 'stomp', (sim, f) => {
    const m = marksOf(f);
    const pos = f.body.pos;
    stomp(sim, f, 0.6);
    const dir = tA;
    dir.x = m.gx; dir.y = 0; dir.z = m.gz;
    // it leaves the ground just ahead of her feet (the ground below them when she is in the air)
    const origin = tB;
    origin.x = pos.x + dir.x * 0.6; origin.y = pos.y + 0.5; origin.z = pos.z + dir.z * 0.6;
    if (!sim.lineOfSight(sim.chest(f, tC), origin)) { origin.x = pos.x; origin.z = pos.z; }
    sim.spawnProjectile(f, 'ottoline.mortarGrip', { origin, dir });
  })],
  ai: { role: 'control', range: [3, MORTAR_RANGE], lead: MORTAR_SPEED, ground: true },
};

// ---------------------------------------------------------------------------
// Mobility: Shoulder Through
// ---------------------------------------------------------------------------

const SHOULDER_HIT = hitSpec(30, 'impact', 'earth', { knock: 10, weight: 'heavy', melee: true });

/** True when the ground just ahead of the charge falls away too far, or is lava she is not already standing in. */
function dropAhead(sim: ISim, f: Fighter, m: Marks): boolean {
  const pos = f.body.pos;
  const x = pos.x + m.dx * LEDGE_LOOK, z = pos.z + m.dz * LEDGE_LOOK;
  const ground = sim.col.groundHeight(x, z, pos.y + 0.5);
  if (pos.y - ground > LEDGE_DROP) return true;
  const ahead = sim.world.fluidAt(x, z, fluidA);
  if (!ahead || ahead.kind !== FluidKind.Lava || ahead.level <= ground) return false;
  const here = sim.world.fluidAt(pos.x, pos.z, fluidB);
  return !(here && here.kind === FluidKind.Lava && here.level > pos.y);
}

function shoulderTick(sim: ISim, f: Fighter, _dt: number, t: number): void {
  const m = marksOf(f);
  if (m.braked) return;
  const dir = tA;
  dir.x = m.dx; dir.y = 0; dir.z = m.dz;

  // a long drop or lava ahead: she digs her heels in rather than go over
  if (m.watchDrop && dropAhead(sim, f, m)) {
    m.braked = true;
    sim.dash(f, dir, 0.05, 0.05, { keep: 0 });
    endSustainNow(f, SHOULDER_TIME);
    return;
  }

  const reach = sim.chest(f, tB);
  reach.x += m.dx * SHOULDER_LEAD; reach.z += m.dz * SHOULDER_LEAD;

  // bodies in the way are barged along the charge, once each
  const near = sim.fightersInSphere(reach, SHOULDER_RADIUS);
  let n = 0;
  for (let i = 0; i < near.length; i++) {
    const e = near[i];
    if (sim.isEnemy(f, e) && m.struck.indexOf(e.id) < 0) fighterS[n++] = e;
  }
  for (let i = 0; i < n; i++) {
    m.struck.push(fighterS[i].id);
    sim.hit(f, fighterS[i], SHOULDER_HIT, { dir, ability: 'ottoline.shoulderThrough' });
  }
  fighterS.length = 0;

  // masonry in the way (anyone's but her side's) is smashed
  const walls = sim.constructsInSphere(reach, SHOULDER_RADIUS);
  n = 0;
  for (let i = 0; i < walls.length; i++) {
    const c = walls[i];
    if (c.owner === f.id || m.breaking.indexOf(c.id) >= 0) continue;
    const owner = sim.fighters.get(c.owner);
    if (owner && !sim.isEnemy(f, owner)) continue;
    constructS[n++] = c;
  }
  for (let i = 0; i < n; i++) {
    const c = constructS[i];
    m.breaking.push(c.id);
    sim.cue('ottoline.shoulderSmash', f, { pos: c.pos, scale: c.def.size[1] * c.scale, dur: 0.4 });
    sim.damageConstruct(f, c, SHOULDER_SMASH, 'impact', reach);
  }
  constructS.length = 0;

  // once it has fallen she carries on through the gap for what is left of the charge
  let fell = false;
  for (let i = m.breaking.length - 1; i >= 0; i--) {
    const e = sim.entities.get(m.breaking[i]);
    if (e && e.alive) continue;
    m.breaking.splice(i, 1);
    fell = true;
  }
  const left = SHOULDER_TIME - t;
  if (fell && left > 0.04) sim.dash(f, dir, SHOULDER_SPEED * left, left, { keep: SHOULDER_KEEP });
}

const shoulderThrough: AbilityDef = {
  id: 'ottoline.shoulderThrough', name: 'Shoulder Through', slot: 'mobility', icon: 'dash', cooldown: 8,
  text: 'Charges eight metres the way she looks, barging enemies aside for 30 and smashing any construct in the way; she stops short of long drops.',
  canUse: (sim, f) => !sim.hasStatus(f, Status.Rooted),
  steps: [step(0.15, 0.25, 'dash', (sim, f) => {
    const m = marksOf(f);
    const pos = f.body.pos;
    const d = flatAim(sim, f, tA);
    m.dx = d.x; m.dz = d.z;
    m.braked = false;
    m.struck.length = 0;
    m.breaking.length = 0;
    // drops are only watched for when she is not already over one
    m.watchDrop = pos.y - sim.col.groundHeight(pos.x, pos.z, pos.y) <= LEDGE_DROP;
    sim.cue('ottoline.shoulderThrough', f, { pos, dir: d, scale: SHOULDER_DISTANCE, dur: SHOULDER_TIME });
    sim.dash(f, d, SHOULDER_DISTANCE, SHOULDER_TIME, { keep: SHOULDER_KEEP });
  })],
  sustain: {
    duration: SHOULDER_TIME,
    tick: shoulderTick,
    end: (_sim, f) => {
      const m = marksOf(f);
      m.struck.length = 0;
      m.breaking.length = 0;
    },
  },
  ai: { role: 'gapclose', range: [3.5, SHOULDER_DISTANCE + 0.5] },
};

// ---------------------------------------------------------------------------
// Ultimate: Keystone Ring
// ---------------------------------------------------------------------------

/** The quake as the ring rises: `knock` is negative, so it drags toward the centre of the blast. */
const RING_QUAKE = hitSpec(25, 'impact', 'earth', { knock: -7, weight: 'ult' });

defineConstruct({
  arch: 'ottoline.keystoneRing', element: 'earth', shape: 'ring', size: [RING_RADIUS * 2, 4, RING_RADIUS * 2], count: 18,
  hp: 400, life: RING_LIFE, riseTime: 0.5, surface: Surface.Stone,
  riseHit: hitSpec(20, 'impact', 'earth', { knockUp: 8, launch: true, weight: 'ult' }),
  // broken early: the floor inside goes with it
  onDestroy: (sim, c) => {
    const owner = sim.fighters.get(c.owner);
    if (!owner) return;
    const z = sim.entities.get(owner.vars.ringZone ?? 0);
    if (z && z.alive && z.kind === 'zone' && z.arch === 'ottoline.keystoneGround') sim.removeEntity(z, 'cancel');
  },
});

defineZone({
  arch: 'ottoline.keystoneGround', element: 'earth', verb: 'none', radius: RING_RADIUS - 0.5, height: 8, life: RING_LIFE,
  affects: 'allies',
  // her own ground: only she is harder to hurt on it
  onInside: (sim, z, f) => {
    if (f.id === z.owner) sim.addStatus(f, f, Status.Fortified, 0.25, RING_FORTIFY);
  },
});

function raiseRing(sim: ISim, f: Fighter): void {
  const pos = f.body.pos;
  stomp(sim, f, 1);
  let ring: Construct | null = null;
  let scale = 1;
  for (let i = 0; i < RING_SCALES.length && !ring; i++) {
    for (let k = 0; k < RING_YAWS.length && !ring; k++) {
      scale = RING_SCALES[i];
      ring = sim.spawnConstruct(f, 'ottoline.keystoneRing', pos, { yaw: RING_YAWS[k], scale });
    }
  }
  if (!ring) {
    // nowhere for it to stand: the meter is handed back
    sim.addUlt(f, 100);
    sim.cue('ottoline.keystoneFail', f, { pos, scale: RING_RADIUS, dur: 0.4 });
    return;
  }
  const radius = RING_RADIUS * scale;
  const zone = sim.spawnZone(f, 'ottoline.keystoneGround', ring.pos, { radius: radius - 0.5 });
  f.vars.ringZone = zone.id;
  sim.cue('ottoline.keystoneRing', f, { pos: ring.pos, scale: radius, dur: RING_LIFE });
  tA.x = ring.pos.x; tA.y = ring.pos.y + 1; tA.z = ring.pos.z;
  sim.hitSphere(f, tA, radius - 0.5, RING_QUAKE);
}

const keystoneRing: AbilityDef = {
  id: 'ottoline.keystoneRing', name: 'Keystone Ring', slot: 'ultimate', icon: 'ring', cooldown: 0, needsGround: true, moveMul: 0,
  text: 'Raises a ten-metre ring of pillars around her for 7 seconds: enemies inside are quaked for 25, dragged in and shut in with her, and she takes 30% less damage while she stands in it.',
  start: (sim, f) => {
    sim.cue('telegraph.circle', f, { pos: f.body.pos, scale: RING_RADIUS, dur: RING_WINDUP });
  },
  steps: [step(RING_WINDUP, 0.5, 'stomp', raiseRing)],
  ai: { role: 'zone', range: [0, RING_RADIUS - 0.5] },
};

// ---------------------------------------------------------------------------
// Guard and passive
// ---------------------------------------------------------------------------

const gardenWall: GuardDef = {
  name: 'Garden Wall', icon: 'wall', reduction: 0.9, moveMul: 0.5,
  text: 'Hold to carry a run of stone wall in front of her: it stops nine tenths of every frontal hit while she walks at half speed.',
};

const bedrock: PassiveDef = {
  name: 'Bedrock',
  text: 'Cannot be knocked back, pulled or Launched, and takes 15% less damage from every hit.',
  incoming: (_sim, _f, _attacker, spec) => {
    spec.damage *= BEDROCK_TOUGH;
    spec.knock = 0;
    spec.knockUp = 0;
    spec.launch = false;
    const list = spec.statuses;
    if (list) {
      let n = 0;
      for (let i = 0; i < list.length; i++) if (list[i][0] !== Status.Launched) list[n++] = list[i];
      list.length = n;
    }
    return spec;
  },
};

// ---------------------------------------------------------------------------
// The fighter
// ---------------------------------------------------------------------------

export const OTTOLINE = defineFighter({
  id: 'ottoline',
  name: 'Ottoline "Nan" Brask',
  title: 'the Keystone',
  school: 'Stonecaller',
  faction: 'Concord',
  role: 'Anchor',
  difficulty: 1,
  quote: 'I laid this wall before you were born.',
  bio: 'Master mason of the Concord, sixty-seven, and in no hurry at all. Nan does not chase a fight: she sets her feet, builds the place where it will end, and waits for you to walk into it.',
  element: 'earth',
  colors: [0xb5651d, 0x7a7f85, 0xf0e2c0],
  maxHp: 250,
  scale: 1.08,
  move: { walkSpeed: 5.1, sprintSpeed: 7, airMaxSpeed: 5.6 },
  abilities: {
    strike: brickFists,
    heavy: lintel,
    signature: hodToss,
    tech1: buttress,
    tech2: mortarGrip,
    mobility: shoulderThrough,
    ultimate: keystoneRing,
  },
  guard: gardenWall,
  passive: bedrock,
});
