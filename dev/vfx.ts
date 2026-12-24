// VFX library demo. ?demo=NAME plays one showcase on a loop; ?demo=all lays out everything.
// ?freeze=SECONDS simulates forward to a fixed time and holds that frame (for screenshots).
// ?quality=low|medium|high, ?bloom=0, ?page=N (particles showcase).

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { Quality } from '../src/core/settings';
import { getNoiseTexture } from '../src/render/noise';
import { ELEMENT_COLORS as E, GLSL_SHARED_UNIFORMS, GLSL_SKY, sharedUniforms } from '../src/render/shared';
import {
  EFFECT_MATERIALS as MAT, PARTICLE_PRESET_NAMES, VFX_ELEMENTS, Vfx,
  type DecalKind, type MeshEffectHandle, type ParticleEmitter, type RibbonHandle, type TelegraphShape, type VfxElement,
} from '../src/render/vfx';

const params = new URLSearchParams(location.search);
const demoName = params.get('demo') ?? 'explosions';
const freeze = params.has('freeze') ? Number(params.get('freeze')) : -1;
const quality = (params.get('quality') ?? 'high') as Quality;
const page = Number(params.get('page') ?? 0);

// ---------------------------------------------------------------------------
// Renderer: HDR target, bloom, ACES, sRGB out.
// ---------------------------------------------------------------------------
const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.9;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 600);

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
composer.setPixelRatio(renderer.getPixelRatio());
composer.setSize(window.innerWidth, window.innerHeight);
composer.addPass(new RenderPass(scene, camera));
if (params.get('bloom') !== '0') composer.addPass(new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.6, 0.5, 1.0));
composer.addPass(new OutputPass());

// ---------------------------------------------------------------------------
// Dusk scene.
// ---------------------------------------------------------------------------
getNoiseTexture();
sharedUniforms.uZenith.value.set(0x26306a);
sharedUniforms.uHorizon.value.set(0xd08a8c);
sharedUniforms.uSunColor.value.set(0xffa878).multiplyScalar(1.25);
sharedUniforms.uShadowTint.value.set(0x6466a4);
sharedUniforms.uAmbient.value.set(0x8a8ed0).multiplyScalar(0.85);
// low sun from behind the camera's left shoulder: effects are front-lit, the sky ahead is the cool side of dusk
sharedUniforms.uSunDir.value.set(-0.72, 0.3, 0.5).normalize();
sharedUniforms.uDayFactor.value = 0.35;
sharedUniforms.uFogDensity.value = 0.004;
sharedUniforms.uWind.value.set(0.8, 0.6, 0.3, 0);

const groundHeight = (x: number, z: number): number =>
  0.3 * Math.sin(x * 0.13) * Math.cos(z * 0.11) + 0.12 * Math.sin(x * 0.31 + 1.3) * Math.sin(z * 0.27 + 0.4);

{
  // sky dome from the shared gradient
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(400, 32, 16),
    new THREE.ShaderMaterial({
      uniforms: { ...sharedUniforms },
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: `${GLSL_SHARED_UNIFORMS}\n${GLSL_SKY}\nvarying vec3 vDir; void main(){ vec3 d = normalize(vDir); vec3 c = skyColor(d) * 0.85; float s = max(dot(d, uSunDir), 0.0); c += uSunColor * 1.2 * smoothstep(0.9996, 0.9998, s); gl_FragColor = vec4(c, 1.0); }`,
      side: THREE.BackSide, depthWrite: false, depthTest: false,
    }),
  );
  sky.renderOrder = -1000;
  sky.frustumCulled = false;
  scene.add(sky);

  const geo = new THREE.PlaneGeometry(300, 300, 240, 240);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  const a = new THREE.Color(0x6f8a5c), b = new THREE.Color(0xa08a68), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = groundHeight(x, z);
    pos.setY(i, h);
    const n = 0.5 + 0.5 * Math.sin(x * 0.7 + Math.sin(z * 0.9) * 1.3) * Math.sin(z * 0.6 + 0.7);
    c.copy(a).lerp(b, Math.min(1, Math.max(0, n * 0.6 + h * 0.6)));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  scene.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true })));

  const sun = new THREE.DirectionalLight(new THREE.Color(0xffa878), 2.2);
  sun.position.copy(sharedUniforms.uSunDir.value).multiplyScalar(50);
  scene.add(sun);
  scene.add(new THREE.HemisphereLight(0x7a80d0, 0x5a4858, 2.2));
  scene.fog = new THREE.FogExp2(new THREE.Color(0xa87890).multiplyScalar(0.6), 0.0045);
}

// ?heightmap=1 publishes a terrain height texture, as the real game does, to exercise the GPU ground lookup
if (params.get('heightmap') === '1') {
  const N = 256, world = 300;
  const data = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) data[j * N + i] = groundHeight(((i + 0.5) / N - 0.5) * world, ((j + 0.5) / N - 0.5) * world);
  const tex = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.FloatType);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  sharedUniforms.uHeightMap.value = tex;
  sharedUniforms.uInvWorld.value = 1 / world;
}

const refMat = new THREE.MeshLambertMaterial({ color: 0x8c8478 });
const addBox = (x: number, z: number, w: number, h: number, d: number, yaw = 0): THREE.Mesh => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), refMat);
  m.position.set(x, groundHeight(x, z) + h / 2 - 0.05, z);
  m.rotation.y = yaw;
  scene.add(m);
  return m;
};

