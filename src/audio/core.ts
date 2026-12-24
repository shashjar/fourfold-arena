// The context-bound engine: graph, voices, loops, bells, plus the ambience
// and music directors. One Core lives on the live AudioContext; short-lived
// Cores on OfflineAudioContexts render sounds for analysis and tests.

import { hashString, makeRng, type Rng, type Vec3 } from '../core/math';
import { Ambience, type AmbienceState } from './ambience';
import { strikeBell, type BellSize } from './bells';
import { BELL_META, getRecipe } from './catalogue';
import { buildGraph, type Graph, type GraphOptions, type Volumes } from './graph';
import { targetLoudness, trimFor } from './levels';
import { Music, type MusicState } from './music';
import type { Recipe } from './registry';
import { noteToFreq } from './scale';
import { V } from './synth';
import { airCutoff, distanceGain, pickSteal, RateLimiter } from './voices';

export interface PlayOptions { pos?: Vec3; volume?: number; pitch?: number; delay?: number; seed?: number }
export interface LoopOptions { pos?: Vec3; volume?: number; pitch?: number }
export interface BellOptions { pos?: Vec3; volume?: number; size?: BellSize; cracked?: boolean; delay?: number }

export interface LoopHandle {
  setPos(pos: Vec3): void;
  setVolume(volume: number): void;
  setPitch(pitch: number): void;
  stop(fadeSeconds?: number): void;
}

/** Total voice budget; loops count against it but are never stolen. */
export const MAX_VOICES = 32;
const MIN_ONE_SHOTS = 12;
const MAX_AMBIENT_VOICES = 10;
/** Sounds whose estimated level falls below this (dB) are not started at all. */
const INAUDIBLE_DB = -62;

interface Chain {
  out: GainNode;
  /** Last node before the bus, for disconnecting. */
  tail: AudioNode;
  panner: PannerNode | null;
  air: BiquadFilterNode | null;
  send: GainNode | null;
  sendBase: number;
}

interface Voice extends Chain {
  id: string;
  start: number;
  end: number;
  level: number;
}

interface LiveLoop extends Chain {
  v: V;
  trim: number;
  reach: number;
}

const copy = (p: Vec3): Vec3 => ({ x: p.x, y: p.y, z: p.z });
const finite = (x: number | undefined, fallback: number): number => (typeof x === 'number' && Number.isFinite(x) ? x : fallback);

/** A sustained sound. Exists before the context is unlocked and starts sounding once it is. */
export class Loop implements LoopHandle {
  core: Core | null = null;
  live: LiveLoop | null = null;
  stopped = false;
  pos: Vec3 | undefined;
  volume: number;
  pitch: number;

  constructor(readonly id: string, opts?: LoopOptions) {
    this.pos = opts?.pos ? copy(opts.pos) : undefined;
    this.volume = Math.max(0, finite(opts?.volume, 1));
    this.pitch = Math.max(0.05, finite(opts?.pitch, 1));
  }

  setPos(pos: Vec3): void {
    if (!pos || this.stopped) return;
    const wasSpatial = this.pos !== undefined;
    this.pos = copy(pos);
    try { this.core?.loopMoved(this, wasSpatial); } catch { /* never throw into gameplay */ }
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, finite(volume, this.volume));
    try { this.core?.loopVolume(this); } catch { /* ignore */ }
  }

  setPitch(pitch: number): void {
    this.pitch = Math.max(0.05, finite(pitch, this.pitch));
    try { this.core?.loopPitch(this, 0.05); } catch { /* ignore */ }
  }

  stop(fadeSeconds = 0.15): void {
    if (this.stopped) return;
    this.stopped = true;
    try { this.core?.loopStop(this, Math.max(0.01, finite(fadeSeconds, 0.15))); } catch { /* ignore */ }
  }
}

export interface CoreOptions extends GraphOptions {
  /** Offline cores are driven by a manual clock instead of `currentTime`. */
  offline: boolean;
  seed?: number;
}

export class Core {
  readonly g: Graph;
  readonly ambience: Ambience;
  readonly music: Music;
  readonly offline: boolean;
  /** Manual clock for offline rendering. */
  clock = 0;
  /** End time (relative to its start) of the most recently built one-shot; used to size offline renders. */
  lastLength = 0;

