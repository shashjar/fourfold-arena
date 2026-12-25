// Ansel Aldane, "the Quiet": the absence of everyone else's effects.
//
// Almost nothing here glows. Ansel's look is dust, ash and pale grey: matt rings that wash over a spot and are
// gone, smoke where something was pinched out, grit falling off a wall that is giving way. The one warm note is
// wine red (the censer's ember and its line of smoke, the outline of the counter stance, the thread that runs back
// to whoever was countered).
//
// The denials are the loudest thing in the kit, and they all share one figure, `quiet()`: whatever was there
// collapses inward into a pale knot, a grey ripple spreads from the spot, ash falls out of it. It plays when
// - a projectile gutters out in the Null Field (found by the field's own view: the kit sends no cue for it),
// - a construct in the field falls (`ansel.crumble` with scale 0),
// - Counter-Current swallows a hit (`ansel.counter`, with the red thread),
// - a full Snuff lands (`ansel.snuff` with scale 1).
//
// A skin cannot pull the saturation of the picture down or duck the sound, so "colour drains" is drawn as grey
// laid over things (washes on the ground, pale shells, ash in the air) and "sound drops" as low, dry, short sounds.

import * as THREE from 'three';
import type { LoopHandle } from '../../../audio';
import { v3, type Vec3 } from '../../../core/math';
import { HitFlag, type Entity, type Fighter, type Projectile, type RemoveReason, type SimEvents, type Zone } from '../../../sim/types';
import { RENDER_ORDER } from '../../shared';
import {
  ensureMask, ringGeometry,
  type EffectParams, type LightHandle, type MeshEffectHandle, type ParticleDef, type ParticleEmitter, type ParticleOverrides, type RibbonHandle, type Vfx,
} from '../../vfx';
import { applyEffectParams } from '../../vfx/effectMaterial';
import { skinAction, skinCue, skinHit, skinOwnsGuard, skinProjectile, skinStart, skinZone, type ActionView, type EntityView, type FxCtx } from '../api';
import { UP, chunks, fitToEye, puff, rand01, setV, sfx, sfxLoop, stamp, unit } from '../util';

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

/** Bone grey: the ripple, the rings, the shells. */
const PALE = 0xd9d7d0;
const GREY = 0x9c9ea2;
const ASH = 0x6b6f76;
const DARK = 0x494c52;
/** The one warm note. */
const WINE = 0x9b2d5e;
const WINE_HOT = 0xe0558c;
const BRASS = 0xa8905a;

/** A hairline ring (outer radius 1): the outline of the counter stance. */
const HAIR_RING = ensureMask(ringGeometry(0.95, 56));

const FORWARD: Readonly<Vec3> = Object.freeze({ x: 0, y: 0, z: -1 });
const tA = v3(), tB = v3(), tC = v3(), tD = v3(), tE = v3();
const _dir = new THREE.Vector3();
const _z = new THREE.Vector3(0, 0, 1);

// ---------------------------------------------------------------------------
// Materials (plain parameter sets: the mesh pool compiles one material per identity)
// ---------------------------------------------------------------------------

/** A matt pale ring: no light of its own. */
const RING_P: EffectParams = { color: PALE, intensity: 1, alpha: 0.9, opaque: 1, lit: 0.55, tile: [10, 1], scroll: [0, 0], softness: 0.35, erode: -0.25, side: 'double' };
const RING_DARK_P: EffectParams = { ...RING_P, color: GREY, alpha: 0.75 };
/** The knot something collapses into. */
const KNOT_P: EffectParams = { color: 0xc4c3be, intensity: 0.95, alpha: 0.9, opaque: 1, lit: 0.4, fresnel: 0.6, tile: [2, 2], scroll: [0, 0.4], softness: 0.5, erode: 0 };
/** The ball of nothing in a drawing palm: flat grey, darker at its heart. */
const VOID_P: EffectParams = { color: 0x8c8e93, intensity: 0.95, alpha: 0.8, opaque: 1, lit: 0.3, fresnel: 0.7, tile: [2, 2], scroll: [0, 0.5], softness: 0.5, erode: 0.05 };
const WINE_LINE_P: EffectParams = { color: WINE, intensity: 1.7, alpha: 0.95, opaque: 0.7, tile: [8, 1], scroll: [0, 0], softness: 0.3, erode: -0.3, side: 'double', heat: 1.2, heatBias: 0.35 };
const BRASS_P: EffectParams = { color: BRASS, intensity: 1, lit: 1, gloss: 0.45, solid: true, tile: [2, 2], scroll: [0, 0], erode: -1, softness: 0.02, heat: 0, heatBias: 0.55 };
/** Links: a thin tube with gaps cut out of it. */
const CHAIN_P: EffectParams = { color: 0x8a826c, intensity: 1, lit: 1, solid: true, tile: [1, 26], scroll: [0, 0], erode: 0.12, softness: 0.02, heat: 0, heatBias: 0.5 };
const EMBER_P: EffectParams = { color: WINE_HOT, intensity: 1.7, alpha: 0.7, fresnel: 1.4, tile: [1, 1], scroll: [0, 0], softness: 0.5, erode: -0.3, side: 'back' };
/** The shell of a field: only its glancing edges show, so standing inside it costs almost nothing of the view. */
const DOME_P: EffectParams = { color: PALE, intensity: 1, alpha: 0.2, opaque: 1, lit: 0.4, rim: 2.4, tile: [6, 3], scroll: [0.01, 0.015], softness: 0.6, erode: 0.05, side: 'double' };
const BAND_P: EffectParams = { color: PALE, intensity: 1, alpha: 0.55, opaque: 1, lit: 0.5, tile: [30, 1], scroll: [0.02, 0], softness: 0.35, erode: -0.3, side: 'double', heat: 0, heatBias: 0.7 };

// ---------------------------------------------------------------------------
// Particles (compiled once per identity)
// ---------------------------------------------------------------------------

const HALF_PI = Math.PI / 2;
const SMOKE: ParticleDef = {
  shape: 'smoke', count: 9, spread: Math.PI, speed: [0.4, 1.8], life: [0.6, 1.2], jitter: 0.08,
  size: [0.25, 0.5], sizeEnd: 2.3, sizeCurve: 0.5, drag: 3, gravity: -0.1, spin: [0.2, 0.9],
  color: 0xb2b2b0, colorEnd: 0x77797d, alpha: 0.62, opaque: 1, lit: 0.85, fadeIn: 0.05, fadeOut: 0.6, variance: 0.25,
};
/** Flecks that fall out of whatever was snuffed. */
const FLECKS: ParticleDef = {
  shape: 'shard', count: 10, spread: Math.PI, speed: [0.4, 2], life: [0.7, 1.4], jitter: 0.1, size: [0.03, 0.07],
  drag: 2, gravity: 0.55, turbulence: 0.4, turbulenceFreq: 1, spin: [2, 6],
  color: 0xc9c7c1, colorEnd: ASH, opaque: 1, lit: 1, fadeIn: 0.03, fadeOut: 0.3, variance: 0.3,
};
/** Motes drawn inward to a point: colour draining toward the palm. */
const DRAIN: ParticleDef = {
  shape: 'soft', count: 10, rate: 30, spread: Math.PI, offset: [0.55, 1], speed: [-2.9, -1.7], life: [0.28, 0.4],
  size: [0.035, 0.07], sizeEnd: 0.35, color: 0xecebe6, colorEnd: GREY, alpha: 0.85, opaque: 1, lit: 0.7, fadeIn: 0.3, fadeOut: 0.12, variance: 0.3,
};
/** The same seen from behind the eyes: thin pale flecks crossing the edge of the view toward the drawn-back hand. */
const DRAIN_FP: ParticleDef = {
  shape: 'spark', count: 6, rate: 30, spread: Math.PI, offset: [0.55, 1.1], speed: [-3.4, -2.2], life: [0.24, 0.34],
  size: [0.01, 0.02], stretch: 0.05, color: 0xf2f1ec, colorEnd: 0xa9abae, alpha: 0.75, opaque: 1, lit: 0.6, fadeIn: 0.3, fadeOut: 0.12,
};
/** Ash hanging in a field: spawned across the whole disc (the view sets `offset` to its radius), sinking slowly. */
const FIELD_ASH: ParticleDef = {
  shape: 'shard', count: 8, rate: 14, dir: UP, spread: HALF_PI + 0.02, spreadInner: HALF_PI - 0.12, offset: [0.5, 1], speed: [0, 0.15],
  life: [2, 3.2], size: [0.035, 0.07], drag: 1, gravity: 0.03, turbulence: 0.25, turbulenceFreq: 0.5, spin: [1, 3],
  color: 0xcfcdc7, colorEnd: 0x8b8d91, opaque: 1, lit: 1, fadeIn: 0.25, fadeOut: 0.4, variance: 0.3,
};
/** The grey smear a walker leaves: a column of soft after-images. */
const SMEAR: ParticleDef = {
  shape: 'smoke', count: 6, rate: 40, dir: UP, spread: 0.12, offset: [0.15, 1.65], speed: [0, 0.15], life: [0.3, 0.55],
  size: [0.3, 0.5], sizeEnd: 1.5, drag: 2, spin: [0.1, 0.4], color: 0xb4b6b9, colorEnd: 0x808286, alpha: 0.42, opaque: 1, lit: 1,
  fadeIn: 0.04, fadeOut: 0.7,
};
const FOOT_SMEAR: ParticleDef = { ...SMEAR, offset: [0, 0.25], rate: 18, alpha: 0.28, size: [0.25, 0.4] };
/** Smoke that clings to a Hushed fighter's mouth and hands. */
const CLING: ParticleDef = {
  shape: 'smoke', count: 6, rate: 14, dir: UP, spread: 0.2, offset: [1.1, 1.6], speed: [0, 0.2], life: [0.5, 0.9],
  size: [0.16, 0.3], sizeEnd: 1.7, drag: 2, gravity: -0.05, spin: [0.2, 0.6], color: 0xcfcdc8, colorEnd: 0x7c7e83, alpha: 0.5, opaque: 1, lit: 1,
  fadeIn: 0.1, fadeOut: 0.6,
};
const WINE_SMOKE: ParticleDef = {
  shape: 'smoke', count: 5, rate: 26, spread: Math.PI, speed: [0.05, 0.4], life: [0.4, 0.8], size: [0.08, 0.16], sizeEnd: 2.4,
  drag: 2, gravity: -0.2, spin: [0.2, 0.8], color: 0xb04a78, colorEnd: 0x6c5560, alpha: 0.5, opaque: 1, lit: 0.9, fadeIn: 0.04, fadeOut: 0.6,
};
/** Dust rolling out along the ground, with the colour gone out of it. */
const DUST_RING: ParticleDef = {
  shape: 'smoke', count: 20, dir: UP, spread: HALF_PI + 0.08, spreadInner: HALF_PI - 0.02, offset: [0.25, 0.5],
  speed: [3.2, 5.2], life: [0.8, 1.35], size: [0.5, 0.9], sizeEnd: 2.1, sizeCurve: 0.5, drag: 3.4, gravity: -0.04,
  wind: 0.3, spin: [0.2, 0.8], color: 0xbdbcb8, colorEnd: 0x8b8c8f, alpha: 0.5, opaque: 1, lit: 1, fadeIn: 0.05, fadeOut: 0.6,
};
const GRIT_OV: ParticleOverrides = { tint: 0xb9b7b0, countScale: 0.7 };

