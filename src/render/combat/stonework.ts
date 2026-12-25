// Faceted geometry for raised constructs: walls, pillars, slabs, sheets, domes
// and rings of hewn stone or ice, with the cracks that spread as they are hit.
//
// Every shape is built from lattices of jittered points, so the facets are the
// brush strokes: each face gets its own tone (vertex colours) and cracks run
// along the facet edges. Geometry is cached by shape and size; the views only
// add a mesh and move it.

import * as THREE from 'three';
import { seeded } from '../skins/util';

export type StoneShape = 'wall' | 'pillar' | 'slab' | 'sheet' | 'dome' | 'ring';

export interface StoneGeometry {
  /** Non-indexed flat facets with position / normal / color / uv / aMask. Local frame: origin at the base centre, +Y up. */
  readonly body: THREE.BufferGeometry;
  /** Thin strips lying on the surface. Attribute `aOrder` (0–1) is the order in which they open, spread over the whole shape. */
  readonly cracks: THREE.BufferGeometry;
  /** Vertex count of `cracks`. */
  readonly crackCount: number;
  readonly height: number;
  /** Horizontal reach from the centre, for dust and rubble. */
  readonly reach: number;
  /** @internal */ refs: number;
  /** @internal */ idleSince: number;
  /** @internal */ readonly key: string;
}

interface Lattice {
  nu: number;
  nv: number;
  wrap: boolean;
  /** xyz per point, index (j * nu + i) * 3. */
  p: Float32Array;
  /** Centre used to decide which way is out. */
  cx: number; cy: number; cz: number;
}

const TAU = Math.PI * 2;
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _n = new THREE.Vector3();
const _s = new THREE.Vector3();

class Builder {
  readonly pos: number[] = [];
  readonly nrm: number[] = [];
  readonly col: number[] = [];
  readonly uv: number[] = [];
  /** Crack paths: each is a flat list of xyz + normal xyz + half-width per point (7 numbers). */
  readonly paths: number[][] = [];

  constructor(readonly rnd: () => number, readonly height: number) {}

