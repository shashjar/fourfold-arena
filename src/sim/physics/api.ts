// Physics contract: collision queries and the kinematic character body.
//
// Everything here is plain data + pure TypeScript (no three.js) so that the
// local player, host-run bots and unit tests share one implementation.
//
// Units: metres, seconds, radians. +Y up. Yaw 0 looks down -Z; positive yaw
// turns left (same as a three.js camera with rotation order YXZ).

import type { Vec3 } from '../../core/math';
import type { Collider, IWorldQuery, Surface } from '../../world/api';

// ---------------------------------------------------------------------------
// Collision world
// ---------------------------------------------------------------------------

/** A collider that can be added and removed at runtime (earth walls, pillars, ice sheets…). */
export interface DynamicCollider {
  /** Unique id chosen by the caller (construct id). */
  id: number;
  shape: Collider;
  /**
   * Vertical velocity of the collider in m/s while it is rising or sinking.
   * A character standing on it is carried, and is launched with this velocity
   * when the collider stops or when they jump.
   */
  vy: number;
  /** Player id that created it (-1 for none); lets queries ignore your own constructs if wanted. */
  owner: number;
}

export type HitKind = 'terrain' | 'static' | 'dynamic' | 'fluid';

export interface RayHit {
  /** Distance along the ray / sweep. */
  t: number;
  point: Vec3;
  normal: Vec3;
  kind: HitKind;
  surface: Surface;
  /** The collider hit, for 'static' and 'dynamic'. */
  collider?: Collider;
  /** DynamicCollider.id for 'dynamic' hits. */
  dynId?: number;
  /** FluidKind of the surface for 'fluid' hits. */
  fluidKind?: number;
}

export interface CastOptions {
  /** Skip static structure colliders. */
  ignoreStatic?: boolean;
  /** Skip dynamic colliders (constructs). */
  ignoreDynamic?: boolean;
  /** Skip one dynamic collider id (e.g. the wall you are casting from). */
  ignoreDynId?: number;
  /** Stop at fluid surfaces (water / lava) too. Default false. */
  hitFluid?: boolean;
  /** True when casting for a projectile: colliders flagged noProjectile are skipped (default true). When false, noPlayer colliders are skipped instead. */
  projectile?: boolean;
}

export interface ICollisionWorld {
  readonly world: IWorldQuery;

  addDynamic(c: DynamicCollider): void;
  removeDynamic(id: number): void;
  getDynamic(id: number): DynamicCollider | undefined;
  /** Call after mutating a dynamic collider's shape (position / size) so the broadphase stays correct. */
  updateDynamic(id: number): void;
  clearDynamic(): void;

  /** Ray against terrain + colliders. `dir` must be unit length. Returns the nearest hit or null. */
  raycast(origin: Vec3, dir: Vec3, maxDist: number, opts?: CastOptions, out?: RayHit): RayHit | null;
  /** Swept sphere against terrain + colliders. Returns the nearest hit or null. */
  sphereCast(origin: Vec3, dir: Vec3, maxDist: number, radius: number, opts?: CastOptions, out?: RayHit): RayHit | null;
  /** True if a sphere overlaps terrain or any collider. */
  overlapsSphere(center: Vec3, radius: number, opts?: CastOptions): boolean;
  /** Collect dynamic collider ids overlapping a sphere. Returns the count written to `out`. */
  queryDynamic(center: Vec3, radius: number, out: number[]): number;
  /**
   * Height of the highest standable surface at (x, z) that is at or below `fromY + 0.6`:
   * the terrain or the flat top of a collider. Used for spawning and bots.
   */
  groundHeight(x: number, z: number, fromY: number): number;
  /** True if nothing solid lies between two points (terrain + colliders). */
  lineOfSight(a: Vec3, b: Vec3, opts?: CastOptions): boolean;
  /**
   * Broadphase gather used by the character controller: writes every player-blocking collider
   * (static first, then dynamic) whose bounds overlap the axis-aligned box into `out`, and the
   * owning DynamicCollider (or null for static ones) into `outDyn` at the same index.
   * Returns the count; entries past it are stale. Colliders flagged noPlayer are skipped.
   */
  collect(
    minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number,
    out: Collider[], outDyn: (DynamicCollider | null)[],
  ): number;
}

// ---------------------------------------------------------------------------
// Character body
// ---------------------------------------------------------------------------

export const PLAYER_RADIUS = 0.4;
export const PLAYER_HEIGHT = 1.8;
export const PLAYER_CROUCH_HEIGHT = 1.1;
export const PLAYER_EYE = 1.62;
export const PLAYER_CROUCH_EYE = 0.95;

/** How the body is currently being moved. Abilities may switch modes. */
export const enum MoveMode {
  /** Normal walking / falling. */
  Normal = 0,
  /** Scripted dash: velocity is held, gravity off, until `modeTime` runs out. */
  Dash = 1,
  /** Gliding: slow fall, forward carry, steer with look direction. */
  Glide = 2,
  /** Surfing along the ground / water surface at speed (wave ride, earth ride, ice slide). */
  Surf = 3,
  /** Underground: no collision with players or projectiles, moves along the terrain surface. */
  Burrow = 4,
  /** Free flight for a short time (jet / hover). */
  Fly = 5,
  /** Frozen solid or otherwise unable to move; only gravity applies. */
  Locked = 6,
  /** Dead / spectating: no collision, free camera. */
  Ghost = 7,
}