// ---------------------------------------------------------------------------
// Small figures
// ---------------------------------------------------------------------------

/** A matt ring that opens from `from` to `to` metres (or closes, when `from` is the larger). */
function paleRing(vfx: Vfx, pos: Vec3, normal: Vec3, from: number, to: number, life: number, dark = false, delay = 0): void {
  vfx.meshEffect({
    geometry: vfx.geo.ringThin, material: dark ? RING_DARK_P : RING_P, position: pos, direction: normal,
    scale: [from, to, 'outCubic'], alpha: [0, 1, 0.9, 0], life, delay,
  });
}

/**
 * The denial: something that was here is not. It folds into a pale knot, a grey ripple spreads where it was, ash
 * falls out of it, and the sound is a wet match. `size` is the radius of the ripple in metres.
 */
function quiet(fx: FxCtx, pos: Vec3, size: number, normal: Vec3, loud = 1): void {
  const vfx = fx.vfx, low = fx.quality === 'low';
  const k = fitToEye(pos, size, 0.35, 0.2);
  // the knot: what was there, pinched out
  vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: KNOT_P, position: pos, scale: [k * 0.5, k * 0.34, 0], life: 0.26 });
  paleRing(vfx, pos, normal, k * 0.95, k * 0.2, 0.2);
  // the ripple
  paleRing(vfx, pos, normal, k * 0.25, k, 0.5, false, 0.1);
  if (!low) paleRing(vfx, pos, normal, k * 0.15, k * 0.62, 0.5, true, 0.22);
  puff(vfx, SMOKE, pos, k * 0.9, undefined, low ? 0.6 : 1);
  puff(vfx, FLECKS, pos, 1, undefined, low ? 0.6 : 1.2);
  // a wet match: hiss, a falling breath, a dull knock under it
  sfx(fx.audio, 'steam.cast.light', pos, 0.55 * loud, 0.62);
  sfx(fx.audio, 'turn.whiff', pos, 0.5 * loud, 0.6);
  sfx(fx.audio, 'land.soft', pos, 0.6 * loud, 0.62, 0.03);
}

/** A straight thread laid at once from `a` to `b` (it fades where it lies). */
function thread(fx: FxCtx, a: Vec3, b: Vec3, color: number, core: number, width: number, life: number, intensity: number, opaque: number): void {
  const r = fx.vfx.ribbon({ width, life, color, coreColor: core, intensity, opaque, alpha: 0.95, softness: 0.25, minStep: 0.01, taper: 'both' });
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    r.push(setV(tE, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - Math.sin(t * Math.PI) * 0.1, a.z + (b.z - a.z) * t));
  }
  r.end();
}

const noView: EntityView<Zone> = { update(): void { /* nothing to draw */ }, end(): void { /* nothing to end */ } };

/** A band of the given radii lying on the ground round the origin, following the terrain. */
function groundBand(fx: FxCtx, cx: number, cy: number, cz: number, inner: number, outer: number, lift: number, n: number): THREE.BufferGeometry {
  const pos = new Float32Array((n + 1) * 2 * 3), nrm = new Float32Array((n + 1) * 2 * 3), uv = new Float32Array((n + 1) * 2 * 2);
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    for (let k = 0; k < 2; k++) {
      const r = k === 0 ? inner : outer;
      const x = c * r, z = s * r;
      const o = (i * 2 + k) * 3;
      pos[o] = x;
      // never below the height the field was laid at (so it lies flat across water and small dips)
      pos[o + 1] = Math.max(0, fx.ground(cx + x, cz + z) - cy) + lift;
      pos[o + 2] = z;
      nrm[o + 1] = 1;
      uv[(i * 2 + k) * 2] = i / n;
      uv[(i * 2 + k) * 2 + 1] = k;
    }
    if (i < n) { const b = i * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  return ensureMask(g);
}

// ---------------------------------------------------------------------------
// First person: what sits behind a palm
// ---------------------------------------------------------------------------

interface FpMats { halo: THREE.ShaderMaterial; wine: THREE.ShaderMaterial; brass: THREE.ShaderMaterial; ember: THREE.ShaderMaterial }
const fpCache = new WeakMap<Vfx, FpMats>();
function fpMats(vfx: Vfx): FpMats {
  let m = fpCache.get(vfx);
  if (!m) {
    const fp = (p: EffectParams): THREE.ShaderMaterial => {
      const mat = vfx.effectMaterial(p);
      mat.depthWrite = false;
      return mat;
    };
    m = {
      // a matt pale disc behind the hand: it only shows round the outline of the palm
      halo: fp({ color: PALE, intensity: 1, alpha: 0.7, opaque: 1, fresnel: 1.2, tile: [1, 1], scroll: [0, 0], softness: 0.5, erode: -0.3, side: 'back' }),
      wine: fp({ ...WINE_LINE_P, intensity: 1.8 }),
      brass: fp({ ...BRASS_P, solid: false, opaque: 1 }),
      ember: fp({ color: WINE_HOT, intensity: 1.8, alpha: 0.9, opaque: 0.3, tile: [1, 1], scroll: [0, 0], softness: 0.5, erode: -0.3 }),
    };
    fpCache.set(vfx, m);
  }
  return m;
}
function fpMesh(geo: THREE.BufferGeometry, mat: THREE.Material, order = 1): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = RENDER_ORDER.firstPerson + order;
  mesh.frustumCulled = false;
  return mesh;
}

// ---------------------------------------------------------------------------
// Dead Hand (strike)
// ---------------------------------------------------------------------------

skinAction('ansel.deadHand', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  if (ev.phase !== 'release') return undefined;
  const both = ev.step === 2;
  const side = ev.step === 0 ? -1 : 1;
  const at = fx.hand(f.id, side, tA);
  const aim = fx.sim.aimDir(f, tB);
  // an unhurried palm: the air it pushes, and nothing else
  sfx(fx.audio, 'turn.whiff', mine ? null : at, both ? 0.5 : 0.38, both ? 0.7 : 0.9 + 0.06 * ev.step);
  if (!mine) {
    puff(fx.vfx, 'airPuff', at, both ? 0.42 : 0.3, PALE, 0.6, aim, setV(tC, aim.x * 3, aim.y * 3, aim.z * 3));
    if (both) puff(fx.vfx, 'airPuff', fx.hand(f.id, -1, tD), 0.42, PALE, 0.6, aim, setV(tC, aim.x * 3, aim.y * 3, aim.z * 3));
  } else {
    fx.feel.kick(both ? 0.9 : 0.4, both ? 0 : -side * 0.5);
  }
  return undefined;
});

