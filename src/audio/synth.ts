// Synthesis building blocks shared by every recipe: generated noise textures,
// the reverb impulse, and the small layer DSL (`noise`, `tone`, `modal`,
// `scatter`) that recipes are written in.
//
// Nothing here loads a file. Texture buffers are computed once, seeded, and are
// shared by every AudioContext (live or offline).

import { makeRng, type Rng } from '../core/math';

// ---------------------------------------------------------------------------
// Texture buffers
// ---------------------------------------------------------------------------

export type BufKind =
  | 'white' | 'pink' | 'brown'
  /** fire: sparse sharp pops */ | 'crackle'
  /** rock debris: short resonant clicks */ | 'pebble'
  /** water: chirped sine blips */ | 'bubble'
  /** ice: high damped pings */ | 'glass'
  /** dense tiny droplets */ | 'rain'
  /** lava / mud: slow low blips */ | 'gurgle'
  /** electricity: bursts of bipolar spikes */ | 'spark'
  /** night insects: chirp trains */ | 'cricket'
  /** slow smooth random control signal (8 kHz buffer) */ | 'wander';

export const BUF_SR = 48000;
const WANDER_SR = 8000;

const normalise = (d: Float32Array, peak = 0.95): Float32Array => {
  let m = 0;
  for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > m) m = a; }
  if (m > 0) { const k = peak / m; for (let i = 0; i < d.length; i++) d[i] *= k; }
  return d;
};

/** Make a loop seamless: `src` holds `n + xf` samples, the overhang is cross-faded into the head. */
const seamless = (src: Float32Array, n: number, xf: number): Float32Array => {
  const out = src.slice(0, n);
  for (let i = 0; i < xf; i++) {
    const a = i / xf;
    out[i] = src[i] * Math.sqrt(a) + src[n + i] * Math.sqrt(1 - a);
  }
  return out;
};

/** One-pole high-pass, applied circularly so loops stay seamless. */
const highpass = (d: Float32Array, fc: number, sr = BUF_SR): Float32Array => {
  const a = Math.exp((-2 * Math.PI * fc) / sr);
  let lp = 0;
  const n = d.length;
  // Warm up on the tail so the state at index 0 matches the wrap-around.
  for (let i = Math.max(0, n - 4000); i < n; i++) lp = a * lp + (1 - a) * d[i];
  for (let i = 0; i < n; i++) { lp = a * lp + (1 - a) * d[i]; d[i] -= lp; }
  return d;
};

const expInterval = (rng: Rng, rate: number): number => -Math.log(1 - rng.next()) / rate;

