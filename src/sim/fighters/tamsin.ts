// Tamsin Okoro, "the Bottler": non-Caller apothecary, Concord contractor, toolbox trapper.
//
// PRESENTATION NOTES
// ==================
// Tamsin cannot Call. Everything she does comes out of a glowing four-jar rack on her back: Tide (teal
// water), Ember (orange coals), Stone (ochre grit) and Gale (pale, swirling). Her own colour is the purple of
// her coat and corks; glass, cork and brass are the materials. Left hand shakes and handles jars, right hand
// whirls the sling-staff.
//
// State for hands and HUD (her own client; remote clients follow the cues):
// - `f.vars.jar`: the loaded jar, 0 Tide, 1 Ember, 2 Stone, 3 Gale (also the `scale` of every `tamsin.swap` cue).
// - `f.vars.umbrella`: health left in the umbrella, 150 → 0. `f.vars.umbrellaBroken`: session time at which a
//   broken umbrella is whole again (0 when it is not broken).
// - `f.vars.trapA`, `f.vars.trapB`: entity ids of her standing Doorstep traps, older first (0 = none).
//
// Moves
// - Sling (strike, `tamsin.sling`): the sling-staff whirls once at the right shoulder and snaps a clay pellet
//   in a shallow arc. A dry "whup-tick"; small dust puff where it lands. The third beat is a heavier lead shot:
//   the same projectile with charge 1 (larger, darker, a lower "thock").
// - Shaken Jar (heavy, `tamsin.shakenJar`): the left hand shakes the loaded jar while held (it fizzes and
//   glows brighter with charge, glass rattling), then lobs it underarm. It tumbles end over end and bursts in
//   glass and its element: Tide a slapping splash and a low wave ring; Ember a whoomp and a pool of flame;
//   Stone a crack and a cage of grit that pins the feet; Gale a pop and an upward funnel.
// - Swap (signature, `tamsin.swap`): the rack ratchets one place round with a glassy clink; the newly loaded
//   jar lights up at her left hip in its colour. Instant, no wind-up.
// - Doorstep (tech1, `tamsin.doorstep`): she crouches a hand forward and sets the loaded jar on the ground
//   under the crosshair. It sits visibly, cork up, dull while arming and softly pulsing in its colour once
//   armed, with a thin ring at its trigger radius. When sprung the cork pops first (a sharp tick), then the jar
//   bursts exactly like a Shaken Jar.
// - Tonic (tech2, `tamsin.tonic`): she thumbs the cork off a small green bottle and drinks (pose `drink`):
//   mint-green fizz rises round her for four seconds. With an ally under the crosshair she flicks the bottle to
//   them instead: it spins across in half a second and the fizz rises round the ally.
// - Cork Pop (mobility, `tamsin.corkPop`): she stamps a pressurised jar under her heel: a champagne bang, a
//   white jet of foam and the cork ricocheting away, and she is thrown up and along the way she was moving.
// - Patent Umbrella (guard): a big patched purple umbrella snaps open in front of her (brass ribs, teal
//   patches). Hits thump into the canopy; it tatters as `f.vars.umbrella` (150 → 0) drops; when it breaks the
//   ribs fold inside out and it hangs limp until mended.
// - Whole Rack (ultimate, `tamsin.wholeRack`): she unslings the rack, all four jars blazing, and heaves it in
//   a sweeping overhead arc: four large jars fan out left to right (Tide, Gale, Stone, Ember) and come down
//   together one second later on four marked circles, each bursting like its jar, larger.
// - Two for One (passive): when a jar puts a new affliction on someone already afflicted, a second, smaller
//   burst of purple-and-teal sparks pops on them with a cash-register "ding".
//
// Projectile archetypes
// - `tamsin.slingPellet`: clay pellet, 45 m/s, light arc. `charge` 1 = the heavier third shot.
// - `tamsin.jarTide`, `tamsin.jarEmber`, `tamsin.jarStone`, `tamsin.jarGale`: lobbed jars (24 m/s, steep
//   arc); `charge` 0–1 is how hard it was shaken (brighter, bigger burst).
// - `tamsin.rackTide`, `tamsin.rackGale`, `tamsin.rackStone`, `tamsin.rackEmber`: the four large jars of
//   Whole Rack. Their `charge` only sets the throw speed: ignore it for looks.
// Zone archetypes
// - `tamsin.trapTide`, `tamsin.trapEmber`, `tamsin.trapStone`, `tamsin.trapGale`: a planted jar; the zone
//   radius is its trigger radius. Armed once it is 1 s old. Removed with reason 'hit' when sprung, 'cancel'
//   when replaced by a third trap, 'expire' after 30 s (the jar goes flat).
// - `chem.fire` (shared): the burning pool an Ember jar leaves (4 s).
// Cues (`pos`, `dir`, `scale`, `dur`, `target`)
// - `tamsin.swap`: pos her chest; scale = the jar now loaded (0 Tide, 1 Ember, 2 Stone, 3 Gale); dur 0.3.
// - `tamsin.burstTide` / `tamsin.burstEmber` / `tamsin.burstStone` / `tamsin.burstGale`: a jar burst (thrown,
//   trap or rack). pos = where it burst; scale = blast radius in metres; dur 0.5.
// - `tamsin.doorstep`: a trap was planted. pos = the jar; scale = trigger radius; dur = seconds until armed.
// - `tamsin.doorstepArm`: the trap armed (click). pos = the jar; scale = trigger radius; dur 0.3.
// - `tamsin.doorstepSpring`: the cork pops just before the burst. pos = the jar; scale = blast radius;
//   dur 0.4; target = the fighter who set it off.
// - `tamsin.tonic`: the healing fizz. pos = chest of whoever is healed; scale = total healing (50);
//   dur = 4 s; target = the fighter healed (herself or the ally). The first sip lands half a second in.
// - `tamsin.tonicThrow`: the bottle is thrown. pos = her hand; dir = unit direction to the ally; scale =
//   distance in metres; dur = flight time (0.5 s, when the ally's first sip lands); target = the ally.
// - `tamsin.corkPop`: pos = her feet at the pop; dir = the launch direction (unit); scale = metres she will
//   travel (shorter beside a drop or lava; 0 with dir straight up when there is nowhere safe to land); dur = 0.6.
// - `tamsin.umbrellaBreak`: the umbrella broke. pos = her chest; scale = seconds until mended; dur = same.
// - `tamsin.umbrellaMend`: it is whole again. pos = her chest; scale 1; dur 0.4.
// - `tamsin.wholeRack`: the wind-up tell (rack hoisted, jars blazing). pos = her chest; dir = her aim;
//   scale = reach in metres; dur = seconds until the throw.
// - `telegraph.circle` ×4 at the throw: pos = where each rack jar lands; scale = its blast radius;
//   dur = seconds until impact (1 s).
// - `tamsin.twoForOne`: passive bonus. pos = the victim's chest; scale = bonus damage; dur 0.4; target =
//   the victim.

