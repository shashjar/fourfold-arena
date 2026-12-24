// Stateless GPU particles: instanced quads in ONE draw call.
//
// Every particle is written to a ring buffer once, when it spawns; the vertex
// shader integrates its whole trajectory analytically from (uT - spawnTime).
// Blending is premultiplied (ONE, ONE_MINUS_SRC_ALPHA) and each particle carries
// an "opaque" factor, so additive light (0) and occluding smoke (1) share the
// draw call. Sprite shapes are drawn procedurally in the fragment shader.

import * as THREE from 'three';
import { RENDER_ORDER, sharedUniforms } from '../shared';
import { GLSL_VFX_FRAGMENT, GLSL_VFX_VERTEX } from './glsl';
import { colorInto, VFX_MAX, type ColorLike, type Range, type Vec3like } from './types';

export type SpriteShape = 'soft' | 'spark' | 'smoke' | 'droplet' | 'shard' | 'ring' | 'leaf' | 'star' | 'flake';
const SHAPE_INDEX: Record<SpriteShape, number> = { soft: 0, spark: 1, smoke: 2, droplet: 3, shard: 4, ring: 5, leaf: 6, star: 7, flake: 8 };

/**
 * Everything that defines a kind of particle. All fields are optional except `shape`;
 * unspecified fields take the defaults listed. Distances are metres, times seconds.
 */
export interface ParticleDef {
  /** Procedural sprite: 'soft' glow, 'spark' streak, 'smoke' eroding puff, glossy 'droplet', faceted 'shard', 'ring', 'leaf', 4-point 'star', 6-arm 'flake'. */
  shape: SpriteShape;
  /** Particles per burst (multiplied by the quality's particleScale). Default 12. */
  count?: Range;
  /** Default emission rate for emitters, particles per second. Default 30. */
  rate?: number;

  // -- where --
  /** Random spawn offset: a sphere radius, or box half-extents. Default 0. */
  jitter?: number | Vec3like;
  /** Spawn this far from the origin along each particle's own emission direction (rings, shells). Default 0. */
  offset?: Range;

  // -- initial velocity --
  /** Axis of emission. Default +Y. Need not be normalised. */
  dir?: Vec3like;
  /** Outer half-angle of the emission cone around `dir`, radians. 0 = beam, PI/2 = hemisphere, PI = full sphere. Default PI (sphere). */
  spread?: number;
  /** Inner half-angle: directions closer to `dir` than this are excluded (hollow cone; PI/2 with spread PI/2 = flat disc). Default 0. */
  spreadInner?: number;
  /** Initial speed, m/s. Default 1. */
  speed?: Range;
  /** Fraction of the emitter / burst `velocity` each particle inherits. Default 1 (only matters when a velocity is supplied). */
  inherit?: number;

  // -- lifetime & motion --
  /** Lifetime in seconds. Default 1. */
  life?: Range;
  /** Seconds to wait before appearing (free: the shader hides particles whose spawn time is in the future). Default 0. */
  delay?: Range;
  /** Linear drag, 1/s. 0 = ballistic; 3 = stops within about a second. Also how quickly the particle picks up wind. Default 0. */
  drag?: number;
  /** Gravity multiplier (1 = 9.81 m/s² down; negative = buoyant). Default 0. */
  gravity?: number;
  /** Wander amplitude in metres (smooth per-particle meander). Default 0. */
  turbulence?: number;
  /** Wander frequency, Hz-ish. Default 1.5. */
  turbulenceFreq?: number;
  /** How strongly the global wind (sharedUniforms.uWind) carries the particle, 0–1. Needs drag > 0. Default 0. */
  wind?: number;
  /**
   * Ground bounce restitution 0–1. When > 0 the particle is purely ballistic (drag and wind ignored),
   * bounces off the ground up to three times and comes to rest. Default 0 (no collision).
   */
  bounce?: number;

  // -- size & orientation --
  /** Diameter at birth, metres. Default 0.2. */
  size?: Range;
  /** Diameter at death as a multiple of the birth size. Default 1. */
  sizeEnd?: number;
  /** Exponent on life for the size interpolation (<1 grows fast then settles, >1 holds then changes). Default 1. */
  sizeCurve?: number;
  /** Initial rotation, radians. Default [0, 2π]. */
  rotation?: Range;
  /** Spin, rad/s; the sign is randomised per particle. Default 0. */
  spin?: Range;
  /** Velocity stretch: the quad is aligned to its screen-space velocity and lengthened by speed × stretch (seconds). Default 0. */
  stretch?: number;
  /** 'billboard' faces the camera; 'ground' lies flat in the XZ plane (ripples, ground rings). Default 'billboard'. */
  orient?: 'billboard' | 'ground';

  // -- colour --
  /** Colour at birth. Giving only `color` makes the whole life that colour. Default white. */
  color?: ColorLike;
  /** Colour at `colorMidAt`. Default: halfway between color and colorEnd. */
  colorMid?: ColorLike;
  /** Colour at death. Default: same as `color`. */
  colorEnd?: ColorLike;
  /** Life fraction at which colorMid is reached. Default 0.5. */
  colorMidAt?: number;
  /** HDR multiplier at birth (values > 1 bloom). Default 1. */
  intensity?: number;
  /** HDR multiplier at death. Default: same as `intensity`. */
  intensityEnd?: number;
  /** Random per-particle brightness variation 0–1. Default 0.15. */
  variance?: number;
  /** Peak opacity 0–1. Default 1. */
  alpha?: number;
  /** Fraction of life spent fading in. Default 0.05. */
  fadeIn?: number;
  /** Fraction of life spent fading out. Default 0.5. */
  fadeOut?: number;
  /** 0 = additive light, 1 = occluding smoke; anything between mixes. Default 0. */
  opaque?: number;
  /** Opaque factor at death (flame cooling into smoke). Default: same as `opaque`. */
  opaqueEnd?: number;
  /** 0 = self-lit; 1 = shaded by the scene's sun, ambient and shadow tint (smoke, dust, debris). Default 0. */
  lit?: number;
}

