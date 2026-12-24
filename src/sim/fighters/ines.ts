// Ines Varga, "the Ferrywoman": Tidecaller of the Concord. The all-rounder a new player picks first:
// forgiving reach, a chain that never stops, and a tide that carries the fight where she wants it.
//
// PRESENTATION NOTES
// ==================
// Ines is all water, drawn out of a rope coil at her hip: teal river water (#1F8A8A) with yellow oilskin
// glints (#E0B43A) on crests and knots, and navy (#1B2A49) in the depths and shadows. Nothing she does is
// sharp or sudden: every shape eases in, swings round and eases out, and sounds are slaps, hisses and the
// creak of wet rope. Hands: open palms circling; the whip trails the wrist.
//
// Moves
// - Rope Lash (strike, `ines.ropeLash`): a water whip as thick as a mooring rope uncoils from the wrist to
//   the lash point and recoils. Beats one and two are flat cuts, left then right, with a wet slap and a
//   small tug on the target. Beat three is a full circle over her head that comes down harder: a heavier
//   crack, a burst of spray, and the target is left dripping (Soaked).
// - Sluice (heavy, `ines.sluice`): both palms draw a turning ball of water in front of the chest while the
//   button is held; it swells and spins faster with charge and the rope coil at her hip pays out into it.
//   Released, it is a tight, straight, hissing jet with a yellow core that passes through everyone in its
//   lane and shoves them back. When Slack Water has fed it (see `ines.sluiceSurge`) the jet is thicker and
//   carries the colours of what was swallowed.
// - Tow Line (signature, `ines.towLine`): a thin rope of water with a yellow knot at its head is thrown
//   overarm; it flies flat and fast. On a catch the line snaps taut between them (creak, then a low
//   "whump") and the target is hauled a few metres toward her, heels off the ground.
// - Bow Wave (tech1, `ines.bowWave`): a low sweep of both arms sends a knee-high, two-metre-wide roller
//   along the ground, a curling crest with spray off the top, the sound of a boat's bow. It lifts whoever
//   it passes under straight up on a column of white water and rolls on.
// - Bail Out (tech2, `ines.bailOut`): she scoops a ring of bright, clean water up around herself; for three
//   seconds it circles at waist height, raining gently inward on her and on allies inside it. Fires on
//   anyone inside go out with a hiss. Soft, bubbling, reassuring.
// - Wake (mobility, `ines.wake`): a wave rises under her feet and she rides it forward at speed, knees
//   bent, leaving a white V-shaped wake on ground or water. In the air the wave rides with her and she
//   falls only when it ends. It turns with her look.
// - Slack Water (guard): a still, upright disc of dark water hangs in front of her open palm. Blows thud
//   into it and come through dulled; projectiles vanish into it with a "gulp" and a ring ripple, and a
//   bead of water (bigger the more she has swallowed) starts orbiting her wrist until the next Sluice.
// - Spring Tide (ultimate, `ines.springTide`): she raises both arms and the ground under her aim darkens;
//   water wells up and spreads into a shin-deep, slowly turning flood fourteen metres across. For its last
//   second the water draws back to the rim and stands up as a ring wave, then crashes inward and throws
//   everyone in it into the air. Deep bell-like swell on the rise, a long roar and boom on the crash.
// - Undertow (passive): no effect of its own; hits on Soaked targets are 15% stronger.
//
// Projectile archetypes
// - `ines.sluice`: the jet. 50 m/s, straight, 30 m, pierces. `charge` 0–1 = thickness and brightness.
// - `ines.towLine`: the thrown line. 35 m/s, straight, 14 m. Draw a rope from her hand to the head.
// - `ines.bowWave`: the roller. 14 m/s along the ground, 12 m, two metres wide; `pos` is 0.9 m above the
//   ground it is crossing.
// Zone archetypes
// - `ines.bailOut`: the healing ring, 6 m radius, 3 s, follows Ines.
// - `ines.springTide`: the flood, 7 m radius, 6 s (it spreads from the centre over its first 0.6 s).
// - `ines.springTideCrest`: the last second of the flood, same place and size: the water stands up at the
//   rim. It ends in the crash (`ines.springTideCrash`).
// Cues (`pos`, `dir`, `scale`, `dur`, `target`)
// - `ines.ropeLash`: one lash. pos = where the whip tip lands (the target's chest, or 7 m along the aim);
//   dir = her aim; scale = the beat (0, 1, 2; 2 is the circling Soaking one); dur 0.2; target = the fighter
//   struck, or -1.
// - `ines.sluiceCharge`: the charge has begun. pos = her chest; dir = aim; scale = full range in metres
//   (30); dur = seconds until full charge; target = Ines (the effect follows her hands).
// - `telegraph.line`: at the release of Sluice. pos = the muzzle; dir = the jet's direction; scale = 30;
//   dur = seconds the jet takes to reach the end of the lane (0.6).
// - `ines.sluiceSurge`: this Sluice carries swallowed damage. pos = muzzle; dir = jet; scale = bonus
//   damage (up to 20); dur 0.4.
// - `ines.towLineTaut`: the line caught someone. pos = the target's chest; dir = unit vector from the
//   target to Ines; scale = the distance between them in metres; dur 0.4; target = the fighter caught.
// - `ines.bailOut`: the heal begins. pos = her feet; scale = ring radius (6); dur = 3.
// - `ines.wake`: the ride begins. pos = her feet; dir = the ride direction; scale = metres it will cover
//   (10); dur = its length in seconds.
// - `ines.wakeBreak`: the ride stopped short at an edge. pos = her feet; dir = the ride direction;
//   scale 1; dur 0.3.
// - `ines.slackWater`: a projectile was swallowed. pos = her chest; dir = her aim; scale = damage now
//   stored for the next Sluice (up to 20); dur 0.5; target = the fighter who shot it, or -1.
// - `ines.springTide`: the ultimate's wind-up (arms rise, the ground darkens). pos = centre of the flood
//   to be; scale = radius (7); dur = seconds until the flood appears.
// - `telegraph.circle`: twice. At the wind-up: pos = flood centre; scale = 7; dur = seconds until the
//   flood. One second before the crash: same pos and scale; dur = seconds until the crash.
// - `ines.springTideCrash`: the crash. pos = flood centre; scale = radius (7); dur 0.6.