import { v3, type Vec3 } from '../../core/math';
import { FluidKind, type FluidSample } from '../../world/api';
import { MoveMode } from '../physics/api';
import { chain, charged, flatAim, hitSpec, lerpRange, rightOf, step } from '../kit';
import { defineFighter, defineProjectile, defineZone } from '../registry';
import {
  Status,
  type AbilityDef, type ElementId, type Fighter, type GuardDef, type HitSpec, type ISim, type PassiveDef, type Projectile,
  type ProjectileDef, type Range2, type RemoveReason, type Zone,
} from '../types';

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/** Jar indices, as kept in `f.vars.jar`. */
export const TIDE = 0;
export const EMBER = 1;
export const STONE = 2;
export const GALE = 3;
export const JAR_NAMES: readonly string[] = ['Tide', 'Ember', 'Stone', 'Gale'];

const JAR_ELEMENT: readonly ElementId[] = ['water', 'fire', 'earth', 'air'];
const JAR_ARCH: readonly string[] = ['tamsin.jarTide', 'tamsin.jarEmber', 'tamsin.jarStone', 'tamsin.jarGale'];
const RACK_ARCH: readonly string[] = ['tamsin.rackTide', 'tamsin.rackEmber', 'tamsin.rackStone', 'tamsin.rackGale'];
const TRAP_ARCH: readonly string[] = ['tamsin.trapTide', 'tamsin.trapEmber', 'tamsin.trapStone', 'tamsin.trapGale'];
const BURST_CUE: readonly string[] = ['tamsin.burstTide', 'tamsin.burstEmber', 'tamsin.burstStone', 'tamsin.burstGale'];

const SLING_SPEED = 45;
const SLING_GRAVITY = 6;
const SLING_RANGE = 35;

const JAR_SPEED = 24;
/** Heavy enough that a full-strength lob comes down about 22 m out. */
const JAR_GRAVITY = 26;
const JAR_RADIUS = 0.3;
/** The lob is solved to land on the crosshair out to this far. */
const JAR_REACH = 22;
/** Damage by charge, per jar. Ember and Gale hit softer: one keeps burning, the other throws. */
const JAR_DAMAGE: readonly Range2[] = [[30, 50], [22, 40], [30, 50], [24, 40]];
/** Knockback by charge, per jar. Stone pins instead, and Ember only nudges so the fire is theirs to walk out of. */
const JAR_KNOCK: readonly Range2[] = [[8, 11], [4, 5], [0, 0], [6, 9]];
const JAR_BLAST: Range2 = [2.6, 3.4];
/** Damage and knock fraction at the edge of a burst. */
const BLAST_FALLOFF = 0.6;
const POOL_SECONDS = 4;
const POOL_RADIUS = 2.2;

const TRAP_PLACE = 8;
const TRAP_RADIUS = 2.2;
const TRAP_ARM = 1;
const TRAP_LIFE = 30;
const TRAP_BLAST = 2.8;
const TRAP_MAX = 2;
const TRAP_KEYS: readonly string[] = ['trapA', 'trapB'];

const TONIC_HEAL = 50;
const TONIC_SECONDS = 4;
const TONIC_PULSE = 0.5;
const TONIC_REACH = 15;
/** How close to the crosshair an ally has to be to be thrown the bottle, radians. */
const TONIC_AIM = 0.14;
const TONIC_FLIGHT = 0.5;

