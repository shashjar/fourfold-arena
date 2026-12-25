// The echoes of Last Lantern (`creature.*`): how the four hostile kits look and sound.
//
// Ash, salt, slag and a bell that was never rung. None of them has a face, a hand or a voice, so nothing here
// comes from a palm or a mouth: effects start at the heart, at a crack, at the crown or at the rim, and every
// one is made of the creature's own material. They are seen from the outside and mostly at night, so each
// attack has one bright accent (ember orange, brine glint, molten orange, static blue-white) and the rest is
// matter that catches the moon: ash, grit, dust, iron.
//
// Bodies have no `hand()` worth using; anchors are worked out from the simulated body instead (`axis`,
// `facing`), which also keeps them right when a pose leans the whole shell.
//
// Knock-outs: the combat view has no per-fighter knock-out hook, so the first creature skin that runs in a
// session subscribes to the simulation's `ko` event itself (`watchFalls`) and plays the material falling apart.

import type { LoopHandle } from '../../../audio';
import { v3, type Vec3 } from '../../../core/math';
import { HitFlag, type Fighter, type HitResult, type ISim, type Projectile, type RemoveReason, type SimEvents, type Zone } from '../../../sim/types';
import {
  EFFECT_MATERIALS as MAT, crescentGeometry,
  type EffectParams, type LightHandle, type LightningDef, type MeshEffectHandle, type ParticleDef, type ParticleEmitter, type ParticleOverrides,
  type ParticlePreset, type RibbonHandle, type Vfx,
} from '../../vfx';
import {
  skinAction, skinCue, skinHit, skinOwnsDash, skinOwnsFall, skinProjectile, skinStart, skinZone, type ActionView, type EntityView, type FxCtx,
} from '../api';
import { UP, chunks, copyV, fitToEye, flashAt, flatDir, puff, rand01, ring, setV, sfx, sfxLoop, stamp, unit } from '../util';

// ---------------------------------------------------------------------------
// Palette (the definitions' own colours, plus what their matter does when it is hot, wet or broken)
// ---------------------------------------------------------------------------

const ASH = 0x5a544e, ASH_PALE = 0xd8d2c8, EMBER = 0xff7a3c;
const SALT = 0xcfd8d6, SALT_BRIGHT = 0xf2f6f0, SEA = 0x7fa39b, BRINE = 0xb9dccf;
const SLAG = 0x3b3432, RUST = 0x8a4a2a, MOLTEN = 0xffb347, MOLTEN_HOT = 0xffe2a0;
const IRON = 0x2e3138, IRON_BLUE = 0x6f7f96, STATIC = 0xa8e6ff, NOTE = 0x8fa6c4;
const GROUND_DUST = 0xc9b89a;

const FORWARD: Readonly<Vec3> = Object.freeze({ x: 0, y: 0, z: -1 });
const tA = v3(), tB = v3(), tC = v3(), tD = v3(), tE = v3();

// ---------------------------------------------------------------------------
// Particles of their matter
// ---------------------------------------------------------------------------

/** Flakes of ash that hang, turn and go with the wind. */
const ASH_FLECKS: ParticleDef = {
  shape: 'shard', count: 16, rate: 30, spread: Math.PI, speed: [0.8, 3.2], life: [0.7, 1.5], jitter: 0.15,
  size: [0.03, 0.07], drag: 2.4, gravity: 0.12, turbulence: 0.5, turbulenceFreq: 0.8, wind: 0.9, spin: [3, 8],
  color: ASH_PALE, colorEnd: ASH, opaque: 1, lit: 1, fadeIn: 0.03, fadeOut: 0.4, variance: 0.3,
};
/** A small grey breath of ash. */
const ASH_PUFF: ParticleDef = {
  shape: 'smoke', count: 5, rate: 10, spread: Math.PI, speed: [0.4, 1.6], life: [0.6, 1.2], jitter: 0.1,
  size: [0.3, 0.55], sizeEnd: 2.2, sizeCurve: 0.55, drag: 2.6, gravity: -0.05, wind: 0.8, spin: [0.2, 0.8],
  color: 0x9a948c, colorEnd: ASH, alpha: 0.5, opaque: 1, lit: 1, fadeIn: 0.06, fadeOut: 0.6,
};
/** Ash drawn inward: the swirl pulling tight, or gathering again. */
const ASH_GATHER: ParticleDef = {
  shape: 'shard', count: 16, spread: Math.PI, offset: [0.45, 0.8], speed: [-3.4, -2.2], life: [0.2, 0.3],
  size: [0.03, 0.06], spin: [4, 9], color: ASH_PALE, colorEnd: ASH, opaque: 1, lit: 1, fadeIn: 0.25, fadeOut: 0.1, variance: 0.3,
};
/** Grains of salt thrown up: they bounce and lie. */
const SALT_GRIT: ParticleDef = {
  shape: 'shard', count: 14, rate: 30, dir: UP, spread: 1.0, speed: [1.5, 5], life: [0.7, 1.3],
  size: [0.03, 0.07], gravity: 1, bounce: 0.25, spin: [5, 12],
  color: SALT_BRIGHT, colorEnd: SALT, opaque: 1, lit: 1, fadeIn: 0.01, fadeOut: 0.2, variance: 0.2,
};
/** Pale salt dust. */
const SALT_DUST: ParticleDef = {
  shape: 'smoke', count: 6, rate: 10, dir: UP, spread: 1.2, speed: [0.4, 1.6], life: [0.8, 1.5], jitter: 0.15,
  size: [0.4, 0.7], sizeEnd: 2.1, sizeCurve: 0.55, drag: 2.6, gravity: -0.02, wind: 0.4, spin: [0.2, 0.6],
  color: 0xe6ecea, colorEnd: SALT, alpha: 0.42, opaque: 1, lit: 1, fadeIn: 0.06, fadeOut: 0.6,
};
/** Thick drops of brine: greener and heavier than water. */
const BRINE_DROPS: ParticleDef = {
  shape: 'droplet', count: 12, rate: 30, spread: 0.6, speed: [2, 6], life: [0.4, 0.8],
  size: [0.05, 0.1], sizeEnd: 0.6, stretch: 0.02, drag: 0.5, gravity: 1,
  color: 0xe2f3ec, colorEnd: SEA, intensity: 0.95, alpha: 0.9, opaque: 0.8, fadeIn: 0.01, fadeOut: 0.3,
};
/**
 * Heat coming through the Slagback's cracks. Spawned on a shell about the size of its trunk: the slag plates hide
 * what is behind them, so it shows in the gaps and licks out past the edges.
 */
const CRACK_FLAME: ParticleDef = {
  shape: 'smoke', count: 8, rate: 40, spread: Math.PI, offset: [0.6, 0.78], speed: [0.1, 0.5], life: [0.25, 0.5],
  size: [0.2, 0.36], sizeEnd: 0.3, sizeCurve: 1.4, gravity: -0.9, spin: [0.5, 2],
  color: 0xffd27a, colorMid: 0xff8a2a, colorEnd: 0xc9401a, colorMidAt: 0.3, intensity: 1.5, intensityEnd: 0.8,
  opaque: 0.3, opaqueEnd: 0.1, fadeIn: 0.08, fadeOut: 0.45, variance: 0.2,
};
/** The heart flaring: overlapping soft glows, so more of them a second is a brighter heart. */
const HEART_FLARE: ParticleDef = {
  shape: 'soft', count: 1, rate: 10, speed: 0, life: [0.2, 0.3], size: [0.7, 1], sizeEnd: 1.2,
  color: MOLTEN, colorEnd: 0xd9601c, intensity: 0.9, intensityEnd: 0.3, alpha: 0.5, fadeIn: 0.3, fadeOut: 0.6, variance: 0.1,
};
/** Static pouring upward off the bell. */
const STATIC_RISE: ParticleDef = {
  shape: 'spark', count: 12, rate: 60, dir: UP, spread: 0.2, speed: [7, 15], life: [0.3, 0.6], jitter: 0.3,
  size: [0.04, 0.07], stretch: 0.06, drag: 0.6, turbulence: 0.2, turbulenceFreq: 5,
  color: 0xffffff, colorMid: STATIC, colorEnd: IRON_BLUE, colorMidAt: 0.3, intensity: 5, intensityEnd: 1.5,
  fadeIn: 0.02, fadeOut: 0.4, variance: 0.4,
};
/** What hangs in the air after the Unringing: motes that do not move, for the silence. */
const HUSH_MOTES: ParticleDef = {
  shape: 'soft', count: 44, spread: Math.PI, jitter: { x: 6, y: 1.6, z: 6 }, speed: [0, 0.12], life: [1.8, 3], delay: [0.3, 0.8],
  size: [0.06, 0.13], drag: 3, color: 0xcfe0f5, colorEnd: NOTE, intensity: 1.6, intensityEnd: 0.5, fadeIn: 0.3, fadeOut: 0.6,
};
/** The lift of the Unringing: thin lines going straight up everywhere inside the shock. */
const LIFT_LINES: ParticleDef = {
  shape: 'spark', count: 34, dir: UP, spread: 0.06, jitter: { x: 7, y: 0.3, z: 7 }, speed: [5, 10], life: [0.35, 0.7],
  size: [0.05, 0.08], stretch: 0.09, drag: 1.2,
  color: 0xdcecff, colorEnd: IRON_BLUE, intensity: 2.2, intensityEnd: 0.8, alpha: 0.8, fadeIn: 0.1, fadeOut: 0.5,
};

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

