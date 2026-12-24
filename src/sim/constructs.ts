// Constructs: walls, pillars, slabs, ice sheets, domes and rings raised by
// fighters. Positions snap to a 1 m grid and yaw to 15° so that every client
// builds exactly the same colliders from the spawn event. They rise out of the
// ground over `riseTime` (carrying, then launching, whoever stands on top) and
// expire by time on every client alike. Their health belongs to the host.

import { v3, type Vec3 } from '../core/math';
import { FluidKind, type BoxCollider, type CylinderCollider, type FluidSample } from '../world/api';
import { MoveMode, type DynamicCollider } from './physics/api';
import { constructDamage, SLUMP_SECONDS, spawnChemZone } from './chemistry';
import type { SimFighter } from './fighter';
import { constructDef } from './registry';
import { cloneSpec, sendHit } from './resolve';
import type { Sim } from './sim';
import { TUNING, type Construct, type ConstructDef, type Verb } from './types';

export interface SimConstruct extends Construct {
  parts: DynamicCollider[];
  /** Resting height of each part's `y` once fully risen. */
  partY: number[];
  /** Parts from this index on do not rise: they stand in place from the start (a dome's lid). */
  fixedFrom: number;
  /** Distance the construct rises: its height (or thickness for slabs and sheets). */
  height: number;
  risen: boolean;
}

/** Dynamic collider ids are `construct id × PART_STRIDE + part index`. */
export const PART_STRIDE = 32;
const GRID = 1;
const YAW_STEP = Math.PI / 12;
const DOME_SEGMENTS = 8;
const DOME_THICKNESS = 0.5;
const scratchFluid: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
const upS: Vec3 = v3(0, 1, 0);

export const snapGrid = (x: number): number => Math.round(x / GRID) * GRID;
export const snapYaw = (yaw: number): number => Math.round(yaw / YAW_STEP) * YAW_STEP;

/** Where the base of a construct sits for a requested position (already snapped in x, z). */
export function constructBaseY(sim: Sim, def: ConstructDef, x: number, y: number, z: number, scale: number): number {
  const ground = sim.col.groundHeight(x, z, y + 0.5);
  if (def.shape === 'sheet') {
    // sheets float on open water
    const f = sim.world.fluidAt(x, z, scratchFluid);
    if (f && f.kind !== FluidKind.Lava && f.level > ground + 0.1) return f.level - def.size[1] * scale + 0.06;
    return ground;
  }
  if (def.shape === 'slab') {
    // slabs may be laid in the air as bridges
    return y > ground + 0.25 ? Math.round(y * 4) / 4 : ground;
  }
  return ground;
}

function box(def: ConstructDef, x: number, y: number, z: number, hx: number, hy: number, hz: number, yaw: number): BoxCollider {
  const c: BoxCollider = { kind: 'box', x, y, z, hx, hy, hz, yaw, mat: def.surface, tag: `construct:${def.arch}` };
  if (def.noPlayer) c.noPlayer = true;
  return c;
}
function cyl(def: ConstructDef, x: number, y: number, z: number, r: number, h: number): CylinderCollider {
  const c: CylinderCollider = { kind: 'cyl', x, y, z, r, h, mat: def.surface, tag: `construct:${def.arch}` };
  if (def.noPlayer) c.noPlayer = true;
  return c;
}