/** Compute the samples of a texture. Deterministic; exported for tests. */
export function bufferData(kind: BufKind): Float32Array {
  const sr = BUF_SR;
  const xf = 4096;
  switch (kind) {
    case 'white': {
      const rng = makeRng(0x57a71c);
      const d = new Float32Array(2 * sr);
      for (let i = 0; i < d.length; i++) d[i] = rng.next() * 2 - 1;
      return d;
    }
    case 'pink': {
      const rng = makeRng(0x9117c0);
      const n = 3 * sr;
      const d = new Float32Array(n + xf);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < d.length; i++) {
        const w = rng.next() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
        b6 = w * 0.115926;
      }
      return normalise(seamless(d, n, xf));
    }
    case 'brown': {
      const rng = makeRng(0xb20a17);
      const n = 4 * sr;
      const d = new Float32Array(n + xf);
      // A leaky integrator with its corner near 100 Hz: flat below, -6 dB/octave above. True
      // brown noise keeps over 80 % of its power under 120 Hz, which small speakers cannot
      // reproduce; this keeps the rumble but puts half of it where it can be heard.
      const leak = Math.exp((-2 * Math.PI * 100) / sr);
      let y = 0;
      for (let i = 0; i < d.length; i++) {
        y = leak * y + (1 - leak) * (rng.next() * 2 - 1);
        d[i] = y;
      }
      return normalise(highpass(seamless(d, n, xf), 25));
    }
    case 'crackle': {
      const rng = makeRng(0xc4ac1e);
      const n = 5 * sr;
      const d = new Float32Array(n);
      for (let t = expInterval(rng, 42); t < 5; t += expInterval(rng, 42)) {
        const amp = Math.pow(rng.next(), 2.6);
        const len = Math.max(8, Math.floor((0.0004 + 0.0035 * amp * rng.next()) * sr));
        const pol = rng.chance(0.5) ? 1 : -1;
        const p = Math.floor(t * sr);
        for (let k = 0; k < len; k++) {
          const e = Math.exp(-k / (len * 0.28));
          d[(p + k) % n] += pol * amp * e * (k === 0 ? 1 : (rng.next() * 2 - 1) * 0.7);
        }
      }
      return normalise(highpass(d, 900));
    }
    case 'pebble': {
      const rng = makeRng(0x9ebb1e);
      const n = 5 * sr;
      const d = new Float32Array(n);
      for (let t = expInterval(rng, 20); t < 5; t += expInterval(rng, 20)) {
        const f = 500 * Math.pow(7.5, rng.next());
        const tau = (0.0012 + 0.006 * rng.next()) * Math.pow(1200 / f, 0.3);
        const amp = Math.pow(rng.next(), 1.7);
        const len = Math.floor(tau * 6 * sr);
        const p = Math.floor(t * sr);
        const w = (2 * Math.PI * f) / sr;
        for (let k = 0; k < len; k++) {
          let s = Math.sin(w * k) * Math.exp(-k / (tau * sr));
          if (k < 14) s += (rng.next() * 2 - 1) * 0.6 * (1 - k / 14);
          d[(p + k) % n] += amp * s;
        }
      }
      return normalise(d);
    }
    case 'bubble': {
      const rng = makeRng(0xb0bb1e);
      const n = 5 * sr;
      const d = new Float32Array(n);
      for (let t = expInterval(rng, 15); t < 5; t += expInterval(rng, 15)) {
        const u = rng.next();
        const f0 = 320 * Math.pow(7, u);
        const dur = 0.012 + 0.05 * (1 - u * 0.7);
        const amp = Math.pow(rng.next(), 1.4);
        const len = Math.floor(dur * sr);
        const p = Math.floor(t * sr);
        let ph = 0;
        for (let k = 0; k < len; k++) {
          ph += (2 * Math.PI * f0 * (1 + (0.7 * k) / len)) / sr;
          const e = (1 - Math.exp(-k / (0.001 * sr))) * Math.exp(-k / (dur * 0.3 * sr));
          d[(p + k) % n] += amp * e * Math.sin(ph);
        }
      }
      return normalise(d);
    }
    case 'glass': {
      const rng = makeRng(0x61a55);
      const n = 5 * sr;
      const d = new Float32Array(n);
      for (let t = expInterval(rng, 22); t < 5; t += expInterval(rng, 22)) {
        const f = 2400 * Math.pow(4, rng.next());
        const f2 = f * (1.5 + rng.next() * 1.3);
        const tau = 0.003 + 0.02 * rng.next();
        const amp = Math.pow(rng.next(), 1.6);
        const len = Math.floor(tau * 6 * sr);
        const p = Math.floor(t * sr);
        for (let k = 0; k < len; k++) {
          const e = Math.exp(-k / (tau * sr));
          let s = Math.sin((2 * Math.PI * f * k) / sr) + 0.5 * Math.sin((2 * Math.PI * f2 * k) / sr) * e;
          if (k < 6) s += (rng.next() * 2 - 1) * 0.8;
          d[(p + k) % n] += amp * e * s;
        }
      }
      return normalise(d);
    }
    case 'rain': {
      const rng = makeRng(0x4a17);
      const n = 4 * sr;
      const d = new Float32Array(n);
      for (let t = expInterval(rng, 520); t < 4; t += expInterval(rng, 520)) {
        const amp = Math.pow(rng.next(), 3);
        const len = Math.max(4, Math.floor((0.0001 + 0.0008 * rng.next()) * sr));
        const p = Math.floor(t * sr);
        for (let k = 0; k < len; k++) d[(p + k) % n] += amp * (rng.next() * 2 - 1) * Math.exp(-k / (len * 0.35));
      }
      return normalise(highpass(d, 1500));
    }
    case 'gurgle': {
      const rng = makeRng(0x6a561e);
      const n = 6 * sr;
      const d = new Float32Array(n);
      for (let t = expInterval(rng, 4.5); t < 6; t += expInterval(rng, 4.5)) {
        const f0 = 70 * Math.pow(3.6, rng.next());
        const dur = 0.05 + 0.11 * rng.next();
        const amp = 0.3 + 0.7 * Math.pow(rng.next(), 1.2);
        const len = Math.floor(dur * sr);
        const p = Math.floor(t * sr);
        let ph = 0;
        for (let k = 0; k < len; k++) {
          const x = k / len;
          ph += (2 * Math.PI * f0 * (1 + 0.45 * x)) / sr;
          d[(p + k) % n] += amp * Math.pow(Math.sin(Math.PI * x), 1.5) * (1 - 0.5 * x) * Math.sin(ph);
        }
      }
      return normalise(d);
    }
    case 'spark': {
      const rng = makeRng(0x5ba4c);
      const n = 4 * sr;
      const d = new Float32Array(n);
      let i = 0;
      while (i < n) {
        i += Math.floor((0.004 + 0.07 * Math.pow(rng.next(), 2)) * sr);
        const burst = Math.floor((0.004 + 0.035 * rng.next()) * sr);
        const amp = 0.4 + 0.6 * rng.next();
        const p = (900 + 3500 * rng.next()) / sr;
        for (let k = 0; k < burst && i + k < n - 1; k++) {
          if (rng.next() < p) {
            const s = (rng.chance(0.5) ? 1 : -1) * amp * (0.5 + 0.5 * rng.next());
            d[i + k] += s;
            d[i + k + 1] -= s * 0.6;
          }
        }
        i += burst;
      }
      return normalise(highpass(d, 1000));
    }
    case 'cricket': {
      const rng = makeRng(0xc41c7e7);
      const dur = 6;
      const n = dur * sr;
      const d = new Float32Array(n);
      const voice = (period: number, pulses: number, f: number, amp: number, offset: number): void => {
        for (let t = offset; t < dur; t += period * (1 + rng.gauss() * 0.03)) {
          for (let q = 0; q < pulses; q++) {
            const p = Math.floor((t + q * 0.017) * sr);
            const len = Math.floor(0.011 * sr);
            for (let k = 0; k < len; k++) {
              const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / len);
              d[(p + k) % n] += amp * w * Math.sin((2 * Math.PI * f * k) / sr);
            }
          }
        }
      };
      voice(0.42, 3, 4400, 0.6, 0.05);
      voice(0.57, 4, 4950, 0.35, 0.21);
      voice(0.71, 2, 3900, 0.28, 0.4);
      // A continuous trill that swells once per loop.
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const swell = Math.pow(Math.sin((Math.PI * t) / dur), 2);
        const am = Math.max(0, Math.sin(2 * Math.PI * 43 * t));
        d[i] += 0.15 * swell * am * Math.sin(2 * Math.PI * 6100 * t);
      }
      return normalise(d);
    }
    case 'wander': {
      const rng = makeRng(0x3a9de5);
      const dur = 40;
      const n = dur * WANDER_SR;
      const d = new Float32Array(n);
      // Integer cycle counts over the buffer make the loop seamless by construction.
      for (let c = 2; c <= 36; c++) {
        const amp = 1 / Math.pow(c, 0.7);
        const ph = rng.next() * Math.PI * 2;
        const w = (2 * Math.PI * c) / n;
        for (let i = 0; i < n; i++) d[i] += amp * Math.sin(w * i + ph);
      }
      return normalise(d, 1);
    }
  }
}

