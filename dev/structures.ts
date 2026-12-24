// Structures gallery: a fixed-camera viewer for the built world of the Isle of Quire.
//
//   ?view=rest | hub | shrine | tower | bridge | quarry | all | …   (see VIEWS below)
//   ?world=1            place everything on the real generated island (falls back to the stand-in)
//   ?style=flat         use the flat stand-in world instead of the stand-in island
//   ?cam=x,y,z&look=x,y,z   explicit camera (world coordinates), overrides the view's camera
//   ?fov=50  ?span=300  (terrain patch size, metres)  ?col=1 (collider wireframes)  ?poi=1  ?spawn=1

import * as THREE from 'three';
import { makeRng } from '../src/core/math';
import { FluidKind, LAKE_LEVEL, Surface, type Collider, type IWorldQuery, type WorldData } from '../src/world/api';
import { generateWorld } from '../src/world/gen/index';
import {
  BELLOWS, CODA_POINT, DRUMHEAD, FEN, HUB, HUSH_GROVE, KILN, LOWING_COVE, REEDCROWN, REST, TINES, VOICES,
} from '../src/world/gen/layout';
import { makeFakeWorld } from '../src/world/gen/struct-fake';
import { CAMP_SITES, GLASSWALK_BRIDGES, KNUCKLE_ARCHES, RIVER_BRIDGES, TOWER_SITES } from '../src/world/gen/struct-plan';
import { WorldQuery } from '../src/world/query';
import { buildStructureMeshes, STRUCTURE_PALETTE } from '../src/world/render/structures';

const params = new URLSearchParams(location.search);
const num = (name: string, def: number): number => {
  const v = params.get(name);
  return v !== null && Number.isFinite(Number(v)) ? Number(v) : def;
};
const vec = (name: string): THREE.Vector3 | null => {
  const v = params.get(name);
  if (!v) return null;
  const p = v.split(',').map(Number);
  return p.length === 3 && p.every(Number.isFinite) ? new THREE.Vector3(p[0], p[1], p[2]) : null;
};

// ---- World --------------------------------------------------------------------

let data: WorldData;
let q: IWorldQuery;
let worldLabel = 'stand-in island';
if (params.get('world') === '1') {
  try {
    data = generateWorld(num('seed', 1));
    q = new WorldQuery(data);
    worldLabel = 'generated island';
  } catch (err) {
    console.warn('generateWorld failed, using the stand-in island:', (err as Error).message);
    ({ data, q } = makeFakeWorld('island', num('seed', 1)));
  }
} else {
  const style = params.get('style') === 'flat' ? 'flat' : 'island';
  ({ data, q } = makeFakeWorld(style, num('seed', 1)));
  if (style === 'flat') worldLabel = 'flat stand-in';
}
void makeRng;

// ---- Views --------------------------------------------------------------------

interface View { look: [number, number, number]; cam: [number, number, number]; span?: number; fov?: number }
const g = (x: number, z: number): number => q.heightAt(x, z);
/** Camera placed relative to a target: `dist` away at compass `bearing` (deg, 0 = north of the target), `up` above it. */
const around = (x: number, z: number, lift: number, dist: number, bearing: number, up: number, span = 160, fov = 42): View => {
  const y = g(x, z) + lift;
  const a = (bearing * Math.PI) / 180;
  return { look: [x, y, z], cam: [x + Math.sin(a) * dist, y + up, z - Math.cos(a) * dist], span, fov };
};
const tower = (id: string) => TOWER_SITES.find((t) => t.id === id)!;
const bridge = (id: string) => RIVER_BRIDGES.find((b) => b.id === id)!;

