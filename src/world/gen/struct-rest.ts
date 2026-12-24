// The Rest — the basalt needle in the middle of the Bowl, its spiral stair and the great
// cracked bell on its head — and the sunken chamber on the lake bed beside it.

import { TAU } from '../../core/math';
import { Surface } from '../api';
import { rotateYPR, type Kit, type Mat, type Site } from './kit';
import { HUB, REST } from './layout';
import { WIND_YAW } from './struct-plan';
import { bracketBell, parapet } from './struct-towers';

const LANDING_CLOTH: Mat[] = ['clothRed', 'clothGold', 'clothBlue'];

// ---- Stair geometry (pure, exported for tests) -----------------------------------

/** Radius of the platform on the needle's head. */
export const REST_PLATFORM_RADIUS = 7;
/** Clear width of the stair, measured out from the needle. */
export const REST_STAIR_WIDTH = 2.2;
const EMBED = 0.7;
const MAX_RISE = 0.43;
const TREAD_SPACING = 1.15;
const TREAD_DEPTH = 1.55;
/** Clear height kept over every tread. */
const HEADROOM = 2.4;

/** Height above the base at which the head starts to flare, and at which it reaches the full platform radius. */
const flareStart = (H: number): number => H - 11.5;
const flareEnd = (H: number): number => H - 6;

/** Radius of the needle's shaft at height h above its base. */
export const restShaftRadius = (h: number, H = REST.needleHeight): number =>
  REST.needleBaseRadius + (REST.needleTopRadius - REST.needleBaseRadius) * Math.min(1, Math.max(0, h / H));

/** Radius of the solid wall beside the stair at height h (shaft, then the flare, then the head drum). */
export const restWallRadius = (h: number, H = REST.needleHeight): number => {
  const f0 = flareStart(H), f1 = flareEnd(H);
  if (h <= f0) return restShaftRadius(h, H);
  if (h >= f1) return REST_PLATFORM_RADIUS;
  const r0 = restShaftRadius(f0, H);
  return r0 + (REST_PLATFORM_RADIUS - r0) * ((h - f0) / (f1 - f0));
};

export interface RestTread {
  /** Angle around the needle (radians; position = (sin a, cos a) · radius in the needle's frame). */
  angle: number;
  /** Height of the walking surface above the needle's base. */
  top: number;
  /** Radii of the tread (from the wall outward). */
  inner: number;
  outer: number;
  /**
   * Inner radius of the strip with full headroom. Equal to `inner` on the shaft; larger under
   * the flare of the head, where the wall leans out over the stair and the treads grow to match.
   */
  walkInner: number;
  /** Size of the tread along the direction of travel. */
  depth: number;
  kind: 'step' | 'landing' | 'stub';
}

/** Fractions of the climb at which the outer half of the stair has fallen away (three treads each). */
const BROKEN_AT = [0.13, 0.37, 0.61, 0.82];
/** Fractions of the climb with a rest platform. */
const LANDINGS_AT = [0.25, 0.5, 0.75];

/**
 * Every tread of the stair, from the foot to the platform. Rises are at most 0.43 m and
 * consecutive treads overlap in plan, so the whole stair can be walked — but at four
 * places only a narrow strip against the wall survives, and anyone who can leap the
 * missing stretch saves a careful shuffle.
 */
