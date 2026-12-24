// Geometry helpers for mesh effects. Every geometry carries position, normal, uv and
// `aMask` (1 at the source of the effect, 0 at the tips that erode first).
//
// Conventions: directional shapes point along +Z (so `meshEffect({ direction })` aims them);
// flat shapes (ring, disc, swirl, quad) lie in the XY plane with their normal on +Z, except
// the crescent, which lies in XZ and bulges toward +Z (a horizontal slash flying forward).
// Radii and lengths are 1 unless noted: size them with the effect's scale.

import * as THREE from 'three';
import { hash3i, noise3 } from '../../core/math';

const TAU = Math.PI * 2;

const finish = (pos: number[], nrm: number[] | null, uv: number[], mask: number[], idx: number[] | null): THREE.BufferGeometry => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('aMask', new THREE.BufferAttribute(new Float32Array(mask), 1));
  if (idx) g.setIndex(idx);
  if (nrm) g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nrm), 3));
  else g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
};

/** Add an all-ones aMask to a geometry that lacks one (so any BufferGeometry works with the uber-shader). */
export const ensureMask = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
  if (!g.getAttribute('aMask')) {
    const n = g.getAttribute('position').count;
    g.setAttribute('aMask', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
  }
  return g;
};

/** Surface of revolution about Z. `profile(t)` returns [radius, z] for t in 0..1; `maskAt(t)` the vertex mask. */
const lathe = (
  profile: (t: number) => readonly [number, number], maskAt: (t: number) => number,
  rings: number, radial: number,
): THREE.BufferGeometry => {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  const eps = 1e-3;
  for (let j = 0; j <= rings; j++) {
    const t = j / rings;
    const [r, z] = profile(t);
    const [r0, z0] = profile(Math.max(0, t - eps));
    const [r1, z1] = profile(Math.min(1, t + eps));
    // profile tangent (dr, dz) → outward normal (dz, -dr)
    let nr = z1 - z0, nz = -(r1 - r0);
    // which way is "outward" depends on the direction z runs
    if (nr < 0) { nr = -nr; nz = -nz; }
    const nl = Math.hypot(nr, nz) || 1;
    nr /= nl; nz /= nl;
    for (let i = 0; i <= radial; i++) {
      const a = (i / radial) * TAU;
      const c = Math.cos(a), s = Math.sin(a);
      pos.push(c * r, s * r, z);
      nrm.push(c * nr, s * nr, nz);
      uv.push(i / radial, t);
      mask.push(maskAt(t));
    }
  }
  const w = radial + 1;
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < radial; i++) {
      const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  return finish(pos, nrm, uv, mask, idx);
};

/** Unit icosphere with smooth radial normals. detail 2 = 320 triangles, 3 = 1280. */
export const sphereGeometry = (detail = 3): THREE.BufferGeometry => {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position');
  const n = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const l = Math.hypot(x, y, z) || 1;
    n[i * 3] = x / l; n[i * 3 + 1] = y / l; n[i * 3 + 2] = z / l;
  }
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  ensureMask(g);
  g.computeBoundingSphere();
  return g;
};

/** Icosphere with lumps baked in (fireball cores, water blobs, smoke heads). `amount` is the radial variation (0–1). */
export const displacedSphereGeometry = (detail = 3, amount = 0.25, seed = 1): THREE.BufferGeometry => {
  const g = sphereGeometry(detail);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const d = 1 + amount * (noise3(x * 1.6, y * 1.6, z * 1.6, seed) * 0.7 + noise3(x * 3.7, y * 3.7, z * 3.7, seed + 7) * 0.3);
    p.setXYZ(i, x * d, y * d, z * d);
  }
  p.needsUpdate = true;
  g.computeBoundingSphere();
  return g;
};

/** Teardrop: rounded nose at +Z (z = 1), widest near z = 0.2, tapering to a tail tip at z = −`tail`. Mask 1 at the nose → 0 at the tail. */
export const teardropGeometry = (tail = 2.2, radial = 20, rings = 16): THREE.BufferGeometry =>
  lathe(
    (t) => [Math.sin(Math.PI * Math.sqrt(t)), 1 - t * (1 + tail)],
    (t) => 1 - Math.pow(t, 1.2),
    rings, radial,
  );