/** Ground she covers in one Cork Pop. */
const CORK_DISTANCE = 7;
/** The pop itself: this far along and this far up in CORK_TIME, after which she keeps CORK_KEEP of the speed and falls. */
const CORK_DASH = 4.7;
const CORK_RISE = 2.2;
const CORK_TIME = 0.24;
const CORK_KEEP = 0.2;
/** From the ground the pop never lands her more than this far below where she stood. */
const CORK_MAX_DROP = 8;

export const UMBRELLA_HP = 150;
const UMBRELLA_MEND_DELAY = 2.5;
const UMBRELLA_MEND_RATE = 25;
const UMBRELLA_BROKEN_SECONDS = 6;

const RACK_REACH = 16;
const RACK_SPACING = 3.5;
const RACK_RADIUS = 4;
const RACK_JAR_RADIUS = 0.4;
const RACK_DAMAGE = 40;
const RACK_FLIGHT = 1;
const RACK_GRAVITY = 28;
const RACK_SPEED: Range2 = [14, 40];
const RACK_WINDUP = 0.5;
/** Left to right. Tide and Ember land at the two ends so they never douse each other; Gale is thrown before Stone so a fighter caught by both is tossed, then pinned. */
const RACK_ORDER: readonly number[] = [TIDE, GALE, STONE, EMBER];

const BONUS_DAMAGE = 25;
/** One bonus per target in this many seconds: jars that land together pay once, and every other jar of a quick string pays. */
const BONUS_LOCKOUT = 1.5;

// ---------------------------------------------------------------------------
// Scratch (never handed out)
// ---------------------------------------------------------------------------

const sA: Vec3 = v3();
const sB: Vec3 = v3();
const sC: Vec3 = v3();
const sD: Vec3 = v3();
const sEye: Vec3 = v3();
const sFluid: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
const UP: Vec3 = v3(0, 1, 0);

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** The jar loaded on the rack, 0–3. */
export function loadedJar(f: Fighter): number {
  const j = f.vars.jar;
  return j >= 0 && j <= 3 ? Math.floor(j) : TIDE;
}

/** Health left in the umbrella. */
export function umbrellaHp(f: Fighter): number {
  const hp = f.vars.umbrella;
  return hp === undefined ? UMBRELLA_HP : hp;
}

/** A hand position to throw from: never on the far side of a wall she is hugging. */
function handOrigin(sim: ISim, f: Fighter, side: number, out: Vec3): Vec3 {
  sim.muzzle(f, side, out);
  const eye = sim.eye(f, sEye);
  if (!sim.lineOfSight(eye, out)) { out.x = eye.x; out.y = eye.y - 0.25; out.z = eye.z; }
  return out;
}

/**
 * The unit direction that carries a shot of this speed and gravity from `from` through `to` (the low arc),
 * so that what she throws comes down on the crosshair. Straight along the aim when the point is too close.
 */
function lobDir(sim: ISim, f: Fighter, from: Vec3, to: Vec3, speed: number, gravity: number, out: Vec3): Vec3 {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const d = Math.hypot(dx, dz);
  const aim = sim.aimDir(f, out);
  if (d < 1 || dx * aim.x + dy * aim.y + dz * aim.z < 0.5 * Math.hypot(d, dy)) return aim;
  const v2 = speed * speed;
  const disc = v2 * v2 - gravity * (gravity * d * d + 2 * dy * v2);
  // out of reach: as far toward it as the arm allows
  const tan = disc >= 0 ? (v2 - Math.sqrt(disc)) / (gravity * d) : 1;
  const c = 1 / Math.hypot(1, tan);
  out.x = (dx / d) * c; out.y = tan * c; out.z = (dz / d) * c;
  return out;
}

/** What a jar does to whoever it bursts on (thrown jars scale `damage` and `knock` by charge). */
function jarHit(jar: number, damage: number, weight: 'heavy' | 'ult'): HitSpec {
  const guardBreak = weight === 'heavy';
  const knock = JAR_KNOCK[jar][0];
  switch (jar) {
    case TIDE:
      return hitSpec(damage, 'wet', 'water', { knock, weight, guardBreak, statuses: [[Status.Soaked, 4], [Status.Slowed, 2.5, 0.35]] });
    case EMBER:
      return hitSpec(damage, 'heat', 'fire', { knock, weight, guardBreak, statuses: [[Status.Burning, 2, 5]] });
    case STONE:
      return hitSpec(damage, 'impact', 'earth', { weight, guardBreak, statuses: [[Status.Rooted, 1]] });
    default:
      return hitSpec(damage, 'gust', 'air', { knock, knockUp: 10, launch: true, weight, guardBreak });
  }
}

/** The burning pool an Ember jar leaves: the shared fire patch, so water douses it and wind fans it. */
function emberPool(sim: ISim, owner: Fighter, at: Vec3, radius: number): void {
  const ground = sim.col.groundHeight(at.x, at.z, at.y + 0.3);
  if (at.y - ground > 6) return; // burst high in the air: nothing to burn
  const fl = sim.world.fluidAt(at.x, at.z, sFluid);
  if (fl && fl.level > ground + 0.2) return; // quenched (the blast already raised its steam)
  sD.x = at.x; sD.y = ground; sD.z = at.z;
  const here = sim.zonesAt(sD);
  for (let i = 0; i < here.length; i++) if (here[i].arch === 'chem.fire') return; // already alight (Wildfire)
  sim.spawnZone(owner, 'chem.fire', sD, { life: POOL_SECONDS, radius });
}

