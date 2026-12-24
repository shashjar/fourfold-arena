// The HDR post-processing pipeline.
//
//   scene (half-float, MSAA)  ─┬─►  bloom: threshold + mip chain (down, then up)
//                              ├─►  god rays (High): sky mask × sun, radial blur at quarter res
//                              └─►  final pass: FXAA (Low) → + bloom → + rays → exposure →
//                                   ACES tone map → grade → vignette / damage / fade → dither → sRGB
//
// Colour is tone-mapped and encoded exactly once, in the final pass.

import * as THREE from 'three';

export interface PostConfig {
  msaaSamples: number;
  fxaa: boolean;
  bloom: boolean;
  bloomLevels: number;
  godRays: boolean;
}

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// First bloom step: 13-tap downsample with a soft threshold. The partial Karis
// average stops single very bright pixels (the sun, sparks) from flickering.
const BLOOM_PREFILTER_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;
vec3 tap(vec2 o) {
  vec3 c = texture2D(tSrc, vUv + o * uTexel).rgb;
  // Guard against NaN / Inf from upstream shaders, which bloom would smear across the screen.
  return (c.r + c.g + c.b < 3.0e4) ? clamp(c, 0.0, 64.0) : vec3(0.0);
}
float karis(vec3 c) {
  return 1.0 / (1.0 + max(c.r, max(c.g, c.b)) * 0.5);
}
vec3 bright(vec3 c) {
  float b = max(c.r, max(c.g, c.b));
  float soft = clamp(b - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  return c * (max(soft, b - uThreshold) / max(b, 1e-4));
}
void main() {
  vec3 a = tap(vec2(-2.0, 2.0)), b = tap(vec2(0.0, 2.0)), c = tap(vec2(2.0, 2.0));
  vec3 d = tap(vec2(-2.0, 0.0)), e = tap(vec2(0.0, 0.0)), f = tap(vec2(2.0, 0.0));
  vec3 g = tap(vec2(-2.0, -2.0)), h = tap(vec2(0.0, -2.0)), i = tap(vec2(2.0, -2.0));
  vec3 j = tap(vec2(-1.0, 1.0)), k = tap(vec2(1.0, 1.0)), l = tap(vec2(-1.0, -1.0)), m = tap(vec2(1.0, -1.0));
  vec3 g0 = (j + k + l + m) * 0.25;
  vec3 g1 = (a + b + d + e) * 0.25;
  vec3 g2 = (b + c + e + f) * 0.25;
  vec3 g3 = (d + e + g + h) * 0.25;
  vec3 g4 = (e + f + h + i) * 0.25;
  float w0 = 0.5 * karis(g0), w1 = 0.125 * karis(g1), w2 = 0.125 * karis(g2), w3 = 0.125 * karis(g3), w4 = 0.125 * karis(g4);
  vec3 col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
  gl_FragColor = vec4(bright(col), 1.0);
}
`;

const BLOOM_DOWN_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  #ifdef CHEAP
    vec4 o = uTexel.xyxy * vec4(-1.0, -1.0, 1.0, 1.0);
    vec3 col = (texture2D(tSrc, vUv + o.xy).rgb + texture2D(tSrc, vUv + o.zy).rgb + texture2D(tSrc, vUv + o.xw).rgb + texture2D(tSrc, vUv + o.zw).rgb) * 0.25;
  #else
    vec3 a = texture2D(tSrc, vUv + uTexel * vec2(-2.0, 2.0)).rgb, b = texture2D(tSrc, vUv + uTexel * vec2(0.0, 2.0)).rgb, c = texture2D(tSrc, vUv + uTexel * vec2(2.0, 2.0)).rgb;
    vec3 d = texture2D(tSrc, vUv + uTexel * vec2(-2.0, 0.0)).rgb, e = texture2D(tSrc, vUv).rgb, f = texture2D(tSrc, vUv + uTexel * vec2(2.0, 0.0)).rgb;
    vec3 g = texture2D(tSrc, vUv + uTexel * vec2(-2.0, -2.0)).rgb, h = texture2D(tSrc, vUv + uTexel * vec2(0.0, -2.0)).rgb, i = texture2D(tSrc, vUv + uTexel * vec2(2.0, -2.0)).rgb;
    vec3 j = texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb, k = texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
    vec3 l = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb, m = texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb;
    vec3 col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  #endif
  gl_FragColor = vec4(col, 1.0);
}
`;

// Upsample: 3×3 tent of the coarser level blended with the current level.
const BLOOM_UP_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform sampler2D tBase;
uniform vec2 uTexel;
uniform float uSpread;
varying vec2 vUv;
void main() {
  vec4 o = uTexel.xyxy * vec4(1.0, 1.0, -1.0, 0.0);
  vec3 s = texture2D(tSrc, vUv - o.xy).rgb + texture2D(tSrc, vUv - o.wy).rgb * 2.0 + texture2D(tSrc, vUv - o.zy).rgb;
  s += texture2D(tSrc, vUv + o.zw).rgb * 2.0 + texture2D(tSrc, vUv).rgb * 4.0 + texture2D(tSrc, vUv + o.xw).rgb * 2.0;
  s += texture2D(tSrc, vUv + o.zy).rgb + texture2D(tSrc, vUv + o.wy).rgb * 2.0 + texture2D(tSrc, vUv + o.xy).rgb;
  gl_FragColor = vec4(mix(texture2D(tBase, vUv).rgb, s * 0.0625, uSpread), 1.0);
}
`;

// God rays, step 1: keep only bright open sky near the sun (alpha 0 = sky).
const RAYS_MASK_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uSunUv;
uniform float uAspect;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(tSrc, vUv);
  vec2 dd = (vUv - uSunUv) * vec2(uAspect, 1.0);
  float near = 1.0 - smoothstep(0.0, 0.7, length(dd));
  float l = max(c.r, max(c.g, c.b));
  vec3 col = min(c.rgb, vec3(5.0)) * smoothstep(0.9, 2.6, l);
  gl_FragColor = vec4(col * (1.0 - c.a) * near * near, 1.0);
}
`;

// God rays, step 2: radial blur toward the sun. Run twice with different step
// lengths, 16 taps each, for the reach of 256 samples.
const RAYS_BLUR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uSunUv;
uniform float uLength;
varying vec2 vUv;
void main() {
  vec2 stepv = (uSunUv - vUv) * (uLength / 16.0);
  vec2 p = vUv;
  vec3 acc = vec3(0.0);
  float w = 1.0, tw = 0.0;
  for (int i = 0; i < 16; i++) {
    acc += texture2D(tSrc, p).rgb * w;
    tw += w;
    w *= 0.94;
    p += stepv;
  }
  gl_FragColor = vec4(acc / tw, 1.0);
}
`;

const FINAL_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tRays;
uniform vec2 uSceneTexel;
uniform vec2 uResolution;
uniform float uExposure;
uniform float uBloomStrength;
uniform float uRaysStrength;
uniform float uSaturation;
uniform float uVignette;
uniform float uDesaturate;
uniform vec4 uDamage;
uniform vec4 uFade;
uniform float uSeed;
varying vec2 vUv;

#ifdef USE_FXAA
// FXAA on the HDR buffer: luma and blending use a reversible tone curve so bright
// edges anti-alias as they will look on screen.
float lumaOf(vec3 c) {
  float l = dot(c, vec3(0.299, 0.587, 0.114)) * uExposure;
  return l / (1.0 + l);
}
vec3 fxaa(vec2 uv) {
  vec3 cM = texture2D(tScene, uv).rgb;
  vec3 cNW = texture2D(tScene, uv + vec2(-0.5, -0.5) * uSceneTexel).rgb;
  vec3 cNE = texture2D(tScene, uv + vec2(0.5, -0.5) * uSceneTexel).rgb;
  vec3 cSW = texture2D(tScene, uv + vec2(-0.5, 0.5) * uSceneTexel).rgb;
  vec3 cSE = texture2D(tScene, uv + vec2(0.5, 0.5) * uSceneTexel).rgb;
  float lM = lumaOf(cM), lNW = lumaOf(cNW), lNE = lumaOf(cNE), lSW = lumaOf(cSW), lSE = lumaOf(cSE);
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  if (lMax - lMin < max(0.031, lMax * 0.1)) return cM;
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
  float reduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), -8.0, 8.0) * uSceneTexel;
  vec3 a1 = texture2D(tScene, uv + dir * (1.0 / 3.0 - 0.5)).rgb;
  vec3 a2 = texture2D(tScene, uv + dir * (2.0 / 3.0 - 0.5)).rgb;
  vec3 b1 = texture2D(tScene, uv - dir * 0.5).rgb;
  vec3 b2 = texture2D(tScene, uv + dir * 0.5).rgb;
  float wa1 = 1.0 - lumaOf(a1), wa2 = 1.0 - lumaOf(a2), wb1 = 1.0 - lumaOf(b1), wb2 = 1.0 - lumaOf(b2);
  vec3 rgbA = (a1 * wa1 + a2 * wa2) / (wa1 + wa2);
  vec3 rgbB = (a1 * wa1 + a2 * wa2 + b1 * wb1 + b2 * wb2) / (wa1 + wa2 + wb1 + wb2);
  float lB = lumaOf(rgbB);
  return (lB < lMin || lB > lMax) ? rgbA : rgbB;
}
#endif

// ACES filmic (fit by Stephen Hill): bright saturated colours roll off to white.
vec3 rrtOdtFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
vec3 aces(vec3 color) {
  const mat3 inputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777));
  const mat3 outputMat = mat3(
    vec3(1.60475, -0.10208, -0.00327),
    vec3(-0.53108, 1.10813, -0.07276),
    vec3(-0.07367, -0.00605, 1.07602));
  color = inputMat * color;
  color = rrtOdtFit(color);
  color = outputMat * color;
  return clamp(color, 0.0, 1.0);
}
vec3 toSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  #ifdef USE_FXAA
    vec3 col = fxaa(vUv);
  #else
    vec3 col = texture2D(tScene, vUv).rgb;
  #endif
  col = max(col, vec3(0.0));
  #ifdef USE_BLOOM
    col += texture2D(tBloom, vUv).rgb * uBloomStrength;
  #endif
  #ifdef USE_RAYS
    col += texture2D(tRays, vUv).rgb * uRaysStrength;
  #endif

  col = aces(col * (uExposure / 0.6));

  // Grade in display-linear space: saturation lift, cool shadows, warm highlights.
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSaturation);
  float sh = 1.0 - smoothstep(0.0, 0.35, l);
  float hi = smoothstep(0.45, 1.0, l);
  col *= mix(vec3(1.0), vec3(0.93, 0.98, 1.09), sh * 0.6);
  col *= mix(vec3(1.0), vec3(1.035, 1.0, 0.94), hi * 0.6);
  col = max(col, vec3(0.0));

  // Death: drain the colour.
  l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(l) * vec3(0.92, 0.97, 1.06), uDesaturate);

  // Vignette, and the damage vignette on top of it.
  vec2 q = vUv - 0.5;
  float aspect = uResolution.x / uResolution.y;
  float r = length(q * vec2(mix(1.0, aspect, 0.45), 1.0)) * 1.41;
  col *= 1.0 - uVignette * smoothstep(0.35, 1.25, r);
  float dmg = uDamage.a * smoothstep(0.28, 1.05, r + 0.08 * (hash12(floor(gl_FragCoord.xy * 0.25)) - 0.5) * uDamage.a);
  col = mix(col, uDamage.rgb * (0.35 + 0.65 * l) + col * uDamage.rgb * 0.4, clamp(dmg, 0.0, 1.0));

  col = toSrgb(clamp(col, 0.0, 1.0));
  // Full-screen fade (the colour is given in sRGB).
  col = mix(col, uFade.rgb, uFade.a);
  // Triangular dither: hides banding in sky and fog gradients.
  float n = hash12(gl_FragCoord.xy + uSeed) + hash12(gl_FragCoord.xy + uSeed + 59.7) - 1.0;
  col += n / 255.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

const makeMaterial = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, string> = {}): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    uniforms,
    defines,
    vertexShader: FULLSCREEN_VERT,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    fog: false,
    toneMapped: false,
  });

export class PostPipeline {
  /** Exposure before tone mapping. */
  exposure = 0.9;
  /** How much of the blurred highlights is added back. */
  bloomStrength = 0.6;
  /** Luminance above which pixels start to bloom. */
  bloomThreshold = 1.0;
  /** Strength of the god rays (High only). */
  godRayStrength = 0.4;
  /** Saturation of the final grade. */
  saturation = 1.1;
  /** Darkening of the screen corners, 0–1. */
  vignette = 0.25;
  /** 0 = full colour, 1 = greyscale (death). */
  desaturation = 0;

  /** The HDR scene target. Render the world, then the first-person scene, into it. */
  sceneTarget: THREE.WebGLRenderTarget;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly hdrType: THREE.TextureDataType;
  private config: PostConfig;
  private width = 2;
  private height = 2;
  private outWidth = 2;
  private outHeight = 2;

  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

  private bloomDown: THREE.WebGLRenderTarget[] = [];
  private bloomUp: THREE.WebGLRenderTarget[] = [];
  private raysA: THREE.WebGLRenderTarget | null = null;
  private raysB: THREE.WebGLRenderTarget | null = null;

  private readonly prefilterMat: THREE.ShaderMaterial;
  private readonly downMat: THREE.ShaderMaterial;
  private readonly downCheapMat: THREE.ShaderMaterial;
  private readonly upMat: THREE.ShaderMaterial;
  private readonly raysMaskMat: THREE.ShaderMaterial;
  private readonly raysBlurMat: THREE.ShaderMaterial;
  private finalMat: THREE.ShaderMaterial;
  private readonly finalUniforms: Record<string, THREE.IUniform>;

  private readonly damageColor = new THREE.Color(0.75, 0.04, 0.02);
  private damageAmount = 0;
  private readonly fadeColor = new THREE.Color(0, 0, 0);
  private fadeAmount = 0;
  private frame = 0;
  private raysActive = false;
  private readonly sunClip = new THREE.Vector3();

  constructor(renderer: THREE.WebGLRenderer, config: PostConfig) {
    this.renderer = renderer;
    this.config = { ...config };
    const gl = renderer.getContext();
    const floatTargets = gl.getExtension('EXT_color_buffer_float') !== null || gl.getExtension('EXT_color_buffer_half_float') !== null;
    // Without float render targets the pipeline still runs, clamped to LDR (no HDR bloom).
    this.hdrType = floatTargets ? THREE.HalfFloatType : THREE.UnsignedByteType;

    // One oversized triangle covers the screen without a diagonal seam.
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));

    this.prefilterMat = makeMaterial(BLOOM_PREFILTER_FRAG, {
      tSrc: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uThreshold: { value: 1 },
      uKnee: { value: 0.5 },
    });
    this.downMat = makeMaterial(BLOOM_DOWN_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.downCheapMat = makeMaterial(BLOOM_DOWN_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } }, { CHEAP: '' });
    this.upMat = makeMaterial(BLOOM_UP_FRAG, {
      tSrc: { value: null },
      tBase: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uSpread: { value: 0.62 },
    });
    this.raysMaskMat = makeMaterial(RAYS_MASK_FRAG, {
      tSrc: { value: null },
      uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
      uAspect: { value: 1 },
    });
    this.raysBlurMat = makeMaterial(RAYS_BLUR_FRAG, {
      tSrc: { value: null },
      uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
      uLength: { value: 0.5 },
    });
    this.finalUniforms = {
      tScene: { value: null },
      tBloom: { value: null },
      tRays: { value: null },
      uSceneTexel: { value: new THREE.Vector2() },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uExposure: { value: this.exposure },
      uBloomStrength: { value: this.bloomStrength },
      uRaysStrength: { value: 0 },
      uSaturation: { value: this.saturation },
      uVignette: { value: this.vignette },
      uDesaturate: { value: 0 },
      uDamage: { value: new THREE.Vector4(0.75, 0.04, 0.02, 0) },
      uFade: { value: new THREE.Vector4(0, 0, 0, 0) },
      uSeed: { value: 0 },
    };
    this.finalMat = this.buildFinalMaterial();

    this.quad = new THREE.Mesh(geometry, this.finalMat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
    this.quadScene.matrixWorldAutoUpdate = false;

    this.sceneTarget = this.createSceneTarget();
    this.buildChain();
  }

  /** Red (or any colour) closing in from the screen edges: `amount` 0–1. */
  setDamageVignette(amount: number, color?: THREE.ColorRepresentation): void {
    this.damageAmount = Math.min(1, Math.max(0, amount));
    if (color !== undefined) this.damageColor.set(color);
  }

  /** Greyscale amount, 0–1 (death). */
  setDesaturation(amount: number): void {
    this.desaturation = Math.min(1, Math.max(0, amount));
  }

  /** Fade the whole frame toward `color`: `amount` 0 (none) to 1 (solid). */
  setFade(amount: number, color?: THREE.ColorRepresentation): void {
    this.fadeAmount = Math.min(1, Math.max(0, amount));
    if (color !== undefined) this.fadeColor.set(color);
  }

  /** Change the quality-dependent parts of the pipeline. Reallocates targets only when needed. */
  setConfig(config: PostConfig): void {
    const old = this.config;
    this.config = { ...config };
    if (old.msaaSamples !== config.msaaSamples) {
      this.sceneTarget.dispose();
      this.sceneTarget = this.createSceneTarget();
    }
    if (old.bloom !== config.bloom || old.bloomLevels !== config.bloomLevels || old.godRays !== config.godRays) this.buildChain();
    if (old.fxaa !== config.fxaa || old.bloom !== config.bloom || old.godRays !== config.godRays) {
      this.finalMat.dispose();
      this.finalMat = this.buildFinalMaterial();
    }
  }

  /**
   * `sceneWidth/Height`: size of the HDR scene buffer (drawing buffer × render scale).
   * `outWidth/Height`: size of the drawing buffer the final pass writes to.
   */
  setSize(sceneWidth: number, sceneHeight: number, outWidth: number, outHeight: number): void {
    sceneWidth = Math.max(2, Math.round(sceneWidth));
    sceneHeight = Math.max(2, Math.round(sceneHeight));
    this.outWidth = Math.max(1, Math.round(outWidth));
    this.outHeight = Math.max(1, Math.round(outHeight));
    if (sceneWidth === this.width && sceneHeight === this.height) return;
    this.width = sceneWidth;
    this.height = sceneHeight;
    this.sceneTarget.setSize(sceneWidth, sceneHeight);
    this.buildChain();
  }

  /**
   * Tell the god-ray pass where the sun is. `sunDir` is the unit vector toward the
   * sun; `strength` 0–1 scales the effect (0 when the sun is down or hidden).
   */
  setSun(sunDir: THREE.Vector3, camera: THREE.Camera, strength: number): void {
    this.raysActive = false;
    if (!this.config.godRays || strength <= 0.001) return;
    const v = this.sunClip.copy(sunDir).transformDirection(camera.matrixWorldInverse);
    // Only when the sun is in front of the camera; fade as it leaves the view.
    if (v.z > -0.15) return;
    v.applyMatrix4(camera.projectionMatrix);
    const edge = Math.max(Math.abs(v.x), Math.abs(v.y));
    const vis = 1 - Math.min(1, Math.max(0, (edge - 1.0) / 0.6));
    if (vis <= 0.001) return;
    const uv = (this.raysMaskMat.uniforms.uSunUv.value as THREE.Vector2).set(v.x * 0.5 + 0.5, v.y * 0.5 + 0.5);
    (this.raysBlurMat.uniforms.uSunUv.value as THREE.Vector2).copy(uv);
    this.finalUniforms.uRaysStrength.value = this.godRayStrength * strength * vis;
    this.raysActive = true;
  }

  /** Run bloom, god rays and the final pass, writing to the canvas. */
  render(): void {
    const renderer = this.renderer;
    const cfg = this.config;
    const quad = this.quad;
    const scene = this.sceneTarget.texture;

    if (cfg.bloom && this.bloomDown.length > 0) {
      const down = this.bloomDown;
      const up = this.bloomUp;
      let u = this.prefilterMat.uniforms;
      u.tSrc.value = scene;
      (u.uTexel.value as THREE.Vector2).set(1 / this.width, 1 / this.height);
      u.uThreshold.value = this.bloomThreshold;
      this.pass(this.prefilterMat, down[0]);
      const downMat = cfg.bloomLevels <= 3 ? this.downCheapMat : this.downMat;
      for (let i = 1; i < down.length; i++) {
        u = downMat.uniforms;
        u.tSrc.value = down[i - 1].texture;
        (u.uTexel.value as THREE.Vector2).set(1 / down[i - 1].width, 1 / down[i - 1].height);
        this.pass(downMat, down[i]);
      }
      let src = down[down.length - 1];
      for (let i = down.length - 2; i >= 0; i--) {
        u = this.upMat.uniforms;
        u.tSrc.value = src.texture;
        u.tBase.value = down[i].texture;
        (u.uTexel.value as THREE.Vector2).set(1 / src.width, 1 / src.height);
        this.pass(this.upMat, up[i]);
        src = up[i];
      }
      this.finalUniforms.tBloom.value = src.texture;
    }

    const fu = this.finalUniforms;
    if (cfg.godRays && this.raysA && this.raysB) {
      if (this.raysActive) {
        let u = this.raysMaskMat.uniforms;
        u.tSrc.value = scene;
        u.uAspect.value = this.width / this.height;
        this.pass(this.raysMaskMat, this.raysA);
        u = this.raysBlurMat.uniforms;
        u.tSrc.value = this.raysA.texture;
        u.uLength.value = 0.8;
        this.pass(this.raysBlurMat, this.raysB);
        u.tSrc.value = this.raysB.texture;
        u.uLength.value = 0.22;
        this.pass(this.raysBlurMat, this.raysA);
      } else {
        fu.uRaysStrength.value = 0;
      }
      fu.tRays.value = this.raysA.texture;
    }

    fu.tScene.value = scene;
    (fu.uSceneTexel.value as THREE.Vector2).set(1 / this.width, 1 / this.height);
    (fu.uResolution.value as THREE.Vector2).set(this.outWidth, this.outHeight);
    fu.uExposure.value = this.exposure;
    fu.uBloomStrength.value = this.bloomStrength;
    fu.uSaturation.value = this.saturation;
    fu.uVignette.value = this.vignette;
    fu.uDesaturate.value = this.desaturation;
    const dmg = fu.uDamage.value as THREE.Vector4;
    dmg.set(this.damageColor.r, this.damageColor.g, this.damageColor.b, this.damageAmount);
    const fade = fu.uFade.value as THREE.Vector4;
    // The fade colour is applied after encoding, so hand it over in sRGB.
    const fc = this.fadeColor;
    fade.set(linearToSrgb(fc.r), linearToSrgb(fc.g), linearToSrgb(fc.b), this.fadeAmount);
    this.frame = (this.frame + 1) % 64;
    fu.uSeed.value = this.frame * 1.618;

    quad.material = this.finalMat;
    renderer.setRenderTarget(null);
    renderer.render(this.quadScene, this.quadCamera);
  }

  /** Materials used by the pipeline, for ahead-of-time compilation. */
  get materials(): THREE.ShaderMaterial[] {
    return [this.prefilterMat, this.downMat, this.downCheapMat, this.upMat, this.raysMaskMat, this.raysBlurMat, this.finalMat];
  }

  dispose(): void {
    this.sceneTarget.dispose();
    this.disposeChain();
    for (const m of this.materials) m.dispose();
    this.quad.geometry.dispose();
  }

  private pass(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget): void {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  private buildFinalMaterial(): THREE.ShaderMaterial {
    const defines: Record<string, string> = {};
    if (this.config.fxaa) defines.USE_FXAA = '';
    if (this.config.bloom) defines.USE_BLOOM = '';
    if (this.config.godRays) defines.USE_RAYS = '';
    return makeMaterial(FINAL_FRAG, this.finalUniforms, defines);
  }

  private createSceneTarget(): THREE.WebGLRenderTarget {
    const maxSamples = this.renderer.capabilities.maxSamples;
    const target = new THREE.WebGLRenderTarget(this.width, this.height, {
      type: this.hdrType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      samples: Math.min(this.config.msaaSamples, maxSamples),
      generateMipmaps: false,
      resolveDepthBuffer: false,
      colorSpace: THREE.LinearSRGBColorSpace,
    });
    target.texture.name = 'HDR.scene';
    return target;
  }

  private createBlurTarget(w: number, h: number, name: string): THREE.WebGLRenderTarget {
    const target = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
      type: this.hdrType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
      colorSpace: THREE.LinearSRGBColorSpace,
    });
    target.texture.name = name;
    return target;
  }

  private disposeChain(): void {
    for (const t of this.bloomDown) t.dispose();
    for (const t of this.bloomUp) t.dispose();
    this.bloomDown = [];
    this.bloomUp = [];
    this.raysA?.dispose();
    this.raysB?.dispose();
    this.raysA = this.raysB = null;
  }

  private buildChain(): void {
    this.disposeChain();
    const cfg = this.config;
    if (cfg.bloom) {
      let w = this.width;
      let h = this.height;
      const levels = Math.max(2, cfg.bloomLevels);
      for (let i = 0; i < levels; i++) {
        w = Math.max(1, w >> 1);
        h = Math.max(1, h >> 1);
        this.bloomDown.push(this.createBlurTarget(w, h, `HDR.bloomDown${i}`));
        if (i < levels - 1) this.bloomUp.push(this.createBlurTarget(w, h, `HDR.bloomUp${i}`));
        if (w <= 2 || h <= 2) break;
      }
    }
    if (cfg.godRays) {
      const w = Math.max(1, this.width >> 2);
      const h = Math.max(1, this.height >> 2);
      this.raysA = this.createBlurTarget(w, h, 'HDR.raysA');
      this.raysB = this.createBlurTarget(w, h, 'HDR.raysB');
    }
    this.finalUniforms.tBloom.value = null;
    this.finalUniforms.tRays.value = null;
  }
}

const linearToSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
