// Mesh builder for structures: turns the plain-data StructurePart lists produced by
// world generation into a handful of merged three.js geometries.
//
// Output: one non-indexed, flat-shaded BufferGeometry per StructureMaterial with
// `position`, `normal` and `color` attributes.
//
// The `color` attribute carries the FINAL albedo, in linear RGB: the palette colour of
// the material already multiplied by
//   - a per-part tint (from StructurePart.seed), and for masonry a per-block jitter that
//     draws courses of stone without any texture;
//   - a vertical gradient (darker and more saturated toward each part's base);
//   - soft fake ambient occlusion within ~1.6 m of the ground.
// So a material only needs `vertexColors: true` and a white base colour; use
// STRUCTURE_PALETTE for the emissive colour of the glow materials (and for UI swatches).

import * as THREE from 'three';
import type { PartShape, Structure, StructureMaterial, StructurePart } from '../api';

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

/** Base colour (sRGB hex) per material, plus an emissive colour for the glowing ones. */
export const STRUCTURE_PALETTE: Record<StructureMaterial, { color: number; emissive?: number }> = {
  drystone: { color: 0xc0b49a },
  drystoneDark: { color: 0x8a8272 },
  bronze: { color: 0xd29c3c },
  verdigris: { color: 0x58b39c },
  copper: { color: 0xc4703f },
  wood: { color: 0x8f7355 },
  woodDark: { color: 0x54402f },
  basalt: { color: 0x5d6272 },
  obsidian: { color: 0x241f30 },
  limestone: { color: 0xddd5c0 },
  plaster: { color: 0xefe6cf },
  clothRed: { color: 0xcf4330 },
  clothBlue: { color: 0x2f73c0 },
  clothGold: { color: 0xe8ad2c },
  clothWhite: { color: 0xf4eede },
  glowAmber: { color: 0xffb04a, emissive: 0xff8a1e },
  glowTeal: { color: 0x86ece0, emissive: 0x2fc9c0 },
  glowWhite: { color: 0xf4fbff, emissive: 0xcdeeff },
  tile: { color: 0x2b918f },
  glowOchre: { color: 0xeec67c, emissive: 0xd9a441 },
  shadow: { color: 0x17171d },
  sandstone: { color: 0xb9946a },
};

/** Draw order of the returned meshes (stable, so materials can be cached by index). */
export const STRUCTURE_MATERIALS = Object.keys(STRUCTURE_PALETTE) as StructureMaterial[];

/** Materials drawn as coursed masonry (per-block colour jitter). */
const MASONRY: Partial<Record<StructureMaterial, { course: number; block: number; jitter: number }>> = {
  drystone: { course: 0.56, block: 1.15, jitter: 0.1 },
  drystoneDark: { course: 0.56, block: 1.15, jitter: 0.09 },
};
/** Per-part tint strength by material family. */
const tintStrength = (m: StructureMaterial): number => {
  if (m === 'shadow' || m.startsWith('glow')) return 0.02;
  if (m.startsWith('cloth')) return 0.05;
  if (m === 'bronze' || m === 'copper' || m === 'verdigris') return 0.07;
  return 0.085;
};

// ---------------------------------------------------------------------------
// Triangle soup
// ---------------------------------------------------------------------------

interface Soup {
  /** 9 numbers per triangle, in the part's local frame (base centre at the origin). */
  p: number[];
  /** Per triangle: block id (drives masonry jitter). */
  b: number[];
  /** Per triangle: shade multiplier (inner faces of bells and domes are darker). */
  k: number[];
}

const newSoup = (): Soup => ({ p: [], b: [], k: [] });

type V = readonly [number, number, number];