  private readonly voices: Voice[] = [];
  private readonly ambVoices: Voice[] = [];
  private readonly loops = new Set<Loop>();
  private readonly dying: { nodes: AudioNode[]; at: number }[] = [];
  private readonly limiter = new RateLimiter();
  private readonly hashes = new Map<string, number>();
  private readonly listener: Vec3 = { x: 0, y: 0, z: 0 };
  private seq: number;
  private readonly hasReverb: boolean;
  readonly rng: Rng;

  constructor(readonly ctx: BaseAudioContext, opts: CoreOptions) {
    this.offline = opts.offline;
    this.hasReverb = opts.reverb;
    this.g = buildGraph(ctx, opts);
    const seed = opts.seed ?? ((Math.random() * 0x7fffffff) | 0);
    this.seq = seed | 0;
    this.rng = makeRng(seed ^ 0x51ed270b);
    this.ambience = new Ambience(this, makeRng(seed ^ 0x2545f491));
    this.music = new Music(this, seed ^ 0x6c8e9cf5);
  }

  now(): number { return this.offline ? this.clock : this.ctx.currentTime; }

  /** Number of voices currently allocated (one-shots + loops). */
  get voiceCount(): number { return this.voices.length + this.liveLoops(); }

  // -------------------------------------------------------------------------
  // Mix state
  // -------------------------------------------------------------------------

  setVolumes(v: Volumes): void { this.g.setVolumes(v, this.now()); }
  setMuffle(amount: number): void { this.g.setMuffle(amount, this.now()); }
  setAmbience(state: Partial<AmbienceState>): void { this.ambience.set(state); }
  setMusic(state: MusicState, intensity?: number): void { this.music.set(state, intensity); }

  setListener(pos: Vec3, forward: Vec3, up?: Vec3): void {
    this.listener.x = pos.x; this.listener.y = pos.y; this.listener.z = pos.z;
    const l = this.ctx.listener;
    const ux = up?.x ?? 0, uy = up?.y ?? 1, uz = up?.z ?? 0;
    if (l.positionX) {
      l.positionX.value = pos.x; l.positionY.value = pos.y; l.positionZ.value = pos.z;
      l.forwardX.value = forward.x; l.forwardY.value = forward.y; l.forwardZ.value = forward.z;
      l.upX.value = ux; l.upY.value = uy; l.upZ.value = uz;
    } else {
      // Older Safari / Firefox.
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(forward.x, forward.y, forward.z, ux, uy, uz);
    }
  }

  // -------------------------------------------------------------------------
  // One-shots
  // -------------------------------------------------------------------------

  play(id: string, opts?: PlayOptions): void {
    const rec = getRecipe(id);
    if (!rec) return;
    if (rec.loop) {
      // A loop asked for as a one-shot: give it a short breath instead of nothing.
      const l = this.startLoop(new Loop(rec.id, opts));
      const hold = 0.9;
      const at = this.now() + hold;
      this.dyingLoops.push({ loop: l, at });
      return;
    }
    const volume = Math.max(0, finite(opts?.volume, 1));
    if (volume <= 0) return;
    const now = this.now();
    const t0 = now + (this.offline ? 0 : 0.006) + Math.max(0, finite(opts?.delay, 0));
    if (!this.limiter.allow(rec.id, t0)) return;
    this.shot(rec, rec.id, rec.build, { ...rec }, volume, finite(opts?.pitch, 1), opts?.pos, opts?.seed, t0, now);
  }

  bell(note: number, opts?: BellOptions): void {
    const size: BellSize = opts?.size ?? 'shrine';
    const cracked = !!opts?.cracked;
    const id = cracked ? 'bell.cracked' : `bell.${size}`;
    const volume = Math.max(0, finite(opts?.volume, 1));
    if (volume <= 0 || !Number.isFinite(note)) return;
    const now = this.now();
    const t0 = now + (this.offline ? 0 : 0.006) + Math.max(0, finite(opts?.delay, 0));
    const f = noteToFreq(note);
    const meta = { bus: 'world' as const, pv: 0, ...BELL_META[size] };
    // Bigger castings are louder: the trim table is measured per size.
    const trimId = cracked ? `bell.${size === 'shrine' ? 'cracked' : size}` : id;
    this.shot(null, trimId, (v) => strikeBell(v, f, size, cracked), meta, volume, 1, opts?.pos, undefined, t0, now);
  }

