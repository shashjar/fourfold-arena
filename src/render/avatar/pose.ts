// Pose representation shared by the third-person avatar animation.
//
// A pose is a flat Float32Array of channels. Limbs are described by IK targets
// rather than joint angles, which keeps key poses readable and independent of a
// fighter's proportions:
//   - hands: position relative to the shoulder in arm lengths (x = outward,
//     y = up, z = forward), an elbow swivel, and the hand's orientation in chest
//     space (yaw = fingers inward, pitch = fingers up, roll = palm inward);
//   - feet: position relative to the standing foot in leg lengths (x = outward,
//     y = up, z = forward), foot pitch (toes up), toe-out and knee-out angles;
//   - pelvis offset in leg lengths, spine / head / root rotations in radians
//     (pitch = forward, yaw = left, roll = right).
// Left and right limbs use mirrored conventions, so a pose mirrors by swapping
// the limb blocks and negating the lateral channels.

export type Pose = Float32Array;

export const C = {
  /** Pelvis offset: right, up, forward (leg lengths). */
  BX: 0, BY: 1, BZ: 2,
  /** Pelvis pitch, yaw, roll. */
  BP: 3, BYW: 4, BR: 5,
  /** Whole-body pitch, yaw, roll about a pivot; lift (heights); pivot height (heights). */
  RP: 6, RYW: 7, RR: 8, RH: 9, PIV: 10,
  /** Spine (shared between abdomen and chest). */
  SP: 11, SYW: 12, SR: 13,
  /** Head (shared between neck and head). */
  HP: 14, HYW: 15, HR: 16,
  /** Arm block start (left); right is ARM + ARM_N. */
  ARM: 17,
  /** Leg block start (left); right is LEG + LEG_N. */
  LEG: 37,
} as const;

export const ARM_N = 10;
export const LEG_N = 6;
export const POSE_SIZE = C.LEG + LEG_N * 2;

/** Offsets inside an arm block. */
export const A = { X: 0, Y: 1, Z: 2, EL: 3, YW: 4, P: 5, R: 6, CA: 7, CB: 8, TH: 9 } as const;
/** Offsets inside a leg block. */
export const L = { X: 0, Y: 1, Z: 2, P: 3, YW: 4, KN: 5 } as const;

/** Side index: 0 = left, 1 = right. */
export type SideIx = number;

export const newPose = (): Pose => new Float32Array(POSE_SIZE);

export function copyPose(out: Pose, a: Pose): Pose {
  out.set(a);
  return out;
}