import { v3, type Vec3 } from '../../core/math';
import { FluidKind, type FluidSample } from '../../world/api';
import { MoveMode } from '../physics/api';
import { chain, charged, flatAim, hitSpec, lerpRange, step, strikeTarget } from '../kit';
import { defineFighter, defineProjectile, defineZone } from '../registry';
import {
  Status, TUNING,
  type AbilityDef, type Fighter, type GuardDef, type HitSpec, type ISim, type PassiveDef, type Range2, type Zone,
} from '../types';

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

const LASH_REACH = 7;
/** Half-angle of the lash around the crosshair, radians: generous, she is the forgiving one. */
const LASH_ARC = 0.3;
const LASH_SOAK = 4;

const SLUICE_MIN = 0.4;
const SLUICE_MAX = 1.2;
const SLUICE_DAMAGE: Range2 = [25, 55];
const SLUICE_KNOCK: Range2 = [8, 12];
const SLUICE_SPEED = 50;
const SLUICE_RANGE = 30;
/** Seconds between the press and the moment a hold becomes the heavy (TUNING.heavyHoldThreshold). */
const HOLD_LEAD = 0.22;

const TOW_COOLDOWN = 6;
const TOW_SPEED = 35;
const TOW_RANGE = 14;
/** How far a catch is hauled, and how close to her the haul stops. */
const TOW_DRAG = 5;
const TOW_STOP = 2;
/** Upward speed of the haul (heels off the ground), and the seconds of travel it buys: the hop, then the slide. */
const TOW_HOP = 4;
const TOW_TRAVEL = (2 * TOW_HOP) / 22 + 0.156;

