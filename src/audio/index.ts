// Fourfold Arena — audio layer.
//
// Everything is synthesised with the Web Audio API: a procedural sound-effect
// catalogue, cast-bronze bells, a layered ambience and an original generative
// score, mixed through sfx / music / ambience buses into a limiter.
//
//   const audio = new AudioEngine();
//   button.onclick = () => audio.unlock();          // needs a user gesture
//   audio.play('fire.cast.light', { pos });         // one-shot
//   const h = audio.loop('fire.charge'); h.setPitch(1.6); h.stop();
//   audio.bell(62, { size: 'shrine', pos });
//   audio.setAmbience({ region: 'kiln', lava: 0.6 });
//   audio.setMusic('combat', { intensity: 0.8 });
//   audio.update(dt);                               // every frame
//
// Nothing here throws into gameplay: unknown ids fall back to the nearest
// authored sound (with one console warning), and every call is a no-op until
// the context has been unlocked.

import type { Vec3 } from '../core/math';
import { DEFAULT_AMBIENCE, REGIONS, type AmbienceState, type RegionId } from './ambience';
import type { BellSize } from './bells';
import { getRecipe, listIds as catalogueIds } from './catalogue';
import { Core, Loop, type BellOptions, type LoopHandle, type LoopOptions, type PlayOptions } from './core';
import type { Volumes } from './graph';
import type { MusicState } from './score';

export type { AmbienceState, RegionId } from './ambience';
export type { BellSize } from './bells';
export type { BellOptions, LoopHandle, LoopOptions, PlayOptions } from './core';
export type { MusicState } from './score';
export { MODES, QUIRE_STEPS, ROOT_MIDI, inScale, ladder, noteToFreq, scaleNote, snapToScale } from './scale';
export { targetLoudness } from './levels';
export { resolveId } from './resolve';

const OFFLINE_RATE = 48000;
const MUSIC_STATES: readonly MusicState[] = ['none', 'menu', 'explore', 'tension', 'combat', 'victory', 'defeat'];

const warnOnce = (() => {
  const seen = new Set<string>();
  return (key: string, err: unknown): void => {
    if (seen.has(key)) return;
    seen.add(key);
    console.warn(`[audio] ${key} failed`, err);
  };
})();

export interface RenderOptions {
  /**
   * Render through the full mix (bus compression, limiter, reverb) instead of
   * the bare recipe. Defaults to false for sound effects and true for
   * `music.*` / `ambience.*`.
   */
  chain?: boolean;
  pitch?: number;
  seed?: number;
  volume?: number;
  pos?: Vec3;
}

/** The subset of the engine a scripted offline scene can drive. */
export type SceneEngine = Pick<Core, 'play' | 'bell' | 'setAmbience' | 'setMusic' | 'setMuffle' | 'setVolumes' | 'setListener'> & {
  loop(id: string, opts?: LoopOptions): LoopHandle;
  /** Voices allocated right now (one-shots + loops). */
  voiceCount(): number;
};

const contextCtor = (): (new (o?: AudioContextOptions) => AudioContext) | null => {
  const g = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
};

const offlineCtor = (): (new (channels: number, length: number, rate: number) => OfflineAudioContext) | null => {
  const g = globalThis as unknown as { OfflineAudioContext?: typeof OfflineAudioContext; webkitOfflineAudioContext?: typeof OfflineAudioContext };
  return g.OfflineAudioContext ?? g.webkitOfflineAudioContext ?? null;
};

/** Default state used when rendering `ambience.<region>` offline: each region with its own weather. */
const REGION_PRESET: Record<RegionId, Partial<AmbienceState>> = {
  bowl: { altitude: 0.1, water: 0.8, wind: 0.35 },
  reedcrown: { altitude: 0.9, wind: 0.8 },
  kiln: { altitude: 0.35, lava: 0.6, wind: 0.3 },
  terraces: { altitude: 0.25, water: 0.5, wind: 0.4 },
  drumhead: { altitude: 0.6, wind: 0.65 },
  green: { altitude: 0.15, water: 0.2, wind: 0.4 },
  coast: { altitude: 0, water: 0.8, wind: 0.6 },
  fen: { altitude: 0.05, water: 0.5, wind: 0.2, night: 0.6 },
  grove: { altitude: 0.2, wind: 0.3 },
};

