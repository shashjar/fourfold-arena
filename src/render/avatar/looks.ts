// The looks: ten fighters, the training dummy and a generated fallback.
//
// Each look is a build (proportions) plus a `make` function that models every
// rigid body segment into a Geo, lists the cloth strips that swing from the
// body, and the glowing attachments. Colours come from the fighter definition
// (main, secondary, accent) plus a few fixed naturals (skin, hair, leather).

import * as THREE from 'three';
import { Geo, xf, type Ring } from './geo';
import { deriveDims, SEGMENTS, type Build, type Dims, type SegName } from './rig';
import { bakeHand, BAKED_HANDS, CURL_LEVELS, THUMB_LEVELS, type HandStyle } from './hands';
import type { AvatarDef } from './types';

const PI = Math.PI;

/** A hanging piece of cloth simulated as a chain (see cloth.ts). */
export interface StripDef {
  joint: SegName;
  /** Top edge end points in the joint's local space. */
  a: readonly [number, number, number];
  b: readonly [number, number, number];
  /** Rest hang direction in joint space and total length. */
  dir: readonly [number, number, number];
  len: number;
  /** Rows below the anchored edge. */
  nodes: number;
  /** Tip width relative to the top edge. */
  widthEnd: number;
  color: number;
  /** Colour of the last row (hems, tips). */
  colorEnd?: number;
  /** 0 = loose ribbon … 1 = heavy coat that keeps its drape. */
  stiff: number;
  /** Collision groups: 1 = legs, 2 = torso. */
  collide: number;
  /** Rigid shape hanging from the tip, modelled downward from its origin. */
  weight?: Geo;
}

export interface GlowDef {
  joint: SegName;
  geo: Geo;
  color: number;
  intensity: number;
}

export interface LookCtx {
  d: Dims;
  seg: Record<SegName, Geo>;
  strips: StripDef[];
  glows: GlowDef[];
  /** Main, secondary, accent. */
  c: readonly [number, number, number];
  hands: [HandStyle, HandStyle];
  skin: number;
}

interface LookDef {
  build: Build;
  skin: number;
  /** Posed as a rigid prop (the dummy): no locomotion, no limbs. */
  rigid?: boolean;
  make(ctx: LookCtx): void;
}

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------

const _c1 = new THREE.Color();
const _c2 = new THREE.Color();
export function mixHex(a: number, b: number, t: number): number {
  _c1.setHex(a, THREE.SRGBColorSpace);
  _c2.setHex(b, THREE.SRGBColorSpace);
  _c1.lerp(_c2, t);
  return _c1.getHex(THREE.SRGBColorSpace);
}
const dark = (a: number, k = 0.7): number => mixHex(a, 0x15131c, 1 - k);
const light = (a: number, k = 0.3): number => mixHex(a, 0xfff6e6, k);

const EYE = 0x1d1a24;
const LEATHER = 0x4a352a;
const WOOD = 0x7a5a3c;
const BRASS = 0xc9a23a;
const STEEL = 0x9aa3ad;

// ---------------------------------------------------------------------------
// Shared body parts
// ---------------------------------------------------------------------------

const neckR = (d: Dims): number => d.head * 0.2;

function torso(ctx: LookCtx, o: { pelvis: number; spine: number; chest: number; neck?: number; quilt?: boolean }): void {
  const { d, seg } = ctx;
  const ph = PI / 8;
  const nr = neckR(d);
  seg.pelvis.c(o.pelvis).shade(0.84, 1).tube(
    [
      [-0.115, d.hipsW * 0.6, d.hipsD * 0.7],
      [-0.035, d.hipsW, d.hipsD],
      [d.pelvisH * 0.55, (d.hipsW + d.waistW) * 0.5, (d.hipsD + d.waistD) * 0.5],
      [d.pelvisH + 0.012, d.waistW, d.waistD],
    ],
    8, undefined, { phase: ph },
  );
  const sp: Ring[] = [
    [-0.012, d.waistW, d.waistD],
    [d.spineH + 0.012, d.chestW * 0.94, d.chestD * 0.97],
  ];
  if (o.quilt) sp.splice(1, 0, [d.spineH * 0.5, d.waistW * 0.5 + d.chestW * 0.47 + 0.012, d.waistD * 0.5 + d.chestD * 0.485 + 0.012]);
  seg.spine.c(o.spine).shade(0.88, 1).tube(sp, 8, undefined, { phase: ph });
  const ch: Ring[] = [
    [-0.012, d.chestW * 0.94, d.chestD * 0.97],
    [d.chestH * 0.45, d.chestW, d.chestD],
    [d.chestH * 0.8, Math.max(d.shoulder * 0.98, d.chestW * 0.8), d.chestD * 0.86],
    [d.chestH * 0.99, nr * 1.7, nr * 1.5, 0, 0.01],
  ];
  if (o.quilt) ch.splice(1, 0, [d.chestH * 0.22, d.chestW * 0.97 + 0.014, d.chestD * 0.985 + 0.014]);
  seg.chest.c(o.chest).shade(0.88, 1).tube(ch, 8, undefined, { phase: ph });
  seg.chest.c(o.neck ?? ctx.skin).shade(0.86, 0.98).tube(
    [
      [d.chestH * 0.9, nr, nr, 0, 0.012],
      [d.chestH + d.neck + 0.05, nr * 0.9, nr * 0.9, 0, 0.012],
    ],
    6, undefined, { phase: PI / 6, capB: false },
  );
}

function arms(ctx: LookCtx, o: { upper: number; fore: number; upperMul?: number; foreMul?: number; cuff?: number; cuffLen?: number; cuffMul?: number; quilt?: boolean }): void {
  const { d, seg } = ctx;
  for (const k of ['L', 'R'] as const) {
    const u = seg[`upper${k}`], f = seg[`fore${k}`];
    const r = d.armR * (o.upperMul ?? 1);
    const ur: Ring[] = [
      [0.052, r * 0.45, r * 0.45],
      [0.014, r * 1.03, r * 1.03],
      [-d.upper * 0.3, r * 1.06, r * 1.06],
      [-d.upper - 0.012, r * 0.84, r * 0.84],
    ];
    if (o.quilt) ur.splice(3, 0, [-d.upper * 0.62, r * 0.9, r * 0.9], [-d.upper * 0.66, r * 1.02, r * 1.02]);
    u.c(o.upper).shade(0.86, 1).tube(ur, 6, undefined, { phase: PI / 6 });
    const rf = d.armR * (o.foreMul ?? 1);
    const cl = o.cuff !== undefined ? (o.cuffLen ?? 0.05) : 0;
    f.c(o.fore).shade(0.9, 1).tube(
      [
        [0.014, rf * 0.86, rf * 0.86],
        [-d.fore * 0.3, rf * 0.92, rf * 0.92],
        [-d.fore + cl, rf * 0.72, rf * 0.62],
      ],
      6, undefined, { phase: PI / 6 },
    );
    if (o.cuff !== undefined) {
      const m = o.cuffMul ?? 1.12;
      f.c(o.cuff).shade(0.92, 1).tube(
        [
          [-d.fore + cl + 0.006, rf * 0.74 * m, rf * 0.66 * m],
          [-d.fore - 0.004, rf * 0.7 * m, rf * 0.6 * m],
        ],
        6, undefined, { phase: PI / 6 },
      );
    }
  }
}

function legs(ctx: LookCtx, o: { thigh: number; shin: number; foot: number; thighMul?: number; shinMul?: number; boot?: number; bootH?: number; bootMul?: number; sole?: number; toe?: number }): void {
  const { d, seg } = ctx;
  for (const k of ['L', 'R'] as const) {
    const t = seg[`thigh${k}`], s = seg[`shin${k}`], f = seg[`foot${k}`];
    const r = d.legR * (o.thighMul ?? 1);
    t.c(o.thigh).shade(0.84, 1).tube(
      [
        [0.05, r * 0.9, r * 0.9],
        [-d.thigh * 0.3, r * 1.03, r * 1.03],
        [-d.thigh - 0.012, d.legR * 0.76 * (o.shinMul ?? 1), d.legR * 0.76 * (o.shinMul ?? 1)],
      ],
      6, undefined, { phase: PI / 6 },
    );
    const rs = d.legR * (o.shinMul ?? 1);
    const bh = o.boot !== undefined ? Math.min(d.shin * 0.85, o.bootH ?? 0.18) : 0;
    s.c(o.shin).shade(0.84, 1).tube(
      [
        [0.014, rs * 0.78, rs * 0.78],
        [-d.shin * 0.28, rs * 0.8, rs * 0.82, 0, 0.012],
        [-d.shin + Math.max(bh, 0.012), rs * (0.56 + 0.2 * (bh / d.shin)), rs * (0.56 + 0.2 * (bh / d.shin))],
      ],
      6, undefined, { phase: PI / 6 },
    );
    if (o.boot !== undefined) {
      const m = o.bootMul ?? 1.1;
      s.c(o.boot).shade(0.82, 1).tube(
        [
          [-d.shin + bh + 0.012, rs * 0.74 * m, rs * 0.74 * m],
          [-d.shin + bh - 0.02, rs * 0.68 * m, rs * 0.68 * m],
          [-d.shin - 0.01, rs * 0.6 * m, rs * 0.62 * m],
        ],
        6, undefined, { phase: PI / 6 },
      );
    }
    // Foot: a wedge from heel to toe, sole on the ground.
    const fs = d.foot, ah = d.ankleH, K = Math.SQRT2;
    const m = xf(0, 0, 0, -PI / 2, 0, 0);
    f.c(o.foot).shade(0.8, 1).tube(
      [
        [-0.075 * fs, 0.04 * fs * K, 0.03 * K, 0, -ah + 0.03],
        [-0.015 * fs, 0.05 * fs * K, (ah + 0.02) * 0.5 * K, 0, -ah + (ah + 0.02) * 0.5],
        [0.095 * fs, 0.056 * fs * K, 0.03 * fs * K, 0, -ah + 0.03 * fs],
        [0.185 * fs, 0.046 * fs * K, 0.019 * fs * K, 0, -ah + 0.019 * fs],
      ],
      4, m, { phase: PI / 4 },
    );
    if (o.toe !== undefined) {
      f.c(o.toe).shade(0.85, 1).tube(
        [
          [0.12 * fs, 0.056 * fs * K, 0.03 * fs * K, 0, -ah + 0.029 * fs],
          [0.19 * fs, 0.049 * fs * K, 0.022 * fs * K, 0, -ah + 0.021 * fs],
        ],
        4, m, { phase: PI / 4 },
      );
    }
  }
}

interface HeadOpts {
  skin: number;
  brow?: number;
  /** Jaw width factor (1 = normal, <1 gaunt, >1 round). */
  jaw?: number;
  /** Chin length factor. */
  chin?: number;
  eyeH?: number;
  noEyes?: boolean;
  cheeks?: number;
  /** Mouth colour (a small bar); omit for none. */
  mouth?: number;
}

/** Head in head-joint space: base of the skull at the origin, crown at d.head, face toward -Z. Returns half width / depth. */
function headBase(ctx: LookCtx, o: HeadOpts): { hw: number; hd: number; front: number } {
  const { d, seg } = ctx;
  const g = seg.head;
  const hh = d.head, hw = d.headW, hd = d.headW * 1.1;
  const jaw = o.jaw ?? 1, chin = o.chin ?? 1;
  g.c(o.skin).shade(0.9, 1.02).tube(
    [
      [-0.02 * chin, hw * 0.5 * jaw, hd * 0.55, 0, -0.012],
      [hh * 0.16, hw * 0.86 * jaw, hd * 0.9, 0, -0.004],
      [hh * 0.42, hw, hd],
      [hh * 0.74, hw * 0.99, hd * 1.0],
      [hh * 0.93, hw * 0.72, hd * 0.76],
      [hh, hw * 0.3, hd * 0.34],
    ],
    8, undefined, { phase: PI / 8 },
  );
  const front = hd * Math.cos(PI / 8);
  if (!o.noEyes) {
    const ey = hh * (o.eyeH ?? 0.52);
    for (const s of [-1, 1]) {
      g.c(EYE).shade(1, 1).box(0.026, 0.036, 0.014, xf(s * hw * 0.42, ey, -front - 0.001));
      if (o.brow !== undefined) g.c(o.brow).box(0.05, 0.012, 0.016, xf(s * hw * 0.42, ey + 0.036, -front - 0.002, 0, 0, s * -0.12));
    }
  }
  // Nose.
  g.c(o.skin, 0.9).shade(0.9, 1).box(0.026, 0.045, 0.034, xf(0, hh * 0.4, -front - 0.008, 0.25, 0, 0), 0.6, 0.6);
  if (o.cheeks !== undefined) {
    for (const s of [-1, 1]) g.c(o.cheeks).shade(1, 1).box(0.034, 0.022, 0.01, xf(s * hw * 0.62, hh * 0.36, -front + 0.006, 0, s * -0.5, 0));
  }
  if (o.mouth !== undefined) g.c(o.mouth).shade(1, 1).box(0.05, 0.012, 0.01, xf(0, hh * 0.22, -front + 0.004));
  return { hw, hd, front };
}

/** Hair cap hugging the skull above `from` (fraction of head height), shifted back so the face stays clear. */
function hairCap(ctx: LookCtx, color: number, from = 0.6, back = 0.016, puff = 1.07): void {
  const { d, seg } = ctx;
  const hh = d.head, hw = d.headW * puff, hd = d.headW * 1.1 * puff;
  seg.head.c(color).shade(0.85, 1.05).tube(
    [
      [hh * from, hw, hd, 0, back],
      [hh * 0.8, hw * 1.0, hd, 0, back],
      [hh * 0.97, hw * 0.74, hd * 0.78, 0, back],
      [hh * 1.04, hw * 0.3, hd * 0.34, 0, back],
    ],
    8, undefined, { phase: PI / 8 },
  );
  // Back of the head down to the nape.
  seg.head.c(color).shade(0.8, 1).wall(0.15, PI - 0.15, 4, hh * 0.18, hw * 0.9, hd * 0.98, hh * from + 0.01, hw * 1.0, hd * 1.02, xf(0, 0, back));
}

/** Panels hanging from an elliptical rim (coat skirts, robes). Angles: 0 = +X, π/2 = back. */
function skirt(ctx: LookCtx, joint: SegName, y: number, rx: number, rz: number, spans: readonly (readonly [number, number])[], len: number, color: number, o: { hem?: number; stiff?: number; widthEnd?: number; nodes?: number; flare?: number } = {}): void {
  for (const [a0, a1] of spans) {
    const am = (a0 + a1) / 2;
    ctx.strips.push({
      joint,
      a: [Math.cos(a0) * rx, y, Math.sin(a0) * rz],
      b: [Math.cos(a1) * rx, y, Math.sin(a1) * rz],
      dir: [Math.cos(am) * (o.flare ?? 0.14), -1, Math.sin(am) * (o.flare ?? 0.14)],
      len,
      nodes: o.nodes ?? 3,
      widthEnd: o.widthEnd ?? 1.25,
      color,
      colorEnd: o.hem,
      stiff: o.stiff ?? 0.6,
      collide: 1,
    });
  }
}

const skinHand = (ctx: LookCtx, scale: number): HandStyle => ({ scale, palm: ctx.skin, fingers: ctx.skin });

// ---------------------------------------------------------------------------
// The fighters
// ---------------------------------------------------------------------------

