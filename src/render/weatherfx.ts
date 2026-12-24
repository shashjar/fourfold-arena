// Weather particles: rain streaks and drifting motes (snow, ash with embers, pollen).
//
// Every layer is one instanced draw call filling a box that wraps around the camera.
// Instances are static random seeds; all motion is computed in the vertex shader from
// a few accumulated uniforms, so there is no CPU work per drop and no buffer uploads.
// The instance count simply follows the weather intensity.

import * as THREE from 'three';
import { GLSL_SHARED_UNIFORMS, RENDER_ORDER, sharedUniforms } from './shared';
import { getNoiseTexture } from './noise';

type UniformMap = Record<string, THREE.IUniform>;

const makeSeeds = (count: number, seed: number): THREE.InstancedBufferAttribute => {
  const data = new Float32Array(count * 4);
  let s = seed >>> 0;
  for (let i = 0; i < data.length; i++) {
    // Small LCG: deterministic, so every client sees the same pattern.
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    data[i] = s / 4294967296;
  }
  return new THREE.InstancedBufferAttribute(data, 4);
};

const makeQuad = (count: number, seed: number): THREE.InstancedBufferGeometry => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('aSeed', makeSeeds(count, seed));
  g.instanceCount = 0;
  return g;
};

// ---------------------------------------------------------------------------
// Rain
// ---------------------------------------------------------------------------

const RAIN_BOX = new THREE.Vector3(30, 22, 30);
/** Fall-speed multipliers are multiples of 1/8, so the fall distance can wrap exactly at 8 box heights. */
const RAIN_FALL_WRAP = RAIN_BOX.y * 8;

