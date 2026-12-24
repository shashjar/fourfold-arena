// Oskar Brandvold, "the Icecutter": Tidecaller of the Ashen Court who works in ice. A trap controller:
// he lays the ground first (sheet, wall, storm) and fights second, on footing only he can trust.
//
// PRESENTATION NOTES
// ==================
// Oskar's ice is harvested, not conjured: sawn blocks, clean faces, straight edges. Pale glacier blue
// (#BFE9F5) for the ice itself, slate (#3A4E63) for its shadows, cut lines and his telegraphs, frost
// white (#F2F2F2) for rime, breath and anything that shatters. Sounds are dry and close: the tick of a
// chisel, the squeal of a blade on a pond, the deep crack of a lake taking weight. Hands: a sideways
// palm, held flat like a trowel, lays ice wherever it passes.
//
// Moves
// - Chips (strike, `oskar.chips`): a flick of a sideways palm, left then right, throws a hand-long splinter
//   of ice that flies dead straight with a thin white trail and a chisel "tick". The third is a full
//   overarm throw of a bigger wedge. Where a chip lands a patch of rime spreads on the target (Chilled);
//   a chip into a Chilled target cases them in a block of clear ice for a second (Frozen).
// - Block Drop (heavy, `oskar.blockDrop`): while held, a sawn block of ice grows over his raised palm,
//   from a brick to a crate. Released, he lobs it in an arc; a slate ring marks where it will come down.
//   It bursts in a 3 m spray of shards and cold mist with a heavy, flat crack.
// - Flash Freeze (signature, `oskar.flashFreeze`): both palms push out a cone of white breath 8 m long
//   that leaves frost on everything it crosses, with a rising hiss cut off by a glassy snap. Anyone wet
//   or already rimed is cased in ice.
// - Rink (tech1, `oskar.rink`): a sideways palm sweeps low and a glassy sheet 8 m across floods out from
//   the point he aims at, edges crackling as it sets. It shines for 8 s and shrinks back at the end.
//   Enemies on it skid; his own boots bite and throw up small sprays of ice as he runs.
// - Cold Storage (tech2, `oskar.coldStorage`): a wall of stacked blocks 6 m wide and 3 m tall rises out
//   of the ground across his aim in a third of a second, with a grinding rumble. It is cloudy, lined
//   with saw marks, and sheds chips when struck. After 6 s it slumps and tumbles apart.
// - Skate (mobility, `oskar.skate`): he drops into a speed-skater's crouch and glides 10 m on blades of
//   ice, one hand behind his back, with a long blade squeal. A ribbon of ice sets behind him: frosted
//   ground on land, floes on open water (he comes to rest standing on the last one).
// - Frost Shell (guard): he plants both feet and a rough shell of ice closes over his front like a
//   shield wall. He cannot move. Blows crack chips off it; a hand or weapon that strikes it comes away
//   white with frost (the attacker is Chilled).
// - Deep Winter (ultimate, `oskar.deepWinter`): he raises a palm and breathes out; a wall of driving
//   snow drops over a circle 16 m across for 8 s. Inside it the world is white beyond 10 m, the wind
//   howls, and every second and a half a gust of ice needles sweeps through (visible pulse from the
//   centre outward).
// - Clean Break (passive): when he hits a Frozen target the ice block splits along one straight line
//   and falls away in two halves, with a single clean crack.
//
// Projectile archetypes
// - `oskar.chips`: an ice splinter. 40 m/s, straight, 30 m. `charge` 0 = splinter, 1 = the third,
//   bigger wedge.
// - `oskar.blockDrop`: the lobbed block. 24 m/s under gravity 28; `charge` 0–1 = size (radius 0.45 to
//   0.7 m). It bursts where it lands (3 m).
// Zone archetypes
// - `oskar.rink`: the ice sheet, 4 m radius, 8 s. Draw the sheet.
// - `oskar.rinkStride`: same place, size and life as `oskar.rink`; it carries the speed-up for Oskar's
//   side. Draw nothing for it.
// - `oskar.skateIce`: one patch of the ribbon left by Skate, 1.8 m radius, 5 s. They overlap into a strip.
// - `oskar.deepWinter`: the blizzard, 8 m radius, 6 m tall, 8 s.
// Construct archetypes
// - `oskar.coldStorage`: the wall, 6 m wide, 3 m tall, 0.8 m thick, rises in 0.3 s, stands 6 s.
// - `chem.ice` (shared): the floe that Rink and Skate leave on open water, the same one any cold blast
//   over water makes. It arrives with the shared cue `chem.freeze` (pos = centre of the floe on the
//   water surface, scale 3, dur 0.6).
// Cues (`pos`, `dir`, `scale`, `dur`, `target`)
// - `oskar.blockDropCharge`: the block starts to grow. pos = his chest; dir = aim; scale = burst radius
//   (3); dur = seconds until full charge; target = Oskar (the effect follows his hand).
// - `telegraph.circle` (Block Drop): at the release. pos = where the block will land; scale = burst
//   radius (3); dur = seconds until it lands.
// - `telegraph.cone`: Flash Freeze winding up. pos = his chest; dir = aim; scale = length (8);
//   dur = seconds until the cone goes off (0.3).
// - `oskar.flashFreeze`: the cone goes off. pos = his chest; dir = aim; scale = length (8); dur 0.35.
// - `oskar.rink`: the sheet is laid. pos = its centre on the ground or water; dir = his flat aim;
//   scale = radius (4); dur = how long it lasts (8).
// - `oskar.coldStorage`: the wall rises. pos = centre of its base; dir = the flat direction it faces
//   (the wall runs across it); scale = width in metres (6), or 0 when there was no room and nothing
//   rose (a puff of frost, a dull knock, most of the cooldown returned); dur = how long it stands (6),
//   or 0.4 for the puff.
// - `oskar.skate`: the glide begins. pos = his feet; dir = glide direction; scale = metres it will cover
//   (10); dur = its length in seconds.
// - `oskar.skateBreak`: the glide stopped short at an edge. pos = his feet; dir = glide direction;
//   scale 1; dur 0.3.
// - `oskar.frostShell`: a melee blow struck the shell and its owner was Chilled. pos = the attacker's
//   chest; scale 1; dur 0.4; target = the attacker.
// - `oskar.deepWinter`: the ultimate's wind-up (a palm raised, the air whitening). pos = centre of the
//   storm to be; scale = radius (8); dur = seconds until the storm drops.
// - `telegraph.circle` (Deep Winter): with the wind-up. pos = centre; scale = 8; dur = seconds until
//   the storm drops (0.7).
// - `oskar.cleanBreak`: a Frozen target was struck and the freeze ended. pos = the point of impact;
//   dir = the direction the blow travelled; scale 1; dur 0.4; target = the fighter freed.

