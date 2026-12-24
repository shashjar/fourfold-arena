// Spatial queries over generated world data. No three.js dependency.

import { clamp, v3, type Vec3 } from '../core/math';
import {
  FluidKind, Region, REGION_NAMES, Surface,
  type FluidSample, type IWorldQuery, type Poi, type WorldData,
} from './api';

const SEA_FLOOR = -30;

export class WorldQuery implements IWorldQuery {
  readonly data: WorldData;
  private readonly res: number;
  private readonly half: number;
  private readonly inv: number;
  private readonly namedPois: Poi[];
  private readonly tmpFluid: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };

  constructor(data: WorldData) {
    this.data = data;
    this.res = data.res;
    this.half = data.size / 2;
    this.inv = 1 / data.cell;
    this.namedPois = data.pois.filter((p) => p.kind === 'landmark' || p.kind === 'hub' || p.kind === 'arena' || p.kind === 'bellShrine');
  }

  inBounds(x: number, z: number): boolean {
    return x >= -this.half && x <= this.half && z >= -this.half && z <= this.half;
  }

  heightAt(x: number, z: number): number {
    const fx = (x + this.half) * this.inv;
    const fz = (z + this.half) * this.inv;
    const max = this.res - 1;
    if (fx < 0 || fz < 0 || fx > max || fz > max) return SEA_FLOOR;
    const ix = Math.min(Math.floor(fx), max - 1);
    const iz = Math.min(Math.floor(fz), max - 1);
    const tx = fx - ix, tz = fz - iz;
    const h = this.data.heights;
    const i = iz * this.res + ix;
    const h00 = h[i], h10 = h[i + 1], h01 = h[i + this.res], h11 = h[i + this.res + 1];
    return (h00 + (h10 - h00) * tx) * (1 - tz) + (h01 + (h11 - h01) * tx) * tz;
  }

  normalAt(x: number, z: number, out: Vec3 = v3()): Vec3 {
    const e = this.data.cell * 0.5;
    const dx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const dz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    const nx = -dx, ny = 2 * e, nz = -dz;
    const l = Math.hypot(nx, ny, nz) || 1;
    out.x = nx / l; out.y = ny / l; out.z = nz / l;
    return out;
  }

  slopeAt(x: number, z: number): number {
    const e = this.data.cell * 0.5;
    const dx = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e);
    const dz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    return Math.atan(Math.hypot(dx, dz));
  }

  private nearestIndex(x: number, z: number): number {
    const max = this.res - 1;
    const ix = clamp(Math.round((x + this.half) * this.inv), 0, max);
    const iz = clamp(Math.round((z + this.half) * this.inv), 0, max);
    return iz * this.res + ix;
  }

  surfaceAt(x: number, z: number): Surface {
    if (!this.inBounds(x, z)) return Surface.Sand;
    return this.data.surface[this.nearestIndex(x, z)] as Surface;
  }

  regionAt(x: number, z: number): Region {
    if (!this.inBounds(x, z)) return Region.Sea;
    return this.data.region[this.nearestIndex(x, z)] as Region;
  }

  fluidAt(x: number, z: number, out: FluidSample = this.tmpFluid): FluidSample | null {
    const d = this.data;
    let bodyId: number;
    let baseLevel: number;
    if (!this.inBounds(x, z)) {
      bodyId = 1; // open sea
      baseLevel = 0;
    } else {
      const i = this.nearestIndex(x, z);
      bodyId = d.fluidBody[i];
      if (bodyId === 0) return null;
      baseLevel = d.fluidLevel[i];
    }
    const body = d.fluidBodies[bodyId - 1];
    if (!body) return null;
    const level = baseLevel + body.offset;
    const depth = level - this.heightAt(x, z);
    if (depth <= 0) return null;
    out.kind = body.kind;
    out.level = level;
    out.depth = depth;
    out.bodyId = bodyId;
    return out;
  }

  distanceToWater(x: number, z: number, maxDist: number): number {
    const f = this.fluidAt(x, z);
    if (f && f.kind !== FluidKind.Lava) return 0;
    const step = Math.max(this.data.cell * 1.5, 2);
    let best = -1;
    for (let r = step; r <= maxDist; r += step) {
      const n = Math.max(6, Math.round((Math.PI * 2 * r) / (step * 1.5)));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const s = this.fluidAt(x + Math.cos(a) * r, z + Math.sin(a) * r);
        if (s && s.kind !== FluidKind.Lava) { best = r; break; }
      }
      if (best >= 0) break;
    }
    return best;
  }

  placeNameAt(x: number, z: number): string {
    let best: Poi | null = null;
    let bestD = Infinity;
    for (const p of this.namedPois) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < p.r && d < bestD) { best = p; bestD = d; }
    }
    if (best) return best.name;
    return REGION_NAMES[this.regionAt(x, z)] ?? '';
  }
}