const WAVE_COOLDOWN = 9;
const WAVE_SPEED = 14;
const WAVE_RANGE = 12;
const WAVE_RADIUS = 0.9;
/** Upward speed of the lift: about 0.6 s in the air at full health. */
const WAVE_LIFT = 6.6;

const BAIL_COOLDOWN = 14;
const BAIL_HEAL = 45;
const BAIL_SECONDS = 3;
const BAIL_RADIUS = 6;

const WAKE_COOLDOWN = 8;
const WAKE_DISTANCE = 10;
const WAKE_SPEED = 18;
const WAKE_TIME = 0.54;
/** Speed she keeps when the wave sets her down (a run). */
const WAKE_EXIT = 7.6;
/** How far ahead the ride looks for an edge, and the deepest drop it will carry her over. */
const WAKE_LOOK = 1.6;
const WAKE_MAX_DROP = 6;

/**
 * Share of a swallowed projectile's damage kept for the next Sluice, and the most that can be kept. With
 * this cap the quickest jet (under half a second of charge, 28.75 at most) still stays below 50.
 */
const SLACK_SHARE = 0.5;
const SLACK_CAP = 20;

const TIDE_RADIUS = 7;
const TIDE_REACH = 10;
const TIDE_WINDUP = 0.6;
const TIDE_FLOOD = 6;
const TIDE_CREST = 1;
const TIDE_SLOW = 0.3;

const UNDERTOW = 1.15;

const scratchA: Vec3 = v3();
const scratchB: Vec3 = v3();
const scratchDir: Vec3 = v3();
const scratchFluid: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };

// ---------------------------------------------------------------------------
// Rope Lash (strike)
// ---------------------------------------------------------------------------

// The first two lashes tug a little, so that the chain keeps its target in reach; the third shoves.
const LASH_CUT = hitSpec(12, 'wet', 'water', { knock: -2 });
const LASH_CIRCLE = hitSpec(20, 'wet', 'water', { knock: 4, statuses: [[Status.Soaked, LASH_SOAK]] });

function lash(sim: ISim, f: Fighter, beat: number, spec: HitSpec): void {
  const hit = strikeTarget(sim, f, LASH_REACH, LASH_ARC, spec);
  const tip = hit ? sim.chest(hit, scratchA) : sim.aimPoint(f, LASH_REACH, scratchA);
  sim.cue('ines.ropeLash', f, { pos: tip, scale: beat, dur: 0.2, target: hit ? hit.id : -1 });
}

const ropeLash = chain(
  {
    id: 'ines.ropeLash', name: 'Rope Lash', icon: 'whip',
    text: 'A water whip that reaches 7 m: two quick cuts, then a circling lash that hits harder and Soaks for 4 s.',
    ai: { role: 'poke', range: [2, 6.5] },
  },
  step(0.15, 0.3, 'whipL', (sim, f) => { lash(sim, f, 0, LASH_CUT); }),
  step(0.15, 0.3, 'whipR', (sim, f) => { lash(sim, f, 1, LASH_CUT); }),
  step(0.18, 0.27, 'spin', (sim, f) => { lash(sim, f, 2, LASH_CIRCLE); }),
);

// ---------------------------------------------------------------------------
// Sluice (heavy)
// ---------------------------------------------------------------------------

defineProjectile({
  arch: 'ines.sluice', element: 'water', speed: SLUICE_SPEED, radius: [0.3, 0.5], life: 1, range: SLUICE_RANGE,
  hit: hitSpec(SLUICE_DAMAGE[0], 'wet', 'water', { knock: SLUICE_KNOCK[0], guardBreak: true, weight: 'heavy' }),
  damage: SLUICE_DAMAGE, knock: SLUICE_KNOCK,
  pierce: 8,
});

