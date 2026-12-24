// Debug map of the generated island: hill-shaded, coloured by surface, fluids
// tinted, 10 m contours, props, paths, POIs and structure footprints.
//
// Query: ?seed=N  &cx=..&cz=..&span=..  (view centre and width in metres)
//        &props=0 &paths=0 &labels=0 &layout=1 &regions=1 &contour=5

import { FluidKind, PROP_KINDS_FOR_MAP, REGION_NAMES, SURFACE_NAMES, type WorldData } from './worldmap-types';
import { generateWorld, getPathNetwork, PROP_BASE } from '../src/world/gen/index';
import { WorldQuery } from '../src/world/query';
import * as L from '../src/world/gen/layout';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number): number => (q.has(k) ? Number(q.get(k)) : d);
const seed = num('seed', 1);
const SIZE = 1024;

const t0 = performance.now();
const world: WorldData = generateWorld(seed);
const ms = performance.now() - t0;
const wq = new WorldQuery(world);

const cx = num('cx', 0), cz = num('cz', 0), span = num('span', world.size);
const contourStep = num('contour', 10);
const toPx = (x: number): number => ((x - (cx - span / 2)) / span) * SIZE;
const toPz = (z: number): number => ((z - (cz - span / 2)) / span) * SIZE;

const SURF_RGB: number[][] = [
  [104, 158, 78],   // grass
  [150, 118, 82],   // dirt
  [168, 164, 150],  // rock
  [222, 206, 158],  // sand
  [62, 62, 70],     // basalt
  [34, 28, 44],     // obsidian
  [240, 244, 250],  // snow
  [190, 225, 240],  // ice
  [150, 160, 84],   // reeds
  [104, 92, 72],    // mud
  [140, 100, 60],   // wood
  [190, 140, 70],   // bronze
  [214, 208, 190],  // stone
  [92, 132, 96],    // moss
];
const REGION_RGB: number[][] = [
  [30, 60, 110], [220, 200, 150], [90, 150, 200], [230, 230, 240], [200, 80, 50], [70, 170, 170], [200, 150, 80], [110, 190, 90],
];
const PROP_RGB: Record<string, string> = {
  tree: '#1f6b2a', treeBroadleaf: '#2f8a2c', treePale: '#e8e2c6', treeDead: '#6b5a4a', pine: '#0f4a35', bush: '#4d8f3a',
  reedClump: '#c9c46a', rock: '#8c8c8c', boulder: '#5a5a5a', spire: '#ffffff', basaltColumn: '#15151b', obsidianShard: '#7a3fb0',
  stalagmite: '#b08a5a', bellSmall: '#f0c040', windsock: '#ff6060', lantern: '#ffd070', waystone: '#70d0ff', ventCone: '#ff7a1a',
  driftwood: '#a07850', flowerPatch: '#ff8ad0', mushroom: '#e04040',
};

const canvas = document.getElementById('map') as HTMLCanvasElement;
const g = canvas.getContext('2d')!;
const img = g.createImageData(SIZE, SIZE);
const px = img.data;
const showRegions = q.get('regions') === '1';
const res = world.res, half = world.size / 2, inv = 1 / world.cell;

