// Combat test arena: the real renderer, environment, effects and sound around a small flat
// diorama, with two to four simulations joined by a loopback network. Everything is scriptable
// from the URL so that a headless browser can run to an exact moment and freeze there.
//
// URL parameters
//   fighter=ID      the player's fighter (default: the first playable fighter, else test.brawler). Besides the roster and the
//                   test kit there is one practice fighter per element that uses nothing but the fallback looks:
//                   arena.fire, arena.water, arena.ice, arena.earth, arena.air, arena.lightning, arena.steam, arena.neutral
//                   (strike: bolts · heavy: charged exploding bolt · signature: ground wave · tech1: zone · tech2: wall
//                   · mobility: dash · ultimate: burst and cloud)
//   enemy=ID|none   the opponent (default dummy)
//   extra=ID,ID     up to two more fighters, each on its own simulation, standing to the sides
//   dist=8          metres between player and enemy
//   view=fp|third|side|top|remote     remote = through the enemy's eyes, on the enemy's own client
//   do=slot[:holdSeconds],slot…       the player's script: strike, heavy, signature, tech1, tech2, mobility,
//                                     guard, ultimate, jump, fwd, back, left, right, sprint, crouch, wait
//                                     e.g. do=heavy:0.9   do=strike,strike,strike   do=guard:1   do=tech1
//   at=seconds      when the player's script starts (default 0.4)
//   enemyDo=…  enemyAt=…   the same for the enemy
//   freeze=seconds  advance deterministically to this time, then hold one settled frame
//   status=Burning,Soaked    statuses on the enemy, held for the whole run (status=Frozen:1.2 lasts that long, so the end can be seen);
//                            selfStatus=…  on the player;  shield=40 / selfShield=40
//   hp=30 / selfHp=30        health of the enemy / the player;  breath=10 / selfBreath=10  their breath (a low value makes a guard break)
//   ally=1          the enemy is on the player's team
//   yaw=deg pitch=deg        turn the player's aim away from the enemy (yaw: positive = left)
//   lat=60 jitter=0 one-way network latency and jitter, milliseconds;  sims=2…4
//   t=0.42          time of day 0–1;  weather=clear|overcast|…;  q=low|medium|high;  fov=95
//   cam=x,y,z  look=x,y,z    place the free camera by hand (third / side / top views)
//   showall=1|projectiles|waves|zones|clouds|constructs|veils   galleries of the fallback looks on a bare stage
//                   (1: a bolt, a zone and a construct per element; the others go into detail; freeze=0.9…3)
//   hud=0           hide the overlay;  seed=1
//   skins=a,b       load only these files of src/render/skins/fighters (default: all; none = fallback looks only)
//
// Opened by hand it is playable: click to lock the pointer, WASD, mouse buttons and the ability keys.
// `window.__arena` exposes the sims, the hub and the CombatView.

import * as THREE from 'three';
import { AudioEngine } from '../src/audio';
import { Input } from '../src/core/input';
import { dirFromYawPitch, v3, yawFromDir, type Vec3 } from '../src/core/math';
import type { Quality } from '../src/core/settings';
import { FpCamera, type CameraFrame } from '../src/game/camera';
import { PlayerIntent } from '../src/game/intent';
import { CombatView, type CombatHud, type DamageNumberKind, type HitMarkerKind, type ScreenFx } from '../src/render/combat';
import { Environment, WEATHER_PRESETS, type WeatherPresetName } from '../src/render/environment';
import { GLSL_STYLIZED, GLSL_SUN_SHADOW_PARS_FRAGMENT, GLSL_SUN_SHADOW_PARS_VERTEX, litShaderMaterial, stylizedMaterial } from '../src/render/materials';
import { GameRenderer } from '../src/render/renderer';
import { RENDER_ORDER } from '../src/render/shared';
import { Vfx } from '../src/render/vfx';
import {
  LoopbackHub, NO_PASSIVE, PLAIN_GUARD, Sim, Status, TUNING, allFighters, chain, charged, defineConstruct, defineFighter, defineProjectile,
  defineZone, flatAim, hasFighter, hitSpec, playableFighters, step, strikeTarget,
  type AbilityDef, type ElementId, type FighterIntent, type SimFighter, type Slot,
} from '../src/sim';
import { CharacterController, CollisionWorld } from '../src/sim/physics';
import { FluidKind, Surface, type Collider, type FluidSample, type IWorldQuery, type WorldData } from '../src/world/api';
import '../tests/helpers/kit';

import '../src/game/match/modes/creatures';

// every fighter kit registers itself on import
import.meta.glob('../src/sim/fighters/*.ts', { eager: true });
// Fighter skins too. `skins=teo,honoria` loads only those files (so that someone else's half-written skin cannot
// stop the page from loading); `skins=none` loads none, which shows the fallback looks.
{
  const want = new URLSearchParams(location.search).get('skins');
  const files = import.meta.glob('../src/render/skins/fighters/*.ts');
  const names = want === null ? null : want.split(',').map((x) => x.trim()).filter(Boolean);
  for (const path of Object.keys(files)) {
    const name = path.slice(path.lastIndexOf('/') + 1, -3);
    if (names && !names.includes(name)) continue;
    await files[path]();
  }
}

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------

