// Kit of Tuner architecture: the small vocabulary of parts every building on the Isle of
// Quire is assembled from, plus the bookkeeping that turns them into world data.
//
// `Site` wraps the world being built (terrain queries, unique ids, POIs, spawn points).
// `Kit` builds one Structure in a local frame: +Y up, origin on the ground, and by
// convention local +Z is the FRONT of a building (its door side). Every helper takes
// local coordinates; parts and colliders are stored in world space.
//
// Part convention (see StructurePart in ../api): a part's position is the centre of its
// base, and it is rotated about that point by yaw, then pitch, then roll.

import { hashString, TAU } from '../../core/math';
import {
  FluidKind, Surface,
  type Collider, type IWorldQuery, type PartShape, type Poi, type PoiKind, type Region,
  type Structure, type StructureMaterial, type StructurePart, type WorldData,
} from '../api';

export type Mat = StructureMaterial;

export interface PartOpts {
  yaw?: number;
  pitch?: number;
  roll?: number;
  segments?: number;
  taper?: number;
  inner?: number;
  /** Add a matching collider of this surface (boxes and upright round shapes only; tilt is ignored). */
  col?: Surface;
  tag?: string;
  noProjectile?: boolean;
  noPlayer?: boolean;
}

export interface ColOpts {
  yaw?: number;
  tag?: string;
  noProjectile?: boolean;
  noPlayer?: boolean;
}

/** Yaw that turns a building's front (local +Z) toward the direction (dx, dz). */
export const yawToward = (dx: number, dz: number): number => Math.atan2(dx, dz);

/** Player yaw (0 looks down -Z, positive turns left) that faces from (x, z) toward (tx, tz). */
export const lookYaw = (x: number, z: number, tx: number, tz: number): number => Math.atan2(-(tx - x), -(tz - z));

/** Rotate a local vector by yaw, pitch, roll (matrix Ry·Rx·Rz), the same order the renderer uses. */
export const rotateYPR = (x: number, y: number, z: number, yaw: number, pitch: number, roll: number): [number, number, number] => {
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const x1 = x * cr - y * sr, y1 = x * sr + y * cr;
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const y2 = y1 * cp - z * sp, z2 = y1 * sp + z * cp;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  return [x1 * cy + z2 * sy, y2, -x1 * sy + z2 * cy];
};

export interface FluidInfo { kind: FluidKind; level: number; depth: number }

// ---------------------------------------------------------------------------
// Site
// ---------------------------------------------------------------------------

export class Site {
  readonly data: WorldData;
  readonly q: IWorldQuery;
  private readonly ids = new Set<string>();

  constructor(data: WorldData, q: IWorldQuery) {
    this.data = data;
    this.q = q;
    for (const s of data.structures) this.ids.add(s.id);
    for (const p of data.pois) this.ids.add(p.id);
  }

  /** Reserve an id, adding a numeric suffix if it is already taken. */
  uid(id: string): string {
    let out = id;
    let n = 2;
    while (this.ids.has(out)) out = `${id}~${n++}`;
    this.ids.add(out);
    return out;
  }

  ground(x: number, z: number): number {
    const h = this.q.heightAt(x, z);
    return Number.isFinite(h) ? h : 0;
  }

  slope(x: number, z: number): number {
    const s = this.q.slopeAt(x, z);
    return Number.isFinite(s) ? s : 0;
  }

  /** Fluid at a point (copied, safe to keep), or null if dry. */
  fluid(x: number, z: number): FluidInfo | null {
    const f = this.q.fluidAt(x, z);
    if (!f || !(f.depth > 0)) return null;
    return { kind: f.kind, level: f.level, depth: f.depth };
  }

  isDry(x: number, z: number): boolean {
    return this.fluid(x, z) === null;
  }

  /** Height a player would stand at: the ground, or the fluid surface where there is fluid. */
  surfaceY(x: number, z: number): number {
    const f = this.fluid(x, z);
    const g = this.ground(x, z);
    return f ? Math.max(g, f.level) : g;
  }