  private shot(
    rec: Recipe | null,
    id: string,
    build: (v: V) => void,
    meta: { bus: 'world' | 'ui'; rev: number; reach: number; pv: number; prio: number },
    volume: number,
    pitch: number,
    pos: Vec3 | undefined,
    seed: number | undefined,
    t0: number,
    now: number,
  ): void {
    let atten = 1, dist = 0;
    if (pos) {
      dist = Math.hypot(pos.x - this.listener.x, pos.y - this.listener.y, pos.z - this.listener.z);
      atten = distanceGain(dist, meta.reach);
    }
    const target = targetLoudness(id);
    const levelDb = target + 20 * Math.log10(Math.max(1e-6, volume * atten));
    if (levelDb < INAUDIBLE_DB) return;
    const level = Math.pow(10, levelDb / 20) * meta.prio;

    this.sweep(now);
    const budget = Math.max(MIN_ONE_SHOTS, MAX_VOICES - this.liveLoops());
    if (!this.fit(budget - 1, now, level)) return;

    const rng = this.rngFor(id, seed);
    const p = Math.max(0.05, pitch) * (meta.pv > 0 ? Math.pow(2, rng.range(-meta.pv, meta.pv) / 12) : 1);
    const chain = this.open(meta.bus === 'ui' ? this.g.ui : this.g.world, this.g.sendWorld, volume * trimFor(id), meta.rev, meta.reach, pos, dist);
    const v = new V(this.ctx, t0, chain.out, rng, p, false);
    build(v);
    this.lastLength = v.end;
    this.voices.push({ ...chain, id, start: t0, end: t0 + v.end + 0.06, level });
  }

  /** Ambient one-shot: straight to the ambience bus with a fixed pan and distance colour. Not voice-limited with gameplay. */
  playAmbient(id: string, o: { pan: number; volume: number; pitch?: number; lowpass?: number; rev?: number }): void {
    const rec = getRecipe(id);
    if (!rec || rec.loop) return;
    const now = this.now();
    this.sweep(now);
    if (this.ambVoices.length >= MAX_AMBIENT_VOICES) return;
    const t0 = now + (this.offline ? 0 : 0.01);
    const rng = this.rngFor(rec.id, undefined);
    const pitch = (o.pitch ?? 1) * Math.pow(2, rng.range(-rec.pv, rec.pv) / 12);
    const chain = this.openAmbient(o.volume * trimFor(rec.id), o.pan, o.lowpass ?? 9000, o.rev ?? rec.rev);
    const v = new V(this.ctx, t0, chain.out, rng, pitch, false);
    rec.build(v);
    this.ambVoices.push({ ...chain, id: rec.id, start: t0, end: t0 + v.end + 0.06, level: 0 });
  }

  /** A bell carried in on the breeze. */
  bellAmbient(note: number, size: BellSize, volume: number, pan: number, lowpass: number, delay = 0): void {
    const now = this.now();
    this.sweep(now);
    if (this.ambVoices.length >= MAX_AMBIENT_VOICES) return;
    const t0 = now + (this.offline ? 0 : 0.01) + delay;
    const id = `bell.${size}`;
    const chain = this.openAmbient(volume * trimFor(id), pan, lowpass, 0.6);
    const v = new V(this.ctx, t0, chain.out, this.rngFor(id, undefined), 1, false);
    strikeBell(v, noteToFreq(note), size, false, 0.7);
    this.ambVoices.push({ ...chain, id, start: t0, end: t0 + v.end + 0.06, level: 0 });
  }

  private rngFor(id: string, seed: number | undefined): Rng {
    let h = this.hashes.get(id);
    if (h === undefined) { h = hashString(id); this.hashes.set(id, h); }
    if (seed !== undefined) return makeRng(h ^ Math.imul((seed | 0) + 1, 0x85ebca6b));
    this.seq = (this.seq + 0x9e3779b9) | 0;
    return makeRng(h ^ this.seq);
  }