/** Push a triangle, flipping it if needed so that its normal agrees with the outward hint (ox, oy, oz). */
const tri = (s: Soup, a: V, b: V, c: V, ox: number, oy: number, oz: number, block = 0, shade = 1): void => {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (nx * nx + ny * ny + nz * nz < 1e-14) return; // degenerate
  if (nx * ox + ny * oy + nz * oz >= 0) s.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  else s.p.push(a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2]);
  s.b.push(block);
  s.k.push(shade);
};
const quad = (s: Soup, a: V, b: V, c: V, d: V, ox: number, oy: number, oz: number, block = 0, shade = 1): void => {
  tri(s, a, b, c, ox, oy, oz, block, shade);
  tri(s, a, c, d, ox, oy, oz, block, shade);
};

const TAU = Math.PI * 2;

/** A planar rectangle from `o` along `u` (length lu) and `v` (length lv), cut into running-bond blocks. */
const coursedFace = (
  s: Soup, o: V, u: V, lu: number, v: V, lv: number, n: V, course: number, blockLen: number, faceId: number,
): void => {
  const rows = Math.max(1, Math.round(lv / course));
  const blocks = Math.max(1, Math.round(lu / blockLen));
  // A face one block wide needs no half-columns (there is nothing to stagger).
  const cols = blocks > 1 ? blocks * 2 : 1;
  const at = (i: number, j: number): V => [
    o[0] + u[0] * (lu * i) / cols + v[0] * (lv * j) / rows,
    o[1] + u[1] * (lu * i) / cols + v[1] * (lv * j) / rows,
    o[2] + u[2] * (lu * i) / cols + v[2] * (lv * j) / rows,
  ];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      // Blocks are two half-columns wide; odd rows are shifted by one half-column.
      const blockIx = cols === 1 ? 0 : Math.floor((i + (j & 1)) / 2);
      const id = faceId * 7919 + j * 131 + blockIx + 1;
      quad(s, at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1), n[0], n[1], n[2], id);
    }
  }
};

const soupBox = (sx: number, sy: number, sz: number, masonry?: { course: number; block: number }): Soup => {
  const s = newSoup();
  const hx = sx / 2, hz = sz / 2;
  if (masonry && sy > 0.2) {
    coursedFace(s, [-hx, 0, hz], [1, 0, 0], sx, [0, 1, 0], sy, [0, 0, 1], masonry.course, masonry.block, 1);
    coursedFace(s, [hx, 0, -hz], [-1, 0, 0], sx, [0, 1, 0], sy, [0, 0, -1], masonry.course, masonry.block, 2);
    coursedFace(s, [hx, 0, hz], [0, 0, -1], sz, [0, 1, 0], sy, [1, 0, 0], masonry.course, masonry.block, 3);
    coursedFace(s, [-hx, 0, -hz], [0, 0, 1], sz, [0, 1, 0], sy, [-1, 0, 0], masonry.course, masonry.block, 4);
    // Top: slabs across the short side.
    if (sx >= sz) coursedFace(s, [-hx, sy, hz], [1, 0, 0], sx, [0, 0, -1], sz, [0, 1, 0], Math.max(sz, 0.01), masonry.block * 1.3, 5);
    else coursedFace(s, [hx, sy, hz], [0, 0, -1], sz, [-1, 0, 0], sx, [0, 1, 0], Math.max(sx, 0.01), masonry.block * 1.3, 5);
    quad(s, [-hx, 0, -hz], [hx, 0, -hz], [hx, 0, hz], [-hx, 0, hz], 0, -1, 0);
    return s;
  }
  quad(s, [-hx, 0, hz], [hx, 0, hz], [hx, sy, hz], [-hx, sy, hz], 0, 0, 1, 1);
  quad(s, [hx, 0, -hz], [-hx, 0, -hz], [-hx, sy, -hz], [hx, sy, -hz], 0, 0, -1, 2);
  quad(s, [hx, 0, hz], [hx, 0, -hz], [hx, sy, -hz], [hx, sy, hz], 1, 0, 0, 3);
  quad(s, [-hx, 0, -hz], [-hx, 0, hz], [-hx, sy, hz], [-hx, sy, -hz], -1, 0, 0, 4);
  quad(s, [-hx, sy, hz], [hx, sy, hz], [hx, sy, -hz], [-hx, sy, -hz], 0, 1, 0, 5);
  quad(s, [-hx, 0, -hz], [hx, 0, -hz], [hx, 0, hz], [-hx, 0, hz], 0, -1, 0, 6);
  return s;
};

