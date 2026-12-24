// Structure placement for the Isle of Quire: the Rest, Tuning Green, the four Voices,
// bridges, towers, waystones, the quarry and every other built thing, together with the
// points of interest and spawn points that go with them.
//
// The buildings themselves are assembled in the `struct-*.ts` files from the kit of Tuner
// architecture in `kit.ts`; where they stand is decided in `struct-plan.ts`, a pure
// function of the hand-authored layout.

import type { Rng } from '../../core/math';
import type { IWorldQuery, Region, Surface, WorldData } from '../api';
import { Site } from './kit';
import { buildBridges } from './struct-bridges';
import { buildHub } from './struct-hub';
import { buildBellows, buildCamps, buildFretstones, buildHushGrove, buildKilnVents, buildKnuckleArches, buildLowingCove, buildQuarry, buildTrebleStair } from './struct-places';
import { planPads, TOWER_SITES } from './struct-plan';
import { buildChimeSeeds, buildFfaSpawns, buildLandmarks } from './struct-pois';
import { buildRest, buildSunkenChamber } from './struct-rest';
import { buildTower, buildWaystones } from './struct-towers';
import { buildVoices } from './struct-voices';

/** A flattened patch of terrain that a structure or plaza needs. */
export interface Pad {
  x: number; z: number;
  /** Radius of the fully flat area. */
  r: number;
  /** Extra distance over which the terrain blends back to natural height. */
  blend: number;
  /** Target height; omit to use the natural terrain height at the centre. */
  height?: number;
  /** Optional surface / region override inside the pad. */
  surface?: Surface;
  region?: Region;
  /** Keep scattered props out of the pad (default true). */
  clearProps?: boolean;
}

/** Pads required by structures. Pure function of the layout; called by terrain generation before props are scattered. */
export function getPads(): Pad[] {
  return planPads();
}

/**
 * Append structures, their colliders, points of interest and spawn points to `data`.
 * Called by generateWorld after terrain, fluids and props exist.
 */
export function placeStructures(data: WorldData, q: IWorldQuery, _rng: Rng): void {
  const site = new Site(data, q);
  buildRest(site);
  buildSunkenChamber(site);
  buildHub(site);
  buildVoices(site, {
    air: { x: 0, z: 0 },
    fire: { x: 0, z: 0 },
    water: { x: 4, z: 262 },
    earth: { x: 0, z: 0 },
  });
  buildBridges(site);
  for (const t of TOWER_SITES) buildTower(site, t);
  buildWaystones(site);
  buildQuarry(site);
  buildKnuckleArches(site);
  buildFretstones(site);
  buildTrebleStair(site);
  buildKilnVents(site);
  buildBellows(site);
  buildHushGrove(site);
  buildLowingCove(site);
  buildCamps(site);
  buildLandmarks(site);
  buildFfaSpawns(site);
  buildChimeSeeds(site);
}