const ines: LookDef = {
  build: { height: 1.66, head: 0.26, headW: 0.105, neck: 0.045, shoulder: 0.2, chestW: 0.205, chestD: 0.155, waistW: 0.195, waistD: 0.155, hipsW: 0.205, hipsD: 0.155, hipX: 0.1, leg: 0.455, arm: 0.34, armR: 0.058, legR: 0.086, hand: 1.12, foot: 1.05 },
  skin: 0xc68e63,
  make(ctx) {
    const { d, seg, c } = ctx;
    const [teal, mustard, navy] = c;
    const hair = 0x55555e, rope = 0xd2b680, boot = 0x2b2622;
    torso(ctx, { pelvis: navy, spine: navy, chest: teal });
    arms(ctx, { upper: teal, fore: navy, upperMul: 1.08, cuff: mustard, cuffLen: 0.04 });
    legs(ctx, { thigh: navy, shin: navy, foot: boot, boot, bootH: 0.2, thighMul: 1.05, sole: 0 });
    ctx.hands = [skinHand(ctx, d.hand), skinHand(ctx, d.hand)];
    const h = headBase(ctx, { skin: ctx.skin, brow: hair, jaw: 1.05, mouth: dark(ctx.skin, 0.72) });
    hairCap(ctx, hair, 0.58, 0.02, 1.05);
    seg.head.c(hair).shade(0.8, 1).ball(0.062, 0.055, 0.06, xf(0, d.head * 0.3, h.hd + 0.03));
    // Cone rain-hat: wide, shallow, with a dark underside.
    const hy = d.head * 0.77;
    const tilt = xf(0, 0, 0.012, 0.07, 0, 0);
    seg.head.c(mustard).shade(0.84, 1.08).tube([[hy, 0.36, 0.36], [hy + 0.075, 0.2, 0.2], [hy + 0.19, 0.012, 0.012]], 10, tilt, { capB: false });
    seg.head.c(dark(mustard, 0.5)).shade(1, 1).tube([[hy - 0.002, 0.355, 0.355], [hy + 0.045, 0.1, 0.1]], 10, tilt, { capB: false, capT: false, twoSided: true });
    seg.head.c(teal).shade(0.95, 1).tube([[hy + 0.078, 0.2, 0.2], [hy + 0.105, 0.158, 0.158]], 10, xf(0, 0.003, 0.012, 0.07, 0, 0), { capB: false, capT: false });
    // Oilskin poncho: a yoke over the shoulders, pointed flaps front and back.
    const y0 = d.chestH * 0.3;
    const rx = d.shoulder + d.armR + 0.085, rz = d.chestD + 0.1;
    seg.chest.c(teal).shade(0.8, 1.02).tube(
      [
        [y0, rx, rz],
        [d.chestH * 0.72, d.shoulder + d.armR * 0.75 + 0.02, d.chestD + 0.045],
        [d.chestH + 0.03, neckR(d) * 1.55, neckR(d) * 1.5, 0, 0.012],
      ],
      8, undefined, { phase: PI / 8, capB: false, capT: false, twoSided: true },
    );
    seg.chest.c(mustard).shade(1, 1).tube([[y0 - 0.022, rx + 0.004, rz + 0.004], [y0 + 0.006, rx - 0.004, rz - 0.004]], 8, undefined, { phase: PI / 8, capB: false, capT: false, twoSided: true });
    seg.chest.c(mustard).shade(1, 1).tube([[d.chestH + 0.012, neckR(d) * 1.75, neckR(d) * 1.7, 0, 0.012], [d.chestH + 0.045, neckR(d) * 1.45, neckR(d) * 1.4, 0, 0.012]], 8, undefined, { phase: PI / 8, capB: false, capT: false, twoSided: true });
    const fx = rx * 0.72;
    ctx.strips.push(
      { joint: 'chest', a: [-fx, y0, -rz * 0.86], b: [fx, y0, -rz * 0.86], dir: [0, -1, -0.16], len: 0.5, nodes: 3, widthEnd: 0.22, color: teal, colorEnd: mustard, stiff: 0.55, collide: 3 },
      { joint: 'chest', a: [fx, y0, rz * 0.86], b: [-fx, y0, rz * 0.86], dir: [0, -1, 0.16], len: 0.56, nodes: 3, widthEnd: 0.22, color: teal, colorEnd: mustard, stiff: 0.55, collide: 3 },
    );
    // Belt and the rope coil on the left hip.
    seg.pelvis.c(LEATHER).shade(1, 1).tube([[d.pelvisH * 0.5, d.hipsW * 0.5 + d.waistW * 0.5 + 0.012, d.hipsD * 0.5 + d.waistD * 0.5 + 0.012], [d.pelvisH * 0.5 + 0.045, d.waistW + 0.016, d.waistD + 0.016]], 8, undefined, { phase: PI / 8 });
    for (let i = 0; i < 3; i++) {
      seg.pelvis.c(rope, 1 - i * 0.06).shade(0.8, 1.05).torus(0.1 - i * 0.006, 0.024, 8, 4, xf(-(d.hipsW + 0.035 + i * 0.022), -0.07, 0.01, 0.1 * i, 0, PI / 2));
    }
  },
};

const oskar: LookDef = {
  build: { height: 1.96, head: 0.25, headW: 0.09, neck: 0.07, shoulder: 0.19, chestW: 0.17, chestD: 0.12, waistW: 0.14, waistD: 0.11, hipsW: 0.15, hipsD: 0.12, hipX: 0.082, leg: 0.535, arm: 0.36, armR: 0.044, legR: 0.064, hand: 1.1, foot: 1.1 },
  skin: 0xe0c3ae,
  make(ctx) {
    const { d, seg, c } = ctx;
    const [ice, slate, fur] = c;
    const trouser = dark(slate, 0.62), boot = 0x23262d;
    // The long coat carries his colour: frost blue, with slate sleeves-ends and trim.
    const coat = mixHex(ice, slate, 0.16);
    torso(ctx, { pelvis: coat, spine: coat, chest: coat });
    arms(ctx, { upper: coat, fore: slate, cuff: fur, cuffLen: 0.07, cuffMul: 1.45 });
    legs(ctx, { thigh: trouser, shin: trouser, foot: boot, boot, bootH: 0.3, toe: ice });
    ctx.hands = [{ scale: d.hand, palm: 0x2c3038, fingers: 0x2c3038 }, { scale: d.hand, palm: 0x2c3038, fingers: 0x2c3038 }];
    const h = headBase(ctx, { skin: ctx.skin, jaw: 0.82, chin: 2.2, noEyes: true, mouth: dark(ctx.skin, 0.7) });
    // Pointed pale goatee lengthens the gaunt face.
    seg.head.c(fur, 0.92).shade(0.85, 1).tube([[-0.1, 0.006, 0.006, 0, -0.02], [-0.01, 0.04, 0.03, 0, -0.012], [d.head * 0.14, 0.05, 0.028, 0, 0.0]], 5, xf(0, 0, -h.front + 0.012), { phase: -PI / 2 });
    // Knit cap with a rolled ice-pale brim.
    const cy = d.head * 0.64;
    seg.head.c(dark(slate, 0.8)).shade(0.85, 1.05).tube([[cy, h.hw * 1.1, h.hd * 1.1], [d.head * 0.92, h.hw * 0.9, h.hd * 0.92], [d.head * 1.1, h.hw * 0.4, h.hd * 0.42]], 8, undefined, { phase: PI / 8 });
    seg.head.c(ice).shade(0.9, 1).tube([[cy - 0.012, h.hw * 1.14, h.hd * 1.14], [cy + 0.04, h.hw * 1.15, h.hd * 1.15]], 8, undefined, { phase: PI / 8, capB: false, capT: false, twoSided: true });
    // Disc goggles: big pale lenses in dark rims, on a strap.
    const gy = d.head * 0.5;
    seg.head.c(0x23262d).shade(1, 1).tube([[gy - 0.02, h.hw * 1.03, h.hd * 1.03], [gy + 0.02, h.hw * 1.03, h.hd * 1.03]], 8, undefined, { phase: PI / 8, capB: false, capT: false });
    for (const s of [-1, 1]) {
      const m = xf(s * h.hw * 0.5, gy, -h.front - 0.012, PI / 2, 0, 0);
      seg.head.c(0x23262d).shade(1, 1).tube([[-0.02, 0.058, 0.058], [0.022, 0.056, 0.056]], 8, m);
      seg.head.c(light(ice, 0.35)).shade(1.1, 1.1).tube([[0.022, 0.046, 0.046], [0.03, 0.04, 0.04]], 8, m);
    }
    // Fur collar and hem.
    seg.chest.c(fur).shade(0.82, 1.05).torus(0.135, 0.085, 8, 5, xf(0, d.chestH - 0.012, 0.012, 0.16, 0, 0), PI * 2, 0, 0.8);
    // Long coat: skirt panels to the shins, open at the front.
    const sy = d.pelvisH * 0.2;
    seg.pelvis.c(coat).shade(0.84, 1).tube([[-0.05, d.hipsW + 0.03, d.hipsD + 0.03], [d.pelvisH + 0.015, d.waistW + 0.012, d.waistD + 0.012]], 8, undefined, { phase: PI / 8, capB: false, capT: false, twoSided: true });
    // Slate front placket.
    seg.chest.c(slate).shade(1, 1).box(0.05, d.chestH * 0.78, 0.014, xf(0, d.chestH * 0.4, -d.chestD * 0.97 - 0.004, -0.04, 0, 0));
    seg.spine.c(slate).shade(1, 1).box(0.05, d.spineH, 0.014, xf(0, d.spineH * 0.5, -d.waistD * 0.98 - 0.006));
    seg.pelvis.c(LEATHER).shade(1, 1).tube([[d.pelvisH * 0.72, d.waistW + 0.02, d.waistD + 0.02], [d.pelvisH * 0.72 + 0.04, d.waistW + 0.02, d.waistD + 0.02]], 8, undefined, { phase: PI / 8 });
    skirt(ctx, 'pelvis', sy - 0.04, d.hipsW + 0.03, d.hipsD + 0.03, [[-1.2, -0.25], [-0.25, 0.75], [0.75, PI / 2], [PI / 2, PI - 0.75], [PI - 0.75, PI + 0.25], [PI + 0.25, PI + 1.2]], d.legLen * 0.66, coat, { hem: fur, stiff: 0.7, widthEnd: 1.3, nodes: 3 });
    // Ice tongs dangling from the belt.
    const tg = new Geo();
    tg.c(STEEL).shade(0.8, 1.05);
    tg.torus(0.035, 0.011, 6, 4, xf(0, -0.03, 0, PI / 2, 0, 0));
    for (const s of [-1, 1]) {
      tg.box(0.02, 0.26, 0.016, xf(s * 0.045, -0.19, 0, 0, 0, s * 0.3));
      tg.box(0.02, 0.15, 0.016, xf(s * 0.062, -0.38, 0, 0, 0, s * -0.42));
      tg.c(ice).box(0.03, 0.03, 0.02, xf(s * 0.03, -0.455, 0, 0, 0, s * -0.42), 0.3, 1).c(STEEL);
    }
    ctx.strips.push({ joint: 'pelvis', a: [d.hipsW * 0.62, d.pelvisH * 0.72, -d.hipsD - 0.05], b: [d.hipsW * 0.62 + 0.03, d.pelvisH * 0.72, -d.hipsD - 0.05], dir: [0.1, -1, -0.1], len: 0.07, nodes: 1, widthEnd: 1, color: LEATHER, stiff: 0.35, collide: 1, weight: tg });
  },
};

const ottoline: LookDef = {
  build: { height: 1.58, head: 0.255, headW: 0.112, neck: 0.03, shoulder: 0.235, chestW: 0.255, chestD: 0.2, waistW: 0.275, waistD: 0.235, hipsW: 0.275, hipsD: 0.225, hipX: 0.125, leg: 0.42, arm: 0.345, armR: 0.072, legR: 0.098, hand: 1.5, foot: 1.1 },
  skin: 0xd8a283,
  make(ctx) {
    const { d, seg, c } = ctx;
    const [rust, stone, cream] = c;
    const hair = 0xb9b4ae, boot = 0x3a2c25, stocking = 0x6d6259;
    torso(ctx, { pelvis: rust, spine: rust, chest: rust });
    arms(ctx, { upper: rust, fore: ctx.skin, upperMul: 1.1 });
    legs(ctx, { thigh: stocking, shin: stocking, foot: boot, boot, bootH: 0.16, bootMul: 1.2 });
    const gaunt: HandStyle = { scale: d.hand, palm: stone, fingers: light(stone, 0.12), blocky: true, plate: dark(stone, 0.8) };
    ctx.hands = [gaunt, gaunt];
    const h = headBase(ctx, { skin: ctx.skin, brow: hair, jaw: 1.14, cheeks: 0xd9836f, mouth: dark(ctx.skin, 0.7), eyeH: 0.5 });
    // Stone gauntlets: blocky bracers swallowing the forearms.
    for (const k of ['L', 'R'] as const) {
      const f = seg[`fore${k}`];
      const r = d.armR;
      f.c(stone).shade(0.8, 1.05).tube([[-d.fore * 0.34, r * 1.28, r * 1.28], [-d.fore * 0.42, r * 1.5, r * 1.5], [-d.fore - 0.02, r * 1.34, r * 1.22]], 6, undefined, { phase: PI / 6 });
      f.c(dark(stone, 0.78)).shade(1, 1).tube([[-d.fore * 0.7, r * 1.5, r * 1.44], [-d.fore * 0.8, r * 1.48, r * 1.4]], 6, undefined, { phase: PI / 6, capB: false, capT: false });
    }
    // Headscarf: over the crown, knotted at the nape, a triangle down the back.
    const sy = d.head * 0.62;
    seg.head.c(hair).shade(1, 1).box(h.hw * 1.5, 0.03, 0.02, xf(0, sy - 0.006, -h.front + 0.002));
    seg.head.c(cream).shade(0.84, 1.04).tube([[sy, h.hw * 1.1, h.hd * 1.1, 0, 0.004], [d.head * 0.84, h.hw * 1.07, h.hd * 1.1, 0, 0.008], [d.head * 1.0, h.hw * 0.72, h.hd * 0.8, 0, 0.012], [d.head * 1.06, h.hw * 0.25, h.hd * 0.3, 0, 0.012]], 8, undefined, { phase: PI / 8 });
    seg.head.c(cream).shade(0.8, 1).wall(0.05, PI - 0.05, 4, d.head * 0.1, h.hw * 0.98, h.hd * 1.05, sy + 0.01, h.hw * 1.1, h.hd * 1.1, xf(0, 0, 0.004));
    // Rust border along the brow and the hem, so it reads as cloth rather than hair.
    seg.head.c(rust).shade(0.9, 1).tube([[sy - 0.004, h.hw * 1.13, h.hd * 1.13, 0, 0.004], [sy + 0.026, h.hw * 1.125, h.hd * 1.125, 0, 0.005]], 8, undefined, { phase: PI / 8, capB: false, capT: false, twoSided: true });
    seg.head.c(rust).shade(0.9, 1).wall(0.05, PI - 0.05, 4, d.head * 0.1 - 0.004, h.hw * 1.0, h.hd * 1.07, d.head * 0.1 + 0.024, h.hw * 1.01, h.hd * 1.075, xf(0, 0, 0.005));
    seg.head.c(cream, 0.95).shade(0.8, 1).prism([-0.09, 0.02, 0.09, 0.02, 0, -0.19], 0.02, xf(0, d.head * 0.16, h.hd * 1.04 + 0.012, 0.22, 0, 0));
    seg.head.c(cream).ball(0.032, 0.026, 0.026, xf(0, d.head * 0.17, h.hd * 1.1 + 0.02));
    // Dress skirt (short, flared) and the apron.
    const wy = d.pelvisH + 0.01;
    seg.pelvis.c(rust).shade(0.74, 1).tube([[-0.25, d.hipsW + 0.075, d.hipsD + 0.085], [-0.04, d.hipsW + 0.03, d.hipsD + 0.03], [wy, d.waistW + 0.006, d.waistD + 0.006]], 8, undefined, { phase: PI / 8, capB: false, capT: false, twoSided: true });
    seg.spine.c(cream).shade(0.95, 1).tube([[-0.01, d.waistW + 0.014, d.waistD + 0.014], [0.05, d.waistW + 0.012, d.waistD + 0.014]], 8, undefined, { phase: PI / 8 });
    // Bib.
    seg.chest.c(cream).shade(0.9, 1).box(d.chestW * 1.15, d.chestH * 0.62, 0.02, xf(0, d.chestH * 0.3, -d.chestD * 0.93 - 0.006, -0.06, 0, 0), 0.8, 1);
    for (const s of [-1, 1]) seg.chest.c(cream).box(0.035, d.chestH * 0.5, 0.016, xf(s * d.chestW * 0.42, d.chestH * 0.78, -d.chestD * 0.78, -0.5, 0, s * 0.3));
    seg.spine.c(cream).shade(0.9, 1).box(d.waistW * 1.25, d.spineH + 0.02, 0.02, xf(0, d.spineH * 0.5 + 0.02, -d.waistD * 0.93 - 0.01));
    ctx.strips.push(
      { joint: 'pelvis', a: [-d.hipsW * 0.72, wy - 0.01, -d.hipsD - 0.04], b: [d.hipsW * 0.72, wy - 0.01, -d.hipsD - 0.04], dir: [0, -1, -0.16], len: 0.47, nodes: 3, widthEnd: 1.1, color: cream, colorEnd: dark(cream, 0.9), stiff: 0.6, collide: 1 },
      { joint: 'pelvis', a: [0.01, wy, d.hipsD + 0.03], b: [0.06, wy, d.hipsD + 0.03], dir: [0.15, -1, 0.2], len: 0.24, nodes: 2, widthEnd: 0.8, color: cream, stiff: 0.2, collide: 1 },
      { joint: 'pelvis', a: [-0.06, wy, d.hipsD + 0.03], b: [-0.01, wy, d.hipsD + 0.03], dir: [-0.15, -1, 0.2], len: 0.2, nodes: 2, widthEnd: 0.8, color: cream, stiff: 0.2, collide: 1 },
    );
  },
};

