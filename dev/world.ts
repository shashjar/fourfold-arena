// The Isle of Quire, rendered: a free camera over the generated world.
//
// URL parameters (all optional):
//   view     named viewpoint: hub | rest | reedcrown | bellows | kiln | crucible | terraces | fen |
//            tines | drumhead | quarry | grove | cove | aerial | shore
//   x,y,z    explicit camera position in metres (overrides the view's); y defaults to eye height above the ground
//   yaw      heading in degrees: 0 looks north (−Z), 90 west, −90 east, 180 south
//   pitch    degrees above the horizon
//   t        time of day 0–1 (0.25 sunrise, 0.5 noon, 0.75 sunset). Default 0.5
//   weather  clear | overcast | downpour | gale | heatwave | fog | thunderhead | hush
//   q        low | medium | high
//   seed     world seed (default 1)
//   fov      vertical field of view, degrees (default 75)
//   tide     sea offset in metres, or "live" for the four-minute tide (default 0)
//   drain    metres the lake has drained (0–12)
//   speed    days per minute (default 0: the clock stands still)
//   hud      0 hides the overlay
//
// By hand: click to capture the mouse, WASD to fly, Space / C up and down, Shift fast,
// G walks on the ground, [ and ] change the hour, 1–8 pick the weather, Q cycles quality.

import * as THREE from 'three';
import type { Quality } from '../src/core/settings';
import { Environment, WEATHER_PRESETS, type WeatherPresetName } from '../src/render/environment';
import { GameRenderer } from '../src/render/renderer';
import { FLUID_LAKE, FLUID_SEA, type WorldData } from '../src/world/api';
import { generateWorld } from '../src/world/gen/index';
import {
  BELLOWS, DRUMHEAD, FEN, HUB, HUSH_GROVE, KILN, LOWING_COVE, REEDCROWN, TERRACE_POOLS, TINES,
} from '../src/world/gen/layout';
import { WorldQuery } from '../src/world/query';
import { WorldView } from '../src/world/render/worldview';