/** Per-call adjustments for `burst()` / `emitter()`: any ParticleDef field, plus a few conveniences. */
export interface ParticleOverrides extends Partial<ParticleDef> {
  /** Uniform scale applied to sizes, speeds, jitter, offset and turbulence. */
  scale?: number;
  /** Multiplies the count / rate. */
  countScale?: number;
  /** Multiplies every colour (tint a preset without replacing its gradient). */
  tint?: ColorLike;
  /** Velocity added to every particle (scaled by the def's `inherit`), e.g. the projectile's velocity at impact. */
  velocity?: Vec3like;
}

/** A ParticleDef flattened to numbers (linear colours). Internal, but exported so presets can be precompiled. */
export class ResolvedParticle {
  shape = 0;
  countMin = 12; countMax = 12; rate = 30;
  jx = 0; jy = 0; jz = 0; jSphere = 1;
  offMin = 0; offMax = 0;
  dx = 0; dy = 1; dz = 0;
  cosOuter = -1; cosInner = 1;
  speedMin = 1; speedMax = 1; inherit = 1;
  lifeMin = 1; lifeMax = 1; delayMin = 0; delayMax = 0;
  drag = 0; gravity = 0; turb = 0; turbFreq = 1.5; wind = 0; bounce = 0;
  sizeMin = 0.2; sizeMax = 0.2; sizeEnd = 1; sizeCurve = 1;
  rotMin = 0; rotMax = Math.PI * 2; spinMin = 0; spinMax = 0; stretch = 0; orient = 0;
  r0 = 1; g0 = 1; b0 = 1; r1 = 1; g1 = 1; b1 = 1; r2 = 1; g2 = 1; b2 = 1;
  colorMidAt = 0.5; i0 = 1; i2 = 1; variance = 0.15;
  alpha = 1; fadeIn = 0.05; fadeOut = 0.5; opaque0 = 0; opaque1 = 0; lit = 0;
  // overrides-only
  scale = 1; countScale = 1; vx = 0; vy = 0; vz = 0;

  copy(o: ResolvedParticle): this {
    const a = this as unknown as Record<string, number>, b = o as unknown as Record<string, number>;
    for (let i = 0; i < RESOLVED_KEYS.length; i++) { const k = RESOLVED_KEYS[i]; a[k] = b[k]; }
    return this;
  }
}
const RESOLVED_KEYS = Object.keys(new ResolvedParticle());

const tmpColor = new THREE.Color();

