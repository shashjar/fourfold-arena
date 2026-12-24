// Exploring the Isle of Quire: the real renderer, sky, island, effects, interface and
// the Explore system around a walker with real footing (the game's character controller),
// but no room and no fighting. A stand-in match loops signals back, so bells ring, the
// Rest wakes and rows play exactly as they would for the host of a room.
//
// URL parameters (all optional):
//   at      where to stand: a voice (air fire water earth rest fifth gong quarry:0 fret:3 pipe:1 tower:coda treble hush),
//           seed:N, waystone:N, lesson:N, dummy:N, a place (bellows, tuning-green…), a POI id, or "x,z" in metres
//   back    metres to stand off from it (default 2.2)      side   which side to stand on, degrees clockwise from north
//   yaw, pitch   look angles in degrees (default: at the thing)
//   pull, rise   move the camera back along the view / up, metres, to see the spot from outside
//   do      things to do, in order, comma separated, each "name[:arg][@seconds]":
//             interact · ring[:voice] · wake · frets · harp · collect[:n] · read · book ·
//             strike[:n] heavy[:n] guard turn sig tech1 tech2 dash[:n] ult jump[:n] walk:metres · spend:breath · hurt
//   freeze  run this many seconds at once, then hold the moment (for screenshots); without it the page runs live
//   t       time of day 0–1 (default 0.42)     weather   clear | overcast | downpour | gale | heatwave | fog | thunderhead | hush
//   new     1 = a brand-new player (the first three lessons run by themselves)
//   have    what has been found already: mid | all | parts like seeds:12+places:8+waystones:5+voices:air.fire+lessons:3
//   save    1 = keep progress in this browser (default: in memory only, so every visit starts the same)
//   bare    1 = leave out the hand-bells world generation hangs at each chime-seed
//   q       low | medium | high      fov   degrees      dbg   0 hides the corner text      seed   world seed
//
// By hand: click to take the mouse, WASD to walk, Space to jump, G to interact, LMB to strike (hold for a heavy),
// RMB to guard (tap for a Turn), Q E F Shift R for the rest of a kit, B opens the Songbook.

import * as THREE from 'three';
import { AudioEngine } from '../src/audio';
import { Emitter } from '../src/core/events';
import { Input } from '../src/core/input';
import { v3, type Vec3 } from '../src/core/math';
import { SettingsStore, type Quality, type Settings } from '../src/core/settings';
import {
  Explore, PROGRESS_KEY, emptyProgress, type ExploreFighter, type ExploreMatch, type ExploreSignal, type KeyValueStore,
} from '../src/game/explore';
import { emptyIntent, PlayerIntent } from '../src/game/intent';
import type { Match } from '../src/game/match/match';
import { Environment, WEATHER_PRESETS, type WeatherPresetName } from '../src/render/environment';
import { GameRenderer } from '../src/render/renderer';
import { Vfx } from '../src/render/vfx';
import type { SimFighter } from '../src/sim';
import '../src/sim/fighters/ines';
import { CharacterController, CollisionWorld } from '../src/sim/physics';
import { playableFighters } from '../src/sim/registry';
import { TUNING, type Fighter, type SimEvents, type Slot } from '../src/sim/types';
import { GameUi } from '../src/ui';
import type { CompassMarker, HudState } from '../src/ui/api';
import { generateWorld } from '../src/world/gen/index';
import { WorldQuery } from '../src/world/query';
import { WorldView } from '../src/world/render/worldview';

/** Compile-time proof that the game's room and fighter are what Explore asks for. */
type Fits<A extends B, B> = A;
export type RoomFits = Fits<Match, ExploreMatch>;
export type FighterFits = Fits<SimFighter, ExploreFighter>;