export function lerpPose(out: Pose, a: Pose, b: Pose, t: number): Pose {
  for (let i = 0; i < POSE_SIZE; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  return out;
}

const isLower = (i: number): boolean => i < C.RP || i >= C.LEG;

/** Blend with separate weights for the upper body (root, spine, head, arms) and the lower body (pelvis, legs). */
export function lerpPoseSplit(out: Pose, a: Pose, b: Pose, upper: number, lower: number): Pose {
  for (let i = 0; i < POSE_SIZE; i++) out[i] = a[i] + (b[i] - a[i]) * (isLower(i) ? lower : upper);
  return out;
}

/** Blend with separate weights for the core (pelvis, root, spine, head), the arms and the legs. */
export function lerpPoseParts(out: Pose, a: Pose, b: Pose, core: number, arms: number, legs: number): Pose {
  for (let i = 0; i < C.ARM; i++) out[i] = a[i] + (b[i] - a[i]) * core;
  for (let i = C.ARM; i < C.LEG; i++) out[i] = a[i] + (b[i] - a[i]) * arms;
  for (let i = C.LEG; i < POSE_SIZE; i++) out[i] = a[i] + (b[i] - a[i]) * legs;
  return out;
}

/** Mirrors a pose left ↔ right in place. */
export function mirrorPose(p: Pose): Pose {
  p[C.BX] = -p[C.BX];
  p[C.BYW] = -p[C.BYW];
  p[C.BR] = -p[C.BR];
  p[C.RYW] = -p[C.RYW];
  p[C.RR] = -p[C.RR];
  p[C.SYW] = -p[C.SYW];
  p[C.SR] = -p[C.SR];
  p[C.HYW] = -p[C.HYW];
  p[C.HR] = -p[C.HR];
  for (let i = 0; i < ARM_N; i++) {
    const t = p[C.ARM + i];
    p[C.ARM + i] = p[C.ARM + ARM_N + i];
    p[C.ARM + ARM_N + i] = t;
  }
  for (let i = 0; i < LEG_N; i++) {
    const t = p[C.LEG + i];
    p[C.LEG + i] = p[C.LEG + LEG_N + i];
    p[C.LEG + LEG_N + i] = t;
  }
  return p;
}

// ---- authoring helpers ----------------------------------------------------

/** Hand shapes as [curl of index+middle, curl of ring+little, thumb (0 splayed, 0.5 alongside, 1 tucked)]. */
export type HandShape = readonly [number, number, number];
export const OPEN: HandShape = [0, 0, 0];
export const RELAX: HandShape = [0.3, 0.4, 0.35];
export const FIST: HandShape = [1, 1, 1];
export const POINT: HandShape = [0, 1, 1];
export const KNIFE: HandShape = [0, 0, 0.5];
export const PINCH: HandShape = [0.55, 0.3, 0.9];
export const CUP: HandShape = [0.45, 0.5, 0.25];

/** Hand target: position (arm lengths from the shoulder), elbow swivel, orientation. */
export function arm(p: Pose, side: SideIx, x: number, y: number, z: number, elbow = 0, yaw = 0, pitch = 0, roll = 0): void {
  const o = C.ARM + side * ARM_N;
  p[o + A.X] = x;
  p[o + A.Y] = y;
  p[o + A.Z] = z;
  p[o + A.EL] = elbow;
  p[o + A.YW] = yaw;
  p[o + A.P] = pitch;
  p[o + A.R] = roll;
}

export function hand(p: Pose, side: SideIx, s: HandShape): void {
  const o = C.ARM + side * ARM_N;
  p[o + A.CA] = s[0];
  p[o + A.CB] = s[1];
  p[o + A.TH] = s[2];
}

/** Hand shape from three numbers (no array needed in per-frame code). */
export function hand3(p: Pose, side: SideIx, curlA: number, curlB: number, thumb: number): void {
  const o = C.ARM + side * ARM_N;
  p[o + A.CA] = curlA;
  p[o + A.CB] = curlB;
  p[o + A.TH] = thumb;
}

/** Foot target: offset from the standing foot (leg lengths), foot pitch (toes up), toe-out, knee-out. */
export function leg(p: Pose, side: SideIx, x: number, y: number, z: number, pitch = 0, toeOut = 0, kneeOut = 0): void {
  const o = C.LEG + side * LEG_N;
  p[o + L.X] = x;
  p[o + L.Y] = y;
  p[o + L.Z] = z;
  p[o + L.P] = pitch;
  p[o + L.YW] = toeOut;
  p[o + L.KN] = kneeOut;
}

/** Pelvis offset (leg lengths: right, up, forward) and rotation. */
export function pelvis(p: Pose, x: number, y: number, z: number, pitch = 0, yaw = 0, roll = 0): void {
  p[C.BX] = x;
  p[C.BY] = y;
  p[C.BZ] = z;
  p[C.BP] = pitch;
  p[C.BYW] = yaw;
  p[C.BR] = roll;
}

export function spine(p: Pose, pitch: number, yaw = 0, roll = 0): void {
  p[C.SP] = pitch;
  p[C.SYW] = yaw;
  p[C.SR] = roll;
}

export function head(p: Pose, pitch: number, yaw = 0, roll = 0): void {
  p[C.HP] = pitch;
  p[C.HYW] = yaw;
  p[C.HR] = roll;
}

/** Whole-body rotation about a pivot `piv` heights above the feet, and a lift in heights. */
export function root(p: Pose, pitch: number, yaw = 0, roll = 0, lift = 0, piv = 0.5): void {
  p[C.RP] = pitch;
  p[C.RYW] = yaw;
  p[C.RR] = roll;
  p[C.RH] = lift;
  p[C.PIV] = piv;
}

// ---- small maths ------------------------------------------------------------

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (t: number): number => {
  t = clamp01(t);
  return t * t * (3 - 2 * t);
};
export const sstep = (a: number, b: number, x: number): number => smooth((x - a) / (b - a));
export const easeOut = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);
export const easeIn = (t: number): number => Math.pow(clamp01(t), 3);
export const easeOutBack = (t: number, k = 1.70158): number => {
  t = clamp01(t);
  return 1 + (k + 1) * Math.pow(t - 1, 3) + k * Math.pow(t - 1, 2);
};
export const damp = (a: number, b: number, lambda: number, dt: number): number => a + (b - a) * (1 - Math.exp(-lambda * dt));
export const wrapAngle = (a: number): number => {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
};
/** Cheap smooth pseudo-noise in [-1, 1]. */
export const wobble = (t: number, seed: number): number =>
  Math.sin(t * 1.0 + seed * 12.9898) * 0.5 + Math.sin(t * 2.3 + seed * 78.233) * 0.3 + Math.sin(t * 4.1 + seed * 37.719) * 0.2;
/** Deterministic hash noise in [-1, 1] for jitter. */
export const hashNoise = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
};