/** Upright (possibly elliptical, possibly tapered) cylinder. taper 0 gives a cone. */
const soupCylinder = (
  sx: number, sy: number, sz: number, taper: number, segments: number, masonry?: { course: number; block: number },
): Soup => {
  const s = newSoup();
  const rx = sx / 2, rz = sz / 2;
  const t = Math.max(0, taper);
  let n = Math.max(3, Math.round(segments));
  let rows = 1;
  let bond = false;
  if (masonry && sy > 0.2) {
    rows = Math.min(14, Math.max(1, Math.round(sy / masonry.course)));
    bond = true;
    n *= 2;
  }
  const ring = (j: number, i: number): V => {
    const f = j / rows;
    const k = 1 + (t - 1) * f;
    const a = (i / n) * TAU;
    return [Math.cos(a) * rx * k, sy * f, Math.sin(a) * rz * k];
  };
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < n; i++) {
      const am = ((i + 0.5) / n) * TAU;
      const block = bond ? j * 131 + Math.floor((i + (j & 1)) / 2) % (n / 2) + 1 : i + 1;
      const a = ring(j, i), b = ring(j, i + 1), c = ring(j + 1, i + 1), d = ring(j + 1, i);
      if (t === 0 && j === rows - 1) tri(s, a, b, [0, sy, 0], Math.cos(am), 0.2, Math.sin(am), block);
      else quad(s, a, b, c, d, Math.cos(am), 0, Math.sin(am), block);
    }
  }
  for (let i = 0; i < n; i++) {
    if (t > 0) tri(s, [0, sy, 0], ring(rows, i), ring(rows, i + 1), 0, 1, 0, 9001);
    tri(s, [0, 0, 0], ring(0, i), ring(0, i + 1), 0, -1, 0, 9002);
  }
  return s;
};

const soupSphere = (sx: number, sy: number, sz: number, segments: number): Soup => {
  const s = newSoup();
  const n = Math.max(4, Math.round(segments));
  const rings = Math.max(3, Math.round(n / 2));
  const rx = sx / 2, ry = sy / 2, rz = sz / 2;
  const at = (j: number, i: number): V => {
    const lat = -Math.PI / 2 + (j / rings) * Math.PI;
    const a = (i / n) * TAU;
    return [Math.cos(a) * Math.cos(lat) * rx, ry + Math.sin(lat) * ry, Math.sin(a) * Math.cos(lat) * rz];
  };
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < n; i++) {
      const a = at(j, i), b = at(j, i + 1), c = at(j + 1, i + 1), d = at(j + 1, i);
      const mx = (a[0] + c[0]) / 2, my = (a[1] + c[1]) / 2 - ry, mz = (a[2] + c[2]) / 2;
      if (j === 0) tri(s, a, c, d, mx, my, mz, i + 1);
      else if (j === rings - 1) tri(s, a, b, d, mx, my, mz, i + 1);
      else quad(s, a, b, c, d, mx, my, mz, i + 1);
    }
  }
  return s;
};

