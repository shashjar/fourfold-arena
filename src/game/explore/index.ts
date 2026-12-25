// Everything a player can find, touch and learn on the island outside of
// fighting: the bells and other voices, waystones, chime-seeds, discovery and
// the Songbook, the lesson stones and the first minutes of a new player.
//
//   const explore = new Explore({ world, query, scene, ui, audio, vfx, input, settings });
//   explore.enter(match);                       // a room was entered
//   explore.update(dt, match.me, camera);       // every frame, before the HUD is built
//   hud.interact = explore.prompt;  hud.tutorial = explore.tutorial;  explore.markers(compass);
//   explore.leave();                            // the room was left
//
// What happens to the world (a bell ringing, the Rest waking) travels through
// `match.signal`, so every client sees and hears it; what a player has found is
// theirs alone and is kept in the browser.

import type * as THREE from 'three';
import type { AudioEngine, LoopHandle } from '../../audio';
import { noteToFreq, scaleNote } from '../../audio/scale';
import type { Input } from '../../core/input';
import type { Vec3 } from '../../core/math';
import type { SettingsStore } from '../../core/settings';
import type { Vfx } from '../../render/vfx';
import type { GameUi } from '../../ui';
import type { CompassMarker, HudPrompt, HudTutorial } from '../../ui/api';
import type { FluidSample, IWorldQuery, WorldData } from '../../world/api';
import { DAY_SECONDS } from '../match/match';
import { RestBeacon } from './beacon';
import { INTERACT_REACH, inFight, pickInteractable, REACH_BELOW, REACH_BELOW_AFLOAT, type Interactable } from './interact';
import { LESSONS, LessonGuide, lessonHeading, nextFirstStep } from './lessons';
import { buildPlaces, buildWaystones, type Place, type Waystone } from './places';
import type { ExploreFighter, ExploreMatch, ExploreSignal } from './ports';
import { ProgressStore, type KeyValueStore } from './progress';
import { SeedField, type SeedSpot } from './seeds';
import { buildSongbook, FEAT, type Catalogue } from './songbook';
import {
  buildVoices, ELEMENT_NOTE, FourBells, islandDay, REST_NOTE, RunTracker, seedCrowns, seedNote, SIGNAL, STEP_REARM,
  VoiceCooldowns, voiceIndex, voiceStruck, voiceSwung, voiceUnderfoot, type Voice, type VoiceSize,
} from './voices';

export { INTERACT_REACH, inFight, pickInteractable, type Interactable } from './interact';
export { FIRST_STEPS, LESSONS, LessonGuide, LessonTracker, lessonHeading, nextFirstStep, type LessonDef } from './lessons';
export { buildPlaces, buildWaystones, dummySpots, placeAt, PLACE_NOTE, type DummySpot, type Place, type Waystone } from './places';
export type { ExploreFighter, ExploreMatch, ExploreSignal } from './ports';
export {
  emptyProgress, mergeProgress, parseProgress, PROGRESS_KEY, ProgressStore, sanitizeProgress,
  type ExploreProgress, type ExploreRecords, type KeyValueStore,
} from './progress';
export { buildSongbook, FEAT, formatMetres, type Catalogue } from './songbook';
export {
  buildVoices, FourBells, islandDay, RunTracker, seedCrowns, seedNote, SIGNAL, VoiceCooldowns, voiceIndex, voiceStruck, voiceSwung,
  voiceUnderfoot, type Voice,
} from './voices';

type UiPort = Pick<GameUi, 'banner' | 'toast' | 'placeToast' | 'setSongbook'>;
type AudioPort = Pick<AudioEngine, 'bell' | 'play' | 'loop'>;
type VfxPort = Pick<Vfx, 'burst' | 'shockwave' | 'flash' | 'light'>;
type InputPort = Pick<Input, 'label' | 'on'>;
type SettingsPort = Pick<SettingsStore, 'get' | 'set'>;

export interface ExploreOptions {
  world: WorldData;
  query: IWorldQuery;
  scene: THREE.Scene;
  ui: UiPort;
  audio: AudioPort;
  vfx: VfxPort;
  input: InputPort;
  settings: SettingsPort;
  /** Where progress is kept. Default: the browser's localStorage. */
  storage?: KeyValueStore | null;
}

interface Target extends Interactable {
  /** 0 = a voice, 1 = a waystone. */
  kind: 0 | 1;
  ref: number;
  text: string;
}

/** Something due to happen a moment from now: a note, a pulse of light, or both. */
interface Cue {
  live: boolean;
  at: number;
  /** MIDI note, or -1 for no bell. */
  note: number;
  size: VoiceSize;
  cracked: boolean;
  volume: number;
  positional: boolean;
  x: number; y: number; z: number;
  /** Voice to pulse, or -1. */
  pulse: number;
  big: boolean;
  /** Catalogue sound to play as well ('' for none). */
  sound: string;
}

interface Stone { lesson: number; x: number; y: number; z: number }

/** A name waiting its turn on the place strip. */
interface Notice { title: string; sub: string; sound: string }

const CUES = 40;
const MARKERS = 8;
const NOTICES = 6;
/** Seconds a name holds the place strip before the next may take it. */
const NOTICE_GAP = 3.7;
const SEED_REACH = 1.55;
const STONE_REACH = 3;
/** A stone's lesson is dropped when its pupil is this far away. */
const STONE_AWAY = 32;
/** Effects farther than this from the camera are not drawn (their sound still plays). */
const FX_RANGE = 320;
const BRONZE = 0xffc266;
/** Kept with the feats: the Wind Harp has been found. */
const FOUND_HARP = 'found-harp';
const css = (hex: number): string => `#${hex.toString(16).padStart(6, '0')}`;
const bearing = (fromX: number, fromZ: number, x: number, z: number): number => Math.atan2(x - fromX, -(z - fromZ));

export class Explore {
  /** What the interact key would do right now, or null. */
  prompt: HudPrompt | null = null;
  /** The lesson (or inscription) card to show, or null. */
  tutorial: HudTutorial | null = null;

  readonly progress: ProgressStore;
  readonly voices: Voice[];
  readonly places: Place[];
  readonly waystones: Waystone[];
  readonly seedSpots: SeedSpot[];

  private readonly ui: UiPort;
  private readonly audio: AudioPort;
  private readonly vfx: VfxPort;
  private readonly input: InputPort;
  private readonly settings: SettingsPort;
  private readonly query: IWorldQuery;
  private readonly catalogue: Catalogue;
  private readonly seedField: SeedField;
  private readonly beacon: RestBeacon;
  private readonly stones: Stone[] = [];
  private readonly targets: Target[] = [];
  private readonly harp: { x: number; y: number; z: number } | null;

  private match: ExploreMatch | null = null;
  private me: ExploreFighter | null = null;
  private readonly offs: (() => void)[] = [];
  private readonly offInput: () => void;
  private clock = 0;
  private camX = 0;
  private camZ = 0;

