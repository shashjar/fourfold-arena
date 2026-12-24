// Cheap secondary motion for ponchos, coat tails, ribbons, scarves, veils and
// dangling tools: every strip is a short chain of nodes, spring-damped toward
// its rest drape under the anchoring joint and dragged by the air, so it swings
// with the body's velocity. All strips of one avatar share a single dynamic
// mesh (one draw call) whose vertices are written in world space each frame.

import * as THREE from 'three';
import type { BuiltStrip } from './looks';

interface StripRt {
  def: BuiltStrip;
  joint: THREE.Object3D;
  /** Rows including the pinned one. */
  rows: number;
  /** Node positions, velocities and last rest targets (rows × 3). */
  p: Float32Array;
  v: Float32Array;
  rest: Float32Array;
  /** First vertex in the shared buffers. */
  v0: number;
  /** First vertex of the rigid weight, or -1. */
  w0: number;
  ks: number;
  cInt: number;
  cAir: number;
  grav: number;
}

/** Capsules the cloth collides with: ax, ay, az, bx, by, bz, radius, group. */
const CAP_N = 8;
const MAX_CAPS = 5;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _side = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();

export interface ClothColliders {
  /** Joints whose world positions define the leg capsules: hip, knee, ankle per side. */
  hip: readonly [THREE.Object3D, THREE.Object3D];
  knee: readonly [THREE.Object3D, THREE.Object3D];
  ankle: readonly [THREE.Object3D, THREE.Object3D];
  /** Torso capsule ends. */
  pelvis: THREE.Object3D;
  neck: THREE.Object3D;
  legRadius: number;
  torsoRadius: number;
}

export class Cloth {
  readonly mesh: THREE.Mesh;
  private strips: StripRt[] = [];
  private pos: Float32Array;
  private nor: Float32Array;
  private posAttr: THREE.BufferAttribute;
  private norAttr: THREE.BufferAttribute;
  private caps = new Float32Array(MAX_CAPS * CAP_N);
  private capCount = 0;
  private fresh = true;
  private reach = 1;

