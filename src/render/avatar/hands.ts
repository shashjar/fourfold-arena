// The hand: a palm, a thumb and two finger mittens (index+middle, ring+little),
// each mitten with two phalanges. Third-person avatars bake a handful of shapes
// into single meshes; the first-person rig articulates the parts live.
//
// Hand space (right hand; the left is mirrored in X): wrist at the origin,
// fingers along -Z, palm facing -Y, thumb on the -X side.

import * as THREE from 'three';
import { Geo, xf } from './geo';

export interface HandStyle {
  scale: number;
  /** Palm / back colour (skin or glove). */
  palm: number;
  /** Finger colour (skin under a fingerless glove, same as palm for mittens). */
  fingers: number;
  /** Thick, squared stone fingers. */
  blocky?: boolean;
  /** Raised plate on the back of the hand (colour). */
  plate?: number;
  /** Knuckle studs (colour) — a row of small blocks over the first knuckles. */
  studs?: number;
  /** Caps on the first two fingertips (colour). */
  tips?: number;
}

export const HAND_PARTS = ['palm', 'a1', 'a2', 'b1', 'b2', 't1', 't2'] as const;
export type HandPart = (typeof HAND_PARTS)[number];

const PALM_LEN = 0.1;
const A_X = -0.0245, B_X = 0.0235;
const A1 = 0.05, A2 = 0.045, B1 = 0.045, B2 = 0.04, T1 = 0.042, T2 = 0.036;
const THUMB_BASE: readonly [number, number, number] = [-0.043, -0.006, -0.028];
const TD0: readonly [number, number, number] = [-0.85, -0.05, -0.52];
const TD1: readonly [number, number, number] = [-0.28, -0.14, -0.95];
const TD2: readonly [number, number, number] = [0.42, -0.52, -0.74];

const ALONG_Z = xf(0, 0, 0, -Math.PI / 2, 0, 0);
const K = Math.SQRT2;

/** A squared bar from z = 0 to z = -len. */
function bar(g: Geo, len: number, hw0: number, hh0: number, hw1: number, hh1: number, oy = 0): void {
  g.tube(
    [
      [0, hw0 * K, hh0 * K, 0, oy],
      [len, hw1 * K, hh1 * K, 0, oy],
    ],
    4,
    ALONG_Z,
    { phase: Math.PI / 4 },
  );
}

/** Geometry of one hand part in its own joint space, at the style's scale. */
export function handPartGeo(g: Geo, part: HandPart, st: HandStyle): void {
  const s = st.scale;
  const th = st.blocky ? 1.3 : 1;
  g.shade(0.9, 1);
  switch (part) {
    case 'palm':
      g.c(st.palm);
      bar(g, PALM_LEN * s, 0.035 * s, 0.017 * s * th, 0.0485 * s, 0.019 * s * th, -0.003 * s);
      if (st.plate !== undefined) {
        g.c(st.plate);
        g.box(0.08 * s, 0.016 * s, 0.07 * s, xf(0, 0.022 * s * th, -0.055 * s));
      }
      if (st.studs !== undefined) {
        g.c(st.studs);
        for (let i = 0; i < 4; i++) g.box(0.017 * s, 0.012 * s, 0.02 * s, xf((-0.036 + i * 0.024) * s, 0.02 * s * th, -0.095 * s));
      }
      break;
    case 'a1':
      g.c(st.fingers);
      bar(g, A1 * s, 0.0225 * s, 0.0145 * s * th, 0.0215 * s, 0.0135 * s * th);
      break;
    case 'a2':
      g.c(st.tips ?? st.fingers);
      bar(g, A2 * s, 0.0215 * s, 0.0135 * s * th, 0.018 * s, 0.01 * s * th);
      break;
    case 'b1':
      g.c(st.fingers);
      bar(g, B1 * s, 0.0215 * s, 0.014 * s * th, 0.02 * s, 0.013 * s * th);
      break;
    case 'b2':
      g.c(st.fingers);
      bar(g, B2 * s, 0.02 * s, 0.013 * s * th, 0.015 * s, 0.0095 * s * th);
      break;
    case 't1':
      g.c(st.fingers);
      bar(g, T1 * s, 0.0155 * s * th, 0.0145 * s * th, 0.014 * s * th, 0.013 * s * th);
      break;
    case 't2':
      g.c(st.fingers);
      bar(g, T2 * s, 0.014 * s * th, 0.013 * s * th, 0.0105 * s * th, 0.0095 * s * th);
      break;
  }
}

