// Draws the arena furniture that modes add to the world (Ledgefall tiles, the lantern, markers).

import * as THREE from 'three';
import { stylizedMaterial } from '../render/materials';
import type { Match } from './match/match';
import type { MatchProp } from './match/types';

interface View {
  prop: MatchProp;
  mesh: THREE.Mesh;
  mat: THREE.Material & { color?: THREE.Color; emissive?: THREE.Color; emissiveIntensity?: number };
  light: THREE.PointLight | null;
  baseY: number;
  seed: number;
}

const BOX = new THREE.BoxGeometry(2, 2, 2);
const HEX = new THREE.CylinderGeometry(1, 0.94, 1, 6, 1);
const ROUND = new THREE.CylinderGeometry(1, 1, 1, 20, 1);
const ORB = new THREE.IcosahedronGeometry(1, 2);
HEX.translate(0, 0.5, 0);
ROUND.translate(0, 0.5, 0);

export class PropView {
  readonly group = new THREE.Group();
  private readonly views = new Map<number, View>();
  private readonly offs: (() => void)[] = [];
  private time = 0;

  constructor(scene: THREE.Scene, match: Match) {
    this.group.name = 'match-props';
    scene.add(this.group);
    for (const p of match.props.values()) this.add(p);
    this.offs.push(
      match.events.on('propAdd', (p) => this.add(p)),
      match.events.on('propRemove', (p) => this.remove(p.id)),
      match.events.on('propChange', (p) => this.refresh(p)),
    );
  }

  private add(p: MatchProp): void {
    this.remove(p.id);
    const glow = p.look === 'lantern' || p.glow > 0.01;
    const mat = (glow
      ? new THREE.MeshStandardMaterial({ color: p.color, emissive: p.color, emissiveIntensity: 0.4 + p.glow * 2.2, flatShading: true, roughness: 0.6 })
      : stylizedMaterial({ color: p.color, flatShading: true })) as View['mat'];
    let geo: THREE.BufferGeometry;
    if (p.look === 'lantern') geo = ORB;
    else if (p.shape === 'box') geo = BOX;
    else geo = p.look === 'tile' ? HEX : ROUND;
    const mesh = new THREE.Mesh(geo, mat);
    if (p.look === 'lantern') {
      mesh.scale.setScalar(p.sx);
      mesh.position.set(p.x, p.y + p.sy * 0.5, p.z);
    } else if (p.shape === 'box') {
      mesh.scale.set(p.sx, p.sy, p.sz);
      mesh.position.set(p.x, p.y, p.z);
      mesh.rotation.y = p.yaw;
    } else {
      mesh.scale.set(p.sx, p.sy, p.sx);
      mesh.position.set(p.x, p.y, p.z);
      mesh.rotation.y = p.yaw;
    }
    mesh.castShadow = p.look !== 'marker';
    mesh.receiveShadow = true;
    let light: THREE.PointLight | null = null;
    if (p.look === 'lantern') {
      light = new THREE.PointLight(p.color, 30, 26, 1.6);
      light.position.set(p.x, p.y + p.sy * 0.5, p.z);
      this.group.add(light);
    }
    this.group.add(mesh);
    this.views.set(p.id, { prop: p, mesh, mat, light, baseY: mesh.position.y, seed: (p.id * 12.9898) % 6.283 });
  }

  private remove(id: number): void {
    const v = this.views.get(id);
    if (!v) return;
    this.group.remove(v.mesh);
    if (v.light) this.group.remove(v.light);
    v.mat.dispose();
    this.views.delete(id);
  }

  private refresh(p: MatchProp): void {
    const v = this.views.get(p.id);
    if (!v) return;
    v.prop = p;
    v.mat.color?.setHex(p.color);
    if (v.mat.emissive) {
      v.mat.emissive.setHex(p.color);
      v.mat.emissiveIntensity = 0.4 + p.glow * 2.2;
    }
    if (v.light) v.light.intensity = 6 + p.glow * 30;
  }

  update(dt: number): void {
    this.time += dt;
    for (const v of this.views.values()) {
      const p = v.prop;
      if (p.look === 'lantern') {
        v.mesh.position.y = v.baseY + Math.sin(this.time * 1.3 + v.seed) * 0.12;
        v.mesh.rotation.y += dt * 0.5;
      } else if (p.wear > 0.01) {
        // a tile about to fall trembles and sags
        const k = p.wear;
        v.mesh.position.y = v.baseY - k * 0.12 + Math.sin(this.time * 38 + v.seed) * 0.035 * k;
        v.mesh.rotation.z = Math.sin(this.time * 31 + v.seed * 2) * 0.012 * k;
      } else if (v.mesh.position.y !== v.baseY) {
        v.mesh.position.y = v.baseY;
        v.mesh.rotation.z = 0;
      }
    }
  }

  dispose(): void {
    for (const off of this.offs) off();
    for (const id of [...this.views.keys()]) this.remove(id);
    this.group.removeFromParent();
  }
}
