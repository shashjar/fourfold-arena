// Where every built thing on the Isle of Quire stands. Pure functions of the hand-authored
// layout (no terrain, no randomness), shared by `getPads()` — which runs before the terrain
// is finished — and by the placement code, which then reads real ground heights.

import { LAKE_LEVEL, Region } from '../api';
import {
  BELLOWS, CLAPPER_ROCK, COAST_PATH_RADIUS, CODA_POINT, DESCANT_RIDGE, DRUMHEAD, FEN, HUB, HUSH_GROVE, KILN,
  LAKE_DRAIN, LOWING_COVE, polar, REEDCROWN, REST, RIVERS, ROUND_RADIUS, TERRACE_POOLS, TINES, VOICES,
  type P2, type RiverSpec,
} from './layout';
import type { Mat } from './kit';
import { KNUCKLES_LINE } from './terrain';
import type { Pad } from './structures';

const len = (x: number, z: number): number => Math.hypot(x, z) || 1;

/** World yaw of the prevailing wind: wind-socks and pennants all stream this way. */
export const WIND_YAW = Math.atan2(1, 0.35);

// ---- Tuning Green -----------------------------------------------------------

/** Unit vector from the hub centre toward the lake (and the Rest). */
export const HUB_LAKEWARD: P2 = (() => {
  const l = len(HUB.center.x, HUB.center.z);
  return { x: -HUB.center.x / l, z: -HUB.center.z / l };
})();
/** Radius of the boundary wall around the green. */
export const HUB_WALL_RADIUS = HUB.radius + 4;
/** Half-angle of the wall's opening onto the lake, radians. */
export const HUB_LAKE_GAP = 0.44;
/**
 * Angles (measured at the hub centre from the lakeward direction) at which the Round passes
 * through the boundary wall: ±this value.
 */
export const HUB_GATE_ANGLE = (() => {
  const d = len(HUB.center.x, HUB.center.z);
  const c = (d * d + HUB_WALL_RADIUS * HUB_WALL_RADIUS - ROUND_RADIUS * ROUND_RADIUS) / (2 * d * HUB_WALL_RADIUS);
  return Math.acos(Math.max(-1, Math.min(1, c)));
})();

/** Point in the hub's own frame: `along` metres toward the lake, `across` metres to the right of that (seen from above). */
export const hubPoint = (along: number, across: number): P2 => ({
  x: HUB.center.x + HUB_LAKEWARD.x * along - HUB_LAKEWARD.z * across,
  z: HUB.center.z + HUB_LAKEWARD.z * along + HUB_LAKEWARD.x * across,
});
/** Point at `angle` (radians from lakeward, positive toward the right) and `radius` from the hub centre. */
export const hubPolar = (angle: number, radius: number): P2 => hubPoint(Math.cos(angle) * radius, Math.sin(angle) * radius);

// ---- Towers ------------------------------------------------------------------

export interface TowerSite {
  id: string;
  name: string;
  x: number; z: number;
  /** Base radius and wall height. */
  r: number; h: number;
  top: 'dome' | 'belfry' | 'open';
  cloth: Mat[];
  /** The door faces this point. */
  face: P2;
}

const STRIPES: Mat[][] = [
  ['clothRed', 'clothWhite', 'clothRed', 'clothGold'],
  ['clothBlue', 'clothWhite', 'clothBlue', 'clothWhite'],
  ['clothGold', 'clothRed', 'clothGold', 'clothWhite'],
  ['clothWhite', 'clothBlue', 'clothGold', 'clothBlue'],
];

