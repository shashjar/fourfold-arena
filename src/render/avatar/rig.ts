// The articulated figure: proportions, joint hierarchy and pose application.
//
// Rigid segments on joints, no skinning. The spine chain (pelvis → spine → chest
// → neck → head) is a normal hierarchy; arms are solved by two-bone IK in chest
// space and legs in body space, so feet stay where a pose puts them whatever
// the pelvis does.

import * as THREE from 'three';
import { A, ARM_N, C, L, LEG_N, type Pose } from './pose';

/** Proportions of a fighter at scale 1, metres. */
export interface Build {
  height: number;
  /** Head height and half-width. */
  head: number;
  headW: number;
  neck: number;
  /** Half distance between the shoulder joints. */
  shoulder: number;
  chestW: number;
  chestD: number;
  waistW: number;
  waistD: number;
  hipsW: number;
  hipsD: number;
  /** Half distance between the hip joints. */
  hipX: number;
  /** Hip height and arm length (shoulder to wrist) as fractions of the height. */
  leg: number;
  arm: number;
  /** Upper-arm and thigh radius. */
  armR: number;
  legR: number;
  /** Hand and foot scale (1 = a 19 cm hand, a 26 cm foot). */
  hand: number;
  foot: number;
}

/** Derived measurements, metres at scale 1. */
export interface Dims extends Build {
  ankleH: number;
  hipY: number;
  legLen: number;
  thigh: number;
  shin: number;
  pelvisY: number;
  pelvisH: number;
  spineH: number;
  chestH: number;
  /** Shoulder joint height above the chest joint. */
  shoulderY: number;
  armLen: number;
  upper: number;
  fore: number;
  headY: number;
  neckY: number;
}

export function deriveDims(b: Build): Dims {
  const ankleH = 0.075 * b.foot;
  const hipY = b.height * b.leg;
  const legLen = hipY - ankleH;
  const headY = b.height - b.head;
  const neckY = headY - b.neck;
  const pelvisY = hipY + 0.03;
  const torso = neckY - pelvisY;
  const armLen = b.height * b.arm;
  return {
    ...b,
    ankleH,
    hipY,
    legLen,
    thigh: legLen * 0.5,
    shin: legLen * 0.5,
    pelvisY,
    pelvisH: torso * 0.22,
    spineH: torso * 0.3,
    chestH: torso * 0.48,
    shoulderY: torso * 0.48 - 0.05,
    armLen,
    upper: armLen * 0.5,
    fore: armLen * 0.5,
    headY,
    neckY,
  };
}

export const SEGMENTS = [
  'pelvis', 'spine', 'chest', 'head',
  'upperL', 'upperR', 'foreL', 'foreR', 'handL', 'handR',
  'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR',
] as const;
export type SegName = (typeof SEGMENTS)[number];

const _e = new THREE.Euler();
const _m = new THREE.Matrix4();
const _vx = new THREE.Vector3();
const _vy = new THREE.Vector3();
const _vz = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _end = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _hint = new THREE.Vector3();
const _perp = new THREE.Vector3();
const _n = new THREE.Vector3();
const _f = new THREE.Vector3();

/** Quaternion whose local +Y is `y` (unit) and whose local +Z is as close to `z` as possible. */
function basisQuat(q: THREE.Quaternion, y: THREE.Vector3, z: THREE.Vector3): void {
  _vx.crossVectors(y, z);
  let l = _vx.length();
  if (l < 1e-5) {
    // Degenerate hint: any perpendicular will do.
    _vx.set(1, 0, 0);
    if (Math.abs(y.x) > 0.9) _vx.set(0, 0, 1);
    _vx.addScaledVector(y, -_vx.dot(y));
    l = _vx.length();
  }
  _vx.multiplyScalar(1 / l);
  _vz.crossVectors(_vx, y);
  _m.makeBasis(_vx, y, _vz);
  q.setFromRotationMatrix(_m);
}

/**
 * Two-bone IK. `from` → `to` with bone lengths l1, l2; the middle joint is pushed
 * toward `hint`. Writes the middle joint to `_mid`, the reachable end to `_end`
 * and the unit bend direction to `_perp`.
 */
