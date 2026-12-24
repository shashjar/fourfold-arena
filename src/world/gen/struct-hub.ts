// Tuning Green: the walled meadow on the lake shore where everyone starts.

import { TAU } from '../../core/math';
import { Surface } from '../api';
import { lookYaw, yawToward, type Kit, type Mat, type Site } from './kit';
import { HUB, REST, ROUND_RADIUS } from './layout';
import {
  HUB_GATE_ANGLE, HUB_LAKE_GAP, HUB_LAKEWARD, HUB_TOWERS, HUB_WALL_RADIUS, hubPoint, hubPolar, WIND_YAW,
} from './struct-plan';
import { buildTower } from './struct-towers';

const CLOTHS: Mat[] = ['clothRed', 'clothGold', 'clothWhite', 'clothBlue'];

/** Half-width of the three gates (the Round, twice, and Cove Pass), as an angle at the hub centre. */
const GATE_HALF = 3.7 / HUB_WALL_RADIUS;

// ---- Boundary wall ---------------------------------------------------------------

/** A round pier that ends a run of wall; `lamp` puts a lantern on it. Returns the lantern position, if any. */
const wallPier = (site: Site, id: string, angle: number, lamp: boolean): void => {
  const p = hubPolar(angle, HUB_WALL_RADIUS);
  const k = site.struct(id, 'wall', p.x, p.z, { yaw: yawToward(HUB.center.x - p.x, HUB.center.z - p.z) });
  k.footing(0, 0, 0, 1.0, 1.2, 0.25, 'drystoneDark', 10);
  k.drum(0, 0.25, 0, 0.86, 0.72, 2.1, 2, 'drystone', { segments: 8 });
  k.cyl(0, 2.35, 0, 1.75, 0.2, 'drystoneDark', { segments: 8 });
  if (lamp) {
    k.cyl(0, 2.55, 0, 0.5, 0.42, 'glowAmber', { segments: 6, taper: 0.9 });
    k.cone(0, 2.97, 0, 1.0, 0.5, 'verdigris', { segments: 6 });
    k.ball(0, 3.42, 0, 0.16, 'bronze', { segments: 5 });
    site.poi('lantern', `${id}:lamp`, 'Lantern', p.x, k.oy + 2.76, p.z, 9);
  } else {
    k.dome(0, 2.55, 0, 1.3, 0.6, 'verdigris', { segments: 8 });
    k.ball(0, 3.1, 0, 0.2, 'bronze', { segments: 5 });
  }
};

/** One run of the low drystone wall between two angles (radians from lakeward). */
const wallRun = (site: Site, id: string, a0: number, a1: number): void => {
  const arc = Math.abs(a1 - a0) * HUB_WALL_RADIUS;
  const n = Math.max(1, Math.round(arc / 5.2));
  const mid = hubPolar((a0 + a1) / 2, HUB_WALL_RADIUS);
  const k = site.struct(id, 'wall', mid.x, mid.z);
  for (let i = 0; i < n; i++) {
    const aa = a0 + ((a1 - a0) * i) / n, ab = a0 + ((a1 - a0) * (i + 1)) / n;
    const pa = hubPolar(aa, HUB_WALL_RADIUS), pb = hubPolar(ab, HUB_WALL_RADIUS);
    const cx = (pa.x + pb.x) / 2, cz = (pa.z + pb.z) / 2;
    const len = Math.hypot(pb.x - pa.x, pb.z - pa.z) + 0.12;
    const gy = Math.min(site.ground(pa.x, pa.z), site.ground(pb.x, pb.z), site.ground(cx, cz));
    const top = Math.max(site.ground(pa.x, pa.z), site.ground(pb.x, pb.z), site.ground(cx, cz));
    const h = top - gy + 1.02 + ((i * 7) % 3) * 0.06;
    // Kit frame: X along the wall.
    const s = k.sub(cx - k.ox, gy - k.oy, cz - k.oz, Math.atan2(-(pb.z - pa.z), pb.x - pa.x), gy - k.oy);
    s.box(0, -0.6, 0, len, h + 0.6, 0.86, 'drystone');
    s.box(0, h, 0, len, 0.2, 1.02, 'drystoneDark');
    s.colBox(0, (h + 0.2 - 0.6) / 2, 0, len / 2, (h + 0.8) / 2, 0.5, Surface.Stone, { tag: 'wall' });
  }
};