const sluice = charged(
  {
    id: 'ines.sluice', name: 'Sluice', icon: 'jet',
    text: 'Hold to charge a piercing jet (25 to 55 damage, 30 m) that shoves back everyone in its lane and breaks guards.',
    min: SLUICE_MIN, max: SLUICE_MAX, recover: 0.35, pose: 'pushBoth', moveMul: 0.75,
    ai: { role: 'burst', range: [6, 26], lead: SLUICE_SPEED, hold: 0.9 },
  },
  (sim, f, charge) => {
    const base = lerpRange(SLUICE_DAMAGE, charge);
    // everything Slack Water kept goes into this jet
    const bonus = f.vars.slack ?? 0;
    f.vars.slack = 0;
    const p = sim.spawnProjectile(f, 'ines.sluice', { charge, damageMul: (base + bonus) / base });
    const dir = scratchDir;
    dir.x = p.vel.x / SLUICE_SPEED; dir.y = p.vel.y / SLUICE_SPEED; dir.z = p.vel.z / SLUICE_SPEED;
    sim.cue('telegraph.line', f, { pos: p.pos, dir, scale: SLUICE_RANGE, dur: SLUICE_RANGE / SLUICE_SPEED });
    if (bonus > 0) sim.cue('ines.sluiceSurge', f, { pos: p.pos, dir, scale: bonus, dur: 0.4 });
  },
);
sluice.start = (sim, f) => {
  sim.cue('ines.sluiceCharge', f, { scale: SLUICE_RANGE, dur: SLUICE_MAX - HOLD_LEAD, target: f.id });
};

// ---------------------------------------------------------------------------
// Tow Line (signature)
// ---------------------------------------------------------------------------

/** How much the rules and the victim's missing health (or strain) will multiply a knockback. */
function knockScale(sim: ISim, victim: Fighter): number {
  const rules = sim.rules;
  let s = rules.knockback;
  if (rules.damageMode === 'health') {
    const missing = victim.maxHp > 0 ? 1 - victim.hp / victim.maxHp : 0;
    s *= 1 + (TUNING.knockbackAtZero - 1) * (missing < 0 ? 0 : missing > 1 ? 1 : missing);
  } else {
    s *= 1 + victim.strain / 100;
  }
  return s > 0.1 ? s : 0.1;
}

defineProjectile({
  arch: 'ines.towLine', element: 'water', speed: TOW_SPEED, radius: 0.35, life: 0.8, range: TOW_RANGE,
  hit: hitSpec(10, 'wet', 'water'),
  // The haul is a second, harmless hit sized for this catch: the same few metres whatever the target's
  // health, and never past her.
  onHitFighter: (sim, p, victim) => {
    const owner = sim.fighters.get(p.owner);
    if (!owner || !victim.alive) return;
    const from = sim.chest(victim, scratchA);
    const to = sim.chest(owner, scratchB);
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > 1e-3) { scratchDir.x = dx / dist; scratchDir.y = dy / dist; scratchDir.z = dz / dist; } else { scratchDir.x = 0; scratchDir.y = 0; scratchDir.z = -1; }
    sim.cue('ines.towLineTaut', owner, { pos: from, dir: scratchDir, scale: dist, dur: 0.4, target: victim.id });
    const drag = Math.min(TOW_DRAG, Math.hypot(dx, dz) - TOW_STOP);
    if (drag <= 0.2) return;
    const k = 1 / knockScale(sim, victim);
    sim.hit(owner, victim, hitSpec(0, 'none', 'water', { knock: (-drag / TOW_TRAVEL) * k, knockUp: TOW_HOP * k }), { ability: 'ines.towLine' });
  },
});

const towLine: AbilityDef = {
  id: 'ines.towLine', name: 'Tow Line', slot: 'signature', icon: 'pull', cooldown: TOW_COOLDOWN,
  text: 'Throw a line 14 m: the first enemy it catches takes 10 and is hauled about 5 m toward you.',
  steps: [step(0.28, 0.3, 'pull', (sim, f) => { sim.spawnProjectile(f, 'ines.towLine'); })],
  ai: { role: 'control', range: [6, 13], lead: TOW_SPEED },
};

