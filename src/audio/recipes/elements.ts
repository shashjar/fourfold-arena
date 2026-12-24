// Element sounds: eight elements, eleven events each.
//
// Every recipe is layered the same way — a transient that says "now", a body
// that says what it is, a tail that says where it went — but each element has
// its own vocabulary:
//   fire       crackle texture, fluttering roar, low pressure
//   water      round band-passed slosh, chirping bubbles, soft spray hiss
//   ice        high glassy pings, squeaks, brittle tinkle
//   earth      sub thump, grinding brown rumble, rock cracks and pebbles
//   air        clean resonant whips and whistles, dry pressure pops
//   lightning  snap, ragged buzz, tearing crack, rolling tail
//   steam      smooth high hiss, mid gush, boiling
//   neutral    plain force: dry swish, knock, a little bronze hum

import { blip, modal, noise, ping, scatter, tone, type V } from '../synth';
import { loop, shot } from '../registry';

// ----------------------------------------------------------------------------
// Fire
// ----------------------------------------------------------------------------

shot('fire.cast.light', (v) => {
  noise(v, { g: 0.5, e: [0.001, 0.03], hp: 3000 });
  noise(v, { k: 'pink', g: 0.9, e: [0.012, 0.34], bp: [500, 2600, 900], q: 0.9, am: [0.5, 38] });
  noise(v, { k: 'crackle', g: 0.7, t: 0.03, e: [0.01, 0.4], hp: 1800 });
  tone(v, { f: [150, 70], g: 0.35, e: [0.004, 0.14] });
});

shot('fire.cast.heavy', (v) => {
  noise(v, { g: 0.5, e: [0.001, 0.05], hp: 2500 });
  noise(v, { k: 'brown', g: 0.5, e: [0.03, 0.9], lp: [500, 2400, 400], am: [0.65, 30], drive: 0.4 });
  noise(v, { k: 'pink', g: 2.0, e: [0.02, 0.6], bp: [700, 3200, 1200], q: 0.8, am: [0.5, 45] });
  tone(v, { f: [110, 42], g: 0.25, e: [0.006, 0.5] });
  noise(v, { k: 'crackle', g: 0.8, t: 0.08, e: [0.02, 1.0], hp: 1500, rate: 0.9 });
});

loop('fire.charge', (v) => {
  noise(v, { k: 'pink', g: 0.5, bp: 520, q: 1.4, am: [0.6, 22], pk: 1 });
  noise(v, { k: 'crackle', g: 0.45, hp: 2000 });
  tone(v, { w: 'sawtooth', f: 92, g: 0.12, lp: 700, pk: 1 });
  noise(v, { g: 0.12, bp: 3200, q: 3, am: [0.4, 60], pk: 1.2 });
});

loop('fire.travel', (v) => {
  noise(v, { k: 'pink', g: 0.9, bp: 900, q: 1.1, am: [0.75, 48] });
  noise(v, { k: 'brown', g: 0.14, lp: 300, am: [0.5, 17] });
  noise(v, { k: 'crackle', g: 0.5, hp: 2500, rate: 1.2 });
});

shot('fire.impact.light', (v) => {
  noise(v, { g: 0.7, e: [0.001, 0.05], lp: [6000, 900] });
  tone(v, { f: [170, 62], g: 0.4, e: [0.002, 0.12] });
  noise(v, { k: 'pink', g: 1.0, e: [0.005, 0.26], bp: [2200, 600], q: 0.8, am: [0.5, 40] });
  noise(v, { k: 'crackle', g: 0.9, t: 0.02, e: [0.005, 0.34], hp: 2200, rate: 1.3 });
});

shot('fire.impact.heavy', (v) => {
  noise(v, { g: 0.8, e: [0.001, 0.07], lp: [9000, 1200] });
  tone(v, { f: [120, 38], g: 0.24, e: [0.003, 0.42], drive: 0.5 });
  noise(v, { k: 'brown', g: 0.4, e: [0.006, 0.6], lp: [2800, 300], am: [0.5, 28] });
  noise(v, { k: 'crackle', g: 1.4, t: 0.04, e: [0.01, 0.85], hp: 1600 });
  noise(v, { k: 'pink', g: 1.8, t: 0.02, e: [0.05, 0.6], bp: [2000, 700], q: 0.8, am: [0.5, 36] });
});

shot('fire.explode', (v) => {
  noise(v, { g: 1, e: [0.0005, 0.035] });
  tone(v, { f: [95, 28], g: 0.55, e: [0.004, 1.0], drive: 0.6 });
  noise(v, { k: 'brown', g: 1.1, e: [0.01, 1.5], lp: [5000, 220], drive: 0.5, am: [0.4, 22] });
  noise(v, { k: 'pink', g: 1.3, e: [0.02, 1.0], bp: [2400, 600], q: 0.7, am: [0.4, 30] });
  noise(v, { k: 'crackle', g: 1.0, t: 0.1, e: [0.05, 2.0], hp: 1400, rate: 0.85, pan: v.r(-0.4, 0.4) });
  noise(v, { k: 'brown', g: 0.3, t: 0.2, e: [0.3, 1.6], lp: 200 });
});

shot('fire.construct.rise', (v) => {
  noise(v, { k: 'pink', g: 1.6, pts: [0, 0, 0.45, 0.8, 0.6, 1, 0.75, 0.5, 1.25, 0], bp: [220, 2000], ft: 0.6, q: 1, am: [0.55, 34] });
  tone(v, { f: [60, 130], g: 0.12, pts: [0, 0, 0.5, 0.8, 0.62, 1, 0.9, 0] });
  noise(v, { g: 0.5, t: 0.58, e: [0.002, 0.08], hp: 2000 });
  tone(v, { t: 0.58, f: [130, 50], g: 0.3, e: [0.004, 0.3] });
  noise(v, { k: 'crackle', g: 1.0, t: 0.3, e: [0.3, 0.9], hp: 1700 });
});

shot('fire.construct.break', (v) => {
  noise(v, { k: 'pink', g: 1.5, e: [0.01, 0.5], bp: [2200, 300], q: 0.9, am: [0.4, 30] });
  noise(v, { g: 0.2, t: 0.05, e: [0.03, 0.6], hp: [3000, 5000], lp: 10000 });
  tone(v, { f: [110, 45], g: 0.25, e: [0.005, 0.22] });
  noise(v, { k: 'crackle', g: 0.5, t: 0.02, e: [0.005, 0.5], hp: 2000, rate: 1.4 });
});

loop('fire.zone', (v) => {
  noise(v, { k: 'crackle', g: 0.8, hp: 1500, rate: 0.9 });
  noise(v, { k: 'crackle', g: 0.5, hp: 3000, rate: 1.37, pan: 0.5 });
  noise(v, { k: 'brown', g: 0.12, lp: 420, am: [0.6, 14] });
  noise(v, { k: 'pink', g: 0.5, bp: 1100, q: 0.8, am: [0.7, 31], pan: -0.4 });
});

