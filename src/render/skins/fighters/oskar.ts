// Oskar Brandvold, "the Icecutter": hard, faceted, pale ice.
//
// His ice is harvested, not conjured: sawn blocks with clean faces and straight edges, pale glacier blue with slate
// cut lines and white rime where it breaks. Everything is a solid with corners that flies straight, lands with a
// crack and comes apart in shards, chips and cold mist. Nothing here flows, ropes or splashes (that is Ines' water).

import * as THREE from 'three';
import type { LoopHandle } from '../../../audio';
import { v3, type Vec3 } from '../../../core/math';
import { hasProjectile, projectileDef } from '../../../sim/registry';
import type { Construct, Fighter, Projectile, RemoveReason, Zone } from '../../../sim/types';
import { stylizedMaterial } from '../../materials';
import { RENDER_ORDER } from '../../shared';
import {
  ensureMask,
  type EffectParams, type MeshEffectHandle, type ParticleDef, type ParticleEmitter, type ParticleOverrides, type ParticlePreset,
  type RibbonHandle, type Vfx,
} from '../../vfx';
import {
  skinAction, skinConstruct, skinCue, skinHit, skinOwnsGuard, skinProjectile, skinStart, skinZone,
  type ActionView, type ConstructView, type EntityView, type FxCtx,
} from '../api';
import { UP, chunks, copyV, eyeDistance, fitToEye, flashAt, poseSide, ring, setV, sfx, sfxLoop, stamp, unit } from '../util';

// ---------------------------------------------------------------------------
// Palette and materials
// ---------------------------------------------------------------------------

/** Glacier blue: the ice itself. */
const ICE = 0xbfe9f5;
/** Slate: its shadows and cut lines. */
const SLATE = 0x3a4e63;
/** Frost white: rime, breath, anything that shatters. */
const RIME = 0xf2f2f2;

/** Sawn ice: opaque, flat-faced, pale. */
const SAWN: EffectParams = {
  color: 0xa8dcee, intensity: 0.95, opaque: 1, solid: true, flat: true, gloss: 0.45, lit: 0.7, tile: [1.2, 1.2], scroll: [0, 0], softness: 0.05, erode: -0.5,
  heat: 1, heatMix: [0.15, 0.2, 0], heatBias: 0.3,
};
/** Clear ice: the same faces, seen through. */
const CLEAR: EffectParams = { ...SAWN, solid: false, opaque: 0.7, alpha: 0.8, gloss: 0.8, heatBias: 0.5 };
/** A cut line or a shadow in the ice. */
const CUT: EffectParams = { color: SLATE, intensity: 0.9, opaque: 1, alpha: 0.9, tile: [1, 1], scroll: [0, 0], softness: 0.05, erode: -0.5, heat: 1, heatBias: 0.3 };
/** A line or ring of rime. */
const RIME_LINE: EffectParams = {
  color: RIME, intensity: 1.2, opaque: 0.85, alpha: 0.9, tile: [9, 1], scroll: [0, 0], softness: 0.08, erode: 0.18, heat: 1, heatBias: 0.4,
};

// ---------------------------------------------------------------------------
// Geometry (built once)
// ---------------------------------------------------------------------------

/** Flat-faced solid from a list of triangles. */
function facets(tris: readonly number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const n = tris.length / 3;
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { uv[i * 2] = tris[i * 3] * 0.5 + tris[i * 3 + 2] * 0.25; uv[i * 2 + 1] = tris[i * 3 + 1] * 0.5 + tris[i * 3 + 2] * 0.25; }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tris), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return ensureMask(g);
}

/**
 * A chisel-cut sliver along +Z: a rectangular butt at z = -1 (half-width `w`, half-height `h`) drawn out to a
 * vertical edge at z = +1.
 */
function sliver(w: number, h: number): THREE.BufferGeometry {
  const a = [-w, -h, -1], b = [w, -h, -1], c = [w, h, -1], d = [-w, h, -1], e = [0, -h * 0.35, 1], f = [0, h * 0.35, 1];
  const t: number[] = [];
  const tri = (p: number[], q: number[], r: number[]): void => { t.push(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2]); };
  tri(a, d, c); tri(a, c, b);          // butt
  tri(b, c, f); tri(b, f, e);          // right face
  tri(d, a, e); tri(d, e, f);          // left face
  tri(c, d, f);                        // top
  tri(a, b, e);                        // bottom
  return facets(t);
}

/** A hand-long splinter and the bigger wedge of the third throw. */
const SPLINTER = sliver(0.16, 0.1);
const WEDGE = sliver(0.3, 0.2);
/** A sawn block: half-extents 1. */
const BLOCK = ensureMask(new THREE.BoxGeometry(2, 2, 2).toNonIndexed());
/** Half a block, cut along the plane x = 0 (the half on +x). */
const HALF = ensureMask(new THREE.BoxGeometry(1, 2, 2).translate(0.5, 0, 0).toNonIndexed());

// ---------------------------------------------------------------------------
// Scratch (nothing below allocates per frame)
// ---------------------------------------------------------------------------

const tA = v3(), tB = v3(), tC = v3(), tD = v3(), tE = v3();
/** A frame: right and up for a forward direction. */
const fS = v3(1, 0, 0), fU = v3(0, 1, 0);
const FORWARD: Readonly<Vec3> = Object.freeze(v3(0, 0, -1));
const DOWN: Readonly<Vec3> = Object.freeze(v3(0, -1, 0));
const ov: ParticleOverrides = {};
const qA = new THREE.Quaternion(), qB = new THREE.Quaternion();
const mA = new THREE.Matrix4();
const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3();
const Y_AXIS = new THREE.Vector3(0, 1, 0);

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number): number => { const k = clamp01(x); return k * k * (3 - 2 * k); };
const outCubic = (x: number): number => 1 - Math.pow(1 - clamp01(x), 3);

/** Right and up for a forward direction (`F` must be a unit vector). */
function frame(F: Vec3, S: Vec3, U: Vec3): void {
  let sx = -F.z, sz = F.x;
  const l = Math.hypot(sx, sz);
  if (l < 1e-4) { sx = 1; sz = 0; } else { sx /= l; sz /= l; }
  setV(S, sx, 0, sz);
  setV(U, -sz * F.y, sz * F.x - sx * F.z, sx * F.y);
}

/** A burst with the usual adjustments, a delay and a cone; reuses one argument object. */
function spray(
  vfx: Vfx, preset: ParticlePreset | ParticleDef, pos: Vec3, scale: number, count: number, delay = 0,
  dir?: Vec3, spread?: number, tint?: number, velocity?: Vec3, jitter?: number | Vec3,
): void {
  ov.scale = scale;
  ov.countScale = count * vfx.detailAt(pos);
  ov.delay = delay > 0 ? delay : undefined;
  ov.dir = dir;
  ov.spread = spread;
  ov.tint = tint;
  ov.velocity = velocity;
  ov.jitter = jitter;
  vfx.burst(preset, pos, ov);
}

/** The ground under a point, unless the point is well clear of it (on a construct, in the air, on open water). */
function grounded(fx: FxCtx, p: Vec3, out: Vec3): Vec3 {
  const g = fx.ground(p.x, p.z);
  return setV(out, p.x, Math.abs(p.y - g) < 1.2 ? g : p.y, p.z);
}

// Things drawn with the first-person arms need their own materials and meshes (the pooled effects live in the world).
interface Kit {
  sawn: THREE.ShaderMaterial;
  rime: THREE.ShaderMaterial;
}
const kits = new WeakMap<Vfx, Kit>();
function kit(vfx: Vfx): Kit {
  let k = kits.get(vfx);
  if (!k) {
    k = {
      sawn: vfx.effectMaterial({ ...SAWN, solid: false, opaque: 0.96, lit: 0.55 }),
      rime: vfx.effectMaterial({ ...RIME_LINE, tile: [2, 2], erode: 0.05, opaque: 0.9 }),
    };
    // drawn with the arms: sorted against the fingers, never written into their depth
    k.sawn.depthWrite = false; k.rime.depthWrite = false;
    kits.set(vfx, k);
  }
  return k;
}
/**
 * Place `piece` at an offset from the hand that holds it (`held`, in camera space), but never out of sight: a hand
 * drawn back for a wind-up is below the view, and what it holds then shows just inside the edge above it.
 */
function intoView(held: THREE.Object3D, piece: THREE.Object3D, ox: number, oy: number, oz: number, margin: number): void {
  const h = held.position;
  let x = h.x + ox, y = h.y + oy;
  const z = Math.min(h.z + oz, -0.42);
  const cam = held.parent as THREE.PerspectiveCamera | null;
  if (cam && cam.isPerspectiveCamera) {
    const hh = -z * Math.tan((cam.fov * Math.PI) / 360), hw = hh * cam.aspect;
    x = Math.max(-hw + margin, Math.min(hw - margin, x));
    y = Math.max(-hh + margin, Math.min(hh - margin, y));
  }
  piece.position.set(x - h.x, y - h.y, z - h.z);
}

function fpMesh(geo: THREE.BufferGeometry, mat: THREE.Material, order = 2): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = RENDER_ORDER.firstPerson + order;
  m.frustumCulled = false;
  return m;
}

/** Fine white ice dust: what a chisel or a boot throws off. */
const SHAVINGS: ParticleDef = {
  shape: 'shard', count: 10, rate: 40, dir: UP, spread: 0.8, speed: [1.5, 4.5], life: [0.3, 0.6], size: [0.03, 0.07], sizeEnd: 0.6,
  gravity: 1, drag: 0.4, spin: [6, 14], color: RIME, colorEnd: ICE, intensity: 1.05, opaque: 0.9, lit: 0.4, fadeIn: 0.01, fadeOut: 0.25,
};
/** Ice needles: thin, fast, straight. */
const NEEDLES: ParticleDef = {
  shape: 'spark', count: 30, rate: 60, dir: UP, spread: 0.3, speed: [13, 19], life: [0.25, 0.45], size: [0.035, 0.06], sizeEnd: 0.5,
  stretch: 0.05, gravity: 0.05, drag: 0.2, color: RIME, colorEnd: ICE, intensity: 1.6, alpha: 0.95, opaque: 0.6, fadeIn: 0.01, fadeOut: 0.3,
};
const COLD: ParticleOverrides = { scale: 0.3, speed: [0.2, 0.8], life: [0.5, 0.9] };

// ===========================================================================
// Ice in the hands: a sideways palm lays it wherever it passes
// ===========================================================================

/** A piece of ice cut and held in one or both hands through a wind-up, with the cold falling off it. */
class IceHand implements ActionView {
  private readonly held: THREE.Object3D[] = [];
  private readonly pieces: THREE.Object3D[] = [];
  private readonly heldSide: number[] = [];
  private readonly shown: MeshEffectHandle[] = [];
  private readonly cold: ParticleEmitter[] = [];
  private readonly sides: (-1 | 1)[] = [];
  private readonly plate: boolean;
  private readonly at = v3();
  private readonly aim = v3();
  private t = 0;
  private done = false;

