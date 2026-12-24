// Physics sandbox: a first-person walk-around on a small fake world, used to
// tune the character controller. Plain three.js materials, no game systems.
//
// Headless use: `window.__phys` exposes the body, controller, input and a few
// helpers (`run(n)` steps the simulation synchronously, `look` holds yaw/pitch).

import * as THREE from 'three';
import { clamp, dirFromYawPitch, smoothstep, v3, type Vec3 } from '../src/core/math';
import { FluidKind, Surface, SURFACE_NAMES, type Collider, type FluidSample, type IWorldQuery, type WorldData } from '../src/world/api';
import {
  CharacterController, CollisionWorld, MoveMode, makeMoveInput, makeRayHit,
  type DynamicCollider,
} from '../src/sim/physics';

// ---------------------------------------------------------------------------
// Fake world
// ---------------------------------------------------------------------------

const SIZE = 260;
const HALF = SIZE / 2;
const POND = { x: -52, z: 34, r: 20, level: -0.7 };
const LAVA = { x: 30, z: 62, r: 9, level: -0.4 };
const CLIFF = { x: 62, z: -40 };

function height(x: number, z: number): number {
  const d = Math.hypot(x, z);
  const hills = 2.6 * Math.sin(x * 0.045) * Math.cos(z * 0.05) + 1.3 * Math.sin(x * 0.11 + 1.3) * Math.sin(z * 0.09 + 0.4);
  let h = hills * smoothstep(30, 52, d);
  // pond bowl
  h -= 5.2 * smoothstep(POND.r + 3, 5, Math.hypot(x - POND.x, z - POND.z));
  // lava pit
  h -= 2.4 * smoothstep(LAVA.r + 2, 4, Math.hypot(x - LAVA.x, z - LAVA.z));
  // a steep-sided mound to slide off
  h += 13 * smoothstep(17, 6, Math.hypot(x - CLIFF.x, z - CLIFF.z));
  // a long even ramp (25°) and a too-steep one (50°) side by side
  if (x > -80 && x < -62 && z < -20 && z > -70) h = Math.max(h, Math.min(9, (-20 - z) * Math.tan((25 * Math.PI) / 180)));
  if (x > -98 && x < -84 && z < -20 && z > -70) h = Math.max(h, Math.min(9, (-20 - z) * Math.tan((50 * Math.PI) / 180)));
  return h;
}

function surface(x: number, z: number): Surface {
  if (x > -26 && x < -10 && z > -14 && z < 8) return Surface.Ice;
  if (x > 10 && x < 24 && z > 8 && z < 22) return Surface.Mud;
  if (Math.hypot(x - POND.x, z - POND.z) < POND.r + 4) return Surface.Sand;
  if (Math.hypot(x - LAVA.x, z - LAVA.z) < LAVA.r + 3) return Surface.Basalt;
  if (Math.hypot(x - CLIFF.x, z - CLIFF.z) < 18) return Surface.Rock;
  if (Math.hypot(x, z) < 30) return Surface.Dirt;
  return Surface.Grass;
}

const heightAt = (x: number, z: number): number => (x < -HALF || x > HALF || z < -HALF || z > HALF ? -30 : height(x, z));