shot('fire.ult', (v) => {
  // The breath in: a narrowing, rising draw of air toward the caster.
  noise(v, { k: 'pink', g: 0.7, pts: [0, 0, 0.8, 0.9, 0.9, 0], bp: [300, 3600], q: 2.2, am: [0.4, 50] });
  tone(v, { w: 'sawtooth', f: [55, 220], g: 0.25, pts: [0, 0, 0.85, 1, 0.9, 0], lp: [300, 2400] });
  // The detonation.
  noise(v, { t: 0.9, g: 1, e: [0.0005, 0.05] });
  tone(v, { t: 0.9, f: [110, 24], g: 0.65, e: [0.004, 1.6], drive: 0.7 });
  noise(v, { t: 0.9, k: 'brown', g: 1.2, e: [0.01, 2.4], lp: [7000, 200], drive: 0.6, am: [0.5, 20] });
  // A screaming jet, then the roar and the embers.
  noise(v, { t: 0.95, g: 0.5, e: [0.05, 1.4], bp: [4200, 1300], q: 9 });
  noise(v, { t: 1.0, k: 'pink', g: 1.2, e: [0.1, 1.8], bp: [1800, 500], q: 0.8, am: [0.7, 36] });
  noise(v, { t: 1.1, k: 'crackle', g: 0.8, e: [0.1, 2.5], hp: 1300, rate: 0.8, pan: v.r(-0.5, 0.5) });
});

// ----------------------------------------------------------------------------
// Water
// ----------------------------------------------------------------------------

shot('water.cast.light', (v) => {
  noise(v, { k: 'pink', g: 0.8, e: [0.02, 0.36], bp: [450, 1500, 650], q: 1.6 });
  noise(v, { g: 0.22, t: 0.02, e: [0.03, 0.3], hp: 5000 });
  tone(v, { f: [240, 130], g: 0.45, e: [0.005, 0.16] });
  scatter(v, 6, 0.03, 0.3, 1, (t) => blip(v, t, v.r(500, 1600), 0.25, v.r(0.02, 0.05)));
});

shot('water.cast.heavy', (v) => {
  noise(v, { g: 0.4, e: [0.002, 0.09], lp: [5000, 1200], hp: 300 });
  noise(v, { k: 'brown', g: 0.3, e: [0.04, 0.9], lp: [300, 900, 350] });
  noise(v, { k: 'pink', g: 1.5, e: [0.03, 0.7], bp: [350, 1300, 500], q: 1.3 });
  noise(v, { g: 0.2, t: 0.06, e: [0.08, 0.8], hp: 3500, lp: 9000 });
  tone(v, { f: [95, 60], g: 0.12, pts: [0, 0, 0.06, 1, 0.5, 0] });
  noise(v, { k: 'bubble', g: 0.6, t: 0.05, e: [0.05, 0.8], rate: 0.8 });
});

loop('water.charge', (v) => {
  noise(v, { k: 'pink', g: 0.6, bp: 600, q: 2.2, wob: [700, 1.6], pk: 0.8 });
  noise(v, { k: 'bubble', g: 0.5, pk: 0.6 });
  tone(v, { f: 110, g: 0.2, trem: [0.5, 2.6], pk: 0.5 });
  noise(v, { g: 0.06, hp: 5000, am: [0.6, 8] });
});

loop('water.travel', (v) => {
  noise(v, { k: 'pink', g: 0.9, bp: 750, q: 1.8, wob: [500, 7.5], am: [0.4, 12] });
  noise(v, { k: 'bubble', g: 0.3, rate: 1.0, lp: 3500 });
  noise(v, { g: 0.03, hp: 4000, lp: 9000, am: [0.6, 20] });
});

shot('water.impact.light', (v) => {
  noise(v, { g: 0.6, e: [0.001, 0.07], lp: [5000, 800] });
  tone(v, { f: [420, 170], g: 0.5, e: [0.003, 0.1] });
  noise(v, { k: 'pink', g: 0.5, e: [0.004, 0.22], bp: [1400, 600], q: 1.2 });
  scatter(v, 5, 0.06, 0.3, 1, (t) => blip(v, t, v.r(600, 1900), 0.2, v.r(0.02, 0.04)));
});

shot('water.impact.heavy', (v) => {
  tone(v, { f: [130, 48], g: 0.5, e: [0.004, 0.3] });
  noise(v, { g: 0.7, e: [0.002, 0.12], lp: [8000, 1000] });
  noise(v, { k: 'pink', g: 1.3, e: [0.01, 0.6], bp: [1000, 400], q: 0.8 });
  noise(v, { g: 0.3, t: 0.08, e: [0.08, 0.8], hp: 3500 });
  noise(v, { k: 'bubble', g: 0.5, t: 0.1, e: [0.05, 0.7] });
});

shot('water.explode', (v) => {
  noise(v, { g: 0.8, e: [0.001, 0.06], lp: 9000 });
  tone(v, { f: [100, 32], g: 0.65, e: [0.005, 0.8], drive: 0.3 });
  noise(v, { k: 'pink', g: 1.4, e: [0.015, 1.3], lp: [7000, 500], hp: 120 });
  noise(v, { g: 0.4, t: 0.25, pts: [0, 0, 0.3, 1, 1.9, 0], hp: [3000, 5000] });
  noise(v, { k: 'bubble', g: 0.6, t: 0.2, e: [0.1, 1.6], rate: 0.9 });
  noise(v, { k: 'rain', g: 0.5, t: 0.6, pts: [0, 0, 0.3, 1, 1.6, 0], hp: 2000, pan: v.r(-0.4, 0.4) });
});

shot('water.construct.rise', (v) => {
  noise(v, { k: 'pink', g: 1.6, pts: [0, 0, 0.6, 1, 0.85, 0.6, 1.2, 0], bp: [220, 1300], ft: 0.7, q: 1.5 });
  noise(v, { k: 'bubble', g: 0.8, pts: [0, 0, 0.5, 1, 1.1, 0], rate: [0.6, 1.6] });
  noise(v, { g: 0.15, t: 0.4, e: [0.2, 0.7], hp: 4000, lp: 9000 });
  tone(v, { f: [70, 120], g: 0.1, pts: [0, 0, 0.6, 1, 1.0, 0] });
});

shot('water.construct.break', (v) => {
  noise(v, { g: 0.6, e: [0.003, 0.4], lp: [6000, 1500], hp: 600 });
  tone(v, { f: [140, 50], g: 0.6, e: [0.004, 0.3] });
  noise(v, { k: 'pink', g: 1, e: [0.02, 0.8], bp: [1500, 260], q: 1.1 });
  noise(v, { k: 'bubble', g: 0.5, t: 0.2, e: [0.05, 0.9], rate: 0.75 });
  scatter(v, 6, 0.5, 0.6, 1, (t) => blip(v, t, v.r(700, 2200), 0.18, v.r(0.02, 0.04)));
});