/** Apply the given fields of a (partial) def onto an already-resolved particle. No allocation. */
export const resolveInto = (d: ParticleOverrides, o: ResolvedParticle): ResolvedParticle => {
  if (d.shape !== undefined) o.shape = SHAPE_INDEX[d.shape];
  if (d.count !== undefined) { if (typeof d.count === 'number') { o.countMin = o.countMax = d.count; } else { o.countMin = d.count[0]; o.countMax = d.count[1]; } }
  if (d.rate !== undefined) o.rate = d.rate;
  if (d.jitter !== undefined) {
    if (typeof d.jitter === 'number') { o.jx = o.jy = o.jz = d.jitter; o.jSphere = 1; } else { o.jx = d.jitter.x; o.jy = d.jitter.y; o.jz = d.jitter.z; o.jSphere = 0; }
  }
  if (d.offset !== undefined) { if (typeof d.offset === 'number') { o.offMin = o.offMax = d.offset; } else { o.offMin = d.offset[0]; o.offMax = d.offset[1]; } }
  if (d.dir !== undefined) {
    const l = Math.hypot(d.dir.x, d.dir.y, d.dir.z);
    if (l > 1e-6) { o.dx = d.dir.x / l; o.dy = d.dir.y / l; o.dz = d.dir.z / l; }
  }
  if (d.spread !== undefined) o.cosOuter = Math.cos(Math.min(Math.PI, Math.max(0, d.spread)));
  if (d.spreadInner !== undefined) o.cosInner = Math.cos(Math.min(Math.PI, Math.max(0, d.spreadInner)));
  if (d.speed !== undefined) { if (typeof d.speed === 'number') { o.speedMin = o.speedMax = d.speed; } else { o.speedMin = d.speed[0]; o.speedMax = d.speed[1]; } }
  if (d.inherit !== undefined) o.inherit = d.inherit;
  if (d.life !== undefined) { if (typeof d.life === 'number') { o.lifeMin = o.lifeMax = d.life; } else { o.lifeMin = d.life[0]; o.lifeMax = d.life[1]; } }
  if (d.delay !== undefined) { if (typeof d.delay === 'number') { o.delayMin = o.delayMax = d.delay; } else { o.delayMin = d.delay[0]; o.delayMax = d.delay[1]; } }
  if (d.drag !== undefined) o.drag = d.drag;
  if (d.gravity !== undefined) o.gravity = d.gravity;
  if (d.turbulence !== undefined) o.turb = d.turbulence;
  if (d.turbulenceFreq !== undefined) o.turbFreq = d.turbulenceFreq;
  if (d.wind !== undefined) o.wind = d.wind;
  if (d.bounce !== undefined) o.bounce = d.bounce;
  if (d.size !== undefined) { if (typeof d.size === 'number') { o.sizeMin = o.sizeMax = d.size; } else { o.sizeMin = d.size[0]; o.sizeMax = d.size[1]; } }
  if (d.sizeEnd !== undefined) o.sizeEnd = d.sizeEnd;
  if (d.sizeCurve !== undefined) o.sizeCurve = d.sizeCurve;
  if (d.rotation !== undefined) { if (typeof d.rotation === 'number') { o.rotMin = o.rotMax = d.rotation; } else { o.rotMin = d.rotation[0]; o.rotMax = d.rotation[1]; } }
  if (d.spin !== undefined) { if (typeof d.spin === 'number') { o.spinMin = o.spinMax = d.spin; } else { o.spinMin = d.spin[0]; o.spinMax = d.spin[1]; } }
  if (d.stretch !== undefined) o.stretch = d.stretch;
  if (d.orient !== undefined) o.orient = d.orient === 'ground' ? 1 : 0;
  if (d.color !== undefined) {
    colorInto(d.color, tmpColor); o.r0 = tmpColor.r; o.g0 = tmpColor.g; o.b0 = tmpColor.b;
    if (d.colorEnd !== undefined) { colorInto(d.colorEnd, tmpColor); }
    o.r2 = tmpColor.r; o.g2 = tmpColor.g; o.b2 = tmpColor.b;
    if (d.colorMid !== undefined) { colorInto(d.colorMid, tmpColor); o.r1 = tmpColor.r; o.g1 = tmpColor.g; o.b1 = tmpColor.b; }
    else { o.r1 = (o.r0 + o.r2) * 0.5; o.g1 = (o.g0 + o.g2) * 0.5; o.b1 = (o.b0 + o.b2) * 0.5; }
  } else {
    if (d.colorEnd !== undefined) { colorInto(d.colorEnd, tmpColor); o.r2 = tmpColor.r; o.g2 = tmpColor.g; o.b2 = tmpColor.b; }
    if (d.colorMid !== undefined) { colorInto(d.colorMid, tmpColor); o.r1 = tmpColor.r; o.g1 = tmpColor.g; o.b1 = tmpColor.b; }
  }
  if (d.tint !== undefined) {
    colorInto(d.tint, tmpColor);
    o.r0 *= tmpColor.r; o.g0 *= tmpColor.g; o.b0 *= tmpColor.b;
    o.r1 *= tmpColor.r; o.g1 *= tmpColor.g; o.b1 *= tmpColor.b;
    o.r2 *= tmpColor.r; o.g2 *= tmpColor.g; o.b2 *= tmpColor.b;
  }
  if (d.colorMidAt !== undefined) o.colorMidAt = Math.min(0.98, Math.max(0.02, d.colorMidAt));
  if (d.intensity !== undefined) { o.i0 = d.intensity; if (d.intensityEnd === undefined) o.i2 = d.intensity; }
  if (d.intensityEnd !== undefined) o.i2 = d.intensityEnd;
  if (d.variance !== undefined) o.variance = d.variance;
  if (d.alpha !== undefined) o.alpha = d.alpha;
  if (d.fadeIn !== undefined) o.fadeIn = d.fadeIn;
  if (d.fadeOut !== undefined) o.fadeOut = d.fadeOut;
  if (d.opaque !== undefined) { o.opaque0 = d.opaque; if (d.opaqueEnd === undefined) o.opaque1 = d.opaque; }
  if (d.opaqueEnd !== undefined) o.opaque1 = d.opaqueEnd;
  if (d.lit !== undefined) o.lit = d.lit;
  if (d.scale !== undefined) o.scale = d.scale;
  if (d.countScale !== undefined) o.countScale = d.countScale;
  if (d.velocity !== undefined) { o.vx = d.velocity.x; o.vy = d.velocity.y; o.vz = d.velocity.z; }
  return o;
};

/** Compile a ParticleDef once (presets do this at module load). */
export const resolveParticle = (d: ParticleDef): ResolvedParticle => resolveInto(d, new ResolvedParticle());

// ---------------------------------------------------------------------------
// GPU layout: 10 vec4 per instance, interleaved.
// ---------------------------------------------------------------------------
const STRIDE = 40;
const ATTRS: readonly string[] = ['aPosSpawn', 'aVelLife', 'aSizeRot', 'aCol0', 'aCol1', 'aCol2', 'aPhys', 'aMisc', 'aMisc2', 'aMisc3'];

