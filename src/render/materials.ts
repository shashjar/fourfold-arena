// The shared stylized look ("gouache diorama").
//
// `stylizedMaterial()` builds a MeshLambertMaterial whose lighting is replaced, via
// onBeforeCompile, by the chunk in GLSL_STYLIZED_LIGHT. Because it stays a Lambert
// material, instancing, skinning, morphing, vertex colours and three.js shadow maps
// all keep working.
//
// Custom ShaderMaterials (terrain, water, VFX) get the identical look by including
// GLSL_STYLIZED (the full prelude) and calling `stylizedLight()`, then `applyFog()`.
// Give them the shared uniforms with `bindShared()` or `litShaderMaterial()`.

import * as THREE from 'three';
import { GLSL_CLOUDS, GLSL_FOG, GLSL_SHARED_UNIFORMS, GLSL_SKY, sharedUniforms } from './shared';
import { getNoiseTexture } from './noise';

// ---------------------------------------------------------------------------
// GLSL
// ---------------------------------------------------------------------------

/**
 * The stylized lighting model.
 *
 *   vec3 stylizedLight(vec3 albedo, vec3 N, vec3 V, vec3 worldPos, float shadow)
 *
 * `albedo` linear base colour, `N` world normal (unit), `V` unit vector from the
 * surface toward the camera, `shadow` the received sun shadow (1 = lit; use
 * `sunShadow()` from GLSL_SUN_SHADOW_PARS_FRAGMENT or pass 1.0). Returns linear HDR
 * colour without fog: finish with `applyFog(color, worldPos)`.
 * `stylizedLightRim(..., rim)` is the same with an explicit rim strength (default 0.35).
 *
 * Requires GLSL_SHARED_UNIFORMS, GLSL_SKY and GLSL_CLOUDS before it (or use GLSL_STYLIZED).
 */
export const GLSL_STYLIZED_LIGHT = /* glsl */ `
vec3 stylizedLightRim(vec3 albedo, vec3 N, vec3 V, vec3 worldPos, float shadow, float rimAmount) {
  float ndl = dot(N, uSunDir);
  float clouds = cloudShadow(worldPos);
  // Half-Lambert through one soft terminator: light and shade read as two washes of paint.
  float lit = smoothstep(0.42, 0.58, (ndl * 0.5 + 0.5) * shadow);
  // Gentle form shading inside the lit wash so facets at different angles separate.
  float form = 0.3 + 0.7 * clamp(ndl, 0.0, 1.0);
  float sun = lit * mix(1.0, clouds, 0.8);
  float up = N.y * 0.5 + 0.5;

  // Rain: up-facing surfaces darken and saturate.
  float wet = uWetness * smoothstep(-0.15, 0.55, N.y);
  float luma = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
  albedo = mix(albedo, max(mix(vec3(luma), albedo, 1.18), 0.0) * 0.66, wet);
  luma = dot(albedo, vec3(0.2126, 0.7152, 0.0722));

  // Ambient from the sky gradient: sky from above, warm bounce from below.
  vec3 ambient = mix(uBounce, uAmbient, up);
  // The shadow side is tinted, never black. In shade, hue gives way a little to
  // value, so the tint shows even on strongly coloured surfaces instead of mud.
  vec3 shade = mix(albedo, vec3(luma), 0.2 * (1.0 - sun));
  vec3 col = shade * ambient * mix(uShadowTint, vec3(1.0), sun) + albedo * uSunColor * (sun * form);
  col += albedo * vec3(0.75, 0.82, 1.0) * (uFlash * (0.55 + 0.45 * up));

  float fres = 1.0 - clamp(dot(N, V), 0.0, 1.0);
  float f3 = fres * fres * fres;
  // Sky-coloured rim on up-facing surfaces.
  vec3 skyTone = mix(uHorizon, uZenith, 0.45) + uSunGlow * 0.12;
  col += skyTone * (f3 * rimAmount * smoothstep(-0.15, 0.7, N.y)) * (0.35 + 0.65 * luma);

  // Wet sheen: the sky mirrored at grazing angles plus a soft sun glint.
  if (wet > 0.001) {
    vec3 R = reflect(-V, N);
    vec3 refl = skyGradient(normalize(vec3(R.x, abs(R.y) + 0.05, R.z)));
    float glint = pow(max(dot(R, uSunDir), 0.0), 48.0);
    col += wet * (refl * (0.05 + 0.5 * f3 * fres) + uSunColor * (glint * sun * 0.5));
  }
  return col;
}
vec3 stylizedLight(vec3 albedo, vec3 N, vec3 V, vec3 worldPos, float shadow) {
  return stylizedLightRim(albedo, N, V, worldPos, shadow, 0.35);
}
/** 1 inside the sun shadow map's coverage, fading to 0 at its edge. */
float sunShadowFade(vec3 worldPos) {
  float d = distance(worldPos.xz, uShadowFade.xz);
  return 1.0 - smoothstep(uShadowFade.w * 0.8, uShadowFade.w, d);
}
`;