const params = new URLSearchParams(location.search);
const num = (name: string, fallback: number): number => {
  const v = params.get(name);
  const n = v === null || v === '' ? NaN : Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const str = (name: string, fallback: string): string => params.get(name) ?? fallback;
const vec = (name: string): Vec3 | null => {
  const p = (params.get(name) ?? '').split(',').map(Number);
  return p.length === 3 && p.every(Number.isFinite) ? v3(p[0], p[1], p[2]) : null;
};

const qParam = params.get('q');
const quality: Quality = qParam === 'low' || qParam === 'medium' || qParam === 'high' ? qParam : 'high';
type Gallery = '' | 'all' | 'projectiles' | 'waves' | 'zones' | 'clouds' | 'constructs' | 'veils';
const gallery = ((): Gallery => {
  const g = str('showall', '');
  if (g === '1' || g === 'all') return 'all';
  return g === 'projectiles' || g === 'waves' || g === 'zones' || g === 'clouds' || g === 'constructs' || g === 'veils' ? g : '';
})();
const view = ((): 'fp' | 'third' | 'side' | 'top' | 'remote' => {
  const v = str('view', gallery ? 'third' : 'fp');
  return v === 'third' || v === 'side' || v === 'top' || v === 'remote' ? v : 'fp';
})();
const freezeAt = num('freeze', -1);
const frozenRun = freezeAt >= 0;
const DT = 1 / 60;
const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------
// World: a 120 m diorama with a pond, a low hill, a cliff edge and a few walls
// ---------------------------------------------------------------------------

const HALF = 60;
const POND = { x: 21, z: 13, r: 9.5, level: -0.25, depth: 2.6 };
const HILL = { x: -25, z: -7, r: 15, h: 3.2 };
const CLIFF_Z = 42;
const CLIFF_DROP = 6;
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function heightAt(x: number, z: number): number {
  if (Math.abs(x) > HALF || Math.abs(z) > HALF) return -40;
  if (gallery) return 0;
  let h = 0;
  const dh = Math.hypot(x - HILL.x, z - HILL.z) / HILL.r;
  if (dh < 1) { const k = 1 - dh * dh; h += HILL.h * k * k; }
  const dp = Math.hypot(x - POND.x, z - POND.z) / POND.r;
  if (dp < 1) { const k = 1 - dp * dp; h -= POND.depth * k; }
  h -= CLIFF_DROP * smooth(CLIFF_Z, CLIFF_Z + 1.2, z);
  return h;
}

function surfaceAt(x: number, z: number): Surface {
  if (gallery) return Math.abs(x) < 34 && Math.abs(z) < 30 ? Surface.Dirt : Surface.Grass;
  if (Math.hypot(x - POND.x, z - POND.z) < POND.r * 1.22) return Surface.Sand;
  if (Math.hypot(x - HILL.x, z - HILL.z) < HILL.r * 0.7) return Surface.Rock;
  if (z > CLIFF_Z - 2.5) return Surface.Rock;
  if (Math.hypot(x, z) < 11) return Surface.Dirt;
  if (x > 30 && z < -30) return Surface.Snow;
  if (x < -32 && z > 14 && z < 36) return Surface.Mud;
  if (x > -8 && x < 8 && z > 26 && z < 34) return Surface.Wood;
  return Surface.Grass;
}

const SURFACE_PAINT: Partial<Record<Surface, number>> = {
  [Surface.Grass]: 0x8ab456, [Surface.Dirt]: 0xbb9c6c, [Surface.Rock]: 0x9d968a, [Surface.Sand]: 0xe2d2a0, [Surface.Snow]: 0xf1f4f6,
  [Surface.Mud]: 0x705b46, [Surface.Wood]: 0xab7b4c, [Surface.Stone]: 0xaaa59c,
};

/** Static walls: a backstop behind the enemy, a slanted low wall, a block and a tall post. (The gallery stage is bare.) */
const WALLS: Collider[] = gallery ? [] : [
  { kind: 'box', x: 0, y: 2.5, z: -24, hx: 11, hy: 2.5, hz: 0.6, yaw: 0, mat: Surface.Stone },
  { kind: 'box', x: -9.5, y: 1.5, z: -3, hx: 2.4, hy: 1.5, hz: 0.45, yaw: 0.45, mat: Surface.Stone },
  { kind: 'box', x: 10.5, y: 1.2, z: -5, hx: 1.3, hy: 1.2, hz: 1.3, yaw: 0.3, mat: Surface.Stone },
  { kind: 'box', x: 15, y: 3, z: -15, hx: 0.7, hy: 3, hz: 0.7, yaw: 0, mat: Surface.Wood },
];

function makeArenaWorld(): IWorldQuery {
  const data = {
    seed: 1, size: HALF * 2, cell: 1, res: HALF * 2 + 1, maxHeight: 8, fluidBodies: [], colliders: WALLS, structures: [],
    props: [], pois: [], spawns: [{ x: 0, y: 0, z: 6, yaw: 0, group: 'hub' }], winds: [], waterfalls: [],
  } as unknown as WorldData;
  const tmp: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
  const normalAt = (x: number, z: number, out: Vec3 = v3()): Vec3 => {
    const e = 0.25;
    const dx = heightAt(x + e, z) - heightAt(x - e, z), dz = heightAt(x, z + e) - heightAt(x, z - e);
    const nx = -dx / (2 * e), nz = -dz / (2 * e);
    const l = Math.hypot(nx, 1, nz);
    out.x = nx / l; out.y = 1 / l; out.z = nz / l;
    return out;
  };
  const n = v3();
  return {
    data,
    heightAt,
    normalAt,
    slopeAt: (x, z) => Math.acos(Math.min(1, normalAt(x, z, n).y)),
    surfaceAt,
    regionAt: () => 0,
    fluidAt(x, z, out = tmp) {
      if (gallery || Math.hypot(x - POND.x, z - POND.z) > POND.r) return null;
      const depth = POND.level - heightAt(x, z);
      if (depth <= 0) return null;
      out.kind = FluidKind.Water; out.level = POND.level; out.depth = depth; out.bodyId = 1;
      return out;
    },
    distanceToWater: (x, z, maxDist) => {
      const d = Math.hypot(x - POND.x, z - POND.z) - POND.r * 0.95;
      return d <= maxDist ? Math.max(0, d) : -1;
    },
    inBounds: (x, z) => Math.abs(x) <= HALF && Math.abs(z) <= HALF,
    placeNameAt: () => '',
  };
}

// ---------------------------------------------------------------------------
// Renderer, sky, effects, sound
// ---------------------------------------------------------------------------

const canvas = document.getElementById('view') as HTMLCanvasElement;
const game = new GameRenderer(canvas, quality);
// the headless screenshot browser renders in software at a few fps: do not let that shrink the image
game.dynamicResolution = false;
const baseFov = num('fov', view === 'fp' || view === 'remote' ? 95 : 55);
game.setFov(baseFov);
const scene = game.scene;
const env = new Environment(scene, quality);
env.timeOfDay = num('t', 0.42);
const weatherParam = str('weather', 'clear');
env.setWeather(WEATHER_PRESETS[(weatherParam in WEATHER_PRESETS ? weatherParam : 'clear') as WeatherPresetName], 0);
const vfx = new Vfx(scene, { quality, groundHeight: heightAt });
vfx.onFlash = (strength) => env.flash(strength);
const audio = new AudioEngine();
const fpCam = new FpCamera(game.camera);

function buildScenery(): void {
  // ground: one painted sheet, colours by surface with a little variation, darker toward the base of slopes
  const seg = 240;
  const geo = new THREE.PlaneGeometry(HALF * 2, HALF * 2, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color(), c2 = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const cx = Math.max(-HALF + 0.01, Math.min(HALF - 0.01, x)), cz = Math.max(-HALF + 0.01, Math.min(HALF - 0.01, z));
    const h = heightAt(cx, cz);
    pos.setY(i, h);
    // blend the paint of the four neighbouring points so borders are brushed rather than stepped
    c.setRGB(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const ox = (k & 1 ? 0.7 : -0.7), oz = (k & 2 ? 0.7 : -0.7);
      c2.set(SURFACE_PAINT[surfaceAt(cx + ox, cz + oz)] ?? 0x8ab456);
      c.r += c2.r * 0.25; c.g += c2.g * 0.25; c.b += c2.b * 0.25;
    }
    const mottle = 0.93 + 0.1 * Math.sin(x * 0.9 + Math.sin(z * 0.7) * 2) * Math.sin(z * 1.1 + Math.cos(x * 0.5) * 2);
    const wet = h < POND.level + 0.15 && Math.hypot(x - POND.x, z - POND.z) < POND.r ? 0.72 : 1;
    colors[i * 3] = c.r * mottle * wet; colors[i * 3 + 1] = c.g * mottle * wet; colors[i * 3 + 2] = c.b * mottle * wet;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const ground = new THREE.Mesh(geo, stylizedMaterial({ vertexColors: true, rim: 0.2 }));
  ground.receiveShadow = true;
  ground.castShadow = true;
  scene.add(ground);

  // the slab the diorama sits on
  const slab = new THREE.Mesh(new THREE.BoxGeometry(HALF * 2, 14, HALF * 2), stylizedMaterial({ color: 0x6d5a48, flatShading: true }));
  slab.position.set(0, -7 - CLIFF_DROP - 0.05, 0);
  slab.receiveShadow = true;
  scene.add(slab);
  // skirts so the edges of the sheet are not paper thin
  const earth = stylizedMaterial({ color: 0x7a6650, flatShading: true });
  for (const [w, d, x, z] of [[HALF * 2, 0.4, 0, -HALF - 0.2], [0.4, HALF * 2, -HALF - 0.2, 0], [0.4, HALF * 2, HALF + 0.2, 0], [HALF * 2, 0.4, 0, HALF + 0.2]] as const) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(w, CLIFF_DROP + 0.4, d), earth);
    skirt.position.set(x, -(CLIFF_DROP + 0.4) / 2 + 0.02, z);
    scene.add(skirt);
  }

  if (gallery) return;

  // pond
  const water = new THREE.Mesh(new THREE.CircleGeometry(POND.r * 0.98, 48), litShaderMaterial({
    uniforms: { uShallow: { value: new THREE.Color(0x6cc7c9) }, uDeep: { value: new THREE.Color(0x1c6a7a) } },
    transparent: true, depthWrite: false,
    vertexShader: /* glsl */ `
      ${GLSL_SUN_SHADOW_PARS_VERTEX}
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        sunShadowVertex(wp.xyz, vec3(0.0, 1.0, 0.0));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${GLSL_STYLIZED}
      ${GLSL_SUN_SHADOW_PARS_FRAGMENT}
      uniform vec3 uShallow;
      uniform vec3 uDeep;
      varying vec3 vWorldPos;
      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec2 n2 = texture2D(uNoise, vWorldPos.xz * 0.07 + uTime * vec2(0.02, 0.013)).gb
                + texture2D(uNoise, vWorldPos.xz * 0.15 - uTime * vec2(0.017, 0.03)).gb - 1.0;
        vec3 N = normalize(vec3(n2.x * 0.35, 1.0, n2.y * 0.35));
        float shadow = sunShadow(vWorldPos);
        float fres = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        vec3 body = stylizedLight(mix(uShallow, uDeep, 0.55), vec3(0.0, 1.0, 0.0), V, vWorldPos, shadow) * 0.85;
        vec3 R = reflect(-V, N);
        R.y = abs(R.y) + 0.02;
        vec3 col = mix(body, skyColor(normalize(R)), fres);
        col += uSunColor * (pow(max(dot(normalize(R), uSunDir), 0.0), 200.0) * 2.0 * shadow);
        gl_FragColor = vec4(applyFog(col, vWorldPos), 0.86);
      }`,
  }));
  water.rotation.x = -Math.PI / 2;
  water.position.set(POND.x, POND.level, POND.z);
  water.renderOrder = RENDER_ORDER.water;
  scene.add(water);

  // walls
  const stone = stylizedMaterial({ color: 0xb4ada0, flatShading: true, rim: 0.25 });
  const wood = stylizedMaterial({ color: 0xa87848, flatShading: true, rim: 0.25 });
  for (const w of WALLS) {
    if (w.kind !== 'box') continue;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w.hx * 2, w.hy * 2, w.hz * 2), w.mat === Surface.Wood ? wood : stone);
    m.position.set(w.x, w.y, w.z);
    m.rotation.y = w.yaw;
    m.castShadow = true;
    m.receiveShadow = true;
    scene.add(m);
    // a coping stone so the top edge reads
    const cap = new THREE.Mesh(new THREE.BoxGeometry(w.hx * 2 + 0.24, 0.22, w.hz * 2 + 0.24), w.mat === Surface.Wood ? wood : stylizedMaterial({ color: 0xcfc8ba, flatShading: true }));
    cap.position.set(w.x, w.y + w.hy + 0.11, w.z);
    cap.rotation.y = w.yaw;
    cap.castShadow = true;
    scene.add(cap);
  }
  // a wooden deck (footsteps on wood)
  const deck = new THREE.Mesh(new THREE.BoxGeometry(16, 0.12, 8), wood);
  deck.position.set(0, 0.0, 30);
  deck.receiveShadow = true;
  scene.add(deck);
}
buildScenery();

