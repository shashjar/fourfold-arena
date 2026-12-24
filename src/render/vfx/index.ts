// VFX core library — the public API.
//
//   const vfx = new Vfx(scene, { quality, groundHeight });
//   vfx.onShake = (strength, pos) => cameraShake.add(strength, pos);
//   each frame:  vfx.update(dt, camera);
//
// Building blocks: particles (burst / emitter), ribbons, decals, telegraphs, lights,
// mesh effects on the erosion uber-shader, tumbling debris; and ready-made composites
// (shockwave, flash, beam, lightning, explosion, impact).
//
// Everything is pooled and fire-and-forget: effects end on their own and return to
// their pool. Handles (emitters, ribbons, mesh effects, lights, telegraphs) go inert
// once their effect is gone, so holding a stale one is harmless. Arguments are read
// during the call and never retained, except curve arrays passed to meshEffect.

import * as THREE from 'three';
import type { Quality } from '../../core/settings';
import { getNoiseTexture } from '../noise';
import { RENDER_ORDER, sharedUniforms } from '../shared';
import * as composites from './composites';
import type { BeamDef, FlashDef, ShockwaveDef } from './composites';
import { DebrisSystem, type DebrisDef } from './debris';
import { DecalSystem, TelegraphHandle, type DecalDef, type TelegraphDef } from './decals';
import { applyEffectParams, createEffectMaterial, type EffectParams } from './effectMaterial';
import { VfxGeometries } from './geometry';
import { LightHandle, LightPool, type LightDef } from './lights';
import { LightningSystem, MAX_FORKS, type LightningDef } from './lightning';
import { MeshEffectHandle, MeshEffectPool, type MeshEffectDef } from './meshes';
import { ParticleEmitter, ParticleSystem, type ParticleDef, type ParticleOverrides } from './particles';
import { getCompiledDef, getCompiledPreset, type ParticlePreset } from './presets';
import { RibbonHandle, StripSystem, type RibbonDef } from './ribbons';
import { VFX_BUDGETS, VFX_MAX, type VfxBudget, type VfxElement, type Vec3like } from './types';

export * from './types';
export { PARTICLE_PRESETS, PARTICLE_PRESET_NAMES, type ParticlePreset } from './presets';
export { ParticleEmitter, type ParticleDef, type ParticleOverrides, type SpriteShape } from './particles';
export { RibbonHandle, RIBBON_MAX_POINTS, type RibbonDef } from './ribbons';
export { TelegraphHandle, type DecalDef, type DecalKind, type TelegraphDef, type TelegraphShape } from './decals';
export { LightHandle, type LightDef } from './lights';
export { MeshEffectHandle, type MeshEffectDef } from './meshes';
export { getRampTexture, elementRow, PATH_POINTS, type EffectParams } from './effectMaterial';
export { EFFECT_MATERIALS, type EffectMaterialName } from './materials';
export type { DebrisDef } from './debris';
export type { LightningDef } from './lightning';
export type { BeamDef, FlashDef, ShockwaveDef } from './composites';
export {
  VfxGeometries, sphereGeometry, displacedSphereGeometry, teardropGeometry, coneGeometry, cylinderGeometry, domeGeometry,
  tubeGeometry, crescentGeometry, ringGeometry, discGeometry, quadGeometry, swirlGeometry, hexPrismGeometry, rockChunkGeometry, ensureMask,
} from './geometry';

export interface VfxOptions {
  quality: Quality;
  /** Terrain height at world (x, z). Used to conform decals, settle debris and soften particles at the ground. */
  groundHeight: (x: number, z: number) => number;
}

export interface VfxStats {
  particles: number; emitters: number; ribbons: number; bolts: number; decals: number; telegraphs: number;
  meshes: number; lights: number; debris: number;
}

const CLOCK_REBASE = 256;

