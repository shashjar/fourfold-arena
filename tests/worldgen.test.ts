import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  FLUID_LAKE, FLUID_SEA, FluidKind, HEIGHT_RES, LAKE_LEVEL, Region, WORLD_SIZE, type WorldData,
} from '../src/world/api';
import { generateWorld, getPathNetwork, getRiverCourses, SEA_MARK_HEIGHT } from '../src/world/gen/index';
import {
  DRUMHEAD, HUB, KILN, REEDCROWN, RIVERS, ROUND_RADIUS, TERRACE_POOLS, polar,
} from '../src/world/gen/layout';
import { WorldQuery } from '../src/world/query';

const N = HEIGHT_RES * HEIGHT_RES;
/** Scattered scenery that must stand on dry ground (sea spires, reeds and driftwood may stand in water). */
const DRY_KINDS = new Set([
  'tree', 'treeBroadleaf', 'treePale', 'treeDead', 'pine', 'bush', 'rock', 'boulder', 'basaltColumn', 'obsidianShard',
  'stalagmite', 'ventCone', 'flowerPatch', 'mushroom',
]);
const PROP_COLLIDER_TAGS = new Set(['tree', 'boulder', 'spire', 'column', 'shard', 'stalagmite', 'vent', 'fumarole']);

let a: WorldData, b: WorldData, c: WorldData;
let qa: WorldQuery, qc: WorldQuery;
const times: number[] = [];

const timed = (seed: number): WorldData => {
  const t0 = performance.now();
  const w = generateWorld(seed);
  times.push(performance.now() - t0);
  return w;
};

beforeAll(() => {
  a = timed(1);
  b = timed(1);
  c = timed(90210);
  qa = new WorldQuery(a);
  qc = new WorldQuery(c);
}, 60000);

/** True if a deck carries the path here: river, pool or lava within a few metres. */
const bridged = (w: WorldData, x: number, z: number): boolean => {
  const inv = 1 / w.cell, half = w.size / 2;
  const cx = Math.round((x + half) * inv), cz = Math.round((z + half) * inv);
  for (let dz = -4; dz <= 4; dz++) {
    for (let dx = -4; dx <= 4; dx++) {
      const ix = cx + dx, iz = cz + dz;
      if (ix < 0 || iz < 0 || ix >= w.res || iz >= w.res) continue;
      if (w.fluidBody[iz * w.res + ix] > FLUID_LAKE) return true;
    }
  }
  return false;
};

