// Paths of the Isle of Quire: the Round, the coastal loop, a spoke to each
// region's heart, and short connectors to the landmarks. The network is pure
// layout (it never depends on the seed); applying it grades the terrain so the
// paths are smooth to walk, and flags their samples. No three.js.

import { clamp, lerp } from '../../core/math';
import {
  BELLOWS, CLAPPER_ROCK, CODA_POINT, COAST_PATH_RADIUS, DRUMHEAD, FEN, HUB, HUSH_GROVE, KILN, LOWING_COVE, REEDCROWN,
  ROUND_RADIUS, ROUND_WIDTH, TINES, polar, type P2,
} from './layout';
import {
  F_LAVA, F_NOPROP, F_PAD, F_PATH, F_POOL, F_PROTECT, F_RIVER, Polyline, RES, sampleField, si, smoothPath, sstep,
  type GenCtx,
} from './gen-util';
import { BELLOWS_LINE, CANYON_FLOOR, FEN_WATER_LEVEL, KNUCKLES_LINE, MASSIF, VOICE_SLOT_LINE } from './terrain';

export interface PathSpec {
  id: string;
  name: string;
  /** Full width of the walking surface in metres. */
  width: number;
  /** Smoothed centre-line. For a closed path the last point repeats the first. */
  pts: P2[];
  closed: boolean;
  /** Steepest gradient along the path (rise over run). */
  grade: number;
  /** Slope of the cut / fill beside the path, and how far it may reach. */
  shoulder: number;
  reach: number;
  /** Prescribed heights (ledge ramps): linear from h0 to h1 over the path, level for the last `tail` metres. */
  fixed?: { h0: number; h1: number; tail: number };
  /** Never grade below this height (causeways over wet ground). */
  minHeight?: number;
}

const SUMMIT = REEDCROWN.summit;
/** Point on the summit massif at bearing `b` (degrees from the summit) and fraction `t` of the way out to its foot. */
function massifPoint(b: number, t: number): P2 {
  const a = (b * Math.PI) / 180;
  const sx = Math.sin(a), sz = -Math.cos(a);
  const ax = sx < 0 ? MASSIF.west : MASSIF.east, az = sz > 0 ? MASSIF.south : MASSIF.north;
  const R = 1 / Math.sqrt((sx / ax) * (sx / ax) + (sz / az) * (sz / az));
  return { x: SUMMIT.x + sx * R * t, z: SUMMIT.z + sz * R * t };
}
function massifLeg(ctrl: Array<[number, number]>, stepDeg = 6): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const [b0, t0] = ctrl[i], [b1, t1] = ctrl[i + 1];
    const n = Math.max(1, Math.round(Math.abs(b1 - b0) / stepDeg));
    for (let j = 0; j < n; j++) out.push(massifPoint(lerp(b0, b1, j / n), lerp(t0, t1, j / n)));
  }
  const [bl, tl] = ctrl[ctrl.length - 1];
  out.push(massifPoint(bl, tl));
  return out;
}

function arc(cx: number, cz: number, b0: number, b1: number, r0: number, r1: number, stepDeg = 5): P2[] {
  const out: P2[] = [];
  const n = Math.max(1, Math.round(Math.abs(b1 - b0) / stepDeg));
  for (let j = 0; j <= n; j++) {
    const p = polar(lerp(b0, b1, j / n), lerp(r0, r1, j / n));
    out.push({ x: cx + p.x, z: cz + p.z });
  }
  return out;
}

const xz = (x: number, z: number): P2 => ({ x, z });

/** Trail up the summit massif: three long traverses across its west flank. */
export const SUMMIT_TRAIL_CTRL: Array<[number, number]> = [
  [238, 0.94], [255, 0.885], [284, 0.765], [294, 0.74], [300, 0.722], [303, 0.695], [300, 0.668], [294, 0.652],
  [284, 0.635], [250, 0.555], [220, 0.485], [211, 0.47], [205.5, 0.45], [203, 0.422], [205.5, 0.395], [211, 0.378],
  [222, 0.36], [255, 0.3], [296, 0.21], [318, 0.1], [330, 0.0],
];

let cached: PathSpec[] | null = null;