const VARIANT_PRESET: Record<string, Partial<AmbienceState>> = {
  night: { night: 1 },
  rain: { rain: 0.9, wind: 0.6 },
  storm: { rain: 1, wind: 1, thunder: 1 },
  underwater: { underwater: 1 },
  waterfall: { waterfall: 1 },
  calm: { wind: 0.05 },
  high: { altitude: 1, wind: 0.9 },
};

/** Ids that exist only for offline rendering: `music.<state>[.<intensity %>]`, `ambience.<region>[.<variant>]`. */
export const RENDER_ONLY_IDS: readonly string[] = [
  'music.menu', 'music.explore', 'music.tension', 'music.combat.0', 'music.combat.50', 'music.combat.100', 'music.victory', 'music.defeat',
  ...REGIONS.map((r) => `ambience.${r}`),
  'ambience.green.night', 'ambience.green.rain', 'ambience.coast.storm', 'ambience.bowl.underwater', 'ambience.terraces.waterfall', 'ambience.reedcrown.calm',
];

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private core: Core | null = null;
  private readonly volumes: Volumes = { master: 1, sfx: 1, music: 1, ambience: 1 };
  private readonly pendingLoops = new Set<Loop>();
  private ambience: Partial<AmbienceState> | null = null;
  private music: { state: MusicState; intensity?: number } | null = null;
  private muffle = 0;
  private listener: { pos: Vec3; forward: Vec3; up?: Vec3 } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private unlocking: Promise<void> | null = null;

  constructor() { /* The AudioContext is created on unlock(): browsers require a user gesture. */ }

  /** True once the context exists and is running. */
  get ready(): boolean { return this.ctx !== null && this.core !== null && this.ctx.state === 'running'; }

  /** Create / resume the AudioContext. Call from a user gesture; safe to call repeatedly. */
  unlock(): Promise<void> {
    if (this.ready) return Promise.resolve();
    if (this.unlocking) return this.unlocking;
    const p = this.doUnlock().finally(() => { if (this.unlocking === p) this.unlocking = null; });
    this.unlocking = p;
    return p;
  }

  private async doUnlock(): Promise<void> {
    try {
      if (!this.ctx) {
        const Ctor = contextCtor();
        if (!Ctor) return; // no Web Audio here (tests, very old browsers): stay silent
        this.ctx = new Ctor({ latencyHint: 'interactive' });
        this.core = new Core(this.ctx, { offline: false, dynamics: true, reverb: true });
        this.core.setVolumes(this.volumes);
        this.core.setMuffle(this.muffle);
        if (this.listener) this.core.setListener(this.listener.pos, this.listener.forward, this.listener.up);
        if (this.ambience) this.core.setAmbience(this.ambience);
        if (this.music) this.core.setMusic(this.music.state, this.music.intensity);
        this.core.adopt(this.pendingLoops);
        this.pendingLoops.clear();
        // Keeps the score scheduled when the page is not being animated (hidden tab).
        if (!this.timer && typeof setInterval === 'function') {
          this.timer = setInterval(() => {
            try { if (this.core && this.ctx?.state === 'running') this.core.music.tick(this.core.now()); } catch (e) { warnOnce('music tick', e); }
          }, 250);
        }
      }
      if (this.ctx.state !== 'running') {
        // resume() can hang on some platforms when called outside a gesture; never block the caller forever.
        await Promise.race([this.ctx.resume(), new Promise<void>((r) => setTimeout(r, 1500))]);
      }
    } catch (e) {
      warnOnce('unlock', e);
    }
  }

  setVolumes(v: { master?: number; sfx?: number; music?: number; ambience?: number }): void {
    if (!v) return;
    for (const k of ['master', 'sfx', 'music', 'ambience'] as const) {
      const x = v[k];
      if (typeof x === 'number' && Number.isFinite(x)) this.volumes[k] = Math.max(0, Math.min(2, x));
    }
    try { this.core?.setVolumes(this.volumes); } catch (e) { warnOnce('setVolumes', e); }
  }

  setListener(pos: Vec3, forward: Vec3, up?: Vec3): void {
    if (!pos || !forward) return;
    if (!this.listener) this.listener = { pos: { x: 0, y: 0, z: 0 }, forward: { x: 0, y: 0, z: -1 } };
    const l = this.listener;
    l.pos.x = pos.x; l.pos.y = pos.y; l.pos.z = pos.z;
    l.forward.x = forward.x; l.forward.y = forward.y; l.forward.z = forward.z;
    l.up = up ? { x: up.x, y: up.y, z: up.z } : undefined;
    try { this.core?.setListener(pos, forward, up); } catch (e) { warnOnce('setListener', e); }
  }

  /** One-shot. Without `pos` it plays non-spatial (UI, own actions). */
  play(id: string, opts?: PlayOptions): void {
    const core = this.core;
    if (!core || this.ctx?.state !== 'running') return;
    try { core.play(id, opts); } catch (e) { warnOnce(`play("${id}")`, e); }
  }

  /** Sustained sound; returns a handle. Loops requested before unlock start when the context does. */
  loop(id: string, opts?: LoopOptions): LoopHandle {
    const l = new Loop(String(id), opts);
    try {
      if (this.core) this.core.startLoop(l);
      else {
        this.pendingLoops.add(l);
        // Forget loops that are stopped before they ever sounded.
        for (const p of this.pendingLoops) if (p.stopped) this.pendingLoops.delete(p);
      }
    } catch (e) { warnOnce(`loop("${id}")`, e); }
    return l;
  }

  /** Strike a bell. `note` is a MIDI note number, tuned to the Quire scale. */
  bell(note: number, opts?: { pos?: Vec3; volume?: number; size?: BellSize; cracked?: boolean }): void {
    const core = this.core;
    if (!core || this.ctx?.state !== 'running') return;
    try { core.bell(note, opts as BellOptions); } catch (e) { warnOnce('bell', e); }
  }

  setAmbience(state: Partial<AmbienceState>): void {
    if (!state) return;
    this.ambience = { ...(this.ambience ?? {}), ...state };
    try { this.core?.setAmbience(state); } catch (e) { warnOnce('setAmbience', e); }
  }

  setMusic(state: MusicState, opts?: { intensity?: number }): void {
    if (!MUSIC_STATES.includes(state)) return;
    // A stinger asked for before unlock is stale by the time sound starts: remember only what can loop.
    const keep = state === 'victory' || state === 'defeat' ? 'explore' : state;
    this.music = { state: this.core ? state : keep, intensity: opts?.intensity ?? this.music?.intensity };
    try { this.core?.setMusic(state, opts?.intensity); } catch (e) { warnOnce('setMusic', e); }
  }

  /** 0–1 low-pass muffling of the world (underwater, the Hush Grove). Music and UI stay clear. */
  setMuffle(amount: number): void {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) return;
    this.muffle = Math.max(0, Math.min(1, amount));
    try { this.core?.setMuffle(this.muffle); } catch (e) { warnOnce('setMuffle', e); }
  }

  /** Call once per frame. */
  update(dt: number): void {
    const core = this.core;
    if (!core || this.ctx?.state !== 'running') return;
    try { core.update(Number.isFinite(dt) ? Math.max(0, Math.min(0.25, dt)) : 0.016); } catch (e) { warnOnce('update', e); }
  }

  /** Voices in use right now (one-shots + loops), for debug overlays. */
  get voiceCount(): number { return this.core?.voiceCount ?? 0; }

  /** Every playable sound id. */
  listIds(): string[] { return catalogueIds(); }

  /**
   * Render one sound offline for analysis / tests. Accepts every playable id
   * plus `music.<state>[.<intensity %>]` and `ambience.<region>[.<variant>]`.
   */
  renderOffline(id: string, seconds?: number, opts?: RenderOptions): Promise<AudioBuffer> {
    return renderOffline(id, seconds, opts);
  }
}

