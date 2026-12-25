// Miri Sandoval, "Loose Thread": how her kit looks and sounds.
//
// Air drawn with a needle. Everything of hers is thin and quick: paper-flat mint crescents with a pink leading
// edge, hair-fine pink and white threads that whip out and are gone, loops no wider than a wrist. Nothing is round
// or heavy (that is Tobias); her air shows as the line it cuts and the scraps of paper it carries, and where he has
// bells she has the small bells at her ankles: one high chime, never a toll.

import * as THREE from 'three';
import type { LoopHandle } from '../../../audio';
import { v3, type Vec3 } from '../../../core/math';
import { MoveMode } from '../../../sim/physics/api';
import { HitFlag, type Fighter, type HitResult, type Projectile, type RemoveReason, type Zone } from '../../../sim/types';
import { RENDER_ORDER } from '../../shared';
import type {
  Curve, EffectParams, MeshEffectDef, MeshEffectHandle, ParticleDef, ParticleEmitter, ParticleOverrides, ParticlePreset, RibbonDef, RibbonHandle, Vfx,
} from '../../vfx';
import { skinAction, skinCue, skinHit, skinOwnsDash, skinProjectile, skinZone, type ActionView, type EntityView, type FxCtx } from '../api';

// Her Skip is a gust she rides: the wind lines drawn below are the whole of it, without the shared dash streaks.
skinOwnsDash('miri');
import { UP, copyV, eyeDistance, fitToEye, flatDir, puff, rand01, setV, sfx, sfxLoop, stamp, surfaceDust, unit } from '../util';

// ---------------------------------------------------------------------------
// Palette, sizes
// ---------------------------------------------------------------------------

const MINT = 0x7fe3c4;
const PINK = 0xf25f8b;
const PAPER = 0xf7f3e8;
/** Pink thread where it is pulled thin. */
const BLUSH = 0xffc9d8;

/** The kit's numbers that no entity or cue carries: Kite Line is 4 m wide, Thermal lifts her 6 m, Pickpocket's cone is 0.5 rad. */
const LANE_WIDTH = 4;
const THERMAL_RISE = 6;
const TAN_PICK = Math.tan(0.5);

const FWD: Readonly<Vec3> = Object.freeze({ x: 0, y: 0, z: -1 });
const tA: Vec3 = v3();
const tB: Vec3 = v3();
const tC: Vec3 = v3();
const tD: Vec3 = v3();
const tE: Vec3 = v3();
const tL: Vec3 = v3();

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

function build(pos: number[], nrm: number[], uv: number[], mask: number[], idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aMask', new THREE.Float32BufferAttribute(mask, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
/** Indices for (u + 1) rows of (v + 1) vertices. */
function grid(u: number, v: number, idx: number[]): void {
  const w = v + 1;
  for (let i = 0; i < u; i++) for (let j = 0; j < v; j++) {
    const a = i * w + j, b = a + w;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
}

/**
 * A paper-flat crescent lying in the XZ plane, its bow toward +Z (the way it flies), 1 from the middle to each
 * tip. `thick` is its depth at the middle as a share of the arc's radius; `masks` runs from the leading edge back.
 */
function sliver(half: number, thick: number, masks: readonly number[], segments: number): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  const R = 1 / Math.sin(half);
  const rows = masks.length - 1;
  for (let i = 0; i <= segments; i++) {
    const s = i / segments;
    const th = (s * 2 - 1) * half;
    const env = Math.sin(s * Math.PI);
    for (let j = 0; j <= rows; j++) {
      const r = R * (1 - thick * env * (j / rows));
      pos.push(r * Math.sin(th), 0, r * Math.cos(th) - R * Math.cos(half));
      nrm.push(0, 1, 0);
      uv.push(s, j / rows);
      mask.push(masks[j] * Math.min(1, env * 4));
    }
  }
  grid(segments, rows, idx);
  return build(pos, nrm, uv, mask, idx);
}

/**
 * The leading edge of that crescent as a round bar `minor` thick (in the same units), tapering to its tips: a flat
 * edge would vanish seen from behind, which is how the one who threw it always sees it.
 */
function sliverEdge(half: number, minor: number, segments: number, radial: number): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  const R = 1 / Math.sin(half);
  for (let i = 0; i <= segments; i++) {
    const s = i / segments;
    const th = (s * 2 - 1) * half;
    const env = Math.sin(s * Math.PI);
    const m = minor * (0.15 + 0.85 * env);
    const sx = Math.sin(th), sz = Math.cos(th);
    for (let j = 0; j <= radial; j++) {
      const phi = (j / radial) * Math.PI * 2;
      const cr = Math.cos(phi), cy = Math.sin(phi);
      pos.push(sx * (R + m * cr), m * cy, sz * (R + m * cr) - R * Math.cos(half));
      nrm.push(sx * cr, cy, sz * cr);
      uv.push(s, j / radial);
      mask.push(1);
    }
  }
  grid(segments, radial, idx);
  return build(pos, nrm, uv, mask, idx);
}

/** A closed loop of thread: radius 1 in the XY plane (its axis is +Z), `minor` thick. */
function loop(minor: number, segments: number, radial: number): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const th = (i / segments) * Math.PI * 2;
    const sx = Math.sin(th), sy = Math.cos(th);
    for (let j = 0; j <= radial; j++) {
      const phi = (j / radial) * Math.PI * 2;
      const cr = Math.cos(phi), cz = Math.sin(phi);
      pos.push(sx * (1 + minor * cr), sy * (1 + minor * cr), minor * cz);
      nrm.push(sx * cr, sy * cr, cz);
      uv.push(i / segments, j / radial);
      mask.push(1);
    }
  }
  grid(segments, radial, idx);
  return build(pos, nrm, uv, mask, idx);
}

/** A flat ring of radius 1 in the XY plane, soft at both edges, for lines on the ground. */
function flatRing(inner: number, segments: number): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  const m = [0, 1, 1, 0];
  for (let i = 0; i <= segments; i++) {
    const th = (i / segments) * Math.PI * 2;
    for (let j = 0; j < 4; j++) {
      const r = inner + (1 - inner) * (j / 3);
      pos.push(Math.sin(th) * r, Math.cos(th) * r, 0);
      nrm.push(0, 0, 1);
      uv.push(i / segments, j / 3);
      mask.push(m[j]);
    }
  }
  grid(segments, 3, idx);
  return build(pos, nrm, uv, mask, idx);
}

/** An open tube of radius 1 round the Z axis from z = 0 to 1 (aimed up, it stands), fading out toward both ends. */
function column(segments: number): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  const m = [0.5, 1, 0.9, 0.5, 0];
  for (let i = 0; i <= segments; i++) {
    const th = (i / segments) * Math.PI * 2;
    const x = Math.cos(th), y = Math.sin(th);
    for (let j = 0; j < 5; j++) {
      pos.push(x, y, j / 4);
      nrm.push(x, y, 0);
      uv.push(i / segments, j / 4);
      mask.push(m[j]);
    }
  }
  grid(segments, 4, idx);
  return build(pos, nrm, uv, mask, idx);
}

/** A sheet 1 × 1 lying in the XZ plane (aimed along a lane, it lies down the lane), soft at every edge. */
function sheet(): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  const across = [-0.5, -0.32, 0.32, 0.5], mx = [0, 1, 1, 0];
  const along = [-0.5, -0.42, 0, 0.42, 0.5], mz = [0, 1, 1, 1, 0];
  for (let i = 0; i < along.length; i++) for (let j = 0; j < across.length; j++) {
    pos.push(across[j], 0, along[i]);
    nrm.push(0, 1, 0);
    uv.push(across[j] + 0.5, along[i] + 0.5);
    mask.push(mx[j] * mz[i]);
  }
  grid(along.length - 1, across.length - 1, idx);
  return build(pos, nrm, uv, mask, idx);
}

const SLIVER = sliver(1.0, 0.42, [0.9, 1, 0.6, 0], 20);
const SLIVER_EDGE = sliverEdge(1.0, 0.13, 20, 6);
const LOOP = loop(0.022, 40, 5);
const LOOP_FINE = loop(0.01, 48, 5);
const FLAT = flatRing(0.93, 64);
const COLUMN = column(28);
const SHEET = sheet();

// ---------------------------------------------------------------------------
// Materials and looks
// ---------------------------------------------------------------------------

