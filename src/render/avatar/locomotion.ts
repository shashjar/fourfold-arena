// Procedural movement poses: the walk / run cycle and every traversal state.
// Each function writes a complete pose over a pre-filled stance.

import { A, ARM_N, C, FIST, KNIFE, L, LEG_N, OPEN, RELAX, arm, hand, hand3, head, leg, mix, pelvis, root, smooth, spine, sstep, type Pose } from './pose';

const PI = Math.PI;
const TAU = PI * 2;

/** Ground contact fraction of a step and stance travel (leg lengths) for a normalised speed. */
export const gaitDuty = (run: number): number => mix(0.62, 0.3, run);
export const gaitTravel = (speedN: number, back: number, side: number, crouch: number): number =>
  Math.min(1, 0.62 * Math.sqrt(speedN)) * (1 - 0.3 * back - 0.5 * side) * (1 - 0.3 * crouch);

/**
 * Walk / run cycle. `phase` 0–1 is one full cycle (left heel strikes at 0),
 * `speedN` the ground speed in m/s for a 0.8 m leg, (`fwd`, `right`) the unit
 * travel direction in body space, `run` 0–1 the walk→run blend.
 * A planted foot travels backward at exactly the body's speed, so it does not
 * slide.
 */
export function gaitPose(p: Pose, phase: number, speedN: number, fwd: number, right: number, run: number, crouch: number): void {
  const back = fwd < 0 ? -fwd : 0;
  const side = right < 0 ? -right : right;
  const S = gaitTravel(speedN, back, side, crouch);
  const duty = gaitDuty(run);
  const amp = Math.min(1, speedN * 0.8);
  const liftH = mix(0.09, 0.3, run) * amp;
  const face = fwd >= -0.3 ? 1 : -1;
  const sw = Math.cos(TAU * phase);
  const sn = Math.sin(TAU * phase);

  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? -1 : 1;
    let u = phase + i * 0.5;
    u -= Math.floor(u);
    let d: number, y: number, pitch: number;
    if (u < duty) {
      const k = u / duty;
      d = S * (0.5 - k);
      const strike = 1 - sstep(0, 0.22, k), off = sstep(0.68, 1, k);
      pitch = (0.42 * strike - 0.8 * off) * face * amp;
      y = 0.05 * off * amp;
    } else {
      const v = (u - duty) / (1 - duty);
      d = S * (-0.5 + smooth(v));
      // Running kicks the heel up behind early in the swing.
      const arc = Math.sin(PI * Math.pow(v, mix(1, 0.7, run)));
      y = liftH * arc + 0.05 * amp * (1 - v);
      pitch = mix(-0.8 - 0.6 * run, 0.42, smooth(v * 1.1)) * face * amp;
    }
    leg(p, i, 0.075 + 0.1 * side + s * d * right, y, d * fwd, pitch, 0.1 + 0.1 * side, 0.05 + 0.25 * side);
  }

  const f = fwd > 0 ? fwd : fwd * 0.5;
  pelvis(
    p,
    -sn * 0.028 * (1 - run) * amp,
    -(0.03 + 0.055 * run) * amp + Math.cos(TAU * 2 * phase - 0.7) * (0.012 + 0.024 * run) * amp,
    0,
    0,
    -sw * 0.15 * fwd * amp,
    sn * 0.04 * amp,
  );
  root(p, f * (0.04 + 0.2 * run) * amp, 0, right * (0.05 + 0.1 * run) * amp, 0, 0.3);
  const twist = sw * (0.12 + 0.18 * run) * fwd * amp;
  spine(p, (0.04 + 0.1 * run * (fwd > 0 ? fwd : 0)) * amp, twist, -sn * 0.03 * amp);
  head(p, -f * (0.04 + 0.2 * run) * 0.7 * amp, -twist * 0.75 + sw * 0.11 * fwd * amp, 0);

  for (let i = 0; i < 2; i++) {
    const a = (i === 1 ? sw : -sw) * (0.35 + 0.65 * (1 - side)) * face * amp;
    const ap = a > 0 ? a : 0;
    arm(
      p, i,
      mix(0.15, 0.1 - 0.1 * ap, run),
      mix(-0.93 + 0.05 * ap, -0.5 + 0.3 * a, run),
      mix(0.07 + 0.26 * a, 0.2 + 0.36 * a, run),
      mix(0.1, 0.25, run),
      0,
      mix(-1.4 + 0.35 * a, 0.3 + 0.7 * a, run),
      mix(1.3, 1.4, run),
    );
    hand3(p, i, mix(0.3, 1, run), mix(0.4, 1, run), mix(0.35, 1, run));
  }
}

