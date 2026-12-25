// Tamsin Okoro, "the Bottler": bottled weather.
//
// Everything she throws is a physical jar: pale glass, a cork, and one of four kinds of weather glowing inside
// (Tide teal water, Ember orange coals, Stone ochre grit, Gale pale swirling air). The glass and the cork are the
// same on every jar; the contents, the trail and the burst are what tell them apart. Her own marks are brand purple
// (the outline of a Doorstep ring, the sparks of Two for One) and brass.
//
// Who draws what:
// - a thrown jar's view owns the jar in flight and the breaking glass;
// - the `tamsin.burst*` cues own the weather that comes out (sized by the cue's blast radius);
// - a trap's zone view owns the jar on the ground and the ring at its trigger radius.

import * as THREE from 'three';
import type { LoopHandle } from '../../../audio';
import { v3, type Vec3 } from '../../../core/math';
import { HitFlag, type Fighter, type HitResult, type ISim, type Projectile, type RemoveReason, type Zone } from '../../../sim/types';
import { FluidKind, type FluidSample, type Surface } from '../../../world/api';
import { RENDER_ORDER } from '../../shared';
import {
  EFFECT_MATERIALS as MAT, ensureMask,
  type EffectParams, type LightHandle, type MeshEffectHandle, type ParticleDef, type ParticleEmitter, type ParticleOverrides,
  type ParticlePreset, type RibbonHandle, type Vfx,
} from '../../vfx';
import { applyEffectParams } from '../../vfx/effectMaterial';
import { skinAction, skinCue, skinHit, skinOwnsGuard, skinProjectile, skinStart, skinZone, type ActionView, type EntityView, type FxCtx } from '../api';
import { UP, chunks, fitToEye, flashAt, puff, rand01, ring, setV, sfx, sfxLoop, stamp, surfaceDust, unit } from '../util';

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

const TIDE = 0, EMBER = 1, STONE = 2, GALE = 3;
type JarEl = 'water' | 'fire' | 'earth' | 'air';
const JAR_EL: readonly JarEl[] = ['water', 'fire', 'earth', 'air'];
/** What glows inside each jar. */
const JAR_COLOR: readonly number[] = [0x2fa7c9, 0xff8a1e, 0xd9a441, 0xbfefe0];
/** The hot centre of that glow. */
const JAR_CORE: readonly number[] = [0xc4f4ff, 0xffe9a8, 0xffe6a8, 0xffffff];
/** The same contents with the light gone out (a trap that is still arming, a jar gone flat). */
const JAR_DULL: readonly number[] = [0x4d6f7a, 0x7d5338, 0x7f6c48, 0x8f9c97];
/** Ring colours for a trap: the jar's colour pushed far enough to read on sand and on grass. */
const JAR_SIGNAL: readonly number[] = [0x1fb4e0, 0xff7a1a, 0xe0a030, 0xe6fff4];
/** One clink per jar, rising Tide → Gale, so a Swap can be told by ear. */
const JAR_PITCH: readonly number[] = [0.84, 1, 1.19, 1.41];
/** What the first-person rig's jar is tinted with: deeper than the jar colour, because the rig adds it as glow on pale glass. */
const JAR_ACCENT: readonly number[] = [0x0a6fa8, 0xd8400a, 0x8a5a08, 0x6fbfa6];

const PURPLE = 0x8e5bd9;
const TEAL = 0x3ec1a1;
const CREAM = 0xe8d8b0;
const CORK = 0xb98556;
const BRASS = 0xc9a24a;
const GLASS = 0xe9fff7;
const MINT = 0x8ff0b0;
const CLAY = 0xb5714a;
const LEAD = 0x4d5361;

const DOWN: Readonly<Vec3> = Object.freeze({ x: 0, y: -1, z: 0 });
const FORWARD: Readonly<Vec3> = Object.freeze({ x: 0, y: 0, z: -1 });
const tA = v3(), tB = v3(), tC = v3(), tD = v3(), tE = v3();
const _q = new THREE.Quaternion();

// ---------------------------------------------------------------------------
// The jar: geometry (once), materials (once per Vfx), pooled models
// ---------------------------------------------------------------------------

const p2 = (x: number, y: number): THREE.Vector2 => new THREE.Vector2(x, y);
/** A squat apothecary jar standing on +Y: radius 1 at the belly, base at y = −1, lip at y = 1.1. */
const JAR_GEO = ensureMask(new THREE.LatheGeometry(
  [p2(0.001, -1), p2(0.74, -1), p2(0.93, -0.84), p2(1, -0.45), p2(1, 0.32), p2(0.88, 0.62), p2(0.6, 0.8), p2(0.57, 0.98), p2(0.68, 1.03), p2(0.68, 1.1), p2(0.5, 1.1)], 16));
/** What is inside: fills the belly to just under the shoulder. */
const FILL_GEO = ensureMask(new THREE.LatheGeometry(
  [p2(0.001, -0.9), p2(0.68, -0.9), p2(0.86, -0.74), p2(0.9, -0.4), p2(0.9, 0.22), p2(0.6, 0.34), p2(0.001, 0.36)], 14));
const CORK_GEO = ensureMask(new THREE.LatheGeometry([p2(0.001, 0.86), p2(0.5, 0.86), p2(0.6, 1.42), p2(0.001, 1.46)], 10));
/** The Tonic: a slim bottle, same convention. */
const BOTTLE_GEO = ensureMask(new THREE.LatheGeometry(
  [p2(0.001, -1), p2(0.5, -1), p2(0.56, -0.8), p2(0.56, 0.1), p2(0.3, 0.45), p2(0.22, 0.95), p2(0.3, 1), p2(0.001, 1)], 10));

const GLASS_P: EffectParams = { color: GLASS, intensity: 1.1, alpha: 0.9, opaque: 0.4, rim: 1.9, gloss: 0.5, tile: [1, 1], scroll: [0, 0], erode: -0.4, softness: 0.05, side: 'front' };
const CORK_P: EffectParams = { color: CORK, intensity: 1, lit: 1, flat: true, solid: true, tile: [2, 2], scroll: [0, 0], erode: -1, softness: 0.02, heat: 0, heatBias: 0.6 };
const FILL_P: readonly EffectParams[] = [
  { ...MAT.water, intensity: 1.25, scroll: [0.25, -0.5] },
  { element: 'fire', intensity: 1.3, opaque: 0.7, tile: [2, 2], scroll: [0.2, -1.1], softness: 0.4, erode: -0.25, heat: 1.2, heatBias: -0.22 },
  { color: JAR_COLOR[STONE], intensity: 1.35, opaque: 1, lit: 0.45, flat: true, tile: [5, 4], scroll: [0, 0], softness: 0.12, erode: -0.12, heat: 1.4, heatBias: 0.2 },
  { element: 'air', intensity: 1.15, opaque: 0.55, alpha: 0.95, tile: [2, 2], scroll: [1.7, -0.5], twist: 1.6, softness: 0.3, erode: 0.2, heat: 2, heatBias: 0.15 },
];
const dullP = (jar: number): EffectParams => ({ color: JAR_DULL[jar], intensity: 0.8, opaque: 1, lit: 0.9, tile: [3, 3], scroll: [0, 0], softness: 0.1, erode: -0.2, heat: 0.8, heatBias: 0.35 });
const TONIC_P: EffectParams = { color: 0x58d68a, intensity: 1.5, alpha: 0.95, opaque: 0.7, gloss: 0.8, tile: [1, 1], scroll: [0, -0.4], erode: -0.4, softness: 0.1, heat: 1, heatBias: 0.5 };
/** Thin band on the ground (a trap's ring). */
const BAND_P: EffectParams = { color: PURPLE, intensity: 1, alpha: 0.5, opaque: 0.9, tile: [24, 1], scroll: [0.05, 0], erode: -0.4, softness: 0.3, side: 'double', heat: 0, heatBias: 0.7 };

const LOADED_ALPHA = 0.8;
/** Umbrella cloth: matt, lit by the day like her coat, cut through where it has tattered. */
const CLOTH_P: EffectParams = { color: 0x9160dc, intensity: 1, lit: 0.8, flat: true, solid: true, side: 'double', tile: [1.7, 1.7], scroll: [0, 0], erode: -1, softness: 0.02, heat: 0, heatBias: 0.6 };
const PATCH_P: EffectParams = { ...CLOTH_P, color: 0x3fc4a4 };
const RIB_P: EffectParams = { ...CLOTH_P, color: BRASS, gloss: 0.4 };
interface Mats {
  glass: THREE.ShaderMaterial;
  cork: THREE.ShaderMaterial;
  fill: THREE.ShaderMaterial[];
  dull: THREE.ShaderMaterial[];
  /** First-person copies: drawn with the arms, never into their depth. */
  fpGlass: THREE.ShaderMaterial;
  fpFill: THREE.ShaderMaterial[];
  fpHalo: THREE.ShaderMaterial[];
  /** The rim of colour kept behind the left hand between moves (one per jar; only `LoadedGlow` uses them). */
  fpLoaded: THREE.ShaderMaterial[];
  fpTonic: THREE.ShaderMaterial;
  /** The umbrella's patches and its ribs, ferrule and shaft (its cloth is its own: it tatters). */
  patch: THREE.ShaderMaterial;
  brass: THREE.ShaderMaterial;
}
const matCache = new WeakMap<Vfx, Mats>();
function mats(vfx: Vfx): Mats {
  let m = matCache.get(vfx);
  if (!m) {
    const fp = (p: EffectParams): THREE.ShaderMaterial => {
      const mat = vfx.effectMaterial(p);
      mat.depthWrite = false;
      return mat;
    };
    m = {
      glass: vfx.effectMaterial(GLASS_P),
      cork: vfx.effectMaterial(CORK_P),
      fill: FILL_P.map((p) => vfx.effectMaterial(p)),
      dull: [0, 1, 2, 3].map((j) => vfx.effectMaterial(dullP(j))),
      fpGlass: fp(GLASS_P),
      fpFill: FILL_P.map((p) => fp(p)),
      // the far side of a soft ball: it only ever shows round the outline of the hand and the jar in it
      fpHalo: JAR_COLOR.map((c) => fp({ color: c, intensity: 1.25, alpha: 0.6, fresnel: 1.5, tile: [1, 1], scroll: [0, 0], softness: 0.5, erode: -0.3, side: 'back' })),
      fpLoaded: JAR_COLOR.map((c) => fp({ color: c, intensity: 1.15, alpha: LOADED_ALPHA, opaque: 0.75, fresnel: 1.1, tile: [1, 1], scroll: [0, 0], softness: 0.5, erode: -0.3, side: 'back' })),
      fpTonic: fp(TONIC_P),
      patch: vfx.effectMaterial(PATCH_P),
      brass: vfx.effectMaterial(RIB_P),
    };
    matCache.set(vfx, m);
  }
  return m;
}

/** One jar in the world: glass, cork, contents. Pooled; geometry and materials are shared. */
class JarModel {
  readonly group = new THREE.Group();
  readonly glass = new THREE.Mesh(JAR_GEO);
  readonly fill = new THREE.Mesh(FILL_GEO);
  readonly cork = new THREE.Mesh(CORK_GEO);
  constructor() {
    this.fill.renderOrder = RENDER_ORDER.vfxMesh;
    this.glass.renderOrder = RENDER_ORDER.vfxMesh + 1;
    this.group.add(this.fill, this.cork, this.glass);
  }
  light(vfx: Vfx, jar: number, lit: boolean): void {
    const m = mats(vfx);
    this.fill.material = lit ? m.fill[jar] : m.dull[jar];
  }
}
const jarPool: JarModel[] = [];
function takeJar(fx: FxCtx, jar: number, lit = true): JarModel {
  const j = jarPool.pop() ?? new JarModel();
  const m = mats(fx.vfx);
  j.glass.material = m.glass;
  j.cork.material = m.cork;
  j.light(fx.vfx, jar, lit);
  j.group.quaternion.identity();
  j.group.scale.setScalar(1);
  j.fill.scale.setScalar(1);
  j.cork.visible = true;
  j.group.visible = true;
  fx.scene.add(j.group);
  return j;
}
function dropJar(j: JarModel): void {
  j.group.removeFromParent();
  if (jarPool.length < 16) jarPool.push(j);
}

/** A jar that pops into being for a moment (a Swap seen from outside, the rack hoisted): pooled mesh effects. */
function popJar(fx: FxCtx, pos: Vec3, jar: number, size: number, life: number, vel?: Vec3): void {
  const vfx = fx.vfx;
  vfx.meshEffect({ geometry: FILL_GEO, material: FILL_P[jar], position: pos, scale: [0, size, size, size, size * 0.9, 0], life, velocity: vel });
  vfx.meshEffect({ geometry: JAR_GEO, material: GLASS_P, position: pos, scale: [0, size, size, size, size * 0.9, 0], life, velocity: vel });
  if (fx.quality !== 'low') vfx.meshEffect({ geometry: CORK_GEO, material: CORK_P, position: pos, scale: [0, size, size, size, size * 0.9, 0], life, velocity: vel });
}

// ---------------------------------------------------------------------------
// Which jar is loaded
// ---------------------------------------------------------------------------

