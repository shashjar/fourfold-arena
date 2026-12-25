// World textures: everything the world shaders need to know about the island, baked
// once from WorldData into a handful of textures that cover the world square.
//
//   height   R32F (R16F where float textures cannot be filtered): terrain height in metres.
//            Published as sharedUniforms.uHeightMap for every other subsystem.
//   normal   RG16F: terrain normal x, z (y is reconstructed).
//   albedo   sRGB8 + A8: painted ground colour by surface type and region; A = cavity
//            (0 = deep in a hollow, 0.5 = open ground, 1 = on a crest).
//   cliff    sRGB8 + A8: rock colour used on steep slopes; A = how columnar (basalt) the rock is.
//   surf     RGBA8: R grass density, G strata strength, B gloss (obsidian, ice, wet mud),
//            A lava glow (bounce light baked from the lava surfaces).
//   lamp     sRGB8 + A8: light baked from everything that glows by itself (lantern flames, shrine hearts,
//            vent throats): its colour times its strength on the ground around it. Shown at night.
//            A = where Drumhead's bare level ground is cracked clay (see the terrain shader).
//   water    RGBA16F, nearest: R = surface level of the nearest water body (before its dynamic
//            offset), G = that body's id: positive inside the body, negative on its banks, 0 = none,
//            B = 1 where the open sea can reach (ground below the highest tide, connected to the map edge).
//
// Texel (i, j) of every texture sits exactly on height sample (i, j), so with
//   uv = xz * uInvWorld + 0.5,   uInvWorld = (res - 1) / (res * size)
// the GPU's bilinear filter reproduces WorldQuery.heightAt exactly. That value is what
// buildWorldTextures() stores in sharedUniforms.uInvWorld.

import * as THREE from 'three';
import { noise2 } from '../../core/math';
import { FLUID_SEA, FluidKind, Region, Surface, type WorldData } from '../api';
import { TINES } from '../gen/layout';
import { propLook } from './looks';
import { STRUCTURE_PALETTE } from './structures';

/** Size of the `uBodyOffset` uniform array (fluid body ids index it directly; id 0 is unused). */
export const BODY_MAX = 64;

export interface WorldTextures {
  readonly size: number;
  readonly res: number;
  /** World XZ → UV scale: uv = xz * invWorld + 0.5. */
  readonly invWorld: number;
  readonly height: THREE.DataTexture;
  readonly normal: THREE.DataTexture;
  readonly albedo: THREE.DataTexture;
  readonly cliff: THREE.DataTexture;
  readonly surf: THREE.DataTexture;
  readonly water: THREE.DataTexture;
  readonly lamp: THREE.DataTexture;
  /** Ground colour per sample, linear RGB (3 floats per sample): the CPU copy of `albedo`. */
  readonly albedoLinear: Float32Array;
  /** Cliff rock colour per sample, linear RGB: the CPU copy of `cliff`. */
  readonly cliffLinear: Float32Array;
  /** Lava glow per sample, 0–1: the CPU copy of `surf.a`. */
  readonly lavaGlow: Float32Array;
  /** Baked lamp light per sample, linear RGB: the CPU copy of `lamp`. */
  readonly lampLinear: Float32Array;
  /** Region per sample with Sea and Coast replaced by the nearest inland region. */
  readonly homeRegion: Uint8Array;
  dispose(): void;
}

/** GLSL: uniforms and helpers for the world textures. Requires GLSL_SHARED_UNIFORMS. */
export const GLSL_WORLD_TEXTURES = /* glsl */ `
uniform sampler2D uAlbedoMap;
uniform sampler2D uCliffMap;
uniform sampler2D uSurfMap;
uniform sampler2D uNormalMap;
uniform sampler2D uWaterMap;
uniform float uBodyOffset[${BODY_MAX}];
vec2 worldUv(vec2 xz) { return xz * uInvWorld + 0.5; }
vec3 terrainNormal(vec2 uv) {
  vec2 n = texture2D(uNormalMap, uv).rg;
  return vec3(n.x, sqrt(max(1.0 - dot(n, n), 0.0)), n.y);
}
`;

// ---------------------------------------------------------------------------
// Palette (sRGB hex). Columns: Bowl, Reedcrown, Kiln, Terraces, Drumhead, Green.
// ---------------------------------------------------------------------------

