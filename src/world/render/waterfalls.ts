// Waterfalls and mist.
//
// Every Waterfall entry becomes a sheet that leaves the lip at the upper water level,
// arcs out and down (hugging the rock where the rock is in the way) and ends in the
// water below. All sheets share one mesh. Streaks are a noise pattern scrolled in
// "seconds since the lip", so they stretch as the water accelerates.
//
// Mist is one instanced mesh of soft camera-facing puffs with stateless animation:
// at the foot of each fall, rising as steam off hot springs, steam and vent points
// of interest, and as thin smoke from vent cones.

import * as THREE from 'three';
import type { Quality } from '../../core/settings';
import {
  GLSL_STYLIZED, GLSL_SUN_SHADOW_PARS_FRAGMENT, GLSL_SUN_SHADOW_PARS_VERTEX, litShaderMaterial,
} from '../../render/materials';
import { RENDER_ORDER } from '../../render/shared';
import { makeRng } from '../../core/math';
import { FluidKind, type IWorldQuery, type WorldData } from '../api';
import { PROP_BASE } from '../gen/props';
import { BODY_MAX, GLSL_WORLD_TEXTURES, type WorldTextures } from './heightmap';

// ---------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------

const FALL_VERT = /* glsl */ `
${GLSL_SUN_SHADOW_PARS_VERTEX}
uniform float uBodyOffset[${BODY_MAX}];
attribute vec4 aFall;   // x: across 0..1, y: seconds since the lip, z: 0 at the lip .. 1 at the foot, w: width (m)
attribute vec3 aOut;    // xz: direction the water falls toward, y: id of the body that feeds the fall
varying vec3 vWorldPos;
varying vec4 vFall;
varying vec3 vOut;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  // The lip follows the level of the water that feeds it.
  float src = uBodyOffset[int(aOut.y + 0.5)];
  wp.y += src * (1.0 - aFall.z);
  vWorldPos = wp.xyz;
  vFall = aFall;
  vOut = vec3(aOut.x, src, aOut.z);
  sunShadowVertex(wp.xyz, vec3(aOut.x, 0.0, aOut.z));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FALL_FRAG = /* glsl */ `