/** Open cone: apex at the origin (the source), opening along +Z to radius 1 at z = 1. `bulge` < 1 swells the sides. Mask 1 at the apex → 0 at the mouth. */
export const coneGeometry = (bulge = 0.75, radial = 20, rings = 12): THREE.BufferGeometry =>
  lathe((t) => [Math.pow(t, bulge), t], (t) => 1 - t, rings, radial);

/** Open cylinder of radius 1 from z = 0 to z = 1. Mask 1 throughout (use fadeUV for soft ends). */
export const cylinderGeometry = (radial = 24, rings = 8): THREE.BufferGeometry =>
  lathe((t) => [1, t], () => 1, rings, radial);

/** Hemisphere: rim of radius 1 in the XY plane, pole at z = 1. uv.y runs rim → pole. Mask 1. */
export const domeGeometry = (radial = 28, rings = 10): THREE.BufferGeometry =>
  lathe((t) => [Math.cos(t * Math.PI * 0.5), Math.sin(t * Math.PI * 0.5)], () => 1, rings, radial);

/**
 * Unit tube for bendable path effects (whips, streams): circle of radius 1 in XZ, y from 0 to 1.
 * Only meaningful with a path material: the vertex shader places it along 16 control points.
 */
export const tubeGeometry = (radial = 10, segments = 48): THREE.BufferGeometry => {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  for (let j = 0; j <= segments; j++) {
    const t = j / segments;
    for (let i = 0; i <= radial; i++) {
      const a = (i / radial) * TAU;
      pos.push(Math.cos(a), t, Math.sin(a));
      nrm.push(Math.cos(a), 0, Math.sin(a));
      uv.push(i / radial, t);
      mask.push(1);
    }
  }
  const w = radial + 1;
  for (let j = 0; j < segments; j++) for (let i = 0; i < radial; i++) {
    const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = finish(pos, nrm, uv, mask, idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return g;
};

/**
 * Crescent blade in the XZ plane: an arc of radius 1 spanning `arc` radians, bulging toward +Z,
 * `thickness` wide at the middle and pointed at both tips. Mask 1 on the leading (outer) edge → 0 inside and at the tips.
 */
export const crescentGeometry = (arc = 2.4, thickness = 0.42, segments = 28): THREE.BufferGeometry => {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  const rows = 4;
  for (let i = 0; i <= segments; i++) {
    const s = i / segments;
    const th = (s - 0.5) * arc;
    const tip = Math.pow(Math.sin(Math.PI * s), 0.75);
    const w = thickness * tip;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      const rad = 1 - w * (1 - v);
      pos.push(Math.sin(th) * rad, 0, Math.cos(th) * rad);
      nrm.push(0, 1, 0);
      uv.push(s, v);
      mask.push(Math.pow(v, 1.3) * Math.pow(tip, 0.6));
    }
  }
  const w = rows + 1;
  for (let i = 0; i < segments; i++) for (let r = 0; r < rows; r++) {
    const a = i * w + r, b = a + 1, c = a + w, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  return finish(pos, nrm, uv, mask, idx);
};

/** Shockwave ring: flat annulus in XY from `inner` to radius 1. uv.x around, uv.y inner → outer. Mask rises from 0 at the inner edge to 1 at the leading (outer) edge. */
export const ringGeometry = (inner = 0.7, segments = 56): THREE.BufferGeometry => {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  // soft trailing wake that builds to a crisp leading edge
  const profile = [0, 0.05, 0.16, 0.36, 0.68, 1];
  const rows = profile.length - 1;
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * TAU;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      const rad = inner + (1 - inner) * v;
      pos.push(Math.cos(a) * rad, Math.sin(a) * rad, 0);
      nrm.push(0, 0, 1);
      uv.push(i / segments, v);
      mask.push(profile[r]);
    }
  }
  const w = rows + 1;
  for (let i = 0; i < segments; i++) for (let r = 0; r < rows; r++) {
    const a = i * w + r, b = a + 1, c = a + w, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  return finish(pos, nrm, uv, mask, idx);
};

/** Flat disc of radius 1 in XY. uv.x around, uv.y centre → edge. Mask 1 at the centre → 0 at the edge. */
export const discGeometry = (segments = 40): THREE.BufferGeometry => {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  const rows = 4;
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * TAU;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      pos.push(Math.cos(a) * v, Math.sin(a) * v, 0);
      nrm.push(0, 0, 1);
      uv.push(i / segments, v);
      mask.push(1 - v * v);
    }
  }
  const w = rows + 1;
  for (let i = 0; i < segments; i++) for (let r = 0; r < rows; r++) {
    const a = i * w + r, b = a + 1, c = a + w, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  return finish(pos, nrm, uv, mask, idx);
};