  /** Build the output chain of a voice: gain → [air absorption → panner] → bus (+ reverb send). */
  private open(bus: AudioNode, sendBus: AudioNode, gain: number, rev: number, reach: number, pos: Vec3 | undefined, dist: number): Chain {
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.value = gain;
    let tail: AudioNode = out;
    let panner: PannerNode | null = null, air: BiquadFilterNode | null = null;
    if (pos) {
      air = ctx.createBiquadFilter();
      air.type = 'lowpass';
      air.Q.value = 0;
      air.frequency.value = airCutoff(dist, reach);
      panner = ctx.createPanner();
      panner.panningModel = 'equalpower';
      panner.distanceModel = 'inverse';
      panner.refDistance = reach;
      panner.rolloffFactor = 1;
      panner.maxDistance = 10000;
      if (panner.positionX) {
        panner.positionX.value = pos.x; panner.positionY.value = pos.y; panner.positionZ.value = pos.z;
      } else {
        panner.setPosition(pos.x, pos.y, pos.z);
      }
      out.connect(air).connect(panner);
      tail = panner;
    }
    tail.connect(bus);
    let send: GainNode | null = null;
    if (rev > 0 && this.hasReverb) {
      send = ctx.createGain();
      // Distant sounds are relatively wetter.
      send.gain.value = rev * (pos ? 1 + Math.min(2, dist / (reach * 4)) : 1);
      tail.connect(send).connect(sendBus);
    }
    return { out, tail, panner, air, send, sendBase: rev };
  }

  private openAmbient(gain: number, pan: number, lowpass: number, rev: number): Chain {
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.value = gain;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0;
    lp.frequency.value = lowpass;
    const sp = ctx.createStereoPanner();
    sp.pan.value = Math.max(-1, Math.min(1, pan));
    out.connect(lp).connect(sp).connect(this.ambience.input);
    let send: GainNode | null = null;
    if (rev > 0 && this.hasReverb) {
      send = ctx.createGain();
      send.gain.value = rev;
      sp.connect(send).connect(this.g.sendAmbience);
    }
    return { out, tail: sp, panner: null, air: null, send, sendBase: rev };
  }

  private close(c: Chain): void {
    // Offline, everything is scheduled before rendering starts: disconnecting now would silence it.
    if (this.offline) return;
    try { c.tail.disconnect(); } catch { /* already gone */ }
    try { c.send?.disconnect(); } catch { /* already gone */ }
  }

  /**
   * Steal one-shots until at most `max` are left. Returns false when the
   * incoming sound (of audible level `incoming`) is the one that should give way.
   */
  private fit(max: number, now: number, incoming: number): boolean {
    while (this.voices.length > max) {
      const i = pickSteal(this.voices, now, incoming);
      if (i < 0) return false;
      this.cut(this.voices[i], now);
      this.voices.splice(i, 1);
    }
    return true;
  }

  /** Fade a voice out quickly and release it. */
  private cut(v: Voice, now: number): void {
    v.out.gain.cancelScheduledValues(now);
    v.out.gain.setTargetAtTime(0, now, 0.008);
    this.dying.push({ nodes: [v.tail, ...(v.send ? [v.send] : [])], at: now + 0.08 });
  }