  /** True if lava lies within `radius` of the point. */
  nearLava(x: number, z: number, radius: number): boolean {
    for (let r = 0; r <= radius; r += Math.max(3, radius / 4)) {
      const n = r === 0 ? 1 : 10;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        const f = this.fluid(x + Math.cos(a) * r, z + Math.sin(a) * r);
        if (f && f.kind === FluidKind.Lava) return true;
      }
    }
    return false;
  }

  /** True if a vertical player-sized capsule standing at (x, y, z) would touch any collider. */
  blocked(x: number, y: number, z: number, radius = 0.5, height = 1.9): boolean {
    for (const c of this.data.colliders) {
      if (c.kind === 'box') {
        if (y + height < c.y - c.hy || y > c.y + c.hy - 0.02) continue;
        const dx = x - c.x, dz = z - c.z;
        const co = Math.cos(c.yaw), si = Math.sin(c.yaw);
        const lx = dx * co - dz * si, lz = dx * si + dz * co;
        if (Math.abs(lx) < c.hx + radius && Math.abs(lz) < c.hz + radius) return true;
      } else if (c.kind === 'cyl') {
        if (y + height < c.y || y > c.y + c.h - 0.02) continue;
        if (Math.hypot(x - c.x, z - c.z) < c.r + radius) return true;
      } else {
        if (y + height < c.y - c.r || y > c.y + c.r) continue;
        if (Math.hypot(x - c.x, z - c.z) < c.r + radius) return true;
      }
    }
    return false;
  }

  /** Flat-topped collider surface (box or cylinder) under a point at or below `fromY`, or the ground. */
  standY(x: number, z: number, fromY: number): number {
    let best = this.ground(x, z);
    for (const c of this.data.colliders) {
      if (c.noPlayer) continue;
      let top: number;
      if (c.kind === 'box') {
        const dx = x - c.x, dz = z - c.z;
        const co = Math.cos(c.yaw), si = Math.sin(c.yaw);
        if (Math.abs(dx * co - dz * si) > c.hx || Math.abs(dx * si + dz * co) > c.hz) continue;
        top = c.y + c.hy;
      } else if (c.kind === 'cyl') {
        if (Math.hypot(x - c.x, z - c.z) > c.r) continue;
        top = c.y + c.h;
      } else continue;
      if (top <= fromY && top > best) best = top;
    }
    return best;
  }

  /**
   * Find a point near (x, z) that satisfies `ok`, searching outward in rings up to `maxR`.
   * Returns the original point if it already passes, or null if nothing passes.
   */
  search(x: number, z: number, maxR: number, ok: (x: number, z: number) => boolean, step = 3): { x: number; z: number } | null {
    if (ok(x, z)) return { x, z };
    for (let r = step; r <= maxR + 1e-6; r += step) {
      const n = Math.max(8, Math.round((TAU * r) / step));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + r * 0.37;
        const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
        if (ok(px, pz)) return { x: px, z: pz };
      }
    }
    return null;
  }

  /** Start a structure. `y` defaults to the ground height at (x, z). */
  struct(id: string, kind: string, x: number, z: number, o: { y?: number; yaw?: number; name?: string } = {}): Kit {
    const y = o.y ?? this.ground(x, z);
    const s: Structure = { id: this.uid(id), kind, x, y, z, parts: [] };
    if (o.name) s.name = o.name;
    this.data.structures.push(s);
    return new Kit(this, s, x, y, z, o.yaw ?? 0, y, hashString(s.id));
  }

  poi(kind: PoiKind, id: string, name: string, x: number, y: number, z: number, r: number, data?: Record<string, number | string | boolean>): Poi {
    const p: Poi = { id: this.uid(id), kind, name, x, y, z, r, region: this.q.regionAt(x, z) as Region };
    if (data) p.data = data;
    this.data.pois.push(p);
    return p;
  }

  spawn(x: number, y: number, z: number, yaw: number, group: string): void {
    this.data.spawns.push({ x, y, z, yaw, group });
  }

  collider(c: Collider): void {
    this.data.colliders.push(c);
  }
}

// ---------------------------------------------------------------------------
// Kit
// ---------------------------------------------------------------------------

const ROUND_SHAPES: ReadonlySet<PartShape> = new Set<PartShape>(['cylinder', 'cone', 'sphere', 'dome', 'torus', 'bell', 'ring']);

export class Kit {
  private readonly cos: number;
  private readonly sin: number;