  // ---- voices ----
  private readonly cooldowns: VoiceCooldowns;
  private readonly fourBells = new FourBells();
  private readonly fretRun: RunTracker;
  private readonly harpRun: RunTracker;
  private readonly rung = new Set<string>();
  private readonly voiceFound: Uint8Array;
  private readonly voiceCss: string[];
  private readonly ringId: string[];
  private readonly ringUntil: Float64Array;
  private readonly pipes: { handle: LoopHandle | null; until: number }[] = [];
  private wokenDay = Number.NaN;
  private restUntil = -Infinity;
  private runAt = -Infinity;
  private stoodOn = -1;
  private lastDealtAt = -Infinity;

  // ---- finds ----
  private readonly placeFound: Uint8Array;
  private readonly placeToastAt: Float64Array;
  private readonly seedFound: Uint8Array;
  private readonly lessonDone = new Uint8Array(LESSONS.length);
  private placeNow = -1;
  private anyToastAt = -Infinity;
  private readonly notices: Notice[] = [];
  private noticeHead = 0;
  private noticeCount = 0;
  private noticeAt = -Infinity;
  private discoverAt = 0;
  private harpFound = false;

  // ---- reading, lessons ----
  private reading = -1;
  private readUntil = 0;
  private readonly guide = new LessonGuide();
  /** What the card currently shows: 0 nothing, 1000+ a waystone, 2000+ a lesson learned, 3000+ a first step, 4000+ a stone's lesson. */
  private cardKey = 0;
  private readonly card: HudTutorial = { id: '', title: '', text: '', keys: [], progress: undefined };
  private readonly promptObj: HudPrompt = { text: '', key: undefined, progress: undefined };
  private promptFor = -1;
  private interactQueued = false;

  // ---- records ----
  private hasLast = false;
  private lastX = 0;
  private lastZ = 0;
  private airborne = false;
  private peakY = 0;
  private pendingFall = 0;
  private pendingAt = 0;

  // ---- compass ----
  private readonly markerPool: CompassMarker[] = [];
  private markerCount = 0;
  private hintKind = 0;
  private hintX = 0;
  private hintZ = 0;
  private hintAt = 0;

  // ---- housekeeping ----
  private bookDirty = true;
  private bookAt = 0;
  private recordsAt = 0;
  private saveNow = false;
  private readonly cues: Cue[] = [];
  private readonly p: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly fluid = { kind: 0, level: 0, depth: 0, bodyId: 0 } as FluidSample;
  private readonly bellOpts: { pos?: Vec3; volume?: number; size?: VoiceSize; cracked?: boolean } = {};
  private readonly playOpts: { pos?: Vec3; volume?: number; pitch?: number } = {};
  private readonly wave = { pos: this.p, radius: 1, life: 1, color: 0xffffff, intensity: 2, wake: 1 };
  private readonly lamp = { pos: this.p, color: 0xffffff, intensity: 1, distance: 1, life: 1, decay: 1.5 };
  private readonly flare = { pos: this.p, radius: 1, color: 0xffffff, life: 0.2, light: false };
  private readonly motes: { tint: number; countScale: number; scale: number } = { tint: 0xffffff, countScale: 1, scale: 1 };
  private readonly isLessonDone = (lesson: number): boolean => this.lessonDone[lesson] === 1;

  constructor(opts: ExploreOptions) {
    this.ui = opts.ui;
    this.audio = opts.audio;
    this.vfx = opts.vfx;
    this.input = opts.input;
    this.settings = opts.settings;
    this.query = opts.query;
    const world = opts.world;

    this.voices = buildVoices(world);
    this.places = buildPlaces(world);
    this.waystones = buildWaystones(world, this.places);
    this.seedSpots = [];
    for (const poi of world.pois) {
      if (poi.kind === 'chimeSeed') {
        const i = poi.data?.index;
        this.seedSpots.push({ index: typeof i === 'number' ? i : this.seedSpots.length, x: poi.x, y: poi.y, z: poi.z });
      } else if (poi.kind === 'lessonStone') {
        const l = poi.data?.lesson;
        if (typeof l === 'number' && l >= 0 && l < LESSONS.length) this.stones.push({ lesson: l, x: poi.x, y: poi.y, z: poi.z });
      }
    }
    this.seedSpots.sort((a, b) => a.index - b.index);
    const harp = world.pois.find((poi) => poi.kind === 'secret' && typeof poi.data?.pipes === 'number');
    this.harp = harp ? { x: harp.x, y: harp.y, z: harp.z } : null;
    this.catalogue = { places: this.places, voices: this.voices, waystones: this.waystones, seedTotal: this.seedSpots.length };

    const nv = this.voices.length;
    this.cooldowns = new VoiceCooldowns(nv);
    this.fretRun = new RunTracker(this.voices.filter((v) => v.group === 'frets').length, 6);
    this.harpRun = new RunTracker(this.voices.filter((v) => v.group === 'harp').length, 10);
    this.voiceFound = new Uint8Array(nv);
    this.voiceCss = this.voices.map((v) => css(v.color));
    this.ringId = this.voices.map((v) => `x.ring:${v.key}`);
    this.ringUntil = new Float64Array(nv).fill(-Infinity);
    for (const v of this.voices) if (v.kind === 'pipe') this.pipes[v.member] = { handle: null, until: 0 };
    this.placeFound = new Uint8Array(this.places.length);
    this.placeToastAt = new Float64Array(this.places.length).fill(-Infinity);
    this.seedFound = new Uint8Array(this.seedSpots.length);

    for (const v of this.voices) this.targets.push({ kind: 0, ref: v.index, x: v.x, y: v.y, z: v.z, radius: v.radius, half: v.half, text: v.verb });
    for (let i = 0; i < this.waystones.length; i++) {
      const w = this.waystones[i];
      this.targets.push({ kind: 1, ref: i, x: w.x, y: w.y, z: w.z, radius: 0.55, half: 1.4, text: 'Read the waystone' });
    }
    for (let i = 0; i < CUES; i++) {
      this.cues.push({ live: false, at: 0, note: -1, size: 'chime', cracked: false, volume: 1, positional: false, x: 0, y: 0, z: 0, pulse: -1, big: false, sound: '' });
    }
    for (let i = 0; i < NOTICES; i++) this.notices.push({ title: '', sub: '', sound: '' });
    for (let i = 0; i < MARKERS; i++) this.markerPool.push({ id: '', kind: 'voice', bearing: 0, label: '', color: '', distance: 0 });

    this.seedField = new SeedField(opts.scene, this.seedSpots);
    const rest = this.voices[voiceIndex(this.voices, 'rest')];
    this.beacon = new RestBeacon(opts.scene, rest ? rest.x : 0, rest ? rest.y + rest.half : 130, rest ? rest.z : 0);

    this.progress = new ProgressStore(opts.storage);
    this.syncFromStore();
    this.offInput = this.input.on('action', (e) => {
      if (e.action === 'interact' && e.down && !e.captured) this.interactQueued = true;
    });
    this.ui.setSongbook(this.songbook());
    this.bookDirty = false;
  }

