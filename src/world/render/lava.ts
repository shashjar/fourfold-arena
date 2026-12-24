// Lava: the Kiln's rift and the Crucible. Dark crust plates drift on a slow current,
// the cracks between them and the banks glow in HDR so the bloom picks them up, and
// hot patches well up where the crust is thin. The warm light on the surrounding
// rock is not a light at all: the terrain reads it from a baked glow texture.

import * as THREE from 'three';
import { GLSL_STYLIZED, litShaderMaterial } from '../../render/materials';
import { FluidKind, type WorldData } from '../api';
import { BODY_MAX, GLSL_WORLD_TEXTURES, type WorldTextures } from './heightmap';
import { buildFluidGeometry } from './water';

const VERT = /* glsl */ `
uniform float uBodyOffset[${BODY_MAX}];
attribute float aBody;
attribute vec2 aFlow;
attribute vec2 aEdge;
varying vec3 vWorldPos;
varying vec2 vFlow;
varying float vEdge;
varying float vLevel;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  wp.y += uBodyOffset[int(aBody + 0.5)];
  vWorldPos = wp.xyz;
  vLevel = wp.y;
  vFlow = aFlow;
  vEdge = aEdge.x;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
${GLSL_STYLIZED}
${GLSL_WORLD_TEXTURES}
varying vec3 vWorldPos;
varying vec2 vFlow;
varying float vEdge;
varying float vLevel;
void main() {
  if (vEdge < 0.35) discard;
  vec3 wp = vWorldPos;
  float depth = vLevel - texture2D(uHeightMap, worldUv(wp.xz)).r;
  vec3 V = normalize(uCamPos - wp);

  // Crust plates carried by the current: two copies of the pattern, half a period apart,
  // cross-faded so the advection never has to snap back.
  const float PERIOD = 16.0;
  float ph = uTime / PERIOD;
  float p0 = fract(ph), p1 = fract(ph + 0.5);
  float w = abs(1.0 - 2.0 * p0);
  vec2 warp = (texture2D(uNoise, wp.xz * 0.021 + uTime * 0.002).rg - 0.5) * 2.4;
  vec2 uvA = (wp.xz + warp - vFlow * ((p0 - 0.5) * PERIOD)) * 0.052;
  vec2 uvB = (wp.xz + warp - vFlow * ((p1 - 0.5) * PERIOD)) * 0.052 + 0.37;
  vec4 a = texture2D(uNoise, uvA);
  vec4 b = texture2D(uNoise, uvB);
  // Cracks run where the cell pattern is far from every plate centre.
  float crack = mix(smoothstep(0.5, 0.66, a.a), smoothstep(0.5, 0.66, b.a), w);
  float grain = mix(a.g, b.g, w);
  // Slow upwellings where the crust has not formed yet.
  float well = texture2D(uNoise, wp.xz * 0.009 + vec2(uTime * 0.0027, -uTime * 0.0019)).r;
  float open = smoothstep(0.6, 0.78, well + (grain - 0.5) * 0.16);
  // The banks stay molten.
  float bank = 0.7 * (1.0 - smoothstep(0.0, 0.22, depth + (grain - 0.5) * 0.12));
  float pulse = 0.88 + 0.12 * sin(uTime * 0.7 + wp.x * 0.11 + wp.z * 0.07);

  float heat = clamp(crack * 0.8 + open * 0.75 + bank, 0.0, 1.0) * pulse;
  heat = max(heat, 0.16 * (1.0 - grain));

  vec3 crust = mix(vec3(0.028, 0.02, 0.022), vec3(0.085, 0.06, 0.055), smoothstep(0.35, 0.75, grain));
  vec3 lit = stylizedLightRim(crust, vec3(0.0, 1.0, 0.0), V, wp, 1.0, 0.1);
  // Black body ramp: deep red, orange, pale yellow at the hottest.
  vec3 glow = mix(vec3(0.5, 0.02, 0.0), vec3(1.0, 0.24, 0.02), smoothstep(0.1, 0.55, heat));
  glow = mix(glow, vec3(1.0, 0.66, 0.2), smoothstep(0.55, 1.0, heat));
  float molten = smoothstep(0.18, 0.5, heat);
  vec3 col = mix(lit, vec3(0.0), molten) + glow * (heat * heat * 2.7 + heat * 0.45);
  gl_FragColor = vec4(applyFog(col, wp), 1.0);
}
`;

export class Lava {
  readonly mesh: THREE.Mesh | null = null;
  private readonly material: THREE.ShaderMaterial;

  constructor(world: WorldData, tex: WorldTextures, bodyOffsets: { value: Float32Array }) {
    this.material = litShaderMaterial({
      name: 'Lava',
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.DoubleSide,
      uniforms: {
        uAlbedoMap: { value: tex.albedo },
        uCliffMap: { value: tex.cliff },
        uSurfMap: { value: tex.surf },
        uNormalMap: { value: tex.normal },
        uWaterMap: { value: tex.water },
        uBodyOffset: bodyOffsets,
      },
    });
    const bodies = world.fluidBodies;
    const geometry = buildFluidGeometry(world, new Uint8Array(bodies.length + 1), (id) => bodies[id - 1].kind === FluidKind.Lava);
    if (!geometry) return;
    this.setCurrents(geometry);
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.name = 'Lava';
    this.mesh.matrixAutoUpdate = false;
  }

  /**
   * Give each lava body a current: along its length if it is a channel, a slow
   * turning about its centre if it is a pool.
   */
  private setCurrents(geometry: THREE.BufferGeometry): void {
    const pos = geometry.getAttribute('position');
    const body = geometry.getAttribute('aBody');
    const flow = geometry.getAttribute('aFlow');
    const stats = new Map<number, { n: number; x: number; z: number; xx: number; zz: number; xz: number }>();
    for (let i = 0; i < pos.count; i++) {
      const id = body.getX(i);
      let st = stats.get(id);
      if (!st) { st = { n: 0, x: 0, z: 0, xx: 0, zz: 0, xz: 0 }; stats.set(id, st); }
      const x = pos.getX(i), z = pos.getZ(i);
      st.n++; st.x += x; st.z += z; st.xx += x * x; st.zz += z * z; st.xz += x * z;
    }
    for (let i = 0; i < pos.count; i++) {
      const st = stats.get(body.getX(i))!;
      const cx = st.x / st.n, cz = st.z / st.n;
      const sxx = st.xx / st.n - cx * cx, szz = st.zz / st.n - cz * cz, sxz = st.xz / st.n - cx * cz;
      // Principal axis of the body's footprint.
      const theta = 0.5 * Math.atan2(2 * sxz, sxx - szz);
      const ax = Math.cos(theta), az = Math.sin(theta);
      const major = sxx * ax * ax + 2 * sxz * ax * az + szz * az * az;
      const minor = sxx + szz - major;
      const x = pos.getX(i) - cx, z = pos.getZ(i) - cz;
      if (major > minor * 3.5) {
        // A channel: flow along it, a little faster in mid-stream.
        const across = Math.abs(-x * az + z * ax) / Math.sqrt(Math.max(minor, 1e-3));
        const speed = 0.42 * Math.max(0.35, 1 - 0.3 * across);
        flow.setXY(i, ax * speed, az * speed);
      } else {
        const r = Math.hypot(x, z) || 1;
        const speed = 0.3 * Math.min(1, r / 8);
        flow.setXY(i, (-z / r) * speed, (x / r) * speed);
      }
    }
    flow.needsUpdate = true;
  }

  dispose(): void {
    this.mesh?.geometry.dispose();
    this.material.dispose();
    this.mesh?.removeFromParent();
  }
}
