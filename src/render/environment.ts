// Environment: time of day, weather, the sun (or moon) light and its shadow
// frustum, and the sky dome. Every frame it writes the shared uniforms that all
// shaders read, so the whole world shifts together.
//
// Time of day: 0 midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset. The sun rises in
// the east (+X), arcs through the southern sky (+Z) and sets in the west (−X).

import * as THREE from 'three';
import type { Quality } from '../core/settings';
import { sharedUniforms } from './shared';
import { getNoiseTexture } from './noise';
import { SkyDome } from './sky';
import { WeatherFx } from './weatherfx';
import { QUALITY } from './renderer';

// ---------------------------------------------------------------------------
// Weather
// ---------------------------------------------------------------------------

/** What the weather looks like. All values 0–1 except `windDir` (radians, direction the wind blows TOWARD in the XZ plane; 0 = +X). */
export interface WeatherVisual {
  cloudCover: number;
  fog: number;
  rain: number;
  wind: number;
  windDir: number;
  /** Dims sky, sun and ambient (storm light). */
  darkness: number;
  ash: number;
  snow: number;
  /** Optional: bleached sky, warm haze, harder sun. */
  heat?: number;
  /** Optional: drains the palette toward a still, sickly green-violet. */
  eerie?: number;
}

export type WeatherPresetName = 'clear' | 'overcast' | 'downpour' | 'gale' | 'heatwave' | 'fog' | 'thunderhead' | 'hush';

export const WEATHER_PRESETS: Record<WeatherPresetName, WeatherVisual> = {
  clear: { cloudCover: 0.32, fog: 0.04, rain: 0, wind: 0.25, windDir: 0.6, darkness: 0, ash: 0, snow: 0 },
  overcast: { cloudCover: 0.86, fog: 0.2, rain: 0, wind: 0.35, windDir: 0.9, darkness: 0.14, ash: 0, snow: 0 },
  downpour: { cloudCover: 0.96, fog: 0.42, rain: 1, wind: 0.5, windDir: 1.2, darkness: 0.34, ash: 0, snow: 0 },
  gale: { cloudCover: 0.58, fog: 0.1, rain: 0.12, wind: 1, windDir: 2.4, darkness: 0.08, ash: 0, snow: 0 },
  heatwave: { cloudCover: 0.07, fog: 0.26, rain: 0, wind: 0.07, windDir: 0.2, darkness: 0, ash: 0, snow: 0, heat: 1 },
  fog: { cloudCover: 0.5, fog: 1, rain: 0, wind: 0.05, windDir: 0, darkness: 0.04, ash: 0, snow: 0 },
  thunderhead: { cloudCover: 1, fog: 0.3, rain: 0.7, wind: 0.8, windDir: 1.9, darkness: 0.74, ash: 0, snow: 0 },
  hush: { cloudCover: 0.7, fog: 0.3, rain: 0, wind: 0, windDir: 0, darkness: 0.45, ash: 0.22, snow: 0, eerie: 1 },
};

interface WeatherState {
  cloudCover: number;
  fog: number;
  rain: number;
  wind: number;
  windDir: number;
  darkness: number;
  ash: number;
  snow: number;
  heat: number;
  eerie: number;
}
const WEATHER_KEYS = ['cloudCover', 'fog', 'rain', 'wind', 'darkness', 'ash', 'snow', 'heat', 'eerie'] as const;

const copyWeather = (to: WeatherState, from: WeatherVisual): void => {
  to.cloudCover = clamp01(from.cloudCover);
  to.fog = clamp01(from.fog);
  to.rain = clamp01(from.rain);
  to.wind = clamp01(from.wind);
  to.windDir = from.windDir;
  to.darkness = clamp01(from.darkness);
  to.ash = clamp01(from.ash);
  to.snow = clamp01(from.snow);
  to.heat = clamp01(from.heat ?? 0);
  to.eerie = clamp01(from.eerie ?? 0);
};
const newWeather = (from: WeatherVisual): WeatherState => {
  const w: WeatherState = { cloudCover: 0, fog: 0, rain: 0, wind: 0, windDir: 0, darkness: 0, ash: 0, snow: 0, heat: 0, eerie: 0 };
  copyWeather(w, from);
  return w;
};

// ---------------------------------------------------------------------------
// Time-of-day palette, keyed on sun elevation
// ---------------------------------------------------------------------------

