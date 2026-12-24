// Materials for avatars: an injected factory with a shared cache, per-avatar
// tint copies, and the inverted-hull outline shader.

import * as THREE from 'three';
import type { MaterialFactory, MaterialOpts } from './types';

/** Default factory: a flat-shaded Lambert material (the game injects its stylised one instead). */
export const defaultMaterialFactory: MaterialFactory = (o: MaterialOpts): THREE.Material =>
  new THREE.MeshLambertMaterial({
    color: o.color,
    emissive: o.emissive ?? 0x000000,
    emissiveIntensity: o.emissiveIntensity ?? 1,
    flatShading: o.flatShading ?? true,
    vertexColors: o.vertexColors ?? false,
    transparent: o.transparent ?? false,
    opacity: o.opacity ?? 1,
    side: o.side ?? THREE.FrontSide,
  });

const caches = new WeakMap<MaterialFactory, Map<string, THREE.Material>>();

const keyOf = (o: MaterialOpts): string =>
  `${o.color}|${o.emissive ?? 0}|${o.emissiveIntensity ?? 1}|${o.flatShading ?? true}|${o.vertexColors ?? false}|${o.transparent ?? false}|${o.opacity ?? 1}|${o.side ?? 0}`;

/** Shared material for an option set: every avatar built with the same factory gets the same instance. */
export function sharedMaterial(factory: MaterialFactory, o: MaterialOpts): THREE.Material {
  let cache = caches.get(factory);
  if (!cache) {
    cache = new Map();
    caches.set(factory, cache);
  }
  const k = keyOf(o);
  let m = cache.get(k);
  if (!m) {
    m = factory(o);
    cache.set(k, m);
  }
  return m;
}

export const BODY_OPTS: MaterialOpts = { color: 0xffffff, vertexColors: true, flatShading: true };
export const CLOTH_OPTS: MaterialOpts = { color: 0xffffff, vertexColors: true, flatShading: true, side: THREE.DoubleSide };
export const glowOpts = (color: number, intensity = 2): MaterialOpts => ({ color, emissive: color, emissiveIntensity: intensity, flatShading: true });

interface Tintable {
  color?: THREE.Color;
  emissive?: THREE.Color;
  emissiveIntensity?: number;
}

const _tint = new THREE.Color();

/**
 * Pushes a material toward a flat tint colour: the lit colour is scaled down and
 * the tint is added as emissive. Works on any material with `color` and
 * `emissive` (Lambert-derived materials); others are left untouched.
 */
export function applyTint(mat: THREE.Material, color: number, amount: number): void {
  const t = mat as unknown as Tintable;
  if (t.color && (t.color as THREE.Color).isColor) t.color.setScalar(1 - amount * 0.85);
  if (t.emissive && (t.emissive as THREE.Color).isColor) {
    _tint.setHex(color);
    t.emissive.copy(_tint).multiplyScalar(amount * 0.8);
    if (typeof t.emissiveIntensity === 'number') t.emissiveIntensity = 1;
  }
}

/** Sets the emissive strength of a glow material (Teo's knuckles, held jars). */
export function setGlow(mat: THREE.Material, color: number, intensity: number): void {
  const t = mat as unknown as Tintable;
  if (t.emissive && (t.emissive as THREE.Color).isColor) t.emissive.setHex(color);
  if (typeof t.emissiveIntensity === 'number') t.emissiveIntensity = intensity;
}

const outlineCache = new Map<number, THREE.ShaderMaterial>();

/**
 * Inverted hull: back faces pushed out along smooth normals by a width that grows
 * with distance, so the rim stays a few pixels wide from 2 m to 60 m.
 */
export function outlineMaterial(color: number): THREE.ShaderMaterial {
  let m = outlineCache.get(color);
  if (m) return m;
  m = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uStrength: { value: 1.6 } },
    vertexShader: /* glsl */ `
      attribute vec3 aOutline;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * aOutline);
        float w = clamp(-mv.z * 0.0045, 0.012, 0.16);
        mv.xyz += n * w;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uStrength;
      void main() {
        gl_FragColor = vec4(uColor * uStrength, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
  });
  outlineCache.set(color, m);
  return m;
}