import { v3, type Vec3 } from '../../core/math';
import { FluidKind, Surface, type FluidSample } from '../../world/api';
import { MoveMode } from '../physics/api';
import { chain, charged, flatAim, hitSpec, lerpRange, step } from '../kit';
import { defineConstruct, defineFighter, defineProjectile, defineZone } from '../registry';
import {
  HitFlag, Status,
  type AbilityDef, type Construct, type Fighter, type GuardDef, type ISim, type PassiveDef, type Range2,
} from '../types';

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/** Seconds a chip, a cone or a shell leaves its target Chilled. A second COLD hit inside it Freezes. */
const CHILL = 3;

const CHIP_DAMAGE: Range2 = [10, 14];
const CHIP_SPEED = 40;
const CHIP_RANGE = 30;

const BLOCK_MIN = 0.5;
const BLOCK_MAX = 1.4;
const BLOCK_DAMAGE: Range2 = [30, 60];
const BLOCK_KNOCK: Range2 = [8, 12];
const BLOCK_SPEED = 24;
const BLOCK_GRAVITY = 28;
const BLOCK_REACH = 20;
const BLOCK_BURST = 3;
const BLOCK_RADIUS: Range2 = [0.45, 0.7];
const BLOCK_CHILL = 4;
/** Seconds between the press and the moment a hold becomes the heavy (TUNING.heavyHoldThreshold). */
const HOLD_LEAD = 0.22;

const FLASH_COOLDOWN = 8;
const FLASH_REACH = 8;
const FLASH_HALF = 0.45;
const FLASH_WINDUP = 0.3;

const RINK_COOLDOWN = 12;
const RINK_RADIUS = 4;
const RINK_SECONDS = 8;
const RINK_REACH = 12;
const RINK_STRIDE = 1.3;
/** Traction left to an enemy on his ice. */
const ICE_TRACTION = 0.15;

