// Ground decals and telegraphs: pooled grids that conform to the terrain, all in ONE draw call.
// Patterns are procedural (no textures besides the shared noise) and expire in the shader.
//
// Telegraph slots sit at the end of the buffer so they always draw on top of decals.

import * as THREE from 'three';
import { ELEMENT_COLORS, RENDER_ORDER, sharedUniforms } from '../shared';
import { GLSL_VFX_VERTEX } from './glsl';
import { colorInto, type ColorLike, type Vec3like } from './types';

export type DecalKind = 'scorch' | 'crack' | 'glowCrack' | 'frost' | 'wet' | 'dustMark' | 'rune';
const KIND_INDEX: Record<DecalKind, number> = { scorch: 0, crack: 1, glowCrack: 2, frost: 3, wet: 4, dustMark: 5, rune: 6 };
const DEFAULT_COLOR: Record<DecalKind, number> = {
  scorch: ELEMENT_COLORS.fire.body,      // colour of the cooling embers
  crack: ELEMENT_COLORS.earth.dust,      // chipped edges
  glowCrack: ELEMENT_COLORS.fire.body,   // glow inside the cracks
  frost: ELEMENT_COLORS.ice.frost,
  wet: 0x0a1418,
  dustMark: ELEMENT_COLORS.earth.dust,
  rune: ELEMENT_COLORS.neutral.body,
};

export interface DecalDef {
  /** 'scorch' burn with cooling embers, 'crack' impact fractures, 'glowCrack' fractures lit from within, 'frost', 'wet' dark sheen, 'dustMark' pale ring, 'rune' glowing sigil. */
  kind: DecalKind;
  /** Centre; y is ignored (the decal conforms to the ground). */
  pos: Vec3like;
  /** Radius in metres. */
  radius: number;
  /** Rotation about the vertical axis, radians. Default: random. */
  rotation?: number;
  /** Tint: ember colour for scorch, glow colour for glowCrack and rune, body colour otherwise. Default per kind. */
  color?: ColorLike;
  /** Seconds until it is gone. */
  life: number;
  /** Seconds of fade-out at the end of `life`. Default min(2, life × 0.4). */
  fade?: number;
  /** Opacity 0–1. Default 1. */
  strength?: number;
}

export type TelegraphShape = 'circle' | 'ring' | 'cone' | 'line';
const SHAPE_KIND: Record<TelegraphShape, number> = { circle: 10, ring: 11, cone: 12, line: 13 };

export interface TelegraphDef {
  /** Centre of a circle/ring, apex of a cone, start of a line. y is ignored. */
  pos: Vec3like;
  /** Outer radius in metres (circle, ring, cone). Ignored for 'line'. */
  radius: number;
  /** Seconds until the attack lands: the fill reaches the outline exactly then. */
  duration: number;
  /** Warning colour. */
  color: ColorLike;
  shape: TelegraphShape;
  /** Cone: full opening angle, radians. Default π/3. */
  angle?: number;
  /** Ring: inner radius, metres. Default radius × 0.6. */
  innerRadius?: number;
  /** Line: length in metres. Default `radius`. */
  length?: number;
  /** Line: width in metres. Default 1.5. */
  width?: number;
  /** Cone/line facing as a yaw angle (game convention: 0 faces −Z, positive turns left). Default 0. */
  yaw?: number;
  /** Cone/line facing as a direction (XZ used). Overrides `yaw`. */
  dir?: Vec3like;
  /** Overall strength, 0–1. Default 1. A long lane seen end-on fills the view, so lines are usually drawn weaker. */
  alpha?: number;
}

/** Returned by `Vfx.telegraph()`. */
export class TelegraphHandle {
  /** @internal */
  constructor(private readonly sys: DecalSystem | null, private readonly slot: number, private readonly gen: number) {}
  /** Remove the warning early (the attack was interrupted). It fades in a few frames, without the landing flash. */
  cancel(): void { this.sys?.cancel(this.slot, this.gen); }
  /** True while the telegraph is still on the ground. */
  get active(): boolean { return this.sys ? this.sys.isLive(this.slot, this.gen) : false; }
}
const DEAD_TELEGRAPH = new TelegraphHandle(null, 0, 0);

