// Projectiles. Every client simulates every projectile from its spawn event
// with the same code (straight, gravity, hugGround, homing, bounces, range,
// life), so they look the same everywhere. Only the owner's copy has
// consequences: it tests fighters (swept sphere against the capsules this
// client displays), constructs and zones, runs the hooks, explodes, leaves
// zones / constructs behind and broadcasts the removal. Other copies stop
// where they meet the world and wait for the owner's word.

import { v3, type Vec3 } from '../core/math';
import { FluidKind, Surface, type FluidSample } from '../world/api';
import { MoveMode, type CastOptions, type RayHit } from './physics/api';
import { chemProjectile, chemWorld } from './chemistry';
import type { SimFighter } from './fighter';
import { projectileDef } from './registry';
import { cloneSpec, sendHit } from './resolve';
import type { Sim } from './sim';
import { TUNING, type HitSpec, type Projectile, type ProjectileDef, type Range2, type RemoveReason } from './types';

export interface SimProjectile extends Projectile {
  /** Zone ids already entered (projectile dampening, Flashfire). */
  zonesSeen: number[];
  /** Ability that cast it, for hit results. */
  ability: string;
}

/** Height a ground-hugging projectile climbs in one step before it counts as a wall. */
const HUG_MAX_STEP = 1.2;
/** Drop that ends a ground-hugging projectile. */
const HUG_MAX_DROP = 3;
/** Speed kept along the normal when bouncing. */
const BOUNCE_RESTITUTION = 0.6;
/** Leftovers (zones, constructs) need ground within this distance below the impact. */
const LEAVE_MAX_DROP = 6;
/** A stopped non-owner copy is dropped this long after its life would have ended. */
const STOPPED_GRACE = 1;
/** Longest age a remote copy is fast-forwarded by when it spawns. */
const MAX_CATCH_UP = 0.5;

const castOpts: CastOptions = { projectile: true };
const wallOpts: CastOptions = { projectile: true };
const rayHit: RayHit = { t: 0, point: v3(), normal: v3(0, 1, 0), kind: 'terrain', surface: Surface.Grass };
const scratchFluid: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
const dirS: Vec3 = v3();
const posS: Vec3 = v3();
const fromS: Vec3 = v3();
const upS: Vec3 = v3(0, 1, 0);
let sweepT = 0;

export const lerpRange = (r: number | Range2, charge: number): number =>
  typeof r === 'number' ? r : r[0] + (r[1] - r[0]) * (charge < 0 ? 0 : charge > 1 ? 1 : charge);

export function createProjectile(
  sim: Sim, id: number, arch: string, owner: number, team: number, born: number,
  pos: Vec3, dir: Vec3, charge: number, damageMul: number, target: number, turns: number, local: boolean,
): SimProjectile {
  const def = projectileDef(arch);
  const speed = lerpRange(def.speed, charge) * Math.pow(TUNING.turnSpeedMul, turns);
  let dx = dir.x, dy = dir.y, dz = dir.z;
  const l = Math.hypot(dx, dy, dz);
  if (l > 1e-9) { dx /= l; dy /= l; dz /= l; } else { dx = 0; dy = 0; dz = -1; }
  const p: SimProjectile = {
    kind: 'proj', id, arch, owner, team, born, local, alive: true, charge,
    pos: v3(pos.x, pos.y, pos.z),
    def,
    vel: v3(dx * speed, dy * speed, dz * speed),
    radius: lerpRange(def.radius, charge),
    travelled: 0,
    damageMul,
    hitIds: [],
    bouncesLeft: def.bounces ?? 0,
    turns,
    target,
    stopped: false,
    zonesSeen: [],
    ability: sim.releaseFighter && sim.releaseFighter.id === owner && sim.releaseAbility ? sim.releaseAbility : arch,
  };
  if (def.hugGround) {
    p.vel.y = 0;
    const hl = Math.hypot(p.vel.x, p.vel.z);
    if (hl > 1e-6) { p.vel.x *= speed / hl; p.vel.z *= speed / hl; } else { p.vel.z = -speed; }
    p.pos.y = sim.col.groundHeight(p.pos.x, p.pos.z, p.pos.y) + p.radius;
  }
  return p;
}