/** The designed path network. Independent of the seed. */
export function getPathNetwork(): PathSpec[] {
  if (cached) return cached;
  const list: PathSpec[] = [];
  const add = (
    id: string, name: string, width: number, ctrl: P2[], o: Partial<PathSpec> & { step?: number; raw?: boolean } = {},
  ): void => {
    const closed = o.closed ?? false;
    const pts = o.raw ? ctrl.slice() : smoothPath(ctrl, o.step ?? 2.5, closed);
    list.push({
      id, name, width, pts, closed,
      grade: o.grade ?? 0.34, shoulder: o.shoulder ?? 0.8, reach: o.reach ?? 13,
      fixed: o.fixed, minHeight: o.minHeight,
    });
  };

  // ---- the Round ----
  {
    const ring: P2[] = [];
    for (let k = 0; k < 120; k++) ring.push(polar(k * 3, ROUND_RADIUS));
    add('round', 'The Round', ROUND_WIDTH, ring, { closed: true, grade: 0.27, shoulder: 0.7, reach: 14 });
  }

  // ---- the coastal loop ----
  // It keeps to the designed radius where it can (the bridges and waystones stand there) and
  // swings wide of the summit massif, the Crucible, the fen, the quarry and the Drumhead mesas.
  {
    const C = COAST_PATH_RADIUS;
    const ctrl: P2[] = [
      polar(357, C + 38), polar(3, C + 35), xz(28, -320), xz(33, -303.5), polar(8.4, C), polar(12, C), polar(16, C),
      polar(20, C), polar(25, C), polar(30, C), polar(35, C), polar(40, C), polar(44, C - 2), polar(47, C - 5),
      polar(51, C), polar(56, C), polar(61, C), polar(64, C), polar(66.4, C), polar(69, C), polar(73, C), polar(79, C),
      polar(85, C), polar(91, C), polar(96, C - 2), polar(100.5, C - 14), polar(106, C - 26), polar(111, C - 21),
      polar(115, C), polar(120, C), polar(125, C), polar(129, C + 3), polar(134, C + 13), polar(141, C + 17),
      polar(148, C + 17), polar(153, C + 12), polar(157, C + 4), polar(161, C), polar(165, C), polar(170, C),
      polar(175, C), polar(180, C), polar(185, C), polar(190, C), polar(195, C), polar(200, C), polar(206, C),
      polar(212, C), polar(218, C), polar(224, C), polar(230, C), polar(235, C + 1), polar(240, C + 4),
      polar(244, C + 9), polar(248, C + 31), polar(252.3, C + 49), polar(256.5, C + 47), polar(260, C + 33),
      polar(263, C + 13), polar(265.5, C + 1), polar(267.6, C), polar(270, C),
      xz(-301, -16), xz(-296.5, -30.5), xz(-286, -52), xz(-283, -82), xz(-277, -111), xz(-272, -137),
      polar(303, C), polar(307, C), polar(311, C + 3), polar(314, C + 6), polar(318, C + 3), polar(324, C),
      polar(330, C), polar(335, C + 2), polar(340, C + 12), polar(345, C + 26), polar(351, C + 35),
    ];
    add('coast', 'Coast Path', 3.5, ctrl, { closed: true, grade: 0.32, reach: 17 });
  }

  // ---- spokes ----
  add('spoke-reedcrown', 'Treble Stair and Crown Trail', 3, [
    polar(-20, ROUND_RADIUS), xz(-36, -160), REEDCROWN.trebleStair, xz(-40, -186), xz(-62, -192), ...massifLeg(SUMMIT_TRAIL_CTRL),
  ], { grade: 0.42, shoulder: 1.5, reach: 9, step: 2 });
  add('spoke-kiln', 'Kiln Road', 3.5, [
    polar(92, ROUND_RADIUS), xz(190, -2), xz(222, 2), xz(240, 3), KILN.center, xz(286, 12), polar(88, COAST_PATH_RADIUS),
  ]);
  add('spoke-terraces', 'Scale Walk', 3.5, [
    polar(193.5, ROUND_RADIUS), xz(-44, 168), xz(-50, 190), xz(-42, 214), xz(-46, 238), xz(-44, 262), xz(-46, 286),
    polar(188, COAST_PATH_RADIUS),
  ]);
  add('spoke-cove', 'Cove Pass', 3.5, [
    polar(225, ROUND_RADIUS), polar(225, 182), polar(225.5, 208), polar(228, 240), polar(224.5, 272),
    polar(226, COAST_PATH_RADIUS),
  ]);
  const M = DRUMHEAD.mesa;
  const rampStart = { x: M.x + polar(85, 40.7).x, z: M.z + polar(85, 40.7).z };
  add('spoke-drumhead', 'Canyon Road', 3.5, [
    polar(277, ROUND_RADIUS), xz(-176, -38), xz(-201, -35.5), xz(-215, -24), rampStart,
  ]);
  // Ledge ramp winding up Drumhead Mesa: an outer tier, a hairpin, then the inner tier to the top.
  add('mesa-ramp', 'Drumhead Ramp', 4.5, [
    ...arc(M.x, M.z, 85, 49, 40.7, 40.7), ...arc(M.x, M.z, 46.5, 43, 39.6, 36.4), ...arc(M.x, M.z, 41, 158, 35.2, 35.2),
    ...arc(M.x, M.z, 161, 168, 33.5, 26),
  ], { raw: true, shoulder: 6, reach: 7, fixed: { h0: CANYON_FLOOR, h1: M.top, tail: 9 } });

  // ---- connectors ----
  add('hush', 'Hush Lane', 3, [polar(315, ROUND_RADIUS), polar(315, 190), HUSH_GROVE, polar(314, 290), polar(313, COAST_PATH_RADIUS + 5)]);
  add('knuckles-east', 'Knuckles Track', 3, [polar(294, ROUND_RADIUS), KNUCKLES_LINE[KNUCKLES_LINE.length - 1]]);
  add('voice-slot', 'Voice Slot', 2.6, [xz(-277, -111), ...VOICE_SLOT_LINE.slice(1)], { shoulder: 3, reach: 4 });
  add('bellows', 'Bellows Floor', 3.5, [
    polar(47, COAST_PATH_RADIUS - 5), BELLOWS_LINE[1], BELLOWS,
    { x: lerp(BELLOWS_LINE[0].x, BELLOWS.x, 0.2), z: lerp(BELLOWS_LINE[0].z, BELLOWS.z, 0.2) },
  ], { shoulder: 3, reach: 5 });
  add('tines', 'Causeway Track', 3, [polar(163, COAST_PATH_RADIUS), xz(93, 322), TINES.causewayFrom]);
  add('coda', 'Coda Track', 3, [polar(43, COAST_PATH_RADIUS - 1), polar(45, 324), CODA_POINT, { x: CODA_POINT.x * 1.04, z: CODA_POINT.z * 1.04 }]);
  add('clapper', 'Clapper Track', 3, [polar(316, COAST_PATH_RADIUS + 5), CLAPPER_ROCK, { x: CLAPPER_ROCK.x * 1.045, z: CLAPPER_ROCK.z * 1.045 }]);
  add('descant', 'Descant Way', 3, [
    polar(40, ROUND_RADIUS), polar(38, 172), polar(34, 202), polar(32, 232), polar(31, 264), polar(32, COAST_PATH_RADIUS),
  ], { grade: 0.38 });
  add('springs', 'Spring Path', 2.5, [massifPoint(236, 0.925), xz(-88, -206), xz(-99, -213)], { shoulder: 1.2, reach: 6 });
  add('tremolo', 'Falls Path', 2.5, [polar(6.3, ROUND_RADIUS + 1), xz(11.5, -172), xz(9.5, -190), xz(13.5, -204)], { shoulder: 2, reach: 4 });
  add('fen', 'Fen Causeway', 3, [polar(141, COAST_PATH_RADIUS + 17), { x: FEN.x, z: FEN.z }, polar(146, 248)], { minHeight: FEN_WATER_LEVEL + 0.3, shoulder: 0.5, reach: 5 });
  add('lowing', 'Cove Sand', 3, [polar(226, COAST_PATH_RADIUS), LOWING_COVE]);
  add('hub-gong', 'Green Walk', 3, [HUB.gong, HUB.center, polar(225, ROUND_RADIUS)]);

  cached = list;
  return list;
}