/** Remote clients only learn the loaded jar from the Swap cue: remembered here per match and fighter. */
const loaded = new WeakMap<ISim, Map<number, number>>();
function jarOf(fx: FxCtx, f: Fighter): number {
  const own = f.vars.jar;
  if (typeof own === 'number' && own >= 0 && own <= 3) return Math.floor(own);
  return loaded.get(fx.sim)?.get(f.id) ?? TIDE;
}
function remember(fx: FxCtx, id: number, jar: number): void {
  let per = loaded.get(fx.sim);
  if (!per) { per = new Map(); loaded.set(fx.sim, per); }
  per.set(id, jar);
}
const jarIndex = (n: number): number => (n >= 0 && n <= 3 ? Math.floor(n) : TIDE);

/**
 * Tint the jar in the first-person left hand. The rig offers `setAccent`, but the skin context has no way to
 * reach it, so this looks for the rig behind the context and does nothing when it is not there.
 */
function tintHeldJar(fx: FxCtx, f: Fighter, jar = jarOf(fx, f)): void {
  if (fx.viewId !== f.id) return;
  showLoaded(fx, f, jar);
  try {
    const rig = (fx as unknown as { body?: { fp?: { setAccent?: (color: number) => void } | null } }).body?.fp;
    if (rig && typeof rig.setAccent === 'function') rig.setAccent(JAR_ACCENT[jar]);
  } catch { /* no rig: nothing to tint */ }
}

/**
 * First person, all the time: a rim of the loaded jar's colour behind the left hand, so the jar in it can be told
 * at a glance (the rig's own tint is pale). The skins have no per-fighter view to hang this on, so it is put in the
 * hand the first time she does anything and looks after itself from then on: each frame, as it is drawn, it checks
 * that the view is still hers and that she is alive, and draws nothing otherwise.
 */
interface LoadedGlow { group: THREE.Group; mesh: THREE.Mesh; id: number }
const loadedGlow = new WeakMap<FxCtx, LoadedGlow>();
function showLoaded(fx: FxCtx, f: Fighter, jar: number): void {
  try {
    const m = mats(fx.vfx);
    let l = loadedGlow.get(fx);
    if (!l) {
      const mesh = new THREE.Mesh(fx.vfx.geo.sphereLow, m.fpLoaded[jar]);
      mesh.scale.setScalar(0.1);
      mesh.position.set(0, 0.035, -0.1);
      mesh.renderOrder = RENDER_ORDER.firstPerson + 1;
      mesh.frustumCulled = false;
      const group = new THREE.Group();
      group.add(mesh);
      const made: LoadedGlow = l = { group, mesh, id: f.id };
      mesh.onBeforeRender = (): void => {
        const who = fx.sim.fighters.get(made.id);
        const on = who !== undefined && who.alive && fx.viewId === made.id && who.def.id === 'tamsin';
        const u = (mesh.material as THREE.ShaderMaterial).uniforms.uShape;
        if (u) (u.value as THREE.Vector4).z = on ? LOADED_ALPHA : 0;
      };
      loadedGlow.set(fx, l);
    }
    l.id = f.id;
    l.mesh.material = m.fpLoaded[jar];
    if (!l.group.parent) fx.fpHold(f.id, -1, l.group);
  } catch { /* no first-person rig */ }
}

// ---------------------------------------------------------------------------
// Particles of her own (compiled once per identity)
// ---------------------------------------------------------------------------

const HALF_PI = Math.PI / 2;
/** Fizz from a shaken jar: tint it with the jar's colour. */
const FIZZ: ParticleDef = {
  shape: 'soft', count: 10, rate: 20, dir: UP, spread: 0.6, speed: [0.3, 1.2], life: [0.3, 0.65], jitter: 0.05,
  size: [0.022, 0.05], sizeEnd: 0.4, drag: 1.6, gravity: -0.3, turbulence: 0.06, turbulenceFreq: 3,
  color: 0xffffff, intensity: 2.1, intensityEnd: 1.1, fadeIn: 0.05, fadeOut: 0.5, variance: 0.3,
};
const GLASS_SHARDS: ParticleDef = {
  shape: 'shard', count: 14, dir: UP, spread: 1.5, speed: [2.5, 7.5], life: [0.5, 1.1], size: [0.04, 0.11],
  gravity: 1, bounce: 0.3, spin: [7, 18], color: 0xf4fffb, colorEnd: 0xb9e6d8, intensity: 1.7, intensityEnd: 0.9,
  alpha: 0.95, opaque: 0.55, fadeIn: 0.01, fadeOut: 0.2, variance: 0.3,
};
const FOAM: ParticleDef = {
  shape: 'smoke', count: 20, dir: UP, spread: 0.32, speed: [5, 11], life: [0.35, 0.75], jitter: 0.06,
  size: [0.16, 0.32], sizeEnd: 2.3, sizeCurve: 0.5, drag: 3.2, gravity: 0.25, spin: [0.5, 2],
  color: 0xffffff, colorEnd: 0xe6f3ee, alpha: 0.85, opaque: 1, lit: 0.8, fadeIn: 0.03, fadeOut: 0.5,
};
/** Mint bubbles rising in a ring round whoever drinks the Tonic. */
const TONIC_FIZZ: ParticleDef = {
  shape: 'ring', count: 10, rate: 16, dir: UP, spread: HALF_PI + 0.12, spreadInner: HALF_PI - 0.12, offset: [0.42, 0.66],
  speed: [0, 0.12], life: [1.0, 1.7], size: [0.04, 0.09], sizeEnd: 1.3, drag: 1.2, gravity: -0.5, turbulence: 0.1, turbulenceFreq: 2,
  rotation: 0, color: 0x7dffb0, colorEnd: 0x38d878, intensity: 1.35, intensityEnd: 1, alpha: 0.95, opaque: 0.6, fadeIn: 0.1, fadeOut: 0.3,
};
/** The same for whoever is drinking, seen from behind their own eyes: a thin ring of bubbles at arm's length, chest high, rising past the edges of the view. */
const TONIC_FIZZ_FP: ParticleDef = {
  ...TONIC_FIZZ, spread: 0.56, spreadInner: 0.44, offset: [1.2, 1.4], speed: [0, 0.08], life: [0.8, 1.3], size: [0.022, 0.05], gravity: -0.4, alpha: 0.7,
};
const TONIC_MOTE: ParticleDef = {
  shape: 'soft', count: 6, spread: Math.PI, speed: [0.1, 0.5], life: [0.3, 0.55], jitter: 0.06, size: [0.03, 0.06], sizeEnd: 0.3,
  color: 0xeafff0, colorEnd: MINT, intensity: 3, intensityEnd: 1.4, fadeIn: 0.05, fadeOut: 0.5,
};
const SCRAP: ParticleDef = {
  shape: 'leaf', count: 16, dir: UP, spread: 1.3, speed: [2, 6], life: [0.9, 1.7], jitter: 0.3, size: [0.09, 0.2],
  drag: 2.2, gravity: 0.45, turbulence: 0.5, turbulenceFreq: 1.2, wind: 0.5, spin: [3, 8],
  color: PURPLE, colorEnd: 0x5b3a96, opaque: 1, lit: 1, fadeIn: 0.02, fadeOut: 0.25, variance: 0.35,
};
const COINS: ParticleDef = {
  shape: 'star', count: 12, spread: Math.PI, speed: [1.5, 4.5], life: [0.45, 0.8], size: [0.18, 0.34], sizeEnd: 0.4, drag: 3,
  rotation: [0, 0.6], color: 0xffffff, intensity: 1.6, intensityEnd: 1.2, alpha: 1, opaque: 0.7, fadeIn: 0.05, fadeOut: 0.5, variance: 0.3,
};
const PELLET_DUST: ParticleOverrides = { life: [0.25, 0.5], sizeEnd: 1.8, speed: [0.3, 1.4], fadeIn: 0.04 };

/** What a jar sheds in flight. */
interface Shed { preset: ParticlePreset | ParticleDef; rate: number; ov: ParticleOverrides }
const SHED: readonly Shed[] = [
  { preset: 'droplets', rate: 28, ov: { scale: 0.55, speed: [0.3, 1.6], life: [0.25, 0.5] } },
  { preset: 'embers', rate: 34, ov: { scale: 0.8, speed: [0.2, 1.2], life: [0.35, 0.8] } },
  { preset: 'sandSpray', rate: 30, ov: { scale: 0.7, speed: [0.3, 1.8], spread: Math.PI, life: [0.25, 0.5], tint: 0xf0c070 } },
  { preset: 'airWisp', rate: 24, ov: { scale: 0.7, speed: [0.6, 2.4], spread: Math.PI, life: [0.2, 0.4] } },
];
interface TrailStyle { intensity: number; opaque: number; alpha: number }
const TRAIL: readonly TrailStyle[] = [
  { intensity: 1.0, opaque: 0.75, alpha: 0.75 },
  { intensity: 2.2, opaque: 0, alpha: 0.9 },
  { intensity: 1.0, opaque: 0.9, alpha: 0.7 },
  { intensity: 1.3, opaque: 0.25, alpha: 0.7 },
];

// ---------------------------------------------------------------------------
// Ground helpers
// ---------------------------------------------------------------------------

const sFluid: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
/** Height of whatever a jar would sit or splash on at (x, z): the ground, or water standing over it. */
function surfaceY(fx: FxCtx, x: number, z: number): number {
  const g = fx.ground(x, z);
  let level = g;
  try {
    const fl = fx.sim.world.fluidAt(x, z, sFluid);
    if (fl && fl.level > g) level = fl.level;
  } catch { /* no world query: the ground will do */ }
  return level;
}
/**
 * Where a burst of blast radius `radius` at `pos` meets the ground: the ground point under it into `out`, and the
 * radius of the circle the blast covers there (0 when it burst too high to reach). A blast is a sphere, so a jar
 * that breaks on someone's shoulder marks a smaller circle than one that breaks at their feet.
 */
function groundUnder(fx: FxCtx, pos: Vec3, radius: number, out: Vec3): number {
  const y = surfaceY(fx, pos.x, pos.z);
  const h = Math.max(0, pos.y - y);
  setV(out, pos.x, y + 0.05, pos.z);
  return h < radius * 0.95 ? Math.sqrt(radius * radius - h * h) : 0;
}
/** True when a burst is close enough to the ground to stand on it (otherwise it hangs where it broke). */
const grounded = (pos: Vec3, g: Vec3): boolean => pos.y - g.y < 0.75;

/** Glass breaking: shards, a glint, the cork tumbling off, a tinkle. */
function glassBreak(fx: FxCtx, pos: Vec3, size: number, jar: number): void {
  const vfx = fx.vfx;
  const k = fitToEye(pos, size, 0.3, 0.15);
  puff(vfx, GLASS_SHARDS, pos, k, undefined, fx.quality === 'low' ? 0.6 : 1);
  puff(vfx, 'glints', pos, 0.5 * k, GLASS, 0.6);
  chunks(vfx, pos, 1, CORK, 0.08 * size, 7, UP, 0.8);
  sfx(fx.audio, 'ice.impact.light', pos, 0.5, 0.78 + 0.07 * jar + 0.06 * rand01(Math.round(pos.x * 31 + pos.z * 17), 5));
}

// ---------------------------------------------------------------------------
// The four kinds of weather. `radius` is the blast radius: every ground ring ends exactly there.
// ---------------------------------------------------------------------------

function burstTide(fx: FxCtx, pos: Vec3, radius: number): void {
  const vfx = fx.vfx, low = fx.quality === 'low';
  const g = tA;
  const reach = groundUnder(fx, pos, radius, g);
  const low_ = grounded(pos, g);
  const c = low_ ? g : pos;
  const k = fitToEye(pos, 1, 0.22, 0.12);
  if (low_) {
    // the slap: a crown of water thrown up and out
    vfx.meshEffect({
      geometry: vfx.geo.cone, material: { ...MAT.waterSheet, tile: [8, 1.2], scroll: [0, 1.1] }, position: g, direction: UP,
      scale: [radius * 0.28 * k, radius * 0.62 * k, 'outCubic'], shape: { x: 1, y: 1, z: 0.85 }, erode: [-0.25, 1], life: 0.6,
    });
  } else {
    // broken in the air (on someone): a flat sheet slapped outward
    vfx.meshEffect({
      geometry: vfx.geo.ring, material: { ...MAT.waterSheet, tile: [10, 1], scroll: [0, 1.2] }, position: c, direction: UP,
      scale: [radius * 0.2 * k, radius * 0.6 * k, 'outCubic'], erode: [-0.2, 1], life: 0.45,
    });
  }
  vfx.meshEffect({
    geometry: vfx.geo.blob, material: { ...MAT.water, alpha: 0.9 }, position: c,
    scale: [radius * 0.12 * k, radius * (low_ ? 0.3 : 0.36) * k, 'outCubic'], shape: { x: 1, y: 0.75, z: 1 }, erode: [-0.3, 1], life: 0.4,
  });
  if (reach > 0.6) {
    // the low wave: a roll of water with a foam front, out to the edge of the blast
    vfx.meshEffect({
      geometry: vfx.geo.ring, material: { element: 'water', intensity: 1.0, opaque: 0.85, tile: [12, 1], scroll: [0, 1.4], softness: 0.1, heatMix: [0.5, 0.2, 0.5], heatBias: 0.32, gloss: 0.4 },
      position: g, direction: UP, scale: [reach * 0.25, reach, 'outCubic'], erode: [-0.2, 0.95], life: 0.75,
    });
    ring(vfx, g, reach, 0xf2fbff, 0.6, 1.05, 1, undefined, 0.35);
    stamp(vfx, 'wet', g, reach * 0.9, 10);
    puff(vfx, 'ripple', g, reach / 2.4);
  }
  puff(vfx, 'splash', c, (radius / 2.4) * k, undefined, low ? 0.7 : 1.3);
  puff(vfx, 'droplets', setV(tB, c.x, c.y + 0.4, c.z), 1.3 * k, undefined, 1);
  if (!low) puff(vfx, 'mist', setV(tB, c.x, c.y + 0.5, c.z), (radius / 3) * k, undefined, 0.7);
  sfx(fx.audio, 'splash.big', pos, 0.85, 1.05);
  sfx(fx.audio, 'water.explode', pos, 0.45, 1.25, 0.03);
  fx.feel.shake(0.22 + radius * 0.04, pos);
}