const WALL_COOLDOWN = 12;
const WALL_WIDTH = 6;
const WALL_SECONDS = 6;
const WALL_REACH = 10;
/** The wall never rises closer to him than this. */
const WALL_NEAR = 3;
/** The wall will not rise on ground further than this below his feet (the floor of a chasm he is looking across). */
const WALL_DROP = 15;
/** Places tried along the aim, in metres from the first choice, when there is no room. */
const WALL_TRIES: readonly number[] = [0, 1.5, -1.5, 3, -3, -4.5, -6, -7];

const SKATE_COOLDOWN = 8;
const SKATE_DISTANCE = 10;
const SKATE_SPEED = 15;
const SKATE_TIME = 0.64;
const SKATE_EXIT = 7.6;
const SKATE_LOOK = 1.5;
const SKATE_MAX_DROP = 6;
/** Metres between patches of the ribbon, their radius, and how far above the ground he may be to lay one. */
const SKATE_STEP = 2.4;
const SKATE_PATCH = 1.8;
const SKATE_HEIGHT = 2.5;
/** Metres between floes laid on open water (they are 6 m across), and the spacing that keeps one under his feet. */
const FLOE_SPACING = 4.5;
const FLOE_UNDERFOOT = 2.6;
/** Speed he keeps when the glide ends on a floe: none, the blades bite and he stands where the ice is. */
const SKATE_SETTLE = 0;

const WINTER_RADIUS = 8;
const WINTER_SECONDS = 8;
const WINTER_REACH = 12;
const WINTER_WINDUP = 0.7;
const WINTER_EVERY = 1.5;
const WINTER_SIGHT = 10;

const CLEAN_BREAK = 1.3;

const scratchA: Vec3 = v3();
const scratchB: Vec3 = v3();
const scratchDir: Vec3 = v3();
const scratchFluid: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };

// ---------------------------------------------------------------------------
// Ice on open water
// ---------------------------------------------------------------------------

/**
 * Open water at (x, z) sets into one of the shared ice floes, exactly as a cold blast over water does,
 * unless a floe already lies within `spacing` metres. Returns whether one was laid.
 */
function layFloe(sim: ISim, f: Fighter, x: number, level: number, z: number, spacing: number): boolean {
  scratchB.x = x; scratchB.y = level; scratchB.z = z;
  const near: Construct[] = sim.constructsInSphere(scratchB, spacing + 4.5);
  for (let i = 0; i < near.length; i++) {
    const c = near[i];
    if (c.arch !== 'chem.ice') continue;
    const dx = c.pos.x - x, dz = c.pos.z - z;
    if (dx * dx + dz * dz < spacing * spacing) return false;
  }
  if (!sim.spawnConstruct(f, 'chem.ice', scratchB)) return false;
  sim.cue('chem.freeze', f, { pos: scratchB, scale: 3, dur: 0.6 });
  return true;
}

/**
 * The water at (x, z) when a body of water at least ankle-deep lies there and `footing` (the solid ground
 * under the point: the bed, a floe, a pier) does not stand clear of its surface. Null on land and over lava.
 */
function waterAt(sim: ISim, x: number, z: number, footing: number): FluidSample | null {
  const fl = sim.world.fluidAt(x, z, scratchFluid);
  if (!fl || fl.kind === FluidKind.Lava || fl.depth < 0.3 || footing > fl.level + 0.5) return null;
  return fl;
}

// ---------------------------------------------------------------------------
// Chips (strike)
// ---------------------------------------------------------------------------

// Every chip is COLD and Chills. The freeze is the world's own rule (COLD meeting Chilled), so the
// second chip on a target is the one that cases it.
defineProjectile({
  arch: 'oskar.chips', element: 'ice', speed: CHIP_SPEED, radius: [0.16, 0.24], life: 1, range: CHIP_RANGE,
  hit: hitSpec(CHIP_DAMAGE[0], 'cold', 'ice', { knock: 2, statuses: [[Status.Chilled, CHILL]] }),
  damage: CHIP_DAMAGE, knock: [2, 3.5],
});

function chip(sim: ISim, f: Fighter, side: number, charge: number): void {
  sim.spawnProjectile(f, 'oskar.chips', { origin: sim.muzzle(f, side, scratchA), charge });
}