const buildWall = (site: Site): void => {
  const towerHalf = (HUB_TOWERS[0].r + 0.5) / HUB_WALL_RADIUS;
  const front = HUB_LAKE_GAP + 0.06 + towerHalf;
  const gate = HUB_GATE_ANGLE;
  // Front runs, from each gate tower round to the gates of the Round.
  wallRun(site, 'hub:wall:front-right', front, gate - GATE_HALF);
  wallRun(site, 'hub:wall:front-left', -front, -(gate - GATE_HALF));
  // The long back run, broken where Cove Pass leaves the green on the side away from the lake.
  const b0 = gate + GATE_HALF, b1 = TAU - (gate + GATE_HALF);
  const back = Math.PI;
  wallRun(site, 'hub:wall:back-0', b0, (b0 + back - GATE_HALF) / 2);
  wallRun(site, 'hub:wall:back-1', (b0 + back - GATE_HALF) / 2, back - GATE_HALF);
  wallRun(site, 'hub:wall:back-2', back + GATE_HALF, (back + GATE_HALF + b1) / 2);
  wallRun(site, 'hub:wall:back-3', (back + GATE_HALF + b1) / 2, b1);
  // Gate piers with lanterns.
  wallPier(site, 'hub:gate:right-a', gate - GATE_HALF, true);
  wallPier(site, 'hub:gate:right-b', gate + GATE_HALF, false);
  wallPier(site, 'hub:gate:left-a', -(gate - GATE_HALF), true);
  wallPier(site, 'hub:gate:left-b', -(gate + GATE_HALF), false);
  wallPier(site, 'hub:gate:back-a', back - GATE_HALF, true);
  wallPier(site, 'hub:gate:back-b', back + GATE_HALF, true);
};

// ---- The Gong ----------------------------------------------------------------------

const buildGong = (site: Site): void => {
  const { x, z } = HUB.gong;
  const k = site.struct('hub:gong', 'gong', x, z, { yaw: yawToward(HUB.center.x - x, HUB.center.z - z), name: 'The Gong' });
  // Plinth.
  k.cyl(0, -0.6, 0, 7.6, 0.75, 'drystoneDark', { segments: 16, taper: 0.97 });
  k.cyl(0, 0.15, 0, 6.8, 0.2, 'drystone', { segments: 16 });
  k.colCyl(0, -0.6, 0, 3.4, 0.95, Surface.Stone);
  const base = 0.35;
  // Two A-frames of weathered timber carrying a round beam.
  const beamY = 4.7;
  for (const sx of [-2.35, 2.35]) {
    for (const sz of [-1.0, 1.0]) {
      k.beam(sx, base, sz, sx, beamY, 0, 0.3, 'wood', { round: true, segments: 6, taper: 0.8 });
      k.cyl(sx, base - 0.05, sz, 0.56, 0.3, 'bronze', { segments: 6, taper: 0.8 });
      k.colCyl(sx, base, sz * 0.6, 0.2, beamY - base, Surface.Wood, { noProjectile: true });
    }
    k.beam(sx, 2.0, -0.59, sx, 2.0, 0.59, 0.16, 'woodDark');
  }
  k.beam(-3.0, beamY, 0, 3.0, beamY, 0, 0.4, 'wood', { round: true, segments: 7 });
  k.disc(-3.02, beamY, 0, 0.62, 0.12, 'bronze', -Math.PI / 2, 8);
  k.disc(3.02, beamY, 0, 0.62, 0.12, 'bronze', Math.PI / 2, 8);
  // The disc, its rim and boss.
  const cy = 2.55;
  k.disc(0, cy, 0, 3.0, 0.14, 'bronze', 0, 18);
  k.torus(0, cy, -0.09, 3.1, 0.18, 'copper', { pitch: Math.PI / 2, segments: 18 });
  k.part('dome', 0, cy, 0.06, 0.86, 0.26, 0.86, 'copper', { pitch: Math.PI / 2, segments: 10 });
  k.part('dome', 0, cy, -0.06, 0.86, 0.26, 0.86, 'copper', { pitch: -Math.PI / 2, segments: 10 });
  k.torus(0, cy, 0.02, 1.9, 0.07, 'copper', { pitch: Math.PI / 2, segments: 14 });
  for (const sx of [-0.95, 0.95]) k.beam(sx, cy + 1.18, 0, sx * 1.25, beamY - 0.1, 0, 0.07, 'woodDark', { round: true, segments: 4 });
  k.colBox(0, cy, 0, 1.52, 1.52, 0.14, Surface.Bronze, { tag: 'gong' });
  // Pennants and a mallet on its rack.
  k.pennant(-2.9, beamY - 0.45, 0, WIND_YAW - k.yaw, 1.3, 0.6, 'clothRed');
  k.pennant(2.9, beamY - 0.45, 0, WIND_YAW - k.yaw, 1.3, 0.6, 'clothGold');
  k.cyl(2.2, base, 2.2, 0.14, 1.1, 'wood', { segments: 5 });
  k.cyl(3.0, base, 2.2, 0.14, 1.1, 'wood', { segments: 5 });
  k.beam(1.95, base + 1.08, 2.2, 3.5, base + 1.2, 2.2, 0.1, 'woodDark', { round: true, segments: 5 });
  k.ball(3.4, base + 0.98, 2.2, 0.42, 'clothWhite', { segments: 6 });
  site.poi('gong', 'hub:gong', 'The Gong', x, k.oy + cy, z, 4.5, { tag: 'gong' });
};