skinHit('ansel.deadHand', (fx, res) => {
  if (res.flags & (HitFlag.Dodged | HitFlag.Immune | HitFlag.Turned)) return;
  const vfx = fx.vfx;
  const n = setV(tA, -res.dir.x, -res.dir.y, -res.dir.z);
  const blocked = (res.flags & HitFlag.Blocked) !== 0;
  const k = fitToEye(res.point, blocked ? 0.5 : 0.85, 0.35, 0.15);
  // a hand on a drum skin: one grey ring washes over the spot struck, and a little dust comes off it
  paleRing(vfx, res.point, n, k * 0.2, k, 0.38);
  if (!blocked) paleRing(vfx, res.point, n, k * 0.1, k * 0.6, 0.4, true, 0.07);
  puff(vfx, SMOKE, res.point, k * 0.45, undefined, 0.5, n);
  const involved = fx.viewId === res.victim || fx.viewId === res.attacker;
  sfx(fx.audio, 'land.soft', involved ? null : res.point, involved ? 0.8 : 0.65, 0.72);
  sfx(fx.audio, 'neutral.impact.light', involved ? null : res.point, 0.22, 0.5);
  if (res.flags & HitFlag.Shielded) {
    // the third blow pops a shield: a glassy tink and the shell falling as pale flakes
    sfx(fx.audio, 'ice.impact.light', involved ? null : res.point, 0.55, 1.7);
    puff(vfx, 'iceShards', res.point, k * 0.8, PALE, 0.8, n);
    paleRing(vfx, res.point, n, k * 1.3, k * 0.3, 0.25);
  }
});

// ---------------------------------------------------------------------------
// Snuff (heavy)
// ---------------------------------------------------------------------------

/** While Snuff is held: motes drain toward the drawn-back right palm, into a pale ball of nothing that grows. */
class SnuffDraw implements ActionView {
  private readonly em: ParticleEmitter;
  private readonly ball: MeshEffectHandle | null = null;
  private readonly held: THREE.Group | null = null;
  private readonly halo: THREE.Mesh | null = null;
  private readonly loop: LoopHandle;
  private readonly at: Vec3 = v3();
  private readonly mine: boolean;
  private done = false;

  constructor(private readonly fx: FxCtx, private readonly f: Fighter) {
    const vfx = fx.vfx;
    const mine = this.mine = fx.viewId === f.id;
    fx.hand(f.id, 1, this.at);
    this.em = mine ? vfx.emitter(DRAIN_FP, {}) : vfx.emitter(DRAIN, {});
    this.em.rate = 0;
    if (mine) {
      const g = new THREE.Group();
      const halo = fpMesh(vfx.geo.sphereLow, fpMats(vfx).halo);
      halo.position.set(0, 0.012, -0.08);
      g.add(halo);
      if (fx.fpHold(f.id, 1, g)) { this.held = g; this.halo = halo; }
    } else {
      this.ball = vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: VOID_P, position: this.at, scale: 1, life: Infinity, intro: 0.15 });
    }
    this.loop = sfxLoop(fx.audio, 'neutral.charge', mine ? null : this.at, 0.14, 0.5);
    this.update(0, 0);
  }

  update(_dt: number, charge: number): void {
    if (this.done) return;
    const c = Math.min(1, Math.max(0, charge));
    const at = this.fx.hand(this.f.id, 1, this.at);
    this.em.position.set(at.x, at.y, at.z);
    this.em.rate = (this.mine ? 14 : 20) + c * (this.mine ? 40 : 46);
    if (this.ball) { this.ball.setPosition(at); this.ball.setScale(0.07 + 0.11 * c); }
    if (this.halo) this.halo.scale.setScalar(0.1 + 0.08 * c);
    if (!this.mine) this.loop.setPos(at);
    // the sound sinks as it fills
    this.loop.setPitch(0.5 - 0.14 * c);
    this.loop.setVolume(0.14 + 0.22 * c);
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    this.em.stop();
    this.ball?.stop(0.08);
    if (this.held) this.fx.fpRelease(this.held);
    this.loop.stop(0.08);
  }
}

/** The glide: a grey smear left along the one long step. */
class SnuffGlide implements ActionView {
  private readonly em: ParticleEmitter;
  private t = 0;
  private done = false;
  constructor(private readonly fx: FxCtx, private readonly f: Fighter) {
    const mine = fx.viewId === f.id;
    this.em = fx.vfx.emitter(mine ? FOOT_SMEAR : SMEAR, {});
    this.em.follow = f.body.pos;
    this.em.position.set(f.body.pos.x, f.body.pos.y, f.body.pos.z);
    this.em.rate = (mine ? 20 : 60) * (fx.quality === 'low' ? 0.6 : 1);
  }
  update(dt: number): void {
    if (this.done) return;
    this.t += dt;
    // the lunge is over in a quarter of a second
    if (this.t > 0.26) this.em.rate = 0;
  }
  end(): void {
    if (this.done) return;
    this.done = true;
    this.em.stop();
  }
}

skinAction('ansel.snuff', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  if (ev.phase === 'windup') return new SnuffDraw(fx, f);
  if (ev.phase === 'release') {
    const at = fx.chest(f.id, tA);
    sfx(fx.audio, 'dash', mine ? null : at, 0.4 + 0.2 * ev.charge, 0.62);
    sfx(fx.audio, 'turn.whiff', mine ? null : at, 0.4, 0.75);
    if (mine) {
      fx.feel.kick(0.6 + 0.8 * ev.charge, 0);
      fx.feel.punchFov(2 + 2.5 * ev.charge);
    } else {
      puff(fx.vfx, SMOKE, fx.feet(f.id, tB), 0.6, undefined, 0.6);
    }
    return new SnuffGlide(fx, f);
  }
  return undefined;
});

skinCue('ansel.snuffCharge', (fx, cue) => {
  // the tell, for everyone else: the air round them is drawn in to the palm
  if (fx.viewId === cue.owner) return;
  const vfx = fx.vfx;
  const n = unit(cue.dir, tA, FORWARD);
  paleRing(vfx, cue.pos, n, 1.5, 0.25, 0.45);
  if (fx.quality !== 'low') paleRing(vfx, cue.pos, n, 1.1, 0.2, 0.45, true, 0.18);
});

skinCue('ansel.snuff', (fx, cue) => {
  // the palm pressed home, the way one pinches out a candle
  const vfx = fx.vfx;
  const full = cue.scale >= 0.99;
  const n = unit(setV(tA, -cue.dir.x, -cue.dir.y, -cue.dir.z), tA, FORWARD);
  const pos = cue.pos;
  if (full) {
    // at full charge it is a denial: the whole figure, and smoke that stays on them
    quiet(fx, pos, 1.5, n);
    const who = fx.sim.fighters.get(cue.target);
    if (who) {
      const em = vfx.emitter(CLING, fx.viewId === who.id ? { alpha: 0.25 } : {});
      em.follow = who.body.pos;
      em.position.set(who.body.pos.x, who.body.pos.y, who.body.pos.z);
      em.rate = fx.viewId === who.id ? 6 : 14;
      em.remaining = 1.5;
    }
  } else {
    const k = fitToEye(pos, 0.7 + 0.5 * cue.scale, 0.35, 0.15);
    paleRing(vfx, pos, n, k * 0.2, k, 0.4);
    puff(vfx, SMOKE, pos, k * 0.8, undefined, 0.8, setV(tB, cue.dir.x, cue.dir.y, cue.dir.z), setV(tC, cue.dir.x * 2, 0.5, cue.dir.z * 2));
    sfx(fx.audio, 'steam.cast.light', pos, 0.45, 0.7);
    sfx(fx.audio, 'land.soft', pos, 0.6, 0.7);
  }
  fx.feel.shake(0.25 + 0.3 * cue.scale, pos);
  if (fx.viewId === cue.owner) fx.feel.kick(-0.6 - 0.6 * cue.scale, 0);
});

// ---------------------------------------------------------------------------
// Censer (signature)
// ---------------------------------------------------------------------------

