// World sounds: the island's own events and machinery.

import { noteToFreq } from '../scale';
import { blip, modal, noise, scatter, tone, type V } from '../synth';
import { loop, shot } from '../registry';

/**
 * The gong: a wide bronze plate. Unlike a bell, the upper partials are not
 * there at the strike — they bloom in over the first half second as the
 * plate's wave spreads, then fall away long before the low hum does.
 */
export function gong(v: V, vel = 1): void {
  const f = noteToFreq(38) * v.r(0.99, 1.01);
  const low: number[][] = [[1, 1, 7.5, 0.004], [1.49, 0.7, 6.5, 0.006], [2.03, 0.6, 5.5, 0.01], [2.52, 0.5, 4.6, 0.03]];
  const bloom: number[][] = [];
  const ratios = [3.07, 3.61, 4.24, 4.93, 5.58, 6.41, 7.3, 8.37, 9.6, 11.2];
  ratios.forEach((r, i) => {
    bloom.push([r * v.r(0.99, 1.01), 0.42 * Math.pow(0.86, i), 4 - i * 0.28, 0.12 + i * 0.045]);
  });
  modal(v, { f, g: 0.36 * vel, parts: low });
  modal(v, { f: f * 1.004, g: 0.2 * vel, parts: low });
  modal(v, { f, g: 0.3 * vel, parts: bloom });
  // The mallet: soft, heavy.
  tone(v, { f: [f * 2.2, f * 0.9], g: 0.6 * vel, e: [0.003, 0.25] });
  noise(v, { k: 'brown', g: 0.6 * vel, e: [0.004, 0.3], lp: 500 });
  // The wash: hissing shimmer that swells with the bloom.
  noise(v, { k: 'pink', g: 0.22 * vel, pts: [0, 0, 0.5, 1, 1.6, 0.4, 4.5, 0], bp: [1400, 3200, 1200], fs: 0.15, q: 0.8 });
}

shot('gong', (v) => gong(v), { rev: 0.4, reach: 40, pv: 0.2, prio: 3 });

shot('vent.flare', (v) => {
  // A volcanic vent lights: gas rushing up through a throat, then fire.
  noise(v, { k: 'pink', g: 1.5, pts: [0, 0, 0.12, 1, 0.7, 0.8, 1.5, 0], bp: [300, 1500, 700], fs: 0.25, q: 1.1, am: [0.6, 32] });
  noise(v, { g: 0.7, pts: [0, 0, 0.1, 1, 0.6, 0.6, 1.3, 0], bp: [2000, 4800, 2600], fs: 0.2, q: 3 });
  tone(v, { f: [70, 110, 55], g: 0.25, pts: [0, 0, 0.1, 1, 1.2, 0], drive: 0.3 });
  noise(v, { k: 'brown', g: 0.8, e: [0.02, 1.2], lp: [1200, 350], am: [0.5, 20] });
  noise(v, { k: 'crackle', g: 0.9, t: 0.15, e: [0.1, 1.4], hp: 1600, pan: v.r(-0.3, 0.3) });
}, { rev: 0.25, reach: 18, prio: 1.5 });

loop('updraft', (v) => {
  noise(v, { k: 'pink', g: 0.6, bp: 520, q: 0.8, wob: [500, 0.23], am: [0.4, 4], pk: 0.8 });
  noise(v, { k: 'brown', g: 0.4, lp: 220, am: [0.4, 2.5] });
  noise(v, { g: 0.14, bp: 1700, q: 9, wob: [350, 0.31], pk: 1 });
  noise(v, { g: 0.08, hp: 5500, am: [0.6, 7] });
}, { reach: 10 });

loop('waterfall', (v) => {
  noise(v, { k: 'pink', g: 0.7, lp: 6500, hp: 150, pan: -0.35 });
  noise(v, { g: 0.22, hp: 2500, lp: 9000, am: [0.25, 9], pan: 0.35 });
  noise(v, { k: 'brown', g: 0.7, lp: 260, am: [0.35, 5] });
  noise(v, { k: 'bubble', g: 0.25, rate: 0.7 });
}, { reach: 16, rev: 0.08 });

loop('lava', (v) => {
  noise(v, { k: 'brown', g: 0.7, lp: 220, am: [0.5, 3] });
  noise(v, { k: 'gurgle', g: 0.9, lp: 700 });
  noise(v, { k: 'gurgle', g: 0.4, rate: 1.6, lp: 900, pan: 0.4 });
  noise(v, { g: 0.07, bp: 4500, q: 1.2, am: [0.7, 6] });
  noise(v, { k: 'crackle', g: 0.2, hp: 2500, rate: 0.6, pan: -0.4 });
}, { reach: 12 });

