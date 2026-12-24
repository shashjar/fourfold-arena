// Collision world: the terrain heightfield, static structure colliders in a
// uniform grid, and a short list of dynamic colliders (constructs) that are
// tested directly. Pure TypeScript, no three.js, no per-query allocations.
//
// Box yaw follows the three.js convention (mesh.rotation.y = yaw): a local
// point (lx, lz) maps to world (lx·cos + lz·sin, −lx·sin + lz·cos).

import { v3, type Vec3 } from '../../core/math';
import {
  CELL_SIZE, FluidKind, Surface,
  type BoxCollider, type Collider, type CylinderCollider, type FluidSample, type IWorldQuery, type SphereCollider,
} from '../../world/api';
import type { CastOptions, DynamicCollider, ICollisionWorld, RayHit } from './api';

/** Broadphase cell size in metres. */
const GRID_CELL = 16;
/** Rays are walked through the grid in pieces of this length so long casts only touch nearby cells. */
const CAST_CHUNK = 24;
const F_NOPROJECTILE = 1;
const F_NOPLAYER = 2;

const HIT_NONE = 0;
const HIT_TERRAIN = 1;
const HIT_STATIC = 2;
const HIT_DYNAMIC = 3;
const HIT_FLUID = 4;

/** Allocate an empty RayHit to reuse as the `out` argument of casts. */
export const makeRayHit = (): RayHit => ({ t: 0, point: v3(), normal: v3(0, 1, 0), kind: 'terrain', surface: Surface.Grass });

const colliderFlags = (c: Collider): number => (c.noProjectile ? F_NOPROJECTILE : 0) | (c.noPlayer ? F_NOPLAYER : 0);

export class CollisionWorld implements ICollisionWorld {
  readonly world: IWorldQuery;

  // ---- static colliders ----
  private readonly st: Collider[];
  private readonly n: number;
  private readonly stCos: Float64Array;
  private readonly stSin: Float64Array;
  private readonly stMinX: Float64Array;
  private readonly stMaxX: Float64Array;
  private readonly stMinY: Float64Array;
  private readonly stMaxY: Float64Array;
  private readonly stMinZ: Float64Array;
  private readonly stMaxZ: Float64Array;
  private readonly stFlags: Uint8Array;

  // ---- grid (CSR layout) ----
  private gridCell = GRID_CELL;
  private gridInv = 1 / GRID_CELL;
  private gx0 = 0;
  private gz0 = 0;
  private gnx = 0;
  private gnz = 0;
  private gMaxX = 0;
  private gMaxZ = 0;
  private cellStart: Int32Array = new Int32Array(1);
  private cellItems: Int32Array = new Int32Array(0);
  private readonly stamp: Int32Array;
  private stampId = 0;
  /** Static collider indices produced by the last gather. */
  private readonly found: Int32Array;

  // ---- dynamic colliders ----
  private readonly dyn: DynamicCollider[] = [];
  private readonly dynById = new Map<number, DynamicCollider>();

  // ---- terrain ----
  private readonly marchStep: number;
  private readonly terrainTop: number;
  private readonly fluidTopBase: number;

  // ---- scratch ----
  private readonly fs: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
  private readonly bb = new Float64Array(6);
  private readonly losHit: RayHit = makeRayHit();
  /** Normal written by the last narrow-phase ray test. */
  private nx = 0;
  private ny = 1;
  private nz = 0;
  /** Result of the last terrain march. */
  private tcKind = HIT_NONE;
  private tcFluid = 0;

