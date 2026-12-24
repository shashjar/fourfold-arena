// World data contract.
//
// The world (the Isle of Quire) is generated deterministically from a seed on
// every client by `generateWorld(seed)`. The result is plain data: no three.js
// objects. Rendering, collision, bots and the simulation all read from it.
//
// Coordinates: metres. +X is east, +Z is south, so north is -Z. +Y is up.
// The heightfield covers a square of WORLD_SIZE centred on the origin.

import type { Vec3 } from '../core/math';

export const WORLD_SIZE = 800;
export const WORLD_HALF = WORLD_SIZE / 2;
/** Heightfield samples per side (cells = samples - 1). */
export const HEIGHT_RES = 513;
export const CELL_SIZE = WORLD_SIZE / (HEIGHT_RES - 1);
/** Sea surface height at rest. */
export const SEA_LEVEL = 0;
/** Water level of the central crater lake (the Bowl) when full. */
export const LAKE_LEVEL = 32;

/** Ground / object materials. Drives footsteps, shading, and element reactions. */
export const enum Surface {
  Grass = 0,
  Dirt = 1,
  Rock = 2,
  Sand = 3,
  Basalt = 4,
  Obsidian = 5,
  Snow = 6,
  Ice = 7,
  Reeds = 8,
  Mud = 9,
  Wood = 10,
  Bronze = 11,
  Stone = 12,
  Moss = 13,
}
export const SURFACE_COUNT = 14;
export const SURFACE_NAMES: string[] = [
  'grass', 'dirt', 'rock', 'sand', 'basalt', 'obsidian', 'snow', 'ice', 'reeds', 'mud', 'wood', 'bronze', 'stone', 'moss',
];

/** Regions of the island. */
export const enum Region {
  Sea = 0,
  Coast = 1,
  /** Central crater lake and its inner shore. */
  Bowl = 2,
  /** North: karst pinnacles and high wind. Home of air. */
  Reedcrown = 3,
  /** East: basalt terraces and the lava rift. Home of fire. */
  Kiln = 4,
  /** South: stepped pools down to the sea. Home of water. */
  Terraces = 5,
  /** West: mesas and canyon maze. Home of earth. */
  Drumhead = 6,
  /** The hub meadow on the south-west shore of the lake. */
  Green = 7,
}
export const REGION_COUNT = 8;
export const REGION_NAMES: string[] = ['Open Sea', 'The Coast', 'The Bowl', 'Reedcrown', 'Kiln Chorus', 'Scale Terraces', 'Drumhead', 'Tuning Green'];

export const enum FluidKind {
  None = 0,
  Water = 1,
  Lava = 2,
  /** Hot spring: water that heals slowly and steams. */
  Spring = 3,
}

/** A body of fluid. Its surface is `level[sample] + offset` wherever `fluidBody[sample] === id`. */
export interface FluidBody {
  /** 1-based index into WorldData.fluidBodies (0 means "no fluid" in the grid). */
  id: number;
  kind: FluidKind;
  name: string;
  /** Dynamic vertical offset in metres (tide, the lake draining). Mutated at runtime. */
  offset: number;
  /** True if the surface is flat (lakes, pools, sea); false for streams that follow the terrain. */
  flat: boolean;
  /** Flow direction for visuals (unit XZ), zero for still water. */
  flowX: number;
  flowZ: number;
}

export const FLUID_SEA = 1;
export const FLUID_LAKE = 2;

/** Collision primitives. All are static relative to the world. */
export type Collider = BoxCollider | CylinderCollider | SphereCollider;

export interface ColliderBase {
  /** Material, for footsteps / impact effects / reactions. */
  mat: Surface;
  /** Optional tag so gameplay can recognise it (e.g. "bell:reedcrown", "bridge"). */
  tag?: string;
  /** If true, projectiles pass through (railings, reeds). */
  noProjectile?: boolean;
  /** If true, players pass through (used for projectile-only blockers). */
  noPlayer?: boolean;
}
/** Box rotated around Y only. (x, y, z) is the centre. */
export interface BoxCollider extends ColliderBase {
  kind: 'box';
  x: number; y: number; z: number;
  hx: number; hy: number; hz: number;
  yaw: number;
}
/** Upright cylinder. (x, y, z) is the centre of the base. */
export interface CylinderCollider extends ColliderBase {
  kind: 'cyl';
  x: number; y: number; z: number;
  r: number; h: number;
}
export interface SphereCollider extends ColliderBase {
  kind: 'sphere';
  x: number; y: number; z: number;
  r: number;
}

