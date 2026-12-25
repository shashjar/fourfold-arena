// Terrain: the heightfield as chunks with distance LOD and skirts, shaded entirely
// from the world textures (see heightmap.ts), so a LOD switch never changes a pixel's
// colour or normal, only the silhouette.
//
// Every chunk owns one vertex buffer (its full-resolution grid plus a skirt ring) and
// shares one index buffer that holds every LOD back to back; choosing a LOD is a
// change of draw range. Chunks are ordinary meshes, so three.js frustum-culls them
// and draws them into the sun's shadow map.

import * as THREE from 'three';
import type { Quality } from '../../core/settings';
import {
  GLSL_STYLIZED, GLSL_SUN_SHADOW_PARS_FRAGMENT, GLSL_SUN_SHADOW_PARS_VERTEX, litShaderMaterial,
} from '../../render/materials';
import type { WorldData } from '../api';
import { DRUMHEAD } from '../gen/layout';
import { GLSL_WORLD_TEXTURES, type WorldTextures } from './heightmap';
import { GLSL_WORLD_LIGHTS, GLSL_WORLD_SHADOW } from './lighting';

/** Camera distance (metres, to the chunk's box) below which each LOD is used; beyond the last, the coarsest. */
const LOD_DISTANCE: Record<Quality, readonly number[]> = {
  low: [42, 130, 330],
  medium: [70, 210, 460],
  high: [95, 270, 580],
};
const SKIRT_DROP = 14;

const VERT = /* glsl */ `
${GLSL_SUN_SHADOW_PARS_VERTEX}
uniform sampler2D uNormalMap;
uniform float uInvWorld;
uniform vec3 uSunDir;
varying vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  // Offset the shadow lookup along the true surface normal: steep ground would otherwise shadow
  // itself in stipples. The more the light grazes the slope, the further the lookup has to stand off.
  vec2 n = texture2D(uNormalMap, wp.xz * uInvWorld + 0.5).rg;
  vec3 N = vec3(n.x, sqrt(max(1.0 - dot(n, n), 0.0)), n.y);
  float graze = 1.0 - clamp(dot(N, uSunDir), 0.0, 1.0);
  sunShadowVertex(wp.xyz, N * (2.5 + 9.0 * graze * graze));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/**
 * GLSL shared by the terrain and the grass so blades match the ground they stand on:
 * `groundTone(albedo, grass, nA, nB)` lays the broad washes and small dabs of paint.
 * nA / nB are the shared noise at the two terrain scales (see TERRAIN_NOISE_A / _B).
 */
export const TERRAIN_NOISE_A = 0.021;
export const TERRAIN_NOISE_B = 0.17;
export const GLSL_GROUND_TONE = /* glsl */ `
vec3 groundTone(vec3 albedo, float grass, vec4 nA, vec4 nB) {
  // Two flat washes with a ragged edge, then smaller dabs on top: gouache, not gradient.
  float wash = smoothstep(0.44, 0.56, nA.r + (nB.g - 0.5) * 0.18);
  float dab = smoothstep(0.52, 0.6, nB.r);
  albedo *= mix(0.9, 1.07, wash) * mix(0.965, 1.045, dab);
  // Grass: sunlit yellow patches and cool, darker clumps.
  float warm = smoothstep(0.56, 0.68, nA.b + (nB.b - 0.5) * 0.25);
  float cool = smoothstep(0.6, 0.7, nA.g * 0.6 + nB.g * 0.4);
  albedo = mix(albedo, albedo * vec3(1.16, 1.07, 0.74), grass * warm * 0.55);
  albedo = mix(albedo, albedo * vec3(0.8, 0.93, 0.95), grass * cool * 0.5);
  return albedo;
}
`;

const FRAG = /* glsl */ `
${GLSL_STYLIZED}
${GLSL_SUN_SHADOW_PARS_FRAGMENT}
${GLSL_WORLD_TEXTURES}
${GLSL_WORLD_LIGHTS}
${GLSL_WORLD_SHADOW}
${GLSL_GROUND_TONE}
uniform float uInvSize;
uniform float uFacet;
uniform float uSeaBody;
uniform float uHighTide;
uniform vec4 uDrum;         // the Drumhead mesa: centre x, z, radius, top height
varying vec3 vWorldPos;

