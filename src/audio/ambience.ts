// The ambience director: continuous layers cross-faded from an AmbienceState,
// plus the small events (birds, insects, drips, far bells, distant thunder)
// that keep the bed from ever sounding like a loop.
//
// Layers are built when they first become audible and torn down a few seconds
// after they fall silent, so a calm meadow costs a handful of nodes.

import { clamp01, damp, type Rng } from '../core/math';
import type { BellSize } from './bells';
import { MODES, ladder, noteToFreq } from './scale';
import { getBuffer, type BufKind } from './synth';

export interface AmbienceState {
  region: 'bowl' | 'reedcrown' | 'kiln' | 'terraces' | 'drumhead' | 'green' | 'coast' | 'fen' | 'grove';
  /** 0 at the lake, 1 on the rim. Values above 1.5 are read as metres (160 m = 1). */
  altitude: number;
  /** Nearness of open or running water, 0–1. */
  water: number;
  waterfall: number;
  lava: number;
  wind: number;
  rain: number;
  /** 0 = day, 1 = night. */
  night: number;
  underwater: number;
  /** How often distant thunder rolls, 0–1. */
  thunder: number;
}

export type RegionId = AmbienceState['region'];
export const REGIONS: readonly RegionId[] = ['bowl', 'reedcrown', 'kiln', 'terraces', 'drumhead', 'green', 'coast', 'fen', 'grove'];

type NumKey = Exclude<keyof AmbienceState, 'region'>;
const NUM_KEYS: readonly NumKey[] = ['altitude', 'water', 'waterfall', 'lava', 'wind', 'rain', 'night', 'underwater', 'thunder'];

export const DEFAULT_AMBIENCE: AmbienceState = {
  region: 'green', altitude: 0.2, water: 0, waterfall: 0, lava: 0, wind: 0.35, rain: 0, night: 0, underwater: 0, thunder: 0,
};

/** How each region colours the shared layers. */
interface RegionMix {
  wind: number; whistle: number; foliage: number; birds: number; insects: number; water: number;
  /** How often a far bell drifts in. */
  bells: number;
  /** Low-pass on the whole surface bed, Hz. */
  lp: number;
  /** Overall bed gain. */
  gain: number;
}

export const REGION_MIX: Record<RegionId, RegionMix> = {
  bowl:      { wind: 0.8,  whistle: 0.5, foliage: 0.3,  birds: 0.5,  insects: 0.6,  water: 1.2, bells: 1.0, lp: 20000, gain: 1 },
  reedcrown: { wind: 1.3,  whistle: 1.6, foliage: 0.2,  birds: 0.3,  insects: 0.3,  water: 0.6, bells: 0.8, lp: 20000, gain: 1 },
  kiln:      { wind: 0.6,  whistle: 0.3, foliage: 0.0,  birds: 0.0,  insects: 0.15, water: 0.3, bells: 0.4, lp: 12000, gain: 1 },
  terraces:  { wind: 0.9,  whistle: 0.5, foliage: 0.9,  birds: 1.0,  insects: 0.9,  water: 0.9, bells: 0.9, lp: 20000, gain: 1 },
  drumhead:  { wind: 1.2,  whistle: 0.9, foliage: 0.1,  birds: 0.2,  insects: 0.4,  water: 0.5, bells: 0.7, lp: 20000, gain: 1 },
  green:     { wind: 0.7,  whistle: 0.3, foliage: 1.3,  birds: 1.4,  insects: 1.2,  water: 0.8, bells: 0.7, lp: 18000, gain: 1 },
  coast:     { wind: 1.2,  whistle: 0.7, foliage: 0.2,  birds: 0.5,  insects: 0.3,  water: 1.0, bells: 0.6, lp: 20000, gain: 1 },
  fen:       { wind: 0.5,  whistle: 0.2, foliage: 0.6,  birds: 0.6,  insects: 1.5,  water: 1.0, bells: 0.5, lp: 15000, gain: 1 },
  grove:     { wind: 0.25, whistle: 0.1, foliage: 0.35, birds: 0.15, insects: 0.2,  water: 0.5, bells: 0.3, lp: 2400,  gain: 0.7 },
};

interface TexOpts {
  rate?: number; hp?: number; lp?: number; bp?: number; q?: number; pan?: number;
  /** Random gusting of the level `[depth 0–1, speed]` (speed 1 ≈ 0.05–0.9 Hz). */
  gust?: [number, number];
  /** Random drift of the filter `[cents, speed]`. */
  drift?: [number, number];
  /** Slow sine swell `[depth 0–1, period seconds]`. */
  swell?: [number, number];
}