function burstEmber(fx: FxCtx, pos: Vec3, radius: number): void {
  const vfx = fx.vfx, low = fx.quality === 'low';
  const g = tA;
  const reach = groundUnder(fx, pos, radius, g);
  const k = fitToEye(pos, 1, 0.22, 0.12);
  const c = grounded(pos, g) ? setV(tB, g.x, g.y + 0.45, g.z) : setV(tB, pos.x, pos.y, pos.z);
  // the whoomp: a white-yellow heart, a ball of flame that tears itself apart, tongues standing up out of it
  flashAt(vfx, c, radius * 0.45, 0xfff3c4, 0.1, true);
  vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: MAT.fireCore, position: c, scale: [radius * 0.1 * k, radius * 0.3 * k, 'outCubic'], erode: [-0.2, 1], life: 0.22 });
  vfx.meshEffect({
    geometry: vfx.geo.blob, material: MAT.fireball, position: c, scale: [radius * 0.2 * k, radius * 0.5 * k, 'outCubic'],
    shape: { x: 1, y: 0.8, z: 1 }, erode: [-0.2, 1], life: 0.5, spin: 1.5,
  });
  // (tongues stand on the ground; a jar that broke high overhead has only its ball of flame)
  const tongues = reach < 0.6 ? 0 : low ? 3 : 6;
  const seed = Math.round(pos.x * 13 + pos.z * 29);
  for (let i = 0; i < tongues; i++) {
    const a = (i / tongues) * Math.PI * 2 + rand01(seed, i) * 0.8;
    const d = reach * (0.18 + 0.3 * rand01(seed, i + 20));
    const h = (0.26 + 0.2 * rand01(seed, i + 40)) * Math.min(1.4, radius / 2.6) * k;
    vfx.meshEffect({
      geometry: vfx.geo.teardrop, material: { ...MAT.flame, scroll: [0.1, -2.6], tile: [3, 1], twist: 0.3 },
      position: setV(tC, g.x + Math.cos(a) * d, g.y + h * 0.9, g.z + Math.sin(a) * d), direction: DOWN,
      scale: [h * 0.3, h, h * 1.1, h * 0.8], shape: { x: 0.55, y: 0.55, z: 1 }, erode: [0, 0.1, 0.5, 1], life: 0.55 + 0.3 * rand01(seed, i + 60),
      delay: 0.03 * i, spin: 2,
    });
  }
  puff(vfx, 'fireBurst', c, (radius / 3.2) * k, undefined, low ? 0.5 : 0.8);
  puff(vfx, 'embers', c, 1.5, undefined, low ? 1 : 2);
  puff(vfx, 'sparks', c, 1.1 * k, undefined, 0.8);
  if (!low) puff(vfx, 'smokeDark', setV(tC, c.x, c.y + 0.7, c.z), 0.8 * k, undefined, 0.35);
  if (reach > 0.6) {
    ring(vfx, g, reach, JAR_COLOR[EMBER], 0.38, 2.2, 0, undefined, 0.6);
    stamp(vfx, 'scorch', g, reach * 0.8, 10);
  }
  vfx.light({ pos: setV(tC, c.x, c.y + 0.8, c.z), color: JAR_COLOR[EMBER], intensity: 240, distance: radius * 3.2, life: 0.5, decay: 1.5, flicker: 0.3 });
  sfx(fx.audio, 'fire.explode', pos, 0.8, 1.08);
  sfx(fx.audio, 'fire.impact.heavy', pos, 0.45, 0.8);
  fx.feel.shake(0.28 + radius * 0.04, pos);
}

const GRIT_P: EffectParams = { color: 0xa98a56, intensity: 1, lit: 1, flat: true, solid: true, tile: [2, 2], scroll: [0, 0], erode: -1, softness: 0.02, heat: 0, heatBias: 0.55 };
const GRIT_DARK_P: EffectParams = { ...GRIT_P, color: 0x86693c, heatBias: 0.45 };
/** A cage of grit: shards that jut out of the ground in a circle, hold for as long as the feet are pinned, and sink. */
function gritCage(fx: FxCtx, centre: Vec3, ringRadius: number, count: number, height: number, life: number, seed: number): void {
  const vfx = fx.vfx;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rand01(seed, i) * 0.5;
    const cx = Math.cos(a), cz = Math.sin(a);
    const h = height * (0.7 + 0.6 * rand01(seed, i + 9));
    // leaning in over what they hold
    vfx.meshEffect({
      geometry: vfx.geo.hexPrism, material: i % 2 ? GRIT_P : GRIT_DARK_P,
      position: setV(tC, centre.x + cx * ringRadius, centre.y - 0.05, centre.z + cz * ringRadius),
      direction: setV(tD, -cx * 0.32, 1, -cz * 0.32), roll: rand01(seed, i + 30) * 6.28,
      scale: [0, h, h, h, h, h * 0.9, 0], shape: { x: 0.13 + 0.08 * rand01(seed, i + 70), y: 0.15, z: 1 }, life: life * (0.9 + 0.2 * rand01(seed, i + 50)), delay: 0.02 * i,
    });
  }
}

function burstStone(fx: FxCtx, pos: Vec3, radius: number): void {
  const vfx = fx.vfx, low = fx.quality === 'low';
  const g = tA;
  const reach = groundUnder(fx, pos, radius, g);
  const k = fitToEye(pos, 1, 0.22, 0.12);
  const seed = Math.round(pos.x * 17 + pos.z * 23);
  const c = grounded(pos, g) ? setV(tB, g.x, g.y + 0.2, g.z) : setV(tB, pos.x, pos.y, pos.z);
  // the crack: chunks and grit thrown hard, a ring of dust, and a ragged cage standing under where it burst
  chunks(vfx, c, low ? 5 : 9, 0xa5825a, 0.2, 8, UP, 1.3);
  puff(vfx, 'sandSpray', c, 1.5 * k, 0xf0c070, low ? 0.8 : 1.6);
  puff(vfx, 'pebbles', c, 1.1 * k, undefined, 1);
  puff(vfx, 'dust', setV(tC, c.x, c.y + 0.2, c.z), (radius / 3) * k, JAR_COLOR[STONE], 0.9);
  if (reach > 0.6) {
    puff(vfx, 'dustRing', g, reach / 2.8, 0xe4c58a, low ? 0.6 : 1);
    ring(vfx, g, reach, 0xe4c890, 0.42, 1.0, 1, undefined, 0.5);
    stamp(vfx, 'crack', g, reach * 0.8, 10);
    stamp(vfx, 'dustMark', g, reach, 6, 0xd9b877, 0.7);
    gritCage(fx, g, reach * 0.4, low ? 5 : 8, 0.95 * Math.min(1.3, radius / 2.6), 1.1, seed);
  }
  sfx(fx.audio, 'earth.explode', pos, 0.7, 1.2);
  sfx(fx.audio, 'earth.impact.heavy', pos, 0.5, 1.1);
  fx.feel.shake(0.34 + radius * 0.04, pos);
}

function burstGale(fx: FxCtx, pos: Vec3, radius: number): void {
  const vfx = fx.vfx, low = fx.quality === 'low';
  const g0 = tE;
  const reach = groundUnder(fx, pos, radius, g0);
  // the funnel stands on the ground when the blast reaches it, and hangs where the jar broke when it does not
  const g = reach > 0.6 ? setV(tA, g0.x, g0.y, g0.z) : setV(tA, pos.x, pos.y - 0.4, pos.z);
  const k = fitToEye(pos, 1, 0.22, 0.12);
  // the pop, then a funnel that goes up: spiral bands, a pale shell, streaks and dust carried with it
  flashAt(vfx, setV(tB, g.x, g.y + 0.4, g.z), radius * 0.25, 0xffffff, 0.07, false);
  vfx.meshEffect({
    geometry: vfx.geo.vortex, material: { ...MAT.airLine, alpha: 0.95, intensity: 1.8 }, position: g, direction: UP, spin: 13,
    scale: [radius * 0.22 * k, radius * 0.6 * k, 'outCubic'], shape: { x: 1, y: 1, z: 2.3 }, erode: [-0.1, 0.1, 0.5, 1], life: 0.9,
  });
  vfx.meshEffect({
    geometry: vfx.geo.vortex, material: { ...MAT.airLine, alpha: 0.8 }, position: g, direction: UP, spin: -17, roll: 1.3,
    scale: [radius * 0.12 * k, radius * 0.32 * k, 'outCubic'], shape: { x: 1, y: 1, z: 4.6 }, erode: [-0.1, 0.2, 0.6, 1], life: 0.8, delay: 0.05,
  });
  if (!low) {
    vfx.meshEffect({
      geometry: vfx.geo.cone, material: { ...MAT.airShell, alpha: 0.4 }, position: g, direction: UP,
      scale: [radius * 0.25 * k, radius * 0.7 * k, 'outCubic'], shape: { x: 1, y: 1, z: 1.7 }, alpha: [1, 0.8, 0], life: 0.6,
    });
    puff(vfx, 'leaves', g, 1, undefined, 0.5, UP, setV(tC, 0, 7, 0));
  }
  puff(vfx, 'airWisp', g, 1.7 * k, undefined, low ? 1.2 : 2.4, UP);
  puff(vfx, 'airBurst', setV(tB, g.x, g.y + 0.3, g.z), (radius / 3.2) * k, undefined, 0.7);
  puff(vfx, 'dust', g, 0.8 * k, surfaceDust(null), 0.6, UP, setV(tC, 0, 5, 0));
  if (reach > 0.6) {
    ring(vfx, g, reach, 0xe2fbf1, 0.4, 1.3, 0.35, undefined, 0.8);
    stamp(vfx, 'dustMark', g, reach * 0.7, 4, 0xeef4ec, 0.5);
  }
  sfx(fx.audio, 'air.explode', pos, 0.75, 1.25);
  sfx(fx.audio, 'air.impact.heavy', pos, 0.5, 1.4);
  fx.feel.shake(0.18 + radius * 0.03, pos);
}

skinCue('tamsin.burstTide', (fx, cue) => burstTide(fx, cue.pos, cue.scale > 0 ? cue.scale : 2.6));
skinCue('tamsin.burstEmber', (fx, cue) => burstEmber(fx, cue.pos, cue.scale > 0 ? cue.scale : 2.6));
skinCue('tamsin.burstStone', (fx, cue) => burstStone(fx, cue.pos, cue.scale > 0 ? cue.scale : 2.6));
skinCue('tamsin.burstGale', (fx, cue) => burstGale(fx, cue.pos, cue.scale > 0 ? cue.scale : 2.6));

// ---------------------------------------------------------------------------
// Projectiles
// ---------------------------------------------------------------------------

const CLAY_P: EffectParams = { color: CLAY, intensity: 1, lit: 1, flat: true, solid: true, tile: [2, 2], scroll: [0, 0], erode: -1, softness: 0.02, heat: 0, heatBias: 0.6 };
const LEAD_P: EffectParams = { color: LEAD, intensity: 1, lit: 1, gloss: 0.5, solid: true, tile: [2, 2], scroll: [0, 0], erode: -1, softness: 0.02, heat: 0, heatBias: 0.55 };

