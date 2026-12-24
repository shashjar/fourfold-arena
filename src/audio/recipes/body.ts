// Body sounds: footsteps per surface, movement, water, pain, death, respawn.
//
// Footsteps are quiet and short; what tells surfaces apart is where the energy
// sits (grass and sand are all top, dirt and mud are low and dull, rock and
// bronze have a hard click, wood is hollow) rather than how loud they are.

import { strikeBell } from '../bells';
import { noteToFreq } from '../scale';
import { blip, modal, noise, scatter, tone } from '../synth';
import { loop, shot } from '../registry';
import { bar, shimmer } from './common';

shot('foot.grass', (v) => {
  noise(v, { k: 'pink', g: 1.0, e: [0.006, 0.11], bp: [2400, 1500], q: 0.9 });
  noise(v, { g: 0.08, t: 0.01, e: [0.01, 0.09], hp: 3500, lp: 9000 });
  tone(v, { f: [110, 70], g: 0.12, e: [0.003, 0.06] });
});

shot('foot.dirt', (v) => {
  tone(v, { f: [130, 65], g: 0.3, e: [0.002, 0.08] });
  noise(v, { k: 'brown', g: 0.9, e: [0.002, 0.08], lp: 1400 });
  noise(v, { k: 'pebble', g: 0.6, t: 0.005, e: [0.003, 0.09], rate: 1.3 });
});

shot('foot.rock', (v) => {
  noise(v, { g: 0.5, e: [0.0005, 0.02], bp: 2500, q: 1.6 });
  tone(v, { f: [210, 150], g: 0.2, e: [0.001, 0.05] });
  noise(v, { k: 'pebble', g: 1.0, t: 0.004, e: [0.002, 0.13], rate: 1.5, hp: 1000 });
  noise(v, { k: 'pink', g: 0.6, e: [0.002, 0.09], bp: 1500, q: 0.8 });
});

shot('foot.sand', (v) => {
  noise(v, { g: 0.6, e: [0.02, 0.14], hp: 1500, lp: [7000, 3000] });
  noise(v, { k: 'pink', g: 0.3, e: [0.015, 0.1], bp: 900, q: 0.7 });
});

shot('foot.wood', (v) => {
  noise(v, { g: 0.4, e: [0.0005, 0.012], lp: 3500 });
  modal(v, { f: v.r(170, 210), g: 0.7, parts: [[1, 1, 0.09], [2.3, 0.5, 0.06], [3.7, 0.25, 0.04]] });
  tone(v, { f: [120, 80], g: 0.3, e: [0.002, 0.07] });
});

shot('foot.water', (v) => {
  noise(v, { k: 'pink', g: 0.7, e: [0.004, 0.14], bp: [1700, 800], q: 1.1 });
  noise(v, { g: 0.2, t: 0.01, e: [0.01, 0.12], hp: 4000 });
  blip(v, 0.02, v.r(500, 900), 0.3, 0.035);
  blip(v, v.r(0.05, 0.09), v.r(900, 1500), 0.2, 0.03);
});

shot('foot.snow', (v) => {
  noise(v, { k: 'crackle', g: 1.2, e: [0.006, 0.13], bp: [2600, 3800], q: 0.8, rate: 1.8 });
  noise(v, { g: 0.5, e: [0.01, 0.1], bp: [3000, 4500], q: 2 });
  tone(v, { f: [100, 70], g: 0.08, e: [0.004, 0.07] });
});

shot('foot.bronze', (v) => {
  noise(v, { g: 0.5, e: [0.0005, 0.01], hp: 2000 });
  modal(v, { f: v.r(560, 680), g: 0.5, parts: [[1, 1, 0.3], [2.41, 0.6, 0.22], [3.87, 0.4, 0.15], [5.6, 0.2, 0.09]] });
  tone(v, { f: [170, 110], g: 0.3, e: [0.001, 0.05] });
});

