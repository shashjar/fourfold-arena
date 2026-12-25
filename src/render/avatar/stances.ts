// Standing poses: each fighter's idle stance (with its own idle motion), guard
// stance and the six emotes. Every function writes a complete pose.

import { A, ARM_N, C, CUP, FIST, KNIFE, OPEN, POINT, RELAX, arm, hand, hand3, head, leg, pelvis, root, spine, smooth, sstep, type HandShape, type Pose } from './pose';

const PI = Math.PI;

/** Relaxed standing figure: the starting point of every other pose. */
export function neutral(p: Pose): void {
  p.fill(0);
  p[C.PIV] = 0.5;
  arm(p, 0, 0.12, -0.95, 0.08, 0, 0, -1.45, 1.3);
  arm(p, 1, 0.12, -0.95, 0.08, 0, 0, -1.45, 1.3);
  hand(p, 0, RELAX);
  hand(p, 1, RELAX);
  leg(p, 0, 0.07, 0, 0, 0, 0.18);
  leg(p, 1, 0.07, 0, 0, 0, 0.18);
}

export interface StanceInfo {
  /** Breathing period in seconds and depth. */
  breath: number;
  depth: number;
  /** Shape used wherever a move asks for an "open" hand. */
  open: HandShape;
}

const INFO: Record<string, StanceInfo> = {
  ines: { breath: 4.2, depth: 1, open: OPEN },
  oskar: { breath: 5, depth: 0.7, open: KNIFE },
  ottoline: { breath: 4.6, depth: 1.2, open: FIST },
  idris: { breath: 3.4, depth: 0.8, open: OPEN },
  teo: { breath: 2.4, depth: 1, open: FIST },
  honoria: { breath: 5.5, depth: 0.5, open: KNIFE },
  miri: { breath: 2.8, depth: 0.9, open: KNIFE },
  tobias: { breath: 5.2, depth: 1.5, open: OPEN },
  tamsin: { breath: 3.2, depth: 0.9, open: OPEN },
  ansel: { breath: 7, depth: 0.5, open: OPEN },
  dummy: { breath: 1e9, depth: 0, open: OPEN },
  // The echoes of Last Lantern: no hands to open, so every hand shape is a fist too small to see.
  ashmote: { breath: 1.3, depth: 0.5, open: FIST },
  brinecough: { breath: 3.1, depth: 1.8, open: FIST },
  slagback: { breath: 6.5, depth: 1.6, open: FIST },
  unrung: { breath: 9, depth: 0.5, open: FIST },
  fallback: { breath: 3.8, depth: 1, open: OPEN },
};
export const stanceInfo = (key: string): StanceInfo => INFO[key] ?? INFO.fallback;

/**
 * A fighter's idle stance at time `t` (seconds, for the small idle motions each
 * one has). With `t` = 0 the pose is the static base that actions start from.
 */
