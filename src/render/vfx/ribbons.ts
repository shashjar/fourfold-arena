// Ribbons: pooled camera-facing strips in ONE draw call.
//
// 'trail' mode: push the emitter position every frame; points age, the strip
// tapers and erodes toward its tail. 'strip' mode: push a whole path once
// (slices, wind lines, beams, lightning); the strip draws itself, holds, then
// erodes away as a unit. The same class backs the lightning/beam pool.

import * as THREE from 'three';
import { sharedUniforms } from '../shared';
import { GLSL_VFX_FRAGMENT, GLSL_VFX_VERTEX } from './glsl';
import { colorInto, type ColorLike, type Vec3like } from './types';

export interface RibbonDef {
  /** Full width in metres at the widest point. */
  width: number;
  /** Trail: seconds each point lives. Strip: seconds the strip takes to erode away (after `wipe` and `hold`). */
  life: number;
  /** Body / glow colour. */
  color: ColorLike;
  /** Centreline colour. Default: `color` pushed halfway to white. */
  coreColor?: ColorLike;
  /** HDR multiplier. Default 2. */
  intensity?: number;
  /** Peak opacity. Default 1. */
  alpha?: number;
  /** 0 additive … 1 occluding. Default 0. */
  opaque?: number;
  /** 'trail' follows a moving point; 'strip' is a fixed path pushed once. Default 'trail'. */
  mode?: 'trail' | 'strip';
  /**
   * Where the strip narrows to a point. 'tail' = oldest / first-pushed end, 'head' = newest / last-pushed end,
   * 'both' = lens shape, 'ends' = full width with short pointed ends (beams), 'none' = blunt.
   * Default 'tail' for trails, 'both' for strips.
   */
  taper?: 'tail' | 'head' | 'both' | 'ends' | 'none';
  /** Fraction of the half-width occupied by the hot core, 0–1. Default 0.3. */
  core?: number;
  /** Glow falloff toward the edges: 0.5 broad and flat … 6 tight around the core. Default 1.5. */
  edgePower?: number;
  /** Noise erosion threshold at birth and at death: [0, 1] dissolves fully; negative start = solid for longer. Default [0.05, 1]. */
  erode?: readonly [number, number];
  /** Softness of the eroded edge: small = hard torn edges (wind lines), large = smooth fade. Default 0.25. */
  softness?: number;
  /** Noise repeats per metre along the strip, and across its width. Default [0.3, 0.5]. */
  noiseTile?: readonly [number, number];
  /** Noise scroll toward the tail, tiles per second. Default 0.5. */
  noiseSpeed?: number;
  /** Trail: minimum metres between stored points. Default width × 0.4. */
  minStep?: number;
  /** Strip: seconds at full strength before eroding. Default 0. */
  hold?: number;
  /** Strip: seconds for the strip to draw itself from the first point to the last. Default 0. */
  wipe?: number;
}

/** Returned by `Vfx.ribbon()`. Becomes inert once the ribbon has faded out or its slot was recycled. */
export class RibbonHandle {
  /** @internal */
  constructor(private readonly sys: StripSystem | null, private readonly slot: number, private readonly gen: number) {}
  /** Trail: the emitter's current position (call every frame). Strip: append the next point of the path. */
  push(p: Vec3like): void { this.sys?.push(this.slot, this.gen, p.x, p.y, p.z); }
  /** Change the width from now on. */
  setWidth(w: number): void { this.sys?.setWidth(this.slot, this.gen, w); }
  /** Stop adding points; the ribbon fades out on its own and returns to the pool. */
  end(): void { this.sys?.end(this.slot, this.gen); }
  /** False once the ribbon is gone. */
  get active(): boolean { return this.sys ? this.sys.isLive(this.slot, this.gen) : false; }
}
const DEAD_HANDLE = new RibbonHandle(null, 0, 0);

/** Control points stored per ribbon. */
export const RIBBON_MAX_POINTS = 33;
/** Rendered points per ribbon (trails are subdivided ×2 with Catmull-Rom). */
const RP = 65;
const DYN = 10;      // centre3, tangent3, odo, fade, halfWidth, alpha
const STA = 16;      // colour4, core4, noise4, style4

