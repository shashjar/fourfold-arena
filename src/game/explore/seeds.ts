// The chime-seeds as the player sees them: forty-odd bronze husks turning in
// the air, each with a soft glow that carries about forty metres. Two draw
// calls for the lot (one instanced mesh, one point cloud).

import * as THREE from 'three';
import { stylizedMaterial } from '../../render/materials';
import { RENDER_ORDER } from '../../render/shared';

export interface SeedSpot {
  index: number;
  x: number; y: number; z: number;
}

const HUSK_COLOR = 0xb9771f;
/** Seconds a husk takes to burst and vanish when picked up. */
const POP = 0.32;

/** A fat teardrop, pointed at both ends, big enough to hold a hand-bell. */
function huskGeometry(): THREE.BufferGeometry {
  const profile = [
    new THREE.Vector2(0.0, -0.52), new THREE.Vector2(0.27, -0.43), new THREE.Vector2(0.41, -0.2), new THREE.Vector2(0.37, 0.06),
    new THREE.Vector2(0.23, 0.34), new THREE.Vector2(0.09, 0.53), new THREE.Vector2(0.0, 0.66),
  ];
  const geo = new THREE.LatheGeometry(profile, 7);
  geo.computeVertexNormals();
  return geo;
}

/** A round, soft-edged dot. */
function glowTexture(): THREE.DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = (x + 0.5) / n * 2 - 1, dy = (y + 0.5) / n * 2 - 1;
      const d = Math.min(1, Math.hypot(dx, dy));
      const a = Math.pow(1 - d, 2.2);
      const i = (y * n + x) * 4;
      data[i] = 255; data[i + 1] = 255; data[i + 2] = 255;
      data[i + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export class SeedField {
  readonly group = new THREE.Group();
  private readonly husks: THREE.InstancedMesh;
  private readonly glow: THREE.Points;
  private readonly glowPos: THREE.BufferAttribute;
  private readonly huskMat: THREE.MeshLambertMaterial;
  private readonly glowMat: THREE.PointsMaterial;
  private readonly glowTex: THREE.DataTexture;
  /** Per seed: 1 = hanging there, 0 = gone, between = bursting. */
  private readonly life: Float32Array;

  constructor(private readonly scene: THREE.Scene, private readonly spots: readonly SeedSpot[]) {
    const n = spots.length;
    this.life = new Float32Array(n).fill(1);

    this.huskMat = stylizedMaterial({ color: HUSK_COLOR, flatShading: true, emissive: 0xff8a1e, emissiveIntensity: 0.42, rim: 0.8, name: 'chime-seed' });
    this.husks = new THREE.InstancedMesh(huskGeometry(), this.huskMat, Math.max(1, n));
    this.husks.count = n;
    this.husks.frustumCulled = false; // the seeds are spread over the whole island
    this.husks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.husks.name = 'chime-seeds';

    const pos = new Float32Array(Math.max(1, n) * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = spots[i].x; pos[i * 3 + 1] = spots[i].y; pos[i * 3 + 2] = spots[i].z; }
    this.glowPos = new THREE.BufferAttribute(pos, 3);
    this.glowPos.setUsage(THREE.DynamicDrawUsage);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', this.glowPos);
    geo.setDrawRange(0, n);
    this.glowTex = glowTexture();
    this.glowMat = new THREE.PointsMaterial({
      map: this.glowTex, size: 3.2, sizeAttenuation: true, transparent: true, opacity: 0.6,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    this.glowMat.color.setRGB(2.1, 1.25, 0.42); // brighter than white: it has to read against a noon sky, and it blooms
    this.glow = new THREE.Points(geo, this.glowMat);
    this.glow.frustumCulled = false;
    this.glow.renderOrder = RENDER_ORDER.particles;
    this.glow.name = 'chime-seed-glow';

    this.group.name = 'explore-seeds';
    this.group.add(this.husks, this.glow);
    scene.add(this.group);
    this.update(0, 0);
  }

  /** Show or hide a seed at once (progress loaded, or reset). */
  set(i: number, present: boolean): void {
    if (i < 0 || i >= this.life.length) return;
    this.life[i] = present ? 1 : 0;
    this.place(i);
  }

  /** The seed was picked up: it swells, bursts and is gone. */
  pop(i: number): void {
    if (i < 0 || i >= this.life.length || this.life[i] <= 0) return;
    this.life[i] = 0.999;
  }

  private place(i: number): void {
    const s = this.spots[i];
    const gone = this.life[i] <= 0;
    this.glowPos.setXYZ(i, s.x, gone ? -1e5 : s.y, s.z);
    this.glowPos.needsUpdate = true;
  }

  /** Turn and bob the husks. `time` in seconds. */
  update(dt: number, time: number): void {
    const n = this.spots.length;
    const m = this.husks.instanceMatrix.array as Float32Array;
    for (let i = 0; i < n; i++) {
      const s = this.spots[i];
      let life = this.life[i];
      if (life > 0 && life < 1) {
        life = Math.max(0, life - dt / POP);
        this.life[i] = life;
        if (life <= 0) this.place(i);
      }
      // bursting: swell to half as big again, then shrink away
      const k = life >= 1 ? 1 : life <= 0 ? 0 : life > 0.6 ? 1 + (1 - life) * 1.25 : (life / 0.6) * 1.5;
      const a = time * 0.7 + i * 2.399963;
      const c = Math.cos(a) * k, sn = Math.sin(a) * k;
      const y = s.y + Math.sin(time * 1.3 + i * 1.7) * 0.05;
      const o = i * 16;
      m[o] = c; m[o + 1] = 0; m[o + 2] = -sn; m[o + 3] = 0;
      m[o + 4] = 0; m[o + 5] = k; m[o + 6] = 0; m[o + 7] = 0;
      m[o + 8] = sn; m[o + 9] = 0; m[o + 10] = c; m[o + 11] = 0;
      m[o + 12] = s.x; m[o + 13] = k > 0 ? y : -1e5; m[o + 14] = s.z; m[o + 15] = 1;
    }
    this.husks.instanceMatrix.needsUpdate = true;
    this.glowMat.opacity = 0.56 + Math.sin(time * 2.1) * 0.07;
  }

  dispose(): void {
    this.scene.remove(this.group);
    this.husks.geometry.dispose();
    this.husks.dispose();
    this.huskMat.dispose();
    this.glow.geometry.dispose();
    this.glowMat.dispose();
    this.glowTex.dispose();
  }
}