/** Sling pellet: a clay ball on a thin line of dust. The third of a chain is lead: bigger, darker, lower. */
skinProjectile('tamsin.slingPellet', (fx, p) => {
  const vfx = fx.vfx;
  const lead = p.charge > 0.5;
  const r = Math.max(0.1, p.radius) * (lead ? 0.62 : 0.5);
  const dir = unit(p.vel, v3(), FORWARD);
  const ball = vfx.meshEffect({
    geometry: lead ? vfx.geo.sphereLow : vfx.geo.rocks[Math.abs(p.id) % vfx.geo.rocks.length], material: lead ? LEAD_P : CLAY_P,
    position: p.pos, direction: dir, scale: 1, spin: lead ? 0 : 22, life: Infinity, intro: 0.04,
  });
  ball.setScale(r);
  const trail = vfx.ribbon({
    width: r * (lead ? 1.9 : 1.5), life: lead ? 0.16 : 0.12, color: lead ? 0x7c8494 : 0xe6d3b0, coreColor: lead ? 0xb9c0cc : 0xfff6e2,
    intensity: 1.05, opaque: 0.8, alpha: lead ? 0.75 : 0.6, softness: 0.3,
  });
  let started = false;
  return {
    update(_dt: number, q: Projectile): void {
      ball.setPosition(q.pos);
      // the line starts once it is clear of the sling
      if (started || fx.time - q.born > 0.03) { started = true; trail.push(q.pos); }
    },
    end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null, surface: Surface | null): void {
      ball.stop(0.04);
      trail.end();
      if (reason === 'cancel') return;
      const k = fitToEye(pos, lead ? 1 : 0.7, 0.4, 0.15);
      if (reason === 'expire') { puff(vfx, 'dust', pos, 0.25 * k, 0xd9c4a0, 0.5, undefined); return; }
      const n = normal ?? setV(tA, -dir.x, -dir.y, -dir.z);
      // a small dry puff and the pellet in pieces (the lead shot stays whole and drops)
      puff(vfx, 'dust', pos, 0.42 * k, reason === 'world' ? surfaceDust(surface) : 0xd9b99a, 0.8, n);
      vfx.burst('dust', pos, PELLET_DUST);
      if (lead) {
        chunks(vfx, pos, 1, LEAD, r, 3, n, 0.6);
        puff(vfx, 'pebbles', pos, 0.6 * k, 0x8a8f9a, 0.4, n);
      } else {
        chunks(vfx, pos, fx.quality === 'low' ? 2 : 3, CLAY, r * 0.8, 5, n, 1);
      }
      if (reason === 'world') {
        if (n.y > 0.4) stamp(vfx, 'dustMark', pos, lead ? 0.55 : 0.38, 5, surfaceDust(surface), 0.8);
        // "tick" for clay, "thock" for lead
        sfx(fx.audio, lead ? 'land.hard' : 'foot.rock', pos, lead ? 0.7 : 0.55, lead ? 0.9 : 1.55);
        if (lead) sfx(fx.audio, 'earth.impact.light', pos, 0.4, 0.72);
      }
    },
  };
});

/** A jar in the air: tumbling end over end, shedding its weather, glowing on the ground it passes. */
class JarFlight implements EntityView<Projectile> {
  private readonly jar: JarModel;
  private readonly trail: RibbonHandle;
  private readonly em: ParticleEmitter;
  private readonly light: LightHandle;
  private readonly loop: LoopHandle;
  private readonly axis = new THREE.Vector3(1, 0, 0);
  private readonly size: number;
  private readonly rate: number;
  private readonly glow: number;
  private angle: number;
  private readonly spin: number;
  private done = false;

  constructor(private readonly fx: FxCtx, p: Projectile, private readonly kind: number, private readonly big: boolean) {
    const vfx = fx.vfx;
    // the glass stays inside what can hit: collision radius 0.3 (0.4 for a rack jar)
    this.size = Math.max(0.12, p.radius) * 0.76;
    const charge = big ? 1 : Math.min(1, Math.max(0, p.charge));
    this.jar = takeJar(fx, kind);
    this.jar.group.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.jar.group.scale.setScalar(this.size * 0.4);
    // top over bottom, forward
    const l = Math.hypot(p.vel.x, p.vel.z);
    if (l > 1e-4) this.axis.set(p.vel.z / l, 0, -p.vel.x / l);
    this.angle = rand01(p.id, 1) * 6.28;
    this.spin = (big ? 6.5 : 9) * (0.9 + 0.2 * rand01(p.id, 2));
    const st = TRAIL[kind];
    this.trail = vfx.ribbon({
      width: this.size * (big ? 1.2 : 1), life: big ? 0.42 : 0.3, color: JAR_COLOR[kind], coreColor: JAR_COLOR[kind], core: 0.5,
      intensity: st.intensity * (0.8 + 0.4 * charge), opaque: st.opaque, alpha: st.alpha, softness: 0.3,
    });
    const shed = SHED[kind];
    this.em = vfx.emitter(shed.preset, shed.ov);
    this.rate = shed.rate * (big ? 1.4 : 0.7 + 0.6 * charge) * (fx.quality === 'low' ? 0.6 : 1);
    this.em.rate = 0;
    this.em.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.glow = (kind === EMBER ? 16 : 9) * (big ? 1.8 : 0.7 + 0.8 * charge);
    this.light = vfx.light({ pos: p.pos, color: JAR_COLOR[kind], intensity: 0.01, distance: big ? 7 : 5, life: Infinity, decay: 0, flicker: kind === EMBER ? 0.25 : 0.05 });
    this.loop = sfxLoop(fx.audio, `${JAR_EL[kind]}.travel`, p.pos, big ? 0.34 : 0.24, big ? 0.85 : 1.1);
  }

  update(dt: number, p: Projectile): void {
    if (this.done) return;
    const pos = p.pos;
    const age = this.fx.time - p.born;
    // it leaves the hand small and is full size a few metres out (a jar at arm's length would fill the thrower's view)
    const grow = Math.min(1, Math.max(0, age / (this.big ? 0.22 : 0.14)));
    const g = this.jar.group;
    g.position.set(pos.x, pos.y, pos.z);
    g.scale.setScalar(this.size * (0.4 + 0.6 * grow * grow));
    this.angle += dt * this.spin;
    g.quaternion.setFromAxisAngle(this.axis, this.angle);
    if (grow >= 1) this.trail.push(pos);
    this.em.position.set(pos.x, pos.y, pos.z);
    this.em.velocity.set(p.vel.x * 0.2, p.vel.y * 0.2, p.vel.z * 0.2);
    this.em.rate = this.rate * grow;
    this.light.setPosition(pos);
    this.light.setIntensity(this.glow * grow);
    this.loop.setPos(pos);
  }

  end(reason: RemoveReason, pos: Vec3): void {
    if (this.done) return;
    this.done = true;
    const fx = this.fx, vfx = fx.vfx;
    dropJar(this.jar);
    this.trail.end();
    this.em.stop();
    this.light.stop(0.12);
    this.loop.stop(0.06);
    switch (reason) {
      case 'hit': case 'world': case 'expire':
        // the weather itself comes with the burst cue: here only the jar goes to pieces
        glassBreak(fx, pos, this.big ? 1.5 : 1, this.kind);
        if (this.big) sfx(fx.audio, 'ice.construct.break', pos, 0.3, 1.2);
        break;
      case 'destroyed': case 'reaction':
        // broken in the air with nothing set off: glass and a spill of what was in it
        glassBreak(fx, pos, 1, this.kind);
        puff(vfx, FIZZ, pos, 2.2, JAR_COLOR[this.kind], 1.5);
        break;
      case 'turned':
        flashAt(vfx, pos, 0.6, 0xffffff, 0.1, false);
        ring(vfx, pos, fitToEye(pos, 1.2, 0.8, 0.2), JAR_CORE[this.kind], 0.25, 2.5);
        break;
      default:
        // put out (cancelled, silenced): the glow dies and the jar is simply gone
        puff(vfx, 'airPuff', pos, 0.45, JAR_DULL[this.kind], 0.7);
        break;
    }
  }
}

const JAR_ARCH: readonly string[] = ['tamsin.jarTide', 'tamsin.jarEmber', 'tamsin.jarStone', 'tamsin.jarGale'];
const RACK_ARCH: readonly string[] = ['tamsin.rackTide', 'tamsin.rackEmber', 'tamsin.rackStone', 'tamsin.rackGale'];
const TRAP_ARCH: readonly string[] = ['tamsin.trapTide', 'tamsin.trapEmber', 'tamsin.trapStone', 'tamsin.trapGale'];
for (let jar = 0; jar < 4; jar++) {
  const j = jar;
  skinProjectile(JAR_ARCH[j], (fx, p) => new JarFlight(fx, p, j, false));
  skinProjectile(RACK_ARCH[j], (fx, p) => new JarFlight(fx, p, j, true));
}

// ---------------------------------------------------------------------------
// Doorstep: a jar on the ground and a ring at its trigger radius
// ---------------------------------------------------------------------------

const RING_SEGMENTS = 56;
/** A band of the given radii lying on the ground round (0, 0), following the terrain (or flat on water). */
function groundBand(fx: FxCtx, cx: number, cy: number, cz: number, inner: number, outer: number, flat: boolean, lift: number): THREE.BufferGeometry {
  const n = RING_SEGMENTS;
  const pos = new Float32Array((n + 1) * 2 * 3), nrm = new Float32Array((n + 1) * 2 * 3), uv = new Float32Array((n + 1) * 2 * 2);
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    for (let k = 0; k < 2; k++) {
      const r = k === 0 ? inner : outer;
      const x = c * r, z = s * r;
      const o = (i * 2 + k) * 3;
      pos[o] = x;
      pos[o + 1] = (flat ? 0 : fx.ground(cx + x, cz + z) - cy) + lift;
      pos[o + 2] = z;
      nrm[o + 1] = 1;
      uv[(i * 2 + k) * 2] = i / n;
      uv[(i * 2 + k) * 2 + 1] = k;
    }
    if (i < n) { const b = i * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  return ensureMask(g);
}

const TRAP_SIZE = 0.26;
const ARM_TIME = 1;

class TrapView implements EntityView<Zone> {
  private readonly jar: JarModel;
  private readonly root = new THREE.Group();
  private readonly outlineGeo: THREE.BufferGeometry;
  private readonly bandGeo: THREE.BufferGeometry;
  private readonly outlineMat: THREE.ShaderMaterial;
  private readonly bandMat: THREE.ShaderMaterial;
  private readonly outlineP: EffectParams = { ...BAND_P };
  private readonly bandP: EffectParams;
  private readonly band: THREE.Mesh;
  private readonly at: Vec3 = v3();
  private light: LightHandle | null = null;
  private armed = false;
  private t = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, z: Zone, private readonly kind: number) {
    const vfx = fx.vfx;
    const x = z.pos.x, y = z.pos.y, zz = z.pos.z;
    const flat = y > fx.ground(x, zz) + 0.2; // floating on water
    const r = z.radius;
    setV(this.at, x, y + TRAP_SIZE, zz);
    this.jar = takeJar(fx, kind, false);
    this.jar.group.position.set(x, y + TRAP_SIZE, zz);
    this.jar.group.scale.setScalar(TRAP_SIZE);
    this.jar.group.rotation.y = rand01(z.id, 4) * 6.28;
    // her mark: a purple band at the trigger radius, with the jar's colour running inside it once it is live
    this.outlineGeo = groundBand(fx, x, y, zz, r - 0.2, r, flat, 0.05);
    this.bandGeo = groundBand(fx, x, y, zz, r - 0.16, r - 0.05, flat, 0.07);
    this.outlineP.alpha = 0.3;
    this.outlineMat = vfx.effectMaterial(this.outlineP);
    this.bandP = { ...BAND_P, color: JAR_SIGNAL[kind], intensity: 1.5, alpha: 0, opaque: kind === GALE || kind === STONE ? 0.8 : 0.6, scroll: [0.12, 0] };
    this.bandMat = vfx.effectMaterial(this.bandP);
    const outline = new THREE.Mesh(this.outlineGeo, this.outlineMat);
    this.band = new THREE.Mesh(this.bandGeo, this.bandMat);
    outline.renderOrder = RENDER_ORDER.decals + 1;
    this.band.renderOrder = RENDER_ORDER.decals + 2;
    this.band.visible = false;
    this.root.position.set(x, y, zz);
    this.root.add(outline, this.band);
    fx.scene.add(this.root);
    // a view made for a trap that is already live (joined late, came back into range) starts armed
    if (fx.time - z.born >= ARM_TIME) this.arm(false);
  }

  private arm(show: boolean): void {
    if (this.armed) return;
    this.armed = true;
    const fx = this.fx, vfx = fx.vfx;
    this.jar.light(vfx, this.kind, true);
    this.band.visible = true;
    this.light = vfx.light({ pos: setV(tA, this.at.x, this.at.y + 0.3, this.at.z), color: JAR_COLOR[this.kind], intensity: 6, distance: 4, life: Infinity, decay: 0 });
    if (!show) return;
    flashAt(vfx, this.at, 0.5, JAR_CORE[this.kind], 0.12, false);
    puff(vfx, FIZZ, this.at, 1.6, JAR_COLOR[this.kind], 1);
  }

  update(dt: number, z: Zone): void {
    if (this.done) return;
    this.t += dt;
    const age = this.fx.time - z.born;
    if (!this.armed) {
      if (age >= ARM_TIME) { this.arm(true); return; }
      // arming: the outline draws itself in
      this.outlineP.alpha = 0.22 + 0.28 * Math.min(1, Math.max(0, age / ARM_TIME));
      applyEffectParams(this.outlineMat, this.outlineP);
      return;
    }
    // live: a slow pulse in the jar's colour, at the ring and in the glass
    const pulse = 0.5 + 0.5 * Math.sin(this.t * 3.6);
    const left = z.until - this.fx.time;
    const fade = left < 3 ? Math.max(0.25, left / 3) : 1; // going flat
    this.outlineP.alpha = 0.55 * fade;
    applyEffectParams(this.outlineMat, this.outlineP);
    this.bandP.alpha = (0.5 + 0.4 * pulse) * fade;
    this.bandP.intensity = 1.3 + 0.7 * pulse;
    applyEffectParams(this.bandMat, this.bandP);
    this.jar.fill.scale.setScalar(0.94 + 0.06 * pulse);
    this.light?.setIntensity((4 + 7 * pulse) * fade);
  }

  end(reason: RemoveReason, pos: Vec3): void {
    if (this.done) return;
    this.done = true;
    const fx = this.fx, vfx = fx.vfx;
    dropJar(this.jar);
    this.root.removeFromParent();
    this.outlineGeo.dispose();
    this.bandGeo.dispose();
    this.outlineMat.dispose();
    this.bandMat.dispose();
    this.light?.stop(0.2);
    const at = this.at;
    if (reason === 'hit' || reason === 'destroyed' || reason === 'reaction') {
      // sprung: the glass goes; the cork and the weather come with their cues
      glassBreak(fx, at, 1, this.kind);
    } else if (reason === 'expire') {
      // gone flat: a last few bubbles and a dull clink
      puff(vfx, FIZZ, at, 1.2, JAR_DULL[this.kind], 0.8);
      puff(vfx, 'airPuff', at, 0.35, JAR_DULL[this.kind], 0.6);
      sfx(fx.audio, 'ice.impact.light', at, 0.2, 0.6);
    } else {
      // taken up (a third trap replaced it)
      puff(vfx, 'airPuff', at, 0.4, 0xd8cfe8, 0.7);
      puff(vfx, 'glints', at, 0.4, PURPLE, 0.5);
    }
    void pos;
  }
}
for (let jar = 0; jar < 4; jar++) {
  const j = jar;
  skinZone(TRAP_ARCH[j], (fx, z) => new TrapView(fx, z, j));
}