  /** One flat facet, wound so its normal points away from (cx, cy, cz). */
  tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, qx: number, qy: number, qz: number, cx: number, cy: number, cz: number): void {
    _a.set(bx - ax, by - ay, bz - az);
    _b.set(qx - ax, qy - ay, qz - az);
    _n.crossVectors(_a, _b);
    const l = _n.length();
    if (l < 1e-9) return;
    _n.multiplyScalar(1 / l);
    const mx = (ax + bx + qx) / 3 - cx, my = (ay + by + qy) / 3 - cy, mz = (az + bz + qz) / 3 - cz;
    const flip = _n.x * mx + _n.y * my + _n.z * mz < 0;
    if (flip) _n.negate();
    const h = this.height > 0 ? this.height : 1;
    const lift = Math.min(1, Math.max(0, ((ay + by + qy) / 3) / h));
    // value drift per facet, darker toward the foot, a little lighter on up-facing facets
    const shade = (0.8 + 0.34 * this.rnd()) * (0.74 + 0.26 * Math.sqrt(lift)) * (0.94 + 0.12 * Math.max(0, _n.y));
    const P = this.pos, N = this.nrm, C = this.col, U = this.uv;
    if (flip) P.push(ax, ay, az, qx, qy, qz, bx, by, bz); else P.push(ax, ay, az, bx, by, bz, qx, qy, qz);
    for (let k = 0; k < 3; k++) { N.push(_n.x, _n.y, _n.z); C.push(shade, shade, shade); }
    if (flip) U.push(ax + az, ay, qx + qz, qy, bx + bz, by); else U.push(ax + az, ay, bx + bz, by, qx + qz, qy);
  }

  /** All the cells of a lattice as two facets each, the diagonal alternating so the facets do not line up. */
  lattice(L: Lattice): void {
    const { nu, nv, p } = L;
    const cols = L.wrap ? nu : nu - 1;
    for (let j = 0; j < nv - 1; j++) {
      for (let i = 0; i < cols; i++) {
        const i1 = (i + 1) % nu;
        const a = (j * nu + i) * 3, b = (j * nu + i1) * 3, c = ((j + 1) * nu + i) * 3, d = ((j + 1) * nu + i1) * 3;
        if ((i + j) & 1) {
          this.tri(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[d], p[d + 1], p[d + 2], L.cx, L.cy, L.cz);
          this.tri(p[a], p[a + 1], p[a + 2], p[d], p[d + 1], p[d + 2], p[c], p[c + 1], p[c + 2], L.cx, L.cy, L.cz);
        } else {
          this.tri(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2], L.cx, L.cy, L.cz);
          this.tri(p[b], p[b + 1], p[b + 2], p[d], p[d + 1], p[d + 2], p[c], p[c + 1], p[c + 2], L.cx, L.cy, L.cz);
        }
      }
    }
  }

  /** Fan from a centre point to row `j` of a lattice (a cap). */
  fan(L: Lattice, j: number, x: number, y: number, z: number): void {
    const { nu, p } = L;
    const cols = L.wrap ? nu : nu - 1;
    for (let i = 0; i < cols; i++) {
      const a = (j * nu + i) * 3, b = (j * nu + ((i + 1) % nu)) * 3;
      this.tri(x, y, z, p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], L.cx, L.cy, L.cz);
    }
  }

  /** Outward normal at a lattice point from its neighbours. */
  private normalAt(L: Lattice, i: number, j: number, out: THREE.Vector3): THREE.Vector3 {
    const { nu, nv, p } = L;
    const i0 = L.wrap ? (i - 1 + nu) % nu : Math.max(0, i - 1), i1 = L.wrap ? (i + 1) % nu : Math.min(nu - 1, i + 1);
    const j0 = Math.max(0, j - 1), j1 = Math.min(nv - 1, j + 1);
    const a = (j * nu + i0) * 3, b = (j * nu + i1) * 3, c = (j0 * nu + i) * 3, d = (j1 * nu + i) * 3;
    _a.set(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]);
    _b.set(p[d] - p[c], p[d + 1] - p[c + 1], p[d + 2] - p[c + 2]);
    out.crossVectors(_a, _b);
    if (out.lengthSq() < 1e-10) out.set(0, 1, 0);
    out.normalize();
    const k = (j * nu + i) * 3;
    if (out.x * (p[k] - L.cx) + out.y * (p[k + 1] - L.cy) + out.z * (p[k + 2] - L.cz) < 0) out.negate();
    return out;
  }

  /** Random walks along the lattice edges: where the stone will split. `along` 1 prefers the v direction, 0 the u direction. */
  cracks(L: Lattice, count: number, steps: number, width: number, along: 0 | 1, jMin = 0): void {
    const { nu, nv, p } = L;
    const rnd = this.rnd;
    for (let n = 0; n < count; n++) {
      let i = Math.floor(rnd() * nu), j = jMin + Math.floor(rnd() * (nv - jMin));
      let di = along ? 0 : rnd() < 0.5 ? -1 : 1, dj = along ? (j > (nv + jMin) / 2 ? -1 : 1) : 0;
      const path: number[] = [];
      const len = Math.max(2, Math.round(steps * (0.6 + 0.8 * rnd())));
      for (let s = 0; s <= len; s++) {
        const k = (j * nu + i) * 3;
        this.normalAt(L, i, j, _n);
        const taper = Math.pow(1 - s / (len + 0.4), 0.8);
        path.push(p[k], p[k + 1], p[k + 2], _n.x, _n.y, _n.z, width * (0.25 + 0.75 * taper));
        // mostly keep going, sometimes step sideways: a jagged line that follows the facets
        let si = di, sj = dj;
        if (rnd() < 0.42) { if (along) { si = rnd() < 0.5 ? -1 : 1; sj = 0; } else { si = 0; sj = rnd() < 0.5 ? -1 : 1; } }
        let ni = i + si, nj = j + sj;
        if (L.wrap) ni = (ni + nu) % nu;
        if (ni < 0 || ni >= nu || nj < jMin || nj >= nv) { ni = i + di; nj = j + dj; if (L.wrap) ni = (ni + nu) % nu; }
        if (ni < 0 || ni >= nu || nj < jMin || nj >= nv) break;
        i = ni; j = nj;
      }
      if (path.length >= 14) this.paths.push(path);
    }
  }

  build(key: string, reach: number): StoneGeometry {
    const body = new THREE.BufferGeometry();
    const n = this.pos.length / 3;
    body.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    body.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    body.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    body.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    body.setAttribute('aMask', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
    body.computeBoundingSphere();
    body.computeBoundingBox();

    // Interleave the paths so the first cracks to show are spread over the whole shape.
    const cp: number[] = [], cn: number[] = [];
    const paths = this.paths;
    let longest = 0;
    for (const path of paths) longest = Math.max(longest, path.length / 7 - 1);
    for (let s = 0; s < longest; s++) {
      for (const path of paths) {
        if (s >= path.length / 7 - 1) continue;
        const o = s * 7, q = o + 7;
        _a.set(path[o], path[o + 1], path[o + 2]);
        _b.set(path[q], path[q + 1], path[q + 2]);
        _n.set(path[o + 3] + path[q + 3], path[o + 4] + path[q + 4], path[o + 5] + path[q + 5]).normalize();
        _s.subVectors(_b, _a);
        _c.crossVectors(_n, _s).normalize();
        const wa = path[o + 6], wb = path[q + 6];
        const lift = 0.022;
        const ax = _a.x + _n.x * lift, ay = _a.y + _n.y * lift, az = _a.z + _n.z * lift;
        const bx = _b.x + _n.x * lift, by = _b.y + _n.y * lift, bz = _b.z + _n.z * lift;
        cp.push(
          ax - _c.x * wa, ay - _c.y * wa, az - _c.z * wa, ax + _c.x * wa, ay + _c.y * wa, az + _c.z * wa, bx + _c.x * wb, by + _c.y * wb, bz + _c.z * wb,
          ax - _c.x * wa, ay - _c.y * wa, az - _c.z * wa, bx + _c.x * wb, by + _c.y * wb, bz + _c.z * wb, bx - _c.x * wb, by - _c.y * wb, bz - _c.z * wb,
        );
        for (let k = 0; k < 6; k++) cn.push(_n.x, _n.y, _n.z);
      }
    }
    const cracks = new THREE.BufferGeometry();
    cracks.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3));
    cracks.setAttribute('normal', new THREE.Float32BufferAttribute(cn, 3));
    // reveal order 0–1 per vertex: the crack material shows everything below its reveal uniform
    const total = cp.length / 3;
    const order = new Float32Array(total);
    for (let v = 0; v < total; v++) order[v] = (Math.floor(v / 6) + 0.5) / Math.max(1, total / 6);
    cracks.setAttribute('aOrder', new THREE.BufferAttribute(order, 1));
    cracks.computeBoundingSphere();
    return { body, cracks, crackCount: cp.length / 3, height: this.height, reach, refs: 0, idleSince: 0, key };
  }
}