// ---- The Duel Ring -------------------------------------------------------------------

const buildDuelRing = (site: Site): void => {
  const { x, z, r } = HUB.duelRing;
  const k = site.struct('hub:duel-ring', 'duelRing', x, z, { yaw: yawToward(HUB.center.x - x, HUB.center.z - z), name: 'The Duel Ring' });
  k.cyl(0, -0.8, 0, (r + 0.75) * 2, 1.0, 'drystoneDark', { segments: 28 });
  k.cyl(0, -0.8, 0, r * 2, 1.2, 'drystone', { segments: 28 });
  k.colCyl(0, -0.8, 0, r + 0.75, 1.0, Surface.Stone);
  k.colCyl(0, -0.8, 0, r, 1.2, Surface.Stone, { tag: 'duelRing' });
  // Inlays (flush with the floor).
  k.ring(0, 0.38, 0, (r - 1.6) * 2, 0.04, 0.955, 'bronze', { segments: 28 });
  k.ring(0, 0.38, 0, 7.4, 0.04, 0.8, 'tile', { segments: 20 });
  k.cyl(0, 0.38, 0, 2.4, 0.04, 'bronze', { segments: 14 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    k.box(Math.sin(a) * (r - 3.4), 0.38, Math.cos(a) * (r - 3.4), 0.5, 0.04, 2.4, i % 2 ? 'tile' : 'plaster', { yaw: a });
  }
  // Eight marker posts on the kerb.
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * TAU;
    const px = Math.sin(a) * (r + 0.38), pz = Math.cos(a) * (r + 0.38);
    k.cyl(px, 0.2, pz, 0.5, 0.36, 'drystoneDark', { segments: 6 });
    k.cyl(px, 0.5, pz, 0.2, 2.5, 'wood', { segments: 5, taper: 0.8 });
    k.cyl(px, 2.95, pz, 0.3, 0.16, 'bronze', { segments: 6 });
    k.ball(px, 3.08, pz, 0.24, 'bronze', { segments: 6 });
    k.pennant(px, 2.55, pz, WIND_YAW - k.yaw, 1.1, 0.55, CLOTHS[i % 4]);
    k.colCyl(px, 0.2, pz, 0.16, 3.0, Surface.Wood, { noProjectile: true });
  }
  site.poi('duelRing', 'hub:duel-ring', 'The Duel Ring', x, k.oy + 0.4, z, r, { radius: r });
};

// ---- Lesson stones, dummies, the Tuning Rose ---------------------------------------------

/** Angle (from lakeward) of the middle of the lesson-stone arc, and the step between stones. */
const LESSON_ARC_MID = 2.86;
const LESSON_ARC_STEP = 0.148;