loop('water.zone', (v) => {
  noise(v, { k: 'pink', g: 0.45, bp: 480, q: 1.2, wob: [400, 0.35], am: [0.5, 1.2] });
  noise(v, { k: 'bubble', g: 0.45, rate: 0.85 });
  noise(v, { g: 0.07, hp: 4500, am: [0.7, 3] });
});

shot('water.ult', (v) => {
  // The swell gathers…
  noise(v, { k: 'brown', g: 1.0, pts: [0, 0, 1.5, 0.8, 1.7, 1, 2.6, 0.5, 4, 0], lp: [200, 1400], ft: 1.7, drive: 0.3 });
  noise(v, { k: 'pink', g: 0.8, pts: [0, 0, 1.5, 0.6, 1.7, 1, 2.4, 0.4, 3.8, 0], bp: [300, 1800, 600], ft: 3.5, fs: 0.45, q: 0.8 });
  tone(v, { f: [45, 80], g: 0.25, pts: [0, 0, 1.6, 1, 1.75, 0] });
  // …and breaks.
  tone(v, { t: 1.7, f: [110, 30], g: 0.7, e: [0.005, 1.0], drive: 0.4 });
  noise(v, { t: 1.7, g: 0.8, e: [0.004, 0.5], lp: [10000, 2000] });
  noise(v, { t: 1.8, g: 0.4, pts: [0, 0, 0.3, 1, 2.2, 0], hp: 3500 });
  noise(v, { t: 1.75, k: 'bubble', g: 0.6, e: [0.1, 2.0], rate: 0.7 });
});

// ----------------------------------------------------------------------------
// Ice
// ----------------------------------------------------------------------------

shot('ice.cast.light', (v) => {
  noise(v, { g: 0.5, e: [0.001, 0.02], hp: 5000 });
  noise(v, { k: 'pink', g: 0.4, e: [0.01, 0.2], bp: [2500, 6000], q: 2 });
  ping(v, 0, v.r(3200, 4200), 0.5, 0.3);
  ping(v, 0.03, v.r(5200, 6800), 0.3, 0.2);
  noise(v, { k: 'glass', g: 0.5, t: 0.02, e: [0.01, 0.3], rate: 1.2 });
});

shot('ice.cast.heavy', (v) => {
  noise(v, { g: 0.7, e: [0.001, 0.04], hp: 3000 });
  tone(v, { f: [160, 70], g: 0.6, e: [0.003, 0.2] });
  noise(v, { k: 'pink', g: 0.7, e: [0.03, 0.7], bp: [1500, 5200, 2500], q: 1.5 });
  tone(v, { f: [2800, 1500], fm: [2.7, 1.2, 0.1], g: 0.25, e: [0.01, 0.45] });
  noise(v, { k: 'glass', g: 1.0, t: 0.05, e: [0.02, 1.0], rate: 0.9 });
  ping(v, 0, 2100, 0.4, 0.5);
});

loop('ice.charge', (v) => {
  noise(v, { k: 'glass', g: 0.5, rate: 0.8 });
  noise(v, { k: 'crackle', g: 0.3, hp: 5000, rate: 1.6 });
  tone(v, { f: 1900, g: 0.08, fm: [1.41, 0.4], trem: [0.6, 7] });
  noise(v, { g: 0.12, bp: 6500, q: 6, am: [0.5, 9], pk: 0.8 });
});

loop('ice.travel', (v) => {
  noise(v, { g: 0.25, bp: 5200, q: 4, am: [0.5, 25] });
  noise(v, { k: 'glass', g: 0.3, rate: 1.5 });
  tone(v, { f: 3100, g: 0.05, trem: [0.8, 13] });
});

shot('ice.impact.light', (v) => {
  noise(v, { g: 0.7, e: [0.0005, 0.025], hp: 2500 });
  ping(v, 0, v.r(2600, 3400), 0.6, 0.18);
  ping(v, 0.012, v.r(4300, 5600), 0.4, 0.12);
  tone(v, { f: [260, 150], g: 0.3, e: [0.002, 0.07] });
  noise(v, { k: 'glass', g: 0.6, t: 0.01, e: [0.005, 0.3], rate: 1.4 });
});

shot('ice.impact.heavy', (v) => {
  noise(v, { g: 0.9, e: [0.0005, 0.05], hp: 1500 });
  tone(v, { f: [150, 55], g: 0.8, e: [0.003, 0.28] });
  scatter(v, 7, 0, 0.25, 1.5, (t) => ping(v, t, v.r(1800, 7000), v.r(0.2, 0.5), v.r(0.1, 0.3)));
  noise(v, { k: 'glass', g: 0.8, t: 0.02, e: [0.01, 0.8] });
  noise(v, { k: 'pink', g: 0.4, e: [0.004, 0.25], bp: [3000, 1200], q: 1 });
});

shot('ice.explode', (v) => {
  noise(v, { g: 0.7, e: [0.0005, 0.06], hp: 1000 });
  tone(v, { f: [120, 40], g: 0.9, e: [0.004, 0.6], drive: 0.3 });
  scatter(v, 14, 0, 0.8, 2, (t) => ping(v, t, v.r(1500, 8500), v.r(0.15, 0.45), v.r(0.12, 0.6)));
  noise(v, { k: 'glass', g: 1.3, e: [0.02, 2.2], rate: [1.3, 0.8] });
  noise(v, { k: 'pink', g: 0.6, e: [0.005, 0.7], hp: 1800, lp: [9000, 3000] });
  noise(v, { k: 'pebble', g: 0.6, t: 0.15, e: [0.05, 1.6], rate: 1.6, hp: 1500, pan: v.r(-0.5, 0.5) });
});

shot('ice.construct.rise', (v) => {
  noise(v, { k: 'crackle', g: 0.7, pts: [0, 0, 0.3, 1, 0.9, 0.7, 1.1, 0], hp: [2500, 5000], rate: [0.8, 1.8] });
  tone(v, { f: [700, 1900], g: 0.2, fm: [3.1, 2, 0.5], pts: [0, 0, 0.1, 1, 0.7, 0.6, 0.85, 0], vib: [0.03, 31] });
  noise(v, { k: 'glass', g: 0.5, pts: [0, 0, 0.6, 1, 1.1, 0], rate: [0.7, 1.5] });
  tone(v, { f: [70, 95], g: 0.12, pts: [0, 0, 0.5, 1, 0.9, 0] });
  ping(v, 0.85, v.r(2300, 2900), 0.5, 0.35);
  noise(v, { t: 0.85, g: 0.4, e: [0.001, 0.03], hp: 3000 });
});

shot('ice.construct.break', (v) => {
  noise(v, { g: 0.9, e: [0.0005, 0.04], hp: 1200 });
  tone(v, { f: [190, 60], g: 0.7, e: [0.003, 0.25] });
  scatter(v, 10, 0.02, 0.5, 1.6, (t) => ping(v, t, v.r(1600, 7500), v.r(0.15, 0.45), v.r(0.08, 0.3)));
  noise(v, { k: 'glass', g: 0.9, e: [0.01, 1.1], rate: [1.2, 0.7] });
  noise(v, { k: 'pebble', g: 0.5, t: 0.1, e: [0.03, 0.9], rate: 1.8, hp: 1200 });
});

