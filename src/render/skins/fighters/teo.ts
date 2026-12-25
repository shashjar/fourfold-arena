// Teo Ferreira, "the Lamplighter": how his kit looks and sounds.
//
// Street-lamp fire: tight, quick, bright orange with a yellow-white core and almost no smoke, thrown from the
// fists in snare hits. Nothing of his is big or slow. What lingers is thin: lit knuckles, a burning line on the
// ground, a lamp on a pole.
//
// Some of his looks outlive any action (Kindling on the knuckles, Stoke, the planted lamp). Cue skins have no
// per-frame hook, so those are built from things that look after themselves: emitters and mesh effects that
// `follow` a `BodyPoint` and stop on a timer, and, in first person, a held `FistFire` that poses itself each
// time it is drawn.

import * as THREE from 'three';
import type { LoopHandle } from '../../../audio';
import { v3, type Vec3 } from '../../../core/math';
import { HitFlag, type Cue, type HitResult, type ISim, type Projectile, type RemoveReason, type Zone } from '../../../sim/types';
import { RENDER_ORDER } from '../../shared';
import {
  crescentGeometry, teardropGeometry,
  type Curve, type EffectParams, type LightHandle, type MeshEffectDef, type MeshEffectHandle, type ParticleDef, type ParticleEmitter,
  type RibbonHandle, type Vec3like, type Vfx,
} from '../../vfx';
import { skinAction, skinCue, skinHit, skinProjectile, skinStart, skinZone, type ActionEvent, type ActionView, type EntityView, type FxCtx } from '../api';
import { UP, fitToEye, flashAt, flatDir, puff, rand01, ring, setV, sfx, sfxLoop, stamp, unit } from '../util';

// ---------------------------------------------------------------------------
// Palette and materials
// ---------------------------------------------------------------------------

/** Yellow-white heart of his fire. */
const HOT = 0xfff3c4;
/** The lamp glass. */
const LAMP = 0xffd866;
const FLAME = 0xff7a1a;
const RED = 0xe0320a;
const SOOT = 0x2b2b33;

const FORWARD: Readonly<Vec3> = Object.freeze({ x: 0, y: 0, z: -1 });
const DOWN: Readonly<Vec3> = Object.freeze({ x: 0, y: -1, z: 0 });
const tA = v3(), tB = v3(), tC = v3(), tD = v3(), tE = v3();

/** A flame with a cut edge: yellow-white where it leaves its source, orange body, red where it tears. */
const FLAME_HARD: EffectParams = {
  element: 'fire', intensity: 1.9, opaque: 0.65, tile: [2, 1], scroll: [0.2, -2.8], softness: 0.08, erode: 0.18,
  heat: 1.5, heatMix: [0.55, 0, 0.8], heatBias: -0.12,
};
/** The same flame burning white-yellow (Stoke, the lamp). */
const FLAME_WHITE: EffectParams = { ...FLAME_HARD, intensity: 2.3, heatBias: 0.18 };
/** The bright kernel inside a bolt. */
const CORE_HOT: EffectParams = {
  element: 'fire', intensity: 2.8, opaque: 0.25, tile: [1, 1], scroll: [0, -2.4], softness: 0.15, erode: 0.02,
  heat: 2, heatMix: [0.3, 0, 0.5], heatBias: 0.45,
};
/** The ball of Spark Kick: a coal with white veins, not a white lamp. */
const BALL: EffectParams = {
  element: 'fire', intensity: 2.1, opaque: 0.7, tile: [2, 2], scroll: [0.7, -1.1], softness: 0.2, erode: -0.3,
  heat: 1.15, heatMix: [1, 0, 0], heatBias: -0.2,
};
/** A flat blade of flame (the hook's curl, the kick's crescent). */
const BLADE: EffectParams = {
  element: 'fire', intensity: 2.3, opaque: 0.4, tile: [3, 1], scroll: [0.8, -0.4], softness: 0.1, erode: 0.08,
  heat: 1.8, heatMix: [0.7, 0, 0.45], heatBias: 0.02,
};
/** A tall tongue ripped up from the ground: streaked, torn at the top, hot only in its veins. */
const PILLAR: EffectParams = {
  element: 'fire', intensity: 1.8, opaque: 0.55, tile: [3, 1.2], scroll: [0.25, -3.4], softness: 0.1, erode: 0.2,
  heat: 1.3, heatMix: [0.95, 0, 0.3], heatBias: -0.14,
};
const LAMP_GLASS: EffectParams = { color: LAMP, intensity: 3.4, tile: [1, 1], scroll: [0, -0.3], softness: 0.5, erode: -0.4, fresnel: 0.4 };
const LAMP_HALO: EffectParams = { color: LAMP, intensity: 1.1, alpha: 0.5, tile: [1, 1], scroll: [0, 0], softness: 0.5, erode: -0.4, fresnel: 2.2 };
const LAMP_LINE: EffectParams = {
  color: LAMP, intensity: 1.9, tile: [1, 14], scroll: [0, -2.2], softness: 0.45, erode: -0.1, heat: 1, heatBias: 0.6,
  tubeRadius: [0.04, 0.025], tubeTaper: [0.01, 0.06],
};
const POLE_WOOD: EffectParams = { color: 0x7a5c3c, solid: true, lit: 1, intensity: 1, tile: [1, 1], scroll: [0, 0], softness: 0.02, erode: -1, heat: 0, heatBias: 0.75 };
const POLE_IRON: EffectParams = { ...POLE_WOOD, color: 0x3a3a44 };
/** The flare of a Turn: a thin bright edge at its reach, nothing in the middle, so the man inside it is not blinded. */
const FLARE_SHELL: EffectParams = {
  element: 'fire', intensity: 1.5, alpha: 0.7, rim: 4.5, tile: [6, 3], scroll: [0.4, -1.6], softness: 0.2, erode: 0.05,
  heat: 2, heatBias: 0.35,
};

// ---------------------------------------------------------------------------
// Particles (compiled once per object: keep them at module scope)
// ---------------------------------------------------------------------------

/** A small, quick lick of flame that is gone before it can turn to smoke. */
const WICK_FLAME: ParticleDef = {
  shape: 'smoke', count: 5, rate: 30, dir: UP, spread: 0.3, speed: [0.5, 1.3], life: [0.16, 0.3], jitter: 0.02,
  size: [0.07, 0.12], sizeEnd: 0.25, sizeCurve: 1.3, drag: 1, gravity: -0.6, spin: [1, 3],
  color: 0xffe9a0, colorMid: FLAME, colorEnd: RED, colorMidAt: 0.35, intensity: 2.2, intensityEnd: 1.0,
  opaque: 0.4, opaqueEnd: 0.1, fadeIn: 0.05, fadeOut: 0.4, variance: 0.2,
};
/** Hard little sparks thrown along a blow: the snare hit. */
const SNAP_SPARKS: ParticleDef = {
  shape: 'spark', count: 9, rate: 40, spread: 0.5, speed: [5, 13], life: [0.1, 0.24], size: [0.02, 0.035], stretch: 0.03,
  drag: 2.5, gravity: 0.5, color: HOT, colorMid: LAMP, colorEnd: FLAME, colorMidAt: 0.3, intensity: 6, intensityEnd: 2,
  fadeIn: 0.01, fadeOut: 0.4, variance: 0.3,
};
/** Sparks that climb off a burning fist. */
const FIST_SPARKS: ParticleDef = {
  shape: 'spark', count: 4, rate: 12, dir: UP, spread: 0.5, speed: [0.5, 1.5], life: [0.25, 0.5], size: [0.012, 0.02], stretch: 0.04,
  drag: 1.2, gravity: -0.25, turbulence: 0.05, turbulenceFreq: 3, color: HOT, colorMid: LAMP, colorEnd: FLAME, intensity: 5,
  intensityEnd: 2, fadeIn: 0.02, fadeOut: 0.5,
};
/** What a bolt sheds in flight. */
const TRAIL_SPARKS: ParticleDef = {
  shape: 'spark', count: 6, rate: 60, spread: Math.PI, speed: [0.4, 2.2], life: [0.12, 0.3], size: [0.018, 0.03], stretch: 0.03,
  drag: 2, gravity: 0.4, inherit: 1, color: HOT, colorMid: FLAME, colorEnd: RED, colorMidAt: 0.4, intensity: 5, intensityEnd: 1.5,
  fadeIn: 0.01, fadeOut: 0.5, variance: 0.3,
};
/** Heel jets: a tight streak that is left behind. */
const JET_FLAME: ParticleDef = {
  shape: 'smoke', count: 6, rate: 200, spread: 0.12, speed: [2, 5], life: [0.12, 0.24], jitter: 0.015,
  size: [0.16, 0.24], sizeEnd: 0.3, sizeCurve: 1.2, drag: 3, inherit: 0, spin: [1, 3],
  color: 0xffd27a, colorMid: FLAME, colorEnd: RED, colorMidAt: 0.25, intensity: 1.9, intensityEnd: 0.9,
  opaque: 0.5, opaqueEnd: 0.1, fadeIn: 0.02, fadeOut: 0.45,
};
/** White magnesium stars. */
const FLARE_STARS: ParticleDef = {
  shape: 'star', count: 22, spread: Math.PI, speed: [3, 9], life: [0.18, 0.42], offset: [0.3, 1.2],
  size: [0.1, 0.22], sizeEnd: 0.3, drag: 4, rotation: [0, 0.8], color: 0xffffff, colorMid: HOT, colorEnd: FLAME, colorMidAt: 0.4,
  intensity: 5, intensityEnd: 1.5, fadeIn: 0.02, fadeOut: 0.5, variance: 0.3,
};
/** White needles thrown straight out from a flare. */
const FLARE_NEEDLES: ParticleDef = {
  shape: 'spark', count: 26, spread: Math.PI, speed: [9, 17], life: [0.12, 0.2], offset: [0.2, 0.5],
  size: [0.025, 0.04], stretch: 0.05, drag: 3, color: 0xffffff, colorMid: HOT, colorEnd: LAMP, colorMidAt: 0.5,
  intensity: 7, intensityEnd: 2, fadeIn: 0.01, fadeOut: 0.4, variance: 0.3,
};
/** Motes of lamplight drifting up from the lamp and its line. */
const LAMP_MOTES: ParticleDef = {
  shape: 'soft', count: 8, rate: 9, dir: UP, spread: 0.8, speed: [0.2, 0.8], life: [0.8, 1.6], jitter: 0.12,
  size: [0.03, 0.06], sizeEnd: 0.4, drag: 0.8, gravity: -0.1, turbulence: 0.2, turbulenceFreq: 1.2,
  color: 0xffffff, colorMid: LAMP, colorEnd: FLAME, colorMidAt: 0.3, intensity: 4.5, intensityEnd: 1.5, fadeIn: 0.08, fadeOut: 0.5,
};
/** Sparks ripped upward by the uppercut. */
const UP_SPARKS: ParticleDef = {
  shape: 'spark', count: 12, dir: UP, spread: 0.45, speed: [5, 11], life: [0.25, 0.55], size: [0.025, 0.045], stretch: 0.035,
  drag: 1.2, gravity: 1.1, jitter: 0.25, color: HOT, colorMid: FLAME, colorEnd: RED, colorMidAt: 0.35, intensity: 5.5, intensityEnd: 2,
  fadeIn: 0.01, fadeOut: 0.4, variance: 0.3,
};
/** The one puff of smoke he ever makes: a lamp going out. */
const GUTTER: ParticleDef = {
  shape: 'smoke', count: 4, dir: UP, spread: 0.5, speed: [0.3, 0.9], life: [0.7, 1.3], jitter: 0.05,
  size: [0.14, 0.24], sizeEnd: 2.2, sizeCurve: 0.6, drag: 1.5, gravity: -0.15, wind: 0.5, spin: [0.2, 0.7],
  color: 0x6a6460, colorEnd: 0x4a4648, alpha: 0.45, opaque: 1, lit: 1, fadeIn: 0.1, fadeOut: 0.6,
};

// ---------------------------------------------------------------------------
// Geometry of his own
// ---------------------------------------------------------------------------

/**
 * A tongue of flame that stands on its base: origin at the foot, one unit tall along +Y, one unit of radius at
 * its widest. Variants sample different patches of noise, so neighbouring tongues never lick in step.
 */
