// Key poses of every PoseId for the third-person avatar.
//
// Each move is three keys: `A` anticipation (reached during the windup, held
// and deepened while charging), `S` the strike at release, and an optional `F`
// follow-through before the body settles back into its stance. Poses arrive
// pre-filled with the fighter's own stance, so untouched channels keep the
// fighter's character. Right-handed versions are authored; the left-handed ones
// are mirrored.

import type { PoseId } from '../../sim/types';
import { CUP, FIST, KNIFE, POINT, RELAX, arm, easeOut, hand, head, leg, pelvis, root, spine, type HandShape, type Pose, type SideIx } from './pose';

const PI = Math.PI;
const Lf: SideIx = 0;
const R: SideIx = 1;

export interface Clip {
  A(p: Pose, open: HandShape): void;
  S(p: Pose, open: HandShape, t: number): void;
  F?(p: Pose, open: HandShape): void;
  /** Seconds from anticipation to the strike key, and how long the strike is held. */
  snap: number;
  hold: number;
  /** How much the move owns the legs while the fighter is moving (0 = legs keep running). */
  legs: number;
  /** The strike key is held for the whole duration (channels, dashes, drinking). */
  sustain?: boolean;
  /** Author-side handedness: true = play mirrored. */
  mirror?: boolean;
}

/** Staggered feet: `lead` foot forward, rear heel raised; pelvis lowered by `crouch`. */
function feet(p: Pose, lead: SideIx, depth: number, width: number, crouch: number, shift = 0): void {
  const rear = 1 - lead;
  leg(p, lead, width, 0, depth * 0.5 + shift, 0, 0.1);
  leg(p, rear, width, 0.035, -depth * 0.5 + shift, -0.35, 0.5);
  p[1] = -crouch;
}