  constructor(
    readonly site: Site,
    readonly s: Structure,
    readonly ox: number,
    readonly oy: number,
    readonly oz: number,
    readonly yaw: number,
    /** World height used for fake ambient occlusion on parts added through this kit. */
    readonly groundY: number,
    private readonly seedBase: number,
  ) {
    this.cos = Math.cos(yaw);
    this.sin = Math.sin(yaw);
  }

  /** A child frame at a local position and yaw; parts still go to the same structure. */
  sub(lx: number, ly: number, lz: number, yaw = 0, groundLocalY?: number): Kit {
    const g = groundLocalY === undefined ? this.groundY : this.oy + groundLocalY;
    return new Kit(this.site, this.s, this.wx(lx, lz), this.oy + ly, this.wz(lx, lz), this.yaw + yaw, g, this.seedBase);
  }

  /** Same frame, but fake ambient occlusion measured from a different ground height (local y). */
  onGround(groundLocalY: number): Kit {
    return new Kit(this.site, this.s, this.ox, this.oy, this.oz, this.yaw, this.oy + groundLocalY, this.seedBase);
  }

  wx(lx: number, lz: number): number { return this.ox + lx * this.cos + lz * this.sin; }
  wz(lx: number, lz: number): number { return this.oz - lx * this.sin + lz * this.cos; }
  wy(ly: number): number { return this.oy + ly; }

  /** Terrain height under a local point, as a local y. */
  groundAt(lx: number, lz: number): number {
    return this.site.ground(this.wx(lx, lz), this.wz(lx, lz)) - this.oy;
  }

  // ---- parts ---------------------------------------------------------------

  part(shape: PartShape, lx: number, ly: number, lz: number, sx: number, sy: number, sz: number, mat: Mat, o: PartOpts = {}): StructurePart {
    const p: StructurePart = {
      shape,
      x: this.wx(lx, lz), y: this.oy + ly, z: this.wz(lx, lz),
      sx, sy, sz,
      yaw: this.yaw + (o.yaw ?? 0),
      mat,
      seed: (this.seedBase + this.s.parts.length * 7919) | 0,
    };
    if (o.pitch) p.pitch = o.pitch;
    if (o.roll) p.roll = o.roll;
    if (o.segments !== undefined) p.segments = o.segments;
    if (o.taper !== undefined) p.taper = o.taper;
    if (o.inner !== undefined) p.inner = o.inner;
    if (Math.abs(this.groundY - this.s.y) > 1e-6) p.ground = this.groundY;
    this.s.parts.push(p);
    if (o.col !== undefined) {
      const co: ColOpts = { yaw: o.yaw, tag: o.tag, noProjectile: o.noProjectile, noPlayer: o.noPlayer };
      if (shape === 'box') {
        this.colBox(lx, ly + sy / 2, lz, sx / 2, sy / 2, sz / 2, o.col, co);
      } else if (shape === 'sphere') {
        this.colSphere(lx, ly + sy / 2, lz, Math.max(sx, sz) / 2, o.col, co);
      } else if (ROUND_SHAPES.has(shape)) {
        const t = shape === 'cylinder' ? (o.taper ?? 1) : shape === 'cone' ? 0.45 : 1;
        this.colCyl(lx, ly, lz, (Math.max(sx, sz) / 2) * (0.5 + 0.5 * Math.min(t, 1.2)), sy, o.col, co);
      }
    }
    return p;
  }

