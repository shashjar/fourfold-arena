// Showcase for the rendering core: sky, time of day, weather, sun shadows and the
// shared stylized material, on a small island of primitives.
//
// URL parameters:
//   t        time of day 0–1 (0 midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset). Default 0.5.
//   weather  clear | overcast | downpour | gale | heatwave | fog | thunderhead | hush
//   q        low | medium | high
//   yaw      camera heading in degrees (0 = north / −Z, positive turns left). Default: toward the sun or moon.
//   pitch    camera pitch in degrees (default 9)
//   fov      vertical field of view (default 80)
//   speed    days per minute; 0 (default) freezes the clock
//   hands    1 = show stand-in first-person hands (tests the first-person pass)
//   flash    1 = hold a lightning flash, 0 = no lightning at all (for stills)
//
// Controls: drag to look, WASD to walk, [ and ] change the hour, 1–8 pick the weather, L = lightning.

import * as THREE from 'three';
import type { Quality } from '../src/core/settings';
import { GameRenderer } from '../src/render/renderer';
import { Environment, WEATHER_PRESETS, type WeatherPresetName } from '../src/render/environment';
import {
  GLSL_STYLIZED,
  GLSL_SUN_SHADOW_PARS_FRAGMENT,
  GLSL_SUN_SHADOW_PARS_VERTEX,
  litShaderMaterial,
  stylizedDepthMaterial,
  stylizedMaterial,
} from '../src/render/materials';
import { ELEMENT_COLORS, GLSL_SHARED_UNIFORMS, RENDER_ORDER, sharedUniforms } from '../src/render/shared';

const params = new URLSearchParams(location.search);
const num = (name: string, fallback: number): number => {
  const v = params.get(name);
  const n = v === null ? NaN : Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const qParam = params.get('q');
const quality: Quality = qParam === 'low' || qParam === 'medium' || qParam === 'high' ? qParam : 'high';
const weatherParam = params.get('weather') ?? 'clear';
const weatherName: WeatherPresetName = weatherParam in WEATHER_PRESETS ? (weatherParam as WeatherPresetName) : 'clear';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const hud = document.getElementById('hud') as HTMLDivElement;
const game = new GameRenderer(canvas, quality);
// The headless screenshot browser renders in software at a few fps; do not let that shrink the image.
game.dynamicResolution = false;
game.setFov(num('fov', 80));
const scene = game.scene;
const env = new Environment(scene, quality);
env.timeOfDay = num('t', 0.5);
env.setWeather(WEATHER_PRESETS[weatherName], 0);

// ---------------------------------------------------------------------------
// Deterministic random numbers
// ---------------------------------------------------------------------------
let seed = 20261;
const rnd = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const range = (a: number, b: number): number => a + (b - a) * rnd();
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)];

// ---------------------------------------------------------------------------
// Island: gentle hills falling into the sea
// ---------------------------------------------------------------------------
const hills = (x: number, z: number): number =>
  5.5 * Math.sin(x * 0.021 + 0.4) * Math.cos(z * 0.018 - 0.3) +
  2.6 * Math.sin(x * 0.052 + 1.3) * Math.sin(z * 0.047 + 0.7) +
  0.9 * Math.sin(x * 0.13 + z * 0.09) +
  0.5 * Math.cos(x * 0.21 - z * 0.17);
const POND = { x: 30, z: 26 };
const groundHeight = (x: number, z: number): number => {
  const r = Math.hypot(x, z);
  const shore = 1 - THREE.MathUtils.smoothstep(r, 118, 192);
  // A gentle knoll under the viewpoint, rolling hills further out, a pond hollow nearby.
  const knoll = 2.2 * Math.exp(-(r * r) / 900);
  const roll = THREE.MathUtils.smoothstep(r, 14, 70);
  const pond = Math.exp(-((x - POND.x) ** 2 + (z - POND.z) ** 2) / 150);
  return (5 + knoll + hills(x, z) * (0.12 + 0.88 * roll)) * shore - 3.2 * (1 - shore) - 6.5 * pond;
};