/** Bring a remote copy up to date with its age. */
export function catchUpProjectile(sim: Sim, p: SimProjectile): void {
  let age = sim.time - p.born;
  if (age > MAX_CATCH_UP) age = MAX_CATCH_UP;
  const step = 1 / 60;
  while (age > step * 0.5 && p.alive && !p.stopped) {
    updateProjectile(sim, p, step);
    age -= step;
  }
}

/** The hit a projectile deals, with its charge scaling. */
export function projectileSpec(p: Projectile): HitSpec {
  const def = p.def;
  const s = cloneSpec(def.hit);
  if (def.damage) s.damage = lerpRange(def.damage, p.charge);
  if (def.knock) s.knock = lerpRange(def.knock, p.charge);
  return s;
}

function falloffMul(def: ProjectileDef, travelled: number): number {
  const f = def.falloff;
  if (!f || travelled <= f.start) return 1;
  if (travelled >= f.end || f.end <= f.start) return f.min;
  return 1 + (f.min - 1) * ((travelled - f.start) / (f.end - f.start));
}

/**
 * Sweep a sphere of radius `pr` from `p0` along unit `d` for `len` against a fighter's capsule
 * (as this client displays it). Returns the distance to first contact (0 when it starts
 * touching), or -1 for a miss.
 */
export function sweepFighter(p0: Vec3, d: Vec3, len: number, pr: number, f: SimFighter): number {
  const b = f.body;
  const s = f.rt.scale;
  const r = b.radius * s;
  const R = pr + r;
  const h = b.height * s;
  const axis = h > 2 * r ? h - 2 * r : 0;
  // relative to the centre of the lower cap
  const wx = p0.x - b.pos.x, wy = p0.y - (b.pos.y + r), wz = p0.z - b.pos.z;
  const reach = len + R;
  const h2 = wx * wx + wz * wz;
  if (h2 > reach * reach || wy > reach + axis || wy < -reach) return -1;
  const R2 = R * R;
  if (h2 <= R2 && wy >= 0 && wy <= axis) return 0; // starts inside the side
  let best = -1;
  // the side: an upright cylinder between the two cap centres
  const a = d.x * d.x + d.z * d.z;
  if (a > 1e-9) {
    const hb = wx * d.x + wz * d.z;
    const disc = hb * hb - a * (h2 - R2);
    if (disc >= 0) {
      const t = (-hb - Math.sqrt(disc)) / a;
      if (t >= 0 && t <= len) {
        const y = wy + d.y * t;
        if (y >= 0 && y <= axis) best = t;
      }
    }
  }
  // the two caps: spheres around the ends of the axis
  for (let k = 0; k < 2; k++) {
    const cy = k === 0 ? wy : wy - axis;
    const c = h2 + cy * cy - R2;
    if (c <= 0) return 0; // starts inside a cap
    const bq = wx * d.x + cy * d.y + wz * d.z;
    if (bq < 0) {
      const disc = bq * bq - c;
      if (disc >= 0) {
        const t = -bq - Math.sqrt(disc);
        if (t <= len && (best < 0 || t < best)) best = t;
      }
    }
    if (axis === 0) break;
  }
  return best;
}

function findVictim(sim: Sim, p: SimProjectile, owner: SimFighter | undefined, from: Vec3, d: Vec3, len: number): SimFighter | null {
  const list = sim.fighterList;
  const rules = sim.rules;
  let best: SimFighter | null = null;
  let bestT = len;
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    if (!f.alive || f.id === p.owner) continue;
    const mode = f.body.mode;
    if (mode === MoveMode.Ghost || mode === MoveMode.Burrow) continue;
    if (!rules.friendlyFire) {
      const team = owner ? owner.team : p.team;
      if (team !== 0 && team === f.team) continue;
    }
    if (p.hitIds.length > 0 && p.hitIds.indexOf(f.id) >= 0) continue;
    const t = sweepFighter(from, d, bestT, p.radius, f);
    if (t >= 0 && t <= bestT) {
      best = f;
      bestT = t;
    }
  }
  sweepT = bestT;
  return best;
}

