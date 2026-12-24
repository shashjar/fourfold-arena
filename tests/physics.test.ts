import { describe, expect, it } from 'vitest';
import { v3, type Vec3 } from '../src/core/math';
import { FluidKind, Surface, type Collider, type FluidSample, type IWorldQuery, type WorldData } from '../src/world/api';
import {
  CharacterController, CollisionWorld, DEFAULT_MOVE_STATS, MoveMode, PLAYER_EYE, PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT,
  makeMoveInput, makeRayHit,
  type CharacterBody, type DynamicCollider, type MoveInput,
} from '../src/sim/physics';

// ---------------------------------------------------------------------------
// Test world
// ---------------------------------------------------------------------------

interface WorldOpts {
  height?: (x: number, z: number) => number;
  surface?: (x: number, z: number) => Surface;
  fluid?: (x: number, z: number) => { kind: FluidKind; level: number } | null;
  size?: number;
  maxHeight?: number;
}

function makeWorld(o: WorldOpts = {}): IWorldQuery {
  const size = o.size ?? 800;
  const half = size / 2;
  const height = o.height ?? (() => 0);
  const heightAt = (x: number, z: number): number => (x < -half || x > half || z < -half || z > half ? -30 : height(x, z));
  const data = { size, cell: 1, res: size + 1, maxHeight: o.maxHeight ?? 60, fluidBodies: [] } as unknown as WorldData;
  const tmp: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
  return {
    data,
    heightAt,
    normalAt(x, z, out = v3()) {
      const e = 0.25;
      const dx = heightAt(x + e, z) - heightAt(x - e, z);
      const dz = heightAt(x, z + e) - heightAt(x, z - e);
      const l = Math.hypot(dx, 2 * e, dz);
      out.x = -dx / l; out.y = (2 * e) / l; out.z = -dz / l;
      return out;
    },
    slopeAt(x, z) {
      const e = 0.25;
      return Math.atan(Math.hypot((heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e), (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e)));
    },
    surfaceAt: (x, z) => (o.surface ? o.surface(x, z) : Surface.Grass),
    regionAt: () => 0,
    fluidAt(x, z, out = tmp) {
      const f = o.fluid ? o.fluid(x, z) : null;
      if (!f) return null;
      const depth = f.level - heightAt(x, z);
      if (depth <= 0) return null;
      out.kind = f.kind; out.level = f.level; out.depth = depth; out.bodyId = 1;
      return out;
    },
    distanceToWater: () => -1,
    inBounds: (x, z) => x >= -half && x <= half && z >= -half && z <= half,
    placeNameAt: () => '',
  };
}

const box = (x: number, y: number, z: number, hx: number, hy: number, hz: number, yaw = 0, mat: Surface = Surface.Stone): Collider =>
  ({ kind: 'box', x, y, z, hx, hy, hz, yaw, mat });
const cyl = (x: number, y: number, z: number, r: number, h: number, mat: Surface = Surface.Stone): Collider =>
  ({ kind: 'cyl', x, y, z, r, h, mat });
const sphere = (x: number, y: number, z: number, r: number, mat: Surface = Surface.Rock): Collider =>
  ({ kind: 'sphere', x, y, z, r, mat });

const DT = 1 / 60;

interface Rig {
  world: IWorldQuery;
  col: CollisionWorld;
  ctl: CharacterController;
  body: CharacterBody;
  input: MoveInput;
  /** Step `n` times; `each` runs before every step. */
  run(n: number, each?: (i: number) => void, dt?: number): void;
  settle(): void;
}

function rig(o: WorldOpts = {}, colliders: Collider[] = [], at: Vec3 = v3(0, 0, 0)): Rig {
  const world = makeWorld(o);
  const col = new CollisionWorld(world, colliders);
  const ctl = new CharacterController(col);
  const body = ctl.createBody(at, 0);
  const input = makeMoveInput();
  const r: Rig = {
    world, col, ctl, body, input,
    run(n, each, dt = DT) {
      for (let i = 0; i < n; i++) {
        if (each) each(i);
        ctl.step(body, input, dt);
        input.jumpPressed = false;
      }
    },
    settle() { ctl.teleport(body, body.pos, true); r.run(3); },
  };
  return r;
}

const hspeed = (b: CharacterBody): number => Math.hypot(b.vel.x, b.vel.z);

/** How far the body's cylinder reaches into a box or upright cylinder (0 when clear or merely standing on it). */
function overlap(b: CharacterBody, c: Collider): number {
  const dx = b.pos.x - c.x, dz = b.pos.z - c.z;
  if (c.kind === 'box') {
    if (b.pos.y >= c.y + c.hy - 1e-6 || b.pos.y + b.height <= c.y - c.hy + 1e-6) return 0;
    const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
    const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
    return Math.max(0, b.radius - Math.hypot(Math.max(0, Math.abs(lx) - c.hx), Math.max(0, Math.abs(lz) - c.hz)));
  }
  if (c.kind === 'cyl') {
    if (b.pos.y >= c.y + c.h - 1e-6 || b.pos.y + b.height <= c.y + 1e-6) return 0;
    return Math.max(0, b.radius + c.r - Math.hypot(dx, dz));
  }
  return 0;
}
const press = (r: Rig): void => { r.input.jump = true; r.input.jumpPressed = true; };

// ---------------------------------------------------------------------------
// Ground movement
// ---------------------------------------------------------------------------

describe('ground movement', () => {
  it('rests on flat ground without jitter', () => {
    const r = rig({}, [], v3(3, 2, -4));
    r.run(120);
    expect(r.body.grounded).toBe(true);
    const y0 = r.body.pos.y;
    expect(y0).toBeCloseTo(0, 6);
    let maxDev = 0, events = 0;
    r.run(300, () => {
      maxDev = Math.max(maxDev, Math.abs(r.body.pos.y - y0), Math.abs(r.body.pos.x - 3), Math.abs(r.body.pos.z + 4));
      if (r.body.events.landed || r.body.events.footstep) events++;
    });
    expect(maxDev).toBe(0);
    expect(events).toBe(0);
    expect(r.body.vel).toEqual({ x: 0, y: 0, z: 0 });
    expect(r.body.airTime).toBe(0);
  });

  it('rests on bumpy terrain without sliding', () => {
    const r = rig({ height: (x, z) => Math.sin(x * 0.3) * 1.5 + Math.cos(z * 0.2) * 1.2 }, [], v3(2.2, 5, 1.3));
    r.run(200);
    const p = { ...r.body.pos };
    r.run(200);
    expect(r.body.grounded).toBe(true);
    expect(Math.hypot(r.body.pos.x - p.x, r.body.pos.y - p.y, r.body.pos.z - p.z)).toBe(0);
  });

  it('reaches walk speed quickly and stops quickly', () => {
    const r = rig();
    r.settle();
    r.input.moveY = 1;
    r.run(9); // 0.15 s
    expect(hspeed(r.body)).toBeCloseTo(DEFAULT_MOVE_STATS.walkSpeed, 5);
    expect(r.body.vel.z).toBeLessThan(0); // yaw 0 looks down -Z
    r.run(60);
    expect(hspeed(r.body)).toBeCloseTo(DEFAULT_MOVE_STATS.walkSpeed, 5);
    const z = r.body.pos.z;
    r.input.moveY = 0;
    r.run(15); // 0.25 s
    expect(hspeed(r.body)).toBe(0);
    expect(Math.abs(r.body.pos.z - z)).toBeLessThan(0.6);
  });

  it('moves relative to yaw and normalises diagonal input', () => {
    const r = rig();
    r.settle();
    r.input.yaw = Math.PI / 2; // turned left: forward is -X
    r.input.moveY = 1; r.input.moveX = 1;
    r.run(60);
    expect(hspeed(r.body)).toBeCloseTo(DEFAULT_MOVE_STATS.walkSpeed, 4);
    expect(r.body.vel.x).toBeLessThan(-3);
    expect(r.body.vel.z).toBeLessThan(-3); // strafing right while facing -X moves toward -Z
  });

  it('reverses direction without sliding like ice', () => {
    const r = rig();
    r.settle();
    r.input.moveY = 1;
    r.run(40);
    r.input.moveY = -1;
    r.run(12); // 0.2 s
    expect(r.body.vel.z).toBeCloseTo(DEFAULT_MOVE_STATS.walkSpeed, 4);
  });

  it('sprints and crouch-walks at their own speeds', () => {
    const r = rig();
    r.settle();
    r.input.moveY = 1; r.input.sprint = true;
    r.run(60);
    expect(hspeed(r.body)).toBeCloseTo(DEFAULT_MOVE_STATS.sprintSpeed, 4);
    expect(r.body.sprinting).toBe(true);
    r.input.sprint = false; r.input.moveY = 0;
    r.run(40);
    r.input.crouch = true; r.input.moveY = 1;
    r.run(60);
    expect(r.body.crouching).toBe(true);
    expect(r.body.sliding).toBe(false);
    expect(r.body.height).toBeCloseTo(PLAYER_CROUCH_HEIGHT, 6);
    expect(hspeed(r.body)).toBeCloseTo(DEFAULT_MOVE_STATS.crouchSpeed, 4);
  });

  it('has low traction on ice and is slowed by mud', () => {
    const ice = rig({ surface: () => Surface.Ice });
    ice.settle();
    ice.input.moveY = 1;
    ice.run(9);
    const iceSpeed = hspeed(ice.body);
    expect(iceSpeed).toBeGreaterThan(0.8);
    expect(iceSpeed).toBeLessThan(2.2); // ~15% of normal acceleration
    ice.run(120);
    expect(hspeed(ice.body)).toBeCloseTo(DEFAULT_MOVE_STATS.walkSpeed, 3);
    const z = ice.body.pos.z;
    ice.input.moveY = 0;
    ice.run(30);
    expect(hspeed(ice.body)).toBeGreaterThan(1); // still gliding after half a second
    ice.run(200);
    expect(hspeed(ice.body)).toBe(0);
    expect(Math.abs(ice.body.pos.z - z)).toBeGreaterThan(2);

    const mud = rig({ surface: () => Surface.Mud });
    mud.settle();
    mud.input.moveY = 1;
    mud.run(60);
    expect(hspeed(mud.body)).toBeCloseTo(DEFAULT_MOVE_STATS.walkSpeed * 0.6, 4);

    const chilled = rig();
    chilled.settle();
    chilled.body.stats.speedMul = 0.5;
    chilled.input.moveY = 1;
    chilled.run(60);
    expect(hspeed(chilled.body)).toBeCloseTo(DEFAULT_MOVE_STATS.walkSpeed * 0.5, 4);
  });

  it('emits footsteps by distance walked', () => {
    const r = rig();
    r.settle();
    r.input.moveY = 1;
    let steps = 0;
    r.run(240, () => { if (r.body.events.footstep) steps++; });
    // ~22 m walked in 4 s at a 2.1 m stride
    expect(steps).toBeGreaterThanOrEqual(9);
    expect(steps).toBeLessThanOrEqual(11);
  });

  it('is stable and equally fast at 30 Hz', () => {
    const a = rig({ height: (x, z) => Math.sin(x * 0.2) * 2 + Math.sin(z * 0.15) * 2 });
    const b = rig({ height: (x, z) => Math.sin(x * 0.2) * 2 + Math.sin(z * 0.15) * 2 });
    a.settle(); b.settle();
    a.input.moveY = 1; b.input.moveY = 1;
    a.run(240, undefined, 1 / 60);
    b.run(120, undefined, 1 / 30);
    expect(a.body.grounded).toBe(true);
    expect(b.body.grounded).toBe(true);
    expect(Math.abs(a.body.pos.z - b.body.pos.z)).toBeLessThan(0.25);
    expect(b.body.pos.y).toBeCloseTo(b.world.heightAt(b.body.pos.x, b.body.pos.z), 6);
  });
});

