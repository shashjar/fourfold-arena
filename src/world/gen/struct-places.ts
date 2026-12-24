// Smaller places: the Half-Cast Quarry, the Knuckles' arches, the Fretstones, the Treble
// Stair, the Kiln vents, the Bellows' wind harp, the four region camps, Hush Grove and the
// wreck in Lowing Cove.

import { TAU } from '../../core/math';
import { SEA_LEVEL, Surface } from '../api';
import { lookYaw, rotateYPR, yawToward, type Kit, type Mat, type Site } from './kit';
import { BELLOWS, DRUMHEAD, HUSH_GROVE, KILN, LOWING_COVE, REEDCROWN, type P2 } from './layout';
import { getPathNetwork } from './paths';
import { buildPier } from './struct-hub';
import { CAMP_SITES, FRETSTONE_SITES, KNUCKLE_ARCHES, outward, QUARRY_BELLS, WIND_YAW, type CampSite } from './struct-plan';

// ---- Half-Cast Quarry -------------------------------------------------------------

/** A timber derrick whose boom reaches toward local +X. */
const crane = (k: Kit, lx: number, lz: number, yaw: number, mastH: number, reach: number, hookY: number): void => {
  const c = k.sub(lx, k.groundAt(lx, lz), lz, yaw, k.groundAt(lx, lz));
  c.box(0, -0.2, 0, 3.2, 0.4, 0.5, 'woodDark');
  c.box(0, -0.2, 0, 0.5, 0.4, 3.2, 'woodDark');
  c.beam(0, 0, 0, 0.25, mastH, 0, 0.5, 'wood', { round: true, segments: 6, taper: 0.75 });
  c.colCyl(0, 0, 0, 0.32, mastH, Surface.Wood);
  const tipX = reach, tipY = mastH + 1.6;
  c.beam(0.15, mastH * 0.62, 0, tipX, tipY, 0, 0.34, 'wood', { round: true, segments: 6, taper: 0.8 });
  c.beam(0.25, mastH, 0, tipX, tipY, 0, 0.08, 'woodDark', { round: true, segments: 4 });
  for (const s of [-1, 1]) c.beam(0.25, mastH, 0, -2.6, 0, s * 2.4, 0.08, 'woodDark', { round: true, segments: 4 });
  c.beam(-0.9, 0.2, 0, 0.1, 2.4, 0, 0.2, 'woodDark');
  // Winch drum, rope and hook.
  c.part('cylinder', -0.55, 1.1, -0.45, 0.7, 0.9, 0.7, 'wood', { pitch: Math.PI / 2, segments: 8 });
  c.part('cylinder', -0.55, 1.1, -0.5, 0.82, 0.1, 0.82, 'bronze', { pitch: Math.PI / 2, segments: 8 });
  c.part('cylinder', -0.55, 1.1, 0.4, 0.82, 0.1, 0.82, 'bronze', { pitch: Math.PI / 2, segments: 8 });
  c.cyl(tipX, hookY + 0.5, 0, 0.07, tipY - hookY - 0.5, 'woodDark', { segments: 4 });
  c.torus(tipX - 0.06, hookY + 0.28, 0, 0.56, 0.12, 'bronze', { pitch: Math.PI / 2, yaw: Math.PI / 2, segments: 8 });
  c.ball(tipX, tipY - 0.2, 0, 0.4, 'bronze', { segments: 6 });
};

/** A timber scaffold: four posts, two plank floors on one side, braces and a gangplank you can walk up. */
const scaffold = (k: Kit, lx: number, lz: number, yaw: number, w: number, h: number): void => {
  const gy = k.groundAt(lx, lz);
  const s = k.sub(lx, gy, lz, yaw, gy);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      s.cyl(sx * w / 2, -0.4, sz * 1.1, 0.22, h + 0.4 + (sx + sz) * 0.2, 'wood', { segments: 5, taper: 0.85 });
      s.colCyl(sx * w / 2, 0, sz * 1.1, 0.13, h, Surface.Wood, { noProjectile: true });
    }
    s.beam(sx * w / 2, 0.2, -1.1, sx * w / 2, 2.3, 1.1, 0.12, 'woodDark');
  }
  for (const [y, d] of [[2.4, 2.4], [4.6, 1.5]] as [number, number][]) {
    if (y > h - 0.3) continue;
    s.box(0, y - 0.14, 0, w + 0.5, 0.14, d, 'wood');
    s.colBox(0, y - 0.07, 0, (w + 0.5) / 2, 0.07, d / 2, Surface.Wood, { tag: 'scaffold' });
    s.beam(-w / 2, y - 0.3, -1.1, w / 2, y - 0.3, -1.1, 0.14, 'woodDark');
    s.beam(-w / 2, y - 0.3, 1.1, w / 2, y - 0.3, 1.1, 0.14, 'woodDark');
  }
  s.beam(-w / 2, 2.5, 1.1, w / 2, 4.3, 1.1, 0.1, 'woodDark');
  // Gangplank up to the first floor: a pitched board with stepped footing.
  const run = 6.2;
  s.beam(w / 2 + run, 0.0, 0, w / 2 + 0.1, 2.33, 0, 1.1, 'wood', { d: 0.12 });
  const nc = 7;
  for (let i = 0; i < nc; i++) {
    const t = (i + 0.5) / nc;
    s.colBox(w / 2 + run * (1 - t), 2.4 * t - 0.2, 0, run / nc / 2 + 0.02, 0.17, 0.55, Surface.Wood, { tag: 'scaffold' });
  }
};

