// World generation entry point for the Isle of Quire.
//
// Order: island base → caldera and lake → region shaping → rivers, pools, rift,
// pits → structure pads → paths → fluids → surfaces and regions → props → winds
// and waterfalls → structures → maxHeight.
//
// The layout (layout.ts) never moves; the seed only varies detail noise and
// prop scatter. Pure data: no three.js.

import { lerp, makeRng } from '../../core/math';
import { CELL_SIZE, HEIGHT_RES, WORLD_SIZE, type Collider, type Prop, type WindVolume, type WorldData } from '../api';
import { WorldQuery } from '../query';
import { BELLOWS, DESCANT_RIDGE, HUB } from './layout';
import { getPads, placeStructures } from './structures';
import { F_NOPROP, F_PAD, NS, makeCtx, ringAt, sampleField, sstep, type GenCtx } from './gen-util';
import { RIFT_LAVA_LEVEL, RIFT_LINE, buildRings, carvePits, despike, forDisc, shapeIsland } from './terrain';
import { buildPools, carveRivers, markFluids, registerPitFluids } from './fluids';
import { applyPaths, rasterisePathClearance } from './paths';
import { classify } from './gen-surface';
import { scatterProps } from './props';

export { getPathNetwork, type PathSpec } from './paths';
export { PROP_BASE } from './props';
export { getRiverCourses, SEA_MARK_HEIGHT } from './fluids';

/** Flatten the terrain for the structures' pads. */
function applyPads(ctx: GenCtx): void {
  const H = ctx.h, F = ctx.flags;
  for (const pad of getPads()) {
    const target = pad.height ?? sampleField(H, pad.x, pad.z);
    const blend = Math.max(0, pad.blend);
    forDisc(pad.x, pad.z, pad.r + blend, (i, d) => {
      const w = d <= pad.r ? 1 : 1 - sstep(pad.r, pad.r + blend, d);
      H[i] = lerp(H[i], target, w);
      if (d <= pad.r + 0.5) {
        // Only pads with a prescribed height are fixed: a path may still grade through the others.
        if (pad.height !== undefined) F[i] |= F_PAD;
        if (pad.clearProps !== false) F[i] |= F_NOPROP;
        if (pad.surface !== undefined) ctx.padSurface[i] = pad.surface;
        if (pad.region !== undefined) ctx.padRegion[i] = pad.region;
      }
    });
  }
}

function windVolumes(ctx: GenCtx): WindVolume[] {
  const H = ctx.h;
  const winds: WindVolume[] = [];
  const u = BELLOWS.updraft;
  winds.push({ id: 'bellows', x: BELLOWS.x, y: BELLOWS.floor, z: BELLOWS.z, r: u.r, h: u.h, lift: u.lift, period: u.period, active: u.active, phase: 0 });

  // Ridge lift where the sea wind climbs Reedcrown's cliffs. Always on, gentle.
  const cliff = (id: string, bearing: number, inset: number, h: number): void => {
    const a = (bearing * Math.PI) / 180;
    const rr = ringAt(ctx.coastRing, (bearing + 360) % 360) - inset;
    winds.push({ id, x: Math.sin(a) * rr, y: 1, z: -Math.cos(a) * rr, r: 12, h, lift: 16, period: 0, active: 0, phase: 0 });
  };
  cliff('ridge-north-face', 353, 5, 78);
  cliff('ridge-west-cliffs', 331, 5, 70);
  {
    const x = DESCANT_RIDGE.x + 0.53 * 11, z = DESCANT_RIDGE.z - 0.848 * 11;
    winds.push({ id: 'ridge-descant', x, y: sampleField(H, x, z) - 2, z, r: 11, h: 44, lift: 15, period: 0, active: 0, phase: 0 });
  }

  // Thermals over the lava rift, between the Glasswalk bridges.
  const at = [68, 137, 196];
  for (let k = 0; k < at.length; k++) {
    const s = Math.min(at[k], RIFT_LINE.length - 6);
    winds.push({ id: `thermal-${k + 1}`, x: RIFT_LINE.xAt(s), y: RIFT_LAVA_LEVEL, z: RIFT_LINE.zAt(s), r: 6.5, h: 38, lift: 22, period: 0, active: 0, phase: 0 });
  }
  return winds;
}

/** Generate the Isle of Quire. Deterministic for a given seed. */
export function generateWorld(seed: number): WorldData {
  const rng = makeRng(seed);
  const ctx = makeCtx(seed | 0);

  // Designed paths first: the landforms leave room for them.
  rasterisePathClearance(ctx);

  // 1. island base, caldera and lake, region shaping
  buildRings(ctx);
  shapeIsland(ctx);

  // 2. rivers, pools, rift, pits
  const plan = carveRivers(ctx);
  buildPools(ctx, plan);
  carvePits(ctx, { stackBed: plan.stackBed });
  registerPitFluids(ctx, plan);

  // 3. structure pads, then paths
  applyPads(ctx);
  applyPaths(ctx);
  despike(ctx);

  // 4. fluids, surfaces and regions
  const fluidBodies = markFluids(ctx, plan);
  const masks = classify(ctx, fluidBodies);

  // 5. props
  const props: Prop[] = [];
  const colliders: Collider[] = [];
  scatterProps(ctx, fluidBodies, masks, props, colliders);

  const data: WorldData = {
    seed,
    size: WORLD_SIZE,
    res: HEIGHT_RES,
    cell: CELL_SIZE,
    heights: ctx.h,
    surface: ctx.surface,
    region: ctx.region,
    fluidLevel: ctx.fluidLevel,
    fluidBody: ctx.fluidBody,
    fluidBodies,
    colliders,
    structures: [],
    props,
    pois: [],
    spawns: [],
    // 6. winds and waterfalls
    winds: windVolumes(ctx),
    waterfalls: plan.waterfalls,
    maxHeight: 0,
  };

  // 7. structures (towers, shrines, bridges, the Rest…), their colliders, POIs and spawns
  placeStructures(data, new WorldQuery(data), rng.fork(7));

  // Free roam needs somewhere to start even before any structures exist.
  if (data.spawns.length === 0) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const x = HUB.center.x + Math.cos(a) * 9, z = HUB.center.z + Math.sin(a) * 9;
      data.spawns.push({ x, y: sampleField(ctx.h, x, z), z, yaw: Math.atan2(Math.cos(a), Math.sin(a)), group: 'hub' });
    }
  }

  let max = -Infinity;
  for (let i = 0; i < NS; i++) if (ctx.h[i] > max) max = ctx.h[i];
  data.maxHeight = max;
  return data;
}