/**
 * Owner side: the projectile is over. Removes it everywhere, then explodes,
 * leaves its zone / construct, touches the world with its verb and runs `onEnd`.
 */
export function endProjectile(
  sim: Sim, p: SimProjectile, reason: RemoveReason, pos: Vec3, normal: Vec3 | null, surface: Surface | null,
): void {
  if (!p.alive) return;
  const def = p.def;
  const at = v3(pos.x, pos.y, pos.z);
  // where its centre is: a blast starts in the open, not inside the surface it struck
  const centre = v3(p.pos.x, p.pos.y, p.pos.z);
  const n = normal ? v3(normal.x, normal.y, normal.z) : null;
  sim.dropEntity(p, reason, at, n, surface, true);
  const owner = sim.fighters.get(p.owner);
  if (!owner || !owner.local) return;
  const real = reason === 'hit' || reason === 'world' || reason === 'expire';
  if (real) {
    if (def.explode) {
      const spec = def.explode.hit ? cloneSpec(def.explode.hit) : projectileSpec(p);
      sim.hitSphere(owner, centre, lerpRange(def.explode.radius, p.charge), spec, {
        falloff: def.explode.falloff ?? 0.5, self: def.explode.self === true, allies: sim.rules.friendlyFire,
        entity: p.id, scale: p.damageMul, ability: p.ability, ignore: p.hitIds,
      });
    } else if (reason === 'world') {
      chemWorld(sim, owner, def.hit.verb, at, 1.2);
    }
    if (def.leaveZone || def.leaveConstruct) {
      const ground = sim.col.groundHeight(at.x, at.z, at.y + 0.3);
      if (at.y - ground <= LEAVE_MAX_DROP) {
        const g = v3(at.x, ground, at.z);
        if (def.leaveZone) sim.spawnZone(owner, def.leaveZone, g, { charge: p.charge });
        if (def.leaveConstruct) sim.raiseConstruct(owner, def.leaveConstruct, g, undefined, true);
      }
    }
  }
  if (def.onEnd) {
    try { def.onEnd(sim, p, reason, at, n); } catch (err) { console.error(`[sim] ${def.arch} onEnd threw`, err); }
  }
}

function applyHit(sim: Sim, p: SimProjectile, owner: SimFighter, victim: SimFighter, d: Vec3, point: Vec3): void {
  const def = p.def;
  p.hitIds.push(victim.id);
  sendHit(sim, owner, victim, projectileSpec(p), {
    dir: d, point, entity: p.id, scale: p.damageMul * falloffMul(def, p.travelled), ability: p.ability,
  }, true, false);
  if (def.onHitFighter) {
    try { def.onHitFighter(sim, p, victim); } catch (err) { console.error(`[sim] ${def.arch} onHitFighter threw`, err); }
  }
}

/** Zones that dampen or destroy projectiles of their owner's enemies. Returns false if the projectile ended. */
function dampen(sim: Sim, p: SimProjectile): boolean {
  const zones = sim.zoneList;
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    const mul = z.def.projectileMul;
    if (mul === undefined || !z.alive || z.owner === p.owner) continue;
    if (z.team !== 0 && z.team === p.team) continue;
    const dx = p.pos.x - z.pos.x, dz = p.pos.z - z.pos.z;
    if (dx * dx + dz * dz > z.radius * z.radius || p.pos.y < z.pos.y - 1 || p.pos.y > z.pos.y + z.def.height) continue;
    if (p.zonesSeen.indexOf(z.id) >= 0) continue;
    p.zonesSeen.push(z.id);
    if (mul <= 0) {
      if (p.local) endProjectile(sim, p, 'cancel', p.pos, null, null);
      else p.stopped = true;
      return false;
    }
    p.vel.x *= mul; p.vel.y *= mul; p.vel.z *= mul;
    p.damageMul *= mul;
  }
  return true;
}