  box(lx: number, ly: number, lz: number, sx: number, sy: number, sz: number, mat: Mat, o?: PartOpts): StructurePart {
    return this.part('box', lx, ly, lz, sx, sy, sz, mat, o);
  }
  /** Upright cylinder of diameter d and height h. */
  cyl(lx: number, ly: number, lz: number, d: number, h: number, mat: Mat, o?: PartOpts): StructurePart {
    return this.part('cylinder', lx, ly, lz, d, h, d, mat, o);
  }
  cone(lx: number, ly: number, lz: number, d: number, h: number, mat: Mat, o?: PartOpts): StructurePart {
    return this.part('cone', lx, ly, lz, d, h, d, mat, o);
  }
  /** Sphere of diameter d whose LOWEST point is at ly. */
  ball(lx: number, ly: number, lz: number, d: number, mat: Mat, o?: PartOpts): StructurePart {
    return this.part('sphere', lx, ly, lz, d, d, d, mat, o);
  }
  dome(lx: number, ly: number, lz: number, d: number, h: number, mat: Mat, o?: PartOpts): StructurePart {
    return this.part('dome', lx, ly, lz, d, h, d, mat, o);
  }
  torus(lx: number, ly: number, lz: number, d: number, tube: number, mat: Mat, o?: PartOpts): StructurePart {
    return this.part('torus', lx, ly, lz, d, tube, d, mat, o);
  }
  ring(lx: number, ly: number, lz: number, d: number, h: number, inner: number, mat: Mat, o?: PartOpts): StructurePart {
    return this.part('ring', lx, ly, lz, d, h, d, mat, { ...o, inner });
  }
  bell(lx: number, ly: number, lz: number, d: number, h: number, mat: Mat, o?: PartOpts): StructurePart {
    return this.part('bell', lx, ly, lz, d, h, d, mat, o);
  }
  prism(lx: number, ly: number, lz: number, sx: number, sy: number, sz: number, mat: Mat, o?: PartOpts): StructurePart {
    return this.part('prism', lx, ly, lz, sx, sy, sz, mat, o);
  }
  /** Arch standing across local X: feet at lx ± span/2, crown at ly + rise, `depth` along Z. */
  arch(lx: number, ly: number, lz: number, span: number, rise: number, depth: number, inner: number, mat: Mat, o?: PartOpts): StructurePart {
    return this.part('arch', lx, ly, lz, span, rise, depth, mat, { ...o, inner });
  }