// ---------------------------------------------------------------------------
// Arena-only archetypes and one practice fighter per element (`fighter=arena.fire`, `arena.water`, …):
// nothing but the fallback looks, through real actions.
//   strike: three bolts · heavy: a charged, exploding bolt · signature: a ground wave · tech1: a zone
//   tech2: a wall · mobility: a dash · ultimate: a burst and a cloud
// ---------------------------------------------------------------------------

const ELEMENTS: ElementId[] = ['fire', 'water', 'ice', 'earth', 'air', 'lightning', 'steam', 'neutral'];
const SHAPES = ['wall', 'pillar', 'slab', 'sheet', 'dome', 'ring'] as const;
const SHAPE_SIZE: Record<(typeof SHAPES)[number], [number, number, number]> = {
  wall: [4, 3, 1], pillar: [1.6, 3.4, 1.6], slab: [3.4, 0.6, 3.4], sheet: [4, 0.4, 4], dome: [5, 3, 5], ring: [5.5, 2.6, 5.5],
};
const BOLT_SPEED = 22;
const TONE: Record<ElementId, [number, number, number]> = {
  fire: [0xe8742c, 0x3a2a26, 0xf2d9a0], water: [0x2f8fa8, 0x1d3b4a, 0xd8eef0], ice: [0x9fd6e6, 0x2a3c52, 0xf4fbff], earth: [0xa9824e, 0x4a3a2c, 0xe2d2a0],
  air: [0xd8e6e2, 0x5a6e78, 0xffffff], lightning: [0x8f7ae0, 0x2a2440, 0xf0eaff], steam: [0xc9d6d8, 0x55606a, 0xffffff], neutral: [0xb8b0a4, 0x4a4640, 0xf0ece4],
};
for (const el of ELEMENTS) {
  const bolt = `arena.bolt.${el}`, big = `arena.big.${el}`, wave = `arena.wave.${el}`;
  defineProjectile({ arch: bolt, element: el, speed: BOLT_SPEED, radius: 0.28, life: 4, hit: hitSpec(10, 'none', el, { knock: 3 }) });
  defineProjectile({
    arch: big, element: el, speed: BOLT_SPEED, radius: [0.3, 0.7], life: 4, damage: [18, 45],
    hit: hitSpec(30, 'none', el, { weight: 'heavy', knock: 8, guardBreak: true }), explode: { radius: [2, 3.5] },
  });
  defineProjectile({ arch: wave, element: el, speed: 11, radius: 0.9, life: 5, hugGround: true, hit: hitSpec(14, 'none', el, { knockUp: 5 }) });
  defineZone({ arch: `arena.zone.${el}`, element: el, verb: 'none', radius: 3, height: 3, life: 60 });
  defineZone({ arch: `arena.cloud.${el}`, element: el, verb: 'none', radius: 3.5, height: 4, life: 60, obscures: true });
  defineZone({ arch: `arena.lane.${el}`, element: el, verb: 'none', radius: 3, height: 3, life: 60, push: 30 });
  for (const shape of SHAPES) {
    defineConstruct({
      arch: `arena.${shape}.${el}`, element: el, shape, size: SHAPE_SIZE[shape], count: 7, hp: 100, life: 60, riseTime: 0.45, surface: Surface.Rock,
      needsGround: false, noPlayer: el !== 'earth' && el !== 'ice' && el !== 'neutral',
    });
  }
  const id = `arena.${el}`;
  const abilities: Record<Exclude<Slot, 'guard'>, AbilityDef> = {
    strike: chain(
      { id: `${id}.strike`, name: 'Bolts', text: 'Three bolts.', icon: 'bolt' },
      step(0.1, 0.18, 'palmL', (sim, f) => { sim.spawnProjectile(f, bolt); }),
      step(0.1, 0.18, 'palmR', (sim, f) => { sim.spawnProjectile(f, bolt); }),
      step(0.16, 0.3, 'pushBoth', (sim, f) => { sim.spawnProjectile(f, bolt); strikeTarget(sim, f, 2.5, 0.6, hitSpec(8, 'none', el, { melee: true })); }),
    ),
    heavy: charged(
      { id: `${id}.heavy`, name: 'Burst', text: 'Hold for a bigger one.', icon: 'orb', min: 0.3, max: 1, recover: 0.4, pose: 'pushBoth', moveMul: 0.6 },
      (sim, f, charge) => { sim.spawnProjectile(f, big, { charge }); },
    ),
    signature: {
      id: `${id}.wave`, name: 'Wave', text: 'Rolls along the ground.', slot: 'signature', icon: 'wave', cooldown: 1, breath: 10,
      steps: [step(0.3, 0.35, 'sweep', (sim, f) => { sim.spawnProjectile(f, wave); })],
    },
    tech1: {
      id: `${id}.zone`, name: 'Zone', text: 'Marks the ground.', slot: 'tech1', icon: 'ring', cooldown: 1,
      steps: [step(0.25, 0.3, 'cast', (sim, f) => { sim.spawnZone(f, `arena.zone.${el}`, sim.aimGround(f, 7), { life: 8 }); })],
    },
    tech2: {
      id: `${id}.wall`, name: 'Wall', text: 'Raises a wall.', slot: 'tech2', icon: 'wall', cooldown: 1,
      steps: [step(0.2, 0.3, 'raise', (sim, f) => { sim.spawnConstruct(f, `arena.wall.${el}`, sim.aimGround(f, 5), { yaw: f.body.yaw, life: 8 }); })],
    },
    mobility: {
      id: `${id}.dash`, name: 'Dash', text: 'Dash forward.', slot: 'mobility', icon: 'dash', cooldown: 1, breath: 10,
      steps: [step(0, 0.12, 'dash', (sim, f) => { sim.dash(f, flatAim(sim, f), 7, 0.22, { dodge: 0.25 }); })],
    },
    ultimate: {
      id: `${id}.ult`, name: 'Outburst', text: 'Everything near.', slot: 'ultimate', icon: 'storm', cooldown: 0, moveMul: 0.4,
      steps: [step(0.5, 0.5, 'slam', (sim, f) => {
        sim.hitSphere(f, sim.chest(f), 7, hitSpec(45, 'none', el, { weight: 'ult', knock: 10 }));
        sim.spawnZone(f, `arena.cloud.${el}`, f.body.pos, { life: 5 });
      })],
    },
  };
  defineFighter({
    id, name: `Practice (${el})`, title: 'the Fallback', school: 'Arena', faction: 'Wild', role: 'Test', difficulty: 1, quote: '', bio: '',
    element: el, colors: TONE[el], maxHp: 200, abilities, guard: PLAIN_GUARD, passive: NO_PASSIVE, hidden: true,
  });
}
defineZone({ arch: 'arena.lift', element: 'air', verb: 'none', radius: 3, height: 9, life: 60, lift: 40 });
defineZone({ arch: 'arena.heal', element: 'water', verb: 'none', radius: 3, height: 3, life: 60, affects: 'allies', heal: 10 });