export class Vfx {
  /**
   * Called when an effect wants the camera shaken. `strength` is 0–1 at the source;
   * the game applies its own distance falloff and the player's screen-shake setting.
   */
  onShake: ((strength: number, pos: Vec3like) => void) | null = null;
  /**
   * Called when an effect wants a global flash (lightning): typically adds `strength` to
   * sharedUniforms.uFlash, which the environment decays. Left to the game so one system owns that uniform.
   */
  onFlash: ((strength: number, pos: Vec3like) => void) | null = null;

  /** Shared effect geometries (sphere, blob, teardrop, cone, cylinder, dome, tube, crescent, ring, disc, quad, swirl, vortex, hexPrism, rocks). */
  readonly geo = new VfxGeometries();
  /** Everything the library draws lives under this group. */
  readonly root = new THREE.Group();
  /** Terrain height lookup supplied at construction. */
  readonly groundHeight: (x: number, z: number) => number;

  private readonly uT = { value: 0 };
  private readonly uClock = { value: 0 };
  private now = 0;
  private quality: Quality;
  private budget: VfxBudget;
  private heightMap: THREE.Texture | null = null;
  private readonly camPos = new THREE.Vector3();
  private disposed = false;

  private readonly particles: ParticleSystem;
  private readonly ribbons: StripSystem;
  private readonly bolts: StripSystem;
  private readonly bolt: LightningSystem;
  private readonly decals: DecalSystem;
  private readonly meshes: MeshEffectPool;
  private readonly lights: LightPool;
  private readonly chunks: DebrisSystem;

  constructor(private readonly scene: THREE.Scene, opts: VfxOptions) {
    getNoiseTexture();
    this.groundHeight = opts.groundHeight;
    this.quality = opts.quality;
    this.budget = VFX_BUDGETS[opts.quality];
    this.particles = new ParticleSystem(opts.groundHeight, this.uT);
    this.ribbons = new StripSystem(VFX_MAX.ribbons, 'vfx-ribbons', RENDER_ORDER.vfxMesh + 20, this.uT);
    this.bolts = new StripSystem(VFX_MAX.bolts, 'vfx-bolts', RENDER_ORDER.vfxMesh + 30, this.uT);
    this.bolt = new LightningSystem(this.bolts, 12);
    this.decals = new DecalSystem(VFX_MAX.decals, VFX_MAX.telegraphs, opts.groundHeight, this.uT);
    this.meshes = new MeshEffectPool(VFX_MAX.meshes, this.uT);
    this.lights = new LightPool();
    this.chunks = new DebrisSystem(opts.groundHeight, this.uT);
    this.root.name = 'vfx';
    this.root.add(this.decals.mesh, this.chunks.mesh, this.meshes.group, this.ribbons.mesh, this.bolts.mesh, this.particles.mesh, this.lights.group);
    scene.add(this.root);
    this.setQuality(opts.quality);
  }

  /** Seconds on the VFX clock (rebased periodically; only differences are meaningful). */
  get time(): number { return this.now; }

  /** The budgets currently in force. */
  get budgets(): Readonly<VfxBudget> { return this.budget; }

  /** Apply a quality level: resizes every pool. Changing the number of lights recompiles lit materials once. */
  setQuality(q: Quality): void {
    if (this.disposed) return;
    this.quality = q;
    const b = VFX_BUDGETS[q];
    this.budget = b;
    this.particles.setBudget(b.particles, b.particleScale, b.emitters);
    this.ribbons.setBudget(b.ribbons);
    this.bolts.setBudget(b.bolts);
    this.bolt.setBudget(q === 'low' ? 1 : q === 'medium' ? 3 : MAX_FORKS);
    this.decals.setBudget(b.decals, b.telegraphs);
    this.meshes.setBudget(b.meshes);
    this.lights.setBudget(b.lights);
    this.chunks.setBudget(b.debris, b.particleScale);
  }