export function stance(key: string, p: Pose, t: number): void {
  neutral(p);
  switch (key) {
    case 'ines': {
      // Low, planted; open palms circle slowly as if stirring the water.
      pelvis(p, 0, -0.07, 0);
      spine(p, 0.06);
      leg(p, 0, 0.17, 0, 0.03, 0, 0.32);
      leg(p, 1, 0.17, 0, -0.03, 0, 0.32);
      const a = t * 1.3;
      arm(p, 1, -0.02 + Math.cos(a) * 0.07, -0.56, 0.44 + Math.sin(a) * 0.07, 0.7, 0.25, 0.1, 0.1);
      arm(p, 0, -0.02 + Math.cos(a + PI) * 0.07, -0.56, 0.44 + Math.sin(a + PI) * 0.07, 0.7, 0.25, 0.1, 0.1);
      hand(p, 0, OPEN);
      hand(p, 1, OPEN);
      break;
    }
    case 'oskar': {
      // Tall and stooped; one palm held sideways, flat, where the ice will lie.
      spine(p, 0.14, 0.1);
      head(p, -0.1, -0.08);
      pelvis(p, 0, -0.02, 0, 0, 0.12);
      leg(p, 0, 0.05, 0, 0.1, 0, 0.1);
      leg(p, 1, 0.07, 0, -0.08, 0, 0.35);
      arm(p, 1, 0.22, -0.5, 0.36 + Math.sin(t * 0.8) * 0.02, 1.0, 1.15, 0, 0);
      hand(p, 1, KNIFE);
      arm(p, 0, 0.02, -0.68, 0.17, 0.9, 0.2, -0.7, 1.2);
      hand(p, 0, FIST);
      break;
    }
    case 'ottoline': {
      // Square and heavy: stone fists hang forward, elbows out.
      pelvis(p, 0, -0.08, 0);
      spine(p, 0.08);
      head(p, -0.1);
      leg(p, 0, 0.2, 0, 0, 0, 0.38);
      leg(p, 1, 0.2, 0, 0, 0, 0.38);
      for (let s = 0; s < 2; s++) {
        arm(p, s, 0.24, -0.8, 0.2, 1.0, 0.3, -1.25, 0.6);
        hand(p, s, FIST);
      }
      break;
    }
    case 'idris': {
      // Hip-shot slouch; one hand up rubbing grit between finger and thumb.
      pelvis(p, -0.05, -0.05, 0, 0, -0.1, -0.09);
      spine(p, 0.12, 0.1, 0.1);
      head(p, -0.04, 0.05, -0.12);
      leg(p, 0, 0.02, 0, -0.02, 0, 0.15);
      leg(p, 1, 0.2, 0, 0.1, 0, 0.55);
      const r = Math.sin(t * 9) * 0.12;
      arm(p, 1, -0.14, -0.26, 0.42, 0.35, 0.2, 0.95, 1.25);
      hand3(p, 1, 0.5 + r, 0.3, 0.9);
      arm(p, 0, 0.05, -0.74, 0.16, 0.8, 0.3, -1.0, 1.2);
      hand(p, 0, RELAX);
      break;
    }
    case 'teo': {
      // Boxing guard, lead foot forward, bouncing on his toes.
      const b = Math.abs(Math.sin(t * 5.2)) * 0.022;
      pelvis(p, 0, -0.07 + b, 0, 0, -0.32);
      spine(p, 0.1, -0.1);
      head(p, 0.05, 0.38);
      leg(p, 0, 0.08, 0, 0.22, 0, 0.1);
      leg(p, 1, 0.1, 0.03, -0.2, -0.3, 0.55);
      arm(p, 0, -0.14, 0.02 + b, 0.52, 0.25, 0, 1.2, 1.15);
      arm(p, 1, -0.22, 0.08 + b, 0.3, 0.2, 0, 1.3, 1.15);
      hand(p, 0, FIST);
      hand(p, 1, FIST);
      break;
    }
    case 'honoria': {
      // Ramrod straight: two fingers raised, the other hand behind her back.
      spine(p, -0.04);
      head(p, -0.1);
      leg(p, 0, 0.03, 0, -0.02, 0, 0.3);
      leg(p, 1, 0.03, 0, 0.04, 0, 0.12);
      arm(p, 1, -0.06, -0.2, 0.42, 0.3, 0.1, 1.0, 1.3);
      hand(p, 1, POINT);
      arm(p, 0, -0.16, -0.6, -0.2, -0.5, 0.2, -0.9, -1.3);
      hand(p, 0, RELAX);
      break;
    }
    case 'miri': {
      // Light and bladed, knife-hands up, swaying like a kite on its line.
      const sw = Math.sin(t * 2.2) * 0.03;
      pelvis(p, sw, -0.09, 0, 0, 0.3);
      spine(p, 0.06, 0.08, sw * 2);
      head(p, 0, -0.36);
      leg(p, 1, 0.07, 0, 0.2, 0, 0.1);
      leg(p, 0, 0.11, 0.03, -0.18, -0.3, 0.5);
      arm(p, 1, -0.1, -0.1 + sw, 0.62, 0.2, 0.15, 0.5, 1.45);
      arm(p, 0, -0.06, -0.4 - sw, 0.3, 0.2, 0.2, 0.35, 1.45);
      hand(p, 0, KNIFE);
      hand(p, 1, KNIFE);
      break;
    }
    case 'tobias': {
      // Enormous and unhurried: open hands a clap's width apart.
      pelvis(p, 0, -0.03, 0);
      spine(p, 0.05);
      leg(p, 0, 0.14, 0, 0, 0, 0.26);
      leg(p, 1, 0.14, 0, 0, 0, 0.26);
      const g = Math.sin(t * 1.2) * 0.02;
      for (let s = 0; s < 2; s++) {
        arm(p, s, 0.0 + g, -0.55, 0.5, 0.75, 0.1, 0.25, 1.5);
        hand(p, s, OPEN);
      }
      break;
    }
    case 'tamsin': {
      // Never still: shakes a jar in the left hand, lets the sling swing from the right.
      const w = Math.sin(t * 1.6);
      pelvis(p, w * 0.03, -0.04, 0, 0, 0, w * 0.04);
      spine(p, 0.05, 0.12, -w * 0.04);
      head(p, 0, -0.1, 0.08);
      leg(p, 0, 0.1, 0, 0.06, 0, 0.3);
      leg(p, 1, 0.1, 0, -0.04, 0, 0.3);
      const sh = Math.sin(t * 13) * 0.025 * smooth(Math.sin(t * 0.9) * 2 - 0.4);
      arm(p, 0, -0.12, -0.3 + sh, 0.42, 0.3, 0.2, 0.85, 1.3);
      hand(p, 0, CUP);
      arm(p, 1, 0.3 + Math.cos(t * 4) * 0.05, -0.72, 0.2 + Math.sin(t * 4) * 0.05, 0.6, 0, -0.9, 1.0);
      hand(p, 1, FIST);
      break;
    }
    case 'ansel': {
      // Perfectly still, bare palms turned outward.
      spine(p, 0.02);
      head(p, 0.1);
      leg(p, 0, 0.07, 0, 0, 0, 0.15);
      leg(p, 1, 0.07, 0, 0, 0, 0.15);
      for (let s = 0; s < 2; s++) {
        arm(p, s, 0.24, -0.88, 0.14, 0.2, -0.1, -1.3, PI);
        hand(p, s, OPEN);
      }
      break;
    }
    case 'dummy': {
      arm(p, 0, 0.99, -0.02, 0, 0, 0, 0, 0);
      arm(p, 1, 0.99, -0.02, 0, 0, 0, 0, 0);
      leg(p, 0, 0, 0, 0);
      leg(p, 1, 0, 0, 0);
      break;
    }
    case 'ashmote': {
      // A swirl round an ember: it hovers, bobs and turns on the spot. The two tongues of ash it has for arms
      // stay tucked inside the swirl.
      const turn = ((t * 2.7 + PI) % (PI * 2)) - PI;
      pelvis(p, Math.sin(t * 1.7) * 0.06, 0.16 + Math.sin(t * 3.1) * 0.13, Math.cos(t * 1.3) * 0.05, Math.sin(t * 2.3) * 0.07, turn, Math.cos(t * 1.9) * 0.07);
      spine(p, 0.06 + Math.sin(t * 2.1 + 1) * 0.14, 0, Math.sin(t * 1.6) * 0.16);
      head(p, Math.sin(t * 2.6 + 2) * 0.22, 0, Math.sin(t * 2.2 + 0.5) * 0.24);
      for (let s = 0; s < 2; s++) {
        arm(p, s as 0 | 1, -0.02, -0.5 + Math.sin(t * 3.3 + s * 2) * 0.05, 0.02, 0.4, 0, -1.2, 1.2);
        hand(p, s as 0 | 1, FIST);
      }
      break;
    }
    case 'brinecough': {
      // Squat and wet: it swells and sinks as if breathing through water, and every few seconds it hiccups.
      const hic = Math.pow(Math.max(0, Math.sin(t * 0.83 + 0.4)), 30);
      pelvis(p, 0, Math.sin(t * 2) * 0.03 - hic * 0.1, 0, 0, Math.sin(t * 0.5) * 0.06);
      spine(p, 0.07 + Math.sin(t * 2 + 0.6) * 0.035 - hic * 0.3, Math.sin(t * 0.62) * 0.1, Math.sin(t * 0.9) * 0.02);
      head(p, Math.sin(t * 2 + 1.3) * 0.1 + hic * 0.5, Math.sin(t * 0.62 + 0.8) * 0.12);
      for (let s = 0; s < 2; s++) {
        arm(p, s as 0 | 1, 0, -0.6, 0.05, 0.3, 0, -1.2, 1.2);
        hand(p, s as 0 | 1, FIST);
      }
      break;
    }
    case 'slagback': {
      // Hunched under its own back, the two clubs hanging forward and low; it shifts its weight like cooling stone.
      const w = Math.sin(t * 0.7);
      pelvis(p, w * 0.02, -0.04, 0, 0.05, w * 0.04);
      spine(p, 0.24 + Math.sin(t * 0.96) * 0.015, -w * 0.05, w * 0.02);
      head(p, -0.1, 0);
      for (let s = 0; s < 2; s++) {
        const sw = Math.sin(t * 0.7 + s * PI) * 0.02;
        arm(p, s as 0 | 1, 0.1, -0.84 + sw, 0.34 + sw, 0.25, 0, -1.25, 1.3);
        hand(p, s as 0 | 1, FIST);
      }
      break;
    }
    case 'unrung': {
      // A bell standing on its rim: it rocks slowly and never quite settles. The lift keeps the low side of
      // the rim on the ground (the rim is 0.28 of the figure's height from its axis).
      const roll = Math.sin(t * 0.8) * 0.05, pitch = 0.02 + Math.sin(t * 0.53 + 1) * 0.035;
      root(p, 0, 0, 0, 0.28 * Math.hypot(Math.sin(roll), Math.sin(pitch)), 0.5);
      spine(p, pitch, Math.sin(t * 0.31) * 0.05, roll);
      for (let s = 0; s < 2; s++) {
        arm(p, s as 0 | 1, 0, -0.6, 0.05, 0.3, 0, -1.2, 1.2);
        hand(p, s as 0 | 1, FIST);
      }
      break;
    }
    default: {
      // Plain ready stance.
      pelvis(p, 0, -0.06, 0, 0, -0.2);
      spine(p, 0.06, -0.05);
      head(p, 0, 0.22);
      leg(p, 0, 0.09, 0, 0.16, 0, 0.12);
      leg(p, 1, 0.1, 0, -0.14, 0, 0.45);
      arm(p, 0, -0.06, -0.3, 0.44, 0.3, 0, 0.9, 1.2);
      arm(p, 1, -0.12, -0.38, 0.3, 0.2, 0, 0.9, 1.2);
      hand(p, 0, FIST);
      hand(p, 1, FIST);
    }
  }
}