export function restStairTreads(H = REST.needleHeight, startAngle = 0): RestTread[] {
  const n = Math.ceil(H / MAX_RISE);
  const rise = H / n;
  const broken = new Set<number>();
  for (const f of BROKEN_AT) { const i = Math.round(f * n); broken.add(i); broken.add(i + 1); broken.add(i + 2); }
  const landings = new Set(LANDINGS_AT.map((f) => Math.round(f * n)));
  const out: RestTread[] = [];
  let angle = startAngle;
  for (let i = 0; i < n; i++) {
    const top = rise * (i + 1);
    const inner = restWallRadius(top, H);
    // Where the head flares out overhead, measure the stair from the wall at head height.
    const walkInner = Math.max(inner, restWallRadius(Math.min(H, top + HEADROOM), H));
    const rc = walkInner + REST_STAIR_WIDTH / 2;
    if (landings.has(i)) {
      // A rest platform: three broad slabs at one level.
      for (let j = 0; j < 3; j++) {
        out.push({ angle, top, inner, walkInner, outer: walkInner + 3.7, depth: 2.9, kind: 'landing' });
        angle += 2.5 / rc;
      }
      angle -= (2.5 - (2.9 + TREAD_DEPTH) / 2 + 0.25) / rc;
      continue;
    }
    if (broken.has(i)) {
      out.push({ angle, top, inner, walkInner, outer: walkInner + 0.98 + ((i * 7) % 3) * 0.07, depth: TREAD_DEPTH, kind: 'stub' });
    } else {
      out.push({ angle, top, inner, walkInner, outer: walkInner + REST_STAIR_WIDTH, depth: TREAD_DEPTH, kind: 'step' });
    }
    angle += TREAD_SPACING / rc;
  }
  return out;
}

// ---- The Rest ------------------------------------------------------------------------