const VERT = /* glsl */ `
${GLSL_VFX_VERTEX}
attribute vec4 aPosSpawn;  // xyz position, w spawn time
attribute vec4 aVelLife;   // xyz velocity, w lifetime
attribute vec4 aSizeRot;   // size0, size1, rotation, spin
attribute vec4 aCol0;      // rgb (hdr) at birth, opaque at birth
attribute vec4 aCol1;      // rgb mid, opaque at death
attribute vec4 aCol2;      // rgb at death, alpha
attribute vec4 aPhys;      // drag, gravity, stretch, turbulence
attribute vec4 aMisc;      // shape, seed, fadeIn, fadeOut
attribute vec4 aMisc2;     // floorY, bounce, turbFreq, colorMidAt
attribute vec4 aMisc3;     // lit, orient, sizeCurve, wind

varying vec2 vUv;
varying vec4 vColor;       // rgb, alpha
varying vec4 vInfo;        // shape, seed, k, opaque
varying vec4 vFog;
varying vec4 vLight;       // xyz sun direction in sprite space, w lit
varying float vSoft;

void main() {
  float t = uT - aPosSpawn.w;
  float life = aVelLife.w;
  float k = t / life;
  if (k < 0.0 || k >= 1.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }

  float size = mix(aSizeRot.x, aSizeRot.y, pow(k, aMisc3.z));
  float half_ = size * 0.5;
  vec3 c;            // centre, world
  vec3 v;            // velocity, world
  float airT = t;    // time spent moving (for spin)
  float floorY = vfxGroundY(aPosSpawn.xz, aMisc2.x);
  float g = 9.81 * aPhys.y;

  if (aMisc2.y > 0.0) {
    // Ballistic with up to three bounces, solved in closed form.
    float gg = max(g, 0.5);
    float rest = aMisc2.y;
    float y0 = max(aPosSpawn.y - floorY - half_ * 0.6, 0.0);
    float vy = aVelLife.y;
    vec2 hp = aPosSpawn.xz;
    vec2 hv = aVelLife.xz;
    float tt = t;
    float landed = 0.0;
    for (int i = 0; i < 4; i++) {
      float disc = sqrt(vy * vy + 2.0 * gg * y0);
      float tl = (vy + disc) / gg;
      if (tt < tl) break;
      hp += hv * tl;
      tt -= tl;
      y0 = 0.0;
      if (i == 3 || disc * rest < 0.6) { landed = 1.0; hv = vec2(0.0); vy = 0.0; break; }
      vy = disc * rest;
      hv *= 0.55;
      rest *= 0.75;
    }
    if (landed > 0.5) {
      airT = t - tt;
      c = vec3(hp.x, floorY + half_ * 0.6, hp.y);
      v = vec3(0.0);
    } else {
      c = vec3(hp.x + hv.x * tt, floorY + half_ * 0.6 + y0 + vy * tt - 0.5 * gg * tt * tt, hp.y + hv.y * tt);
      v = vec3(hv.x, vy - gg * tt, hv.y);
    }
  } else {
    // Exact solution of dv/dt = -drag (v - wind) - g.
    float drag = max(aPhys.x, 0.02);
    vec3 vTerm = vec3(uWind.x * uWind.z * 7.0 * aMisc3.w, -g / drag, uWind.y * uWind.z * 7.0 * aMisc3.w);
    float ed = exp(-drag * t);
    c = aPosSpawn.xyz + (aVelLife.xyz - vTerm) * (1.0 - ed) / drag + vTerm * t;
    v = vTerm + (aVelLife.xyz - vTerm) * ed;
    if (aPhys.w > 0.0) {
      float f = aMisc2.z * 6.2832;
      vec3 ph = aMisc.y * vec3(61.7, 113.3, 197.1);
      vec3 w1 = sin(ph + t * f * vec3(1.0, 0.83, 1.17)) - sin(ph);
      vec3 w2 = sin(ph.zxy * 1.7 + t * f * vec3(2.3, 2.9, 1.9)) - sin(ph.zxy * 1.7);
      c += (w1 + 0.45 * w2) * aPhys.w;
    }
  }

  float ang = aSizeRot.z + aSizeRot.w * airT;
  vec2 corner = position.xy;
  float shape = aMisc.x;
  // Tumbling flats (shards, leaves, flakes) flip around their long axis.
  if (shape == 4.0 || shape == 6.0 || shape == 8.0) {
    corner.x *= cos(aMisc.y * 40.0 + airT * (abs(aSizeRot.w) * 1.3 + 1.5));
  }

  vec4 mv = viewMatrix * vec4(c, 1.0);
  vec3 sunView = mat3(viewMatrix) * uSunDir;
  vec3 worldPos;
  vec3 sunLocal;

  if (aMisc3.y > 0.5) {
    // Flat on the ground plane.
    float cs = cos(ang), sn = sin(ang);
    vec2 r = vec2(corner.x * cs - corner.y * sn, corner.x * sn + corner.y * cs) * half_;
    worldPos = c + vec3(r.x, 0.0, r.y);
    mv = viewMatrix * vec4(worldPos, 1.0);
    sunLocal = vec3(0.0, 0.0, 1.0);
    vSoft = 1.0;
  } else {
    vec2 ax = vec2(0.0, 1.0);
    float halfLen = half_;
    float shift = 0.0;
    if (aPhys.z > 0.0) {
      vec3 vv = mat3(viewMatrix) * v;
      float sp = length(vv.xy);
      if (sp > 1e-4) ax = vv.xy / sp;
      float extra = sp * aPhys.z;
      halfLen += extra * 0.5;
      shift = -extra * 0.5;
    } else {
      ax = vec2(-sin(ang), cos(ang));
    }
    vec2 side = vec2(ax.y, -ax.x);
    vec2 off = side * corner.x * half_ + ax * (corner.y * halfLen + shift);
    mv.xy += off;
    sunLocal = vec3(dot(sunView.xy, side), dot(sunView.xy, ax), sunView.z);
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    worldPos = c + camRight * off.x + camUp * off.y;
    vSoft = (worldPos.y - vfxGroundY(c.xz, aMisc2.x)) / max(half_ * 0.5, 0.03) + 0.12;
  }

  gl_Position = projectionMatrix * mv;

  // colour over life
  float km = aMisc2.w;
  vec3 col = k < km ? mix(aCol0.rgb, aCol1.rgb, k / km) : mix(aCol1.rgb, aCol2.rgb, (k - km) / (1.0 - km));
  float a = aCol2.a * smoothstep(0.0, max(aMisc.z, 1e-4), k) * (1.0 - smoothstep(1.0 - max(aMisc.w, 1e-4), 1.0, k));
  // big particles fade out as they approach the camera (overdraw, first-person readability)
  float viewDist = length(mv.xyz);
  a *= smoothstep(0.12, 0.12 + size * 0.75, viewDist);

  vUv = position.xy;
  vColor = vec4(col, a);
  vInfo = vec4(shape, aMisc.y, k, mix(aCol0.a, aCol1.a, k));
  vFog = vfxFog(c);
  vLight = vec4(sunLocal, aMisc3.x);
}
`;