/** A closed loop of side points rising in rows: the walls of a prism. `ring(i, j, out)` gives point i of row j. */
function prism(B: Builder, nu: number, nv: number, cy: number, at: (i: number, j: number, out: THREE.Vector3) => void, cx = 0, cz = 0): Lattice {
  const p = new Float32Array(nu * nv * 3);
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    at(i, j, _a);
    const k = (j * nu + i) * 3;
    p[k] = _a.x; p[k + 1] = _a.y; p[k + 2] = _a.z;
  }
  const L: Lattice = { nu, nv, wrap: true, p, cx, cy, cz };
  B.lattice(L);
  return L;
}

function pillarInto(B: Builder, cx: number, cz: number, radius: number, h: number, sides: number, cracks: number): void {
  const rnd = B.rnd;
  const rows = Math.max(2, Math.round(h / 0.95)) + 2;
  const twist = rnd() * TAU;
  const lean = (rnd() - 0.5) * 0.05;
  const L = prism(B, sides, rows, h * 0.5, (i, j, out) => {
    const t = j === 0 ? 0 : (j - 1) / (rows - 2);
    const y = j === 0 ? -0.25 : t * h * (j === rows - 1 ? 0.96 + 0.07 * rnd() : 1) + (j > 1 && j < rows - 1 ? (rnd() - 0.5) * 0.22 : 0);
    const a = twist + ((i + (j & 1) * 0.5) / sides) * TAU + (rnd() - 0.5) * 0.12;
    const r = radius * (1.06 - 0.12 * t) * (0.94 + 0.12 * rnd()) * (j === 0 ? 1.08 : 1);
    out.set(cx + Math.cos(a) * r + lean * y, y, cz + Math.sin(a) * r);
  }, cx, cz);
  B.fan(L, rows - 1, cx + lean * h, h + 0.04 + 0.08 * rnd(), cz);
  B.cracks(L, cracks, rows * 0.8, Math.min(0.05, radius * 0.09), 1, 1);
}

