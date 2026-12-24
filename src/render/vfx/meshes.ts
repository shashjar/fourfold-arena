// Pooled mesh effects on the erosion uber-shader. One draw call per live effect.

import * as THREE from 'three';
import { applyEffectParams, createEffectMaterial, EFFECT_RENDER_ORDER, PATH_POINTS, type EffectParams, type EffectUniforms } from './effectMaterial';
import { ensureMask } from './geometry';
import { evalCurve, type Curve, type Vec3like } from './types';

export interface MeshEffectDef {
  /** Any BufferGeometry; the helpers in `vfx.geo` carry erosion masks. Shared, never disposed by the pool. */
  geometry: THREE.BufferGeometry;
  /** Look. See EffectParams. */
  material: EffectParams;
  /** World position (initial position when `velocity` or `follow` is used). */
  position: Vec3like;
  /** Aim the geometry's +Z axis along this direction. */
  direction?: Vec3like;
  /** Explicit orientation; overrides `direction`. */
  rotation?: THREE.Quaternion;
  /** Roll about the aimed axis, radians. Default 0. */
  roll?: number;
  /** Roll speed about the aimed axis, rad/s. Default 0. */
  spin?: number;
  /** Uniform scale over life. Default 1. Arrays are read every frame: do not mutate them afterwards. */
  scale?: Curve;
  /** Constant per-axis proportions multiplied into `scale`, e.g. { x: 1, y: 1, z: 3 }. */
  shape?: Vec3like;
  /** Erosion over life (-0.3 solid … 1 gone). Default: the material's `erode`. */
  erode?: Curve;
  /** Opacity multiplier over life. Default 1. */
  alpha?: Curve;
  /** Brightness multiplier over life. Default 1. */
  glow?: Curve;
  /** Seconds. Infinity keeps it until `stop()`; curves then run over `intro` and hold their end value. */
  life: number;
  /** Seconds before it appears. Default 0. */
  delay?: number;
  /** For life = Infinity: seconds over which the curves play. Default 0.3. */
  intro?: number;
  /** World velocity, m/s. */
  velocity?: Vec3like;
  /** Linear drag on that velocity, 1/s. Default 0. */
  drag?: number;
  /** Gravity multiplier on that velocity. Default 0. */
  gravity?: number;
  /** Follow this object or point: its world position replaces `position` every frame. */
  follow?: THREE.Object3D | Vec3like;
  /** Control points for tube geometry (≥ 2; resampled to 16). Makes this a path effect; update with handle.setPath(). */
  path?: readonly Vec3like[];
}

/** Returned by `Vfx.meshEffect()`. All methods become no-ops once the effect has ended or its slot was recycled. */
export class MeshEffectHandle {
  /** @internal */
  constructor(private readonly pool: MeshEffectPool | null, private readonly slot: number, private readonly gen: number) {}
  get active(): boolean { return this.pool ? this.pool.isLive(this.slot, this.gen) : false; }
  setPosition(p: Vec3like): void { this.pool?.setPosition(this.slot, this.gen, p); }
  /** Aim +Z along a direction. */
  setDirection(d: Vec3like): void { this.pool?.setDirection(this.slot, this.gen, d); }
  /** Extra uniform scale on top of the scale curve. */
  setScale(s: number): void { this.pool?.setScale(this.slot, this.gen, s); }
  /** Replace a path effect's control points (any count ≥ 2). Call every frame for whips and streams. */
  setPath(points: readonly Vec3like[], count?: number): void { this.pool?.setPath(this.slot, this.gen, points, count ?? points.length); }
  /** End early: erodes and fades out over `fade` seconds (default 0.25), then returns to the pool. */
  stop(fade = 0.25): void { this.pool?.stop(this.slot, this.gen, fade); }
}
const DEAD_HANDLE = new MeshEffectHandle(null, 0, 0);