/** A dart of hot ash. */
const ASH_DART: EffectParams = { ...MAT.flame, intensity: 1.3, opaque: 0.5, tile: [2, 1], scroll: [0, -3], heatBias: -0.3, softness: 0.3 };
/** The grey sheet an Ashmote becomes when it scatters. */
const ASH_SHEET: EffectParams = { color: 0xb4aea6, intensity: 0.85, opaque: 0.9, lit: 0.8, alpha: 0.75, tile: [4, 1], scroll: [-2.4, 0], softness: 0.3, heat: 1, heatBias: 0.4, maskPower: 0.7, side: 'double' };
/** Brine: water gone green and cloudy with salt. */
const BRINE_GLOB: EffectParams = { ...MAT.water, tint: 0xc4e6b4, displace: 0.22, displaceTile: 0.9, displaceSpeed: 3 };
/** A slab of salt crust. */
const SALT_SLAB: EffectParams = { ...MAT.rock, color: 0xb4bfbc, intensity: 0.9 };
/** Clinker: the crust on a gob of slag, eaten through so the melt shows. */
const SLAG_CRUST: EffectParams = { ...MAT.rock, color: 0x4a403c, erode: 0.18, softness: 0.04, tile: [3, 3], edgeColor: MOLTEN, edgeWidth: 5, heatBias: 0.25 };
/** The melt under it. */
const SLAG_MELT: EffectParams = { ...MAT.fireball, intensity: 1.35, erode: 0.05, heatBias: -0.12 };
/** The sweep of the bell's rim: iron, air and dust, no light in it. */
const BELL_SWEEP: EffectParams = { color: 0x8794a8, intensity: 0.9, opaque: 0.6, lit: 0.6, alpha: 0.8, tile: [4, 1], scroll: [-3.2, 0], softness: 0.14, heat: 1, heatBias: 0.35, maskPower: 0.9, side: 'double' };
/** Gathered static. */
const STATIC_KNOT: EffectParams = { ...MAT.plasma, tint: STATIC, intensity: 1.7 };
/** The column of static before the Unringing. */
const STATIC_COLUMN: EffectParams = { ...MAT.plasma, tint: STATIC, intensity: 1.3, alpha: 0.5, tile: [5, 2], scroll: [0, -4.5], softness: 0.35, displace: 0.12, fadeUV: [0, 0, 0.06, 0.7], side: 'double' };
/** The note: a grey-blue shell that is only an edge. */
const NOTE_SHELL: EffectParams = { color: NOTE, intensity: 1.4, alpha: 0.4, rim: 2.2, tile: [9, 3], scroll: [0, 1.4], softness: 0.4, heat: 1.6, heatBias: 0.3, side: 'double' };

/** The Dull Toll's sweep: a flat blade as wide as the real cone (0.9 rad to each side). */
const TOLL_BLADE = crescentGeometry(1.8, 0.5, 24);
/** A shockwave's thin leading edge runs a quarter past the radius it is given: pass this much of a hit radius to end on it. */
const EDGE = 0.8;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Height of a creature's figure: 1.8 m at scale 1. */
const tallOf = (f: Fighter): number => 1.8 * (f.def.scale ?? 1);

/** A point on the creature's axis at a fraction of its height. */
function axis(f: Fighter, frac: number, out: Vec3): Vec3 {
  const p = f.body.pos;
  return setV(out, p.x, p.y + tallOf(f) * frac, p.z);
}

/** The flat direction it is attacking in. */
function facing(fx: FxCtx, f: Fighter, out: Vec3): Vec3 {
  return flatDir(fx.sim.aimDir(f, out), out);
}

/** `from` moved `dist` along a flat direction, turned `turn` radians to the creature's left. */
function along(from: Vec3, dir: Vec3, dist: number, turn: number, out: Vec3): Vec3 {
  const c = Math.cos(turn), s = Math.sin(turn);
  return setV(out, from.x + (dir.x * c + dir.z * s) * dist, from.y, from.z + (-dir.x * s + dir.z * c) * dist);
}

/** The same point dropped onto the ground. */
function grounded(fx: FxCtx, p: Vec3): Vec3 {
  p.y = fx.ground(p.x, p.z);
  return p;
}

const ov: ParticleOverrides = {};
/** A burst that waits `delay` seconds before it shows. */
function late(vfx: Vfx, preset: ParticlePreset | ParticleDef, pos: Vec3, delay: number, scale = 1, tint?: number, countScale = 1, dir?: Vec3): void {
  ov.scale = scale;
  ov.tint = tint;
  ov.countScale = countScale * vfx.detailAt(pos);
  ov.dir = dir;
  ov.delay = delay;
  vfx.burst(preset, pos, ov);
  ov.delay = 0;
}

const boltDef: LightningDef = { from: v3(), to: v3(), width: 0.2, life: 0.2, forks: 0, color: STATIC, jaggedness: 0.16, flickers: 2, impact: false };
/** One crawl of static between two points (no impact burst of its own). */
function arc(vfx: Vfx, from: Vec3, to: Vec3, width: number, life: number, forks: number, seed: number): void {
  copyV(boltDef.from as Vec3, from);
  copyV(boltDef.to as Vec3, to);
  boltDef.width = width;
  boltDef.life = life;
  boltDef.forks = forks;
  boltDef.seed = seed;
  vfx.lightning(boltDef);
}

/** True when the camera looks out of this creature (only ever in the arena): body effects are held back. */
const viewed = (fx: FxCtx, f: Fighter): boolean => fx.viewId === f.id;

// ---------------------------------------------------------------------------
// Knock-outs: the material falls apart
// ---------------------------------------------------------------------------

const watched = new WeakMap<ISim, FxCtx>();

/**
 * Arms the knock-out effects for this simulation. There is no knock-out hook in the skin API, so every skin
 * below calls this first; the first call per simulation subscribes to its `ko` event. (A creature knocked out
 * before any creature skin has run in the session gets only the generic knock-out burst.)
 */
function watchFalls(fx: FxCtx): void {
  const sim = fx.sim;
  const had = watched.has(sim);
  watched.set(sim, fx);
  if (had) return;
  sim.events.on('ko', (e) => {
    const now = watched.get(sim);
    if (!now) return;
    try { fallApart(now, e); } catch (err) { console.error('[creatures] knock-out effect failed', err); }
  });
  // A blow struck from an ability's sustain tick carries no ability id, so it never reaches a hit skin.
  // Shoulder In strikes that way: catch it here by what the attacker is doing.
  sim.events.on('hit', (r) => {
    if (r.ability) return;
    const now = watched.get(sim);
    if (!now) return;
    if (sim.fighters.get(r.attacker)?.action?.ability.id !== 'creature.slagback.shoulder') return;
    try { bargeLands(now, r); } catch (err) { console.error('[creatures] barge hit effect failed', err); }
  });
}
// armed as soon as a view exists, so the first creature to fall already comes apart its own way
skinStart(watchFalls);
// none of them falls over like a person: the body goes at once and the break-up below is all that is left
for (const id of ['creature.ashmote', 'creature.brinecough', 'creature.slagback', 'creature.unrung']) skinOwnsFall(id);
// Scatter is blown ash, not a streak of light
skinOwnsDash('creature.ashmote');

/**
 * A cloud that keeps pouring off the body for `seconds` and then stops by itself. Knock-outs have no per-frame
 * hook, and the body still topples like a person: this hides it while it goes (in Last Lantern it is taken away
 * 1.2 s after the knock-out, inside the cloud).
 */
function veil(vfx: Vfx, def: ParticlePreset | ParticleDef, at: Vec3, rate: number, seconds: number, scale: number, drift?: Vec3): void {
  ov.scale = scale;
  ov.tint = undefined;
  ov.countScale = 1;
  ov.dir = undefined;
  const em = vfx.emitter(def, ov);
  em.position.set(at.x, at.y, at.z);
  if (drift) em.velocity.set(drift.x, drift.y, drift.z);
  em.rate = rate;
  em.remaining = seconds;
}

function fallApart(fx: FxCtx, e: SimEvents['ko']): void {
  const f = e.victim;
  const id = f.def.id;
  if (!id.startsWith('creature.')) return;
  const vfx = fx.vfx, lite = fx.quality === 'low';
  const mine = viewed(fx, f);
  const feet = setV(tA, f.body.pos.x, fx.ground(f.body.pos.x, f.body.pos.z), f.body.pos.z);
  const mid = axis(f, 0.4, tB);
  // which way it goes: away from whoever did it
  const away = e.killer && e.killer !== f ? flatDir(setV(tC, f.body.pos.x - e.killer.body.pos.x, 0, f.body.pos.z - e.killer.body.pos.z), tC) : setV(tC, 0, 0, 0);
  const k = mine ? 0.35 : 1;
  switch (id) {
    case 'creature.ashmote': {
      // The swirl lets go: ash blows away down the wind and the ember goes dark.
      const drift = setV(tD, away.x * 2.2, 0.6, away.z * 2.2);
      puff(vfx, ASH_FLECKS, mid, 1.3 * k, undefined, 2.2, UP, drift);
      puff(vfx, ASH_PUFF, mid, 1.1 * k, undefined, 1.4, UP, drift);
      // it goes on coming apart until there is nothing left to come apart
      veil(vfx, ASH_PUFF, axis(f, 0.25, tE), mine ? 4 : 12, 1.25, 0.9, drift);
      veil(vfx, ASH_FLECKS, axis(f, 0.3, tE), mine ? 12 : lite ? 30 : 60, 1.25, 1.1, drift);
      puff(vfx, 'cinders', axis(f, 0.28, tE), 0.5 * k, undefined, 0.5, UP);
      flashAt(vfx, axis(f, 0.28, tE), 0.5, EMBER, 0.22, false);
      stamp(vfx, 'scorch', feet, 0.45, 5, EMBER, 0.6);
      sfx(fx.audio, 'fire.construct.break', mine ? null : mid, 0.4, 1.5);
      break;
    }
    case 'creature.brinecough': {
      // The crust crumbles off the water and the water runs out.
      chunks(vfx, mid, lite ? 6 : 12, SALT, 0.17, 4.5, UP, 1.3);
      puff(vfx, SALT_GRIT, mid, 1.2 * k, undefined, 1.6, UP);
      puff(vfx, SALT_DUST, mid, 1.2 * k, undefined, 1.3, UP);
      veil(vfx, SALT_DUST, axis(f, 0.3, tE), mine ? 4 : 11, 1.25, 1);
      veil(vfx, SALT_GRIT, axis(f, 0.45, tE), mine ? 10 : lite ? 24 : 48, 1.1, 0.9);
      // and the water it was holding runs out
      puff(vfx, BRINE_DROPS, axis(f, 0.3, tE), 0.8 * k, undefined, 1.6, UP);
      late(vfx, BRINE_DROPS, axis(f, 0.2, tE), 0.25, 0.7 * k, undefined, 1.2, UP);
      puff(vfx, 'mist', axis(f, 0.3, tE), 0.7 * k, BRINE, 0.6);
      stamp(vfx, 'wet', feet, 1.3, 7, undefined, 0.8);
      stamp(vfx, 'frost', feet, 0.9, 7, SALT_BRIGHT, 0.7);
      sfx(fx.audio, 'tile.crumble', mine ? null : mid, 0.7, 1.2);
      sfx(fx.audio, 'splash.small', mine ? null : feet, 0.5, 0.8, 0.12);
      break;
    }
    case 'creature.slagback': {
      // The slag cracks through and the glow goes out of it.
      const chest = axis(f, 0.62, tE);
      chunks(vfx, chest, lite ? 6 : 12, SLAG, 0.26, 5.5, UP, 1.2, 0.5);
      chunks(vfx, mid, lite ? 3 : 6, RUST, 0.16, 4, UP, 1.3, 0);
      puff(vfx, 'cinders', chest, 1.1 * k, undefined, 0.8, UP);
      puff(vfx, 'smokeDark', chest, 1.0 * k, undefined, 0.8, UP);
      // smoke off the cooling slag while it goes over
      veil(vfx, 'smokeDark', mid, mine ? 3 : lite ? 5 : 9, 1.3, 1.1);
      late(vfx, 'embers', mid, 0.2, 1.2 * k, undefined, 0.8, UP);
      stamp(vfx, 'glowCrack', feet, 1.7, 3.2, MOLTEN, 0.9);
      stamp(vfx, 'crack', feet, 1.9, 9);
      vfx.light({ pos: chest, color: MOLTEN, intensity: 55, distance: 7, life: 1.3, decay: 1.2 });
      sfx(fx.audio, 'earth.construct.break', mine ? null : mid, 0.9, 0.65);
      sfx(fx.audio, 'tile.crumble', mine ? null : feet, 0.5, 0.6, 0.25);
      fx.feel.shake(0.3, feet);
      break;
    }
    case 'creature.unrung': {
      // It rings once, flat, and goes quiet: one slow dull ring off the rim, the static guttering out.
      const heart = axis(f, 0.4, tE);
      ring(vfx, heart, 6.5 * EDGE, NOTE, 1.1, 1.1, 0, UP, 0.3);
      if (!lite) ring(vfx, feet, 4, GROUND_DUST, 0.9, 1, 1, UP, 1);
      puff(vfx, 'lightningSparks', heart, 1.3 * k, STATIC, 0.8);
      late(vfx, 'ions', axis(f, 0.7, tD), 0.25, 1.6 * k, STATIC, 1);
      late(vfx, 'ions', heart, 0.6, 1.2 * k, IRON_BLUE, 0.6);
      late(vfx, 'dustRing', feet, 0.55, 1.5 * k, undefined, 1, UP);
      chunks(vfx, heart, lite ? 4 : 8, IRON, 0.2, 4.5, UP, 1.2);
      stamp(vfx, 'crack', feet, 2.4, 10);
      vfx.light({ pos: heart, color: STATIC, intensity: 60, distance: 10, life: 0.9, decay: 2.5 });
      sfx(fx.audio, 'gong', mine ? null : heart, 1, 0.42);
      sfx(fx.audio, 'earth.impact.heavy', mine ? null : feet, 0.8, 0.5, 0.6);
      fx.feel.shake(0.45, feet);
      break;
    }
    default:
      break;
  }
}

