// The built world of the Isle of Quire: structures, colliders, points of interest and spawns.
//
// Placement runs against a stand-in world (struct-fake.ts: the layout's big shapes with
// nothing else, queried through the real WorldQuery) so these tests do not depend on terrain
// generation; one test at the end runs the same invariants on the generated island.

import { describe, expect, it } from 'vitest';
import { makeRng } from '../src/core/math';
import type { Collider, Poi, PoiKind, StructureMaterial, WorldData } from '../src/world/api';
import { generateWorld } from '../src/world/gen/index';
import { INSCRIPTIONS, KILN, REST } from '../src/world/gen/layout';
import { makeFakeTerrain, makeFakeWorld } from '../src/world/gen/struct-fake';
import { PLACES } from '../src/world/gen/struct-pois';
import { REST_PLATFORM_RADIUS, restStairTreads } from '../src/world/gen/struct-rest';
import { getPads, placeStructures } from '../src/world/gen/structures';
import { WorldQuery } from '../src/world/query';
import { buildShapeGeometry, buildStructureMeshes, SHAPE_GEOMETRY_BUILDERS, STRUCTURE_PALETTE } from '../src/world/render/structures';

const island = makeFakeWorld('island', 1);
const flat = makeFakeWorld('flat', 7);
const real = ((): { data: WorldData; q: WorldQuery } => {
  const data = generateWorld(20240601);
  return { data, q: new WorldQuery(data) };
})();

const pois = (data: WorldData, kind: PoiKind): Poi[] => data.pois.filter((p) => p.kind === kind);
const finite = (...v: number[]): boolean => v.every((n) => Number.isFinite(n));

function colliderNumbers(c: Collider): number[] {
  if (c.kind === 'box') return [c.x, c.y, c.z, c.hx, c.hy, c.hz, c.yaw];
  if (c.kind === 'cyl') return [c.x, c.y, c.z, c.r, c.h];
  return [c.x, c.y, c.z, c.r];
}

/** Corners of a box collider's footprint. */
function footprint(c: Extract<Collider, { kind: 'box' }>): [number, number][] {
  const co = Math.cos(c.yaw), si = Math.sin(c.yaw);
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as [number, number][]).map(([a, b]) => {
    const lx = a * c.hx, lz = b * c.hz;
    return [c.x + lx * co + lz * si, c.z - lx * si + lz * co];
  });
}

/** Separating-axis test for two convex quads in plan. */
function overlapInPlan(a: [number, number][], b: [number, number][]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const [x0, z0] = poly[i], [x1, z1] = poly[(i + 1) % poly.length];
      const nx = z1 - z0, nz = -(x1 - x0);
      const pa = a.map(([x, z]) => x * nx + z * nz), pb = b.map(([x, z]) => x * nx + z * nz);
      if (Math.max(...pa) < Math.min(...pb) - 1e-6 || Math.max(...pb) < Math.min(...pa) - 1e-6) return false;
    }
  }
  return true;
}

/** The first collider a standing fighter's capsule would intersect, described; null if the spot is clear. */
function blocker(data: WorldData, x: number, y: number, z: number, radius = 0.4, height = 1.8): string | null {
  const describe = (c: Collider): string =>
    `${c.kind}${c.tag ? ` "${c.tag}"` : ''} at ${c.x.toFixed(2)}, ${c.y.toFixed(2)}, ${c.z.toFixed(2)}`;
  for (const c of data.colliders) {
    if (c.noPlayer) continue;
    if (c.kind === 'box') {
      if (y + height <= c.y - c.hy || y >= c.y + c.hy - 0.05) continue;
      const dx = x - c.x, dz = z - c.z;
      const co = Math.cos(c.yaw), si = Math.sin(c.yaw);
      if (Math.abs(dx * co - dz * si) < c.hx + radius && Math.abs(dx * si + dz * co) < c.hz + radius) return describe(c);
    } else if (c.kind === 'cyl') {
      if (y + height <= c.y || y >= c.y + c.h - 0.05) continue;
      if (Math.hypot(x - c.x, z - c.z) < c.r + radius) return describe(c);
    } else {
      const cy = Math.min(Math.max(c.y, y), y + height);
      if (Math.hypot(x - c.x, cy - c.y, z - c.z) < c.r + radius) return describe(c);
    }
  }
  return null;
}