  private sweep(now: number): void {
    for (const list of [this.voices, this.ambVoices]) {
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].end <= now) {
          this.close(list[i]);
          list[i] = list[list.length - 1];
          list.pop();
        }
      }
    }
    for (let i = this.dying.length - 1; i >= 0; i--) {
      if (this.dying[i].at <= now) {
        if (!this.offline) for (const n of this.dying[i].nodes) { try { n.disconnect(); } catch { /* gone */ } }
        this.dying[i] = this.dying[this.dying.length - 1];
        this.dying.pop();
      }
    }
    for (let i = this.dyingLoops.length - 1; i >= 0; i--) {
      if (this.dyingLoops[i].at <= now) {
        this.dyingLoops[i].loop.stop(0.4);
        this.dyingLoops.splice(i, 1);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Loops
  // -------------------------------------------------------------------------

  private readonly dyingLoops: { loop: Loop; at: number }[] = [];

  private liveLoops(): number {
    let n = 0;
    for (const l of this.loops) if (l.live) n++;
    return n;
  }

  startLoop(loop: Loop): Loop {
    loop.core = this;
    if (loop.stopped) return loop;
    const rec = getRecipe(loop.id);
    if (!rec) return loop;
    if (!rec.loop) {
      // A one-shot asked for as a loop plays once, through the normal pool; the handle then does nothing.
      this.play(rec.id, { pos: loop.pos, volume: loop.volume, pitch: loop.pitch });
      return loop;
    }
    this.loops.add(loop);
    if (this.liveLoops() >= MAX_VOICES - MIN_ONE_SHOTS) return loop; // stays silent rather than starving one-shots
    const now = this.now();
    // A loop takes a voice: one-shots give way so the pool never exceeds its size.
    this.sweep(now);
    this.fit(Math.max(MIN_ONE_SHOTS, MAX_VOICES - this.liveLoops() - 1), now, Infinity);
    const t0 = now + (this.offline ? 0 : 0.006);
    const dist = loop.pos ? Math.hypot(loop.pos.x - this.listener.x, loop.pos.y - this.listener.y, loop.pos.z - this.listener.z) : 0;
    const trim = trimFor(rec.id);
    const chain = this.open(rec.bus === 'ui' ? this.g.ui : this.g.world, this.g.sendWorld, loop.volume * trim, rec.rev, rec.reach, loop.pos, dist);
    const v = new V(this.ctx, t0, chain.out, this.rngFor(rec.id, undefined), 1, true);
    rec.build(v);
    loop.live = { ...chain, v, trim, reach: rec.reach };
    this.loopPitch(loop, 0);
    return loop;
  }

  loopMoved(loop: Loop, wasSpatial: boolean): void {
    const live = loop.live;
    if (!live || !loop.pos) return;
    if (!wasSpatial || !live.panner) {
      // It was started without a position: rebuild it as a spatial voice.
      this.release(loop, 0.05);
      loop.live = null;
      this.loops.delete(loop);
      this.startLoop(loop);
      return;
    }
    const p = live.panner, t = this.now();
    if (p.positionX) {
      p.positionX.setTargetAtTime(loop.pos.x, t, 0.03);
      p.positionY.setTargetAtTime(loop.pos.y, t, 0.03);
      p.positionZ.setTargetAtTime(loop.pos.z, t, 0.03);
    } else {
      p.setPosition(loop.pos.x, loop.pos.y, loop.pos.z);
    }
  }

  loopVolume(loop: Loop): void {
    const live = loop.live;
    if (live) live.out.gain.setTargetAtTime(loop.volume * live.trim, this.now(), 0.03);
  }

  loopPitch(loop: Loop, tau: number): void {
    const live = loop.live;
    if (!live) return;
    const t = this.now();
    for (const p of live.v.pitched) {
      const val = Math.min(18000, Math.max(1e-4, p.base * Math.pow(loop.pitch, p.k)));
      if (tau > 0) p.p.setTargetAtTime(val, t, tau);
      else p.p.setValueAtTime(val, t);
    }
  }

  loopStop(loop: Loop, fade: number): void {
    this.loops.delete(loop);
    if (loop.live) this.release(loop, fade);
    loop.live = null;
  }

  private release(loop: Loop, fade: number): void {
    const live = loop.live;
    if (!live) return;
    const now = this.now();
    live.out.gain.cancelScheduledValues(now);
    live.out.gain.setTargetAtTime(0, now, fade / 4);
    const at = now + fade + 0.05;
    for (const s of live.v.srcs) { try { s.stop(at); } catch { /* not started */ } }
    this.dying.push({ nodes: [live.tail, ...(live.send ? [live.send] : [])], at: at + 0.05 });
  }

  /** Adopt loops that were requested before the context existed. */
  adopt(loops: Iterable<Loop>): void {
    for (const l of loops) if (!l.stopped && !l.core) this.startLoop(l);
  }

  // -------------------------------------------------------------------------
  // Frame update
  // -------------------------------------------------------------------------

  update(dt: number): void {
    const now = this.now();
    this.sweep(now);
    for (const l of this.loops) {
      const live = l.live;
      if (!live || !live.air || !l.pos) continue;
      const d = Math.hypot(l.pos.x - this.listener.x, l.pos.y - this.listener.y, l.pos.z - this.listener.z);
      live.air.frequency.setTargetAtTime(airCutoff(d, live.reach), now, 0.1);
      if (live.send) live.send.gain.setTargetAtTime(live.sendBase * (1 + Math.min(2, d / (live.reach * 4))), now, 0.1);
    }
    this.ambience.update(now, dt);
    this.music.tick(now);
  }
}