/** Owner side: a thrown jar is over. A real ending shows the burst and, for Ember, leaves the pool. */
function jarEnded(sim: ISim, p: Projectile, jar: number, reason: RemoveReason, pos: Vec3, radius: number, pool: number): void {
  if (reason !== 'hit' && reason !== 'world' && reason !== 'expire') return;
  const owner = sim.fighters.get(p.owner);
  if (!owner) return;
  sim.cue(BURST_CUE[jar], owner, { pos, scale: radius, dur: 0.5 });
  if (jar === EMBER) emberPool(sim, owner, pos, pool);
}

// ---------------------------------------------------------------------------
// Archetypes
// ---------------------------------------------------------------------------

defineProjectile({
  arch: 'tamsin.slingPellet', element: 'neutral', speed: SLING_SPEED, gravity: SLING_GRAVITY, radius: [0.16, 0.22],
  life: 1.2, range: SLING_RANGE,
  hit: hitSpec(12, 'impact', 'neutral', { knock: 2 }),
  damage: [12, 18], knock: [2, 3.5],
});

for (let jar = 0; jar < 4; jar++) {
  const j = jar;
  const thrown: ProjectileDef = {
    arch: JAR_ARCH[j], element: JAR_ELEMENT[j], speed: JAR_SPEED, gravity: JAR_GRAVITY, radius: JAR_RADIUS, life: 3.5,
    hit: jarHit(j, JAR_DAMAGE[j][0], 'heavy'),
    damage: JAR_DAMAGE[j],
    explode: { radius: JAR_BLAST, falloff: BLAST_FALLOFF },
    onEnd: (sim, p, reason, pos) => { jarEnded(sim, p, j, reason, pos, lerpRange(JAR_BLAST, p.charge), POOL_RADIUS); },
  };
  if (j !== STONE) thrown.knock = JAR_KNOCK[j];
  defineProjectile(thrown);

  // Whole Rack: `charge` sets the throw speed only, so that the four come down together.
  defineProjectile({
    arch: RACK_ARCH[j], element: JAR_ELEMENT[j], speed: RACK_SPEED, gravity: RACK_GRAVITY, radius: RACK_JAR_RADIUS, life: 3,
    hit: jarHit(j, RACK_DAMAGE, 'ult'),
    explode: { radius: RACK_RADIUS, falloff: 0.5 },
    onEnd: (sim, p, reason, pos) => { jarEnded(sim, p, j, reason, pos, RACK_RADIUS, POOL_RADIUS); },
  });

  // A planted jar: inert until it is sprung (see tickTraps), so it carries no verb of its own.
  defineZone({
    arch: TRAP_ARCH[j], element: JAR_ELEMENT[j], verb: 'none', radius: TRAP_RADIUS, height: 2.4, life: TRAP_LIFE,
    affects: 'enemies',
  });
}

/** What a sprung trap does: the loaded jar, unshaken. */
const TRAP_HIT: readonly HitSpec[] = [0, 1, 2, 3].map((j) => jarHit(j, JAR_DAMAGE[j][0], 'heavy'));

// ---------------------------------------------------------------------------
// Sling (strike)
// ---------------------------------------------------------------------------

function pellet(sim: ISim, f: Fighter, charge: number): void {
  const from = handOrigin(sim, f, 1, sA);
  const to = sim.aimPoint(f, SLING_RANGE, sB);
  sim.spawnProjectile(f, 'tamsin.slingPellet', { origin: from, dir: lobDir(sim, f, from, to, SLING_SPEED, SLING_GRAVITY, sC), charge });
}

const sling = chain(
  {
    id: 'tamsin.sling', name: 'Sling', icon: 'dart',
    text: 'Snap arcing pellets at whatever is under the crosshair, out to 35 m; every third is a heavier lead shot.',
    ai: { role: 'poke', range: [6, 30], lead: SLING_SPEED },
  },
  step(0.14, 0.24, 'whipR', (sim, f) => { pellet(sim, f, 0); }),
  step(0.14, 0.24, 'whipR', (sim, f) => { pellet(sim, f, 0); }),
  step(0.18, 0.3, 'whipR', (sim, f) => { pellet(sim, f, 1); }),
);

// ---------------------------------------------------------------------------
// Shaken Jar (heavy)
// ---------------------------------------------------------------------------

const shakenJar = charged(
  {
    id: 'tamsin.shakenJar', name: 'Shaken Jar', icon: 'jar',
    text: 'Hold to shake the loaded jar, let go to lob it onto the crosshair: Tide soaks and slows, Ember leaves fire, Stone roots, Gale launches.',
    min: 0.5, max: 1.2, recover: 0.3, pose: 'lob', moveMul: 0.7,
    ai: { role: 'burst', range: [5, 20], lead: 22, ground: true, hold: 0.8 },
  },
  (sim, f, charge) => {
    const from = handOrigin(sim, f, -1, sA);
    const to = sim.aimPoint(f, JAR_REACH, sB);
    to.y += JAR_RADIUS; // the glass touches down where its centre is still this high
    sim.spawnProjectile(f, JAR_ARCH[loadedJar(f)], { origin: from, dir: lobDir(sim, f, from, to, JAR_SPEED, JAR_GRAVITY, sC), charge });
  },
);