  /** Advance every effect. Call once per rendered frame, before rendering. */
  update(dt: number, camera: THREE.Camera): void {
    if (this.disposed) return;
    if (dt > 0.1) dt = 0.1;
    if (dt < 0) dt = 0;
    this.now += dt;
    if (this.now >= CLOCK_REBASE * 2) this.rebase(CLOCK_REBASE);
    this.uT.value = this.now;
    this.uClock.value = (this.uClock.value + dt) % 4096;
    camera.getWorldPosition(this.camPos);

    const hm = sharedUniforms.uHeightMap.value;
    if (hm !== this.heightMap) {
      this.heightMap = hm;
      this.particles.setHeightMapEnabled(hm !== null);
      this.chunks.setHeightMapEnabled(hm !== null);
    }

    this.particles.update(dt, this.now);
    this.ribbons.update(this.now);
    this.bolt.update(dt);
    this.bolts.update(this.now);
    this.decals.update(this.now);
    this.meshes.update(dt);
    this.lights.update(dt);
    this.chunks.update(this.now);
  }

  /**
   * Compile every VFX shader ahead of time so the first effect in a match does not hitch.
   * Call once after the scene is built (it uses renderer.compile on this library's objects only).
   */
  warmup(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    if (this.disposed) return;
    const meshes = [this.particles.mesh, this.ribbons.mesh, this.bolts.mesh, this.decals.mesh, this.chunks.mesh];
    const was = meshes.map((m) => m.visible);
    for (const m of meshes) m.visible = true;
    this.meshes.prepareWarmup(this.geo.sphereLow, this.geo.tube, true);
    renderer.compile(this.scene, camera);
    this.meshes.prepareWarmup(this.geo.sphereLow, this.geo.tube, false);
    meshes.forEach((m, i) => { m.visible = was[i]; });
  }

  /** Remove everything from the scene and free GPU resources. The instance is unusable afterwards. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.particles.dispose();
    this.ribbons.dispose();
    this.bolts.dispose();
    this.decals.dispose();
    this.meshes.dispose();
    this.lights.dispose();
    this.chunks.dispose();
    this.geo.dispose();
    this.scene.remove(this.root);
    this.onShake = null;
    this.onFlash = null;
  }

  /** Live counts per pool (walks the particle buffer: for HUDs and tests, not every frame in production). */
  stats(): VfxStats {
    if (this.disposed) return { particles: 0, emitters: 0, ribbons: 0, bolts: 0, decals: 0, telegraphs: 0, meshes: 0, lights: 0, debris: 0 };
    const d = this.decals.countLive(this.now);
    return {
      particles: this.particles.countLive(this.now), emitters: this.particles.emitterCount,
      ribbons: this.ribbons.activeCount, bolts: this.bolts.activeCount, decals: d.decals, telegraphs: d.telegraphs,
      meshes: this.meshes.activeCount, lights: this.lights.activeCount, debris: this.chunks.countLive(this.now),
    };
  }

  // ------------------------------------------------------------------ particles

  /** Spawn one burst of particles from a named preset or your own ParticleDef (cache the def object: it is compiled once per identity). */
  burst(preset: ParticlePreset | ParticleDef, pos: Vec3like, overrides?: ParticleOverrides): void {
    if (this.disposed) return;
    const base = typeof preset === 'string' ? getCompiledPreset(preset) : getCompiledDef(preset);
    this.particles.burst(this.particles.resolve(base, overrides), this.now, pos.x, pos.y, pos.z);
  }

  /**
   * Start continuous emission. Set `emitter.position` every frame (or `emitter.follow`), adjust `rate`,
   * `direction`, `velocity`, `enabled`; call `stop()` when done (or set `remaining` for a timed emitter).
   */
  emitter(preset: ParticlePreset | ParticleDef, overrides?: ParticleOverrides): ParticleEmitter {
    if (this.disposed) return new ParticleEmitter();
    const base = typeof preset === 'string' ? getCompiledPreset(preset) : getCompiledDef(preset);
    return this.particles.createEmitter(this.particles.resolve(base, overrides), this.now);
  }

  // ------------------------------------------------------------------ ribbons

  /** Start a ribbon. Trail mode: `push()` the moving point every frame, then `end()`. Strip mode: push the whole path once. */
  ribbon(def: RibbonDef): RibbonHandle {
    return this.ribbons.handle(this.disposed ? -1 : this.ribbons.acquire(def, this.now));
  }