// ---------------------------------------------------------------------------
// VFX + showcase runner.
// ---------------------------------------------------------------------------
const vfx = new Vfx(scene, { quality, groundHeight });
vfx.onFlash = (strength) => { sharedUniforms.uFlash.value = Math.min(1, sharedUniforms.uFlash.value + strength); };
let shakeLog = 0;
vfx.onShake = (strength) => { shakeLog = Math.max(shakeLog, strength); };
vfx.warmup(renderer, camera);
(window as any).__vfx = vfx;

const V = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

/** One showcase instance placed at an origin; events repeat every `period` seconds. */
class Stage {
  readonly origin = V();
  period = 3;
  private readonly events: { t: number; fn: () => void }[] = [];
  private readonly ticks: ((t: number, dt: number) => void)[] = [];
  private t = 0;
  private first = true;

  constructor(x: number, z: number) { this.origin.set(x, groundHeight(x, z), z); }
  /** A point relative to the stage origin; y is height above the local ground. */
  p(x: number, y: number, z: number, out = V()): THREE.Vector3 {
    const wx = this.origin.x + x, wz = this.origin.z + z;
    return out.set(wx, groundHeight(wx, wz) + y, wz);
  }
  at(t: number, fn: () => void): void { this.events.push({ t, fn }); this.events.sort((a, b) => a.t - b.t); }
  tick(fn: (t: number, dt: number) => void): void { this.ticks.push(fn); }
  box(x: number, z: number, w: number, h: number, d: number, yaw = 0): THREE.Mesh { return addBox(this.origin.x + x, this.origin.z + z, w, h, d, yaw); }
  label(text: string, x: number, y: number, z: number): void { addLabel(text, this.p(x, y, z)); }
  update(dt: number): void {
    const prev = this.first ? -1 : this.t;
    this.first = false;
    this.t += dt;
    for (const e of this.events) if (e.t > prev && e.t <= this.t) e.fn();
    for (const f of this.ticks) f(this.t, dt);
    if (this.t >= this.period) { this.t -= this.period; this.first = true; }
  }
}

interface Showcase { cam?: [number, number, number, number, number, number]; build(s: Stage): void }
const showcases: Record<string, Showcase> = {};
const labels: { el: HTMLDivElement; pos: THREE.Vector3 }[] = [];
const showLabels = demoName !== 'all';
const addLabel = (text: string, pos: THREE.Vector3): void => {
  if (!showLabels) return;
  const el = document.createElement('div');
  el.className = 'label';
  el.textContent = text;
  document.body.appendChild(el);
  labels.push({ el, pos: pos.clone() });
};

// --- particle presets, six per page (?page=N) --------------------------------
showcases.particles = {
  cam: [0, 1.9, 6.5, 0, 1.2, 0],
  build(s) {
    s.period = 2.4;
    const per = 6;
    const names = PARTICLE_PRESET_NAMES.slice(page * per, page * per + per);
    names.forEach((name, i) => {
      const cx = (i - (names.length - 1) / 2) * 2.3;
      const flat = name === 'ripple' || name === 'dustRing' || name === 'shockDust';
      const p = s.p(cx, flat ? 0.08 : 1.0, 0);
      s.label(name, cx, 0, 1.6);
      s.at(0.05, () => vfx.burst(name, p));
      s.at(1.2, () => vfx.burst(name, p));
    });
  },
};