/** Airborne: `vy` is the vertical speed in m/s (rising → tucked, falling → reaching). */
export function airPose(p: Pose, vy: number, t: number): void {
  const fall = sstep(2, -4, vy);
  const flut = Math.sin(t * 11) * 0.02 * fall;
  pelvis(p, 0, 0, 0, mix(-0.1, 0.06, fall));
  root(p, mix(-0.03, 0.1, fall), 0, 0, 0, 0.55);
  spine(p, mix(-0.12, 0.14, fall));
  head(p, mix(-0.1, 0.25, fall));
  leg(p, 1, mix(0.08, 0.17, fall), mix(0.34, 0.1, fall), mix(0.26, 0.16, fall), mix(-0.35, -0.2, fall), 0.15, 0.1);
  leg(p, 0, mix(0.08, 0.17, fall), mix(0.1, 0.2, fall), mix(-0.28, -0.14, fall), mix(-0.8, -0.5, fall), 0.15, 0.1);
  for (let i = 0; i < 2; i++) {
    arm(p, i, mix(0.42, 0.78, fall), mix(0.3, 0.5 + flut, fall), mix(0.2, 0.02, fall), mix(0.6, 0.9, fall), mix(0, -0.6, fall), mix(0.7, 0.8, fall), mix(1.2, 0.5, fall));
    hand(p, i, fall > 0.5 ? OPEN : RELAX);
  }
}

/** Slide: low, leaning back, one leg leading, a hand trailing on the ground. */
export function slidePose(p: Pose, t: number): void {
  const w = Math.sin(t * 17) * 0.006;
  root(p, 0, 0, 0.06, 0, 0.1);
  pelvis(p, 0, -0.74 + w, -0.12, -0.5, 0.12, 0);
  spine(p, 0.1, -0.1);
  head(p, 0.45, 0, 0);
  leg(p, 1, 0.05, 0.04, 0.9, 0.55, 0.1, 0);
  leg(p, 0, 0.14, 0.0, 0.3, 0.0, 0.3, 0.2);
  arm(p, 0, 0.3, -0.72, -0.5, 0.4, -0.3, -0.9, 0.3);
  hand(p, 0, OPEN);
  arm(p, 1, 0.3, 0.02, 0.6, 0.6, 0, 0.3, 0.8);
  hand(p, 1, KNIFE);
}

/** Swimming: treads water when slow (`k` → 0), front crawl at speed (`k` → 1). */
export function swimPose(p: Pose, t: number, k: number): void {
  const tilt = mix(0.18, 1.3, k);
  root(p, tilt, 0, Math.sin(t * 5) * 0.14 * k, 0, 0.55);
  pelvis(p, 0, 0, 0, -0.08 * k);
  spine(p, -0.1 * k, Math.sin(t * 5) * 0.12 * k);
  head(p, mix(-0.12, -0.95, k), 0, 0);
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? 0 : PI;
    // Tread: egg-beater legs, sculling arms.  Crawl: flutter kick, windmill arms.
    const eg = t * 4.2 + s;
    const fl = Math.sin(t * 10 + s);
    leg(
      p, i,
      mix(0.14 + 0.07 * Math.sin(eg), 0.07, k),
      mix(0.2 + 0.1 * Math.cos(eg), 0.03, k),
      mix(0.06 * Math.sin(eg), 0.17 * fl, k),
      mix(-0.5, -1.0, k),
      0.25,
      mix(0.35, 0, k),
    );
    const sc = t * 3 + s;
    const cr = t * 5 + s;
    arm(
      p, i,
      mix(0.62 + 0.14 * Math.sin(sc), 0.16, k),
      mix(-0.1, 0.18 + 0.78 * Math.cos(cr), k),
      mix(0.36 + 0.08 * Math.cos(sc), 0.1 + 0.3 * Math.sin(cr), k),
      0.8,
      mix(-0.4, 0, k),
      mix(0, 1.2, k),
      mix(0.2, 0.2, k),
    );
    hand(p, i, KNIFE);
  }
}