// ---------------------------------------------------------------------------
// Fighters and simulations
// ---------------------------------------------------------------------------

const pickFighter = (id: string | null, fallback: string): string => (id && hasFighter(id) ? id : fallback);
const firstPlayable = playableFighters()[0]?.id ?? 'test.brawler';
const playerDef = pickFighter(params.get('fighter'), firstPlayable);
const enemyParam = str('enemy', 'dummy');
const enemyDef = enemyParam === 'none' ? null : pickFighter(enemyParam, 'dummy');
const extras = str('extra', '').split(',').filter((id) => id && hasFighter(id)).slice(0, 2);
const dist = Math.max(1.5, num('dist', 8));
const simCount = Math.max(2, Math.min(4, Math.max(num('sims', 2), 2 + extras.length)));

const world = makeArenaWorld();
const hub = new LoopbackHub({ latency: num('lat', 60) / 1000, jitter: num('jitter', 0) / 1000, snapshotRate: 30, seed: num('seed', 1) });
const sims: Sim[] = [];
for (let i = 0; i < simCount; i++) {
  const net = hub.endpoint(i + 1, i === 0);
  const col = new CollisionWorld(world, WALLS);
  const sim = new Sim({ world, col, ctl: new CharacterController(col), net, seed: num('seed', 1) + i });
  hub.attach(net, sim);
  sims.push(sim);
}

/** Add a fighter to every simulation; client `owner` simulates it. Returns one handle per simulation. */
function addEverywhere(id: number, def: string, owner: number, team: number, pos: Vec3, yaw: number, name: string): SimFighter[] {
  return sims.map((sim, i) => {
    const f = sim.addFighter({ id, def, name, team, isBot: false, local: i === owner }, { pos, yaw });
    sim.ctl.teleport(f.body, pos, true);
    f.body.yaw = yaw; f.body.pitch = 0;
    f.intent.move.yaw = yaw; f.intent.move.pitch = 0;
    return f;
  });
}