// ===========================================================================
// Ashmote
// ===========================================================================

// Cinder Nip: two darting pecks. A tongue of hot ash flicks out of the swirl toward the target, left then right.
skinAction('creature.ashmote.nip', (fx, ev) => {
  watchFalls(fx);
  const f = ev.f, vfx = fx.vfx;
  if (ev.phase === 'windup') {
    // the ember brightens for an instant: that is all the warning a peck gives
    const heart = axis(f, 0.28, tA);
    if (!viewed(fx, f)) flashAt(vfx, heart, 0.28, EMBER, 0.16, false);
    puff(vfx, 'embers', heart, 0.5, undefined, 0.3, UP);
    return;
  }
  if (ev.phase !== 'release') return;
  const dir = facing(fx, f, tB);
  const side = ev.step % 2 === 0 ? 0.35 : -0.35;
  const from = along(axis(f, 0.36, tA), dir, viewed(fx, f) ? 0.7 : 0.18, side, tA);
  const out = along(setV(tC, 0, 0, 0), dir, 1, side * 0.4, tC);
  vfx.meshEffect({
    geometry: vfx.geo.teardrop, material: ASH_DART, position: from, direction: out,
    shape: { x: 0.45, y: 0.45, z: 1.5 }, scale: [0.06, 0.2, 'outCubic'], erode: [-0.1, 0.9], life: 0.17,
    velocity: setV(tD, out.x * 9, 0.4, out.z * 9), drag: 5,
  });
  puff(vfx, ASH_FLECKS, from, 0.7, undefined, 0.45, out, setV(tD, out.x * 5, 0.3, out.z * 5));
  puff(vfx, 'sparks', from, 0.45, undefined, 0.3, out);
  sfx(fx.audio, 'fire.cast.light', viewed(fx, f) ? null : from, 0.32, ev.step % 2 === 0 ? 1.7 : 1.95);
});

// "A pinch of sparks at the point of contact, a dry tss."
skinHit('creature.ashmote.nip', (fx, r) => {
  watchFalls(fx);
  const vfx = fx.vfx;
  const back = setV(tA, -r.dir.x, 0.35, -r.dir.z);
  const s = fitToEye(r.point, 0.6, 0.4, 0.12);
  puff(vfx, 'sparks', r.point, s, undefined, 0.45, back);
  puff(vfx, ASH_FLECKS, r.point, s, undefined, 0.35, back);
  flashAt(vfx, r.point, 0.3, EMBER, 0.08, false);
  sfx(fx.audio, 'fire.impact.light', r.victim === fx.viewId ? null : r.point, 0.4, 1.9);
});

// Scatter: the windup is the swirl pulling tight; the cue is the burst, the streak and the re-forming.
skinAction('creature.ashmote.scatter', (fx, ev) => {
  watchFalls(fx);
  if (ev.phase !== 'windup' || viewed(fx, ev.f)) return;
  const heart = axis(ev.f, 0.3, tA);
  puff(fx.vfx, ASH_GATHER, heart, 1, undefined, 1);
  sfx(fx.audio, 'air.cast.light', heart, 0.3, 1.6);
});

skinCue('creature.ashmote.scatter', (fx, cue) => {
  watchFalls(fx);
  const vfx = fx.vfx, lite = fx.quality === 'low';
  const owner = fx.sim.fighters.get(cue.owner);
  const mine = cue.owner === fx.viewId;
  const dir = flatDir(cue.dir, tB);
  const len = cue.scale;
  const tall = owner ? tallOf(owner) : 1.08;
  const from = setV(tA, cue.pos.x, cue.pos.y + tall * 0.3, cue.pos.z);
  // it bursts apart where it stood
  if (!mine) {
    puff(vfx, ASH_FLECKS, from, 1, undefined, 1.3, UP, setV(tD, dir.x * 3, 0.5, dir.z * 3));
    puff(vfx, ASH_PUFF, from, 0.8, undefined, 1, UP);
    flashAt(vfx, from, 0.35, EMBER, 0.12, false);
  }
  // the streak along the ground, drawn at the speed it travels
  const streak = vfx.ribbon({ mode: 'strip', width: 0.5, life: 0.5, color: 0x5f5a54, coreColor: 0x8c867e, intensity: 0.6, opaque: 1, alpha: 0.8, taper: 'both', softness: 0.3, wipe: cue.dur, hold: 0.05, noiseSpeed: 2, erode: [0.2, 1] });
  const hot = lite ? null : vfx.ribbon({ mode: 'strip', width: 0.06, life: 0.3, color: EMBER, intensity: 1, taper: 'both', wipe: cue.dur, hold: 0.02 });
  const steps = 7;
  for (let i = 0; i <= steps; i++) {
    const k = i / steps;
    const p = setV(tC, cue.pos.x + dir.x * len * k, 0, cue.pos.z + dir.z * len * k);
    // it hugs the ground, lifting a little at each end
    p.y = fx.ground(p.x, p.z) + 0.16 + 0.16 * Math.abs(2 * k - 1);
    if (!(mine && k < 0.25)) streak.push(p);
    hot?.push(p);
    if (i > 0 && i < steps && i % 2 === 1) late(vfx, ASH_FLECKS, p, cue.dur * k, 0.7, undefined, 0.4, UP);
  }
  streak.end();
  hot?.end();
  // and gathers again at the far end
  const end = setV(tC, cue.pos.x + dir.x * len, cue.pos.y + tall * 0.3, cue.pos.z + dir.z * len);
  late(vfx, ASH_GATHER, end, cue.dur * 0.85, 1, undefined, 1);
  late(vfx, ASH_FLECKS, end, cue.dur, 0.8, undefined, 0.6, UP);
  late(vfx, 'embers', end, cue.dur, 0.6, undefined, 0.4, UP);
  sfx(fx.audio, 'air.cast.light', mine ? null : from, 0.45, 1.25);
  sfx(fx.audio, 'fire.cast.light', mine ? null : end, 0.25, 1.5, cue.dur);
});

// ===========================================================================
// Brinecough
// ===========================================================================

// Brine Spit: it rears back with a gurgle and hawks through the split in its chest.
skinAction('creature.brinecough.spit', (fx, ev) => {
  watchFalls(fx);
  const f = ev.f, vfx = fx.vfx;
  const mine = viewed(fx, f);
  const dir = facing(fx, f, tB);
  const mouth = along(axis(f, 0.6, tA), dir, mine ? 0.8 : 0.34, 0, tA);
  if (ev.phase === 'windup') {
    if (mine) return;
    // brine wells up in the split and runs down its front
    const well = vfx.meshEffect({
      geometry: vfx.geo.blob, material: BRINE_GLOB, position: mouth, direction: dir, spin: 3, scale: [0.04, 0.17, 'outQuad'], life: Infinity, intro: 0.2,
    });
    const em = vfx.emitter(BRINE_DROPS, { scale: 0.6, dir: UP, spread: 1.3, speed: [0.4, 1.6] });
    em.rate = 40;
    em.position.set(mouth.x, mouth.y, mouth.z);
    sfx(fx.audio, 'water.charge', mouth, 0.3, 1.5);
    return {
      update() {
        const m = along(axis(f, 0.6, tA), facing(fx, f, tB), 0.34, 0, tA);
        well.setPosition(m);
        em.position.set(m.x, m.y, m.z);
      },
      end() { well.stop(0.05); em.stop(); },
    };
  }
  if (ev.phase !== 'release') return;
  puff(vfx, BRINE_DROPS, mouth, mine ? 0.5 : 0.9, undefined, mine ? 0.5 : 1, dir, setV(tD, dir.x * 4, 1, dir.z * 4));
  if (!mine) {
    puff(vfx, 'mist', mouth, 0.45, BRINE, 0.5, dir);
    puff(vfx, SALT_GRIT, mouth, 0.6, undefined, 0.4, dir);
  }
  sfx(fx.audio, 'water.cast.light', mine ? null : mouth, 0.6, 0.78);
});