/**
 * Shapes the renderer knows how to build for structures (see world/render/structures.ts).
 *
 * Every shape is defined in a local frame whose origin is the centre of its BASE
 * (bottom centre): it spans -sx/2..sx/2 in X, 0..sy in Y and -sz/2..sz/2 in Z.
 *  - 'box'       axis-aligned block.
 *  - 'cylinder'  upright; sx, sz = base diameters, `taper` scales the top (0 = cone, > 1 flares).
 *  - 'cone'      cylinder with its apex at the top.
 *  - 'sphere'    ellipsoid filling the box.
 *  - 'dome'      hemisphere: base circle at y = 0, apex at y = sy (with an inner shell, so it can be seen from below).
 *  - 'torus'     flat doughnut around the Y axis: sx, sz = outer diameters, sy = tube diameter.
 *  - 'bell'      lathe profile with a flared lip: the open mouth (lip) is the base, the crown is at y = sy.
 *  - 'prism'     triangular prism: triangle (-sx/2, 0), (sx/2, 0), (0, sy) extruded along Z.
 *  - 'ring'      flat annulus around the Y axis, sy thick; `inner` is the hole radius as a fraction of the outer radius.
 *  - 'arch'      half-ring standing in the XY plane: feet at x = ±sx/2, crown at y = sy, sz deep;
 *                `inner` is the opening as a fraction of the outer size (0 = solid half-disc).
 */
export type PartShape = 'box' | 'cylinder' | 'cone' | 'sphere' | 'dome' | 'torus' | 'bell' | 'prism' | 'ring' | 'arch';

/**
 * One visual piece of a structure. Positions are world-space.
 *
 * Convention: (x, y, z) is the centre of the part's BASE (its bottom centre), and the
 * part is rotated about that point by yaw (about +Y), then pitch (about the yawed X
 * axis), then roll (about the resulting Z axis) — i.e. the matrix Ry(yaw)·Rx(pitch)·Rz(roll),
 * three.js Euler order 'YXZ'. Positive yaw turns the part counter-clockwise seen from
 * above (local +Z swings toward +X); a pitch of +90° lays the part's +Y axis along its +Z.
 */
export interface StructurePart {
  shape: PartShape;
  x: number; y: number; z: number;
  /** Full size along local X, Y, Z (for round shapes: sx = sz = diameter, sy = height). */
  sx: number; sy: number; sz: number;
  yaw: number;
  /** Tilt, radians. */
  pitch?: number;
  roll?: number;
  mat: StructureMaterial;
  /** Radial segments for round shapes (default 12). Low values give facets. For 'arch': divisions of the half-circle (default 8). */
  segments?: number;
  /** For 'cylinder': top radius as a fraction of the bottom radius (default 1). */
  taper?: number;
  /** For 'ring' and 'arch': inner radius as a fraction of the outer radius (default 0.7). */
  inner?: number;
  /** Per-part colour tint variation seed. */
  seed?: number;
  /** World height of the ground under this part, for fake ambient occlusion (default: the structure's y). */
  ground?: number;
}

/**
 * Structure materials. 'shadow' is the near-black of recessed door panels, window slits and
 * flue mouths; 'tile' is the teal of murals (pair it with 'plaster' for cream); the 'glow*'
 * materials are emissive accents (amber = fire, teal = water, white = air, ochre = earth);
 * 'sandstone' is the unworked ochre rock of Drumhead's natural arches.
 */
export type StructureMaterial =
  | 'drystone' | 'drystoneDark' | 'bronze' | 'verdigris' | 'copper' | 'wood' | 'woodDark'
  | 'basalt' | 'obsidian' | 'limestone' | 'plaster' | 'clothRed' | 'clothBlue' | 'clothGold' | 'clothWhite'
  | 'glowAmber' | 'glowTeal' | 'glowWhite' | 'tile' | 'glowOchre' | 'shadow' | 'sandstone';

export interface Structure {
  id: string;
  /** Kind for gameplay / audio lookups, e.g. "bellShrine", "tower", "bridge", "waystone", "gong". */
  kind: string;
  name?: string;
  x: number; y: number; z: number;
  parts: StructurePart[];
}

