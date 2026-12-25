// Grass: a ring of instanced blades that follows the camera.
//
// Blades live at fixed pseudo-random points of a square tile that repeats across the
// world; the vertex shader wraps each one to the copy nearest the camera, so blades
// never slide, they only appear at the ring's edge (grown from nothing) as you walk.
// Two tiles are nested: a dense one of short blades underfoot and a sparse one of
// broader tufts reaching further out. One draw call, no shadow pass.
//
// Everything a blade needs comes from the world textures: where grass grows (surf.r),
// the height of the ground, its normal, and its painted colour, so the roots match
// the terrain exactly and the meadow reads as one piece of paint.

import * as THREE from 'three';
import type { Quality } from '../../core/settings';
import {
  GLSL_STYLIZED, GLSL_SUN_SHADOW_PARS_FRAGMENT, GLSL_SUN_SHADOW_PARS_VERTEX, litShaderMaterial,
} from '../../render/materials';
import { QUALITY } from '../../render/renderer';
import { GLSL_SHARED_UNIFORMS } from '../../render/shared';
import { makeRng } from '../../core/math';
import type { WorldData } from '../api';
import { GLSL_WORLD_TEXTURES, type WorldTextures } from './heightmap';
import { GLSL_WORLD_LIGHTS, GLSL_WORLD_SHADOW } from './lighting';
import { GLSL_GROUND_TONE, TERRAIN_NOISE_A, TERRAIN_NOISE_B } from './terrain';

/** Radius (m) of the dense inner ring and the sparse outer ring, and the share of blades in the inner one. */
const RINGS: Record<Quality, { inner: number; outer: number; share: number }> = {
  low: { inner: 12, outer: 28, share: 0.68 },
  medium: { inner: 17, outer: 44, share: 0.62 },
  high: { inner: 21, outer: 60, share: 0.6 },
};

const VERT = /* glsl */ `
${GLSL_SUN_SHADOW_PARS_VERTEX}
${GLSL_SHARED_UNIFORMS}
${GLSL_WORLD_TEXTURES}
${GLSL_WORLD_LIGHTS}
${GLSL_GROUND_TONE}
attribute vec4 aSeed;
attribute float aRing;
uniform vec4 uGrass;        // inner tile, outer tile, inner radius, outer radius
uniform vec2 uGrassCenter;
uniform vec2 uGrassSize;    // blade height, half width
uniform float uInvSize;
varying vec3 vWorldPos;
varying vec3 vColor;
varying vec3 vNormal;
varying float vTip;
varying vec3 vSmallLight;
void main() {
  bool outer = aRing > 0.5;
  float tile = outer ? uGrass.y : uGrass.x;
  float radius = outer ? uGrass.w : uGrass.z;
  vec2 p = mod(aSeed.xy * tile - uGrassCenter + tile * 0.5, tile) + uGrassCenter - tile * 0.5;
  float edge = 1.0 - smoothstep(radius * 0.7, radius, distance(p, uGrassCenter));

  vec2 uv = worldUv(p);
  vec4 nA = texture2D(uNoise, p * ${TERRAIN_NOISE_A.toFixed(4)});
  vec4 nB = texture2D(uNoise, p * ${TERRAIN_NOISE_B.toFixed(4)} + nA.gb * 0.2);
  vec4 surf = texture2D(uSurfMap, uv);
  vec4 paint = texture2D(uWorldPaint, p * uInvSize + 0.5);
  // Patchy cover: thick drifts and thin places, never an even lawn.
  float clump = smoothstep(0.3, 0.52, nB.a * 0.55 + nA.r * 0.62);
  float cover = smoothstep(0.3, 0.75, surf.r) * (0.3 + 0.7 * clump) * (1.0 - paint.r);
  if (aSeed.z > cover || edge < 0.01) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float ground = texture2D(uHeightMap, uv).r;
  vec3 N = terrainNormal(uv);
  vec2 jit = ((nA.gb - 0.5) * 3.4 + (nB.rg - 0.5) * 1.5) * uInvWorld;
  vec4 alb = texture2D(uAlbedoMap, uv + jit);
  vec3 root = groundTone(alb.rgb, surf.r, nA, nB);
  root *= mix(0.7, 1.0, smoothstep(0.0, 0.5, alb.a)) * mix(1.0, 1.09, smoothstep(0.5, 1.0, alb.a));

  float r1 = aSeed.w, r2 = fract(aSeed.w * 7.31 + aSeed.z * 3.17), r3 = fract(aSeed.z * 13.7 + aSeed.w * 5.3);
  float height = uGrassSize.x * (0.5 + 0.95 * r1) * (0.55 + 0.45 * surf.r) * (0.75 + 0.5 * clump) * edge * (outer ? 1.4 : 1.0);
  // Blades right under the lens would only smear across it.
  height *= smoothstep(0.35, 1.3, distance(vec3(p.x, ground, p.y), uCamPos));
  float width = uGrassSize.y * (0.7 + 0.6 * r2) * (outer ? 2.1 : 1.0);

  // Face the camera, each blade with its own twist.
  vec2 toCam = normalize(uCamPos.xz - p + vec2(1e-4));
  float tw = (r3 - 0.5) * 1.5;
  vec2 side = cos(tw) * vec2(-toCam.y, toCam.x) + sin(tw) * toCam;

  // Wind: gusts roll across the meadow as travelling bands of bent, brighter grass.
  float gust = texture2D(uNoise, p * 0.012 - uWind.xy * (uWind.w * 0.035)).r;
  gust = smoothstep(0.3, 0.75, gust);
  float bend = uWind.z * (0.1 + 0.85 * gust) + 0.05 * sin(uWind.w * 4.2 + r1 * 43.0);
  vec2 lean = uWind.xy * bend + (vec2(r2, r3) - 0.5) * 0.55;

  float y = position.y;
  vec3 wp = vec3(p.x, ground, p.y);
  sunShadowVertex(wp, N);
  float len = y * height;
  wp.xz += side * (position.x * width) + lean * (y * len);
  wp.y += len / sqrt(1.0 + dot(lean, lean) * y * y);

  vec3 tip = root * mix(vec3(1.16, 1.12, 0.82), vec3(0.98, 1.1, 0.9), r1) + vec3(0.006, 0.012, 0.0);
  tip *= 1.0 + 0.2 * gust * uWind.z;
  vec3 col = mix(root * 0.72, tip, y) * (0.9 + 0.2 * r3);
  col = mix(col, vec3(0.82, 0.92, 1.0), paint.b * 0.8 * y);
  vColor = col;
  vTip = y;
  vNormal = normalize(N + vec3(lean.x, 0.0, lean.y) * (0.5 * y));
  vWorldPos = wp;
  // Fire, lightning, the lantern and the lamps light the blades as they light the ground under them.
  vSmallLight = worldPointLight(wp, N) + worldLampLight(uv);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const FRAG = /* glsl */ `