export const TOWER_SITES: TowerSite[] = [
  { id: 'coda', name: 'Coda Light', ...CODA_POINT, r: 3.5, h: 24, top: 'open', cloth: STRIPES[0], face: { x: 0, z: 0 } },
  { id: 'descant', name: 'Descant Watch', ...DESCANT_RIDGE, r: 2.6, h: 10.5, top: 'belfry', cloth: STRIPES[3], face: { x: 0, z: 0 } },
  { id: 'clapper', name: 'Clapper Watch', ...polar(314, 300), r: 2.5, h: 9, top: 'dome', cloth: STRIPES[2], face: CLAPPER_ROCK },
  { id: 'mesa', name: 'Drumhead Lookout', x: DRUMHEAD.mesa.x + 13, z: DRUMHEAD.mesa.z - 6, r: 2.7, h: 11, top: 'belfry', cloth: STRIPES[2], face: { x: 0, z: 0 } },
  { id: 'scale', name: 'Scale Watch', ...polar(164, 208), r: 2.4, h: 8.5, top: 'dome', cloth: STRIPES[1], face: { x: 0, z: 230 } },
  { id: 'kiln', name: 'Ember Watch', ...polar(112, 212), r: 2.6, h: 9.5, top: 'dome', cloth: STRIPES[0], face: { x: KILN.crucible.x, z: KILN.crucible.z } },
  { id: 'cove', name: 'Lowing Watch', ...polar(240, 298), r: 2.3, h: 8, top: 'dome', cloth: STRIPES[1], face: LOWING_COVE },
  { id: 'knuckle', name: 'Knuckle Watch', ...polar(306, 192), r: 2.5, h: 10, top: 'belfry', cloth: STRIPES[3], face: { x: 0, z: 0 } },
  { id: 'string', name: 'String Watch', ...polar(54, 198), r: 2.4, h: 9, top: 'dome', cloth: STRIPES[3], face: { x: BELLOWS.x, z: BELLOWS.z } },
  { id: 'tines', name: 'Tines Light', ...polar(157, 322), r: 2.6, h: 11.5, top: 'belfry', cloth: STRIPES[1], face: { x: TINES.a.x, z: TINES.a.z } },
  { id: 'fen', name: 'Fen Watch', ...polar(128, 205), r: 2.3, h: 8, top: 'dome', cloth: STRIPES[2], face: { x: FEN.x, z: FEN.z } },
];

/** The two gate towers of the green, flanking its opening onto the lake. */
export const HUB_TOWERS: TowerSite[] = [
  { id: 'hub-east', name: 'Morning Tower', ...hubPolar(HUB_LAKE_GAP + 0.06, HUB_WALL_RADIUS), r: 2.8, h: 11.5, top: 'belfry', cloth: STRIPES[0], face: HUB.center },
  { id: 'hub-west', name: 'Evening Tower', ...hubPolar(-HUB_LAKE_GAP - 0.06, HUB_WALL_RADIUS), r: 2.5, h: 8.5, top: 'dome', cloth: STRIPES[1], face: HUB.center },
];

// ---- Waystones ---------------------------------------------------------------

/** Twelve waystones: seven beside the Round, five beside the coastal loop. */
export const WAYSTONE_SITES: P2[] = [
  ...[30, 100, 140, 196, 275, 300, 335].map((b) => polar(b, ROUND_RADIUS + 5)),
  ...[25, 115, 200, 240, 330].map((b) => polar(b, COAST_PATH_RADIUS - 5)),
];

// ---- Bridges -----------------------------------------------------------------

export interface BridgePlan {
  id: string;
  name: string;
  /** Centre of the span. */
  x: number; z: number;
  /** Unit vector along the deck (the direction of the path). */
  ax: number; az: number;
  /** Half the deck length. */
  half: number;
  /** Width of the water the bridge is expected to cross, measured along the deck. */
  water: number;
  width: number;
}

/** Point where a river's centre-line crosses the circle of radius R around the island centre. */
export const riverCrossing = (river: RiverSpec, R: number): { x: number; z: number; dx: number; dz: number } | null => {
  const p = river.points;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i], b = p[i + 1];
    const ra = Math.hypot(a.x, a.z), rb = Math.hypot(b.x, b.z);
    if ((ra - R) * (rb - R) > 0 || ra === rb) continue;
    // Solve |a + t (b - a)| = R on the segment by bisection (radius is monotonic here).
    let lo = 0, hi = 1;
    for (let k = 0; k < 40; k++) {
      const t = (lo + hi) / 2;
      const r = Math.hypot(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t);
      if ((r - R) * (ra - R) > 0) lo = t; else hi = t;
    }
    const t = (lo + hi) / 2;
    const l = len(b.x - a.x, b.z - a.z);
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, dx: (b.x - a.x) / l, dz: (b.z - a.z) / l };
  }
  return null;
};

