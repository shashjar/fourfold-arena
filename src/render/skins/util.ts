// Small helpers shared by the fallback skins, the chemistry skins, the combat
// view and the fighters' own skins. Nothing here allocates per call.

import * as THREE from 'three';
import type { AudioEngine, LoopHandle, PlayOptions } from '../../audio';
import type { Vec3 } from '../../core/math';
import type { ElementId, Fighter, HitWeight, Slot } from '../../sim/types';
import { Surface } from '../../world/api';
import { ELEMENT_COLORS } from '../shared';
import type { DebrisDef, DecalDef, DecalKind, FlashDef, ParticleDef, ParticleOverrides, ParticlePreset, ShockwaveDef, Vfx, VfxElement } from '../vfx';

/** Straight up. Never write to it. */
export const UP: Readonly<Vec3> = Object.freeze({ x: 0, y: 1, z: 0 });

export interface Palette {
  /** Hottest / brightest tone. */
  core: number;
  body: number;
  /** Darkest, most saturated tone. */
  edge: number;
  /** Smoke, foam, frost or dust of the element. */
  aux: number;
}

const pal = (el: keyof typeof ELEMENT_COLORS): Palette => {
  const e = ELEMENT_COLORS[el] as Record<string, number>;
  return { core: e.core, body: e.body, edge: e.edge, aux: e.smoke ?? e.foam ?? e.frost ?? e.dust ?? e.glow ?? e.body };
};

/** Element palettes as sRGB hex, ready for particle tints, ribbons, lights and decals. */
export const PALETTE: Readonly<Record<ElementId, Palette>> = {
  fire: pal('fire'), water: pal('water'), ice: pal('ice'), earth: pal('earth'),
  air: pal('air'), lightning: pal('lightning'), steam: pal('steam'), neutral: pal('neutral'),
};

/** Colour used for warnings and guard shapes of an element: saturated enough to read on grass and stone. */
export const SIGNAL: Readonly<Record<ElementId, number>> = {
  fire: 0xff7a22, water: 0x38b6dc, ice: 0x9fe6f8, earth: 0xd29a52,
  air: 0xcdf7e6, lightning: 0xa590ff, steam: 0xdfe9ee, neutral: 0xf2dc9a,
};

/** The sim's element ids are the VFX library's element keys. */
export const vfxElement = (el: ElementId): VfxElement => el;

/** How big, loud and long things are for a hit weight: light 1, heavy 1.6, ult 2.3. */
export const weightScale = (w: HitWeight): number => (w === 'ult' ? 2.3 : w === 'heavy' ? 1.6 : 1);

/** Feel class of an ability from its slot, for cast sounds and recoil. */
export const slotWeight = (slot: Slot): HitWeight => (slot === 'ultimate' ? 'ult' : slot === 'strike' || slot === 'mobility' || slot === 'guard' ? 'light' : 'heavy');

export const castSound = (el: ElementId, w: HitWeight): string => (w === 'ult' ? `${el}.ult` : w === 'heavy' ? `${el}.cast.heavy` : `${el}.cast.light`);
export const impactSound = (el: ElementId, w: HitWeight): string => (w === 'light' ? `${el}.impact.light` : `${el}.impact.heavy`);

const FOOT: string[] = [];
FOOT[Surface.Grass] = 'foot.grass'; FOOT[Surface.Dirt] = 'foot.dirt'; FOOT[Surface.Rock] = 'foot.rock'; FOOT[Surface.Sand] = 'foot.sand';
FOOT[Surface.Basalt] = 'foot.rock'; FOOT[Surface.Obsidian] = 'foot.rock'; FOOT[Surface.Snow] = 'foot.snow'; FOOT[Surface.Ice] = 'foot.snow';
FOOT[Surface.Reeds] = 'foot.grass'; FOOT[Surface.Mud] = 'foot.mud'; FOOT[Surface.Wood] = 'foot.wood'; FOOT[Surface.Bronze] = 'foot.bronze';
FOOT[Surface.Stone] = 'foot.rock'; FOOT[Surface.Moss] = 'foot.grass';
/** Footstep sound id for a ground material. */
export const footSound = (s: Surface): string => FOOT[s] ?? 'foot.dirt';

const DUSTY: number[] = [];
DUSTY[Surface.Grass] = 0x9fae7a; DUSTY[Surface.Dirt] = 0xb9976a; DUSTY[Surface.Rock] = 0xb5ab9c; DUSTY[Surface.Sand] = 0xe6d3a0;
DUSTY[Surface.Basalt] = 0x6f6a70; DUSTY[Surface.Obsidian] = 0x4c4654; DUSTY[Surface.Snow] = 0xf2f8fb; DUSTY[Surface.Ice] = 0xdff4fa;
DUSTY[Surface.Reeds] = 0xa9b27c; DUSTY[Surface.Mud] = 0x6a4f38; DUSTY[Surface.Wood] = 0xb08a5e; DUSTY[Surface.Bronze] = 0xc9b48a;
DUSTY[Surface.Stone] = 0xbcb2a2; DUSTY[Surface.Moss] = 0x8aa070;
/** Colour of the dust a surface kicks up. */
export const surfaceDust = (s: Surface | null): number => (s === null ? 0xc9b89a : DUSTY[s] ?? 0xc9b89a);

