// Water: the sea out to the horizon, the lake, terrace pools, ponds, hot springs,
// the fen and the rivers, all drawn by one shader.
//
// Depth comes from the shared height map (no screen-space depth copy, so nothing
// here costs an extra pass): shallow water is clear and pale over the painted bed,
// deep water takes the body's own colour. The swell is a handful of sines; its
// facets are evaluated per pixel on a triangular lattice fixed to the world, so
// they hold still while the camera-following sea mesh slides beneath them.
//
// Every body follows `FluidBody.offset` through the shared `uBodyOffset` array.

import * as THREE from 'three';
import type { Quality } from '../../core/settings';
import {
  GLSL_STYLIZED, GLSL_SUN_SHADOW_PARS_FRAGMENT, GLSL_SUN_SHADOW_PARS_VERTEX, litShaderMaterial,
} from '../../render/materials';
import { QUALITY } from '../../render/renderer';
import { RENDER_ORDER } from '../../render/shared';
import { FLUID_LAKE, FLUID_SEA, FluidKind, Region, Surface, type WorldData } from '../api';
import { BODY_MAX, GLSL_WORLD_TEXTURES, type WorldTextures } from './heightmap';
import { GLSL_WORLD_SHADOW } from './lighting';

// ---------------------------------------------------------------------------
// Styles: how each kind of water is painted.
// ---------------------------------------------------------------------------

interface WaterStyle {
  /** Colour over a bright shallow bed / colour of deep water (sRGB hex). */
  shallow: number;
  deep: number;
  /** How quickly the water closes over the bed, per metre of depth. */
  density: number;
  /** Swell amplitude in metres. */
  wave: number;
  /** Shoreline foam, 0–1. */
  foam: number;
  /** Self-lit milkiness (hot springs), 0–1. */
  glow: number;
}

const STYLE_SEA = 0, STYLE_LAKE = 1, STYLE_RIVER = 2, STYLE_POOL = 3, STYLE_SPRING = 4, STYLE_FEN = 5, STYLE_POND = 6;
const STYLES: readonly WaterStyle[] = [
  { shallow: 0x6fd0c0, deep: 0x0f3f6c, density: 0.3, wave: 0.2, foam: 1, glow: 0 },
  { shallow: 0x62b8ac, deep: 0x123c56, density: 0.5, wave: 0.045, foam: 0.3, glow: 0 },
  { shallow: 0x9fdccf, deep: 0x2f8798, density: 0.75, wave: 0.02, foam: 0.5, glow: 0 },
  { shallow: 0xa9ecdd, deep: 0x35b3b6, density: 1.5, wave: 0.012, foam: 0.4, glow: 0.05 },
  { shallow: 0x74e3cd, deep: 0x109a92, density: 2.4, wave: 0.01, foam: 0.3, glow: 0.3 },
  { shallow: 0x8f9c62, deep: 0x38492f, density: 1.6, wave: 0.008, foam: 0.05, glow: 0 },
  { shallow: 0x7cc4bd, deep: 0x1c4c68, density: 0.6, wave: 0.02, foam: 0.25, glow: 0 },
];
const STYLE_MAX = 8;
/** How quickly the view closes in under water, per metre, by style. The sea is clear, the Fen is soup. */
const MURK: readonly number[] = [0.04, 0.06, 0.075, 0.07, 0.13, 0.2, 0.075];
const _deep = new THREE.Color();

// ---------------------------------------------------------------------------
// Shader
// ---------------------------------------------------------------------------

const GLSL_WAVES = /* glsl */ `
float waveH(vec2 p, float t) {
  return sin(dot(p, vec2(0.21, 0.12)) + t * 0.9) * 0.5
       + sin(dot(p, vec2(-0.13, 0.31)) + t * 1.25) * 0.3
       + sin(dot(p, vec2(0.47, -0.38)) + t * 1.9) * 0.14
       + sin(dot(p, vec2(-0.9, 0.55)) - t * 2.6) * 0.06;
}
`;