const tmpFluid: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
const world: IWorldQuery = {
  data: { size: SIZE, cell: 1, res: SIZE + 1, maxHeight: 16, fluidBodies: [] } as unknown as WorldData,
  heightAt,
  normalAt(x, z, out = v3()) {
    const e = 0.5;
    const dx = heightAt(x + e, z) - heightAt(x - e, z);
    const dz = heightAt(x, z + e) - heightAt(x, z - e);
    const l = Math.hypot(dx, 2 * e, dz);
    out.x = -dx / l; out.y = (2 * e) / l; out.z = -dz / l;
    return out;
  },
  slopeAt(x, z) {
    const e = 0.5;
    return Math.atan(Math.hypot((heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e), (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e)));
  },
  surfaceAt: surface,
  regionAt: () => 0,
  fluidAt(x, z, out = tmpFluid) {
    let kind = FluidKind.None, level = 0;
    if (Math.hypot(x - POND.x, z - POND.z) < POND.r + 3) { kind = FluidKind.Water; level = POND.level; }
    else if (Math.hypot(x - LAVA.x, z - LAVA.z) < LAVA.r + 2) { kind = FluidKind.Lava; level = LAVA.level; }
    else return null;
    const depth = level - heightAt(x, z);
    if (depth <= 0) return null;
    out.kind = kind; out.level = level; out.depth = depth; out.bodyId = 1;
    return out;
  },
  distanceToWater: () => -1,
  inBounds: (x, z) => x >= -HALF && x <= HALF && z >= -HALF && z <= HALF,
  placeNameAt: () => 'Sandbox',
};

// ---- colliders ----

const colliders: Collider[] = [];
const box = (x: number, y: number, z: number, hx: number, hy: number, hz: number, yaw = 0, mat: Surface = Surface.Stone): void => {
  colliders.push({ kind: 'box', x, y, z, hx, hy, hz, yaw, mat });
};
const cyl = (x: number, y: number, z: number, r: number, h: number, mat: Surface = Surface.Stone): void => {
  colliders.push({ kind: 'cyl', x, y, z, r, h, mat });
};
const ball = (x: number, y: number, z: number, r: number, mat: Surface = Surface.Rock): void => {
  colliders.push({ kind: 'sphere', x, y, z, r, mat });
};

// Ledges of rising height: 0.25, 0.5 (steppable), 0.75, 1.0, 1.5 (not).
[0.25, 0.5, 0.75, 1.0, 1.5].forEach((h, i) => box(-8 + i * 4, h / 2, -12, 1.6, h / 2, 1.6, 0, Surface.Stone));
// Staircase (0.25 rise, 0.4 run) up to a deck 3 m high, with a rotated crate on it.
for (let i = 0; i < 12; i++) box(14, (i + 1) * 0.125, -8 - i * 0.4, 1.6, (i + 1) * 0.125, 0.2, 0, Surface.Wood);
box(14, 1.5, -16.6, 3.2, 1.5, 3.8, 0, Surface.Wood);
box(15, 3.6, -17.5, 0.6, 0.6, 0.6, 0.6, Surface.Bronze);
// A ramp made of thin slabs (0.08 m rise each) on the far side of the deck.
for (let i = 0; i < 36; i++) box(17.31 + (35 - i) * 0.22, (i + 1) * 0.04 + 0.06, -16.6, 0.11, (i + 1) * 0.04 + 0.06, 1.4, 0, Surface.Stone);
// Pillars to hop across.
cyl(-6, 0, 10, 0.7, 0.45, Surface.Stone);
cyl(-8.5, 0, 12, 0.7, 1.0, Surface.Stone);
cyl(-11, 0, 14.5, 0.7, 1.9, Surface.Stone);
cyl(-14, 0, 17.5, 0.9, 2.8, Surface.Bronze);
cyl(0, 0, 18, 3, 0.3, Surface.Bronze);
// Boulders.
ball(6, 0.2, 14, 1.6);
ball(9.5, -0.1, 16, 0.9);
// A beam to crouch under (1.3 m clearance) and a tunnel.
box(-2, 1.55, 6, 3, 0.25, 0.5, 0, Surface.Wood);
box(-5.2, 0.9, 6, 0.2, 0.9, 0.5, 0, Surface.Wood);
box(1.2, 0.9, 6, 0.2, 0.9, 0.5, 0, Surface.Wood);
// A wall built from flush segments, and a zig-zag of rotated ones.
for (let i = 0; i < 8; i++) box(26, 1.5, -6 + i * 2, 0.3, 1.5, 1, 0, Surface.Stone);
for (let i = 0; i < 6; i++) box(-18 - i * 2.4, 1.2, -22, 1.4, 1.2, 0.25, i % 2 === 0 ? 0.5 : -0.5, Surface.Stone);
// A jetty over the pond, 0.6 m above the water.
box(POND.x + 13, POND.level + 0.35, POND.z, 6, 0.25, 1.2, 0, Surface.Wood);
// A rail that only blocks projectiles and a screen that only blocks players.
colliders.push({ kind: 'box', x: 6, y: 0.5, z: -4, hx: 2, hy: 0.5, hz: 0.06, yaw: 0, mat: Surface.Bronze, noPlayer: true });
colliders.push({ kind: 'box', x: 6, y: 1.0, z: 2, hx: 2, hy: 1.0, hz: 0.06, yaw: 0, mat: Surface.Wood, noProjectile: true });