/** The body of a cut: mint paper, see-through. */
const M_SLIVER: EffectParams = { color: MINT, intensity: 1.4, alpha: 0.95, opaque: 0.55, side: 'double', tile: [1.5, 1], softness: 0.25, heat: 1.6, heatBias: 0.5 };
/** Its leading edge: the one bright pink line. */
const M_EDGE: EffectParams = { color: PINK, intensity: 1.7, opaque: 0.85, tile: [1, 1], softness: 0.1, heat: 1.2, heatBias: 0.7, erode: -0.3 };
const M_LOOP_PINK: EffectParams = { color: PINK, intensity: 2, opaque: 0.75, tile: [4, 1], scroll: [1.5, 0], softness: 0.12, heat: 1.4, heatBias: 0.65 };
const M_LOOP_MINT: EffectParams = { color: MINT, intensity: 1.7, opaque: 0.6, tile: [4, 1], scroll: [-1.2, 0], softness: 0.12, heat: 1.4, heatBias: 0.6 };
const M_LOOP_WHITE: EffectParams = { color: PAPER, intensity: 1.6, opaque: 0.5, tile: [6, 1], scroll: [0.8, 0], softness: 0.14, heat: 1.2, heatBias: 0.8 };
/** A ball of wind: only its rim shows. */
const M_BALL: EffectParams = { color: MINT, intensity: 1.3, alpha: 0.75, opaque: 0.3, fresnel: 1.2, tile: [3, 2], scroll: [1.4, 0.3], softness: 0.4, heat: 1.6, heatBias: 0.45 };
/** A line on the ground: mint, pink where it tears. */
const M_GROUND: EffectParams = {
  color: MINT, intensity: 1.6, opaque: 0.5, side: 'double', tile: [14, 1], scroll: [0.5, 0], softness: 0.2, heat: 1.8, heatBias: 0.45, edgeColor: PINK, edgeWidth: 1.4,
};
/** Warm rising air: seen only along its sides, so whoever stands in it sees through it. */
const M_COLUMN: EffectParams = {
  color: MINT, intensity: 1.1, alpha: 0.55, opaque: 0.3, side: 'double', rim: 1.5, tile: [5, 2], scroll: [0.12, -1.5], softness: 0.5, heat: 1.5, heatBias: 0.45,
};
/** The wind lying along a lane. */
const M_LANE: EffectParams = { color: MINT, intensity: 0.95, alpha: 0.34, opaque: 0.3, side: 'double', tile: [2, 5], scroll: [0, 1.6], softness: 0.6, heat: 1.4, heatBias: 0.45 };
/** A soap bubble at the moment it goes. */
const M_BUBBLE: EffectParams = { color: PAPER, intensity: 1.3, alpha: 0.7, opaque: 0.2, rim: 2.2, tile: [2, 2], softness: 0.5, heat: 1.2, heatBias: 0.7, edgeColor: PINK, edgeWidth: 2 };
const M_MOTE: EffectParams = { color: PAPER, intensity: 3, alpha: 1, fresnel: -0.6, tile: [1, 1], softness: 0.6, heat: 1, heatBias: 0.9, erode: -0.3 };

interface Look { material: EffectParams; scale: Curve; erode?: Curve; alpha?: Curve }

const L_CUT: Look = { material: M_SLIVER, scale: [1, 1] };
const L_CUT_EDGE: Look = { material: M_EDGE, scale: [1, 1] };
/** A cut that is not flying: it opens across a blow and is gone. */
const L_SLICE: Look = { material: M_SLIVER, scale: [0.4, 1, 'outCubic'], erode: [0, 0.15, 0.9], alpha: [1, 0.7, 0] };
const L_SLICE_EDGE: Look = { material: M_EDGE, scale: [0.4, 1, 'outCubic'], erode: [-0.3, -0.2, 0.9], alpha: [1, 0.8, 0] };
const L_HELD_PINK: Look = { material: M_LOOP_PINK, scale: [1, 1] };
const L_HELD_MINT: Look = { material: M_LOOP_MINT, scale: [1, 1] };
const L_BALL: Look = { material: M_BALL, scale: [1, 1] };
/** A loop that snaps open and tears. */
const L_POP_WHITE: Look = { material: M_LOOP_WHITE, scale: [0.2, 1, 'outCubic'], erode: [0, 0.1, 0.9], alpha: [1, 0.8, 0] };
const L_POP_MINT: Look = { material: M_LOOP_MINT, scale: [0.2, 1, 'outCubic'], erode: [0, 0.15, 0.9], alpha: [1, 0.8, 0] };
const L_POP_PINK: Look = { material: M_LOOP_PINK, scale: [0.2, 1, 'outCubic'], erode: [0, 0.15, 0.9], alpha: [1, 0.8, 0] };
const L_GROUND: Look = { material: M_GROUND, scale: [0.15, 1, 'outCubic'], erode: [0, 0.05, 0.35, 0.9], alpha: [1, 0.9, 0.5, 0] };
const L_COLUMN: Look = { material: M_COLUMN, scale: [0.75, 1, 'outCubic'], erode: [0.2, 0, 0.25, 0.8], alpha: [0, 1, 0.8, 0] };
const L_LANE: Look = { material: M_LANE, scale: [1, 1], alpha: [0, 1] };
const L_BUBBLE: Look = { material: M_BUBBLE, scale: [0.8, 1.3, 'outCubic'], erode: [0, 0.25, 1], alpha: [1, 0.7, 0] };
const L_MOTE: Look = { material: M_MOTE, scale: [1, 1, 0.6] };

const sPos: Vec3 = v3();
const sDir: Vec3 = v3(0, 1, 0);
const sVel: Vec3 = v3();
const sShape: Vec3 = v3(1, 1, 1);
const meshDef: MeshEffectDef = { geometry: LOOP, material: M_LOOP_PINK, position: sPos, direction: sDir, velocity: sVel, shape: sShape, life: 1 };

/**
 * One pooled mesh of a look: at `pos`, its +Z aimed along `dir`, `size` metres at full scale, living `life` seconds
 * (Infinity: until stopped) after `delay`, flying along `dir` at `speed`. `deep` stretches it along its axis.
 */
function cast(
  vfx: Vfx, geometry: THREE.BufferGeometry, look: Look, pos: Readonly<Vec3>, dir: Readonly<Vec3>, size: number, life: number,
  delay = 0, speed = 0, deep = 1, spin = 0, roll = 0,
): MeshEffectHandle {
  meshDef.geometry = geometry;
  meshDef.material = look.material;
  meshDef.scale = look.scale;
  meshDef.erode = look.erode;
  meshDef.alpha = look.alpha;
  copyV(sPos, pos);
  setV(sDir, dir.x, dir.y, dir.z);
  setV(sVel, dir.x * speed, dir.y * speed, dir.z * speed);
  setV(sShape, size, size, size * deep);
  meshDef.life = life;
  meshDef.delay = delay;
  meshDef.spin = spin;
  meshDef.roll = roll;
  meshDef.intro = life === Infinity ? 0.08 : undefined;
  return vfx.meshEffect(meshDef);
}

// ---------------------------------------------------------------------------
// Thread, scraps and streaks
// ---------------------------------------------------------------------------

const lineDef: RibbonDef = {
  mode: 'strip', width: 0.04, life: 0.25, hold: 0.05, wipe: 0.06, color: PINK, coreColor: BLUSH, intensity: 1.4, alpha: 1, opaque: 0.85,
  taper: 'both', core: 0.3, edgePower: 1.2, erode: [-0.2, 1], softness: 0.12, noiseTile: [0.5, 1], noiseSpeed: 2,
};
function lineLook(width: number, color: number, life: number, wipe: number): void {
  lineDef.width = width;
  lineDef.color = color;
  lineDef.coreColor = color === PINK ? BLUSH : 0xffffff;
  lineDef.life = life;
  lineDef.wipe = wipe;
  lineDef.hold = life * 0.3;
}
/** A thread drawn from `a` to `b` in `wipe` seconds, slack by `bow` metres sideways, gone after `life`. */
function thread(vfx: Vfx, a: Readonly<Vec3>, b: Readonly<Vec3>, width: number, color: number, life: number, bow = 0, wipe = 0.06): void {
  lineLook(width, color, life, wipe);
  const r = vfx.ribbon(lineDef);
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  let sx = -dz, sz = dx;
  const sl = Math.hypot(sx, sz) || 1;
  sx /= sl; sz /= sl;
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const w = Math.sin(t * Math.PI) * bow;
    r.push(setV(tL, a.x + dx * t + sx * w, a.y + dy * t + Math.sin(t * Math.PI * 2) * bow * 0.3, a.z + dz * t + sz * w));
  }
}
/** A thread wound upward round a point: `turns` times round, `height` tall, narrowing a little as it climbs. */
function helix(vfx: Vfx, base: Readonly<Vec3>, radius: number, height: number, turns: number, phase: number, color: number, width: number, life: number, wipe: number): void {
  lineLook(width, color, life, wipe);
  const r = vfx.ribbon(lineDef);
  for (let i = 0; i <= 28; i++) {
    const t = i / 28;
    const a = phase + t * turns * Math.PI * 2;
    const rr = radius * (1 - 0.3 * t);
    r.push(setV(tL, base.x + Math.cos(a) * rr, base.y + t * height, base.z + Math.sin(a) * rr));
  }
}
/** A thread that follows something: a trail no thicker than a finger. */
const trailDef: RibbonDef = {
  width: 0.04, life: 0.3, color: PINK, coreColor: BLUSH, intensity: 1.35, alpha: 1, opaque: 0.85, core: 0.3, edgePower: 1, softness: 0.1, minStep: 0.06,
  erode: [-0.2, 0.8],
};
function trail(vfx: Vfx, width: number, life: number, color: number, soft = false): RibbonHandle {
  trailDef.width = width;
  trailDef.life = life;
  trailDef.color = color;
  trailDef.coreColor = soft ? color : color === PINK ? BLUSH : 0xffffff;
  trailDef.alpha = soft ? 0.35 : 1;
  trailDef.opaque = soft ? 0.25 : 0.85;
  trailDef.softness = soft ? 0.5 : 0.1;
  trailDef.minStep = Math.max(0.05, width * 0.4);
  return vfx.ribbon(trailDef);
}