const chips = chain(
  {
    id: 'oskar.chips', name: 'Chips', icon: 'shard',
    text: 'Flick ice shards out to 30 m: each one Chills for 3 s, and a shard that hits a Chilled target Freezes it for 1 s.',
    ai: { role: 'poke', range: [6, 26], lead: CHIP_SPEED },
  },
  step(0.12, 0.22, 'palmL', (sim, f) => { chip(sim, f, -1, 0); }),
  step(0.12, 0.22, 'palmR', (sim, f) => { chip(sim, f, 1, 0); }),
  step(0.14, 0.24, 'throwR', (sim, f) => { chip(sim, f, 1, 1); }),
);

// ---------------------------------------------------------------------------
// Block Drop (heavy)
// ---------------------------------------------------------------------------

defineProjectile({
  arch: 'oskar.blockDrop', element: 'ice', speed: BLOCK_SPEED, gravity: BLOCK_GRAVITY, radius: BLOCK_RADIUS, life: 3,
  hit: hitSpec(BLOCK_DAMAGE[0], 'cold', 'ice', {
    knock: BLOCK_KNOCK[0], guardBreak: true, weight: 'heavy', statuses: [[Status.Chilled, BLOCK_CHILL]],
  }),
  damage: BLOCK_DAMAGE, knock: BLOCK_KNOCK,
  explode: { radius: BLOCK_BURST, falloff: 0.5 },
});

const blockDrop = charged(
  {
    id: 'oskar.blockDrop', name: 'Block Drop', icon: 'boulder',
    text: 'Hold to grow a block of ice, then lob it up to 20 m: it bursts over 3 m for 30 to 60, Chills for 4 s and breaks guards.',
    min: BLOCK_MIN, max: BLOCK_MAX, recover: 0.4, pose: 'lob', moveMul: 0.7,
    ai: { role: 'burst', range: [6, 18], lead: BLOCK_SPEED, arc: BLOCK_GRAVITY, ground: true, hold: 1.1 },
  },
  (sim, f, charge) => {
    const from = sim.muzzle(f, 0, scratchA);
    const eye = sim.eye(f, scratchB);
    const ex = eye.x, ey = eye.y, ez = eye.z;
    const t = sim.aimPoint(f, BLOCK_REACH, scratchB);
    // the ground (or water) under the point he is looking at
    let floor = sim.col.groundHeight(t.x, t.z, t.y + 0.5);
    const fl = sim.world.fluidAt(t.x, t.z, scratchFluid);
    if (fl && fl.level > floor) floor = fl.level;
    // looking at nothing within reach: the block comes down under the end of the look
    if (Math.hypot(t.x - ex, t.y - ey, t.z - ez) > BLOCK_REACH - 0.5 && t.y > floor) t.y = floor;
    // where the ring is drawn: on the ground under the point, unless the point is a wall face well above it
    let markX = t.x, markY = t.y - floor < 2.2 ? floor : t.y, markZ = t.z;
    // a block thrown at the ground is aimed so that it touches down on the mark, not short of it
    const radius = lerpRange(BLOCK_RADIUS, charge);
    if (t.y - floor < radius) t.y = floor + radius;
    const dx = t.x - from.x, dy = t.y - from.y, dz = t.z - from.z;
    const d = Math.hypot(dx, dz);
    const s2 = BLOCK_SPEED * BLOCK_SPEED;
    const dir = scratchDir;
    let time: number;
    if (d < 0.75) {
      // at his own feet or straight overhead: thrown the way he looks
      sim.aimDir(f, dir);
      time = Math.hypot(dx, dy, dz) / BLOCK_SPEED;
    } else {
      const disc = s2 * s2 - BLOCK_GRAVITY * (BLOCK_GRAVITY * d * d + 2 * dy * s2);
      // the flatter of the two arcs that pass through the point; out of reach, the longest throw there is
      const tan = disc >= 0 ? (s2 - Math.sqrt(disc)) / (BLOCK_GRAVITY * d) : 1;
      const cos = 1 / Math.sqrt(1 + tan * tan);
      const sin = tan * cos;
      dir.x = (dx / d) * cos; dir.y = sin; dir.z = (dz / d) * cos;
      if (disc >= 0) {
        time = d / (BLOCK_SPEED * cos);
      } else {
        // it falls short: the ring goes where the throw comes back down to the ground
        const vy = BLOCK_SPEED * sin;
        const drop = from.y - floor;
        time = (vy + Math.sqrt(vy * vy + 2 * BLOCK_GRAVITY * (drop > 0 ? drop : 0))) / BLOCK_GRAVITY;
        markX = from.x + dir.x * BLOCK_SPEED * time; markZ = from.z + dir.z * BLOCK_SPEED * time;
        markY = sim.col.groundHeight(markX, markZ, from.y + 0.5);
      }
    }
    sim.spawnProjectile(f, 'oskar.blockDrop', { origin: from, dir, charge });
    scratchB.x = markX; scratchB.y = markY; scratchB.z = markZ;
    sim.cue('telegraph.circle', f, { pos: scratchB, scale: BLOCK_BURST, dur: time });
  },
);
blockDrop.start = (sim, f) => {
  sim.cue('oskar.blockDropCharge', f, { scale: BLOCK_BURST, dur: BLOCK_MAX - HOLD_LEAD, target: f.id });
};

