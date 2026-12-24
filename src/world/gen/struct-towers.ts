// Tuner round towers and waystones.

import { TAU } from '../../core/math';
import { SEA_LEVEL, Surface } from '../api';
import { yawToward, type Kit, type Mat, type Site } from './kit';
import { INSCRIPTIONS } from './layout';
import { WAYSTONE_SITES, WIND_YAW, type TowerSite } from './struct-plan';

/** Height of a tower's stone footing above the ground. */
const PLINTH = 0.45;

/** A small bell under a stone arch, bracketed off a wall. The arch stands across the wall's tangent. */
export const bracketBell = (k: Kit, angle: number, r: number, y: number): void => {
  const b = k.sub(Math.sin(angle) * r, y, Math.cos(angle) * r, angle);
  b.box(0, -0.3, 0.35, 1.7, 0.3, 1.0, 'drystoneDark');
  b.box(-0.62, 0, 0.45, 0.3, 0.5, 0.42, 'limestone');
  b.box(0.62, 0, 0.45, 0.3, 0.5, 0.42, 'limestone');
  b.arch(0, 0.5, 0.45, 1.54, 0.9, 0.42, 0.62, 'limestone', { segments: 6 });
  b.bell(0, 0.22, 0.45, 0.66, 0.74, 'bronze', { segments: 8 });
  b.cyl(0, 0.94, 0.45, 0.06, 0.22, 'woodDark', { segments: 4 });
  b.ball(0, 0.08, 0.45, 0.16, 'copper', { segments: 5 });
};

/** A low parapet of separate kerb stones around a platform edge, leaving a gap around `gapAngle`. */
export const parapet = (k: Kit, y: number, r: number, n: number, gapAngle: number, gapHalf: number, mat: Mat = 'drystone'): void => {
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * TAU;
    let d = Math.abs(a - gapAngle) % TAU;
    if (d > Math.PI) d = TAU - d;
    if (d < gapHalf) continue;
    const w = ((TAU * r) / n) * 0.86;
    k.box(Math.sin(a) * r, y, Math.cos(a) * r, w, 0.62, 0.42, mat, { yaw: a });
    k.colBox(Math.sin(a) * r, y + 0.31, Math.cos(a) * r, w / 2, 0.31, 0.21, Surface.Stone, { yaw: a });
  }
};

/**
 * One round tower. Three tops: a closed verdigris dome; a belfry (pillars carrying the dome,
 * with a bell hung inside); or — for the tall light at Coda Point — an open platform reached
 * by a spiral ledge that winds around the outside.
 */