/** Fill ctx.pathClear with the distance to the nearest path centre-line (up to `cap` metres). */
export function rasterisePathClearance(ctx: GenCtx, cap = 30): void {
  const out = ctx.pathClear;
  out.fill(1e9);
  for (const p of getPathNetwork()) {
    ctx.dist.fill(1e9);
    const [x0, z0, x1, z1] = new Polyline(p.pts).rasterise(ctx, cap);
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const i = iz * RES + ix;
        const d = ctx.dist[i] - p.width * 0.5;
        if (d < out[i]) out[i] = d;
      }
    }
  }
}

const PIN = F_RIVER | F_POOL | F_LAVA | F_PAD | F_PROTECT | F_PATH;
const DS = 1;

/** Grade the terrain along every path and flag the path samples. Runs after pads. */
export function applyPaths(ctx: GenCtx): void {
  const H = ctx.h, F = ctx.flags;
  for (const spec of getPathNetwork()) {
    const poly = new Polyline(spec.pts);
    const n = Math.max(2, Math.ceil(poly.length / DS) + 1);
    const prof = new Float32Array(n);
    const pin = new Uint8Array(n);
    const hw = spec.width * 0.5;

    // 1. heights and pinned samples along the centre-line
    for (let k = 0; k < n; k++) {
      const s = Math.min(k * DS, poly.length);
      const x = poly.xAt(s), z = poly.zAt(s);
      const i = si(z) * RES + si(x);
      let t = sampleField(H, x, z);
      const f = F[i];
      if ((f & PIN) !== 0) pin[k] = 1;
      if (ctx.poolId[i] > 0 && (f & F_POOL) !== 0 && H[i] < ctx.poolLevel[i]) t = Math.max(t, ctx.poolLevel[i] - 0.22);
      prof[k] = t;
    }

    // Hairpins stay nearly level, so the two legs of a switchback agree where they run close together.
    const ease = new Float32Array(n);
    {
      const ta = { x: 0, z: 0 }, tb = { x: 0, z: 0 };
      for (let k = 0; k < n; k++) {
        const s = Math.min(k * DS, poly.length);
        poly.tangentAt(Math.max(0, s - 4.5), ta);
        poly.tangentAt(Math.min(poly.length, s + 4.5), tb);
        ease[k] = lerp(0.2, 1, sstep(-0.3, 0.72, ta.x * tb.x + ta.z * tb.z));
      }
    }

    if (spec.fixed) {
      // Rise in proportion to the eased distance travelled.
      const end = Math.max(1, poly.length - spec.fixed.tail);
      let total = 0;
      for (let k = 0; k < n && k * DS <= end; k++) total += ease[k];
      let acc = 0;
      for (let k = 0; k < n; k++) {
        prof[k] = lerp(spec.fixed.h0, spec.fixed.h1, clamp(acc / total, 0, 1));
        if (k * DS <= end) acc += ease[k];
      }
    } else {
      // 2. smooth, then limit the gradient
      const tmp = new Float32Array(n);
      const wrap = spec.closed;
      for (let pass = 0; pass < 2; pass++) {
        const R = 5;
        for (let k = 0; k < n; k++) {
          if (pin[k]) { tmp[k] = prof[k]; continue; }
          let sum = 0, cnt = 0;
          for (let j = -R; j <= R; j++) {
            let q = k + j;
            if (wrap) q = ((q % (n - 1)) + (n - 1)) % (n - 1);
            else if (q < 0 || q >= n) continue;
            sum += prof[q]; cnt++;
          }
          tmp[k] = sum / cnt;
        }
        prof.set(tmp);
      }
      if (spec.minHeight !== undefined) for (let k = 0; k < n; k++) if (!pin[k] && prof[k] < spec.minHeight) prof[k] = spec.minHeight;
      const g0 = spec.grade * DS;
      const rounds = wrap ? 2 : 1;
      for (let round = 0; round < rounds; round++) {
        // cut
        for (let k = 1; k < n; k++) { const g = g0 * ease[k]; if (!pin[k] && prof[k] > prof[k - 1] + g) prof[k] = prof[k - 1] + g; }
        if (wrap && !pin[0] && prof[0] > prof[n - 2] + g0) prof[0] = prof[n - 2] + g0;
        for (let k = n - 2; k >= 0; k--) { const g = g0 * ease[k]; if (!pin[k] && prof[k] > prof[k + 1] + g) prof[k] = prof[k + 1] + g; }
        if (wrap) prof[n - 1] = prof[0];
        // fill up to pinned high points
        for (let k = 1; k < n; k++) { const g = g0 * ease[k]; if (!pin[k] && prof[k] < prof[k - 1] - g) prof[k] = prof[k - 1] - g; }
        for (let k = n - 2; k >= 0; k--) { const g = g0 * ease[k]; if (!pin[k] && prof[k] < prof[k + 1] - g) prof[k] = prof[k + 1] - g; }
        if (wrap) prof[n - 1] = prof[0];
      }
    }

    // 3. grade the terrain
    const reach = hw + spec.reach;
    ctx.dist.fill(1e9);
    const [x0, z0, x1, z1] = poly.rasterise(ctx, reach);
    const mark = new Int32Array((x1 - x0 + 1) * (z1 - z0 + 1));
    let nm = 0;
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const i = iz * RES + ix;
        const d = ctx.dist[i];
        if (d > reach) continue;
        const f = F[i];
        if (d <= hw + 0.45) mark[nm++] = i;
        if ((f & (F_PAD | F_PROTECT | F_LAVA | F_RIVER | F_PATH)) !== 0) continue;
        if ((f & F_POOL) !== 0) continue; // pools are bridged, never filled
        const fs = clamp(ctx.param[i] / DS, 0, n - 1.001);
        const k = Math.floor(fs);
        const p = prof[k] + (prof[k + 1] - prof[k]) * (fs - k);
        const a = 0.1 + (d > hw ? spec.shoulder * (d - hw) : 0);
        const h = H[i];
        if (h > p + a) H[i] = p + a;
        else if (h < p - a) H[i] = p - a;
      }
    }
    // Flag after grading, so a path does not pin itself.
    for (let q = 0; q < nm; q++) F[mark[q]] |= F_PATH | F_NOPROP;
  }
}
