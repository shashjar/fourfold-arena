// The Quire tuning.
//
// The Tuners cast their bells by ear against a chain of pure fifths built on
// the low D of the Great Bell, so the island's instruments sit a few cents away
// from equal temperament. Every pitched sound in the game (bells, score, UI
// chimes, singing pipes) goes through `noteToFreq`, which keeps them in tune
// with each other.
//
// Pure data and arithmetic: safe to import from tests and from the simulation.

/** MIDI note of the scale root (D3). */
export const ROOT_MIDI = 50;
/** Frequency of D4 (MIDI 62), the tuning reference. */
export const D4_HZ = 293.6648;

/** The island's seven-note mode, in semitones above the root (D E F G A B C). */
export const QUIRE_STEPS: readonly number[] = [0, 2, 3, 5, 7, 9, 10];

/** Five- and six-note subsets the score moves between. Semitones above the root. */
export const MODES = {
  /** D E G A B — open, no third. Menu and bright moments. */
  open: [0, 2, 5, 7, 9],
  /** D E G A B C — the wandering explore mode. */
  wander: [0, 2, 5, 7, 9, 10],
  /** D E F A C — the E/F rub gives tension. */
  dark: [0, 2, 3, 7, 10],
  /** D F G A C — the fighting mode. */
  fight: [0, 3, 5, 7, 10],
} as const satisfies Record<string, readonly number[]>;

/** Position of each pitch class in the chain of fifths centred on D. */
const FIFTHS_FROM_D = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
/** A pure fifth is 1.955 cents wider than an equal-tempered one. */
const FIFTH_COMMA_CENTS = 1.955;

const mod = (n: number, m: number): number => ((n % m) + m) % m;

/** Deviation from equal temperament, in cents, for a MIDI note. */
export const temperamentCents = (midi: number): number =>
  FIFTHS_FROM_D[mod(Math.round(midi) - ROOT_MIDI, 12)] * FIFTH_COMMA_CENTS;

/** Frequency in Hz of a MIDI note in the Quire tuning. Fractional notes are allowed. */
export const noteToFreq = (midi: number): number =>
  D4_HZ * Math.pow(2, (midi - 62) / 12 + temperamentCents(midi) / 1200);

/** MIDI note for a scale degree (0 = root; negative and >6 wrap across octaves). */
export const scaleNote = (degree: number, octave = 0, steps: readonly number[] = QUIRE_STEPS): number => {
  const n = steps.length;
  const d = Math.round(degree);
  return ROOT_MIDI + 12 * (octave + Math.floor(d / n)) + steps[mod(d, n)];
};

/** True if the note's pitch class belongs to the given mode (default: the full Quire mode). */
export const inScale = (midi: number, steps: readonly number[] = QUIRE_STEPS): boolean =>
  steps.includes(mod(Math.round(midi) - ROOT_MIDI, 12));

/** Nearest note that belongs to the mode (ties resolve downward). */
export const snapToScale = (midi: number, steps: readonly number[] = QUIRE_STEPS): number => {
  const m = Math.round(midi);
  for (let d = 0; d < 7; d++) {
    if (inScale(m - d, steps)) return m - d;
    if (inScale(m + d, steps)) return m + d;
  }
  return m;
};

/** Every note of the mode between two MIDI notes, inclusive, ascending. */
export const ladder = (steps: readonly number[], lo: number, hi: number): number[] => {
  const out: number[] = [];
  for (let m = Math.ceil(lo); m <= hi; m++) if (inScale(m, steps)) out.push(m);
  return out;
};