/** Everything a custom fragment shader needs: shared uniforms, sky, fog, clouds and the stylized light. */
export const GLSL_STYLIZED = `${GLSL_SHARED_UNIFORMS}\n${GLSL_SKY}\n${GLSL_FOG}\n${GLSL_CLOUDS}\n${GLSL_STYLIZED_LIGHT}`;

/**
 * Receiving the sun's shadow map in a custom ShaderMaterial (create it with
 * `litShaderMaterial()` so three.js feeds it the light and shadow uniforms).
 *
 * Vertex shader: put GLSL_SUN_SHADOW_PARS_VERTEX at global scope and call
 *   `sunShadowVertex(worldPos, worldNormal);` in main().
 * Fragment shader: put GLSL_SUN_SHADOW_PARS_FRAGMENT at global scope (after
 * GLSL_STYLIZED) and call `float shadow = sunShadow(worldPos);`.
 * Both chunks pull in three's <common>; if you need <common> yourself, include it
 * BEFORE them.
 */
export const GLSL_SUN_SHADOW_PARS_VERTEX = /* glsl */ `
#ifndef PI
#include <common>
#endif
#include <shadowmap_pars_vertex>
void sunShadowVertex(vec3 worldPos, vec3 worldNormal) {
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    vDirectionalShadowCoord[ 0 ] = directionalShadowMatrix[ 0 ] * vec4(worldPos + worldNormal * directionalLightShadows[ 0 ].shadowNormalBias, 1.0);
  #endif
}
`;
export const GLSL_SUN_SHADOW_PARS_FRAGMENT = /* glsl */ `
#ifndef PI
#include <common>
#endif
uniform bool receiveShadow;
#include <shadowmap_pars_fragment>
float sunShadow(vec3 worldPos) {
  float s = 1.0;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    if (receiveShadow) {
      s = getShadow(directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowIntensity, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ]);
      s = mix(1.0, s, sunShadowFade(worldPos));
    }
  #endif
  return s;
}
`;

// ---------------------------------------------------------------------------
// Shared-uniform helpers for custom ShaderMaterials
// ---------------------------------------------------------------------------

type UniformMap = Record<string, THREE.IUniform>;

/**
 * Give a ShaderMaterial the shared uniform OBJECTS (by reference), so every update
 * made by the Environment reaches it. Call it after any `UniformsUtils.merge/clone`,
 * which would otherwise copy them. Returns the material.
 */
export const bindShared = <T extends THREE.ShaderMaterial>(material: T): T => {
  getNoiseTexture();
  const u = material.uniforms as UniformMap;
  const shared = sharedUniforms as unknown as UniformMap;
  for (const key in shared) u[key] = shared[key];
  material.uniformsNeedUpdate = true;
  return material;
};

/** `{ ...sharedUniforms, ...extra }` typed for ShaderMaterial: shared uniform objects by reference plus your own. */
export const withShared = (extra: UniformMap = {}): UniformMap => {
  getNoiseTexture();
  return { ...(sharedUniforms as unknown as UniformMap), ...extra };
};

/**
 * A ShaderMaterial wired for the stylized look: `lights: true` with three's light and
 * shadow uniforms (so GLSL_SUN_SHADOW_* work), the shared uniforms by reference, and
 * your own uniforms by reference. three.js fog and tone mapping are off: use
 * `applyFog()` in the shader; tone mapping happens once, in the final post pass.
 */
export const litShaderMaterial = (params: THREE.ShaderMaterialParameters): THREE.ShaderMaterial => {
  const material = new THREE.ShaderMaterial({ ...params, uniforms: {}, lights: true, fog: false, toneMapped: false });
  const u = material.uniforms as UniformMap;
  const lights = THREE.UniformsUtils.clone(THREE.UniformsLib.lights) as UniformMap;
  for (const key in lights) u[key] = lights[key];
  if (params.uniforms) for (const key in params.uniforms) u[key] = params.uniforms[key];
  return bindShared(material);
};