// ---------------------------------------------------------------------------
// Flash Freeze (signature)
// ---------------------------------------------------------------------------

// COLD does the rest: a Soaked target is flash-frozen for 1.2 s and a Chilled one Frozen for 1 s.
const FLASH_HIT = hitSpec(15, 'cold', 'ice', { knock: 3, statuses: [[Status.Chilled, CHILL]] });

const flashFreeze: AbilityDef = {
  id: 'oskar.flashFreeze', name: 'Flash Freeze', slot: 'signature', icon: 'cone', cooldown: FLASH_COOLDOWN,
  text: 'Breathe a cone of frost 8 m long: 15 damage and Chilled, and anyone Soaked or already Chilled is Frozen instead.',
  start: (sim, f) => { sim.cue('telegraph.cone', f, { scale: FLASH_REACH, dur: FLASH_WINDUP }); },
  steps: [step(FLASH_WINDUP, 0.3, 'pushBoth', (sim, f) => {
    sim.cue('oskar.flashFreeze', f, { scale: FLASH_REACH, dur: 0.35 });
    sim.hitCone(f, FLASH_REACH, FLASH_HALF, FLASH_HIT, { ability: 'oskar.flashFreeze' });
  })],
  ai: { role: 'control', range: [0, 7] },
};

// ---------------------------------------------------------------------------
// Rink (tech1)
// ---------------------------------------------------------------------------

// Two zones in one place: the sheet takes the footing from his enemies, the stride gives his side speed.
defineZone({
  arch: 'oskar.rink', element: 'ice', verb: 'cold', radius: RINK_RADIUS, height: 2, life: RINK_SECONDS,
  affects: 'enemies', tractionMul: ICE_TRACTION, growFrom: 0.3, growTime: 0.4,
});
defineZone({
  arch: 'oskar.rinkStride', element: 'ice', verb: 'none', radius: RINK_RADIUS, height: 2, life: RINK_SECONDS,
  affects: 'allies', speedMul: RINK_STRIDE,
});

const rink: AbilityDef = {
  id: 'oskar.rink', name: 'Rink', slot: 'tech1', icon: 'sheet', cooldown: RINK_COOLDOWN,
  text: 'Lay an 8 m sheet of ice at your aim for 8 s: enemies on it slide, while you and your allies keep your feet and move 30% faster.',
  steps: [step(0.3, 0.3, 'sweep', (sim, f) => {
    const p = sim.aimGround(f, RINK_REACH, scratchA);
    // over open water the sheet is a floe on the surface
    const w = waterAt(sim, p.x, p.z, p.y);
    if (w) {
      if (w.level > p.y) p.y = w.level;
      layFloe(sim, f, p.x, w.level, p.z, 3);
    }
    sim.spawnZone(f, 'oskar.rink', p);
    sim.spawnZone(f, 'oskar.rinkStride', p);
    sim.cue('oskar.rink', f, { pos: p, dir: flatAim(sim, f, scratchDir), scale: RINK_RADIUS, dur: RINK_SECONDS });
  })],
  ai: { role: 'zone', range: [0, 11], ground: true },
};

// ---------------------------------------------------------------------------
// Cold Storage (tech2)
// ---------------------------------------------------------------------------

defineConstruct({
  arch: 'oskar.coldStorage', element: 'ice', shape: 'wall', size: [WALL_WIDTH, 3, 0.8], hp: 200, life: WALL_SECONDS,
  riseTime: 0.3, surface: Surface.Ice,
  // ice needs no footing: he can raise it from the air or the water
  needsGround: false,
});