// ---------------------------------------------------------------------------
// Swap (signature): instant and harmless, the one exception to the wind-up rule
// ---------------------------------------------------------------------------

const swap: AbilityDef = {
  id: 'tamsin.swap', name: 'Swap', slot: 'signature', icon: 'buff', cooldown: 0.3, breath: 0,
  text: 'Instantly load the next jar on the rack: Tide, Ember, Stone, Gale, and round again.',
  steps: [step(0, 0.06, 'cast', (sim, f) => {
    const jar = (loadedJar(f) + 1) % 4;
    f.vars.jar = jar;
    sim.cue('tamsin.swap', f, { scale: jar, dur: 0.3 });
  })],
  ai: { role: 'buff', range: [0, 40] },
};

// ---------------------------------------------------------------------------
// Doorstep (tech1): the loaded jar as a proximity trap
// ---------------------------------------------------------------------------

const liveTraps: Zone[] = [];

/** Every trap of hers still standing, oldest first, into `liveTraps`. */
function findTraps(sim: ISim, f: Fighter): Zone[] {
  liveTraps.length = 0;
  for (const e of sim.entities.values()) {
    if (e.kind === 'zone' && e.owner === f.id && e.alive && TRAP_ARCH.indexOf(e.arch) >= 0) liveTraps.push(e);
  }
  liveTraps.sort((x, y) => x.born - y.born || x.id - y.id);
  return liveTraps;
}

/** Write the ids of her standing traps to `f.vars.trapA` / `trapB` (0 = none). */
function rememberTraps(f: Fighter, traps: Zone[]): void {
  for (let i = 0; i < TRAP_MAX; i++) f.vars[TRAP_KEYS[i]] = i < traps.length ? traps[i].id : 0;
}

function plantTrap(sim: ISim, f: Fighter): void {
  const jar = loadedJar(f);
  const at = sim.aimGround(f, TRAP_PLACE, sA);
  const fl = sim.world.fluidAt(at.x, at.z, sFluid);
  if (fl && fl.level > at.y) at.y = fl.level; // it floats

  const traps = findTraps(sim, f);
  while (traps.length >= TRAP_MAX) sim.removeEntity(traps.shift()!, 'cancel'); // the oldest makes room
  const z = sim.spawnZone(f, TRAP_ARCH[jar], at);
  traps.push(z);
  rememberTraps(f, traps);
  traps.length = 0;
  sim.cue('tamsin.doorstep', f, { pos: z.pos, scale: TRAP_RADIUS, dur: TRAP_ARM });
}

function springTrap(sim: ISim, f: Fighter, z: Zone, victim: Fighter): void {
  const jar = Math.max(0, TRAP_ARCH.indexOf(z.arch));
  const centre = v3(z.pos.x, z.pos.y + 0.5, z.pos.z);
  sim.removeEntity(z, 'hit');
  sim.cue('tamsin.doorstepSpring', f, { pos: centre, scale: TRAP_BLAST, dur: 0.4, target: victim.id });
  sim.hitSphere(f, centre, TRAP_BLAST, TRAP_HIT[jar], { falloff: BLAST_FALLOFF, entity: z.id, ability: 'tamsin.doorstep' });
  sim.cue(BURST_CUE[jar], f, { pos: centre, scale: TRAP_BLAST, dur: 0.5 });
  if (jar === EMBER) emberPool(sim, f, centre, POOL_RADIUS);
}

/** Owner side, every tick: an armed trap bursts on the first enemy to come within its ring. */
function tickTraps(sim: ISim, f: Fighter): void {
  for (let i = 0; i < TRAP_MAX; i++) {
    const key = TRAP_KEYS[i];
    const id = f.vars[key];
    if (!id) continue;
    const z = sim.entities.get(id);
    if (!z || !z.alive || z.kind !== 'zone') { f.vars[key] = 0; continue; }
    const age = sim.time - z.born;
    if (age < TRAP_ARM) continue;
    if (age - sim.dt < TRAP_ARM) sim.cue('tamsin.doorstepArm', f, { pos: z.pos, scale: TRAP_RADIUS, dur: 0.3 });
    if (!sim.rules.pvp) continue;
    sA.x = z.pos.x; sA.y = z.pos.y + 0.9; sA.z = z.pos.z;
    const near = sim.fightersInSphere(sA, z.radius - 0.3);
    let victim: Fighter | null = null;
    for (let k = 0; k < near.length; k++) {
      const o = near[k];
      if (o.alive && sim.isEnemy(f, o) && o.body.mode !== MoveMode.Burrow && o.body.mode !== MoveMode.Ghost) { victim = o; break; }
    }
    if (!victim) continue;
    f.vars[key] = 0;
    springTrap(sim, f, z, victim);
  }
}

const doorstep: AbilityDef = {
  id: 'tamsin.doorstep', name: 'Doorstep', slot: 'tech1', icon: 'trap', cooldown: 8,
  text: 'Set the loaded jar on the ground up to 8 m away: it arms in a second and bursts on the first enemy to step near (two at a time).',
  steps: [step(0.3, 0.3, 'palmL', plantTrap)],
  ai: { role: 'zone', range: [0, 8], ground: true },
};

