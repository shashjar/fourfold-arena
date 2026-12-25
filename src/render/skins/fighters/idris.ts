// Idris Sabbagh, the Sifter: loose sand, grit and dust that flows and hides.
//
// Nothing of his is solid for long. Where the other stone fighter builds in blocks and lands with a thud,
// he pours: thin streaks of grit, a roaring cone of sand, ground that slides away underfoot, a turning
// column that hides him, a ridge of dust running along the ground over where he swims. Dune yellow
// sand, umber where it is wet or deep, and one hard colour: teal glass, fused from the sand, that glints
// and rings.
//
// His guard (the Veil) has no skin hook, so it is driven from a watcher on the simulation's guard events
// (see `watch`).

import * as THREE from 'three';
import type { LoopHandle } from '../../../audio';
import { v3, type Vec3 } from '../../../core/math';
import type { Projectile, RemoveReason, Zone } from '../../../sim/types';
import { RENDER_ORDER } from '../../shared';
import { PARTICLE_PRESETS, ensureMask, type EffectParams, type MeshEffectHandle, type ParticleDef, type ParticleEmitter, type RibbonHandle } from '../../vfx';
import { skinAction, skinCue, skinHit, skinOwnsGuard, skinProjectile, skinStart, skinZone, type ActionEvent, type ActionView, type EntityView, type FxCtx } from '../api';
import { UP, chunks, fitToEye, flashAt, puff, ring, setV, sfx, sfxLoop, stamp } from '../util';

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

const SAND = 0xd9b26f;
const SAND_LIGHT = 0xf0d49a;
const SAND_DARK = 0xa8834c;
const UMBER = 0x7b3f2a;
const TEAL = 0x2f6f6b;
const GLASS = 0x58c9bc;
const GLASS_HOT = 0xc4f7ee;

// ---------------------------------------------------------------------------
// Particles (module scope: compiled once)
// ---------------------------------------------------------------------------

const P = PARTICLE_PRESETS;
const DOWN: Vec3 = { x: 0, y: -1, z: 0 };
/** Loose grains thrown into the air. */
const GRAIN: ParticleDef = { ...P.sandSpray, color: SAND_LIGHT, colorEnd: 0xc49a55 };
/** Hanging sand-coloured dust. */
const HAZE: ParticleDef = { ...P.dust, color: 0xdcb876, colorEnd: 0xb08b52 };
const HAZE_RING: ParticleDef = { ...P.dustRing, color: 0xdcb876, colorEnd: 0xb08b52 };
const HAZE_FRONT: ParticleDef = { ...P.shockDust, color: 0xdcb876, colorEnd: 0xb08b52 };
/** Teal glints off glass. */
const GLINT: ParticleDef = { ...P.glints, color: GLASS_HOT, colorEnd: GLASS };
/** Grains drawn in to a point (a hand, a charge). Scale sets the gather radius. */
const GATHER: ParticleDef = {
  shape: 'spark', count: 10, rate: 50, spread: Math.PI, offset: [0.3, 0.55], speed: [-2.4, -1.5], life: [0.18, 0.3], size: [0.014, 0.03], stretch: 0.04,
  color: SAND_LIGHT, colorEnd: SAND, opaque: 1, lit: 1, fadeIn: 0.3, fadeOut: 0.15,
};
/** A thin fall of sand. */
const FALLING: ParticleDef = {
  shape: 'spark', count: 8, rate: 70, dir: DOWN, spread: 0.07, speed: [1.2, 2.6], life: [0.4, 0.7], size: [0.018, 0.036], stretch: 0.06, gravity: 1,
  color: SAND_LIGHT, colorEnd: 0xc49a55, alpha: 0.9, opaque: 1, lit: 1, fadeIn: 0.05, fadeOut: 0.25, variance: 0.3,
};
/** Sand sliding in along the ground toward a centre. */
const SLIDE: ParticleDef = {
  shape: 'smoke', rate: 30, dir: UP, spread: Math.PI / 2 + 0.03, spreadInner: Math.PI / 2 - 0.03, offset: [1.1, 2.9], speed: [-2.2, -1.2], life: [0.8, 1.2],
  size: [0.2, 0.4], sizeEnd: 0.6, color: 0xe6c583, colorEnd: SAND_DARK, alpha: 0.5, opaque: 1, lit: 1, fadeIn: 0.25, fadeOut: 0.4,
};
/** The body of the blast: a hard spray of grains down a cone. */
const BLAST: ParticleDef = {
  shape: 'spark', count: 70, rate: 200, spread: 0.46, speed: [16, 30], life: [0.18, 0.32], size: [0.03, 0.06], stretch: 0.045, drag: 1.2, gravity: 0.3,
  color: SAND_LIGHT, colorEnd: 0xc49a55, alpha: 0.95, opaque: 1, lit: 1, fadeIn: 0.02, fadeOut: 0.35, variance: 0.3,
};
/** A fountain of sand. */
const FOUNTAIN: ParticleDef = { ...GRAIN, count: 50, spread: 0.32, speed: [5, 12], life: [0.5, 1], size: [0.035, 0.07] };
/** Dust wrapped round a turning column: the emitter is carried round it. */
const WHIRL: ParticleDef = {
  shape: 'smoke', count: 4, rate: 26, dir: UP, spread: 0.5, speed: [0.3, 1.3], life: [0.7, 1.2], size: [0.5, 0.9], sizeEnd: 1.7, drag: 0.6, gravity: -0.05,
  color: 0xe6c583, colorEnd: 0xb08b52, alpha: 0.5, opaque: 1, lit: 1, fadeIn: 0.25, fadeOut: 0.5, inherit: 0.6,
};
/** Low dust crawling over dunes. */
const CRAWL: ParticleDef = {
  shape: 'smoke', count: 6, rate: 16, dir: UP, spread: 1.2, speed: [0.2, 0.7], life: [1.2, 2], size: [0.5, 1], sizeEnd: 1.6, drag: 0.8,
  color: 0xe6c583, colorEnd: 0xb08b52, alpha: 0.32, opaque: 1, lit: 1, fadeIn: 0.3, fadeOut: 0.5,
};

// ---------------------------------------------------------------------------
// Effect materials
// ---------------------------------------------------------------------------

/** Sand in motion: streaky, soft-edged, never quite solid. */
const SAND_FLOW: EffectParams = { color: 0xe8c684, intensity: 1, opaque: 0.85, lit: 1, tile: [3, 1], scroll: [0.2, -2.6], softness: 0.45, erode: 0.2 };
const SAND_CORE: EffectParams = { ...SAND_FLOW, color: 0xf6dfaa, tile: [2, 1], scroll: [-0.3, -3.4], erode: 0.3 };
/** A funnel floor: bands of sand turning in toward the middle. */
const FUNNEL: EffectParams = { color: 0x8f6537, intensity: 0.9, opaque: 1, lit: 1, tile: [5, 2.2], scroll: [0.16, 0.55], softness: 0.3, erode: 0.3 };
const FUNNEL_PIT: EffectParams = { color: 0x4f2c1e, intensity: 0.8, opaque: 1, lit: 1, tile: [3, 1.5], scroll: [0.3, 0.9], softness: 0.5, erode: -0.1 };
/** Rippled dunes, crawling. */
const DUNES: EffectParams = { color: 0xd4ab66, intensity: 0.95, opaque: 1, lit: 1, tile: [9, 5], scroll: [0.012, -0.05], softness: 0.35, erode: 0.22 };
const DUNE_EDGE: EffectParams = { color: SAND_LIGHT, intensity: 1.1, opaque: 0.8, lit: 1, tile: [14, 1], scroll: [0.05, 0], softness: 0.4, erode: 0.1 };
/** A turning column of dust. */
const COLUMN: EffectParams = { color: 0xd9b673, intensity: 0.95, opaque: 0.9, lit: 1, tile: [2, 1.2], scroll: [0.55, -0.35], softness: 0.55, erode: 0.18, side: 'double' };
/** The same wall as seen by someone standing inside it: thin enough to see out through. */
const COLUMN_THIN: EffectParams = { ...COLUMN, alpha: 0.42 };
const COLUMN_INNER: EffectParams = { ...COLUMN, color: 0xb9925a, tile: [3, 1.5], scroll: [-0.8, -0.5], erode: 0.3 };
/** Low mound of pushed-up sand. */
const MOUND: EffectParams = { color: 0xdcb876, intensity: 1, opaque: 1, lit: 1, tile: [2, 2], scroll: [0, 0], softness: 0.2, erode: -0.2, displace: 0.12, displaceTile: 2, displaceSpeed: 0.4 };
/** Fused glass: hard, faceted, bright. */
const GLASS_FX: EffectParams = { color: 0x7fe3d6, flat: true, lit: 0.6, solid: true, intensity: 1.5, gloss: 1, softness: 0.02, erode: -1, heat: 0, heatBias: 0.5 };
const GHOST: EffectParams = { color: GLASS, intensity: 1.8, alpha: 0.42, opaque: 0, tile: [2, 3], scroll: [0, -0.4], softness: 0.6, erode: 0.1 };