function steer(sim: Sim, p: SimProjectile, dt: number): void {
  const t = sim.fighters.get(p.target);
  if (!t || !t.alive) return;
  const v = p.vel;
  const speed = Math.hypot(v.x, v.y, v.z);
  if (speed < 1e-6) return;
  const b = t.body;
  let tx = b.pos.x - p.pos.x, ty = b.pos.y + b.height * 0.6 * t.rt.scale - p.pos.y, tz = b.pos.z - p.pos.z;
  const tl = Math.hypot(tx, ty, tz);
  if (tl < 1e-6) return;
  tx /= tl; ty /= tl; tz /= tl;
  const cx = v.x / speed, cy = v.y / speed, cz = v.z / speed;
  const dot = cx * tx + cy * ty + cz * tz;
  const angle = Math.acos(dot > 1 ? 1 : dot < -1 ? -1 : dot);
  if (angle < 1e-4) return;
  const k = Math.min(1, (p.def.homing! * dt) / angle);
  // turn toward the target by a fraction of the angle (normalised lerp is close enough per step)
  let nx = cx + (tx - cx) * k, ny = cy + (ty - cy) * k, nz = cz + (tz - cz) * k;
  const nl = Math.hypot(nx, ny, nz);
  if (nl < 1e-6) return;
  nx /= nl; ny /= nl; nz /= nl;
  v.x = nx * speed; v.y = ny * speed; v.z = nz * speed;
}

