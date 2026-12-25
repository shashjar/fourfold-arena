// Low-poly models for every prop kind, generated in code.
//
// Each model is a non-indexed triangle soup with baked normals (flat faces for
// rock and wood, softened "puffed" faces for foliage), painted per vertex with
// gradients, and a `aMask` channel that says how much of the ground's colour a
// vertex takes (feet of trunks and rocks melt into the ground they stand on; caps
// of tall rocks pick up moss or snow from it).
//
// Models are built at the size documented in PROP_BASE (height h, radius r at
// scale 1) with their origin on the ground.

import * as THREE from 'three';
import { hash3i, makeRng, noise3, type Rng } from '../../core/math';
import type { PropKind } from '../api';
import { PROP_BASE } from '../gen/props';
import { LOOK } from './looks';

export interface PropModel {
  geometry: THREE.BufferGeometry;
  /** Emissive parts (lantern flames, vent throats), drawn with a glow material. */
  glow: THREE.BufferGeometry | null;
  /** Simplified stand-in for the far distance (trees only). */
  far: THREE.BufferGeometry | null;
}

type Paint = (p: THREE.Vector3, n: THREE.Vector3, c: THREE.Vector3, out: THREE.Color) => void;
type Warp = (p: THREE.Vector3) => void;
interface AddOptions {
  warp?: Warp;
  /** 0 = flat faces; towards 1 the normals lean out from `center` (soft foliage). */
  puff?: number;
  center?: THREE.Vector3;
  /** Ground-colour take-up per vertex, 0–1. */
  mask?: (p: THREE.Vector3, n: THREE.Vector3) => number;
  /** Also emit the back faces (thin blades, cloth). */
  doubleSided?: boolean;
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _n = new THREE.Vector3(), _cen = new THREE.Vector3(), _vn = new THREE.Vector3();
const _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3();
const _col = new THREE.Color();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _t = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Stable 0–1 hash of a point (quantised to millimetres), so welded vertices agree. */
const hashP = (p: THREE.Vector3, seed: number): number =>
  hash3i(Math.round(p.x * 997), Math.round(p.y * 997), Math.round(p.z * 997), seed) / 4294967296;

class Builder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly mask: number[] = [];

  get triangles(): number { return this.pos.length / 9; }

  /** Append one triangle. */
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, paint: Paint, o: AddOptions = {}): void {
    _e1.subVectors(b, a);
    _e2.subVectors(c, a);
    _n.crossVectors(_e1, _e2);
    if (_n.lengthSq() < 1e-14) return;
    _n.normalize();
    _cen.copy(a).add(b).add(c).multiplyScalar(1 / 3);
    const puff = o.puff ?? 0;
    for (let pass = 0; pass < (o.doubleSided ? 2 : 1); pass++) {
      const flip = pass === 1;
      const v0 = a, v1 = flip ? c : b, v2 = flip ? b : c;
      if (flip) _n.negate();
      for (const v of [v0, v1, v2]) {
        this.pos.push(v.x, v.y, v.z);
        if (puff > 0 && o.center) {
          // Soft normal: out from the centre, with a share of the face normal turned to agree with it.
          _vn.subVectors(v, o.center).normalize();
          const side = _vn.dot(_n) < 0 ? -1 : 1;
          _vn.multiplyScalar(puff).addScaledVector(_n, side * (1 - puff)).normalize();
        } else _vn.copy(_n);
        this.nor.push(_vn.x, _vn.y, _vn.z);
        paint(v, _n, _cen, _col);
        this.col.push(_col.r, _col.g, _col.b);
        this.mask.push(o.mask ? Math.min(1, Math.max(0, o.mask(v, _n))) : 0);
      }
    }
  }

  /** Append a three.js geometry, transformed by `m` and then warped. */
  add(g: THREE.BufferGeometry, m: THREE.Matrix4, paint: Paint, o: AddOptions = {}): void {
    const src = g.index ? g.toNonIndexed() : g;
    const p = src.getAttribute('position');
    for (let i = 0; i < p.count; i += 3) {
      _a.fromBufferAttribute(p, i).applyMatrix4(m);
      _b.fromBufferAttribute(p, i + 1).applyMatrix4(m);
      _c.fromBufferAttribute(p, i + 2).applyMatrix4(m);
      if (o.warp) { o.warp(_a); o.warp(_b); o.warp(_c); }
      this.tri(_a, _b, _c, paint, o);
    }
    if (src !== g) src.dispose();
    g.dispose();
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aMask', new THREE.Float32BufferAttribute(this.mask, 1));
    g.computeBoundingSphere();
    return g;
  }
}

// ---------------------------------------------------------------------------
// Paint and shape helpers
// ---------------------------------------------------------------------------

const C = (hex: number): THREE.Color => new THREE.Color(hex);

/** Vertical gradient with per-face value jitter, darker undersides and lighter tops. */
const gradient = (
  bottom: THREE.Color, top: THREE.Color, y0: number, y1: number,
  o: { jitter?: number; under?: number; lift?: number; seed?: number; highlight?: THREE.Color } = {},
): Paint => {
  const jitter = o.jitter ?? 0.07, under = o.under ?? 0.3, lift = o.lift ?? 0.1, seed = o.seed ?? 1;
  return (p, n, c, out) => {
    out.copy(bottom).lerp(top, smooth(y0, y1, p.y));
    const j = hashP(c, seed);
    if (o.highlight && n.y > 0.25 && j > 0.62) out.lerp(o.highlight, 0.55 * (n.y - 0.25));
    out.multiplyScalar((1 + (j - 0.5) * 2 * jitter) * (1 - under * Math.max(0, -n.y)) * (1 + lift * Math.max(0, n.y)));
  };
};
const flat = (color: THREE.Color): Paint => (_p, _nn, _cc, out) => { out.copy(color); };

const footMask = (height: number, strength = 1) => (p: THREE.Vector3): number => strength * (1 - smooth(0, height, p.y));

const place = (x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0): THREE.Matrix4 => {
  _q.setFromAxisAngle(UP, yaw);
  return _m.compose(_t.set(x, y, z), _q, _s.set(sx, sy, sz)).clone();
};

/** Tapered limb from a to b (open ends), `sides` around. */
const limb = (
  b: Builder, from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, sides: number, paint: Paint, o: AddOptions = {},
): void => {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = dir.length();
  if (len < 1e-5) return;
  dir.multiplyScalar(1 / len);
  const g = new THREE.CylinderGeometry(r1, r0, len, sides, 1, true);
  g.translate(0, len / 2, 0);
  const m = new THREE.Matrix4().compose(from, new THREE.Quaternion().setFromUnitVectors(UP, dir), new THREE.Vector3(1, 1, 1));
  b.add(g, m, paint, o);
};

interface Ring { y: number; r: number; x?: number; z?: number }
/**
 * Stack of rings joined by faceted walls, capped at the top. Each ring's vertices are
 * jittered radially by up to `jitter` (fraction), so no two columns look turned on a lathe.
 */
const stack = (
  b: Builder, rings: Ring[], sides: number, rng: Rng, jitter: number, paint: Paint, o: AddOptions = {}, twist = 0.25,
): void => {
  const pts: THREE.Vector3[][] = [];
  for (let k = 0; k < rings.length; k++) {
    const ring = rings[k];
    const row: THREE.Vector3[] = [];
    const phase = k * twist + rng.range(-0.15, 0.15);
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2 + phase;
      const r = ring.r * (1 + rng.range(-jitter, jitter));
      row.push(new THREE.Vector3((ring.x ?? 0) + Math.cos(a) * r, ring.y, (ring.z ?? 0) + Math.sin(a) * r));
    }
    pts.push(row);
  }
  for (let k = 0; k < rings.length - 1; k++) {
    for (let s = 0; s < sides; s++) {
      const s1 = (s + 1) % sides;
      const a = pts[k][s], bb = pts[k][s1], c = pts[k + 1][s], d = pts[k + 1][s1];
      if (((k + s) & 1) === 0) { b.tri(a, c, bb, paint, o); b.tri(bb, c, d, paint, o); }
      else { b.tri(a, c, d, paint, o); b.tri(a, d, bb, paint, o); }
    }
  }
  const top = pts[pts.length - 1];
  const last = rings[rings.length - 1];
  const apex = new THREE.Vector3(last.x ?? 0, last.y + last.r * 0.35, last.z ?? 0);
  for (let s = 0; s < sides; s++) b.tri(top[s], apex, top[(s + 1) % sides], paint, o);
};