const params = new URLSearchParams(location.search);
const num = (name: string, fallback: number): number => {
  const v = params.get(name);
  const n = v === null || v === '' ? NaN : Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const qParam = params.get('q');
const quality: Quality = qParam === 'low' || qParam === 'medium' || qParam === 'high' ? qParam : 'high';
const weatherParam = params.get('weather') ?? 'clear';
const weatherName: WeatherPresetName = weatherParam in WEATHER_PRESETS ? (weatherParam as WeatherPresetName) : 'clear';
const DEG = Math.PI / 180;

const canvas = document.getElementById('view') as HTMLCanvasElement;
const dbg = document.getElementById('dbg') as HTMLDivElement;
if (params.get('dbg') === '0') dbg.style.display = 'none';

// ---- the world, drawn -----------------------------------------------------------
const game = new GameRenderer(canvas, quality);
game.dynamicResolution = false;
game.setFov(num('fov', 75));
const env = new Environment(game.scene, quality);
env.timeOfDay = num('t', 0.42);
env.setWeather(WEATHER_PRESETS[weatherName], 0);
const world = generateWorld(num('seed', 1));
if (params.get('bare') === '1') world.props = world.props.filter((p) => p.kind !== 'bellSmall');
const query = new WorldQuery(world);
const view = new WorldView(game, env, world, query);
const vfx = new Vfx(game.scene, { quality, groundHeight: (x, z) => query.heightAt(x, z) });
vfx.onFlash = (strength) => env.flash(strength);
const audio = new AudioEngine();
const camera = game.camera;
camera.rotation.order = 'YXZ';

// ---- interface, input, settings ---------------------------------------------------
const realSettings = new SettingsStore();
const input = new Input();
const ui = new GameUi(document.getElementById('ui') as HTMLElement, { settings: realSettings, input });
const fighter = playableFighters()[0];
ui.setFighters([fighter], fighter.id);
ui.show(null);
input.attach(canvas);
/** The demo keeps "has seen the tutorial" to itself, so trying it out does not change the real game's setting. */
let seenTutorial = params.get('new') !== '1';
const settings = {
  get<K extends keyof Settings>(key: K): Settings[K] {
    return (key === 'seenTutorial' ? seenTutorial : realSettings.get(key)) as Settings[K];
  },
  set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    if (key === 'seenTutorial') seenTutorial = value === true;
  },
};

// ---- progress -----------------------------------------------------------------------
class MemoryStorage implements KeyValueStore {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null { return this.map.get(key) ?? null; }
  setItem(key: string, value: string): void { this.map.set(key, value); }
}
const storage: KeyValueStore = params.get('save') === '1' ? window.localStorage : new MemoryStorage();

// ---- a room that is only this page ---------------------------------------------------
let clock = 0;
const simEvents = new Emitter<SimEvents>();
const roomEvents = new Emitter<{ signal: ExploreSignal }>();
const match: ExploreMatch = {
  isHost: true,
  myId: 1,
  get now(): number { return clock; },
  session: { hostId: 1 },
  env: { day0: 0 },
  signal(name, data) { roomEvents.emit('signal', { from: 1, name, data }); },
  events: roomEvents,
  sim: { get time(): number { return clock; }, events: simEvents },
};

const explore = new Explore({ world, query, scene: game.scene, ui, audio, vfx, input, settings, storage });

// what has been found already
const have = params.get('have');
if (have) {
  const p = emptyProgress();
  const firstN = (n: number, total: number): number[] => Array.from({ length: Math.min(total, Math.max(0, n)) }, (_, i) => i);
  const minor = explore.voices.filter((v) => !v.major).map((v) => v.key);
  const apply = (part: string): void => {
    const [name, arg = ''] = part.split(':');
    const n = arg === 'all' || arg === '' ? 9999 : Number(arg);
    if (name === 'seeds') p.seeds = firstN(n, explore.seedSpots.length);
    else if (name === 'places') p.places = explore.places.slice(0, n).map((x) => x.slug);
    else if (name === 'waystones') p.waystones = firstN(n, explore.waystones.length);
    else if (name === 'lessons') p.lessons = firstN(n, 8);
    else if (name === 'voices') p.voices = arg === 'all' || arg === '' ? explore.voices.map((v) => v.key) : arg.split('.');
    else if (name === 'feats') p.feats = arg.split('.');
  };
  if (have === 'mid') {
    p.places = explore.places.filter((_, i) => i % 3 !== 1).map((x) => x.slug);
    p.voices = ['air', 'water', 'rest', 'gong', ...minor.filter((_, i) => i % 2 === 0)];
    p.waystones = [0, 2, 3, 5, 8, 9];
    p.seeds = firstN(17, explore.seedSpots.length);
    p.lessons = [0, 1, 2, 3, 5];
    p.feats = ['fret-run'];
    p.records = { fall: 23.6, high: 141.8, walked: 6240, bells: 58, wakes: 1 };
  } else if (have === 'all') {
    p.places = explore.places.map((x) => x.slug);
    p.voices = explore.voices.map((v) => v.key);
    p.waystones = firstN(99, explore.waystones.length);
    p.seeds = firstN(99, explore.seedSpots.length);
    p.lessons = firstN(8, 8);
    p.feats = ['fret-run', 'harp-run', 'woke-rest', 'found-harp', 'all-waystones', 'all-seeds', 'all-lessons'];
    p.records = { fall: 61.2, high: 146.3, walked: 48210, bells: 412, wakes: 7 };
  } else {
    have.split('+').forEach(apply);
  }
  storage.setItem(PROGRESS_KEY, JSON.stringify(p));
}