const hgt = new Float32Array(SIZE * SIZE);
for (let py = 0; py < SIZE; py++) {
  const z = cz - span / 2 + ((py + 0.5) / SIZE) * span;
  for (let pxi = 0; pxi < SIZE; pxi++) {
    const x = cx - span / 2 + ((pxi + 0.5) / SIZE) * span;
    hgt[py * SIZE + pxi] = wq.heightAt(x, z);
  }
}
const mpp = span / SIZE; // metres per pixel
for (let py = 0; py < SIZE; py++) {
  const z = cz - span / 2 + ((py + 0.5) / SIZE) * span;
  for (let pxi = 0; pxi < SIZE; pxi++) {
    const x = cx - span / 2 + ((pxi + 0.5) / SIZE) * span;
    const o = (py * SIZE + pxi) * 4;
    const h = hgt[py * SIZE + pxi];
    let rgb: number[];
    const inside = wq.inBounds(x, z);
    const ix = Math.min(res - 1, Math.max(0, Math.round((x + half) * inv)));
    const iz = Math.min(res - 1, Math.max(0, Math.round((z + half) * inv)));
    const si = iz * res + ix;
    if (!inside) rgb = [18, 30, 52];
    else if (showRegions) rgb = REGION_RGB[world.region[si]];
    else rgb = SURF_RGB[world.surface[si]];
    let r = rgb[0], gg = rgb[1], b = rgb[2];
    // hill shade (light from the north-west)
    const hl = hgt[py * SIZE + Math.max(0, pxi - 1)], hr = hgt[py * SIZE + Math.min(SIZE - 1, pxi + 1)];
    const hu = hgt[Math.max(0, py - 1) * SIZE + pxi], hd = hgt[Math.min(SIZE - 1, py + 1) * SIZE + pxi];
    const gx = (hr - hl) / (2 * mpp), gz = (hd - hu) / (2 * mpp);
    const nl = Math.hypot(gx, 1, gz);
    const shade = Math.max(0.25, Math.min(1.35, 0.45 + 0.95 * ((gx * 0.6 + 1 * 0.62 + gz * 0.5) / nl)));
    r *= shade; gg *= shade; b *= shade;
    // fluids
    if (inside) {
      const body = world.fluidBody[si];
      if (body > 0) {
        const fb = world.fluidBodies[body - 1];
        const depth = world.fluidLevel[si] - h;
        if (depth > 0) {
          const k = fb.kind;
          const t = Math.min(0.92, 0.5 + depth * 0.12);
          const tint = k === FluidKind.Lava ? [255, 120, 20] : k === FluidKind.Spring ? [40, 200, 180] : body === 1 ? [28, 70, 130] : fb.flat ? [50, 120, 210] : [90, 170, 240];
          r = r * (1 - t) + tint[0] * t; gg = gg * (1 - t) + tint[1] * t; b = b * (1 - t) + tint[2] * t;
        } else if (body === 1) {
          // intertidal: marked as sea but dry at rest
          r = r * 0.8 + 60 * 0.2; gg = gg * 0.8 + 130 * 0.2; b = b * 0.8 + 190 * 0.2;
        }
      }
    }
    // contours
    if (h > 0.5 && contourStep > 0) {
      const c = Math.floor(h / contourStep);
      if (c !== Math.floor(hr / contourStep) || c !== Math.floor(hd / contourStep)) {
        const major = (Math.max(c, Math.floor(hr / contourStep), Math.floor(hd / contourStep)) * contourStep) % 50 === 0;
        const k = major ? 0.45 : 0.72;
        r *= k; gg *= k; b *= k;
      }
    }
    px[o] = r; px[o + 1] = gg; px[o + 2] = b; px[o + 3] = 255;
  }
}
g.putImageData(img, 0, 0);