const dataCache = new Map<BufKind, Float32Array>();
const bufCache = new Map<BufKind, AudioBuffer>();

/** Shared AudioBuffer for a texture. AudioBuffers are not tied to a context, so one copy serves all. */
export function getBuffer(ctx: BaseAudioContext, kind: BufKind): AudioBuffer {
  let b = bufCache.get(kind);
  if (!b) {
    let d = dataCache.get(kind);
    if (!d) { d = bufferData(kind); dataCache.set(kind, d); }
    b = ctx.createBuffer(1, d.length, kind === 'wander' ? WANDER_SR : BUF_SR);
    b.getChannelData(0).set(d);
    bufCache.set(kind, b);
  }
  return b;
}

const impulses = new Map<number, AudioBuffer>();

/**
 * The island's shared reverb: a wide, slightly dark 2.8 s tail (an open
 * volcanic bowl with bronze in it) with a handful of early reflections.
 * Unit energy per channel so send levels are predictable.
 */
export function getImpulse(ctx: BaseAudioContext): AudioBuffer {
  // A ConvolverNode only accepts a buffer at its context's own rate (live contexts are
  // often 44.1 kHz), so the response is generated per sample rate.
  const sr = ctx.sampleRate, T = 2.8;
  const cached = impulses.get(sr);
  if (cached) return cached;
  const n = Math.floor(T * sr);
  const buf = ctx.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const rng = makeRng(0x1e7e4b + c * 7919);
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const fc = 700 + 9000 * Math.exp(-t * 2.2);
      const a = 1 - Math.exp((-2 * Math.PI * fc) / sr);
      lp += a * (rng.next() * 2 - 1 - lp);
      const pre = t < 0.012 ? 0 : Math.min(1, (t - 0.012) / 0.012);
      d[i] = lp * Math.pow(10, (-3 * t) / T) * pre;
    }
    for (let k = 0; k < 7; k++) {
      const t = 0.014 + 0.08 * Math.pow(rng.next(), 1.3);
      const amp = (0.5 - 0.05 * k) * (rng.chance(0.5) ? 1 : -1) * 0.35;
      const p = Math.floor(t * sr);
      d[p] += amp; d[p + 1] += amp * 0.5; d[p + 2] -= amp * 0.25;
    }
    let e = 0;
    for (let i = 0; i < n; i++) e += d[i] * d[i];
    const k = 1 / Math.sqrt(e);
    for (let i = 0; i < n; i++) d[i] *= k;
  }
  impulses.set(sr, buf);
  return buf;
}