function wallInto(B: Builder, w: number, h: number, d: number): void {
  const rnd = B.rnd;
  const nx = Math.max(2, Math.round(w / 0.8));
  const nz = d > 1.4 ? 2 : 1;
  const nu = 2 * (nx + nz);
  const rows = Math.max(2, Math.round(h / 0.85)) + 2;
  // per-column top heights so the crest is broken like stacked slabs
  const crest: number[] = [];
  for (let i = 0; i <= nx; i++) crest.push(0.93 + 0.1 * rnd());
  const L = prism(B, nu, rows, h * 0.5, (i, j, out) => {
    // walk the perimeter: front (+z) left to right, right end, back right to left, left end
    let x: number, z: number, col: number;
    if (i < nx) { x = -w / 2 + (i / nx) * w; z = d / 2; col = i; }
    else if (i < nx + nz) { x = w / 2; z = d / 2 - ((i - nx) / nz) * d; col = nx; }
    else if (i < 2 * nx + nz) { x = w / 2 - ((i - nx - nz) / nx) * w; z = -d / 2; col = nx - (i - nx - nz); }
    else { x = -w / 2; z = -d / 2 + ((i - 2 * nx - nz) / nz) * d; col = 0; }
    const t = j === 0 ? 0 : (j - 1) / (rows - 2);
    const top = j === rows - 1;
    const y = j === 0 ? -0.25 : t * h * (top ? crest[col] : 1) + (j > 1 && !top ? (rnd() - 0.5) * 0.2 : 0);
    const inset = 1 - 0.05 * t;
    const jx = (rnd() - 0.5) * Math.min(0.22, w / nx * 0.3), jz = (rnd() - 0.5) * 0.09;
    out.set((x + (j > 0 ? jx : 0)) * (j === 0 ? 1.03 : inset), y, (z + jz) * (j === 0 ? 1.08 : inset));
  });
  // crest: a ridge line between the front and back top rows
  const p = L.p, top = (rows - 1) * nu;
  for (let i = 0; i < nx; i++) {
    const f0 = (top + i) * 3, f1 = (top + i + 1) * 3;
    const b0 = (top + ((2 * nx + nz - i) % nu)) * 3, b1 = (top + (2 * nx + nz - i - 1)) * 3;
    const m0x = (p[f0] + p[b0]) / 2, m0y = Math.max(p[f0 + 1], p[b0 + 1]) + 0.05, m0z = (p[f0 + 2] + p[b0 + 2]) / 2;
    const m1x = (p[f1] + p[b1]) / 2, m1y = Math.max(p[f1 + 1], p[b1 + 1]) + 0.05, m1z = (p[f1 + 2] + p[b1 + 2]) / 2;
    B.tri(p[f0], p[f0 + 1], p[f0 + 2], p[f1], p[f1 + 1], p[f1 + 2], m1x, m1y, m1z, 0, h * 0.5, 0);
    B.tri(p[f0], p[f0 + 1], p[f0 + 2], m1x, m1y, m1z, m0x, m0y, m0z, 0, h * 0.5, 0);
    B.tri(p[b0], p[b0 + 1], p[b0 + 2], m0x, m0y, m0z, m1x, m1y, m1z, 0, h * 0.5, 0);
    B.tri(p[b0], p[b0 + 1], p[b0 + 2], m1x, m1y, m1z, p[b1], p[b1 + 1], p[b1 + 2], 0, h * 0.5, 0);
  }
  // close the two ends of the crest
  for (const e of [nx, 2 * nx + nz]) {
    const ca = (top + e) * 3, cb = (top + ((e + nz) % nu)) * 3;
    const mx = (p[ca] + p[cb]) / 2, my = Math.max(p[ca + 1], p[cb + 1]) + 0.05, mz = (p[ca + 2] + p[cb + 2]) / 2;
    for (let k = 0; k < nz; k++) {
      const a = (top + ((e + k) % nu)) * 3, b = (top + ((e + k + 1) % nu)) * 3;
      B.tri(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], mx, my, mz, 0, h * 0.5, 0);
    }
  }
  B.cracks(L, Math.max(4, Math.round(w * 1.6)), rows * 0.9, 0.05, 1, 1);
}