const collision = new CollisionWorld(world, colliders);
const controller = new CharacterController(collision);
const SPAWN = v3(0, 0, 4);
const body = controller.createBody(SPAWN, 0);
controller.teleport(body, SPAWN, true);
const input = makeMoveInput();
const look = { yaw: 0, pitch: 0 };

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9ec7e8);
scene.fog = new THREE.Fog(0x9ec7e8, 60, 230);
const camera = new THREE.PerspectiveCamera(80, 1, 0.05, 400);
camera.rotation.order = 'YXZ';
scene.add(new THREE.HemisphereLight(0xdfefff, 0x4a4436, 1.5));
const sun = new THREE.DirectionalLight(0xfff2d8, 2.2);
sun.position.set(60, 90, 30);
scene.add(sun);

const SURFACE_COLORS: Partial<Record<Surface, number>> = {
  [Surface.Grass]: 0x6c9a4a, [Surface.Dirt]: 0x9a7f5a, [Surface.Rock]: 0x8a8a86, [Surface.Sand]: 0xd9c690,
  [Surface.Basalt]: 0x3c3a40, [Surface.Ice]: 0xcfeaf6, [Surface.Mud]: 0x5b4632, [Surface.Wood]: 0xa9783f,
  [Surface.Bronze]: 0xb8863b, [Surface.Stone]: 0xb4ada0,
};
const colorOf = (s: Surface): number => SURFACE_COLORS[s] ?? 0x999999;

{
  const seg = 200;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, height(x, z));
    c.setHex(colorOf(surface(x, z)));
    // checker tint so that speed is readable
    const k = ((Math.floor(x / 4) + Math.floor(z / 4)) & 1) === 0 ? 1 : 0.9;
    col[i * 3] = c.r * k; col[i * 3 + 1] = c.g * k; col[i * 3 + 2] = c.b * k;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  scene.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true })));

  const water = new THREE.Mesh(new THREE.CircleGeometry(POND.r + 3, 48), new THREE.MeshLambertMaterial({ color: 0x2f7fb5, transparent: true, opacity: 0.6 }));
  water.rotation.x = -Math.PI / 2;
  water.position.set(POND.x, POND.level, POND.z);
  scene.add(water);
  const lava = new THREE.Mesh(new THREE.CircleGeometry(LAVA.r + 2, 40), new THREE.MeshBasicMaterial({ color: 0xff6a1a }));
  lava.rotation.x = -Math.PI / 2;
  lava.position.set(LAVA.x, LAVA.level, LAVA.z);
  scene.add(lava);
}

const matCache = new Map<string, THREE.Material>();
function materialFor(c: Collider): THREE.Material {
  const key = `${c.mat}|${c.noPlayer ? 'p' : ''}${c.noProjectile ? 'j' : ''}`;
  let m = matCache.get(key);
  if (!m) {
    const ghost = c.noPlayer === true || c.noProjectile === true;
    m = new THREE.MeshLambertMaterial({ color: colorOf(c.mat), transparent: ghost, opacity: ghost ? 0.45 : 1 });
    matCache.set(key, m);
  }
  return m;
}

