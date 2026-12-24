// Tumbling 3D chunks (rock, ice, cinders): one instanced, opaque, depth-writing draw call.
// Fully stateless: the vertex shader solves the ballistic path and up to three bounces
// from the spawn data, so a thousand chunks cost no CPU after they are thrown.

import * as THREE from 'three';
import { ELEMENT_COLORS, RENDER_ORDER, sharedUniforms } from '../shared';
import { GLSL_VFX_VERTEX } from './glsl';
import { rockChunkData } from './geometry';
import { colorInto, VFX_MAX, type ColorLike, type Range, type Vec3like } from './types';

export interface DebrisDef {
  pos: Vec3like;
  /** Number of chunks (scaled by quality). */
  count: number;
  /** Throw axis. Default +Y. */
  dir?: Vec3like;
  /** Cone half-angle around `dir`, radians. Default 1.0. */
  spread?: number;
  /** Launch speed, m/s. Default [4, 9]. */
  speed?: Range;
  /** Chunk radius in metres. Default [0.07, 0.2]. */
  size?: Range;
  /** Seconds before a chunk sinks away. Default [2.2, 3.6]. */
  life?: Range;
  /** Surface colour (lit by the scene). Default earth body. */
  color?: ColorLike;
  /** Random darkening per chunk, 0–1. Default 0.35. */
  variance?: number;
  /** Self-illumination as a multiple of `color` (hot cinders, glowing ice). Default 0. */
  glow?: number;
  /** Ground restitution 0–1. Default 0.38. */
  bounce?: number;
  /** Tumble speed, rad/s. Default [4, 13]. */
  spin?: Range;
  /** Random spawn offset radius, metres. Default 0.15. */
  jitter?: number;
  /** Velocity added to every chunk. */
  velocity?: Vec3like;
}

const STRIDE = 20;
const VARIANTS = 4;

const VERT = /* glsl */ `
${GLSL_VFX_VERTEX}
attribute float aVariant;
attribute vec4 aPosSpawn;   // xyz, spawn time
attribute vec4 aVelLife;    // xyz, life
attribute vec4 aAxisSize;   // tumble axis, radius
attribute vec4 aTint;       // rgb, variant
attribute vec4 aMisc;       // floorY, bounce, spin, glow
varying vec3 vWorld;
varying vec3 vTint;
varying float vGlow;
varying vec4 vFog;
void main() {
  float t = uT - aPosSpawn.w;
  float life = aVelLife.w;
  float k = t / life;
  if (k < 0.0 || k >= 1.0 || abs(aVariant - aTint.a) > 0.5) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  float size = aAxisSize.w * smoothstep(0.0, 0.05, t);
  float restH = size * 0.5;
  float floorY = vfxGroundY(aPosSpawn.xz, aMisc.x);
  float gg = 9.81;
  float rest = aMisc.y;
  float y0 = max(aPosSpawn.y - floorY - restH, 0.0);
  float vy = aVelLife.y;
  vec2 hp = aPosSpawn.xz;
  vec2 hv = aVelLife.xz;
  float tt = t;
  float landed = 0.0;
  for (int i = 0; i < 4; i++) {
    float disc = sqrt(vy * vy + 2.0 * gg * y0);
    float tl = (vy + disc) / gg;
    if (tt < tl) break;
    hp += hv * tl;
    tt -= tl;
    y0 = 0.0;
    if (i == 3 || disc * rest < 0.7) { landed = 1.0; break; }
    vy = disc * rest;
    hv *= 0.6;
    rest *= 0.7;
  }
  vec3 c;
  float airT = t;
  if (landed > 0.5) {
    airT = t - tt;
    c = vec3(hp.x, floorY + restH, hp.y);
  } else {
    c = vec3(hp.x + hv.x * tt, floorY + restH + y0 + vy * tt - 0.5 * gg * tt * tt, hp.y + hv.y * tt);
  }
  // sink into the ground and shrink at the end of life
  float gone = smoothstep(0.82, 1.0, k);
  c.y -= gone * size * 1.3;
  size *= 1.0 - gone * 0.5;

  // Rodrigues rotation about the tumble axis
  float ang = aMisc.z * airT + aPosSpawn.w * 3.7;
  vec3 ax = aAxisSize.xyz;
  vec3 p = position;
  float cs = cos(ang), sn = sin(ang);
  p = p * cs + cross(ax, p) * sn + ax * dot(ax, p) * (1.0 - cs);
  vec3 world = c + p * size;
  vWorld = world;
  vTint = aTint.rgb;
  vGlow = aMisc.w;
  vFog = vfxFog(world);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform vec3 uShadowTint;
varying vec3 vWorld;
varying vec3 vTint;
varying float vGlow;
varying vec4 vFog;
void main() {
  vec3 N = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  vec3 V = normalize(cameraPosition - vWorld);
  if (dot(N, V) < 0.0) N = -N;
  float term = smoothstep(0.42, 0.58, dot(N, uSunDir) * 0.5 + 0.5);
  vec3 light = mix(uAmbient * 0.75 + uShadowTint * 0.3, uAmbient + uSunColor, term);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.35 * clamp(N.y, 0.0, 1.0);
  // darker, more saturated underside
  float grad = 0.78 + 0.22 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 col = vTint * light * grad + uAmbient * rim + vTint * vGlow * (0.6 + 0.8 * pow(1.0 - max(dot(N, V), 0.0), 2.0));
  gl_FragColor = vec4(mix(col, vFog.rgb, vFog.w), 1.0);
}
`;