const ground = (x: number, z: number): Vec3 => v3(x, heightAt(x, z), z);
const galleryStage = gallery !== '';
const playerPos = galleryStage ? ground(0, 44) : ground(0, dist / 2);
const enemyPos = galleryStage ? ground(0, 50) : ground(0, -dist / 2);
const aimYaw = num('yaw', 0) * DEG, aimPitch = num('pitch', 0) * DEG;
const players = addEverywhere(1, playerDef, 0, 1, playerPos, aimYaw, 'You');
const enemies = enemyDef ? addEverywhere(2, enemyDef, 1, params.get('ally') === '1' ? 1 : 2, enemyPos, Math.PI, enemyDef === 'dummy' ? 'Practice Post' : 'Rival') : null;
extras.forEach((def, i) => addEverywhere(3 + i, def, 2 + i, 3 + i, ground(i === 0 ? -6 : 6, 0), i === 0 ? -Math.PI / 2 : Math.PI / 2, i === 0 ? 'Left' : 'Right'));
const me = players[0];
me.intent.move.pitch = aimPitch;
me.body.pitch = aimPitch;
const foe = enemies ? enemies[1] : null;

const STATUS_BY_NAME: Record<string, Status> = {
  burning: Status.Burning, soaked: Status.Soaked, chilled: Status.Chilled, frozen: Status.Frozen, rooted: Status.Rooted, shocked: Status.Shocked,
  blinded: Status.Blinded, slowed: Status.Slowed, hushed: Status.Hushed, launched: Status.Launched, hasted: Status.Hasted, fortified: Status.Fortified,
  invulnerable: Status.Invulnerable, empowered: Status.Empowered,
};
function applyStatuses(sim: Sim, f: SimFighter | null, list: string, shield: number, hp: number, breath: number): void {
  if (!f) return;
  for (const item of list.split(',')) {
    const [name, seconds] = item.trim().split(':');
    const s = STATUS_BY_NAME[name.toLowerCase()];
    if (s === undefined) continue;
    const dur = Number(seconds);
    if (seconds !== undefined && dur > 0) { sim.addStatus(f, f, s, dur); continue; }
    // no duration: held for the whole run (past the sim's cap on hard control, so the look can be studied)
    sim.addStatus(f, f, s, 600);
    if (f.statuses[s].until > sim.time) f.statuses[s].until = sim.time + 600;
  }
  if (shield > 0) sim.addShield(f, f, shield);
  if (hp > 0) f.hp = Math.min(f.maxHp, hp);
  if (breath >= 0) f.breath = Math.min(TUNING.breathMax, breath);
}

// ---------------------------------------------------------------------------
// Scripts: a list of button presses played into a fighter's intent
// ---------------------------------------------------------------------------

type Button = 'strike' | 'guard' | 'signature' | 'tech1' | 'tech2' | 'mobility' | 'ultimate';
interface Beat { key: string; hold: number }
const BUTTONS: Record<string, Button> = {
  strike: 'strike', heavy: 'strike', signature: 'signature', tech1: 'tech1', tech2: 'tech2', mobility: 'mobility', guard: 'guard', ultimate: 'ultimate',
};
const DEFAULT_HOLD: Record<string, number> = { heavy: 0.7, guard: 0.6, jump: DT, fwd: 1, back: 1, left: 1, right: 1, sprint: 1, crouch: 0.6, wait: 0.5 };

function parseScript(text: string): Beat[] {
  return text.split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
    const [key, hold] = s.split(':');
    const h = Number(hold);
    return { key, hold: Number.isFinite(h) && hold !== undefined ? h : DEFAULT_HOLD[key] ?? DT * 2 };
  });
}

class Script {
  private i = 0;
  private phase: 'hold' | 'settle' | 'gap' = 'gap';
  private t = 0;
  private jumped = false;
  done: boolean;

  constructor(private readonly sim: Sim, private readonly f: SimFighter, private readonly beats: Beat[], private readonly at: number) {
    this.done = beats.length === 0;
  }

  /** Set the intent for the coming tick. */
  tick(): void {
    const it = this.f.intent;
    clearButtons(it);
    if (this.done || this.sim.time < this.at) return;
    const beat = this.beats[this.i];
    if (this.phase === 'gap') {
      this.t += DT;
      if (this.t < DT * 2.5 && this.i > 0) return;
      this.phase = 'hold';
      this.t = 0;
      this.jumped = false;
      // the arena never keeps a fighter waiting on its meter
      if (beat.key === 'ultimate') this.sim.addUlt(this.f, 100);
    }
    if (this.phase === 'hold') {
      this.press(it, beat.key);
      this.t += DT;
      if (this.t >= beat.hold - 1e-6) { this.phase = 'settle'; this.t = 0; }
      return;
    }
    // wait for the action to play out before the next beat (strike chains continue from recovery)
    this.t += DT;
    const act = this.f.action;
    const busy = act !== null && (act.phase === 'windup' || act.phase === 'charge');
    if (busy && this.t < 3) return;
    const next = this.beats[this.i + 1];
    const chaining = next !== undefined && BUTTONS[next.key] === 'strike' && BUTTONS[beat.key] === 'strike';
    if (act !== null && !chaining && this.t < 3) return;
    this.i++;
    this.phase = 'gap';
    this.t = 0;
    if (this.i >= this.beats.length) this.done = true;
  }

  private press(it: FighterIntent, key: string): void {
    const b = BUTTONS[key];
    if (b) { it[b] = true; return; }
    const m = it.move;
    switch (key) {
      case 'jump': m.jump = true; m.jumpPressed = !this.jumped; this.jumped = true; break;
      case 'fwd': m.moveY = 1; break;
      case 'back': m.moveY = -1; break;
      case 'left': m.moveX = -1; break;
      case 'right': m.moveX = 1; break;
      case 'sprint': m.moveY = 1; m.sprint = true; break;
      case 'crouch': m.crouch = true; break;
      default: break;
    }
  }
}

function clearButtons(it: FighterIntent): void {
  it.strike = it.guard = it.signature = it.tech1 = it.tech2 = it.mobility = it.ultimate = false;
  const m = it.move;
  m.moveX = 0; m.moveY = 0; m.jump = false; m.jumpPressed = false; m.crouch = false; m.sprint = false;
}

const playerScript = new Script(sims[0], me, parseScript(str('do', '')), num('at', 0.4));
const enemyScript = foe ? new Script(sims[1], foe, parseScript(str('enemyDo', '')), num('enemyAt', 0.4)) : null;

// ---------------------------------------------------------------------------
// Gallery of the fallback looks
// ---------------------------------------------------------------------------

