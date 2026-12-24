// The sky dome: gradient, sun and moon discs, stars, and two layers of drifting
// clouds. Everything is driven by the shared uniforms, so the dome always agrees
// with the fog, the ambient light and the water reflections.
//
// The dome is a unit cube drawn at the far plane (clip z = w) around whatever
// camera renders it, so it needs no positioning and never clips. It is drawn after
// the opaque pass, where the depth test rejects every pixel hidden by the world,
// and before anything transparent.

import * as THREE from 'three';
import { GLSL_CLOUDS, GLSL_FOG, GLSL_SHARED_UNIFORMS, GLSL_SKY, sharedUniforms } from './shared';
import { getNoiseTexture } from './noise';

/** Uniforms private to the sky dome. The Environment writes them every frame. */
export interface SkyUniforms {
  /** Lit rim / shaded core colours of the low cloud deck (linear, HDR allowed). */
  uCloudLit: { value: THREE.Color };
  uCloudShade: { value: THREE.Color };
  /** Colour of the thin, high cloud layer. */
  uCirrusColor: { value: THREE.Color };
  /** Opacity of the high cloud layer, 0–1. */
  uCirrus: { value: number };
  /** HDR colour of the sun disc. */
  uSunDisc: { value: THREE.Color };
  /** Angular radius of the sun disc, radians. */
  uSunSize: { value: number };
  /** HDR colour of the moon disc. */
  uMoonDisc: { value: THREE.Color };
  /** Angular radius of the moon disc, radians. */
  uMoonSize: { value: number };
  /** Star brightness, 0 by day. */
  uStars: { value: number };
  /** Rotation of the star field (the stars wheel overnight). */
  uStarMat: { value: THREE.Matrix3 };
  /** How strongly the low atmosphere veils the sky (multiplies the fog integral). */
  uHaze: { value: number };
}

// One triangle that covers the screen, drawn at the far plane. The view direction of each corner comes from
// un-projecting it, so nothing is ever clipped: a box around the camera breaks when one of its corners lands
// exactly on the camera plane (looking along a diagonal with a level view), and the sky then covers the world.
const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  gl_Position = vec4(position.xy, 1.0, 1.0);
  vec4 v = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0);
  vDir = transpose(mat3(viewMatrix)) * v.xyz;
}
`;

const FRAG = /* glsl */ `
precision highp float;
${GLSL_SHARED_UNIFORMS}
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform vec3 uCirrusColor;
uniform float uCirrus;
uniform vec3 uSunDisc;
uniform float uSunSize;
uniform vec3 uMoonDisc;
uniform float uMoonSize;
uniform float uStars;
uniform mat3 uStarMat;
uniform float uHaze;
varying vec3 vDir;
${GLSL_SKY}
${GLSL_FOG}
${GLSL_CLOUDS}

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

// One layer of round stars: a 3D lattice cut by the unit sphere.
float starLayer(vec3 d, float scale, float density, float size) {
  vec3 p = d * scale;
  vec3 ip = floor(p);
  float h = hash13(ip);
  if (h > density) return 0.0;
  vec3 o = (vec3(hash13(ip + 17.0), hash13(ip + 43.0), hash13(ip + 71.0)) - 0.5) * 0.56;
  float dist = length(fract(p) - 0.5 - o);
  float b = smoothstep(size, size * 0.15, dist);
  float k = h / density;
  float twinkle = 0.72 + 0.28 * sin(uTime * (1.3 + k * 2.7) + k * 251.0);
  return b * twinkle * (0.35 + 0.65 * k * k);
}

// Distance along a view ray to a cloud deck curved over a small planet, so the
// clouds meet the horizon at a finite distance instead of smearing to infinity.
float deckDistance(float dy, float height) {
  float R = 2400.0;
  return -R * dy + sqrt(R * R * dy * dy + 2.0 * R * height + height * height);
}