const GRID = 10;
const VPS = (GRID + 1) * (GRID + 1);   // vertices per slot
const STRIDE = 15;                     // pos3, data4, colour4, params4
/** Seconds the landing flash lingers after a telegraph's duration. */
const TELEGRAPH_TAIL = 0.18;

const VERT = /* glsl */ `
${GLSL_VFX_VERTEX}
attribute vec2 aUv;
attribute vec4 aData;    // kind, spawn, life, fadeOut
attribute vec4 aColor;   // rgb, strength
attribute vec4 aParams;  // seed, p1, p2, p3
varying vec2 vUv;
varying vec4 vData;      // kind, age, fade, life
varying vec4 vColor;
varying vec4 vParams;
varying vec4 vFog;
varying vec3 vWorld;
void main() {
  float age = uT - aData.y;
  float life = aData.z;
  if (age < 0.0 || age >= life) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  float fade = smoothstep(0.0, 0.07, age) * (1.0 - smoothstep(life - max(aData.w, 1e-3), life, age));
  vUv = aUv;
  vData = vec4(aData.x, age, fade, life);
  vColor = aColor;
  vParams = aParams;
  vWorld = position;
  vFog = vfxFog(position);
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uNoise;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform vec3 uCamPos;
uniform vec3 uHorizon;
uniform vec3 uZenith;
uniform float uT;
varying vec2 vUv;
varying vec4 vData;
varying vec4 vColor;
varying vec4 vParams;
varying vec4 vFog;
varying vec3 vWorld;

const float TAU = 6.28318530718;
float hash1(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }

// Radial fractures + broken concentric rings. Returns x = crack core, y = wider chipped band.
vec2 crackPattern(vec2 p, float r, float ang, float seed) {
  float rays = 6.0 + floor(seed * 5.0);
  float wob = (texture2D(uNoise, vec2(r * 0.42, seed * 5.0 + ang * 0.03)).g - 0.5) * 0.9
            + (texture2D(uNoise, p * 0.8 + seed * 9.0).r - 0.5) * 0.35;
  float cell = ang / TAU * rays + wob * (0.25 + r * 0.6);
  float id = floor(cell);
  float d = abs(fract(cell) - 0.5) / rays * TAU * max(r, 0.02);
  float len = 0.42 + 0.58 * hash1(id + seed * 37.0);
  float t = clamp(r / len, 0.0, 1.0);
  float w = mix(0.05, 0.004, t);
  float gate = step(r, len);
  float core = (1.0 - smoothstep(w * 0.45, w, d)) * gate;
  float wide = (1.0 - smoothstep(w * 1.2, w * 2.6 + 0.01, d)) * gate;
  // branches: a second, finer set between the main rays, only in the outer half
  float cell2 = ang / TAU * rays * 2.0 + 0.5 + wob * 1.7 * (0.3 + r);
  float d2 = abs(fract(cell2) - 0.5) / (rays * 2.0) * TAU * max(r, 0.02);
  float len2 = 0.3 + 0.5 * hash1(floor(cell2) * 1.7 + seed * 11.0);
  float g2 = step(0.22, r) * step(r, len2);
  core = max(core, (1.0 - smoothstep(0.006, 0.016, d2)) * g2 * 0.8);
  // concentric shards
  float nr = texture2D(uNoise, vec2(ang * 0.35 + seed * 3.0, 0.5)).g;
  float nb = texture2D(uNoise, vec2(ang * 0.9 + seed * 7.0, 0.2)).b;
  float ring1 = (1.0 - smoothstep(0.006, 0.02, abs(r - (0.3 + (nr - 0.5) * 0.14)))) * step(0.42, nb);
  float ring2 = (1.0 - smoothstep(0.005, 0.017, abs(r - (0.6 + (nb - 0.5) * 0.16)))) * step(0.5, nr);
  core = max(core, max(ring1, ring2) * 0.85);
  wide = max(wide, max(ring1, ring2) * 0.6);
  // pulverised centre
  core = max(core, 1.0 - smoothstep(0.03, 0.09, r + (wob) * 0.05));
  return vec2(core, wide);
}

void main() {
  vec2 p = vUv;
  float r = length(p);
  float ang = atan(p.y, p.x);
  int kind = int(vData.x + 0.5);
  float age = vData.y;
  float fade = vData.z;
  float seed = vParams.x;
  vec2 so = vec2(seed * 13.7, seed * 7.9);
  vec3 groundLight = uAmbient + uSunColor * max(uSunDir.y, 0.0) * 0.7;

  vec3 col = vec3(0.0);     // occluding colour (lit by the scene)
  float a = 0.0;            // its coverage
  vec3 emit = vec3(0.0);    // added light

  if (kind < 10) {
    if (r > 1.0) discard;
    vec4 n = texture2D(uNoise, p * 0.33 + so);
    vec4 nf = texture2D(uNoise, p * 1.1 + so * 1.7);
    float edge = r + (n.r - 0.5) * 0.5 + (nf.g - 0.5) * 0.16;

    if (kind == 0) {                       // scorch
      float rays = texture2D(uNoise, vec2(ang * 0.48 + seed, r * 0.12 + seed * 3.0)).g;
      float e2 = edge - rays * 0.3 * r;
      float body = 1.0 - smoothstep(0.42, 0.9, e2);
      float charred = 1.0 - smoothstep(0.1, 0.62, e2);
      col = mix(vec3(0.05, 0.035, 0.03), vec3(0.012, 0.01, 0.011), charred);
      a = body * mix(0.6, 0.94, charred);
      float cells = texture2D(uNoise, p * 1.7 + so).a;
      float ember = charred * smoothstep(0.42, 0.8, cells + nf.r * 0.35) * exp(-age * 0.8);
      float flick = 0.7 + 0.3 * sin(uT * 9.0 + cells * 20.0);
      emit = vColor.rgb * ember * flick * 4.0 + vColor.rgb * charred * exp(-age * 3.5) * 1.2;
    } else if (kind == 1 || kind == 2) {   // crack / glowCrack
      vec2 c = crackPattern(p, r, ang, seed);
      float body = 1.0 - smoothstep(0.55, 1.0, edge);
      float halo = body * (1.0 - smoothstep(0.0, 0.85, r)) * 0.3;
      if (kind == 1) {
        float chip = clamp(c.y - c.x, 0.0, 1.0);
        col = mix(vec3(0.02, 0.017, 0.015), vColor.rgb * groundLight * 0.9, chip * 0.75);
        a = body * max(c.x * 0.95, max(chip * 0.55, halo));
      } else {
        float heat = exp(-age * 2.4 / max(vData.w, 0.5)) ;
        float flick = 0.75 + 0.25 * sin(uT * 13.0 + r * 21.0 + ang * 3.0);
        col = vec3(0.02, 0.014, 0.012);
        a = body * max(c.x * 0.95, halo * 1.4);
        emit = vColor.rgb * body * (c.x * 5.0 + c.y * 1.3 + (1.0 - smoothstep(0.0, 0.5, r)) * 0.5) * heat * flick;
      }
    } else if (kind == 3) {                // frost
      float grow = smoothstep(0.0, 0.45, age);
      float e2 = edge / max(grow, 0.08);
      float spikes = pow(abs(sin(ang * (5.0 + floor(seed * 4.0)) + n.g * 5.0)), 5.0);
      float body = 1.0 - smoothstep(0.5, 0.96, e2 - spikes * 0.16);
      float w1 = texture2D(uNoise, p * 0.9 + so).a;
      float w2 = texture2D(uNoise, p * 2.3 + so * 2.0).a;
      float facet = smoothstep(0.12, 0.62, w1);
      float veins = smoothstep(0.55, 0.92, w2) * 0.5 + smoothstep(0.7, 0.95, w1) * 0.6;
      vec3 deep = vColor.rgb * vec3(0.55, 0.78, 0.9);
      col = mix(deep, vColor.rgb, clamp(facet * 0.65 + veins, 0.0, 1.0)) * (groundLight * 0.8 + 0.25);
      a = body * (0.5 + 0.38 * facet);
      float sp = step(0.9, nf.b + w2 * 0.25) * (0.5 + 0.5 * sin(uT * 5.0 + nf.r * 40.0));
      emit = vec3(0.85, 0.95, 1.0) * sp * body * 1.6 + vColor.rgb * body * (1.0 - smoothstep(0.75, 1.0, e2)) * smoothstep(0.55, 0.75, e2) * 0.25;
    } else if (kind == 4) {                // wet
      float body = 1.0 - smoothstep(0.55, 0.92, edge);
      col = vColor.rgb;
      a = body * 0.5;
      vec3 V = normalize(uCamPos - vWorld);
      vec3 N = normalize(vec3((nf.r - 0.5) * 0.25, 1.0, (nf.g - 0.5) * 0.25));
      vec3 R = reflect(-V, N);
      float fr = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
      vec3 sky = mix(uHorizon, uZenith, pow(clamp(R.y, 0.0, 1.0), 0.45));
      emit = body * (sky * fr * 0.55 + uSunColor * pow(max(dot(R, uSunDir), 0.0), 90.0) * 1.2);
    } else if (kind == 5) {                // dustMark
      float band = smoothstep(0.15, 0.6, edge) * (1.0 - smoothstep(0.7, 0.98, edge));
      float fill = (1.0 - smoothstep(0.3, 0.9, edge)) * 0.35;
      col = vColor.rgb * groundLight;
      a = max(band, fill) * 0.5 * (0.7 + 0.3 * nf.r);
    } else {                               // rune
      float draw = smoothstep(0.0, 0.45, age);
      float sweep = step(fract(ang / TAU + 0.5 + seed), draw);
      float aw = fwidth(r) * 1.5 + 0.004;
      float rot = uT * 0.35;
      float ring1 = 1.0 - smoothstep(0.014, 0.014 + aw, abs(r - 0.93));
      float ring2 = 1.0 - smoothstep(0.008, 0.008 + aw, abs(r - 0.76));
      float ring3 = 1.0 - smoothstep(0.008, 0.008 + aw, abs(r - 0.3));
      float ta = ang + rot;
      float tick = (1.0 - smoothstep(0.1, 0.16, abs(fract(ta / TAU * 24.0) - 0.5))) * step(0.79, r) * step(r, 0.9);
      // two counter-rotating triangles
      float a3 = ang - rot * 1.6;
      float seg = TAU / 3.0;
      float d3 = cos(floor(0.5 + a3 / seg) * seg - a3) * r;
      float tri = 1.0 - smoothstep(0.01, 0.01 + aw, abs(d3 - 0.36));
      float a4 = ang + rot * 1.6 + 1.0472;
      float d4 = cos(floor(0.5 + a4 / seg) * seg - a4) * r;
      float tri2 = 1.0 - smoothstep(0.008, 0.008 + aw, abs(d4 - 0.36));
      // six small nodes on the middle ring
      float na = ang - rot * 0.7;
      vec2 np = vec2(cos(floor(0.5 + na / (TAU / 6.0)) * (TAU / 6.0) - na) * r - 0.76, sin(floor(0.5 + na / (TAU / 6.0)) * (TAU / 6.0) - na) * r);
      float node = 1.0 - smoothstep(0.035, 0.035 + aw, length(np));
      float glyph = max(max(ring1, ring2), max(max(tri, tri2) * step(r, 0.76), max(tick, max(node, ring3))));
      float pulse = 0.8 + 0.2 * sin(uT * 3.0 + r * 6.0);
      float glow = (1.0 - smoothstep(0.0, 1.0, r)) * 0.22 + exp(-abs(r - 0.93) * 14.0) * 0.3;
      emit = vColor.rgb * (glyph * 3.4 * pulse + glow) * sweep;
      a = 0.0;
    }
    a *= vColor.a * fade;
    emit *= vColor.a * fade;
  } else {
    // ---- telegraphs: read at a glance, fill = time left ----
    float dur = vParams.w;
    float prog = clamp(age / dur, 0.0, 1.0);
    float R = vParams.z;           // metres per unit
    float edgeD;                   // metres inside the border
    float fillC;                   // 0-1 along the fill direction
    float fillLen = R;             // metres covered by the fill
    if (kind == 10) {
      edgeD = (1.0 - r) * R;
      fillC = r;
    } else if (kind == 11) {
      float inner = vParams.y;
      edgeD = min(1.0 - r, r - inner) * R;
      fillC = (r - inner) / (1.0 - inner);
      fillLen = R * (1.0 - inner);
    } else if (kind == 12) {
      float halfA = vParams.y;
      float th = abs(atan(p.x, p.y));
      edgeD = min((1.0 - r) * R, sin(clamp(halfA - th, -1.5707, 1.5707)) * r * R);
      fillC = r;
    } else {
      float halfW = vParams.y;
      float v01 = p.y * 0.5 + 0.5;
      edgeD = min((1.0 - abs(p.x)) * halfW, min(v01, 1.0 - v01) * R);
      fillC = v01;
    }
    float aa = fwidth(edgeD) + 1e-4;
    float inside = smoothstep(0.0, aa, edgeD);
    if (inside <= 0.0) discard;
    float lineW = 0.05 + R * 0.006;
    float outline = inside * (1.0 - smoothstep(lineW, lineW + aa, edgeD));
    float innerGlow = inside * exp(-edgeD * 4.0);
    float fa = fwidth(fillC) + 1e-4;
    float filled = 1.0 - smoothstep(prog - fa, prog + fa, fillC);
    float frontD = abs(fillC - prog) * fillLen;
    float front = (1.0 - smoothstep(0.03, 0.09 + fwidth(frontD), frontD)) * step(prog, 0.999);
    float trail = filled * exp(-max(prog - fillC, 0.0) * fillLen * 1.4);
    float stripes = 0.5 + 0.5 * sin((fillC * fillLen * 1.6 - uT * 2.2) * TAU);
    float urgent = smoothstep(0.7, 1.0, prog);
    float blink = 0.5 + 0.5 * sin(age * (26.0 + 30.0 * urgent));
    float landed = step(dur, age);
    float flash = landed * (1.0 - (age - dur) / ${TELEGRAPH_TAIL.toFixed(2)});
    vec3 c = vColor.rgb;
    float base = 0.13 + 0.05 * stripes;
    float fillA = filled * (0.2 + 0.1 * stripes + 0.12 * urgent * blink);
    a = inside * clamp(base + fillA, 0.0, 1.0) * 0.75;
    col = c * (0.75 + 0.5 * filled);
    emit = c * (outline * (2.0 + 1.5 * urgent * blink) + innerGlow * 0.5 + front * 2.6 + trail * 0.55 + filled * 0.12);
    // the landing flash: the rim and a soft inner band, not the whole shape (a filled flash whites out the
    // ground under large attacks, and under whatever the attack itself draws there)
    emit += c * (inside * 0.6 + innerGlow * 1.8) * flash + vec3(1.0) * outline * flash * 1.6;
    a *= fade * vColor.a * (1.0 - landed * 0.6);
    emit *= fade * vColor.a;
  }

  if (a < 0.002 && dot(emit, vec3(1.0)) < 0.004) discard;
  float f = vFog.w;
  gl_FragColor = vec4(col * a * (1.0 - f) + vFog.rgb * a * f + emit * (1.0 - f), a);
}
`;