export function buildQuarry(site: Site): void {
  const q = DRUMHEAD.quarry;
  const k = site.struct('quarry', 'quarry', q.x, q.z, { name: 'Half-Cast Quarry' });
  QUARRY_BELLS.forEach((b, i) => {
    const gy = k.groundAt(b.dx, b.dz);
    const h = b.d * 1.04;
    const baseY = gy - b.sink * h * Math.cos(b.tilt);
    const g = k.onGround(gy);
    const mat: Mat = i % 2 ? 'copper' : 'bronze';
    g.part('bell', b.dx, baseY, b.dz, b.d, h, b.d, mat, { segments: 12, yaw: b.lean, pitch: b.tilt });
    // The casting sprue was never cut from the crown.
    const [cx, cy, cz] = rotateYPR(0, h, 0, b.lean, b.tilt, 0);
    g.part('cylinder', b.dx + cx * 0.97, baseY + cy * 0.97, b.dz + cz * 0.97, b.d * 0.2, b.d * 0.24, b.d * 0.2, 'copper', { segments: 6, yaw: b.lean, pitch: b.tilt, taper: 1.5 });
    // Colliders: two spheres along the axis.
    const [mx, my, mz] = rotateYPR(0, h * 0.36, 0, b.lean, b.tilt, 0);
    k.colSphere(b.dx + mx, baseY + my, b.dz + mz, b.d * 0.43, Surface.Bronze, { tag: `bell:quarry:${i}` });
    const [tx, ty, tz] = rotateYPR(0, h * 0.78, 0, b.lean, b.tilt, 0);
    k.colSphere(b.dx + tx, baseY + ty, b.dz + tz, b.d * 0.3, Surface.Bronze, { tag: `bell:quarry:${i}` });
    // What is left of the mould: blocks of fired clay around the buried lip.
    for (let j = 0; j < 4; j++) {
      const a = b.lean + Math.PI + (j - 1.5) * 0.7;
      const r = b.d * 0.56;
      g.box(b.dx + Math.sin(a) * r, gy - 0.5, b.dz + Math.cos(a) * r, b.d * 0.32, 0.8 + (j % 2) * 0.5, 0.7, 'drystoneDark', { yaw: a, roll: (j % 2 ? 1 : -1) * 0.12 });
    }
    site.poi('quarryBell', `quarry:bell:${i}`, 'Half-Cast Bell', k.wx(b.dx + mx, b.dz + mz), k.oy + baseY + my, k.wz(b.dx + mx, b.dz + mz), b.d * 0.75, { note: b.note, index: i, tag: `bell:quarry:${i}` });
  });
  // Cranes over the two largest bells, a scaffold against the first, and a casting pit rim.
  crane(k, QUARRY_BELLS[0].dx - 5.6, QUARRY_BELLS[0].dz + 3.2, 0.5, 9.5, 5.4, k.groundAt(QUARRY_BELLS[0].dx, QUARRY_BELLS[0].dz) + QUARRY_BELLS[0].d * 0.72);
  crane(k, QUARRY_BELLS[3].dx + 5.2, QUARRY_BELLS[3].dz + 1.5, 2.9, 8, 4.8, k.groundAt(QUARRY_BELLS[3].dx, QUARRY_BELLS[3].dz) + QUARRY_BELLS[3].d * 0.6);
  scaffold(k, QUARRY_BELLS[0].dx + 1.2, QUARRY_BELLS[0].dz - 5.6, 0.25, 5.2, 5.4);
  scaffold(k, QUARRY_BELLS[2].dx - 0.6, QUARRY_BELLS[2].dz + 4.4, 2.9, 4.2, 3.2);
  const p = QUARRY_BELLS[3];
  const pg = k.groundAt(p.dx, p.dz);
  k.onGround(pg).ring(p.dx, pg - 0.5, p.dz, p.d + 3.0, 1.0, 0.82, 'drystoneDark', { segments: 14 });
  // Stacked ingots and a lantern by the track in.
  for (let j = 0; j < 5; j++) {
    k.box(15 + (j % 2) * 0.5, k.groundAt(15, -4) + Math.floor(j / 2) * 0.32, -4 + (j % 2) * 0.9 - Math.floor(j / 2) * 0.1, 1.5, 0.32, 0.6, j === 4 ? 'bronze' : 'copper', { yaw: 0.3 + Math.floor(j / 2) * 0.6 });
  }
  k.colBox(15.2, k.groundAt(15, -4) + 0.5, -3.6, 0.9, 0.5, 0.8, Surface.Bronze, { yaw: 0.3 });
  const lamp = k.onGround(k.groundAt(17, 2)).lanternPost(17, k.groundAt(17, 2), 2, 2.8);
  site.poi('lantern', 'quarry:lamp', 'Lantern', lamp.x, lamp.y, lamp.z, 9);
}

// ---- The Knuckles ---------------------------------------------------------------------