const VERT = /* glsl */ `
${GLSL_SUN_SHADOW_PARS_VERTEX}
uniform float uTime;
uniform vec3 uCamPos;
uniform sampler2D uHeightMap;
uniform float uInvWorld;
uniform float uBodyOffset[${BODY_MAX}];
uniform vec3 uShallow[${STYLE_MAX}];
uniform vec3 uDeep[${STYLE_MAX}];
uniform vec4 uStyle[${STYLE_MAX}];
#ifdef SEA
uniform float uSeaBody;
#else
attribute float aBody;
attribute float aStyle;
attribute vec2 aFlow;
attribute vec2 aEdge;
#endif
varying vec3 vWorldPos;
varying vec3 vShallow;
varying vec3 vDeep;
varying vec4 vStyle;
varying vec4 vFlowEdge;
varying float vLevel;
${GLSL_WAVES}
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  #ifdef SEA
    int style = 0;
    wp.y += uBodyOffset[int(uSeaBody + 0.5)];
    vFlowEdge = vec4(0.0, 0.0, 1.0, 0.0);
  #else
    int style = int(aStyle + 0.5);
    wp.y += uBodyOffset[int(aBody + 0.5)];
    vFlowEdge = vec4(aFlow, aEdge);
  #endif
  vShallow = uShallow[style];
  vDeep = uDeep[style];
  vStyle = uStyle[style];
  vLevel = wp.y;
  #ifdef WAVES
    float depth = wp.y - texture2D(uHeightMap, wp.xz * uInvWorld + 0.5).r;
    float amp = vStyle.y * smoothstep(0.1, 3.0, depth) * (1.0 - smoothstep(45.0, 170.0, distance(wp.xz, uCamPos.xz)));
    wp.y += waveH(wp.xz, uTime) * amp;
  #endif
  vWorldPos = wp.xyz;
  sunShadowVertex(wp.xyz, vec3(0.0, 1.0, 0.0));
  gl_Position = projectionMatrix * viewMatrix * wp;
  #ifdef SEA
    // The sea reaches past the far plane; pin it just inside so the horizon is never clipped.
    gl_Position.z = min(gl_Position.z, gl_Position.w * 0.99995);
  #endif
}
`;