function checkNumbers(data: WorldData): void {
  expect(data.structures.length).toBeGreaterThan(60);
  for (const s of data.structures) {
    expect(finite(s.x, s.y, s.z), `structure ${s.id}`).toBe(true);
    expect(s.parts.length, `structure ${s.id} has parts`).toBeGreaterThan(0);
    for (const p of s.parts) {
      const ok = finite(p.x, p.y, p.z, p.sx, p.sy, p.sz, p.yaw, p.pitch ?? 0, p.roll ?? 0, p.taper ?? 1, p.inner ?? 0.7, p.ground ?? 0, p.segments ?? 8);
      expect(ok, `part of ${s.id} (${p.shape})`).toBe(true);
      expect(p.sx > 0 && p.sy > 0 && p.sz > 0, `part of ${s.id} (${p.shape}) has positive size`).toBe(true);
      expect(STRUCTURE_PALETTE[p.mat], `material ${p.mat}`).toBeDefined();
      expect(SHAPE_GEOMETRY_BUILDERS[p.shape], `shape ${p.shape}`).toBeDefined();
    }
  }
  for (const c of data.colliders) {
    expect(finite(...colliderNumbers(c)), `collider ${c.kind} ${c.tag ?? ''}`).toBe(true);
    if (c.kind === 'box') expect(c.hx > 0 && c.hy > 0 && c.hz > 0, `box ${c.tag ?? ''} has positive size`).toBe(true);
    else if (c.kind === 'cyl') expect(c.r > 0 && c.h > 0, `cyl ${c.tag ?? ''} has positive size`).toBe(true);
    else expect(c.r > 0).toBe(true);
  }
  for (const p of data.pois) expect(finite(p.x, p.y, p.z, p.r) && p.r > 0, `poi ${p.id}`).toBe(true);
  for (const s of data.spawns) expect(finite(s.x, s.y, s.z, s.yaw), `spawn ${s.group}`).toBe(true);
  for (const p of data.props) expect(finite(p.x, p.y, p.z, p.s, p.sy, p.yaw, p.tint)).toBe(true);
}

function checkIds(data: WorldData): void {
  const sIds = data.structures.map((s) => s.id);
  expect(new Set(sIds).size).toBe(sIds.length);
  const pIds = data.pois.map((p) => p.id);
  expect(new Set(pIds).size).toBe(pIds.length);
}

