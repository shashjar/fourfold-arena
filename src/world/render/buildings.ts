// Buildings: every structure in the world data, merged into a few dozen meshes.
//
// Structures are grouped by map cell so three.js can frustum-cull them and keep
// far-away ones out of the shadow pass. Everything opaque in a cell shares one
// mesh and one material (the colours are baked per vertex by structures.ts); the
// emissive accents (lantern flames, shrine hearts, spring lights) are gathered per
// glow material for the whole island, bright enough to bloom softly.

import * as THREE from 'three';
import { stylizedMaterial } from '../../render/materials';
import type { Structure, StructureMaterial, WorldData } from '../api';
import { STRUCTURE_PALETTE, buildStructureMeshes } from './structures';

const CELL = 80;
/** Emissive strength of the glow materials by day; they brighten as the light goes. */
const GLOW_DAY = 1.5;
const GLOW_NIGHT = 3.4;

const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  let count = 0;
  for (const g of parts) count += g.getAttribute('position').count;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), col = new Float32Array(count * 3);
  let o = 0;
  for (const g of parts) {
    const n = g.getAttribute('position').count * 3;
    pos.set((g.getAttribute('position').array as Float32Array).subarray(0, n), o);
    nor.set((g.getAttribute('normal').array as Float32Array).subarray(0, n), o);
    col.set((g.getAttribute('color').array as Float32Array).subarray(0, n), o);
    o += n;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
};

export class Buildings {
  readonly group = new THREE.Group();
  /** Triangles in all structure meshes. */
  readonly triangles: number;
  private readonly solid: THREE.MeshLambertMaterial;
  private readonly glows: THREE.MeshLambertMaterial[] = [];

  constructor(world: WorldData) {
    this.group.name = 'Buildings';
    this.solid = stylizedMaterial({ name: 'Structures', vertexColors: true, rim: 0.3 });

    const cells = new Map<number, Structure[]>();
    for (const st of world.structures) {
      const key = Math.floor(st.x / CELL) * 4096 + Math.floor(st.z / CELL);
      const list = cells.get(key);
      if (list) list.push(st);
      else cells.set(key, [st]);
    }
    const glowParts = new Map<StructureMaterial, THREE.BufferGeometry[]>();
    let triangles = 0;
    for (const list of cells.values()) {
      const solids: THREE.BufferGeometry[] = [];
      for (const { material, geometry } of buildStructureMeshes(list)) {
        if (STRUCTURE_PALETTE[material].emissive !== undefined) {
          const bucket = glowParts.get(material);
          if (bucket) bucket.push(geometry);
          else glowParts.set(material, [geometry]);
        } else solids.push(geometry);
      }
      if (solids.length === 0) continue;
      const geometry = merge(solids);
      triangles += geometry.getAttribute('position').count / 3;
      const mesh = new THREE.Mesh(geometry, this.solid);
      mesh.name = 'Structures';
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
    for (const [material, parts] of glowParts) {
      const geometry = merge(parts);
      triangles += geometry.getAttribute('position').count / 3;
      const glow = stylizedMaterial({
        name: `Structures ${material}`, vertexColors: true, rim: 0,
        emissive: STRUCTURE_PALETTE[material].emissive, emissiveIntensity: GLOW_DAY,
      });
      this.glows.push(glow);
      const mesh = new THREE.Mesh(geometry, glow);
      mesh.name = `Structures ${material}`;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    }
    this.triangles = triangles;
  }

  /** `day` is the shared day factor (1 = full day, 0 = night): glows burn brighter in the dark. */
  update(day: number): void {
    const k = GLOW_NIGHT + (GLOW_DAY - GLOW_NIGHT) * day;
    for (let i = 0; i < this.glows.length; i++) this.glows[i].emissiveIntensity = k;
  }

  dispose(): void {
    this.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
    });
    this.solid.dispose();
    for (const g of this.glows) g.dispose();
    this.group.removeFromParent();
  }
}