const params = new URLSearchParams(location.search);
const num = (name: string, fallback: number): number => {
  const v = params.get(name);
  const n = v === null || v === '' ? NaN : Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const qParam = params.get('q');
let quality: Quality = qParam === 'low' || qParam === 'medium' || qParam === 'high' ? qParam : 'high';
const weatherParam = params.get('weather') ?? 'clear';
const weatherName: WeatherPresetName = weatherParam in WEATHER_PRESETS ? (weatherParam as WeatherPresetName) : 'clear';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const hud = document.getElementById('hud') as HTMLDivElement;
if (params.get('hud') === '0') hud.style.display = 'none';

const game = new GameRenderer(canvas, quality);
game.dynamicResolution = false; // the headless screenshot browser is slow; keep full resolution
game.setFov(num('fov', 75));
const env = new Environment(game.scene, quality);
env.timeOfDay = num('t', 0.5);
env.setWeather(WEATHER_PRESETS[weatherName], 0);

const world: WorldData = generateWorld(num('seed', 1));
const query = new WorldQuery(world);
const view = new WorldView(game, env, world, query);

// ---- tide and lake level -------------------------------------------------------
const tideParam = params.get('tide');
const liveTide = tideParam === 'live';
const sea = world.fluidBodies[FLUID_SEA - 1];
const lake = world.fluidBodies[FLUID_LAKE - 1];
if (sea && !liveTide) sea.offset = num('tide', 0);
if (lake) lake.offset = -Math.min(12, Math.max(0, num('drain', 0)));

// ---- viewpoints ----------------------------------------------------------------
const EYE = 1.7;
/** Height to stand at: the ground, or the water surface where it is deeper than a wade. */
const standY = (x: number, z: number): number => {
  const g = query.heightAt(x, z);
  const f = query.fluidAt(x, z);
  return Math.max(g, f ? f.level - 0.9 : -Infinity) + EYE;
};
interface Pose { x: number; y: number; z: number; yaw: number; pitch: number }
/** Stand at (x, z), `lift` metres above eye height, looking at a target point. */
const lookFrom = (x: number, z: number, tx: number, ty: number, tz: number, lift = 0): Pose => {
  const y = standY(x, z) + lift;
  const dx = tx - x, dy = ty - y, dz = tz - z;
  return { x, y, z, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
};
const ground = (x: number, z: number): number => query.heightAt(x, z);

/** Eye level at the water's edge: walk out from the island along a bearing until the sea is reached. */
const shoreView = (): Pose => {
  const bearing = (200 * Math.PI) / 180;
  const dx = Math.sin(bearing), dz = -Math.cos(bearing);
  let r = 150;
  while (r < world.size / 2 - 4 && query.heightAt(dx * r, dz * r) > 0.25) r += 0.5;
  const x = dx * r, z = dz * r;
  // Look along the shore, a little out to sea.
  return lookFrom(x, z, x - dz * 60 + dx * 8, 3, z + dx * 60 + dz * 8);
};

/** A named place from the world data (falls back to the layout constants if the generator drops it). */
const place = (id: string, fx: number, fz: number): { x: number; z: number } => {
  for (const poi of world.pois) if (poi.id === id) return poi;
  return { x: fx, z: fz };
};
/** Stand `dx, dz` from a place and look at a point `tx, tz` from it, `ty` above the ground there. */
const from = (c: { x: number; z: number }, dx: number, dz: number, tx: number, tz: number, ty: number, lift = 0): Pose =>
  lookFrom(c.x + dx, c.z + dz, c.x + tx, ground(c.x + tx, c.z + tz) + ty, c.z + tz, lift);

const hub = place('hub:green', HUB.center.x, HUB.center.z);
const rest = place('place:rest', 0, 0);
const crown = place('place:reedcrown', REEDCROWN.summit.x, REEDCROWN.summit.z);
const bellows = place('place:bellows', BELLOWS.x, BELLOWS.z);
const glasswalk = place('place:glasswalk', KILN.rift[2].x, KILN.rift[2].z);
const crucible = place('place:crucible', KILN.crucible.x, KILN.crucible.z);
const terraces = place('place:scale-terraces', TERRACE_POOLS[3].x, TERRACE_POOLS[3].z);
const fen = place('place:sighing-fen', FEN.x, FEN.z);
const tines = place('place:tines', (TINES.a.x + TINES.b.x) / 2, (TINES.a.z + TINES.b.z) / 2);
const mesa = place('place:drumhead-mesa', DRUMHEAD.mesa.x, DRUMHEAD.mesa.z);
const quarry = place('place:half-cast-quarry', DRUMHEAD.quarry.x, DRUMHEAD.quarry.z);
const grove = place('place:hush-grove', HUSH_GROVE.x, HUSH_GROVE.z);
const cove = place('place:lowing-cove', LOWING_COVE.x, LOWING_COVE.z);

const VIEWS: Record<string, () => Pose> = {
  // On the Tuning Green, looking across the lake to the Rest.
  hub: () => lookFrom(hub.x + (rest.x - hub.x) * 0.07, hub.z + (rest.z - hub.z) * 0.07, rest.x, ground(rest.x, rest.z) + 26, rest.z),
  rest: () => from(rest, 66, 74, 0, 0, 42),
  reedcrown: () => from(crown, -44, 124, 0, -6, -38),
  bellows: () => from(bellows, -12, 14, 14, -16, 6),
  kiln: () => from(glasswalk, 1, -76, 1, 28, -6),
  crucible: () => from(crucible, -34, -24, 0, 0, 1, 2),
  terraces: () => from(terraces, 36, 44, 6, -26, 3, 2.5),
  fen: () => from(fen, -30, -34, 14, 20, 1),
  tines: () => from(tines, -14, -58, 0, 0, 12),
  drumhead: () => from(mesa, 92, 34, 0, 0, -16),
  quarry: () => from(quarry, 17, -15, -6, 6, 3),
  grove: () => from(grove, 22, 24, -8, -10, 4),
  cove: () => from(cove, 26, -22, -12, 14, 1),
  aerial: () => ({ x: -250, y: 330, z: 520, yaw: Math.atan2(-250, 520), pitch: -0.52 }),
  shore: () => shoreView(),
};

const viewName = params.get('view') ?? 'hub';
const pose = (VIEWS[viewName] ?? VIEWS.hub)();
const eye = new THREE.Vector3(pose.x, pose.y, pose.z);
let yaw = pose.yaw;
let pitch = pose.pitch;
if (params.has('x') || params.has('z')) {
  eye.x = num('x', eye.x);
  eye.z = num('z', eye.z);
  eye.y = standY(eye.x, eye.z);
}
if (params.has('y')) eye.y = num('y', eye.y);
if (params.has('yaw')) yaw = num('yaw', 0) * (Math.PI / 180);
if (params.has('pitch')) pitch = num('pitch', 0) * (Math.PI / 180);

// ---- controls ------------------------------------------------------------------
const camera = game.camera;
camera.rotation.order = 'YXZ';
const keys = new Set<string>();
let walk = false;
let speed = num('speed', 0);
const weatherNames = Object.keys(WEATHER_PRESETS) as WeatherPresetName[];
let currentWeather: string = weatherName;
window.addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'BracketLeft') env.timeOfDay = (env.timeOfDay - 0.01 + 1) % 1;
  if (e.code === 'BracketRight') env.timeOfDay = (env.timeOfDay + 0.01) % 1;
  if (e.code === 'KeyG') walk = !walk;
  if (e.code === 'KeyQ') {
    quality = quality === 'low' ? 'medium' : quality === 'medium' ? 'high' : 'low';
    game.setQuality(quality);
    env.setQuality(quality);
    view.setQuality(quality);
  }
  const idx = Number(e.key) - 1;
  if (idx >= 0 && idx < weatherNames.length) {
    currentWeather = weatherNames[idx];
    env.setWeather(WEATHER_PRESETS[weatherNames[idx]], 6);
  }
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
canvas.addEventListener('click', () => {
  if (document.pointerLockElement !== canvas) void canvas.requestPointerLock();
});
document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas) return;
  const mx = Math.max(-200, Math.min(200, e.movementX));
  const my = Math.max(-200, Math.min(200, e.movementY));
  yaw -= mx * 0.0025;
  pitch = Math.min(1.5, Math.max(-1.5, pitch - my * 0.0025));
});