export function buildKnuckleArches(site: Site): void {
  KNUCKLE_ARCHES.forEach((a, i) => {
    // Measure the canyon here: walk out from its centre-line to the rim on either side.
    const floor = site.ground(a.x, a.z);
    const rim = (dir: number): { s: number; y: number } => {
      let top = floor;
      for (let s = 0; s <= 30; s += 0.5) top = Math.max(top, site.ground(a.x + a.ax * s * dir, a.z + a.az * s * dir));
      const want = floor + (top - floor) * 0.9;
      for (let s = 2; s <= 30; s += 0.5) {
        const y = site.ground(a.x + a.ax * s * dir, a.z + a.az * s * dir);
        if (y >= want - 1e-6) return { s: s + 2.2, y: site.ground(a.x + a.ax * (s + 2.2) * dir, a.z + a.az * (s + 2.2) * dir) };
      }
      return { s: 9, y: floor };
    };
    const A = rim(-1), B = rim(1);
    const depth = Math.min(A.y, B.y) - floor;
    // Where there is no canyon to bridge (never on the real island), stand a free arch on the flat.
    const free = depth < 4;
    const half = free ? 8 : (A.s + B.s) / 2;
    const shift = free ? 0 : (B.s - A.s) / 2;
    const cx = a.x + a.ax * shift, cz = a.z + a.az * shift;
    const k = site.struct(`knuckles:arch:${i}`, 'stoneArch', cx, cz, { y: floor, yaw: Math.atan2(-a.az, a.ax), name: 'Knuckle Arch' });
    const L = half * 2;
    const yA = free ? 7.5 : A.y - floor, yB = free ? 7.5 : B.y - floor;
    const T = 2.3 + i * 0.3;
    const deck = (s: number): number => {
      const c = Math.cos((Math.PI * s) / L);
      return yA + (yB - yA) * ((s + half) / L) + a.hump * c * c + 0.25;
    };
    const bed = (s: number): number => k.groundAt(s, 0);

    // The span: a few thick slabs of rock, each a little different, following a gentle hump.
    const nSeg = 5;
    for (let j = 0; j < nSeg; j++) {
      const s0 = -half + (L * j) / nSeg, s1 = -half + (L * (j + 1)) / nSeg;
      const w = a.width + ((j * 5 + i * 3) % 4) * 0.45 - 0.6;
      const g = k.onGround(Math.max(bed((s0 + s1) / 2), Math.min(deck(s0), deck(s1)) - T - 3));
      g.beam(s0 - 0.5, deck(s0) - T / 2, ((j % 2) - 0.5) * 0.5, s1 + 0.5, deck(s1) - T / 2, (((j + 1) % 2) - 0.5) * 0.5, w, 'sandstone', { d: T + ((j * 3) % 3) * 0.25 });
    }
    // Walking surface and the mass beneath it.
    const nCol = Math.max(8, Math.ceil(L / 1.1));
    for (let j = 0; j < nCol; j++) {
      const s0 = -half + (L * j) / nCol, s1 = -half + (L * (j + 1)) / nCol;
      const top = (deck(s0) + deck(s1)) / 2;
      const mid = j === Math.floor(nCol / 2);
      k.colBox((s0 + s1) / 2, top - T / 2, 0, (s1 - s0) / 2 + 0.01, T / 2, a.width / 2 - 0.35, Surface.Rock, { tag: mid ? 'arch' : 'rock' });
    }
    // The curved underside, springing from the canyon walls.
    const crown = deck(0) - T + 0.5;
    const rise = Math.min(crown - 2.2, Math.max(4, half * 0.8));
    k.onGround(crown - rise).arch(0, crown - rise, 0, L - 1.2, rise, a.width - 1.1, 0.8, 'sandstone', { segments: 7 });
    if (free) {
      // Legs for the free-standing arch.
      for (const side of [-1, 1]) {
        k.box(side * (half - 1.3), -1, 0, 2.6, deck(side * half) - T + 1.2, a.width - 0.8, 'sandstone');
        k.colBox(side * (half - 1.3), (deck(side * half) - T) / 2, 0, 1.3, (deck(side * half) - T) / 2 + 0.6, a.width / 2 - 0.4, Surface.Rock);
      }
    }
    // Boulders where the span meets the rim, and a string of Tuner chimes hung in the opening.
    for (const side of [-1, 1]) {
      for (let j = 0; j < 2; j++) {
        const bs = side * (half - 0.6 + j * 1.9), bz = (j ? -1 : 1) * side * (a.width / 2 + 0.3);
        const d = 2.6 - j * 0.8;
        const by = bed(bs);
        k.onGround(by).part('sphere', bs, by - d * 0.35, bz, d * 1.3, d, d, 'sandstone', { segments: 6, yaw: i + j * 2 + side });
        k.colSphere(bs, by + d * 0.15, bz, d * 0.5, Surface.Rock);
      }
    }
    const chimeY = crown - 0.2;
    for (let j = -1; j <= 1; j++) {
      const drop = 1.4 + Math.abs(j) * 0.7;
      k.cyl(j * 1.3, chimeY - drop, 0, 0.05, drop, 'woodDark', { segments: 4 });
      k.bell(j * 1.3, chimeY - drop - 0.62, 0, 0.56, 0.64, 'bronze', { segments: 6 });
    }
  });
}

// ---- Fretstones ---------------------------------------------------------------------------

const FRET_NOTES = [48, 50, 52, 55, 57, 60, 62];

