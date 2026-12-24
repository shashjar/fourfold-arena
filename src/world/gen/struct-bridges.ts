// Crossings: humpbacked drystone bridges over the Strings, the obsidian Glasswalk over the
// lava rift, stepping stones through the Sighing Fen and marker posts along the Tines causeway.

import { FluidKind, SEA_LEVEL, Surface } from '../api';
import { type Mat, type Site } from './kit';
import { COAST_PATH_RADIUS, FEN, TINES } from './layout';
import { GLASSWALK_BRIDGES, RIVER_BRIDGES, WIND_YAW, type BridgePlan } from './struct-plan';

interface Span {
  /** Shift of the real centre along the deck axis, relative to the planned centre. */
  shift: number;
  half: number;
  /** Fluid surface under the span, or null if the channel is dry. */
  level: number | null;
}

/**
 * Measure what the deck actually has to cross: walk the planned axis and find the run of
 * fluid (of the wanted kind) nearest the planned centre.
 */
const measureSpan = (site: Site, b: BridgePlan, lava: boolean, margin: number, minHalf: number, maxHalf: number): Span => {
  const reach = b.half + 12;
  const step = 0.5;
  let best: { a: number; b: number; level: number } | null = null;
  let run: { a: number; b: number; level: number } | null = null;
  let dry = 0;
  const close = (): void => {
    if (!run) return;
    const dist = (r: { a: number; b: number }): number => (r.a <= 0 && r.b >= 0 ? 0 : Math.min(Math.abs(r.a), Math.abs(r.b)));
    if (!best || dist(run) < dist(best) || (dist(run) === dist(best) && run.b - run.a > best.b - best.a)) best = run;
    run = null;
  };
  for (let s = -reach; s <= reach + 1e-6; s += step) {
    const f = site.fluid(b.x + b.ax * s, b.z + b.az * s);
    const wet = f !== null && (f.kind === FluidKind.Lava) === lava;
    if (wet) {
      if (!run) run = { a: s, b: s, level: f.level };
      run.b = s;
      run.level = Math.max(run.level, f.level);
      dry = 0;
    } else if (run) {
      dry += step;
      if (dry > 2) close();
    }
  }
  close();
  const found = best as { a: number; b: number; level: number } | null;
  if (!found) return { shift: 0, half: Math.min(maxHalf, Math.max(minHalf, b.half)), level: null };
  const half = Math.min(maxHalf, Math.max(minHalf, (found.b - found.a) / 2 + margin));
  return { shift: (found.a + found.b) / 2, half, level: found.level };
};

/** Deck frame: local +X runs along the deck. */
const deckYaw = (b: BridgePlan): number => Math.atan2(-b.az, b.ax);

// ---- Drystone bridges -----------------------------------------------------------------

const DECK_THICK = 0.9;

