// Shared render state: one set of uniforms and GLSL chunks used by every
// shader in the game (sky, terrain, water, vegetation, structures, avatars,
// VFX). Sharing them is what makes the frame cohere: the fog, the water
// reflection and the ambient light all come from the same sky gradient.
//
// Colours in these uniforms are LINEAR (not sRGB). `new THREE.Color(hex)`
// already converts hex to linear, so copy colours with `.copy()` / `.set()`.

import * as THREE from 'three';

export interface SharedUniforms {
  /** Seconds since the session started (wraps are fine; shaders only use it for animation). */
  uTime: { value: number };
  /** Unit vector pointing TOWARD the sun (or the moon at night). */
  uSunDir: { value: THREE.Vector3 };
  /** Direct light colour × intensity (HDR). */
  uSunColor: { value: THREE.Color };
  uZenith: { value: THREE.Color };
  uHorizon: { value: THREE.Color };
  /** Colour multiplied into surfaces facing away from the light (never black). */
  uShadowTint: { value: THREE.Color };
  /** Ambient light colour × intensity. */
  uAmbient: { value: THREE.Color };
  /** 0 at night … 1 at full day. */
  uDayFactor: { value: number };
  /** Exponential height fog: density at uFogBase, falloff per metre of height. */
  uFogDensity: { value: number };
  uFogFalloff: { value: number };
  uFogBase: { value: number };
  /** Camera world position. */
  uCamPos: { value: THREE.Vector3 };
  /** Wind: xy = direction (unit, world XZ), z = strength 0–1, w = gust phase. */
  uWind: { value: THREE.Vector4 };
  /** Global additive flash (lightning), 0–1, decays quickly. */
  uFlash: { value: number };
  /** Rain / wetness 0–1 (darkens ground, adds sheen). */
  uWetness: { value: number };
  /** Cloud cover 0–1 (also drives cloud shadows). */
  uCloudCover: { value: number };
  /** Tileable RGBA noise texture (256², repeat wrap, linear filter, mipmaps). R,G,B,A are independent octave mixes. */
  uNoise: { value: THREE.Texture | null };
  /** Terrain height texture (R32F or packed), covering the world square; null until the terrain is built. */
  uHeightMap: { value: THREE.Texture | null };
  /** 1 / world size, for mapping world XZ to height-map UV: uv = xz * uInvWorld + 0.5. */
  uInvWorld: { value: number };
  /**
   * World-state "paint" texture (RGBA8, covering the world square), null until created.
   * R = scorch, G = wetness, B = frost, A = reserved. Written by gameplay (burns, rain, ice).
   */
  uWorldPaint: { value: THREE.Texture | null };

  // --- Added by the rendering core (sky / environment / stylized material) ---
  /**
   * True position of the sun on the sky dome (unit vector; may be below the horizon).
   * `uSunDir` is the LIGHT direction and switches to the moon at night; this one never does.
   */
  uSkySunDir: { value: THREE.Vector3 };
  /** Atmospheric glow around the sun (colour × intensity). Part of `skyColor()`, so fog and reflections get it too. */
  uSunGlow: { value: THREE.Color };
  /** Unit vector toward the moon. */
  uMoonDir: { value: THREE.Vector3 };
  /** Soft glow around the moon (colour × intensity). */
  uMoonGlow: { value: THREE.Color };
  /** Horizon colour looking AWAY from the sun (`uHorizon` is the horizon under the sun). They differ at dawn and dusk. */
  uHorizonFar: { value: THREE.Color };
  /** Ambient light arriving from below (warm ground bounce) × intensity. `uAmbient` is the light from above. */
  uBounce: { value: THREE.Color };
  /** Accumulated cloud drift, in noise-UV units (see GLSL_CLOUDS). */
  uCloudOffset: { value: THREE.Vector2 };
  /** Strength of cloud shadows on the ground, 0–1. */
  uCloudShadow: { value: number };
  /** Noise level above which there is cloud (derived from uCloudCover by the Environment). */
  uCloudThreshold: { value: number };
  /** Rainfall intensity 0–1 right now (`uWetness` lags behind it). */
  uRain: { value: number };
  /** Sun shadow-map coverage: xyz = centre (world), w = radius in metres. Shadows fade out toward the edge. */
  uShadowFade: { value: THREE.Vector4 };
}

