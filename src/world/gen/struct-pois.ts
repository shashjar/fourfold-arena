// Points of interest that are not tied to one building: the named places of the island, the
// Ledgefall arena marker, the free-for-all spawn points and the chime-seeds strung along the
// island's traversal lines.

import { SEA_LEVEL, type Collider } from '../api';
import { lookYaw, type Site } from './kit';
import {
  BELLOWS, CLAPPER_ROCK, CODA_POINT, DESCANT_RIDGE, DRUMHEAD, FEN, HUB, HUSH_GROVE, KILN, LEDGEFALL, LOWING_COVE,
  REEDCROWN, REST, TERRACE_POOLS, TINES, type P2,
} from './layout';
import { GLASSWALK_BRIDGES, HUB_WALL_RADIUS, outward, riftAt, RIVER_BRIDGES, SUNKEN_FLOOR, TOWER_SITES } from './struct-plan';

// ---- Named places -------------------------------------------------------------------

interface Place { id: string; name: string; x: number; z: number; r: number }

const midTerrace = TERRACE_POOLS[Math.floor(TERRACE_POOLS.length / 2)];
const glassMid = riftAt(KILN.glasswalk[Math.floor(KILN.glasswalk.length / 2)]);

/** Every named place that is a landmark in its own right (the Rest registers itself). */
export const PLACES: Place[] = [
  { id: 'reedcrown', name: 'Reedcrown', x: REEDCROWN.summit.x, z: REEDCROWN.summit.z, r: 110 },
  { id: 'bellows', name: 'The Bellows', x: BELLOWS.x, z: BELLOWS.z, r: 42 },
  { id: 'kiln-chorus', name: 'Kiln Chorus', x: KILN.center.x, z: KILN.center.z, r: 95 },
  { id: 'glasswalk', name: 'Glasswalk', x: glassMid.x, z: glassMid.z, r: 75 },
  { id: 'crucible', name: 'The Crucible', x: KILN.crucible.x, z: KILN.crucible.z, r: KILN.crucible.r + 8 },
  { id: 'scale-terraces', name: 'Scale Terraces', x: midTerrace.x, z: midTerrace.z - 13, r: 100 },
  { id: 'sighing-fen', name: 'Sighing Fen', x: FEN.x, z: FEN.z, r: FEN.r },
  { id: 'tines', name: 'The Tines', x: (TINES.a.x + TINES.b.x) / 2, z: (TINES.a.z + TINES.b.z) / 2, r: 34 },
  { id: 'drumhead-mesa', name: 'Drumhead Mesa', x: DRUMHEAD.mesa.x, z: DRUMHEAD.mesa.z, r: DRUMHEAD.mesa.r + 10 },
  { id: 'knuckles', name: 'The Knuckles', x: DRUMHEAD.knuckles.x, z: DRUMHEAD.knuckles.z, r: DRUMHEAD.knuckles.r },
  { id: 'half-cast-quarry', name: 'Half-Cast Quarry', x: DRUMHEAD.quarry.x, z: DRUMHEAD.quarry.z, r: DRUMHEAD.quarry.r + 4 },
  { id: 'hush-grove', name: 'Hush Grove', x: HUSH_GROVE.x, z: HUSH_GROVE.z, r: HUSH_GROVE.r },
  { id: 'lowing-cove', name: 'Lowing Cove', x: LOWING_COVE.x, z: LOWING_COVE.z, r: LOWING_COVE.r },
  { id: 'coda-point', name: 'Coda Point', x: CODA_POINT.x, z: CODA_POINT.z, r: 32 },
  { id: 'clapper-rock', name: 'Clapper Rock', x: CLAPPER_ROCK.x, z: CLAPPER_ROCK.z, r: 30 },
  { id: 'descant-ridge', name: 'Descant Ridge', x: DESCANT_RIDGE.x, z: DESCANT_RIDGE.z, r: 38 },
  { id: 'fretstones', name: 'Fretstones', x: DRUMHEAD.fretstones.x, z: DRUMHEAD.fretstones.z, r: 22 },
  { id: 'treble-stair', name: 'Treble Stair', x: REEDCROWN.trebleStair.x, z: REEDCROWN.trebleStair.z, r: 28 },
  { id: 'tremolo-falls', name: 'Tremolo Falls', x: REEDCROWN.tremoloFalls.x, z: REEDCROWN.tremoloFalls.z, r: 30 },
  { id: 'tuning-green', name: 'Tuning Green', x: HUB.center.x, z: HUB.center.z, r: HUB_WALL_RADIUS },
];

