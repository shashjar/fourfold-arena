// Ambient one-shots: the small living things and incidents the ambience
// director scatters around the listener. All calls are synthesised — no
// recordings, no imitation of a particular species.

import { noteToFreq } from '../scale';
import { blip, noise, tone } from '../synth';
import { shot } from '../registry';

shot('amb.bird.chirp', (v) => {
  // A few quick up-down chirps.
  const n = v.rng.int(2, 5);
  const f = v.r(2600, 4200);
  let t = 0;
  for (let i = 0; i < n; i++) {
    const d = v.r(0.04, 0.08);
    tone(v, { t, f: [f * v.r(0.85, 1), f * v.r(1.2, 1.5), f * v.r(0.9, 1.1)], fs: 0.4, g: 0.5, e: [0.006, d] });
    t += d + v.r(0.03, 0.09);
  }
});

shot('amb.bird.trill', (v) => {
  // A fast descending trill.
  const f = v.r(3000, 4400);
  const n = v.rng.int(7, 12);
  const step = v.r(0.045, 0.06);
  for (let i = 0; i < n; i++) {
    const ff = f * (1 - i * 0.012);
    tone(v, { t: i * step, f: [ff * 1.12, ff], g: 0.45 * (1 - i / (n * 1.6)), e: [0.004, step * 0.8] });
  }
});

shot('amb.bird.whistle', (v) => {
  // Two or three slow, pure, sliding notes.
  const f = v.r(1500, 2300);
  const n = v.rng.int(2, 3);
  let t = 0;
  for (let i = 0; i < n; i++) {
    const d = v.r(0.18, 0.32);
    const a = f * v.r(0.9, 1.25), b = f * v.r(0.85, 1.3);
    tone(v, { t, f: [a, b], g: 0.45, pts: [0, 0, 0.03, 1, d * 0.7, 0.8, d, 0], vib: [0.006, v.r(18, 26)] });
    t += d + v.r(0.06, 0.2);
  }
});

shot('amb.bird.caw', (v) => {
  // A rough, lonely call for bare places: an FM rasp, twice.
  const f = v.r(620, 820);
  for (let i = 0; i < 2; i++) {
    const t = i * v.r(0.3, 0.4);
    tone(v, { t, f: [f * 1.1, f * 0.9], fm: [1.5, 2.2, 1.2], g: 0.4, pts: [0, 0, 0.03, 1, 0.16, 0.7, 0.24, 0], bp: 1700, q: 1.2 });
    noise(v, { t, k: 'pink', g: 0.15, e: [0.02, 0.2], bp: 2200, q: 2 });
  }
});

shot('amb.owl', (v) => {
  // A soft night call: low rounded hoots.
  const f = v.r(380, 460);
  const n = v.rng.int(2, 3);
  for (let i = 0; i < n; i++) {
    const t = i * 0.42 + (i === 2 ? 0.12 : 0);
    tone(v, { t, f: [f * 1.04, f * 0.96], g: 0.5, pts: [0, 0, 0.06, 1, 0.2, 0.7, 0.3, 0], vib: [0.008, 6] });
    tone(v, { t, f: [f * 2.08, f * 1.92], g: 0.06, pts: [0, 0, 0.06, 1, 0.26, 0] });
  }
});

shot('amb.frog', (v) => {
  // A croak: a low rasp chopped into pulses, with a throaty formant.
  const f = v.r(150, 260);
  const rate = v.r(34, 58);
  const d = v.r(0.2, 0.38);
  tone(v, { w: 'sawtooth', f: [f, f * 1.12], g: 0.55, pts: [0, 0, 0.02, 1, d * 0.8, 0.9, d, 0], bp: v.r(800, 1200), q: 2.5, trem: [1, rate] });
  tone(v, { f: [f, f * 1.12], g: 0.25, pts: [0, 0, 0.02, 1, d, 0], trem: [1, rate] });
});

shot('amb.drip', (v) => {
  const f = v.r(900, 2200);
  blip(v, 0, f, 0.6, v.r(0.03, 0.06), 1.6);
  tone(v, { t: 0.012, f: f * 0.52, g: 0.18, e: [0.003, 0.12] });
  if (v.rng.chance(0.4)) blip(v, v.r(0.09, 0.16), f * v.r(1.1, 1.4), 0.3, 0.03, 1.5);
});

shot('amb.ember', (v) => {
  noise(v, { g: 0.7, e: [0.0004, v.r(0.004, 0.012)], hp: v.r(1500, 3500) });
  noise(v, { k: 'crackle', g: 0.5, e: [0.002, v.r(0.08, 0.2)], hp: 2000, rate: v.r(1, 1.8) });
  tone(v, { f: [v.r(160, 240), 90], g: 0.25, e: [0.001, 0.04] });
});

shot('amb.lavapop', (v) => {
  // A thick bubble bursting: a slow low chirp and a wet slap.
  const f = v.r(110, 210);
  blip(v, 0, f, 0.6, v.r(0.1, 0.18), 1.9);
  noise(v, { t: 0.06, k: 'pink', g: 1.0, e: [0.004, 0.14], lp: [1600, 500], hp: 150 });
  noise(v, { t: 0.07, k: 'crackle', g: 0.4, e: [0.004, 0.2], hp: 2500 });
});

shot('amb.leaf', (v) => {
  noise(v, { g: 0.5, e: [0.01, v.r(0.08, 0.2)], bp: v.r(4000, 7000), q: 1.2, am: [0.8, 30] });
  noise(v, { k: 'crackle', g: 0.25, e: [0.004, 0.1], hp: 4000, rate: 2 });
});

shot('amb.lap', (v) => {
  // A small wave turning over on stone.
  const d = v.r(0.5, 0.9);
  noise(v, { k: 'pink', g: 0.6, pts: [0, 0, d * 0.4, 1, d, 0], bp: [400, 900, 500], fs: 0.4, q: 1.2 });
  noise(v, { g: 0.1, t: d * 0.3, pts: [0, 0, d * 0.2, 1, d * 0.7, 0], hp: 4000 });
  blip(v, d * 0.45, v.r(400, 900), 0.2, 0.04);
});

shot('amb.insect', (v) => {
  // A day insect winding up and stopping: a narrow buzzing band.
  const f = v.r(4800, 6800);
  const d = v.r(1.0, 2.2);
  noise(v, { g: 1.0, pts: [0, 0, d * 0.6, 1, d * 0.95, 0.8, d, 0], bp: f, q: 14, trem: [0.9, v.r(70, 110)] });
  tone(v, { f, g: 0.06, pts: [0, 0, d * 0.6, 1, d, 0], trem: [1, v.r(70, 110)] });
});

shot('amb.pipe', (v) => {
  // A gust finds one of the island's pipes for a breath.
  const midi = v.rng.pick([57, 62, 64, 69, 71, 74]);
  const f = noteToFreq(midi);
  const d = v.r(1.8, 3.4);
  const pts = [0, 0, d * 0.4, 1, d * 0.7, 0.6, d, 0];
  noise(v, { k: 'pink', g: 1.6, pts, bp: f, q: 45, am: [0.5, 2.5] });
  noise(v, { g: 0.9, pts, bp: f * 2, q: 55, am: [0.6, 3.4] });
  tone(v, { f, g: 0.06, pts });
}, { pv: 0 });
