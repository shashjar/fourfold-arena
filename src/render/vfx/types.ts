// Shared types and small helpers for the VFX library.

import * as THREE from 'three';
import type { Quality } from '../../core/settings';
import { ELEMENT_COLORS } from '../shared';

/** Anything with x/y/z: THREE.Vector3, the sim's Vec3, plain literals. Never retained by the library. */
export interface Vec3like { x: number; y: number; z: number }

/** sRGB hex number (0xff8a1e) or a THREE.Color (already linear). */
export type ColorLike = number | THREE.Color;

/** A fixed value, or a [min, max] pair sampled uniformly per particle / per effect. */
export type Range = number | readonly [number, number];

export type EaseName =
  | 'linear' | 'inQuad' | 'outQuad' | 'inOutQuad' | 'inCubic' | 'outCubic' | 'inOutCubic'
  | 'outQuart' | 'outExpo' | 'outBack' | 'outElastic' | 'pulse';

/**
 * A value animated over an effect's normalised life k (0 → 1):
 *  - `number`                 constant
 *  - `[from, to]`             linear
 *  - `[from, to, 'outCubic']` eased
 *  - `[a, b, c, ...]`         three or more evenly spaced keyframes, linearly interpolated
 */
export type Curve = number | readonly [number, number] | readonly [number, number, EaseName] | readonly number[];

/** The elements the composites know how to draw. Matches the keys of ELEMENT_COLORS. */
export type VfxElement = keyof typeof ELEMENT_COLORS;
export const VFX_ELEMENTS: readonly VfxElement[] = ['fire', 'water', 'ice', 'earth', 'air', 'lightning', 'steam', 'neutral'];

/** Per-quality budgets. When a pool is full the oldest / least important entry is recycled. */
export interface VfxBudget {
  /** Live particle capacity (ring buffer). */
  particles: number;
  /** Multiplier on every burst count and emitter rate. */
  particleScale: number;
  ribbons: number;
  /** Strip slots reserved for lightning and beams. */
  bolts: number;
  decals: number;
  telegraphs: number;
  lights: number;
  /** Pooled mesh-effect instances (one draw call each while alive). */
  meshes: number;
  /** Instanced tumbling chunks (one draw call for all). */
  debris: number;
  emitters: number;
}

export const VFX_BUDGETS: Record<Quality, VfxBudget> = {
  low: { particles: 2000, particleScale: 0.5, ribbons: 16, bolts: 8, decals: 16, telegraphs: 12, lights: 0, meshes: 24, debris: 64, emitters: 24 },
  medium: { particles: 6000, particleScale: 0.8, ribbons: 32, bolts: 14, decals: 32, telegraphs: 16, lights: 2, meshes: 48, debris: 128, emitters: 48 },
  high: { particles: 12000, particleScale: 1, ribbons: 48, bolts: 20, decals: 64, telegraphs: 16, lights: 4, meshes: 72, debris: 256, emitters: 64 },
};
/** Pools are allocated once at the largest size so changing quality never reallocates GPU buffers. */
export const VFX_MAX: VfxBudget = VFX_BUDGETS.high;

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

export const ease = (name: EaseName, t: number): number => {
  t = clamp01(t);
  switch (name) {
    case 'linear': return t;
    case 'inQuad': return t * t;
    case 'outQuad': return 1 - (1 - t) * (1 - t);
    case 'inOutQuad': return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
    case 'inCubic': return t * t * t;
    case 'outCubic': return 1 - (1 - t) * (1 - t) * (1 - t);
    case 'inOutCubic': return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case 'outQuart': return 1 - Math.pow(1 - t, 4);
    case 'outExpo': return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
    case 'outBack': {
      const c1 = 1.70158, c3 = c1 + 1;
      return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    }
    case 'outElastic':
      return t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (Math.PI * 2 / 3)) + 1;
    case 'pulse': return Math.sin(t * Math.PI);
  }
};

/** Evaluate a Curve at normalised life k. */
export const evalCurve = (c: Curve, k: number): number => {
  if (typeof c === 'number') return c;
  const n = c.length;
  if (n === 0) return 0;
  if (n === 1) return c[0] as number;
  if (n === 3 && typeof c[2] === 'string') {
    const a = c[0] as number, b = c[1] as number;
    return a + (b - a) * ease(c[2] as EaseName, k);
  }
  const f = clamp01(k) * (n - 1);
  const i = Math.min(n - 2, Math.floor(f));
  const a = c[i] as number, b = c[i + 1] as number;
  return a + (b - a) * (f - i);
};

const scratchColor = new THREE.Color();

/** Write a ColorLike into `out` as linear RGB, optionally multiplied. No allocation. */
export const colorInto = (c: ColorLike, out: THREE.Color, mul = 1): THREE.Color => {
  if (typeof c === 'number') out.setHex(c); else out.copy(c);
  if (mul !== 1) out.multiplyScalar(mul);
  return out;
};

/** Linear-space colour for an element role, e.g. elementColor('fire', 'body'). Allocates: cache the result. */
export const elementColor = (el: VfxElement, role: 'core' | 'body' | 'edge' | 'aux'): THREE.Color => {
  const e = ELEMENT_COLORS[el] as Record<string, number>;
  if (role === 'aux') {
    const hex = e.smoke ?? e.foam ?? e.frost ?? e.dust ?? e.glow ?? e.body;
    return new THREE.Color(hex);
  }
  return new THREE.Color(e[role]);
};

export const rangeMin = (r: Range): number => (typeof r === 'number' ? r : r[0]);
export const rangeMax = (r: Range): number => (typeof r === 'number' ? r : r[1]);

export { scratchColor as _scratchColor };