export function buildTower(site: Site, t: TowerSite): void {
  let ground = site.ground(t.x, t.z);
  const fluid = site.fluid(t.x, t.z);
  // On a drowned or tide-washed site the tower stands on a rubble plinth.
  const minBase = fluid ? fluid.level + 0.9 : SEA_LEVEL + 1.4;
  const raised = ground < minBase;
  const baseY = raised ? minBase : ground;
  const yaw = yawToward(t.face.x - t.x, t.face.z - t.z);
  const k = site.struct(`tower:${t.id}`, 'tower', t.x, t.z, { y: baseY, yaw, name: t.name });
  if (raised) {
    const depth = baseY - ground + 1.5;
    k.cyl(0, -depth, 0, t.r * 3.4, depth - 0.2, 'drystoneDark', { segments: 9, taper: 0.8 });
    k.colCyl(0, -depth, 0, t.r * 1.5, depth - 0.2, Surface.Stone);
    ground = baseY - 0.2;
  }

  const r0 = t.r;
  const r1 = t.r * (t.top === 'open' ? 0.74 : 0.8);
  const h = t.h;
  const rAt = (y: number): number => r0 + (r1 - r0) * Math.min(1, Math.max(0, (y - PLINTH) / h));

  // Footing and body.
  k.footing(0, 0, 0, r0 * 1.17, 1.8, PLINTH, 'drystoneDark', 12);
  k.colCyl(0, -1.8, 0, r0 * 1.15, 1.8 + PLINTH, Surface.Stone);
  const rings = Math.max(3, Math.round(h / 2.3));
  for (let i = 0; i < rings; i++) {
    const ya = PLINTH + (h * i) / rings, yb = PLINTH + (h * (i + 1)) / rings;
    const ra = rAt(ya), rb = rAt(yb) + (i < rings - 1 ? 0.05 : 0);
    k.cyl(0, ya, 0, ra * 2, yb - ya + 0.001, 'drystone', { taper: rb / ra, segments: 12, yaw: i * 0.39 });
    k.colCyl(0, ya, 0, (ra + rb) / 2, yb - ya, Surface.Stone);
  }
  const wallTop = PLINTH + h;

  // Door, slits, tile band.
  k.doorway(0, PLINTH, r0 * 0.985, 0, 1.15, 2.25);
  k.slit(Math.sin(1.9) * rAt(h * 0.5) * 0.98, PLINTH + h * 0.42, Math.cos(1.9) * rAt(h * 0.5) * 0.98, 1.9);
  k.slit(Math.sin(-2.4) * rAt(h * 0.62) * 0.98, PLINTH + h * 0.58, Math.cos(-2.4) * rAt(h * 0.62) * 0.98, -2.4);
  if (h > 9) k.slit(Math.sin(0.5) * rAt(h * 0.7) * 0.98, PLINTH + h * 0.66, Math.cos(0.5) * rAt(h * 0.7) * 0.98, 0.5);
  const bandY = wallTop - 1.25;
  const rBand = rAt(bandY - PLINTH) + 0.03;
  k.cyl(0, bandY, 0, rBand * 2, 0.56, 'plaster', { segments: 12, taper: 0.995 });
  k.tileBand(0, bandY + 0.08, 0, rBand + 0.05, 0.4, 8, ['tile'], 0.2);
  k.cyl(0, bandY - 0.12, 0, (rBand + 0.07) * 2, 0.12, 'bronze', { segments: 12 });

  const windLocal = WIND_YAW - yaw;

  if (t.top === 'dome') {
    // Corbelled eave, dome, finial; wind-sock on a bracket; a bell under an arch on the flank.
    k.cyl(0, wallTop, 0, r1 * 2, 0.5, 'limestone', { segments: 12, taper: 1.2 });
    k.domeCap(0, wallTop + 0.5, 0, r1 * 1.1, r1 * 1.02, { yaw: 0.6 });
    const a = -0.9;
    const px = Math.sin(a) * r1 * 1.28, pz = Math.cos(a) * r1 * 1.28;
    k.beam(Math.sin(a) * r1 * 0.9, wallTop - 0.3, Math.cos(a) * r1 * 0.9, px, wallTop + 0.3, pz, 0.16, 'woodDark');
    k.windsock(px, wallTop + 0.2, pz, r1 * 1.1 + 3.0, windLocal, t.cloth);
    bracketBell(k, 2.5, rAt(h * 0.45) * 0.99, PLINTH + h * 0.45);
  } else if (t.top === 'belfry') {
    // Floor ring, six pillars, ring beam, dome; the bell hangs in the open lantern.
    const rf = r1 * 1.22;
    k.cyl(0, wallTop, 0, r1 * 2, 0.45, 'limestone', { segments: 12, taper: 1.22 });
    k.cyl(0, wallTop + 0.45, 0, rf * 2, 0.22, 'drystone', { segments: 12 });
    k.colCyl(0, wallTop, 0, rf, 0.67, Surface.Stone);
    const fy = wallTop + 0.67;
    const ph = 2.3;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.26;
      k.cyl(Math.sin(a) * rf * 0.84, fy, Math.cos(a) * rf * 0.84, 0.44, ph, 'limestone', { segments: 6, taper: 0.8, col: Surface.Stone });
    }
    k.ring(0, fy + ph, 0, rf * 2.0, 0.34, 0.66, 'drystoneDark', { segments: 12 });
    const top = k.domeCap(0, fy + ph + 0.34, 0, rf * 0.98, rf * 0.9, { yaw: 0.6 });
    k.hangBell(0, fy + 0.75, 0, rf * 0.92, rf * 0.92, fy + ph + 0.4, { clapper: 'copper' });
    k.colCyl(0, fy + 0.75, 0, rf * 0.4, rf * 0.92, Surface.Bronze, { tag: `bell:tower:${t.id}` });
    k.colCyl(0, fy + ph, 0, rf, top - (fy + ph) - 1.2, Surface.Bronze);
    // Pennant from the dome's flank.
    k.pennantPole(Math.sin(-0.9) * rf * 0.9, fy + ph + 0.3, Math.cos(-0.9) * rf * 0.9, rf * 0.9 + 2.2, windLocal, t.cloth[0], 1.5);
  } else {
    buildOpenTop(k, t, r1, wallTop, rAt, windLocal);
  }
}