const groundGeometry = new THREE.PlaneGeometry(400, 400, 200, 200);
groundGeometry.rotateX(-Math.PI / 2);
{
  const pos = groundGeometry.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const grassA = new THREE.Color(0x4f9440);
  const grassB = new THREE.Color(0x86b548);
  const meadow = new THREE.Color(0xd2c058);
  const clover = new THREE.Color(0x3f8458);
  const sand = new THREE.Color(0xe6d3a0);
  const rock = new THREE.Color(0x8d8478);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = groundHeight(x, z);
    pos.setY(i, h);
    // Broad washes of colour with ragged edges, like brush strokes laid side by side.
    const warp = Math.sin(z * 0.06 + Math.sin(x * 0.05) * 1.7) * 9;
    const wash = 0.5 + 0.5 * Math.sin((x + warp) * 0.05) * Math.cos((z - warp) * 0.043 + 0.9);
    c.copy(grassA).lerp(grassB, THREE.MathUtils.smoothstep(wash, 0.3, 0.7));
    const dry = 0.5 + 0.5 * Math.sin(x * 0.019 - z * 0.027 + Math.sin(x * 0.07) * 0.8);
    c.lerp(meadow, THREE.MathUtils.smoothstep(dry, 0.68, 0.86) * 0.85);
    const damp = 0.5 + 0.5 * Math.cos(x * 0.031 + z * 0.022 + 2.0);
    c.lerp(clover, THREE.MathUtils.smoothstep(damp, 0.72, 0.9) * 0.7);
    // Slope turns to rock, the shoreline to sand.
    const e = 1.5;
    const slope = Math.hypot(groundHeight(x + e, z) - groundHeight(x - e, z), groundHeight(x, z + e) - groundHeight(x, z - e)) / (2 * e);
    c.lerp(rock, THREE.MathUtils.smoothstep(slope, 0.42, 0.7));
    c.lerp(sand, 1 - THREE.MathUtils.smoothstep(h, 0.4, 1.9));
    // Baked value drift, the cheap stand-in for vertex AO.
    c.multiplyScalar(0.88 + 0.24 * (0.5 + 0.5 * Math.sin(x * 0.37) * Math.sin(z * 0.31)));
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  groundGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  groundGeometry.computeVertexNormals();
}
const ground = new THREE.Mesh(groundGeometry, stylizedMaterial({ vertexColors: true, rim: 0.25 }));
ground.receiveShadow = true;
ground.castShadow = true;
scene.add(ground);

