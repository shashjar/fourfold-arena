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
}

export const sharedUniforms: SharedUniforms = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
  uSunColor: { value: new THREE.Color(1.0, 0.95, 0.85).multiplyScalar(2.2) },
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
`;

/**
 * The sky gradient. Every shader that needs "the colour of the sky in direction d"
 * (sky dome, fog, water reflection, rim light) calls this, so they always agree.
 * Requires GLSL_SHARED_UNIFORMS.
 */
export const GLSL_SKY = /* glsl */ `
vec3 skyGradient(vec3 d) {
  float h = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(uHorizon, uZenith, pow(h, 0.45));
  // Below the horizon: fade toward a darker, desaturated horizon colour.
  c = mix(c, uHorizon * 0.55, smoothstep(0.0, -0.35, d.y));
  return c;
}
vec3 skyColor(vec3 d) {
  vec3 c = skyGradient(d);
  float s = max(dot(d, uSunDir), 0.0);
  // Wide glow around the sun; the HDR disc itself is drawn only by the sky dome.
  c += uSunColor * (0.10 * pow(s, 8.0) + 0.05 * pow(s, 64.0));
  return c + vec3(uFlash) * 0.6;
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
  float f = (uFogDensity / uFogFalloff) * exp(-uFogFalloff * (uCamPos.y - uFogBase)) * (1.0 - exp(-t * ry * uFogFalloff)) / ry;
  return 1.0 - exp(-max(f, 0.0));
}
vec3 applyFog(vec3 col, vec3 worldPos) {
  vec3 rd = normalize(worldPos - uCamPos);
  vec3 fogCol = skyColor(normalize(vec3(rd.x, max(rd.y, 0.0) * 0.3 + 0.02, rd.z)));
  return mix(col, fogCol, fogAmount(worldPos));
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
