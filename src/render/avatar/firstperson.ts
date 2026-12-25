// First-person arms: two sleeves, forearms and fully articulated hands hung in
// front of the camera, posed by the same three-phase action clips as the
// third-person avatar but authored for the first-person view.

import * as THREE from 'three';
import type { PoseId } from '../../sim/types';
import { LAYERS, RENDER_ORDER } from '../shared';
import { CLIPS, type Clip } from './actions';
import { Cloth } from './cloth';
import { Geo, xf } from './geo';
import { FP_CLIPS, fpGuard, fpRun, fpSlide, fpStance, fpSwim, type FpClip } from './fppose';
import { HAND_PARTS, PALM_CENTER, handPartGeo, handPartParent, handPartPose, type HandPart, type HandStyle } from './hands';
import { makeLookCtx, mixHex, type BuiltStrip, type LookCtx, type StripDef } from './looks';
import { BODY_OPTS, CLOTH_OPTS, defaultMaterialFactory, glowOpts, setGlow, sharedMaterial } from './materials';
import { A, ARM_N, C, clamp, clamp01, copyPose, easeOut, easeOutBack, hashNoise, lerpPose, mirrorPose, newPose, smooth, sstep, type Pose } from './pose';
import { poseArm, type Dims } from './rig';
import { stanceInfo, type StanceInfo } from './stances';
import type { ActionPhaseName, AvatarDef, FpState, MaterialFactory } from './types';

const TAU = Math.PI * 2;
/** Arm length the first-person poses are authored for, metres. */
const REF_ARM = 0.6;
/** Virtual shoulder in reference metres: out, up, forward of the eye. */
const SHOULDER_X = 0.2, SHOULDER_Y = -0.2, SHOULDER_Z = -0.08;
const ACT_NONE = 0, ACT_WINDUP = 1, ACT_RELEASE = 2, ACT_FADE = 3;
const FADE_TIME = 0.15;
const FORE_THICK = 1.15, HAND_BIG = 1.18;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _e = new THREE.Euler();

interface ArmRt {
  up: THREE.Object3D;
  fo: THREE.Object3D;
  /** Hand joints in HAND_PARTS order (palm first). */
  parts: THREE.Object3D[];
  style: HandStyle;
}

interface FpExtras {
  strips: StripDef[];
  /** Glowing pieces: joint is 'L' / 'R' + a hand part or 'fore'. */
  glows: { side: number; part: HandPart | 'fore'; geo: Geo; color: number; stacks: boolean }[];
}