/** The censer hanging from the right wrist while the arm comes round. */
class CenserInHand implements ActionView {
  private readonly held: THREE.Group | null = null;
  private readonly body: MeshEffectHandle | null = null;
  private readonly at: Vec3 = v3();
  private done = false;
  constructor(private readonly fx: FxCtx, private readonly f: Fighter) {
    const vfx = fx.vfx;
    if (fx.viewId === f.id) {
      const m = fpMats(vfx);
      const g = new THREE.Group();
      const brass = fpMesh(vfx.geo.sphereLow, m.brass, 1);
      brass.scale.set(0.024, 0.03, 0.024);
      brass.position.set(0, -0.075, -0.01);
      const ember = fpMesh(vfx.geo.sphereLow, m.ember, 2);
      ember.scale.setScalar(0.012);
      ember.position.set(0, -0.075, 0.012);
      g.add(brass, ember);
      if (fx.fpHold(f.id, 1, g)) this.held = g;
    } else {
      fx.hand(f.id, 1, this.at);
      this.body = vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: BRASS_P, position: this.at, scale: 0.1, shape: { x: 0.8, y: 1, z: 0.8 }, life: Infinity, intro: 0.08 });
    }
  }
  update(): void {
    if (this.done || !this.body) return;
    const at = this.fx.hand(this.f.id, 1, this.at);
    at.y -= 0.2;
    this.body.setPosition(at);
  }
  end(): void {
    if (this.done) return;
    this.done = true;
    if (this.held) this.fx.fpRelease(this.held);
    this.body?.stop(0.05);
  }
}

skinAction('ansel.censer', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  if (ev.phase === 'windup') {
    // the chain paid out
    const at = fx.hand(f.id, 1, tA);
    sfx(fx.audio, 'foot.bronze', mine ? null : at, 0.4, 1.5);
    sfx(fx.audio, 'foot.bronze', mine ? null : at, 0.3, 1.8, 0.09);
    return new CenserInHand(fx, f);
  }
  if (ev.phase === 'release') {
    const at = fx.hand(f.id, 1, tA);
    sfx(fx.audio, 'air.cast.light', mine ? null : at, 0.5, 0.8);
    sfx(fx.audio, 'foot.bronze', mine ? null : at, 0.35, 1.25);
    if (mine) fx.feel.kick(0.7, 0.5);
  }
  return undefined;
});

/** The censer on its chain: dull brass, a wine-red ember, a thin line of red smoke, links back to the hand. */
class CenserFlight implements EntityView<Projectile> {
  private readonly body: MeshEffectHandle;
  private readonly ember: MeshEffectHandle;
  private readonly smoke: ParticleEmitter;
  private readonly line: RibbonHandle;
  private readonly chain: THREE.Mesh;
  private readonly chainMat: THREE.ShaderMaterial;
  private readonly hand: Vec3 = v3();
  private readonly from: Vec3 = v3();
  private readonly size: number;
  private owner: number;
  private done = false;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    this.owner = p.owner;
    this.size = Math.max(0.15, p.radius) * 0.5;
    const dir = unit(p.vel, tA, FORWARD);
    this.body = vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: BRASS_P, position: p.pos, direction: dir, scale: 1, shape: { x: 0.85, y: 0.85, z: 1.1 }, spin: 9, life: Infinity, intro: 0.05 });
    this.body.setScale(this.size);
    this.ember = vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: EMBER_P, position: p.pos, scale: 1, life: Infinity, intro: 0.05 });
    this.ember.setScale(this.size * 1.7);
    // the thin line of red smoke it draws
    this.line = vfx.ribbon({ width: 0.075, life: 0.5, color: 0x9a3e68, coreColor: 0xb86288, intensity: 1, opaque: 0.85, alpha: 0.6, softness: 0.35 });
    this.smoke = vfx.emitter(WINE_SMOKE, {});
    this.smoke.rate = fx.quality === 'low' ? 16 : 30;
    this.smoke.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.chainMat = vfx.effectMaterial(CHAIN_P);
    this.chain = new THREE.Mesh(vfx.geo.cylinder, this.chainMat);
    this.chain.frustumCulled = false;
    this.chain.visible = false;
    fx.scene.add(this.chain);
    setV(this.from, p.pos.x, p.pos.y, p.pos.z);
    this.link(p.pos);
  }

  /** Stretch the chain from the right hand to `to`. */
  private link(to: Vec3): void {
    const h = this.fx.hand(this.owner, 1, this.hand);
    _dir.set(to.x - h.x, to.y - h.y, to.z - h.z);
    const len = _dir.length();
    if (len < 0.05) { this.chain.visible = false; return; }
    this.chain.visible = true;
    this.chain.position.set(h.x, h.y, h.z);
    this.chain.quaternion.setFromUnitVectors(_z, _dir.multiplyScalar(1 / len));
    this.chain.scale.set(0.014, 0.014, len);
  }
  update(_dt: number, p: Projectile): void {
    if (this.done) return;
    this.owner = p.owner;
    const pos = p.pos;
    this.body.setPosition(pos);
    this.ember.setPosition(pos);
    this.smoke.position.set(pos.x, pos.y, pos.z);
    this.line.push(pos);
    this.link(pos);
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    if (this.done) return;
    this.done = true;
    const fx = this.fx, vfx = fx.vfx;
    this.body.stop(0.04);
    this.ember.stop(0.04);
    this.smoke.stop();
    this.line.end();
    this.chain.removeFromParent();
    this.chainMat.dispose();
    const k = fitToEye(pos, 1, 0.35, 0.15);
    if (reason === 'hit' || reason === 'world' || reason === 'destroyed') {
      // brass on a body: a clack, a knock of red smoke
      const n = normal ?? unit(setV(tA, this.from.x - pos.x, this.from.y - pos.y, this.from.z - pos.z), tA, FORWARD);
      puff(vfx, WINE_SMOKE, pos, 2.2 * k, undefined, 2);
      paleRing(vfx, pos, n, 0.15 * k, 0.6 * k, 0.3);
      chunks(vfx, pos, 1, BRASS, 0.05, 4, n, 0.8);
      sfx(fx.audio, 'guard.block', pos, 0.32, 1.6);
      sfx(fx.audio, 'foot.bronze', pos, 0.6, 1.1);
      if (reason === 'hit') return;
    } else if (reason !== 'expire') {
      puff(vfx, WINE_SMOKE, pos, 1.6 * k, undefined, 1.2);
    }
    // it found nothing (or only a wall): it swings back to the wrist
    if (this.owner >= 0 && (reason === 'expire' || reason === 'world')) {
      const h = fx.hand(this.owner, 1, this.hand);
      const t = 0.22;
      const vel = setV(tB, (h.x - pos.x) / t, (h.y - pos.y) / t, (h.z - pos.z) / t);
      vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: BRASS_P, position: pos, scale: [this.size, this.size * 0.6], spin: 9, life: t, velocity: vel });
      thread(fx, pos, h, 0x8a826c, 0xb9b29c, 0.03, 0.2, 1, 1);
      sfx(fx.audio, 'foot.bronze', fx.viewId === this.owner ? null : h, 0.3, 1.6, t);
    }
  }
}
skinProjectile('ansel.censer', (fx, p) => new CenserFlight(fx, p));

skinCue('ansel.censerPull', (fx, cue) => {
  // the chain snaps taut and they are reeled in: links from the wrist to them, shortening; their heels cut the ground
  const vfx = fx.vfx;
  const dur = Math.max(0.1, cue.dur), drag = Math.max(0, cue.scale);
  const hand = fx.hand(cue.owner, 1, tA);
  const dx = cue.pos.x - hand.x, dy = cue.pos.y - hand.y, dz = cue.pos.z - hand.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist > 0.3) {
    const toVictim = setV(tB, dx / dist, dy / dist, dz / dist);
    vfx.meshEffect({
      geometry: vfx.geo.cylinder, material: CHAIN_P, position: hand, direction: toVictim,
      scale: [1, Math.max(0.15, (dist - drag) / dist)], shape: { x: 0.014, y: 0.014, z: dist }, life: dur + 0.06,
    });
  }
  const n = fx.quality === 'low' ? 3 : 5;
  const feetY = fx.ground(cue.pos.x, cue.pos.z);
  for (let i = 0; i < n; i++) {
    const t = i / n;
    dragOv.delay = dur * t;
    vfx.burst('dust', setV(tC, cue.pos.x + cue.dir.x * drag * t, feetY + 0.1, cue.pos.z + cue.dir.z * drag * t), dragOv);
  }
  const hooked = fx.viewId === cue.target;
  sfx(fx.audio, 'foot.bronze', hooked ? null : cue.pos, 0.7, 0.85);
  sfx(fx.audio, 'guard.block', hooked ? null : cue.pos, 0.25, 1.9, 0.02);
  if (hooked) fx.feel.shake(0.5);
  else if (fx.viewId === cue.owner) fx.feel.kick(-0.8, -0.4);
});
const dragOv: ParticleOverrides = { scale: 0.45, countScale: 0.6, tint: 0xcfc6b4 };