/** Instanced scenery. The renderer picks geometry per kind. */
export type PropKind =
  | 'tree' | 'treePale' | 'treeDead' | 'treeBroadleaf' | 'pine' | 'bush' | 'reedClump'
  | 'rock' | 'boulder' | 'spire' | 'basaltColumn' | 'obsidianShard' | 'stalagmite'
  | 'bellSmall' | 'windsock' | 'lantern' | 'waystone' | 'ventCone' | 'driftwood' | 'flowerPatch' | 'mushroom';

export interface Prop {
  kind: PropKind;
  x: number; y: number; z: number;
  /** Uniform scale. */
  s: number;
  /** Extra vertical stretch (1 = none). */
  sy: number;
  yaw: number;
  /** 0–1 colour variation. */
  tint: number;
}

export type PoiKind =
  | 'landmark' | 'bellShrine' | 'hub' | 'duelRing' | 'gong' | 'lessonStone' | 'dummy' | 'updraft' | 'geyser' | 'vent'
  | 'steam' | 'fog' | 'secret' | 'waystone' | 'camp' | 'lantern' | 'arena' | 'echoStone' | 'quarryBell' | 'chimeSeed';

/** Points of interest: named places and interactive spots. */
export interface Poi {
  id: string;
  kind: PoiKind;
  name: string;
  x: number; y: number; z: number;
  /** Interaction / trigger radius in metres. */
  r: number;
  region: Region;
  /** Free-form extras (element of a shrine, period of an updraft, text of an inscription…). */
  data?: Record<string, number | string | boolean>;
}

export interface SpawnPoint {
  x: number; y: number; z: number;
  yaw: number;
  /** "hub" spawns are used in free roam; others belong to a region or an arena. */
  group: string;
}

/** Vertical launch / wind volumes (updrafts, geysers, the Bellows). */
export interface WindVolume {
  id: string;
  x: number; y: number; z: number;
  r: number; h: number;
  /** Upward acceleration in m/s² while active. */
  lift: number;
  /** Seconds between activations; 0 = always on. */
  period: number;
  /** Seconds active each period. */
  active: number;
  /** Phase offset in seconds. */
  phase: number;
}

/** A waterfall sheet between two water levels, for rendering, audio and mist. */
export interface Waterfall {
  x: number; z: number;
  topY: number; bottomY: number;
  width: number;
  /** Direction the water falls toward (yaw of the outward normal). */
  yaw: number;
}

export interface WorldData {
  seed: number;
  size: number;
  res: number;
  cell: number;
  /** Terrain height per sample, row-major: index = iz * res + ix. Sample (ix, iz) is at world (-size/2 + ix*cell, -size/2 + iz*cell). */
  heights: Float32Array;
  surface: Uint8Array;
  region: Uint8Array;
  /** Fluid surface height per sample (before the body's dynamic offset); only meaningful where fluidBody > 0. */
  fluidLevel: Float32Array;
  /** Fluid body id per sample, 0 = none. */
  fluidBody: Uint8Array;
  fluidBodies: FluidBody[];
  colliders: Collider[];
  structures: Structure[];
  props: Prop[];
  pois: Poi[];
  spawns: SpawnPoint[];
  winds: WindVolume[];
  waterfalls: Waterfall[];
  /** Highest terrain point, for camera far planes and minimaps. */
  maxHeight: number;
}

/** Result of a fluid lookup. */
export interface FluidSample {
  kind: FluidKind;
  /** Surface height including dynamic offset. */
  level: number;
  /** Depth of fluid above the terrain at this point (>= 0). */
  depth: number;
  bodyId: number;
}

/** Read-only spatial queries over WorldData. Implemented by `WorldQuery` in world/query.ts. */
export interface IWorldQuery {
  readonly data: WorldData;
  /** Terrain height (bilinear). Outside the map returns the sea floor. */
  heightAt(x: number, z: number): number;
  /** Terrain normal (unit). */
  normalAt(x: number, z: number, out?: Vec3): Vec3;
  /** Slope in radians (0 = flat). */
  slopeAt(x: number, z: number): number;
  surfaceAt(x: number, z: number): Surface;
  regionAt(x: number, z: number): Region;
  /** Fluid at a point, or null if dry. */
  fluidAt(x: number, z: number, out?: FluidSample): FluidSample | null;
  /** Nearest water within `maxDist` metres (coarse search), or -1 if none. Used for water-source bonuses. */
  distanceToWater(x: number, z: number, maxDist: number): number;
  inBounds(x: number, z: number): boolean;
  /** Named place containing a point, for the HUD ("Reedcrown", "The Bellows"…). */
  placeNameAt(x: number, z: number): string;
}