class Slot {
  active = false;
  gen = 0;
  ended = false;
  strip = false;
  raw = false;
  taper = 0;           // 0 tail, 1 head, 2 both, 3 none, 4 ends
  width = 0.1;
  life = 1;
  hold = 0;
  wipe = 0;
  minStep = 0.05;
  alpha = 1;
  born = 0;
  lastPush = 0;
  count = 0;
  odoTotal = 0;
  readonly pts = new Float32Array(RP * 3);
  readonly birth = new Float32Array(RP);
  readonly odo = new Float32Array(RP);
}

const VERT = /* glsl */ `
${GLSL_VFX_VERTEX}
attribute vec3 aCenter;
attribute vec3 aTangent;
attribute vec4 aDyn;     // odometer (m), fade 0-1, half width, alpha
attribute float aSide;
attribute vec4 aColor;   // rgb (hdr), opaque
attribute vec4 aCore;    // rgb (hdr), core width
attribute vec4 aNoise;   // tile along, tile across, scroll speed, seed
attribute vec4 aStyle;   // erode0, erode1, edge power, softness
varying vec3 vUvw;       // noise u, across (-1..1), fade
varying float vAlpha;
varying vec4 vColor;
varying vec4 vCore;
varying vec4 vNoise;
varying vec4 vStyle;
varying vec4 vFog;
void main() {
  vec4 mv = viewMatrix * vec4(aCenter, 1.0);
  vec3 tv = mat3(viewMatrix) * aTangent;
  vec3 side = cross(tv, normalize(-mv.xyz));
  float sl = length(side);
  side = sl > 1e-4 ? side / sl : vec3(1.0, 0.0, 0.0);
  mv.xyz += side * (aSide * aDyn.z);
  gl_Position = aDyn.z > 0.0 || aDyn.w > 0.0 ? projectionMatrix * mv : vec4(0.0, 0.0, 2.0, 1.0);
  vUvw = vec3(aDyn.x * aNoise.x - uT * aNoise.z, aSide, aDyn.y);
  vAlpha = aDyn.w;
  vColor = aColor;
  vCore = aCore;
  vNoise = aNoise;
  vStyle = aStyle;
  vFog = vfxFog(aCenter);
}
`;

const FRAG = /* glsl */ `
${GLSL_VFX_FRAGMENT}
varying vec3 vUvw;
varying float vAlpha;
varying vec4 vColor;
varying vec4 vCore;
varying vec4 vNoise;
varying vec4 vStyle;
varying vec4 vFog;
void main() {
  float across = abs(vUvw.y);
  float seed = vNoise.w;
  float n1 = texture2D(uNoise, vec2(vUvw.x, vUvw.y * 0.5 * vNoise.y + seed)).r;
  float n2 = texture2D(uNoise, vec2(vUvw.x * 2.3 + n1 * 0.25, vUvw.y * 1.1 * vNoise.y + seed * 3.7 + 0.5)).g;
  float n = n1 * 0.6 + n2 * 0.4;
  float mask = 1.0 - across * across;
  float er = mix(vStyle.x, vStyle.y, vUvw.z);
  float e = (n * 0.8 + 0.2) * mask - er;
  float a = smoothstep(0.0, vStyle.w, e) * pow(mask, vStyle.z) * vAlpha;
  if (a < 0.003) discard;
  float coreW = vCore.a;
  float coreAmt = (1.0 - smoothstep(coreW * 0.5, coreW + 0.06, across)) * smoothstep(-0.05, 0.25, e);
  vec3 col = mix(vColor.rgb, vCore.rgb, coreAmt);
  // the freshly eroded edge burns a little brighter
  col *= 1.0 + 0.6 * (1.0 - smoothstep(0.0, vStyle.w * 2.0 + 0.05, e)) * step(0.02, er);
  gl_FragColor = vfxOut(col, a, vColor.a, vFog);
}
`;

const tmpA = new THREE.Color();
const tmpB = new THREE.Color();

export class StripSystem {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly dyn: Float32Array;
  private readonly sta: Float32Array;
  private readonly dynBuf: THREE.InterleavedBuffer;
  private readonly staBuf: THREE.InterleavedBuffer;
  private readonly slots: Slot[] = [];
  private limit: number;
  private liveCount = 0;
  private readonly scratch = new Float32Array(RP * 5); // x,y,z,odo,age per rendered point