  /**
   * @param piece what is held: a sliver (thrown point first), or a flat plate under the palm (laid).
   * @param size its half-length in metres as others see it.
   */
  constructor(private readonly fx: FxCtx, private readonly f: Fighter, side: -1 | 0 | 1, piece: 'sliver' | 'wedge' | 'plate', private readonly size: number) {
    const vfx = fx.vfx, mine = fx.viewId === f.id, tall = f.def.scale ?? 1;
    if (side <= 0) this.sides.push(-1);
    if (side >= 0) this.sides.push(1);
    const geo = piece === 'plate' ? BLOCK : piece === 'wedge' ? WEDGE : SPLINTER;
    this.plate = piece === 'plate';
    fx.sim.aimDir(f, this.aim);
    for (const s of this.sides) {
      const at = fx.hand(f.id, s, this.at);
      let world = true;
      if (mine) {
        const g = new THREE.Group();
        const m = fpMesh(geo, kit(vfx).sawn);
        if (piece === 'plate') {
          // a thin sheet lying along the edge of the palm
          m.scale.set(0.05, 0.007, 0.075);
          m.rotation.z = s * 0.5;
        } else {
          // point first, lying along the fingers
          m.scale.setScalar(piece === 'wedge' ? 0.1 : 0.085);
          m.rotation.x = -2;
          m.rotation.z = s * 0.25;
        }
        g.add(m);
        if (fx.fpHold(f.id, s, g)) { this.held.push(g); this.pieces.push(m); this.heldSide.push(s); world = false; }
      }
      if (world) {
        const h = vfx.meshEffect({
          geometry: geo, material: SAWN, position: at, direction: piece === 'plate' ? UP : this.aim,
          shape: piece === 'plate' ? v3(1, 0.7, 0.12) : undefined, scale: [0.2, 1, 'outBack'], life: Infinity, intro: 0.08,
        });
        h.setScale(size * tall);
        this.shown.push(h);
      }
      const c = vfx.emitter('frostPuff', COLD);
      c.rate = mine ? 0 : 9;
      c.direction.set(0, -1, 0);
      c.position.set(at.x, at.y, at.z);
      this.cold.push(c);
    }
    this.update(0);
  }

  update(dt: number): void {
    if (this.done) return;
    this.t += dt;
    const fx = this.fx;
    fx.sim.aimDir(this.f, this.aim);
    for (let i = 0; i < this.held.length; i++) {
      const s = this.heldSide[i];
      if (this.plate) intoView(this.held[i], this.pieces[i], s * -0.02, -0.035, -0.05, 0.06);
      else intoView(this.held[i], this.pieces[i], s * -0.02, 0.09, -0.03, 0.07);
    }
    for (let i = 0; i < this.sides.length; i++) {
      const at = fx.hand(this.f.id, this.sides[i], this.at);
      if (i < this.shown.length) {
        this.shown[i].setPosition(setV(tA, at.x + this.aim.x * 0.08, at.y + this.aim.y * 0.08 + 0.02, at.z + this.aim.z * 0.08));
      }
      this.cold[i].position.set(at.x, at.y, at.z);
    }
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    for (let i = 0; i < this.held.length; i++) this.fx.fpRelease(this.held[i]);
    for (let i = 0; i < this.shown.length; i++) this.shown[i].stop(0.04);
    for (let i = 0; i < this.cold.length; i++) this.cold[i].stop();
  }
}

/** The dry tick of a chisel. */
function tick(fx: FxCtx, pos: Vec3 | null, volume: number, pitch: number, delay = 0): void {
  sfx(fx.audio, 'ice.impact.light', pos, volume, pitch * 1.5, delay);
  sfx(fx.audio, 'foot.rock', pos, volume * 0.6, pitch * 1.9, delay);
}

// ===========================================================================
// Chips: splinters flicked off a sideways palm; the third is a thrown wedge
// ===========================================================================

class ChipView implements EntityView<Projectile> {
  private readonly mesh: MeshEffectHandle;
  private readonly trail: RibbonHandle;
  private readonly glints: ParticleEmitter | null;
  private readonly dir = v3(0, 0, -1);
  private readonly mine: boolean;
  private readonly big: boolean;
  private readonly size: number;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    this.mine = fx.viewId === p.owner;
    const big = this.big = p.charge > 0.5;
    // hand-long; the wedge is twice that
    const size = this.size = p.radius * (big ? 0.95 : 0.85);
    unit(p.vel, this.dir, FORWARD);
    this.mesh = vfx.meshEffect({
      geometry: big ? WEDGE : SPLINTER, material: SAWN, position: p.pos, direction: this.dir, roll: big ? 0 : (p.id % 7) * 0.9, spin: big ? 9 : 0,
      scale: size, life: Infinity,
    });
    // a thin white line behind it, dead straight
    this.trail = vfx.ribbon({ width: big ? 0.09 : 0.05, life: big ? 0.3 : 0.22, color: RIME, intensity: 1.15, opaque: 0.6, alpha: 0.75, softness: 0.25, taper: 'tail' });
    this.glints = big && fx.quality !== 'low' ? vfx.emitter('glints', { scale: 0.5 }) : null;
    if (this.glints) this.glints.rate = 14;
  }

  update(_dt: number, p: Projectile): void {
    unit(p.vel, this.dir, this.dir);
    this.mesh.setPosition(p.pos);
    this.mesh.setDirection(this.dir);
    // (seen through his eyes the line starts clear of the hand)
    if (!this.mine || eyeDistance(p.pos) > 1.4) this.trail.push(p.pos);
    this.glints?.position.set(p.pos.x, p.pos.y, p.pos.z);
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    const fx = this.fx, vfx = fx.vfx, big = this.big;
    this.mesh.stop(0);
    this.trail.end();
    this.glints?.stop();
    if (reason === 'expire' || reason === 'cancel') {
      spray(vfx, SHAVINGS, pos, 1, 0.4);
      return;
    }
    const s = fitToEye(pos, big ? 1 : 0.7, 0.4, 0.15);
    const n = normal ?? setV(tB, -this.dir.x, -this.dir.y, -this.dir.z);
    // it breaks on whatever it meets: bright bits back along the way it came
    spray(vfx, 'iceShards', pos, s * 0.6, big ? 0.8 : 0.45, 0, n, 0.9);
    spray(vfx, SHAVINGS, pos, s, big ? 1 : 0.6, 0, n, 1.1);
    if (reason === 'world') {
      // rime where it struck
      stamp(vfx, 'frost', pos, big ? 0.7 : 0.42, 5, undefined, 0.9);
      vfx.meshEffect({ geometry: vfx.geo.ringThin, material: RIME_LINE, position: pos, direction: n, scale: [0.08, s * 0.5, 'outCubic'], erode: [0.1, 0.3, 1], life: 0.22 });
      tick(fx, pos, big ? 0.55 : 0.4, big ? 0.8 : 1);
    }
  }
}

skinProjectile('oskar.chips', (fx, p) => new ChipView(fx, p));

skinAction('oskar.chips', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  const side = poseSide(ev.pose) || 1;
  const big = ev.step >= 2;
  if (ev.phase === 'windup') return new IceHand(fx, f, side, big ? 'wedge' : 'sliver', big ? 0.2 : 0.12);
  if (ev.phase === 'release') {
    const at = fx.hand(f.id, side, tA);
    // the flick: a chisel tick, a pinch of white dust off the palm
    tick(fx, mine ? null : at, big ? 0.6 : 0.45, big ? 0.75 : 1 + ev.step * 0.12);
    sfx(fx.audio, 'ice.cast.light', mine ? null : at, big ? 0.6 : 0.4, big ? 0.9 : 1.3);
    if (!mine) spray(fx.vfx, SHAVINGS, at, 1, big ? 0.9 : 0.5, 0, fx.sim.aimDir(f, tB), 0.7);
    if (mine) fx.feel.kick(big ? 0.9 : 0.35, side * (big ? 0.2 : 0.5));
  }
  return undefined;
});

skinHit('oskar.chips', (fx, res) => {
  // a patch of rime spreads where the chip went in
  const vfx = fx.vfx, p = res.point;
  const back = setV(tB, -res.dir.x, -res.dir.y, -res.dir.z);
  const s = fitToEye(p, 0.6, 0.4, 0.12);
  vfx.meshEffect({ geometry: vfx.geo.ring, material: RIME_LINE, position: p, direction: back, scale: [0.1, s, 'outCubic'], erode: [0.05, 0.2, 1], life: 0.4 });
  if (res.victim !== fx.viewId) spray(vfx, 'frostPuff', p, s * 0.5, 0.4);
  spray(vfx, 'glints', p, s * 0.7, 0.6);
  tick(fx, p, 0.5, 1.15);
});

// ===========================================================================
// Block Drop: a sawn block grows over his raised palm and is lobbed
// ===========================================================================

/** Proportions of the block: a little longer than it is tall. */
const BLOCK_SHAPE = v3(1.15, 0.85, 1);
/** Half-size of the block as a fraction of its collision radius. */
const BLOCK_FILL = 0.72;

class BlockCharge implements ActionView {
  private readonly held: THREE.Group | null = null;
  private readonly piece: THREE.Mesh | null = null;
  private readonly shown: MeshEffectHandle | null = null;
  private readonly cold: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly at = v3();
  private readonly mine: boolean;
  private readonly lo: number;
  private readonly hi: number;
  private t = 0;
  private full = false;
  private done = false;

  constructor(private readonly fx: FxCtx, private readonly f: Fighter, lo: number, hi: number) {
    const vfx = fx.vfx, mine = this.mine = fx.viewId === f.id;
    this.lo = lo; this.hi = hi;
    const at = fx.hand(f.id, 1, this.at);
    if (mine) {
      const g = new THREE.Group();
      const m = fpMesh(BLOCK, kit(vfx).sawn);
      m.rotation.y = 0.5;
      g.add(m);
      if (fx.fpHold(f.id, 1, g)) { this.held = g; this.piece = m; }
    }
    if (!this.held) {
      this.shown = vfx.meshEffect({ geometry: BLOCK, material: SAWN, position: at, direction: fx.sim.aimDir(f, tA), shape: BLOCK_SHAPE, scale: 1, life: Infinity, intro: 0.1 });
    }
    this.cold = vfx.emitter('frostPuff', { scale: 0.45, speed: [0.2, 0.9], life: [0.6, 1] });
    this.cold.direction.set(0, -1, 0);
    this.cold.rate = 0;
    this.loop = sfxLoop(fx.audio, 'ice.charge', mine ? null : at, 0.4, 0.8);
    this.update(0, 0);
  }