const shaperCache = new Map<number, Float32Array<ArrayBuffer>>();
const shaperCurve = (drive: number): Float32Array<ArrayBuffer> => {
  const key = Math.round(drive * 20);
  let c = shaperCache.get(key);
  if (!c) {
    const k = 1 + (key / 20) * 9;
    const n = 1024;
    c = new Float32Array(n);
    const norm = Math.tanh(k);
    for (let i = 0; i < n; i++) c[i] = Math.tanh(k * ((i / (n - 1)) * 2 - 1)) / norm;
    shaperCache.set(key, c);
  }
  return c;
};

// ---------------------------------------------------------------------------
// Voice build context
// ---------------------------------------------------------------------------

/** A parameter that follows a loop's pitch: value = base * pitch^k. */
export interface Pitched { p: AudioParam; base: number; k: number }

/**
 * Everything a recipe needs to build one sound: where and when to play, a
 * seeded RNG, and the per-play variation (pitch, timing, colour).
 */
export class V {
  /** Seconds after `t` at which the last layer has finished (one-shots). */
  end = 0;
  /** Sources that run until the loop is stopped. */
  readonly srcs: AudioScheduledSourceNode[] = [];
  readonly pitched: Pitched[] = [];
  /** Random colour in [-1, 1]; nudges filter frequencies. */
  readonly col: number;
  /** Filter-frequency multiplier derived from pitch and colour. */
  readonly fmul: number;
  /** Time-stretch applied to envelopes and layer offsets (per-play timing variation). */
  readonly ts: number;

  constructor(
    readonly ctx: BaseAudioContext,
    readonly t: number,
    readonly out: AudioNode,
    readonly rng: Rng,
    readonly pitch: number,
    readonly loop: boolean,
    vary = 1,
  ) {
    this.col = rng.range(-1, 1) * vary;
    this.fmul = Math.pow(pitch, 0.6) * (1 + this.col * 0.07);
    this.ts = loop ? 1 : 1 + rng.range(-0.06, 0.06) * vary;
  }

  r(a: number, b: number): number { return this.rng.range(a, b); }
}

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------