/** Build the collider parts of a construct at full rise. Box `y` is the centre, cylinder `y` the base. */
function buildParts(c: SimConstruct): void {
  const def = c.def;
  const s = c.scale;
  const sx = def.size[0] * s, sy = def.size[1] * s, sz = def.size[2] * s;
  const { x, y, z } = c.pos;
  const shapes: (BoxCollider | CylinderCollider)[] = [];
  let fixedFrom = -1;
  switch (def.shape) {
    case 'wall':
    case 'slab':
    case 'sheet':
      shapes.push(box(def, x, y + sy / 2, z, sx / 2, sy / 2, sz / 2, c.yaw));
      break;
    case 'pillar':
      shapes.push(cyl(def, x, y, z, sx / 2, sy));
      break;
    case 'dome': {
      // a hollow shell: a ring of wall segments that rise, and a lid that is there from the start
      // (it must not come up under the feet of those inside)
      const R = sx / 2;
      const half = R * Math.tan(Math.PI / DOME_SEGMENTS) + 0.05;
      for (let k = 0; k < DOME_SEGMENTS; k++) {
        const a = c.yaw + (k / DOME_SEGMENTS) * Math.PI * 2;
        const cx = x + Math.cos(a) * R, cz = z + Math.sin(a) * R;
        shapes.push(box(def, cx, y + sy / 2, cz, half, sy / 2, DOME_THICKNESS / 2, Math.atan2(-Math.cos(a), -Math.sin(a))));
      }
      fixedFrom = shapes.length;
      shapes.push(box(def, x, y + sy - DOME_THICKNESS / 2, z, R * 0.8, DOME_THICKNESS / 2, R * 0.8, c.yaw));
      break;
    }
    default: {
      // ring: `count` pillars around the circle
      const R = sx / 2;
      const count = Math.max(3, Math.min(PART_STRIDE - 1, Math.floor(def.count ?? 8)));
      const pr = Math.max(0.3, Math.min(0.7, (Math.PI * R) / count * 0.6));
      for (let k = 0; k < count; k++) {
        const a = c.yaw + (k / count) * Math.PI * 2;
        const px = x + Math.cos(a) * R, pz = z + Math.sin(a) * R;
        // every pillar stands at the construct's base height, so that all clients agree
        shapes.push(cyl(def, px, y, pz, pr, sy));
      }
      break;
    }
  }
  c.parts.length = 0;
  c.partY.length = 0;
  c.fixedFrom = fixedFrom < 0 ? shapes.length : fixedFrom;
  for (let i = 0; i < shapes.length; i++) {
    c.parts.push({ id: c.id * PART_STRIDE + i, shape: shapes[i], vy: 0, owner: c.owner });
    c.partY.push(shapes[i].y);
  }
}

export function createConstruct(
  id: number, arch: string, owner: number, team: number, born: number,
  pos: Vec3, yaw: number, scale: number, life: number, local: boolean,
): SimConstruct {
  const def = constructDef(arch);
  const c: SimConstruct = {
    kind: 'con', id, arch, owner, team, born, local, alive: true, charge: 0,
    pos: v3(pos.x, pos.y, pos.z),
    def, yaw, scale,
    hp: def.hp,
    until: born + life,
    rise: 0,
    slumpUntil: 0,
    parts: [], partY: [], fixedFrom: 0,
    height: def.size[1] * scale,
    risen: false,
  };
  buildParts(c);
  return c;
}

/** Put the parts where the current rise says and register them with the collision world. */
export function placeConstruct(sim: Sim, c: SimConstruct): void {
  setRise(sim, c, riseAt(c, sim.time));
  for (let i = 0; i < c.parts.length; i++) sim.col.addDynamic(c.parts[i]);
}

function riseAt(c: SimConstruct, now: number): number {
  const t = c.def.riseTime;
  if (!(t > 0)) return 1;
  const k = (now - c.born) / t;
  return k < 0 ? 0 : k > 1 ? 1 : k;
}

function setRise(sim: Sim, c: SimConstruct, k: number): void {
  c.rise = k;
  const sunk = c.height * (1 - k);
  const rising = k < 1 && c.def.riseTime > 0;
  const vy = rising ? c.height / c.def.riseTime : 0;
  for (let i = 0; i < c.parts.length; i++) {
    const part = c.parts[i];
    const rises = i < c.fixedFrom;
    part.shape.y = rises ? c.partY[i] - sunk : c.partY[i];
    part.vy = rises ? vy : 0;
    sim.col.updateDynamic(part.id);
  }
  c.risen = !rising;
}