// ---------------------------------------------------------------------------
// Scratch and helpers
// ---------------------------------------------------------------------------

const tA = v3(), tB = v3(), tC = v3(), tD = v3();
const _v = new THREE.Vector3();
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const noop = (): void => {};
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const CONE_HALF = Math.tan(0.5);
const BLAST_SHAPE: Vec3 = v3(CONE_HALF, CONE_HALF, 1);
const BLAST_INNER: Vec3 = v3(CONE_HALF * 0.55, CONE_HALF * 0.55, 1);
const SHARD_SHAPE: Vec3 = v3(0.055, 0.03, 0.55);
const MOUND_SHAPE: Vec3 = v3(1, 1, 0.5);
const SPOUT_SHAPE: Vec3 = v3(0.32, 0.32, 1);

/** The surface a ground effect sits on: the terrain, or the level of `refY` when that is well clear of it. */
function floorAt(fx: FxCtx, x: number, z: number, refY: number): number {
  const g = fx.ground(x, z);
  return Math.abs(refY - g) > 0.7 ? refY : g;
}

let columnGeoCache: THREE.BufferGeometry | null = null;
/** An open tube along +Z from z = 0 to 1, narrower at the foot (0.55) than at the head (1). */
function columnGeo(): THREE.BufferGeometry {
  if (!columnGeoCache) {
    const g = new THREE.CylinderGeometry(1, 0.55, 1, 20, 8, true);
    g.translate(0, 0.5, 0);
    g.rotateX(Math.PI / 2);
    g.computeBoundingSphere();
    // the mask fades the head and the foot, so the column has no hard rim
    const pos = g.getAttribute('position');
    const mask = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      mask[i] = Math.min(1, (1 - z) * 2.6) * Math.min(1, 0.35 + z * 4);
    }
    g.setAttribute('aMask', new THREE.BufferAttribute(mask, 1));
    columnGeoCache = g;
  }
  return columnGeoCache;
}

let stripGeoCache: THREE.BufferGeometry | null = null;
/** A unit sheet in XY that hangs down from the origin. */
function stripGeo(): THREE.BufferGeometry {
  if (!stripGeoCache) {
    const g = new THREE.PlaneGeometry(1, 1, 1, 4);
    g.translate(0, -0.5, 0);
    stripGeoCache = ensureMask(g);
  }
  return stripGeoCache;
}

/** A burst of sand thrown up from a point on the ground: grains, a spout, a ring of haze. */
function fountain(fx: FxCtx, at: Vec3, radius: number, height: number, power: number): void {
  const vfx = fx.vfx, low = fx.quality === 'low';
  puff(vfx, FOUNTAIN, at, 1, undefined, power * (low ? 0.6 : 1), UP);
  vfx.meshEffect({
    geometry: vfx.geo.cone, material: SAND_FLOW, position: at, direction: UP, shape: SPOUT_SHAPE, scale: [height * 0.3, height, 'outCubic'], alpha: [0.9, 0.8, 0],
    erode: [0.1, 0.4, 1], life: 0.45,
  });
  puff(vfx, HAZE_RING, at, radius / 2.2);
  puff(vfx, HAZE, setV(tD, at.x, at.y + height * 0.35, at.z), fitToEye(tD, radius * 0.6, 0.4), undefined, 1.4);
  ring(vfx, at, radius, SAND_LIGHT, 0.4, 0.9, 0.75, undefined, 0.5);
  stamp(vfx, 'dustMark', at, radius * 0.8, 5, SAND_LIGHT, 0.8);
}

// ---------------------------------------------------------------------------
// The Veil (his guard): a thin curtain of falling sand, driven from the guard events
// ---------------------------------------------------------------------------

const VEIL_AHEAD = 0.8;
const VEIL_WIDTH = 1.5;
const VEIL_HEIGHT = 1.9;

class Veil {
  dead = false;
  private readonly sheet: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;
  private readonly fall: ParticleEmitter;
  private readonly foot: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly mine: boolean;
  private k = 0;
  private last: number;

  constructor(private readonly fx: FxCtx, private readonly id: number) {
    const vfx = fx.vfx;
    this.mine = id === fx.viewId;
    // (seen from behind it the sheet would be in the player's face: they get the falling grains only)
    const mat = this.mat = vfx.effectMaterial({ color: 0xe8c684, intensity: 1, alpha: 0, opaque: 0.75, lit: 1, tile: [5, 1], scroll: [0, 1.7], softness: 0.5, erode: 0.24, side: 'double' });
    const sheet = this.sheet = new THREE.Mesh(stripGeo(), mat);
    sheet.renderOrder = RENDER_ORDER.vfxMesh;
    sheet.frustumCulled = false;
    sheet.onBeforeRender = () => {
      try { this.frame(); } catch { this.dispose(); }
    };
    this.fall = vfx.emitter(FALLING, { scale: this.mine ? 0.8 : 1.2 });
    this.fall.rate = 0;
    this.foot = vfx.emitter(HAZE, { jitter: v3(0.5, 0.05, 0.5), scale: 0.4 });
    this.foot.rate = 0;
    this.last = vfx.time;
    this.loop = sfxLoop(fx.audio, 'slide', this.mine ? null : fx.chest(id, tA), 0.16, 1.5);
    this.follow();
    fx.scene.add(sheet);
    sfx(fx.audio, 'foot.sand', this.mine ? null : fx.chest(id, tA), 0.5, 1.3);
  }

  /** Hang in front of him. Returns false once he has dropped his guard or gone. */
  private follow(): boolean {
    const fx = this.fx, f = fx.sim.fighters.get(this.id);
    if (!f) return false;
    const yaw = f.body.yaw, sn = Math.sin(yaw), cs = Math.cos(yaw);
    const x = f.body.pos.x - sn * VEIL_AHEAD, z = f.body.pos.z - cs * VEIL_AHEAD;
    const top = f.body.pos.y + VEIL_HEIGHT;
    this.sheet.position.set(x, top, z);
    this.sheet.rotation.y = yaw;
    this.sheet.scale.set(VEIL_WIDTH, VEIL_HEIGHT * this.k, 1);
    this.sheet.updateMatrixWorld(true);
    this.mat.uniforms.uShape.value.z = this.mine ? 0 : 0.62 * this.k;
    // one grain source carried to and fro along the top edge makes a line of falling sand
    const along = (Math.random() - 0.5) * VEIL_WIDTH;
    this.fall.position.set(x + cs * along, top - (this.mine ? 0.15 : 0), z - sn * along);
    this.foot.position.set(x, f.body.pos.y + 0.1, z);
    return f.alive && f.guarding;
  }

  private frame(): void {
    if (this.dead) return;
    const now = this.fx.vfx.time;
    let dt = now - this.last;
    this.last = now;
    if (dt < 0) dt = 0; else if (dt > 0.25) dt = 0.25;
    const up = this.follow();
    this.k = up ? Math.min(1, this.k + dt / 0.16) : Math.max(0, this.k - dt / 0.22);
    const low = this.fx.quality === 'low';
    this.fall.rate = up ? (this.mine ? 34 : 80) * (low ? 0.6 : 1) : 0;
    this.foot.rate = up && !this.mine ? 8 : 0;
    this.loop.setVolume(0.16 * this.k);
    if (!this.mine) this.loop.setPos(setV(tD, this.sheet.position.x, this.sheet.position.y - 0.8, this.sheet.position.z));
    if (!up && this.k <= 0) this.dispose();
  }