const idris: LookDef = {
  build: { height: 1.76, head: 0.25, headW: 0.097, neck: 0.055, shoulder: 0.178, chestW: 0.158, chestD: 0.112, waistW: 0.122, waistD: 0.098, hipsW: 0.142, hipsD: 0.11, hipX: 0.082, leg: 0.505, arm: 0.365, armR: 0.041, legR: 0.06, hand: 1.08, foot: 1.0 },
  skin: 0xa5693f,
  make(ctx) {
    const { d, seg, c } = ctx;
    const [sand, umber, teal] = c;
    torso(ctx, { pelvis: sand, spine: ctx.skin, chest: umber });
    arms(ctx, { upper: ctx.skin, fore: ctx.skin });
    legs(ctx, { thigh: sand, shin: sand, foot: ctx.skin, thighMul: 1.32, shinMul: 1.22, boot: dark(umber, 0.85), bootH: 0.13, bootMul: 0.84 });
    ctx.hands = [skinHand(ctx, d.hand), skinHand(ctx, d.hand)];
    const h = headBase(ctx, { skin: ctx.skin, jaw: 0.94, chin: 1.3, noEyes: true });
    // The grin.
    seg.head.c(0xf4ecd8).shade(1, 1).box(0.062, 0.02, 0.01, xf(0, d.head * 0.2, -h.front + 0.006), 1.3, 1);
    // Open vest: bare chest shows in a V; wraps on the forearms; sandal straps.
    seg.chest.c(ctx.skin).shade(0.95, 1).prism([-0.012, 0, 0.012, 0, 0.085, d.chestH * 0.92, -0.085, d.chestH * 0.92], 0.016, xf(0, 0.005, -d.chestD * 0.93 - 0.004, -0.04, 0, 0));
    for (const k of ['L', 'R'] as const) {
      const f = seg[`fore${k}`];
      const r = d.armR;
      for (let i = 0; i < 3; i++) f.c(i === 1 ? teal : sand).shade(1, 1).tube([[-d.fore * (0.5 + i * 0.16), r * 0.9, r * 0.84], [-d.fore * (0.5 + i * 0.16) - 0.035, r * 0.84, r * 0.76]], 6, undefined, { phase: PI / 6, capB: false, capT: false });
      seg[`foot${k}`].c(dark(umber, 0.8)).shade(1, 1).box(0.115 * d.foot, 0.02, 0.03, xf(0, -d.ankleH + 0.062 * d.foot, -0.09 * d.foot));
    }
    // Teal sash with two tails at the left hip.
    seg.pelvis.c(teal).shade(0.9, 1).tube([[d.pelvisH * 0.42, d.hipsW * 0.45 + d.waistW * 0.55 + 0.016, d.hipsD * 0.45 + d.waistD * 0.55 + 0.016], [d.pelvisH + 0.03, d.waistW + 0.014, d.waistD + 0.014]], 8, undefined, { phase: PI / 8 });
    seg.pelvis.c(teal).ball(0.04, 0.035, 0.035, xf(-d.waistW - 0.01, d.pelvisH * 0.7, -0.02));
    ctx.strips.push(
      { joint: 'pelvis', a: [-d.waistW - 0.03, d.pelvisH * 0.68, -0.05], b: [-d.waistW - 0.03, d.pelvisH * 0.68, 0.0], dir: [-0.25, -1, -0.05], len: 0.46, nodes: 3, widthEnd: 1.5, color: teal, colorEnd: sand, stiff: 0.25, collide: 1 },
      { joint: 'pelvis', a: [-d.waistW - 0.03, d.pelvisH * 0.68, 0.0], b: [-d.waistW - 0.03, d.pelvisH * 0.68, 0.045], dir: [-0.2, -1, 0.12], len: 0.34, nodes: 3, widthEnd: 1.4, color: teal, stiff: 0.25, collide: 1 },
    );
    // Head-wrap: stacked coils and a tail down the back.
    const wy = d.head * 0.66;
    seg.head.c(sand).shade(0.84, 1.04).tube([[wy, h.hw * 1.16, h.hd * 1.14], [wy + 0.05, h.hw * 1.24, h.hd * 1.2], [d.head * 0.98, h.hw * 1.02, h.hd * 1.0], [d.head * 1.1, h.hw * 0.42, h.hd * 0.42]], 8, undefined, { phase: PI / 8 });
    seg.head.c(dark(sand, 0.86)).shade(1, 1).torus(h.hw * 1.14, 0.022, 8, 4, xf(0, wy + 0.075, 0.004, 0.22, 0, 0.18));
    seg.head.c(sand).shade(0.8, 1).wall(0.2, PI - 0.2, 4, d.head * 0.22, h.hw * 0.96, h.hd * 1.02, wy + 0.01, h.hw * 1.14, h.hd * 1.12);
    ctx.strips.push({ joint: 'head', a: [0.035, d.head * 0.5, h.hd * 1.1], b: [-0.035, d.head * 0.5, h.hd * 1.1], dir: [0.1, -1, 0.3], len: 0.5, nodes: 4, widthEnd: 1.3, color: sand, colorEnd: teal, stiff: 0.15, collide: 2 });
    // Brass sieve-goggles: stubby drums over the eyes.
    const gy = d.head * 0.5;
    seg.head.c(umber).shade(1, 1).tube([[gy - 0.018, h.hw * 1.03, h.hd * 1.03], [gy + 0.018, h.hw * 1.03, h.hd * 1.03]], 8, undefined, { phase: PI / 8, capB: false, capT: false });
    for (const s of [-1, 1]) {
      const m = xf(s * h.hw * 0.48, gy, -h.front - 0.004, PI / 2, 0, 0);
      seg.head.c(BRASS).shade(0.8, 1.1).tube([[-0.016, 0.05, 0.05], [0.04, 0.043, 0.043]], 7, m);
      seg.head.c(dark(BRASS, 0.5)).shade(1, 1).tube([[0.04, 0.034, 0.034], [0.044, 0.03, 0.03]], 7, m);
    }
    // Shovel blade strapped across the back, rising behind the right shoulder.
    const bm = xf(0.085, d.chestH * 0.55, d.chestD + 0.055, 0.1, 0, -0.42);
    const sh = new Geo();
    sh.c(STEEL).shade(0.78, 1.08).prism([-0.135, 0.06, -0.15, 0.3, -0.07, 0.42, 0, 0.47, 0.07, 0.42, 0.15, 0.3, 0.135, 0.06, 0.05, -0.03, -0.05, -0.03], 0.022);
    sh.c(dark(STEEL, 0.75)).shade(1, 1).box(0.035, 0.36, 0.012, xf(0, 0.2, 0.014));
    sh.c(umber).shade(0.8, 1).box(0.036, 0.62, 0.036, xf(0, -0.33, 0));
    sh.c(umber).box(0.15, 0.036, 0.036, xf(0, -0.65, 0));
    seg.chest.add(sh, bm);
    seg.chest.c(LEATHER).shade(1, 1).box(0.035, d.chestH * 1.15, 0.02, xf(0.0, d.chestH * 0.45, -d.chestD * 0.9 - 0.012, -0.05, 0, 0.75));
  },
};

const teo: LookDef = {
  build: { height: 1.84, head: 0.245, headW: 0.096, neck: 0.06, shoulder: 0.185, chestW: 0.165, chestD: 0.115, waistW: 0.135, waistD: 0.105, hipsW: 0.15, hipsD: 0.115, hipX: 0.085, leg: 0.535, arm: 0.355, armR: 0.045, legR: 0.066, hand: 1.18, foot: 1.18 },
  skin: 0xb87a50,
  make(ctx) {
    const { d, seg, c } = ctx;
    const [orange, coal, gold] = c;
    const shirt = 0xe9dfca, trouser = 0x5d4c44, boot = 0x25232a, hair = 0x2a1d18, wrap = 0xe6dcc6;
    // Short orange work jacket over a pale shirt; coal cap, trim and trousers.
    torso(ctx, { pelvis: trouser, spine: shirt, chest: orange });
    arms(ctx, { upper: orange, fore: ctx.skin, cuff: wrap, cuffLen: 0.09, cuffMul: 1.06 });
    legs(ctx, { thigh: trouser, shin: trouser, foot: boot, boot, bootH: 0.17, bootMul: 1.25, toe: orange });
    const hs: HandStyle = { scale: d.hand, palm: wrap, fingers: ctx.skin };
    ctx.hands = [hs, hs];
    const h = headBase(ctx, { skin: ctx.skin, brow: hair, jaw: 0.95, mouth: 0xf2e9d8 });
    hairCap(ctx, hair, 0.56, 0.02, 1.05);
    // Flat cap: a wide soft disc tipped forward, short peak.
    const cm = xf(0, d.head * 0.86, -0.012, -0.16, 0, 0.05);
    seg.head.c(coal).shade(0.86, 1.1).tube([[-0.01, h.hw * 1.12, h.hd * 1.14], [0.03, h.hw * 1.42, h.hd * 1.5, 0, -0.012], [0.062, h.hw * 1.24, h.hd * 1.3, 0, -0.012], [0.078, h.hw * 0.5, h.hd * 0.55, 0, 0]], 8, cm, { phase: PI / 8 });
    seg.head.c(dark(coal, 0.75)).shade(1, 1).box(h.hw * 1.5, 0.014, 0.085, xf(0, d.head * 0.83, -h.hd * 1.36, -0.42, 0, 0), 0.75, 1);
    seg.head.c(orange).shade(1, 1).ball(0.018, 0.012, 0.018, xf(0, d.head * 0.86 + 0.082, -0.022));
    // Jacket hem and collar; shirt tails show below.
    seg.chest.c(coal).shade(0.84, 1).tube([[-0.05, d.chestW * 0.98 + 0.012, d.chestD + 0.016], [0.02, d.chestW * 0.97, d.chestD + 0.002]], 8, undefined, { phase: PI / 8, capB: false, capT: false, twoSided: true });
    // Scarf: a fat ring at the neck and two tails that trail.
    seg.chest.c(gold).shade(0.84, 1.05).torus(neckR(d) * 1.65, 0.042, 8, 5, xf(0, d.chestH + 0.012, 0.008, 0.18, 0, 0), PI * 2, 0, 0.85);
    seg.chest.c(gold).ball(0.04, 0.04, 0.035, xf(-0.07, d.chestH - 0.012, -0.075));
    ctx.strips.push(
      { joint: 'chest', a: [-0.03, d.chestH + 0.01, 0.1], b: [-0.11, d.chestH + 0.01, 0.075], dir: [-0.15, -1, 0.45], len: 0.62, nodes: 5, widthEnd: 1.25, color: gold, colorEnd: coal, stiff: 0.1, collide: 2 },
      { joint: 'chest', a: [-0.1, d.chestH - 0.02, -0.07], b: [-0.045, d.chestH - 0.02, -0.095], dir: [-0.1, -1, -0.12], len: 0.3, nodes: 3, widthEnd: 1.2, color: gold, colorEnd: coal, stiff: 0.25, collide: 2 },
    );
    // Belt, braces.
    seg.pelvis.c(LEATHER).shade(1, 1).tube([[d.pelvisH * 0.7, d.waistW + 0.014, d.waistD + 0.014], [d.pelvisH + 0.02, d.waistW + 0.012, d.waistD + 0.012]], 8, undefined, { phase: PI / 8 });
    // Lamp pole across the back with the lantern above the left shoulder.
    const x0 = 0.24, y0 = -0.3, x1 = -0.33, y1 = d.chestH + 0.5, z = d.chestD + 0.045;
    const len = Math.hypot(x1 - x0, y1 - y0), ang = Math.atan2(-(x1 - x0), y1 - y0);
    seg.chest.c(WOOD).shade(0.8, 1.05).box(0.03, len, 0.03, xf((x0 + x1) / 2, (y0 + y1) / 2, z, 0, 0, ang));
    seg.chest.c(LEATHER).shade(1, 1).box(0.04, d.chestH * 1.3, 0.02, xf(0, d.chestH * 0.45, -d.chestD * 0.92 - 0.012, -0.05, 0, -0.62));
    // Hook and lantern cage.
    const lx = x1 - 0.015, ly = y1 - 0.13;
    seg.chest.c(coal).shade(1, 1).box(0.012, 0.05, 0.012, xf(lx, ly + 0.105, z));
    seg.chest.c(coal).shade(0.9, 1).tube([[0.068, 0.07, 0.07], [0.1, 0.012, 0.012]], 4, xf(lx, ly, z), { phase: PI / 4 });
    seg.chest.c(coal).shade(1, 1).box(0.115, 0.016, 0.115, xf(lx, ly - 0.075, z));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) seg.chest.c(coal).box(0.012, 0.15, 0.012, xf(lx + sx * 0.048, ly, z + sz * 0.048));
    const lamp = new Geo();
    lamp.c(0xffffff).shade(1, 1).tube([[-0.066, 0.05, 0.05], [0, 0.06, 0.06], [0.066, 0.045, 0.045]], 4, xf(lx, ly, z), { phase: PI / 4 });
    ctx.glows.push({ joint: 'chest', geo: lamp, color: gold, intensity: 2.4 });
  },
};