/** A thunder roll: brown noise through a falling low-pass, with a lumpy envelope. */
const roll = (v: V, t: number, g: number, len: number, lp0: number): void => {
  const pts = [0, 0];
  const n = Math.max(3, Math.round(len / 0.55));
  for (let i = 1; i < n; i++) {
    const x = i / n;
    pts.push(x * len + v.r(-0.08, 0.08), (1 - x * 0.8) * v.r(0.45, 1));
  }
  pts.push(len, 0);
  noise(v, { t, k: 'brown', g, pts, lp: [lp0, 110], drive: 0.3 });
};

shot('thunder.near', (v) => {
  noise(v, { g: 1, e: [0.0003, 0.05], hp: 500 });
  scatter(v, 5, 0.01, 0.2, 1, (t) => noise(v, { t, g: v.r(0.5, 0.9), e: [0.0003, v.r(0.01, 0.05)], hp: v.r(900, 3500) }));
  noise(v, { g: 0.7, e: [0.003, 0.5], hp: [1000, 200], lp: [12000, 1800], am: [0.9, 70] });
  tone(v, { f: [130, 26], g: 0.8, e: [0.003, 1.4], drive: 0.6 });
  roll(v, 0.08, 1.3, 4.6, 1600);
  noise(v, { k: 'brown', g: 0.4, t: 0.5, e: [0.5, 4.0], lp: 140 });
}, { rev: 0.45, reach: 80, pv: 1.5, prio: 2.5 });

shot('thunder.far', (v) => {
  // Only what survives the distance: a soft-edged low roll.
  roll(v, 0, 1.2, 5.5, 520);
  tone(v, { f: [62, 34], g: 0.25, pts: [0, 0, 0.5, 1, 2.5, 0.3, 4.5, 0] });
  noise(v, { k: 'brown', g: 0.5, pts: [0, 0, 1.2, 1, 5.5, 0], lp: 160 });
}, { rev: 0.5, reach: 200, pv: 2 });

shot('geyser', (v) => {
  // Rumble under the ground, the jet, then the water coming back down.
  noise(v, { k: 'brown', g: 0.9, pts: [0, 0, 0.45, 1, 0.6, 0.4, 1.0, 0], lp: [100, 420], am: [0.6, 12] });
  noise(v, { k: 'gurgle', g: 0.5, pts: [0, 0, 0.4, 1, 0.55, 0], rate: [1, 2.4] });
  noise(v, { t: 0.5, g: 0.9, pts: [0, 0, 0.06, 1, 1.3, 0.7, 2.2, 0], hp: [900, 3200], lp: 12000, am: [0.3, 28] });
  noise(v, { t: 0.5, k: 'pink', g: 0.9, pts: [0, 0, 0.05, 1, 1.2, 0.6, 2.0, 0], bp: [500, 1500, 800], fs: 0.2, q: 0.8 });
  tone(v, { t: 0.5, f: [110, 44], g: 0.8, e: [0.004, 0.5] });
  noise(v, { t: 1.5, k: 'rain', g: 0.5, pts: [0, 0, 0.5, 1, 1.9, 0], hp: 1800, pan: v.r(-0.4, 0.4) });
  noise(v, { t: 1.6, k: 'bubble', g: 0.3, e: [0.2, 1.6], rate: 1.1 });
}, { rev: 0.25, reach: 20, prio: 1.5 });

shot('tile.crumble', (v) => {
  noise(v, { g: 0.8, e: [0.0005, 0.025], bp: 1900, q: 1.2 });
  scatter(v, 5, 0.02, 0.3, 1.2, (t) => noise(v, { t, g: v.r(0.3, 0.6), e: [0.0005, v.r(0.015, 0.03)], bp: v.r(1100, 3000), q: 1.5 }));
  noise(v, { k: 'pebble', g: 0.9, t: 0.03, e: [0.03, 0.9], rate: [1.3, 0.8] });
  tone(v, { f: [130, 55], g: 0.6, e: [0.003, 0.2] });
  scatter(v, 3, 0.25, 0.4, 1, (t) => tone(v, { t, f: [v.r(100, 160), 55], g: 0.4, e: [0.003, 0.12] }));
  noise(v, { k: 'pink', g: 0.25, t: 0.1, e: [0.15, 0.8], lp: 2200, hp: 500 });
}, { rev: 0.18, reach: 9 });

loop('boulder.roll', (v) => {
  // The lumps come from a slow tremolo: a stone is never quite round.
  noise(v, { k: 'brown', g: 1, lp: 320, trem: [0.75, 3.4], am: [0.4, 9], drive: 0.3, pk: 0.6 });
  tone(v, { f: 46, g: 0.12, trem: [0.8, 3.4], pk: 0.4 });
  noise(v, { k: 'pebble', g: 0.9, rate: 0.9, lp: 2500, pk: 0.8 });
  noise(v, { k: 'pink', g: 0.6, bp: 500, q: 1.2, am: [0.7, 13] });
}, { reach: 14, rev: 0.12 });