export const sharedUniforms: SharedUniforms = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
  uSunColor: { value: new THREE.Color(1.0, 0.95, 0.85).multiplyScalar(1.35) },
  uZenith: { value: new THREE.Color(0x2e7fd0) },
  uHorizon: { value: new THREE.Color(0xbfe3f2) },
  uShadowTint: { value: new THREE.Color(0x5a6fa8) },
  uAmbient: { value: new THREE.Color(0x8fb0d8) },
  uDayFactor: { value: 1 },
  uFogDensity: { value: 0.0022 },
  uFogFalloff: { value: 0.012 },
  uFogBase: { value: 0 },
  uCamPos: { value: new THREE.Vector3() },
  uWind: { value: new THREE.Vector4(1, 0, 0.35, 0) },
  uFlash: { value: 0 },
  uWetness: { value: 0 },
  uCloudCover: { value: 0.35 },
  uNoise: { value: null },
  uHeightMap: { value: null },
  uInvWorld: { value: 1 / 800 },
  uWorldPaint: { value: null },
  uSkySunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
  uSunGlow: { value: new THREE.Color(1.0, 0.93, 0.8).multiplyScalar(0.3) },
  uMoonDir: { value: new THREE.Vector3(-0.4, -0.8, -0.3).normalize() },
  uMoonGlow: { value: new THREE.Color(0, 0, 0) },
  uHorizonFar: { value: new THREE.Color(0xbfe3f2) },
  uBounce: { value: new THREE.Color(0.3, 0.26, 0.2) },
  uCloudOffset: { value: new THREE.Vector2() },
  uCloudShadow: { value: 0.6 },
  uCloudThreshold: { value: 0.555 },
  uRain: { value: 0 },
  uShadowFade: { value: new THREE.Vector4(0, 0, 0, 80) },
};