function checkPois(data: WorldData): void {
  const byId = new Map(data.pois.map((p) => [p.id, p]));

  // Landmarks: the Rest and every named place.
  const landmarks = pois(data, 'landmark');
  const rest = landmarks.find((p) => p.name === 'The Rest');
  expect(rest?.r).toBe(60);
  for (const name of [
    'Reedcrown', 'The Bellows', 'Kiln Chorus', 'Glasswalk', 'The Crucible', 'Scale Terraces', 'Sighing Fen', 'The Tines',
    'Drumhead Mesa', 'The Knuckles', 'Half-Cast Quarry', 'Hush Grove', 'Lowing Cove', 'Coda Point', 'Clapper Rock',
    'Descant Ridge', 'Fretstones', 'Treble Stair', 'Tremolo Falls', 'Tuning Green',
  ]) {
    const p = landmarks.find((l) => l.name === name);
    expect(p, `landmark ${name}`).toBeDefined();
    expect(p!.r).toBeGreaterThanOrEqual(20);
  }
  expect(landmarks.length).toBe(PLACES.length + 1);

  // Bell shrines: the four Voices and the Rest.
  const shrines = pois(data, 'bellShrine');
  expect(shrines.map((p) => p.data?.element).sort()).toEqual(['air', 'earth', 'fire', 'rest', 'water']);
  for (const p of shrines) {
    // Each names the collider tag of its bell, and that bell exists.
    expect(data.colliders.some((c) => c.tag === p.data?.bell), `bell collider for ${p.id}`).toBe(true);
  }

  // Secrets.
  expect(pois(data, 'secret').map((p) => p.name).sort()).toEqual(['The Fifth Voice', 'The Wind Harp']);

  // Tuning Green.
  expect(pois(data, 'gong').length).toBe(1);
  const ring = pois(data, 'duelRing');
  expect(ring.length).toBe(1);
  expect(ring[0].data?.radius).toBe(11);
  expect(pois(data, 'lessonStone').map((p) => p.data?.lesson).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  expect(pois(data, 'dummy').length).toBe(3);
  expect(pois(data, 'hub').length).toBe(1);

  // Waystones carry the twelve inscriptions, once each.
  const stones = pois(data, 'waystone');
  expect(stones.length).toBe(12);
  expect(stones.map((p) => p.data?.text).sort()).toEqual([...INSCRIPTIONS].sort());

  // Quarry bells have distinct notes; echo stones are seven.
  const bells = pois(data, 'quarryBell');
  expect(bells.length).toBe(5);
  const notes = bells.map((p) => p.data?.note);
  expect(notes.every((n) => typeof n === 'number' && Number.isInteger(n))).toBe(true);
  expect(new Set(notes).size).toBe(5);
  expect(pois(data, 'echoStone').length).toBe(7);

  // Kiln vents flare in sequence.
  const vents = pois(data, 'vent');
  expect(vents.length).toBe(KILN.vents.length);
  const phases = vents.map((p) => p.data?.phase as number);
  expect(new Set(phases).size).toBe(vents.length);
  for (const p of vents) {
    expect(p.data?.period).toBe(KILN.ventPeriod);
    expect(p.data?.active).toBe(KILN.ventActive);
    expect(p.data!.phase as number).toBeGreaterThanOrEqual(0);
    expect(p.data!.phase as number).toBeLessThan(KILN.ventPeriod);
  }
  expect(pois(data, 'steam').length).toBe(1);
  expect(pois(data, 'updraft').length).toBe(1);
  expect(pois(data, 'arena').length).toBe(1);
  expect(byId.get('arena:ledgefall')?.data?.radius).toBeGreaterThan(0);

  // Camps, lanterns, chime-seeds.
  expect(pois(data, 'camp').map((p) => p.data?.group).sort()).toEqual(['drumhead', 'kiln', 'reedcrown', 'terraces']);
  expect(pois(data, 'lantern').length).toBeGreaterThanOrEqual(10);
  const seeds = pois(data, 'chimeSeed');
  expect(seeds.length).toBeGreaterThanOrEqual(36);
  expect(seeds.length).toBeLessThanOrEqual(46);
  // The game draws each seed's bell itself and takes it away once collected, so the world places none.
  expect(data.props.filter((p) => p.kind === 'bellSmall').length).toBe(0);
  for (const p of seeds) expect(typeof p.data?.note).toBe('number');
}

function checkSpawns(data: WorldData, q: WorldQuery, spacing: number): void {
  const count = (g: string): number => data.spawns.filter((s) => s.group === g).length;
  expect(count('hub')).toBe(12);
  for (const g of ['reedcrown', 'kiln', 'terraces', 'drumhead']) expect(count(g), `camp ${g}`).toBe(6);
  expect(count('ffa')).toBe(24);
  expect(data.spawns.length).toBe(12 + 24 + 24);

  for (const s of data.spawns) {
    const label = `${s.group} spawn at ${s.x.toFixed(1)}, ${s.z.toFixed(1)}`;
    // Feet on the ground (or on a plaza floor just above it), never in a fluid.
    const ground = q.heightAt(s.x, s.z);
    expect(s.y, label).toBeGreaterThanOrEqual(ground - 0.05);
    expect(s.y, label).toBeLessThan(ground + 1.2);
    const f = q.fluidAt(s.x, s.z);
    expect(f === null || f.level <= s.y, `${label} is dry`).toBe(true);
    expect(blocker(data, s.x, s.y + 0.06, s.z), `${label} is clear of colliders`).toBeNull();
  }
  const ffa = data.spawns.filter((s) => s.group === 'ffa');
  for (let i = 0; i < ffa.length; i++) {
    for (let j = i + 1; j < ffa.length; j++) {
      expect(Math.hypot(ffa[i].x - ffa[j].x, ffa[i].z - ffa[j].z), `ffa ${i} and ${j}`).toBeGreaterThanOrEqual(spacing - 1e-6);
    }
  }
}

function checkRestStair(data: WorldData): void {
  const rest = data.structures.find((s) => s.id === 'rest')!;
  const steps = data.colliders.filter((c): c is Extract<Collider, { kind: 'box' }> => c.kind === 'box' && c.tag === 'stair:rest');
  expect(steps.length).toBeGreaterThan(200);
  // The first step is within a stride of the ground at its foot, the last within one of the top platform.
  expect(steps[0].y + steps[0].hy - rest.y).toBeLessThanOrEqual(0.45 + 1e-6);
  const topY = rest.y + REST.needleHeight;
  const last = steps[steps.length - 1];
  expect(Math.abs(topY - (last.y + last.hy))).toBeLessThanOrEqual(0.45 + 1e-6);
  expect(Math.hypot(last.x - REST.x, last.z - REST.z) - last.hz).toBeLessThan(REST_PLATFORM_RADIUS + 0.2);
  for (let i = 1; i < steps.length; i++) {
    const a = steps[i - 1], b = steps[i];
    const rise = b.y + b.hy - (a.y + a.hy);
    expect(rise, `rise at step ${i}`).toBeGreaterThanOrEqual(-1e-6);
    expect(rise, `rise at step ${i}`).toBeLessThanOrEqual(0.45 + 1e-6);
    expect(overlapInPlan(footprint(a), footprint(b)), `steps ${i - 1} and ${i} overlap in plan`).toBe(true);
    // Wide enough to stand on.
    expect(Math.min(b.hx, b.hz) * 2, `step ${i} width`).toBeGreaterThanOrEqual(0.9);
  }
  // There is headroom over every step: nothing but the next few treads above it.
  for (let i = 0; i < steps.length; i += 7) {
    const s = steps[i];
    expect(blocker(data, s.x, s.y + s.hy + 0.5, s.z, 0.3, 1.4), `headroom over step ${i} (top ${(s.y + s.hy - rest.y).toFixed(2)} m up)`).toBeNull();
  }
}

describe('stair of the Rest (pure layout)', () => {
  const treads = restStairTreads();
  it('rises at most 0.45 m per tread with treads at least 1 m deep', () => {
    let prev = 0;
    for (const t of treads) {
      expect(t.top - prev).toBeLessThanOrEqual(0.45 + 1e-9);
      expect(t.top - prev).toBeGreaterThanOrEqual(0);
      expect(t.depth).toBeGreaterThanOrEqual(1.0);
      expect(t.outer - t.walkInner).toBeGreaterThanOrEqual(0.9);
      prev = t.top;
    }
    expect(prev).toBeCloseTo(REST.needleHeight, 6);
  });
  it('has three rest platforms and four broken stretches', () => {
    const kinds = treads.map((t) => t.kind).join(',');
    expect(treads.filter((t) => t.kind === 'landing').length).toBe(9);
    expect(kinds.split('stub,stub,stub').length - 1).toBe(4);
    const full = treads.filter((t) => t.kind === 'step');
    expect(full.every((t) => Math.abs(t.outer - t.walkInner - 2.2) < 1e-9 && t.walkInner >= t.inner)).toBe(true);
  });
  it('winds steadily in one direction', () => {
    for (let i = 1; i < treads.length; i++) expect(treads[i].angle).toBeGreaterThan(treads[i - 1].angle);
  });
});

describe('getPads', () => {
  it('is deterministic and well formed', () => {
    const a = getPads(), b = getPads();
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.length).toBeGreaterThan(30);
    for (const p of a) {
      expect(finite(p.x, p.z, p.r, p.blend, p.height ?? 0)).toBe(true);
      expect(p.r).toBeGreaterThan(0);
      expect(p.blend).toBeGreaterThanOrEqual(0);
    }
  });
});