/** Per-tick intent, produced by the human input layer or by a bot. */
export interface MoveInput {
  /** Strafe: -1 left … +1 right. */
  moveX: number;
  /** Forward: -1 back … +1 forward. */
  moveY: number;
  yaw: number;
  pitch: number;
  jump: boolean;
  /** True only on the tick the jump key went down. */
  jumpPressed: boolean;
  crouch: boolean;
  sprint: boolean;
}

/** Tunable movement stats; fighters override some of these. */
export interface MoveStats {
  walkSpeed: number;
  sprintSpeed: number;
  crouchSpeed: number;
  groundAccel: number;
  groundFriction: number;
  airAccel: number;
  /** Max horizontal speed reachable by air control alone. */
  airMaxSpeed: number;
  jumpSpeed: number;
  gravity: number;
  /** Extra jumps available in the air (0 for most fighters). */
  airJumps: number;
  airJumpSpeed: number;
  swimSpeed: number;
  /** Multiplier on speed while wading / swimming (water fighters > 1). */
  waterSpeedMul: number;
  /** Largest ledge the body steps up without jumping. */
  stepHeight: number;
  /** Steepest walkable slope in radians. */
  maxSlope: number;
  /** Glide: fall speed and forward speed. */
  glideFallSpeed: number;
  glideSpeed: number;
  /** Global speed multiplier applied by statuses (chilled, mired…). */
  speedMul: number;
  /** Ground control multiplier applied by statuses or surfaces (ice). 1 = normal. */
  tractionMul: number;
}

export const DEFAULT_MOVE_STATS: MoveStats = {
  walkSpeed: 5.5,
  sprintSpeed: 7.6,
  crouchSpeed: 2.8,
  groundAccel: 70,
  groundFriction: 9,
  airAccel: 22,
  airMaxSpeed: 6.2,
  jumpSpeed: 7.6,
  gravity: 22,
  airJumps: 0,
  airJumpSpeed: 7.2,
  swimSpeed: 4.2,
  waterSpeedMul: 1,
  stepHeight: 0.5,
  maxSlope: 0.8,
  glideFallSpeed: 1.6,
  glideSpeed: 11,
  speedMul: 1,
  tractionMul: 1,
};

/** Things that happened to the body during a step, for gameplay / audio / camera. */
export interface BodyEvents {
  jumped: boolean;
  airJumped: boolean;
  /** Landed this step; `landSpeed` is the downward speed at impact (m/s, positive). */
  landed: boolean;
  landSpeed: number;
  /** Hit a wall or ceiling while moving fast; speed into the surface (m/s). */
  wallImpact: number;
  /** Entered / left water this step. */
  enteredWater: boolean;
  leftWater: boolean;
  /** A footstep should sound (distance-based while grounded). */
  footstep: boolean;
  /** Started / stopped sliding. */
  slideStart: boolean;
}

export interface CharacterBody {
  /** Feet position. */
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  pitch: number;
  /** Current capsule height (interpolates when crouching). */
  height: number;
  radius: number;
  grounded: boolean;
  /** Seconds since last grounded (0 while grounded). */
  airTime: number;
  groundNormal: Vec3;
  groundSurface: Surface;
  /** DynamicCollider.id the body is standing on, or -1. */
  groundDynId: number;
  crouching: boolean;
  /** Crouch-slide in progress. */
  sliding: boolean;
  sprinting: boolean;
  /** Depth of water above the feet (0 if dry). */
  waterDepth: number;
  /** FluidKind at the feet (0 none). */
  fluidKind: number;
  swimming: boolean;
  mode: MoveMode;
  /** Seconds remaining in the current scripted mode (Dash, Fly…); 0 = until changed. */
  modeTime: number;
  /** Air jumps used since last grounded. */
  airJumpsUsed: number;
  /** Seconds of reduced air control remaining after being knocked back. */
  stagger: number;
  /** Wind / current acceleration to apply this step (set by gameplay each tick, cleared after the step). */
  externalAccel: Vec3;
  stats: MoveStats;
  events: BodyEvents;
}

export interface ICharacterController {
  createBody(pos: Vec3, yaw?: number): CharacterBody;
  /** Advance one fixed step. Fills `body.events`. */
  step(body: CharacterBody, input: MoveInput, dt: number): void;
  /** Add an instantaneous velocity change (knockback, launch). `stagger` seconds of reduced air control. */
  applyImpulse(body: CharacterBody, impulse: Vec3, stagger?: number): void;
  /** Switch movement mode for `duration` seconds (0 = until changed back). */
  setMode(body: CharacterBody, mode: MoveMode, duration?: number): void;
  /** Teleport, snapping to the ground if `snap` is true. */
  teleport(body: CharacterBody, pos: Vec3, snap?: boolean): void;
  /** Eye position for a body. */
  eyePosition(body: CharacterBody, out?: Vec3): Vec3;
}
