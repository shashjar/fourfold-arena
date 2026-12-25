// Honoria Morcant, "the Verdict": how her kit looks and sounds.
//
// Everything she does is a straight line drawn with two fingers. Her lightning is thin and exact (a white core,
// a violet edge, a hand's width of jitter and never a fork), it arrives after a visible wait, and what answers
// it is one flat crack. Nothing of hers flickers for show: rings are hair-thin, the posts of her fence are plain
// copper, and the only gold is the ring of her Standing Order.
//
// Some of it outlives any action (the gold ring, the fence, the warning rings). Cue skins have no per-frame
// hook, so those are entity views where the kit gives an entity, and otherwise effects that `follow` a
// `BodyPoint` and end by themselves.

import * as THREE from 'three';
import type { LoopHandle } from '../../../audio';
import { v3, type Vec3 } from '../../../core/math';
import { HitFlag, type Fighter, type HitResult, type ISim, type Projectile, type RemoveReason, type Zone } from '../../../sim/types';
import { RENDER_ORDER } from '../../shared';
import {
  ringGeometry, swirlGeometry,
  type Curve, type EffectParams, type LightHandle, type MeshEffectHandle, type ParticleDef, type ParticleEmitter, type RibbonHandle,
  type Vec3like, type Vfx,
} from '../../vfx';
import { skinAction, skinCue, skinHit, skinProjectile, skinStart, skinZone, type ActionEvent, type ActionView, type EntityView, type FxCtx } from '../api';
import { UP, eyeDistance, fitToEye, flashAt, flatDir, puff, rand01, ring, setV, sfx, sfxLoop, stamp, unit } from '../util';

// ---------------------------------------------------------------------------
// Palette and materials
// ---------------------------------------------------------------------------

const WHITE = 0xffffff;
const VIOLET = 0xb8a6ff;
const DEEP = 0x5b3fd9;
const GOLD = 0xf4e04d;
const COPPER = 0xc67a3c;

const FORWARD: Readonly<Vec3> = Object.freeze({ x: 0, y: 0, z: -1 });
const tA = v3(), tB = v3(), tC = v3(), tD = v3(), tE = v3(), tF = v3();

/** A bead of charge: white through the middle, violet only at its edge. */
const BEAD: EffectParams = {
  element: 'lightning', intensity: 3, tile: [1, 1], scroll: [0, -1], softness: 0.5, erode: -0.5, fresnel: 0.5,
  heat: 1, heatMix: [0, -0.9, 0], heatBias: 1,
};
/** A straight thread of light (aim lines to the sky, the fold of Recess). */
const THREAD: EffectParams = {
  element: 'lightning', intensity: 2.2, tile: [1, 5], scroll: [0, -5], softness: 0.4, erode: -0.25, heat: 1, heatBias: 0.45,
};
/** The live arc of the fence: a tube no thicker than a finger. */
const ARC: EffectParams = {
  element: 'lightning', intensity: 3, tile: [1, 3], scroll: [0, -6], softness: 0.4, erode: -0.3, heat: 1, heatBias: 0.75,
  tubeRadius: [0.013, 0.013],
};
/** Plain copper, lit by the day like the ground it stands on. */
const POST: EffectParams = { color: COPPER, solid: true, lit: 1, intensity: 1, tile: [1, 1], scroll: [0, 0], softness: 0.02, erode: -1, heat: 0, heatBias: 0.75 };
const POST_DULL: EffectParams = { ...POST, color: 0x6e5a4c };
/** A ring of script: a hair-thin band broken into strokes. */
const SCRIPT: EffectParams = {
  element: 'lightning', intensity: 2.4, tile: [34, 1], scroll: [0.02, 0], softness: 0.12, erode: 0.38, heat: 1.4, heatBias: 0.3,
};
/** The same band unbroken. */
const HAIRLINE: EffectParams = { element: 'lightning', intensity: 2.2, tile: [8, 1], scroll: [0.1, 0], softness: 0.5, erode: -0.4, heat: 1, heatBias: 0.4 };
const GOLD_BAND: EffectParams = { color: GOLD, intensity: 1.7, tile: [10, 1], scroll: [0.05, 0], softness: 0.5, erode: -0.25 };
/** Static turning overhead: faint, so it is weather and not a lid. */
const CLOUD: EffectParams = {
  element: 'lightning', intensity: 1.1, alpha: 0.55, tile: [3, 1], scroll: [-0.35, 0], softness: 0.5, erode: 0.12, heat: 0.9, heatBias: 0.05,
};

// ---------------------------------------------------------------------------
// Particles (compiled once per object: keep them at module scope)
// ---------------------------------------------------------------------------

/** A pen-tick's worth of sparks. */
const TICK: ParticleDef = {
  shape: 'spark', count: 5, rate: 20, spread: 0.7, speed: [2, 6], life: [0.07, 0.16], size: [0.014, 0.024], stretch: 0.03,
  drag: 3, color: WHITE, colorMid: VIOLET, colorEnd: DEEP, colorMidAt: 0.4, intensity: 6, intensityEnd: 2, fadeIn: 0.01, fadeOut: 0.4,
};
/** What the hairpins spit while she holds a charge. */
const PIN_SPARKS: ParticleDef = {
  shape: 'spark', count: 3, rate: 10, spread: Math.PI, speed: [0.6, 2.2], life: [0.08, 0.2], jitter: 0.06,
  size: [0.014, 0.022], stretch: 0.04, drag: 2, gravity: 0.6, color: WHITE, colorMid: 0xffd9a0, colorEnd: COPPER, colorMidAt: 0.4,
  intensity: 5, intensityEnd: 2, fadeIn: 0.01, fadeOut: 0.5,
};
/** Sparks drawn in to her outline before she folds away. */
const GATHER: ParticleDef = {
  shape: 'spark', count: 14, rate: 110, spread: Math.PI, offset: [0.7, 1.1], speed: [-3.6, -2.4], life: [0.22, 0.3],
  size: [0.025, 0.045], stretch: 0.06, color: VIOLET, colorEnd: WHITE, intensity: 3, intensityEnd: 6, fadeIn: 0.3, fadeOut: 0.15,
};
/** The outline she leaves: sparks standing where she stood, then falling. */
const OUTLINE: ParticleDef = {
  shape: 'spark', count: 26, spread: Math.PI, speed: [0.1, 0.9], life: [0.25, 0.5], jitter: { x: 0.22, y: 0.8, z: 0.22 },
  size: [0.018, 0.03], stretch: 0.05, drag: 1, gravity: 4, color: WHITE, colorMid: VIOLET, colorEnd: DEEP, colorMidAt: 0.4,
  intensity: 5, intensityEnd: 1.5, fadeIn: 0.01, fadeOut: 0.5,
};
/** Motes of static hanging in the cloud. */
const STATIC: ParticleDef = {
  shape: 'star', count: 6, rate: 24, spread: Math.PI, speed: [0.1, 0.6], life: [0.4, 0.9], jitter: { x: 4.5, y: 0.3, z: 4.5 },
  size: [0.12, 0.26], sizeEnd: 0.4, drag: 1, rotation: [0, 0.8], color: WHITE, colorEnd: VIOLET, intensity: 2.6, intensityEnd: 1.2,
  fadeIn: 0.15, fadeOut: 0.5,
};

// ---------------------------------------------------------------------------
// Geometry of her own
// ---------------------------------------------------------------------------

/** Rings no wider than a brush stroke (the library's thinnest is a pulse, not a line). */
const HAIR_RING = ringGeometry(0.975, 72);
const FINE_RING = ringGeometry(0.95, 72);
/** Five long bands of static winding outward: the cloud of Capital Session. */
const CLOUD_BANDS = swirlGeometry(5, 1.15, 0.2, 0);

// ---------------------------------------------------------------------------
// What is remembered about each Honoria
// ---------------------------------------------------------------------------

const P_HAND = 0, P_CHEST = 1, P_FEET = 2;

/**
 * A point on a fighter's body that effects can `follow`: it looks the body up when it is read (once per frame of the
 * effects clock), so it needs nobody to move it. When the fighter is gone or down it stays where it was and says so.
 */
class BodyPoint implements Vec3like {
  /** Called once when the fighter can no longer be found alive. */
  onGone: (() => void) | null = null;
  private readonly p: Vec3 = v3();
  private stamp = NaN;

  constructor(private readonly st: HonState, private readonly part: number, private readonly up = 0) {}

  read(): Vec3 {
    const fx = this.st.fx, now = fx.vfx.time;
    if (now === this.stamp) return this.p;
    this.stamp = now;
    const f = fx.sim.fighters.get(this.st.id);
    if (!f || !f.alive) {
      const gone = this.onGone;
      this.onGone = null;
      if (gone) gone();
      return this.p;
    }
    const p = this.p;
    if (this.part === P_CHEST) fx.chest(f.id, p);
    else if (this.part === P_FEET) fx.feet(f.id, p);
    else fx.hand(f.id, 1, p);
    p.y += this.up;
    return p;
  }

  get x(): number { return this.read().x; }
  get y(): number { return this.read().y; }
  get z(): number { return this.read().z; }
}

interface HonState {
  readonly id: number;
  fx: FxCtx;
  /** Charge of the Summary Judgment that was just let go (its bar is drawn by the cue that follows). */
  charge: number;
  /** First person: the charge on her fingertips, and how many effects are holding it up. */
  finger: FingerSpark | null;
  fingerUses: number;
  /** The gold ring of Standing Order, while it is down. */
  order: MeshEffectHandle | null;
  feet: BodyPoint;
  /** Her strung fence: its middle and the unit vector along it (zero length = none known). */
  fx0: number; fy0: number; fz0: number; ftx: number; ftz: number;
  /** Where the fence last caught someone, and when: the arcs there go dark for a moment. */
  dimX: number; dimZ: number; dimAt: number;
  /** The post that carries the fence's hum (entity id, 0 = none). */
  hum: number;
  /** The lattice of her held guard. */
  lattice: GuardLattice | null;
}

const benches = new WeakMap<ISim, Map<number, HonState>>();

function stateOf(fx: FxCtx, id: number): HonState {
  let all = benches.get(fx.sim);
  if (!all) { all = new Map(); benches.set(fx.sim, all); }
  let st = all.get(id);
  if (!st) {
    const s = {
      id, fx, charge: 0.5, finger: null, fingerUses: 0, order: null,
      fx0: 0, fy0: 0, fz0: 0, ftx: 0, ftz: 0, dimX: 0, dimZ: 0, dimAt: -10, hum: 0, lattice: null,
    } as unknown as HonState;
    s.feet = new BodyPoint(s, P_FEET, 0.04);
    st = s;
    all.set(id, st);
  }
  st.fx = fx;
  return st;
}

/** The tips of her pointing fingers as others see them: a little beyond the hand, along her aim. */
function fingertips(fx: FxCtx, f: Fighter, out: Vec3): Vec3 {
  const aim = fx.sim.aimDir(f, tF);
  fx.hand(f.id, 1, out);
  out.x += aim.x * 0.14; out.y += aim.y * 0.14; out.z += aim.z * 0.14;
  return out;
}