/** Options common to noise and tone layers. Times in seconds, frequencies in Hz. */
export interface Layer {
  /** Start offset from the beginning of the sound. */
  t?: number;
  /** Peak gain. */
  g: number;
  /**
   * Envelope. `[attack, t60]`: linear attack then exponential decay reaching -60 dB after `t60`.
   * `[attack, hold, t60]`: the same with a hold. Omit (in a loop recipe) for a sustained layer.
   */
  e?: number[];
  /** Breakpoint envelope `[t0, v0, t1, v1, …]` with linear segments, values relative to `g`. Overrides `e`. */
  pts?: number[];
  /** Low-pass / high-pass / band-pass frequency: a constant, `[from, to]` or `[from, via, to]` swept over `ft`. */
  lp?: number | number[];
  hp?: number | number[];
  bp?: number | number[];
  /** Band-pass Q. */
  q?: number;
  /** Low-pass resonance in dB. */
  res?: number;
  /** Sweep time for filter (and pitch) sweeps; defaults to the envelope length. */
  ft?: number;
  /** Where the middle point of a three-point sweep sits, 0–1 (default 0.3). */
  fs?: number;
  /** Stereo position -1…1. */
  pan?: number;
  /** Destination override. */
  to?: AudioNode;
  /** Soft-clip drive 0–1. */
  drive?: number;
  /** Random amplitude flutter `[depth 0–1, rate Hz]`. */
  am?: number[];
  /** Sine tremolo `[depth 0–1, rate Hz]`. */
  trem?: number[];
  /** Sine wobble of the main filter `[cents, rate Hz]`. */
  wob?: number[];
  /** Loop only: how strongly the layer follows `setPitch` (exponent). */
  pk?: number;
  /** Loop only: fade-in time. */
  fade?: number;
}

export interface NoiseO extends Layer {
  k?: BufKind;
  /** Playback rate (constant or swept). */
  rate?: number | number[];
}

export interface ToneO extends Layer {
  /** Frequency: constant, `[from, to]` or `[from, via, to]`. */
  f: number | number[];
  w?: OscillatorType;
  /** Pitch sweep time (defaults to `ft`). */
  pt?: number;
  /** FM `[ratio, index]` or `[ratio, indexFrom, indexTo]`. */
  fm?: number[];
  /** Vibrato `[depth as a fraction of f, rate Hz]`. */
  vib?: number[];
  /** Detune in cents. */
  det?: number;
}

const F_MAX = 18000;
const clampF = (f: number): number => (f < 10 ? 10 : f > F_MAX ? F_MAX : f);

const envLength = (o: Layer): number => {
  if (o.pts) return o.pts[o.pts.length - 2];
  const e = o.e;
  if (!e) return Infinity;
  return e.length >= 3 ? e[0] + e[1] + e[2] : e[0] + e[1];
};

function applyEnv(v: V, p: AudioParam, t0: number, o: Layer): void {
  const g = o.g, s = v.ts;
  if (o.pts) {
    const pts = o.pts;
    p.setValueAtTime(pts[1] * g, t0 + pts[0] * s);
    for (let i = 2; i < pts.length; i += 2) p.linearRampToValueAtTime(pts[i + 1] * g, t0 + pts[i] * s);
    return;
  }
  const e = o.e;
  if (!e) {
    p.setValueAtTime(0, t0);
    p.linearRampToValueAtTime(g, t0 + (o.fade ?? 0.12));
    return;
  }
  const a = Math.max(0.0003, e[0] * s);
  p.setValueAtTime(0, t0);
  p.linearRampToValueAtTime(g, t0 + a);
  if (e.length >= 3) {
    const h = e[1] * s;
    p.setValueAtTime(g, t0 + a + h);
    p.setTargetAtTime(0, t0 + a + h, (e[2] * s) / 6.9);
  } else {
    p.setTargetAtTime(0, t0 + a, (e[1] * s) / 6.9);
  }
}

/** Set a parameter to a constant or schedule a 2/3-point exponential sweep. Returns the starting value. */
function sweep(p: AudioParam, spec: number | number[], t0: number, dur: number, mul: number, fs: number, clamp: boolean): number {
  const c = (x: number): number => (clamp ? clampF(x * mul) : Math.max(1e-4, x * mul));
  if (typeof spec === 'number') { p.value = c(spec); return c(spec); }
  const d = Math.max(0.002, dur);
  p.setValueAtTime(c(spec[0]), t0);
  if (spec.length === 2) {
    p.exponentialRampToValueAtTime(c(spec[1]), t0 + d);
  } else {
    p.exponentialRampToValueAtTime(c(spec[1]), t0 + d * fs);
    p.exponentialRampToValueAtTime(c(spec[2]), t0 + d);
  }
  return c(spec[0]);
}

const first = (s: number | number[]): number => (typeof s === 'number' ? s : s[0]);

/** Start a source and arrange for it to stop (one-shot) or be tracked (loop). */
function run(v: V, src: AudioScheduledSourceNode, t0: number, len: number, offset?: number): void {
  if (offset !== undefined) (src as AudioBufferSourceNode).start(t0, offset);
  else src.start(t0);
  if (Number.isFinite(len)) src.stop(t0 + len + 0.03);
  else v.srcs.push(src);
}

