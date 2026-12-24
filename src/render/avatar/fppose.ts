// First-person hand poses: each fighter's idle and guard, and the key poses of
// every action as seen through the fighter's own eyes.
//
// Units are metres in camera space for a reference 0.6 m arm (the rig scales
// them to the fighter): x = outward from the centre of the view, y = up from
// the eye line, z = forward into the screen. At 70° the view is 0.7·z tall
// either side of the centre, so y ≈ -0.2 at z ≈ 0.36 sits in the lower third.
// Strikes finish low or to the side of the centre so the aim point stays clear.

import type { PoseId } from '../../sim/types';
import { CUP, FIST, KNIFE, OPEN, POINT, RELAX, arm, hand, hand3, smooth, type HandShape, type Pose } from './pose';

const PI = Math.PI;
const Lf = 0;
const R = 1;

function both(p: Pose, x: number, y: number, z: number, elbow: number, yaw: number, pitch: number, roll: number, shape: HandShape): void {
  for (let i = 0; i < 2; i++) {
    arm(p, i, x, y, z, elbow, yaw, pitch, roll);
    hand(p, i, shape);
  }
}

/** A fighter's idle hands at time `t`. */
export function fpStance(key: string, p: Pose, t: number): void {
  p.fill(0);
  switch (key) {
    case 'ines': {
      // Open palms circling over unseen water.
      for (let i = 0; i < 2; i++) {
        const a = t * 1.3 + i * PI;
        arm(p, i, 0.2 + Math.cos(a) * 0.03, -0.21 + Math.sin(a * 2) * 0.006, 0.37 + Math.sin(a) * 0.03, 0.3, 0.3, 0.32, 0.12);
        hand(p, i, OPEN);
      }
      break;
    }
    case 'oskar':
      // A sideways palm, flat, where the ice will be laid.
      arm(p, R, 0.11, -0.2 + Math.sin(t * 0.8) * 0.006, 0.42, 0.9, 1.25, 0.05, 0);
      hand(p, R, KNIFE);
      arm(p, Lf, 0.24, -0.3, 0.28, 0.2, 0.3, 0.5, 1.2);
      hand(p, Lf, FIST);
      break;
    case 'ottoline':
      for (let i = 0; i < 2; i++) {
        arm(p, i, 0.22, -0.25 + Math.sin(t * 1.1 + i * 2) * 0.006, 0.33, 0.5, 0.35, 0.45, 0.9);
        hand(p, i, FIST);
      }
      break;
    case 'idris': {
      // Finger and thumb rub a pinch of sand.
      const r = Math.sin(t * 9) * 0.12;
      arm(p, R, 0.15, -0.15, 0.36, 0.2, 0.35, 0.7, 2.4);
      hand3(p, R, 0.5 + r, 0.35, 0.9);
      arm(p, Lf, 0.24, -0.3, 0.3, 0.2, 0.3, 0.3, 1.0);
      hand(p, Lf, RELAX);
      break;
    }
    case 'teo': {
      // Boxing guard, bouncing.
      const b = Math.abs(Math.sin(t * 5.2)) * 0.012;
      arm(p, Lf, 0.11, -0.14 + b, 0.36, 0.3, 0.2, 1.25, 1.25);
      arm(p, R, 0.16, -0.17 + b, 0.27, 0.3, 0.2, 1.3, 1.25);
      hand(p, Lf, FIST);
      hand(p, R, FIST);
      break;
    }
    case 'honoria':
      // Two fingers raised; the other hand stays behind her back, out of sight.
      arm(p, R, 0.15, -0.16, 0.4, 0.2, 0.2, 0.6, 1.3);
      hand(p, R, POINT);
      arm(p, Lf, 0.3, -0.62, -0.05, 0, 0, -1, 1.3);
      hand(p, Lf, RELAX);
      break;
    case 'miri': {
      const sw = Math.sin(t * 2.2) * 0.012;
      arm(p, R, 0.15, -0.13 + sw, 0.4, 0.2, 0.3, 0.7, 1.45);
      arm(p, Lf, 0.2, -0.24 - sw, 0.32, 0.2, 0.35, 0.55, 1.45);
      hand(p, Lf, KNIFE);
      hand(p, R, KNIFE);
      break;
    }
    case 'tobias': {
      // Great open hands a clap apart.
      const g = Math.sin(t * 1.2) * 0.01;
      both(p, 0.19 + g, -0.2, 0.38, 0.4, 0.15, 0.45, 1.5, OPEN);
      break;
    }
    case 'tamsin': {
      // Left shakes a jar, right keeps the sling turning.
      const sh = Math.sin(t * 13) * 0.012 * smooth(Math.sin(t * 0.9) * 2 - 0.4);
      arm(p, Lf, 0.19, -0.2 + sh, 0.34, 0.2, 0.3, 0.9, 1.35);
      hand(p, Lf, CUP);
      arm(p, R, 0.27 + Math.cos(t * 4) * 0.02, -0.24, 0.3 + Math.sin(t * 4) * 0.02, 0.3, 0.2, 0.3, 1.0);
      hand(p, R, FIST);
      break;
    }
    case 'ansel':
      // Bare palms, turned up.
      both(p, 0.22, -0.25, 0.35, 0.1, -0.1, 0.15, 2.7, OPEN);
      break;
    default:
      arm(p, Lf, 0.17, -0.2, 0.36, 0.2, 0.3, 0.7, 1.2);
      arm(p, R, 0.22, -0.23, 0.3, 0.2, 0.3, 0.6, 1.2);
      hand(p, Lf, FIST);
      hand(p, R, FIST);
  }
}

