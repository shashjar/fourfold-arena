// The mixing graph, built on any BaseAudioContext (live or offline).
//
//   world ─ muffle ─┐
//   ui ─────────────┴─ sfx volume ─ sfx comp ─┐
//   ambience ─ muffle ─ amb volume ─ amb comp ─┤
//   music ─ music volume ─ music comp ─────────┼─ master ─ limiter ─ soft clip ─ out
//   sends (per category, volume- and muffle-aware) ─ convolver ─┘
//
// Each bus has a gentle compressor; DynamicsCompressorNode adds make-up gain of
// its own, which the `comp` helper cancels so that quiet material passes at
// unity (the demo page verifies this with a test tone).

import { getImpulse } from './synth';

export interface Volumes { master: number; sfx: number; music: number; ambience: number }

export interface Graph {
  ctx: BaseAudioContext;
  /** Scene sounds: muffled and reverberated with the world. */
  world: GainNode;
  /** Interface and feedback sounds: never muffled. */
  ui: GainNode;
  ambience: GainNode;
  music: GainNode;
  /** Reverb sends. */
  sendWorld: GainNode;
  sendAmbience: GainNode;
  sendMusic: GainNode;
  setVolumes(v: Volumes, t: number): void;
  /** 0–1: low-pass the world (underwater, the Hush Grove). */
  setMuffle(amount: number, t: number): void;
}

export interface GraphOptions {
  /** Compressors, limiter and soft clip. Off gives the raw, unprocessed sum. */
  dynamics: boolean;
  reverb: boolean;
}

interface CompSpec { threshold: number; knee: number; ratio: number; attack: number; release: number }

const BUS_COMP: Record<'sfx' | 'music' | 'ambience', CompSpec> = {
  sfx: { threshold: -16, knee: 10, ratio: 3, attack: 0.004, release: 0.18 },
  music: { threshold: -20, knee: 12, ratio: 2.5, attack: 0.02, release: 0.3 },
  ambience: { threshold: -22, knee: 12, ratio: 2, attack: 0.05, release: 0.5 },
};
const LIMITER: CompSpec = { threshold: -3, knee: 0, ratio: 20, attack: 0.001, release: 0.1 };

/**
 * Make-up gain a DynamicsCompressorNode applies on its own, in dB, for the
 * given settings (measured against Chromium's implementation, which Firefox
 * and WebKit share: the static curve at 0 dBFS, raised to the power 0.6).
 */
export function compMakeupDb(c: CompSpec): number {
  // Output level for a 0 dBFS input, following the node's soft-knee curve.
  const t = c.threshold, k = c.knee, r = c.ratio;
  let y0: number;
  if (k <= 0) {
    y0 = t - t / r;
  } else if (0 >= t + k) {
    // Past the knee: the line continues from the knee's end with slope 1/r.
    // The knee itself is approximated by its quadratic form, whose end sits
    // k·(1 − 1/r)/2 below the uncompressed line.
    y0 = t + k - (k * (1 - 1 / r)) / 2 + (0 - t - k) / r;
  } else {
    const x = 0 - t;
    y0 = 0 - ((1 - 1 / r) * x * x) / (2 * k);
  }
  return -y0 * 0.6;
}

const dbToGain = (db: number): number => Math.pow(10, db / 20);

/** Soft clip: linear below 0.8, then a smooth knee that lands exactly on ±1. */
const softClipCurve = (): Float32Array<ArrayBuffer> => {
  const n = 2049;
  const c = new Float32Array(n);
  const knee = 0.8;
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 1.5; // input range ±1.5
    const a = Math.abs(x);
    let y = a;
    if (a > knee) {
      const u = (a - knee) / (1.5 - knee); // 0…1 across the knee
      y = knee + (1 - knee) * (1 - Math.pow(1 - Math.min(1, u), 2.4));
    }
    c[i] = Math.sign(x) * Math.min(1, y);
  }
  return c;
};