function tongueGeometry(variant: number): THREE.BufferGeometry {
  const g = teardropGeometry(2.4, 8, 10);
  g.rotateX(Math.PI / 2);
  g.translate(0, 1, 0);
  g.scale(1, 1 / 3.4, 1);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + variant * 0.37, uv.getY(i) + variant * 0.61);
  g.computeBoundingSphere();
  return g;
}
const TONGUES: readonly THREE.BufferGeometry[] = [tongueGeometry(0), tongueGeometry(1), tongueGeometry(2), tongueGeometry(3), tongueGeometry(4)];
/** The kick's fat crescent. */
const KICK_BLADE = crescentGeometry(2.0, 0.62, 20);
/** The uppercut's fan: the kit's cone is 0.55 rad either side of the aim. */
const FAN_HALF = 0.55;
/** A lance: a needle with a very long tail. */
const LANCE = teardropGeometry(6, 8, 12);

// ---------------------------------------------------------------------------
// What is remembered about each Teo
// ---------------------------------------------------------------------------

const P_HAND_L = 0, P_HAND_R = 1, P_CHEST = 2, P_FEET = 3;

/**
 * A point on a fighter's body that effects can `follow`: it looks the body up when it is read (once per frame of the
 * effects clock), so it needs nobody to move it. When the fighter is gone it stays where it last was.
 */
class BodyPoint implements Vec3like {
  private readonly p: Vec3 = v3();
  private stamp = NaN;

  /** `up` is in world metres; `fwd` and `right` turn with the body. */
  constructor(private readonly st: TeoState, private readonly part: number, private readonly up = 0, private readonly fwd = 0, private readonly right = 0) {}

  read(): Vec3 {
    const fx = this.st.fx, now = fx.vfx.time;
    if (now === this.stamp) return this.p;
    this.stamp = now;
    const f = fx.sim.fighters.get(this.st.id);
    if (!f) return this.p;
    const p = this.p;
    if (this.part === P_CHEST) fx.chest(f.id, p);
    else if (this.part === P_FEET) fx.feet(f.id, p);
    else fx.hand(f.id, this.part === P_HAND_L ? -1 : 1, p);
    p.y += this.up;
    if (this.fwd !== 0 || this.right !== 0) {
      const s = Math.sin(f.body.yaw), c = Math.cos(f.body.yaw);
      p.x += -s * this.fwd + c * this.right;
      p.z += -c * this.fwd - s * this.right;
    }
    return p;
  }

  get x(): number { return this.read().x; }
  get y(): number { return this.read().y; }
  get z(): number { return this.read().z; }
}

interface StokeFx { em: ParticleEmitter[]; glass: MeshEffectHandle | null; light: LightHandle | null }
interface MileFx { parts: MeshEffectHandle[]; light: LightHandle; motes: ParticleEmitter; lamp: Vec3 }

interface TeoState {
  readonly id: number;
  fx: FxCtx;
  /** Kindling, as last heard from the `teo.stacks` cue. */
  stacks: number;
  /** Session time until which Stoke burns / the lamp of Lamplight Mile is lit. */
  stokeUntil: number;
  mileUntil: number;
  /** Charge of the Flare Up that was just let go (its fan is drawn by the cue that follows). */
  charge: number;
  /** First person: the fire on each fist [left, right], and whether it is in the hand right now. */
  fists: [FistFire | null, FistFire | null];
  /** Seen from outside: flames and sparks on each fist. */
  flames: [ParticleEmitter | null, ParticleEmitter | null];
  sparks: [ParticleEmitter | null, ParticleEmitter | null];
  hands: [BodyPoint, BodyPoint];
  chest: BodyPoint;
  feet: BodyPoint;
  stoke: StokeFx | null;
  mile: MileFx | null;
  /** The pilot light of his guard: in his own hand (first person), and as others see it. */
  pilotHeld: PilotLight | null;
  pilot: MeshEffectHandle[] | null;
}

const troupes = new WeakMap<ISim, Map<number, TeoState>>();

function stateOf(fx: FxCtx, id: number): TeoState {
  let all = troupes.get(fx.sim);
  if (!all) { all = new Map(); troupes.set(fx.sim, all); }
  let st = all.get(id);
  if (!st) {
    const s = { id, fx, stacks: 0, stokeUntil: 0, mileUntil: 0, charge: 0.5, fists: [null, null], flames: [null, null], sparks: [null, null], stoke: null, mile: null, pilotHeld: null, pilot: null } as unknown as TeoState;
    s.hands = [new BodyPoint(s, P_HAND_L), new BodyPoint(s, P_HAND_R)];
    s.chest = new BodyPoint(s, P_CHEST);
    s.feet = new BodyPoint(s, P_FEET, 0.12);
    st = s;
    all.set(id, st);
  }
  st.fx = fx;
  return st;
}

// ---------------------------------------------------------------------------
// Fire on the fists, first person
// ---------------------------------------------------------------------------

interface FistMats { flame: THREE.Material; white: THREE.Material }
const fistMats = new WeakMap<Vfx, FistMats>();
function fistMaterials(vfx: Vfx): FistMats {
  let m = fistMats.get(vfx);
  if (!m) {
    m = { flame: vfx.effectMaterial(FLAME_HARD), white: vfx.effectMaterial(FLAME_WHITE) };
    // drawn with the arms: sorted against the fingers, never written into their depth
    m.flame.depthWrite = false;
    m.white.depthWrite = false;
    fistMats.set(vfx, m);
  }
  return m;
}

/** Half-width and half-height of a fist as the hand sees it, metres: the crown of a charged blow stands on this outline. */
const FIST_RX = 0.06, FIST_RY = 0.08;
/** How far beyond the palm the crown stands: the fist hides whatever of it is behind it. */
const FIST_BEHIND = 0.035;
const KNUCKLES = 4;
/**
 * His knuckle studs as the first-person arms model them, in the palm's own space for a hand of scale 1: a row
 * across the back of the hand at the knuckle line. [x of each stud], then the y and z of their centres.
 */
const STUD_X = [-0.036, -0.012, 0.012, 0.036];
const STUD_Y = 0.024, STUD_Z = -0.096;
/** Where the arms put a held thing, in the palm's space: how the palm's joint is recognised. */
const HELD_Y = -0.02, HELD_Z = -0.07;
/** The crown that gathers for a charged blow: the last two sit low, beside the wrist, and only light late. */
const CROWN_AT = [-0.52, 0.52, -1.3, 1.3, -2.05, 2.05];
const CROWN_FROM = [0, 0, 0.12, 0.12, 0.45, 0.45];
/** Where the same tongues stand, side to side, when the fist is out of sight and they rise over the edge of the view. */
const CROWN_ROW = [-0.02, 0.022, -0.064, 0.066, -0.108, 0.11];
const palmToEye = new THREE.Matrix4(), eyeToPalm = new THREE.Matrix4();
const studAt = new THREE.Vector3();

/**
 * One fist's fire in first person: a few separate tongues, each with a bright foot, licking at its own pace.
 * `lit` knuckles burn for Kindling, one tongue standing on each stud; `charge` raises a crown round the fist.
 * It poses itself whenever it is about to be drawn, from the effects clock, so nobody has to update it.
 */
class FistFire extends THREE.Group {
  /** 0–1: the crown of a charged blow. */
  charge = 0;
  /** The crown burns white (the lamp in his hand). */
  lamp = false;
  private lit = 0;
  private litAt = -10;
  private readonly knuckle: THREE.Mesh[] = [];
  private readonly crown: THREE.Mesh[] = [];
  private readonly mats: FistMats;
  /** The palm's joint in the first-person arms, when it can be recognised, and the size of the hand. */
  private palm: THREE.Object3D | null = null;
  private handScale = 1;
  private lookedAt = -10;
  /** The row lights from the end nearer the eye: true when that is the last stud. */
  private fromLast = false;

  constructor(private readonly st: TeoState, private readonly side: -1 | 1) {
    super();
    this.mats = fistMaterials(st.fx.vfx);
    for (let i = 0; i < KNUCKLES; i++) this.knuckle.push(this.tongue(i));
    for (let i = 0; i < CROWN_AT.length; i++) this.crown.push(this.tongue(i + 2));
  }

  private tongue(variant: number): THREE.Mesh {
    const m = new THREE.Mesh(TONGUES[variant % TONGUES.length], this.mats.flame);
    m.renderOrder = RENDER_ORDER.firstPerson + 2;
    m.frustumCulled = false;
    m.visible = false;
    this.add(m);
    return m;
  }

  setLit(n: number): void {
    if (n > this.lit) this.litAt = this.st.fx.vfx.time;
    this.lit = n;
  }

  override updateMatrixWorld(force?: boolean): void {
    this.pose();
    super.updateMatrixWorld(force);
  }

  /**
   * True when `j` is the joint this fire is held at: the arms put a held thing at a known point of the palm, so the
   * palm is the one joint that sees this fire exactly there. Leaves `palmToEye` set for it.
   */
  private holds(j: THREE.Object3D): boolean {
    const rig = j.parent;
    if (!rig || rig.parent !== this.parent) return false;
    palmToEye.multiplyMatrices(rig.matrix, j.matrix);
    studAt.copy(this.position).applyMatrix4(eyeToPalm.copy(palmToEye).invert());
    if (!(studAt.z < -0.03) || Math.abs(studAt.x) > 0.004 || Math.abs(studAt.y / studAt.z - HELD_Y / HELD_Z) > 0.03) return false;
    this.handScale = studAt.z / HELD_Z;
    return true;
  }

  /** Find the palm this fire rides on (the held thing is only given its position, and a fist turns as it punches). */
  private findPalm(t: number): boolean {
    if (this.palm && this.holds(this.palm)) return true;
    this.palm = null;
    if (!this.parent || Math.abs(t - this.lookedAt) < 0.5) return false;
    this.lookedAt = t;
    const groups = this.parent.children;
    for (let g = 0; g < groups.length; g++) {
      const joints = groups[g].children;
      if (groups[g] === this || joints.length < 4) continue;
      for (let j = 0; j < joints.length; j++) {
        if (this.holds(joints[j])) { this.palm = joints[j]; return true; }
      }
    }
    return false;
  }

  private pose(): void {
    const st = this.st, t = st.fx.vfx.time;
    const stoked = st.stokeUntil > st.fx.time;
    const mats = this.mats, side = this.side;
    const ph = side * 1.7;
    const full = this.lit >= 5;
    const onPalm = (this.lit > 0 || stoked) && this.findPalm(t);
    const hs = this.handScale;
    if (onPalm) {
      // light the row from whichever end is nearer the eye (and do not swap ends over a hair's difference)
      const e = palmToEye.elements;
      const dz = e[2] * (STUD_X[KNUCKLES - 1] - STUD_X[0]) * hs;
      if (this.fromLast ? dz < -0.012 : dz > 0.012) this.fromLast = !this.fromLast;
    }
    for (let i = 0; i < KNUCKLES; i++) {
      const m = this.knuckle[i];
      const order = this.fromLast ? KNUCKLES - 1 - i : i;
      const on = order < this.lit || stoked;
      m.visible = on;
      if (!on) continue;
      let h = 0.05 * (1 + 0.2 * Math.sin(t * 19 + i * 2.3 + ph) + 0.1 * Math.sin(t * 37 + i * 1.1));
      if (stoked) h *= 1.35;
      if (full) h *= 1.3;
      // the knuckle that has just caught flares up and settles
      if (order === Math.min(this.lit, KNUCKLES) - 1) h *= 1 + 0.8 * Math.exp(-Math.max(0, t - this.litAt) * 9);
      m.material = stoked ? mats.white : mats.flame;
      if (onPalm) {
        // standing on top of its stud as the eye sees it, however the fist has turned
        studAt.set(STUD_X[i] * hs, STUD_Y * hs, STUD_Z * hs).applyMatrix4(palmToEye);
        m.position.set(studAt.x - this.position.x, studAt.y - this.position.y + 0.007 * hs, studAt.z - this.position.z);
      } else {
        // (arms it does not know: where the studs are in his guard)
        const k = i / (KNUCKLES - 1);
        m.position.set(side * (0.056 + 0.014 * k), 0.064 - 0.03 * k, 0.049 - 0.104 * k);
      }
      const w = (stoked ? 0.0135 : 0.0115) * (full ? 1.15 : 1);
      m.rotation.z = -side * 0.1 + 0.1 * Math.sin(t * 11 + i * 1.9 + ph);
      m.scale.set(w, h, w);
    }
    const c = this.charge;
    // a fist drawn back for the blow is below the picture: there the crown licks up over the bottom edge instead
    const cam = this.parent as THREE.PerspectiveCamera | null;
    const edge = (this.position.z - FIST_BEHIND) * (cam && cam.isPerspectiveCamera ? Math.tan((cam.fov * Math.PI) / 360) : 0.7) - 0.01;
    const sunk = this.position.y + FIST_RY < edge;
    for (let i = 0; i < this.crown.length; i++) {
      const m = this.crown[i];
      const k = c <= CROWN_FROM[i] ? 0 : Math.min(1, (c - CROWN_FROM[i]) / 0.25);
      m.visible = k > 0;
      if (k <= 0) continue;
      const beat = 1 + 0.16 * Math.sin(t * (15 + c * 14) + i * 2.9 + ph) + 0.08 * Math.sin(t * 41 + i);
      const rank = i >= 4 ? 0.7 : i >= 2 ? 0.85 : 1;
      const a = CROWN_AT[i] * side;
      m.material = this.lamp ? mats.white : mats.flame;
      if (sunk) {
        const w = 0.013 + 0.005 * c;
        m.position.set(CROWN_ROW[i], edge - this.position.y, -FIST_BEHIND);
        m.rotation.z = -CROWN_ROW[i] * 2.5 + 0.1 * Math.sin(t * 9 + i * 2.1);
        m.scale.set(w, (0.04 + 0.06 * c) * k * beat * rank, w * 0.7);
      } else {
        const w = 0.016 + 0.007 * c;
        m.position.set(Math.sin(a) * FIST_RX, Math.cos(a) * FIST_RY - 0.01, -FIST_BEHIND);
        // each tongue leans away from the fist and sways a little
        m.rotation.z = -a * 0.42 + 0.08 * Math.sin(t * 9 + i * 2.1);
        m.scale.set(w, (0.06 + 0.1 * c) * k * beat * rank, w * 0.7);
      }
    }
  }
}