const FRAG = /* glsl */ `
${GLSL_VFX_FRAGMENT}
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vInfo;
varying vec4 vFog;
varying vec4 vLight;
varying float vSoft;

void main() {
  vec2 p = vUv;
  float r2 = dot(p, p);
  float r = sqrt(r2);
  int shape = int(vInfo.x + 0.5);
  float seed = vInfo.y;
  float k = vInfo.z;
  float a = 0.0;
  float hot = 0.0;        // extra white-hot emission toward the centre
  float shade = 1.0;      // multiplies colour (facets, body darkening)
  float thin = 0.0;       // how much light passes through (smoke edges)
  vec3 nrm = vec3(0.0, 0.0, 1.0);
  vec3 spec = vec3(0.0);

  if (shape == 0) {                 // soft glow
    float f = max(0.0, 1.0 - r2);
    a = f * f;
    hot = a * a;
  } else if (shape == 1) {          // spark: thin streak, bright head at +y
    float across = max(0.0, 1.0 - abs(p.x));
    float along = smoothstep(-1.0, 0.55, p.y) * (1.0 - smoothstep(0.7, 1.0, p.y));
    a = across * across * across * along;
    hot = a * a;
  } else if (shape == 2) {          // smoke: noise-eroded puff that dissolves, lit as a lumpy ball
    vec2 q = p * 0.23 + vec2(seed * 7.31, seed * 3.17);
    float n1 = texture2D(uNoise, q).r;
    float n2 = texture2D(uNoise, q * 2.7 + vec2(0.37, k * 0.25)).g;
    float n = n1 * 0.65 + n2 * 0.35;
    float body = 1.0 - r2;
    float e = body * 1.15 + (n - 0.5) * 1.25 - mix(0.18, 1.05, k * k);
    a = smoothstep(0.0, 0.32, e) * smoothstep(1.0, 0.82, r);
    vec2 bump = (vec2(n1, n2) - 0.5) * 1.1;
    nrm = normalize(vec3(p * 0.9 + bump, sqrt(max(0.05, 1.0 - r2))));
    hot = smoothstep(0.35, 0.9, e) * 0.5;
    thin = 1.0 - smoothstep(0.0, 0.7, e);
  } else if (shape == 3) {          // droplet: glossy bead, lit from above, bright refracted crescent below
    a = 1.0 - smoothstep(0.8, 1.0, r);
    vec2 l2 = normalize(vLight.xy * 0.6 + vec2(0.0, 0.8));
    float g = dot(p, l2);
    shade = mix(0.72, 1.05, smoothstep(-0.8, 0.8, g)) + 0.55 * smoothstep(0.45, 0.95, r) * smoothstep(0.1, -0.8, g);
    spec = vec3(1.0) * smoothstep(0.3, 0.1, length(p - l2 * 0.42)) * 1.6;
    nrm = normalize(vec3(p, sqrt(max(0.05, 1.0 - r2))));
  } else if (shape == 4) {          // shard: irregular faceted polygon
    float d = -1.0;
    float a0 = seed * 6.2832;
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      float th = a0 + fi * 1.2566 + sin(seed * 91.0 + fi * 2.4) * 0.42;
      float h = 0.52 + 0.3 * fract(seed * 17.0 + fi * 0.618);
      d = max(d, dot(p, vec2(cos(th), sin(th))) - h);
    }
    a = 1.0 - smoothstep(-0.07, 0.0, d);
    float th2 = a0 * 1.7 + 0.6;
    float sideF = step(0.0, dot(p, vec2(cos(th2), sin(th2))));
    float tilt = sideF * 2.0 - 1.0;
    nrm = normalize(vec3(cos(th2) * tilt * 0.75, sin(th2) * tilt * 0.75, 0.66));
    shade = mix(0.62, 1.12, sideF);
    hot = (1.0 - smoothstep(0.0, 0.1, abs(dot(p, vec2(cos(th2), sin(th2)))))) * 0.35 * a;
  } else if (shape == 5) {          // ring
    float band = 1.0 - smoothstep(0.02, 0.1, abs(r - 0.86));
    float fill = pow(clamp(r / 0.86, 0.0, 1.0), 4.0) * 0.2 * step(r, 0.86);
    a = max(band, fill);
    hot = band * 0.4;
  } else if (shape == 6) {          // leaf
    float y = p.y;
    float hw = 0.5 * pow(max(0.0, 1.0 - y * y), 0.75) * (1.0 - 0.28 * y);
    a = 1.0 - smoothstep(-0.05, 0.03, abs(p.x) - hw);
    float rib = 1.0 - smoothstep(0.0, 0.07, abs(p.x));
    shade = mix(mix(0.72, 1.08, step(0.0, p.x)), 0.5, rib * 0.7);
    nrm = normalize(vec3(sign(p.x) * 0.45, 0.1, 0.88));
  } else if (shape == 7) {          // four-point star glint
    float ax = abs(p.x), ay = abs(p.y);
    float sx = (1.0 - ay) * exp(-ax * 13.0);
    float sy = (1.0 - ax) * exp(-ay * 13.0);
    float coreG = exp(-r2 * 9.0);
    a = clamp(max(sx, sy) * 0.95 + coreG, 0.0, 1.0) * (0.72 + 0.28 * sin(k * 47.0 + seed * 113.0));
    hot = coreG;
  } else {                          // six-arm flake
    float th = atan(p.y, p.x);
    float sector = 1.0472;
    float fold = abs(fract(th / sector + 0.5) - 0.5) * sector;
    float dArm = r * sin(fold);
    float arm = (1.0 - smoothstep(0.02, 0.1, dArm)) * (1.0 - smoothstep(0.72, 0.95, r));
    float along = r * cos(fold);
    float twig = (1.0 - smoothstep(0.03, 0.09, abs(dArm - (along - 0.42) * 0.75))) * step(0.42, along) * step(along, 0.68);
    float f = max(0.0, 1.0 - r);
    a = clamp(max(max(arm, twig), f * f * 0.45) + exp(-r2 * 26.0), 0.0, 1.0);
  }

  a *= vColor.a * clamp(vSoft, 0.0, 1.0);
  if (a < 0.003) discard;

  vec3 col = vColor.rgb * shade;
  // Painted two-tone lighting from the scene's sun for occluding particles.
  float lit = vLight.w;
  if (lit > 0.0) {
    float ndl = dot(nrm, normalize(vLight.xyz));
    float term = smoothstep(-0.15, 0.55, ndl);
    vec3 light = mix(uAmbient * uShadowTint * 1.6 + uAmbient * 0.35, uAmbient + uSunColor * 0.75, term);
    // backlit puffs glow where they are thin
    light += uSunColor * (thin * max(0.0, -normalize(vLight.xyz).z) * 0.55);
    col *= mix(vec3(1.0), light, lit);
  }
  col += vColor.rgb * hot * 1.2 * (1.0 - lit) + spec * (dot(vColor.rgb, vec3(0.333)) * 0.6 + 0.25);
  gl_FragColor = vfxOut(col, a, vInfo.w, vFog);
}
`;

