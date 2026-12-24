// The score's instruments: the island's own voices, all synthesised.

import { strikeBell } from './bells';
import { gong } from './recipes/world';
import { noteToFreq } from './scale';
import type { Instr } from './score';
import { modal, noise, tone, type V } from './synth';

/** Relative level of each instrument in the music mix. */
export const INSTR_GAIN: Record<Instr, number> = {
  metal: 0.8, metalHi: 0.55, bell: 0.6, bellLow: 0.6, bellCracked: 0.6, pad: 0.45, drone: 0.4, pipe: 0.6,
  pot: 0.6, drumLow: 0.55, drumMid: 0.6, drumHigh: 0.5, clack: 0.5, shaker: 0.35, gong: 0.6,
};

/** Stereo position of each instrument. */
export const INSTR_PAN: Record<Instr, number> = {
  metal: -0.25, metalHi: 0.3, bell: 0.18, bellLow: -0.1, bellCracked: 0, pad: 0, drone: 0, pipe: 0.35,
  pot: 0, drumLow: 0, drumMid: -0.2, drumHigh: 0.25, clack: 0.4, shaker: -0.45, gong: 0,
};

/** Reverb send of each instrument. */
export const INSTR_REVERB: Record<Instr, number> = {
  metal: 0.35, metalHi: 0.4, bell: 0.45, bellLow: 0.5, bellCracked: 0.5, pad: 0.55, drone: 0.3, pipe: 0.5,
  pot: 0.15, drumLow: 0.14, drumMid: 0.16, drumHigh: 0.16, clack: 0.2, shaker: 0.06, gong: 0.5,
};

const vgain = (vel: number): number => Math.pow(Math.max(0, Math.min(1, vel)), 1.4);

/** Play one note of an instrument into `v` (whose `t` is the note's start time). */
export function playInstr(v: V, instr: Instr, midi: number, vel: number, dur: number): void {
  const f = noteToFreq(midi);
  const g = vgain(vel);
  switch (instr) {
    case 'metal': {
      // A bronze bar under a hard mallet. Short notes are damped, long ones ring.
      const ring = Math.min(3.2, Math.max(0.5, 2.2 * Math.sqrt(440 / f)));
      const d = dur < 0.35 ? Math.min(ring, 0.3 + dur * 1.6) : ring;
      modal(v, { f, g, parts: [[1, 1, d], [2.98, 0.3 * (0.5 + 0.5 * vel), d * 0.45], [5.93, 0.12 * vel, d * 0.2]] });
      noise(v, { g: g * 0.22, e: [0.0005, 0.012], bp: Math.min(8000, f * 4), q: 0.8 });
      break;
    }
    case 'metalHi': {
      // Smaller bars with an octave partial: glassier, quicker.
      const d = Math.min(1.6, Math.max(0.35, 1.3 * Math.sqrt(880 / f)));
      modal(v, { f, g, parts: [[1, 1, d], [2.0, 0.25, d * 0.5], [4.07, 0.15, d * 0.25]] });
      noise(v, { g: g * 0.15, e: [0.0005, 0.008], hp: 4000 });
      break;
    }
    case 'bell': strikeBell(v, f, 'chime', false, vel); break;
    case 'bellLow': strikeBell(v, f, 'shrine', false, vel); break;
    case 'bellCracked': strikeBell(v, f, 'shrine', true, vel); break;
    case 'pad': {
      // Bowed bronze: a slow swell, two voices beating gently, a faint inharmonic sheen.
      const a = Math.min(2.4, Math.max(0.5, dur * 0.35));
      const r = 2.6;
      const pts = [0, 0, a, 1, Math.max(a + 0.1, dur), 0.8, dur + r, 0];
      tone(v, { f, g: g * 0.5, pts });
      tone(v, { w: 'triangle', f: f * 1.002, g: g * 0.25, pts, lp: f * 3 });
      tone(v, { f: f * 2.001, g: g * 0.16, pts, trem: [0.5, v.r(0.23, 0.41)] });
      tone(v, { f: f * 2.76, g: g * 0.045, pts, trem: [0.8, v.r(0.13, 0.27)] });
      noise(v, { k: 'pink', g: g * 0.5, pts, bp: f * 2, q: 14 });
      break;
    }
    case 'drone': {
      const a = Math.min(3, Math.max(0.8, dur * 0.3));
      const pts = [0, 0, a, 1, Math.max(a + 0.1, dur), 0.85, dur + 3, 0];
      tone(v, { f, g: g * 0.6, pts });
      tone(v, { f: f * 2, g: g * 0.14, pts, trem: [0.6, v.r(0.11, 0.19)] });
      tone(v, { f: f * 3.01, g: g * 0.04, pts, trem: [0.7, v.r(0.17, 0.29)] });
      break;
    }
    case 'pipe': {
      // A flue pipe: the note scoops up into pitch on a breath of noise.
      const d = Math.max(0.25, dur);
      const pts = [0, 0, 0.07, 1, d * 0.6, 0.85, d, 0.6, d + 0.25, 0];
      tone(v, { f: [f * 0.985, f], pt: 0.07, g: g * 0.5, pts, vib: [0.004, v.r(4.2, 5)] });
      tone(v, { w: 'triangle', f, g: g * 0.2, pts, lp: f * 2.2 });
      noise(v, { g: g * 1.1, pts, bp: f, q: 7 });
      noise(v, { g: g * 0.5, pts, bp: f * 2, q: 9 });
      noise(v, { k: 'pink', g: g * 0.12, e: [0.01, 0.12], bp: f * 3, q: 1 });
      break;
    }
    case 'pot': {
      // A damped bronze pot struck with the hand: the bass of the ensemble.
      modal(v, { f, g, parts: [[1, 1, 0.7], [1.48, 0.4, 0.45], [2.37, 0.3, 0.3], [3.91, 0.12, 0.18]] });
      tone(v, { f: [f * 1.6, f], g: g * 0.5, e: [0.002, 0.09] });
      break;
    }
    case 'drumLow':
      // A skin drum: the low boom, a knock an octave up that small speakers can carry, the beater.
      tone(v, { f: [98, 50], g, e: [0.002, 0.45] });
      tone(v, { f: [210, 125], g: g * 0.45, e: [0.002, 0.14] });
      noise(v, { k: 'brown', g: g * 0.7, e: [0.002, 0.14], lp: 600 });
      noise(v, { g: g * 0.25, e: [0.0005, 0.015], lp: 2500 });
      break;
    case 'drumMid':
      tone(v, { f: [190, 118], g: g * 0.8, e: [0.002, 0.22] });
      noise(v, { k: 'pink', g: g * 0.4, e: [0.001, 0.09], bp: 700, q: 0.8 });
      break;
    case 'drumHigh':
      tone(v, { f: [340, 250], g: g * 0.6, e: [0.001, 0.12] });
      noise(v, { k: 'pink', g: g * 0.35, e: [0.001, 0.05], bp: 1900, q: 1 });
      break;
    case 'clack':
      modal(v, { f: 1180, g: g * 0.7, parts: [[1, 1, 0.05], [1.47, 0.6, 0.04], [2.4, 0.3, 0.03]] });
      noise(v, { g: g * 0.3, e: [0.0005, 0.006], hp: 3000 });
      break;
    case 'shaker':
      noise(v, { g: g * 0.6, e: [0.003, 0.045], hp: 6500 });
      break;
    case 'gong': gong(v, vel); break;
  }
}