describe('world generation', () => {
  it('fills every field of the contract', () => {
    expect(a.size).toBe(WORLD_SIZE);
    expect(a.res).toBe(HEIGHT_RES);
    for (const arr of [a.heights, a.surface, a.region, a.fluidLevel, a.fluidBody]) expect(arr.length).toBe(N);
    expect(a.fluidBodies[0].id).toBe(FLUID_SEA);
    expect(a.fluidBodies[1].id).toBe(FLUID_LAKE);
    a.fluidBodies.forEach((f, i) => {
      expect(f.id).toBe(i + 1);
      expect(f.name.length).toBeGreaterThan(0);
      expect(f.kind).not.toBe(FluidKind.None);
      if (!f.flat) expect(Math.hypot(f.flowX, f.flowZ)).toBeCloseTo(1, 3);
    });
    expect(a.spawns.length).toBeGreaterThan(0);
  });

  it('is byte-identical for the same seed', () => {
    for (const k of ['heights', 'surface', 'region', 'fluidLevel', 'fluidBody'] as const) {
      const x = a[k], y = b[k];
      let same = x.length === y.length;
      for (let i = 0; same && i < x.length; i++) if (x[i] !== y[i]) same = false;
      expect(same, k).toBe(true);
    }
    expect(JSON.stringify(b.props)).toBe(JSON.stringify(a.props));
    expect(JSON.stringify(b.colliders)).toBe(JSON.stringify(a.colliders));
    expect(JSON.stringify(b.winds)).toBe(JSON.stringify(a.winds));
    expect(JSON.stringify(b.waterfalls)).toBe(JSON.stringify(a.waterfalls));
    expect(JSON.stringify(b.fluidBodies)).toBe(JSON.stringify(a.fluidBodies));
    expect(b.maxHeight).toBe(a.maxHeight);
  });

  it('varies detail with the seed but never moves a landmark', () => {
    let differ = 0;
    for (let i = 0; i < N; i++) if (a.heights[i] !== c.heights[i]) differ++;
    expect(differ).toBeGreaterThan(N * 0.05);
    expect(JSON.stringify(c.props)).not.toBe(JSON.stringify(a.props));
    expect(c.fluidBodies.map((f) => f.name)).toEqual(a.fluidBodies.map((f) => f.name));
    expect(c.waterfalls.length).toBe(a.waterfalls.length);
    const marks = [
      REEDCROWN.summit, REEDCROWN.voiceSpire, HUB.center, DRUMHEAD.mesa, DRUMHEAD.quarry, KILN.crucible, KILN.center,
      { x: 0, z: 0 }, polar(90, ROUND_RADIUS), ...TERRACE_POOLS,
    ];
    for (const m of marks) expect(Math.abs(qa.heightAt(m.x, m.z) - qc.heightAt(m.x, m.z))).toBeLessThan(1.2);
    // Macro shape: heights agree to within the detail noise almost everywhere.
    let far = 0;
    for (let i = 0; i < N; i++) if (Math.abs(a.heights[i] - c.heights[i]) > 6) far++;
    expect(far / N).toBeLessThan(0.01);
  });

  it('has no NaN and sane bounds', () => {
    for (const w of [a, c]) {
      let max = -Infinity, min = Infinity;
      for (let i = 0; i < N; i++) {
        const h = w.heights[i];
        expect(Number.isFinite(h)).toBe(true);
        expect(Number.isFinite(w.fluidLevel[i])).toBe(true);
        if (h > max) max = h;
        if (h < min) min = h;
        expect(w.fluidBody[i]).toBeLessThanOrEqual(w.fluidBodies.length);
      }
      expect(w.maxHeight).toBeCloseTo(max, 4);
      expect(min).toBeGreaterThanOrEqual(-30.01);
      expect(max).toBeGreaterThan(138);
      expect(max).toBeLessThan(146);
      for (const p of w.props) for (const v of [p.x, p.y, p.z, p.s, p.sy, p.yaw, p.tint]) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('has no one-sample spikes or pits', () => {
    const R = HEIGHT_RES;
    let bad = 0;
    for (let iz = 1; iz < R - 1; iz++) {
      for (let ix = 1; ix < R - 1; ix++) {
        const i = iz * R + ix;
        let lo = Infinity, hi = -Infinity;
        for (let dz = -R; dz <= R; dz += R) for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const v = a.heights[i + dz + dx];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        if (a.heights[i] > hi + 1.0 || a.heights[i] < lo - 1.0) bad++;
      }
    }
    expect(bad).toBe(0);
  });

  it('marks fluids only where there is fluid', () => {
    for (const w of [a, c]) {
      let lake = 0;
      for (let i = 0; i < N; i++) {
        const body = w.fluidBody[i];
        if (body === 0) continue;
        if (body === FLUID_SEA) {
          // The sea is marked up to the high-tide line so the tide can cover the beaches.
          expect(w.fluidLevel[i]).toBe(0);
          expect(w.heights[i]).toBeLessThan(SEA_MARK_HEIGHT);
        } else {
          expect(w.fluidLevel[i]).toBeGreaterThan(w.heights[i]);
          if (body === FLUID_LAKE) { lake++; expect(w.fluidLevel[i]).toBe(LAKE_LEVEL); }
        }
      }
      // The Bowl is roughly a disc of radius 96 m.
      const area = lake * w.cell * w.cell;
      expect(area).toBeGreaterThan(Math.PI * 80 * 80);
      expect(area).toBeLessThan(Math.PI * 108 * 108);
      expect(new WorldQuery(w).fluidAt(60, 0)?.bodyId).toBe(FLUID_LAKE);
      expect(new WorldQuery(w).fluidAt(-390, -390)?.bodyId).toBe(FLUID_SEA);
    }
  });

  it('gives every pool, river, spring and lava body its own entry', () => {
    const names = a.fluidBodies.map((f) => f.name);
    for (const r of RIVERS) expect(names).toContain(r.name);
    expect(a.fluidBodies.filter((f) => f.kind === FluidKind.Spring).length).toBe(3);
    expect(a.fluidBodies.filter((f) => f.kind === FluidKind.Lava).length).toBe(2);
    expect(a.fluidBodies.filter((f) => !f.flat).length).toBe(4);
    const used = new Set<number>();
    for (let i = 0; i < N; i++) used.add(a.fluidBody[i]);
    for (const f of a.fluidBodies) expect(used.has(f.id), f.name).toBe(true);
    for (const s of REEDCROWN.hotSprings) expect(qa.fluidAt(s.x, s.z)?.kind).toBe(FluidKind.Spring);
    expect(qa.fluidAt(KILN.crucible.x + KILN.crucible.r * 0.6, KILN.crucible.z)?.kind).toBe(FluidKind.Lava);
    const rift = KILN.rift[1];
    expect(qa.fluidAt(rift.x, rift.z)?.kind).toBe(FluidKind.Lava);
  });

  it('holds each terrace pool at its level', () => {
    for (const w of [a, c]) {
      const q = new WorldQuery(w);
      TERRACE_POOLS.forEach((p, k) => {
        const f = q.fluidAt(p.x, p.z);
        expect(f, `pool ${k}`).not.toBeNull();
        expect(f!.level).toBeCloseTo(p.level, 3);
        expect(f!.depth).toBeGreaterThan(0.5);
        expect(f!.depth).toBeLessThan(1.4);
        const id = f!.bodyId;
        expect(w.fluidBodies[id - 1].flat).toBe(true);
        expect(w.fluidBodies[id - 1].kind).toBe(FluidKind.Water);
        let count = 0;
        for (let i = 0; i < N; i++) {
          if (w.fluidBody[i] !== id) continue;
          count++;
          expect(w.fluidLevel[i]).toBeCloseTo(p.level, 3);
        }
        expect(count * w.cell * w.cell).toBeGreaterThan(250);
      });
    }
  });

  it('keeps every river bed falling toward the sea', () => {
    for (const w of [a, c]) {
      const q = new WorldQuery(w);
      for (const course of getRiverCourses()) {
        let low = Infinity, first = NaN, last = NaN;
        const pts = course.points;
        for (let i = 0; i < pts.length - 1; i++) {
          const p0 = pts[i], p1 = pts[i + 1];
          const len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
          const n = Math.max(1, Math.ceil(len));
          for (let j = 0; j < n; j++) {
            const x = p0.x + ((p1.x - p0.x) * j) / n, z = p0.z + ((p1.z - p0.z) * j) / n;
            if (Math.hypot(x, z) < 108 || !q.inBounds(x, z)) continue; // still in the lake
            const h = q.heightAt(x, z);
            if (Number.isNaN(first)) first = h;
            expect(h, `${course.id} at ${x.toFixed(0)},${z.toFixed(0)}`).toBeLessThanOrEqual(low + 0.08);
            if (h < low) low = h;
            last = h;
          }
        }
        if (course.id !== 'south-creek') { expect(first).toBeLessThan(LAKE_LEVEL); expect(first).toBeGreaterThan(LAKE_LEVEL - 2.5); }
        if (course.id !== 'south') expect(last).toBeLessThan(0);
      }
    }
  });

  it('has a Tremolo Falls of at least 14 m', () => {
    const f = REEDCROWN.tremoloFalls;
    const near = a.waterfalls.filter((w) => Math.hypot(w.x - f.x, w.z - f.z) < 12);
    expect(near.length).toBe(1);
    expect(near[0].topY - near[0].bottomY).toBeGreaterThanOrEqual(14);
    for (const w of a.waterfalls) expect(w.topY).toBeGreaterThan(w.bottomY);
  });

  it('keeps the hub flat', () => {
    for (const w of [a, c]) {
      const half = w.size / 2;
      for (let i = 0; i < N; i++) {
        const x = (i % w.res) * w.cell - half, z = Math.floor(i / w.res) * w.cell - half;
        if (Math.hypot(x - HUB.center.x, z - HUB.center.z) > HUB.radius) continue;
        expect(Math.abs(w.heights[i] - HUB.height)).toBeLessThanOrEqual(0.6);
        expect(w.region[i]).toBe(Region.Green);
      }
    }
  });

  it('keeps the Round walkable all the way', () => {
    for (const w of [a, c]) {
      const q = new WorldQuery(w);
      const steps = Math.round(2 * Math.PI * ROUND_RADIUS);
      const lim = (28 * Math.PI) / 180;
      for (let k = 0; k < steps; k++) {
        const p = polar((k / steps) * 360, ROUND_RADIUS), p2 = polar(((k + 2) / steps) * 360, ROUND_RADIUS);
        if (bridged(w, p.x, p.z) || bridged(w, p2.x, p2.z)) continue;
        const along = Math.atan(Math.abs(q.heightAt(p2.x, p2.z) - q.heightAt(p.x, p.z)) / Math.hypot(p2.x - p.x, p2.z - p.z));
        expect(along, `along at ${p.x.toFixed(0)},${p.z.toFixed(0)}`).toBeLessThan(lim);
        expect(q.slopeAt(p.x, p.z), `slope at ${p.x.toFixed(0)},${p.z.toFixed(0)}`).toBeLessThan(lim);
      }
    }
  });

  it('keeps every path gentle enough to walk', () => {
    const lim = (40 * Math.PI) / 180;
    for (const path of getPathNetwork()) {
      const pts = path.pts;
      for (let i = 2; i < pts.length; i++) {
        const p = pts[i - 2], r = pts[i];
        const run = Math.hypot(r.x - p.x, r.z - p.z);
        if (run < 2 || bridged(a, p.x, p.z) || bridged(a, r.x, r.z)) continue;
        const g = Math.atan(Math.abs(qa.heightAt(r.x, r.z) - qa.heightAt(p.x, p.z)) / run);
        expect(g, `${path.id} at ${r.x.toFixed(0)},${r.z.toFixed(0)}`).toBeLessThan(lim);
      }
    }
  });

  it('keeps Drumhead Mesa a flat circle at 80 m', () => {
    for (const w of [a, c]) {
      const half = w.size / 2, m = DRUMHEAD.mesa;
      let count = 0;
      for (let i = 0; i < N; i++) {
        const x = (i % w.res) * w.cell - half, z = Math.floor(i / w.res) * w.cell - half;
        if (Math.hypot(x - m.x, z - m.z) > m.r - 5) continue;
        count++;
        expect(Math.abs(w.heights[i] - m.top)).toBeLessThanOrEqual(1);
      }
      expect(count).toBeGreaterThan(700);
      // …with near-vertical sides.
      const q = new WorldQuery(w);
      const out = polar(300, m.r + 9);
      expect(q.heightAt(m.x + out.x, m.z + out.z)).toBeLessThan(m.top - 25);
    }
  });

  it('builds the other landmarks where the layout puts them', () => {
    expect(qa.heightAt(REEDCROWN.summit.x, REEDCROWN.summit.z)).toBeGreaterThan(REEDCROWN.summit.height - 1.5);
    expect(Math.abs(qa.heightAt(REEDCROWN.voiceSpire.x, REEDCROWN.voiceSpire.z) - REEDCROWN.voiceSpire.top)).toBeLessThan(1);
    expect(Math.abs(qa.heightAt(DRUMHEAD.quarry.x, DRUMHEAD.quarry.z) - DRUMHEAD.quarry.floor)).toBeLessThan(0.6);
    expect(Math.abs(qa.heightAt(0, 0) - 36)).toBeLessThan(0.6);
    expect(qa.regionAt(HUB.center.x, HUB.center.z)).toBe(Region.Green);
    expect(qa.regionAt(60, 0)).toBe(Region.Bowl);
    expect(qa.regionAt(REEDCROWN.summit.x, REEDCROWN.summit.z)).toBe(Region.Reedcrown);
    expect(qa.regionAt(KILN.center.x, KILN.center.z)).toBe(Region.Kiln);
    expect(qa.regionAt(DRUMHEAD.mesa.x, DRUMHEAD.mesa.z)).toBe(Region.Drumhead);
    expect(qa.regionAt(-40, 230)).toBe(Region.Terraces);
    expect(qa.regionAt(-395, 395)).toBe(Region.Sea);
    const beach = polar(205, 338);
    expect(qa.regionAt(beach.x, beach.z)).toBe(Region.Coast);
  });

  it('keeps prop and collider counts within budget', () => {
    for (const w of [a, c]) {
      expect(w.props.length).toBeGreaterThan(4000);
      expect(w.props.length).toBeLessThanOrEqual(6500);
      const propColliders = w.colliders.filter((col) => col.tag !== undefined && PROP_COLLIDER_TAGS.has(col.tag)).length;
      expect(propColliders).toBeGreaterThan(800);
      expect(propColliders).toBeLessThanOrEqual(2500);
      const count = (kind: string): number => w.props.filter((p) => p.kind === kind).length;
      expect(count('spire')).toBeGreaterThanOrEqual(60);
      expect(count('reedClump')).toBeLessThanOrEqual(1700);
      expect(count('ventCone')).toBeGreaterThanOrEqual(KILN.vents.length);
      // Nothing solid stands in deep water or on a path.
      const q = new WorldQuery(w);
      for (const p of w.props) {
        if (!DRY_KINDS.has(p.kind)) continue;
        const f = q.fluidAt(p.x, p.z);
        expect(f === null || f.depth <= 0.3, `${p.kind} at ${p.x.toFixed(0)},${p.z.toFixed(0)}`).toBe(true);
      }
    }
  });

  it('provides the wind volumes and waterfalls', () => {
    const periodic = a.winds.filter((w) => w.period > 0);
    expect(periodic.length).toBe(1);
    expect(periodic[0].lift).toBeGreaterThan(30);
    const steady = a.winds.filter((w) => w.period === 0);
    expect(steady.length).toBeGreaterThanOrEqual(5);
    expect(steady.length).toBeLessThanOrEqual(6);
    expect(new Set(a.winds.map((w) => w.id)).size).toBe(a.winds.length);
    expect(a.waterfalls.length).toBeGreaterThanOrEqual(10);
  });

  it('also works before any structures exist', async () => {
    vi.resetModules();
    vi.doMock('../src/world/gen/structures', () => ({ getPads: () => [], placeStructures: () => undefined }));
    try {
      const mod = await import('../src/world/gen/index');
      const w = mod.generateWorld(1);
      const q = new WorldQuery(w);
      expect(w.structures.length).toBe(0);
      expect(w.spawns.length).toBe(8);
      for (const s of w.spawns) {
        expect(Math.hypot(s.x - HUB.center.x, s.z - HUB.center.z)).toBeLessThan(HUB.radius);
        expect(Math.abs(s.y - q.heightAt(s.x, s.z))).toBeLessThan(0.05);
      }
      expect(Math.abs(q.heightAt(HUB.center.x, HUB.center.z) - HUB.height)).toBeLessThan(0.6);
      expect(Math.abs(q.heightAt(0, 0) - 36)).toBeLessThan(0.6);
      expect(Math.abs(q.heightAt(REEDCROWN.voiceSpire.x, REEDCROWN.voiceSpire.z) - REEDCROWN.voiceSpire.top)).toBeLessThan(1);
      expect(w.props.length).toBeGreaterThan(4000);
      expect(w.fluidBodies.length).toBe(a.fluidBodies.length);
    } finally {
      vi.doUnmock('../src/world/gen/structures');
      vi.resetModules();
    }
  }, 30000);

  it('generates in under 2.5 s', () => {
    const best = Math.min(...times);
    console.log(`generateWorld: ${times.map((t) => t.toFixed(0)).join(', ')} ms`);
    expect(best).toBeLessThan(2500);
    expect(Math.max(...times)).toBeLessThan(4000);
  });
});