// ---- the walker --------------------------------------------------------------------------
const col = new CollisionWorld(query, world.colliders);
const ctl = new CharacterController(col);
const body = ctl.createBody(v3(-95.5, 35, 95.5), -0.8);
const walker = { id: 1, alive: true, lastHurtAt: -1e9, breath: TUNING.breathMax as number, ult: 0, body };
const asFighter = walker as unknown as Fighter;
const intent = new PlayerIntent(input);
const fi = emptyIntent();
const eye = v3();
const pull = num('pull', 0);
const rise = num('rise', 0);

interface Spot { x: number; y: number; z: number; radius: number }
const poiSpot = (kind: string, index: number): Spot | null => {
  for (const p of world.pois) {
    if (p.kind !== kind) continue;
    const i = p.data?.index ?? p.data?.lesson;
    if (i === index) return { x: p.x, y: p.y, z: p.z, radius: kind === 'chimeSeed' ? 0.4 : kind === 'lessonStone' ? -0.4 : 0.6 };
  }
  return null;
};
const resolve = (at: string): Spot | null => {
  const xz = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(at);
  if (xz) {
    const x = Number(xz[1]), z = Number(xz[2]);
    return { x, y: col.groundHeight(x, z, 400), z, radius: -1 };
  }
  const voice = explore.voices.find((v) => v.key === at);
  if (voice) return { x: voice.x, y: voice.y, z: voice.z, radius: voice.radius };
  const m = /^(seed|waystone|lesson|dummy):(\d+)$/.exec(at);
  if (m) return poiSpot({ seed: 'chimeSeed', waystone: 'waystone', lesson: 'lessonStone', dummy: 'dummy' }[m[1]] ?? '', Number(m[2]));
  const place = explore.places.find((p) => p.slug === at);
  if (place) return { x: place.x, y: col.groundHeight(place.x, place.z, 400), z: place.z, radius: -1 };
  const poi = world.pois.find((p) => p.id === at || p.id.replace(/~\d+$/, '') === at);
  return poi ? { x: poi.x, y: poi.y, z: poi.z, radius: 0.6 } : null;
};

const place = (): void => {
  const at = params.get('at');
  const spot = at ? resolve(at) : null;
  if (at && !spot) console.warn(`[explore demo] nothing called "${at}"`);
  if (!spot) {
    ctl.teleport(body, v3(body.pos.x, col.groundHeight(body.pos.x, body.pos.z, 400), body.pos.z), true);
    intent.yaw = -0.8;
    return;
  }
  if (spot.radius === -1) {
    ctl.teleport(body, v3(spot.x, spot.y, spot.z), true);
    return;
  }
  // stand off from it, by default on the side that faces the middle of the island
  const r = Math.hypot(spot.x, spot.z);
  const side = params.has('side') ? num('side', 0) * DEG : r > 1 ? Math.atan2(-spot.x, spot.z) : Math.PI;
  const d = spot.radius + num('back', 2.2);
  const x = spot.x + Math.sin(side) * d, z = spot.z - Math.cos(side) * d;
  const y = col.groundHeight(x, z, spot.y + 1.2);
  ctl.teleport(body, v3(x, y, z), true);
  ctl.eyePosition(body, eye);
  intent.yaw = Math.atan2(-(spot.x - x), -(spot.z - z));
  intent.pitch = Math.max(-1.2, Math.min(1.2, Math.atan2(spot.y - eye.y, Math.hypot(spot.x - x, spot.z - z))));
};
place();
if (params.has('yaw')) intent.yaw = num('yaw', 0) * DEG;
if (params.has('pitch')) intent.pitch = num('pitch', 0) * DEG;