  /** A blow lands on it: sand jumps out of the curtain there. */
  flick(pos: Vec3): void {
    if (this.dead) return;
    puff(this.fx.vfx, GRAIN, pos, 0.7, undefined, 0.5);
    puff(this.fx.vfx, HAZE, pos, fitToEye(pos, 0.6, 0.3), undefined, 0.6);
    sfx(this.fx.audio, 'foot.sand', this.mine ? null : pos, 0.6, 1.5);
  }

  dispose(): void {
    if (this.dead) return;
    this.dead = true;
    this.sheet.onBeforeRender = noop;
    this.sheet.removeFromParent();
    this.mat.dispose();
    this.fall.stop();
    this.foot.stop();
    this.loop.stop(0.15);
  }
}

const watched = new WeakSet<object>();
/** Follow the simulation's guard events for this view (once): there is no skin hook for a guard. Never throws. */
function watch(fx: FxCtx): void {
  const sim = fx.sim;
  if (watched.has(sim)) return;
  watched.add(sim);
  try {
    const veils = new Map<number, Veil>();
    const raise = (id: number): void => {
      const v = veils.get(id);
      if (!v || v.dead) veils.set(id, new Veil(fx, id));
    };
    sim.events.on('guard', (e) => {
      if (e.f.def.id !== 'idris') return;
      if (e.what === 'up') { raise(e.f.id); return; }
      const v = veils.get(e.f.id);
      if (v && !v.dead && (e.what === 'block' || e.what === 'break')) v.flick(e.pos);
    });
    for (const f of sim.fighters.values()) if (f.def.id === 'idris' && f.alive && f.guarding) raise(f.id);
  } catch (err) {
    console.warn('[idris skin] guard watcher not installed', err);
  }
}
skinStart(watch);
skinOwnsGuard('idris');

skinCue('idris.veil', (fx, cue) => {
  watch(fx);
  // the curtain spits a handful of sand into the attacker's eyes
  const vfx = fx.vfx, mine = cue.owner === fx.viewId;
  const from = setV(tA, cue.pos.x + cue.dir.x * VEIL_AHEAD, cue.pos.y + 0.25, cue.pos.z + cue.dir.z * VEIL_AHEAD);
  puff(vfx, GRAIN, from, 0.8, undefined, 0.8, cue.dir, setV(tB, cue.dir.x * 9, 2, cue.dir.z * 9));
  const target = fx.sim.fighters.get(cue.target);
  if (target && cue.target !== fx.viewId) {
    const to = setV(tB, target.body.pos.x, target.body.pos.y + target.body.height * 0.9, target.body.pos.z);
    const r = vfx.ribbon({ width: 0.16, life: 0.28, color: SAND, coreColor: SAND_LIGHT, intensity: 1.1, opaque: 0.9, alpha: 0.8, softness: 0.4 });
    for (let i = 0; i <= 6; i++) {
      const k = i / 6;
      r.push(setV(tC, from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k + Math.sin(k * Math.PI) * 0.3, from.z + (to.z - from.z) * k));
    }
    r.end();
    puff(vfx, HAZE, to, 0.6, undefined, 0.8);
  }
  sfx(fx.audio, 'earth.cast.light', mine ? null : from, 0.45, 1.6);
});

// ---------------------------------------------------------------------------
// Strike: Grit (three streaks of grit, then a shard of glass)
// ---------------------------------------------------------------------------

skinAction('idris.grit', (fx, ev) => {
  watch(fx);
  if (ev.phase !== 'release') return;
  const mine = ev.f.id === fx.viewId;
  const shard = ev.step === 3;
  const side = ev.step === 1 || shard ? 1 : -1;
  const hand = fx.hand(ev.f.id, side, tA);
  const aim = fx.sim.aimDir(ev.f, tB);
  // "tss": a pinch of sand leaves the palm
  puff(fx.vfx, GRAIN, hand, mine ? 0.35 : 0.6, undefined, shard ? 0.25 : 0.4, aim, setV(tC, aim.x * 7, aim.y * 7, aim.z * 7));
  if (shard) {
    if (!mine) flashAt(fx.vfx, hand, 0.3, GLASS_HOT, 0.07, false);
    sfx(fx.audio, 'ice.cast.light', mine ? null : hand, 0.45, 1.5);
    if (mine) fx.feel.kick(0.5, 0.3);
  } else {
    sfx(fx.audio, 'earth.cast.light', mine ? null : hand, 0.3, 1.75 + ev.step * 0.08);
    sfx(fx.audio, 'foot.sand', mine ? null : hand, 0.35, 1.6);
    if (mine) fx.feel.kick(0.2, side * 0.2);
  }
});

/** A streak of grit: a thin yellow line that is gone almost before it is seen. */
class GritView implements EntityView<Projectile> {
  private readonly trail: RibbonHandle;
  private readonly grains: ParticleEmitter;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    this.trail = fx.vfx.ribbon({ width: 0.085, life: 0.11, color: SAND, coreColor: 0xfff0c2, intensity: 1.5, opaque: 0.9, alpha: 0.95, softness: 0.3 });
    this.grains = fx.vfx.emitter(GRAIN, { speed: [0.2, 1.2], life: [0.15, 0.3], scale: 0.6, spread: Math.PI });
    this.grains.rate = fx.quality === 'low' ? 30 : 60;
    this.update(0, p);
  }

  update(_dt: number, p: Projectile): void {
    this.trail.push(p.pos);
    this.grains.position.set(p.pos.x, p.pos.y, p.pos.z);
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    const fx = this.fx;
    this.trail.push(pos);
    this.trail.end();
    this.grains.stop();
    if (reason === 'cancel' || reason === 'expire') return;
    // it spatters: a dry puff and a few grains kicked back off the surface
    const n = normal ?? UP;
    puff(fx.vfx, GRAIN, pos, 0.6, undefined, 0.35, n);
    puff(fx.vfx, HAZE, pos, fitToEye(pos, 0.4, 0.25), undefined, 0.5);
    sfx(fx.audio, 'earth.impact.light', pos, 0.3, 1.9);
  }
}

skinProjectile('idris.grit', (fx, p) => {
  watch(fx);
  return new GritView(fx, p);
});

/** The fourth of the chain: a splinter of teal glass that rings when it lands. */
class ShardView implements EntityView<Projectile> {
  private readonly shard: MeshEffectHandle;
  private readonly trail: RibbonHandle;
  private readonly glints: ParticleEmitter;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    this.shard = vfx.meshEffect({ geometry: vfx.geo.hexPrism, material: GLASS_FX, position: p.pos, direction: p.vel, shape: SHARD_SHAPE, scale: [0.4, 1, 'outCubic'], life: Infinity, intro: 0.06, spin: 14 });
    this.trail = vfx.ribbon({ width: 0.07, life: 0.16, color: GLASS, coreColor: GLASS_HOT, intensity: 2.2, alpha: 0.8, softness: 0.3 });
    this.glints = vfx.emitter(GLINT, { scale: 0.45, jitter: 0.1 });
    this.glints.rate = 14;
    this.update(0, p);
  }

  update(_dt: number, p: Projectile): void {
    const l = Math.hypot(p.vel.x, p.vel.y, p.vel.z) || 1;
    // (the prism's base is at its origin: carry it so that its middle is on the point)
    this.shard.setPosition(setV(tA, p.pos.x - (p.vel.x / l) * 0.27, p.pos.y - (p.vel.y / l) * 0.27, p.pos.z - (p.vel.z / l) * 0.27));
    this.shard.setDirection(p.vel);
    this.trail.push(p.pos);
    this.glints.position.set(p.pos.x, p.pos.y, p.pos.z);
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    const fx = this.fx, vfx = fx.vfx;
    this.shard.stop(0);
    this.trail.end();
    this.glints.stop();
    if (reason === 'cancel' || reason === 'expire') return;
    const n = normal ?? UP;
    chunks(vfx, pos, fx.quality === 'low' ? 3 : 5, GLASS, 0.06, 5, n, 1, 1.2);
    puff(vfx, GLINT, pos, 0.7, undefined, 1.2);
    ring(vfx, pos, fitToEye(pos, 0.5, 0.3), GLASS, 0.22, 2.2, 0, n, 0.3);
    flashAt(vfx, pos, 0.4, GLASS_HOT, 0.07, true);
    sfx(fx.audio, 'ice.impact.light', pos, 0.6, 1.6);
    sfx(fx.audio, 'hit.tick', pos, 0.4, 1.9, 0.02);
  }
}