function meshFor(c: Collider): THREE.Mesh {
  let mesh: THREE.Mesh;
  if (c.kind === 'box') {
    mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), materialFor(c));
  } else if (c.kind === 'cyl') {
    mesh = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 24), materialFor(c));
  } else {
    mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), materialFor(c));
  }
  syncMesh(mesh, c);
  return mesh;
}

function syncMesh(mesh: THREE.Mesh, c: Collider): void {
  if (c.kind === 'box') {
    mesh.position.set(c.x, c.y, c.z);
    mesh.scale.set(c.hx * 2, c.hy * 2, c.hz * 2);
    mesh.rotation.y = c.yaw;
  } else if (c.kind === 'cyl') {
    mesh.position.set(c.x, c.y + c.h / 2, c.z);
    mesh.scale.set(c.r, Math.max(0.001, c.h), c.r);
  } else {
    mesh.position.set(c.x, c.y, c.z);
    mesh.scale.setScalar(c.r);
  }
}

for (const c of colliders) scene.add(meshFor(c));

// A marker where the look ray lands (exercises raycast every frame).
const marker = new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff3355 }));
scene.add(marker);

// ---------------------------------------------------------------------------
// Dynamic colliders (constructs)
// ---------------------------------------------------------------------------

interface Construct {
  dyn: DynamicCollider;
  mesh: THREE.Mesh;
  /** Seconds left rising. */
  rise: number;
  life: number;
}
const constructs: Construct[] = [];
let nextId = 1;

function spawnPillar(): void {
  const p = body.pos;
  const base = heightAt(p.x, p.z) - 0.5;
  const dyn: DynamicCollider = { id: nextId++, shape: { kind: 'cyl', x: p.x, y: base, z: p.z, r: 1.1, h: 0.4, mat: Surface.Rock }, vy: 13, owner: 0 };
  collision.addDynamic(dyn);
  const mesh = meshFor(dyn.shape);
  scene.add(mesh);
  constructs.push({ dyn, mesh, rise: 0.32, life: 8 });
}

function spawnWall(): void {
  const d = dirFromYawPitch(look.yaw, 0);
  const x = body.pos.x + d.x * 3, z = body.pos.z + d.z * 3;
  const base = heightAt(x, z) - 0.3;
  const dyn: DynamicCollider = { id: nextId++, shape: { kind: 'box', x, y: base, z, hx: 2.2, hy: 0.3, hz: 0.35, yaw: look.yaw, mat: Surface.Rock }, vy: 10, owner: 0 };
  collision.addDynamic(dyn);
  const mesh = meshFor(dyn.shape);
  scene.add(mesh);
  constructs.push({ dyn, mesh, rise: 0.28, life: 8 });
}

/** A slab spawned around the feet, to test being pushed out. */
function spawnSlab(): void {
  const p = body.pos;
  const dyn: DynamicCollider = { id: nextId++, shape: { kind: 'box', x: p.x + 0.3, y: p.y + 1.2, z: p.z, hx: 0.45, hy: 1.2, hz: 2.5, yaw: look.yaw, mat: Surface.Ice }, vy: 0, owner: 0 };
  collision.addDynamic(dyn);
  const mesh = meshFor(dyn.shape);
  scene.add(mesh);
  constructs.push({ dyn, mesh, rise: 0, life: 6 });
}