/** First-person-only dressing on top of the look's own sleeves and cuffs. */
function fpDetails(key: string, ctx: LookCtx, ex: FpExtras): void {
  const { d, seg, c } = ctx;
  const wrist = -d.fore;
  const r = d.armR;
  switch (key) {
    case 'ines': {
      // Rope wound round the right wrist, its free end trailing like a whip.
      const rope = 0xd2b680;
      for (let i = 0; i < 4; i++) seg.foreR.c(rope, 1 - (i % 2) * 0.08).shade(0.9, 1.05).torus(r * 0.74, 0.013, 8, 4, xf(0, wrist + 0.035 + i * 0.022, 0, 0, i * 0.7, 0.06));
      ex.strips.push({ joint: 'foreR', a: [-0.011, wrist + 0.03, -r * 0.7], b: [0.011, wrist + 0.03, -r * 0.7], dir: [0, -0.4, -1], len: 0.52, nodes: 7, widthEnd: 0.5, color: rope, colorEnd: mixHex(rope, 0x4a352a, 0.5), stiff: 0.02, collide: 0 });
      break;
    }
    case 'idris': {
      // Sand clings to the fingertips.
      const sand = c[0];
      ctx.hands = [{ ...ctx.hands[0], tips: mixHex(ctx.skin, sand, 0.7) }, { ...ctx.hands[1], tips: mixHex(ctx.skin, sand, 0.7) }];
      break;
    }
    case 'teo': {
      // Knuckle studs that light with his stacks.
      for (let side = 0; side < 2; side++) {
        const s = ctx.hands[side].scale;
        const g = new Geo(side === 0);
        for (let i = 0; i < 4; i++) g.box(0.019 * s, 0.014 * s, 0.022 * s, xf((-0.036 + i * 0.024) * s, 0.024 * s, -0.096 * s));
        ex.glows.push({ side, part: 'palm', geo: g, color: c[2], stacks: true });
      }
      break;
    }
    case 'tamsin': {
      // A corked jar in the left hand; the sling hangs from the right fist.
      const s = ctx.hands[0].scale;
      const jar = new Geo();
      const m = xf(0.012 * s, -0.052 * s, -0.07 * s, 0, 0, -Math.PI / 2);
      jar.tube([[-0.05 * s, 0.022 * s, 0.022 * s], [-0.04 * s, 0.03 * s, 0.03 * s], [0.03 * s, 0.03 * s, 0.03 * s], [0.044 * s, 0.017 * s, 0.017 * s]], 6, m);
      ex.glows.push({ side: 0, part: 'palm', geo: jar, color: c[1], stacks: false });
      // The left hand is modelled mirrored, so the cork's X is flipped back here.
      seg.handL.c(0x8a6a45).shade(1, 1).tube([[0.044 * s, 0.019 * s, 0.019 * s], [0.07 * s, 0.016 * s, 0.016 * s]], 6, xf(-0.012 * s, -0.052 * s, -0.07 * s, 0, 0, Math.PI / 2));
      const pouch = new Geo();
      pouch.c(0x6b4a32).ball(0.03, 0.022, 0.03, xf(0, -0.02, 0), 5, 3);
      ex.strips.push({ joint: 'handR', a: [-0.008, -0.03, -0.06], b: [0.008, -0.03, -0.06], dir: [0, -1, -0.2], len: 0.34, nodes: 5, widthEnd: 1, color: c[1], stiff: 0.03, collide: 0, weight: pouch });
      break;
    }
    case 'ansel': {
      // The censer's chain, looped twice round the right wrist.
      for (let i = 0; i < 2; i++) seg.foreR.c(0xc9a23a).shade(1, 1).torus(r * 0.8, 0.008, 8, 3, xf(0, wrist + 0.07 + i * 0.016, 0, 0.1 - i * 0.2, 0, 0.08));
      break;
    }
    case 'oskar': {
      // Rime on the glove fingers.
      ctx.hands = [{ ...ctx.hands[0], tips: c[0] }, { ...ctx.hands[1], tips: c[0] }];
      break;
    }
    default:
  }
}

export interface FirstPersonOptions {
  material?: MaterialFactory;
}

export class FirstPersonRig {
  /** Vertical field of view the poses are composed for, degrees. */
  static readonly FOV = 70;

  /** Parent this to the first-person camera (or place it at the camera): the camera sits at its origin looking down -Z. */
  readonly group = new THREE.Group();
  /** Camera-space metres added to the rig's height: negative lowers the hands in the view. Set by the owner. */
  offsetY = 0;