loop('pipe.sing', (v) => {
  // Wind across a bronze flue: breath noise that the pipe narrows into a note
  // and its overtones, wavering as the wind does.
  const f = noteToFreq(62);
  noise(v, { k: 'pink', g: 1.6, bp: f, q: 45, am: [0.5, 2.2], pk: 1 });
  noise(v, { g: 1.0, bp: f * 2, q: 55, am: [0.6, 3.1], pk: 1 });
  noise(v, { g: 0.6, bp: f * 3.01, q: 60, am: [0.7, 4.3], pk: 1 });
  tone(v, { f, g: 0.07, trem: [0.7, 0.37], vib: [0.003, 4.1], pk: 1 });
  noise(v, { k: 'pink', g: 0.14, bp: f * 1.5, q: 0.9, am: [0.6, 1.3], pk: 0.6 });
}, { reach: 12, rev: 0.3, pv: 0 });

shot('bird.flush', (v) => {
  // A flock breaking cover: a burst of wingbeats spreading out, a few alarm calls.
  const n = 22;
  for (let i = 0; i < n; i++) {
    const t = Math.pow(v.rng.next(), 1.6) * 1.2;
    noise(v, { t, k: 'pink', g: v.r(0.25, 0.6) * (1 - t * 0.5), e: [0.008, v.r(0.04, 0.07)], bp: v.r(700, 1800), q: 1.3, pan: v.r(-0.8, 0.8) });
  }
  scatter(v, 4, 0.05, 0.9, 1, (t) => {
    const f = v.r(2600, 3800);
    tone(v, { t, f: [f, f * 1.35, f * 0.9], g: 0.16, e: [0.004, v.r(0.07, 0.12)], pan: v.r(-0.6, 0.6) });
  });
  noise(v, { k: 'pink', g: 0.3, pts: [0, 0, 0.1, 1, 1.4, 0], bp: [900, 1600], q: 0.7 });
}, { rev: 0.2, reach: 10, pv: 1.5 });

shot('shrine.wake', (v) => {
  // A shrine answers: a low strike, then partials climbing out of it one by one.
  const f = noteToFreq(50);
  tone(v, { f: f * 0.5, g: 0.22, pts: [0, 0, 0.4, 1, 2.6, 0] });
  modal(v, { f, g: 0.5, parts: [[1, 1, 3.2], [1.5, 0.6, 2.6], [2.0, 0.5, 2.2]] });
  const climb = [2, 2.5, 3, 4, 4.5, 6];
  climb.forEach((r, i) => {
    modal(v, { t: 0.25 + i * 0.22, f: f * r, g: 0.24, a: 0.12, parts: [[1, 1, 2.0], [2.01, 0.3, 1.2]], pan: (i % 2 ? 1 : -1) * 0.4 });
  });
  noise(v, { k: 'pink', g: 0.3, pts: [0, 0, 1.4, 1, 2.8, 0], bp: [300, 3200], q: 2.5 });
  noise(v, { g: 0.5, e: [0.0005, 0.02], bp: 1500, q: 0.8 });
}, { rev: 0.4, reach: 18, pv: 0, prio: 2 });

shot('lake.drain', (v) => {
  // The lake goes down its own throat: a roar that falls, a vortex that tightens.
  noise(v, { k: 'brown', g: 1.1, pts: [0, 0, 0.6, 1, 3.0, 0.7, 4.8, 0], lp: [900, 180], drive: 0.3, am: [0.4, 6] });
  noise(v, { k: 'pink', g: 1.5, pts: [0, 0, 0.5, 1, 3.2, 0.6, 4.6, 0], bp: [1600, 280], q: 1.6, trem: [0.6, 5.5] });
  noise(v, { k: 'gurgle', g: 0.7, pts: [0, 0, 0.8, 0.6, 3.6, 1, 4.7, 0], rate: [0.8, 2.6] });
  noise(v, { k: 'bubble', g: 0.4, pts: [0, 0, 0.5, 1, 4.4, 0], rate: [1.2, 0.6] });
  tone(v, { f: [58, 30], g: 0.3, pts: [0, 0, 0.8, 1, 4.0, 0.6, 4.8, 0] });
  // The last gulp.
  blip(v, 4.3, 190, 0.5, 0.12, 2.2);
  blip(v, 4.5, 140, 0.5, 0.16, 2.4);
  noise(v, { g: 0.2, pts: [0, 0, 1, 1, 4.2, 0], hp: 4000, am: [0.5, 5] });
}, { rev: 0.35, reach: 60, pv: 0.3, prio: 3 });