const EAST = v3(1, 0, 0);
/** Things the gallery starts at a given time (so that projectiles are caught in flight at the freeze). */
const galleryQueue: { at: number; run: () => void }[] = [];
const later = (at: number, run: () => void): void => { galleryQueue.push({ at, run }); };
/** Where each gallery is best seen from: camera position and the point it looks at. */
const GALLERY_SHOT: Record<Exclude<Gallery, ''>, [Vec3, Vec3]> = {
  all: [v3(0, 15, 25), v3(0, 1.2, -3)],
  projectiles: [v3(-1.5, 10.5, 16.5), v3(-1.5, 0.6, -2.5)],
  waves: [v3(3, 9, 15), v3(3, 0.4, -1)],
  zones: [v3(0, 12, 17), v3(0, 0.4, -2)],
  clouds: [v3(0, 15, 23), v3(0, 0.6, -3)],
  constructs: [v3(0, 19, 27), v3(0, 0.6, -5)],
  veils: [v3(0, 13, 21), v3(0, 0.8, -3.5)],
};

function buildGallery(): void {
  const sim = sims[0];
  // the gallery raises far more than a fighter may in a match
  const caps = TUNING as { maxConstructsPerFighter: number; maxConstructs: number };
  caps.maxConstructsPerFighter = 96;
  caps.maxConstructs = 96;
  // a projectile moving east is at `x` 0.6 s after it starts (start 0.3, freeze 0.9)
  const flying = (arch: string, x: number, y: number, z: number, charge = 0): void => {
    later(0.3, () => { sim.spawnProjectile(me, arch, { origin: v3(x - BOLT_SPEED * 0.6, y, z), dir: EAST, charge }); });
  };
  switch (gallery) {
    case 'all':
      // one of each per element: a bolt in flight, a zone, a construct
      ELEMENTS.forEach((el, i) => {
        const x = (i - 3.5) * 7.4;
        flying(`arena.bolt.${el}`, x + 1, 2.2, 5);
        later(0.1, () => {
          sim.spawnZone(me, `arena.zone.${el}`, ground(x, 0), { radius: 2.6 });
          sim.spawnConstruct(me, `arena.${i % 2 ? 'pillar' : 'wall'}.${el}`, ground(x, -9), { yaw: 0 });
        });
      });
      break;
    case 'projectiles':
      // one lane per element: the plain bolt on the left, a fully charged one on the right
      ELEMENTS.forEach((el, i) => {
        const z = 7 - i * 2.5;
        flying(`arena.bolt.${el}`, -7.5, 1.3, z);
        flying(`arena.big.${el}`, 7, 1.5, z, 1);
      });
      break;
    case 'waves':
      ELEMENTS.forEach((el, i) => {
        later(0.3, () => { sim.spawnProjectile(me, `arena.wave.${el}`, { origin: v3(i < 4 ? -11 : 1, 0.5, 5.5 - (i % 4) * 4.2), dir: EAST }); });
      });
      break;
    case 'zones':
      // two rows of plain zones, one per element
      ELEMENTS.forEach((el, i) => {
        later(0.1, () => { sim.spawnZone(me, `arena.zone.${el}`, ground(((i % 4) - 1.5) * 8, i < 4 ? 3 : -6), { radius: 2.8 }); });
      });
      break;
    case 'clouds':
      // front: what chemistry leaves behind; middle: clouds by element; back: an updraft, a healing pool and three lanes
      later(0.1, () => {
        for (const [k, arch] of ['chem.steam', 'chem.fire', 'chem.mud', 'chem.dust'].entries()) sim.spawnZone(me, arch, ground((k - 2) * 8, 6));
        sim.spawnConstruct(me, 'chem.ice', ground(16, 6), { yaw: 0 });
        sim.spawnZone(me, 'arena.lift', ground(-16, -12), { radius: 2.4 });
        sim.spawnZone(me, 'arena.heal', ground(-8, -12), { radius: 2.4 });
      });
      (['fire', 'water', 'earth', 'air', 'steam'] as ElementId[]).forEach((el, i) => {
        later(0.1, () => { sim.spawnZone(me, `arena.cloud.${el}`, ground((i - 2) * 8, -3), { radius: 2.8 }); });
      });
      (['water', 'air', 'earth'] as ElementId[]).forEach((el, i) => {
        later(0.1, () => { sim.spawnZone(me, `arena.lane.${el}`, ground(i * 8, -12), { radius: 2.6, yaw: -Math.PI / 2 }); });
      });
      break;
    case 'constructs':
      // stone, ice and plain constructs in every shape; the last row is stone that has taken a beating
      (['earth', 'ice', 'neutral', 'earth'] as ElementId[]).forEach((el, row) => {
        SHAPES.forEach((shape, colIx) => {
          later(0.1 + row * 0.02, () => { sim.spawnConstruct(me, `arena.${shape}.${el}`, ground((colIx - 2.5) * 8.2, 7 - row * 7.6), { yaw: 0 }); });
        });
      });
      later(0.9, () => {
        for (const c of sim.constructList) {
          if (c.pos.z < -12) sim.damageConstruct(me, c, 38, 'none');
          else if (c.pos.z < -4 || c.pos.z > 4) sim.damageConstruct(me, c, 16, 'none');
        }
      });
      break;
    case 'veils':
      (['water', 'fire', 'air'] as ElementId[]).forEach((el, row) => {
        SHAPES.forEach((shape, colIx) => {
          later(0.1, () => { sim.spawnConstruct(me, `arena.${shape}.${el}`, ground((colIx - 2.5) * 6.6, 4 - row * 7.5), { yaw: 0 }); });
        });
      });
      break;
    default:
      break;
  }
  galleryQueue.sort((a, b) => a.at - b.at);
}
if (galleryStage) buildGallery();

// ---------------------------------------------------------------------------
// HUD: a small overlay standing in for the game's
// ---------------------------------------------------------------------------

const overlay = document.getElementById('overlay') as HTMLDivElement;
const markerEl = document.getElementById('marker') as HTMLDivElement;
const fromEl = document.getElementById('from') as HTMLDivElement;
const feedEl = document.getElementById('feed') as HTMLDivElement;
const tintEl = document.getElementById('tint') as HTMLDivElement;
const infoEl = document.getElementById('info') as HTMLDivElement;
const helpEl = document.getElementById('help') as HTMLDivElement;
if (params.get('hud') === '0') { overlay.style.display = 'none'; infoEl.style.display = 'none'; helpEl.style.display = 'none'; }

const MARKER_COLOR: Record<HitMarkerKind, string> = { soft: '#ffffff', hit: '#ffe9a8', heavy: '#ffb347', kill: '#ff5340', blocked: '#aab4c0', turned: '#8fe3ff' };
interface FloatNum { el: HTMLDivElement; pos: Vec3; t: number; life: number; dx: number; live: boolean }
const nums: FloatNum[] = [];
const _proj = new THREE.Vector3();
let markerT = 0, markerLife = 0.25, fromT = 0, fromAngle = 0, fromStrength = 0;
const screenState: Required<ScreenFx> = { damage: 0, lowHealth: 0, blind: 0, frozen: 0, burning: 0, hush: 0 };
/** What the HUD was told and what the viewed simulation announced, each line stamped with the simulation time: `__arena.hudLog`. */
const hudLog: string[] = [];
const note = (line: string): void => { if (hudLog.length < 400) hudLog.push(`${sims[0].time.toFixed(2)} ${line}`); };