// --- fire --------------------------------------------------------------------
const FLAME = MAT.flame;
showcases.fire = {
  build(s) {
    s.period = 3.6;
    // a standing fire: flame body mesh + licks + embers + smoke + flickering light
    const b = s.p(-3.4, 0.15, 0.4);
    s.box(-3.4, 0.4, 0.7, 0.3, 0.7);
    const top = b.clone().add(V(0, 0.2, 0));
    const lick = vfx.emitter('flameLick', { rate: 26, jitter: 0.18 }); lick.position.copy(top);
    const emb = vfx.emitter('embers', { rate: 12 }); emb.position.copy(top).y += 0.3;
    const smk = vfx.emitter('smokeDark', { rate: 2.5, alpha: 0.45, size: [0.4, 0.7] }); smk.position.copy(top).y += 1.4;
    vfx.meshEffect({
      geometry: vfx.geo.teardrop, position: top.clone().add(V(0, 0.3, 0)), direction: V(0, -1, 0), shape: V(0.36, 0.36, 0.46), life: Infinity,
      material: { ...FLAME, scroll: [0, 1.5], erode: 0.1, displace: 0.5, displaceSpeed: 1.6 },
    });
    vfx.light({ pos: top.clone().add(V(0, 1.1, 0)), color: E.fire.body, intensity: 45, distance: 10, life: Infinity, decay: 0, flicker: 0.4 });
    s.at(0, () => vfx.decal({ kind: 'scorch', pos: b, radius: 1.1, life: s.period + 0.5, fade: 0.2 }));

    // a fireball: teardrop shell + lumpy core + ribbon + embers + light, then it bursts
    const from = s.p(-1.6, 1.9, -2.5), to = s.p(0.6, 0.5, 0.8);
    const pos = V(), vel = V(), dir = V(), lightPos = V();
    let shell: MeshEffectHandle | null = null, core: MeshEffectHandle | null = null, trail: RibbonHandle | null = null;
    let sparks: ParticleEmitter | null = null, smoke: ParticleEmitter | null = null;
    const T0 = 0.5, T1 = 1.5;
    s.at(T0, () => {
      dir.subVectors(to, from).normalize();
      pos.copy(from); lightPos.copy(from).y += 0.8;
      shell = vfx.meshEffect({
        geometry: vfx.geo.teardrop, position: from, direction: dir, shape: V(0.36, 0.36, 0.36), life: Infinity, intro: 0.15, scale: [0.2, 1, 'outBack'],
        material: { ...FLAME, intensity: 1.6, scroll: [0, -2.6], erode: 0.08, displace: 0.35, displaceSpeed: 2, edgeColor: E.fire.edge },
      });
      core = vfx.meshEffect({
        geometry: vfx.geo.blob, position: from, life: Infinity, scale: 0.24, spin: 5,
        material: { ...MAT.fireCore, erode: -0.2 },
      });
      trail = vfx.ribbon({ width: 0.5, life: 0.4, color: E.fire.body, coreColor: 0xffd27a, intensity: 1.3, erode: [0.05, 1], noiseTile: [0.6, 0.6], noiseSpeed: 1.5 });
      sparks = vfx.emitter('embers', { rate: 50, speed: [0.3, 1.4], spread: Math.PI, life: [0.4, 0.9] });
      smoke = vfx.emitter('smokeDark', { rate: 9, size: [0.25, 0.45], alpha: 0.4, life: [0.7, 1.2], speed: [0.1, 0.4] });
      vfx.light({ pos: lightPos, color: E.fire.body, intensity: 50, distance: 9, life: T1 - T0, decay: 0, flicker: 0.25, follow: lightPos });
    });
    s.tick((t) => {
      if (t < T0 || t > T1 || !shell) return;
      const k = (t - T0) / (T1 - T0);
      pos.lerpVectors(from, to, k);
      pos.y += Math.sin(k * Math.PI) * 0.7;
      lightPos.copy(pos).y += 0.8;
      vel.subVectors(to, from).multiplyScalar(1 / (T1 - T0));
      vel.y += Math.cos(k * Math.PI) * 0.7 * Math.PI / (T1 - T0);
      dir.copy(vel).normalize();
      shell.setPosition(pos); shell.setDirection(dir);
      core!.setPosition(pos);
      trail!.push(pos);
      sparks!.position.copy(pos); sparks!.velocity.copy(vel).multiplyScalar(0.25);
      smoke!.position.copy(pos);
    });
    s.at(T1, () => {
      shell?.stop(0.08); core?.stop(0.08); trail?.end(); sparks?.stop(); smoke?.stop();
      shell = null;
      vfx.explosion('fire', to, 1);
    });

    // a flame stream: scrolling cone + licks along it
    const src = s.p(2.2, 1.35, 1.6);
    const aim = V(0.75, 0.12, -0.65).normalize();
    s.box(1.9, 1.9, 0.35, 1.5, 0.35);
    const jet = vfx.emitter('flameLick', { rate: 60, dir: aim, spread: 0.13, speed: [6, 9], gravity: -0.25, drag: 1.6, life: [0.3, 0.5], size: [0.22, 0.4], sizeEnd: 2.2, sizeCurve: 0.7 });
    jet.position.copy(src); jet.enabled = false;
    const puff = vfx.emitter('fireBurst', { rate: 12, dir: aim, spread: 0.5, speed: [1, 2.5], scale: 0.6 });
    puff.position.copy(src).addScaledVector(aim, 2.9); puff.enabled = false;
    s.at(1.9, () => {
      jet.enabled = true; puff.enabled = true;
      vfx.meshEffect({
        geometry: vfx.geo.cone, position: src, direction: aim, shape: V(0.5, 0.5, 3.3), life: 1.3,
        scale: [0.3, 1, 1, 1, 1], erode: [0.6, 0.02, 0.02, 0.05, 0.9], glow: [1.4, 1, 1, 1, 0.6],
        material: { ...FLAME, tile: [2, 1.4], scroll: [0, -2.6], fresnel: 0.45, displace: 0.3, displaceTile: 1.2, displaceSpeed: 2.5, maskPower: 0.6 },
      });
      vfx.light({ pos: src.clone().addScaledVector(aim, 1.6).add(V(0, 0.8, 0)), color: E.fire.body, intensity: 60, distance: 9, life: 1.35, decay: 0.3, flicker: 0.4 });
    });
    s.at(3.1, () => { jet.enabled = false; puff.enabled = false; });
  },
};

// --- smoke -------------------------------------------------------------------
showcases.smoke = {
  build(s) {
    s.period = 4;
    const a = vfx.emitter('smokePuff', { rate: 7 }); a.position.copy(s.p(-3.2, 0.3, 0));
    const b = vfx.emitter('smokeDark', { rate: 7 }); b.position.copy(s.p(0, 0.3, 0));
    const c = vfx.emitter('dust', { rate: 9 }); c.position.copy(s.p(3.2, 0.2, 0));
    const ash = vfx.emitter('ash', { rate: 14 }); ash.position.copy(s.p(0, 2.6, 0));
    s.label('smokePuff', -3.2, 0, 0.9); s.label('smokeDark + ash', 0, 0, 0.9); s.label('dust', 3.2, 0, 0.9);
    s.at(0.4, () => vfx.burst('dustRing', s.p(3.2, 0.1, 0)));
    s.at(2.2, () => vfx.burst('shockDust', s.p(-3.2, 0.1, 0)));
  },
};