/** Rise and expiry: the same on every client. */
export function updateConstruct(sim: Sim, c: SimConstruct): void {
  if (!c.alive) return;
  const now = sim.time;
  if (now >= c.until) {
    sim.dropEntity(c, 'expire', c.pos, null, c.def.surface, false);
    return;
  }
  if (!c.risen) setRise(sim, c, riseAt(c, now));
}

export function removeConstructColliders(sim: Sim, c: SimConstruct): void {
  for (let i = 0; i < c.parts.length; i++) sim.col.removeDynamic(c.parts[i].id);
}

/** Horizontal overlap between a circle and a part's footprint; `inside` reports whether the centre is within it. */
function footprint(part: DynamicCollider, x: number, z: number, r: number): 0 | 1 | 2 {
  const s = part.shape;
  if (s.kind === 'cyl') {
    const d = Math.hypot(x - s.x, z - s.z);
    if (d >= s.r + r) return 0;
    return d <= s.r ? 2 : 1;
  }
  if (s.kind === 'box') {
    const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
    const dx = x - s.x, dz = z - s.z;
    const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
    const ex = Math.abs(lx) - s.hx, ez = Math.abs(lz) - s.hz;
    if (ex <= 0 && ez <= 0) return 2;
    const ox = ex > 0 ? ex : 0, oz = ez > 0 ? ez : 0;
    return ox * ox + oz * oz < r * r ? 1 : 0;
  }
  return 0;
}

/** True if a sphere touches any part of the construct where it stands now. */
export function constructTouchesSphere(c: SimConstruct, center: Vec3, radius: number): boolean {
  for (let k = 0; k < c.parts.length; k++) {
    const s = c.parts[k].shape;
    const bottom = s.kind === 'box' ? s.y - s.hy : s.y;
    const top = s.kind === 'box' ? s.y + s.hy : s.kind === 'cyl' ? s.y + s.h : s.y;
    if (center.y + radius < bottom || center.y - radius > top) continue;
    if (footprint(c.parts[k], center.x, center.z, radius) !== 0) return true;
  }
  return false;
}

/**
 * A construct may not rise inside a fighter. Standing squarely on the footprint is
 * fine (they ride it up); merely overlapping its edge, or standing below a part
 * that appears in the air, is not.
 */
export function constructBlocked(sim: Sim, c: SimConstruct): boolean {
  if (c.def.noPlayer) return false;
  const list = sim.fighterList;
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    if (!f.alive) continue;
    const b = f.body;
    if (b.mode === MoveMode.Ghost || b.mode === MoveMode.Burrow) continue;
    const r = b.radius * f.rt.scale;
    const feet = b.pos.y, head = feet + b.height * f.rt.scale;
    for (let k = 0; k < c.parts.length; k++) {
      const part = c.parts[k];
      const s = part.shape;
      const bottom = s.kind === 'box' ? c.partY[k] - s.hy : c.partY[k];
      const top = s.kind === 'box' ? c.partY[k] + s.hy : s.kind === 'cyl' ? c.partY[k] + s.h : c.partY[k];
      const rises = c.def.riseTime > 0 && k < c.fixedFrom;
      const lowest = bottom - (rises ? c.height : 0);
      if (head <= lowest + 0.05 || feet >= top - 0.05) continue;
      const o = footprint(part, b.pos.x, b.pos.z, r);
      if (o === 0) continue;
      // underfoot: the part comes up from below the feet and the fighter is centred on it
      const underfoot = o === 2 && rises && feet >= top - c.height - 0.35;
      if (!underfoot) return true;
    }
  }
  return false;
}