/** Square card in XY, corners at ±1. Mask 1. */
export const quadGeometry = (): THREE.BufferGeometry =>
  finish([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], [0, 0, 1, 0, 1, 1, 0, 1], [1, 1, 1, 1], [0, 1, 2, 0, 2, 3]);

/**
 * Spiral bands in XY (wind lines, vortices): `arms` strips winding outward from radius 0.15 to 1 over `turns`
 * revolutions, rising to z = `lift` at the rim. uv.x runs along each arm. Mask is 1 on the centreline, 0 at the edges and ends.
 */
export const swirlGeometry = (arms = 3, turns = 0.8, width = 0.1, lift = 0, segments = 36): THREE.BufferGeometry => {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  for (let a = 0; a < arms; a++) {
    const base = pos.length / 3;
    for (let i = 0; i <= segments; i++) {
      const s = i / segments;
      const rho = 0.15 + 0.85 * s;
      const phi = (a / arms) * TAU + s * turns * TAU;
      const env = Math.pow(Math.sin(Math.PI * s), 0.7);
      const hw = width * env * (0.5 + 0.5 * rho);
      for (let r = -1; r <= 1; r++) {
        const rad = rho + r * hw;
        pos.push(Math.cos(phi) * rad, Math.sin(phi) * rad, s * lift);
        nrm.push(0, 0, 1);
        uv.push(s, r * 0.5 + 0.5);
        mask.push(r === 0 ? Math.pow(env, 0.5) : 0);
      }
    }
    for (let i = 0; i < segments; i++) for (let r = 0; r < 2; r++) {
      const p = base + i * 3 + r, q = p + 1, c = p + 3, d = c + 1;
      idx.push(p, c, q, q, c, d);
    }
  }
  return finish(pos, nrm, uv, mask, idx);
};

/** Push a flat-shaded triangle. */
const tri = (pos: number[], nrm: number[], uv: number[], mask: number[], a: number[], b: number[], c: number[]): void => {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  nx /= l; ny /= l; nz /= l;
  for (const p of [a, b, c]) {
    pos.push(p[0], p[1], p[2]);
    nrm.push(nx, ny, nz);
    uv.push(Math.atan2(p[1], p[0]) / TAU + 0.5, p[2]);
    mask.push(1);
  }
};

/** Pointed hexagonal crystal: base of radius 1 at z = 0, shoulder at z = `shoulder`, tip at z = 1. Flat facets. Mask 1. */
export const hexPrismGeometry = (shoulder = 0.7): THREE.BufferGeometry => {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [];
  const ring = (z: number, r: number): number[][] => {
    const out: number[][] = [];
    for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; out.push([Math.cos(a) * r, Math.sin(a) * r, z]); }
    return out;
  };
  const lo = ring(0, 1), hi = ring(shoulder, 0.92), tip = [0, 0, 1];
  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6;
    tri(pos, nrm, uv, mask, lo[i], lo[j], hi[j]);
    tri(pos, nrm, uv, mask, lo[i], hi[j], hi[i]);
    tri(pos, nrm, uv, mask, hi[i], hi[j], tip);
    tri(pos, nrm, uv, mask, lo[j], lo[i], [0, 0, 0]);
  }
  return finish(pos, nrm, uv, mask, null);
};