/** Glide: prone on the air, arms spread like wings. `bank` rolls into turns. */
export function glidePose(p: Pose, t: number, bank: number): void {
  const w = Math.sin(t * 1.7) * 0.03;
  root(p, 1.12, 0, bank, 0, 0.55);
  pelvis(p, 0, 0, 0, -0.1);
  spine(p, -0.3, 0, bank * 0.3);
  head(p, -0.75, 0, 0);
  for (let i = 0; i < 2; i++) {
    arm(p, i, 0.96, 0.16 + w, -0.1, 0.4, -PI / 2, 0, 0);
    hand(p, i, OPEN);
    leg(p, i, 0.03 + i * 0.02, 0.02 + i * 0.05, -0.1 - i * 0.08, -1.1, 0.1, 0);
  }
}

/** Surf: wide, low, side-on stance with the arms out for balance. */
export function surfPose(p: Pose, t: number, lean: number): void {
  const w = Math.sin(t * 2.3), w2 = Math.sin(t * 3.7 + 1);
  root(p, 0.06, 0, lean + w * 0.05, 0, 0.05);
  pelvis(p, 0, -0.32 + w2 * 0.015, 0, 0.05, 0.95, 0);
  spine(p, 0.22, -0.5, w * 0.05);
  head(p, -0.1, -0.45, 0);
  leg(p, 1, 0.0, 0, 0.46, 0, -0.75, 0.25);
  leg(p, 0, 0.0, 0, -0.44, 0, 0.8, 0.2);
  arm(p, 1, 0.84, -0.12 + w * 0.05, 0.3, 0.5, -1.2, 0.1, 0.2);
  arm(p, 0, 0.86, 0.18 - w * 0.05, -0.12, 0.5, -1.4, 0.2, 0.2);
  hand(p, 0, OPEN);
  hand(p, 1, OPEN);
}

/** Flight: hovering upright when slow, laid out head-first at speed. */
export function flyPose(p: Pose, t: number, k: number, bank: number): void {
  const w = Math.sin(t * 2.1);
  root(p, mix(0.12, 1.0, k), 0, bank, 0.012 * w, 0.55);
  pelvis(p, 0, 0, 0, -0.06);
  spine(p, mix(-0.05, -0.28, k), 0, bank * 0.3);
  head(p, mix(-0.05, -0.7, k), 0, 0);
  leg(p, 1, 0.05, 0.03, mix(-0.03, -0.12, k), -0.95, 0.1, 0);
  leg(p, 0, 0.06, mix(0.14, 0.24, k), mix(0.1, 0.14, k), -0.8, 0.1, 0.1);
  for (let i = 0; i < 2; i++) {
    arm(p, i, mix(0.42, 0.32, k), mix(-0.78, -0.86, k) + 0.02 * w, mix(0.12, -0.28, k), 0.3, 0, mix(-1.0, -1.3, k), mix(0.6, 1.2, k));
    hand(p, i, KNIFE);
  }
}

/**
 * Knock-out: `k` 0–1 is the fall (buckle → flat on the ground). `back` is true
 * when the fighter falls onto their back (pushed from the front), otherwise
 * they fall face down. `lift` raises the body so it rests on the ground.
 */