/** Scraps of paper: what her wind carries. */
const SCRAPS: ParticleDef = {
  shape: 'leaf', count: 6, dir: UP, spread: 1, speed: [1.5, 4], life: [0.7, 1.3], jitter: 0.25, size: [0.05, 0.09], drag: 1.6, gravity: 0.3,
  turbulence: 0.6, turbulenceFreq: 1.4, spin: [4, 10], inherit: 0.8, color: PAPER, colorEnd: 0xe6dcc6, opaque: 1, lit: 1, fadeIn: 0.03, fadeOut: 0.3, variance: 0.3,
};
/** Thin streaks pulled straight up by a column of warm air. */
const RISE_STREAK: ParticleDef = {
  shape: 'spark', count: 20, dir: UP, spread: 0.05, speed: [6, 12], life: [0.35, 0.7], jitter: { x: 1, y: 0.3, z: 1 }, size: [0.03, 0.05], stretch: 0.12,
  drag: 1.2, color: PAPER, colorEnd: MINT, intensity: 1.8, intensityEnd: 0.8, alpha: 0.8, fadeIn: 0.1, fadeOut: 0.5,
};
/** Air drawn in along a line toward her. */
const INWARD: ParticleDef = {
  shape: 'spark', count: 4, spread: 0.12, speed: [14, 22], life: [0.16, 0.3], jitter: 0.3, size: [0.03, 0.05], stretch: 0.06,
  color: MINT, colorEnd: PAPER, intensity: 1.8, alpha: 0.8, fadeIn: 0.15, fadeOut: 0.4,
};
/** The wind racing down a lane. */
const LANE_STREAK: ParticleDef = {
  shape: 'spark', rate: 70, spread: 0.03, speed: [11, 15], life: [0.35, 0.6], size: [0.035, 0.055], stretch: 0.13,
  color: PAPER, colorEnd: MINT, intensity: 1.5, alpha: 0.7, fadeIn: 0.15, fadeOut: 0.4,
};
const LANE_PINK: ParticleDef = {
  shape: 'spark', rate: 20, spread: 0.02, speed: [13, 17], life: [0.3, 0.5], size: [0.035, 0.05], stretch: 0.2,
  color: PINK, colorEnd: BLUSH, intensity: 2, alpha: 0.9, fadeIn: 0.1, fadeOut: 0.4,
};
const LANE_SCRAPS: ParticleDef = {
  shape: 'leaf', rate: 12, spread: 0.15, speed: [7, 10], life: [0.6, 0.9], size: [0.07, 0.12], drag: 0.2, gravity: 0.04, turbulence: 0.8, turbulenceFreq: 1.2,
  spin: [5, 12], color: PAPER, colorEnd: 0xe6dcc6, opaque: 1, lit: 1, fadeIn: 0.05, fadeOut: 0.3, variance: 0.3,
};
/** Short pale wisps shed by a thread in flight. */
const TAIL_WISP: ParticleDef = {
  shape: 'spark', rate: 20, spread: Math.PI, speed: [0.3, 1.2], life: [0.3, 0.55], jitter: 0.3, size: [0.025, 0.045], stretch: 0.08, drag: 2,
  inherit: 0.3, color: PAPER, colorEnd: MINT, intensity: 1.5, alpha: 0.7, fadeIn: 0.1, fadeOut: 0.6,
};

const ov: ParticleOverrides = {};
/** A burst with a start delay and a push. */
function burst(
  fx: FxCtx, def: ParticleDef | ParticlePreset, pos: Vec3, scale: number, tint: number | undefined, count: number, delay: number,
  velocity?: Vec3, dir?: Readonly<Vec3>,
): void {
  ov.scale = scale;
  ov.tint = tint;
  ov.countScale = count * fx.vfx.detailAt(pos);
  ov.delay = delay;
  ov.velocity = velocity;
  ov.dir = dir;
  fx.vfx.burst(def, pos, ov);
}

/** The level unit vector across `dir` (to its right). */
function across(dir: Readonly<Vec3>, out: Vec3): Vec3 {
  let x = -dir.z, z = dir.x;
  const l = Math.hypot(x, z);
  if (l < 1e-4) { x = 1; z = 0; } else { x /= l; z /= l; }
  return setV(out, x, 0, z);
}

/** Her ankle bells: one small high chime (never more than two together). */
function anklet(fx: FxCtx, pos: Vec3 | null, volume: number, pitch: number, delay = 0): void {
  sfx(fx.audio, 'bell.chime', pos, volume, pitch, delay);
}

// ---------------------------------------------------------------------------
// Following a moving body from a cue
// ---------------------------------------------------------------------------

const enum Kind { Skip, Kite, Loft, Mote }

/**
 * Cue skins are called once and never again, but a thread behind her has to stay behind her. The effects library
 * asks whatever an emitter follows for its position once a frame, so that question is used as the tick: this object
 * answers with where the thread ends now and feeds the ribbons as it does. Everything it owns ends by itself if the
 * emitter is ever recycled.
 */
class Follower extends THREE.Object3D {
  busy = false;
  /** Where it is now (a mesh may follow this). */
  readonly at: Vec3 = v3();
  private fx: FxCtx | null = null;
  private em: ParticleEmitter | null = null;
  private a: RibbonHandle | null = null;
  private b: RibbonHandle | null = null;
  private hum: LoopHandle | null = null;
  private kind: Kind = Kind.Skip;
  private who = -1;
  private mine = false;
  private left = 0;
  private age = 0;
  private dur = 1;
  private last = 0;
  private readonly from: Vec3 = v3();

  begin(fx: FxCtx, kind: Kind, fighterId: number, seconds: number, from?: Readonly<Vec3>): void {
    const vfx = fx.vfx;
    this.busy = true;
    this.fx = fx;
    this.kind = kind;
    this.who = fighterId;
    const mine = this.mine = fighterId === fx.viewId;
    this.left = seconds;
    this.dur = Math.max(0.05, seconds);
    this.age = 0;
    this.last = vfx.time;
    if (from) { copyV(this.from, from); copyV(this.at, from); } else fx.chest(fighterId, this.at);
    if (kind === Kind.Mote) {
      this.a = trail(vfx, 0.035, 0.3, PINK);
      this.b = null;
    } else if (kind === Kind.Skip) {
      // one pink thread and the pale shape of where she was
      this.a = trail(vfx, 0.07, 0.4, PINK);
      this.b = mine ? null : trail(vfx, 0.55, 0.28, MINT, true);
    } else {
      // the two tails of a kite
      this.a = trail(vfx, mine ? 0.018 : 0.05, kind === Kind.Kite ? (mine ? 0.5 : 0.9) : 0.6, PINK);
      this.b = kind === Kind.Kite ? trail(vfx, mine ? 0.018 : 0.05, mine ? 0.5 : 0.9, PAPER) : null;
    }
    const em = this.em = kind === Kind.Mote ? vfx.emitter('glints', { tint: PAPER, scale: 0.4 }) : vfx.emitter(TAIL_WISP);
    em.rate = kind === Kind.Mote ? 30 : mine ? 8 : 20;
    em.position.set(this.at.x, this.at.y, this.at.z);
    em.remaining = seconds + 0.2;
    em.follow = this;
    this.hum = kind === Kind.Kite ? sfxLoop(fx.audio, 'glide', mine ? null : this.at, 0.3, 1.25) : null;
  }