/** Builder for one continuous layer: a few textures mixed into one level control. */
class LayerBuilder {
  readonly srcs: AudioScheduledSourceNode[] = [];
  readonly level: GainNode;

  constructor(private readonly ctx: BaseAudioContext, private readonly t: number, private readonly rng: Rng) {
    this.level = ctx.createGain();
    this.level.gain.value = 0;
  }

  private wander(speed: number, depth: number, target: AudioParam): void {
    const buf = getBuffer(this.ctx, 'wander');
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.playbackRate.value = speed * (0.9 + this.rng.next() * 0.2);
    const g = this.ctx.createGain();
    g.gain.value = depth;
    s.connect(g).connect(target);
    s.start(this.t, this.rng.next() * buf.duration);
    this.srcs.push(s);
  }

  tex(kind: BufKind, gain: number, o: TexOpts = {}): this {
    const ctx = this.ctx;
    const buf = getBuffer(ctx, kind);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = o.rate ?? 1;
    let n: AudioNode = src;
    let main: BiquadFilterNode | null = null;
    const filt = (type: BiquadFilterType, f: number, q: number): void => {
      const b = ctx.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      n.connect(b);
      n = b;
      main = b;
    };
    if (o.hp !== undefined) filt('highpass', o.hp, 0);
    if (o.lp !== undefined) filt('lowpass', o.lp, 0);
    if (o.bp !== undefined) filt('bandpass', o.bp, o.q ?? 1);
    if (o.drift && main) this.wander(o.drift[1], o.drift[0], (main as BiquadFilterNode).detune);
    const g = ctx.createGain();
    g.gain.value = gain;
    if (o.gust) {
      g.gain.value = gain * (1 - o.gust[0] * 0.5);
      this.wander(o.gust[1], gain * o.gust[0] * 0.5, g.gain);
    }
    n.connect(g);
    n = g;
    if (o.swell) {
      const sg = ctx.createGain();
      sg.gain.value = 1 - o.swell[0] * 0.5;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 1 / o.swell[1];
      const lg = ctx.createGain();
      lg.gain.value = o.swell[0] * 0.5;
      lfo.connect(lg).connect(sg.gain);
      lfo.start(this.t);
      this.srcs.push(lfo);
      n.connect(sg);
      n = sg;
    }
    if (o.pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = o.pan;
      n.connect(p);
      n = p;
    }
    n.connect(this.level);
    src.start(this.t, this.rng.next() * buf.duration);
    this.srcs.push(src);
    return this;
  }
}

/** One continuous layer with lazy construction and teardown. */
class AmbLayer {
  private built: LayerBuilder | null = null;
  private idle = 0;
  private lvl = -1;

  constructor(private readonly make: (b: LayerBuilder) => void, private readonly dest: () => AudioNode) {}

  set(x: number, ctx: BaseAudioContext, rng: Rng, now: number, dt: number, snap: boolean, offline: boolean): void {
    if (x > 0.002) {
      this.idle = 0;
      if (!this.built) {
        this.built = new LayerBuilder(ctx, now, rng);
        this.make(this.built);
        this.built.level.connect(this.dest());
        this.lvl = -1;
      }
    } else if (this.built) {
      this.idle += dt;
      if (this.idle > 3) {
        for (const s of this.built.srcs) { try { s.stop(now + 0.05); } catch { /* ignore */ } }
        // Offline, the graph is rendered after all scheduling: leave it connected (its level is already zero).
        if (!offline) this.built.level.disconnect();
        this.built = null;
        return;
      }
    }
    if (this.built && Math.abs(x - this.lvl) > 0.002) {
      if (snap) this.built.level.gain.setValueAtTime(x, now);
      else this.built.level.gain.setTargetAtTime(x, now, 0.4);
      this.lvl = x;
    }
  }

  get active(): boolean { return this.built !== null; }
}

/** What the director needs from the engine core. */
export interface AmbienceHost {
  readonly ctx: BaseAudioContext;
  readonly offline: boolean;
  readonly g: { ambience: GainNode };
  playAmbient(id: string, o: { pan: number; volume: number; pitch?: number; lowpass?: number; rev?: number }): void;
  bellAmbient(note: number, size: BellSize, volume: number, pan: number, lowpass: number, delay?: number): void;
}