const honoria: LookDef = {
  build: { height: 1.74, head: 0.245, headW: 0.09, neck: 0.075, shoulder: 0.155, chestW: 0.135, chestD: 0.105, waistW: 0.108, waistD: 0.094, hipsW: 0.13, hipsD: 0.105, hipX: 0.074, leg: 0.52, arm: 0.345, armR: 0.038, legR: 0.056, hand: 1.02, foot: 0.95 },
  skin: 0xe4cbb6,
  make(ctx) {
    const { d, seg, c } = ctx;
    const [wine, yellow, silver] = c;
    const copper = 0xc0703a, shoe = 0x241a20, under = 0x2e2430;
    torso(ctx, { pelvis: wine, spine: wine, chest: wine });
    arms(ctx, { upper: wine, fore: wine, foreMul: 1.15, cuff: yellow, cuffLen: 0.06, cuffMul: 1.5 });
    legs(ctx, { thigh: under, shin: under, foot: shoe });
    const hs: HandStyle = { scale: d.hand, palm: ctx.skin, fingers: ctx.skin, tips: copper };
    ctx.hands = [skinHand(ctx, d.hand), hs];
    const h = headBase(ctx, { skin: ctx.skin, brow: dark(silver, 0.6), jaw: 0.86, chin: 1.5, mouth: 0x8c3b4a });
    // Silver hair swept back into a high bun, three long copper pins.
    hairCap(ctx, silver, 0.64, 0.014, 1.04);
    const bx = 0, by = d.head * 1.02, bz = h.hd * 0.55;
    seg.head.c(silver).shade(0.85, 1.05).ball(0.062, 0.058, 0.062, xf(bx, by, bz));
    for (const [rz, rx] of [[0.75, 0.2], [-0.75, 0.2], [0.0, -0.5]] as const) {
      const m = xf(bx, by, bz, rx, 0, rz);
      seg.head.c(copper).shade(0.9, 1.1).box(0.012, 0.44, 0.012, m);
      seg.head.c(yellow).shade(1, 1).ball(0.02, 0.02, 0.02, new THREE.Matrix4().multiplyMatrices(m, xf(0, 0.225, 0)), 4, 2);
    }
    // Stiff collar: a tall fan behind the head, yellow inside.
    const cm = xf(0, d.chestH - 0.012, 0.02, -0.3, 0, 0);
    const nr = neckR(d);
    seg.chest.c(wine).shade(0.82, 1).wall(-0.5, PI + 0.5, 7, 0, nr * 1.7, nr * 1.7, 0.24, 0.19, 0.17, cm);
    seg.chest.c(yellow).shade(0.9, 1).wall(-0.5, PI + 0.5, 7, 0.004, nr * 1.62, nr * 1.62, 0.236, 0.18, 0.16, cm);
    // Stole: two yellow bands down the front, a seal at the breast.
    for (const s of [-1, 1]) seg.chest.c(yellow).shade(0.9, 1).box(0.036, d.chestH * 0.95, 0.014, xf(s * 0.05, d.chestH * 0.45, -d.chestD * 0.95 - 0.004, -0.05, 0, s * -0.08));
    seg.spine.c(yellow).shade(1, 1).tube([[d.spineH * 0.1, d.waistW + 0.012, d.waistD + 0.012], [d.spineH * 0.1 + 0.05, d.waistW + 0.014, d.waistD + 0.014]], 8, undefined, { phase: PI / 8 });
    // Split robe: four long panels to the ankle, yellow hems.
    const ry = d.pelvisH * 0.5;
    seg.pelvis.c(wine).shade(0.84, 1).tube([[-0.07, d.hipsW + 0.03, d.hipsD + 0.03], [d.pelvisH + 0.012, d.waistW + 0.01, d.waistD + 0.01]], 8, undefined, { phase: PI / 8, capB: false, capT: false, twoSided: true });
    skirt(ctx, 'pelvis', ry - 0.07, d.hipsW + 0.03, d.hipsD + 0.03, [[-PI / 2 + 0.06, 0.12], [0.2, PI / 2 - 0.04], [PI / 2 + 0.04, PI - 0.2], [PI - 0.12, PI * 1.5 - 0.06]], d.legLen * 0.84, wine, { hem: yellow, stiff: 0.55, widthEnd: 1.5, nodes: 4, flare: 0.2 });
  },
};

const miri: LookDef = {
  build: { height: 1.56, head: 0.25, headW: 0.1, neck: 0.045, shoulder: 0.15, chestW: 0.13, chestD: 0.1, waistW: 0.105, waistD: 0.09, hipsW: 0.135, hipsD: 0.105, hipX: 0.075, leg: 0.5, arm: 0.35, armR: 0.036, legR: 0.057, hand: 1.08, foot: 1.0 },
  skin: 0xc9976a,
  make(ctx) {
    const { d, seg, c } = ctx;
    const [mint, pink, cream] = c;
    const hair = 0x2b2f3e, spar = 0x9a7b55;
    torso(ctx, { pelvis: mint, spine: pink, chest: cream });
    arms(ctx, { upper: ctx.skin, fore: ctx.skin, cuff: pink, cuffLen: 0.05, cuffMul: 1.2 });
    legs(ctx, { thigh: mint, shin: ctx.skin, foot: cream, thighMul: 1.3, shinMul: 1.0 });
    ctx.hands = [skinHand(ctx, d.hand), skinHand(ctx, d.hand)];
    const h = headBase(ctx, { skin: ctx.skin, brow: hair, jaw: 1.0, eyeH: 0.48, mouth: dark(ctx.skin, 0.7), cheeks: 0xe28a7f });
    // Choppy bob with a pink-tied topknot.
    hairCap(ctx, hair, 0.6, 0.012, 1.1);
    for (const s of [-1, 1]) seg.head.c(hair).shade(0.8, 1).box(0.03, d.head * 0.4, h.hd * 1.5, xf(s * h.hw * 1.06, d.head * 0.42, 0.012, 0, 0, s * 0.1), 1, 0.8);
    seg.head.c(pink).shade(1, 1).tube([[d.head * 1.03, 0.034, 0.034], [d.head * 1.07, 0.034, 0.034]], 6, xf(0, 0, 0.02));
    seg.head.c(hair).shade(0.9, 1.1).tube([[d.head * 1.07, 0.03, 0.03], [d.head * 1.17, 0.058, 0.058], [d.head * 1.25, 0.012, 0.012]], 6, xf(0, 0, 0.02, 0.25, 0, 0));
    // Cropped jacket edge, gathered trousers, ankle wraps and bells.
    seg.chest.c(mint).shade(1, 1).tube([[-0.02, d.chestW * 0.96 + 0.01, d.chestD + 0.012], [0.02, d.chestW * 0.97 + 0.004, d.chestD + 0.006]], 8, undefined, { phase: PI / 8 });
    for (const s of [-1, 1]) seg.chest.c(spar).shade(1, 1).box(0.022, d.chestH * 0.9, 0.014, xf(s * 0.07, d.chestH * 0.48, -d.chestD * 0.93 - 0.004, -0.05, 0, 0));
    for (const k of ['L', 'R'] as const) {
      const s = seg[`shin${k}`];
      s.c(mint).shade(0.9, 1).tube([[0.02, d.legR * 1.02, d.legR * 1.02], [-d.shin * 0.2, d.legR * 0.74, d.legR * 0.74]], 6, undefined, { phase: PI / 6 });
      s.c(pink).shade(1, 1).tube([[-d.shin + 0.085, d.legR * 0.62, d.legR * 0.62], [-d.shin + 0.03, d.legR * 0.56, d.legR * 0.58]], 6, undefined, { phase: PI / 6 });
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * PI * 2 + 0.5;
        s.c(BRASS).shade(0.8, 1.15).ball(0.022, 0.022, 0.022, xf(Math.cos(a) * d.legR * 0.66, -d.shin + 0.045, Math.sin(a) * d.legR * 0.66), 5, 3);
      }
    }
    // Kite-frame backpack: a diamond of cloth on two spars, wider than her shoulders.
    const kz = d.chestD + 0.085;
    const top = d.chestH + 0.47, mid = d.chestH * 0.78, bot = -0.4, wing = 0.37;
    const km = xf(0, 0, kz, 0.1, 0, 0);
    const ch = seg.chest;
    ch.c(mint).shade(1, 1).tri2([0, top, 0, -wing, mid, 0, 0, mid, 0.02], km);
    ch.c(light(mint, 0.25)).tri2([0, top, 0, wing, mid, 0, 0, mid, 0.02], km);
    ch.c(mint, 0.9).tri2([-wing, mid, 0, 0, bot, 0, 0, mid, 0.02], km);
    ch.c(mint, 0.8).tri2([wing, mid, 0, 0, bot, 0, 0, mid, 0.02], km);
    ch.c(spar).shade(0.9, 1).box(0.02, top - bot, 0.02, xf(0, (top + bot) / 2, kz + 0.03 + ((top + bot) / 2) * 0.1, 0.1, 0, 0));
    ch.c(spar).box(wing * 2, 0.02, 0.02, xf(0, mid, kz + 0.03 + mid * 0.1));
    ch.c(pink).shade(1, 1).ball(0.04, 0.04, 0.03, xf(0, mid, kz + 0.035 + mid * 0.1), 5, 3);
    for (const s of [-1, 1]) ch.c(pink).ball(0.025, 0.025, 0.025, xf(s * wing, mid, kz + mid * 0.1), 4, 2);
    ch.c(pink).ball(0.025, 0.025, 0.025, xf(0, top, kz + top * 0.1), 4, 2);
    const tipZ = kz + bot * 0.1;
    const tails: readonly [number, number, number][] = [[-0.03, pink, 0.95], [0.0, cream, 0.8], [0.03, mint, 0.68]];
    for (const [x, col, len] of tails) {
      ctx.strips.push({ joint: 'chest', a: [x - 0.018, bot + 0.02, tipZ], b: [x + 0.018, bot + 0.02, tipZ], dir: [x * 4, -1, 0.25], len, nodes: 6, widthEnd: 1.3, color: col, stiff: 0.03, collide: 1 });
    }
    // Wrist ribbons show the wind.
    for (const k of ['L', 'R'] as const) {
      ctx.strips.push({ joint: `fore${k}`, a: [-0.012, -d.fore + 0.03, d.armR * 0.75], b: [0.012, -d.fore + 0.03, d.armR * 0.75], dir: [0, -0.3, 1], len: 0.3, nodes: 4, widthEnd: 1.2, color: pink, colorEnd: cream, stiff: 0.03, collide: 0 });
    }
    seg.pelvis.c(pink).shade(1, 1).tube([[d.pelvisH * 0.6, d.waistW + 0.02, d.waistD + 0.02], [d.pelvisH + 0.02, d.waistW + 0.012, d.waistD + 0.012]], 8, undefined, { phase: PI / 8 });
  },
};

const tobias: LookDef = {
  build: { height: 2.08, head: 0.27, headW: 0.112, neck: 0.05, shoulder: 0.29, chestW: 0.285, chestD: 0.195, waistW: 0.235, waistD: 0.185, hipsW: 0.225, hipsD: 0.175, hipX: 0.115, leg: 0.5, arm: 0.35, armR: 0.082, legR: 0.102, hand: 1.4, foot: 1.28 },
  skin: 0x7d4e31,
  make(ctx) {
    const { d, seg, c } = ctx;
    const [bronze, blue, cream] = c;
    const beard = 0x241a17, boot = 0x3b2b22, trouser = mixHex(cream, 0x6a6258, 0.55);
    torso(ctx, { pelvis: blue, spine: blue, chest: blue });
    arms(ctx, { upper: cream, fore: ctx.skin, cuff: bronze, cuffLen: 0.12, cuffMul: 1.14 });
    legs(ctx, { thigh: trouser, shin: trouser, foot: boot, boot, bootH: 0.2, bootMul: 1.15 });
    ctx.hands = [skinHand(ctx, d.hand), skinHand(ctx, d.hand)];
    const h = headBase(ctx, { skin: ctx.skin, brow: beard, jaw: 1.08, eyeH: 0.54 });
    // Beard hugging the jaw.
    seg.head.c(beard).shade(0.9, 1).tube([[-0.06, h.hw * 0.5, h.hd * 0.5, 0, -0.03], [d.head * 0.12, h.hw * 0.98, h.hd * 0.9, 0, -0.016], [d.head * 0.33, h.hw * 1.04, h.hd * 0.86, 0, -0.006]], 8, undefined, { phase: PI / 8, capT: false });
    // Ear-muffs on a band.
    const ey = d.head * 0.5;
    for (const s of [-1, 1]) {
      seg.head.c(blue).shade(0.85, 1.05).tube([[0, 0.078, 0.085], [0.05, 0.062, 0.07]], 8, xf(s * h.hw * 0.98, ey, 0.004, 0, 0, s * -PI / 2));
      seg.head.c(dark(blue, 0.7)).shade(1, 1).tube([[0.05, 0.04, 0.045], [0.058, 0.03, 0.035]], 8, xf(s * h.hw * 0.98, ey, 0.004, 0, 0, s * -PI / 2));
    }
    seg.head.c(bronze).shade(0.9, 1.1).torus(h.hw * 1.12, 0.016, 8, 4, xf(0, ey + 0.012, 0.004, PI / 2, 0, 0), PI, PI);
    // Bell pauldrons: the arms hang out of them like clappers.
    for (const s of [-1, 1]) {
      const m = xf(s * (d.shoulder + 0.012), d.shoulderY + 0.035, 0, 0, 0, s * 0.42);
      seg.chest.c(bronze).shade(0.72, 1.12).tube([[-0.165, 0.185, 0.185], [-0.145, 0.155, 0.155], [-0.03, 0.125, 0.125], [0.055, 0.105, 0.105], [0.105, 0.055, 0.055], [0.12, 0.02, 0.02]], 8, m, { capB: false, twoSided: true });
      seg.chest.c(dark(bronze, 0.8)).shade(1, 1).tube([[-0.168, 0.19, 0.19], [-0.148, 0.186, 0.186]], 8, m, { capB: false, capT: false });
      seg.chest.c(bronze).torus(0.03, 0.012, 6, 4, new THREE.Matrix4().multiplyMatrices(m, xf(0, 0.135, 0, PI / 2, 0, 0)));
    }
    // Tunic skirt front and back, rope sash with tasselled ends.
    seg.pelvis.c(blue).shade(0.84, 1).tube([[-0.09, d.hipsW + 0.03, d.hipsD + 0.03], [d.pelvisH + 0.012, d.waistW + 0.008, d.waistD + 0.008]], 8, undefined, { phase: PI / 8, capB: false, capT: false, twoSided: true });
    skirt(ctx, 'pelvis', -0.08, d.hipsW + 0.03, d.hipsD + 0.03, [[-PI / 2 - 0.75, -PI / 2 + 0.75], [PI / 2 - 0.75, PI / 2 + 0.75]], 0.36, blue, { hem: bronze, stiff: 0.6, widthEnd: 1.05, nodes: 2 });
    const wy = d.pelvisH + 0.02;
    seg.pelvis.c(cream).shade(0.82, 1.05).torus(1, 0.036, 10, 5, xf(0, wy, 0, 0, 0, 0, d.waistW + 0.012, 1, d.waistD + 0.012));
    seg.pelvis.c(cream).ball(0.055, 0.05, 0.045, xf(-d.waistW * 0.55, wy - 0.012, -d.waistD - 0.03));
    const tassel = (): Geo => {
      const g = new Geo();
      g.c(cream).shade(0.8, 1).tube([[-0.1, 0.045, 0.045], [-0.03, 0.03, 0.03], [0, 0.02, 0.02]], 6);
      g.c(bronze).tube([[-0.035, 0.034, 0.034], [-0.012, 0.03, 0.03]], 6);
      return g;
    };
    const kx = -d.waistW * 0.55, kz = -d.waistD - 0.055;
    ctx.strips.push(
      { joint: 'pelvis', a: [kx - 0.045, wy - 0.03, kz], b: [kx - 0.005, wy - 0.03, kz], dir: [-0.12, -1, -0.1], len: 0.4, nodes: 3, widthEnd: 1, color: cream, stiff: 0.2, collide: 1, weight: tassel() },
      { joint: 'pelvis', a: [kx + 0.005, wy - 0.03, kz], b: [kx + 0.045, wy - 0.03, kz], dir: [0.1, -1, -0.1], len: 0.3, nodes: 3, widthEnd: 1, color: cream, stiff: 0.2, collide: 1, weight: tassel() },
    );
  },
};