const jab: Clip = {
  A(p) {
    feet(p, Lf, 0.4, 0.09, 0.07);
    pelvis(p, 0, -0.07, -0.03, 0, -0.35);
    spine(p, 0.04, -0.45);
    head(p, 0.04, 0.6);
    arm(p, R, 0.0, -0.2, 0.1, 0.1, 0, 0.3, 1.4);
    arm(p, Lf, -0.16, 0.02, 0.56, 0.25, 0, 1.15, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  S(p) {
    feet(p, Lf, 0.6, 0.09, 0.1, 0.03);
    pelvis(p, 0, -0.1, 0.1, 0.04, 0.3);
    spine(p, 0.14, 0.55);
    head(p, -0.04, -0.6);
    arm(p, R, -0.3, 0.03, 0.96, 0.9, 0.25, 0, 0);
    arm(p, Lf, -0.2, 0.06, 0.24, 0.1, 0, 1.3, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  snap: 0.07,
  hold: 0.07,
  legs: 0.25,
};

const hook: Clip = {
  A(p) {
    feet(p, Lf, 0.36, 0.11, 0.1);
    pelvis(p, 0, -0.1, -0.02, 0, -0.35);
    spine(p, 0.05, -0.75);
    head(p, 0, 0.8);
    arm(p, R, 0.6, 0.02, 0.2, 1.5, 0.9, 0.2, 1.2);
    arm(p, Lf, -0.2, 0.06, 0.3, 0.1, 0, 1.3, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  S(p) {
    feet(p, Lf, 0.44, 0.11, 0.12);
    pelvis(p, 0.02, -0.12, 0.05, 0.03, 0.5);
    spine(p, 0.1, 0.85);
    head(p, 0, -0.9);
    arm(p, R, -0.62, 0.06, 0.46, 1.55, 1.5, 0.1, 1.3);
    arm(p, Lf, -0.1, -0.05, 0.2, 0.1, 0, 1.3, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  F(p) {
    feet(p, Lf, 0.44, 0.11, 0.12);
    pelvis(p, 0.02, -0.12, 0.05, 0.03, 0.6);
    spine(p, 0.12, 1.05);
    head(p, 0, -1.0);
    arm(p, R, -0.78, -0.04, 0.26, 1.5, 1.7, 0.1, 1.3);
    arm(p, Lf, 0.0, -0.15, 0.1, 0.1, 0, 1.3, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  snap: 0.09,
  hold: 0.05,
  legs: 0.3,
};

const uppercut: Clip = {
  A(p) {
    leg(p, Lf, 0.14, 0, 0.12, 0, 0.25);
    leg(p, R, 0.14, 0, -0.1, 0, 0.4);
    pelvis(p, 0, -0.32, 0, 0.1, -0.3);
    spine(p, 0.5, -0.4);
    head(p, -0.3, 0.5);
    arm(p, R, 0.1, -0.86, 0.12, 0.2, 0, -0.3, PI);
    arm(p, Lf, -0.2, 0.02, 0.32, 0.1, 0, 1.3, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  S(p) {
    leg(p, Lf, 0.1, 0.05, 0.1, -0.45, 0.2);
    leg(p, R, 0.1, 0.06, -0.08, -0.5, 0.3);
    root(p, 0, 0, 0, 0.035, 0.5);
    pelvis(p, 0, 0.03, 0.06, -0.1, 0.35);
    spine(p, -0.32, 0.45);
    head(p, -0.2, -0.45);
    arm(p, R, -0.16, 0.8, 0.42, 0.3, 0, 1.5, 3.0);
    arm(p, Lf, 0.18, -0.82, -0.2, 0.2, 0, -1.3, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  snap: 0.1,
  hold: 0.1,
  legs: 0.5,
};

const kick: Clip = {
  A(p) {
    leg(p, Lf, -0.03, 0, 0, 0, 0.5);
    leg(p, R, 0.02, 0.5, 0.18, -0.5, 0);
    pelvis(p, -0.05, -0.03, -0.02, -0.12, 0);
    spine(p, -0.05, 0.1);
    arm(p, R, 0.22, -0.66, -0.2, 0.3, 0, -1.0, 1.3);
    arm(p, Lf, -0.14, 0.0, 0.5, 0.25, 0, 1.2, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  S(p) {
    leg(p, Lf, -0.03, 0, -0.04, 0, 0.6);
    leg(p, R, -0.04, 0.66, 0.95, 0.8, 0);
    pelvis(p, -0.05, -0.02, 0.1, -0.36, 0.15);
    spine(p, -0.24, -0.1);
    head(p, 0.3, 0);
    arm(p, R, 0.35, -0.6, -0.4, 0.3, 0, -1.0, 1.3);
    arm(p, Lf, -0.05, -0.3, 0.45, 0.3, 0, 0.6, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  snap: 0.1,
  hold: 0.1,
  legs: 1,
};

const palm: Clip = {
  A(p, open) {
    feet(p, Lf, 0.44, 0.1, 0.12);
    pelvis(p, 0, -0.12, -0.05, 0, -0.42);
    spine(p, 0.02, -0.5);
    head(p, 0, 0.7);
    arm(p, R, 0.1, -0.56, -0.02, 0, 0, 0.25, PI);
    arm(p, Lf, -0.2, -0.04, 0.78, 0.4, 0.1, 1.2, 0.3);
    hand(p, R, open);
    hand(p, Lf, open);
  },
  S(p, open) {
    feet(p, Lf, 0.74, 0.1, 0.17, 0.04);
    pelvis(p, 0, -0.17, 0.16, 0.05, 0.38);
    spine(p, 0.12, 0.5);
    head(p, -0.04, -0.7);
    arm(p, R, -0.26, -0.02, 0.97, 0.3, 0.1, 1.38, 0.1);
    arm(p, Lf, 0.06, -0.56, -0.04, 0, 0, 0.2, PI);
    hand(p, R, open);
    hand(p, Lf, FIST);
  },
  snap: 0.08,
  hold: 0.1,
  legs: 0.35,
};

const pushBoth: Clip = {
  A(p, open) {
    leg(p, Lf, 0.14, 0, 0.05, 0, 0.3);
    leg(p, R, 0.14, 0, -0.05, 0, 0.3);
    pelvis(p, 0, -0.2, -0.08, -0.05);
    spine(p, -0.08);
    for (let s = 0; s < 2; s++) {
      arm(p, s, 0.06, -0.4, 0.1, 0, 0, 1.2, 0.2);
      hand(p, s, open);
    }
  },
  S(p, open) {
    feet(p, Lf, 0.66, 0.11, 0.12, 0.03);
    pelvis(p, 0, -0.12, 0.16, 0.1);
    spine(p, 0.32);
    head(p, -0.3);
    for (let s = 0; s < 2; s++) {
      arm(p, s, -0.14, 0.0, 0.97, 0.5, 0.05, 1.4, 0.15);
      hand(p, s, open);
    }
  },
  snap: 0.08,
  hold: 0.12,
  legs: 0.4,
};

const whip: Clip = {
  A(p, open) {
    feet(p, Lf, 0.4, 0.1, 0.08);
    pelvis(p, 0, -0.08, -0.04, -0.04, -0.32);
    spine(p, -0.12, -0.65);
    head(p, 0.05, 0.8);
    arm(p, R, 0.28, 0.6, -0.36, 0.7, 0, 1.3, 1.3);
    arm(p, Lf, -0.1, -0.2, 0.62, 0.3, 0.1, 0.6, 0.6);
    hand(p, R, RELAX);
    hand(p, Lf, open);
  },
  S(p, open) {
    feet(p, Lf, 0.56, 0.1, 0.12, 0.03);
    pelvis(p, 0, -0.12, 0.1, 0.05, 0.38);
    spine(p, 0.32, 0.75);
    head(p, -0.2, -0.8);
    arm(p, R, -0.5, -0.4, 0.76, 0.4, 0.5, -0.45, 0.5);
    arm(p, Lf, 0.3, -0.6, -0.3, 0.3, 0, -1.0, 1.3);
    hand(p, R, RELAX);
    hand(p, Lf, open);
  },
  F(p, open) {
    feet(p, Lf, 0.56, 0.1, 0.13, 0.03);
    pelvis(p, 0, -0.13, 0.1, 0.06, 0.45);
    spine(p, 0.38, 0.95);
    head(p, -0.2, -0.95);
    arm(p, R, -0.72, -0.74, 0.3, 0.4, 0.8, -0.9, 0.8);
    arm(p, Lf, 0.35, -0.55, -0.35, 0.3, 0, -1.0, 1.3);
    hand(p, R, RELAX);
    hand(p, Lf, open);
  },
  snap: 0.09,
  hold: 0.05,
  legs: 0.3,
};

const sweep: Clip = {
  A(p, open) {
    leg(p, Lf, 0.2, 0, 0.06, 0, 0.35);
    leg(p, R, 0.2, 0, -0.06, 0, 0.45);
    pelvis(p, 0.04, -0.32, 0, 0.1, -0.3);
    spine(p, 0.3, -0.8);
    head(p, -0.1, 0.9);
    arm(p, R, 0.62, -0.58, -0.2, 0.5, -0.6, -0.3, 0.3);
    arm(p, Lf, -0.62, -0.5, 0.32, 0.5, 1.0, -0.2, 0.4);
    hand(p, R, open);
    hand(p, Lf, open);
  },
  S(p, open) {
    leg(p, Lf, 0.22, 0, 0.1, 0, 0.35);
    leg(p, R, 0.2, 0, -0.1, 0, 0.5);
    pelvis(p, -0.04, -0.36, 0.04, 0.12, 0.35);
    spine(p, 0.38, 0.85);
    head(p, -0.15, -0.9);
    arm(p, R, -0.52, -0.62, 0.7, 0.5, 0.9, -0.3, 1.0);
    arm(p, Lf, 0.8, -0.3, -0.1, 0.6, -0.9, 0, 0.3);
    hand(p, R, KNIFE);
    hand(p, Lf, open);
  },
  snap: 0.1,
  hold: 0.1,
  legs: 0.5,
};

const overhead: Clip = {
  A(p) {
    leg(p, Lf, 0.11, 0.04, 0.05, -0.4, 0.2);
    leg(p, R, 0.11, 0.04, -0.05, -0.4, 0.3);
    root(p, 0, 0, 0, 0.02, 0.5);
    pelvis(p, 0, 0.02, 0.03, -0.1);
    spine(p, -0.34);
    head(p, -0.1);
    for (let s = 0; s < 2; s++) {
      arm(p, s, -0.24, 0.92, -0.12, 0.7, 0, 1.5, 1.5);
      hand(p, s, FIST);
    }
  },
  S(p) {
    leg(p, Lf, 0.16, 0, 0.14, 0, 0.3);
    leg(p, R, 0.16, 0, -0.12, 0, 0.4);
    pelvis(p, 0, -0.24, -0.06, 0.25);
    spine(p, 0.8);
    head(p, -0.45);
    for (let s = 0; s < 2; s++) {
      arm(p, s, -0.27, -0.42, 0.82, 0.3, 0, -0.5, 1.5);
      hand(p, s, FIST);
    }
  },
  snap: 0.1,
  hold: 0.12,
  legs: 0.5,
};

const slam: Clip = {
  A(p) {
    // Hop: knees tucked, both fists as high as they go.
    root(p, 0, 0, 0, 0.1, 0.5);
    leg(p, Lf, 0.1, 0.22, 0.12, -0.5, 0.2);
    leg(p, R, 0.1, 0.3, -0.06, -0.6, 0.2);
    pelvis(p, 0, 0, 0, -0.1);
    spine(p, -0.3);
    head(p, 0.1);
    for (let s = 0; s < 2; s++) {
      arm(p, s, 0.04, 0.97, 0.02, 0.9, 0, 1.5, 1.4);
      hand(p, s, FIST);
    }
  },
  S(p) {
    // Kneeling crater pose: fists planted, back folded over them.
    leg(p, Lf, 0.16, 0, 0.3, 0, 0.3);
    leg(p, R, 0.14, 0.06, -0.42, -0.9, 0.2);
    pelvis(p, 0, -0.56, 0.04, 0.35);
    spine(p, 0.75);
    head(p, -0.5);
    for (let s = 0; s < 2; s++) {
      arm(p, s, -0.12, -0.62, 0.72, 0.6, 0, -1.2, 0.9);
      hand(p, s, FIST);
    }
  },
  snap: 0.11,
  hold: 0.18,
  legs: 1,
};

const stomp: Clip = {
  A(p) {
    leg(p, Lf, -0.02, 0, 0, 0, 0.4);
    leg(p, R, 0.14, 0.52, 0.16, -0.25, 0.3, 0.5);
    pelvis(p, -0.07, -0.02, 0, -0.05, 0, -0.07);
    spine(p, -0.06, 0, 0.1);
    for (let s = 0; s < 2; s++) {
      arm(p, s, 0.36, 0.16, 0.2, 1.3, 0.2, 1.35, 1.4);
      hand(p, s, FIST);
    }
  },
  S(p) {
    leg(p, Lf, 0.2, 0, -0.06, 0, 0.5);
    leg(p, R, 0.26, 0, 0.16, 0, 0.5);
    pelvis(p, 0.03, -0.34, 0.03, 0.06);
    spine(p, 0.12);
    head(p, -0.1);
    for (let s = 0; s < 2; s++) {
      arm(p, s, 0.3, -0.78, 0.16, 1.0, 0.1, -1.3, 1.3);
      hand(p, s, FIST);
    }
  },
  snap: 0.09,
  hold: 0.16,
  legs: 1,
};

const raise: Clip = {
  A(p, open) {
    leg(p, Lf, 0.2, 0, 0.04, 0, 0.4);
    leg(p, R, 0.2, 0, -0.04, 0, 0.4);
    pelvis(p, 0, -0.46, -0.04, 0.2);
    spine(p, 0.5);
    head(p, -0.4);
    for (let s = 0; s < 2; s++) {
      arm(p, s, 0.12, -0.7, 0.5, 0.6, 0.1, 0.3, PI);
      hand(p, s, open === FIST ? FIST : CUP);
    }
  },
  S(p, open) {
    leg(p, Lf, 0.18, 0, 0.04, 0, 0.4);
    leg(p, R, 0.18, 0, -0.04, 0, 0.4);
    pelvis(p, 0, -0.06, 0.02, -0.06);
    spine(p, -0.2);
    head(p, -0.25);
    for (let s = 0; s < 2; s++) {
      arm(p, s, 0.22, 0.6, 0.42, 1.1, 0.1, 0.5, PI);
      hand(p, s, open === FIST ? FIST : CUP);
    }
  },
  snap: 0.14,
  hold: 0.16,
  legs: 0.8,
};

const pull: Clip = {
  A(p, open) {
    feet(p, Lf, 0.6, 0.1, 0.1, 0.03);
    pelvis(p, 0, -0.1, 0.12, 0.1, 0.25);
    spine(p, 0.32, 0.35);
    head(p, -0.3, -0.35);
    arm(p, R, -0.22, 0.04, 0.98, 0.3, 0.1, 0.2, 0.9);
    arm(p, Lf, -0.2, -0.22, 0.8, 0.3, 0.1, 0.2, 0.9);
    hand(p, R, open);
    hand(p, Lf, open);
  },
  S(p) {
    leg(p, Lf, 0.1, 0, 0.36, 0.2, 0.1);
    leg(p, R, 0.12, 0, -0.2, 0, 0.6);
    pelvis(p, 0, -0.2, -0.16, -0.12, -0.4);
    spine(p, -0.28, -0.65);
    head(p, 0.15, 0.95);
    arm(p, R, 0.12, -0.42, -0.08, 0.2, 0, 0.2, PI);
    arm(p, Lf, -0.42, -0.34, 0.24, 0.5, 0.6, 0.3, 1.4);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  snap: 0.1,
  hold: 0.14,
  legs: 0.5,
};

const throwR: Clip = {
  A(p, open) {
    leg(p, Lf, 0.06, 0.14, 0.3, 0.2, 0.1);
    leg(p, R, 0.1, 0, -0.14, 0, 0.7);
    pelvis(p, 0, -0.06, -0.1, -0.06, -0.45);
    spine(p, -0.16, -0.75);
    head(p, 0.05, 1.0);
    arm(p, R, 0.34, 0.42, -0.42, 1.1, 0, 1.0, 1.0);
    arm(p, Lf, -0.16, 0.12, 0.9, 0.3, 0.1, 0.2, 0.5);
    hand(p, R, CUP);
    hand(p, Lf, open);
  },
  S(p, open) {
    leg(p, Lf, 0.08, 0, 0.42, 0, 0.1);
    leg(p, R, 0.1, 0.1, -0.34, -0.7, 0.4);
    pelvis(p, 0, -0.12, 0.16, 0.1, 0.42);
    spine(p, 0.42, 0.75);
    head(p, -0.3, -0.8);
    arm(p, R, -0.3, -0.08, 0.95, 0.3, 0.2, -0.35, 0.2);
    arm(p, Lf, 0.02, -0.36, 0.08, 0.2, 0, 0.8, 1.2);
    hand(p, R, open);
    hand(p, Lf, FIST);
  },
  F(p, open) {
    leg(p, Lf, 0.08, 0, 0.42, 0, 0.1);
    leg(p, R, 0.12, 0.16, -0.2, -0.8, 0.4);
    pelvis(p, 0, -0.14, 0.18, 0.12, 0.5);
    spine(p, 0.5, 0.9);
    head(p, -0.35, -0.9);
    arm(p, R, -0.56, -0.62, 0.56, 0.3, 0.5, -0.9, 0.5);
    arm(p, Lf, 0.1, -0.4, -0.05, 0.2, 0, 0.8, 1.2);
    hand(p, R, open);
    hand(p, Lf, FIST);
  },
  snap: 0.09,
  hold: 0.05,
  legs: 0.45,
};

const lob: Clip = {
  A(p, open) {
    feet(p, Lf, 0.4, 0.11, 0.22);
    pelvis(p, 0, -0.22, 0, 0.12, -0.25);
    spine(p, 0.42, -0.3);
    head(p, -0.4, 0.3);
    arm(p, R, 0.2, -0.74, -0.46, 0.2, 0, -1.3, PI);
    arm(p, Lf, -0.1, -0.1, 0.7, 0.3, 0.1, 0.4, 0.6);
    hand(p, R, CUP);
    hand(p, Lf, open);
  },
  S(p, open) {
    leg(p, Lf, 0.1, 0.03, 0.2, -0.3, 0.1);
    leg(p, R, 0.1, 0.05, -0.18, -0.45, 0.4);
    root(p, 0, 0, 0, 0.02, 0.5);
    pelvis(p, 0, 0.02, 0.06, -0.1, 0.2);
    spine(p, -0.24, 0.25);
    head(p, -0.3, -0.25);
    arm(p, R, -0.1, 0.84, 0.5, 0.4, 0, 0.95, PI);
    arm(p, Lf, 0.2, -0.8, -0.2, 0.2, 0, -1.3, 1.3);
    hand(p, R, open);
    hand(p, Lf, RELAX);
  },
  snap: 0.11,
  hold: 0.12,
  legs: 0.45,
};

const point: Clip = {
  A(p) {
    leg(p, R, 0.05, 0, 0.1, 0, 0.1);
    leg(p, Lf, 0.06, 0, -0.1, 0, 0.6);
    pelvis(p, 0, -0.02, -0.03, 0, -0.3);
    spine(p, -0.05, -0.4);
    head(p, -0.08, 0.6);
    arm(p, R, 0.06, 0.22, 0.14, 0.6, 0, 1.4, 1.3);
    arm(p, Lf, -0.16, -0.6, -0.2, -0.5, 0.2, -0.9, -1.3);
    hand(p, R, POINT);
    hand(p, Lf, RELAX);
  },
  S(p) {
    leg(p, R, 0.04, 0, 0.26, 0, 0.05);
    leg(p, Lf, 0.06, 0, -0.18, 0, 0.9);
    pelvis(p, 0, -0.05, 0.05, 0, 0.6);
    spine(p, -0.04, 0.55);
    head(p, -0.08, -0.95);
    arm(p, R, -0.2, 0.04, 0.985, 0.3, 0.3, 0.02, 1.4);
    arm(p, Lf, -0.16, -0.6, -0.24, -0.5, 0.2, -0.9, -1.3);
    hand(p, R, POINT);
    hand(p, Lf, FIST);
  },
  snap: 0.06,
  hold: 0.16,
  legs: 0.3,
};

const clap: Clip = {
  A(p, open) {
    leg(p, Lf, 0.17, 0, 0.03, 0, 0.3);
    leg(p, R, 0.17, 0, -0.03, 0, 0.3);
    pelvis(p, 0, -0.06, -0.03, -0.08);
    spine(p, -0.24);
    head(p, 0.1);
    for (let s = 0; s < 2; s++) {
      arm(p, s, 0.88, 0.04, -0.3, 0.6, -1.45, 0, 1.5);
      hand(p, s, open);
    }
  },
  S(p, open) {
    leg(p, Lf, 0.17, 0, 0.12, 0, 0.3);
    leg(p, R, 0.17, 0, -0.1, 0, 0.3);
    pelvis(p, 0, -0.14, 0.06, 0.08);
    spine(p, 0.34);
    head(p, -0.22);
    for (let s = 0; s < 2; s++) {
      arm(p, s, -0.3, -0.06, 0.86, 0.5, 0, 0.25, 1.5);
      hand(p, s, open);
    }
  },
  snap: 0.07,
  hold: 0.14,
  legs: 0.5,
};

const spin: Clip = {
  A(p, open) {
    leg(p, Lf, 0.12, 0, 0.06, 0, 0.3);
    leg(p, R, 0.12, 0, -0.06, 0, 0.4);
    pelvis(p, 0, -0.18, 0, 0.05, -0.4);
    spine(p, 0.15, -0.9);
    head(p, 0, 0.9);
    arm(p, R, -0.5, -0.25, 0.42, 0.5, 0.8, 0, 0.5);
    arm(p, Lf, 0.4, -0.3, -0.3, 0.5, -0.5, 0, 0.5);
    hand(p, R, open);
    hand(p, Lf, open);
  },
  S(p, open, t) {
    // One full turn, arms flung wide, a leg trailing out.
    const k = easeOut(Math.min(1, t / 0.42));
    // A completed turn is the starting heading again, so the settle does not unwind it.
    root(p, 0, k >= 1 ? 0 : PI * 2 * k, 0, 0, 0.5);
    leg(p, Lf, 0.03, 0, 0, 0, 0.3);
    leg(p, R, 0.46, 0.14, -0.1, -0.5, 0.4);
    pelvis(p, -0.03, -0.12, 0, 0.04, 0.2, -0.08);
    spine(p, 0.1, 0.3, 0.1);
    for (let s = 0; s < 2; s++) {
      arm(p, s, 0.93, 0.08, 0.08, 0.6, -1.4, 0, 0);
      hand(p, s, open === FIST ? FIST : KNIFE);
    }
  },
  snap: 0.06,
  hold: 0.4,
  legs: 0.9,
};

const channel: Clip = {
  A(p, open) {
    pelvis(p, 0, -0.08, 0, 0.04);
    spine(p, 0.2);
    head(p, 0.35);
    for (let s = 0; s < 2; s++) {
      arm(p, s, -0.27, -0.24, 0.3, 0.5, 0, 1.25, 1.5);
      hand(p, s, open);
    }
  },
  S(p, open, t) {
    const w = Math.sin(t * 5);
    root(p, 0, 0, 0, 0.012 + 0.008 * w, 0.5);
    leg(p, Lf, 0.11, 0.035, 0.02, -0.4, 0.3);
    leg(p, R, 0.11, 0.035, -0.02, -0.4, 0.3);
    pelvis(p, 0, 0.0, 0.02, -0.08);
    spine(p, -0.28);
    head(p, -0.38);
    for (let s = 0; s < 2; s++) {
      arm(p, s, 0.48, 0.74 + 0.02 * w, 0.24, 1.0, -0.2, 1.1, 0.5);
      hand(p, s, open);
    }
  },
  snap: 0.16,
  hold: 0.2,
  legs: 0.85,
  sustain: true,
};

const dash: Clip = {
  A(p) {
    feet(p, R, 0.3, 0.1, 0.28);
    pelvis(p, 0, -0.28, -0.12, 0.2);
    spine(p, 0.4);
    head(p, -0.4);
    for (let s = 0; s < 2; s++) {
      arm(p, s, 0.18, -0.6, -0.38, 0.3, 0, -1.2, 1.3);
      hand(p, s, FIST);
    }
  },
  S(p) {
    // Streak: flat forward lean, one arm spearing ahead, legs split.
    root(p, 0.62, 0, 0, 0, 0.32);
    leg(p, R, 0.02, 0.22, 0.42, -0.2, 0);
    leg(p, Lf, 0.02, 0.2, -0.78, -1.0, 0);
    pelvis(p, 0, -0.02, 0, 0.1);
    spine(p, 0.22, 0.25);
    head(p, -0.75, -0.25);
    arm(p, R, -0.18, 0.5, 0.84, 0.3, 0.1, 0.5, 1.4);
    arm(p, Lf, 0.2, -0.56, -0.74, 0.2, 0, -1.3, 1.3);
    hand(p, R, KNIFE);
    hand(p, Lf, FIST);
  },
  snap: 0.06,
  hold: 0.15,
  legs: 1,
  sustain: true,
};

const cast: Clip = {
  A(p, open) {
    feet(p, Lf, 0.36, 0.1, 0.12);
    pelvis(p, 0, -0.12, -0.03, 0.05, 0.3);
    spine(p, 0.2, 0.5);
    head(p, -0.1, -0.5);
    arm(p, R, -0.56, -0.5, 0.34, 0.3, 0.6, -0.2, PI);
    arm(p, Lf, 0.34, -0.42, 0.06, 0.5, 0, -0.6, 1.0);
    hand(p, R, open);
    hand(p, Lf, open);
  },
  S(p, open) {
    feet(p, Lf, 0.5, 0.1, 0.08, 0.03);
    pelvis(p, 0, -0.08, 0.1, -0.04, -0.3);
    spine(p, -0.14, -0.45);
    head(p, -0.12, 0.45);
    arm(p, R, 0.34, 0.5, 0.78, 0.9, -0.2, 0.95, 0.5);
    arm(p, Lf, 0.3, -0.72, -0.24, 0.3, 0, -1.2, 1.2);
    hand(p, R, open);
    hand(p, Lf, open);
  },
  snap: 0.1,
  hold: 0.14,
  legs: 0.3,
};

const drink: Clip = {
  A(p) {
    arm(p, R, 0.02, -0.74, 0.14, 0.6, 0.2, -0.9, 1.3);
    hand(p, R, FIST);
    spine(p, 0.06, -0.1);
  },
  S(p, _open, t) {
    const g = Math.sin(t * 9) * 0.02;
    pelvis(p, 0, -0.02, 0, -0.06);
    spine(p, -0.18);
    head(p, -0.42 + g);
    arm(p, R, -0.28, 0.33, 0.27, 1.1, 0.5, 1.15, 1.6);
    hand(p, R, FIST);
    arm(p, Lf, 0.14, -0.52, 0.0, 1.3, 0.6, -0.4, 1.2);
    hand(p, Lf, FIST);
  },
  snap: 0.16,
  hold: 0.3,
  legs: 0.1,
  sustain: true,
};

const mirrored = (c: Clip): Clip => ({ ...c, mirror: true });

export const CLIPS: Record<PoseId, Clip> = {
  jabR: jab,
  jabL: mirrored(jab),
  hook,
  uppercut,
  kick,
  palmR: palm,
  palmL: mirrored(palm),
  pushBoth,
  whipR: whip,
  whipL: mirrored(whip),
  sweep,
  overhead,
  slam,
  stomp,
  raise,
  pull,
  throwR,
  lob,
  point,
  clap,
  spin,
  channel,
  dash,
  cast,
  drink,
};

export const POSE_IDS = Object.keys(CLIPS) as PoseId[];