class Slot {
  readonly mesh: THREE.Mesh;
  readonly age = { value: 0 };
  readonly base: THREE.ShaderMaterial;
  pathMat: THREE.ShaderMaterial | null = null;
  active = false;
  gen = 0;
  born = 0;
  t = 0;
  life = 1;
  intro = 0.3;
  outro = -1;        // seconds remaining in a stop() fade, or -1
  outroLen = 0.25;
  outroErode = 0;
  scale: Curve = 1;
  erode: Curve | null = null;
  alpha: Curve = 1;
  glow: Curve = 1;
  userScale = 1;
  shx = 1; shy = 1; shz = 1;
  vx = 0; vy = 0; vz = 0;
  drag = 0; gravity = 0;
  spin = 0; roll = 0;
  baseAlpha = 1; baseHdr = 2; baseErode = 0;
  follow: THREE.Object3D | Vec3like | null = null;
  isPath = false;
  readonly aim = new THREE.Quaternion();

  constructor(uT: { value: number }) {
    this.base = createEffectMaterial(this.age, uT, false);
    this.mesh = new THREE.Mesh(undefined, this.base);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = EFFECT_RENDER_ORDER;
    this.mesh.matrixAutoUpdate = true;
  }
}

const Z = new THREE.Vector3(0, 0, 1);
const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpT = new THREE.Vector3();
const tmpN = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const prevT = new THREE.Vector3();
const prevN = new THREE.Vector3();

export class MeshEffectPool {
  readonly group = new THREE.Group();
  private readonly slots: Slot[] = [];
  private limit: number;
  private live = 0;

  constructor(maxSlots: number, private readonly uT: { value: number }) {
    this.limit = maxSlots;
    this.group.name = 'vfx-meshes';
    for (let i = 0; i < maxSlots; i++) {
      const s = new Slot(uT);
      this.slots.push(s);
      this.group.add(s.mesh);
    }
  }

  setBudget(limit: number): void {
    this.limit = Math.min(limit, this.slots.length);
    for (let i = this.limit; i < this.slots.length; i++) this.release(this.slots[i]);
  }

  get activeCount(): number { return this.live; }

  /** Make the first slot briefly renderable with both shader variants so `renderer.compile` sees them. */
  prepareWarmup(geometry: THREE.BufferGeometry, tube: THREE.BufferGeometry, on: boolean): void {
    const a = this.slots[0], b = this.slots[1];
    if (!a || !b) return;
    if (on) {
      if (!b.pathMat) b.pathMat = createEffectMaterial(b.age, this.uT, true);
      a.mesh.geometry = geometry; a.mesh.material = a.base; a.mesh.visible = true; a.mesh.scale.setScalar(1e-4);
      b.mesh.geometry = tube; b.mesh.material = b.pathMat; b.mesh.visible = true;
    } else {
      if (!a.active) a.mesh.visible = false;
      if (!b.active) { b.mesh.visible = false; b.mesh.material = b.base; }
    }
  }