/** A continuous emitter returned by `Vfx.emitter()`. Move it by writing `position`; call `stop()` when done. */
export class ParticleEmitter {
  /** World position; write every frame (or pass `follow`). Emission is interpolated along the path since the last frame. */
  readonly position = new THREE.Vector3();
  /** Velocity inherited by new particles (× the def's `inherit`). */
  readonly velocity = new THREE.Vector3();
  /** Emission axis; initialised from the def's `dir`. */
  readonly direction = new THREE.Vector3(0, 1, 0);
  /** Particles per second (before the quality scale). */
  rate = 30;
  /** Pause / resume without losing the emitter. */
  enabled = true;
  /** Seconds until the emitter stops itself; Infinity = until stop(). */
  remaining = Infinity;
  /** Optional object or point to follow; its world position is copied into `position` every frame. */
  follow: THREE.Object3D | Vec3like | null = null;

  /** @internal */ readonly def = new ResolvedParticle();
  /** @internal */ readonly prev = new THREE.Vector3();
  /** @internal */ acc = 0;
  /** @internal */ alive = false;
  /** @internal */ fresh = true;
  /** @internal */ born = 0;

  /** Stop emitting and release the emitter. Particles already in the air finish their lives. Safe to call twice. */
  stop(): void { this.alive = false; }
  /** True until stop() is called, `remaining` runs out, or the budget recycles it. */
  get active(): boolean { return this.alive; }
}

const tmpV = new THREE.Vector3();

export class ParticleSystem {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private readonly data: Float32Array;
  private capacity: number;
  private cursor = 0;
  private highWater = 0;
  private lastDeath = -1;
  private dirtyFrom = -1;
  private dirtyCount = 0;
  private countScale = 1;
  private readonly emitters: ParticleEmitter[] = [];
  private maxEmitters = 64;
  private readonly scratch = new ResolvedParticle();
  /** Particles written since the last call to takeSpawnCount() (for stats). */
  spawned = 0;