export function buildRest(site: Site): void {
  const H = REST.needleHeight;
  // The needle stands on the islet: take the lowest ground just outside its foot.
  let baseY = Infinity;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    baseY = Math.min(baseY, site.ground(REST.x + Math.cos(a) * (REST.needleBaseRadius + 2.6), REST.z + Math.sin(a) * (REST.needleBaseRadius + 2.6)));
  }
  const k = site.struct('rest', 'rest', REST.x, REST.z, { y: baseY, name: 'The Rest' });

  // Shaft: stacked tapering drums of basalt with dark seams.
  const f0 = flareStart(H), f1 = flareEnd(H);
  const drums = 8;
  k.cyl(0, -4, 0, (REST.needleBaseRadius + 0.5) * 2, 4.4, 'basalt', { segments: 10, taper: 0.97 });
  k.colCyl(0, -4, 0, REST.needleBaseRadius + 0.3, 4, Surface.Basalt);
  for (let i = 0; i < drums; i++) {
    const ya = (f0 * i) / drums, yb = (f0 * (i + 1)) / drums;
    const ra = restShaftRadius(ya, H), rb = restShaftRadius(yb, H);
    k.cyl(0, ya, 0, ra * 2, yb - ya + 0.01, 'basalt', { segments: 10, taper: rb / ra, yaw: i * 0.47 });
    if (i > 0) k.cyl(0, ya - 0.22, 0, ra * 2 + 0.36, 0.5, 'obsidian', { segments: 10, yaw: i * 0.47 + 0.2 });
    // Two colliders per drum keep the wall within a hand's width of what you see.
    for (let j = 0; j < 2; j++) {
      const ca = ya + ((yb - ya) * j) / 2, cb = ya + ((yb - ya) * (j + 1)) / 2;
      k.colCyl(0, ca, 0, restShaftRadius((ca + cb) / 2, H) * 0.975, cb - ca, Surface.Basalt);
    }
  }
  // Head: a flare and a drum, carrying the platform.
  const rF = restShaftRadius(f0, H);
  k.cyl(0, f0, 0, rF * 2, f1 - f0 + 0.01, 'basalt', { segments: 12, taper: REST_PLATFORM_RADIUS / rF, yaw: 0.2 });
  k.cyl(0, f0 - 0.25, 0, rF * 2 + 0.4, 0.5, 'bronze', { segments: 12 });
  for (let j = 0; j < 8; j++) {
    const ca = f0 + ((f1 - f0) * j) / 8, cb = f0 + ((f1 - f0) * (j + 1)) / 8;
    k.colCyl(0, ca, 0, restWallRadius((ca + cb) / 2, H) * 0.98, cb - ca, Surface.Basalt);
  }
  k.cyl(0, f1, 0, REST_PLATFORM_RADIUS * 2, H - f1 - 0.25, 'basalt', { segments: 14 });
  k.colCyl(0, f1, 0, REST_PLATFORM_RADIUS, H - f1, Surface.Basalt);
  k.tileBand(0, f1 + 1.6, 0, REST_PLATFORM_RADIUS + 0.03, 0.9, 16, ['tile', 'plaster'], 0.1);
  k.cyl(0, f1 + 1.35, 0, REST_PLATFORM_RADIUS * 2 + 0.2, 0.2, 'bronze', { segments: 14 });
  k.cyl(0, f1 + 2.55, 0, REST_PLATFORM_RADIUS * 2 + 0.2, 0.2, 'bronze', { segments: 14 });
  k.cyl(0, H - 0.25, 0, REST_PLATFORM_RADIUS * 2 + 0.16, 0.25, 'drystone', { segments: 14 });

  // The stair. Its foot faces Tuning Green.
  const footAngle = Math.atan2(HUB.center.x - REST.x, HUB.center.z - REST.z) - 0.25;
  const treads = restStairTreads(H, footAngle);
  let landingIx = 0;
  treads.forEach((t, i) => {
    const rIn = t.inner - EMBED;
    const len = t.outer - rIn;
    const rc = (rIn + t.outer) / 2;
    const x = Math.sin(t.angle) * rc, z = Math.cos(t.angle) * rc;
    const thick = t.kind === 'landing' ? 0.5 : 0.4;
    k.box(x, t.top - thick, z, t.depth, thick, len, t.kind === 'stub' ? 'drystoneDark' : 'drystone', { yaw: t.angle });
    k.colBox(x, t.top - thick / 2, z, t.depth / 2, thick / 2, len / 2, Surface.Stone, { yaw: t.angle, tag: 'stair:rest' });
    if (t.kind === 'landing') {
      const first = i === 0 || treads[i - 1].kind !== 'landing';
      const last = i === treads.length - 1 || treads[i + 1].kind !== 'landing';
      if (first) {
        // Kerb posts at the outer corners, a lantern, and a chime under an arch on the wall.
        const lamp = k.lanternPost(Math.sin(t.angle) * (t.outer - 0.35), t.top, Math.cos(t.angle) * (t.outer - 0.35), 2.2);
        site.poi('lantern', `rest:lantern:${landingIx}`, 'Lantern', lamp.x, lamp.y, lamp.z, 8);
        const mid = treads[i + 1].angle;
        bracketBell(k, mid, t.inner * 0.985, t.top + 1.5);
        for (let j = 0; j < 3; j++) {
          const a = treads[i + j].angle;
          k.box(Math.sin(a) * (t.outer - 0.2), t.top, Math.cos(a) * (t.outer - 0.2), 2.3, 0.5, 0.4, 'drystoneDark', { yaw: a });
          k.colBox(Math.sin(a) * (t.outer - 0.2), t.top + 0.25, Math.cos(a) * (t.outer - 0.2), 1.15, 0.25, 0.2, Surface.Stone, { yaw: a });
        }
        landingIx++;
      }
      if (last) k.pennantPole(Math.sin(t.angle + 0.1) * (t.outer - 0.35), t.top, Math.cos(t.angle + 0.1) * (t.outer - 0.35), 3, WIND_YAW - k.yaw, LANDING_CLOTH[landingIx % 3], 1.4);
    }
    // Where the stair has broken, one fallen slab still hangs at an angle.
    if (t.kind === 'stub' && i > 0 && treads[i - 1].kind === 'step') {
      const a = t.angle - 0.03;
      k.box(Math.sin(a) * (t.inner + 1.75), t.top - 1.05, Math.cos(a) * (t.inner + 1.75), 1.3, 0.34, 1.2, 'drystoneDark', { yaw: a, pitch: 0.5, roll: 0.2 });
    }
  });

  // Platform: kerb stones with a gap at the head of the stair.
  const last = treads[treads.length - 1];
  parapet(k, H, REST_PLATFORM_RADIUS - 0.3, 18, ((last.angle % TAU) + TAU) % TAU, 0.34);

  buildGreatBell(k, H, last.angle);

  site.poi('landmark', 'place:rest', 'The Rest', REST.x, baseY, REST.z, 60);
  site.poi('bellShrine', 'voice:rest', 'The Rest', REST.x, baseY + H + 1.2, REST.z, REST_PLATFORM_RADIUS, { element: 'rest', bell: 'bell:rest' });
}