// ---------------------------------------------------------------------------
// Tonic (tech2)
// ---------------------------------------------------------------------------

/** The ally nearest the crosshair within reach and in sight, or null. */
function allyUnderCrosshair(sim: ISim, f: Fighter): Fighter | null {
  const eye = sim.eye(f, sA);
  const dir = sim.aimDir(f, sB);
  let best: Fighter | null = null;
  let bestAngle = TONIC_AIM;
  for (const o of sim.fighters.values()) {
    if (o === f || !o.alive || sim.isEnemy(f, o) || o.body.mode === MoveMode.Ghost || o.body.mode === MoveMode.Burrow) continue;
    const c = sim.chest(o, sC);
    const dx = c.x - eye.x, dy = c.y - eye.y, dz = c.z - eye.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > TONIC_REACH || dist < 1e-3) continue;
    const cos = (dx * dir.x + dy * dir.y + dz * dir.z) / dist;
    const angle = Math.acos(cos > 1 ? 1 : cos < -1 ? -1 : cos) - Math.asin(Math.min(1, 0.6 / dist));
    if (angle > bestAngle || !sim.lineOfSight(eye, c)) continue;
    best = o;
    bestAngle = angle;
  }
  return best;
}

const tonic: AbilityDef = {
  id: 'tamsin.tonic', name: 'Tonic', slot: 'tech2', icon: 'tonic', cooldown: 14,
  text: 'Drink to heal 50 over 4 seconds, or aim at an ally within 15 m to throw it to them instead.',
  steps: [step(0.3, 0.3, 'drink', (sim, f) => {
    const ally = allyUnderCrosshair(sim, f);
    f.vars.tonicTo = ally ? ally.id + 1 : 0;
    if (ally) {
      const from = handOrigin(sim, f, -1, sA);
      const to = sim.chest(ally, sB);
      const dist = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
      sC.x = to.x - from.x; sC.y = to.y - from.y; sC.z = to.z - from.z;
      if (dist > 1e-6) { sC.x /= dist; sC.y /= dist; sC.z /= dist; }
      sim.cue('tamsin.tonicThrow', f, { pos: from, dir: sC, scale: dist, dur: TONIC_FLIGHT, target: ally.id });
      sim.cue('tamsin.tonic', f, { pos: to, scale: TONIC_HEAL, dur: TONIC_SECONDS, target: ally.id });
    } else {
      sim.cue('tamsin.tonic', f, { scale: TONIC_HEAL, dur: TONIC_SECONDS, target: f.id });
    }
  })],
  sustain: {
    duration: TONIC_SECONDS, background: true,
    tick: (sim, f, dt, t) => {
      // in sips, so that a heal is announced twice a second and not every tick
      if (Math.floor(t / TONIC_PULSE + 1e-6) <= Math.floor((t - dt) / TONIC_PULSE + 1e-6)) return;
      const to = f.vars.tonicTo;
      const target = to > 0 ? sim.fighters.get(to - 1) : f;
      if (target && target.alive && !sim.isEnemy(f, target)) sim.heal(f, target, TONIC_HEAL * (TONIC_PULSE / TONIC_SECONDS));
    },
    end: (_sim, f) => { f.vars.tonicTo = 0; },
  },
  ai: { role: 'heal', range: [0, 40] },
};

// ---------------------------------------------------------------------------
// Cork Pop (mobility)
// ---------------------------------------------------------------------------

/** Height of what she would come down on at (x, z): ground, or water over it. -Infinity where that is lava. */
function landingHeight(sim: ISim, x: number, z: number, fromY: number): number {
  const ground = sim.col.groundHeight(x, z, fromY);
  const fl = sim.world.fluidAt(x, z, sFluid);
  if (!fl || fl.level <= ground) return ground;
  return fl.kind === FluidKind.Lava ? -Infinity : fl.level;
}

/**
 * Follows the path a pop of strength `k` (0–1) along `(dx, dz)` will take and says whether it sets her down
 * somewhere sound: not in lava, not more than CORK_MAX_DROP below her feet, not out of the world.
 */
function popLandsSafely(sim: ISim, f: Fighter, dx: number, dz: number, k: number): boolean {
  const p = f.body.pos;
  const h = CORK_DASH * k;
  const floor = Math.max(p.y - CORK_MAX_DROP, sim.rules.koBelowY + 2);
  const g = f.body.stats.gravity;
  const step = 0.06;
  let x = p.x + dx * h, y = p.y + CORK_RISE, z = p.z + dz * h;
  const vh = (h / CORK_TIME) * CORK_KEEP;
  let vy = (CORK_RISE / CORK_TIME) * CORK_KEEP;
  for (let i = 0; i < 40; i++) {
    vy -= g * step;
    x += dx * vh * step; y += vy * step; z += dz * vh * step;
    if (y < floor) return false;
    const top = landingHeight(sim, x, z, y + 1);
    if (top === -Infinity) {
      const lava = sim.world.fluidAt(x, z, sFluid);
      if (lava && y <= lava.level) return false;
      continue;
    }
    if (y > top) continue;
    // touched down: a stride beyond has to be sound too, since she slides a little
    return landingHeight(sim, x + dx * 0.9, z + dz * 0.9, y + 1) >= floor;
  }
  return false;
}