// --- water -------------------------------------------------------------------
showcases.water = {
  build(s) {
    s.period = 3.6;
    // a whip: bendable tube along a travelling wave, flinging droplets from its tip
    const root = s.p(-4.4, 1.25, 0.8);
    s.box(-4.7, 0.9, 0.35, 1.5, 0.35);
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < 16; i++) pts.push(V());
    const whipPath = (t: number): void => {
      for (let i = 0; i < 16; i++) {
        const u = i / 15;
        const sway = Math.sin(t * 5.2 - u * 5.5) * 0.75 * u + Math.sin(t * 2.1 - u * 2.4) * 0.35 * u;
        pts[i].set(root.x + u * 3.4, root.y + 0.25 + sway * 0.75 + Math.sin(u * Math.PI) * 0.45, root.z - u * 1.2 + Math.cos(t * 3.4 - u * 4) * 0.5 * u);
      }
    };
    whipPath(0);
    const whip = vfx.meshEffect({
      geometry: vfx.geo.tube, position: root, path: pts, life: Infinity,
      material: { ...MAT.water, tile: [2, 5], scroll: [0, -1.4], softness: 0.12, erode: -0.25, tubeRadius: [0.17, 0.07], tubeBulge: [0.3, 3.2, 9], tubeTaper: [0.04, 0.2] },
    });
    const spray = vfx.emitter('droplets', { rate: 26, speed: [0.5, 2], life: [0.35, 0.7] });
    const tipPrev = V();
    s.tick((t, dt) => {
      whipPath(t);
      whip.setPath(pts);
      spray.position.copy(pts[15]);
      if (dt > 0) spray.velocity.subVectors(pts[15], tipPrev).multiplyScalar(0.6 / dt);
      tipPrev.copy(pts[15]);
    });

    // a hovering orb that bursts
    const orb = s.p(0.2, 1.5, 0);
    s.at(0.1, () => {
      vfx.meshEffect({
        geometry: vfx.geo.blob, position: orb, life: 1.5, scale: [0.1, 0.62, 0.55, 0.6, 0.56, 0.6], spin: 1.2,
        material: { ...MAT.water, displace: 0.3, displaceTile: 0.6, displaceSpeed: 1.2 },
      });
      const e = vfx.emitter('droplets', { rate: 14, speed: [0.3, 1], gravity: 0.5, offset: [0.45, 0.6] });
      e.position.copy(orb); e.remaining = 1.5;
    });
    s.at(1.6, () => vfx.explosion('water', orb, 1));

    // a heavy splash on the ground
    const g = s.p(3.6, 0.05, 0.6);
    s.at(0.8, () => { vfx.impact('water', g, UP, 1.4); vfx.burst('bubbles', s.p(3.6, 0.3, 0.6)); });
    s.at(2.6, () => { vfx.burst('splash', g); vfx.burst('ripple', g); vfx.burst('mist', g, { countScale: 0.5 }); });
  },
};

// --- ice ---------------------------------------------------------------------
showcases.ice = {
  build(s) {
    s.period = 3.6;
    const snow = vfx.emitter('snow', { rate: 22, jitter: { x: 5, y: 0.5, z: 2.5 } }); snow.position.copy(s.p(0, 3.6, 0));
    s.at(0.2, () => vfx.explosion('ice', s.p(0.3, 0.2, 0), 1.1));
    // a row of spikes marching away from the caster
    const start = s.p(-4.6, 0, 1.4), step = V(0.62, 0, -0.42);
    for (let i = 0; i < 6; i++) {
      s.at(1.0 + i * 0.07, () => {
        const p = start.clone().addScaledVector(step, i);
        p.y = groundHeight(p.x, p.z) - 0.06;
        const h = 0.75 + i * 0.16;
        vfx.meshEffect({
          geometry: vfx.geo.hexPrism, position: p, direction: V(step.x * 0.35 + (Math.random() - 0.5) * 0.25, 1, step.z * 0.35).normalize(), roll: Math.random() * 6,
          shape: V(0.17 + i * 0.012, 0.17 + i * 0.012, h), life: 2.2, scale: [0, 1.2, 1, 1, 1, 1, 1, 1], erode: [-0.6, -0.6, -0.6, -0.6, -0.6, -0.3, 0.4, 1.05],
          material: MAT.ice,
        });
        vfx.burst('frostPuff', p, { countScale: 0.35, scale: 0.6 });
        vfx.burst('iceShards', p, { countScale: 0.3, scale: 0.6 });
        if (i % 2 === 0) vfx.decal({ kind: 'frost', pos: p, radius: 0.9, life: 2.6 });
      });
    }
    s.at(2.3, () => vfx.impact('ice', s.p(3.8, 0, 0.8), UP, 1.3));
  },
};