  private readonly factory: MaterialFactory;
  private key = 'fallback';
  private info: StanceInfo = stanceInfo('fallback');
  private dims!: Dims;
  private k = 1;
  private arms: ArmRt[] = [];
  private meshes: THREE.Mesh[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private cloth: Cloth | null = null;
  private stackMat: THREE.Material | null = null;
  private accentMat: THREE.Material | null = null;
  private ownMats: THREE.Material[] = [];
  private stackColor = 0xffffff;
  private shownStacks = -1;

  private t = 0;
  private wall = 0;
  private hitStop = 0;
  private wGuard = 0;
  private wRun = 0;
  private wSwim = 0;
  private wSlide = 0;
  private wDead = 0;
  private swimK = 0;
  private bob = 0;
  private bobAmp = 0;
  private swayYaw = 0;
  private swayPitch = 0;
  private dip = 0;
  private dipV = 0;
  private air = 0;
  private kp = 0;
  private kr = 0;
  private vkp = 0;
  private vkr = 0;
  private wasGrounded = true;
  private lastVy = 0;

  private clip: FpClip | null = null;
  private timing: Clip | null = null;
  private actState = ACT_NONE;
  private actT = 0;
  private actDur = 0.3;
  private actW = 0;
  private charge = 0;

  private readonly pBase = newPose();
  private readonly pTmp = newPose();
  private readonly pAct = newPose();
  private readonly pShown = newPose();
  private readonly pFrom = newPose();

  constructor(def: AvatarDef, opts: FirstPersonOptions = {}) {
    this.factory = opts.material ?? defaultMaterialFactory;
    this.group.matrixAutoUpdate = false;
    this.setFighter(def);
  }

  setFighter(def: AvatarDef): void {
    this.clear();
    const { ctx, key } = makeLookCtx(def);
    const ex: FpExtras = { strips: [], glows: [] };
    fpDetails(key, ctx, ex);
    const d = ctx.d;
    this.key = key;
    this.info = stanceInfo(key);
    this.dims = d;
    this.k = d.armLen / REF_ARM;
    const body = sharedMaterial(this.factory, BODY_OPTS);
    const joints: Record<string, THREE.Object3D> = {};

    for (let side = 0; side < 2; side++) {
      const L = side === 0 ? 'L' : 'R';
      const up = this.joint(this.group), fo = this.joint(this.group);
      this.addMesh(up, ctx.seg[`upper${L}`], body);
      this.addMesh(fo, ctx.seg[`fore${L}`], body);
      const style = ctx.hands[side];
      const parts: THREE.Object3D[] = [];
      for (let i = 0; i < HAND_PARTS.length; i++) {
        const part = HAND_PARTS[i];
        const parent = handPartParent(part);
        const j = this.joint(parent ? parts[HAND_PARTS.indexOf(parent)] : this.group);
        const g = new Geo(side === 0);
        handPartGeo(g, part, style);
        // Anything the look modelled straight onto the hand segment rides on the palm.
        if (part === 'palm' && !ctx.seg[`hand${L}`].empty) {
          g.flipX = false;
          g.add(ctx.seg[`hand${L}`]);
        }
        this.addMesh(j, g, body);
        parts.push(j);
      }
      // Stylised for the close view: chunkier forearms, bigger hands.
      fo.scale.set(FORE_THICK, 1, FORE_THICK);
      up.scale.set(FORE_THICK, 1, FORE_THICK);
      parts[0].scale.setScalar(Math.max(1, Math.min(HAND_BIG, 1.5 / style.scale)));
      this.arms.push({ up, fo, parts, style });
      joints[`upper${L}`] = up;
      joints[`fore${L}`] = fo;
      joints[`hand${L}`] = parts[0];
    }

    for (let i = 0; i < ex.glows.length; i++) {
      const g = ex.glows[i];
      const arm = this.arms[g.side];
      const parent = g.part === 'fore' ? arm.fo : arm.parts[HAND_PARTS.indexOf(g.part)];
      let mat: THREE.Material;
      if (g.stacks) {
        this.stackColor = g.color;
        mat = this.stackMat ??= this.own(this.factory(glowOpts(g.color, 0.1)));
      } else {
        mat = this.accentMat ??= this.own(this.factory(glowOpts(g.color, 1.8)));
      }
      this.addMesh(parent, g.geo, mat, 0);
    }
    this.shownStacks = -1;

    // Cloth that hangs from the arms: the look's own (wrist ribbons) plus first-person extras.
    const strips: BuiltStrip[] = [];
    const all = ctx.strips.concat(ex.strips);
    for (let i = 0; i < all.length; i++) {
      const s = all[i];
      if (!s.joint.startsWith('fore') && !s.joint.startsWith('hand')) continue;
      strips.push({ ...s, weight: s.weight ? s.weight.raw() : null });
    }
    if (strips.length > 0) {
      this.cloth = new Cloth(strips, joints, sharedMaterial(this.factory, CLOTH_OPTS));
      this.dress(this.cloth.mesh);
      this.group.add(this.cloth.mesh);
    }

    this.clip = null;
    this.actState = ACT_NONE;
    fpStance(this.key, this.pBase, 0);
    copyPose(this.pShown, this.pBase);
    this.solve(this.pBase);
    this.group.updateMatrix();
    this.group.updateWorldMatrix(true, true);
    this.cloth?.reset();
  }

  /** Draw calls of the rig. */
  get drawCalls(): number {
    return this.meshes.length + (this.cloth ? 1 : 0);
  }

  // ---- per-frame --------------------------------------------------------------

  update(dt: number, s: FpState): void {
    dt = dt > 0.1 ? 0.1 : dt > 0 ? dt : 0;
    this.wall += dt;
    let adt = dt;
    if (this.hitStop > 0) {
      this.hitStop -= dt;
      adt = 0;
    }
    this.t += adt;
    const P = this.pBase, T = this.pTmp;
    const key = this.key;
    const vy = s.velocity.y;
    const speed = s.speed;

    const kFast = 1 - Math.exp(-14 * adt), kMid = 1 - Math.exp(-9 * adt);
    this.wGuard += ((s.guarding && s.alive ? 1 : 0) - this.wGuard) * (1 - Math.exp(-18 * adt));
    this.wRun += ((s.grounded && !s.sliding && !s.swimming ? sstep(4.2, 6.2, speed) : 0) - this.wRun) * kMid;
    this.wSwim += ((s.swimming ? 1 : 0) - this.wSwim) * kMid;
    this.wSlide += ((s.sliding ? 1 : 0) - this.wSlide) * kFast;
    this.wDead += ((s.alive ? 0 : 1) - this.wDead) * (1 - Math.exp(-5 * adt));
    this.swimK += (sstep(0.6, 2.6, speed) - this.swimK) * kMid;

    // ---- hands ----------------------------------------------------------------
    fpStance(key, P, this.t);
    const br = Math.sin((this.t * TAU) / this.info.breath) * this.info.depth;
    P[C.ARM + A.Y] += br * 0.004;
    P[C.ARM + ARM_N + A.Y] += br * 0.004;

    const busy = this.clip ? this.actW : 0;
    if (this.wRun > 0.002) {
      copyPose(T, P);
      fpRun(T, this.bob * 0.5);
      lerpPose(P, P, T, this.wRun * 0.85);
    }
    if (this.wSwim > 0.002) {
      copyPose(T, P);
      fpSwim(T, this.t, this.swimK);
      lerpPose(P, P, T, this.wSwim);
    }
    if (this.wSlide > 0.002) {
      copyPose(T, P);
      fpSlide(T);
      lerpPose(P, P, T, this.wSlide);
    }
    if (this.wGuard > 0.002) {
      fpGuard(key, T);
      lerpPose(P, P, T, this.wGuard);
    }
    if (this.clip) this.evalAction(adt, P, s.charge);
    copyPose(this.pShown, P);

    // Out of breath: the hands hang lower and shake. Held charge with no action: a tight tremble.
    const tired = (1 - clamp01(s.breath)) * (1 - clamp01(s.breath));
    const shake = tired * 0.006 + (this.actState === ACT_WINDUP ? 0 : clamp01(s.charge) * 0.004 * (1 - busy));
    const n = Math.floor(this.wall * 30);
    for (let i = 0; i < 2; i++) {
      const o = C.ARM + i * ARM_N;
      P[o + A.Y] -= tired * 0.06 + this.wDead * 0.75;
      P[o + A.Z] -= tired * 0.03 + this.wDead * 0.1;
      if (shake > 0) {
        P[o + A.X] += hashNoise(n + i * 7) * shake;
        P[o + A.Y] += hashNoise(n + 3 + i * 7) * shake;
      }
    }

    // ---- whole-rig motion -----------------------------------------------------
    // Walk bob driven by distance covered.
    const moving = s.grounded && !s.sliding && !s.swimming;
    this.bob += adt * (moving ? Math.min(speed, 8) * 0.56 : 0);
    this.bob -= Math.floor(this.bob * 0.5) * 2;
    this.bobAmp += ((moving ? Math.min(1, speed / 6) : 0) - this.bobAmp) * kMid;
    const bobX = Math.sin(this.bob * Math.PI) * 0.011 * this.bobAmp;
    const bobY = -Math.abs(Math.sin(this.bob * Math.PI)) * 0.013 * this.bobAmp + Math.sin(this.t * 1.7) * 0.0025;

    // Look sway: the hands trail behind a turn and catch up.
    if (adt > 0) {
      const ty = clamp((-s.lookDX / adt) * 0.012, -0.07, 0.07);
      const tp = clamp((-s.lookDY / adt) * 0.01, -0.05, 0.05);
      const kS = 1 - Math.exp(-11 * adt);
      this.swayYaw += (ty - this.swayYaw) * kS;
      this.swayPitch += (tp - this.swayPitch) * kS;
    }

    // Landing dip, jump lift, recoil kick: damped springs.
    if (s.grounded && !this.wasGrounded && this.lastVy < -2) this.dipV -= clamp(-this.lastVy * 0.11, 0.2, 1.4);
    this.wasGrounded = s.grounded;
    this.lastVy = vy;
    const steps = adt > 0.02 ? 2 : 1, h = adt / steps;
    for (let i = 0; i < steps; i++) {
      this.dipV += (-170 * this.dip - 17 * this.dipV) * h;
      this.dip += this.dipV * h;
      this.vkp += (-190 * this.kp - 16 * this.vkp) * h;
      this.vkr += (-190 * this.kr - 16 * this.vkr) * h;
      this.kp += this.vkp * h;
      this.kr += this.vkr * h;
    }
    const airT = s.grounded || s.swimming ? 0 : 0.022 + clamp(-vy * 0.004, -0.02, 0.035);
    this.air += (airT - this.air) * kMid;

    const g = this.group;
    const k = this.k;
    g.position.set(bobX * k, (bobY + this.dip + this.air - this.wSlide * 0.03) * k + this.offsetY, 0);
    g.quaternion.setFromEuler(_e.set(this.kp + this.swayPitch + this.dip * 0.6, this.swayYaw, this.kr + bobX * 1.2 + this.wSlide * 0.12, 'YXZ'));
    g.updateMatrix();

    this.solve(P);
    this.showStacks(s.stacks);
    g.updateWorldMatrix(true, true);
    if (this.cloth) {
      _c.setFromMatrixPosition(g.matrixWorld);
      this.cloth.update(this.hitStop > 0 ? 0 : dt, null, 1, _c);
    }
  }

  private evalAction(adt: number, P: Pose, stateCharge: number): void {
    const clip = this.clip!, tm = this.timing!;
    const Ap = this.pAct;
    const open = this.info.open;
    this.actT += adt;
    const t = this.actT;
    let w = 1;
    if (this.actState === ACT_WINDUP) {
      fpStance(this.key, Ap, 0);
      clip.A(Ap, open);
      if (tm.mirror) mirrorPose(Ap);
      const ch = Math.max(this.charge, clamp01(stateCharge));
      const e = easeOut(t / Math.max(0.05, this.actDur * 0.8)) * (1 + 0.18 * ch);
      lerpPose(Ap, this.pFrom, Ap, e);
      if (ch > 0.01) {
        const n = Math.floor(this.wall * 34);
        const tr = 0.007 * ch;
        for (let i = 0; i < 2; i++) {
          const o = C.ARM + i * ARM_N;
          Ap[o + A.X] += hashNoise(n + i * 11) * tr;
          Ap[o + A.Y] += hashNoise(n + 3 + i * 11) * tr;
          Ap[o + A.Z] += hashNoise(n + 5 + i * 11) * tr - 0.02 * ch;
        }
      }
      this.actW = 1;
    } else if (this.actState === ACT_RELEASE) {
      fpStance(this.key, Ap, 0);
      clip.S(Ap, open, t);
      if (tm.mirror) mirrorPose(Ap);
      const strikeEnd = tm.snap + tm.hold;
      if (clip.F && t > tm.snap) {
        const T = this.pTmp;
        fpStance(this.key, T, 0);
        clip.F(T, open);
        if (tm.mirror) mirrorPose(T);
        lerpPose(Ap, Ap, T, easeOut((t - tm.snap) / Math.max(0.05, tm.hold + 0.12)));
      }
      if (t < tm.snap) lerpPose(Ap, this.pFrom, Ap, easeOutBack(t / tm.snap, 1.1));
      const holdEnd = tm.sustain ? Math.max(strikeEnd, this.actDur) : strikeEnd;
      const settle = tm.sustain ? 0.28 : Math.max(0.2, this.actDur - strikeEnd);
      if (t > holdEnd) {
        const q = (t - holdEnd) / settle;
        w = 1 - smooth(q);
        if (q >= 1) {
          this.clip = null;
          this.actState = ACT_NONE;
          this.actW = 0;
          return;
        }
      }
      this.actW = w;
    } else {
      w = this.actW * (1 - clamp01(t / FADE_TIME));
      if (t >= FADE_TIME) {
        this.clip = null;
        this.actState = ACT_NONE;
        this.actW = 0;
        return;
      }
    }
    lerpPose(P, P, Ap, w);
  }

  /** Solves both arms and curls the fingers. */
  private solve(P: Pose): void {
    const d = this.dims, k = this.k;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const o = C.ARM + i * ARM_N;
      const arm = this.arms[i];
      _a.set(s * SHOULDER_X * k, SHOULDER_Y * k, -SHOULDER_Z * k);
      // Oversized hands (stone gauntlets) sit a little further out so they do not crowd the aim point.
      const big = arm.style.scale > 1.15 ? arm.style.scale - 1.15 : 0;
      _b.set(s * (P[o + A.X] + big * 0.14) * k, (P[o + A.Y] - big * 0.1) * k, -P[o + A.Z] * k);
      poseArm(arm.up, arm.fo, arm.parts[0], _a, _b, d.upper, d.fore, s, P[o + A.EL], P[o + A.YW], P[o + A.P], P[o + A.R], 0.55, 0.15);
      const ca = P[o + A.CA], cb = P[o + A.CB], th = P[o + A.TH];
      for (let j = 1; j < HAND_PARTS.length; j++) {
        const joint = arm.parts[j];
        handPartPose(HAND_PARTS[j], arm.style, ca, cb, th, s, joint.position, joint.quaternion);
        joint.updateMatrix();
      }
    }
  }