  // =========================================================================
  // Rooms
  // =========================================================================

  /** A room was entered: listen to it. */
  enter(match: ExploreMatch): void {
    if (this.match) this.leave();
    this.match = match;
    this.rung.clear();
    this.cooldowns.reset();
    this.fourBells.reset();
    this.fretRun.reset();
    this.harpRun.reset();
    this.ringUntil.fill(-Infinity);
    this.wokenDay = Number.NaN;
    this.restUntil = -Infinity;
    this.lastDealtAt = -Infinity;
    this.stoodOn = -1;
    this.hasLast = false;
    this.airborne = false;
    this.pendingFall = 0;
    this.placeNow = -1;
    this.noticeCount = 0;
    this.noticeAt = -Infinity;
    this.reading = -1;
    this.guide.reset();
    this.interactQueued = false;
    this.progress.save(); // picks up what another tab has found since
    this.syncFromStore();
    this.bookDirty = true;

    const sim = match.sim.events;
    this.offs.push(
      match.events.on('signal', (s) => this.onSignal(s)),
      sim.on('action', (e) => {
        const me = this.me;
        if (!me || e.f.id !== me.id || e.phase !== 'release') return;
        const slot = e.ability.slot;
        this.guide.tracker.release(slot, this.clock);
        if (slot === 'strike' || slot === 'heavy') {
          const b = me.body;
          this.askRing(voiceSwung(this.voices, b.pos.x, b.pos.y, b.pos.z, b.yaw, slot === 'heavy' ? 3.2 : 2.6));
        }
      }),
      sim.on('hit', (h) => {
        const me = this.me;
        if (!me || h.attacker !== me.id) return;
        if (this.match) this.lastDealtAt = this.match.sim.time;
        this.askRing(voiceStruck(this.voices, h.point.x, h.point.y, h.point.z, 0));
      }),
      sim.on('entityRemove', (e) => {
        const me = this.me;
        if (!me || e.e.kind !== 'proj' || e.e.owner !== me.id) return;
        if (e.reason !== 'hit' && e.reason !== 'world' && e.reason !== 'destroyed') return;
        const r = e.e.def.explode ? e.e.def.explode.radius : 0;
        const blast = typeof r === 'number' ? r : r[0] + (r[1] - r[0]) * e.e.charge;
        this.askRing(voiceStruck(this.voices, e.pos.x, e.pos.y, e.pos.z, blast + e.e.radius));
      }),
      sim.on('entitySpawn', (e) => {
        const me = this.me;
        if (!me || e.kind !== 'zone' || e.owner !== me.id) return;
        this.askRing(voiceStruck(this.voices, e.pos.x, e.pos.y, e.pos.z, e.radius));
      }),
      sim.on('guard', (g) => {
        if (this.me && g.f.id === this.me.id) this.guide.tracker.guard(g.what);
      }),
      sim.on('body', (b) => {
        const me = this.me;
        if (!me || b.f.id !== me.id) return;
        if (b.what === 'jump' || b.what === 'airJump') this.guide.tracker.jump();
        else if (b.what === 'slam') this.askRing(voiceStruck(this.voices, me.body.pos.x, me.body.pos.y, me.body.pos.z, 2.5));
      }),
    );
  }

  /** The room was left. */
  leave(): void {
    for (const off of this.offs) off();
    this.offs.length = 0;
    for (const pipe of this.pipes) {
      if (pipe && pipe.handle) { pipe.handle.stop(0.3); pipe.handle = null; }
    }
    for (const c of this.cues) c.live = false;
    this.noticeCount = 0;
    this.beacon.douse();
    this.match = null;
    this.me = null;
    this.prompt = null;
    this.tutorial = null;
    this.reading = -1;
    this.guide.reset();
    this.progress.save();
  }

  dispose(): void {
    this.leave();
    this.offInput();
    this.seedField.dispose();
    this.beacon.dispose();
  }

  // =========================================================================
  // Every frame
  // =========================================================================

  update(dt: number, me: ExploreFighter | null, camera: THREE.Camera): void {
    this.clock += dt;
    const clock = this.clock;
    this.me = me;
    this.camX = camera.position.x;
    this.camZ = camera.position.z;
    this.seedField.update(dt, clock);
    this.beacon.update(dt);
    this.runCues();
    this.runNotices();
    for (const pipe of this.pipes) {
      if (pipe && pipe.handle && clock >= pipe.until) { pipe.handle.stop(1.4); pipe.handle = null; }
    }

    const match = this.match;
    if (!match || !me) {
      this.prompt = null;
      this.tutorial = null;
      this.interactQueued = false;
      this.hasLast = false;
      this.housekeeping();
      return;
    }
    const pos = me.body.pos;
    const walked = this.trackRecords(me);

    if (me.alive) {
      // chime-seeds: walk through one to take it
      const seeds = this.seedSpots;
      const cy = pos.y + 0.95;
      for (let i = 0; i < seeds.length; i++) {
        if (this.seedFound[i]) continue;
        const s = seeds[i];
        const dx = s.x - pos.x, dy = s.y - cy, dz = s.z - pos.z;
        if (dx * dx + dy * dy + dz * dz < SEED_REACH * SEED_REACH) this.takeSeed(i);
      }
      // stones that sound underfoot
      if (me.body.grounded) {
        const under = voiceUnderfoot(this.voices, pos.x, pos.y, pos.z);
        if (under >= 0 && under !== this.stoodOn) { this.stoodOn = under; this.askRing(under); }
      }
      if (this.stoodOn >= 0) {
        const v = this.voices[this.stoodOn];
        if (Math.hypot(pos.x - v.x, pos.z - v.z) > STEP_REARM) this.stoodOn = -1;
      }
      if (clock >= this.discoverAt) {
        this.discoverAt = clock + 0.2;
        this.discover(pos);
      }
    }

    this.updateLessons(me, walked);
    this.updatePrompt(me);
    this.updateCard(pos);
    this.housekeeping();
  }

  private housekeeping(): void {
    const clock = this.clock;
    if (this.bookDirty && clock >= this.bookAt) {
      this.bookDirty = false;
      this.bookAt = clock + 0.5;
      this.recordsAt = clock + 5;
      this.ui.setSongbook(this.songbook());
    } else if (this.progress.pending && clock >= this.recordsAt) {
      // records creep up all the time: refresh the book now and then
      this.recordsAt = clock + 5;
      this.ui.setSongbook(this.songbook());
    }
    if (this.saveNow) {
      this.saveNow = false;
      this.progress.save();
    } else {
      this.progress.tick(clock, 6);
    }
  }