// --- earth -------------------------------------------------------------------
showcases.earth = {
  build(s) {
    s.period = 3.8;
    s.at(0.15, () => vfx.explosion('earth', s.p(0.4, 0.1, 0), 1.1));
    // a pillar punches out of the ground
    const base = s.p(-3.8, 0, 0.6);
    s.at(1.1, () => {
      vfx.meshEffect({
        geometry: vfx.geo.rocks[3], position: base.clone().add(V(0, -0.2, 0)), direction: V(0.05, 1, 0.04).normalize(), roll: 0.7,
        shape: V(0.62, 0.62, 1.15), life: 2.4, scale: [0, 1.12, 1, 1, 1, 1, 1, 0.9, 0.5],
        material: MAT.rock,
      });
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + 0.4;
        vfx.meshEffect({
          geometry: vfx.geo.rocks[i % 4], position: base.clone().add(V(Math.cos(a) * 0.62, -0.05, Math.sin(a) * 0.62)),
          direction: V(Math.cos(a) * 0.9, 1, Math.sin(a) * 0.9).normalize(), roll: i * 1.3, shape: V(0.24, 0.24, 0.36), life: 2.3, delay: 0.03 * i,
          scale: [0, 1.15, 1, 1, 1, 1, 0.9, 0.4],
          material: { ...MAT.rock, heatBias: 0.4 + (i % 3) * 0.1 },
        });
      }
      vfx.burst('dustRing', base, { scale: 0.8 });
      vfx.burst('pebbles', base);
      vfx.burst('dust', base, { speed: [2, 5], spread: 0.4 });
      vfx.decal({ kind: 'crack', pos: base, radius: 1.5, life: 2.6 });
      vfx.shake(0.4, base);
    });
    s.at(2.3, () => vfx.impact('earth', s.p(3.8, 0, 0.8), UP, 1.4));
    s.at(2.9, () => vfx.debris({ pos: s.p(3.8, 0.2, 0.8), count: 10, color: E.earth.edge }));
  },
};

// --- air ---------------------------------------------------------------------
showcases.air = {
  build(s) {
    s.period = 3.6;
    s.at(0.2, () => vfx.explosion('air', s.p(0.3, 0.9, 0), 1));
    // a small twister: nested twisting cones + rising spiral lines + what it picks up
    const base = s.p(-3.9, 0.02, 0.6);
    const cone = (h: number, r: number, spin: number, twist: number, alpha: number): void => {
      vfx.meshEffect({
        geometry: vfx.geo.cone, position: base, direction: UP, shape: V(r, r, h), spin, life: Infinity,
        material: { element: 'air', intensity: 0.5, alpha, tile: [2, 2], scroll: [0.9, -0.7], twist, softness: 0.1, erode: 0.36, rim: 0.7, heat: 3, heatBias: 0.25, displace: 0.1, displaceSpeed: 1.5, maskPower: 0.25, fadeUV: [0, 0, 0.08, 0.35] },
      });
    };
    cone(3.4, 1.0, 3.2, 1.6, 0.5);
    cone(2.6, 0.6, -4.5, -2.2, 0.4);
    vfx.meshEffect({
      geometry: vfx.geo.vortex, position: base, direction: UP, shape: V(1.05, 1.05, 2.6), spin: 6.5, life: Infinity,
      material: { ...MAT.airLine, intensity: 1.4, tile: [2, 1], scroll: [-1.6, 0], erode: 0.12 },
    });
    const skirt = vfx.emitter('dust', { rate: 12, alpha: 0.32, dir: UP, spread: 1.5, speed: [1.5, 3.5], size: [0.3, 0.6] }); skirt.position.copy(base);
    const lf = vfx.emitter('leaves', { rate: 5, speed: [3, 6], spread: 0.5, turbulence: 1.1 }); lf.position.copy(base).y += 0.4;

    // a slash: crescent blade + thin wind lines that tear apart
    const from = s.p(2.2, 1.25, 2.2), dir = V(0.35, 0, -1).normalize();
    s.at(1.5, () => {
      vfx.meshEffect({
        geometry: vfx.geo.crescent, position: from, direction: dir, roll: 0.5, life: 0.55, velocity: dir.clone().multiplyScalar(13), drag: 2.2,
        scale: [0.5, 1.3, 'outCubic'], erode: [-0.1, 0.0, 0.3, 1.0], alpha: [1, 1, 0.8, 0],
        material: { ...MAT.airLine, scroll: [0, 1.2], maskPower: 1.3 },
      });
      vfx.burst('airWisp', from, { dir, countScale: 1.4 });
      for (let i = 0; i < 3; i++) {
        const r = vfx.ribbon({ mode: 'strip', width: 0.05 + i * 0.015, life: 0.35, wipe: 0.16, color: E.air.body, intensity: 2.2, softness: 0.04, erode: [0.1, 1], noiseTile: [0.5, 0.3], noiseSpeed: 3, core: 0.6 });
        const side = V(dir.z, 0, -dir.x);
        for (let j = 0; j <= 14; j++) {
          const u = j / 14;
          const p = from.clone().addScaledVector(dir, u * 5.5).addScaledVector(side, (i - 1) * 0.5 + Math.sin(u * 5 + i * 2) * 0.22);
          p.y += Math.cos(u * 4 + i) * 0.18 + (i - 1) * 0.15;
          r.push(p);
        }
      }
    });
    s.at(2.6, () => vfx.impact('air', s.p(3.6, 0, -0.5), UP, 1.3));
  },
};

