// Combat feedback: guard, turn (deflect), hit confirms, ult cues, status ticks.
//
// These are the sounds a player learns to read without looking, so they are
// short, placed in their own bands, and pitched from the Quire scale: a good
// outcome rises, a bad one falls or goes dull.

import { noteToFreq } from '../scale';
import { blip, modal, noise, ping, scatter, tone } from '../synth';
import { shot } from '../registry';
import { bar, shimmer } from './common';

/** Struck plate: the inharmonic clank of bronze on bronze. */
const PLATE: number[][] = [[1, 1, 0.22], [1.58, 0.7, 0.18], [2.41, 0.6, 0.14], [3.33, 0.4, 0.1], [4.6, 0.25, 0.07], [6.2, 0.15, 0.05]];

shot('guard.up', (v) => {
  noise(v, { k: 'pink', g: 0.5, e: [0.012, 0.14], bp: [500, 1800], q: 1.6 });
  modal(v, { t: 0.03, f: noteToFreq(74), g: 0.3, a: 0.004, parts: [[1, 1, 0.3], [1.5, 0.5, 0.22], [2.67, 0.25, 0.12]] });
  tone(v, { f: [110, 150], g: 0.25, e: [0.01, 0.1] });
});

shot('guard.block', (v) => {
  noise(v, { g: 0.4, e: [0.0005, 0.02], hp: 1500 });
  modal(v, { f: v.r(470, 540), g: 0.5, a: 0.002, dm: 1.7, parts: PLATE });
  tone(v, { f: [160, 62], g: 0.5, e: [0.003, 0.16] });
  noise(v, { k: 'pink', g: 0.4, e: [0.003, 0.12], bp: 1300, q: 0.9 });
}, { pv: 0.8, rev: 0.16 });

shot('guard.break', (v) => {
  noise(v, { g: 0.4, e: [0.0005, 0.05], hp: 900 });
  modal(v, { f: 392, g: 0.45, a: 0.002, dm: 3.2, parts: PLATE });
  modal(v, { f: 392 * 1.07, g: 0.3, dm: 2.4, parts: PLATE });
  tone(v, { f: [150, 36], g: 0.8, e: [0.002, 0.4], drive: 0.5 });
  tone(v, { w: 'sawtooth', f: [620, 150], g: 0.35, e: [0.003, 0.55], lp: [3000, 500], am: [0.8, 55] });
  noise(v, { k: 'glass', g: 0.9, t: 0.02, e: [0.01, 0.9], rate: 0.7 });
  noise(v, { k: 'pink', g: 0.8, e: [0.004, 0.5], bp: [2400, 500], q: 0.8 });
}, { rev: 0.25, reach: 12, prio: 2 });

shot('turn.success', (v) => {
  // The attack is turned: a whip-round of air and a bright rising fifth.
  noise(v, { g: 0.5, e: [0.006, 0.16], bp: [1200, 5200, 2200], fs: 0.4, q: 4 });
  noise(v, { g: 0.5, e: [0.0005, 0.012], hp: 3000 });
  bar(v, 0, 74, 0.5, 0.5);
  bar(v, 0.07, 81, 0.6, 0.9);
  shimmer(v, 0.07, 81, 0.07, 0.7);
  tone(v, { f: [130, 70], g: 0.45, e: [0.002, 0.1] });
}, { rev: 0.2, reach: 10, prio: 2 });

shot('turn.whiff', (v) => {
  noise(v, { k: 'pink', g: 0.7, e: [0.02, 0.22], bp: [1500, 450], q: 1.4 });
  tone(v, { f: [196, 140], g: 0.3, e: [0.004, 0.12], lp: 700 });
});

shot('hit.tick', (v) => {
  // Hit confirm. `pitch` climbs with the combo, so it stays a clean sine pair.
  noise(v, { g: 0.5, e: [0.0004, 0.006], hp: 4000 });
  tone(v, { f: 1175, g: 0.6, e: [0.001, 0.07] });
  tone(v, { f: 1762, g: 0.25, e: [0.001, 0.045] });
  tone(v, { w: 'triangle', f: [420, 300], g: 0.3, e: [0.001, 0.03] });
}, { bus: 'ui', rev: 0.03 });

shot('hit.heavy', (v) => {
  noise(v, { g: 0.7, e: [0.0004, 0.012], hp: 2500 });
  tone(v, { f: 880, g: 0.5, e: [0.001, 0.1] });
  tone(v, { f: 1320, g: 0.3, e: [0.001, 0.07] });
  tone(v, { f: [170, 60], g: 1, e: [0.002, 0.16], drive: 0.3 });
  noise(v, { k: 'pink', g: 0.4, e: [0.002, 0.08], bp: 1600, q: 0.8 });
}, { bus: 'ui', rev: 0.05 });

