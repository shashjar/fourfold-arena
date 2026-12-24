// The noise-erosion uber-shader used by every mesh effect.
//
// A mesh carries a per-vertex mask (aMask: 1 at the source, 0 at the tips).
// Two scrolling noise taps are multiplied by the mask and compared against an
// erosion threshold: the surface burns away from its tips inward. The erosion
// value doubles as "heat" for a colour-ramp lookup (one row per element), so
// the hot core, body and cooling edge come out of one expression.

import * as THREE from 'three';
import { ELEMENT_COLORS, RENDER_ORDER, sharedUniforms } from '../shared';
import { GLSL_VFX_FRAGMENT, GLSL_VFX_VERTEX } from './glsl';
import { colorInto, VFX_ELEMENTS, type ColorLike, type VfxElement } from './types';

/** Control points per bendable tube. */
export const PATH_POINTS = 16;

/** Look of a mesh effect. Every field is optional. */
export interface EffectParams {
  /** Which row of the element colour ramp to use. Default 'neutral'. */
  element?: VfxElement;
  /** Use a plain white → grey ramp tinted by this colour instead of an element row (for arbitrary colours). */
  color?: ColorLike;
  /** Multiplies the ramp colour. Default white. */
  tint?: ColorLike;
  /** HDR multiplier (values above ~2 bloom). Default 2. */
  intensity?: number;
  /** Overall opacity. Default 1. */
  alpha?: number;
  /** 0 = additive light, 1 = occluding surface. Default 0. */
  opaque?: number;

  /** Noise repeats across the mesh UVs. Use whole numbers on closed shapes so the seam tiles. Default [2, 2]. */
  tile?: readonly [number, number];
  /** Noise scroll in UV per second (flames rise with a negative v). Default [0, -0.6]. */
  scroll?: readonly [number, number];
  /** Shears u by v: spirals for tornadoes and swirls. Default 0. */
  twist?: number;

  /** Erosion threshold: -0.3 fully solid … 1 fully gone. `meshEffect` animates this; here it is the resting value. Default 0. */
  erode?: number;
  /** Width of the eroded edge: 0.02 hard and torn … 0.5 soft. Default 0.2. */
  softness?: number;
  /** Exponent on the vertex mask (>1 pulls erosion toward the source). Default 1. */
  maskPower?: number;

  /** > 0 fades the silhouette: alpha × (N·V)^fresnel. Soft volumes (fireballs). Default 0 (off). */
  fresnel?: number;
  /** > 0 keeps only the silhouette: alpha × (1 − N·V)^rim. Shells, shields, air. Default 0 (off). */
  rim?: number;

  /** How quickly the ramp runs from edge colour to core colour with erosion depth. Default 1.8. */
  heat?: number;
  /** Weights for what drives the ramp lookup: [erosion depth, silhouette rim, vertex mask]. Default [1, 0, 0]. */
  heatMix?: readonly [number, number, number];
  /** Added to the ramp coordinate. Default 0. */
  heatBias?: number;
  /** Extra emission along the eroding edge. Default none. */
  edgeColor?: ColorLike;
  /** Width of that edge as a multiple of `softness`. Default 3. */
  edgeWidth?: number;

  /** Vertex displacement along the normal, in model units (wobble). Default 0. */
  displace?: number;
  /** Displacement noise frequency. Default 0.6. */
  displaceTile?: number;
  /** Displacement scroll speed. Default 0.5. */
  displaceSpeed?: number;

  /** 0 self-lit … 1 shaded by the scene's sun, ambient and shadow tint. Default 0. */
  lit?: number;
  /** Sun highlight and sky reflection strength (water, ice). Default 0. */
  gloss?: number;
  /** Faceted normals from screen-space derivatives (rock, ice crystals). Default false. */
  flat?: boolean;
  /** Draw as an opaque, depth-writing cut-out (erosion becomes alpha test). For solid debris. Default false. */
  solid?: boolean;

  /** Soft fade at the UV borders: [u at 0, u at 1, v at 0, v at 1], each a width in UV units. Default all 0. */
  fadeUV?: readonly [number, number, number, number];
  /** Which faces to draw. Default 'double'. */
  side?: 'front' | 'back' | 'double';
  /** Default true. */
  depthTest?: boolean;