// ---------------------------------------------------------------------------
// Jumping
// ---------------------------------------------------------------------------

describe('jumping', () => {
  const apexOf = (r: Rig, steps = 120, dt = DT): number => {
    let apex = -Infinity;
    r.run(steps, () => { apex = Math.max(apex, r.body.pos.y); }, dt);
    return Math.max(apex, r.body.pos.y);
  };

  it('reaches jumpSpeed² / 2g and lands with the matching speed', () => {
    const s = DEFAULT_MOVE_STATS;
    const expected = (s.jumpSpeed * s.jumpSpeed) / (2 * s.gravity);
    for (const dt of [1 / 60, 1 / 30]) {
      const r = rig();
      r.settle();
      press(r);
      let apex = 0, jumped = 0, landed = 0, landSpeed = 0;
      r.run(Math.round(1.2 / dt), () => {
        apex = Math.max(apex, r.body.pos.y);
        if (r.body.events.jumped) jumped++;
        if (r.body.events.landed) { landed++; landSpeed = r.body.events.landSpeed; }
      }, dt);
      expect(apex).toBeGreaterThan(expected * 0.97);
      expect(apex).toBeLessThan(expected * 1.01);
      expect(jumped).toBe(1);
      expect(landed).toBe(1);
      expect(landSpeed).toBeGreaterThan(s.jumpSpeed * 0.9);
      expect(landSpeed).toBeLessThan(s.jumpSpeed * 1.1);
      expect(r.body.grounded).toBe(true);
    }
  });

  it('cuts the jump short when the key is released early', () => {
    const r = rig();
    r.settle();
    press(r);
    r.run(4);
    r.input.jump = false;
    const apex = apexOf(r);
    const full = (7.6 * 7.6) / 44;
    expect(apex).toBeGreaterThan(0.4);
    expect(apex).toBeLessThan(full * 0.75);
  });

  it('allows a late jump just after walking off a ledge (coyote time)', () => {
    const mk = (): Rig => {
      const r = rig({}, [box(0, 2, 0, 5, 2, 5)], v3(0, 4, 0));
      r.settle();
      r.input.moveY = 1;
      let guard = 0;
      while (r.body.grounded && guard++ < 400) r.run(1);
      expect(r.body.grounded).toBe(false);
      expect(r.body.pos.y).toBeLessThanOrEqual(4);
      return r;
    };
    const early = mk();
    early.run(5); // 0.083 s after leaving the edge (0.1 s airborne in all)
    press(early);
    early.run(1);
    expect(early.body.events.jumped).toBe(true);
    expect(early.body.vel.y).toBeGreaterThan(6);

    const late = mk();
    late.run(12); // 0.2 s: too late
    press(late);
    late.run(1);
    expect(late.body.events.jumped).toBe(false);
    expect(late.body.vel.y).toBeLessThan(0);
  });

  it('buffers a jump pressed just before landing', () => {
    const r = rig({}, [], v3(0, 3, 0));
    let guard = 0;
    while (r.body.pos.y > 0.35 && guard++ < 200) r.run(1);
    expect(r.body.grounded).toBe(false);
    press(r); // ~0.05 s before touching down
    let jumped = false, landed = false;
    r.run(12, () => { jumped ||= r.body.events.jumped; landed ||= r.body.events.landed; });
    expect(landed).toBe(true);
    expect(jumped).toBe(true);
    expect(r.body.vel.y).toBeGreaterThan(3);

    // pressed far too early: nothing happens on landing
    const r2 = rig({}, [], v3(0, 6, 0));
    r2.run(5);
    press(r2);
    r2.run(3);
    r2.input.jump = false;
    let jumped2 = false;
    r2.run(120, () => { jumped2 ||= r2.body.events.jumped; });
    expect(jumped2).toBe(false);
    expect(r2.body.grounded).toBe(true);
  });

  it('gives extra jumps in the air only when the stats allow them', () => {
    const r = rig();
    r.settle();
    press(r);
    r.run(20);
    r.input.jump = false;
    r.run(2);
    press(r);
    r.run(1);
    expect(r.body.events.airJumped).toBe(false);

    const d = rig();
    d.body.stats.airJumps = 1;
    d.settle();
    press(d);
    d.run(25);
    d.input.jump = false;
    d.run(2);
    press(d);
    d.run(1);
    expect(d.body.events.airJumped).toBe(true);
    expect(d.body.vel.y).toBeGreaterThan(DEFAULT_MOVE_STATS.airJumpSpeed - 0.5);
    expect(d.body.airJumpsUsed).toBe(1);
    d.input.jump = false;
    d.run(3);
    press(d);
    d.run(1);
    expect(d.body.events.airJumped).toBe(false); // only one
    d.run(200);
    expect(d.body.grounded).toBe(true);
    expect(d.body.airJumpsUsed).toBe(0);
  });

  it('keeps momentum in the air and steers without gaining speed', () => {
    const r = rig({}, [], v3(0, 30, 0));
    r.body.vel.z = -20; // knocked forward
    r.input.moveY = 1;
    r.run(30);
    expect(hspeed(r.body)).toBeCloseTo(20, 3); // forward input neither clamps nor adds
    r.input.moveY = 0; r.input.moveX = 1;
    r.run(30);
    expect(hspeed(r.body)).toBeCloseTo(20, 3);
    expect(r.body.vel.x).toBeGreaterThan(4); // but it does steer

    // from rest, air control accelerates up to airMaxSpeed
    const s = rig({}, [], v3(0, 30, 0));
    s.input.moveY = 1;
    s.run(40);
    expect(hspeed(s.body)).toBeCloseTo(DEFAULT_MOVE_STATS.airMaxSpeed, 4);
  });
});

// ---------------------------------------------------------------------------
// Colliders
// ---------------------------------------------------------------------------