const VIEWS: Record<string, View> = {
  rest: around(REST.x, REST.z, 46, 150, 215, 30, 260, 40),
  'rest-top': around(REST.x, REST.z, 93, 26, 200, 9, 60, 50),
  'rest-base': around(REST.x, REST.z, 8, 34, 225, 8, 90, 50),
  'rest-mid': around(REST.x, REST.z, 46, 40, 150, 6, 60, 50),
  sunken: around(REST.sunken.x, REST.sunken.z, 1.5, 26, 200, 12, 80, 45),
  hub: around(HUB.center.x, HUB.center.z, 2, 105, 215, 62, 200, 42),
  'hub-gong': around(HUB.gong.x, HUB.gong.z, 2.4, 17, 235, 4.5, 80, 45),
  'hub-ring': around(HUB.duelRing.x, HUB.duelRing.z, 1, 30, 200, 12, 90, 45),
  'hub-gate': around(HUB.center.x + 28, HUB.center.z - 28, 5, 40, 215, 9, 120, 45),
  'hub-pier': around(HUB.pierStart.x + 6, HUB.pierStart.z - 6, 1, 30, 150, 9, 110, 45),
  'hub-lessons': around(HUB.center.x - 12, HUB.center.z + 16, 1.4, 22, 40, 7, 80, 45),
  shrine: around(VOICES.water.x, VOICES.water.z, 3.4, 19, 215, 5, 70, 42),
  'shrine-air': around(VOICES.air.x, VOICES.air.z, 3.4, 19, 200, 5, 70, 42),
  'shrine-fire': around(VOICES.fire.x, VOICES.fire.z, 3.4, 21, 290, 6, 80, 42),
  'shrine-earth': around(VOICES.earth.x, VOICES.earth.z, 3.4, 19, 110, 5, 70, 42),
  tower: around(tower('scale').x, tower('scale').z, 6, 24, 150, 5, 80, 42),
  'tower-belfry': around(tower('descant').x, tower('descant').z, 7, 27, 190, 5, 80, 42),
  'tower-coda': around(CODA_POINT.x, CODA_POINT.z, 13, 48, 215, 10, 110, 42),
  'tower-top': around(CODA_POINT.x, CODA_POINT.z, 25, 15, 200, 7, 60, 50),
  bridge: around(bridge('round-north').x, bridge('round-north').z, 1, 22, 170, 6, 80, 42),
  'bridge-long': around(bridge('round-south').x, bridge('round-south').z, 0, 62, 20, 18, 160, 42),
  'bridge-coast': around(bridge('coast-west').x, bridge('coast-west').z, 1, 22, 60, 6, 80, 42),
  glasswalk: around(GLASSWALK_BRIDGES[1].x, GLASSWALK_BRIDGES[1].z, 0, 34, 20, 13, 120, 42),
  'glasswalk-0': around(GLASSWALK_BRIDGES[0].x, GLASSWALK_BRIDGES[0].z, 0, 30, 200, 24, 110, 42),
  quarry: around(DRUMHEAD.quarry.x, DRUMHEAD.quarry.z, 3, 52, 160, 24, 130, 42),
  fen: around(FEN.x, FEN.z, 0, 60, 300, 26, 180, 42),
  tines: around(TINES.causewayFrom.x + 6, TINES.causewayFrom.z + 16, 1, 50, 330, 16, 150, 42),
  knuckles: around(KNUCKLE_ARCHES[1].x, KNUCKLE_ARCHES[1].z, 11, 46, 120, 9, 160, 45),
  'knuckles-top': around(KNUCKLE_ARCHES[1].x, KNUCKLE_ARCHES[1].z, 14, 70, 200, 46, 170, 42),
  fretstones: around(DRUMHEAD.fretstones.x, DRUMHEAD.fretstones.z, 1.5, 26, 150, 7, 90, 42),
  stair: around(REEDCROWN.trebleStair.x, REEDCROWN.trebleStair.z, 2, 48, 120, 14, 130, 42),
  vents: around(KILN.vents[2].x, KILN.vents[2].z, 0.5, 13, 250, 5, 60, 45),
  bellows: around(BELLOWS.x, BELLOWS.z, 6, 52, 215, 14, 140, 42),
  camp: around(CAMP_SITES[2].x, CAMP_SITES[2].z, 1.5, 17, 300, 5, 70, 45),
  'camp-reedcrown': around(CAMP_SITES[0].x, CAMP_SITES[0].z, 1.5, 22, 45, 10, 80, 45),
  'camp-kiln': around(CAMP_SITES[1].x, CAMP_SITES[1].z, 1.5, 20, 300, 9, 80, 45),
  'camp-drumhead': around(CAMP_SITES[3].x, CAMP_SITES[3].z, 1.5, 24, 250, 11, 110, 45),
  grove: around(HUSH_GROVE.x, HUSH_GROVE.z, 1.5, 22, 150, 8, 80, 42),
  cove: around(LOWING_COVE.x, LOWING_COVE.z, 1, 46, 70, 20, 170, 42),
  waystone: around(data.pois.find((p) => p.kind === 'waystone')?.x ?? 0, data.pois.find((p) => p.kind === 'waystone')?.z ?? 0, 1.2, 8, 200, 2, 50, 42),
  all: { look: [0, 30, 20], cam: [-260, 520, 560], span: 800, fov: 40 },
  top: { look: [0, 0, 0], cam: [0, 980, 1], span: 800, fov: 45 },
};

