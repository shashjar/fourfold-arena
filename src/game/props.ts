// Draws the arena furniture that modes add to the world (Ledgefall tiles, the lantern, markers).

import * as THREE from 'three';
import { stylizedMaterial } from '../render/materials';
import type { Match } from './match/match';
import type { MatchProp } from './match/types';

interface View {
  prop: MatchProp;
  mesh: THREE.Mesh;
  mat: THREE.Material & { color?: THREE.Color; emissive?: THREE.Color; emissiveIntensity?: number; opacity?: number };
  /** A second material owned by this view (the faint fill of a ground ring, the halo of the lantern). */
  extra: (THREE.Material & { color?: THREE.Color; opacity?: number }) | null;
  light: THREE.PointLight | null;
  baseY: number;
  seed: number;
  /** A flat marker: drawn as a ring of light on the ground, not as a solid. */
  ring: boolean;
}

/** A flat, wide marker cylinder is a boundary on the ground (the reach of the lantern's light). */
const isGroundRing = (p: MatchProp): boolean => p.look === 'marker' && p.shape === 'cyl' && p.sy < 0.25 && p.sx > 1;

const BOX = new THREE.BoxGeometry(2, 2, 2);
const HEX = new THREE.CylinderGeometry(1, 0.94, 1, 6, 1);
const ROUND = new THREE.CylinderGeometry(1, 1, 1, 20, 1);
const ORB = new THREE.IcosahedronGeometry(1, 2);
HEX.translate(0, 0.5, 0);
ROUND.translate(0, 0.5, 0);
const RING = new THREE.RingGeometry(0.982, 1, 96);
const FILL = new THREE.CircleGeometry(0.982, 48);
RING.rotateX(-Math.PI / 2);
FILL.rotateX(-Math.PI / 2);

let haloTex: THREE.DataTexture | null = null;
/** A soft round glow, bright in the middle and gone at the rim. */
function haloTexture(): THREE.DataTexture {
  if (haloTex) return haloTex;
  const n = 64, data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const d = Math.min(1, Math.hypot(x - (n - 1) / 2, y - (n - 1) / 2) / (n / 2));
      const a = Math.pow(1 - d, 2.2);
      const i = (y * n + x) * 4;
      data[i] = 255; data[i + 1] = 255; data[i + 2] = 255; data[i + 3] = Math.round(a * 255);
    }
  }
  haloTex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  haloTex.colorSpace = THREE.SRGBColorSpace;
  haloTex.magFilter = THREE.LinearFilter;
  haloTex.minFilter = THREE.LinearFilter;
  haloTex.needsUpdate = true;
  return haloTex;
}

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
    if (isGroundRing(p)) {
      // a thin bright rim and the faintest wash inside it: enough to read the boundary, never a slab of light
      const mat = new THREE.MeshBasicMaterial({ color: p.color, transparent: true, opacity: 0.25 + p.glow * 0.6, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      const fill = new THREE.MeshBasicMaterial({ color: p.color, transparent: true, opacity: 0.02 + p.glow * 0.05, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      const mesh = new THREE.Mesh(RING, mat);
      mesh.scale.setScalar(p.sx);
      mesh.position.set(p.x, p.y + 0.09, p.z);
      mesh.renderOrder = 2;
      const inner = new THREE.Mesh(FILL, fill);
      inner.renderOrder = 2;
      mesh.add(inner);
      this.group.add(mesh);
      this.views.set(p.id, { prop: p, mesh, mat, extra: fill, light: null, baseY: mesh.position.y, seed: 0, ring: true });
      return;
    }
    const lantern = p.look === 'lantern';
    const glow = lantern || p.glow > 0.01;
    const mat = (glow
      ? new THREE.MeshStandardMaterial({ color: p.color, emissive: p.color, emissiveIntensity: lantern ? 0.5 + p.glow * 1.1 : 0.4 + p.glow * 2.2, flatShading: true, roughness: 0.6 })
      : stylizedMaterial({ color: p.color, flatShading: true })) as View['mat'];
    let geo: THREE.BufferGeometry;
    if (lantern) geo = ORB;
    else if (p.shape === 'box') geo = BOX;
    else geo = p.look === 'tile' ? HEX : ROUND;
    const mesh = new THREE.Mesh(geo, mat);
    if (lantern) {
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
    mesh.castShadow = p.look !== 'marker' && !lantern;
    mesh.receiveShadow = !lantern;
    let light: THREE.PointLight | null = null;
    let extra: View['extra'] = null;
    if (lantern) {
      light = new THREE.PointLight(p.color, 8 + p.glow * 26, 30, 1.7);
      light.position.set(p.x, p.y + p.sy * 0.5, p.z);
      this.group.add(light);
      // a soft halo, so it reads as a light and not as a ball
      const halo = new THREE.SpriteMaterial({ map: haloTexture(), color: p.color, transparent: true, opacity: 0.15 + p.glow * 0.45, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      const sprite = new THREE.Sprite(halo);
      sprite.scale.setScalar(5.5);
      sprite.renderOrder = 3;
      mesh.add(sprite);
      extra = halo;
    }
    this.group.add(mesh);
    this.views.set(p.id, { prop: p, mesh, mat, extra, light, baseY: mesh.position.y, seed: (p.id * 12.9898) % 6.283, ring: false });
  }

  private remove(id: number): void {
    const v = this.views.get(id);
    if (!v) return;
    this.group.remove(v.mesh);
    if (v.light) this.group.remove(v.light);
    v.mat.dispose();
    v.extra?.dispose();
    this.views.delete(id);
  }

  private refresh(p: MatchProp): void {
    const v = this.views.get(p.id);
    if (!v) return;
    v.prop = p;
    v.mat.color?.setHex(p.color);
    if (v.ring) {
      v.mat.opacity = 0.25 + p.glow * 0.6;
      if (v.extra) { v.extra.color?.setHex(p.color); v.extra.opacity = 0.02 + p.glow * 0.05; }
      return;
    }
    const lantern = p.look === 'lantern';
    if (v.mat.emissive) {
      v.mat.emissive.setHex(p.color);
      v.mat.emissiveIntensity = lantern ? 0.5 + p.glow * 1.1 : 0.4 + p.glow * 2.2;
    }
    if (v.light) { v.light.color.setHex(p.color); v.light.intensity = 8 + p.glow * 26; }
    if (lantern && v.extra) { v.extra.color?.setHex(p.color); v.extra.opacity = 0.15 + p.glow * 0.45; }
  }

  update(dt: number): void {
    this.time += dt;
    for (const v of this.views.values()) {
      const p = v.prop;
      if (v.ring) continue;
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