  update(dt: number, charge: number): void {
    if (this.done) return;
    this.t += dt;
    const fx = this.fx, c = clamp01(charge);
    const at = fx.hand(this.f.id, 1, this.at);
    // from a brick to a crate
    const half = (0.09 + (this.lo + (this.hi - this.lo) * c - 0.09) * smooth(this.t / 0.3)) * BLOCK_FILL;
    if (this.piece) {
      // (beside the view, not across it: a small one over the palm)
      const s = 0.028 + 0.036 * c;
      this.piece.scale.set(s * BLOCK_SHAPE.x, s * BLOCK_SHAPE.y, s);
      if (this.held) intoView(this.held, this.piece, 0, 0.09 + s * BLOCK_SHAPE.y, 0, s * 1.3 + 0.015);
    }
    if (this.shown) {
      this.shown.setPosition(setV(tA, at.x, at.y + half * BLOCK_SHAPE.y + 0.07, at.z));
      this.shown.setScale(half);
    }
    this.cold.position.set(at.x, at.y + 0.05, at.z);
    this.cold.rate = this.mine ? 0 : 6 + 10 * c;
    this.loop.setPos(at);
    this.loop.setPitch(0.8 + 0.5 * c);
    this.loop.setVolume(0.35 + 0.3 * c);
    if (c >= 1 && !this.full) {
      this.full = true;
      setV(tA, at.x, at.y + half + 0.1, at.z);
      spray(fx.vfx, 'glints', tA, this.mine ? 0.35 : 0.9, this.mine ? 0.5 : 1);
      tick(fx, this.mine ? null : at, 0.5, 0.7);
    }
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    if (this.held) this.fx.fpRelease(this.held);
    this.shown?.stop(0.04);
    this.cold.stop();
    this.loop.stop(0.08);
  }
}

skinAction('oskar.blockDrop', (fx, ev) => {
  const f = ev.f, vfx = fx.vfx, mine = fx.viewId === f.id;
  if (ev.phase === 'windup') {
    // its size is the size of the block that will fly
    let lo = 0.45, hi = 0.7;
    if (hasProjectile('oskar.blockDrop')) {
      const r = projectileDef('oskar.blockDrop').radius;
      if (typeof r === 'number') { lo = r; hi = r; } else { lo = r[0]; hi = r[1]; }
    }
    return new BlockCharge(fx, f, lo, hi);
  }
  const at = fx.hand(f.id, 1, tA);
  if (ev.phase === 'release') {
    const c = clamp01(ev.charge);
    // the heave
    sfx(fx.audio, 'ice.cast.heavy', mine ? null : at, 0.7 + 0.2 * c, 0.9 - 0.15 * c);
    sfx(fx.audio, 'dash', mine ? null : at, 0.25, 0.7);
    if (!mine) spray(vfx, 'frostPuff', at, 0.5, 0.6);
    spray(vfx, SHAVINGS, at, mine ? 0.6 : 1, mine ? 0.4 : 0.8, 0, UP, 1.2);
    if (mine) { fx.feel.kick(1.2 + 1.2 * c, 0.3); fx.feel.punchFov(1 + 1.5 * c); }
  } else if (ev.phase === 'cancel') {
    // let go unthrown: it drops and breaks at his feet
    if (!mine) spray(vfx, 'iceShards', at, 0.5, 0.6, 0, UP, 1.2);
    tick(fx, mine ? null : at, 0.4, 0.8);
  }
  return undefined;
});

skinCue('oskar.blockDropCharge', (fx, cue) => {
  // the cold comes off him while he cuts it: frost creeps out round his boots
  const f = fx.sim.fighters.get(cue.owner);
  if (!f) return;
  const feet = fx.feet(f.id, tA);
  const g = fx.ground(feet.x, feet.z);
  if (feet.y - g > 1) return;
  stamp(fx.vfx, 'frost', setV(tB, feet.x, g, feet.z), 1.3, Math.max(1, cue.dur) + 1.5, undefined, 0.7);
  if (fx.viewId !== f.id) spray(fx.vfx, 'frostPuff', setV(tB, feet.x, g + 0.15, feet.z), 0.6, 0.5, 0, UP, 1.4);
});

/** One sawn piece thrown from a break: it tumbles, falls and is gone. */
function shed(vfx: Vfx, geo: THREE.BufferGeometry, pos: Vec3, half: number, vel: Vec3, life: number, delay = 0): void {
  vfx.meshEffect({
    geometry: geo, material: SAWN, position: pos, direction: setV(tE, vel.z, 0.3, -vel.x), spin: 5 + half * 3, roll: half * 37,
    shape: BLOCK_SHAPE, scale: [half, half, half * 0.9, 0], velocity: vel, gravity: 1.6, drag: 0.2, life, delay,
  });
}

class BlockView implements EntityView<Projectile> {
  private readonly mesh: MeshEffectHandle;
  private readonly cold: ParticleEmitter;
  private readonly flakes: ParticleEmitter | null;
  private readonly loop: LoopHandle;
  private readonly axis = v3(1, 0, 0);
  private readonly half: number;
  private readonly burst: number;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    const half = this.half = p.radius * BLOCK_FILL;
    const ex = p.def.explode?.radius;
    this.burst = Array.isArray(ex) ? ex[0] + (ex[1] - ex[0]) * p.charge : typeof ex === 'number' ? ex : 3;
    // it tumbles end over end about the axis across its flight
    unit(setV(tA, -p.vel.z, 0, p.vel.x), this.axis, this.axis);
    this.mesh = vfx.meshEffect({ geometry: BLOCK, material: SAWN, position: p.pos, direction: this.axis, spin: -5.5, shape: BLOCK_SHAPE, scale: half, life: Infinity });
    this.cold = vfx.emitter('frostPuff', { scale: 0.4, speed: [0.2, 0.8], life: [0.4, 0.7] });
    this.cold.rate = 13;
    this.flakes = fx.quality === 'low' ? null : vfx.emitter(SHAVINGS, { speed: [0.3, 1.5], spread: Math.PI });
    if (this.flakes) this.flakes.rate = 22;
    this.loop = sfxLoop(fx.audio, 'ice.travel', p.pos, 0.4, 0.75);
  }

  update(_dt: number, p: Projectile): void {
    this.mesh.setPosition(p.pos);
    this.cold.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.flakes?.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.loop.setPos(p.pos);
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    const fx = this.fx, vfx = fx.vfx, half = this.half, R = this.burst;
    this.mesh.stop(0);
    this.cold.stop();
    this.flakes?.stop();
    this.loop.stop(0.05);
    if (reason === 'cancel') return;
    const low = fx.quality === 'low';
    const n = normal ?? UP;
    const g = grounded(fx, pos, tA);
    const k = vfx.detailAt(pos);
    // the block goes to pieces: sawn lumps thrown out, shards and white dust, cold mist rolling over the ground
    const pieces = low ? 3 : 6;
    for (let i = 0; i < pieces; i++) {
      const a = (i / pieces) * Math.PI * 2 + half * 9;
      setV(tC, Math.cos(a) * (3.5 + (i % 3)) + n.x * 3, 4.5 + (i % 2) * 2.5 + n.y * 2, Math.sin(a) * (3.5 + (i % 3)) + n.z * 3);
      shed(vfx, i % 2 ? HALF : BLOCK, setV(tD, pos.x + Math.cos(a) * half * 0.5, pos.y + half * 0.4, pos.z + Math.sin(a) * half * 0.5), half * (0.38 + 0.14 * (i % 3)), tC, 0.8 + 0.08 * (i % 3));
    }
    spray(vfx, 'iceShards', setV(tD, pos.x, pos.y + 0.15, pos.z), 1.25, 2.4, 0, n, 1.25);
    if (!low) spray(vfx, NEEDLES, setV(tD, pos.x, pos.y + 0.2, pos.z), 1, 0.9, 0, n, 1.35);
    chunks(vfx, pos, Math.round(8 * k), ICE, 0.11, 8, n, 1.1, 0.25);
    spray(vfx, 'frostPuff', setV(tD, g.x, g.y + 0.25, g.z), 1, low ? 0.7 : 1.3, 0.04, UP, 1.5, undefined, undefined, setV(tE, R * 0.5, 0.1, R * 0.5));
    ring(vfx, setV(tD, g.x, g.y + 0.06, g.z), R, RIME, 0.4, 1.3, 0.5, n);
    stamp(vfx, 'frost', g, R * 1.05, 9, undefined, 1);
    flashAt(vfx, pos, 1 + half, RIME, 0.08, true);
    // a heavy, flat crack
    sfx(fx.audio, 'ice.explode', pos, 0.95, 0.9);
    sfx(fx.audio, 'ice.impact.heavy', pos, 0.8, 0.75);
    sfx(fx.audio, 'tile.crumble', pos, 0.45, 1.3, 0.07);
    fx.feel.shake(0.35 + 0.3 * clamp01((half / BLOCK_FILL - 0.45) / 0.25), pos);
  }
}

skinProjectile('oskar.blockDrop', (fx, p) => new BlockView(fx, p));

skinHit('oskar.blockDrop', (fx, res) => {
  // caught in the burst: white with frost on the side it came from
  const vfx = fx.vfx, p = res.point;
  const s = fitToEye(p, 0.9, 0.4, 0.12);
  vfx.meshEffect({
    geometry: vfx.geo.ring, material: RIME_LINE, position: p, direction: setV(tB, -res.dir.x, -res.dir.y, -res.dir.z), scale: [0.15, s, 'outCubic'],
    erode: [0.05, 0.25, 1], life: 0.4,
  });
  spray(vfx, 'iceShards', p, s * 0.5, 0.6, 0, res.dir, 0.9);
});

// ===========================================================================
// Flash Freeze: a cone of white breath that leaves frost on everything it crosses
// ===========================================================================

/** Half-angle of the cone (the kit's; the cue carries only its length). */
const CONE_HALF = 0.45;
const BREATH: EffectParams = {
  color: RIME, intensity: 1.1, alpha: 0.85, opaque: 0.75, side: 'double', tile: [4, 1.3], scroll: [0.15, -2.8], softness: 0.4, erode: 0.2,
  heat: 1, heatBias: 0.3, fadeUV: [0, 0, 0.1, 0.3],
};

/** Cold gathering in open palms: white dust drawn off them and a hiss that climbs. */
class ColdPalms implements ActionView {
  private readonly dust: ParticleEmitter[] = [];
  private readonly sides: (-1 | 1)[] = [];
  private readonly loop: LoopHandle;
  private readonly at = v3();
  private t = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, private readonly f: Fighter, side: -1 | 0 | 1, private readonly seconds: number) {
    const mine = fx.viewId === f.id;
    if (side <= 0) this.sides.push(-1);
    if (side >= 0) this.sides.push(1);
    for (const s of this.sides) {
      const at = fx.hand(f.id, s, this.at);
      const d = fx.vfx.emitter(SHAVINGS, { speed: [0.3, 1.4], spread: Math.PI, scale: mine ? 0.5 : 1, life: [0.25, 0.5] });
      d.rate = mine ? 14 : 30;
      d.position.set(at.x, at.y, at.z);
      this.dust.push(d);
    }
    this.loop = sfxLoop(fx.audio, 'ice.charge', mine ? null : fx.chest(f.id, this.at), 0.4, 1.2);
  }

  update(dt: number): void {
    if (this.done) return;
    this.t += dt;
    for (let i = 0; i < this.sides.length; i++) {
      const at = this.fx.hand(this.f.id, this.sides[i], this.at);
      this.dust[i].position.set(at.x, at.y, at.z);
    }
    const k = clamp01(this.t / Math.max(0.1, this.seconds));
    this.loop.setPos(this.at);
    this.loop.setPitch(1.2 + 0.8 * k);
    this.loop.setVolume(0.4 + 0.3 * k);
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    for (let i = 0; i < this.dust.length; i++) this.dust[i].stop();
    // (the hiss is cut off, not faded)
    this.loop.stop(0.03);
  }
}