  private showStacks(stacks: number): void {
    if (!this.stackMat) return;
    const n = stacks < 0 ? 0 : stacks > 5 ? 5 : Math.round(stacks);
    if (n === this.shownStacks) return;
    this.shownStacks = n;
    setGlow(this.stackMat, this.stackColor, n === 0 ? 0.08 : 0.5 + n * 0.55);
  }

  // ---- events ---------------------------------------------------------------

  /** Three-phase action, same contract as `Avatar.playAction`. */
  playAction(pose: PoseId, phase: ActionPhaseName, duration = 0.3, charge = 0): void {
    if (phase === 'cancel') {
      if (this.clip && this.actState !== ACT_FADE) {
        this.actState = ACT_FADE;
        this.actT = 0;
      }
      return;
    }
    const clip = FP_CLIPS[pose];
    if (!clip) return;
    copyPose(this.pFrom, this.pShown);
    this.clip = clip;
    this.timing = CLIPS[pose];
    this.actState = phase === 'windup' ? ACT_WINDUP : ACT_RELEASE;
    this.actT = 0;
    this.actDur = duration > 0 ? duration : 0;
    this.charge = clamp01(charge);
    this.actW = 1;
  }

  setCharge(charge: number): void {
    this.charge = clamp01(charge);
  }