/** One tick of a projectile. */
export function updateProjectile(sim: Sim, p: SimProjectile, dt: number): void {
  if (!p.alive) return;
  const def = p.def;
  const now = sim.time;
  if (p.stopped) {
    if (now > p.born + def.life + STOPPED_GRACE) sim.dropEntity(p, 'expire', p.pos, null, null, false);
    return;
  }
  const local = p.local;
  if (now - p.born >= def.life) {
    if (local) endProjectile(sim, p, 'expire', p.pos, null, null);
    else p.stopped = true;
    return;
  }
  if (sim.dampenZones > 0 && !dampen(sim, p)) return;
  if (def.homing && p.target >= 0) steer(sim, p, dt);
  const vel = p.vel, pos = p.pos;
  if (def.gravity && !def.hugGround) vel.y -= def.gravity * dt;
  const speed = Math.hypot(vel.x, vel.y, vel.z);
  let dist = speed * dt;
  let rangeEnd = false;
  if (def.range !== undefined && p.travelled + dist >= def.range) {
    dist = Math.max(0, def.range - p.travelled);
    rangeEnd = true;
  }
  const owner = sim.fighters.get(p.owner);
  if (speed > 1e-6 && dist > 0) {
    dirS.x = vel.x / speed; dirS.y = vel.y / speed; dirS.z = vel.z / speed;
    fromS.x = pos.x; fromS.y = pos.y; fromS.z = pos.z;

    // ---- the world ----
    let worldT = -1;
    let endSurface: Surface | null = null;
    let hitDyn = -1;
    let hugY = 0;
    if (def.hugGround) {
      const nx = pos.x + dirS.x * dist, nz = pos.z + dirS.z * dist;
      const g0 = pos.y - p.radius;
      const g1 = sim.col.groundHeight(nx, nz, g0 + HUG_MAX_STEP - 0.6);
      hugY = g1 + p.radius;
      if (!def.ignoreWorld) {
        // walls and constructs in the way, tested above anything it could climb
        posS.x = pos.x; posS.y = g0 + HUG_MAX_STEP + 0.3; posS.z = pos.z;
        const h = sim.col.sphereCast(posS, dirS, dist, 0.25, wallOpts, rayHit);
        if (h && h.normal.y < 0.5) {
          worldT = h.t;
          endSurface = h.surface;
          if (h.kind === 'dynamic' && h.dynId !== undefined) hitDyn = h.dynId;
        } else if (g1 - g0 > HUG_MAX_STEP || g0 - g1 > HUG_MAX_DROP) {
          // a step too high to climb, or a drop: it ends where it is
          worldT = 0;
          endSurface = sim.world.surfaceAt(pos.x, pos.z);
          rayHit.kind = 'terrain';
          rayHit.surface = endSurface;
          rayHit.normal.x = 0; rayHit.normal.y = 1; rayHit.normal.z = 0;
          rayHit.point.x = pos.x; rayHit.point.y = g0; rayHit.point.z = pos.z;
        }
      }
    } else if (!def.ignoreWorld) {
      const h = sim.col.sphereCast(pos, dirS, dist, p.radius, castOpts, rayHit);
      if (h) {
        worldT = h.t;
        endSurface = h.surface;
        if (h.kind === 'dynamic' && h.dynId !== undefined) hitDyn = h.dynId;
      }
    }
    const limit = worldT >= 0 ? worldT : dist;

    // ---- fighters (owner's copy only) ----
    if (local && owner && sim.rules.pvp) {
      const pierce = def.pierce ?? 0;
      for (;;) {
        const victim = findVictim(sim, p, owner, fromS, dirS, limit);
        if (!victim) break;
        const t = sweepT;
        posS.x = fromS.x + dirS.x * t; posS.y = fromS.y + dirS.y * t; posS.z = fromS.z + dirS.z * t;
        const before = p.travelled;
        p.travelled = before + t;
        applyHit(sim, p, owner, victim, dirS, posS);
        if (!p.alive) return;
        if (p.hitIds.length > pierce) {
          pos.x = posS.x; pos.y = posS.y; pos.z = posS.z;
          endProjectile(sim, p, 'hit', posS, null, null);
          return;
        }
        p.travelled = before;
      }
    }

    // ---- reached the world ----
    if (worldT >= 0) {
      pos.x = fromS.x + dirS.x * worldT; pos.z = fromS.z + dirS.z * worldT;
      pos.y = def.hugGround ? pos.y : fromS.y + dirS.y * worldT;
      p.travelled += worldT;
      if (hitDyn >= 0 && local && owner) {
        const c = sim.constructByCollider(hitDyn);
        if (c && sim.hostileConstruct(owner, c)) {
          const spec = def.hit;
          const dmg = (def.damage ? lerpRange(def.damage, p.charge) : spec.damage) * (spec.constructMul ?? 1) * p.damageMul;
          if (dmg > 0 || spec.verb !== 'none') sim.damageConstruct(owner, c, dmg, spec.verb, rayHit.point);
        }
      }
      if (p.bouncesLeft > 0 && !def.hugGround) {
        const n = rayHit.normal;
        const vn = vel.x * n.x + vel.y * n.y + vel.z * n.z;
        if (vn < 0) {
          const k = (1 + BOUNCE_RESTITUTION) * vn;
          vel.x -= k * n.x; vel.y -= k * n.y; vel.z -= k * n.z;
        }
        pos.x += n.x * 0.02; pos.y += n.y * 0.02; pos.z += n.z * 0.02;
        p.bouncesLeft--;
        sim.events.emit('projectileBounce', { p, pos: v3(pos.x, pos.y, pos.z), normal: v3(n.x, n.y, n.z) });
      } else if (local) {
        endProjectile(sim, p, 'world', rayHit.point, rayHit.normal, endSurface ?? rayHit.surface);
        return;
      } else {
        p.stopped = true;
        return;
      }
    } else {
      pos.x += dirS.x * dist; pos.z += dirS.z * dist;
      pos.y = def.hugGround ? hugY : pos.y + dirS.y * dist;
      p.travelled += dist;
    }
  }
  if (rangeEnd) {
    if (local) endProjectile(sim, p, 'expire', pos, null, null);
    else p.stopped = true;
    return;
  }
  if (!local || !owner) return;

  // ---- owner-only extras ----
  const verb = def.hit.verb;
  if (verb !== 'none' && verb !== 'impact' && verb !== 'shock') {
    if (verb !== 'cold' && chemProjectile(sim, p, owner)) return;
    if (!p.alive) return;
    if ((verb === 'heat' || verb === 'cold') && !def.ignoreWorld) {
      // fire dies on water in steam; cold lays ice on it
      const f = sim.world.fluidAt(pos.x, pos.z, scratchFluid);
      if (f && f.kind !== FluidKind.Lava && pos.y - p.radius <= f.level) {
        posS.x = pos.x; posS.y = f.level; posS.z = pos.z;
        endProjectile(sim, p, 'world', posS, upS, null);
        return;
      }
    }
  }
  if (def.onTick) {
    try { def.onTick(sim, p, dt); } catch (err) { console.error(`[sim] ${def.arch} onTick threw`, err); }
  }
}