skinCue('tamsin.doorstep', (fx, cue) => {
  // set down: glass on the ground and a little dust from under it
  const vfx = fx.vfx;
  puff(vfx, 'dust', cue.pos, 0.3, surfaceDust(null), 0.6);
  sfx(fx.audio, 'foot.wood', cue.pos, 0.6, 0.9);
  sfx(fx.audio, 'ice.impact.light', cue.pos, 0.22, 0.7, 0.03);
});

skinCue('tamsin.doorstepArm', (fx, cue) => {
  // the click of a trap going live, and one pulse out to the trigger radius
  const vfx = fx.vfx;
  const at = setV(tA, cue.pos.x, cue.pos.y + 0.08, cue.pos.z);
  const z = trapAt(fx, cue.pos);
  const color = z >= 0 ? JAR_SIGNAL[z] : CREAM;
  vfx.meshEffect({
    geometry: vfx.geo.ringThin, material: { color, intensity: 1.6, alpha: 0.8, opaque: 0.5, tile: [12, 1], scroll: [0, 0], softness: 0.3, erode: -0.2 },
    position: at, direction: UP, scale: [0.3, Math.max(0.5, cue.scale), 'outCubic'], alpha: [1, 0.8, 0], life: 0.4,
  });
  sfx(fx.audio, 'foot.bronze', cue.pos, 0.55, 1.7);
  sfx(fx.audio, 'ice.impact.light', cue.pos, 0.25, 1.35, 0.02);
});
/** Which jar the trap standing at `pos` holds, or −1. */
function trapAt(fx: FxCtx, pos: Vec3): number {
  let found = -1;
  try {
    const here = fx.sim.zonesAt(pos);
    for (let i = 0; i < here.length; i++) {
      const k = TRAP_ARCH.indexOf(here[i].arch);
      if (k >= 0 && Math.hypot(here[i].pos.x - pos.x, here[i].pos.z - pos.z) < 0.6) { found = k; break; }
    }
  } catch { /* not found */ }
  return found;
}

skinCue('tamsin.doorstepSpring', (fx, cue) => {
  // the cork goes first: a sharp tick, a white spit of fizz, the cork straight up
  const vfx = fx.vfx;
  const at = setV(tA, cue.pos.x, cue.pos.y - 0.1, cue.pos.z);
  chunks(vfx, at, 1, CORK, 0.07, 11, UP, 0.25);
  puff(vfx, FOAM, at, fitToEye(at, 0.45, 0.3, 0.1), undefined, 0.35, UP);
  puff(vfx, 'flashStar', at, fitToEye(at, 0.5, 0.3, 0.1), 0xffffff);
  sfx(fx.audio, 'foot.rock', cue.pos, 0.8, 2.1);
  sfx(fx.audio, 'amb.lavapop', cue.pos, 0.6, 1.8);
});

// ---------------------------------------------------------------------------
// First person: what goes with the jar in the left hand
// ---------------------------------------------------------------------------

/** A halo of the jar's colour behind the left hand, swelling as the jar is shaken, and beads of fizz rising off it. */
class FpFizz {
  readonly group = new THREE.Group();
  private readonly halo: THREE.Mesh;
  private readonly beads: THREE.Mesh[] = [];
  private t = 0;
  constructor(vfx: Vfx, jar: number, seed: number) {
    const m = mats(vfx);
    this.halo = new THREE.Mesh(vfx.geo.sphereLow, m.fpHalo[jar]);
    this.halo.position.set(0, 0.03, -0.09);
    this.halo.renderOrder = RENDER_ORDER.firstPerson + 1;
    this.halo.frustumCulled = false;
    this.group.add(this.halo);
    for (let i = 0; i < 5; i++) {
      const b = new THREE.Mesh(vfx.geo.sphereLow, m.fpFill[jar === STONE ? STONE : jar]);
      b.renderOrder = RENDER_ORDER.firstPerson + 2;
      b.frustumCulled = false;
      b.userData.phase = rand01(seed, i) + i * 0.2;
      b.userData.x = (rand01(seed, i + 7) - 0.5) * 0.07;
      this.beads.push(b);
      this.group.add(b);
    }
  }
  update(dt: number, charge: number): void {
    this.t += dt;
    const shake = 1 + 0.1 * Math.sin(this.t * (26 + charge * 20));
    this.halo.scale.setScalar((0.085 + 0.075 * charge) * shake);
    for (let i = 0; i < this.beads.length; i++) {
      const b = this.beads[i];
      // each bead climbs from the cork and thins out; more of them are in the air the harder the jar is shaken
      const k = (this.t * (1.1 + 1.3 * charge) + (b.userData.phase as number)) % 1;
      const on = i < 2 + Math.round(charge * 3);
      b.visible = on;
      if (!on) continue;
      b.position.set((b.userData.x as number) + Math.sin(this.t * 7 + i) * 0.006, 0.075 + k * (0.09 + 0.07 * charge), -0.03);
      b.scale.setScalar((0.006 + 0.005 * charge) * (1 - k * 0.7));
    }
  }
}

// ---------------------------------------------------------------------------
// Sling (strike)
// ---------------------------------------------------------------------------

/** The sling's one turn before it lets go: a thin cream streak round the right hand. */
class SlingWhirl implements ActionView {
  private readonly streak: RibbonHandle;
  private readonly at: Vec3 = v3();
  private readonly fwd: Vec3 = v3();
  private a = -1.2;
  private done = false;
  constructor(private readonly fx: FxCtx, private readonly f: Fighter, private readonly radius: number, lead: boolean) {
    this.streak = fx.vfx.ribbon({
      width: lead ? 0.05 : 0.036, life: 0.1, color: CREAM, coreColor: 0xffffff, intensity: 1.05, opaque: 0.7, alpha: 0.7, softness: 0.3,
      minStep: 0.02, taper: 'both',
    });
  }
  update(dt: number): void {
    if (this.done) return;
    const fx = this.fx;
    // one full turn in the time of the wind-up, in the plane she is aiming along
    this.a += dt * 42;
    fx.hand(this.f.id, 1, this.at);
    const aim = fx.sim.aimDir(this.f, this.fwd);
    const l = Math.hypot(aim.x, aim.z) || 1;
    const r = this.radius, c = Math.cos(this.a) * r, s = Math.sin(this.a) * r;
    this.streak.push(setV(tA, this.at.x + (aim.x / l) * c, this.at.y + r * 0.6 + s, this.at.z + (aim.z / l) * c));
  }
  end(): void {
    if (this.done) return;
    this.done = true;
    this.streak.end();
  }
}

skinAction('tamsin.sling', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  const lead = ev.step === 2;
  if (ev.phase === 'windup') {
    tintHeldJar(fx, f);
    // "whup": the staff comes round
    sfx(fx.audio, 'air.cast.light', mine ? null : fx.hand(f.id, 1, tA), mine ? 0.3 : 0.4, lead ? 1.0 : 1.3 + 0.08 * ev.step);
    return new SlingWhirl(fx, f, mine ? 0.11 : 0.3, lead);
  }
  if (ev.phase === 'release') {
    const at = fx.hand(f.id, 1, tA);
    const aim = fx.sim.aimDir(f, tB);
    // "tick": the pouch snaps open (a breath of chalk off the leather)
    if (!mine) puff(fx.vfx, 'dust', at, 0.16, 0xe6d8bc, 0.5, aim, setV(tC, aim.x * 3, aim.y * 3, aim.z * 3));
    sfx(fx.audio, 'foot.rock', mine ? null : at, lead ? 0.6 : 0.45, lead ? 1.15 : 1.9);
    if (lead) sfx(fx.audio, 'land.soft', mine ? null : at, 0.5, 0.8);
    if (mine) fx.feel.kick(lead ? 0.8 : 0.4, (rand01(ev.step, f.id) - 0.5) * 0.4);
  }
  return undefined;
});

skinHit('tamsin.sling', (fx, res) => {
  // clay on a body: a knock of ochre dust, nothing more
  if (res.flags & (HitFlag.Dodged | HitFlag.Immune | HitFlag.Turned)) return;
  puff(fx.vfx, 'dust', res.point, fitToEye(res.point, 0.3, 0.3, 0.1), 0xd9b99a, 0.6);
});

// ---------------------------------------------------------------------------
// Shaken Jar (heavy)
// ---------------------------------------------------------------------------

/** The jar in her hand while it is shaken (and, quieter, while a trap is being set down). */
class JarInHand implements ActionView {
  private readonly jarModel: JarModel | null;
  private readonly held: FpFizz | null = null;
  private readonly em: ParticleEmitter;
  private readonly light: LightHandle | null;
  private readonly loop: LoopHandle | null;
  private readonly at: Vec3 = v3();
  private readonly mine: boolean;
  private readonly size: number;
  private t = 0;
  private rattle = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, private readonly f: Fighter, private readonly kind: number, private readonly side: -1 | 1, private readonly shaken: boolean) {
    const vfx = fx.vfx;
    const mine = this.mine = fx.viewId === f.id;
    this.size = 0.105 * (f.def.scale ?? 1);
    this.where();
    if (mine) {
      // the rig already holds the jar: tint it, and put the fizz and the glow round it
      tintHeldJar(fx, f, kind);
      const h = new FpFizz(vfx, kind, f.id * 7 + 3);
      if (fx.fpHold(f.id, -1, h.group)) this.held = h;
      this.jarModel = null;
    } else {
      this.jarModel = takeJar(fx, kind);
      this.jarModel.group.scale.setScalar(this.size);
      this.jarModel.group.position.set(this.at.x, this.at.y, this.at.z);
    }
    this.em = vfx.emitter(FIZZ, { tint: JAR_COLOR[kind], scale: mine ? 0.55 : 1.1 });
    this.em.rate = 0;
    this.em.position.set(this.at.x, this.at.y, this.at.z);
    this.light = mine || !shaken ? null : vfx.light({ pos: this.at, color: JAR_COLOR[kind], intensity: 4, distance: 4.5, life: Infinity, decay: 0, flicker: 0.15 });
    this.loop = shaken ? sfxLoop(fx.audio, `${JAR_EL[kind]}.charge`, mine ? null : this.at, 0.3, 0.9) : null;
    this.update(0, 0);
  }

  private where(): Vec3 {
    const at = this.fx.hand(this.f.id, this.mine ? -1 : this.side, this.at);
    if (!this.mine) at.y += this.size * 0.4; // held in the fingers, not through the palm
    return at;
  }

  update(dt: number, charge: number): void {
    if (this.done) return;
    this.t += dt;
    const fx = this.fx;
    const c = this.shaken ? Math.min(1, Math.max(0, charge)) : 0;
    const at = this.where();
    const wob = this.shaken ? Math.sin(this.t * (30 + c * 22)) * (0.012 + 0.02 * c) : 0;
    if (this.jarModel) {
      const g = this.jarModel.group;
      g.position.set(at.x, at.y + wob, at.z);
      g.rotation.set(wob * 9, this.t * 2, wob * 6);
      // it glows brighter the harder it is shaken
      this.jarModel.fill.scale.setScalar(1 + 0.06 * c + wob * 1.5);
    }
    this.held?.update(dt, this.shaken ? c : 0.15);
    this.em.position.set(at.x, at.y + this.size * 1.2, at.z);
    this.em.rate = this.shaken ? (this.mine ? 6 + 22 * c : 10 + 46 * c) : 6;
    if (this.light) { this.light.setPosition(at); this.light.setIntensity(3 + 12 * c); }
    if (this.loop) {
      if (!this.mine) this.loop.setPos(at);
      this.loop.setPitch(0.9 + 0.7 * c);
      this.loop.setVolume(0.22 + 0.3 * c);
    }
    if (this.shaken) {
      // glass rattling, quicker as it builds
      this.rattle -= dt;
      if (this.rattle <= 0) {
        this.rattle = 0.24 - 0.12 * c;
        sfx(fx.audio, 'ice.impact.light', this.mine ? null : at, 0.07 + 0.08 * c, 1.5 + 0.5 * c);
      }
    }
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    if (this.jarModel) dropJar(this.jarModel);
    if (this.held) this.fx.fpRelease(this.held.group);
    this.em.stop();
    this.light?.stop(0.12);
    this.loop?.stop(0.08);
  }
}

