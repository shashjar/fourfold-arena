// Ottoline "Nan" Brask, the Keystone: dressed masonry and great weight.
//
// Everything she calls is squared slate block laid in courses on cream mortar, with one course of
// burnt-orange brick near the top (her apron's colour) so that a wall is recognisably hers. Her
// constructs are built block by block: hits knock single stones out, damage pushes courses out of
// true, and when one goes down its blocks fall, bounce and settle as rubble.
//
// Three things here have no skin hook of their own and are driven from a watcher on the
// simulation's events instead (see `watch`): the Garden Wall guard, the stones a blocked hit
// knocks out of it, and the dust ring of her Bedrock passive.

import * as THREE from 'three';
import type { LoopHandle } from '../../../audio';
import { v3, type Vec3 } from '../../../core/math';
import type { Construct, Projectile, RemoveReason, Zone } from '../../../sim/types';
import { stylizedMaterial } from '../../materials';
import { RENDER_ORDER } from '../../shared';
import { PARTICLE_PRESETS, ensureMask, type EffectParams, type MeshEffectHandle, type ParticleDef, type ParticleEmitter, type RibbonHandle } from '../../vfx';
import {
  skinAction, skinConstruct, skinCue, skinHit, skinOwnsGuard, skinProjectile, skinStart, skinZone,
  type ActionEvent, type ActionView, type ConstructView, type EntityView, type FxCtx,
} from '../api';
import { UP, chunks, fitToEye, flashAt, puff, ring, seeded, setV, sfx, sfxLoop, stamp } from '../util';

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

const SLATE = 0x7a7f85;
const SLATE_DARK = 0x666b72;
const SLATE_WARM = 0x8a877f;
const CREAM = 0xf0e2c0;
const CHALK = 0xfff4d6;
const MORTAR = 0xd9ccae;
const TERRA = 0xb5651d;
const WET = 0x8f9295;
const WET_DARK = 0x6c6f73;

// ---------------------------------------------------------------------------
// Particles (compiled once per object: keep them at module scope)
// ---------------------------------------------------------------------------

const P = PARTICLE_PRESETS;
const DOWN: Vec3 = { x: 0, y: -1, z: 0 };
/** Cream mortar dust. */
const DUST: ParticleDef = { ...P.dust, color: CREAM, colorEnd: 0xc9bea2 };
const DUST_RING: ParticleDef = { ...P.dustRing, color: CREAM, colorEnd: 0xc9bea2 };
const DUST_FRONT: ParticleDef = { ...P.shockDust, color: CREAM, colorEnd: 0xcfc4a8 };
/** Slate chips that hop and bounce. */
const GRIT: ParticleDef = { ...P.pebbles, color: 0x8d9298, colorEnd: 0x5c6066, size: [0.035, 0.085] };
/** Chalk sifting down from a raised fist. */
const CHALK_FALL: ParticleDef = {
  shape: 'soft', count: 8, rate: 20, dir: DOWN, spread: 0.6, speed: [0.1, 0.5], life: [0.4, 0.8], size: [0.02, 0.045], sizeEnd: 1.8,
  drag: 1.5, gravity: 0.25, color: CHALK, colorEnd: CREAM, alpha: 0.75, opaque: 0.85, lit: 0.8, fadeIn: 0.05, fadeOut: 0.6,
};
/** Small stones lifting off the ground round her feet while she winds up. */
const LIFT: ParticleDef = {
  shape: 'shard', count: 8, rate: 20, dir: UP, spread: 0.3, speed: [0.5, 1.7], life: [0.35, 0.7], size: [0.03, 0.075], drag: 1, gravity: -0.1,
  spin: [3, 8], color: 0x8d9298, colorEnd: 0x6a6e73, opaque: 1, lit: 1, fadeIn: 0.05, fadeOut: 0.3, variance: 0.3,
};
/** Flecks of wet mortar. */
const SLURRY: ParticleDef = {
  ...P.splash, count: 14, rate: 40, color: 0xc2bcac, colorMid: 0xa39e92, colorEnd: 0x7f7b72, intensity: 1, opaque: 1, lit: 1, size: [0.06, 0.14], speed: [2, 5],
};
/** Faint cream motes rising off her own ground. */
const MOTE: ParticleDef = {
  shape: 'soft', count: 6, rate: 12, dir: UP, spread: 0.3, speed: [0.25, 0.7], life: [1.1, 1.9], size: [0.04, 0.08], sizeEnd: 0.4, drag: 0.5,
  gravity: -0.03, turbulence: 0.15, color: 0xfff3d2, colorEnd: CREAM, intensity: 2.2, intensityEnd: 0.8, alpha: 0.8, fadeIn: 0.2, fadeOut: 0.6,
};
/** Dust drawn in along the ground toward her while the ring is called. */
const INWARD: ParticleDef = {
  shape: 'smoke', rate: 40, dir: UP, spread: Math.PI / 2 + 0.04, spreadInner: Math.PI / 2 - 0.04, offset: [3.8, 5], speed: [-7.5, -5.5], life: [0.5, 0.7],
  size: [0.25, 0.45], sizeEnd: 1.4, color: CREAM, colorEnd: 0xcfc4a8, alpha: 0.4, opaque: 1, lit: 1, fadeIn: 0.25, fadeOut: 0.4,
};
/** Air tearing past the eye in a charge. */
const RUSH: ParticleDef = {
  shape: 'spark', rate: 34, life: [0.25, 0.45], size: [0.07, 0.12], stretch: 0.11, speed: [14, 22], spread: 0.05, jitter: 2.4, color: CHALK, intensity: 1.2,
  alpha: 0.6, fadeIn: 0.25, fadeOut: 0.45,
};

// ---------------------------------------------------------------------------
// Effect materials (parameters for the pooled mesh effects)
// ---------------------------------------------------------------------------

/** A flying brick or boulder that breaks up in the air at the end of its life. */
const BRICK_FX: EffectParams = { color: 0x9aa0a6, flat: true, lit: 1, solid: true, intensity: 1, tile: [2, 2], scroll: [0, 0], softness: 0.04, erode: -1, heat: 0, heatBias: 0.5 };
const MORTAR_WET: EffectParams = {
  color: 0xb4afa2, opaque: 1, intensity: 0.95, lit: 1, gloss: 0.55, tile: [3, 2], scroll: [0, 0.9], erode: -0.3, softness: 0.15, displace: 0.16, displaceTile: 1.3,
  displaceSpeed: 1.6, heat: 0, heatBias: 0.45, side: 'front',
};
const MORTAR_SET: EffectParams = { ...MORTAR_WET, color: 0xc9c2b0, gloss: 0.2, scroll: [0, 0], displace: 0.1, displaceSpeed: 0.2 };
const RIPPLE: EffectParams = { color: CREAM, intensity: 1.2, opaque: 0.45, tile: [10, 1], scroll: [0, 0], softness: 0.35, erode: 0.05 };
const RIB_FADE: EffectParams = { color: CHALK, intensity: 1.1, alpha: 0.5, opaque: 0.3, tile: [4, 1], scroll: [-0.35, 0], softness: 0.5, erode: 0.2 };

// ---------------------------------------------------------------------------
// Shared geometry, materials and scratch
// ---------------------------------------------------------------------------

let unitBox: THREE.BufferGeometry | null = null;
/** Unit cube centred on the origin: every block is one of these, scaled. */
const boxGeo = (): THREE.BufferGeometry => (unitBox ??= ensureMask(new THREE.BoxGeometry(1, 1, 1)));

let wedge: THREE.BufferGeometry | null = null;
/** The keystone: a block that is wider at the top than at the bottom. */
function wedgeGeo(): THREE.BufferGeometry {
  if (!wedge) {
    const g = new THREE.BoxGeometry(1, 0.9, 0.58);
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) p.setX(i, p.getX(i) * 0.58);
    p.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
    wedge = ensureMask(g);
  }
  return wedge;
}

interface Mats { stone: THREE.Material; slate: THREE.Material; dark: THREE.Material; terra: THREE.Material }
let matSet: Mats | null = null;
/** `stone` takes its colour per instance; the others are for single meshes. */
function mats(): Mats {
  return (matSet ??= {
    stone: stylizedMaterial({ color: 0xffffff, flatShading: true, rim: 0.3, name: 'ottoline.stone' }),
    slate: stylizedMaterial({ color: SLATE, flatShading: true, rim: 0.3, name: 'ottoline.slate' }),
    dark: stylizedMaterial({ color: SLATE_DARK, flatShading: true, rim: 0.3, name: 'ottoline.slateDark' }),
    terra: stylizedMaterial({ color: TERRA, flatShading: true, rim: 0.3, name: 'ottoline.terra' }),
  });
}

const tA = v3(), tB = v3(), tC = v3(), tD = v3(), tR = v3();
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _c = new THREE.Color();
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const noop = (): void => {};
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const outBack = (t: number): number => { const u = clamp01(t) - 1; return 1 + 2.70158 * u * u * u + 1.70158 * u * u; };

/** The surface a ground effect sits on: the terrain, or the level of `refY` when that is well clear of it (a deck, a pillar top). */
function floorAt(fx: FxCtx, x: number, z: number, refY: number): number {
  const g = fx.ground(x, z);
  return Math.abs(refY - g) > 0.7 ? refY : g;
}

// ---------------------------------------------------------------------------
// Rubble: loose blocks that fall, bounce, settle flat and sink away
// ---------------------------------------------------------------------------

const R_MAX = 384;
const STEP = 1 / 60;
const GRAVITY = 17;
const FADE = 0.55;
const FALL = 0, SINK = 1, SHRINK = 2;

/**
 * One instanced mesh per scene holds every loose block. It lives outside any skin's lifetime (a wall's
 * rubble outlasts the wall), so it advances itself when it is drawn, on the effects clock in fixed steps:
 * the same clock value always gives the same picture. The mesh leaves the scene whenever it is empty.
 */
class Rubble {
  private readonly mesh: THREE.InstancedMesh;
  private n = 0;
  private attached = false;
  private readonly pos = new Float32Array(R_MAX * 3);
  private readonly vel = new Float32Array(R_MAX * 3);
  private readonly ang = new Float32Array(R_MAX * 3);
  private readonly size = new Float32Array(R_MAX * 3);
  private readonly rot = new Float32Array(R_MAX * 4);
  private readonly aim = new Float32Array(R_MAX * 4);
  private readonly clock = new Float64Array(R_MAX);
  private readonly delay = new Float32Array(R_MAX);
  private readonly age = new Float32Array(R_MAX);
  private readonly life = new Float32Array(R_MAX);
  private readonly floor = new Float32Array(R_MAX);
  private readonly mode = new Uint8Array(R_MAX);
  private readonly rest = new Uint8Array(R_MAX);