export function buildFretstones(site: Site): void {
  const o = outward(DRUMHEAD.fretstones);
  const k = site.struct('fretstones', 'echoStones', DRUMHEAD.fretstones.x, DRUMHEAD.fretstones.z, { yaw: yawToward(o.x, o.z), name: 'Fretstones' });
  FRETSTONE_SITES.forEach((p, i) => {
    const lx = 0, lz = (p.x - k.ox) * o.x + (p.z - k.oz) * o.z;
    const ground = k.groundAt(lx, lz);
    // The frets cross the String: each stands on a round plinth that clears the water.
    let level = -Infinity;
    for (const [dx, dz] of [[0, 0], [1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6]]) {
      const f = site.fluid(p.x + dx, p.z + dz);
      if (f) level = Math.max(level, f.level - k.oy);
    }
    const gy = Math.max(ground, level) + 0.3;
    const g = k.onGround(Math.max(ground, level));
    const h = 4.8 - i * 0.36;
    g.cyl(lx, ground - 0.8, lz, 3.2, gy - ground + 0.8, 'drystoneDark', { segments: 9, taper: 0.9 });
    k.colCyl(lx, ground - 0.8, lz, 1.5, gy - ground + 0.8, Surface.Stone);
    g.part('cylinder', lx, gy - 0.4, lz, 1.9, h + 0.4, 0.66, 'limestone', { segments: 6, taper: 0.7, roll: ((i * 5) % 3 - 1) * 0.02, pitch: ((i * 3) % 3 - 1) * 0.02 });
    g.box(lx, gy + h * 0.55, lz, 1.52 - i * 0.02, 0.2, 0.68, 'bronze');
    g.disc(lx, gy + h * 0.55 + 0.6, lz - 0.3, 0.44, 0.06, 'bronze', Math.PI, 8);
    k.colBox(lx, gy + h / 2 - 0.25, lz, 0.8, h / 2 + 0.25, 0.32, Surface.Stone, { tag: `echo:${i}` });
    site.poi('echoStone', `fretstone:${i}`, `Fretstone ${i + 1}`, p.x, k.oy + gy + 1.4, p.z, 2.6, { index: i, note: FRET_NOTES[i] });
  });
}

// ---- Treble Stair ---------------------------------------------------------------------------

/** The stretch of path the stair is laid on: points every ~0.5 m with unit tangents, foot first. */
const trebleLine = (): { x: number; z: number; tx: number; tz: number }[] => {
  const spoke = getPathNetwork().find((p) => p.id === 'spoke-reedcrown');
  const target = REEDCROWN.trebleStair;
  let pts: P2[];
  if (spoke && spoke.pts.length > 2) {
    // The path through the stair's site; keep the 34 m before it and the 40 m after.
    let best = 0;
    spoke.pts.forEach((p, i) => {
      if (Math.hypot(p.x - target.x, p.z - target.z) < Math.hypot(spoke.pts[best].x - target.x, spoke.pts[best].z - target.z)) best = i;
    });
    let a = best, b = best;
    for (let d = 0; a > 0 && d < 34; a--) d += Math.hypot(spoke.pts[a].x - spoke.pts[a - 1].x, spoke.pts[a].z - spoke.pts[a - 1].z);
    for (let d = 0; b < spoke.pts.length - 1 && d < 40; b++) d += Math.hypot(spoke.pts[b + 1].x - spoke.pts[b].x, spoke.pts[b + 1].z - spoke.pts[b].z);
    pts = spoke.pts.slice(a, b + 1);
  } else {
    const o = outward(target);
    pts = [{ x: target.x - o.x * 34, z: target.z - o.z * 34 }, { x: target.x + o.x * 40, z: target.z + o.z * 40 }];
  }
  const out: { x: number; z: number; tx: number; tz: number }[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const dx = pts[i + 1].x - pts[i].x, dz = pts[i + 1].z - pts[i].z;
    const l = Math.hypot(dx, dz);
    if (l < 1e-6) continue;
    const n = Math.max(1, Math.round(l / 0.5));
    for (let j = 0; j < n; j++) out.push({ x: pts[i].x + (dx * j) / n, z: pts[i].z + (dz * j) / n, tx: dx / l, tz: dz / l });
  }
  return out;
};