const tmpColor = new THREE.Color();

export class DecalSystem {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly data: Float32Array;
  private readonly buffer: THREE.InterleavedBuffer;
  private readonly ends: Float32Array;
  private readonly spawns: Float32Array;
  private readonly gens: Int32Array;
  private decalLimit: number;
  private telegraphLimit: number;
  private lastEnd = -1;

  constructor(
    private readonly maxDecals: number, private readonly maxTelegraphs: number,
    private readonly groundHeight: (x: number, z: number) => number, private readonly uT: { value: number },
  ) {
    const slots = maxDecals + maxTelegraphs;
    this.decalLimit = maxDecals;
    this.telegraphLimit = maxTelegraphs;
    this.ends = new Float32Array(slots).fill(-1);
    this.spawns = new Float32Array(slots).fill(-1);
    this.gens = new Int32Array(slots);
    this.data = new Float32Array(slots * VPS * STRIDE);
    // every vertex starts expired
    for (let v = 0; v < slots * VPS; v++) { this.data[v * STRIDE + 4] = -1e6; this.data[v * STRIDE + 5] = 1; }
    const uv = new Float32Array(slots * VPS * 2);
    const index = new Uint32Array(slots * GRID * GRID * 6);
    let ii = 0;
    for (let s = 0; s < slots; s++) {
      const base = s * VPS;
      for (let j = 0; j <= GRID; j++) {
        for (let i = 0; i <= GRID; i++) {
          const v = base + j * (GRID + 1) + i;
          uv[v * 2] = (i / GRID) * 2 - 1;
          uv[v * 2 + 1] = (j / GRID) * 2 - 1;
        }
      }
      for (let j = 0; j < GRID; j++) {
        for (let i = 0; i < GRID; i++) {
          const a = base + j * (GRID + 1) + i, b = a + 1, c = a + GRID + 1, d = c + 1;
          index[ii++] = a; index[ii++] = c; index[ii++] = b;
          index[ii++] = b; index[ii++] = c; index[ii++] = d;
        }
      }
    }
    this.buffer = new THREE.InterleavedBuffer(this.data, STRIDE);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    const g = this.geometry;
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(this.buffer, 3, 0));
    g.setAttribute('aData', new THREE.InterleavedBufferAttribute(this.buffer, 4, 3));
    g.setAttribute('aColor', new THREE.InterleavedBufferAttribute(this.buffer, 4, 7));
    g.setAttribute('aParams', new THREE.InterleavedBufferAttribute(this.buffer, 4, 11));
    g.setAttribute('aUv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    this.material = new THREE.ShaderMaterial({
      uniforms: { ...sharedUniforms, uT },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.name = 'vfx-decals';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = RENDER_ORDER.decals;
    this.mesh.visible = false;
  }