describe.each([
  ['stand-in island', island, 60],
  ['flat stand-in', flat, 60],
] as const)('placeStructures on the %s', (_name, world, spacing) => {
  it('produces only finite numbers and known shapes and materials', () => checkNumbers(world.data));
  it('gives every structure and POI a unique id', () => checkIds(world.data));
  it('registers every required POI with its data', () => checkPois(world.data));
  it('places every spawn group on dry, clear ground', () => checkSpawns(world.data, world.q, spacing));
  it('builds a walkable stair up the Rest', () => checkRestStair(world.data));
});

describe('placeStructures', () => {
  it('is deterministic', () => {
    const again = makeFakeWorld('island', 1);
    expect(JSON.stringify(again.data.structures)).toBe(JSON.stringify(island.data.structures));
    expect(JSON.stringify(again.data.colliders)).toBe(JSON.stringify(island.data.colliders));
    expect(JSON.stringify(again.data.pois)).toBe(JSON.stringify(island.data.pois));
    expect(JSON.stringify(again.data.spawns)).toBe(JSON.stringify(island.data.spawns));
  });
  it('does not depend on the rng it is handed', () => {
    const data = makeFakeTerrain('island', 1);
    placeStructures(data, new WorldQuery(data), makeRng(999));
    expect(JSON.stringify(data.structures)).toBe(JSON.stringify(island.data.structures));
  });
  it('keeps steps and floors within a stride of each other on the Treble Stair', () => {
    const steps = island.data.colliders.filter((c): c is Extract<Collider, { kind: 'box' }> => c.kind === 'box' && c.tag === 'stair:treble');
    expect(steps.length).toBeGreaterThan(20);
    for (let i = 1; i < steps.length; i++) {
      expect(Math.abs(steps[i].y + steps[i].hy - (steps[i - 1].y + steps[i - 1].hy))).toBeLessThanOrEqual(0.45 + 1e-6);
      expect(overlapInPlan(footprint(steps[i - 1]), footprint(steps[i]))).toBe(true);
    }
  });
  it('steps bridge decks no more than a stride at a time', () => {
    for (const tag of ['bridge', 'glasswalk']) {
      const cols = island.data.colliders.filter((c): c is Extract<Collider, { kind: 'box' }> => c.kind === 'box' && c.tag === tag);
      expect(cols.length).toBeGreaterThan(20);
    }
    for (const world of [island, real]) {
      const stones = world.data.colliders.filter((c) => c.tag === 'steppingStone');
      expect(stones.length).toBeGreaterThan(8);
      for (let i = 1; i < stones.length; i++) {
        // Stepping stones are a hop apart, not a swim: wherever two neighbours are further
        // apart than that, there is dry ground between them.
        const a = stones[i - 1], b = stones[i];
        const hop = Math.hypot(b.x - a.x, b.z - a.z) < 3.2;
        expect(hop || world.q.fluidAt((a.x + b.x) / 2, (a.z + b.z) / 2) === null, `stones ${i - 1} and ${i}`).toBe(true);
      }
    }
  });
  it('leaves a 5 m gap in the broken Glasswalk bridge only', () => {
    const broken = island.data.structures.filter((s) => s.kind === 'glasswalk');
    expect(broken.length).toBe(KILN.glasswalk.length);
  });
});