/** Put the right fire on his fists for what is known about him now. `hold`: seconds the present stacks will last unaided. */
function dress(st: TeoState, hold = 0): void {
  const fx = st.fx, vfx = fx.vfx;
  const mine = fx.viewId === st.id && fx.sim.fighters.has(st.id);
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    // first person: the fire is held in the hand
    let fist = st.fists[i];
    const held = fist !== null && fist.parent !== null;
    if (fist) fist.setLit(st.stacks);
    if (mine && (st.stacks > 0 || st.stokeUntil > fx.time || (fist !== null && fist.charge > 0))) {
      if (!fist) { fist = st.fists[i] = new FistFire(st, side); fist.setLit(st.stacks); }
      if (!held) fx.fpHold(st.id, side, fist);
    } else if (fist && held) {
      fx.fpRelease(fist);
    }
    // seen from outside: small flames that follow the fist, renewed each time the count is heard again
    let e = st.flames[i];
    if (e && !e.active) e = st.flames[i] = null;
    if (!mine && st.stacks > 0) {
      if (!e) { e = st.flames[i] = vfx.emitter(WICK_FLAME, { scale: 0.85 }); e.follow = st.hands[i]; }
      e.rate = 7 + 5 * st.stacks;
      if (hold > 0) e.remaining = hold + 0.5;
    } else if (e) {
      e.stop();
      st.flames[i] = null;
    }
    // at five both fists trail sparks, whoever is looking
    let s = st.sparks[i];
    if (s && !s.active) s = st.sparks[i] = null;
    if (st.stacks >= 5) {
      if (!s) { s = st.sparks[i] = vfx.emitter(FIST_SPARKS, { scale: mine ? 0.8 : 1.6 }); s.follow = st.hands[i]; }
      s.rate = mine ? 14 : 22;
      if (hold > 0) s.remaining = hold + 0.5;
    } else if (s) {
      s.stop();
      st.sparks[i] = null;
    }
  }
}

skinCue('teo.stacks', (fx, cue) => {
  const st = stateOf(fx, cue.owner);
  const before = st.stacks;
  const n = st.stacks = Math.max(0, Math.min(5, Math.round(cue.scale)));
  dress(st, n > 0 ? Math.max(0.3, cue.dur) : 0);
  if (n <= before) return;
  // a knuckle catches: a dry tick that climbs with the count
  const mine = fx.viewId === st.id;
  sfx(fx.audio, 'amb.ember', mine ? null : cue.pos, mine ? 0.3 : 0.45, 1 + n * 0.14);
  if (n === 5) sfx(fx.audio, 'fire.cast.light', mine ? null : cue.pos, 0.3, 1.7);
  if (!mine && fx.sim.fighters.has(st.id)) {
    for (let i = 0; i < 2; i++) puff(fx.vfx, SNAP_SPARKS, st.hands[i].read(), n === 5 ? 0.7 : 0.45, undefined, n === 5 ? 1 : 0.5, UP);
  }
});

/** A blow of his landed: at five stacks no cue says so, but the flames are good for four more seconds. */
function landed(fx: FxCtx, res: HitResult): void {
  if (res.attacker < 0 || !(res.damage > 0)) return;
  if (res.flags & (HitFlag.Blocked | HitFlag.Turned | HitFlag.Dodged | HitFlag.Immune | HitFlag.World)) return;
  const all = troupes.get(fx.sim);
  const st = all ? all.get(res.attacker) : undefined;
  if (!st || st.stacks < 5) return;
  st.fx = fx;
  dress(st, 4);
}

// ---------------------------------------------------------------------------
// Bolts
// ---------------------------------------------------------------------------

const DART_CORE: Readonly<Vec3> = Object.freeze({ x: 1, y: 1, z: 1.9 });
const DART_SHELL: Readonly<Vec3> = Object.freeze({ x: 1, y: 1, z: 1.5 });
const BLADE_FAT: Readonly<Vec3> = Object.freeze({ x: 1.15, y: 1, z: 1 });
const LANCE_SHAPE: Readonly<Vec3> = Object.freeze({ x: 1, y: 1, z: 2.4 });

/** How a bolt of his ends, for whatever reason it ended. `size` 1 = a jab. */
function boltEnding(fx: FxCtx, reason: RemoveReason, pos: Vec3, normal: Vec3 | null, dir: Vec3, r: number, size: number): void {
  const vfx = fx.vfx;
  const back = setV(tA, -dir.x, -dir.y, -dir.z);
  switch (reason) {
    case 'world': {
      const n = normal ?? back;
      vfx.impact('fire', pos, n, fitToEye(pos, 0.8 * size, 0.35, 0.08));
      puff(vfx, SNAP_SPARKS, pos, fitToEye(pos, size, 0.5, 0.2), undefined, 1, n);
      sfx(fx.audio, 'fire.impact.light', pos, 0.6 * Math.min(1.3, size), 1.3 - 0.15 * size);
      if (n.y > 0.45 || pos.y - fx.ground(pos.x, pos.z) < 0.4) stamp(vfx, 'scorch', pos, Math.max(0.35, r * 2.2), 6);
      break;
    }
    case 'hit':
      // the hit itself draws the impact at the hit point: here only the bolt bursting
      flashAt(vfx, pos, r * 2.2, HOT, 0.07, false);
      puff(vfx, SNAP_SPARKS, pos, fitToEye(pos, size, 0.5, 0.2), undefined, 0.8, back);
      break;
    case 'turned':
      flashAt(vfx, pos, r * 2.5, 0xffffff, 0.1, false);
      ring(vfx, pos, fitToEye(pos, r * 5, 0.8, 0.2), HOT, 0.25, 3, 0, back);
      break;
    case 'destroyed':
    case 'reaction':
      puff(vfx, GUTTER, pos, 0.7 * size, undefined, 0.5);
      puff(vfx, SNAP_SPARKS, pos, 0.7 * size, undefined, 0.5);
      break;
    case 'expire':
      // out of reach: it gutters, a lick and two sparks carried on
      puff(vfx, WICK_FLAME, pos, 1.3 * size, undefined, 0.8, dir, setV(tB, dir.x * 5, dir.y * 5, dir.z * 5));
      puff(vfx, TRAIL_SPARKS, pos, size, undefined, 0.5, dir, tB);
      break;
    default:
      break;
  }
}

const GROW = 0.08;

/** A beat of Wick Jabs in flight: 0 a jab's dart, 1 the hook's curling blade, 2 the kick's fat crescent. */
class WickBolt implements EntityView<Projectile> {
  private readonly core: MeshEffectHandle;
  private readonly shell: MeshEffectHandle;
  private readonly blade: MeshEffectHandle | null;
  private readonly trail: RibbonHandle;
  private readonly em: ParticleEmitter;
  private readonly light: LightHandle | null;
  private readonly dir: Vec3 = v3(0, 0, -1);
  private readonly at: Vec3 = v3();
  private readonly r: number;
  private readonly bladeSize: number;
  private grown = 0;

  constructor(private readonly fx: FxCtx, p: Projectile, private readonly kind: 0 | 1 | 2) {
    const vfx = fx.vfx;
    const r = this.r = Math.max(0.16, p.radius);
    unit(p.vel, this.dir, FORWARD);
    this.core = vfx.meshEffect({ geometry: vfx.geo.teardrop, material: CORE_HOT, position: p.pos, direction: this.dir, shape: DART_CORE, life: Infinity, intro: 0.04 });
    this.shell = vfx.meshEffect({
      geometry: vfx.geo.teardrop, material: FLAME_HARD, position: p.pos, direction: this.dir, shape: DART_SHELL,
      roll: rand01(p.id, 3) * 6.283, spin: 5, life: Infinity, intro: 0.04,
    });
    // the hook curls (a tilted blade that rolls as it flies); the kick is a wide flat crescent
    this.bladeSize = kind === 1 ? r * 1.15 : r * 1.3;
    this.blade = kind === 0 ? null : vfx.meshEffect({
      geometry: kind === 1 ? vfx.geo.crescent : KICK_BLADE, material: BLADE, position: p.pos, direction: this.dir,
      shape: kind === 2 ? BLADE_FAT : undefined, roll: kind === 1 ? 0.9 : 0.5, spin: kind === 1 ? 9 : 0, life: Infinity, intro: 0.04,
    });
    this.trail = vfx.ribbon({ width: r * (kind === 2 ? 1.3 : 0.9), life: 0.07, color: FLAME, coreColor: HOT, intensity: 2.2, softness: 0.12, erode: [0.1, 1] });
    this.em = vfx.emitter(TRAIL_SPARKS, { scale: 0.8 + kind * 0.2 });
    this.em.rate = 0;
    this.em.position.set(p.pos.x, p.pos.y, p.pos.z);
    // only the kick is worth a light: jabs come four a second
    this.light = kind === 2 ? vfx.light({ pos: p.pos, color: 0xff9a3c, intensity: 0.01, distance: 6, life: Infinity, decay: 0, flicker: 0.3 }) : null;
    this.size(0);
  }

  private size(g: number): void {
    // it leaves the fist small and is full size two metres out
    const k = 0.35 + 0.65 * g * g;
    const r = this.r * k * (this.kind === 0 ? 1 : 0.8);
    this.core.setScale(r * 0.42);
    this.shell.setScale(r * 0.72);
    this.blade?.setScale(this.bladeSize * k);
    this.em.rate = (40 + this.kind * 15) * g;
    this.light?.setIntensity(22 * g * g);
  }

  update(_dt: number, p: Projectile): void {
    const pos = p.pos, d = unit(p.vel, this.dir, this.dir);
    this.core.setPosition(pos);
    this.core.setDirection(d);
    this.shell.setPosition(pos);
    this.shell.setDirection(d);
    if (this.blade) {
      // a crescent's edge is one unit ahead of its centre: draw it back so the edge leads the bolt
      const b = this.bladeSize * 0.8;
      this.blade.setPosition(setV(this.at, pos.x - d.x * b, pos.y - d.y * b, pos.z - d.z * b));
      this.blade.setDirection(d);
    }
    if (this.grown >= 1) this.trail.push(pos);
    this.em.position.set(pos.x, pos.y, pos.z);
    this.em.velocity.set(p.vel.x * 0.2, p.vel.y * 0.2, p.vel.z * 0.2);
    this.light?.setPosition(pos);
    if (this.grown < 1) {
      this.grown = Math.min(1, (this.fx.time - p.born) / GROW);
      this.size(this.grown);
    }
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    const fade = reason === 'expire' || reason === 'cancel' ? 0.14 : 0.06;
    this.core.stop(fade);
    this.shell.stop(fade);
    this.blade?.stop(fade);
    this.trail.end();
    this.em.stop();
    this.light?.stop(0.12);
    boltEnding(this.fx, reason, pos, normal, this.dir, this.r, 1 + this.kind * 0.25);
  }
}

