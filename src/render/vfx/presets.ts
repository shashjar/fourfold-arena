// Named particle presets. Tuned against the dusk demo scene (dev/vfx.html) with
// ACES tone mapping and bloom; intensities above ~2 bloom, above ~6 burn to white.
//
// Use them by name: vfx.burst('sparks', pos) / vfx.emitter('flameLick'), and
// adjust per call with overrides ({ scale, tint, dir, speed, ... }).

import { ELEMENT_COLORS as E } from '../shared';
import { resolveParticle, type ParticleDef, type ResolvedParticle } from './particles';

const UP = { x: 0, y: 1, z: 0 };
const HALF_PI = Math.PI / 2;

export const PARTICLE_PRESETS = {
  // ---------------------------------------------------------------- fire
  /** Glowing motes that drift up and meander. Garnish for anything hot. */
  embers: {
    shape: 'soft', count: 14, rate: 24, dir: UP, spread: 0.9, speed: [0.6, 2.6], life: [0.9, 2.1],
    size: [0.035, 0.075], sizeEnd: 0.4, drag: 0.9, gravity: -0.22, turbulence: 0.3, turbulenceFreq: 1.1, wind: 0.5,
    color: E.fire.core, colorMid: E.fire.body, colorEnd: E.fire.edge, colorMidAt: 0.3, intensity: 4, intensityEnd: 1.6,
    fadeIn: 0.02, fadeOut: 0.5, variance: 0.35,
  },
  /** Fast white-hot streaks that arc under gravity. Metal-on-stone, fire impacts. */
  sparks: {
    shape: 'spark', count: 18, rate: 40, spread: Math.PI, speed: [4, 11], life: [0.22, 0.6],
    size: [0.035, 0.06], stretch: 0.035, drag: 1.4, gravity: 1.3,
    color: E.fire.core, colorMid: E.fire.body, colorEnd: E.fire.edge, colorMidAt: 0.35, intensity: 5, intensityEnd: 2,
    fadeIn: 0.01, fadeOut: 0.4, variance: 0.3,
  },
  /** Rolling fire that billows outward and cools into dark smoke. The body of an explosion. */
  fireBurst: {
    shape: 'smoke', count: 14, rate: 30, spread: Math.PI, speed: [1.5, 4.5], life: [0.45, 0.85], jitter: 0.15,
    size: [0.55, 0.95], sizeEnd: 1.9, sizeCurve: 0.5, drag: 3.2, gravity: -0.3, spin: [0.4, 1.4],
    color: 0xffc468, colorMid: E.fire.body, colorEnd: 0x40100a, colorMidAt: 0.25, intensity: 1.5, intensityEnd: 0.45,
    opaque: 0.8, opaqueEnd: 1, fadeIn: 0.04, fadeOut: 0.45, variance: 0.2,
  },
  /** Upward tongues of flame that thin out as they rise. Emit continuously for a burning source. */
  flameLick: {
    shape: 'smoke', count: 8, rate: 36, dir: UP, spread: 0.3, speed: [1.1, 2.4], life: [0.32, 0.62], jitter: 0.08,
    size: [0.3, 0.52], sizeEnd: 0.3, sizeCurve: 1.4, drag: 1.0, gravity: -0.8, turbulence: 0.07, turbulenceFreq: 2.5,
    spin: [0.5, 2], color: 0xffd27a, colorMid: E.fire.body, colorEnd: E.fire.edge, colorMidAt: 0.3,
    intensity: 1.25, intensityEnd: 0.8, opaque: 0.45, opaqueEnd: 0.15, fadeIn: 0.08, fadeOut: 0.45, variance: 0.2,
  },
  /** Dark flecks with a glowing edge, thrown by fire and left smouldering on the ground. */
  cinders: {
    shape: 'shard', count: 10, dir: UP, spread: 1.1, speed: [3, 7.5], life: [1.2, 2.2],
    size: [0.04, 0.09], gravity: 1, bounce: 0.3, spin: [5, 12],
    color: E.fire.body, colorMid: E.fire.edge, colorEnd: 0x2a1410, colorMidAt: 0.35, intensity: 4.5, intensityEnd: 0.4,
    opaque: 0.3, opaqueEnd: 1, fadeIn: 0.01, fadeOut: 0.2,
  },
  /** Heavy molten blobs: glossy, glowing, splatting. */
  magma: {
    shape: 'droplet', count: 9, dir: UP, spread: 0.9, speed: [3, 7], life: [0.9, 1.5],
    size: [0.09, 0.18], sizeEnd: 0.5, gravity: 1.1, bounce: 0.12, stretch: 0.02,
    color: E.fire.core, colorMid: E.fire.body, colorEnd: E.fire.edge, colorMidAt: 0.3, intensity: 6, intensityEnd: 1.2,
    opaque: 0.2, opaqueEnd: 0.7, fadeIn: 0.01, fadeOut: 0.25,
  },

  // ---------------------------------------------------------------- smoke
  /** Light grey smoke: lit by the sun, carried by the wind. */
  smokePuff: {
    shape: 'smoke', count: 6, rate: 10, dir: UP, spread: 0.7, speed: [0.4, 1.3], life: [1.4, 2.4], jitter: 0.12,
    size: [0.5, 0.9], sizeEnd: 2.4, sizeCurve: 0.6, drag: 1.6, gravity: -0.13, wind: 0.6, spin: [0.15, 0.6],
    color: 0x9a948f, colorEnd: 0x6f6a68, alpha: 0.6, opaque: 1, lit: 1, fadeIn: 0.1, fadeOut: 0.6,
  },
  /** Thick sooty smoke for fire aftermath. */
  smokeDark: {
    shape: 'smoke', count: 7, rate: 10, dir: UP, spread: 0.8, speed: [0.6, 1.8], life: [1.7, 3.0], jitter: 0.2,
    size: [0.6, 1.1], sizeEnd: 2.7, sizeCurve: 0.55, drag: 1.4, gravity: -0.2, wind: 0.6, spin: [0.15, 0.5],
    color: 0x5a5250, colorEnd: 0x46424a, alpha: 0.75, opaque: 1, lit: 1, fadeIn: 0.1, fadeOut: 0.55,
  },
  /** Flecks of ash fluttering down on the wind. */
  ash: {
    shape: 'shard', count: 12, rate: 8, spread: Math.PI, speed: [0.3, 1.4], life: [2.2, 4], jitter: 0.5,
    size: [0.025, 0.055], drag: 2.2, gravity: 0.1, turbulence: 0.5, turbulenceFreq: 0.6, wind: 0.8, spin: [2, 5],
    color: 0x6a625e, colorEnd: 0x3c3836, opaque: 1, lit: 1, fadeIn: 0.05, fadeOut: 0.3,
  },

  // ---------------------------------------------------------------- earth
  /** A soft tan puff kicked up from the ground. */
  dust: {
    shape: 'smoke', count: 7, rate: 12, dir: UP, spread: 1.1, speed: [0.5, 1.9], life: [1.0, 1.8], jitter: 0.15,
    size: [0.4, 0.8], sizeEnd: 2.2, sizeCurve: 0.55, drag: 2.6, gravity: -0.03, wind: 0.5, spin: [0.2, 0.7],
    color: E.earth.dust, colorEnd: 0x9c8468, alpha: 0.55, opaque: 1, lit: 1, fadeIn: 0.06, fadeOut: 0.6,
  },
  /** A ring of dust rolling outward along the ground. Landings, stomps, heavy impacts. */
  dustRing: {
    shape: 'smoke', count: 20, dir: UP, spread: HALF_PI + 0.08, spreadInner: HALF_PI - 0.02, offset: [0.25, 0.5],
    speed: [3.2, 5.2], life: [0.8, 1.35], size: [0.5, 0.9], sizeEnd: 2.1, sizeCurve: 0.5, drag: 3.4, gravity: -0.04,
    wind: 0.3, spin: [0.2, 0.8], color: E.earth.dust, colorEnd: 0x9c8468, alpha: 0.5, opaque: 1, lit: 1,
    fadeIn: 0.05, fadeOut: 0.6,
  },
  /** A fast, low, thin dust front that races ahead of a shockwave. */
  shockDust: {
    shape: 'smoke', count: 26, dir: UP, spread: HALF_PI + 0.03, spreadInner: HALF_PI - 0.02, offset: [0.4, 0.8],
    speed: [9, 13], life: [0.45, 0.8], size: [0.3, 0.55], sizeEnd: 2.3, sizeCurve: 0.5, drag: 5.5,
    spin: [0.3, 1], color: E.earth.dust, colorEnd: 0xa89478, alpha: 0.4, opaque: 1, lit: 1, fadeIn: 0.04, fadeOut: 0.65,
  },
  /** Small stones that fly up, bounce and settle. */
  pebbles: {
    shape: 'shard', count: 14, dir: UP, spread: 0.95, speed: [3, 7], life: [1.3, 2.1],
    size: [0.045, 0.1], gravity: 1, bounce: 0.42, spin: [6, 14],
    color: E.earth.body, colorEnd: E.earth.edge, opaque: 1, lit: 1, fadeIn: 0.01, fadeOut: 0.15, variance: 0.3,
  },
  /** Larger rock fragments (sprite version; see Vfx.debris for the 3D chunks). */
  debris: {
    shape: 'shard', count: 8, dir: UP, spread: 0.85, speed: [4, 9], life: [1.6, 2.6],
    size: [0.12, 0.26], gravity: 1, bounce: 0.34, spin: [3, 9],
    color: E.earth.body, colorEnd: E.earth.edge, opaque: 1, lit: 1, fadeIn: 0.01, fadeOut: 0.15, variance: 0.3,
  },
  /** A fan of fine grains. */
  sandSpray: {
    shape: 'spark', count: 40, rate: 80, dir: UP, spread: 0.5, speed: [3.5, 9], life: [0.4, 0.85],
    size: [0.03, 0.05], stretch: 0.02, drag: 0.9, gravity: 1.1,
    color: 0xe0c08c, colorEnd: E.earth.dust, alpha: 0.9, opaque: 1, lit: 1, fadeIn: 0.01, fadeOut: 0.3, variance: 0.3,
  },

  // ---------------------------------------------------------------- water
  /** Heavy glossy drops thrown up and out; they stretch as they fly. */
  splash: {
    shape: 'droplet', count: 26, rate: 50, dir: UP, spread: 0.75, speed: [3, 8], life: [0.6, 1.05],
    size: [0.09, 0.2], sizeEnd: 0.55, stretch: 0.03, drag: 0.35, gravity: 1.15,
    color: 0x8fd8ee, colorMid: E.water.body, colorEnd: E.water.body, colorMidAt: 0.5, intensity: 0.95,
    alpha: 0.95, opaque: 0.8, fadeIn: 0.01, fadeOut: 0.25, variance: 0.2,
  },
  /** Fine spray in every direction. */
  droplets: {
    shape: 'droplet', count: 18, rate: 40, spread: Math.PI, speed: [1.5, 5], life: [0.45, 0.9],
    size: [0.04, 0.085], sizeEnd: 0.6, stretch: 0.02, drag: 0.6, gravity: 1,
    color: 0xa8e2f2, colorEnd: E.water.body, intensity: 0.95, alpha: 0.9, opaque: 0.75, fadeIn: 0.01, fadeOut: 0.3,
  },
  /** Pale water mist that hangs and drifts. */
  mist: {
    shape: 'smoke', count: 6, rate: 10, spread: Math.PI, speed: [0.5, 1.6], life: [1.0, 1.9], jitter: 0.2,
    size: [0.6, 1.1], sizeEnd: 2.0, sizeCurve: 0.6, drag: 2.2, gravity: -0.02, wind: 0.6, spin: [0.1, 0.5],
    color: 0xcdeaf4, colorEnd: 0xa8d8e8, alpha: 0.3, opaque: 0.8, lit: 0.7, fadeIn: 0.12, fadeOut: 0.6,
  },
  /** Flat rings spreading on a surface. */
  ripple: {
    shape: 'ring', count: 2, orient: 'ground', speed: 0, life: [0.7, 1.1], delay: [0, 0.18],
    size: [0.35, 0.5], sizeEnd: 7, sizeCurve: 0.6, rotation: 0,
    color: E.water.foam, colorEnd: E.water.core, intensity: 0.85, alpha: 0.55, opaque: 0.6, fadeIn: 0.05, fadeOut: 0.7,
  },
  /** Bubbles that wobble upward. */
  bubbles: {
    shape: 'ring', count: 10, rate: 16, dir: UP, spread: 0.6, speed: [0.3, 1], life: [0.8, 1.6], jitter: 0.2,
    size: [0.05, 0.12], sizeEnd: 1.3, drag: 2, gravity: -0.4, turbulence: 0.12, turbulenceFreq: 2,
    color: E.water.core, intensity: 1.4, alpha: 0.85, opaque: 0.25, fadeIn: 0.1, fadeOut: 0.15, rotation: 0,
  },
  /** Big, slow, low-alpha white puffs. Use few. */
  steam: {
    shape: 'smoke', count: 6, rate: 8, dir: UP, spread: 0.6, speed: [0.6, 1.6], life: [1.6, 2.7], jitter: 0.2,
    size: [0.7, 1.2], sizeEnd: 2.6, sizeCurve: 0.55, drag: 1.2, gravity: -0.3, wind: 0.5, spin: [0.1, 0.4],
    color: E.steam.core, colorEnd: E.steam.body, alpha: 0.42, opaque: 0.75, lit: 0.9, fadeIn: 0.12, fadeOut: 0.6,
  },

  // ---------------------------------------------------------------- ice
  /** Six-armed flakes drifting down on the wind. */
  snow: {
    shape: 'flake', count: 16, rate: 20, spread: Math.PI, speed: [0.2, 1.2], life: [2, 3.5], jitter: 0.6,
    size: [0.05, 0.09], drag: 2.5, gravity: 0.12, turbulence: 0.4, turbulenceFreq: 0.7, wind: 0.9, spin: [0.8, 2],
    color: E.ice.core, intensity: 1.4, alpha: 0.95, opaque: 0.35, fadeIn: 0.08, fadeOut: 0.25,
  },
  /** Angular splinters of ice that skitter along the ground. */
  iceShards: {
    shape: 'shard', count: 14, dir: UP, spread: 1.05, speed: [4, 9], life: [1.0, 1.8],
    size: [0.08, 0.2], gravity: 1, bounce: 0.3, spin: [5, 12],
    color: E.ice.frost, colorEnd: E.ice.body, intensity: 1.0, intensityEnd: 0.85, opaque: 0.85, lit: 0.5,
    fadeIn: 0.01, fadeOut: 0.2, variance: 0.25,
  },
  /** Cold breath: pale mist that sinks and spreads. */
  frostPuff: {
    shape: 'smoke', count: 8, rate: 12, spread: Math.PI, speed: [1, 2.6], life: [0.9, 1.5], jitter: 0.15,
    size: [0.5, 0.9], sizeEnd: 2.0, sizeCurve: 0.55, drag: 3, gravity: 0.04, wind: 0.3, spin: [0.2, 0.6],
    color: E.ice.frost, colorEnd: E.ice.body, alpha: 0.42, opaque: 0.55, lit: 0.7, fadeIn: 0.08, fadeOut: 0.6,
  },
  /** Twinkling glints on ice and metal. */
  glints: {
    shape: 'star', count: 6, rate: 10, spread: Math.PI, speed: [0, 0.5], life: [0.25, 0.6], jitter: 0.4,
    size: [0.12, 0.26], sizeEnd: 0.5, rotation: [0, 0.6], color: E.ice.core, intensity: 3, fadeIn: 0.2, fadeOut: 0.5,
  },

  // ---------------------------------------------------------------- air
  /** A thin white streak carried on the air. */
  airWisp: {
    shape: 'spark', count: 10, rate: 30, spread: 0.25, speed: [6, 12], life: [0.3, 0.55],
    size: [0.045, 0.08], stretch: 0.09, drag: 2.4, turbulence: 0.12, turbulenceFreq: 2,
    color: E.air.core, colorEnd: E.air.edge, intensity: 1.8, alpha: 0.75, fadeIn: 0.1, fadeOut: 0.5,
  },
  /** Radial streaks: a gust released from a point. */
  airBurst: {
    shape: 'spark', count: 26, spread: Math.PI, offset: [0.1, 0.4], speed: [9, 16], life: [0.22, 0.42],
    size: [0.045, 0.075], stretch: 0.07, drag: 4.2,
    color: E.air.core, colorEnd: E.air.edge, intensity: 2.2, alpha: 0.85, fadeIn: 0.05, fadeOut: 0.55,
  },
  /** A quick translucent puff of displaced air. */
  airPuff: {
    shape: 'smoke', count: 8, spread: Math.PI, speed: [2, 4.5], life: [0.45, 0.85],
    size: [0.5, 0.9], sizeEnd: 2.3, sizeCurve: 0.5, drag: 4, spin: [0.4, 1.2],
    color: E.air.body, colorEnd: E.air.edge, alpha: 0.24, opaque: 0.5, lit: 0.5, fadeIn: 0.05, fadeOut: 0.7,
  },
  /** Leaves snatched up and tumbled by the wind. */
  leaves: {
    shape: 'leaf', count: 8, rate: 8, dir: UP, spread: 1.2, speed: [2, 5], life: [1.8, 3], jitter: 0.3,
    size: [0.1, 0.17], drag: 1.8, gravity: 0.22, turbulence: 0.6, turbulenceFreq: 0.8, wind: 1, spin: [2, 5],
    color: 0x86a850, colorEnd: 0xb89a40, opaque: 1, lit: 1, fadeIn: 0.03, fadeOut: 0.2, variance: 0.35,
  },

  // ---------------------------------------------------------------- lightning
  /** Violent, jittering white-violet sparks. */
  lightningSparks: {
    shape: 'spark', count: 20, spread: Math.PI, speed: [6, 16], life: [0.14, 0.42],
    size: [0.03, 0.055], stretch: 0.03, drag: 2.2, gravity: 0.8, turbulence: 0.1, turbulenceFreq: 6,
    color: E.lightning.core, colorMid: E.lightning.body, colorEnd: E.lightning.edge, colorMidAt: 0.3,
    intensity: 6, intensityEnd: 2.5, fadeIn: 0.01, fadeOut: 0.35, variance: 0.4,
  },
  /** Charged motes hanging in the air after a strike. */
  ions: {
    shape: 'star', count: 8, spread: Math.PI, speed: [0.3, 1.5], life: [0.35, 0.9], jitter: 0.5,
    size: [0.1, 0.22], sizeEnd: 0.4, drag: 2, turbulence: 0.2, turbulenceFreq: 4, rotation: [0, 0.8],
    color: E.lightning.core, colorEnd: E.lightning.body, intensity: 3, intensityEnd: 1.6, fadeIn: 0.1, fadeOut: 0.5,
  },

  // ---------------------------------------------------------------- generic
  /** Slow floating motes of light. Tint with overrides. */
  glowMotes: {
    shape: 'soft', count: 10, rate: 12, spread: Math.PI, speed: [0.2, 0.9], life: [1, 2], jitter: 0.4,
    size: [0.05, 0.1], sizeEnd: 0.3, drag: 1, gravity: -0.03, turbulence: 0.3, turbulenceFreq: 0.9,
    color: E.neutral.core, colorEnd: E.neutral.edge, intensity: 4, intensityEnd: 1.5, fadeIn: 0.15, fadeOut: 0.5,
  },
  /** Rising green-gold glints: restoration. */
  healMotes: {
    shape: 'star', count: 12, rate: 14, dir: UP, spread: 0.5, speed: [0.4, 1.2], life: [1, 1.8], jitter: { x: 0.45, y: 0.5, z: 0.45 },
    size: [0.1, 0.2], sizeEnd: 0.4, drag: 0.6, gravity: -0.12, turbulence: 0.15, rotation: [0, 0.5],
    color: 0xf2ffd8, colorEnd: 0x7dff9a, intensity: 4, intensityEnd: 2, fadeIn: 0.15, fadeOut: 0.5,
  },
  /** Motes that rush inward to a point: wind-ups and charges. Scale sets the gather radius. */
  chargeMotes: {
    shape: 'spark', count: 16, rate: 40, spread: Math.PI, offset: [1.2, 1.8], speed: [-4.6, -3.4], life: [0.3, 0.42],
    size: [0.04, 0.07], stretch: 0.05, color: E.neutral.core, colorEnd: E.neutral.body, intensity: 4, intensityEnd: 7,
    fadeIn: 0.3, fadeOut: 0.15,
  },
  /** One or two frames of white: the impact frame. Scale it to the hit. */
  impactFlash: {
    shape: 'soft', count: 1, speed: 0, life: 0.1, size: 1.6, sizeEnd: 1.5, sizeCurve: 0.4,
    color: E.neutral.core, intensity: 3.2, variance: 0, fadeIn: 0.01, fadeOut: 0.75,
  },
  /** A four-point glint that snaps in and out. */
  flashStar: {
    shape: 'star', count: 1, speed: 0, life: 0.16, size: 2.4, sizeEnd: 1.5, sizeCurve: 0.5, rotation: [0.2, 0.6],
    color: E.neutral.core, intensity: 3.2, variance: 0, fadeIn: 0.05, fadeOut: 0.7,
  },
  /** A camera-facing ring pulse for small hits. */
  shockRing: {
    shape: 'ring', count: 1, speed: 0, life: 0.28, size: 0.4, sizeEnd: 9, sizeCurve: 0.5, rotation: 0,
    color: E.neutral.core, intensity: 1.6, intensityEnd: 0.8, alpha: 0.7, variance: 0, fadeIn: 0.02, fadeOut: 0.7,
  },
  /** Short neutral streaks for a generic hit. */
  hitSparks: {
    shape: 'spark', count: 12, spread: 1.2, speed: [4, 10], life: [0.18, 0.4],
    size: [0.035, 0.06], stretch: 0.035, drag: 2, gravity: 0.6,
    color: E.neutral.core, colorEnd: E.neutral.edge, intensity: 4.5, intensityEnd: 1.8, fadeIn: 0.01, fadeOut: 0.4,
  },
} as const satisfies Record<string, ParticleDef>;

export type ParticlePreset = keyof typeof PARTICLE_PRESETS;
export const PARTICLE_PRESET_NAMES = Object.keys(PARTICLE_PRESETS) as ParticlePreset[];

const compiled = new Map<string, ResolvedParticle>();
for (const name of PARTICLE_PRESET_NAMES) compiled.set(name, resolveParticle(PARTICLE_PRESETS[name]));

/** Precompiled preset lookup (internal). */
export const getCompiledPreset = (name: ParticlePreset): ResolvedParticle => {
  const p = compiled.get(name);
  if (!p) throw new Error(`Unknown particle preset "${String(name)}"`);
  return p;
};

/** Compile-and-cache for ad-hoc defs passed to burst()/emitter(), keyed by object identity. */
const adHoc = new WeakMap<object, ResolvedParticle>();
export const getCompiledDef = (def: ParticleDef): ResolvedParticle => {
  let p = adHoc.get(def);
  if (!p) { p = resolveParticle(def); adHoc.set(def, p); }
  return p;
};