// ---- pretend combat: enough of a kit to try the lessons and to hit bells -------------------
const release = (slot: Exclude<Slot, 'guard'>): void => {
  simEvents.emit('action', { f: asFighter, ability: fighter.abilities[slot], step: 0, phase: 'release', charge: 0, pose: 'jabL' });
  if (slot === 'strike') { walker.breath -= TUNING.strikeBreath; walker.ult = Math.min(100, walker.ult + 9); }
  else if (slot === 'heavy') { walker.breath -= TUNING.heavyBreath; walker.ult = Math.min(100, walker.ult + 20); }
  else if (slot === 'ultimate') walker.ult = 0;
  else walker.breath -= 12;
  walker.breath = Math.max(0, walker.breath);
  lastSpend = clock;
};
const guardEvent = (what: 'up' | 'down' | 'whiff'): void => simEvents.emit('guard', { f: asFighter, what, pos: body.pos });
const jumpEvent = (): void => simEvents.emit('body', { f: asFighter, what: 'jump', power: 1, surface: body.groundSurface });
let lastSpend = -10;
let primaryAt = -1;
let guardAt = -1;
let guardUp = false;
const KEY_SLOT: Partial<Record<string, Exclude<Slot, 'guard'>>> = {
  secondary: 'signature', ability1: 'tech1', ability2: 'tech2', mobility: 'mobility', ultimate: 'ultimate',
};
input.on('action', (e) => {
  if (e.captured || !input.locked) return;
  if (e.action === 'primary') {
    if (e.down) primaryAt = clock;
    else if (primaryAt >= 0) { release(clock - primaryAt >= TUNING.heavyHoldThreshold ? 'heavy' : 'strike'); primaryAt = -1; }
  } else if (e.action === 'guard') {
    if (e.down) { guardAt = clock; guardUp = false; }
    else if (guardAt >= 0) { guardEvent(guardUp ? 'down' : 'whiff'); guardAt = -1; guardUp = false; }
  } else if (e.down) {
    const slot = KEY_SLOT[e.action];
    if (slot && (slot !== 'ultimate' || walker.ult >= 100)) release(slot);
  }
});
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyB' && !ui.capturesInput) ui.open('songbook');
});
window.addEventListener('click', () => {
  void audio.unlock();
  if (ui.screen === null && !ui.wantsPointer) input.requestLock();
});
window.addEventListener('resize', () => game.resize());