/** The glob in the air: fist-sized, wobbling, shedding drops. */
class SpitView implements EntityView<Projectile> {
  private readonly glob: MeshEffectHandle;
  private readonly trail: RibbonHandle | null;
  private readonly drops: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly dir: Vec3 = v3(0, 0, -1);
  private readonly r: number;
  private grown = 0;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    this.r = Math.max(0.2, p.radius);
    unit(p.vel, this.dir, FORWARD);
    this.glob = vfx.meshEffect({
      geometry: vfx.geo.blob, material: BRINE_GLOB, position: p.pos, direction: this.dir,
      shape: { x: 0.9, y: 0.9, z: 1.25 }, scale: 1, spin: 5, roll: rand01(p.id, 1) * 6.28, life: Infinity, intro: 0.05,
    });
    this.glob.setScale(this.r * 0.25);
    this.trail = fx.quality === 'low' ? null : vfx.ribbon({ width: this.r * 0.85, life: 0.22, color: BRINE, coreColor: 0xeef8f3, intensity: 0.9, opaque: 0.7, alpha: 0.6, softness: 0.2 });
    this.drops = vfx.emitter(BRINE_DROPS, { scale: 0.6, speed: [0.3, 1.4], spread: Math.PI });
    this.drops.rate = 0;
    this.drops.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.loop = sfxLoop(fx.audio, 'water.travel', p.pos, 0.3, 1.3);
  }

  update(_dt: number, p: Projectile): void {
    unit(p.vel, this.dir, this.dir);
    this.glob.setPosition(p.pos);
    this.glob.setDirection(this.dir);
    if (this.grown >= 1) this.trail?.push(p.pos);
    this.drops.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.drops.velocity.set(p.vel.x * 0.3, p.vel.y * 0.3, p.vel.z * 0.3);
    this.loop.setPos(p.pos);
    if (this.grown < 1) {
      // it leaves the body small (it starts inside the crust) and is full size a pace out
      const g = this.grown = Math.min(1, (this.fx.time - p.born) / 0.12);
      this.glob.setScale(this.r * (0.25 + 0.55 * g));
      this.drops.rate = 22 * g;
    }
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    const fx = this.fx, vfx = fx.vfx;
    this.glob.stop(reason === 'expire' || reason === 'cancel' ? 0.2 : 0.06);
    this.trail?.end();
    this.drops.stop();
    this.loop.stop(0.06);
    const n = normal ?? setV(tA, -this.dir.x, -this.dir.y, -this.dir.z);
    const s = fitToEye(pos, 1, 0.4, 0.12);
    switch (reason) {
      case 'hit':
        // the wet slap (the hit itself draws the water impact at the hit point)
        puff(vfx, BRINE_DROPS, pos, 0.9 * s, undefined, 1, n, undefined);
        puff(vfx, 'mist', pos, 0.5 * s, BRINE, 0.6);
        sfx(fx.audio, 'water.impact.light', pos, 0.85, 0.8);
        break;
      case 'world':
        puff(vfx, 'splash', pos, 0.55 * s, BRINE, 0.6, n);
        puff(vfx, SALT_GRIT, pos, 0.7 * s, undefined, 0.5, n);
        if (n.y > 0.45 || pos.y - fx.ground(pos.x, pos.z) < 0.5) {
          stamp(vfx, 'wet', pos, 0.9, 6, undefined, 0.8);
          stamp(vfx, 'frost', pos, 0.45, 6, SALT_BRIGHT, 0.5);
        }
        sfx(fx.audio, 'splash.small', pos, 0.6, 0.9);
        break;
      case 'turned':
        flashAt(vfx, pos, 0.6, 0xffffff, 0.1, false);
        ring(vfx, pos, fitToEye(pos, 1.2, 0.8, 0.2), BRINE, 0.25, 2, 0, n);
        break;
      default:
        puff(vfx, BRINE_DROPS, pos, 0.6 * s, undefined, 0.6, UP);
        break;
    }
  }
}
skinProjectile('creature.brinecough.spit', (fx, p) => { watchFalls(fx); return new SpitView(fx, p); });

// Salt Pan: a plate of its own crust works loose in front of it for half a second, then goes overhand.
skinAction('creature.brinecough.saltPan', (fx, ev) => {
  watchFalls(fx);
  const f = ev.f, vfx = fx.vfx;
  const mine = viewed(fx, f);
  const hold = (out: Vec3): Vec3 => along(axis(f, 0.66, out), facing(fx, f, tB), mine ? 1.1 : 0.5, 0, out);
  if (ev.phase === 'windup') {
    const at = hold(tA);
    const size = mine ? 0.14 : 0.3;
    // it faces the way it will go, tipped back, like something being wound up to throw
    const tilt = setV(tC, tB.x * 0.55, 0.83, tB.z * 0.55);
    const plate = vfx.meshEffect({
      geometry: vfx.geo.rocks[1], material: SALT_SLAB, position: at, direction: tilt,
      shape: { x: 1.2, y: 1, z: 0.42 }, scale: [0.3, 1, 'outBack'], spin: 1.2, life: Infinity, intro: 0.42,
    });
    plate.setScale(size);
    const grit = vfx.emitter(SALT_GRIT, { scale: 0.6, speed: [0.4, 1.8], spread: Math.PI });
    grit.rate = mine ? 6 : 22;
    grit.position.set(at.x, at.y, at.z);
    sfx(fx.audio, 'earth.charge', mine ? null : at, 0.35, 1.5);
    let t = 0;
    return {
      update(dt) {
        t += dt;
        const p = hold(tA);
        p.y += Math.min(1, t / 0.5) * 0.28;
        plate.setPosition(p);
        grit.position.set(p.x, p.y, p.z);
      },
      end() { plate.stop(0.05); grit.stop(); },
    };
  }
  if (ev.phase !== 'release') return;
  const at = hold(tA);
  at.y += 0.28;
  puff(vfx, SALT_DUST, at, mine ? 0.35 : 0.55, undefined, mine ? 0.4 : 0.7, UP);
  puff(vfx, SALT_GRIT, at, 0.7, undefined, mine ? 0.3 : 0.7, UP);
  sfx(fx.audio, 'earth.cast.heavy', mine ? null : at, 0.55, 1.35);
});

/** The plate in the air: a tumbling slab shedding grit. Where it lands it shatters (the zone draws the patch). */
class CrustView implements EntityView<Projectile> {
  private readonly slab: MeshEffectHandle;
  private readonly grit: ParticleEmitter;
  private readonly dust: ParticleEmitter | null;
  private readonly loop: LoopHandle;
  private readonly dir: Vec3 = v3(0, 0, -1);
  private readonly r: number;
  private grown = 0;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    this.r = Math.max(0.25, p.radius);
    unit(p.vel, this.dir, FORWARD);
    this.slab = vfx.meshEffect({
      geometry: vfx.geo.rocks[1], material: SALT_SLAB, position: p.pos, direction: this.dir,
      shape: { x: 1.2, y: 0.62, z: 1 }, scale: 1, spin: 7, roll: rand01(p.id, 4) * 6.28, life: Infinity, intro: 0.05,
    });
    this.slab.setScale(this.r * 0.4);
    this.grit = vfx.emitter(SALT_GRIT, { scale: 0.8, speed: [0.2, 1.2], spread: Math.PI });
    this.grit.rate = 0;
    this.grit.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.dust = fx.quality === 'low' ? null : vfx.emitter(SALT_DUST, { scale: 0.32, life: [0.35, 0.6], speed: [0.1, 0.5], spread: Math.PI, alpha: 0.35 });
    if (this.dust) { this.dust.rate = 0; this.dust.position.set(p.pos.x, p.pos.y, p.pos.z); }
    this.loop = sfxLoop(fx.audio, 'earth.travel', p.pos, 0.3, 1.4);
  }

  update(_dt: number, p: Projectile): void {
    unit(p.vel, this.dir, this.dir);
    this.slab.setPosition(p.pos);
    this.slab.setDirection(this.dir);
    this.grit.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.grit.velocity.set(p.vel.x * 0.3, p.vel.y * 0.3, p.vel.z * 0.3);
    this.dust?.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.loop.setPos(p.pos);
    if (this.grown < 1) {
      const g = this.grown = Math.min(1, (this.fx.time - p.born) / 0.14);
      this.slab.setScale(this.r * (0.4 + 0.55 * g));
      this.grit.rate = 34 * g;
      if (this.dust) this.dust.rate = 16 * g;
    }
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    const fx = this.fx, vfx = fx.vfx;
    this.slab.stop(0.05);
    this.grit.stop();
    this.dust?.stop();
    this.loop.stop(0.06);
    if (reason === 'cancel' || reason === 'expire') { puff(vfx, SALT_DUST, pos, 0.6, undefined, 0.6); return; }
    const n = normal ?? UP;
    const s = fitToEye(pos, 1, 0.4, 0.12);
    chunks(vfx, pos, fx.quality === 'low' ? 4 : 8, SALT, 0.16 * s, 5, n, 1.1);
    puff(vfx, SALT_GRIT, pos, 1.1 * s, undefined, 1.3, n);
    puff(vfx, 'dustRing', pos, 0.75 * s, 0xe6ecea, 0.8, n);
    puff(vfx, SALT_DUST, pos, 0.9 * s, undefined, 1, n);
    sfx(fx.audio, 'earth.impact.heavy', pos, 0.7, 1.5);
    sfx(fx.audio, 'tile.crumble', pos, 0.45, 1.4);
    fx.feel.shake(0.15, pos);
  }
}
skinProjectile('creature.brinecough.crust', (fx, p) => { watchFalls(fx); return new CrustView(fx, p); });