// ---------------------------------------------------------------------------
// Bow Wave (tech1)
// ---------------------------------------------------------------------------

defineProjectile({
  arch: 'ines.bowWave', element: 'water', speed: WAVE_SPEED, radius: WAVE_RADIUS, life: 1.2, range: WAVE_RANGE,
  hugGround: true, pierce: 8,
  hit: hitSpec(30, 'wet', 'water', { knock: 3, knockUp: WAVE_LIFT, launch: true }),
});

const bowWave: AbilityDef = {
  id: 'ines.bowWave', name: 'Bow Wave', slot: 'tech1', icon: 'wave', cooldown: WAVE_COOLDOWN,
  text: 'Send a wave 12 m along the ground: it deals 30 to everyone it rolls under and Launches them.',
  steps: [step(0.32, 0.35, 'sweep', (sim, f) => {
    // it starts on the ground under her, wherever she is, and runs the way she looks
    const pos = f.body.pos;
    scratchA.x = pos.x; scratchA.y = pos.y + 0.5; scratchA.z = pos.z;
    sim.spawnProjectile(f, 'ines.bowWave', { origin: scratchA, dir: flatAim(sim, f, scratchDir) });
  })],
  ai: { role: 'control', range: [3, 11], lead: WAVE_SPEED, ground: true },
};

// ---------------------------------------------------------------------------
// Bail Out (tech2)
// ---------------------------------------------------------------------------

defineZone({
  arch: 'ines.bailOut', element: 'water', verb: 'none', radius: BAIL_RADIUS, height: 3, life: BAIL_SECONDS,
  affects: 'allies', follow: true,
  heal: BAIL_HEAL / BAIL_SECONDS,
  onInside: (sim, _z, f) => { if (sim.hasStatus(f, Status.Burning)) sim.clearStatus(f, Status.Burning); },
});

const bailOut: AbilityDef = {
  id: 'ines.bailOut', name: 'Bail Out', slot: 'tech2', icon: 'heal', cooldown: BAIL_COOLDOWN,
  text: 'Heal yourself and allies within 6 m for 45 over 3 s and put out any fire on them.',
  steps: [step(0.3, 0.3, 'cast', (sim, f) => {
    sim.clearStatus(f, Status.Burning);
    sim.spawnZone(f, 'ines.bailOut', f.body.pos);
    sim.cue('ines.bailOut', f, { pos: f.body.pos, scale: BAIL_RADIUS, dur: BAIL_SECONDS });
  })],
  ai: { role: 'heal', range: [0, 40] },
};

// ---------------------------------------------------------------------------
// Wake (mobility)
// ---------------------------------------------------------------------------

/** True when the ground `dist` metres ahead is lava or a drop too deep to ride over. Open water carries her. */
function edgeAhead(sim: ISim, f: Fighter, dx: number, dz: number, dist: number): boolean {
  const pos = f.body.pos;
  const x = pos.x + dx * dist, z = pos.z + dz * dist;
  let floor = sim.col.groundHeight(x, z, pos.y + 1);
  const fl = sim.world.fluidAt(x, z, scratchFluid);
  if (fl && fl.level > floor) {
    if (fl.kind === FluidKind.Lava) return true;
    floor = fl.level;
  }
  return pos.y - floor > WAKE_MAX_DROP;
}