loop('ice.zone', (v) => {
  noise(v, { g: 0.16, bp: 7000, q: 3, am: [0.6, 5] });
  noise(v, { k: 'glass', g: 0.5, rate: 0.6 });
  tone(v, { f: 2350, g: 0.03, trem: [0.9, 0.7] });
  tone(v, { f: 3520, g: 0.02, trem: [0.9, 1.1] });
  noise(v, { k: 'brown', g: 0.04, lp: 200, am: [0.4, 3] });
});

shot('ice.ult', (v) => {
  // Frost racing outward…
  noise(v, { k: 'crackle', g: 0.7, pts: [0, 0, 0.9, 1, 1.0, 0], hp: [2000, 7000], rate: [0.7, 2.2] });
  tone(v, { f: [900, 3600], g: 0.18, fm: [2.3, 1.5, 0.3], pts: [0, 0, 0.9, 1, 1.0, 0] });
  noise(v, { k: 'pink', g: 0.5, pts: [0, 0, 0.95, 1, 1.0, 0], bp: [800, 6000], q: 2 });
  // …the world cracks…
  noise(v, { t: 1, g: 1, e: [0.0005, 0.08], hp: 800 });
  tone(v, { t: 1, f: [140, 32], g: 1.1, e: [0.004, 0.9], drive: 0.4 });
  // …and rings as it falls apart.
  scatter(v, 16, 1.0, 1.2, 1.8, (t) => ping(v, t, v.r(1200, 9000), v.r(0.15, 0.4), v.r(0.15, 0.7)));
  noise(v, { t: 1.02, k: 'glass', g: 0.9, e: [0.02, 2.4], rate: [1.4, 0.7] });
  modal(v, { t: 1.0, f: 1480, g: 0.25, parts: [[1, 1, 2.2], [1.51, 0.6, 1.6], [2.27, 0.4, 1.1], [3.4, 0.2, 0.7]] });
});

// ----------------------------------------------------------------------------
// Earth
// ----------------------------------------------------------------------------

const rockCrack = (v: V, t: number, g: number, f: number): void => {
  noise(v, { t, g, e: [0.0005, v.r(0.015, 0.035)], bp: f, q: v.r(0.8, 2) });
};

shot('earth.cast.light', (v) => {
  tone(v, { f: [120, 55], g: 0.38, e: [0.003, 0.18] });
  noise(v, { k: 'brown', g: 0.9, e: [0.005, 0.25], lp: [1900, 450] });
  rockCrack(v, 0, 0.6, 1800);
  noise(v, { k: 'pebble', g: 0.9, t: 0.03, e: [0.01, 0.35] });
});

shot('earth.cast.heavy', (v) => {
  tone(v, { f: [90, 36], g: 0.6, e: [0.004, 0.5], drive: 0.4 });
  noise(v, { k: 'brown', g: 1, e: [0.02, 0.8], lp: [1100, 280], am: [0.5, 18], drive: 0.3 });
  noise(v, { k: 'pink', g: 0.7, e: [0.02, 0.6], bp: [500, 280], q: 1 });
  rockCrack(v, 0, 0.6, 1400);
  rockCrack(v, 0.07, 0.4, 2300);
  noise(v, { k: 'pebble', g: 1.1, t: 0.05, e: [0.02, 0.8], rate: 0.8 });
});

loop('earth.charge', (v) => {
  noise(v, { k: 'brown', g: 0.8, lp: 280, am: [0.6, 11], pk: 0.8 });
  noise(v, { k: 'pebble', g: 0.8, rate: 0.7, pk: 0.6 });
  tone(v, { f: 44, g: 0.1, trem: [0.4, 5.5], pk: 0.5 });
  noise(v, { k: 'pink', g: 0.7, bp: 420, q: 2, am: [0.7, 16], pk: 0.9 });
});

loop('earth.travel', (v) => {
  noise(v, { k: 'brown', g: 0.7, lp: 260, am: [0.5, 9] });
  noise(v, { k: 'pink', g: 0.3, bp: 520, q: 1, am: [0.5, 14] });
  noise(v, { k: 'pebble', g: 0.2, rate: 1.1, hp: 1000 });
});

shot('earth.impact.light', (v) => {
  rockCrack(v, 0, 0.7, 2000);
  tone(v, { f: [150, 60], g: 0.9, e: [0.002, 0.16] });
  noise(v, { k: 'brown', g: 0.6, e: [0.003, 0.18], lp: 700 });
  noise(v, { k: 'pebble', g: 0.6, t: 0.02, e: [0.005, 0.35], rate: 1.2 });
});

shot('earth.impact.heavy', (v) => {
  rockCrack(v, 0, 0.9, 1500);
  tone(v, { f: [110, 34], g: 0.65, e: [0.003, 0.5], drive: 0.5 });
  noise(v, { k: 'brown', g: 1, e: [0.005, 0.5], lp: [1800, 320], drive: 0.3 });
  noise(v, { k: 'pebble', g: 1.2, t: 0.03, e: [0.01, 0.9], rate: 0.9 });
  noise(v, { k: 'pink', g: 0.7, t: 0.02, e: [0.03, 0.7], lp: 1500, hp: 250 });
});

shot('earth.explode', (v) => {
  noise(v, { g: 1, e: [0.0005, 0.04], bp: 1500, q: 0.5 });
  tone(v, { f: [85, 24], g: 0.7, e: [0.004, 1.1], drive: 0.6 });
  noise(v, { k: 'brown', g: 1.2, e: [0.01, 1.3], lp: [3000, 260], drive: 0.5, am: [0.4, 15] });
  scatter(v, 5, 0.02, 0.25, 1, (t) => rockCrack(v, t, v.r(0.3, 0.6), v.r(1200, 3000)));
  noise(v, { k: 'pebble', g: 1.3, t: 0.08, e: [0.05, 1.9], rate: [1.1, 0.7], pan: v.r(-0.4, 0.4) });
  noise(v, { k: 'pink', g: 0.8, t: 0.05, e: [0.1, 1.5], lp: 1200, hp: 250 });
});

shot('earth.construct.rise', (v) => {
  noise(v, { k: 'brown', g: 1, pts: [0, 0, 0.15, 1, 0.9, 0.8, 1.05, 0], lp: [220, 480], am: [0.6, 13], drive: 0.4 });
  noise(v, { k: 'pebble', g: 0.6, pts: [0, 0, 0.2, 1, 0.9, 0.6, 1.2, 0], rate: 0.8 });
  tone(v, { f: [38, 62], g: 0.6, pts: [0, 0, 0.3, 1, 0.95, 0.7, 1.05, 0] });
  // It locks into place.
  tone(v, { t: 0.95, f: [120, 45], g: 0.9, e: [0.003, 0.3] });
  rockCrack(v, 0.95, 0.5, 1500);
});