// --- lightning ---------------------------------------------------------------
showcases.lightning = {
  build(s) {
    s.period = 3.2;
    let seed = 1;
    // a strike from the sky
    s.at(0.25, () => {
      const to = s.p(0.2, 0.02, -0.5);
      vfx.lightning({ from: V(to.x + 2.5, to.y + 13, to.z - 3), to, seed: seed++, width: 0.7, forks: 5, life: 0.55 });
      vfx.impact('lightning', to, UP, 1.5);
      vfx.decal({ kind: 'glowCrack', pos: to, radius: 1.6, life: 2.4, color: E.lightning.glow });
    });
    // an arc held between two posts, re-struck while it lasts
    s.box(-4.4, 1.4, 0.3, 1.9, 0.3); s.box(-2.2, -1.2, 0.3, 1.9, 0.3);
    const a = s.p(-4.4, 1.95, 1.4), b = s.p(-2.2, 1.95, -1.2);
    for (let i = 0; i < 5; i++) s.at(1.2 + i * 0.14, () => vfx.lightning({ from: a, to: b, seed: seed++, width: 0.3, forks: 2, life: 0.3, jaggedness: 0.2 }));
    s.at(2.1, () => vfx.explosion('lightning', s.p(3.6, 0.6, 0.4), 1));
  },
};

// --- steam -------------------------------------------------------------------
showcases.steam = {
  build(s) {
    s.period = 3.8;
    const vent = vfx.emitter('steam', { rate: 7 }); vent.position.copy(s.p(-3.4, 0.2, 0.5));
    const hiss = vfx.emitter('mist', { rate: 10, dir: UP, spread: 0.3, speed: [2.5, 4.5], size: [0.3, 0.5] }); hiss.position.copy(s.p(-3.4, 0.1, 0.5));
    s.at(0.3, () => vfx.explosion('steam', s.p(0.4, 0.7, 0), 1.1));
    s.at(2.2, () => vfx.impact('steam', s.p(3.6, 0, 0.6), UP, 1.4));
  },
};

// --- decals ------------------------------------------------------------------
showcases.decals = {
  cam: [0, 3.4, 6.2, 0, 0.2, -0.8],
  build(s) {
    s.period = 6;
    const kinds: DecalKind[] = ['scorch', 'crack', 'glowCrack', 'frost', 'wet', 'dustMark', 'rune'];
    kinds.forEach((kind, i) => {
      const x = (i % 4 - 1.5) * 3.1 + (i >= 4 ? 1.55 : 0), z = i < 4 ? 0.9 : -2.6;
      s.label(kind, x, 0, z + 1.45);
      s.at(0.05, () => vfx.decal({ kind, pos: s.p(x, 0, z), radius: 1.3, life: 5.8, fade: 0.8, color: kind === 'rune' ? E.lightning.body : undefined }));
    });
  },
};

// --- telegraphs --------------------------------------------------------------
showcases.telegraphs = {
  cam: [0, 4.2, 8.5, 0, 0.2, -0.6],
  build(s) {
    s.period = 3.2;
    const D = 2.2;
    const shapes: { shape: TelegraphShape; x: number; z: number; color: number; el: VfxElement }[] = [
      { shape: 'circle', x: -4.6, z: 1.2, color: E.fire.body, el: 'fire' },
      { shape: 'ring', x: 4.6, z: 1.0, color: E.lightning.body, el: 'lightning' },
      { shape: 'cone', x: -1.6, z: 2.4, color: E.water.body, el: 'water' },
      { shape: 'line', x: 1.6, z: 2.6, color: E.earth.core, el: 'earth' },
    ];
    for (const d of shapes) {
      s.label(d.shape, d.x, 0, d.z + (d.shape === 'cone' || d.shape === 'line' ? 0.7 : 2.3));
      s.at(0.1, () => vfx.telegraph({
        pos: s.p(d.x, 0, d.z), radius: d.shape === 'cone' ? 5 : 1.9, duration: D, color: d.color, shape: d.shape,
        angle: 0.9, innerRadius: 1.0, length: 6, width: 1.3, yaw: d.shape === 'cone' ? 0.25 : -0.2,
      }));
    }
    s.at(0.1 + D, () => {
      vfx.explosion('fire', s.p(-4.6, 0.3, 1.2), 1.1);
      vfx.explosion('lightning', s.p(4.6, 0.3, 1.0), 0.9);
      for (let i = 1; i <= 3; i++) vfx.impact('water', s.p(-1.6 - Math.sin(0.25) * i * 1.5, 0, 2.4 - Math.cos(0.25) * i * 1.5), UP, 1.2);
      for (let i = 1; i <= 4; i++) vfx.impact('earth', s.p(1.6 + Math.sin(0.2) * i * 1.4, 0, 2.6 - Math.cos(0.2) * i * 1.4), UP, 1.1);
    });
  },
};