export function buildTrebleStair(site: Site): void {
  const line = trebleLine();
  const k = site.struct('treble-stair', 'stair', line[0].x, line[0].z, { name: 'Treble Stair' });
  const width = 3.4;
  const at = (s: number): { x: number; z: number; tx: number; tz: number } => line[Math.min(line.length - 1, Math.max(0, Math.round(s / 0.5)))];
  const length = (line.length - 1) * 0.5;
  const gAt = (s: number): number => site.ground(at(s).x, at(s).z) - k.oy;
  let s = 0;
  let prevTop = gAt(0) + 0.12;
  let n = 0;
  let nextPosts = 0;
  while (s < length && n < 220) {
    const slope = Math.abs(gAt(s + 1.2) - gAt(s)) / 1.2;
    const tread = Math.min(1.3, Math.max(0.62, 0.4 / Math.max(slope, 0.01)));
    const sc = Math.min(length, s + tread / 2);
    const p = at(sc);
    let top = gAt(sc) + 0.13;
    top = Math.max(prevTop - 0.42, Math.min(prevTop + 0.42, top));
    // A frame on the tread: +Z up the stair.
    const f = k.sub(p.x - k.ox, 0, p.z - k.oz, yawToward(p.tx, p.tz), Math.min(gAt(sc), top));
    f.box(0, top - 0.8, 0, width + ((n * 7) % 3) * 0.12, 0.8, tread + 0.34, n % 4 === 3 ? 'drystoneDark' : 'drystone');
    f.colBox(0, top - 0.4, 0, width / 2, 0.4, tread / 2 + 0.17, Surface.Stone, { tag: 'stair:treble' });
    // Kerb posts with pennants every so often.
    if (s >= nextPosts) {
      for (const side of [-1, 1]) {
        const px = side * (width / 2 + 0.5);
        const pg = f.groundAt(px, 0);
        const gp = f.onGround(pg);
        gp.cyl(px, Math.min(pg, top) - 0.5, 0, 0.8, Math.max(pg, top) - Math.min(pg, top) + 1.6, 'drystoneDark', { segments: 7, taper: 0.8 });
        gp.ball(px, Math.max(pg, top) + 1.02, 0, 0.34, 'bronze', { segments: 6 });
        f.colCyl(px, Math.min(pg, top) - 0.5, 0, 0.36, Math.max(pg, top) - Math.min(pg, top) + 1.6, Surface.Stone);
        if (side > 0) gp.pennantPole(px, Math.max(pg, top) + 1.0, 0, 2.6, WIND_YAW - f.yaw, (['clothWhite', 'clothBlue', 'clothGold'] as Mat[])[Math.round(nextPosts / 9) % 3], 1.2);
      }
      nextPosts += 9;
    }
    prevTop = top;
    s += tread;
    n++;
  }
  // Foot: two lanterns.
  const foot = k.sub(0, 0, 0, yawToward(line[0].tx, line[0].tz));
  for (const side of [-1, 1]) {
    const px = side * (width / 2 + 0.6);
    const pg = foot.groundAt(px, -1.2);
    const lamp = foot.onGround(pg).lanternPost(px, pg, -1.2, 2.6);
    site.poi('lantern', `treble-stair:lamp:${side > 0 ? 'r' : 'l'}`, 'Lantern', lamp.x, lamp.y, lamp.z, 9);
  }
  // Head: a bell under an arch, straddling the top step.
  const end = line[line.length - 1];
  const hx = end.x + end.tx * 0.9, hz = end.z + end.tz * 0.9;
  const hg = site.ground(hx, hz) - k.oy;
  const head = k.sub(hx - k.ox, prevTop, hz - k.oz, yawToward(end.tx, end.tz), Math.min(hg, prevTop));
  for (const side of [-1, 1]) {
    head.box(side * 2.35, -1.6, 0, 0.9, 3.8, 1.0, 'drystone');
    head.colBox(side * 2.35, 0.3, 0, 0.45, 1.9, 0.5, Surface.Stone);
  }
  head.arch(0, 2.2, 0, 5.6, 2.3, 1.0, 0.68, 'limestone', { segments: 8 });
  head.colBox(0, 4.25, 0, 1.6, 0.3, 0.5, Surface.Stone);
  head.hangBell(0, 2.25, 0, 0.95, 1.0, 3.75, { clapper: 'copper', segments: 8 });
  head.colCyl(0, 2.25, 0, 0.4, 1.0, Surface.Bronze, { tag: 'bell:treble', noPlayer: true });
  head.disc(0, 5.0, 0, 0.7, 0.08, 'bronze', 0, 10);
  head.cyl(0, 4.45, 0, 0.1, 0.3, 'bronze', { segments: 5 });
}

// ---- Kiln vents ---------------------------------------------------------------------------

export function buildKilnVents(site: Site): void {
  KILN.vents.forEach((v, i) => {
    const k = site.struct(`kiln:vent:${i}`, 'vent', v.x, v.z, { yaw: i * 0.5, name: 'Kiln Vent' });
    k.ring(0, -0.6, 0, 4.0, 0.9, 0.7, 'drystoneDark', { segments: 12 });
    k.cyl(0, -0.3, 0, 2.7, 0.34, 'glowAmber', { segments: 12 });
    k.ring(0, 0.12, 0, 3.0, 0.14, 0.86, 'bronze', { segments: 12 });
    for (let j = -2; j <= 2; j++) {
      const half = Math.sqrt(Math.max(0.1, 1.38 * 1.38 - (j * 0.5) * (j * 0.5)));
      k.box(j * 0.5, 0.13, 0, 0.14, 0.12, half * 2, 'bronze');
    }
    k.box(0, 0.11, 0, 2.7, 0.12, 0.16, 'bronze');
    k.colCyl(0, -0.6, 0, 2.0, 0.9, Surface.Bronze, { tag: `vent:${i}` });
    // Four squat basalt bollards around the kerb.
    for (let j = 0; j < 4; j++) {
      const a = (j / 4) * TAU + 0.4;
      k.cyl(Math.sin(a) * 2.25, -0.4, Math.cos(a) * 2.25, 0.56, 1.25, 'basalt', { segments: 6, taper: 0.7, col: Surface.Basalt });
    }
    site.poi('vent', `kiln:vent:${i}`, 'Kiln Vent', v.x, k.oy + 0.3, v.z, 2.4, {
      index: i, period: KILN.ventPeriod, active: KILN.ventActive, phase: (i * KILN.ventPeriod) / KILN.vents.length,
    });
  });
  const s = KILN.steamVent;
  site.poi('steam', 'kiln:steam', 'Rift Steam', s.x, site.surfaceY(s.x, s.z), s.z, 7, { period: 0, active: 0, phase: 0 });
}