/** Her hairpins: the back of the crown of her head. */
function hairpins(fx: FxCtx, f: Fighter, out: Vec3): Vec3 {
  fx.chest(f.id, out);
  const s = Math.sin(f.body.yaw), c = Math.cos(f.body.yaw);
  out.x += s * 0.1; out.y += f.body.height * 0.33; out.z += c * 0.1;
  return out;
}

/**
 * Where a line of hers starts for whoever is watching: for the fighter being played, the fingertip of the
 * first-person hand; for everyone else, the fingertips of her body.
 */
function lineStart(fx: FxCtx, st: HonState, dir: Vec3, fallback: Vec3, out: Vec3): Vec3 {
  const f = fx.sim.fighters.get(st.id);
  if (!f) return setV(out, fallback.x, fallback.y, fallback.z);
  if (fx.viewId === st.id) {
    if (st.finger && st.finger.tipWorld(fx, out)) return out;
    fx.hand(st.id, 1, out);
    out.x += dir.x * 0.12; out.y += dir.y * 0.12 + 0.05; out.z += dir.z * 0.12;
    return out;
  }
  return fingertips(fx, f, out);
}

// ---------------------------------------------------------------------------
// The charge on her fingertips, first person
// ---------------------------------------------------------------------------

interface FingerMats { bead: THREE.Material; ring: THREE.Material; arc: THREE.LineBasicMaterial; arcDark: THREE.LineBasicMaterial }
const fingerMats = new WeakMap<Vfx, FingerMats>();
function fingerMaterials(vfx: Vfx): FingerMats {
  let m = fingerMats.get(vfx);
  if (!m) {
    m = {
      bead: vfx.effectMaterial(BEAD),
      ring: vfx.effectMaterial(HAIRLINE),
      // each arc is drawn twice: violet that shows against a bright sky, white that shows against the dark
      arc: new THREE.LineBasicMaterial({ color: 0xf2ecff, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }),
      arcDark: new THREE.LineBasicMaterial({ color: DEEP, transparent: true, opacity: 0.85, depthWrite: false }),
    };
    // drawn with the arms: sorted against the fingers, never written into their depth
    m.bead.depthWrite = false;
    m.ring.depthWrite = false;
    m.ring.side = THREE.DoubleSide;
    fingerMats.set(vfx, m);
  }
  return m;
}

/** Where the arms put a held thing, in the palm's space: how the palm's joint is recognised. */
const HELD_Y = -0.02, HELD_Z = -0.07;
/** Length of the last joint of the pointing fingers for a hand of scale 1. */
const TIP_LEN = 0.045;
const ARCS = 3, ARC_STEPS = 5;
const palmToEye = new THREE.Matrix4(), eyeToPalm = new THREE.Matrix4(), tipToEye = new THREE.Matrix4();
const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3(), vD = new THREE.Vector3();

/**
 * The bead of charge that sits just off her two fingertips in first person, with hair-thin arcs crawling back
 * down the fingers as it grows. Small on purpose: at full charge it is the size of a thumbnail. It finds the
 * fingertips itself each time it is drawn (a held thing is only given the palm's position).
 */
class FingerSpark extends THREE.Group {
  /** 0–1: how much charge is on the fingers. */
  level = 0;
  /** Effects-clock time of the last tick (a Citation leaving): the bead flares for a moment. */
  tickAt = -10;
  private readonly bead: THREE.Mesh;
  private readonly corona: THREE.Mesh;
  private readonly arcs: THREE.LineSegments;
  private readonly arcsDark: THREE.LineSegments;
  private readonly arcPos: Float32Array;
  private palm: THREE.Object3D | null = null;
  private handScale = 1;
  private lookedAt = -10;
  /** The fingertip and the way the finger points, in the eye's space, as of `posedAt`. */
  private readonly tip = new THREE.Vector3();
  private readonly along = new THREE.Vector3(0, 1, 0);
  private posedAt = -10;

  constructor(private readonly st: HonState) {
    super();
    const mats = fingerMaterials(st.fx.vfx);
    this.bead = new THREE.Mesh(st.fx.vfx.geo.sphereLow, mats.bead);
    this.bead.renderOrder = RENDER_ORDER.firstPerson + 2;
    this.bead.frustumCulled = false;
    this.add(this.bead);
    // a hair-thin ring round the bead, facing the eye: the corona of a full charge
    this.corona = new THREE.Mesh(FINE_RING, mats.ring);
    this.corona.renderOrder = RENDER_ORDER.firstPerson + 2;
    this.corona.frustumCulled = false;
    this.add(this.corona);
    this.arcPos = new Float32Array(ARCS * ARC_STEPS * 6);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.arcPos, 3));
    this.arcsDark = new THREE.LineSegments(g, mats.arcDark);
    this.arcsDark.renderOrder = RENDER_ORDER.firstPerson + 3;
    this.arcsDark.frustumCulled = false;
    this.add(this.arcsDark);
    this.arcs = new THREE.LineSegments(g, mats.arc);
    this.arcs.renderOrder = RENDER_ORDER.firstPerson + 4;
    this.arcs.frustumCulled = false;
    this.add(this.arcs);
  }

  override updateMatrixWorld(force?: boolean): void {
    this.pose();
    super.updateMatrixWorld(force);
  }

  /** The fingertip as a point of the world that the world's camera draws where the first-person hand shows it. */
  tipWorld(fx: FxCtx, out: Vec3): boolean {
    const eye = this.parent as THREE.PerspectiveCamera | null;
    if (!eye) return false;
    // (it is posed when it is drawn: if nothing has drawn it yet this frame, find the fingertip now)
    if (fx.vfx.time !== this.posedAt) this.pose();
    const world = fx.camera as THREE.PerspectiveCamera;
    // the arms are drawn with their own field of view: keep the point's place on screen, not its place in space
    const k = world.isPerspectiveCamera && eye.isPerspectiveCamera ? Math.tan((world.fov * Math.PI) / 360) / Math.tan((eye.fov * Math.PI) / 360) : 1;
    vD.set(this.tip.x * k, this.tip.y * k, this.tip.z).applyMatrix4(world.matrixWorld);
    out.x = vD.x; out.y = vD.y; out.z = vD.z;
    return true;
  }

  /** True when `j` is the joint this is held at: the one that sees it exactly where the arms put held things. */
  private holds(j: THREE.Object3D): boolean {
    const rig = j.parent;
    if (!rig || rig.parent !== this.parent) return false;
    palmToEye.multiplyMatrices(rig.matrix, j.matrix);
    vA.copy(this.position).applyMatrix4(eyeToPalm.copy(palmToEye).invert());
    if (!(vA.z < -0.03) || Math.abs(vA.x) > 0.004 || Math.abs(vA.y / vA.z - HELD_Y / HELD_Z) > 0.03) return false;
    this.handScale = vA.z / HELD_Z;
    return true;
  }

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

  /** The first joint hung on `o` (its other children are the meshes of the part itself). */
  private static joint(o: THREE.Object3D): THREE.Object3D | null {
    for (let i = 0; i < o.children.length; i++) {
      const c = o.children[i] as THREE.Mesh;
      if (!c.isMesh) return c;
    }
    return null;
  }

  private pose(): void {
    const t = this.st.fx.vfx.time;
    const tip = this.tip, along = this.along;
    let found = false;
    if (this.findPalm(t)) {
      // palm → first finger joint → its last joint → the tip of it
      const a1 = FingerSpark.joint(this.palm!);
      const a2 = a1 ? FingerSpark.joint(a1) : null;
      if (a1 && a2) {
        tipToEye.multiplyMatrices(palmToEye, a1.matrix).multiply(a2.matrix);
        vA.set(0, 0, -TIP_LEN * this.handScale).applyMatrix4(tipToEye);
        vB.setFromMatrixPosition(tipToEye);
        vC.subVectors(vA, vB);
        const len = vC.length();
        if (len > 1e-4 && vA.distanceTo(this.position) < 0.4) {
          tip.copy(vA);
          along.copy(vC).divideScalar(len);
          found = true;
        }
      }
    }
    if (!found) {
      // (arms it does not know: a little above the palm)
      tip.set(this.position.x + 0.015, this.position.y + 0.15, this.position.z - 0.01);
      along.set(0, 1, 0);
    }
    this.posedAt = t;
    const level = this.level;
    const flare = Math.exp(-Math.max(0, t - this.tickAt) * 22);
    const on = level > 0.01 || flare > 0.05;
    this.bead.visible = on;
    this.corona.visible = on && level > 0.45;
    this.arcs.visible = this.arcsDark.visible = on && level > 0.25;
    if (!on) return;
    // the bead: a hard point just clear of the fingertip, trembling faster as it fills
    const r = (0.003 + 0.0035 * level) * (1 + 0.14 * Math.sin(t * (40 + 60 * level))) * (1 + 1.6 * flare);
    this.bead.position.set(tip.x + along.x * (0.01 + r) - this.position.x, tip.y + along.y * (0.01 + r) - this.position.y, tip.z + along.z * (0.01 + r) - this.position.z);
    this.bead.scale.setScalar(r);
    if (this.corona.visible) {
      this.corona.position.copy(this.bead.position);
      this.corona.scale.setScalar(0.008 + 0.012 * level);
      this.corona.rotation.z = t * 2.5;
    }
    if (!this.arcs.visible) return;
    // arcs: each starts in the bead and crawls back down the finger, redrawn some twenty times a second
    const n = level > 0.85 ? 3 : level > 0.6 ? 2 : 1;
    const frame = Math.floor(t * 22);
    // two directions across the finger
    vB.set(along.y, -along.x, 0);
    if (vB.lengthSq() < 1e-6) vB.set(1, 0, 0);
    vB.normalize();
    vC.crossVectors(along, vB);
    const reach = 0.018 + 0.014 * level, wander = 0.008 + 0.008 * level;
    const a = this.arcPos;
    let o = 0;
    const bx = this.bead.position.x, by = this.bead.position.y, bz = this.bead.position.z;
    // (kept on the side of the finger that faces the eye: inside it they would not be seen)
    vD.copy(tip).normalize().multiplyScalar(-0.03 * this.handScale);
    for (let i = 0; i < n; i++) {
      let px = bx, py = by, pz = bz;
      for (let k = 1; k <= ARC_STEPS; k++) {
        const ju = (rand01(frame + i * 31, k) - 0.5) * 2 * wander, jv = (rand01(frame + i * 31, k + 16) - 0.5) * 2 * wander;
        const d = k * reach;
        const qx = bx - along.x * d + vB.x * ju + vC.x * jv * 0.3 + vD.x, qy = by - along.y * d + vB.y * ju + vC.y * jv * 0.3 + vD.y, qz = bz - along.z * d + vB.z * ju + vC.z * jv * 0.3 + vD.z;
        a[o++] = px; a[o++] = py; a[o++] = pz;
        a[o++] = qx; a[o++] = qy; a[o++] = qz;
        px = qx; py = qy; pz = qz;
      }
    }
    this.arcs.geometry.setDrawRange(0, n * ARC_STEPS * 2);
    (this.arcs.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
}

/** Take up (`+1`) or let go of (`-1`) the first-person finger charge. Returns it while it is in the hand. */
function useFinger(st: HonState, by: 1 | -1): FingerSpark | null {
  const fx = st.fx;
  st.fingerUses = Math.max(0, st.fingerUses + by);
  let fs = st.finger;
  const mine = fx.viewId === st.id && fx.sim.fighters.has(st.id);
  if (st.fingerUses > 0 && mine) {
    if (!fs) fs = st.finger = new FingerSpark(st);
    if (fs.parent === null && !fx.fpHold(st.id, 1, fs)) return null;
    return fs;
  }
  if (fs && fs.parent !== null) fx.fpRelease(fs);
  if (fs && st.fingerUses === 0) fs.level = 0;
  return null;
}

// ---------------------------------------------------------------------------
// Lines of lightning
// ---------------------------------------------------------------------------

/** A hard, straight bar of light from `a` to `b`. */
function bar(vfx: Vfx, a: Vec3, b: Vec3, width: number, life: number, hold: number, core: number, intensity: number, color: number, coreColor: number): void {
  const r = vfx.ribbon({
    mode: 'strip', width, life, hold, color, coreColor, intensity, core, edgePower: 2.4, erode: [-0.1, 1.05], softness: 0.15,
    noiseTile: [0.3, 0.5], noiseSpeed: 3, taper: 'ends',
  });
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const k = i / n;
    r.push(setV(tF, a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k));
  }
  r.end();
}