// --- ribbons -----------------------------------------------------------------
showcases.ribbons = {
  cam: [0, 1.7, 6.2, 0, 1.5, 0],
  build(s) {
    s.period = 4;
    const c = s.p(0, 1.6, 0);
    const mk = (): RibbonHandle[] => [
      vfx.ribbon({ width: 0.42, life: 0.7, color: E.fire.body, coreColor: 0xffd27a, intensity: 1.4, noiseTile: [0.5, 0.6], noiseSpeed: 1.2 }),
      vfx.ribbon({ width: 0.34, life: 0.9, color: E.water.body, coreColor: E.water.core, intensity: 0.8, opaque: 0.85, erode: [-0.1, 1], softness: 0.1, noiseTile: [0.8, 0.4], core: 0.4, edgePower: 0.8 }),
      vfx.ribbon({ width: 0.09, life: 0.8, color: E.air.body, intensity: 1.3, softness: 0.04, erode: [0.12, 1], noiseTile: [0.4, 0.3], noiseSpeed: 2.5, core: 0.7 }),
      vfx.ribbon({ width: 0.09, life: 0.8, color: E.air.edge, intensity: 1.3, softness: 0.04, erode: [0.12, 1], noiseTile: [0.4, 0.3], noiseSpeed: 2.5, core: 0.7 }),
      vfx.ribbon({ width: 0.26, life: 0.55, color: E.lightning.glow, coreColor: 0xffffff, intensity: 2.2, edgePower: 3, core: 0.2, noiseTile: [1.2, 0.5], noiseSpeed: 4 }),
      vfx.ribbon({ width: 0.36, life: 1.0, color: E.earth.dust, coreColor: E.earth.core, intensity: 0.8, opaque: 1, erode: [0.1, 1], softness: 0.3, edgePower: 0.7, core: 0.1 }),
    ];
    let r = mk();
    const p = V();
    s.at(0, () => { for (const h of r) h.end(); r = mk(); });
    s.tick((t) => {
      const a = t * 3.4;
      r[0].push(p.set(c.x - 3.6 + Math.sin(a) * 1.3, c.y + Math.sin(a * 2) * 0.7, c.z + Math.cos(a) * 0.8));
      r[1].push(p.set(c.x + Math.sin(a * 0.9) * 1.6, c.y + 0.2 + Math.sin(a * 1.8 + 1) * 0.9, c.z + Math.cos(a * 0.9) * 1.2));
      r[2].push(p.set(c.x + 3.5 + Math.cos(a * 1.7) * 0.9, c.y - 1.3 + (t / 4) * 3.0, c.z + Math.sin(a * 1.7) * 0.9));
      r[3].push(p.set(c.x + 3.5 - Math.cos(a * 1.7) * 0.9, c.y - 1.3 + (t / 4) * 3.0, c.z - Math.sin(a * 1.7) * 0.9));
      r[4].push(p.set(c.x - 1.8 + Math.sin(a * 2.3) * 0.9, c.y - 0.9 + Math.abs(Math.sin(a * 3.1)) * 0.6, c.z + 2.2));
      r[5].push(p.set(c.x + 1.8 + Math.sin(a * 0.8) * 1.2, c.y - 1.25, c.z + 2.0 + Math.cos(a * 0.8) * 0.5));
    });
    // a slice drawn as a strip that wipes across
    s.at(1.2, () => {
      const sl = vfx.ribbon({ mode: 'strip', width: 0.55, life: 0.3, wipe: 0.1, hold: 0.05, color: E.neutral.body, coreColor: 0xffffff, intensity: 1.8, softness: 0.08, core: 0.25, edgePower: 2 });
      for (let i = 0; i <= 20; i++) {
        const u = i / 20, th = -1.2 + u * 2.4;
        sl.push(p.set(c.x - 0.2 + Math.sin(th) * 2.2, c.y + 1.5 - u * 0.9, c.z - 1.5 + Math.cos(th) * 1.2));
      }
    });
  },
};

// --- beams -------------------------------------------------------------------
showcases.beams = {
  build(s) {
    s.period = 3;
    s.box(-5, 1.5, 0.3, 1.8, 0.3); s.box(5, -2.5, 1.6, 2.4, 0.4, 0.3);
    const a = s.p(-5, 1.9, 1.5);
    s.at(0.2, () => vfx.beam({ from: a, to: s.p(4.6, 1.9, -2.2), width: 0.5, color: E.fire.body, life: 0.5 }));
    s.at(0.9, () => vfx.beam({ from: a, to: s.p(5.2, 1.2, -2.2), width: 0.3, color: E.water.body, life: 0.4 }));
    s.at(1.5, () => vfx.beam({ from: a, to: s.p(4.9, 0.6, -2.2), width: 0.8, color: E.lightning.body, life: 0.6 }));
    s.at(2.2, () => vfx.beam({ from: s.p(0, 9, -1), to: s.p(0, 0, -1), width: 1.4, color: E.neutral.body, life: 0.6 }));
    s.at(2.2, () => vfx.shockwave({ pos: s.p(0, 0.05, -1), radius: 3, color: E.neutral.body }));
    s.at(0.55, () => vfx.flash({ pos: s.p(-2, 2.6, 2), radius: 0.8, color: E.ice.body }));
    s.at(1.9, () => vfx.shockwave({ pos: s.p(2.4, 1.6, 2.2), normal: V(0.3, 0.2, 1), radius: 1.6, color: E.air.body, life: 0.5 }));
  },
};