skinProjectile('idris.gritShard', (fx, p) => {
  watch(fx);
  return new ShardView(fx, p);
});

// ---------------------------------------------------------------------------
// Heavy: Sandblast
// ---------------------------------------------------------------------------

/** The charge: sand spirals in to his cupped hands, faster and louder the longer he holds. */
class BlastCharge implements ActionView {
  private readonly id: number;
  private readonly mine: boolean;
  private readonly gather: ParticleEmitter;
  private readonly balls: THREE.Group[] = [];
  private readonly mat: THREE.ShaderMaterial;
  private held = false;
  private readonly loop: LoopHandle;
  private t = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, ev: ActionEvent) {
    const vfx = fx.vfx;
    const id = this.id = ev.f.id;
    const mine = this.mine = id === fx.viewId;
    this.gather = vfx.emitter(GATHER, { scale: mine ? 0.5 : 1 });
    this.gather.rate = 0;
    // a small whorl of sand turning between the palms
    const mat = this.mat = vfx.effectMaterial({ color: 0xf0d49a, intensity: 1.15, opaque: 0.9, tile: [2, 1], scroll: [0, 0], softness: 0.3, erode: 0.05, side: 'double' });
    for (const side of [-1, 1] as const) {
      const ball = new THREE.Group();
      for (let i = 0; i < 2; i++) {
        const m = new THREE.Mesh(vfx.geo.swirl, mat);
        m.renderOrder = RENDER_ORDER.firstPerson + 1;
        m.frustumCulled = false;
        if (i === 1) { m.rotation.z = 1; m.scale.setScalar(0.6); }
        ball.add(m);
      }
      this.balls.push(ball);
      // first person: one in each cupped hand, on the side nearer the middle of the view; otherwise one between the hands
      if (fx.fpHold(id, side, ball)) {
        this.held = true;
        for (const m of ball.children) m.position.set(-side * 0.11, 0.06, -0.03);
      } else if (side === 1) {
        fx.scene.add(ball);
      }
    }
    this.loop = sfxLoop(fx.audio, 'earth.charge', mine ? null : fx.chest(id, tA), 0.25, 1.4);
    this.update(0, ev.charge);
  }

  update(dt: number, charge: number): void {
    if (this.done) return;
    const fx = this.fx;
    this.t += dt;
    const grow = Math.min(1, this.t / 0.25);
    const l = fx.hand(this.id, -1, tA), r = fx.hand(this.id, 1, tB);
    const mid = setV(tC, (l.x + r.x) / 2, (l.y + r.y) / 2, (l.z + r.z) / 2);
    this.gather.position.set(mid.x, mid.y, mid.z);
    this.gather.rate = (24 + 60 * charge) * grow;
    const spin = dt * (7 + 16 * charge);
    for (let i = 0; i < 2; i++) {
      const ball = this.balls[i];
      ball.children[0].rotation.z -= spin;
      ball.children[1].rotation.z += spin * 1.4;
      if (this.held) {
        const k = (0.07 + 0.06 * charge) * grow;
        ball.children[0].scale.setScalar(k);
        ball.children[1].scale.setScalar(k * 0.6);
      } else {
        const f = fx.sim.fighters.get(this.id);
        ball.position.set(mid.x, mid.y, mid.z);
        ball.scale.setScalar((0.2 + 0.2 * charge) * grow);
        if (f) ball.rotation.y = f.body.yaw;
      }
    }
    if (!this.mine) this.loop.setPos(mid);
    this.loop.setPitch(1.4 + 0.7 * charge);
    this.loop.setVolume(0.2 + 0.25 * charge);
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    this.gather.stop();
    for (let i = 0; i < 2; i++) {
      this.fx.fpRelease(this.balls[i]);
      this.balls[i].removeFromParent();
    }
    this.mat.dispose();
    this.loop.stop(0.08);
  }
}

skinAction('idris.sandblast', (fx, ev) => {
  watch(fx);
  if (ev.phase === 'windup') return new BlastCharge(fx, ev);
  if (ev.phase === 'cancel') puff(fx.vfx, GRAIN, fx.hand(ev.f.id, 1, tA), 0.5, undefined, 0.5, DOWN);
});

skinCue('idris.sandblast', (fx, cue) => {
  watch(fx);
  const vfx = fx.vfx, mine = cue.owner === fx.viewId;
  const len = Math.max(2, cue.scale), d = cue.dir;
  // (the caster's own cone starts clear of the eye and is thinner, so the target stays in sight)
  const lead = mine ? 0.7 : 0.15;
  const from = setV(tA, cue.pos.x + d.x * lead, cue.pos.y + d.y * lead, cue.pos.z + d.z * lead);
  const life = Math.max(0.2, cue.dur) + 0.12;
  vfx.meshEffect({
    geometry: vfx.geo.cone, material: SAND_FLOW, position: from, direction: d, shape: BLAST_SHAPE, scale: [len * 0.3, len, 'outCubic'],
    alpha: mine ? [0.5, 0.4, 0] : [0.95, 0.8, 0], erode: [0, 0.3, 1], life,
  });
  vfx.meshEffect({
    geometry: vfx.geo.cone, material: SAND_CORE, position: from, direction: d, shape: BLAST_INNER, scale: [len * 0.3, len * 0.95, 'outCubic'],
    alpha: mine ? [0.35, 0.25, 0] : [0.9, 0.7, 0], erode: [0.15, 0.4, 1], life: life * 0.85,
  });
  puff(vfx, BLAST, from, 1, undefined, mine ? 0.7 : 1, d);
  const puffs = fx.quality === 'low' ? 3 : 6;
  for (let i = 1; i <= puffs; i++) {
    const k = (i / (puffs + 0.3)) * len, off = ((i * 7) % 5 - 2) * 0.09 * k;
    setV(tB, from.x + d.x * k - d.z * off, from.y + d.y * k + ((i * 3) % 4 - 1.5) * 0.06 * k, from.z + d.z * k + d.x * off);
    puff(vfx, HAZE, tB, fitToEye(tB, 0.5 + k * 0.28, 0.35), undefined, 1.2, d, setV(tC, d.x * 7, d.y * 7 + 0.5, d.z * 7));
  }
  // where the cone scours the ground
  const gx = from.x + d.x * len * 0.6, gz = from.z + d.z * len * 0.6;
  const gy = fx.ground(gx, gz);
  if (Math.abs(gy - (from.y + d.y * len * 0.6)) < 2.5) stamp(vfx, 'dustMark', setV(tB, gx, gy, gz), len * 0.3, 4, SAND_LIGHT, 0.7);
  sfx(fx.audio, 'earth.cast.heavy', mine ? null : from, 0.7, 1.3);
  sfx(fx.audio, 'air.cast.heavy', mine ? null : from, 0.6, 0.8);
  sfx(fx.audio, 'slide', mine ? null : from, 0.5, 1.3);
  fx.feel.shake(0.25, cue.pos);
  if (mine) { fx.feel.kick(1.5); fx.feel.punchFov(3); }
});

skinHit('idris.sandblast', (fx, res) => {
  // sand cakes on whoever it catches
  const vfx = fx.vfx;
  const victim = fx.sim.fighters.get(res.victim);
  const head = victim ? setV(tA, victim.body.pos.x, victim.body.pos.y + victim.body.height * 0.9, victim.body.pos.z) : res.point;
  puff(vfx, GRAIN, head, 0.6, undefined, 0.6, setV(tB, -res.dir.x, 0.4, -res.dir.z));
  if (res.victim !== fx.viewId) puff(vfx, HAZE, head, 0.6, undefined, 0.9);
  sfx(fx.audio, 'foot.sand', res.victim === fx.viewId ? null : head, 0.6, 0.8);
});

// ---------------------------------------------------------------------------
// Signature: Sinkhole
// ---------------------------------------------------------------------------

skinAction('idris.sinkhole', (fx, ev) => {
  watch(fx);
  const mine = ev.f.id === fx.viewId;
  const hand = fx.hand(ev.f.id, 1, tA);
  if (ev.phase === 'windup') {
    puff(fx.vfx, GATHER, hand, mine ? 0.5 : 1, undefined, 1.5);
    sfx(fx.audio, 'foot.sand', mine ? null : hand, 0.4, 1.2);
  } else if (ev.phase === 'release') {
    // he lets a handful go, and the ground out there lets go with it
    puff(fx.vfx, GRAIN, hand, mine ? 0.4 : 0.7, undefined, 0.6, DOWN);
    sfx(fx.audio, 'earth.cast.light', mine ? null : hand, 0.5, 0.9);
  }
});