  private songbook(): ReturnType<typeof buildSongbook> {
    return buildSongbook(this.catalogue, this.progress.data, (key) => this.rung.has(key));
  }

  /** Bring the quick-lookup flags and the husks in line with what the store holds. */
  private syncFromStore(): void {
    const d = this.progress.data;
    for (let i = 0; i < this.places.length; i++) this.placeFound[i] = d.places.includes(this.places[i].slug) ? 1 : 0;
    for (let i = 0; i < this.voices.length; i++) this.voiceFound[i] = d.voices.includes(this.voices[i].key) ? 1 : 0;
    for (let i = 0; i < this.seedSpots.length; i++) {
      const found = d.seeds.includes(this.seedSpots[i].index);
      this.seedFound[i] = found ? 1 : 0;
      this.seedField.set(i, !found);
    }
    for (let i = 0; i < LESSONS.length; i++) this.lessonDone[i] = d.lessons.includes(i) ? 1 : 0;
    this.harpFound = d.feats.includes(FOUND_HARP);
  }

  // =========================================================================
  // Records
  // =========================================================================

  /** Follows the player's feet. Returns the ground covered on foot this frame, metres. */
  private trackRecords(me: ExploreFighter): number {
    const pos = me.body.pos;
    const store = this.progress;
    if (!me.alive) {
      this.hasLast = false;
      this.airborne = false;
      this.pendingFall = 0; // that fall was not survived
      return 0;
    }
    let walked = 0;
    if (this.hasLast) {
      const step = Math.hypot(pos.x - this.lastX, pos.z - this.lastZ);
      if (step > 6) this.airborne = false; // carried somewhere else: not a walk and not a fall
      else if (me.body.grounded && step < 1.5) walked = step;
    }
    this.hasLast = true;
    this.lastX = pos.x;
    this.lastZ = pos.z;

    if (me.body.grounded) {
      if (this.airborne) {
        this.airborne = false;
        const drop = this.peakY - pos.y;
        if (drop > 3) { this.pendingFall = drop; this.pendingAt = this.clock + 0.75; }
      }
      store.best('high', pos.y);
    } else {
      // off the ground: falling, unless it is water that holds the player up (a dive is not a fall)
      const f = this.query.fluidAt(pos.x, pos.z, this.fluid);
      const afloat = f !== null && pos.y < f.level - 0.2;
      if (!this.airborne || afloat || pos.y > this.peakY) this.peakY = pos.y;
      this.airborne = true;
    }
    if (this.pendingFall > 0 && this.clock >= this.pendingAt) {
      const fall = this.pendingFall;
      this.pendingFall = 0;
      if (store.best('fall', fall) && fall >= 15) {
        this.ui.toast(`A ${Math.round(fall)} m fall, and you walked away from it`, 'good');
        this.bookDirty = true;
      }
    }
    if (walked > 0) store.bump('walked', walked);
    return walked;
  }

  // =========================================================================
  // Discovery
  // =========================================================================

  private discover(pos: Vec3): void {
    const clock = this.clock;
    const places = this.places;
    let here = -1, hereR = Infinity, fresh = -1, freshR = Infinity;
    for (let i = 0; i < places.length; i++) {
      const pl = places[i];
      const dx = pos.x - pl.x, dz = pos.z - pl.z;
      if (dx * dx + dz * dz > pl.r * pl.r) continue;
      if (pl.r < hereR) { here = i; hereR = pl.r; }
      if (!this.placeFound[i]) {
        this.placeFound[i] = 1;
        this.progress.add('places', pl.slug);
        if (pl.r < freshR) { fresh = i; freshR = pl.r; }
      }
    }
    if (fresh >= 0) {
      let n = 0;
      for (let i = 0; i < places.length; i++) n += this.placeFound[i];
      this.announce(places[fresh].name, `Discovered · ${n} of ${places.length} places`, 'ui.unlock');
      this.placeToastAt[fresh] = clock;
      this.placeNow = here;
      this.bookDirty = true;
      this.saveNow = true;
    } else if (here !== this.placeNow) {
      this.placeNow = here;
      if (here >= 0 && this.noticeCount === 0 && clock - this.placeToastAt[here] > 50 && clock - this.anyToastAt > 6) {
        const pl = places[here];
        this.announce(pl.name, pl.region === pl.name ? '' : pl.region, '');
        this.placeToastAt[here] = clock;
      }
    }

    // the Voices are found by standing before them
    const voices = this.voices;
    for (let i = 0; i < voices.length; i++) {
      const v = voices[i];
      if (!v.major || this.voiceFound[i]) continue;
      const reach = v.radius + 8;
      const dx = pos.x - v.x, dy = pos.y + 1 - v.y, dz = pos.z - v.z;
      if (dx * dx + dz * dz < reach * reach && Math.abs(dy) < v.half + 6) this.findVoice(i);
    }
    // and the Wind Harp by walking in among its pipes
    const harp = this.harp;
    if (harp && !this.harpFound && Math.hypot(pos.x - harp.x, pos.z - harp.z) < 9 && Math.abs(pos.y - harp.y) < 8) {
      this.harpFound = true;
      this.progress.add('feats', FOUND_HARP);
      this.announce('The Wind Harp', 'Secret found', 'ui.award');
      this.ui.toast('Five bronze flues in the mouth of the gorge. Strike them, low to high.', 'info');
      this.bookDirty = true;
      this.saveNow = true;
    }

    // a hint for the compass: the nearest thing still unfound, if it is close
    if (clock >= this.hintAt) {
      this.hintAt = clock + 0.5;
      this.findHint(pos);
    }
  }

  private findVoice(i: number): void {
    if (this.voiceFound[i]) return;
    const v = this.voices[i];
    this.voiceFound[i] = 1;
    // one line for a whole family of lesser voices, the first time any of them is heard
    let firstOfFamily = true;
    if (!v.major) {
      for (const o of this.voices) if (o !== v && o.group === v.group && this.voiceFound[o.index]) { firstOfFamily = false; break; }
    }
    this.progress.add('voices', v.key);
    if (v.major) this.announce(v.name, v.kind === 'fifth' ? 'Secret found · a fifth Voice' : 'Voice found', v.kind === 'fifth' ? 'ui.award' : 'ui.unlock');
    if (firstOfFamily) this.ui.toast(v.line, 'info');
    if (v.kind === 'pipe' && !this.harpFound) {
      this.harpFound = true;
      this.progress.add('feats', FOUND_HARP);
      this.announce('The Wind Harp', 'Secret found', 'ui.award');
    }
    this.bookDirty = true;
    this.saveNow = true;
  }