/** Guard stance: forearms raised, each fighter in their own way. Starts from the static stance. */
export function guard(key: string, p: Pose): void {
  stance(key, p, 0);
  if (key === 'dummy') return;
  p[C.BY] -= 0.07;
  switch (key) {
    case 'ines':
      // Slack Water: two open palms, one high one low, cupping a circle.
      spine(p, 0.1);
      arm(p, 1, -0.14, 0.08, 0.62, 0.7, 0.2, 1.3, 0.1);
      arm(p, 0, -0.14, -0.34, 0.62, 0.7, 0.2, -1.2, PI - 0.1);
      hand(p, 0, OPEN);
      hand(p, 1, OPEN);
      break;
    case 'oskar':
      // Frost Shell: arms crossed over the chest, hunched.
      spine(p, 0.22);
      head(p, 0.12);
      for (let s = 0; s < 2; s++) {
        arm(p, s, -0.46, -0.02 - s * 0.08, 0.3, 0.1, 0.5, 1.2, 1.5);
        hand(p, s, FIST);
      }
      break;
    case 'ottoline':
      // Garden Wall: gauntlets side by side in front of the face.
      spine(p, 0.12);
      for (let s = 0; s < 2; s++) {
        arm(p, s, -0.2, 0.14, 0.42, 0, 0, 1.45, 1.45);
        hand(p, s, FIST);
      }
      break;
    case 'idris':
      // Veil: forearm across the eyes, the other arm low and back.
      p[C.BY] -= 0.08;
      spine(p, 0.2, -0.3);
      head(p, 0.05, 0.3);
      arm(p, 1, -0.42, 0.22, 0.36, 1.25, 1.35, 0.1, 0.2);
      hand(p, 1, OPEN);
      arm(p, 0, 0.35, -0.6, -0.2, 0.5, 0, -1.0, 0.8);
      hand(p, 0, OPEN);
      break;
    case 'teo':
      // Snap Flare: tight high guard, chin tucked.
      spine(p, 0.2, -0.1);
      head(p, 0.15, 0.3);
      for (let s = 0; s < 2; s++) {
        arm(p, s, -0.23, 0.17, 0.34, -0.1, 0, 1.4, 1.3);
        hand(p, s, FIST);
      }
      break;
    case 'honoria':
      // Discharge: one flat palm, held up like an order to stop.
      p[C.BY] += 0.06;
      arm(p, 1, -0.08, 0.1, 0.72, 0.6, 0.1, 1.4, 0.15);
      hand(p, 1, OPEN);
      break;
    case 'miri':
      // Sidewind: both knife-hands slanted to one side, body side-on.
      spine(p, 0.1, 0.35);
      head(p, 0, -0.5);
      arm(p, 1, -0.3, 0.06, 0.52, 0.5, 0.5, 1.0, 1.5);
      arm(p, 0, -0.5, -0.22, 0.42, 0.4, 0.4, 0.9, 1.5);
      hand(p, 0, KNIFE);
      hand(p, 1, KNIFE);
      break;
    case 'tobias':
      // Standing Wave: both great palms pushed out.
      spine(p, 0.12);
      for (let s = 0; s < 2; s++) {
        arm(p, s, 0.04, 0.0, 0.78, 0.8, 0.1, 1.4, 0.2);
        hand(p, s, OPEN);
      }
      break;
    case 'tamsin':
      // Patent Umbrella: braced behind an outstretched arm.
      p[C.BY] -= 0.1;
      spine(p, 0.22, 0.2);
      head(p, 0, -0.2);
      arm(p, 1, -0.22, -0.04, 0.8, 0.3, 0.1, 0.5, 1.45);
      hand(p, 1, FIST);
      arm(p, 0, -0.34, -0.14, 0.52, 0.5, 0.4, 0.6, 1.4);
      hand(p, 0, FIST);
      break;
    case 'ansel':
      // Lead Veil: one calm palm forward, the other flat at the hip.
      p[C.BY] += 0.05;
      arm(p, 0, -0.1, -0.16, 0.66, 0.5, 0.1, 1.4, 0.1);
      hand(p, 0, OPEN);
      arm(p, 1, 0.1, -0.62, 0.2, 0.6, 0.3, 0, 0);
      hand(p, 1, OPEN);
      break;
    case 'ashmote':
      // Flattens itself against the ground.
      pelvis(p, 0, -0.45, 0, 0.1);
      spine(p, 0.45);
      head(p, 0.5);
      break;
    case 'brinecough':
      // Hunkers into its crust, throat down.
      spine(p, 0.34);
      head(p, -0.5);
      break;
    case 'slagback':
      // Both clubs across the split in its chest.
      spine(p, 0.34);
      for (let s = 0; s < 2; s++) {
        arm(p, s, -0.34, -0.2, 0.52, 0.5, 0.6, 0.4, 1.3);
        hand(p, s, FIST);
      }
      break;
    case 'unrung':
      // Settles square on its rim and leans away from the blow.
      root(p, 0, 0, 0, 0.28 * Math.sin(0.08), 0.5);
      spine(p, -0.08);
      break;
    default:
      spine(p, 0.15);
      for (let s = 0; s < 2; s++) {
        arm(p, s, -0.22, 0.12, 0.4, 0, 0, 1.4, 1.35);
        hand(p, s, FIST);
      }
  }
}