/** A slow funnel of sliding sand: bands turning in to a dark middle. */
class SinkholeView implements EntityView<Zone> {
  private readonly floor: MeshEffectHandle;
  private readonly pit: MeshEffectHandle;
  private readonly rim: MeshEffectHandle;
  private readonly slide: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly at: Vec3;

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx;
    const at = this.at = v3(z.pos.x, floorAt(fx, z.pos.x, z.pos.z, z.pos.y) + 0.05, z.pos.z);
    const left = Math.max(0.5, z.until - fx.sim.time);
    this.floor = vfx.meshEffect({ geometry: vfx.geo.disc, material: FUNNEL, position: at, direction: UP, life: Infinity, intro: 0.3 });
    this.pit = vfx.meshEffect({ geometry: vfx.geo.disc, material: FUNNEL_PIT, position: setV(tA, at.x, at.y + 0.02, at.z), direction: UP, life: Infinity, intro: 0.3 });
    this.rim = vfx.meshEffect({ geometry: vfx.geo.ring, material: DUNE_EDGE, position: setV(tA, at.x, at.y + 0.03, at.z), direction: UP, life: Infinity, intro: 0.3 });
    this.slide = vfx.emitter(SLIDE);
    this.slide.rate = fx.quality === 'low' ? 16 : 30;
    this.slide.position.set(at.x, at.y + 0.12, at.z);
    stamp(vfx, 'dustMark', at, z.radius * 1.05, left, SAND_LIGHT, 0.7);
    this.loop = sfxLoop(fx.audio, 'slide', at, 0.3, 0.55);
    this.update(0, z);
  }

  update(_dt: number, z: Zone): void {
    this.floor.setScale(z.radius * 1.08);
    this.pit.setScale(z.radius * 0.5);
    this.rim.setScale(z.radius);
  }

  end(): void {
    this.floor.stop(0.6);
    this.pit.stop(0.6);
    this.rim.stop(0.4);
    this.slide.stop();
    this.loop.stop(0.4);
    puff(this.fx.vfx, HAZE, this.at, 1, undefined, 0.8);
  }
}

skinZone('idris.sinkhole', (fx, z) => {
  watch(fx);
  return new SinkholeView(fx, z);
});

skinCue('idris.sinkhole', (fx, cue) => {
  watch(fx);
  // the ground gives: a soft drop, a breath of dust, and the hiss starts
  const vfx = fx.vfx, R = Math.max(1, cue.scale);
  const at = setV(tA, cue.pos.x, floorAt(fx, cue.pos.x, cue.pos.z, cue.pos.y) + 0.08, cue.pos.z);
  vfx.meshEffect({ geometry: vfx.geo.ring, material: DUNE_EDGE, position: at, direction: UP, scale: [R, R * 0.3, 'inQuad'], alpha: [1, 1, 0], life: 0.5 });
  puff(vfx, HAZE_RING, at, R / 3.2);
  puff(vfx, GRAIN, at, 1, undefined, 0.8);
  sfx(fx.audio, 'land.soft', at, 0.6, 0.7);
  sfx(fx.audio, 'foot.sand', at, 0.7, 0.6);
  fx.feel.shake(0.15, cue.pos);
});

// ---------------------------------------------------------------------------
// Technique 1: Dust Devil
// ---------------------------------------------------------------------------

skinAction('idris.dustDevil', (fx, ev) => {
  watch(fx);
  const mine = ev.f.id === fx.viewId;
  if (ev.phase === 'windup') {
    // both hands come up and the dust at his feet comes up with them
    const feet = fx.feet(ev.f.id, tA);
    puff(fx.vfx, HAZE, feet, mine ? 0.5 : 0.9, undefined, 1, UP, setV(tB, 0, 2.5, 0));
    puff(fx.vfx, GRAIN, feet, 0.7, undefined, 0.7);
    sfx(fx.audio, 'foot.sand', mine ? null : feet, 0.5, 0.9);
  } else if (ev.phase === 'release') {
    sfx(fx.audio, 'air.cast.light', mine ? null : fx.chest(ev.f.id, tA), 0.5, 0.8);
  }
});

const MAX_GHOSTS = 3;

/** A leaning, turning column of dust that hides whoever stands in it. Its owner sees them as teal shapes. */
class DustDevilView implements EntityView<Zone> {
  private readonly outer: MeshEffectHandle;
  private readonly thin: MeshEffectHandle;
  private readonly inner: MeshEffectHandle | null;
  private readonly bands: MeshEffectHandle | null;
  private readonly whirl: ParticleEmitter;
  private readonly skirt: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly ghosts: THREE.Mesh[] = [];
  private readonly ghostMat: THREE.ShaderMaterial | null;
  private readonly at: Vec3;
  private readonly lean: Vec3 = v3(0, 1, 0);
  private readonly tall: Vec3;
  private t = 0;
  private a = 0;
  private rate = 0;

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx, low = fx.quality === 'low';
    const at = this.at = v3(z.pos.x, floorAt(fx, z.pos.x, z.pos.z, z.pos.y), z.pos.z);
    const full = Math.max(1, z.def.radius ?? z.radius);
    const height = z.def.height ?? 3.5;
    this.tall = v3(1, 1, (height * 1.12) / full);
    this.outer = vfx.meshEffect({ geometry: columnGeo(), material: COLUMN, position: at, direction: UP, shape: this.tall, life: Infinity, intro: 0.35, spin: 1.6 });
    this.thin = vfx.meshEffect({ geometry: columnGeo(), material: COLUMN_THIN, position: at, direction: UP, shape: this.tall, life: Infinity, intro: 0.35, spin: 1.6 });
    this.inner = low ? null : vfx.meshEffect({ geometry: columnGeo(), material: COLUMN_INNER, position: at, direction: UP, shape: v3(0.72, 0.72, this.tall.z * 0.94), life: Infinity, intro: 0.35, spin: -2.4 });
    this.bands = low ? null : vfx.meshEffect({ geometry: vfx.geo.vortex, material: SAND_CORE, position: at, direction: UP, shape: v3(1.06, 1.06, this.tall.z * 0.75), life: Infinity, intro: 0.35, spin: 3.2 });
    this.whirl = vfx.emitter(WHIRL);
    this.whirl.rate = low ? 14 : 26;
    this.rate = this.whirl.rate;
    this.skirt = vfx.emitter(HAZE, { jitter: v3(1.2, 0.1, 1.2), scale: 1.1 });
    this.skirt.rate = low ? 5 : 10;
    this.skirt.position.set(at.x, at.y + 0.2, at.z);
    this.loop = sfxLoop(fx.audio, 'air.zone', at, 0.35, 0.7);
    // the owner sees who is inside
    if (z.owner === fx.viewId) {
      const mat = this.ghostMat = vfx.effectMaterial(GHOST);
      mat.depthTest = false;
      for (let i = 0; i < MAX_GHOSTS; i++) {
        const g = new THREE.Mesh(vfx.geo.sphereLow, mat);
        g.renderOrder = RENDER_ORDER.particles + 5;
        g.frustumCulled = false;
        g.visible = false;
        fx.scene.add(g);
        this.ghosts.push(g);
      }
    } else {
      this.ghostMat = null;
    }
    this.update(0, z);
  }

  update(dt: number, z: Zone): void {
    const fx = this.fx, r = z.radius, at = this.at;
    this.t += dt;
    // the column leans, and the lean wanders round
    const la = this.t * 0.9;
    setV(this.lean, Math.sin(la) * 0.16, 1, Math.cos(la) * 0.16);
    // (seen from inside, one thin wall of dust is enough: the full column would only wash the view out)
    const cam = fx.camera.position;
    const within = Math.hypot(cam.x - at.x, cam.z - at.z) < r * 1.05 && cam.y < at.y + this.tall.z * r;
    this.outer.setScale(within ? 0.001 : r);
    this.outer.setDirection(this.lean);
    this.thin.setScale(within ? r : 0.001);
    this.thin.setDirection(this.lean);
    this.inner?.setScale(within ? 0.001 : r);
    this.inner?.setDirection(this.lean);
    this.bands?.setScale(within ? 0.001 : r);
    this.bands?.setDirection(this.lean);
    // dust is fed in from a point that runs round the column and up and down it
    this.a += dt * 5.2;
    const h = (0.15 + 0.7 * (0.5 + 0.5 * Math.sin(this.t * 2.3))) * this.tall.z * r;
    const rr = r * (0.5 + 0.45 * (h / (this.tall.z * r)));
    this.whirl.position.set(at.x + Math.cos(this.a) * rr + this.lean.x * h, at.y + h, at.z + Math.sin(this.a) * rr + this.lean.z * h);
    this.whirl.velocity.set(-Math.sin(this.a) * 5, 0.6, Math.cos(this.a) * 5);
    this.whirl.rate = within ? this.rate * 0.4 : this.rate;
    if (this.ghosts.length) {
      let n = 0;
      for (const f of fx.sim.fighters.values()) {
        if (n >= MAX_GHOSTS) break;
        if (f.id === z.owner || !f.alive) continue;
        const p = f.body.pos;
        if (Math.hypot(p.x - z.pos.x, p.z - z.pos.z) > r || p.y > at.y + this.tall.z * r) continue;
        const g = this.ghosts[n++];
        g.visible = true;
        g.position.set(p.x, p.y + f.body.height * 0.5, p.z);
        g.scale.set(0.34, f.body.height * 0.52, 0.34);
      }
      for (; n < MAX_GHOSTS; n++) this.ghosts[n].visible = false;
    }
  }

  end(reason: RemoveReason): void {
    const fx = this.fx, vfx = fx.vfx, at = this.at;
    const blown = reason === 'reaction';
    this.outer.stop(blown ? 0.2 : 0.7);
    this.thin.stop(blown ? 0.2 : 0.7);
    this.inner?.stop(blown ? 0.2 : 0.7);
    this.bands?.stop(blown ? 0.15 : 0.5);
    this.whirl.stop();
    this.skirt.stop();
    this.loop.stop(blown ? 0.1 : 0.6);
    for (let i = 0; i < this.ghosts.length; i++) this.ghosts[i].removeFromParent();
    this.ghostMat?.dispose();
    if (blown) {
      // a gust takes it apart: the dust is thrown wide and is gone
      for (let i = 0; i < 3; i++) puff(vfx, HAZE, setV(tA, at.x, at.y + 0.6 + i * 1.1, at.z), 1.8, undefined, 1.6, UP, setV(tB, 0, 0.5, 0));
      puff(vfx, HAZE_FRONT, setV(tA, at.x, at.y + 0.2, at.z), 1, undefined, 0.8);
      sfx(fx.audio, 'air.impact.light', at, 0.7, 0.9);
    } else {
      // it runs down: the sand it was holding up falls
      puff(vfx, FALLING, setV(tA, at.x, at.y + 2.4, at.z), 14, undefined, fx.quality === 'low' ? 3 : 6);
      puff(vfx, HAZE_RING, setV(tA, at.x, at.y + 0.1, at.z), 0.9);
      sfx(fx.audio, 'foot.sand', at, 0.6, 0.6);
    }
  }
}