skinHit('ansel.censer', (fx, res) => {
  // the clack and the smoke belong to the censer itself; here only the weight of it on whoever is watching
  if (fx.viewId === res.victim && !(res.flags & (HitFlag.Dodged | HitFlag.Immune))) fx.feel.shake(0.3);
});

// ---------------------------------------------------------------------------
// Fields: Null Field (tech1) and Dead Calm (ultimate)
// ---------------------------------------------------------------------------

/**
 * A standing field: a pale band on the ground at its edge, a grey wash inside, ash hanging in it and the faintest
 * shell over it. The Null Field also watches for what it puts out.
 */
class FieldView implements EntityView<Zone> {
  private readonly root = new THREE.Group();
  private readonly bandGeo: THREE.BufferGeometry;
  private readonly bandMat: THREE.ShaderMaterial;
  private readonly domeMat: THREE.ShaderMaterial;
  private readonly bandP: EffectParams = { ...BAND_P };
  private readonly domeP: EffectParams = { ...DOME_P };
  private readonly ash: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly centre: Vec3 = v3();
  private readonly radius: number;
  private readonly height: number;
  private readonly owner: number;
  private readonly zoneId: number;
  private readonly seen: number[] = [];
  private readonly off: (() => void) | null = null;
  private pulse = 0;
  private t = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, z: Zone, private readonly eats: boolean) {
    const vfx = fx.vfx;
    const r = this.radius = z.radius;
    this.height = z.def.height;
    this.owner = z.owner;
    this.zoneId = z.id;
    setV(this.centre, z.pos.x, z.pos.y, z.pos.z);
    const big = r > 10;
    const left = Math.max(0.5, z.until - fx.time);
    // the edge: a matt band exactly at the radius
    this.bandGeo = groundBand(fx, z.pos.x, z.pos.y, z.pos.z, r - (big ? 0.45 : 0.26), r, 0.06, big ? 96 : 64);
    this.bandMat = vfx.effectMaterial(this.bandP);
    const band = new THREE.Mesh(this.bandGeo, this.bandMat);
    band.renderOrder = RENDER_ORDER.decals + 1;
    // the shell: as high as the field reaches
    this.domeP.alpha = big ? 0.13 : 0.2;
    this.domeMat = vfx.effectMaterial(this.domeP);
    const dome = new THREE.Mesh(vfx.geo.dome, this.domeMat);
    dome.rotation.x = -Math.PI / 2;
    dome.scale.set(r, r, this.height);
    dome.renderOrder = RENDER_ORDER.vfxMesh;
    dome.frustumCulled = false;
    this.root.position.set(z.pos.x, z.pos.y, z.pos.z);
    this.root.add(band, dome);
    fx.scene.add(this.root);
    // the ground inside goes grey
    stamp(vfx, 'dustMark', setV(tA, z.pos.x, z.pos.y + 0.05, z.pos.z), r, left, 0xc4c4c0, big ? 0.5 : 0.65);
    // ash hangs in it
    this.ash = vfx.emitter(FIELD_ASH, { offset: [0.5, r * 0.97] });
    this.ash.position.set(z.pos.x, z.pos.y + 0.9, z.pos.z);
    this.ash.rate = (big ? 34 : 16) * (fx.quality === 'low' ? 0.5 : 1);
    this.loop = sfxLoop(fx.audio, 'neutral.zone', this.centre, big ? 0.3 : 0.22, big ? 0.42 : 0.56);
    if (eats) {
      try { this.off = fx.sim.events.on('entityRemove', this.onRemove) as unknown as () => void; } catch { /* no event bus: the scan below still works */ }
    }
  }

  private inside(p: Vec3, margin: number): boolean {
    const c = this.centre, r = this.radius + margin;
    const dx = p.x - c.x, dz = p.z - c.z;
    return dx * dx + dz * dz <= r * r && p.y >= c.y - 1 - margin && p.y <= c.y + this.height + margin;
  }

  /** True when this field is what stopped the projectile. */
  private mineToEat(e: Entity): boolean {
    if (e.kind !== 'proj' || e.owner === this.owner) return false;
    const marks = (e as unknown as { zonesSeen?: number[] }).zonesSeen;
    if (Array.isArray(marks)) return marks.indexOf(this.zoneId) >= 0;
    return this.inside(e.pos, 0.6);
  }

  /** A projectile guttered out here. */
  private snuffed(e: Entity, pos: Vec3): void {
    if (this.seen.indexOf(e.id) >= 0) return;
    this.seen.push(e.id);
    const fx = this.fx, c = this.centre;
    // the ripple lies in the shell where it came through
    const n = unit(setV(tB, pos.x - c.x, (pos.y - c.y) * 0.4, pos.z - c.z), tB, UP);
    const r = Math.max(0.2, (e as Projectile).radius ?? 0.3);
    quiet(fx, pos, Math.min(2.6, 1.5 + r * 1.6), n, 1.15);
    // the whole field answers: the shell and its edge show for a moment
    this.pulse = 1;
    fx.feel.shake(0.2, pos);
  }

  /** The projectile's own client: it was cancelled here. */
  private readonly onRemove = (ev: SimEvents['entityRemove']): void => {
    if (this.done || ev.reason !== 'cancel') return;
    try { if (this.mineToEat(ev.e)) this.snuffed(ev.e, ev.pos ?? ev.e.pos); } catch { /* never let a view break the sim's events */ }
  };

  /** Everyone else's client: a copy of it stopped dead here. */
  private readonly scan = (e: Entity): void => {
    if (e.kind !== 'proj' || !(e as Projectile).stopped || e.owner === this.owner) return;
    if (this.seen.indexOf(e.id) >= 0 || !this.mineToEat(e)) return;
    this.snuffed(e, e.pos);
  };

  update(dt: number, z: Zone): void {
    if (this.done) return;
    this.t += dt;
    if (this.eats) this.fx.sim.entities.forEach(this.scan);
    const left = z.until - this.fx.time;
    const fade = left < 0.6 ? Math.max(0, left / 0.6) : Math.min(1, this.t / 0.3);
    this.pulse = Math.max(0, this.pulse - dt * 2.2);
    const breathe = 0.5 + 0.5 * Math.sin(this.t * 1.6);
    this.bandP.alpha = (0.45 + 0.12 * breathe + 0.4 * this.pulse) * fade;
    applyEffectParams(this.bandMat, this.bandP);
    this.domeP.alpha = ((this.radius > 10 ? 0.13 : 0.2) + 0.5 * this.pulse) * fade;
    applyEffectParams(this.domeMat, this.domeP);
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    const fx = this.fx;
    if (this.off) { try { this.off(); } catch { /* already gone */ } }
    this.root.removeFromParent();
    this.bandGeo.dispose();
    this.bandMat.dispose();
    this.domeMat.dispose();
    this.ash.stop();
    this.loop.stop(0.5);
    // it lifts: the edge lets go
    paleRing(fx.vfx, setV(tA, this.centre.x, this.centre.y + 0.08, this.centre.z), UP, this.radius, this.radius * 0.94, 0.5, true);
  }
}

skinZone('ansel.nullField', (fx, z) => new FieldView(fx, z, true));
skinZone('ansel.deadCalm', (fx, z) => new FieldView(fx, z, false));
skinZone('ansel.greyWalk', () => noView);
skinZone('ansel.censerPull', () => noView);

/** A palm goes to the ground: what little is in the air sinks to it. */
class PalmDown implements ActionView {
  private readonly em: ParticleEmitter;
  private readonly at: Vec3 = v3();
  private done = false;
  constructor(private readonly fx: FxCtx, private readonly f: Fighter) {
    const mine = fx.viewId === f.id;
    this.em = mine ? fx.vfx.emitter(DRAIN_FP, { scale: 0.7 }) : fx.vfx.emitter(DRAIN, { scale: 0.9 });
    this.em.rate = mine ? 26 : 40;
    this.update();
  }
  update(): void {
    if (this.done) return;
    const at = this.fx.hand(this.f.id, 1, this.at);
    this.em.position.set(at.x, at.y, at.z);
  }
  end(): void {
    if (this.done) return;
    this.done = true;
    this.em.stop();
  }
}

skinAction('ansel.nullField', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  if (ev.phase === 'windup') {
    sfx(fx.audio, 'turn.whiff', mine ? null : fx.chest(f.id, tA), 0.4, 0.6);
    return new PalmDown(fx, f);
  }
  if (ev.phase === 'release' && mine) {
    fx.feel.kick(-1.1, 0);
    fx.feel.shake(0.3);
  }
  return undefined;
});