/** Raw vertices and faces of a faceted chunk (jittered icosahedron). Shared with the instanced debris. */
export const rockChunkData = (variant: number): { verts: number[][]; faces: number[][] } => {
  const t = (1 + Math.sqrt(5)) / 2;
  const base = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t],
    [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  const faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  const seed = 101 + variant * 977;
  const rnd = (i: number, k: number): number => hash3i(i, k, variant, seed) / 4294967296;
  // each variant gets its own proportions: slab, wedge, lump, splinter
  const sx = [1.0, 1.25, 0.9, 0.6][variant % 4], sy = [0.62, 0.8, 0.95, 0.55][variant % 4], sz = [0.9, 0.55, 0.85, 1.45][variant % 4];
  const verts = base.map((v, i) => {
    const l = Math.hypot(v[0], v[1], v[2]);
    const d = 0.72 + 0.5 * rnd(i, 0);
    return [(v[0] / l) * d * sx + (rnd(i, 1) - 0.5) * 0.16, (v[1] / l) * d * sy + (rnd(i, 2) - 0.5) * 0.16, (v[2] / l) * d * sz + (rnd(i, 3) - 0.5) * 0.16];
  });
  return { verts, faces };
};

/** A faceted rock / ice chunk of roughly unit radius. Four variants (0–3). Flat facets, mask 1. */
export const rockChunkGeometry = (variant = 0): THREE.BufferGeometry => {
  const { verts, faces } = rockChunkData(variant);
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [];
  for (const f of faces) tri(pos, nrm, uv, mask, verts[f[0]], verts[f[1]], verts[f[2]]);
  return finish(pos, nrm, uv, mask, null);
};

/** The shared geometry set owned by a Vfx instance (`vfx.geo`). Do not dispose or mutate these. */
export class VfxGeometries {
  /** Smooth unit icosphere. */
  readonly sphere = sphereGeometry(3);
  /** Cheaper unit icosphere for small or numerous effects. */
  readonly sphereLow = sphereGeometry(2);
  /** Lumpy icosphere (fire cores, water blobs). */
  readonly blob = displacedSphereGeometry(3, 0.28, 3);
  /** Nose at +Z, tail to −Z. */
  readonly teardrop = teardropGeometry();
  /** Apex at the origin, opening along +Z. */
  readonly cone = coneGeometry();
  /** Open cylinder along +Z. */
  readonly cylinder = cylinderGeometry();
  /** Hemisphere, pole at +Z. */
  readonly dome = domeGeometry();
  /** Bendable tube for path effects. */
  readonly tube = tubeGeometry();
  /** Slash blade in XZ, bulging toward +Z. */
  readonly crescent = crescentGeometry();
  /** Shockwave annulus in XY. */
  readonly ring = ringGeometry(0.72);
  /** Thin annulus in XY (pulses). */
  readonly ringThin = ringGeometry(0.86);
  /** Disc in XY. */
  readonly disc = discGeometry();
  /** Card in XY. */
  readonly quad = quadGeometry();
  /** Three spiral wind bands in XY. */
  readonly swirl = swirlGeometry(3, 0.8, 0.1, 0);
  /** Rising spiral bands (vortex column). */
  readonly vortex = swirlGeometry(4, 1.4, 0.07, 1.2);
  /** Pointed hexagonal crystal along +Z. */
  readonly hexPrism = hexPrismGeometry();
  /** Faceted chunks, four variants. */
  readonly rocks: readonly THREE.BufferGeometry[] = [rockChunkGeometry(0), rockChunkGeometry(1), rockChunkGeometry(2), rockChunkGeometry(3)];

  dispose(): void {
    for (const v of Object.values(this)) {
      if (Array.isArray(v)) for (const g of v) (g as THREE.BufferGeometry).dispose();
      else (v as THREE.BufferGeometry).dispose();
    }
  }
}