  override getWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    const fx = this.fx;
    if (fx && this.busy) {
      const now = fx.vfx.time;
      let dt = now - this.last;
      if (!(dt >= 0 && dt < 0.25)) dt = 1 / 60;
      this.last = now;
      this.left -= dt;
      const t = this.age += dt;
      const f = fx.sim.fighters.get(this.who);
      if (!f || !f.alive || this.left <= 0) this.finish();
      else if (this.kind === Kind.Mote) this.fly(fx, t);
      else this.tail(fx, f, t);
    }
    return target.set(this.at.x, this.at.y, this.at.z);
  }

  /** What was taken, on its way to her: a straight line that lifts a little in the middle. */
  private fly(fx: FxCtx, t: number): void {
    const k = Math.min(1, t / this.dur);
    const e = k * k;
    const to = fx.chest(this.who, tL);
    const from = this.from;
    setV(this.at, from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e + Math.sin(k * Math.PI) * 0.5, from.z + (to.z - from.z) * e);
    this.a?.push(this.at);
    if (k >= 1) {
      if (!this.mine) puff(fx.vfx, 'glints', to, 0.45, PAPER, 0.6);
      anklet(fx, this.mine ? null : to, 0.3, 2.6);
      this.finish();
    }
  }

  private tail(fx: FxCtx, f: Fighter, t: number): void {
    const body = f.body;
    const kind = this.kind;
    // the flight is over when she is no longer carried (other clients only know that from how she moves)
    if (kind === Kind.Kite && t > 0.5 && body.mode !== MoveMode.Fly && body.mode !== MoveMode.Dash) { this.finish(); return; }
    if (kind === Kind.Loft && t > 0.4 && body.grounded) { this.finish(); return; }
    // (round the viewer's own eyes nothing may trail: her own tails start at her heels, behind and below the view)
    const at = this.mine ? fx.feet(this.who, this.at) : fx.chest(this.who, this.at);
    if (this.mine) at.y += 0.3;
    const sx = Math.cos(body.yaw), sz = -Math.sin(body.yaw);
    const v = body.vel;
    this.em?.velocity.set(v.x, v.y, v.z);
    if (kind === Kind.Skip) {
      // (above the plain streaks every dash leaves, so it is hers)
      this.a?.push(setV(tL, at.x + sx * 0.1, at.y + (this.mine ? 0.1 : 0.55), at.z + sz * 0.1));
      this.b?.push(at);
    } else if (this.mine) {
      // in her own view the tails run back from her hands, past the edges of what she sees
      this.a?.push(fx.hand(this.who, 1, tL));
      this.b?.push(fx.hand(this.who, -1, tL));
    } else {
      const w = 0.3 + 0.07 * Math.sin(t * 13);
      const h = 0.06 * Math.sin(t * 9);
      this.a?.push(setV(tL, at.x + sx * w, at.y - 0.25 + h, at.z + sz * w));
      this.b?.push(setV(tL, at.x - sx * w, at.y - 0.25 - h, at.z - sz * w));
      if (this.hum && !this.mine) this.hum.setPos(at);
    }
  }

  /** False once it has finished, or when the emitter that ticks it was stopped or recycled under it. */
  get live(): boolean { return this.busy && this.em !== null && this.em.active; }

  finish(): void {
    this.busy = false;
    this.a?.end();
    this.b?.end();
    this.em?.stop();
    this.hum?.stop(0.3);
    this.a = this.b = null;
    this.em = null;
    this.hum = null;
    this.fx = null;
  }
}
const followers: Follower[] = [];
function follow(fx: FxCtx, kind: Kind, fighterId: number, seconds: number, from?: Readonly<Vec3>): Follower | null {
  if (!fx.sim.fighters.get(fighterId)) return null;
  let w: Follower | undefined;
  for (let i = 0; i < followers.length; i++) if (!followers[i].live) { w = followers[i]; break; }
  if (!w) {
    if (followers.length >= 10) return null;
    w = new Follower();
    followers.push(w);
  }
  w.finish();
  w.begin(fx, kind, fighterId, seconds, from);
  return w;
}

// ---------------------------------------------------------------------------
// Hands
// ---------------------------------------------------------------------------

interface HeldMaterials { pink: THREE.ShaderMaterial; mint: THREE.ShaderMaterial }
const heldMats = new WeakMap<Vfx, HeldMaterials>();
function heldMaterials(vfx: Vfx): HeldMaterials {
  let m = heldMats.get(vfx);
  if (!m) {
    m = { pink: vfx.effectMaterial(M_LOOP_PINK), mint: vfx.effectMaterial(M_LOOP_MINT) };
    m.pink.depthWrite = false;
    m.mint.depthWrite = false;
    heldMats.set(vfx, m);
  }
  return m;
}

/** What the viewed fighter wears at the hand: two loops of thread no wider than her wrist, turning through each other. */
class HeldLoops {
  readonly group = new THREE.Group();
  private readonly pink: THREE.Mesh;
  private readonly mint: THREE.Mesh;
  constructor(vfx: Vfx) {
    const m = heldMaterials(vfx);
    this.pink = new THREE.Mesh(LOOP, m.pink);
    this.mint = new THREE.Mesh(LOOP_FINE, m.mint);
    for (const part of [this.mint, this.pink]) {
      // just beyond the hand, so the loops show round the fingers
      part.position.set(0, 0.012, -0.08);
      part.frustumCulled = false;
      part.renderOrder = RENDER_ORDER.firstPerson + 2;
      this.group.add(part);
    }
  }
  set(radius: number, t: number, speed: number): void {
    this.pink.scale.setScalar(radius);
    this.pink.rotation.set(Math.sin(t * speed * 0.6) * 0.9, t * speed, 0);
    this.mint.scale.setScalar(radius * 1.25);
    this.mint.rotation.set(t * speed * 0.8, 0, Math.cos(t * speed * 0.5) * 0.8);
  }
}

interface HandStyle {
  sides: readonly (-1 | 1)[];
  /** Loop radius in metres as others see it, and how much charge adds. */
  base: number;
  grow: number;
  /** Seconds a wind-up without a charge takes to fill. */
  time: number;
  /** A whistle that climbs with the charge. */
  hum?: boolean;
  /** Her own view: the working hand is drawn back out of sight, so the hand held out in front wears the loops too. */
  guide?: boolean;
}
const RIGHT: readonly (-1 | 1)[] = [1];
const LEFT: readonly (-1 | 1)[] = [-1];
const BOTH: readonly (-1 | 1)[] = [1, -1];
const H_FLICK_R: HandStyle = { sides: RIGHT, base: 0.1, grow: 0.04, time: 0.1 };
const H_FLICK_L: HandStyle = { sides: LEFT, base: 0.1, grow: 0.04, time: 0.1 };
const H_SWEEP: HandStyle = { sides: BOTH, base: 0.11, grow: 0.06, time: 0.15 };
const H_GALE: HandStyle = { sides: RIGHT, base: 0.12, grow: 0.16, time: 0.9, hum: true, guide: true };
const H_POINT: HandStyle = { sides: RIGHT, base: 0.11, grow: 0.07, time: 0.28 };
const H_RAISE: HandStyle = { sides: BOTH, base: 0.1, grow: 0.08, time: 0.28 };
const H_SPIN: HandStyle = { sides: BOTH, base: 0.12, grow: 0.12, time: 0.45 };

/**
 * The anticipation of every move: loops of thread whipping round the hand, faster and wider as it charges. The
 * viewed fighter wears them at the fingers; everyone else also sees a thread whirled round the wrist.
 */
class HandView implements ActionView {
  private readonly held: HeldLoops[] = [];
  private readonly loops: MeshEffectHandle[] = [];
  private readonly whirl: RibbonHandle[] = [];
  private readonly hum: LoopHandle | null;
  private readonly id: number;
  private readonly mine: boolean;
  private readonly at: Vec3 = v3();
  private readonly aim: Vec3 = v3(0, 0, -1);
  private t = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, private readonly f: Fighter, private readonly style: HandStyle) {
    const vfx = fx.vfx;
    this.id = f.id;
    const mine = this.mine = fx.viewId === f.id;
    if (mine && style.guide) {
      const held = new HeldLoops(vfx);
      if (fx.fpHold(f.id, -1, held.group)) this.held.push(held);
    }
    for (const s of style.sides) {
      const held = mine ? new HeldLoops(vfx) : null;
      if (held && fx.fpHold(f.id, s, held.group)) { this.held.push(held); continue; }
      fx.hand(f.id, s, this.at);
      this.loops.push(cast(vfx, LOOP, L_HELD_PINK, this.at, FWD, 1, Infinity));
      this.loops.push(cast(vfx, LOOP_FINE, L_HELD_MINT, this.at, UP, 1, Infinity));
      if (fx.quality !== 'low') this.whirl.push(trail(vfx, 0.022, 0.16, PINK));
    }
    this.hum = style.hum ? sfxLoop(fx.audio, 'air.charge', mine ? null : fx.hand(f.id, style.sides[0], this.at), 0.22, 1.1) : null;
    this.update(0, 0);
  }

  update(dt: number, charge: number): void {
    if (this.done) return;
    const st = this.style;
    const t = this.t += dt;
    const k = Math.max(charge, Math.min(1, t / st.time));
    const speed = 9 + 16 * k;
    const r = (st.base + st.grow * k) * Math.min(1, 0.4 + t / 0.08);
    for (let i = 0; i < this.held.length; i++) this.held[i].set(r * 0.3, i ? -t : t, speed);
    if (this.loops.length > 0) {
      const scale = this.f.def.scale ?? 1;
      const aim = this.fx.sim.aimDir(this.f, this.aim);
      const side = across(aim, tB);
      let n = 0;
      for (const s of st.sides) {
        if (n * 2 >= this.loops.length) break;
        const at = this.fx.hand(this.id, s, this.at);
        const a = this.loops[n * 2], b = this.loops[n * 2 + 1];
        const ang = t * speed * s;
        // two loops through each other, tumbling about different axes
        a.setPosition(at); a.setDirection(setV(tC, Math.sin(ang), 0.35, Math.cos(ang))); a.setScale(r * scale);
        b.setPosition(at); b.setDirection(setV(tC, 0.3, Math.cos(ang * 0.8), Math.sin(ang * 0.8))); b.setScale(r * 1.4 * scale);
        // and a loose end whirled round the wrist, across her aim
        if (n < this.whirl.length) {
          const wr = r * 1.7 * scale, wa = t * (speed + 6) * s;
          this.whirl[n].push(setV(tC, at.x + side.x * Math.cos(wa) * wr, at.y + Math.sin(wa) * wr, at.z + side.z * Math.cos(wa) * wr));
        }
        n++;
      }
    }
    if (this.hum) {
      if (!this.mine) this.hum.setPos(this.fx.hand(this.id, st.sides[0], this.at));
      this.hum.setPitch(1.1 + 0.9 * k);
      this.hum.setVolume(0.2 + 0.3 * k);
    }
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    for (let i = 0; i < this.held.length; i++) this.fx.fpRelease(this.held[i].group);
    for (let i = 0; i < this.loops.length; i++) this.loops[i].stop(0.06);
    for (let i = 0; i < this.whirl.length; i++) this.whirl[i].end();
    this.hum?.stop(0.08);
  }
}