skinProjectile('teo.wickJabs', (fx, p) => new WickBolt(fx, p, 0));
skinProjectile('teo.wickHook', (fx, p) => new WickBolt(fx, p, 1));
skinProjectile('teo.wickKick', (fx, p) => new WickBolt(fx, p, 2));

/** Spark Kick: a spinning ball of fire the size of a football with a short tail of sparks. */
class SparkBall implements EntityView<Projectile> {
  private readonly core: MeshEffectHandle;
  private readonly shell: MeshEffectHandle;
  private readonly spin: MeshEffectHandle | null;
  private readonly trail: RibbonHandle;
  private readonly em: ParticleEmitter;
  private readonly light: LightHandle;
  private readonly loop: LoopHandle;
  private readonly dir: Vec3 = v3(0, 0, -1);
  private readonly r: number;
  private grown = 0;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    const r = this.r = Math.max(0.2, p.radius);
    unit(p.vel, this.dir, FORWARD);
    this.core = vfx.meshEffect({ geometry: vfx.geo.blob, material: BALL, position: p.pos, direction: this.dir, spin: 14, life: Infinity, intro: 0.05 });
    this.shell = vfx.meshEffect({ geometry: vfx.geo.teardrop, material: FLAME_HARD, position: p.pos, direction: this.dir, spin: -9, life: Infinity, intro: 0.05 });
    // three bright bands whirling round it say "spinning" from any side
    this.spin = fx.quality === 'low' ? null : vfx.meshEffect({
      geometry: vfx.geo.swirl, material: { element: 'fire', intensity: 2.4, opaque: 0.3, tile: [2, 1], scroll: [-2.4, 0], softness: 0.2, erode: -0.1, heat: 1.6, heatBias: 0.25, maskPower: 0.6 },
      position: p.pos, direction: this.dir, spin: 22, life: Infinity, intro: 0.05,
    });
    this.trail = vfx.ribbon({ width: r * 1.1, life: 0.09, color: FLAME, coreColor: HOT, intensity: 2.4, softness: 0.12, erode: [0.1, 1] });
    this.em = vfx.emitter(TRAIL_SPARKS, { scale: 1.2 });
    this.em.rate = 0;
    this.em.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.light = vfx.light({ pos: p.pos, color: 0xff9a3c, intensity: 0.01, distance: 7, life: Infinity, decay: 0, flicker: 0.35 });
    this.loop = sfxLoop(fx.audio, 'fire.travel', p.pos, 0.5, 1.35);
    this.size(0);
  }

  private size(g: number): void {
    const k = 0.3 + 0.7 * g * g;
    this.core.setScale(this.r * 0.62 * k);
    this.shell.setScale(this.r * 1.0 * k);
    this.spin?.setScale(this.r * 1.2 * k);
    this.em.rate = 95 * g;
    this.light.setIntensity(30 * g * g);
  }

  update(_dt: number, p: Projectile): void {
    const pos = p.pos, d = unit(p.vel, this.dir, this.dir);
    this.core.setPosition(pos);
    this.core.setDirection(d);
    this.shell.setPosition(pos);
    this.shell.setDirection(d);
    if (this.spin) { this.spin.setPosition(pos); this.spin.setDirection(d); }
    if (this.grown >= 1) this.trail.push(pos);
    this.em.position.set(pos.x, pos.y, pos.z);
    this.em.velocity.set(p.vel.x * 0.25, p.vel.y * 0.25, p.vel.z * 0.25);
    this.light.setPosition(pos);
    this.loop.setPos(pos);
    if (this.grown < 1) {
      this.grown = Math.min(1, (this.fx.time - p.born) / 0.12);
      this.size(this.grown);
    }
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    const fade = reason === 'expire' || reason === 'cancel' ? 0.18 : 0.07;
    this.core.stop(fade);
    this.shell.stop(fade);
    this.spin?.stop(fade);
    this.trail.end();
    this.em.stop();
    this.light.stop(0.15);
    this.loop.stop(0.06);
    if (reason === 'hit' || reason === 'world') {
      // a small round burst: a pop, not a boom
      const vfx = this.fx.vfx;
      const n = normal ?? setV(tC, -this.dir.x, -this.dir.y, -this.dir.z);
      ring(vfx, pos, fitToEye(pos, 0.9, 0.5, 0.15), FLAME, 0.22, 2.6, 0, n, 0.5);
      puff(vfx, SNAP_SPARKS, pos, fitToEye(pos, 1.5, 0.5, 0.2), undefined, 1.6, n, undefined);
      puff(vfx, WICK_FLAME, pos, fitToEye(pos, 2.2, 0.6, 0.2), undefined, 1.4, n);
    }
    boltEnding(this.fx, reason, pos, normal, this.dir, this.r, 1.5);
  }
}
skinProjectile('teo.sparkKick', (fx, p) => new SparkBall(fx, p));

/** The lance of Lamplight Mile: long, thin, yellow-white, with a ring of struck glass under each one. */
class Lance implements EntityView<Projectile> {
  private readonly core: MeshEffectHandle;
  private readonly shell: MeshEffectHandle | null;
  private readonly trail: RibbonHandle;
  private readonly em: ParticleEmitter;
  private readonly light: LightHandle;
  private readonly dir: Vec3 = v3(0, 0, -1);
  private readonly r: number;
  private grown = 0;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    const r = this.r = Math.max(0.2, p.radius);
    unit(p.vel, this.dir, FORWARD);
    this.core = vfx.meshEffect({
      geometry: LANCE, material: { color: 0xfff6d8, intensity: 3.2, tile: [1, 2], scroll: [0, -3], softness: 0.3, erode: -0.1, heat: 1, heatBias: 0.6 },
      position: p.pos, direction: this.dir, shape: LANCE_SHAPE, life: Infinity, intro: 0.04,
    });
    this.shell = fx.quality === 'low' ? null : vfx.meshEffect({
      geometry: LANCE, material: FLAME_WHITE, position: p.pos, direction: this.dir, shape: LANCE_SHAPE, spin: 7, life: Infinity, intro: 0.04,
    });
    this.trail = vfx.ribbon({ width: r * 0.8, life: 0.11, color: LAMP, coreColor: 0xffffff, intensity: 2.8, core: 0.25, edgePower: 2.4, softness: 0.15, erode: [0, 1] });
    this.em = vfx.emitter(TRAIL_SPARKS, { scale: 1, tint: 0xfff0c0 });
    this.em.rate = 0;
    this.em.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.light = vfx.light({ pos: p.pos, color: LAMP, intensity: 0.01, distance: 8, life: Infinity, decay: 0, flicker: 0.15 });
    // the glass rings under every punch
    const own = p.owner === fx.viewId;
    sfx(fx.audio, 'foot.bronze', own ? null : p.pos, own ? 0.4 : 0.55, 2.3 + 0.25 * rand01(p.id, 5));
    this.size(0);
  }

  private size(g: number): void {
    const k = 0.3 + 0.7 * g * g;
    this.core.setScale(this.r * 0.22 * k);
    this.shell?.setScale(this.r * 0.4 * k);
    this.em.rate = 55 * g;
    this.light.setIntensity(34 * g * g);
  }

  update(_dt: number, p: Projectile): void {
    const pos = p.pos, d = unit(p.vel, this.dir, this.dir);
    this.core.setPosition(pos);
    this.core.setDirection(d);
    if (this.shell) { this.shell.setPosition(pos); this.shell.setDirection(d); }
    if (this.grown >= 1) this.trail.push(pos);
    this.em.position.set(pos.x, pos.y, pos.z);
    this.em.velocity.set(p.vel.x * 0.15, p.vel.y * 0.15, p.vel.z * 0.15);
    this.light.setPosition(pos);
    if (this.grown < 1) {
      this.grown = Math.min(1, (this.fx.time - p.born) / 0.07);
      this.size(this.grown);
    }
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    const fade = reason === 'expire' || reason === 'cancel' ? 0.16 : 0.06;
    this.core.stop(fade);
    this.shell?.stop(fade);
    this.trail.end();
    this.em.stop();
    this.light.stop(0.15);
    boltEnding(this.fx, reason, pos, normal, this.dir, this.r, 1.4);
  }
}
skinProjectile('teo.lamplightLance', (fx, p) => new Lance(fx, p));

// ---------------------------------------------------------------------------
// Wick Jabs (strike)
// ---------------------------------------------------------------------------

const SPIT_SHAPE: Readonly<Vec3> = Object.freeze({ x: 0.38, y: 0.38, z: 1 });
const SPIT_SCALE: Curve = [0.35, 1, 'outExpo'];
const SPIT_ERODE: Curve = [0, 0.15, 0.6, 1.05];

/** The spit of flame at a fist or shin as a blow lets go, `size` metres long. */
function spit(fx: FxCtx, at: Vec3, aim: Vec3, size: number, white = false): void {
  const vfx = fx.vfx;
  vfx.meshEffect({ geometry: vfx.geo.cone, material: white ? FLAME_WHITE : FLAME_HARD, position: at, direction: aim, shape: SPIT_SHAPE, scale: SPIT_SCALE, erode: SPIT_ERODE, life: 0.11 }).setScale(size);
  puff(vfx, SNAP_SPARKS, at, 1, white ? 0xfff0c0 : undefined, 1, aim, setV(tE, aim.x * 5, aim.y * 5, aim.z * 5));
  flashAt(vfx, at, 0.5 * size, HOT, 0.06, false);
}

/**
 * The same for the fighter being played. His fist is still drawn back when the blow is let go and is out at
 * arm's length a moment later, so the spit is put just beyond where the fist will be: small, low, off the middle.
 */
function spitOwn(fx: FxCtx, ev: ActionEvent, aim: Vec3, side: number, size: number, white: boolean): void {
  const vfx = fx.vfx;
  const eye = fx.sim.eye(ev.f, tC);
  const flat = Math.hypot(aim.x, aim.z) || 1;
  const rx = -aim.z / flat, rz = aim.x / flat;
  setV(tC, eye.x + aim.x * 0.95 + rx * side * 0.13, eye.y + aim.y * 0.95 - 0.21, eye.z + aim.z * 0.95 + rz * side * 0.13);
  vfx.meshEffect({ geometry: vfx.geo.cone, material: white ? FLAME_WHITE : FLAME_HARD, position: tC, direction: aim, shape: SPIT_SHAPE, scale: SPIT_SCALE, erode: SPIT_ERODE, life: 0.1, delay: 0.03 }).setScale(size * 0.5);
  vfx.burst(SNAP_SPARKS, tC, { delay: 0.03, scale: 0.5, countScale: 0.6, dir: aim, tint: white ? 0xfff0c0 : undefined });
}

/** Where a blow leaves the body: the fist of a hand pose, the shin of a kick. */
function strikePoint(fx: FxCtx, ev: ActionEvent, out: Vec3): Vec3 {
  const id = ev.f.id;
  if (ev.pose === 'kick') {
    const aim = fx.sim.aimDir(ev.f, tD);
    fx.feet(id, out);
    out.x += aim.x * 0.45; out.y += 0.55; out.z += aim.z * 0.45;
    return out;
  }
  return fx.hand(id, ev.pose === 'jabL' ? -1 : 1, out);
}