/** One thin arc of her lightning between two points: no forks, a hand's width of wander whatever its length. */
function arc(vfx: Vfx, a: Vec3, b: Vec3, width: number, life: number, seed: number, wander = 0.1, impact = false): void {
  const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  if (len < 0.05) return;
  vfx.lightning({ from: a, to: b, seed, width, life, forks: 0, color: VIOLET, jaggedness: Math.min(0.12, wander / len), flickers: 3, impact });
}

/** The gavel: one flat crack and its echo. `size` 1 = Summary Judgment's end. */
function gavel(fx: FxCtx, pos: Vec3 | null, size: number): void {
  sfx(fx.audio, 'lightning.impact.heavy', pos, 0.95 * size, 0.85);
  sfx(fx.audio, 'hit.heavy', pos, 0.45 * size, 0.6);
  sfx(fx.audio, 'thunder.near', pos, 0.8 * size, 1);
  sfx(fx.audio, 'thunder.far', pos, 0.5 * size, 1, 0.3);
}

/** A clerk's pen-tick. */
function tick(fx: FxCtx, pos: Vec3 | null, volume: number, pitch: number, delay = 0): void {
  sfx(fx.audio, 'hit.tick', pos, volume, pitch, delay);
}

// ---------------------------------------------------------------------------
// Citation (strike)
// ---------------------------------------------------------------------------

const NEEDLE_POINTS = 6;
/** The needle itself: finger-thick, drawn to a point behind. */
const NEEDLE: EffectParams = { ...ARC, intensity: 3.2, tubeRadius: [0.017, 0.017], tubeTaper: [0.75, 0.05] };
const NEEDLE_THIRD: EffectParams = { ...ARC, intensity: 3.8, tubeRadius: [0.026, 0.026], tubeTaper: [0.75, 0.05] };
const needlePts: Vec3[] = [];
for (let i = 0; i < NEEDLE_POINTS; i++) needlePts.push(v3());

/**
 * A needle of lightning: a metre long, no thicker than a finger, jittering by a hand's width as it goes. It is a
 * shape carried with the shot and not a trail left behind it: at this speed a trail would be gone between frames.
 */
class Needle implements EntityView<Projectile> {
  private readonly body: MeshEffectHandle;
  private readonly glow: RibbonHandle | null;
  private readonly head: MeshEffectHandle;
  private readonly light: LightHandle | null;
  private readonly dir: Vec3 = v3(0, 0, -1);
  private readonly long: number;
  private n = 0;

  constructor(private readonly fx: FxCtx, p: Projectile, private readonly third: boolean) {
    const vfx = fx.vfx;
    unit(p.vel, this.dir, FORWARD);
    this.long = third ? 1.3 : 1;
    this.lay(p);
    this.body = vfx.meshEffect({ geometry: vfx.geo.tube, material: third ? NEEDLE_THIRD : NEEDLE, position: needlePts[0], path: needlePts, life: Infinity, intro: 0.01 });
    // a breath of violet left in the air behind it (not on low: the needle is the thing to read)
    this.glow = fx.quality === 'low' ? null : vfx.ribbon({ width: third ? 0.16 : 0.1, life: 0.09, color: DEEP, coreColor: VIOLET, intensity: 1.2, alpha: 0.6, core: 0.3, softness: 0.5, minStep: 0.2 });
    this.head = vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: BEAD, position: p.pos, life: Infinity, intro: 0.02 });
    this.head.setScale(third ? 0.05 : 0.03);
    // only the third is worth a light: they come three a second
    this.light = third ? vfx.light({ pos: p.pos, color: VIOLET, intensity: 10, distance: 5, life: Infinity, decay: 0 }) : null;
  }

  /** Lay the needle out behind the shot's point, wandering a hand's width between its ends. */
  private lay(p: Projectile): void {
    const pos = p.pos, d = this.dir;
    // across its flight, for the jitter
    const ax = -d.z, az = d.x;
    const long = Math.min(this.long, p.travelled + 0.2);
    const seed = p.id * 7 + this.n++;
    for (let i = 0; i < NEEDLE_POINTS; i++) {
      const back = (1 - i / (NEEDLE_POINTS - 1)) * long;
      const free = i > 0 && i < NEEDLE_POINTS - 1;
      const j = free ? (rand01(seed, i) - 0.5) * 0.09 : 0, jy = free ? (rand01(seed, i + 50) - 0.5) * 0.09 : 0;
      setV(needlePts[i], pos.x - d.x * back + ax * j, pos.y - d.y * back + jy, pos.z - d.z * back + az * j);
    }
  }

  update(_dt: number, p: Projectile): void {
    if (p.stopped) return;
    unit(p.vel, this.dir, this.dir);
    this.lay(p);
    this.body.setPath(needlePts);
    this.glow?.push(p.pos);
    this.head.setPosition(p.pos);
    this.light?.setPosition(p.pos);
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    const fx = this.fx, vfx = fx.vfx;
    this.body.stop(0.03);
    this.glow?.end();
    this.head.stop(0.04);
    this.light?.stop(0.08);
    const back = setV(tA, -this.dir.x, -this.dir.y, -this.dir.z);
    const s = this.third ? 1.5 : 1;
    switch (reason) {
      case 'world': {
        const n = normal ?? back;
        puff(vfx, TICK, pos, fitToEye(pos, 1.6 * s, 0.5, 0.2), undefined, 1.5 * s, n);
        flashAt(vfx, pos, fitToEye(pos, 0.2 * s, 0.08, 0.03), WHITE, 0.06, false);
        stamp(vfx, 'scorch', pos, 0.14 * s, 5, undefined, 0.7);
        sfx(fx.audio, 'lightning.impact.light', pos, 0.4 * s, this.third ? 1.2 : 1.6);
        break;
      }
      case 'hit':
        // the hit itself draws the impact: here only the needle's point going in
        puff(vfx, TICK, pos, fitToEye(pos, 1.4 * s, 0.5, 0.2), undefined, s, back);
        break;
      case 'turned':
        flashAt(vfx, pos, 0.3, WHITE, 0.08, false);
        ring(vfx, pos, fitToEye(pos, 0.7, 0.5, 0.15), VIOLET, 0.2, 3, 0, back, 0);
        break;
      case 'destroyed':
      case 'reaction':
        puff(vfx, TICK, pos, 1.2, undefined, 1);
        break;
      default:
        break;
    }
  }
}

skinProjectile('honoria.citation', (fx, p) => new Needle(fx, p, false));
skinProjectile('honoria.citationThird', (fx, p) => new Needle(fx, p, true));

skinAction('honoria.citation', (fx, ev) => {
  const id = ev.f.id;
  const st = stateOf(fx, id);
  const mine = fx.viewId === id;
  if (ev.phase === 'windup') {
    // the two fingers come up: a bead no bigger than a pinhead gathers on them
    const fs = useFinger(st, 1);
    if (fs) fs.level = Math.max(fs.level, 0.12);
    return { end() { useFinger(st, -1); } };
  }
  if (ev.phase !== 'release') return;
  const third = ev.step === 2;
  const aim = fx.sim.aimDir(ev.f, tB);
  // tick… tick… and the third with a snap
  const at = fingertips(fx, ev.f, tC);
  const where = mine ? null : at;
  tick(fx, where, third ? 0.7 : 0.5, third ? 1.25 : 1.7 + ev.step * 0.12);
  sfx(fx.audio, 'lightning.cast.light', where, third ? 0.6 : 0.3, third ? 1.15 : 1.6);
  if (third) sfx(fx.audio, 'lightning.impact.light', where, 0.4, 1.7);
  if (!mine) {
    puff(fx.vfx, TICK, at, third ? 1.6 : 1, undefined, third ? 1.6 : 1, aim);
    flashAt(fx.vfx, at, third ? 0.22 : 0.13, WHITE, 0.05, false);
    return;
  }
  fx.feel.kick(third ? 0.4 : 0.15, 0);
  // her own fingertip flares for the length of the tick and settles while the hand stays up
  const fs = useFinger(st, 1);
  if (fs) { fs.tickAt = fx.vfx.time; fs.level = third ? 0.3 : 0.12; }
  return {
    update(dt) { if (fs) fs.level = Math.max(0, fs.level - dt * 0.6); },
    end() { useFinger(st, -1); },
  };
});

skinHit('honoria.citation', (fx, res) => {
  if (res.flags & (HitFlag.Blocked | HitFlag.Dodged | HitFlag.Immune)) return;
  // a pin-prick of white where it went in
  puff(fx.vfx, 'flashStar', res.point, fitToEye(res.point, 0.28, 0.2, 0.04), VIOLET);
});

// ---------------------------------------------------------------------------
// Summary Judgment (heavy)
// ---------------------------------------------------------------------------

const CORONA_SCALE: Curve = [0.4, 1, 'outCubic'];
const AIM_STEPS = 10;