/** A lumpy foliage mass. */
const blob = (
  b: Builder, x: number, y: number, z: number, rx: number, ry: number, rz: number, detail: number, seed: number, paint: Paint,
  puff = 0.6,
): void => {
  const center = new THREE.Vector3(x, y - ry * 0.25, z);
  const mid = new THREE.Vector3(x, y, z);
  b.add(new THREE.IcosahedronGeometry(1, detail), place(x, y, z, rx, ry, rz, seed * 1.7), paint, {
    puff, center,
    warp: (p) => {
      const k = 1 + 0.22 * noise3(p.x * 0.9 + seed * 3.1, p.y * 0.9, p.z * 0.9 - seed * 1.3, seed);
      p.sub(mid).multiplyScalar(k).add(mid);
    },
  });
};

/** Chisel a rock: slice the shape with a few random planes so it gets broad flat facets. */
const chisel = (rng: Rng, cuts: number, radius: number): Warp => {
  const planes: { n: THREE.Vector3; d: number }[] = [];
  for (let i = 0; i < cuts; i++) {
    const n = new THREE.Vector3(rng.range(-1, 1), rng.range(-0.2, 1), rng.range(-1, 1)).normalize();
    planes.push({ n, d: radius * rng.range(0.45, 0.8) });
  }
  return (p) => {
    for (const pl of planes) {
      const over = p.dot(pl.n) - pl.d;
      if (over > 0) p.addScaledVector(pl.n, -over);
    }
  };
};

// ---------------------------------------------------------------------------
// Palettes (sRGB)
// ---------------------------------------------------------------------------

const BARK = C(0x6d523c), BARK_DARK = C(0x4a3729), BARK_PALE = C(0xddd6c6), BARK_GREY = C(0x9a8f80);
const LEAF = { lo: C(0x356f3a), hi: C(0x8cc350), sun: C(0xc4dc62) };
const BROAD = { lo: C(0x2c6238), hi: C(0x79b446), sun: C(0xb5d458) };
const PALE = { lo: C(0x7fbaa6), hi: C(0xd2ecdc), sun: C(0xf0f8e6) };
const PINE = { lo: C(0x1d4a42), hi: C(0x4a8758), sun: C(0x86b468) };
const BUSH = { lo: C(0x3a7438), hi: C(0x82bc4e), sun: C(0xb8d860) };
const STONE_LO = C(0xa8a39a), STONE_HI = C(0xf2efe8);

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

const trunkPaint = (lo: THREE.Color, hi: THREE.Color, h: number, seed: number): Paint => gradient(lo, hi, 0, h, { jitter: 0.1, under: 0, lift: 0, seed });
const leafPaint = (pal: { lo: THREE.Color; hi: THREE.Color; sun: THREE.Color }, y0: number, y1: number, seed: number): Paint =>
  gradient(pal.lo, pal.hi, y0, y1, { jitter: 0.09, under: 0.42, lift: 0.14, seed, highlight: pal.sun });

function treeModel(kind: 'tree' | 'treeBroadleaf', variant: number): PropModel {
  const { h, r } = PROP_BASE[kind];
  const rng = makeRng(1000 + variant * 77 + (kind === 'tree' ? 0 : 500));
  const b = new Builder();
  const pal = kind === 'tree' ? LEAF : BROAD;
  const broad = kind === 'treeBroadleaf';
  const trunkH = h * (broad ? 0.36 : 0.42);
  const lean = new THREE.Vector3(rng.range(-0.5, 0.5), 0, rng.range(-0.5, 0.5)).multiplyScalar(broad ? 0.6 : 0.8);
  const r0 = broad ? 0.44 : 0.25;
  const bark = trunkPaint(BARK_DARK, BARK, trunkH * 1.3, 3 + variant);
  const foot = footMask(0.5, 0.85);
  // Trunk: a flared foot, then the bole.
  const base = new THREE.Vector3(0, -0.15, 0);
  const knee = new THREE.Vector3(lean.x * 0.2, trunkH * 0.3, lean.z * 0.2);
  const fork = new THREE.Vector3(lean.x, trunkH, lean.z);
  limb(b, base, knee, r0 * 1.5, r0, 6, bark, { mask: foot });
  limb(b, knee, fork, r0, r0 * 0.72, 6, bark);
  // Canopy: a few overlapping masses, each reached by a bough.
  const count = broad ? 5 : 3 + (variant % 2);
  const y0 = trunkH * 0.85, y1 = h;
  const paint = leafPaint(pal, y0, y1, 11 + variant);
  const cy = (y0 + y1) / 2 + (broad ? 0.3 : 0.2);
  const mainR = r * (broad ? 0.62 : 0.78);
  blob(b, lean.x * 1.2, cy + (broad ? 0.6 : 0.3), lean.z * 1.2, mainR, (h - trunkH) * (broad ? 0.42 : 0.5), mainR, 1, variant + 1, paint);
  for (let i = 1; i < count; i++) {
    const a = (i / (count - 1)) * Math.PI * 2 + rng.range(-0.5, 0.5) + variant;
    const d = r * (broad ? 0.56 : 0.42) * rng.range(0.85, 1.1);
    const br = r * (broad ? 0.46 : 0.5) * rng.range(0.85, 1.1);
    const by = cy + rng.range(-0.25, 0.1) * (h - trunkH) - (broad ? 0.3 : 0);
    const bx = lean.x * 1.2 + Math.cos(a) * d, bz = lean.z * 1.2 + Math.sin(a) * d;
    blob(b, bx, by, bz, br, br * (broad ? 0.66 : 0.8), br, 1, variant * 7 + i, paint);
    limb(b, fork, new THREE.Vector3(bx * 0.8, by - br * 0.35, bz * 0.8), r0 * 0.5, r0 * 0.2, 4, bark);
  }
  // Far stand-in: a three-sided trunk and one squat mass.
  const f = new Builder();
  limb(f, base, fork, r0 * 1.1, r0 * 0.7, 3, bark);
  blob(f, lean.x * 1.2, cy + 0.2, lean.z * 1.2, r * 0.92, (h - trunkH) * 0.56, r * 0.92, 0, variant + 1, paint, 0.75);
  return { geometry: b.build(), glow: null, far: f.build() };
}

function paleTreeModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.treePale;
  const rng = makeRng(2000 + variant * 31);
  const b = new Builder();
  const bark: Paint = (p, _nn, c, out) => {
    // Pale bark ringed with dark bands.
    const band = Math.sin(p.y * 5.2 + hashP(c, 5) * 2.4) > 0.72 ? 0.5 : 1;
    out.copy(BARK_PALE).multiplyScalar(band * (0.82 + 0.18 * smooth(0, h * 0.6, p.y)));
  };
  const sway = new THREE.Vector3(rng.range(-0.5, 0.5), 0, rng.range(-0.5, 0.5));
  const p0 = new THREE.Vector3(0, -0.15, 0);
  const p1 = new THREE.Vector3(sway.x * 0.5, h * 0.3, sway.z * 0.5);
  const p2 = new THREE.Vector3(sway.x * 0.2, h * 0.58, sway.z * 0.2);
  const p3 = new THREE.Vector3(sway.x * 0.9, h * 0.8, sway.z * 0.9);
  limb(b, p0, p1, 0.2, 0.15, 5, bark, { mask: footMask(0.4, 0.8) });
  limb(b, p1, p2, 0.15, 0.11, 5, bark);
  limb(b, p2, p3, 0.11, 0.06, 5, bark);
  // Tiers of flattened, drooping foliage like stacked parasols.
  const tiers = 3 + (variant % 2);
  const paint = leafPaint(PALE, h * 0.4, h, 21 + variant);
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const y = h * (0.52 + 0.4 * t);
    const rr = r * (1 - 0.5 * t) * rng.range(0.9, 1.05);
    const ox = sway.x * (0.3 + 0.6 * t) + rng.range(-0.35, 0.35), oz = sway.z * (0.3 + 0.6 * t) + rng.range(-0.35, 0.35);
    const mid = new THREE.Vector3(ox, y, oz);
    b.add(new THREE.IcosahedronGeometry(1, 1), place(ox, y, oz, rr, h * 0.11, rr, i * 1.3 + variant), paint, {
      puff: 0.5, center: new THREE.Vector3(ox, y - 0.6, oz),
      warp: (p) => {
        const d = Math.hypot(p.x - mid.x, p.z - mid.z) / rr;
        p.y -= d * d * h * 0.085;
        const k = 1 + 0.2 * noise3(p.x * 1.1 + i, p.y * 1.1, p.z * 1.1 + variant * 3, 7);
        p.x = mid.x + (p.x - mid.x) * k;
        p.z = mid.z + (p.z - mid.z) * k;
      },
    });
    if (i < tiers - 1) limb(b, i === 0 ? p2 : p3, new THREE.Vector3(ox * 0.8, y - 0.1, oz * 0.8), 0.07, 0.03, 4, bark);
  }
  const f = new Builder();
  limb(f, p0, p3, 0.19, 0.08, 3, bark);
  blob(f, sway.x * 0.6, h * 0.72, sway.z * 0.6, r * 0.85, h * 0.25, r * 0.85, 0, variant + 3, paint, 0.75);
  return { geometry: b.build(), glow: null, far: f.build() };
}

function pineModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.pine;
  const rng = makeRng(3000 + variant * 13);
  const b = new Builder(), f = new Builder();
  const bark = trunkPaint(BARK_DARK, BARK, h * 0.5, 31);
  const lean = new THREE.Vector3(rng.range(-0.4, 0.4), 0, rng.range(-0.4, 0.4));
  const top = new THREE.Vector3(lean.x, h * 0.82, lean.z);
  limb(b, new THREE.Vector3(0, -0.15, 0), new THREE.Vector3(lean.x * 0.25, h * 0.3, lean.z * 0.25), 0.3, 0.2, 5, bark, { mask: footMask(0.5, 0.8) });
  limb(b, new THREE.Vector3(lean.x * 0.25, h * 0.3, lean.z * 0.25), top, 0.2, 0.06, 5, bark);
  const tiers = 4 + (variant % 2);
  const paint = leafPaint(PINE, h * 0.15, h, 33 + variant);
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const y = h * (0.2 + 0.56 * t);
    const rr = r * (1 - 0.72 * t) * rng.range(0.92, 1.08);
    const hh = h * (0.34 - 0.08 * t);
    const cx = lean.x * (0.25 + 0.75 * t), cz = lean.z * (0.25 + 0.75 * t);
    const seed = variant * 9 + i;
    const g = new THREE.ConeGeometry(1, 1, 7, 1, false);
    g.translate(0, 0.5, 0);
    b.add(g, place(cx, y, cz, rr, hh, rr, i * 0.9 + variant), paint, {
      puff: 0.45, center: new THREE.Vector3(cx, y + hh * 0.2, cz),
      warp: (p) => {
        // Ragged, drooping skirt: rim vertices wander in and out and hang down.
        const d = Math.hypot(p.x - cx, p.z - cz);
        if (d > rr * 0.5) {
          const k = 1 + (hashP(p, seed) - 0.5) * 0.5;
          p.x = cx + (p.x - cx) * k;
          p.z = cz + (p.z - cz) * k;
          p.y -= hh * (0.1 + 0.22 * hashP(p, seed + 5));
        }
      },
    });
  }
  limb(f, new THREE.Vector3(0, -0.15, 0), top, 0.26, 0.08, 3, bark);
  const g = new THREE.ConeGeometry(1, 1, 5, 1, true);
  g.translate(0, 0.5, 0);
  f.add(g, place(lean.x * 0.5, h * 0.16, lean.z * 0.5, r * 0.9, h * 0.84, r * 0.9, variant), paint, {
    puff: 0.5, center: new THREE.Vector3(lean.x * 0.5, h * 0.3, lean.z * 0.5),
  });
  return { geometry: b.build(), glow: null, far: f.build() };
}

function deadTreeModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.treeDead;
  const rng = makeRng(4000 + variant * 17);
  const b = new Builder();
  const paint = gradient(C(0x8a7d6e), C(0xc4b8a6), 0, h, { jitter: 0.1, under: 0.15, lift: 0.12, seed: 41 });
  const lean = new THREE.Vector3(rng.range(-0.6, 0.6), 0, rng.range(-0.6, 0.6));
  const p0 = new THREE.Vector3(0, -0.15, 0);
  const p1 = new THREE.Vector3(lean.x * 0.3, h * 0.4, lean.z * 0.3);
  const p2 = new THREE.Vector3(lean.x, h * 0.72, lean.z);
  limb(b, p0, p1, 0.3, 0.2, 5, paint, { mask: footMask(0.45, 0.8) });
  limb(b, p1, p2, 0.2, 0.1, 5, paint);
  limb(b, p2, new THREE.Vector3(lean.x * 1.5 + rng.range(-0.3, 0.3), h, lean.z * 1.5 + rng.range(-0.3, 0.3)), 0.1, 0.02, 4, paint);
  const boughs = 3 + (variant % 2);
  for (let i = 0; i < boughs; i++) {
    const a = (i / boughs) * Math.PI * 2 + variant * 1.1 + rng.range(-0.4, 0.4);
    const t = 0.35 + 0.4 * (i / boughs);
    const from = new THREE.Vector3().lerpVectors(p0, p2, t + 0.15);
    const reach = r * rng.range(0.55, 1);
    const elbow = new THREE.Vector3(from.x + Math.cos(a) * reach * 0.6, from.y + h * 0.1, from.z + Math.sin(a) * reach * 0.6);
    const tip = new THREE.Vector3(from.x + Math.cos(a + 0.3) * reach, from.y + h * rng.range(0.2, 0.34), from.z + Math.sin(a + 0.3) * reach);
    limb(b, from, elbow, 0.1, 0.06, 4, paint);
    limb(b, elbow, tip, 0.06, 0.015, 3, paint);
  }
  return { geometry: b.build(), glow: null, far: null };
}

/** A tussock of dry grass: a fan of broad straw blades, lit as one soft tuft. */
function tussockModel(): PropModel {
  const { h, r } = PROP_BASE.bush;
  const rng = makeRng(5100);
  const b = new Builder();
  const lo = C(0x5f6a38), hi = C(0xc9bf78), tip = C(0xefe3b0);
  const paint: Paint = (p, _nn, c, out) => {
    out.copy(lo).lerp(hi, smooth(0, h * 0.6, p.y)).lerp(tip, 0.6 * smooth(h * 0.55, h * 0.95, p.y));
    out.multiplyScalar(0.9 + 0.2 * hashP(c, 53));
  };
  const soft = new THREE.Vector3(0, -h * 0.7, 0);
  const o: AddOptions = { doubleSided: true, puff: 1, center: soft, mask: footMask(0.3, 0.75) };
  const blades = 15;
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + rng.range(-0.25, 0.25);
    const inner = i % 3 === 0;
    const d = r * (inner ? rng.range(0.02, 0.12) : rng.range(0.12, 0.3));
    const bh = h * (inner ? rng.range(0.75, 0.95) : rng.range(0.4, 0.7));
    const out = r * (inner ? rng.range(0.1, 0.3) : rng.range(0.45, 0.85));
    const w = rng.range(0.07, 0.11);
    const bx = Math.cos(a) * d, bz = Math.sin(a) * d;
    const sx = -Math.sin(a) * w, sz = Math.cos(a) * w;
    const j1 = new THREE.Vector3(bx + Math.cos(a) * out * 0.45, bh * 0.7, bz + Math.sin(a) * out * 0.45);
    // Outer blades arch over and hang their tips.
    const j2 = new THREE.Vector3(bx + Math.cos(a) * out, bh * (inner ? 1 : 0.82), bz + Math.sin(a) * out);
    b.tri(new THREE.Vector3(bx - sx, -0.05, bz - sz), new THREE.Vector3(bx + sx, -0.05, bz + sz), new THREE.Vector3(j1.x - sx * 0.7, j1.y, j1.z - sz * 0.7), paint, o);
    b.tri(new THREE.Vector3(bx + sx, -0.05, bz + sz), new THREE.Vector3(j1.x + sx * 0.7, j1.y, j1.z + sz * 0.7), new THREE.Vector3(j1.x - sx * 0.7, j1.y, j1.z - sz * 0.7), paint, o);
    b.tri(new THREE.Vector3(j1.x - sx * 0.7, j1.y, j1.z - sz * 0.7), new THREE.Vector3(j1.x + sx * 0.7, j1.y, j1.z + sz * 0.7), j2, paint, o);
  }
  return { geometry: b.build(), glow: null, far: null };
}