interface SkyKey {
  /** Sun elevation in degrees at which this key applies. */
  elev: number;
  zenith: THREE.Color;
  horizon: THREE.Color;
  /** Direct light colour and intensity. */
  sun: THREE.Color;
  sunI: number;
  /** Light on up-facing surfaces in shadow (the "shadow tint"), and its gain. */
  shadow: THREE.Color;
  shadowGain: number;
  /** Ambient light from above. */
  ambient: THREE.Color;
  ambientI: number;
  /** Glow around the sun and along the horizon beneath it. */
  glow: THREE.Color;
  glowI: number;
  /** Horizon colour looking away from the sun. */
  horizonFar: THREE.Color;
  cloudLit: THREE.Color;
  cloudShade: THREE.Color;
  /** HDR sun disc. */
  disc: THREE.Color;
  discI: number;
  /** Multiplier on the base fog density. */
  fog: number;
  stars: number;
}

const key = (
  elev: number,
  zenith: number,
  horizon: number,
  sun: number,
  sunI: number,
  shadow: number,
  shadowGain: number,
  ambient: number,
  ambientI: number,
  glow: number,
  glowI: number,
  horizonFar: number,
  cloudLit: number,
  cloudShade: number,
  disc: number,
  discI: number,
  fog: number,
  stars: number,
): SkyKey => ({
  elev,
  zenith: new THREE.Color(zenith),
  horizon: new THREE.Color(horizon),
  sun: new THREE.Color(sun),
  sunI,
  shadow: new THREE.Color(shadow),
  shadowGain,
  ambient: new THREE.Color(ambient),
  ambientI,
  glow: new THREE.Color(glow),
  glowI,
  horizonFar: new THREE.Color(horizonFar),
  cloudLit: new THREE.Color(cloudLit),
  cloudShade: new THREE.Color(cloudShade),
  disc: new THREE.Color(disc),
  discI,
  fog,
  stars,
});

// Arguments: elevation, zenith, horizon, sun, sunI, shadow, shadowGain, ambient, ambientI,
// glow, glowI, horizonFar, cloudLit, cloudShade, disc, discI, fog, stars.
// prettier-ignore
const NIGHT = key(-16, 0x070b1e, 0x1b2a4a, 0x9db8ff, 0.5, 0x141c3c, 4.2, 0x4a66b8, 0.85, 0x9db8ff, 0, 0x1b2a4a, 0x6a7fb0, 0x18244c, 0xffffff, 0, 1.25, 1);
// prettier-ignore
const NOON = key(36, 0x2e7fd0, 0xbfe3f2, 0xfff4e0, 1.5, 0x5a6fa8, 1.45, 0xa9c8ee, 0.44, 0xfff1d6, 0.3, 0xbfe3f2, 0xffffff, 0x8fa8cc, 0xfff6e4, 15, 1, 0);

/** Evening: noon → golden hour → sunset → dusk → night. Ascending elevation. */
// prettier-ignore
const KEYS_PM: SkyKey[] = [
  NIGHT,
  key(-5, 0x1c2452, 0xc0507a, 0xff6a5a, 0.5, 0x2e2a5c, 3.0, 0x5a74c8, 0.95, 0xff6444, 0.6, 0x3c4488, 0xf58a70, 0x3a3674, 0xff5a3a, 5, 1.5, 0.3),
  key(1.5, 0x2b3c84, 0xf07e5c, 0xff7c4e, 1.1, 0x45357a, 3.0, 0x7884cc, 0.78, 0xff6a3c, 0.9, 0x7c7cb8, 0xffa078, 0x54447c, 0xff5628, 6, 1.4, 0),
  key(11, 0x3b5fa8, 0xffb067, 0xff9a4a, 1.6, 0x5b3f78, 2.2, 0x9c94c8, 0.54, 0xff9a4a, 0.7, 0xbcb2d2, 0xffcc98, 0x7a6090, 0xffa050, 11, 1.25, 0),
  NOON,
];

/** Morning: night → first light → dawn → morning → noon. Ascending elevation. */
// prettier-ignore
const KEYS_AM: SkyKey[] = [
  NIGHT,
  key(-6, 0x18244f, 0x8a6a9a, 0xffb0a0, 0.4, 0x2a2c5a, 3.0, 0x5a74c0, 0.9, 0xe07878, 0.5, 0x343c78, 0xd0909c, 0x30325e, 0xff8060, 4, 1.9, 0.3),
  key(0.5, 0x2a3f6e, 0xf4a27a, 0xffc9a0, 1.0, 0x4a4470, 3.8, 0x8090cc, 0.78, 0xff9a70, 0.85, 0x8e90c0, 0xffc8a8, 0x5e5888, 0xff7a44, 7, 2.0, 0),
  key(13, 0x3470be, 0xf2d6b8, 0xffe2bc, 1.5, 0x556298, 1.8, 0x9cb0d8, 0.46, 0xffd8a8, 0.45, 0xc6d6e8, 0xfff0dc, 0x8494b8, 0xffd9a0, 13, 1.4, 0),
  NOON,
];