  constructor(private readonly fx: FxCtx) {
    const m = this.mesh = new THREE.InstancedMesh(boxGeo(), mats().stone, R_MAX);
    m.name = 'ottoline.rubble';
    m.count = 0;
    m.frustumCulled = false;
    m.castShadow = true;
    m.receiveShadow = true;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color(1, 1, 1));   // (creates the colour buffer; must not touch the shared scratch colour)
    m.onBeforeRender = () => {
      try { this.tick(); } catch { this.clear(); }
    };
  }

  get free(): number { return R_MAX - this.n; }

  /**
   * Add a block. FALL: thrown with (vx, vy, vz), tumbling at about `spin` rad/s, gone `life` seconds after it is
   * let go. SINK: slides straight down at vy until its top is below `level`. SHRINK: its top comes down to its
   * base over `life` seconds. Nothing moves until `delay` has passed.
   */
  add(
    mode: number, x: number, y: number, z: number, q: THREE.Quaternion, sx: number, sy: number, sz: number,
    vx: number, vy: number, vz: number, spin: number, color: THREE.Color, delay: number, life: number, level = 0,
  ): void {
    if (this.n >= R_MAX) return;
    const i = this.n++, i3 = i * 3, i4 = i * 4;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.size[i3] = sx; this.size[i3 + 1] = sy; this.size[i3 + 2] = sz;
    this.rot[i4] = q.x; this.rot[i4 + 1] = q.y; this.rot[i4 + 2] = q.z; this.rot[i4 + 3] = q.w;
    if (mode === FALL && spin > 0) {
      const a = Math.random() * Math.PI * 2, c = Math.random() * 2 - 1, s = Math.sqrt(1 - c * c);
      this.ang[i3] = Math.cos(a) * s * spin; this.ang[i3 + 1] = c * spin; this.ang[i3 + 2] = Math.sin(a) * s * spin;
    } else {
      this.ang[i3] = 0; this.ang[i3 + 1] = 0; this.ang[i3 + 2] = 0;
    }
    this.clock[i] = this.fx.vfx.time;
    this.delay[i] = delay;
    this.age[i] = 0;
    this.life[i] = Math.max(0.05, life);
    this.floor[i] = mode === FALL ? this.fx.ground(x, z) : mode === SHRINK ? y - sy * 0.5 : level;
    this.mode[i] = mode;
    this.rest[i] = 0;
    const mesh = this.mesh;
    mesh.setColorAt(i, color);
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.write(i);
    mesh.count = this.n;
    mesh.instanceMatrix.needsUpdate = true;
    if (!this.attached) { this.fx.scene.add(mesh); this.attached = true; }
  }

  private clear(): void {
    this.n = 0;
    this.mesh.count = 0;
    if (this.attached) { this.mesh.removeFromParent(); this.attached = false; }
  }

  private tick(): void {
    const now = this.fx.vfx.time;
    const low = this.fx.quality === 'low';
    for (let i = this.n - 1; i >= 0; i--) {
      let c = this.clock[i];
      if (c > now + 1) c -= 256;                    // the effects clock was rebased
      let steps = Math.floor((now - c) / STEP);
      if (steps <= 0) { this.clock[i] = c; continue; }
      if (steps > 360) { c = now - 360 * STEP; steps = 360; }
      this.clock[i] = c + steps * STEP;
      if (this.mode[i] === FALL) this.floor[i] = this.fx.ground(this.pos[i * 3], this.pos[i * 3 + 2]);
      let alive = true;
      for (let s = 0; s < steps && alive; s++) alive = this.step(i, low);
      if (alive) this.write(i); else this.drop(i);
    }
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.n === 0) this.clear();
  }

  /** Half the height of block `i` as it is turned now (how far its centre is above what it rests on). */
  private support(i: number, x: number, y: number, z: number, w: number): number {
    const i3 = i * 3;
    return (Math.abs(2 * (x * y + w * z)) * this.size[i3] + Math.abs(1 - 2 * (x * x + z * z)) * this.size[i3 + 1] + Math.abs(2 * (y * z - w * x)) * this.size[i3 + 2]) * 0.5;
  }

  private step(i: number, low: boolean): boolean {
    if (this.delay[i] > 0) { this.delay[i] -= STEP; return true; }
    const i3 = i * 3, i4 = i * 4;
    const pos = this.pos, vel = this.vel, rot = this.rot;
    const age = (this.age[i] += STEP);
    const mode = this.mode[i];
    if (mode === SINK) {
      pos[i3 + 1] += vel[i3 + 1] * STEP;
      return pos[i3 + 1] + this.size[i3 + 1] * 0.5 > this.floor[i];
    }
    if (mode === SHRINK) return age < this.life[i];
    const fl = this.floor[i];
    if (this.rest[i] === 0) {
      vel[i3 + 1] -= GRAVITY * STEP;
      pos[i3] += vel[i3] * STEP; pos[i3 + 1] += vel[i3 + 1] * STEP; pos[i3 + 2] += vel[i3 + 2] * STEP;
      const ang = this.ang;
      const wx = ang[i3], wy = ang[i3 + 1], wz = ang[i3 + 2];
      const qx = rot[i4], qy = rot[i4 + 1], qz = rot[i4 + 2], qw = rot[i4 + 3];
      const h = STEP * 0.5;
      let nx = qx + h * (wx * qw + wy * qz - wz * qy);
      let ny = qy + h * (wy * qw + wz * qx - wx * qz);
      let nz = qz + h * (wz * qw + wx * qy - wy * qx);
      let nw = qw - h * (wx * qx + wy * qy + wz * qz);
      const l = Math.hypot(nx, ny, nz, nw) || 1;
      nx /= l; ny /= l; nz /= l; nw /= l;
      rot[i4] = nx; rot[i4 + 1] = ny; rot[i4 + 2] = nz; rot[i4 + 3] = nw;
      const hs = this.support(i, nx, ny, nz, nw);
      if (pos[i3 + 1] - hs <= fl) {
        pos[i3 + 1] = fl + hs;
        const vy = vel[i3 + 1];
        if (vy < -1.7) {
          // a real landing: it bounces once or twice, losing most of what it had
          vel[i3 + 1] = -vy * 0.24;
          vel[i3] *= 0.55; vel[i3 + 2] *= 0.55;
          ang[i3] *= 0.5; ang[i3 + 1] *= 0.5; ang[i3 + 2] *= 0.5;
          if (vy < -5 && (i & (low ? 7 : 3)) === 0) puff(this.fx.vfx, DUST, setV(tR, pos[i3], fl + 0.1, pos[i3 + 2]), 0.45, undefined, 0.4);
        } else {
          if (vy < 0) vel[i3 + 1] = 0;
          vel[i3] *= 0.84; vel[i3 + 2] *= 0.84;
          ang[i3] *= 0.84; ang[i3 + 1] *= 0.84; ang[i3 + 2] *= 0.84;
          if (vel[i3] * vel[i3] + vel[i3 + 2] * vel[i3 + 2] < 0.3) { this.rest[i] = 1; this.settle(i); }
        }
      }
    } else {
      // lying on the ground: it rocks over onto its nearest face and stays there
      const aim = this.aim;
      _q.set(rot[i4], rot[i4 + 1], rot[i4 + 2], rot[i4 + 3]);
      _q2.set(aim[i4], aim[i4 + 1], aim[i4 + 2], aim[i4 + 3]);
      _q.slerp(_q2, 0.2);
      rot[i4] = _q.x; rot[i4 + 1] = _q.y; rot[i4 + 2] = _q.z; rot[i4 + 3] = _q.w;
      pos[i3 + 1] = fl + this.support(i, _q.x, _q.y, _q.z, _q.w);
    }
    return age < this.life[i] + FADE;
  }

  /** Work out the orientation in which block `i` lies flat on the face it is nearest to. */
  private settle(i: number): void {
    const i4 = i * 4, rot = this.rot, aim = this.aim;
    const x = rot[i4], y = rot[i4 + 1], z = rot[i4 + 2], w = rot[i4 + 3];
    const yx = 2 * (x * y + w * z), yy = 1 - 2 * (x * x + z * z), yz = 2 * (y * z - w * x);
    const ax = Math.abs(yx), ay = Math.abs(yy), az = Math.abs(yz);
    if (ax >= ay && ax >= az) _v.set(1 - 2 * (y * y + z * z), yx, 2 * (x * z - w * y));
    else if (ay >= az) _v.set(2 * (x * y - w * z), yy, 2 * (y * z + w * x));
    else _v.set(2 * (x * z + w * y), yz, 1 - 2 * (x * x + y * y));
    if (_v.y < 0) _v.negate();
    _q2.setFromUnitVectors(_v.normalize(), Y_AXIS);
    _q.set(x, y, z, w).premultiply(_q2);
    aim[i4] = _q.x; aim[i4 + 1] = _q.y; aim[i4 + 2] = _q.z; aim[i4 + 3] = _q.w;
  }

  private write(i: number): void {
    const i3 = i * 3, i4 = i * 4, size = this.size;
    let sx = size[i3], sy = size[i3 + 1], sz = size[i3 + 2];
    let y = this.pos[i3 + 1];
    const mode = this.mode[i];
    if (mode === SHRINK) {
      const k = this.delay[i] > 0 ? 0 : Math.min(1, this.age[i] / this.life[i]);
      sy = Math.max(1e-4, sy * (1 - k));
      y = this.floor[i] + sy * 0.5;
    } else if (mode === FALL && this.age[i] > this.life[i]) {
      // spent: it sinks into the ground it lies on
      const k = Math.max(0, 1 - (this.age[i] - this.life[i]) / FADE);
      y -= (1 - k) * Math.min(sx, sy, sz) * 0.6;
      sx *= k; sy *= k; sz *= k;
    }
    _p.set(this.pos[i3], y, this.pos[i3 + 2]);
    _q.set(this.rot[i4], this.rot[i4 + 1], this.rot[i4 + 2], this.rot[i4 + 3]);
    _s.set(sx, sy, sz);
    this.mesh.setMatrixAt(i, _m.compose(_p, _q, _s));
  }

  private drop(i: number): void {
    const l = --this.n;
    if (i === l) return;
    const i3 = i * 3, l3 = l * 3, i4 = i * 4, l4 = l * 4;
    for (let k = 0; k < 3; k++) {
      this.pos[i3 + k] = this.pos[l3 + k]; this.vel[i3 + k] = this.vel[l3 + k]; this.ang[i3 + k] = this.ang[l3 + k]; this.size[i3 + k] = this.size[l3 + k];
    }
    for (let k = 0; k < 4; k++) { this.rot[i4 + k] = this.rot[l4 + k]; this.aim[i4 + k] = this.aim[l4 + k]; }
    this.clock[i] = this.clock[l]; this.delay[i] = this.delay[l]; this.age[i] = this.age[l]; this.life[i] = this.life[l];
    this.floor[i] = this.floor[l]; this.mode[i] = this.mode[l]; this.rest[i] = this.rest[l];
    const col = this.mesh.instanceColor;
    if (col) {
      const a = col.array as Float32Array;
      a[i3] = a[l3]; a[i3 + 1] = a[l3 + 1]; a[i3 + 2] = a[l3 + 2];
      col.needsUpdate = true;
    }
    this.write(i);
  }
}

const rubbles = new WeakMap<THREE.Scene, Rubble>();
function rubbleOf(fx: FxCtx): Rubble {
  let r = rubbles.get(fx.scene);
  if (!r) { r = new Rubble(fx); rubbles.set(fx.scene, r); }
  return r;
}

/** Throw `count` loose blocks of about `size` metres out of a point (a boulder bursting, a wall smashed through). */
function scatterBlocks(fx: FxCtx, at: Vec3, count: number, size: number, speed: number, color: number, dir: Vec3 | null, push: number): void {
  const r = rubbleOf(fx);
  if (fx.quality === 'low') count = Math.ceil(count * 0.5);
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2, out = speed * (0.35 + 0.65 * Math.random());
    const s = size * (0.55 + 0.6 * Math.random());
    _q.setFromAxisAngle(Y_AXIS, a);
    _c.setHex(color).multiplyScalar(0.82 + 0.3 * Math.random());
    r.add(
      FALL, at.x + Math.cos(a) * size * 0.4, at.y + (Math.random() - 0.3) * size, at.z + Math.sin(a) * size * 0.4, _q, s * 1.3, s * 0.8, s,
      Math.cos(a) * out + (dir ? dir.x * push : 0), speed * (0.4 + 0.6 * Math.random()) + (dir ? dir.y * push : 0), Math.sin(a) * out + (dir ? dir.z * push : 0),
      3 + Math.random() * 6, _c, 0, 1.8 + Math.random() * 1.2,
    );
  }
}

// ---------------------------------------------------------------------------
// Masonry: blocks laid in courses, as one instanced mesh
// ---------------------------------------------------------------------------

interface Blk {
  /** Centre, relative to the construct's base point. */
  x: number; y: number; z: number;
  sx: number; sy: number; sz: number;
  yaw: number; tilt: number; roll: number;
  color: number; shade: number;
  /** Axis of the pillar it belongs to (it falls away from this). */
  cx: number; cz: number;
  course: number;
  /** Lower is loosened first. */
  rank: number;
  /** The mortar core and the footing: never knocked out. */
  fixed: boolean;
  core: boolean;
  /** 0 set, 1 loose (out of true), 2 gone. */
  state: number;
  /** Where it sits when loose. */
  ox: number; oz: number; oyaw: number; otilt: number;
}

const GAP = 0.035;

function blk(x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw: number, color: number, shade: number): Blk {
  return { x, y, z, sx, sy, sz, yaw, tilt: 0, roll: 0, color, shade, cx: x, cz: z, course: 0, rank: 0, fixed: false, core: false, state: 0, ox: 0, oz: 0, oyaw: 0, otilt: 0 };
}

/**
 * A square pillar of coursed ashlar `w` across and `h` tall standing at (px, pz): a footing, courses whose joints
 * alternate from face to face, the brick band and a capstone. `wide` pillars get two or three stones a course.
 */
function pillarBlocks(out: Blk[], px: number, pz: number, yaw: number, w: number, h: number, wide: boolean, rnd: () => number): number {
  const plinth = wide ? 0.44 : 0.4, cap = wide ? 0.36 : 0.32, band = wide ? 0.18 : 0.15;
  const run = h - plinth - cap - band;
  const n = Math.max(2, Math.round(run / 0.52));
  const ch = run / n;
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const top = n + 2;
  const put = (lx: number, lz: number, y0: number, y1: number, sx: number, sz: number, color: number, course: number, fixed: boolean): void => {
    const wx = lx * cs + lz * sn, wz = -lx * sn + lz * cs;
    const b = blk(px + wx, (y0 + y1) / 2, pz + wz, sx - GAP, y1 - y0 - GAP, sz - GAP, yaw, color, 0.84 + rnd() * 0.26);
    let dx = wx, dz = wz;
    const dl = Math.hypot(dx, dz);
    if (dl > 0.05) { dx /= dl; dz /= dl; } else { const a = rnd() * Math.PI * 2; dx = Math.cos(a); dz = Math.sin(a); }
    const push = 0.035 + rnd() * 0.06;
    b.cx = px; b.cz = pz; b.course = course; b.fixed = fixed;
    b.ox = dx * push; b.oz = dz * push; b.oyaw = (rnd() - 0.5) * 0.26; b.otilt = (rnd() - 0.5) * 0.08;
    b.rank = rnd() - (course / top) * 0.9;
    out.push(b);
  };
  // the mortar the stones are bedded on shows in every joint
  const core = blk(px, (h - 0.52) / 2, pz, w - GAP - 0.03, h + 0.46, w - GAP - 0.03, yaw, MORTAR, 1);
  core.fixed = true; core.core = true;
  out.push(core);
  put(0, 0, -0.5, plinth, w + 0.14, w + 0.14, SLATE_DARK, 0, true);
  for (let j = 0; j < n; j++) {
    const y0 = plinth + j * ch, y1 = y0 + ch;
    const pieces = wide ? (j % 2 === 0 ? 2 : 3) : (j % 2 === 0 ? 1 : 2);
    const alongX = wide ? j % 2 === 0 : j % 4 === 1;
    let from = -w / 2;
    for (let k = 0; k < pieces; k++) {
      const to = k === pieces - 1 ? w / 2 : -w / 2 + (w * (k + 1)) / pieces + (rnd() - 0.5) * w * (pieces === 2 ? 0.34 : 0.14);
      const mid = (from + to) / 2, len = to - from;
      if (wide) {
        // two stones through the thickness, so that no stone is a beam
        const jt = (rnd() - 0.5) * w * 0.3, a = (jt - w / 2) / 2, b = (jt + w / 2) / 2;
        if (alongX) { put(mid, a, y0, y1, len, jt + w / 2, SLATE, j + 1, false); put(mid, b, y0, y1, len, w / 2 - jt, SLATE, j + 1, false); }
        else { put(a, mid, y0, y1, jt + w / 2, len, SLATE, j + 1, false); put(b, mid, y0, y1, w / 2 - jt, len, SLATE, j + 1, false); }
      } else if (alongX) put(mid, 0, y0, y1, len, w, SLATE, j + 1, false);
      else put(0, mid, y0, y1, w, len, SLATE, j + 1, false);
      from = to;
    }
  }
  put(0, 0, h - cap - band, h - cap, w + 0.07, w + 0.07, TERRA, n + 1, false);
  put(0, 0, h - cap, h, w + 0.2, w + 0.2, SLATE_DARK, top, false);
  return top;
}

class Masonry {
  readonly group = new THREE.Group();
  readonly mesh: THREE.InstancedMesh;
  /** Loosening order: indices of the stones that can come out. */
  private readonly order: number[] = [];
  private gone = 0;
  private wet = false;

  constructor(private readonly fx: FxCtx, readonly blocks: Blk[], private readonly height: number, private readonly top: number) {
    const mesh = this.mesh = new THREE.InstancedMesh(boxGeo(), mats().stone, blocks.length);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    for (let i = 0; i < blocks.length; i++) {
      this.write(i);
      mesh.setColorAt(i, _c.setHex(blocks[i].color).multiplyScalar(blocks[i].shade));
      if (!blocks[i].fixed) this.order.push(i);
    }
    this.order.sort((a, b) => blocks[a].rank - blocks[b].rank);
    this.group.add(mesh);
    fx.scene.add(this.group);
  }

  get loosable(): number { return this.order.length; }
  get missing(): number { return this.gone; }