${GLSL_STYLIZED}
${GLSL_SUN_SHADOW_PARS_FRAGMENT}
${GLSL_WORLD_SHADOW}
varying vec3 vWorldPos;
varying vec3 vColor;
varying vec3 vNormal;
varying float vTip;
varying vec3 vSmallLight;
void main() {
  vec3 V = normalize(uCamPos - vWorldPos);
  float shadow = worldSunShadow(vWorldPos, 1.5);
  vec3 col = stylizedLightRim(vColor, normalize(vNormal), V, vWorldPos, shadow, 0.12);
  // The sun shining through the blades when you look toward it.
  float back = max(dot(V, -uSunDir), 0.0);
  col += vColor * uSunColor * (back * back * back * 0.4 * vTip * shadow * cloudShadow(vWorldPos));
  col += vColor * vSmallLight;
  gl_FragColor = vec4(applyFog(col, vWorldPos), 1.0);
}
`;

export class Grass {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private geometry: THREE.InstancedBufferGeometry;
  private quality: Quality;
  private readonly forward = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();

  constructor(world: WorldData, tex: WorldTextures, quality: Quality) {
    this.quality = quality;
    this.material = litShaderMaterial({
      name: 'Grass',
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.DoubleSide,
      uniforms: {
        uAlbedoMap: { value: tex.albedo },
        uCliffMap: { value: tex.cliff },
        uSurfMap: { value: tex.surf },
        uNormalMap: { value: tex.normal },
        uWaterMap: { value: tex.water },
        uLampMap: { value: tex.lamp },
        uBodyOffset: { value: new Float32Array(64) },
        uGrass: { value: new THREE.Vector4(40, 100, 20, 50) },
        uGrassCenter: { value: new THREE.Vector2() },
        uGrassSize: { value: new THREE.Vector2(0.3, 0.03) },
        uInvSize: { value: 1 / world.size },
      },
    });
    this.geometry = this.build(quality);
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'Grass';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.receiveShadow = true;
  }

  private build(quality: Quality): THREE.InstancedBufferGeometry {
    const preset = QUALITY[quality];
    const rings = RINGS[quality];
    const count = preset.grassBlades;
    const g = new THREE.InstancedBufferGeometry();
    if (preset.grassBladeTriangles >= 3) {
      g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -0.72, 0.5, 0, 0.72, 0.5, 0, 0, 1, 0], 3));
      g.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
    } else {
      g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 0, 1, 0], 3));
      g.setIndex([0, 1, 2]);
    }
    const seed = new Float32Array(count * 4);
    const ring = new Float32Array(count);
    const rng = makeRng(90210);
    const inner = Math.floor(count * rings.share);
    for (let i = 0; i < count; i++) {
      seed[i * 4] = rng.next();
      seed[i * 4 + 1] = rng.next();
      seed[i * 4 + 2] = rng.next();
      seed[i * 4 + 3] = rng.next();
      ring[i] = i < inner ? 0 : 1;
    }
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    g.setAttribute('aRing', new THREE.InstancedBufferAttribute(ring, 1));
    g.instanceCount = count;
    const u = this.material.uniforms.uGrass.value as THREE.Vector4;
    u.set(rings.inner * 2, rings.outer * 2, rings.inner, rings.outer);
    // Fewer blades on Low are each a little broader, so the ground still reads as covered.
    (this.material.uniforms.uGrassSize.value as THREE.Vector2).set(0.3, preset.grassBladeTriangles >= 3 ? 0.03 : 0.046);
    return g;
  }

  setQuality(quality: Quality): void {
    if (quality === this.quality) return;
    this.quality = quality;
    this.geometry.dispose();
    this.geometry = this.build(quality);
    this.mesh.geometry = this.geometry;
  }

  update(camera: THREE.Camera): void {
    // Centre the ring a little ahead of the camera: more of it is on screen.
    const cam = this.camPos.setFromMatrixPosition(camera.matrixWorld);
    const f = camera.getWorldDirection(this.forward);
    const ahead = RINGS[this.quality].inner * 0.55;
    const l = Math.hypot(f.x, f.z) || 1;
    (this.material.uniforms.uGrassCenter.value as THREE.Vector2).set(cam.x + (f.x / l) * ahead * Math.min(1, l * 2), cam.z + (f.z / l) * ahead * Math.min(1, l * 2));
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.mesh.removeFromParent();
  }
}