skinZone('idris.dustDevil', (fx, z) => {
  watch(fx);
  return new DustDevilView(fx, z);
});

skinCue('idris.dustDevil', (fx, cue) => {
  watch(fx);
  // it starts as a twist of dust on the ground and climbs
  const vfx = fx.vfx, R = Math.max(1, cue.scale);
  const at = setV(tA, cue.pos.x, floorAt(fx, cue.pos.x, cue.pos.z, cue.pos.y) + 0.08, cue.pos.z);
  vfx.meshEffect({ geometry: vfx.geo.swirl, material: SAND_CORE, position: at, direction: UP, scale: [R * 0.3, R * 1.1, 'outCubic'], alpha: [1, 0.8, 0], spin: 9, life: 0.6 });
  puff(vfx, HAZE_RING, at, R / 3);
  puff(vfx, GRAIN, at, 1.2, undefined, 1, UP);
  stamp(vfx, 'dustMark', at, R, Math.max(2, cue.dur), SAND_LIGHT, 0.6);
  sfx(fx.audio, 'updraft', at, 0.5, 1.1);
  sfx(fx.audio, 'foot.sand', at, 0.6, 0.7);
});

// ---------------------------------------------------------------------------
// Technique 2: Glass Knife
// ---------------------------------------------------------------------------

/** Sand fuses along his hand into a blade of teal glass; it stays in his fist through the lunge. */
class KnifeView implements ActionView {
  private readonly id: number;
  private readonly mine: boolean;
  private readonly group = new THREE.Group();
  private readonly blade: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;
  private readonly held: boolean;
  private readonly gather: ParticleEmitter | null;
  private readonly loop: LoopHandle | null;
  private t = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, ev: ActionEvent, private readonly grown: boolean) {
    const vfx = fx.vfx;
    const id = this.id = ev.f.id;
    const mine = this.mine = id === fx.viewId;
    const mat = this.mat = vfx.effectMaterial({ color: 0x7fe3d6, intensity: 1.45, opaque: 0.92, tile: [1, 2], scroll: [0, 0], softness: 0.08, erode: -0.2 });
    const blade = this.blade = new THREE.Mesh(vfx.geo.hexPrism, mat);
    blade.renderOrder = RENDER_ORDER.firstPerson + 1;
    blade.frustumCulled = false;
    this.group.add(blade);
    this.held = fx.fpHold(id, 1, this.group);
    if (this.held) {
      // (camera space: out of the top of the fist, pointing away and a little in toward the middle)
      blade.position.set(-0.01, 0.035, -0.04);
      blade.rotation.set(0.32, Math.PI + 0.2, 0);
    } else {
      fx.scene.add(this.group);
    }
    this.gather = grown ? null : vfx.emitter(GATHER, { scale: mine ? 0.45 : 0.9 });
    // the whine, climbing
    this.loop = grown ? null : sfxLoop(fx.audio, 'ice.charge', mine ? null : fx.hand(id, 1, tA), 0.3, 0.9);
    this.update(0);
  }

  update(dt: number): void {
    if (this.done) return;
    const fx = this.fx;
    this.t += dt;
    const k = this.grown ? 1 : clamp01(this.t / 0.45);
    const hand = fx.hand(this.id, 1, tA);
    if (this.held) {
      this.blade.scale.set(0.02, 0.011, 0.02 + 0.3 * k);
    } else {
      const f = fx.sim.fighters.get(this.id);
      this.group.position.set(hand.x, hand.y, hand.z);
      if (f) {
        const aim = fx.sim.aimDir(f, tB);
        this.group.quaternion.setFromUnitVectors(Z_AXIS, _v.set(aim.x, aim.y, aim.z).normalize());
      }
      this.blade.scale.set(0.05, 0.026, 0.05 + 0.75 * k);
    }
    this.mat.uniforms.uColorP.value.y = 1.2 + 0.7 * k;
    if (this.gather) {
      this.gather.position.set(hand.x, hand.y, hand.z);
      this.gather.rate = 30 + 40 * k;
    }
    if (this.loop) {
      if (!this.mine) this.loop.setPos(hand);
      this.loop.setPitch(0.9 + 1.1 * k);
      this.loop.setVolume(0.2 + 0.25 * k);
    }
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    if (this.held) this.fx.fpRelease(this.group); else this.group.removeFromParent();
    this.mat.dispose();
    this.gather?.stop();
    this.loop?.stop(0.05);
  }
}

skinAction('idris.glassKnife', (fx, ev) => {
  watch(fx);
  if (ev.phase === 'windup') return new KnifeView(fx, ev, false);
  const mine = ev.f.id === fx.viewId;
  const hand = fx.hand(ev.f.id, 1, tA);
  if (ev.phase === 'release') {
    // the blade is whole: it flashes once as he goes
    if (!mine) flashAt(fx.vfx, hand, 0.45, GLASS_HOT, 0.08, true);
    puff(fx.vfx, GLINT, hand, mine ? 0.3 : 0.6, undefined, 0.8);
    sfx(fx.audio, 'ice.cast.light', mine ? null : hand, 0.6, 1.4);
    return new KnifeView(fx, ev, true);
  }
  if (ev.phase === 'cancel') {
    // unfinished glass falls back to sand
    puff(fx.vfx, GRAIN, hand, 0.5, undefined, 0.6, DOWN);
  }
});