const BIRD_CALLS = ['amb.bird.chirp', 'amb.bird.chirp', 'amb.bird.trill', 'amb.bird.whistle'];

export class Ambience {
  /** Where surface (above-water) ambient voices connect. */
  readonly input: GainNode;
  private readonly surfaceLp: BiquadFilterNode;
  private readonly target: AmbienceState = { ...DEFAULT_AMBIENCE };
  private readonly cur: Record<NumKey, number>;
  private readonly w: Record<RegionId, number>;
  private readonly layers: Record<string, AmbLayer>;
  private readonly timers: Record<string, number | undefined> = {};
  private enabled = false;
  private snapNext = true;
  private acc = 0;

  constructor(private readonly host: AmbienceHost, private readonly rng: Rng) {
    const ctx = host.ctx;
    this.input = ctx.createGain();
    this.surfaceLp = ctx.createBiquadFilter();
    this.surfaceLp.type = 'lowpass';
    this.surfaceLp.Q.value = 0;
    this.surfaceLp.frequency.value = 20000;
    this.input.connect(this.surfaceLp).connect(host.g.ambience);

    this.cur = { altitude: 0, water: 0, waterfall: 0, lava: 0, wind: 0, rain: 0, night: 0, underwater: 0, thunder: 0 };
    this.w = { bowl: 0, reedcrown: 0, kiln: 0, terraces: 0, drumhead: 0, green: 0, coast: 0, fen: 0, grove: 0 };

    const surface = (): AudioNode => this.input;
    const direct = (): AudioNode => host.g.ambience;
    const L = (make: (b: LayerBuilder) => void, dest = surface): AmbLayer => new AmbLayer(make, dest);
    const pipeNotes = [62, 69, 76];

    this.layers = {
      windLow: L((b) => b
        .tex('pink', 1, { bp: 380, q: 0.6, gust: [0.7, 1], drift: [500, 0.7] })
        .tex('brown', 0.6, { lp: 180, gust: [0.5, 0.6] })),
      windHigh: L((b) => b
        .tex('white', 0.5, { bp: 1700, q: 0.9, gust: [0.75, 1.3], drift: [600, 0.9], pan: -0.3 })
        .tex('white', 0.3, { hp: 5000, gust: [0.8, 1.7], pan: 0.3 })),
      whistle: L((b) => b
        .tex('white', 1, { bp: 1900, q: 24, gust: [0.95, 1.9], drift: [500, 1.1], pan: -0.4 })
        .tex('white', 0.8, { bp: 2900, q: 28, gust: [0.95, 2.3], drift: [400, 1.4], pan: 0.4 })),
      foliage: L((b) => b
        .tex('white', 0.6, { hp: 3200, lp: 9000, gust: [0.85, 1.5], pan: -0.2 })
        .tex('pink', 0.4, { bp: 5200, q: 0.9, gust: [0.8, 2.1], pan: 0.3 })),
      lap: L((b) => b
        .tex('pink', 1, { bp: 520, q: 1, gust: [0.9, 4], drift: [300, 2] })
        .tex('bubble', 0.35, { rate: 0.8, gust: [0.7, 3] })
        .tex('white', 0.1, { hp: 4000, gust: [0.9, 4.4] })),
      surf: L((b) => b
        .tex('pink', 1.2, { lp: 1400, hp: 120, swell: [0.85, 8.3], gust: [0.5, 1.5] })
        .tex('white', 0.35, { hp: 2500, lp: 8000, swell: [0.95, 8.3], gust: [0.4, 2] })
        .tex('brown', 0.8, { lp: 150, swell: [0.6, 8.3] })),
      waterfall: L((b) => b
        .tex('pink', 1, { lp: 6000, hp: 140, pan: -0.3 })
        .tex('white', 0.3, { hp: 2500, lp: 9000, gust: [0.3, 3], pan: 0.3 })
        .tex('brown', 0.9, { lp: 240, gust: [0.4, 2] })),
      lava: L((b) => b
        .tex('brown', 0.7, { lp: 220, gust: [0.5, 1.5] })
        .tex('gurgle', 0.9, { lp: 700 })
        .tex('gurgle', 0.4, { rate: 1.6, lp: 900, pan: 0.4 })
        .tex('crackle', 0.15, { hp: 2500, rate: 0.6, pan: -0.4 })),
      rain: L((b) => b
        .tex('white', 0.5, { hp: 2200, lp: 9500, gust: [0.3, 2] })
        .tex('rain', 0.8, { hp: 1500, pan: -0.3 })
        .tex('rain', 0.6, { rate: 0.8, pan: 0.3 })
        .tex('pink', 0.35, { bp: 450, q: 0.7 })),
      insects: L((b) => b
        .tex('cricket', 0.7, { pan: -0.5, gust: [0.5, 0.8] })
        .tex('cricket', 0.55, { rate: 0.88, pan: 0.5, gust: [0.5, 1.1] })),
      underwater: L((b) => b
        .tex('brown', 0.8, { lp: 320, gust: [0.5, 1.2] })
        .tex('bubble', 0.45, { rate: 0.45, lp: 700, gust: [0.8, 2] })
        .tex('gurgle', 0.3, { rate: 0.5, lp: 300 }), direct),
      reed: L((b) => {
        pipeNotes.forEach((m, i) => {
          const f = noteToFreq(m);
          b.tex('pink', 1.4, { bp: f, q: 45, gust: [0.97, 1.3 + i * 0.4], pan: (i - 1) * 0.5 });
          b.tex('white', 0.7, { bp: f * 2, q: 55, gust: [0.97, 1.7 + i * 0.3], pan: (1 - i) * 0.4 });
        });
      }),
      kiln: L((b) => b
        .tex('crackle', 2.4, { rate: 0.55, hp: 1300, pan: -0.3 })
        .tex('crackle', 1.2, { rate: 0.8, hp: 2600, pan: 0.4 })
        .tex('brown', 0.6, { lp: 200, gust: [0.4, 0.8] })
        .tex('white', 0.08, { bp: 4800, q: 1, gust: [0.7, 1.2], pan: 0.3 })),
      drumhead: L((b) => b
        .tex('brown', 1.3, { bp: 62, q: 7, gust: [0.9, 1.6] })
        .tex('brown', 0.9, { bp: 93, q: 9, gust: [0.9, 2.2] })
        .tex('pink', 0.25, { bp: 240, q: 2, gust: [0.9, 1.9] })),
      fen: L((b) => b
        .tex('gurgle', 0.5, { rate: 0.8, lp: 500 })
        .tex('cricket', 0.25, { rate: 0.5, lp: 3500, pan: 0.4 })
        .tex('bubble', 0.2, { rate: 0.6, gust: [0.8, 2] })),
      grove: L((b) => b.tex('pink', 0.5, { lp: 500, gust: [0.5, 0.5] })),
      terraces: L((b) => b
        .tex('bubble', 0.5, { rate: 1.4, gust: [0.5, 3] })
        .tex('white', 0.12, { bp: 3000, q: 0.8, gust: [0.6, 3.5] })),
      bowl: L((b) => b.tex('brown', 1, { bp: 118, q: 3.5, gust: [0.8, 1] })),
    };
  }

