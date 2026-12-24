// Structure placement for the Isle of Quire (towers, shrines, bridges, the Rest…).
// STUB: replaced by the structures build.

import type { Rng } from '../../core/math';
import type { IWorldQuery, Region, Surface, WorldData } from '../api';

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
  return [];
}

/**
 * Append structures, their colliders, points of interest and spawn points to `data`.
 * Called by generateWorld after terrain, fluids and props exist.
 */
export function placeStructures(_data: WorldData, _q: IWorldQuery, _rng: Rng): void {
  // stub
}
