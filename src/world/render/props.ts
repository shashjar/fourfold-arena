// Props: trees, bushes, reeds, rocks, spires, columns, lanterns… every scattered
// thing in the world data, drawn as instanced meshes.
//
// Each (kind, variant) owns a master list of instances and up to four instanced
// meshes ("bands") that draw a slice of it by camera distance:
//
//   near   close enough to matter to the sun's shadow map: casts shadows
//   mid    the same model without the shadow pass
//   far    trees only: a twenty-triangle stand-in, out to the view distance
//   glow   emissive parts (lantern flames, vent throats), blooming softly
//
// The bands are refilled whenever the camera has moved a few metres. Small props
// have short reaches and shrink into the ground just before they are dropped, so
// nothing pops; landmarks (spires, big trees, boulders, vents) reach the horizon.

import * as THREE from 'three';
import type { Quality } from '../../core/settings';
import { stylizedDepthMaterial, stylizedMaterial } from '../../render/materials';
import { QUALITY } from '../../render/renderer';
import { Region, type IWorldQuery, type PropKind, type WorldData } from '../api';
import { PROP_BASE } from '../gen/props';
import { sampleGrid, type WorldTextures } from './heightmap';
import { buildPropModel } from './propgeo';
import { propLook } from './looks';

type TintMode = 'leaf' | 'pale' | 'rock' | 'plain' | 'flower';
interface Spec {
  /** Distance (m) at which the prop is gone, on High. Infinity: the view distance. */
  reach: number;
  /** Distance at which trees swap to their far stand-in. */
  lod?: number;
  /** Shadow casting: 0 never, 1 on Medium and High, 2 always. */
  cast: 0 | 1 | 2;
  /** Wind sway: strength, height (model units) below which nothing moves, flutter. */
  wind?: readonly [number, number, number];
  tint: TintMode;
  glow?: { color: number; intensity: number };
}

const SPEC: Record<PropKind, Spec> = {
  tree: { reach: Infinity, lod: 150, cast: 2, wind: [1, 2.4, 0.5], tint: 'leaf' },
  treeBroadleaf: { reach: Infinity, lod: 190, cast: 2, wind: [0.8, 2.8, 0.5], tint: 'leaf' },
  treePale: { reach: Infinity, lod: 150, cast: 2, wind: [1.1, 2, 0.6], tint: 'pale' },
  pine: { reach: Infinity, lod: 170, cast: 2, wind: [0.7, 2, 0.3], tint: 'leaf' },
  treeDead: { reach: 600, cast: 2, tint: 'plain' },
  bush: { reach: 190, cast: 1, wind: [1.2, 0.1, 0.8], tint: 'leaf' },
  reedClump: { reach: 150, cast: 0, wind: [3, 0, 0.6], tint: 'leaf' },
  rock: { reach: 120, cast: 0, tint: 'rock' },
  boulder: { reach: 700, cast: 2, tint: 'rock' },
  spire: { reach: Infinity, cast: 2, tint: 'rock' },
  basaltColumn: { reach: 420, cast: 2, tint: 'plain' },
  obsidianShard: { reach: 200, cast: 1, tint: 'plain' },
  stalagmite: { reach: 220, cast: 1, tint: 'plain' },
  bellSmall: { reach: 110, cast: 0, tint: 'plain' },
  windsock: { reach: 500, cast: 1, wind: [3, 5, 1], tint: 'plain' },
  lantern: { reach: 260, cast: 1, tint: 'plain', glow: { color: 0xff9a30, intensity: 2.6 } },
  waystone: { reach: 300, cast: 2, tint: 'rock' },
  ventCone: { reach: Infinity, cast: 2, tint: 'plain', glow: { color: 0xff5a14, intensity: 3 } },
  driftwood: { reach: 150, cast: 0, tint: 'plain' },
  flowerPatch: { reach: 85, cast: 0, wind: [2, 0, 1], tint: 'flower' },
  mushroom: { reach: 75, cast: 0, tint: 'plain', glow: { color: 0x58e8d8, intensity: 1.3 } },
};
const TREE_KINDS: ReadonlySet<PropKind> = new Set<PropKind>(['tree', 'treeBroadleaf', 'treePale', 'pine', 'treeDead']);
const REACH_SCALE: Record<Quality, number> = { low: 0.55, medium: 0.8, high: 1 };
/** Metres the camera travels between refills of the bands. */
const REFILL_STEP = 2.5;