/** The hold: the charge on her fingers grows, her hairpins climb from sparks to a corona, the whine rises. */
class JudgmentCharge implements ActionView {
  private readonly st: HonState;
  private readonly f: Fighter;
  private readonly mine: boolean;
  private readonly fs: FingerSpark | null;
  private readonly bead: MeshEffectHandle | null;
  private readonly pins: ParticleEmitter | null;
  private readonly light: LightHandle | null;
  private readonly loop: LoopHandle;
  private corona: MeshEffectHandle | null = null;
  private readonly at: Vec3 = v3();
  private t = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, ev: ActionEvent) {
    const vfx = fx.vfx;
    const st = this.st = stateOf(fx, ev.f.id);
    this.f = ev.f;
    const mine = this.mine = fx.viewId === ev.f.id;
    this.fs = useFinger(st, 1);
    fingertips(fx, ev.f, this.at);
    // seen from outside: a bead on the fingertips and her hairpins spitting
    this.bead = mine ? null : vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: BEAD, position: this.at, life: Infinity, intro: 0.1 });
    this.pins = mine ? null : vfx.emitter(PIN_SPARKS);
    // (not for the viewed fighter: a light on her own hand would bleach the arm)
    this.light = mine ? null : vfx.light({ pos: this.at, color: VIOLET, intensity: 2, distance: 4, life: Infinity, decay: 0, flicker: 0.2 });
    this.loop = sfxLoop(fx.audio, 'lightning.charge', mine ? null : this.at, 0.2, 0.8);
    this.update(0, ev.charge);
  }

  update(dt: number, charge: number): void {
    if (this.done) return;
    this.t += dt;
    const fx = this.fx, f = this.f;
    const lead = Math.min(1, this.t / 0.2);
    if (this.fs) this.fs.level = (0.2 + 0.8 * charge) * lead;
    const at = fingertips(fx, f, this.at);
    if (this.bead) {
      this.bead.setPosition(at);
      this.bead.setScale((0.014 + 0.022 * charge) * lead * (1 + 0.12 * Math.sin(this.t * (30 + 50 * charge))));
    }
    if (this.light) {
      // (held out ahead of the fingers: next to her face it would bleach it)
      const aim = fx.sim.aimDir(f, tB);
      this.light.setPosition(setV(tC, at.x + aim.x * 0.7, at.y + aim.y * 0.7, at.z + aim.z * 0.7));
      this.light.setIntensity(1 + 4 * charge);
    }
    if (this.pins) {
      const pin = hairpins(fx, f, tA);
      this.pins.position.set(pin.x, pin.y, pin.z);
      this.pins.rate = 8 + 50 * charge;
      // past three-quarters the sparks steady into a thin ring of light over the pins
      if (charge > 0.75 && !this.corona && fx.quality !== 'low') {
        this.corona = fx.vfx.meshEffect({ geometry: FINE_RING, material: HAIRLINE, position: pin, direction: UP, scale: CORONA_SCALE, spin: 3, life: Infinity, intro: 0.25 });
        this.corona.setScale(0.17);
      }
      this.corona?.setPosition(setV(tB, pin.x, pin.y + 0.03, pin.z));
    }
    if (!this.mine) this.loop.setPos(at);
    this.loop.setPitch(0.8 + 1.0 * charge);
    this.loop.setVolume(0.2 + 0.45 * charge);
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    useFinger(this.st, -1);
    this.bead?.stop(0.06);
    this.pins?.stop();
    this.corona?.stop(0.3);
    this.light?.stop(0.1);
    this.loop.stop(0.05);
  }
}

skinAction('honoria.summaryJudgment', (fx, ev) => {
  const id = ev.f.id;
  const st = stateOf(fx, id);
  const mine = fx.viewId === id;
  if (ev.phase === 'windup') return new JudgmentCharge(fx, ev);
  if (ev.phase !== 'release') return;
  // the bar itself is drawn by the `honoria.summaryJudgment` cue that follows: here the hand's part of it
  const c = st.charge = ev.charge;
  const at = fingertips(fx, ev.f, tC);
  gavel(fx, mine ? null : at, 0.75 + 0.25 * c);
  if (mine) {
    fx.feel.kick(2.4 * (0.6 + 0.4 * c), 0);
    fx.feel.punchFov(3 + 2 * c);
  }
  fx.feel.shake(0.3 + 0.3 * c, at);
  // she lowers the hand for a long moment: what is left on the fingers bleeds away
  const fs = useFinger(st, 1);
  if (fs) { fs.level = 0.7; fs.tickAt = fx.vfx.time; }
  const pins = mine ? null : fx.vfx.emitter(PIN_SPARKS);
  if (pins) pins.rate = 30;
  let t = 0;
  return {
    update(dt) {
      t += dt;
      if (fs) fs.level = Math.max(0, 0.7 - t * 1.2);
      if (pins) {
        const pin = hairpins(fx, ev.f, tA);
        pins.position.set(pin.x, pin.y, pin.z);
        pins.rate = Math.max(0, 30 - t * 50);
      }
    },
    end() { useFinger(st, -1); pins?.stop(); },
  };
});

skinCue('honoria.summaryJudgmentAim', (fx, cue) => {
  const vfx = fx.vfx;
  const st = stateOf(fx, cue.owner);
  const dir = unit(cue.dir, tB, FORWARD);
  const len = cue.scale > 0 ? cue.scale : 60;
  const to = setV(tC, cue.pos.x + dir.x * len, cue.pos.y + dir.y * len, cue.pos.z + dir.z * len);
  const from = lineStart(fx, st, dir, cue.pos, tD);
  // a hair of violet from the fingertips to what she is looking at, redrawn with every refresh
  const life = Math.max(0.1, cue.dur);
  // (it outlasts the wait for the next refresh, so the line never blinks)
  const d = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  if (fx.viewId === cue.owner) {
    // her own eye is a hand's length from where it starts: it narrows toward her so it is the same hair all the way
    const line = vfx.ribbon({ mode: 'strip', width: Math.max(0.05, d * 0.0045), life: 0.12, hold: life, color: DEEP, coreColor: VIOLET, intensity: 2, opaque: 0.7, core: 0.6, softness: 0.5, taper: 'head' });
    for (let i = 0; i <= AIM_STEPS; i++) {
      const k = Math.pow(1 - i / AIM_STEPS, 0.7);
      line.push(setV(tA, from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k, from.z + (to.z - from.z) * k));
    }
    line.end();
    // …and the first arm's length of it, where that taper would lose it
    const near = Math.min(0.9, d);
    const lead = vfx.ribbon({ mode: 'strip', width: 0.0028, life: 0.12, hold: life, color: DEEP, coreColor: VIOLET, intensity: 2, opaque: 0.7, core: 0.6, softness: 0.5, taper: 'none' });
    lead.push(from);
    lead.push(setV(tA, from.x + dir.x * near * 0.5, from.y + dir.y * near * 0.5, from.z + dir.z * near * 0.5));
    lead.push(setV(tA, from.x + dir.x * near, from.y + dir.y * near, from.z + dir.z * near));
    lead.end();
  } else {
    const line = vfx.ribbon({ mode: 'strip', width: 0.05, life: 0.12, hold: life, color: DEEP, coreColor: VIOLET, intensity: 2, opaque: 0.7, core: 0.6, softness: 0.5, taper: 'none' });
    line.push(from);
    line.push(setV(tA, (from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2));
    line.push(to);
    line.end();
  }
  // and a point of light where it rests, kept visible however far off that is
  if (len < 59.5) flashAt(vfx, to, 0.05 + 0.006 * eyeDistance(to), VIOLET, life, false);
});

skinCue('honoria.summaryJudgment', (fx, cue) => {
  const vfx = fx.vfx;
  const st = stateOf(fx, cue.owner);
  const mine = fx.viewId === cue.owner;
  const c = st.charge;
  const dir = unit(cue.dir, tB, FORWARD);
  const len = cue.scale > 0 ? cue.scale : 60;
  const to = setV(tC, cue.pos.x + dir.x * len, cue.pos.y + dir.y * len, cue.pos.z + dir.z * len);
  const from = lineStart(fx, st, dir, cue.pos, tD);
  const life = Math.max(0.2, cue.dur);
  // the line becomes a white bar as thick as an arm: dead straight, hard-edged, gone in a quarter of a second
  bar(vfx, from, to, 0.34 + 0.22 * c, life * 0.55, life * 0.5, 0.42, 3, VIOLET, WHITE);
  // …and what it leaves in the air: a violet seam that takes most of a second to close
  bar(vfx, from, to, 0.07, 0.6, 0.25, 0.5, 1.3, DEEP, VIOLET);
  if (fx.quality !== 'low' && len > 4) {
    // one thin arc winds along it as it goes (for her own eye it starts well out: at arm's length a hand's width
    // of wander would cross the whole view)
    const lead = mine ? 3 : 0.3;
    arc(vfx, setV(tA, from.x + dir.x * lead, from.y + dir.y * lead, from.z + dir.z * lead), to, 0.16, 0.3, cue.owner * 7 + Math.floor(fx.time * 10), 0.22);
  }
  if (!mine) {
    flashAt(vfx, from, 0.22 + 0.12 * c, WHITE, 0.07, false);
    puff(vfx, 'lightningSparks', from, 0.6, undefined, 0.5, dir);
  }
});

skinCue('honoria.summaryJudgmentEnd', (fx, cue) => {
  const vfx = fx.vfx;
  const c = cue.scale;
  const pos = cue.pos;
  const dir = unit(cue.dir, tB, FORWARD);
  const back = setV(tC, -dir.x, -dir.y, -dir.z);
  // where it stops: one white frame, a cross of light, a ring thrown back along the bar, and a burn
  flashAt(vfx, pos, fitToEye(pos, 0.35 + 0.2 * c, 0.2, 0.15), WHITE, 0.08, true);
  puff(vfx, 'flashStar', pos, fitToEye(pos, 1.1 + 0.6 * c, 0.3, 0.2), VIOLET);
  ring(vfx, pos, fitToEye(pos, 0.8 + 0.6 * c, 0.4, 0.2), VIOLET, 0.3, 3, 0, back, 0);
  puff(vfx, 'lightningSparks', pos, 1, undefined, 0.8 + 0.6 * c, back);
  stamp(vfx, 'scorch', pos, 0.7 + 0.5 * c, 9);
  // thin arcs crawl out across whatever it struck
  const n = fx.quality === 'low' ? 2 : 4;
  // (two directions across the bar)
  const ux = Math.abs(dir.y) > 0.9 ? 1 : -dir.z, uz = Math.abs(dir.y) > 0.9 ? 0 : dir.x;
  const ul = Math.hypot(ux, uz) || 1;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand01(i, 3);
    const r = 0.8 + 0.9 * rand01(i, 9) + 0.5 * c;
    const ca = Math.cos(a) * r, sa = Math.sin(a) * r;
    // the second direction is up, tilted off the bar: good enough for a crawl
    setV(tA, pos.x + (ux / ul) * ca + back.x * 0.15, pos.y + sa * (1 - Math.abs(dir.y)) + back.y * 0.15, pos.z + (uz / ul) * ca + back.z * 0.15);
    arc(vfx, pos, tA, 0.12, 0.28, i + 11, 0.16);
  }
  sfx(fx.audio, 'lightning.impact.heavy', pos, 0.7 + 0.3 * c, 1.0);
  sfx(fx.audio, 'thunder.far', pos, 0.5, 0.9, 0.2);
  fx.feel.shake(0.45 + 0.35 * c, pos);
});