  constructor(world: IWorldQuery, staticColliders: Collider[]) {
    this.world = world;
    this.st = staticColliders.slice();
    const n = this.n = this.st.length;
    this.stCos = new Float64Array(n);
    this.stSin = new Float64Array(n);
    this.stMinX = new Float64Array(n);
    this.stMaxX = new Float64Array(n);
    this.stMinY = new Float64Array(n);
    this.stMaxY = new Float64Array(n);
    this.stMinZ = new Float64Array(n);
    this.stMaxZ = new Float64Array(n);
    this.stFlags = new Uint8Array(n);
    this.stamp = new Int32Array(n);
    this.found = new Int32Array(Math.max(1, n));

    const bb = this.bb;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      const c = this.st[i];
      if (c.kind === 'box') { this.stCos[i] = Math.cos(c.yaw); this.stSin[i] = Math.sin(c.yaw); } else { this.stCos[i] = 1; }
      shapeBounds(c, this.stCos[i], this.stSin[i], bb);
      this.stMinX[i] = bb[0]; this.stMinY[i] = bb[1]; this.stMinZ[i] = bb[2];
      this.stMaxX[i] = bb[3]; this.stMaxY[i] = bb[4]; this.stMaxZ[i] = bb[5];
      this.stFlags[i] = colliderFlags(c);
      if (bb[0] < minX) minX = bb[0];
      if (bb[3] > maxX) maxX = bb[3];
      if (bb[2] < minZ) minZ = bb[2];
      if (bb[5] > maxZ) maxZ = bb[5];
    }
    if (n > 0) this.buildGrid(minX, minZ, maxX, maxZ);