/** Filters → drive → flutter → envelope → pan. Returns the envelope gain node. */
function finish(v: V, input: AudioNode, o: Layer, t0: number, len: number): GainNode {
  const ctx = v.ctx;
  const ft = o.ft !== undefined ? o.ft * v.ts : Number.isFinite(len) ? len : 1;
  const fs = o.fs ?? 0.3;
  let n = input;
  let main: BiquadFilterNode | null = null;
  const filt = (type: BiquadFilterType, spec: number | number[], q: number): BiquadFilterNode => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    const base = sweep(f.frequency, spec, t0, ft, v.fmul, fs, true);
    if (v.loop && typeof spec === 'number') v.pitched.push({ p: f.frequency, base, k: o.pk ?? 0.7 });
    n.connect(f);
    n = f;
    return f;
  };
  if (o.hp !== undefined) main = filt('highpass', o.hp, 0);
  if (o.lp !== undefined) main = filt('lowpass', o.lp, o.res ?? 0);
  if (o.bp !== undefined) main = filt('bandpass', o.bp, o.q ?? 1);
  if (o.wob && main) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = o.wob[1];
    const lg = ctx.createGain();
    lg.gain.value = o.wob[0];
    lfo.connect(lg).connect(main.detune);
    run(v, lfo, t0, len);
  }
  if (o.drive) {
    const ws = ctx.createWaveShaper();
    ws.curve = shaperCurve(o.drive);
    n.connect(ws);
    n = ws;
  }
  if (o.am) {
    const ag = ctx.createGain();
    ag.gain.value = 1 - o.am[0] * 0.5;
    const lfo = ctx.createBufferSource();
    const wb = getBuffer(ctx, 'white');
    lfo.buffer = wb;
    lfo.loop = true;
    lfo.playbackRate.value = (o.am[1] * 2) / BUF_SR;
    const lg = ctx.createGain();
    lg.gain.value = o.am[0] * 0.5;
    lfo.connect(lg).connect(ag.gain);
    run(v, lfo, t0, len, v.rng.next() * wb.duration);
    n.connect(ag);
    n = ag;
  }
  if (o.trem) {
    const tg = ctx.createGain();
    tg.gain.value = 1 - o.trem[0] * 0.5;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = o.trem[1];
    const lg = ctx.createGain();
    lg.gain.value = o.trem[0] * 0.5;
    lfo.connect(lg).connect(tg.gain);
    run(v, lfo, t0, len);
    n.connect(tg);
    n = tg;
  }
  const g = ctx.createGain();
  applyEnv(v, g.gain, t0, o);
  n.connect(g);
  let tail: AudioNode = g;
  if (o.pan !== undefined && o.pan !== 0) {
    const p = ctx.createStereoPanner();
    p.pan.value = o.pan;
    g.connect(p);
    tail = p;
  }
  tail.connect(o.to ?? v.out);
  if (Number.isFinite(len)) v.end = Math.max(v.end, t0 - v.t + len);
  return g;
}

/** A filtered noise layer. */
export function noise(v: V, o: NoiseO): GainNode {
  const ctx = v.ctx;
  const t0 = v.t + (o.t ?? 0) * v.ts;
  const len = envLength(o) * v.ts;
  const kind = o.k ?? 'white';
  const buf = getBuffer(ctx, kind);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  const textured = kind !== 'white' && kind !== 'pink' && kind !== 'brown';
  const rate = o.rate ?? 1;
  const rt = o.ft !== undefined ? o.ft * v.ts : Number.isFinite(len) ? len : 1;
  const base = sweep(src.playbackRate, rate, t0, rt, textured ? Math.pow(v.pitch, 0.5) : 1, o.fs ?? 0.3, false);
  if (v.loop && textured && typeof rate === 'number') v.pitched.push({ p: src.playbackRate, base, k: o.pk ?? 0.5 });
  const g = finish(v, src, o, t0, len);
  run(v, src, t0, len, v.rng.next() * buf.duration);
  return g;
}