const RAIN_VERT = /* glsl */ `
${GLSL_SHARED_UNIFORMS}
attribute vec4 aSeed;
uniform vec3 uBox;
uniform vec3 uCenter;
uniform vec3 uDrift;
uniform vec3 uVelocity;
uniform float uPixel;
varying vec2 vUv;
varying float vAlpha;
void main() {
  float m = 0.75 + 0.125 * floor(aSeed.w * 5.0);
  vec3 base = aSeed.xyz * uBox + vec3(uDrift.x, -uDrift.y * m, uDrift.z);
  vec3 p = uCenter + mod(base - uCenter, uBox) - 0.5 * uBox;
  vec3 vel = vec3(uVelocity.x, -uVelocity.y * m, uVelocity.z);
  float speed = length(vel);
  vec3 dir = vel / speed;
  vec3 toCam = p - cameraPosition;
  float dist = length(toCam);
  vec3 side = normalize(cross(dir, toCam));
  // Motion-blur streak; never thinner than about a pixel, fading instead.
  float len = speed * 0.042 * (0.7 + 0.6 * fract(aSeed.w * 7.31));
  float w = 0.011 + 0.008 * fract(aSeed.w * 3.17);
  float minW = dist * uPixel * 1.25;
  float thin = clamp(w / minW, 0.0, 1.0);
  w = max(w, minW);
  vec3 wp = p - dir * (position.y * len) + side * (position.x * w);
  vUv = vec2(position.x + 0.5, position.y);
  float edge = 0.5 * min(uBox.x, uBox.z);
  vAlpha = smoothstep(1.2, 4.5, dist) * (1.0 - smoothstep(edge * 0.72, edge, dist)) * (0.35 + 0.65 * thin) * (0.55 + 0.45 * fract(aSeed.w * 11.7));
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const RAIN_FRAG = /* glsl */ `
precision highp float;
${GLSL_SHARED_UNIFORMS}
uniform float uOpacity;
varying vec2 vUv;
varying float vAlpha;
void main() {
  float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float along = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
  float a = across * along * vAlpha * uOpacity;
  // Streaks pick up the sky: pale by day, dim blue at night, white in a lightning flash.
  vec3 col = mix(uHorizon, uZenith, 0.35) * 1.25 + uAmbient * 0.5 + vec3(uFlash) * 1.5;
  gl_FragColor = vec4(col * a, a * 0.35);
}
`;

// ---------------------------------------------------------------------------
// Motes: snow, ash and embers, pollen
// ---------------------------------------------------------------------------

const MOTE_VERT = /* glsl */ `
${GLSL_SHARED_UNIFORMS}
attribute vec4 aSeed;
uniform vec3 uBox;
uniform vec3 uCenter;
uniform vec3 uDrift;
uniform vec4 uShape;   // size (m), size variation, sway amplitude (m), sway frequency
uniform float uPixel;
uniform float uEmber;  // fraction of motes that glow
varying vec2 vUv;
varying float vAlpha;
varying float vGlow;
varying float vBack;
void main() {
  float m = 0.75 + 0.125 * floor(aSeed.w * 5.0);
  vec3 base = aSeed.xyz * uBox + vec3(uDrift.x, -uDrift.y * m, uDrift.z);
  float ph = aSeed.w * 6.2831853;
  float t = uTime * uShape.w;
  base += uShape.z * vec3(sin(t + ph * 3.0), 0.35 * sin(t * 0.7 + ph * 5.0), cos(t * 0.83 + ph * 2.0));
  // Eddies: a slow curl from the shared noise so motes swirl instead of sliding in lockstep.
  vec2 eddy = texture2D(uNoise, base.xz * 0.045 + vec2(uTime * 0.011, 0.0)).rg - 0.5;
  base.xz += eddy * (uShape.z * 3.0);
  vec3 p = uCenter + mod(base - uCenter, uBox) - 0.5 * uBox;
  vec3 toCam = p - cameraPosition;
  float dist = length(toCam);
  float size = uShape.x * (1.0 + uShape.y * (fract(aSeed.w * 13.7) - 0.5));
  float minS = dist * uPixel * 1.6;
  float thin = clamp(size / minS, 0.0, 1.0);
  size = max(size, minS);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 wp = p + (right * position.x + up * (position.y - 0.5)) * size;
  vUv = vec2(position.x * 2.0, position.y * 2.0 - 1.0);
  float edge = 0.5 * min(uBox.x, uBox.z);
  vAlpha = smoothstep(0.35, 1.4, dist) * (1.0 - smoothstep(edge * 0.7, edge, dist)) * thin * thin;
  float g = step(fract(aSeed.w * 29.3), uEmber);
  vGlow = g * (0.55 + 0.45 * sin(uTime * (3.0 + 5.0 * aSeed.x) + ph * 9.0));
  // Motes between the viewer and the light catch it.
  vBack = pow(max(dot(toCam / max(dist, 1e-3), uSunDir), 0.0), 6.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const MOTE_FRAG = /* glsl */ `
precision highp float;
${GLSL_SHARED_UNIFORMS}
uniform vec3 uColor;
uniform vec3 uEmberColor;
uniform float uOpacity;
uniform float uLit;      // how much the mote takes scene light (1) or is self-coloured (0)
uniform float uSunBase;  // share of direct light a mote shows from any angle
uniform float uSparkle;  // extra brightness when backlit (pollen, snow)
uniform float uOpaque;   // 1 = alpha blended, 0 = additive
varying vec2 vUv;
varying float vAlpha;
varying float vGlow;
varying float vBack;
void main() {
  float r = length(vUv);
  float a = (1.0 - smoothstep(0.45, 1.0, r)) * vAlpha * uOpacity;
  if (a < 0.003) discard;
  vec3 light = uAmbient * 0.8 + uSunColor * (uSunBase + uSparkle * vBack) + vec3(uFlash);
  vec3 col = uColor * mix(vec3(1.0), light, uLit);
  col = mix(col, uEmberColor, vGlow);
  float opaque = uOpaque * (1.0 - vGlow);
  gl_FragColor = vec4(col * a, a * opaque);
}
`;

interface MoteStyle {
  box: THREE.Vector3;
  /** Metres per second downward, and how strongly the wind carries the motes. */
  fall: number;
  windDrift: number;
  size: number;
  sizeVariation: number;
  swayAmplitude: number;
  swayFrequency: number;
  color: number;
  emberColor: THREE.Color;
  ember: number;
  lit: number;
  sunBase: number;
  sparkle: number;
  opaque: number;
  opacity: number;
  seed: number;
}

class Layer {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly uniforms: UniformMap;
  readonly drift = new THREE.Vector3();
  private capacity: number;
  private readonly seed: number;

  constructor(capacity: number, seed: number, material: THREE.ShaderMaterial, name: string) {
    this.capacity = capacity;
    this.seed = seed;
    this.uniforms = material.uniforms as UniformMap;
    this.mesh = new THREE.Mesh(makeQuad(capacity, seed), material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.renderOrder = RENDER_ORDER.particles + 10;
    this.mesh.visible = false;
  }

  setCapacity(capacity: number): void {
    if (capacity === this.capacity) return;
    this.capacity = capacity;
    const count = this.mesh.geometry.instanceCount;
    this.mesh.geometry.dispose();
    this.mesh.geometry = makeQuad(capacity, this.seed);
    this.mesh.geometry.instanceCount = Math.min(count, capacity);
  }

  /** `amount` 0–1 of the capacity. */
  setAmount(amount: number): void {
    const n = Math.floor(this.capacity * Math.min(1, Math.max(0, amount)));
    this.mesh.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const particleMaterial = (vertexShader: string, fragmentShader: string, uniforms: UniformMap, name: string): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    name,
    uniforms: { ...(sharedUniforms as unknown as UniformMap), ...uniforms },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false,
    // Premultiplied output: alpha 0 is additive, alpha 1 is ordinary blending.
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });

const moteLayer = (capacity: number, style: MoteStyle, name: string): Layer => {
  const uniforms: UniformMap = {
    uBox: { value: style.box },
    uCenter: { value: new THREE.Vector3() },
    uDrift: { value: new THREE.Vector3() },
    uShape: { value: new THREE.Vector4(style.size, style.sizeVariation, style.swayAmplitude, style.swayFrequency) },
    uPixel: { value: 0.001 },
    uEmber: { value: style.ember },
    uColor: { value: new THREE.Color(style.color) },
    uEmberColor: { value: style.emberColor },
    uOpacity: { value: style.opacity },
    uLit: { value: style.lit },
    uSunBase: { value: style.sunBase },
    uSparkle: { value: style.sparkle },
    uOpaque: { value: style.opaque },
  };
  return new Layer(capacity, style.seed, particleMaterial(MOTE_VERT, MOTE_FRAG, uniforms, name), name);
};

const SNOW: MoteStyle = {
  box: new THREE.Vector3(26, 18, 26),
  fall: 1.5,
  windDrift: 5,
  size: 0.045,
  sizeVariation: 0.9,
  swayAmplitude: 0.22,
  swayFrequency: 1.1,
  color: 0xf4f8ff,
  emberColor: new THREE.Color(1, 1, 1),
  ember: 0,
  lit: 1,
  sunBase: 0.5,
  sparkle: 1.2,
  opaque: 1,
  opacity: 0.9,
  seed: 7919,
};
const ASH: MoteStyle = {
  box: new THREE.Vector3(24, 16, 24),
  fall: 0.45,
  windDrift: 3.5,
  size: 0.04,
  sizeVariation: 1.1,
  swayAmplitude: 0.3,
  swayFrequency: 0.7,
  color: 0x3a3436,
  // Fire's HDR orange: embers bloom.
  emberColor: new THREE.Color(0xff8a1e).multiplyScalar(5),
  ember: 0.12,
  lit: 0.85,
  sunBase: 0.4,
  sparkle: 0,
  opaque: 1,
  opacity: 0.85,
  seed: 104729,
};
const POLLEN: MoteStyle = {
  box: new THREE.Vector3(16, 8, 16),
  fall: 0.05,
  windDrift: 1.6,
  size: 0.016,
  sizeVariation: 0.8,
  swayAmplitude: 0.35,
  swayFrequency: 0.45,
  color: 0xfff0c8,
  emberColor: new THREE.Color(1, 1, 1),
  ember: 0,
  lit: 1,
  sunBase: 0.04,
  sparkle: 5,
  opaque: 0,
  opacity: 0.2,
  seed: 15485863,
};

export interface WeatherFxBudget {
  /** Rain streak instances at full downpour. */
  rainStreaks: number;
  /** Motes per layer at full strength. */
  motes: number;
}

export interface WeatherFxState {
  rain: number;
  snow: number;
  ash: number;
  /** Bright drifting specks in fair weather. */
  pollen: number;
}

export class WeatherFx {
  readonly group = new THREE.Group();
  private readonly rain: Layer;
  private readonly snow: Layer;
  private readonly ash: Layer;
  private readonly pollen: Layer;
  private readonly moteLayers: { layer: Layer; style: MoteStyle }[];
  private readonly forward = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();

  constructor(scene: THREE.Object3D, budget: WeatherFxBudget) {
    getNoiseTexture();
    this.group.name = 'WeatherFx';
    this.group.matrixAutoUpdate = false;

    const rainUniforms: UniformMap = {
      uBox: { value: RAIN_BOX },
      uCenter: { value: new THREE.Vector3() },
      uDrift: { value: new THREE.Vector3() },
      uVelocity: { value: new THREE.Vector3(0, 22, 0) },
      uPixel: { value: 0.001 },
      uOpacity: { value: 0.55 },
    };
    this.rain = new Layer(budget.rainStreaks, 48271, particleMaterial(RAIN_VERT, RAIN_FRAG, rainUniforms, 'Rain'), 'Rain');
    this.snow = moteLayer(budget.motes, SNOW, 'Snow');
    this.ash = moteLayer(budget.motes, ASH, 'Ash');
    this.pollen = moteLayer(Math.floor(budget.motes * 0.5), POLLEN, 'Pollen');
    this.moteLayers = [
      { layer: this.snow, style: SNOW },
      { layer: this.ash, style: ASH },
      { layer: this.pollen, style: POLLEN },
    ];
    this.group.add(this.rain.mesh, this.snow.mesh, this.ash.mesh, this.pollen.mesh);
    scene.add(this.group);
  }

  setBudget(budget: WeatherFxBudget): void {
    this.rain.setCapacity(budget.rainStreaks);
    this.snow.setCapacity(budget.motes);
    this.ash.setCapacity(budget.motes);
    this.pollen.setCapacity(Math.floor(budget.motes * 0.5));
  }

  /** Advance the drift accumulators and follow the camera. O(1): nothing per particle. */
  update(dt: number, camera: THREE.Camera, state: WeatherFxState): void {
    const wind = sharedUniforms.uWind.value;
    const wx = wind.x * wind.z;
    const wz = wind.y * wind.z;
    const camPos = this.camPos.setFromMatrixPosition(camera.matrixWorld);
    const forward = this.forward.set(0, 0, -1).transformDirection(camera.matrixWorld);
    // World-space size of one pixel at one metre, to keep distant particles at least a pixel wide.
    const proj = camera.projectionMatrix.elements;
    const pixel = 2 / (Math.max(proj[5], 1e-3) * 900);

    // Rain: fast streaks leaning with the wind.
    this.rain.setAmount(state.rain);
    if (this.rain.mesh.visible) {
      const u = this.rain.uniforms;
      const vel = u.uVelocity.value as THREE.Vector3;
      vel.set(wx * 15, 21 + 5 * state.rain, wz * 15);
      const d = this.rain.drift;
      d.x = (d.x + vel.x * dt) % RAIN_BOX.x;
      d.y = (d.y + vel.y * dt) % RAIN_FALL_WRAP;
      d.z = (d.z + vel.z * dt) % RAIN_BOX.z;
      (u.uDrift.value as THREE.Vector3).copy(d);
      // Centre the box a little ahead of the camera so more of it is in view.
      (u.uCenter.value as THREE.Vector3).set(camPos.x + forward.x * 8, camPos.y + 2, camPos.z + forward.z * 8);
      u.uPixel.value = pixel;
      u.uOpacity.value = 0.38 + 0.3 * state.rain;
    }

    this.snow.setAmount(state.snow);
    this.ash.setAmount(state.ash);
    this.pollen.setAmount(state.pollen);
    for (let i = 0; i < this.moteLayers.length; i++) {
      const { layer, style } = this.moteLayers[i];
      if (!layer.mesh.visible) continue;
      const u = layer.uniforms;
      const d = layer.drift;
      d.x = (d.x + wx * style.windDrift * dt) % style.box.x;
      d.y = (d.y + style.fall * (1 + 0.5 * wind.z) * dt) % (style.box.y * 8);
      d.z = (d.z + wz * style.windDrift * dt) % style.box.z;
      (u.uDrift.value as THREE.Vector3).copy(d);
      const ahead = style.box.x * 0.28;
      (u.uCenter.value as THREE.Vector3).set(camPos.x + forward.x * ahead, camPos.y + style.box.y * 0.12, camPos.z + forward.z * ahead);
      u.uPixel.value = pixel;
    }
  }

  dispose(): void {
    this.rain.dispose();
    this.snow.dispose();
    this.ash.dispose();
    this.pollen.dispose();
    this.group.removeFromParent();
  }
}