  private write(i: number): void {
    const b = this.blocks[i];
    if (b.state === 2) {
      this.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
    } else {
      const loose = b.state === 1;
      _p.set(b.x + (loose ? b.ox : 0), b.y, b.z + (loose ? b.oz : 0));
      _q.setFromEuler(_e.set(b.tilt + (loose ? b.otilt : 0), b.yaw + (loose ? b.oyaw : 0), b.roll));
      _s.set(b.sx, b.sy, b.sz);
      this.mesh.setMatrixAt(i, _m.compose(_p, _q, _s));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Soaked stone is darker (a Slumped construct). */
  setWet(wet: boolean): void {
    if (wet === this.wet) return;
    this.wet = wet;
    const k = wet ? 0.66 : 1;
    for (let i = 0; i < this.blocks.length; i++) this.mesh.setColorAt(i, _c.setHex(this.blocks[i].color).multiplyScalar(this.blocks[i].shade * k));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** Show `d` (0–1) of damage: stones work loose from the top down, then start to fall out. */
  damage(d: number, quiet: boolean): void {
    const order = this.order, n = order.length, blocks = this.blocks;
    const loose = Math.round(Math.min(1, d * 1.2) * n * 0.85);
    const out = Math.round(Math.max(0, d - 0.12) * n * 0.5);
    for (let k = 0; k < n && this.gone < out; k++) if (blocks[order[k]].state !== 2) this.knock(order[k], quiet, 1);
    for (let k = 0; k < loose; k++) {
      const b = blocks[order[k]];
      if (b.state === 0) { b.state = 1; this.write(order[k]); }
    }
  }

  /** Shake the top courses loose (it is about to come down). */
  loosenTop(): void {
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (b.state === 0 && !b.fixed && b.course >= this.top - 2) { b.state = 1; this.write(i); }
    }
  }

  /** The stone nearest to a world point that could be knocked out, or -1. */
  nearest(pos: Vec3): number {
    const g = this.group.position, blocks = this.blocks;
    const lx = pos.x - g.x, ly = pos.y - g.y, lz = pos.z - g.z;
    let best = -1, bd = Infinity;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.fixed || b.state === 2) continue;
      const dx = b.x - lx, dy = b.y - ly, dz = b.z - lz;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** Stone `i` leaves the wall and becomes rubble. */
  knock(i: number, quiet: boolean, power: number): void {
    const b = this.blocks[i];
    if (b.state === 2 || b.fixed) return;
    const loose = b.state === 1;
    b.state = 2;
    this.gone++;
    this.write(i);
    if (quiet) return;
    const g = this.group.position;
    let dx = b.x - b.cx, dz = b.z - b.cz;
    const dl = Math.hypot(dx, dz);
    if (dl > 0.05) { dx /= dl; dz /= dl; } else { const l = Math.hypot(b.ox, b.oz) || 1; dx = b.ox / l; dz = b.oz / l; }
    const out = (1.4 + Math.random() * 2) * power;
    _q.setFromAxisAngle(Y_AXIS, b.yaw + (loose ? b.oyaw : 0));
    _c.setHex(b.color).multiplyScalar(b.shade * (this.wet ? 0.66 : 1));
    rubbleOf(this.fx).add(FALL, g.x + b.x, g.y + b.y, g.z + b.z, _q, b.sx, b.sy, b.sz, dx * out, 1.2 + Math.random() * 2, dz * out, 2.5 + Math.random() * 4, _c, 0, 2.2 + Math.random());
  }

  /**
   * Hand every stone still standing to the rubble and leave the scene. `how`: 0 it bursts apart, 1 it crumbles
   * course by course from the top, 2 it sinks back into the ground in one piece.
   */
  release(how: number): void {
    const fx = this.fx, r = rubbleOf(fx), g = this.group.position, blocks = this.blocks;
    const low = fx.quality === 'low';
    const base = g.y;
    const sinkSpeed = -(this.height + 0.6) / 0.55;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.state === 2) continue;
      const loose = b.state === 1;
      const x = g.x + b.x + (loose ? b.ox : 0), y = g.y + b.y, z = g.z + b.z + (loose ? b.oz : 0);
      _q.setFromEuler(_e.set(b.tilt + (loose ? b.otilt : 0), b.yaw + (loose ? b.oyaw : 0), b.roll));
      _c.setHex(b.color).multiplyScalar(b.shade * (this.wet ? 0.66 : 1));
      if (how === 2) {
        r.add(SINK, x, y, z, _q, b.sx, b.sy, b.sz, 0, sinkSpeed, 0, 0, _c, 0, 1, base - 0.03);
      } else if (b.core) {
        r.add(SHRINK, x, y, z, _q, b.sx, b.sy, b.sz, 0, 0, 0, 0, _c, 0, how === 1 ? this.top * 0.075 + 0.25 : 0.16);
      } else if (b.fixed) {
        // the footing stays a moment as a stump, then goes under
        r.add(SINK, x, y, z, _q, b.sx, b.sy, b.sz, 0, -0.9, 0, 0, _c, how === 1 ? this.top * 0.075 + 0.5 : 0.9, 1, base - 0.03);
      } else {
        if (low && (i & 1) === 1) continue;
        let dx = b.x - b.cx, dz = b.z - b.cz;
        const dl = Math.hypot(dx, dz);
        if (dl > 0.05) { dx /= dl; dz /= dl; } else { const a = Math.random() * Math.PI * 2; dx = Math.cos(a); dz = Math.sin(a); }
        const hf = clamp01(b.y / this.height);
        if (how === 0) {
          const out = 1.2 + Math.random() * 2.6 + hf * 1.6;
          r.add(FALL, x, y, z, _q, b.sx, b.sy, b.sz, dx * out, 1 + Math.random() * 3, dz * out, 3 + Math.random() * 5, _c, Math.random() * 0.06, 2 + Math.random() * 1.3);
        } else {
          const out = 0.5 + Math.random() * 1.2;
          r.add(FALL, x, y, z, _q, b.sx, b.sy, b.sz, dx * out, 0.2 + Math.random() * 1.2, dz * out, 1.5 + Math.random() * 3, _c, (this.top - b.course) * 0.075 + Math.random() * 0.05, 1.8 + Math.random());
        }
      }
    }
    this.dispose();
  }

  dispose(): void {
    this.group.removeFromParent();
    this.mesh.dispose();
  }
}

// ---------------------------------------------------------------------------
// Buttress: one square pillar of coursed stone
// ---------------------------------------------------------------------------

class ButtressView implements ConstructView {
  private readonly m: Masonry;
  private readonly dust: ParticleEmitter;
  private trickle: ParticleEmitter | null = null;
  private readonly baseY: number;
  private readonly h: number;
  private readonly w: number;
  private risen: boolean;
  private jolt = 0;
  private hp: number;

  constructor(private readonly fx: FxCtx, private readonly c: Construct) {
    const vfx = fx.vfx, def = c.def, s = c.scale;
    const w = this.w = Math.min(def.size[0], def.size[2]) * s * 0.92;
    const h = this.h = def.size[1] * s;
    this.baseY = c.pos.y;
    const blocks: Blk[] = [];
    const top = pillarBlocks(blocks, 0, 0, c.yaw, w, h, true, seeded(c.id));
    this.m = new Masonry(fx, blocks, h, top);
    this.hp = c.hp;
    this.m.damage(1 - c.hp / Math.max(1, def.hp), true);
    this.place(c);

    this.dust = vfx.emitter(DUST, { jitter: v3(w * 0.6, 0.15, w * 0.6), scale: 1.1 });
    this.dust.rate = 70;
    this.dust.position.set(c.pos.x, c.pos.y + 0.15, c.pos.z);
    this.risen = c.rise >= 0.95;
    if (this.risen) {
      this.dust.stop();
    } else {
      sfx(fx.audio, 'earth.construct.rise', c.pos, 0.9, 0.9);
      puff(vfx, GRIT, setV(tA, c.pos.x, c.pos.y + 0.2, c.pos.z), 1.2, undefined, 1.4);
      stamp(vfx, 'crack', c.pos, w * 0.95, Math.max(4, Math.min(20, c.until - fx.sim.time)), CREAM, 0.9);
      fx.feel.shake(0.3, c.pos);
    }
  }

  private place(c: Construct): void {
    const sunk = (1 - clamp01(c.rise)) * (this.h + 0.05);
    const j = this.jolt;
    this.m.group.position.set(c.pos.x + (j > 0 ? Math.sin(j * 90) * j * 0.045 : 0), this.baseY - sunk, c.pos.z + (j > 0 ? Math.cos(j * 70) * j * 0.045 : 0));
  }

  update(dt: number, c: Construct): void {
    const fx = this.fx;
    if (this.jolt > 0) this.jolt = Math.max(0, this.jolt - dt * 3.2);
    if (!this.risen || this.jolt > 0 || c.rise < 1) this.place(c);
    if (!this.risen && c.rise >= 1) {
      this.risen = true;
      this.dust.stop();
      setV(tA, c.pos.x, this.baseY + 0.1, c.pos.z);
      puff(fx.vfx, DUST_RING, tA, 1.1);
      sfx(fx.audio, 'land.hard', tA, 0.5, 0.7);
      fx.feel.shake(0.2, c.pos);
      this.jolt = 0.3;
    }
    if (c.hp !== this.hp) {
      this.hp = c.hp;
      this.m.damage(1 - c.hp / Math.max(1, c.def.hp), false);
    }
    this.m.setWet(c.slumpUntil > fx.sim.time);
    // the last moments before it comes down: the top courses work loose and shed dust
    if (!this.trickle && this.risen && c.until - fx.sim.time < 0.8) {
      this.m.loosenTop();
      const e = this.trickle = fx.vfx.emitter(DUST, { jitter: v3(this.w * 0.5, 0.2, this.w * 0.5), scale: 0.6, dir: DOWN });
      e.rate = 16;
      e.position.set(c.pos.x, this.baseY + this.h - 0.3, c.pos.z);
      this.jolt = 0.25;
    }
  }

  hit(damage: number, pos: Vec3): void {
    const fx = this.fx, vfx = fx.vfx, g = this.m.group.position;
    this.jolt = Math.min(1, this.jolt + 0.35 + damage * 0.02);
    setV(tA, pos.x - g.x, 0.4, pos.z - g.z);
    chunks(vfx, pos, Math.max(2, Math.min(7, Math.round(damage * 0.2))), SLATE, 0.1, 4.5, tA, 1);
    puff(vfx, DUST, pos, fitToEye(pos, 0.8, 0.3), undefined, 0.7);
    sfx(fx.audio, 'earth.impact.light', pos, 0.7, 0.85);
    // a solid blow takes a stone out where it landed
    if (damage >= 5 && this.m.missing < this.m.loosable * 0.55) {
      const i = this.m.nearest(pos);
      if (i >= 0) { this.m.knock(i, false, 1.2); sfx(fx.audio, 'tile.crumble', pos, 0.45, 1.1); }
    }
  }

  end(reason: RemoveReason, pos: Vec3, _normal: Vec3 | null): void {
    const fx = this.fx, vfx = fx.vfx, h = this.h, g = this.m.group.position;
    this.dust.stop();
    this.trickle?.stop();
    const destroyed = reason !== 'expire' && reason !== 'cancel';
    const tall = Math.max(1, Math.round(h / 1.3));
    for (let i = 0; i < tall; i++) {
      setV(tA, g.x, g.y + ((i + 0.5) / tall) * h, g.z);
      puff(vfx, DUST, tA, destroyed ? 1.5 : 1.1, undefined, destroyed ? 1.6 : 0.9);
      if (destroyed) chunks(vfx, tA, fx.quality === 'low' ? 3 : 6, SLATE, 0.14, 7, UP, 1.5);
    }
    setV(tA, g.x, this.baseY + 0.1, g.z);
    puff(vfx, DUST_RING, tA, destroyed ? 1.5 : 1);
    sfx(fx.audio, 'earth.construct.break', pos, destroyed ? 1.1 : 0.6, destroyed ? 0.95 : 0.8);
    sfx(fx.audio, 'tile.crumble', pos, destroyed ? 0.7 : 0.5, 0.8, destroyed ? 0.05 : 0.2);
    if (destroyed) fx.feel.shake(0.45, pos);
    this.m.release(destroyed ? 0 : 1);
  }
}

skinConstruct('ottoline.buttress', (fx, c) => {
  watch(fx);
  return new ButtressView(fx, c);
});

// ---------------------------------------------------------------------------
// Keystone Ring: eighteen pillars, ribs of light and the keystone that holds them
// ---------------------------------------------------------------------------

const DOME = 2.4;
const ribGeos = new Map<string, THREE.BufferGeometry>();
/** Thin ribs springing from each pillar top to the keystone's seat over the middle. Local angles start at +X. */
function ribGeo(n: number, radius: number, h: number): THREE.BufferGeometry {
  const key = `${n}:${radius.toFixed(2)}:${h.toFixed(2)}`;
  let g = ribGeos.get(key);
  if (g) return g;
  const SEG = 10, hw = 0.03;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const tMax = Math.acos(Math.min(0.9, 0.5 / radius));
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    for (let strip = 0; strip < 2; strip++) {
      const base = pos.length / 3;
      for (let i = 0; i <= SEG; i++) {
        const t = (i / SEG) * tMax;
        const rr = radius * Math.cos(t), y = h + DOME * Math.sin(t);
        for (let side = -1; side <= 1; side += 2) {
          if (strip === 0) {
            // flat across the rib (seen from inside and outside)
            pos.push(rr * ca - sa * hw * side, y, rr * sa + ca * hw * side);
          } else {
            // on edge (seen from along the ring)
            const nx = Math.cos(t), ny = Math.sin(t);
            pos.push((rr + nx * hw * side) * ca, y + ny * hw * side, (rr + nx * hw * side) * sa);
          }
          uv.push(i / SEG, side * 0.5 + 0.5);
        }
      }
      for (let i = 0; i < SEG; i++) {
        const p = base + i * 2;
        idx.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
      }
    }
  }
  g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  ensureMask(g);
  ribGeos.set(key, g);
  return g;
}

class RingView implements ConstructView {
  private readonly m: Masonry;
  private readonly dust: ParticleEmitter;
  private readonly ribs: THREE.Mesh;
  private readonly ribMat: THREE.ShaderMaterial;
  private readonly key: THREE.Mesh;
  private readonly baseY: number;
  private readonly h: number;
  private readonly radius: number;
  private risen: boolean;
  /** Seconds since it finished rising. */
  private since: number;
  private seated: boolean;
  private jolt = 0;
  private hp: number;
  private warned = false;