shot('earth.construct.break', (v) => {
  rockCrack(v, 0, 0.9, 1700);
  scatter(v, 4, 0.02, 0.2, 1, (t) => rockCrack(v, t, v.r(0.3, 0.6), v.r(1000, 2800)));
  tone(v, { f: [100, 36], g: 0.5, e: [0.003, 0.45], drive: 0.4 });
  noise(v, { k: 'brown', g: 1.0, e: [0.01, 0.7], lp: [2000, 340] });
  noise(v, { k: 'pebble', g: 1.3, t: 0.04, e: [0.03, 1.2], rate: [1.2, 0.7] });
  scatter(v, 3, 0.2, 0.5, 1, (t) => tone(v, { t, f: [v.r(120, 180), 70], g: 0.3, e: [0.003, 0.15] }));
});

loop('earth.zone', (v) => {
  noise(v, { k: 'brown', g: 0.8, lp: 260, am: [0.7, 6] });
  tone(v, { f: 36, g: 0.06, trem: [0.6, 3.1] });
  noise(v, { k: 'pebble', g: 0.7, rate: 0.6 });
  noise(v, { k: 'pink', g: 0.6, bp: 350, q: 1.5, am: [0.8, 8] });
});

shot('earth.ult', (v) => {
  // The ground heaves…
  noise(v, { k: 'brown', g: 1.1, pts: [0, 0, 1.2, 0.9, 1.5, 1, 1.6, 0.3, 1.7, 0], lp: [120, 500], ft: 1.5, am: [0.6, 10], drive: 0.4 });
  tone(v, { f: [30, 58], g: 0.3, pts: [0, 0, 1.4, 1, 1.55, 0] });
  noise(v, { k: 'pebble', g: 0.6, pts: [0, 0, 1.3, 1, 1.6, 0.2, 1.7, 0], rate: [0.6, 1.3] });
  scatter(v, 6, 0.2, 1.2, 0.8, (t) => rockCrack(v, t, v.r(0.25, 0.55), v.r(1000, 2800)));
  // …and comes down.
  noise(v, { t: 1.6, g: 1, e: [0.0005, 0.05], bp: 1200, q: 0.5 });
  tone(v, { t: 1.6, f: [80, 20], g: 0.8, e: [0.004, 1.5], drive: 0.7 });
  noise(v, { t: 1.6, k: 'brown', g: 1.2, e: [0.01, 2.0], lp: [2600, 240], drive: 0.5 });
  noise(v, { t: 1.7, k: 'pebble', g: 1.3, e: [0.1, 2.3], rate: [1.1, 0.6], pan: v.r(-0.4, 0.4) });
  noise(v, { t: 1.65, k: 'pink', g: 0.7, e: [0.1, 1.8], lp: 1100, hp: 250 });
});

// ----------------------------------------------------------------------------
// Air
// ----------------------------------------------------------------------------

shot('air.cast.light', (v) => {
  noise(v, { g: 0.7, e: [0.008, 0.2], bp: [900, 5200, 1800], fs: 0.35, q: 5 });
  noise(v, { k: 'pink', g: 0.4, e: [0.01, 0.18], bp: [400, 1500], q: 0.8 });
  tone(v, { f: [190, 80], g: 0.3, e: [0.002, 0.05] });
});

shot('air.cast.heavy', (v) => {
  noise(v, { k: 'pink', g: 0.9, e: [0.03, 0.6], bp: [300, 1800, 600], q: 0.9 });
  noise(v, { g: 0.5, e: [0.02, 0.5], bp: [1500, 6000, 2400], q: 6 });
  tone(v, { f: [140, 50], g: 0.6, e: [0.003, 0.12] });
  noise(v, { g: 0.2, t: 0.05, e: [0.05, 0.5], hp: 6000 });
});

loop('air.charge', (v) => {
  noise(v, { g: 0.35, bp: 1400, q: 9, wob: [250, 5], pk: 1 });
  noise(v, { k: 'pink', g: 0.45, bp: 480, q: 1, am: [0.4, 7], pk: 0.6 });
  noise(v, { g: 0.12, bp: 3300, q: 12, wob: [150, 7.3], pk: 1.1 });
});

loop('air.travel', (v) => {
  noise(v, { g: 0.3, bp: 2200, q: 7, wob: [300, 11] });
  noise(v, { k: 'pink', g: 0.4, bp: 700, q: 0.9, am: [0.5, 16] });
});

shot('air.impact.light', (v) => {
  tone(v, { f: [230, 70], g: 0.35, e: [0.002, 0.07] });
  noise(v, { g: 0.3, e: [0.001, 0.04], lp: [7000, 1500] });
  noise(v, { k: 'pink', g: 1.0, e: [0.004, 0.2], bp: [1800, 600], q: 1 });
  noise(v, { g: 0.5, e: [0.004, 0.16], bp: [3400, 1000], q: 6 });
});

shot('air.impact.heavy', (v) => {
  tone(v, { f: [180, 45], g: 0.5, e: [0.002, 0.16] });
  noise(v, { g: 0.4, e: [0.001, 0.06], lp: [9000, 1200] });
  noise(v, { k: 'pink', g: 1.3, e: [0.01, 0.6], bp: [1400, 350], q: 0.8 });
  noise(v, { g: 0.7, e: [0.02, 0.55], bp: [5000, 1500], q: 5 });
});

shot('air.explode', (v) => {
  noise(v, { g: 0.6, e: [0.0005, 0.03] });
  tone(v, { f: [150, 30], g: 0.7, e: [0.002, 0.5], drive: 0.3 });
  noise(v, { k: 'pink', g: 1.4, e: [0.01, 1.3], bp: [2500, 300], q: 0.6 });
  noise(v, { g: 0.7, e: [0.03, 1.2], bp: [6000, 1500], q: 7 });
  noise(v, { k: 'pink', g: 0.6, t: 0.3, e: [0.3, 1.4], bp: 500, q: 0.7, am: [0.5, 6] });
});

shot('air.construct.rise', (v) => {
  noise(v, { k: 'pink', g: 1.4, pts: [0, 0, 0.6, 1, 1.0, 0], bp: [250, 1500], q: 1.4, trem: [0.5, 7] });
  noise(v, { g: 0.7, pts: [0, 0, 0.7, 1, 1.0, 0], bp: [800, 3800], q: 9 });
  tone(v, { f: [70, 110], g: 0.05, pts: [0, 0, 0.6, 1, 0.9, 0] });
});

shot('air.construct.break', (v) => {
  noise(v, { g: 0.6, e: [0.01, 0.7], bp: [3600, 700], q: 8 });
  noise(v, { k: 'pink', g: 0.8, e: [0.01, 0.6], bp: [1300, 300], q: 0.9 });
  tone(v, { f: [160, 60], g: 0.3, e: [0.002, 0.08] });
});