const buildLessonStones = (site: Site): void => {
  for (let i = 0; i < 8; i++) {
    const a = LESSON_ARC_MID + (i - 3.5) * LESSON_ARC_STEP;
    const p = hubPolar(a, HUB.lessonArcRadius);
    const k = site.struct(`hub:lesson:${i}`, 'lessonStone', p.x, p.z, { yaw: yawToward(HUB.center.x - p.x, HUB.center.z - p.z), name: `Lesson Stone ${i + 1}` });
    const h = 2.3 + (i % 3) * 0.14;
    k.cyl(0, -0.5, 0, 2.0, 0.68, 'drystoneDark', { segments: 8, taper: 0.9 });
    k.part('cylinder', 0, -0.2, 0, 1.36, h + 0.2, 0.74, 'limestone', { segments: 5, taper: 0.76, yaw: 0.31, roll: ((i * 5) % 3 - 1) * 0.02 });
    // A bronze plate with one stud per lesson learned so far, and a band in the stone's colour.
    k.box(0, 0.95, 0.3, 0.7, 0.86, 0.06, 'bronze', { pitch: -0.05 });
    k.box(0, 0.66, 0.34, 0.86, 0.14, 0.08, CLOTHS[i % 4], { pitch: -0.05 });
    for (let j = 0; j <= i; j++) {
      k.ball(-0.22 + (j % 4) * 0.146, 1.52 - Math.floor(j / 4) * 0.2, 0.3, 0.09, 'copper', { segments: 4 });
    }
    if (i < 4) k.ball(0, h - 0.08, 0, 0.34, 'bronze', { segments: 6 });
    else k.disc(0, h + 0.2, 0, 0.5, 0.07, 'bronze', 0, 8);
    k.colCyl(0, -0.5, 0, 0.56, h + 0.5, Surface.Stone, { tag: `lesson:${i}` });
    site.poi('lessonStone', `hub:lesson:${i}`, `Lesson Stone ${i + 1}`, p.x, k.oy + 1.2, p.z, 2.6, { lesson: i });
  }
};

const buildDummies = (site: Site): void => {
  HUB.dummies.forEach((d, i) => {
    const k = site.struct(`hub:dummy-ring:${i}`, 'trainingCircle', d.x, d.z);
    k.ring(0, -0.2, 0, 4.2, 0.26, 0.86, 'drystoneDark', { segments: 14 });
    site.poi('dummy', `hub:dummy:${i}`, 'Training Dummy', d.x, k.oy, d.z, 2.5, { index: i, yaw: lookYaw(d.x, d.z, HUB.center.x, HUB.center.z) });
  });
};

/** Centre of the Tuning Rose (the tiled medallion new arrivals stand on), lakeward of the hub centre. */
const ROSE = hubPoint(7, 0);

const buildRose = (site: Site): void => {
  const k = site.struct('hub:rose', 'mural', ROSE.x, ROSE.z, { yaw: yawToward(HUB_LAKEWARD.x, HUB_LAKEWARD.z), name: 'The Tuning Rose' });
  k.ring(0, -0.04, 0, 13.4, 0.09, 0.9, 'plaster', { segments: 24 });
  k.ring(0, -0.04, 0, 8.6, 0.09, 0.86, 'tile', { segments: 20 });
  k.cyl(0, -0.04, 0, 2.6, 0.1, 'bronze', { segments: 14 });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    k.box(Math.sin(a) * 5.1, -0.03, Math.cos(a) * 5.1, i % 3 === 0 ? 0.9 : 0.5, 0.09, 1.5, i % 3 === 0 ? 'bronze' : 'tile', { yaw: a });
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + TAU / 8;
    k.box(Math.sin(a) * 2.6, -0.03, Math.cos(a) * 2.6, 0.4, 0.09, 1.9, 'plaster', { yaw: a });
  }
};

// ---- Piers -------------------------------------------------------------------------

/**
 * A timber pier on piles from (x, z) out along (dx, dz): it steps down from the bank to just
 * above the water and ends in a broad head with a mooring bell. Returns the end point.
 */
