// Guard and Turn: the shape a guarding fighter holds up, its first-person
// counterpart at the edges of the screen, and the block, Turn and guard-break
// flourishes.

import * as THREE from 'three';
import type { Vec3 } from '../../core/math';
import { v3 } from '../../core/math';
import { RENDER_ORDER } from '../shared';
import type { FxCtx } from '../skins/api';
import { UP, chunks, flashAt, puff, ring, setV, sfx } from '../skins/util';
import type { EffectParams, Vfx } from '../vfx';

const SHAPE: EffectParams = {
  color: 0xffffff, intensity: 1.5, alpha: 0.62, rim: 1.5, flat: true, tile: [2.2, 2.2], scroll: [0.02, 0.1], softness: 0.05, erode: -0.42,
  edgeColor: 0xffffff, edgeWidth: 4, side: 'double',
};

const _fwd = new THREE.Vector3();
const _z = new THREE.Vector3(0, 0, 1);
const tA = v3(), tB = v3();

/** The guard a fighter holds in front of them, seen from outside. */
export class GuardShape {
  private mesh: THREE.Mesh | null = null;
  private mat: THREE.ShaderMaterial | null = null;
  private w = 0;
  private pulse = 0;
  private color = -1;

  constructor(private readonly vfx: Vfx, private readonly scene: THREE.Scene) {}

  /** `chest` is the fighter's chest, `forward` their unit look direction, `k` their body scale. */
  update(dt: number, on: boolean, chest: Vec3, forward: Vec3, k: number, color: number): void {
    const target = on ? 1 : 0;
    this.w += (target - this.w) * Math.min(1, dt * (on ? 16 : 10));
    this.pulse = Math.max(0, this.pulse - dt * 4.5);
    if (this.w < 0.02 && !on) {
      if (this.mesh && this.mesh.parent) this.mesh.removeFromParent();
      this.w = 0;
      return;
    }
    let mesh = this.mesh;
    if (!mesh) {
      const mat = this.mat = this.vfx.effectMaterial(SHAPE);
      mesh = this.mesh = new THREE.Mesh(this.vfx.geo.dome, mat);
      mesh.renderOrder = RENDER_ORDER.vfxMesh + 4;
      mesh.frustumCulled = false;
    }
    if (!mesh.parent) this.scene.add(mesh);
    const u = this.mat!.uniforms;
    if (color !== this.color) {
      this.color = color;
      (u.uTint.value as THREE.Color).set(color);
    }
    (u.uColorP.value as THREE.Vector4).y = 1.5 + this.pulse * 3;
    // closes like an iris as it is raised
    (u.uErodeP.value as THREE.Vector4).x = -0.42 + (1 - this.w) * 0.9;
    const d = 0.52 * k;
    mesh.position.set(chest.x + forward.x * d, chest.y + forward.y * d - 0.05 * k, chest.z + forward.z * d);
    mesh.quaternion.setFromUnitVectors(_z, _fwd.set(forward.x, forward.y, forward.z));
    const s = k * (0.55 + 0.45 * this.w) * (1 + this.pulse * 0.12);
    mesh.scale.set(0.78 * s, 0.98 * s, 0.26 * s);
  }

  /** A blow landed on the guard. */
  hit(strength: number): void {
    this.pulse = Math.min(1.5, this.pulse + strength);
  }

  hide(): void {
    this.w = 0;
    this.pulse = 0;
    if (this.mesh && this.mesh.parent) this.mesh.removeFromParent();
  }

  dispose(): void {
    this.hide();
    this.mat?.dispose();
    this.mat = null;
    this.mesh = null;
  }
}

const SCREEN_VERT = /* glsl */ `
varying vec2 vP;
void main() {
  vP = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;
const SCREEN_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uAmount;
uniform float uFlash;
uniform float uCrack;
uniform float uTime;
uniform float uAspect;
varying vec2 vP;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec2 p = vP;
  // distance to the frame: 0 in the middle, 1 at the border
  vec2 q = abs(p);
  float edge = max(q.x, q.y * 0.94 + 0.06);
  float round = length(q * vec2(0.9, 1.0));
  float d = mix(edge, round, 0.45);
  // facets: a skewed lattice of flat panes, each with its own brightness
  vec2 g = vec2(p.x * uAspect, p.y) * 5.0;
  g = vec2(g.x + g.y * 0.5, g.y * 1.1547);
  vec2 cell = floor(g);
  vec2 f = fract(g);
  float tri = step(f.x + f.y, 1.0);
  float pane = hash(cell + tri * 17.0);
  float shimmer = 0.6 + 0.4 * sin(uTime * 2.2 + pane * 6.283);
  float line = min(min(f.x, f.y), abs(f.x + f.y - 1.0));
  float seam = 1.0 - smoothstep(0.0, 0.045, line);
  // a frame round the view: the middle stays clear, the corners are thickest
  float rim = smoothstep(0.8 - uAmount * 0.06, 1.05, d);
  rim *= rim;
  float body = rim * (0.35 + 0.5 * pane * shimmer) + rim * seam * 0.9;
  // a blow lights the panes of the frame for a moment
  float flash = uFlash * (0.02 + 0.6 * smoothstep(0.72, 1.05, d)) * (0.7 + 0.3 * pane);
  // breaking: panes drop out
  float gone = step(pane, uCrack);
  float a = (body * uAmount * (1.0 - gone) + flash) ;
  vec3 col = uColor * (0.9 + 0.6 * seam) + vec3(1.0) * flash * 0.6;
  gl_FragColor = vec4(col * a, a * 0.55);
}`;