export function buildLandmarks(site: Site): void {
  for (const p of PLACES) {
    site.poi('landmark', `place:${p.id}`, p.name, p.x, site.surfaceY(p.x, p.z), p.z, p.r);
  }
  site.poi('arena', 'arena:ledgefall', 'Ledgefall', LEDGEFALL.x, LEDGEFALL.y, LEDGEFALL.z, LEDGEFALL.r, { radius: LEDGEFALL.r, mode: 'ledgefall' });
}

// ---- Free-for-all spawns -------------------------------------------------------------

export const FFA_SPAWN_COUNT = 24;
export const FFA_MIN_SPACING = 60;

/** Where the spawns would ideally be: three rings around the island, as (bearing°, radius). */
const FFA_CANDIDATES: [number, number][] = [
  [28, 128], [98, 128], [148, 128], [200, 128], [285, 128], [330, 128],
  [18, 240], [52, 240], [125, 240], [160, 240], [200, 240], [248, 240], [282, 240], [325, 240],
  [2, 312], [38, 312], [80, 312], [122, 312], [165, 312], [198, 312], [240, 312], [275, 312], [302, 312], [338, 312],
];

export function buildFfaSpawns(site: Site): void {
  const chosen: P2[] = [];
  const safe = (x: number, z: number): boolean => {
    if (!site.isDry(x, z)) return false;
    const y = site.ground(x, z);
    if (y < SEA_LEVEL + 1.6) return false;
    if (site.slope(x, z) > 0.42) return false;
    if (site.nearLava(x, z, 10)) return false;
    // Level footing all round, not a ledge or a pinnacle top.
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      const px = x + Math.cos(a) * 1.6, pz = z + Math.sin(a) * 1.6;
      if (!site.isDry(px, pz) || Math.abs(site.ground(px, pz) - y) > 0.9) return false;
    }
    return !site.blocked(x, y, z, 0.8, 2.2);
  };
  const far = (spacing: number) => (x: number, z: number): boolean => chosen.every((c) => Math.hypot(c.x - x, c.z - z) >= spacing);
  const take = (x: number, z: number): void => {
    chosen.push({ x, z });
    site.spawn(x, site.ground(x, z), z, lookYaw(x, z, REST.x, REST.z), 'ffa');
  };

  for (const [bearing, r] of FFA_CANDIDATES) {
    const a = (bearing * Math.PI) / 180;
    const cx = Math.sin(a) * r, cz = -Math.cos(a) * r;
    const spaced = far(FFA_MIN_SPACING);
    const p = site.search(cx, cz, 26, (x, z) => safe(x, z) && spaced(x, z), 2.5);
    if (p) take(p.x, p.z);
  }
  // Fill any that found no footing from a sweep of the whole island, relaxing the spacing
  // only if the island truly has no room.
  for (const spacing of [FFA_MIN_SPACING, 45, 30, 15, 4]) {
    if (chosen.length >= FFA_SPAWN_COUNT) break;
    const spaced = far(spacing);
    for (let r = 120; r <= 330 && chosen.length < FFA_SPAWN_COUNT; r += 10) {
      const n = Math.round((Math.PI * 2 * r) / 12);
      for (let i = 0; i < n && chosen.length < FFA_SPAWN_COUNT; i++) {
        const a = (i / n) * Math.PI * 2 + r * 0.011;
        const x = Math.sin(a) * r, z = -Math.cos(a) * r;
        if (safe(x, z) && spaced(x, z)) take(x, z);
      }
    }
  }
  // A world with no safe ground at all (never the Isle of Quire): stand them on the green.
  for (let i = chosen.length; i < FFA_SPAWN_COUNT; i++) {
    const a = (i / FFA_SPAWN_COUNT) * Math.PI * 2;
    take(HUB.center.x + Math.cos(a) * 14, HUB.center.z + Math.sin(a) * 14);
  }
}