const planRiverBridge = (river: RiverSpec, R: number, kind: 'round' | 'coast'): BridgePlan | null => {
  const c = riverCrossing(river, R);
  if (!c) return null;
  const r = len(c.x, c.z);
  // The path runs along the circle: its tangent is the deck direction.
  const ax = -c.z / r, az = c.x / r;
  let x = c.x, z = c.z;
  // How much water the deck has to clear: the channel, widened where the river crosses obliquely.
  const cross = Math.abs(c.dx * az - c.dz * ax);
  let water = river.width / Math.max(0.5, cross);
  // The south String widens into the terrace pools: span the whole pool where the path meets one.
  for (const p of TERRACE_POOLS) {
    if (Math.abs(z - p.z) <= p.halfLength + 1 && Math.abs(x - p.x) <= p.halfWidth + 4) {
      const shift = (p.x - x) * ax + (p.z - z) * az;
      x += ax * shift; z += az * shift;
      water = p.halfWidth * 2 / Math.max(0.6, Math.abs(ax));
    }
  }
  const half = water / 2 + (water > 20 ? 5 : 4.5);
  return {
    id: `${kind}-${river.id}`,
    name: `${river.name} ${kind === 'round' ? 'Bridge' : 'Crossing'}`,
    x, z, ax, az, half, water, width: kind === 'round' ? 3.8 : 3.4,
  };
};

export const RIVER_BRIDGES: BridgePlan[] = [
  ...RIVERS.map((r) => planRiverBridge(r, ROUND_RADIUS, 'round')),
  ...RIVERS.map((r) => planRiverBridge(r, COAST_PATH_RADIUS, 'coast')),
].filter((b): b is BridgePlan => b !== null);

/** Centre and direction of the rift at a given z (interpolated along its centre-line). */
export const riftAt = (z: number): { x: number; z: number; dx: number; dz: number } => {
  const p = KILN.rift;
  let i = 0;
  while (i < p.length - 2 && z > p[i + 1].z) i++;
  const a = p[i], b = p[i + 1];
  const t = (z - a.z) / (b.z - a.z || 1);
  const l = len(b.x - a.x, b.z - a.z);
  return { x: a.x + (b.x - a.x) * t, z, dx: (b.x - a.x) / l, dz: (b.z - a.z) / l };
};

/** The three obsidian bridges of the Glasswalk. The middle one is broken. */
export const GLASSWALK_BRIDGES: (BridgePlan & { broken: boolean })[] = KILN.glasswalk.map((z, i) => {
  const c = riftAt(z);
  // Deck runs across the rift: perpendicular to its direction, pointing east.
  let ax = c.dz, az = -c.dx;
  if (ax < 0) { ax = -ax; az = -az; }
  return {
    id: `glasswalk-${i}`, name: 'Glasswalk', x: c.x, z: c.z, ax, az,
    half: KILN.riftWidth / 2 + 4.5, water: KILN.riftWidth, width: 3, broken: i === 1,
  };
});

// ---- Camps ---------------------------------------------------------------------

export interface CampSite { group: string; name: string; x: number; z: number; look: P2; cloth: Mat; region: Region }

export const CAMP_SITES: CampSite[] = [
  { group: 'reedcrown', name: 'Reedcrown Camp', ...polar(-13, 205), look: REEDCROWN.summit, cloth: 'clothWhite', region: Region.Reedcrown },
  { group: 'kiln', name: 'Kiln Camp', ...polar(84, 198), look: { x: KILN.crucible.x, z: KILN.crucible.z }, cloth: 'clothRed', region: Region.Kiln },
  { group: 'terraces', name: 'Terrace Camp', x: 41, z: 208, look: { x: 0, z: 300 }, cloth: 'clothBlue', region: Region.Terraces },
  // On top of Drumhead Mesa, clear of the ramp that winds up its flank and of the lookout.
  { group: 'drumhead', name: 'Drumhead Camp', x: DRUMHEAD.mesa.x - 3, z: DRUMHEAD.mesa.z + 3, look: { x: 0, z: 0 }, cloth: 'clothGold', region: Region.Drumhead },
];

// ---- Other fixed sites ---------------------------------------------------------------

/** Floor of the sunken chamber: just above the drained lake level. */
export const SUNKEN_FLOOR = LAKE_LEVEL - LAKE_DRAIN + 0.8;

/** Unit vector pointing from the island centre out through a point. */
export const outward = (p: P2): P2 => {
  const l = len(p.x, p.z);
  return { x: p.x / l, z: p.z / l };
};

/** The row of seven Fretstones: they stand along a radius, closing up like frets. */
export const FRETSTONE_SITES: P2[] = (() => {
  const o = outward(DRUMHEAD.fretstones);
  const out: P2[] = [];
  let d = -10.5;
  let gap = 4.6;
  for (let i = 0; i < 7; i++) {
    out.push({ x: DRUMHEAD.fretstones.x + o.x * d, z: DRUMHEAD.fretstones.z + o.z * d });
    d += gap;
    gap *= 0.89;
  }
  return out;
})();