  /** Change how many slots are in use. Anything living in a slot beyond the new limit fades out at once. */
  setBudget(decals: number, telegraphs: number): void {
    this.decalLimit = Math.min(decals, this.maxDecals);
    this.telegraphLimit = Math.min(telegraphs, this.maxTelegraphs);
    for (let i = this.decalLimit; i < this.maxDecals; i++) this.retire(i);
    for (let i = this.maxDecals + this.telegraphLimit; i < this.ends.length; i++) this.retire(i);
  }

  countLive(now: number): { decals: number; telegraphs: number } {
    let d = 0, t = 0;
    for (let i = 0; i < this.ends.length; i++) if (this.ends[i] > now) { if (i < this.maxDecals) d++; else t++; }
    return { decals: d, telegraphs: t };
  }

  decal(def: DecalDef): void {
    if (this.decalLimit <= 0 || def.radius <= 0 || def.life <= 0) return;
    const now = this.uT.value;
    const slot = this.pick(0, this.decalLimit, now, true);
    const rot = def.rotation ?? Math.random() * Math.PI * 2;
    colorInto(def.color ?? DEFAULT_COLOR[def.kind], tmpColor);
    const fade = def.fade ?? Math.min(2, def.life * 0.4);
    this.write(slot, KIND_INDEX[def.kind], now, def.life, fade, def.pos.x, def.pos.z, def.radius, def.radius, 0, rot,
      tmpColor.r, tmpColor.g, tmpColor.b, def.strength ?? 1, Math.random(), 0, def.radius, 0);
  }