// ---------------------------------------------------------------------------
// Paper Cuts (strike): a flat mint crescent with a pink edge, a thread behind it, a white scratch where it lands
// ---------------------------------------------------------------------------

skinAction('miri.paperCuts', (fx, ev) => {
  const f = ev.f;
  const mine = fx.viewId === f.id;
  const third = ev.step >= 2;
  if (ev.phase === 'windup') return new HandView(fx, f, third ? H_SWEEP : ev.pose === 'whipL' ? H_FLICK_L : H_FLICK_R);
  if (ev.phase === 'release') {
    const at = mine ? null : fx.hand(f.id, ev.pose === 'whipL' ? -1 : 1, tA);
    // paper: "fft"; the third is the long one, "shhk"
    sfx(fx.audio, 'air.cast.light', at, third ? 0.4 : 0.3, third ? 1.4 : 1.9 + 0.12 * ev.step);
    if (third) sfx(fx.audio, 'air.impact.light', at, 0.18, 2.1, 0.03);
    if (mine) fx.feel.kick(third ? 0.5 : 0.25, ev.pose === 'whipL' ? 0.25 : -0.25);
    // the flick itself: a slice of mint opened in front of the hand and gone (the cut it throws is a hairline from behind)
    const side = ev.pose === 'whipL' ? -1 : 1;
    const aim = fx.sim.aimDir(f, tB);
    const hand = fx.hand(f.id, side, tC);
    setV(tC, hand.x + aim.x * 0.5, hand.y + aim.y * 0.5 + 0.05, hand.z + aim.z * 0.5);
    const size = (mine ? 0.2 : 0.32) * (third ? 1.4 : 1);
    const roll = third ? 0.25 : side * 0.9;
    cast(fx.vfx, SLIVER, L_SLICE, tC, aim, size, 0.13, 0, 7, 1, 0, roll);
    cast(fx.vfx, SLIVER_EDGE, L_SLICE_EDGE, tC, aim, size, 0.13, 0, 7, 1, 0, roll);
  }
  return undefined;
});

const bladeX = new THREE.Vector3();
const bladeY = new THREE.Vector3();
const bladeZ = new THREE.Vector3();
const bladeM = new THREE.Matrix4();
const bladeQ = new THREE.Quaternion();
/**
 * How a cut is held in the air: rolled about its flight by `roll`, then banked by `tilt` so that its face is not
 * edge-on to the line it flies along. A blade lying exactly along its flight is a hairline to the two people who
 * most need to see it: the one who threw it and the one it is coming for.
 */
function bladeAttitude(dir: Readonly<Vec3>, roll: number, tilt: number): THREE.Quaternion {
  const side = across(dir, tB);
  const ux = -side.z * dir.y, uy = side.z * dir.x - side.x * dir.z, uz = side.x * dir.y;
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const nx = ux * cr + side.x * sr, ny = uy * cr, nz = uz * cr + side.z * sr;
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  bladeZ.set(dir.x * ct + nx * st, dir.y * ct + ny * st, dir.z * ct + nz * st);
  bladeY.set(nx * ct - dir.x * st, ny * ct - dir.y * st, nz * ct - dir.z * st);
  bladeX.crossVectors(bladeY, bladeZ);
  return bladeQ.setFromRotationMatrix(bladeM.makeBasis(bladeX, bladeY, bladeZ));
}

class CutView implements EntityView<Projectile> {
  private readonly body: MeshEffectHandle;
  private readonly edge: MeshEffectHandle;
  private readonly thread: RibbonHandle;
  private readonly r: number;
  private readonly dir: Vec3 = v3(0, 0, -1);
  /** Metres it must have flown before its thread starts: at the thrower's own eye the first points would fill the view. */
  private readonly clear: number;
  private grown = 0;

  constructor(private readonly fx: FxCtx, p: Projectile, private readonly kite: boolean) {
    this.clear = p.owner === fx.viewId ? 3 : 0.6;
    const vfx = fx.vfx;
    const r = this.r = Math.max(0.2, p.radius);
    unit(p.vel, this.dir, FWD);
    // each one leaves the hand at its own tilt; the long third lies nearly flat
    const roll = (p.id & 1 ? 1 : -1) * (p.charge > 0.5 ? 0.3 : 0.6 + 0.5 * rand01(p.id, 3));
    meshDef.rotation = bladeAttitude(this.dir, roll, 0.6);
    this.body = cast(vfx, SLIVER, L_CUT, p.pos, this.dir, r, Infinity);
    this.edge = cast(vfx, SLIVER_EDGE, L_CUT_EDGE, p.pos, this.dir, r, Infinity);
    meshDef.rotation = undefined;
    this.thread = trail(vfx, kite ? 0.06 : 0.045, kite ? 0.22 : 0.16, PINK);
    this.update(0, p);
  }

  update(_dt: number, p: Projectile): void {
    const pos = p.pos;
    if (this.grown < 1) this.grown = Math.min(1, (this.fx.time - p.born) / 0.05);
    const s = this.r * (0.4 + 0.75 * this.grown);
    // (it keeps the attitude it left the hand with: it flies straight)
    this.body.setPosition(pos); this.body.setScale(s);
    this.edge.setPosition(pos); this.edge.setScale(s);
    if (p.travelled >= this.clear) this.thread.push(pos);
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3): void {
    this.body.stop(0.05);
    this.edge.stop(0.05);
    this.thread.end();
    if (reason === 'world') {
      // it nicks what it meets: a scratch across the surface and a scrap or two
      const n = unit(normal, tA, UP);
      const side = across(Math.abs(n.y) > 0.9 ? this.dir : n, tB);
      const len = fitToEye(pos, this.r * 1.6, 0.25, 0.06);
      setV(tC, pos.x + n.x * 0.04 - side.x * len, pos.y + n.y * 0.04, pos.z + n.z * 0.04 - side.z * len);
      setV(tD, pos.x + n.x * 0.04 + side.x * len, pos.y + n.y * 0.04, pos.z + n.z * 0.04 + side.z * len);
      thread(this.fx.vfx, tC, tD, 0.03, PAPER, 0.22, 0, 0.03);
      if (this.fx.quality !== 'low') burst(this.fx, SCRAPS, pos, 0.7, undefined, 0.35, 0, undefined, n);
      sfx(this.fx.audio, 'hit.tick', pos, 0.2, 1.9);
    }
  }
}
skinProjectile('miri.paperCut', (fx, p) => new CutView(fx, p, false));
skinProjectile('miri.kiteCut', (fx, p) => new CutView(fx, p, true));

/** A short scratch across a blow at the point it landed, tilted differently each time. */
function scratch(fx: FxCtx, res: HitResult, length: number, color: number, salt: number): void {
  const p = res.point;
  const dir = unit(res.dir, tA, FWD);
  const side = across(dir, tB);
  const a = (rand01(res.victim * 7 + salt, (fx.time * 30) | 0) - 0.5) * 2.4;
  const c = Math.cos(a), s = Math.sin(a);
  // across the blow: `side` turned about `dir` by `a`
  const ux = -side.z * dir.y, uy = side.z * dir.x - side.x * dir.z, uz = side.x * dir.y;
  const ax = side.x * c + ux * s, ay = uy * s, az = side.z * c + uz * s;
  const h = fitToEye(p, length, 0.25, 0.08) * 0.5;
  setV(tC, p.x - ax * h - dir.x * 0.06, p.y - ay * h - dir.y * 0.06, p.z - az * h - dir.z * 0.06);
  setV(tD, p.x + ax * h - dir.x * 0.06, p.y + ay * h - dir.y * 0.06, p.z + az * h - dir.z * 0.06);
  thread(fx.vfx, tC, tD, 0.035, color, 0.2, 0, 0.03);
}

skinHit('miri.paperCuts', (fx, res) => {
  const blocked = (res.flags & HitFlag.Blocked) !== 0;
  scratch(fx, res, blocked ? 0.35 : 0.6, PAPER, 1);
  if (!blocked && res.victim !== fx.viewId && fx.quality !== 'low') {
    burst(fx, SCRAPS, res.point, 0.6, undefined, 0.35, 0, setV(tE, res.dir.x * 2, 1, res.dir.z * 2));
  }
});

// ---------------------------------------------------------------------------
// Gale Palm (heavy): a ball of wind wound in thread, a white ring where it lands
// ---------------------------------------------------------------------------

skinAction('miri.galePalm', (fx, ev) => {
  const f = ev.f;
  const mine = fx.viewId === f.id;
  if (ev.phase === 'windup') return new HandView(fx, f, H_GALE);
  if (ev.phase === 'release') {
    const c = ev.charge;
    const at = mine ? null : fx.hand(f.id, 1, tA);
    // a whoosh that sits higher the longer it was held
    sfx(fx.audio, 'air.cast.heavy', at, 0.45 + 0.2 * c, 1.2 + 0.25 * c);
    sfx(fx.audio, 'air.cast.light', at, 0.3, 1.5 + 0.4 * c, 0.02);
    if (mine) { fx.feel.kick(1 + 0.8 * c, 0); fx.feel.punchFov(1.5 + c); }
  }
  return undefined;
});