skinCue('ansel.nullField', (fx, cue) => {
  // the field is laid: a flat grey disc runs out from the palm to its edge, dust rolling ahead of it
  const vfx = fx.vfx;
  const r = Math.max(1, cue.scale);
  const at = setV(tA, cue.pos.x, cue.pos.y + 0.08, cue.pos.z);
  paleRing(vfx, at, UP, 0.5, r, 0.45);
  paleRing(vfx, at, UP, 0.3, r * 0.7, 0.5, true, 0.08);
  puff(vfx, DUST_RING, at, r / 4.2, undefined, fx.quality === 'low' ? 0.6 : 1);
  puff(vfx, SMOKE, at, 0.8, undefined, 0.8);
  // a palm on stone, and the room going dead
  sfx(fx.audio, 'land.hard', cue.pos, 0.6, 0.6);
  sfx(fx.audio, 'earth.impact.heavy', cue.pos, 0.3, 0.5);
  sfx(fx.audio, 'turn.whiff', cue.pos, 0.5, 0.5, 0.05);
  fx.feel.shake(0.3, cue.pos);
});

skinCue('ansel.crumble', (fx, cue) => {
  // a construct in the field giving way: grit and dust off it each time, and the whole figure when it falls
  const vfx = fx.vfx, low = fx.quality === 'low';
  const left = Math.min(1, Math.max(0, cue.scale));
  const seed = Math.round(cue.pos.x * 19 + cue.pos.z * 7 + left * 40);
  const at = setV(tA, cue.pos.x + (rand01(seed, 1) - 0.5) * 1.2, cue.pos.y + 0.4 + rand01(seed, 2) * 1.4, cue.pos.z + (rand01(seed, 3) - 0.5) * 1.2);
  if (left <= 0.001) {
    const c = setV(tB, cue.pos.x, cue.pos.y + 1, cue.pos.z);
    quiet(fx, c, 2.2, UP);
    chunks(vfx, c, low ? 5 : 9, GREY, 0.22, 4, UP, 1.2);
    puff(vfx, DUST_RING, setV(tC, cue.pos.x, cue.pos.y + 0.1, cue.pos.z), 0.8, undefined, low ? 0.6 : 1);
    puff(vfx, SMOKE, c, 1.8, undefined, 1.6);
    sfx(fx.audio, 'tile.crumble', cue.pos, 0.7, 0.7);
    sfx(fx.audio, 'earth.construct.break', cue.pos, 0.4, 0.6);
    fx.feel.shake(0.35, cue.pos);
    return;
  }
  chunks(vfx, at, low ? 1 : 2, ASH, 0.11, 1.5, UP, 1.4);
  vfx.burst('pebbles', at, GRIT_OV);
  puff(vfx, SMOKE, at, 0.7, undefined, 0.6);
  paleRing(vfx, at, UP, 0.15, 0.7, 0.35, true);
  sfx(fx.audio, 'tile.crumble', cue.pos, 0.32, 0.85 + 0.5 * (1 - left));
});

// ---------------------------------------------------------------------------
// Counter-Current (tech2)
// ---------------------------------------------------------------------------

/** First person: a thin wine-red ring behind each open palm for as long as the stance holds. */
class CounterPalms implements ActionView {
  private readonly groups: THREE.Group[] = [];
  private readonly rings: THREE.Mesh[] = [];
  private t = 0;
  private done = false;
  constructor(private readonly fx: FxCtx, f: Fighter) {
    const m = fpMats(fx.vfx);
    for (const side of [-1, 1] as const) {
      const g = new THREE.Group();
      const r = fpMesh(HAIR_RING, m.wine, 1);
      r.position.set(0, 0.012, -0.08);
      r.scale.setScalar(0.085);
      g.add(r);
      if (fx.fpHold(f.id, side, g)) { this.groups.push(g); this.rings.push(r); }
    }
  }
  update(dt: number): void {
    if (this.done) return;
    this.t += dt;
    const s = 0.085 + 0.008 * Math.sin(this.t * 14);
    for (let i = 0; i < this.rings.length; i++) { this.rings[i].scale.setScalar(s); this.rings[i].rotation.z = this.t * 1.5; }
  }
  end(): void {
    if (this.done) return;
    this.done = true;
    for (let i = 0; i < this.groups.length; i++) this.fx.fpRelease(this.groups[i]);
  }
}

skinAction('ansel.counterCurrent', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  if (ev.phase === 'windup') sfx(fx.audio, 'turn.whiff', mine ? null : fx.chest(f.id, tA), 0.35, 0.55);
  // the stance itself (after the wind-up) is what shows in the hands
  if (ev.phase === 'release' && mine) return new CounterPalms(fx, f);
  return undefined;
});

skinCue('ansel.counterStance', (fx, cue) => {
  // the stance is up: a thin wine-red outline round them, for exactly as long as it will swallow a hit
  const vfx = fx.vfx;
  const mine = fx.viewId === cue.owner;
  const f = fx.sim.fighters.get(cue.owner);
  sfx(fx.audio, 'neutral.cast.light', mine ? null : cue.pos, 0.3, 0.5);
  if (mine || !f) return; // their own hands show it
  const dur = Math.max(0.2, cue.dur);
  const aim = fx.sim.aimDir(f, tA);
  const l = Math.hypot(aim.x, aim.z) || 1;
  const fwd = setV(tA, aim.x / l, 0, aim.z / l);
  const side = setV(tB, -fwd.z, 0, fwd.x);
  const h = f.body.height;
  const c = setV(tC, cue.pos.x, f.body.pos.y + h * 0.52, cue.pos.z);
  // two upright ovals at right angles, so that from anywhere one of them reads as an outline of the figure
  vfx.meshEffect({ geometry: HAIR_RING, material: WINE_LINE_P, position: c, direction: fwd, scale: [0.9, 1, 'outCubic'], shape: { x: 0.62, y: h * 0.6, z: 1 }, alpha: [0, 1, 1, 1, 0], life: dur, velocity: f.body.vel });
  vfx.meshEffect({ geometry: HAIR_RING, material: WINE_LINE_P, position: c, direction: side, scale: [0.9, 1, 'outCubic'], shape: { x: 0.62, y: h * 0.6, z: 1 }, alpha: [0, 1, 1, 1, 0], life: dur, velocity: f.body.vel });
  vfx.meshEffect({ geometry: HAIR_RING, material: WINE_LINE_P, position: setV(tD, cue.pos.x, f.body.pos.y + 0.06, cue.pos.z), direction: UP, scale: [0.5, 0.8, 'outCubic'], alpha: [0, 1, 1, 1, 0], life: dur, velocity: f.body.vel });
});

skinCue('ansel.counter', (fx, cue) => {
  // swallowed: whatever landed folds into their chest and is gone, and a red thread runs back to whoever sent it
  const vfx = fx.vfx;
  const n = unit(cue.dir, tA, FORWARD);
  const mine = fx.viewId === cue.owner, sender = fx.viewId === cue.target;
  // from behind their own eyes it is held out at arm's length, small, so the view stays clear
  const reach = mine ? 1.5 : 0.35;
  const pos = setV(tB, cue.pos.x + n.x * reach, cue.pos.y + (mine ? 0.15 : 0), cue.pos.z + n.z * reach);
  if (mine) {
    paleRing(vfx, pos, n, 0.55, 0.08, 0.2);
    paleRing(vfx, pos, n, 0.12, 0.6, 0.45, false, 0.1);
    vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: KNOT_P, position: pos, scale: [0.2, 0.12, 0], life: 0.24 });
    puff(vfx, FLECKS, pos, 0.7, undefined, 0.7);
    sfx(fx.audio, 'steam.cast.light', null, 0.6, 0.62);
    sfx(fx.audio, 'turn.whiff', null, 0.55, 0.6);
    sfx(fx.audio, 'land.soft', null, 0.7, 0.62, 0.03);
  } else {
    quiet(fx, pos, 1.9, n, 1.15);
    vfx.light({ pos, color: WINE_HOT, intensity: 14, distance: 5, life: 0.3, decay: 1.5 });
  }
  // the one flash of colour in the kit
  vfx.meshEffect({ geometry: HAIR_RING, material: WINE_LINE_P, position: pos, direction: n, scale: [mine ? 0.7 : fitToEye(pos, 1.5, 0.35, 0.2), 0.1, 'outCubic'], alpha: [1, 1, 0], life: 0.24 });
  const who = fx.sim.fighters.get(cue.target);
  if (who) {
    const to = fx.chest(who.id, tC);
    thread(fx, pos, to, WINE, 0xc8457c, mine ? 0.07 : 0.1, 0.65, 1.6, 0.75);
    // and it closes on them: Hushed
    const back = setV(tD, -n.x, -n.y, -n.z);
    const k = fitToEye(to, 1.3, 0.35, 0.15);
    paleRing(vfx, to, back, k, k * 0.25, 0.3, false, 0.12);
    hushOv.delay = 0.12;
    hushOv.scale = k * 0.8;
    vfx.burst(SMOKE, to, hushOv);
    sfx(fx.audio, 'steam.cast.light', sender ? null : to, 0.45, 0.8, 0.12);
  }
  sfx(fx.audio, 'neutral.impact.heavy', mine || sender ? null : pos, 0.3, 0.42);
  if (mine) { fx.feel.kick(-0.7, 0); fx.feel.shake(0.35); }
  else if (sender) fx.feel.shake(0.45);
});
const hushOv: ParticleOverrides = {};