// ---- The Bellows -------------------------------------------------------------------------------

export function buildBellows(site: Site): void {
  // Work out which way the gorge runs: the direction along which the floor stays lowest.
  const radial = outward(BELLOWS);
  let best = { x: radial.x, z: radial.z, score: Infinity };
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI;
    const dx = radial.x * Math.cos(a) - radial.z * Math.sin(a), dz = radial.x * Math.sin(a) + radial.z * Math.cos(a);
    let worst = -Infinity;
    for (let s = -BELLOWS.gorgeLength / 2 + 6; s <= BELLOWS.gorgeLength / 2 - 6; s += 4) worst = Math.max(worst, site.ground(BELLOWS.x + dx * s, BELLOWS.z + dz * s));
    if (worst < best.score - 0.75) best = { x: dx, z: dz, score: worst };
  }
  // The mouth is the inland end.
  const inland = best.x * radial.x + best.z * radial.z > 0 ? -1 : 1;
  const ax = best.x * inland, az = best.z * inland;
  const px = -az, pz = ax;
  const mouthS = BELLOWS.gorgeLength / 2 - 6;
  const mx = BELLOWS.x + ax * mouthS + px * (BELLOWS.gorgeWidth / 2 - 1.3);
  const mz = BELLOWS.z + az * mouthS + pz * (BELLOWS.gorgeWidth / 2 - 1.3);
  // Kit frame: +Z back up the gorge, +X toward the wall the pipes stand against.
  const k = site.struct('bellows:harp', 'fluePipes', mx, mz, { yaw: yawToward(-ax, -az), name: 'The Wind Harp' });
  const flip = (k.wx(1, 0) - k.ox) * px + (k.wz(1, 0) - k.oz) * pz > 0 ? 1 : -1;
  const heights = [15.5, 12.6, 10.4, 8.4, 6.8];
  let z = 0;
  heights.forEach((h, i) => {
    const d = 1.7 - i * 0.2;
    const gy = k.groundAt(0, z);
    const g = k.onGround(gy);
    g.cyl(0, gy - 1.2, z, d + 0.9, 1.9, 'drystoneDark', { segments: 10, taper: 0.88 });
    g.cyl(0, gy + 0.7, z, d, h, 'bronze', { segments: 10, taper: 0.94 });
    g.cyl(0, gy + 0.7 + h * 0.9, z, d * 0.96, h * 0.1, 'verdigris', { segments: 10, taper: 0.99 });
    g.torus(0, gy + 0.7 + h - 0.1, z, d * 0.94 + 0.3, 0.22, 'copper', { segments: 10 });
    g.cyl(0, gy + 0.7 + h * 0.46, z, d * 0.99, 0.22, 'copper', { segments: 10 });
    // The flue mouth: a dark slot with a bronze lip, facing the gorge.
    const fx = -flip * d * 0.47;
    g.box(fx, gy + 1.9, z, 0.2, 1.0, d * 0.62, 'shadow');
    g.part('prism', fx - flip * 0.08, gy + 2.9, z, 0.5, 0.42, d * 0.7, 'bronze', { roll: flip * 0.5 });
    g.box(fx - flip * 0.05, gy + 1.72, z, 0.3, 0.2, d * 0.74, 'copper');
    k.colCyl(0, gy - 1.2, z, d / 2 + 0.1, h + 1.9, Surface.Bronze, { tag: `pipe:${i}` });
    z += d + 1.1;
  });
  // A timber walkway rail ties the rank together.
  k.beam(0.2 * flip, k.groundAt(0, 0) + 4.6, -0.6, 0.2 * flip, k.groundAt(0, z) + 4.6, z - 1.2, 0.2, 'woodDark');
  const midZ = z / 2 - 1;
  site.poi('secret', 'secret:wind-harp', 'The Wind Harp', k.wx(0, midZ), site.ground(k.wx(0, midZ), k.wz(0, midZ)) + 1.5, k.wz(0, midZ), 9, { pipes: heights.length, hidden: true });
  const u = BELLOWS.updraft;
  site.poi('updraft', 'bellows:updraft', 'The Bellows', BELLOWS.x, site.ground(BELLOWS.x, BELLOWS.z), BELLOWS.z, u.r, {
    height: u.h, lift: u.lift, period: u.period, active: u.active, phase: 0,
  });
}

// ---- Region camps ---------------------------------------------------------------------------