shot('hit.kill', (v) => {
  // The decisive blow: a struck fifth with weight under it and sparkle over it.
  noise(v, { g: 0.7, e: [0.0004, 0.015], hp: 2000 });
  bar(v, 0, 62, 0.55, 1.2);
  bar(v, 0, 69, 0.5, 1.2);
  bar(v, 0.05, 81, 0.4, 0.9);
  tone(v, { f: [150, 40], g: 1.1, e: [0.002, 0.35], drive: 0.4 });
  shimmer(v, 0.04, 81, 0.09, 1.0);
}, { bus: 'ui', rev: 0.18, prio: 2.5 });

shot('ult.ready', (v) => {
  // A rising arpeggio through the open mode with a swell under it.
  noise(v, { k: 'pink', g: 0.3, pts: [0, 0, 0.5, 1, 0.9, 0], bp: [400, 3000], q: 2 });
  bar(v, 0, 62, 0.4, 0.8);
  bar(v, 0.1, 69, 0.4, 0.8);
  bar(v, 0.2, 74, 0.45, 0.9);
  bar(v, 0.3, 81, 0.55, 1.5);
  shimmer(v, 0.3, 81, 0.1, 1.2);
  tone(v, { f: [73.4, 146.8], g: 0.3, pts: [0, 0, 0.35, 1, 0.9, 0] });
}, { bus: 'ui', rev: 0.2, prio: 2.5 });

shot('ult.cast', (v) => {
  // The release shared by every ult: the air drawn in, a drop, bronze ringing out.
  noise(v, { k: 'pink', g: 0.6, pts: [0, 0, 0.28, 1, 0.32, 0], bp: [300, 2600], q: 1.5 });
  noise(v, { t: 0.3, g: 0.9, e: [0.0005, 0.03] });
  tone(v, { t: 0.3, f: [160, 30], g: 1.2, e: [0.003, 0.8], drive: 0.5 });
  modal(v, { t: 0.3, f: noteToFreq(50), g: 0.4, parts: [[1, 1, 2.2], [1.5, 0.7, 1.8], [2.0, 0.6, 1.5], [2.99, 0.4, 1.0], [4.02, 0.25, 0.7], [5.4, 0.15, 0.5]] });
  noise(v, { t: 0.3, k: 'pink', g: 0.7, e: [0.01, 0.9], lp: [7000, 400] });
  shimmer(v, 0.32, 74, 0.08, 1.6);
}, { rev: 0.32, reach: 22, prio: 3 });

shot('status.burn', (v) => {
  noise(v, { k: 'crackle', g: 0.8, e: [0.004, 0.3], hp: 2200, rate: 1.4 });
  noise(v, { g: 0.35, e: [0.01, 0.22], bp: [5000, 3000], q: 1.5, am: [0.5, 40] });
  tone(v, { f: [160, 90], g: 0.3, e: [0.003, 0.08] });
}, { pv: 0.8 });

shot('status.freeze', (v) => {
  noise(v, { k: 'crackle', g: 0.6, pts: [0, 0, 0.05, 1, 0.3, 0], hp: [3000, 7000], rate: [1.2, 2.2] });
  ping(v, 0.02, 2900, 0.4, 0.2);
  ping(v, 0.12, 3900, 0.4, 0.2);
  ping(v, 0.22, 5200, 0.45, 0.3);
}, { pv: 0.5 });

shot('status.shock', (v) => {
  noise(v, { g: 0.3, e: [0.0003, 0.012], hp: 3000 });
  tone(v, { w: 'sawtooth', f: 123, g: 0.6, e: [0.002, 0.28], bp: 2800, q: 1.3, am: [0.95, 75] });
  noise(v, { k: 'spark', g: 0.6, e: [0.002, 0.26], hp: 2200, rate: 1.3 });
}, { pv: 0.8 });

shot('status.soak', (v) => {
  noise(v, { k: 'pink', g: 0.6, e: [0.01, 0.2], bp: [500, 1200, 600], q: 2 });
  scatter(v, 4, 0.03, 0.25, 1, (t) => blip(v, t, v.r(450, 1300), 0.3, v.r(0.03, 0.05)));
  noise(v, { g: 0.12, t: 0.03, e: [0.02, 0.2], hp: 4500 });
}, { pv: 0.8 });