skinHit('ansel.counterCurrent', (fx, res) => {
  // the Hush arriving on whoever was countered: smoke over the mouth and hands for a breath
  const who = fx.sim.fighters.get(res.victim);
  if (!who || (res.flags & HitFlag.Immune)) return;
  const viewed = fx.viewId === who.id;
  const em = fx.vfx.emitter(CLING, viewed ? { alpha: 0.25 } : {});
  em.follow = who.body.pos;
  em.position.set(who.body.pos.x, who.body.pos.y, who.body.pos.z);
  em.rate = viewed ? 6 : 14;
  em.remaining = 0.9;
});

// ---------------------------------------------------------------------------
// Grey Walk (mobility)
// ---------------------------------------------------------------------------

skinAction('ansel.greyWalk', (fx, ev) => {
  // the cue carries the look for everyone; here only what the walker feels
  if (ev.phase === 'windup' && fx.viewId === ev.f.id) fx.feel.punchFov(2.5);
  return undefined;
});

skinCue('ansel.greyWalk', (fx, cue) => {
  // they do not run: their outline greys and smears behind them for as long as the walk lasts, and makes no sound
  const vfx = fx.vfx;
  const f = fx.sim.fighters.get(cue.owner);
  const mine = fx.viewId === cue.owner;
  const dur = Math.max(0.3, cue.dur);
  const at = setV(tA, cue.pos.x, cue.pos.y + 0.08, cue.pos.z);
  paleRing(vfx, at, UP, 0.3, 1.3, 0.4);
  sfx(fx.audio, 'turn.whiff', mine ? null : cue.pos, 0.45, 0.7);
  sfx(fx.audio, 'dash', mine ? null : cue.pos, 0.22, 0.55);
  if (!f) return;
  // round the walker's own eyes nothing is drawn: only what is left at their heels
  const em = vfx.emitter(mine ? FOOT_SMEAR : SMEAR, {});
  em.follow = f.body.pos;
  em.position.set(f.body.pos.x, f.body.pos.y, f.body.pos.z);
  em.rate = (mine ? 18 : 64) * (fx.quality === 'low' ? 0.6 : 1);
  em.remaining = dur;
});

skinCue('ansel.greyWalkPass', (fx, cue) => {
  // through a wall as smoke: gone on this side, a grey line through it, re-formed on the far side
  const vfx = fx.vfx;
  const d = unit(cue.dir, tA, FORWARD);
  const len = Math.max(0.3, cue.scale);
  const out = setV(tB, cue.pos.x + d.x * len, cue.pos.y + d.y * len, cue.pos.z + d.z * len);
  const mine = fx.viewId === cue.owner;
  const back = setV(tC, -d.x, -d.y, -d.z);
  if (!mine) {
    puff(vfx, SMOKE, cue.pos, 1.3, undefined, 1.4, d, setV(tD, d.x * 2.5, 0, d.z * 2.5));
    passOv.delay = Math.max(0.05, cue.dur);
    vfx.burst(SMOKE, out, passOv);
  }
  paleRing(vfx, cue.pos, back, 0.9, 0.2, 0.25);
  paleRing(vfx, out, d, 0.2, 0.9, 0.35, false, Math.max(0.05, cue.dur));
  thread(fx, cue.pos, out, GREY, PALE, 0.5, 0.35, 1, 1);
  sfx(fx.audio, 'steam.cast.light', mine ? null : cue.pos, 0.4, 0.85);
  sfx(fx.audio, 'turn.whiff', mine ? null : out, 0.4, 0.8, Math.max(0.05, cue.dur));
});
const passOv: ParticleOverrides = { scale: 1.3, countScale: 1.4 };

// ---------------------------------------------------------------------------
// Dead Calm (ultimate)
// ---------------------------------------------------------------------------

/** Both palms rise for a second while a great ring closes in on them from the edge of what will go quiet. */
class CalmRise implements ActionView {
  private readonly em: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly light: LightHandle | null = null;
  private readonly groups: THREE.Group[] = [];
  private readonly halos: THREE.Mesh[] = [];
  private readonly at: Vec3 = v3();
  private readonly mine: boolean;
  private t = 0;
  private done = false;
  constructor(private readonly fx: FxCtx, private readonly f: Fighter, private readonly dur: number) {
    const vfx = fx.vfx;
    const mine = this.mine = fx.viewId === f.id;
    const feet = fx.feet(f.id, tA);
    const c = setV(tB, feet.x, feet.y + 0.2, feet.z);
    const r = RADIUS_CALM;
    // the tell, at the size of what is coming: it closes from the edge to their feet in the time of the wind-up
    vfx.meshEffect({ geometry: vfx.geo.ringThin, material: RING_P, position: c, direction: UP, scale: [r, r * 0.55, r * 0.22, 0.6], alpha: [0, 0.9, 1, 1], life: dur });
    if (fx.quality !== 'low') vfx.meshEffect({ geometry: vfx.geo.ringThin, material: RING_DARK_P, position: c, direction: UP, scale: [r, r * 0.6, r * 0.3, 0.9], alpha: [0, 0.8, 0.9, 0.9], life: dur, delay: 0.12 });
    this.em = mine ? vfx.emitter(DRAIN_FP, { scale: 1.3 }) : vfx.emitter(DRAIN, { scale: 2.4 });
    this.em.rate = mine ? 40 : 50;
    if (mine) {
      const m = fpMats(vfx);
      for (const side of [-1, 1] as const) {
        const g = new THREE.Group();
        const halo = fpMesh(vfx.geo.sphereLow, m.halo);
        halo.position.set(0, 0.012, -0.08);
        g.add(halo);
        if (fx.fpHold(f.id, side, g)) { this.groups.push(g); this.halos.push(halo); }
      }
    }
    this.loop = sfxLoop(fx.audio, 'neutral.charge', mine ? null : c, 0.2, 0.42);
    this.update(0);
  }
  update(dt: number): void {
    if (this.done) return;
    this.t += dt;
    const k = Math.min(1, this.t / Math.max(0.1, this.dur));
    const at = this.fx.chest(this.f.id, this.at);
    this.em.position.set(at.x, at.y + (this.mine ? 0.1 : 0.9), at.z);
    for (let i = 0; i < this.halos.length; i++) this.halos[i].scale.setScalar(0.06 + 0.07 * k);
    this.loop.setPitch(0.42 - 0.12 * k);
    this.loop.setVolume(0.2 + 0.3 * k);
  }
  end(): void {
    if (this.done) return;
    this.done = true;
    this.em.stop();
    this.loop.stop(0.1);
    this.light?.stop(0.1);
    for (let i = 0; i < this.groups.length; i++) this.fx.fpRelease(this.groups[i]);
  }
}
/** Dead Calm's radius, for the closing ring (the wind-up starts before any cue or zone carries it). */
const RADIUS_CALM = 20;

skinAction('ansel.deadCalm', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  if (ev.phase === 'windup') {
    const step = ev.ability.steps[ev.step];
    return new CalmRise(fx, f, step ? step.windup : 1);
  }
  if (ev.phase === 'release' && mine) {
    fx.feel.kick(-1.2, 0);
    fx.feel.punchFov(3.5);
  }
  return undefined;
});

skinCue('ansel.deadCalm', (fx, cue) => {
  // the calm falls: one flat grey wave out to the edge, dust lifting off everything it passes, and the sound going out of the room
  const vfx = fx.vfx;
  const r = Math.max(2, cue.scale);
  const at = setV(tA, cue.pos.x, cue.pos.y + 0.15, cue.pos.z);
  paleRing(vfx, at, UP, 1, r, 0.6);
  paleRing(vfx, at, UP, 0.6, r * 0.8, 0.7, true, 0.1);
  if (fx.quality !== 'low') paleRing(vfx, at, UP, 0.4, r * 0.55, 0.7, false, 0.22);
  puff(vfx, DUST_RING, at, r / 5, undefined, fx.quality === 'low' ? 0.8 : 1.6);
  puff(vfx, SMOKE, setV(tB, at.x, at.y + 1, at.z), 2.2, undefined, 1.5);
  sfx(fx.audio, 'neutral.ult', cue.pos, 0.6, 0.5);
  sfx(fx.audio, 'land.hard', cue.pos, 0.7, 0.5);
  sfx(fx.audio, 'turn.whiff', cue.pos, 0.6, 0.45, 0.08);
  fx.feel.shake(0.6, cue.pos);
});