skinAction('tamsin.shakenJar', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  const jar = jarOf(fx, f);
  // the avatar lobs with the right hand; in first person the jar is in the left
  if (ev.phase === 'windup') return new JarInHand(fx, f, jar, 1, true);
  const at = fx.hand(f.id, mine ? -1 : 1, tA);
  if (ev.phase === 'release') {
    const aim = fx.sim.aimDir(f, tB);
    // let go: a spit of fizz left hanging where the hand was, the whoosh of the lob
    if (!mine) {
      puff(fx.vfx, FIZZ, at, 1.3, JAR_COLOR[jar], 0.8 + 0.6 * ev.charge, aim, setV(tC, aim.x * 4, aim.y * 4 + 1, aim.z * 4));
    } else {
      puff(fx.vfx, FIZZ, setV(tD, at.x + aim.x * 0.3, at.y + aim.y * 0.3, at.z + aim.z * 0.3), 0.8, JAR_COLOR[jar], 0.7, aim, setV(tC, aim.x * 5, aim.y * 5, aim.z * 5));
    }
    sfx(fx.audio, 'air.cast.heavy', mine ? null : at, 0.5 + 0.2 * ev.charge, 1.15 - 0.15 * ev.charge);
    sfx(fx.audio, 'ice.impact.light', mine ? null : at, 0.18, 1.1);
    if (mine) {
      fx.feel.kick(1.1 + 0.9 * ev.charge, -0.3);
      fx.feel.punchFov(1.5 + 1.5 * ev.charge);
    }
    return undefined;
  }
  if (ev.phase === 'cancel' && ev.charge > 0.1 && !mine) puff(fx.vfx, FIZZ, at, 1.4, JAR_COLOR[jar], 1);
  return undefined;
});

/** Stone pins the feet: a small cage of grit round whoever it caught, for as long as the root holds. */
function jarHit(fx: FxCtx, res: HitResult): void {
  if (res.element !== 'earth' || (res.flags & (HitFlag.Blocked | HitFlag.Dodged | HitFlag.Immune | HitFlag.Turned | HitFlag.Killed)) !== 0) return;
  const feet = fx.feet(res.victim, tE);
  if (fx.viewId === res.victim) {
    // round the viewer's own feet: low, out of the way of the view
    gritCage(fx, feet, 0.75, fx.quality === 'low' ? 4 : 6, 0.5, 1, res.victim * 31 + 5);
  } else {
    gritCage(fx, feet, 0.55, fx.quality === 'low' ? 4 : 6, 0.8, 1, res.victim * 31 + 5);
  }
  puff(fx.vfx, 'sandSpray', feet, 0.7, 0xf0c070, 0.6);
}
skinHit('tamsin.shakenJar', jarHit);
skinHit('tamsin.doorstep', jarHit);
skinHit('tamsin.wholeRack', jarHit);

// ---------------------------------------------------------------------------
// Swap (signature)
// ---------------------------------------------------------------------------

skinCue('tamsin.swap', (fx, cue) => {
  const vfx = fx.vfx;
  const jar = jarIndex(cue.scale);
  remember(fx, cue.owner, jar);
  const f = fx.sim.fighters.get(cue.owner);
  if (!f) return;
  const mine = fx.viewId === f.id;
  if (mine) {
    // the jar in the left hand changes colour (and the rim of colour behind it)
    tintHeldJar(fx, f, jar);
  } else {
    const hip = fx.hand(f.id, -1, tA);
    // seen from outside: the new jar stands lit at her left side for a moment, in its colour
    const up = setV(tB, hip.x, hip.y + 0.22, hip.z);
    popJar(fx, up, jar, 0.17, 0.6, f.body.vel);
    puff(vfx, FIZZ, up, 1.5, JAR_COLOR[jar], 1);
    vfx.meshEffect({
      geometry: vfx.geo.ringThin, material: { color: JAR_SIGNAL[jar], intensity: 1.3, alpha: 0.8, opaque: 0.6, tile: [8, 1], scroll: [0, 0], softness: 0.3, erode: -0.2 },
      position: up, direction: fx.sim.aimDir(f, tC), scale: [0.15, 0.42, 'outCubic'], alpha: [1, 0.8, 0], life: 0.3, velocity: f.body.vel,
    });
    vfx.light({ pos: up, color: JAR_COLOR[jar], intensity: 9, distance: 4, life: 0.35, decay: 1.5 });
  }
  // the rack ratchets round and the glass clinks: one note per jar
  sfx(fx.audio, 'foot.bronze', mine ? null : cue.pos, 0.4, 1.3);
  sfx(fx.audio, 'ice.impact.light', mine ? null : cue.pos, 0.45, JAR_PITCH[jar], 0.04);
});
skinAction('tamsin.swap', (fx, ev) => {
  // the cue carries the look (it also reaches clients that never see the action)
  if (ev.phase === 'windup') tintHeldJar(fx, ev.f);
  return undefined;
});

// ---------------------------------------------------------------------------
// Doorstep (tech1)
// ---------------------------------------------------------------------------

skinAction('tamsin.doorstep', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  // the loaded jar is in her left hand on the way down (the trap's own view takes over once it stands)
  if (ev.phase === 'windup') return new JarInHand(fx, f, jarOf(fx, f), -1, false);
  if (ev.phase === 'release' && mine) fx.feel.kick(-0.5, 0);
  return undefined;
});

// ---------------------------------------------------------------------------
// Tonic (tech2)
// ---------------------------------------------------------------------------

/** The little green bottle in the right hand while she thumbs the cork off. */
class TonicInHand implements ActionView {
  private readonly bottle: THREE.Mesh | null = null;
  private readonly fly: MeshEffectHandle | null = null;
  private readonly at: Vec3 = v3();
  private done = false;
  constructor(private readonly fx: FxCtx, private readonly f: Fighter) {
    const vfx = fx.vfx;
    if (fx.viewId === f.id) {
      const b = new THREE.Mesh(BOTTLE_GEO, mats(vfx).fpTonic);
      b.scale.setScalar(0.045);
      b.position.set(0, 0.075, -0.02);
      b.renderOrder = RENDER_ORDER.firstPerson + 1;
      b.frustumCulled = false;
      const g = new THREE.Group();
      g.add(b);
      if (fx.fpHold(f.id, 1, g)) this.bottle = b;
    } else {
      fx.hand(f.id, 1, this.at);
      this.fly = vfx.meshEffect({ geometry: BOTTLE_GEO, material: TONIC_P, position: this.at, scale: [0, 0.075, 'outBack'], life: Infinity, intro: 0.1 });
    }
  }
  update(): void {
    if (this.done || !this.fly) return;
    const at = this.fx.hand(this.f.id, 1, this.at);
    at.y += 0.07;
    this.fly.setPosition(at);
  }
  end(): void {
    if (this.done) return;
    this.done = true;
    if (this.bottle?.parent) this.fx.fpRelease(this.bottle.parent);
    this.fly?.stop(0.1);
  }
}

skinAction('tamsin.tonic', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  if (ev.phase === 'windup') {
    tintHeldJar(fx, f);
    // the cork comes off with a thumb
    sfx(fx.audio, 'amb.lavapop', mine ? null : fx.hand(f.id, 1, tA), 0.4, 2.2, 0.12);
    return new TonicInHand(fx, f);
  }
  return undefined;
});

skinCue('tamsin.tonic', (fx, cue) => {
  // four seconds of mint fizz rising round whoever is healed
  const vfx = fx.vfx;
  const who = fx.sim.fighters.get(cue.target >= 0 ? cue.target : cue.owner);
  const mine = who !== undefined && fx.viewId === who.id;
  const thrown = cue.target >= 0 && cue.target !== cue.owner;
  // a thrown bottle takes half a second to arrive
  const wait = thrown ? 0.5 : 0;
  const em = vfx.emitter(mine ? TONIC_FIZZ_FP : TONIC_FIZZ, { delay: wait });
  // round the viewer's own head it is kept thin: a ring of bubbles at arm's length, never across the view
  em.rate = (mine ? 12 : 30) * (fx.quality === 'low' ? 0.7 : 1);
  em.remaining = Math.max(0.5, cue.dur);
  if (who) {
    em.follow = who.body.pos;
    em.position.set(who.body.pos.x, who.body.pos.y, who.body.pos.z);
  } else {
    em.position.set(cue.pos.x, cue.pos.y - 0.9, cue.pos.z);
  }
  if (!mine) {
    puff(vfx, 'healMotes', cue.pos, 0.8, 0xbfffd0, 0.8);
    vfx.light({ pos: cue.pos, color: MINT, intensity: 26, distance: 5, life: 0.8, decay: 1 });
  }
  if (!thrown) {
    // drunk: the glug and the fizz
    sfx(fx.audio, 'water.cast.light', mine ? null : cue.pos, 0.4, 1.5);
    sfx(fx.audio, 'status.soak', mine ? null : cue.pos, 0.3, 1.6, 0.1);
  }
});

const hopOv: ParticleOverrides = {};
skinCue('tamsin.tonicThrow', (fx, cue) => {
  // the bottle spins across to the ally in the cue's time, a line of mint beads behind it
  const vfx = fx.vfx;
  const dur = Math.max(0.1, cue.dur), dist = Math.max(0.1, cue.scale);
  const speed = dist / dur;
  // a shallow lob that comes down on the ally's chest
  const vel = setV(tA, cue.dir.x * speed, cue.dir.y * speed + 0.5 * 9.81 * dur, cue.dir.z * speed);
  vfx.meshEffect({ geometry: BOTTLE_GEO, material: TONIC_P, position: cue.pos, direction: cue.dir, scale: 0.09, spin: 16, life: dur, velocity: vel, gravity: 1, glow: 1.3 });
  const n = fx.quality === 'low' ? 5 : 9;
  for (let i = 1; i <= n; i++) {
    const t = (i / (n + 1)) * dur;
    hopOv.delay = t;
    hopOv.countScale = 0.6;
    vfx.burst(TONIC_MOTE, setV(tB, cue.pos.x + vel.x * t, cue.pos.y + vel.y * t - 0.5 * 9.81 * t * t, cue.pos.z + vel.z * t), hopOv);
  }
  const mine = fx.viewId === cue.owner;
  sfx(fx.audio, 'air.cast.light', mine ? null : cue.pos, 0.4, 1.4);
  // caught: a clink and the fizz starting, where the ally stands
  const end = setV(tC, cue.pos.x + cue.dir.x * dist, cue.pos.y + cue.dir.y * dist, cue.pos.z + cue.dir.z * dist);
  sfx(fx.audio, 'ice.impact.light', fx.viewId === cue.target ? null : end, 0.3, 1.2, dur);
  sfx(fx.audio, 'water.cast.light', fx.viewId === cue.target ? null : end, 0.35, 1.5, dur);
  if (mine) fx.feel.kick(0.5, 0.3);
});

// ---------------------------------------------------------------------------
// Cork Pop (mobility)
// ---------------------------------------------------------------------------

skinCue('tamsin.corkPop', (fx, cue) => {
  const vfx = fx.vfx, low = fx.quality === 'low';
  const mine = fx.viewId === cue.owner;
  const feet = setV(tA, cue.pos.x, cue.pos.y + 0.08, cue.pos.z);
  // the jet goes the other way from her: down and back
  const back = unit(setV(tB, -cue.dir.x, -Math.abs(cue.dir.y) - 0.4, -cue.dir.z), tB, DOWN);
  const flatBack = setV(tC, -cue.dir.x, 0.25, -cue.dir.z);
  // champagne: a bang, a white jet of foam, froth across the ground, the cork away sideways
  puff(vfx, FOAM, feet, mine ? 0.7 : 1, undefined, low ? 0.6 : 1, back);
  puff(vfx, FOAM, feet, mine ? 0.6 : 0.9, undefined, low ? 0.5 : 0.9, flatBack);
  puff(vfx, 'bubbles', feet, 1.1, 0xffffff, 0.8);
  puff(vfx, GLASS_SHARDS, feet, 0.7, undefined, 0.5);
  chunks(vfx, feet, 1, CORK, 0.07, 10, setV(tD, cue.dir.z, 0.7, -cue.dir.x), 0.4);
  if (!mine) flashAt(vfx, feet, 0.7, 0xffffff, 0.07, false);
  const onGround = cue.pos.y - surfaceY(fx, cue.pos.x, cue.pos.z) < 0.8;
  if (onGround) {
    ring(vfx, feet, 1.7, 0xffffff, 0.35, 1.05, 1, undefined, 0.7);
    stamp(vfx, 'wet', feet, 1.2, 5, undefined, 0.7);
  }
  sfx(fx.audio, 'amb.lavapop', mine ? null : cue.pos, 0.9, 1.25);
  sfx(fx.audio, 'air.impact.heavy', mine ? null : cue.pos, 0.6, 1.5);
  sfx(fx.audio, 'steam.cast.light', mine ? null : cue.pos, 0.35, 1.3, 0.03);
  if (mine) {
    fx.feel.kick(cue.scale > 0 ? 1.6 : 2.4, 0);
    fx.feel.punchFov(3.5);
    fx.feel.shake(0.3);
  }
});