${GLSL_STYLIZED}
${GLSL_SUN_SHADOW_PARS_FRAGMENT}
${GLSL_WORLD_TEXTURES}
varying vec3 vWorldPos;
varying vec4 vFall;
varying vec3 vOut;
void main() {
  vec3 wp = vWorldPos;
  // Stop at the surface of the water below (which may rise and fall).
  vec2 wm = texture2D(uWaterMap, worldUv(wp.xz)).rg;
  float surface = wm.g != 0.0 ? wm.r + uBodyOffset[int(abs(wm.g) + 0.5)] : -1000.0;
  if (vFall.z > 0.5 && wp.y < surface - 0.05) discard;

  float across = vFall.x * vFall.w;
  float t = vFall.y - uTime;
  vec4 n1 = texture2D(uNoise, vec2(across * 0.19, t * 0.21));
  vec4 n2 = texture2D(uNoise, vec2(across * 0.47 + 0.37, t * 0.38 + n1.g * 0.1));
  float streak = n1.r * 0.5 + n2.g * 0.5;
  // The sheet is whole at the lip and tears into strands as it falls.
  float torn = smoothstep(0.2, 1.0, vFall.z);
  float body = smoothstep(0.26 + 0.14 * torn, 0.5 + 0.08 * torn, streak);
  float white = smoothstep(0.44, 0.6, streak) * (0.55 + 0.45 * torn);
  // Ragged sides: strands peel away from the edges as it falls.
  float side = min(vFall.x, 1.0 - vFall.x) * vFall.w;
  float edge = smoothstep(0.0, 0.35 + 0.75 * torn, side + (n2.r - 0.5) * (0.3 + 0.9 * torn));
  // Foam where the fall meets the water, and a pale lip.
  float foot = smoothstep(0.84, 1.0, vFall.z + (n2.a - 0.5) * 0.12);
  float lip = 1.0 - smoothstep(0.0, 0.1, vFall.z);

  vec3 water = mix(vec3(0.5, 0.69, 0.8), vec3(0.8, 0.9, 0.95), smoothstep(0.3, 0.6, streak));
  vec3 albedo = mix(water, vec3(0.96, 0.98, 0.98), clamp(white + foot + lip * 0.35, 0.0, 1.0));
  vec3 N = normalize(vec3(vOut.x, 0.55, vOut.z));
  vec3 V = normalize(uCamPos - wp);
  vec3 col = stylizedLightRim(albedo, N, V, wp, sunShadow(wp), 0.0);
  float alpha = edge * mix(0.4 + 0.55 * body, 1.0, foot) * mix(1.0, 0.22 + 0.78 * max(body, white), torn);
  // A fall whose source has drained away runs dry.
  alpha *= 1.0 - smoothstep(0.25, 1.2, -vOut.y);
  gl_FragColor = vec4(applyFog(col, wp), alpha);
}
`;

interface FallFoot { x: number; y: number; z: number; width: number; height: number }

function buildFalls(world: WorldData, query: IWorldQuery, feet: FallFoot[]): THREE.BufferGeometry | null {
  const pos: number[] = [], fall: number[] = [], out: number[] = [], idx: number[] = [];
  const G = 9.8, SPEED = 2.6, STEP = 0.3;
  const res = world.res, half = world.size / 2;
  const bodyAt = (x: number, z: number): number => {
    const ix = Math.min(res - 1, Math.max(0, Math.round((x + half) / world.cell)));
    const iz = Math.min(res - 1, Math.max(0, Math.round((z + half) / world.cell)));
    return world.fluidBody[iz * res + ix];
  };
  for (const f of world.waterfalls) {
    const drop = f.topY - f.bottomY;
    if (!(drop > 0.2) || !(f.width > 0.1)) continue;
    const dx = -Math.sin(f.yaw), dz = -Math.cos(f.yaw);
    const rx = -dz, rz = dx;
    const groundAt = (d: number): number => {
      // Highest ground across the sheet, so it rides over the rock rather than through it.
      let g = -Infinity;
      for (let k = -1; k <= 1; k++) {
        const o = k * f.width * 0.32;
        g = Math.max(g, query.heightAt(f.x + dx * d + rx * o, f.z + dz * d + rz * o));
      }
      return g;
    };
    // The lip: where the ground first drops clear of the upper water level.
    let lip = 0;
    for (let d = -5; d <= 6; d += 0.25) {
      if (groundAt(d) < f.topY - 0.45) { lip = d; break; }
    }
    // Which body feeds it: look upstream of the lip.
    let source = 0;
    for (let d = lip - 0.5; d >= lip - 8 && source === 0; d -= 0.75) source = bodyAt(f.x + dx * d, f.z + dz * d);

    const base = pos.length / 3;
    let rows = 0;
    let d = lip - 1.4;
    let py = f.topY + 0.04;
    let endD = d, endY = py;
    const path: number[] = []; // d, y, seconds
    for (let guard = 0; guard < 400; guard++) {
      const t = Math.max(0, d - lip + 0.2) / SPEED;
      let y = f.topY + 0.04 - 0.5 * G * t * t;
      y = Math.max(y, groundAt(d) + 0.14);
      const done = y <= f.bottomY - 0.2 || (guard > 8 && y <= f.bottomY + 0.05);
      if (done) y = Math.min(y, f.bottomY - 0.2);
      // Scroll coordinate: time along the path at the local speed of the water.
      const speed = Math.max(SPEED, G * t);
      const seconds = rows === 0 ? 0 : path[path.length - 1] + Math.hypot(STEP, y - py) / speed;
      path.push(d, y, seconds);
      rows++;
      py = y; endD = d; endY = y;
      if (done) break;
      d += STEP;
    }
    if (rows < 2) continue;
    for (let r = 0; r < rows; r++) {
      const pd = path[r * 3], y = path[r * 3 + 1], seconds = path[r * 3 + 2];
      const frac = Math.min(1, Math.max(0, (f.topY - y) / (drop + 0.2)));
      // The sheet spreads a little as it falls.
      const w = f.width * (1 + 0.12 * frac);
      for (let sIdx = 0; sIdx < 2; sIdx++) {
        const u = sIdx;
        const o = (u - 0.5) * w;
        pos.push(f.x + dx * pd + rx * o, y, f.z + dz * pd + rz * o);
        fall.push(u, seconds, frac, w);
        out.push(dx, source, dz);
      }
      if (r > 0) {
        const a = base + (r - 1) * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    feet.push({ x: f.x + dx * endD, y: Math.max(endY, f.bottomY), z: f.z + dz * endD, width: f.width, height: drop });
  }
  if (idx.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aFall', new THREE.Float32BufferAttribute(fall, 4));
  g.setAttribute('aOut', new THREE.Float32BufferAttribute(out, 3));
  g.setIndex(idx);
  g.computeBoundingBox();
  g.boundingBox!.min.y -= 14;
  g.boundingSphere = g.boundingBox!.getBoundingSphere(new THREE.Sphere());
  return g;
}

// ---------------------------------------------------------------------------
// Mist
// ---------------------------------------------------------------------------

const MIST_VERT = /* glsl */ `
uniform float uTime;
uniform vec3 uCamPos;
uniform vec4 uWind;
attribute vec3 aOrigin;
attribute vec4 aPuff;   // x: seed, y: spread radius, z: rise (m), w: size (m)
attribute vec3 aLook;   // x: darkness (0 steam .. 1 smoke), y: lifetime (s), z: opacity
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec4 vLook;     // x: darkness, y: alpha, z: seed, w: age
void main() {
  float seed = aPuff.x;
  float age = fract(uTime / aLook.y + seed);
  float a = seed * 61.7;
  float r2 = fract(seed * 17.3);
  vec3 p = aOrigin;
  p.xz += vec2(cos(a), sin(a)) * (aPuff.y * sqrt(r2) * (0.6 + 0.8 * age));
  p.y += aPuff.z * (age * (1.6 - 0.6 * age));
  p.xz += uWind.xy * (uWind.z * age * age * (1.5 + aPuff.z * 0.6));
  float size = aPuff.w * (0.45 + 1.1 * age) * (0.8 + 0.4 * fract(seed * 7.9));
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 wp = p + (right * position.x + up * position.y) * size;
  float alpha = smoothstep(0.0, 0.18, age) * (1.0 - smoothstep(0.45, 1.0, age)) * aLook.z;
  // Never let a puff slap the lens.
  alpha *= smoothstep(1.5, 8.0, distance(p, uCamPos));
  vUv = position.xy;
  vWorldPos = wp;
  vLook = vec4(aLook.x, alpha, seed, age);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const MIST_FRAG = /* glsl */ `
${GLSL_STYLIZED}
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec4 vLook;
void main() {
  float d = length(vUv);
  if (d > 1.0 || vLook.y < 0.004) discard;
  vec4 n = texture2D(uNoise, vUv * 0.21 + vLook.z * vec2(3.1, 7.3) + vec2(0.0, -vLook.w * 0.12));
  float soft = smoothstep(1.0, 0.25, d + (n.r - 0.5) * 0.55);
  // Lit like a little cloud: sky from all sides, sun on top, a cooler core.
  float top = 0.5 + 0.5 * vUv.y;
  vec3 steam = uAmbient * 1.15 + uSunColor * (0.5 * top * mix(1.0, cloudShadow(vWorldPos), 0.8)) + uHorizon * 0.12;
  vec3 smoke = steam * vec3(0.5, 0.47, 0.46) + vec3(0.22, 0.06, 0.01) * (1.0 - vLook.w) * (1.0 - vLook.w);
  vec3 col = mix(steam * 0.92, smoke, vLook.x);
  gl_FragColor = vec4(applyFog(col, vWorldPos), soft * vLook.y);
}
`;

interface Emitter {
  x: number; y: number; z: number;
  spread: number; rise: number; size: number;
  count: number; dark: number; life: number; opacity: number;
}

function collectEmitters(world: WorldData, query: IWorldQuery, feet: FallFoot[]): Emitter[] {
  const out: Emitter[] = [];
  for (const f of feet) {
    const k = Math.sqrt(f.height);
    out.push({
      x: f.x, y: f.y + 0.3, z: f.z, spread: f.width * 0.55, rise: 0.8 + k * 0.9, size: 1.1 + k * 0.55,
      count: Math.min(12, Math.max(3, Math.round((f.width * k) / 3.2))), dark: 0, life: 5.5, opacity: 0.5,
    });
  }
  // Steam off the hot springs: a few sources spread over each spring's surface.
  const res = world.res, half = world.size / 2;
  const rng = makeRng((world.seed | 0) ^ 0x51ea3);
  const cells = new Map<number, number[]>();
  for (let i = 0; i < world.fluidBody.length; i++) {
    const id = world.fluidBody[i];
    if (id > 0 && world.fluidBodies[id - 1]?.kind === FluidKind.Spring) {
      const list = cells.get(id);
      if (list) list.push(i);
      else cells.set(id, [i]);
    }
  }
  for (const list of cells.values()) {
    const sources = Math.min(7, Math.max(2, Math.round((list.length * world.cell * world.cell) / 45)));
    for (let k = 0; k < sources; k++) {
      const i = list[Math.floor(rng.next() * list.length)];
      out.push({
        x: -half + (i % res) * world.cell, y: world.fluidLevel[i] + 0.2, z: -half + Math.floor(i / res) * world.cell,
        spread: 1.7, rise: 5.2, size: 2.3, count: 4, dark: 0, life: 8, opacity: 0.55,
      });
    }
  }
  for (const poi of world.pois) {
    if (poi.kind === 'steam') out.push({ x: poi.x, y: poi.y + 0.3, z: poi.z, spread: Math.max(1, poi.r * 0.5), rise: 5, size: 2.2, count: 7, dark: 0, life: 8, opacity: 0.4 });
    else if (poi.kind === 'vent') out.push({ x: poi.x, y: poi.y + 0.3, z: poi.z, spread: Math.max(0.6, poi.r * 0.3), rise: 8, size: 1.7, count: 5, dark: 0.5, life: 7, opacity: 0.24 });
    else if (poi.kind === 'geyser') out.push({ x: poi.x, y: poi.y + 0.2, z: poi.z, spread: 0.7, rise: 3, size: 1.3, count: 3, dark: 0, life: 6, opacity: 0.3 });
  }
  for (const p of world.props) {
    if (p.kind !== 'ventCone') continue;
    out.push({
      x: p.x, y: p.y + PROP_BASE.ventCone.h * p.s * p.sy * 0.9, z: p.z, spread: 0.5 * p.s, rise: 7 + 2 * p.s, size: 1.5 * p.s,
      count: 4, dark: 0.75, life: 9, opacity: 0.26,
    });
  }
  void query;
  return out;
}

function buildMist(emitters: Emitter[], scale: number, seed: number): THREE.InstancedBufferGeometry | null {
  const rng = makeRng(seed ^ 0x9e3779b1);
  let total = 0;
  for (const e of emitters) total += Math.max(1, Math.round(e.count * scale));
  if (total === 0) return null;
  const origin = new Float32Array(total * 3), puff = new Float32Array(total * 4), look = new Float32Array(total * 3);
  let k = 0;
  for (const e of emitters) {
    const n = Math.max(1, Math.round(e.count * scale));
    for (let i = 0; i < n; i++, k++) {
      origin[k * 3] = e.x; origin[k * 3 + 1] = e.y; origin[k * 3 + 2] = e.z;
      puff[k * 4] = (i + rng.next()) / n;
      puff[k * 4 + 1] = e.spread;
      puff[k * 4 + 2] = e.rise * (0.8 + 0.4 * rng.next());
      puff[k * 4 + 3] = e.size;
      look[k * 3] = e.dark;
      look[k * 3 + 1] = e.life * (0.85 + 0.3 * rng.next());
      look[k * 3 + 2] = e.opacity;
    }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(origin, 3));
  g.setAttribute('aPuff', new THREE.InstancedBufferAttribute(puff, 4));
  g.setAttribute('aLook', new THREE.InstancedBufferAttribute(look, 3));
  g.instanceCount = total;
  return g;
}

const MIST_SCALE: Record<Quality, number> = { low: 0.45, medium: 0.75, high: 1 };

export class Waterfalls {
  readonly group = new THREE.Group();
  private readonly fallMaterial: THREE.ShaderMaterial;
  private readonly mistMaterial: THREE.ShaderMaterial;
  private readonly falls: THREE.Mesh | null = null;
  private mist: THREE.Mesh | null = null;
  private readonly emitters: Emitter[];
  private readonly seed: number;
  private quality: Quality;

  constructor(world: WorldData, query: IWorldQuery, tex: WorldTextures, bodyOffsets: { value: Float32Array }, quality: Quality) {
    this.group.name = 'Waterfalls';
    this.quality = quality;
    this.seed = world.seed | 0;
    this.fallMaterial = litShaderMaterial({
      name: 'Waterfall',
      vertexShader: FALL_VERT,
      fragmentShader: FALL_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uAlbedoMap: { value: tex.albedo },
        uCliffMap: { value: tex.cliff },
        uSurfMap: { value: tex.surf },
        uNormalMap: { value: tex.normal },
        uWaterMap: { value: tex.water },
        uBodyOffset: bodyOffsets,
      },
    });
    this.mistMaterial = litShaderMaterial({
      name: 'Mist',
      vertexShader: MIST_VERT,
      fragmentShader: MIST_FRAG,
      transparent: true,
      depthWrite: false,
    });
    const feet: FallFoot[] = [];
    const geometry = buildFalls(world, query, feet);
    if (geometry) {
      this.falls = new THREE.Mesh(geometry, this.fallMaterial);
      this.falls.name = 'Waterfalls';
      this.falls.matrixAutoUpdate = false;
      this.falls.receiveShadow = true;
      this.falls.renderOrder = RENDER_ORDER.water + 2;
      this.group.add(this.falls);
    }
    this.emitters = collectEmitters(world, query, feet);
    this.buildMist();
  }

  private buildMist(): void {
    if (this.mist) {
      this.mist.geometry.dispose();
      this.mist.removeFromParent();
      this.mist = null;
    }
    const geometry = buildMist(this.emitters, MIST_SCALE[this.quality], this.seed);
    if (!geometry) return;
    this.mist = new THREE.Mesh(geometry, this.mistMaterial);
    this.mist.name = 'Mist';
    this.mist.frustumCulled = false;
    this.mist.matrixAutoUpdate = false;
    this.mist.renderOrder = RENDER_ORDER.water + 3;
    this.group.add(this.mist);
  }

  setQuality(quality: Quality): void {
    if (quality === this.quality) return;
    this.quality = quality;
    this.buildMist();
  }

  dispose(): void {
    this.falls?.geometry.dispose();
    this.mist?.geometry.dispose();
    this.fallMaterial.dispose();
    this.mistMaterial.dispose();
    this.group.removeFromParent();
  }
}