skinAction('teo.wickJabs', (fx, ev) => {
  if (ev.phase !== 'release') return;
  const st = stateOf(fx, ev.f.id);
  const mine = fx.viewId === ev.f.id;
  const aim = fx.sim.aimDir(ev.f, tB);
  const beat = ev.step;
  const lance = st.mileUntil > fx.time;
  const at = strikePoint(fx, ev, tC);
  const size = beat === 3 ? 0.55 : beat === 2 ? 0.45 : 0.32;
  // (a kick in first person happens below the picture: nothing to draw at the eye)
  if (!mine) spit(fx, at, aim, size, lance);
  else if (ev.pose !== 'kick') spitOwn(fx, ev, aim, ev.pose === 'jabL' ? -1 : 1, size, lance);
  // tok, tok, TOK, whump: a dry knock under a short breath of flame, climbing along the chain
  const where = mine ? null : at;
  const audio = fx.audio;
  if (beat < 3) {
    sfx(audio, 'foot.wood', where, beat === 2 ? 0.75 : 0.55, 1.5 + beat * 0.2);
    sfx(audio, 'fire.cast.light', where, beat === 2 ? 0.6 : 0.45, 1.25 + beat * 0.15);
  } else {
    sfx(audio, 'foot.wood', where, 0.7, 1.0);
    sfx(audio, 'fire.cast.heavy', where, 0.5, 1.4);
  }
  if (mine) {
    // each blow knocks the view its own way: left, right, across, up
    if (beat === 0) fx.feel.kick(0.3, 0.3);
    else if (beat === 1) fx.feel.kick(0.3, -0.3);
    else if (beat === 2) fx.feel.kick(0.45, 0.7);
    else { fx.feel.kick(0.9, 0); fx.feel.punchFov(0.8); }
  }
});

skinHit('teo.wickJabs', (fx, res) => {
  landed(fx, res);
  // a bright four-point glint on the hit: the snare
  puff(fx.vfx, 'flashStar', res.point, fitToEye(res.point, res.weight === 'ult' ? 0.5 : 0.3, 0.25, 0.05), LAMP);
  if (res.weight === 'ult') lanceThrough(fx, res);
});

/** A lance does not stop: it leaves the far side of whoever it hit. */
function lanceThrough(fx: FxCtx, res: HitResult): void {
  const d = unit(res.dir, tA, FORWARD);
  puff(fx.vfx, SNAP_SPARKS, setV(tB, res.point.x + d.x * 0.4, res.point.y + d.y * 0.4, res.point.z + d.z * 0.4), fitToEye(res.point, 1.4, 0.5, 0.2), 0xfff0c0, 1.5, d, setV(tC, d.x * 8, d.y * 8, d.z * 8));
}

// ---------------------------------------------------------------------------
// Flare Up (heavy)
// ---------------------------------------------------------------------------

const UPRIGHT: Readonly<Vec3> = Object.freeze({ x: 1, y: 1, z: 1 });

/** The charge: flame gathers round the fist of the uppercut and climbs with the hold. */
class FlareCharge implements ActionView {
  private readonly st: TeoState;
  private readonly id: number;
  private readonly fist: FistFire | null;
  private readonly flame: MeshEffectHandle | null;
  private readonly em: ParticleEmitter;
  private readonly sparks: ParticleEmitter;
  private readonly light: LightHandle | null;
  private readonly loop: LoopHandle;
  private readonly at: Vec3 = v3();
  private readonly mine: boolean;
  private t = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, ev: ActionEvent) {
    const vfx = fx.vfx;
    const st = this.st = stateOf(fx, ev.f.id);
    const id = this.id = ev.f.id;
    const mine = this.mine = fx.viewId === id;
    fx.hand(id, 1, this.at);
    let fist: FistFire | null = null;
    if (mine) {
      fist = st.fists[1] ?? (st.fists[1] = new FistFire(st, 1));
      fist.charge = 0.02;
      fist.lamp = false;
      dress(st);
      if (fist.parent === null) fist = null;
    }
    this.fist = fist;
    // everyone else sees a flame standing on the fist (nose down, tail up)
    this.flame = fist ? null : vfx.meshEffect({ geometry: vfx.geo.teardrop, material: FLAME_HARD, position: this.at, direction: DOWN, shape: UPRIGHT, spin: 2, life: Infinity, intro: 0.1 });
    this.em = vfx.emitter(WICK_FLAME, { scale: mine ? 0.35 : 1 });
    this.sparks = vfx.emitter(FIST_SPARKS, { scale: mine ? 0.8 : 1.8 });
    this.em.rate = 0;
    // (not for the viewed fighter: a light inside the fist would bleach the arms)
    this.light = mine ? null : vfx.light({ pos: this.at, color: 0xff9a3c, intensity: 8, distance: 5, life: Infinity, decay: 0, flicker: 0.3 });
    // a gas lamp turned up: a hiss that climbs
    this.loop = sfxLoop(fx.audio, 'fire.charge', mine ? null : this.at, 0.3, 1.0);
    this.update(0, ev.charge);
  }

  update(dt: number, charge: number): void {
    if (this.done) return;
    this.t += dt;
    const fx = this.fx, at = fx.hand(this.id, 1, this.at);
    const grow = Math.min(1, this.t / 0.15);
    if (this.fist) this.fist.charge = Math.max(0.02, (0.25 + 0.75 * charge) * grow);
    if (this.flame) {
      // its nose hangs one unit below its centre: lift it so the flame sits on the knuckles
      const s = (0.05 + 0.07 * charge) * grow * (1 + 0.1 * Math.sin(this.t * (16 + charge * 20)));
      this.flame.setScale(s);
      this.flame.setPosition(setV(tA, at.x, at.y + s * 0.6, at.z));
    }
    this.em.position.set(at.x, at.y + (this.mine ? 0.05 : 0), at.z);
    this.em.rate = this.mine ? 0 : 10 + charge * 30;
    this.sparks.position.set(at.x, at.y + 0.04, at.z);
    this.sparks.rate = 6 + charge * 22;
    if (this.light) { this.light.setPosition(at); this.light.setIntensity(8 + charge * 30); }
    if (!this.mine) this.loop.setPos(at);
    this.loop.setPitch(1.0 + charge * 0.8);
    this.loop.setVolume(0.3 + charge * 0.4);
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    if (this.fist) { this.fist.charge = 0; dress(this.st); }
    this.flame?.stop(0.1);
    this.em.stop();
    this.sparks.stop();
    this.light?.stop(0.12);
    this.loop.stop(0.08);
  }
}

skinAction('teo.flareUp', (fx, ev) => {
  const mine = fx.viewId === ev.f.id;
  if (ev.phase === 'windup') return new FlareCharge(fx, ev);
  if (ev.phase === 'release') {
    // the fan itself is drawn by the `teo.flareUp` cue that follows: here the body's part of it
    stateOf(fx, ev.f.id).charge = ev.charge;
    const at = fx.chest(ev.f.id, tA);
    const where = mine ? null : at;
    // a heavy thud and a whoosh that tails upward
    sfx(fx.audio, 'fire.cast.heavy', where, 0.75 + 0.2 * ev.charge, 1.1 - 0.1 * ev.charge);
    sfx(fx.audio, 'land.hard', where, 0.45, 0.9);
    sfx(fx.audio, 'vent.flare', where, 0.4 + 0.2 * ev.charge, 1.5, 0.03);
    if (mine) {
      fx.feel.kick(2 * (0.7 + 0.3 * ev.charge), 0.4);
      fx.feel.punchFov(2 + ev.charge * 1.5);
      return;
    }
    // the fist draws a streak of flame up through the follow-through
    const id = ev.f.id;
    const streak = fx.vfx.ribbon({ width: 0.34, life: 0.2, color: FLAME, coreColor: HOT, intensity: 2.4, softness: 0.12, erode: [0.1, 1] });
    const p = v3();
    return {
      update() { streak.push(fx.hand(id, 1, p)); },
      end() { streak.end(); },
    };
  }
  if (ev.phase === 'cancel' && !mine && ev.charge > 0.15) puff(fx.vfx, GUTTER, fx.hand(ev.f.id, 1, tA), 0.6, undefined, 0.6);
});

/**
 * Where the tongues of the fan stand: [distance as a fraction of the reach, angle as a fraction of the half-angle].
 * None stands close on the centre line, where it would be all the fighter himself could see.
 */
const FAN_SLOTS: readonly (readonly [number, number])[] = [
  [0.3, -0.62], [0.3, 0.62], [0.52, 0], [0.76, -0.42], [0.76, 0.42], [0.95, 0], [0.58, -0.92], [0.58, 0.92], [0.95, -0.82], [0.95, 0.82],
];
/** How many of them a low-detail machine draws (the first ones: the middle of the fan). */
const FAN_FEW = 6;
const pillarShape = v3(1, 1, 1);
const pillarVel = v3(0, 3, 0);
const pillarDir = v3(0, -1, 0);
const pillar: MeshEffectDef = {
  geometry: undefined as unknown as THREE.BufferGeometry, material: PILLAR, position: tA, direction: pillarDir, shape: pillarShape,
  scale: [0.3, 1, 'outBack'], erode: [0.1, 0.16, 0.4, 1.0], life: 0.36, delay: 0, velocity: pillarVel, drag: 2, roll: 0,
};

/** One tongue of flame torn up from `foot`, `tall` metres high, leaning the way `lean` points (a flat direction). */
function tongueUp(vfx: Vfx, foot: Vec3, tall: number, wide: number, lean: Vec3 | null, life: number, delay: number, seed: number, rise = 2): void {
  // a teardrop is 3.2 long, nose first: aim the nose at the ground so the tail licks up
  const k = tall / 3.2;
  pillar.geometry = vfx.geo.teardrop;
  pillarShape.x = pillarShape.y = wide;
  pillarShape.z = k;
  if (lean) unit(setV(pillarDir, -lean.x * 0.25, -1, -lean.z * 0.25), pillarDir, DOWN);
  else setV(pillarDir, 0, -1, 0);
  setV(tA, foot.x - pillarDir.x * k, foot.y - pillarDir.y * k, foot.z - pillarDir.z * k);
  pillar.delay = delay;
  pillar.life = life;
  pillar.roll = rand01(seed, 7) * 6.283;
  pillarVel.x = -pillarDir.x * tall * rise;
  pillarVel.y = tall * rise;
  pillarVel.z = -pillarDir.z * tall * rise;
  vfx.meshEffect(pillar);
}

skinCue('teo.flareUp', (fx, cue) => {
  const vfx = fx.vfx;
  const st = stateOf(fx, cue.owner);
  const c = st.charge;
  st.charge = 0.5;
  const reach = cue.scale > 0 ? cue.scale : 5;
  const dir = unit(cue.dir, tB, FORWARD);
  // the fan opens flat, either side of the aim, and rips upward from knee height
  const fwd = flatDir(dir, tC);
  const rx = -fwd.z, rz = fwd.x;
  const baseY = cue.pos.y - 0.75;
  const count = fx.quality === 'low' ? FAN_FEW : FAN_SLOTS.length;
  for (let i = 0; i < count; i++) {
    const far = FAN_SLOTS[i][0], a = FAN_SLOTS[i][1] * FAN_HALF;
    const d = far * reach;
    const ca = Math.cos(a), sa = Math.sin(a);
    // (the flat direction from him to this tongue: it leans away from the fist that threw it)
    setV(tD, dir.x * ca + rx * sa, 0, dir.z * ca + rz * sa);
    setV(tE, cue.pos.x + tD.x * d, baseY + dir.y * d, cue.pos.z + tD.z * d);
    const tall = (1.25 + 0.55 * c) * (0.8 + 0.4 * rand01(i, 11)) * (1.1 - 0.3 * far);
    tongueUp(vfx, tE, tall, 0.17 + 0.05 * far, tD, 0.3 + 0.1 * rand01(i, 5) + 0.06 * c, far * 0.1, i);
    if (i < 6) puff(vfx, UP_SPARKS, tE, 1, undefined, 0.35 + 0.25 * c, UP, setV(tA, tD.x * 3, 0, tD.z * 3));
  }
  // light on the ground under it, and what it leaves there
  const mid = reach * 0.6;
  setV(tE, cue.pos.x + dir.x * mid, baseY + dir.y * mid + 0.2, cue.pos.z + dir.z * mid);
  vfx.light({ pos: setV(tA, tE.x, tE.y + 1, tE.z), color: 0xff9a3c, intensity: 110 + 90 * c, distance: 10, life: 0.4 });
  puff(vfx, 'embers', tE, 1.2, undefined, 0.8);
  for (let i = 0; i < 2; i++) {
    const d = reach * (0.35 + 0.42 * i);
    setV(tA, cue.pos.x + dir.x * d, baseY + dir.y * d, cue.pos.z + dir.z * d);
    if (tA.y - fx.ground(tA.x, tA.z) < 1) stamp(vfx, 'scorch', tA, 1 + 0.5 * i, 6);
  }
  fx.feel.shake(0.3 + 0.25 * c, cue.pos);
});