  constructor(private readonly fx: FxCtx, private readonly c: Construct) {
    const vfx = fx.vfx, def = c.def, s = c.scale;
    const R = this.radius = (def.size[0] * s) / 2;
    const h = this.h = def.size[1] * s;
    const n = Math.max(3, Math.min(31, Math.floor(def.count ?? 8)));
    const pr = Math.max(0.3, Math.min(0.7, ((Math.PI * R) / n) * 0.6));
    this.baseY = c.pos.y;
    const blocks: Blk[] = [];
    const rnd = seeded(c.id);
    let top = 0;
    for (let k = 0; k < n; k++) {
      const a = c.yaw + (k / n) * Math.PI * 2;
      top = pillarBlocks(blocks, Math.cos(a) * R, Math.sin(a) * R, -a, pr * 1.9, h, false, rnd);
    }
    this.m = new Masonry(fx, blocks, h, top);
    this.hp = c.hp;
    this.m.damage(1 - c.hp / Math.max(1, def.hp), true);

    const mat = this.ribMat = vfx.effectMaterial({ ...RIB_FADE, alpha: 0 });
    const ribs = this.ribs = new THREE.Mesh(ribGeo(n, R, h), mat);
    ribs.rotation.y = -c.yaw;
    ribs.position.set(c.pos.x, c.pos.y, c.pos.z);
    ribs.renderOrder = RENDER_ORDER.vfxMesh;
    ribs.frustumCulled = false;
    ribs.visible = false;
    fx.scene.add(ribs);
    const key = this.key = new THREE.Mesh(wedgeGeo(), mats().terra);
    key.castShadow = true;
    key.rotation.y = -c.yaw;
    key.visible = false;
    fx.scene.add(key);

    this.dust = vfx.emitter(DUST, { jitter: v3(R, 0.15, R), scale: 1.1 });
    this.dust.rate = fx.quality === 'low' ? 60 : 120;
    this.dust.position.set(c.pos.x, c.pos.y + 0.15, c.pos.z);
    this.risen = c.rise >= 0.95;
    this.since = this.risen ? 10 : 0;
    this.seated = this.risen;
    if (this.risen) {
      this.dust.stop();
    } else {
      sfx(fx.audio, 'earth.construct.rise', c.pos, 1.2, 0.8);
      fx.feel.shake(0.5, c.pos);
    }
    this.place(c);
    this.dress();
  }

  private place(c: Construct): void {
    const sunk = (1 - clamp01(c.rise)) * (this.h + 0.05);
    const j = this.jolt;
    this.m.group.position.set(c.pos.x + (j > 0 ? Math.sin(j * 90) * j * 0.04 : 0), this.baseY - sunk, c.pos.z + (j > 0 ? Math.cos(j * 70) * j * 0.04 : 0));
  }

  /** Ribs and keystone for the current moment. */
  private dress(): void {
    const t = this.since, c = this.c;
    const seat = this.baseY + this.h + DOME - 0.12;
    if (!this.risen) return;
    this.ribs.visible = true;
    this.ribMat.uniforms.uShape.value.z = 0.36 * clamp01(t / 0.4);
    const k = clamp01((t - 0.05) / 0.32);
    this.key.visible = t > 0.05;
    this.key.position.set(c.pos.x, seat + (1 - k * k) * 4.5, c.pos.z);
  }

  update(dt: number, c: Construct): void {
    const fx = this.fx;
    if (this.jolt > 0) this.jolt = Math.max(0, this.jolt - dt * 3.2);
    if (!this.risen || this.jolt > 0 || c.rise < 1) this.place(c);
    if (!this.risen && c.rise >= 1) {
      this.risen = true;
      this.dust.stop();
      sfx(fx.audio, 'land.hard', c.pos, 0.8, 0.6);
      fx.feel.shake(0.35, c.pos);
      this.jolt = 0.3;
    }
    if (this.risen && this.since < 1) {
      this.since += dt;
      this.dress();
      if (!this.seated && this.since >= 0.37) {
        // the keystone drops into its seat and the vault holds
        this.seated = true;
        const at = setV(tA, this.key.position.x, this.key.position.y, this.key.position.z);
        puff(fx.vfx, DUST, at, 1, undefined, 1.2);
        puff(fx.vfx, CHALK_FALL, at, 3, undefined, 3);
        flashAt(fx.vfx, at, 1.4, CHALK, 0.12, true);
        sfx(fx.audio, 'earth.impact.heavy', at, 0.8, 1.3);
        sfx(fx.audio, 'tile.crumble', at, 0.4, 1.2, 0.05);
        fx.feel.shake(0.2, c.pos);
      }
    }
    if (c.hp !== this.hp) {
      this.hp = c.hp;
      this.m.damage(1 - c.hp / Math.max(1, c.def.hp), false);
    }
    this.m.setWet(c.slumpUntil > fx.sim.time);
    if (!this.warned && this.risen && c.until - fx.sim.time < 0.7) {
      this.warned = true;
      this.jolt = 0.4;
      sfx(fx.audio, 'boulder.roll', c.pos, 0.5, 0.8);
    }
    if (this.warned) this.ribMat.uniforms.uShape.value.z = 0.36 * clamp01((c.until - fx.sim.time) / 0.7);
  }

  hit(damage: number, pos: Vec3): void {
    const fx = this.fx, vfx = fx.vfx, c = this.c;
    this.jolt = Math.min(1, this.jolt + 0.25 + damage * 0.015);
    setV(tA, pos.x - c.pos.x, 0.4, pos.z - c.pos.z);
    chunks(vfx, pos, Math.max(2, Math.min(7, Math.round(damage * 0.2))), SLATE, 0.1, 4.5, tA, 1);
    puff(vfx, DUST, pos, fitToEye(pos, 0.8, 0.3), undefined, 0.7);
    sfx(fx.audio, 'earth.impact.light', pos, 0.7, 0.85);
    if (damage >= 5 && this.m.missing < this.m.loosable * 0.5) {
      const i = this.m.nearest(pos);
      if (i >= 0) { this.m.knock(i, false, 1.2); sfx(fx.audio, 'tile.crumble', pos, 0.45, 1.1); }
    }
  }

  end(reason: RemoveReason, pos: Vec3, _normal: Vec3 | null): void {
    const fx = this.fx, vfx = fx.vfx, c = this.c, R = this.radius, h = this.h;
    const low = fx.quality === 'low';
    this.dust.stop();
    const destroyed = reason !== 'expire' && reason !== 'cancel';
    // the ribs go out and the keystone comes down
    if (this.ribs.visible) {
      vfx.meshEffect({ geometry: this.ribs.geometry, material: RIB_FADE, position: this.ribs.position, rotation: this.ribs.quaternion, erode: [0.2, 1], life: destroyed ? 0.25 : 0.5 });
    }
    this.ribs.removeFromParent();
    this.ribMat.dispose();
    if (this.key.visible) {
      const k = this.key.position;
      _c.setHex(TERRA);
      const r = rubbleOf(fx);
      for (let i = 0; i < 3; i++) {
        _q.setFromAxisAngle(Y_AXIS, -c.yaw + i);
        r.add(FALL, k.x + (i - 1) * 0.3, k.y + (i === 1 ? 0.1 : -0.1), k.z, _q, 0.36, 0.5, 0.5, (i - 1) * (0.6 + Math.random()), destroyed ? 2 : 0.3, (Math.random() - 0.5) * 1.5, 2 + Math.random() * 3, _c, 0, 2.2);
      }
      puff(vfx, DUST, setV(tA, k.x, k.y, k.z), 1, undefined, 1);
    }
    this.key.removeFromParent();
    // dust at the foot (and, when it is broken, up the height) of every pillar
    const n = Math.max(3, Math.min(31, Math.floor(c.def.count ?? 8)));
    for (let k = 0; k < n; k++) {
      if (low && (k & 1) === 1) continue;
      const a = c.yaw + (k / n) * Math.PI * 2;
      setV(tA, c.pos.x + Math.cos(a) * R, this.baseY + 0.25, c.pos.z + Math.sin(a) * R);
      puff(vfx, DUST, tA, 1, undefined, destroyed ? 0.8 : 0.6);
      if (destroyed) {
        tA.y = this.baseY + h * 0.6;
        puff(vfx, DUST, tA, 1.3, undefined, 0.7);
        if ((k & 1) === 0) chunks(vfx, tA, 3, SLATE, 0.13, 6, UP, 1.5);
      }
    }
    if (destroyed) {
      sfx(fx.audio, 'earth.construct.break', pos, 1.3, 0.85);
      sfx(fx.audio, 'earth.explode', pos, 0.7, 0.7, 0.04);
      sfx(fx.audio, 'tile.crumble', pos, 0.8, 0.75, 0.1);
      fx.feel.shake(0.65, pos);
    } else {
      sfx(fx.audio, 'earth.construct.rise', pos, 0.85, 0.65);
      sfx(fx.audio, 'boulder.roll', pos, 0.6, 0.7);
      fx.feel.shake(0.25, pos);
    }
    this.m.release(destroyed ? 0 : 2);
  }
}

skinConstruct('ottoline.keystoneRing', (fx, c) => {
  watch(fx);
  return new RingView(fx, c);
});

// ---------------------------------------------------------------------------
// Garden Wall (her guard) and Bedrock (her passive): driven from the simulation's events
// ---------------------------------------------------------------------------

const WALL_LENGTH = 4;
const WALL_DEPTH = 0.46;
const WALL_AHEAD = 1.3;
const WALL_HEIGHT = 1.24;
const WALL_TONES = [SLATE, SLATE, SLATE_WARM, SLATE_DARK, 0x858a8f];

/** A run of dry-stone wall: uneven stones in rough courses under a row of upright coping stones. */
function wallStones(out: Blk[], rnd: () => number): void {
  const core = blk(0, 0.32, 0, WALL_LENGTH - 0.14, 1.24, WALL_DEPTH - 0.16, 0, 0x3b3d40, 1);
  core.fixed = true; core.core = true;
  out.push(core);
  const rows = [0.36, 0.3, 0.28];
  let y = -0.06;
  for (let r = 0; r < rows.length; r++) {
    const hh = rows[r];
    let x = -WALL_LENGTH / 2;
    while (x < WALL_LENGTH / 2 - 0.01) {
      let len = (r === 0 ? 0.44 : 0.32) + rnd() * 0.42;
      if (WALL_LENGTH / 2 - (x + len) < 0.24) len = WALL_LENGTH / 2 - x;
      const b = blk(x + len / 2, y + hh / 2, (rnd() - 0.5) * 0.05, len - 0.02, hh - 0.012, WALL_DEPTH - rnd() * 0.07, (rnd() - 0.5) * 0.09,
        WALL_TONES[Math.floor(rnd() * WALL_TONES.length)], 0.8 + rnd() * 0.3);
      b.tilt = (rnd() - 0.5) * 0.05; b.roll = (rnd() - 0.5) * 0.05;
      b.course = r; b.fixed = r === 0;
      out.push(b);
      x += len;
    }
    y += hh;
  }
  // coping: thin stones set on edge, leaning on each other
  let x = -WALL_LENGTH / 2;
  while (x < WALL_LENGTH / 2 - 0.02) {
    let wd = 0.13 + rnd() * 0.1;
    if (WALL_LENGTH / 2 - (x + wd) < 0.1) wd = WALL_LENGTH / 2 - x;
    const hh = 0.24 + rnd() * 0.12;
    const b = blk(x + wd / 2, y + hh / 2 - 0.02, (rnd() - 0.5) * 0.03, wd - 0.012, hh, WALL_DEPTH * (0.86 + rnd() * 0.1), (rnd() - 0.5) * 0.08,
      WALL_TONES[Math.floor(rnd() * WALL_TONES.length)], 0.78 + rnd() * 0.3);
    b.roll = (rnd() - 0.5) * 0.3;
    b.course = 3;
    out.push(b);
    x += wd;
  }
}

class GardenWall {
  dead = false;
  private readonly group = new THREE.Group();
  private readonly mesh: THREE.InstancedMesh;
  private readonly stones: Blk[] = [];
  private readonly dust: ParticleEmitter;
  /** 0 in the ground … 1 standing. */
  private k = 0;
  private last: number;
  private gone = 0;
  private broken = false;
  private px = 0;
  private pz = 0;
  private first = true;

  constructor(private readonly fx: FxCtx, private readonly id: number) {
    wallStones(this.stones, seeded(id * 31 + 7));
    const stones = this.stones;
    const mesh = this.mesh = new THREE.InstancedMesh(boxGeo(), mats().stone, stones.length);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    for (let i = 0; i < stones.length; i++) {
      this.write(i);
      mesh.setColorAt(i, _c.setHex(stones[i].color).multiplyScalar(stones[i].shade));
    }
    mesh.onBeforeRender = () => {
      try { this.frame(); } catch { this.dispose(); }
    };
    this.group.add(mesh);
    this.last = fx.vfx.time;
    this.dust = fx.vfx.emitter(DUST, { jitter: v3(1.6, 0.08, 1.6), scale: 0.55 });
    this.dust.rate = 0;
    this.follow();
    fx.scene.add(this.group);
    // hauled out of the ground: grit and dust along its foot
    const g = this.group.position;
    const yaw = this.group.rotation.y, cs = Math.cos(yaw), sn = Math.sin(yaw);
    for (let i = -1; i <= 1; i++) {
      setV(tA, g.x + i * 1.3 * cs, g.y + WALL_HEIGHT + 0.1, g.z - i * 1.3 * sn);
      tA.y = floorAt(fx, tA.x, tA.z, tA.y - WALL_HEIGHT) + 0.1;
      puff(fx.vfx, DUST, tA, fitToEye(tA, 0.7, 0.35), undefined, 0.6);
      puff(fx.vfx, GRIT, tA, 0.6, undefined, 0.4);
    }
    sfx(fx.audio, 'earth.construct.rise', id === fx.viewId ? null : tA, 0.35, 1.6);
  }