// ---------------------------------------------------------------------------
// stylizedMaterial
// ---------------------------------------------------------------------------

export interface StylizedOptions {
  /** Base colour (sRGB hex, CSS string or Color). Default white. */
  color?: THREE.ColorRepresentation;
  /** Multiply by per-vertex (or per-instance) colours: use for baked AO and colour variation. */
  vertexColors?: boolean;
  /** Faceted normals from screen-space derivatives: rocks, structures, earth constructs. */
  flatShading?: boolean;
  /** Emissive colour. With `emissiveIntensity` above 1 the surface is HDR and blooms. */
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  map?: THREE.Texture | null;
  emissiveMap?: THREE.Texture | null;
  side?: THREE.Side;
  transparent?: boolean;
  opacity?: number;
  alphaTest?: number;
  depthWrite?: boolean;
  /**
   * Vertical gradient in object space: darker and more saturated toward the base.
   * `height` is the span in object units starting at `base` (default 0); `strength` 0–1.
   */
  gradient?: { height: number; strength: number; base?: number };
  /**
   * Vertex sway driven by the shared wind, growing with height above `base`
   * (object units, default 0). `strength` 1 suits a tree canopy; cloth wants 2–4.
   * `flutter` adds fast small-scale motion (leaves, flags), default 0.5.
   */
  wind?: { strength: number; base?: number; flutter?: number };
  /** Strength of the sky-coloured rim on up-facing surfaces. Default 0.35; 0 disables it. */
  rim?: number;
  name?: string;
}

const STY_VERTEX_PARS = /* glsl */ `
${GLSL_SHARED_UNIFORMS}
varying vec3 vStyWorldPos;
#ifdef STY_GRADIENT
  uniform vec3 uStyGradient;
  varying float vStyGrad;
#endif
#ifdef STY_WIND
  uniform vec3 uStyWind;
#endif
`;

// Wind is applied in object space, before skinning and the model transform, so the
// shadow pass (see stylizedDepthMaterial) and the colour pass agree.
const STY_VERTEX_BEGIN = /* glsl */ `
#include <begin_vertex>
#ifdef STY_GRADIENT
  vStyGrad = clamp((position.y - uStyGradient.x) * uStyGradient.y, 0.0, 1.0);
#endif
#ifdef STY_WIND
  {
    mat4 styM = modelMatrix;
    #ifdef USE_BATCHING
      styM = styM * batchingMatrix;
    #endif
    #ifdef USE_INSTANCING
      styM = styM * instanceMatrix;
    #endif
    vec3 styOrigin = styM[3].xyz;
    float styScale = length(styM[1].xyz);
    float styH = max(position.y - uStyWind.y, 0.0) * styScale;
    vec2 styGust = texture2D(uNoise, styOrigin.xz * 0.011 + uWind.xy * (uWind.w * 0.035)).rg;
    float styPhase = uWind.w * 1.7 + dot(styOrigin.xz, vec2(0.37, 0.23));
    float styBend = uWind.z * uStyWind.x * (0.035 * styH + 0.004 * styH * styH);
    float styLean = styBend * (0.45 + 0.9 * styGust.x + 0.22 * sin(styPhase));
    vec2 stySide = vec2(-uWind.y, uWind.x) * (styBend * 0.3 * sin(styPhase * 0.63 + styGust.y * 6.0));
    vec3 styWp = (styM * vec4(position, 1.0)).xyz;
    float styFl = uWind.z * uStyWind.x * uStyWind.z * min(styH, 1.5) * 0.035;
    vec3 styOff = vec3(uWind.xy * styLean + stySide, 0.0).xzy;
    styOff.y = -0.35 * styLean * styLean / max(styH, 0.5);
    styOff += styFl * vec3(
      sin(uWind.w * 6.1 + styWp.x * 1.9 + styWp.y * 2.3),
      sin(uWind.w * 5.3 + styWp.z * 2.1 + styWp.x * 1.3) * 0.6,
      sin(uWind.w * 6.7 + styWp.z * 1.7 + styWp.y * 2.9));
    // World-space offset back into object space (transpose = inverse for the rotation part).
    transformed += (styOff * mat3(styM)) / (styScale * styScale);
  }
#endif
`;