/** Foliage tint by region, multiplied into the model's own greens. */
const LEAF_TINT: Record<number, readonly [number, number, number]> = {
  [Region.Bowl]: [1, 1, 1],
  [Region.Reedcrown]: [1.02, 1, 0.94],
  [Region.Kiln]: [0.86, 0.82, 0.72],
  [Region.Terraces]: [0.9, 1.04, 0.96],
  [Region.Drumhead]: [1.14, 1.0, 0.74],
  [Region.Green]: [1.06, 1.06, 0.88],
};

// ---------------------------------------------------------------------------
// Material: the shared stylized look plus distance fade, ground blending and ember light.
// ---------------------------------------------------------------------------

const PROP_VERTEX_PARS = /* glsl */ `
attribute vec3 aGround;
attribute vec4 aEmber;
attribute float aMask;
uniform vec4 uPropFade;
varying vec3 vPropEmber;
`;
const PROP_VERTEX_COLOR = /* glsl */ `
#include <color_vertex>
vColor.rgb = mix(vColor.rgb, aGround, aMask);
`;
const PROP_VERTEX_FADE = /* glsl */ `
{
  vec3 propOrigin = (modelMatrix * instanceMatrix)[3].xyz;
  float propDist = distance(propOrigin, uCamPos);
  // Shrink into the ground just before the prop is dropped from the band.
  transformed *= 1.0 - smoothstep(uPropFade.x, uPropFade.y, propDist);
  // Light from nearby lava, strongest at the foot; and at night the lamps' own light (see heightmap.ts).
  float propFoot = clamp(1.0 - position.y * uPropFade.z, 0.0, 1.0);
  float propNight = 1.0 - uDayFactor;
  vPropEmber = vec3(1.0, 0.36, 0.07) * (aEmber.a * (0.3 + 0.7 * propFoot))
    + aEmber.rgb * (1.3 * propNight * (0.35 + 0.65 * propNight) * (0.6 + 0.4 * propFoot));
}
#include <project_vertex>
`;
const PROP_FRAGMENT_EMBER = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += vPropEmber * (diffuseColor.rgb * 1.6 + 0.05);
`;

function propOnBeforeCompile(this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer): void {
  const base = this.userData.propBase as (s: THREE.WebGLProgramParametersWithUniforms, r: THREE.WebGLRenderer) => void;
  base.call(this, shader, renderer);
  shader.uniforms.uPropFade = this.userData.propFade as THREE.IUniform;
  shader.vertexShader = shader.vertexShader
    .replace('#include <color_pars_vertex>', `#include <color_pars_vertex>\n${PROP_VERTEX_PARS}`)
    .replace('#include <color_vertex>', PROP_VERTEX_COLOR)
    .replace('#include <project_vertex>', PROP_VERTEX_FADE);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <color_pars_fragment>', '#include <color_pars_fragment>\nvarying vec3 vPropEmber;')
    .replace('#include <emissivemap_fragment>', PROP_FRAGMENT_EMBER);
}
const propCacheKey = (): string => 'stylized-v1-prop3';

function propMaterial(name: string, spec: Spec, height: number, glow: boolean): THREE.MeshLambertMaterial {
  const material = stylizedMaterial({
    name,
    vertexColors: true,
    rim: glow ? 0 : 0.3,
    wind: spec.wind ? { strength: spec.wind[0], base: spec.wind[1], flutter: spec.wind[2] } : undefined,
    emissive: glow && spec.glow ? spec.glow.color : 0x000000,
    emissiveIntensity: glow && spec.glow ? spec.glow.intensity : 1,
  });
  material.userData.propBase = material.onBeforeCompile;
  material.userData.propFade = { value: new THREE.Vector4(1e6, 2e6, 1 / Math.max(height, 0.5), 0) };
  material.onBeforeCompile = propOnBeforeCompile;
  material.customProgramCacheKey = propCacheKey;
  return material;
}

// ---------------------------------------------------------------------------
// Bands
// ---------------------------------------------------------------------------

class Band {
  readonly mesh: THREE.InstancedMesh;
  readonly matrix: Float32Array;
  readonly color: Float32Array;
  readonly ground: Float32Array;
  readonly ember: Float32Array;
  private readonly groundAttr: THREE.InstancedBufferAttribute;
  private readonly emberAttr: THREE.InstancedBufferAttribute;
  count = 0;
  private drawn = -1;