const tamsin: LookDef = {
  build: { height: 1.7, head: 0.25, headW: 0.1, neck: 0.05, shoulder: 0.175, chestW: 0.16, chestD: 0.125, waistW: 0.14, waistD: 0.115, hipsW: 0.16, hipsD: 0.125, hipX: 0.085, leg: 0.49, arm: 0.345, armR: 0.046, legR: 0.07, hand: 1.08, foot: 1.0 },
  skin: 0x6e4428,
  make(ctx) {
    const { d, seg, c } = ctx;
    const [purple, green, parch] = c;
    const hair = 0x1e1614, trouser = 0x3b2d3f, boot = 0x2a2026, rack = 0x8a6a45;
    torso(ctx, { pelvis: trouser, spine: parch, chest: purple });
    arms(ctx, { upper: purple, fore: green, foreMul: 1.1, cuff: dark(green, 0.75), cuffLen: 0.035, cuffMul: 1.1 });
    legs(ctx, { thigh: trouser, shin: trouser, foot: boot, boot, bootH: 0.22, bootMul: 1.12 });
    const gl: HandStyle = { scale: d.hand, palm: green, fingers: green };
    ctx.hands = [gl, gl];
    const h = headBase(ctx, { skin: ctx.skin, brow: hair, mouth: 0xf0e6d6, eyeH: 0.5 });
    // Hair: tight cap and two big puffs.
    hairCap(ctx, hair, 0.64, 0.012, 1.04);
    for (const s of [-1, 1]) seg.head.c(hair).shade(0.85, 1.1).ball(0.085, 0.08, 0.085, xf(s * h.hw * 0.95, d.head * 1.02, 0.03), 6, 4);
    // Round spectacles.
    const gy = d.head * 0.5;
    for (const s of [-1, 1]) {
      const m = xf(s * h.hw * 0.44, gy, -h.front - 0.012, PI / 2, 0, 0);
      seg.head.c(green).shade(1, 1.1).torus(0.042, 0.009, 8, 4, m);
      seg.head.c(0xf4f0e2).shade(1, 1).tube([[-0.002, 0.036, 0.036], [0.002, 0.036, 0.036]], 8, m);
      seg.head.c(EYE).shade(1, 1).box(0.02, 0.012, 0.03, m);
    }
    seg.head.c(green).shade(1, 1).box(0.03, 0.009, 0.009, xf(0, gy + 0.006, -h.front - 0.014));
    // Coat: open front over a parchment apron, two tails behind.
    seg.chest.c(parch).shade(0.9, 1).box(d.chestW * 0.8, d.chestH * 0.9, 0.016, xf(0, d.chestH * 0.42, -d.chestD * 0.95 - 0.002, -0.05, 0, 0), 0.7, 1);
    seg.spine.c(purple).shade(0.86, 1).wall(-0.45, PI + 0.45, 6, -0.012, d.waistW + 0.012, d.waistD + 0.012, d.spineH + 0.012, d.chestW * 0.94 + 0.01, d.chestD * 0.97 + 0.01);
    seg.pelvis.c(purple).shade(0.86, 1).wall(-0.45, PI + 0.45, 6, -0.05, d.hipsW + 0.025, d.hipsD + 0.025, d.pelvisH + 0.012, d.waistW + 0.012, d.waistD + 0.012);
    seg.pelvis.c(parch).shade(0.86, 1).box(d.hipsW * 1.0, d.pelvisH + 0.12, 0.016, xf(0, d.pelvisH * 0.5 - 0.05, -d.hipsD * 0.95 - 0.006));
    seg.pelvis.c(green).shade(1, 1).tube([[d.pelvisH * 0.75, d.waistW + 0.02, d.waistD + 0.02], [d.pelvisH + 0.02, d.waistW + 0.018, d.waistD + 0.018]], 8, undefined, { phase: PI / 8 });
    skirt(ctx, 'pelvis', -0.04, d.hipsW + 0.025, d.hipsD + 0.025, [[-0.45, 0.6], [0.6, PI / 2], [PI / 2, PI - 0.6], [PI - 0.6, PI + 0.45]], 0.42, purple, { hem: green, stiff: 0.6, widthEnd: 1.25, nodes: 3 });
    // Jar-rack backpack: a timber frame, two shelves, four glowing jars.
    const rz = d.chestD + 0.085, rw = 0.19, top = d.chestH + 0.08, bot = -0.1;
    const ch = seg.chest;
    ch.c(rack).shade(0.8, 1).box(rw * 2, top - bot, 0.02, xf(0, (top + bot) / 2, rz - 0.055));
    for (const s of [-1, 1]) ch.c(dark(rack, 0.85)).box(0.026, top - bot + 0.2, 0.13, xf(s * rw, (top + bot) / 2 + 0.1, rz));
    const shelves = [d.chestH * 0.08, d.chestH + 0.03];
    for (const sy of shelves) ch.c(rack).shade(0.9, 1).box(rw * 2, 0.022, 0.13, xf(0, sy, rz));
    ch.c(rack).box(rw * 2 + 0.03, 0.022, 0.022, xf(0, top + 0.2, rz));
    for (const s of [-1, 1]) ch.c(LEATHER).shade(1, 1).box(0.035, d.chestH * 0.95, 0.016, xf(s * d.chestW * 0.62, d.chestH * 0.5, -d.chestD * 0.9 - 0.004, -0.06, 0, 0));
    const jarCols = [0x2fa7c9, 0xff8a1e, 0xd9a441, 0xbfefe0];
    let j = 0;
    for (const sy of shelves) {
      for (const s of [-1, 1]) {
        const jx = s * 0.105, jy = sy + 0.011;
        const jg = new Geo();
        jg.c(0xffffff).shade(1, 1).tube([[0, 0.048, 0.048], [0.085, 0.052, 0.052], [0.115, 0.03, 0.03]], 6, xf(jx, jy, rz + 0.008));
        ctx.glows.push({ joint: 'chest', geo: jg, color: jarCols[j++], intensity: 2 });
        ch.c(parch).shade(0.9, 1).tube([[0.115, 0.032, 0.032], [0.145, 0.028, 0.028]], 6, xf(jx, jy, rz + 0.008));
      }
    }
    // Sling-staff riding on the right of the rack, pouch dangling from its fork.
    const sx = rw + 0.045, st = top + 0.62;
    ch.c(WOOD).shade(0.8, 1.05).box(0.032, st + 0.5, 0.032, xf(sx, (st - 0.5) / 2, rz + 0.02));
    for (const s of [-1, 1]) ch.c(WOOD).box(0.024, 0.14, 0.024, xf(sx + s * 0.04, st + 0.05, rz + 0.02, 0, 0, s * -0.5));
    const pouch = new Geo();
    pouch.c(LEATHER).shade(0.8, 1).ball(0.04, 0.03, 0.03, xf(0, -0.03, 0), 5, 3);
    ctx.strips.push({ joint: 'chest', a: [sx + 0.05, st + 0.1, rz + 0.02], b: [sx + 0.075, st + 0.1, rz + 0.02], dir: [0.2, -1, 0.1], len: 0.3, nodes: 3, widthEnd: 1, color: green, stiff: 0.08, collide: 0, weight: pouch });
  },
};

const ansel: LookDef = {
  build: { height: 1.82, head: 0.25, headW: 0.098, neck: 0.05, shoulder: 0.2, chestW: 0.19, chestD: 0.14, waistW: 0.168, waistD: 0.134, hipsW: 0.178, hipsD: 0.14, hipX: 0.09, leg: 0.5, arm: 0.35, armR: 0.056, legR: 0.074, hand: 1.12, foot: 1.05 },
  skin: 0xcfc4b8,
  make(ctx) {
    const { d, seg, c } = ctx;
    const [grey, bone, plum] = c;
    const trouser = dark(grey, 0.6), boot = 0x2a2a30, hat = dark(grey, 0.62);
    torso(ctx, { pelvis: grey, spine: grey, chest: grey, quilt: true });
    arms(ctx, { upper: grey, fore: grey, upperMul: 1.12, foreMul: 1.12, cuff: bone, cuffLen: 0.05, cuffMul: 1.18, quilt: true });
    legs(ctx, { thigh: trouser, shin: trouser, foot: boot, boot, bootH: 0.2, bootMul: 1.05 });
    ctx.hands = [skinHand(ctx, d.hand), skinHand(ctx, d.hand)];
    const h = headBase(ctx, { skin: ctx.skin, jaw: 0.95 });
    // Quilting seams down the coat.
    for (const s of [-1, 0, 1]) {
      seg.chest.c(dark(grey, 0.8)).shade(1, 1).box(0.012, d.chestH * 0.8, 0.012, xf(s * d.chestW * 0.5, d.chestH * 0.4, -d.chestD * (s === 0 ? 0.98 : 0.86) - 0.006, -0.04, 0, 0));
      seg.spine.c(dark(grey, 0.8)).shade(1, 1).box(0.012, d.spineH, 0.012, xf(s * d.waistW * 0.5, d.spineH * 0.5, -d.waistD * (s === 0 ? 0.98 : 0.86) - 0.008));
    }
    seg.chest.c(bone).shade(0.9, 1).tube([[d.chestH * 0.9, neckR(d) * 1.9, neckR(d) * 1.8, 0, 0.01], [d.chestH + 0.05, neckR(d) * 1.25, neckR(d) * 1.2, 0, 0.012]], 8, undefined, { phase: PI / 8, capB: false, capT: false, twoSided: true });
    // Wide flat hat with a veil that leaves only a slot of shadowed face.
    const hy = d.head * 0.84;
    seg.head.c(hat).shade(0.8, 1.05).tube([[hy, 0.36, 0.36], [hy + 0.016, 0.36, 0.36], [hy + 0.02, 0.125, 0.125], [hy + 0.085, 0.115, 0.115]], 10, xf(0, 0, 0.01));
    seg.head.c(plum).shade(1, 1).tube([[hy + 0.02, 0.129, 0.129], [hy + 0.045, 0.127, 0.127]], 10, xf(0, 0, 0.01), { capB: false, capT: false });
    seg.head.c(bone).shade(0.74, 1).wall(-PI / 2 + 0.5, PI * 1.5 - 0.5, 9, -0.1, 0.25, 0.25, hy, 0.215, 0.215, xf(0, 0, 0.01));
    ctx.strips.push(
      { joint: 'head', a: [0.11, hy, 0.19], b: [-0.11, hy, 0.19], dir: [0, -1, 0.12], len: 0.52, nodes: 3, widthEnd: 1.2, color: bone, stiff: 0.25, collide: 2 },
    );
    // Long quilted skirt, plum sash, censer on a chain at the left hip.
    seg.pelvis.c(grey).shade(0.84, 1).tube([[-0.06, d.hipsW + 0.035, d.hipsD + 0.035], [d.pelvisH + 0.012, d.waistW + 0.012, d.waistD + 0.012]], 8, undefined, { phase: PI / 8, capB: false, capT: false, twoSided: true });
    seg.pelvis.c(plum).shade(0.95, 1).tube([[d.pelvisH * 0.62, d.waistW + 0.024, d.waistD + 0.024], [d.pelvisH + 0.02, d.waistW + 0.02, d.waistD + 0.02]], 8, undefined, { phase: PI / 8 });
    skirt(ctx, 'pelvis', -0.05, d.hipsW + 0.035, d.hipsD + 0.035, [[-PI / 2 + 0.1, 0.25], [0.25, PI / 2], [PI / 2, PI - 0.25], [PI - 0.25, PI * 1.5 - 0.1]], d.legLen * 0.62, grey, { hem: bone, stiff: 0.75, widthEnd: 1.3, nodes: 3 });
    const cen = new Geo();
    cen.c(BRASS).shade(0.75, 1.1).tube([[-0.13, 0.02, 0.02], [-0.115, 0.05, 0.05], [-0.07, 0.062, 0.062], [-0.035, 0.045, 0.045]], 6);
    cen.c(plum).shade(0.9, 1.1).tube([[-0.035, 0.047, 0.047], [0, 0.012, 0.012]], 6);
    cen.c(BRASS).tube([[-0.145, 0.035, 0.035], [-0.13, 0.03, 0.03]], 6);
    ctx.strips.push({ joint: 'pelvis', a: [-d.waistW - 0.035, d.pelvisH * 0.7, -0.05], b: [-d.waistW - 0.035, d.pelvisH * 0.7, -0.03], dir: [-0.2, -1, -0.05], len: 0.42, nodes: 4, widthEnd: 1, color: BRASS, stiff: 0.06, collide: 1, weight: cen });
  },
};

const dummy: LookDef = {
  build: { height: 1.8, head: 0.3, headW: 0.13, neck: 0.06, shoulder: 0.2, chestW: 0.2, chestD: 0.16, waistW: 0.16, waistD: 0.14, hipsW: 0.12, hipsD: 0.12, hipX: 0.09, leg: 0.5, arm: 0.34, armR: 0.05, legR: 0.07, hand: 1, foot: 1 },
  skin: 0xd9b95b,
  rigid: true,
  make(ctx) {
    const { d, seg } = ctx;
    const straw = 0xd9b95b, timber = 0x7b5a3a, bronze = 0xc98b2b, rope = 0x9a8560;
    // Post and cross foot (the pelvis joint sits at hip height).
    const py = d.pelvisY;
    seg.pelvis.c(timber).shade(0.7, 1).box(0.11, py + d.pelvisH, 0.11, xf(0, (d.pelvisH - py) / 2, 0));
    seg.pelvis.c(dark(timber, 0.85)).shade(0.9, 1).box(0.9, 0.09, 0.14, xf(0, -py + 0.045, 0)).box(0.14, 0.09, 0.9, xf(0, -py + 0.05, 0));
    for (const s of [-1, 1]) seg.pelvis.c(timber).box(0.07, 0.5, 0.07, xf(s * 0.2, -py + 0.26, 0, 0, 0, s * 0.72));
    // Straw body bound with rope.
    seg.spine.c(straw).shade(0.8, 1).tube([[-0.14, d.waistW * 0.75, d.waistD * 0.75], [-0.02, d.waistW * 1.15, d.waistD * 1.15], [d.spineH + 0.012, d.chestW * 0.95, d.chestD]], 8, undefined, { phase: PI / 8 });
    seg.spine.c(rope).shade(1, 1).tube([[-0.03, d.waistW * 1.2, d.waistD * 1.2], [0.012, d.waistW * 1.18, d.waistD * 1.18]], 8, undefined, { phase: PI / 8, capB: false, capT: false });
    seg.chest.c(straw).shade(0.86, 1.02).tube([[-0.012, d.chestW * 0.95, d.chestD], [d.chestH * 0.5, d.chestW * 1.08, d.chestD * 1.1], [d.chestH * 0.92, d.chestW * 0.8, d.chestD * 0.85], [d.chestH + 0.02, 0.07, 0.07]], 8, undefined, { phase: PI / 8 });
    seg.chest.c(rope).shade(1, 1).tube([[d.chestH * 0.62, d.chestW * 1.07, d.chestD * 1.08], [d.chestH * 0.7, d.chestW * 1.02, d.chestD * 1.04]], 8, undefined, { phase: PI / 8, capB: false, capT: false });
    // Target roundel on the chest.
    seg.chest.c(0xb3402e).shade(1, 1).tube([[0, 0.085, 0.085], [0.012, 0.085, 0.085]], 8, xf(0, d.chestH * 0.34, -d.chestD * 1.02, PI / 2, 0, 0));
    seg.chest.c(0xefe6cf).shade(1, 1).tube([[0.012, 0.045, 0.045], [0.02, 0.045, 0.045]], 8, xf(0, d.chestH * 0.34, -d.chestD * 1.02, PI / 2, 0, 0));
    // Arm beam with straw-wrapped ends.
    const ay = d.shoulderY;
    seg.chest.c(timber).shade(0.9, 1).box(1.24, 0.075, 0.075, xf(0, ay, 0));
    for (const s of [-1, 1]) {
      seg.chest.c(straw).shade(0.85, 1).tube([[-0.14, 0.07, 0.07], [0, 0.085, 0.085], [0.13, 0.06, 0.06]], 6, xf(s * 0.52, ay, 0, 0, 0, s * -PI / 2));
      seg.chest.c(rope).tube([[-0.02, 0.09, 0.09], [0.02, 0.09, 0.09]], 6, xf(s * 0.5, ay, 0, 0, 0, s * -PI / 2), { capB: false, capT: false });
      ctx.strips.push({ joint: 'chest', a: [s * 0.6 - 0.012, ay - 0.05, 0], b: [s * 0.6 + 0.012, ay - 0.05, 0], dir: [0, -1, 0], len: 0.3, nodes: 3, widthEnd: 1.4, color: rope, stiff: 0.05, collide: 0 });
    }
    seg.chest.c(timber).shade(0.9, 1).box(0.07, d.neck + 0.1, 0.07, xf(0, d.chestH + d.neck * 0.5, 0));
    // Bronze bell for a head, mouth down, with a clapper.
    const hh = d.head;
    seg.head.c(bronze).shade(0.7, 1.12).tube([[-0.05, 0.19, 0.19], [-0.03, 0.165, 0.165], [hh * 0.5, 0.13, 0.13], [hh * 0.82, 0.105, 0.105], [hh * 0.98, 0.05, 0.05], [hh, 0.02, 0.02]], 9, undefined, { capB: false, twoSided: true });
    seg.head.c(dark(bronze, 0.75)).shade(1, 1).tube([[-0.055, 0.195, 0.195], [-0.03, 0.19, 0.19]], 9, undefined, { capB: false, capT: false });
    seg.head.c(dark(bronze, 0.75)).tube([[hh * 0.4, 0.14, 0.14], [hh * 0.44, 0.137, 0.137]], 9, undefined, { capB: false, capT: false });
    seg.head.c(bronze).shade(1, 1).torus(0.04, 0.014, 6, 4, xf(0, hh + 0.03, 0, PI / 2, 0, 0));
    seg.head.c(dark(bronze, 0.6)).ball(0.045, 0.045, 0.045, xf(0, -0.07, 0), 5, 3);
    // Painted face: two eyes so players know where to aim.
    for (const s of [-1, 1]) seg.head.c(EYE).shade(1, 1).box(0.035, 0.05, 0.012, xf(s * 0.05, hh * 0.42, -0.132, 0.1, 0, 0));
    ctx.hands = [skinHand(ctx, 1), skinHand(ctx, 1)];
  },
};