const scale = SIZE / span;
// paths
if (q.get('paths') !== '0') {
  for (const p of getPathNetwork()) {
    g.beginPath();
    for (let i = 0; i < p.pts.length; i++) {
      const X = toPx(p.pts[i].x), Z = toPz(p.pts[i].z);
      if (i === 0) g.moveTo(X, Z); else g.lineTo(X, Z);
    }
    g.strokeStyle = p.id === 'round' ? 'rgba(255,240,170,0.9)' : p.id === 'coast' ? 'rgba(255,200,140,0.85)' : 'rgba(255,255,255,0.75)';
    g.lineWidth = Math.max(1, p.width * scale * 0.35);
    g.setLineDash(p.id === 'round' || p.id === 'coast' ? [] : [4, 3]);
    g.stroke();
  }
  g.setLineDash([]);
}
// props
const byKind: Record<string, number> = {};
for (const p of world.props) byKind[p.kind] = (byKind[p.kind] ?? 0) + 1;
if (q.get('props') !== '0') {
  for (const p of world.props) {
    g.fillStyle = PROP_RGB[p.kind] ?? '#ff00ff';
    const tree = p.kind.startsWith('tree') || p.kind === 'pine';
    const rad = Math.max(tree || p.kind === 'spire' || p.kind === 'boulder' ? 1.3 : 0.8, PROP_BASE[p.kind].r * p.s * scale * (tree ? 0.45 : 1));
    g.beginPath();
    g.arc(toPx(p.x), toPz(p.z), rad, 0, Math.PI * 2);
    g.fill();
  }
}
// winds
for (const w of world.winds) {
  g.strokeStyle = w.period > 0 ? '#ffffff' : '#bff';
  g.lineWidth = 1.5;
  g.beginPath(); g.arc(toPx(w.x), toPz(w.z), Math.max(3, w.r * scale), 0, Math.PI * 2); g.stroke();
}
// waterfalls
for (const w of world.waterfalls) {
  const X = toPx(w.x), Z = toPz(w.z);
  // yaw 0 looks down -Z
  const dx = -Math.sin(w.yaw), dz = -Math.cos(w.yaw);
  g.strokeStyle = '#e6f6ff'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(X - dz * w.width * 0.5 * scale, Z + dx * w.width * 0.5 * scale); g.lineTo(X + dz * w.width * 0.5 * scale, Z - dx * w.width * 0.5 * scale); g.stroke();
  g.beginPath(); g.moveTo(X, Z); g.lineTo(X + dx * 6, Z + dz * 6); g.stroke();
}
// structures and POIs
const label = (text: string, x: number, z: number, colour: string): void => {
  g.font = '11px ui-monospace, Menlo, monospace';
  g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,0.75)';
  g.strokeText(text, toPx(x) + 5, toPz(z) - 4);
  g.fillStyle = colour; g.fillText(text, toPx(x) + 5, toPz(z) - 4);
};
const labels = q.get('labels') !== '0';
for (const s of world.structures) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of s.parts) {
    const e = Math.max(p.sx, p.sz) * 0.5;
    x0 = Math.min(x0, p.x - e); x1 = Math.max(x1, p.x + e); z0 = Math.min(z0, p.z - e); z1 = Math.max(z1, p.z + e);
  }
  if (!isFinite(x0)) { x0 = s.x - 1; x1 = s.x + 1; z0 = s.z - 1; z1 = s.z + 1; }
  g.strokeStyle = '#ffe14d'; g.lineWidth = 1.2;
  g.strokeRect(toPx(x0), toPz(z0), (x1 - x0) * scale, (z1 - z0) * scale);
  if (labels && s.name) label(s.name, s.x, s.z, '#ffe14d');
}
for (const p of world.pois) {
  g.fillStyle = '#ff4fa3';
  g.beginPath(); g.arc(toPx(p.x), toPz(p.z), 2.5, 0, Math.PI * 2); g.fill();
  if (labels && (p.kind === 'landmark' || p.kind === 'hub' || p.kind === 'bellShrine' || p.kind === 'arena' || span < 400)) label(p.name, p.x, p.z, '#ffd0e6');
}
for (const s of world.spawns) {
  g.fillStyle = '#40ff80';
  g.fillRect(toPx(s.x) - 1.5, toPz(s.z) - 1.5, 3, 3);
}
// layout landmarks (for checking the generator against the design)
if (q.get('layout') === '1') {
  const marks: Array<[string, { x: number; z: number }]> = [
    ['Rest', L.REST], ['Hub', L.HUB.center], ['Summit', L.REEDCROWN.summit], ['Voice stack', L.REEDCROWN.voiceSpire],
    ['Treble Stair', L.REEDCROWN.trebleStair], ['Tremolo Falls', L.REEDCROWN.tremoloFalls], ['Bellows', L.BELLOWS],
    ['Kiln', L.KILN.center], ['Crucible', L.KILN.crucible], ['Fen', L.FEN], ['Tine A', L.TINES.a], ['Tine B', L.TINES.b],
    ['Drumhead Mesa', L.DRUMHEAD.mesa], ['Knuckles', L.DRUMHEAD.knuckles], ['Quarry', L.DRUMHEAD.quarry], ['Earth Voice', L.DRUMHEAD.voice],
    ['Fretstones', L.DRUMHEAD.fretstones], ['Hush Grove', L.HUSH_GROVE], ['Lowing Cove', L.LOWING_COVE], ['Coda Point', L.CODA_POINT],
    ['Clapper Rock', L.CLAPPER_ROCK], ['Descant Ridge', L.DESCANT_RIDGE], ['Water Voice', L.VOICES.water], ['Steam vent', L.KILN.steamVent],
    ['Gong', L.HUB.gong], ['Duel ring', L.HUB.duelRing], ['Pier', L.HUB.pierStart], ['Sunken', L.REST.sunken],
  ];
  for (const s of L.REEDCROWN.hotSprings) marks.push(['spring', s]);
  for (const s of L.DRUMHEAD.sinkholes) marks.push(['sinkhole', s]);
  for (const v of L.KILN.vents) marks.push(['vent', v]);
  for (const [name, p] of marks) {
    g.strokeStyle = '#00ffff'; g.lineWidth = 1;
    const X = toPx(p.x), Z = toPz(p.z);
    g.beginPath(); g.moveTo(X - 4, Z); g.lineTo(X + 4, Z); g.moveTo(X, Z - 4); g.lineTo(X, Z + 4); g.stroke();
    if (labels) label(name, p.x, p.z, '#9ff');
  }
}