  /** Put a name on the place strip, after any that are already waiting. */
  private announce(title: string, sub: string, sound: string): void {
    const pool = this.notices;
    if (this.noticeCount >= pool.length) { this.noticeHead = (this.noticeHead + 1) % pool.length; this.noticeCount--; }
    const n = pool[(this.noticeHead + this.noticeCount) % pool.length];
    n.title = title; n.sub = sub; n.sound = sound;
    this.noticeCount++;
  }

  private runNotices(): void {
    if (this.noticeCount === 0 || this.clock < this.noticeAt) return;
    const n = this.notices[this.noticeHead];
    this.noticeHead = (this.noticeHead + 1) % this.notices.length;
    this.noticeCount--;
    this.ui.placeToast(n.title, n.sub);
    if (n.sound) this.audio.play(n.sound);
    this.noticeAt = this.clock + NOTICE_GAP;
    this.anyToastAt = this.clock;
  }

  private findHint(pos: Vec3): void {
    let best = Infinity;
    this.hintKind = 0;
    const seeds = this.seedSpots;
    for (let i = 0; i < seeds.length; i++) {
      if (this.seedFound[i]) continue;
      const d = Math.hypot(seeds[i].x - pos.x, seeds[i].z - pos.z) / 45;
      if (d < 1 && d < best) { best = d; this.hintKind = 1; this.hintX = seeds[i].x; this.hintZ = seeds[i].z; }
    }
    const read = this.progress.data.waystones;
    for (const w of this.waystones) {
      if (read.includes(w.index)) continue;
      const d = Math.hypot(w.x - pos.x, w.z - pos.z) / 80;
      if (d < 1 && d < best) { best = d; this.hintKind = 2; this.hintX = w.x; this.hintZ = w.z; }
    }
    for (const v of this.voices) {
      if (v.kind !== 'fifth' || this.voiceFound[v.index]) continue;
      const d = Math.hypot(v.x - pos.x, v.z - pos.z) / 70;
      if (d < 1 && d < best) { best = d; this.hintKind = 3; this.hintX = v.x; this.hintZ = v.z; }
    }
    const harp = this.harp;
    if (harp && !this.harpFound) {
      const d = Math.hypot(harp.x - pos.x, harp.z - pos.z) / 70;
      if (d < 1 && d < best) { best = d; this.hintKind = 3; this.hintX = harp.x; this.hintZ = harp.z; }
    }
  }

  // =========================================================================
  // Chime-seeds
  // =========================================================================

  private takeSeed(i: number): void {
    const s = this.seedSpots[i];
    const total = this.seedSpots.length;
    let n = 0;
    for (let k = 0; k < total; k++) n += this.seedFound[k];
    this.seedFound[i] = 1;
    this.progress.addIndex('seeds', s.index);
    this.seedField.pop(i);
    const note = seedNote(n);
    this.seedSparkle(s.x, s.y, s.z, note);
    this.ui.toast(`Chime-seed ${n + 1} of ${total}`, 'good');
    if (seedCrowns(n, total)) {
      // the top of a climb: the last three notes fall back down as a little answer
      for (let k = 1; k <= 3; k++) this.cueNote(0.16 * k, seedNote(Math.max(0, n - k * 2)), 'chime', false, 0.6, false, 0, 0, 0);
      this.audio.play('ui.award');
    }
    if (n + 1 >= total && this.progress.add('feats', FEAT.allSeeds)) {
      this.ui.banner('Every chime-seed gathered', 'The whole island rings a little when you walk it now.', 6, 'neutral');
    }
    this.match?.signal(SIGNAL.seed, { i: s.index, n: note });
    this.bookDirty = true;
    this.saveNow = true;
  }

  private seedSparkle(x: number, y: number, z: number, note: number): void {
    const p = this.p;
    p.x = x; p.y = y; p.z = z;
    const o = this.bellOpts;
    o.pos = p; o.size = 'chime'; o.cracked = false; o.volume = 0.9;
    this.audio.bell(note, o);
    const m = this.motes;
    m.tint = BRONZE; m.countScale = 2.2; m.scale = 1.4;
    this.vfx.burst('glints', p, m);
    m.countScale = 1.6; m.scale = 1.8;
    this.vfx.burst('glowMotes', p, m);
    const f = this.flare;
    f.radius = 1; f.color = BRONZE; f.life = 0.16; f.light = false; // small: the one who takes it is standing in it
    this.vfx.flash(f);
  }

  // =========================================================================
  // Voices
  // =========================================================================

  /** The local player did something that should sound a voice: tell the room, unless it is still ringing. */
  private askRing(index: number): void {
    const match = this.match, me = this.me;
    if (index < 0 || !match || !me) return;
    if (!this.cooldowns.ready(index, this.clock)) return;
    match.signal(SIGNAL.ring, { v: this.voices[index].key, by: me.id });
  }

  private onSignal(s: ExploreSignal): void {
    const match = this.match;
    if (!match) return;
    const mine = s.from === match.myId;
    if (s.name === SIGNAL.ring) {
      const i = voiceIndex(this.voices, s.data.v);
      if (i < 0) return;
      const v = this.voices[i];
      if (!this.cooldowns.trigger(i, this.clock, v.cooldown)) return;
      this.sound(i);
      this.rung.add(v.key);
      this.ringUntil[i] = this.clock + (v.size === 'great' ? 9 : 4);
      if (v.major) this.bookDirty = true;
      const me = this.me;
      if (mine) {
        this.progress.bump('bells', 1);
        this.findVoice(i);
      } else if (me && Math.hypot(me.body.pos.x - v.x, me.body.pos.z - v.z) < 30) {
        this.findVoice(i); // heard up close
      }
      if (match.isHost) this.judge(v);
    } else if (s.name === SIGNAL.wake) {
      if (s.from !== match.session.hostId) return;
      const day = typeof s.data.day === 'number' ? s.data.day : Number.NaN;
      if (!Number.isFinite(day) || day === this.wokenDay) return;
      this.wake(day);
    } else if (s.name === SIGNAL.run) {
      if (s.from !== match.session.hostId || this.clock - this.runAt < 6) return;
      this.runAt = this.clock;
      if (s.data.g === 'frets') this.fretsAnswer();
      else if (s.data.g === 'harp') this.harpAnswers();
    } else if (s.name === SIGNAL.seed) {
      if (mine) return;
      const want = s.data.i;
      const note = typeof s.data.n === 'number' && s.data.n >= 0 && s.data.n < 128 ? s.data.n : 74;
      for (const spot of this.seedSpots) {
        if (spot.index === want) { this.seedSparkle(spot.x, spot.y, spot.z, note); break; }
      }
    }
  }

