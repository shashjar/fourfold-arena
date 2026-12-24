// Cast-bronze bells.
//
// A bell is a set of inharmonic partials, each with its own level and decay,
// the low ones split into slightly detuned pairs so the tone slowly warbles
// the way a real casting does. Three foundry sizes share the idea but not the
// numbers: hand chimes are bright and short, shrine bells full and warbling,
// the great bells slow to bloom and very long.

import { modal, noise, tone, type V } from './synth';

export type BellSize = 'chime' | 'shrine' | 'great';

interface BellSpec {
  /** `[ratio to the strike note, gain, decay multiplier]` */
  parts: readonly (readonly number[])[];
  /** Decay (t60) of the strike note at `refF`, seconds. */
  t60: number;
  refF: number;
  /** How many of the lowest partials are doubled into beating pairs. */
  pairs: number;
  /** Beat rate range of those pairs, Hz. */
  beat: readonly [number, number];
  /** Attack of the upper partials, seconds: the bloom after the strike. */
  bloom: number;
  /** Strike noise level. */
  strike: number;
  /** Seconds after which a cracked bell of this size chokes. */
  choke: number;
}

export const BELLS: Record<BellSize, BellSpec> = {
  chime: {
    parts: [[0.5, 0.18, 1.2], [1, 1, 1], [1.21, 0.32, 0.75], [1.52, 0.2, 0.6], [2.0, 0.55, 0.5], [2.69, 0.22, 0.32], [3.04, 0.16, 0.25], [4.2, 0.1, 0.16]],
    t60: 2.6, refF: 600, pairs: 0, beat: [0, 0], bloom: 0.002, strike: 0.5, choke: 0.4,
  },
  shrine: {
    parts: [[0.5, 0.5, 1.3], [1, 1, 1], [1.2, 0.5, 0.8], [1.5, 0.3, 0.65], [2.0, 0.6, 0.55], [2.52, 0.25, 0.4], [3.0, 0.2, 0.33], [3.76, 0.12, 0.25], [4.6, 0.08, 0.18], [5.9, 0.05, 0.12]],
    t60: 7, refF: 200, pairs: 4, beat: [0.4, 1.1], bloom: 0.006, strike: 0.6, choke: 0.8,
  },
  great: {
    parts: [[0.5, 0.45, 1.4], [1, 1, 1], [1.19, 0.6, 0.85], [1.5, 0.4, 0.75], [2.0, 0.8, 0.7], [2.47, 0.35, 0.5], [2.96, 0.3, 0.4], [3.63, 0.18, 0.3], [4.33, 0.14, 0.24], [5.25, 0.1, 0.18], [6.5, 0.07, 0.13], [8.2, 0.04, 0.09]],
    t60: 15, refF: 75, pairs: 5, beat: [0.2, 0.6], bloom: 0.03, strike: 0.7, choke: 1.5,
  },
};

/** Decay of the strike note for a given size and pitch (lower bells ring longer). */
export const bellDecay = (size: BellSize, freq: number): number => {
  const s = BELLS[size];
  const k = Math.pow(s.refF / freq, 0.45);
  return s.t60 * Math.min(2.2, Math.max(0.35, k));
};

/**
 * Strike a bell into `v`. `freq` is the strike note in Hz.
 * A cracked bell keeps its strike but loses its song: decays collapse, a
 * detuned partial buzzes against the casting, and the whole thing chokes.
 */
export function strikeBell(v: V, freq: number, size: BellSize, cracked = false, vel = 1): void {
  const s = BELLS[size];
  const ctx = v.ctx;
  const f = freq;
  const t60 = bellDecay(size, f * v.pitch) * (cracked ? 0.3 : 1);
  let dest: AudioNode = v.out;
  if (cracked) {
    const choke = ctx.createGain();
    choke.gain.setValueAtTime(1, v.t);
    choke.gain.setTargetAtTime(0, v.t + s.choke * v.ts, 0.035);
    choke.connect(v.out);
    dest = choke;
  }
  const parts: number[][] = [];
  s.parts.forEach((p, i) => {
    const attack = p[0] >= 2 ? s.bloom * (0.6 + p[0] * 0.25) : 0.002;
    const g = p[1] * (p[0] > 2.2 ? 0.6 + 0.4 * vel : 1);
    parts.push([p[0], g, t60 * p[2], attack]);
    if (i < s.pairs) {
      const beat = v.r(s.beat[0], s.beat[1]);
      parts.push([p[0] + beat / (f * v.pitch), g * 0.55, t60 * p[2] * 0.9, attack]);
    }
  });
  modal(v, { f, parts, g: 0.42 * vel, to: dest });

  // The strike: a bright knock of the clapper, plus weight for the big castings.
  const fs = Math.min(9000, f * 5);
  noise(v, { g: s.strike * 0.35 * vel, e: [0.0005, size === 'chime' ? 0.012 : 0.03], bp: fs, q: 0.9, to: dest });
  if (size !== 'chime') {
    tone(v, { f: [f * 1.5, f * 0.75], g: 0.35 * vel, e: [0.002, size === 'great' ? 0.3 : 0.12], to: dest });
  }
  if (size === 'great') {
    noise(v, { k: 'brown', g: 0.5 * vel, e: [0.004, 0.35], lp: 500, to: dest });
  }

  if (cracked) {
    const len = Math.min(s.choke, t60 * 0.6);
    tone(v, { w: 'sawtooth', f: f * 1.037, g: 0.3 * vel, e: [0.002, len], bp: f * 3.1, q: 2, am: [0.95, v.r(70, 110)], to: dest });
    tone(v, { w: 'square', f: f * 2.11, g: 0.08 * vel, e: [0.002, len * 0.6], lp: f * 6, am: [0.9, v.r(40, 60)], to: dest });
    noise(v, { k: 'crackle', g: 0.3 * vel, e: [0.002, len * 0.7], bp: fs, q: 1.5, rate: 1.4, to: dest });
  }
}