/** The pan: pale grit on the ground out to the real radius, with a few grains catching the light. */
class PanView implements EntityView<Zone> {
  private readonly glint: ParticleEmitter | null;
  private readonly haze: ParticleEmitter | null;
  private readonly loop: LoopHandle;

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx;
    const at = grounded(fx, setV(tA, z.pos.x, z.pos.y, z.pos.z));
    const left = Math.max(0.5, z.until - fx.sim.time);
    const R = z.radius;
    // the patch itself: crystalline white out to the edge, a paler rim so the edge reads, cracks in the middle
    stamp(vfx, 'frost', at, R, left + 0.6, SALT_BRIGHT, 0.95);
    stamp(vfx, 'dustMark', at, R * 1.02, left + 0.3, SALT_BRIGHT, 0.9);
    stamp(vfx, 'crack', at, R * 0.6, left, undefined, 0.5);
    puff(vfx, 'dustRing', at, R / 3.4, 0xe6ecea, 1, UP);
    at.y += 0.1;
    if (fx.quality === 'low') {
      this.glint = null;
      this.haze = null;
    } else {
      this.glint = vfx.emitter('glints', { scale: 0.55, tint: SALT_BRIGHT, jitter: { x: R * 0.6, y: 0.04, z: R * 0.6 }, speed: [0, 0.1] });
      this.glint.rate = 7;
      this.glint.position.set(at.x, at.y, at.z);
      this.haze = vfx.emitter(SALT_DUST, { scale: 0.7, alpha: 0.2, speed: [0.1, 0.4], jitter: { x: R * 0.6, y: 0.05, z: R * 0.6 } });
      this.haze.rate = 3;
      this.haze.position.set(at.x, at.y, at.z);
    }
    this.loop = sfxLoop(fx.audio, 'earth.zone', at, 0.22, 1.6);
  }

  update(): void { /* it lies there */ }

  end(_reason: RemoveReason, pos: Vec3): void {
    this.glint?.stop();
    this.haze?.stop();
    this.loop.stop(0.4);
    puff(this.fx.vfx, SALT_DUST, pos, 1, undefined, 0.6, UP);
  }
}
skinZone('creature.brinecough.pan', (fx, z) => { watchFalls(fx); return new PanView(fx, z); });

// ===========================================================================
// Slagback
// ===========================================================================

/** Where a club comes down: on the ground a little short of its reach. */
function clubGround(fx: FxCtx, f: Fighter, dist: number, out: Vec3): Vec3 {
  const p = f.body.pos;
  return grounded(fx, along(setV(out, p.x, p.y, p.z), facing(fx, f, tB), dist, 0, out));
}

const BOTH: readonly (-1 | 1)[] = [1, -1];
const RIGHT: readonly (-1 | 1)[] = [1];

/**
 * The smear a swung club leaves: a dark band with a molten thread from the hot elbow, following each club for as
 * long as the swing and its recovery last. It only shows while the club is moving fast.
 */
function clubTrails(fx: FxCtx, f: Fighter, sides: readonly (-1 | 1)[], width: number): ActionView {
  const vfx = fx.vfx;
  const smear: RibbonHandle[] = [];
  const hot: RibbonHandle[] = [];
  const last: number[] = [];
  for (let i = 0; i < sides.length; i++) {
    // the swing is over in three or four frames: start each band where the club is now, before it moves
    const h = fx.hand(f.id, sides[i], tE);
    const band = vfx.ribbon({ width, life: 0.22, color: 0x4e3428, coreColor: 0x8a5438, intensity: 0.85, opaque: 1, alpha: 0.8, softness: 0.3, edgePower: 0.8, erode: [-0.2, 1], minStep: 0.1 });
    band.push(h);
    smear.push(band);
    if (fx.quality !== 'low') {
      const thread = vfx.ribbon({ width: width * 0.13, life: 0.16, color: 0xc85f18, coreColor: 0xf09a3a, intensity: 0.95, softness: 0.2, minStep: 0.1 });
      thread.push(h);
      hot.push(thread);
    }
    last.push(h.x, h.y, h.z);
  }
  return {
    update() {
      const pivot = fx.chest(f.id, tD);
      for (let i = 0; i < sides.length; i++) {
        const h = fx.hand(f.id, sides[i], tE);
        const lx = last[i * 3] - pivot.x, ly = last[i * 3 + 1] - pivot.y, lz = last[i * 3 + 2] - pivot.z;
        const hx = h.x - pivot.x, hy = h.y - pivot.y, hz = h.z - pivot.z;
        const far = Math.hypot(hx - lx, hy - ly, hz - lz);
        if (far > 0.3) {
          // a club covers a metre a frame: fill the gap along an arc about the chest so the band curves instead of kinking
          const r0 = Math.hypot(lx, ly, lz), r1 = Math.hypot(hx, hy, hz);
          const n = far > 1 ? 5 : 3;
          for (let k = 1; k < n; k++) {
            const t = k / n;
            const x = lx + (hx - lx) * t, y = ly + (hy - ly) * t, z = lz + (hz - lz) * t;
            const m = (r0 + (r1 - r0) * t) / (Math.hypot(x, y, z) || 1);
            setV(tC, pivot.x + x * m, pivot.y + y * m, pivot.z + z * m);
            smear[i].push(tC);
            if (i < hot.length) hot[i].push(tC);
          }
        }
        smear[i].push(h);
        if (i < hot.length) hot[i].push(h);
        last[i * 3] = h.x; last[i * 3 + 1] = h.y; last[i * 3 + 2] = h.z;
      }
    },
    end() {
      for (let i = 0; i < smear.length; i++) smear[i].end();
      for (let i = 0; i < hot.length; i++) hot[i].end();
    },
  };
}

// Clinker Fists: a hook, then an overhand. Heavy dark sweeps with a molten edge; the second one finds the ground.
skinAction('creature.slagback.fists', (fx, ev) => {
  watchFalls(fx);
  const f = ev.f, vfx = fx.vfx;
  const mine = viewed(fx, f);
  const dir = facing(fx, f, tB);
  if (ev.phase === 'windup') {
    const fist = fx.hand(f.id, 1, tA);
    puff(vfx, 'embers', fist, 0.8, undefined, 0.4, UP);
    sfx(fx.audio, 'earth.cast.light', mine ? null : fist, 0.35, 0.7);
    return;
  }
  if (ev.phase !== 'release') return;
  const over = ev.step % 2 === 1;
  const at = along(axis(f, 0.55, tA), dir, 1.0, 0, tA);
  sfx(fx.audio, 'earth.impact.light', mine ? null : at, 0.5, 0.75);
  if (over) {
    // the overhand goes on into the ground
    const g = clubGround(fx, f, 2.3, tC);
    late(vfx, 'dust', g, 0.08, 1.1, undefined, 1, UP);
    late(vfx, 'pebbles', g, 0.08, 0.9, undefined, 0.6, UP);
    late(vfx, 'sparks', g, 0.08, 0.8, undefined, 0.5, UP);
    stamp(vfx, 'crack', g, 0.9, 7, undefined, 0.8);
    sfx(fx.audio, 'earth.impact.heavy', mine ? null : g, 0.55, 0.9, 0.08);
    fx.feel.shake(0.22, g);
  }
  return mine ? undefined : clubTrails(fx, f, over ? BOTH : RIGHT, 0.7);
});

// "A clank of stone on stone."
skinHit('creature.slagback.fists', (fx, r) => {
  watchFalls(fx);
  const vfx = fx.vfx;
  const back = setV(tA, -r.dir.x, 0.3, -r.dir.z);
  const s = fitToEye(r.point, 1, 0.4, 0.12);
  chunks(vfx, r.point, 3, SLAG, 0.12 * s, 5, back, 1);
  puff(vfx, 'sparks', r.point, 0.7 * s, undefined, 0.5, back);
  sfx(fx.audio, 'earth.impact.heavy', r.victim === fx.viewId ? null : r.point, 0.55, 1.25);
});

// Slag Hammer: both clubs up, the cracks brightening with the charge, then down.
skinAction('creature.slagback.hammer', (fx, ev) => {
  watchFalls(fx);
  const f = ev.f, vfx = fx.vfx;
  const mine = viewed(fx, f);
  const lite = fx.quality === 'low';
  if (ev.phase === 'windup') {
    const chest = fx.chest(f.id, tA);
    const light = mine ? null : vfx.light({ pos: chest, color: MOLTEN, intensity: 10, distance: 8, life: Infinity, decay: 0, flicker: 0.25 });
    // heat in the cracks, chest and belly; cinders off the raised clubs
    const flames: ParticleEmitter[] = [];
    const ems: ParticleEmitter[] = [];
    const flare = mine ? null : vfx.emitter(HEART_FLARE);
    if (flare) flare.rate = 0;
    if (!mine) {
      for (let i = 0; i < (lite ? 1 : 2); i++) {
        const e = vfx.emitter(CRACK_FLAME);
        e.rate = 0;
        flames.push(e);
      }
    }
    for (let i = 0; i < (lite ? 1 : 2); i++) {
      const e = vfx.emitter('embers', { scale: 0.9 });
      e.rate = 0;
      ems.push(e);
    }
    const loop = sfxLoop(fx.audio, 'earth.charge', mine ? null : chest, 0.4, 0.7);
    return {
      update(_dt, charge) {
        const c = fx.chest(f.id, tA);
        light?.setPosition(c);
        light?.setIntensity(14 + 80 * charge);
        for (let i = 0; i < flames.length; i++) {
          // the second one sits in the belly, halfway down to the feet
          const p = i === 0 ? c : setV(tC, (c.x + f.body.pos.x) * 0.5, c.y * 0.55 + f.body.pos.y * 0.45, (c.z + f.body.pos.z) * 0.5);
          flames[i].position.set(p.x, p.y, p.z);
          flames[i].rate = 30 + 90 * charge;
        }
        if (flare) {
          // over the split in its chest, on the side it faces
          const h = along(c, facing(fx, f, tB), 0.7, 0, tC);
          flare.position.set(h.x, h.y, h.z);
          flare.rate = 4 + 26 * charge;
        }
        for (let i = 0; i < ems.length; i++) {
          const h = fx.hand(f.id, i === 0 ? 1 : -1, tC);
          ems[i].position.set(h.x, h.y, h.z);
          ems[i].rate = mine ? 4 : 8 + 22 * charge;
        }
        loop.setPos(c);
        loop.setPitch(0.7 + 0.5 * charge);
      },
      end() {
        light?.stop(0.3);
        flare?.stop();
        for (let i = 0; i < flames.length; i++) flames[i].stop();
        for (let i = 0; i < ems.length; i++) ems[i].stop();
        loop.stop(0.1);
      },
    };
  }
  if (ev.phase !== 'release') return;
  const c = ev.charge;
  const g = clubGround(fx, f, 2.4, tA);
  const s = fitToEye(g, 1, 0.5, 0.2);
  flashAt(vfx, setV(tC, g.x, g.y + 0.4, g.z), 0.8 + 0.5 * c, MOLTEN, 0.1, true);
  ring(vfx, g, (3 + 0.5 * c) * s, GROUND_DUST, 0.45, 1, 1, UP, 1);
  if (!lite) ring(vfx, g, (2 + 0.6 * c) * s, MOLTEN, 0.3, 1.4, 0, UP, 0.3);
  puff(vfx, 'dustRing', g, (1 + 0.3 * c) * s, undefined, 1, UP);
  puff(vfx, 'magma', g, (0.8 + 0.3 * c) * s, undefined, 0.7 + 0.5 * c, UP);
  chunks(vfx, g, Math.round((lite ? 4 : 7) + 5 * c), SLAG, 0.22 * s, 7, UP, 1, 0.35);
  stamp(vfx, 'glowCrack', g, 1.2 + 0.6 * c, 4, 0xe07a24, 0.7);
  stamp(vfx, 'crack', g, 2 + 1 * c, 10);
  sfx(fx.audio, 'earth.impact.heavy', mine ? null : g, 0.95, 0.65);
  sfx(fx.audio, 'fire.impact.heavy', mine ? null : g, 0.45, 0.8);
  fx.feel.shake(0.42 + 0.28 * c, g);
  return mine ? undefined : clubTrails(fx, f, BOTH, 0.8);
});