describe('colliders', () => {
  it('does not tunnel through a 0.5 m wall at 40 m/s', () => {
    for (const dt of [1 / 60, 1 / 30]) {
      for (const yaw of [0, 0.5]) {
        const r = rig({}, [box(0, 2, -10, 60, 2, 0.25, yaw)], v3(0, 0, 0));
        r.settle();
        r.body.vel.z = -40;
        let impact = 0;
        r.run(Math.round(0.8 / dt), () => { r.body.vel.z = Math.min(r.body.vel.z, -40 * Math.cos(yaw)); impact = Math.max(impact, r.body.events.wallImpact); }, dt);
        // still on the near side of the wall plane
        const side = (r.body.pos.x - 0) * Math.sin(yaw) + (r.body.pos.z + 10) * Math.cos(yaw);
        expect(side).toBeGreaterThan(0.25 + 0.39);
        expect(impact).toBeGreaterThan(15);
      }
    }
    // a dash too
    const d = rig({}, [box(0, 2, -10, 6, 2, 0.25)], v3(0, 0, 0));
    d.settle();
    d.body.vel.z = -40;
    d.ctl.setMode(d.body, MoveMode.Dash, 0.6);
    d.run(60);
    expect(d.body.pos.z).toBeGreaterThan(-10 + 0.25 + 0.39);
    expect(d.body.pos.z).toBeLessThan(-9.3);
  });

  it('does not tunnel into the ground at terminal velocity', () => {
    const r = rig({ height: (x) => x * 0.2 }, [], v3(0, 400, 0));
    let land = 0;
    r.run(900, () => { land = Math.max(land, r.body.events.landSpeed); });
    expect(r.body.grounded).toBe(true);
    expect(r.body.pos.y).toBeCloseTo(r.world.heightAt(r.body.pos.x, r.body.pos.z), 6);
    expect(land).toBeGreaterThan(40);
  });

  it('steps up a 0.4 m ledge and is blocked by a 1.0 m ledge', () => {
    const low = rig({}, [box(0, 0.2, -6, 4, 0.2, 3)], v3(0, 0, 0));
    low.settle();
    low.input.moveY = 1;
    low.run(90);
    expect(low.body.pos.y).toBeCloseTo(0.4, 6);
    expect(low.body.grounded).toBe(true);
    expect(low.body.pos.z).toBeLessThan(-4);
    expect(hspeed(low.body)).toBeCloseTo(DEFAULT_MOVE_STATS.walkSpeed, 3); // no speed lost on the step

    const high = rig({}, [box(0, 0.5, -6, 4, 0.5, 3)], v3(0, 0, 0));
    high.settle();
    high.input.moveY = 1;
    high.run(90);
    expect(high.body.pos.y).toBe(0);
    expect(high.body.pos.z).toBeGreaterThan(-3 + 0.39);
    expect(high.body.pos.z).toBeLessThan(-2.5);
    expect(hspeed(high.body)).toBeLessThan(1.3);
  });

  it('climbs and descends stairs without leaving the ground', () => {
    const stairs: Collider[] = [];
    for (let i = 0; i < 8; i++) stairs.push(box(0, (i + 1) * 0.15, -3 - i * 0.35 - 3, 2, (i + 1) * 0.15, 3)); // 0.3 m risers
    const r = rig({}, stairs, v3(0, 0, 0));
    r.settle();
    r.input.moveY = 1;
    let air = 0, minSpeed = 99;
    r.run(100, (i) => { if (!r.body.grounded) air++; if (i > 10) minSpeed = Math.min(minSpeed, hspeed(r.body)); });
    expect(r.body.pos.y).toBeCloseTo(2.4, 6);
    expect(air).toBe(0);
    expect(minSpeed).toBeGreaterThan(DEFAULT_MOVE_STATS.walkSpeed - 0.01);
    // eye smoothing: the eye lags behind the feet right after a step, then catches up
    r.input.moveY = -1;
    let air2 = 0;
    r.run(120, () => { if (!r.body.grounded) air2++; });
    expect(r.body.pos.y).toBe(0);
    expect(air2).toBe(0);
    r.input.moveY = 0;
    r.run(60);
    expect(r.ctl.eyePosition(r.body).y).toBeCloseTo(PLAYER_EYE, 3);
  });

  it('slides along a wall made of several boxes without snagging', () => {
    const wall: Collider[] = [];
    for (let i = 0; i < 12; i++) wall.push(box(-1, 2, 2 - i * 2, 0.5, 2, 1));
    const r = rig({}, wall, v3(0.2, 0, 0));
    r.settle();
    r.input.yaw = 0.6; // walking forward-left into the wall on the left
    r.input.moveY = 1;
    let minSpeed = 99;
    r.run(200, (i) => { if (i > 20) minSpeed = Math.min(minSpeed, hspeed(r.body)); });
    expect(r.body.pos.x).toBeCloseTo(-0.5 + 0.4, 2);
    expect(r.body.pos.z).toBeLessThan(-12);
    // sliding speed stays steady along the whole wall (no hitch at any seam)
    const expected = DEFAULT_MOVE_STATS.walkSpeed * Math.cos(0.6);
    expect(minSpeed).toBeGreaterThan(expected - 0.5);
  });

  it('stands on box and cylinder tops and on a sphere', () => {
    const r = rig({}, [box(0, 1, 0, 1, 1, 1, 0.4, Surface.Wood), cyl(10, 0, 0, 0.8, 3, Surface.Bronze), sphere(20, 0, 0, 2)], v3(0, 5, 0));
    r.run(120);
    expect(r.body.grounded).toBe(true);
    expect(r.body.pos.y).toBeCloseTo(2, 6);
    expect(r.body.groundSurface).toBe(Surface.Wood);
    // standing on the very edge still counts
    r.ctl.teleport(r.body, v3(10 + 0.8 + 0.3, 6, 0));
    r.run(120);
    expect(r.body.grounded).toBe(true);
    expect(r.body.pos.y).toBeCloseTo(3, 6);
    expect(r.body.groundSurface).toBe(Surface.Bronze);
    // just past the edge falls to the ground
    r.ctl.teleport(r.body, v3(10 + 0.8 + 0.45, 6, 0));
    r.run(120);
    expect(r.body.pos.y).toBeCloseTo(0, 6);
    // on top of a sphere
    r.ctl.teleport(r.body, v3(20.2, 6, 0.1));
    r.run(200);
    expect(r.body.grounded).toBe(true);
    expect(r.body.pos.y).toBeGreaterThan(1.9);
    expect(r.body.pos.y).toBeLessThanOrEqual(2.001);
    expect(Math.hypot(r.body.pos.x - 20.2, r.body.pos.z - 0.1)).toBe(0); // no creep
    // on the steep flank of the sphere the body slides off
    r.ctl.teleport(r.body, v3(21.9, 6, 0));
    r.run(240);
    expect(r.body.pos.y).toBeCloseTo(0, 3);
    expect(r.body.pos.x).toBeGreaterThan(22.3);
  });

  it('bumps its head on a ceiling and cannot stand up under one', () => {
    const r = rig({}, [box(0, 2.5, 0, 3, 0.25, 3)], v3(0, 0, 0)); // underside at 2.25 m
    r.settle();
    press(r);
    let top = 0;
    r.run(60, () => { top = Math.max(top, r.body.pos.y + r.body.height); });
    expect(top).toBeLessThanOrEqual(2.25 + 1e-6);
    expect(top).toBeGreaterThan(2.2);
    expect(r.body.grounded).toBe(true);

    // crouch under a 1.4 m beam and try to stand
    const c = rig({}, [box(0, 1.65, -3, 3, 0.25, 1)], v3(0, 0, 0));
    c.settle();
    c.input.crouch = true;
    c.run(30);
    c.input.moveY = 1;
    c.run(64); // now under the beam
    expect(c.body.pos.z).toBeLessThan(-2.3);
    expect(c.body.pos.z).toBeGreaterThan(-3.7);
    c.input.crouch = false; c.input.moveY = 0;
    c.run(60);
    expect(c.body.crouching).toBe(true);
    expect(c.body.height).toBeLessThanOrEqual(1.4 + 1e-6);
    c.input.moveY = 1;
    c.run(60); // out the far side: stands up again
    expect(c.body.crouching).toBe(false);
    expect(c.body.height).toBeCloseTo(PLAYER_HEIGHT, 6);
  });

  it('does not step up where there is no headroom', () => {
    // a 0.4 m step under a slab whose underside is 2.0 m above the floor: 1.6 m of room, not enough to stand
    const r = rig({}, [box(0, 0.2, -6, 4, 0.2, 3), box(0, 2.25, -6, 4, 0.25, 3), box(-3, 1, -1, 0.2, 1, 4)], v3(0, 0, 0));
    r.settle();
    r.input.yaw = 0.3;
    r.input.moveY = 1;
    r.run(120);
    expect(r.body.pos.y).toBe(0);
    expect(r.body.pos.z).toBeCloseTo(-3 + 0.4, 2); // held at the face of the step
    expect(r.body.pos.x).toBeGreaterThan(-2.8 + 0.39); // and not shoved through the side wall
    // crouched it fits: 1.1 m tall under 1.6 m of room
    r.input.crouch = true;
    r.run(90);
    expect(r.body.pos.y).toBeCloseTo(0.4, 6);
    expect(r.body.pos.z).toBeLessThan(-4);
    expect(r.body.height).toBeCloseTo(PLAYER_CROUCH_HEIGHT, 6);
  });

  it('does not squeeze into a narrowing gap and can back out of it', () => {
    // two long walls closing like a funnel: the gap between their faces is 2.8 m at z = 0 and
    // shrinks by 0.2 m per metre, so it is exactly one body wide (0.8 m) at z = -10
    const walls = [box(-0.9, 2, -8, 0.3, 2, 8, -0.1), box(0.9, 2, -8, 0.3, 2, 8, 0.1)];
    for (const dt of [DT, 1 / 30]) {
      const r = rig({}, walls, v3(0, 0, 4));
      r.settle();
      r.input.moveY = 1;
      r.input.sprint = true;
      let worst = 0;
      r.run(Math.round(4 / dt), () => { worst = Math.max(worst, overlap(r.body, walls[0]), overlap(r.body, walls[1])); }, dt);
      expect(worst).toBeLessThan(0.03);
      expect(Math.abs(r.body.pos.x)).toBeLessThan(0.1); // still between the walls
      const stuckZ = r.body.pos.z;
      expect(stuckZ).toBeLessThan(-9.7);
      expect(stuckZ).toBeGreaterThan(-10.15);
      r.input.moveY = -1;
      r.run(Math.round(1 / dt), undefined, dt);
      expect(r.body.pos.z).toBeGreaterThan(stuckZ + 4);
    }
  });

  it('is stopped by rising ground under a low ceiling instead of being thrown aside', () => {
    // ground climbing towards -Z under a slab whose underside is at 2.3 m
    const slab = box(0, 2.4, -4, 12, 0.1, 4);
    const r = rig({ height: (_x, z) => (z < 0 ? -z * 0.3 : 0) }, [slab], v3(0.4, 0, 2));
    r.settle();
    r.input.yaw = 0.2;
    r.input.moveY = 1;
    let maxJump = 0, maxHead = 0;
    let px = r.body.pos.x, pz = r.body.pos.z;
    r.run(240, () => {
      maxJump = Math.max(maxJump, Math.hypot(r.body.pos.x - px, r.body.pos.z - pz));
      maxHead = Math.max(maxHead, r.body.pos.y + r.body.height);
      px = r.body.pos.x; pz = r.body.pos.z;
    });
    expect(maxJump).toBeLessThan(0.12); // never moved further in a step than walking does
    expect(maxHead).toBeLessThan(2.3 + 2e-4); // within the solver's 0.1 mm contact tolerance
    expect(r.body.pos.z).toBeGreaterThan(-(2.3 - PLAYER_HEIGHT) / 0.3 - 0.05); // where standing height runs out
    expect(r.body.pos.z).toBeLessThan(-1.2);
    expect(r.body.grounded).toBe(true);
    // crouching gets further, to where crouch height runs out
    r.input.crouch = true;
    r.run(240, () => { maxHead = Math.max(maxHead, r.body.pos.y + r.body.height); });
    expect(maxHead).toBeLessThan(2.3 + 2e-4); // within the solver's 0.1 mm contact tolerance
    expect(r.body.pos.z).toBeLessThan(-3.5);
    expect(r.body.pos.z).toBeGreaterThan(-(2.3 - PLAYER_CROUCH_HEIGHT) / 0.3 - 0.05);
  });

  it('lets a body jammed between boulders stand there and jump free', () => {
    // two boulders too steep to stand on where the body touches them, with a drop underneath
    const r = rig({}, [sphere(-1.6, 1.5, 0, 1.5), sphere(1.6, 1.5, 0, 1.5)], v3(0, 4, 0));
    r.run(90);
    const rest = { ...r.body.pos };
    expect(rest.y).toBeGreaterThan(1.9);
    expect(rest.y).toBeLessThan(2.3);
    expect(r.body.grounded).toBe(true);
    expect(r.body.vel.y).toBe(0);
    let moved = 0;
    r.run(60, () => { moved = Math.max(moved, Math.hypot(r.body.pos.x - rest.x, r.body.pos.y - rest.y, r.body.pos.z - rest.z)); });
    expect(moved).toBeLessThan(1e-3);
    press(r);
    let jumped = false, apex = 0;
    r.run(40, () => { if (r.body.events.jumped) jumped = true; apex = Math.max(apex, r.body.pos.y); });
    expect(jumped).toBe(true);
    expect(apex).toBeGreaterThan(rest.y + 1);
  });

  it('skips colliders flagged noPlayer', () => {
    const rail: Collider = { ...box(0, 1, -3, 4, 1, 0.2), noPlayer: true };
    const r = rig({}, [rail]);
    r.settle();
    r.input.moveY = 1;
    r.run(90);
    expect(r.body.pos.z).toBeLessThan(-6);
  });
});

// ---------------------------------------------------------------------------
// Slopes
// ---------------------------------------------------------------------------