  /** Tube radius in metres at the start and end of the path (path meshes only). Default [0.1, 0.1]. */
  tubeRadius?: readonly [number, number];
  /** Travelling bulges along a tube: [amplitude 0–1, waves along the length, speed rad/s]. Default [0, 6, 6]. */
  tubeBulge?: readonly [number, number, number];
  /** Fraction of the tube length over which each end tapers to a point: [start, end]. Default [0.05, 0.25]. */
  tubeTaper?: readonly [number, number];
}

// ---------------------------------------------------------------------------
// Colour ramp: 64 × 9, one row per element plus a white → grey row, edge (u = 0) → body → core (u = 1).
// ---------------------------------------------------------------------------
const RAMP_W = 64;
let rampTexture: THREE.DataTexture | null = null;

const RAMP_ROWS = VFX_ELEMENTS.length + 1;
/** Ramp v coordinate of an element's row. */
export const elementRow = (el: VfxElement): number => (VFX_ELEMENTS.indexOf(el) + 0.5) / RAMP_ROWS;
/** Ramp v coordinate of the neutral white → light grey row used with `color`. */
const MONO_ROW = (VFX_ELEMENTS.length + 0.5) / RAMP_ROWS;

/** The shared element colour-ramp texture (built once). */
export const getRampTexture = (): THREE.DataTexture => {
  if (rampTexture) return rampTexture;
  const rows = RAMP_ROWS;
  const data = new Uint8Array(RAMP_W * rows * 4);
  const core = new THREE.Color(), body = new THREE.Color(), edge = new THREE.Color(), dark = new THREE.Color(), c = new THREE.Color();
  for (let r = 0; r < rows; r++) {
    if (r < VFX_ELEMENTS.length) {
      const e = ELEMENT_COLORS[VFX_ELEMENTS[r]];
      core.setHex(e.core); body.setHex(e.body); edge.setHex(e.edge);
    } else {
      // the mono row stays light: with `color`, erosion fades alpha rather than darkening the paint
      core.setRGB(1, 1, 1); body.setRGB(0.8, 0.8, 0.8); edge.setRGB(0.6, 0.6, 0.6);
    }
    dark.copy(edge).multiplyScalar(r < VFX_ELEMENTS.length ? 0.3 : 0.85);
    for (let x = 0; x < RAMP_W; x++) {
      const u = x / (RAMP_W - 1);
      // interpolate in linear space, store sRGB bytes (the texture is tagged sRGB)
      if (u < 0.22) c.copy(dark).lerp(edge, u / 0.22);
      else if (u < 0.58) c.copy(edge).lerp(body, (u - 0.22) / 0.36);
      else if (u < 0.9) c.copy(body).lerp(core, (u - 0.58) / 0.32);
      else c.copy(core);
      const i = (r * RAMP_W + x) * 4;
      c.convertLinearToSRGB();
      data[i] = Math.round(Math.min(1, c.r) * 255);
      data[i + 1] = Math.round(Math.min(1, c.g) * 255);
      data[i + 2] = Math.round(Math.min(1, c.b) * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, RAMP_W, rows, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  rampTexture = tex;
  return tex;
};

const VERT = /* glsl */ `
${GLSL_VFX_VERTEX}
attribute float aMask;
uniform float uAge;
uniform vec2 uSeed;
uniform vec4 uDisp;          // amplitude, tile, speed, unused
varying vec2 vUv;
varying float vMask;
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec4 vFog;
#ifdef USE_PATH
uniform vec3 uPath[${PATH_POINTS}];
uniform vec3 uPathN[${PATH_POINTS}];
uniform vec4 uTube;          // radius start, radius end, bulge amplitude, bulge waves
uniform vec4 uTube2;         // bulge speed, taper start, taper end, unused
#endif
void main() {
  vec3 p = position;
  vec3 n = normal;
  vUv = uv;
  vMask = aMask;
#ifdef USE_PATH
  float u = clamp(position.y, 0.0, 1.0);
  float f = u * float(${PATH_POINTS - 1});
  int i1 = int(min(floor(f), float(${PATH_POINTS - 2})));
  float t = f - float(i1);
  int i0 = max(i1 - 1, 0);
  int i2 = i1 + 1;
  int i3 = min(i1 + 2, ${PATH_POINTS - 1});
  vec3 P0 = uPath[i0], P1 = uPath[i1], P2 = uPath[i2], P3 = uPath[i3];
  vec3 A = -P0 + P2;
  vec3 B = 2.0 * P0 - 5.0 * P1 + 4.0 * P2 - P3;
  vec3 C = -P0 + 3.0 * P1 - 3.0 * P2 + P3;
  vec3 centre = 0.5 * (2.0 * P1 + A * t + B * t * t + C * t * t * t);
  vec3 tg = normalize(0.5 * (A + 2.0 * B * t + 3.0 * C * t * t) + vec3(0.0, 1e-5, 0.0));
  vec3 nr = mix(uPathN[i1], uPathN[i2], t);
  nr = normalize(nr - tg * dot(nr, tg));
  vec3 bn = cross(tg, nr);
  float rad = mix(uTube.x, uTube.y, u) * (1.0 + uTube.z * sin(u * uTube.w * 6.2832 - uAge * uTube2.x));
  rad *= smoothstep(0.0, max(uTube2.y, 1e-4), u) * smoothstep(0.0, max(uTube2.z, 1e-4), 1.0 - u);
  vec3 radial = nr * position.x + bn * position.z;
  vec3 nW = normalize(radial);
  vec3 world = centre + radial * rad;
#else
  vec3 nW = normalize(mat3(modelMatrix) * n);
  vec3 world = (modelMatrix * vec4(p, 1.0)).xyz;
#endif
  if (uDisp.x != 0.0) {
    // seamless: two planar taps on the model-space position
    vec3 q = position * uDisp.y;
    float d = texture2D(uNoise, q.xy + uSeed + vec2(0.0, -uAge * uDisp.z)).r
            + texture2D(uNoise, q.yz * 1.3 + uSeed.yx + vec2(uAge * uDisp.z * 0.7, 0.0)).g - 1.0;
#ifdef USE_PATH
    world += nW * d * uDisp.x;
#else
    world += nW * d * uDisp.x * length(modelMatrix[0].xyz);
#endif
  }
  vNormalW = nW;
  vWorld = world;
  vFog = vfxFog(world);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const FRAG = /* glsl */ `
${GLSL_VFX_FRAGMENT}
uniform sampler2D uRamp;
uniform vec3 uHorizon;
uniform vec3 uZenith;
uniform float uAge;
uniform vec2 uSeed;
uniform vec4 uTileScroll;    // tile xy, scroll xy
uniform vec4 uErodeP;        // erode, softness, twist, mask power
uniform vec4 uShape;         // fresnel, rim, alpha, opaque
uniform vec4 uHeatP;         // heat, mix erosion, mix rim, mix mask
uniform vec4 uColorP;        // ramp row, hdr, heat bias, edge width
uniform vec3 uTint;
uniform vec3 uEdgeCol;
uniform vec4 uLightP;        // lit, gloss, solid, flat
uniform vec4 uFadeUV;
varying vec2 vUv;
varying float vMask;
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec4 vFog;
void main() {
  vec3 N = normalize(vNormalW);
  if (uLightP.w > 0.5) N = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  vec3 V = normalize(cameraPosition - vWorld);
  float sdv = dot(N, V);
  if (uLightP.w > 0.5 && sdv < 0.0) { N = -N; sdv = -sdv; }
  float ndv = abs(sdv);

  vec2 uv = vUv;
  uv.x += uv.y * uErodeP.z;
  vec2 q = uv * uTileScroll.xy + uTileScroll.zw * uAge + uSeed;
  float n1 = texture2D(uNoise, q).r;
  float n2 = texture2D(uNoise, q * 2.3 + vec2(n1 * 0.25, uTileScroll.w * uAge * 0.7)).g;
  float n = n1 * 0.6 + n2 * 0.4;

  float mask = pow(clamp(vMask, 0.0, 1.0), uErodeP.w);
  float fu = (uFadeUV.x > 0.0 ? smoothstep(0.0, uFadeUV.x, vUv.x) : 1.0) * (uFadeUV.y > 0.0 ? smoothstep(0.0, uFadeUV.y, 1.0 - vUv.x) : 1.0);
  float fv = (uFadeUV.z > 0.0 ? smoothstep(0.0, uFadeUV.z, vUv.y) : 1.0) * (uFadeUV.w > 0.0 ? smoothstep(0.0, uFadeUV.w, 1.0 - vUv.y) : 1.0);
  mask *= fu * fv;

  float soft = uErodeP.y;
  float e = n * mask - uErodeP.x;
  float a = smoothstep(0.0, soft, e);
  float rimT = 1.0 - ndv;
  if (uShape.x > 0.0) a *= pow(ndv, uShape.x);
  if (uShape.y > 0.0) a *= pow(rimT, uShape.y);
  a *= uShape.z;

  float heat = clamp(e * uHeatP.x * uHeatP.y + rimT * rimT * uHeatP.z + mask * uHeatP.w + uColorP.z, 0.0, 1.0);
  vec3 col = texture2D(uRamp, vec2(heat * 0.97 + 0.015, uColorP.x)).rgb * uTint;

  float lit = uLightP.x;
  if (lit > 0.0) {
    float term = smoothstep(0.42, 0.58, dot(N, uSunDir) * 0.5 + 0.5);
    vec3 light = mix(uAmbient * 0.75 + uShadowTint * 0.3, uAmbient + uSunColor, term);
    float skyRim = pow(rimT, 3.0) * 0.35 * clamp(N.y, 0.0, 1.0);
    col = mix(col * uColorP.y, col * light + uAmbient * skyRim, lit);
  } else {
    col *= uColorP.y;
  }
  col += uEdgeCol * (1.0 - smoothstep(0.0, soft * uColorP.w, e)) * step(0.0, e);

  float gloss = uLightP.y;
  if (gloss > 0.0) {
    vec3 R = reflect(-V, N);
    float fr = 0.04 + 0.96 * pow(rimT, 4.0);
    vec3 sky = mix(uHorizon, uZenith, pow(clamp(R.y, 0.0, 1.0), 0.45));
    col += gloss * (sky * fr * 0.9 + uSunColor * pow(max(dot(R, uSunDir), 0.0), 60.0) * 2.0);
  }

  if (uLightP.z > 0.5) {
    if (a < 0.5) discard;
    gl_FragColor = vec4(mix(col, vFog.rgb, vFog.w), 1.0);
  } else {
    if (a < 0.003) discard;
    gl_FragColor = vfxOut(col, a, uShape.w, vFog);
  }
}
`;

export interface EffectUniforms {
  [uniform: string]: THREE.IUniform;
  uAge: { value: number };
  uSeed: { value: THREE.Vector2 };
  uDisp: { value: THREE.Vector4 };
  uRamp: { value: THREE.Texture };
  uTileScroll: { value: THREE.Vector4 };
  uErodeP: { value: THREE.Vector4 };
  uShape: { value: THREE.Vector4 };
  uHeatP: { value: THREE.Vector4 };
  uColorP: { value: THREE.Vector4 };
  uTint: { value: THREE.Color };
  uEdgeCol: { value: THREE.Color };
  uLightP: { value: THREE.Vector4 };
  uFadeUV: { value: THREE.Vector4 };
}

/**
 * Create an uber-shader material. `ageUniform` drives scrolling; pass the Vfx clock
 * for free-standing materials, or a private `{ value }` the caller advances itself.
 */
export const createEffectMaterial = (ageUniform: { value: number }, uT: { value: number }, path: boolean): THREE.ShaderMaterial => {
  const uniforms: EffectUniforms = {
    ...sharedUniforms,
    uT,
    uAge: ageUniform,
    uSeed: { value: new THREE.Vector2() },
    uDisp: { value: new THREE.Vector4(0, 0.6, 0.5, 0) },
    uRamp: { value: getRampTexture() },
    uTileScroll: { value: new THREE.Vector4(2, 2, 0, -0.6) },
    uErodeP: { value: new THREE.Vector4(0, 0.2, 0, 1) },
    uShape: { value: new THREE.Vector4(0, 0, 1, 0) },
    uHeatP: { value: new THREE.Vector4(1.8, 1, 0, 0) },
    uColorP: { value: new THREE.Vector4(elementRow('neutral'), 2, 0, 3) },
    uTint: { value: new THREE.Color(1, 1, 1) },
    uEdgeCol: { value: new THREE.Color(0, 0, 0) },
    uLightP: { value: new THREE.Vector4(0, 0, 0, 0) },
    uFadeUV: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
  if (path) {
    const pts: THREE.Vector3[] = [], nrm: THREE.Vector3[] = [];
    for (let i = 0; i < PATH_POINTS; i++) { pts.push(new THREE.Vector3(0, i * 0.01, 0)); nrm.push(new THREE.Vector3(1, 0, 0)); }
    uniforms.uPath = { value: pts };
    uniforms.uPathN = { value: nrm };
    uniforms.uTube = { value: new THREE.Vector4(0.1, 0.1, 0, 6) };
    uniforms.uTube2 = { value: new THREE.Vector4(6, 0.05, 0.25, 0) };
  }
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    defines: path ? { USE_PATH: '' } : {},
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  return mat;
};

/** Write EffectParams into a material created by createEffectMaterial. Unset fields get their defaults. No allocation. */
export const applyEffectParams = (mat: THREE.ShaderMaterial, p: EffectParams): void => {
  const u = mat.uniforms as unknown as EffectUniforms;
  const tile = p.tile, scroll = p.scroll;
  // scroll speeds snap to 1/256 so a rebased clock never pops the pattern
  const sx = Math.round((scroll ? scroll[0] : 0) * 256) / 256, sy = Math.round((scroll ? scroll[1] : -0.6) * 256) / 256;
  u.uTileScroll.value.set(tile ? tile[0] : 2, tile ? tile[1] : 2, sx, sy);
  u.uErodeP.value.set(p.erode ?? 0, Math.max(0.005, p.softness ?? 0.2), p.twist ?? 0, p.maskPower ?? 1);
  u.uShape.value.set(p.fresnel ?? 0, p.rim ?? 0, p.alpha ?? 1, p.opaque ?? 0);
  const hm = p.heatMix;
  u.uHeatP.value.set(p.heat ?? 1.8, hm ? hm[0] : 1, hm ? hm[1] : 0, hm ? hm[2] : 0);
  u.uColorP.value.set(p.color !== undefined ? MONO_ROW : elementRow(p.element ?? 'neutral'), p.intensity ?? 2, p.heatBias ?? 0, p.edgeWidth ?? 3);
  if (p.color !== undefined) colorInto(p.color, u.uTint.value);
  else if (p.tint !== undefined) colorInto(p.tint, u.uTint.value);
  else u.uTint.value.setRGB(1, 1, 1);
  if (p.edgeColor !== undefined) colorInto(p.edgeColor, u.uEdgeCol.value); else u.uEdgeCol.value.setRGB(0, 0, 0);
  u.uDisp.value.set(p.displace ?? 0, p.displaceTile ?? 0.6, Math.round((p.displaceSpeed ?? 0.5) * 256) / 256, 0);
  u.uLightP.value.set(p.lit ?? 0, p.gloss ?? 0, p.solid ? 1 : 0, p.flat ? 1 : 0);
  const f = p.fadeUV;
  u.uFadeUV.value.set(f ? f[0] : 0, f ? f[1] : 0, f ? f[2] : 0, f ? f[3] : 0);
  if (u.uTube) {
    const r = p.tubeRadius, b = p.tubeBulge, t = p.tubeTaper;
    (u.uTube.value as THREE.Vector4).set(r ? r[0] : 0.1, r ? r[1] : 0.1, b ? b[0] : 0, b ? b[1] : 6);
    (u.uTube2.value as THREE.Vector4).set(b ? b[2] : 6, t ? t[0] : 0.05, t ? t[1] : 0.25, 0);
  }
  const solid = p.solid === true;
  mat.transparent = !solid;
  mat.depthWrite = solid;
  mat.depthTest = p.depthTest ?? true;
  mat.side = p.side === 'front' ? THREE.FrontSide : p.side === 'back' ? THREE.BackSide : THREE.DoubleSide;
};

export const EFFECT_RENDER_ORDER = RENDER_ORDER.vfxMesh;