skinHit('creature.slagback.hammer', (fx, r) => {
  watchFalls(fx);
  const vfx = fx.vfx;
  const s = fitToEye(r.point, 1, 0.4, 0.12);
  puff(vfx, 'magma', r.point, 0.6 * s, undefined, 0.5, UP);
  puff(vfx, 'cinders', r.point, 0.8 * s, undefined, 0.6, UP);
  if (r.flags & HitFlag.GuardBroken) ring(vfx, r.point, 1.6 * s, MOLTEN, 0.3, 2.6, 0, setV(tA, -r.dir.x, -r.dir.y, -r.dir.z), 0.4);
});

// Shoulder In: half a second of grinding itself low, then six metres of it arriving.
skinAction('creature.slagback.shoulder', (fx, ev) => {
  watchFalls(fx);
  const f = ev.f, vfx = fx.vfx;
  const mine = viewed(fx, f);
  const lite = fx.quality === 'low';
  if (ev.phase === 'windup') {
    const feet = grounded(fx, axis(f, 0, tA));
    const dust = vfx.emitter('dust', { scale: 0.9 });
    dust.rate = mine ? 4 : 12;
    dust.position.set(feet.x, feet.y + 0.1, feet.z);
    const sparks = vfx.emitter('embers', { scale: 0.9 });
    sparks.rate = mine ? 0 : 16;
    sfx(fx.audio, 'boulder.roll', mine ? null : feet, 0.4, 1.3);
    let t = 0;
    return {
      update(dt) {
        t += dt;
        const p = grounded(fx, axis(f, 0, tA));
        dust.position.set(p.x, p.y + 0.1, p.z);
        // sparks off the lowered shoulder
        const sh = along(axis(f, 0.7, tC), facing(fx, f, tB), 0.55, -0.9, tC);
        sparks.position.set(sh.x, sh.y, sh.z);
        if (!mine && t > 0.15) { t -= 0.15; puff(vfx, 'pebbles', p, 0.6, undefined, 0.3, UP); }
      },
      end() { dust.stop(); sparks.stop(); },
    };
  }
  if (ev.phase === 'release') {
    const dir = facing(fx, f, v3());
    const feet = grounded(fx, axis(f, 0, tA));
    puff(vfx, 'dustRing', feet, 1.1, undefined, 0.8, UP);
    sfx(fx.audio, 'earth.cast.heavy', mine ? null : feet, 0.8, 0.8);
    const dust = vfx.emitter('dust', { scale: 1.2 });
    dust.rate = mine ? 10 : 46;
    const cinder = lite ? null : vfx.emitter('cinders', { scale: 0.9 });
    if (cinder) cinder.rate = mine ? 0 : 22;
    const wake = mine ? null : vfx.ribbon({ width: 1.2, life: 0.45, color: 0x362e2a, coreColor: 0x54443a, intensity: 0.55, opaque: 1, alpha: 0.6, softness: 0.45, taper: 'tail' });
    // it leaves the ground it was standing on behind
    if (!mine) ring(vfx, axis(f, 0.4, tC), 1.6, GROUND_DUST, 0.3, 1, 1, setV(tD, -dir.x, 0, -dir.z), 0.8);
    stamp(vfx, 'crack', feet, 0.9, 6, undefined, 0.6);
    return {
      update(_dt, _charge, phase) {
        const p = grounded(fx, axis(f, 0, tA));
        dust.position.set(p.x, p.y + 0.15, p.z);
        cinder?.position.set(p.x, p.y + 0.2, p.z);
        if (phase !== 'sustain') {
          dust.rate = 0;
          if (cinder) cinder.rate = 0;
          return;
        }
        wake?.push(axis(f, 0.4, tC));
      },
      end() { dust.stop(); cinder?.stop(); wake?.end(); },
    };
  }
  if (ev.phase === 'sustainEnd') {
    // it stops: everything it was pushing carries on a little
    const dir = facing(fx, f, tB);
    const feet = grounded(fx, axis(f, 0, tA));
    const ahead = along(feet, dir, 0.8, 0, tC);
    puff(vfx, 'dust', ahead, 1.4, undefined, 1.2, dir, setV(tD, dir.x * 4, 0.5, dir.z * 4));
    puff(vfx, 'pebbles', ahead, 1, undefined, 0.8, dir);
    stamp(vfx, 'crack', feet, 1.1, 7, undefined, 0.7);
    sfx(fx.audio, 'land.hard', mine ? null : feet, 0.6, 0.7);
    fx.feel.shake(0.2, feet);
  }
});

skinHit('creature.slagback.shoulder', (fx, r) => {
  watchFalls(fx);
  bargeLands(fx, r);
});

/** The barge meets somebody: a flat clap of dust thrown back along its path and slag knocked off the shoulder. */
function bargeLands(fx: FxCtx, r: HitResult): void {
  const vfx = fx.vfx;
  const s = fitToEye(r.point, 1, 0.4, 0.12);
  ring(vfx, r.point, 1.2 * s, GROUND_DUST, 0.28, 1, 1, setV(tA, -r.dir.x, -r.dir.y, -r.dir.z), 0.4);
  chunks(vfx, r.point, 4, SLAG, 0.16 * s, 6, setV(tA, r.dir.x, 0.6, r.dir.z), 0.9, 0.2);
  puff(vfx, 'cinders', r.point, 0.9 * s, undefined, 0.6, UP);
  sfx(fx.audio, 'earth.impact.heavy', r.victim === fx.viewId ? null : r.point, 0.8, 0.8);
  fx.feel.shake(0.35, r.point);
}

// ===========================================================================
// The Unrung
// ===========================================================================

/** Where the static knots: where a clapper should hang. */
const bellHeart = (f: Fighter, out: Vec3): Vec3 => axis(f, 0.4, out);
/** The top of the bell under the yoke. */
const bellCrown = (f: Fighter, out: Vec3): Vec3 => axis(f, 0.9, out);
/** Radius of the rim. */
const rimOf = (f: Fighter): number => tallOf(f) * 0.3;

// Dull Toll: it swings its whole weight left, then right. A wide low sweep of iron and dust, and no note at all.
skinAction('creature.unrung.toll', (fx, ev) => {
  watchFalls(fx);
  const f = ev.f, vfx = fx.vfx;
  const mine = viewed(fx, f);
  const dir = facing(fx, f, tB);
  if (ev.phase === 'windup') {
    const feet = grounded(fx, axis(f, 0, tA));
    if (!mine) puff(vfx, 'dust', feet, 1.3, undefined, 0.8, UP);
    sfx(fx.audio, 'neutral.cast.light', mine ? null : feet, 0.4, 0.5);
    return;
  }
  if (ev.phase !== 'release') return;
  const sgn = ev.step % 2 === 0 ? 1 : -1;
  const low = axis(f, 0.24, tA);
  // the sweep covers the real cone: 4.6 m out, a little over a quarter turn wide
  vfx.meshEffect({
    geometry: TOLL_BLADE, material: BELL_SWEEP, position: mine ? along(low, dir, 1.2, 0, tC) : low, direction: dir,
    roll: sgn * 0.14, scale: [mine ? 1.6 : 2.4, mine ? 2.4 : 4.6, 'outCubic'], erode: [-0.25, 1, 'inQuad'], life: 0.3,
  });
  // dust kicked off the ground along the arc, in the order the rim passes
  const puffs = fx.quality === 'low' ? 3 : 5;
  for (let i = 0; i < puffs; i++) {
    const g = grounded(fx, along(low, dir, 3.4, sgn * 0.8 * (1 - (2 * i) / (puffs - 1)), tC));
    late(vfx, 'dust', g, 0.02 + 0.03 * i, 1.2, undefined, 0.8, UP);
  }
  if (fx.quality !== 'low') late(vfx, 'pebbles', grounded(fx, along(low, dir, 2.6, 0, tC)), 0.06, 1, undefined, 0.7, UP);
  // the clonk: struck metal with nothing ringing in it
  sfx(fx.audio, 'guard.block', mine ? null : low, 0.6, 0.45);
  sfx(fx.audio, 'neutral.impact.heavy', mine ? null : low, 0.6, 0.6);
  fx.feel.shake(0.18, low);
});

skinHit('creature.unrung.toll', (fx, r) => {
  watchFalls(fx);
  const vfx = fx.vfx;
  const s = fitToEye(r.point, 1, 0.4, 0.12);
  ring(vfx, r.point, 1.3 * s, IRON_BLUE, 0.25, 1.4, 0, setV(tA, -r.dir.x, -r.dir.y, -r.dir.z), 0.4);
  puff(vfx, 'lightningSparks', r.point, 0.5 * s, STATIC, 0.3);
  sfx(fx.audio, 'guard.block', r.victim === fx.viewId ? null : r.point, 0.45, 0.55);
});