export function buildPier(site: Site, id: string, x: number, z: number, dx: number, dz: number,
  o: { name?: string; minLen?: number; maxLen?: number; width?: number; lanterns?: boolean } = {}): { x: number; z: number; y: number } {
  const l = Math.hypot(dx, dz) || 1;
  dx /= l; dz /= l;
  const width = o.width ?? 3;
  const maxLen = o.maxLen ?? 36, minLen = o.minLen ?? 18;
  // Find the water's edge.
  let shore = -1, level = 0;
  for (let s = 0; s <= maxLen; s += 0.5) {
    const f = site.fluid(x + dx * s, z + dz * s);
    if (f) { shore = s; level = f.level; break; }
  }
  const length = shore < 0 ? minLen : Math.min(maxLen, Math.max(minLen, shore + 14));
  const y0 = site.ground(x, z);
  const k = site.struct(id, 'pier', x, z, { y: y0, yaw: yawToward(dx, dz), name: o.name });
  const segLen = 2;
  const n = Math.round(length / segLen);
  // Deck height (local): one step up from the bank, then down toward the water a step at a
  // time, always clear of the ground.
  const yEnd = shore < 0 ? -Infinity : level + 0.75 - y0;
  let prevY = 0;
  for (let i = 0; i < n; i++) {
    const s = (i + 0.5) * segLen;
    const wx = x + dx * s, wz = z + dz * s;
    const bed = site.ground(wx, wz) - y0;
    const target = Math.max(yEnd, bed + 0.3);
    let y = i === 0 ? bed + 0.3 : Math.max(prevY - 0.36, Math.min(prevY + 0.36, target));
    y = Math.max(y, bed + 0.26);
    prevY = y;
    const g = k.onGround(bed);
    g.box(0, y - 0.24, s, width, 0.24, segLen + 0.06, 'wood');
    g.colBox(0, y - 0.12, s, width / 2, 0.12, segLen / 2 + 0.03, Surface.Wood, { tag: 'pier' });
    // A bearer under each bay, and piles wherever the deck stands clear of the ground.
    g.box(0, y - 0.46, s, width + 0.3, 0.22, 0.24, 'woodDark');
    if (i % 2 === 1 && y - bed > 0.55) {
      for (const side of [-1, 1]) {
        const px = side * (width / 2 - 0.1);
        const pb = Math.min(site.ground(k.wx(px, s), k.wz(px, s)) - y0, y - 0.5) - 0.8;
        g.cyl(px, pb, s, 0.34, y + 0.55 - pb, 'woodDark', { segments: 6, taper: 0.85 });
        g.colCyl(px, pb, s, 0.17, y + 0.55 - pb, Surface.Wood, { noProjectile: true });
      }
    }
  }
  // Pier head: a broad landing, two mooring posts, a bell under an arch of timber.
  const hs = n * segLen + 1.5;
  const hy = prevY;
  const bedH = site.ground(x + dx * hs, z + dz * hs) - y0;
  const g = k.onGround(bedH);
  g.box(0, hy - 0.24, hs, width + 3.4, 0.24, 3.1, 'wood');
  g.colBox(0, hy - 0.12, hs, (width + 3.4) / 2, 0.12, 1.55, Surface.Wood, { tag: 'pier' });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const px = sx * (width / 2 + 1.5), pz = hs + sz * 1.35;
      const pb = Math.min(site.ground(k.wx(px, pz), k.wz(px, pz)) - y0, hy - 0.5) - 0.8;
      g.cyl(px, pb, pz, 0.4, hy + 0.9 - pb, 'woodDark', { segments: 6, taper: 0.85 });
      g.colCyl(px, pb, pz, 0.2, hy + 0.9 - pb, Surface.Wood, { noProjectile: true });
      g.cyl(px, hy + 0.86, pz, 0.46, 0.12, 'bronze', { segments: 6 });
    }
  }
  g.beam(-0.8, hy, hs + 1.2, -0.45, hy + 2.3, hs + 1.2, 0.16, 'wood');
  g.beam(0.8, hy, hs + 1.2, 0.45, hy + 2.3, hs + 1.2, 0.16, 'wood');
  g.beam(-0.75, hy + 2.3, hs + 1.2, 0.75, hy + 2.3, hs + 1.2, 0.2, 'wood');
  g.bell(0, hy + 1.35, hs + 1.2, 0.6, 0.66, 'bronze', { segments: 8 });
  g.cyl(0, hy + 2.0, hs + 1.2, 0.05, 0.3, 'woodDark', { segments: 4 });
  if (o.lanterns !== false) {
    for (const sx of [-1, 1]) {
      const lamp = k.lanternPost(sx * (width / 2 + 0.5), 0, 1.0, 2.4);
      site.poi('lantern', `${id}:lamp:${sx > 0 ? 'r' : 'l'}`, 'Lantern', lamp.x, lamp.y, lamp.z, 8);
    }
  }
  return { x: x + dx * hs, z: z + dz * hs, y: y0 + hy };
}