skinAction('oskar.flashFreeze', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  if (ev.phase === 'windup') return new ColdPalms(fx, f, 0, ev.ability.steps[ev.step]?.windup ?? 0.3);
  if (ev.phase === 'release' && mine) { fx.feel.kick(-0.8, 0); fx.feel.punchFov(2); }
  return undefined;
});

skinCue('oskar.flashFreeze', (fx, cue) => {
  const vfx = fx.vfx, L = cue.scale, dir = unit(cue.dir, tA, FORWARD);
  const mine = fx.viewId === cue.owner;
  const r = L * Math.tan(CONE_HALF);
  const life = Math.max(0.3, cue.dur + 0.05);
  // the breath itself: seen through his eyes it starts beyond his hands and is thinner
  const lead = mine ? 1.1 : 0.35;
  const from = setV(tB, cue.pos.x + dir.x * lead, cue.pos.y + dir.y * lead, cue.pos.z + dir.z * lead);
  vfx.meshEffect({
    geometry: vfx.geo.cone, material: BREATH, position: from, direction: dir, shape: v3(r, r * 0.8, L - lead),
    scale: [0.2, 1, 'outCubic'], erode: [-0.15, 0.1, 0.45, 1], alpha: mine ? 0.45 : 1, life,
  });
  // needles and cold carried out along it
  spray(vfx, NEEDLES, from, 1, mine ? 1 : 1.6, 0, dir, CONE_HALF * 0.9);
  for (let i = 1; i <= 3; i++) {
    const d = L * (0.27 * i);
    spray(
      vfx, 'frostPuff', setV(tC, cue.pos.x + dir.x * d, cue.pos.y + dir.y * d, cue.pos.z + dir.z * d), 0.6 + 0.3 * i, mine ? 0.4 : 0.8, 0.04 * i, dir, 0.7,
      undefined, setV(tD, dir.x * 5, dir.y * 5, dir.z * 5), d * Math.tan(CONE_HALF) * 0.55,
    );
  }
  if (fx.quality !== 'low') spray(vfx, 'snow', setV(tC, cue.pos.x + dir.x * L * 0.5, cue.pos.y + dir.y * L * 0.5, cue.pos.z + dir.z * L * 0.5), 1, 1.5, 0.1, undefined, undefined, undefined, undefined, L * 0.3);
  // frost on everything it crossed
  for (let i = 1; i <= 3; i++) {
    const d = L * (0.05 + 0.3 * i);
    const px = cue.pos.x + dir.x * d, pz = cue.pos.z + dir.z * d, py = cue.pos.y + dir.y * d;
    const g = fx.ground(px, pz);
    if (py - g > 3 || g - py > 1.5) continue;
    stamp(vfx, 'frost', setV(tC, px, g, pz), d * Math.tan(CONE_HALF) * 0.85 + 0.5, 6, undefined, 0.9);
  }
  // a rising hiss cut off by a glassy snap
  sfx(fx.audio, 'ice.cast.heavy', mine ? null : cue.pos, 0.8, 1.25);
  sfx(fx.audio, 'updraft', mine ? null : cue.pos, 0.35, 1.7);
  sfx(fx.audio, 'status.freeze', setV(tC, cue.pos.x + dir.x * L * 0.6, cue.pos.y + dir.y * L * 0.6, cue.pos.z + dir.z * L * 0.6), 0.6, 1.3, Math.min(0.3, cue.dur));
  fx.feel.shake(0.18, setV(tC, cue.pos.x + dir.x * L * 0.4, cue.pos.y + dir.y * L * 0.4, cue.pos.z + dir.z * L * 0.4));
});

skinHit('oskar.flashFreeze', (fx, res) => {
  // rimed over on the side the breath came from
  const vfx = fx.vfx, p = res.point;
  const s = fitToEye(p, 1, 0.4, 0.12);
  vfx.meshEffect({
    geometry: vfx.geo.ring, material: RIME_LINE, position: p, direction: setV(tB, -res.dir.x, -res.dir.y, -res.dir.z), scale: [0.2, s, 'outCubic'],
    erode: [0.05, 0.2, 1], life: 0.45,
  });
  spray(vfx, 'glints', p, s, 1);
  spray(vfx, SHAVINGS, p, 1, 0.8, 0, res.dir, 1);
});

// ===========================================================================
// Rink: a glassy sheet scored into blocks, the way pond ice is marked out for cutting
// ===========================================================================

/** Sides of the sheet: it has straight edges. */
const SHEET_SIDES = 12;
/** The sheet: a flat polygon of radius 1 in XY. */
const SHEET = ((): THREE.BufferGeometry => {
  const t: number[] = [];
  for (let i = 0; i < SHEET_SIDES; i++) {
    const a = (i / SHEET_SIDES) * Math.PI * 2, b = ((i + 1) / SHEET_SIDES) * Math.PI * 2;
    t.push(0, 0, 0, Math.cos(a), Math.sin(a), 0, Math.cos(b), Math.sin(b), 0);
  }
  const g = new THREE.BufferGeometry();
  const uv = new Float32Array((t.length / 3) * 2);
  for (let i = 0; i < t.length / 3; i++) { uv[i * 2] = t[i * 3] * 0.5 + 0.5; uv[i * 2 + 1] = t[i * 3 + 1] * 0.5 + 0.5; }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(t), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return ensureMask(g);
})();
/** Its saw lines: a grid of cuts and the outline, in the same plane. */
const SCORE = ((): THREE.BufferGeometry => {
  const t: number[] = [];
  const bar = (ax: number, ay: number, bx: number, by: number, w: number): void => {
    const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy) || 1;
    const nx = (-dy / l) * w, ny = (dx / l) * w;
    t.push(ax - nx, ay - ny, 0, bx - nx, by - ny, 0, bx + nx, by + ny, 0, ax - nx, ay - ny, 0, bx + nx, by + ny, 0, ax + nx, ay + ny, 0);
  };
  const inR = Math.cos(Math.PI / SHEET_SIDES) * 0.985;
  for (let i = -2; i <= 2; i++) {
    const c = i * 0.34, h = Math.sqrt(Math.max(0, inR * inR - c * c));
    bar(c, -h, c, h, 0.006);
    bar(-h, c, h, c, 0.006);
  }
  for (let i = 0; i < SHEET_SIDES; i++) {
    const a = (i / SHEET_SIDES) * Math.PI * 2, b = ((i + 1) / SHEET_SIDES) * Math.PI * 2;
    bar(Math.cos(a) * 0.99, Math.sin(a) * 0.99, Math.cos(b) * 0.99, Math.sin(b) * 0.99, 0.011);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(t), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((t.length / 3) * 2), 2));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return ensureMask(g);
})();
/** Glassy ice: it shows the sky. */
const GLASSY: EffectParams = {
  color: ICE, intensity: 0.85, opaque: 0.85, alpha: 0.9, gloss: 1.1, lit: 0.35, tile: [1.5, 1.5], scroll: [0, 0], softness: 0.1, erode: -0.4,
  heat: 1, heatMix: [0.12, 0, 0], heatBias: 0.3,
};
/** White dust thrown off the growing edge. */
const EDGE_DUST: ParticleDef = {
  ...SHAVINGS, count: 26, dir: UP, spread: Math.PI / 2 + 0.3, spreadInner: Math.PI / 2 - 0.1, speed: [0.6, 2.2], life: [0.3, 0.6],
};

/** A flat thing lying on the ground, turned about the vertical. */
function flatTurn(yaw: number): THREE.Quaternion {
  // (local +Z up, then turned about it)
  qA.setFromAxisAngle(vA.set(1, 0, 0), -Math.PI / 2);
  qB.setFromAxisAngle(Y_AXIS, yaw);
  return qB.multiply(qA);
}

class RinkView implements EntityView<Zone> {
  private readonly sheet: MeshEffectHandle;
  private readonly score: MeshEffectHandle;
  private readonly glints: ParticleEmitter | null;
  private readonly boots: ParticleEmitter;
  private readonly at = v3();

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx;
    const full = Math.max(z.radius, typeof z.def.radius === 'number' ? z.def.radius : z.radius);
    const at = grounded(fx, z.pos, this.at);
    const turn = flatTurn(z.yaw);
    this.sheet = vfx.meshEffect({ geometry: SHEET, material: GLASSY, position: setV(tA, at.x, at.y + 0.035, at.z), rotation: turn, scale: 1, life: Infinity, intro: 0.12 });
    this.score = vfx.meshEffect({ geometry: SCORE, material: CUT, position: setV(tA, at.x, at.y + 0.05, at.z), rotation: turn, scale: 1, life: Infinity, intro: 0.3 });
    this.glints = fx.quality === 'low' ? null : vfx.emitter('glints', { jitter: v3(full * 0.6, 0.02, full * 0.6), scale: 0.7 });
    if (this.glints) { this.glints.rate = 5; this.glints.position.set(at.x, at.y + 0.1, at.z); }
    this.boots = vfx.emitter(SHAVINGS, { speed: [1.5, 3.5], spread: 0.6 });
    this.boots.rate = 0;
    stamp(vfx, 'frost', at, full * 1.08, Math.max(1, z.until - fx.sim.time) + 1.5, undefined, 0.8);
    // edges crackling as it sets: white dust off the rim as it runs out
    for (let i = 0; i < 3; i++) {
      const r = full * (0.45 + 0.27 * i);
      ov.scale = 1; ov.countScale = (0.6 + 0.5 * i) * vfx.detailAt(at); ov.delay = 0.05 + 0.13 * i; ov.dir = undefined; ov.spread = undefined; ov.tint = undefined;
      ov.velocity = undefined; ov.jitter = undefined; ov.offset = r;
      vfx.burst(EDGE_DUST, setV(tA, at.x, at.y + 0.08, at.z), ov);
    }
    ov.offset = undefined;
    this.update(0, z);
  }

  update(_dt: number, z: Zone): void {
    this.sheet.setScale(z.radius);
    this.score.setScale(z.radius);
    // his own boots bite: small sprays of ice as he runs on it
    const o = this.fx.sim.fighters.get(z.owner);
    let rate = 0;
    if (o && o.alive && o.body.grounded) {
      const p = o.body.pos, v = o.body.vel;
      const dx = p.x - this.at.x, dz = p.z - this.at.z;
      const sp = Math.hypot(v.x, v.z);
      if (dx * dx + dz * dz < z.radius * z.radius && Math.abs(p.y - this.at.y) < 1 && sp > 3) {
        rate = Math.min(60, sp * 6);
        this.boots.position.set(p.x, p.y + 0.06, p.z);
        this.boots.direction.set(-v.x / sp, 0.9, -v.z / sp);
      }
    }
    this.boots.rate = rate;
  }

  end(reason: RemoveReason): void {
    const slow = reason === 'expire' ? 0.6 : 0.3;
    this.sheet.stop(slow);
    this.score.stop(slow * 0.6);
    this.glints?.stop();
    this.boots.stop();
    if (reason === 'expire') sfx(this.fx.audio, 'ice.impact.light', this.at, 0.4, 0.7);
  }
}