  /** The host's part: decide when the four have rung in one day, and when a row was played in order. */
  private judge(v: Voice): void {
    const match = this.match;
    if (!match) return;
    if (v.kind === 'shrine') {
      const day = islandDay(match.now, match.env.day0, DAY_SECONDS);
      if (this.fourBells.ring(v.element, day)) match.signal(SIGNAL.wake, { day });
    } else if (v.kind === 'fret') {
      if (this.fretRun.play(v.member, this.clock)) match.signal(SIGNAL.run, { g: 'frets' });
    } else if (v.kind === 'pipe') {
      if (this.harpRun.play(v.member, this.clock)) match.signal(SIGNAL.run, { g: 'harp' });
    }
  }

  /** Make a voice heard and seen. */
  private sound(i: number): void {
    const v = this.voices[i];
    const p = this.p;
    p.x = v.x; p.y = v.y; p.z = v.z;
    const o = this.bellOpts;
    o.pos = p; o.size = v.size; o.volume = 1;
    o.cracked = v.cracked && !(v.kind === 'rest' && this.restWhole());
    switch (v.kind) {
      case 'gong': {
        const g = this.playOpts;
        g.pos = p; g.volume = 1; g.pitch = 1;
        this.audio.play('gong', g);
        break;
      }
      case 'pipe': {
        const pipe = this.pipes[v.member];
        if (pipe) {
          if (pipe.handle) pipe.handle.stop(0.2);
          pipe.handle = this.audio.loop('pipe.sing', { pos: { x: v.x, y: v.y, z: v.z }, volume: 1, pitch: noteToFreq(v.note) / noteToFreq(62) });
          pipe.until = this.clock + 2.8;
        }
        break;
      }
      case 'fret':
        o.volume = 0.9;
        this.audio.bell(v.note, o);
        // the echo the stones are named for
        this.cueNote(0.42, v.note, v.size, false, 0.36, true, v.x, v.y, v.z);
        this.cueNote(0.84, v.note, v.size, false, 0.15, true, v.x, v.y, v.z);
        break;
      case 'hush':
        o.volume = 0.3;
        this.audio.bell(v.note, o);
        break;
      case 'quarry':
        o.volume = 0.85;
        this.audio.bell(v.note, o);
        break;
      default:
        this.audio.bell(v.note, o);
    }
    if (this.inSight(v)) this.pulse(i, false);
  }

  /** Near enough to the camera for its light to be worth drawing. */
  private inSight(v: Voice): boolean {
    return Math.hypot(v.x - this.camX, v.z - this.camZ) < FX_RANGE;
  }

  /** Is the Rest ringing whole today (it woke)? */
  private restWhole(): boolean {
    const match = this.match;
    return !!match && islandDay(match.now, match.env.day0, DAY_SECONDS) === this.wokenDay;
  }

  /** The ring of light, motes and glow a voice gives off when it sounds. */
  private pulse(i: number, big: boolean): void {
    const v = this.voices[i];
    const p = this.p;
    const vfx = this.vfx;
    const w = this.wave, lamp = this.lamp, m = this.motes;
    const great = v.size === 'great';
    const scale = big ? 3 : 1;
    p.x = v.x; p.z = v.z;
    p.y = v.kind === 'fret' ? v.floor + 0.12 : v.y - v.half * 0.7;
    w.color = v.color;
    w.wake = 1;
    switch (v.kind) {
      case 'hush':
        w.color = 0x9fb0a8; w.radius = 3.2; w.life = 1.1; w.intensity = 0.7;
        vfx.shockwave(w);
        m.tint = 0xcfd8d0; m.countScale = 0.8; m.scale = 1.6;
        vfx.burst('dust', p, m);
        return;
      case 'fret':
        w.radius = 3.4; w.life = 0.9; w.intensity = 1.8;
        break;
      case 'pipe':
        w.radius = 4; w.life = 1.3; w.intensity = 1.2;
        break;
      case 'quarry':
        w.radius = v.radius + 3.5; w.life = 1.1; w.intensity = 1.1;
        break;
      case 'tower': case 'treble':
        w.radius = 4.5; w.life = 1.2; w.intensity = 2;
        break;
      default:
        w.radius = (great ? 9 : 5) * scale; w.life = great ? 1.8 + scale * 0.6 : 1.2; w.intensity = 2.6; w.wake = 0.3;
    }
    vfx.shockwave(w);
    if (great && v.kind !== 'quarry') {
      // a second, slower ring: big bells are heard twice
      w.radius *= 1.7; w.life *= 1.6; w.intensity *= 0.6; w.wake = 0.12;
      vfx.shockwave(w);
    }
    p.y = v.y;
    m.tint = v.color;
    m.countScale = (great ? 2.6 : 1.4) * scale;
    m.scale = (great ? 3.2 : 1.8) * (big ? 2 : 1);
    vfx.burst(v.kind === 'pipe' ? 'airWisp' : v.kind === 'quarry' ? 'dust' : 'glowMotes', p, m);
    if (v.kind === 'fret' || v.kind === 'tower' || v.kind === 'treble') {
      m.countScale = 1.2; m.scale = 1.4;
      vfx.burst('glints', p, m);
    }
    lamp.color = v.color;
    lamp.intensity = (great ? 55 : 10) * scale;
    lamp.distance = (great ? 22 : 10) * (big ? 2.5 : 1);
    lamp.life = (great ? 2.6 : 1.3) * (big ? 2.5 : 1);
    vfx.light(lamp);
    if (v.kind === 'fifth' || v.kind === 'rest') {
      // what is under water shows on the water
      const f = this.query.fluidAt(v.x, v.z, this.fluid);
      if (f && f.level > v.y) {
        p.y = f.level + 0.06;
        w.radius = 16; w.life = 3; w.intensity = 1.3; w.wake = 0.6;
        vfx.shockwave(w);
        m.countScale = 2; m.scale = 2.5;
        vfx.burst('ripple', p, m);
      }
    }
    if (big) {
      const f = this.flare;
      p.y = v.y;
      f.radius = great ? 16 : 6; f.color = v.color; f.life = 0.5; f.light = false;
      vfx.flash(f);
    }
  }

  /** The Rest wakes: the four answer in turn, the Rest rings whole under them, light stands up from the needle. */
  private wake(day: number): void {
    this.wokenDay = day;
    this.ui.banner('The Rest wakes', 'Four voices in one day. Under the Bowl, something turns over.', 7, 'neutral');
    let k = 0;
    for (const el of ['earth', 'water', 'fire', 'air'] as const) {
      const i = voiceIndex(this.voices, el);
      this.cue(0.4 + k * 1.15, ELEMENT_NOTE[el], 'great', false, 0.7, false, 0, 0, 0, i, true, '');
      k++;
    }
    const rest = voiceIndex(this.voices, 'rest');
    this.cue(0.4 + k * 1.15 + 0.3, REST_NOTE, 'great', false, 1, false, 0, 0, 0, rest, true, 'shrine.wake');
    this.cue(0.4 + k * 1.15 + 2.9, REST_NOTE, 'great', false, 0.55, false, 0, 0, 0, rest, true, '');
    this.beacon.light();
    this.restUntil = this.clock + 50;
    this.progress.bump('wakes', 1);
    this.progress.add('feats', FEAT.wokeRest);
    this.bookDirty = true;
    this.saveNow = true;
  }