// Cracked Peal: static runs down to the rim while it rears, then the rim goes into the ground ahead.
skinAction('creature.unrung.peal', (fx, ev) => {
  watchFalls(fx);
  const f = ev.f, vfx = fx.vfx;
  const mine = viewed(fx, f);
  const lite = fx.quality === 'low';
  if (ev.phase === 'windup') {
    const heart = bellHeart(f, tA);
    const light = mine ? null : vfx.light({ pos: heart, color: STATIC, intensity: 10, distance: 10, life: Infinity, decay: 0, flicker: 0.5 });
    const dust = vfx.emitter('dust', { scale: 1.1 });
    dust.rate = mine ? 0 : 8;
    const loop = sfxLoop(fx.audio, 'lightning.charge', mine ? null : heart, 0.32, 0.6);
    let t = 0, n = 0;
    return {
      update(dt, charge) {
        const h = bellHeart(f, tA);
        light?.setPosition(h);
        light?.setIntensity(16 + 70 * charge);
        const feet = grounded(fx, axis(f, 0, tC));
        dust.position.set(feet.x, feet.y + 0.1, feet.z);
        loop.setPos(h);
        loop.setPitch(0.6 + 0.3 * charge);
        t += dt;
        const every = lite ? 0.3 : 0.16;
        if (!mine && t >= every) {
          // a crawl from the knot down to somewhere on the rim
          t -= every;
          n++;
          const a = rand01(f.id + n, 7) * Math.PI * 2;
          const rim = setV(tD, feet.x + Math.cos(a) * rimOf(f), feet.y + 0.15 + 0.5 * charge, feet.z + Math.sin(a) * rimOf(f));
          arc(vfx, h, rim, 0.16 + 0.1 * charge, 0.16, 0, f.id * 31 + n);
        }
      },
      end() { light?.stop(0.2); dust.stop(); loop.stop(0.1); },
    };
  }
  if (ev.phase !== 'release') return;
  const c = ev.charge;
  // the same place the telegraph marked: on the ground 2.5 m ahead, 4.5 m across
  const g = grounded(fx, along(axis(f, 0, tA), facing(fx, f, tB), 2.5, 0, tA));
  const R = 4.5;
  const s = fitToEye(g, 1, 0.5, 0.25);
  ring(vfx, g, R * EDGE * s, GROUND_DUST, 0.5, 1, 1, UP, 1);
  ring(vfx, setV(tC, g.x, g.y + 0.5, g.z), R * EDGE * s, NOTE, 0.6, 1.2 + 0.5 * c, 0, UP, 0.3);
  puff(vfx, 'dustRing', g, 1.5 * s, undefined, 1.2, UP);
  if (!lite) puff(vfx, 'shockDust', g, 1.1 * s, undefined, 0.8, UP);
  puff(vfx, 'debris', g, 1.1 * s, undefined, 0.8, UP);
  chunks(vfx, g, Math.round((lite ? 5 : 9) + 4 * c), 0x8a7d6a, 0.24 * s, 8, UP, 1.1);
  puff(vfx, 'lightningSparks', setV(tC, g.x, g.y + 0.3, g.z), 1.1 * s, STATIC, 0.6);
  stamp(vfx, 'crack', g, 2.6 + 0.8 * c, 10);
  stamp(vfx, 'dustMark', g, R, 6, undefined, 0.7);
  flashAt(vfx, setV(tC, g.x, g.y + 0.6, g.z), 0.8, STATIC, 0.08, true);
  // one flat note
  sfx(fx.audio, 'gong', mine ? null : g, 0.7, 0.5);
  sfx(fx.audio, 'earth.explode', mine ? null : g, 0.9, 0.7);
  fx.feel.shake(0.5 + 0.2 * c, g);
});

// Static Ring: the static climbs to the crown for most of a second, then goes out level at chest height.
skinAction('creature.unrung.staticRing', (fx, ev) => {
  watchFalls(fx);
  const f = ev.f, vfx = fx.vfx;
  const mine = viewed(fx, f);
  const lite = fx.quality === 'low';
  if (ev.phase === 'windup') {
    const crown = bellCrown(f, tA);
    const knot = mine ? null : vfx.meshEffect({
      geometry: vfx.geo.blob, material: STATIC_KNOT, position: crown, direction: UP, spin: 4, scale: [0.1, 0.42, 'inQuad'], life: Infinity, intro: 0.7,
    });
    const motes = vfx.emitter('chargeMotes', { scale: 1.2, tint: STATIC });
    motes.rate = mine ? 0 : 34;
    motes.position.set(crown.x, crown.y, crown.z);
    const light = mine ? null : vfx.light({ pos: crown, color: STATIC, intensity: 10, distance: 12, life: Infinity, decay: 0, flicker: 0.5 });
    const loop = sfxLoop(fx.audio, 'lightning.charge', mine ? null : crown, 0.45, 0.8);
    let t = 0, n = 0, age = 0;
    return {
      update(dt) {
        age += dt;
        const k = Math.min(1, age / 0.7);
        const cr = bellCrown(f, tA);
        knot?.setPosition(cr);
        motes.position.set(cr.x, cr.y, cr.z);
        light?.setPosition(cr);
        light?.setIntensity(16 + 80 * k);
        loop.setPos(cr);
        loop.setPitch(0.8 + 0.5 * k);
        t += dt;
        const every = lite ? 0.24 : 0.12;
        if (!mine && t >= every) {
          // crawls up the outside of the bell from the heart to the crown
          t -= every;
          n++;
          const a = rand01(f.id + n, 3) * Math.PI * 2;
          const h = bellHeart(f, tC);
          h.x += Math.cos(a) * rimOf(f) * 0.72;
          h.z += Math.sin(a) * rimOf(f) * 0.72;
          arc(vfx, h, cr, 0.18, 0.14, 0, f.id * 17 + n);
        }
      },
      end() { knot?.stop(0.08); motes.stop(); light?.stop(0.15); loop.stop(0.08); },
    };
  }
  if (ev.phase !== 'release') return;
  // level with the chest, out to the real 7 m
  const c = axis(f, 0.6, tA);
  const R = 7;
  const crown = bellCrown(f, tC);
  flashAt(vfx, crown, 0.9, STATIC, 0.1, true);
  ring(vfx, c, R * EDGE, STATIC, 0.42, 3, 0, UP, 0.5);
  if (!lite) ring(vfx, c, R * 0.66, 0xffffff, 0.32, 2.4, 0, UP, 0);
  puff(vfx, 'lightningSparks', crown, 1.3, STATIC, 1);
  const spokes = lite ? 4 : 7;
  const turn = rand01(f.id, Math.floor(fx.time * 10)) * 6.28;
  for (let i = 0; i < spokes; i++) {
    const a = turn + (i / spokes) * Math.PI * 2;
    const tip = setV(tD, c.x + Math.cos(a) * R, c.y + (rand01(f.id + i, 5) - 0.5) * 0.8, c.z + Math.sin(a) * R);
    const root = setV(tE, c.x + Math.cos(a) * rimOf(f) * 0.7, c.y, c.z + Math.sin(a) * rimOf(f) * 0.7);
    arc(vfx, root, tip, 0.34, 0.3, lite ? 0 : 1, f.id * 13 + i + Math.floor(fx.time * 10));
    if (!lite) late(vfx, 'ions', tip, 0.1, 0.9, STATIC, 0.5);
  }
  sfx(fx.audio, 'lightning.explode', mine ? null : c, 0.9, 0.8);
  sfx(fx.audio, 'guard.block', mine ? null : c, 0.35, 0.5);
  fx.feel.shake(0.38, c);
});

skinHit('creature.unrung.staticRing', (fx, r) => {
  watchFalls(fx);
  const s = fitToEye(r.point, 1, 0.4, 0.12);
  puff(fx.vfx, 'ions', r.point, 0.9 * s, STATIC, 0.8);
});

/** The crack in its side: about a third of the way up, to the left of where it faces. */
function breach(fx: FxCtx, f: Fighter, out: Vec3): Vec3 {
  return along(axis(f, 0.36, out), facing(fx, f, tB), rimOf(f) * 0.72, 0.55, out);
}

// Slag Spit: the crack in its side lights up from within and coughs three gobs.
skinAction('creature.unrung.slagSpit', (fx, ev) => {
  watchFalls(fx);
  const f = ev.f, vfx = fx.vfx;
  const mine = viewed(fx, f);
  if (ev.phase === 'windup') {
    const at = breach(fx, f, tA);
    const melt = mine ? null : vfx.meshEffect({
      geometry: vfx.geo.blob, material: SLAG_MELT, position: at, direction: UP,
      shape: { x: 0.75, y: 1.5, z: 0.75 }, scale: [0.1, 0.42, 'outQuad'], spin: 1.5, life: Infinity, intro: 0.45,
    });
    const light = mine ? null : vfx.light({ pos: at, color: MOLTEN, intensity: 20, distance: 9, life: Infinity, decay: 0, flicker: 0.4 });
    const drip = vfx.emitter('magma', { scale: 0.7, speed: [0.5, 2.2], spread: 1.4 });
    drip.rate = mine ? 0 : 9;
    const smoke = fx.quality === 'low' ? null : vfx.emitter('smokeDark', { scale: 0.7 });
    if (smoke) smoke.rate = mine ? 0 : 5;
    const loop = sfxLoop(fx.audio, 'fire.charge', mine ? null : at, 0.45, 0.7);
    let age = 0;
    return {
      update(dt) {
        age += dt;
        const p = breach(fx, f, tA);
        melt?.setPosition(p);
        light?.setPosition(p);
        light?.setIntensity(14 + 46 * Math.min(1, age / 0.5));
        drip.position.set(p.x, p.y, p.z);
        smoke?.position.set(p.x, p.y + 0.4, p.z);
        loop.setPos(p);
      },
      end() { melt?.stop(0.12); light?.stop(0.4); drip.stop(); smoke?.stop(); loop.stop(0.1); },
    };
  }
  if (ev.phase !== 'release') return;
  const at = breach(fx, f, tA);
  const dir = facing(fx, f, tB);
  const up = setV(tC, dir.x, 0.8, dir.z);
  puff(vfx, 'magma', at, mine ? 0.5 : 1, undefined, mine ? 0.4 : 1.1, up);
  puff(vfx, 'sparks', at, mine ? 0.5 : 1, undefined, 0.7, up);
  if (!mine) flashAt(vfx, at, 1.1, MOLTEN, 0.12, true);
  sfx(fx.audio, 'fire.cast.heavy', mine ? null : at, 0.8, 0.75);
});