const buildCamp = (site: Site, c: CampSite): void => {
  const ok = (x: number, z: number): boolean => site.isDry(x, z) && site.slope(x, z) < 0.45 && site.ground(x, z) > SEA_LEVEL + 1 && !site.nearLava(x, z, 12);
  const spot = site.search(c.x, c.z, 30, ok, 4) ?? c;
  const k = site.struct(`camp:${c.group}`, 'camp', spot.x, spot.z, { yaw: yawToward(c.look.x - spot.x, c.look.z - spot.z), name: c.name });
  // Awning: four poles, a sloping cloth with a scalloped front edge, guy ropes.
  const w = 4.6, d = 3.4, front = 2.75, back = 1.95;
  const bz = -2.6;
  for (const sx of [-1, 1]) {
    const gx = sx * w / 2;
    k.cyl(gx, k.groundAt(gx, bz + d) - 0.3, bz + d, 0.14, front + 0.5, 'wood', { segments: 5 });
    k.cyl(gx, k.groundAt(gx, bz) - 0.3, bz, 0.14, back + 0.5, 'wood', { segments: 5 });
    k.colCyl(gx, 0, bz + d, 0.1, front, Surface.Wood, { noProjectile: true });
    k.colCyl(gx, 0, bz, 0.1, back, Surface.Wood, { noProjectile: true });
    k.ball(gx, front + 0.12, bz + d, 0.2, 'bronze', { segments: 5 });
    k.beam(gx, front, bz + d, gx + sx * 1.5, 0, bz + d + 1.4, 0.05, 'woodDark', { round: true, segments: 4 });
    k.beam(gx, back, bz, gx + sx * 1.3, 0, bz - 1.2, 0.05, 'woodDark', { round: true, segments: 4 });
  }
  k.beam(0, back + 0.04, bz - 0.25, 0, front + 0.04, bz + d + 0.25, w + 0.5, c.cloth, { d: 0.06 });
  k.beam(-0.9, back + 0.075, bz - 0.26, -0.9, front + 0.075, bz + d + 0.26, 0.6, 'clothWhite', { d: 0.05 });
  k.beam(0.9, back + 0.075, bz - 0.26, 0.9, front + 0.075, bz + d + 0.26, 0.6, 'clothWhite', { d: 0.05 });
  for (let i = 0; i < 5; i++) {
    k.part('prism', -w / 2 + 0.5 + i * ((w - 1) / 4), front + 0.04, bz + d + 0.27, 0.9, 0.5, 0.05, i % 2 ? 'clothWhite' : c.cloth, { roll: Math.PI });
  }
  // Under it: a crate, a bench and a bedroll.
  const fy = k.groundAt(0, bz + 1.2);
  k.box(-1.3, fy, bz + 0.9, 1.0, 0.8, 1.0, 'wood', { yaw: 0.2, col: Surface.Wood });
  k.box(-1.3, fy + 0.8, bz + 0.9, 1.08, 0.08, 1.08, 'woodDark', { yaw: 0.2 });
  k.box(0.9, fy + 0.36, bz + 1.0, 1.9, 0.1, 0.5, 'wood');
  k.box(0.2, fy, bz + 1.0, 0.12, 0.36, 0.44, 'woodDark');
  k.box(1.6, fy, bz + 1.0, 0.12, 0.36, 0.44, 'woodDark');
  k.colBox(0.9, fy + 0.23, bz + 1.0, 0.95, 0.23, 0.25, Surface.Wood);
  k.part('cylinder', 0.4, fy + 0.2, bz + 2.2, 0.4, 1.5, 0.4, c.cloth, { pitch: Math.PI / 2, yaw: Math.PI / 2, segments: 7 });
  // Lantern and the region's pennant.
  const lg = k.groundAt(w / 2 + 1.3, bz + d + 0.6);
  const lamp = k.onGround(lg).lanternPost(w / 2 + 1.3, lg, bz + d + 0.6, 2.5);
  site.poi('lantern', `camp:${c.group}:lamp`, 'Lantern', lamp.x, lamp.y, lamp.z, 9);
  const pg = k.groundAt(-w / 2 - 1.2, bz + d + 0.4);
  k.onGround(pg).pennantPole(-w / 2 - 1.2, pg, bz + d + 0.4, 4.2, WIND_YAW - k.yaw, c.cloth, 1.6);
  site.poi('camp', `camp:${c.group}`, c.name, spot.x, k.oy, spot.z, 10, { group: c.group });

  // Six spawn points fanned out in front of the awning, facing what the camp looks at.
  for (let i = 0; i < 6; i++) {
    const a = (i - 2.5) * 0.36;
    const r = 5.2 + (i % 2) * 1.5;
    let x = k.wx(Math.sin(a) * r, 1.4 + Math.cos(a) * r), z = k.wz(Math.sin(a) * r, 1.4 + Math.cos(a) * r);
    const free = (px: number, pz: number): boolean => ok(px, pz) && !site.blocked(px, site.ground(px, pz), pz, 0.6);
    const p = site.search(x, z, 10, free, 1.5);
    if (p) { x = p.x; z = p.z; }
    site.spawn(x, site.ground(x, z), z, lookYaw(x, z, c.look.x, c.look.z), c.group);
  }
};

export function buildCamps(site: Site): void {
  for (const c of CAMP_SITES) buildCamp(site, c);
}

// ---- Hush Grove ---------------------------------------------------------------------------