export function koPose(p: Pose, k: number, back: boolean, lift: number, twist: number): void {
  const drop = k * k * (3 - 2 * k);
  const buckle = Math.sin(PI * Math.min(1, k * 1.15));
  const sgn = back ? -1 : 1;
  // A little bounce at impact.
  const bounce = k > 0.82 ? Math.sin((k - 0.82) / 0.18 * PI) * 0.035 : 0;
  // Whatever the body was doing (leaning, gliding), it ends up rotating about the feet.
  const e = sstep(0, 0.3, k);
  p[C.RP] = mix(p[C.RP], sgn * (PI / 2) * Math.pow(k, 1.8) - sgn * bounce, e);
  p[C.RYW] = mix(p[C.RYW], 0, e);
  p[C.RR] = mix(p[C.RR], twist * drop * 0.2, e);
  p[C.RH] = mix(p[C.RH], lift * drop + bounce * 0.3, e);
  p[C.PIV] = mix(p[C.PIV], 0.02, e);
  for (let i = C.BX; i <= C.BR; i++) p[i] *= 1 - drop;
  p[C.BY] += -0.2 * buckle;
  spine(p, mix(p[C.SP], back ? -0.12 : 0.1, drop) + sgn * -0.3 * buckle, twist * 0.25 * drop, twist * 0.1 * drop);
  head(p, mix(p[C.HP], back ? -0.25 : -0.1, drop) + sgn * 0.5 * buckle, (back ? 0.5 : 1.1) * drop * (twist >= 0 ? 1 : -1), 0.15 * drop);
  for (let i = 0; i < 2; i++) {
    const o = C.ARM + i * ARM_N, lo = C.LEG + i * LEG_N;
    const fl = buckle * (1 - drop * 0.5);
    // Arms fling up as the body goes, then lie where they land.
    const tx = back ? 0.82 - i * 0.2 : 0.5 + i * 0.25;
    const ty = back ? 0.2 + i * 0.35 : 0.72 - i * 0.6;
    const tz = back ? -0.08 : 0.16;
    p[o + A.X] = mix(p[o + A.X], tx, drop) + 0.25 * fl;
    p[o + A.Y] = mix(p[o + A.Y], ty, drop) + 0.45 * fl;
    p[o + A.Z] = mix(p[o + A.Z], tz, drop) + (back ? 0.4 : 0.1) * fl;
    p[o + A.EL] = mix(p[o + A.EL], 0.9, drop);
    p[o + A.YW] = mix(p[o + A.YW], -0.9, drop);
    p[o + A.P] = mix(p[o + A.P], back ? 0.6 : 1.2, drop);
    p[o + A.R] = mix(p[o + A.R], back ? PI : 0, drop);
    p[o + A.CA] = mix(p[o + A.CA], 0.3, drop);
    p[o + A.CB] = mix(p[o + A.CB], 0.4, drop);
    p[o + A.TH] = mix(p[o + A.TH], 0.3, drop);
    p[lo + L.X] = mix(p[lo + L.X], 0.14 + i * 0.1, drop);
    p[lo + L.Y] = mix(p[lo + L.Y], back ? 0.02 + i * 0.2 : 0.1 - i * 0.06, drop) + 0.1 * buckle;
    p[lo + L.Z] = mix(p[lo + L.Z], back ? 0.04 + i * 0.22 : -0.06 - i * 0.12, drop) + 0.12 * buckle * (i === 0 ? 1 : -0.5);
    p[lo + L.P] = mix(p[lo + L.P], back ? -0.3 : -1.0, drop);
    p[lo + L.YW] = mix(p[lo + L.YW], 0.5, drop);
    p[lo + L.KN] = mix(p[lo + L.KN], 0.5 * i, drop);
  }
}

/** Respawn: down on one knee, head bowed, a fist on the ground (blended out as the fighter stands). */
export function risePose(p: Pose): void {
  root(p, 0, 0, 0, 0, 0.3);
  pelvis(p, 0, -0.52, 0.02, 0.2);
  spine(p, 0.5);
  head(p, 0.35);
  leg(p, 0, 0.12, 0, 0.3, 0, 0.2, 0.1);
  leg(p, 1, 0.12, 0.05, -0.36, -1.0, 0.1, 0.1);
  arm(p, 1, 0.05, -0.8, 0.42, 0.4, 0, -1.3, 1.0);
  hand(p, 1, FIST);
  arm(p, 0, 0.0, -0.42, 0.52, 0.9, 0.9, -0.3, 0.6);
  hand(p, 0, RELAX);
}