export function buildRiverBridge(site: Site, plan: BridgePlan): void {
  const span = measureSpan(site, plan, false, 3.4, 6, 46);
  const cx = plan.x + plan.ax * span.shift, cz = plan.z + plan.az * span.shift;
  const half = span.half;
  const L = half * 2;
  const W = plan.width;
  const headY = (s: number): number => {
    let y = site.ground(cx + plan.ax * s, cz + plan.az * s);
    if (span.level !== null) y = Math.max(y, span.level + 0.5);
    return Math.max(y, SEA_LEVEL + 0.9);
  };
  const yA = headY(-half), yB = headY(half);
  const y0 = Math.min(yA, yB);
  const k = site.struct(`bridge:${plan.id}`, 'bridge', cx, cz, { y: y0, yaw: deckYaw(plan), name: plan.name });
  const long = L > 23;
  const water = span.level !== null ? span.level - y0 : null;
  const need = water !== null ? water + 1.55 : 0;
  const hump = long ? Math.min(3.2, Math.max(0.9, need)) : Math.min(2.7, Math.max(1.3, need));
  const deck = (s: number): number => {
    const t = (s + half) / L;
    const c = Math.cos((Math.PI * s) / L);
    return yA - y0 + (yB - yA) * t + hump * c * c;
  };
  const bed = (s: number): number => site.ground(cx + plan.ax * s, cz + plan.az * s) - y0;
  const stone: Mat = 'drystone';

  // Deck and parapets: pitched slabs following the hump.
  const nSeg = Math.max(6, Math.round(L / (long ? 2.7 : 1.9)));
  for (let i = 0; i < nSeg; i++) {
    const s0 = -half + (L * i) / nSeg, s1 = -half + (L * (i + 1)) / nSeg;
    const d0 = deck(s0), d1 = deck(s1);
    const g = k.onGround(Math.min(bed((s0 + s1) / 2), water ?? Infinity));
    g.beam(s0 - 0.03, d0 - DECK_THICK / 2, 0, s1 + 0.03, d1 - DECK_THICK / 2, 0, W, stone, { d: DECK_THICK });
    for (const side of [-1, 1]) {
      const pz = side * (W / 2 - 0.14);
      g.beam(s0 - 0.03, d0 + 0.2, pz, s1 + 0.03, d1 + 0.2, pz, 0.36, stone, { d: 0.82 });
      k.colBox((s0 + s1) / 2, (d0 + d1) / 2 + 0.2, pz, (s1 - s0) / 2 + 0.04, 0.45, 0.18, Surface.Stone, { tag: 'bridge' });
    }
  }
  // Walking surface: short level boxes stepping with the hump (never more than ~0.3 m apart).
  const nCol = Math.max(8, Math.ceil(L / 1.05));
  for (let i = 0; i < nCol; i++) {
    const s0 = -half + (L * i) / nCol, s1 = -half + (L * (i + 1)) / nCol;
    const top = (deck(s0) + deck(s1)) / 2;
    k.colBox((s0 + s1) / 2, top - DECK_THICK / 2, 0, (s1 - s0) / 2 + 0.01, DECK_THICK / 2, W / 2, Surface.Stone, { tag: 'bridge' });
  }

  // Abutments at both banks.
  const abut = long ? 2.4 : 2.2;
  for (const side of [-1, 1]) {
    const sIn = side * (half - abut), sOut = side * (half + 0.5);
    const top = Math.min(deck(sIn), deck(side * half)) - 0.12;
    const low = Math.min(bed(sIn), bed(sOut), bed(side * half)) - 1.2;
    const g = k.onGround(bed(side * half));
    g.box((sIn + sOut) / 2, low, 0, Math.abs(sOut - sIn), top - low, W + 0.34, stone);
    k.colBox((sIn + sOut) / 2, (low + top) / 2, 0, Math.abs(sOut - sIn) / 2, (top - low) / 2, W / 2 + 0.17, Surface.Stone, { tag: 'bridge' });
    // Round end posts with bronze caps.
    for (const zs of [-1, 1]) {
      const px = side * (half + 0.2), pz = zs * (W / 2 + 0.06);
      const py = deck(side * half);
      g.cyl(px, py - 1.0, pz, 0.86, 2.15, 'drystoneDark', { segments: 8, taper: 0.84 });
      g.cone(px, py + 1.15, pz, 0.8, 0.36, 'bronze', { segments: 8 });
      k.colCyl(px, py - 1.0, pz, 0.4, 2.3, Surface.Stone);
    }
  }

  if (!long) {
    // One arch under the hump.
    const sp = Math.max(3, L - abut * 2 + 0.7);
    const crown = deck(0) - 0.62;
    let spring = water !== null ? water + 0.05 : Math.min(bed(0), bed(-sp / 4), bed(sp / 4)) + 0.35;
    spring = Math.min(spring, crown - 1.1);
    const inner = Math.min(0.9, Math.max(0.62, 1 - 0.6 / (sp / 2)));
    k.onGround(spring).arch(0, spring, 0, sp, crown - spring, W + 0.16, inner, 'drystoneDark', { segments: 9 });
  } else {
    // A causeway of arches on round piers.
    const run = L - abut * 2;
    const spans = Math.max(2, Math.round(run / 8.6));
    const sl = run / spans;
    for (let j = 0; j <= spans; j++) {
      const s = -half + abut + sl * j;
      const top = deck(s) - DECK_THICK + 0.12;
      if (j > 0 && j < spans) {
        const low = bed(s) - 1.4;
        const g = k.onGround(Math.max(bed(s), water ?? -Infinity));
        g.cyl(s, low, 0, 2.7, top - low, stone, { segments: 10, taper: 0.8 });
        g.cyl(s, top - 0.5, 0, 2.5, 0.5, 'drystoneDark', { segments: 10, taper: 1.24 });
        k.colCyl(s, low, 0, 1.2, top - low, Surface.Stone, { tag: 'bridge' });
      }
      if (j < spans) {
        const sm = s + sl / 2;
        const crown = deck(sm) - DECK_THICK + 0.3;
        const base = water !== null ? water + 0.1 : bed(sm) + 0.5;
        const rise = Math.min(3.4, Math.max(1.2, crown - base));
        k.onGround(base).arch(sm, crown - rise, 0, sl - 1.5, rise, W - 0.5, 0.8, 'drystoneDark', { segments: 9 });
      }
    }
  }
}