skinHit('teo.flareUp', (fx, res) => {
  landed(fx, res);
  if (res.flags & (HitFlag.Blocked | HitFlag.Dodged | HitFlag.Immune)) return;
  // whoever is caught goes up on a tongue of it
  const s = fitToEye(res.point, 1, 0.3, 0.1);
  tongueUp(fx.vfx, setV(tE, res.point.x, res.point.y - 0.6 * s, res.point.z), 2 * s, 0.24 * s, null, 0.42, 0, res.victim);
  puff(fx.vfx, UP_SPARKS, res.point, s, undefined, 1, UP);
});

// ---------------------------------------------------------------------------
// Spark Kick (signature)
// ---------------------------------------------------------------------------

skinAction('teo.sparkKick', (fx, ev) => {
  const vfx = fx.vfx, id = ev.f.id;
  const mine = fx.viewId === id;
  const aim = fx.sim.aimDir(ev.f, tB);
  if (ev.phase === 'windup') {
    // the ball catches on the instep as the leg comes back
    const at = strikePoint(fx, ev, v3());
    sfx(fx.audio, 'amb.ember', mine ? null : at, 0.5, 0.8);
    if (mine) {
      // (the leg is below the picture: sparks kicked up into its lower edge say what is coming)
      const e = vfx.emitter(FIST_SPARKS, { scale: 1.1, speed: [1.5, 3.2], spread: 0.35 });
      e.rate = 26;
      let t = 0;
      return {
        update(dt) {
          t += dt;
          const eye = fx.sim.eye(ev.f, tA), d = fx.sim.aimDir(ev.f, tB);
          e.position.set(eye.x + d.x * 0.9, eye.y + d.y * 0.9 - 0.62, eye.z + d.z * 0.9);
          e.rate = 20 + 60 * Math.min(1, t / 0.28);
        },
        end() { e.stop(); },
      };
    }
    const orb = vfx.meshEffect({ geometry: vfx.geo.blob, material: BALL, position: at, scale: [0.2, 1, 'outBack'], spin: 12, life: Infinity, intro: 0.26 });
    orb.setScale(0.16);
    const e = vfx.emitter(TRAIL_SPARKS, { scale: 1 });
    e.rate = 50;
    return {
      update() {
        const p = strikePoint(fx, ev, at);
        orb.setPosition(p);
        e.position.set(p.x, p.y, p.z);
      },
      end() { orb.stop(0.05); e.stop(); },
    };
  }
  if (ev.phase !== 'release') return;
  const at = strikePoint(fx, ev, tC);
  if (!mine) {
    spit(fx, at, aim, 0.6);
    ring(vfx, at, 0.55, FLAME, 0.18, 2.6, 0, aim, 0.4);
  }
  // a clean "pock"
  const where = mine ? null : at;
  sfx(fx.audio, 'foot.wood', where, 0.8, 0.85);
  sfx(fx.audio, 'fire.cast.light', where, 0.7, 0.85);
  sfx(fx.audio, 'jump', where, 0.25, 1.7);
  if (mine) {
    fx.feel.kick(1.3, 0);
    fx.feel.punchFov(1.6);
  }
});

skinHit('teo.sparkKick', (fx, res) => {
  landed(fx, res);
  puff(fx.vfx, 'flashStar', res.point, fitToEye(res.point, 0.45, 0.25, 0.05), LAMP);
});

// ---------------------------------------------------------------------------
// Chain Lighter (tech1)
// ---------------------------------------------------------------------------

skinAction('teo.chainLighter', (fx, ev) => {
  const vfx = fx.vfx, id = ev.f.id;
  const mine = fx.viewId === id;
  const st = stateOf(fx, id);
  if (ev.phase === 'windup') {
    // a struck match: he crouches and the ground under him catches
    const at = fx.feet(id, tA);
    sfx(fx.audio, 'amb.ember', mine ? null : at, 0.7, 0.9);
    sfx(fx.audio, 'status.burn', mine ? null : at, 0.4, 1.2, 0.05);
    if (mine) return;
    const flame = vfx.emitter(WICK_FLAME, { scale: 1.3, jitter: 0.25 });
    const sparks = vfx.emitter(SNAP_SPARKS, { scale: 0.7, spread: 1.2, dir: UP });
    flame.follow = st.feet;
    sparks.follow = st.feet;
    flame.rate = 40;
    sparks.rate = 30;
    return { end() { flame.stop(); sparks.stop(); } };
  }
  if (ev.phase !== 'release') return;
  // the dash: a line of low flames stands up where he has run and stays lit for a moment behind him
  const glow = vfx.ribbon({ width: 0.3, life: 0.55, color: RED, coreColor: FLAME, intensity: 1.5, core: 0.4, softness: 0.3, erode: [0, 1], noiseSpeed: 2, minStep: 0.25 });
  const sparks = vfx.emitter(TRAIL_SPARKS, { scale: 1.3 });
  sparks.rate = 90;
  const light = mine ? null : vfx.light({ pos: fx.feet(id, tA), color: 0xff9a3c, intensity: 40, distance: 7, life: Infinity, decay: 0, flicker: 0.3 });
  const p = v3(), last = fx.feet(id, v3()), back = v3();
  const step = fx.quality === 'low' ? 0.8 : 0.5;
  let live = true, planted = 0;
  if (mine) fx.feel.punchFov(5);
  const stop = (): void => {
    live = false;
    glow.end();
    sparks.stop();
  };
  return {
    update(_dt, _charge, phase) {
      if (!live) return;
      fx.feet(id, p);
      sparks.position.set(p.x, p.y + 0.4, p.z);
      light?.setPosition(p);
      if (phase !== 'sustain') { stop(); return; }
      glow.push(setV(tA, p.x, p.y + 0.1, p.z));
      // plant a flame every half metre of the run, leaning back the way he came
      const dx = p.x - last.x, dy = p.y - last.y, dz = p.z - last.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < step) return;
      flatDir(setV(back, -dx, 0, -dz), back);
      const n = Math.min(12, Math.floor(d / step));
      for (let i = 1; i <= n; i++) {
        const k = (i * step) / d;
        setV(tC, last.x + dx * k, last.y + dy * k + 0.02, last.z + dz * k);
        // (his own view is spared the ones under his feet: they are behind him by the time they stand)
        tongueUp(vfx, tC, 0.55 + 0.35 * rand01(planted, 3), 0.11, back, 0.55 + 0.25 * rand01(planted, 9), mine ? 0.05 : 0, planted, 0.35);
        if (planted % 3 === 0 && tC.y - fx.ground(tC.x, tC.z) < 0.4) stamp(vfx, 'scorch', tC, 0.45, 5, undefined, 0.7);
        planted++;
      }
      const k = (n * step) / d;
      setV(last, last.x + dx * k, last.y + dy * k, last.z + dz * k);
    },
    end() {
      if (live) stop();
      light?.stop(0.25);
    },
  };
});

skinCue('teo.chainLighter', (fx, cue) => {
  const vfx = fx.vfx;
  const mine = fx.viewId === cue.owner;
  const dir = unit(cue.dir, tB, FORWARD);
  const feet = fx.sim.fighters.has(cue.owner) ? fx.feet(cue.owner, tA) : setV(tA, cue.pos.x, cue.pos.y - 1.1, cue.pos.z);
  // where he left: a kick of sparks backward and a scorch
  if (!mine) {
    ring(vfx, feet, 1.1, FLAME, 0.22, 2.4, 0, undefined, 0.4);
    puff(vfx, SNAP_SPARKS, feet, 1.2, undefined, 1.6, setV(tC, -dir.x, 0.5, -dir.z));
  }
  if (feet.y - fx.ground(feet.x, feet.z) < 0.4) stamp(vfx, 'scorch', feet, 0.7, 6);
  // a fast doppler rip
  const where = mine ? null : cue.pos;
  sfx(fx.audio, 'dash', where, 0.7, 1.3);
  sfx(fx.audio, 'fire.cast.heavy', where, 0.6, 1.6);
  // where he stops, the flame he carried goes on a little way without him
  const d = cue.scale;
  setV(tC, feet.x + dir.x * d, feet.y + dir.y * d + 0.5, feet.z + dir.z * d);
  vfx.meshEffect({ geometry: vfx.geo.cone, material: FLAME_HARD, position: tC, direction: dir, shape: SPIT_SHAPE, scale: SPIT_SCALE, erode: SPIT_ERODE, life: 0.2, delay: Math.max(0, cue.dur - 0.03) }).setScale(mine ? 0.5 : 1.5);
});

skinHit('teo.chainLighter', (fx, res) => {
  landed(fx, res);
  // the pole across the ribs: a white streak across the line of the dash, and wood
  const vfx = fx.vfx;
  const d = unit(res.dir, tA, FORWARD);
  const s = fitToEye(res.point, 0.9, 0.35, 0.1);
  const cut = vfx.ribbon({ mode: 'strip', width: 0.16 * s, life: 0.16, hold: 0.04, color: LAMP, coreColor: 0xffffff, intensity: 3, taper: 'both', core: 0.3, softness: 0.1 });
  // (across the dash, tilted like a swing from the shoulder)
  const cx = -d.z, cz = d.x;
  for (let i = 0; i <= 4; i++) {
    const k = (i / 4 - 0.5) * 2 * s;
    cut.push(setV(tB, res.point.x + cx * k, res.point.y + k * 0.45, res.point.z + cz * k));
  }
  cut.end();
  puff(vfx, SNAP_SPARKS, res.point, s, undefined, 1.2, d, setV(tC, d.x * 4, 2, d.z * 4));
  sfx(fx.audio, 'foot.wood', res.point, 0.8, 0.8);
});

// ---------------------------------------------------------------------------
// Stoke (tech2)
// ---------------------------------------------------------------------------

function endStoke(st: TeoState): void {
  const s = st.stoke;
  st.stoke = null;
  st.stokeUntil = 0;
  if (s) {
    for (let i = 0; i < s.em.length; i++) s.em[i].stop();
    s.glass?.stop(0.4);
    s.light?.stop(0.4);
  }
  dress(st);
}

skinAction('teo.stoke', (fx, ev) => {
  const id = ev.f.id;
  const mine = fx.viewId === id;
  if (ev.phase === 'sustainEnd' || ev.phase === 'cancel') {
    const st = stateOf(fx, id);
    if (ev.phase === 'sustainEnd' && st.stoke && !mine) puff(fx.vfx, GUTTER, st.chest.read(), 0.8, undefined, 0.6);
    if (ev.phase === 'sustainEnd') endStoke(st);
    return;
  }
  if (ev.phase !== 'release') return;
  // knuckles knocked together: two dry knocks, a burst of sparks between the fists, and a bellows huff
  const l = fx.hand(id, -1, tA), r = fx.hand(id, 1, tB);
  const mid = setV(tC, (l.x + r.x) / 2, (l.y + r.y) / 2, (l.z + r.z) / 2);
  const where = mine ? null : mid;
  puff(fx.vfx, SNAP_SPARKS, mid, mine ? 0.5 : 1.1, undefined, mine ? 1 : 2, UP, undefined);
  if (!mine) flashAt(fx.vfx, mid, 0.5, HOT, 0.08, true);
  sfx(fx.audio, 'foot.wood', where, 0.7, 1.7);
  sfx(fx.audio, 'foot.wood', where, 0.6, 2.0, 0.07);
  sfx(fx.audio, 'jump', where, 0.6, 0.6, 0.1);
  sfx(fx.audio, 'vent.flare', where, 0.45, 1.5, 0.12);
  if (mine) fx.feel.punchFov(1.5);
});