  private write(i: number): void {
    const b = this.stones[i];
    if (b.state === 2) {
      this.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
    } else {
      _p.set(b.x, b.y, b.z);
      _q.setFromEuler(_e.set(b.tilt, b.yaw, b.roll));
      _s.set(b.sx, b.sy, b.sz);
      this.mesh.setMatrixAt(i, _m.compose(_p, _q, _s));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Stand in front of her, facing the way she faces. Returns false when she is gone. */
  private follow(): boolean {
    const fx = this.fx, f = fx.sim.fighters.get(this.id);
    if (!f) return false;
    const yaw = f.body.yaw;
    const ahead = WALL_AHEAD + (this.id === fx.viewId ? 0.15 : 0);
    const x = f.body.pos.x - Math.sin(yaw) * ahead, z = f.body.pos.z - Math.cos(yaw) * ahead;
    const y = floorAt(fx, x, z, f.body.pos.y);
    const e = outBack(this.k);
    this.group.position.set(x, y - (1 - e) * (WALL_HEIGHT + 0.15) - (this.id === fx.viewId ? 0.1 : 0), z);
    this.group.rotation.y = yaw;
    this.group.updateMatrixWorld(true);
    const moved = this.first ? 0 : Math.hypot(x - this.px, z - this.pz);
    this.first = false;
    this.px = x; this.pz = z;
    this.dust.position.set(x, y + 0.08, z);
    this.dust.rate = this.k < 1 ? 30 : moved > 0.01 ? 14 : 0;
    return f.alive && f.guarding;
  }

  private frame(): void {
    if (this.dead) return;
    const now = this.fx.vfx.time;
    let dt = now - this.last;
    this.last = now;
    if (dt < 0) dt = 0; else if (dt > 0.25) dt = 0.25;
    const up = this.follow() && !this.broken;
    this.k = up ? Math.min(1, this.k + dt / 0.2) : Math.max(0, this.k - dt / 0.24);
    if (!up && this.k <= 0) this.dispose();
  }

  /** Bring it back up (the guard was raised again while it was sinking). */
  raise(): void { this.broken = false; }

  /** A blocked hit knocks the nearest stone out, toward her. */
  knock(pos: Vec3): void {
    if (this.dead) return;
    const fx = this.fx, g = this.group.position, stones = this.stones;
    const yaw = this.group.rotation.y, cs = Math.cos(yaw), sn = Math.sin(yaw);
    const dx = pos.x - g.x, dz = pos.z - g.z;
    const lx = dx * cs - dz * sn, ly = pos.y - g.y;
    setV(tA, sn, 0.5, cs);
    chunks(fx.vfx, pos, 3, SLATE, 0.08, 4, tA, 0.9);
    puff(fx.vfx, DUST, pos, fitToEye(pos, 0.6, 0.3), undefined, 0.5);
    if (this.gone > stones.length * 0.4) return;
    let best = -1, bd = Infinity;
    for (let i = 0; i < stones.length; i++) {
      const b = stones[i];
      if (b.fixed || b.state === 2) continue;
      const d = (b.x - lx) * (b.x - lx) + (b.y - ly) * (b.y - ly) * 0.5;
      if (d < bd) { bd = d; best = i; }
    }
    if (best < 0) return;
    const b = stones[best];
    b.state = 2;
    this.gone++;
    this.write(best);
    const wx = g.x + b.x * cs + b.z * sn, wz = g.z - b.x * sn + b.z * cs;
    _q.setFromEuler(_e.set(b.tilt, b.yaw + yaw, b.roll));
    _c.setHex(b.color).multiplyScalar(b.shade);
    const back = 1.8 + Math.random() * 1.6, side = (Math.random() - 0.5) * 1.6;
    rubbleOf(fx).add(FALL, wx, g.y + b.y, wz, _q, b.sx, b.sy, b.sz, sn * back + cs * side, 1.6 + Math.random() * 1.6, cs * back - sn * side, 3 + Math.random() * 4, _c, 0, 1.6);
    sfx(fx.audio, 'earth.impact.light', this.id === fx.viewId ? null : pos, 0.5, 1.15);
  }

  /** The guard was broken: the whole run comes apart. */
  shatter(): void {
    if (this.dead) return;
    const fx = this.fx, g = this.group.position, stones = this.stones, r = rubbleOf(fx);
    const yaw = this.group.rotation.y, cs = Math.cos(yaw), sn = Math.sin(yaw);
    const low = fx.quality === 'low';
    for (let i = 0; i < stones.length; i++) {
      const b = stones[i];
      if (b.state === 2 || b.core || (low && (i & 1) === 1)) continue;
      const wx = g.x + b.x * cs + b.z * sn, wz = g.z - b.x * sn + b.z * cs;
      _q.setFromEuler(_e.set(b.tilt, b.yaw + yaw, b.roll));
      _c.setHex(b.color).multiplyScalar(b.shade);
      const back = 1 + Math.random() * 3, side = (Math.random() - 0.5) * 3;
      r.add(FALL, wx, g.y + b.y, wz, _q, b.sx, b.sy, b.sz, sn * back + cs * side, 1 + Math.random() * 3, cs * back - sn * side, 3 + Math.random() * 5, _c, Math.random() * 0.05, 1.8 + Math.random());
    }
    setV(tA, g.x, g.y + 0.6, g.z);
    puff(fx.vfx, DUST, tA, fitToEye(tA, 1.3, 0.4), undefined, 2);
    sfx(fx.audio, 'earth.construct.break', this.id === fx.viewId ? null : tA, 0.8, 1.2);
    this.dispose();
  }

  dispose(): void {
    if (this.dead) return;
    this.dead = true;
    this.mesh.onBeforeRender = noop;
    this.group.removeFromParent();
    this.mesh.dispose();
    this.dust.stop();
  }
}

const watched = new WeakSet<object>();
/**
 * Start following the simulation's guard and hit events for this view (once). There is no skin hook for a guard or
 * a passive, so the first of her skins to run installs this; it never throws into the simulation.
 */
function watch(fx: FxCtx): void {
  const sim = fx.sim;
  if (watched.has(sim)) return;
  watched.add(sim);
  try {
    const walls = new Map<number, GardenWall>();
    const raise = (id: number): void => {
      const w = walls.get(id);
      if (w && !w.dead) w.raise(); else walls.set(id, new GardenWall(fx, id));
    };
    sim.events.on('guard', (e) => {
      if (e.f.def.id !== 'ottoline') return;
      if (e.what === 'up') { raise(e.f.id); return; }
      const w = walls.get(e.f.id);
      if (!w || w.dead) return;
      if (e.what === 'block') w.knock(e.pos);
      else if (e.what === 'break') w.shatter();
    });
    // Bedrock: a blow that would have moved her raises a flat ring of dust at her feet instead
    sim.events.on('hit', (r) => {
      if (r.weight === 'light' || r.damage <= 0) return;
      const v = sim.fighters.get(r.victim);
      if (!v || v.def.id !== 'ottoline' || !v.alive || v.guarding) return;
      const p = v.body.pos;
      setV(tR, p.x, p.y + 0.06, p.z);
      ring(fx.vfx, tR, 1.4, CREAM, 0.35, 0.9, 0.75, undefined, 0.5);
      puff(fx.vfx, DUST_RING, tR, 0.55, undefined, v.id === fx.viewId ? 0.4 : 0.7);
    });
    for (const f of sim.fighters.values()) if (f.def.id === 'ottoline' && f.alive && f.guarding) raise(f.id);
  } catch (err) {
    console.warn('[ottoline skin] guard watcher not installed', err);
  }
}
skinStart(watch);
skinOwnsGuard('ottoline');

// ---------------------------------------------------------------------------
// The stomp: every cast of hers starts here
// ---------------------------------------------------------------------------

/** A hairline crack that runs out along the ground from `from`. */
function crackLine(fx: FxCtx, from: Vec3, dir: Vec3, length: number, width: number, seed: number): void {
  const l = Math.hypot(dir.x, dir.z);
  if (l < 1e-4 || length < 0.5) return;
  const dx = dir.x / l, dz = dir.z / l;
  const r: RibbonHandle = fx.vfx.ribbon({
    mode: 'strip', width, life: 1.2, hold: 1.1, wipe: 0.05 + length * 0.02, color: 0x2a2520, coreColor: 0x0e0c0b, intensity: 1, opaque: 1, alpha: 0.95,
    taper: 'head', erode: [-0.3, 1], softness: 0.08, noiseTile: [1.2, 0.5], noiseSpeed: 0, core: 0.6, edgePower: 3,
  });
  const n = Math.max(4, Math.min(14, Math.round(length / 0.55)));
  const rnd = seeded(seed);
  for (let k = 0; k <= n; k++) {
    const d = 0.35 + (k / n) * length, side = k === 0 || k === n ? 0 : (rnd() - 0.5) * 0.5;
    const x = from.x + dx * d - dz * side, z = from.z + dz * d + dx * side;
    r.push(setV(tC, x, floorAt(fx, x, z, from.y) + 0.05, z));
  }
  r.end();
}

skinCue('ottoline.stomp', (fx, cue) => {
  watch(fx);
  const vfx = fx.vfx, s = clamp01(cue.scale), mine = cue.owner === fx.viewId;
  const at = setV(tA, cue.pos.x, cue.pos.y + 0.06, cue.pos.z);
  // the dull "dhoom"
  sfx(fx.audio, 'land.hard', mine ? null : at, 0.45 + 0.4 * s, 0.8 - 0.2 * s);
  sfx(fx.audio, 'earth.impact.heavy', mine ? null : at, 0.3 + 0.5 * s, 0.72 - 0.12 * s);
  // a ring of cream dust and the ground cracking toward what she called
  ring(vfx, at, 1.1 + 1.9 * s, CREAM, 0.38 + 0.2 * s, 0.9, 0.75, undefined, 0.6);
  puff(vfx, DUST_RING, at, 0.5 + 0.7 * s, undefined, mine ? 0.5 : 0.8);
  puff(vfx, GRIT, at, 0.7, undefined, 0.4 + 0.6 * s);
  stamp(vfx, 'crack', at, 0.45 + 0.6 * s, 5, CREAM, 0.85);
  crackLine(fx, cue.pos, cue.dir, 1.6 + 5.5 * s, 0.07 + 0.05 * s, (cue.owner * 131 + Math.round(fx.sim.time * 60)) | 0);
  fx.feel.shake(0.1 + 0.3 * s, cue.pos);
  if (mine) fx.feel.kick(-(0.5 + 1.3 * s));
});

/** Three small blocks circling a fist (first person: drawn with the arms). */
function fistBlocks(seed: number): THREE.Group {
  const g = new THREE.Group();
  const orbit = new THREE.Group();
  const m = mats();
  for (let i = 0; i < 3; i++) {
    const b = new THREE.Mesh(boxGeo(), i === 2 ? m.terra : m.slate);
    const a = (i / 3) * Math.PI * 2 + seed;
    b.position.set(Math.cos(a) * 0.14, (i - 1) * 0.012, Math.sin(a) * 0.14);
    b.rotation.set(a * 2, a * 3, a);
    b.scale.set(0.026, 0.018, 0.02);
    b.renderOrder = RENDER_ORDER.firstPerson;
    b.frustumCulled = false;
    orbit.add(b);
  }
  // (her gauntlets are big: the ring stands upright, facing the eye, so the stones pass round the fist's outline)
  orbit.rotation.set(Math.PI / 2 - 0.3, 0, 0);
  g.add(orbit);
  return g;
}

/** The wind-up of a stomp cast: fists up, stones lifting off the ground round her, blocks circling her fists. */
class StompRise implements ActionView {
  private readonly id: number;
  private readonly mine: boolean;
  private readonly lift: ParticleEmitter;
  private readonly chalk: ParticleEmitter[] = [];
  private readonly fists: THREE.Group[] = [];
  private readonly inward: ParticleEmitter | null;
  private readonly loop: LoopHandle | null;
  private t = 0;
  private pulse = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, ev: ActionEvent, private readonly power: number, private readonly ult: boolean) {
    const vfx = fx.vfx;
    const id = this.id = ev.f.id;
    const mine = this.mine = fx.viewId === id;
    const reach = ult ? 2.2 : 0.55 + power * 0.5;
    this.lift = vfx.emitter(LIFT, { jitter: v3(reach, 0.04, reach) });
    this.lift.rate = 0;
    for (const s of [-1, 1] as const) {
      if (mine) {
        const g = fistBlocks(id + s);
        g.scale.setScalar(0.3);
        if (fx.fpHold(id, s, g)) this.fists.push(g);
      } else {
        const e = vfx.emitter(CHALK_FALL, { scale: 1.6 });
        e.rate = 14;
        this.chalk.push(e);
      }
    }
    this.inward = ult ? vfx.emitter(INWARD) : null;
    if (this.inward) this.inward.rate = fx.quality === 'low' ? 30 : 60;
    this.loop = ult || ev.ability.hold ? sfxLoop(fx.audio, 'earth.charge', mine ? null : fx.feet(id, tA), 0.4, 0.6) : null;
    if (!ult) sfx(fx.audio, 'foot.rock', mine ? null : fx.feet(id, tA), 0.4, 0.8);
    this.update(0, ev.charge);
  }

  update(dt: number, charge: number): void {
    if (this.done) return;
    const fx = this.fx;
    this.t += dt;
    const ramp = Math.min(1, this.t / 0.3);
    const feet = fx.feet(this.id, tA);
    this.lift.position.set(feet.x, feet.y + 0.05, feet.z);
    this.lift.rate = (10 + 30 * this.power + 20 * charge) * (0.3 + 0.7 * ramp);
    for (let i = 0; i < this.fists.length; i++) {
      const g = this.fists[i];
      g.scale.setScalar(0.3 + 0.7 * ramp + 0.25 * charge);
      g.children[0].rotation.y += dt * (5 + 9 * ramp + 8 * charge) * (i === 0 ? 1 : -1);
    }
    for (let i = 0; i < this.chalk.length; i++) {
      const h = fx.hand(this.id, i === 0 ? -1 : 1, tB);
      this.chalk[i].position.set(h.x, h.y, h.z);
    }
    if (this.inward) this.inward.position.set(feet.x, feet.y + 0.12, feet.z);
    if (this.loop) {
      if (!this.mine) this.loop.setPos(feet);
      this.loop.setPitch(0.6 + 0.5 * ramp + 0.4 * charge);
      this.loop.setVolume(0.35 + 0.35 * ramp);
    }
    if (this.ult && (this.pulse -= dt) <= 0) {
      this.pulse = 0.12;
      fx.feel.shake(0.05 + 0.1 * Math.min(1, this.t / 0.7), feet);
    }
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    this.lift.stop();
    this.inward?.stop();
    for (let i = 0; i < this.chalk.length; i++) this.chalk[i].stop();
    for (let i = 0; i < this.fists.length; i++) this.fx.fpRelease(this.fists[i]);
    this.loop?.stop(0.12);
  }
}

// ---------------------------------------------------------------------------
// Strike: Brick Fists
// ---------------------------------------------------------------------------

const BRICK_SHAPE: Vec3 = v3(0.5, 0.42, 1);

skinAction('ottoline.brickFists', (fx, ev) => {
  watch(fx);
  if (ev.phase !== 'release') return;
  const vfx = fx.vfx, mine = ev.f.id === fx.viewId;
  const hook = ev.step === 1;
  const at = fx.hand(ev.f.id, hook ? 1 : -1, tA);
  const aim = fx.sim.aimDir(ev.f, tB);
  const lead = mine ? 0.55 : 0.3;
  at.x += aim.x * lead; at.y += aim.y * lead; at.z += aim.z * lead;
  // the fist throws a brick's worth of stone ahead of itself, as far as the blow reaches
  const len = (hook ? 0.36 : 0.27) * (mine ? 0.8 : 1);
  vfx.meshEffect({
    geometry: boxGeo(), material: BRICK_FX, position: at, direction: aim, shape: BRICK_SHAPE, scale: [len * 0.6, len, 'outCubic'],
    erode: [-1, -1, -0.2, 1], life: 0.13, velocity: setV(tC, aim.x * 19, aim.y * 19, aim.z * 19), roll: hook ? 0.5 : -0.3,
  });
  puff(vfx, GRIT, at, 0.5, undefined, hook ? 0.5 : 0.3, aim, setV(tC, aim.x * 5, aim.y * 5, aim.z * 5));
  puff(vfx, DUST, at, mine ? 0.25 : 0.45, undefined, 0.4);
  sfx(fx.audio, 'earth.cast.light', mine ? null : at, hook ? 0.65 : 0.5, hook ? 0.82 : 1.1);
  if (mine) fx.feel.kick(hook ? 0.9 : 0.5, hook ? -0.7 : 0.35);
});

skinHit('ottoline.brickFists', (fx, res) => {
  const vfx = fx.vfx, hook = res.damage > 20;
  // a brick's "clack" and a puff of grit
  setV(tA, -res.dir.x, 0.5, -res.dir.z);
  chunks(vfx, res.point, hook ? 5 : 3, SLATE, 0.07, 4, tA, 1);
  puff(vfx, GRIT, res.point, 0.6, undefined, hook ? 0.7 : 0.4, tA);
  puff(vfx, DUST, res.point, fitToEye(res.point, hook ? 0.7 : 0.5, 0.25), undefined, 0.6);
  sfx(fx.audio, 'earth.impact.light', res.attacker === fx.viewId ? null : res.point, hook ? 0.75 : 0.55, hook ? 0.9 : 1.3);
  if (res.attacker === fx.viewId) fx.feel.hitStop(hook ? 0.06 : 0.04);
});

// ---------------------------------------------------------------------------
// Heavy: Lintel
// ---------------------------------------------------------------------------

/** Four chalk strokes that draw a rectangle one after another. `p` 0–4: how many are drawn. */
function drawFrame(g: THREE.Group, w: number, h: number, t: number, p: number): void {
  for (let i = 0; i < 4; i++) {
    const bar = g.children[i];
    const f = Math.max(0.001, clamp01(p - i));
    if (i === 0) { bar.position.set(-w / 2 + (f * w) / 2, -h / 2, 0); bar.scale.set(f * w, t, t * 0.5); }
    else if (i === 1) { bar.position.set(w / 2, -h / 2 + (f * h) / 2, 0); bar.scale.set(t, f * h, t * 0.5); }
    else if (i === 2) { bar.position.set(w / 2 - (f * w) / 2, h / 2, 0); bar.scale.set(f * w, t, t * 0.5); }
    else { bar.position.set(-w / 2, h / 2 - (f * h) / 2, 0); bar.scale.set(t, f * h, t * 0.5); }
    bar.visible = p > i;
  }
}

/** The charge of Lintel: a chalk rectangle sketched round her raised fist, brighter and heavier the longer she holds. */
class LintelCharge implements ActionView {
  private readonly id: number;
  private readonly mine: boolean;
  private readonly frame = new THREE.Group();
  private readonly sketch = new THREE.Group();
  private readonly mat: THREE.ShaderMaterial;
  private readonly held: boolean;
  private readonly inner: StompRise;
  private readonly chalk: ParticleEmitter;
  private t = 0;
  private full = false;
  private done = false;

