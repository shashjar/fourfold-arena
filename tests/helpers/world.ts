// A small analytic test world: flat rock at y = 0 with a few features placed far apart.
//
//   water pool   x 40…60,   z -10…10   floor -3,  water level 0     (deep enough to swim)
//   hot spring   x 40…60,   z 30…50    floor -1,  spring level 0    (wading)
//   lava pit     x -60…-40, z -10…10   floor -1.5, lava level -0.5
//   grass        x -20…20,  z 60…100
//   sand         x -20…20,  z -100…-60
//   chasm        x 150…190, z -20…20   floor -60
//   updraft      (0, 150) r 4, always on;   geyser (20, 150) r 4, on 1 s in every 4
//   stone wall   static box at z = -40, x -6…6, 4 m tall, 1 m thick

import { v3 } from '../../src/core/math';
import {
  FluidKind, Surface, type Collider, type FluidSample, type IWorldQuery, type SpawnPoint, type WindVolume, type WorldData,
} from '../../src/world/api';

const inRect = (x: number, z: number, x0: number, x1: number, z0: number, z1: number): boolean => x >= x0 && x <= x1 && z >= z0 && z <= z1;

export const POOL = { x: 50, z: 0, level: 0 };
export const SPRING = { x: 50, z: 40, level: 0 };
export const LAVA = { x: -50, z: 0, level: -0.5 };
export const GRASS = { x: 0, z: 80 };
export const SAND = { x: 0, z: -80 };
export const CHASM = { x: 170, z: 0 };
export const UPDRAFT = { x: 0, z: 150 };
export const GEYSER = { x: 20, z: 150 };
export const WALL_Z = -40;

export function testHeight(x: number, z: number): number {
  if (inRect(x, z, 40, 60, -10, 10)) return -3;
  if (inRect(x, z, 40, 60, 30, 50)) return -1;
  if (inRect(x, z, -60, -40, -10, 10)) return -1.5;
  if (inRect(x, z, 150, 190, -20, 20)) return -60;
  return 0;
}

export function testSurface(x: number, z: number): Surface {
  if (inRect(x, z, -20, 20, 60, 100)) return Surface.Grass;
  if (inRect(x, z, -20, 20, -100, -60)) return Surface.Sand;
  return Surface.Rock;
}

function testFluid(x: number, z: number): { kind: FluidKind; level: number } | null {
  if (inRect(x, z, 40, 60, -10, 10)) return { kind: FluidKind.Water, level: 0 };
  if (inRect(x, z, 40, 60, 30, 50)) return { kind: FluidKind.Spring, level: 0 };
  if (inRect(x, z, -60, -40, -10, 10)) return { kind: FluidKind.Lava, level: -0.5 };
  return null;
}

export const TEST_COLLIDERS: Collider[] = [
  { kind: 'box', x: 0, y: 2, z: WALL_Z, hx: 6, hy: 2, hz: 0.5, yaw: 0, mat: Surface.Stone },
];

export function makeTestWorld(): IWorldQuery {
  const size = 400;
  const half = size / 2;
  const heightAt = (x: number, z: number): number => (x < -half || x > half || z < -half || z > half ? -30 : testHeight(x, z));
  const spawns: SpawnPoint[] = [
    { x: 0, y: 0, z: 10, yaw: 0, group: 'hub' },
    { x: 10, y: 0, z: 0, yaw: Math.PI / 2, group: 'hub' },
    { x: 0, y: 0, z: -10, yaw: Math.PI, group: 'hub' },
    { x: -10, y: 0, z: 0, yaw: -Math.PI / 2, group: 'hub' },
  ];
  const winds: WindVolume[] = [
    { id: 'updraft', x: UPDRAFT.x, y: 0, z: UPDRAFT.z, r: 4, h: 30, lift: 60, period: 0, active: 0, phase: 0 },
    { id: 'geyser', x: GEYSER.x, y: 0, z: GEYSER.z, r: 4, h: 30, lift: 60, period: 4, active: 1, phase: 0 },
  ];
  const data = {
    seed: 1, size, cell: 1, res: size + 1, maxHeight: 10, fluidBodies: [], colliders: TEST_COLLIDERS, structures: [],
    props: [], pois: [], spawns, winds, waterfalls: [],
  } as unknown as WorldData;
  const tmp: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
  return {
    data,
    heightAt,
    normalAt(_x, _z, out = v3()) {
      out.x = 0; out.y = 1; out.z = 0;
      return out;
    },
    slopeAt: () => 0,
    surfaceAt: (x, z) => testSurface(x, z),
    regionAt: () => 0,
    fluidAt(x, z, out = tmp) {
      const f = testFluid(x, z);
      if (!f) return null;
      const depth = f.level - heightAt(x, z);
      if (depth <= 0) return null;
      out.kind = f.kind; out.level = f.level; out.depth = depth; out.bodyId = 1;
      return out;
    },
    distanceToWater: () => -1,
    inBounds: (x, z) => x >= -half && x <= half && z >= -half && z <= half,
    placeNameAt: () => '',
  };
}