skinCue('idris.glassKnife', (fx, cue) => {
  watch(fx);
  // the lunge: a low streak of kicked sand and a line of teal where the point went
  const vfx = fx.vfx, mine = cue.owner === fx.viewId;
  const d = cue.dir, len = Math.max(1, cue.scale);
  const at = setV(tA, cue.pos.x, cue.pos.y + 0.1, cue.pos.z);
  puff(vfx, HAZE, at, mine ? 0.5 : 0.9, undefined, 1, setV(tB, -d.x, 0.3, -d.z), setV(tC, -d.x * 3, 0.5, -d.z * 3));
  puff(vfx, GRAIN, at, 0.8, undefined, 0.8, tB);
  if (!mine) {
    const r = vfx.ribbon({ width: 0.09, life: 0.3, color: GLASS, coreColor: GLASS_HOT, intensity: 2, alpha: 0.7, softness: 0.3 });
    for (let i = 0; i <= 5; i++) {
      const k = (i / 5) * len;
      r.push(setV(tC, cue.pos.x + d.x * k, cue.pos.y + 1.15 + d.y * k, cue.pos.z + d.z * k));
    }
    r.end();
  }
  sfx(fx.audio, 'dash', mine ? null : at, 0.45, 1.5);
  if (mine) fx.feel.punchFov(3);
});

skinCue('idris.glassKnifeStab', (fx, cue) => {
  watch(fx);
  const vfx = fx.vfx, mine = cue.owner === fx.viewId, hurt = cue.target === fx.viewId;
  const at = cue.pos, back = setV(tB, -cue.dir.x, 0.3, -cue.dir.z);
  if (cue.scale > 0.5) {
    // the strong stab: the blade snaps off in them with a bright crack
    chunks(vfx, at, fx.quality === 'low' ? 5 : 9, GLASS, 0.08, 6, back, 1.2, 1.3);
    puff(vfx, GLINT, at, fitToEye(at, 1, 0.3), undefined, 2);
    ring(vfx, at, fitToEye(at, 0.9, 0.3), GLASS_HOT, 0.2, 2.6, 0, cue.dir, 0.3);
    flashAt(vfx, at, fitToEye(at, 0.9, 0.3), GLASS_HOT, 0.09, true);
    sfx(fx.audio, 'ice.construct.break', hurt || mine ? null : at, 0.7, 1.5);
    sfx(fx.audio, 'ice.impact.heavy', hurt || mine ? null : at, 0.7, 1.2);
    fx.feel.shake(0.3, at);
    if (mine) fx.feel.hitStop(0.09);
  } else {
    chunks(vfx, at, 3, GLASS, 0.05, 4, back, 1, 1.2);
    puff(vfx, GLINT, at, fitToEye(at, 0.6, 0.3), undefined, 1);
    sfx(fx.audio, 'ice.impact.light', hurt || mine ? null : at, 0.6, 1.3);
    if (mine) fx.feel.hitStop(0.04);
  }
});

// ---------------------------------------------------------------------------
// Mobility: Burrow
// ---------------------------------------------------------------------------

skinAction('idris.burrow', (fx, ev) => {
  watch(fx);
  if (ev.phase !== 'windup') return;
  // palms to the ground: it softens under them
  const feet = fx.feet(ev.f.id, tA);
  puff(fx.vfx, GRAIN, feet, 0.8, undefined, 0.6);
  sfx(fx.audio, 'foot.sand', ev.f.id === fx.viewId ? null : feet, 0.6, 0.8);
});

skinCue('idris.burrowDive', (fx, cue) => {
  watch(fx);
  // he goes under: the sand closes over him in a ring that runs inward
  const vfx = fx.vfx, big = cue.scale > 0.5, mine = cue.owner === fx.viewId;
  const at = setV(tA, cue.pos.x, floorAt(fx, cue.pos.x, cue.pos.z, cue.pos.y) + 0.08, cue.pos.z);
  const R = big ? 2.2 : 1.3;
  vfx.meshEffect({ geometry: vfx.geo.ring, material: DUNE_EDGE, position: at, direction: UP, scale: [R, 0.2, 'inQuad'], alpha: [1, 1, 0], life: 0.32 });
  vfx.meshEffect({ geometry: vfx.geo.swirl, material: SAND_CORE, position: at, direction: UP, scale: [R, R * 0.2, 'inQuad'], alpha: [0.9, 0.9, 0], spin: -14, life: 0.4 });
  puff(vfx, GRAIN, at, big ? 1.4 : 1, undefined, mine ? 0.6 : 1.2, UP);
  puff(vfx, HAZE, at, fitToEye(at, big ? 1.4 : 1, 0.4), undefined, mine ? 0.6 : 1.2);
  stamp(vfx, 'dustMark', at, R * 0.8, 4, SAND_LIGHT, 0.75);
  sfx(fx.audio, 'slide', mine ? null : at, 0.6, 0.75);
  sfx(fx.audio, 'foot.sand', mine ? null : at, 0.8, 0.6);
  if (mine) fx.feel.kick(-1.2);
});

skinCue('idris.burrowTrail', (fx, cue) => {
  watch(fx);
  // a low ridge runs along the ground over him and settles behind
  const vfx = fx.vfx;
  const at = setV(tA, cue.pos.x, floorAt(fx, cue.pos.x, cue.pos.z, cue.pos.y) + 0.02, cue.pos.z);
  const fast = clamp01(cue.scale / 12);
  vfx.meshEffect({
    geometry: vfx.geo.dome, material: MOUND, position: at, direction: UP, shape: MOUND_SHAPE, scale: [0.25, 0.55 + 0.15 * fast, 0.5, 0.2], alpha: [1, 1, 1, 0],
    life: Math.max(0.3, cue.dur), roll: cue.pos.x * 3 + cue.pos.z,
  });
  puff(vfx, GRAIN, at, 0.6, undefined, 0.25 + 0.3 * fast, setV(tB, -cue.dir.x, 1, -cue.dir.z));
  if (fx.quality !== 'low') puff(vfx, HAZE, setV(tC, at.x, at.y + 0.12, at.z), 0.5, undefined, 0.4);
  sfx(fx.audio, 'foot.sand', cue.owner === fx.viewId ? null : at, 0.3, 0.7 + 0.5 * fast);
});

skinCue('idris.burrowErupt', (fx, cue) => {
  watch(fx);
  // up he comes in a fountain of sand
  const mine = cue.owner === fx.viewId;
  const at = setV(tA, cue.pos.x, floorAt(fx, cue.pos.x, cue.pos.z, cue.pos.y) + 0.08, cue.pos.z);
  fountain(fx, at, Math.max(1, cue.scale), 3, mine ? 0.7 : 1.3);
  sfx(fx.audio, 'earth.explode', mine ? null : at, 0.6, 1.3);
  sfx(fx.audio, 'geyser', mine ? null : at, 0.35, 1.4);
  fx.feel.shake(0.4, cue.pos);
  if (mine) fx.feel.kick(1.4);
});

skinCue('idris.burrowSkip', (fx, cue) => {
  watch(fx);
  // he comes apart into a puff of sand and re-forms further on
  const vfx = fx.vfx, d = cue.dir, len = Math.max(1, cue.scale), mine = cue.owner === fx.viewId;
  const from = setV(tA, cue.pos.x, cue.pos.y + 0.9, cue.pos.z);
  puff(vfx, HAZE, from, fitToEye(from, 1.1, 0.4), undefined, mine ? 0.6 : 1.4);
  puff(vfx, GRAIN, from, 1, undefined, 1, d, setV(tB, d.x * 8, d.y * 8, d.z * 8));
  const r = vfx.ribbon({ width: 0.7, life: 0.34, color: SAND, coreColor: SAND_LIGHT, intensity: 1, opaque: 0.85, alpha: mine ? 0.25 : 0.6, softness: 0.5 });
  for (let i = 0; i <= 6; i++) {
    const k = (i / 6) * len;
    r.push(setV(tC, from.x + d.x * k, from.y + d.y * k, from.z + d.z * k));
  }
  r.end();
  const to = setV(tC, from.x + d.x * len, from.y + d.y * len, from.z + d.z * len);
  puff(vfx, HAZE, to, fitToEye(to, 0.9, 0.4), undefined, mine ? 0.5 : 1);
  if (d.y > 0.2) {
    // thrown out of water or lava: a fan of wet sand comes up with him
    puff(vfx, { ...P.splash, color: 0xa8743f, colorMid: UMBER, colorEnd: 0x4f2a1c, intensity: 1, opaque: 1, lit: 1 }, cue.pos, 1.2, undefined, 1.2, d);
    sfx(fx.audio, 'splash.small', mine ? null : cue.pos, 0.6, 0.9);
  }
  sfx(fx.audio, 'foot.sand', mine ? null : from, 0.7, 1.2);
  sfx(fx.audio, 'air.cast.light', mine ? null : from, 0.35, 1.3);
});