function solve2(from: THREE.Vector3, to: THREE.Vector3, l1: number, l2: number, hint: THREE.Vector3): void {
  _dir.subVectors(to, from);
  let len = _dir.length();
  if (len < 1e-5) {
    _dir.set(0, -1, 0);
    len = 1e-5;
  } else {
    _dir.multiplyScalar(1 / len);
  }
  const maxLen = (l1 + l2) * 0.999;
  const minLen = Math.abs(l1 - l2) + 0.02;
  len = len > maxLen ? maxLen : len < minLen ? minLen : len;
  const a = (l1 * l1 - l2 * l2 + len * len) / (2 * len);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  _perp.copy(hint).addScaledVector(_dir, -hint.dot(_dir));
  let pl = _perp.length();
  if (pl < 1e-4) {
    _perp.set(0, 0, 1).addScaledVector(_dir, -_dir.z);
    pl = _perp.length();
    if (pl < 1e-4) {
      _perp.set(1, 0, 0);
      pl = 1;
    }
  }
  _perp.multiplyScalar(1 / pl);
  _mid.copy(from).addScaledVector(_dir, a).addScaledVector(_perp, h);
  _end.copy(from).addScaledVector(_dir, len);
}

/**
 * Poses one arm in its parent's space: two-bone IK from `shoulder` to `target`,
 * with the hand's orientation given directly (yaw = fingers inward, pitch =
 * fingers up, roll = palm inward; zero = fingers forward, palm down). `s` is -1
 * for the left arm, 1 for the right. The elbow hangs down, pushed outward by
 * `hintOut` and back by `hintBack`; `swivel` lifts it further outward.
 * Writes position / quaternion / matrix of the three joints.
 */
export function poseArm(
  up: THREE.Object3D, fo: THREE.Object3D, ha: THREE.Object3D,
  shoulder: THREE.Vector3, target: THREE.Vector3, upperLen: number, foreLen: number,
  s: number, swivel: number, yaw: number, pitch: number, roll: number, hintOut: number, hintBack: number,
): void {
  _hint.set(s * hintOut, -1, hintBack);
  _dir.subVectors(target, shoulder).normalize();
  if (swivel !== 0) _hint.addScaledVector(_dir, -_hint.dot(_dir)).applyAxisAngle(_dir, -s * swivel);
  solve2(shoulder, target, upperLen, foreLen, _hint);

  up.position.copy(shoulder);
  _vy.subVectors(shoulder, _mid).normalize();
  basisQuat(up.quaternion, _vy, _perp);
  up.updateMatrix();

  ha.position.copy(_end);
  ha.quaternion.setFromEuler(_e.set(pitch, s * yaw, -s * roll, 'YXZ'));
  ha.updateMatrix();

  // Forearm: along the bone, twisted so its palm side follows the hand.
  fo.position.copy(_mid);
  _f.subVectors(_end, _mid).normalize();
  _n.set(0, -1, 0).applyQuaternion(ha.quaternion);
  _hint.set(0, 0, -1).applyQuaternion(ha.quaternion);
  const fd = _hint.dot(_f), nd = _n.dot(_f);
  _n.multiplyScalar(fd).addScaledVector(_hint, -nd);
  _n.addScaledVector(_f, -_n.dot(_f));
  if (_n.lengthSq() < 1e-4) _n.copy(_perp);
  _vy.copy(_f).multiplyScalar(-1);
  _n.multiplyScalar(-1);
  basisQuat(fo.quaternion, _vy, _n);
  fo.updateMatrix();
}

function node(parent: THREE.Object3D): THREE.Object3D {
  const o = new THREE.Object3D();
  o.matrixAutoUpdate = false;
  parent.add(o);
  return o;
}

export class Rig {
  /** Avatar root: origin at the feet, -Z is forward. */
  readonly root = new THREE.Group();
  readonly body: THREE.Object3D;
  readonly pelvis: THREE.Object3D;
  readonly spine: THREE.Object3D;
  readonly chest: THREE.Object3D;
  readonly neck: THREE.Object3D;
  readonly head: THREE.Object3D;
  readonly upper: [THREE.Object3D, THREE.Object3D];
  readonly fore: [THREE.Object3D, THREE.Object3D];
  readonly hand: [THREE.Object3D, THREE.Object3D];
  readonly thigh: [THREE.Object3D, THREE.Object3D];
  readonly shin: [THREE.Object3D, THREE.Object3D];
  readonly foot: [THREE.Object3D, THREE.Object3D];
  readonly joints: Record<SegName, THREE.Object3D>;
  dims!: Dims;