const TINT_REGIONS = 6;
const regionColumn = (r: number): number => {
  switch (r) {
    case Region.Reedcrown: return 1;
    case Region.Kiln: return 2;
    case Region.Terraces: return 3;
    case Region.Drumhead: return 4;
    case Region.Green: return 5;
    default: return 0;
  }
};

type Row = readonly [number, number, number, number, number, number];
const same = (hex: number): Row => [hex, hex, hex, hex, hex, hex];

const GROUND: Record<number, Row> = {
  [Surface.Grass]: [0x6aa84a, 0x94b06a, 0x6c8748, 0x4c9c4e, 0xb3a654, 0x84c248],
  [Surface.Dirt]: [0xc4a578, 0xd4c7a8, 0x5c4f49, 0xc4a474, 0xcd8b52, 0xd4b27e],
  [Surface.Rock]: [0x9d968b, 0xd3cdbb, 0x4a4950, 0xd8c8a2, 0xc98e50, 0xa69d8d],
  [Surface.Sand]: [0xe2d4a2, 0xe3ddc8, 0x4d4849, 0xebdcae, 0xdfb374, 0xe6d6a2],
  [Surface.Basalt]: [0x4c4d57, 0x494a54, 0x44454f, 0x494a54, 0x4b4749, 0x4c4d57],
  [Surface.Obsidian]: same(0x1b1823),
  [Surface.Snow]: same(0xf2f5fa),
  [Surface.Ice]: same(0xcbe6f2),
  [Surface.Reeds]: [0x8aa458, 0x9aa868, 0x7a8450, 0x86a853, 0xa8a258, 0x8fae58],
  [Surface.Mud]: [0x565a4c, 0x7a7262, 0x3c3836, 0x66583e, 0x8a6a48, 0x6a5c44],
  [Surface.Wood]: same(0x8f7355),
  [Surface.Bronze]: same(0xb98a3c),
  [Surface.Stone]: [0xb5ad9c, 0xcbc6b6, 0x4a4a52, 0xeadfc2, 0xd9bc8c, 0xbdb39c],
  [Surface.Moss]: [0x5f9a72, 0x5fa08e, 0x4c6a50, 0x5a9a6a, 0x7a9a5a, 0x66a070],
};
/** Rock colour on steep ground, by region. */
const CLIFF: Row = [0x8f8a82, 0xd9d3c2, 0x3b3a43, 0xdfcea8, 0xd0954f, 0xa1988a];
/** Strength of horizontal strata bands, by region. */
const STRATA: readonly number[] = [0.45, 0.42, 0.2, 0.6, 1.0, 0.45];
/** How columnar (vertical jointing) the cliffs are, by region. */
const COLUMNAR: readonly number[] = [0.2, 0.3, 1.0, 0.15, 0.1, 0.2];