export function buildGraph(ctx: BaseAudioContext, opts: GraphOptions): Graph {
  const gain = (v = 1): GainNode => { const g = ctx.createGain(); g.gain.value = v; return g; };
  const lowpass = (): BiquadFilterNode => {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 20000;
    f.Q.value = 0;
    return f;
  };
  const comp = (spec: CompSpec, trimDb: number): AudioNode[] => {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = spec.threshold;
    c.knee.value = spec.knee;
    c.ratio.value = spec.ratio;
    c.attack.value = spec.attack;
    c.release.value = spec.release;
    const fix = gain(dbToGain(-compMakeupDb(spec) + trimDb));
    c.connect(fix);
    return [c, fix];
  };

  const world = gain(), ui = gain(), ambience = gain(), music = gain();
  const sfxVol = gain(), ambVol = gain(), musicVol = gain();
  const sendWorld = gain(), sendAmbience = gain(), sendMusic = gain();
  const master = gain();

  const worldMuffle = lowpass(), ambMuffle = lowpass(), sendMuffle = lowpass();
  world.connect(worldMuffle).connect(sfxVol);
  ui.connect(sfxVol);
  ambience.connect(ambMuffle).connect(ambVol);
  music.connect(musicVol);

  if (opts.dynamics) {
    const [sc, sf] = comp(BUS_COMP.sfx, COMP_TRIM_DB.sfx);
    const [ac, af] = comp(BUS_COMP.ambience, COMP_TRIM_DB.ambience);
    const [mc, mf] = comp(BUS_COMP.music, COMP_TRIM_DB.music);
    sfxVol.connect(sc); sf.connect(master);
    ambVol.connect(ac); af.connect(master);
    musicVol.connect(mc); mf.connect(master);
    const [lim, lf] = comp(LIMITER, COMP_TRIM_DB.limiter);
    const clip = ctx.createWaveShaper();
    clip.curve = softClipCurve();
    clip.oversample = '2x';
    // The curve spans ±1.5 of input, so scale in and leave the output at ±1.
    const pre = gain(1 / 1.5);
    master.connect(lim);
    lf.connect(pre).connect(clip).connect(ctx.destination);
  } else {
    sfxVol.connect(master);
    ambVol.connect(master);
    musicVol.connect(master);
    master.connect(ctx.destination);
  }

  // Sends carry their category's volume and the world muffle, so the reverb
  // tail follows the mix instead of ignoring the sliders.
  const sfxSendVol = gain(), ambSendVol = gain(), musicSendVol = gain();
  if (opts.reverb) {
    const conv = ctx.createConvolver();
    conv.normalize = false;
    conv.buffer = getImpulse(ctx);
    const ret = gain(REVERB_RETURN);
    sendWorld.connect(sfxSendVol).connect(sendMuffle);
    sendAmbience.connect(ambSendVol).connect(sendMuffle);
    sendMuffle.connect(conv);
    sendMusic.connect(musicSendVol).connect(conv);
    conv.connect(ret).connect(master);
  }

  return {
    ctx, world, ui, ambience, music, sendWorld, sendAmbience, sendMusic,
    setVolumes(v, t) {
      const tau = 0.03;
      master.gain.setTargetAtTime(v.master * MASTER_HEADROOM, t, tau);
      sfxVol.gain.setTargetAtTime(v.sfx, t, tau);
      ambVol.gain.setTargetAtTime(v.ambience, t, tau);
      musicVol.gain.setTargetAtTime(v.music, t, tau);
      sfxSendVol.gain.setTargetAtTime(v.sfx, t, tau);
      ambSendVol.gain.setTargetAtTime(v.ambience, t, tau);
      musicSendVol.gain.setTargetAtTime(v.music, t, tau);
    },
    setMuffle(amount, t) {
      const a = amount < 0 ? 0 : amount > 1 ? 1 : amount;
      // 20 kHz when clear, 350 Hz when fully muffled, with a small resonance
      // so it reads as "under something" rather than "far away".
      const f = 20000 * Math.pow(350 / 20000, a);
      for (const n of [worldMuffle, ambMuffle, sendMuffle]) {
        n.frequency.setTargetAtTime(f, t, 0.08);
        n.Q.setTargetAtTime(a * 4, t, 0.08);
      }
    },
  };
}

/** Level of the reverb return relative to the sends. */
const REVERB_RETURN = 0.9;
/** Headroom left under the limiter at master volume 1. */
const MASTER_HEADROOM = 0.85;
/**
 * Residual corrections (dB) found by measuring a -30 dBFS tone through each
 * compressor; they absorb the difference between `compMakeupDb`'s knee
 * approximation and the browser's exact curve.
 */
const COMP_TRIM_DB = { sfx: -0.08, music: 0.05, ambience: 0.09, limiter: 0 };