// ---------------------------------------------------------------------------
// Ultimate: Great Erg
// ---------------------------------------------------------------------------

/** The wind-up: the ground round him loosens and lifts. */
class ErgRise implements ActionView {
  private readonly lift: ParticleEmitter;
  private readonly haze: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly id: number;
  private readonly mine: boolean;
  private t = 0;
  private pulse = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, ev: ActionEvent) {
    const id = this.id = ev.f.id;
    this.mine = id === fx.viewId;
    this.lift = fx.vfx.emitter(GRAIN, { jitter: v3(2.2, 0.05, 2.2), speed: [1, 3.5], spread: 0.25 });
    this.lift.rate = 0;
    this.haze = fx.vfx.emitter(SLIDE, { scale: 1.3 });
    this.haze.rate = fx.quality === 'low' ? 20 : 40;
    this.loop = sfxLoop(fx.audio, 'earth.charge', this.mine ? null : fx.feet(id, tA), 0.35, 0.9);
    this.update(0);
  }

  update(dt: number): void {
    if (this.done) return;
    const fx = this.fx;
    this.t += dt;
    const k = Math.min(1, this.t / 0.6);
    const feet = fx.feet(this.id, tA);
    this.lift.position.set(feet.x, feet.y + 0.05, feet.z);
    this.lift.rate = 30 + 90 * k;
    this.haze.position.set(feet.x, feet.y + 0.12, feet.z);
    if (!this.mine) this.loop.setPos(feet);
    this.loop.setPitch(0.9 + 0.7 * k);
    this.loop.setVolume(0.3 + 0.3 * k);
    if ((this.pulse -= dt) <= 0) {
      this.pulse = 0.12;
      fx.feel.shake(0.04 + 0.08 * k, feet);
    }
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    this.lift.stop();
    this.haze.stop();
    this.loop.stop(0.12);
  }
}

skinAction('idris.greatErg', (fx, ev) => {
  watch(fx);
  if (ev.phase === 'windup') return new ErgRise(fx, ev);
  if (ev.phase === 'release') {
    const mine = ev.f.id === fx.viewId;
    const feet = fx.feet(ev.f.id, tA);
    sfx(fx.audio, 'earth.ult', mine ? null : feet, 0.9, 1.15);
    sfx(fx.audio, 'ult.cast', mine ? null : feet, 0.9);
    if (mine) fx.feel.punchFov(3);
  }
});

/** The Erg: the arena floor gone to rippled, crawling dunes. */
class ErgView implements EntityView<Zone> {
  private readonly dunes: MeshEffectHandle;
  private readonly edge: MeshEffectHandle;
  private readonly crawl: ParticleEmitter;
  private readonly grains: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly at: Vec3;

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx, low = fx.quality === 'low';
    const at = this.at = v3(z.pos.x, floorAt(fx, z.pos.x, z.pos.z, z.pos.y) + 0.06, z.pos.z);
    const full = Math.max(1, z.def.radius ?? z.radius);
    this.dunes = vfx.meshEffect({ geometry: vfx.geo.disc, material: DUNES, position: at, direction: UP, life: Infinity, intro: 0.3 });
    this.edge = vfx.meshEffect({ geometry: vfx.geo.ring, material: DUNE_EDGE, position: setV(tA, at.x, at.y + 0.03, at.z), direction: UP, life: Infinity, intro: 0.2 });
    this.crawl = vfx.emitter(CRAWL, { jitter: v3(full * 0.62, 0.1, full * 0.62) });
    this.crawl.rate = low ? 9 : 20;
    this.crawl.position.set(at.x, at.y + 0.25, at.z);
    this.crawl.velocity.set(0.8, 0, 0.5);
    this.grains = vfx.emitter(GRAIN, { jitter: v3(full * 0.62, 0.05, full * 0.62), speed: [0.6, 2], spread: 0.6, life: [0.3, 0.6] });
    this.grains.rate = low ? 14 : 30;
    this.grains.position.set(at.x, at.y + 0.05, at.z);
    this.loop = sfxLoop(fx.audio, 'earth.zone', at, 0.4, 1.2);
    this.update(0, z);
  }

  update(_dt: number, z: Zone): void {
    this.dunes.setScale(z.radius);
    this.edge.setScale(z.radius * 1.02);
  }

  end(): void {
    this.dunes.stop(0.9);
    this.edge.stop(0.6);
    this.crawl.stop();
    this.grains.stop();
    this.loop.stop(0.6);
  }
}

skinZone('idris.greatErg', (fx, z) => {
  watch(fx);
  return new ErgView(fx, z);
});

skinCue('idris.greatErg', (fx, cue) => {
  watch(fx);
  // the ring races out and the floor behind it is sand
  const vfx = fx.vfx, R = Math.max(2, cue.scale);
  const at = setV(tA, cue.pos.x, floorAt(fx, cue.pos.x, cue.pos.z, cue.pos.y) + 0.12, cue.pos.z);
  ring(vfx, at, R, SAND_LIGHT, 0.5, 1.3, 0.7);
  puff(vfx, HAZE_FRONT, at, R / 5, undefined, fx.quality === 'low' ? 0.8 : 1.5);
  puff(vfx, HAZE_RING, at, 1.6, undefined, 1.2);
  puff(vfx, FOUNTAIN, at, 1.3, undefined, 1.2, UP);
  sfx(fx.audio, 'earth.explode', at, 0.6, 0.8);
  sfx(fx.audio, 'slide', at, 0.7, 0.6);
  fx.feel.shake(0.55, cue.pos);
});

skinCue('idris.greatErgErupt', (fx, cue) => {
  watch(fx);
  // he comes up out of his own dunes in a geyser of sand
  const vfx = fx.vfx, mine = cue.owner === fx.viewId;
  const R = Math.max(1.5, cue.scale);
  const at = setV(tA, cue.pos.x, floorAt(fx, cue.pos.x, cue.pos.z, cue.pos.y) + 0.1, cue.pos.z);
  fountain(fx, at, R, 5, mine ? 0.9 : 1.8);
  puff(vfx, HAZE_FRONT, at, R / 4, undefined, 1);
  chunks(vfx, at, fx.quality === 'low' ? 5 : 10, SAND_DARK, 0.12, 9, UP, 0.8);
  flashAt(vfx, setV(tB, at.x, at.y + 0.6, at.z), 1.4, SAND_LIGHT, 0.08, false);
  sfx(fx.audio, 'geyser', mine ? null : at, 0.6, 1.1);
  sfx(fx.audio, 'earth.explode', mine ? null : at, 0.9, 1);
  sfx(fx.audio, 'earth.impact.heavy', mine ? null : at, 0.6, 1.2, 0.05);
  fx.feel.shake(0.7, cue.pos);
  if (mine) fx.feel.kick(2);
});

// ---------------------------------------------------------------------------
// Passive: Soft Step (a blow from behind)
// ---------------------------------------------------------------------------

skinCue('idris.softStep', (fx, cue) => {
  watch(fx);
  // a teal glint and a dry "tk"
  const vfx = fx.vfx, at = cue.pos;
  const s = fitToEye(at, 0.55, 0.3);
  flashAt(vfx, at, s, GLASS_HOT, 0.08, false);
  puff(vfx, GLINT, at, s, undefined, 1);
  ring(vfx, at, s * 0.9, TEAL, 0.18, 2.4, 0, cue.dir, 0.25);
  sfx(fx.audio, 'hit.tick', cue.owner === fx.viewId || cue.target === fx.viewId ? null : at, 0.7, 1.7);
});