const GRASS_DENSITY: Record<number, number> = {
  [Surface.Grass]: 1, [Surface.Moss]: 0.45, [Surface.Reeds]: 0.85,
};
const GLOSS: Record<number, number> = {
  [Surface.Obsidian]: 1, [Surface.Ice]: 0.85, [Surface.Mud]: 0.4, [Surface.Basalt]: 0.12, [Surface.Bronze]: 0.5,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const toSrgbByte = (v: number): number => {
  const c = clamp01(v);
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(s * 255);
};

/** Separable box blur with clamped edges. `radius` in samples. Result ends up in `src`. */
const boxBlur = (src: Float32Array, tmp: Float32Array, res: number, radius: number): void => {
  const inv = 1 / (radius * 2 + 1);
  for (let pass = 0; pass < 2; pass++) {
    const a = pass === 0 ? src : tmp;
    const b = pass === 0 ? tmp : src;
    const stride = pass === 0 ? 1 : res;
    const other = pass === 0 ? res : 1;
    for (let line = 0; line < res; line++) {
      const base = line * other;
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += a[base + Math.min(res - 1, Math.max(0, k)) * stride];
      for (let i = 0; i < res; i++) {
        b[base + i * stride] = sum * inv;
        const add = Math.min(res - 1, i + radius + 1);
        const sub = Math.max(0, i - radius);
        sum += a[base + add * stride] - a[base + sub * stride];
      }
    }
  }
};

/** Replace Sea and Coast by the nearest inland region (breadth-first from the inland samples). */
const computeHomeRegions = (world: WorldData): Uint8Array => {
  const res = world.res;
  const n = res * res;
  const home = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  for (let i = 0; i < n; i++) {
    const r = world.region[i];
    if (r !== Region.Sea && r !== Region.Coast) {
      home[i] = r;
      queue[tail++] = i;
    }
  }
  if (tail === 0) return home.fill(Region.Bowl);
  while (head < tail) {
    const i = queue[head++];
    const ix = i % res;
    const r = home[i];
    if (ix > 0 && home[i - 1] === 0) { home[i - 1] = r; queue[tail++] = i - 1; }
    if (ix < res - 1 && home[i + 1] === 0) { home[i + 1] = r; queue[tail++] = i + 1; }
    if (i >= res && home[i - res] === 0) { home[i - res] = r; queue[tail++] = i - res; }
    if (i < n - res && home[i + res] === 0) { home[i + res] = r; queue[tail++] = i + res; }
  }
  return home;
};

const makeTexture = (
  data: Uint8Array | Uint16Array | Float32Array, res: number, format: THREE.PixelFormat, type: THREE.TextureDataType,
  opts: { srgb?: boolean; nearest?: boolean; mipmaps?: boolean } = {},
): THREE.DataTexture => {
  const tex = new THREE.DataTexture(data, res, res, format, type);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = opts.nearest ? THREE.NearestFilter : THREE.LinearFilter;
  tex.minFilter = opts.nearest ? THREE.NearestFilter : opts.mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  tex.generateMipmaps = !!opts.mipmaps;
  tex.colorSpace = opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.flipY = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
};

// ---------------------------------------------------------------------------
// Bake
// ---------------------------------------------------------------------------

/**
 * Bake the world textures. Takes about 100 ms. Does not touch the shared uniforms:
 * WorldView publishes `height` and `invWorld` there.
 */
export function buildWorldTextures(renderer: THREE.WebGLRenderer, world: WorldData): WorldTextures {
  const res = world.res;
  const n = res * res;
  const cell = world.cell;
  const half = world.size / 2;
  const H = world.heights;
  const tmp = new Float32Array(n);

  // ---- height ----
  let height: THREE.DataTexture;
  if (renderer.extensions.has('OES_texture_float_linear')) {
    height = makeTexture(new Float32Array(H), res, THREE.RedFormat, THREE.FloatType);
  } else {
    const hh = new Uint16Array(n);
    for (let i = 0; i < n; i++) hh[i] = THREE.DataUtils.toHalfFloat(H[i]);
    height = makeTexture(hh, res, THREE.RedFormat, THREE.HalfFloatType);
  }
  height.name = 'WorldHeight';

  // ---- normals ----
  const nx = new Float32Array(n), ny = new Float32Array(n), nz = new Float32Array(n);
  const normalData = new Uint16Array(n * 2);
  for (let iz = 0; iz < res; iz++) {
    const zm = iz > 0 ? -res : 0, zp = iz < res - 1 ? res : 0;
    for (let ix = 0; ix < res; ix++) {
      const i = iz * res + ix;
      const xm = ix > 0 ? -1 : 0, xp = ix < res - 1 ? 1 : 0;
      const dx = (H[i + xp] - H[i + xm]) / ((xp - xm) * cell || cell);
      const dz = (H[i + zp] - H[i + zm]) / (((zp - zm) / res) * cell || cell);
      const l = 1 / Math.sqrt(dx * dx + dz * dz + 1);
      nx[i] = -dx * l; ny[i] = l; nz[i] = -dz * l;
      normalData[i * 2] = THREE.DataUtils.toHalfFloat(nx[i]);
      normalData[i * 2 + 1] = THREE.DataUtils.toHalfFloat(nz[i]);
    }
  }
  const normal = makeTexture(normalData, res, THREE.RGFormat, THREE.HalfFloatType);
  normal.name = 'WorldNormal';

  // ---- soft region weights ----
  const homeRegion = computeHomeRegions(world);
  const weights: Float32Array[] = [];
  for (let c = 0; c < TINT_REGIONS; c++) weights.push(new Float32Array(n));
  for (let i = 0; i < n; i++) weights[regionColumn(homeRegion[i])][i] = 1;
  const blurR = Math.max(2, Math.round(11 / cell));
  for (let c = 0; c < TINT_REGIONS; c++) {
    boxBlur(weights[c], tmp, res, blurR);
    boxBlur(weights[c], tmp, res, blurR);
  }

  // ---- cavity: height against its own blur ----
  const blurH = new Float32Array(H);
  boxBlur(blurH, tmp, res, Math.max(2, Math.round(7 / cell)));
  boxBlur(blurH, tmp, res, Math.max(2, Math.round(7 / cell)));

  // ---- lava glow: bounce light from every lava sample onto the ground that faces it ----
  const lavaGlow = new Float32Array(n);
  const bodies = world.fluidBodies;
  const isLava = (id: number): boolean => id > 0 && bodies[id - 1] !== undefined && bodies[id - 1].kind === FluidKind.Lava;
  {
    const reach = 30;
    const rc = Math.ceil(reach / cell);
    for (let iz = 0; iz < res; iz += 2) {
      for (let ix = 0; ix < res; ix += 2) {
        const li = iz * res + ix;
        const id = world.fluidBody[li];
        if (!isLava(id)) continue;
        const ly = world.fluidLevel[li] + bodies[id - 1].offset;
        if (ly <= H[li]) continue;
        const x0 = Math.max(0, ix - rc), x1 = Math.min(res - 1, ix + rc);
        const z0 = Math.max(0, iz - rc), z1 = Math.min(res - 1, iz + rc);
        for (let jz = z0; jz <= z1; jz++) {
          const dz = (iz - jz) * cell;
          for (let jx = x0; jx <= x1; jx++) {
            const dx = (ix - jx) * cell;
            const d2h = dx * dx + dz * dz;
            if (d2h > reach * reach) continue;
            const j = jz * res + jx;
            const dy = ly - H[j];
            const d2 = d2h + dy * dy;
            const inv = 1 / Math.sqrt(d2 + 1e-4);
            const facing = (nx[j] * dx + ny[j] * dy + nz[j] * dz) * inv;
            const f = facing > 0 ? 0.2 + 0.8 * facing : 0.2 + 0.2 * facing;
            const fall = 1 - Math.sqrt(d2h) / reach;
            lavaGlow[j] += (f * fall * fall) / (1 + d2 * 0.06);
          }
        }
      }
    }
    for (let i = 0; i < n; i++) lavaGlow[i] = 1 - Math.exp(-lavaGlow[i] * 0.55);
    boxBlur(lavaGlow, tmp, res, 1);
  }

  // ---- lamp light: a pool of its own colour on the ground around everything that glows ----
  const lampLinear = new Float32Array(n * 3);
  {
    const c = new THREE.Color();
    const pool = (x: number, y: number, z: number, hex: number, power: number, reach: number): void => {
      c.setHex(hex);
      const x0 = Math.max(0, Math.floor((x - reach + half) / cell)), x1 = Math.min(res - 1, Math.ceil((x + reach + half) / cell));
      const z0 = Math.max(0, Math.floor((z - reach + half) / cell)), z1 = Math.min(res - 1, Math.ceil((z + reach + half) / cell));
      for (let jz = z0; jz <= z1; jz++) {
        const dz = z - (-half + jz * cell);
        for (let jx = x0; jx <= x1; jx++) {
          const dx = x - (-half + jx * cell);
          const d2h = dx * dx + dz * dz;
          if (d2h > reach * reach) continue;
          const j = jz * res + jx;
          // A flame set into the ground (a vent's throat) still lights the ground beside it.
          const dy = Math.max(y - H[j], 0.5);
          if (dy > reach) continue;
          const d2 = d2h + dy * dy;
          const facing = (nx[j] * dx + ny[j] * dy + nz[j] * dz) / Math.sqrt(d2);
          const fall = 1 - Math.sqrt(d2h) / reach;
          const v = (power * smooth(-0.25, 0.75, facing) * fall * fall) / (1 + d2 * 0.06);
          lampLinear[j * 3] += c.r * v; lampLinear[j * 3 + 1] += c.g * v; lampLinear[j * 3 + 2] += c.b * v;
        }
      }
    };
    for (const st of world.structures) {
      for (const part of st.parts) {
        const hex = STRUCTURE_PALETTE[part.mat].emissive;
        if (hex === undefined) continue;
        const power = Math.min(2.2, 0.6 + 0.9 * Math.sqrt(Math.abs(part.sx * part.sz)));
        pool(part.x, part.y + part.sy * 0.5, part.z, hex, power, 8 + 3 * power);
      }
    }
    // Props that glow: the pale fungus of the Hush Grove, and the throats of vents and fumaroles.
    for (let k = 0; k < world.props.length; k++) {
      const p = world.props[k];
      if (p.kind === 'mushroom') {
        if (propLook(world, homeRegion, p, k) % 3 === 1) pool(p.x, p.y + 0.3 * p.s, p.z, 0x58e8d8, 0.3 + 0.25 * p.s, 5.5);
      } else if (p.kind === 'ventCone') {
        pool(p.x, p.y + 2.4 * p.s, p.z, 0xff5a14, Math.min(1.6, 0.25 + 1.1 * p.s), 5 + 7 * p.s);
      }
    }
    // Soft clip, keeping the hue.
    for (let i = 0; i < n; i++) {
      const m = Math.max(lampLinear[i * 3], lampLinear[i * 3 + 1], lampLinear[i * 3 + 2]);
      if (m <= 0) continue;
      const k = (1 - Math.exp(-m)) / m;
      lampLinear[i * 3] *= k; lampLinear[i * 3 + 1] *= k; lampLinear[i * 3 + 2] *= k;
    }
  }
  // Alpha carries a second, unrelated mask (the channel was free): where the bare, level ground of
  // Drumhead dries to cracked clay. Strongest on the mesa tops.
  const lampData = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    lampData[i * 4] = toSrgbByte(lampLinear[i * 3]);
    lampData[i * 4 + 1] = toSrgbByte(lampLinear[i * 3 + 1]);
    lampData[i * 4 + 2] = toSrgbByte(lampLinear[i * 3 + 2]);
    const s = world.surface[i];
    let clay = 0;
    if (homeRegion[i] === Region.Drumhead && (s === Surface.Dirt || s === Surface.Rock || s === Surface.Stone) && world.fluidBody[i] === 0) {
      clay = (1 - smooth(0.02, 0.1, 1 - ny[i])) * (0.5 + 0.5 * smooth(44, 52, H[i]));
    }
    lampData[i * 4 + 3] = Math.round(clay * 255);
  }
  const lamp = makeTexture(lampData, res, THREE.RGBAFormat, THREE.UnsignedByteType, { srgb: true });
  lamp.name = 'WorldLamp';

  // ---- colours ----
  const groundLin: Record<number, Float32Array> = {};
  const col = new THREE.Color();
  for (const key of Object.keys(GROUND)) {
    const row = GROUND[Number(key)];
    const lin = new Float32Array(TINT_REGIONS * 3);
    for (let c = 0; c < TINT_REGIONS; c++) {
      col.setHex(row[c]);
      lin[c * 3] = col.r; lin[c * 3 + 1] = col.g; lin[c * 3 + 2] = col.b;
    }
    groundLin[Number(key)] = lin;
  }
  const cliffLin = new Float32Array(TINT_REGIONS * 3);
  for (let c = 0; c < TINT_REGIONS; c++) {
    col.setHex(CLIFF[c]);
    cliffLin[c * 3] = col.r; cliffLin[c * 3 + 1] = col.g; cliffLin[c * 3 + 2] = col.b;
  }
  // Beds of lakes, pools and the sea: sand in the shallows, silt below, weed in dark drifts.
  const bedSand = new THREE.Color(0xd9cba0), bedSilt = new THREE.Color(0x8f8a6a), bedDeep = new THREE.Color(0x4c5b58);
  const bedWeed = new THREE.Color(0x40583c), seaWeed = new THREE.Color(0x3c5a50), bedMud = new THREE.Color(0x6a6450);
  // The Tines: dark organ-pipe basalt, capped with dry moss.
  const tineRock = new THREE.Color(0x716e72), tineCap = new THREE.Color(0x98a05e);
  const alpine = new THREE.Color(0xa6b07c);
  const basaltCliff = new THREE.Color(0x3b3a43);
  const obsidianCliff = new THREE.Color(0x1a1722);
  const snowCliff = new THREE.Color(0xc9d2dc);

  const albedoLinear = new Float32Array(n * 3);
  const cliffLinearOut = new Float32Array(n * 3);
  const albedoData = new Uint8Array(n * 4);
  const cliffData = new Uint8Array(n * 4);
  const surfData = new Uint8Array(n * 4);
  const fallback = groundLin[Surface.Rock];
  const seed = world.seed | 0;

  for (let iz = 0; iz < res; iz++) {
    const z = -half + iz * cell;
    for (let ix = 0; ix < res; ix++) {
      const x = -half + ix * cell;
      const i = iz * res + ix;
      const s = world.surface[i];
      const pal = groundLin[s] ?? fallback;
      let r = 0, g = 0, b = 0, cr = 0, cg = 0, cb = 0, strata = 0, columnar = 0, wsum = 0;
      for (let c = 0; c < TINT_REGIONS; c++) {
        const w = weights[c][i];
        if (w <= 0) continue;
        wsum += w;
        r += pal[c * 3] * w; g += pal[c * 3 + 1] * w; b += pal[c * 3 + 2] * w;
        cr += cliffLin[c * 3] * w; cg += cliffLin[c * 3 + 1] * w; cb += cliffLin[c * 3 + 2] * w;
        strata += STRATA[c] * w;
        columnar += COLUMNAR[c] * w;
      }
      const iw = 1 / (wsum || 1);
      r *= iw; g *= iw; b *= iw; cr *= iw; cg *= iw; cb *= iw; strata *= iw; columnar *= iw;

      const h = H[i];
      const slope = 1 - ny[i];
      if (s === Surface.Grass) {
        // Grass pales with altitude and dries a little on steeper ground.
        const t = 0.75 * smooth(58, 112, h);
        r += (alpine.r - r) * t; g += (alpine.g - g) * t; b += (alpine.b - b) * t;
      }
      // Under water nothing is lawn: the bed is sand at the margin, silt further down, weed in drifts.
      const fb = world.fluidBody[i];
      const depth = fb > 0 && !isLava(fb) ? world.fluidLevel[i] - h : 0;
      if (depth > 0.02) {
        const soft = s === Surface.Grass || s === Surface.Moss || s === Surface.Reeds || s === Surface.Dirt || s === Surface.Sand || s === Surface.Mud;
        const drifts = noise2(x / 17, z / 17, seed + 331) + 0.45 * noise2(x / 5.3, z / 5.3, seed + 332);
        if (fb === FLUID_SEA) {
          if (soft) {
            const t = smooth(0.75, 1.7, depth) * (1 - 0.6 * smooth(6, 14, depth)) * smooth(-0.05, 0.3, drifts) * 0.62;
            r += (seaWeed.r - r) * t; g += (seaWeed.g - g) * t; b += (seaWeed.b - b) * t;
          }
        } else if (soft) {
          const marsh = s === Surface.Reeds || s === Surface.Mud;
          const shallow = marsh ? bedMud : bedSand;
          let t = smooth(0.03, 0.4, depth) * (s === Surface.Sand ? 0.35 : 1);
          r += (shallow.r - r) * t; g += (shallow.g - g) * t; b += (shallow.b - b) * t;
          t = smooth(0.7, 3, depth) * 0.85;
          r += (bedSilt.r - r) * t; g += (bedSilt.g - g) * t; b += (bedSilt.b - b) * t;
          t = smooth(3.5, 10, depth) * 0.8;
          r += (bedDeep.r - r) * t; g += (bedDeep.g - g) * t; b += (bedDeep.b - b) * t;
          t = smooth(0.5, 1.4, depth) * smooth(0.1, 0.45, drifts) * 0.5;
          r += (bedWeed.r - r) * t; g += (bedWeed.g - g) * t; b += (bedWeed.b - b) * t;
          // Pebble banks: paler, speckled.
          const pebbles = 1 + 0.1 * smooth(0.1, 0.5, noise2(x / 7.1, z / 7.1, seed + 333)) * (1 - smooth(2, 6, depth));
          r *= pebbles; g *= pebbles; b *= pebbles;
        }
      }
      // The Tines.
      let tine = 0;
      for (const tn of [TINES.a, TINES.b]) tine = Math.max(tine, 1 - smooth(tn.r + 5, tn.r + 11, Math.hypot(x - tn.x, z - tn.z)));
      if (tine > 0 && h > 0.4) {
        const cap = tine * smooth(8, 20, h) * smooth(0.85, 0.97, ny[i]) * (0.55 + 0.45 * smooth(-0.3, 0.3, noise2(x / 3.1, z / 3.1, seed + 334)));
        r += (tineCap.r - r) * cap; g += (tineCap.g - g) * cap; b += (tineCap.b - b) * cap;
        // The foot of each pillar is the same dark rock as its face, not the pale skirt around it.
        const foot = tine * smooth(0.04, 0.3, slope) * 0.85;
        r += (tineRock.r * 0.8 - r) * foot; g += (tineRock.g * 0.8 - g) * foot; b += (tineRock.b * 0.8 - b) * foot;
      }

      // Broad value drift so no region is one flat wash.
      const drift = 1 + 0.07 * noise2(x / 90, z / 90, seed + 311) + 0.035 * noise2(x / 31, z / 31, seed + 312);
      r *= drift; g *= drift; b *= drift;

      // Cliff colour: dark where the rock itself is dark, pale under snow.
      if (s === Surface.Basalt) { cr = basaltCliff.r; cg = basaltCliff.g; cb = basaltCliff.b; columnar = 1; strata *= 0.3; }
      else if (s === Surface.Obsidian) { cr = obsidianCliff.r; cg = obsidianCliff.g; cb = obsidianCliff.b; columnar = 0.6; strata *= 0.2; }
      else if (s === Surface.Snow || s === Surface.Ice) {
        cr += (snowCliff.r - cr) * 0.55; cg += (snowCliff.g - cg) * 0.55; cb += (snowCliff.b - cb) * 0.55;
        strata *= 0.5;
      } else if (s === Surface.Stone) {
        cr += (r - cr) * 0.6; cg += (g - cg) * 0.6; cb += (b - cb) * 0.6;
      }
      if (tine > 0) {
        cr += (tineRock.r - cr) * tine; cg += (tineRock.g - cg) * tine; cb += (tineRock.b - cb) * tine;
        columnar = Math.max(columnar, tine); strata *= 1 - 0.75 * tine;
      }
      cr *= drift; cg *= drift; cb *= drift;

      albedoLinear[i * 3] = r; albedoLinear[i * 3 + 1] = g; albedoLinear[i * 3 + 2] = b;
      cliffLinearOut[i * 3] = cr; cliffLinearOut[i * 3 + 1] = cg; cliffLinearOut[i * 3 + 2] = cb;
      const o = i * 4;
      albedoData[o] = toSrgbByte(r); albedoData[o + 1] = toSrgbByte(g); albedoData[o + 2] = toSrgbByte(b);
      albedoData[o + 3] = Math.round(clamp01(0.5 + (h - blurH[i]) * 0.085) * 255);
      cliffData[o] = toSrgbByte(cr); cliffData[o + 1] = toSrgbByte(cg); cliffData[o + 2] = toSrgbByte(cb);
      cliffData[o + 3] = Math.round(clamp01(columnar) * 255);

      const body = world.fluidBody[i];
      const submerged = body > 0 && world.fluidLevel[i] - h > 0.12;
      const grass = submerged ? 0 : (GRASS_DENSITY[s] ?? 0) * (1 - smooth(0.22, 0.42, slope));
      surfData[o] = Math.round(clamp01(grass) * 255);
      surfData[o + 1] = Math.round(clamp01(strata) * 255);
      surfData[o + 2] = Math.round(clamp01(GLOSS[s] ?? 0) * 255);
      surfData[o + 3] = Math.round(clamp01(lavaGlow[i]) * 255);
    }
  }
  const albedo = makeTexture(albedoData, res, THREE.RGBAFormat, THREE.UnsignedByteType, { srgb: true, mipmaps: true });
  albedo.name = 'WorldAlbedo';
  const cliff = makeTexture(cliffData, res, THREE.RGBAFormat, THREE.UnsignedByteType, { srgb: true, mipmaps: true });
  cliff.name = 'WorldCliff';
  const surf = makeTexture(surfData, res, THREE.RGBAFormat, THREE.UnsignedByteType, { mipmaps: true });
  surf.name = 'WorldSurf';

  // ---- water map: level and id of the nearest water body, spread a few metres up the banks ----
  const waterData = new Uint16Array(n * 4);
  {
    const level = new Float32Array(n);
    const id = new Int16Array(n);
    const dist = new Uint8Array(n).fill(255);
    const queue = new Int32Array(n);
    let head = 0, tail = 0;
    for (let i = 0; i < n; i++) {
      const b = world.fluidBody[i];
      if (b <= 0 || b >= BODY_MAX || isLava(b) || bodies[b - 1] === undefined) continue;
      level[i] = world.fluidLevel[i];
      id[i] = b;
      dist[i] = 0;
      queue[tail++] = i;
    }
    const spread = Math.max(2, Math.round(7 / cell));
    while (head < tail) {
      const i = queue[head++];
      const d = dist[i];
      if (d >= spread) continue;
      const ix = i % res;
      const lv = level[i];
      const bid = -Math.abs(id[i]);
      // Banks only: ground far below a perched pool is not "near" it.
      const visit = (j: number): void => {
        if (dist[j] !== 255 || H[j] < lv - 0.4) return;
        dist[j] = d + 1; level[j] = lv; id[j] = bid; queue[tail++] = j;
      };
      if (ix > 0) visit(i - 1);
      if (ix < res - 1) visit(i + 1);
      if (i >= res) visit(i - res);
      if (i < n - res) visit(i + res);
    }
    // Where the open sea can reach: low ground connected to the map edge.
    const reach = new Uint8Array(n);
    let seaLevel = 0;
    for (let i = 0; i < n; i++) if (world.fluidBody[i] === FLUID_SEA) { seaLevel = world.fluidLevel[i]; break; }
    const limit = seaLevel + 3;
    head = 0; tail = 0;
    const flood = (i: number): void => {
      if (reach[i] === 0 && H[i] < limit) { reach[i] = 1; queue[tail++] = i; }
    };
    for (let k = 0; k < res; k++) { flood(k); flood((res - 1) * res + k); flood(k * res); flood(k * res + res - 1); }
    while (head < tail) {
      const i = queue[head++];
      const ix = i % res;
      if (ix > 0) flood(i - 1);
      if (ix < res - 1) flood(i + 1);
      if (i >= res) flood(i - res);
      if (i < n - res) flood(i + res);
    }
    const one = THREE.DataUtils.toHalfFloat(1);
    for (let i = 0; i < n; i++) {
      waterData[i * 4] = THREE.DataUtils.toHalfFloat(id[i] === 0 ? -1000 : level[i]);
      waterData[i * 4 + 1] = THREE.DataUtils.toHalfFloat(id[i]);
      waterData[i * 4 + 2] = reach[i] ? one : 0;
      waterData[i * 4 + 3] = one;
    }
  }
  const water = makeTexture(waterData, res, THREE.RGBAFormat, THREE.HalfFloatType, { nearest: true });
  water.name = 'WorldWater';

  return {
    size: world.size,
    res,
    invWorld: (res - 1) / (res * world.size),
    height, normal, albedo, cliff, surf, water, lamp,
    albedoLinear, cliffLinear: cliffLinearOut, lavaGlow, lampLinear, homeRegion,
    dispose(): void {
      height.dispose(); normal.dispose(); albedo.dispose(); cliff.dispose(); surf.dispose(); water.dispose(); lamp.dispose();
    },
  };
}

/** Bilinear lookup into a per-sample Float32Array with `stride` values per sample. */
export const sampleGrid = (
  grid: Float32Array, stride: number, channel: number, world: { size: number; res: number; cell: number }, x: number, z: number,
): number => {
  const max = world.res - 1;
  const fx = Math.min(max, Math.max(0, (x + world.size / 2) / world.cell));
  const fz = Math.min(max, Math.max(0, (z + world.size / 2) / world.cell));
  const ix = Math.min(Math.floor(fx), max - 1), iz = Math.min(Math.floor(fz), max - 1);
  const tx = fx - ix, tz = fz - iz;
  const i = (iz * world.res + ix) * stride + channel;
  const a = grid[i], b = grid[i + stride], c = grid[i + world.res * stride], d = grid[i + world.res * stride + stride];
  return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
};