const coldStorage: AbilityDef = {
  id: 'oskar.coldStorage', name: 'Cold Storage', slot: 'tech2', icon: 'wall', cooldown: WALL_COOLDOWN,
  text: 'Raise a wall of ice 6 m wide and 3 m tall across your aim, up to 10 m away: it has 200 health and stands for 6 s.',
  steps: [step(0.3, 0.3, 'palmL', (sim, f) => {
    const pos = f.body.pos;
    const d = flatAim(sim, f, scratchDir);
    const p = sim.aimGround(f, WALL_REACH, scratchA);
    let dist = (p.x - pos.x) * d.x + (p.z - pos.z) * d.z;
    if (dist < WALL_NEAR) dist = WALL_NEAR;
    const top = (p.y > pos.y ? p.y : pos.y) + 2;
    let wall: Construct | null = null;
    for (let i = 0; i < WALL_TRIES.length && !wall; i++) {
      const at = dist + WALL_TRIES[i];
      if (at < WALL_NEAR - 0.01) continue;
      scratchB.x = pos.x + d.x * at; scratchB.z = pos.z + d.z * at;
      scratchB.y = sim.col.groundHeight(scratchB.x, scratchB.z, top);
      if (pos.y - scratchB.y > WALL_DROP) continue;
      wall = sim.spawnConstruct(f, 'oskar.coldStorage', scratchB);
    }
    if (wall) {
      sim.cue('oskar.coldStorage', f, { pos: wall.pos, dir: d, scale: WALL_WIDTH, dur: WALL_SECONDS });
      return;
    }
    // no room anywhere along the aim (deep water, lava, a chasm, a crowd): nothing rises and most of the cooldown comes back
    scratchB.x = pos.x + d.x * dist; scratchB.z = pos.z + d.z * dist; scratchB.y = p.y;
    sim.cue('oskar.coldStorage', f, { pos: scratchB, dir: d, scale: 0, dur: 0.4 });
    sim.adjustCooldown(f, 'tech2', -(WALL_COOLDOWN - 1));
  })],
  ai: { role: 'wall', range: [4, 14], ground: true },
};

// ---------------------------------------------------------------------------
// Skate (mobility)
// ---------------------------------------------------------------------------

defineZone({
  arch: 'oskar.skateIce', element: 'ice', verb: 'cold', radius: SKATE_PATCH, height: 2, life: 5,
  affects: 'enemies', tractionMul: ICE_TRACTION,
});

/** True when the ground `dist` metres ahead is lava or a drop too deep to glide over. Open water carries him. */
function edgeAhead(sim: ISim, f: Fighter, dx: number, dz: number, dist: number): boolean {
  const pos = f.body.pos;
  const x = pos.x + dx * dist, z = pos.z + dz * dist;
  let floor = sim.col.groundHeight(x, z, pos.y + 1);
  const fl = sim.world.fluidAt(x, z, scratchFluid);
  if (fl && fl.level > floor) {
    if (fl.kind === FluidKind.Lava) return true;
    floor = fl.level;
  }
  return pos.y - floor > SKATE_MAX_DROP;
}

/**
 * One patch of the ribbon under him: frosted ground on land, a floe on water, nothing from high in the air.
 * Returns whether he is on the water (where the ice under him is a floe).
 */
function layIce(sim: ISim, f: Fighter, spacing: number): boolean {
  const pos = f.body.pos;
  f.vars.skateX = pos.x; f.vars.skateZ = pos.z;
  const ground = sim.col.groundHeight(pos.x, pos.z, pos.y + 0.5);
  const w = waterAt(sim, pos.x, pos.z, ground);
  if (w) {
    if (pos.y - w.level > SKATE_HEIGHT) return false;
    layFloe(sim, f, pos.x, w.level, pos.z, spacing);
    return true;
  }
  if (pos.y - ground > SKATE_HEIGHT) return false;
  scratchA.x = pos.x; scratchA.y = ground; scratchA.z = pos.z;
  sim.spawnZone(f, 'oskar.skateIce', scratchA);
  return false;
}