  constructor(private readonly fx: FxCtx, ev: ActionEvent) {
    const vfx = fx.vfx;
    const id = this.id = ev.f.id;
    this.mine = fx.viewId === id;
    this.inner = new StompRise(fx, ev, 0.5, false);
    const mat = this.mat = vfx.effectMaterial({ color: CHALK, intensity: 1.1, opaque: 0.9, tile: [5, 1], scroll: [0, 0], erode: 0.12, softness: 0.1 });
    for (let i = 0; i < 4; i++) {
      const bar = new THREE.Mesh(boxGeo(), mat);
      bar.renderOrder = RENDER_ORDER.firstPerson + 2;
      bar.frustumCulled = false;
      this.sketch.add(bar);
    }
    this.frame.add(this.sketch);
    this.held = fx.fpHold(id, 1, this.frame);
    if (this.held) {
      // drawn round the gauntlet and just beyond it, leaning in from the edge of the view
      this.sketch.position.set(-0.06, 0.02, -0.05);
      this.sketch.rotation.z = 0.07;
    } else {
      fx.scene.add(this.frame);
    }
    this.chalk = vfx.emitter(CHALK_FALL, { scale: this.mine ? 0.8 : 2 });
    this.chalk.rate = 0;
    this.update(0, ev.charge);
  }

  update(dt: number, charge: number): void {
    if (this.done) return;
    const fx = this.fx;
    this.t += dt;
    this.inner.update(dt, charge);
    // the outline is finished by the time the slab can be dropped; holding on thickens the stroke
    const p = Math.min(4, (this.t / 0.55) * 4);
    const pulse = 1 + 0.08 * Math.sin(this.t * (10 + charge * 14));
    const hand = fx.hand(this.id, 1, tA);
    if (this.held) {
      drawFrame(this.sketch, 0.27, 0.19, (0.004 + 0.005 * charge) * pulse, p);
    } else {
      const f = fx.sim.fighters.get(this.id);
      drawFrame(this.sketch, 0.62, 0.4, (0.022 + 0.02 * charge) * pulse, p);
      this.frame.position.set(hand.x, hand.y + 0.05, hand.z);
      if (f) this.frame.rotation.y = f.body.yaw;
    }
    this.mat.uniforms.uColorP.value.y = 1 + 0.9 * charge;
    this.chalk.position.set(hand.x, hand.y, hand.z);
    this.chalk.rate = 10 + 26 * charge;
    if (!this.full && charge >= 0.999) {
      // fully charged: the stroke snaps bright
      this.full = true;
      puff(fx.vfx, CHALK_FALL, hand, this.mine ? 1 : 2.5, undefined, 3);
      sfx(fx.audio, 'earth.impact.light', this.mine ? null : hand, 0.5, 1.6);
      if (!this.mine) flashAt(fx.vfx, hand, 0.5, CHALK, 0.1, false);
    }
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    this.inner.end();
    this.chalk.stop();
    if (this.held) this.fx.fpRelease(this.frame); else this.frame.removeFromParent();
    this.mat.dispose();
  }
}

skinAction('ottoline.lintel', (fx, ev) => {
  watch(fx);
  if (ev.phase === 'windup') return new LintelCharge(fx, ev);
  const mine = ev.f.id === fx.viewId;
  const hand = fx.hand(ev.f.id, 1, tA);
  if (ev.phase === 'release') {
    // the sketch comes off her hand in a puff of chalk; the stomp cue does the rest
    puff(fx.vfx, CHALK_FALL, hand, mine ? 1.2 : 3, undefined, 2 + 2 * ev.charge, UP);
    sfx(fx.audio, 'earth.cast.heavy', mine ? null : hand, 0.6 + 0.3 * ev.charge, 0.9 - 0.15 * ev.charge);
    if (mine) fx.feel.punchFov(1.5 + 1.5 * ev.charge);
  } else if (ev.phase === 'cancel') {
    puff(fx.vfx, CHALK_FALL, hand, mine ? 1 : 2, undefined, 1.5);
  }
});

const LINTEL_DROP = 8;
const LINTEL_HOLD = 1;

/** The slab on its way down, and the square shadow it falls toward. */
class LintelView implements EntityView<Zone> {
  private readonly group = new THREE.Group();
  private readonly mesh: THREE.InstancedMesh;
  private readonly shadow: THREE.Mesh;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly blocks: Blk[] = [];
  private readonly crumbs: ParticleEmitter;
  private readonly th: number;
  private readonly ground: number;
  private readonly charge: number;
  private readonly life: number;
  private readonly lx: number;
  private readonly lz: number;
  private t: number;

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx;
    const charge = this.charge = clamp01(z.charge);
    const th = this.th = 0.5 + 0.45 * charge;
    const lx = this.lx = z.radius * 1.66, lz = this.lz = z.radius * 1.16;
    this.ground = floorAt(fx, z.pos.x, z.pos.z, z.pos.y);
    this.life = Math.max(0.1, z.until - z.born);
    this.t = Math.max(0, fx.sim.time - z.born);
    // six stones in two rows on a bed of mortar
    const rnd = seeded(z.id);
    const blocks = this.blocks;
    const core = blk(0, 0, 0, lx - 0.07, th - 0.07, lz - 0.07, 0, MORTAR, 1);
    core.core = true; core.fixed = true;
    blocks.push(core);
    const jz = (rnd() - 0.5) * lz * 0.24;
    for (let row = 0; row < 2; row++) {
      const z0 = row === 0 ? -lz / 2 : jz, z1 = row === 0 ? jz : lz / 2;
      let from = -lx / 2;
      for (let k = 0; k < 3; k++) {
        const to = k === 2 ? lx / 2 : -lx / 2 + (lx * (k + 1)) / 3 + (rnd() - 0.5) * lx * 0.12;
        const b = blk((from + to) / 2, 0, (z0 + z1) / 2, to - from - GAP, th, z1 - z0 - GAP, 0, k === 1 && row === 0 ? SLATE_DARK : SLATE, 0.86 + rnd() * 0.24);
        b.tilt = (rnd() - 0.5) * 0.16; b.roll = (rnd() - 0.5) * 0.16;
        blocks.push(b);
        from = to;
      }
    }
    const mesh = this.mesh = new THREE.InstancedMesh(boxGeo(), mats().stone, blocks.length);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      _p.set(b.x, b.y, b.z); _s.set(b.sx, b.sy, b.sz);
      mesh.setMatrixAt(i, _m.compose(_p, _q.identity(), _s));
      mesh.setColorAt(i, _c.setHex(b.color).multiplyScalar(b.shade));
    }
    this.group.add(mesh);
    this.group.rotation.y = z.yaw;
    const sm = this.shadowMat = new THREE.MeshBasicMaterial({ color: 0x14110e, transparent: true, opacity: 0.1, depthWrite: false });
    const sh = this.shadow = new THREE.Mesh(boxGeo(), sm);
    sh.renderOrder = RENDER_ORDER.decals + 1;
    sh.rotation.y = z.yaw;
    sh.position.set(z.pos.x, this.ground + 0.035, z.pos.z);
    fx.scene.add(this.group, sh);
    this.crumbs = vfx.emitter(GRIT, { jitter: v3(lx * 0.4, 0.1, lz * 0.4), speed: [0.2, 1], scale: 0.9 });
    this.crumbs.rate = 26;
    this.update(0, z);
    if (this.t < 0.2) {
      // it comes out of nowhere eight metres up: a slap of chalk dust marks where
      const at = setV(tA, z.pos.x, this.group.position.y, z.pos.z);
      puff(vfx, DUST, at, 1.6, undefined, 1.4);
      puff(vfx, CHALK_FALL, at, 5, undefined, 3);
      sfx(fx.audio, 'earth.cast.light', at, 0.7, 0.6);
    }
  }

  update(dt: number, z: Zone): void {
    this.t += dt;
    const k = clamp01(this.t / this.life);
    const y = this.ground + this.th / 2 + LINTEL_DROP * (1 - k * k);
    this.group.position.set(z.pos.x, y, z.pos.z);
    this.group.scale.setScalar(0.55 + 0.45 * clamp01(this.t / 0.09));
    const grow = 1.12 - 0.12 * k;
    this.shadow.scale.set(this.lx * grow, 0.01, this.lz * grow);
    this.shadowMat.opacity = 0.1 + 0.5 * k * k;
    this.crumbs.position.set(z.pos.x, y - this.th / 2, z.pos.z);
  }

  end(reason: RemoveReason, pos: Vec3): void {
    const fx = this.fx, vfx = fx.vfx;
    this.crumbs.stop();
    const at = setV(tA, pos.x, this.ground + 0.1, pos.z);
    if (reason === 'expire') {
      this.land(pos);
      const s = 0.6 + 0.4 * this.charge, r = this.lx / 1.66;
      ring(vfx, at, r * 1.15, CREAM, 0.42, 1, 0.8);
      puff(vfx, DUST_FRONT, at, 1.2, undefined, fx.quality === 'low' ? 0.7 : 1.2);
      puff(vfx, DUST_RING, at, 1.5 * s, undefined, 1.2);
      puff(vfx, DUST, setV(tB, pos.x, this.ground + 0.5, pos.z), fitToEye(tB, 1.8, 0.4), undefined, 1.5);
      chunks(vfx, setV(tB, pos.x, this.ground + 0.3, pos.z), fx.quality === 'low' ? 6 : 12, SLATE, 0.16, 8, UP, 1.3);
      stamp(vfx, 'crack', at, r * 1.1, 7, CREAM, 1);
      flashAt(vfx, setV(tB, pos.x, this.ground + 0.4, pos.z), 1.2, CHALK, 0.08, false);
      sfx(fx.audio, 'earth.explode', at, 0.7 + 0.3 * this.charge, 0.8);
      sfx(fx.audio, 'land.hard', at, 0.8, 0.6);
      sfx(fx.audio, 'tile.crumble', at, 0.6, 0.9, 0.06);
      fx.feel.shake(0.45 + 0.25 * this.charge, pos);
    } else {
      puff(vfx, DUST, setV(tB, pos.x, this.group.position.y, pos.z), 1.5, undefined, 1.5);
    }
    this.group.removeFromParent();
    this.shadow.removeFromParent();
    this.mesh.dispose();
    this.shadowMat.dispose();
  }

  /** It hits the ground: it breaks up, or (fully charged) it beds in round their feet for the Root and then breaks up. */
  private land(pos: Vec3): void {
    const fx = this.fx, r = rubbleOf(fx), blocks = this.blocks, gy = this.ground;
    const full = this.charge >= 0.999;
    const yaw = this.group.rotation.y, cs = Math.cos(yaw), sn = Math.sin(yaw);
    const low = fx.quality === 'low';
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      const wx = pos.x + b.x * cs + b.z * sn, wz = pos.z - b.x * sn + b.z * cs;
      _c.setHex(b.color).multiplyScalar(b.shade);
      if (b.core) {
        if (full) { _q.setFromAxisAngle(Y_AXIS, yaw); r.add(SINK, wx, gy + 0.26 - this.th / 2, wz, _q, b.sx, b.sy, b.sz, 0, -1.2, 0, 0, _c, LINTEL_HOLD, 1, gy - 0.02); }
        continue;
      }
      const l = Math.hypot(b.x, b.z) || 1;
      const ox = (b.x * cs + b.z * sn) / l, oz = (-b.x * sn + b.z * cs) / l;
      if (full) {
        // cracked across and sunk to the shins of whoever is under it
        _q.setFromEuler(_e.set(b.tilt, yaw, b.roll));
        const out = 0.6 + Math.random();
        r.add(FALL, wx + ox * 0.05, gy + 0.3 - this.th / 2, wz + oz * 0.05, _q, b.sx, b.sy, b.sz, ox * out, 1.5 + Math.random() * 1.5, oz * out, 2, _c, LINTEL_HOLD + Math.random() * 0.15, 1.6);
      } else {
        _q.setFromAxisAngle(Y_AXIS, yaw);
        const out = 2 + Math.random() * 3;
        // the six stones split again as they fly
        const parts = low ? 1 : 2;
        for (let k = 0; k < parts; k++) {
          const off = parts === 1 ? 0 : (k - 0.5) * b.sx * 0.5;
          r.add(FALL, wx + off * cs, gy + this.th / 2, wz - off * sn, _q, b.sx / parts - 0.02, b.sy, b.sz, ox * out + (Math.random() - 0.5) * 2, 2.5 + Math.random() * 3,
            oz * out + (Math.random() - 0.5) * 2, 4 + Math.random() * 4, _c, 0, 2 + Math.random());
        }
      }
    }
  }
}