/**
 * The leading edge of the bar. It is gone within a fifth of a second and the cues draw all of it, so this shows
 * only the rare bar that is Turned and comes back at her.
 */
skinProjectile('honoria.summaryJudgment', (fx, p) => {
  let line: RibbonHandle | null = null;
  return {
    update(_dt: number, e: Projectile) {
      if (e.turns <= 0) return;
      if (!line) line = fx.vfx.ribbon({ width: 0.3, life: 0.12, color: VIOLET, coreColor: WHITE, intensity: 3, core: 0.45, edgePower: 2.2, softness: 0.2 });
      line.push(e.pos);
    },
    end(reason: RemoveReason, pos: Vec3) {
      line?.end();
      if (reason === 'turned') {
        flashAt(fx.vfx, pos, fitToEye(pos, 0.8, 0.2, 0.1), WHITE, 0.1, false);
        ring(fx.vfx, pos, fitToEye(pos, 1.6, 0.5, 0.2), VIOLET, 0.25, 3, 0, unit(p.vel, tA, FORWARD), 0);
      }
    },
  };
});

skinHit('honoria.summaryJudgment', (fx, res) => {
  if (res.flags & (HitFlag.Dodged | HitFlag.Immune)) return;
  // the sentence carried out: the bar goes on through and the body is outlined for a frame
  const d = unit(res.dir, tA, FORWARD);
  puff(fx.vfx, OUTLINE, res.point, fitToEye(res.point, 1, 0.3, 0.2), undefined, 0.7, d, setV(tB, d.x * 3, 0, d.z * 3));
});

// ---------------------------------------------------------------------------
// Arc Fence (signature)
// ---------------------------------------------------------------------------

const FENCE_POSTS = 8;
const POST_HEIGHT = 1.05;
const POST_SHAPE: Readonly<Vec3> = Object.freeze({ x: 0.022, y: 0.022, z: POST_HEIGHT });
const ARC_POINTS = 7;
const RISE: Curve = [0.05, 1, 'outCubic'];

skinAction('honoria.arcFence', (fx, ev) => {
  const id = ev.f.id;
  const st = stateOf(fx, id);
  const mine = fx.viewId === id;
  if (ev.phase === 'windup') {
    // the two fingers are drawn sideways, a little charge on them
    const fs = useFinger(st, 1);
    if (fs) fs.level = 0.35;
    tick(fx, mine ? null : fingertips(fx, ev.f, tA), 0.4, 1.3);
    return { end() { useFinger(st, -1); } };
  }
  if (ev.phase !== 'release') return;
  sfx(fx.audio, 'lightning.cast.light', mine ? null : fingertips(fx, ev.f, tA), 0.5, 0.9);
  if (mine) fx.feel.kick(0.2, 0.6);
});

skinCue('honoria.arcFence', (fx, cue) => {
  const vfx = fx.vfx;
  const st = stateOf(fx, cue.owner);
  const t = flatDir(cue.dir, tB);
  st.fx0 = cue.pos.x; st.fy0 = cue.pos.y; st.fz0 = cue.pos.z; st.ftx = t.x; st.ftz = t.z;
  const len = cue.scale > 0 ? cue.scale : 8;
  // the stringing: posts come up out of the ground dull, a metre apart; the fence's own posts replace them when
  // it comes alive
  for (let i = 0; i < FENCE_POSTS; i++) {
    const k = ((i + 0.5) / FENCE_POSTS - 0.5) * len;
    const x = cue.pos.x + t.x * k, z = cue.pos.z + t.z * k;
    setV(tA, x, Math.max(fx.ground(x, z), cue.pos.y - 1.5) - 0.02, z);
    vfx.meshEffect({ geometry: vfx.geo.cylinder, material: POST_DULL, position: tA, direction: UP, shape: POST_SHAPE, scale: RISE, life: 0.46, delay: 0.03 * Math.abs(i - 3.5) });
    if (i % 2 === 0) puff(vfx, 'dust', tA, 0.5, undefined, 0.5);
  }
  sfx(fx.audio, 'lightning.construct.rise', cue.pos, 0.7, 1.15);
  // …then light
  sfx(fx.audio, 'lightning.cast.heavy', cue.pos, 0.45, 1.4, 0.4);
});

const arcPts: Vec3[] = [];
for (let i = 0; i < ARC_POINTS; i++) arcPts.push(v3());

/** One post of the live fence and the arc strung half a metre to either side of it. */
class FencePost implements EntityView<Zone> {
  private readonly st: HonState;
  private readonly post: MeshEffectHandle;
  private readonly cap: MeshEffectHandle | null;
  private arcFx: MeshEffectHandle | null = null;
  private loop: LoopHandle | null = null;
  private readonly top: Vec3 = v3();
  /** Unit vector along the fence. */
  private readonly tx: number;
  private readonly tz: number;
  private redraw = 0;
  private frame = 0;
  private darkUntil = -1;
  private id = 0;

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx;
    const st = this.st = stateOf(fx, z.owner);
    // the fence runs along the zone's local X: to the right of the way she faced
    this.tx = Math.cos(z.yaw);
    this.tz = -Math.sin(z.yaw);
    this.post = vfx.meshEffect({ geometry: vfx.geo.cylinder, material: POST, position: setV(tA, z.pos.x, z.pos.y - 0.02, z.pos.z), direction: UP, shape: POST_SHAPE, life: Infinity, intro: 0.01 });
    setV(this.top, z.pos.x, z.pos.y + POST_HEIGHT, z.pos.z);
    this.cap = fx.quality === 'low' ? null : vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: BEAD, position: this.top, life: Infinity, intro: 0.08 });
    this.cap?.setScale(0.04);
    // it lights: a pin of white on the post and the arc snapping out from it
    flashAt(vfx, this.top, 0.16, WHITE, 0.07, false);
    this.string(z);
    this.id = z.id;
    this.hum(z);
  }

  /** One post carries the hum of the whole fence: this one, if none does. */
  private hum(z: Zone): void {
    const st = this.st;
    if (st.hum !== 0) return;
    st.hum = z.id;
    const known = st.ftx !== 0 || st.ftz !== 0;
    this.loop = sfxLoop(this.fx.audio, 'lightning.zone', setV(tA, known ? st.fx0 : z.pos.x, z.pos.y + 0.8, known ? st.fz0 : z.pos.z), 0.4, 1.25);
  }

  /** Lay the arc out afresh: it hangs from the post, sags toward its neighbours and wanders a hand's width. */
  private string(z: Zone): void {
    const f = this.frame++;
    for (let i = 0; i < ARC_POINTS; i++) {
      const k = i / (ARC_POINTS - 1) - 0.5;
      const pinned = i === (ARC_POINTS - 1) / 2;
      const jy = pinned ? 0 : (rand01(z.id + f * 13, i) - 0.5) * 0.08, jn = pinned ? 0 : (rand01(z.id + f * 13, i + 40) - 0.5) * 0.08;
      setV(arcPts[i], z.pos.x + this.tx * k - this.tz * jn, z.pos.y + POST_HEIGHT - 0.1 - 0.3 * Math.abs(k) + jy, z.pos.z + this.tz * k + this.tx * jn);
    }
    if (this.arcFx) this.arcFx.setPath(arcPts);
    else this.arcFx = this.fx.vfx.meshEffect({ geometry: this.fx.vfx.geo.tube, material: ARC, position: arcPts[0], path: arcPts, life: Infinity, intro: 0.05 });
  }

  update(dt: number, z: Zone): void {
    const st = this.st, now = this.fx.time;
    // (a fence restrung while the old one still stood: the old post took the hum away with it)
    if (st.hum === 0) this.hum(z);
    // where it has just caught someone the arc goes out, and relights
    if (now - st.dimAt < 0.05 && this.darkUntil < now && Math.hypot(z.pos.x - st.dimX, z.pos.z - st.dimZ) < 1.2) {
      this.darkUntil = now + 0.45;
      this.arcFx?.stop(0.04);
      this.arcFx = null;
    }
    if (now < this.darkUntil) return;
    this.redraw -= dt;
    if (this.redraw > 0 && this.arcFx) return;
    this.redraw = 0.05;
    this.string(z);
  }

  end(reason: RemoveReason): void {
    const fx = this.fx;
    this.post.stop(0.25);
    this.cap?.stop(0.1);
    this.arcFx?.stop(0.08);
    if (this.loop) {
      if (this.st.hum === this.id) this.st.hum = 0;
      this.loop.stop(0.15);
      if (reason !== 'cancel') sfx(fx.audio, 'lightning.construct.break', this.top, 0.5, 1.2);
    }
    if (reason !== 'cancel') puff(fx.vfx, TICK, this.top, 1, undefined, 1, UP);
  }
}
skinZone('honoria.arcFence', (fx, z) => new FencePost(fx, z));

skinCue('honoria.arcFenceShock', (fx, cue) => {
  const vfx = fx.vfx;
  const st = stateOf(fx, cue.owner);
  const pos = cue.pos;
  // the fence reaches for whoever crossed: two thin arcs from the wire either side of them
  let qx = pos.x, qz = pos.z;
  const known = st.ftx !== 0 || st.ftz !== 0;
  if (known) {
    const s = Math.max(-4, Math.min(4, (pos.x - st.fx0) * st.ftx + (pos.z - st.fz0) * st.ftz));
    qx = st.fx0 + st.ftx * s; qz = st.fz0 + st.ftz * s;
  }
  const wire = (known ? fx.ground(qx, qz) : pos.y - 1.1) + POST_HEIGHT - 0.2;
  for (let i = -1; i <= 1; i += 2) {
    setV(tA, qx + st.ftx * 0.5 * i, wire, qz + st.ftz * 0.5 * i);
    arc(vfx, tA, pos, 0.22, 0.3, cue.target * 5 + i, 0.14, i === 1);
  }
  st.dimX = qx; st.dimZ = qz; st.dimAt = fx.time;
  flashAt(vfx, pos, fitToEye(pos, 0.7, 0.2, 0.1), WHITE, 0.09, true);
  puff(vfx, OUTLINE, pos, fitToEye(pos, 1, 0.3, 0.2), undefined, 0.8);
  // a loud zap
  sfx(fx.audio, 'lightning.impact.heavy', pos, 0.8, 1.45);
  sfx(fx.audio, 'status.shock', pos, 0.6, 1);
  fx.feel.shake(0.3, pos);
});

// ---------------------------------------------------------------------------
// Warning rings and the bolts that fall into them (Warrant, Capital Session)
// ---------------------------------------------------------------------------

/** How high above its ring a bolt of hers starts (the kit's bolt height). */
const SKY = 40;
const THREAD_SHAPE = v3(0.02, 0.02, SKY);

/**
 * A warning ring: a hair-thin circle of script at the reach, a second one tightening inside it, and a thread
 * from the sky to its centre where the bolt will come down. (The shared telegraph circle is drawn under it.)
 */
class Summons implements EntityView<Zone> {
  private readonly rim: MeshEffectHandle;
  private readonly inner: MeshEffectHandle;
  private readonly thread: MeshEffectHandle | null;
  private readonly at: Vec3 = v3();
  private readonly life: number;
  private t = 0;