const shot: PlayOptions = {};
const shotPos: Vec3 = { x: 0, y: 0, z: 0 };

/** One-shot sound at a world position (or non-spatial when `pos` is null). */
export function sfx(audio: AudioEngine, id: string, pos: Vec3 | null, volume = 1, pitch = 1, delay = 0): void {
  if (pos) {
    shotPos.x = pos.x; shotPos.y = pos.y; shotPos.z = pos.z;
    shot.pos = shotPos;
  } else {
    shot.pos = undefined;
  }
  shot.volume = volume;
  shot.pitch = pitch;
  shot.delay = delay;
  audio.play(id, shot);
}

const loopOpt: { pos?: Vec3; volume?: number; pitch?: number } = {};
/** Start a positional loop. Always `stop()` the handle when its owner goes away. */
export function sfxLoop(audio: AudioEngine, id: string, pos: Vec3 | null, volume = 1, pitch = 1): LoopHandle {
  if (pos) {
    shotPos.x = pos.x; shotPos.y = pos.y; shotPos.z = pos.z;
    loopOpt.pos = shotPos;
  } else {
    loopOpt.pos = undefined;
  }
  loopOpt.volume = volume;
  loopOpt.pitch = pitch;
  return audio.loop(id, loopOpt);
}

/** Deterministic 0–1 value from an integer seed and a salt (same on every client). */
export function rand01(seed: number, salt = 0): number {
  let n = (Math.imul(seed | 0, 374761393) + Math.imul(salt | 0, 668265263)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** Tiny deterministic generator for building geometry and scattering effects. */
export function seeded(seed: number): () => number {
  let s = (seed | 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Unit vector of the horizontal part of `d` into `out` (falls back to -Z). */
export function flatDir(d: Vec3, out: Vec3): Vec3 {
  const l = Math.hypot(d.x, d.z);
  if (l > 1e-5) { out.x = d.x / l; out.y = 0; out.z = d.z / l; } else { out.x = 0; out.y = 0; out.z = -1; }
  return out;
}

/** Normalise `d` into `out`; `fallback` when it has no length. */
export function unit(d: Vec3, out: Vec3, fallback: Readonly<Vec3> = UP): Vec3 {
  const l = Math.hypot(d.x, d.y, d.z);
  if (l > 1e-6) { out.x = d.x / l; out.y = d.y / l; out.z = d.z / l; } else { out.x = fallback.x; out.y = fallback.y; out.z = fallback.z; }
  return out;
}

export const setV = (o: Vec3, x: number, y: number, z: number): Vec3 => { o.x = x; o.y = y; o.z = z; return o; };
export const copyV = (o: Vec3, a: Vec3): Vec3 => { o.x = a.x; o.y = a.y; o.z = a.z; return o; };

/** Which hands an action pose uses: -1 left, 1 right, 0 both. */
export function poseSide(pose: string): -1 | 0 | 1 {
  switch (pose) {
    case 'jabL': case 'palmL': case 'whipL': return -1;
    case 'jabR': case 'palmR': case 'whipR': case 'hook': case 'uppercut': case 'throwR': case 'lob': case 'point': case 'overhead': return 1;
    default: return 0;
  }
}

/** True when a pose strikes with the legs: cast effects then sit at the feet rather than in the hands. */
export const poseIsLegs = (pose: string): boolean => pose === 'kick' || pose === 'stomp' || pose === 'sweep';

/** The element a fighter's effects default to. */
export const fighterElement = (f: Fighter): ElementId => f.def.element;

const _q = new THREE.Quaternion();
const _z = new THREE.Vector3(0, 0, 1);
const _d = new THREE.Vector3();
/** Quaternion that aims +Z along `dir` (for meshes built nose-forward). */
export function aimZ(dir: Vec3, out: THREE.Quaternion = _q): THREE.Quaternion {
  _d.set(dir.x, dir.y, dir.z);
  if (_d.lengthSq() < 1e-10) return out.identity();
  return out.setFromUnitVectors(_z, _d.normalize());
}

// ---------------------------------------------------------------------------
// Allocation-free wrappers around the effects library: they reuse one argument
// object each, so they are safe to call from per-frame code.
// ---------------------------------------------------------------------------

const burstOv: ParticleOverrides = {};
const burstPos: Vec3 = { x: 0, y: 0, z: 0 };

/**
 * A burst of a preset (or your own cached ParticleDef) with the usual adjustments:
 * `scale` (sizes and speeds), `tint`, `countScale`, emission axis and added velocity.
 */
export function puff(
  vfx: Vfx, preset: ParticlePreset | ParticleDef, pos: Vec3, scale = 1, tint?: number, countScale = 1,
  dir?: Vec3, velocity?: Vec3,
): void {
  burstOv.scale = scale;
  burstOv.tint = tint;
  burstOv.countScale = countScale * vfx.detailAt(pos);
  burstOv.dir = dir;
  burstOv.velocity = velocity;
  burstPos.x = pos.x; burstPos.y = pos.y; burstPos.z = pos.z;
  vfx.burst(preset, burstPos, burstOv);
}

const decalDef: DecalDef = { kind: 'scorch', pos: { x: 0, y: 0, z: 0 }, radius: 1, life: 5 };
/** Stamp a ground decal. */
export function stamp(vfx: Vfx, kind: DecalKind, pos: Vec3, radius: number, life: number, color?: number, strength?: number): void {
  const p = decalDef.pos as Vec3;
  p.x = pos.x; p.y = pos.y; p.z = pos.z;
  decalDef.kind = kind;
  decalDef.radius = radius;
  decalDef.life = life;
  decalDef.color = color;
  decalDef.strength = strength;
  vfx.decal(decalDef);
}

const waveDef: ShockwaveDef = { pos: { x: 0, y: 0, z: 0 }, radius: 1 };
/** An expanding ring on the plane facing `normal` (flat on the ground by default). */
export function ring(vfx: Vfx, pos: Vec3, radius: number, color: number, life = 0.4, intensity = 2.5, opaque = 0, normal?: Vec3, wake = 1): void {
  const p = waveDef.pos as Vec3;
  p.x = pos.x; p.y = pos.y; p.z = pos.z;
  waveDef.radius = radius;
  waveDef.color = color;
  waveDef.life = life;
  waveDef.intensity = intensity;
  waveDef.opaque = opaque;
  waveDef.normal = normal;
  waveDef.wake = wake;
  vfx.shockwave(waveDef);
}

const flashDef: FlashDef = { pos: { x: 0, y: 0, z: 0 }, radius: 1 };
const eye: Vec3 = { x: 0, y: 1e6, z: 0 };
/** Tell the helpers where the player's eye is (CombatView does, every frame). */
export function setEye(x: number, y: number, z: number): void { eye.x = x; eye.y = y; eye.z = z; }
/** Metres from the player's eye. */
export const eyeDistance = (pos: Vec3): number => Math.hypot(pos.x - eye.x, pos.y - eye.y, pos.z - eye.z);
/**
 * Limit the size of a burst so it cannot fill the view of a player standing right in it (a blast on their own guard,
 * a blow to their own chest): at most `min + perMetre x distance from the eye`. Far from the eye nothing changes.
 */
export const fitToEye = (pos: Vec3, size: number, perMetre = 0.4, min = 0.1): number => Math.min(size, min + eyeDistance(pos) * perMetre);

/** A brief glow with an optional pooled light. Next to the player's eye it shrinks (see `fitToEye`) and casts no light on their arms. */
export function flashAt(vfx: Vfx, pos: Vec3, radius: number, color: number, life = 0.1, light = true): void {
  const d = eyeDistance(pos);
  const p = flashDef.pos as Vec3;
  p.x = pos.x; p.y = pos.y; p.z = pos.z;
  flashDef.radius = Math.min(radius, 0.03 + d * 0.25);
  flashDef.color = color;
  flashDef.life = life;
  flashDef.light = light && d > 1.5;
  vfx.flash(flashDef);
}

const debrisDef: DebrisDef = { pos: { x: 0, y: 0, z: 0 }, count: 6 };
const debrisSize: [number, number] = [0.07, 0.2];
const debrisSpeed: [number, number] = [4, 9];
/** Throw tumbling chunks. `size` is the largest chunk radius. */
export function chunks(vfx: Vfx, pos: Vec3, count: number, color: number, size = 0.2, speed = 7, dir?: Vec3, spread = 1, glow = 0): void {
  const p = debrisDef.pos as Vec3;
  p.x = pos.x; p.y = pos.y; p.z = pos.z;
  debrisDef.count = count;
  debrisDef.color = color;
  debrisSize[0] = size * 0.35; debrisSize[1] = size;
  debrisSpeed[0] = speed * 0.45; debrisSpeed[1] = speed;
  debrisDef.size = debrisSize;
  debrisDef.speed = debrisSpeed;
  debrisDef.dir = dir;
  debrisDef.spread = spread;
  debrisDef.glow = glow;
  vfx.debris(debrisDef);
}
