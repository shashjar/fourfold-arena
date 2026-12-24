// A stand-in world for developing and testing structure placement before (and independently
// of) real terrain generation. It follows the hand-authored layout loosely: a crater lake
// with the central islet, a rim, rivers in shallow channels, the terrace pools, the lava
// rift, a few mesas and sea stacks. It is NOT used by the game.

import { fbm2, makeRng, smoothstep, type Rng } from '../../core/math';
import {
  FLUID_LAKE, FLUID_SEA, FluidKind, LAKE_LEVEL, Region, SEA_LEVEL, Surface, WORLD_SIZE,
  type FluidBody, type WorldData,
} from '../api';
import { WorldQuery } from '../query';
import {
  BELLOWS, DRUMHEAD, FEN, HUB, HUSH_GROVE, ISLAND_RADIUS, KILN, LAKE_BED, LAKE_RADIUS, REEDCROWN, REST,
  RIM_HEIGHT, RIM_RADIUS, RIVERS, TERRACE_POOLS, TINES, type P2,
} from './layout';
import { getPads, placeStructures } from './structures';

export type FakeStyle = 'flat' | 'island';

const distToPolyline = (x: number, z: number, pts: P2[]): number => {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const l2 = dx * dx + dz * dz || 1;
    let t = ((x - a.x) * dx + (z - a.z) * dz) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
    if (d < best) best = d;
  }
  return best;
};

const bearingOf = (x: number, z: number): number => {
  let b = (Math.atan2(x, -z) * 180) / Math.PI;
  if (b < 0) b += 360;
  return b;
};

/**
 * Build a fake world (terrain + fluids only; no structures yet).
 * 'flat' is a featureless dry plain at the hub height; 'island' imitates the layout.
 */