// ---- things to do, from the URL ------------------------------------------------------------
interface Deed { at: number; name: string; arg: string }
const deeds: Deed[] = [];
{
  let t = 0.1;
  for (const token of (params.get('do') ?? '').split(',')) {
    if (!token) continue;
    const [head, when] = token.split('@');
    const cut = head.indexOf(':');
    const name = cut < 0 ? head : head.slice(0, cut);
    const arg = cut < 0 ? '' : head.slice(cut + 1);
    t = when !== undefined && Number.isFinite(Number(when)) ? Number(when) : t + 0.25;
    deeds.push({ at: t, name, arg });
  }
}
let walkLeft = 0;
let interactUp = false;
const nearestVoice = (): string => {
  let best = '', bestD = Infinity;
  for (const v of explore.voices) {
    const d = Math.hypot(v.x - body.pos.x, v.z - body.pos.z) - v.radius;
    if (d < bestD) { bestD = d; best = v.key; }
  }
  return best;
};
const ring = (key: string): void => match.signal('x.ring', { v: key, by: walker.id });
const SLOT_OF: Record<string, Exclude<Slot, 'guard'>> = {
  strike: 'strike', heavy: 'heavy', sig: 'signature', tech1: 'tech1', tech2: 'tech2', dash: 'mobility', ult: 'ultimate',
};
const perform = (d: Deed): void => {
  const count = Math.max(1, Math.floor(Number(d.arg)) || 1);
  switch (d.name) {
    case 'interact': case 'read':
      input.setSynthetic('interact', true);
      interactUp = true;
      break;
    case 'ring': ring(d.arg || nearestVoice()); break;
    case 'wake': for (const el of ['air', 'fire', 'water', 'earth']) ring(el); break;
    case 'frets': case 'harp': {
      const row = explore.voices.filter((v) => v.group === d.name).sort((a, b) => a.member - b.member);
      row.forEach((v, i) => deeds.push({ at: clock + i * 0.3, name: 'ring', arg: v.key }));
      break;
    }
    case 'collect': {
      // walk through the nearest seeds, one after another, and come back
      const home = v3(body.pos.x, body.pos.y, body.pos.z);
      const spots = explore.seedSpots.slice().sort((a, b) => Math.hypot(a.x - home.x, a.z - home.z) - Math.hypot(b.x - home.x, b.z - home.z));
      const found = explore.progress.data.seeds;
      let left = count;
      for (const s of spots) {
        if (left <= 0) break;
        if (found.includes(s.index)) continue;
        body.pos.x = s.x; body.pos.y = s.y - 0.95; body.pos.z = s.z;
        explore.update(0, walker, camera);
        left--;
      }
      body.pos.x = home.x; body.pos.y = home.y; body.pos.z = home.z;
      explore.update(0, walker, camera); // one frame at home, so the round trip is not taken for a walk
      break;
    }
    case 'book': ui.open('songbook'); break;
    case 'guard': guardEvent('up'); break;
    case 'turn': guardEvent('whiff'); break;
    case 'jump': for (let i = 0; i < count; i++) jumpEvent(); break;
    case 'walk': walkLeft = Number(d.arg) || 10; break;
    case 'spend': walker.breath = Math.max(0, Math.min(100, Number(d.arg) || 40)); lastSpend = clock; break;
    case 'hurt': walker.lastHurtAt = clock; break;
    default: {
      const slot = SLOT_OF[d.name];
      if (slot) for (let i = 0; i < count; i++) release(slot);
      else console.warn(`[explore demo] unknown deed "${d.name}"`);
    }
  }
};

// ---- the HUD ---------------------------------------------------------------------------------
const markers: CompassMarker[] = [];
const hud: HudState = {
  visible: true, fighterId: fighter.id, hp: fighter.maxHp, maxHp: fighter.maxHp, shield: 0, breath: 100, breathMax: TUNING.breathMax,
  winded: false, ult: 0, slots: {}, statuses: [], strain: null, crosshair: { charge: 0, guarding: false, onEnemy: false }, heading: 0,
  markers, interact: null, tutorial: null, weather: null, ping: -1, fps: 60, fx: {}, respawn: null, spectate: null,
};

// ---- the loop ---------------------------------------------------------------------------------
const FIXED = 1 / 60;
const forward = new THREE.Vector3();
const focus = new THREE.Vector3();
const aim = v3();
let lastWalkX = body.pos.x, lastWalkZ = body.pos.z;