  constructor(private readonly maxSlots: number, name: string, renderOrder: number, private readonly uT: { value: number }) {
    this.limit = maxSlots;
    const verts = maxSlots * RP * 2;
    this.dyn = new Float32Array(verts * DYN);
    this.sta = new Float32Array(verts * STA);
    const side = new Float32Array(verts);
    const index = new Uint32Array(maxSlots * (RP - 1) * 6);
    let ii = 0;
    for (let s = 0; s < maxSlots; s++) {
      this.slots.push(new Slot());
      const base = s * RP * 2;
      for (let p = 0; p < RP; p++) { side[base + p * 2] = -1; side[base + p * 2 + 1] = 1; }
      for (let p = 0; p < RP - 1; p++) {
        const a = base + p * 2;
        index[ii++] = a; index[ii++] = a + 1; index[ii++] = a + 2;
        index[ii++] = a + 1; index[ii++] = a + 3; index[ii++] = a + 2;
      }
    }
    this.dynBuf = new THREE.InterleavedBuffer(this.dyn, DYN);
    this.dynBuf.setUsage(THREE.DynamicDrawUsage);
    this.staBuf = new THREE.InterleavedBuffer(this.sta, STA);
    this.staBuf.setUsage(THREE.DynamicDrawUsage);
    const g = this.geometry;
    g.setAttribute('aCenter', new THREE.InterleavedBufferAttribute(this.dynBuf, 3, 0));
    g.setAttribute('aTangent', new THREE.InterleavedBufferAttribute(this.dynBuf, 3, 3));
    g.setAttribute('aDyn', new THREE.InterleavedBufferAttribute(this.dynBuf, 4, 6));
    g.setAttribute('aColor', new THREE.InterleavedBufferAttribute(this.staBuf, 4, 0));
    g.setAttribute('aCore', new THREE.InterleavedBufferAttribute(this.staBuf, 4, 4));
    g.setAttribute('aNoise', new THREE.InterleavedBufferAttribute(this.staBuf, 4, 8));
    g.setAttribute('aStyle', new THREE.InterleavedBufferAttribute(this.staBuf, 4, 12));
    g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    this.material = new THREE.ShaderMaterial({
      uniforms: { ...sharedUniforms, uT },
      vertexShader: VERT,
      fragmentShader: FRAG,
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
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    this.mesh.visible = false;
  }

  setBudget(limit: number): void {
    this.limit = Math.min(limit, this.maxSlots);
    for (let i = this.limit; i < this.maxSlots; i++) if (this.slots[i].active) this.release(i);
  }

  get activeCount(): number { return this.liveCount; }

  /** Acquire a slot; returns its index, or -1 when the budget is zero. Recycles the least valuable ribbon when full. */
  acquire(def: RibbonDef, now: number, raw = false): number {
    if (this.limit <= 0) return -1;
    let pick = -1;
    for (let i = 0; i < this.limit; i++) if (!this.slots[i].active) { pick = i; break; }
    if (pick < 0) {
      // prefer an ended ribbon, then the oldest
      let best = Infinity;
      for (let i = 0; i < this.limit; i++) {
        const s = this.slots[i];
        const score = s.born + (s.ended ? -1e6 : 0);
        if (score < best) { best = score; pick = i; }
      }
      this.release(pick);
    }
    const s = this.slots[pick];
    s.active = true;
    s.gen++;
    s.ended = false;
    s.strip = def.mode === 'strip';
    s.raw = raw;
    const taper = def.taper ?? (s.strip ? 'both' : 'tail');
    s.taper = taper === 'tail' ? 0 : taper === 'head' ? 1 : taper === 'both' ? 2 : taper === 'ends' ? 4 : 3;
    s.width = def.width;
    s.life = Math.max(0.01, def.life);
    s.hold = def.hold ?? 0;
    s.wipe = def.wipe ?? 0;
    s.minStep = Math.max(0.02, def.minStep ?? def.width * 0.4);
    s.alpha = def.alpha ?? 1;
    s.born = now;
    s.lastPush = now;
    s.count = 0;
    s.odoTotal = 0;
    this.liveCount++;

    // static per-vertex parameters
    const intensity = def.intensity ?? 2;
    colorInto(def.color, tmpA);
    if (def.coreColor !== undefined) colorInto(def.coreColor, tmpB); else tmpB.copy(tmpA).lerp(WHITE, 0.6);
    const tile = def.noiseTile;
    const tu = tile ? tile[0] : 0.3, tv = tile ? tile[1] : 0.5;
    const speed = Math.round((def.noiseSpeed ?? 0.5) * 256) / 256; // multiples of 1/256 survive the clock rebase
    const er = def.erode;
    const e0 = er ? er[0] : 0.05, e1 = er ? er[1] : 1;
    const seed = Math.random();
    const st = this.sta;
    const base = pick * RP * 2 * STA;
    for (let v = 0; v < RP * 2; v++) {
      const o = base + v * STA;
      st[o] = tmpA.r * intensity; st[o + 1] = tmpA.g * intensity; st[o + 2] = tmpA.b * intensity; st[o + 3] = def.opaque ?? 0;
      st[o + 4] = tmpB.r * intensity * 1.3; st[o + 5] = tmpB.g * intensity * 1.3; st[o + 6] = tmpB.b * intensity * 1.3; st[o + 7] = def.core ?? 0.3;
      st[o + 8] = tu; st[o + 9] = tv; st[o + 10] = speed; st[o + 11] = seed;
      st[o + 12] = e0; st[o + 13] = e1; st[o + 14] = def.edgePower ?? 1.5; st[o + 15] = Math.max(0.01, def.softness ?? 0.25);
    }
    this.staBuf.addUpdateRange(base, RP * 2 * STA);
    this.staBuf.needsUpdate = true;
    return pick;
  }

  handle(slot: number): RibbonHandle {
    return slot < 0 ? DEAD_HANDLE : new RibbonHandle(this, slot, this.slots[slot].gen);
  }

  genOf(slot: number): number { return slot < 0 ? -1 : this.slots[slot].gen; }

  isLive(slot: number, gen: number): boolean {
    if (slot < 0) return false;
    const s = this.slots[slot];
    return s.active && s.gen === gen;
  }

  push(slot: number, gen: number, x: number, y: number, z: number): void {
    if (slot < 0) return;
    const s = this.slots[slot];
    if (!s.active || s.gen !== gen || s.ended) return;
    const now = this.uT.value;
    s.lastPush = now;
    const p = s.pts;
    if (s.strip) {
      if (s.count >= (s.raw ? RP : RIBBON_MAX_POINTS)) return;
      const i = s.count;
      if (i > 0) s.odoTotal += Math.hypot(x - p[i * 3 - 3], y - p[i * 3 - 2], z - p[i * 3 - 1]);
      p[i * 3] = x; p[i * 3 + 1] = y; p[i * 3 + 2] = z;
      s.odo[i] = s.odoTotal;
      s.birth[i] = now;
      s.count++;
      return;
    }
    if (s.count === 0) {
      p[0] = x; p[1] = y; p[2] = z; s.birth[0] = now; s.odo[0] = 0;
      p[3] = x; p[4] = y; p[5] = z; s.birth[1] = now; s.odo[1] = 0;
      s.count = 2;
      return;
    }
    // the last point is the live head; commit it once it has travelled far enough
    const h = s.count - 1, c = h - 1;
    const d = Math.hypot(x - p[c * 3], y - p[c * 3 + 1], z - p[c * 3 + 2]);
    p[h * 3] = x; p[h * 3 + 1] = y; p[h * 3 + 2] = z;
    s.birth[h] = now;
    s.odo[h] = s.odo[c] + d;
    if (d >= s.minStep) {
      if (s.count === RIBBON_MAX_POINTS) this.dropOldest(s);
      const n = s.count;
      p[n * 3] = x; p[n * 3 + 1] = y; p[n * 3 + 2] = z;
      s.birth[n] = now;
      s.odo[n] = s.odo[n - 1];
      s.count++;
    }
  }

  /** Replace a strip's whole path (lightning re-jitter). `pts` holds n xyz triples. Restarts the strip's clock only if `restart`. */
  setPath(slot: number, gen: number, pts: Float32Array, n: number, restart: boolean): void {
    if (slot < 0) return;
    const s = this.slots[slot];
    if (!s.active || s.gen !== gen) return;
    const max = s.raw ? RP : RIBBON_MAX_POINTS;
    if (n > max) n = max;
    s.pts.set(pts.subarray(0, n * 3));
    let odo = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) odo += Math.hypot(pts[i * 3] - pts[i * 3 - 3], pts[i * 3 + 1] - pts[i * 3 - 2], pts[i * 3 + 2] - pts[i * 3 - 1]);
      s.odo[i] = odo;
    }
    s.odoTotal = odo;
    s.count = n;
    s.lastPush = this.uT.value;
    if (restart) s.born = this.uT.value;
  }