function updateConstructs(dt: number): void {
  for (let i = constructs.length - 1; i >= 0; i--) {
    const c = constructs[i];
    const s = c.dyn.shape;
    if (c.rise > 0) {
      const step = Math.min(dt, c.rise);
      if (s.kind === 'cyl') s.h += c.dyn.vy * step;
      else if (s.kind === 'box') { s.hy += (c.dyn.vy * step) / 2; s.y += (c.dyn.vy * step) / 2; }
      c.rise -= dt;
      if (c.rise <= 0) c.dyn.vy = 0;
      collision.updateDynamic(c.dyn.id);
    }
    c.life -= dt;
    if (c.life <= 0) {
      collision.removeDynamic(c.dyn.id);
      scene.remove(c.mesh);
      constructs.splice(i, 1);
    }
  }
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const keys = new Set<string>();
let updraft = false;
const MODE_NAMES = ['Normal', 'Dash', 'Glide', 'Surf', 'Burrow', 'Fly', 'Locked', 'Ghost'];

function toggleMode(mode: MoveMode, duration = 0): void {
  controller.setMode(body, body.mode === mode ? MoveMode.Normal : mode, duration);
}

function onKeyDown(code: string): void {
  switch (code) {
    case 'Space': input.jump = true; input.jumpPressed = true; break;
    case 'Digit1': {
      const d = dirFromYawPitch(look.yaw, clamp(look.pitch, -0.5, 0.9));
      body.vel.x = d.x * 40; body.vel.y = d.y * 40; body.vel.z = d.z * 40;
      controller.setMode(body, MoveMode.Dash, 0.22);
      break;
    }
    case 'Digit2': toggleMode(MoveMode.Glide); break;
    case 'Digit3': {
      if (body.mode !== MoveMode.Surf) {
        const d = dirFromYawPitch(look.yaw, 0);
        const s = Math.max(16, Math.hypot(body.vel.x, body.vel.z));
        body.vel.x = d.x * s; body.vel.z = d.z * s;
      }
      toggleMode(MoveMode.Surf);
      break;
    }
    case 'Digit4': toggleMode(MoveMode.Burrow); break;
    case 'Digit5': toggleMode(MoveMode.Fly, 4); break;
    case 'Digit6': controller.setMode(body, MoveMode.Locked, 1.5); break;
    case 'Digit7': toggleMode(MoveMode.Ghost); break;
    case 'KeyK': {
      const d = dirFromYawPitch(look.yaw, 0);
      controller.applyImpulse(body, v3(-d.x * 14, 7, -d.z * 14), 0.5);
      break;
    }
    case 'KeyP': spawnPillar(); break;
    case 'KeyO': spawnWall(); break;
    case 'KeyI': spawnSlab(); break;
    case 'KeyJ': body.stats.airJumps = body.stats.airJumps > 0 ? 0 : 1; break;
    case 'KeyR': controller.setMode(body, MoveMode.Normal); controller.teleport(body, SPAWN, true); break;
    default: break;
  }
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code.startsWith('Arrow') || e.code === 'Tab') e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  onKeyDown(e.code);
});
window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (e.code === 'Space') input.jump = false;
});
window.addEventListener('blur', () => { keys.clear(); input.jump = false; });
canvas.addEventListener('click', () => { void canvas.requestPointerLock(); });
document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas) return;
  look.yaw -= e.movementX * 0.0023;
  look.pitch = clamp(look.pitch - e.movementY * 0.0023, -1.55, 1.55);
});

function readInput(dt: number): void {
  input.moveX = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  input.moveY = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  input.crouch = keys.has('ControlLeft') || keys.has('KeyC');
  input.sprint = keys.has('ShiftLeft');
  // arrow keys turn the view (handy without a mouse and for headless runs)
  look.yaw += ((keys.has('ArrowLeft') ? 1 : 0) - (keys.has('ArrowRight') ? 1 : 0)) * 2.2 * dt;
  look.pitch = clamp(look.pitch + ((keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0)) * 1.6 * dt, -1.55, 1.55);
  input.yaw = look.yaw;
  input.pitch = look.pitch;
  updraft = keys.has('KeyU');
}

// ---------------------------------------------------------------------------
// Simulation loop
// ---------------------------------------------------------------------------