  telegraph(def: TelegraphDef): TelegraphHandle {
    if (this.telegraphLimit <= 0 || def.duration <= 0) return DEAD_TELEGRAPH;
    const now = this.uT.value;
    const slot = this.pick(this.maxDecals, this.telegraphLimit, now, false);
    colorInto(def.color, tmpColor);
    // game yaw convention: forward = (-sin yaw, -cos yaw)
    let fx = 0, fz = -1;
    if (def.dir) { const l = Math.hypot(def.dir.x, def.dir.z); if (l > 1e-6) { fx = def.dir.x / l; fz = def.dir.z / l; } }
    else if (def.yaw !== undefined) { fx = -Math.sin(def.yaw); fz = -Math.cos(def.yaw); }
    // rotation such that local +v maps to the forward direction
    const rot = Math.atan2(fx, fz);
    const life = def.duration + TELEGRAPH_TAIL;
    let p1 = 0, unit = def.radius, hx = def.radius, hz = def.radius, shift = 0;
    if (def.shape === 'ring') p1 = Math.min(0.98, Math.max(0, (def.innerRadius ?? def.radius * 0.6) / def.radius));
    else if (def.shape === 'cone') p1 = Math.min(Math.PI, (def.angle ?? Math.PI / 3) * 0.5);
    else if (def.shape === 'line') {
      const len = def.length ?? def.radius, w = def.width ?? 1.5;
      p1 = w * 0.5; unit = len; hx = w * 0.5; hz = len * 0.5; shift = len * 0.5;
    }
    this.write(slot, SHAPE_KIND[def.shape], now, life, 0.05, def.pos.x, def.pos.z, hx, hz, shift, rot,
      tmpColor.r, tmpColor.g, tmpColor.b, def.alpha ?? 1, Math.random(), p1, unit, def.duration);
    return new TelegraphHandle(this, slot, this.gens[slot]);
  }