// ---- The Glasswalk -------------------------------------------------------------------

export function buildGlasswalk(site: Site, plan: BridgePlan & { broken: boolean }): void {
  const span = measureSpan(site, plan, true, 3.2, 7, 22);
  const cx = plan.x + plan.ax * span.shift, cz = plan.z + plan.az * span.shift;
  const half = span.half;
  const L = half * 2;
  const W = plan.width;
  const yA = site.ground(cx - plan.ax * half, cz - plan.az * half), yB = site.ground(cx + plan.ax * half, cz + plan.az * half);
  const y0 = Math.min(yA, yB);
  const k = site.struct(`bridge:${plan.id}`, 'glasswalk', cx, cz, { y: y0, yaw: deckYaw(plan), name: plan.name });
  const bow = 0.7;
  const deck = (s: number): number => {
    const c = Math.cos((Math.PI * s) / L);
    return yA - y0 + (yB - yA) * ((s + half) / L) + bow * c * c;
  };
  const bed = (s: number): number => site.ground(cx + plan.ax * s, cz + plan.az * s) - y0;
  const T = 0.5;
  const gapHalf = plan.broken ? 2.5 : 0;

  const nSeg = Math.max(6, Math.round(L / 2.6));
  for (let i = 0; i < nSeg; i++) {
    let s0 = -half + (L * i) / nSeg, s1 = -half + (L * (i + 1)) / nSeg;
    // The broken bridge loses 5 m from its middle.
    if (gapHalf > 0) {
      if (s0 >= -gapHalf && s1 <= gapHalf) continue;
      if (s0 < -gapHalf && s1 > -gapHalf) s1 = -gapHalf;
      if (s1 > gapHalf && s0 < gapHalf) s0 = gapHalf;
      if (s1 - s0 < 0.3) continue;
    }
    const w = W + ((i * 7) % 3) * 0.12;
    k.beam(s0 - 0.02, deck(s0) - T / 2, 0, s1 + 0.02, deck(s1) - T / 2, 0, w, 'obsidian', { d: T });
    const nc = Math.max(1, Math.round((s1 - s0) / 1.3));
    for (let j = 0; j < nc; j++) {
      const c0 = s0 + ((s1 - s0) * j) / nc, c1 = s0 + ((s1 - s0) * (j + 1)) / nc;
      k.colBox((c0 + c1) / 2, (deck(c0) + deck(c1)) / 2 - T / 2, 0, (c1 - c0) / 2 + 0.01, T / 2, W / 2, Surface.Obsidian, { tag: 'glasswalk' });
    }
  }
  if (gapHalf > 0) {
    // Snapped ends: a jagged tongue on each side and one slab hanging into the rift.
    for (const side of [-1, 1]) {
      const s = side * gapHalf;
      k.part('prism', s - side * 0.02, deck(s) - T, side * 0.5, T, 1.3, 1.6, 'obsidian', { yaw: Math.PI / 2, roll: side * (Math.PI / 2 + 0.1) });
      k.part('prism', s - side * 0.02, deck(s) - T, -side * 0.7, T, 0.8, 1.1, 'obsidian', { yaw: Math.PI / 2, roll: side * (Math.PI / 2 + 0.2) });
    }
    k.box(-gapHalf - 0.4, deck(-gapHalf) - 2.6, 0.3, 2.6, T, W * 0.8, 'obsidian', { roll: 1.15, yaw: 0.2 });
  }

  // Raking struts from the rift walls, and tall shards marking each bridgehead.
  for (const side of [-1, 1]) {
    const sHead = side * half;
    const sWall = side * (half - 2.4);
    const sTip = side * Math.max(gapHalf + 0.6, half * 0.36);
    const lowY = Math.min(bed(sWall), deck(sWall) - 1.5) - 2.2;
    for (const zs of [-0.8, 0.8]) {
      k.beam(sWall, lowY, zs, sTip, deck(sTip) - T + 0.05, zs * 0.8, 0.7, 'obsidian', { d: 0.5 });
    }
    const g = k.onGround(bed(sHead));
    g.box(side * (half + 0.4), bed(sHead) - 1.4, 0, 2.4, deck(sHead) - bed(sHead) + 1.36, W + 0.6, 'basalt');
    k.colBox(side * (half + 0.4), (bed(sHead) - 1.4 + deck(sHead) - 0.04) / 2, 0, 1.2, (deck(sHead) - bed(sHead) + 1.36) / 2, W / 2 + 0.3, Surface.Basalt, { tag: 'glasswalk' });
    for (const zs of [-1, 1]) {
      const hx = side * (half + 0.9), hz = zs * (W / 2 + 1.0);
      const hy = bed(side * (half + 0.9));
      const tall = 3.0 + ((side + zs + 2) % 3) * 0.7;
      g.part('cone', hx, hy - 0.5, hz, 1.1, tall + 0.5, 0.8, 'obsidian', { segments: 4, yaw: zs * 0.5 + side, pitch: zs * 0.1, roll: side * 0.08 });
      k.colCyl(hx, hy - 0.5, hz, 0.38, tall * 0.7, Surface.Obsidian);
    }
  }
}