const soupDome = (sx: number, sy: number, sz: number, segments: number): Soup => {
  const s = newSoup();
  const n = Math.max(4, Math.round(segments));
  const rings = Math.max(3, Math.round(n / 3));
  const rx = sx / 2, rz = sz / 2;
  const shell = (scale: number, yScale: number): ((j: number, i: number) => V) => (j, i) => {
    const lat = (j / rings) * (Math.PI / 2);
    const a = (i / n) * TAU;
    return [Math.cos(a) * Math.cos(lat) * rx * scale, Math.sin(lat) * sy * yScale, Math.sin(a) * Math.cos(lat) * rz * scale];
  };
  const outer = shell(1, 1);
  const inner = shell(0.9, 0.9);
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < n; i++) {
      const am = ((i + 0.5) / n) * TAU;
      const ox = Math.cos(am), oz = Math.sin(am);
      const a = outer(j, i), b = outer(j, i + 1), c = outer(j + 1, i + 1), d = outer(j + 1, i);
      const ia = inner(j, i), ib = inner(j, i + 1), ic = inner(j + 1, i + 1), id = inner(j + 1, i);
      if (j === rings - 1) {
        tri(s, a, b, d, ox, 2, oz, i + 1);
        tri(s, ia, ib, id, -ox, -2, -oz, i + 1, 0.42);
      } else {
        quad(s, a, b, c, d, ox, 0.6, oz, i + 1);
        quad(s, ia, ib, ic, id, -ox, -0.6, -oz, i + 1, 0.42);
      }
      if (j === 0) quad(s, ia, ib, b, a, 0, -1, 0, i + 1, 0.6);
    }
  }
  return s;
};

const soupTorus = (sx: number, sy: number, sz: number, segments: number): Soup => {
  const s = newSoup();
  const n = Math.max(5, Math.round(segments));
  const m = Math.max(4, Math.min(8, Math.round(n / 2)));
  const tube = sy / 2;
  const mx = Math.max(sx / 2 - tube, 0.001), mz = Math.max(sz / 2 - tube, 0.001);
  const at = (i: number, k: number): V => {
    const a = (i / n) * TAU;
    const b = (k / m) * TAU;
    const r = Math.cos(b) * tube;
    return [Math.cos(a) * (mx + r), tube + Math.sin(b) * tube, Math.sin(a) * (mz + r)];
  };
  for (let i = 0; i < n; i++) {
    const am = ((i + 0.5) / n) * TAU;
    for (let k = 0; k < m; k++) {
      const bm = ((k + 0.5) / m) * TAU;
      quad(s, at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k + 1),
        Math.cos(am) * Math.cos(bm), Math.sin(bm), Math.sin(am) * Math.cos(bm), i + 1);
    }
  }
  return s;
};

/** Bell profile: [radius, height] in units of (lip radius, bell height), from the lip up to the crown. */
const BELL_PROFILE: readonly (readonly [number, number])[] = [
  [1.0, 0.0], [0.93, 0.045], [0.8, 0.13], [0.69, 0.27], [0.62, 0.46], [0.58, 0.66], [0.53, 0.8], [0.42, 0.9], [0.22, 0.97], [0, 1],
];

const soupBell = (sx: number, sy: number, sz: number, segments: number): Soup => {
  const s = newSoup();
  const n = Math.max(5, Math.round(segments));
  const rx = sx / 2, rz = sz / 2;
  const P = BELL_PROFILE;
  const wall = 0.86;
  const at = (j: number, i: number, k: number): V => {
    const a = (i / n) * TAU;
    return [Math.cos(a) * P[j][0] * rx * k, P[j][1] * sy * (k < 1 ? 0.94 : 1), Math.sin(a) * P[j][0] * rz * k];
  };
  for (let i = 0; i < n; i++) {
    const am = ((i + 0.5) / n) * TAU;
    const ox = Math.cos(am), oz = Math.sin(am);
    for (let j = 0; j < P.length - 1; j++) {
      const a = at(j, i, 1), b = at(j, i + 1, 1), c = at(j + 1, i + 1, 1), d = at(j + 1, i, 1);
      const up = j >= P.length - 3 ? 2 : 0.25;
      if (j === P.length - 2) tri(s, a, b, d, ox, up, oz, i + 1);
      else quad(s, a, b, c, d, ox, up, oz, i + 1);
      // Inner wall (seen from underneath).
      const ia = at(j, i, wall), ib = at(j, i + 1, wall), ic = at(j + 1, i + 1, wall), id = at(j + 1, i, wall);
      if (j === P.length - 2) tri(s, ia, ib, id, -ox, -up, -oz, i + 1, 0.4);
      else quad(s, ia, ib, ic, id, -ox, -up, -oz, i + 1, 0.4);
    }
    // Lip thickness.
    quad(s, at(0, i, wall), at(0, i + 1, wall), at(0, i + 1, 1), at(0, i, 1), 0, -1, 0, i + 1, 0.7);
  }
  return s;
};