  /** Merge new values into the target state. The first call switches the ambience on. */
  set(p: Partial<AmbienceState>): void {
    if (!p) return;
    if (p.region !== undefined && (REGIONS as readonly string[]).includes(p.region)) this.target.region = p.region;
    for (const k of NUM_KEYS) {
      const v = p[k];
      if (typeof v === 'number' && Number.isFinite(v)) {
        this.target[k] = k === 'altitude' ? clamp01(v > 1.5 ? v / 160 : v) : clamp01(v);
      }
    }
    this.enabled = true;
  }

  /** Jump straight to the target on the next update (used when rendering offline). */
  snap(): void { this.snapNext = true; }

  /** Names of the continuous layers currently built. */
  activeLayers(): string[] {
    return Object.keys(this.layers).filter((k) => this.layers[k].active);
  }

  update(now: number, dt: number): void {
    if (!this.enabled) return;
    this.acc += dt;
    if (this.acc < 0.08 && !this.snapNext) return;
    const step = this.acc;
    this.acc = 0;
    const snap = this.snapNext;
    this.snapNext = false;

    const c = this.cur, w = this.w;
    for (const k of NUM_KEYS) c[k] = snap ? this.target[k] : damp(c[k], this.target[k], 1.5, step);
    const m: RegionMix = { wind: 0, whistle: 0, foliage: 0, birds: 0, insects: 0, water: 0, bells: 0, lp: 0, gain: 0 };
    let wsum = 0;
    for (const r of REGIONS) {
      const goal = r === this.target.region ? 1 : 0;
      w[r] = snap ? goal : damp(w[r], goal, 0.8, step);
      wsum += w[r];
    }
    for (const r of REGIONS) {
      const k = w[r] / (wsum || 1);
      const mix = REGION_MIX[r];
      m.wind += k * mix.wind; m.whistle += k * mix.whistle; m.foliage += k * mix.foliage; m.birds += k * mix.birds;
      m.insects += k * mix.insects; m.water += k * mix.water; m.bells += k * mix.bells; m.gain += k * mix.gain;
      m.lp += k * Math.log(mix.lp);
    }
    const lp = Math.exp(m.lp);
    const tau = snap ? 0.001 : 0.5;
    this.surfaceLp.frequency.setTargetAtTime(lp, now, tau);
    this.input.gain.setTargetAtTime(m.gain * (1 - 0.92 * c.underwater), now, tau);

    // The air is never perfectly still: even a calm day keeps a faint bed.
    const alt = c.altitude, wind = 0.1 + 0.9 * c.wind;
    const levels: Record<string, number> = {
      windLow: wind * m.wind * (1 - 0.55 * alt) * LEVEL.windLow,
      windHigh: wind * m.wind * (0.2 + 0.8 * alt) * LEVEL.windHigh,
      whistle: Math.pow(wind, 1.5) * m.whistle * (0.15 + 0.85 * alt) * LEVEL.whistle,
      foliage: (0.25 + 0.75 * wind) * m.foliage * (1 - 0.7 * alt) * LEVEL.foliage,
      lap: c.water * m.water * (1 - 0.7 * w.coast) * LEVEL.lap,
      surf: w.coast * (0.5 + 0.5 * c.water) * LEVEL.surf,
      waterfall: c.waterfall * LEVEL.waterfall,
      lava: c.lava * LEVEL.lava,
      rain: c.rain * LEVEL.rain,
      insects: c.night * m.insects * (1 - 0.6 * c.rain) * LEVEL.insects,
      underwater: c.underwater * LEVEL.underwater,
      reed: w.reedcrown * (0.25 + 0.75 * wind) * LEVEL.reed,
      kiln: w.kiln * LEVEL.kiln,
      drumhead: w.drumhead * (0.3 + 0.7 * wind) * LEVEL.drumhead,
      fen: w.fen * LEVEL.fen,
      grove: w.grove * LEVEL.grove,
      terraces: w.terraces * LEVEL.terraces,
      bowl: w.bowl * LEVEL.bowl,
    };
    for (const k in this.layers) this.layers[k].set(levels[k] ?? 0, this.host.ctx, this.rng, now, step, snap, this.host.offline);

    // Events. Rates are per second.
    const dry = 1 - 0.8 * c.rain, up = 1 - c.underwater;
    const day = 1 - c.night;
    this.poll('bird', day * m.birds * dry * up * 0.3, now, 0.5, () => {
      const far = this.rng.next();
      this.host.playAmbient(this.rng.pick(BIRD_CALLS), { pan: this.rng.range(-0.9, 0.9), volume: 0.35 + 0.65 * (1 - far), lowpass: 4000 + 9000 * (1 - far), rev: 0.25 + 0.4 * far });
    });
    this.poll('caw', day * (w.kiln * 0.02 + w.drumhead * 0.05 + w.coast * 0.06 + w.reedcrown * 0.04) * dry * up, now, 3, () => {
      this.host.playAmbient('amb.bird.caw', { pan: this.rng.range(-0.9, 0.9), volume: this.rng.range(0.3, 0.7), lowpass: 5000, rev: 0.6 });
    });
    this.poll('owl', c.night * m.birds * dry * up * 0.045, now, 5, () => {
      this.host.playAmbient('amb.owl', { pan: this.rng.range(-0.9, 0.9), volume: this.rng.range(0.4, 0.8), lowpass: 4000, rev: 0.6 });
    });
    this.poll('frog', w.fen * (0.25 + 0.75 * c.night) * up * 0.6, now, 0.25, () => {
      this.host.playAmbient('amb.frog', { pan: this.rng.range(-0.9, 0.9), volume: this.rng.range(0.3, 0.9), lowpass: this.rng.range(3000, 9000) });
    });
    this.poll('drip', (w.fen * 0.5 + w.grove * 0.06 + w.terraces * 0.12 + c.rain * 0.3) * up, now, 0.15, () => {
      this.host.playAmbient('amb.drip', { pan: this.rng.range(-0.9, 0.9), volume: this.rng.range(0.3, 0.8), lowpass: 9000 });
    });
    this.poll('ember', (w.kiln * 0.6 + c.lava * 0.5) * up, now, 0.1, () => {
      this.host.playAmbient('amb.ember', { pan: this.rng.range(-0.9, 0.9), volume: this.rng.range(0.25, 0.8), lowpass: this.rng.range(5000, 12000), rev: 0.15 });
    });
    this.poll('lavapop', c.lava * up * 1.0, now, 0.15, () => {
      this.host.playAmbient('amb.lavapop', { pan: this.rng.range(-0.8, 0.8), volume: this.rng.range(0.4, 0.9), lowpass: 6000, rev: 0.15 });
    });
    this.poll('thunder', c.thunder * 0.11, now, 4, () => {
      this.host.playAmbient('thunder.far', { pan: this.rng.range(-0.7, 0.7), volume: this.rng.range(0.5, 1) * (0.5 + 0.5 * c.thunder), lowpass: 3000, rev: 0.7 });
    });
    this.poll('lap', c.water * m.water * up * 0.3, now, 0.6, () => {
      this.host.playAmbient('amb.lap', { pan: this.rng.range(-0.9, 0.9), volume: this.rng.range(0.4, 0.9), lowpass: 7000 });
    });
    this.poll('leaf', m.foliage * (0.3 + 0.7 * wind) * up * 0.25, now, 0.3, () => {
      this.host.playAmbient('amb.leaf', { pan: this.rng.range(-0.9, 0.9), volume: this.rng.range(0.3, 0.8), lowpass: 12000, rev: 0.1 });
    });
    this.poll('insect', (c.night * m.insects * 0.1 + w.fen * 0.08 + w.green * day * 0.05) * dry * up, now, 1.5, () => {
      this.host.playAmbient('amb.insect', { pan: this.rng.range(-0.9, 0.9), volume: this.rng.range(0.3, 0.7), lowpass: 12000, rev: 0.1 });
    });
    this.poll('pipe', (w.reedcrown * 0.1 + w.bowl * 0.012 + w.drumhead * 0.012) * wind * up, now, 2, () => {
      this.host.playAmbient('amb.pipe', { pan: this.rng.range(-0.8, 0.8), volume: this.rng.range(0.4, 0.9), lowpass: 8000, rev: 0.6 });
    });
    this.poll('bell', m.bells * (0.4 + 0.6 * wind) * up * 0.035, now, 6, () => this.farBell());
  }