// ---- Stepping stones through the Sighing Fen ------------------------------------------------

export function buildFenStones(site: Site): void {
  // The coastal loop skirts the seaward side of the fen: wherever that line meets open water,
  // carry it across on a wandering row of flat stones.
  const fenBearing = Math.atan2(FEN.x, -FEN.z);
  const spread = Math.asin(Math.min(1, (FEN.r - 4) / COAST_PATH_RADIUS)) * 0.98;
  const k = site.struct('fen:stones', 'steppingStones', FEN.x, FEN.z, { name: 'Fen Steps' });
  const arc = spread * 2 * COAST_PATH_RADIUS;
  const n = Math.round(arc / 1.95);
  const spots: { x: number; z: number; wet: boolean }[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const b = fenBearing - spread + spread * 2 * t;
    const r = COAST_PATH_RADIUS + Math.sin(t * Math.PI * 5) * 3.2 + Math.sin(i * 12.9898) * 0.35;
    const x = Math.sin(b) * r, z = -Math.cos(b) * r;
    spots.push({ x, z, wet: site.fluid(x, z) !== null });
  }
  spots.forEach((p, i) => {
    // A stone in the water, and one on each bank to step off onto.
    if (!p.wet && !spots[i - 1]?.wet && !spots[i + 1]?.wet) return;
    const ground = site.ground(p.x, p.z);
    const top = Math.max(site.surfaceY(p.x, p.z), ground) + 0.22;
    const d = 1.3 + ((i * 7) % 4) * 0.12;
    const g = k.onGround(Math.max(ground, top - 0.22) - k.oy);
    g.cyl(p.x - k.ox, ground - 0.7 - k.oy, p.z - k.oz, d, top - ground + 0.7, i % 5 === 0 ? 'limestone' : 'drystone', { segments: 7, taper: 0.9, yaw: i * 0.7 });
    k.colCyl(p.x - k.ox, ground - 0.7 - k.oy, p.z - k.oz, d * 0.47, top - ground + 0.7, Surface.Stone, { tag: 'steppingStone' });
  });
  // A fen with no open water on the line still gets its landmark: one stone at each end.
  if (k.s.parts.length === 0) {
    for (const p of [spots[0], spots[spots.length - 1]]) {
      const ground = site.ground(p.x, p.z);
      k.cyl(p.x - k.ox, ground - 0.7 - k.oy, p.z - k.oz, 1.4, 0.92, 'drystone', { segments: 7, taper: 0.9 });
      k.colCyl(p.x - k.ox, ground - 0.7 - k.oy, p.z - k.oz, 0.66, 0.92, Surface.Stone, { tag: 'steppingStone' });
    }
  }
}