const soupPrism = (sx: number, sy: number, sz: number): Soup => {
  const s = newSoup();
  const hx = sx / 2, hz = sz / 2;
  const a0: V = [-hx, 0, -hz], b0: V = [hx, 0, -hz], c0: V = [0, sy, -hz];
  const a1: V = [-hx, 0, hz], b1: V = [hx, 0, hz], c1: V = [0, sy, hz];
  tri(s, a1, b1, c1, 0, 0, 1, 1);
  tri(s, a0, b0, c0, 0, 0, -1, 2);
  quad(s, a0, b0, b1, a1, 0, -1, 0, 3);
  quad(s, b0, c0, c1, b1, 1, 0.5, 0, 4);
  quad(s, c0, a0, a1, c1, -1, 0.5, 0, 5);
  return s;
};

const soupRing = (sx: number, sy: number, sz: number, inner: number, segments: number): Soup => {
  const s = newSoup();
  const n = Math.max(5, Math.round(segments));
  const k = Math.min(0.98, Math.max(0, inner));
  const rx = sx / 2, rz = sz / 2;
  const at = (i: number, f: number, y: number): V => {
    const a = (i / n) * TAU;
    return [Math.cos(a) * rx * f, y, Math.sin(a) * rz * f];
  };
  for (let i = 0; i < n; i++) {
    const am = ((i + 0.5) / n) * TAU;
    const ox = Math.cos(am), oz = Math.sin(am);
    quad(s, at(i, 1, 0), at(i + 1, 1, 0), at(i + 1, 1, sy), at(i, 1, sy), ox, 0, oz, i + 1);
    if (k > 0) {
      quad(s, at(i, k, 0), at(i + 1, k, 0), at(i + 1, k, sy), at(i, k, sy), -ox, 0, -oz, i + 1, 0.7);
      quad(s, at(i, k, sy), at(i + 1, k, sy), at(i + 1, 1, sy), at(i, 1, sy), 0, 1, 0, i + 1);
      quad(s, at(i, k, 0), at(i + 1, k, 0), at(i + 1, 1, 0), at(i, 1, 0), 0, -1, 0, i + 1);
    } else {
      tri(s, [0, sy, 0], at(i, 1, sy), at(i + 1, 1, sy), 0, 1, 0, i + 1);
      tri(s, [0, 0, 0], at(i, 1, 0), at(i + 1, 1, 0), 0, -1, 0, i + 1);
    }
  }
  return s;
};