// ---------------------------------------------------------------------------
// Lead Veil (guard), seen from outside
// ---------------------------------------------------------------------------
// The core leaves their guard to this skin (`skinOwnsGuard`): from outside it is the veil itself, dropped full length
// from the brim of the hat, lead-grey and pleated, wine on the inside. Nothing about it glows. Their own view keeps
// the core's frame round the screen, so there only the sounds are added.

/** Half the arc the veil hangs round, radians (the guard covers the same). */
const VEIL_ARC = 1.22;
const VEIL_COLS = 14, VEIL_ROWS = 5;
/** Radius at the brim, metres, and how far up the body the brim is. */
const VEIL_R = 0.47, VEIL_TOP = 0.9;
/** A pleated sheet hanging from y = 0 to y = -1 round the front (-Z) of the Y axis; radius 1 at the top, wider at the hem. */
const VEIL_GEO = ((): THREE.BufferGeometry => {
  const pos: number[] = [], uv: number[] = [];
  const put = (i: number, j: number): void => {
    const a = -VEIL_ARC + (2 * VEIL_ARC * i) / VEIL_COLS, v = j / VEIL_ROWS;
    const r = (1 + 0.22 * v) * (i % 2 ? 1.06 : 0.95);
    pos.push(Math.sin(a) * r, -v - (j === VEIL_ROWS && i % 2 ? 0.05 : 0), -Math.cos(a) * r);
    uv.push((i / VEIL_COLS) * 3, v);
  };
  for (let i = 0; i < VEIL_COLS; i++) {
    for (let j = 0; j < VEIL_ROWS; j++) {
      // facing outward
      put(i, j); put(i + 1, j + 1); put(i, j + 1);
      put(i, j); put(i + 1, j); put(i + 1, j + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.computeVertexNormals();
  return ensureMask(g);
})();
/** Lead cloth: matt, lit by the day like their coat. */
const LEAD_P: EffectParams = { color: 0x7b7e85, intensity: 1, lit: 0.8, flat: true, solid: true, side: 'front', tile: [3, 3], scroll: [0, 0], erode: -1, softness: 0.02, heat: 0, heatBias: 0.5 };
const LINING_P: EffectParams = { ...LEAD_P, color: 0x8a2f57, side: 'back' };
/** What is left of a bolt on the veil: a flat grey smudge that slides down it. */
const PAT_P: EffectParams = { color: GREY, intensity: 1, alpha: 0.75, opaque: 1, lit: 0.6, tile: [2, 2], scroll: [0, 0], softness: 0.5, erode: -0.1, side: 'double' };

interface VeilMats { lead: THREE.ShaderMaterial; lining: THREE.ShaderMaterial }
const veilCache = new WeakMap<Vfx, VeilMats>();
function veilMats(vfx: Vfx): VeilMats {
  let m = veilCache.get(vfx);
  if (!m) { m = { lead: vfx.effectMaterial(LEAD_P), lining: vfx.effectMaterial(LINING_P) }; veilCache.set(vfx, m); }
  return m;
}
const noFrame = (): void => { /* gone */ };
const SLIDE: Readonly<Vec3> = Object.freeze({ x: 0, y: -0.9, z: 0 });

/** One dropped veil. It follows them as it is drawn, lifts when the guard drops and then removes itself. */
class LeadVeil {
  dead = false;
  private readonly sheet: THREE.Mesh;
  /** 0 gathered under the brim … 1 full length. */
  private k = 0;
  private landed = false;
  private sway = 0;
  private last: number;

  constructor(private readonly fx: FxCtx, private readonly id: number) {
    const m = veilMats(fx.vfx);
    const sheet = this.sheet = new THREE.Mesh(VEIL_GEO, m.lead);
    const lining = new THREE.Mesh(VEIL_GEO, m.lining);
    sheet.frustumCulled = lining.frustumCulled = false;
    // the outside is drawn first: it places both
    sheet.renderOrder = RENDER_ORDER.vfxMesh;
    lining.renderOrder = RENDER_ORDER.vfxMesh + 1;
    sheet.add(lining);
    this.last = fx.vfx.time;
    sheet.onBeforeRender = (): void => { try { this.frame(); } catch { this.dispose(); } };
    this.place();
    fx.scene.add(sheet);
  }

  private frame(): void {
    if (this.dead) return;
    const fx = this.fx, f = fx.sim.fighters.get(this.id);
    const now = fx.vfx.time;
    let dt = now - this.last;
    this.last = now;
    if (dt < 0) dt = 0; else if (dt > 0.25) dt = 0.25;
    const up = f !== undefined && f.alive && f.guarding;
    this.k = up ? Math.min(1, this.k + dt / 0.11) : Math.max(0, this.k - dt / 0.18);
    if (!f || (!up && this.k <= 0)) { this.dispose(); return; }
    if (up && this.k >= 1 && !this.landed) {
      // it reaches its length all at once: heavy
      this.landed = true;
      const mine = fx.viewId === this.id;
      const at = setV(tC, f.body.pos.x - Math.sin(f.body.yaw) * 0.5, f.body.pos.y + 0.1, f.body.pos.z - Math.cos(f.body.yaw) * 0.5);
      sfx(fx.audio, 'land.soft', mine ? null : at, 0.4, 0.6);
      if (!mine) puff(fx.vfx, SMOKE, at, 0.3, undefined, 0.45);
    }
    this.sway = Math.max(0, this.sway - dt * 5);
    this.place();
  }

  private place(): void {
    const fx = this.fx, f = fx.sim.fighters.get(this.id);
    if (!f) return;
    const b = f.body, s = (f.def.scale ?? 1) * f.mods.scale;
    const top = b.pos.y + b.height * VEIL_TOP;
    const length = Math.max(0.3, top - b.pos.y - 0.08);
    // falls faster the further it has fallen
    const drop = this.k * this.k;
    const r = fx.viewId === this.id ? 1e-6 : VEIL_R * s * (1 + this.sway * 0.06);
    const sheet = this.sheet;
    sheet.position.set(b.pos.x, top, b.pos.z);
    sheet.rotation.set(0, b.yaw, 0);
    sheet.scale.set(r, length * (0.05 + 0.95 * drop), r);
    sheet.updateMatrixWorld(true);
  }

  /** A bolt flattens against it with a dull pat and slides off. */
  pat(pos: Vec3): void {
    if (this.dead) return;
    const fx = this.fx, vfx = fx.vfx, mine = fx.viewId === this.id;
    this.sway = 1;
    sfx(fx.audio, 'land.soft', mine ? null : pos, 0.55, 0.7);
    if (mine) return;
    const f = fx.sim.fighters.get(this.id);
    const n = unit(setV(tB, f ? pos.x - f.body.pos.x : 0, 0, f ? pos.z - f.body.pos.z : -1), tA, FORWARD);
    const at = setV(tC, pos.x + n.x * 0.04, pos.y, pos.z + n.z * 0.04);
    vfx.meshEffect({ geometry: vfx.geo.disc, material: PAT_P, position: at, direction: n, scale: [0.1, 0.34, 'outCubic'], alpha: [0.9, 0.8, 0], erode: [-0.1, 0.7], life: 0.5, velocity: SLIDE });
    paleRing(vfx, at, n, 0.1, 0.42, 0.3, true);
    puff(vfx, FLECKS, at, 0.6, undefined, fx.quality === 'low' ? 0.4 : 0.6);
  }

  dispose(): void {
    if (this.dead) return;
    this.dead = true;
    this.sheet.onBeforeRender = noFrame;
    this.sheet.removeFromParent();
  }
}

/** Runs once for each view of a match: follows the guard, for which there is no skin hook. Never throws. */
function watch(fx: FxCtx): void {
  try {
    const sim = fx.sim;
    const veils = new Map<number, LeadVeil>();
    const raise = (id: number): void => {
      const v = veils.get(id);
      if (!v || v.dead) veils.set(id, new LeadVeil(fx, id));
    };
    sim.events.on('guard', (e) => {
      if (e.f.def.id !== 'ansel') return;
      try {
        if (e.what === 'up') { raise(e.f.id); return; }
        const v = veils.get(e.f.id);
        if (v && !v.dead && e.what === 'block') v.pat(e.pos);
      } catch (err) {
        console.warn('[ansel skin] guard', err);
      }
    });
    sim.fighters.forEach((f) => { if (f.def.id === 'ansel' && f.alive && f.guarding) raise(f.id); });
  } catch (err) {
    console.warn('[ansel skin] guard watcher not installed', err);
  }
}
skinStart(watch);
skinOwnsGuard('ansel');