/** A flat plate: a jittered top lattice with a skirt down to the ground. `round` 0 is a rectangle, 1 an ellipse. */
function plateInto(B: Builder, w: number, t: number, d: number, round: number): void {
  const rnd = B.rnd;
  const nx = Math.max(3, Math.round(w / 0.9) + 1), nz = Math.max(3, Math.round(d / 0.9) + 1);
  const p = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    let u = (i / (nx - 1)) * 2 - 1, v = (j / (nz - 1)) * 2 - 1;
    const edge = i === 0 || j === 0 || i === nx - 1 || j === nz - 1;
    if (!edge) { u += (rnd() - 0.5) * (1.1 / nx); v += (rnd() - 0.5) * (1.1 / nz); }
    // square → disc mapping, blended by `round`
    const du = u * Math.sqrt(1 - (v * v) / 2), dv = v * Math.sqrt(1 - (u * u) / 2);
    const rim = edge ? 0.94 + 0.08 * rnd() : 1;
    const k = (j * nx + i) * 3;
    p[k] = (u + (du - u) * round) * (w / 2) * rim;
    p[k + 1] = t * (edge ? 0.78 + 0.1 * rnd() : 0.97 + 0.06 * rnd());
    p[k + 2] = (v + (dv - v) * round) * (d / 2) * rim;
  }
  const L: Lattice = { nu: nx, nv: nz, wrap: false, p, cx: 0, cy: -4, cz: 0 };
  B.lattice(L);
  // skirt
  const edgeAt = (e: number, out: THREE.Vector3): void => {
    const per = 2 * (nx - 1) + 2 * (nz - 1);
    e = ((e % per) + per) % per;
    let i: number, j: number;
    if (e < nx - 1) { i = e; j = 0; } else if (e < nx - 1 + nz - 1) { i = nx - 1; j = e - (nx - 1); }
    else if (e < 2 * (nx - 1) + nz - 1) { i = nx - 1 - (e - (nx - 1) - (nz - 1)); j = nz - 1; } else { i = 0; j = nz - 1 - (e - 2 * (nx - 1) - (nz - 1)); }
    const k = (j * nx + i) * 3;
    out.set(p[k], p[k + 1], p[k + 2]);
  };
  const per = 2 * (nx - 1) + 2 * (nz - 1);
  for (let e = 0; e < per; e++) {
    edgeAt(e, _c); const ax = _c.x, ay = _c.y, az = _c.z;
    edgeAt(e + 1, _c); const bx = _c.x, by = _c.y, bz = _c.z;
    const lo = Math.min(-0.2, -t * 0.25);
    B.tri(ax, ay, az, bx, by, bz, bx * 1.03, lo, bz * 1.03, 0, t * 0.5, 0);
    B.tri(ax, ay, az, bx * 1.03, lo, bz * 1.03, ax * 1.03, lo, az * 1.03, 0, t * 0.5, 0);
  }
  B.cracks(L, Math.max(5, Math.round((w + d) * 0.9)), Math.max(nx, nz) * 0.7, 0.055, rnd() < 0.5 ? 0 : 1);
}

