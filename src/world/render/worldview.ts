// WorldView: the visible Isle of Quire. Turns generated WorldData into terrain, water,
// lava, waterfalls, vegetation, rocks, grass, buildings and the distant backdrop, all
// lit and fogged through the shared rendering core.
//
//   const view = new WorldView(renderer, env, world, query);   // adds itself to renderer.scene
//   every frame, after env.update():  view.update(dt, renderer.camera);

import * as THREE from 'three';
import type { Quality } from '../../core/settings';
import type { Environment } from '../../render/environment';
import type { GameRenderer } from '../../render/renderer';
import { sharedUniforms } from '../../render/shared';
import { FLUID_SEA, FluidKind, type FluidSample, type IWorldQuery, type WorldData } from '../api';
import { BODY_MAX, buildWorldTextures, type WorldTextures } from './heightmap';
import { Backdrop } from './backdrop';
import { Buildings } from './buildings';
import { Grass } from './grass';
import { Lava } from './lava';
import { Props } from './props';
import { Terrain } from './terrain';
import { Water } from './water';
import { Waterfalls } from './waterfalls';

export class WorldView {
  /** Everything the view draws. Already added to the renderer's world scene. */
  readonly group = new THREE.Group();
  readonly textures: WorldTextures;
  readonly terrain: Terrain;
  readonly water: Water;
  readonly buildings: Buildings;
  readonly props: Props;
  readonly lava: Lava;
  readonly waterfalls: Waterfalls;
  readonly grass: Grass;
  readonly backdrop: Backdrop;

  private readonly renderer: GameRenderer;
  private readonly env: Environment;
  private readonly world: WorldData;
  private readonly query: IWorldQuery;
  private quality: Quality;
  /** Dynamic vertical offset of every fluid body, indexed by body id. Shared by all water-aware shaders. */
  private readonly bodyOffsets = { value: new Float32Array(BODY_MAX) };
  private readonly prevHeightMap: THREE.Texture | null;
  private readonly prevInvWorld: number;
  private readonly camPos = new THREE.Vector3();
  private readonly fluid: FluidSample = { kind: FluidKind.Water, level: 0, depth: 0, bodyId: 0 };
  private readonly murk = new THREE.Color();
  private readonly murkLit = new THREE.Color();
  private disposed = false;

  constructor(renderer: GameRenderer, env: Environment, world: WorldData, query: IWorldQuery) {
    this.renderer = renderer;
    this.env = env;
    this.world = world;
    this.query = query;
    this.quality = renderer.quality;
    this.group.name = 'WorldView';

    this.textures = buildWorldTextures(renderer.renderer, world);
    this.prevHeightMap = sharedUniforms.uHeightMap.value;
    this.prevInvWorld = sharedUniforms.uInvWorld.value;
    sharedUniforms.uHeightMap.value = this.textures.height;
    sharedUniforms.uInvWorld.value = this.textures.invWorld;

    // The high-tide line: the highest ground the generator marked as sea.
    let highTide = 0;
    for (let i = 0; i < world.fluidBody.length; i++) {
      if (world.fluidBody[i] === FLUID_SEA && world.heights[i] > highTide) highTide = world.heights[i];
    }
    this.syncBodyOffsets();

    this.terrain = new Terrain(world, this.textures, this.bodyOffsets, FLUID_SEA, highTide, this.quality);
    this.group.add(this.terrain.group);

    this.water = new Water(world, this.textures, this.bodyOffsets, this.quality);
    this.group.add(this.water.group);

    this.buildings = new Buildings(world);
    this.group.add(this.buildings.group);

    this.props = new Props(world, query, this.textures, this.quality);
    this.group.add(this.props.group);

    this.lava = new Lava(world, this.textures, this.bodyOffsets);
    if (this.lava.mesh) this.group.add(this.lava.mesh);

    this.waterfalls = new Waterfalls(world, query, this.textures, this.bodyOffsets, this.quality);
    this.group.add(this.waterfalls.group);

    this.grass = new Grass(world, this.textures, this.quality);
    this.group.add(this.grass.mesh);

    this.backdrop = new Backdrop(world);
    this.group.add(this.backdrop.mesh);

    renderer.scene.add(this.group);
  }

  /** Advance animation and LOD. Call once per frame after Environment.update(). */
  update(dt: number, camera: THREE.Camera): void {
    if (this.disposed) return;
    void dt;
    this.syncBodyOffsets();
    this.terrain.update(camera);
    this.water.update(camera);
    const day = sharedUniforms.uDayFactor.value;
    this.buildings.update(day);
    this.props.update(camera, day);
    // Grass is pointless from high above: skip its draw call when the camera is well off the ground.
    const cam = this.camPos.setFromMatrixPosition(camera.matrixWorld);
    this.grass.mesh.visible = cam.y - this.query.heightAt(cam.x, cam.z) < 70;
    if (this.grass.mesh.visible) this.grass.update(camera);
    this.submerge(cam);
  }

  /**
   * With the eye under water the world closes in: everything fades, within a few metres,
   * into the colour of the water it is seen through.
   *
   * There is no hook for this in the shared fog, so for the frames the eye is submerged this
   * swaps the shared fog and sky colours for the water's. The Environment writes all of them
   * afresh at the start of every frame, so nothing needs restoring when the eye comes up.
   */
  private submerge(cam: THREE.Vector3): void {
    const f = this.query.fluidAt(cam.x, cam.z, this.fluid);
    if (f === null || f.kind === FluidKind.Lava || cam.y >= f.level - 0.05) return;
    const su = sharedUniforms;
    const density = this.water.murk(f.bodyId, this.murk);
    // Lit by what reaches down from the sky; darker the deeper the eye.
    const reach = Math.exp(-(f.level - cam.y) * 0.05);
    const amb = su.uAmbient.value, sun = su.uSunColor.value;
    const lit = this.murkLit.setRGB(
      this.murk.r * (amb.r * 1.25 + sun.r * 0.3), this.murk.g * (amb.g * 1.25 + sun.g * 0.3), this.murk.b * (amb.b * 1.25 + sun.b * 0.3),
    ).multiplyScalar(0.45 + 0.55 * reach);
    su.uFogDensity.value = Math.max(su.uFogDensity.value, density);
    su.uFogFalloff.value = 0.0002;
    su.uHorizon.value.copy(lit);
    su.uHorizonFar.value.copy(lit);
    su.uZenith.value.copy(lit).multiplyScalar(1.5);
    su.uSunGlow.value.multiplyScalar(0.15);
    su.uMoonGlow.value.multiplyScalar(0.15);
  }

  setQuality(q: Quality): void {
    if (q === this.quality) return;
    this.quality = q;
    this.terrain.setQuality(q);
    this.water.setQuality(q);
    this.props.setQuality(q);
    this.waterfalls.setQuality(q);
    this.grass.setQuality(q);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.terrain.dispose();
    this.water.dispose();
    this.buildings.dispose();
    this.props.dispose();
    this.lava.dispose();
    this.waterfalls.dispose();
    this.grass.dispose();
    this.backdrop.dispose();
    this.group.removeFromParent();
    if (sharedUniforms.uHeightMap.value === this.textures.height) {
      sharedUniforms.uHeightMap.value = this.prevHeightMap;
      sharedUniforms.uInvWorld.value = this.prevInvWorld;
    }
    this.textures.dispose();
  }

  private syncBodyOffsets(): void {
    const bodies = this.world.fluidBodies;
    const out = this.bodyOffsets.value;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (b.id > 0 && b.id < BODY_MAX) out[b.id] = b.offset;
    }
  }
}