  spawn(def: MeshEffectDef): number {
    if (this.limit <= 0) return -1;
    let pick: Slot | null = null, index = -1;
    for (let i = 0; i < this.limit; i++) if (!this.slots[i].active) { pick = this.slots[i]; index = i; break; }
    if (!pick) {
      // recycle the effect closest to the end of its life (persistent ones last)
      let best = Infinity;
      for (let i = 0; i < this.limit; i++) {
        const s = this.slots[i];
        const remaining = s.outro >= 0 ? s.outro : s.life === Infinity ? 1e6 - (s.t) * 1e-3 : s.life - s.t;
        if (remaining < best) { best = remaining; pick = s; index = i; }
      }
      this.release(pick!);
    }
    const s = pick!;
    s.active = true;
    s.gen++;
    s.t = -(def.delay ?? 0);
    s.life = def.life;
    s.intro = def.intro ?? 0.3;
    s.outro = -1;
    s.scale = def.scale ?? 1;
    s.erode = def.erode ?? null;
    s.alpha = def.alpha ?? 1;
    s.glow = def.glow ?? 1;
    s.userScale = 1;
    const sh = def.shape;
    s.shx = sh ? sh.x : 1; s.shy = sh ? sh.y : 1; s.shz = sh ? sh.z : 1;
    const v = def.velocity;
    s.vx = v ? v.x : 0; s.vy = v ? v.y : 0; s.vz = v ? v.z : 0;
    s.drag = def.drag ?? 0;
    s.gravity = def.gravity ?? 0;
    s.spin = def.spin ?? 0;
    s.roll = def.roll ?? 0;
    s.follow = def.follow ?? null;
    s.isPath = def.path !== undefined;
    s.age.value = 0;

    let mat = s.base;
    if (s.isPath) {
      if (!s.pathMat) s.pathMat = createEffectMaterial(s.age, this.uT, true);
      mat = s.pathMat;
    }
    applyEffectParams(mat, def.material);
    const u = mat.uniforms as unknown as EffectUniforms;
    u.uSeed.value.set(Math.random(), Math.random());
    s.baseAlpha = u.uShape.value.z;
    s.baseHdr = u.uColorP.value.y;
    s.baseErode = u.uErodeP.value.x;

    const m = s.mesh;
    m.geometry = ensureMask(def.geometry);
    m.material = mat;
    m.renderOrder = EFFECT_RENDER_ORDER + (def.material.solid ? -EFFECT_RENDER_ORDER : 0);
    if (s.isPath) {
      m.position.set(0, 0, 0);
      m.quaternion.identity();
      m.scale.set(1, 1, 1);
      this.writePath(s, def.path!, def.path!.length);
    } else {
      m.position.set(def.position.x, def.position.y, def.position.z);
      if (def.rotation) s.aim.copy(def.rotation);
      else if (def.direction) this.aimAt(s.aim, def.direction);
      else s.aim.identity();
    }
    m.visible = false;
    this.live++;
    this.apply(s, 0);
    return index;
  }

  handle(index: number): MeshEffectHandle {
    return index < 0 ? DEAD_HANDLE : new MeshEffectHandle(this, index, this.slots[index].gen);
  }

  isLive(i: number, gen: number): boolean { const s = this.slots[i]; return s.active && s.gen === gen; }

  setPosition(i: number, gen: number, p: Vec3like): void {
    const s = this.slots[i];
    if (s.active && s.gen === gen && !s.isPath) s.mesh.position.set(p.x, p.y, p.z);
  }
  setDirection(i: number, gen: number, d: Vec3like): void {
    const s = this.slots[i];
    if (s.active && s.gen === gen) this.aimAt(s.aim, d);
  }
  setScale(i: number, gen: number, k: number): void {
    const s = this.slots[i];
    if (s.active && s.gen === gen) s.userScale = k;
  }
  setPath(i: number, gen: number, pts: readonly Vec3like[], count: number): void {
    const s = this.slots[i];
    if (s.active && s.gen === gen && s.isPath) this.writePath(s, pts, count);
  }
  stop(i: number, gen: number, fade: number): void {
    const s = this.slots[i];
    if (!s.active || s.gen !== gen || s.outro >= 0) return;
    if (fade <= 0) { this.release(s); return; }
    s.outro = fade;
    s.outroLen = fade;
    s.outroErode = (s.mesh.material as THREE.ShaderMaterial).uniforms.uErodeP.value.x;
  }