export const EMOTE_COUNT = 6;
export const EMOTE_NAMES = ['wave', 'bow', 'taunt', 'cheer', 'sit', 'point'] as const;
/** Seconds each emote lasts; 0 = holds until the fighter moves or acts. */
export const EMOTE_DURATION = [2.4, 2.6, 2.8, 2.6, 0, 2.2] as const;

/** Emote pose at `t` seconds since it began. Starts from the fighter's stance; the caller blends it in and out. */
export function emote(index: number, key: string, p: Pose, t: number): void {
  stance(key, p, 0);
  const R = 1, Lf = 0;
  switch (index) {
    case 0: {
      // Wave: big, open hand overhead.
      const w = Math.sin(t * 9);
      spine(p, -0.04, 0, 0.06);
      head(p, -0.08, 0, 0.08);
      arm(p, R, 0.3 + w * 0.12, 0.78, 0.2, 0.9, 0, 1.45, 0.1 + w * 0.35);
      hand(p, R, OPEN);
      arm(p, Lf, 0.14, -0.94, 0.06, 0, 0, -1.45, 1.3);
      hand(p, Lf, RELAX);
      break;
    }
    case 1: {
      // Bow from the waist, hands to the thighs.
      const k = sstep(0, 0.6, t) * (1 - sstep(1.7, 2.4, t));
      pelvis(p, 0, -0.03 * k, -0.1 * k);
      spine(p, 1.0 * k);
      head(p, 0.3 * k);
      leg(p, 0, 0.05, 0, 0, 0, 0.15);
      leg(p, 1, 0.05, 0, 0, 0, 0.15);
      for (let s = 0; s < 2; s++) {
        arm(p, s, 0.05, -0.92, 0.1 + 0.1 * k, 0.2, 0, -1.4, 1.4);
        hand(p, s, KNIFE);
      }
      break;
    }
    case 2: {
      // Taunt: lean back, beckon with an upturned hand, other fist on the hip.
      const curl = 0.5 + 0.5 * Math.sin(t * 8);
      pelvis(p, 0.03, -0.04, -0.04, -0.06, 0, 0.06);
      spine(p, -0.14, 0.1, -0.08);
      head(p, -0.16, 0, 0.14);
      arm(p, R, -0.12, -0.08, 0.78, 0.3, 0.1, 0.25 + curl * 0.3, PI);
      hand3(p, R, curl, curl, 0.2);
      arm(p, Lf, 0.16, -0.52, 0.0, 1.3, 0.6, -0.4, 1.2);
      hand(p, Lf, FIST);
      break;
    }
    case 3: {
      // Cheer: hop with both fists pumping overhead.
      const hop = Math.abs(Math.sin(t * 5.5));
      root(p, 0, 0, 0, hop * 0.06, 0.5);
      pelvis(p, 0, -0.1 * (1 - hop), 0);
      spine(p, -0.12);
      head(p, -0.2);
      leg(p, 0, 0.1, 0, 0, -0.4 * hop, 0.25);
      leg(p, 1, 0.1, 0, 0, -0.4 * hop, 0.25);
      for (let s = 0; s < 2; s++) {
        arm(p, s, 0.3, 0.72 + hop * 0.2, 0.12, 0.9, 0, 1.45, 1.3);
        hand(p, s, FIST);
      }
      break;
    }
    case 4: {
      // Sit cross-legged, hands on the knees.
      const k = sstep(0, 0.7, t);
      pelvis(p, 0, -0.86 * k, -0.12 * k, -0.12 * k);
      spine(p, 0.18 * k);
      head(p, -0.05 * k);
      leg(p, 0, 0.07 + 0.3 * k, 0.03 * k, 0.3 * k, 0.2 * k, 0.18 - 0.9 * k, 1.1 * k);
      leg(p, 1, 0.07 + 0.3 * k, 0.03 * k, 0.36 * k, 0.2 * k, 0.18 - 0.9 * k, 1.1 * k);
      for (let s = 0; s < 2; s++) {
        const o = C.ARM + s * ARM_N;
        p[o + A.X] += (0.3 - p[o + A.X]) * k;
        p[o + A.Y] += (-0.72 - p[o + A.Y]) * k;
        p[o + A.Z] += (0.42 - p[o + A.Z]) * k;
        p[o + A.EL] += (0.9 - p[o + A.EL]) * k;
        p[o + A.YW] += (0.2 - p[o + A.YW]) * k;
        p[o + A.P] += (-0.6 - p[o + A.P]) * k;
        p[o + A.R] += (0.2 - p[o + A.R]) * k;
        hand(p, s, RELAX);
      }
      break;
    }
    default: {
      // Point: arm straight out along the look direction, other fist on the hip.
      spine(p, 0, 0.25);
      head(p, -0.05, -0.2);
      arm(p, R, -0.2, 0.08, 0.98, 0.3, 0.1, 0.05, 1.4);
      hand(p, R, POINT);
      arm(p, Lf, 0.16, -0.52, 0.0, 1.3, 0.6, -0.4, 1.2);
      hand(p, Lf, FIST);
    }
  }
}

