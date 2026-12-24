// Kinematic character controller.
//
// The body is an upright capsule that is treated as a flat-bottomed cylinder
// against boxes and cylinders (so it can stand on edges and step up ledges)
// and as a capsule against spheres. Motion is integrated in sub-steps of at
// most SUB_MOVE metres and resolved by pushing the body out of whatever it
// overlaps, deepest contact first, which cannot tunnel and does not snag on
// the seams between adjacent colliders.
//
// Pure TypeScript, no three.js, no allocations inside `step`.

import { v3, type Vec3 } from '../../core/math';
import { FluidKind, Surface, WORLD_SIZE, type Collider, type FluidSample } from '../../world/api';
import {
  DEFAULT_MOVE_STATS, MoveMode, PLAYER_CROUCH_EYE, PLAYER_CROUCH_HEIGHT, PLAYER_EYE, PLAYER_HEIGHT, PLAYER_RADIUS,
  type CharacterBody, type DynamicCollider, type ICharacterController, type ICollisionWorld, type MoveInput, type MoveStats,
} from './api';

// ---- integration ----
/** Longest distance moved between two collision resolutions (must stay below the body radius). */
const SUB_MOVE = 0.3;
const MAX_SUBSTEPS = 24;
const MAX_DT = 0.1;
/** Hard cap on speed so the sub-step budget always holds. */
const MAX_SPEED = 100;
const TERMINAL_FALL = 55;
/** Gap left between the body and a wall after a push, so that it does not rest in contact. */
const SKIN = 0.001;
const RESOLVE_ITERS = 8;
/** Overlap left by an unsettled solve beyond which the move is undone. */
const WEDGE_TOL = 0.02;
/** Overhangs that cover less of the body's footprint than this do not count as overhead. */
const HEADROOM_TOL = 0.01;
/** A dynamic collider left overlapping the body by more than this after the solver gave up is escaped. */
const ESCAPE_DEPTH = 0.05;

// ---- ground ----
/** Ground friction acts as if the body moved at least this fast, so it comes to a crisp stop. */
const STOP_SPEED = 3;
const ICE_TRACTION = 0.15;
const MUD_SPEED = 0.6;
/** How far below the feet an airborne body looks for ground. */
const AIR_SNAP = 0.02;
/** Ledges an airborne body pops up onto (a small mantle). */
const AIR_STEP = 0.4;
/** A grounded body keeps its footing on slopes this much steeper than `maxSlope` (prevents flicker at the limit). */
const SLOPE_GRACE = 0.06;
/** Ceiling contacts shallower than this are nudged sideways instead of stopping a jump. */
const HEAD_NUDGE = 0.12;
const WALL_IMPACT_MIN = 3;
const LAND_EVENT_AIR_TIME = 0.06;
const LAND_EVENT_SPEED = 1.5;

// ---- jumping ----
const COYOTE_TIME = 0.12;
const JUMP_BUFFER = 0.12;
/** Upward speed kept when the jump key is released early. */
const JUMP_CUT = 0.45;
const STAGGER_AIR_CONTROL = 0.3;
const STAGGER_GROUND_CONTROL = 0.5;
const STAGGER_FRICTION = 0.35;

// ---- crouch / slide ----
const CROUCH_RATE = 7;
const SLIDE_ENTER_FRACTION = 0.95;
const SLIDE_BOOST = 1.8;
const SLIDE_BOOST_CAP = 1.25;
const SLIDE_FRICTION = 1.7;
const SLIDE_STEER = 4;
const SLIDE_MAX_TIME = 1.2;
const SLIDE_MIN_SPEED = 3;
const SLIDE_MAX_SPEED = 24;
const SLIDE_COOLDOWN = 1;
const SLIDE_AIR_GRACE = 0.3;

// ---- water ----
const SWIM_DEPTH = 1.3;
const SWIM_EXIT_DEPTH = 1.12;
/** Feet depth at which a swimmer floats: the eyes sit just above the surface. */
const FLOAT_DEPTH = 1.45;
const WADE_SPEED = 0.55;
const SWIM_ACCEL = 18;
const SWIM_DRAG = 7;
const WATER_BUOYANCY = 0.9;
const WATER_SINK_DRAG = 4;
const SWIM_JUMP_COOLDOWN = 0.5;

// ---- modes ----
const BURROW_DEPTH = 1.6;
const DASH_EXIT_MIN_FRACTION = 0.3;
const DASH_EXIT_SPEED = 1.4;
const GLIDE_ACCEL = 14;
const GLIDE_GRAVITY = 0.5;
const GLIDE_DIVE_SPEED = 0.7;
const GLIDE_DIVE_FALL = 9;
const GLIDE_STRAFE = 3;
const SURF_TURN = 7;
const SURF_SNAP = 0.8;
const FLY_ACCEL = 30;
const GHOST_SPEED = 14;
const GHOST_ACCEL = 90;
const PITCH_LIMIT = Math.PI / 2 - 0.001;

// ---- feel ----
const STRIDE_WALK = 2.1;
const STRIDE_SPRINT = 2.5;
const STRIDE_CROUCH = 1.5;
const STEP_SMOOTH_RATE = 14;
/** A body that hangs motionless without footing for this long is treated as jammed and given footing. */
const STUCK_TIME = 0.35;

const KIND_BOX = 0;
const KIND_CYL = 1;
const KIND_SPHERE = 2;
/** Ground reference meaning "the terrain" (collider candidates use their index). */
const GROUND_TERRAIN = -1;
const GROUND_NONE = -2;

/** Controller-private state stored on each body. */
interface Ctl {
  /** Seconds left on a buffered jump press. */
  jumpBuffer: number;
  jumpHeld: boolean;
  /** The body left the ground without jumping, so a late jump is still allowed. */
  canCoyote: boolean;
  /** Rising from a jump; releasing the key cuts the rise short. */
  jumpRising: boolean;
  /** Rising out of the water after a surface hop; swimming is suspended until the apex. */
  waterJump: boolean;
  swimJumpCd: number;
  /** Vertical velocity of the dynamic collider under the feet. */
  groundVy: number;
  slideTime: number;
  slideCooldown: number;
  slideAir: number;
  /** Distance walked since the last footstep. */
  stride: number;
  /** Vertical offset added to the eye so steps look smooth; decays to zero. */
  stepOffset: number;
  /** Seconds since the body was last pushed by a wall (counts down from a small value). */
  wallTime: number;
  /** Seconds the body has been held in place on ground too steep to stand on. */
  stuck: number;
  /** Wedged in place: whatever is under the feet counts as ground so the body can walk or jump free. */
  wedged: boolean;
  /** Counts down after touching terrain too steep to stand on; (steepX, steepZ) is its horizontal normal. */
  steepTime: number;
  steepX: number;
  steepZ: number;
  /** The feet were in water at the end of the last step. */
  inWater: boolean;
  /** The ground under the feet is a collider (not terrain). */
  onCollider: boolean;
}

interface BodyInternal extends CharacterBody {
  ctl?: Ctl;
}

const newCtl = (): Ctl => ({
  jumpBuffer: 0, jumpHeld: false, canCoyote: false, jumpRising: false, waterJump: false, swimJumpCd: 0,
  groundVy: 0, slideTime: 0, slideCooldown: 0, slideAir: 0, stride: 0, stepOffset: 0, wallTime: 0, stuck: 0,
  wedged: false, steepTime: 0, steepX: 0, steepZ: 0, inWater: false, onCollider: false,
});

const finite = (x: number): number => (Number.isFinite(x) ? x : 0);
const clampUnit = (x: number): number => (x > 1 ? 1 : x < -1 ? -1 : Number.isFinite(x) ? x : 0);

export class CharacterController implements ICharacterController {
  private readonly col: ICollisionWorld;
  private readonly half: number;
  private readonly seaFloor: number;

  // Candidate colliders for the body being stepped.
  private readonly cand: Collider[] = [];
  private readonly candDyn: (DynamicCollider | null)[] = [];
  private cn = 0;
  private cKind = new Uint8Array(64);
  private cCos = new Float64Array(64);
  private cSin = new Float64Array(64);
  private cTop = new Float64Array(64);
  private cBot = new Float64Array(64);

  // Scratch.
  private readonly fs: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
  private readonly tn: Vec3 = v3(0, 1, 0);
  /** Push direction written by `hDepth`. */
  private hx = 0;
  private hz = 0;
  // best exit found by escape()
  private exitDist = 0;
  private exitX = 0;
  private exitY = 0;
  private exitZ = 0;
  /** Fluid at the body's column: surface level (-Infinity if dry) and kind. */
  private fluidLevel = -Infinity;
  private fluidKind = 0;
  /** Largest into-surface speed of the wall contacts resolved this step. */
  private impact = 0;
  /** Ground found by the last probe. */
  private gRef = GROUND_NONE;
  private readonly gNormal: Vec3 = v3(0, 1, 0);
  private gSurface: Surface = Surface.Grass;
  private landSpeed = 0;
  private landed = false;