const hud: CombatHud = {
  hitMarker(kind: HitMarkerKind) {
    markerEl.style.color = MARKER_COLOR[kind];
    markerLife = kind === 'kill' ? 0.5 : kind === 'soft' ? 0.12 : 0.26;
    markerT = markerLife;
    markerEl.style.transform = `scale(${kind === 'kill' ? 1.5 : kind === 'heavy' ? 1.25 : kind === 'soft' ? 0.8 : 1})`;
    note(`marker:${kind}`);
  },
  damageNumber(worldPos: Vec3, amount: number, kind: DamageNumberKind, label?: string) {
    let n = nums.find((x) => !x.live);
    if (!n) {
      const el = document.createElement('div');
      overlay.appendChild(el);
      n = { el, pos: v3(), t: 0, life: 1, dx: 0, live: false };
      nums.push(n);
    }
    n.live = true;
    n.t = 0;
    n.life = kind === 'reaction' ? 1.3 : 0.95;
    n.dx = (nums.indexOf(n) % 5 - 2) * 14;
    n.pos.x = worldPos.x; n.pos.y = worldPos.y + 0.35; n.pos.z = worldPos.z;
    n.el.className = `num ${kind}`;
    const value = amount > 0 ? String(Math.round(amount)) : '';
    n.el.innerHTML = label ? `${value}<small>${label}</small>` : value;
    n.el.style.display = 'block';
    note(`number:${kind}:${Math.round(amount)}${label ? ':' + label : ''}`);
  },
  damageFrom(angle: number, strength: number) {
    fromAngle = angle; fromStrength = strength; fromT = 0.9;
    note(`from:${(angle / DEG).toFixed(0)}`);
  },
  killFeed(killerId: number, victimId: number, ability?: string) {
    const name = (id: number): string => (id < 0 ? 'the world' : sims[0].fighters.get(id)?.name ?? `#${id}`);
    const row = document.createElement('div');
    row.textContent = `${name(killerId)}  ›  ${name(victimId)}${ability ? `  (${ability})` : ''}`;
    feedEl.prepend(row);
    while (feedEl.childElementCount > 4) feedEl.lastElementChild!.remove();
    note(`kill:${killerId}>${victimId}`);
  },
  screenFx(fx: ScreenFx) {
    if (fx.damage !== undefined) screenState.damage = fx.damage;
    if (fx.lowHealth !== undefined) screenState.lowHealth = fx.lowHealth;
    if (fx.blind !== undefined) screenState.blind = fx.blind;
    if (fx.frozen !== undefined) screenState.frozen = fx.frozen;
    if (fx.burning !== undefined) screenState.burning = fx.burning;
    if (fx.hush !== undefined) screenState.hush = fx.hush;
  },
};