/** Sage scrub: a low, wide scatter of dusty grey-green tufts on dark stems. Reads as brush, not as a boulder. */
function sageModel(): PropModel {
  const { h, r } = PROP_BASE.bush;
  const rng = makeRng(5200);
  const b = new Builder();
  const pal = { lo: C(0x56634a), hi: C(0xa3ae84), sun: C(0xd6d8ae) };
  const paint = leafPaint(pal, h * 0.1, h * 0.75, 57);
  const twig = flat(C(0x4a3d30));
  const tufts = 6;
  for (let i = 0; i < tufts; i++) {
    const a = (i / tufts) * Math.PI * 2 + rng.range(-0.4, 0.4);
    const d = i === 0 ? 0 : r * rng.range(0.4, 0.82);
    const br = r * (i === 0 ? 0.42 : rng.range(0.24, 0.36));
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const y = h * (i === 0 ? 0.5 : rng.range(0.24, 0.42));
    limb(b, new THREE.Vector3(x * 0.25, -0.05, z * 0.25), new THREE.Vector3(x, y - br * 0.3, z), 0.05, 0.03, 3, twig);
    const center = new THREE.Vector3(x, y - br * 0.5, z), mid = new THREE.Vector3(x, y, z);
    b.add(new THREE.IcosahedronGeometry(1, 0), place(x, y, z, br, br * 0.62, br, i * 1.3), paint, {
      puff: 0.55, center,
      warp: (p) => {
        const k = 1 + 0.3 * noise3(p.x * 2.4 + i, p.y * 2.4, p.z * 2.4, 11);
        p.sub(mid).multiplyScalar(k).add(mid);
      },
    });
  }
  return { geometry: b.build(), glow: null, far: null };
}

/** Ember bramble: a charred, crooked shrub of the lava fields that keeps a few leaves the colour of coals. */
function brambleModel(): PropModel {
  const { h, r } = PROP_BASE.bush;
  const rng = makeRng(5300);
  const b = new Builder();
  const bark = gradient(C(0x2e2927), C(0x57443a), 0, h, { jitter: 0.12, under: 0, lift: 0, seed: 59 });
  const leafLo = C(0xb8361c), leafHi = C(0xf59a2c);
  const leaf: Paint = (p, _nn, c, out) => { out.copy(leafLo).lerp(leafHi, hashP(c, 61)); };
  const soft = new THREE.Vector3(0, -0.4, 0);
  const stems = 6;
  for (let i = 0; i < stems; i++) {
    const a = (i / stems) * Math.PI * 2 + rng.range(-0.35, 0.35);
    const reach = r * rng.range(0.35, 0.8), top = h * rng.range(0.55, 1);
    const j0 = new THREE.Vector3(Math.cos(a) * 0.06, -0.05, Math.sin(a) * 0.06);
    const j1 = new THREE.Vector3(Math.cos(a + 0.5) * reach * 0.45, top * 0.5, Math.sin(a + 0.5) * reach * 0.45);
    const j2 = new THREE.Vector3(Math.cos(a - 0.2) * reach, top, Math.sin(a - 0.2) * reach);
    limb(b, j0, j1, 0.06, 0.04, 3, bark, { mask: footMask(0.2, 0.5) });
    limb(b, j1, j2, 0.04, 0.012, 3, bark);
    // A side twig, and leaves at the ends.
    const j3 = new THREE.Vector3(j1.x * 1.5 + rng.range(-0.15, 0.15), j1.y + top * 0.22, j1.z * 1.5 + rng.range(-0.15, 0.15));
    limb(b, j1, j3, 0.03, 0.01, 3, bark);
    for (const tip of [j2, j3]) {
      for (let k = 0; k < 2; k++) {
        const la = rng.range(0, 6.28), ls = rng.range(0.1, 0.16);
        const base = new THREE.Vector3(tip.x + rng.range(-0.05, 0.05), tip.y - rng.range(0, 0.12), tip.z + rng.range(-0.05, 0.05));
        b.tri(
          base,
          new THREE.Vector3(base.x + Math.cos(la) * ls, base.y + ls * 0.5, base.z + Math.sin(la) * ls),
          new THREE.Vector3(base.x + Math.cos(la + 1.3) * ls * 0.6, base.y + ls * 1.1, base.z + Math.sin(la + 1.3) * ls * 0.6),
          leaf, { doubleSided: true, puff: 1, center: soft },
        );
      }
    }
  }
  return { geometry: b.build(), glow: null, far: null };
}

function bushModel(variant: number): PropModel {
  if (variant === LOOK.bushTussock) return tussockModel();
  if (variant === LOOK.bushSage) return sageModel();
  if (variant === LOOK.bushBramble) return brambleModel();
  const { h, r } = PROP_BASE.bush;
  const rng = makeRng(5000 + variant * 19);
  const b = new Builder();
  const pal = variant === 2 ? { lo: C(0x4f6a34), hi: C(0xa0b05a), sun: C(0xd0cc70) } : BUSH;
  const base = leafPaint(pal, 0, h, 51 + variant);
  // Variant 1 is in flower: a scatter of pale blossoms across its top.
  const paint: Paint = variant === 1
    ? (p, n, c, out) => {
        base(p, n, c, out);
        if (n.y > 0.1 && hashP(c, 77) > 0.7) out.lerp(_blossom, 0.85);
      }
    : base;
  const mask = footMask(0.3, 0.7);
  const count = 3;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + variant;
    const d = i === 0 ? 0 : r * rng.range(0.35, 0.5);
    const br = i === 0 ? r * 0.72 : r * rng.range(0.42, 0.55);
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const y = br * 0.62;
    const center = new THREE.Vector3(x, y - br * 0.3, z), mid = new THREE.Vector3(x, y, z);
    b.add(new THREE.IcosahedronGeometry(1, i === 0 ? 1 : 0), place(x, y, z, br, i === 0 ? h * 0.52 : br * 0.8, br, i + variant), paint, {
      puff: 0.6, center, mask,
      warp: (p) => {
        const k = 1 + 0.25 * noise3(p.x * 2 + i, p.y * 2, p.z * 2 + variant, 9);
        p.sub(mid).multiplyScalar(k).add(mid);
        if (p.y < -0.05) p.y = -0.05;
      },
    });
  }
  return { geometry: b.build(), glow: null, far: null };
}
const _blossom = C(0xf6e8f0);

function reedModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.reedClump;
  const rng = makeRng(6000 + variant * 23);
  const b = new Builder();
  const lo = C(0x566a34), hi = variant === 2 ? C(0xd2c682) : C(0xb4c66a);
  const paint: Paint = (p, _nn, _cc, out) => { out.copy(lo).lerp(hi, smooth(0, h * 0.9, p.y)); };
  const head = flat(C(0x6e4a30));
  const blades = 10;
  const soft = new THREE.Vector3();
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + rng.range(-0.3, 0.3);
    const d = r * rng.range(0.05, 0.5);
    const bh = h * rng.range(0.6, 1);
    const bx = Math.cos(a) * d, bz = Math.sin(a) * d;
    const out = r * rng.range(0.2, 0.55);
    const w = rng.range(0.035, 0.06);
    const sx = -Math.sin(a) * w, sz = Math.cos(a) * w;
    // Three joints: root, a bend two thirds up, the tip leaning outward.
    const j0 = new THREE.Vector3(bx, -0.05, bz);
    const j1 = new THREE.Vector3(bx + Math.cos(a) * out * 0.35, bh * 0.62, bz + Math.sin(a) * out * 0.35);
    const j2 = new THREE.Vector3(bx + Math.cos(a) * out, bh, bz + Math.sin(a) * out);
    const l0 = new THREE.Vector3(j0.x - sx, j0.y, j0.z - sz), r0 = new THREE.Vector3(j0.x + sx, j0.y, j0.z + sz);
    const l1 = new THREE.Vector3(j1.x - sx * 0.8, j1.y, j1.z - sz * 0.8), r1 = new THREE.Vector3(j1.x + sx * 0.8, j1.y, j1.z + sz * 0.8);
    // Blades are lit as one soft tuft: normals lean out from the clump's foot and up.
    soft.set(0, -h * 0.9, 0);
    const o: AddOptions = { doubleSided: true, puff: 1, center: soft, mask: footMask(0.35, 0.6) };
    b.tri(l0, r0, l1, paint, o);
    b.tri(r0, r1, l1, paint, o);
    b.tri(l1, r1, j2, paint, o);
    if (variant !== 2 && i % 3 === 0) {
      // A cattail head near the tip.
      const g = new THREE.CylinderGeometry(0.035, 0.035, 0.26, 4, 1, false);
      b.add(g, new THREE.Matrix4().compose(
        new THREE.Vector3().lerpVectors(j1, j2, 0.75),
        new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3().subVectors(j2, j1).normalize()),
        new THREE.Vector3(1, 1, 1),
      ), head);
    }
  }
  return { geometry: b.build(), glow: null, far: null };
}

const rockPaint = (h: number, seed: number): Paint =>
  gradient(STONE_LO, STONE_HI, -0.1 * h, h * 0.9, { jitter: 0.1, under: 0.35, lift: 0.16, seed });