/** Any fighter we have no costume for: a plain caller in the definition's colours. */
function fallbackLook(id: string): LookDef {
  let hsh = 2166136261;
  for (let i = 0; i < id.length; i++) hsh = Math.imul(hsh ^ id.charCodeAt(i), 16777619) >>> 0;
  const r = (n: number): number => ((hsh >>> (n * 5)) & 31) / 31;
  const tall = 1.66 + r(0) * 0.26, bulk = 0.85 + r(1) * 0.4;
  const skins = [0xe0c3ae, 0xc9976a, 0xa5693f, 0x7d4e31, 0xd8a283];
  return {
    build: { height: tall, head: 0.25, headW: 0.1, neck: 0.05, shoulder: 0.18 * bulk, chestW: 0.165 * bulk, chestD: 0.12 * bulk, waistW: 0.14 * bulk, waistD: 0.11 * bulk, hipsW: 0.155 * bulk, hipsD: 0.12 * bulk, hipX: 0.085, leg: 0.5, arm: 0.35, armR: 0.047 * bulk, legR: 0.07 * bulk, hand: 1.1, foot: 1.05 },
    skin: skins[Math.floor(r(2) * 4.99)],
    make(ctx) {
      const { d, seg, c } = ctx;
      const [main, second, accent] = c;
      const hair = r(3) > 0.5 ? 0x2a2320 : 0x6b5a4a;
      torso(ctx, { pelvis: second, spine: main, chest: main });
      arms(ctx, { upper: main, fore: ctx.skin, cuff: accent, cuffLen: 0.06, cuffMul: 1.12 });
      legs(ctx, { thigh: second, shin: second, foot: dark(second, 0.6), boot: dark(second, 0.6), bootH: 0.16 });
      ctx.hands = [skinHand(ctx, d.hand), skinHand(ctx, d.hand)];
      const h = headBase(ctx, { skin: ctx.skin, brow: hair, mouth: dark(ctx.skin, 0.7) });
      hairCap(ctx, hair, 0.6, 0.014, 1.06);
      // Headband with tails, sash and a tabard in the accent colour.
      const by = d.head * 0.66;
      seg.head.c(accent).shade(1, 1).tube([[by, h.hw * 1.09, h.hd * 1.09, 0, 0.01], [by + 0.04, h.hw * 1.09, h.hd * 1.09, 0, 0.01]], 8, undefined, { phase: PI / 8, capB: false, capT: false });
      ctx.strips.push({ joint: 'head', a: [0.02, by + 0.02, h.hd * 1.15], b: [-0.02, by + 0.02, h.hd * 1.15], dir: [0, -0.8, 0.6], len: 0.34, nodes: 4, widthEnd: 1.3, color: accent, stiff: 0.05, collide: 2 });
      seg.pelvis.c(accent).shade(0.95, 1).tube([[d.pelvisH * 0.55, d.waistW + 0.02, d.waistD + 0.02], [d.pelvisH + 0.02, d.waistW + 0.014, d.waistD + 0.014]], 8, undefined, { phase: PI / 8 });
      seg.pelvis.c(main).shade(0.84, 1).tube([[-0.07, d.hipsW + 0.025, d.hipsD + 0.025], [d.pelvisH + 0.012, d.waistW + 0.01, d.waistD + 0.01]], 8, undefined, { phase: PI / 8, capB: false, capT: false, twoSided: true });
      skirt(ctx, 'pelvis', -0.06, d.hipsW + 0.025, d.hipsD + 0.025, [[-PI / 2 - 0.6, -PI / 2 + 0.6], [PI / 2 - 0.6, PI / 2 + 0.6]], 0.36, main, { hem: accent, stiff: 0.5, widthEnd: 1.1, nodes: 3 });
      seg.chest.c(accent).shade(1, 1).box(0.04, d.chestH * 1.1, 0.014, xf(0, d.chestH * 0.45, -d.chestD * 0.94 - 0.004, -0.05, 0, 0.7));
    },
  };
}

// ---------------------------------------------------------------------------
// The echoes of Last Lantern (`creature.*`)
//
// No faces and no limbs to speak of: each is a rough upright shell of its
// material round one point of light where a heart would be. Legs, feet and
// hands are left unmodelled, so the gait and the action poses (which drive the
// same joints for everyone) only lean, bob, twist and swing the shell. Each is
// modelled in metres at the height its definition's scale gives it (0.6, 0.85,
// 1.3 and 1.9 of a person) and scaled once if that ever changes.
// ---------------------------------------------------------------------------

/** Deterministic 0–1 noise for broken edges. */
const crN = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

type CrProfile = readonly (readonly [number, number])[];

/** Piecewise-linear profile through (height, value) pairs. */
function crAt(pts: CrProfile, y: number): number {
  if (y <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (y <= pts[i][0]) {
      const a = pts[i - 1], b = pts[i];
      return a[1] + ((b[1] - a[1]) * (y - a[0])) / (b[0] - a[0]);
    }
  }
  return pts[pts.length - 1][1];
}

/** Every posed figure is given a pair of hands; these are too small to see. */
const crNoHands = (col: number): [HandStyle, HandStyle] => [{ scale: 0.02, palm: col, fingers: col }, { scale: 0.02, palm: col, fingers: col }];

interface CrBandOpts {
  /** How far a plate may sit in or out of the ring (fraction of the radius). */
  jit?: number;
  /** Angles the ring covers (default: all the way round from a seeded start). */
  from?: number;
  to?: number;
  /** Radians per facet (default 0.5: rocky; smaller is rounder). */
  facet?: number;
  /** Depth relative to width. */
  depth?: number;
  m?: THREE.Matrix4;
  lo?: number;
  hi?: number;
}

/**
 * A ring of broken plates between two heights. The gaps between the plates are
 * the cracks: whatever glows inside shows through them.
 */
function crBand(g: Geo, y0: number, r0: number, y1: number, r1: number, n: number, gap: number, seed: number, colA: number, colB: number, o: CrBandOpts = {}): void {
  const from = o.from ?? crN(seed * 1.31) * 2, to = o.to ?? from + PI * 2;
  const span = (to - from) / n;
  const jit = o.jit ?? 0.06, dz = o.depth ?? 1, facet = o.facet ?? 0.5;
  for (let i = 0; i < n; i++) {
    const h = seed * 17.3 + i * 3.7;
    const a0 = from + i * span + gap * (0.12 + 0.95 * crN(h) * crN(h));
    const a1 = from + (i + 1) * span - gap * (0.12 + 0.95 * crN(h + 1) * crN(h + 1));
    const k = 1 + (crN(h + 2) - 0.5) * 2 * jit;
    const kt = k + (crN(h + 3) - 0.5) * jit;
    const lift = (crN(h + 4) - 0.5) * jit * (y1 - y0);
    g.c(mixHex(colA, colB, crN(h + 5))).shade(o.lo ?? 0.78, o.hi ?? 1.05)
      .wall(a0, a1, Math.max(1, Math.round((a1 - a0) / facet)), y0 + lift, r0 * k, r0 * k * dz, y1 + lift, r1 * kt, r1 * kt * dz, o.m);
  }
}

type CrRow = readonly [y0: number, y1: number, plates: number, gap: number];

/** Rows of crust following a radius profile, modelled into a joint that sits `jy` above the ground. */
function crShell(g: Geo, jy: number, rows: readonly CrRow[], prof: CrProfile, seed: number, colA: number, colB: number, o: CrBandOpts = {}): void {
  for (let i = 0; i < rows.length; i++) {
    const [y0, y1, n, gap] = rows[i];
    crBand(g, y0 - jy, crAt(prof, y0), y1 - jy, crAt(prof, y1), n, gap, seed + i * 31, colA, colB, o);
  }
}

/** The glowing body inside a shell: a closed tube following the profile, a little smaller than the crust. */
function crCore(jy: number, y0: number, y1: number, steps: number, prof: CrProfile, depth: number, inset: number, zOff = 0): Geo {
  const rings: Ring[] = [];
  for (let i = 0; i <= steps; i++) {
    const y = y0 + ((y1 - y0) * i) / steps;
    const r = Math.max(0.02, crAt(prof, y) - inset);
    rings.push([y - jy, r, r * depth, 0, zOff]);
  }
  return new Geo().shade(1, 1).tube(rings, 8, undefined, { phase: PI / 8 });
}

/** Scales a part modelled at reference size into its segment. */
const crPut = (into: Geo, part: Geo, u: number): Geo => into.add(part, xf(0, 0, 0, 0, 0, 0, u));

// ---- Ashmote: a knee-high swirl of ash round a dull ember -------------------

const ASH_PROFILE: CrProfile = [[0.03, 0.05], [0.18, 0.19], [0.32, 0.235], [0.48, 0.18], [0.7, 0.1], [1.03, 0.02]];

/**
 * One turn of loose ash round the vertical axis: flat flakes leaning outward,
 * with gaps, from height y0 to y1 (joint space) while the angle runs a0 → a1.
 */
function ashTurn(g: Geo, y0: number, y1: number, a0: number, a1: number, r0: number, r1: number, w: number, steps: number, col: number, colEnd: number, seed: number): void {
  for (let i = 0; i < steps; i++) {
    if (crN(seed + i * 5.1) < 0.16) continue;
    const k0 = i / steps, k1 = (i + 0.78 + 0.2 * crN(seed + i * 2.9)) / steps;
    const aa = a0 + (a1 - a0) * k0, ab = a0 + (a1 - a0) * k1;
    const ya = y0 + (y1 - y0) * k0, yb = y0 + (y1 - y0) * k1;
    const ra = (r0 + (r1 - r0) * k0) * (0.9 + 0.2 * crN(seed + i * 7.7)), rb = r0 + (r1 - r0) * k1;
    const hw = w * (0.35 + 0.3 * crN(seed + i * 1.3));
    g.c(mixHex(col, colEnd, crN(seed + i * 4.3))).shade(0.8, 1.06).panel([
      Math.cos(aa) * ra * 0.84, ya - hw, Math.sin(aa) * ra * 0.84,
      Math.cos(ab) * rb * 0.84, yb - hw, Math.sin(ab) * rb * 0.84,
      Math.cos(ab) * rb * 1.16, yb + hw, Math.sin(ab) * rb * 1.16,
      Math.cos(aa) * ra * 1.16, ya + hw, Math.sin(aa) * ra * 1.16,
    ]);
  }
}