const tmp = new THREE.Color();

export class DebrisSystem {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly data: Float32Array;
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private capacity: number;
  private countScale = 1;
  private cursor = 0;
  private highWater = 0;
  private lastDeath = -1;

  constructor(private readonly groundHeight: (x: number, z: number) => number, private readonly uT: { value: number }) {
    const max = VFX_MAX.debris;
    this.capacity = max;
    this.data = new Float32Array(max * STRIDE);
    for (let i = 0; i < max; i++) { this.data[i * STRIDE + 3] = -1e6; this.data[i * STRIDE + 7] = 1; }
    // merge the four chunk variants; each instance shows one
    const pos: number[] = [], variant: number[] = [], idx: number[] = [];
    for (let v = 0; v < VARIANTS; v++) {
      const { verts, faces } = rockChunkData(v);
      const base = pos.length / 3;
      for (const p of verts) { pos.push(p[0], p[1], p[2]); variant.push(v); }
      for (const f of faces) idx.push(base + f[0], base + f[1], base + f[2]);
    }
    const g = this.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('aVariant', new THREE.BufferAttribute(new Float32Array(variant), 1));
    g.setIndex(idx);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE, 1);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    const names = ['aPosSpawn', 'aVelLife', 'aAxisSize', 'aTint', 'aMisc'];
    for (let i = 0; i < names.length; i++) g.setAttribute(names[i], new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4));
    g.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      uniforms: { ...sharedUniforms, uT },
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.name = 'vfx-debris';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = RENDER_ORDER.opaque;
    this.mesh.visible = false;
  }

  setBudget(capacity: number, countScale: number): void {
    this.capacity = Math.min(capacity, VFX_MAX.debris);
    this.countScale = countScale;
    if (this.cursor >= this.capacity) this.cursor = 0;
    if (this.highWater > this.capacity) this.highWater = this.capacity;
    this.geometry.instanceCount = this.highWater;
  }

  setHeightMapEnabled(on: boolean): void {
    const has = this.material.defines.VFX_HEIGHTMAP !== undefined;
    if (on === has) return;
    if (on) this.material.defines.VFX_HEIGHTMAP = ''; else delete this.material.defines.VFX_HEIGHTMAP;
    this.material.needsUpdate = true;
  }

  throw(def: DebrisDef): void {
    const cap = this.capacity;
    if (cap <= 0) return;
    const now = this.uT.value;
    const count = Math.min(cap, Math.max(1, Math.round(def.count * this.countScale)));
    let dx = 0, dy = 1, dz = 0;
    if (def.dir) { const l = Math.hypot(def.dir.x, def.dir.y, def.dir.z); if (l > 1e-6) { dx = def.dir.x / l; dy = def.dir.y / l; dz = def.dir.z / l; } }
    let ux: number, uy: number, uz: number;
    if (Math.abs(dy) < 0.99) { const l = Math.hypot(dz, dx); ux = dz / l; uy = 0; uz = -dx / l; } else { ux = 1; uy = 0; uz = 0; }
    const wx = dy * uz - dz * uy, wy = dz * ux - dx * uz, wz = dx * uy - dy * ux;
    const cosOuter = Math.cos(Math.min(Math.PI, def.spread ?? 1.0));
    const sp = def.speed ?? DEF_SPEED, sz = def.size ?? DEF_SIZE, lf = def.life ?? DEF_LIFE, sn = def.spin ?? DEF_SPIN;
    const s0 = typeof sp === 'number' ? sp : sp[0], s1 = typeof sp === 'number' ? sp : sp[1];
    const z0 = typeof sz === 'number' ? sz : sz[0], z1 = typeof sz === 'number' ? sz : sz[1];
    const l0 = typeof lf === 'number' ? lf : lf[0], l1 = typeof lf === 'number' ? lf : lf[1];
    const n0 = typeof sn === 'number' ? sn : sn[0], n1 = typeof sn === 'number' ? sn : sn[1];
    colorInto(def.color ?? ELEMENT_COLORS.earth.body, tmp);
    const variance = def.variance ?? 0.35;
    const jitter = def.jitter ?? 0.15;
    const bounce = def.bounce ?? 0.38;
    const g = 9.81;
    const iv = def.velocity;
    const d = this.data;
    const start = this.cursor;
    for (let i = 0; i < count; i++) {
      const o = this.cursor * STRIDE;
      this.cursor = (this.cursor + 1) % cap;
      const cosT = cosOuter + Math.random() * (1 - cosOuter);
      const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
      const phi = Math.random() * 6.283185307;
      const cu = Math.cos(phi) * sinT, cw = Math.sin(phi) * sinT;
      const speed = s0 + Math.random() * (s1 - s0);
      const vx = (dx * cosT + ux * cu + wx * cw) * speed + (iv ? iv.x : 0);
      const vy = (dy * cosT + uy * cu + wy * cw) * speed + (iv ? iv.y : 0);
      const vz = (dz * cosT + uz * cu + wz * cw) * speed + (iv ? iv.z : 0);
      const px = def.pos.x + (Math.random() * 2 - 1) * jitter;
      let py = def.pos.y + (Math.random() * 2 - 1) * jitter;
      const pz = def.pos.z + (Math.random() * 2 - 1) * jitter;
      // floor at the predicted landing spot
      const here = this.groundHeight(px, pz);
      const h = Math.max(py - here, 0);
      const tl = (vy + Math.sqrt(vy * vy + 2 * g * h)) / g;
      const floorY = this.groundHeight(px + vx * tl, pz + vz * tl);
      if (py < floorY) py = floorY;
      const size = z0 + Math.random() * (z1 - z0);
      const life = l0 + Math.random() * (l1 - l0);
      // random unit tumble axis
      const az = Math.random() * 2 - 1, aphi = Math.random() * 6.283185307, ar = Math.sqrt(1 - az * az);
      const shade = 1 - Math.random() * variance;
      d[o] = px; d[o + 1] = py; d[o + 2] = pz; d[o + 3] = now;
      d[o + 4] = vx; d[o + 5] = vy; d[o + 6] = vz; d[o + 7] = life;
      d[o + 8] = Math.cos(aphi) * ar; d[o + 9] = Math.sin(aphi) * ar; d[o + 10] = az; d[o + 11] = size;
      d[o + 12] = tmp.r * shade; d[o + 13] = tmp.g * shade; d[o + 14] = tmp.b * shade; d[o + 15] = Math.floor(Math.random() * VARIANTS);
      d[o + 16] = floorY; d[o + 17] = bounce; d[o + 18] = (n0 + Math.random() * (n1 - n0)) * (Math.random() < 0.5 ? -1 : 1); d[o + 19] = def.glow ?? 0;
      if (now + life > this.lastDeath) this.lastDeath = now + life;
    }
    this.highWater = Math.min(cap, Math.max(this.highWater, start + count));
    this.geometry.instanceCount = this.highWater;
    if (start + count <= cap) this.buffer.addUpdateRange(start * STRIDE, count * STRIDE);
    else {
      this.buffer.addUpdateRange(start * STRIDE, (cap - start) * STRIDE);
      this.buffer.addUpdateRange(0, (start + count - cap) * STRIDE);
    }
    this.buffer.needsUpdate = true;
  }

  update(now: number): void { this.mesh.visible = now < this.lastDeath; }

  countLive(now: number): number {
    let n = 0;
    const d = this.data;
    for (let i = 0; i < this.highWater; i++) { const s = d[i * STRIDE + 3]; if (now >= s && now < s + d[i * STRIDE + 7]) n++; }
    return n;
  }

  rebase(shift: number): void {
    const d = this.data;
    for (let i = 0; i < this.highWater; i++) d[i * STRIDE + 3] -= shift;
    this.lastDeath -= shift;
    this.buffer.clearUpdateRanges();
    this.buffer.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

const DEF_SPEED: Range = [4, 9];
const DEF_SIZE: Range = [0.07, 0.2];
const DEF_LIFE: Range = [2.2, 3.6];
const DEF_SPIN: Range = [4, 13];