  constructor(private readonly groundHeight: (x: number, z: number) => number, uT: { value: number }) {
    const max = VFX_MAX.particles;
    this.capacity = max;
    this.data = new Float32Array(max * STRIDE);
    // every slot starts dead: lifetime 1, spawn time far in the past
    for (let i = 0; i < max; i++) { this.data[i * STRIDE + 3] = -1e6; this.data[i * STRIDE + 7] = 1; }
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const buf = new THREE.InstancedInterleavedBuffer(this.data, STRIDE, 1);
    buf.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < ATTRS.length; i++) geo.setAttribute(ATTRS[i], new THREE.InterleavedBufferAttribute(buf, 4, i * 4));
    geo.instanceCount = 0;
    this.buffer = buf;
    this.geometry = geo;
    this.material = new THREE.ShaderMaterial({
      uniforms: { ...sharedUniforms, uT },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'vfx-particles';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = RENDER_ORDER.particles;
    this.mesh.visible = false;
  }

  setBudget(capacity: number, countScale: number, maxEmitters: number): void {
    this.capacity = Math.min(capacity, VFX_MAX.particles);
    this.countScale = countScale;
    this.maxEmitters = maxEmitters;
    if (this.cursor >= this.capacity) this.cursor = 0;
    if (this.highWater > this.capacity) this.highWater = this.capacity;
    this.geometry.instanceCount = this.highWater;
  }

  setHeightMapEnabled(on: boolean): void {
    const has = this.material.defines.VFX_HEIGHTMAP !== undefined;
    if (on === has) return;
    if (on) this.material.defines.VFX_HEIGHTMAP = ''; else delete this.material.defines.VFX_HEIGHTMAP;
    this.material.needsUpdate = true;
  }

  /** Resolve a def plus overrides into the shared scratch record (valid until the next call). */
  resolve(base: ResolvedParticle, ov: ParticleOverrides | undefined): ResolvedParticle {
    if (!ov) return base;
    return resolveInto(ov, this.scratch.copy(base));
  }

  /** Spawn one burst. `now` is the VFX clock. */
  burst(def: ResolvedParticle, now: number, px: number, py: number, pz: number): void {
    const n = def.countMin + Math.random() * (def.countMax - def.countMin);
    const count = Math.max(1, Math.round(n * def.countScale * this.countScale));
    this.write(def, count, now, px, py, pz, px, py, pz, 0, def.dx, def.dy, def.dz, def.vx, def.vy, def.vz);
  }

  createEmitter(def: ResolvedParticle, now: number): ParticleEmitter {
    if (this.emitters.length >= this.maxEmitters) {
      // budget exhausted: retire the oldest emitter
      let oldest = 0;
      for (let i = 1; i < this.emitters.length; i++) if (this.emitters[i].born < this.emitters[oldest].born) oldest = i;
      this.emitters[oldest].alive = false;
      this.emitters.splice(oldest, 1);
    }
    const e = new ParticleEmitter();
    e.def.copy(def);
    e.rate = def.rate;
    e.direction.set(def.dx, def.dy, def.dz);
    e.alive = true;
    e.born = now;
    this.emitters.push(e);
    return e;
  }

  update(dt: number, now: number): void {
    // emitters
    const list = this.emitters;
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (e.alive) {
        e.remaining -= dt;
        if (e.remaining <= 0) e.alive = false;
      }
      if (!e.alive) { list[i] = list[list.length - 1]; list.pop(); continue; }
      const f = e.follow;
      if (f) {
        if ((f as THREE.Object3D).isObject3D) { (f as THREE.Object3D).getWorldPosition(tmpV); e.position.copy(tmpV); } else { const p = f as Vec3like; e.position.set(p.x, p.y, p.z); }
      }
      if (e.fresh) { e.prev.copy(e.position); e.fresh = false; }
      if (e.enabled && e.rate > 0) {
        e.acc += e.rate * e.def.countScale * this.countScale * dt;
        const n = Math.floor(e.acc);
        if (n > 0) {
          e.acc -= n;
          const d = e.direction;
          const l = Math.hypot(d.x, d.y, d.z) || 1;
          this.write(e.def, n, now, e.prev.x, e.prev.y, e.prev.z, e.position.x, e.position.y, e.position.z, dt,
            d.x / l, d.y / l, d.z / l, e.velocity.x, e.velocity.y, e.velocity.z);
        }
      } else {
        e.acc = 0;
      }
      e.prev.copy(e.position);
    }

    // upload what changed this frame
    if (this.dirtyCount > 0) {
      const start = this.dirtyFrom, count = this.dirtyCount;
      if (count >= this.capacity) {
        this.buffer.addUpdateRange(0, this.capacity * STRIDE);
      } else if (start + count <= this.capacity) {
        this.buffer.addUpdateRange(start * STRIDE, count * STRIDE);
      } else {
        this.buffer.addUpdateRange(start * STRIDE, (this.capacity - start) * STRIDE);
        this.buffer.addUpdateRange(0, (start + count - this.capacity) * STRIDE);
      }
      this.buffer.needsUpdate = true;
      this.dirtyFrom = -1;
      this.dirtyCount = 0;
      this.geometry.instanceCount = this.highWater;
    }
    this.mesh.visible = now < this.lastDeath;
  }

  /** Shift every stored spawn time (the VFX clock rebases to keep float precision). */
  rebase(shift: number): void {
    const d = this.data;
    for (let i = 0; i < this.highWater; i++) d[i * STRIDE + 3] -= shift;
    this.lastDeath -= shift;
    for (const e of this.emitters) e.born -= shift;
    this.buffer.clearUpdateRanges();
    this.buffer.needsUpdate = true;
    this.dirtyFrom = -1;
    this.dirtyCount = 0;
  }

  /** Approximate number of live particles (slots whose death time is in the future). O(capacity): debug only. */
  countLive(now: number): number {
    const d = this.data;
    let n = 0;
    for (let i = 0; i < this.highWater; i++) {
      const s = d[i * STRIDE + 3];
      if (now >= s && now < s + d[i * STRIDE + 7]) n++;
    }
    return n;
  }

  get emitterCount(): number { return this.emitters.length; }

  dispose(): void {
    for (const e of this.emitters) e.alive = false;
    this.emitters.length = 0;
    this.geometry.dispose();
    this.material.dispose();
  }