/** Foam streaming off her heels for the moment she is in the air. */
class FoamWake implements ActionView {
  private readonly em: ParticleEmitter;
  private readonly at: Vec3 = v3();
  private t = 0;
  private done = false;
  constructor(private readonly fx: FxCtx, private readonly id: number) {
    const mine = fx.viewId === id;
    this.em = fx.vfx.emitter(FOAM, { scale: mine ? 0.45 : 0.6, speed: [0.3, 1.5], spread: Math.PI, life: [0.3, 0.6], alpha: mine ? 0.5 : 0.8 });
    this.em.rate = mine ? 20 : 34;
    fx.feet(id, this.at);
    this.em.position.set(this.at.x, this.at.y, this.at.z);
  }
  update(dt: number): void {
    if (this.done) return;
    this.t += dt;
    const at = this.fx.feet(this.id, this.at);
    this.em.position.set(at.x, at.y + 0.1, at.z);
    this.em.rate *= Math.max(0, 1 - dt * 3);
  }
  end(): void {
    if (this.done) return;
    this.done = true;
    this.em.stop();
  }
}
skinAction('tamsin.corkPop', (fx, ev) => {
  if (ev.phase === 'windup') tintHeldJar(fx, ev.f);
  return ev.phase === 'release' ? new FoamWake(fx, ev.f.id) : undefined;
});

// ---------------------------------------------------------------------------
// Patent Umbrella (guard): only its breaking and mending reach the skins
// ---------------------------------------------------------------------------

skinCue('tamsin.umbrellaBreak', (fx, cue) => {
  // the canopy goes: purple and teal scraps, a brass rib or two, a snap
  const vfx = fx.vfx;
  const mine = fx.viewId === cue.owner;
  const f = fx.sim.fighters.get(cue.owner);
  // until it is mended it opens inside out
  guardState(fx).broke.set(cue.owner, fx.sim.time + Math.max(0, cue.scale));
  const aim = f ? fx.sim.aimDir(f, tB) : setV(tB, 0, 0, -1);
  const at = setV(tA, cue.pos.x + aim.x * 0.7, cue.pos.y + 0.2, cue.pos.z + aim.z * 0.7);
  const k = mine ? 0.5 : 1;
  puff(vfx, SCRAP, at, k, undefined, fx.quality === 'low' ? 0.6 : 1, aim);
  puff(vfx, SCRAP, at, k * 0.9, 0x6fe0c6, 0.35, aim);
  chunks(vfx, at, mine ? 1 : 3, BRASS, 0.07, 6, aim, 0.9, 0.2);
  if (!mine) puff(vfx, 'shockRing', at, 0.8, PURPLE);
  sfx(fx.audio, 'foot.wood', mine ? null : cue.pos, 0.8, 0.7);
  sfx(fx.audio, 'air.impact.light', mine ? null : cue.pos, 0.6, 0.8, 0.02);
});

skinCue('tamsin.umbrellaMend', (fx, cue) => {
  // whole again: the canopy snaps taut, a purple ring closing, brass glints
  const vfx = fx.vfx;
  const mine = fx.viewId === cue.owner;
  const st = guardState(fx);
  st.broke.delete(cue.owner);
  st.wear.delete(cue.owner);
  if (!mine) {
    vfx.meshEffect({
      geometry: vfx.geo.ringThin, material: { color: PURPLE, intensity: 1.6, alpha: 0.85, opaque: 0.5, tile: [10, 1], scroll: [0, 0], softness: 0.3, erode: -0.2 },
      position: cue.pos, direction: f2aim(fx, cue.owner, tB), scale: [0.9, 0.25, 'outCubic'], alpha: [0, 1, 0.9, 0], life: 0.4,
    });
    puff(vfx, 'glints', cue.pos, 0.6, BRASS, 0.8);
  }
  sfx(fx.audio, 'guard.up', mine ? null : cue.pos, 0.6, 1.25);
});
function f2aim(fx: FxCtx, id: number, out: Vec3): Vec3 {
  const f = fx.sim.fighters.get(id);
  return f ? fx.sim.aimDir(f, out) : setV(out, 0, 0, -1);
}

// ---------------------------------------------------------------------------
// Whole Rack (ultimate)
// ---------------------------------------------------------------------------

/** Left to right as they will land. */
const RACK_ORDER: readonly number[] = [TIDE, GALE, STONE, EMBER];

skinCue('tamsin.wholeRack', (fx, cue) => {
  // the tell: the rack comes up over her head with all four jars blazing
  const vfx = fx.vfx;
  const f = fx.sim.fighters.get(cue.owner);
  const mine = fx.viewId === cue.owner;
  const dur = Math.max(0.2, cue.dur);
  sfx(fx.audio, 'neutral.construct.rise', mine ? null : cue.pos, 0.7, 0.55 / dur);
  sfx(fx.audio, 'ice.impact.light', mine ? null : cue.pos, 0.3, 0.8);
  if (mine) return; // her own hands show it (see the action)
  const fl = Math.hypot(cue.dir.x, cue.dir.z) || 1;
  const rx = -cue.dir.z / fl, rz = cue.dir.x / fl;
  const h = f ? f.body.height : 1.75;
  for (let i = 0; i < 4; i++) {
    const jar = RACK_ORDER[i];
    const off = (i - 1.5) * 0.3;
    const at = setV(tA, cue.pos.x + rx * off, cue.pos.y + h * 0.6 + 0.06 * (1.5 - Math.abs(i - 1.5)), cue.pos.z + rz * off);
    popJar(fx, at, jar, 0.15, dur + 0.08, f ? f.body.vel : undefined);
    puff(vfx, FIZZ, at, 1.5, JAR_COLOR[jar], 1);
  }
  const top = setV(tA, cue.pos.x, cue.pos.y + h * 0.65, cue.pos.z);
  vfx.light({ pos: top, color: 0xffe2b0, intensity: 16, distance: 6, life: dur + 0.2, decay: 0.6, flicker: 0.2 });
  if (fx.quality !== 'low') puff(vfx, 'shockRing', top, 1.2, PURPLE);
});

/** First person: two small blazing jars over each fist while the rack is hoisted. */
class FpRack implements ActionView {
  private readonly groups: THREE.Group[] = [];
  private readonly fills: THREE.Mesh[] = [];
  private t = 0;
  private done = false;
  constructor(private readonly fx: FxCtx, f: Fighter) {
    const m = mats(fx.vfx);
    for (const side of [-1, 1] as const) {
      const g = new THREE.Group();
      for (let k = 0; k < 2; k++) {
        const jar = RACK_ORDER[side < 0 ? k : 2 + k];
        const fill = new THREE.Mesh(FILL_GEO, m.fpFill[jar]);
        const glass = new THREE.Mesh(JAR_GEO, m.fpGlass);
        const one = new THREE.Group();
        one.add(fill, glass);
        one.scale.setScalar(0.034);
        one.position.set((k - 0.5) * 0.085, 0.085, -0.03);
        fill.renderOrder = RENDER_ORDER.firstPerson + 1;
        glass.renderOrder = RENDER_ORDER.firstPerson + 2;
        fill.frustumCulled = glass.frustumCulled = false;
        this.fills.push(fill);
        g.add(one);
      }
      if (fx.fpHold(f.id, side, g)) this.groups.push(g);
    }
  }
  update(dt: number): void {
    if (this.done) return;
    this.t += dt;
    for (let i = 0; i < this.fills.length; i++) this.fills[i].scale.setScalar(1 + 0.08 * Math.sin(this.t * 24 + i * 1.7));
  }
  end(): void {
    if (this.done) return;
    this.done = true;
    for (let i = 0; i < this.groups.length; i++) this.fx.fpRelease(this.groups[i]);
  }
}

skinAction('tamsin.wholeRack', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  if (ev.phase === 'windup') {
    tintHeldJar(fx, f);
    return mine ? new FpRack(fx, f) : undefined;
  }
  if (ev.phase === 'release') {
    // the heave: everything she has, at once
    const at = fx.chest(f.id, tA);
    sfx(fx.audio, 'ult.cast', mine ? null : at, 0.9);
    sfx(fx.audio, 'air.cast.heavy', mine ? null : at, 0.8, 0.8);
    sfx(fx.audio, 'ice.impact.light', mine ? null : at, 0.35, 0.9, 0.05);
    if (!mine) {
      const aim = fx.sim.aimDir(f, tB);
      const top = setV(tC, at.x, at.y + f.body.height * 0.45, at.z);
      puff(fx.vfx, 'airBurst', top, 0.8, CREAM, 0.7, aim);
      for (let i = 0; i < 4; i++) puff(fx.vfx, FIZZ, top, 2.4, JAR_COLOR[i], 1, aim, setV(tD, aim.x * 5, 3, aim.z * 5));
    } else {
      fx.feel.kick(2.6, 0);
      fx.feel.punchFov(4);
      fx.feel.shake(0.25);
    }
  }
  return undefined;
});

// ---------------------------------------------------------------------------
// Two for One (passive)
// ---------------------------------------------------------------------------

skinCue('tamsin.twoForOne', (fx, cue) => {
  // the second one, in your face: a beat after the jar's own burst, a pop of purple and teal stars over their head and a till's "ding"
  const vfx = fx.vfx;
  const victim = fx.viewId === cue.target;
  const who = fx.sim.fighters.get(cue.target);
  // over the head of whoever it is on (clear of the burst that set it off); lower for the victim's own eyes
  const at = setV(tA, cue.pos.x, cue.pos.y + (victim ? 0.1 : (who ? who.body.height * 0.55 : 0.9)), cue.pos.z);
  const k = fitToEye(at, 1.3, 0.35, 0.12);
  const wait = 0.16;
  twoOv.delay = wait; twoOv.scale = k; twoOv.tint = PURPLE; twoOv.countScale = 1.4;
  vfx.burst(COINS, at, twoOv);
  twoOv.scale = k * 0.9; twoOv.tint = TEAL; twoOv.countScale = 1.1;
  vfx.burst(COINS, at, twoOv);
  if (!victim) {
    vfx.meshEffect({
      geometry: vfx.geo.ringThin, material: { color: PURPLE, intensity: 1.5, alpha: 0.9, opaque: 0.7, tile: [8, 1], scroll: [0, 0], softness: 0.3, erode: -0.2, side: 'double' },
      position: at, direction: UP, scale: [0.15 * k, 0.7 * k, 'outCubic'], alpha: [1, 0.9, 0], life: 0.35, delay: wait,
    });
    vfx.meshEffect({
      geometry: vfx.geo.ringThin, material: { color: TEAL, intensity: 1.5, alpha: 0.9, opaque: 0.7, tile: [8, 1], scroll: [0, 0], softness: 0.3, erode: -0.2, side: 'double' },
      position: at, direction: UP, scale: [0.1 * k, 0.45 * k, 'outCubic'], alpha: [1, 0.9, 0], life: 0.35, delay: wait + 0.06,
    });
  }
  const involved = victim || fx.viewId === cue.owner;
  sfx(fx.audio, 'ui.ping', involved ? null : cue.pos, involved ? 0.7 : 0.5, 1.5, wait);
  sfx(fx.audio, 'ui.ping', involved ? null : cue.pos, involved ? 0.5 : 0.35, 2.25, wait + 0.07);
});
const twoOv: ParticleOverrides = {};


// ---------------------------------------------------------------------------
// Patent Umbrella (guard), seen from outside
// ---------------------------------------------------------------------------
// The core leaves her guard to this skin (`skinOwnsGuard`): from outside it is the umbrella itself, purple cloth on
// brass ribs with teal patches, opening toward whoever she faces. It tatters as it is worn down and opens inside out
// while it is broken. Her own view keeps the core's frame round the screen, so there only the sounds are added.