/** The giant cracked bell, hung in a frame of four leaning basalt piers and bronze beams. */
const buildGreatBell = (k: Kit, y: number, landingAngle: number): void => {
  const b = k.sub(0, y, 0, landingAngle + Math.PI / 4);
  const postR = 5.1, postH = 9.2, lean = 0.09;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU;
    const px = Math.sin(a) * postR, pz = Math.cos(a) * postR;
    // Lean each pier toward the centre: pitch tilts +Y toward local +Z, so face +Z inward.
    b.part('cylinder', px, 0, pz, 1.25, postH, 1.25, 'basalt', { segments: 6, taper: 0.62, yaw: a + Math.PI, pitch: lean });
    b.cyl(px, 0, pz, 1.7, 0.5, 'drystoneDark', { segments: 6 });
    b.colCyl(Math.sin(a) * (postR - 0.4), 0, Math.cos(a) * (postR - 0.4), 0.62, postH, Surface.Basalt);
    b.cyl(Math.sin(a) * (postR - postH * lean * 0.5), postH * 0.5, Math.cos(a) * (postR - postH * lean * 0.5), 1.2, 0.3, 'bronze', { segments: 6 });
  }
  const topR = postR - Math.sin(lean) * postH;
  const beamY = postH * Math.cos(lean) - 0.35;
  b.ring(0, beamY, 0, topR * 2 + 1.0, 0.55, 0.78, 'bronze', { segments: 12 });
  b.box(0, beamY + 0.5, 0, topR * 2 + 1.5, 0.6, 0.7, 'bronze', { yaw: Math.PI / 4 });
  b.box(0, beamY + 0.5, 0, topR * 2 + 1.5, 0.6, 0.7, 'bronze', { yaw: -Math.PI / 4 });
  b.cyl(0, beamY + 1.05, 0, 1.3, 0.5, 'verdigris', { segments: 8, taper: 0.5 });
  b.disc(0, beamY + 2.3, 0, 1.5, 0.12, 'bronze', 0.4, 12);
  b.cyl(0, beamY + 1.5, 0, 0.16, 0.9, 'bronze', { segments: 5 });

  // The bell: lip well above head height so the platform can be crossed underneath.
  const d = 5.4, h = 5.6, lip = 2.35;
  b.bell(0, lip, 0, d, h, 'bronze', { segments: 14 });
  b.torus(0, lip + h * 0.09, 0, d * 0.91, 0.26, 'copper', { segments: 14 });
  b.torus(0, lip + h * 0.56, 0, d * 0.615, 0.2, 'copper', { segments: 14 });
  b.cyl(0, lip + h - 0.1, 0, 0.5, beamY + 0.5 - (lip + h - 0.1), 'bronze', { segments: 6 });
  b.torus(-0.11, lip + h + 0.42, 0, 1.1, 0.22, 'bronze', { pitch: Math.PI / 2, yaw: Math.PI / 2, segments: 8 });
  // The clapper hangs still.
  b.cyl(0, lip + 0.2, 0, 0.16, h * 0.62, 'woodDark', { segments: 5 });
  b.ball(0, lip - 0.55, 0, 1.0, 'copper', { segments: 8 });
  // The crack: a jagged dark seam from the lip up the flank, with a faint glow in its depth.
  const profile: [number, number][] = [[1.0, 0.0], [0.93, 0.045], [0.8, 0.13], [0.69, 0.27], [0.62, 0.46], [0.6, 0.6]];
  const ca = 0.5;
  let prev: [number, number, number] | null = null;
  profile.forEach(([pr, ph], i) => {
    const a = ca + [0, 0.05, -0.04, 0.07, -0.02, 0.06][i];
    const r = pr * (d / 2) + 0.03;
    const p: [number, number, number] = [Math.sin(a) * r, lip + ph * h, Math.cos(a) * r];
    if (prev) {
      b.beam(prev[0], prev[1], prev[2], p[0], p[1], p[2], 0.34 - i * 0.045, 'shadow', { round: true, segments: 4 });
      if (i <= 3) b.beam(prev[0] * 1.012, prev[1], prev[2] * 1.012, p[0] * 1.012, p[1], p[2] * 1.012, 0.1 - i * 0.02, 'glowWhite', { round: true, segments: 4 });
    }
    prev = p;
  });
  b.colCyl(0, lip, 0, d * 0.36, h, Surface.Bronze, { tag: 'bell:rest' });
};