skinZone('ottoline.lintel', (fx, z) => {
  watch(fx);
  return new LintelView(fx, z);
});

skinCue('ottoline.lintelLand', (fx, cue) => {
  // (the falling slab's own view plays the landing; this marks the collar when it pins)
  if (cue.dur < 0.9) return;
  const at = setV(tA, cue.pos.x, floorAt(fx, cue.pos.x, cue.pos.z, cue.pos.y) + 0.3, cue.pos.z);
  ring(fx.vfx, at, cue.scale, CHALK, 0.5, 1.5, 0.3);
  sfx(fx.audio, 'earth.construct.rise', at, 0.4, 1.5);
});

// ---------------------------------------------------------------------------
// Signature: Hod Toss
// ---------------------------------------------------------------------------

/** A rough-dressed boulder: a squared block with two smaller ones still stuck to it. Unit size about 1 across. */
function boulder(): THREE.Group {
  const g = new THREE.Group(), m = mats();
  const a = new THREE.Mesh(boxGeo(), m.slate);
  a.scale.set(1, 0.78, 0.82);
  const b = new THREE.Mesh(boxGeo(), m.dark);
  b.scale.set(0.5, 0.46, 0.5); b.position.set(0.34, 0.26, 0.2); b.rotation.set(0.4, 0.5, 0.2);
  const c = new THREE.Mesh(boxGeo(), m.dark);
  c.scale.set(0.46, 0.4, 0.52); c.position.set(-0.32, -0.24, 0.26); c.rotation.set(-0.3, 0.2, 0.5);
  g.add(a, b, c);
  for (const o of g.children) { o.frustumCulled = false; (o as THREE.Mesh).castShadow = true; }
  return g;
}

/** The boulder in her right hand between the stomp and the throw. */
class HeldBoulder implements ActionView {
  private readonly rock = boulder();
  private readonly held: boolean;
  private readonly id: number;
  private t = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, ev: ActionEvent) {
    this.id = ev.f.id;
    this.held = fx.fpHold(this.id, 1, this.rock);
    if (this.held) {
      for (const o of this.rock.children) { o.renderOrder = RENDER_ORDER.firstPerson; (o as THREE.Mesh).castShadow = false; }
    } else {
      fx.scene.add(this.rock);
    }
    this.update(0);
  }

  update(dt: number): void {
    if (this.done) return;
    this.t += dt;
    const k = outBack(this.t / 0.14);
    if (this.held) {
      // (camera space: sat on the palm, clear of the middle of the view)
      this.rock.scale.setScalar(0.15 * k);
      this.rock.rotation.set(0.3, this.t * 1.5, 0.2);
    } else {
      const h = this.fx.hand(this.id, 1, tA);
      this.rock.position.set(h.x, h.y + 0.12, h.z);
      this.rock.scale.setScalar(0.5 * k);
      this.rock.rotation.set(0.3, this.t * 1.5, 0.2);
    }
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    if (this.held) this.fx.fpRelease(this.rock); else this.rock.removeFromParent();
  }
}

skinAction('ottoline.hodToss', (fx, ev) => {
  watch(fx);
  const mine = ev.f.id === fx.viewId;
  if (ev.step === 0) {
    if (ev.phase === 'windup') return new StompRise(fx, ev, 0.4, false);
    return;
  }
  if (ev.phase === 'windup') return new HeldBoulder(fx, ev);
  if (ev.phase === 'release') {
    const hand = fx.hand(ev.f.id, 1, tA);
    puff(fx.vfx, DUST, hand, mine ? 0.25 : 0.5, undefined, 0.5);
    puff(fx.vfx, GRIT, hand, 0.5, undefined, 0.4);
    sfx(fx.audio, 'earth.cast.heavy', mine ? null : hand, 0.6, 1.05);
    if (mine) { fx.feel.kick(1.3, 0.4); fx.feel.punchFov(1.5); }
  }
});

skinCue('ottoline.hodLift', (fx, cue) => {
  watch(fx);
  const vfx = fx.vfx;
  // a boulder pops out of the ground under her hand and up into it
  const gy = floorAt(fx, cue.pos.x, cue.pos.z, cue.pos.y - 1.2);
  const from = setV(tA, cue.pos.x, gy, cue.pos.z);
  const size = fitToEye(cue.pos, Math.max(0.2, cue.scale), 0.3, 0.05);
  const dur = Math.max(0.08, cue.dur);
  vfx.meshEffect({
    geometry: boxGeo(), material: BRICK_FX, position: from, direction: UP, shape: BRICK_SHAPE, scale: [size * 0.5, size * 1.1, 'outBack'], erode: [-1, -1, -1, 0.4], life: dur,
    velocity: setV(tB, 0, (cue.pos.y - gy) / dur, 0), spin: 6,
  });
  from.y += 0.1;
  puff(vfx, GRIT, from, 0.8, undefined, 0.8);
  puff(vfx, DUST, from, fitToEye(from, 0.7, 0.3), undefined, 0.7);
  stamp(vfx, 'crack', from, 0.45, 4, CREAM, 0.8);
  sfx(fx.audio, 'earth.impact.light', cue.owner === fx.viewId ? null : from, 0.6, 0.85);
});

class HodView implements EntityView<Projectile> {
  private readonly rock = boulder();
  private readonly crumbs: ParticleEmitter;
  private readonly dust: ParticleEmitter;
  private readonly size: number;
  private readonly axis = new THREE.Vector3(1, 0, 0);
  private t = 0;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    this.size = Math.max(0.2, p.radius) * 1.38;
    // it tumbles forward over its own line of flight
    this.axis.set(p.vel.z, 0, -p.vel.x);
    if (this.axis.lengthSq() < 1e-6) this.axis.set(1, 0, 0); else this.axis.normalize();
    this.crumbs = fx.vfx.emitter(GRIT, { speed: [0.3, 1.4], scale: 0.8, life: [0.6, 1.1] });
    this.crumbs.rate = 20;
    this.dust = fx.vfx.emitter(DUST, { scale: 0.45, life: [0.5, 0.9] });
    this.dust.rate = 12;
    fx.scene.add(this.rock);
    this.update(0, p);
  }

  update(dt: number, p: Projectile): void {
    this.t += dt;
    const rock = this.rock;
    rock.visible = !p.stopped;
    rock.position.set(p.pos.x, p.pos.y, p.pos.z);
    // thrown from the hand it starts small, so it never fills the thrower's view
    rock.scale.setScalar(this.size * (0.25 + 0.75 * clamp01(this.t / 0.16)));
    rock.rotateOnWorldAxis(this.axis, -dt * 5.5);
    this.crumbs.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.dust.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.crumbs.enabled = this.dust.enabled = !p.stopped;
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    const fx = this.fx, vfx = fx.vfx;
    this.crumbs.stop();
    this.dust.stop();
    this.rock.removeFromParent();
    if (reason === 'cancel') return;
    const n = normal ?? UP;
    const blast = 1.8;
    // "tock", then the crumble: it bursts into blocks and a puff the size of its blast
    scatterBlocks(fx, pos, 7, 0.24, 4.5, SLATE, n, 2);
    chunks(vfx, pos, fx.quality === 'low' ? 5 : 9, SLATE, 0.13, 6.5, n, 1.3);
    puff(vfx, DUST, pos, fitToEye(pos, 1.5, 0.4), undefined, 1.6);
    puff(vfx, GRIT, pos, 1, undefined, 1.2, n);
    ring(vfx, pos, blast, CREAM, 0.32, 1, 0.7, n, 0.6);
    if (n.y > 0.5) {
      puff(vfx, DUST_RING, setV(tA, pos.x, pos.y + 0.05, pos.z), 0.9);
      stamp(vfx, 'crack', pos, blast * 0.75, 6, CREAM, 0.9);
    }
    flashAt(vfx, pos, 0.7, CHALK, 0.07, false);
    sfx(fx.audio, 'earth.impact.heavy', pos, 0.85, 1.2);
    sfx(fx.audio, 'tile.crumble', pos, 0.7, 1, 0.05);
    fx.feel.shake(0.3, pos);
  }
}

skinProjectile('ottoline.hodToss', (fx, p) => {
  watch(fx);
  return new HodView(fx, p);
});

// ---------------------------------------------------------------------------
// Technique 1: Buttress (the eruption; the pillar itself is the construct above)
// ---------------------------------------------------------------------------

skinAction('ottoline.buttress', (fx, ev) => {
  watch(fx);
  if (ev.phase === 'windup') return new StompRise(fx, ev, 0.6, false);
});

skinCue('ottoline.buttress', (fx, cue) => {
  watch(fx);
  const vfx = fx.vfx, rose = cue.scale > 0.5;
  const at = setV(tA, cue.pos.x, cue.pos.y + 0.2, cue.pos.z);
  chunks(vfx, at, fx.quality === 'low' ? 5 : rose ? 10 : 7, SLATE, 0.18, rose ? 8 : 5.5, UP, 0.9);
  puff(vfx, DUST_RING, at, rose ? 1.2 : 0.9);
  puff(vfx, GRIT, at, 1.2, undefined, 1.5);
  if (!rose) {
    // no room for a pillar: the ground only bucks
    puff(vfx, DUST, at, 1.4, undefined, 1.5);
    stamp(vfx, 'crack', cue.pos, 1.3, 5, CREAM, 0.9);
    sfx(fx.audio, 'earth.impact.heavy', at, 0.8, 0.8);
  }
  fx.feel.shake(rose ? 0.25 : 0.3, cue.pos);
});

// ---------------------------------------------------------------------------
// Technique 2: Mortar Grip
// ---------------------------------------------------------------------------

const MOUND_SHAPE: Vec3 = v3(1, 1, 0.8);
const LIP_SHAPE: Vec3 = v3(0.66, 0.66, 0.6);
const GRIP_SHAPE: Vec3 = v3(0.62, 0.62, 0.5);
const FINGER_SHAPE: Vec3 = v3(0.12, 0.12, 0.8);

skinAction('ottoline.mortarGrip', (fx, ev) => {
  watch(fx);
  if (ev.phase === 'windup') return new StompRise(fx, ev, 0.6, false);
  if (ev.phase === 'release') {
    // the heel squeezes mortar out of the ground ahead of her
    const feet = fx.feet(ev.f.id, tA), aim = fx.sim.aimDir(ev.f, tB);
    const l = Math.hypot(aim.x, aim.z) || 1;
    setV(tC, feet.x + (aim.x / l) * 0.6, feet.y + 0.1, feet.z + (aim.z / l) * 0.6);
    puff(fx.vfx, SLURRY, tC, 1, undefined, 1, setV(tD, aim.x / l, 0.8, aim.z / l));
    sfx(fx.audio, 'splash.small', ev.f.id === fx.viewId ? null : tC, 0.5, 0.6);
  }
});

/** The wave: a low mound of wet mortar rolling along the ground, flinging flecks and leaving a smear. */
class MortarView implements EntityView<Projectile> {
  private readonly mound: MeshEffectHandle;
  private readonly lip: MeshEffectHandle;
  private readonly spray: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly r: number;
  private sx: number;
  private sz: number;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    const r = this.r = Math.max(0.4, p.radius);
    const at = this.where(p, tA);
    this.mound = vfx.meshEffect({ geometry: vfx.geo.dome, material: MORTAR_WET, position: at, direction: UP, shape: MOUND_SHAPE, scale: [0.3, 1, 'outBack'], life: Infinity, intro: 0.12 });
    this.lip = vfx.meshEffect({ geometry: vfx.geo.dome, material: MORTAR_WET, position: at, direction: UP, shape: LIP_SHAPE, scale: [0.3, 1, 'outBack'], life: Infinity, intro: 0.12, roll: 1.3 });
    this.mound.setScale(r);
    this.lip.setScale(r);
    this.spray = vfx.emitter(SLURRY, { spread: 1.1, scale: 0.8 });
    this.spray.rate = fx.quality === 'low' ? 24 : 46;
    this.loop = sfxLoop(fx.audio, 'earth.travel', at, 0.6, 0.7);
    this.sx = at.x; this.sz = at.z;
    stamp(vfx, 'wet', at, r, 3.2, WET_DARK, 0.9);
    this.update(0, p);
  }

  private where(p: Projectile, out: Vec3): Vec3 {
    return setV(out, p.pos.x, floorAt(this.fx, p.pos.x, p.pos.z, p.pos.y - p.radius) + 0.02, p.pos.z);
  }

  update(_dt: number, p: Projectile): void {
    const at = this.where(p, tA);
    const l = Math.hypot(p.vel.x, p.vel.z) || 1;
    this.mound.setPosition(at);
    // a smaller roll of it runs just ahead: the bow of the wave
    this.lip.setPosition(setV(tB, at.x + (p.vel.x / l) * this.r * 0.75, at.y, at.z + (p.vel.z / l) * this.r * 0.75));
    this.spray.position.set(tB.x, at.y + 0.2, tB.z);
    this.spray.velocity.set(p.vel.x * 0.35, 1, p.vel.z * 0.35);
    this.loop.setPos(at);
    if (Math.hypot(at.x - this.sx, at.z - this.sz) > this.r * 1.3) {
      this.sx = at.x; this.sz = at.z;
      stamp(this.fx.vfx, 'wet', at, this.r * 0.95, 3.2, WET_DARK, 0.9);
    }
  }

  end(reason: RemoveReason, pos: Vec3): void {
    const fx = this.fx;
    this.mound.stop(0.25);
    this.lip.stop(0.2);
    this.spray.stop();
    this.loop.stop(0.15);
    if (reason === 'cancel') return;
    // it slumps where it stops
    setV(tA, pos.x, floorAt(fx, pos.x, pos.z, pos.y - this.r) + 0.15, pos.z);
    puff(fx.vfx, SLURRY, tA, 1.1, undefined, 1.2);
    stamp(fx.vfx, 'wet', tA, this.r * 1.3, 4, WET_DARK, 1);
    sfx(fx.audio, 'splash.small', tA, 0.45, 0.55);
  }
}

skinProjectile('ottoline.mortarGrip', (fx, p) => {
  watch(fx);
  return new MortarView(fx, p);
});