  constructor(defs: readonly BuiltStrip[], joints: Record<string, THREE.Object3D>, material: THREE.Material) {
    let verts = 0;
    for (const def of defs) {
      const rows = def.nodes + 1;
      const s = def.stiff;
      const rt: StripRt = {
        def,
        joint: joints[def.joint],
        rows,
        p: new Float32Array(rows * 3),
        v: new Float32Array(rows * 3),
        rest: new Float32Array(rows * 3),
        v0: verts,
        w0: -1,
        ks: 26 + 420 * s * s,
        cInt: 2 + 16 * s,
        cAir: 2.6 - 1.2 * s,
        grav: 9.8 * (1 - 0.75 * s),
      };
      verts += def.nodes * 6;
      if (def.weight) {
        rt.w0 = verts;
        verts += def.weight.pos.length / 3;
      }
      this.strips.push(rt);
      this.reach = Math.max(this.reach, def.len + 0.6);
    }
    this.pos = new Float32Array(verts * 3);
    this.nor = new Float32Array(verts * 3);
    const col = new Float32Array(verts * 3);
    const c0 = new THREE.Color(), c1 = new THREE.Color();
    for (const rt of this.strips) {
      const def = rt.def;
      c0.setHex(def.color);
      c1.setHex(def.colorEnd ?? def.color);
      for (let k = 0; k < def.nodes; k++) {
        const last = k === def.nodes - 1 && def.colorEnd !== undefined;
        const c = last ? c1 : c0;
        const shade = 1 - 0.14 * (k / Math.max(1, def.nodes));
        for (let i = 0; i < 6; i++) {
          const o = (rt.v0 + k * 6 + i) * 3;
          col[o] = c.r * shade;
          col[o + 1] = c.g * shade;
          col[o + 2] = c.b * shade;
        }
      }
      if (def.weight) col.set(def.weight.col, rt.w0 * 3);
    }
    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3);
    this.norAttr = new THREE.BufferAttribute(this.nor, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.norAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('normal', this.norAttr);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4);
    this.mesh = new THREE.Mesh(geo, material);
    // Vertices are world space: keep the mesh's world matrix at identity whatever its parent does.
    this.mesh.matrixAutoUpdate = false;
    this.mesh.matrixWorldAutoUpdate = false;
    this.mesh.matrixWorld.identity();
  }

  get triangles(): number {
    return this.pos.length / 9;
  }

  /** Next update snaps every strip to its rest drape (after teleports, respawns, look changes). */
  reset(): void {
    this.fresh = true;
  }

  private setCapsule(i: number, a: THREE.Object3D, b: THREE.Object3D, r: number, group: number): void {
    const c = this.caps, o = i * CAP_N;
    const ea = a.matrixWorld.elements, eb = b.matrixWorld.elements;
    c[o] = ea[12];
    c[o + 1] = ea[13];
    c[o + 2] = ea[14];
    c[o + 3] = eb[12];
    c[o + 4] = eb[13];
    c[o + 5] = eb[14];
    c[o + 6] = r;
    c[o + 7] = group;
  }

  /**
   * Advances the simulation and rewrites the vertices. Call after the rig's world
   * matrices are current. `scale` is the avatar's world scale; `wind` is an extra
   * acceleration (apparent wind) in the mesh's space.
   */
  update(dt: number, col: ClothColliders | null, scale: number, center: THREE.Vector3, windX = 0, windY = 0, windZ = 0): void {
    if (col) {
      for (let i = 0; i < 2; i++) {
        this.setCapsule(i * 2, col.hip[i], col.knee[i], col.legRadius * scale, 1);
        this.setCapsule(i * 2 + 1, col.knee[i], col.ankle[i], col.legRadius * 0.85 * scale, 1);
      }
      this.setCapsule(4, col.pelvis, col.neck, col.torsoRadius * scale, 2);
      this.capCount = 5;
    } else {
      this.capCount = 0;
    }
    const steps = dt <= 0 ? 0 : Math.min(3, Math.max(1, Math.ceil(dt / 0.0167)));
    const h = steps > 0 ? Math.min(dt, 0.05) / steps : 0;

    for (let si = 0; si < this.strips.length; si++) {
      const rt = this.strips[si];
      const def = rt.def;
      const m = rt.joint.matrixWorld;
      _a.set(def.a[0], def.a[1], def.a[2]).applyMatrix4(m);
      _b.set(def.b[0], def.b[1], def.b[2]).applyMatrix4(m);
      _side.subVectors(_b, _a);
      const half = _side.length() * 0.5;
      if (half > 1e-6) _side.multiplyScalar(0.5 / half);
      const mx = (_a.x + _b.x) * 0.5, my = (_a.y + _b.y) * 0.5, mz = (_a.z + _b.z) * 0.5;
      _dir.set(def.dir[0], def.dir[1], def.dir[2]).transformDirection(m);
      const seg = (def.len * scale) / def.nodes;
      const p = rt.p, v = rt.v, rest = rt.rest;

      // Teleport guard.
      const jx = mx - p[0], jy = my - p[1], jz = mz - p[2];
      const snap = this.fresh || jx * jx + jy * jy + jz * jz > 9 * scale * scale;
      for (let k = 0; k < rt.rows; k++) {
        const rx = mx + _dir.x * seg * k, ry = my + _dir.y * seg * k, rz = mz + _dir.z * seg * k;
        const o = k * 3;
        if (snap) {
          p[o] = rx;
          p[o + 1] = ry;
          p[o + 2] = rz;
          v[o] = v[o + 1] = v[o + 2] = 0;
          rest[o] = rx;
          rest[o + 1] = ry;
          rest[o + 2] = rz;
        }
      }

      if (!snap && h > 0) {
        const loose = 1 - def.stiff;
        for (let s = 1; s <= steps; s++) {
          const f = s / steps;
          // Pinned row follows the anchor.
          const ax = p[0] + (mx - p[0]) * (s === steps ? 1 : f), ay = p[1] + (my - p[1]) * (s === steps ? 1 : f), az = p[2] + (mz - p[2]) * (s === steps ? 1 : f);
          p[0] = ax;
          p[1] = ay;
          p[2] = az;
          for (let k = 1; k < rt.rows; k++) {
            const o = k * 3;
            // Rest target for this substep and its velocity.
            const tx = mx + _dir.x * seg * k, ty = my + _dir.y * seg * k, tz = mz + _dir.z * seg * k;
            const px = rest[o], py = rest[o + 1], pz = rest[o + 2];
            const rx = px + (tx - px) * f, ry = py + (ty - py) * f, rz = pz + (tz - pz) * f;
            const rvx = (tx - px) / (h * steps), rvy = (ty - py) / (h * steps), rvz = (tz - pz) / (h * steps);
            const kk = rt.ks * (1 - 0.45 * loose * (k / (rt.rows - 1)));
            let vx = v[o], vy = v[o + 1], vz = v[o + 2];
            vx += h * (kk * (rx - p[o]) - rt.cInt * (vx - rvx) - rt.cAir * vx + windX * loose);
            vy += h * (kk * (ry - p[o + 1]) - rt.cInt * (vy - rvy) - rt.cAir * vy - rt.grav + windY * loose);
            vz += h * (kk * (rz - p[o + 2]) - rt.cInt * (vz - rvz) - rt.cAir * vz + windZ * loose);
            const ox = p[o], oy = p[o + 1], oz = p[o + 2];
            let nx = ox + vx * h, ny = oy + vy * h, nz = oz + vz * h;
            // Keep the segment length.
            let dx = nx - p[o - 3], dy = ny - p[o - 2], dz = nz - p[o - 1];
            let dl = Math.hypot(dx, dy, dz);
            if (dl < 1e-6) {
              dx = _dir.x;
              dy = _dir.y;
              dz = _dir.z;
              dl = 1;
            }
            const q = seg / dl;
            nx = p[o - 3] + dx * q;
            ny = p[o - 2] + dy * q;
            nz = p[o - 1] + dz * q;
            // Push out of the body.
            const caps = this.caps;
            for (let c = 0; c < this.capCount; c++) {
              const co = c * CAP_N;
              if ((def.collide & caps[co + 7]) === 0) continue;
              const ex = caps[co + 3] - caps[co], ey = caps[co + 4] - caps[co + 1], ez = caps[co + 5] - caps[co + 2];
              const el = ex * ex + ey * ey + ez * ez;
              let t = el > 1e-8 ? ((nx - caps[co]) * ex + (ny - caps[co + 1]) * ey + (nz - caps[co + 2]) * ez) / el : 0;
              t = t < 0 ? 0 : t > 1 ? 1 : t;
              const cx = caps[co] + ex * t, cy = caps[co + 1] + ey * t, cz = caps[co + 2] + ez * t;
              const qx = nx - cx, qy = ny - cy, qz = nz - cz;
              const ql = Math.hypot(qx, qy, qz);
              const r = caps[co + 6];
              if (ql < r && ql > 1e-6) {
                const push = r / ql;
                nx = cx + qx * push;
                ny = cy + qy * push;
                nz = cz + qz * push;
              }
            }
            v[o] = (nx - ox) / h;
            v[o + 1] = (ny - oy) / h;
            v[o + 2] = (nz - oz) / h;
            p[o] = nx;
            p[o + 1] = ny;
            p[o + 2] = nz;
          }
        }
        for (let k = 0; k < rt.rows; k++) {
          const o = k * 3;
          rest[o] = mx + _dir.x * seg * k;
          rest[o + 1] = my + _dir.y * seg * k;
          rest[o + 2] = mz + _dir.z * seg * k;
        }
      } else if (!snap) {
        // Frozen time: stay rigidly attached.
        const ddx = mx - p[0], ddy = my - p[1], ddz = mz - p[2];
        for (let k = 0; k < rt.rows; k++) {
          const o = k * 3;
          p[o] += ddx;
          p[o + 1] += ddy;
          p[o + 2] += ddz;
          rest[o] += ddx;
          rest[o + 1] += ddy;
          rest[o + 2] += ddz;
        }
      }

      this.writeStrip(rt, half, scale);
    }
    this.fresh = false;
    this.posAttr.needsUpdate = true;
    this.norAttr.needsUpdate = true;
    const bs = this.mesh.geometry.boundingSphere!;
    bs.center.copy(center);
    bs.radius = (this.reach + 1.4) * scale;
  }

  private writeStrip(rt: StripRt, half: number, scale: number): void {
    const def = rt.def, p = rt.p, pos = this.pos, nor = this.nor;
    const sx = _side.x, sy = _side.y, sz = _side.z;
    for (let k = 0; k < def.nodes; k++) {
      const o0 = k * 3, o1 = o0 + 3;
      const w0 = half * (1 + (def.widthEnd - 1) * (k / def.nodes));
      const w1 = half * (1 + (def.widthEnd - 1) * ((k + 1) / def.nodes));
      const lx0 = p[o0] - sx * w0, ly0 = p[o0 + 1] - sy * w0, lz0 = p[o0 + 2] - sz * w0;
      const rx0 = p[o0] + sx * w0, ry0 = p[o0 + 1] + sy * w0, rz0 = p[o0 + 2] + sz * w0;
      const lx1 = p[o1] - sx * w1, ly1 = p[o1 + 1] - sy * w1, lz1 = p[o1 + 2] - sz * w1;
      const rx1 = p[o1] + sx * w1, ry1 = p[o1 + 1] + sy * w1, rz1 = p[o1 + 2] + sz * w1;
      // Face normal of the quad.
      const ux = rx0 - lx0, uy = ry0 - ly0, uz = rz0 - lz0;
      const vx = lx1 - lx0, vy = ly1 - ly0, vz = lz1 - lz0;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl;
      ny /= nl;
      nz /= nl;
      let o = (rt.v0 + k * 6) * 3;
      pos[o] = lx0; pos[o + 1] = ly0; pos[o + 2] = lz0;
      pos[o + 3] = rx0; pos[o + 4] = ry0; pos[o + 5] = rz0;
      pos[o + 6] = rx1; pos[o + 7] = ry1; pos[o + 8] = rz1;
      pos[o + 9] = lx0; pos[o + 10] = ly0; pos[o + 11] = lz0;
      pos[o + 12] = rx1; pos[o + 13] = ry1; pos[o + 14] = rz1;
      pos[o + 15] = lx1; pos[o + 16] = ly1; pos[o + 17] = lz1;
      for (let i = 0; i < 6; i++, o += 3) {
        nor[o] = nx;
        nor[o + 1] = ny;
        nor[o + 2] = nz;
      }
    }
    if (rt.w0 >= 0 && def.weight) {
      // Rigid weight: hangs along the last segment.
      const e = (rt.rows - 1) * 3;
      _y.set(p[e - 3] - p[e], p[e - 2] - p[e + 1], p[e - 1] - p[e + 2]);
      if (_y.lengthSq() < 1e-10) _y.set(0, 1, 0);
      _y.normalize();
      _x.set(sx, sy, sz).addScaledVector(_y, -(_y.x * sx + _y.y * sy + _y.z * sz));
      if (_x.lengthSq() < 1e-8) _x.set(1, 0, 0);
      _x.normalize();
      _z.crossVectors(_x, _y);
      const src = def.weight.pos;
      let o = rt.w0 * 3;
      for (let i = 0; i < src.length; i += 3, o += 3) {
        const lx = src[i] * scale, ly = src[i + 1] * scale, lz = src[i + 2] * scale;
        pos[o] = p[e] + _x.x * lx + _y.x * ly + _z.x * lz;
        pos[o + 1] = p[e + 1] + _x.y * lx + _y.y * ly + _z.y * lz;
        pos[o + 2] = p[e + 2] + _x.z * lx + _y.z * ly + _z.z * lz;
      }
      o = rt.w0 * 3;
      for (let i = 0; i < src.length; i += 9, o += 9) {
        const ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2];
        const vx = pos[o + 6] - pos[o], vy = pos[o + 7] - pos[o + 1], vz = pos[o + 8] - pos[o + 2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl;
        ny /= nl;
        nz /= nl;
        for (let k = 0; k < 9; k += 3) {
          nor[o + k] = nx;
          nor[o + k + 1] = ny;
          nor[o + k + 2] = nz;
        }
      }
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }
}
