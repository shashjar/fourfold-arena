// The music director: a look-ahead scheduler that asks the composer for one
// bar at a time and places its notes on the audio clock.
//
// Looping states change on bar lines with a cross-fade; victory and defeat are
// stingers that start at once and hand over to `explore` when they have rung.

import { makeRng, type Rng } from '../core/math';
import { INSTR_GAIN, INSTR_PAN, INSTR_REVERB, playInstr } from './instruments';
import { Composer, type Instr, type LoopingState, type MusicState, type ScoreNote } from './score';
import { V } from './synth';

export type { MusicState } from './score';

/** What the director needs from the engine core. */
export interface MusicHost {
  readonly ctx: BaseAudioContext;
  readonly g: { music: GainNode; sendMusic: GainNode };
  readonly offline: boolean;
}

type BusKey = LoopingState | 'stinger';

/** Mix level of each state, set from the offline loudness measurements. */
const STATE_LEVEL: Record<BusKey, number> = { menu: 0.85, explore: 1, tension: 1, combat: 1, stinger: 1.1 };

interface StateBus {
  gain: GainNode;
  send: GainNode;
  instr: Map<Instr, GainNode>;
}

const isLooping = (s: MusicState): s is LoopingState => s === 'menu' || s === 'explore' || s === 'tension' || s === 'combat';

export class Music {
  private readonly composer: Composer;
  private readonly rng: Rng;
  private readonly buses = new Map<BusKey, StateBus>();
  private requested: MusicState = 'none';
  private pending: MusicState | null = null;
  /** The state currently being generated. */
  private cur: LoopingState | null = null;
  /** Audio time of the next bar line. */
  private nextBar = 0;
  private intensity = 0.5;
  /** Number of bars scheduled so far (for tests and the demo). */
  bars = 0;

  constructor(private readonly host: MusicHost, seed: number) {
    this.composer = new Composer(seed);
    this.rng = makeRng(seed ^ 0x1234567);
  }

  /** The state the score is in right now (stingers report the `explore` that follows them). */
  get state(): MusicState { return this.cur ?? 'none'; }

  set(state: MusicState, intensity?: number): void {
    if (typeof intensity === 'number' && Number.isFinite(intensity)) this.intensity = Math.max(0, Math.min(1, intensity));
    if (state === this.requested) return;
    this.requested = state;
    this.pending = state;
  }

  private bus(key: BusKey): StateBus {
    let b = this.buses.get(key);
    if (!b) {
      const ctx = this.host.ctx;
      const gain = ctx.createGain(), send = ctx.createGain();
      gain.gain.value = 0;
      send.gain.value = 0;
      gain.connect(this.host.g.music);
      send.connect(this.host.g.sendMusic);
      b = { gain, send, instr: new Map() };
      this.buses.set(key, b);
    }
    return b;
  }

  private instrBus(key: BusKey, instr: Instr): GainNode {
    const b = this.bus(key);
    let n = b.instr.get(instr);
    if (!n) {
      const ctx = this.host.ctx;
      n = ctx.createGain();
      n.gain.value = INSTR_GAIN[instr] * STATE_LEVEL[key] * MUSIC_GAIN;
      const pan = ctx.createStereoPanner();
      pan.pan.value = INSTR_PAN[instr];
      n.connect(pan).connect(b.gain);
      const s = ctx.createGain();
      s.gain.value = INSTR_REVERB[instr];
      pan.connect(s).connect(b.send);
      b.instr.set(instr, n);
    }
    return n;
  }

  private fade(key: BusKey, target: number, at: number, tau: number): void {
    const b = this.bus(key);
    for (const g of [b.gain, b.send]) {
      g.gain.cancelScheduledValues(at);
      g.gain.setTargetAtTime(target, at, tau);
    }
  }

  private note(key: BusKey, n: ScoreNote, barTime: number): void {
    const v = new V(this.host.ctx, barTime + n.t, this.instrBus(key, n.instr), this.rng, 1, false, 0);
    playInstr(v, n.instr, n.midi, n.vel, n.dur);
  }

  private fadeIn(state: LoopingState, at: number): void {
    // Pulsed states must be fully up for their first downbeat; the quiet ones can drift in.
    if (state === 'combat' || state === 'tension') this.fade(state, 1, at - 0.06, 0.02);
    else this.fade(state, 1, at, 0.5);
  }

  /** Schedule whatever falls inside the look-ahead window. Call every frame (or at least a few times a second). */
  tick(now: number): void {
    const hidden = !this.host.offline && typeof document !== 'undefined' && document.hidden;
    const ahead = hidden ? 1.6 : 0.4;

    if (this.pending !== null) {
      const p = this.pending;
      if (p === 'none') {
        for (const key of this.buses.keys()) this.fade(key, 0, now, 0.5);
        this.cur = null;
        this.pending = null;
      } else if (p === 'victory' || p === 'defeat') {
        const at = now + 0.06;
        for (const key of this.buses.keys()) if (key !== 'stinger') this.fade(key, 0, at, 0.1);
        const st = this.composer.stinger(p);
        this.fade('stinger', 1, at - 0.05, 0.01);
        for (const n of st.notes) this.note('stinger', n, at);
        // The world returns: explore begins as the stinger settles.
        this.composer.enter('explore');
        this.cur = 'explore';
        this.nextBar = at + st.seconds;
        this.fade('explore', 1, this.nextBar, 0.8);
        this.pending = null;
      } else if (this.cur === null) {
        this.composer.enter(p);
        this.cur = p;
        this.nextBar = now + 0.1;
        this.fade(p, 1, now, 0.03);
        this.pending = null;
      } else if (p === this.cur) {
        this.pending = null;
      } else if (this.nextBar - now > 1) {
        // Waiting out a stinger, but something else is needed: come in early.
        this.nextBar = now + 0.4;
      }
    }

    if (this.cur && this.nextBar < now - 0.25) this.nextBar = now + 0.05; // the clock jumped (tab was asleep)

    let guard = 0;
    while (this.cur && this.nextBar < now + ahead && guard++ < 16) {
      const p = this.pending;
      if (p !== null && isLooping(p) && p !== this.cur) {
        const from = this.cur;
        const tau = Math.min(0.9, Math.max(0.3, this.composer.barSeconds(from) * 0.35));
        this.fade(from, 0, this.nextBar, tau);
        this.composer.enter(p);
        this.fadeIn(p, this.nextBar);
        this.cur = p;
        this.pending = null;
      }
      const bar = this.composer.nextBar(this.cur, this.intensity);
      for (const n of bar.notes) this.note(this.cur, n, this.nextBar);
      this.nextBar += bar.seconds;
      this.bars++;
    }
  }
}

/** Overall level of the score relative to full scale. */
const MUSIC_GAIN = 0.72;
