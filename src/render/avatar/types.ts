// Public types of the avatar subsystem.

import type * as THREE from 'three';
import type { ElementId, FighterDef } from '../../sim/types';
import type { MoveMode } from '../../sim/physics/api';

/** Options the avatar code passes to the injected material factory. */
export interface MaterialOpts {
  color: number;
  emissive?: number;
  emissiveIntensity?: number;
  flatShading?: boolean;
  vertexColors?: boolean;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
}

/**
 * Creates a material for the avatars. Inject the game's stylised factory here;
 * the default builds a flat-shaded MeshLambertMaterial. Results are cached per
 * factory and per option set, so one factory instance means shared materials.
 */
export type MaterialFactory = (opts: MaterialOpts) => THREE.Material;

/** Anything with x / y / z (THREE.Vector3, the sim's Vec3). Never retained. */
export interface Vec3Like { x: number; y: number; z: number }

/**
 * What the avatars need to know about a fighter. A full `FighterDef` satisfies
 * this, and so does a small literal (handy for previews and tests).
 */
export interface AvatarDef {
  id: string;
  /** Main, secondary, accent as 0xRRGGBB. */
  colors: readonly [number, number, number] | FighterDef['colors'];
  /** Body scale (1 = 1.8 m). When omitted each look uses its own natural height. */
  scale?: number;
  element?: ElementId;
  name?: string;
}

/**
 * Per-frame input of `Avatar.update`. All fields are plain values or references
 * to existing vectors, so filling it allocates nothing: point `position` and
 * `velocity` at the fighter's body vectors and copy the scalars.
 */
export interface AvatarState {
  /** Feet position, world space. */
  position: Vec3Like;
  /** World velocity, m/s. */
  velocity: Vec3Like;
  /** Look yaw (0 looks down -Z, positive turns left). */
  yaw: number;
  /** Look pitch (positive looks up). */
  pitch: number;
  grounded: boolean;
  crouching: boolean;
  sliding: boolean;
  swimming: boolean;
  mode: MoveMode;
  guarding: boolean;
  alive: boolean;
  /** Bit mask of active statuses: bit `1 << Status.X`. Use `statusBits()` to build it. */
  status: number;
  /** Extra scale on top of the fighter's own (mode modifiers such as Colossus). */
  scale: number;
}

/** Per-frame input of `FirstPersonRig.update`. */
export interface FpState {
  /** Horizontal speed, m/s. */
  speed: number;
  grounded: boolean;
  /** World velocity, m/s (only y and the horizontal magnitude are used). */
  velocity: Vec3Like;
  /** Look change this frame, radians: yaw (positive = turned left) and pitch (positive = looked up). */
  lookDX: number;
  lookDY: number;
  sliding: boolean;
  swimming: boolean;
  guarding: boolean;
  /** Breath 0–1 (1 = full). Low breath makes the hands heavy. */
  breath: number;
  /** Charge 0–1 of the action being held. */
  charge: number;
  /** Fighter-specific stack counter (Teo's knuckles light 0–5). */
  stacks: number;
  alive: boolean;
}

export type HitWeightName = 'light' | 'heavy' | 'ult';
export type ActionPhaseName = 'windup' | 'release' | 'cancel';

/** A fresh AvatarState with neutral values. */
export function createAvatarState(): AvatarState {
  return {
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    yaw: 0,
    pitch: 0,
    grounded: true,
    crouching: false,
    sliding: false,
    swimming: false,
    mode: 0 as MoveMode,
    guarding: false,
    alive: true,
    status: 0,
    scale: 1,
  };
}

/** A fresh FpState with neutral values. */
export function createFpState(): FpState {
  return {
    speed: 0,
    grounded: true,
    velocity: { x: 0, y: 0, z: 0 },
    lookDX: 0,
    lookDY: 0,
    sliding: false,
    swimming: false,
    guarding: false,
    breath: 1,
    charge: 0,
    stacks: 0,
    alive: true,
  };
}

/** Builds the `AvatarState.status` bit mask from a fighter's status array at session time `now`. */
export function statusBits(statuses: readonly { until: number }[], now: number): number {
  let bits = 0;
  for (let i = 0; i < statuses.length; i++) if (statuses[i].until > now) bits |= 1 << i;
  return bits;
}