const corkPop: AbilityDef = {
  id: 'tamsin.corkPop', name: 'Cork Pop', slot: 'mobility', icon: 'leap', cooldown: 9,
  text: 'Pop a cork underfoot to be thrown 7 m the way you are moving (forward if standing still); works in the air.',
  // pinned feet cannot be thrown: refuse, and keep the cork for later
  canUse: (sim, f) => !sim.hasStatus(f, Status.Rooted) && !sim.hasStatus(f, Status.Frozen),
  steps: [step(0, 0.15, 'dash', (sim, f) => {
    const fwd = flatAim(sim, f, sA);
    const right = rightOf(fwd, sB);
    const mx = f.intent.move.moveX, my = f.intent.move.moveY;
    let dx = fwd.x * my + right.x * mx, dz = fwd.z * my + right.z * mx;
    const l = Math.hypot(dx, dz);
    if (l < 0.2) { dx = fwd.x; dz = fwd.z; } else { dx /= l; dz /= l; }
    // From the ground she is never thrown into lava or over a drop: the pop shortens, and at the very edge goes straight up.
    // In the air she goes where she asks.
    let k = 1;
    if (f.body.grounded) {
      while (k > 0.05 && !popLandsSafely(sim, f, dx, dz, k)) k -= 0.2;
      if (k <= 0.05) k = 0;
    }
    const feet = f.body.pos;
    sC.x = feet.x; sC.y = feet.y; sC.z = feet.z;
    if (k === 0) {
      sim.cue('tamsin.corkPop', f, { pos: sC, dir: UP, scale: 0, dur: 0.6 });
      sim.dash(f, UP, CORK_RISE, CORK_TIME, { keep: 0.1 });
      return;
    }
    const h = CORK_DASH * k;
    const len = Math.hypot(h, CORK_RISE);
    sD.x = (dx * h) / len; sD.y = CORK_RISE / len; sD.z = (dz * h) / len;
    sim.cue('tamsin.corkPop', f, { pos: sC, dir: sD, scale: CORK_DISTANCE * k, dur: 0.6 });
    sim.dash(f, sD, len, CORK_TIME, { keep: CORK_KEEP });
  })],
  ai: { role: 'escape', range: [0, 6] },
};

// ---------------------------------------------------------------------------
// Whole Rack (ultimate)
// ---------------------------------------------------------------------------

const wholeRack: AbilityDef = {
  id: 'tamsin.wholeRack', name: 'Whole Rack', slot: 'ultimate', icon: 'storm', cooldown: 0, moveMul: 0.6,
  text: 'Heave all four jars in a fan around the crosshair: a second later each bursts for 40 across 4 m with its own effect.',
  start: (sim, f) => { sim.cue('tamsin.wholeRack', f, { scale: RACK_REACH, dur: RACK_WINDUP }); },
  steps: [step(RACK_WINDUP, 0.5, 'overhead', (sim, f) => {
    const from = handOrigin(sim, f, 0, sA);
    const fx = from.x, fy = from.y, fz = from.z;
    const centre = sim.aimGround(f, RACK_REACH, sB);
    const cx = centre.x, cy = centre.y, cz = centre.z;
    const right = rightOf(flatAim(sim, f, sC), sC);
    const rx = right.x, rz = right.z;
    for (let i = 0; i < 4; i++) {
      const off = (i - 1.5) * RACK_SPACING;
      const x = cx + rx * off, z = cz + rz * off;
      const y = sim.col.groundHeight(x, z, cy + 1.5);
      // the throw that arrives after exactly RACK_FLIGHT seconds
      sD.x = (x - fx) / RACK_FLIGHT;
      sD.y = (y + RACK_JAR_RADIUS - fy) / RACK_FLIGHT + 0.5 * RACK_GRAVITY * RACK_FLIGHT;
      sD.z = (z - fz) / RACK_FLIGHT;
      const speed = Math.hypot(sD.x, sD.y, sD.z);
      sA.x = fx; sA.y = fy; sA.z = fz;
      sim.spawnProjectile(f, RACK_ARCH[RACK_ORDER[i]], {
        origin: sA, dir: sD, charge: (speed - RACK_SPEED[0]) / (RACK_SPEED[1] - RACK_SPEED[0]),
      });
      sB.x = x; sB.y = y; sB.z = z;
      sim.cue('telegraph.circle', f, { pos: sB, scale: RACK_RADIUS, dur: RACK_FLIGHT });
    }
  })],
  ai: { role: 'burst', range: [4, 16], lead: 14, ground: true },
};

// ---------------------------------------------------------------------------
// Patent Umbrella (guard): a frontal shield with its own health
// ---------------------------------------------------------------------------