  constructor() {
    this.root.matrixAutoUpdate = false;
    this.body = node(this.root);
    this.pelvis = node(this.body);
    this.spine = node(this.pelvis);
    this.chest = node(this.spine);
    this.neck = node(this.chest);
    this.head = node(this.neck);
    this.upper = [node(this.chest), node(this.chest)];
    this.fore = [node(this.chest), node(this.chest)];
    this.hand = [node(this.chest), node(this.chest)];
    this.thigh = [node(this.body), node(this.body)];
    this.shin = [node(this.body), node(this.body)];
    this.foot = [node(this.body), node(this.body)];
    this.joints = {
      pelvis: this.pelvis, spine: this.spine, chest: this.chest, head: this.head,
      upperL: this.upper[0], upperR: this.upper[1], foreL: this.fore[0], foreR: this.fore[1],
      handL: this.hand[0], handR: this.hand[1],
      thighL: this.thigh[0], thighR: this.thigh[1], shinL: this.shin[0], shinR: this.shin[1],
      footL: this.foot[0], footR: this.foot[1],
    };
  }

  setDims(d: Dims): void {
    this.dims = d;
    this.spine.position.set(0, d.pelvisH, 0);
    this.chest.position.set(0, d.spineH, 0);
    this.neck.position.set(0, d.chestH, 0);
    this.head.position.set(0, d.neck, 0);
  }

  /** Writes a pose into the joints and refreshes every local matrix. */
  apply(p: Pose): void {
    const d = this.dims;
    const H = d.height, LL = d.legLen;

    // Whole body about its pivot.
    const piv = p[C.PIV] * H;
    this.body.quaternion.setFromEuler(_e.set(-p[C.RP], p[C.RYW], -p[C.RR], 'YXZ'));
    _a.set(0, -piv, 0).applyQuaternion(this.body.quaternion);
    this.body.position.set(_a.x, piv + p[C.RH] * H + _a.y, _a.z);
    this.body.updateMatrix();

    // Spine chain.
    this.pelvis.position.set(p[C.BX] * LL, d.pelvisY + p[C.BY] * LL, -p[C.BZ] * LL);
    this.pelvis.quaternion.setFromEuler(_e.set(-p[C.BP], p[C.BYW], -p[C.BR], 'YXZ'));
    this.pelvis.updateMatrix();
    this.spine.quaternion.setFromEuler(_e.set(-p[C.SP] * 0.5, p[C.SYW] * 0.5, -p[C.SR] * 0.5, 'YXZ'));
    this.spine.updateMatrix();
    this.chest.quaternion.copy(this.spine.quaternion);
    this.chest.updateMatrix();
    this.neck.quaternion.setFromEuler(_e.set(-p[C.HP] * 0.4, p[C.HYW] * 0.4, -p[C.HR] * 0.4, 'YXZ'));
    this.neck.updateMatrix();
    this.head.quaternion.setFromEuler(_e.set(-p[C.HP] * 0.6, p[C.HYW] * 0.6, -p[C.HR] * 0.6, 'YXZ'));
    this.head.updateMatrix();

    // Arms, in chest space.
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const o = C.ARM + i * ARM_N;
      _a.set(s * d.shoulder, d.shoulderY, 0);
      _b.set(_a.x + s * p[o + A.X] * d.armLen, _a.y + p[o + A.Y] * d.armLen, -p[o + A.Z] * d.armLen);
      poseArm(this.upper[i], this.fore[i], this.hand[i], _a, _b, d.upper, d.fore, s, p[o + A.EL], p[o + A.YW], p[o + A.P], p[o + A.R], 0.25, 0.35);
    }

    // Legs, in body space.
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const o = C.LEG + i * LEG_N;
      _a.set(s * d.hipX, d.hipY - d.pelvisY, 0).applyQuaternion(this.pelvis.quaternion).add(this.pelvis.position);
      _b.set(s * d.hipX + s * p[o + L.X] * LL, d.ankleH + p[o + L.Y] * LL, -p[o + L.Z] * LL);
      const ka = p[o + L.YW] * 0.7 + p[o + L.KN];
      _hint.set(s * Math.sin(ka), 0.15, -Math.cos(ka));
      solve2(_a, _b, d.thigh, d.shin, _hint);

      const th = this.thigh[i], sh = this.shin[i], ft = this.foot[i];
      th.position.copy(_a);
      _vy.subVectors(_a, _mid).normalize();
      _n.copy(_perp).multiplyScalar(-1);
      basisQuat(th.quaternion, _vy, _n);
      th.updateMatrix();

      sh.position.copy(_mid);
      _vy.subVectors(_mid, _end).normalize();
      basisQuat(sh.quaternion, _vy, _n);
      sh.updateMatrix();

      ft.position.copy(_end);
      ft.quaternion.setFromEuler(_e.set(p[o + L.P], -s * p[o + L.YW], 0, 'YXZ'));
      ft.updateMatrix();
    }
  }

  /** World position of a point given in a joint's local space. Valid after the world matrices were refreshed. */
  worldPoint(joint: THREE.Object3D, x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(x, y, z).applyMatrix4(joint.matrixWorld);
  }
}