skinCue('ottoline.mortarGripCatch', (fx, cue) => {
  watch(fx);
  const vfx = fx.vfx;
  const victim = fx.sim.fighters.get(cue.target);
  const hold = Math.max(0.4, cue.dur);
  const at = victim ? victim.body.pos : cue.pos;
  const mine = cue.target === fx.viewId;
  // a hand of mortar closes round the ankles and is dragged along with them; it pales as it sets
  vfx.meshEffect({
    geometry: vfx.geo.dome, material: MORTAR_SET, position: at, direction: UP, shape: GRIP_SHAPE, scale: [0.4, 1, 'outBack'], glow: [0.7, 0.75, 1.1, 1.15, 1.15],
    erode: [-0.3, -0.3, -0.3, -0.3, 0.7], life: hold, follow: at,
  });
  if (!mine) {
    const fingers = fx.quality === 'low' ? 3 : 5;
    for (let i = 0; i < fingers; i++) {
      const a = (i / fingers) * Math.PI * 2 + cue.target;
      vfx.meshEffect({
        geometry: vfx.geo.hexPrism, material: MORTAR_SET, position: at, direction: setV(tB, Math.cos(a) * 0.55, 1, Math.sin(a) * 0.55), shape: FINGER_SHAPE,
        scale: [0.2, 1, 'outBack'], glow: [0.7, 0.75, 1.1, 1.15, 1.15], erode: [-0.3, -0.3, -0.3, -0.3, 0.7], life: hold, follow: at, delay: 0.03 * i,
      });
    }
  }
  setV(tA, cue.pos.x, cue.pos.y + 0.2, cue.pos.z);
  puff(vfx, SLURRY, tA, mine ? 0.6 : 1.1, undefined, 1.4);
  // the smear it hauls them along
  const dl = Math.hypot(cue.dir.x, cue.dir.z);
  if (dl > 1e-4) {
    for (let k = 0; k < 4; k++) {
      const d = k * 0.95;
      const x = cue.pos.x + (cue.dir.x / dl) * d, z = cue.pos.z + (cue.dir.z / dl) * d;
      stamp(vfx, 'wet', setV(tB, x, cue.pos.y, z), 0.6, 3 + hold, WET_DARK, 1);
    }
  }
  sfx(fx.audio, 'earth.impact.heavy', mine ? null : tA, 0.7, 0.65);
  sfx(fx.audio, 'splash.small', mine ? null : tA, 0.5, 0.7);
  if (mine) fx.feel.shake(0.3);
});

// ---------------------------------------------------------------------------
// Mobility: Shoulder Through
// ---------------------------------------------------------------------------

/** The charge itself: heavy footfalls, a wake of dust, the air tearing past. */
class ShoulderCharge implements ActionView {
  private readonly id: number;
  private readonly mine: boolean;
  private readonly wake: ParticleEmitter;
  private readonly rush: ParticleEmitter | null;
  private readonly trail: RibbonHandle | null;
  private readonly loop: LoopHandle;
  private t = 0;
  private stride = 0.02;
  private done = false;

  constructor(private readonly fx: FxCtx, ev: ActionEvent) {
    const vfx = fx.vfx;
    const id = this.id = ev.f.id;
    const mine = this.mine = fx.viewId === id;
    this.wake = vfx.emitter(DUST, { scale: mine ? 0.6 : 0.9 });
    this.wake.rate = mine ? 20 : 44;
    this.rush = mine ? vfx.emitter(RUSH) : null;
    this.trail = mine ? null : vfx.ribbon({ width: 1.1, life: 0.32, color: CREAM, coreColor: CHALK, intensity: 1, opaque: 0.7, alpha: 0.3, softness: 0.4 });
    const feet = fx.feet(id, tA);
    this.loop = sfxLoop(fx.audio, 'earth.travel', mine ? null : feet, 0.5, 0.8);
    sfx(fx.audio, 'dash', mine ? null : feet, 0.7, 0.75);
    if (mine) { fx.feel.punchFov(4); fx.feel.kick(-1.2); }
    this.update(0);
  }

  update(dt: number): void {
    if (this.done) return;
    const fx = this.fx;
    this.t += dt;
    const feet = fx.feet(this.id, tA);
    this.wake.position.set(feet.x, feet.y + 0.2, feet.z);
    if ((this.stride -= dt) <= 0) {
      // a footfall: she is not light on her feet
      this.stride += 0.105;
      puff(fx.vfx, DUST, feet, this.mine ? 0.5 : 0.9, undefined, 0.6);
      puff(fx.vfx, GRIT, feet, 0.6, undefined, 0.5);
      stamp(fx.vfx, 'crack', feet, 0.38, 3, CREAM, 0.7);
      sfx(fx.audio, 'foot.rock', this.mine ? null : feet, 0.8, 0.72);
      sfx(fx.audio, 'land.hard', this.mine ? null : feet, 0.3, 0.9);
      fx.feel.shake(0.1, feet);
    }
    if (this.trail) this.trail.push(fx.chest(this.id, tB));
    const f = fx.sim.fighters.get(this.id);
    if (this.rush && f) {
      const aim = fx.sim.aimDir(f, tB), cam = fx.camera.position;
      this.rush.position.set(cam.x + aim.x * 9, cam.y + aim.y * 9, cam.z + aim.z * 9);
      this.rush.direction.set(-aim.x, -aim.y, -aim.z);
    }
    if (!this.mine) this.loop.setPos(feet);
    this.loop.setPitch(0.8 + this.t * 1.5);
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    this.wake.stop();
    this.rush?.stop();
    this.trail?.end();
    this.loop.stop(0.12);
  }
}

skinAction('ottoline.shoulderThrough', (fx, ev) => {
  watch(fx);
  const mine = ev.f.id === fx.viewId;
  if (ev.phase === 'windup') {
    // she drops her shoulder and digs a heel in
    const feet = fx.feet(ev.f.id, tA);
    puff(fx.vfx, DUST, feet, mine ? 0.4 : 0.7, undefined, 0.6);
    sfx(fx.audio, 'foot.rock', mine ? null : feet, 0.6, 0.7);
    return;
  }
  if (ev.phase === 'release') return new ShoulderCharge(fx, ev);
  if (ev.phase === 'sustainEnd') {
    // heels in: she skids to a stop
    const feet = fx.feet(ev.f.id, tA), aim = fx.sim.aimDir(ev.f, tB);
    puff(fx.vfx, DUST, feet, mine ? 0.6 : 1.1, undefined, 1.2, setV(tC, aim.x, 0.4, aim.z), setV(tD, aim.x * 3, 0, aim.z * 3));
    puff(fx.vfx, GRIT, feet, 0.8, undefined, 0.8, tC);
    sfx(fx.audio, 'slide', mine ? null : feet, 0.5, 0.8);
  }
});

skinCue('ottoline.shoulderThrough', (fx, cue) => {
  watch(fx);
  // the push-off: the ground gives under her back foot
  const at = setV(tA, cue.pos.x, cue.pos.y + 0.08, cue.pos.z);
  const mine = cue.owner === fx.viewId;
  puff(fx.vfx, DUST, at, mine ? 0.7 : 1.2, undefined, 1.4, setV(tB, -cue.dir.x, 0.5, -cue.dir.z), setV(tC, -cue.dir.x * 3, 0.5, -cue.dir.z * 3));
  puff(fx.vfx, GRIT, at, 0.9, undefined, 1, tB);
  stamp(fx.vfx, 'crack', at, 0.8, 4, CREAM, 0.9);
  ring(fx.vfx, at, 1.6, CREAM, 0.3, 0.9, 0.7, undefined, 0.5);
});

skinHit('ottoline.shoulderThrough', (fx, res) => {
  // a meaty thud
  const vfx = fx.vfx, mine = res.attacker === fx.viewId;
  puff(vfx, DUST, res.point, fitToEye(res.point, 1, 0.3), undefined, 1.2, res.dir, setV(tA, res.dir.x * 4, 1, res.dir.z * 4));
  ring(vfx, res.point, fitToEye(res.point, 1.2, 0.4), CREAM, 0.22, 1.2, 0.5, res.dir, 0.4);
  sfx(fx.audio, 'hit.heavy', mine ? null : res.point, 0.7, 0.8);
  sfx(fx.audio, 'land.hard', mine ? null : res.point, 0.5, 0.7);
  if (mine) { fx.feel.hitStop(0.08); fx.feel.shake(0.35); }
});

skinCue('ottoline.shoulderSmash', (fx, cue) => {
  watch(fx);
  const vfx = fx.vfx, h = Math.max(1, cue.scale);
  // what was it built of?
  let color = 0x9a9488;
  for (const e of fx.sim.entities.values()) {
    if (e.kind !== 'con' || Math.abs(e.pos.x - cue.pos.x) + Math.abs(e.pos.z - cue.pos.z) > 0.6) continue;
    color = e.arch.startsWith('ottoline.') ? SLATE : e.def.element === 'ice' ? 0xbfe6f2 : e.def.element === 'earth' ? 0xa5825a : 0x9a9488;
    break;
  }
  // it goes the way she is going
  const owner = fx.sim.fighters.get(cue.owner);
  const dir = setV(tB, 0, 0.25, -1);
  if (owner) {
    const v = owner.body.vel, l = Math.hypot(v.x, v.z);
    if (l > 0.5) setV(dir, v.x / l, 0.25, v.z / l); else setV(dir, -Math.sin(owner.body.yaw), 0.25, -Math.cos(owner.body.yaw));
  }
  const mid = setV(tA, cue.pos.x, cue.pos.y + Math.min(1.4, h * 0.4), cue.pos.z);
  scatterBlocks(fx, mid, 10, 0.34, 4, color, dir, 6);
  chunks(vfx, mid, fx.quality === 'low' ? 6 : 12, color, 0.18, 9, dir, 1.1);
  const tall = Math.max(1, Math.round(h / 1.4));
  for (let i = 0; i < tall; i++) {
    setV(tC, cue.pos.x, cue.pos.y + ((i + 0.5) / tall) * h, cue.pos.z);
    puff(vfx, DUST, tC, fitToEye(tC, 1.5, 0.4), undefined, 1.3, dir, setV(tD, dir.x * 5, 0, dir.z * 5));
  }
  puff(vfx, DUST_FRONT, setV(tC, cue.pos.x, cue.pos.y + 0.1, cue.pos.z), 1, undefined, 0.8);
  sfx(fx.audio, 'earth.explode', cue.owner === fx.viewId ? null : mid, 0.8, 0.9);
  fx.feel.shake(0.5, cue.pos);
  if (cue.owner === fx.viewId) { fx.feel.hitStop(0.06); fx.feel.kick(-1); }
});

// ---------------------------------------------------------------------------
// Ultimate: Keystone Ring (the pillars are the construct above)
// ---------------------------------------------------------------------------

skinAction('ottoline.keystoneRing', (fx, ev) => {
  watch(fx);
  if (ev.phase === 'windup') return new StompRise(fx, ev, 1, true);
  if (ev.phase === 'release') {
    const mine = ev.f.id === fx.viewId;
    const feet = fx.feet(ev.f.id, tA);
    sfx(fx.audio, 'earth.ult', mine ? null : feet, 1, 0.9);
    sfx(fx.audio, 'ult.cast', mine ? null : feet, 0.9);
    if (mine) fx.feel.punchFov(3);
  }
});

skinCue('ottoline.keystoneRing', (fx, cue) => {
  watch(fx);
  const vfx = fx.vfx, R = Math.max(1, cue.scale);
  const at = setV(tA, cue.pos.x, cue.pos.y + 0.08, cue.pos.z);
  // the quake: ripples run inward across the floor to her feet
  for (let i = 0; i < 2; i++) {
    vfx.meshEffect({ geometry: vfx.geo.ring, material: RIPPLE, position: at, direction: UP, scale: [R, 0.5, 'inQuad'], alpha: [1, 1, 1, 0], life: 0.45, delay: i * 0.13 });
  }
  const n = fx.quality === 'low' ? 4 : 8;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + 0.3;
    setV(tB, cue.pos.x + Math.cos(a) * R * 0.6, cue.pos.y + 0.1, cue.pos.z + Math.sin(a) * R * 0.6);
    puff(vfx, GRIT, tB, 0.9, undefined, 0.7);
    puff(vfx, DUST, tB, 0.8, undefined, 0.5);
  }
  stamp(vfx, 'crack', cue.pos, R * 0.9, Math.max(3, cue.dur), CREAM, 0.8);
  fx.feel.shake(0.7, cue.pos);
});

skinCue('ottoline.keystoneFail', (fx, cue) => {
  watch(fx);
  // no room for it: the chalk circle scuffs out and nothing comes up
  const at = setV(tA, cue.pos.x, cue.pos.y + 0.08, cue.pos.z);
  ring(fx.vfx, at, Math.max(1, cue.scale), CREAM, 0.5, 0.8, 0.6, undefined, 0.3);
  puff(fx.vfx, DUST, at, 1.2, undefined, 1.2);
  sfx(fx.audio, 'tile.crumble', cue.owner === fx.viewId ? null : at, 0.6, 0.7);
});

/** The floor of the ring: a pale ring of dust, a faint cream sheen, and motes rising round her while she stands on it. */
class KeystoneFloor implements EntityView<Zone> {
  private readonly motes: ParticleEmitter;
  private readonly own: ParticleEmitter;
  private readonly sheen: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;
  private k = 0;

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx, r = z.radius;
    const left = Math.max(0.5, z.until - fx.sim.time);
    stamp(vfx, 'dustMark', z.pos, r * 1.08, left, CREAM, 0.85);
    this.motes = vfx.emitter(MOTE, { jitter: v3(r * 0.68, 0.05, r * 0.68) });
    this.motes.rate = fx.quality === 'low' ? 5 : 11;
    this.motes.position.set(z.pos.x, z.pos.y + 0.1, z.pos.z);
    this.own = vfx.emitter(MOTE, { jitter: v3(0.35, 0.25, 0.35) });
    this.own.rate = 0;
    const mat = this.mat = vfx.effectMaterial({ color: CREAM, intensity: 0.7, alpha: 0, tile: [3, 3], scroll: [0.02, 0.03], softness: 0.6, erode: 0.15 });
    const sheen = this.sheen = new THREE.Mesh(vfx.geo.disc, mat);
    sheen.rotation.x = -Math.PI / 2;
    sheen.position.set(z.pos.x, z.pos.y + 0.06, z.pos.z);
    sheen.scale.set(r, r, 1);
    sheen.renderOrder = RENDER_ORDER.decals + 2;
    fx.scene.add(sheen);
  }

  update(dt: number, z: Zone): void {
    const fx = this.fx;
    this.k = Math.min(1, this.k + dt * 2);
    this.mat.uniforms.uShape.value.z = 0.22 * this.k * clamp01((z.until - fx.sim.time) / 0.5);
    const owner = fx.sim.fighters.get(z.owner);
    const on = !!owner && owner.alive && Math.hypot(owner.body.pos.x - z.pos.x, owner.body.pos.z - z.pos.z) <= z.radius;
    if (owner && on) this.own.position.set(owner.body.pos.x, owner.body.pos.y + 0.35, owner.body.pos.z);
    this.own.rate = on ? (z.owner === fx.viewId ? 7 : 16) : 0;
  }

  end(): void {
    this.motes.stop();
    this.own.stop();
    this.sheen.removeFromParent();
    this.mat.dispose();
  }
}

skinZone('ottoline.keystoneGround', (fx, z) => {
  watch(fx);
  return new KeystoneFloor(fx, z);
});