/** A gob of slag: melt inside a crust that has not closed, trailing smoke; it bursts across 2.4 m. */
class SlagView implements EntityView<Projectile> {
  private readonly melt: MeshEffectHandle;
  private readonly crust: MeshEffectHandle;
  private readonly trail: RibbonHandle;
  private readonly embers: ParticleEmitter;
  private readonly smoke: ParticleEmitter | null;
  private readonly light: LightHandle;
  private readonly loop: LoopHandle;
  private readonly dir: Vec3 = v3(0, 0, -1);
  private readonly r: number;
  private grown = 0;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    this.r = Math.max(0.3, p.radius);
    unit(p.vel, this.dir, FORWARD);
    const roll = rand01(p.id, 2) * 6.28;
    this.melt = vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: SLAG_MELT, position: p.pos, direction: this.dir, scale: 1, life: Infinity, intro: 0.05 });
    this.crust = vfx.meshEffect({ geometry: vfx.geo.blob, material: SLAG_CRUST, position: p.pos, direction: this.dir, scale: 1, spin: 3, roll, life: Infinity, intro: 0.05 });
    this.melt.setScale(this.r * 0.3);
    this.crust.setScale(this.r * 0.35);
    this.trail = vfx.ribbon({ width: this.r * 1.1, life: 0.3, color: 0xc9501a, coreColor: MOLTEN, intensity: 1.3, opaque: 0.35, softness: 0.3 });
    this.embers = vfx.emitter('embers', { scale: 0.9 });
    this.embers.rate = 0;
    this.embers.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.smoke = fx.quality === 'low' ? null : vfx.emitter('smokeDark', { scale: 0.45, life: [0.5, 0.9], alpha: 0.5 });
    if (this.smoke) { this.smoke.rate = 0; this.smoke.position.set(p.pos.x, p.pos.y, p.pos.z); }
    this.light = vfx.light({ pos: p.pos, color: MOLTEN, intensity: 0.01, distance: 5, life: Infinity, decay: 0, flicker: 0.3 });
    this.loop = sfxLoop(fx.audio, 'fire.travel', p.pos, 0.35, 0.75);
  }

  update(_dt: number, p: Projectile): void {
    unit(p.vel, this.dir, this.dir);
    this.melt.setPosition(p.pos);
    this.crust.setPosition(p.pos);
    this.crust.setDirection(this.dir);
    if (this.grown >= 1) this.trail.push(p.pos);
    this.embers.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.smoke?.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.light.setPosition(p.pos);
    this.loop.setPos(p.pos);
    if (this.grown < 1) {
      const g = this.grown = Math.min(1, (this.fx.time - p.born) / 0.18);
      this.melt.setScale(this.r * (0.3 + 0.62 * g));
      this.crust.setScale(this.r * (0.35 + 0.7 * g));
      this.embers.rate = 26 * g;
      if (this.smoke) this.smoke.rate = 9 * g;
      this.light.setIntensity(26 * g * g);
    }
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null, _surface: unknown, p?: Projectile): void {
    const fx = this.fx, vfx = fx.vfx;
    const quiet = reason === 'cancel' || reason === 'expire';
    this.melt.stop(quiet ? 0.25 : 0.06);
    this.crust.stop(quiet ? 0.25 : 0.06);
    this.trail.end();
    this.embers.stop();
    this.smoke?.stop();
    this.light.stop(0.2);
    this.loop.stop(0.08);
    if (quiet) { puff(vfx, 'embers', pos, 1, undefined, 0.6); return; }
    if (reason === 'turned') {
      flashAt(vfx, pos, 0.9, 0xffffff, 0.1, false);
      ring(vfx, pos, fitToEye(pos, 1.6, 0.8, 0.2), MOLTEN, 0.25, 3, 0, normal ?? UP);
      return;
    }
    // it bursts across the real radius
    const ex = p?.def.explode;
    const R = ex ? (typeof ex.radius === 'number' ? ex.radius : ex.radius[0]) : 2.4;
    const n = normal ?? UP;
    const s = fitToEye(pos, 1, 0.3, 0.08);
    vfx.explosion('fire', pos, (R / 1.9) * s);
    puff(vfx, 'magma', pos, 0.9 * s, undefined, 0.9, n);
    chunks(vfx, pos, fx.quality === 'low' ? 3 : 6, SLAG, 0.17 * s, 6, n, 1.1, 0.6);
    if (pos.y - fx.ground(pos.x, pos.z) < 1.2) {
      stamp(vfx, 'scorch', pos, R * 0.85, 9);
      stamp(vfx, 'glowCrack', pos, R * 0.55, 3.5, MOLTEN, 0.9);
    }
    sfx(fx.audio, 'fire.explode', pos, 0.85, 0.8);
    fx.feel.shake(0.32, pos);
  }
}
skinProjectile('creature.unrung.slag', (fx, p) => { watchFalls(fx); return new SlagView(fx, p); });

// Unringing: it hauls itself upright and all its static pours upward for over a second. The release is the cue.
skinAction('creature.unrung.unringing', (fx, ev) => {
  watchFalls(fx);
  const f = ev.f, vfx = fx.vfx;
  const mine = viewed(fx, f);
  const lite = fx.quality === 'low';
  if (ev.phase !== 'windup') return;
  const crown = bellCrown(f, tA);
  const rise = vfx.emitter(STATIC_RISE, { scale: 1.2, jitter: { x: 0.8, y: 0.6, z: 0.8 } });
  rise.rate = 0;
  rise.position.set(crown.x, crown.y, crown.z);
  const motes = lite ? null : vfx.emitter('ions', { scale: 1.6, tint: STATIC, jitter: 1.6, speed: [1, 3], dir: UP, spread: 0.5 });
  if (motes) motes.rate = 0;
  // the column stands on the ground round the whole bell (it leans about inside it), not on the crown
  const wide = rimOf(f) * 1.12;
  const column = mine ? null : vfx.meshEffect({
    geometry: vfx.geo.cylinder, material: STATIC_COLUMN, position: grounded(fx, axis(f, 0, tC)), direction: UP,
    shape: { x: wide, y: wide, z: 13 }, scale: 1, spin: 1.5, alpha: [0, 1, 'inQuad'], life: Infinity, intro: 1.1,
  });
  const light = mine ? null : vfx.light({ pos: crown, color: STATIC, intensity: 10, distance: 16, life: Infinity, decay: 0, flicker: 0.5 });
  const loop = sfxLoop(fx.audio, 'lightning.charge', mine ? null : crown, 0.55, 0.6);
  sfx(fx.audio, 'ult.cast', mine ? null : crown, 0.5, 0.7);
  let age = 0, t = 0, n = 0, rumble = 0;
  return {
    update(dt) {
      age += dt;
      const k = Math.min(1, age / 1.2);
      const cr = bellCrown(f, tA);
      rise.position.set(cr.x, cr.y, cr.z);
      rise.rate = mine ? 10 : 30 + 70 * k;
      if (motes) {
        const h = bellHeart(f, tC);
        motes.position.set(h.x, h.y, h.z);
        motes.rate = mine ? 0 : 6 + 14 * k;
      }
      column?.setPosition(grounded(fx, axis(f, 0, tC)));
      light?.setPosition(cr);
      light?.setIntensity(24 + 140 * k);
      loop.setPos(cr);
      loop.setPitch(0.6 + 0.8 * k);
      loop.setVolume(0.4 + 0.4 * k);
      t += dt;
      const every = lite ? 0.22 : 0.11;
      if (!mine && t >= every) {
        // every crawl on the bell runs up and off the top
        t -= every;
        n++;
        const a = rand01(f.id + n, 11) * Math.PI * 2;
        const h = bellHeart(f, tC);
        h.x += Math.cos(a) * rimOf(f) * 0.72;
        h.z += Math.sin(a) * rimOf(f) * 0.72;
        arc(vfx, h, cr, 0.18 + 0.1 * k, 0.14, 0, f.id * 7 + n);
        if (n % 2 === 0) {
          const sky = setV(tD, cr.x + (rand01(n, 1) - 0.5) * 3, cr.y + 4 + 4 * rand01(n, 2), cr.z + (rand01(n, 3) - 0.5) * 3);
          arc(vfx, cr, sky, 0.26 + 0.16 * k, 0.2, lite ? 0 : 1, f.id * 5 + n);
        }
      }
      rumble += dt;
      if (rumble >= 0.2) { rumble -= 0.2; fx.feel.shake(0.04 + 0.1 * k, cr); }
    },
    end() { rise.stop(); motes?.stop(); column?.stop(0.12); light?.stop(0.2); loop.stop(0.05); },
  };
});

// The note it was never given, all at once: a grey-blue shock out to 10 m that lifts everything in it.
skinCue('creature.unrung.unringing', (fx, cue) => {
  watchFalls(fx);
  const vfx = fx.vfx, lite = fx.quality === 'low';
  const mine = cue.owner === fx.viewId;
  const R = cue.scale;
  const c = setV(tA, cue.pos.x, cue.pos.y, cue.pos.z);
  const g = grounded(fx, setV(tB, cue.pos.x, cue.pos.y, cue.pos.z));
  if (!mine) flashAt(vfx, c, 1.5, 0xe6f4ff, 0.12, true);
  // the front of the note: a low wide swell rolling out along the ground, and its foot
  if (!mine) vfx.meshEffect({
    geometry: vfx.geo.dome, material: NOTE_SHELL, position: g, direction: UP, shape: { x: 1, y: 1, z: 0.38 },
    scale: [1, R, 'outCubic'], alpha: [1, 1, 0.8, 0], life: cue.dur,
  });
  ring(vfx, g, R * EDGE, NOTE, cue.dur, 1.3, 0, UP, 0.25);
  ring(vfx, c, R * 0.72, 0xdbe8f5, cue.dur * 0.75, 1.6, 0, UP, 0);
  if (!lite) ring(vfx, g, R * EDGE, GROUND_DUST, cue.dur * 1.2, 1, 1, UP, 0.6);
  // the lift: everything loose inside it goes straight up
  puff(vfx, LIFT_LINES, setV(tC, g.x, g.y + 0.3, g.z), R / 10, undefined, 1, UP);
  if (!lite) late(vfx, LIFT_LINES, setV(tC, g.x, g.y + 0.3, g.z), 0.12, R / 10, undefined, 0.6, UP);
  puff(vfx, 'shockDust', g, 1.6, undefined, 1.2, UP);
  late(vfx, 'dustRing', g, 0.1, 2.2, undefined, 1, UP);
  puff(vfx, 'lightningSparks', c, 1.8, STATIC, 1.2);
  stamp(vfx, 'crack', g, R * 0.42, 12);
  stamp(vfx, 'dustMark', g, R, 7, undefined, 0.8);
  if (!lite) puff(vfx, HUSH_MOTES, setV(tC, g.x, g.y + 1.8, g.z), R / 10, undefined, 1);
  // the note, and what is left after it
  sfx(fx.audio, 'gong', mine ? null : c, 1, 0.8);
  sfx(fx.audio, 'lightning.ult', mine ? null : c, 0.85, 0.7);
  sfx(fx.audio, 'thunder.near', mine ? null : c, 0.5, 0.8, 0.12);
  sfx(fx.audio, 'gong', mine ? null : c, 0.22, 2.4, cue.dur);
  fx.feel.shake(0.85, c);
});