  update(dt: number): void {
    if (this.live === 0) return;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.active) continue;
      s.t += dt;
      if (s.t < 0) continue;
      if (s.outro >= 0) {
        s.outro -= dt;
        if (s.outro <= 0) { this.release(s); continue; }
      } else if (s.t >= s.life) { this.release(s); continue; }
      this.apply(s, dt);
    }
  }

  dispose(): void {
    for (const s of this.slots) {
      s.base.dispose();
      s.pathMat?.dispose();
    }
  }

  private release(s: Slot): void {
    if (!s.active) return;
    s.active = false;
    s.gen++;
    s.mesh.visible = false;
    s.follow = null;
    s.erode = null;
    s.scale = 1; s.alpha = 1; s.glow = 1;
    this.live--;
  }

  private aimAt(q: THREE.Quaternion, d: Vec3like): void {
    tmpV.set(d.x, d.y, d.z);
    const l = tmpV.length();
    if (l < 1e-6) { q.identity(); return; }
    q.setFromUnitVectors(Z, tmpV.multiplyScalar(1 / l));
  }

  private apply(s: Slot, dt: number): void {
    const m = s.mesh;
    const t = Math.max(0, s.t);
    const k = s.life === Infinity ? Math.min(1, t / Math.max(1e-3, s.intro)) : Math.min(1, t / s.life);
    s.age.value = t;
    const u = (m.material as THREE.ShaderMaterial).uniforms as unknown as EffectUniforms;
    let erode = s.erode !== null ? evalCurve(s.erode, k) : s.baseErode;
    let alpha = s.baseAlpha * evalCurve(s.alpha, k);
    if (s.outro >= 0) {
      const o = 1 - s.outro / s.outroLen;
      erode = s.outroErode + (1.05 - s.outroErode) * o;
      alpha *= 1 - o * o;
    }
    u.uErodeP.value.x = erode;
    u.uShape.value.z = alpha;
    u.uColorP.value.y = s.baseHdr * evalCurve(s.glow, k);

    if (!s.isPath) {
      const f = s.follow;
      if (f) {
        if ((f as THREE.Object3D).isObject3D) (f as THREE.Object3D).getWorldPosition(m.position);
        else { const p = f as Vec3like; m.position.set(p.x, p.y, p.z); }
      } else if (dt > 0 && (s.vx !== 0 || s.vy !== 0 || s.vz !== 0 || s.gravity !== 0)) {
        s.vy -= 9.81 * s.gravity * dt;
        if (s.drag > 0) { const d = Math.exp(-s.drag * dt); s.vx *= d; s.vy *= d; s.vz *= d; }
        m.position.x += s.vx * dt; m.position.y += s.vy * dt; m.position.z += s.vz * dt;
      }
      const sc = evalCurve(s.scale, k) * s.userScale;
      m.scale.set(sc * s.shx, sc * s.shy, sc * s.shz);
      const roll = s.roll + s.spin * t;
      if (roll !== 0) { tmpQ.setFromAxisAngle(Z, roll); m.quaternion.copy(s.aim).multiply(tmpQ); } else m.quaternion.copy(s.aim);
    }
    m.visible = true;
  }

  /** Resample the caller's points to PATH_POINTS and build twist-free frames by parallel transport. */
  private writePath(s: Slot, pts: readonly Vec3like[], count: number): void {
    const mat = s.pathMat;
    if (!mat || count < 2) return;
    const P = mat.uniforms.uPath.value as THREE.Vector3[];
    const N = mat.uniforms.uPathN.value as THREE.Vector3[];
    const last = count - 1;
    for (let i = 0; i < PATH_POINTS; i++) {
      const f = (i / (PATH_POINTS - 1)) * last;
      const a = Math.min(last - 1, Math.floor(f)), w = f - a;
      const p0 = pts[a], p1 = pts[a + 1];
      P[i].set(p0.x + (p1.x - p0.x) * w, p0.y + (p1.y - p0.y) * w, p0.z + (p1.z - p0.z) * w);
    }
    for (let i = 0; i < PATH_POINTS; i++) {
      const a = P[Math.max(0, i - 1)], b = P[Math.min(PATH_POINTS - 1, i + 1)];
      tmpT.subVectors(b, a);
      if (tmpT.lengthSq() < 1e-10) tmpT.set(0, 1, 0); else tmpT.normalize();
      if (i === 0) {
        // any vector perpendicular to the first tangent
        if (Math.abs(tmpT.y) < 0.9) tmpN.set(0, 1, 0); else tmpN.set(1, 0, 0);
        tmpB.crossVectors(tmpT, tmpN).normalize();
        tmpN.crossVectors(tmpB, tmpT).normalize();
      } else {
        // rotate the previous normal by the rotation that takes the previous tangent to this one
        tmpQ.setFromUnitVectors(prevT, tmpT);
        tmpN.copy(prevN).applyQuaternion(tmpQ);
        tmpN.addScaledVector(tmpT, -tmpN.dot(tmpT)).normalize();
      }
      N[i].copy(tmpN);
      prevT.copy(tmpT);
      prevN.copy(tmpN);
    }
  }
}