const FRAG = /* glsl */ `
${GLSL_STYLIZED}
${GLSL_SUN_SHADOW_PARS_FRAGMENT}
${GLSL_WORLD_SHADOW}
${GLSL_WORLD_TEXTURES}
${GLSL_WAVES}
uniform float uInvSize;
varying vec3 vWorldPos;
varying vec3 vShallow;
varying vec3 vDeep;
varying vec4 vStyle;
varying vec4 vFlowEdge;
varying float vLevel;

#ifdef WAVES
// Normal of the facet of a world-fixed triangular lattice that contains p.
vec3 facetNormal(vec2 p, float t, float amp, float cell) {
  vec2 s = vec2(p.x - p.y * 0.57735, p.y * 1.1547) / cell;
  vec2 i = floor(s);
  vec2 f = s - i;
  float flip = step(1.0, f.x + f.y);
  vec2 sa = i + vec2(flip);
  vec2 sb = i + vec2(1.0, 0.0);
  vec2 sc = i + vec2(0.0, 1.0);
  vec2 pa = vec2(sa.x + sa.y * 0.5, sa.y * 0.866025) * cell;
  vec2 pb = vec2(sb.x + sb.y * 0.5, sb.y * 0.866025) * cell;
  vec2 pc = vec2(sc.x + sc.y * 0.5, sc.y * 0.866025) * cell;
  vec3 a = vec3(pa.x, waveH(pa, t) * amp, pa.y);
  vec3 b = vec3(pb.x, waveH(pb, t) * amp, pb.y);
  vec3 c = vec3(pc.x, waveH(pc, t) * amp, pc.y);
  vec3 n = cross(b - a, c - a);
  return normalize(n * sign(n.y));
}
#endif

void main() {
  vec3 wp = vWorldPos;
  vec2 uv = worldUv(wp.xz);
  #ifdef SEA
    // Inside the island, basins that lie below sea level but do not connect to it stay dry.
    vec2 q = abs(wp.xz) * uInvSize;
    if (max(q.x, q.y) < 0.5 && texture2D(uWaterMap, uv).b < 0.5) discard;
  #endif
  float depth = vLevel - texture2D(uHeightMap, uv).r;
  vec3 toCam = uCamPos - wp;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 1e-4);
  float edgeAlpha = vFlowEdge.z * smoothstep(0.0, 0.07, depth);
  if (edgeAlpha < 0.003) discard;

  // ---- ripples carried by the current (or, on still water, crept along by the wind) ----
  vec2 flow = vFlowEdge.xy;
  float speed = length(flow);
  vec2 drift = flow + uWind.xy * (0.1 + 0.16 * uWind.z);
  float ph = uTime * 0.4;
  float p0 = fract(ph), p1 = fract(ph + 0.5);
  vec4 r0 = texture2D(uNoise, wp.xz * 0.085 - drift * ((p0 - 0.5) * 0.21));
  vec4 r1 = texture2D(uNoise, wp.xz * 0.085 - drift * ((p1 - 0.5) * 0.21) + 0.43);
  vec4 rip = mix(r0, r1, abs(1.0 - 2.0 * p0));
  vec4 fine = texture2D(uNoise, wp.xz * 0.31 - drift * ((p0 - 0.5) * 0.7) + rip.rg * 0.08);

  // ---- normal ----
  vec3 N = vec3(0.0, 1.0, 0.0);
  float calm = smoothstep(0.1, 2.5, depth);
  #ifdef WAVES
    float nearF = 1.0 - smoothstep(40.0, 300.0, dist);
    float amp = vStyle.y * calm;
    vec3 fa = facetNormal(wp.xz, uTime, amp, 2.6);
    N.xz += fa.xz * (3.2 * (0.25 + 0.75 * nearF));
  #endif
  // Broad, slow undulation that survives into the distance (the mips flatten it at the horizon).
  vec2 far2 = texture2D(uNoise, wp.xz * 0.011 + uTime * vec2(0.0031, 0.0017)).rg
            + texture2D(uNoise, wp.xz * 0.037 - uTime * vec2(0.0043, 0.0071)).gb - 1.0;
  N.xz += far2 * (0.035 + vStyle.y * 0.5) * calm;
  N.xz += (rip.rg - 0.5) * (0.035 + 0.3 * min(speed, 3.0) / 3.0 + 0.25 * uRain) + (fine.rg - 0.5) * (0.05 * min(speed, 2.0) + 0.3 * uRain);
  N = normalize(N);

  // ---- body colour by depth ----
  float tDepth = 1.0 - exp(-max(depth, 0.0) * vStyle.x);
  vec3 body = mix(vShallow, vDeep, tDepth);
  float alpha = mix(0.3, 0.97, 1.0 - exp(-max(depth, 0.0) * vStyle.x * 2.4));
  // Shadows lie lightly on water: most of what you see is the sky and the depths.
  float shadow = mix(1.0, worldSunShadow(wp, 2.0), 0.42);
  // Water is lit from within by scattered light, not like a painted floor: keep it well under the sun's full strength.
  vec3 col = stylizedLightRim(body, normalize(vec3(N.x * 0.5, 1.0, N.z * 0.5)), V, wp, shadow, 0.0) * mix(0.85, 0.55, tDepth);
  col += body * vStyle.w * (0.35 + 0.65 * uDayFactor);

  float under = step(uCamPos.y, wp.y);
  if (under < 0.5) {
    // ---- mirror of the sky, and the sun's glitter ----
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float fres = 0.025 + 0.975 * pow(1.0 - ndv, 5.0);
    vec3 R = reflect(-V, N);
    R = normalize(vec3(R.x, abs(R.y) + 0.015, R.z));
    vec3 sky = skyColor(R);
    // Clouds drifting across the mirror.
    float cl = cloudFieldLow((wp.xz + R.xz * ((CLOUD_ALTITUDE - wp.y) / max(R.y, 0.12))) * CLOUD_UV_SCALE + uCloudOffset);
    float cloud = smoothstep(uCloudThreshold, uCloudThreshold + 0.14, cl) * smoothstep(0.02, 0.2, R.y);
    sky = mix(sky, uAmbient * 0.75 + uSunColor * 0.42 + uHorizon * 0.2, cloud * 0.7);
    col = mix(col, sky, fres);
    alpha = max(alpha, fres);
    float sd = max(dot(R, uSunDir), 0.0);
    float glint = smoothstep(0.988, 0.9975, sd) * 2.4 + pow(sd, 40.0) * 0.16;
    col += uSunColor * (glint * shadow * cloudShadow(wp) * (0.35 + 0.65 * calm));
    alpha = max(alpha, clamp(glint, 0.0, 1.0));
  } else {
    // Seen from beneath. Looking steeply up, the world above shows through a round window,
    // bright and bent by the ripples; outside it the surface is a mirror of the depths.
    float bend = (rip.r - 0.5) * 0.16 + (fine.g - 0.5) * 0.06 + N.x * 0.25;
    float window = smoothstep(0.6, 0.76, -V.y + bend);
    vec3 above = uAmbient * 1.4 + uSunColor * 0.5;
    vec3 tint = mix(vShallow, vDeep, 0.35);
    vec3 mirror = mix(vShallow, vDeep, 0.8) * (uAmbient * 1.2 + uSunColor * 0.2) * (0.75 + 0.5 * rip.g);
    // Ripples gather the light into a moving net of bright seams, and the sun is a dazzle through them.
    float cA = texture2D(uNoise, wp.xz * 0.09 + uTime * vec2(0.021, 0.013)).a;
    float cB = texture2D(uNoise, wp.xz * 0.12 - uTime * vec2(0.016, 0.024) + 0.37).a;
    float seam = 1.0 - smoothstep(0.0, 0.2, abs(cA - cB));
    seam *= seam * 0.6;
    float sunward = max(dot(normalize(vec3(-V.x * 1.33, -V.y, -V.z * 1.33)), uSunDir), 0.0);
    vec3 lit = tint * above * (0.8 + 0.9 * clamp(seam, 0.0, 1.0)) + uSunColor * (pow(sunward, 24.0) * 1.6 * shadow);
    col = mix(mirror, lit, window);
    alpha = mix(0.985, 0.78, window);
  }

  // ---- foam ----
  float foam = 0.0;
  // Lapping lines along the shore, breaking into lace.
  float shore = 1.0 - smoothstep(0.0, 0.75, depth);
  float lap = sin(depth * 10.0 - uTime * 1.25 + rip.b * 5.5);
  foam += vStyle.z * shore * smoothstep(0.35, 0.6, lap) * smoothstep(0.3, 0.5, rip.a + fine.r * 0.3);
  foam += vStyle.z * (1.0 - smoothstep(0.03, 0.14, depth + (fine.g - 0.5) * 0.12));
  #ifdef SEA
    // The wash of each swell running up the shallows.
    float wash = sin(depth * 2.4 + uTime * 0.85 + rip.g * 2.6);
    foam += (1.0 - smoothstep(0.5, 1.9, depth)) * smoothstep(0.55, 0.8, wash) * smoothstep(0.34, 0.46, rip.a * 0.75 + fine.b * 0.25) * 0.85;
    // Whitecaps when the wind gets up.
    foam += smoothstep(0.75, 1.5, uWind.z) * smoothstep(0.66, 0.74, rip.r + fine.r * 0.12) * calm * 0.8;
  #endif
  // White water where a river runs steep.
  foam += vFlowEdge.w * smoothstep(0.42, 0.6, rip.a * 0.6 + fine.r * 0.5 + vFlowEdge.w * 0.25);
  // Rain pocks.
  foam += uRain * smoothstep(0.78, 0.86, fine.a + rip.r * 0.2) * 0.5;
  foam = clamp(foam, 0.0, 1.0) * (1.0 - under);
  if (foam > 0.002) {
    vec3 foamCol = stylizedLightRim(vec3(0.93, 0.96, 0.95), vec3(0.0, 1.0, 0.0), V, wp, shadow, 0.0);
    col = mix(col, foamCol, foam);
    alpha = max(alpha, foam * 0.95);
  }

  gl_FragColor = vec4(applyFog(col, wp), alpha * edgeAlpha);
}
`;

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/** Camera-centred disc with rings growing geometrically out to the horizon. */
function buildSeaGeometry(rings: number, segments: number, radius: number): THREE.BufferGeometry {
  const growth = 1.125;
  const scale = radius / (Math.pow(growth, rings) - 1);
  const pos = new Float32Array((rings * segments + 1) * 3);
  let o = 3; // vertex 0 is the centre
  for (let r = 1; r <= rings; r++) {
    const rad = scale * (Math.pow(growth, r) - 1);
    for (let s = 0; s < segments; s++) {
      // Stagger alternate rings so the triangles are closer to equilateral.
      const a = ((s + (r & 1) * 0.5) / segments) * Math.PI * 2;
      pos[o++] = Math.cos(a) * rad;
      pos[o++] = 0;
      pos[o++] = Math.sin(a) * rad;
    }
  }
  const idx: number[] = [];
  for (let s = 0; s < segments; s++) idx.push(0, 1 + ((s + 1) % segments), 1 + s);
  for (let r = 1; r < rings; r++) {
    const a0 = 1 + (r - 1) * segments, b0 = a0 + segments;
    for (let s = 0; s < segments; s++) {
      const s1 = (s + 1) % segments;
      const a = a0 + s, b = a0 + s1, c = b0 + s, d = b0 + s1;
      if ((r & 1) === 0) idx.push(a, b, c, b, d, c);
      else idx.push(a, d, c, a, b, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

interface BodyStats { count: number; murky: number; region: Uint32Array }

/** Decide how each inland body is painted, from the data alone. */
function chooseStyles(world: WorldData, homeRegion: Uint8Array): Uint8Array {
  const bodies = world.fluidBodies;
  const stats: BodyStats[] = [];
  for (let b = 0; b <= bodies.length; b++) stats.push({ count: 0, murky: 0, region: new Uint32Array(16) });
  const n = world.res * world.res;
  for (let i = 0; i < n; i++) {
    const id = world.fluidBody[i];
    if (id <= 0 || id > bodies.length) continue;
    const st = stats[id];
    st.count++;
    const s = world.surface[i];
    if (s === Surface.Mud || s === Surface.Reeds) st.murky++;
    st.region[homeRegion[i] & 15]++;
  }
  const styles = new Uint8Array(bodies.length + 1);
  for (const body of bodies) {
    const st = stats[body.id];
    let style = STYLE_POND;
    if (body.id === FLUID_SEA) style = STYLE_SEA;
    else if (body.kind === FluidKind.Spring) style = STYLE_SPRING;
    else if (!body.flat) style = STYLE_RIVER;
    else if (body.id === FLUID_LAKE) style = STYLE_LAKE;
    else if (st.count > 0 && st.murky / st.count > 0.4) style = STYLE_FEN;
    else if (st.region[Region.Terraces] * 2 > st.count) style = STYLE_POOL;
    styles[body.id] = style;
  }
  return styles;
}

/**
 * One mesh for a set of fluid bodies: the grid cells that touch each body, at the body's level.
 * Attributes: position, aBody (id), aStyle, aFlow (m/s, running water only), aEdge (x: opacity
 * toward the body's rim, y: steepness of the surface).
 */
export function buildFluidGeometry(world: WorldData, styles: Uint8Array, wanted: (id: number) => boolean): THREE.BufferGeometry | null {
  const res = world.res, cell = world.cell, half = world.size / 2;
  const n = res * res;
  const bodies = world.fluidBodies;
  const B = world.fluidBody, L = world.fluidLevel, H = world.heights;
  const isInland = (id: number): boolean => id > 0 && id <= bodies.length && id < BODY_MAX && wanted(id);
  const isFluid = (id: number): boolean => id > 0 && id <= bodies.length;

  // Flow field for running water: downhill along the surface, faster where it is steeper.
  const flowX = new Float32Array(n), flowZ = new Float32Array(n), rapid = new Float32Array(n);
  for (let iz = 0; iz < res; iz++) {
    for (let ix = 0; ix < res; ix++) {
      const i = iz * res + ix;
      const id = B[i];
      if (!isInland(id) || bodies[id - 1].flat) continue;
      const body = bodies[id - 1];
      const l = L[i];
      const xm = ix > 0 && B[i - 1] === id ? L[i - 1] : l, xp = ix < res - 1 && B[i + 1] === id ? L[i + 1] : l;
      const zm = iz > 0 && B[i - res] === id ? L[i - res] : l, zp = iz < res - 1 && B[i + res] === id ? L[i + res] : l;
      const gx = (xp - xm) / (2 * cell), gz = (zp - zm) / (2 * cell);
      const g = Math.hypot(gx, gz);
      const speed = Math.min(5, 1.1 + g * 16);
      // Blend the body's general heading with the local fall line.
      let fx = body.flowX * 0.35 - (g > 1e-5 ? gx / g : 0) * Math.min(1, g * 30);
      let fz = body.flowZ * 0.35 - (g > 1e-5 ? gz / g : 0) * Math.min(1, g * 30);
      const fl = Math.hypot(fx, fz) || 1;
      fx /= fl; fz /= fl;
      flowX[i] = fx * speed;
      flowZ[i] = fz * speed;
      rapid[i] = Math.min(1, Math.max(0, (g - 0.05) / 0.2));
    }
  }
  // Smooth the field a little so the current reads as one stream.
  const tx = new Float32Array(n), tz = new Float32Array(n), tr = new Float32Array(n);
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < n; i++) {
      const id = B[i];
      if (!isInland(id) || bodies[id - 1].flat) continue;
      let sx = flowX[i] * 2, sz = flowZ[i] * 2, sr = rapid[i] * 2, w = 2;
      const ix = i % res;
      if (ix > 0 && B[i - 1] === id) { sx += flowX[i - 1]; sz += flowZ[i - 1]; sr += rapid[i - 1]; w++; }
      if (ix < res - 1 && B[i + 1] === id) { sx += flowX[i + 1]; sz += flowZ[i + 1]; sr += rapid[i + 1]; w++; }
      if (i >= res && B[i - res] === id) { sx += flowX[i - res]; sz += flowZ[i - res]; sr += rapid[i - res]; w++; }
      if (i < n - res && B[i + res] === id) { sx += flowX[i + res]; sz += flowZ[i + res]; sr += rapid[i + res]; w++; }
      tx[i] = sx / w; tz[i] = sz / w; tr[i] = sr / w;
    }
    flowX.set(tx); flowZ.set(tz); rapid.set(tr);
  }

  // Vertices are shared per (body, sample). Samples outside the body borrow level and
  // flow from the body's samples around them.
  const vertexOf = new Map<number, number>();
  const pos: number[] = [], aBody: number[] = [], aStyle: number[] = [], aFlow: number[] = [], aEdge: number[] = [];
  const acc: number[] = []; // per vertex: level sum, flow x, flow z, rapid, weight (borrowed vertices only)
  const idx: number[] = [];
  const corner = [0, 0, 0, 0];
  const ids = [0, 0, 0, 0];
  const vertex = (id: number, i: number): number => {
    const key = id * n + i;
    let v = vertexOf.get(key);
    if (v !== undefined) return v;
    v = pos.length / 3;
    vertexOf.set(key, v);
    const own = B[i] === id;
    pos.push(-half + (i % res) * cell, own ? L[i] : 0, -half + Math.floor(i / res) * cell);
    aBody.push(id);
    aStyle.push(styles[id]);
    aFlow.push(own ? flowX[i] : 0, own ? flowZ[i] : 0);
    aEdge.push(own ? 1 : -1, own ? rapid[i] : 0);
    acc.push(0, 0, 0, 0, 0);
    return v;
  };
  for (let iz = 0; iz < res - 1; iz++) {
    for (let ix = 0; ix < res - 1; ix++) {
      const i00 = iz * res + ix;
      corner[0] = i00; corner[1] = i00 + 1; corner[2] = i00 + res; corner[3] = i00 + res + 1;
      let any = false;
      for (let k = 0; k < 4; k++) { ids[k] = B[corner[k]]; if (isInland(ids[k])) any = true; }
      if (!any) continue;
      for (let k = 0; k < 4; k++) {
        const id = ids[k];
        if (!isInland(id)) continue;
        let seen = false;
        for (let j = 0; j < k; j++) if (ids[j] === id) seen = true;
        if (seen) continue;
        // Mean of this body's corners in the cell, lent to the corners outside it.
        let lv = 0, fx = 0, fz = 0, rp = 0, w = 0;
        for (let j = 0; j < 4; j++) {
          if (ids[j] !== id) continue;
          const c = corner[j];
          lv += L[c]; fx += flowX[c]; fz += flowZ[c]; rp += rapid[c]; w++;
        }
        // Where running water plunges over a declared fall, the falling sheet takes over from the surface.
        if (!bodies[id - 1].flat) {
          let lo = Infinity, hi = -Infinity;
          for (let j = 0; j < 4; j++) {
            if (ids[j] !== id) continue;
            const l = L[corner[j]];
            if (l < lo) lo = l;
            if (l > hi) hi = l;
          }
          if (hi - lo > cell * 0.8) {
            const cx = -half + (ix + 0.5) * cell, cz = -half + (iz + 0.5) * cell;
            let atFall = false;
            for (const f of world.waterfalls) {
              if (Math.hypot(cx - f.x, cz - f.z) < f.width * 0.5 + 7) { atFall = true; break; }
            }
            if (atFall) continue;
          }
        }
        const v0 = vertex(id, corner[0]), v1 = vertex(id, corner[1]), v2 = vertex(id, corner[2]), v3 = vertex(id, corner[3]);
        const vs = [v0, v1, v2, v3];
        for (let j = 0; j < 4; j++) {
          if (ids[j] === id) continue;
          const a = vs[j] * 5;
          acc[a] += lv; acc[a + 1] += fx; acc[a + 2] += fz; acc[a + 3] += rp; acc[a + 4] += w;
        }
        if (((ix + iz) & 1) === 0) idx.push(v0, v2, v1, v1, v2, v3);
        else idx.push(v0, v2, v3, v0, v3, v1);
      }
    }
  }
  const count = pos.length / 3;
  if (count === 0) return null;
  for (const [key, v] of vertexOf) {
    if (aEdge[v * 2] > 0) continue;
    const i = key % n;
    const w = acc[v * 5 + 4] || 1;
    const level = acc[v * 5] / w;
    pos[v * 3 + 1] = level;
    aFlow[v * 2] = acc[v * 5 + 1] / w;
    aFlow[v * 2 + 1] = acc[v * 5 + 2] / w;
    aEdge[v * 2 + 1] = acc[v * 5 + 3] / w;
    // Fade out where another body takes over, or where the ground falls away below the
    // surface (the lip of a fall); a bank that rises above the water simply hides it.
    const other = B[i];
    aEdge[v * 2] = isFluid(other) || H[i] < level - 0.3 ? 0 : 1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aBody', new THREE.Float32BufferAttribute(aBody, 1));
  g.setAttribute('aStyle', new THREE.Float32BufferAttribute(aStyle, 1));
  g.setAttribute('aFlow', new THREE.Float32BufferAttribute(aFlow, 2));
  g.setAttribute('aEdge', new THREE.Float32BufferAttribute(aEdge, 2));
  g.setIndex(idx);
  g.computeBoundingBox();
  g.boundingBox!.min.y -= 16;
  g.boundingBox!.max.y += 4;
  g.boundingSphere = g.boundingBox!.getBoundingSphere(new THREE.Sphere());
  return g;
}

// ---------------------------------------------------------------------------
// Water
// ---------------------------------------------------------------------------

export class Water {
  readonly group = new THREE.Group();
  private readonly sea: THREE.Mesh;
  private readonly inland: THREE.Mesh | null = null;
  private readonly seaMaterial: THREE.ShaderMaterial;
  private readonly inlandMaterial: THREE.ShaderMaterial;
  private readonly camPos = new THREE.Vector3();
  private readonly styles: Uint8Array;

  constructor(world: WorldData, tex: WorldTextures, bodyOffsets: { value: Float32Array }, quality: Quality) {
    this.group.name = 'Water';
    this.styles = chooseStyles(world, tex.homeRegion);
    const shallow: THREE.Color[] = [], deep: THREE.Color[] = [], style: THREE.Vector4[] = [];
    for (let i = 0; i < STYLE_MAX; i++) {
      const s = STYLES[Math.min(i, STYLES.length - 1)];
      shallow.push(new THREE.Color(s.shallow));
      deep.push(new THREE.Color(s.deep));
      style.push(new THREE.Vector4(s.density, s.wave, s.foam, s.glow));
    }
    const uniforms = (): Record<string, THREE.IUniform> => ({
      uWaterMap: { value: tex.water },
      uAlbedoMap: { value: tex.albedo },
      uCliffMap: { value: tex.cliff },
      uSurfMap: { value: tex.surf },
      uNormalMap: { value: tex.normal },
      uBodyOffset: bodyOffsets,
      uShallow: { value: shallow },
      uDeep: { value: deep },
      uStyle: { value: style },
      uInvSize: { value: 1 / world.size },
      uSeaBody: { value: FLUID_SEA },
    });
    const make = (name: string, sea: boolean): THREE.ShaderMaterial => {
      const m = litShaderMaterial({
        name,
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: uniforms(),
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      if (sea) m.defines.SEA = '';
      return m;
    };
    this.seaMaterial = make('Sea', true);
    this.inlandMaterial = make('InlandWater', false);

    // Sea level before the tide: the level the generator gave its sea samples.
    let seaLevel = 0;
    for (let i = 0; i < world.fluidBody.length; i++) {
      if (world.fluidBody[i] === FLUID_SEA) { seaLevel = world.fluidLevel[i]; break; }
    }
    this.sea = new THREE.Mesh(buildSeaGeometry(72, 96, 5200), this.seaMaterial);
    this.sea.name = 'Sea';
    this.sea.position.y = seaLevel;
    this.sea.frustumCulled = false;
    this.sea.renderOrder = RENDER_ORDER.water;
    this.sea.receiveShadow = true;
    this.group.add(this.sea);

    const bodies = world.fluidBodies;
    const geometry = buildFluidGeometry(world, this.styles, (id) => id !== FLUID_SEA && bodies[id - 1].kind !== FluidKind.Lava);
    if (geometry) {
      this.inland = new THREE.Mesh(geometry, this.inlandMaterial);
      this.inland.name = 'InlandWater';
      this.inland.matrixAutoUpdate = false;
      this.inland.renderOrder = RENDER_ORDER.water + 1;
      this.inland.receiveShadow = true;
      this.group.add(this.inland);
    }
    this.setQuality(quality);
  }

  setQuality(quality: Quality): void {
    const waves = QUALITY[quality].waterWaves;
    for (const m of [this.seaMaterial, this.inlandMaterial]) {
      const had = 'WAVES' in m.defines;
      if (waves && !had) { m.defines.WAVES = ''; m.needsUpdate = true; }
      if (!waves && had) { delete m.defines.WAVES; m.needsUpdate = true; }
    }
  }

  /**
   * What it is like inside a body of water: its colour (linear, unlit) into `out`, and
   * how fast things fade into it, per metre. Used for the view from below the surface.
   */
  murk(bodyId: number, out: THREE.Color): number {
    const style = bodyId >= 0 && bodyId < this.styles.length ? this.styles[bodyId] : STYLE_POND;
    out.setHex(STYLES[style].shallow).lerp(_deep.setHex(STYLES[style].deep), 0.55);
    return MURK[style] ?? 0.08;
  }

  update(camera: THREE.Camera): void {
    const cam = this.camPos.setFromMatrixPosition(camera.matrixWorld);
    this.sea.position.x = cam.x;
    this.sea.position.z = cam.z;
  }

  dispose(): void {
    this.sea.geometry.dispose();
    this.inland?.geometry.dispose();
    this.seaMaterial.dispose();
    this.inlandMaterial.dispose();
    this.group.removeFromParent();
  }
}