skinZone('oskar.rink', (fx, z) => new RinkView(fx, z));
// (the stride zone lies in the same place and is not drawn)
skinZone('oskar.rinkStride', () => ({ update(): void { /* nothing to draw */ }, end(): void { /* nothing to free */ } }));

skinCue('oskar.rink', (fx, cue) => {
  const vfx = fx.vfx, R = cue.scale;
  const at = grounded(fx, cue.pos, tA);
  // it floods out from the point he aimed at
  ring(vfx, setV(tB, at.x, at.y + 0.08, at.z), R * 1.05, RIME, 0.45, 1.3, 0.6);
  spray(vfx, 'glints', setV(tB, at.x, at.y + 0.2, at.z), 1.4, 1.5, 0.2, undefined, undefined, undefined, undefined, R * 0.5);
  // the deep crack of a lake taking weight, then the edges setting
  sfx(fx.audio, 'ice.construct.rise', at, 0.7, 0.7);
  sfx(fx.audio, 'ice.cast.heavy', at, 0.5, 0.8);
  sfx(fx.audio, 'tile.crumble', at, 0.3, 1.7, 0.25);
  fx.feel.shake(0.15, at);
});

skinAction('oskar.rink', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  if (ev.phase === 'windup') return new IceHand(fx, f, 1, 'plate', 0.16);
  if (ev.phase === 'release') {
    const at = fx.hand(f.id, 1, tA);
    tick(fx, mine ? null : at, 0.4, 0.8);
    if (!mine) spray(fx.vfx, SHAVINGS, at, 1, 0.8, 0, DOWN, 0.9);
    if (mine) fx.feel.kick(-0.5, 0.6);
  }
  return undefined;
});

// ===========================================================================
// Cold Storage: a wall of stacked, sawn blocks
// ===========================================================================

/** A block of the wall, half-extents 1: its two big faces carry saw marks (bands a shade apart). */
const BRICK = ((): THREE.BufferGeometry => {
  const pos: number[] = [], col: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[], shade: number): void => {
    for (const p of [a, b, c, a, c, d]) { pos.push(p[0], p[1], p[2]); col.push(shade, shade, shade); }
  };
  const BANDS = 5;
  for (let i = 0; i < BANDS; i++) {
    const y0 = -1 + (i * 2) / BANDS, y1 = y0 + 2 / BANDS, shade = i % 2 ? 0.88 : 1;
    quad([-1, y0, 1], [1, y0, 1], [1, y1, 1], [-1, y1, 1], shade);
    quad([1, y0, -1], [-1, y0, -1], [-1, y1, -1], [1, y1, -1], shade);
  }
  quad([-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1], 1);
  quad([-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1], 0.8);
  quad([1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1], 0.93);
  quad([-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1], 0.93);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
})();
/** Gap sawn between neighbouring blocks, metres (the slate behind shows through it). */
const KERF = 0.014;

let wallIce: THREE.Material | null = null;
let wallCore: THREE.Material | null = null;
const cHex = new THREE.Color();

class WallView implements ConstructView {
  private readonly group = new THREE.Group();
  private readonly blocks: THREE.InstancedMesh;
  /** Per block: x, y (centre, wall space), half-width, half-height, half-depth, push, twist. */
  private readonly cells: Float32Array;
  private readonly count: number;
  private readonly W: number;
  private readonly H: number;
  private readonly D: number;
  private readonly baseY: number;
  private readonly yaw: number;
  private readonly at = v3();
  private risen = false;
  private gone = false;

  constructor(private readonly fx: FxCtx, c: Construct) {
    const vfx = fx.vfx, s = c.scale;
    const W = this.W = c.def.size[0] * s, H = this.H = c.def.size[1] * s, D = this.D = c.def.size[2] * s;
    this.baseY = c.pos.y;
    this.yaw = c.yaw;
    copyV(this.at, c.pos);
    wallIce ??= stylizedMaterial({ color: 0xffffff, vertexColors: true, flatShading: true, rim: 0.5 });
    wallCore ??= stylizedMaterial({ color: SLATE, flatShading: true, rim: 0.1 });

    // courses of blocks, every other course shifted half a block
    const rows = Math.max(2, Math.round(H / 0.75)), cols = Math.max(2, Math.round(W / 1.25));
    const rh = H / rows, len = W / cols;
    let n = 0;
    for (let r = 0; r < rows; r++) n += cols + (r % 2);
    const cells = this.cells = new Float32Array(n * 7);
    this.count = n;
    const mesh = this.blocks = new THREE.InstancedMesh(BRICK, wallIce, n);
    let k = 0;
    for (let r = 0; r < rows; r++) {
      const odd = r % 2;
      for (let i = 0; i < cols + odd; i++) {
        const x0 = Math.max(-W / 2, -W / 2 + (i - odd * 0.5) * len), x1 = Math.min(W / 2, -W / 2 + (i + 1 - odd * 0.5) * len);
        const seed = Math.abs(Math.sin((c.id % 977) * 12.9898 + k * 78.233)) % 1;
        const o = k * 7;
        cells[o] = (x0 + x1) / 2; cells[o + 1] = r * rh + rh / 2;
        cells[o + 2] = (x1 - x0) / 2 - KERF; cells[o + 3] = rh / 2 - KERF; cells[o + 4] = D / 2 - seed * 0.035;
        cells[o + 5] = 0; cells[o + 6] = 0;
        this.setBlock(k);
        // cloudy: no two blocks quite the same
        mesh.setColorAt(k, cHex.setHex(0xb2e2f2).multiplyScalar(0.9 + 0.1 * seed));
        k++;
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const core = new THREE.Mesh(BLOCK, wallCore);
    core.scale.set(W / 2 - 0.03, H / 2 - 0.02, Math.max(0.05, D / 2 - 0.08));
    core.position.set(0, H / 2, 0);
    this.group.add(mesh, core);
    this.group.rotation.y = c.yaw;
    this.place(c);
    fx.scene.add(this.group);

    if (c.rise < 0.95) {
      // it grinds up out of the ground, shedding white dust along its foot
      const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
      for (let i = -2; i <= 2; i++) {
        const x = (i / 2) * W * 0.45;
        setV(tA, c.pos.x + x * cs, c.pos.y + 0.12, c.pos.z - x * sn);
        spray(vfx, SHAVINGS, tA, 1.2, 1, 0.04 * Math.abs(i), UP, 0.7);
        if (i % 2 === 0) {
          spray(vfx, 'frostPuff', tA, 0.9, 0.7, 0, UP, 1.3);
          stamp(vfx, 'frost', tA, Math.max(1.2, W * 0.24), Math.max(2, c.until - fx.sim.time) + 2, undefined, 0.85);
        }
      }
      sfx(fx.audio, 'ice.construct.rise', c.pos, 0.9, 0.9);
      sfx(fx.audio, 'boulder.roll', c.pos, 0.45, 1.3);
      fx.feel.shake(0.3, c.pos);
    } else {
      this.risen = true;
    }
  }

  /** Write one block's place in the wall, knocked out of true by `push` and `twist`. */
  private setBlock(k: number): void {
    const cl = this.cells, o = k * 7;
    vA.set(cl[o], cl[o + 1], cl[o + 5]);
    qA.setFromAxisAngle(Y_AXIS, cl[o + 6]);
    vB.set(cl[o + 2], cl[o + 3], cl[o + 4]);
    this.blocks.setMatrixAt(k, mA.compose(vA, qA, vB));
  }

  private place(c: Construct): void {
    const k = c.rise < 0 ? 0 : c.rise > 1 ? 1 : c.rise;
    this.group.position.set(c.pos.x, this.baseY - (1 - k) * this.H, c.pos.z);
  }

  update(_dt: number, c: Construct): void {
    if (this.risen) return;
    this.place(c);
    if (c.rise >= 1) {
      this.risen = true;
      // it seats itself: one dull knock
      sfx(this.fx.audio, 'foot.rock', c.pos, 0.6, 0.55);
      spray(this.fx.vfx, SHAVINGS, setV(tA, c.pos.x, this.baseY + this.H, c.pos.z), 1, 0.8, 0, UP, 1.3, undefined, undefined, this.W * 0.3);
      this.fx.feel.shake(0.15, c.pos);
    }
  }

  hit(damage: number, pos: Vec3): void {
    const fx = this.fx, vfx = fx.vfx, cl = this.cells;
    // where on the wall, in its own space
    const dx = pos.x - this.at.x, dz = pos.z - this.at.z;
    const cs = Math.cos(this.yaw), sn = Math.sin(this.yaw);
    const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs, ly = pos.y - this.baseY;
    const out = lz >= 0 ? 1 : -1;
    // it sheds chips, and the blocks nearest the blow are knocked a little out of true
    let best = -1, bd = Infinity;
    for (let k = 0; k < this.count; k++) {
      const o = k * 7, d = Math.abs(cl[o] - lx) / (cl[o + 2] + 0.01) + Math.abs(cl[o + 1] - ly) / (cl[o + 3] + 0.01);
      if (d < bd) { bd = d; best = k; }
    }
    if (best >= 0) {
      const o = best * 7, amt = Math.min(0.1, 0.02 + damage * 0.0018);
      cl[o + 5] = Math.max(-0.16, Math.min(0.16, cl[o + 5] - out * amt));
      cl[o + 6] = Math.max(-0.12, Math.min(0.12, cl[o + 6] + (cl[o] > lx ? 1 : -1) * amt * 0.6));
      this.setBlock(best);
      this.blocks.instanceMatrix.needsUpdate = true;
    }
    setV(tB, sn * out, 0.35, cs * out);
    chunks(vfx, pos, Math.max(2, Math.min(7, Math.round(damage * 0.2))), ICE, 0.07, 4.5, tB, 0.9, 0.2);
    spray(vfx, SHAVINGS, pos, 1.1, 1, 0, tB, 1);
    tick(fx, pos, 0.55, 0.85);
  }

  end(reason: RemoveReason, pos: Vec3): void {
    if (this.gone) return;
    this.gone = true;
    const fx = this.fx, vfx = fx.vfx, cl = this.cells;
    const gy = this.group.position.y;
    fx.scene.remove(this.group);
    this.blocks.dispose();
    if (reason === 'cancel') return;
    const broken = reason !== 'expire';
    const low = fx.quality === 'low';
    const cs = Math.cos(this.yaw), sn = Math.sin(this.yaw);
    // which way it was knocked down, if it was
    const dx = pos.x - this.at.x, dz = pos.z - this.at.z;
    const side = dx * sn + dz * cs >= 0 ? -1 : 1;
    qB.setFromAxisAngle(Y_AXIS, this.yaw);
    // it slumps and tumbles apart, block by block (from the top course down)
    for (let k = 0; k < this.count; k++) {
      if (low && k % 2) continue;
      const o = k * 7, x = cl[o], y = cl[o + 1];
      const seed = Math.abs(Math.sin(k * 12.9898 + 4.1)) % 1;
      const lean = (broken ? side * (2.5 + 3 * seed) : (seed - 0.5) * 2.4) + (y / this.H) * (seed > 0.5 ? 1 : -1) * 0.8;
      setV(tA, this.at.x + x * cs, gy + y, this.at.z - x * sn);
      setV(tB, sn * lean + cs * (seed - 0.5) * 1.5, broken ? 1.5 + 2.5 * seed : 0.4, cs * lean - sn * (seed - 0.5) * 1.5);
      vfx.meshEffect({
        geometry: BLOCK, material: SAWN, position: tA, rotation: qB, shape: setV(tC, cl[o + 2], cl[o + 3], cl[o + 4]), scale: [1, 1, 0.92, 0],
        velocity: tB, gravity: 1.5, drag: 0.2, spin: (seed - 0.5) * 3, life: 0.6 + 0.25 * (y / this.H) + 0.1 * seed,
        delay: broken ? 0 : (1 - y / this.H) * 0.12,
      });
    }
    for (let i = -1; i <= 1; i++) {
      const x = i * this.W * 0.33;
      setV(tA, this.at.x + x * cs, this.baseY + 0.3, this.at.z - x * sn);
      spray(vfx, 'frostPuff', tA, 1.2, 1, broken ? 0 : 0.25, UP, 1.4);
      spray(vfx, 'iceShards', tA, 0.8, broken ? 1.3 : 0.6, broken ? 0 : 0.3, UP, 1.1);
    }
    if (broken) chunks(vfx, setV(tA, this.at.x, this.baseY + this.H * 0.5, this.at.z), Math.round(10 * vfx.detailAt(this.at)), ICE, 0.12, 7, UP, 1.3, 0.2);
    sfx(fx.audio, 'ice.construct.break', this.at, broken ? 1 : 0.75, broken ? 1 : 0.85);
    sfx(fx.audio, 'tile.crumble', this.at, 0.5, 1.1, broken ? 0.05 : 0.3);
    fx.feel.shake(broken ? 0.4 : 0.2, this.at);
  }
}

skinConstruct('oskar.coldStorage', (fx, c) => new WallView(fx, c));

skinCue('oskar.coldStorage', (fx, cue) => {
  const vfx = fx.vfx, at = cue.pos;
  if (cue.scale <= 0) {
    // no room: a puff of frost and a dull knock
    spray(vfx, 'frostPuff', setV(tA, at.x, at.y + 0.4, at.z), 0.9, 1, 0, UP, 1.3);
    spray(vfx, SHAVINGS, setV(tA, at.x, at.y + 0.2, at.z), 1, 1, 0, UP, 1);
    sfx(fx.audio, 'foot.rock', at, 0.7, 0.5);
    sfx(fx.audio, 'ice.impact.light', at, 0.4, 0.6);
    return;
  }
  // the cut: one straight slate line scored across the ground where it comes up
  const d = unit(setV(tA, cue.dir.x, 0, cue.dir.z), tA, FORWARD);
  const yaw = Math.atan2(d.x, d.z);
  vfx.meshEffect({
    geometry: vfx.geo.quad, material: CUT, position: setV(tB, at.x, at.y + 0.05, at.z), rotation: flatTurn(yaw), shape: v3(cue.scale * 0.52, 0.07, 1),
    scale: [0.3, 1, 'outCubic'], alpha: [1, 1, 0], life: 0.4,
  });
  sfx(fx.audio, 'slide', at, 0.3, 1.7);
});

skinAction('oskar.coldStorage', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  const side = poseSide(ev.pose) || -1;
  if (ev.phase === 'windup') return new IceHand(fx, f, side, 'plate', 0.16);
  if (ev.phase === 'release') {
    const at = fx.hand(f.id, side, tA);
    tick(fx, mine ? null : at, 0.45, 0.7);
    if (!mine) spray(fx.vfx, SHAVINGS, at, 1, 0.8, 0, UP, 0.9);
    if (mine) fx.feel.kick(0.7, 0);
  }
  return undefined;
});

// ===========================================================================
// Skate: a glide on blades of ice, and the ribbon it leaves
// ===========================================================================

/** Two blade lines: thin strips in XY running from y = -1 to y = 0, a boot's width apart. */
const TRACKS = ((): THREE.BufferGeometry => {
  const t: number[] = [];
  for (const x of [-0.07, 0.07]) {
    const a = x - 0.008, b = x + 0.008;
    t.push(a, -1, 0, b, -1, 0, b, 0, 0, a, -1, 0, b, 0, 0, a, 0, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(t), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((t.length / 3) * 2), 2));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return ensureMask(g);
})();
const TRACK_LINE: EffectParams = { color: RIME, intensity: 1.15, opaque: 0.9, alpha: 0.95, tile: [1, 1], scroll: [0, 0], softness: 0.05, erode: -0.5, heat: 1, heatBias: 0.4 };
const THIN_ICE: EffectParams = { ...GLASSY, alpha: 0.6, opaque: 0.7 };

class SkateIceView implements EntityView<Zone> {
  private readonly sheet: MeshEffectHandle;
  private readonly tracks: MeshEffectHandle | null = null;