shot('foot.mud', (v) => {
  noise(v, { k: 'pink', g: 0.7, e: [0.01, 0.13], bp: [280, 700], q: 3 });
  tone(v, { f: [90, 60], g: 0.5, e: [0.004, 0.08] });
  blip(v, 0.06, v.r(260, 420), 0.35, 0.05, 1.8);
  noise(v, { k: 'gurgle', g: 0.25, t: 0.02, e: [0.01, 0.12], rate: 2.2 });
});

shot('jump', (v) => {
  noise(v, { k: 'pink', g: 1.0, e: [0.02, 0.2], bp: [350, 1100], q: 1.1 });
  noise(v, { g: 0.12, e: [0.005, 0.07], hp: 3000, lp: 9000 });
  tone(v, { f: [90, 140], g: 0.1, e: [0.01, 0.1] });
}, { pv: 1.2, rev: 0.06 });

shot('land.soft', (v) => {
  tone(v, { f: [120, 58], g: 0.4, e: [0.003, 0.14] });
  noise(v, { k: 'brown', g: 0.9, e: [0.003, 0.13], lp: 1200 });
  noise(v, { k: 'pink', g: 0.7, e: [0.006, 0.14], bp: 1800, q: 0.8 });
}, { pv: 1.2, rev: 0.08 });

shot('land.hard', (v) => {
  noise(v, { g: 0.7, e: [0.0005, 0.03], lp: [5000, 1200] });
  tone(v, { f: [140, 42], g: 0.7, e: [0.002, 0.28], drive: 0.3 });
  noise(v, { k: 'brown', g: 1.0, e: [0.003, 0.22], lp: [1800, 450] });
  noise(v, { k: 'pebble', g: 0.7, t: 0.03, e: [0.01, 0.35] });
}, { pv: 1, rev: 0.14, reach: 8 });

shot('dash', (v) => {
  noise(v, { k: 'pink', g: 0.8, e: [0.015, 0.26], bp: [500, 2600, 800], fs: 0.35, q: 1.3 });
  noise(v, { g: 0.3, e: [0.01, 0.2], bp: [2000, 6000, 2500], q: 4 });
  tone(v, { f: [150, 60], g: 0.35, e: [0.002, 0.08] });
}, { pv: 1 });

loop('slide', (v) => {
  noise(v, { k: 'pink', g: 0.9, bp: 1300, q: 0.9, am: [0.6, 26] });
  noise(v, { k: 'pebble', g: 0.6, rate: 1.4, hp: 800 });
  noise(v, { k: 'brown', g: 0.2, lp: 350, am: [0.4, 12] });
});

loop('glide', (v) => {
  noise(v, { k: 'pink', g: 0.6, bp: 650, q: 0.8, wob: [300, 0.4], am: [0.35, 5], pk: 0.9 });
  noise(v, { g: 0.12, bp: 2300, q: 10, wob: [200, 0.7], pk: 1 });
  noise(v, { g: 0.08, hp: 5000, am: [0.6, 11], pk: 0.5 });
});

shot('swim', (v) => {
  noise(v, { k: 'pink', g: 0.7, pts: [0, 0, 0.12, 1, 0.3, 0.4, 0.5, 0], bp: [400, 1100, 500], q: 1.4 });
  noise(v, { k: 'bubble', g: 0.5, t: 0.08, e: [0.04, 0.4] });
  noise(v, { g: 0.15, t: 0.1, e: [0.05, 0.3], hp: 4000 });
}, { pv: 1.5 });

shot('splash.small', (v) => {
  noise(v, { g: 0.6, e: [0.002, 0.08], lp: [6000, 1200] });
  noise(v, { k: 'pink', g: 0.7, e: [0.005, 0.3], bp: [1500, 600], q: 1 });
  tone(v, { f: [330, 150], g: 0.4, e: [0.003, 0.1] });
  scatter(v, 5, 0.05, 0.3, 1, (t) => blip(v, t, v.r(600, 2000), 0.2, v.r(0.02, 0.04)));
}, { pv: 1.4 });

