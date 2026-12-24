// The light that stands up out of the needle when the Rest wakes: two nested
// columns of additive light, bright at the bell and fading into the sky, that
// rise in a few seconds, hold, and thin away. Visible from anywhere on the island.

import * as THREE from 'three';
import { RENDER_ORDER } from '../../render/shared';

const HEIGHT = 620;
const RISE = 4.2;
const HOLD = 26;
const FADE = 22;

function column(radiusBottom: number, radiusTop: number, color: number, power: number): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, HEIGHT, 18, 10, true);
  geo.translate(0, HEIGHT / 2, 0);
  const pos = geo.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color(color);
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / HEIGHT;
    const f = Math.pow(1 - t, power);
    col[i * 3] = c.r * f; col[i * 3 + 1] = c.g * f; col[i * 3 + 2] = c.b * f;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = RENDER_ORDER.vfxMesh;
  return mesh;
}

export class RestBeacon {
  readonly group = new THREE.Group();
  private readonly core: THREE.Mesh;
  private readonly halo: THREE.Mesh;
  /** Seconds since it was lit; negative when dark. */
  private age = -1;

  constructor(private readonly scene: THREE.Scene, x: number, y: number, z: number) {
    this.core = column(1.1, 3.2, 0xfff0c8, 1.6);
    this.halo = column(3.4, 16, 0xffb04a, 2.4);
    this.group.add(this.halo, this.core);
    this.group.position.set(x, y, z);
    this.group.visible = false;
    this.group.name = 'explore-beacon';
    scene.add(this.group);
  }

  get lit(): boolean { return this.age >= 0; }

  /** Light it (or light it again from the start). */
  light(): void {
    this.age = 0;
    this.group.visible = true;
  }

  /** Put it out at once. */
  douse(): void {
    this.age = -1;
    this.group.visible = false;
  }

  update(dt: number): void {
    if (this.age < 0) return;
    this.age += dt;
    const a = this.age;
    if (a >= RISE + HOLD + FADE) { this.douse(); return; }
    const rise = Math.min(1, a / RISE);
    const up = 1 - Math.pow(1 - rise, 3);
    const fade = a < RISE + HOLD ? 1 : 1 - (a - RISE - HOLD) / FADE;
    const breathe = 0.86 + 0.14 * Math.sin(a * 1.7);
    this.group.scale.set(1, Math.max(0.001, up), 1);
    this.group.rotation.y = a * 0.12;
    (this.core.material as THREE.MeshBasicMaterial).opacity = fade * (0.55 + 0.45 * rise) * breathe;
    (this.halo.material as THREE.MeshBasicMaterial).opacity = fade * 0.42 * rise * breathe;
  }

  dispose(): void {
    this.scene.remove(this.group);
    for (const m of [this.core, this.halo]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}