  constructor(source: THREE.BufferGeometry, material: THREE.Material, capacity: number, name: string) {
    // A shallow copy: the vertex data is shared, the per-instance attributes are this band's own.
    const geometry = new THREE.BufferGeometry();
    for (const key of Object.keys(source.attributes)) geometry.setAttribute(key, source.attributes[key]);
    geometry.boundingSphere = source.boundingSphere;
    this.groundAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.emberAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.groundAttr.setUsage(THREE.DynamicDrawUsage);
    this.emberAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aGround', this.groundAttr);
    geometry.setAttribute('aEmber', this.emberAttr);
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.name = name;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.matrix = this.mesh.instanceMatrix.array as Float32Array;
    this.color = this.mesh.instanceColor.array as Float32Array;
    this.ground = this.groundAttr.array as Float32Array;
    this.ember = this.emberAttr.array as Float32Array;
  }

  /** Publish the instances written since the last call. */
  commit(): void {
    if (this.count === 0 && this.drawn === 0) return;
    this.drawn = this.count;
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count === 0) return;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
    this.groundAttr.needsUpdate = true;
    this.emberAttr.needsUpdate = true;
  }

  dispose(): void {
    // Vertex attributes are shared with the model; only the instance buffers are this band's.
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}

interface Group {
  kind: PropKind;
  spec: Spec;
  tree: boolean;
  count: number;
  matrix: Float32Array;
  color: Float32Array;
  ground: Float32Array;
  ember: Float32Array;
  near: Band;
  mid: Band | null;
  far: Band | null;
  glow: Band | null;
}

export class Props {
  readonly group = new THREE.Group();
  /** Instances drawn after the last refill (all bands except glow). */
  visibleInstances = 0;

  private readonly groups: Group[] = [];
  private readonly materials = new Map<string, THREE.MeshLambertMaterial>();
  private readonly glowMaterials: { material: THREE.MeshLambertMaterial; intensity: number }[] = [];
  private readonly depthMaterials: THREE.Material[] = [];
  private readonly models: THREE.BufferGeometry[] = [];
  private readonly camPos = new THREE.Vector3();
  private readonly lastFill = new THREE.Vector3(1e9, 1e9, 1e9);
  private quality: Quality;
  private dirty = true;