const soupArch = (sx: number, sy: number, sz: number, inner: number, segments: number): Soup => {
  const s = newSoup();
  const n = Math.max(2, Math.round(segments));
  const k = Math.min(0.97, Math.max(0, inner));
  const hx = sx / 2, hz = sz / 2;
  const at = (i: number, f: number, z: number): V => {
    const a = (i / n) * Math.PI;
    return [Math.cos(a) * hx * f, Math.sin(a) * sy * f, z];
  };
  for (let i = 0; i < n; i++) {
    const am = ((i + 0.5) / n) * Math.PI;
    const ox = Math.cos(am), oy = Math.sin(am);
    const block = i + 1;
    quad(s, at(i, 1, -hz), at(i + 1, 1, -hz), at(i + 1, 1, hz), at(i, 1, hz), ox, oy, 0, block);
    if (k > 0) {
      quad(s, at(i, k, -hz), at(i + 1, k, -hz), at(i + 1, k, hz), at(i, k, hz), -ox, -oy, 0, block, 0.62);
      quad(s, at(i, k, hz), at(i + 1, k, hz), at(i + 1, 1, hz), at(i, 1, hz), 0, 0, 1, block);
      quad(s, at(i, k, -hz), at(i + 1, k, -hz), at(i + 1, 1, -hz), at(i, 1, -hz), 0, 0, -1, block);
    } else {
      tri(s, [0, 0, hz], at(i, 1, hz), at(i + 1, 1, hz), 0, 0, 1, block);
      tri(s, [0, 0, -hz], at(i, 1, -hz), at(i + 1, 1, -hz), 0, 0, -1, block);
    }
  }
  // Feet (or the flat underside of a solid half-disc).
  if (k > 0) {
    quad(s, at(0, k, -hz), at(0, 1, -hz), at(0, 1, hz), at(0, k, hz), 0, -1, 0, 1);
    quad(s, at(n, k, -hz), at(n, 1, -hz), at(n, 1, hz), at(n, k, hz), 0, -1, 0, n);
  } else {
    quad(s, [-hx, 0, -hz], [hx, 0, -hz], [hx, 0, hz], [-hx, 0, hz], 0, -1, 0, 1);
  }
  return s;
};

/** Build the local-space triangle soup for a part (real dimensions, base centre at the origin). */
const soupForPart = (part: Pick<StructurePart, 'shape' | 'sx' | 'sy' | 'sz' | 'segments' | 'taper' | 'inner' | 'mat'>): Soup => {
  const seg = part.segments ?? 12;
  const masonry = MASONRY[part.mat];
  switch (part.shape) {
    case 'box': return soupBox(part.sx, part.sy, part.sz, masonry);
    case 'cylinder': return soupCylinder(part.sx, part.sy, part.sz, part.taper ?? 1, seg, masonry);
    case 'cone': return soupCylinder(part.sx, part.sy, part.sz, 0, seg, masonry);
    case 'sphere': return soupSphere(part.sx, part.sy, part.sz, seg);
    case 'dome': return soupDome(part.sx, part.sy, part.sz, seg);
    case 'torus': return soupTorus(part.sx, part.sy, part.sz, seg);
    case 'bell': return soupBell(part.sx, part.sy, part.sz, seg);
    case 'prism': return soupPrism(part.sx, part.sy, part.sz);
    case 'ring': return soupRing(part.sx, part.sy, part.sz, part.inner ?? 0.7, seg);
    case 'arch': return soupArch(part.sx, part.sy, part.sz, part.inner ?? 0.7, part.segments ?? 8);
  }
};

// ---------------------------------------------------------------------------
// Public geometry builders (one per shape)
// ---------------------------------------------------------------------------

const soupToGeometry = (s: Soup): THREE.BufferGeometry => {
  const pos = new Float32Array(s.p);
  const nor = new Float32Array(s.p.length);
  for (let i = 0; i < pos.length; i += 9) {
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2];
    const vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (let k = 0; k < 9; k += 3) { nor[i + k] = nx; nor[i + k + 1] = ny; nor[i + k + 2] = nz; }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
};

/** Options shared by the per-shape geometry builders. Sizes default to a unit box (base centre at the origin). */
export interface ShapeGeometryOptions {
  sx?: number; sy?: number; sz?: number;
  segments?: number;
  taper?: number;
  inner?: number;
}

/**
 * Non-indexed, flat-shaded geometry (position + normal) for one shape, base centre at the origin.
 * Useful outside structures too (e.g. the 'bellSmall' prop can reuse the bell).
 */