skinCue('teo.stoke', (fx, cue) => {
  const vfx = fx.vfx;
  const st = stateOf(fx, cue.owner);
  if (st.stoke) endStoke(st);
  const dur = cue.dur > 0 ? cue.dur : 5;
  st.stokeUntil = fx.time + dur;
  if (!fx.sim.fighters.has(st.id)) return;
  const mine = fx.viewId === st.id;
  const s: StokeFx = { em: [], glass: null, light: null };
  st.stoke = s;
  // fists white-yellow (in first person the held fire turns white by itself), sparks off both
  for (let i = 0; i < 2; i++) {
    if (!mine) {
      const e = vfx.emitter(WICK_FLAME, { scale: 1.25, tint: 0xfff2c8, intensity: 3 });
      e.follow = st.hands[i];
      e.rate = 34;
      e.remaining = dur;
      s.em.push(e);
    }
    const k = vfx.emitter(FIST_SPARKS, { scale: mine ? 0.8 : 1.7 });
    k.follow = st.hands[i];
    k.rate = mine ? 10 : 16;
    k.remaining = dur;
    s.em.push(k);
  }
  if (!mine) {
    // heat off the shoulders, the scarf-ends alight, the lamp glass on his back blazing
    const heat = vfx.emitter('embers', { scale: 0.7, jitter: { x: 0.28, y: 0.1, z: 0.28 } });
    heat.follow = new BodyPoint(st, P_CHEST, 0.3);
    heat.rate = 16;
    heat.remaining = dur;
    s.em.push(heat);
    const scarf = vfx.emitter(WICK_FLAME, { scale: 0.9 });
    scarf.follow = new BodyPoint(st, P_CHEST, -0.25, -0.22, -0.08);
    scarf.rate = 22;
    scarf.remaining = dur;
    s.em.push(scarf);
    const lamp = new BodyPoint(st, P_CHEST, 0.62, -0.18, -0.32);
    s.glass = vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: LAMP_GLASS, position: lamp.read(), follow: lamp, scale: LIT_SCALE, life: dur, glow: [1.6, 1, 1.15, 1, 1.15, 1, 1.1, 0.6] });
    s.glass.setScale(0.085);
    s.light = vfx.light({ pos: st.chest.read(), color: LAMP, intensity: 6, distance: 5, life: dur, follow: new BodyPoint(st, P_CHEST, 0.9, 0.5), decay: 0, flicker: 0.25 });
    // it takes with a ring of heat off the body
    ring(vfx, st.feet.read(), 1.6, LAMP, 0.35, 1.6, 0, undefined, 0.3);
    puff(vfx, WICK_FLAME, st.chest.read(), 2.2, 0xfff2c8, 2.5, UP);
  }
  dress(st);
});

// ---------------------------------------------------------------------------
// Jet Step (mobility)
// ---------------------------------------------------------------------------

const JET_SHAPE: Readonly<Vec3> = Object.freeze({ x: 0.2, y: 0.2, z: 1 });

skinAction('teo.jetStep', () => { /* all of it is in the cue: the hop outlasts the action */ });

skinCue('teo.jetStep', (fx, cue) => {
  const vfx = fx.vfx;
  const st = stateOf(fx, cue.owner);
  const mine = fx.viewId === cue.owner;
  const dir = unit(cue.dir, tB, UP);
  const back = setV(tC, -dir.x, -dir.y, -dir.z);
  const flat = Math.hypot(dir.x, dir.z);
  // across the hop, for the two heels
  const rx = flat > 1e-3 ? -dir.z / flat : 1, rz = flat > 1e-3 ? dir.x / flat : 0;
  const dur = Math.max(0.08, cue.dur);
  const here = fx.sim.fighters.has(cue.owner);
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -0.13 : 0.13;
    // a jet from each heel at take-off…
    setV(tA, cue.pos.x + rx * side, cue.pos.y + 0.12, cue.pos.z + rz * side);
    vfx.meshEffect({ geometry: vfx.geo.cone, material: FLAME_HARD, position: tA, direction: back, shape: JET_SHAPE, scale: SPIT_SCALE, erode: SPIT_ERODE, life: 0.16 }).setScale(mine ? 0.7 : 1.1);
    puff(vfx, SNAP_SPARKS, tA, 1, undefined, 1, back);
    // …and a streak of flame left behind each for as long as they burn
    if (here) {
      const e = vfx.emitter(JET_FLAME, { dir: back });
      e.follow = new BodyPoint(st, P_FEET, 0.1, 0, side);
      e.velocity.set(back.x * 2, back.y * 2, back.z * 2);
      e.remaining = dur;
    }
  }
  // the scorch puff where he left
  if (cue.pos.y - fx.ground(cue.pos.x, cue.pos.z) < 0.4) {
    stamp(vfx, 'scorch', cue.pos, 0.75, 6);
    ring(vfx, cue.pos, 1.0, FLAME, 0.2, 2.2, 0, undefined, 0.4);
    puff(vfx, GUTTER, cue.pos, 0.8, undefined, 0.75);
  }
  if (!mine) vfx.light({ pos: setV(tA, cue.pos.x, cue.pos.y + 0.5, cue.pos.z), color: 0xff9a3c, intensity: 60, distance: 7, life: 0.25 });
  // fwip-BAP
  const where = mine ? null : cue.pos;
  sfx(fx.audio, 'dash', where, 0.6, 1.6);
  sfx(fx.audio, 'fire.cast.light', where, 0.85, 0.75, 0.05);
  sfx(fx.audio, 'foot.wood', where, 0.6, 0.75, 0.05);
  if (mine) {
    fx.feel.punchFov(4);
    fx.feel.kick(-0.8, 0);
  }
});

// ---------------------------------------------------------------------------
// Snap Flare (guard)
// ---------------------------------------------------------------------------

skinZone('teo.snapFlare', (fx, z) => {
  const vfx = fx.vfx;
  const r = z.radius;
  const own = fx.viewId === z.owner;
  const at = setV(v3(), z.pos.x, z.pos.y + 1.1, z.pos.z);
  // a flashbulb: white needles thrown out to its reach, and the thin edge of the flare racing out past them
  const shell = vfx.meshEffect({ geometry: vfx.geo.sphere, material: FLARE_SHELL, position: at, scale: [0.3, 1, 'outExpo'], erode: [0.05, 0.15, 0.5, 1], life: 0.3, spin: 1.5 });
  shell.setScale(r);
  const light = vfx.light({ pos: at, color: 0xffe2b0, intensity: own ? 60 : 110, distance: r * 3, life: 0.3, decay: 1.5 });
  puff(vfx, FLARE_NEEDLES, at, r / 3, undefined, own ? 0.6 : 1);
  puff(vfx, FLARE_STARS, at, r / 3, undefined, own ? 0.5 : 1);
  return {
    update(_dt: number, zone: Zone) {
      setV(at, zone.pos.x, zone.pos.y + 1.1, zone.pos.z);
      shell.setPosition(at);
      light.setPosition(at);
    },
    end() {
      shell.stop(0.1);
      light.stop(0.1);
    },
  };
});

skinCue('teo.snapFlare', (fx, cue) => {
  const vfx = fx.vfx;
  const mine = fx.viewId === cue.owner;
  const r = cue.scale > 0 ? cue.scale : 3;
  const feet = setV(tA, cue.pos.x, cue.pos.y - 1.1, cue.pos.z);
  // the snap of the fingers: one white pop, then the ring of it across the ground
  if (!mine) flashAt(vfx, cue.pos, 0.7, 0xffffff, 0.08, false);
  ring(vfx, feet, r, 0xffe9b8, 0.3, 3, 0, undefined, 0.6);
  if (feet.y - fx.ground(feet.x, feet.z) < 0.6) stamp(vfx, 'scorch', feet, r * 0.55, 5, undefined, 0.6);
  // magnesium: a hard snap and a sizzle
  const where = mine ? null : cue.pos;
  sfx(fx.audio, 'amb.ember', where, 0.9, 1.9);
  sfx(fx.audio, 'fire.impact.heavy', where, 0.55, 1.6);
  sfx(fx.audio, 'status.burn', where, 0.6, 1.1, 0.06);
  fx.feel.shake(0.25, cue.pos);
});

skinHit('teo.snapFlare', (fx, res) => {
  landed(fx, res);
  puff(fx.vfx, FLARE_STARS, res.point, fitToEye(res.point, 0.5, 0.25, 0.08), undefined, 0.4);
});

// ---------------------------------------------------------------------------
// Lamplight Mile (ultimate)
// ---------------------------------------------------------------------------

function endMile(st: TeoState, fade: number): void {
  const m = st.mile;
  st.mile = null;
  st.mileUntil = 0;
  if (!m) return;
  for (let i = 0; i < m.parts.length; i++) m.parts[i].stop(fade);
  m.light.stop(fade);
  m.motes.stop();
}

/** The wind-up: the lamp comes off his back, already burning white in his hand. */
class LampRaise implements ActionView {
  private readonly st: TeoState;
  private readonly fist: FistFire | null;
  private readonly glow: MeshEffectHandle | null;
  private readonly motes: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly at: Vec3 = v3();
  private readonly mine: boolean;
  private t = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, private readonly ev: ActionEvent) {
    const vfx = fx.vfx, id = ev.f.id;
    const st = this.st = stateOf(fx, id);
    const mine = this.mine = fx.viewId === id;
    fx.hand(id, 1, this.at);
    let fist: FistFire | null = null;
    if (mine) {
      fist = st.fists[1] ?? (st.fists[1] = new FistFire(st, 1));
      fist.charge = 0.02;
      fist.lamp = true;
      dress(st);
      if (fist.parent === null) fist = null;
    }
    this.fist = fist;
    this.glow = fist ? null : vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: LAMP_GLASS, position: this.at, scale: [0.2, 1, 'outCubic'], life: Infinity, intro: 0.45 });
    this.glow?.setScale(0.16);
    this.motes = vfx.emitter(LAMP_MOTES, { scale: mine ? 0.5 : 1 });
    this.motes.rate = mine ? 14 : 40;
    this.loop = sfxLoop(fx.audio, 'fire.charge', mine ? null : this.at, 0.3, 1.2);
    this.update(0);
  }

  update(dt: number): void {
    if (this.done) return;
    this.t += dt;
    const at = this.fx.hand(this.ev.f.id, 1, this.at);
    const k = Math.min(1, this.t / 0.5);
    if (this.fist) this.fist.charge = 0.15 + 0.5 * k;
    this.glow?.setPosition(at);
    this.motes.position.set(at.x, at.y + 0.05, at.z);
    if (!this.mine) this.loop.setPos(at);
    this.loop.setPitch(1.2 + 0.8 * k);
    this.loop.setVolume(0.3 + 0.3 * k);
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    if (this.fist) { this.fist.charge = 0; this.fist.lamp = false; dress(this.st); }
    this.glow?.stop(0.08);
    this.motes.stop();
    this.loop.stop(0.06);
  }
}

skinAction('teo.lamplightMile', (fx, ev) => {
  const id = ev.f.id;
  const mine = fx.viewId === id;
  if (ev.phase === 'windup') return new LampRaise(fx, ev);
  if (ev.phase === 'sustainEnd') { endMile(stateOf(fx, id), 0.5); return; }
  if (ev.phase !== 'release') return;
  // planted: iron on stone, the shared ultimate stroke, and the lamp taking with a rush of gas
  const at = fx.feet(id, tA);
  const where = mine ? null : at;
  sfx(fx.audio, 'ult.cast', where, 1);
  sfx(fx.audio, 'foot.bronze', where, 0.9, 0.6);
  sfx(fx.audio, 'land.hard', where, 0.6, 0.8);
  sfx(fx.audio, 'vent.flare', where, 0.7, 1.25, 0.05);
  if (mine) {
    fx.feel.kick(-1.2, 0);
    fx.feel.punchFov(3);
  }
  fx.feel.shake(0.35, at);
});