// ---- The sunken chamber ------------------------------------------------------------

/** A ring of standing stones around a half-buried bell, on the lake bed. Exposed when the Bowl drains. */
export function buildSunkenChamber(site: Site): void {
  const { x, z, r } = REST.sunken;
  const k = site.struct('sunken-chamber', 'sunkenChamber', x, z, { yaw: Math.atan2(REST.x - x, REST.z - z), name: 'The Fifth Voice' });
  // Floor: two rings of worn tile around the bell.
  k.ring(0, -0.05, 0, 9.4, 0.12, 0.74, 'plaster', { segments: 16 });
  k.tileBand(0, 0.02, 0, 4.25, 0.07, 18, ['tile'], 0);
  k.ring(0, -0.05, 0, 5.6, 0.13, 0.82, 'tile', { segments: 16 });

  // Standing stones, with one fallen.
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + 0.2;
    const rr = r - 1.9 + ((i * 5) % 3) * 0.25;
    const sx = Math.sin(a) * rr, sz = Math.cos(a) * rr;
    const gy = k.groundAt(sx, sz);
    const hgt = 2.7 + ((i * 7) % 4) * 0.34;
    if (i === 6) {
      k.part('cylinder', sx, gy + 0.35, sz, 1.25, hgt, 0.8, 'drystoneDark', { segments: 5, taper: 0.7, yaw: a + 1.2, pitch: 1.5 });
      k.colBox(sx + Math.sin(a + 1.2) * hgt * 0.5, gy + 0.4, sz + Math.cos(a + 1.2) * hgt * 0.5, 0.6, 0.4, hgt / 2, Surface.Stone, { yaw: a + 1.2 });
      continue;
    }
    k.part('cylinder', sx, gy - 0.7, sz, 1.3, hgt + 0.7, 0.85, i % 2 ? 'drystoneDark' : 'limestone', {
      segments: 5, taper: 0.66, yaw: a + 0.3, pitch: ((i * 13) % 5 - 2) * 0.035, roll: ((i * 11) % 5 - 2) * 0.03,
    });
    k.colCyl(sx, gy - 0.7, sz, 0.52, hgt + 0.7, Surface.Stone);
    if (i % 3 === 0) k.disc(Math.sin(a) * (rr - 0.42), gy + hgt * 0.62, Math.cos(a) * (rr - 0.42), 0.5, 0.06, 'bronze', a + Math.PI, 8);
  }

  // The fifth bell: half-buried, canted, green with age; something still glows under its lip.
  const d = 3.6, h = 3.8, tilt = 0.62;
  k.part('bell', 0, -1.0, -0.6, d, h, d, 'verdigris', { segments: 12, yaw: 0.4, pitch: tilt });
  k.part('torus', 0, -1.0, -0.6, d * 0.93, 0.18, d * 0.93, 'bronze', { segments: 12, yaw: 0.4, pitch: tilt });
  const [cx, cy, cz] = rotateYPR(0, h * 0.5, 0, 0.4, tilt, 0);
  k.colSphere(cx, -1.0 + cy, -0.6 + cz, d * 0.4, Surface.Bronze, { tag: 'bell:fifth' });
  const [tx, ty, tz] = rotateYPR(0, h * 0.86, 0, 0.4, tilt, 0);
  k.colSphere(tx, -1.0 + ty, -0.6 + tz, d * 0.25, Surface.Bronze, { tag: 'bell:fifth' });
  k.ball(0.5, -0.05, -1.45, 0.5, 'glowTeal', { segments: 6 });

  // Mural slab on the far side of the ring from the Rest.
  const m = k.sub(0, k.groundAt(0, -(r - 3.3)), -(r - 3.3), 0);
  m.box(0, -0.6, 0, 4.6, 3.3, 0.6, 'drystoneDark', { col: Surface.Stone });
  m.mural(0, 0.25, 0.33, 0, 3.8, 2.1, 2);

  site.poi('secret', 'secret:fifth-voice', 'The Fifth Voice', x, k.oy + 1, z, r, { bell: 'bell:fifth', hidden: true });
}