/** Feet melt into the ground; flat tops take a little of its colour too (moss, snow, dust). */
const rockMask = (foot: number, cap: number) => (p: THREE.Vector3, n: THREE.Vector3): number =>
  Math.max(0.9 * (1 - smooth(0, foot, p.y)), cap * smooth(0.55, 0.9, n.y));

/** Looks of the small rock that are not one stone: a spill of pebbles, quarried blocks, a fan of scree. */
function rubbleModel(look: number): PropModel {
  const { h, r } = PROP_BASE.rock;
  const rng = makeRng(7500 + look * 37);
  const b = new Builder();
  const paint = rockPaint(h * 0.6, 67 + look);
  if (look === LOOK.rockSlab) {
    // Two dressed blocks left where they were cut, one tipped against the other.
    const blocks: [number, number, number, number, number, number, number, number][] = [
      [0, 0, 1.25, 0.5, 0.72, 0.2, 0, 0], [0.75, 0.52, 0.62, 0.34, 0.5, 1.1, 0.16, 0.3],
    ];
    for (const [x, z, sx, sy, sz, yaw, tip, lift] of blocks) {
      const g = new THREE.BoxGeometry(1, 1, 1);
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(x * r, sy * r * 0.5 - 0.04 + lift * 0.2, z * r),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(tip, yaw, tip * 0.6)),
        new THREE.Vector3(sx * r, sy * r, sz * r),
      );
      b.add(g, m, paint, {
        mask: rockMask(0.12, 0.2),
        warp: (p) => { p.x += 0.03 * noise3(p.x * 3, p.y * 3, p.z * 3, 5); p.z += 0.03 * noise3(p.z * 3, p.x * 3, p.y * 3, 6); },
      });
    }
    return { geometry: b.build(), glow: null, far: null };
  }
  const pebbles = look === LOOK.rockPebbles;
  const count = pebbles ? 7 : 5;
  for (let i = 0; i < count; i++) {
    const a = rng.range(0, 6.28), d = r * (i === 0 ? 0 : 0.5 + 1.25 * Math.sqrt(rng.next()));
    const k = pebbles ? (i === 0 ? 0.55 : rng.range(0.18, 0.42)) : (i === 0 ? 0.6 : rng.range(0.22, 0.45));
    const sx = r * k * rng.range(0.9, 1.3), sz = r * k * rng.range(0.7, 1), sy = pebbles ? h * k * 0.7 : h * k * rng.range(0.8, 1.5);
    const cut = chisel(rng, pebbles ? 2 : 5, 1);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(Math.cos(a) * d, sy * 0.45, Math.sin(a) * d),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(pebbles ? 0 : rng.range(-0.5, 0.5), rng.range(0, 6.28), pebbles ? 0 : rng.range(-0.5, 0.5))),
      new THREE.Vector3(sx, sy, sz),
    );
    const inv = m.clone().invert();
    b.add(new THREE.IcosahedronGeometry(1, 0), m, paint, {
      mask: rockMask(0.1, pebbles ? 0.1 : 0.15),
      warp: (p) => {
        p.applyMatrix4(inv);
        cut(p);
        p.applyMatrix4(m);
        if (p.y < -0.06) p.y = -0.06;
      },
    });
  }
  return { geometry: b.build(), glow: null, far: null };
}

function rockModel(kind: 'rock' | 'boulder', variant: number): PropModel {
  if (kind === 'rock' && variant >= 3) return rubbleModel(variant);
  const { h, r } = PROP_BASE[kind];
  const rng = makeRng(7000 + variant * 29 + (kind === 'rock' ? 0 : 300));
  const b = new Builder();
  const big = kind === 'boulder';
  const paint = rockPaint(h, 61 + variant);
  const lumps = big ? (variant === 1 ? 2 : 1) : 1 + (variant === 2 ? 1 : 0);
  for (let i = 0; i < lumps; i++) {
    const k = i === 0 ? 1 : 0.5;
    const ox = i === 0 ? 0 : r * 0.75, oz = i === 0 ? 0 : r * rng.range(-0.4, 0.4);
    const sx = r * k * rng.range(0.85, 1.05), sz = r * k * rng.range(0.7, 1), sy = h * k * (big && variant === 2 ? 0.75 : 0.62);
    const cut = chisel(rng, big ? 6 : 4, 1);
    const m = place(ox, sy * 0.72, oz, sx, sy, sz, rng.range(0, 6.28));
    const inv = m.clone().invert();
    b.add(new THREE.IcosahedronGeometry(1, big && i === 0 ? 1 : 0), m, paint, {
      mask: rockMask(big ? 0.35 : 0.2, big ? 0.35 : 0.15),
      warp: (p) => {
        // Chisel in the lump's own unit space, then roughen.
        p.applyMatrix4(inv);
        cut(p);
        p.multiplyScalar(1 + 0.12 * noise3(p.x * 1.7 + variant, p.y * 1.7, p.z * 1.7 + i, 3));
        p.applyMatrix4(m);
        if (p.y < -0.12 * h) p.y = -0.12 * h;
      },
    });
  }
  return { geometry: b.build(), glow: null, far: null };
}

function spireModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.spire;
  const rng = makeRng(8000 + variant * 37);
  const b = new Builder();
  // Karst: pale stone in horizontal beds, darker in the undercuts, stained down its runnels.
  const paint: Paint = (p, n, c, out) => {
    const bed = Math.sin(p.y * 2.3 + hashP(c, 81) * 1.4) * 0.5 + 0.5;
    const v = 0.74 + 0.2 * smooth(0, h, p.y) + 0.1 * bed - 0.3 * Math.max(0, -n.y) + 0.1 * Math.max(0, n.y) + (hashP(c, 83) - 0.5) * 0.12;
    out.copy(STONE_HI).multiplyScalar(v);
  };
  const rings: Ring[] = [];
  const levels = 8;
  let dx = 0, dz = 0;
  const lean = rng.range(0.03, 0.09), dir = rng.range(0, 6.28);
  for (let k = 0; k <= levels; k++) {
    const t = k / levels;
    const y = -0.2 + t * (h * 0.97 + 0.2);
    // Three stages, each narrower than the last, with a ledge between: the shape the colliders describe.
    const stage = variant === 2 ? (t < 0.55 ? 0.95 : 0.5) : t < 0.4 ? 1 : t < 0.74 ? 0.7 : 0.42;
    const taper = 1 - 0.28 * t;
    dx = Math.cos(dir) * lean * y;
    dz = Math.sin(dir) * lean * y;
    rings.push({ y, r: r * stage * taper * (k === levels ? 0.45 : 1) * rng.range(0.9, 1.08), x: dx, z: dz });
    // A ledge: repeat the level slightly higher at the next stage's radius.
    const nextT = (k + 1) / levels;
    const nextStage = variant === 2 ? (nextT < 0.55 ? 0.95 : 0.5) : nextT < 0.4 ? 1 : nextT < 0.74 ? 0.7 : 0.42;
    if (k < levels && nextStage < stage) rings.push({ y: y + 0.25, r: r * nextStage * taper * 1.05, x: dx, z: dz });
  }
  stack(b, rings, 7, rng, 0.13, paint, { mask: rockMask(0.5, 0.55) });
  return { geometry: b.build(), glow: null, far: null };
}

function basaltModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.basaltColumn;
  const rng = makeRng(9000 + variant * 41);
  const b = new Builder();
  const side = gradient(C(0x4b4947), C(0x7b7772), 0, h, { jitter: 0.18, under: 0, lift: 0, seed: 91 });
  const cap = flat(C(0xa09b93));
  const cr = r * 0.4;
  const spots: [number, number][] = [[0, 0]];
  for (let i = 0; i < 6; i++) spots.push([Math.cos((i / 6) * Math.PI * 2) * cr * 1.74, Math.sin((i / 6) * Math.PI * 2) * cr * 1.74]);
  const count = variant === 0 ? 7 : variant === 1 ? 5 : 4;
  for (let i = 0; i < count; i++) {
    const [x, z] = spots[i];
    const ch = h * (i === 0 ? 1 : rng.range(0.35, 0.9));
    const tilt = rng.range(-0.06, 0.06);
    const ring: THREE.Vector3[] = [], top: THREE.Vector3[] = [];
    for (let s = 0; s < 6; s++) {
      const a = (s / 6) * Math.PI * 2 + Math.PI / 6;
      const px = x + Math.cos(a) * cr, pz = z + Math.sin(a) * cr;
      ring.push(new THREE.Vector3(px, -0.2, pz));
      top.push(new THREE.Vector3(px, ch + (px - x) * tilt * 4, pz));
    }
    for (let s = 0; s < 6; s++) {
      const s1 = (s + 1) % 6;
      b.tri(ring[s], top[s], ring[s1], side, { mask: footMask(0.3, 0.8) });
      b.tri(ring[s1], top[s], top[s1], side);
    }
    for (let s = 1; s < 5; s++) b.tri(top[0], top[s + 1], top[s], cap, { mask: () => 0.25 });
  }
  return { geometry: b.build(), glow: null, far: null };
}

function obsidianModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.obsidianShard;
  const rng = makeRng(10000 + variant * 43);
  const b = new Builder();
  const dark = C(0x231f36), sheen = C(0x6a62a0), edge = C(0xa59cd6);
  // Glass: most faces dark, a few catching the sky, the thin tips letting light through.
  const paint: Paint = (p, n, c, out) => {
    const j = hashP(c, 101 + variant);
    const t = Math.min(1, Math.max(0, p.y / h));
    out.copy(dark).lerp(sheen, t * t * 0.5);
    if (j > 0.45) out.lerp(sheen, (j - 0.45) * 1.5);
    if (j > 0.88 && n.y > 0) out.lerp(edge, 0.6);
  };
  const shards = 3 + (variant % 2);
  for (let i = 0; i < shards; i++) {
    const a = (i / shards) * Math.PI * 2 + variant;
    const d = i === 0 ? 0 : r * rng.range(0.4, 0.75);
    const sh = h * (i === 0 ? 1 : rng.range(0.35, 0.7));
    const sr = r * (i === 0 ? 0.42 : rng.range(0.2, 0.3));
    const from = new THREE.Vector3(Math.cos(a) * d, -0.15, Math.sin(a) * d);
    const leanA = a + rng.range(-0.6, 0.6), leanK = i === 0 ? 0.12 : rng.range(0.2, 0.45);
    const to = new THREE.Vector3(from.x + Math.cos(leanA) * sh * leanK, sh, from.z + Math.sin(leanA) * sh * leanK);
    const waist = new THREE.Vector3().lerpVectors(from, to, 0.55);
    limb(b, from, waist, sr * 0.8, sr, 4, paint, { mask: footMask(0.2, 0.7) });
    limb(b, waist, to, sr, 0.01, 4, paint);
  }
  return { geometry: b.build(), glow: null, far: null };
}

function stalagmiteModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.stalagmite;
  const rng = makeRng(11000 + variant * 47);
  const b = new Builder();
  const paint = gradient(C(0xb9a888), C(0xf3ecd8), 0, h, { jitter: 0.08, under: 0.2, lift: 0.12, seed: 111 });
  const rings: Ring[] = [];
  const levels = 5;
  for (let k = 0; k <= levels; k++) {
    const t = k / levels;
    const bulge = 1 + 0.16 * Math.sin(t * 9 + variant * 2);
    rings.push({ y: -0.15 + t * h * 0.94, r: r * Math.pow(1 - t, 0.75) * bulge + 0.03 });
  }
  stack(b, rings, 6, rng, 0.1, paint, { mask: footMask(0.3, 0.75) });
  if (variant > 0) {
    // A smaller companion beside it.
    const off = r * 1.1, a = rng.range(0, 6.28);
    const small: Ring[] = [];
    for (let k = 0; k <= 3; k++) {
      const t = k / 3;
      small.push({ y: -0.1 + t * h * 0.42, r: r * 0.5 * Math.pow(1 - t, 0.8) + 0.02, x: Math.cos(a) * off, z: Math.sin(a) * off });
    }
    stack(b, small, 5, rng, 0.1, paint, { mask: footMask(0.25, 0.75) });
  }
  return { geometry: b.build(), glow: null, far: null };
}

function bellModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.bellSmall;
  const rng = makeRng(12000 + variant);
  const b = new Builder();
  const bronze = gradient(C(0xa8742a), C(0xe6b450), 0, h, { jitter: 0.05, under: 0.4, lift: 0.2, seed: 121 });
  const rings: Ring[] = [
    { y: 0.08 * h, r: r * 1.0 }, { y: 0.16 * h, r: r * 0.86 }, { y: 0.45 * h, r: r * 0.66 },
    { y: 0.7 * h, r: r * 0.5 }, { y: 0.82 * h, r: r * 0.22 },
  ];
  stack(b, rings, 8, rng, 0, bronze, {}, 0);
  // The mouth, dark inside, and the clapper.
  const g = new THREE.CylinderGeometry(r * 0.95, r * 0.6, 0.02, 8, 1, false);
  b.add(g, place(0, 0.09 * h, 0, 1, 1, 1), flat(C(0x3a2a14)));
  b.add(new THREE.OctahedronGeometry(r * 0.2, 0), place(0, 0.03 * h, 0, 1, 1, 1), flat(C(0xc8963c)));
  // Hanging loop and a ribbon.
  limb(b, new THREE.Vector3(0, 0.84 * h, 0), new THREE.Vector3(0, h, 0), 0.02, 0.02, 4, flat(C(0x8a6424)));
  const red = flat(C(variant === 1 ? 0x2f73c0 : 0xcf4330));
  const r0 = new THREE.Vector3(-0.025, 0.02 * h, 0), r1 = new THREE.Vector3(0.025, 0.02 * h, 0);
  const r2 = new THREE.Vector3(0.03, -0.55 * h, 0.03);
  b.tri(r0, r1, r2, red, { doubleSided: true });
  return { geometry: b.build(), glow: null, far: null };
}

function windsockModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.windsock;
  const b = new Builder();
  const wood = trunkPaint(BARK_DARK, C(0x8f7355), h, 131);
  limb(b, new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(0, h, 0), 0.075, 0.045, 5, wood, { mask: footMask(0.3, 0.7) });
  // The sock: a striped, tapering sleeve streaming from the top of the pole.
  const colA = C(variant === 1 ? 0x2f73c0 : 0xcf4330), colB = C(0xf4eede);
  const len = 1.9, segs = 4, sides = 6;
  const sock: Paint = (p, _nn, _cc, out) => { out.copy(Math.floor((p.x / len) * segs - 1e-4) % 2 === 0 ? colA : colB); };
  let prev: THREE.Vector3[] = [];
  for (let k = 0; k <= segs; k++) {
    const t = k / segs;
    const rr = r * 0.62 * (1 - 0.62 * t);
    const row: THREE.Vector3[] = [];
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      row.push(new THREE.Vector3(0.06 + t * len, h - 0.4 - t * 0.25 + Math.cos(a) * rr, Math.sin(a) * rr));
    }
    if (k > 0) {
      for (let s = 0; s < sides; s++) {
        const s1 = (s + 1) % sides;
        b.tri(prev[s], row[s], prev[s1], sock, { doubleSided: true });
        b.tri(prev[s1], row[s], row[s1], sock, { doubleSided: true });
      }
    }
    prev = row;
  }
  return { geometry: b.build(), glow: null, far: null };
}

function lanternModel(variant: number): PropModel {
  const { h } = PROP_BASE.lantern;
  const b = new Builder(), glow = new Builder();
  const stone = gradient(C(0x8f8778), C(0xc8bfaa), 0, h, { jitter: 0.08, under: 0.2, lift: 0.1, seed: 141 });
  const bronze = gradient(C(0x8a6424), C(0xd29c3c), h * 0.6, h, { jitter: 0.05, under: 0.3, lift: 0.15, seed: 143 });
  // Post, then a small housing with a roof.
  limb(b, new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(0, h * 0.62, 0), 0.11, 0.07, variant === 1 ? 6 : 4, stone, { mask: footMask(0.3, 0.8) });
  const g = new THREE.BoxGeometry(0.34, 0.05, 0.34);
  b.add(g, place(0, h * 0.63, 0, 1, 1, 1), bronze);
  for (let i = 0; i < 4; i++) {
    const x = (i & 1 ? 1 : -1) * 0.13, z = (i & 2 ? 1 : -1) * 0.13;
    limb(b, new THREE.Vector3(x, h * 0.64, z), new THREE.Vector3(x, h * 0.84, z), 0.018, 0.018, 3, bronze);
  }
  const roof = new THREE.ConeGeometry(0.3, h * 0.15, 4, 1, false);
  b.add(roof, place(0, h * 0.925, 0, 1, 1, 1, Math.PI / 4), bronze);
  glow.add(new THREE.BoxGeometry(0.2, h * 0.17, 0.2), place(0, h * 0.745, 0, 1, 1, 1), flat(C(0xffc060)));
  return { geometry: b.build(), glow: glow.build(), far: null };
}

function waystoneModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.waystone;
  const rng = makeRng(15000 + variant * 53);
  const b = new Builder();
  // A leaning slab with a carved band two thirds up and a bronze stud.
  const paint: Paint = (p, n, c, out) => {
    const band = p.y > h * 0.62 && p.y < h * 0.72 ? 0.62 : 1;
    out.copy(STONE_HI).multiplyScalar(band * (0.72 + 0.24 * smooth(0, h, p.y) - 0.25 * Math.max(0, -n.y) + (hashP(c, 151) - 0.5) * 0.1));
  };
  const lean = rng.range(-0.06, 0.06);
  const rings: Ring[] = [];
  for (const t of [0, 0.3, 0.6, 0.62, 0.72, 0.74, 1]) {
    const y = -0.2 + t * (h + 0.1);
    rings.push({ y, r: r * (0.95 - 0.38 * t) * (t > 0.61 && t < 0.73 ? 0.93 : 1), x: lean * y, z: 0 });
  }
  stack(b, rings, 4, rng, 0.05, paint, { mask: rockMask(0.3, 0.3) }, 0);
  const stud = new THREE.OctahedronGeometry(0.07, 0);
  b.add(stud, place(lean * h * 0.67 + r * 0.42, h * 0.67, r * 0.42, 1, 1, 0.5, Math.PI / 4), flat(C(0xd29c3c)));
  return { geometry: b.build(), glow: null, far: null };
}

function ventModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.ventCone;
  const rng = makeRng(16000 + variant * 59);
  const b = new Builder(), glow = new Builder();
  const lo = C(0x2c2c34), mid = C(0x57392f), sulphur = C(0xb89a48), hot = C(0xd2581c);
  // Dark scoria, rusting toward the rim, dusted with sulphur, lit from within.
  const paint: Paint = (p, n, c, out) => {
    const t = smooth(0, h, p.y);
    out.copy(lo).lerp(mid, t * 0.8);
    const j = hashP(c, 161 + variant);
    if (t > 0.6 && j > 0.72) out.lerp(sulphur, 0.5);
    const inside = Math.hypot(p.x, p.z) < r * 0.34 && p.y < h * 0.98;
    if (inside) out.lerp(hot, 0.75 * (1 - smooth(h * 0.4, h, p.y)) + 0.2);
    out.multiplyScalar(1 + (j - 0.5) * 0.2 - 0.2 * Math.max(0, -n.y));
  };
  const outer: Ring[] = [
    { y: -0.25, r: r * 1.05 }, { y: h * 0.25, r: r * 0.82 }, { y: h * 0.6, r: r * 0.58 },
    { y: h * 0.88, r: r * 0.42 }, { y: h, r: r * 0.35 },
  ];
  const sides = 9;
  const pts: THREE.Vector3[][] = [];
  const all: Ring[] = [...outer, { y: h * 0.93, r: r * 0.27 }, { y: h * 0.55, r: r * 0.17 }];
  for (let k = 0; k < all.length; k++) {
    const row: THREE.Vector3[] = [];
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2 + k * 0.2;
      const rr = all[k].r * (1 + rng.range(-0.12, 0.12));
      row.push(new THREE.Vector3(Math.cos(a) * rr, all[k].y + (k === 4 ? rng.range(-0.12, 0.12) : 0), Math.sin(a) * rr));
    }
    pts.push(row);
  }
  const mask = rockMask(0.5, 0);
  for (let k = 0; k < all.length - 1; k++) {
    for (let s = 0; s < sides; s++) {
      const s1 = (s + 1) % sides;
      b.tri(pts[k][s], pts[k + 1][s], pts[k][s1], paint, { mask });
      b.tri(pts[k][s1], pts[k + 1][s], pts[k + 1][s1], paint, { mask });
    }
  }
  // The throat: an ember-bright floor.
  const floor = pts[pts.length - 1];
  const centre = new THREE.Vector3(0, h * 0.5, 0);
  const ember = flat(C(0xff7a20));
  for (let s = 0; s < sides; s++) glow.tri(floor[s], centre, floor[(s + 1) % sides], ember);
  return { geometry: b.build(), glow: glow.build(), far: null };
}

function driftwoodModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.driftwood;
  const rng = makeRng(17000 + variant * 61);
  const b = new Builder();
  const paint = gradient(C(0x8f8474), C(0xd2c8b6), 0, h, { jitter: 0.1, under: 0.3, lift: 0.1, seed: 171 });
  const mask = footMask(0.12, 0.6);
  const a = new THREE.Vector3(-r * 0.95, h * 0.3, rng.range(-0.1, 0.1));
  const m = new THREE.Vector3(rng.range(-0.2, 0.2), h * 0.4, rng.range(-0.15, 0.15));
  const e = new THREE.Vector3(r * 0.95, h * 0.28, rng.range(-0.2, 0.2));
  limb(b, a, m, h * 0.42, h * 0.36, 5, paint, { mask });
  limb(b, m, e, h * 0.36, h * 0.16, 5, paint, { mask });
  const stubs = 1 + variant;
  for (let i = 0; i < stubs; i++) {
    const from = new THREE.Vector3().lerpVectors(a, e, 0.3 + 0.25 * i);
    const to = new THREE.Vector3(from.x + rng.range(-0.2, 0.2), h * rng.range(0.9, 1.5), from.z + (i % 2 ? 0.5 : -0.5) * rng.range(0.6, 1));
    limb(b, from, to, h * 0.18, h * 0.05, 4, paint);
  }
  return { geometry: b.build(), glow: null, far: null };
}

function flowerModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.flowerPatch;
  const rng = makeRng(18000 + variant * 67);
  const b = new Builder();
  // 0–2 grow anywhere there is grass; the rest belong to a place (see looks.ts).
  const dry = variant === LOOK.flowerDesert || variant === LOOK.flowerSulphur;
  const stem = flat(dry ? C(0x8a8a58) : variant === LOOK.flowerShore ? C(0x7a9a6a) : C(0x5f9440));
  const petals = [
    [C(0xfff6d8), C(0xffd84a)],
    [C(0xf7b6d2), C(0xe8609a)],
    [C(0xc9c2ff), C(0x7f8cf0)],
    [C(0xff7a3c), C(0xe83a2a)],   // desert: fire poppies on Drumhead's clay
    [C(0xfff0a0), C(0xe6d23c)],   // sulphur blossom on Kiln's basalt
    [C(0xf4f8ff), C(0x5a8cf0)],   // alpine: white and gentian blue
    [C(0xffd0e0), C(0xf070b0)],   // shore: sea pinks
  ][variant % 7];
  const heart = variant === LOOK.flowerDesert ? C(0x3a2420) : C(0xffc83a);
  const soft = new THREE.Vector3(0, -1.2, 0);
  const count = dry ? 9 : 13;
  for (let i = 0; i < count; i++) {
    const a = rng.range(0, 6.28), d = r * Math.sqrt(rng.next()) * 0.95;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    // Meadow flowers stand clear of the grass they grow in, or they would never be seen.
    const fh = h * (dry ? rng.range(0.35, 0.8) : rng.range(1.05, 1.9));
    const w = 0.012;
    const yaw = rng.range(0, 3.14);
    const sx = Math.cos(yaw) * w, sz = Math.sin(yaw) * w;
    const top = new THREE.Vector3(x + rng.range(-0.04, 0.04), fh, z + rng.range(-0.04, 0.04));
    b.tri(new THREE.Vector3(x - sx, -0.02, z - sz), new THREE.Vector3(x + sx, -0.02, z + sz), top, stem, { doubleSided: true, puff: 1, center: soft });
    // Blossom: a shallow cup of four petals around a golden heart.
    const col = petals[i % 2];
    const pr = dry ? rng.range(0.06, 0.09) : rng.range(0.07, 0.105);
    const paint: Paint = (p, _nn, _cc, out) => { out.copy(Math.hypot(p.x - top.x, p.z - top.z) < pr * 0.3 ? heart : col); };
    if (dry && i % 2 === 0) {
      // A rosette of fleshy leaves at the foot: these keep their water.
      for (let k = 0; k < 3; k++) {
        const la = yaw + (k / 3) * Math.PI * 2, ll = rng.range(0.1, 0.16);
        b.tri(
          new THREE.Vector3(x + Math.cos(la - 0.5) * 0.03, 0, z + Math.sin(la - 0.5) * 0.03),
          new THREE.Vector3(x + Math.cos(la + 0.5) * 0.03, 0, z + Math.sin(la + 0.5) * 0.03),
          new THREE.Vector3(x + Math.cos(la) * ll, 0.07, z + Math.sin(la) * ll),
          stem, { doubleSided: true, puff: 1, center: soft },
        );
      }
    }
    for (let k = 0; k < 4; k++) {
      const a0 = yaw + (k / 4) * Math.PI * 2, a1 = a0 + Math.PI / 2;
      const p0 = new THREE.Vector3(top.x + Math.cos(a0) * pr, top.y + pr * 0.45, top.z + Math.sin(a0) * pr);
      const p1 = new THREE.Vector3(top.x + Math.cos(a1) * pr, top.y + pr * 0.45, top.z + Math.sin(a1) * pr);
      b.tri(top, p1, p0, paint, { doubleSided: true, puff: 1, center: soft });
    }
  }
  return { geometry: b.build(), glow: null, far: null };
}