// ---- Lanterns ------------------------------------------------------------------------

const buildLanterns = (site: Site): void => {
  const k = site.struct('hub:lanterns', 'lantern', HUB.center.x, HUB.center.z);
  const spots: { x: number; z: number }[] = [];
  // Along the Round where it crosses the green, alternating sides.
  const hubBearing = Math.atan2(HUB.center.x, -HUB.center.z);
  [-0.2, -0.1, 0, 0.1, 0.2].forEach((db, i) => {
    const b = hubBearing + db;
    const r = ROUND_RADIUS + (i % 2 ? 3.6 : -3.6);
    spots.push({ x: Math.sin(b) * r, z: -Math.cos(b) * r });
  });
  // Flanking the gong, and at the corners of the duel ring's approach.
  const gr = yawToward(HUB.center.x - HUB.gong.x, HUB.center.z - HUB.gong.z);
  for (const s of [-1, 1]) spots.push({ x: HUB.gong.x + Math.cos(gr) * s * 4.6 + Math.sin(gr) * 1.2, z: HUB.gong.z - Math.sin(gr) * s * 4.6 + Math.cos(gr) * 1.2 });
  const dr = yawToward(HUB.center.x - HUB.duelRing.x, HUB.center.z - HUB.duelRing.z);
  for (const s of [-1, 1]) {
    const d = HUB.duelRing.r + 2.2;
    spots.push({ x: HUB.duelRing.x + Math.sin(dr + s * 0.42) * d, z: HUB.duelRing.z + Math.cos(dr + s * 0.42) * d });
  }
  spots.forEach((p, i) => {
    const gy = site.ground(p.x, p.z) - k.oy;
    const lamp = k.onGround(gy).lanternPost(p.x - k.ox, gy, p.z - k.oz, 2.6);
    site.poi('lantern', `hub:lamp:${i}`, 'Lantern', lamp.x, lamp.y, lamp.z, 9);
  });
};

// ---- Assembly --------------------------------------------------------------------------

export function buildHub(site: Site): void {
  for (const t of HUB_TOWERS) buildTower(site, t);
  buildWall(site);
  buildGong(site);
  buildDuelRing(site);
  buildLessonStones(site);
  buildDummies(site);
  buildRose(site);
  buildPier(site, 'hub:pier', HUB.pierStart.x, HUB.pierStart.z, HUB_LAKEWARD.x, HUB_LAKEWARD.z, { name: 'Green Pier' });
  buildLanterns(site);

  const cy = site.ground(HUB.center.x, HUB.center.z);
  site.poi('hub', 'hub:green', 'Tuning Green', HUB.center.x, cy, HUB.center.z, HUB_WALL_RADIUS, { spawnGroup: 'hub' });

  // Twelve arrivals in a ring on the Tuning Rose, all facing the lake and the Rest.
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU + TAU / 24;
    let x = ROSE.x + Math.cos(a) * 5.2, z = ROSE.z + Math.sin(a) * 5.2;
    const ok = (px: number, pz: number): boolean => site.isDry(px, pz) && !site.blocked(px, site.ground(px, pz), pz, 0.6);
    const spot = site.search(x, z, 12, ok, 1.5);
    if (spot) { x = spot.x; z = spot.z; }
    site.spawn(x, site.ground(x, z), z, lookYaw(x, z, REST.x, REST.z), 'hub');
  }
}