const wake: AbilityDef = {
  id: 'ines.wake', name: 'Wake', slot: 'mobility', icon: 'dash', cooldown: WAKE_COOLDOWN,
  text: 'Ride a wave 10 m the way you look, over water as easily as land; it turns with you and you can attack from it.',
  canUse: (sim, f) => !sim.hasStatus(f, Status.Rooted),
  steps: [step(0, 0.1, 'dash', (sim, f) => {
    const body = f.body;
    f.vars.wake = 0;
    sim.setMode(f, MoveMode.Surf, WAKE_TIME + 0.1);
    if (body.mode !== MoveMode.Surf) return;
    const d = flatAim(sim, f, scratchDir);
    body.vel.x = d.x * WAKE_SPEED; body.vel.z = d.z * WAKE_SPEED;
    // in the air the wave carries her level before she falls
    if (!body.grounded && body.vel.y < 0) body.vel.y = 0;
    f.vars.wake = 1;
    sim.cue('ines.wake', f, { pos: body.pos, dir: d, scale: WAKE_DISTANCE, dur: WAKE_TIME });
  })],
  sustain: {
    duration: WAKE_TIME, background: true,
    tick: (sim, f, _dt, t) => {
      if (f.vars.wake !== 1) return;
      const body = f.body;
      if (body.mode !== MoveMode.Surf) { f.vars.wake = 0; return; }
      if (!body.grounded) return;
      const speed = Math.hypot(body.vel.x, body.vel.z);
      if (speed < 1) return;
      const dx = body.vel.x / speed, dz = body.vel.z / speed;
      if (!edgeAhead(sim, f, dx, dz, WAKE_LOOK)) return;
      // the wave will not carry her off a cliff or into lava: it sets her down at the edge
      f.vars.wake = 0;
      sim.setMode(f, MoveMode.Normal);
      body.vel.x = 0; body.vel.z = 0;
      scratchDir.x = dx; scratchDir.y = 0; scratchDir.z = dz;
      sim.cue('ines.wakeBreak', f, { pos: body.pos, dir: scratchDir, scale: 1, dur: 0.3 });
      // stopped before it began: most of the cooldown comes back
      if (t < 0.15) sim.adjustCooldown(f, 'mobility', -(WAKE_COOLDOWN - 1));
    },
    end: (sim, f, interrupted) => {
      const riding = f.vars.wake === 1;
      f.vars.wake = 0;
      const body = f.body;
      if (!riding || interrupted || body.mode !== MoveMode.Surf) return;
      sim.setMode(f, MoveMode.Normal);
      const speed = Math.hypot(body.vel.x, body.vel.z);
      if (speed > WAKE_EXIT) { body.vel.x *= WAKE_EXIT / speed; body.vel.z *= WAKE_EXIT / speed; }
    },
  },
  ai: { role: 'gapclose', range: [8, 18] },
};

// ---------------------------------------------------------------------------
// Slack Water (guard)
// ---------------------------------------------------------------------------

const slackWater: GuardDef = {
  name: 'Slack Water', icon: 'veil',
  text: 'Halves frontal blows and swallows frontal projectiles whole; half of what it swallows (up to 20) is added to your next Sluice.',
  reduction: 0.5, projectileReduction: 1,
  onBlock: (sim, f, attacker, spec, blocked) => {
    // only a projectile is taken whole
    if (!(blocked > 0) || blocked < spec.damage - 1e-6) return;
    const stored = Math.min(SLACK_CAP, (f.vars.slack ?? 0) + blocked * SLACK_SHARE);
    f.vars.slack = stored;
    sim.cue('ines.slackWater', f, { scale: stored, dur: 0.5, target: attacker ? attacker.id : -1 });
  },
};

// ---------------------------------------------------------------------------
// Spring Tide (ultimate)
// ---------------------------------------------------------------------------

const TIDE_STATUSES: [Status, number, number?][] = [[Status.Slowed, 0.3, TIDE_SLOW], [Status.Soaked, 2]];
const TIDE_CRASH = hitSpec(50, 'wet', 'water', {
  knock: 4, knockUp: 9, launch: true, weight: 'ult', statuses: [[Status.Soaked, 4]],
});