const DT = 1 / 60;
let simTime = 0;
let steps = 0;
const log: string[] = [];
const counts = { jumped: 0, airJumped: 0, landed: 0, footstep: 0, slideStart: 0, enteredWater: 0, leftWater: 0, wallImpact: 0 };
let maxSpeed = 0;
let lastLand = 0;
let lastImpact = 0;
const prevEye = v3(), curEye = v3();
controller.eyePosition(body, curEye);
controller.eyePosition(body, prevEye);

function note(s: string): void {
  log.push(`${simTime.toFixed(2).padStart(7)}  ${s}`);
  if (log.length > 9) log.shift();
}

function fixedStep(): void {
  readInput(DT);
  updateConstructs(DT);
  if (updraft) body.externalAccel.y = 60;
  prevEye.x = curEye.x; prevEye.y = curEye.y; prevEye.z = curEye.z;
  controller.step(body, input, DT);
  input.jumpPressed = false;
  controller.eyePosition(body, curEye);
  simTime += DT;
  steps++;

  const ev = body.events;
  if (ev.jumped) { counts.jumped++; note('jumped'); }
  if (ev.airJumped) { counts.airJumped++; note('airJumped'); }
  if (ev.landed) { counts.landed++; lastLand = ev.landSpeed; note(`landed  ${ev.landSpeed.toFixed(1)} m/s`); }
  if (ev.slideStart) { counts.slideStart++; note('slideStart'); }
  if (ev.enteredWater) { counts.enteredWater++; note('enteredWater'); }
  if (ev.leftWater) { counts.leftWater++; note('leftWater'); }
  if (ev.wallImpact > 0) { counts.wallImpact++; lastImpact = ev.wallImpact; note(`wallImpact  ${ev.wallImpact.toFixed(1)} m/s`); }
  if (ev.footstep) counts.footstep++;
  const hs = Math.hypot(body.vel.x, body.vel.z);
  if (hs > maxSpeed) maxSpeed = hs;
}

const hud = document.getElementById('hud')!;
const logEl = document.getElementById('log')!;
document.getElementById('help')!.textContent = [
  'click: capture mouse   WASD move   Space jump',
  'Ctrl/C crouch + slide   Shift sprint   arrows look',
  '1 dash   2 glide   3 surf   4 burrow   5 fly',
  '6 locked   7 ghost   K knockback   U updraft (hold)',
  'P pillar under feet   O wall ahead   I slab on me',
  'J toggle double jump   R reset',
].join('\n');

const hit = makeRayHit();
const rayDir = v3();

function drawHud(fps: number): void {
  const b = body;
  const hs = Math.hypot(b.vel.x, b.vel.z);
  const flags = [b.grounded ? 'GROUND' : 'air', b.crouching ? 'crouch' : '', b.sliding ? 'SLIDE' : '', b.sprinting ? 'sprint' : '', b.swimming ? 'SWIM' : '', b.stagger > 0 ? 'stagger' : '']
    .filter(Boolean).join(' ');
  const fluid = b.fluidKind === FluidKind.Water ? 'water' : b.fluidKind === FluidKind.Lava ? 'lava' : b.fluidKind === FluidKind.Spring ? 'spring' : '-';
  hud.textContent = [
    `speed   ${hs.toFixed(2).padStart(6)} m/s   vy ${b.vel.y.toFixed(2).padStart(6)}   max ${maxSpeed.toFixed(1)}`,
    `pos     ${b.pos.x.toFixed(2)}  ${b.pos.y.toFixed(2)}  ${b.pos.z.toFixed(2)}`,
    `state   ${flags}`,
    `mode    ${MODE_NAMES[b.mode]}${b.modeTime > 0 ? ` ${b.modeTime.toFixed(2)}s` : ''}`,
    `ground  ${b.grounded ? SURFACE_NAMES[b.groundSurface] : '-'}${b.groundDynId >= 0 ? `  dyn#${b.groundDynId}` : ''}   slope ${(Math.acos(clamp(b.groundNormal.y, -1, 1)) * 57.3).toFixed(0)}°`,
    `fluid   ${fluid}  depth ${b.waterDepth.toFixed(2)}`,
    `height  ${b.height.toFixed(2)}   airTime ${b.airTime.toFixed(2)}   airJumps ${b.stats.airJumps - b.airJumpsUsed}/${b.stats.airJumps}`,
    `aim     ${aimText}`,
    `steps   ${counts.footstep}   land ${lastLand.toFixed(1)}   impact ${lastImpact.toFixed(1)}   ${fps.toFixed(0)} fps`,
  ].join('\n');
  logEl.textContent = log.length ? log.join('\n') : 'events appear here';
}