function mushroomModel(variant: number): PropModel {
  const { h, r } = PROP_BASE.mushroom;
  const rng = makeRng(19000 + variant * 71);
  const b = new Builder(), glow = new Builder();
  const capLo = [C(0x8a3a2a), C(0x7fd6cc), C(0xb8863a)][variant % 3];
  const capHi = [C(0xd8684a), C(0xd8fbf2), C(0xe6c070)][variant % 3];
  const stemPaint = gradient(C(0xc8bfa8), C(0xf2ecdc), 0, h, { jitter: 0.05, under: 0.2, lift: 0, seed: 191 });
  const group = 3;
  for (let i = 0; i < group; i++) {
    const k = i === 0 ? 1 : rng.range(0.45, 0.7);
    const a = rng.range(0, 6.28), d = i === 0 ? 0 : r * rng.range(0.7, 1.1);
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const mh = h * k, mr = r * k;
    limb(b, new THREE.Vector3(x, -0.03, z), new THREE.Vector3(x + rng.range(-0.03, 0.03), mh * 0.72, z), mr * 0.24, mr * 0.16, 5, stemPaint, { mask: footMask(0.1, 0.6) });
    const capPaint = gradient(capLo, capHi, mh * 0.6, mh, { jitter: 0.12, under: 0.5, lift: 0.1, seed: 193 + i });
    const rings: Ring[] = [
      { y: mh * 0.6, r: mr * 0.5, x, z }, { y: mh * 0.64, r: mr, x, z }, { y: mh * 0.84, r: mr * 0.7, x, z }, { y: mh * 0.96, r: mr * 0.28, x, z },
    ];
    stack(b, rings, 6, rng, 0.06, capPaint, {}, 0.3);
    if (variant % 3 === 1) {
      // The pale ones glow faintly under the cap.
      const g = new THREE.CylinderGeometry(mr * 0.5, mr * 0.9, 0.01, 6, 1, false);
      glow.add(g, place(x, mh * 0.62, z, 1, 1, 1), flat(C(0x7ff0e0)));
    }
  }
  return { geometry: b.build(), glow: variant % 3 === 1 ? glow.build() : null, far: null };
}

/** Build one model of one prop kind: a variant or a look (see looks.ts). */
export function buildPropModel(kind: PropKind, variant: number): PropModel {
  switch (kind) {
    case 'tree': case 'treeBroadleaf': return treeModel(kind, variant);
    case 'treePale': return paleTreeModel(variant);
    case 'treeDead': return deadTreeModel(variant);
    case 'pine': return pineModel(variant);
    case 'bush': return bushModel(variant);
    case 'reedClump': return reedModel(variant);
    case 'rock': case 'boulder': return rockModel(kind, variant);
    case 'spire': return spireModel(variant);
    case 'basaltColumn': return basaltModel(variant);
    case 'obsidianShard': return obsidianModel(variant);
    case 'stalagmite': return stalagmiteModel(variant);
    case 'bellSmall': return bellModel(variant);
    case 'windsock': return windsockModel(variant);
    case 'lantern': return lanternModel(variant);
    case 'waystone': return waystoneModel(variant);
    case 'ventCone': return ventModel(variant);
    case 'driftwood': return driftwoodModel(variant);
    case 'flowerPatch': return flowerModel(variant);
    case 'mushroom': return mushroomModel(variant);
  }
}

// ---------------------------------------------------------------------------
// Backdrop: sea stacks and far islets
// ---------------------------------------------------------------------------

export interface SeaStackSpec {
  x: number; z: number;
  /** Height above the sea and radius at the waterline, metres. */
  h: number; r: number;
  /** Stretch along the stack's own X axis (1 = round; islets are several times longer than wide). */
  stretch: number;
  yaw: number;
  seed: number;
  /** A tine: a flat-topped pillar of dark columnar rock, kin to the Tines off the south coast. */
  tine?: boolean;
}

/** One merged, world-space mesh of weathered sea stacks: dark at the tideline, pale above, green on top. */
export function buildSeaStacks(specs: SeaStackSpec[]): THREE.BufferGeometry {
  const b = new Builder();
  const wet = C(0x4f4b48), rock = C(0xb7ad9c), pale = C(0xdcd3c0), moss = C(0x7c9c5c);
  const slate = C(0x5a5d6c), slatePale = C(0x8a8a90), cap = C(0x8f9a5c);
  for (const sp of specs) {
    const rng = makeRng(sp.seed);
    if (sp.tine) {
      // Organ-pipe basalt: every pipe its own tone, a dark tideline, dry moss on the cap.
      const sides = 11;
      const tinePaint: Paint = (p, n, c, out) => {
        const pipe = Math.floor(((Math.atan2(c.z, c.x) / (Math.PI * 2)) + 0.5) * sides * 2);
        const tone = hash3i(pipe, sp.seed, 7, 3) / 4294967296;
        out.copy(slate).lerp(slatePale, 0.55 * tone + 0.25 * smooth(0, sp.h, p.y));
        out.multiplyScalar(0.9 + (hashP(c, sp.seed + 3) - 0.5) * 0.14);
        out.lerp(wet, 1 - smooth(0.4, 2.6, p.y));
        if (n.y > 0.5) out.lerp(cap, 0.8);
      };
      const rings: Ring[] = [
        { y: -8, r: sp.r * 1.4 }, { y: 0.8, r: sp.r * 1.22 }, { y: sp.h * 0.12, r: sp.r * 1.02 },
        { y: sp.h * 0.55, r: sp.r * 0.93 }, { y: sp.h, r: sp.r * 0.85 }, { y: sp.h + 0.05, r: sp.r * 0.3 },
      ];
      const local = new Builder();
      stack(local, rings, sides, rng, 0.07, tinePaint, {}, 0.02);
      b.add(local.build(), place(sp.x, 0, sp.z, 1, 1, 1, sp.yaw), tinePaint);
      continue;
    }
    const paint: Paint = (p, n, c, out) => {
      const y = p.y;
      const bed = Math.sin(y * 0.55 + hashP(c, sp.seed) * 1.6) * 0.5 + 0.5;
      out.copy(rock).lerp(pale, smooth(0, sp.h, y) * 0.7 + bed * 0.2);
      out.multiplyScalar(0.84 + (hashP(c, sp.seed + 3) - 0.5) * 0.2 - 0.28 * Math.max(0, -n.y));
      out.lerp(wet, 1 - smooth(0.5, 3.5, y));
      if (n.y > 0.45 && y > sp.h * 0.3) out.lerp(moss, 0.75 * smooth(0.45, 0.8, n.y));
    };
    const rings: Ring[] = [];
    const islet = sp.stretch > 1.5;
    const levels = islet ? 4 : 7;
    const lean = rng.range(-0.05, 0.05);
    for (let k = 0; k <= levels; k++) {
      const t = k / levels;
      const y = -8 + t * (sp.h + 8);
      const profile = islet
        ? 1 - 0.75 * Math.pow(t, 1.6)
        : (t < 0.2 ? 1.12 - 0.6 * t : 1) * (1 - 0.5 * Math.pow(t, 2.2)) * (k === levels ? 0.62 : 1) * rng.range(0.86, 1.1);
      rings.push({ y, r: sp.r * profile, x: lean * y, z: 0 });
      // The odd overhang: a ledge wider than the level below it.
      if (!islet && k > 2 && k < levels && rng.chance(0.3)) rings.push({ y: y + sp.h * 0.03, r: sp.r * profile * 1.12, x: lean * y, z: 0 });
    }
    const local = new Builder();
    stack(local, rings, islet ? 9 : 8, rng, islet ? 0.2 : 0.16, paint, {}, 0.3);
    // Move the stack into place (and stretch islets) by re-emitting its triangles.
    const g = local.build();
    b.add(g, place(sp.x, 0, sp.z, sp.stretch, 1, 1, sp.yaw), (p, n, c, out) => {
      // Painted in local space above; repaint with heights (unchanged by the placement).
      paint(p, n, c, out);
    });
  }
  return b.build();
}