function updateHud(dt: number): void {
  const w = window.innerWidth, h = window.innerHeight;
  if (markerT > 0) { markerT -= dt; markerEl.style.opacity = String(Math.max(0, markerT / markerLife)); }
  else markerEl.style.opacity = '0';
  if (fromT > 0) {
    fromT -= dt;
    fromEl.style.opacity = String(Math.min(1, fromT * 2) * (0.5 + 0.5 * fromStrength));
    fromEl.style.transform = `rotate(${fromAngle}rad)`;
  } else fromEl.style.opacity = '0';
  for (const n of nums) {
    if (!n.live) continue;
    n.t += dt;
    if (n.t >= n.life) { n.live = false; n.el.style.display = 'none'; continue; }
    _proj.set(n.pos.x, n.pos.y, n.pos.z).project(game.camera);
    if (_proj.z > 1) { n.el.style.opacity = '0'; continue; }
    const k = n.t / n.life;
    const pop = k < 0.12 ? 0.6 + (k / 0.12) * 0.6 : 1.2 - Math.min(0.2, (k - 0.12) * 1.2);
    const x = (_proj.x * 0.5 + 0.5) * w + n.dx * k, y = (-_proj.y * 0.5 + 0.5) * h - 46 * k;
    n.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${pop})`;
    n.el.style.opacity = String(k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1);
  }
  // screen states: the damage vignette and desaturation go through the post pipeline, the rest are simple washes here
  const s = screenState;
  game.post.setDamageVignette(Math.min(1, s.damage * 0.9 + s.lowHealth * (0.35 + 0.15 * Math.sin(performance.now() / 160))), 0xc0261c);
  game.post.setDesaturation(viewFighter && !viewFighter.alive ? 0.75 : s.hush * 0.8);
  const wash = s.frozen > 0.02 ? `radial-gradient(ellipse at center, rgba(190,235,255,0) 45%, rgba(190,235,255,${0.75 * s.frozen}) 100%)`
    : s.burning > 0.02 ? `radial-gradient(ellipse at center, rgba(255,140,40,0) 50%, rgba(255,120,30,${0.55 * s.burning}) 100%)`
      : s.blind > 0.02 ? `radial-gradient(ellipse at center, rgba(214,196,160,${0.55 * s.blind}) 0%, rgba(190,170,130,${0.97 * s.blind}) 70%)` : '';
  tintEl.style.opacity = wash ? '1' : '0';
  tintEl.style.background = wash;
}

// ---------------------------------------------------------------------------
// Combat view and camera
// ---------------------------------------------------------------------------

const viewSim = view === 'remote' && foe ? sims[1] : sims[0];
const viewFighter: SimFighter | null = view === 'remote' && foe ? foe : view === 'fp' ? me : null;
const combat = new CombatView({ renderer: game, sim: viewSim, vfx, audio, camera: fpCam, quality, hud, ground: heightAt });
viewSim.events.on('hit', (e) => note(`hit:${e.attacker}>${e.victim}:${e.damage.toFixed(1)}:hp${e.hp.toFixed(0)}:flags${e.flags}${e.ability ? ':' + e.ability : ''}`));
viewSim.events.on('guard', (e) => note(`guard:${e.what}:${e.f.name}`));
const STATUS_NAME = Object.keys(STATUS_BY_NAME);
viewSim.events.on('status', (e) => note(`status:${STATUS_NAME.find((k) => STATUS_BY_NAME[k] === e.status) ?? e.status}:${e.on ? 'on' : 'off'}:${e.f.name}`));
viewSim.events.on('ko', (e) => note(`ko:${e.victim.name}:${e.cause}`));
combat.setView(viewFighter ? viewFighter.id : -1);
if (view !== 'fp' && view !== 'remote') (document.getElementById('reticle') as HTMLDivElement).style.display = 'none';

const camFrame: CameraFrame = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0, grounded: true, sliding: false, fov: baseFov, shakeScale: 1, fovBias: 0 };
const eye = v3();
const focus = new THREE.Vector3();
const camAt = vec('cam'), camLook = vec('look');
const tLook = new THREE.Vector3();

function placeCamera(dt: number): void {
  const cam = game.camera;
  if (viewFighter) {
    const f = viewFighter, b = f.body;
    viewSim.eye(f, eye);
    camFrame.x = eye.x; camFrame.y = eye.y; camFrame.z = eye.z;
    camFrame.yaw = f.local ? f.intent.move.yaw : b.yaw;
    camFrame.pitch = f.local ? f.intent.move.pitch : b.pitch;
    camFrame.speed = Math.hypot(b.vel.x, b.vel.z);
    camFrame.grounded = b.grounded;
    camFrame.sliding = b.sliding;
    fpCam.update(dt, camFrame);
    focus.set(eye.x, eye.y, eye.z);
    return;
  }
  const p = me.body.pos, e = foe && !galleryStage ? enemies![0].body.pos : p;
  const mx = (p.x + e.x) / 2, my = (p.y + e.y) / 2 + 1.1, mz = (p.z + e.z) / 2;
  const span = Math.max(4, Math.hypot(p.x - e.x, p.z - e.z));
  if (gallery) {
    const s = GALLERY_SHOT[gallery];
    cam.position.set(s[0].x, s[0].y, s[0].z);
    tLook.set(s[1].x, s[1].y, s[1].z);
  } else if (view === 'side') {
    cam.position.set(mx + span * 0.95 + 3.2, my + 1.2 + span * 0.08, mz + span * 0.08);
    tLook.set(mx, my, mz);
  } else if (view === 'top') {
    cam.position.set(mx, my + span * 1.25 + 7, mz + 0.01);
    tLook.set(mx, my - 1, mz);
  } else {
    // over the player's shoulder
    const yaw = me.body.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    cam.position.set(p.x - fx * 3.4 + fz * -1.25, p.y + 2.35, p.z - fz * 3.4 - fx * -1.25);
    tLook.set(p.x + fx * 6, p.y + 1.25, p.z + fz * 6);
  }
  if (camAt) cam.position.set(camAt.x, camAt.y, camAt.z);
  if (camLook) tLook.set(camLook.x, camLook.y, camLook.z);
  cam.lookAt(tLook);
  focus.copy(tLook);
}

// ---------------------------------------------------------------------------
// Input (playable when opened by hand)
// ---------------------------------------------------------------------------

const input = new Input();
input.attach(canvas);
const intent = new PlayerIntent(input);
intent.yaw = aimYaw;
intent.pitch = aimPitch;
const live = !frozenRun;
if (live) {
  canvas.addEventListener('click', () => { input.requestLock(); void audio.unlock(); });
  helpEl.textContent = [
    'click: capture the mouse   Esc: release',
    'WASD move · Space jump · Shift sprint · Ctrl crouch',
    'LMB strike (hold: heavy) · RMB guard · ability keys as in the game',
    'R: reset fighters   K: knock out the enemy',
  ].join('\n');
  window.addEventListener('keydown', (ev) => {
    if (ev.code === 'KeyR') { for (const [i, sim] of sims.entries()) for (const f of sim.fighterList) if (f.local) { sim.resetFighter(f); if (!f.alive) sim.respawn(f, i === 0 ? playerPos : enemyPos, f.body.yaw); } }
    if (ev.code === 'KeyK' && foe && foe.alive) sims[1].kill(foe, me.id, 'hit');
  });
}

// ---------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------

let started = false;
function setup(): void {
  if (started) return;
  started = true;
  applyStatuses(sims[1], foe, str('status', ''), num('shield', 0), num('hp', 0), num('breath', -1));
  applyStatuses(sims[0], me, str('selfStatus', ''), num('selfShield', 0), num('selfHp', 0), num('selfBreath', -1));
}

/** One simulation tick of every client. */
function tick(): void {
  setup();
  const now = sims[0].time;
  while (galleryQueue.length > 0 && galleryQueue[0].at <= now) galleryQueue.shift()!.run();
  if (input.locked) {
    intent.fill(me.intent, true);
  } else if (!playerScript.done) {
    playerScript.tick();
    me.intent.move.yaw = intent.yaw; me.intent.move.pitch = intent.pitch;
  } else {
    clearButtons(me.intent);
    me.intent.move.yaw = intent.yaw; me.intent.move.pitch = intent.pitch;
  }
  enemyScript?.tick();
  hub.tick(DT);
}

/** Everything that follows the simulation each rendered frame. */
function present(dt: number): void {
  if (input.locked) intent.look(1); else input.consumeLook();
  placeCamera(dt);
  env.update(dt, game.camera, focus);
  combat.update(dt);
  vfx.update(dt, game.camera);
  audio.update(dt);
  updateHud(dt);
  input.endFrame();
}

function info(extra: string): void {
  const f = me;
  infoEl.textContent = [
    `${playerDef} vs ${enemyDef ?? '—'} · view ${view} · ${simCount} sims · ${Math.round(hub.latency * 1000)} ms`,
    `t ${sims[0].time.toFixed(2)}  hp ${f.hp.toFixed(0)}/${f.maxHp}  breath ${f.breath.toFixed(0)}  ult ${f.ult.toFixed(0)}${foe ? `  ·  enemy hp ${enemies![0].hp.toFixed(0)}` : ''}`,
    extra,
  ].join('\n');
}

const arena = { sims, hub, combat, game, vfx, env, audio, me, foe, players, enemies, hudLog, ready: false, frozen: false, settled: 0, tick, present };
(window as unknown as { __arena: typeof arena }).__arena = arena;

function resize(): void {
  game.resize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', resize);
resize();

async function run(): Promise<void> {
  placeCamera(0);
  env.update(0, game.camera, focus);
  vfx.warmup(game.renderer, game.camera);
  await game.warmUp();

  if (frozenRun) {
    // run the whole thing at a fixed step with no rendering, then hold the last frame
    const steps = Math.round(freezeAt / DT);
    for (let i = 0; i < steps; i++) { tick(); present(DT); }
    arena.frozen = true;
    arena.ready = true;
    info(`frozen at ${freezeAt}s`);
    const hold = (): void => {
      // nothing advances: the same settled frame, drawn again so late shader compiles and shadows catch up
      placeCamera(0);
      env.update(0, game.camera, focus);
      game.render(0);
      arena.settled++;
      requestAnimationFrame(hold);
    };
    hold();
    return;
  }

  arena.ready = true;
  let last = performance.now(), acc = 0;
  const frame = (): void => {
    const t = performance.now();
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    acc += dt;
    let n = 0;
    while (acc >= DT && n < 6) { tick(); acc -= DT; n++; }
    if (n === 6) acc = 0;
    present(dt);
    game.render(dt);
    info(input.locked ? 'playing' : playerScript.done ? 'click to play' : 'script running');
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
void run();

// names of everything selectable, for the console
console.info(`[arena] fighters: ${allFighters().map((f) => f.id).join(', ')}`);