/** Guard: forearms raised into view, each fighter in their own way. */
export function fpGuard(key: string, p: Pose): void {
  fpStance(key, p, 0);
  switch (key) {
    case 'ines':
      arm(p, R, 0.12, -0.04, 0.34, 0.5, 0.2, 1.35, 0.15);
      arm(p, Lf, 0.14, -0.2, 0.36, 0.5, 0.2, 1.2, 0.2);
      hand(p, Lf, OPEN);
      hand(p, R, OPEN);
      break;
    case 'oskar':
      arm(p, R, -0.03, -0.1, 0.3, 0.6, 0.9, 1.0, 1.4);
      arm(p, Lf, -0.01, -0.17, 0.26, 0.6, 0.9, 0.9, 1.4);
      hand(p, Lf, FIST);
      hand(p, R, FIST);
      break;
    case 'idris':
      arm(p, R, -0.06, -0.05, 0.3, 1.2, 1.3, 0.2, 0.3);
      hand(p, R, OPEN);
      break;
    case 'honoria':
      arm(p, R, 0.1, -0.06, 0.44, 0.4, 0.1, 1.4, 0.15);
      hand(p, R, OPEN);
      break;
    case 'miri':
      arm(p, R, 0.06, -0.04, 0.36, 0.4, 0.5, 1.0, 1.5);
      arm(p, Lf, 0.02, -0.18, 0.32, 0.4, 0.4, 0.9, 1.5);
      break;
    case 'tobias':
      both(p, 0.14, -0.08, 0.44, 0.5, 0.1, 1.4, 0.2, OPEN);
      break;
    case 'tamsin':
      arm(p, R, 0.06, -0.08, 0.48, 0.3, 0.2, 0.6, 1.45);
      arm(p, Lf, 0.1, -0.16, 0.36, 0.5, 0.4, 0.7, 1.4);
      hand(p, Lf, FIST);
      hand(p, R, FIST);
      break;
    case 'ansel':
      arm(p, Lf, 0.1, -0.08, 0.42, 0.4, 0.1, 1.4, 0.1);
      arm(p, R, 0.2, -0.28, 0.32, 0.4, 0.3, 0.1, 0.1);
      break;
    default:
      both(p, 0.09, -0.07, 0.28, 0.1, 0.1, 1.4, 1.35, FIST);
  }
}

/** Sprinting: fists pump low in the corners of the view. */
export function fpRun(p: Pose, phase: number): void {
  const s = Math.sin(phase * PI * 2);
  for (let i = 0; i < 2; i++) {
    const a = i === 0 ? s : -s;
    arm(p, i, 0.25, -0.3 + a * 0.05, 0.27 + a * 0.07, 0.3, 0.25, 0.5 + a * 0.3, 1.3);
    hand(p, i, FIST);
  }
}