/** GLSL uniform declarations matching `sharedUniforms`. Include once per shader stage that needs them. */
export const GLSL_SHARED_UNIFORMS = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uShadowTint;
uniform vec3 uAmbient;
uniform float uDayFactor;
uniform float uFogDensity;
uniform float uFogFalloff;
uniform float uFogBase;
uniform vec3 uCamPos;
uniform vec4 uWind;
uniform float uFlash;
uniform float uWetness;
uniform float uCloudCover;
uniform sampler2D uNoise;
uniform sampler2D uHeightMap;
uniform float uInvWorld;
uniform sampler2D uWorldPaint;
uniform vec3 uSkySunDir;
uniform vec3 uSunGlow;
uniform vec3 uMoonDir;
uniform vec3 uMoonGlow;
uniform vec3 uHorizonFar;
uniform vec3 uBounce;
uniform vec2 uCloudOffset;
uniform float uCloudShadow;
uniform float uCloudThreshold;
uniform float uRain;
uniform vec4 uShadowFade;
`;

/**
 * The sky gradient. Every shader that needs "the colour of the sky in direction d"
 * (sky dome, fog, water reflection, rim light) calls this, so they always agree.
 * Requires GLSL_SHARED_UNIFORMS.
 */
export const GLSL_SKY = /* glsl */ `
vec3 skyHorizon(vec3 d) {
  // The horizon turns from its warm side under the sun to its cool side opposite.
  float toward = dot(d.xz, uSkySunDir.xz) * 0.5 + 0.5;
  return mix(uHorizonFar, uHorizon, toward * toward * (3.0 - 2.0 * toward));
}
vec3 skyGradient(vec3 d) {
  float h = clamp(d.y, 0.0, 1.0);
  vec3 hor = skyHorizon(d);
  // The horizon colour is a band low in the sky; above it the zenith colour takes over quickly.
  vec3 c = mix(hor, uZenith, (1.0 - exp(-h * 4.2)) * 1.0152);
  // Dawn and dusk: a warm band hugging the horizon beneath the sun.
  float toward = clamp(dot(d.xz, uSkySunDir.xz), 0.0, 1.0);
  c += uSunGlow * (exp(-abs(d.y) * 6.5) * toward * toward * 0.5);
  // Below the horizon: settle into a darker, quieter horizon colour.
  c = mix(c, hor * 0.62, smoothstep(0.0, -0.4, d.y));
  return c;
}
vec3 skyColor(vec3 d) {
  vec3 c = skyGradient(d);
  // Glow around the sun; the HDR disc itself is drawn only by the sky dome.
  float s = max(dot(d, uSkySunDir), 0.0);
  float s8 = s * s; s8 *= s8; s8 *= s8;
  float s64 = s8 * s8; s64 *= s64; s64 *= s64;
  c += uSunGlow * (0.22 * s8 * s8 + 0.5 * s64);
  float m = max(dot(d, uMoonDir), 0.0);
  float m8 = m * m; m8 *= m8; m8 *= m8;
  c += uMoonGlow * (m8 * m8 * m8);
  return c + vec3(uFlash) * vec3(0.5, 0.55, 0.7);
}
`;

/**
 * Exponential height fog that fades into the sky gradient.
 * `applyFog(color, worldPos)` — call at the end of a fragment shader (in linear space).
 * Requires GLSL_SHARED_UNIFORMS and GLSL_SKY.
 */
export const GLSL_FOG = /* glsl */ `
float fogAmount(vec3 worldPos) {
  vec3 rd = worldPos - uCamPos;
  float t = length(rd);
  rd /= max(t, 1e-4);
  float ry = abs(rd.y) < 1e-3 ? 1e-3 : rd.y;
  // The air close to the eye stays clear: the fog eases in over the first few dozen
  // metres (fewer the thicker it is), so nearby shadows keep their colour and the
  // distance still dissolves.
  float te = t * t / (t + clamp(0.25 / max(uFogDensity, 1e-5), 9.0, 45.0));
  float f = (uFogDensity / uFogFalloff) * exp(-uFogFalloff * (uCamPos.y - uFogBase)) * (1.0 - exp(-te * ry * uFogFalloff)) / ry;
  return 1.0 - exp(-max(f, 0.0));
}
vec3 fogColor(vec3 rd) {
  return skyColor(normalize(vec3(rd.x, max(rd.y, 0.0) * 0.3 + 0.02, rd.z)));
}
vec3 applyFog(vec3 col, vec3 worldPos) {
  vec3 rd = normalize(worldPos - uCamPos);
  return mix(col, fogColor(rd), fogAmount(worldPos));
}
`;

/**
 * Clouds. One drifting noise field drives both the clouds drawn on the sky dome and
 * their shadows on the ground, so the two always line up.
 * `cloudShadow(worldPos)` returns the fraction of direct sunlight that reaches a point
 * (1 = open sky). Multiply it into the sun term of any ground shader.
 * Requires GLSL_SHARED_UNIFORMS.
 */
export const GLSL_CLOUDS = /* glsl */ `
const float CLOUD_ALTITUDE = 520.0;
const float CLOUD_UV_SCALE = 0.0006;
float cloudField(vec2 uv) {
  float n = texture2D(uNoise, uv).r * 0.6;
  n += texture2D(uNoise, uv * 2.13 + vec2(0.37, 0.11)).g * 0.29;
  n += texture2D(uNoise, uv * 4.71 + vec2(0.71, 0.53)).b * 0.11;
  return n;
}
float cloudFieldLow(vec2 uv) {
  float n = texture2D(uNoise, uv).r * 0.66;
  n += texture2D(uNoise, uv * 2.13 + vec2(0.37, 0.11)).g * 0.34;
  return n;
}
float cloudShadow(vec3 worldPos) {
  vec2 p = worldPos.xz + uSunDir.xz * ((CLOUD_ALTITUDE - worldPos.y) / max(uSunDir.y, 0.22));
  float n = cloudFieldLow(p * CLOUD_UV_SCALE + uCloudOffset);
  return 1.0 - smoothstep(uCloudThreshold - 0.02, uCloudThreshold + 0.16, n) * uCloudShadow;
}
`;

/** Render order bands so transparent things sort predictably. */
export const RENDER_ORDER = {
  sky: -1000,
  opaque: 0,
  water: 100,
  decals: 200,
  vfxMesh: 300,
  particles: 400,
  firstPerson: 900,
} as const;

/** Layers. */
export const LAYERS = {
  world: 0,
  /** First-person arms: rendered after a depth clear so they never clip into walls. */
  firstPerson: 1,
} as const;

/** Element colour ramps (hot core → body → edge), sRGB hex. These hues are reserved for the elements. */
export const ELEMENT_COLORS = {
  fire: { core: 0xfff3c4, body: 0xff8a1e, edge: 0xe0320a, smoke: 0x2a2226 },
  water: { core: 0xd9f6ff, body: 0x2fa7c9, edge: 0x0e4c6e, foam: 0xf2fbff },
  ice: { core: 0xffffff, body: 0xa9e4f2, edge: 0x4f9fc4, frost: 0xe6f7fb },
  earth: { core: 0xe8d2a8, body: 0xa5825a, edge: 0x5c4634, dust: 0xc9a77a },
  air: { core: 0xffffff, body: 0xf4fbff, edge: 0xbfefe0, dust: 0xe8efe6 },
  lightning: { core: 0xffffff, body: 0xb8a6ff, edge: 0x5b3fd9, glow: 0x8f7bff },
  steam: { core: 0xffffff, body: 0xe8eef0, edge: 0xb8c4c8, dust: 0xdfe6e8 },
  neutral: { core: 0xffffff, body: 0xf0e6c8, edge: 0xc8a860, dust: 0xd8d0c0 },
} as const;
export type ElementColorKey = keyof typeof ELEMENT_COLORS;