/** Three natural arches in the Knuckles. */
/**
 * Three natural stone arches bridging the canyon that splits the Knuckles: a point on the
 * canyon's centre-line and the unit direction across it.
 */
export const KNUCKLE_ARCHES: { x: number; z: number; ax: number; az: number; width: number; hump: number }[] =
  ([[7, 5.4, 1.5], [15, 6.6, 2.2], [23, 4.8, 1.2]] as [number, number, number][]).map(([i, width, hump]) => {
    const p = KNUCKLES_LINE[i], a = KNUCKLES_LINE[i - 1], b = KNUCKLES_LINE[i + 1];
    const l = len(b.x - a.x, b.z - a.z) || 1;
    return { x: p.x, z: p.z, ax: -(b.z - a.z) / l, az: (b.x - a.x) / l, width, hump };
  });

/** The five unfinished bells of the Half-Cast Quarry: offset from the quarry centre, size, tilt and pitch. */
export const QUARRY_BELLS: { dx: number; dz: number; d: number; tilt: number; lean: number; sink: number; note: number }[] = [
  { dx: -2, dz: -1, d: 7.4, tilt: 0.34, lean: 0.6, sink: 0.42, note: 36 },
  { dx: 12, dz: 6, d: 5.6, tilt: 1.2, lean: 2.4, sink: 0.3, note: 41 },
  { dx: -13, dz: 8, d: 5.0, tilt: 0.55, lean: 4.1, sink: 0.5, note: 43 },
  { dx: 6, dz: -13, d: 6.2, tilt: 0.2, lean: 5.2, sink: 0.55, note: 46 },
  { dx: -10, dz: -12, d: 4.4, tilt: 1.45, lean: 1.3, sink: 0.25, note: 50 },
];

// ---- Pads -----------------------------------------------------------------------

/** Every flattened patch of terrain the structures need. */
export const planPads = (): Pad[] => {
  const pads: Pad[] = [];
  // The Rest and the sunken chamber.
  pads.push({ x: REST.x, z: REST.z, r: 14, blend: 3.5, height: REST.isletTop, region: Region.Bowl });
  pads.push({ x: REST.sunken.x, z: REST.sunken.z, r: REST.sunken.r + 1.5, blend: 7, height: SUNKEN_FLOOR, region: Region.Bowl });
  // Tuning Green.
  pads.push({ x: HUB.center.x, z: HUB.center.z, r: HUB_WALL_RADIUS + 2, blend: 10, height: HUB.height, region: Region.Green });
  // The four Voices.
  pads.push({ x: VOICES.air.x, z: VOICES.air.z, r: REEDCROWN.voiceSpire.r - 0.5, blend: 1.5, height: REEDCROWN.voiceSpire.top });
  pads.push({ x: VOICES.fire.x, z: VOICES.fire.z, r: KILN.crucible.isletR - 1, blend: 1.5 });
  pads.push({ x: VOICES.water.x, z: VOICES.water.z, r: 7.5, blend: 6 });
  pads.push({ x: VOICES.earth.x, z: VOICES.earth.z, r: 7.5, blend: 6 });
  // Bridgeheads.
  for (const b of [...RIVER_BRIDGES, ...GLASSWALK_BRIDGES]) {
    for (const s of [-1, 1]) {
      pads.push({ x: b.x + b.ax * s * (b.half + 2.5), z: b.z + b.az * s * (b.half + 2.5), r: 2.6, blend: 3.5 });
    }
  }
  // Towers and waystones.
  for (const t of TOWER_SITES) pads.push({ x: t.x, z: t.z, r: t.r + (t.top === 'open' ? 5 : 2.6), blend: 4.5 });
  for (const w of WAYSTONE_SITES) pads.push({ x: w.x, z: w.z, r: 2, blend: 2.5 });
  // Quarry floor, fretstones, grove, camps, vents.
  pads.push({ x: DRUMHEAD.quarry.x, z: DRUMHEAD.quarry.z, r: DRUMHEAD.quarry.r - 6, blend: 6, height: DRUMHEAD.quarry.floor });
  pads.push({ x: DRUMHEAD.fretstones.x, z: DRUMHEAD.fretstones.z, r: 13, blend: 6 });
  pads.push({ x: HUSH_GROVE.x, z: HUSH_GROVE.z, r: 10, blend: 7 });
  for (const c of CAMP_SITES) pads.push({ x: c.x, z: c.z, r: 7, blend: 5 });
  for (const v of KILN.vents) pads.push({ x: v.x, z: v.z, r: 3, blend: 2.5 });
  return pads;
};