// ---- Marker posts along the Tines causeway ------------------------------------------------

export function buildCausewayMarkers(site: Site): void {
  const k = site.struct('tines:markers', 'causewayMarkers', TINES.causewayFrom.x, TINES.causewayFrom.z, { name: 'Tines Causeway' });
  const legs: [{ x: number; z: number }, { x: number; z: number; r?: number }][] = [
    [TINES.causewayFrom, TINES.a],
    [TINES.a, TINES.b],
  ];
  let index = 0;
  for (const [a, b] of legs) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    for (let s = 1.5; s < len; s += 3.7) {
      const side = index % 2 ? 1 : -1;
      const x = a.x + ux * s - uz * side * 2.3, z = a.z + uz * s + ux * side * 2.3;
      // Leave the stacks themselves clear.
      if (Math.hypot(x - TINES.a.x, z - TINES.a.z) < TINES.a.r + 1.5 || Math.hypot(x - TINES.b.x, z - TINES.b.z) < TINES.b.r + 1.5) { continue; }
      const ground = site.ground(x, z);
      const lx = x - k.ox, lz = z - k.oz, ly = ground - k.oy;
      const g = k.onGround(ly);
      const h = Math.max(4.4, 3.4 - ground);
      g.cyl(lx, ly - 1.0, lz, 0.3, h + 1.0, 'woodDark', { segments: 6, taper: 0.7 });
      g.cyl(lx, ly + h * 0.62, lz, 0.34, 0.5, index % 2 ? 'clothRed' : 'clothWhite', { segments: 6 });
      g.cyl(lx, ly + h * 0.62 + 0.5, lz, 0.33, 0.5, index % 2 ? 'clothWhite' : 'clothRed', { segments: 6 });
      g.ball(lx, ly + h - 0.06, lz, 0.3, 'bronze', { segments: 6 });
      if (index % 3 === 0) g.pennant(lx, ly + h - 0.6, lz, WIND_YAW, 1.1, 0.5, 'clothGold');
      k.colCyl(lx, ly - 1.0, lz, 0.16, h + 1.0, Surface.Wood, { noProjectile: true });
      index++;
    }
  }
}

export function buildBridges(site: Site): void {
  for (const b of RIVER_BRIDGES) buildRiverBridge(site, b);
  for (const b of GLASSWALK_BRIDGES) buildGlasswalk(site, b);
  buildFenStones(site);
  buildCausewayMarkers(site);
}