const umbrella: GuardDef = {
  name: 'Patent Umbrella', icon: 'umbrella', reduction: 1,
  text: 'Hold to stop everything from the front with an umbrella that has 150 health of its own; heavies wear it twice as fast and a broken one takes 6 seconds to mend.',
  onBlock: (sim, f, _attacker, spec, blocked) => {
    const hp = umbrellaHp(f) - blocked * (spec.guardBreak ? 2 : 1);
    f.vars.umbrellaAt = sim.time;
    // the canopy takes the strain, not her Breath
    const before = f.vars.umbrellaBreath ?? f.breath;
    if (before > f.breath) sim.addBreath(f, before - f.breath);
    if (hp > 0) { f.vars.umbrella = hp; return; }
    // broken: the engine staggers a guard that is out of Breath, so hand it one, and give the Breath back next tick
    f.vars.umbrella = 0;
    f.vars.umbrellaBroken = sim.time + UMBRELLA_BROKEN_SECONDS;
    f.vars.umbrellaRefund = f.breath;
    sim.spendBreath(f, f.breath);
    sim.cue('tamsin.umbrellaBreak', f, { scale: UMBRELLA_BROKEN_SECONDS, dur: UMBRELLA_BROKEN_SECONDS });
  },
};

function tickUmbrella(sim: ISim, f: Fighter, dt: number): void {
  const refund = f.vars.umbrellaRefund;
  if (refund > 0) { f.vars.umbrellaRefund = 0; sim.addBreath(f, refund); }
  const hp = f.vars.umbrella;
  const last = f.vars.tickAt;
  f.vars.tickAt = sim.time;
  if (hp === undefined || sim.time - last > 1) {
    // first tick after a spawn, a reset or a KO (this does not run while she is down): a whole umbrella,
    // the rack on a jar, and any trap that outlived the gap still hers
    f.vars.umbrella = UMBRELLA_HP;
    f.vars.umbrellaBroken = 0;
    if (f.vars.jar === undefined) f.vars.jar = TIDE;
    rememberTraps(f, findTraps(sim, f));
    liveTraps.length = 0;
    return;
  }
  const broken = f.vars.umbrellaBroken;
  if (broken > 0) {
    if (sim.time < broken) return;
    f.vars.umbrellaBroken = 0;
    f.vars.umbrella = UMBRELLA_HP;
    sim.cue('tamsin.umbrellaMend', f, { scale: 1, dur: 0.4 });
    return;
  }
  if (f.guarding) { f.vars.umbrellaAt = sim.time; return; }
  if (hp < UMBRELLA_HP && sim.time - (f.vars.umbrellaAt ?? 0) >= UMBRELLA_MEND_DELAY) {
    f.vars.umbrella = Math.min(UMBRELLA_HP, hp + UMBRELLA_MEND_RATE * dt);
  }
}

// ---------------------------------------------------------------------------
// Two for One (passive)
// ---------------------------------------------------------------------------

const twoForOne: PassiveDef = {
  name: 'Two for One',
  text: 'A hit that puts a new affliction on someone who already has a different one deals 25 more.',
  outgoing: (sim, f, victim, spec) => {
    if (victim === f) return spec;
    let fresh = spec.launch === true && !sim.hasStatus(victim, Status.Launched);
    const list = spec.statuses;
    if (list && !fresh) {
      for (let i = 0; i < list.length; i++) {
        const s = list[i][0];
        if (s <= Status.Launched && !sim.hasStatus(victim, s)) { fresh = true; break; }
      }
    }
    if (!fresh) return spec;
    let afflicted = false;
    for (let s = Status.Burning as number; s <= Status.Launched; s++) {
      if (sim.hasStatus(victim, s as Status)) { afflicted = true; break; }
    }
    if (!afflicted) return spec;
    const key = 'twoForOne' + victim.id;
    if (sim.time < (f.vars[key] ?? 0)) return spec;
    f.vars[key] = sim.time + BONUS_LOCKOUT;
    spec.damage += BONUS_DAMAGE;
    sim.cue('tamsin.twoForOne', f, { pos: sim.chest(victim), scale: BONUS_DAMAGE, dur: 0.4, target: victim.id });
    return spec;
  },
  incoming: (sim, f, _attacker, spec) => {
    f.vars.umbrellaBreath = f.breath;
    // a broken umbrella stops nothing (a Turn still works: that is her wrist, not the canopy)
    if (f.guarding && f.vars.umbrellaBroken > sim.time && sim.time > f.turnUntil) spec.unblockable = true;
    return spec;
  },
  tick: (sim, f, dt) => {
    tickUmbrella(sim, f, dt);
    tickTraps(sim, f);
  },
};

// ---------------------------------------------------------------------------
// The fighter
// ---------------------------------------------------------------------------

export const TAMSIN = defineFighter({
  id: 'tamsin',
  name: 'Tamsin Okoro',
  title: 'the Bottler',
  school: 'Non-Caller',
  faction: 'Concord',
  role: 'Toolbox trapper',
  difficulty: 2,
  quote: 'Two for one! Second one\'s in your face.',
  bio: 'A fast-talking apothecary of thirty-three who cannot Call a drop, so she buys the elements wholesale and sells them back by the jar. '
    + 'The Concord hired her for the Reckoning on commission, and she has been counting ever since.',
  element: 'neutral',
  colors: [0x8e5bd9, 0x3ec1a1, 0xe8d8b0],
  maxHp: 200,
  abilities: {
    strike: sling,
    heavy: shakenJar,
    signature: swap,
    tech1: doorstep,
    tech2: tonic,
    mobility: corkPop,
    ultimate: wholeRack,
  },
  guard: umbrella,
  passive: twoForOne,
});