shot('splash.big', (v) => {
  tone(v, { f: [120, 45], g: 0.9, e: [0.004, 0.3] });
  noise(v, { g: 0.8, e: [0.002, 0.14], lp: [9000, 1500] });
  noise(v, { k: 'pink', g: 1, e: [0.01, 0.7], bp: [1100, 400], q: 0.8 });
  noise(v, { g: 0.35, t: 0.1, pts: [0, 0, 0.15, 1, 0.9, 0], hp: 3500 });
  noise(v, { k: 'bubble', g: 0.6, t: 0.1, e: [0.05, 0.9], rate: 0.85 });
}, { pv: 1, rev: 0.2, reach: 10 });

shot('hurt.light', (v) => {
  noise(v, { g: 0.6, e: [0.0005, 0.03], lp: [3500, 1200] });
  tone(v, { f: [180, 85], g: 0.9, e: [0.002, 0.11] });
  noise(v, { k: 'pink', g: 0.4, e: [0.003, 0.09], bp: 900, q: 1 });
}, { pv: 1, bus: 'ui', rev: 0.05 });

shot('hurt.heavy', (v) => {
  noise(v, { g: 0.8, e: [0.0005, 0.04], lp: [4000, 900] });
  tone(v, { f: [130, 42], g: 1.2, e: [0.002, 0.3], drive: 0.5 });
  noise(v, { k: 'brown', g: 0.7, e: [0.003, 0.2], lp: 700, drive: 0.4 });
  // The world sags for a moment.
  tone(v, { f: [230, 105], g: 0.22, e: [0.02, 0.45], lp: 600 });
}, { pv: 0.8, bus: 'ui', rev: 0.08 });

shot('death', (v) => {
  // A Caller falls: a cracked bell is struck once and choked, over a low fall.
  strikeBell(v, noteToFreq(50), 'shrine', true, 0.9);
  tone(v, { f: [100, 28], g: 1.0, e: [0.004, 0.9], drive: 0.4 });
  noise(v, { k: 'brown', g: 0.7, e: [0.01, 0.8], lp: [900, 120] });
  tone(v, { w: 'triangle', f: [noteToFreq(62), noteToFreq(50)], g: 0.25, pts: [0, 0, 0.05, 1, 1.0, 0.4, 1.6, 0], lp: 900 });
  noise(v, { k: 'pink', g: 0.25, t: 0.2, pts: [0, 0, 0.5, 1, 1.3, 0], bp: [1200, 300], q: 1.2 });
}, { pv: 0.3, rev: 0.35, reach: 12, prio: 2.5 });

shot('respawn', (v) => {
  // The breath comes back: a rising swell, then three bars climbing the open mode.
  noise(v, { k: 'pink', g: 0.5, pts: [0, 0, 0.55, 1, 0.75, 0], bp: [300, 2400], q: 1.6 });
  tone(v, { f: [73, 147], g: 0.3, pts: [0, 0, 0.5, 1, 0.75, 0] });
  bar(v, 0.5, 62, 0.4, 1.0);
  bar(v, 0.62, 69, 0.4, 1.0);
  bar(v, 0.74, 74, 0.5, 1.6);
  shimmer(v, 0.74, 74, 0.08, 1.2);
}, { pv: 0, rev: 0.3, reach: 10, prio: 2 });

shot('breath.empty', (v) => {
  // Out of breath: two dry, falling puffs and a dull knock. Reads as "no".
  noise(v, { k: 'pink', g: 0.7, e: [0.02, 0.16], bp: [1500, 800], q: 1.5 });
  noise(v, { k: 'pink', g: 0.5, t: 0.17, e: [0.02, 0.2], bp: [1100, 500], q: 1.5 });
  tone(v, { f: [150, 100], g: 0.3, e: [0.003, 0.07] });
}, { pv: 0.6, bus: 'ui', rev: 0.03 });