  constructor(private readonly fx: FxCtx, z: Zone, warrant: boolean) {
    const vfx = fx.vfx;
    const r = z.radius;
    const life = this.life = Math.max(0.2, z.until - fx.time);
    setV(this.at, z.pos.x, Math.max(z.pos.y, fx.ground(z.pos.x, z.pos.z)) + 0.07, z.pos.z);
    this.rim = vfx.meshEffect({ geometry: HAIR_RING, material: SCRIPT, position: this.at, direction: UP, spin: 0.35, life: Infinity, intro: 0.15 });
    this.rim.setScale(r);
    this.inner = vfx.meshEffect({ geometry: FINE_RING, material: HAIRLINE, position: this.at, direction: UP, life: Infinity, intro: 0.1 });
    this.inner.setScale(r);
    this.thread = fx.quality === 'low' ? null : vfx.meshEffect({ geometry: vfx.geo.cylinder, material: THREAD, position: this.at, direction: UP, shape: THREAD_SHAPE, life: Infinity, intro: life });
    if (warrant) {
      // the writ is burned into the ground, and the clerk counts it down: tick… tick, tick-tick-tick
      stamp(vfx, 'rune', this.at, r * 0.45, life + 0.3, VIOLET, 0.9);
      const beats = [0, 0.36, 0.62, 0.8, 0.92];
      for (let i = 0; i < beats.length; i++) tick(fx, this.at, 0.3 + 0.06 * i, 1 + 0.22 * i, beats[i] * life);
    } else {
      tick(fx, this.at, 0.3, 1.5);
      tick(fx, this.at, 0.36, 1.9, life * 0.6);
    }
  }

  update(dt: number, z: Zone): void {
    this.t += dt;
    const k = Math.min(1, this.t / this.life);
    // the inner ring closes on the centre, slowly and then all at once
    this.inner.setScale(z.radius * (1 - 0.82 * k * k));
  }

  end(): void {
    this.rim.stop(0.12);
    this.inner.stop(0.05);
    this.thread?.stop(0.05);
  }
}

skinZone('honoria.warrant', (fx, z) => new Summons(fx, z, true));
skinZone('honoria.capitalSession', (fx, z) => new Summons(fx, z, false));

/** A bolt of hers falls: one thick bar from the sky, a white frame, the gavel, a ring of dust. `size` 1 = Warrant. */
function skyBolt(fx: FxCtx, pos: Vec3, radius: number, size: number, seed: number): void {
  const vfx = fx.vfx;
  const ground = setV(tA, pos.x, Math.max(pos.y, fx.ground(pos.x, pos.z)) + 0.05, pos.z);
  const top = setV(tB, ground.x, ground.y + SKY, ground.z);
  // the bar: straight and hard for an instant, then the thin violet seam it leaves
  bar(vfx, top, ground, 0.75 * size, 0.14, 0.07, 0.5, 3.2, VIOLET, WHITE);
  bar(vfx, top, ground, 0.1, 0.55, 0.2, 0.5, 1.3, DEEP, VIOLET);
  if (fx.quality !== 'low') arc(vfx, top, ground, 0.3 * size, 0.35, seed, 0.5);
  const at = setV(tC, ground.x, ground.y + 0.4, ground.z);
  flashAt(vfx, at, fitToEye(at, 2 * size, 0.25, 0.25), WHITE, 0.1, true);
  puff(vfx, 'flashStar', at, fitToEye(at, 2.6 * size, 0.4, 0.3), VIOLET);
  puff(vfx, 'lightningSparks', at, 1, undefined, 1.2 * size, UP);
  // out to the edge of the ring it was promised
  ring(vfx, ground, radius, VIOLET, 0.32, 2.2, 0, UP, 0);
  puff(vfx, 'dustRing', ground, radius / 3, undefined, 1);
  stamp(vfx, 'scorch', ground, radius * 0.4, 9);
  if (fx.quality !== 'low') stamp(vfx, 'glowCrack', ground, radius * 0.28, 2.5, VIOLET);
  gavel(fx, ground, size);
  fx.feel.shake(0.7 * size, ground);
}

skinAction('honoria.warrant', (fx, ev) => {
  const id = ev.f.id;
  const st = stateOf(fx, id);
  const mine = fx.viewId === id;
  if (ev.phase === 'windup') {
    const fs = useFinger(st, 1);
    if (fs) fs.level = 0.4;
    return { end() { useFinger(st, -1); } };
  }
  if (ev.phase !== 'release') return;
  // served: a tick at the fingers; the ring and the count are the zone's
  const at = fingertips(fx, ev.f, tA);
  tick(fx, mine ? null : at, 0.6, 1.1);
  sfx(fx.audio, 'lightning.cast.light', mine ? null : at, 0.45, 1.1);
  if (!mine) puff(fx.vfx, TICK, at, 1.2, undefined, 1.2, fx.sim.aimDir(ev.f, tB));
  else fx.feel.kick(0.35, 0);
  const fs = useFinger(st, 1);
  if (fs) { fs.tickAt = fx.vfx.time; fs.level = 0.25; }
  return {
    update(dt) { if (fs) fs.level = Math.max(0, fs.level - dt * 0.5); },
    end() { useFinger(st, -1); },
  };
});

skinCue('honoria.warrant', (fx, cue) => { skyBolt(fx, cue.pos, cue.scale > 0 ? cue.scale : 5, 1, cue.owner * 3 + Math.floor(fx.time * 10)); });
skinCue('honoria.capitalSessionStrike', (fx, cue) => { skyBolt(fx, cue.pos, cue.scale > 0 ? cue.scale : 3, 0.8, cue.owner * 3 + Math.floor(fx.time * 10)); });

function struck(fx: FxCtx, res: HitResult): void {
  if (res.flags & (HitFlag.Dodged | HitFlag.Immune)) return;
  // whoever is under it stands outlined in sparks for a frame
  puff(fx.vfx, OUTLINE, res.point, fitToEye(res.point, 1, 0.3, 0.2), undefined, 0.7);
}
skinHit('honoria.warrant', struck);
skinHit('honoria.capitalSession', struck);
skinHit('honoria.arcFence', () => { /* the fence's own cue draws the catch */ });

// ---------------------------------------------------------------------------
// Ground Out (tech2)
// ---------------------------------------------------------------------------

skinAction('honoria.groundOut', (fx, ev) => {
  const id = ev.f.id;
  const mine = fx.viewId === id;
  const at = fx.feet(id, tA);
  if (ev.phase === 'windup') {
    // the heel comes up: a low hum, sparks drawn in round her feet
    sfx(fx.audio, 'lightning.charge', mine ? null : at, 0.45, 0.55);
    if (mine) return;
    const e = fx.vfx.emitter(GATHER, { scale: 0.8 });
    e.follow = stateOf(fx, id).feet;
    return { end() { e.stop(); } };
  }
  if (ev.phase !== 'release') return;
  if (mine) fx.feel.kick(0.9, 0);
});

skinCue('honoria.groundOut', (fx, cue) => {
  const vfx = fx.vfx;
  const r = cue.scale > 0 ? cue.scale : 5;
  const mine = fx.viewId === cue.owner;
  const c = setV(tB, cue.pos.x, cue.pos.y + 0.08, cue.pos.z);
  // a flat ring of lightning out along the ground to its reach, and spokes of it under the ring
  ring(vfx, c, r, VIOLET, 0.28, 2.4, 0, UP, 0);
  vfx.meshEffect({ geometry: FINE_RING, material: HAIRLINE, position: c, direction: UP, scale: [0.08, 1, 'outCubic'], erode: [-0.4, -0.4, 0.2, 1], life: 0.34 }).setScale(r);
  const n = fx.quality === 'low' ? 4 : 7;
  const turn = rand01(cue.owner, Math.floor(fx.time * 10)) * 6.283;
  for (let i = 0; i < n; i++) {
    const a = turn + (i / n) * Math.PI * 2;
    const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
    setV(tC, x, Math.max(fx.ground(x, z), c.y - 1.5) + 0.1, z);
    setV(tD, c.x + Math.cos(a) * 0.5, c.y + 0.04, c.z + Math.sin(a) * 0.5);
    arc(vfx, tD, tC, 0.1, 0.26, i + 3, 0.3);
    puff(vfx, TICK, tC, 1.4, undefined, 1, UP);
  }
  puff(vfx, 'dustRing', c, r / 4, undefined, 0.8);
  if (!mine) flashAt(vfx, setV(tC, c.x, c.y + 0.1, c.z), 0.35, WHITE, 0.07, false);
  if (c.y - fx.ground(c.x, c.z) < 0.6) stamp(vfx, 'scorch', c, 0.9, 6, undefined, 0.7);
  // whumm-CRACK
  const where = mine ? null : c;
  sfx(fx.audio, 'lightning.impact.heavy', where, 0.9, 1.1);
  sfx(fx.audio, 'land.hard', where, 0.6, 0.9);
  sfx(fx.audio, 'thunder.near', where, 0.45, 1.3);
  fx.feel.shake(0.5, c);
});

skinHit('honoria.groundOut', (fx, res) => {
  if (res.flags & (HitFlag.Dodged | HitFlag.Immune)) return;
  const d = unit(res.dir, tA, FORWARD);
  puff(fx.vfx, TICK, res.point, fitToEye(res.point, 2, 0.5, 0.3), undefined, 2, d, setV(tB, d.x * 5, 2, d.z * 5));
});

// ---------------------------------------------------------------------------
// Recess (mobility)
// ---------------------------------------------------------------------------

const FOLD_ERODE: Curve = [-0.3, -0.3, 0.2, 1];

/** A vertical thread of light as tall as she is, standing on `feet`. */
function fold(vfx: Vfx, feet: Vec3like, follow: Vec3like | null, tall: number, width: number, life: number, scale: Curve | undefined): void {
  vfx.meshEffect({
    geometry: vfx.geo.cylinder, material: THREAD, position: feet, follow: follow ?? undefined, direction: UP,
    shape: setV(tF, width, width, tall), scale, erode: FOLD_ERODE, life,
  });
}

skinAction('honoria.recess', () => { /* all of it is in the cues: the tell starts before the wind-up is announced */ });

skinCue('honoria.recess', (fx, cue) => {
  const vfx = fx.vfx;
  const st = stateOf(fx, cue.owner);
  const mine = fx.viewId === cue.owner;
  const dur = Math.max(0.1, cue.dur);
  // the tell: sparks drawn in to her outline and a thread of light standing up through her
  if (!mine && fx.sim.fighters.has(cue.owner)) {
    const e = vfx.emitter(GATHER, { scale: 1.1 });
    e.follow = new BodyPoint(st, P_CHEST);
    e.remaining = dur;
    fold(vfx, st.feet.read(), st.feet, 1.9, 0.03, dur + 0.04, [0.5, 1, 'outCubic']);
  }
  // a quick ascending trill
  const where = mine ? null : cue.pos;
  for (let i = 0; i < 4; i++) tick(fx, where, 0.3 + 0.05 * i, 1.3 + 0.32 * i, (dur * i) / 4.5);
});