  constructor(world: WorldData, query: IWorldQuery, tex: WorldTextures, quality: Quality) {
    this.group.name = 'Props';
    this.quality = quality;

    // Sort the props into (kind, variant) lists.
    const lists = new Map<string, number[]>();
    for (let i = 0; i < world.props.length; i++) {
      const p = world.props[i];
      if (!(p.kind in SPEC)) continue;
      const variant = propLook(world, tex.homeRegion, p, i);
      const key = `${p.kind}:${variant}`;
      const list = lists.get(key);
      if (list) list.push(i);
      else lists.set(key, [i]);
    }

    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), t = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const grid = { size: world.size, res: world.res, cell: world.cell };
    for (const [key, list] of lists) {
      const [kindName, variantName] = key.split(':');
      const kind = kindName as PropKind;
      const variant = Number(variantName);
      const spec = SPEC[kind];
      const model = buildPropModel(kind, variant);
      this.models.push(model.geometry);
      if (model.far) this.models.push(model.far);
      if (model.glow) this.models.push(model.glow);

      const n = list.length;
      const g: Group = {
        kind, spec, tree: TREE_KINDS.has(kind), count: n,
        matrix: new Float32Array(n * 16), color: new Float32Array(n * 3), ground: new Float32Array(n * 3), ember: new Float32Array(n * 4),
        near: new Band(model.geometry, this.material(kind, false), n, `${key} near`),
        mid: spec.cast > 0 ? new Band(model.geometry, this.material(kind, false), n, `${key} mid`) : null,
        far: model.far ? new Band(model.far, this.material(kind, false), n, `${key} far`) : null,
        glow: model.glow ? new Band(model.glow, this.material(kind, true), n, `${key} glow`) : null,
      };
      g.near.mesh.receiveShadow = true;
      if (g.mid) g.mid.mesh.receiveShadow = true;
      if (g.far) g.far.mesh.receiveShadow = true;
      if (spec.wind && spec.cast > 0) {
        const depth = stylizedDepthMaterial(this.material(kind, false));
        this.depthMaterials.push(depth);
        g.near.mesh.customDepthMaterial = depth;
      }
      for (const band of [g.near, g.mid, g.far, g.glow]) if (band) this.group.add(band.mesh);

      for (let k = 0; k < n; k++) {
        const p = world.props[list[k]];
        q.setFromAxisAngle(up, p.yaw);
        m.compose(t.set(p.x, p.y, p.z), q, s.set(p.s, p.s * p.sy, p.s));
        m.toArray(g.matrix, k * 16);
        // Ground colour under the prop, and the tint that ties it to its region.
        const gr = sampleGrid(tex.albedoLinear, 3, 0, grid, p.x, p.z);
        const gg = sampleGrid(tex.albedoLinear, 3, 1, grid, p.x, p.z);
        const gb = sampleGrid(tex.albedoLinear, 3, 2, grid, p.x, p.z);
        g.ground[k * 3] = gr; g.ground[k * 3 + 1] = gg; g.ground[k * 3 + 2] = gb;
        // Lamp light (rgb) and lava light (a) where the prop stands. A prop that glows is not lit by its own pool.
        const lit = spec.glow ? 0 : 1;
        g.ember[k * 4] = lit * sampleGrid(tex.lampLinear, 3, 0, grid, p.x, p.z);
        g.ember[k * 4 + 1] = lit * sampleGrid(tex.lampLinear, 3, 1, grid, p.x, p.z);
        g.ember[k * 4 + 2] = lit * sampleGrid(tex.lampLinear, 3, 2, grid, p.x, p.z);
        g.ember[k * 4 + 3] = sampleGrid(tex.lavaGlow, 1, 0, grid, p.x, p.z);
        let r = 1, gcol = 1, b = 1;
        const v = 0.9 + 0.2 * p.tint;
        if (spec.tint === 'leaf' || spec.tint === 'pale') {
          const region = tex.homeRegion[this.sampleIndex(world, p.x, p.z)];
          const lt = LEAF_TINT[region] ?? LEAF_TINT[Region.Bowl];
          const k2 = spec.tint === 'pale' ? 0.3 : 1;
          // Warm to cool drift from tree to tree.
          const w = p.tint * 2 - 1;
          r = (1 + (lt[0] - 1) * k2) * (1 + 0.1 * w); gcol = (1 + (lt[1] - 1) * k2) * (1 + 0.03 * w); b = (1 + (lt[2] - 1) * k2) * (1 - 0.14 * w);
        } else if (spec.tint === 'rock') {
          r = sampleGrid(tex.cliffLinear, 3, 0, grid, p.x, p.z) * v * 1.05;
          gcol = sampleGrid(tex.cliffLinear, 3, 1, grid, p.x, p.z) * v * 1.05;
          b = sampleGrid(tex.cliffLinear, 3, 2, grid, p.x, p.z) * v * 1.05;
        } else if (spec.tint === 'flower') {
          r = 0.9 + 0.2 * p.tint; gcol = 1; b = 1.1 - 0.2 * p.tint;
        } else {
          r = v; gcol = v; b = v;
        }
        g.color[k * 3] = r; g.color[k * 3 + 1] = gcol; g.color[k * 3 + 2] = b;
      }
      this.groups.push(g);
    }
    void query;
    this.applyQuality();
  }

  private sampleIndex(world: WorldData, x: number, z: number): number {
    const max = world.res - 1;
    const ix = Math.min(max, Math.max(0, Math.round((x + world.size / 2) / world.cell)));
    const iz = Math.min(max, Math.max(0, Math.round((z + world.size / 2) / world.cell)));
    return iz * world.res + ix;
  }

  private material(kind: PropKind, glow: boolean): THREE.MeshLambertMaterial {
    const key = glow ? `${kind}:glow` : kind;
    let material = this.materials.get(key);
    if (!material) {
      material = propMaterial(`Prop ${key}`, SPEC[kind], PROP_BASE[kind].h, glow);
      this.materials.set(key, material);
      const g = SPEC[kind].glow;
      if (glow && g) this.glowMaterials.push({ material, intensity: g.intensity });
    }
    return material;
  }

  private reach(kind: PropKind): number {
    const view = QUALITY[this.quality].viewDistance;
    return Math.min(SPEC[kind].reach * REACH_SCALE[this.quality], view);
  }

  private applyQuality(): void {
    const low = this.quality === 'low';
    for (const [key, material] of this.materials) {
      const kind = key.split(':')[0] as PropKind;
      const reach = this.reach(kind);
      const fade = (material.userData.propFade as { value: THREE.Vector4 }).value;
      fade.x = reach * 0.86;
      fade.y = reach;
    }
    for (const g of this.groups) g.near.mesh.castShadow = g.spec.cast === 2 || (g.spec.cast === 1 && !low);
    this.dirty = true;
  }

  setQuality(quality: Quality): void {
    if (quality === this.quality) return;
    this.quality = quality;
    this.applyQuality();
  }

  /** `day` is the shared day factor: glows burn brighter in the dark. */
  update(camera: THREE.Camera, day: number): void {
    for (let i = 0; i < this.glowMaterials.length; i++) {
      const glow = this.glowMaterials[i];
      glow.material.emissiveIntensity = glow.intensity * (1.7 - 0.7 * day);
    }
    const cam = this.camPos.setFromMatrixPosition(camera.matrixWorld);
    if (!this.dirty && cam.distanceToSquared(this.lastFill) < REFILL_STEP * REFILL_STEP) return;
    this.dirty = false;
    this.lastFill.copy(cam);
    this.refill(cam);
  }

  private refill(cam: THREE.Vector3): void {
    const preset = QUALITY[this.quality];
    const shadowEdge = preset.shadowDistance + 10;
    const margin = REFILL_STEP + 0.5;
    let trees = 0;
    let visible = 0;
    for (let gi = 0; gi < this.groups.length; gi++) {
      const g = this.groups[gi];
      const reach = this.reach(g.kind) + margin;
      const lod = g.far ? (g.spec.lod ?? Infinity) * REACH_SCALE[this.quality] : Infinity;
      const casts = g.near.mesh.castShadow;
      const near = g.near, mid = g.mid, far = g.far, glow = g.glow;
      near.count = 0;
      if (mid) mid.count = 0;
      if (far) far.count = 0;
      if (glow) glow.count = 0;
      const src = g.matrix;
      for (let i = 0; i < g.count; i++) {
        const o = i * 16;
        const dx = src[o + 12] - cam.x, dy = src[o + 13] - cam.y, dz = src[o + 14] - cam.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > reach * reach) continue;
        let band: Band;
        if (d2 > lod * lod && far) {
          if (trees >= preset.treeInstances) continue;
          band = far;
        } else if (mid && (!casts || d2 > shadowEdge * shadowEdge)) band = mid;
        else band = near;
        if (g.tree) trees++;
        this.copy(g, i, band);
        if (glow) this.copy(g, i, glow);
        visible++;
      }
      near.commit();
      if (mid) mid.commit();
      if (far) far.commit();
      if (glow) glow.commit();
    }
    this.visibleInstances = visible;
  }

  private copy(g: Group, i: number, band: Band): void {
    const k = band.count++;
    const so = i * 16, to = k * 16;
    const sm = g.matrix, tm = band.matrix;
    for (let j = 0; j < 16; j++) tm[to + j] = sm[so + j];
    const s3 = i * 3, t3 = k * 3;
    band.color[t3] = g.color[s3]; band.color[t3 + 1] = g.color[s3 + 1]; band.color[t3 + 2] = g.color[s3 + 2];
    band.ground[t3] = g.ground[s3]; band.ground[t3 + 1] = g.ground[s3 + 1]; band.ground[t3 + 2] = g.ground[s3 + 2];
    const s4 = i * 4, t4 = k * 4;
    band.ember[t4] = g.ember[s4]; band.ember[t4 + 1] = g.ember[s4 + 1]; band.ember[t4 + 2] = g.ember[s4 + 2]; band.ember[t4 + 3] = g.ember[s4 + 3];
  }

  dispose(): void {
    for (const g of this.groups) {
      g.near.dispose();
      g.mid?.dispose();
      g.far?.dispose();
      g.glow?.dispose();
    }
    for (const model of this.models) model.dispose();
    for (const material of this.materials.values()) material.dispose();
    for (const material of this.depthMaterials) material.dispose();
    this.groups.length = 0;
    this.group.removeFromParent();
  }
}
