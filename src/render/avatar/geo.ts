// Tiny procedural modelling kit for the avatars.
//
// A `Geo` collects flat-shaded, vertex-coloured triangles from a handful of
// chunky primitives (ringed tubes, boxes, balls, tori, prisms, panels). Every
// body segment of a fighter is modelled into one Geo and becomes one draw call.
// This runs once per look, never per frame.

import * as THREE from 'three';

const _m = new THREE.Matrix4();
const _e = new THREE.Euler();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _col = new THREE.Color();

/** Transform helper: translation, XYZ Euler rotation (radians), scale. Returns a new matrix. */
export function xf(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 {
  _q.setFromEuler(_e.set(rx, ry, rz, 'XYZ'));
  return new THREE.Matrix4().compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
}

/** One ring of a tube: height, half extents, optional centre offset. */
export type Ring = readonly [y: number, rx: number, rz: number, ox?: number, oz?: number];

export interface TubeOpts {
  /** Close the bottom / top with a flat cap (default true). */
  capB?: boolean;
  capT?: boolean;
  /** Rotation of the first corner around the axis, radians. */
  phase?: number;
  /** Emit both windings (for open, thin shells seen from inside). */
  twoSided?: boolean;
}

const IDENTITY = new THREE.Matrix4();

export class Geo {
  private pos: number[] = [];
  private col: number[] = [];
  /** Scratch vertices of the primitive being emitted: x, y, z, shade. */
  private tv: number[] = [];
  private tf: number[] = [];
  private cr = 1;
  private cg = 1;
  private cb = 1;
  private shB = 0.86;
  private shT = 1;
  /** Mirror everything in X (left-side copies of right-side parts). */
  flipX = false;
  /** Applied before every primitive transform. */
  readonly base = new THREE.Matrix4();

  constructor(flipX = false) {
    this.flipX = flipX;
  }

  get triangles(): number {
    return this.pos.length / 9;
  }

  get empty(): boolean {
    return this.pos.length === 0;
  }

  /** Current colour (sRGB hex), optionally brightened / darkened. */
  c(hex: number, mul = 1): this {
    _col.setHex(hex);
    this.cr = _col.r * mul;
    this.cg = _col.g * mul;
    this.cb = _col.b * mul;
    return this;
  }

  /** Vertical value gradient of the following primitives (multiplier at their bottom and top). */
  shade(bottom = 0.86, top = 1): this {
    this.shB = bottom;
    this.shT = top;
    return this;
  }

  // ---- low level ---------------------------------------------------------

  private begin(): void {
    this.tv.length = 0;
    this.tf.length = 0;
  }

  private v(x: number, y: number, z: number, shade = 1): number {
    this.tv.push(x, y, z, shade);
    return this.tv.length / 4 - 1;
  }

  /** Triangle whose normal should point away from (cx, cy, cz). */
  private fo(a: number, b: number, c: number, cx: number, cy: number, cz: number): void {
    const t = this.tv;
    const ax = t[a * 4], ay = t[a * 4 + 1], az = t[a * 4 + 2];
    const bx = t[b * 4], by = t[b * 4 + 1], bz = t[b * 4 + 2];
    const ex = t[c * 4], ey = t[c * 4 + 1], ez = t[c * 4 + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = ex - ax, vy = ey - ay, vz = ez - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-16) return;
    const mx = (ax + bx + ex) / 3 - cx, my = (ay + by + ey) / 3 - cy, mz = (az + bz + ez) / 3 - cz;
    if (nx * mx + ny * my + nz * mz >= 0) this.tf.push(a, b, c);
    else this.tf.push(a, c, b);
  }

  /** Triangle with the winding as given. */
  private f(a: number, b: number, c: number): void {
    this.tf.push(a, b, c);
  }

  private end(m: THREE.Matrix4 = IDENTITY): void {
    _m.multiplyMatrices(this.base, m);
    const e = _m.elements;
    let flip = _m.determinant() < 0;
    if (this.flipX) flip = !flip;
    const t = this.tv, f = this.tf;
    for (let i = 0; i < f.length; i += 3) {
      const i0 = f[i], i1 = flip ? f[i + 2] : f[i + 1], i2 = flip ? f[i + 1] : f[i + 2];
      this.emit(e, t, i0);
      this.emit(e, t, i1);
      this.emit(e, t, i2);
    }
  }

  private emit(e: ArrayLike<number>, t: number[], i: number): void {
    const x = t[i * 4], y = t[i * 4 + 1], z = t[i * 4 + 2], sh = t[i * 4 + 3];
    let wx = e[0] * x + e[4] * y + e[8] * z + e[12];
    const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
    const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
    if (this.flipX) wx = -wx;
    this.pos.push(wx, wy, wz);
    this.col.push(this.cr * sh, this.cg * sh, this.cb * sh);
  }

  // ---- primitives --------------------------------------------------------

  /**
   * A stack of elliptical rings with `sides` corners joined by flat faces: limbs,
   * torsos, hats, skirts, bells. A ring with zero radius is a point.
   */
  tube(rings: readonly Ring[], sides: number, m?: THREE.Matrix4, o: TubeOpts = {}): this {
    const rs = rings[rings.length - 1][0] < rings[0][0] ? [...rings].reverse() : rings;
    const phase = o.phase ?? 0;
    const y0 = rs[0][0], y1 = rs[rs.length - 1][0];
    const span = Math.max(1e-6, y1 - y0);
    this.begin();
    for (let j = 0; j < rs.length; j++) {
      const r = rs[j];
      const sh = this.shB + (this.shT - this.shB) * ((r[0] - y0) / span);
      for (let i = 0; i < sides; i++) {
        const a = phase + (i / sides) * Math.PI * 2;
        this.v((r[3] ?? 0) + Math.cos(a) * r[1], r[0], (r[4] ?? 0) + Math.sin(a) * r[2], sh);
      }
    }
    for (let j = 0; j < rs.length - 1; j++) {
      const a = rs[j], b = rs[j + 1];
      const cx = ((a[3] ?? 0) + (b[3] ?? 0)) / 2, cz = ((a[4] ?? 0) + (b[4] ?? 0)) / 2;
      let cy = (a[0] + b[0]) / 2;
      // A flat annulus between two rings at the same height faces up when the
      // stack narrows there (a ledge on top) and down when it widens (an underside).
      if (Math.abs(b[0] - a[0]) < 1e-6) cy += b[1] + b[2] > a[1] + a[2] ? 1e6 : -1e6;
      const before = this.tf.length;
      for (let i = 0; i < sides; i++) {
        const i0 = j * sides + i, i1 = j * sides + ((i + 1) % sides);
        const i2 = i0 + sides, i3 = i1 + sides;
        this.fo(i0, i2, i3, cx, cy, cz);
        this.fo(i0, i3, i1, cx, cy, cz);
      }
      if (o.twoSided) {
        const after = this.tf.length;
        for (let k = before; k < after; k += 3) this.f(this.tf[k], this.tf[k + 2], this.tf[k + 1]);
      }
    }
    if (o.capB !== false && rs[0][1] > 1e-5 && rs[0][2] > 1e-5) {
      for (let i = 1; i < sides - 1; i++) this.fo(0, i, i + 1, rs[0][3] ?? 0, y0 + 1e6, rs[0][4] ?? 0);
    }
    const last = rs.length - 1;
    if (o.capT !== false && rs[last][1] > 1e-5 && rs[last][2] > 1e-5) {
      const b0 = last * sides;
      for (let i = 1; i < sides - 1; i++) this.fo(b0, b0 + i, b0 + i + 1, rs[last][3] ?? 0, y1 - 1e6, rs[last][4] ?? 0);
    }
    this.end(m);
    return this;
  }

  /** Box centred on the transform's origin; the top face can be scaled for a wedge / frustum. */
  box(w: number, h: number, d: number, m?: THREE.Matrix4, topX = 1, topZ = 1): this {
    const k = Math.SQRT2 / 2;
    return this.tube(
      [
        [-h / 2, w * k, d * k],
        [h / 2, w * k * topX, d * k * topZ],
      ],
      4,
      m,
      { phase: Math.PI / 4 },
    );
  }

  /** Faceted ellipsoid. */
  ball(rx: number, ry: number, rz: number, m?: THREE.Matrix4, sides = 6, stacks = 4): this {
    const rings: Ring[] = [];
    for (let j = 0; j <= stacks; j++) {
      const a = -Math.PI / 2 + (j / stacks) * Math.PI;
      const c = j === 0 || j === stacks ? 0 : Math.cos(a);
      rings.push([Math.sin(a) * ry, c * rx, c * rz]);
    }
    return this.tube(rings, sides, m, { capB: false, capT: false, phase: Math.PI / sides });
  }

  /** Torus around the local Y axis: ring radius R, tube radius r; `arc` < 2π leaves it open (capped). */
  torus(R: number, r: number, seg: number, sides: number, m?: THREE.Matrix4, arc = Math.PI * 2, start = 0, squashY = 1): this {
    const closed = arc >= Math.PI * 2 - 1e-4;
    const n = closed ? seg : seg + 1;
    this.begin();
    for (let i = 0; i < n; i++) {
      const u = start + (i / seg) * arc;
      const cu = Math.cos(u), su = Math.sin(u);
      for (let j = 0; j < sides; j++) {
        const v = (j / sides) * Math.PI * 2 + Math.PI / sides;
        const rr = R + Math.cos(v) * r;
        const sh = this.shB + (this.shT - this.shB) * (0.5 + 0.5 * Math.sin(v));
        this.v(cu * rr, Math.sin(v) * r * squashY, su * rr, sh);
      }
    }
    for (let i = 0; i < seg; i++) {
      const a = i, b = closed ? (i + 1) % seg : i + 1;
      const um = start + ((i + 0.5) / seg) * arc;
      const cx = Math.cos(um) * R, cz = Math.sin(um) * R;
      for (let j = 0; j < sides; j++) {
        const j1 = (j + 1) % sides;
        const i0 = a * sides + j, i1 = a * sides + j1, i2 = b * sides + j, i3 = b * sides + j1;
        this.fo(i0, i2, i3, cx, 0, cz);
        this.fo(i0, i3, i1, cx, 0, cz);
      }
    }
    if (!closed) {
      for (const end of [0, seg]) {
        const u = start + (end / seg) * arc;
        const sgn = end === 0 ? -1 : 1;
        const cx = Math.cos(u) * R - sgn * -Math.sin(u) * 1e3, cz = Math.sin(u) * R - sgn * Math.cos(u) * 1e3;
        for (let j = 1; j < sides - 1; j++) this.fo(end * sides, end * sides + j, end * sides + j + 1, cx, 0, cz);
      }
    }
    this.end(m);
    return this;
  }

  /** Convex polygon in the local XY plane (x0, y0, x1, y1, …) extruded along Z by `depth`, centred. */
  prism(pts: readonly number[], depth: number, m?: THREE.Matrix4): this {
    const n = pts.length / 2;
    let cx = 0, cy = 0, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      cx += pts[i * 2] / n;
      cy += pts[i * 2 + 1] / n;
      minY = Math.min(minY, pts[i * 2 + 1]);
      maxY = Math.max(maxY, pts[i * 2 + 1]);
    }
    const span = Math.max(1e-6, maxY - minY);
    this.begin();
    for (let k = 0; k < 2; k++) {
      const z = k === 0 ? depth / 2 : -depth / 2;
      for (let i = 0; i < n; i++) {
        const sh = this.shB + (this.shT - this.shB) * ((pts[i * 2 + 1] - minY) / span);
        this.v(pts[i * 2], pts[i * 2 + 1], z, sh);
      }
    }
    for (let i = 1; i < n - 1; i++) {
      this.fo(0, i, i + 1, cx, cy, -1e6);
      this.fo(n, n + i, n + i + 1, cx, cy, 1e6);
    }
    if (depth > 1e-6) {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        this.fo(i, j, n + j, cx, cy, 0);
        this.fo(i, n + j, n + i, cx, cy, 0);
      }
    }
    this.end(m);
    return this;
  }

  /**
   * Curved two-sided wall between a bottom and a top elliptical arc, from angle
   * a0 to a1 (0 = +X, π/2 = +Z, the back). Veils, collars, aprons.
   */
  wall(a0: number, a1: number, seg: number, yb: number, rbx: number, rbz: number, yt: number, rtx: number, rtz: number, m?: THREE.Matrix4): this {
    this.begin();
    for (let i = 0; i <= seg; i++) {
      const a = a0 + ((a1 - a0) * i) / seg;
      this.v(Math.cos(a) * rbx, yb, Math.sin(a) * rbz, this.shB);
      this.v(Math.cos(a) * rtx, yt, Math.sin(a) * rtz, this.shT);
    }
    for (let i = 0; i < seg; i++) {
      const b = i * 2;
      this.f(b, b + 1, b + 3);
      this.f(b, b + 3, b + 2);
      this.f(b, b + 3, b + 1);
      this.f(b, b + 2, b + 3);
    }
    this.end(m);
    return this;
  }

  /** Flat four-corner panel given as 12 numbers, visible from both sides. */
  panel(p: readonly number[], m?: THREE.Matrix4): this {
    this.begin();
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < 4; i++) {
      minY = Math.min(minY, p[i * 3 + 1]);
      maxY = Math.max(maxY, p[i * 3 + 1]);
    }
    const span = Math.max(1e-6, maxY - minY);
    for (let i = 0; i < 4; i++) {
      this.v(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], this.shB + (this.shT - this.shB) * ((p[i * 3 + 1] - minY) / span));
    }
    this.f(0, 1, 2);
    this.f(0, 2, 3);
    this.f(0, 2, 1);
    this.f(0, 3, 2);
    this.end(m);
    return this;
  }

  /** Flat triangle visible from both sides (9 numbers). */
  tri2(p: readonly number[], m?: THREE.Matrix4): this {
    this.begin();
    for (let i = 0; i < 3; i++) this.v(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], 1);
    this.f(0, 1, 2);
    this.f(0, 2, 1);
    this.end(m);
    return this;
  }

  /** Appends another Geo, transformed. */
  add(other: Geo, m: THREE.Matrix4 = IDENTITY): this {
    _m.multiplyMatrices(this.base, m);
    const e = _m.elements;
    let flip = _m.determinant() < 0;
    if (this.flipX) flip = !flip;
    const p = other.pos, c = other.col;
    for (let i = 0; i < p.length; i += 9) {
      for (let k = 0; k < 3; k++) {
        const kk = flip ? (k === 1 ? 2 : k === 2 ? 1 : 0) : k;
        const x = p[i + kk * 3], y = p[i + kk * 3 + 1], z = p[i + kk * 3 + 2];
        let wx = e[0] * x + e[4] * y + e[8] * z + e[12];
        const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
        const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
        if (this.flipX) wx = -wx;
        this.pos.push(wx, wy, wz);
        this.col.push(c[i + kk * 3], c[i + kk * 3 + 1], c[i + kk * 3 + 2]);
      }
    }
    return this;
  }

  /** Raw triangle soup (positions and linear colours), for CPU-animated attachments. */
  raw(): { pos: Float32Array; col: Float32Array } {
    return { pos: new Float32Array(this.pos), col: new Float32Array(this.col) };
  }

  /**
   * Bakes the triangles into a non-indexed BufferGeometry with face normals.
   * `restY` / `height` add a whole-figure value gradient (darker toward the feet);
   * `jitter` varies each facet's value slightly, like brush strokes.
   */
  build(restY = 0, height = 0, jitter = 0.035): THREE.BufferGeometry {
    const n = this.pos.length / 3;
    const pos = new Float32Array(this.pos);
    const col = new Float32Array(this.col);
    const nor = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 3) {
      const a = i * 3;
      const ux = pos[a + 3] - pos[a], uy = pos[a + 4] - pos[a + 1], uz = pos[a + 5] - pos[a + 2];
      const vx = pos[a + 6] - pos[a], vy = pos[a + 7] - pos[a + 1], vz = pos[a + 8] - pos[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      // Deterministic per-facet value variation.
      let h = (i / 3 + 1) * 2654435761;
      h = (h ^ (h >>> 15)) >>> 0;
      const jit = 1 + ((h % 1000) / 1000 - 0.5) * 2 * jitter;
      for (let k = 0; k < 3; k++) {
        nor[a + k * 3] = nx;
        nor[a + k * 3 + 1] = ny;
        nor[a + k * 3 + 2] = nz;
        let g = jit;
        if (height > 0) {
          const t = Math.min(1, Math.max(0, (pos[a + k * 3 + 1] + restY) / height));
          g *= 0.84 + 0.2 * t;
        }
        col[a + k * 3] *= g;
        col[a + k * 3 + 1] *= g;
        col[a + k * 3 + 2] *= g;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }
}

/**
 * Adds an `aOutline` attribute holding smooth (position-welded) normals, used by
 * the inverted-hull outline so flat-shaded facets do not split apart.
 */
export function addOutlineNormals(geo: THREE.BufferGeometry): void {
  if (geo.getAttribute('aOutline')) return;
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  const n = pos.count;
  const out = new Float32Array(n * 3);
  const acc = new Map<string, [number, number, number]>();
  const key = (i: number): string => `${Math.round(pos.getX(i) * 500)},${Math.round(pos.getY(i) * 500)},${Math.round(pos.getZ(i) * 500)}`;
  for (let i = 0; i < n; i++) {
    const k = key(i);
    let a = acc.get(k);
    if (!a) {
      a = [0, 0, 0];
      acc.set(k, a);
    }
    a[0] += nor.getX(i);
    a[1] += nor.getY(i);
    a[2] += nor.getZ(i);
  }
  for (let i = 0; i < n; i++) {
    const a = acc.get(key(i))!;
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    out[i * 3] = a[0] / l;
    out[i * 3 + 1] = a[1] / l;
    out[i * 3 + 2] = a[2] / l;
  }
  geo.setAttribute('aOutline', new THREE.BufferAttribute(out, 3));
}