  /** A bell, or two a fifth apart, carried over from somewhere else on the island. */
  private farBell(): void {
    const low = this.rng.chance(0.35);
    const size: BellSize = low ? 'shrine' : 'chime';
    const notes = low ? ladder(MODES.open, 45, 62) : ladder(MODES.open, 62, 86);
    const i = this.rng.int(0, notes.length - 1);
    const pan = this.rng.range(-0.8, 0.8);
    const vol = this.rng.range(0.35, 0.8);
    const lp = this.rng.range(1800, 4500);
    this.host.bellAmbient(notes[i], size, vol, pan, lp);
    if (this.rng.chance(0.3)) {
      const j = Math.min(notes.length - 1, i + this.rng.pick([2, 3]));
      this.host.bellAmbient(notes[j], size, vol * 0.8, pan, lp, this.rng.range(0.6, 1.6));
    }
  }

  /** Poisson event timer: fires `fire` at about `rate` per second, never closer than `minGap`. */
  private poll(name: string, rate: number, now: number, minGap: number, fire: () => void): void {
    if (rate <= 1e-4) { this.timers[name] = undefined; return; }
    let t = this.timers[name];
    const wait = (): number => -Math.log(1 - this.rng.next()) / rate;
    if (t === undefined) t = now + wait() * 0.7;
    else if (t - now > 4 / rate) t = now + 4 / rate;
    if (now >= t) {
      fire();
      t = now + Math.max(minGap, wait());
    }
    this.timers[name] = t;
  }
}

/** Layer levels at full strength; set from the offline loudness measurements. */
const LEVEL: Record<string, number> = {
  windLow: 0.5, windHigh: 0.24, whistle: 0.2, foliage: 0.18, lap: 0.4, surf: 0.27, waterfall: 0.45, lava: 0.4, rain: 0.23,
  insects: 0.2, underwater: 0.32, reed: 0.25, kiln: 0.3, drumhead: 0.4, fen: 0.35, grove: 0.5, terraces: 0.2, bowl: 0.15,
};