skinCue('miri.galePalm', (fx, cue) => {
  const vfx = fx.vfx;
  const dir = unit(cue.dir, tA, FWD);
  const c = Math.max(0, Math.min(1, cue.scale));
  const mine = cue.owner === fx.viewId;
  // the palm opens: a loop of mint thrown off the hand, threads flicked forward round it
  if (!mine) cast(vfx, LOOP_FINE, L_POP_MINT, cue.pos, dir, 0.45 + 0.4 * c, Math.max(0.2, cue.dur), 0, 6);
  const side = across(dir, tB);
  const n = fx.quality === 'low' ? 1 : 3;
  for (let i = 0; i < n; i++) {
    const o = (i - (n - 1) / 2) * 0.22;
    setV(tC, cue.pos.x + side.x * o + dir.x * 0.3, cue.pos.y + (i === 1 ? 0.12 : -0.05), cue.pos.z + side.z * o + dir.z * 0.3);
    setV(tD, tC.x + dir.x * (1.4 + c) + side.x * o * 1.5, tC.y + dir.y * (1.4 + c), tC.z + dir.z * (1.4 + c) + side.z * o * 1.5);
    thread(vfx, tC, tD, mine ? 0.02 : 0.03, i === 1 ? PAPER : PINK, 0.22, o * 0.6, 0.05);
  }
});

class GaleView implements EntityView<Projectile> {
  private readonly ball: MeshEffectHandle;
  private readonly hoop: MeshEffectHandle;
  private readonly a: RibbonHandle;
  private readonly b: RibbonHandle;
  private readonly em: ParticleEmitter;
  private readonly hum: LoopHandle;
  private readonly r: number;
  private readonly dir: Vec3 = v3(0, 0, -1);
  private readonly clear: number;
  private t: number;
  private grown = 0;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    this.clear = p.owner === fx.viewId ? 3 : 0.6;
    this.r = Math.max(0.3, p.radius);
    this.t = rand01(p.id, 2) * 6;
    unit(p.vel, this.dir, FWD);
    this.ball = cast(vfx, vfx.geo.sphereLow, L_BALL, p.pos, this.dir, 1, Infinity);
    this.hoop = cast(vfx, LOOP_FINE, L_HELD_MINT, p.pos, this.dir, 1, Infinity, 0, 0, 1, 9);
    // the thread it is wound in: two ends spiralling round its path
    this.a = trail(vfx, 0.045, 0.2, PINK);
    this.b = trail(vfx, 0.035, 0.2, PAPER);
    this.em = vfx.emitter('airWisp', { tint: MINT, scale: 0.5 });
    this.em.rate = 0;
    this.hum = sfxLoop(fx.audio, 'air.travel', p.pos, 0.4, 1.35);
    this.update(0, p);
  }

  update(dt: number, p: Projectile): void {
    const pos = p.pos;
    const t = this.t += dt;
    if (this.grown < 1) this.grown = Math.min(1, (this.fx.time - p.born) / 0.1);
    const g = this.grown;
    const r = this.r * (0.3 + 0.7 * g);
    const dir = unit(p.vel, this.dir, this.dir);
    this.ball.setPosition(pos); this.ball.setDirection(dir); this.ball.setScale(r);
    this.hoop.setPosition(pos); this.hoop.setDirection(dir); this.hoop.setScale(r * 1.15);
    const side = across(dir, tB);
    // `up` completes the frame across the flight
    const ux = -side.z * dir.y, uy = side.z * dir.x - side.x * dir.z, uz = side.x * dir.y;
    const ang = t * 30, c = Math.cos(ang) * r, s = Math.sin(ang) * r;
    if (p.travelled >= this.clear) {
      this.a.push(setV(tC, pos.x + side.x * c + ux * s, pos.y + uy * s, pos.z + side.z * c + uz * s));
      this.b.push(setV(tC, pos.x - side.x * c - ux * s, pos.y - uy * s, pos.z - side.z * c - uz * s));
    }
    this.em.position.set(pos.x, pos.y, pos.z);
    this.em.rate = 18 * g;
    this.hum.setPos(pos);
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3, surface: number): void {
    const fx = this.fx, vfx = fx.vfx;
    this.ball.stop(0.06);
    this.hoop.stop(0.06);
    this.a.end();
    this.b.end();
    this.em.stop();
    this.hum.stop(0.08);
    if (reason === 'world' || reason === 'expire') {
      // the white ring where it lands, flat against what it met
      const n = reason === 'world' ? unit(normal, tA, UP) : setV(tA, -this.dir.x, -this.dir.y, -this.dir.z);
      const size = fitToEye(pos, this.r * 2.4, 0.4, 0.15);
      cast(vfx, LOOP, L_POP_WHITE, pos, n, size, 0.26);
      if (fx.quality !== 'low') cast(vfx, LOOP_FINE, L_POP_MINT, pos, n, size * 0.6, 0.3, 0.04);
      if (reason === 'world') {
        puff(vfx, 'dust', pos, 0.8, surfaceDust(surface), 0.8, n);
        burst(fx, SCRAPS, pos, 0.8, undefined, 0.6, 0, undefined, n);
        sfx(fx.audio, 'air.impact.heavy', pos, 0.45, 1.3);
      } else {
        puff(vfx, 'airPuff', pos, 0.5, MINT, 0.6);
      }
    }
  }
}
skinProjectile('miri.galePalm', (fx, p) => new GaleView(fx, p));

skinHit('miri.galePalm', (fx, res) => {
  const vfx = fx.vfx;
  const p = res.point;
  const dir = unit(res.dir, tA, FWD);
  const mine = res.victim === fx.viewId;
  const blocked = (res.flags & HitFlag.Blocked) !== 0;
  const power = Math.min(1, res.damage / 40);
  const size = fitToEye(p, 0.8 + 0.6 * power, 0.3, 0.1);
  cast(vfx, LOOP, L_POP_WHITE, p, dir, size, 0.24);
  if (fx.quality !== 'low') cast(vfx, LOOP_FINE, L_POP_PINK, p, dir, size * 0.55, 0.3, 0.04);
  if (mine || blocked) return;
  // threads pulled off them along the push
  const side = across(dir, tB);
  for (let i = 0; i < 3; i++) {
    const o = (i - 1) * 0.35;
    setV(tC, p.x + side.x * o, p.y + (i === 1 ? 0.3 : -0.2), p.z + side.z * o);
    setV(tD, tC.x + dir.x * (1.6 + power), tC.y + dir.y * (1.6 + power) + 0.2, tC.z + dir.z * (1.6 + power));
    thread(vfx, tC, tD, 0.035, i === 1 ? PAPER : PINK, 0.26, o * 0.5, 0.07);
  }
  puff(vfx, 'airPuff', p, 0.7, MINT, 0.8, dir, setV(tE, dir.x * 5, 1, dir.z * 5));
  fx.feel.shake(0.2, p);
});

// ---------------------------------------------------------------------------
// Thermal (signature): a column of warm air, threads wound up it
// ---------------------------------------------------------------------------

skinAction('miri.thermal', (fx, ev) => (ev.phase === 'windup' ? new HandView(fx, ev.f, H_RAISE) : undefined));

skinCue('miri.thermal', (fx, cue) => {
  const vfx = fx.vfx;
  const r = cue.scale;
  const life = Math.max(0.4, cue.dur);
  const mine = cue.owner === fx.viewId;
  const low = fx.quality === 'low';
  const pos = cue.pos;
  const gy = fx.ground(pos.x, pos.z);
  const grounded = pos.y - gy < 1.5;
  const base = setV(tA, pos.x, (grounded ? gy : pos.y) + 0.08, pos.z);
  cast(vfx, COLUMN, L_COLUMN, base, UP, r, life + 0.3, 0, 0, THERMAL_RISE / r);
  // thread drawn up it, twice round
  helix(vfx, base, r * 0.55, THERMAL_RISE, 1.6, 0, PINK, mine ? 0.03 : 0.05, life, 0.3);
  if (!low) helix(vfx, base, r * 0.75, THERMAL_RISE * 0.85, 1.3, Math.PI, PAPER, mine ? 0.02 : 0.035, life, 0.36);
  setV(tC, base.x, base.y + 0.4, base.z);
  burst(fx, RISE_STREAK, tC, r / 2.4, undefined, low ? 0.6 : 1, 0);
  if (!low) burst(fx, RISE_STREAK, setV(tD, base.x, base.y + 2.4, base.z), r / 2.4, undefined, 0.7, 0.14);
  if (grounded) {
    // what it lifts off the ground
    cast(vfx, FLAT, L_GROUND, base, UP, r, 0.45);
    puff(vfx, 'dustRing', base, r / 3.4, surfaceDust(fx.sim.world.surfaceAt(pos.x, pos.z)), 0.8);
    burst(fx, SCRAPS, tC, r / 1.6, undefined, low ? 0.8 : 1.6, 0, setV(tE, 0, 6, 0));
  }
  // a rising whoop, and her ankle bells as her feet leave the ground
  const at = mine ? null : pos;
  sfx(fx.audio, 'updraft', at, 0.6, 1.2);
  sfx(fx.audio, 'pipe.sing', at, 0.3, 1);
  sfx(fx.audio, 'pipe.sing', at, 0.25, 1.5, 0.12);
  anklet(fx, at, 0.25, 2.4, 0.06);
  anklet(fx, at, 0.2, 2.8, 0.2);
  if (mine) fx.feel.punchFov(2);
});