  constructor(fx: FxCtx, z: Zone) {
    const vfx = fx.vfx;
    const at = grounded(fx, z.pos, tA);
    // laid under him as he passes: the blade lines run back the way he came
    const o = fx.sim.fighters.get(z.owner);
    let yaw = z.yaw, moving = false;
    if (o) {
      const v = o.body.vel;
      if (Math.hypot(v.x, v.z) > 2) { yaw = Math.atan2(v.x, v.z); moving = true; }
    }
    const turn = flatTurn(yaw);
    this.sheet = vfx.meshEffect({ geometry: SHEET, material: THIN_ICE, position: setV(tB, at.x, at.y + 0.03, at.z), rotation: turn, scale: z.radius * 0.8, life: Infinity, intro: 0.15 });
    if (moving) {
      this.tracks = vfx.meshEffect({
        geometry: TRACKS, material: TRACK_LINE, position: setV(tB, at.x, at.y + 0.045, at.z), rotation: turn, shape: v3(1, z.radius * 1.4, 1), scale: 1,
        life: Infinity, intro: 0.05,
      });
    }
    stamp(vfx, 'frost', at, z.radius * 1.05, Math.max(1, z.until - fx.sim.time) + 0.5, undefined, 0.8);
  }

  update(): void { /* it only lies there */ }