  constructor(collision: ICollisionWorld) {
    this.col = collision;
    const w = collision.world;
    const size = w.data && w.data.size > 0 ? w.data.size : WORLD_SIZE;
    this.half = size / 2 - 0.5;
    const floor = w.heightAt(1e9, 1e9);
    this.seaFloor = Number.isFinite(floor) ? floor : -1000;
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  createBody(pos: Vec3, yaw = 0): CharacterBody {
    const body: BodyInternal = {
      pos: v3(pos.x, pos.y, pos.z),
      vel: v3(),
      yaw,
      pitch: 0,
      height: PLAYER_HEIGHT,
      radius: PLAYER_RADIUS,
      grounded: false,
      airTime: 0,
      groundNormal: v3(0, 1, 0),
      groundSurface: Surface.Grass,
      groundDynId: -1,
      crouching: false,
      sliding: false,
      sprinting: false,
      waterDepth: 0,
      fluidKind: FluidKind.None,
      swimming: false,
      mode: MoveMode.Normal,
      modeTime: 0,
      airJumpsUsed: 0,
      stagger: 0,
      externalAccel: v3(),
      stats: { ...DEFAULT_MOVE_STATS },
      events: {
        jumped: false, airJumped: false, landed: false, landSpeed: 0, wallImpact: 0,
        enteredWater: false, leftWater: false, footstep: false, slideStart: false,
      },
      ctl: newCtl(),
    };
    this.sampleFluid(body);
    body.ctl!.inWater = this.inWater(body);
    return body;
  }

  step(body: CharacterBody, input: MoveInput, dt: number): void {
    const ev = body.events;
    ev.jumped = false; ev.airJumped = false; ev.landed = false; ev.landSpeed = 0; ev.wallImpact = 0;
    ev.enteredWater = false; ev.leftWater = false; ev.footstep = false; ev.slideStart = false;
    if (!(dt > 0)) return;
    if (dt > MAX_DT) dt = MAX_DT;
    const c = this.ctl(body);

    if (body.stagger > 0) body.stagger = Math.max(0, body.stagger - dt);
    if (c.jumpBuffer > 0) c.jumpBuffer -= dt;
    if (c.slideCooldown > 0) c.slideCooldown -= dt;
    if (c.swimJumpCd > 0) c.swimJumpCd -= dt;
    if (c.wallTime > 0) c.wallTime -= dt;
    if (c.steepTime > 0) c.steepTime -= dt;
    if (c.stepOffset !== 0) {
      c.stepOffset *= Math.exp(-STEP_SMOOTH_RATE * dt);
      if (Math.abs(c.stepOffset) < 0.002) c.stepOffset = 0;
    }

    if (body.mode !== MoveMode.Normal && body.modeTime > 0) {
      body.modeTime -= dt;
      if (body.modeTime <= 0) this.endTimedMode(body, c);
    }

    if (body.mode === MoveMode.Ghost) this.stepGhost(body, c, input, dt);
    else if (body.mode === MoveMode.Burrow) this.stepBurrow(body, c, input, dt);
    else this.stepBody(body, c, input, dt);

    const ea = body.externalAccel;
    ea.x = 0; ea.y = 0; ea.z = 0;
  }

  applyImpulse(body: CharacterBody, impulse: Vec3, stagger = 0): void {
    if (body.mode === MoveMode.Ghost || body.mode === MoveMode.Burrow) return;
    const c = this.ctl(body);
    const vel = body.vel;
    vel.x += finite(impulse.x); vel.y += finite(impulse.y); vel.z += finite(impulse.z);
    if (impulse.y > 0 && vel.y > 0) {
      body.grounded = false;
      body.groundDynId = -1;
      c.groundVy = 0;
      c.canCoyote = false;
      c.jumpRising = false;
      if (body.sliding) this.endSlide(body, c);
    }
    if (stagger > 0 && stagger > body.stagger) body.stagger = stagger;
  }

  setMode(body: CharacterBody, mode: MoveMode, duration = 0): void {
    const c = this.ctl(body);
    const prev = body.mode;
    if (prev === MoveMode.Burrow && mode !== MoveMode.Burrow) this.surface(body);
    body.mode = mode;
    body.modeTime = duration > 0 ? duration : 0;
    if (mode === MoveMode.Normal) return;
    if (body.sliding) this.endSlide(body, c);
    c.jumpRising = false;
    c.waterJump = false;
    if (mode !== MoveMode.Locked) body.swimming = false;
    if (mode === MoveMode.Fly || mode === MoveMode.Ghost || mode === MoveMode.Burrow) {
      body.grounded = false;
      body.groundDynId = -1;
      c.groundVy = 0;
      c.canCoyote = false;
    }
    if (mode === MoveMode.Ghost || mode === MoveMode.Burrow) {
      body.crouching = false;
      body.sprinting = false;
      body.stagger = 0;
      if (mode === MoveMode.Burrow) {
        body.vel.y = 0;
        const p = body.pos;
        const y = this.col.world.heightAt(p.x, p.z) - BURROW_DEPTH;
        if (p.y > y) p.y = y;
        body.waterDepth = 0;
        body.fluidKind = FluidKind.None;
      }
    }
  }

  teleport(body: CharacterBody, pos: Vec3, snap = false): void {
    const c = this.ctl(body);
    const p = body.pos;
    p.x = pos.x; p.y = pos.y; p.z = pos.z;
    this.clampToBounds(body);
    if (body.sliding) this.endSlide(body, c);
    c.slideCooldown = 0;
    c.jumpRising = false;
    c.waterJump = false;
    c.canCoyote = false;
    c.groundVy = 0;
    c.stepOffset = 0;
    c.stuck = 0;
    c.wedged = false;
    c.stride = 0;
    c.onCollider = false;
    body.groundDynId = -1;
    body.airTime = 0;
    body.swimming = false;
    if (snap) {
      p.y = this.col.groundHeight(p.x, p.z, p.y);
      body.vel.x = 0; body.vel.y = 0; body.vel.z = 0;
      body.grounded = body.mode !== MoveMode.Ghost && body.mode !== MoveMode.Burrow && body.mode !== MoveMode.Fly;
      const w = this.col.world;
      const h = w.heightAt(p.x, p.z);
      if (p.y <= h + 1e-3) {
        w.normalAt(p.x, p.z, body.groundNormal);
        body.groundSurface = w.surfaceAt(p.x, p.z);
      } else {
        body.groundNormal.x = 0; body.groundNormal.y = 1; body.groundNormal.z = 0;
        c.onCollider = true;
      }
    } else {
      body.grounded = false;
    }
    if (body.mode === MoveMode.Burrow) {
      p.y = this.col.world.heightAt(p.x, p.z) - BURROW_DEPTH;
      body.waterDepth = 0;
      body.fluidKind = FluidKind.None;
      c.inWater = false;
    } else {
      this.sampleFluid(body);
      c.inWater = this.inWater(body);
    }
  }

  eyePosition(body: CharacterBody, out: Vec3 = v3()): Vec3 {
    const t = (body.height - PLAYER_CROUCH_HEIGHT) / (PLAYER_HEIGHT - PLAYER_CROUCH_HEIGHT);
    const k = t < 0 ? 0 : t > 1 ? 1 : t;
    const c = (body as BodyInternal).ctl;
    out.x = body.pos.x;
    out.y = body.pos.y + PLAYER_CROUCH_EYE + (PLAYER_EYE - PLAYER_CROUCH_EYE) * k + (c ? c.stepOffset : 0);
    out.z = body.pos.z;
    return out;
  }

  // -------------------------------------------------------------------------
  // Internals: state helpers
  // -------------------------------------------------------------------------

  private ctl(body: CharacterBody): Ctl {
    const b = body as BodyInternal;
    return b.ctl ?? (b.ctl = newCtl());
  }

  private endTimedMode(b: CharacterBody, c: Ctl): void {
    const mode = b.mode;
    if (mode === MoveMode.Dash) {
      // Keep a sensible part of the dash: never less than DASH_EXIT_MIN_FRACTION, never more than a fast run.
      const vel = b.vel;
      const speed = Math.hypot(vel.x, vel.y, vel.z);
      const keep = b.stats.sprintSpeed * DASH_EXIT_SPEED;
      if (speed > keep) {
        const k = Math.max(DASH_EXIT_MIN_FRACTION, keep / speed);
        vel.x *= k; vel.y *= k; vel.z *= k;
      }
    } else if (mode === MoveMode.Burrow) {
      this.surface(b);
    }
    b.mode = MoveMode.Normal;
    b.modeTime = 0;
    c.jumpRising = false;
  }

  /** Bring a burrowed body back up to the terrain surface. */
  private surface(b: CharacterBody): void {
    const h = this.col.world.heightAt(b.pos.x, b.pos.z);
    if (b.pos.y < h) b.pos.y = h;
    b.vel.y = 0;
  }

  private endSlide(b: CharacterBody, c: Ctl): void {
    b.sliding = false;
    c.slideTime = 0;
    c.slideAir = 0;
    c.slideCooldown = SLIDE_COOLDOWN;
  }

  private sampleFluid(b: CharacterBody): void {
    const p = b.pos;
    const f = this.col.world.fluidAt(p.x, p.z, this.fs);
    if (f !== null) {
      this.fluidLevel = f.level;
      this.fluidKind = f.kind;
      const depth = f.level - p.y;
      if (depth > 0) {
        b.waterDepth = depth;
        b.fluidKind = f.kind;
      } else {
        b.waterDepth = 0;
        // touching the surface (skimming) still counts as being at the fluid
        b.fluidKind = depth > -0.05 ? f.kind : FluidKind.None;
      }
    } else {
      this.fluidLevel = -Infinity;
      this.fluidKind = FluidKind.None;
      b.waterDepth = 0;
      b.fluidKind = FluidKind.None;
    }
  }

  private inWater(b: CharacterBody): boolean {
    return b.waterDepth > 0 && (b.fluidKind === FluidKind.Water || b.fluidKind === FluidKind.Spring);
  }

  private clampToBounds(b: CharacterBody): void {
    const p = b.pos, v = b.vel, half = this.half;
    if (p.x < -half) { p.x = -half; if (v.x < 0) v.x = 0; } else if (p.x > half) { p.x = half; if (v.x > 0) v.x = 0; }
    if (p.z < -half) { p.z = -half; if (v.z < 0) v.z = 0; } else if (p.z > half) { p.z = half; if (v.z > 0) v.z = 0; }
    if (!Number.isFinite(p.x)) p.x = 0;
    if (!Number.isFinite(p.z)) p.z = 0;
    if (!Number.isFinite(p.y)) p.y = this.col.world.heightAt(p.x, p.z);
  }

  // -------------------------------------------------------------------------
  // Ghost and Burrow (no collision)
  // -------------------------------------------------------------------------

  private stepGhost(b: CharacterBody, c: Ctl, input: MoveInput, dt: number): void {
    b.yaw = finite(input.yaw);
    b.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, finite(input.pitch)));
    const sy = Math.sin(b.yaw), cy = Math.cos(b.yaw), sp = Math.sin(b.pitch), cp = Math.cos(b.pitch);
    const mx = clampUnit(input.moveX), my = clampUnit(input.moveY);
    let wx = -sy * cp * my + cy * mx;
    let wy = sp * my + (input.jump ? 1 : 0) - (input.crouch ? 1 : 0);
    let wz = -cy * cp * my - sy * mx;
    const wl = Math.hypot(wx, wy, wz);
    if (wl > 1) { wx /= wl; wy /= wl; wz /= wl; }
    const speed = GHOST_SPEED * (input.sprint ? 2.5 : 1);
    const vel = b.vel, pos = b.pos;
    this.approach3(vel, wx * speed, wy * speed, wz * speed, GHOST_ACCEL * dt);
    pos.x += vel.x * dt; pos.y += vel.y * dt; pos.z += vel.z * dt;
    this.clampToBounds(b);
    if (pos.y < this.seaFloor) { pos.y = this.seaFloor; if (vel.y < 0) vel.y = 0; }
    b.grounded = false;
    b.groundDynId = -1;
    b.airTime += dt;
    b.swimming = false;
    b.sliding = false;
    b.crouching = false;
    b.sprinting = false;
    b.waterDepth = 0;
    b.fluidKind = FluidKind.None;
    c.inWater = false;
    c.jumpHeld = input.jump;
    c.jumpBuffer = 0;
  }

  private stepBurrow(b: CharacterBody, c: Ctl, input: MoveInput, dt: number): void {
    b.yaw = finite(input.yaw);
    b.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, finite(input.pitch)));
    const stats = b.stats;
    const sy = Math.sin(b.yaw), cy = Math.cos(b.yaw);
    const mx = clampUnit(input.moveX), my = clampUnit(input.moveY);
    let wx = -sy * my + cy * mx, wz = -cy * my - sy * mx;
    const wl = Math.hypot(wx, wz);
    if (wl > 1) { wx /= wl; wz /= wl; }
    const speed = (input.sprint ? stats.sprintSpeed : stats.walkSpeed) * stats.speedMul;
    const vel = b.vel, pos = b.pos;
    const accel = (wl > 0.01 ? stats.groundAccel * 0.5 : stats.groundFriction * STOP_SPEED) * dt;
    const dx = wx * speed - vel.x, dz = wz * speed - vel.z;
    const dl = Math.hypot(dx, dz);
    if (dl <= accel) { vel.x = wx * speed; vel.z = wz * speed; } else { vel.x += (dx / dl) * accel; vel.z += (dz / dl) * accel; }
    vel.y = 0;
    pos.x += vel.x * dt; pos.z += vel.z * dt;
    this.clampToBounds(b);
    pos.y = this.col.world.heightAt(pos.x, pos.z) - BURROW_DEPTH;
    b.grounded = false;
    b.groundDynId = -1;
    b.airTime = 0;
    b.swimming = false;
    b.sliding = false;
    b.crouching = false;
    b.sprinting = false;
    b.waterDepth = 0;
    b.fluidKind = FluidKind.None;
    b.groundSurface = this.col.world.surfaceAt(pos.x, pos.z);
    c.inWater = false;
    c.jumpHeld = input.jump;
    c.jumpBuffer = 0;
  }

  /** Move a velocity toward a target by at most `maxDelta`. */
  private approach3(vel: Vec3, tx: number, ty: number, tz: number, maxDelta: number): void {
    const dx = tx - vel.x, dy = ty - vel.y, dz = tz - vel.z;
    const dl = Math.hypot(dx, dy, dz);
    if (dl <= maxDelta || dl < 1e-9) { vel.x = tx; vel.y = ty; vel.z = tz; return; }
    const k = maxDelta / dl;
    vel.x += dx * k; vel.y += dy * k; vel.z += dz * k;
  }

  // -------------------------------------------------------------------------
  // Colliding modes
  // -------------------------------------------------------------------------

  private stepBody(b: CharacterBody, c: Ctl, input: MoveInput, dt: number): void {
    const stats = b.stats;
    const pos = b.pos, vel = b.vel;
    let mode = b.mode;
    const locked = mode === MoveMode.Locked;
    const moveX = locked ? 0 : clampUnit(input.moveX);
    const moveY = locked ? 0 : clampUnit(input.moveY);
    const jumpHeld = !locked && input.jump === true;
    const crouchHeld = !locked && input.crouch === true;
    const pressed = !locked && (input.jumpPressed === true || (jumpHeld && !c.jumpHeld));
    c.jumpHeld = jumpHeld;
    if (pressed) c.jumpBuffer = JUMP_BUFFER;
    if (!locked) {
      b.yaw = finite(input.yaw);
      b.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, finite(input.pitch)));
    }
    const sinY = Math.sin(b.yaw), cosY = Math.cos(b.yaw);
    let wx = -sinY * moveY + cosY * moveX, wz = -cosY * moveY - sinY * moveX;
    let wl = Math.hypot(wx, wz);
    if (wl > 1) { wx /= wl; wz /= wl; wl = 1; }

    const startX = pos.x, startY = pos.y, startZ = pos.z;
    const startGrounded = b.grounded;
    this.impact = 0;
    this.landed = false;
    this.landSpeed = 0;

    // Everything the body could touch this step.
    const speed0 = Math.min(Math.hypot(vel.x, vel.y, vel.z), MAX_SPEED);
    this.gather(b, (speed0 + 30) * dt + 1.2);

    this.carry(b, c, dt);
    this.sampleFluid(b);
    let water = this.inWater(b);

    // ---- swimming / glide vs water ----
    if (mode === MoveMode.Glide && water && b.waterDepth > 1) {
      mode = b.mode = MoveMode.Normal;
      b.modeTime = 0;
    }
    if (mode === MoveMode.Normal || mode === MoveMode.Locked) {
      if (!water) {
        b.swimming = false;
      } else if (!b.swimming) {
        if (b.waterDepth >= SWIM_DEPTH && !(c.waterJump && vel.y > 0)) {
          b.swimming = true;
          b.grounded = false;
          b.groundDynId = -1;
          c.groundVy = 0;
          c.canCoyote = false;
          c.jumpRising = false;
          c.waterJump = false;
          if (b.sliding) this.endSlide(b, c);
        }
      } else if (b.waterDepth < SWIM_EXIT_DEPTH) {
        b.swimming = false;
      }
    } else {
      b.swimming = false;
    }
    if (c.waterJump && (vel.y <= 0 || b.grounded || !water)) c.waterJump = false;

    this.updateCrouch(b, c, crouchHeld && (mode === MoveMode.Normal || mode === MoveMode.Locked), mode, dt);

    // ---- velocity ----
    let useGravity = true;
    let gravityScale = 1;
    let allowGround = true;
    let snap = stats.stepHeight;
    let skim = false;
    const ea = b.externalAccel;
    const eax = finite(ea.x), eay = finite(ea.y), eaz = finite(ea.z);

    if (mode === MoveMode.Normal || mode === MoveMode.Locked) {
      vel.x += eax * dt; vel.z += eaz * dt;
      if (b.grounded) {
        if (eay > stats.gravity) {
          // strong updraft: lifted off the ground
          b.grounded = false;
          b.groundDynId = -1;
          c.canCoyote = false;
          vel.y += Math.max(0, c.groundVy) + eay * dt;
          c.groundVy = 0;
        }
      } else {
        vel.y += eay * dt;
      }

      this.jumpLogic(b, c, pressed, jumpHeld, water, wl);

      if (b.swimming) {
        this.swimAccel(b, c, moveX, moveY, jumpHeld, crouchHeld, sinY, cosY, dt);
        useGravity = false;
        allowGround = false;
        b.sprinting = false;
      } else if (b.grounded) {
        this.groundAccel(b, c, wx, wz, wl, moveY, input.sprint === true && !locked, crouchHeld, water, dt);
      } else {
        this.airAccel(b, c, wx, wz, wl, dt);
        b.sprinting = false;
        if (water) {
          const sub = Math.min(1, b.waterDepth / FLOAT_DEPTH);
          gravityScale = 1 - WATER_BUOYANCY * sub;
          if (vel.y < 0 && b.waterDepth > 0.3) vel.y *= Math.exp(-WATER_SINK_DRAG * sub * dt);
        }
      }
    } else if (mode === MoveMode.Dash) {
      // velocity is held; the ground is followed only while the dash runs along it
      useGravity = false;
      allowGround = b.grounded;
      b.sprinting = false;
    } else if (mode === MoveMode.Glide) {
      this.glideAccel(b, moveX, moveY, sinY, cosY, dt);
      vel.x += eax * dt; vel.y += eay * dt; vel.z += eaz * dt;
      useGravity = false;
      snap = AIR_SNAP;
      if (b.grounded && vel.y > 0) b.grounded = false;
      b.sprinting = false;
    } else if (mode === MoveMode.Surf) {
      vel.x += eax * dt; vel.z += eaz * dt;
      if (!b.grounded) vel.y += eay * dt;
      this.surfAccel(b, c, sinY, cosY, dt);
      skim = true;
      snap = SURF_SNAP;
      b.sprinting = false;
    } else {
      // Fly
      this.flyAccel(b, moveX, moveY, jumpHeld, crouchHeld, sinY, cosY, dt);
      vel.x += eax * dt; vel.y += eay * dt; vel.z += eaz * dt;
      useGravity = false;
      allowGround = false;
      b.grounded = false;
      b.groundDynId = -1;
      b.sprinting = false;
    }

    this.move(b, c, dt, useGravity, gravityScale, allowGround, snap, skim);
    this.clampToBounds(b);

    // ---- post ----
    if (b.grounded) {
      b.airTime = 0;
      b.airJumpsUsed = 0;
    } else {
      b.airTime += dt;
      b.groundDynId = -1;
    }
    // A body that hangs motionless in the "air" is wedged between surfaces too steep to stand on
    // (the bottom of a cliff against a wall, a gap between boulders). After a moment the spot is
    // accepted as ground, so it can walk or jump out; moving again restores the normal rules.
    if (mode !== MoveMode.Dash && mode !== MoveMode.Fly && !b.swimming && (!b.grounded || c.wedged)
      && Math.hypot(pos.x - startX, pos.y - startY, pos.z - startZ) < 0.25 * dt) {
      c.stuck += dt;
      if (c.stuck > STUCK_TIME) c.wedged = true;
    } else {
      c.stuck = 0;
      c.wedged = false;
    }

    const ev = b.events;
    if (this.landed) {
      ev.landed = true;
      ev.landSpeed = this.landSpeed;
    }
    if (b.mode === MoveMode.Glide && b.grounded) { b.mode = MoveMode.Normal; b.modeTime = 0; }
    if (this.impact >= WALL_IMPACT_MIN) ev.wallImpact = this.impact;

    this.sampleFluid(b);
    water = this.inWater(b);
    if (water !== c.inWater) {
      if (water) ev.enteredWater = true; else ev.leftWater = true;
      c.inWater = water;
    }
    if (b.sliding && water && b.waterDepth > 0.6) this.endSlide(b, c);

    // footsteps by distance walked
    if (b.grounded && startGrounded && !b.sliding && (b.mode === MoveMode.Normal || b.mode === MoveMode.Locked)) {
      c.stride += Math.hypot(pos.x - startX, pos.z - startZ);
      const stride = b.crouching ? STRIDE_CROUCH : b.sprinting ? STRIDE_SPRINT : STRIDE_WALK;
      if (c.stride >= stride) {
        c.stride = 0;
        ev.footstep = true;
      }
    } else if (!b.grounded && b.airTime > 0.25) {
      // the first step after a landing comes quickly
      c.stride = STRIDE_WALK * 0.6;
    }
  }

  // ---- candidates ----

  private gather(b: CharacterBody, reach: number): void {
    const p = b.pos;
    const m = reach + b.radius;
    const n = this.col.collect(
      p.x - m, p.y - reach - 1, p.z - m, p.x + m, p.y + PLAYER_HEIGHT + reach + 1, p.z + m,
      this.cand, this.candDyn,
    );
    if (n > this.cKind.length) {
      const cap = Math.max(n, this.cKind.length * 2);
      this.cKind = new Uint8Array(cap);
      this.cCos = new Float64Array(cap);
      this.cSin = new Float64Array(cap);
      this.cTop = new Float64Array(cap);
      this.cBot = new Float64Array(cap);
    }
    this.cn = n;
    const cand = this.cand;
    for (let i = 0; i < n; i++) {
      const s = cand[i];
      if (s.kind === 'box') {
        this.cKind[i] = KIND_BOX;
        if (s.yaw === 0) { this.cCos[i] = 1; this.cSin[i] = 0; } else { this.cCos[i] = Math.cos(s.yaw); this.cSin[i] = Math.sin(s.yaw); }
        this.cTop[i] = s.y + s.hy;
        this.cBot[i] = s.y - s.hy;
      } else if (s.kind === 'cyl') {
        this.cKind[i] = KIND_CYL;
        this.cTop[i] = s.y + s.h;
        this.cBot[i] = s.y;
      } else {
        this.cKind[i] = KIND_SPHERE;
        this.cTop[i] = s.y + s.r;
        this.cBot[i] = s.y - s.r;
      }
    }
  }

  /**
   * Horizontal overlap of a circle (x, z, R) with box / cylinder candidate `i`.
   * Returns the penetration depth (<= 0 when clear) and writes the push direction to (hx, hz).
   */
  private hDepth(i: number, x: number, z: number, R: number): number {
    const s = this.cand[i];
    const dx = x - s.x, dz = z - s.z;
    if (s.kind === 'box') {
      const c = this.cCos[i], sn = this.cSin[i];
      const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
      const hx = s.hx, hz = s.hz;
      const qx = lx < -hx ? -hx : lx > hx ? hx : lx;
      const qz = lz < -hz ? -hz : lz > hz ? hz : lz;
      const ex = lx - qx, ez = lz - qz;
      const d2 = ex * ex + ez * ez;
      let nlx: number, nlz: number, depth: number;
      if (d2 > 1e-18) {
        if (d2 >= R * R) return -1;
        const d = Math.sqrt(d2);
        nlx = ex / d; nlz = ez / d;
        depth = R - d;
      } else {
        // centre inside the footprint: leave through the nearest side
        const px = hx - Math.abs(lx), pz = hz - Math.abs(lz);
        if (px < pz) { nlx = lx < 0 ? -1 : 1; nlz = 0; depth = px + R; } else { nlx = 0; nlz = lz < 0 ? -1 : 1; depth = pz + R; }
      }
      this.hx = nlx * c + nlz * sn;
      this.hz = -nlx * sn + nlz * c;
      return depth;
    }
    if (s.kind === 'cyl') {
      const rr = R + s.r;
      const d2 = dx * dx + dz * dz;
      if (d2 >= rr * rr) return -1;
      const d = Math.sqrt(d2);
      if (d > 1e-9) { this.hx = dx / d; this.hz = dz / d; } else { this.hx = 1; this.hz = 0; }
      return rr - d;
    }
    return -1;
  }

  // ---- moving platforms ----

  /** Follow the dynamic collider under the feet; launch when it stops faster than gravity could. */
  private carry(b: CharacterBody, c: Ctl, dt: number): void {
    if (b.groundDynId < 0 || !b.grounded) {
      if (!b.grounded) c.groundVy = 0;
      return;
    }
    const d = this.col.getDynamic(b.groundDynId);
    const launchVy = c.groundVy;
    if (!d || d.shape.noPlayer) {
      b.groundDynId = -1;
      c.groundVy = 0;
      if (launchVy > 0) this.launch(b, c, launchVy);
      return;
    }
    if (launchVy > 0 && launchVy - d.vy > b.stats.gravity * dt + 1e-6) {
      this.launch(b, c, launchVy);
      return;
    }
    const s = d.shape;
    if (s.kind !== 'sphere') {
      const top = s.kind === 'box' ? s.y + s.hy : s.y + s.h;
      const dy = top - b.pos.y;
      const tol = Math.max(0.75, Math.abs(d.vy) * dt * 3);
      if (dy >= -tol && dy <= tol) {
        if (dy > 1e-4 && this.squeezeOff(b, c, d, top)) return;
        b.pos.y = top;
      }
    }
    c.groundVy = d.vy;
  }

  /**
   * The platform under the feet is rising to `top`. If that would drive the head into something,
   * rise as far as there is room and slip off the platform by its nearest free side.
   * Returns true if the body left the platform.
   */
  private squeezeOff(b: CharacterBody, c: Ctl, d: DynamicCollider, top: number): boolean {
    const pos = b.pos, R = b.radius, H = b.height;
    const mid = pos.y + H * 0.5, newHead = top + H;
    let ceil = Infinity;
    let di = -1;
    for (let j = 0; j < this.cn; j++) {
      if (this.candDyn[j] === d) { di = j; continue; }
      if (this.cKind[j] === KIND_SPHERE) continue;
      const bot = this.cBot[j];
      if (bot < mid || bot >= newHead || bot >= ceil) continue;
      if (this.hDepth(j, pos.x, pos.z, R) > 1e-3) ceil = bot;
    }
    if (ceil === Infinity || di < 0) return false;
    if (ceil - H > pos.y) pos.y = ceil - H;
    if (!this.slipOff(b, di)) return false;
    b.grounded = false;
    b.groundDynId = -1;
    c.groundVy = 0;
    c.canCoyote = false;
    if (b.sliding) this.endSlide(b, c);
    return true;
  }

  /** Move the body to the nearest free spot beside box / cylinder candidate `di`. Returns false if there is none. */
  private slipOff(b: CharacterBody, di: number): boolean {
    const pos = b.pos;
    this.exitDist = Infinity;
    this.sideExits(b, di);
    if (this.exitDist === Infinity) return false;
    pos.x = this.exitX; pos.z = this.exitZ;
    if (this.exitY > pos.y) pos.y = this.exitY;
    return true;
  }

  private launch(b: CharacterBody, c: Ctl, vy: number): void {
    b.grounded = false;
    b.groundDynId = -1;
    c.groundVy = 0;
    c.canCoyote = false;
    c.jumpRising = false;
    if (b.vel.y < vy) b.vel.y = vy;
    if (b.sliding) this.endSlide(b, c);
  }

  // ---- crouch ----

  private updateCrouch(b: CharacterBody, c: Ctl, crouchHeld: boolean, mode: MoveMode, dt: number): void {
    const want = (crouchHeld || b.sliding) && !b.swimming;
    const target = want ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;
    if (b.height > target) {
      b.height = Math.max(target, b.height - CROUCH_RATE * dt);
      b.crouching = true;
    } else if (b.height < target) {
      const next = Math.min(target, b.height + CROUCH_RATE * dt);
      if (this.canGrow(b, next)) {
        b.height = next;
        b.crouching = next < PLAYER_HEIGHT - 0.2;
      } else {
        // something overhead: stay down
        b.crouching = true;
      }
    } else {
      b.crouching = want;
    }
    if (mode !== MoveMode.Normal && mode !== MoveMode.Locked && b.height >= PLAYER_HEIGHT) b.crouching = false;
  }

  /** True if the body can be `newHeight` tall where it stands. */
  private canGrow(b: CharacterBody, newHeight: number): boolean {
    const p = b.pos, R = b.radius;
    const oldHead = p.y + b.height, newHead = p.y + newHeight;
    for (let i = 0; i < this.cn; i++) {
      const bot = this.cBot[i];
      if (bot >= newHead - 1e-4 || this.cTop[i] <= oldHead - 0.02) continue;
      if (this.cKind[i] === KIND_SPHERE) {
        const s = this.cand[i];
        const dx = p.x - s.x, dz = p.z - s.z;
        const rr = (s as { r: number }).r + R;
        const dy = Math.max(0, s.y - (newHead - R));
        if (dx * dx + dz * dz + dy * dy < rr * rr && s.y > oldHead - R) return false;
        continue;
      }
      if (bot < oldHead - 0.02) continue; // already beside the body: a wall, not a ceiling
      if (this.hDepth(i, p.x, p.z, R) > 1e-4) return false;
    }
    return true;
  }

  // ---- jumping ----

  private jumpLogic(b: CharacterBody, c: Ctl, pressed: boolean, jumpHeld: boolean, water: boolean, wl: number): void {
    const stats = b.stats, vel = b.vel;
    if (b.swimming) {
      // Surface hop: climbs out onto shores and ledges.
      const above = b.pos.y - (this.fluidLevel - FLOAT_DEPTH);
      if (c.swimJumpCd <= 0 && above > -0.3 && (c.jumpBuffer > 0 || (jumpHeld && c.wallTime > 0 && wl > 0.1))) {
        vel.y = stats.jumpSpeed;
        b.swimming = false;
        c.waterJump = true;
        c.swimJumpCd = SWIM_JUMP_COOLDOWN;
        c.jumpBuffer = 0;
        c.jumpRising = false;
        b.events.jumped = true;
      }
      return;
    }
    if (c.jumpBuffer > 0) {
      const canGroundJump = b.grounded || (c.canCoyote && b.airTime <= COYOTE_TIME);
      if (canGroundJump) {
        let v = stats.jumpSpeed;
        if (water) v *= 1 - 0.3 * Math.min(1, b.waterDepth / SWIM_DEPTH);
        vel.y = v + Math.max(0, c.groundVy);
        b.grounded = false;
        b.groundDynId = -1;
        c.groundVy = 0;
        c.canCoyote = false;
        c.jumpRising = true;
        c.jumpBuffer = 0;
        c.stuck = 0;
        c.wedged = false;
        b.events.jumped = true;
        if (b.sliding) this.endSlide(b, c);
      } else if (pressed && b.airJumpsUsed < stats.airJumps) {
        if (vel.y < stats.airJumpSpeed) vel.y = stats.airJumpSpeed;
        b.airJumpsUsed++;
        c.jumpRising = true;
        c.jumpBuffer = 0;
        b.events.airJumped = true;
      }
    }
    if (c.jumpRising) {
      if (vel.y <= 0) {
        c.jumpRising = false;
      } else if (!jumpHeld) {
        vel.y *= JUMP_CUT;
        c.jumpRising = false;
      }
    }
  }

  // ---- ground ----

  private groundAccel(
    b: CharacterBody, c: Ctl, wx: number, wz: number, wl: number, moveY: number,
    sprint: boolean, crouchHeld: boolean, water: boolean, dt: number,
  ): void {
    const stats = b.stats, vel = b.vel;
    const ice = b.groundSurface === Surface.Ice;
    let traction = stats.tractionMul * (ice ? ICE_TRACTION : 1);
    if (traction < 0) traction = 0;
    let speedMul = stats.speedMul;
    if (b.groundSurface === Surface.Mud) speedMul *= MUD_SPEED;
    if (water) {
      const t = Math.min(1, b.waterDepth / SWIM_DEPTH);
      speedMul *= 1 + (WADE_SPEED * stats.waterSpeedMul - 1) * t;
    }
    let speed = Math.hypot(vel.x, vel.z);

    // ---- slide ----
    if (!b.sliding && crouchHeld && c.slideCooldown <= 0 && b.mode === MoveMode.Normal
      && speed > stats.walkSpeed * stats.speedMul * SLIDE_ENTER_FRACTION && !(water && b.waterDepth > 0.6)) {
      const cap = Math.max(speed, stats.sprintSpeed * stats.speedMul * SLIDE_BOOST_CAP);
      const boosted = Math.min(speed + SLIDE_BOOST, cap);
      vel.x *= boosted / speed; vel.z *= boosted / speed;
      speed = boosted;
      b.sliding = true;
      c.slideTime = 0;
      c.slideAir = 0;
      b.events.slideStart = true;
    }
    if (b.sliding) {
      b.sprinting = false;
      c.slideAir = 0;
      const n = b.groundNormal;
      // gravity along the slope
      const g = stats.gravity * n.y;
      const ax = g * n.x, az = g * n.z;
      const downhill = speed > 1e-6 ? (ax * vel.x + az * vel.z) / speed : 0;
      vel.x += ax * dt; vel.z += az * dt;
      speed = Math.hypot(vel.x, vel.z);
      // friction
      const fr = SLIDE_FRICTION * traction * (b.stagger > 0 ? STAGGER_FRICTION : 1);
      let ns = Math.max(0, speed - fr * dt);
      if (ns > SLIDE_MAX_SPEED) ns = SLIDE_MAX_SPEED;
      if (speed > 1e-6) { vel.x *= ns / speed; vel.z *= ns / speed; }
      speed = ns;
      // steer: turn the velocity toward the wish direction without changing speed
      if (wl > 0.01 && speed > 1e-6) {
        vel.x += wx * SLIDE_STEER * dt; vel.z += wz * SLIDE_STEER * dt;
        const s2 = Math.hypot(vel.x, vel.z);
        if (s2 > 1e-6) { vel.x *= speed / s2; vel.z *= speed / s2; }
      }
      // the clock only runs while the slope is not feeding the slide
      if (downhill <= fr) c.slideTime += dt;
      if (!crouchHeld || c.slideTime >= SLIDE_MAX_TIME || speed < SLIDE_MIN_SPEED) this.endSlide(b, c);
      return;
    }

    // ---- walk ----
    b.sprinting = sprint && moveY > 0.1 && !b.crouching && wl > 0.01;
    const maxSpeed = (b.crouching ? stats.crouchSpeed : b.sprinting ? stats.sprintSpeed : stats.walkSpeed) * speedMul;
    const stag = b.stagger > 0;
    const accel = stats.groundAccel * traction * (stag ? STAGGER_GROUND_CONTROL : 1) * dt;
    const friction = stats.groundFriction * traction * (stag ? STAGGER_FRICTION : 1);
    if (wl > 0.01) {
      const wishSpeed = maxSpeed * wl;
      const ux = wx / wl, uz = wz / wl;
      if (speed > wishSpeed + 0.05) {
        // carrying extra speed (dash, slide, knockback): bleed it off with friction while steering
        const drop = Math.max(speed, STOP_SPEED) * friction * dt;
        const ns = Math.max(wishSpeed, speed - drop);
        let nx = (vel.x / speed) * ns + ux * accel, nz = (vel.z / speed) * ns + uz * accel;
        const nl = Math.hypot(nx, nz);
        if (nl > 1e-6) { nx *= ns / nl; nz *= ns / nl; }
        vel.x = nx; vel.z = nz;
      } else {
        const tx = ux * wishSpeed, tz = uz * wishSpeed;
        const dx = tx - vel.x, dz = tz - vel.z;
        const dl = Math.hypot(dx, dz);
        if (dl <= accel) { vel.x = tx; vel.z = tz; } else { vel.x += (dx / dl) * accel; vel.z += (dz / dl) * accel; }
      }
    } else if (speed > 0) {
      const drop = Math.max(speed, STOP_SPEED) * friction * dt;
      const ns = speed - drop;
      if (ns <= 1e-4) { vel.x = 0; vel.z = 0; } else { vel.x *= ns / speed; vel.z *= ns / speed; }
    }
  }

  // ---- air ----

  private airAccel(b: CharacterBody, c: Ctl, wx: number, wz: number, wl: number, dt: number): void {
    const stats = b.stats, vel = b.vel;
    if (b.sliding) {
      // a slide survives a short hop
      c.slideAir += dt;
      if (c.slideAir > SLIDE_AIR_GRACE) this.endSlide(b, c);
    }
    if (c.steepTime > 0) {
      // Sliding on ground too steep to stand on: steering along it is fine, pushing into it is not
      // (otherwise air control cancels the slide and the body clings to the slope).
      const into = wx * c.steepX + wz * c.steepZ;
      if (into < 0) {
        wx -= into * c.steepX; wz -= into * c.steepZ;
        wl = Math.hypot(wx, wz);
      }
    }
    if (wl <= 0.01) return;
    const ux = wx / wl, uz = wz / wl;
    const cap = stats.airMaxSpeed * stats.speedMul;
    const wishSpeed = cap * wl;
    const current = vel.x * ux + vel.z * uz;
    const add = wishSpeed - current;
    if (add <= 0) return;
    const before = Math.hypot(vel.x, vel.z);
    const a = Math.min(add, stats.airAccel * (b.stagger > 0 ? STAGGER_AIR_CONTROL : 1) * dt);
    vel.x += ux * a; vel.z += uz * a;
    // Air control redirects momentum but never adds speed beyond what the body already has.
    const limit = Math.max(before, cap);
    const after = Math.hypot(vel.x, vel.z);
    if (after > limit) { vel.x *= limit / after; vel.z *= limit / after; }
  }

  // ---- water ----

  private swimAccel(
    b: CharacterBody, c: Ctl, moveX: number, moveY: number, jumpHeld: boolean, crouchHeld: boolean,
    sinY: number, cosY: number, dt: number,
  ): void {
    const stats = b.stats, vel = b.vel;
    const sp = Math.sin(b.pitch), cp = Math.cos(b.pitch);
    let sx = -sinY * cp * moveY + cosY * moveX;
    let sy = sp * moveY + (jumpHeld ? 1 : 0) - (crouchHeld ? 1 : 0);
    let sz = -cosY * cp * moveY - sinY * moveX;
    const sl = Math.hypot(sx, sy, sz);
    if (sl > 1) { sx /= sl; sy /= sl; sz /= sl; }
    const maxS = stats.swimSpeed * stats.waterSpeedMul * stats.speedMul;
    // height of the feet above the float line
    const above = b.pos.y - (this.fluidLevel - FLOAT_DEPTH);
    let ty = sy * maxS;
    if (Math.abs(sy) <= 0.12) {
      // no vertical intent: buoyancy settles the body on the float line
      const t = -above * 3.5;
      ty = t < -2 ? -2 : t > 2.2 ? 2.2 : t;
    } else if (ty > 0) {
      // cannot swim up out of the water: ease off just above the float line
      const room = (0.12 - above) * 4;
      if (room < ty) ty = room;
    }
    // shed speed carried in from a dive or a dash
    const speed = Math.hypot(vel.x, vel.y, vel.z);
    const soft = maxS * 1.15;
    if (speed > soft) {
      const k = (soft + (speed - soft) * Math.exp(-SWIM_DRAG * dt)) / speed;
      vel.x *= k; vel.y *= k; vel.z *= k;
    }
    this.approach3(vel, sx * maxS, ty, sz * maxS, SWIM_ACCEL * (b.stagger > 0 ? STAGGER_GROUND_CONTROL : 1) * dt);
  }

  // ---- glide ----

  private glideAccel(b: CharacterBody, moveX: number, moveY: number, sinY: number, cosY: number, dt: number): void {
    const stats = b.stats, vel = b.vel;
    const dive = -Math.sin(b.pitch); // > 0 looking down
    let target = stats.glideSpeed * stats.speedMul * (dive > 0 ? 1 + GLIDE_DIVE_SPEED * dive : 1 + 0.35 * dive);
    if (moveY < 0) target *= 1 + 0.45 * moveY; // pull back to brake
    const tx = -sinY * target + cosY * moveX * GLIDE_STRAFE;
    const tz = -cosY * target - sinY * moveX * GLIDE_STRAFE;
    const dx = tx - vel.x, dz = tz - vel.z;
    const dl = Math.hypot(dx, dz);
    // speed above the glide speed (a dash carried into the glide) bleeds off gently
    const over = Math.hypot(vel.x, vel.z) > target * 1.1;
    const a = (over ? GLIDE_ACCEL * 0.45 : GLIDE_ACCEL) * (b.stagger > 0 ? STAGGER_AIR_CONTROL : 1) * dt;
    if (dl <= a) { vel.x = tx; vel.z = tz; } else { vel.x += (dx / dl) * a; vel.z += (dz / dl) * a; }

    const fallCap = stats.glideFallSpeed * (dive > 0 ? 1 + GLIDE_DIVE_FALL * dive : 1 + 0.4 * dive);
    if (vel.y < -fallCap) {
      // falling faster than the canopy allows: brake toward the cap
      vel.y = -fallCap + (vel.y + fallCap) * Math.exp(-5 * dt);
    } else {
      vel.y -= stats.gravity * GLIDE_GRAVITY * dt;
      if (vel.y < -fallCap) vel.y = -fallCap;
    }
  }

  // ---- surf ----

  private surfAccel(b: CharacterBody, c: Ctl, sinY: number, cosY: number, dt: number): void {
    const stats = b.stats, vel = b.vel;
    const speed = Math.hypot(vel.x, vel.z);
    if (speed > 1e-6) {
      // turn the ride toward the look direction, keeping its speed
      const fx = -sinY, fz = -cosY;
      let nx = vel.x / speed, nz = vel.z / speed;
      const dot = nx * fx + nz * fz;
      const ang = Math.acos(dot > 1 ? 1 : dot < -1 ? -1 : dot);
      const maxTurn = SURF_TURN * dt;
      if (ang <= maxTurn) {
        nx = fx; nz = fz;
      } else {
        const side = nx * fz - nz * fx; // sign of the turn
        const a = side >= 0 ? maxTurn : -maxTurn;
        const ca = Math.cos(a), sa = Math.sin(a);
        const rx = nx * ca - nz * sa, rz = nx * sa + nz * ca;
        nx = rx; nz = rz;
      }
      vel.x = nx * speed; vel.z = nz * speed;
    }
    // hop off the surface
    if (c.jumpBuffer > 0 && (b.grounded || (c.canCoyote && b.airTime <= COYOTE_TIME))) {
      vel.y = stats.jumpSpeed + Math.max(0, c.groundVy);
      b.grounded = false;
      b.groundDynId = -1;
      c.groundVy = 0;
      c.canCoyote = false;
      c.jumpBuffer = 0;
      b.events.jumped = true;
    }
  }

  // ---- fly ----

  private flyAccel(
    b: CharacterBody, moveX: number, moveY: number, jumpHeld: boolean, crouchHeld: boolean,
    sinY: number, cosY: number, dt: number,
  ): void {
    const stats = b.stats;
    const sp = Math.sin(b.pitch), cp = Math.cos(b.pitch);
    let fx = -sinY * cp * moveY + cosY * moveX;
    let fy = sp * moveY + (jumpHeld ? 1 : 0) - (crouchHeld ? 1 : 0);
    let fz = -cosY * cp * moveY - sinY * moveX;
    const fl = Math.hypot(fx, fy, fz);
    if (fl > 1) { fx /= fl; fy /= fl; fz /= fl; }
    const speed = stats.glideSpeed * stats.speedMul;
    this.approach3(b.vel, fx * speed, fy * speed, fz * speed, FLY_ACCEL * (b.stagger > 0 ? STAGGER_AIR_CONTROL : 1) * dt);
  }

  // -------------------------------------------------------------------------
  // Integration and collision
  // -------------------------------------------------------------------------

  private move(
    b: CharacterBody, c: Ctl, dt: number, useGravity: boolean, gravityScale: number,
    allowGround: boolean, snap: number, skim: boolean,
  ): void {
    const pos = b.pos, vel = b.vel, stats = b.stats;
    let speed = Math.hypot(vel.x, vel.y, vel.z);
    if (!Number.isFinite(speed)) { vel.x = 0; vel.y = 0; vel.z = 0; speed = 0; }
    if (speed > MAX_SPEED) {
      const k = MAX_SPEED / speed;
      vel.x *= k; vel.y *= k; vel.z *= k;
      speed = MAX_SPEED;
    }
    const g = useGravity ? stats.gravity * gravityScale : 0;
    const dist = speed * dt + 0.5 * g * dt * dt;
    let n = Math.ceil(dist / SUB_MOVE);
    if (n < 1) n = 1; else if (n > MAX_SUBSTEPS) n = MAX_SUBSTEPS;
    const sdt = dt / n;

    for (let k = 0; k < n; k++) {
      const wasGrounded = b.grounded;
      const prevX = pos.x, prevY = pos.y, prevZ = pos.z;
      let dy: number;
      if (wasGrounded) {
        if (vel.y < 0) vel.y = 0;
        dy = vel.y * sdt;
      } else if (g > 0) {
        dy = vel.y * sdt - 0.5 * g * sdt * sdt;
        vel.y -= g * sdt;
        if (vel.y < -TERMINAL_FALL) vel.y = -TERMINAL_FALL;
      } else {
        dy = vel.y * sdt;
      }
      pos.x += vel.x * sdt; pos.y += dy; pos.z += vel.z * sdt;
      this.clampToBounds(b);

      const fallSpeed = -vel.y;
      this.resolve(b, c, prevX, prevY, prevZ, wasGrounded, dt, skim);

      if (allowGround && vel.y <= 1e-3) {
        const yBefore = pos.y;
        let found = this.probe(b, wasGrounded ? snap : AIR_SNAP, wasGrounded, skim, c.wedged);
        if (!found && c.wedged) {
          // Nothing underfoot, yet the body cannot fall: it is jammed between surfaces. It may
          // push off whatever holds it, as if standing there.
          this.gRef = GROUND_TERRAIN;
          this.gNormal.x = 0; this.gNormal.y = 1; this.gNormal.z = 0;
          this.gSurface = this.col.world.surfaceAt(pos.x, pos.z);
          found = true;
        }
        if (found) {
          const wasOnCollider = c.onCollider;
          this.acceptGround(b, c);
          if (!wasGrounded) {
            // report real landings, not the flicker of crossing a seam
            if (fallSpeed >= LAND_EVENT_SPEED || b.airTime >= LAND_EVENT_AIR_TIME) {
              this.landed = true;
              if (fallSpeed > this.landSpeed) this.landSpeed = fallSpeed;
            }
            c.jumpRising = false;
            c.waterJump = false;
            c.canCoyote = false;
          } else if ((wasOnCollider || c.onCollider) && yBefore - pos.y > 0.08) {
            // walked down a step: let the eye follow smoothly
            c.stepOffset = Math.min(0.9, c.stepOffset + (yBefore - pos.y));
          }
          b.grounded = true;
          vel.y = 0;
        } else {
          if (wasGrounded) this.leaveGround(b, c);
          b.grounded = false;
        }
      } else {
        if (wasGrounded) {
          b.groundDynId = -1;
          c.groundVy = 0;
          c.canCoyote = false;
        }
        b.grounded = false;
      }
    }
  }

  /** The body walked off its support. */
  private leaveGround(b: CharacterBody, c: Ctl): void {
    c.canCoyote = true;
    b.airTime = 0;
    if (c.groundVy > 0 && b.vel.y < c.groundVy) b.vel.y = c.groundVy;
    c.groundVy = 0;
    b.groundDynId = -1;
    c.onCollider = false;
  }

  private acceptGround(b: CharacterBody, c: Ctl): void {
    const ref = this.gRef;
    const gn = b.groundNormal;
    gn.x = this.gNormal.x; gn.y = this.gNormal.y; gn.z = this.gNormal.z;
    b.groundSurface = this.gSurface;
    if (ref >= 0) {
      const d = this.candDyn[ref];
      c.onCollider = true;
      if (d) {
        b.groundDynId = d.id;
        c.groundVy = d.vy;
      } else {
        b.groundDynId = -1;
        c.groundVy = 0;
      }
    } else {
      c.onCollider = false;
      b.groundDynId = -1;
      c.groundVy = 0;
    }
  }

  /**
   * Push the body out of everything it overlaps.
   * (prevX, prevY, prevZ) is the feet position before this sub-move: a body that was above a top
   * lands on it, one that was below a bottom bumps its head, anything else is a wall (or a step).
   */
  private resolve(
    b: CharacterBody, c: Ctl, prevX: number, prevY: number, prevZ: number,
    wasGrounded: boolean, tickDt: number, skim: boolean,
  ): void {
    const pos = b.pos, vel = b.vel, stats = b.stats;
    const R = b.radius, H = b.height;
    const world = this.col.world;
    const stepLimit = wasGrounded || (c.canCoyote && b.airTime <= COYOTE_TIME) ? stats.stepHeight : Math.min(stats.stepHeight, AIR_STEP);
    const cosSlope = Math.cos(stats.maxSlope);
    const n = this.cn;
    const candDyn = this.candDyn;
    let settled = false;

    for (let iter = 0; iter < RESOLVE_ITERS; iter++) {
      let moved = false;
      let wallI = -1, wallDepth = 1e-6, wallX = 0, wallZ = 0;

      for (let i = 0; i < n; i++) {
        const kind = this.cKind[i];
        if (kind === KIND_SPHERE) {
          if (this.resolveSphere(b, c, i, cosSlope)) moved = true;
          continue;
        }
        const top = this.cTop[i], bot = this.cBot[i];
        if (pos.y >= top - 1e-4 || pos.y + H <= bot + 1e-4) continue;
        const depth = this.hDepth(i, pos.x, pos.z, R);
        if (depth <= 1e-5) continue;
        const pushX = this.hx, pushZ = this.hz; // keep: the headroom test below reuses the scratch

        const d = candDyn[i];
        const dvy = d ? d.vy : 0;
        const rise = dvy > 0 ? dvy * tickDt * 2 : 0;
        const up = top - pos.y;

        // came down onto the top (or a rising top came up under the feet)
        if (prevY >= top - 0.01 - rise) {
          if (d && up > 1e-3 && !this.headroom(b, i, top)) {
            // lifting the body would drive its head into something: slip off the side instead
            if (this.slipOff(b, i)) moved = true;
            continue;
          }
          pos.y = top;
          moved = true;
          continue;
        }
        // low enough to step onto
        if (up <= stepLimit + rise && this.headroom(b, i, top)) {
          if (wasGrounded && up > 0.05) c.stepOffset = Math.max(-0.9, c.stepOffset - up);
          pos.y = top;
          moved = true;
          continue;
        }
        // came up under the bottom
        const sink = dvy < 0 ? -dvy * tickDt * 2 : 0;
        if (depth > HEAD_NUDGE && prevY + H <= bot + 0.01 + sink) {
          pos.y = bot - H;
          if (vel.y > 0) {
            if (vel.y > this.impact) this.impact = vel.y;
            vel.y = 0;
          }
          c.jumpRising = false;
          moved = true;
          continue;
        }
        // embedded (a collider appeared around the body): leave by the shortest way
        if (up < depth && this.headroom(b, i, top)) {
          pos.y = top;
          moved = true;
          continue;
        }
        if (depth > wallDepth) { wallDepth = depth; wallI = i; wallX = pushX; wallZ = pushZ; }
      }

      if (!moved && wallI >= 0) {
        // deepest wall first, so the seam between two flush colliders never catches
        const push = wallDepth + SKIN;
        pos.x += wallX * push; pos.z += wallZ * push;
        const vn = vel.x * wallX + vel.z * wallZ;
        if (vn < 0) {
          if (-vn > this.impact) this.impact = -vn;
          vel.x -= vn * wallX; vel.z -= vn * wallZ;
        }
        c.wallTime = 0.2;
        moved = true;
      }

      // ---- terrain ----
      this.keepInside(pos); // the edge of the world is a wall nothing pushes through
      let h = world.heightAt(pos.x, pos.z);
      let onWater = false;
      if (skim) {
        const f = world.fluidAt(pos.x, pos.z, this.fs);
        if (f !== null && (f.kind === FluidKind.Water || f.kind === FluidKind.Spring) && f.level > h) { h = f.level; onWater = true; }
      }
      if (pos.y < h - 1e-6) {
        if (onWater) {
          pos.y = h;
        } else {
          const tn = world.normalAt(pos.x, pos.z, this.tn);
          const nh = Math.hypot(tn.x, tn.z);
          const steep = tn.y < cosSlope;
          if (nh > 1e-6 && (steep || (h > prevY + 1e-4 && !this.headroom(b, -1, h)))) {
            // Too steep to stand on, or rising ground under an overhang with no room to be lifted
            // any higher: the ground pushes back like a wall, and on a steep face the body slides
            // down it.
            const ux = tn.x / nh, uz = tn.z / nh;
            let push = Math.min((h - pos.y) * tn.y / nh, 2 * SUB_MOVE) + SKIN;
            if (wasGrounded) {
              // A walker that steps into the foot of such a rise is simply put back where it
              // stood, so it comes to rest instead of being bounced off.
              const into = (prevX - pos.x) * ux + (prevZ - pos.z) * uz;
              if (into > 0 && into < push) push = into;
            }
            pos.x += ux * push; pos.z += uz * push;
            const vh = vel.x * ux + vel.z * uz;
            if (vh < 0) {
              if (steep && tn.y < 0.35 && -vh > this.impact) this.impact = -vh;
              vel.x -= vh * ux; vel.z -= vh * uz;
            }
            if (steep) {
              const vn = vel.x * tn.x + vel.y * tn.y + vel.z * tn.z;
              if (vn < 0) { vel.x -= vn * tn.x; vel.y -= vn * tn.y; vel.z -= vn * tn.z; }
              c.steepTime = 0.1;
              c.steepX = ux; c.steepZ = uz;
            }
            c.wallTime = 0.2;
            this.keepInside(pos);
            const h2 = world.heightAt(pos.x, pos.z);
            if (pos.y < h2 && (steep || this.headroom(b, -1, h2))) pos.y = h2;
          } else {
            pos.y = h;
          }
        }
        moved = true;
      }
      if (!moved) { settled = true; break; }
    }

    if (!settled) {
      // The pushes kept fighting each other. If a construct has pinned the body against something
      // that does not give way, leave it by another exit.
      this.escape(b);
      // Caught in a narrowing gap between surfaces that push against each other: rather than be
      // squeezed in deeper, the body stays where this move started.
      const pen = this.overlapAt(b, pos.x, pos.y, pos.z);
      if (pen > WEDGE_TOL && pen > this.overlapAt(b, prevX, prevY, prevZ) + 1e-4) {
        const mx = pos.x - prevX, mz = pos.z - prevZ;
        const ml = Math.hypot(mx, mz);
        if (ml > 1e-9) {
          const vn = (vel.x * mx + vel.z * mz) / ml;
          if (vn > 0) { vel.x -= vn * mx / ml; vel.z -= vn * mz / ml; }
        }
        if (pos.y < prevY && vel.y < 0) vel.y = 0;
        pos.x = prevX; pos.y = prevY; pos.z = prevZ;
        c.wallTime = 0.2;
      }
      // and whatever happened, never end a move under the terrain
      this.keepInside(pos);
      const h = world.heightAt(pos.x, pos.z);
      if (pos.y < h) pos.y = h;
    }
  }

  /** Deepest overlap between the body, placed with its feet at (x, y, z), and any collider. */
  private overlapAt(b: CharacterBody, x: number, y: number, z: number): number {
    const R = b.radius, H = b.height;
    let worst = 0;
    for (let i = 0; i < this.cn; i++) {
      let depth: number;
      if (this.cKind[i] === KIND_SPHERE) {
        const s = this.cand[i] as { x: number; y: number; z: number; r: number };
        const lo = y + R, hi = y + H - R;
        const segY = hi <= lo ? y + H * 0.5 : s.y < lo ? lo : s.y > hi ? hi : s.y;
        depth = s.r + R - Math.hypot(x - s.x, segY - s.y, z - s.z);
      } else {
        if (y >= this.cTop[i] - 1e-3 || y + H <= this.cBot[i] + 1e-3) continue;
        depth = this.hDepth(i, x, z, R);
      }
      if (depth > worst) worst = depth;
    }
    return worst;
  }

  private keepInside(p: Vec3): void {
    const half = this.half;
    if (p.x < -half) p.x = -half; else if (p.x > half) p.x = half;
    if (p.z < -half) p.z = -half; else if (p.z > half) p.z = half;
  }

  /**
   * A dynamic collider still overlaps the body after the solver gave up: it appeared around a body
   * that has a wall, a cliff or the edge of the world at its back. Move the body to the nearest
   * exit that is actually free: one of the collider's other sides, or its top.
   */
  private escape(b: CharacterBody): void {
    const pos = b.pos, R = b.radius, H = b.height;
    const n = this.cn;
    let di = -1, deepest = ESCAPE_DEPTH;
    for (let i = 0; i < n; i++) {
      if (!this.candDyn[i] || this.cKind[i] === KIND_SPHERE) continue;
      if (pos.y >= this.cTop[i] - 1e-3 || pos.y + H <= this.cBot[i] + 1e-3) continue;
      const depth = this.hDepth(i, pos.x, pos.z, R);
      if (depth > deepest) { deepest = depth; di = i; }
    }
    if (di < 0) return;

    this.exitDist = Infinity;
    this.tryExit(b, pos.x, this.cTop[di], pos.z, this.cTop[di] - pos.y);
    this.sideExits(b, di);
    if (this.exitDist === Infinity) return;
    pos.x = this.exitX; pos.z = this.exitZ;
    if (this.exitY > pos.y) {
      pos.y = this.exitY;
      if (b.vel.y < 0) b.vel.y = 0;
    }
  }

  /** Offer tryExit the spots just clear of each side of box / cylinder candidate `di`, at the body's height. */
  private sideExits(b: CharacterBody, di: number): void {
    const pos = b.pos;
    const s = this.cand[di];
    const out = b.radius + 2 * SKIN;
    const dx = pos.x - s.x, dz = pos.z - s.z;
    if (s.kind === 'box') {
      const cs = this.cCos[di], sn = this.cSin[di];
      const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
      for (let k = 0; k < 4; k++) {
        const ex = k === 0 ? s.hx + out : k === 1 ? -s.hx - out : lx;
        const ez = k === 2 ? s.hz + out : k === 3 ? -s.hz - out : lz;
        this.tryExit(b, s.x + ex * cs + ez * sn, pos.y, s.z - ex * sn + ez * cs, Math.abs(ex - lx) + Math.abs(ez - lz));
      }
    } else if (s.kind === 'cyl') {
      const d = Math.hypot(dx, dz);
      const ux = d > 1e-6 ? dx / d : 1, uz = d > 1e-6 ? dz / d : 0;
      const rr = s.r + out;
      for (let k = 0; k < 4; k++) {
        // straight out, to either side, and through to the far side
        const ax = k === 0 ? ux : k === 1 ? -uz : k === 2 ? uz : -ux;
        const az = k === 0 ? uz : k === 1 ? ux : k === 2 ? -ux : -uz;
        const x = s.x + ax * rr, z = s.z + az * rr;
        this.tryExit(b, x, pos.y, z, Math.hypot(x - pos.x, z - pos.z));
      }
    }
  }

  /** Remember (x, y, z) as the exit to take if the body fits there and it is nearer than the best so far. */
  private tryExit(b: CharacterBody, x: number, y: number, z: number, dist: number): void {
    if (dist >= this.exitDist) return;
    const half = this.half;
    if (x < -half || x > half || z < -half || z > half) return;
    const h = this.col.world.heightAt(x, z);
    if (h > y + b.stats.stepHeight) return;
    if (h > y) y = h;
    if (this.overlapAt(b, x, y, z) > 1e-3) return;
    this.exitDist = dist; this.exitX = x; this.exitY = y; this.exitZ = z;
  }

  /** Capsule against a sphere collider. Returns true if the body was moved. */
  private resolveSphere(b: CharacterBody, c: Ctl, i: number, cosSlope: number): boolean {
    const s = this.cand[i] as { x: number; y: number; z: number; r: number };
    const pos = b.pos, vel = b.vel, R = b.radius, H = b.height;
    const lo = pos.y + R, hi = pos.y + H - R;
    const segY = hi <= lo ? pos.y + H * 0.5 : s.y < lo ? lo : s.y > hi ? hi : s.y;
    const dx = pos.x - s.x, dy = segY - s.y, dz = pos.z - s.z;
    const rr = s.r + R;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= rr * rr - 1e-9) return false;
    const d = Math.sqrt(d2);
    if (d < 1e-6) {
      pos.y = s.y + rr - R;
      return true;
    }
    const nx = dx / d, ny = dy / d, nz = dz / d;
    if (ny >= cosSlope) {
      // resting on top: correct straight up so the body does not creep sideways
      const dh2 = dx * dx + dz * dz;
      const y = s.y + Math.sqrt(Math.max(0, rr * rr - dh2)) - R + 1e-6;
      if (this.headroom(b, -1, y)) {
        pos.y = y;
        return true;
      }
      // no room to stand up there: it pushes the body off like any other part of the sphere
    }
    const push = rr - d + SKIN;
    pos.x += nx * push; pos.y += ny * push; pos.z += nz * push;
    const vn = vel.x * nx + vel.y * ny + vel.z * nz;
    if (vn < 0) {
      if (ny < 0.5 && -vn > this.impact) this.impact = -vn;
      vel.x -= vn * nx; vel.y -= vn * ny; vel.z -= vn * nz;
      if (ny < 0) c.jumpRising = false;
    }
    if (Math.abs(ny) < 0.7) c.wallTime = 0.2;
    return true;
  }

  /** True if nothing would be overhead after stepping up onto candidate `skip` at height `newY`. */
  private headroom(b: CharacterBody, skip: number, newY: number): boolean {
    const p = b.pos, R = b.radius, H = b.height;
    const mid = p.y + H * 0.5, newHead = newY + H;
    for (let j = 0; j < this.cn; j++) {
      if (j === skip || this.cKind[j] === KIND_SPHERE) continue;
      const bot = this.cBot[j];
      if (bot < mid || bot >= newHead - 1e-4) continue;
      if (this.hDepth(j, p.x, p.z, R) > HEADROOM_TOL) return false;
    }
    return true;
  }

  /**
   * Look for support within `snap` below the feet. On success the feet are placed on it and
   * gRef / gNormal / gSurface describe it.
   */
  private probe(b: CharacterBody, snap: number, wasGrounded: boolean, skim: boolean, wedged: boolean): boolean {
    const pos = b.pos, R = b.radius;
    const world = this.col.world;
    let lo = pos.y - snap;
    const hi = pos.y + 0.02;
    const cosSlope = wedged ? -1 : Math.cos(b.stats.maxSlope + (wasGrounded ? SLOPE_GRACE : 0));
    let best = -Infinity;
    let ref = GROUND_NONE;

    let h = world.heightAt(pos.x, pos.z);
    let onWater = false;
    if (skim) {
      const f = world.fluidAt(pos.x, pos.z, this.fs);
      if (f !== null && (f.kind === FluidKind.Water || f.kind === FluidKind.Spring) && f.level > h) { h = f.level; onWater = true; }
    }
    if (h >= lo) {
      if (onWater) {
        best = h; ref = GROUND_TERRAIN;
        this.gNormal.x = 0; this.gNormal.y = 1; this.gNormal.z = 0;
      } else {
        const tn = world.normalAt(pos.x, pos.z, this.tn);
        if (tn.y >= cosSlope) {
          best = h; ref = GROUND_TERRAIN;
          this.gNormal.x = tn.x; this.gNormal.y = tn.y; this.gNormal.z = tn.z;
        }
      }
      // nothing below the terrain surface can be stood on
      if (h > lo) lo = h;
    }

    const n = this.cn;
    for (let i = 0; i < n; i++) {
      if (this.cKind[i] === KIND_SPHERE) {
        const s = this.cand[i] as { x: number; y: number; z: number; r: number };
        const dx = pos.x - s.x, dz = pos.z - s.z;
        const rr = s.r + R;
        const dh2 = dx * dx + dz * dz;
        if (dh2 >= rr * rr) continue;
        const ny = Math.sqrt(rr * rr - dh2) / rr;
        if (ny < cosSlope) continue;
        const rest = s.y + ny * rr - R;
        if (rest < lo || rest > hi || rest <= best) continue;
        best = rest; ref = i;
        const dh = Math.sqrt(dh2);
        const nh = Math.sqrt(1 - ny * ny);
        this.gNormal.x = dh > 1e-9 ? (dx / dh) * nh : 0; this.gNormal.y = ny; this.gNormal.z = dh > 1e-9 ? (dz / dh) * nh : 0;
        continue;
      }
      const top = this.cTop[i];
      if (top < lo || top > hi || top <= best) continue;
      if (this.hDepth(i, pos.x, pos.z, R) <= 1e-4) continue;
      best = top; ref = i;
      this.gNormal.x = 0; this.gNormal.y = 1; this.gNormal.z = 0;
    }

    if (ref === GROUND_NONE) return false;
    pos.y = best;
    this.gRef = ref;
    this.gSurface = ref >= 0 ? this.cand[ref].mat : world.surfaceAt(pos.x, pos.z);
    return true;
  }
}

/** Convenience for tests and bots: a neutral input. */
export const makeMoveInput = (): MoveInput => ({
  moveX: 0, moveY: 0, yaw: 0, pitch: 0, jump: false, jumpPressed: false, crouch: false, sprint: false,
});

/** A fresh copy of the default stats. */
export const makeMoveStats = (): MoveStats => ({ ...DEFAULT_MOVE_STATS });