const linePts: Vec3[] = [];
for (let i = 0; i < 16; i++) linePts.push(v3());
const POLE_SHAFT: Readonly<Vec3> = Object.freeze({ x: 0.022, y: 0.022, z: 2.25 });
const POLE_CAP: Readonly<Vec3> = Object.freeze({ x: 0.13, y: 0.13, z: 0.12 });
/** Curves of a finite effect run over its whole life: these take their first twelfth to arrive and then hold. */
const LIT_SCALE: Curve = [0.3, 1.15, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
const LINE_ERODE: Curve = [1, -0.1, -0.1, -0.1, -0.1, -0.1, -0.1, -0.1, -0.1, -0.1, -0.1, -0.1, 0.5];

skinCue('teo.lamplightMile', (fx, cue) => {
  const vfx = fx.vfx;
  const st = stateOf(fx, cue.owner);
  endMile(st, 0.1);
  const dur = cue.dur > 0 ? cue.dur : 6;
  const len = cue.scale > 0 ? cue.scale : 30;
  st.mileUntil = fx.time + dur;
  const dir = flatDir(cue.dir, tB);
  const rx = -dir.z, rz = dir.x;
  // the pole stands a step ahead and to his right, so it is at the edge of his own view and not across it
  const foot = v3(cue.pos.x + dir.x * 0.45 + rx * 0.5, 0, cue.pos.z + dir.z * 0.45 + rz * 0.5);
  foot.y = Math.max(fx.ground(foot.x, foot.z), cue.pos.y - 0.6);
  const lamp = v3(foot.x, foot.y + 2.12, foot.z);
  const parts: MeshEffectHandle[] = [];
  parts.push(vfx.meshEffect({ geometry: vfx.geo.cylinder, material: POLE_WOOD, position: foot, direction: UP, shape: POLE_SHAFT, life: dur + 0.6 }));
  // lantern roof (a cone, apex up) with the glass burning under it
  parts.push(vfx.meshEffect({ geometry: vfx.geo.cone, material: POLE_IRON, position: setV(tA, lamp.x, lamp.y + 0.2, lamp.z), direction: DOWN, shape: POLE_CAP, life: dur + 0.6 }));
  const glass = vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: LAMP_GLASS, position: lamp, scale: LIT_SCALE, life: dur, glow: [2, 1.1, 1, 1.1, 1, 1.1, 1, 1.1, 1, 1.05, 0.9, 0.5] });
  glass.setScale(0.085);
  parts.push(glass);
  // (his own eye is right under it: no halo there, only the glass)
  if (fx.quality !== 'low' && fx.viewId !== cue.owner) {
    const halo = vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: LAMP_HALO, position: lamp, scale: LIT_SCALE, life: dur });
    halo.setScale(0.3);
    parts.push(halo);
  }
  // the line of lamplight: a thin bright seam laid along the ground ahead
  for (let i = 0; i < linePts.length; i++) {
    const d = 0.9 + (len - 0.9) * (i / (linePts.length - 1));
    const x = cue.pos.x + dir.x * d, z = cue.pos.z + dir.z * d;
    setV(linePts[i], x, fx.ground(x, z) + 0.07, z);
  }
  parts.push(vfx.meshEffect({ geometry: vfx.geo.tube, material: LAMP_LINE, position: linePts[0], path: linePts, life: dur, erode: LINE_ERODE }));
  const light = vfx.light({ pos: lamp, color: LAMP, intensity: 26, distance: 12, life: dur, decay: 0, flicker: 0.12 });
  const motes = vfx.emitter(LAMP_MOTES);
  motes.position.set(lamp.x, lamp.y, lamp.z);
  motes.remaining = dur;
  st.mile = { parts, light, motes, lamp };
  // it takes: a white pop at the glass, lamplight running out along the line, the foot of the pole biting
  flashAt(vfx, lamp, 0.6, 0xffffff, 0.12, false);
  ring(vfx, foot, 1.4, LAMP, 0.3, 2.2, 0, undefined, 0.4);
  for (let i = 1; i < 6; i++) {
    const d = (len * i) / 6;
    setV(tA, cue.pos.x + dir.x * d, 0, cue.pos.z + dir.z * d);
    tA.y = fx.ground(tA.x, tA.z) + 0.1;
    vfx.burst(LAMP_MOTES, tA, { delay: d / 60, countScale: vfx.detailAt(tA), jitter: { x: 0.3, y: 0.05, z: 0.3 } });
  }
});

skinCue('teo.lamplightMileEnd', (fx, cue) => {
  const vfx = fx.vfx;
  const st = stateOf(fx, cue.owner);
  const lamp = st.mile ? st.mile.lamp : null;
  endMile(st, 0.6);
  // the lamp gutters: the one breath of smoke he ever makes
  if (lamp) {
    puff(vfx, GUTTER, lamp, 1, undefined, 1.2);
    puff(vfx, 'embers', lamp, 0.6, undefined, 0.5, DOWN);
    sfx(fx.audio, 'fire.construct.break', lamp, 0.6, 0.9);
  }
  // and he sags: a few spent sparks fall from his hands
  const mine = fx.viewId === cue.owner;
  if (!mine && fx.sim.fighters.has(cue.owner)) {
    for (let i = 0; i < 2; i++) puff(vfx, 'cinders', st.hands[i].read(), 0.5, undefined, 0.4, DOWN);
  }
  sfx(fx.audio, 'status.burn', mine ? null : cue.pos, 0.4, 0.7);
});

skinHit('teo.lamplightMile', (fx, res) => {
  landed(fx, res);
  puff(fx.vfx, 'flashStar', res.point, fitToEye(res.point, 0.5, 0.25, 0.05), LAMP);
  lanceThrough(fx, res);
});

// ---------------------------------------------------------------------------
// Snap Flare, held: the pilot light of his guard
// ---------------------------------------------------------------------------
//
// There is no skin hook for a guard held up, so this follows the simulation's guard events (see `watch`). The
// generic guard shape is still drawn: this only adds the small steady flame that sits on his leading fist.

/** The blue root of a pilot light. */
const PILOT_ROOT: EffectParams = { color: 0x4f9dff, intensity: 2.6, opaque: 0.2, tile: [1, 1], scroll: [0, -1.4], softness: 0.4, erode: -0.15 };
/** Where it stands in first person, from the middle of the palm: on top of the raised fist. */
const PILOT_X = 0.012, PILOT_Y = 0.085, PILOT_Z = -0.012;
/** As others see it: a flame a hand tall above the fist. */
const PILOT_TALL = 0.13;
const PILOT_SHAPE: Readonly<Vec3> = Object.freeze({ x: 0.022, y: 0.022, z: PILOT_TALL / 3.2 });

const pilotRoots = new WeakMap<Vfx, THREE.Material>();
function pilotRoot(vfx: Vfx): THREE.Material {
  let m = pilotRoots.get(vfx);
  if (!m) {
    m = vfx.effectMaterial(PILOT_ROOT);
    m.depthWrite = false;
    pilotRoots.set(vfx, m);
  }
  return m;
}

/**
 * First person: one slim, steady flame with a blue foot on the fist he leads with. It poses itself when it is
 * drawn and hides itself the moment the guard is no longer up, whether or not anyone tells it.
 */
class PilotLight extends THREE.Group {
  /** Effects-clock time of the last blow it took: it flares and settles. */
  flareAt = -10;
  private readonly root: THREE.Mesh;
  private readonly tip: THREE.Mesh;

  constructor(private readonly st: TeoState) {
    super();
    const vfx = st.fx.vfx;
    this.root = this.part(TONGUES[2], pilotRoot(vfx), 2);
    this.tip = this.part(TONGUES[0], fistMaterials(vfx).white, 3);
  }

  private part(g: THREE.BufferGeometry, m: THREE.Material, order: number): THREE.Mesh {
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = RENDER_ORDER.firstPerson + order;
    mesh.frustumCulled = false;
    mesh.visible = false;
    this.add(mesh);
    return mesh;
  }

  override updateMatrixWorld(force?: boolean): void {
    const fx = this.st.fx, t = fx.vfx.time;
    const f = fx.sim.fighters.get(this.st.id);
    const on = f !== undefined && f.alive && f.guarding;
    this.root.visible = this.tip.visible = on;
    if (on) {
      const flare = 1 + 1.1 * Math.exp(-Math.max(0, t - this.flareAt) * 9);
      // steady: it breathes, it does not dance
      const h = 0.04 * (1 + 0.05 * Math.sin(t * 17) + 0.03 * Math.sin(t * 31 + 1)) * flare;
      const sway = 0.05 * Math.sin(t * 5.3);
      this.root.position.set(PILOT_X, PILOT_Y, PILOT_Z);
      this.root.scale.set(0.012, 0.02 * flare, 0.012);
      this.tip.position.set(PILOT_X, PILOT_Y + 0.003, PILOT_Z + 0.002);
      this.tip.scale.set(0.0075, h, 0.0075);
      this.root.rotation.z = this.tip.rotation.z = sway;
    }
    super.updateMatrixWorld(force);
  }
}

/** The point the pilot light stands on for everyone else. It puts the light out if his guard is no longer up. */
class PilotPoint implements Vec3like {
  private readonly p: Vec3 = v3();
  private stamp = NaN;

  constructor(private readonly st: TeoState, private readonly up: number) {}

  read(): Vec3 {
    const fx = this.st.fx, now = fx.vfx.time;
    if (now === this.stamp) return this.p;
    this.stamp = now;
    const f = fx.sim.fighters.get(this.st.id);
    if (!f || !f.alive || !f.guarding) { snuffPilot(this.st, false); return this.p; }
    fx.hand(f.id, -1, this.p);
    this.p.y += this.up;
    return this.p;
  }

  get x(): number { return this.read().x; }
  get y(): number { return this.read().y; }
  get z(): number { return this.read().z; }
}

function lightPilot(st: TeoState): void {
  const fx = st.fx, vfx = fx.vfx;
  snuffPilot(st, false);
  if (!fx.sim.fighters.has(st.id)) return;
  if (fx.viewId === st.id) {
    const held = st.pilotHeld ?? (st.pilotHeld = new PilotLight(st));
    if (held.parent === null) fx.fpHold(st.id, -1, held);
    return;
  }
  const foot = new PilotPoint(st, 0.07), body = new PilotPoint(st, 0.07 + PILOT_TALL / 3.2);
  const root = vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: PILOT_ROOT, position: foot.read(), follow: foot, life: Infinity, intro: 0.08 });
  root.setScale(0.03);
  // (a teardrop aimed at the ground: its tail is the flame)
  const tip = vfx.meshEffect({ geometry: vfx.geo.teardrop, material: FLAME_WHITE, position: body.read(), follow: body, direction: DOWN, shape: PILOT_SHAPE, life: Infinity, intro: 0.08 });
  st.pilot = [root, tip];
}

/** Put the pilot light out. `broken`: his guard was smashed, and it goes out in a breath of smoke. */
function snuffPilot(st: TeoState, broken: boolean): void {
  const fx = st.fx;
  const held = st.pilotHeld;
  if (held && held.parent !== null) fx.fpRelease(held);
  const parts = st.pilot;
  st.pilot = null;
  if (parts) for (let i = 0; i < parts.length; i++) parts[i].stop(0.1);
  if (broken && fx.viewId !== st.id && fx.sim.fighters.has(st.id)) puff(fx.vfx, GUTTER, st.hands[0].read(), 0.5, undefined, 0.6);
}

const watching = new WeakMap<object, { fx: FxCtx }>();
/** Follow the simulation's guard events (once for each simulation). Never throws. */
function watch(start: FxCtx): void {
  const sim = start.sim;
  const seen = watching.get(sim);
  // (a new view of a simulation already followed: draw into that one from now on)
  if (seen) { seen.fx = start; return; }
  const view = { fx: start };
  watching.set(sim, view);
  try {
    sim.events.on('guard', (e) => {
      if (e.f.def.id !== 'teo') return;
      try {
        const fx = view.fx;
        const st = stateOf(fx, e.f.id);
        if (e.what === 'up') {
          lightPilot(st);
        } else if (e.what === 'down' || e.what === 'break') {
          snuffPilot(st, e.what === 'break');
        } else if (e.what === 'block' || e.what === 'turn') {
          // a blow on the guard: the light jumps
          if (st.pilotHeld) st.pilotHeld.flareAt = fx.vfx.time;
          if (fx.viewId !== st.id) puff(fx.vfx, SNAP_SPARKS, st.hands[0].read(), 0.5, undefined, 0.5, UP);
        }
      } catch (err) {
        console.warn('[teo skin] guard event not drawn', err);
      }
    });
    sim.events.on('ko', (e) => {
      if (e.victim.def.id !== 'teo') return;
      try { snuffPilot(stateOf(view.fx, e.victim.id), false); } catch { /* nothing to put out */ }
    });
    for (const f of sim.fighters.values()) if (f.def.id === 'teo' && f.alive && f.guarding) lightPilot(stateOf(start, f.id));
  } catch (err) {
    console.warn('[teo skin] guard watcher not installed', err);
  }
}
skinStart(watch);