// ---- loop ----------------------------------------------------------------------
const forward = new THREE.Vector3();
const right = new THREE.Vector3();
let last = performance.now();
let hudTimer = 0;
let clock = 0;
let frames = 0;
let fpsTime = 0;
let fps = 0;

const frame = (now: number): void => {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  clock += dt;

  const f = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  const s = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  const u = (keys.has('Space') ? 1 : 0) - (keys.has('KeyC') ? 1 : 0);
  if (f !== 0 || s !== 0 || u !== 0) {
    const v = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 60 : walk ? 6.4 : 16) * dt;
    forward.set(-Math.sin(yaw) * Math.cos(walk ? 0 : pitch), walk ? 0 : Math.sin(pitch), -Math.cos(yaw) * Math.cos(walk ? 0 : pitch));
    right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    eye.addScaledVector(forward, f * v).addScaledVector(right, s * v);
    eye.y += u * v;
  }
  if (walk) eye.y = standY(eye.x, eye.z);
  camera.position.copy(eye);
  camera.rotation.set(pitch, yaw, 0);
  camera.updateMatrixWorld();

  if (speed !== 0) env.timeOfDay = (env.timeOfDay + (speed * dt) / 60 + 1) % 1;
  if (liveTide && sea) sea.offset = 1.2 * Math.sin((clock / 240) * Math.PI * 2);

  env.update(dt, camera, eye);
  view.update(dt, camera);
  game.render(dt);

  frames++;
  fpsTime += dt;
  if (fpsTime >= 0.5) {
    fps = frames / fpsTime;
    frames = 0;
    fpsTime = 0;
  }
  hudTimer -= dt;
  if (hudTimer <= 0) {
    hudTimer = 0.25;
    const info = game.renderer.info.render;
    const hours = env.timeOfDay * 24;
    const hh = String(Math.floor(hours)).padStart(2, '0');
    const mm = String(Math.floor((hours % 1) * 60)).padStart(2, '0');
    const deg = 180 / Math.PI;
    hud.textContent =
      `${info.calls} draw calls   ${(info.triangles / 1000).toFixed(0)}k triangles   ${fps.toFixed(0)} fps   ${quality}\n` +
      `${hh}:${mm}  ${currentWeather}  ${query.placeNameAt(eye.x, eye.z)}\n` +
      `x=${eye.x.toFixed(1)}&y=${eye.y.toFixed(1)}&z=${eye.z.toFixed(1)}&yaw=${(yaw * deg).toFixed(0)}&pitch=${(pitch * deg).toFixed(0)}`;
  }
  requestAnimationFrame(frame);
};

const w = window as unknown as {
  __view: WorldView; __env: Environment; __renderer: GameRenderer; __world: WorldData; __ready: boolean;
  __stats: () => { calls: number; triangles: number };
};
w.__view = view;
w.__env = env;
w.__renderer = game;
w.__world = world;
w.__ready = false;
w.__stats = () => ({ calls: game.renderer.info.render.calls, triangles: game.renderer.info.render.triangles });

camera.position.copy(eye);
camera.rotation.set(pitch, yaw, 0);
camera.updateMatrixWorld();
env.update(0, camera, eye);
view.update(0, camera);
void game.warmUp().then(() => {
  w.__ready = true;
  last = performance.now();
  requestAnimationFrame(frame);
});