  /**
   * A straight member from A to B (local points): a box (default) or a round pole.
   * `w` is the thickness across the member; `d` (boxes only) the other thickness.
   */
  beam(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, mat: Mat,
    o: { round?: boolean; d?: number; segments?: number; taper?: number } = {}): StructurePart {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz) || 0.001;
    const horiz = Math.hypot(dx, dz);
    const pitch = Math.atan2(horiz, dy);
    const yaw = horiz > 1e-6 ? Math.atan2(dx, dz) : 0;
    if (o.round) {
      return this.part('cylinder', ax, ay, az, w, len, w, mat, { yaw, pitch, segments: o.segments ?? 6, taper: o.taper });
    }
    return this.part('box', ax, ay, az, w, len, o.d ?? w, mat, { yaw, pitch });
  }

  /**
   * A thin disc standing on edge (gongs, plates, finials). (lx, ly, lz) is the disc CENTRE;
   * `yaw` is the direction its face looks toward (0 = local +Z).
   */
  disc(lx: number, ly: number, lz: number, d: number, thick: number, mat: Mat, yaw = 0, segments = 14): StructurePart {
    const bx = lx - Math.sin(yaw) * thick / 2, bz = lz - Math.cos(yaw) * thick / 2;
    return this.part('cylinder', bx, ly, bz, d, thick, d, mat, { yaw, pitch: Math.PI / 2, segments });
  }

  // ---- colliders -----------------------------------------------------------

  /** Box collider; (lx, ly, lz) is its CENTRE. */
  colBox(lx: number, ly: number, lz: number, hx: number, hy: number, hz: number, mat: Surface, o: ColOpts = {}): void {
    const c: Collider = {
      kind: 'box', mat,
      x: this.wx(lx, lz), y: this.oy + ly, z: this.wz(lx, lz),
      hx, hy, hz, yaw: this.yaw + (o.yaw ?? 0),
    };
    this.flag(c, o);
  }
  /** Upright cylinder collider; (lx, ly, lz) is the centre of its base. */
  colCyl(lx: number, ly: number, lz: number, r: number, h: number, mat: Surface, o: ColOpts = {}): void {
    const c: Collider = { kind: 'cyl', mat, x: this.wx(lx, lz), y: this.oy + ly, z: this.wz(lx, lz), r, h };
    this.flag(c, o);
  }
  /** Sphere collider; (lx, ly, lz) is its centre. */
  colSphere(lx: number, ly: number, lz: number, r: number, mat: Surface, o: ColOpts = {}): void {
    const c: Collider = { kind: 'sphere', mat, x: this.wx(lx, lz), y: this.oy + ly, z: this.wz(lx, lz), r };
    this.flag(c, o);
  }
  private flag(c: Collider, o: ColOpts): void {
    if (o.tag) c.tag = o.tag;
    if (o.noProjectile) c.noProjectile = true;
    if (o.noPlayer) c.noPlayer = true;
    this.site.collider(c);
  }

  // ---- Tuner components ----------------------------------------------------

  /**
   * A tapered drystone drum built of stacked rings, each a touch narrower than the one
   * below so that the courses read as ledges. Returns the local y of its top.
   */
  drum(lx: number, ly: number, lz: number, rBottom: number, rTop: number, h: number, rings: number, mat: Mat = 'drystone',
    o: { segments?: number; col?: Surface | null; tag?: string; ledge?: number } = {}): number {
    const n = Math.max(1, rings);
    const ledge = o.ledge ?? 0.05;
    for (let i = 0; i < n; i++) {
      const r0 = rBottom + (rTop - rBottom) * (i / n);
      const r1 = rBottom + (rTop - rBottom) * ((i + 1) / n) + (i < n - 1 ? ledge : 0);
      this.part('cylinder', lx, ly + (h * i) / n, lz, r0 * 2, h / n + 0.001, r0 * 2, mat, {
        taper: r1 / r0, segments: o.segments ?? 12, yaw: i * 0.39,
      });
    }
    if (o.col !== null) this.colCyl(lx, ly, lz, (rBottom + rTop) / 2, h, o.col ?? Surface.Stone, { tag: o.tag });
    return ly + h;
  }

  /** Bronze finial: a short stem carrying a small disc on edge — the Tuners' mark. Returns the top y. */
  finial(lx: number, ly: number, lz: number, scale = 1, yaw = 0): number {
    const s = scale;
    this.cyl(lx, ly, lz, 0.12 * s, 0.5 * s, 'bronze', { segments: 6 });
    this.ball(lx, ly + 0.38 * s, lz, 0.26 * s, 'bronze', { segments: 6 });
    this.disc(lx, ly + 0.98 * s, lz, 0.72 * s, 0.07 * s, 'bronze', yaw, 10);
    return ly + 1.34 * s;
  }

  /** Verdigris dome on a narrow eave ring, crowned with a finial. Returns the top y. */
  domeCap(lx: number, ly: number, lz: number, r: number, h: number,
    o: { mat?: Mat; eave?: Mat; finial?: boolean; yaw?: number; segments?: number } = {}): number {
    const seg = o.segments ?? 12;
    this.cyl(lx, ly, lz, r * 2.2, 0.24, o.eave ?? 'bronze', { segments: seg, taper: 0.96 });
    this.dome(lx, ly + 0.24, lz, r * 2, h, o.mat ?? 'verdigris', { segments: seg });
    if (o.finial === false) return ly + 0.24 + h;
    return this.finial(lx, ly + 0.24 + h - 0.06, lz, Math.max(0.8, r * 0.36), o.yaw ?? 0);
  }

  /**
   * A doorway: a dark recessed panel under a round head, in a stone surround. The origin is
   * on the wall face at ground level; the door faces local +Z after `yaw`.
   */
  doorway(lx: number, ly: number, lz: number, yaw: number, w = 1.2, h = 2.3, surround: Mat = 'drystoneDark'): void {
    const k = this.sub(lx, ly, lz, yaw);
    const straight = h - w / 2;
    k.box(0, 0, -0.06, w, straight, 0.3, 'shadow');
    k.arch(0, straight, -0.06, w, w / 2, 0.3, 0, 'shadow', { segments: 6 });
    k.box(-(w / 2 + 0.14), 0, 0, 0.28, straight, 0.44, surround);
    k.box(w / 2 + 0.14, 0, 0, 0.28, straight, 0.44, surround);
    k.arch(0, straight, 0, w + 0.56, w / 2 + 0.28, 0.44, w / (w + 0.56), surround, { segments: 6 });
    k.box(0, -0.3, 0.3, w + 0.9, 0.44, 0.8, surround);
  }

  /** A dark window slit on a wall face (faces local +Z after `yaw`). */
  slit(lx: number, ly: number, lz: number, yaw: number, w = 0.34, h = 1.0): void {
    const k = this.sub(lx, ly, lz, yaw);
    k.box(0, 0, -0.1, w, h, 0.26, 'shadow');
    k.box(0, -0.12, -0.05, w + 0.3, 0.12, 0.3, 'drystoneDark');
  }

  /**
   * A striped cloth wind-sock on a timber pole. `yaw` is the direction the sock streams
   * toward (0 = local +Z). Returns the pole-top y.
   */
  windsock(lx: number, ly: number, lz: number, poleH: number, yaw: number, colors: Mat[], scale = 1): number {
    this.cyl(lx, ly, lz, 0.13 * scale, poleH, 'wood', { segments: 5, taper: 0.7 });
    const top = ly + poleH;
    this.ball(lx, top - 0.05, lz, 0.2 * scale, 'bronze', { segments: 6 });
    // The sock: tapering tube segments that droop a little more toward the tail.
    let px = lx, py = top - 0.42 * scale, pz = lz;
    let d = 0.62 * scale;
    this.torus(px - Math.sin(yaw) * 0.04, py, pz - Math.cos(yaw) * 0.04, d + 0.1, 0.08, 'bronze',
      { yaw, pitch: Math.PI / 2, segments: 8 });
    const n = colors.length;
    for (let i = 0; i < n; i++) {
      const len = (0.62 - i * 0.04) * scale;
      const droop = 0.16 + i * 0.1;
      const pitch = Math.PI / 2 + droop;
      const nd = d * 0.8;
      this.part('cylinder', px, py, pz, d, len, d, colors[i], { yaw, pitch, taper: nd / d, segments: 7 });
      const [ax, ay, az] = rotateYPR(0, len, 0, yaw, pitch, 0);
      px += ax; py += ay; pz += az;
      d = nd;
    }
    return top;
  }

  /** A triangular pennant flying from (lx, ly, lz) (the middle of its hoist) toward `yaw`. */
  pennant(lx: number, ly: number, lz: number, yaw: number, len: number, hoist: number, mat: Mat, droop = 0.18): void {
    // Prism: triangle in XY, apex +Y. Roll -90° lays the apex along +X; yaw then aims +X at the streaming direction.
    this.part('prism', lx, ly, lz, hoist, len, 0.05, mat, { yaw: yaw - Math.PI / 2, roll: -Math.PI / 2 - droop });
  }

  /** A slim timber pole flying a pennant. */
  pennantPole(lx: number, ly: number, lz: number, h: number, yaw: number, mat: Mat, len = 1.3): void {
    this.cyl(lx, ly, lz, 0.11, h, 'wood', { segments: 5, taper: 0.7 });
    this.ball(lx, ly + h - 0.04, lz, 0.16, 'bronze', { segments: 6 });
    this.pennant(lx + Math.sin(yaw) * 0.06, ly + h - 0.5, lz + Math.cos(yaw) * 0.06, yaw, len, 0.6, mat);
  }

  /**
   * Lantern post: timber post, bronze dish, amber glow, verdigris cap. Adds a thin collider
   * and returns the local position of the light.
   */
  lanternPost(lx: number, ly: number, lz: number, h = 2.5, col = true): { x: number; y: number; z: number } {
    this.cyl(lx, ly - 0.3, lz, 0.34, 0.5, 'drystoneDark', { segments: 6, taper: 0.8 });
    this.cyl(lx, ly, lz, 0.15, h, 'wood', { segments: 5, taper: 0.8 });
    this.cyl(lx, ly + h, lz, 0.2, 0.1, 'bronze', { segments: 6, taper: 2.2 });
    this.cyl(lx, ly + h + 0.1, lz, 0.3, 0.34, 'glowAmber', { segments: 6, taper: 0.9 });
    this.cone(lx, ly + h + 0.44, lz, 0.56, 0.3, 'verdigris', { segments: 6 });
    this.ball(lx, ly + h + 0.7, lz, 0.1, 'bronze', { segments: 5 });
    if (col) this.colCyl(lx, ly, lz, 0.14, h + 0.7, Surface.Wood, { noProjectile: true });
    return { x: this.wx(lx, lz), y: this.oy + ly + h + 0.27, z: this.wz(lx, lz) };
  }

  /**
   * A bronze bell hung from `hangY` (local y of the beam or vault above). `ly` is the lip.
   * `clapper`: material of the clapper ball, or null for a bell with no clapper.
   */
  hangBell(lx: number, ly: number, lz: number, d: number, h: number, hangY: number,
    o: { clapper?: Mat | null; yaw?: number; segments?: number; mat?: Mat } = {}): void {
    const seg = o.segments ?? 10;
    this.bell(lx, ly, lz, d, h, o.mat ?? 'bronze', { segments: seg, yaw: o.yaw });
    // Crown loop and hanger.
    const loop = d * 0.2;
    const ly0 = o.yaw ?? 0;
    const tube = loop * 0.3;
    this.torus(lx - Math.sin(ly0) * tube / 2, ly + h + loop * 0.36, lz - Math.cos(ly0) * tube / 2, loop, tube, 'bronze',
      { pitch: Math.PI / 2, yaw: ly0, segments: 6 });
    if (hangY > ly + h + loop * 0.6) this.cyl(lx, ly + h + loop * 0.6, lz, Math.max(0.05, d * 0.035), hangY - (ly + h + loop * 0.6), 'woodDark', { segments: 4 });
    // A bronze band above the lip.
    this.torus(lx, ly + h * 0.1, lz, d * 0.9, Math.max(0.05, d * 0.045), 'copper', { segments: seg });
    if (o.clapper !== null) {
      const c = o.clapper ?? 'bronze';
      this.cyl(lx, ly + d * 0.05, lz, Math.max(0.04, d * 0.03), h * 0.6, 'woodDark', { segments: 4 });
      this.ball(lx, ly - d * 0.12, lz, d * 0.2, c, { segments: 6 });
    }
  }

  /** A band of small flat tiles around a round wall (alternating materials). */
  tileBand(lx: number, ly: number, lz: number, r: number, h: number, n: number, mats: Mat[], phase = 0): void {
    const w = ((TAU * r) / n) * 0.9;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + phase;
      this.box(lx + Math.sin(a) * (r - 0.03), ly, lz + Math.cos(a) * (r - 0.03), w, h, 0.12, mats[i % mats.length], { yaw: a });
    }
  }

  /**
   * A tile mural on a flat panel: a cream ground with teal tiles in a rippling pattern and a
   * bronze sun-disc. The panel stands on (lx, ly, lz) and faces local +Z after `yaw`.
   */
  mural(lx: number, ly: number, lz: number, yaw: number, w: number, h: number, pattern = 0): void {
    const k = this.sub(lx, ly, lz, yaw);
    k.box(0, 0, -0.06, w, h, 0.1, 'plaster');
    const cols = Math.max(4, Math.round(w / 0.42));
    const rows = Math.max(3, Math.round(h / 0.42));
    const tw = w / cols, th = h / rows;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        // Concentric ripples spreading from a point low on the panel.
        const u = (i + 0.5) / cols - 0.5, v = (j + 0.5) / rows;
        const d = Math.hypot(u * (w / h) * 1.0, v - 0.12 + pattern * 0.07);
        const wave = Math.sin(d * (9 + pattern * 2.3) + pattern * 1.7);
        const edge = j === 0 || j === rows - 1;
        if (edge ? (i + j) % 2 === 0 : wave > 0.25) {
          k.box((i + 0.5 - cols / 2) * tw, j * th + th * 0.06, 0.0, tw * 0.86, th * 0.86, 0.06, 'tile');
        }
      }
    }
    k.disc(0, h * 0.12 + 0.16, 0.03, Math.min(w, h) * 0.26, 0.05, 'bronze', 0, 10);
    // Frame.
    k.box(0, h, -0.06, w + 0.24, 0.14, 0.2, 'bronze');
    k.box(0, -0.12, -0.06, w + 0.3, 0.14, 0.24, 'drystoneDark');
  }

  /** A round stone footing that hides the join with sloping ground: from `depth` below ly to `rise` above. */
  footing(lx: number, ly: number, lz: number, r: number, depth: number, rise: number, mat: Mat = 'drystoneDark', segments = 12): void {
    this.cyl(lx, ly - depth, lz, r * 2, depth + rise, mat, { segments, taper: 0.94 });
  }
}

/** Map a structure material to the collision surface it should sound and react like. */
export const surfaceOf = (m: Mat): Surface => {
  switch (m) {
    case 'bronze': case 'copper': case 'verdigris': return Surface.Bronze;
    case 'wood': case 'woodDark': return Surface.Wood;
    case 'basalt': return Surface.Basalt;
    case 'obsidian': return Surface.Obsidian;
    case 'limestone': case 'sandstone': return Surface.Rock;
    default: return Surface.Stone;
  }
};