const ashmote: LookDef = {
  // The figure is 1.08 m to the tip of its wisp (that is the volume a blow can hit); the dense swirl is the
  // lower half. Most of the height is "head" to the rig, which keeps the body joints low inside the swirl.
  build: { height: 1.08, head: 0.5, headW: 0.06, neck: 0.03, shoulder: 0.03, chestW: 0.12, chestD: 0.12, waistW: 0.16, waistD: 0.16, hipsW: 0.18, hipsD: 0.18, hipX: 0.04, leg: 0.22, arm: 0.5, armR: 0.02, legR: 0.03, hand: 0.3, foot: 0.3 },
  skin: 0x5a544e,
  make(ctx) {
    const { d, seg, c } = ctx;
    const [ash, pale, ember] = c;
    const u = d.height / 1.08;
    const char = dark(ash, 0.45), warm = mixHex(ash, ember, 0.35);
    const jp = d.pelvisY / u, js = jp + d.pelvisH / u, jc = js + d.spineH / u, jh = d.headY / u;
    const K = 10.5;
    const ang = (y: number, arm: number): number => arm * ((PI * 2) / 3) + y * K;
    // Three turns of ash wound round the axis, cut where the joints are so the swirl bends like a flame.
    const part = (jy: number, y0: number, y1: number, steps: number, w: number, seed: number, lo: number, hi: number): Geo => {
      const g = new Geo();
      for (let a = 0; a < 3; a++) {
        ashTurn(g, y0 - jy, y1 - jy, ang(y0, a), ang(y1, a), crAt(ASH_PROFILE, y0), crAt(ASH_PROFILE, y1), w, steps, a === 1 ? hi : lo, a === 1 ? lo : mixHex(lo, hi, 0.5), seed + a * 13);
      }
      // loose flakes caught between the turns
      for (let i = 0; i < steps * 2; i++) {
        const y = y0 + (y1 - y0) * crN(seed + i * 3.1), a = crN(seed + i * 5.3) * PI * 2;
        const r = crAt(ASH_PROFILE, y) * (0.55 + 0.75 * crN(seed + i * 7.9)), s = 0.016 + 0.022 * crN(seed + i * 1.7);
        const x = Math.cos(a) * r, z = Math.sin(a) * r, yy = y - jy;
        g.c(crN(seed + i) < 0.5 ? lo : hi).tri2([x - s, yy - s * 0.6, z + s * 0.4, x + s, yy, z - s * 0.5, x - s * 0.2, yy + s, z + s * 0.3]);
      }
      return g;
    };
    crPut(seg.pelvis, part(jp, 0.03, 0.18, 5, 0.05, 11, char, ash), u);
    crPut(seg.pelvis, part(jp, 0.18, 0.33, 5, 0.065, 23, ash, mixHex(ash, pale, 0.5)), u);
    crPut(seg.spine, part(js, 0.31, 0.42, 4, 0.06, 37, ash, pale), u);
    crPut(seg.chest, part(jc, 0.4, 0.55, 4, 0.055, 51, mixHex(ash, pale, 0.4), pale), u);
    crPut(seg.head, part(jh, 0.53, 0.78, 5, 0.045, 67, mixHex(ash, pale, 0.5), pale), u);
    crPut(seg.head, part(jh, 0.78, 1.03, 4, 0.03, 83, pale, light(pale, 0.3)), u);
    // A bed of dead cinders under the ember, and the warm side of the nearest flakes.
    const bed = new Geo();
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * PI * 2 + 0.4;
      bed.c(i % 2 ? char : warm).shade(0.8, 1.05).ball(0.035, 0.028, 0.035, xf(Math.cos(a) * 0.07, 0.27 - jp + (i % 2) * 0.015, Math.sin(a) * 0.07, a, a * 2, 0), 4, 2);
    }
    crPut(seg.pelvis, bed, u);
    // The heart: a dull ember.
    const heart = new Geo().ball(0.07, 0.062, 0.07, xf(0, 0.31 - jp, 0, 0.3, 0.5, 0), 5, 3);
    ctx.glows.push({ joint: 'pelvis', geo: crPut(new Geo(), heart, u), color: ember, intensity: 1.35 });
    // Two loose tongues of ash where arms would be: tucked into the swirl at rest, they dart out with a peck.
    for (const k of ['L', 'R'] as const) {
      const up = new Geo(), fo = new Geo();
      const lu = d.upper / u, lf = d.fore / u;
      for (let i = 0; i < 3; i++) {
        const y0 = (-lu * i) / 3, y1 = (-lu * (i + 0.8)) / 3, w = 0.022 + 0.008 * i;
        up.c(i % 2 ? pale : ash).shade(0.85, 1.05).panel([-w, y0, 0.01 * i, w, y0, -0.01, w * 0.7, y1, 0.012, -w * 0.7, y1, -0.012]);
        const z0 = (-lf * i) / 3, z1 = (-lf * (i + 0.85)) / 3, v = 0.03 - 0.007 * i;
        fo.c(i % 2 ? ash : pale).shade(0.85, 1.05).panel([-v, z0, -0.01, v, z0, 0.012, v * 0.6, z1, -0.012, -v * 0.6, z1, 0.01]);
        fo.c(pale).tri2([0, z0 - 0.02, -v, 0, z0 - 0.02, v, 0.01, z1, 0]);
      }
      crPut(seg[`upper${k}`], up, u);
      crPut(seg[`fore${k}`], fo, u);
    }
    // Ash coming off the top and the back: it streams behind when the mote moves.
    ctx.strips.push(
      { joint: 'head', a: [-0.022 * u, 0.3 * u, 0.02 * u], b: [0.022 * u, 0.3 * u, 0.02 * u], dir: [0, 0.85, 0.5], len: 0.24 * u, nodes: 4, widthEnd: 0.15, color: pale, colorEnd: ash, stiff: 0.8, collide: 0 },
      { joint: 'chest', a: [-0.03 * u, 0.05 * u, 0.13 * u], b: [0.03 * u, 0.05 * u, 0.13 * u], dir: [0, 0.3, 0.95], len: 0.3 * u, nodes: 4, widthEnd: 0.15, color: ash, colorEnd: pale, stiff: 0.6, collide: 0 },
      { joint: 'pelvis', a: [0.1 * u, -0.05 * u, 0.1 * u], b: [0.14 * u, -0.02 * u, 0.06 * u], dir: [0.3, 0.1, 0.95], len: 0.26 * u, nodes: 3, widthEnd: 0.15, color: char, colorEnd: ash, stiff: 0.5, collide: 0 },
    );
    ctx.hands = crNoHands(ash);
  },
};

// ---- Brinecough: a waist-high crust of salt with the sea still in it --------

const BRINE_PROFILE: CrProfile = [[0, 0.52], [0.1, 0.45], [0.3, 0.43], [0.5, 0.4], [0.66, 0.34], [0.84, 0.35], [1.0, 0.3], [1.17, 0.21], [1.3, 0.15]];

const brinecough: LookDef = {
  build: { height: 1.53, head: 0.3, headW: 0.14, neck: 0.03, shoulder: 0.2, chestW: 0.3, chestD: 0.27, waistW: 0.36, waistD: 0.33, hipsW: 0.42, hipsD: 0.4, hipX: 0.1, leg: 0.2, arm: 0.3, armR: 0.05, legR: 0.08, hand: 0.3, foot: 0.3 },
  skin: 0xcfd8d6,
  make(ctx) {
    const { d, seg, c } = ctx;
    const [salt, sea, glint] = c;
    const u = d.height / 1.53;
    const jp = d.pelvisY / u, js = jp + d.pelvisH / u, jc = js + d.spineH / u, jh = d.headY / u;
    const grey = mixHex(salt, 0x8d9b98, 0.55), stain = mixHex(salt, sea, 0.4);
    const o: CrBandOpts = { depth: 0.92, jit: 0.11 };
    const pel = new Geo(), spi = new Geo(), che = new Geo(), hed = new Geo();
    // A drift of spilled salt it stands in, then the crust in rows of plates.
    pel.c(mixHex(salt, grey, 0.4)).shade(0.9, 1).tube([[-jp, 0.6, 0.56], [-jp + 0.03, 0.5, 0.47]], 9, undefined, { phase: 0.3 });
    crShell(pel, jp, [[0.01, 0.17, 6, 0.12], [0.15, 0.37, 5, 0.2], [0.34, 0.55, 4, 0.22]], BRINE_PROFILE, 3, salt, grey, o);
    crShell(spi, js, [[0.52, 0.68, 4, 0.24], [0.65, 0.8, 5, 0.18]], BRINE_PROFILE, 5, salt, stain, o);
    // The chest is split down the front so the heart shows.
    crShell(che, jc, [[0.77, 0.99, 4, 0.2]], BRINE_PROFILE, 7, salt, grey, { ...o, from: -PI / 2 + 0.26, to: PI * 1.5 - 0.26 });
    crShell(che, jc, [[0.96, 1.19, 3, 0.24]], BRINE_PROFILE, 9, salt, stain, o);
    // The throat: a collar of crust round a vent, tipped forward, crowned with crystals.
    const tip = xf(0, 0, -0.03, -0.3, 0, 0);
    crBand(hed, -0.04, 0.215, 0.1, 0.15, 5, 0.2, 13, salt, grey, { depth: 0.95, jit: 0.08, m: tip });
    hed.c(dark(sea, 0.45)).shade(1, 1).tube([[0.0, 0.17, 0.16], [0.02, 0.13, 0.12]], 7, tip);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * PI * 2 + 0.5, r = 0.17, h = 0.1 + 0.13 * crN(i * 3.3 + 1), w = 0.035 + 0.02 * crN(i * 5.1);
      if (Math.sin(a) < -0.75) continue; // the vent stays clear in front
      hed.c(i % 2 ? light(salt, 0.5) : salt).shade(0.82, 1.1).tube([[0, w, w], [h * 0.55, w * 0.8, w * 0.8], [h, 0, 0]], 4, xf(Math.cos(a) * r, 0.05, Math.sin(a) * r - 0.02, Math.sin(a) * 0.5 - 0.25, 0, -Math.cos(a) * 0.5));
    }
    // Crystals where the plates have burst.
    const spike = (g: Geo, jy: number, y: number, a: number, h: number, w: number): void => {
      const r = crAt(BRINE_PROFILE, y) * 0.96;
      g.c(light(salt, 0.45)).shade(0.8, 1.1).tube([[0, w, w], [h, 0, 0]], 4, xf(Math.cos(a) * r, y - jy, Math.sin(a) * r * 0.92, Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9));
    };
    spike(che, jc, 1.08, 0.5, 0.2, 0.05); spike(che, jc, 1.0, 2.5, 0.16, 0.045); spike(che, jc, 1.12, 3.9, 0.18, 0.045);
    spike(spi, js, 0.72, 1.4, 0.15, 0.05); spike(spi, js, 0.62, 3.3, 0.13, 0.045);
    spike(pel, jp, 0.4, 0.2, 0.14, 0.05); spike(pel, jp, 0.3, 2.2, 0.16, 0.055); spike(pel, jp, 0.22, 4.4, 0.13, 0.05);
    crPut(seg.pelvis, pel, u); crPut(seg.spine, spi, u); crPut(seg.chest, che, u); crPut(seg.head, hed, u);
    // The sea inside, seen through every crack, and the cold glint where a heart would be.
    ctx.glows.push(
      { joint: 'pelvis', geo: crPut(new Geo(), crCore(jp, 0.03, 0.66, 5, BRINE_PROFILE, 0.92, 0.05), u), color: sea, intensity: 0.7 },
      { joint: 'chest', geo: crPut(new Geo(), crCore(jc, 0.62, 1.2, 5, BRINE_PROFILE, 0.92, 0.05), u), color: sea, intensity: 0.7 },
      { joint: 'chest', geo: crPut(new Geo(), new Geo().ball(0.065, 0.075, 0.05, xf(0, 0.88 - jc, -crAt(BRINE_PROFILE, 0.88) * 0.92 + 0.045, 0, 0.4, 0), 5, 3), u), color: glint, intensity: 1.9 },
    );
    ctx.hands = crNoHands(salt);
  },
};

// ---- Slagback: a pour of slag that got up ------------------------------------

const SLAG_PROFILE: CrProfile = [[0, 0.68], [0.3, 0.52], [0.7, 0.45], [1.05, 0.49], [1.45, 0.57], [1.75, 0.63], [2.0, 0.6], [2.2, 0.42], [2.34, 0.12]];

const slagback: LookDef = {
  build: { height: 2.34, head: 0.2, headW: 0.2, neck: 0.02, shoulder: 0.66, chestW: 0.6, chestD: 0.52, waistW: 0.48, waistD: 0.44, hipsW: 0.5, hipsD: 0.46, hipX: 0.2, leg: 0.3, arm: 0.42, armR: 0.17, legR: 0.2, hand: 0.3, foot: 0.3 },
  skin: 0x3b3432,
  make(ctx) {
    const { d, seg, c } = ctx;
    const [slag, rust, molten] = c;
    const u = d.height / 2.34;
    const jp = d.pelvisY / u, js = jp + d.pelvisH / u, jc = js + d.spineH / u;
    const black = dark(slag, 0.55), brown = mixHex(slag, rust, 0.22);
    const o: CrBandOpts = { depth: 0.88, jit: 0.085, lo: 0.6, hi: 1.25 };
    const back = (z: number): CrBandOpts => ({ ...o, m: xf(0, 0, z) });
    const pel = new Geo(), spi = new Geo(), che = new Geo();
    // It stands in its own spill; the trunk narrows above it and the back broadens into a hump.
    pel.c(black).shade(0.85, 1).tube([[-jp, 0.82, 0.74], [-jp + 0.05, 0.7, 0.63]], 9, undefined, { phase: 0.2 });
    crShell(pel, jp, [[0.02, 0.3, 6, 0.12], [0.28, 0.52, 4, 0.14], [0.5, 0.78, 5, 0.12], [0.76, 1.06, 4, 0.14]], SLAG_PROFILE, 2, black, brown, o);
    crShell(spi, js, [[1.01, 1.24, 4, 0.14], [1.22, 1.47, 5, 0.12]], SLAG_PROFILE, 4, black, brown, o);
    crShell(che, jc, [[1.42, 1.72, 4, 0.12]], SLAG_PROFILE, 6, black, brown, { ...o, from: -PI / 2 + 0.2, to: PI * 1.5 - 0.2 });
    crShell(che, jc, [[1.7, 2.0, 5, 0.12]], SLAG_PROFILE, 8, black, brown, o);
    crShell(che, jc, [[1.98, 2.2, 5, 0.1]], SLAG_PROFILE, 10, black, slag, back(0.07));
    crShell(che, jc, [[2.18, 2.34, 4, 0.12]], SLAG_PROFILE, 12, black, slag, back(0.13));
    // Clinker ridges along the hump.
    for (let i = 0; i < 5; i++) {
      const a = PI / 2 + (i - 2) * 0.42, y = 2.02 - Math.abs(i - 2) * 0.12, r = crAt(SLAG_PROFILE, y) * 0.9;
      che.c(i % 2 ? brown : black).shade(0.75, 1.1).tube([[0, 0.1, 0.07], [0.16 + 0.05 * (i % 2), 0.02, 0.02]], 4, xf(Math.cos(a) * r, y - jc, Math.sin(a) * r * 0.88 + 0.08, 0.5, -a + PI / 2, 0));
    }
    crPut(seg.pelvis, pel, u); crPut(seg.spine, spi, u); crPut(seg.chest, che, u);
    // Arms fused into two clubs: a slab from the shoulder, a clinker fist with no hand in it.
    for (const k of ['L', 'R'] as const) {
      const up = new Geo(), fo = new Geo();
      const lu = d.upper / u, lf = d.fore / u;
      up.c(black).shade(0.6, 1.25).tube([[0.17, 0.1, 0.1], [0.07, 0.235, 0.215], [-lu * 0.3, 0.245, 0.225], [-lu * 0.72, 0.2, 0.19], [-lu + 0.07, 0.14, 0.14]], 6, undefined, { phase: PI / 6 });
      up.c(slag).shade(0.7, 1.2).ball(0.22, 0.14, 0.2, xf(0.05, 0.1, 0.03, 0.2, 0.3, -0.3), 5, 3);
      fo.c(black).shade(0.6, 1.25).tube([[-0.06, 0.12, 0.12], [-lf * 0.45, 0.19, 0.18], [-lf, 0.235, 0.225], [-lf - 0.2, 0.265, 0.25], [-lf - 0.33, 0.2, 0.2], [-lf - 0.37, 0.07, 0.07]], 6, undefined, { phase: PI / 6 });
      fo.c(brown).shade(0.9, 1.05).tube([[-lf * 0.8, 0.228, 0.218], [-lf * 0.93, 0.243, 0.233]], 6, undefined, { phase: PI / 6, capB: false, capT: false });
      fo.c(brown).shade(0.8, 1.05).ball(0.1, 0.08, 0.1, xf(0.17, -lf - 0.14, -0.1, 0.4, 0, 0.3), 4, 2).ball(0.09, 0.07, 0.09, xf(-0.15, -lf - 0.2, 0.12, 0, 0.5, 0), 4, 2);
      crPut(seg[`upper${k}`], up, u);
      crPut(seg[`fore${k}`], fo, u);
      // molten where the two pieces meet
      ctx.glows.push({ joint: `fore${k}`, geo: crPut(new Geo(), new Geo().ball(0.125, 0.1, 0.125, xf(0, 0.01, 0), 5, 3), u), color: molten, intensity: 1.05 });
    }
    // The slow glow under the slag, and the heart behind the split in the chest.
    ctx.glows.push(
      { joint: 'pelvis', geo: crPut(new Geo(), crCore(jp, 0.03, 1.1, 6, SLAG_PROFILE, 0.88, 0.055), u), color: molten, intensity: 0.95 },
      { joint: 'spine', geo: crPut(new Geo(), crCore(js, 0.98, 1.5, 4, SLAG_PROFILE, 0.88, 0.055), u), color: molten, intensity: 0.95 },
      { joint: 'chest', geo: crPut(new Geo(), crCore(jc, 1.4, 2.26, 6, SLAG_PROFILE, 0.88, 0.06, 0.05), u), color: molten, intensity: 0.95 },
      { joint: 'chest', geo: crPut(new Geo(), new Geo().ball(0.13, 0.15, 0.09, xf(0, 1.6 - jc, -crAt(SLAG_PROFILE, 1.6) * 0.88 + 0.07, 0, 0, 0), 5, 3), u), color: light(molten, 0.4), intensity: 2.3 },
    );
    ctx.hands = crNoHands(slag);
  },
};

// ---- The Unrung: a cracked bell walking on its own rim -----------------------