function domeInto(B: Builder, dia: number, h: number): void {
  const rnd = B.rnd;
  const R = dia / 2;
  const out = (R + 0.3) / Math.cos(Math.PI / 8);
  const nu = 16;
  const wallRows = Math.max(2, Math.round((h * 0.8) / 0.95));
  const rows = wallRows + 3;
  const L = prism(B, nu, rows, h * 0.45, (i, j, o) => {
    const corner = (i & 1) === 0;
    const a = (i / nu) * TAU + Math.PI / 8 + (rnd() - 0.5) * 0.05;
    // even points are the octagon's corners, odd points sit mid-side
    const flat = corner ? out : out * Math.cos(Math.PI / 8) * (1 + 0.03 * rnd());
    let y: number, r: number;
    if (j === 0) { y = -0.25; r = flat * 1.04; }
    else if (j <= wallRows) { const t = (j - 1) / (wallRows - 1); y = t * h * 0.8 + (j > 1 ? (rnd() - 0.5) * 0.18 : 0); r = flat * (1 - 0.03 * t) * (0.98 + 0.04 * rnd()); }
    else if (j === wallRows + 1) { y = h * (0.93 + 0.03 * rnd()); r = flat * 0.9; }
    else { y = h + 0.02 + 0.05 * rnd(); r = Math.min(flat * 0.74, R * 0.86 * (corner ? 1.08 : 1)); }
    o.set(Math.cos(a) * r, y, Math.sin(a) * r);
  });
  B.fan(L, rows - 1, 0, h + 0.16, 0);
  B.cracks(L, 12, rows * 0.9, 0.055, 1, 1);
}

function makeStone(shape: StoneShape, sx: number, sy: number, sz: number, count: number, variant: number, key: string): StoneGeometry {
  const rnd = seeded(7919 * (variant + 1) + Math.round(sx * 131 + sy * 17 + sz * 71));
  const height = sy;
  const B = new Builder(rnd, height);
  let reach = Math.max(sx, sz) / 2;
  switch (shape) {
    case 'wall': wallInto(B, sx, sy, sz); break;
    case 'pillar': pillarInto(B, 0, 0, sx / 2, sy, sx > 2.6 ? 9 : 7, Math.max(4, Math.round(sx * 2.4))); break;
    case 'slab': plateInto(B, sx, sy, sz, 0.12); break;
    case 'sheet': plateInto(B, sx, sy, sz, 0.7); break;
    case 'dome': domeInto(B, sx, sy); reach = sx / 2 + 0.6; break;
    default: {
      const R = sx / 2;
      const n = Math.max(3, Math.min(31, Math.floor(count)));
      const pr = Math.max(0.3, Math.min(0.7, ((Math.PI * R) / n) * 0.6));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * TAU;
        pillarInto(B, Math.cos(a) * R, Math.sin(a) * R, pr, sy * (0.94 + 0.1 * rnd()), 6, 2);
      }
      reach = R + pr;
    }
  }
  return B.build(key, reach);
}

const cache = new Map<string, StoneGeometry>();
const CACHE_MAX = 48;
const LINGER_MS = 6000;

/**
 * Geometry for a construct shape of the given size (metres, already scaled). `count` is the number of pillars of a ring.
 * Call `releaseStone` when the mesh using it is gone; unused entries are disposed lazily.
 */
export function acquireStone(shape: StoneShape, sx: number, sy: number, sz: number, count: number, variant: number): StoneGeometry {
  const key = `${shape}|${sx.toFixed(2)}|${sy.toFixed(2)}|${sz.toFixed(2)}|${shape === 'ring' ? count : 0}|${variant % 3}`;
  let g = cache.get(key);
  if (!g) {
    if (cache.size >= CACHE_MAX) evict();
    g = makeStone(shape, sx, sy, sz, count, variant % 3, key);
    cache.set(key, g);
  }
  g.refs++;
  return g;
}

export function releaseStone(g: StoneGeometry): void {
  g.refs = Math.max(0, g.refs - 1);
  g.idleSince = performance.now();
}

function evict(): void {
  const now = performance.now();
  for (const [key, g] of cache) {
    if (g.refs > 0 || now - g.idleSince < LINGER_MS) continue;
    g.body.dispose();
    g.cracks.dispose();
    cache.delete(key);
  }
}

/** Dispose every cached geometry that nothing uses (call when the presentation layer shuts down). */
export function disposeStonework(): void {
  for (const [key, g] of cache) {
    if (g.refs > 0) continue;
    g.body.dispose();
    g.cracks.dispose();
    cache.delete(key);
  }
}