/** The tall light: a corbelled drum head, a spiral ledge around the outside, an open platform. */
const buildOpenTop = (k: Kit, t: TowerSite, r1: number, wallTop: number, rAt: (y: number) => number, windLocal: number): void => {
  const headR = r1 + 1.75;
  const flareH = 3.2, headH = 2.2;
  const flareY = wallTop - flareH - headH;
  const topY = wallTop;
  // Corbel cone and drum head sit over the upper wall.
  k.cyl(0, flareY, 0, rAt(flareY - PLINTH) * 2 + 0.1, flareH, 'drystoneDark', { segments: 12, taper: headR / (rAt(flareY - PLINTH) + 0.05) });
  k.cyl(0, flareY + flareH, 0, headR * 2, headH, 'drystone', { segments: 14 });
  k.colCyl(0, flareY, 0, (rAt(flareY - PLINTH) + headR) / 2, flareH, Surface.Stone);
  k.colCyl(0, flareY + flareH, 0, headR, headH, Surface.Stone);
  k.cyl(0, topY - 0.02, 0, headR * 2 + 0.3, 0.2, 'bronze', { segments: 14 });
  k.tileBand(0, flareY + flareH + 0.7, 0, headR + 0.04, 0.5, 14, ['tile', 'plaster'], 0.1);

  // Spiral ledge: stone treads cantilevered from the wall, winding up counter-clockwise.
  const rise = 0.42, width = 1.45, treadGap = 1.02;
  const steps = Math.ceil((topY + 0.18 - PLINTH) / rise);
  const stepRise = (topY + 0.18 - PLINTH) / steps;
  const innerAt = (y: number): number => {
    if (y >= flareY + flareH - 0.4) return headR;
    if (y >= flareY - 0.6) return rAt(y - PLINTH) + (headR - rAt(y - PLINTH)) * ((y - (flareY - 0.6)) / (flareH + 0.2));
    return rAt(y - PLINTH);
  };
  let ang = 0.62;
  let lastAng = ang;
  for (let i = 0; i < steps; i++) {
    const y = PLINTH + stepRise * (i + 1);
    const inner = innerAt(y);
    const rc = inner + width / 2 - 0.15;
    const sx = Math.sin(ang) * rc, sz = Math.cos(ang) * rc;
    k.box(sx, y - 0.3, sz, 1.42, 0.3, width + 0.3, 'drystone', { yaw: ang });
    k.colBox(sx, y - 0.15, sz, 0.71, 0.15, (width + 0.3) / 2, Surface.Stone, { yaw: ang, tag: 'stair:tower' });
    // A timber strut under every third tread.
    if (i % 3 === 1 && y > PLINTH + 1.2) {
      k.beam(Math.sin(ang) * (inner - 0.1), y - 1.25, Math.cos(ang) * (inner - 0.1), Math.sin(ang) * (inner + width - 0.2), y - 0.3, Math.cos(ang) * (inner + width - 0.2), 0.14, 'woodDark');
    }
    lastAng = ang;
    ang += treadGap / rc;
  }

  // Platform kerb with a gap at the stair landing; a bell under an arch; a tall wind-sock.
  const py = topY + 0.18;
  parapet(k, py, headR - 0.24, 12, lastAng, 0.42);
  const b = k.sub(0, py, 0, lastAng + Math.PI / 2);
  b.box(-1.25, 0, 0, 0.6, 1.5, 0.7, 'limestone', { col: Surface.Stone });
  b.box(1.25, 0, 0, 0.6, 1.5, 0.7, 'limestone', { col: Surface.Stone });
  b.arch(0, 1.5, 0, 3.1, 1.65, 0.7, 0.62, 'limestone', { segments: 8 });
  b.colBox(0, 2.85, 0, 1.0, 0.3, 0.35, Surface.Stone);
  b.hangBell(0, 0.95, 0, 1.25, 1.3, 2.52, { clapper: 'copper' });
  b.colCyl(0, 0.95, 0, 0.5, 1.3, Surface.Bronze, { tag: `bell:tower:${t.id}` });
  const wa = lastAng + Math.PI;
  k.windsock(Math.sin(wa) * (headR - 0.9), py, Math.cos(wa) * (headR - 0.9), 5.2, windLocal, [...t.cloth, t.cloth[0]], 1.5);
  k.lanternPost(Math.sin(wa + 1.5) * (headR - 0.9), py, Math.cos(wa + 1.5) * (headR - 0.9), 1.6);
};