export function buildShapeGeometry(shape: PartShape, o: ShapeGeometryOptions = {}): THREE.BufferGeometry {
  return soupToGeometry(soupForPart({
    shape, sx: o.sx ?? 1, sy: o.sy ?? 1, sz: o.sz ?? 1, segments: o.segments, taper: o.taper, inner: o.inner, mat: 'bronze',
  }));
}
export const buildBoxGeometry = (o?: ShapeGeometryOptions): THREE.BufferGeometry => buildShapeGeometry('box', o);
export const buildCylinderGeometry = (o?: ShapeGeometryOptions): THREE.BufferGeometry => buildShapeGeometry('cylinder', o);
export const buildConeGeometry = (o?: ShapeGeometryOptions): THREE.BufferGeometry => buildShapeGeometry('cone', o);
export const buildSphereGeometry = (o?: ShapeGeometryOptions): THREE.BufferGeometry => buildShapeGeometry('sphere', o);
/** Hemisphere: base circle at y = 0, apex at y = sy; has an inner shell. */
export const buildDomeGeometry = (o?: ShapeGeometryOptions): THREE.BufferGeometry => buildShapeGeometry('dome', o);
export const buildTorusGeometry = (o?: ShapeGeometryOptions): THREE.BufferGeometry => buildShapeGeometry('torus', o);
/** Lathe profile with a flared lip; the open mouth is the base. */
export const buildBellGeometry = (o?: ShapeGeometryOptions): THREE.BufferGeometry => buildShapeGeometry('bell', o);
/** Triangular prism: triangle in XY, extruded along Z. */
export const buildPrismGeometry = (o?: ShapeGeometryOptions): THREE.BufferGeometry => buildShapeGeometry('prism', o);
/** Flat annulus around the Y axis. */
export const buildRingGeometry = (o?: ShapeGeometryOptions): THREE.BufferGeometry => buildShapeGeometry('ring', o);
/** Half-ring standing in the XY plane. */
export const buildArchGeometry = (o?: ShapeGeometryOptions): THREE.BufferGeometry => buildShapeGeometry('arch', o);

export const SHAPE_GEOMETRY_BUILDERS: Record<PartShape, (o?: ShapeGeometryOptions) => THREE.BufferGeometry> = {
  box: buildBoxGeometry,
  cylinder: buildCylinderGeometry,
  cone: buildConeGeometry,
  sphere: buildSphereGeometry,
  dome: buildDomeGeometry,
  torus: buildTorusGeometry,
  bell: buildBellGeometry,
  prism: buildPrismGeometry,
  ring: buildRingGeometry,
  arch: buildArchGeometry,
};

// ---------------------------------------------------------------------------
// Merged, coloured structure meshes
// ---------------------------------------------------------------------------

const hashU = (n: number): number => {
  n = (n ^ 61) ^ (n >>> 16);
  n = Math.imul(n, 9);
  n ^= n >>> 4;
  n = Math.imul(n, 0x27d4eb2d);
  n ^= n >>> 15;
  return (n >>> 0) / 4294967296;
};

const smooth01 = (x: number): number => {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
};

class Bucket {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
}

/** Height above the ground over which the fake ambient occlusion fades out. */
const AO_HEIGHT = 1.6;
const AO_MIN = 0.56;