/** Render a scripted scene through the full mix. `script(engine, t)` is called every 50 ms of scene time. */
export async function renderOfflineScene(
  seconds: number,
  script: (engine: SceneEngine, t: number) => void,
  opts?: { chain?: boolean; seed?: number },
): Promise<AudioBuffer> {
  const Ctor = offlineCtor();
  if (!Ctor) throw new Error('OfflineAudioContext is not available');
  const chain = opts?.chain ?? true;
  const ctx = new Ctor(2, Math.max(1, Math.ceil(seconds * OFFLINE_RATE)), OFFLINE_RATE);
  const core = new Core(ctx, { offline: true, dynamics: chain, reverb: chain, seed: opts?.seed ?? 1 });
  core.setVolumes({ master: 1, sfx: 1, music: 1, ambience: 1 });
  const engine: SceneEngine = {
    play: (id, o) => core.play(id, o),
    bell: (n, o) => core.bell(n, o),
    setAmbience: (s) => core.setAmbience(s),
    setMusic: (s, i) => core.setMusic(s, i),
    setMuffle: (a) => core.setMuffle(a),
    setVolumes: (v) => core.setVolumes(v),
    setListener: (p, f, u) => core.setListener(p, f, u),
    loop: (id, o) => core.startLoop(new Loop(id, o)),
    voiceCount: () => core.voiceCount,
  };
  const step = 0.05;
  for (let t = 0; t < seconds; t += step) {
    core.clock = t;
    script(engine, t);
    core.update(step);
  }
  return ctx.startRendering();
}