  // ------------------------------------------------------------------ ground

  /** Stamp a decal on the terrain. Fire-and-forget. */
  decal(def: DecalDef): void { if (!this.disposed) this.decals.decal(def); }

  /** Show a ground warning that fills up over `duration` and flashes when the attack lands. `cancel()` removes it early. */
  telegraph(def: TelegraphDef): TelegraphHandle { return this.decals.telegraph(def); }

  // ------------------------------------------------------------------ lights

  /** Borrow a pooled point light. On low quality (no lights) this does nothing and returns an inert handle. */
  light(def: LightDef): LightHandle {
    return this.lights.handle(this.disposed ? -1 : this.lights.spawn(def));
  }

  // ------------------------------------------------------------------ meshes

  /**
   * A free-standing uber-shader material for a mesh you manage yourself (a held shield, a persistent aura).
   * It animates with the VFX clock. You own it: dispose it when done. Pass `path = true` for tube geometry.
   */
  effectMaterial(params: EffectParams, path = false): THREE.ShaderMaterial {
    const mat = createEffectMaterial(this.uClock, this.uT, path);
    applyEffectParams(mat, params);
    return mat;
  }

  /** Play a pooled mesh effect: geometry + EffectParams + curves over its life. */
  meshEffect(def: MeshEffectDef): MeshEffectHandle {
    return this.meshes.handle(this.disposed ? -1 : this.meshes.spawn(def));
  }

  /** Throw tumbling 3D chunks that bounce and settle (rock, ice, cinders). One draw call for all of them. */
  debris(def: DebrisDef): void { if (!this.disposed) this.chunks.throw(def); }

  // ------------------------------------------------------------------ composites

  /** An expanding ring. Lies on the plane perpendicular to `normal` (default: flat on the ground). */
  shockwave(def: ShockwaveDef): void { if (!this.disposed) composites.shockwave(this, def); }

  /** A one-frame-feeling burst of light: glow, glint and a light. */
  flash(def: FlashDef): void { if (!this.disposed) composites.flash(this, def); }

  /** A straight beam between two points that pops, holds and burns away. */
  beam(def: BeamDef): void {
    if (this.disposed) return;
    composites.beam(this, this.bolts, def);
  }

  /** A lightning bolt: deterministic from `seed`, forks, re-jitters while striking, leaves an afterglow. */
  lightning(def: LightningDef): void {
    if (this.disposed) return;
    this.bolt.strike(def, this.now);
    if (def.impact !== false) composites.lightningImpact(this, def);
  }

  /** A full layered explosion for an element. `scale` 1 ≈ a 1.6 m blast. */
  explosion(element: VfxElement, pos: Vec3like, scale = 1): void { if (!this.disposed) composites.explosion(this, element, pos, scale); }

  /** A projectile or strike hitting a surface with the given normal. `scale` 1 ≈ a fist-sized hit. */
  impact(element: VfxElement, pos: Vec3like, normal: Vec3like, scale = 1): void { if (!this.disposed) composites.impact(this, element, pos, normal, scale); }

  /** Ask the game to shake the camera (forwards to onShake). */
  shake(strength: number, pos: Vec3like): void { this.onShake?.(Math.min(1, Math.max(0, strength)), pos); }

  /**
   * Detail factor 0.35–1 for an effect at `pos`: far effects spawn fewer particles.
   * Composites use it; ability code can too (`{ countScale: vfx.detailAt(pos) }`).
   */
  detailAt(pos: Vec3like): number {
    const d = Math.hypot(pos.x - this.camPos.x, pos.y - this.camPos.y, pos.z - this.camPos.z);
    return d < 25 ? 1 : Math.max(0.35, 1 - (d - 25) / 60);
  }

  private rebase(shift: number): void {
    this.now -= shift;
    this.particles.rebase(shift);
    this.ribbons.rebase(shift);
    this.bolts.rebase(shift);
    this.decals.rebase(shift);
    this.chunks.rebase(shift);
  }
}