// ---------------------------------------------------------------------------
// Kite Line (tech1): a lane of wind 15 m long and 4 m wide
// ---------------------------------------------------------------------------

skinAction('miri.kiteLine', (fx, ev) => {
  if (ev.phase === 'windup') return new HandView(fx, ev.f, H_POINT);
  if (ev.phase === 'release' && fx.viewId === ev.f.id) fx.feel.kick(0.4, 0);
  return undefined;
});

skinCue('miri.kiteLine', (fx, cue) => {
  const vfx = fx.vfx;
  const dir = unit(cue.dir, tA, FWD);
  const mine = cue.owner === fx.viewId;
  // the line is paid out: one thread thrown down the middle of the lane, start to end
  const from = setV(tC, cue.pos.x + dir.x * 0.5, cue.pos.y + 0.9, cue.pos.z + dir.z * 0.5);
  const ex = cue.pos.x + dir.x * cue.scale, ez = cue.pos.z + dir.z * cue.scale;
  thread(vfx, from, setV(tD, ex, fx.ground(ex, ez) + 0.3, ez), 0.05, PINK, 0.5, 0.5, 0.22);
  sfx(fx.audio, 'air.cast.light', mine ? null : cue.pos, 0.4, 1.3);
  sfx(fx.audio, 'updraft', mine ? null : cue.pos, 0.3, 1.6);
});

class LaneView implements EntityView<Zone> {
  private readonly sheet: MeshEffectHandle;
  private readonly flow: ParticleEmitter;
  private readonly pink: ParticleEmitter | null;
  private readonly scraps: ParticleEmitter | null;
  private readonly hum: LoopHandle;
  private readonly dir: Vec3 = v3();
  private readonly side: Vec3 = v3();
  private readonly half: number;

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx;
    const low = fx.quality === 'low';
    const dir = setV(this.dir, -Math.sin(z.yaw), 0, -Math.cos(z.yaw));
    const side = setV(this.side, -dir.z, 0, dir.x);
    const half = this.half = z.radius;
    const left = Math.max(0.5, z.until - fx.time);
    const base = setV(tA, z.pos.x, fx.ground(z.pos.x, z.pos.z) + 0.14, z.pos.z);
    this.sheet = cast(vfx, SHEET, L_LANE, base, dir, LANE_WIDTH, Infinity, 0, 0, (half * 2) / LANE_WIDTH);
    // its two edges are threads pegged along the ground for as long as it blows
    for (let s = -1; s <= 1; s += 2) {
      lineLook(0.08, s < 0 ? PINK : PAPER, left, 0.35);
      lineDef.hold = Math.max(0, left - 0.6);
      const r = vfx.ribbon(lineDef);
      for (let i = 0; i <= 16; i++) {
        const d = (i / 16 * 2 - 1) * half;
        const x = z.pos.x + dir.x * d + side.x * s * LANE_WIDTH * 0.5, zz = z.pos.z + dir.z * d + side.z * s * LANE_WIDTH * 0.5;
        r.push(setV(tL, x, fx.ground(x, zz) + 0.12, zz));
      }
    }
    this.flow = vfx.emitter(LANE_STREAK);
    this.pink = low ? null : vfx.emitter(LANE_PINK);
    this.scraps = low ? null : vfx.emitter(LANE_SCRAPS);
    for (const em of [this.flow, this.pink, this.scraps]) em?.direction.set(dir.x, 0.02, dir.z);
    this.hum = sfxLoop(fx.audio, 'air.zone', z.pos, 0.35, 1.35);
    this.update(0, z);
  }

  update(_dt: number, z: Zone): void {
    // each emitter jumps to a new spot in the upwind half every frame, so the streaks fill the lane and run its length
    this.place(this.flow, z, 0.9, 1.1);
    if (this.pink) this.place(this.pink, z, 0.9, 0.9);
    if (this.scraps) this.place(this.scraps, z, 0.8, 0.7);
  }

  private place(em: ParticleEmitter, z: Zone, wide: number, high: number): void {
    const d = (Math.random() * 1.15 - 1) * this.half;
    const w = (Math.random() - 0.5) * LANE_WIDTH * wide;
    const x = z.pos.x + this.dir.x * d + this.side.x * w, zz = z.pos.z + this.dir.z * d + this.side.z * w;
    em.position.set(x, this.fx.ground(x, zz) + 0.25 + Math.random() * high, zz);
  }

  end(): void {
    this.sheet.stop(0.4);
    this.flow.stop();
    this.pink?.stop();
    this.scraps?.stop();
    this.hum.stop(0.4);
  }
}
skinZone('miri.kiteLine', (fx, z) => new LaneView(fx, z));

// ---------------------------------------------------------------------------
// Pickpocket (tech2): a thread snapped out and back, the air drawn in, what she took flying to her
// ---------------------------------------------------------------------------

skinAction('miri.pickpocket', (fx, ev) => {
  if (ev.phase === 'windup') return new HandView(fx, ev.f, H_POINT);
  if (ev.phase === 'release' && fx.viewId === ev.f.id) fx.feel.kick(-0.5, 0);
  return undefined;
});

skinCue('miri.pickpocket', (fx, cue) => {
  const vfx = fx.vfx;
  const reach = cue.scale;
  const dir = unit(cue.dir, tA, FWD);
  const mine = cue.owner === fx.viewId;
  const side = across(dir, tB);
  const hand = fx.sim.fighters.get(cue.owner) ? fx.hand(cue.owner, 1, tC) : copyV(tC, cue.pos);
  // the thread: out to the end of her reach in a blink
  setV(tD, cue.pos.x + dir.x * reach, cue.pos.y + dir.y * reach, cue.pos.z + dir.z * reach);
  thread(vfx, hand, tD, mine ? 0.03 : 0.045, PINK, 0.3, 0.45, 0.07);
  if (fx.quality !== 'low') thread(vfx, hand, tD, 0.025, PAPER, 0.26, -0.35, 0.09);
  // the air inside the cone comes back to her along its edges
  const back = setV(tE, -dir.x, -dir.y, -dir.z);
  for (let i = 1; i <= 3; i++) {
    const d = (reach * i) / 3.3;
    for (let s = -1; s <= 1; s += 2) {
      const w = s * d * TAN_PICK * 0.7;
      setV(tL, cue.pos.x + dir.x * d + side.x * w, cue.pos.y + dir.y * d - 0.25, cue.pos.z + dir.z * d + side.z * w);
      burst(fx, INWARD, tL, 1, undefined, mine ? 0.6 : 1, (3 - i) * 0.05, undefined, back);
    }
  }
  sfx(fx.audio, 'air.cast.light', mine ? null : cue.pos, 0.38, 1.7);
  sfx(fx.audio, 'updraft', mine ? null : cue.pos, 0.22, 2, 0.05);
});

skinCue('miri.pickpocketTake', (fx, cue) => {
  const vfx = fx.vfx;
  const pos = cue.pos;
  const victim = fx.sim.fighters.get(cue.target);
  const size = (victim?.def.scale ?? 1) * 1.05;
  // it goes like a soap bubble (not drawn round the eyes of the one who lost it)
  if (cue.target !== fx.viewId) {
    cast(vfx, vfx.geo.sphere, L_BUBBLE, pos, UP, size, 0.24);
    cast(vfx, LOOP_FINE, L_POP_WHITE, pos, unit(cue.dir, tA, FWD), size * 1.1, 0.22);
    puff(vfx, 'glints', pos, 0.7, PAPER, 0.8);
  }
  sfx(fx.audio, 'air.impact.light', cue.target === fx.viewId ? null : pos, 0.35, 2.3);
  // and what was in it flies to her on a thread
  const m = follow(fx, Kind.Mote, cue.owner, Math.max(0.15, cue.dur), pos);
  if (m) {
    meshDef.follow = m.at;
    cast(vfx, vfx.geo.sphereLow, L_MOTE, pos, UP, 0.09, Math.max(0.15, cue.dur) + 0.03);
    meshDef.follow = undefined;
  }
});

/** The half-second marker the take leaves is the mote's business: nothing is drawn for it. */
const NO_ZONE: EntityView<Zone> = { update() { /* nothing to move */ }, end() { /* nothing to release */ } };
skinZone('miri.pickpocket', () => NO_ZONE);

// ---------------------------------------------------------------------------
// Skip (mobility): a pink thread and a pale afterimage, one chime
// ---------------------------------------------------------------------------

skinAction('miri.skip', () => undefined);

skinCue('miri.skip', (fx, cue) => {
  const vfx = fx.vfx;
  const dir = unit(cue.dir, tA, FWD);
  const mine = cue.owner === fx.viewId;
  if (!mine) {
    // the loop she leaves through, and the line of where she is going
    cast(vfx, LOOP_FINE, L_POP_MINT, cue.pos, dir, 0.75, 0.24);
    if (fx.quality !== 'low') cast(vfx, LOOP_FINE, L_POP_PINK, cue.pos, dir, 0.45, 0.2, 0.03, 8);
  }
  const feet = setV(tC, cue.pos.x, fx.ground(cue.pos.x, cue.pos.z) + 0.1, cue.pos.z);
  if (cue.pos.y - feet.y < 2) burst(fx, SCRAPS, feet, 0.7, undefined, mine ? 0.4 : 0.8, 0, setV(tE, dir.x * 3, 1.5, dir.z * 3));
  follow(fx, Kind.Skip, cue.owner, Math.max(0.1, cue.dur) + 0.14);
  anklet(fx, mine ? null : cue.pos, 0.32, 2.25);
  if (mine) fx.feel.punchFov(2.5);
});