  /**
   * Write `count` particles. Positions are spread between (ax,ay,az) and (bx,by,bz) and their spawn
   * times across the last `span` seconds, so emitters leave an even trail at any frame rate.
   */
  private write(
    def: ResolvedParticle, count: number, now: number,
    ax: number, ay: number, az: number, bx: number, by: number, bz: number, span: number,
    dx: number, dy: number, dz: number, ivx: number, ivy: number, ivz: number,
  ): void {
    const cap = this.capacity;
    if (count > cap) count = cap;
    const d = this.data;
    const s = def.scale;
    // orthonormal basis around the emission axis
    let ux: number, uy: number, uz: number;
    if (Math.abs(dy) < 0.99) { const l = Math.hypot(dz, dx); ux = dz / l; uy = 0; uz = -dx / l; } else { ux = 1; uy = 0; uz = 0; }
    const wx = dy * uz - dz * uy, wy = dz * ux - dx * uz, wz = dx * uy - dy * ux;
    const floorBase = this.groundHeight(bx, bz);
    const inh = def.inherit;
    const start = this.cursor;
    let maxEnd = this.lastDeath;

    for (let i = 0; i < count; i++) {
      const o = this.cursor * STRIDE;
      this.cursor++;
      if (this.cursor >= cap) this.cursor = 0;

      const f = span > 0 ? (i + Math.random()) / count : 1;
      let px = ax + (bx - ax) * f, py = ay + (by - ay) * f, pz = az + (bz - az) * f;
      const spawn = now - (1 - f) * span + def.delayMin + Math.random() * (def.delayMax - def.delayMin);

      // direction inside the (hollow) cone
      const cosT = def.cosOuter + Math.random() * (def.cosInner - def.cosOuter);
      const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
      const phi = Math.random() * 6.283185307;
      const cu = Math.cos(phi) * sinT, cw = Math.sin(phi) * sinT;
      const ex = dx * cosT + ux * cu + wx * cw;
      const ey = dy * cosT + uy * cu + wy * cw;
      const ez = dz * cosT + uz * cu + wz * cw;

      if (def.jSphere) {
        if (def.jx > 0) {
          // uniform in a ball
          let qx = 0, qy = 0, qz = 0, tries = 0;
          do { qx = Math.random() * 2 - 1; qy = Math.random() * 2 - 1; qz = Math.random() * 2 - 1; tries++; } while (qx * qx + qy * qy + qz * qz > 1 && tries < 8);
          px += qx * def.jx * s; py += qy * def.jx * s; pz += qz * def.jx * s;
        }
      } else {
        px += (Math.random() * 2 - 1) * def.jx * s; py += (Math.random() * 2 - 1) * def.jy * s; pz += (Math.random() * 2 - 1) * def.jz * s;
      }
      const off = (def.offMin + Math.random() * (def.offMax - def.offMin)) * s;
      px += ex * off; py += ey * off; pz += ez * off;

      const speed = (def.speedMin + Math.random() * (def.speedMax - def.speedMin)) * s;
      const vx = ex * speed + ivx * inh, vy = ey * speed + ivy * inh, vz = ez * speed + ivz * inh;
      const life = def.lifeMin + Math.random() * (def.lifeMax - def.lifeMin);
      const size = (def.sizeMin + Math.random() * (def.sizeMax - def.sizeMin)) * s;
      const spin = (def.spinMin + Math.random() * (def.spinMax - def.spinMin)) * (Math.random() < 0.5 ? -1 : 1);
      const bright = 1 + (Math.random() * 2 - 1) * def.variance;
      const i0 = def.i0 * bright, i2 = def.i2 * bright, i1 = (i0 + i2) * 0.5;

      let floorY = floorBase;
      if (def.bounce > 0) {
        // refine the floor at the predicted first landing spot so chunks settle on slopes
        const g = Math.max(def.gravity * 9.81, 0.5);
        const h = Math.max(py - floorBase, 0);
        const tl = (vy + Math.sqrt(vy * vy + 2 * g * h)) / g;
        floorY = this.groundHeight(px + vx * tl, pz + vz * tl);
        if (py < floorY) py = floorY;
      }

      d[o] = px; d[o + 1] = py; d[o + 2] = pz; d[o + 3] = spawn;
      d[o + 4] = vx; d[o + 5] = vy; d[o + 6] = vz; d[o + 7] = life;
      d[o + 8] = size; d[o + 9] = size * def.sizeEnd; d[o + 10] = def.rotMin + Math.random() * (def.rotMax - def.rotMin); d[o + 11] = spin;
      d[o + 12] = def.r0 * i0; d[o + 13] = def.g0 * i0; d[o + 14] = def.b0 * i0; d[o + 15] = def.opaque0;
      d[o + 16] = def.r1 * i1; d[o + 17] = def.g1 * i1; d[o + 18] = def.b1 * i1; d[o + 19] = def.opaque1;
      d[o + 20] = def.r2 * i2; d[o + 21] = def.g2 * i2; d[o + 22] = def.b2 * i2; d[o + 23] = def.alpha;
      d[o + 24] = def.drag; d[o + 25] = def.gravity; d[o + 26] = def.stretch; d[o + 27] = def.turb * s;
      d[o + 28] = def.shape; d[o + 29] = Math.random(); d[o + 30] = def.fadeIn; d[o + 31] = def.fadeOut;
      d[o + 32] = floorY; d[o + 33] = def.bounce; d[o + 34] = def.turbFreq; d[o + 35] = def.colorMidAt;
      d[o + 36] = def.lit; d[o + 37] = def.orient; d[o + 38] = def.sizeCurve; d[o + 39] = def.wind;

      const end = spawn + life;
      if (end > maxEnd) maxEnd = end;
    }

    this.lastDeath = maxEnd;
    this.spawned += count;
    const used = Math.min(cap, Math.max(this.highWater, start + count));
    this.highWater = used;
    if (this.dirtyCount === 0) { this.dirtyFrom = start; this.dirtyCount = count; } else { this.dirtyCount = Math.min(cap, this.dirtyCount + count); }
  }
}