loop('air.zone', (v) => {
  noise(v, { k: 'pink', g: 0.55, bp: 520, q: 1.1, wob: [500, 0.9], am: [0.4, 5] });
  noise(v, { g: 0.22, bp: 1900, q: 8, wob: [400, 1.3] });
  noise(v, { g: 0.08, hp: 6000, am: [0.7, 9] });
});

shot('air.ult', (v) => {
  // The air is pulled in: pitch falls as the pressure drops.
  noise(v, { k: 'pink', g: 0.6, pts: [0, 0, 0.7, 1, 0.8, 0], bp: [1800, 300], q: 1.5 });
  noise(v, { g: 0.3, pts: [0, 0, 0.7, 1, 0.8, 0], bp: [5000, 1200], q: 10 });
  // The crack, then the howl.
  noise(v, { t: 0.8, g: 0.6, e: [0.0005, 0.04] });
  tone(v, { t: 0.8, f: [170, 28], g: 0.8, e: [0.002, 0.7], drive: 0.4 });
  noise(v, { t: 0.8, k: 'pink', g: 1.1, e: [0.02, 2.2], bp: [2800, 350], q: 0.6, am: [0.4, 9] });
  noise(v, { t: 0.85, g: 0.5, pts: [0, 0, 0.1, 1, 1.2, 0.5, 2.5, 0], bp: [5200, 1300], q: 9, wob: [500, 6] });
  noise(v, { t: 0.85, g: 0.3, pts: [0, 0, 0.3, 1, 2.4, 0], bp: [3100, 900], q: 11, wob: [400, 4.3], pan: v.r(-0.5, 0.5) });
});

// ----------------------------------------------------------------------------
// Lightning
// ----------------------------------------------------------------------------

const snap = (v: V, t: number, g: number): void => {
  noise(v, { t, g, e: [0.0003, v.r(0.008, 0.03)], hp: v.r(1500, 4000) });
};

shot('lightning.cast.light', (v) => {
  noise(v, { g: 0.9, e: [0.0003, 0.012], hp: 2500 });
  tone(v, { w: 'sawtooth', f: [2400, 180], pt: 0.12, g: 0.4, e: [0.001, 0.2], hp: 900, am: [0.8, 140] });
  noise(v, { k: 'spark', g: 0.6, e: [0.002, 0.25], hp: 1800 });
  tone(v, { w: 'square', f: 118, g: 0.2, e: [0.005, 0.25], bp: 2600, q: 1.5, am: [0.9, 70] });
});

shot('lightning.cast.heavy', (v) => {
  noise(v, { g: 1, e: [0.0003, 0.02], hp: 1800 });
  scatter(v, 3, 0.01, 0.12, 1, (t) => snap(v, t, v.r(0.4, 0.8)));
  tone(v, { w: 'sawtooth', f: [3000, 120], pt: 0.25, g: 0.5, e: [0.001, 0.4], hp: 700, am: [0.8, 110] });
  noise(v, { k: 'spark', g: 0.8, e: [0.003, 0.6], hp: 1500, rate: 0.9 });
  tone(v, { f: [130, 45], g: 0.4, e: [0.003, 0.3] });
  noise(v, { k: 'brown', g: 0.7, t: 0.05, e: [0.05, 0.8], lp: [700, 260], am: [0.6, 12] });
});

loop('lightning.charge', (v) => {
  tone(v, { w: 'sawtooth', f: 100, g: 0.25, bp: 2400, q: 1.2, am: [0.85, 55], pk: 0.35 });
  noise(v, { k: 'spark', g: 0.5, hp: 2200, pk: 0.7 });
  tone(v, { w: 'square', f: 420, g: 0.05, hp: 1500, trem: [0.7, 23], pk: 1 });
  noise(v, { g: 0.1, bp: 6000, q: 4, am: [0.9, 33], pk: 0.6 });
});

loop('lightning.travel', (v) => {
  noise(v, { k: 'spark', g: 0.5, hp: 1500, lp: 8000, rate: 1.1 });
  tone(v, { w: 'sawtooth', f: 147, g: 0.5, bp: 2600, q: 1.5, am: [0.9, 80] });
});

shot('lightning.impact.light', (v) => {
  noise(v, { g: 1, e: [0.0003, 0.015], hp: 2000 });
  tone(v, { f: [200, 80], g: 0.25, e: [0.002, 0.08] });
  noise(v, { k: 'spark', g: 1.1, e: [0.002, 0.26], hp: 2000, rate: 1.2 });
  tone(v, { w: 'square', f: [1800, 300], pt: 0.08, g: 0.3, e: [0.001, 0.14], hp: 800, am: [0.8, 150] });
});

shot('lightning.impact.heavy', (v) => {
  noise(v, { g: 1, e: [0.0003, 0.03], hp: 1200 });
  scatter(v, 3, 0.01, 0.1, 1, (t) => snap(v, t, v.r(0.4, 0.8)));
  tone(v, { f: [160, 40], g: 1, e: [0.002, 0.35], drive: 0.3 });
  noise(v, { k: 'spark', g: 0.9, e: [0.003, 0.5], hp: 1500 });
  noise(v, { k: 'brown', g: 0.9, t: 0.03, e: [0.03, 0.9], lp: [700, 160], am: [0.6, 10] });
  tone(v, { w: 'sawtooth', f: [2600, 140], pt: 0.2, g: 0.35, e: [0.001, 0.3], hp: 900, am: [0.8, 120] });
});

shot('lightning.explode', (v) => {
  noise(v, { g: 1, e: [0.0003, 0.04], hp: 800 });
  scatter(v, 5, 0.01, 0.18, 1, (t) => snap(v, t, v.r(0.5, 0.9)));
  noise(v, { g: 0.7, e: [0.002, 0.3], hp: [1200, 400], lp: [12000, 3000], am: [0.9, 90] });
  tone(v, { f: [140, 30], g: 0.6, e: [0.003, 0.8], drive: 0.5 });
  noise(v, { k: 'brown', g: 1.1, t: 0.05, pts: [0, 0, 0.08, 1, 0.5, 0.5, 0.9, 0.7, 1.4, 0.3, 2.3, 0], lp: [1400, 240], drive: 0.3 });
  noise(v, { k: 'spark', g: 0.9, t: 0.02, e: [0.01, 0.9], hp: 1800 });
});

shot('lightning.construct.rise', (v) => {
  tone(v, { w: 'sawtooth', f: [60, 180], g: 0.35, pts: [0, 0, 0.6, 1, 0.8, 0.5, 0.9, 0], bp: [1200, 3600], q: 1.5, am: [0.85, 60] });
  noise(v, { k: 'spark', g: 0.7, pts: [0, 0, 0.5, 1, 0.9, 0], hp: 1800, rate: [0.7, 1.6] });
  scatter(v, 4, 0.15, 0.5, 1, (t, u) => snap(v, t, 0.08 + 0.3 * u));
  snap(v, 0.72, 0.8);
  tone(v, { t: 0.7, f: [900, 2700], g: 0.15, e: [0.01, 0.2] });
});