/** Advance the walker and everything that listens to it by `dt` seconds. */
const advance = (dt: number, live: boolean): void => {
  clock += dt;
  for (let i = 0; i < deeds.length; i++) {
    if (deeds[i].at <= clock) { const d = deeds[i]; deeds.splice(i--, 1); perform(d); }
  }
  intent.fill(fi, live && input.locked && !ui.capturesInput);
  if (walkLeft > 0) {
    fi.move.moveY = 1;
    walkLeft -= Math.hypot(body.pos.x - lastWalkX, body.pos.z - lastWalkZ);
  }
  lastWalkX = body.pos.x; lastWalkZ = body.pos.z;
  if (dt > 0) {
    ctl.step(body, fi.move, dt);
    if (body.events.jumped || body.events.airJumped) jumpEvent();
    if (guardAt >= 0 && !guardUp && clock - guardAt >= 0.15) { guardUp = true; guardEvent('up'); }
    if (guardUp) { walker.breath = Math.max(0, walker.breath - 8 * dt); lastSpend = clock; }
    if (clock - lastSpend > TUNING.breathRegenDelay) walker.breath = Math.min(TUNING.breathMax, walker.breath + TUNING.breathRegen * dt);
  }
  ctl.eyePosition(body, eye);
  forward.set(-Math.sin(intent.yaw) * Math.cos(intent.pitch), Math.sin(intent.pitch), -Math.cos(intent.yaw) * Math.cos(intent.pitch));
  camera.position.set(eye.x - forward.x * pull, eye.y - forward.y * pull + rise, eye.z - forward.z * pull);
  camera.rotation.set(intent.pitch, intent.yaw, 0);
  camera.updateMatrixWorld();

  explore.update(dt, walker, camera);
  vfx.update(dt, camera);
  aim.x = forward.x; aim.y = forward.y; aim.z = forward.z;
  audio.setListener(eye, aim);
  audio.update(dt);

  markers.length = 0;
  explore.markers(markers);
  hud.heading = -intent.yaw;
  hud.breath = walker.breath;
  hud.winded = walker.breath <= 0.5;
  hud.ult = walker.ult;
  hud.interact = explore.prompt;
  hud.tutorial = explore.tutorial;
  hud.visible = ui.screen === null;
  ui.setHud(hud);
  ui.update(dt);
  input.uiCapture = ui.capturesInput;
  if (interactUp && !input.pressed('interact')) { input.setSynthetic('interact', false); interactUp = false; }
  input.endFrame();
};

const draw = (dt: number): void => {
  focus.set(eye.x, eye.y, eye.z);
  env.update(dt, camera, focus);
  view.update(dt, camera);
  game.render(dt);
};

const freeze = params.has('freeze') ? Math.max(0, num('freeze', 0)) : -1;
let last = performance.now();
let acc = 0;
let dbgAt = 0;
const frame = (now: number): void => {
  const real = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (freeze >= 0) {
    advance(0, false); // held: the moment stays as it is
    draw(0);
  } else {
    if (input.locked && !ui.capturesLook) intent.look(realSettings.get('sensitivity'));
    else input.consumeLook();
    acc += real;
    let steps = 0;
    while (acc >= FIXED && steps < 6) { advance(FIXED, true); acc -= FIXED; steps++; }
    if (steps === 0) advance(0, true);
    draw(real);
  }
  if (now >= dbgAt) {
    dbgAt = now + 250;
    const d = explore.progress.data;
    const deg = 180 / Math.PI;
    dbg.textContent =
      `${query.placeNameAt(body.pos.x, body.pos.z)}   t=${clock.toFixed(1)}s${freeze >= 0 ? ' (held)' : ''}\n` +
      `prompt: ${explore.prompt ? explore.prompt.text : '—'}   card: ${explore.tutorial ? explore.tutorial.title : '—'}\n` +
      `found: ${d.places.length} places · ${d.voices.length} voices · ${d.waystones.length} waystones · ${d.seeds.length} seeds · ${d.lessons.length} lessons\n` +
      `at=${body.pos.x.toFixed(1)},${body.pos.z.toFixed(1)}&yaw=${(intent.yaw * deg).toFixed(0)}&pitch=${(intent.pitch * deg).toFixed(0)}  y=${body.pos.y.toFixed(1)}`;
  }
  requestAnimationFrame(frame);
};

const w = window as unknown as {
  __explore: Explore; __match: ExploreMatch; __walker: typeof walker; __ui: GameUi; __ready: boolean; __ring: (key: string) => void;
};
w.__explore = explore;
w.__match = match;
w.__walker = walker;
w.__ui = ui;
w.__ring = ring;
w.__ready = false;

explore.enter(match);
advance(0, false);
draw(0);
void game.warmUp().then(() => {
  if (freeze >= 0) {
    // run the asked-for seconds in one go, then hold
    const steps = Math.round(freeze / (1 / 30));
    for (let i = 0; i < steps; i++) advance(1 / 30, false);
  }
  w.__ready = true;
  last = performance.now();
  requestAnimationFrame(frame);
});