export function buildHushGrove(site: Site): void {
  const k = site.struct('hush-grove', 'grove', HUSH_GROVE.x, HUSH_GROVE.z, { yaw: yawToward(-HUSH_GROVE.x, -HUSH_GROVE.z), name: 'Hush Grove' });
  // Dais and the silent bell under its arch.
  k.cyl(0, -0.9, 0, 6.0, 1.2, 'limestone', { segments: 14, taper: 0.97 });
  k.colCyl(0, -0.9, 0, 3.0, 1.2, Surface.Stone);
  k.ring(0, 0.28, 0, 4.4, 0.05, 0.86, 'plaster', { segments: 14 });
  for (const side of [-1, 1]) {
    k.box(side * 1.95, 0.3, 0, 0.8, 1.9, 0.9, 'limestone', { col: Surface.Stone });
  }
  k.arch(0, 2.2, 0, 4.7, 2.1, 0.9, 0.66, 'limestone', { segments: 8 });
  k.colBox(0, 4.0, 0, 1.3, 0.3, 0.45, Surface.Stone);
  k.hangBell(0, 1.45, 0, 1.6, 1.7, 3.6, { clapper: null, segments: 12, mat: 'verdigris' });
  k.colCyl(0, 1.45, 0, 0.62, 1.7, Surface.Bronze, { tag: 'bell:hush' });
  // A ring of pale seats, facing in.
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + TAU / (n * 2);
    const r = 6.6;
    const sx = Math.sin(a) * r, sz = Math.cos(a) * r;
    const gy = k.groundAt(sx, sz);
    const s = k.sub(sx, gy, sz, a + Math.PI, gy);
    s.box(0, -0.4, 0, 1.5, 0.86, 0.8, 'limestone');
    s.box(0, 0.3, -0.42, 1.5, 1.05, 0.24, 'limestone', { pitch: -0.14 });
    s.box(0, -0.5, 0.2, 1.9, 0.56, 1.5, 'drystoneDark');
    s.colBox(0, 0.03, 0, 0.75, 0.43, 0.4, Surface.Stone);
    s.colBox(0, 0.8, -0.46, 0.75, 0.55, 0.14, Surface.Stone);
  }
}

// ---- Lowing Cove --------------------------------------------------------------------------

export function buildLowingCove(site: Site): void {
  const sea = outward(LOWING_COVE);
  const along = { x: -sea.z, z: sea.x };
  /** The last dry point on a line run seaward (or, from a wet start, landward) through a point. */
  const waterline = (x: number, z: number): { x: number; z: number } => {
    const dir = site.isDry(x, z) ? 1 : -1;
    let last = { x, z };
    for (let s = 1; s <= 90; s++) {
      const px = x + sea.x * s * dir, pz = z + sea.z * s * dir;
      const dry = site.isDry(px, pz);
      if (dir > 0 && !dry) return last;
      if (dir < 0 && dry) return { x: px, z: pz };
      last = { x: px, z: pz };
    }
    return { x, z };
  };

  // The wreck: keel and ribs of a timber barge, heeled over where the tide left it.
  const w0 = waterline(LOWING_COVE.x - along.x * 9, LOWING_COVE.z - along.z * 9);
  const wx = w0.x - sea.x * 4.5, wz = w0.z - sea.z * 4.5;
  const k = site.struct('lowing-cove:wreck', 'wreck', wx, wz, { yaw: yawToward(along.x, along.z) + 0.3, name: 'The Barge' });
  const heel = 0.2;
  const len = 15;
  k.box(0, -0.25, 0, 0.5, 0.6, len, 'woodDark');
  k.colBox(0, 0.05, 0, 0.3, 0.35, len / 2, Surface.Wood);
  const ribs = 8;
  for (let i = 0; i < ribs; i++) {
    const t = i / (ribs - 1);
    const z = -len / 2 + 1 + t * (len - 2.2);
    const beam = 5.2 * Math.sin(Math.PI * (0.16 + 0.76 * t));
    const rise = 2.9 - Math.abs(t - 0.45) * 1.4;
    if (i === 5) continue; // one rib is gone
    // An arch turned upside down makes a rib: crown on the keel, tips in the air.
    k.part('arch', Math.sin(heel) * rise * 0.9, 0.2 + rise, z, beam, rise, 0.28, i % 3 === 0 ? 'woodDark' : 'wood', {
      roll: Math.PI + heel, inner: 0.9, segments: 7,
    });
  }
  // Stem and stern posts, a few surviving strakes, a mast stump.
  k.beam(0, 0, len / 2 - 0.2, 0.5, 3.6, len / 2 + 1.5, 0.4, 'woodDark');
  k.beam(0, 0, -len / 2 + 0.2, 0.3, 2.4, -len / 2 - 0.7, 0.4, 'woodDark');
  k.beam(-2.2, 1.0, -len / 2 + 1.5, -2.5, 1.5, len / 2 - 2.5, 0.42, 'wood', { d: 0.1 });
  k.beam(-2.45, 1.75, -len / 2 + 3, -2.6, 2.2, len / 2 - 4, 0.42, 'wood', { d: 0.1 });
  k.beam(2.55, 0.7, -2, 2.7, 1.1, len / 2 - 3, 0.42, 'wood', { d: 0.1 });
  k.beam(0.1, 0.2, 0.8, 1.1, 4.6, 0.6, 0.42, 'wood', { round: true, segments: 6, taper: 0.7 });
  k.colCyl(0.4, 0.2, 0.75, 0.3, 3.4, Surface.Wood);
  k.colBox(-2.4, 1.2, 0, 0.2, 0.9, len / 2 - 2.5, Surface.Wood, { noProjectile: true });
  // A bronze bell still lashed in the bow.
  k.bell(0.5, 1.9, len / 2 + 0.3, 0.7, 0.76, 'verdigris', { segments: 8, pitch: 0.3 });

  // A short pier a little way along the beach, running out into the cove.
  const w1 = waterline(LOWING_COVE.x + along.x * 14, LOWING_COVE.z + along.z * 14);
  buildPier(site, 'lowing-cove:pier', w1.x - sea.x * 5, w1.z - sea.z * 5, sea.x, sea.z, { name: 'Cove Pier', minLen: 14, maxLen: 24, width: 2.4 });
}