  /** Hit-stop: the arms hold their pose for `seconds`. */
  freezeFor(seconds: number): void {
    if (seconds > this.hitStop) this.hitStop = seconds;
  }

  /** Recoil impulse: tips the arms by `pitch` (up) and `roll` radians; they spring back. */
  kick(pitch: number, roll = 0): void {
    this.vkp += pitch * 22;
    this.vkr += roll * 22;
  }

  /** Colour of the fighter's glowing prop (Tamsin's held jar). */
  setAccent(color: number): void {
    if (this.accentMat) setGlow(this.accentMat, color, 1.8);
  }

  /** Palm of a hand (side -1 = left, 1 = right) in first-person camera space. */
  handPosition(side: -1 | 1, out: THREE.Vector3): THREE.Vector3 {
    const arm = this.arms[side < 0 ? 0 : 1];
    const hs = arm.style.scale;
    return out.set(PALM_CENTER[0], PALM_CENTER[1] * hs, PALM_CENTER[2] * hs).applyMatrix4(arm.parts[0].matrix).applyMatrix4(this.group.matrix);
  }

  /**
   * Palm of a hand in world space, as seen through `worldCamera`: the point that
   * projects to the same place on screen even when the world is drawn with a
   * different field of view than the arms. Spawn projectiles and effects here.
   */
  handWorld(side: -1 | 1, worldCamera: THREE.Camera, out: THREE.Vector3): THREE.Vector3 {
    this.handPosition(side, out);
    const pc = worldCamera as THREE.PerspectiveCamera;
    if (pc.isPerspectiveCamera) {
      const r = Math.tan((pc.fov * Math.PI) / 360) / Math.tan((FirstPersonRig.FOV * Math.PI) / 360);
      out.x *= r;
      out.y *= r;
    }
    return out.applyMatrix4(worldCamera.matrixWorld);
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
  }

