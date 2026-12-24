// Small pitched helpers shared by the tonal recipes (UI, combat feedback,
// world chimes). All pitches go through the Quire tuning.

import { noteToFreq } from '../scale';
import { modal, noise, type V } from '../synth';

/** Partials of a struck bronze bar: a clear fundamental with a soft twelfth. */
export const BAR_PARTS = (d: number): number[][] => [[1, 1, d], [2.98, 0.3, d * 0.45], [5.93, 0.12, d * 0.2], [9.2, 0.05, d * 0.1]];

/** A struck bronze bar at a MIDI note. */
export function bar(v: V, t: number, midi: number, g: number, d = 0.6, pan = 0): void {
  const f = noteToFreq(midi);
  modal(v, { t, f, g, parts: BAR_PARTS(d), pan });
  noise(v, { t, g: g * 0.3, e: [0.0005, 0.012], bp: Math.min(9000, f * 4), q: 0.8, pan });
}

/** A softer, rounder bar (felt mallet): fewer highs, slower attack. */
export function softBar(v: V, t: number, midi: number, g: number, d = 0.8, pan = 0): void {
  const f = noteToFreq(midi);
  modal(v, { t, f, g, a: 0.004, parts: [[1, 1, d], [2.98, 0.14, d * 0.35], [2.0, 0.08, d * 0.5]], pan });
}

/** A short shimmer of very high partials around a note: sparkle for rewards. */
export function shimmer(v: V, t: number, midi: number, g: number, d = 0.6): void {
  const f = noteToFreq(midi);
  modal(v, { t, f: f * 4, g, a: 0.02, parts: [[1, 1, d], [1.5, 0.6, d * 0.8], [2.02, 0.5, d * 0.6], [2.99, 0.3, d * 0.4]] });
}
