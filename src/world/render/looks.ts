// Which model a prop is drawn with.
//
// The generator only says "a bush stands here". What that bush looks like depends on where
// it stands: a round green shrub on the Green, grey sage or a straw tussock on Drumhead's
// clay, a charred bramble on Kiln's basalt. Every kind has a few all-purpose variants picked
// by hash, and some have extra looks, numbered after the variants, that belong to a place.
//
// Pure data in, a number out: the renderer and the texture bake must agree on it.

import { LAKE_LEVEL, Region, Surface, type Prop, type PropKind, type WorldData } from '../api';
import { DRUMHEAD } from '../gen/layout';

/** All-purpose variants of each kind. */
export const PROP_VARIANTS: Record<PropKind, number> = {
  tree: 3, treePale: 3, treeDead: 2, treeBroadleaf: 3, pine: 3, bush: 3, reedClump: 3,
  rock: 3, boulder: 3, spire: 3, basaltColumn: 3, obsidianShard: 2, stalagmite: 3,
  bellSmall: 2, windsock: 2, lantern: 2, waystone: 2, ventCone: 2, driftwood: 3, flowerPatch: 3, mushroom: 3,
};

/** Looks that belong to a place. */
export const LOOK = {
  bushTussock: 3, bushSage: 4, bushBramble: 5,
  rockPebbles: 3, rockSlab: 4, rockScree: 5,
  flowerDesert: 3, flowerSulphur: 4, flowerAlpine: 5, flowerShore: 6,
} as const;

/** Variants plus looks: how many models each kind has. */
export const PROP_LOOKS: Record<PropKind, number> = {
  ...PROP_VARIANTS, bush: 6, rock: 6, flowerPatch: 7,
};

/** A bush smaller than this on dry ground is a tussock of grass, not a shrub. */
export const TUSSOCK_SCALE = 0.62;

/**
 * The model of prop `i`: an index below PROP_LOOKS[kind].
 * `home` is the inland region of every sample (Sea and Coast replaced by their neighbour).
 */
export function propLook(world: WorldData, home: Uint8Array, p: Prop, i: number): number {
  const variants = PROP_VARIANTS[p.kind];
  const u = (p.tint * 7.3 + p.yaw * 1.7 + i * 0.618) % 1;
  const v = Math.min(variants - 1, Math.floor(u * variants));
  if (p.kind !== 'bush' && p.kind !== 'rock' && p.kind !== 'flowerPatch') return v;

  const max = world.res - 1;
  const ix = Math.min(max, Math.max(0, Math.round((p.x + world.size / 2) / world.cell)));
  const iz = Math.min(max, Math.max(0, Math.round((p.z + world.size / 2) / world.cell)));
  const k = iz * world.res + ix;
  const surface = world.surface[k];
  const region = home[k];
  const coast = world.region[k] === Region.Coast || world.region[k] === Region.Sea;
  const green = surface === Surface.Grass || surface === Surface.Moss || surface === Surface.Reeds;

  if (p.kind === 'bush') {
    if (surface === Surface.Basalt || surface === Surface.Obsidian) return LOOK.bushBramble;
    if (green) return v;
    if (p.s < TUSSOCK_SCALE) return LOOK.bushTussock;
    if (region === Region.Kiln) return u < 0.45 ? LOOK.bushBramble : LOOK.bushSage;
    if (region === Region.Drumhead) return LOOK.bushSage;
    return surface === Surface.Sand ? LOOK.bushSage : v;
  }
  if (p.kind === 'rock') {
    const q = DRUMHEAD.quarry;
    if (Math.hypot(p.x - q.x, p.z - q.z) < q.r && p.y < q.floor + 3) return u < 0.7 ? LOOK.rockSlab : v;
    if (surface === Surface.Sand && (coast ? p.y < 2.6 : region === Region.Bowl && p.y < LAKE_LEVEL + 1.2)) return LOOK.rockPebbles;
    if ((region === Region.Drumhead || region === Region.Kiln || region === Region.Reedcrown) && !green && u > 0.6) return LOOK.rockScree;
    return v;
  }
  // Flowers: every region has its own colours.
  if (surface === Surface.Basalt || surface === Surface.Obsidian || (region === Region.Kiln && !green)) return LOOK.flowerSulphur;
  if (region === Region.Drumhead && !green) return LOOK.flowerDesert;
  if (surface === Surface.Sand || (coast && p.y < 6)) return LOOK.flowerShore;
  if (region === Region.Reedcrown || p.y > 60) return LOOK.flowerAlpine;
  if (region === Region.Bowl) return u < 0.5 ? 0 : 2;
  if (region === Region.Terraces) return u < 0.6 ? 1 : 0;
  return v;
}