const viewName = params.get('view') ?? 'hub';
const view = VIEWS[viewName] ?? VIEWS.hub;
const look = vec('look') ?? new THREE.Vector3(...view.look);
const camPos = vec('cam') ?? new THREE.Vector3(...view.cam);
const span = num('span', view.span ?? 200);

// ---- Scene --------------------------------------------------------------------

const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(1);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa9d6ea);
scene.fog = new THREE.Fog(0xa9d6ea, span * 1.4, span * 5 + 600);
const camera = new THREE.PerspectiveCamera(num('fov', view.fov ?? 42), 16 / 9, 0.3, 4000);
camera.position.copy(camPos);
camera.lookAt(look);

scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x6b6250, 1.15));
const sun = new THREE.DirectionalLight(0xfff0d8, 2.3);
sun.position.set(0.55, 0.8, 0.35).multiplyScalar(500);
scene.add(sun);

// Terrain patch around the target.
{
  const step = span > 500 ? 4 : span > 220 ? 2 : 1;
  const n = Math.floor(span / step);
  const x0 = Math.round(look.x / step) * step - (n / 2) * step;
  const z0 = Math.round(look.z / step) * step - (n / 2) * step;
  const pos: number[] = [], col: number[] = [];
  const wpos: number[] = [], wcol: number[] = [];
  const surfaceColor: Record<number, number> = {
    [Surface.Grass]: 0x7fae5a, [Surface.Dirt]: 0xb58f62, [Surface.Rock]: 0xa39a8a, [Surface.Sand]: 0xdccf9f,
    [Surface.Basalt]: 0x5c5e66, [Surface.Obsidian]: 0x3a3442, [Surface.Snow]: 0xf2f4f6, [Surface.Ice]: 0xcfe8f2,
    [Surface.Reeds]: 0x93a65a, [Surface.Mud]: 0x7d6a4e, [Surface.Wood]: 0x8f7355, [Surface.Bronze]: 0xc08a35,
    [Surface.Stone]: 0xaaa08c, [Surface.Moss]: 0x6f9a55,
  };
  const c = new THREE.Color();
  const vert = (x: number, z: number): void => {
    const y = q.heightAt(x, z);
    pos.push(x, y, z);
    c.setHex(surfaceColor[q.surfaceAt(x, z)] ?? 0x7fae5a);
    const shade = 0.82 + 0.18 * Math.cos(q.slopeAt(x, z) * 2.2) + 0.03 * Math.sin(x * 0.7) * Math.sin(z * 0.9);
    col.push(c.r * shade, c.g * shade, c.b * shade);
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const xa = x0 + i * step, xb = xa + step, za = z0 + j * step, zb = za + step;
      vert(xa, za); vert(xa, zb); vert(xb, za);
      vert(xb, za); vert(xa, zb); vert(xb, zb);
      const f = q.fluidAt(xa + step / 2, za + step / 2);
      if (f) {
        const y = f.level;
        const lava = f.kind === FluidKind.Lava;
        wpos.push(xa, y, za, xa, y, zb, xb, y, za, xb, y, za, xa, y, zb, xb, y, zb);
        const k = Math.min(1, f.depth / 6);
        for (let v = 0; v < 6; v++) {
          if (lava) wcol.push(1.0, 0.42 + 0.2 * Math.sin(xa * 0.9 + za * 0.7), 0.08);
          else wcol.push(0.16 - 0.08 * k, 0.5 - 0.18 * k, 0.62 - 0.12 * k);
        }
      }
    }
  }
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  tg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  tg.computeVertexNormals();
  scene.add(new THREE.Mesh(tg, new THREE.MeshLambertMaterial({ vertexColors: true })));
  if (wpos.length) {
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wpos, 3));
    wg.setAttribute('color', new THREE.Float32BufferAttribute(wcol, 3));
    const water = new THREE.Mesh(wg, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.72 }));
    water.renderOrder = 2;
    scene.add(water);
  }
}