const skate: AbilityDef = {
  id: 'oskar.skate', name: 'Skate', slot: 'mobility', icon: 'glide', cooldown: SKATE_COOLDOWN,
  text: 'Glide 10 m the way you look, over land or water, leaving a ribbon of ice that enemies slide on for 5 s.',
  canUse: (sim, f) => !sim.hasStatus(f, Status.Rooted),
  steps: [step(0, 0.1, 'dash', (sim, f) => {
    const body = f.body;
    f.vars.skate = 0;
    sim.setMode(f, MoveMode.Surf, SKATE_TIME + 0.1);
    if (body.mode !== MoveMode.Surf) return;
    const d = flatAim(sim, f, scratchDir);
    body.vel.x = d.x * SKATE_SPEED; body.vel.z = d.z * SKATE_SPEED;
    // in the air the glide carries him level before he falls
    if (!body.grounded && body.vel.y < 0) body.vel.y = 0;
    f.vars.skate = 1;
    sim.cue('oskar.skate', f, { pos: body.pos, dir: d, scale: SKATE_DISTANCE, dur: SKATE_TIME });
    layIce(sim, f, FLOE_SPACING);
  })],
  sustain: {
    duration: SKATE_TIME, background: true,
    tick: (sim, f, _dt, t) => {
      if (f.vars.skate !== 1) return;
      const body = f.body;
      if (body.mode !== MoveMode.Surf) { f.vars.skate = 0; return; }
      const mx = body.pos.x - (f.vars.skateX ?? body.pos.x), mz = body.pos.z - (f.vars.skateZ ?? body.pos.z);
      if (mx * mx + mz * mz >= SKATE_STEP * SKATE_STEP) layIce(sim, f, FLOE_SPACING);
      if (!body.grounded) return;
      const speed = Math.hypot(body.vel.x, body.vel.z);
      if (speed < 1) return;
      const dx = body.vel.x / speed, dz = body.vel.z / speed;
      if (!edgeAhead(sim, f, dx, dz, SKATE_LOOK)) return;
      // the blades will not carry him off a cliff or into lava: he stops at the edge
      f.vars.skate = 0;
      sim.setMode(f, MoveMode.Normal);
      body.vel.x = 0; body.vel.z = 0;
      scratchDir.x = dx; scratchDir.y = 0; scratchDir.z = dz;
      sim.cue('oskar.skateBreak', f, { pos: body.pos, dir: scratchDir, scale: 1, dur: 0.3 });
      // stopped before it began: most of the cooldown comes back
      if (t < 0.15) sim.adjustCooldown(f, 'mobility', -(SKATE_COOLDOWN - 1));
    },
    end: (sim, f, interrupted) => {
      const riding = f.vars.skate === 1;
      f.vars.skate = 0;
      const body = f.body;
      if (!riding || interrupted || body.mode !== MoveMode.Surf) return;
      sim.setMode(f, MoveMode.Normal);
      // the ribbon reaches the place he steps off; over water that is a floe under his feet, and he stops on it
      const keep = layIce(sim, f, FLOE_UNDERFOOT) ? SKATE_SETTLE : SKATE_EXIT;
      const speed = Math.hypot(body.vel.x, body.vel.z);
      if (speed > keep) { body.vel.x *= keep / speed; body.vel.z *= keep / speed; }
    },
  },
  ai: { role: 'escape', range: [0, 14] },
};

// ---------------------------------------------------------------------------
// Frost Shell (guard)
// ---------------------------------------------------------------------------

const FROST_BITE = hitSpec(0, 'none', 'ice', { statuses: [[Status.Chilled, CHILL]], unblockable: true });

const frostShell: GuardDef = {
  name: 'Frost Shell', icon: 'shield',
  text: 'Frontal hits lose 60% of their damage but you cannot move, and anyone who strikes the shell in melee is Chilled for 3 s.',
  reduction: 0.6, moveMul: 0,
  onBlock: (sim, f, attacker, spec) => {
    if (!attacker || !spec.melee || !attacker.alive) return;
    sim.hit(f, attacker, FROST_BITE, { ability: 'oskar.frostShell' });
    sim.cue('oskar.frostShell', f, { pos: sim.chest(attacker, scratchA), scale: 1, dur: 0.4, target: attacker.id });
  },
};

// ---------------------------------------------------------------------------
// Deep Winter (ultimate)
// ---------------------------------------------------------------------------