const STY_VERTEX_PROJECT = /* glsl */ `
#include <project_vertex>
{
  vec4 styPos = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
    styPos = batchingMatrix * styPos;
  #endif
  #ifdef USE_INSTANCING
    styPos = instanceMatrix * styPos;
  #endif
  vStyWorldPos = (modelMatrix * styPos).xyz;
}
`;

const STY_FRAGMENT_PARS = /* glsl */ `
${GLSL_STYLIZED}
varying vec3 vStyWorldPos;
uniform float uStyRim;
#ifdef STY_GRADIENT
  uniform vec3 uStyGradient;
  varying float vStyGrad;
#endif
`;

const STY_FRAGMENT_LIGHT = /* glsl */ `
vec3 styN = inverseTransformDirection(normal, viewMatrix);
vec3 styV = normalize(cameraPosition - vStyWorldPos);
vec3 styAlbedo = diffuseColor.rgb;
#ifdef STY_GRADIENT
  {
    float styG = vStyGrad * vStyGrad * (3.0 - 2.0 * vStyGrad);
    float styL = dot(styAlbedo, vec3(0.2126, 0.7152, 0.0722));
    float styK = uStyGradient.z * (1.0 - styG);
    styAlbedo = mix(vec3(styL), styAlbedo, 1.0 + 0.55 * styK) * (1.0 - 0.62 * styK);
    styAlbedo = max(styAlbedo, vec3(0.0));
  }
#endif
float styShadow = 1.0;
#ifdef USE_SHADOWMAP
  styShadow = mix(1.0, getShadowMask(), sunShadowFade(vStyWorldPos));
#endif
vec3 styColor = stylizedLightRim(styAlbedo, styN, styV, vStyWorldPos, styShadow, uStyRim);
#if NUM_POINT_LIGHTS > 0
  {
    IncidentLight styPL;
    vec3 styPoint = vec3(0.0);
    #pragma unroll_loop_start
    for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
      getPointLightInfo( pointLights[ i ], - vViewPosition, styPL );
      styPoint += styPL.color * smoothstep( -0.25, 0.75, dot( normal, styPL.direction ) );
    }
    #pragma unroll_loop_end
    styColor += styAlbedo * styPoint * RECIPROCAL_PI;
  }
#endif
styColor += totalEmissiveRadiance;
styColor = applyFog(styColor, vStyWorldPos);
`;

let warnedInjection = false;
const inject = (source: string, find: string, replacement: string): string => {
  if (!source.includes(find)) {
    if (!warnedInjection) {
      warnedInjection = true;
      console.warn(`[stylizedMaterial] three.js shader layout changed: "${find}" not found; the stylized look is incomplete.`);
    }
    return source;
  }
  return source.replace(find, replacement);
};

interface StyData {
  rim: { value: number };
  gradient: { value: THREE.Vector3 };
  wind: { value: THREE.Vector3 };
}

// One function object for every stylized material: variants are distinguished by
// `defines`, which three.js already hashes into the program key, so materials with
// the same options share one compiled program.
function stylizedOnBeforeCompile(this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms): void {
  const sty = this.userData.sty as StyData;
  const u = shader.uniforms as UniformMap;
  const shared = sharedUniforms as unknown as UniformMap;
  for (const key in shared) u[key] = shared[key];
  u.uStyRim = sty.rim;
  u.uStyGradient = sty.gradient;
  u.uStyWind = sty.wind;

  let vs = shader.vertexShader;
  vs = inject(vs, '#include <common>', `#include <common>\n${STY_VERTEX_PARS}`);
  vs = inject(vs, '#include <begin_vertex>', STY_VERTEX_BEGIN);
  vs = inject(vs, '#include <project_vertex>', STY_VERTEX_PROJECT);
  shader.vertexShader = vs;

  let fs = shader.fragmentShader;
  fs = inject(fs, '#include <common>', `#include <common>\n${STY_FRAGMENT_PARS}`);
  fs = inject(fs, '#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>');
  fs = inject(fs, '#include <lights_lambert_fragment>', '');
  fs = inject(fs, '#include <lights_fragment_begin>', STY_FRAGMENT_LIGHT);
  fs = inject(fs, '#include <lights_fragment_maps>', '');
  fs = inject(fs, '#include <lights_fragment_end>', '');
  fs = inject(fs, '#include <aomap_fragment>', '');
  fs = inject(
    fs,
    'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
    'vec3 outgoingLight = styColor;',
  );
  shader.fragmentShader = fs;
}

const stylizedCacheKey = (): string => 'stylized-v1';