skinCue('honoria.recessOut', (fx, cue) => {
  const vfx = fx.vfx;
  const mine = fx.viewId === cue.owner;
  if (!(cue.scale > 0)) return;
  // where she stood: the thread closing, and her outline in sparks, falling
  const feet = setV(tA, cue.pos.x, cue.pos.y - 1.05, cue.pos.z);
  fold(vfx, feet, null, 1.9, 0.045, 0.3, [1, 0.25, 'outCubic']);
  puff(vfx, OUTLINE, cue.pos, 1, undefined, mine ? 0.5 : 1);
  sfx(fx.audio, 'lightning.cast.light', mine ? null : cue.pos, 0.5, 1.5);
});

skinCue('honoria.recessIn', (fx, cue) => {
  const vfx = fx.vfx;
  const mine = fx.viewId === cue.owner;
  if (!(cue.scale > 0)) return;
  // where she arrives: the thread opens, a thin ring runs out from her feet, a soft pop of thunder
  const feet = setV(tA, cue.pos.x, cue.pos.y - 1.05, cue.pos.z);
  if (!mine) {
    fold(vfx, feet, null, 1.9, 0.05, 0.24, [0.3, 1, 'outCubic']);
    flashAt(vfx, cue.pos, 0.4, WHITE, 0.06, false);
  }
  vfx.meshEffect({ geometry: FINE_RING, material: HAIRLINE, position: setV(tB, feet.x, feet.y + 0.06, feet.z), direction: UP, scale: [0.15, 1, 'outCubic'], erode: [-0.4, -0.4, 0.3, 1], life: 0.4 }).setScale(1.3);
  puff(vfx, TICK, cue.pos, 1.5, undefined, mine ? 0.6 : 1.6);
  const where = mine ? null : cue.pos;
  sfx(fx.audio, 'thunder.near', where, 0.3, 1.8);
  sfx(fx.audio, 'lightning.cast.light', where, 0.4, 0.8);
  if (mine) fx.feel.punchFov(5);
});

// ---------------------------------------------------------------------------
// Discharge (guard)
// ---------------------------------------------------------------------------

/** A point on a sphere of radius `r` round `c`. */
function onSphere(c: Vec3, r: number, seed: number, salt: number, out: Vec3): Vec3 {
  const y = rand01(seed, salt) * 1.5 - 0.55, a = rand01(seed, salt + 7) * 6.283;
  const h = Math.sqrt(Math.max(0, 1 - Math.min(1, y * y)));
  return setV(out, c.x + Math.cos(a) * h * r, c.y + y * r, c.z + Math.sin(a) * h * r);
}

skinZone('honoria.discharge', (fx, z) => {
  const vfx = fx.vfx;
  const own = fx.viewId === z.owner;
  const c = v3();
  const every = own || fx.quality === 'low' ? 0.09 : 0.05;
  let wait = 0, n = 0;
  return {
    update(dt: number, zone: Zone) {
      wait -= dt;
      if (wait > 0) return;
      wait = every;
      // a sphere of snapping arcs: each one a short thin stroke across its surface
      setV(c, zone.pos.x, zone.pos.y + 1.1, zone.pos.z);
      for (let i = own ? 1 : 0; i < 2; i++) {
        const a = onSphere(c, zone.radius, zone.id, n * 3, tA);
        const b = onSphere(c, zone.radius, zone.id, n * 3 + 1, tB);
        // (keep strokes short: pull the far end most of the way back toward the near one)
        setV(b, a.x + (b.x - a.x) * 0.4, Math.max(zone.pos.y + 0.1, a.y + (b.y - a.y) * 0.4), a.z + (b.z - a.z) * 0.4);
        arc(vfx, a, b, 0.14, 0.14, zone.id + n, 0.18);
        if (n % 2 === 0) puff(vfx, TICK, b, 1.2, undefined, 0.8);
        n++;
      }
    },
    end() { /* its arcs put themselves out */ },
  };
});

skinCue('honoria.discharge', (fx, cue) => {
  const vfx = fx.vfx;
  const mine = fx.viewId === cue.owner;
  const r = cue.scale > 0 ? cue.scale : 3;
  const f = fx.sim.fighters.get(cue.owner);
  const feet = setV(tC, cue.pos.x, cue.pos.y - 1.05, cue.pos.z);
  // the reach of it, drawn once on the ground
  vfx.meshEffect({ geometry: HAIR_RING, material: SCRIPT, position: setV(tD, feet.x, feet.y + 0.07, feet.z), direction: UP, scale: [0.3, 1, 'outExpo'], erode: [0.38, 0.38, 0.5, 1], life: Math.max(0.2, cue.dur) }).setScale(r);
  // the attacker, if it was a blow and not a shot, is answered along a thin arc from the back of her hand
  const foe = cue.target >= 0 ? fx.sim.fighters.get(cue.target) : undefined;
  if (f && foe && foe.alive) {
    const hand = fx.hand(f.id, 1, tA), chest = fx.chest(foe.id, tB);
    if (Math.hypot(chest.x - hand.x, chest.y - hand.y, chest.z - hand.z) < r + 2) arc(vfx, hand, chest, 0.2, 0.22, cue.target, 0.12, true);
  }
  // a dry crackle
  const where = mine ? null : cue.pos;
  sfx(fx.audio, 'lightning.impact.light', where, 0.55, 1.5);
  sfx(fx.audio, 'lightning.impact.light', where, 0.45, 1.85, 0.09);
  sfx(fx.audio, 'lightning.impact.light', where, 0.4, 1.3, 0.21);
  sfx(fx.audio, 'status.shock', where, 0.4, 1.2, 0.05);
});

skinHit('honoria.discharge', struck);

// ---------------------------------------------------------------------------
// Capital Session (ultimate)
// ---------------------------------------------------------------------------

const CLOUD_UP = 9;
const CLOUD_SIZE = 6.5;

/** The wind-up: two fingers raised, and a thread of light going up from them to where the weather will be. */
class SessionCall implements ActionView {
  private readonly st: HonState;
  private readonly fs: FingerSpark | null;
  private readonly thread: MeshEffectHandle | null;
  private readonly loop: LoopHandle;
  private readonly at: Vec3 = v3();
  private readonly mine: boolean;
  private t = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, private readonly ev: ActionEvent) {
    const st = this.st = stateOf(fx, ev.f.id);
    const mine = this.mine = fx.viewId === ev.f.id;
    this.fs = useFinger(st, 1);
    fx.hand(ev.f.id, 1, this.at);
    this.thread = mine ? null : fx.vfx.meshEffect({ geometry: fx.vfx.geo.cylinder, material: THREAD, position: this.at, direction: UP, shape: setV(tF, 0.018, 0.018, CLOUD_UP), life: Infinity, intro: 0.5 });
    this.loop = sfxLoop(fx.audio, 'lightning.charge', mine ? null : this.at, 0.3, 0.7);
    this.update(0);
  }

  update(dt: number): void {
    if (this.done) return;
    this.t += dt;
    const k = Math.min(1, this.t / 0.6);
    if (this.fs) this.fs.level = 0.3 + 0.7 * k;
    const at = this.fx.hand(this.ev.f.id, 1, this.at);
    this.thread?.setPosition(setV(tA, at.x, at.y + 0.15, at.z));
    if (!this.mine) this.loop.setPos(at);
    this.loop.setPitch(0.7 + 0.7 * k);
    this.loop.setVolume(0.3 + 0.3 * k);
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    useFinger(this.st, -1);
    this.thread?.stop(0.1);
    this.loop.stop(0.06);
  }
}

/** The session: static turning overhead for as long as she holds the fingers up, and a low roll under it. */
class Session implements ActionView {
  private readonly st: HonState;
  private readonly id: number;
  private readonly mine: boolean;
  private readonly fs: FingerSpark | null;
  private readonly cloud: MeshEffectHandle;
  private readonly under: MeshEffectHandle | null;
  private readonly thread: MeshEffectHandle | null;
  private readonly motes: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly c: Vec3 = v3();
  private flicker = 0.3;
  private roll = 0.2;
  private n = 0;
  private open = true;
  private done = false;

  constructor(private readonly fx: FxCtx, ev: ActionEvent) {
    const vfx = fx.vfx;
    const id = this.id = ev.f.id;
    const st = this.st = stateOf(fx, id);
    const mine = this.mine = fx.viewId === id;
    this.fs = useFinger(st, 1);
    if (this.fs) this.fs.level = 0.8;
    const c = this.centre();
    this.cloud = vfx.meshEffect({ geometry: CLOUD_BANDS, material: CLOUD, position: c, direction: UP, scale: [0.25, 1, 'outCubic'], spin: 0.5, life: Infinity, intro: 0.9 });
    this.cloud.setScale(CLOUD_SIZE);
    // a second layer turning the other way, a little lower: depth
    this.under = fx.quality === 'low' ? null : vfx.meshEffect({ geometry: CLOUD_BANDS, material: CLOUD, position: setV(tA, c.x, c.y - 0.5, c.z), direction: UP, scale: [0.25, 1, 'outCubic'], spin: -0.32, roll: 1.3, life: Infinity, intro: 1.2 });
    this.under?.setScale(CLOUD_SIZE * 0.7);
    this.thread = mine ? null : vfx.meshEffect({ geometry: vfx.geo.cylinder, material: THREAD, position: c, direction: UP, shape: setV(tF, 0.015, 0.015, CLOUD_UP - 1), life: Infinity, intro: 0.1 });
    this.motes = vfx.emitter(STATIC);
    this.motes.rate = mine ? 12 : 24;
    this.loop = sfxLoop(fx.audio, 'lightning.zone', mine ? null : c, 0.4, 0.55);
    // court is in session: the shared ultimate stroke and a peal overhead
    sfx(fx.audio, 'ult.cast', mine ? null : c, 1);
    sfx(fx.audio, 'thunder.near', mine ? null : c, 0.7, 0.8, 0.05);
    if (mine) { fx.feel.kick(-1, 0); fx.feel.punchFov(2); }
    fx.feel.shake(0.35, c);
    this.update(0, 0, 'sustain');
  }

  /** The middle of the cloud: straight above her. */
  private centre(): Vec3 {
    const c = this.c;
    if (this.fx.sim.fighters.has(this.id)) {
      this.fx.chest(this.id, c);
      c.y += CLOUD_UP;
    }
    return c;
  }