describe('slopes', () => {
  const ramp = (deg: number) => (x: number, _z: number): number => Math.max(0, x) * Math.tan((deg * Math.PI) / 180);

  it('stands still on a 25° slope and walks up it', () => {
    const r = rig({ height: ramp(25) }, [], v3(6, 10, 0));
    r.run(120);
    expect(r.body.grounded).toBe(true);
    const p = { ...r.body.pos };
    r.run(240);
    expect(r.body.pos).toEqual(p);
    r.input.yaw = -Math.PI / 2; // face +X (uphill)
    r.input.moveY = 1;
    r.run(60);
    expect(r.body.grounded).toBe(true);
    expect(r.body.pos.x).toBeGreaterThan(p.x + 4.5);
    expect(r.body.pos.y).toBeCloseTo(ramp(25)(r.body.pos.x, 0), 6);
    // and back down without leaving the ground
    r.input.moveY = -1;
    let air = 0;
    r.run(90, () => { if (!r.body.grounded) air++; });
    expect(air).toBe(0);
  });

  it('slides down a 50° slope and cannot climb it by walking or jumping', () => {
    const r = rig({ height: ramp(50) }, [], v3(8, 12, 0));
    r.run(40);
    expect(r.body.grounded).toBe(false); // on the slope, sliding
    r.run(200);
    expect(r.body.pos.x).toBeLessThan(0.5);
    expect(r.body.grounded).toBe(true);
    expect(r.body.pos.y).toBeLessThan(0.5);

    // now push uphill, hammering jump
    r.input.yaw = -Math.PI / 2;
    r.input.moveY = 1;
    let maxX = -Infinity, maxY = -Infinity;
    r.run(600, (i) => {
      if (i % 3 === 0) press(r); else r.input.jump = false;
      maxX = Math.max(maxX, r.body.pos.x);
      maxY = Math.max(maxY, r.body.pos.y);
    });
    expect(maxX).toBeLessThan(1.2);
    expect(maxY).toBeLessThan(1.5); // one jump high at most, never climbing
  });

  it('comes to rest at the foot of a steep slope and does not cling to it', () => {
    const r = rig({ height: ramp(50) }, [], v3(-3, 0, 0));
    r.settle();
    r.input.yaw = -Math.PI / 2;
    r.input.moveY = 1;
    r.run(120);
    const p = { ...r.body.pos };
    let moved = 0, air = 0;
    r.run(120, () => {
      moved = Math.max(moved, Math.hypot(r.body.pos.x - p.x, r.body.pos.y - p.y));
      if (!r.body.grounded) air++;
    });
    expect(moved).toBeLessThan(1e-6); // no bobbing while pushing into it
    expect(air).toBe(0);
    expect(hspeed(r.body)).toBeLessThan(0.01);

    // dropped half way up while holding into the slope: still slides to the bottom nearly as fast as free
    const timeDown = (push: boolean): number => {
      const s = rig({ height: ramp(50) }, [], v3(8, ramp(50)(8, 0) + 0.5, 0));
      s.input.yaw = -Math.PI / 2;
      s.input.moveY = push ? 1 : 0;
      let t = 0;
      while (s.body.pos.x > 1 && t < 600) { s.run(1); t++; }
      return t;
    };
    const free = timeDown(false), pushing = timeDown(true);
    expect(free).toBeLessThan(75);
    expect(pushing).toBeLessThan(free * 1.35);
  });
});

// ---------------------------------------------------------------------------
// Crouch slide
// ---------------------------------------------------------------------------

describe('crouch slide', () => {
  it('starts with a boost, runs out, and has a cooldown', () => {
    const r = rig();
    r.settle();
    r.input.moveY = 1;
    r.run(30);
    r.input.crouch = true;
    r.run(1);
    expect(r.body.events.slideStart).toBe(true);
    expect(r.body.sliding).toBe(true);
    expect(hspeed(r.body)).toBeGreaterThan(DEFAULT_MOVE_STATS.walkSpeed + 1);
    r.run(20);
    expect(r.body.height).toBeCloseTo(PLAYER_CROUCH_HEIGHT, 6);
    expect(hspeed(r.body)).toBeGreaterThan(DEFAULT_MOVE_STATS.walkSpeed); // low friction
    let t = 21;
    while (r.body.sliding && t < 200) { r.run(1); t++; }
    expect(t / 60).toBeGreaterThan(1.0);
    expect(t / 60).toBeLessThan(1.35);
    // stand, get back to speed, crouch again at once: still cooling down
    r.input.crouch = false;
    r.run(20);
    r.input.crouch = true;
    r.run(1);
    expect(r.body.sliding).toBe(false);
    r.input.crouch = false;
    r.run(60);
    expect(hspeed(r.body)).toBeCloseTo(DEFAULT_MOVE_STATS.walkSpeed, 3);
    r.input.crouch = true;
    r.run(1);
    expect(r.body.sliding).toBe(true);
  });

  it('accelerates downhill and keeps sliding while it does', () => {
    const r = rig({ height: (x) => -x * Math.tan((15 * Math.PI) / 180) }, [], v3(0, 0, 0));
    r.settle();
    r.input.yaw = -Math.PI / 2; // +X is downhill
    r.input.moveY = 1;
    r.run(30);
    r.input.crouch = true;
    r.run(150); // 2.5 s: longer than a flat slide lasts
    expect(r.body.sliding).toBe(true);
    expect(r.body.grounded).toBe(true);
    expect(hspeed(r.body)).toBeGreaterThan(12);
  });

  it('does not start from a crouch-walk and steers only slightly', () => {
    const r = rig();
    r.settle();
    r.input.crouch = true; r.input.moveY = 1;
    r.run(60);
    expect(r.body.sliding).toBe(false);
    r.input.crouch = false;
    r.run(80);
    r.input.crouch = true;
    r.run(2);
    expect(r.body.sliding).toBe(true);
    r.input.moveY = 0; r.input.moveX = 1;
    r.run(30);
    const ang = Math.atan2(r.body.vel.x, -r.body.vel.z);
    expect(ang).toBeGreaterThan(0.1);
    expect(ang).toBeLessThan(0.6);
  });
});

// ---------------------------------------------------------------------------
// Dynamic colliders
// ---------------------------------------------------------------------------