/** Swimming: breaststroke sweeping through the lower half of the view. */
export function fpSwim(p: Pose, t: number, k: number): void {
  const c = (t * 0.9) % 1;
  // 0–0.4 pull out and back, 0.4–0.6 tuck in, 0.6–1 reach forward.
  let x: number, y: number, z: number, yaw: number;
  if (c < 0.4) {
    const u = smooth(c / 0.4);
    x = 0.06 + 0.4 * u;
    y = -0.16 - 0.12 * u;
    z = 0.5 - 0.3 * u;
    yaw = -0.9 * u;
  } else if (c < 0.6) {
    const u = smooth((c - 0.4) / 0.2);
    x = 0.46 - 0.34 * u;
    y = -0.28 - 0.02 * u;
    z = 0.2 + 0.04 * u;
    yaw = -0.9 + 1.2 * u;
  } else {
    const u = smooth((c - 0.6) / 0.4);
    x = 0.12 - 0.06 * u;
    y = -0.3 + 0.14 * u;
    z = 0.24 + 0.26 * u;
    yaw = 0.3 - 0.3 * u;
  }
  // Slow water: scull gently instead.
  const sc = Math.sin(t * 3);
  for (let i = 0; i < 2; i++) {
    const q = i === 0 ? sc : -sc;
    arm(p, i, x * k + (0.26 + q * 0.05) * (1 - k), y * k + -0.26 * (1 - k), z * k + (0.34 + q * 0.03) * (1 - k), 0.5, yaw * k, 0.1, 0.25);
    hand(p, i, KNIFE);
  }
}

/** Sliding: one hand trails low, the other is thrown forward for balance. */
export function fpSlide(p: Pose): void {
  arm(p, Lf, 0.36, -0.36, 0.18, 0.4, -0.3, -0.5, 0.3);
  hand(p, Lf, OPEN);
  arm(p, R, 0.24, -0.16, 0.42, 0.6, 0.1, 0.4, 0.8);
  hand(p, R, KNIFE);
}

export interface FpClip {
  A(p: Pose, open: HandShape): void;
  S(p: Pose, open: HandShape, t: number): void;
  F?(p: Pose, open: HandShape): void;
}