void main() {
  vec3 d = normalize(vDir);
  vec3 col = skyColor(d);
  float above = smoothstep(-0.015, 0.02, d.y);

  // ---- Stars and the bright band of the galaxy ----
  if (uStars > 0.003 && d.y > -0.02) {
    vec3 sd = uStarMat * d;
    float band = exp(-pow(dot(sd, vec3(0.42, 0.56, -0.714)), 2.0) * 9.0);
    float st = starLayer(sd, 150.0, 0.016 + band * 0.02, 0.2) + starLayer(sd, 64.0, 0.02, 0.15) * 1.8;
    float dust = texture2D(uNoise, sd.xz / (abs(sd.y) + 1.0) * 1.7).g;
    vec3 starCol = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.9, 0.78), hash13(floor(sd * 64.0) + 5.0));
    col += (starCol * st * 2.6 + vec3(0.07, 0.1, 0.19) * band * dust) * (uStars * above);
  }

  // ---- Moon: a shaded disc with soft maria ----
  float mdot = dot(d, uMoonDir);
  if (mdot > 0.98) {
    vec3 mr = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir));
    vec3 mu = cross(uMoonDir, mr);
    vec2 mp = vec2(dot(d, mr), dot(d, mu)) / sin(uMoonSize);
    float r2 = dot(mp, mp);
    if (r2 < 1.0) {
      vec3 n = vec3(mp, sqrt(1.0 - r2));
      float phase = smoothstep(-0.12, 0.22, dot(n, normalize(vec3(-0.62, 0.38, 0.69))));
      float maria = smoothstep(0.35, 0.7, texture2D(uNoise, mp * 0.21 + 0.37).r);
      vec3 moon = uMoonDisc * (0.06 + 0.94 * phase) * (1.0 - 0.3 * maria);
      float edge = smoothstep(1.0, 0.9, r2);
      col = mix(col, col * 0.25 + moon, edge * above);
    }
  }

  // ---- Sun disc (HDR, so the bloom pass gives it a halo) ----
  float sdot = dot(d, uSkySunDir);
  float sunAng = sqrt(max(2.0 - 2.0 * sdot, 0.0));
  float disc = smoothstep(uSunSize, uSunSize * 0.86, sunAng) * above;
  vec3 sun = uSunDisc * disc;

  // ---- Clouds ----
  float cloudMask = 0.0;
  if (d.y > -0.03) {
    float height = max(CLOUD_ALTITUDE - uCamPos.y, 60.0);
    float dy = max(d.y, -0.02);

    // High, thin layer: scattered patches of wisps combed along the wind.
    float t2 = deckDistance(dy, height * 2.4);
    vec2 w2 = (uCamPos.xz + d.xz * t2) * CLOUD_UV_SCALE * 0.42 + uCloudOffset * 0.35;
    vec2 wdir = uWind.xy;
    vec2 q = vec2(dot(w2, wdir) * 0.46, dot(w2, vec2(-wdir.y, wdir.x)));
    float c2 = texture2D(uNoise, q).r * 0.6 + texture2D(uNoise, q * vec2(2.0, 3.1) + 0.31).b * 0.4;
    float patches = smoothstep(0.47, 0.66, texture2D(uNoise, w2 * 0.31 + 0.19).g);
    float a2 = smoothstep(0.5, 0.74, c2) * patches * uCirrus * exp(-t2 * 0.00016);
    col = mix(col, uCirrusColor, a2);
    sun *= 1.0 - a2 * 0.5;

    // Low deck: chunky cumulus, shaded cores and rims lit toward the sun.
    float t1 = deckDistance(dy, height);
    vec2 uv = (uCamPos.xz + d.xz * t1) * CLOUD_UV_SCALE + uCloudOffset;
    float n = cloudField(uv);
    float thr = uCloudThreshold;
    float dens = smoothstep(thr, thr + 0.085, n);
    if (dens > 0.001) {
      vec2 toSun = uSkySunDir.xz / max(length(uSkySunDir.xz), 0.25);
      float nSun = cloudFieldLow(uv + toSun * 0.03);
      float rim = clamp((n - nSun) * 5.0 + 0.45, 0.0, 1.0);
      // Thin edges let the light through; thick cores are lit only on the side facing the sun.
      float core = smoothstep(thr + 0.02, thr + 0.24, n);
      float light = 1.0 - core * (1.0 - rim * 0.7);
      // One soft step keeps the shading to flat washes instead of a smooth airbrush.
      light = mix(light, smoothstep(0.35, 0.7, light), 0.6);
      // With the sun on the horizon only the clouds on its side of the sky still catch it.
      float sunSide = dot(d.xz, toSun) / max(length(d.xz), 0.2) * 0.5 + 0.5;
      float lowSun = 1.0 - smoothstep(0.0, 0.3, uSkySunDir.y);
      light *= mix(1.0, 0.25 + 0.75 * sunSide * sunSide, lowSun);
      vec3 cc = mix(uCloudShade, uCloudLit, light);
      // A thick deck has dark, heavy bellies; fair-weather cumulus never gets this deep.
      float belly = smoothstep(thr + 0.2, thr + 0.52, n);
      cc = mix(cc, uCloudShade * 0.6, belly * 0.75);
      // Silver lining where a thin edge passes in front of the sun.
      float s = max(sdot, 0.0);
      float s8 = s * s; s8 *= s8; s8 *= s8;
      cc += uSunGlow * (s8 * s8 * (1.0 - core) * 1.6);
      cc += vec3(uFlash) * vec3(0.5, 0.55, 0.7) * (1.0 - 0.5 * core);
      // Overhead the deck is solid; it thins only toward the horizon.
      float fade = exp(-max(t1 - 700.0, 0.0) * 0.0004);
      cloudMask = dens * fade;
      col = mix(col, cc, cloudMask);
    }
  }
  col += sun * (1.0 - cloudMask * 0.94);

  // ---- Low atmosphere: the sky dissolves into the same colour as distant fog ----
  float ry = max(d.y, 0.0) + 0.012;
  float f = (uFogDensity / uFogFalloff) * exp(-uFogFalloff * max(uCamPos.y - uFogBase, 0.0)) / ry;
  float haze = 1.0 - exp(-f * uHaze);
  haze = max(haze, smoothstep(0.0, -0.06, d.y));
  vec3 hz = fogColor(d);
  hz = mix(hz, skyHorizon(d) * 0.62, smoothstep(-0.03, -0.45, d.y));
  col = mix(col, hz, haze * (1.0 - 0.75 * disc));

  // Alpha 0 marks open sky for the god-ray pass (opaque geometry writes 1).
  gl_FragColor = vec4(col, 0.0);
}
`;

export class SkyDome {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly uniforms: SkyUniforms;

  constructor() {
    getNoiseTexture();
    this.uniforms = {
      uCloudLit: { value: new THREE.Color(1, 1, 1) },
      uCloudShade: { value: new THREE.Color(0.5, 0.6, 0.75) },
      uCirrusColor: { value: new THREE.Color(0.9, 0.95, 1) },
      uCirrus: { value: 0.35 },
      uSunDisc: { value: new THREE.Color(12, 11, 9) },
      uSunSize: { value: 0.028 },
      uMoonDisc: { value: new THREE.Color(1.2, 1.3, 1.6) },
      uMoonSize: { value: 0.045 },
      uStars: { value: 0 },
      uStarMat: { value: new THREE.Matrix3() },
      uHaze: { value: 0.5 },
    };
    const material = new THREE.ShaderMaterial({
      name: 'SkyDome',
      uniforms: { ...sharedUniforms, ...this.uniforms } as unknown as Record<string, THREE.IUniform>,
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.DoubleSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
      toneMapped: false,
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = 'SkyDome';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    // Last of the opaque pass: hidden pixels are rejected by the depth test, and
    // every transparent object (water, VFX, particles) still draws over the sky.
    this.mesh.renderOrder = 1e6;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