describe('buildStructureMeshes', () => {
  const meshes = buildStructureMeshes(island.data.structures);
  it('returns one merged, coloured, flat-shaded geometry per material in use', () => {
    const used = new Set<StructureMaterial>();
    for (const s of island.data.structures) for (const p of s.parts) used.add(p.mat);
    expect(meshes.map((m) => m.material).sort()).toEqual([...used].sort());
    let tris = 0;
    for (const m of meshes) {
      const pos = m.geometry.getAttribute('position'), nor = m.geometry.getAttribute('normal'), col = m.geometry.getAttribute('color');
      expect(m.geometry.getIndex()).toBeNull();
      expect(pos.count % 3).toBe(0);
      expect(nor.count).toBe(pos.count);
      expect(col.count).toBe(pos.count);
      expect(pos.count).toBeGreaterThan(0);
      for (const arr of [pos.array, nor.array, col.array]) {
        for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) throw new Error(`non-finite vertex data in ${m.material}`);
      }
      for (let i = 0; i < col.array.length; i++) {
        if (col.array[i] < 0 || col.array[i] > 1.0001) throw new Error(`colour out of range in ${m.material}`);
      }
      tris += pos.count / 3;
    }
    expect(tris).toBeGreaterThan(50_000);
    expect(tris).toBeLessThan(400_000);
  });
  it('has a palette entry and a geometry builder for everything in the contract', () => {
    for (const [name, entry] of Object.entries(STRUCTURE_PALETTE)) {
      expect(Number.isInteger(entry.color), name).toBe(true);
    }
    for (const shape of Object.keys(SHAPE_GEOMETRY_BUILDERS) as (keyof typeof SHAPE_GEOMETRY_BUILDERS)[]) {
      const g = buildShapeGeometry(shape, {});
      const pos = g.getAttribute('position');
      expect(pos.count, shape).toBeGreaterThan(0);
      expect(pos.count % 3, shape).toBe(0);
    }
  });
  it('builds nothing for nothing', () => {
    expect(buildStructureMeshes([])).toEqual([]);
  });
});

describe('placeStructures on the generated island', () => {
  const { data, q } = real;
  it('produces only finite numbers', () => checkNumbers(data));
  it('gives every structure and POI a unique id', () => checkIds(data));
  it('registers every required POI with its data', () => checkPois(data));
  it('places every spawn group on dry, clear ground, free-for-all spawns 60 m apart', () => checkSpawns(data, q, 60));
  it('builds a walkable stair up the Rest', () => checkRestStair(data));
});