/** Owner side: hit the enemies standing where the construct rises. */
export function constructRiseHit(sim: Sim, c: SimConstruct, owner: SimFighter): void {
  const hit = c.def.riseHit;
  if (!hit) return;
  const list = sim.fighterList;
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    if (!f.alive || f === owner || !sim.isEnemy(owner, f)) continue;
    const b = f.body;
    const r = b.radius * f.rt.scale;
    if (b.pos.y > c.pos.y + c.height + 0.5 || b.pos.y + b.height * f.rt.scale < c.pos.y - 0.5) continue;
    let touching = false;
    for (let k = 0; k < c.fixedFrom && !touching; k++) touching = footprint(c.parts[k], b.pos.x, b.pos.z, r) !== 0;
    if (!touching) continue;
    sendHit(sim, owner, f, cloneSpec(hit), { dir: upS, entity: c.id, ability: c.arch }, false, false);
  }
}

/**
 * Per-fighter and global caps: the oldest construct crumbles. Deterministic from the
 * set of constructs alone, so every client drops the same ones without a message.
 */
export function enforceConstructCaps(sim: Sim, ownerId: number): void {
  const list = sim.constructList;
  for (let pass = 0; pass < 2; pass++) {
    const cap = pass === 0 ? TUNING.maxConstructsPerFighter : TUNING.maxConstructs;
    for (;;) {
      let count = 0;
      let oldest: SimConstruct | null = null;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (!c.alive || (pass === 0 && c.owner !== ownerId)) continue;
        count++;
        if (!oldest || c.born < oldest.born || (c.born === oldest.born && c.id < oldest.id)) oldest = c;
      }
      if (count <= cap || !oldest) break;
      sim.dropEntity(oldest, 'destroyed', oldest.pos, null, oldest.def.surface, false);
    }
  }
}

/** Host: apply a damage claim to a construct and tell everyone its new health. */
export function hostDamageConstruct(sim: Sim, c: SimConstruct, dmg: number, verb: Verb, by: number, point: Vec3): void {
  if (!c.alive || !(dmg >= 0)) return;
  const now = sim.time;
  const rx = constructDamage(c.def, verb, c.slumpUntil > now);
  const slumpUntil = rx.slump ? now + SLUMP_SECONDS : c.slumpUntil;
  const dealt = dmg * rx.mul;
  const hp = Math.max(0, c.hp - dealt);
  sim.net.send({ t: 'chp', id: c.id, hp, dmg: dealt, by, p: [point.x, point.y, point.z], sl: slumpUntil }, 'all');
  applyConstructHp(sim, c, hp, dealt, by, point, slumpUntil);
}

/** Everyone: a construct's health changed. At zero it is removed and `onDestroy` runs for its owner. */
export function applyConstructHp(sim: Sim, c: SimConstruct, hp: number, dmg: number, by: number, point: Vec3, slumpUntil: number): void {
  if (!c.alive) return;
  const newlySlumped = slumpUntil > sim.time && c.slumpUntil <= sim.time;
  c.hp = hp;
  c.slumpUntil = slumpUntil;
  const pos = v3(point.x, point.y, point.z);
  sim.events.emit('constructHit', { c, damage: dmg, hp, pos, by });
  const owner = sim.fighters.get(c.owner);
  if (newlySlumped && c.local && owner) sim.cue('chem.slump', owner, { pos: c.pos, scale: c.height, dur: SLUMP_SECONDS });
  if (hp > 0) return;
  const slumped = slumpUntil > sim.time;
  sim.dropEntity(c, 'destroyed', c.pos, null, c.def.surface, false);
  const breaker = sim.fighters.get(by);
  if (breaker) breaker.stats.constructsBroken++;
  if (!c.local || !owner) return;
  if (c.def.onDestroy) {
    try { c.def.onDestroy(sim, c, by); } catch (err) { console.error(`[sim] ${c.def.arch} onDestroy threw`, err); }
  }
  // a Slumped construct falls apart into mud
  if (slumped && c.def.element === 'earth') spawnChemZone(sim, owner, 'chem.mud', c.pos);
}