interface Palette {
  zenith: THREE.Color;
  horizon: THREE.Color;
  sun: THREE.Color;
  sunI: number;
  shadow: THREE.Color;
  shadowGain: number;
  ambient: THREE.Color;
  ambientI: number;
  glow: THREE.Color;
  glowI: number;
  horizonFar: THREE.Color;
  cloudLit: THREE.Color;
  cloudShade: THREE.Color;
  disc: THREE.Color;
  discI: number;
  fog: number;
  stars: number;
}

const newPalette = (): Palette => ({
  zenith: new THREE.Color(),
  horizon: new THREE.Color(),
  sun: new THREE.Color(),
  sunI: 1,
  shadow: new THREE.Color(),
  shadowGain: 1,
  ambient: new THREE.Color(),
  ambientI: 1,
  glow: new THREE.Color(),
  glowI: 0,
  horizonFar: new THREE.Color(),
  cloudLit: new THREE.Color(),
  cloudShade: new THREE.Color(),
  disc: new THREE.Color(),
  discI: 0,
  fog: 1,
  stars: 0,
});

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const luminance = (c: THREE.Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/** Interpolate the palette for a sun elevation, in linear space. */
const samplePalette = (keys: SkyKey[], elev: number, out: Palette): void => {
  let i = 0;
  while (i < keys.length - 2 && elev > keys[i + 1].elev) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const t = smoothstep(a.elev, b.elev, elev);
  out.zenith.lerpColors(a.zenith, b.zenith, t);
  out.horizon.lerpColors(a.horizon, b.horizon, t);
  out.sun.lerpColors(a.sun, b.sun, t);
  out.shadow.lerpColors(a.shadow, b.shadow, t);
  out.ambient.lerpColors(a.ambient, b.ambient, t);
  out.glow.lerpColors(a.glow, b.glow, t);
  out.horizonFar.lerpColors(a.horizonFar, b.horizonFar, t);
  out.cloudLit.lerpColors(a.cloudLit, b.cloudLit, t);
  out.cloudShade.lerpColors(a.cloudShade, b.cloudShade, t);
  out.disc.lerpColors(a.disc, b.disc, t);
  out.sunI = lerp(a.sunI, b.sunI, t);
  out.shadowGain = lerp(a.shadowGain, b.shadowGain, t);
  out.ambientI = lerp(a.ambientI, b.ambientI, t);
  out.glowI = lerp(a.glowI, b.glowI, t);
  out.discI = lerp(a.discI, b.discI, t);
  out.fog = lerp(a.fog, b.fog, t);
  out.stars = lerp(a.stars, b.stars, t);
};

// Cloud cover (0–1) to the noise level above which there is cloud. Measured from
// the shared noise field so that cover reads as the fraction of sky that is cloud:
// 0 none, 0.3 scattered, 0.6 broken, 0.85 nearly solid, 1 solid.
const COVER_KNOTS = [0, 0.12, 0.3, 0.45, 0.6, 0.75, 0.86, 0.94, 1];
const THRESHOLD_KNOTS = [0.9, 0.66, 0.56, 0.515, 0.475, 0.425, 0.365, 0.27, 0.02];
const cloudThreshold = (cover: number): number => {
  const c = clamp01(cover);
  let i = 0;
  while (i < COVER_KNOTS.length - 2 && c > COVER_KNOTS[i + 1]) i++;
  const t = (c - COVER_KNOTS[i]) / (COVER_KNOTS[i + 1] - COVER_KNOTS[i]);
  return lerp(THRESHOLD_KNOTS[i], THRESHOLD_KNOTS[i + 1], t);
};

/** Pull a colour toward a tinted grey of its own brightness. */
const tintToward = (c: THREE.Color, r: number, g: number, b: number, amount: number): void => {
  const l = luminance(c);
  c.r = lerp(c.r, l * r, amount);
  c.g = lerp(c.g, l * g, amount);
  c.b = lerp(c.b, l * b, amount);
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEG = Math.PI / 180;
/** Tilt of the sun's arc toward the south: the noon sun stands at 90° − this. */
const SUN_TILT = 34 * DEG;
const MOON_TILT = 24 * DEG;
/** The moon trails the point opposite the sun, so it is already up at dusk and lingers at dawn. */
const MOON_LAG = 0.3;
const MOON_COLOR = new THREE.Color(0x9db8ff);
const MOON_LIGHT = 0.52;
/** Direct light hands over from sun to moon at this sun elevation (degrees); both are at zero there. */
const HANDOVER = -5;
const ZENITH_DAY_GAIN = 0.62;
/** How far the shadow side is pushed from plain ambient toward the palette's shadow colour. */
const SHADOW_TINT_STRENGTH = 0.8;
const BASE_FOG_DENSITY = 0.0017;
const BASE_FOG_FALLOFF = 0.012;
/** Must match CLOUD_UV_SCALE in GLSL_CLOUDS. */
const CLOUD_UV_SCALE = 0.0006;
/** The shadow light direction advances in steps this size so shadow edges do not crawl. */
const SHADOW_ANGLE_STEP = 0.2 * DEG;
const SHADOW_LIGHT_DISTANCE = 170;

export class Environment {
  /** 0–1: 0 midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset. Set from outside (the server clock). */
  timeOfDay = 0.5;
  /** The one shadow-casting light: the sun by day, the moon by night. */
  readonly sun: THREE.DirectionalLight;
  /** Sky/ground fill for any non-stylized three.js material. Stylized materials read the shared uniforms instead. */
  readonly ambient: THREE.HemisphereLight;
  readonly sky: SkyDome;
  readonly weatherFx: WeatherFx;
  /** Sun elevation in degrees (negative at night). Updated by `update()`. */
  sunElevation = 55;
  /** The weather as currently blended. Read-only. */
  readonly weather: Readonly<WeatherVisual>;

  private readonly scene: THREE.Scene;
  private quality: Quality;
  private time = 0;

  private readonly current: WeatherState;
  private readonly from: WeatherState;
  private readonly target: WeatherState;
  private blendTime = 0;
  private blendDuration = 0;
  private wetness = 0;
  private flashValue = 0;
  private flashEcho = 0;
  private flashEchoDelay = 0;
  private gustPhase = 0;

  private readonly pal = newPalette();
  private readonly sunDir = new THREE.Vector3();
  private readonly moonDir = new THREE.Vector3();
  private readonly lightDir = new THREE.Vector3();
  private readonly shadowDir = new THREE.Vector3(0, 1, 0);
  private readonly tmpColor = new THREE.Color();
  private readonly tmpColor2 = new THREE.Color();
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly v3 = new THREE.Vector3();
  private readonly center = new THREE.Vector3();
  private readonly starEuler = new THREE.Euler();
  private readonly starMat4 = new THREE.Matrix4();

  constructor(scene: THREE.Scene, quality: Quality = 'medium') {
    this.scene = scene;
    this.quality = quality;
    getNoiseTexture();

    this.current = newWeather(WEATHER_PRESETS.clear);
    this.from = newWeather(WEATHER_PRESETS.clear);
    this.target = newWeather(WEATHER_PRESETS.clear);
    this.weather = this.current;

    this.sky = new SkyDome();
    scene.add(this.sky.mesh);

    this.sun = new THREE.DirectionalLight(0xffffff, Math.PI);
    this.sun.name = 'Sun';
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.radius = 1.6;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = SHADOW_LIGHT_DISTANCE * 2;
    scene.add(this.sun, this.sun.target);

    this.ambient = new THREE.HemisphereLight(0xffffff, 0x554433, Math.PI);
    this.ambient.name = 'SkyFill';
    scene.add(this.ambient);

    const preset = QUALITY[quality];
    this.weatherFx = new WeatherFx(scene, { rainStreaks: preset.rainStreaks, motes: preset.motes });
    this.applyShadowQuality();
  }

  setQuality(quality: Quality): void {
    if (quality === this.quality) return;
    this.quality = quality;
    const preset = QUALITY[quality];
    this.weatherFx.setBudget({ rainStreaks: preset.rainStreaks, motes: preset.motes });
    this.applyShadowQuality();
  }

  /** Blend to a new weather over `blendSeconds` (0 = at once). */
  setWeather(w: WeatherVisual, blendSeconds = 8): void {
    copyWeather(this.target, w);
    if (blendSeconds <= 0) {
      copyWeather(this.current, this.target);
      this.blendDuration = 0;
      this.wetness = clamp01(this.target.rain * 1.6);
      return;
    }
    copyWeather(this.from, this.current);
    // Turn the wind the short way round.
    const d = this.target.windDir - this.from.windDir;
    this.target.windDir = this.from.windDir + Math.atan2(Math.sin(d), Math.cos(d));
    this.blendTime = 0;
    this.blendDuration = blendSeconds;
  }

  /** Lightning: lifts sky, fog and every lit surface for an instant. `intensity` 0–1. */
  flash(intensity = 1): void {
    const i = clamp01(intensity);
    this.flashValue = Math.max(this.flashValue, i);
    // A second, weaker stroke a moment later makes it read as lightning rather than a strobe.
    this.flashEcho = i * 0.6;
    this.flashEchoDelay = 0.09;
  }

  /**
   * Advance the environment and write every shared uniform.
   * `camera` is the world camera; `focus` is the point the sun shadow follows (the player).
   */
  update(dt: number, camera: THREE.Camera, focus: THREE.Vector3): void {
    dt = Math.min(Math.max(dt, 0), 0.25);
    this.time += dt;
    const su = sharedUniforms;
    const w = this.current;

    // ---- Weather blend ----
    if (this.blendDuration > 0) {
      this.blendTime += dt;
      const t = smoothstep(0, 1, this.blendTime / this.blendDuration);
      for (let i = 0; i < WEATHER_KEYS.length; i++) {
        const k = WEATHER_KEYS[i];
        w[k] = lerp(this.from[k], this.target[k], t);
      }
      w.windDir = lerp(this.from.windDir, this.target.windDir, t);
      if (this.blendTime >= this.blendDuration) this.blendDuration = 0;
    }
    // Ground takes a while to get wet and longer to dry.
    const wetTarget = clamp01(w.rain * 1.6);
    this.wetness += (wetTarget - this.wetness) * (1 - Math.exp(-dt / (wetTarget > this.wetness ? 6 : 40)));

    // ---- Lightning ----
    this.flashValue *= Math.exp(-dt * 11);
    if (this.flashEcho > 0) {
      this.flashEchoDelay -= dt;
      if (this.flashEchoDelay <= 0) {
        this.flashValue = Math.max(this.flashValue, this.flashEcho);
        this.flashEcho = 0;
      }
    }
    if (this.flashValue < 0.002) this.flashValue = 0;

    // ---- Wind and cloud drift ----
    const windX = Math.cos(w.windDir);
    const windZ = Math.sin(w.windDir);
    this.gustPhase = (this.gustPhase + dt * (0.35 + 1.5 * w.wind)) % 4096;
    su.uWind.value.set(windX, windZ, w.wind, this.gustPhase);
    const cloudSpeed = (3 + 30 * w.wind) * CLOUD_UV_SCALE * dt;
    const off = su.uCloudOffset.value;
    // The pattern slides with the wind; wrapping at whole tiles is seamless.
    off.x = (off.x - windX * cloudSpeed) % 64;
    off.y = (off.y - windZ * cloudSpeed) % 64;

    // ---- Sun and moon ----
    const a = (this.timeOfDay - 0.25) * Math.PI * 2;
    const sunDir = this.sunDir.set(Math.cos(a), Math.sin(a) * Math.cos(SUN_TILT), Math.sin(a) * Math.sin(SUN_TILT));
    const b = a + Math.PI - MOON_LAG;
    const moonDir = this.moonDir.set(Math.cos(b), Math.sin(b) * Math.cos(MOON_TILT), Math.sin(b) * Math.sin(MOON_TILT));
    const sunElev = Math.asin(clamp01(sunDir.y * 0.5 + 0.5) * 2 - 1) / DEG;
    const moonElev = Math.asin(clamp01(moonDir.y * 0.5 + 0.5) * 2 - 1) / DEG;
    this.sunElevation = sunElev;
    const tod = this.timeOfDay - Math.floor(this.timeOfDay);
    const pal = this.pal;
    samplePalette(tod < 0.5 ? KEYS_AM : KEYS_PM, sunElev, pal);

    const isSun = sunElev > HANDOVER;
    const dayFactor = smoothstep(-6, 8, sunElev);
    let lightI: number;
    const lightDir = this.lightDir;
    if (isSun) {
      lightI = pal.sunI * smoothstep(HANDOVER, 1, sunElev);
      // Below about 7° the light comes from the glowing horizon rather than the disc.
      lightDir.copy(sunDir);
      const minY = Math.sin(7 * DEG);
      if (lightDir.y < minY) lightDir.setY(minY).normalize();
    } else {
      lightI = MOON_LIGHT * smoothstep(HANDOVER, -11, sunElev) * smoothstep(-1, 7, moonElev);
      pal.sun.copy(MOON_COLOR);
      lightDir.copy(moonDir);
      const minY = Math.sin(14 * DEG);
      if (lightDir.y < minY) lightDir.setY(minY).normalize();
    }
    const moonUp = smoothstep(-2, 6, moonElev);
    const night = 1 - dayFactor;

    // ---- Weather on the palette ----
    const overcast = smoothstep(0.5, 0.95, w.cloudCover);
    // Weather greys the light by day; at night it must stay blue, and a storm can
    // only take so much from a sky that is already dark.
    const greying = 0.2 + 0.8 * dayFactor;
    const darkness = w.darkness * (0.45 + 0.55 * dayFactor);
    const dark = 1 - 0.74 * darkness;
    const skyDark = 1 - 0.8 * darkness;
    if (overcast > 0) {
      // A solid deck: grey-blue sky, the sun all but gone, soft even light from above.
      tintToward(pal.zenith, 0.72, 0.8, 0.94, overcast * 0.88 * greying);
      pal.zenith.multiplyScalar(lerp(1, 1.5 - 0.6 * dayFactor, overcast));
      tintToward(pal.horizon, 0.9, 0.95, 1.02, overcast * 0.8 * greying);
      tintToward(pal.horizonFar, 0.9, 0.95, 1.02, overcast * 0.8 * greying);
      tintToward(pal.ambient, 0.9, 0.96, 1.06, overcast * 0.7 * greying);
      tintToward(pal.shadow, 0.8, 0.9, 1.12, overcast * 0.5);
      pal.cloudLit.lerp(this.tmpColor.copy(pal.cloudShade).multiplyScalar(1.7), overcast * 0.8);
      tintToward(pal.cloudShade, 0.84, 0.9, 1.0, overcast * 0.7 * greying);
      lightI *= 1 - 0.9 * overcast;
      pal.ambientI *= 1 + overcast * (0.95 * dayFactor - 0.2);
      pal.shadowGain *= 1 + 0.35 * overcast;
      pal.glowI *= 1 - 0.85 * overcast;
      pal.discI *= (1 - overcast) * (1 - overcast);
    }
    if (w.darkness > 0) {
      // Storm light: colder and bluer as well as dimmer.
      tintToward(pal.ambient, 0.82, 0.92, 1.14, w.darkness * 0.6 * greying);
      tintToward(pal.cloudShade, 0.8, 0.86, 1.08, w.darkness * 0.6 * greying);
      tintToward(pal.zenith, 0.78, 0.84, 1.06, w.darkness * 0.5 * greying);
    }
    if (w.heat > 0) {
      const h = w.heat * dayFactor;
      pal.zenith.lerp(pal.horizon, 0.28 * h);
      pal.horizon.lerp(this.tmpColor.setRGB(1.0, 0.9, 0.72), 0.4 * h);
      pal.horizonFar.lerp(this.tmpColor, 0.3 * h);
      pal.sun.lerp(this.tmpColor.setRGB(1.0, 0.86, 0.62), 0.5 * h);
      pal.glow.lerp(this.tmpColor.setRGB(1.0, 0.8, 0.5), 0.5 * h);
      pal.glowI *= 1 + 1.2 * h;
      lightI *= 1 + 0.14 * h;
      tintToward(pal.ambient, 1.15, 1.0, 0.82, 0.35 * h);
    }
    if (w.ash > 0) {
      // Ashfall: a sepia sky, rust-coloured cloud and a sun gone red.
      tintToward(pal.zenith, 1.0, 0.78, 0.62, w.ash * 0.75);
      tintToward(pal.horizon, 1.12, 0.82, 0.58, w.ash * 0.7);
      tintToward(pal.horizonFar, 1.12, 0.82, 0.58, w.ash * 0.7);
      tintToward(pal.cloudLit, 1.08, 0.88, 0.7, w.ash * 0.7);
      tintToward(pal.cloudShade, 1.0, 0.76, 0.66, w.ash * 0.7);
      tintToward(pal.ambient, 1.1, 0.92, 0.8, w.ash * 0.55);
      pal.sun.lerp(this.tmpColor.setRGB(1.0, 0.42, 0.2), w.ash * 0.6 * dayFactor);
      pal.disc.lerp(this.tmpColor.setRGB(1.0, 0.3, 0.12), w.ash * 0.7);
      lightI *= 1 - 0.35 * w.ash;
    }
    if (w.snow > 0) {
      tintToward(pal.horizon, 0.97, 1.0, 1.05, w.snow * 0.5);
      tintToward(pal.horizonFar, 0.97, 1.0, 1.05, w.snow * 0.5);
      pal.ambientI *= 1 + 0.2 * w.snow;
    }
    if (w.eerie > 0) {
      // The hush: a dark jade sky over a pale, glowing rim of horizon, as if the
      // light came from the edge of the world instead of from above.
      const e = w.eerie;
      tintToward(pal.zenith, 0.42, 0.9, 0.8, e * 0.85);
      pal.zenith.multiplyScalar(1 - 0.35 * e);
      tintToward(pal.horizon, 0.7, 1.06, 0.86, e * 0.8);
      tintToward(pal.horizonFar, 0.7, 1.06, 0.86, e * 0.8);
      pal.horizon.multiplyScalar(1 + 0.9 * e);
      pal.horizonFar.multiplyScalar(1 + 0.9 * e);
      tintToward(pal.ambient, 0.66, 1.02, 0.9, e * 0.8);
      tintToward(pal.shadow, 0.85, 0.74, 1.3, e * 0.6);
      tintToward(pal.sun, 0.8, 1.04, 0.84, e * 0.8);
      tintToward(pal.cloudLit, 0.66, 1.04, 0.86, e * 0.8);
      tintToward(pal.cloudShade, 0.5, 0.86, 0.82, e * 0.8);
      pal.cloudLit.multiplyScalar(1 + 0.5 * e);
      lightI *= 1 - 0.8 * e;
      pal.stars *= 1 - 0.7 * e;
    }
    if (w.fog > 0) {
      // Thick air takes the colour of the light, swallows the gradient and scatters the sun.
      tintToward(pal.horizon, 0.96, 0.98, 1.02, w.fog * 0.55);
      pal.horizonFar.lerp(pal.horizon, w.fog * 0.7);
      pal.zenith.lerp(pal.horizon, w.fog * 0.62);
      pal.glowI *= 1 - 0.45 * w.fog;
      lightI *= 1 - 0.6 * w.fog;
      pal.ambientI *= 1 + 0.45 * w.fog * dayFactor;
      tintToward(pal.ambient, 0.97, 0.99, 1.03, w.fog * 0.6 * greying);
    }
    const rainDim = 1 - 0.14 * w.rain;
    // The palette is specified as it should look on screen. Exposure and the tone
    // curve lift mid-tones, so by day the upper sky is held down to stay a deep blue.
    pal.zenith.multiplyScalar(lerp(1, ZENITH_DAY_GAIN, dayFactor * (1 - 0.6 * overcast)));
    pal.zenith.multiplyScalar(skyDark * rainDim);
    pal.horizon.multiplyScalar(skyDark * rainDim);
    pal.horizonFar.multiplyScalar(skyDark * rainDim);
    pal.cloudLit.multiplyScalar(skyDark);
    pal.cloudShade.multiplyScalar(skyDark);
    pal.ambientI *= dark;
    pal.shadowGain *= dark;
    lightI *= dark;
    pal.glowI *= dark;

    // ---- Shared uniforms ----
    su.uTime.value = this.time;
    su.uSunDir.value.copy(lightDir);
    su.uSkySunDir.value.copy(sunDir);
    su.uMoonDir.value.copy(moonDir);
    su.uZenith.value.copy(pal.zenith);
    su.uHorizon.value.copy(pal.horizon);
    su.uSunColor.value.copy(pal.sun).multiplyScalar(lightI);
    const ambient = su.uAmbient.value.copy(pal.ambient).multiplyScalar(pal.ambientI);
    // The shadow tint is a multiplier on the ambient chosen so that an up-facing
    // surface in shadow lands on the palette's shadow colour. It relaxes to white
    // as the direct light fades, so the sun-to-moon handover cannot pop.
    const presence = clamp01(lightI / 0.3) * SHADOW_TINT_STRENGTH;
    const tint = su.uShadowTint.value;
    const g = pal.shadowGain;
    tint.setRGB(
      lerp(1, Math.min(3, Math.max(0.15, (pal.shadow.r * g) / Math.max(ambient.r, 1e-4))), presence),
      lerp(1, Math.min(3, Math.max(0.15, (pal.shadow.g * g) / Math.max(ambient.g, 1e-4))), presence),
      lerp(1, Math.min(3, Math.max(0.15, (pal.shadow.b * g) / Math.max(ambient.b, 1e-4))), presence),
    );
    // Light bounced off sunlit ground: warm, from below.
    su.uBounce.value.copy(su.uSunColor.value).multiply(this.tmpColor.setRGB(0.17, 0.135, 0.095)).add(this.tmpColor2.copy(ambient).multiplyScalar(0.5));
    su.uSunGlow.value.copy(pal.glow).multiplyScalar(pal.glowI * smoothstep(-14, -3, sunElev));
    su.uHorizonFar.value.copy(pal.horizonFar);
    su.uMoonGlow.value.copy(MOON_COLOR).multiplyScalar(0.3 * moonUp * night * (1 - overcast) * skyDark);
    su.uDayFactor.value = dayFactor;
    su.uFlash.value = this.flashValue;
    su.uRain.value = w.rain;
    su.uWetness.value = this.wetness;
    su.uCloudCover.value = w.cloudCover;
    su.uCloudThreshold.value = cloudThreshold(w.cloudCover);
    su.uCloudShadow.value = 0.78 * (1 - overcast) * clamp01(lightI * 3);
    const fogBoost = 1 + 4 * w.fog + 17 * w.fog * w.fog + 3.2 * w.rain + 2.5 * w.ash + 1.5 * w.snow + 0.6 * overcast;
    su.uFogDensity.value = BASE_FOG_DENSITY * pal.fog * fogBoost;
    su.uFogFalloff.value = lerp(BASE_FOG_FALLOFF, 0.0035, clamp01(w.fog + 0.4 * w.rain));
    su.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);

    // ---- Sky dome ----
    const sk = this.sky.uniforms;
    sk.uCloudLit.value.copy(pal.cloudLit);
    sk.uCloudShade.value.copy(pal.cloudShade);
    // High cloud catches the light a little after the low deck has lost it.
    sk.uCirrusColor.value.copy(pal.cloudLit).lerp(pal.horizon, 0.35).multiplyScalar(0.92);
    sk.uCirrus.value = (0.2 + 0.5 * w.cloudCover) * (1 - 0.6 * w.fog);
    sk.uSunDisc.value.copy(pal.disc).multiplyScalar(pal.discI * dark * (1 - 0.6 * w.fog) * (1 - 0.5 * w.ash));
    // The disc swells toward the horizon, as painters draw it.
    sk.uSunSize.value = (1.5 + 1.3 * (1 - smoothstep(0, 30, sunElev))) * DEG;
    sk.uMoonDisc.value.setRGB(0.95, 1.0, 1.18).multiplyScalar((0.35 + 1.25 * night) * moonUp * skyDark);
    sk.uMoonSize.value = 2.3 * DEG;
    sk.uStars.value = pal.stars * (1 - 0.8 * w.fog) * skyDark;
    this.starEuler.set(0.6, this.timeOfDay * Math.PI * 2, 0.25);
    sk.uStarMat.value.setFromMatrix4(this.starMat4.makeRotationFromEuler(this.starEuler));
    // Rain thickens the air near the ground far more than aloft, so the deck stays readable overhead.
    sk.uHaze.value = 0.3 / (1 + 1.6 * w.rain);

    // ---- Lights ----
    const sun = this.sun;
    sun.color.copy(su.uSunColor.value);
    sun.shadow.intensity = clamp01(lightI * 4) * (1 - 0.72 * overcast);
    this.ambient.color.copy(ambient);
    this.ambient.groundColor.copy(su.uBounce.value);
    this.updateShadowFrustum(camera, focus);

    // ---- Particles ----
    const fair = dayFactor * (1 - clamp01(w.rain * 3)) * (1 - w.snow) * (1 - w.ash) * (1 - 0.8 * w.fog) * (1 - 0.7 * overcast);
    this.fxState.rain = w.rain;
    this.fxState.snow = w.snow;
    this.fxState.ash = w.ash;
    this.fxState.pollen = clamp01(fair * (0.55 + 0.45 * w.heat));
    this.weatherFx.update(dt, camera, this.fxState);
  }

  dispose(): void {
    this.weatherFx.dispose();
    this.sky.dispose();
    this.sun.shadow.map?.dispose();
    this.sun.removeFromParent();
    this.sun.target.removeFromParent();
    this.sun.dispose();
    this.ambient.removeFromParent();
    this.ambient.dispose();
  }

  private readonly fxState = { rain: 0, snow: 0, ash: 0, pollen: 0 };

  private applyShadowQuality(): void {
    const preset = QUALITY[this.quality];
    const shadow = this.sun.shadow;
    this.sun.castShadow = preset.shadows;
    if (shadow.mapSize.x !== preset.shadowMapSize) {
      shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
      if (shadow.map) {
        shadow.map.dispose();
        shadow.map = null;
      }
    }
    const s = preset.shadowDistance;
    const cam = shadow.camera;
    cam.left = -s;
    cam.right = s;
    cam.top = s;
    cam.bottom = -s;
    cam.updateProjectionMatrix();
    shadow.needsUpdate = true;
  }

  // Centre the orthographic shadow frustum ahead of the focus point and snap it to
  // whole shadow texels, so shadow edges hold still as the player moves.
  private updateShadowFrustum(camera: THREE.Camera, focus: THREE.Vector3): void {
    const preset = QUALITY[this.quality];
    const s = preset.shadowDistance;
    // Advance the shadow's light direction in small steps; between steps the map is perfectly stable.
    const dir = this.shadowDir;
    if (dir.angleTo(this.lightDir) > SHADOW_ANGLE_STEP) dir.copy(this.lightDir);

    const forward = this.v1.set(0, 0, -1).transformDirection(camera.matrixWorld);
    forward.y = 0;
    const fl = forward.length();
    if (fl > 1e-4) forward.multiplyScalar((s * 0.45) / fl);
    const center = this.center.copy(focus).add(forward);

    // Same basis as the shadow camera's lookAt (up = +Y).
    const right = this.v2.set(0, 1, 0).cross(dir).normalize();
    const up = this.v3.copy(dir).cross(right);
    const texel = (2 * s) / preset.shadowMapSize;
    const x = center.dot(right);
    const y = center.dot(up);
    center.addScaledVector(right, Math.round(x / texel) * texel - x);
    center.addScaledVector(up, Math.round(y / texel) * texel - y);

    this.sun.target.position.copy(center);
    this.sun.position.copy(center).addScaledVector(dir, SHADOW_LIGHT_DISTANCE);
    this.sun.updateMatrixWorld();
    this.sun.target.updateMatrixWorld();
    sharedUniforms.uShadowFade.value.set(center.x, center.y, center.z, s);
  }
}