  setWidth(slot: number, gen: number, w: number): void {
    if (slot < 0) return;
    const s = this.slots[slot];
    if (s.active && s.gen === gen) s.width = w;
  }

  end(slot: number, gen: number): void {
    if (slot < 0) return;
    const s = this.slots[slot];
    if (s.active && s.gen === gen) s.ended = true;
  }

  rebase(shift: number): void {
    for (const s of this.slots) {
      if (!s.active) continue;
      s.born -= shift;
      s.lastPush -= shift;
      for (let i = 0; i < s.count; i++) s.birth[i] -= shift;
    }
  }

  update(now: number): void {
    if (this.liveCount === 0) { this.mesh.visible = false; return; }
    let lo = Infinity, hi = -1;
    for (let i = 0; i < this.limit; i++) {
      const s = this.slots[i];
      if (!s.active) continue;
      if (s.strip) {
        if (now - s.born > s.wipe + s.hold + s.life) { this.release(i); this.clearSlot(i); }
        else this.writeStrip(i, s, now);
      } else {
        while (s.count > 2 && now - s.birth[1] > s.life) this.dropOldest(s);
        const idle = now - s.lastPush;
        if (!s.ended && idle > s.life + 0.5) s.ended = true; // forgotten ribbon: let it go
        if (s.ended && (s.count < 2 || now - s.birth[s.count - 1] > s.life)) { this.release(i); this.clearSlot(i); }
        else this.writeTrail(i, s, now);
      }
      if (i < lo) lo = i;
      if (i > hi) hi = i;
    }
    if (hi >= 0) {
      const per = RP * 2 * DYN;
      this.dynBuf.addUpdateRange(lo * per, (hi - lo + 1) * per);
      this.dynBuf.needsUpdate = true;
    }
    this.mesh.visible = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }

  private release(i: number): void {
    const s = this.slots[i];
    if (!s.active) return;
    s.active = false;
    s.gen++;
    this.liveCount--;
    this.clearSlot(i);
    const per = RP * 2 * DYN;
    this.dynBuf.addUpdateRange(i * per, per);
    this.dynBuf.needsUpdate = true;
  }

  private clearSlot(i: number): void {
    const per = RP * 2 * DYN;
    this.dyn.fill(0, i * per, (i + 1) * per);
  }

  private dropOldest(s: Slot): void {
    s.pts.copyWithin(0, 3, s.count * 3);
    s.birth.copyWithin(0, 1, s.count);
    s.odo.copyWithin(0, 1, s.count);
    s.count--;
  }

  private taperAt(mode: number, u: number): number {
    // u: 0 at the head (newest / last point), 1 at the tail
    switch (mode) {
      case 0: return Math.pow(Math.max(0, 1 - u), 0.7) * Math.min(1, u * 14 + 0.35);
      case 1: return Math.pow(Math.max(0, u), 0.7);
      case 2: return Math.pow(Math.max(0, Math.sin(Math.PI * u)), 0.6);
      case 4: return Math.sqrt(Math.min(1, u * 9) * Math.min(1, (1 - u) * 9));
      default: return 1;
    }
  }