const UMB_R = 0.98, UMB_D = 0.4, UMB_SECTORS = 16, UMB_HP = 150;
const UMB_RINGS: readonly number[] = [0, 0.42, 0.74, 1];
type P3 = [number, number, number];
/** A point of the open canopy: sector `i` of 16 round the shaft (even = a rib), `r` 0 at the hub … 1 at the rim. The hub is toward +Z. */
const canopyAt = (i: number, r: number, lift = 0): P3 => {
  const a = (i / UMB_SECTORS) * Math.PI * 2;
  // the cloth pulls tight between the ribs, so the rim is scalloped
  const rad = UMB_R * r * (i % 2 ? 1 - 0.09 * r : 1);
  return [Math.cos(a) * rad, Math.sin(a) * rad, UMB_D * (1 - Math.pow(r, 1.7)) + lift];
};
const tri = (out: number[], a: P3, b: P3, c: P3): void => { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
/** `a`,`b` nearer the hub, `d`,`c` nearer the rim; either pair may coincide. */
const quad = (out: number[], a: P3, b: P3, c: P3, d: P3, both = true): void => { tri(out, a, d, c); if (both) tri(out, a, c, b); };
/** A six-sided tube or cone along Z. */
const tube = (out: number[], r0: number, z0: number, r1: number, z1: number): void => {
  for (let k = 0; k < 6; k++) {
    const a0 = (k / 6) * Math.PI * 2, a1 = ((k + 1) / 6) * Math.PI * 2;
    const a: P3 = [Math.cos(a0) * r0, Math.sin(a0) * r0, z0], b: P3 = [Math.cos(a1) * r0, Math.sin(a1) * r0, z0];
    const c: P3 = [Math.cos(a1) * r1, Math.sin(a1) * r1, z1], d: P3 = [Math.cos(a0) * r1, Math.sin(a0) * r1, z1];
    if (r1 > 0) tri(out, a, d, c);
    if (r0 > 0) tri(out, a, c, b);
  }
};
const flatGeometry = (pos: number[]): THREE.BufferGeometry => {
  const g = new THREE.BufferGeometry();
  const n = pos.length / 3;
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { uv[i * 2] = pos[i * 3] / (2 * UMB_R) + 0.5; uv[i * 2 + 1] = pos[i * 3 + 1] / (2 * UMB_R) + 0.5; }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return ensureMask(g);
};
const UMB_CLOTH_GEO = ((): THREE.BufferGeometry => {
  const out: number[] = [];
  for (let i = 0; i < UMB_SECTORS; i++) {
    for (let j = 0; j < 3; j++) {
      quad(out, canopyAt(i, UMB_RINGS[j]), canopyAt(i + 1, UMB_RINGS[j]), canopyAt(i + 1, UMB_RINGS[j + 1]), canopyAt(i, UMB_RINGS[j + 1]), j > 0);
    }
  }
  return flatGeometry(out);
})();
const UMB_PATCH_GEO = ((): THREE.BufferGeometry => {
  const out: number[] = [];
  // [sector, ring, sectors wide]: sewn on a little inside the panel they cover
  const patches: readonly (readonly [number, number, number])[] = [[1, 1, 1], [4, 2, 2], [9, 1, 1], [11, 2, 1], [14, 1, 2]];
  for (const [i0, j, wide] of patches) {
    const mid = canopyAt(i0 + wide * 0.5, (UMB_RINGS[j] + UMB_RINGS[j + 1]) * 0.5);
    for (let i = i0; i < i0 + wide; i++) {
      const pts = [canopyAt(i, UMB_RINGS[j], 0.014), canopyAt(i + 1, UMB_RINGS[j], 0.014), canopyAt(i + 1, UMB_RINGS[j + 1], 0.014), canopyAt(i, UMB_RINGS[j + 1], 0.014)];
      for (const q of pts) { q[0] += (mid[0] - q[0]) * 0.14; q[1] += (mid[1] - q[1]) * 0.14; }
      quad(out, pts[0], pts[1], pts[2], pts[3]);
    }
  }
  return flatGeometry(out);
})();
const UMB_BRASS_GEO = ((): THREE.BufferGeometry => {
  const out: number[] = [];
  const w = 0.014;
  for (let i = 0; i < UMB_SECTORS; i += 2) {
    const a = (i / UMB_SECTORS) * Math.PI * 2, tx = -Math.sin(a) * w, ty = Math.cos(a) * w;
    for (let j = 0; j < 3; j++) {
      const n = canopyAt(i, Math.max(0.03, UMB_RINGS[j]), 0.012), f = canopyAt(i, UMB_RINGS[j + 1], 0.012);
      quad(out, [n[0] - tx, n[1] - ty, n[2]], [n[0] + tx, n[1] + ty, n[2]], [f[0] + tx, f[1] + ty, f[2]], [f[0] - tx, f[1] - ty, f[2]]);
    }
    // the tip of each rib, past the cloth
    const e = canopyAt(i, 1.05, 0.012), r = canopyAt(i, 1, 0.012);
    quad(out, [r[0] - tx, r[1] - ty, r[2]], [r[0] + tx, r[1] + ty, r[2]], [e[0], e[1], e[2] - 0.01], [e[0], e[1], e[2] - 0.01], false);
  }
  tube(out, 0, UMB_D + 0.19, 0.036, UMB_D + 0.005);   // ferrule
  tube(out, 0.016, UMB_D, 0.016, -0.04);              // shaft
  tube(out, 0.03, -0.04, 0.03, -0.2);                 // grip, in her fist
  return flatGeometry(out);
})();

interface GuardState {
  open: Map<number, Umbrella>;
  /** Each umbrella's cloth (it tatters, so it is not shared): kept for the life of the view, like the other materials. */
  cloth: Map<number, THREE.ShaderMaterial>;
  /** Session time at which a broken umbrella is whole again, by fighter (from the break cue: everyone gets it). */
  broke: Map<number, number>;
  /** How worn each umbrella looks to a client that is not told its health: a guess from the blows seen. */
  wear: Map<number, { v: number; at: number }>;
}
const guardStates = new WeakMap<FxCtx, GuardState>();
function guardState(fx: FxCtx): GuardState {
  let st = guardStates.get(fx);
  if (!st) { st = { open: new Map(), cloth: new Map(), broke: new Map(), wear: new Map() }; guardStates.set(fx, st); }
  return st;
}
/** 0 whole … 1 nearly through. Her own client knows the umbrella's health; the others count the blows. */
function umbrellaWear(fx: FxCtx, f: Fighter, st: GuardState): number {
  const hp = f.vars.umbrella;
  if (typeof hp === 'number') return Math.min(1, Math.max(0, 1 - hp / UMB_HP));
  const w = st.wear.get(f.id);
  if (!w) return 0;
  // it mends itself after two and a half seconds unhit
  return Math.max(0, w.v - Math.max(0, fx.sim.time - w.at - 2.5) * (25 / UMB_HP));
}
function umbrellaBroken(fx: FxCtx, f: Fighter, st: GuardState): boolean {
  // her own client is told; the others go by the break and mend cues
  const own = f.vars.umbrellaBroken;
  if (typeof own === 'number') return own > 0 && fx.sim.time < own;
  const until = st.broke.get(f.id);
  return until !== undefined && fx.sim.time < until;
}

const _umbZ = new THREE.Vector3(0, 0, 1), _umbDir = new THREE.Vector3();
const noFrame = (): void => { /* gone */ };

/** One open umbrella. It follows her as it is drawn, folds when the guard drops and then removes itself. */
class Umbrella {
  dead = false;
  private readonly cloth: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;
  /** 0 furled … 1 open. */
  private k = 0;
  /** 0 the right way round … 1 blown inside out. */
  private inv = 0;
  private thump = 0;
  private last: number;

  constructor(private readonly fx: FxCtx, private readonly id: number, private readonly st: GuardState) {
    const m = mats(fx.vfx);
    let mat = st.cloth.get(id);
    if (!mat) { mat = fx.vfx.effectMaterial(CLOTH_P); st.cloth.set(id, mat); }
    this.mat = mat;
    const cloth = this.cloth = new THREE.Mesh(UMB_CLOTH_GEO, mat);
    const patch = new THREE.Mesh(UMB_PATCH_GEO, m.patch), brass = new THREE.Mesh(UMB_BRASS_GEO, m.brass);
    cloth.frustumCulled = patch.frustumCulled = brass.frustumCulled = false;
    // the cloth is drawn first: it places all three
    cloth.renderOrder = RENDER_ORDER.vfxMesh;
    patch.renderOrder = brass.renderOrder = RENDER_ORDER.vfxMesh + 1;
    cloth.add(patch, brass);
    this.last = fx.vfx.time;
    this.inv = this.broken() ? 1 : 0;
    cloth.onBeforeRender = (): void => { try { this.frame(); } catch { this.dispose(); } };
    this.place();
    fx.scene.add(cloth);
    const f = fx.sim.fighters.get(id);
    if (f) {
      const mine = fx.viewId === id, at = fx.sim.chest(f, tE);
      // it snaps open: the catch, then the cloth taking the air
      sfx(fx.audio, 'foot.wood', mine ? null : at, 0.3, 1.6);
      sfx(fx.audio, 'air.cast.light', mine ? null : at, 0.3, 1.5, 0.03);
    }
  }

  private broken(): boolean {
    const f = this.fx.sim.fighters.get(this.id);
    return f !== undefined && umbrellaBroken(this.fx, f, this.st);
  }

  private frame(): void {
    if (this.dead) return;
    const fx = this.fx, f = fx.sim.fighters.get(this.id);
    const now = fx.vfx.time;
    let dt = now - this.last;
    this.last = now;
    if (dt < 0) dt = 0; else if (dt > 0.25) dt = 0.25;
    const up = f !== undefined && f.alive && f.guarding;
    this.k = up ? Math.min(1, this.k + dt / 0.13) : Math.max(0, this.k - dt / 0.16);
    if (!f || (!up && this.k <= 0)) { this.dispose(); return; }
    this.inv += ((this.broken() ? 1 : 0) - this.inv) * Math.min(1, dt * 16);
    this.thump = Math.max(0, this.thump - dt * 6);
    this.place();
  }

  private place(): void {
    const fx = this.fx, f = fx.sim.fighters.get(this.id);
    if (!f) return;
    const c = fx.chest(this.id, tD), aim = fx.sim.aimDir(f, tE);
    const s = (f.def.scale ?? 1) * f.mods.scale;
    const k = this.k, inv = this.inv;
    // past full and back: it snaps
    const open = k >= 1 ? 1 : 1 + 2.7 * Math.pow(k - 1, 3) + 1.7 * Math.pow(k - 1, 2);
    const wide = (0.1 + 0.9 * open) * (1 + this.thump * 0.05);
    let deep = (1.6 - 0.6 * open) * (1 - this.thump * 0.28);
    // inside out, and hanging: the ribs have gone over
    deep += (-0.75 - deep) * inv;
    const cloth = this.cloth;
    cloth.position.set(c.x + aim.x * 0.5 * s, c.y + (aim.y * 0.5 - 0.02 - 0.1 * inv) * s, c.z + aim.z * 0.5 * s);
    cloth.quaternion.setFromUnitVectors(_umbZ, _umbDir.set(aim.x, aim.y - 0.45 * inv, aim.z).normalize());
    if (fx.viewId === this.id) cloth.scale.setScalar(1e-6);
    else cloth.scale.set(wide * s * (1 - 0.12 * inv), wide * s * (1 - 0.12 * inv), deep * s);
    cloth.updateMatrixWorld(true);
    // holes where it has been worn through
    const wear = umbrellaWear(fx, f, this.st);
    (this.mat.uniforms.uErodeP.value as THREE.Vector4).x = inv > 0.5 ? 0.5 : wear < 0.05 ? -1 : 0.2 + 0.25 * wear;
  }

  /** A blow thumps into the canopy. */
  hit(pos: Vec3): void {
    if (this.dead) return;
    const fx = this.fx, mine = fx.viewId === this.id;
    this.thump = 1;
    sfx(fx.audio, 'land.soft', mine ? null : pos, 0.5, 1.15);
    const f = fx.sim.fighters.get(this.id);
    if (!mine && f && umbrellaWear(fx, f, this.st) > 0.45) puff(fx.vfx, SCRAP, pos, 0.6, undefined, 0.25);
  }

  dispose(): void {
    if (this.dead) return;
    this.dead = true;
    this.cloth.onBeforeRender = noFrame;
    this.cloth.removeFromParent();
  }
}

/** Nothing of its own is drawn: it is only there to be asked, once a frame, whether the jar in her hand still shows. */
const PROBE_GEO = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
const PROBE_MAT = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false });

/**
 * Runs once for each view of a match: follows the guard (there is no skin hook for one) and keeps the loaded jar
 * showing in her first-person hand from the first frame, across respawns and changes of view. Never throws.
 */
function watch(fx: FxCtx): void {
  try {
    const sim = fx.sim, st = guardState(fx);
    const raise = (id: number): void => {
      const u = st.open.get(id);
      if (!u || u.dead) st.open.set(id, new Umbrella(fx, id, st));
    };
    sim.events.on('guard', (e) => {
      if (e.f.def.id !== 'tamsin') return;
      try {
        if (e.what === 'up') { raise(e.f.id); return; }
        if (e.what !== 'block' && e.what !== 'break') return;
        if (typeof e.f.vars.umbrella !== 'number') {
          const w = st.wear.get(e.f.id);
          const v = Math.min(0.9, (w ? Math.max(0, w.v - Math.max(0, sim.time - w.at - 2.5) * (25 / UMB_HP)) : 0) + 0.16);
          if (w) { w.v = v; w.at = sim.time; } else st.wear.set(e.f.id, { v, at: sim.time });
        }
        const u = st.open.get(e.f.id);
        if (u && !u.dead && e.what === 'block') u.hit(e.pos);
      } catch (err) {
        console.warn('[tamsin skin] guard', err);
      }
    });
    sim.fighters.forEach((f) => { if (f.def.id === 'tamsin' && f.alive && f.guarding) raise(f.id); });

    const probe = new THREE.Mesh(PROBE_GEO, PROBE_MAT);
    probe.frustumCulled = false;
    let seenId = -1, seenJar = -1;
    probe.onBeforeRender = (): void => {
      try {
        const id = fx.viewId;
        const f = id >= 0 ? sim.fighters.get(id) : undefined;
        if (!f || f.def.id !== 'tamsin' || !f.alive) { seenId = -1; return; }
        const jar = jarOf(fx, f);
        const glow = loadedGlow.get(fx);
        if (id === seenId && jar === seenJar && glow && glow.group.parent) return;
        seenId = id;
        seenJar = jar;
        tintHeldJar(fx, f, jar);
      } catch { /* no rig yet */ }
    };
    fx.scene.add(probe);
  } catch (err) {
    console.warn('[tamsin skin] watcher not installed', err);
  }
}
skinStart(watch);
skinOwnsGuard('tamsin');