// ---------------------------------------------------------------------------
// Sidewind (guard): the blow is led past her along a thread
// ---------------------------------------------------------------------------

skinCue('miri.sidewind', (fx, cue) => {
  const vfx = fx.vfx;
  const mine = cue.owner === fx.viewId;
  const flat = flatDir(unit(cue.dir, tA, FWD), tB);
  const side = across(flat, tD);
  const pos = cue.pos;
  const R = mine ? 1.2 : 1.05;
  // a thread drawn from in front of her round her side and away behind: the way the blow was made to go
  for (let k = 0; k < (fx.quality === 'low' ? 1 : 2); k++) {
    lineLook(k ? 0.04 : 0.075, k ? PAPER : PINK, 0.34, 0.09);
    const r = vfx.ribbon(lineDef);
    const rr = R + k * 0.16;
    const y = pos.y + 0.2 - k * 0.3;
    for (let i = 0; i <= 10; i++) {
      const a = -0.6 + (i / 10) * 2.4;
      r.push(setV(tL, pos.x + (flat.x * Math.cos(a) + side.x * Math.sin(a)) * rr, y + 0.12 * Math.sin(a * 2), pos.z + (flat.z * Math.cos(a) + side.z * Math.sin(a)) * rr));
    }
    // ...and on past her, straight off the end of the curve
    const ca = Math.cos(1.8), sa = Math.sin(1.8);
    const ex = pos.x + (flat.x * ca + side.x * sa) * rr, ez = pos.z + (flat.z * ca + side.z * sa) * rr;
    const tx = -flat.x * sa + side.x * ca, tz = -flat.z * sa + side.z * ca;
    for (let i = 1; i <= 4; i++) r.push(setV(tL, ex + tx * i * 0.7, y - 0.04 * i, ez + tz * i * 0.7));
  }
  if (!mine) {
    // the slanted sheet of air it slid along, standing between her and the attacker and swept aside
    setV(tC, pos.x + flat.x * 0.95, pos.y + 0.15, pos.z + flat.z * 0.95);
    cast(vfx, SLIVER, L_SLICE, tC, side, 1.15, 0.3, 0, 3, 1, 0, 1.25);
    cast(vfx, SLIVER_EDGE, L_SLICE_EDGE, tC, side, 1.15, 0.3, 0, 3, 1, 0, 1.25);
  }
  if (cue.scale > 0.5) {
    // someone at arm's length is blown back with it
    setV(tC, pos.x + flat.x * 0.9, pos.y, pos.z + flat.z * 0.9);
    puff(vfx, 'airPuff', tC, mine ? 0.4 : 0.8, MINT, 0.8, flat, setV(tE, flat.x * 8, 0.5, flat.z * 8));
    setV(tE, tC.x + flat.x * 1.6, tC.y + 0.15, tC.z + flat.z * 1.6);
    thread(vfx, tC, tE, 0.03, PAPER, 0.22, 0.12, 0.05);
  }
  sfx(fx.audio, 'air.cast.light', mine ? null : pos, 0.34, 2);
  anklet(fx, mine ? null : pos, 0.2, 2.6, 0.03);
});

skinHit('miri.sidewind', (fx, res) => {
  scratch(fx, res, 0.5, MINT, 2);
  if (res.victim !== fx.viewId) puff(fx.vfx, 'airPuff', res.point, 0.5, MINT, 0.6, res.dir);
});

// ---------------------------------------------------------------------------
// Kite Season (ultimate): she flies, two kite tails behind her; the drop is a ring of thread thrown along the ground
// ---------------------------------------------------------------------------

skinAction('miri.kiteSeason', (fx, ev) => {
  const f = ev.f;
  if (ev.phase !== 'windup') return undefined;
  const mine = fx.viewId === f.id;
  const feet = fx.feet(f.id, tA);
  sfx(fx.audio, 'ult.cast', mine ? null : feet, 0.55, 1.3);
  if (!mine) {
    // thread winding up round her as she spins
    const scale = f.def.scale ?? 1;
    helix(fx.vfx, feet, 0.75 * scale, 1.9 * scale, 2, 0, PINK, 0.045, 0.5, 0.4);
    if (fx.quality !== 'low') helix(fx.vfx, feet, 0.9 * scale, 1.7 * scale, 1.6, Math.PI, PAPER, 0.03, 0.5, 0.42);
  }
  return new HandView(fx, f, H_SPIN);
});

skinCue('miri.kiteSeason', (fx, cue) => {
  const vfx = fx.vfx;
  const mine = cue.owner === fx.viewId;
  const low = fx.quality === 'low';
  const pos = cue.pos;
  const base = setV(tA, pos.x, fx.ground(pos.x, pos.z) + 0.08, pos.z);
  // the gust that takes her up
  cast(vfx, FLAT, L_GROUND, base, UP, 2.6, 0.5);
  puff(vfx, 'dustRing', base, 0.75, surfaceDust(fx.sim.world.surfaceAt(pos.x, pos.z)), 0.8);
  setV(tC, base.x, base.y + 0.3, base.z);
  burst(fx, SCRAPS, tC, 1.4, undefined, low ? 1 : 2, 0, setV(tE, 0, 5, 0));
  burst(fx, RISE_STREAK, tC, 0.6, undefined, low ? 0.5 : 0.9, 0);
  follow(fx, Kind.Kite, cue.target >= 0 ? cue.target : cue.owner, Math.max(0.5, cue.dur));
  const at = mine ? null : pos;
  sfx(fx.audio, 'air.ult', at, 0.55, 1.35);
  sfx(fx.audio, 'updraft', at, 0.45, 1.35);
  anklet(fx, at, 0.3, 2.2, 0.05);
  anklet(fx, at, 0.25, 2.8, 0.22);
  if (mine) fx.feel.punchFov(3);
});

skinCue('miri.kiteSeasonSlam', (fx, cue) => {
  const vfx = fx.vfx;
  const r = cue.scale;
  const life = Math.max(0.35, cue.dur);
  const low = fx.quality === 'low';
  const mine = cue.owner === fx.viewId;
  const pos = cue.pos;
  const base = setV(tA, pos.x, fx.ground(pos.x, pos.z) + 0.1, pos.z);
  cast(vfx, FLAT, L_GROUND, base, UP, r, life * 0.8);
  if (!low) cast(vfx, FLAT, L_GROUND, base, UP, r * 0.6, life, 0.08);
  // threads thrown out along the ground like the spokes of a kite
  const n = low ? 5 : 9;
  const spin = rand01(cue.owner, (fx.time * 10) | 0) * 6;
  for (let i = 0; i < n; i++) {
    const a = spin + (i / n) * Math.PI * 2;
    const cx = Math.cos(a), cz = Math.sin(a);
    setV(tC, base.x + cx * 0.5, base.y + 0.25, base.z + cz * 0.5);
    const ex = base.x + cx * r, ez = base.z + cz * r;
    thread(vfx, tC, setV(tD, ex, fx.ground(ex, ez) + 0.15, ez), 0.045, i % 2 ? PAPER : PINK, 0.34, 0.25, 0.12);
  }
  const dust = surfaceDust(fx.sim.world.surfaceAt(pos.x, pos.z));
  puff(vfx, 'dustRing', base, r / 3.2, dust, 1);
  setV(tC, base.x, base.y + 0.3, base.z);
  burst(fx, SCRAPS, tC, r / 2, undefined, low ? 1.2 : 2.5, 0, setV(tE, 0, 4, 0));
  stamp(vfx, 'dustMark', base, r * 0.6, 5, undefined, 0.5);
  sfx(fx.audio, 'air.explode', pos, 0.55, 1.4);
  sfx(fx.audio, 'land.hard', pos, 0.4, 1.25);
  anklet(fx, mine ? null : pos, 0.3, 2);
  fx.feel.shake(0.5, pos);
});

skinCue('miri.kiteSeasonLoft', (fx, cue) => {
  // nothing safe below: the kite stays open and one tail stays out behind her until she lands
  const mine = cue.owner === fx.viewId;
  follow(fx, Kind.Loft, cue.owner, Math.max(0.5, cue.dur));
  sfx(fx.audio, 'glide', mine ? null : cue.pos, 0.35, 1.2);
  anklet(fx, mine ? null : cue.pos, 0.22, 2.5);
});

skinHit('miri.kiteSeason', (fx, res) => {
  scratch(fx, res, 0.7, PAPER, 3);
  if (fx.quality !== 'low') scratch(fx, res, 0.5, PINK, 4);
  if (res.victim !== fx.viewId && eyeDistance(res.point) > 1.5) {
    cast(fx.vfx, LOOP_FINE, L_POP_MINT, res.point, unit(res.dir, tA, UP), 0.8, 0.24);
  }
});