// ---- Chime-seeds ---------------------------------------------------------------------

/** Notes of the seeds, in the order they are laid: a pentatonic scale over two octaves. */
const SEED_SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21];

const colTop = (c: Collider): number => (c.kind === 'box' ? c.y + c.hy : c.kind === 'cyl' ? c.y + c.h : c.y + c.r);

export function buildChimeSeeds(site: Site): void {
  const data = site.data;
  let index = 0;
  const seed = (x: number, y: number, z: number): void => {
    const i = index++;
    site.poi('chimeSeed', `chime:${i}`, 'Chime-seed', x, y, z, 1.5, { index: i, note: 72 + SEED_SCALE[i % SEED_SCALE.length] });
    data.props.push({ kind: 'bellSmall', x, y: y - 0.3, z, s: 1, sy: 1, yaw: i * 2.399963, tint: (i * 0.381966) % 1 });
  };
  /** A seed hovering at chest height over whatever can be stood on at a point (below `cap`). */
  const over = (x: number, z: number, cap = Infinity, lift = 1.05): void => {
    seed(x, Math.max(site.standY(x, z, cap), site.surfaceY(x, z)) + lift, z);
  };
  const tagged = (tag: string): Collider[] => data.colliders.filter((c) => c.tag === tag);
  const struct = (id: string) => data.structures.find((s) => s.id === id);

  // The Rest: one over each broken stretch of the stair (out past the surviving strip, so it
  // takes a hop), one on each rest platform and one beside the great bell.
  const stair = tagged('stair:rest').filter((c): c is Extract<Collider, { kind: 'box' }> => c.kind === 'box');
  const narrow = stair.filter((c) => c.hz < 1.1);
  for (let i = 1; i < narrow.length; i += 3) {
    const c = narrow[i];
    const o = outward({ x: c.x - REST.x || 1e-6, z: c.z - REST.z });
    seed(c.x + o.x * 1.25, c.y + c.hy + 1.15, c.z + o.z * 1.25);
  }
  const broad = stair.filter((c) => c.hx > 1.2);
  for (let i = 1; i < broad.length; i += 3) seed(broad[i].x, broad[i].y + broad[i].hy + 1.05, broad[i].z);
  const rest = struct('rest');
  if (rest) {
    const o = outward({ x: REST.x - HUB.center.x, z: REST.z - HUB.center.z });
    over(REST.x + o.x * 4.9, REST.z + o.z * 4.9, rest.y + REST.needleHeight + 0.6);
  }

  // The top of the Coda Light.
  const coda = TOWER_SITES[0];
  const codaS = struct(`tower:${coda.id}`);
  over(coda.x + 1.1, coda.z + 0.4, codaS ? codaS.y + coda.h + 2.4 : Infinity);

  // Crowns of the bridges on the Round; the Glasswalk, with one hanging in the broken gap.
  for (const b of RIVER_BRIDGES) {
    if (!b.id.startsWith('round')) continue;
    const s = struct(`bridge:${b.id}`);
    over(s ? s.x : b.x, s ? s.z : b.z);
  }
  for (const b of GLASSWALK_BRIDGES) {
    const s = struct(`bridge:${b.id}`);
    const x = s ? s.x : b.x, z = s ? s.z : b.z;
    if (b.broken) seed(x, site.standY(x + b.ax * 3.4, z + b.az * 3.4, Infinity) + 1.5, z);
    else over(x, z);
  }

  // Stepping stones through the fen.
  const stones = tagged('steppingStone');
  for (const f of [0.22, 0.5, 0.78]) {
    const c = stones[Math.floor(stones.length * f)];
    if (c) seed(c.x, colTop(c) + 1.05, c.z);
  }

  // The Tines: both stack tops and the middle of the causeway (wet feet at high tide).
  over(TINES.a.x, TINES.a.z);
  over(TINES.b.x, TINES.b.z);
  over((TINES.causewayFrom.x + TINES.a.x) / 2, (TINES.causewayFrom.z + TINES.a.z) / 2, Infinity, 1.25);

  // The lintels of the Knuckles' arches.
  for (const c of tagged('arch')) seed(c.x, colTop(c) + 1.05, c.z);

  // Treble Stair: half way up, and under the bell at its head.
  const treble = tagged('stair:treble');
  if (treble.length) {
    const mid = treble[Math.floor(treble.length / 2)], last = treble[treble.length - 1];
    seed(mid.x, colTop(mid) + 1.05, mid.z);
    seed(last.x, colTop(last) + 1.05, last.z);
  }

  // Half-Cast Quarry: the highest scaffold floor and the crown of the largest bell.
  const floors = tagged('scaffold');
  if (floors.length) {
    const c = floors.reduce((a, b) => (colTop(b) > colTop(a) ? b : a));
    seed(c.x, colTop(c) + 1.05, c.z);
  }
  const bigBell = tagged('bell:quarry:0');
  if (bigBell.length) {
    const c = bigBell.reduce((a, b) => (colTop(b) > colTop(a) ? b : a));
    seed(c.x, colTop(c) + 0.9, c.z);
  }

  // Two in the Bellows' updraft: ride the wind to reach them.
  const bg = site.ground(BELLOWS.x, BELLOWS.z);
  seed(BELLOWS.x, bg + 13, BELLOWS.z);
  seed(BELLOWS.x, bg + 31, BELLOWS.z);

  // Tuning Green: the end of the pier and the top of the boundary wall.
  const pier = tagged('pier').filter((c) => Math.hypot(c.x - HUB.pierStart.x, c.z - HUB.pierStart.z) < 70);
  if (pier.length) {
    const c = pier.reduce((a, b) => (Math.hypot(b.x - HUB.center.x, b.z - HUB.center.z) > Math.hypot(a.x - HUB.center.x, a.z - HUB.center.z) ? b : a));
    seed(c.x, colTop(c) + 1.05, c.z);
  }
  const wall = tagged('wall');
  if (wall.length) {
    const c = wall[Math.floor(wall.length / 2)];
    seed(c.x, colTop(c) + 1.05, c.z);
  }

  // High and far places.
  over(DRUMHEAD.mesa.x - 12, DRUMHEAD.mesa.z + 9);
  const ridge = outward(DESCANT_RIDGE);
  over(DESCANT_RIDGE.x - ridge.z * 9, DESCANT_RIDGE.z + ridge.x * 9);
  over(CLAPPER_ROCK.x, CLAPPER_ROCK.z);
  const fret = tagged('echo:0');
  if (fret.length) seed(fret[0].x, colTop(fret[0]) + 0.9, fret[0].z);
  over(HUSH_GROVE.x, HUSH_GROVE.z);
  const wreck = struct('lowing-cove:wreck');
  if (wreck) seed(wreck.x, wreck.y + 3.1, wreck.z);
  // Under the lake, waiting for the day it drains.
  seed(REST.sunken.x - 3.2, SUNKEN_FLOOR + 1.2, REST.sunken.z + 1.4);
  over(REEDCROWN.tremoloFalls.x, REEDCROWN.tremoloFalls.z, Infinity, 1.3);
  // Above the middle vent of the Chorus: time the flare.
  const v = KILN.vents[Math.floor(KILN.vents.length / 2)];
  seed(v.x, site.ground(v.x, v.z) + 6.5, v.z);
}