/** The viewed fighter's own guard: element-coloured facets closing in from the edges of the screen. */
export class GuardScreen {
  private readonly mesh: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;
  private w = 0;
  private flashV = 0;
  private crack = 0;
  private t = 0;

  constructor(private readonly fpCamera: THREE.PerspectiveCamera) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(0xffffff) }, uAmount: { value: 0 }, uFlash: { value: 0 }, uCrack: { value: 0 }, uTime: { value: 0 }, uAspect: { value: 1.78 } },
      vertexShader: SCREEN_VERT, fragmentShader: SCREEN_FRAG,
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = RENDER_ORDER.firstPerson + 20;
    this.mesh.visible = false;
    fpCamera.add(this.mesh);
  }

  update(dt: number, on: boolean, color: number): void {
    this.t += dt;
    this.w += ((on ? 1 : 0) - this.w) * Math.min(1, dt * (on ? 18 : 9));
    this.flashV = Math.max(0, this.flashV - dt * 5);
    if (this.crack > 0) this.crack = Math.max(0, this.crack - dt * 1.6);
    const visible = this.w > 0.01 || this.flashV > 0.01;
    this.mesh.visible = visible;
    if (!visible) return;
    const u = this.mat.uniforms;
    (u.uColor.value as THREE.Color).set(color);
    u.uAmount.value = this.w;
    u.uFlash.value = this.flashV;
    u.uCrack.value = this.crack;
    u.uTime.value = this.t;
    u.uAspect.value = this.fpCamera.aspect;
  }

  flash(strength: number): void { this.flashV = Math.min(1.4, this.flashV + strength); }
  /** The guard gives way: panes fall out while it fades. */
  shatter(): void { this.crack = 1; this.flashV = 1.2; }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}

// ---------------------------------------------------------------------------
// Flourishes
// ---------------------------------------------------------------------------

/** A blow stopped by a guard: flash and ring at the point of contact. */
export function blockBurst(fx: FxCtx, pos: Vec3, forward: Vec3, color: number, mine: boolean): void {
  const vfx = fx.vfx;
  flashAt(vfx, pos, 0.55, 0xffffff, 0.07, false);
  ring(vfx, pos, mine ? 0.7 : 1.4, color, 0.26, 2.6, 0, forward);
  puff(vfx, 'hitSparks', pos, mine ? 0.45 : 1, color, 1, forward);
  sfx(fx.audio, 'guard.block', mine ? null : pos, 0.95, 0.96 + Math.random() * 0.08);
}

/** A successful Turn: the attack is thrown back with a bright sweep. */
export function turnBurst(fx: FxCtx, pos: Vec3, forward: Vec3, color: number, mine: boolean): void {
  const vfx = fx.vfx;
  flashAt(vfx, pos, 0.8, 0xffffff, 0.1, !mine);
  ring(vfx, pos, mine ? 1.0 : 2.6, 0xffffff, 0.32, 3.2, 0, forward);
  ring(vfx, pos, mine ? 0.65 : 1.6, color, 0.45, 2.6, 0, forward);
  // a crescent that whips round and flies off along the redirect
  vfx.meshEffect({
    geometry: vfx.geo.crescent, material: { color, intensity: 2.6, tile: [1, 1], softness: 0.25, heat: 3, heatBias: 0.4, fadeUV: [0.1, 0.1, 0, 0] },
    position: pos, direction: UP, scale: [mine ? 0.35 : 0.5, mine ? 0.9 : 1.3, 'outCubic'], spin: 26, erode: [-0.3, 1, 'inQuad'], life: 0.34,
    velocity: setV(tA, forward.x * 3, forward.y * 3, forward.z * 3),
  });
  puff(vfx, 'flashStar', pos, mine ? 0.35 : 1.1, 0xffffff, 1);
  puff(vfx, 'hitSparks', pos, 1.3, color, 2, forward, setV(tB, forward.x * 6, forward.y * 6, forward.z * 6));
  sfx(fx.audio, 'turn.success', mine ? null : pos, 1);
}

/** The guard gives way: it bursts into shards. */
export function breakBurst(fx: FxCtx, pos: Vec3, forward: Vec3, color: number, mine: boolean): void {
  const vfx = fx.vfx;
  flashAt(vfx, pos, 0.8, color, 0.1, !mine);
  ring(vfx, pos, mine ? 1.0 : 2.4, color, 0.4, 2.4, 0, forward);
  puff(vfx, 'iceShards', pos, mine ? 0.5 : 1.5, color, 2.5, setV(tA, -forward.x, -forward.y + 0.3, -forward.z));
  if (!mine) chunks(vfx, pos, 10, color, 0.16, 7, setV(tA, -forward.x, 0.5, -forward.z), 1.3, 1.2);
  sfx(fx.audio, 'guard.break', mine ? null : pos, 1.1);
  fx.feel.shake(mine ? 0.6 : 0.3, pos);
}