  isLive(slot: number, gen: number): boolean {
    return this.gens[slot] === gen && this.ends[slot] > this.uT.value;
  }

  cancel(slot: number, gen: number): void {
    if (this.gens[slot] === gen) this.retire(slot);
  }

  /** Fade a slot out over a few frames. */
  private retire(slot: number): void {
    const now = this.uT.value;
    if (this.ends[slot] <= now + 0.12) return;
    const life = now - this.spawns[slot] + 0.12;
    const d = this.data;
    const base = slot * VPS * STRIDE;
    for (let v = 0; v < VPS; v++) { d[base + v * STRIDE + 5] = life; d[base + v * STRIDE + 6] = 0.12; }
    this.ends[slot] = now + 0.12;
    this.buffer.addUpdateRange(base, VPS * STRIDE);
    this.buffer.needsUpdate = true;
  }

  update(now: number): void {
    this.mesh.visible = now < this.lastEnd;
  }

  rebase(shift: number): void {
    const d = this.data;
    for (let s = 0; s < this.ends.length; s++) {
      if (this.ends[s] < 0) continue;
      this.ends[s] -= shift;
      this.spawns[s] -= shift;
      const base = s * VPS * STRIDE;
      for (let v = 0; v < VPS; v++) d[base + v * STRIDE + 4] -= shift;
    }
    this.lastEnd -= shift;
    this.buffer.clearUpdateRanges();
    this.buffer.needsUpdate = true;
  }