  end(reason: RemoveReason): void {
    const slow = reason === 'expire' ? 0.6 : 0.25;
    this.sheet.stop(slow);
    this.tracks?.stop(slow);
  }
}

skinZone('oskar.skateIce', (fx, z) => new SkateIceView(fx, z));

const cornersOf = new WeakMap<THREE.Object3D, [THREE.Object3D, THREE.Object3D]>();
/** Two points fixed low in the corners of the view, for spray that has to stay with the camera for the length of a glide. */
function viewCorners(camera: THREE.Object3D): [THREE.Object3D, THREE.Object3D] {
  let c = cornersOf.get(camera);
  if (!c) {
    c = [new THREE.Object3D(), new THREE.Object3D()];
    c[0].position.set(-0.85, -0.62, -1.1);
    c[1].position.set(0.85, -0.62, -1.1);
    camera.add(c[0], c[1]);
    cornersOf.set(camera, c);
  }
  return c;
}
const BLADE_SPRAY: ParticleOverrides = { speed: [2, 5.5], spread: 0.55, scale: 1.2 };
const EDGE_SPRAY: ParticleOverrides = { speed: [1, 3], spread: 0.6, scale: 0.9 };

skinCue('oskar.skate', (fx, cue) => {
  const vfx = fx.vfx, at = cue.pos, dur = Math.max(0.2, cue.dur);
  const mine = fx.viewId === cue.owner;
  const f = fx.sim.fighters.get(cue.owner);
  const d = unit(setV(tA, cue.dir.x, 0, cue.dir.z), tA, FORWARD);
  frame(d, fS, fU);
  if (f) {
    const feet = f.body.pos;
    // white shavings thrown up off the blades, a line of cold left hanging
    for (let side = -1; side <= 1; side += 2) {
      const e = vfx.emitter(SHAVINGS, BLADE_SPRAY);
      e.follow = feet;
      e.direction.set(fS.x * side * 0.5 - d.x * 0.7, 0.8, fS.z * side * 0.5 - d.z * 0.7);
      e.rate = mine ? 40 : 70;
      e.remaining = dur;
    }
    if (!mine && fx.quality !== 'low') {
      const c = vfx.emitter('frostPuff', { scale: 0.5, speed: [0.1, 0.6], life: [0.5, 0.9] });
      c.follow = feet;
      c.rate = 16;
      c.remaining = dur;
    }
    if (mine) {
      const corners = viewCorners(fx.camera);
      for (let i = 0; i < 2; i++) {
        const e = vfx.emitter(SHAVINGS, EDGE_SPRAY);
        e.follow = corners[i];
        e.direction.set(fS.x * (i ? 1 : -1), 0.6, fS.z * (i ? 1 : -1));
        e.velocity.set(d.x * cue.scale, 0, d.z * cue.scale);
        e.rate = 70;
        e.remaining = dur;
      }
    }
  }
  // the push-off: the back blade bites
  spray(vfx, 'iceShards', setV(tB, at.x, at.y + 0.1, at.z), 0.6, 0.8, 0, setV(tC, -d.x, 0.8, -d.z), 0.7);
  // a long blade squeal
  sfx(fx.audio, 'glide', mine ? null : at, 0.7, 1.5);
  sfx(fx.audio, 'ice.cast.light', mine ? null : at, 0.5, 0.8);
  tick(fx, mine ? null : at, 0.4, 1.2);
  if (mine) fx.feel.punchFov(3);
});

skinCue('oskar.skateBreak', (fx, cue) => {
  // stopped short at an edge: the blades dig in sideways and throw a fan of ice ahead
  const vfx = fx.vfx, at = cue.pos;
  const s = fitToEye(at, 1, 0.4, 0.2);
  spray(vfx, 'iceShards', setV(tA, at.x, at.y + 0.1, at.z), s * 0.8, 1.2, 0, setV(tB, cue.dir.x, 0.6, cue.dir.z), 0.7, undefined, setV(tC, cue.dir.x * 4, 0, cue.dir.z * 4));
  spray(vfx, SHAVINGS, setV(tA, at.x, at.y + 0.1, at.z), 1.3, 1.5, 0, setV(tB, cue.dir.x, 0.8, cue.dir.z), 0.8);
  sfx(fx.audio, 'ice.impact.light', at, 0.6, 0.9);
  tick(fx, at, 0.5, 0.7);
});

skinAction('oskar.skate', (fx, ev) => {
  // the glide runs out: he straightens up and the blades let go in a last scatter of chips
  if (ev.phase !== 'sustainEnd') return undefined;
  const at = fx.feet(ev.f.id, tA);
  spray(fx.vfx, SHAVINGS, setV(tB, at.x, at.y + 0.08, at.z), 1.2, 1.2, 0, UP, 1.1);
  tick(fx, fx.viewId === ev.f.id ? null : at, 0.35, 1);
  return undefined;
});

// ===========================================================================
// Frost Shell: the shell he holds up, and what a blow on it costs the one who struck it
// ===========================================================================

/** A rough shell: a shallow dome of big flat plates in XY, bulging toward +Z (rim radius about 1, depth 1), its rim broken. */
const SHELL = ((): THREE.BufferGeometry => {
  const SEG = 7, RINGS = 3;
  const rnd = (i: number): number => { const x = Math.sin(i * 127.1 + 3.7) * 43758.5453; return x - Math.floor(x); };
  const rows: number[][][] = [];
  for (let r = 0; r < RINGS; r++) {
    const t = r / RINGS, row: number[][] = [];
    for (let i = 0; i < SEG; i++) {
      const a = ((i + r * 0.5) / SEG) * Math.PI * 2;
      const j = (rnd(r * 17 + i) - 0.5) * (r === 0 ? 0.2 : 0.14);
      const rad = Math.cos(t * Math.PI * 0.5) * (1 + j);
      row.push([Math.cos(a) * rad, Math.sin(a) * rad, Math.sin(t * Math.PI * 0.5) * (1 + j * 0.5)]);
    }
    rows.push(row);
  }
  const apex = [0, 0, 1];
  const tris: number[] = [];
  const tri = (a: number[], b: number[], c: number[]): void => { tris.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
  for (let r = 0; r < RINGS; r++) {
    for (let i = 0; i < SEG; i++) {
      const a = rows[r][i], b = rows[r][(i + 1) % SEG];
      if (r === RINGS - 1) { tri(a, b, apex); continue; }
      // (the next course sits half a plate round, so each gap takes one plate up and one down)
      const c = rows[r + 1][i], d = rows[r + 1][(i + 1) % SEG];
      tri(a, b, c);
      tri(b, d, c);
    }
  }
  return facets(tris);
})();
/** Cloudy shell ice: flat plates, white where it is still closing. */
const SHELL_ICE: EffectParams = {
  color: 0xb4e4f3, intensity: 1, opaque: 0.72, alpha: 0.85, flat: true, gloss: 0.9, lit: 0.6, side: 'double', tile: [1.4, 1.4], scroll: [0, 0], softness: 0.04,
  erode: -0.42, heat: 1, heatMix: [0.15, 0.25, 0], heatBias: 0.42, edgeColor: RIME, edgeWidth: 3,
};
const noop = (): void => {};

class FrostShell {
  dead = false;
  private readonly mesh: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;
  private readonly mid = v3();
  private readonly aim = v3(0, 0, -1);
  private k = 1;
  private w = 0;
  private pulse = 0;
  private want = true;
  private last: number;
  private upAt: number;

  constructor(private readonly fx: FxCtx, private readonly id: number) {
    const vfx = fx.vfx;
    this.mat = vfx.effectMaterial(SHELL_ICE);
    const mesh = this.mesh = new THREE.Mesh(SHELL, this.mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = RENDER_ORDER.vfxMesh + 4;
    this.last = this.upAt = vfx.time;
    // (its own draw call is the only clock a held guard has)
    mesh.onBeforeRender = (): void => {
      try { this.frame(); } catch { this.drop(); }
    };
    fx.scene.add(mesh);
    try { this.frame(); } catch { this.drop(); }
  }

  /** Raised again before it had gone. */
  raise(): void {
    this.want = true;
    this.upAt = this.fx.vfx.time;
  }

  lower(): void { this.want = false; }

  private frame(): void {
    const fx = this.fx, now = fx.vfx.time;
    const dt = Math.min(0.1, Math.max(0, now - this.last));
    this.last = now;
    const f = fx.sim.fighters.get(this.id);
    // (seen from outside only: the one who holds it sees the guard round the edge of their own view)
    const on = this.want && !!f && f.alive && fx.viewId !== this.id && (f.guarding || now - this.upAt < 0.15);
    this.w += ((on ? 1 : 0) - this.w) * Math.min(1, dt * (on ? 14 : 10));
    this.pulse = Math.max(0, this.pulse - dt * 4.5);
    if (!f || (!on && this.w < 0.03)) { this.drop(); return; }
    const k = this.k = f.mods.scale > 0 ? f.mods.scale : 1;
    const c = fx.chest(f.id, tA), look = fx.sim.aimDir(f, tB);
    // a shield wall: it stands upright and turns with him
    const l = Math.hypot(look.x, look.z);
    if (l > 0.05) setV(this.aim, look.x / l, 0, look.z / l);
    const a = this.aim, d = 0.42 * k;
    const m = setV(this.mid, c.x + a.x * d, c.y - 0.05 * k, c.z + a.z * d);
    const mesh = this.mesh;
    mesh.position.set(m.x, m.y, m.z);
    mesh.rotation.y = Math.atan2(a.x, a.z);
    const s = k * (0.8 + 0.2 * smooth(this.w)) * (1 + this.pulse * 0.04);
    mesh.scale.set(0.78 * s, 0.98 * s, 0.36 * s);
    // it closes over him plate by plate; a blow lights it for a moment
    (this.mat.uniforms.uErodeP.value as THREE.Vector4).x = -0.42 + (1 - this.w) * 0.95;
    (this.mat.uniforms.uColorP.value as THREE.Vector4).y = 1 + this.pulse * 1.4;
  }

  /** A blow cracks chips off it. */
  knock(pos: Vec3, strength: number): void {
    if (this.dead) return;
    this.pulse = Math.min(1.5, this.pulse + strength);
    const fx = this.fx, m = this.mid, a = this.aim, k = this.k;
    // where on the shell: the blow's point, kept within its face
    let dx = pos.x - m.x, dz = pos.z - m.z;
    const dy = pos.y - m.y, along = dx * a.x + dz * a.z;
    dx -= a.x * along; dz -= a.z * along;
    const r = Math.hypot(dx, dy, dz), lim = 0.55 * k, q = r > lim ? lim / r : 1;
    const at = setV(tA, m.x + dx * q + a.x * 0.3 * k, m.y + dy * q, m.z + dz * q + a.z * 0.3 * k);
    chunks(fx.vfx, at, strength > 1 ? 5 : 3, ICE, 0.055, 3.5, setV(tB, a.x, 0.4, a.z), 0.9, 0.2);
    spray(fx.vfx, SHAVINGS, at, 1, 0.9, 0, tB, 1);
  }

  /** Broken: it comes apart in plates. */
  shatter(): void {
    if (this.dead) return;
    const fx = this.fx, vfx = fx.vfx, m = this.mid, a = this.aim, k = this.k;
    frame(a, fS, fU);
    for (let i = 0; i < 5; i++) {
      const sx = (i % 3) - 1, sy = i < 3 ? 0.35 : -0.3;
      setV(tA, m.x + fS.x * sx * 0.4 * k + a.x * 0.25 * k, m.y + sy * k, m.z + fS.z * sx * 0.4 * k + a.z * 0.25 * k);
      shed(vfx, BLOCK, tA, 0.16 * k, setV(tB, a.x * 2 + fS.x * sx * 2.5, 1.5 + sy * 2, a.z * 2 + fS.z * sx * 2.5), 0.55);
    }
    spray(vfx, 'iceShards', m, 0.9 * k, 1.2, 0, a, 1.2);
    spray(vfx, SHAVINGS, m, 1.3, 1.5, 0, a, 1.3);
    this.drop();
  }

  private drop(): void {
    if (this.dead) return;
    this.dead = true;
    this.mesh.onBeforeRender = noop;
    this.mesh.visible = false;
    // (after this frame: not from inside its own draw call)
    queueMicrotask(() => {
      this.mesh.removeFromParent();
      this.mat.dispose();
    });
  }
}

skinStart((fx) => {
  const sim = fx.sim;
  const shells = new Map<number, FrostShell>();
  const raise = (id: number): void => {
    const s = shells.get(id);
    if (s && !s.dead) s.raise(); else shells.set(id, new FrostShell(fx, id));
  };
  sim.events.on('guard', (e) => {
    if (e.f.def.id !== 'oskar') return;
    try {
      const mine = fx.viewId === e.f.id;
      const s = shells.get(e.f.id);
      switch (e.what) {
        case 'up':
          if (!mine) raise(e.f.id);
          // it creaks shut
          sfx(fx.audio, 'ice.cast.light', mine ? null : e.pos, 0.3, 1.4);
          tick(fx, mine ? null : e.pos, 0.3, 0.8, 0.06);
          break;
        case 'down':
        case 'whiff':
          s?.lower();
          break;
        case 'block':
        case 'turn':
          s?.knock(e.pos, e.what === 'turn' ? 1.4 : 0.8);
          tick(fx, mine ? null : e.pos, 0.5, 0.9);
          break;
        case 'break':
          s?.shatter();
          sfx(fx.audio, 'ice.construct.break', mine ? null : e.pos, 0.5, 1.4);
          break;
      }
    } catch (err) {
      console.warn('[oskar skin] guard', err);
    }
  });
  for (const f of sim.fighters.values()) if (f.def.id === 'oskar' && f.alive && f.guarding) raise(f.id);
});
skinOwnsGuard('oskar');

skinCue('oskar.frostShell', (fx, cue) => {
  const vfx = fx.vfx, p = cue.pos;
  const o = fx.sim.fighters.get(cue.owner);
  // from the attacker toward the shell
  const to = o ? fx.chest(o.id, tA) : setV(tA, p.x, p.y, p.z - 1);
  const gap = Math.hypot(to.x - p.x, to.y - p.y, to.z - p.z);
  const d = unit(setV(tB, to.x - p.x, to.y - p.y, to.z - p.z), tB, FORWARD);
  // chips cracked off the shell where the blow landed
  const reach = Math.max(0, gap - 0.7);
  const on = setV(tC, p.x + d.x * reach, p.y + d.y * reach, p.z + d.z * reach);
  const back = setV(tD, -d.x, 0.3 - d.y, -d.z);
  chunks(vfx, on, 2, ICE, 0.06, 4, back, 0.9, 0.2);
  spray(vfx, SHAVINGS, on, 1.1, 0.8, 0, back, 1);
  // the hand that struck comes away white with frost
  const s = fitToEye(p, 0.7, 0.4, 0.1);
  vfx.meshEffect({ geometry: vfx.geo.ring, material: RIME_LINE, position: p, direction: d, scale: [0.12, s, 'outCubic'], erode: [0.05, 0.2, 1], life: 0.4 });
  spray(vfx, 'glints', p, s * 0.8, 0.8);
  if (cue.target !== fx.viewId) spray(vfx, 'frostPuff', p, s * 0.5, 0.5);
  tick(fx, on, 0.6, 0.9);
  sfx(fx.audio, 'ice.impact.light', p, 0.5, 1.2, 0.04);
});

// ===========================================================================
// Deep Winter: a wall of driving snow over a wide circle, and a gust of needles through it
// ===========================================================================

const STORM_WALL: EffectParams = {
  color: RIME, intensity: 1, alpha: 0.5, opaque: 0.6, side: 'double', tile: [9, 1.6], scroll: [1.3, 0.9], softness: 0.5, erode: 0.22,
  heat: 1, heatBias: 0.3, fadeUV: [0, 0, 0.05, 0.4],
};
const GUST_RING: EffectParams = { ...RIME_LINE, tile: [40, 1], erode: 0.3, softness: 0.1, alpha: 0.85 };
/** Snow driven sideways. */
const BLIZZARD: ParticleDef = {
  shape: 'flake', rate: 200, dir: FORWARD, spread: 0.3, speed: [4, 8], life: [0.6, 1], size: [0.05, 0.11], sizeEnd: 0.8, stretch: 0.012,
  drag: 0.3, gravity: 0.15, turbulence: 0.5, turbulenceFreq: 0.8, spin: [1, 3], color: RIME, intensity: 1.3, alpha: 0.95, opaque: 0.5,
  fadeIn: 0.08, fadeOut: 0.3,
};
/** Needles thrown outward along the ground from the middle of the storm. */
const GUST: ParticleDef = { ...NEEDLES, count: 60, dir: UP, spread: Math.PI / 2 + 0.1, spreadInner: Math.PI / 2 - 0.1, offset: [0.4, 1.6], life: [0.3, 0.5] };

class StormView implements EntityView<Zone> {
  private readonly wall: MeshEffectHandle;
  private readonly snow: ParticleEmitter;
  private readonly mist: ParticleEmitter | null;
  private readonly hum: LoopHandle;
  private readonly wind: LoopHandle;
  private readonly at = v3();
  private readonly every: number;
  private readonly tall: number;
  private gusts = 0;
  private t = 0;

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx;
    const full = Math.max(z.radius, typeof z.def.radius === 'number' ? z.def.radius : z.radius);
    const at = grounded(fx, z.pos, this.at);
    const tall = this.tall = z.def.height ?? 6;
    this.every = z.def.tickEvery ?? 0;
    this.gusts = this.every > 0 ? Math.floor((fx.sim.time - z.born) / this.every) : 0;
    this.wall = vfx.meshEffect({
      geometry: vfx.geo.cylinder, material: STORM_WALL, position: at, direction: UP, shape: v3(1, 1, tall / full), scale: 1, life: Infinity, intro: 0.3,
    });
    this.snow = vfx.emitter(BLIZZARD, { jitter: v3(full * 0.55, tall * 0.4, full * 0.55) });
    this.snow.position.set(at.x, at.y + tall * 0.45, at.z);
    this.mist = fx.quality === 'low' ? null : vfx.emitter('frostPuff', { jitter: v3(full * 0.6, 0.2, full * 0.6), scale: 1.7 });
    if (this.mist) { this.mist.rate = 9; this.mist.position.set(at.x, at.y + 0.4, at.z); }
    stamp(vfx, 'frost', at, full * 1.02, Math.max(1, z.until - fx.sim.time) + 4, undefined, 1);
    this.hum = sfxLoop(fx.audio, 'ice.zone', at, 0.7, 0.8);
    this.wind = sfxLoop(fx.audio, 'updraft', at, 0.6, 1.25);
    // it drops: a ring of white runs out along the ground
    const cam = fx.camera.position;
    if (Math.hypot(cam.x - at.x, cam.z - at.z) > full + 1) ring(vfx, setV(tA, at.x, at.y + 0.1, at.z), full, RIME, 0.5, 1.2, 0.5);
    this.update(0, z);
  }

  update(dt: number, z: Zone): void {
    this.t += dt;
    const fx = this.fx, at = this.at;
    this.wall.setScale(z.radius);
    // the wind swings round
    const a = this.t * 0.45 + (z.id % 13);
    this.snow.direction.set(Math.cos(a), -0.3, Math.sin(a));
    if (this.every <= 0) return;
    const k = Math.floor((fx.sim.time - z.born) / this.every);
    if (k > this.gusts) {
      this.gusts = k;
      // a gust of needles sweeps out from the middle
      const vfx = fx.vfx, R = z.radius;
      // (for someone standing in it the gust is a thin line that runs past along the ground, not a white band across the view)
      const cam = fx.camera.position;
      const inside = Math.hypot(cam.x - at.x, cam.z - at.z) < R + 1 && cam.y - at.y < this.tall;
      if (!inside) ring(vfx, setV(tA, at.x, at.y + 0.25, at.z), R, RIME, 0.5, 1.5, 0.35);
      vfx.meshEffect({
        geometry: vfx.geo.ringThin, material: GUST_RING, position: setV(tA, at.x, at.y + (inside ? 0.15 : 1), at.z), direction: UP,
        scale: [R * 0.08, R, 'outCubic'], erode: [0.1, 0.2, 1], alpha: inside ? 0.5 : 1, life: 0.5,
      });
      ov.scale = 1.2; ov.countScale = (fx.quality === 'low' ? 1 : 2) * vfx.detailAt(at); ov.delay = undefined; ov.dir = undefined; ov.spread = undefined;
      ov.tint = undefined; ov.velocity = undefined; ov.jitter = undefined;
      vfx.burst(GUST, setV(tA, at.x, at.y + 0.9, at.z), ov);
      sfx(fx.audio, 'ice.cast.heavy', at, 0.6, 1.35);
      sfx(fx.audio, 'updraft', at, 0.5, 1.6);
      fx.feel.shake(0.14, at);
    }
  }

  end(reason: RemoveReason): void {
    const slow = reason === 'expire' ? 0.9 : 0.4;
    this.wall.stop(slow);
    this.snow.stop();
    this.mist?.stop();
    this.hum.stop(slow);
    this.wind.stop(slow);
  }
}

skinZone('oskar.deepWinter', (fx, z) => new StormView(fx, z));

skinCue('oskar.deepWinter', (fx, cue) => {
  // the air whitens over the place before the storm drops
  const vfx = fx.vfx, R = cue.scale, dur = Math.max(0.3, cue.dur);
  const at = grounded(fx, cue.pos, tA);
  vfx.meshEffect({
    geometry: vfx.geo.cylinder, material: STORM_WALL, position: at, direction: UP, shape: v3(1, 1, 0.7), scale: [R * 0.5, R, 'outCubic'],
    alpha: [0, 0.5, 0.7, 0], life: dur + 0.25,
  });
  spray(vfx, 'snow', setV(tB, at.x, at.y + 3, at.z), 1.2, fx.quality === 'low' ? 2 : 4, 0, DOWN, 0.6, undefined, undefined, setV(tC, R * 0.6, 1.5, R * 0.6));
  stamp(vfx, 'frost', at, R * 0.6, dur + 2, undefined, 0.6);
  sfx(fx.audio, 'ice.charge', at, 0.6, 0.6);
  sfx(fx.audio, 'updraft', at, 0.4, 0.8);
});

skinAction('oskar.deepWinter', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  if (ev.phase === 'windup') return new ColdPalms(fx, f, 1, ev.ability.steps[ev.step]?.windup ?? 0.7);
  if (ev.phase === 'release') {
    const at = fx.chest(f.id, tA);
    // he breathes out
    if (!mine) {
      const aim = fx.sim.aimDir(f, tB);
      spray(fx.vfx, 'frostPuff', setV(tC, at.x + aim.x * 0.4, at.y + 0.35, at.z + aim.z * 0.4), 0.6, 1, 0, aim, 0.5, undefined, setV(tD, aim.x * 3, 0.5, aim.z * 3));
    }
    sfx(fx.audio, 'ice.ult', mine ? null : at, 1, 1);
    sfx(fx.audio, 'ult.cast', mine ? null : at, 0.9);
    if (mine) { fx.feel.kick(1, 0); fx.feel.punchFov(2); }
  }
  return undefined;
});

skinHit('oskar.deepWinter', (fx, res) => {
  // the needles find someone
  const p = res.point;
  spray(fx.vfx, SHAVINGS, p, 1, 0.8, 0, res.dir, 1);
  if (res.victim !== fx.viewId) spray(fx.vfx, 'glints', p, 0.7, 0.6);
  tick(fx, p, 0.35, 1.3);
});

// ===========================================================================
// Clean Break: the block of ice round a Frozen target splits along one straight line
// ===========================================================================

const SPLIT_FLASH: EffectParams = { color: RIME, intensity: 2.4, alpha: 0.9, tile: [1, 1], scroll: [0, 0], softness: 0.3, erode: -0.3, heat: 1, heatBias: 0.4, fadeUV: [0.15, 0.15, 0.1, 0.1] };

skinCue('oskar.cleanBreak', (fx, cue) => {
  const vfx = fx.vfx;
  const t = cue.target >= 0 ? fx.sim.fighters.get(cue.target) : undefined;
  const d = unit(setV(tA, cue.dir.x, 0, cue.dir.z), tA, FORWARD);
  frame(d, fS, fU);
  const hw = t ? Math.max(0.45, t.body.radius * 1.5) : 0.5, hh = t ? t.body.height * 0.55 : 0.95;
  const mid = t ? setV(tB, t.body.pos.x, t.body.pos.y + t.body.height * 0.52, t.body.pos.z) : setV(tB, cue.pos.x, cue.pos.y, cue.pos.z);
  const victim = cue.target === fx.viewId;
  // two halves fall away to either side of the line the blow travelled
  for (let side = -1; side <= 1; side += 2) {
    vA.set(fS.x * side, 0, fS.z * side); vB.set(0, 1, 0); vC.set(-d.x * side, 0, -d.z * side);
    qA.setFromRotationMatrix(mA.makeBasis(vA, vB, vC));
    vfx.meshEffect({
      geometry: HALF, material: CLEAR, position: mid, rotation: qA, shape: setV(tC, hw, hh, hw), scale: 1,
      velocity: setV(tD, fS.x * side * 1.5, 0.5, fS.z * side * 1.5), gravity: 1.1, spin: side * 0.9, erode: [-0.35, -0.3, 0.1, 1],
      alpha: victim ? 0.5 : 1, life: victim ? 0.35 : 0.7,
    });
  }
  // the line itself, for an instant
  vA.set(d.x, 0, d.z); vB.set(0, 1, 0); vC.set(fS.x, 0, fS.z);
  qA.setFromRotationMatrix(mA.makeBasis(vA, vB, vC));
  vfx.meshEffect({ geometry: vfx.geo.quad, material: SPLIT_FLASH, position: mid, rotation: qA, shape: setV(tC, hw * 1.2, hh * 1.15, 1), scale: [0.9, 1.05], alpha: [1, 0], life: 0.14 });
  spray(vfx, 'glints', mid, victim ? 0.5 : 1.1, 1);
  spray(vfx, SHAVINGS, mid, 1.2, 1.4, 0, UP, 1.4);
  // a single clean crack
  sfx(fx.audio, 'ice.construct.break', mid, 0.8, 1.5);
  tick(fx, mid, 0.5, 0.6);
  if (fx.viewId === cue.owner) fx.feel.hitStop(0.04);
});