const _dir = new THREE.Vector3();
const _fwd = new THREE.Vector3(0, 0, -1);
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _one = new THREE.Vector3(1, 1, 1);
const _pos = new THREE.Vector3();

/**
 * Local transform of a hand part relative to its parent (the palm for a1 / b1 /
 * t1, the first phalanx for a2 / b2 / t2) for the given finger curls and thumb
 * value. Written for the right hand; `side` -1 mirrors it for the left.
 */
export function handPartPose(part: HandPart, st: HandStyle, curlA: number, curlB: number, thumb: number, side: number, pos: THREE.Vector3, quat: THREE.Quaternion): void {
  const s = st.scale;
  switch (part) {
    case 'palm':
      pos.set(0, 0, 0);
      quat.identity();
      return;
    case 'a1':
      pos.set(A_X * s * side, 0, -PALM_LEN * s);
      quat.setFromEuler(_e.set(-curlA * 1.5, 0, 0));
      return;
    case 'a2':
      pos.set(0, 0, -A1 * s);
      quat.setFromEuler(_e.set(-curlA * 1.7, 0, 0));
      return;
    case 'b1':
      pos.set(B_X * s * side, 0, -PALM_LEN * 0.97 * s);
      quat.setFromEuler(_e.set(-curlB * 1.5, 0, 0));
      return;
    case 'b2':
      pos.set(0, 0, -B1 * s);
      quat.setFromEuler(_e.set(-curlB * 1.7, 0, 0));
      return;
    case 't1': {
      pos.set(THUMB_BASE[0] * s * side, THUMB_BASE[1] * s, THUMB_BASE[2] * s);
      const t = thumb < 0 ? 0 : thumb > 1 ? 1 : thumb;
      if (t < 0.5) {
        const k = t * 2;
        _dir.set(TD0[0] + (TD1[0] - TD0[0]) * k, TD0[1] + (TD1[1] - TD0[1]) * k, TD0[2] + (TD1[2] - TD0[2]) * k);
      } else {
        const k = (t - 0.5) * 2;
        _dir.set(TD1[0] + (TD2[0] - TD1[0]) * k, TD1[1] + (TD2[1] - TD1[1]) * k, TD1[2] + (TD2[2] - TD1[2]) * k);
      }
      _dir.x *= side;
      _dir.normalize();
      quat.setFromUnitVectors(_fwd, _dir);
      return;
    }
    case 't2':
      pos.set(0, 0, -T1 * s);
      quat.setFromEuler(_e.set(-(0.12 + thumb * 0.45), 0, 0));
      return;
  }
}

const PARENT: Record<HandPart, HandPart | null> = { palm: null, a1: 'palm', a2: 'a1', b1: 'palm', b2: 'b1', t1: 'palm', t2: 't1' };
export const handPartParent = (p: HandPart): HandPart | null => PARENT[p];

/** Bakes a whole right hand in one shape into `g` (set `g.flipX` for a left hand). */
export function bakeHand(g: Geo, st: HandStyle, curlA: number, curlB: number, thumb: number): void {
  const mats = {} as Record<HandPart, THREE.Matrix4>;
  for (const part of HAND_PARTS) {
    handPartPose(part, st, curlA, curlB, thumb, 1, _pos, _q);
    const local = new THREE.Matrix4().compose(_pos, _q, _one);
    const parent = PARENT[part];
    mats[part] = parent ? new THREE.Matrix4().multiplyMatrices(mats[parent], local) : local;
    const pg = new Geo();
    handPartGeo(pg, part, st);
    g.add(pg, mats[part]);
  }
}

/** Curl levels baked for third-person hands. */
export const CURL_LEVELS = [0, 0.5, 1] as const;
export const THUMB_LEVELS = [0.15, 0.95] as const;
export const BAKED_HANDS = CURL_LEVELS.length * CURL_LEVELS.length * THUMB_LEVELS.length;

/** Index of the baked shape closest to the given curls. */
export function bakedHandIndex(curlA: number, curlB: number, thumb: number): number {
  const a = curlA < 0.28 ? 0 : curlA < 0.75 ? 1 : 2;
  const b = curlB < 0.28 ? 0 : curlB < 0.75 ? 1 : 2;
  const t = thumb < 0.6 ? 0 : 1;
  return (a * 3 + b) * 2 + t;
}

/** Palm centre in hand space for a hand scale (where effects attach). */
export const PALM_CENTER: readonly [number, number, number] = [0, -0.02, -0.07];