const BELL_PROFILE: CrProfile = [[0, 1.03], [0.1, 1.0], [0.34, 0.85], [0.72, 0.735], [1.3, 0.67], [1.9, 0.63], [2.36, 0.585], [2.63, 0.5], [2.83, 0.36], [2.94, 0.22]];

const unrung: LookDef = {
  // A bell 3 m tall under the stump of its yoke. Nearly all of the figure is "head" as far as the rig is
  // concerned: that puts the pelvis, spine and chest joints close to the ground, so every lean in a pose tips
  // the whole bell about its rim instead of folding it in the middle.
  build: { height: 3.42, head: 2.4, headW: 0.5, neck: 0.02, shoulder: 0.5, chestW: 0.7, chestD: 0.7, waistW: 0.7, waistD: 0.7, hipsW: 0.7, hipsD: 0.7, hipX: 0.3, leg: 0.12, arm: 0.2, armR: 0.1, legR: 0.1, hand: 0.3, foot: 0.3 },
  skin: 0x2e3138,
  make(ctx) {
    const { d, seg, c } = ctx;
    const [iron, blue, stat] = c;
    const u = d.height / 3.42;
    const jy = (d.pelvisY + d.pelvisH + d.spineH) / u;
    const steel = mixHex(iron, blue, 0.38), plate = mixHex(iron, blue, 0.16), slag = mixHex(iron, 0x3a2c28, 0.7), rust = mixHex(0x8a4a2a, iron, 0.6);
    const timber = mixHex(WOOD, iron, 0.55), rope = mixHex(0x9a8560, iron, 0.25);
    const bell = new Geo();
    // The breach: front and a little to its left, widest at the waist. Hairline cracks everywhere else.
    const B = -PI / 2 - 0.55;
    const rows: readonly (readonly [number, number, number, number])[] = [
      // y0, y1, half-width of the breach, plates
      [0.0, 0.1, 0.05, 4], [0.1, 0.34, 0.07, 4], [0.34, 0.72, 0.16, 3], [0.72, 1.3, 0.33, 3], [1.3, 1.9, 0.42, 3], [1.9, 2.36, 0.25, 3], [2.36, 2.63, 0.08, 4], [2.63, 2.83, 0.04, 3], [2.83, 2.94, 0.03, 3],
    ];
    for (let i = 0; i < rows.length; i++) {
      const [y0, y1, hw, n] = rows[i];
      crBand(bell, y0 - jy, crAt(BELL_PROFILE, y0), y1 - jy, crAt(BELL_PROFILE, y1), n, 0.028, 40 + i * 7, iron, plate, { from: B + hw, to: B + PI * 2 - hw, jit: 0.006, facet: 0.3, lo: 0.72, hi: 1.12 });
    }
    // The lip is thicker, with a bite out of it at the back; two cast lines round the waist and the shoulder.
    crBand(bell, -jy, 1.06, 0.11 - jy, 1.03, 3, 0.03, 91, steel, blue, { from: PI / 2 - 0.3, to: PI / 2 - 0.3 + PI * 2 - 0.55, jit: 0.004, facet: 0.3, lo: 0.8, hi: 1.1 });
    for (const y of [1.02, 2.3]) {
      const hw = y < 2 ? 0.38 : 0.2;
      crBand(bell, y - jy, crAt(BELL_PROFILE, y) + 0.02, y + 0.06 - jy, crAt(BELL_PROFILE, y + 0.06) + 0.02, 3, 0.03, 97 + y, steel, blue, { from: B + hw, to: B + PI * 2 - hw, jit: 0.003, facet: 0.3, lo: 0.9, hi: 1.1 });
    }
    // Slag frozen in a scab round the breach, and pooled on the lip under it.
    for (let i = 1; i < rows.length - 2; i++) {
      const [y0, y1, hw] = rows[i];
      for (const sgn of [-1, 1]) {
        const w = 0.1 + 0.2 * crN(i * 5.3 + sgn), e0 = B + sgn * (hw - 0.015), e1 = B + sgn * (hw + w);
        const lift = (crN(i * 2.7 + sgn * 3) - 0.5) * 0.08;
        bell.c(crN(i * 9.1 + sgn) < 0.3 ? rust : slag).shade(0.65, 1.15)
          .wall(Math.min(e0, e1), Math.max(e0, e1), 1, y0 - jy + lift, crAt(BELL_PROFILE, y0) + 0.03, crAt(BELL_PROFILE, y0) + 0.03, y1 - jy + lift - 0.03, crAt(BELL_PROFILE, y1) + 0.035, crAt(BELL_PROFILE, y1) + 0.035);
      }
    }
    for (const [da, sz] of [[0.02, 0.2], [0.3, 0.14], [-0.26, 0.15]] as const) {
      bell.c(slag).shade(0.65, 1.15).ball(sz, sz * 0.45, sz * 0.7, xf(Math.cos(B + da) * 1.04, 0.07 - jy, Math.sin(B + da) * 1.04, 0, -(B + da) + PI / 2, 0), 5, 3);
    }
    // Crown: the cap, the cannons it was to hang by, and what is left of the yoke.
    bell.c(steel).shade(0.8, 1.1).tube([[2.93 - jy, 0.24, 0.24], [3.0 - jy, 0.19, 0.19]], 8, undefined, { phase: PI / 8 });
    for (const ry of [0.3, 0.3 + PI / 2]) bell.c(iron).shade(0.8, 1.15).torus(0.17, 0.05, 8, 4, xf(0, 3.0 - jy, 0, 0, ry, PI / 2));
    bell.c(timber).shade(0.78, 1.08).box(1.34, 0.2, 0.24, xf(0.16, 3.22 - jy, 0, 0, 0.3, 0.05));
    bell.c(dark(timber, 0.7)).shade(0.9, 1).box(0.2, 0.26, 0.2, xf(-0.52, 3.2 - jy, -0.16, 0.2, 0.3, 0.5), 0.5, 0.6);
    for (const x of [-0.2, 0.42]) bell.c(steel).shade(0.9, 1.1).box(0.09, 0.225, 0.265, xf(x + 0.16, 3.22 - jy, x * -0.3, 0, 0.3, 0.05));
    bell.c(iron).shade(0.9, 1.1).box(0.1, 0.18, 0.1, xf(0.1, 3.33 - jy, 0, 0, 0.6, 0));
    crPut(seg.chest, bell, u);
    // Inside: a faint lining of static that lights every crack, and the knot of it where a clapper should hang.
    // (Only the far wall is lined, so the breach opens on a dim inside and not on a patch of light.)
    const lining = new Geo();
    const ly = [0.03, 0.34, 0.72, 1.3, 1.9, 2.36, 2.63, 2.8];
    for (let i = 0; i < ly.length - 1; i++) {
      const r0 = crAt(BELL_PROFILE, ly[i]) - 0.035, r1 = crAt(BELL_PROFILE, ly[i + 1]) - 0.035;
      lining.wall(B + 1.15, B + PI * 2 - 1.15, 8, ly[i] - jy, r0, r0, ly[i + 1] - jy, r1, r1);
    }
    ctx.glows.push({ joint: 'chest', geo: crPut(new Geo(), lining, u), color: mixHex(stat, iron, 0.6), intensity: 0.4 });
    const knot = new Geo();
    knot.ball(0.14, 0.17, 0.14, xf(0, 1.36 - jy, 0, 0.2, 0.4, 0), 5, 3);
    for (let i = 0; i < 6; i++) {
      const l = 0.26 + 0.2 * crN(i * 3.1 + 2);
      knot.tube([[-l, 0, 0], [-l * 0.2, 0.035, 0.035], [l * 0.3, 0.03, 0.03], [l, 0, 0]], 4, xf(0, 1.36 - jy, 0, crN(i * 7.7) * PI, crN(i * 5.3) * PI * 2, crN(i * 1.9) * PI));
    }
    ctx.glows.push({ joint: 'chest', geo: crPut(new Geo(), knot, u), color: stat, intensity: 2.2 });
    // The rope nobody pulled, still tied to the long end of the yoke.
    const fray = new Geo();
    fray.c(rope).shade(0.8, 1).tube([[-0.2 * u, 0.02 * u, 0.02 * u], [-0.1 * u, 0.06 * u, 0.06 * u], [-0.03 * u, 0.045 * u, 0.045 * u], [0, 0.03 * u, 0.03 * u]], 5);
    ctx.strips.push({ joint: 'chest', a: [0.78 * u, (3.14 - jy) * u, -0.25 * u], b: [0.88 * u, (3.14 - jy) * u, -0.19 * u], dir: [0.04, -1, 0], len: 1.5 * u, nodes: 6, widthEnd: 0.9, color: rope, colorEnd: dark(rope, 0.75), stiff: 0.05, collide: 0, weight: fray });
    ctx.hands = crNoHands(iron);
  },
};

const LOOKS: Record<string, LookDef> = { ines, oskar, ottoline, idris, teo, honoria, miri, tobias, tamsin, ansel, dummy, ashmote, brinecough, slagback, unrung };
const ALIASES: Record<string, string> = { nan: 'ottoline', brask: 'ottoline', keystone: 'ottoline' };

/** Canonical look key for a fighter id ('fallback' for unknown ids). */
export function lookKey(id: string): string {
  const low = id.toLowerCase();
  const first = low.split(/[^a-z]+/).filter(Boolean)[0] ?? '';
  if (LOOKS[first]) return first;
  if (ALIASES[first]) return ALIASES[first];
  for (const k of Object.keys(LOOKS)) if (low.includes(k)) return k;
  return 'fallback';
}

export const LOOK_IDS: readonly string[] = Object.keys(LOOKS);

// ---------------------------------------------------------------------------
// Built assets, cached and reference counted
// ---------------------------------------------------------------------------

export interface BuiltStrip extends Omit<StripDef, 'weight'> {
  weight: { pos: Float32Array; col: Float32Array } | null;
}

export interface LookAssets {
  cacheKey: string;
  refs: number;
  key: string;
  rigid: boolean;
  dims: Dims;
  skin: number;
  colors: readonly [number, number, number];
  hands: [HandStyle, HandStyle];
  geos: Partial<Record<SegName, THREE.BufferGeometry>>;
  /** Baked hand shapes per side (left, right), indexed by bakedHandIndex. */
  handGeos: [THREE.BufferGeometry[], THREE.BufferGeometry[]];
  glows: { joint: SegName; geo: THREE.BufferGeometry; color: number; intensity: number }[];
  strips: BuiltStrip[];
  /** Triangles of one avatar in this look (segments, one hand shape per side, glows, cloth). */
  triangles: number;
}

const HEAD_STYLE = 1.1, HAND_STYLE = 1.12;
const cache = new Map<string, LookAssets>();

function restY(d: Dims, name: SegName): number {
  const chestY = d.pelvisY + d.pelvisH + d.spineH;
  switch (name) {
    case 'pelvis': return d.pelvisY;
    case 'spine': return d.pelvisY + d.pelvisH;
    case 'chest': return chestY;
    case 'head': return d.headY;
    case 'upperL': case 'upperR': return chestY + d.shoulderY;
    case 'foreL': case 'foreR': return chestY + d.shoulderY - d.upper;
    case 'handL': case 'handR': return chestY + d.shoulderY - d.armLen;
    case 'thighL': case 'thighR': return d.hipY;
    case 'shinL': case 'shinR': return d.hipY - d.thigh;
    default: return d.ankleH;
  }
}

/** Resolves a fighter to its look definition, proportions and palette without building geometry. */
export function resolveLook(def: AvatarDef): { key: string; look: LookDef; dims: Dims; colors: readonly [number, number, number] } {
  const key = lookKey(def.id);
  const look = LOOKS[key] ?? fallbackLook(def.id);
  let build = look.build;
  if (def.scale !== undefined && def.scale > 0) {
    // An explicit scale fixes the height (1 = 1.8 m); the look keeps its proportions.
    const k = (1.8 * def.scale) / build.height;
    const b = { ...build } as Build;
    for (const f of Object.keys(b) as (keyof Build)[]) {
      if (f !== 'leg' && f !== 'arm' && f !== 'hand' && f !== 'foot') b[f] = build[f] * k;
    }
    b.hand = build.hand * k;
    b.foot = build.foot * k;
    build = b;
  }
  if (!look.rigid) {
    // Stylisation shared by every fighter: slightly larger heads and hands read better at range.
    build = { ...build, head: build.head * HEAD_STYLE, headW: build.headW * HEAD_STYLE, hand: build.hand * HAND_STYLE };
  }
  const colors: readonly [number, number, number] = [def.colors[0], def.colors[1], def.colors[2]];
  return { key, look, dims: deriveDims(build), colors };
}

/** Runs a look's modelling code. Shared by the avatar and the first-person rig. */
export function makeLookCtx(def: AvatarDef): { ctx: LookCtx; key: string; rigid: boolean } {
  const { key, look, dims, colors } = resolveLook(def);
  const seg = {} as Record<SegName, Geo>;
  for (const n of SEGMENTS) seg[n] = new Geo(n.endsWith('L'));
  const ctx: LookCtx = { d: dims, seg, strips: [], glows: [], c: colors, hands: [{ scale: 1, palm: look.skin, fingers: look.skin }, { scale: 1, palm: look.skin, fingers: look.skin }], skin: look.skin };
  look.make(ctx);
  return { ctx, key, rigid: look.rigid === true };
}

/** Builds (or fetches) the shared geometry of a fighter's look. Pair every call with `releaseLook`. */
export function acquireLook(def: AvatarDef): LookAssets {
  const cacheKey = `${def.id}|${def.colors[0]}|${def.colors[1]}|${def.colors[2]}|${def.scale ?? 0}`;
  const hit = cache.get(cacheKey);
  if (hit) {
    hit.refs++;
    return hit;
  }
  const { ctx, key, rigid } = makeLookCtx(def);
  const d = ctx.d;
  const geos: Partial<Record<SegName, THREE.BufferGeometry>> = {};
  let tris = 0;
  for (const n of SEGMENTS) {
    if (n === 'handL' || n === 'handR') continue;
    const g = ctx.seg[n];
    if (g.empty) continue;
    tris += g.triangles;
    geos[n] = g.build(restY(d, n), d.height);
  }
  const handGeos: [THREE.BufferGeometry[], THREE.BufferGeometry[]] = [[], []];
  if (!rigid) {
    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < BAKED_HANDS; i++) {
        const t = i % THUMB_LEVELS.length;
        const ab = Math.floor(i / THUMB_LEVELS.length);
        const g = new Geo(side === 0);
        bakeHand(g, ctx.hands[side], CURL_LEVELS[Math.floor(ab / 3)], CURL_LEVELS[ab % 3], THUMB_LEVELS[t]);
        if (i === 0) tris += g.triangles;
        handGeos[side].push(g.build(restY(d, 'handL'), d.height));
      }
    }
  }
  const glows = ctx.glows.map((g) => {
    tris += g.geo.triangles;
    return { joint: g.joint, geo: g.geo.build(0, 0, 0), color: g.color, intensity: g.intensity };
  });
  const strips: BuiltStrip[] = ctx.strips.map((s) => {
    tris += s.nodes * 2 + (s.weight ? s.weight.triangles : 0);
    return { ...s, weight: s.weight ? s.weight.raw() : null };
  });
  const assets: LookAssets = { cacheKey, refs: 1, key, rigid, dims: d, skin: ctx.skin, colors: ctx.c, hands: ctx.hands, geos, handGeos, glows, strips, triangles: tris };
  cache.set(cacheKey, assets);
  return assets;
}

export function releaseLook(a: LookAssets): void {
  a.refs--;
  if (a.refs > 0) return;
  cache.delete(a.cacheKey);
  for (const g of Object.values(a.geos)) g?.dispose();
  for (const side of a.handGeos) for (const g of side) g.dispose();
  for (const g of a.glows) g.geo.dispose();
}