/** An oscillator layer, optionally FM'd, vibrato'd and filtered. */
export function tone(v: V, o: ToneO): GainNode {
  const ctx = v.ctx;
  const t0 = v.t + (o.t ?? 0) * v.ts;
  const len = envLength(o) * v.ts;
  const osc = ctx.createOscillator();
  osc.type = o.w ?? 'sine';
  const ptRaw = o.pt ?? o.ft;
  const pt = ptRaw !== undefined ? ptRaw * v.ts : Number.isFinite(len) ? len : 1;
  const f0 = sweep(osc.frequency, o.f, t0, pt, v.pitch, o.fs ?? 0.3, true);
  if (v.loop && typeof o.f === 'number') v.pitched.push({ p: osc.frequency, base: f0, k: o.pk ?? 1 });
  if (o.det) osc.detune.value = o.det;
  if (o.fm) {
    const m = ctx.createOscillator();
    m.frequency.value = clampF(f0 * o.fm[0]);
    const mg = ctx.createGain();
    if (o.fm.length >= 3) sweep(mg.gain, [o.fm[1] * f0, o.fm[2] * f0], t0, pt, 1, 0.3, false);
    else mg.gain.value = o.fm[1] * f0;
    m.connect(mg).connect(osc.frequency);
    run(v, m, t0, len);
  }
  if (o.vib) {
    const l = ctx.createOscillator();
    l.frequency.value = o.vib[1];
    const lg = ctx.createGain();
    lg.gain.value = o.vib[0] * first(o.f) * v.pitch;
    l.connect(lg).connect(osc.frequency);
    run(v, l, t0, len);
  }
  const g = finish(v, osc, o, t0, len);
  run(v, osc, t0, len);
  return g;
}

export interface ModalO {
  /** Fundamental in Hz. */
  f: number;
  /** Partials `[ratio, gain, t60, attack?]`. */
  parts: readonly (readonly number[])[];
  g: number;
  t?: number;
  /** Default attack for partials without their own. */
  a?: number;
  /** Decay multiplier applied to every partial. */
  dm?: number;
  w?: OscillatorType;
  pan?: number;
  to?: AudioNode;
}

/** A bank of decaying sine partials: bells, bars, glass, struck metal. */
export function modal(v: V, o: ModalO): void {
  const ctx = v.ctx;
  const t0 = v.t + (o.t ?? 0) * v.ts;
  let dest: AudioNode = o.to ?? v.out;
  if (o.pan !== undefined && o.pan !== 0) {
    const p = ctx.createStereoPanner();
    p.pan.value = o.pan;
    p.connect(dest);
    dest = p;
  }
  const dm = (o.dm ?? 1) * v.ts;
  for (const part of o.parts) {
    const f = o.f * part[0] * v.pitch;
    if (f > 16000 || f < 16) continue;
    const t60 = Math.max(0.01, part[2] * dm);
    const a = Math.max(0.0005, part[3] ?? o.a ?? 0.0015);
    const osc = ctx.createOscillator();
    if (o.w) osc.type = o.w;
    osc.frequency.value = f;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(o.g * part[1], t0 + a);
    g.gain.setTargetAtTime(0, t0 + a, t60 / 6.9);
    osc.connect(g).connect(dest);
    osc.start(t0);
    osc.stop(t0 + a + t60 + 0.03);
    v.end = Math.max(v.end, t0 - v.t + a + t60);
  }
}

/**
 * Call `fn` `n` times at random moments inside `[t0, t0 + span]`.
 * `bias` > 1 crowds the events toward the start (debris, shatter), < 1 toward the end.
 */
export function scatter(v: V, n: number, t0: number, span: number, bias: number, fn: (t: number, u: number, i: number) => void): void {
  for (let i = 0; i < n; i++) {
    const u = Math.pow(v.rng.next(), bias);
    fn(t0 + span * u, u, i);
  }
}

/** A tiny broadband click. */
export const click = (v: V, t: number, g: number, hp = 1500, d = 0.006): GainNode =>
  noise(v, { t, g, e: [0.0004, d], hp });

/** A water-bubble blip: a short sine chirping upward. */
export const blip = (v: V, t: number, f: number, g: number, d = 0.04, up = 1.5): GainNode =>
  tone(v, { t, f: [f, f * up], g, e: [0.002, d] });

/** A glassy ping: three inharmonic partials with fast decays. */
export const ping = (v: V, t: number, f: number, g: number, d = 0.2): void =>
  modal(v, { t, f, g, parts: [[1, 1, d], [2.32, 0.5, d * 0.6], [4.1, 0.25, d * 0.35]] });