// Structures: one mesh per material.
const meshes = buildStructureMeshes(data.structures);
let triangles = 0;
for (const { material, geometry } of meshes) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const emissive = STRUCTURE_PALETTE[material].emissive;
  if (emissive !== undefined) { mat.emissive.setHex(emissive); mat.emissiveIntensity = 0.9; }
  scene.add(new THREE.Mesh(geometry, mat));
  triangles += geometry.getAttribute('position').count / 3;
}

// Debug overlays.
if (params.get('col') === '1') {
  const lineMat = new THREE.LineBasicMaterial({ color: 0xff2bd6 });
  const near = (c: Collider): boolean => Math.hypot(c.x - look.x, c.z - look.z) < span;
  for (const c of data.colliders) {
    if (!near(c)) continue;
    let geo: THREE.BufferGeometry;
    const m = new THREE.Matrix4();
    if (c.kind === 'box') {
      geo = new THREE.BoxGeometry(c.hx * 2, c.hy * 2, c.hz * 2);
      m.makeRotationY(c.yaw).setPosition(c.x, c.y, c.z);
    } else if (c.kind === 'cyl') {
      geo = new THREE.CylinderGeometry(c.r, c.r, c.h, 14);
      m.setPosition(c.x, c.y + c.h / 2, c.z);
    } else {
      geo = new THREE.SphereGeometry(c.r, 12, 8);
      m.setPosition(c.x, c.y, c.z);
    }
    const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geo), lineMat);
    lines.applyMatrix4(m);
    scene.add(lines);
  }
}
if (params.get('poi') === '1') {
  const colors: Record<string, number> = { landmark: 0xffffff, chimeSeed: 0xffe14a, lantern: 0xffa040, bellShrine: 0x40e0ff };
  for (const p of data.pois) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(p.kind === 'landmark' ? 2.2 : 0.5, 8, 6), new THREE.MeshBasicMaterial({ color: colors[p.kind] ?? 0xff4060 }));
    s.position.set(p.x, p.y + (p.kind === 'landmark' ? 8 : 0), p.z);
    scene.add(s);
  }
}
if (params.get('spawn') === '1') {
  for (const s of data.spawns) {
    const color = s.group === 'hub' ? 0x40ff80 : s.group === 'ffa' ? 0xff40ff : 0x40a0ff;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 1.8, 8), new THREE.MeshBasicMaterial({ color }));
    body.position.set(s.x, s.y + 0.9, s.z);
    scene.add(body);
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 1.2), new THREE.MeshBasicMaterial({ color: 0x202020 }));
    nose.position.set(s.x - Math.sin(s.yaw) * 0.7, s.y + 1.6, s.z - Math.cos(s.yaw) * 0.7);
    nose.rotation.y = s.yaw;
    scene.add(nose);
  }
}

// A 1.8 m figure for scale (?fig=x,z or at the look target with ?fig=1).
if (params.get('fig')) {
  const p = (params.get('fig') ?? '').split(',').map(Number);
  const fx = p.length === 2 && p.every(Number.isFinite) ? p[0] : look.x;
  const fz = p.length === 2 && p.every(Number.isFinite) ? p[1] : look.z;
  const fig = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 1.1, 4, 8), new THREE.MeshLambertMaterial({ color: 0xd9482b }));
  fig.position.set(fx, q.heightAt(fx, fz) + 0.9, fz);
  scene.add(fig);
}

// ---- HUD ----------------------------------------------------------------------

const parts = data.structures.reduce((n, s) => n + s.parts.length, 0);
const stats = {
  world: worldLabel, view: viewName, structures: data.structures.length, parts, colliders: data.colliders.length,
  pois: data.pois.length, spawns: data.spawns.length, triangles, lake: LAKE_LEVEL,
};
(window as unknown as { __stats: typeof stats }).__stats = stats;
// For poking at placement from the console.
(window as unknown as { __world: { data: typeof data; q: typeof q } }).__world = { data, q };
const hud = document.getElementById('hud')!;
const base = new URLSearchParams(params);
base.delete('cam'); base.delete('look');
hud.innerHTML = `<b>${viewName}</b> — ${worldLabel}\n${stats.structures} structures, ${parts} parts, ${stats.colliders} colliders, ${stats.pois} POIs, ${stats.spawns} spawns, ${Math.round(triangles / 1000)}k tris\n`
  + Object.keys(VIEWS).map((v) => { base.set('view', v); return `<a href="?${base.toString()}">${v}</a>`; }).join('');
if (params.get('hud') === '0') hud.style.display = 'none';

const resize = (): void => {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
};
window.addEventListener('resize', resize);
resize();