// ---------------------------------------------------------------------------
// Sea and pond: a custom ShaderMaterial lit through the shared chunks
// ---------------------------------------------------------------------------
const waterMaterial = (shallow: number, deep: number): THREE.ShaderMaterial =>
  litShaderMaterial({
    uniforms: {
      uShallow: { value: new THREE.Color(shallow) },
      uDeep: { value: new THREE.Color(deep) },
    },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      ${GLSL_SUN_SHADOW_PARS_VERTEX}
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        sunShadowVertex(wp.xyz, vec3(0.0, 1.0, 0.0));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_STYLIZED}
      ${GLSL_SUN_SHADOW_PARS_FRAGMENT}
      uniform vec3 uShallow;
      uniform vec3 uDeep;
      varying vec3 vWorldPos;
      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        float dist = distance(cameraPosition, vWorldPos);
        vec2 n2 = texture2D(uNoise, vWorldPos.xz * 0.05 + uTime * vec2(0.02, 0.013)).gb
                + texture2D(uNoise, vWorldPos.xz * 0.11 - uTime * vec2(0.017, 0.03)).gb - 1.0;
        n2 *= (0.3 + 0.9 * uWind.z) / (1.0 + dist * 0.012);
        vec3 N = normalize(vec3(n2.x * 0.5, 1.0, n2.y * 0.5));
        float shadow = sunShadow(vWorldPos);
        float fres = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        vec3 body = stylizedLight(mix(uShallow, uDeep, 0.6), vec3(0.0, 1.0, 0.0), V, vWorldPos, shadow) * 0.8;
        vec3 R = reflect(-V, N);
        R.y = abs(R.y) + 0.02;
        vec3 col = mix(body, skyColor(normalize(R)), fres);
        float glint = pow(max(dot(normalize(R), uSunDir), 0.0), 220.0);
        col += uSunColor * (glint * 2.5 * shadow * cloudShadow(vWorldPos));
        col = applyFog(col, vWorldPos);
        gl_FragColor = vec4(col, 0.94);
      }
    `,
  });

const sea = new THREE.Mesh(new THREE.CircleGeometry(2500, 72), waterMaterial(0x4fb3c4, 0x12506e));
sea.rotation.x = -Math.PI / 2;
sea.receiveShadow = true;
sea.renderOrder = RENDER_ORDER.water;
scene.add(sea);

const pond = new THREE.Mesh(new THREE.CircleGeometry(13, 40), waterMaterial(0x6cc7c9, 0x1c6a7a));
pond.rotation.x = -Math.PI / 2;
pond.position.set(POND.x, groundHeight(POND.x, POND.z) + 1.9, POND.z);
pond.receiveShadow = true;
pond.renderOrder = RENDER_ORDER.water;
scene.add(pond);

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------
const PALETTE = [0xd9764a, 0xe0b25a, 0xf0e2c0, 0x4f9c95, 0x6c7c9a, 0xb95a4a, 0x8e6fa8, 0xc9cfc4, 0x7c9a5a, 0xcc8f5e] as const;
const STONE = [0xb9ac98, 0xa09a92, 0xc8b89a, 0x8f8a86] as const;
const props = new THREE.Group();
scene.add(props);

const addProp = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  props.add(mesh);
  return mesh;
};
const faceted = (color: number, height: number, strength = 0.55): THREE.MeshLambertMaterial =>
  stylizedMaterial({ color, flatShading: true, gradient: { height, strength } });
const glowing = (color: number, intensity: number): THREE.MeshLambertMaterial =>
  stylizedMaterial({ color: 0x1a1612, flatShading: true, emissive: color, emissiveIntensity: intensity, rim: 0 });

/** Polar placement around the viewpoint so every heading has something in it. */
const place = (angle: number, radius: number): { x: number; z: number; y: number } => {
  const x = Math.cos(angle) * radius;
  const z = Math.sin(angle) * radius;
  return { x, z, y: groundHeight(x, z) };
};

// Towers of stacked shapes, some carrying a lantern.
const towerAngles = [0.15, 0.95, 1.75, 2.5, 3.35, 4.1, 4.85, 5.65];
towerAngles.forEach((a, i) => {
  const p = place(a + range(-0.12, 0.12), range(34, 78));
  const tiers = 3 + Math.floor(rnd() * 3);
  let y = p.y - 0.5;
  let w = range(4.5, 7);
  const body = pick(STONE);
  const total = tiers * 5.5;
  for (let k = 0; k < tiers; k++) {
    const h = range(4.2, 6.4);
    const mat = stylizedMaterial({ color: body, flatShading: true, gradient: { height: total, strength: 0.5, base: -(y - p.y) - h / 2 } });
    const g = k % 2 === 0 ? new THREE.BoxGeometry(w, h, w) : new THREE.CylinderGeometry(w * 0.48, w * 0.56, h, 8);
    addProp(g, mat, p.x, y + h / 2, p.z).rotation.y = range(0, 0.6);
    // A coloured band between tiers.
    addProp(new THREE.BoxGeometry(w * 1.12, 0.5, w * 1.12), faceted(pick(PALETTE), 1, 0.2), p.x, y + h + 0.25, p.z);
    y += h + 0.5;
    w *= 0.8;
  }
  addProp(new THREE.ConeGeometry(w * 0.95, w * 1.3, 6), faceted(pick([0xb95a4a, 0x4f9c95, 0x8e6fa8]), w * 1.3, 0.35), p.x, y + w * 0.65, p.z);
  if (i % 2 === 0) {
    const lamp = i % 4 === 0 ? ELEMENT_COLORS.fire.body : ELEMENT_COLORS.lightning.body;
    addProp(new THREE.IcosahedronGeometry(0.7, 1), glowing(lamp, 5), p.x + w * 0.9, y - 1.2, p.z).castShadow = false;
  }
});

// Assorted primitives scattered in rings.
const kinds = ['box', 'cylinder', 'sphere', 'cone', 'slab', 'arch'] as const;
for (let i = 0; i < 34; i++) {
  const p = place((i / 34) * Math.PI * 2 + range(-0.08, 0.08), range(9, 64) + (i % 3) * 14);
  if (Math.hypot(p.x - POND.x, p.z - POND.z) < 15 || p.y < 1.2) continue;
  const kind = kinds[i % kinds.length];
  const s = range(1.2, 3.6);
  const color = rnd() < 0.55 ? pick(PALETTE) : pick(STONE);
  if (kind === 'box') {
    const h = s * range(0.8, 2.2);
    addProp(new THREE.BoxGeometry(s * 1.3, h, s), faceted(color, h), p.x, p.y + h / 2 - 0.15, p.z).rotation.y = range(0, Math.PI);
  } else if (kind === 'cylinder') {
    const h = s * range(1.4, 3.2);
    addProp(new THREE.CylinderGeometry(s * 0.42, s * 0.5, h, 9), faceted(color, h), p.x, p.y + h / 2 - 0.15, p.z);
    addProp(new THREE.CylinderGeometry(s * 0.6, s * 0.6, 0.35, 9), faceted(pick(PALETTE), 1, 0.15), p.x, p.y + h + 0.05, p.z);
  } else if (kind === 'sphere') {
    const m = addProp(new THREE.IcosahedronGeometry(s * 0.8, 1), faceted(color, s * 1.6, 0.6), p.x, p.y + s * 0.55, p.z);
    m.scale.set(1, range(0.7, 1), range(0.8, 1.2));
    m.rotation.set(range(0, 1), range(0, 3), 0);
  } else if (kind === 'cone') {
    const h = s * range(1.6, 3);
    addProp(new THREE.ConeGeometry(s * 0.75, h, 7), faceted(color, h), p.x, p.y + h / 2 - 0.15, p.z);
  } else if (kind === 'slab') {
    const m = addProp(new THREE.BoxGeometry(s * 2.4, s * 0.5, s * 1.1), faceted(color, s), p.x, p.y + s * 0.5, p.z);
    m.rotation.set(range(-0.25, 0.25), range(0, Math.PI), range(-0.35, 0.35));
  } else {
    // A simple gate: two posts and a lintel.
    const h = s * 2.2;
    const yaw = range(0, Math.PI);
    const dx = Math.cos(yaw) * s * 1.2;
    const dz = Math.sin(yaw) * s * 1.2;
    const mat = faceted(color, h);
    addProp(new THREE.BoxGeometry(s * 0.5, h, s * 0.5), mat, p.x + dx, p.y + h / 2 - 0.15, p.z + dz).rotation.y = -yaw;
    addProp(new THREE.BoxGeometry(s * 0.5, h, s * 0.5), mat, p.x - dx, p.y + h / 2 - 0.15, p.z - dz).rotation.y = -yaw;
    addProp(new THREE.BoxGeometry(s * 3.4, s * 0.45, s * 0.7), faceted(pick(PALETTE), 1, 0.2), p.x, p.y + h + s * 0.1, p.z).rotation.y = -yaw;
  }
}

// Emissive things: braziers and crystals in the element colours (HDR, so they bloom).
const glowSpots: { a: number; r: number; color: number; power: number }[] = [
  { a: 0.5, r: 13, color: ELEMENT_COLORS.fire.body, power: 6 },
  { a: 2.1, r: 16, color: ELEMENT_COLORS.water.body, power: 4 },
  { a: 3.7, r: 12, color: ELEMENT_COLORS.lightning.body, power: 5 },
  { a: 5.3, r: 17, color: ELEMENT_COLORS.fire.core, power: 4 },
  { a: 1.3, r: 30, color: ELEMENT_COLORS.fire.body, power: 6 },
  { a: 4.5, r: 28, color: ELEMENT_COLORS.air.edge, power: 3 },
];
for (const g of glowSpots) {
  const p = place(g.a, g.r);
  addProp(new THREE.CylinderGeometry(0.5, 0.75, 1.3, 7), faceted(0x8f8a86, 1.3), p.x, p.y + 0.55, p.z);
  const orb = addProp(new THREE.IcosahedronGeometry(0.48, 1), glowing(g.color, g.power), p.x, p.y + 1.75, p.z);
  orb.castShadow = false;
  orb.scale.y = 1.35;
}

// Trees: trunk plus a canopy of merged blobs, swaying in the shared wind.
const canopyGeometry = (): THREE.BufferGeometry => {
  const parts: THREE.BufferGeometry[] = [];
  const blobs = 4 + Math.floor(rnd() * 3);
  for (let i = 0; i < blobs; i++) {
    const g = new THREE.IcosahedronGeometry(range(1.3, 2.3), 1);
    g.translate(range(-1.6, 1.6), range(-0.4, 2.2), range(-1.6, 1.6));
    parts.push(g);
  }
  // Merge by hand: concatenate positions (icosahedra are already non-indexed).
  const arrays = parts.map((g) => g.attributes.position.array as Float32Array);
  const merged = new Float32Array(arrays.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrays) {
    merged.set(a, o);
    o += a.length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(merged, 3));
  out.computeVertexNormals();
  for (const g of parts) g.dispose();
  return out;
};
const LEAVES = [0x4f8f4a, 0x6aa24c, 0x86a94a, 0x3f7f5e, 0xc78a44] as const;
for (let i = 0; i < 16; i++) {
  const p = place((i / 16) * Math.PI * 2 + 0.2 + range(-0.1, 0.1), range(14, 96));
  if (p.y < 2 || Math.hypot(p.x - POND.x, p.z - POND.z) < 14) continue;
  const scale = range(0.8, 1.5);
  const trunkH = range(3.2, 5) * scale;
  const tree = new THREE.Group();
  tree.position.set(p.x, p.y - 0.2, p.z);
  const trunkMat = stylizedMaterial({ color: 0x7a5a44, flatShading: true, gradient: { height: trunkH, strength: 0.5 }, wind: { strength: 0.35, flutter: 0 } });
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22 * scale, 0.42 * scale, trunkH, 6).translate(0, trunkH / 2, 0), trunkMat);
  const leafMat = stylizedMaterial({
    color: pick(LEAVES),
    flatShading: true,
    gradient: { height: 5 * scale, strength: 0.5, base: trunkH - 1.2 * scale },
    wind: { strength: 1, flutter: 0.8 },
  });
  const canopy = new THREE.Mesh(canopyGeometry().scale(scale, scale, scale).translate(0, trunkH + 0.8 * scale, 0), leafMat);
  for (const m of [trunk, canopy]) {
    m.castShadow = true;
    m.receiveShadow = true;
    m.customDepthMaterial = stylizedDepthMaterial(m.material);
    tree.add(m);
  }
  props.add(tree);
}

// Banners: cloth on poles (wind strength 3).
for (let i = 0; i < 5; i++) {
  const p = place(0.7 + i * 1.3, range(8, 20));
  if (p.y < 2) continue;
  addProp(new THREE.CylinderGeometry(0.07, 0.09, 5.2, 6), faceted(0x6a5a4a, 5.2), p.x, p.y + 2.5, p.z);
  const cloth = new THREE.Mesh(
    new THREE.PlaneGeometry(0.9, 2.6, 4, 10).translate(0.5, 3.6, 0),
    stylizedMaterial({ color: pick([0xd9483a, 0xf0c04a, 0x3f8f9c, 0xf2ead8]), side: THREE.DoubleSide, wind: { strength: 3.2, base: 2.2, flutter: 1.6 }, rim: 0.15 }),
  );
  cloth.position.set(p.x, p.y, p.z);
  cloth.rotation.y = range(0, Math.PI * 2);
  cloth.castShadow = true;
  cloth.receiveShadow = true;
  cloth.customDepthMaterial = stylizedDepthMaterial(cloth.material);
  props.add(cloth);
}

// Instanced ground cover: grass tufts and flowers that sway, and pebbles. One draw
// call each, exercising the stylized material with instancing and instance colours.
{
  const tuftGeometry = new THREE.ConeGeometry(0.06, 0.26, 4, 1, true).translate(0, 0.13, 0);
  const tuftMaterial = stylizedMaterial({ flatShading: true, side: THREE.DoubleSide, gradient: { height: 0.26, strength: 0.3 }, wind: { strength: 6, flutter: 1.2 }, rim: 0.2 });
  const tufts = new THREE.InstancedMesh(tuftGeometry, tuftMaterial, 9000);
  const pebbleGeometry = new THREE.IcosahedronGeometry(0.22, 0);
  const pebbles = new THREE.InstancedMesh(pebbleGeometry, stylizedMaterial({ flatShading: true, gradient: { height: 0.4, strength: 0.5, base: -0.2 } }), 260);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const sc = new THREE.Vector3();
  const pp = new THREE.Vector3();
  const col = new THREE.Color();
  const TUFT = [0x86b84c, 0x9cc452, 0x74aa48, 0xb4c95a] as const;
  const BLOOM = [0xf4e9c8, 0xf2c14e, 0xe8806a, 0xb89ae0] as const;
  let n = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < 9000; i++) {
    // Clumps of a dozen blades around a shared centre.
    if (i % 12 === 0) {
      const ca = range(0, Math.PI * 2);
      const cr = 5 + 70 * Math.pow(rnd(), 0.7);
      cx = Math.cos(ca) * cr;
      cz = Math.sin(ca) * cr;
    }
    const x = cx + range(-0.45, 0.45);
    const z = cz + range(-0.45, 0.45);
    const y = groundHeight(x, z);
    if (y < 1.6 || Math.hypot(x - POND.x, z - POND.z) < 12) continue;
    const s = range(0.7, 1.5);
    e.set(range(-0.3, 0.3), range(0, Math.PI * 2), range(-0.3, 0.3));
    m.compose(pp.set(x, y - 0.02, z), q.setFromEuler(e), sc.set(s, s * range(0.8, 1.7), s));
    tufts.setMatrixAt(n, m);
    col.set(rnd() < 0.07 ? pick(BLOOM) : pick(TUFT)).multiplyScalar(range(0.9, 1.1));
    tufts.setColorAt(n, col);
    n++;
  }
  tufts.count = n;
  tufts.receiveShadow = true;
  tufts.customDepthMaterial = stylizedDepthMaterial(tuftMaterial);
  tufts.computeBoundingSphere();
  scene.add(tufts);
  n = 0;
  for (let i = 0; i < 260; i++) {
    const a = range(0, Math.PI * 2);
    const r = 4 + 80 * Math.sqrt(rnd());
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const y = groundHeight(x, z);
    if (y < 0.4) continue;
    const s = range(0.5, 2.6);
    e.set(range(0, 3), range(0, 3), range(0, 3));
    m.compose(pp.set(x, y + 0.02 * s, z), q.setFromEuler(e), sc.set(s, s * range(0.5, 0.9), s * range(0.7, 1.2)));
    pebbles.setMatrixAt(n, m);
    pebbles.setColorAt(n, col.set(pick(STONE)).multiplyScalar(range(0.8, 1.1)));
    n++;
  }
  pebbles.count = n;
  pebbles.castShadow = true;
  pebbles.receiveShadow = true;
  pebbles.computeBoundingSphere();
  scene.add(pebbles);
}

// Far peaks beyond the island, to show the air between here and there.
for (let i = 0; i < 12; i++) {
  const a = (i / 12) * Math.PI * 2 + range(-0.15, 0.15);
  const r = range(380, 900);
  const h = range(70, 230) * (r / 600);
  const peak = new THREE.Mesh(
    new THREE.ConeGeometry(h * range(0.7, 1.1), h, 7, 3),
    stylizedMaterial({ color: pick([0x7d8a72, 0x8c8676, 0x6f7f7a]), flatShading: true, gradient: { height: h, strength: 0.4, base: -h / 2 } }),
  );
  // Knock the vertices about so the cones read as rock.
  const pp = peak.geometry.attributes.position as THREE.BufferAttribute;
  for (let k = 0; k < pp.count; k++) {
    const y = pp.getY(k);
    if (y < h * 0.49) pp.setXYZ(k, pp.getX(k) * range(0.8, 1.25), y + range(-0.05, 0.05) * h, pp.getZ(k) * range(0.8, 1.25));
  }
  peak.position.set(Math.cos(a) * r, h / 2 - 4, Math.sin(a) * r);
  peak.rotation.y = range(0, 6);
  scene.add(peak);
}

// Optional stand-in hands in the first-person scene (parented to fpCamera).
if (params.get('hands') === '1') {
  const skin = stylizedMaterial({ color: 0xd9a27a, flatShading: true, rim: 0.2 });
  const cuff = stylizedMaterial({ color: 0x3f6f8c, flatShading: true });
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(0.3 * side, -0.3, -0.55);
    arm.rotation.set(0.5, -0.25 * side, 0.1 * side);
    const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.5, 7), cuff);
    fore.position.y = -0.28;
    const fist = new THREE.Mesh(new THREE.IcosahedronGeometry(0.07, 1), skin);
    for (const m of [fore, fist]) {
      m.receiveShadow = true;
      arm.add(m);
    }
    game.fpCamera.add(arm);
  }
  const ember = new THREE.Mesh(new THREE.IcosahedronGeometry(0.035, 1), glowing(ELEMENT_COLORS.fire.body, 6));
  ember.position.set(0.3, -0.19, -0.55);
  game.fpCamera.add(ember);
}

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------
const camera = game.camera;
const eye = new THREE.Vector3(0, groundHeight(0, 0) + 1.7, 0);
let yaw = 0;
let pitch = num('pitch', 9) * (Math.PI / 180);
{
  // Face the light: the sun by day, the moon at night.
  env.update(0, camera, eye);
  const d = sharedUniforms.uSkySunDir.value.y > -0.09 ? sharedUniforms.uSkySunDir.value : sharedUniforms.uMoonDir.value;
  // A little off-axis, so the light sits at a third of the frame rather than dead centre.
  yaw = Math.atan2(-d.x, -d.z) - 13 * (Math.PI / 180);
  if (params.has('yaw')) yaw = num('yaw', 0) * (Math.PI / 180);
}
camera.rotation.order = 'YXZ';

const keys = new Set<string>();
let speed = num('speed', 0);
window.addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'BracketLeft') env.timeOfDay = (env.timeOfDay - 0.01 + 1) % 1;
  if (e.code === 'BracketRight') env.timeOfDay = (env.timeOfDay + 0.01) % 1;
  if (e.code === 'KeyL') env.flash(1);
  const names = Object.keys(WEATHER_PRESETS) as WeatherPresetName[];
  const idx = Number(e.key) - 1;
  if (idx >= 0 && idx < names.length) env.setWeather(WEATHER_PRESETS[names[idx]], 6);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
let dragging = false;
canvas.addEventListener('pointerdown', (e) => {
  dragging = true;
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointerup', () => (dragging = false));
canvas.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  yaw -= e.movementX * 0.004;
  pitch = Math.min(1.4, Math.max(-1.4, pitch - e.movementY * 0.004));
});

const holdFlash = params.get('flash') === '1';
const stormy = weatherName === 'thunderhead' && params.get('flash') !== '0';
let nextStrike = 2.5;
let last = performance.now();
let hudTimer = 0;

const frame = (now: number): void => {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  const move = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  const strafe = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  if (move !== 0 || strafe !== 0) {
    const v = (keys.has('ShiftLeft') ? 18 : 6) * dt;
    eye.x += (-Math.sin(yaw) * move + Math.cos(yaw) * strafe) * v;
    eye.z += (-Math.cos(yaw) * move - Math.sin(yaw) * strafe) * v;
    eye.y = Math.max(groundHeight(eye.x, eye.z), 0) + 1.7;
  }
  camera.position.copy(eye);
  camera.rotation.set(pitch, yaw, 0);
  camera.updateMatrixWorld();

  if (speed !== 0) env.timeOfDay = (env.timeOfDay + (speed * dt) / 60 + 1) % 1;
  if (holdFlash) env.flash(0.85);
  if (stormy && !holdFlash) {
    nextStrike -= dt;
    if (nextStrike <= 0) {
      env.flash(0.6 + 0.4 * Math.random());
      nextStrike = 3 + Math.random() * 7;
    }
  }
  env.update(dt, camera, eye);
  game.render(dt);

  hudTimer -= dt;
  if (hudTimer <= 0) {
    hudTimer = 0.25;
    const info = game.renderer.info.render;
    const hours = env.timeOfDay * 24;
    const hh = String(Math.floor(hours)).padStart(2, '0');
    const mm = String(Math.floor((hours % 1) * 60)).padStart(2, '0');
    hud.textContent = `${hh}:${mm}  sun ${env.sunElevation.toFixed(1)}°  ${weatherName}  ${quality}  ${info.calls} calls  ${(info.triangles / 1000).toFixed(0)}k tris`;
  }
  requestAnimationFrame(frame);
};

const w = window as unknown as { __env: Environment; __renderer: GameRenderer; __ready: boolean };
w.__env = env;
w.__renderer = game;
w.__ready = false;
void game.warmUp().then(() => {
  w.__ready = true;
  last = performance.now();
  requestAnimationFrame(frame);
});