/**
 * A waystone: a leaning slab of pale stone with a bronze plate and a cap of tiles.
 * `yaw` turns its inscribed face.
 */
export function buildWaystone(site: Site, index: number, x: number, z: number, faceX: number, faceZ: number): void {
  const yaw = yawToward(faceX - x, faceZ - z);
  const k = site.struct(`waystone:${index}`, 'waystone', x, z, { yaw, name: 'Waystone' });
  const lean = ((index * 37) % 7 - 3) * 0.018;
  const h = 2.25 + (index % 3) * 0.2;
  k.cyl(0, -0.6, 0, 1.7, 0.75, 'drystoneDark', { segments: 7, taper: 0.86 });
  k.part('cylinder', 0, -0.4, 0, 1.25, h + 0.4, 0.62, 'limestone', { segments: 5, taper: 0.72, roll: lean, yaw: 0.31 });
  k.box(0, 0.9, 0.2, 0.62, 0.8, 0.07, 'bronze', { pitch: -0.07 });
  k.box(0, 0.62, 0.24, 0.74, 0.12, 0.08, 'tile', { pitch: -0.07 });
  k.disc(0, h - 0.25, 0.12, 0.34, 0.06, 'bronze', 0, 8);
  k.colCyl(0, -0.6, 0, 0.5, h + 0.6, Surface.Stone, { tag: `waystone:${index}` });
  site.poi('waystone', `waystone:${index}`, 'Waystone', x, k.oy + 1.2, z, 3, { text: INSCRIPTIONS[index % INSCRIPTIONS.length], index });
}

/** Place all twelve waystones, nudging any that would stand in water or on a cliff. */
export function buildWaystones(site: Site): void {
  WAYSTONE_SITES.forEach((p, i) => {
    const ok = (x: number, z: number): boolean => site.isDry(x, z) && site.slope(x, z) < 0.5 && site.ground(x, z) > SEA_LEVEL + 0.8 && !site.blocked(x, site.ground(x, z), z, 1.2);
    const spot = site.search(p.x, p.z, 24, ok, 3) ?? p;
    // Face the path: the Round and the coastal loop both run around the island centre.
    const r = Math.hypot(spot.x, spot.z) || 1;
    const inward = i < 7 ? -1 : 1;
    buildWaystone(site, i, spot.x, spot.z, spot.x + (spot.x / r) * inward * 10, spot.z + (spot.z / r) * inward * 10);
  });
}