let aimText = '-';
function updateAim(eye: Vec3): void {
  dirFromYawPitch(look.yaw, look.pitch, rayDir);
  const h = collision.raycast(eye, rayDir, 150, { hitFluid: true }, hit);
  if (h) {
    marker.visible = true;
    marker.position.set(h.point.x, h.point.y, h.point.z);
    marker.scale.setScalar(Math.max(1, h.t * 0.12));
    aimText = `${h.kind} ${h.kind === 'fluid' ? '' : SURFACE_NAMES[h.surface]} ${h.t.toFixed(1)} m`;
  } else {
    marker.visible = false;
    aimText = '-';
  }
}

function resize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
let acc = 0;
let fps = 60;
const eye = v3();
function frame(now: number): void {
  let frameDt = (now - last) / 1000;
  last = now;
  if (frameDt > 0.25) frameDt = 0.25;
  if (frameDt > 0) fps += (1 / frameDt - fps) * 0.05;
  acc += frameDt;
  let n = 0;
  while (acc >= DT && n < 10) { fixedStep(); acc -= DT; n++; }
  if (n === 10) acc = 0;
  const a = acc / DT;
  eye.x = prevEye.x + (curEye.x - prevEye.x) * a;
  eye.y = prevEye.y + (curEye.y - prevEye.y) * a;
  eye.z = prevEye.z + (curEye.z - prevEye.z) * a;
  camera.position.set(eye.x, eye.y, eye.z);
  camera.rotation.set(look.pitch, look.yaw, 0);
  for (const c of constructs) syncMesh(c.mesh, c.dyn.shape);
  updateAim(eye);
  renderer.render(scene, camera);
  drawHud(fps);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------------------
// Headless hooks
// ---------------------------------------------------------------------------

declare global {
  interface Window {
    __phys: unknown;
  }
}

window.__phys = {
  body, controller, input, collision, world, look, counts, log, keys,
  MoveMode: { Normal: MoveMode.Normal, Dash: MoveMode.Dash, Glide: MoveMode.Glide, Surf: MoveMode.Surf, Burrow: MoveMode.Burrow, Fly: MoveMode.Fly, Locked: MoveMode.Locked, Ghost: MoveMode.Ghost },
  /** Step the simulation `n` times right now with the current keys / look. */
  run(n: number): void { for (let i = 0; i < n; i++) fixedStep(); },
  /** Hold or release a key by code, as if pressed. */
  key(code: string, down: boolean): void {
    if (down) { if (!keys.has(code)) { keys.add(code); onKeyDown(code); } } else { keys.delete(code); if (code === 'Space') input.jump = false; }
  },
  teleport(x: number, y: number, z: number, snap = true): void { controller.teleport(body, v3(x, y, z), snap); },
  spawnPillar, spawnWall, spawnSlab,
  state(): Record<string, unknown> {
    return {
      pos: { ...body.pos }, vel: { ...body.vel }, speed: Math.hypot(body.vel.x, body.vel.z), grounded: body.grounded,
      mode: MODE_NAMES[body.mode], swimming: body.swimming, sliding: body.sliding, crouching: body.crouching,
      waterDepth: body.waterDepth, fluidKind: body.fluidKind, height: body.height, steps, counts: { ...counts },
    };
  },
};