export function makeFakeTerrain(style: FakeStyle = 'island', seed = 1, res = 401): WorldData {
  const size = WORLD_SIZE;
  const cell = size / (res - 1);
  const n = res * res;
  const heights = new Float32Array(n);
  const surface = new Uint8Array(n);
  const region = new Uint8Array(n);
  const fluidLevel = new Float32Array(n);
  const fluidBody = new Uint8Array(n);
  const body = (id: number, kind: FluidKind, name: string, flat: boolean): FluidBody => ({ id, kind, name, offset: 0, flat, flowX: 0, flowZ: 0 });
  const fluidBodies: FluidBody[] = [
    body(FLUID_SEA, FluidKind.Water, 'Sea', true),
    body(FLUID_LAKE, FluidKind.Water, 'The Bowl', true),
    body(3, FluidKind.Water, 'Strings', false),
    body(4, FluidKind.Water, 'Scale Terraces', true),
    body(5, FluidKind.Lava, 'The Rift', true),
    body(6, FluidKind.Water, 'Sighing Fen', true),
  ];

  for (let iz = 0; iz < res; iz++) {
    for (let ix = 0; ix < res; ix++) {
      const i = iz * res + ix;
      const x = -size / 2 + ix * cell, z = -size / 2 + iz * cell;
      if (style === 'flat') {
        heights[i] = HUB.height;
        surface[i] = Surface.Grass;
        region[i] = Region.Green;
        continue;
      }
      const r = Math.hypot(x, z);
      const brg = bearingOf(x, z);
      const nz = fbm2(x * 0.012, z * 0.012, 4, 2, 0.5, seed);
      const coast = ISLAND_RADIUS + nz * 14;

      // Radial profile.
      let h: number;
      if (r < LAKE_RADIUS) {
        h = LAKE_BED + 9 + (LAKE_LEVEL + 0.6 - (LAKE_BED + 9)) * smoothstep(LAKE_RADIUS - 26, LAKE_RADIUS, r);
        h -= 9 * (1 - smoothstep(18, 44, r)); // central pit
      } else if (r < RIM_RADIUS) {
        const t = (r - LAKE_RADIUS) / (RIM_RADIUS - LAKE_RADIUS);
        h = LAKE_LEVEL + 0.6 + 3.2 * smoothstep(0, 0.35, t) + (RIM_HEIGHT - LAKE_LEVEL - 3.8) * smoothstep(0.5, 1, t);
      } else {
        h = 3 + (RIM_HEIGHT - 3) * (1 - smoothstep(RIM_RADIUS, coast - 12, r));
      }
      if (r > coast - 14) h = Math.min(h, 3 - 14 * smoothstep(coast - 14, coast + 26, r));
      h += nz * 1.6 * smoothstep(LAKE_RADIUS + 4, LAKE_RADIUS + 30, r);

      let reg: Region = r < LAKE_RADIUS + 8 ? Region.Bowl : r > coast - 22 ? Region.Coast
        : (brg > 318 || brg <= 42) ? Region.Reedcrown : brg <= 132 ? Region.Kiln : brg <= 222 ? Region.Terraces : Region.Drumhead;
      let surf: Surface = h < 2 ? Surface.Sand : reg === Region.Kiln ? Surface.Basalt : reg === Region.Drumhead ? Surface.Dirt : Surface.Grass;

      // Central islet.
      const ri = Math.hypot(x - REST.x, z - REST.z);
      if (ri < REST.isletRadius + 8) {
        h = Math.max(h, h + (REST.isletTop - h) * (1 - smoothstep(REST.isletRadius - 3, REST.isletRadius + 8, ri)));
        surf = Surface.Basalt;
      }

      // Drumhead mesas, quarry and the hush grove shelf.
      const mesaTop = (cx: number, cz: number, rx: number, rzz: number, rot: number, top: number): void => {
        const dx = x - cx, dz = z - cz;
        const c = Math.cos(rot), s = Math.sin(rot);
        const u = (dx * c + dz * s) / rx, v = (-dx * s + dz * c) / rzz;
        const d = Math.hypot(u, v);
        if (d < 1.25) { h = Math.max(h, h + (top - h) * (1 - smoothstep(0.86, 1.2, d))); surf = Surface.Rock; }
      };
      mesaTop(DRUMHEAD.mesa.x, DRUMHEAD.mesa.z, DRUMHEAD.mesa.r, DRUMHEAD.mesa.r, 0, DRUMHEAD.mesa.top);
      for (const m of DRUMHEAD.mesas) mesaTop(m.x, m.z, m.rx, m.rz, m.rot, m.top);
      const dq = Math.hypot(x - DRUMHEAD.quarry.x, z - DRUMHEAD.quarry.z);
      if (dq < DRUMHEAD.quarry.r + 8) h += (DRUMHEAD.quarry.floor - h) * (1 - smoothstep(DRUMHEAD.quarry.r - 3, DRUMHEAD.quarry.r + 8, dq));
      const dg = Math.hypot(x - HUSH_GROVE.x, z - HUSH_GROVE.z);
      if (dg < HUSH_GROVE.r) h += (HUSH_GROVE.height - h) * (1 - smoothstep(HUSH_GROVE.r * 0.5, HUSH_GROVE.r, dg));

      // Reedcrown: the Voice spire and a rough summit.
      const dv = Math.hypot(x - REEDCROWN.voiceSpire.x, z - REEDCROWN.voiceSpire.z);
      if (dv < REEDCROWN.voiceSpire.r + 7) h = Math.max(h, h + (REEDCROWN.voiceSpire.top - h) * (1 - smoothstep(REEDCROWN.voiceSpire.r, REEDCROWN.voiceSpire.r + 7, dv)));
      const ds = Math.hypot(x - REEDCROWN.summit.x, z - REEDCROWN.summit.z);
      if (ds < 60) h = Math.max(h, h + (REEDCROWN.summit.height - h) * Math.pow(1 - smoothstep(0, 60, ds), 2));

      // The Bellows gorge (radial).
      {
        const ax = BELLOWS.x / Math.hypot(BELLOWS.x, BELLOWS.z), az = BELLOWS.z / Math.hypot(BELLOWS.x, BELLOWS.z);
        const dx = x - BELLOWS.x, dz = z - BELLOWS.z;
        const along = dx * ax + dz * az, across = Math.abs(-dx * az + dz * ax);
        if (Math.abs(along) < BELLOWS.gorgeLength / 2 + 6 && across < BELLOWS.gorgeWidth / 2 + 6) {
          const k = (1 - smoothstep(BELLOWS.gorgeWidth / 2, BELLOWS.gorgeWidth / 2 + 6, across)) * (1 - smoothstep(BELLOWS.gorgeLength / 2, BELLOWS.gorgeLength / 2 + 6, Math.abs(along)));
          h += (Math.min(h, BELLOWS.floor) - h) * k;
        }
      }

      // The Sighing Fen and the Tines.
      const df = Math.hypot(x - FEN.x, z - FEN.z);
      if (df < FEN.r) { h += (FEN.height - h) * (1 - smoothstep(FEN.r * 0.6, FEN.r, df)); surf = Surface.Mud; }
      for (const t of [TINES.a, TINES.b]) {
        const dt = Math.hypot(x - t.x, z - t.z);
        if (dt < t.r + 5) { h = Math.max(h, h + (t.top - h) * (1 - smoothstep(t.r - 1, t.r + 5, dt))); surf = Surface.Rock; }
      }

      // Rivers: a shallow channel with water 0.9 m below the banks.
      let fb = 0, fl = 0;
      for (const rv of RIVERS) {
        if (r < LAKE_RADIUS - 6 || r > coast) continue;
        const d = distToPolyline(x, z, rv.points);
        const half = rv.width / 2;
        if (d < half + 3.5) {
          const bank = h;
          h = bank - (0.9 + rv.depth) * (1 - smoothstep(half - 1, half + 3.5, d));
          if (d < half + 1.2 && bank - 0.9 > h) { fb = 3; fl = bank - 0.9; }
        }
      }
      // Terrace pools carve a stepped valley south of the lake.
      for (const p of TERRACE_POOLS) {
        const dx = Math.abs(x - p.x), dz = Math.abs(z - p.z);
        if (dz <= 13.25) {
          const valley = p.level + 1.2 + Math.max(0, dx - p.halfWidth) * 0.42;
          if (valley < h) { h = valley; reg = Region.Terraces; }
          if (dx < p.halfWidth && dz < p.halfLength) { h = Math.min(h, p.level - 1.3); fb = 4; fl = p.level; }
        }
      }
      // Lava rift and the Crucible.
      const dr = distToPolyline(x, z, KILN.rift);
      if (dr < KILN.riftWidth / 2 + 2) {
        const bank = h;
        h = bank - (KILN.riftDepth + 2) * (1 - smoothstep(KILN.riftWidth / 2 - 0.5, KILN.riftWidth / 2 + 2, dr));
        if (dr < KILN.riftWidth / 2 + 0.6) { fb = 5; fl = bank - KILN.riftDepth; }
        surf = Surface.Obsidian;
      }
      const dc = Math.hypot(x - KILN.crucible.x, z - KILN.crucible.z);
      if (dc < KILN.crucible.r + 2 && dc > KILN.crucible.isletR) {
        const bank = h;
        h = bank - 5 * (1 - smoothstep(KILN.crucible.r - 1, KILN.crucible.r + 2, dc)) * smoothstep(KILN.crucible.isletR, KILN.crucible.isletR + 2, dc);
        if (dc < KILN.crucible.r + 0.5 && dc > KILN.crucible.isletR + 0.8) { fb = 5; fl = bank - 3; }
      }

      // Standing water.
      if (fb === 0) {
        if (r < LAKE_RADIUS + 14 && h < LAKE_LEVEL) { fb = FLUID_LAKE; fl = LAKE_LEVEL; }
        else if (r > RIM_RADIUS && h < SEA_LEVEL) { fb = FLUID_SEA; fl = SEA_LEVEL; }
        else if (df < FEN.r * 0.85 && fbm2(x * 0.05, z * 0.05, 3, 2, 0.5, seed + 9) > 0.08) { fb = 6; fl = FEN.height + 0.25; h = Math.min(h, FEN.height - 0.2); }
      }
      if (Math.hypot(x - HUB.center.x, z - HUB.center.z) < HUB.radius) reg = Region.Green;
      if (r > coast + 4) reg = Region.Sea;

      heights[i] = h;
      surface[i] = surf;
      region[i] = reg;
      fluidBody[i] = fb;
      fluidLevel[i] = fl;
    }
  }

  const data: WorldData = {
    seed, size, res, cell, heights, surface, region, fluidLevel, fluidBody, fluidBodies,
    colliders: [], structures: [], props: [], pois: [], spawns: [], winds: [], waterfalls: [], maxHeight: 0,
  };

  // Flatten the pads the structures ask for, the way terrain generation will.
  if (style === 'island') {
    const q0 = new WorldQuery(data);
    for (const pad of getPads()) {
      const target = pad.height ?? q0.heightAt(pad.x, pad.z);
      const reach = pad.r + pad.blend;
      const i0 = Math.max(0, Math.floor((pad.x - reach + size / 2) / cell)), i1 = Math.min(res - 1, Math.ceil((pad.x + reach + size / 2) / cell));
      const j0 = Math.max(0, Math.floor((pad.z - reach + size / 2) / cell)), j1 = Math.min(res - 1, Math.ceil((pad.z + reach + size / 2) / cell));
      for (let iz = j0; iz <= j1; iz++) {
        for (let ix = i0; ix <= i1; ix++) {
          const x = -size / 2 + ix * cell, z = -size / 2 + iz * cell;
          const d = Math.hypot(x - pad.x, z - pad.z);
          if (d > reach) continue;
          const k = pad.blend > 0 ? 1 - smoothstep(pad.r, reach, d) : 1;
          const i = iz * res + ix;
          heights[i] += (target - heights[i]) * k;
          if (d <= pad.r) {
            if (pad.surface !== undefined) surface[i] = pad.surface;
            if (pad.region !== undefined) region[i] = pad.region;
          }
        }
      }
    }
  }

  let max = -Infinity;
  for (let i = 0; i < n; i++) if (heights[i] > max) max = heights[i];
  data.maxHeight = max;
  return data;
}

/** A fake world with every structure placed on it. */
export function makeFakeWorld(style: FakeStyle = 'island', seed = 1, res = 401): { data: WorldData; q: WorldQuery; rng: Rng } {
  const data = makeFakeTerrain(style, seed, res);
  const q = new WorldQuery(data);
  const rng = makeRng(seed).fork(77);
  placeStructures(data, q, rng);
  // Named-place lookups read the POIs at construction time, so hand back a fresh query.
  return { data, q: new WorldQuery(data), rng };
}