// The flood cannot be boiled away (verb 'none'): a single HEAT shot would otherwise delete the whole ultimate.
defineZone({
  arch: 'ines.springTide', element: 'water', verb: 'none', radius: TIDE_RADIUS, height: 3, life: TIDE_FLOOD,
  affects: 'enemies', statuses: TIDE_STATUSES, growFrom: 0.3, growTime: 0.6,
  onExpire: (sim, z: Zone) => {
    const owner = sim.fighters.get(z.owner);
    if (!owner) return;
    sim.spawnZone(owner, 'ines.springTideCrest', z.pos, { yaw: z.yaw });
    sim.cue('telegraph.circle', owner, { pos: z.pos, scale: TIDE_RADIUS, dur: TIDE_CREST });
  },
});
defineZone({
  arch: 'ines.springTideCrest', element: 'water', verb: 'none', radius: TIDE_RADIUS, height: 3, life: TIDE_CREST,
  affects: 'enemies', statuses: TIDE_STATUSES,
  onExpire: (sim, z: Zone) => {
    const owner = sim.fighters.get(z.owner);
    if (!owner) return;
    sim.cue('ines.springTideCrash', owner, { pos: z.pos, scale: TIDE_RADIUS, dur: 0.6 });
    scratchA.x = z.pos.x; scratchA.y = z.pos.y + 1; scratchA.z = z.pos.z;
    sim.hitSphere(owner, scratchA, TIDE_RADIUS, TIDE_CRASH, { los: false, ability: 'ines.springTide' });
  },
});

const springTide: AbilityDef = {
  id: 'ines.springTide', name: 'Spring Tide', slot: 'ultimate', icon: 'flood', cooldown: 0, moveMul: 0.5,
  text: 'Flood a 14 m circle under your aim for 7 s: enemies in it are Slowed and Soaked, then the tide crashes for 50 and Launches them.',
  start: (sim, f) => {
    const p = sim.aimGround(f, TIDE_REACH, scratchA);
    // over open water the flood lies on the surface
    const fl = sim.world.fluidAt(p.x, p.z, scratchFluid);
    if (fl && fl.kind !== FluidKind.Lava && fl.level > p.y) p.y = fl.level;
    f.vars.tideX = p.x; f.vars.tideY = p.y; f.vars.tideZ = p.z;
    sim.cue('telegraph.circle', f, { pos: p, scale: TIDE_RADIUS, dur: TIDE_WINDUP });
    sim.cue('ines.springTide', f, { pos: p, scale: TIDE_RADIUS, dur: TIDE_WINDUP });
  },
  steps: [step(TIDE_WINDUP, 0.4, 'raise', (sim, f) => {
    scratchA.x = f.vars.tideX ?? f.body.pos.x; scratchA.y = f.vars.tideY ?? f.body.pos.y; scratchA.z = f.vars.tideZ ?? f.body.pos.z;
    sim.spawnZone(f, 'ines.springTide', scratchA);
  })],
  ai: { role: 'zone', range: [0, 12], ground: true },
};

// ---------------------------------------------------------------------------
// Undertow (passive)
// ---------------------------------------------------------------------------

const undertow: PassiveDef = {
  name: 'Undertow',
  text: 'Deals 15% more to Soaked targets.',
  outgoing: (sim, _f, victim, spec) => {
    if (sim.hasStatus(victim, Status.Soaked)) spec.damage *= UNDERTOW;
    return spec;
  },
};

// ---------------------------------------------------------------------------
// The fighter
// ---------------------------------------------------------------------------

export const INES = defineFighter({
  id: 'ines',
  name: 'Ines Varga',
  title: 'the Ferrywoman',
  school: 'Tidecaller',
  faction: 'Concord',
  role: 'All-rounder',
  difficulty: 1,
  quote: 'Everyone crosses eventually. Sit down.',
  bio: 'River pilot of thirty years. Ines reads a fight like a current: she never stops it, only steers it somewhere it would rather not go.',
  element: 'water',
  colors: [0x1f8a8a, 0xe0b43a, 0x1b2a49],
  maxHp: 200,
  // a pilot is at home in the water: she wades at nearly a run and swims fast
  move: { waterSpeedMul: 1.6, swimSpeed: 5.4 },
  abilities: {
    strike: ropeLash,
    heavy: sluice,
    signature: towLine,
    tech1: bowWave,
    tech2: bailOut,
    mobility: wake,
    ultimate: springTide,
  },
  guard: slackWater,
  passive: undertow,
});