  // ---- internals ------------------------------------------------------------

  private joint(parent: THREE.Object3D): THREE.Object3D {
    const o = new THREE.Object3D();
    o.matrixAutoUpdate = false;
    parent.add(o);
    return o;
  }

  private own(m: THREE.Material): THREE.Material {
    this.ownMats.push(m);
    return m;
  }

  private dress(mesh: THREE.Mesh): void {
    mesh.renderOrder = RENDER_ORDER.firstPerson;
    mesh.layers.enable(LAYERS.firstPerson);
    mesh.frustumCulled = false;
  }

  private addMesh(parent: THREE.Object3D, geo: Geo, mat: THREE.Material, jitter = 0.035): void {
    if (geo.empty) return;
    const g = geo.build(0, 0, jitter);
    const mesh = new THREE.Mesh(g, mat);
    mesh.matrixAutoUpdate = false;
    this.dress(mesh);
    parent.add(mesh);
    this.meshes.push(mesh);
    this.geos.push(g);
  }

  private clear(): void {
    for (let i = 0; i < this.arms.length; i++) {
      this.arms[i].up.removeFromParent();
      this.arms[i].fo.removeFromParent();
      this.arms[i].parts[0].removeFromParent();
    }
    this.arms.length = 0;
    this.meshes.length = 0;
    for (let i = 0; i < this.geos.length; i++) this.geos[i].dispose();
    this.geos.length = 0;
    for (let i = 0; i < this.ownMats.length; i++) this.ownMats[i].dispose();
    this.ownMats.length = 0;
    this.stackMat = this.accentMat = null;
    if (this.cloth) {
      this.cloth.mesh.removeFromParent();
      this.cloth.dispose();
      this.cloth = null;
    }
  }
}