// --- explosions: every element (?only=fire shows one, close up) ---------------
const only = params.get('only') as VfxElement | null;
showcases.explosions = {
  cam: only ? [0, 1.7, 6.5, 0, 1.2, 0] : [0, 3.2, 12.5, 0, 1.0, -1.5],
  build(s) {
    if (only) {
      s.period = 2.6;
      s.at(0.1, () => vfx.explosion(only, s.p(0, 0.5, 0), Number(params.get('scale') ?? 1)));
      return;
    }
    s.period = 4.4;
    VFX_ELEMENTS.forEach((el, i) => {
      const x = (i % 4 - 1.5) * 5.6, z = i < 4 ? 2.2 : -4.5;
      s.label(el, x, 0, z + 2.4);
      s.at(0.1 + i * 0.45, () => vfx.explosion(el, s.p(x, 0.5, z), 1));
    });
  },
};

// --- impacts: every element, on the ground and on a wall -----------------------
showcases.impacts = {
  cam: only ? [0, 1.7, 5, 0, 1.0, 0] : [0, 2.6, 9.5, 0, 0.9, -1],
  build(s) {
    if (only) {
      s.period = 2.4;
      s.box(2.2, -1.5, 0.5, 2.6, 4, 0);
      s.at(0.1, () => vfx.impact(only, s.p(-1.2, 0, 0.5), UP, 1));
      s.at(0.1, () => vfx.impact(only, s.p(1.94, 1.3, -1.2), V(-1, 0, 0), 1));
      return;
    }
    s.period = 4.2;
    s.box(0, -4.3, 18, 2.6, 0.5);
    VFX_ELEMENTS.forEach((el, i) => {
      const x = (i - 3.5) * 2.3;
      s.label(el, x, 0, 2.6);
      s.at(0.1 + i * 0.22, () => vfx.impact(el, s.p(x, 0, 1.2), UP, 1));
      s.at(2.1 + i * 0.22, () => vfx.impact(el, s.p(x, 1.3, -4.0), V(0, 0, 1), 1));
    });
  },
};

// --- everything at once ---------------------------------------------------------
const GRID_NAMES = ['fire', 'smoke', 'water', 'ice', 'earth', 'air', 'lightning', 'steam', 'decals', 'telegraphs', 'ribbons', 'beams', 'explosions', 'impacts'];

// ---------------------------------------------------------------------------
const stages: Stage[] = [];
if (demoName === 'all') {
  const cols = 5, gap = 13;
  GRID_NAMES.forEach((name, i) => {
    const s = new Stage((i % cols - (cols - 1) / 2) * gap, -Math.floor(i / cols) * gap);
    showcases[name].build(s);
    stages.push(s);
  });
  camera.position.set(0, 13, 19);
  camera.lookAt(0, 0, -11);
} else {
  const active = showcases[demoName] ?? showcases.explosions;
  const s = new Stage(0, 0);
  active.build(s);
  stages.push(s);
  const cam = active.cam ?? [0, 1.7, 8.5, 0, 1.45, 0];
  camera.position.set(cam[0], groundHeight(cam[0], cam[2]) + cam[1], cam[2]);
  camera.lookAt(cam[3], cam[4], cam[5]);
  addBox(-7.5, -3, 0.5, 1.8, 0.5);
}

const nav = document.getElementById('nav')!;
for (const name of [...Object.keys(showcases), 'all']) {
  const a = document.createElement('a');
  a.href = `?demo=${name}`;
  a.textContent = name;
  if (name === demoName) a.className = 'on';
  nav.appendChild(a);
}
if (freeze >= 0) nav.style.display = 'none';

const hud = document.getElementById('hud')!;
const projected = V();
const step = (dt: number): void => {
  sharedUniforms.uTime.value += dt;
  sharedUniforms.uCamPos.value.copy(camera.position);
  sharedUniforms.uFlash.value *= Math.exp(-dt * 14);
  for (const s of stages) s.update(dt);
  vfx.update(dt, camera);
};
const render = (): void => {
  composer.render();
  for (const l of labels) {
    projected.copy(l.pos).project(camera);
    l.el.style.left = `${(projected.x * 0.5 + 0.5) * window.innerWidth}px`;
    l.el.style.top = `${(-projected.y * 0.5 + 0.5) * window.innerHeight}px`;
    l.el.style.display = projected.z < 1 ? 'block' : 'none';
  }
};
const statLine = (): string => {
  const st = vfx.stats();
  return `particles ${st.particles}  emitters ${st.emitters}  ribbons ${st.ribbons}  bolts ${st.bolts}  decals ${st.decals}  telegraphs ${st.telegraphs}  meshes ${st.meshes}  lights ${st.lights}  debris ${st.debris}  shake ${shakeLog.toFixed(2)}`;
};

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

// test hooks: step the whole demo, or only the library, from the console or a screenshot script
(window as any).__demo = { camera, step, vfxStep: (dt: number) => vfx.update(dt, camera) };

if (freeze >= 0) {
  const n = Math.max(1, Math.round(freeze * 60));
  for (let i = 0; i < n; i++) step(1 / 60);
  hud.textContent = `${demoName}  t=${freeze.toFixed(2)}s  quality ${quality}\n${statLine()}`;
  renderer.setAnimationLoop(render);
  (window as any).__ready = true;
} else {
  let last = performance.now();
  let acc = 0, frames = 0;
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    step(dt);
    render();
    acc += dt; frames++;
    if (acc > 0.5) {
      hud.textContent = `${demoName}  ${(frames / acc).toFixed(0)} fps  quality ${quality}\n${statLine()}`;
      acc = 0; frames = 0; shakeLog = 0;
    }
  });
}
