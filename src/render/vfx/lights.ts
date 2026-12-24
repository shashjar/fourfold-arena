// A fixed pool of point lights. They always exist in the scene (intensity 0 when idle),
// so spawning a light never changes the light count and never recompiles a material.
// The count only changes when the quality setting does.

import * as THREE from 'three';
import { colorInto, type ColorLike, type Vec3like } from './types';

export interface LightDef {
  pos: Vec3like;
  color: ColorLike;
  /** Peak intensity in candela (three.js PointLight units). ~40 lights a 4 m radius softly; ~400 is an explosion. */
  intensity: number;
  /** Cut-off distance in metres. */
  distance: number;
  /** Seconds. Infinity = until stop(). */
  life: number;
  /** Follow this object or point every frame. */
  follow?: THREE.Object3D | Vec3like;
  /** Fall-off exponent over life: intensity × (1 − k)^decay. Default 2 (sharp flash). 0 = constant. */
  decay?: number;
  /** Random flicker amount 0–1 (fire). Default 0. */
  flicker?: number;
}

/** Returned by `Vfx.light()`. Inert when the quality has no lights or the light was recycled. */
export class LightHandle {
  /** @internal */
  constructor(private readonly pool: LightPool | null, private readonly slot: number, private readonly gen: number) {}
  get active(): boolean { return this.pool ? this.pool.isLive(this.slot, this.gen) : false; }
  setPosition(p: Vec3like): void { this.pool?.setPosition(this.slot, this.gen, p); }
  setIntensity(v: number): void { this.pool?.setIntensity(this.slot, this.gen, v); }
  /** Fade out over `fade` seconds (default 0.15). */
  stop(fade = 0.15): void { this.pool?.stop(this.slot, this.gen, fade); }
}
const DEAD_HANDLE = new LightHandle(null, 0, 0);

class Slot {
  readonly light = new THREE.PointLight(0xffffff, 0, 10, 2);
  active = false;
  gen = 0;
  t = 0;
  life = 1;
  peak = 0;
  decay = 2;
  flicker = 0;
  seed = 0;
  current = 0;
  follow: THREE.Object3D | Vec3like | null = null;
}

export class LightPool {
  readonly group = new THREE.Group();
  private readonly slots: Slot[] = [];

  constructor() { this.group.name = 'vfx-lights'; }

  /** Create or remove lights so exactly `count` exist in the scene. Call only on quality changes. */
  setBudget(count: number): void {
    while (this.slots.length < count) {
      const s = new Slot();
      s.light.castShadow = false;
      this.slots.push(s);
      this.group.add(s.light);
    }
    while (this.slots.length > count) {
      const s = this.slots.pop()!;
      this.group.remove(s.light);
      s.light.dispose();
    }
  }

  get activeCount(): number { let n = 0; for (const s of this.slots) if (s.active) n++; return n; }

  spawn(def: LightDef): number {
    const n = this.slots.length;
    if (n === 0) return -1;
    let pick = -1;
    for (let i = 0; i < n; i++) if (!this.slots[i].active) { pick = i; break; }
    if (pick < 0) {
      // steal the dimmest light, but only if the newcomer is brighter
      let dim = Infinity;
      for (let i = 0; i < n; i++) if (this.slots[i].current < dim) { dim = this.slots[i].current; pick = i; }
      if (dim >= def.intensity) return -1;
    }
    const s = this.slots[pick];
    s.active = true;
    s.gen++;
    s.t = 0;
    s.life = def.life;
    s.peak = def.intensity;
    s.decay = def.decay ?? 2;
    s.flicker = def.flicker ?? 0;
    s.seed = Math.random() * 100;
    s.follow = def.follow ?? null;
    s.current = def.intensity;
    colorInto(def.color, s.light.color);
    s.light.distance = def.distance;
    s.light.intensity = def.intensity;
    s.light.position.set(def.pos.x, def.pos.y, def.pos.z);
    return pick;
  }

  handle(i: number): LightHandle { return i < 0 ? DEAD_HANDLE : new LightHandle(this, i, this.slots[i].gen); }
  isLive(i: number, gen: number): boolean { const s = this.slots[i]; return s !== undefined && s.active && s.gen === gen; }
  setPosition(i: number, gen: number, p: Vec3like): void {
    const s = this.slots[i];
    if (s && s.active && s.gen === gen) s.light.position.set(p.x, p.y, p.z);
  }
  setIntensity(i: number, gen: number, v: number): void {
    const s = this.slots[i];
    if (s && s.active && s.gen === gen) s.peak = v;
  }
  stop(i: number, gen: number, fade: number): void {
    const s = this.slots[i];
    if (!s || !s.active || s.gen !== gen) return;
    // convert into a short finite light that decays from its current level
    s.peak = s.current;
    s.t = 0;
    s.life = Math.max(0.01, fade);
    s.decay = 1;
    s.flicker = 0;
  }

  update(dt: number): void {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.active) continue;
      s.t += dt;
      if (s.t >= s.life) {
        s.active = false;
        s.gen++;
        s.current = 0;
        s.light.intensity = 0;
        s.follow = null;
        continue;
      }
      const f = s.follow;
      if (f) {
        if ((f as THREE.Object3D).isObject3D) (f as THREE.Object3D).getWorldPosition(s.light.position);
        else { const p = f as Vec3like; s.light.position.set(p.x, p.y, p.z); }
      }
      let v = s.peak;
      if (s.life !== Infinity && s.decay > 0) v *= Math.pow(1 - s.t / s.life, s.decay);
      if (s.flicker > 0) {
        const w = Math.sin(s.t * 31 + s.seed) * 0.5 + Math.sin(s.t * 17.3 + s.seed * 1.7) * 0.3 + Math.sin(s.t * 53 + s.seed * 0.3) * 0.2;
        v *= 1 - s.flicker * (0.5 + 0.5 * w);
      }
      s.current = v;
      s.light.intensity = v;
    }
  }

  dispose(): void { this.setBudget(0); }
}