shot('lightning.construct.break', (v) => {
  noise(v, { g: 0.9, e: [0.0003, 0.02], hp: 1500 });
  tone(v, { w: 'sawtooth', f: [420, 50], g: 0.5, e: [0.002, 0.75], lp: [4000, 400], am: [0.7, 45] });
  noise(v, { k: 'spark', g: 0.8, e: [0.002, 0.7], hp: 1600, rate: [1.4, 0.6] });
  tone(v, { f: [150, 60], g: 0.5, e: [0.002, 0.1] });
});

loop('lightning.zone', (v) => {
  tone(v, { w: 'sawtooth', f: 98, g: 0.45, bp: 2000, q: 0.9, am: [0.8, 37] });
  noise(v, { k: 'spark', g: 0.7, hp: 2500, rate: 0.8 });
  tone(v, { f: 49, g: 0.03, trem: [0.3, 6] });
  noise(v, { g: 0.05, hp: 7000, am: [0.9, 17] });
});

shot('lightning.ult', (v) => {
  // Static climbing…
  tone(v, { w: 'sawtooth', f: [70, 330], g: 0.3, pts: [0, 0, 0.85, 1, 0.9, 0], bp: [1000, 5000], q: 1.2, am: [0.85, 70] });
  noise(v, { k: 'spark', g: 0.6, pts: [0, 0, 0.85, 1, 0.9, 0], hp: 2000, rate: [0.6, 2] });
  // …the bolt…
  noise(v, { t: 0.9, g: 1, e: [0.0003, 0.05], hp: 600 });
  scatter(v, 6, 0.9, 0.25, 1, (t) => snap(v, t, v.r(0.5, 0.9)));
  noise(v, { t: 0.9, g: 0.8, e: [0.002, 0.5], hp: [1500, 300], lp: [14000, 2500], am: [0.9, 80] });
  tone(v, { t: 0.9, f: [150, 24], g: 0.7, e: [0.003, 1.2], drive: 0.6 });
  // …and the sky rolling it back.
  noise(v, { t: 0.95, k: 'brown', g: 1.2, pts: [0, 0, 0.1, 1, 0.6, 0.5, 1.1, 0.8, 1.7, 0.35, 2.3, 0.5, 3.0, 0], lp: [1600, 220], drive: 0.3 });
  noise(v, { t: 0.95, k: 'spark', g: 0.8, e: [0.02, 1.4], hp: 1700 });
});

// ----------------------------------------------------------------------------
// Steam
// ----------------------------------------------------------------------------

/** Steam hiss: pink noise high-passed, so it is airy rather than a harsh white fizz. */
const HISS = { k: 'pink' as const, lp: 9000 };

shot('steam.cast.light', (v) => {
  noise(v, { ...HISS, g: 1.6, e: [0.006, 0.3], hp: [1800, 3600] });
  noise(v, { k: 'pink', g: 0.9, e: [0.01, 0.25], bp: [900, 2400], q: 0.9 });
  tone(v, { f: [200, 90], g: 0.2, e: [0.003, 0.08] });
});

shot('steam.cast.heavy', (v) => {
  noise(v, { ...HISS, g: 1.8, e: [0.02, 0.8], hp: [1400, 3200], am: [0.3, 45] });
  noise(v, { k: 'pink', g: 1.2, e: [0.03, 0.6], bp: [500, 1800, 900], q: 0.8 });
  tone(v, { f: [150, 60], g: 0.4, e: [0.004, 0.2] });
  noise(v, { k: 'bubble', g: 0.4, t: 0.02, e: [0.02, 0.4], rate: 1.5 });
});

loop('steam.charge', (v) => {
  noise(v, { ...HISS, g: 0.7, hp: 2600, am: [0.3, 30], pk: 0.4 });
  noise(v, { g: 0.2, bp: 2400, q: 14, pk: 1.2 });
  noise(v, { k: 'bubble', g: 0.5, rate: 1.2, pk: 0.5 });
  noise(v, { k: 'brown', g: 0.25, lp: 300, am: [0.5, 8] });
});

loop('steam.travel', (v) => {
  noise(v, { ...HISS, g: 0.7, hp: 2400, am: [0.5, 26] });
  noise(v, { k: 'pink', g: 0.6, bp: 1300, q: 1, am: [0.4, 13] });
});

shot('steam.impact.light', (v) => {
  noise(v, { ...HISS, g: 1.6, e: [0.002, 0.28], hp: [1500, 4000] });
  tone(v, { f: [190, 80], g: 0.3, e: [0.002, 0.08] });
  noise(v, { k: 'pink', g: 0.9, e: [0.003, 0.15], bp: [1500, 700], q: 1 });
});

shot('steam.impact.heavy', (v) => {
  tone(v, { f: [140, 48], g: 0.7, e: [0.003, 0.25] });
  noise(v, { ...HISS, g: 1.8, e: [0.004, 0.7], hp: [1200, 3800], am: [0.3, 40] });
  noise(v, { k: 'pink', g: 1.2, e: [0.005, 0.4], bp: [1300, 500], q: 0.8 });
  noise(v, { k: 'bubble', g: 0.4, t: 0.03, e: [0.02, 0.4], rate: 1.4 });
});

shot('steam.explode', (v) => {
  noise(v, { g: 0.8, e: [0.0005, 0.04] });
  tone(v, { f: [110, 30], g: 0.45, e: [0.004, 0.6], drive: 0.3 });
  noise(v, { ...HISS, g: 1.9, e: [0.01, 1.6], hp: [800, 3600], am: [0.25, 35] });
  noise(v, { k: 'pink', g: 1.3, e: [0.01, 0.8], bp: [1600, 400], q: 0.7 });
  noise(v, { k: 'rain', g: 0.3, t: 0.4, e: [0.2, 1.3], hp: 3000, pan: v.r(-0.4, 0.4) });
});

shot('steam.construct.rise', (v) => {
  noise(v, { ...HISS, g: 1.6, pts: [0, 0, 0.5, 0.7, 0.7, 1, 1.0, 0], hp: [4000, 1800] });
  noise(v, { k: 'pink', g: 1.0, pts: [0, 0, 0.6, 1, 1.0, 0], bp: [500, 1700], q: 1 });
  noise(v, { g: 0.3, pts: [0, 0, 0.6, 1, 0.9, 0], bp: [1500, 3200], q: 14 });
  noise(v, { k: 'bubble', g: 0.5, pts: [0, 0, 0.3, 1, 0.8, 0], rate: [0.9, 1.8] });
});

shot('steam.construct.break', (v) => {
  noise(v, { ...HISS, g: 1.6, e: [0.01, 0.6], hp: [2000, 5000] });
  noise(v, { k: 'pink', g: 0.9, e: [0.01, 0.4], bp: [1500, 500], q: 0.9 });
  tone(v, { f: [130, 60], g: 0.25, e: [0.003, 0.1] });
});