  dispose(): void {
    this.decalLimit = 0;
    this.telegraphLimit = 0;
    this.geometry.dispose();
    this.material.dispose();
  }

  /** Free slot, else the one closest to expiring (decals) or the oldest (telegraphs). */
  private pick(start: number, limit: number, now: number, byRemaining: boolean): number {
    let best = start, bestScore = Infinity;
    for (let i = start; i < start + limit; i++) {
      if (this.ends[i] <= now) return i;
      const score = byRemaining ? this.ends[i] : this.spawns[i];
      if (score < bestScore) { bestScore = score; best = i; }
    }
    return best;
  }

  private write(
    slot: number, kind: number, now: number, life: number, fade: number,
    cx: number, cz: number, hx: number, hz: number, shift: number, rot: number,
    r: number, g: number, b: number, strength: number, seed: number, p1: number, p2: number, p3: number,
  ): void {
    const d = this.data;
    const base = slot * VPS * STRIDE;
    const cs = Math.cos(rot), sn = Math.sin(rot);
    // lift grows with size so big decals clear small bumps between grid points
    const lift = 0.03 + Math.max(hx, hz) * 0.004;
    let v = 0;
    for (let j = 0; j <= GRID; j++) {
      const lv = ((j / GRID) * 2 - 1) * hz + shift;
      for (let i = 0; i <= GRID; i++) {
        const lu = ((i / GRID) * 2 - 1) * hx;
        const x = cx + lu * cs + lv * sn;
        const z = cz - lu * sn + lv * cs;
        const o = base + v * STRIDE;
        d[o] = x; d[o + 1] = this.groundHeight(x, z) + lift; d[o + 2] = z;
        d[o + 3] = kind; d[o + 4] = now; d[o + 5] = life; d[o + 6] = fade;
        d[o + 7] = r; d[o + 8] = g; d[o + 9] = b; d[o + 10] = strength;
        d[o + 11] = seed; d[o + 12] = p1; d[o + 13] = p2; d[o + 14] = p3;
        v++;
      }
    }
    this.gens[slot]++;
    this.spawns[slot] = now;
    this.ends[slot] = now + life;
    if (now + life > this.lastEnd) this.lastEnd = now + life;
    this.buffer.addUpdateRange(base, VPS * STRIDE);
    this.buffer.needsUpdate = true;
  }
}