  update(dt: number, _charge: number, phase: string): void {
    if (this.done) return;
    const fx = this.fx, vfx = fx.vfx;
    if (phase !== 'sustain') { this.close(); return; }
    const c = this.centre();
    this.cloud.setPosition(c);
    this.under?.setPosition(setV(tA, c.x, c.y - 0.5, c.z));
    this.motes.position.set(c.x, c.y - 0.2, c.z);
    if (this.thread) {
      const hand = fx.hand(this.id, 1, tA);
      this.thread.setPosition(setV(tB, hand.x, hand.y + 0.15, hand.z));
    }
    if (!this.mine) this.loop.setPos(c);
    // static snaps across the cloud a few times a second
    this.flicker -= dt;
    if (this.flicker <= 0) {
      const n = this.n++;
      this.flicker = 0.22 + 0.3 * rand01(this.id, n);
      const a = rand01(this.id, n + 100) * 6.283, b = a + 1.6 + rand01(this.id, n + 200) * 2;
      const ra = CLOUD_SIZE * (0.25 + 0.6 * rand01(this.id, n + 300)), rb = CLOUD_SIZE * (0.25 + 0.6 * rand01(this.id, n + 400));
      setV(tA, c.x + Math.cos(a) * ra, c.y - 0.15, c.z + Math.sin(a) * ra);
      setV(tB, c.x + Math.cos(b) * rb, c.y - 0.15, c.z + Math.sin(b) * rb);
      arc(vfx, tA, tB, 0.22, 0.2, n + this.id, 0.5);
      if (n % 2 === 0) vfx.light({ pos: c, color: VIOLET, intensity: 70, distance: 26, life: 0.16 });
    }
    // between the bolts, a continuous low roll
    this.roll -= dt;
    if (this.roll <= 0) {
      this.roll = 1.15;
      sfx(fx.audio, 'thunder.far', this.mine ? null : c, 0.4, 0.75 + 0.2 * rand01(this.id, this.n + 50));
    }
  }

  /** The fingers come down: the weather lets go. */
  private close(): void {
    if (!this.open) return;
    this.open = false;
    useFinger(this.st, -1);
    this.cloud.stop(0.7);
    this.under?.stop(0.5);
    this.thread?.stop(0.15);
    this.motes.stop();
    this.loop.stop(0.4);
  }

  end(): void {
    if (this.done) return;
    this.close();
    this.done = true;
  }
}

skinAction('honoria.capitalSession', (fx, ev) => {
  if (ev.phase === 'windup') return new SessionCall(fx, ev);
  if (ev.phase === 'release') return new Session(fx, ev);
});

skinCue('honoria.capitalSession', (fx, cue) => {
  // the floor is hers: one thin ring out from her feet as the channel begins
  const feet = fx.sim.fighters.has(cue.owner) ? fx.feet(cue.owner, tA) : setV(tA, cue.pos.x, cue.pos.y - 1.05, cue.pos.z);
  fx.vfx.meshEffect({ geometry: FINE_RING, material: HAIRLINE, position: setV(tB, feet.x, feet.y + 0.07, feet.z), direction: UP, scale: [0.05, 1, 'outCubic'], erode: [-0.4, -0.4, 0, 1], life: 0.9 }).setScale(6);
});

// ---------------------------------------------------------------------------
// Standing Order (passive)
// ---------------------------------------------------------------------------

const ORDER_RADIUS = 0.72;
const SETTLE: Curve = [1.7, 1, 'outCubic'];

skinCue('honoria.standingOrder', (fx, cue) => {
  const vfx = fx.vfx;
  const st = stateOf(fx, cue.owner);
  const mine = fx.viewId === cue.owner;
  const had = st.order;
  st.order = null;
  if (had) had.stop(0.12);
  const here = fx.sim.fighters.has(cue.owner);
  const feet = here ? st.feet.read() : setV(tA, cue.pos.x, cue.pos.y - 1.05, cue.pos.z);
  if (cue.scale >= 0.5) {
    if (!here) return;
    // a thin gold ring settles round her feet and stays for as long as she stands
    const ringFx = vfx.meshEffect({ geometry: HAIR_RING, material: GOLD_BAND, position: feet, follow: st.feet, direction: UP, scale: SETTLE, spin: 0.25, life: Infinity, intro: 0.45 });
    ringFx.setScale(ORDER_RADIUS);
    st.order = ringFx;
    // (no cue says she has fallen: the ring watches for it itself)
    st.feet.onGone = () => { if (st.order === ringFx) st.order = null; ringFx.stop(0.2); };
    sfx(fx.audio, 'foot.bronze', mine ? null : feet, mine ? 0.14 : 0.22, 2.6);
    return;
  }
  if (!had) return;
  // broken the moment she steps: a small spark off the ring
  puff(vfx, TICK, feet, 1.2, GOLD, 1.2, UP);
  tick(fx, mine ? null : feet, mine ? 0.2 : 0.3, 2.3);
});

// ---------------------------------------------------------------------------
// Discharge, held: the lattice in front of her raised hand
// ---------------------------------------------------------------------------
//
// There is no skin hook for a guard held up, so this follows the simulation's guard events (see `watch`). The
// generic guard shape is still drawn: this only adds the faint lattice of arcs her kit asks for.

const LATTICE_ACROSS = 3, LATTICE_UP = 4, LATTICE_STEPS = 4;
const LATTICE_VERTS = (LATTICE_ACROSS + LATTICE_UP) * LATTICE_STEPS * 2;

const latticeMats = new WeakMap<Vfx, THREE.LineBasicMaterial>();
function latticeMaterial(vfx: Vfx): THREE.LineBasicMaterial {
  let m = latticeMats.get(vfx);
  if (!m) {
    // painted, not glowing: a glow this thin is lost against a bright sky, and it is meant to be faint
    m = new THREE.LineBasicMaterial({ color: 0x8f7bff, transparent: true, opacity: 0.85, depthWrite: false });
    latticeMats.set(vfx, m);
  }
  return m;
}

/**
 * A faint lattice of hair-thin arcs, redrawn some sixteen times a second. For everyone else it stands in the
 * world a forearm ahead of her raised hand; for her own eye it is held small beyond that hand. It poses itself
 * when it is drawn and empties itself the moment her guard is no longer up, whether or not anyone tells it.
 */
class GuardLattice extends THREE.Group {
  /** Held in her own first-person hand (true) or standing in the world (false). */
  own = false;
  private readonly lines: THREE.LineSegments;
  private readonly pos: Float32Array;
  private frame = -1;

  constructor(private readonly st: HonState) {
    super();
    this.pos = new Float32Array(LATTICE_VERTS * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.lines = new THREE.LineSegments(g, latticeMaterial(st.fx.vfx));
    this.lines.frustumCulled = false;
    this.add(this.lines);
  }

  /** Put it where this view needs it (call when it is taken up). */
  place(own: boolean): void {
    this.own = own;
    this.lines.renderOrder = own ? RENDER_ORDER.firstPerson + 1 : 0;
    // her own: beyond the raised hand and a little to its outside, so the hand hides its middle and the lines
    // show round it without crossing the middle of the view
    this.lines.position.set(own ? 0.06 : 0, own ? 0.05 : 0, own ? -0.12 : 0);
    this.rotation.set(0, 0, 0);
    this.frame = -1;
  }

  override updateMatrixWorld(force?: boolean): void {
    const fx = this.st.fx;
    const f = fx.sim.fighters.get(this.st.id);
    const on = f !== undefined && f.alive && f.guarding;
    this.lines.visible = on;
    if (on) {
      if (!this.own) {
        // a forearm ahead of the raised hand, square to the way she faces
        const h = fx.hand(f.id, 1, tA);
        const s = Math.sin(f.body.yaw), c = Math.cos(f.body.yaw);
        this.position.set(h.x - s * 0.3, h.y + 0.02, h.z - c * 0.3);
        this.rotation.y = f.body.yaw;
      }
      const frame = Math.floor(fx.vfx.time * 16);
      if (frame !== this.frame) {
        this.frame = frame;
        this.weave(frame);
      }
    }
    super.updateMatrixWorld(force);
  }

  /** Lay the lines out afresh: a few across, a few up, each wandering a finger's width. */
  private weave(frame: number): void {
    const w = this.own ? 0.13 : 0.3, h = this.own ? 0.15 : 0.42, wander = this.own ? 0.008 : 0.028;
    const a = this.pos;
    let o = 0;
    for (let line = 0; line < LATTICE_ACROSS + LATTICE_UP; line++) {
      const up = line >= LATTICE_ACROSS;
      const n = up ? LATTICE_UP : LATTICE_ACROSS;
      // where this line sits across the other way (−1…1), drawn in a little from the edge
      const at = (((up ? line - LATTICE_ACROSS : line) + 0.5) / n) * 2 - 1;
      let px = 0, py = 0, pz = 0;
      for (let k = 0; k <= LATTICE_STEPS; k++) {
        const along = (k / LATTICE_STEPS) * 2 - 1;
        const j = (rand01(frame * 17 + line, k) - 0.5) * 2 * wander, jz = (rand01(frame * 17 + line, k + 30) - 0.5) * wander;
        // (the lines stop short of the corners: the lattice is an oval, like the guard it stands in)
        const reach = Math.sqrt(Math.max(0, 1 - at * at * 0.7));
        const x = up ? at * w + j : along * w * reach, y = up ? along * h * reach : at * h + j;
        if (k > 0) {
          a[o++] = px; a[o++] = py; a[o++] = pz;
          a[o++] = x; a[o++] = y; a[o++] = jz;
        }
        px = x; py = y; pz = jz;
      }
    }
    (this.lines.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
}

function raiseLattice(st: HonState): void {
  const fx = st.fx;
  dropLattice(st);
  if (!fx.sim.fighters.has(st.id)) return;
  const lat = st.lattice ?? (st.lattice = new GuardLattice(st));
  const own = fx.viewId === st.id;
  lat.place(own);
  if (own) fx.fpHold(st.id, 1, lat);
  else fx.scene.add(lat);
}

function dropLattice(st: HonState): void {
  const lat = st.lattice;
  if (!lat || lat.parent === null) return;
  if (lat.own) st.fx.fpRelease(lat);
  // (a held thing the arms have already let go of, or one standing in the world)
  if (lat.parent !== null) lat.removeFromParent();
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
      if (e.f.def.id !== 'honoria') return;
      try {
        const fx = view.fx;
        const st = stateOf(fx, e.f.id);
        if (e.what === 'up') {
          raiseLattice(st);
        } else if (e.what === 'down' || e.what === 'break') {
          dropLattice(st);
        } else if (e.what === 'block') {
          // a blow on the lattice: it spits where it was struck
          puff(fx.vfx, TICK, e.pos, fitToEye(e.pos, 1.4, 0.5, 0.2), undefined, 1.4);
          tick(fx, fx.viewId === st.id ? null : e.pos, 0.4, 1.5);
        }
      } catch (err) {
        console.warn('[honoria skin] guard event not drawn', err);
      }
    });
    sim.events.on('ko', (e) => {
      if (e.victim.def.id !== 'honoria') return;
      try { dropLattice(stateOf(view.fx, e.victim.id)); } catch { /* nothing to take down */ }
    });
    for (const f of sim.fighters.values()) if (f.def.id === 'honoria' && f.alive && f.guarding) raiseLattice(stateOf(start, f.id));
  } catch (err) {
    console.warn('[honoria skin] guard watcher not installed', err);
  }
}
skinStart(watch);