    // Terrain marching parameters.
    const data = world.data as IWorldQuery['data'] | undefined;
    const cell = data && data.cell > 0 ? data.cell : CELL_SIZE;
    this.marchStep = Math.min(1, Math.max(0.25, cell * 0.5));
    let top = -Infinity;
    let known = false;
    if (data && data.heights && data.heights.length > 0) {
      const h = data.heights;
      for (let i = 0; i < h.length; i++) if (h[i] > top) top = h[i];
      known = true;
    }
    if (data && typeof data.maxHeight === 'number' && Number.isFinite(data.maxHeight)) {
      if (data.maxHeight > top) top = data.maxHeight;
      known = true;
    }
    this.terrainTop = known ? top + 0.5 : Infinity;
    let ftop = -Infinity;
    if (data && data.fluidBody && data.fluidLevel && data.fluidBody.length > 0 && data.fluidLevel.length === data.fluidBody.length) {
      const fb = data.fluidBody, fl = data.fluidLevel;
      for (let i = 0; i < fb.length; i++) if (fb[i] !== 0 && fl[i] > ftop) ftop = fl[i];
      if (ftop < 0) ftop = 0; // the open sea outside the map
      this.fluidTopBase = ftop;
    } else {
      this.fluidTopBase = Infinity;
    }
  }

  private buildGrid(minX: number, minZ: number, maxX: number, maxZ: number): void {
    let cell = GRID_CELL;
    while (((maxX - minX) / cell + 2) * ((maxZ - minZ) / cell + 2) > 1 << 20) cell *= 2;
    this.gridCell = cell;
    this.gridInv = 1 / cell;
    this.gx0 = Math.floor(minX / cell) * cell;
    this.gz0 = Math.floor(minZ / cell) * cell;
    this.gnx = Math.max(1, Math.floor((maxX - this.gx0) / cell) + 1);
    this.gnz = Math.max(1, Math.floor((maxZ - this.gz0) / cell) + 1);
    this.gMaxX = this.gx0 + this.gnx * cell;
    this.gMaxZ = this.gz0 + this.gnz * cell;
    const cells = this.gnx * this.gnz;
    const counts = new Int32Array(cells + 1);
    const n = this.n;
    for (let pass = 0; pass < 2; pass++) {
      if (pass === 1) {
        // prefix sums → start offsets, then reuse `counts` as a write cursor
        let sum = 0;
        this.cellStart = new Int32Array(cells + 1);
        for (let c = 0; c < cells; c++) { this.cellStart[c] = sum; sum += counts[c]; counts[c] = this.cellStart[c]; }
        this.cellStart[cells] = sum;
        this.cellItems = new Int32Array(sum);
      }
      for (let i = 0; i < n; i++) {
        const ix0 = this.cellX(this.stMinX[i]), ix1 = this.cellX(this.stMaxX[i]);
        const iz0 = this.cellZ(this.stMinZ[i]), iz1 = this.cellZ(this.stMaxZ[i]);
        for (let iz = iz0; iz <= iz1; iz++) {
          for (let ix = ix0; ix <= ix1; ix++) {
            const c = iz * this.gnx + ix;
            if (pass === 0) counts[c]++; else this.cellItems[counts[c]++] = i;
          }
        }
      }
    }
  }

  private cellX(x: number): number {
    const i = Math.floor((x - this.gx0) * this.gridInv);
    return i < 0 ? 0 : i >= this.gnx ? this.gnx - 1 : i;
  }

  private cellZ(z: number): number {
    const i = Math.floor((z - this.gz0) * this.gridInv);
    return i < 0 ? 0 : i >= this.gnz ? this.gnz - 1 : i;
  }

  private newStamp(): void {
    if (++this.stampId >= 0x7ffffff0) { this.stamp.fill(0); this.stampId = 1; }
  }

  /**
   * Static colliders whose XZ bounds overlap the rectangle, written to `this.found`.
   * Colliders already stamped with the current stamp id are skipped, so a caller can
   * gather several regions under one stamp without seeing duplicates.
   */
  private gatherStatic(minX: number, minZ: number, maxX: number, maxZ: number): number {
    if (this.n === 0 || maxX < this.gx0 || minX > this.gMaxX || maxZ < this.gz0 || minZ > this.gMaxZ) return 0;
    const ix0 = this.cellX(minX), ix1 = this.cellX(maxX), iz0 = this.cellZ(minZ), iz1 = this.cellZ(maxZ);
    const id = this.stampId, stamp = this.stamp, items = this.cellItems, start = this.cellStart, found = this.found;
    const sMinX = this.stMinX, sMaxX = this.stMaxX, sMinZ = this.stMinZ, sMaxZ = this.stMaxZ;
    let count = 0;
    for (let iz = iz0; iz <= iz1; iz++) {
      const row = iz * this.gnx;
      for (let ix = ix0; ix <= ix1; ix++) {
        const end = start[row + ix + 1];
        for (let k = start[row + ix]; k < end; k++) {
          const i = items[k];
          if (stamp[i] === id) continue;
          if (sMinX[i] > maxX || sMaxX[i] < minX || sMinZ[i] > maxZ || sMaxZ[i] < minZ) continue;
          stamp[i] = id;
          found[count++] = i;
        }
      }
    }
    return count;
  }

  // -------------------------------------------------------------------------
  // Dynamic colliders
  // -------------------------------------------------------------------------

  addDynamic(c: DynamicCollider): void {
    const old = this.dynById.get(c.id);
    if (old) {
      const i = this.dyn.indexOf(old);
      if (i >= 0) this.dyn[i] = c;
    } else {
      this.dyn.push(c);
    }
    this.dynById.set(c.id, c);
  }

  removeDynamic(id: number): void {
    const c = this.dynById.get(id);
    if (!c) return;
    this.dynById.delete(id);
    const i = this.dyn.indexOf(c);
    if (i >= 0) {
      const last = this.dyn.length - 1;
      if (i !== last) this.dyn[i] = this.dyn[last];
      this.dyn.length = last;
    }
  }

  getDynamic(id: number): DynamicCollider | undefined {
    return this.dynById.get(id);
  }

  /** Dynamic colliders are read straight from their shapes on every query, so there is no cache to refresh. */
  updateDynamic(_id: number): void {
    // intentionally empty: no broadphase state is kept for dynamic colliders
  }

  clearDynamic(): void {
    this.dyn.length = 0;
    this.dynById.clear();
  }

  // -------------------------------------------------------------------------
  // Casts
  // -------------------------------------------------------------------------

  raycast(origin: Vec3, dir: Vec3, maxDist: number, opts?: CastOptions, out?: RayHit): RayHit | null {
    return this.cast(origin, dir, maxDist, 0, opts, out);
  }

  sphereCast(origin: Vec3, dir: Vec3, maxDist: number, radius: number, opts?: CastOptions, out?: RayHit): RayHit | null {
    return this.cast(origin, dir, maxDist, radius > 0 ? radius : 0, opts, out);
  }

  private cast(o: Vec3, d: Vec3, maxDist: number, r: number, opts: CastOptions | undefined, out: RayHit | undefined): RayHit | null {
    if (!(maxDist > 0)) return null;
    const ox = o.x, oy = o.y, oz = o.z, dx = d.x, dy = d.y, dz = d.z;
    const skip = opts && opts.projectile === false ? F_NOPLAYER : F_NOPROJECTILE;
    let best = maxDist;
    let kind = HIT_NONE;
    let bnx = 0, bny = 1, bnz = 0;
    let hitCol: Collider | undefined;
    let hitDyn = -1;

    const tt = this.terrainCast(ox, oy, oz, dx, dy, dz, maxDist, r, opts !== undefined && opts.hitFluid === true);
    if (tt >= 0) { best = tt; kind = this.tcKind; }

    if (this.n > 0 && !(opts && opts.ignoreStatic) && best > 0) {
      this.newStamp();
      const st = this.st, found = this.found, flags = this.stFlags;
      for (let t0 = 0; t0 < best; t0 += CAST_CHUNK) {
        const t1 = Math.min(t0 + CAST_CHUNK, best);
        const ax = ox + dx * t0, az = oz + dz * t0, bx = ox + dx * t1, bz = oz + dz * t1;
        const cnt = this.gatherStatic(
          (ax < bx ? ax : bx) - r, (az < bz ? az : bz) - r,
          (ax > bx ? ax : bx) + r, (az > bz ? az : bz) + r,
        );
        // vertical extent of the remaining ray, for a cheap reject
        const yEnd = oy + dy * best;
        const yLo = (oy < yEnd ? oy : yEnd) - r, yHi = (oy > yEnd ? oy : yEnd) + r;
        for (let k = 0; k < cnt; k++) {
          const i = found[k];
          if ((flags[i] & skip) !== 0) continue;
          if (this.stMaxY[i] < yLo || this.stMinY[i] > yHi) continue;
          const t = this.rayShape(ox, oy, oz, dx, dy, dz, st[i], this.stCos[i], this.stSin[i], r, best);
          if (t >= 0 && t < best) {
            best = t; kind = HIT_STATIC; hitCol = st[i];
            bnx = this.nx; bny = this.ny; bnz = this.nz;
          }
        }
      }
    }

    if (this.dyn.length > 0 && !(opts && opts.ignoreDynamic)) {
      const ignoreId = opts && opts.ignoreDynId !== undefined ? opts.ignoreDynId : NaN;
      const dyn = this.dyn;
      for (let k = 0; k < dyn.length; k++) {
        const dc = dyn[k];
        if (dc.id === ignoreId) continue;
        const s = dc.shape;
        if ((colliderFlags(s) & skip) !== 0) continue;
        let c = 1, sn = 0;
        if (s.kind === 'box' && s.yaw !== 0) { c = Math.cos(s.yaw); sn = Math.sin(s.yaw); }
        const t = this.rayShape(ox, oy, oz, dx, dy, dz, s, c, sn, r, best);
        if (t >= 0 && t < best) {
          best = t; kind = HIT_DYNAMIC; hitCol = s; hitDyn = dc.id;
          bnx = this.nx; bny = this.ny; bnz = this.nz;
        }
      }
    }

    if (kind === HIT_NONE) return null;
    const h = out ?? makeRayHit();
    const cx = ox + dx * best, cy = oy + dy * best, cz = oz + dz * best;
    h.t = best;
    h.collider = undefined;
    h.dynId = undefined;
    h.fluidKind = undefined;
    const w = this.world;
    if (kind === HIT_TERRAIN) {
      h.kind = 'terrain';
      w.normalAt(cx, cz, h.normal);
      h.surface = w.surfaceAt(cx, cz);
      h.point.x = cx; h.point.y = cy - r; h.point.z = cz;
    } else if (kind === HIT_FLUID) {
      h.kind = 'fluid';
      h.normal.x = 0; h.normal.y = 1; h.normal.z = 0;
      h.surface = w.surfaceAt(cx, cz);
      h.fluidKind = this.tcFluid;
      h.point.x = cx; h.point.y = cy - r; h.point.z = cz;
    } else {
      h.kind = kind === HIT_STATIC ? 'static' : 'dynamic';
      h.normal.x = bnx; h.normal.y = bny; h.normal.z = bnz;
      h.surface = hitCol!.mat;
      h.collider = hitCol;
      if (kind === HIT_DYNAMIC) h.dynId = hitDyn;
      h.point.x = cx - bnx * r; h.point.y = cy - bny * r; h.point.z = cz - bnz * r;
    }
    return h;
  }

  /**
   * March the ray over the heightfield (raised by `radius`) and, if wanted, fluid surfaces.
   * Returns the distance of the first crossing or -1; `tcKind` says what was hit.
   */
  private terrainCast(
    ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
    maxDist: number, radius: number, wantFluid: boolean,
  ): number {
    const w = this.world;
    this.tcKind = HIT_NONE;
    let top = this.terrainTop;
    if (wantFluid) {
      let ftop = this.fluidTopBase;
      if (ftop !== Infinity) {
        const bodies = w.data.fluidBodies;
        let off = 0;
        if (bodies) for (let i = 0; i < bodies.length; i++) if (bodies[i].offset > off) off = bodies[i].offset;
        ftop += off + 0.5;
      }
      if (ftop > top) top = ftop;
    }
    top += radius;

    // Skip the part of the ray that is above everything.
    let t0 = 0;
    let tEnd = maxDist;
    if (top !== Infinity) {
      if (oy > top) {
        if (dy >= 0) return -1;
        t0 = (top - oy) / dy;
        if (t0 >= maxDist) return -1;
      } else if (dy > 0) {
        const tExit = (top - oy) / dy;
        if (tExit < tEnd) tEnd = tExit;
      }
    }

    let x = ox + dx * t0, y = oy + dy * t0 - radius, z = oz + dz * t0;
    let f0 = y - w.heightAt(x, z);
    if (f0 < 0) {
      // Starting under the surface counts as an immediate hit, unless the ray clears it at once
      // (a cast that starts exactly on the ground and leaves it).
      const te = Math.min(t0 + 0.1, maxDist);
      if (oy + dy * te - radius - w.heightAt(ox + dx * te, oz + dz * te) < 0) {
        this.tcKind = HIT_TERRAIN;
        return t0;
      }
      f0 = 0;
    }
    let inFluid = wantFluid && this.fluidBelow(x, y, z);
    const step = this.marchStep;
    let tPrev = t0;
    while (tPrev < tEnd) {
      const t1 = tPrev + step < tEnd ? tPrev + step : tEnd;
      x = ox + dx * t1; y = oy + dy * t1 - radius; z = oz + dz * t1;
      const f1 = y - w.heightAt(x, z);
      let tTerr = -1;
      if (f1 < 0) {
        let lo = tPrev, hi = t1;
        for (let i = 0; i < 12; i++) {
          const mid = (lo + hi) * 0.5;
          if (oy + dy * mid - radius - w.heightAt(ox + dx * mid, oz + dz * mid) < 0) hi = mid; else lo = mid;
        }
        tTerr = lo;
      }
      let tFluid = -1;
      if (wantFluid) {
        const now = this.fluidBelow(x, y, z);
        if (now && !inFluid) {
          let lo = tPrev, hi = t1;
          for (let i = 0; i < 10; i++) {
            const mid = (lo + hi) * 0.5;
            if (this.fluidBelow(ox + dx * mid, oy + dy * mid - radius, oz + dz * mid)) hi = mid; else lo = mid;
          }
          tFluid = hi;
          // remember which fluid it was (the bisection's last sample may have been dry)
          this.fluidBelow(ox + dx * hi, oy + dy * hi - radius, oz + dz * hi);
        }
        inFluid = now;
      }
      if (tFluid >= 0 && (tTerr < 0 || tFluid <= tTerr)) {
        this.tcKind = HIT_FLUID;
        return tFluid;
      }
      if (tTerr >= 0) {
        this.tcKind = HIT_TERRAIN;
        return tTerr;
      }
      tPrev = t1;
    }
    return -1;
  }

  /** True if (x, y, z) is under a fluid surface; records its kind in `tcFluid`. */
  private fluidBelow(x: number, y: number, z: number): boolean {
    const f = this.world.fluidAt(x, z, this.fs);
    if (f === null || y >= f.level) return false;
    this.tcFluid = f.kind;
    return true;
  }

  /** Ray against a collider grown by `grow`. Returns the entry distance in [0, tMax] or -1; writes the normal. */
  private rayShape(
    ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
    s: Collider, cos: number, sin: number, grow: number, tMax: number,
  ): number {
    if (s.kind === 'box') return this.rayBox(ox, oy, oz, dx, dy, dz, s, cos, sin, grow, tMax);
    if (s.kind === 'cyl') return this.rayCyl(ox, oy, oz, dx, dy, dz, s, grow, tMax);
    return this.raySphere(ox, oy, oz, dx, dy, dz, s, grow, tMax);
  }

  private rayBox(
    ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
    b: BoxCollider, c: number, s: number, grow: number, tMax: number,
  ): number {
    const rx = ox - b.x, rz = oz - b.z;
    const lox = rx * c - rz * s, loy = oy - b.y, loz = rx * s + rz * c;
    const ldx = dx * c - dz * s, ldz = dx * s + dz * c;
    const ex = b.hx + grow, ey = b.hy + grow, ez = b.hz + grow;
    let tmin = -Infinity, tmax = tMax;
    let axis = -1, sgn = 0;

    if (Math.abs(ldx) < 1e-12) {
      if (lox < -ex || lox > ex) return -1;
    } else {
      const inv = 1 / ldx;
      let t1 = (-ex - lox) * inv, t2 = (ex - lox) * inv, sg = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; sg = 1; }
      if (t1 > tmin) { tmin = t1; axis = 0; sgn = sg; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return -1;
    }
    if (Math.abs(dy) < 1e-12) {
      if (loy < -ey || loy > ey) return -1;
    } else {
      const inv = 1 / dy;
      let t1 = (-ey - loy) * inv, t2 = (ey - loy) * inv, sg = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; sg = 1; }
      if (t1 > tmin) { tmin = t1; axis = 1; sgn = sg; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return -1;
    }
    if (Math.abs(ldz) < 1e-12) {
      if (loz < -ez || loz > ez) return -1;
    } else {
      const inv = 1 / ldz;
      let t1 = (-ez - loz) * inv, t2 = (ez - loz) * inv, sg = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; sg = 1; }
      if (t1 > tmin) { tmin = t1; axis = 2; sgn = sg; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return -1;
    }
    if (tmax < 0) return -1;
    if (tmin < 0 || axis < 0) {
      // origin inside the box
      this.nx = -dx; this.ny = -dy; this.nz = -dz;
      return 0;
    }
    if (axis === 0) { this.nx = sgn * c; this.ny = 0; this.nz = -sgn * s; }
    else if (axis === 1) { this.nx = 0; this.ny = sgn; this.nz = 0; }
    else { this.nx = sgn * s; this.ny = 0; this.nz = sgn * c; }
    return tmin;
  }

  private rayCyl(
    ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
    cy: CylinderCollider, grow: number, tMax: number,
  ): number {
    const R = cy.r + grow;
    const y0 = cy.y - grow, y1 = cy.y + cy.h + grow;
    const rx = ox - cy.x, rz = oz - cy.z;
    const cc = rx * rx + rz * rz - R * R;
    if (cc < 0 && oy >= y0 && oy <= y1) {
      this.nx = -dx; this.ny = -dy; this.nz = -dz;
      return 0;
    }
    // caps
    if (dy < 0 && oy > y1) {
      const t = (y1 - oy) / dy;
      if (t <= tMax) {
        const px = rx + dx * t, pz = rz + dz * t;
        if (px * px + pz * pz <= R * R) { this.nx = 0; this.ny = 1; this.nz = 0; return t; }
      }
    } else if (dy > 0 && oy < y0) {
      const t = (y0 - oy) / dy;
      if (t <= tMax) {
        const px = rx + dx * t, pz = rz + dz * t;
        if (px * px + pz * pz <= R * R) { this.nx = 0; this.ny = -1; this.nz = 0; return t; }
      }
    }
    // side
    const a = dx * dx + dz * dz;
    if (a < 1e-12 || cc < 0) return -1;
    const b = rx * dx + rz * dz;
    if (b >= 0) return -1;
    const disc = b * b - a * cc;
    if (disc < 0) return -1;
    const t = (-b - Math.sqrt(disc)) / a;
    if (t < 0 || t > tMax) return -1;
    const y = oy + dy * t;
    if (y < y0 || y > y1) return -1;
    this.nx = (rx + dx * t) / R; this.ny = 0; this.nz = (rz + dz * t) / R;
    return t;
  }

  private raySphere(
    ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
    sp: SphereCollider, grow: number, tMax: number,
  ): number {
    const R = sp.r + grow;
    const rx = ox - sp.x, ry = oy - sp.y, rz = oz - sp.z;
    const cc = rx * rx + ry * ry + rz * rz - R * R;
    if (cc < 0) {
      this.nx = -dx; this.ny = -dy; this.nz = -dz;
      return 0;
    }
    const b = rx * dx + ry * dy + rz * dz;
    if (b >= 0) return -1;
    const disc = b * b - cc;
    if (disc < 0) return -1;
    const t = -b - Math.sqrt(disc);
    if (t < 0 || t > tMax) return -1;
    this.nx = (rx + dx * t) / R; this.ny = (ry + dy * t) / R; this.nz = (rz + dz * t) / R;
    return t;
  }

  lineOfSight(a: Vec3, b: Vec3, opts?: CastOptions): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const dist = Math.hypot(dx, dy, dz);
    // Stop a little short so that a target standing on (or touching) a surface is still visible.
    const reach = dist - 0.05;
    if (reach <= 0) return true;
    const dir = this.losHit.point; // scratch: overwritten by the cast only on a hit, after the direction was read
    const inv = 1 / dist;
    dir.x = dx * inv; dir.y = dy * inv; dir.z = dz * inv;
    return this.cast(a, dir, reach, 0, opts, this.losHit) === null;
  }

  // -------------------------------------------------------------------------
  // Overlap queries
  // -------------------------------------------------------------------------

  overlapsSphere(center: Vec3, radius: number, opts?: CastOptions): boolean {
    const x = center.x, y = center.y, z = center.z;
    if (y - radius < this.world.heightAt(x, z)) return true;
    const skip = opts && opts.projectile === false ? F_NOPLAYER : F_NOPROJECTILE;
    if (this.n > 0 && !(opts && opts.ignoreStatic)) {
      this.newStamp();
      const cnt = this.gatherStatic(x - radius, z - radius, x + radius, z + radius);
      const found = this.found;
      for (let k = 0; k < cnt; k++) {
        const i = found[k];
        if ((this.stFlags[i] & skip) !== 0) continue;
        if (this.stMaxY[i] < y - radius || this.stMinY[i] > y + radius) continue;
        if (sphereOverlapsShape(x, y, z, radius, this.st[i], this.stCos[i], this.stSin[i])) return true;
      }
    }
    if (this.dyn.length > 0 && !(opts && opts.ignoreDynamic)) {
      const ignoreId = opts && opts.ignoreDynId !== undefined ? opts.ignoreDynId : NaN;
      for (let k = 0; k < this.dyn.length; k++) {
        const dc = this.dyn[k];
        if (dc.id === ignoreId) continue;
        const s = dc.shape;
        if ((colliderFlags(s) & skip) !== 0) continue;
        let c = 1, sn = 0;
        if (s.kind === 'box' && s.yaw !== 0) { c = Math.cos(s.yaw); sn = Math.sin(s.yaw); }
        if (sphereOverlapsShape(x, y, z, radius, s, c, sn)) return true;
      }
    }
    return false;
  }

  queryDynamic(center: Vec3, radius: number, out: number[]): number {
    let count = 0;
    const dyn = this.dyn;
    for (let k = 0; k < dyn.length; k++) {
      const s = dyn[k].shape;
      let c = 1, sn = 0;
      if (s.kind === 'box' && s.yaw !== 0) { c = Math.cos(s.yaw); sn = Math.sin(s.yaw); }
      if (sphereOverlapsShape(center.x, center.y, center.z, radius, s, c, sn)) out[count++] = dyn[k].id;
    }
    out.length = count;
    return count;
  }

  groundHeight(x: number, z: number, fromY: number): number {
    let best = this.world.heightAt(x, z);
    const limit = fromY + 0.6;
    if (this.n > 0) {
      this.newStamp();
      const cnt = this.gatherStatic(x, z, x, z);
      const found = this.found;
      for (let k = 0; k < cnt; k++) {
        const i = found[k];
        if ((this.stFlags[i] & F_NOPLAYER) !== 0) continue;
        const top = topAt(this.st[i], this.stCos[i], this.stSin[i], x, z);
        if (top > best && top <= limit) best = top;
      }
    }
    const dyn = this.dyn;
    for (let k = 0; k < dyn.length; k++) {
      const s = dyn[k].shape;
      if (s.noPlayer) continue;
      let c = 1, sn = 0;
      if (s.kind === 'box' && s.yaw !== 0) { c = Math.cos(s.yaw); sn = Math.sin(s.yaw); }
      const top = topAt(s, c, sn, x, z);
      if (top > best && top <= limit) best = top;
    }
    return best;
  }

  collect(
    minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number,
    out: Collider[], outDyn: (DynamicCollider | null)[],
  ): number {
    let count = 0;
    if (this.n > 0) {
      this.newStamp();
      const cnt = this.gatherStatic(minX, minZ, maxX, maxZ);
      const found = this.found;
      for (let k = 0; k < cnt; k++) {
        const i = found[k];
        if ((this.stFlags[i] & F_NOPLAYER) !== 0) continue;
        if (this.stMaxY[i] < minY || this.stMinY[i] > maxY) continue;
        out[count] = this.st[i];
        outDyn[count] = null;
        count++;
      }
    }
    const dyn = this.dyn;
    if (dyn.length > 0) {
      const bb = this.bb;
      for (let k = 0; k < dyn.length; k++) {
        const s = dyn[k].shape;
        if (s.noPlayer) continue;
        let c = 1, sn = 0;
        if (s.kind === 'box' && s.yaw !== 0) { c = Math.cos(s.yaw); sn = Math.sin(s.yaw); }
        shapeBounds(s, c, sn, bb);
        if (bb[0] > maxX || bb[3] < minX || bb[2] > maxZ || bb[5] < minZ || bb[1] > maxY || bb[4] < minY) continue;
        out[count] = s;
        outDyn[count] = dyn[k];
        count++;
      }
    }
    return count;
  }
}