  /** The Fretstones were played low to high: the row runs back up by itself, and those nearby have done it. */
  private fretsAnswer(): void {
    let k = 0, cx = 0, cz = 0, n = 0;
    for (const v of this.voices) {
      if (v.kind !== 'fret') continue;
      this.cue(0.9 + v.member * 0.085, v.note + 12, 'shrine', false, 0.55, true, v.x, v.y, v.z, v.index, false, '');
      cx += v.x; cz += v.z; n++; k = Math.max(k, v.member);
    }
    this.cue(0.9 + (k + 1) * 0.085 + 0.1, scaleNote(0, 2), 'chime', false, 0.8, false, 0, 0, 0, -1, false, 'ui.award');
    const me = this.me;
    if (me && n > 0 && Math.hypot(me.body.pos.x - cx / n, me.body.pos.z - cz / n) < 60) {
      if (this.progress.add('feats', FEAT.fretRun)) this.ui.toast('The Fretstone scale, low to high. The String remembers it.', 'good');
      this.bookDirty = true;
      this.saveNow = true;
    }
  }

  /** The Wind Harp was played low to high: every pipe sings at once for a breath. */
  private harpAnswers(): void {
    let cx = 0, cz = 0, n = 0;
    for (const v of this.voices) {
      if (v.kind !== 'pipe') continue;
      const pipe = this.pipes[v.member];
      if (pipe) {
        if (pipe.handle) pipe.handle.stop(0.2);
        pipe.handle = this.audio.loop('pipe.sing', { pos: { x: v.x, y: v.y, z: v.z }, volume: 1, pitch: noteToFreq(v.note) / noteToFreq(62) });
        pipe.until = this.clock + 6.5;
      }
      this.cue(0.3 + v.member * 0.25, -1, 'chime', false, 0, false, 0, 0, 0, v.index, true, '');
      cx += v.x; cz += v.z; n++;
    }
    const me = this.me;
    if (me && n > 0 && Math.hypot(me.body.pos.x - cx / n, me.body.pos.z - cz / n) < 60) {
      if (this.progress.add('feats', FEAT.harpRun)) this.ui.toast('The Wind Harp plays whole, and the gorge holds its breath to listen.', 'good');
      this.audio.play('ui.award');
      this.bookDirty = true;
      this.saveNow = true;
    }
  }

  // =========================================================================
  // Things due a moment from now
  // =========================================================================

  private cue(
    delay: number, note: number, size: VoiceSize, cracked: boolean, volume: number, positional: boolean,
    x: number, y: number, z: number, pulse: number, big: boolean, sound: string,
  ): void {
    for (const c of this.cues) {
      if (c.live) continue;
      c.live = true; c.at = this.clock + delay; c.note = note; c.size = size; c.cracked = cracked; c.volume = volume;
      c.positional = positional; c.x = x; c.y = y; c.z = z; c.pulse = pulse; c.big = big; c.sound = sound;
      return;
    }
  }

  private cueNote(delay: number, note: number, size: VoiceSize, cracked: boolean, volume: number, positional: boolean, x: number, y: number, z: number): void {
    this.cue(delay, note, size, cracked, volume, positional, x, y, z, -1, false, '');
  }

  private runCues(): void {
    const clock = this.clock;
    for (const c of this.cues) {
      if (!c.live || clock < c.at) continue;
      c.live = false;
      if (c.note >= 0) {
        const o = this.bellOpts;
        if (c.positional) { this.p.x = c.x; this.p.y = c.y; this.p.z = c.z; o.pos = this.p; } else o.pos = undefined;
        o.size = c.size; o.cracked = c.cracked; o.volume = c.volume;
        this.audio.bell(c.note, o);
      }
      if (c.sound) this.audio.play(c.sound);
      if (c.pulse >= 0) {
        const v = this.voices[c.pulse];
        if (c.big || this.inSight(v)) this.pulse(c.pulse, c.big);
      }
    }
  }

  // =========================================================================
  // The interact key
  // =========================================================================

  private updatePrompt(me: ExploreFighter): void {
    const match = this.match;
    const pos = me.body.pos;
    let pick = -1;
    if (match && me.alive && !inFight(match.sim.time, me.lastHurtAt, this.lastDealtAt)) {
      pick = pickInteractable(this.targets, pos.x, pos.y, pos.z, me.body.yaw, INTERACT_REACH, me.body.grounded ? REACH_BELOW : REACH_BELOW_AFLOAT);
    }
    if (pick < 0) {
      this.prompt = null;
      this.promptFor = -1;
      this.interactQueued = false;
      return;
    }
    const t = this.targets[pick];
    const pr = this.promptObj;
    if (pick !== this.promptFor) {
      this.promptFor = pick;
      pr.text = t.text;
      pr.key = this.input.label('interact');
    }
    if (t.kind === 0) {
      // the ring around the key fills while the voice is still sounding
      const left = this.cooldowns.remaining(t.ref, this.clock, this.voices[t.ref].cooldown);
      pr.progress = left > 0 ? 1 - left : undefined;
    } else {
      pr.progress = undefined;
    }
    this.prompt = pr;
    if (this.interactQueued) {
      this.interactQueued = false;
      if (t.kind === 0) this.askRing(t.ref);
      else this.read(t.ref);
    }
  }

  private read(i: number): void {
    const w = this.waystones[i];
    this.reading = i;
    this.readUntil = this.clock + Math.max(9, 4 + w.text.length * 0.1);
    this.audio.play('ui.click');
    if (this.progress.addIndex('waystones', w.index)) {
      const n = this.progress.data.waystones.length;
      const total = this.waystones.length;
      this.ui.toast(`Waystone ${n} of ${total} copied into the Songbook`, 'good');
      this.audio.play('ui.unlock');
      const p = this.p;
      p.x = w.x; p.y = w.y + 0.4; p.z = w.z;
      const m = this.motes;
      m.tint = BRONZE; m.countScale = 1.6; m.scale = 1.6;
      this.vfx.burst('glowMotes', p, m);
      if (n >= total && this.progress.add('feats', FEAT.allWaystones)) {
        this.ui.banner('The twelve stones', 'Every waystone read. The Tuners have said what they meant to say.', 6, 'neutral');
        this.audio.play('ui.award');
      }
      this.bookDirty = true;
      this.saveNow = true;
    }
  }

  // =========================================================================
  // Lessons
  // =========================================================================