// Each gust is COLD and leaves Chilled for longer than the gap to the next, so the storm alone cases
// its victims in ice once they have stood through two gusts (the world's rule again).
defineZone({
  arch: 'oskar.deepWinter', element: 'ice', verb: 'cold', radius: WINTER_RADIUS, height: 6, life: WINTER_SECONDS,
  affects: 'enemies',
  // sight is cut to 10 m for as long as they stay inside
  statuses: [[Status.Blinded, 0.4, WINTER_SIGHT]],
  tickEvery: WINTER_EVERY,
  hit: hitSpec(8, 'cold', 'ice', { weight: 'ult', statuses: [[Status.Chilled, 2]] }),
  growFrom: 0.4, growTime: 0.5,
});

const deepWinter: AbilityDef = {
  id: 'oskar.deepWinter', name: 'Deep Winter', slot: 'ultimate', icon: 'snow', cooldown: 0, moveMul: 0.5,
  text: 'Drop a 16 m blizzard at your aim for 8 s: enemies inside see only 10 m and every 1.5 s a gust deals 8 and Chills them.',
  start: (sim, f) => {
    const p = sim.aimGround(f, WINTER_REACH, scratchA);
    const w = waterAt(sim, p.x, p.z, p.y);
    if (w && w.level > p.y) p.y = w.level;
    f.vars.winterX = p.x; f.vars.winterY = p.y; f.vars.winterZ = p.z;
    sim.cue('telegraph.circle', f, { pos: p, scale: WINTER_RADIUS, dur: WINTER_WINDUP });
    sim.cue('oskar.deepWinter', f, { pos: p, scale: WINTER_RADIUS, dur: WINTER_WINDUP });
  },
  steps: [step(WINTER_WINDUP, 0.4, 'channel', (sim, f) => {
    const pos = f.body.pos;
    scratchA.x = f.vars.winterX ?? pos.x; scratchA.y = f.vars.winterY ?? pos.y; scratchA.z = f.vars.winterZ ?? pos.z;
    sim.spawnZone(f, 'oskar.deepWinter', scratchA);
  })],
  ai: { role: 'zone', range: [0, 14], ground: true },
};

// ---------------------------------------------------------------------------
// Clean Break (passive)
// ---------------------------------------------------------------------------

const cleanBreak: PassiveDef = {
  name: 'Clean Break',
  text: 'Hits on Frozen targets deal 30% more and end the freeze.',
  outgoing: (sim, f, victim, spec) => {
    if (spec.damage > 0 && sim.hasStatus(victim, Status.Frozen)) {
      spec.damage *= CLEAN_BREAK;
      // remembered until the hit comes back resolved (see `landed`)
      f.vars['break' + victim.id] = sim.time;
    }
    return spec;
  },
  landed: (sim, f, res) => {
    // the blizzard's gusts are the storm's, not his hand's: they neither gain the bonus nor break the ice
    if ((res.flags & HitFlag.World) !== 0) return;
    const key = 'break' + res.victim;
    const at = f.vars[key];
    if (at === undefined || at < 0) return;
    f.vars[key] = -1;
    if (res.damage <= 0 || sim.time - at > 1) return;
    const victim = sim.fighters.get(res.victim);
    if (!victim || !sim.hasStatus(victim, Status.Frozen)) return;
    sim.clearStatus(victim, Status.Frozen);
    sim.cue('oskar.cleanBreak', f, { pos: res.point, dir: res.dir, scale: 1, dur: 0.4, target: victim.id });
  },
};

// ---------------------------------------------------------------------------
// The fighter
// ---------------------------------------------------------------------------

export const OSKAR = defineFighter({
  id: 'oskar',
  name: 'Oskar Brandvold',
  title: 'the Icecutter',
  school: 'Tidecaller · ice',
  faction: 'Ashen Court',
  role: 'Trap controller',
  difficulty: 2,
  quote: "You're not an enemy. You're inventory.",
  bio: 'Foreman of the ice harvest. Oskar lays the ground first and fights second, and by then the footing is his.',
  element: 'ice',
  colors: [0xbfe9f5, 0x3a4e63, 0xf2f2f2],
  maxHp: 200,
  abilities: {
    strike: chips,
    heavy: blockDrop,
    signature: flashFreeze,
    tech1: rink,
    tech2: coldStorage,
    mobility: skate,
    ultimate: deepWinter,
  },
  guard: frostShell,
  passive: cleanBreak,
});