const appendPart = (bucket: Bucket, part: StructurePart, groundY: number, base: THREE.Color, partIndex: number): void => {
  const soup = soupForPart(part);
  const seed = (part.seed ?? partIndex * 2654435761) | 0;
  const mat = part.mat;
  const masonry = MASONRY[mat];
  const tint = tintStrength(mat);

  // Per-part tint: value and a little warm/cool drift.
  const tv = 1 + (hashU(seed) - 0.5) * 2 * tint;
  const warm = (hashU(seed + 17) - 0.5) * tint * 0.9;
  const pr = base.r * tv * (1 + warm), pg = base.g * tv, pb = base.b * tv * (1 - warm);
  const glow = mat.startsWith('glow');
  const gradLo = glow ? 0.92 : mat === 'shadow' ? 1 : 0.76;
  const gradHi = glow ? 1.04 : mat === 'shadow' ? 1 : 1.07;

  const cy = Math.cos(part.yaw), sy = Math.sin(part.yaw);
  const pitch = part.pitch ?? 0, roll = part.roll ?? 0;
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const invH = part.sy > 1e-6 ? 1 / part.sy : 0;

  const p = soup.p;
  const w = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let t = 0, i = 0; i < p.length; i += 9, t++) {
    let lum = soup.k[t];
    if (masonry) lum *= 1 + (hashU(seed + soup.b[t] * 7919) - 0.5) * 2 * masonry.jitter;
    for (let v = 0; v < 3; v++) {
      const lx = p[i + v * 3], ly = p[i + v * 3 + 1], lz = p[i + v * 3 + 2];
      // Rz(roll)
      const x1 = lx * cr - ly * sr, y1 = lx * sr + ly * cr;
      // Rx(pitch)
      const y2 = y1 * cp - lz * sp, z2 = y1 * sp + lz * cp;
      // Ry(yaw) + translation
      const wx = part.x + x1 * cy + z2 * sy;
      const wy = part.y + y2;
      const wz = part.z - x1 * sy + z2 * cy;
      w[v * 3] = wx; w[v * 3 + 1] = wy; w[v * 3 + 2] = wz;

      // Vertical gradient within the part: darker and more saturated toward the base.
      const g = Math.pow(Math.min(1, Math.max(0, ly * invH)), 0.8);
      const shade = gradLo + (gradHi - gradLo) * g;
      const ao = glow ? 1 : AO_MIN + (1 - AO_MIN) * smooth01((wy - groundY) / AO_HEIGHT);
      const f = lum * shade * ao;
      let r = pr * f, gg = pg * f, b = pb * f;
      // Saturation: push away from the grey value near the base, toward it near the top.
      const sat = glow ? 1 : 1.22 - 0.26 * g;
      const grey = r * 0.3 + gg * 0.55 + b * 0.15;
      r = grey + (r - grey) * sat; gg = grey + (gg - grey) * sat; b = grey + (b - grey) * sat;
      bucket.col.push(r < 0 ? 0 : r > 1 ? 1 : r, gg < 0 ? 0 : gg > 1 ? 1 : gg, b < 0 ? 0 : b > 1 ? 1 : b);
    }
    const ux = w[3] - w[0], uy = w[4] - w[1], uz = w[5] - w[2];
    const vx = w[6] - w[0], vy = w[7] - w[1], vz = w[8] - w[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (let v = 0; v < 9; v++) bucket.pos.push(w[v]);
    bucket.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  }
};

/**
 * Merge every part of every structure into one geometry per material.
 * Geometries are non-indexed and flat-shaded, in world space, with `position`, `normal`
 * and `color` (final linear albedo) attributes. Materials with no parts are omitted.
 */
export function buildStructureMeshes(structures: Structure[]): { material: StructureMaterial; geometry: THREE.BufferGeometry }[] {
  const buckets = new Map<StructureMaterial, Bucket>();
  const colors = new Map<StructureMaterial, THREE.Color>();
  let index = 0;
  for (const st of structures) {
    for (const part of st.parts) {
      index++;
      if (!(part.sx > 0) || !(part.sy > 0) || !(part.sz > 0)) continue;
      let bucket = buckets.get(part.mat);
      if (!bucket) {
        bucket = new Bucket();
        buckets.set(part.mat, bucket);
        colors.set(part.mat, new THREE.Color(STRUCTURE_PALETTE[part.mat].color));
      }
      appendPart(bucket, part, part.ground ?? st.y, colors.get(part.mat)!, index);
    }
  }
  const out: { material: StructureMaterial; geometry: THREE.BufferGeometry }[] = [];
  for (const material of STRUCTURE_MATERIALS) {
    const bucket = buckets.get(material);
    if (!bucket || bucket.pos.length === 0) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bucket.pos), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(bucket.nor), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(bucket.col), 3));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    out.push({ material, geometry });
  }
  return out;
}