// Hexagonal cells of unit width: x = distance to the nearest cell edge (0 on the edge,
// 0.5 at the centre), y = a random number per cell.
vec2 hexCell(vec2 p) {
  const vec2 s = vec2(1.0, 1.7320508);
  vec4 c = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
  vec4 h = vec4(p - c.xy * s, p - (c.zw + 0.5) * s);
  vec4 r = dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, c.xy) : vec4(h.zw, c.zw + 0.5);
  vec2 q = abs(r.xy);
  return vec2(0.5 - max(dot(q, s * 0.5), q.x), fract(sin(dot(r.zw, vec2(127.1, 311.7))) * 43758.5453));
}

void main() {
  vec3 wp = vWorldPos;
  vec2 uv = worldUv(wp.xz);
  vec3 toCam = uCamPos - wp;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 1e-4);

  vec4 nA = texture2D(uNoise, wp.xz * ${TERRAIN_NOISE_A.toFixed(4)});
  vec4 nB = texture2D(uNoise, wp.xz * ${TERRAIN_NOISE_B.toFixed(4)} + nA.gb * 0.2);

  // Brush jitter: nudge the lookups so borders between surfaces are ragged strokes.
  vec2 jit = ((nA.gb - 0.5) * 3.4 + (nB.rg - 0.5) * 1.5) * uInvWorld;
  vec4 alb = texture2D(uAlbedoMap, uv + jit);
  vec4 surf = texture2D(uSurfMap, uv + jit);
  vec4 clf = texture2D(uCliffMap, uv + jit * 0.5);
  vec3 Ns = terrainNormal(uv);

  vec3 albedo = groundTone(alb.rgb, surf.r, nA, nB);
  // Up close: small dabs of the brush, and on hard dark rock the crazing of cooled stone.
  float nearK = 1.0 - smoothstep(14.0, 46.0, dist);
  vec4 nC = texture2D(uNoise, wp.xz * 0.83 + nB.rg * 0.15);
  albedo *= 1.0 + nearK * (smoothstep(0.42, 0.58, nC.r) * 0.1 - 0.05) * (1.0 - surf.r * 0.6);
  float hard = smoothstep(0.04, 0.12, surf.b) * (1.0 - smoothstep(0.3, 0.45, surf.b));
  albedo *= 1.0 - hard * (0.26 * smoothstep(0.5, 0.72, nB.a) - 0.1 * smoothstep(0.55, 0.7, nA.g));

  // ---- cliffs: rock with painted strata, wherever the ground is steep ----
  float slope = 1.0 - Ns.y;
  float cliff = smoothstep(0.24, 0.4, slope + (nB.r - 0.5) * 0.2 + (nA.r - 0.5) * 0.08);
  vec2 flute = vec2(0.0);
  if (cliff > 0.002) {
    float warp = nA.g * 2.2 + nB.b * 0.5;
    float b1 = sin(wp.y * 0.74 + warp * 3.0);
    float b2 = sin(wp.y * 2.1 + warp * 4.6 + 1.7);
    float strata = smoothstep(-0.15, 0.15, b1) * 0.62 + smoothstep(0.35, 0.55, b2) * 0.38;
    vec3 dark = clf.rgb * vec3(0.72, 0.6, 0.56);
    vec3 pale = clf.rgb * vec3(1.1, 1.08, 1.02);
    vec3 rock = mix(pale, dark, strata * surf.g);
    // The face itself, painted on the two vertical planes it could lie in: broad blocks
    // of two tones, cracks along the joints, and runnels where water has stained it.
    vec2 ax = abs(Ns.xz) + 1e-3;
    ax /= ax.x + ax.y;
    vec4 fc = texture2D(uNoise, wp.zy * vec2(0.083, 0.057)) * ax.x + texture2D(uNoise, wp.xy * vec2(0.083, 0.057)) * ax.y;
    vec4 rn = texture2D(uNoise, wp.zy * vec2(0.19, 0.027)) * ax.x + texture2D(uNoise, wp.xy * vec2(0.19, 0.027)) * ax.y;
    rock *= mix(0.9, 1.07, smoothstep(0.45, 0.52, fc.r));
    rock *= 1.0 - (0.1 + 0.2 * clf.a) * smoothstep(0.5, 0.6, fc.a);
    rock *= 1.0 - (0.1 + 0.16 * clf.a) * smoothstep(0.52, 0.6, rn.g);
    // Columnar rock (basalt, the Tines): the face is a rank of organ pipes, each its own
    // tone, parted by dark joints and broken across at its own heights.
    float pipes = smoothstep(0.5, 0.9, clf.a) * cliff * (1.0 - smoothstep(170.0, 420.0, dist));
    if (pipes > 0.01) {
      float alongZ = step(ax.y, ax.x);
      float u = mix(wp.x, wp.z, alongZ) * 0.58 + (nA.g - 0.5) * 0.7;
      float ci = floor(u), cf = fract(u);
      float ch = fract(sin(ci * 127.1 + alongZ * 31.7) * 43758.5453);
      float joint = smoothstep(0.7, 0.97, abs(cf - 0.5) * 2.0);
      float brk = fract(wp.y * 0.19 + ch * 9.0);
      float across = (1.0 - smoothstep(0.0, 0.035, brk)) * (1.0 - smoothstep(60.0, 150.0, dist));
      rock *= 1.0 + pipes * ((ch - 0.5) * 0.3 - 0.42 * joint - 0.3 * across + 0.1 * smoothstep(0.035, 0.12, brk) * (1.0 - smoothstep(0.12, 0.5, brk)));
      flute = (cf - 0.5) * pipes * 1.3 * vec2(1.0 - alongZ, alongZ);
    }
    // A lighter lip where the cliff breaks from the flat above it.
    rock *= 1.0 + 0.1 * smoothstep(0.55, 0.9, alb.a);
    albedo = mix(albedo, rock, cliff);
  }

  // Bare ground that is not yet a cliff still shows its bedding as faint contour lines.
  float bedK = (1.0 - surf.r) * smoothstep(0.035, 0.16, slope) * (1.0 - cliff) * (0.3 + 0.7 * surf.g);
  if (bedK > 0.004) {
    float bed = sin(wp.y * 1.9 + nA.g * 5.0 + nB.b * 1.2);
    albedo *= 1.0 - bedK * 0.16 * smoothstep(0.1, 0.4, bed);
  }

  // Cavity: hollows and the feet of cliffs sit darker, crests catch the light.
  float cav = mix(0.7, 0.58, 1.0 - surf.r);
  albedo *= mix(cav, 1.0, smoothstep(0.0, 0.5, alb.a)) * mix(1.0, 1.09, smoothstep(0.5, 1.0, alb.a));

  // ---- patterned ground, up close: jointed basalt pavement, and the cracked clay of Drumhead ----
  vec4 lampTex = texture2D(uLampMap, uv);
  float joints = 0.0;
  vec2 tilt = vec2(0.0);
  float clay = lampTex.a * (1.0 - hard);
  float patK = (1.0 - smoothstep(0.02, 0.1, slope)) * (1.0 - surf.r) * (1.0 - smoothstep(50.0, 115.0, dist)) * max(hard, clay);
  if (patK > 0.01) {
    // Warped, so no two cells are alike.
    vec2 pw = wp.xz + (nA.gb - 0.5) * 2.4 + (nB.rg - 0.5) * 0.4;
    if (hard > clay) {
      // The tops of basalt columns: six-sided setts, each a shade of its own, tipped a little.
      vec2 hc = hexCell(pw * 0.92);
      float aa = fwidth(hc.x);
      float line = (1.0 - smoothstep(0.018, 0.03 + aa * 1.5, hc.x)) * clamp(1.0 - aa * 5.0, 0.0, 1.0);
      joints = line * patK;
      albedo *= 1.0 + patK * ((hc.y - 0.5) * 0.3 + 0.05);
      albedo *= 1.0 - joints * 0.55;
      tilt = (vec2(hc.y, fract(hc.y * 7.13)) - 0.5) * (0.2 * patK);
    } else {
      // Dried clay: broad plates, curled pale at the middle, parted by fine dark cracks.
      vec2 hc = hexCell(pw * 0.5);
      float aa = fwidth(hc.x);
      float line = (1.0 - smoothstep(0.008, 0.016 + aa * 1.5, hc.x)) * clamp(1.0 - aa * 7.0, 0.0, 1.0);
      albedo *= 1.0 + patK * ((hc.y - 0.5) * 0.12 + 0.06 * smoothstep(0.05, 0.35, hc.x) - 0.02);
      albedo *= 1.0 - line * patK * 0.42;
      tilt = (vec2(hc.y, fract(hc.y * 7.13)) - 0.5) * (0.07 * patK);
    }
  }
  // The Drumhead itself: the mesa's top is a struck skin, worn in rings about its centre.
  vec2 drumD = wp.xz - uDrum.xy;
  float drumR = length(drumD) / uDrum.z;
  if (drumR < 1.1 && wp.y > uDrum.w - 1.5) {
    float rr = drumR + (nA.r - 0.5) * 0.045 + (nB.g - 0.5) * 0.012;
    float f = abs(fract(rr * 3.3 + 0.18) - 0.5);
    float band = 1.0 - smoothstep(0.035, 0.06, f);
    float groove = smoothstep(0.06, 0.075, f) * (1.0 - smoothstep(0.08, 0.105, f));
    float onTop = (1.0 - smoothstep(0.03, 0.12, slope)) * (1.0 - smoothstep(0.96, 1.04, rr));
    albedo *= 1.0 + onTop * (0.13 * band - 0.15 * groove + 0.1 * (1.0 - smoothstep(0.05, 0.11, rr)));
  }

  // ---- water's edge ----
  vec3 extra = vec3(0.0);
  vec3 wm3 = texture2D(uWaterMap, uv).rgb;
  vec2 wm = wm3.rg;
  float sunk = 0.0;
  if (wm3.b > 0.5) {
    // The strandline: wrack and shell grit left in a broken ribbon where the last high tide turned,
    // and a fainter, older one above it.
    float wn = (nA.b - 0.5) * 0.5 + (nB.g - 0.5) * 0.14;
    float wy = wp.y - uHighTide - 0.2 - wn;
    float gaps = smoothstep(0.4, 0.54, nB.a + (nA.r - 0.5) * 0.5);
    float wrack = (1.0 - smoothstep(0.0, 0.07, abs(wy))) * gaps + 0.45 * (1.0 - smoothstep(0.0, 0.045, abs(wy - 0.42 - wn * 0.6))) * (1.0 - gaps * 0.5);
    wrack *= (1.0 - cliff) * (1.0 - surf.r) * (1.0 - smoothstep(0.03, 0.12, slope)) * (1.0 - smoothstep(70.0, 150.0, dist));
    albedo = mix(albedo, vec3(0.16, 0.13, 0.08) + vec3(0.3, 0.26, 0.18) * smoothstep(0.5, 0.7, nC.g), wrack * 0.82);
  }
  if (wm.g != 0.0) {
    float id = abs(wm.g);
    float level = wm.r + uBodyOffset[int(id + 0.5)];
    float above = wp.y - level;
    if (wm.g > 0.0 || above > -0.4) {
      float edgeN = (nB.r - 0.5) * 0.35 + (nA.g - 0.5) * 0.2;
      // Wet band just above the water, and for the sea the damp reach of the tide.
      float wet = 1.0 - smoothstep(0.04, 0.5 + edgeN, above);
      if (abs(id - uSeaBody) < 0.5) wet = max(wet, 0.45 * (1.0 - smoothstep(uHighTide - 0.5, uHighTide + 0.15 + edgeN, wp.y)));
      float luma = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
      vec3 wetCol = mix(vec3(luma), albedo, 1.25) * 0.6;
      albedo = mix(albedo, max(wetCol, 0.0), wet * (1.0 - cliff * 0.5));
      // A pale drying line at the top of the wet band: the painted shoreline.
      float line = smoothstep(0.34, 0.5, above - edgeN) * (1.0 - smoothstep(0.5, 0.62, above - edgeN));
      albedo += vec3(0.07, 0.065, 0.05) * line * (1.0 - cliff);

      if (above < 0.0) {
        sunk = clamp(-above * 0.45, 0.0, 1.0);
        albedo *= mix(vec3(1.0), vec3(0.5, 0.78, 0.8), sunk);
        // Caustics dancing on the bed in the shallows.
        float cA = texture2D(uNoise, wp.xz * 0.11 + uTime * vec2(0.021, 0.013)).a;
        float cB = texture2D(uNoise, wp.xz * 0.14 - uTime * vec2(0.016, 0.024) + 0.37).a;
        float caustic = pow(1.0 - min(cA, cB) * 1.6, 5.0) + 0.6 * pow(max(cA * cB * 3.2, 0.0), 3.0);
        extra += uSunColor * albedo * (clamp(caustic, 0.0, 1.5) * 0.55 * smoothstep(0.0, 0.35, -above) * (1.0 - smoothstep(1.2, 5.0, -above)));
      }
    }
  }

  // ---- gameplay paint: scorch, wet, frost ----
  vec4 paint = texture2D(uWorldPaint, wp.xz * uInvSize + 0.5);
  albedo = mix(albedo, vec3(0.035, 0.03, 0.028), paint.r * 0.88);
  albedo *= 1.0 - 0.3 * paint.g;
  albedo = mix(albedo, vec3(0.82, 0.92, 1.0), paint.b * 0.85);

  // ---- normal: the smooth field, softly faceted up close, with a little brushed relief ----
  vec3 N = Ns;
  vec3 fn = normalize(cross(dFdx(wp), dFdy(wp)));
  if (fn.y < 0.0) fn = -fn;
  float facet = uFacet * (1.0 - smoothstep(18.0, 52.0, dist));
  N = mix(N, fn, facet);
  N.xz += (nB.rg - 0.5) * (0.1 * (1.0 - cliff)) + (nB.gb - 0.5) * (0.22 * cliff) + tilt + flute;
  N = normalize(N);

  // A shadow thrown onto a bed through water arrives scattered: softer the deeper it lies.
  float shadow = mix(worldSunShadow(wp, 1.5), 1.0, sunk * 0.6);
  vec3 col = stylizedLightRim(albedo, N, V, wp, shadow, 0.22);
  col += extra * shadow * cloudShadow(wp);
  // Small lights: fire, lightning and the lantern, and at night the lamps' own pools.
  vec3 lampLight = lampTex.rgb * worldLampGain();
  col += albedo * (worldPointLight(wp, N) + lampLight) + lampLight * 0.03;

  // Gloss: obsidian, ice and wet mud mirror the sky at grazing angles.
  float gloss = surf.b * (1.0 - sunk);
  if (gloss > 0.01) {
    // Glass and ice are cut in planes: each facet of the ground mirrors one tone of the sky.
    float cut = smoothstep(0.5, 0.9, surf.b) * (1.0 - smoothstep(40.0, 110.0, dist));
    vec3 Ng = normalize(mix(mix(Ns, N, 0.35), fn, cut * 0.8));
    vec3 R = reflect(-V, Ng);
    float fres = pow(1.0 - clamp(dot(Ng, V), 0.0, 1.0), 4.0);
    vec3 sky = skyGradient(normalize(vec3(R.x, abs(R.y) + 0.04, R.z)));
    float glint = smoothstep(0.985, 0.996, dot(R, uSunDir));
    col += gloss * (sky * (0.04 + 0.4 * fres) + uSunColor * (glint * 0.4 * shadow * gloss));
  }

  // ---- lava light: baked bounce from the rift and the Crucible ----
  float lg = surf.a;
  if (lg > 0.004) {
    float flick = 0.86 + 0.14 * sin(uTime * 1.7 + wp.x * 0.21 + wp.z * 0.17) * sin(uTime * 0.9 + wp.z * 0.13);
    vec3 ember = vec3(1.0, 0.36, 0.07) * (lg * lg * 3.2 + lg * 0.5) * flick;
    float luma = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
    col += ember * (albedo * 1.6 + luma * 0.5 + 0.05);
    // The joints of the pavement still glow where the rock is hot.
    col += vec3(1.0, 0.3, 0.05) * (joints * smoothstep(0.1, 0.5, lg) * (2.2 + 1.2 * flick));
  }

  gl_FragColor = vec4(applyFog(col, wp), 1.0);
}
`;

interface Chunk {
  mesh: THREE.Mesh;
  box: THREE.Box3;
  lod: number;
}

export class Terrain {
  readonly group = new THREE.Group();
  readonly material: THREE.ShaderMaterial;
  /** Triangles drawn per LOD (for the stats overlay). */
  readonly lodTriangles: number[] = [];

  private readonly chunks: Chunk[] = [];
  private readonly index: THREE.BufferAttribute;
  private readonly lodStart: number[] = [];
  private readonly lodCount: number[] = [];
  private lodDistance: readonly number[];
  private readonly camPos = new THREE.Vector3();

  constructor(world: WorldData, tex: WorldTextures, bodyOffsets: { value: Float32Array }, seaBody: number, highTide: number, quality: Quality) {
    this.group.name = 'Terrain';
    this.lodDistance = LOD_DISTANCE[quality];
    const cells = world.res - 1;
    // Largest power-of-two chunk (up to 64 cells) that tiles the grid.
    let chunkCells = 64;
    while (chunkCells > 1 && cells % chunkCells !== 0) chunkCells >>= 1;
    const lods = Math.max(1, Math.min(4, Math.round(Math.log2(chunkCells)) - 2));
    const side = chunkCells + 1;
    const gridVerts = side * side;

    // ---- shared index buffer: every LOD back to back ----
    const indices: number[] = [];
    const skirtBase = gridVerts;
    for (let l = 0; l < lods; l++) {
      const step = 1 << l;
      this.lodStart.push(indices.length);
      for (let j = 0; j < chunkCells; j += step) {
        for (let i = 0; i < chunkCells; i += step) {
          const a = j * side + i, b = a + step, c = a + step * side, d = c + step;
          // Alternate the diagonal so facets form diamonds rather than a one-way grain.
          if ((((i + j) / step) & 1) === 0) indices.push(a, c, b, b, c, d);
          else indices.push(a, c, d, a, d, b);
        }
      }
      // Skirts along the four edges, both windings so they close cracks from either side.
      for (let e = 0; e < 4; e++) {
        for (let k = 0; k < chunkCells; k += step) {
          const g0 = edgeVertex(e, k, side, chunkCells), g1 = edgeVertex(e, k + step, side, chunkCells);
          const s0 = skirtBase + e * side + k, s1 = skirtBase + e * side + k + step;
          indices.push(g0, s0, g1, g1, s0, s1, g0, g1, s0, g1, s1, s0);
        }
      }
      this.lodCount.push(indices.length - this.lodStart[l]);
      this.lodTriangles.push(this.lodCount[l] / 3);
    }
    const totalVerts = gridVerts + 4 * side;
    this.index = new THREE.BufferAttribute(totalVerts > 65535 ? new Uint32Array(indices) : new Uint16Array(indices), 1);

    this.material = litShaderMaterial({
      name: 'Terrain',
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uAlbedoMap: { value: tex.albedo },
        uCliffMap: { value: tex.cliff },
        uSurfMap: { value: tex.surf },
        uNormalMap: { value: tex.normal },
        uWaterMap: { value: tex.water },
        uLampMap: { value: tex.lamp },
        uBodyOffset: bodyOffsets,
        uInvSize: { value: 1 / world.size },
        uFacet: { value: 0.3 },
        uSeaBody: { value: seaBody },
        uHighTide: { value: highTide },
        uDrum: { value: new THREE.Vector4(DRUMHEAD.mesa.x, DRUMHEAD.mesa.z, DRUMHEAD.mesa.r, DRUMHEAD.mesa.top) },
      },
    });

    // ---- chunks ----
    const H = world.heights;
    const half = world.size / 2;
    const per = cells / chunkCells;
    for (let cz = 0; cz < per; cz++) {
      for (let cx = 0; cx < per; cx++) {
        const pos = new Float32Array(totalVerts * 3);
        let minY = Infinity, maxY = -Infinity;
        for (let j = 0; j < side; j++) {
          for (let i = 0; i < side; i++) {
            const gx = cx * chunkCells + i, gz = cz * chunkCells + j;
            const h = H[gz * world.res + gx];
            const o = (j * side + i) * 3;
            pos[o] = -half + gx * world.cell;
            pos[o + 1] = h;
            pos[o + 2] = -half + gz * world.cell;
            if (h < minY) minY = h;
            if (h > maxY) maxY = h;
          }
        }
        for (let e = 0; e < 4; e++) {
          for (let k = 0; k < side; k++) {
            const g = edgeVertex(e, k, side, chunkCells) * 3;
            const o = (skirtBase + e * side + k) * 3;
            pos[o] = pos[g];
            pos[o + 1] = pos[g + 1] - SKIRT_DROP;
            pos[o + 2] = pos[g + 2];
          }
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geometry.setIndex(this.index);
        const x0 = -half + cx * chunkCells * world.cell, z0 = -half + cz * chunkCells * world.cell;
        const span = chunkCells * world.cell;
        const box = new THREE.Box3(new THREE.Vector3(x0, minY, z0), new THREE.Vector3(x0 + span, maxY, z0 + span));
        geometry.boundingBox = box.clone();
        geometry.boundingBox.min.y -= SKIRT_DROP;
        geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
        const mesh = new THREE.Mesh(geometry, this.material);
        mesh.name = `TerrainChunk ${cx},${cz}`;
        mesh.matrixAutoUpdate = false;
        mesh.receiveShadow = true;
        mesh.castShadow = true;
        const lod = lods - 1;
        geometry.setDrawRange(this.lodStart[lod], this.lodCount[lod]);
        this.group.add(mesh);
        this.chunks.push({ mesh, box, lod });
      }
    }
  }

  setQuality(quality: Quality): void {
    this.lodDistance = LOD_DISTANCE[quality];
  }

  /** Choose each chunk's LOD from the camera distance. */
  update(camera: THREE.Camera): void {
    const cam = this.camPos.setFromMatrixPosition(camera.matrixWorld);
    const dist = this.lodDistance;
    const last = this.lodStart.length - 1;
    for (let c = 0; c < this.chunks.length; c++) {
      const chunk = this.chunks[c];
      const d = chunk.box.distanceToPoint(cam);
      let lod = 0;
      while (lod < last && lod < dist.length && d > dist[lod]) lod++;
      if (lod !== chunk.lod) {
        chunk.lod = lod;
        chunk.mesh.geometry.setDrawRange(this.lodStart[lod], this.lodCount[lod]);
      }
    }
  }

  dispose(): void {
    for (const chunk of this.chunks) chunk.mesh.geometry.dispose();
    this.chunks.length = 0;
    this.material.dispose();
    this.group.removeFromParent();
  }
}

/** Grid vertex `k` along edge `e` (0: north row, 1: south row, 2: west column, 3: east column). */
function edgeVertex(e: number, k: number, side: number, cells: number): number {
  switch (e) {
    case 0: return k;
    case 1: return cells * side + k;
    case 2: return k * side;
    default: return k * side + cells;
  }
}