  /** Trail: Catmull-Rom subdivide ×2 and write newest → oldest. */
  private writeTrail(slot: number, s: Slot, now: number): void {
    const n = s.count;
    const sc = this.scratch;
    const p = s.pts;
    let m = 0;
    for (let i = n - 1; i >= 0; i--) {
      sc[m * 5] = p[i * 3]; sc[m * 5 + 1] = p[i * 3 + 1]; sc[m * 5 + 2] = p[i * 3 + 2];
      sc[m * 5 + 3] = s.odo[i]; sc[m * 5 + 4] = now - s.birth[i];
      m++;
      if (i > 0) {
        // midpoint between i and i-1 using neighbours i+1 and i-2
        const a = Math.min(n - 1, i + 1), b = i, c = i - 1, d = Math.max(0, i - 2);
        for (let k = 0; k < 3; k++) {
          sc[m * 5 + k] = (-p[a * 3 + k] + 9 * p[b * 3 + k] + 9 * p[c * 3 + k] - p[d * 3 + k]) / 16;
        }
        sc[m * 5 + 3] = (s.odo[b] + s.odo[c]) * 0.5;
        sc[m * 5 + 4] = now - (s.birth[b] + s.birth[c]) * 0.5;
        m++;
      }
    }
    const invLife = 1 / s.life;
    const hw = s.width * 0.5;
    const out = this.dyn;
    const base = slot * RP * 2 * DYN;
    for (let j = 0; j < RP; j++) {
      const q = j < m ? j : m - 1;
      const fade = Math.min(1, Math.max(0, sc[q * 5 + 4] * invLife));
      const w = j < m ? hw * this.taperAt(s.taper, fade) : 0;
      const al = j < m ? s.alpha * (1 - smooth(0.7, 1, fade)) : 0;
      this.writePoint(out, base + j * 2 * DYN, sc, q, m, sc[q * 5 + 3], fade, w, al);
    }
  }

  /** Strip: fixed path, first point = tail (u = 1), last = head (u = 0). */
  private writeStrip(slot: number, s: Slot, now: number): void {
    const n = s.count;
    const out = this.dyn;
    const base = slot * RP * 2 * DYN;
    if (n < 2) { this.clearSlot(slot); return; }
    const sc = this.scratch;
    const p = s.pts;
    for (let i = 0; i < n; i++) {
      sc[i * 5] = p[i * 3]; sc[i * 5 + 1] = p[i * 3 + 1]; sc[i * 5 + 2] = p[i * 3 + 2];
      sc[i * 5 + 3] = s.odo[i];
    }
    const age = now - s.born;
    const hw = s.width * 0.5;
    for (let j = 0; j < RP; j++) {
      const q = j < n ? j : n - 1;
      const f = q / (n - 1);
      const local = age - f * s.wipe;
      const fade = Math.min(1, Math.max(0, (local - s.hold) / s.life));
      const shown = s.wipe > 0 ? smooth(0, 0.04, local) : 1;
      const w = j < n ? hw * this.taperAt(s.taper, 1 - f) : 0;
      const al = j < n ? s.alpha * shown * (1 - smooth(0.75, 1, fade)) : 0;
      this.writePoint(out, base + j * 2 * DYN, sc, q, n, sc[q * 5 + 3], fade, w, al);
    }
  }

  private writePoint(out: Float32Array, o: number, sc: Float32Array, q: number, m: number, odo: number, fade: number, w: number, al: number): void {
    const a = q > 0 ? q - 1 : q, b = q < m - 1 ? q + 1 : q;
    let tx = sc[b * 5] - sc[a * 5], ty = sc[b * 5 + 1] - sc[a * 5 + 1], tz = sc[b * 5 + 2] - sc[a * 5 + 2];
    const tl = Math.hypot(tx, ty, tz);
    if (tl > 1e-6) { tx /= tl; ty /= tl; tz /= tl; } else { tx = 0; ty = 1; tz = 0; }
    const x = sc[q * 5], y = sc[q * 5 + 1], z = sc[q * 5 + 2];
    for (let v = 0; v < 2; v++) {
      const k = o + v * DYN;
      out[k] = x; out[k + 1] = y; out[k + 2] = z;
      out[k + 3] = tx; out[k + 4] = ty; out[k + 5] = tz;
      out[k + 6] = odo; out[k + 7] = fade; out[k + 8] = w; out[k + 9] = al;
    }
  }
}

const WHITE = new THREE.Color(1, 1, 1);
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
