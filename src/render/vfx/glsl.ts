// GLSL shared by every VFX shader: the game's shared uniforms, sky/fog chunks,
// terrain-height lookup for soft ground edges, and premultiplied output.

import { GLSL_FOG, GLSL_SHARED_UNIFORMS, GLSL_SKY } from '../shared';

/**
 * Vertex-stage helpers.
 *  - `vfxGroundY(xz, fallback)`: terrain height under a point. Samples sharedUniforms.uHeightMap
 *    (red channel, metres) when the VFX_HEIGHTMAP define is on, else returns the CPU fallback.
 *  - `vfxFog(worldPos)`: xyz = fog colour toward that point, w = fog amount 0–1.
 */
export const GLSL_VFX_VERTEX = /* glsl */ `
${GLSL_SHARED_UNIFORMS}
${GLSL_SKY}
${GLSL_FOG}
uniform float uT;
float vfxGroundY(vec2 xz, float fallback) {
#ifdef VFX_HEIGHTMAP
  return texture2D(uHeightMap, xz * uInvWorld + 0.5).r;
#else
  return fallback;
#endif
}
vec4 vfxFog(vec3 worldPos) {
  vec3 rd = normalize(worldPos - uCamPos);
  vec3 fogCol = skyColor(normalize(vec3(rd.x, max(rd.y, 0.0) * 0.3 + 0.02, rd.z)));
  return vec4(fogCol, fogAmount(worldPos));
}
`;

/**
 * Fragment-stage helpers.
 * `vfxOut(rgb, a, opaque, fog)`: premultiplied output for blend (ONE, ONE_MINUS_SRC_ALPHA).
 * opaque 0 = additive light, 1 = occluding (smoke). Light is absorbed by fog; occluders take the fog colour.
 */
export const GLSL_VFX_FRAGMENT = /* glsl */ `
uniform sampler2D uNoise;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform vec3 uShadowTint;
uniform float uT;
vec4 vfxOut(vec3 rgb, float a, float opaque, vec4 fog) {
  float occ = a * opaque;
  return vec4(rgb * a * (1.0 - fog.w) + fog.rgb * occ * fog.w, occ);
}
`;
