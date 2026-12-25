// Backdrop: what lies beyond the island so the horizon is never a bare line.
// Clusters of sea stacks stand off the coast at several distances, and a few long,
// low islets sit far out where the fog turns them into pale silhouettes. One mesh,
// one draw call, no shadows. (The sea itself, to the horizon, belongs to water.ts.)

import * as THREE from 'three';
import { makeRng } from '../../core/math';
import { stylizedMaterial } from '../../render/materials';
import type { WorldData } from '../api';
import { TINES } from '../gen/layout';
import { buildSeaStacks, type SeaStackSpec } from './propgeo';

export class Backdrop {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.MeshLambertMaterial;

  constructor(world: WorldData) {
    const rng = makeRng((world.seed | 0) ^ 0x5eaca11);
    const half = world.size / 2;
    const specs: SeaStackSpec[] = [];
    const outside = (x: number, z: number, r: number): boolean => Math.max(Math.abs(x), Math.abs(z)) > half + r + 25;

    // Clusters: one tall stack with smaller companions leaning in around it.
    const clusters = 6;
    const turn = rng.range(0, Math.PI * 2);
    for (let c = 0; c < clusters; c++) {
      const bearing = turn + (c / clusters) * Math.PI * 2 + rng.range(-0.35, 0.35);
      const dist = half * rng.range(1.5, 3.4);
      const cx = Math.sin(bearing) * dist, cz = -Math.cos(bearing) * dist;
      const h = rng.range(38, 105) * (0.8 + dist / (half * 4));
      const r = h * rng.range(0.2, 0.34);
      if (!outside(cx, cz, r)) continue;
      specs.push({ x: cx, z: cz, h, r, stretch: 1, yaw: rng.range(0, 6.28), seed: 100 + c * 17 });
      const companions = rng.int(1, 3);
      for (let k = 0; k < companions; k++) {
        const a = rng.range(0, Math.PI * 2);
        const d = r * rng.range(1.7, 3.6);
        const ch = h * rng.range(0.22, 0.6);
        const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
        if (!outside(x, z, ch * 0.3)) continue;
        specs.push({ x, z, h: ch, r: ch * rng.range(0.26, 0.4), stretch: 1, yaw: rng.range(0, 6.28), seed: 200 + c * 17 + k });
      }
    }
    // Far islets: long and low, mostly haze.
    const islets = 4;
    for (let i = 0; i < islets; i++) {
      const bearing = turn + 0.5 + (i / islets) * Math.PI * 2 + rng.range(-0.4, 0.4);
      const dist = half * rng.range(4.2, 6);
      const h = rng.range(26, 60);
      specs.push({
        x: Math.sin(bearing) * dist, z: -Math.cos(bearing) * dist, h, r: h * rng.range(1.6, 2.4),
        stretch: rng.range(2.6, 4.5), yaw: bearing + Math.PI / 2 + rng.range(-0.4, 0.4), seed: 400 + i * 13,
      });
    }

    // The Tines are not alone: more of their kind stand further out, a broken line of dark
    // pillars leading the eye from the causeway to the open sea.
    const from = TINES.b;
    const line: readonly [number, number, number, number][] = [
      // metres east and south of the second Tine, height, radius
      [36, 60, 21, 6], [62, 88, 14, 4.6], [86, 124, 27, 7], [8, 96, 11, 4], [128, 150, 9, 3.6], [150, 214, 33, 9],
    ];
    for (let k = 0; k < line.length; k++) {
      const [dx, dz, h, r] = line[k];
      const x = from.x + dx, z = from.z + dz;
      if (!outside(x, z, r * 1.4 - 20)) continue;
      specs.push({ x, z, h, r, stretch: 1, yaw: k * 1.3, seed: 600 + k * 7, tine: true });
    }

    this.material = stylizedMaterial({ name: 'Backdrop', vertexColors: true, rim: 0.2 });
    this.mesh = new THREE.Mesh(buildSeaStacks(specs), this.material);
    this.mesh.name = 'Backdrop';
    this.mesh.matrixAutoUpdate = false;
    this.mesh.frustumCulled = false;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.mesh.removeFromParent();
  }
}
