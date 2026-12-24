// Zones: lasting cylinders (clouds, fire, floods, wind lanes, domes). Each one
// is spawned from an event and lives identically on every client; each client
// applies a zone only to the fighters it simulates.

import { v3, type Vec3 } from '../core/math';
import { MoveMode } from './physics/api';
import type { SimFighter } from './fighter';
import { zoneDef } from './registry';
import { cloneSpec, resolveHit } from './resolve';
import type { Sim } from './sim';
import { applyStatus, HELPFUL } from './statuses';
import type { Zone } from './types';

export interface SimZone extends Zone {
  /** Radius once fully grown (`radius` is the current one). */
  fullRadius: number;
}

const dirS: Vec3 = v3();

export function createZone(
  id: number, arch: string, owner: number, team: number, born: number,
  pos: Vec3, yaw: number, radius: number, life: number, charge: number, local: boolean,
): SimZone {
  const def = zoneDef(arch);
  const z: SimZone = {
    kind: 'zone', id, arch, owner, team, born, local, alive: true, charge,
    pos: v3(pos.x, pos.y, pos.z),
    def, yaw,
    radius,
    until: born + life,
    fullRadius: radius,
  };
  if (def.growFrom !== undefined && def.growTime !== undefined && def.growTime > 0) z.radius = radius * def.growFrom;
  return z;
}

/** Growth, following and expiry: the same on every client. */
export function updateZone(sim: Sim, z: SimZone): void {
  if (!z.alive) return;
  const def = z.def;
  const now = sim.time;
  if (now >= z.until) {
    sim.dropEntity(z, 'expire', z.pos, null, null, false);
    if (z.local && def.onExpire) {
      try { def.onExpire(sim, z); } catch (err) { console.error(`[sim] ${def.arch} onExpire threw`, err); }
    }
    return;
  }
  if (def.growFrom !== undefined && def.growTime !== undefined && def.growTime > 0) {
    const k = (now - z.born) / def.growTime;
    z.radius = z.fullRadius * (k >= 1 ? 1 : def.growFrom + (1 - def.growFrom) * (k < 0 ? 0 : k));
  }
  if (def.follow) {
    const o = sim.fighters.get(z.owner);
    if (o && o.alive) { z.pos.x = o.body.pos.x; z.pos.y = o.body.pos.y; z.pos.z = o.body.pos.z; }
  }
}

/** True if a point (feet of a body) is inside the zone's cylinder. */
export function zoneContains(z: Zone, x: number, y: number, zz: number): boolean {
  const dx = x - z.pos.x, dz = zz - z.pos.z;
  return dx * dx + dz * dz <= z.radius * z.radius && y >= z.pos.y - 1 && y <= z.pos.y + z.def.height;
}

/**
 * Everything the zones do to one local fighter this tick: speed and traction
 * multipliers, push and lift, statuses, healing, tick hits and `onInside`.
 */
export function applyZones(sim: Sim, f: SimFighter, dt: number): void {
  const rt = f.rt;
  rt.zoneSpeed = 1;
  rt.zoneTraction = 1;
  const zones = sim.zoneList;
  const n = zones.length;
  if (n === 0) return;
  const body = f.body;
  if (body.mode === MoveMode.Ghost || body.mode === MoveMode.Burrow) return;
  const px = body.pos.x, py = body.pos.y, pz = body.pos.z;
  const now = sim.time;
  const pvp = sim.rules.pvp;
  for (let i = 0; i < n; i++) {
    const z = zones[i];
    if (!z.alive) continue;
    const dx = px - z.pos.x, dz = pz - z.pos.z;
    if (dx * dx + dz * dz > z.radius * z.radius) continue;
    if (py < z.pos.y - 1 || py > z.pos.y + z.def.height) continue;
    const def = z.def;
    const ally = z.owner === f.id || (z.team !== 0 && z.team === f.team);
    const aff = def.affects;
    if (aff === 'allies') { if (!ally) continue; } else if (aff !== 'all') { if (ally) continue; }
    // With pvp off an enemy's zone does not hurt or hinder.
    const hostile = !ally && !pvp;

    if (!hostile) {
      if (def.speedMul !== undefined) rt.zoneSpeed *= def.speedMul;
      if (def.tractionMul !== undefined) rt.zoneTraction *= def.tractionMul;
      if (def.push) {
        body.externalAccel.x += -Math.sin(z.yaw) * def.push;
        body.externalAccel.z += -Math.cos(z.yaw) * def.push;
      }
      if (def.lift) body.externalAccel.y += def.lift;
    }
    const sts = def.statuses;
    if (sts) {
      for (let k = 0; k < sts.length; k++) {
        const s = sts[k];
        if (hostile && !HELPFUL[s[0]]) continue;
        applyStatus(sim, f, s[0], s[1], s[2], z.owner);
      }
    }
    if (def.heal) sim.trickleHeal(f, def.heal * dt, z.owner);
    // (an ally's zone that affects everyone still spares its side unless friendly fire is on)
    if (def.hit && def.tickEvery && def.tickEvery > 0 && !hostile && !(ally && z.owner !== f.id && !sim.rules.friendlyFire)) {
      const age = now - z.born;
      const k1 = Math.floor(age / def.tickEvery);
      if (k1 >= 1 && k1 > Math.floor((age - dt) / def.tickEvery)) {
        const dl = Math.hypot(dx, dz);
        if (dl > 1e-3) { dirS.x = dx / dl; dirS.y = 0; dirS.z = dz / dl; } else { dirS.x = 0; dirS.y = 1; dirS.z = 0; }
        resolveHit(sim, f, z.owner, cloneSpec(def.hit), v3(dirS.x, dirS.y, dirS.z), sim.chest(f), -z.id, z.arch, now, true);
        if (!f.alive) return;
      }
    }
    if (def.onInside) {
      try { def.onInside(sim, z, f, dt); } catch (err) { console.error(`[sim] ${def.arch} onInside threw`, err); }
      if (!f.alive) return;
    }
  }
}

/** Segment a→b against the cylinders of obscuring zones. */
export function segmentObscured(zones: SimZone[], a: Vec3, b: Vec3): boolean {
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (!z.alive || !z.def.obscures) continue;
    // closest approach of the segment to the zone's axis, in the horizontal plane
    const ex = b.x - a.x, ez = b.z - a.z;
    const fx = z.pos.x - a.x, fz = z.pos.z - a.z;
    const l2 = ex * ex + ez * ez;
    let t = l2 > 1e-9 ? (fx * ex + fz * ez) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const cx = a.x + ex * t - z.pos.x, cz = a.z + ez * t - z.pos.z;
    if (cx * cx + cz * cz > z.radius * z.radius) continue;
    const y = a.y + (b.y - a.y) * t;
    if (y >= z.pos.y - 1 && y <= z.pos.y + z.def.height) return true;
  }
  return false;
}