// ---- walkability: flood fill from the hub over ground a player can walk ----
const N = res * res;
const reach = new Uint8Array(N);
{
  const H = world.heights;
  const blocked = (i: number): boolean => {
    const b = world.fluidBody[i];
    if (b === 0) return false;
    const depth = world.fluidLevel[i] - H[i];
    if (depth <= 0) return false;
    return world.fluidBodies[b - 1].kind === FluidKind.Lava || depth > 1.05;
  };
  const maxRise = Math.tan((num('walk', 47) * Math.PI) / 180) * world.cell;
  const start = Math.round((L.HUB.center.z + half) * inv) * res + Math.round((L.HUB.center.x + half) * inv);
  const queue = new Int32Array(N);
  let qh = 0, qt = 0;
  queue[qt++] = start; reach[start] = 1;
  const nb = [-1, 1, -res, res, -res - 1, -res + 1, res - 1, res + 1];
  while (qh < qt) {
    const i = queue[qh++];
    const ix = i % res, iz = (i / res) | 0;
    for (let k = 0; k < 8; k++) {
      const dx = k < 2 ? (k === 0 ? -1 : 1) : k < 4 ? 0 : (k === 4 || k === 6 ? -1 : 1);
      const dz = k < 2 ? 0 : k < 4 ? (k === 2 ? -1 : 1) : (k < 6 ? -1 : 1);
      const jx = ix + dx, jz = iz + dz;
      if (jx < 0 || jz < 0 || jx >= res || jz >= res) continue;
      const j = i + nb[k];
      if (reach[j] || blocked(j)) continue;
      if (Math.abs(H[j] - H[i]) > maxRise * (k < 4 ? 1 : 1.4142)) continue;
      reach[j] = 1; queue[qt++] = j;
    }
  }
}
const reachable = (x: number, z: number, rad = 3): boolean => {
  const c = Math.ceil(rad * inv);
  const ix0 = Math.round((x + half) * inv), iz0 = Math.round((z + half) * inv);
  for (let dz = -c; dz <= c; dz++) for (let dx = -c; dx <= c; dx++) {
    const ix = ix0 + dx, iz = iz0 + dz;
    if (ix < 0 || iz < 0 || ix >= res || iz >= res) continue;
    if (reach[iz * res + ix]) return true;
  }
  return false;
};
const mesaTop = { x: L.DRUMHEAD.mesa.x, z: L.DRUMHEAD.mesa.z };
const mustReach: Array<[string, { x: number; z: number }]> = [
  ['Summit', L.REEDCROWN.summit], ['Treble Stair', L.REEDCROWN.trebleStair], ['Bellows', L.BELLOWS], ['Kiln', L.KILN.center],
  ['Fen', L.FEN], ['Drumhead Mesa', mesaTop], ['Knuckles', L.DRUMHEAD.knuckles], ['Quarry', L.DRUMHEAD.quarry],
  ['Earth Voice', L.DRUMHEAD.voice], ['Fretstones', L.DRUMHEAD.fretstones], ['Hush Grove', L.HUSH_GROVE],
  ['Lowing Cove', L.LOWING_COVE], ['Coda Point', L.CODA_POINT], ['Clapper Rock', L.CLAPPER_ROCK],
  ['Descant Ridge', L.DESCANT_RIDGE], ['Water Voice', L.VOICES.water], ['Causeway', L.TINES.causewayFrom],
  ...L.REEDCROWN.hotSprings.map((p, k): [string, { x: number; z: number }] => [`Hot spring ${k + 1}`, p]),
  ...L.DRUMHEAD.sinkholes.map((p, k): [string, { x: number; z: number }] => [`Sinkhole ${k + 1}`, p]),
  ...L.KILN.vents.map((p, k): [string, { x: number; z: number }] => [`Vent ${k + 1}`, p]),
  ...world.pois.map((p): [string, { x: number; z: number }] => [`poi:${p.name}`, p]),
];
const skipPoi = /Voice|Crucible|Tine|Rest|Sunken|Pier|Barge/;
const unreachable = mustReach.filter(([name, p]) => !(name.startsWith('poi:') && skipPoi.test(name)) && !reachable(p.x, p.z, name.startsWith('Sinkhole') || name.startsWith('Hot') ? 12 : 4)).map(([name]) => name);
if (q.get('reach') === '1') {
  g.fillStyle = 'rgba(255,40,40,0.5)';
  const step = Math.max(1, Math.floor(world.cell * scale));
  for (let iz = 0; iz < res; iz++) for (let ix = 0; ix < res; ix++) {
    const i = iz * res + ix;
    if (reach[i] || world.heights[i] < 0.3) continue;
    g.fillRect(toPx(ix * world.cell - half) - step / 2, toPz(iz * world.cell - half) - step / 2, step + 1, step + 1);
  }
}
// ---- path gradients ----
const pathStats = getPathNetwork().map((p) => {
  let worst = 0, wx = 0, wz = 0, len = 0;
  let px0 = p.pts[0].x, pz0 = p.pts[0].z;
  const hs: number[] = [], xs: number[] = [], zs: number[] = [];
  for (let i = 1; i < p.pts.length; i++) {
    const a = p.pts[i - 1], b = p.pts[i];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.round(l));
    for (let k = 0; k < n; k++) { const t = k / n; xs.push(a.x + (b.x - a.x) * t); zs.push(a.z + (b.z - a.z) * t); hs.push(wq.heightAt(xs[xs.length - 1], zs[zs.length - 1])); }
    len += l;
  }
  void px0; void pz0;
  // Bridged water and lava do not count: a deck carries the path there.
  const bridged = (x: number, z: number): boolean => {
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
      const ix = Math.round((x + half) * inv) + dx, iz = Math.round((z + half) * inv) + dz;
      if (ix < 0 || iz < 0 || ix >= res || iz >= res) continue;
      if (world.fluidBody[iz * res + ix] > 2) return true;
    }
    return false;
  };
  for (let i = 3; i < hs.length; i++) {
    const run = Math.hypot(xs[i] - xs[i - 3], zs[i] - zs[i - 3]);
    if (run < 1.5 || bridged(xs[i], zs[i]) || bridged(xs[i - 3], zs[i - 3])) continue;
    const gr = Math.abs(hs[i] - hs[i - 3]) / run;
    if (gr > worst) { worst = gr; wx = xs[i]; wz = zs[i]; }
  }
  return { id: p.id, len: Math.round(len), maxDeg: +(Math.atan(worst) * 180 / Math.PI).toFixed(1), at: [Math.round(wx), Math.round(wz)] };
});

