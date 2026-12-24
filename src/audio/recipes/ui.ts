// Interface sounds: small bronze bars and knocks, dry and always in tune.
// Rising figures mean yes / more, falling ones mean back / less.

import { noteToFreq } from '../scale';
import { blip, noise, tone } from '../synth';
import { shot } from '../registry';
import { bar, shimmer, softBar } from './common';

shot('ui.hover', (v) => {
  softBar(v, 0, 86, 0.5, 0.08);
  noise(v, { g: 0.15, e: [0.0005, 0.005], hp: 5000 });
});

shot('ui.click', (v) => {
  noise(v, { g: 0.4, e: [0.0005, 0.006], hp: 2500 });
  bar(v, 0, 81, 0.5, 0.12);
  tone(v, { f: [300, 200], g: 0.35, e: [0.001, 0.03] });
});

shot('ui.back', (v) => {
  noise(v, { g: 0.3, e: [0.0005, 0.006], hp: 2000 });
  softBar(v, 0, 74, 0.5, 0.12);
  softBar(v, 0.05, 69, 0.45, 0.16);
  tone(v, { f: [220, 150], g: 0.3, e: [0.001, 0.04] });
});

shot('ui.join', (v) => {
  bar(v, 0, 69, 0.45, 0.4);
  bar(v, 0.09, 74, 0.5, 0.7);
  noise(v, { k: 'pink', g: 0.15, e: [0.02, 0.2], bp: [800, 2400], q: 2 });
});

shot('ui.leave', (v) => {
  bar(v, 0, 74, 0.45, 0.4);
  bar(v, 0.09, 67, 0.45, 0.7);
  noise(v, { k: 'pink', g: 0.15, e: [0.02, 0.2], bp: [2000, 700], q: 2 });
});

shot('ui.countdown', (v) => {
  bar(v, 0, 79, 0.6, 0.3);
  tone(v, { f: [240, 180], g: 0.3, e: [0.001, 0.04] });
  noise(v, { g: 0.3, e: [0.0005, 0.006], hp: 3000 });
});

shot('ui.start', (v) => {
  // "Go": the countdown bar an octave up as a full chord, with a short swell.
  bar(v, 0, 62, 0.4, 1.0);
  bar(v, 0, 69, 0.4, 1.0);
  bar(v, 0, 74, 0.45, 1.2);
  bar(v, 0.0, 86, 0.3, 0.8);
  tone(v, { f: [147, 73], g: 0.5, e: [0.002, 0.3] });
  noise(v, { k: 'pink', g: 0.3, e: [0.01, 0.4], bp: [600, 3000], q: 1.2 });
  shimmer(v, 0.02, 74, 0.07, 1.0);
}, { rev: 0.12 });

shot('ui.ping', (v) => {
  // A map ping: two quick identical bars, the second an echo.
  bar(v, 0, 88, 0.55, 0.35);
  bar(v, 0.11, 88, 0.3, 0.3);
  tone(v, { f: noteToFreq(76), g: 0.12, e: [0.004, 0.3] });
}, { rev: 0.12 });

shot('ui.award', (v) => {
  bar(v, 0, 69, 0.4, 0.5);
  bar(v, 0.08, 74, 0.4, 0.5);
  bar(v, 0.16, 76, 0.4, 0.6);
  bar(v, 0.24, 81, 0.5, 1.2);
  shimmer(v, 0.24, 81, 0.1, 1.1);
  shimmer(v, 0.3, 86, 0.06, 0.9);
}, { rev: 0.15 });

shot('ui.error', (v) => {
  // Two dull, close-pitched knocks: clearly "no", never harsh.
  softBar(v, 0, 53, 0.6, 0.14);
  softBar(v, 0, 52, 0.5, 0.14);
  softBar(v, 0.1, 53, 0.5, 0.18);
  softBar(v, 0.1, 52, 0.45, 0.18);
  tone(v, { f: [130, 100], g: 0.3, e: [0.002, 0.06] });
});

shot('ui.unlock', (v) => {
  // A latch, then the mode opening upward.
  noise(v, { g: 0.5, e: [0.0005, 0.01], bp: 2600, q: 2 });
  tone(v, { f: [260, 180], g: 0.3, e: [0.001, 0.04] });
  bar(v, 0.08, 62, 0.4, 0.5);
  bar(v, 0.16, 67, 0.4, 0.5);
  bar(v, 0.24, 74, 0.5, 1.1);
  shimmer(v, 0.24, 74, 0.08, 1.0);
}, { rev: 0.12 });

shot('ui.chat', (v) => {
  blip(v, 0, 700, 0.5, 0.05, 1.35);
  softBar(v, 0.01, 81, 0.25, 0.12);
});