describe('dynamic colliders', () => {
  const pillar = (id: number, x: number, z: number, h: number): DynamicCollider =>
    ({ id, shape: { kind: 'cyl', x, y: 0, z, r: 1.2, h, mat: Surface.Rock }, vy: 0, owner: 1 });

  it('carries a body up on a rising pillar and launches it when the pillar stops', () => {
    const r = rig();
    r.settle();
    const p = pillar(7, 0.3, 0.2, 0.01);
    r.col.addDynamic(p);
    p.vy = 12;
    const shape = p.shape as { h: number };
    let lifted = true;
    for (let i = 0; i < 20; i++) { // rises 4 m in a third of a second
      shape.h += p.vy * DT;
      r.run(1);
      if (Math.abs(r.body.pos.y - shape.h) > 1e-6 || !r.body.grounded) lifted = false;
    }
    expect(lifted).toBe(true);
    expect(r.body.groundDynId).toBe(7);
    p.vy = 0; // stops dead
    let apex = 0;
    r.run(1);
    expect(r.body.grounded).toBe(false);
    expect(r.body.vel.y).toBeGreaterThan(11);
    r.run(90, () => { apex = Math.max(apex, r.body.pos.y); });
    const expected = shape.h + (12 * 12) / (2 * DEFAULT_MOVE_STATS.gravity);
    expect(apex).toBeGreaterThan(expected - 0.35);
    expect(apex).toBeLessThan(expected + 0.1);
    r.run(120);
    expect(r.body.grounded).toBe(true);
    expect(r.body.pos.y).toBeCloseTo(shape.h, 6); // back down on top of the pillar
  });

  it('adds the platform speed to a jump and rides a sinking platform down', () => {
    const r = rig();
    r.settle();
    const p: DynamicCollider = { id: 3, shape: { kind: 'box', x: 0, y: -0.5, z: 0, hx: 2, hy: 0.5, hz: 2, yaw: 0, mat: Surface.Stone }, vy: 6, owner: -1 };
    r.col.addDynamic(p);
    for (let i = 0; i < 20; i++) { p.shape.y += p.vy * DT; r.run(1); }
    expect(r.body.groundDynId).toBe(3);
    press(r);
    p.shape.y += p.vy * DT;
    r.run(1);
    expect(r.body.events.jumped).toBe(true);
    expect(r.body.vel.y).toBeGreaterThan(DEFAULT_MOVE_STATS.jumpSpeed + 5);

    const s = rig();
    s.settle();
    const q: DynamicCollider = { id: 4, shape: { kind: 'box', x: 0, y: 3, z: 0, hx: 2, hy: 0.5, hz: 2, yaw: 0, mat: Surface.Stone }, vy: 0, owner: -1 };
    s.col.addDynamic(q);
    s.ctl.teleport(s.body, v3(0, 3.5, 0), true);
    s.run(5);
    expect(s.body.groundDynId).toBe(4);
    q.vy = -3;
    let ok = true;
    for (let i = 0; i < 30; i++) {
      q.shape.y += q.vy * DT;
      s.run(1);
      if (!s.body.grounded || Math.abs(s.body.pos.y - (q.shape.y + 0.5)) > 1e-6) ok = false;
    }
    expect(ok).toBe(true);
    s.col.removeDynamic(4);
    s.run(60);
    expect(s.body.groundDynId).toBe(-1);
    expect(s.body.pos.y).toBe(0);
  });

  it('pushes a body out of a collider spawned on top of it by the shortest route', () => {
    // a wall: out sideways
    const r = rig();
    r.settle();
    r.col.addDynamic({ id: 1, shape: { kind: 'box', x: 0.1, y: 1.5, z: 0, hx: 0.3, hy: 1.5, hz: 3, yaw: 0, mat: Surface.Rock }, vy: 0, owner: -1 });
    r.run(2);
    expect(r.body.pos.x).toBeLessThan(-0.2 - 0.39); // nearest face is on the -X side
    expect(r.body.pos.x).toBeGreaterThan(-0.7);
    expect(r.body.pos.y).toBe(0);
    expect(r.body.pos.z).toBe(0);
    expect(r.col.overlapsSphere(v3(r.body.pos.x, 1, r.body.pos.z), 0.39, { projectile: false })).toBe(false);

    // a low slab: up onto it
    const s = rig();
    s.settle();
    s.col.addDynamic({ id: 2, shape: { kind: 'box', x: 0, y: 0.1, z: 0, hx: 4, hy: 0.2, hz: 4, yaw: 0.3, mat: Surface.Ice }, vy: 0, owner: -1 });
    s.run(2);
    expect(s.body.pos.y).toBeCloseTo(0.3, 6);
    expect(s.body.grounded).toBe(true);
    expect(s.body.groundSurface).toBe(Surface.Ice);
    expect(s.body.groundDynId).toBe(2);

    // a fat pillar spawned around the body, taller than a step: out sideways, never down
    const t = rig();
    t.settle();
    t.col.addDynamic({ id: 5, shape: { kind: 'cyl', x: 0.5, y: -1, z: 0, r: 1, h: 4, mat: Surface.Rock }, vy: 0, owner: -1 });
    t.run(3);
    expect(Math.hypot(t.body.pos.x - 0.5, t.body.pos.z)).toBeGreaterThan(1.39);
    expect(t.body.pos.y).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Water
// ---------------------------------------------------------------------------

describe('constructs in tight places', () => {
  const wall = (id: number, x: number, z: number, yaw = 0): DynamicCollider =>
    ({ id, shape: { kind: 'box', x, y: 1.5, z, hx: 0.3, hy: 1.5, hz: 3, yaw, mat: Surface.Rock }, vy: 0, owner: -1 });

  it('leaves a construct by its free side when the near side is against a wall', () => {
    // a building 0.35 m behind the body; the construct appears slightly in front of the body's centre
    const building = box(-1.75, 2, 0, 1, 2, 6);
    const r = rig({}, [building], v3(0, 0, 0));
    r.settle();
    const d = wall(1, 0.1, 0);
    r.col.addDynamic(d);
    r.run(2);
    expect(overlap(r.body, d.shape)).toBe(0);
    expect(overlap(r.body, building)).toBe(0);
    expect(r.body.pos.x).toBeGreaterThan(0.1 + 0.3 + 0.39); // came out on the far side
    expect(r.body.pos.x).toBeLessThan(0.9);
    expect(r.body.pos.y).toBe(0);
    expect(Number.isFinite(r.body.vel.x + r.body.vel.y + r.body.vel.z)).toBe(true);
  });

  it('is lifted onto a construct that leaves no room beside it', () => {
    // a 1 m wide corridor; the construct blocks it from wall to wall
    const sides = [box(-1.5, 2, 0, 1, 2, 6), box(1.5, 2, 0, 1, 2, 6)];
    const r = rig({}, sides, v3(0, 0, 0));
    r.settle();
    const d: DynamicCollider = { id: 2, shape: { kind: 'box', x: 0, y: 0.75, z: 0.1, hx: 0.5, hy: 0.75, hz: 3, yaw: 0, mat: Surface.Rock }, vy: 0, owner: -1 };
    r.col.addDynamic(d);
    r.run(3);
    expect(r.body.pos.y).toBeCloseTo(1.5, 6);
    expect(r.body.grounded).toBe(true);
    expect(r.body.groundDynId).toBe(2);
    expect(overlap(r.body, sides[0]) + overlap(r.body, sides[1])).toBe(0);
  });

  it('is not pushed through a ceiling by a rising pillar', () => {
    const ceiling = box(0, 2.6, 0, 4, 0.1, 4); // underside at 2.5 m
    const r = rig({}, [ceiling], v3(0, 0, 0));
    r.settle();
    const p: DynamicCollider = { id: 5, shape: { kind: 'cyl', x: 0.3, y: 0, z: 0.2, r: 1.2, h: 0.01, mat: Surface.Rock }, vy: 12, owner: 1 };
    r.col.addDynamic(p);
    const shape = p.shape as { h: number };
    let maxHead = 0, maxY = 0;
    for (let i = 0; i < 20; i++) {
      shape.h += p.vy * DT; // the pillar reaches the ceiling and carries on to 4 m
      r.run(1);
      maxHead = Math.max(maxHead, r.body.pos.y + r.body.height);
      maxY = Math.max(maxY, r.body.pos.y);
    }
    p.vy = 0;
    r.run(60, () => { maxHead = Math.max(maxHead, r.body.pos.y + r.body.height); });
    expect(maxHead).toBeLessThanOrEqual(2.5 + 1e-6);
    expect(maxY).toBeGreaterThan(0.5); // it did ride up as far as there was room
    expect(r.body.pos.y).toBe(0); // then slipped off and dropped back to the ground
    expect(r.body.grounded).toBe(true);
    expect(overlap(r.body, p.shape)).toBe(0);
    expect(Math.hypot(r.body.pos.x - 0.3, r.body.pos.z - 0.2)).toBeLessThan(2); // right beside the pillar
  });

  it('stays in the world and on the ground when a construct appears at the world edge', () => {
    const r = rig({ size: 100, height: (x) => x * 0.1 }, [], v3(49.5, 0, 0));
    r.settle();
    expect(r.body.pos.x).toBe(49.5);
    const d = wall(3, 49.3, 0);
    d.shape.y = r.body.pos.y + 1.5; // standing on the ground there
    r.col.addDynamic(d); // nearest way out would be over the edge
    r.input.yaw = -Math.PI / 2;
    r.input.moveY = 1;
    let ok = true;
    r.run(30, () => {
      const b = r.body;
      if (b.pos.x > 49.5 || b.pos.y < r.world.heightAt(b.pos.x, b.pos.z) - 1e-6) ok = false;
    });
    expect(ok).toBe(true);
    expect(overlap(r.body, d.shape)).toBe(0);
    expect(r.body.pos.x).toBeLessThan(49.3 - 0.3 - 0.39); // put down on the inland side
    expect(r.body.grounded).toBe(true);
  });

  it('survives a long random run through dense clutter with constructs appearing around it', () => {
    let seed = 20240917;
    const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 0) / 4294967296; };
    const ground = (x: number, z: number): number => Math.sin(x * 0.11) * 2 + Math.cos(z * 0.09) * 2 + Math.max(0, 9 - Math.hypot(x + 20, z + 20)) * 1.5;
    const statics: Collider[] = [];
    for (let i = 0; i < 500; i++) {
      const x = (rnd() - 0.5) * 70, z = (rnd() - 0.5) * 70, g = ground(x, z);
      const k = i % 4;
      if (k === 0) statics.push(box(x, g + rnd() * 2, z, 0.3 + rnd() * 3, 0.1 + rnd() * 2, 0.3 + rnd() * 3, rnd() * 6));
      else if (k === 1) statics.push(cyl(x, g - 0.5, z, 0.2 + rnd() * 1.5, 0.3 + rnd() * 4));
      else if (k === 2) statics.push(sphere(x, g + rnd(), z, 0.4 + rnd() * 1.5));
      else statics.push(box(x, g + 2 + rnd() * 2, z, 1 + rnd() * 3, 0.15, 1 + rnd() * 3, rnd() * 6));
    }
    for (const dt of [DT, 1 / 30]) {
      const r = rig({ size: 90, height: ground }, statics, v3(0, 12, 0));
      const live: { d: DynamicCollider; life: number; rise: number }[] = [];
      let id = 1, bad = '', embedded = 0;
      const b = r.body, input = r.input;
      const N = 12000;
      for (let i = 0; i < N && !bad; i++) {
        if (i % 90 === 0) {
          input.moveY = rnd() < 0.85 ? 1 : rnd() < 0.5 ? 0 : -1;
          input.moveX = rnd() < 0.3 ? (rnd() < 0.5 ? 1 : -1) : 0;
          input.sprint = rnd() < 0.3;
          input.crouch = rnd() < 0.2;
        }
        if (i % 37 === 0) input.yaw += (rnd() - 0.5) * 1.5;
        input.pitch = Math.sin(i * 0.01) * 0.8;
        const j = rnd() < 0.03;
        input.jumpPressed = j && !input.jump;
        input.jump = j || (input.jump && rnd() < 0.9);
        if (i % 1500 === 700) {
          b.vel.x = -Math.sin(input.yaw) * 40; b.vel.z = -Math.cos(input.yaw) * 40; b.vel.y = (rnd() - 0.3) * 20;
          r.ctl.setMode(b, MoveMode.Dash, 0.25);
        }
        if (i % 4000 === 2000) r.ctl.applyImpulse(b, v3((rnd() - 0.5) * 40, rnd() * 20, (rnd() - 0.5) * 40), 0.4);
        if (i % 5000 === 3000) r.ctl.setMode(b, MoveMode.Glide);
        if (i % 7000 === 5000) { b.vel.x = -Math.sin(input.yaw) * 18; b.vel.z = -Math.cos(input.yaw) * 18; r.ctl.setMode(b, MoveMode.Surf, 3); }
        if (i % 9000 === 6500) r.ctl.setMode(b, MoveMode.Fly, 2);
        if (i % 11000 === 8000) r.ctl.setMode(b, MoveMode.Burrow, 1.5);
        if (i % 700 === 300) { // a pillar under the feet
          const d: DynamicCollider = { id: id++, shape: { kind: 'cyl', x: b.pos.x, y: b.pos.y - 1, z: b.pos.z, r: 1, h: 0.5, mat: Surface.Rock }, vy: 12, owner: 0 };
          r.col.addDynamic(d); live.push({ d, life: 200, rise: 20 });
        }
        if (i % 900 === 500) { // a wall on top of the body
          const d: DynamicCollider = { id: id++, shape: { kind: 'box', x: b.pos.x + 0.2, y: b.pos.y + 1, z: b.pos.z, hx: 0.3, hy: 1.5, hz: 2, yaw: rnd() * 3, mat: Surface.Rock }, vy: 0, owner: 0 };
          r.col.addDynamic(d); live.push({ d, life: 200, rise: 0 });
        }
        for (let k = live.length - 1; k >= 0; k--) {
          const l = live[k];
          if (l.rise > 0) { (l.d.shape as { h: number }).h += l.d.vy * dt; if (--l.rise === 0) l.d.vy = 0; }
          if (--l.life <= 0) { r.col.removeDynamic(l.d.id); live.splice(k, 1); }
        }
        r.ctl.step(b, input, dt);
        if (!Number.isFinite(b.pos.x + b.pos.y + b.pos.z + b.vel.x + b.vel.y + b.vel.z)) bad = `not finite at step ${i}`;
        else if (Math.abs(b.pos.x) > 44.5 || Math.abs(b.pos.z) > 44.5) bad = `out of bounds at step ${i}`;
        else if (b.mode !== MoveMode.Burrow && b.pos.y < ground(b.pos.x, b.pos.z) - 1e-4) bad = `under the terrain at step ${i}`;
        if (b.mode !== MoveMode.Burrow) {
          let pen = 0;
          for (const c of statics) {
            if (Math.abs(c.x - b.pos.x) > 6 || Math.abs(c.z - b.pos.z) > 6) continue;
            pen = Math.max(pen, overlap(b, c));
          }
          if (pen > 0.1) embedded++;
        }
      }
      expect(bad).toBe('');
      expect(embedded / N).toBeLessThan(0.01); // only fleetingly inside anything solid
    }
  });
});

describe('water', () => {
  // A pond centred on the origin: the bed slopes from the shore (radius 20) down to -6 m. Surface at y = 0.
  const pond: WorldOpts = {
    height: (x, z) => Math.max(-6, Math.min(1, (Math.hypot(x, z) - 20) * 0.4)),
    fluid: () => ({ kind: FluidKind.Water, level: 0 }),
  };

  it('wades slower with depth and reports the depth', () => {
    const r = rig(pond, [], v3(24, 3, 0));
    r.run(60);
    expect(r.body.waterDepth).toBe(0);
    expect(r.body.fluidKind).toBe(FluidKind.None);
    r.input.yaw = Math.PI / 2; // face -X, toward the pond
    r.input.moveY = 1;
    let entered = 0, seen = false;
    for (let i = 0; i < 400 && !seen; i++) {
      r.run(1);
      if (r.body.events.enteredWater) entered++;
      if (r.body.waterDepth > 0.9 && r.body.waterDepth < 1.1) seen = true;
    }
    expect(seen).toBe(true);
    expect(entered).toBe(1);
    expect(r.body.fluidKind).toBe(FluidKind.Water);
    expect(r.body.swimming).toBe(false);
    const s = hspeed(r.body);
    expect(s).toBeLessThan(DEFAULT_MOVE_STATS.walkSpeed * 0.75);
    expect(s).toBeGreaterThan(DEFAULT_MOVE_STATS.walkSpeed * 0.5);
  });

  it('floats with the eyes just above the surface and swims where it looks', () => {
    const r = rig(pond, [], v3(0, 2, 0));
    let entered = 0;
    r.run(360, () => { if (r.body.events.enteredWater) entered++; });
    expect(entered).toBe(1);
    expect(r.body.swimming).toBe(true);
    expect(r.body.grounded).toBe(false);
    const eye = r.ctl.eyePosition(r.body).y;
    expect(eye).toBeGreaterThan(0.05);
    expect(eye).toBeLessThan(0.35);
    expect(Math.abs(r.body.vel.y)).toBeLessThan(0.02);
    // swim forward on the surface
    r.input.moveY = 1;
    r.run(60);
    expect(hspeed(r.body)).toBeCloseTo(DEFAULT_MOVE_STATS.swimSpeed, 2);
    expect(r.ctl.eyePosition(r.body).y).toBeGreaterThan(0.05);
    // dive by looking down
    r.input.pitch = -1.0;
    r.run(50);
    expect(r.body.pos.y).toBeLessThan(-2.5);
    expect(r.body.waterDepth).toBeGreaterThan(2.5);
    // let go: buoyancy brings the body back up
    r.input.moveY = 0; r.input.pitch = 0;
    r.run(240);
    expect(r.ctl.eyePosition(r.body).y).toBeGreaterThan(0.05);
    // water fighters swim faster
    r.body.stats.waterSpeedMul = 1.5;
    r.input.moveY = 1;
    r.run(60);
    expect(hspeed(r.body)).toBeCloseTo(DEFAULT_MOVE_STATS.swimSpeed * 1.5, 2);
  });

  it('swims to the shore and walks out', () => {
    const r = rig(pond, [], v3(0, 0, 0));
    r.run(120);
    expect(r.body.swimming).toBe(true);
    r.input.yaw = -Math.PI / 2; // +X
    r.input.moveY = 1;
    let left = 0;
    r.run(420, () => { if (r.body.events.leftWater) left++; });
    expect(r.body.swimming).toBe(false);
    expect(r.body.grounded).toBe(true);
    expect(r.body.pos.x).toBeGreaterThan(21);
    expect(r.body.waterDepth).toBe(0);
    expect(left).toBe(1);
  });

  it('hops out of the water onto a ledge', () => {
    // a quay 0.8 m above the water at x >= 4
    const r = rig({ height: () => -6, fluid: () => ({ kind: FluidKind.Water, level: 0 }) }, [box(8, -2.6, 0, 4, 3.4, 6)], v3(0, 0, 0));
    r.run(120);
    expect(r.body.swimming).toBe(true);
    r.input.yaw = -Math.PI / 2;
    r.input.moveY = 1;
    r.run(120); // swim into the quay wall
    expect(r.body.pos.x).toBeCloseTo(4 - 0.4, 1);
    expect(r.body.swimming).toBe(true);
    r.input.jump = true; // hold jump and forward against the wall
    let jumped = false;
    r.run(90, () => { jumped ||= r.body.events.jumped; });
    expect(jumped).toBe(true);
    expect(r.body.grounded).toBe(true);
    expect(r.body.pos.y).toBeCloseTo(0.8, 6);
    expect(r.body.pos.x).toBeGreaterThan(4);
  });

  it('reports lava without swimming in it', () => {
    const r = rig({ height: () => -1, fluid: () => ({ kind: FluidKind.Lava, level: 0.5 }) }, [], v3(0, 3, 0));
    let entered = 0;
    r.run(120, () => { if (r.body.events.enteredWater) entered++; });
    expect(r.body.grounded).toBe(true);
    expect(r.body.pos.y).toBe(-1);
    expect(r.body.fluidKind).toBe(FluidKind.Lava);
    expect(r.body.waterDepth).toBeCloseTo(1.5, 6);
    expect(r.body.swimming).toBe(false);
    expect(entered).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------

describe('modes', () => {
  it('Dash holds velocity without gravity, then returns to Normal with part of the speed', () => {
    const r = rig({}, [], v3(0, 5, 0));
    r.body.vel.x = 30; r.body.vel.y = 4;
    r.ctl.setMode(r.body, MoveMode.Dash, 0.25);
    r.input.moveX = -1; // input is ignored
    r.run(14);
    expect(r.body.mode).toBe(MoveMode.Dash);
    expect(r.body.vel.x).toBe(30);
    expect(r.body.vel.y).toBe(4);
    expect(r.body.pos.x).toBeCloseTo(30 * 14 * DT, 6);
    expect(r.body.pos.y).toBeCloseTo(5 + 4 * 14 * DT, 6);
    r.run(3);
    expect(r.body.mode).toBe(MoveMode.Normal);
    expect(r.body.modeTime).toBe(0);
    const s = Math.hypot(r.body.vel.x, r.body.vel.z);
    expect(s).toBeGreaterThan(8);
    expect(s).toBeLessThan(13);
  });

  it('Dash slides along walls and follows the ground', () => {
    const r = rig({ height: (x) => Math.max(0, x - 3) * 0.3 }, [box(10, 5, -3, 12, 5, 0.5)], v3(0, 0, 0));
    r.settle();
    r.input.yaw = -Math.PI / 2;
    r.body.vel.x = 20; r.body.vel.z = -8;
    r.ctl.setMode(r.body, MoveMode.Dash, 0.5);
    r.run(29);
    expect(r.body.pos.z).toBeGreaterThan(-2.5 + 0.39);
    expect(r.body.pos.x).toBeGreaterThan(9);
    expect(r.body.grounded).toBe(true);
    expect(r.body.pos.y).toBeCloseTo((r.body.pos.x - 3) * 0.3, 5);
  });

  it('Glide falls slowly, carries forward, dives when pitched down and ends on landing', () => {
    const r = rig({}, [], v3(0, 60, 0));
    r.ctl.setMode(r.body, MoveMode.Glide);
    r.run(120);
    expect(r.body.mode).toBe(MoveMode.Glide);
    expect(r.body.vel.y).toBeCloseTo(-DEFAULT_MOVE_STATS.glideFallSpeed, 4);
    expect(r.body.vel.z).toBeCloseTo(-DEFAULT_MOVE_STATS.glideSpeed, 4);
    r.input.yaw = Math.PI / 2; // steer left
    r.run(90);
    expect(r.body.vel.x).toBeCloseTo(-DEFAULT_MOVE_STATS.glideSpeed, 3);
    r.input.pitch = -0.9;
    r.run(90);
    expect(-r.body.vel.y).toBeGreaterThan(8);
    expect(hspeed(r.body)).toBeGreaterThan(DEFAULT_MOVE_STATS.glideSpeed * 1.3);
    // an updraft lifts a glider
    r.input.pitch = 0;
    r.run(60, () => { r.body.externalAccel.y = 40; });
    expect(r.body.vel.y).toBeGreaterThan(5);
    let landed = false;
    r.input.pitch = -1.2; // dive to the ground
    r.run(900, () => { landed ||= r.body.events.landed; });
    expect(landed).toBe(true);
    expect(r.body.mode).toBe(MoveMode.Normal);
    expect(r.body.grounded).toBe(true);
  });

  it('Surf rides the ground and skims water at a constant speed', () => {
    const o: WorldOpts = {
      // rolling ground, then a lake bed that drops away from z < -40
      height: (_x, z) => (z > -40 ? Math.sin(z * 0.25) + 1.7 : Math.max(-5, Math.sin(-10) + 1.7 + (z + 40) * 0.8)),
      fluid: () => ({ kind: FluidKind.Water, level: 0.5 }),
    };
    const r = rig(o, [], v3(0, 5, 0));
    r.run(60);
    r.body.vel.z = -16;
    r.ctl.setMode(r.body, MoveMode.Surf);
    let air = 0, maxErr = 0;
    r.run(120, () => {
      if (!r.body.grounded) air++;
      maxErr = Math.max(maxErr, Math.abs(r.body.pos.y - r.world.heightAt(0, r.body.pos.z)));
    });
    expect(air).toBeLessThanOrEqual(1);
    expect(maxErr).toBeLessThan(1e-6);
    expect(hspeed(r.body)).toBeCloseTo(16, 6);
    r.run(120); // out over the lake
    expect(r.body.pos.z).toBeLessThan(-50);
    expect(r.body.pos.y).toBeCloseTo(0.5, 6);
    expect(r.body.grounded).toBe(true);
    expect(r.body.swimming).toBe(false);
    expect(r.body.fluidKind).toBe(FluidKind.Water);
    expect(hspeed(r.body)).toBeCloseTo(16, 6);
    // it follows the look direction
    r.input.yaw = Math.PI / 2;
    r.run(30);
    expect(r.body.vel.x).toBeCloseTo(-16, 3);
    // leaving the mode over deep water drops the body in
    r.ctl.setMode(r.body, MoveMode.Normal);
    r.run(60);
    expect(r.body.swimming).toBe(true);
  });

  it('Burrow travels under the terrain and ignores colliders', () => {
    const r = rig({ height: (x) => Math.sin(x * 0.3) * 2 }, [box(6, 2, 0, 0.5, 6, 8)], v3(0, 0, 0));
    r.settle();
    r.ctl.setMode(r.body, MoveMode.Burrow);
    r.input.yaw = -Math.PI / 2;
    r.input.moveY = 1;
    r.run(180);
    expect(r.body.pos.x).toBeGreaterThan(12); // went straight under the wall
    expect(r.body.pos.y).toBeCloseTo(r.world.heightAt(r.body.pos.x, 0) - 1.6, 6);
    r.ctl.applyImpulse(r.body, v3(0, 20, 0)); // nothing reaches a burrowed body
    r.run(1);
    expect(r.body.pos.y).toBeCloseTo(r.world.heightAt(r.body.pos.x, 0) - 1.6, 6);
    r.ctl.setMode(r.body, MoveMode.Normal);
    expect(r.body.pos.y).toBeCloseTo(r.world.heightAt(r.body.pos.x, 0), 6);
    r.run(5);
    expect(r.body.grounded).toBe(true);
  });

  it('Fly follows the look direction without gravity and ends on its timer', () => {
    const r = rig({}, [], v3(0, 0, 0));
    r.settle();
    r.ctl.setMode(r.body, MoveMode.Fly, 2);
    r.input.pitch = 0.6; r.input.moveY = 1;
    r.run(60);
    expect(r.body.vel.y).toBeCloseTo(Math.sin(0.6) * DEFAULT_MOVE_STATS.glideSpeed, 3);
    expect(r.body.pos.y).toBeGreaterThan(4);
    r.input.moveY = 0;
    r.run(40);
    expect(Math.hypot(r.body.vel.x, r.body.vel.y, r.body.vel.z)).toBe(0); // hovers
    const y = r.body.pos.y;
    r.run(10);
    expect(r.body.pos.y).toBe(y);
    r.run(30);
    expect(r.body.mode).toBe(MoveMode.Normal);
    expect(r.body.vel.y).toBeLessThan(0);
  });

  it('Locked ignores input but still falls and stops', () => {
    const r = rig({}, [], v3(0, 3, 0));
    r.body.vel.x = 5;
    r.ctl.setMode(r.body, MoveMode.Locked, 1.5);
    r.input.moveY = 1; r.input.yaw = 1; press(r);
    r.run(80);
    expect(r.body.grounded).toBe(true);
    expect(r.body.pos.y).toBe(0);
    expect(r.body.yaw).toBe(0);
    expect(hspeed(r.body)).toBe(0);
    expect(r.body.pos.z).toBe(0);
    expect(r.body.mode).toBe(MoveMode.Locked);
    r.input.jump = false;
    r.run(20);
    expect(r.body.mode).toBe(MoveMode.Normal);
    expect(hspeed(r.body)).toBeGreaterThan(5);
  });

  it('Ghost flies through everything but stays in the world', () => {
    const r = rig({ size: 200 }, [box(0, 5, -5, 10, 5, 1)], v3(0, 1, 0));
    r.ctl.setMode(r.body, MoveMode.Ghost);
    r.input.moveY = 1;
    r.run(60);
    expect(r.body.pos.z).toBeLessThan(-10);
    r.input.pitch = -1.2;
    r.run(300);
    expect(r.body.pos.y).toBe(-30); // stopped at the sea floor
    r.input.pitch = 0;
    r.run(600);
    expect(r.body.pos.z).toBeGreaterThanOrEqual(-100);
    expect(r.body.pos.z).toBeLessThan(-99);
  });
});

// ---------------------------------------------------------------------------
// Forces and limits
// ---------------------------------------------------------------------------

describe('forces and limits', () => {
  it('applyImpulse lifts the body, carries, and staggers air control', () => {
    const r = rig();
    r.settle();
    r.ctl.applyImpulse(r.body, v3(9, 6, 0), 0.5);
    expect(r.body.grounded).toBe(false);
    expect(r.body.stagger).toBe(0.5);
    r.input.yaw = Math.PI / 2; r.input.moveY = 1; // fight it: push toward -X
    r.run(12);
    const staggered = 9 - r.body.vel.x;
    expect(r.body.pos.y).toBeGreaterThan(0.5);
    expect(staggered).toBeLessThan(22 * 0.2 * 0.35); // reduced control

    const f = rig();
    f.settle();
    f.ctl.applyImpulse(f.body, v3(9, 6, 0), 0);
    f.input.yaw = Math.PI / 2; f.input.moveY = 1;
    f.run(12);
    expect(9 - f.body.vel.x).toBeGreaterThan(staggered * 2.5);

    // a flat shove keeps the body on the ground
    const g = rig();
    g.settle();
    g.ctl.applyImpulse(g.body, v3(0, 0, 10), 0.3);
    expect(g.body.grounded).toBe(true);
    g.run(60);
    expect(g.body.pos.z).toBeGreaterThan(1.2);
    expect(hspeed(g.body)).toBe(0);
  });

  it('applies externalAccel for one step and clears it', () => {
    const r = rig();
    r.settle();
    r.body.externalAccel.x = 30;
    r.run(1);
    expect(r.body.vel.x).toBeGreaterThan(0);
    expect(r.body.externalAccel).toEqual({ x: 0, y: 0, z: 0 });
    // an updraft stronger than gravity lifts a standing body
    const u = rig();
    u.settle();
    u.run(30, () => { u.body.externalAccel.y = 60; });
    expect(u.body.grounded).toBe(false);
    expect(u.body.pos.y).toBeGreaterThan(3);
    // a weak one does not
    const w = rig();
    w.settle();
    w.run(30, () => { w.body.externalAccel.y = 10; });
    expect(w.body.grounded).toBe(true);
    expect(w.body.pos.y).toBe(0);
  });

  it('stays inside the world bounds and above the sea floor', () => {
    const r = rig({ size: 100 }, [], v3(45, 0, 0));
    r.settle();
    r.body.vel.x = 60;
    r.input.yaw = -Math.PI / 2; r.input.moveY = 1;
    r.run(300);
    expect(r.body.pos.x).toBeLessThanOrEqual(49.5);
    expect(r.body.pos.x).toBeGreaterThan(49);
    expect(r.body.pos.y).toBeGreaterThanOrEqual(0);
    r.ctl.teleport(r.body, v3(0, -500, 0));
    r.run(2);
    expect(r.body.pos.y).toBeGreaterThanOrEqual(0);
  });

  it('teleport snaps to the ground and eyePosition tracks crouching', () => {
    const r = rig({ height: () => 3 }, [box(10, 4, 0, 2, 1, 2)], v3(0, 0, 0));
    r.ctl.teleport(r.body, v3(1, 9, 1), true);
    expect(r.body.pos).toEqual({ x: 1, y: 3, z: 1 });
    expect(r.body.grounded).toBe(true);
    r.ctl.teleport(r.body, v3(10, 5.2, 0), true);
    expect(r.body.pos.y).toBe(5);
    r.run(5);
    expect(r.body.grounded).toBe(true);
    expect(r.body.pos.y).toBe(5);
    expect(r.ctl.eyePosition(r.body).y).toBeCloseTo(5 + PLAYER_EYE, 6);
    r.input.crouch = true;
    r.run(30);
    expect(r.ctl.eyePosition(r.body).y).toBeCloseTo(5 + 0.95, 6);
  });
});

// ---------------------------------------------------------------------------
// Collision queries
// ---------------------------------------------------------------------------

describe('collision queries', () => {
  // A cone-shaped hill: 20 m high at the origin, base radius 40 m.
  const hill: WorldOpts = { height: (x, z) => Math.max(0, 20 - Math.hypot(x, z) * 0.5), maxHeight: 20 };

  it('raycasts the right distance to a known hill', () => {
    const col = new CollisionWorld(makeWorld(hill), []);
    // horizontal ray at y = 10 from x = -100: the cone surface is at radius 20
    const h = col.raycast(v3(-100, 10, 0), v3(1, 0, 0), 300);
    expect(h).not.toBeNull();
    expect(h!.kind).toBe('terrain');
    expect(h!.t).toBeCloseTo(80, 2);
    expect(h!.point.x).toBeCloseTo(-20, 2);
    expect(h!.normal.x).toBeLessThan(-0.3);
    expect(h!.normal.y).toBeGreaterThan(0.8);
    // straight down from above
    const d = col.raycast(v3(10, 50, 0), v3(0, -1, 0), 100)!;
    expect(d.t).toBeCloseTo(35, 3);
    // too short
    expect(col.raycast(v3(-100, 10, 0), v3(1, 0, 0), 79.9)).toBeNull();
    // over the top
    expect(col.raycast(v3(-100, 21, 0), v3(1, 0, 0), 300)).toBeNull();
    // a slanted ray
    const dir = v3(0.6, -0.8, 0);
    const s = col.raycast(v3(-60, 40, 0), dir, 200)!;
    expect(s.point.y).toBeCloseTo(Math.max(0, 20 - Math.abs(s.point.x) * 0.5), 2);
    expect(s.t).toBeCloseTo(500 / 11, 2); // 40 - 0.8t = 20 - 0.5 (60 - 0.6t)
  });

  it('raycasts boxes, cylinders and spheres with correct normals', () => {
    const col = new CollisionWorld(makeWorld(), [
      box(0, 2, -10, 3, 2, 1, Math.PI / 4, Surface.Wood),
      cyl(20, 0, 0, 2, 5, Surface.Bronze),
      sphere(-20, 3, 0, 2, Surface.Rock),
    ]);
    const out = makeRayHit();
    // box rotated 45°: its corner along -Z... the face normal is diagonal
    const h = col.raycast(v3(0, 1, 0), v3(0, 0, -1), 50, undefined, out)!;
    expect(h).toBe(out);
    expect(h.kind).toBe('static');
    expect(h.surface).toBe(Surface.Wood);
    expect(h.collider!.kind).toBe('box');
    expect(h.t).toBeCloseTo(10 - Math.SQRT2, 5);
    expect(Math.abs(h.normal.x)).toBeCloseTo(Math.SQRT1_2, 5);
    expect(h.normal.z).toBeCloseTo(Math.SQRT1_2, 5);
    // cylinder side and cap
    const c = col.raycast(v3(10, 2, 0), v3(1, 0, 0), 50)!;
    expect(c.t).toBeCloseTo(8, 6);
    expect(c.normal).toEqual({ x: -1, y: 0, z: 0 });
    const cap = col.raycast(v3(21, 9, 0.5), v3(0, -1, 0), 50)!;
    expect(cap.t).toBeCloseTo(4, 6);
    expect(cap.normal.y).toBe(1);
    expect(col.raycast(v3(10, 5.5, 0), v3(1, 0, 0), 50)).toBeNull(); // over the top
    // sphere
    const s = col.raycast(v3(-20, 10, 0), v3(0, -1, 0), 50)!;
    expect(s.t).toBeCloseTo(5, 6);
    expect(s.normal.y).toBeCloseTo(1, 6);
    expect(s.surface).toBe(Surface.Rock);
    // nearest of several
    const n = col.raycast(v3(-30, 3, 0), v3(1, 0, 0), 100)!;
    expect(n.collider!.kind).toBe('sphere');
    expect(n.t).toBeCloseTo(8, 6);
  });

  it('respects cast options: flags, dynamic ids and fluid', () => {
    const rail: Collider = { ...box(0, 1, -5, 3, 1, 0.1), noProjectile: true };
    const blocker: Collider = { ...box(0, 1, -8, 3, 1, 0.1), noPlayer: true };
    const world = makeWorld({ height: (x) => (x > 50 ? -3 : 0), fluid: (x) => (x > 50 ? { kind: FluidKind.Lava, level: -0.5 } : null) });
    const col = new CollisionWorld(world, [rail, blocker, box(0, 1, -12, 3, 1, 0.1)]);
    const o = v3(0, 1, 0), d = v3(0, 0, -1);
    expect(col.raycast(o, d, 50)!.t).toBeCloseTo(7.9, 6); // projectile: passes the rail
    expect(col.raycast(o, d, 50, { projectile: false })!.t).toBeCloseTo(4.9, 6); // player: passes the blocker
    expect(col.raycast(o, d, 50, { ignoreStatic: true })).toBeNull();

    col.addDynamic({ id: 11, shape: box(0, 1, -2, 2, 1, 0.2), vy: 0, owner: 4 });
    col.addDynamic({ id: 12, shape: box(0, 1, -3, 2, 1, 0.2), vy: 0, owner: 4 });
    const h = col.raycast(o, d, 50)!;
    expect(h.kind).toBe('dynamic');
    expect(h.dynId).toBe(11);
    expect(h.t).toBeCloseTo(1.8, 6);
    expect(col.raycast(o, d, 50, { ignoreDynId: 11 })!.dynId).toBe(12);
    expect(col.raycast(o, d, 50, { ignoreDynamic: true })!.kind).toBe('static');
    expect(col.getDynamic(12)!.owner).toBe(4);
    // moving a dynamic collider is picked up at once
    (col.getDynamic(11)!.shape as { z: number }).z = -30;
    col.updateDynamic(11);
    expect(col.raycast(o, d, 50)!.dynId).toBe(12);
    col.removeDynamic(12);
    expect(col.raycast(o, d, 50)!.kind).toBe('static');
    col.clearDynamic();
    expect(col.getDynamic(11)).toBeUndefined();

    // fluid: a ray into the lava pool
    const dir = v3(0.8, -0.6, 0);
    const dry = col.raycast(v3(52, 5.5, 20), dir, 50)!;
    expect(dry.kind).toBe('terrain');
    expect(dry.point.y).toBeCloseTo(-3, 2);
    const wet = col.raycast(v3(52, 5.5, 20), dir, 50, { hitFluid: true })!;
    expect(wet.kind).toBe('fluid');
    expect(wet.fluidKind).toBe(FluidKind.Lava);
    expect(wet.point.y).toBeCloseTo(-0.5, 2);
    expect(wet.t).toBeCloseTo(10, 2);
    expect(wet.normal).toEqual({ x: 0, y: 1, z: 0 });
  });

  it('sphere-casts against a rotated box and the terrain', () => {
    const col = new CollisionWorld(makeWorld(), [box(0, 5, -10, 4, 5, 1, Math.PI / 6)]);
    // The box face nearest the origin has normal n = (sin 30°, 0, cos 30°) rotated: check against the analytic plane.
    const yaw = Math.PI / 6;
    const n = { x: Math.sin(yaw), z: Math.cos(yaw) }; // local +Z face in world space
    const o = v3(0, 3, 0), d = v3(0, 0, -1);
    const r = 0.5;
    // plane: n · (p - c) = hz + r, with c = (0, -10)
    const expected = (n.z * 10 - (1 + r)) / n.z;
    const h = col.sphereCast(o, d, 40, r)!;
    expect(h.kind).toBe('static');
    expect(h.t).toBeCloseTo(expected, 5);
    expect(h.normal.x).toBeCloseTo(n.x, 5);
    expect(h.normal.z).toBeCloseTo(n.z, 5);
    // the contact point is on the box face
    expect(n.x * h.point.x + n.z * (h.point.z + 10)).toBeCloseTo(1, 5);
    // a thin ray reaches further than the fat sphere
    const ray = col.raycast(o, d, 40)!;
    expect(ray.t).toBeCloseTo((n.z * 10 - 1) / n.z, 5);
    expect(ray.t - h.t).toBeCloseTo(r / n.z, 5);
    // a sphere that passes beside the box when a ray would also miss, but grazes when fat
    expect(col.raycast(v3(4.5, 3, 0), d, 40)).toBeNull();
    expect(col.sphereCast(v3(4.5, 3, 0), d, 40, 1)).not.toBeNull();
    expect(col.sphereCast(v3(6, 3, 0), d, 40, 0.5)).toBeNull();
    // against the ground: stops one radius above it
    const g = col.sphereCast(v3(30, 10, 30), v3(0, -1, 0), 40, 0.75)!;
    expect(g.kind).toBe('terrain');
    expect(g.t).toBeCloseTo(9.25, 3);
    expect(g.point.y).toBeCloseTo(0, 3);
  });

  it('answers lineOfSight through and around a wall', () => {
    const col = new CollisionWorld(makeWorld({ height: (x, z) => Math.max(0, 6 - Math.hypot(x - 40, z) * 1.2), maxHeight: 6 }), [box(0, 2, -10, 5, 2, 0.3)]);
    const a = v3(0, 1.6, 0);
    expect(col.lineOfSight(a, v3(0, 1.6, -20))).toBe(false); // through the wall
    expect(col.lineOfSight(a, v3(14, 1.6, -20))).toBe(true); // around its end
    expect(col.lineOfSight(a, v3(0, 12, -20))).toBe(true); // over the top
    expect(col.lineOfSight(a, v3(0, 1.6, -9))).toBe(true); // in front of it
    expect(col.lineOfSight(a, v3(0, 0, -5))).toBe(true); // a point on the ground
    expect(col.lineOfSight(a, v3(80, 1.6, 0))).toBe(false); // a hill in the way
    expect(col.lineOfSight(a, v3(80, 1.6, 30))).toBe(true);
    // symmetric
    expect(col.lineOfSight(v3(0, 1.6, -20), a)).toBe(false);
    // a dynamic wall blocks too, unless ignored
    col.addDynamic({ id: 1, shape: box(8, 2, -10, 3, 2, 0.3), vy: 0, owner: 0 });
    expect(col.lineOfSight(a, v3(14, 1.6, -20))).toBe(false);
    expect(col.lineOfSight(a, v3(14, 1.6, -20), { ignoreDynId: 1 })).toBe(true);
  });

  it('answers groundHeight, overlapsSphere and queryDynamic', () => {
    const world = makeWorld({ height: (x) => x * 0.1 });
    const col = new CollisionWorld(world, [box(0, 1, 0, 2, 1, 2), cyl(10, 1, 0, 1, 4), box(0, 5, 0, 2, 0.5, 2)]);
    expect(col.groundHeight(0.5, 0.5, 2)).toBe(2); // the lower box top
    expect(col.groundHeight(0.5, 0.5, 6)).toBe(5.5); // the platform above it
    expect(col.groundHeight(0.5, 0.5, 0)).toBeCloseTo(0.05, 6); // under both: the terrain
    expect(col.groundHeight(10.2, 0, 10)).toBe(5);
    expect(col.groundHeight(30, 0, 100)).toBeCloseTo(3, 6);
    col.addDynamic({ id: 9, shape: cyl(30, 0, 0, 2, 7), vy: 0, owner: 0 });
    expect(col.groundHeight(30, 0, 100)).toBe(7);

    expect(col.overlapsSphere(v3(0, 3, 0), 0.5)).toBe(false);
    expect(col.overlapsSphere(v3(0, 2.4, 0), 0.5)).toBe(true);
    expect(col.overlapsSphere(v3(2.3, 1, 2.3), 0.5)).toBe(true); // near the corner
    expect(col.overlapsSphere(v3(2.4, 1, 2.4), 0.5)).toBe(false); // just past the corner
    expect(col.overlapsSphere(v3(-20, -1.6, 0), 0.5)).toBe(true); // terrain
    expect(col.overlapsSphere(v3(30, 5, 2.4), 0.5)).toBe(true);
    expect(col.overlapsSphere(v3(30, 5, 2.4), 0.5, { ignoreDynamic: true })).toBe(false);

    const ids = [99, 98, 97];
    expect(col.queryDynamic(v3(30, 5, 2.4), 0.5, ids)).toBe(1);
    expect(ids).toEqual([9]);
    expect(col.queryDynamic(v3(-30, 3, 0), 0.5, ids)).toBe(0);
    expect(ids).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Performance
// ---------------------------------------------------------------------------

describe('performance', () => {
  it('runs 20,000 controller steps in a 2,000-collider world well under a second', () => {
    let seed = 12345;
    const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 0) / 4294967296; };
    const colliders: Collider[] = [];
    for (let i = 0; i < 2000; i++) {
      const x = (rnd() - 0.5) * 300, z = (rnd() - 0.5) * 300;
      const k = i % 3;
      if (k === 0) colliders.push(box(x, 1, z, 0.5 + rnd() * 2, 0.2 + rnd() * 2, 0.5 + rnd() * 2, rnd() * 3));
      else if (k === 1) colliders.push(cyl(x, 0, z, 0.3 + rnd(), 0.3 + rnd() * 4));
      else colliders.push(sphere(x, 0.3, z, 0.5 + rnd()));
    }
    const r = rig({ height: (x, z) => Math.sin(x * 0.05) * 3 + Math.cos(z * 0.07) * 3, size: 400 }, colliders, v3(0, 5, 0));
    r.run(600, (i) => { r.input.moveY = 1; r.input.yaw = i * 0.01; }); // warm up
    const t0 = performance.now();
    let stuck = 0;
    for (let i = 0; i < 20000; i++) {
      r.input.moveY = 1;
      r.input.moveX = (i >> 7) % 3 - 1;
      r.input.yaw = Math.sin(i * 0.002) * 4;
      r.input.sprint = (i & 1024) !== 0;
      r.input.jump = i % 97 === 0;
      r.input.jumpPressed = r.input.jump;
      r.input.crouch = i % 400 > 370;
      const x = r.body.pos.x, z = r.body.pos.z;
      r.ctl.step(r.body, r.input, DT);
      if (Math.hypot(r.body.pos.x - x, r.body.pos.z - z) < 1e-4) stuck++;
    }
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(400);
    expect(Number.isFinite(r.body.pos.x + r.body.pos.y + r.body.pos.z)).toBe(true);
    expect(r.body.pos.y).toBeGreaterThanOrEqual(r.world.heightAt(r.body.pos.x, r.body.pos.z) - 1e-6);
    expect(stuck).toBeLessThan(2000); // keeps moving through the clutter
  });

  it('raycasts across a crowded world quickly', () => {
    let seed = 777;
    const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 0) / 4294967296; };
    const colliders: Collider[] = [];
    for (let i = 0; i < 3500; i++) colliders.push(box((rnd() - 0.5) * 700, 2, (rnd() - 0.5) * 700, 1 + rnd() * 2, 2, 1 + rnd() * 2, rnd() * 3));
    const col = new CollisionWorld(makeWorld({ maxHeight: 0 }), colliders);
    const out = makeRayHit();
    const o = v3(), d = v3();
    let hits = 0;
    const t0 = performance.now();
    for (let i = 0; i < 5000; i++) {
      const a = rnd() * Math.PI * 2;
      o.x = (rnd() - 0.5) * 600; o.y = 1.5; o.z = (rnd() - 0.5) * 600;
      d.x = Math.cos(a); d.y = 0; d.z = Math.sin(a);
      if (col.raycast(o, d, 120, undefined, out)) hits++;
    }
    const ms = performance.now() - t0;
    expect(hits).toBeGreaterThan(2500);
    expect(ms).toBeLessThan(250);
  });
});