let minH = Infinity, maxH = -Infinity, nan = 0;
for (let i = 0; i < world.heights.length; i++) {
  const h = world.heights[i];
  if (h !== h) nan++;
  if (h < minH) minH = h;
  if (h > maxH) maxH = h;
}
const surfaceCounts: Record<string, number> = {};
for (let i = 0; i < world.surface.length; i++) surfaceCounts[SURFACE_NAMES[world.surface[i]]] = (surfaceCounts[SURFACE_NAMES[world.surface[i]]] ?? 0) + 1;
const regionCounts: Record<string, number> = {};
for (let i = 0; i < world.region.length; i++) regionCounts[REGION_NAMES[world.region[i]]] = (regionCounts[REGION_NAMES[world.region[i]]] ?? 0) + 1;

const stats = {
  seed, ms: Math.round(ms), minH, maxH, nan,
  props: world.props.length, colliders: world.colliders.length, fluidBodies: world.fluidBodies.length,
  structures: world.structures.length, pois: world.pois.length, spawns: world.spawns.length,
  winds: world.winds.length, waterfalls: world.waterfalls.length, maxHeight: world.maxHeight,
  propsByKind: byKind, surfaceCounts, regionCounts, unreachable, paths: pathStats,
  fluidNames: world.fluidBodies.map((b) => `${b.id}:${b.name}`),
};
(window as unknown as { __world: WorldData; __stats: typeof stats; __query: WorldQuery }).__world = world;
(window as unknown as { __stats: typeof stats }).__stats = stats;
(window as unknown as { __query: WorldQuery }).__query = wq;
void PROP_KINDS_FOR_MAP;

document.getElementById('side')!.textContent =
  `Isle of Quire  seed ${seed}\n` +
  `generated in ${stats.ms} ms\n` +
  `height ${minH.toFixed(1)} … ${maxH.toFixed(1)} m\n` +
  `props ${stats.props}  colliders ${stats.colliders}\n` +
  `fluid bodies ${stats.fluidBodies}  winds ${stats.winds}  falls ${stats.waterfalls}\n` +
  `structures ${stats.structures}  pois ${stats.pois}  spawns ${stats.spawns}\n\n` +
  Object.entries(byKind).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k.padEnd(14)} ${v}`).join('\n') +
  `\n\nunreachable on foot: ${unreachable.length ? unreachable.join(', ') : 'none'}` +
  `\n\nsteepest path gradients:\n` + pathStats.slice().sort((a, b) => b.maxDeg - a.maxDeg).slice(0, 8).map((p) => `${p.id.padEnd(16)} ${p.maxDeg}° at ${p.at}`).join('\n') +
  `\n\nview: ?seed=N&cx=&cz=&span=\n&layout=1 &regions=1 &props=0\n&paths=0 &labels=0 &contour=5\n&reach=1 &walk=47`;