loop('steam.zone', (v) => {
  noise(v, { ...HISS, g: 0.6, hp: 2800, am: [0.35, 7] });
  noise(v, { k: 'pink', g: 0.5, bp: 900, q: 0.8, am: [0.5, 4] });
  noise(v, { k: 'bubble', g: 0.3, rate: 1.1 });
});

shot('steam.ult', (v) => {
  // Pressure climbing: the whistle rises over a boiler rumble.
  noise(v, { g: 0.4, pts: [0, 0, 0.9, 1, 1.0, 0], bp: [1200, 4200], q: 16 });
  noise(v, { k: 'brown', g: 0.4, pts: [0, 0, 0.9, 1, 1.0, 0], lp: [200, 600], am: [0.6, 14] });
  noise(v, { k: 'bubble', g: 0.6, pts: [0, 0, 0.9, 1, 1.0, 0], rate: [0.8, 2] });
  // The burst and the long release.
  noise(v, { t: 1, g: 0.8, e: [0.0005, 0.05] });
  tone(v, { t: 1, f: [120, 26], g: 0.5, e: [0.004, 1.0], drive: 0.4 });
  noise(v, { ...HISS, t: 1, g: 2.0, e: [0.02, 2.5], hp: [700, 3400], am: [0.25, 30] });
  noise(v, { t: 1, k: 'pink', g: 1.3, e: [0.02, 1.4], bp: [1800, 450], q: 0.7 });
  noise(v, { t: 1.5, k: 'rain', g: 0.3, e: [0.3, 1.8], hp: 3000 });
});

// ----------------------------------------------------------------------------
// Neutral
// ----------------------------------------------------------------------------

shot('neutral.cast.light', (v) => {
  noise(v, { k: 'pink', g: 0.7, e: [0.008, 0.26], bp: [700, 2600, 1200], q: 1.4 });
  tone(v, { f: [210, 120], g: 0.3, e: [0.002, 0.05] });
});

shot('neutral.cast.heavy', (v) => {
  noise(v, { k: 'pink', g: 0.9, e: [0.03, 0.7], bp: [350, 1700, 600], q: 1.1 });
  tone(v, { f: [130, 55], g: 0.5, e: [0.004, 0.18] });
  noise(v, { g: 0.2, e: [0.02, 0.3], hp: 4500 });
  tone(v, { f: 146.8, g: 0.12, e: [0.02, 0.6] });
});

loop('neutral.charge', (v) => {
  tone(v, { f: 147, g: 0.2, trem: [0.4, 3.1] });
  tone(v, { f: 220.6, g: 0.1, trem: [0.5, 4.3] });
  noise(v, { k: 'pink', g: 0.3, bp: 800, q: 2, am: [0.4, 9], pk: 0.8 });
});

loop('neutral.travel', (v) => {
  noise(v, { k: 'pink', g: 0.45, bp: 1000, q: 1.5, am: [0.4, 18] });
  tone(v, { f: 196, g: 0.06, trem: [0.6, 9] });
});

shot('neutral.impact.light', (v) => {
  noise(v, { g: 0.7, e: [0.0005, 0.03], lp: [5000, 1200] });
  tone(v, { f: [220, 90], g: 0.6, e: [0.001, 0.09] });
  noise(v, { k: 'pink', g: 0.7, e: [0.002, 0.16], bp: 1400, q: 1 });
  tone(v, { f: 293.7, g: 0.12, e: [0.002, 0.2] });
});

shot('neutral.impact.heavy', (v) => {
  noise(v, { g: 0.9, e: [0.0005, 0.045], lp: [6000, 900] });
  tone(v, { f: [160, 48], g: 0.8, e: [0.002, 0.3], drive: 0.3 });
  noise(v, { k: 'brown', g: 0.6, e: [0.003, 0.5], lp: 900 });
  noise(v, { k: 'pink', g: 0.9, e: [0.004, 0.6], bp: [1500, 500], q: 0.8 });
  tone(v, { f: 392, g: 0.25, e: [0.002, 0.8] });
});

shot('neutral.explode', (v) => {
  noise(v, { g: 1, e: [0.0005, 0.03] });
  tone(v, { f: [130, 30], g: 0.5, e: [0.003, 0.7], drive: 0.4 });
  noise(v, { k: 'pink', g: 1.2, e: [0.01, 1.8], lp: [5000, 300] });
  noise(v, { k: 'pink', g: 0.8, t: 0.1, e: [0.1, 1.8], bp: [1200, 400], q: 0.8 });
  modal(v, { f: 146.8, g: 0.3, parts: [[1, 1, 1.6], [2.0, 0.5, 1.2], [2.76, 0.4, 0.9], [4.07, 0.2, 0.6]] });
});

shot('neutral.construct.rise', (v) => {
  tone(v, { w: 'triangle', f: [98, 196], g: 0.35, pts: [0, 0, 0.5, 1, 0.7, 0] });
  noise(v, { k: 'pink', g: 0.6, pts: [0, 0, 0.5, 1, 0.8, 0], bp: [300, 1600], q: 1.3 });
  tone(v, { t: 0.55, f: 294, g: 0.25, e: [0.003, 0.3] });
  tone(v, { t: 0.55, f: [180, 80], g: 0.5, e: [0.002, 0.1] });
});

shot('neutral.construct.break', (v) => {
  noise(v, { g: 0.8, e: [0.0005, 0.03], lp: 6000 });
  tone(v, { w: 'triangle', f: [294, 110], g: 0.45, e: [0.002, 0.5] });
  noise(v, { k: 'pink', g: 0.9, e: [0.005, 0.6], bp: [1600, 400], q: 1 });
  tone(v, { f: [140, 50], g: 0.5, e: [0.002, 0.15] });
});

loop('neutral.zone', (v) => {
  tone(v, { f: 73.4, g: 0.07, trem: [0.4, 1.7] });
  tone(v, { f: 146.8, g: 0.2, trem: [0.4, 1.7] });
  tone(v, { f: 220.3, g: 0.12, trem: [0.5, 2.3] });
  noise(v, { k: 'pink', g: 0.6, bp: 600, q: 1.2, am: [0.5, 5] });
});

shot('neutral.ult', (v) => {
  tone(v, { w: 'triangle', f: [73, 147], g: 0.4, pts: [0, 0, 0.7, 1, 0.8, 0] });
  noise(v, { k: 'pink', g: 0.6, pts: [0, 0, 0.75, 1, 0.8, 0], bp: [250, 2200], q: 1.5 });
  noise(v, { t: 0.8, g: 1, e: [0.0005, 0.04] });
  tone(v, { t: 0.8, f: [140, 26], g: 1.3, e: [0.003, 1.0], drive: 0.5 });
  noise(v, { t: 0.8, k: 'pink', g: 1, e: [0.01, 2.4], lp: [6000, 250] });
  modal(v, { t: 0.8, f: 147, g: 0.7, parts: [[1, 1, 3.4], [2.0, 0.6, 2.8], [2.76, 0.5, 2.0], [4.07, 0.3, 1.4], [5.4, 0.2, 0.9]] });
});