async function renderOffline(id: string, seconds?: number, opts?: RenderOptions): Promise<AudioBuffer> {
  const Ctor = offlineCtor();
  if (!Ctor) throw new Error('OfflineAudioContext is not available');
  const seed = opts?.seed ?? 1;
  const parts = id.split('.');

  if (parts[0] === 'music' && parts.length >= 2) {
    const state = parts[1] as MusicState;
    if (!MUSIC_STATES.includes(state) || state === 'none') throw new Error(`unknown music state "${parts[1]}"`);
    const intensity = parts[2] !== undefined && Number.isFinite(Number(parts[2])) ? Number(parts[2]) / 100 : 0.6;
    const dur = seconds ?? (state === 'victory' || state === 'defeat' ? 12 : 20);
    let started = false;
    return renderOfflineScene(dur, (e) => {
      if (!started) { started = true; e.setMusic(state, intensity); }
    }, { chain: opts?.chain ?? true, seed });
  }

  if (parts[0] === 'ambience' && parts.length >= 2) {
    const region = parts[1] as RegionId;
    if (!REGIONS.includes(region)) throw new Error(`unknown region "${parts[1]}"`);
    const state: AmbienceState = { ...DEFAULT_AMBIENCE, ...REGION_PRESET[region], region };
    for (const v of parts.slice(2)) Object.assign(state, VARIANT_PRESET[v] ?? {});
    let started = false;
    return renderOfflineScene(seconds ?? 12, (e) => {
      if (!started) { started = true; e.setAmbience(state); }
    }, { chain: opts?.chain ?? true, seed });
  }

  const rec = getRecipe(id);
  if (!rec) throw new Error(`unknown sound id "${id}"`);
  const chain = opts?.chain ?? false;
  const tail = chain ? 2.9 : 0.25;
  const play: PlayOptions = { seed, pitch: opts?.pitch, volume: opts?.volume, pos: opts?.pos };

  if (rec.loop) {
    const dur = seconds ?? 4;
    let handle: LoopHandle | null = null;
    let stopped = false;
    // Charges are meant to be pitched up as they build: show that in the render.
    const sweepPitch = rec.id.endsWith('.charge') && opts?.pitch === undefined;
    return renderOfflineScene(dur, (e, t) => {
      if (!handle) handle = e.loop(rec.id, { pitch: opts?.pitch, volume: opts?.volume, pos: opts?.pos });
      if (sweepPitch) handle.setPitch(1 + Math.min(1, t / Math.max(0.5, dur - 0.6)));
      if (!stopped && t >= dur - 0.4) { stopped = true; handle.stop(0.3); }
    }, { chain, seed });
  }

  // Size the render from the recipe itself: build it once on a throwaway context to learn its length.
  let dur = seconds;
  if (dur === undefined) {
    const probe = new Core(new Ctor(2, 1, OFFLINE_RATE), { offline: true, dynamics: false, reverb: false, seed });
    probe.play(rec.id, play);
    dur = probe.lastLength + tail;
  }
  let played = false;
  return renderOfflineScene(dur, (e) => {
    if (!played) { played = true; e.play(rec.id, play); }
  }, { chain, seed });
}