  private updateLessons(me: ExploreFighter, walked: number): void {
    const guide = this.guide;
    const t = guide.tracker;
    const pos = me.body.pos;
    const clock = this.clock;
    let stone = -1, stoneD = STONE_REACH;
    let away = false;
    for (const s of this.stones) {
      const d = Math.hypot(pos.x - s.x, pos.z - s.z);
      if (d < stoneD && Math.abs(pos.y - s.y) < 3.5) { stoneD = d; stone = s.lesson; }
      if (guide.source === 'stone' && s.lesson === t.lesson && d > STONE_AWAY) away = true;
    }
    const fresh = !this.settings.get('seenTutorial');
    guide.steer(clock, me.alive ? stone : -1, fresh, away, this.isLessonDone);
    if (t.lesson >= 0 && me.alive) {
      t.move(walked);
      t.breath(me.breath);
      t.ult(me.ult);
    }
    const learned = guide.collect(clock);
    if (learned >= 0) this.lessonLearned(learned, pos);
    if (fresh && guide.celebrating(clock) < 0 && nextFirstStep(this.isLessonDone) < 0) {
      this.settings.set('seenTutorial', true);
      this.ui.toast('That is the start of it. The eight lesson stones on the Tuning Green teach the rest.', 'info');
      this.ui.toast('Tap Tab for the scoreboard, where duels and the other game modes start.', 'info');
    }
  }

  private lessonLearned(lesson: number, pos: Vec3): void {
    const first = this.progress.addIndex('lessons', lesson);
    this.lessonDone[lesson] = 1;
    for (let k = 0; k < 3; k++) this.cueNote(k * 0.13, scaleNote(k * 2 + (lesson % 3), 2), 'chime', false, 0.65, false, 0, 0, 0);
    const p = this.p;
    p.x = pos.x; p.y = pos.y + 1.1; p.z = pos.z;
    const m = this.motes;
    m.tint = BRONZE; m.countScale = 2.4; m.scale = 2.2;
    this.vfx.burst('glowMotes', p, m);
    m.countScale = 1.5; m.scale = 1.6;
    this.vfx.burst('glints', p, m);
    if (!first) return;
    let n = 0;
    for (let i = 0; i < LESSONS.length; i++) n += this.lessonDone[i];
    this.ui.toast(`Lesson learned: ${LESSONS[lesson].title} (${n} of ${LESSONS.length})`, 'good');
    if (n >= LESSONS.length && this.progress.add('feats', FEAT.allLessons)) {
      this.ui.banner('Eight lessons learned', 'The stones have nothing more to teach. The island has plenty.', 6, 'neutral');
      this.audio.play('ui.award');
    }
    this.bookDirty = true;
    this.saveNow = true;
  }

  // =========================================================================
  // The card
  // =========================================================================

  private updateCard(pos: Vec3): void {
    const clock = this.clock;
    const card = this.card;
    if (this.reading >= 0) {
      const w = this.waystones[this.reading];
      if (clock >= this.readUntil || Math.hypot(pos.x - w.x, pos.z - w.z) > 7) this.reading = -1;
    }
    if (this.reading >= 0) {
      const w = this.waystones[this.reading];
      const key = 1000 + w.index;
      if (key !== this.cardKey) {
        this.cardKey = key;
        card.id = `x.way${w.index}`;
        card.title = `Waystone ${w.index + 1} · ${w.place}`;
        card.text = `“${w.text}”`;
        card.keys.length = 0;
      }
      card.progress = undefined;
      this.tutorial = card;
      return;
    }
    const guide = this.guide;
    const done = guide.celebrating(clock);
    const lesson = done >= 0 ? done : guide.tracker.lesson;
    if (lesson < 0) {
      this.tutorial = null;
      this.cardKey = 0;
      return;
    }
    const key = (done >= 0 ? 2000 : guide.source === 'auto' ? 3000 : 4000) + lesson;
    if (key !== this.cardKey) {
      this.cardKey = key;
      const def = LESSONS[lesson];
      card.id = `x.lesson${lesson}`;
      card.title = lessonHeading(lesson, guide.source, done >= 0);
      card.text = def.text;
      card.keys.length = 0;
      for (const a of def.actions) card.keys.push(this.input.label(a));
    }
    card.progress = done >= 0 ? 1 : guide.tracker.progress;
    this.tutorial = card;
  }

  // =========================================================================
  // Compass
  // =========================================================================

  /** Append the compass markers worth showing right now. */
  markers(out: CompassMarker[]): void {
    const me = this.me;
    if (!me || !this.match) return;
    const pos = me.body.pos;
    const clock = this.clock;
    this.markerCount = 0;
    // the Rest, while its light stands
    if (clock < this.restUntil) this.putMarker(out, pos, 'x.rest', 'voice', this.beacon.group.position.x, this.beacon.group.position.z, 'The Rest wakes', '#ffe2a8');
    // bells that have just rung somewhere out of sight
    let rings = 0;
    for (let i = 0; i < this.voices.length && rings < 3; i++) {
      if (clock >= this.ringUntil[i]) continue;
      const v = this.voices[i];
      if (Math.hypot(v.x - pos.x, v.z - pos.z) < 12) continue;
      this.putMarker(out, pos, this.ringId[i], 'voice', v.x, v.z, v.name, this.voiceCss[i]);
      rings++;
    }
    // the stone whose lesson is running, once the pupil has stepped away; the stones themselves for a newcomer on the Green
    const guide = this.guide;
    const atStone = guide.source === 'stone';
    if (atStone || (!this.settings.get('seenTutorial') && this.placeNow >= 0 && this.places[this.placeNow].slug === 'tuning-green')) {
      const want = atStone ? guide.tracker.lesson : 0;
      for (const s of this.stones) {
        if (s.lesson !== want) continue;
        if (Math.hypot(s.x - pos.x, s.z - pos.z) > 5) this.putMarker(out, pos, 'x.lesson', 'objective', s.x, s.z, atStone ? 'Lesson stone' : 'Lesson stones', '#8fd9c4');
        break;
      }
    }
    // one quiet hint toward the nearest thing still unfound
    if (this.hintKind > 0) {
      const label = this.hintKind === 1 ? 'Chime-seed' : this.hintKind === 2 ? 'Waystone' : '?';
      this.putMarker(out, pos, 'x.hint', this.hintKind === 3 ? 'voice' : 'objective', this.hintX, this.hintZ, label, '#ffc266');
    }
  }

  private putMarker(out: CompassMarker[], from: Vec3, id: string, kind: CompassMarker['kind'], x: number, z: number, label: string, color: string): void {
    if (this.markerCount >= this.markerPool.length) return;
    const mk = this.markerPool[this.markerCount++];
    mk.id = id; mk.kind = kind; mk.label = label; mk.color = color;
    mk.bearing = bearing(from.x, from.z, x, z);
    mk.distance = Math.hypot(x - from.x, z - from.z);
    out.push(mk);
  }
}