/**
 * The material every object in the world uses. See StylizedOptions.
 * Mutate the returned material's `color`, `emissive`, `emissiveIntensity`, `opacity`
 * and `map` freely at runtime; `setStylizedRim / Gradient / Wind` change the rest.
 */
export const stylizedMaterial = (opts: StylizedOptions = {}): THREE.MeshLambertMaterial => {
  getNoiseTexture();
  const material = new THREE.MeshLambertMaterial({
    color: opts.color ?? 0xffffff,
    vertexColors: opts.vertexColors ?? false,
    flatShading: opts.flatShading ?? false,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 1,
    map: opts.map ?? null,
    emissiveMap: opts.emissiveMap ?? null,
    side: opts.side ?? THREE.FrontSide,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    alphaTest: opts.alphaTest ?? 0,
    fog: false,
  });
  if (opts.depthWrite !== undefined) material.depthWrite = opts.depthWrite;
  if (opts.name) material.name = opts.name;

  const sty: StyData = {
    rim: { value: opts.rim ?? 0.35 },
    gradient: { value: new THREE.Vector3(0, 1, 0) },
    wind: { value: new THREE.Vector3(0, 0, 0.5) },
  };
  material.userData.sty = sty;
  const defines: Record<string, string> = {};
  if (opts.gradient) {
    defines.STY_GRADIENT = '';
    sty.gradient.value.set(opts.gradient.base ?? 0, 1 / Math.max(opts.gradient.height, 1e-4), opts.gradient.strength);
  }
  if (opts.wind) {
    defines.STY_WIND = '';
    sty.wind.value.set(opts.wind.strength, opts.wind.base ?? 0, opts.wind.flutter ?? 0.5);
  }
  material.defines = defines;
  material.onBeforeCompile = stylizedOnBeforeCompile;
  material.customProgramCacheKey = stylizedCacheKey;
  return material;
};

const styOf = (material: THREE.Material): StyData | undefined => material.userData.sty as StyData | undefined;

/** Change the rim strength of a stylized material at runtime. */
export const setStylizedRim = (material: THREE.Material, rim: number): void => {
  const sty = styOf(material);
  if (sty) sty.rim.value = rim;
};
/** Change the gradient of a stylized material created with a `gradient` option. */
export const setStylizedGradient = (material: THREE.Material, height: number, strength: number, base = 0): void => {
  const sty = styOf(material);
  if (sty) sty.gradient.value.set(base, 1 / Math.max(height, 1e-4), strength);
};
/** Change the wind response of a stylized material created with a `wind` option. */
export const setStylizedWind = (material: THREE.Material, strength: number, base = 0, flutter = 0.5): void => {
  const sty = styOf(material);
  if (sty) sty.wind.value.set(strength, base, flutter);
};

// ---------------------------------------------------------------------------
// Shadow pass for swaying geometry
// ---------------------------------------------------------------------------

function depthOnBeforeCompile(this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms): void {
  const sty = this.userData.sty as StyData;
  const u = shader.uniforms as UniformMap;
  const shared = sharedUniforms as unknown as UniformMap;
  for (const key in shared) u[key] = shared[key];
  u.uStyWind = sty.wind;
  let vs = shader.vertexShader;
  vs = inject(vs, '#include <common>', `#include <common>\n${GLSL_SHARED_UNIFORMS}\nuniform vec3 uStyWind;`);
  vs = inject(vs, '#include <begin_vertex>', STY_VERTEX_BEGIN);
  shader.vertexShader = vs;
}
const depthCacheKey = (): string => 'stylized-depth-v1';

/**
 * Depth material for the shadow pass of a mesh whose stylized material uses `wind`,
 * so its shadow sways with it: `mesh.customDepthMaterial = stylizedDepthMaterial(mat)`.
 * Shares the wind settings of `source` by reference. Not needed for static geometry.
 */
export const stylizedDepthMaterial = (source: THREE.Material): THREE.MeshDepthMaterial => {
  const sty = styOf(source);
  const material = new THREE.MeshDepthMaterial();
  material.side = source.side;
  material.alphaTest = source.alphaTest;
  material.userData.sty = { wind: sty ? sty.wind : { value: new THREE.Vector3(0, 0, 0) } };
  material.defines = { STY_WIND: '' };
  material.onBeforeCompile = depthOnBeforeCompile;
  material.customProgramCacheKey = depthCacheKey;
  return material;
};