// ---------------------------------------------------------------------------
// Shape helpers
// ---------------------------------------------------------------------------

/** World-space bounds of a collider: [minX, minY, minZ, maxX, maxY, maxZ]. */
function shapeBounds(c: Collider, cos: number, sin: number, out: Float64Array): void {
  if (c.kind === 'box') {
    const ex = Math.abs(c.hx * cos) + Math.abs(c.hz * sin);
    const ez = Math.abs(c.hx * sin) + Math.abs(c.hz * cos);
    out[0] = c.x - ex; out[1] = c.y - c.hy; out[2] = c.z - ez;
    out[3] = c.x + ex; out[4] = c.y + c.hy; out[5] = c.z + ez;
  } else if (c.kind === 'cyl') {
    out[0] = c.x - c.r; out[1] = c.y; out[2] = c.z - c.r;
    out[3] = c.x + c.r; out[4] = c.y + c.h; out[5] = c.z + c.r;
  } else {
    out[0] = c.x - c.r; out[1] = c.y - c.r; out[2] = c.z - c.r;
    out[3] = c.x + c.r; out[4] = c.y + c.r; out[5] = c.z + c.r;
  }
}

function sphereOverlapsShape(x: number, y: number, z: number, r: number, s: Collider, cos: number, sin: number): boolean {
  if (s.kind === 'box') {
    const rx = x - s.x, rz = z - s.z;
    const lx = rx * cos - rz * sin, ly = y - s.y, lz = rx * sin + rz * cos;
    const ex = Math.abs(lx) - s.hx, ey = Math.abs(ly) - s.hy, ez = Math.abs(lz) - s.hz;
    const qx = ex > 0 ? ex : 0, qy = ey > 0 ? ey : 0, qz = ez > 0 ? ez : 0;
    return qx * qx + qy * qy + qz * qz < r * r;
  }
  if (s.kind === 'cyl') {
    const rx = x - s.x, rz = z - s.z;
    const dh = Math.sqrt(rx * rx + rz * rz) - s.r;
    const dv = y < s.y ? s.y - y : y > s.y + s.h ? y - (s.y + s.h) : 0;
    const qh = dh > 0 ? dh : 0;
    return qh * qh + dv * dv < r * r;
  }
  const rx = x - s.x, ry = y - s.y, rz = z - s.z;
  const rr = r + s.r;
  return rx * rx + ry * ry + rz * rz < rr * rr;
}

/** Height of the top of a collider above (x, z), or -Infinity if the point is outside its footprint. */
function topAt(s: Collider, cos: number, sin: number, x: number, z: number): number {
  const rx = x - s.x, rz = z - s.z;
  if (s.kind === 'box') {
    const lx = rx * cos - rz * sin, lz = rx * sin + rz * cos;
    return Math.abs(lx) <= s.hx && Math.abs(lz) <= s.hz ? s.y + s.hy : -Infinity;
  }
  const d2 = rx * rx + rz * rz;
  if (d2 > s.r * s.r) return -Infinity;
  return s.kind === 'cyl' ? s.y + s.h : s.y + Math.sqrt(s.r * s.r - d2);
}