const jab: FpClip = {
  A(p) {
    arm(p, R, 0.25, -0.2, 0.2, 0.3, 0.2, 0.35, 1.2);
    arm(p, Lf, 0.13, -0.14, 0.38, 0.3, 0.2, 1.1, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  S(p) {
    arm(p, R, 0.07, -0.13, 0.5, 0.9, 0.2, 0.05, 0.1);
    arm(p, Lf, 0.21, -0.26, 0.24, 0.2, 0.2, 1.0, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
};

const hook: FpClip = {
  A(p) {
    arm(p, R, 0.42, -0.14, 0.2, 1.3, -0.2, 0.3, 1.2);
    arm(p, Lf, 0.12, -0.14, 0.34, 0.3, 0.2, 1.1, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  S(p) {
    arm(p, R, -0.04, -0.17, 0.36, 1.5, 1.35, 0.1, 1.3);
    arm(p, Lf, 0.2, -0.27, 0.22, 0.2, 0.2, 1.0, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  F(p) {
    arm(p, R, -0.2, -0.27, 0.26, 1.5, 1.6, 0.1, 1.3);
    arm(p, Lf, 0.22, -0.3, 0.2, 0.2, 0.2, 1.0, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
};

const uppercut: FpClip = {
  A(p) {
    arm(p, R, 0.2, -0.44, 0.24, 0.2, 0, 0.2, 3.0);
    arm(p, Lf, 0.12, -0.14, 0.34, 0.3, 0.2, 1.1, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  S(p) {
    arm(p, R, 0.11, 0.1, 0.38, 0.3, 0, 1.5, 3.0);
    arm(p, Lf, 0.22, -0.3, 0.22, 0.2, 0.2, 1.0, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
};

const kick: FpClip = {
  A(p) {
    arm(p, R, 0.3, -0.3, 0.2, 0.3, 0, 0.3, 1.2);
    arm(p, Lf, 0.28, -0.26, 0.24, 0.3, 0, 0.5, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
  S(p) {
    arm(p, R, 0.44, -0.3, 0.14, 0.6, -0.3, 0.2, 1.0);
    arm(p, Lf, 0.3, -0.1, 0.36, 0.5, 0.2, 0.9, 1.2);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
};

const palm: FpClip = {
  A(p, open) {
    arm(p, R, 0.26, -0.3, 0.16, 0, 0, 0.3, PI);
    arm(p, Lf, 0.1, -0.17, 0.44, 0.4, 0.2, 1.2, 0.3);
    hand(p, R, open);
    hand(p, Lf, open);
  },
  S(p, open) {
    arm(p, R, 0.1, -0.12, 0.5, 0.4, 0.1, 1.38, 0.1);
    arm(p, Lf, 0.24, -0.3, 0.18, 0, 0, 0.3, PI);
    hand(p, R, open);
    hand(p, Lf, FIST);
  },
};

const pushBoth: FpClip = {
  A(p, open) {
    both(p, 0.17, -0.25, 0.18, 0.2, 0.1, 1.2, 0.2, open);
  },
  S(p, open) {
    both(p, 0.13, -0.12, 0.5, 0.5, 0.05, 1.38, 0.15, open);
  },
};

const whip: FpClip = {
  A(p, open) {
    arm(p, R, 0.3, 0.08, 0.14, 0.9, 0, 1.3, 1.3);
    arm(p, Lf, 0.12, -0.2, 0.4, 0.3, 0.2, 0.6, 0.6);
    hand(p, R, RELAX);
    hand(p, Lf, open);
  },
  S(p, open) {
    arm(p, R, -0.02, -0.2, 0.46, 0.4, 0.5, -0.45, 0.5);
    arm(p, Lf, 0.3, -0.34, 0.2, 0.3, 0.2, 0.2, 1.0);
    hand(p, R, RELAX);
    hand(p, Lf, open);
  },
  F(p, open) {
    arm(p, R, -0.16, -0.28, 0.38, 0.4, 0.8, -0.9, 0.8);
    arm(p, Lf, 0.32, -0.36, 0.18, 0.3, 0.2, 0.2, 1.0);
    hand(p, R, RELAX);
    hand(p, Lf, open);
  },
};

const sweep: FpClip = {
  A(p, open) {
    arm(p, R, 0.46, -0.3, 0.26, 0.5, -0.5, -0.2, 0.2);
    arm(p, Lf, -0.02, -0.26, 0.3, 0.5, 1.0, 0, 0.4);
    hand(p, R, open);
    hand(p, Lf, open);
  },
  S(p, open) {
    arm(p, R, -0.16, -0.23, 0.42, 0.5, 1.2, -0.2, 0.6);
    arm(p, Lf, 0.42, -0.22, 0.2, 0.6, -0.6, 0, 0.3);
    hand(p, R, KNIFE);
    hand(p, Lf, open);
  },
};

const overhead: FpClip = {
  A(p) {
    both(p, 0.1, 0.2, 0.2, 0.9, 0.2, 1.5, 1.4, FIST);
  },
  S(p) {
    both(p, 0.08, -0.26, 0.46, 0.3, 0.1, -0.5, 1.4, FIST);
  },
};

const slam: FpClip = {
  A(p) {
    both(p, 0.15, 0.24, 0.16, 1.0, 0.1, 1.5, 1.4, FIST);
  },
  S(p) {
    both(p, 0.14, -0.26, 0.44, 0.6, 0.1, -1.0, 1.0, FIST);
  },
};

const stomp: FpClip = {
  A(p) {
    both(p, 0.3, -0.06, 0.26, 1.3, 0.3, 1.3, 1.4, FIST);
  },
  S(p) {
    both(p, 0.26, -0.26, 0.4, 1.0, 0.1, -0.8, 1.3, FIST);
  },
};

const raise: FpClip = {
  A(p, open) {
    both(p, 0.2, -0.42, 0.3, 0.5, 0.1, 0.2, PI, open === FIST ? FIST : CUP);
  },
  S(p, open) {
    both(p, 0.22, -0.02, 0.4, 1.0, 0.1, 0.55, PI, open === FIST ? FIST : CUP);
  },
};

const pull: FpClip = {
  A(p, open) {
    arm(p, R, 0.1, -0.12, 0.5, 0.3, 0.1, 0.2, 0.8);
    arm(p, Lf, 0.12, -0.2, 0.46, 0.3, 0.1, 0.2, 0.8);
    hand(p, R, open);
    hand(p, Lf, open);
  },
  S(p) {
    arm(p, R, 0.2, -0.25, 0.2, 0.2, 0, 0.3, PI);
    arm(p, Lf, 0.1, -0.2, 0.26, 0.5, 0.6, 0.4, 1.4);
    hand(p, R, FIST);
    hand(p, Lf, FIST);
  },
};

const throwR: FpClip = {
  A(p, open) {
    arm(p, R, 0.3, 0.04, 0.06, 1.1, 0, 1.0, 1.0);
    arm(p, Lf, 0.08, -0.1, 0.46, 0.3, 0.1, 0.3, 0.5);
    hand(p, R, CUP);
    hand(p, Lf, open);
  },
  S(p, open) {
    arm(p, R, 0.03, -0.2, 0.5, 0.3, 0.2, -0.35, 0.2);
    arm(p, Lf, 0.2, -0.28, 0.2, 0.2, 0.2, 0.8, 1.2);
    hand(p, R, open);
    hand(p, Lf, FIST);
  },
  F(p, open) {
    arm(p, R, -0.1, -0.28, 0.4, 0.3, 0.5, -0.9, 0.5);
    arm(p, Lf, 0.22, -0.3, 0.18, 0.2, 0.2, 0.8, 1.2);
    hand(p, R, open);
    hand(p, Lf, FIST);
  },
};

const lob: FpClip = {
  A(p, open) {
    arm(p, R, 0.26, -0.44, 0.2, 0.2, 0, -0.6, PI);
    arm(p, Lf, 0.12, -0.16, 0.42, 0.3, 0.1, 0.4, 0.6);
    hand(p, R, CUP);
    hand(p, Lf, open);
  },
  S(p, open) {
    arm(p, R, 0.16, 0.1, 0.46, 0.4, 0, 0.95, PI);
    arm(p, Lf, 0.24, -0.3, 0.2, 0.2, 0.2, 0.3, 1.2);
    hand(p, R, open);
    hand(p, Lf, RELAX);
  },
};

const point: FpClip = {
  A(p) {
    arm(p, R, 0.1, -0.16, 0.22, 0.5, 0.1, 1.3, 1.3);
    hand(p, R, POINT);
  },
  S(p) {
    arm(p, R, 0.08, -0.1, 0.52, 0.3, 0.2, 0.03, 1.35);
    hand(p, R, POINT);
  },
};

const clap: FpClip = {
  A(p, open) {
    both(p, 0.5, -0.1, 0.3, 0.6, -0.9, 0.3, 1.5, open);
  },
  S(p, open) {
    both(p, 0.03, -0.18, 0.42, 0.5, 0.15, 0.5, 1.5, open);
  },
};

const spin: FpClip = {
  A(p, open) {
    arm(p, R, -0.1, -0.2, 0.34, 0.5, 0.9, 0.2, 0.5);
    arm(p, Lf, 0.4, -0.28, 0.1, 0.5, -0.5, 0, 0.5);
    hand(p, R, open);
    hand(p, Lf, open);
  },
  S(p, open) {
    both(p, 0.42, -0.14, 0.38, 0.6, -1.3, 0.1, 0, open === FIST ? FIST : KNIFE);
  },
};

const channel: FpClip = {
  A(p, open) {
    both(p, 0.06, -0.22, 0.3, 0.5, 0.1, 1.2, 1.5, open);
  },
  S(p, open, t) {
    both(p, 0.3, 0.06 + 0.012 * Math.sin(t * 5), 0.36, 1.0, -0.3, 1.1, 0.5, open);
  },
};

const dash: FpClip = {
  A(p) {
    both(p, 0.26, -0.34, 0.14, 0.3, 0, -0.3, 1.3, FIST);
  },
  S(p) {
    arm(p, R, 0.12, -0.2, 0.52, 0.3, 0.2, 0.3, 1.4);
    hand(p, R, KNIFE);
    arm(p, Lf, 0.3, -0.42, 0.0, 0.2, 0, -1.0, 1.3);
    hand(p, Lf, FIST);
  },
};

const cast: FpClip = {
  A(p, open) {
    arm(p, R, -0.08, -0.3, 0.3, 0.3, 0.7, -0.2, PI);
    arm(p, Lf, 0.3, -0.3, 0.22, 0.4, 0.2, 0, 1.0);
    hand(p, R, open);
    hand(p, Lf, open);
  },
  S(p, open) {
    arm(p, R, 0.36, 0.02, 0.44, 0.9, -0.3, 0.9, 0.5);
    arm(p, Lf, 0.26, -0.34, 0.2, 0.3, 0.2, 0, 1.2);
    hand(p, R, open);
    hand(p, Lf, open);
  },
};

const drink: FpClip = {
  A(p) {
    arm(p, R, 0.2, -0.3, 0.26, 0.5, 0.2, 0.2, 1.3);
    hand(p, R, FIST);
  },
  S(p, _open, t) {
    arm(p, R, 0.1, -0.11 + 0.006 * Math.sin(t * 9), 0.19, 1.1, 0.6, 1.2, 1.6);
    hand(p, R, FIST);
    arm(p, Lf, 0.26, -0.36, 0.24, 0.2, 0.2, 0.2, 1.1);
    hand(p, Lf, RELAX);
  },
};

/** First-person key poses per PoseId (left-handed variants reuse the right-handed clip, mirrored by the rig). */
export const FP_CLIPS: Record<PoseId, FpClip> = {
  jabR: jab, jabL: jab, hook, uppercut, kick, palmR: palm, palmL: palm, pushBoth, whipR: whip, whipL: whip,
  sweep, overhead, slam, stomp, raise, pull, throwR, lob, point, clap, spin, channel, dash, cast, drink,
};
