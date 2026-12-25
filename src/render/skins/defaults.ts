// Fallback skins: how anything looks and sounds before its own skin exists.
//
// One look per element for projectiles (bolts and ground-hugging waves), zones,
// constructs and cast effects, plus the shared ground telegraphs. Fighter
// authors can reuse the pieces: `boltView`, `waveView`, `zoneView`, `stoneView`,
// `veilView` and `castView` take the same arguments as a skin and return a view.

import * as THREE from 'three';
import type { LoopHandle } from '../../audio';
import { v3, type Vec3 } from '../../core/math';
import type { Construct, Cue, ElementId, Projectile, RemoveReason, Zone } from '../../sim/types';
import type { Surface } from '../../world/api';
import { acquireStone, releaseStone, type StoneGeometry } from '../combat/stonework';
import { GLSL_STYLIZED, stylizedMaterial, withShared } from '../materials';
import { RENDER_ORDER } from '../shared';
import {
  EFFECT_MATERIALS as MAT,
  type DecalKind, type EffectParams, type LightHandle, type MeshEffectDef, type MeshEffectHandle, type ParticleDef,
  type ParticleEmitter, type ParticleOverrides, type ParticlePreset, type RibbonHandle, type Vfx,
} from '../vfx';
import {
  setSkinFallbacks,
  type ActionEvent, type ActionSkin, type ActionView, type ConstructSkin, type ConstructView, type CueSkin, type EntityView, type FxCtx,
  type ProjectileSkin, type ZoneSkin,
} from './api';
import {
  PALETTE, SIGNAL, UP, castSound, chunks, fitToEye, flashAt, impactSound, poseIsLegs, poseSide, puff, rand01, ring, setV, sfx, sfxLoop,
  slotWeight, stamp, unit, vfxElement,
} from './util';

const FORWARD: Readonly<Vec3> = Object.freeze({ x: 0, y: 0, z: -1 });
const tA = v3(), tB = v3(), tC = v3();

type GeoName = 'teardrop' | 'blob' | 'sphere' | 'hexPrism' | 'rock' | 'swirl' | 'dome' | 'crescent';
function geoOf(vfx: Vfx, name: GeoName, seed: number): THREE.BufferGeometry {
  switch (name) {
    case 'teardrop': return vfx.geo.teardrop;
    case 'blob': return vfx.geo.blob;
    case 'hexPrism': return vfx.geo.hexPrism;
    case 'rock': return vfx.geo.rocks[Math.abs(seed) % vfx.geo.rocks.length];
    case 'swirl': return vfx.geo.swirl;
    case 'dome': return vfx.geo.dome;
    case 'crescent': return vfx.geo.crescent;
    default: return vfx.geo.sphereLow;
  }
}

const lerp2 = (v: number | readonly [number, number], t: number): number => (typeof v === 'number' ? v : v[0] + (v[1] - v[0]) * t);

// ===========================================================================
// Projectiles: bolts
// ===========================================================================

interface MeshPart { geo: GeoName; mat: EffectParams; scale: number; shape?: Vec3; spin?: number }
interface BoltStyle {
  core: MeshPart;
  shell?: MeshPart;
  trail?: { width: number; life: number; color: number; coreColor?: number; intensity?: number; opaque?: number; alpha?: number; softness?: number };
  emit: readonly (readonly [ParticlePreset, number])[];
  light?: { color: number; intensity: number; distance: number; flicker?: number };
  decal: DecalKind;
}

const BOLT: Record<ElementId, BoltStyle> = {
  fire: {
    core: { geo: 'blob', mat: MAT.fireCore, scale: 0.78, spin: 3 },
    shell: { geo: 'teardrop', mat: { ...MAT.flame, scroll: [0, -2.6], intensity: 1.7 }, scale: 1.25, shape: v3(1, 1, 1.1) },
    trail: { width: 1.9, life: 0.32, color: PALETTE.fire.body, coreColor: PALETTE.fire.core, intensity: 2.2 },
    emit: [['embers', 30], ['smokePuff', 12]],
    light: { color: 0xff9a3c, intensity: 34, distance: 8, flicker: 0.35 },
    decal: 'scorch',
  },
  water: {
    core: { geo: 'blob', mat: MAT.water, scale: 0.95, spin: 2 },
    shell: { geo: 'teardrop', mat: { ...MAT.waterSheet, tile: [3, 1] }, scale: 1.12, shape: v3(1, 1, 1.05) },
    trail: { width: 1.4, life: 0.26, color: PALETTE.water.body, coreColor: PALETTE.water.core, intensity: 1, opaque: 0.8 },
    emit: [['droplets', 30], ['mist', 6]],
    decal: 'wet',
  },
  ice: {
    core: { geo: 'hexPrism', mat: MAT.ice, scale: 0.62, shape: v3(1, 1, 4.2), spin: 4 },
    shell: { geo: 'sphere', mat: { element: 'ice', intensity: 1.3, alpha: 0.4, rim: 1.6, tile: [2, 2], softness: 0.5, heat: 2, heatBias: 0.3 }, scale: 1.15 },
    trail: { width: 1.0, life: 0.36, color: PALETTE.ice.body, coreColor: 0xffffff, intensity: 1.5 },
    emit: [['frostPuff', 16], ['snow', 22]],
    light: { color: 0xa9e4f2, intensity: 16, distance: 6 },
    decal: 'frost',
  },
  earth: {
    core: { geo: 'rock', mat: MAT.rock, scale: 1.0, spin: 7 },
    trail: { width: 1.5, life: 0.34, color: PALETTE.earth.aux, coreColor: PALETTE.earth.core, intensity: 0.85, opaque: 1, softness: 0.4 },
    emit: [['dust', 26], ['pebbles', 6]],
    decal: 'crack',
  },
  air: {
    core: { geo: 'sphere', mat: { ...MAT.airShell, alpha: 0.5 }, scale: 0.95 },
    shell: { geo: 'swirl', mat: MAT.airLine, scale: 1.7, spin: 16 },
    trail: { width: 1.5, life: 0.34, color: 0xffffff, coreColor: 0xffffff, intensity: 1.25, alpha: 0.75, softness: 0.08 },
    emit: [['airWisp', 24]],
    decal: 'dustMark',
  },
  lightning: {
    core: { geo: 'blob', mat: MAT.plasma, scale: 0.8, spin: 9 },
    trail: { width: 1.3, life: 0.2, color: PALETTE.lightning.body, coreColor: 0xffffff, intensity: 3 },
    emit: [['lightningSparks', 34], ['ions', 10]],
    light: { color: 0xb8a6ff, intensity: 40, distance: 9, flicker: 0.6 },
    decal: 'glowCrack',
  },
  steam: {
    core: { geo: 'blob', mat: MAT.steam, scale: 1.1, spin: 1.5 },
    trail: { width: 1.7, life: 0.5, color: PALETTE.steam.body, intensity: 0.9, opaque: 0.7, softness: 0.5 },
    emit: [['steam', 30]],
    decal: 'wet',
  },
  neutral: {
    core: { geo: 'sphere', mat: MAT.force, scale: 0.85 },
    shell: { geo: 'teardrop', mat: { ...MAT.force, alpha: 0.55 }, scale: 1.1 },
    trail: { width: 1.2, life: 0.25, color: PALETTE.neutral.body, coreColor: 0xffffff, intensity: 1.6 },
    emit: [['glowMotes', 14]],
    decal: 'dustMark',
  },
};

/** Presets made of soft cloud puffs, which need taming when shed continuously by something small. */
const CLOUDY: ReadonlySet<ParticlePreset> = new Set<ParticlePreset>(['smokePuff', 'smokeDark', 'dust', 'mist', 'steam', 'frostPuff']);
const TRAIL_PUFF: ParticleOverrides = { life: [0.32, 0.62], sizeEnd: 1.9, speed: [0.1, 0.5], jitter: 0.05, fadeIn: 0.04 };

const WAVE_PUFF: ParticleOverrides = { life: [0.5, 1.0], sizeEnd: 2.0, speed: [0.3, 1.2], fadeIn: 0.05 };

/** Visual radius of a projectile: its collision radius, never tiny, swollen by charge. */
export const projectileSize = (p: Projectile): number => Math.max(0.16, p.radius) * (1 + 0.4 * p.charge);

const GROW_TIME = 0.16;
function meshPart(vfx: Vfx, part: MeshPart, r: number, p: Projectile, dir: Vec3): MeshEffectHandle {
  // scale 1: the view sets the size itself (`setScale` multiplies the definition's scale)
  const h = vfx.meshEffect({
    geometry: geoOf(vfx, part.geo, p.id), material: part.mat, position: p.pos, direction: dir,
    scale: 1, shape: part.shape, spin: part.spin, roll: rand01(p.id, 3) * 6.283, life: Infinity, intro: 0.06,
  });
  h.setScale(r * part.scale * 0.3);
  return h;
}

/** Shared ending of a projectile: the right burst, mark and sound for why it ended. */
function projectileEnding(
  fx: FxCtx, p: Projectile, el: ElementId, reason: RemoveReason, pos: Vec3, normal: Vec3 | null, r: number, dir: Vec3, decal: DecalKind,
): void {
  const vfx = fx.vfx, ve = vfxElement(el);
  const pal = PALETTE[el];
  const heavy = (p.def.hit.weight ?? 'light') !== 'light' || p.charge > 0.5;
  const back = setV(tA, -dir.x, -dir.y, -dir.z);
  const n = normal ?? back;
  const explode = p.def.explode;
  const big = r / 0.25;
  if ((reason === 'hit' || reason === 'world') && explode) {
    const rad = lerp2(explode.radius as number | readonly [number, number], p.charge);
    vfx.explosion(ve, pos, fitToEye(pos, Math.max(0.5, rad / 1.6), 0.25, 0.05));
    sfx(fx.audio, `${el}.explode`, pos, Math.min(1.4, 0.7 + rad * 0.12));
    fx.feel.shake(Math.min(1, 0.25 + rad * 0.12), pos);
    if (pos.y - fx.ground(pos.x, pos.z) < 1.2) stamp(vfx, decal, pos, rad * 0.8, 9, el === 'lightning' ? pal.body : undefined);
    return;
  }
  switch (reason) {
    case 'world': {
      vfx.impact(ve, pos, n, fitToEye(pos, Math.min(3, big * (heavy ? 1.5 : 1.1)), 0.35, 0.08));
      sfx(fx.audio, impactSound(el, heavy ? 'heavy' : 'light'), pos, 0.9);
      if (n.y > 0.45 || pos.y - fx.ground(pos.x, pos.z) < 0.5) stamp(vfx, decal, pos, Math.max(0.5, r * 3.2), 8, el === 'lightning' ? pal.body : undefined);
      if (heavy) fx.feel.shake(0.3, pos);
      break;
    }
    case 'hit':
      // the hit itself draws the element impact at the hit point: here only the projectile bursting
      flashAt(vfx, pos, r * 2.4, pal.core, 0.08, false);
      puff(vfx, 'hitSparks', pos, fitToEye(pos, big, 0.5, 0.2), pal.body, 0.7, back);
      break;
    case 'turned':
      flashAt(vfx, pos, r * 2.5, 0xffffff, 0.1, false);
      ring(vfx, pos, fitToEye(pos, r * 5, 0.8, 0.2), pal.core, 0.25, 3, 0, back);
      break;
    case 'destroyed':
    case 'reaction':
      puff(vfx, el === 'earth' ? 'dust' : el === 'fire' ? 'smokePuff' : el === 'water' ? 'mist' : el === 'ice' ? 'frostPuff' : 'airPuff', pos, big, undefined, 1);
      puff(vfx, 'hitSparks', pos, big * 0.8, pal.body, 0.5);
      break;
    case 'expire':
      puff(vfx, el === 'earth' ? 'dust' : el === 'fire' ? 'embers' : el === 'water' ? 'droplets' : el === 'ice' ? 'snow' : el === 'air' ? 'airWisp' : 'glowMotes', pos, big * 0.8, el === 'neutral' || el === 'lightning' ? pal.body : undefined, 0.6);
      break;
    default:
      break;
  }
}

class BoltView implements EntityView<Projectile> {
  private readonly core: MeshEffectHandle;
  private readonly shell: MeshEffectHandle | null;
  private readonly trail: RibbonHandle | null;
  private readonly em: ParticleEmitter[] = [];
  private readonly light: LightHandle | null;
  private readonly loop: LoopHandle;
  private readonly r: number;
  private readonly dir: Vec3 = v3(0, 0, -1);
  private readonly style: BoltStyle;
  private readonly rates: number[] = [];
  private lightPower = 0;
  private grown = 0;

  constructor(private readonly fx: FxCtx, p: Projectile, private readonly el: ElementId) {
    const st = this.style = BOLT[el];
    const vfx = fx.vfx;
    const r = this.r = projectileSize(p);
    unit(p.vel, this.dir, FORWARD);
    this.core = meshPart(vfx, st.core, r, p, this.dir);
    this.shell = st.shell ? meshPart(vfx, st.shell, r, p, this.dir) : null;
    const t = st.trail;
    this.trail = t
      ? vfx.ribbon({ width: r * t.width, life: t.life, color: t.color, coreColor: t.coreColor, intensity: t.intensity, opaque: t.opaque, alpha: t.alpha, softness: t.softness })
      : null;
    const size = Math.min(2.2, r / 0.22);
    for (const [preset, rate] of st.emit) {
      // what a bolt sheds stays close to its path: small puffs that are gone in half a second
      const e = CLOUDY.has(preset) ? vfx.emitter(preset, { ...TRAIL_PUFF, scale: 0.34 + 0.2 * size }) : vfx.emitter(preset, { scale: 0.6 + 0.4 * size });
      this.rates.push(rate * (0.6 + 0.4 * size));
      e.rate = 0;
      e.position.set(p.pos.x, p.pos.y, p.pos.z);
      this.em.push(e);
    }
    const l = st.light;
    this.lightPower = l ? l.intensity * (0.6 + 0.3 * size) : 0;
    this.light = l ? vfx.light({ pos: p.pos, color: l.color, intensity: 0.01, distance: l.distance, life: Infinity, decay: 0, flicker: l.flicker }) : null;
    this.loop = sfxLoop(fx.audio, `${el}.travel`, p.pos, Math.min(1, 0.45 + 0.25 * size));
  }

  update(_dt: number, p: Projectile): void {
    const pos = p.pos;
    unit(p.vel, this.dir, this.dir);
    this.core.setPosition(pos);
    this.core.setDirection(this.dir);
    if (this.shell) { this.shell.setPosition(pos); this.shell.setDirection(this.dir); }
    // the trail starts once it is clear of the hand (a full-width ribbon at arm's length would blind the thrower)
    if (this.grown >= 1) this.trail?.push(pos);
    const em = this.em;
    for (let i = 0; i < em.length; i++) {
      em[i].position.set(pos.x, pos.y, pos.z);
      em[i].velocity.set(p.vel.x * 0.25, p.vel.y * 0.25, p.vel.z * 0.25);
    }
    this.light?.setPosition(pos);
    this.loop.setPos(pos);
    // it leaves the hand small and swells to full size over its first moments (a big one would fill the thrower's view)
    if (this.grown < 1) {
      const g = this.grown = Math.min(1, (this.fx.time - p.born) / GROW_TIME);
      const k = 0.3 + 0.7 * g * g;
      this.core.setScale(this.r * this.style.core.scale * k);
      if (this.shell && this.style.shell) this.shell.setScale(this.r * this.style.shell.scale * k);
      for (let i = 0; i < em.length; i++) em[i].rate = this.rates[i] * g;
      this.light?.setIntensity(this.lightPower * g * g);
    }
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null, _surface: Surface | null, p?: Projectile): void {
    this.core.stop(reason === 'cancel' || reason === 'expire' ? 0.22 : 0.08);
    this.shell?.stop(reason === 'cancel' || reason === 'expire' ? 0.25 : 0.12);
    this.trail?.end();
    for (let i = 0; i < this.em.length; i++) this.em[i].stop();
    this.light?.stop(0.2);
    this.loop.stop(0.08);
    if (p) projectileEnding(this.fx, p, this.el, reason, pos, normal, this.r, this.dir, this.style.decal);
  }
}

/** The fallback look of a flying projectile for an element. */
export function boltView(fx: FxCtx, p: Projectile, el: ElementId = p.def.element): EntityView<Projectile> {
  const view = new BoltView(fx, p, el);
  return { update: (dt, q) => view.update(dt, q), end: (reason, pos, normal, surface) => view.end(reason, pos, normal, surface, p) };
}

// ===========================================================================
// Projectiles: waves that roll along the ground
// ===========================================================================

interface WaveStyle {
  /** Things that burst out of the ground along the front. */
  spike?: { geo: GeoName; mat: EffectParams; life: number; tall: number; wide: number; lean: number; flip?: boolean };
  /** A body that travels with the front. */
  crest?: { mat: EffectParams; shape: Vec3 };
  emit: readonly (readonly [ParticlePreset, number])[];
  decal: DecalKind;
  /** Lines drawn along the ground behind the front: `width` × the wave's radius each, at `spread` × the radius either side (0: one line down the middle). */
  trail?: { color: number; opaque: number; intensity: number; width: number; spread: number; life: number; softness: number };
  light?: { color: number; intensity: number };
}

const SPIKE_SCALE: readonly number[] = [0, 1.12, 1, 1, 0.92, 0.55, 0];
const FLAME_SCALE: readonly number[] = [0.2, 1.15, 1, 0.75, 0.3];

const WAVE: Record<ElementId, WaveStyle> = {
  fire: {
    spike: { geo: 'teardrop', mat: { ...MAT.flame, scroll: [0, 2.8], intensity: 1.8 }, life: 0.5, tall: 0.62, wide: 0.5, lean: 0.25, flip: true },
    emit: [['flameLick', 46], ['embers', 22], ['smokeDark', 6]],
    decal: 'scorch',
    light: { color: 0xff9a3c, intensity: 70 },
  },
  water: {
    crest: { mat: { ...MAT.water, scroll: [0.2, -1.4] }, shape: v3(1.6, 0.95, 0.85) },
    emit: [['splash', 34], ['droplets', 30], ['mist', 12]],
    decal: 'wet',
    trail: { color: PALETTE.water.aux, opaque: 0.85, intensity: 1.1, width: 0.3, spread: 0.8, life: 0.7, softness: 0.12 },
  },
  ice: {
    spike: { geo: 'hexPrism', mat: MAT.ice, life: 0.95, tall: 1.5, wide: 0.3, lean: 0.55 },
    emit: [['frostPuff', 24], ['snow', 18]],
    decal: 'frost',
    light: { color: 0xa9e4f2, intensity: 18 },
  },
  earth: {
    spike: { geo: 'rock', mat: MAT.rock, life: 0.75, tall: 0.95, wide: 0.75, lean: 0.3 },
    emit: [['dust', 44], ['pebbles', 14]],
    decal: 'crack',
  },
  air: {
    crest: { mat: { ...MAT.airShell, alpha: 0.5 }, shape: v3(1.5, 1, 0.8) },
    emit: [['airWisp', 40], ['dust', 22], ['leaves', 5]],
    decal: 'dustMark',
    trail: { color: 0xffffff, opaque: 0, intensity: 1.3, width: 0.2, spread: 0.75, life: 0.5, softness: 0.08 },
  },
  lightning: {
    emit: [['lightningSparks', 44], ['ions', 16]],
    decal: 'glowCrack',
    trail: { color: PALETTE.lightning.body, opaque: 0, intensity: 3.2, width: 0.22, spread: 0, life: 0.35, softness: 0.1 },
    light: { color: 0xb8a6ff, intensity: 80 },
  },
  steam: {
    crest: { mat: MAT.steam, shape: v3(1.5, 1, 1) },
    emit: [['steam', 44]],
    decal: 'wet',
  },
  neutral: {
    crest: { mat: MAT.force, shape: v3(1.5, 0.9, 0.8) },
    emit: [['dust', 30], ['glowMotes', 10]],
    decal: 'dustMark',
  },
};

// One reusable description for the things a wave throws up: filled in and spawned from update().
const spikeDir = v3();
const spikePos = v3();
const spikeShape = v3(1, 1, 1);
const spikeDef: MeshEffectDef = { geometry: null as unknown as THREE.BufferGeometry, material: MAT.rock, position: spikePos, direction: spikeDir, shape: spikeShape, scale: SPIKE_SCALE, life: 0.7, roll: 0 };

class WaveView implements EntityView<Projectile> {
  private readonly crest: MeshEffectHandle | null;
  private readonly trail: RibbonHandle | null;
  private readonly trail2: RibbonHandle | null;
  private readonly em: ParticleEmitter[] = [];
  private readonly light: LightHandle | null;
  private readonly loop: LoopHandle;
  private readonly r: number;
  private readonly dir: Vec3 = v3(0, 0, -1);
  private readonly at: Vec3 = v3();
  private readonly style: WaveStyle;
  private sinceSpike = 1e3;
  private sinceDecal = 1e3;
  private count = 0;
  private prevX: number;
  private prevZ: number;

  constructor(private readonly fx: FxCtx, p: Projectile, private readonly el: ElementId) {
    const st = this.style = WAVE[el];
    const vfx = fx.vfx;
    const r = this.r = Math.max(0.5, projectileSize(p));
    unit(setV(tA, p.vel.x, 0, p.vel.z), this.dir, FORWARD);
    this.prevX = p.pos.x; this.prevZ = p.pos.z;
    this.place(p);
    this.crest = st.crest
      ? vfx.meshEffect({ geometry: vfx.geo.dome, material: st.crest.mat, position: this.at, direction: this.dir, shape: st.crest.shape, scale: [r * 0.3, r, 'outBack'], life: Infinity, intro: 0.12 })
      : null;
    const t = st.trail;
    this.trail = t ? vfx.ribbon({ width: r * t.width, life: t.life, color: t.color, coreColor: 0xffffff, opaque: t.opaque, intensity: t.intensity, softness: t.softness }) : null;
    this.trail2 = t && t.spread > 0 ? vfx.ribbon({ width: r * t.width, life: t.life, color: t.color, coreColor: 0xffffff, opaque: t.opaque, intensity: t.intensity, softness: t.softness }) : null;
    const size = Math.min(2.4, r / 0.6);
    for (const [preset, rate] of st.emit) {
      const e = CLOUDY.has(preset)
        ? vfx.emitter(preset, { ...WAVE_PUFF, scale: 0.45 + 0.3 * size, jitter: r * 0.6 })
        : vfx.emitter(preset, { scale: 0.7 + 0.4 * size, jitter: r * 0.7 });
      e.rate = rate * (0.6 + 0.5 * size);
      e.position.set(this.at.x, this.at.y + 0.15, this.at.z);
      this.em.push(e);
    }
    this.light = st.light ? vfx.light({ pos: this.at, color: st.light.color, intensity: st.light.intensity, distance: 8 + r * 3, life: Infinity, decay: 0, flicker: 0.4 }) : null;
    this.loop = sfxLoop(fx.audio, `${el}.travel`, this.at, 0.9, 0.8);
  }

  private place(p: Projectile): void {
    setV(this.at, p.pos.x, this.fx.ground(p.pos.x, p.pos.z), p.pos.z);
  }

  update(_dt: number, p: Projectile): void {
    const fx = this.fx, vfx = fx.vfx, st = this.style, r = this.r;
    unit(setV(tA, p.vel.x, 0, p.vel.z), this.dir, this.dir);
    this.place(p);
    const at = this.at, dir = this.dir;
    const moved = Math.hypot(p.pos.x - this.prevX, p.pos.z - this.prevZ);
    this.prevX = p.pos.x; this.prevZ = p.pos.z;
    this.sinceSpike += moved;
    this.sinceDecal += moved;

    if (this.crest) {
      setV(tB, at.x, at.y - r * 0.12, at.z);
      this.crest.setPosition(tB);
      this.crest.setDirection(dir);
    }
    if (this.trail) {
      const off = st.trail!.spread * r;
      // lightning crawls: its single line jitters from side to side
      const wob = off > 0 ? off : (rand01(p.id, this.count + ((fx.time * 30) | 0)) - 0.5) * r * 0.9;
      setV(tB, at.x - dir.z * wob, at.y + 0.1, at.z + dir.x * wob);
      this.trail.push(tB);
      if (this.trail2) { setV(tB, at.x + dir.z * off, at.y + 0.1, at.z - dir.x * off); this.trail2.push(tB); }
    }
    for (let i = 0; i < this.em.length; i++) {
      const e = this.em[i];
      e.position.set(at.x, at.y + 0.15, at.z);
      e.velocity.set(p.vel.x * 0.3, 0, p.vel.z * 0.3);
    }
    this.light?.setPosition(setV(tB, at.x, at.y + 0.6, at.z));
    this.loop.setPos(at);

    const sp = st.spike;
    const step = sp ? Math.max(0.3, r * 0.42) : 1e9;
    while (sp && this.sinceSpike >= step) {
      this.sinceSpike = this.sinceSpike >= step * 4 ? 0 : this.sinceSpike - step;
      const k = this.count++;
      // alternate left and right of the path so the wave has a width
      const side = ((k % 3) - 1) * r * 0.62 + (rand01(p.id, k) - 0.5) * r * 0.3;
      const lead = (rand01(p.id, k + 91) - 0.5) * r * 0.4;
      const sx = at.x + dir.x * lead - dir.z * side, sz = at.z + dir.z * lead + dir.x * side;
      const size = r * (0.75 + 0.5 * rand01(p.id, k + 17));
      setV(spikePos, sx, fx.ground(sx, sz) - (sp.flip ? -size * sp.tall * 0.9 : size * 0.12), sz);
      const lean = sp.lean * (0.6 + 0.8 * rand01(p.id, k + 5));
      if (sp.flip) setV(spikeDir, -dir.x * lean, -1, -dir.z * lean); else setV(spikeDir, dir.x * lean - dir.z * (rand01(p.id, k + 7) - 0.5) * 0.4, 1, dir.z * lean + dir.x * (rand01(p.id, k + 7) - 0.5) * 0.4);
      setV(spikeShape, sp.wide, sp.wide, sp.tall);
      spikeDef.geometry = geoOf(vfx, sp.geo, k);
      spikeDef.material = sp.mat;
      spikeDef.scale = sp.flip ? FLAME_SCALE : SPIKE_SCALE;
      spikeDef.life = sp.life * (0.85 + 0.3 * rand01(p.id, k + 29));
      spikeDef.roll = rand01(p.id, k + 41) * 6.283;
      vfx.meshEffect(spikeDef).setScale(size);
    }
    if (this.sinceDecal >= r * 1.3) {
      this.sinceDecal = 0;
      stamp(vfx, st.decal, at, r * 1.25, 7, this.el === 'lightning' ? PALETTE.lightning.body : undefined, 0.85);
    }
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null, _surface: Surface | null, p?: Projectile): void {
    this.crest?.stop(0.25);
    this.trail?.end();
    this.trail2?.end();
    for (let i = 0; i < this.em.length; i++) this.em[i].stop();
    this.light?.stop(0.25);
    this.loop.stop(0.15);
    if (!p) return;
    const fx = this.fx, r = this.r;
    const gp = setV(tC, pos.x, Math.max(pos.y, fx.ground(pos.x, pos.z)) + 0.2, pos.z);
    if (reason === 'world' || reason === 'hit') {
      if (p.def.explode) { projectileEnding(fx, p, this.el, reason, gp, normal, r, this.dir, this.style.decal); return; }
      fx.vfx.impact(vfxElement(this.el), gp, normal ?? setV(tA, -this.dir.x, 0.4, -this.dir.z), Math.min(3.2, r * (reason === 'world' ? 2.2 : 1.2)));
      if (reason === 'world') {
        sfx(fx.audio, impactSound(this.el, 'heavy'), gp, 0.9);
        fx.feel.shake(0.3, gp);
      }
    } else if (reason !== 'cancel') {
      projectileEnding(fx, p, this.el, reason, gp, normal, r * 0.6, this.dir, this.style.decal);
    }
  }
}

/** The fallback look of a ground-hugging wave for an element. */
export function waveView(fx: FxCtx, p: Projectile, el: ElementId = p.def.element): EntityView<Projectile> {
  const view = new WaveView(fx, p, el);
  return { update: (dt, q) => view.update(dt, q), end: (reason, pos, normal, surface) => view.end(reason, pos, normal, surface, p) };
}

// ===========================================================================
// Zones
// ===========================================================================

interface ZoneStyle {
  /** [preset, particles per second per square metre]. */
  fill: readonly (readonly [ParticlePreset, number])[];
  decal: DecalKind;
  decalColor?: number;
  curtain: EffectParams;
  light?: number;
}

const curtain = (p: EffectParams): EffectParams => ({ tile: [6, 1], softness: 0.35, fadeUV: [0, 0, 0.04, 0.75], side: 'double', ...p });

const ZONE: Record<ElementId, ZoneStyle> = {
  fire: { fill: [['flameLick', 2.6], ['embers', 1.2]], decal: 'scorch', curtain: curtain({ ...MAT.flame, scroll: [0.1, -1.6], alpha: 0.85 }), light: 0xff9a3c },
  water: { fill: [['droplets', 1.1], ['mist', 0.4], ['ripple', 0.5]], decal: 'wet', curtain: curtain({ element: 'water', intensity: 1, alpha: 0.75, opaque: 0.35, scroll: [0.15, -0.5], heat: 1.3, heatBias: -0.05 }) },
  ice: { fill: [['snow', 2.2], ['frostPuff', 0.3]], decal: 'frost', curtain: curtain({ element: 'ice', intensity: 1, alpha: 0.7, opaque: 0.25, scroll: [0.05, -0.25], heat: 1.4, heatBias: 0 }) },
  earth: { fill: [['dust', 0.7], ['pebbles', 0.25]], decal: 'dustMark', decalColor: PALETTE.earth.edge, curtain: curtain({ color: PALETTE.earth.body, intensity: 0.9, alpha: 0.75, opaque: 0.8, lit: 0.8, scroll: [0.08, -0.4] }) },
  air: { fill: [['airWisp', 1.5], ['leaves', 0.2]], decal: 'dustMark', curtain: curtain({ element: 'air', intensity: 1.1, alpha: 0.35, scroll: [0.8, -0.3], tile: [4, 1], softness: 0.12, heat: 1.2, heatBias: -0.2 }) },
  lightning: { fill: [['ions', 1.4], ['lightningSparks', 0.9]], decal: 'rune', decalColor: PALETTE.lightning.body, curtain: curtain({ ...MAT.plasma, intensity: 1.5, alpha: 0.6, displace: 0, heat: 1.2, heatBias: -0.15 }), light: 0xb8a6ff },
  steam: { fill: [['steam', 1.1]], decal: 'wet', curtain: curtain({ element: 'steam', intensity: 1, alpha: 0.4, opaque: 0.5, lit: 0.6, scroll: [0.05, -0.4] }) },
  neutral: { fill: [['glowMotes', 0.9]], decal: 'rune', decalColor: PALETTE.neutral.edge, curtain: curtain({ ...MAT.force, alpha: 0.5, displace: 0, heat: 1, heatBias: -0.35 }) },
};
/** Colour of a zone's edge line and floor wash. */
const ZONE_TONE: Record<ElementId, number> = {
  fire: 0xff6a1c, water: 0x1f9cc8, ice: 0x7fd4ee, earth: 0xb07a3c, air: 0xbfeedd, lightning: 0x8f72ff, steam: 0xd4e0e4, neutral: 0xe6c878,
};

/** Thick, sunlit, occluding puffs: the body of a cloud you cannot see through. */
export const CLOUD_PUFF: ParticleDef = {
  shape: 'smoke', rate: 16, life: [2.4, 3.6], size: [2.4, 3.6], sizeEnd: 1.3, speed: [0.05, 0.35], spread: Math.PI, drag: 0.9, gravity: -0.015,
  turbulence: 0.55, turbulenceFreq: 0.45, wind: 0.12, color: 0xffffff, colorEnd: 0xe6e9ea, alpha: 0.95, fadeIn: 0.16, fadeOut: 0.42, opaque: 1, lit: 0.85,
  spin: [0.08, 0.35], variance: 0.1,
};
/** Thin bright streaks that show which way a current pushes. */
export const FLOW_STREAK: ParticleDef = {
  shape: 'spark', rate: 30, life: [0.45, 0.8], size: [0.06, 0.1], stretch: 0.11, speed: [9, 14], spread: 0.05, color: 0xffffff, intensity: 1.3, alpha: 0.75,
  fadeIn: 0.25, fadeOut: 0.45,
};

const fullRadius = (z: Zone): number => (z as Zone & { fullRadius?: number }).fullRadius ?? z.radius;

class ZoneView implements EntityView<Zone> {
  private readonly rim: MeshEffectHandle;
  private readonly floor: MeshEffectHandle;
  private readonly wall: MeshEffectHandle | null;
  private readonly em: ParticleEmitter[] = [];
  private readonly baseRate: number[] = [];
  private readonly light: LightHandle | null;
  private readonly loop: LoopHandle;
  private readonly at: Vec3 = v3();
  private readonly full: number;

  constructor(private readonly fx: FxCtx, z: Zone, private readonly el: ElementId) {
    const st = ZONE[el];
    const vfx = fx.vfx, def = z.def;
    const R = this.full = Math.max(0.5, fullRadius(z));
    const h = Math.max(0.6, def.height);
    const remaining = Math.max(0.5, z.until - fx.sim.time);
    const signal = ZONE_TONE[el];
    this.locate(z);
    const at = this.at;
    stamp(vfx, st.decal, at, R * 1.02, remaining + 0.6, st.decalColor, 0.9);
    // a thin bright line on the ground and a low shimmering curtain: the edge reads from any angle
    this.rim = vfx.meshEffect({
      geometry: vfx.geo.ringThin, material: { color: signal, intensity: 1.25, alpha: 0.95, opaque: 0.5, tile: [10, 1], scroll: [0.25, 0], softness: 0.4, heat: 1.4, heatBias: 0.1 },
      position: setV(tA, at.x, at.y + 0.06, at.z), direction: UP, scale: [0.2, 1, 'outCubic'], spin: 0.25, life: Infinity, intro: 0.35,
    });
    this.rim.setScale(z.radius);
    // a thin wash of the element's colour over the floor, so the whole area reads as claimed
    this.floor = vfx.meshEffect({
      geometry: vfx.geo.disc, material: { color: signal, intensity: 0.9, alpha: el === 'air' || el === 'steam' ? 0.12 : 0.22, opaque: 0.5, tile: [3, 3], scroll: [0.03, 0.02], softness: 0.5, erode: 0.12, heat: 1, heatBias: 0.1 },
      position: setV(tA, at.x, at.y + 0.04, at.z), direction: UP, scale: [0.2, 1, 'outCubic'], spin: -0.05, life: Infinity, intro: 0.45,
    });
    this.floor.setScale(z.radius * 0.97);
    const wallH = Math.min(1.1, h * 0.4);
    this.wall = fx.quality === 'low' ? null : vfx.meshEffect({
      geometry: vfx.geo.cylinder, material: st.curtain, position: at, direction: UP, shape: v3(1, 1, wallH / R),
      scale: [0.2, 1, 'outCubic'], spin: el === 'air' ? 0.9 : 0.12, life: Infinity, intro: 0.35,
    });
    this.wall?.setScale(z.radius);

    const area = Math.PI * R * R;
    const box = v3(R * 0.66, Math.min(h, 3) * 0.35, R * 0.66);
    const ov: ParticleOverrides = { jitter: box };
    const add = (preset: ParticlePreset | ParticleDef, rate: number, o: ParticleOverrides, y: number): ParticleEmitter => {
      const e = vfx.emitter(preset, o);
      e.rate = rate;
      e.position.set(at.x, at.y + y, at.z);
      this.em.push(e);
      this.baseRate.push(rate);
      return e;
    };
    if (def.obscures) {
      // a cloud: big occluding puffs filling the whole cylinder, tinted by the element
      const tint = el === 'earth' ? 0xcdb38a : el === 'fire' ? 0x4a4248 : el === 'air' ? 0xeef3ee : PALETTE[el].aux;
      add(CLOUD_PUFF, Math.min(26, 5 + area * 0.3), { jitter: v3(R * 0.7, h * 0.32, R * 0.7), scale: Math.max(0.6, Math.min(1.5, R / 4)), tint }, h * 0.45);
      add(CLOUD_PUFF, Math.min(12, 3 + area * 0.12), { jitter: v3(R * 0.85, 0.3, R * 0.85), scale: Math.max(0.5, Math.min(1.2, R / 5)), tint, life: [1.8, 2.6] }, 0.7);
    }
    for (const [preset, perM2] of st.fill) add(preset, Math.min(70, Math.max(6, perM2 * area)) * (def.obscures ? 0.4 : 1), ov, Math.min(h, 3) * 0.4);
    if (def.heal) add('healMotes', Math.min(40, 6 + area * 0.8), ov, 0.6);
    if (def.push) {
      // a lane: streaks racing the way it pushes
      const dx = -Math.sin(z.yaw), dz = -Math.cos(z.yaw);
      const speed = Math.max(8, Math.min(22, Math.abs(def.push) * 0.5));
      const e = add(FLOW_STREAK, Math.min(90, 14 + area * 1.4), { jitter: R * 0.75, speed: [speed * 0.8, speed * 1.2], life: [(R * 0.9) / speed, (R * 1.5) / speed], dir: v3(dx, 0, dz), tint: PALETTE[el].core }, Math.min(h, 2.4) * 0.5);
      e.position.set(at.x - dx * R * 0.45, at.y + Math.min(h, 2.4) * 0.5, at.z - dz * R * 0.45);
      const w = add('airWisp', Math.min(40, 8 + area * 0.6), { jitter: R * 0.7, velocity: v3(dx * speed * 0.5, 0, dz * speed * 0.5) }, 0.5);
      w.position.set(at.x - dx * R * 0.3, at.y + 0.5, at.z - dz * R * 0.3);
    }
    if (def.lift) add(FLOW_STREAK, Math.min(70, 10 + area * 1.2), { jitter: v3(R * 0.7, 0.3, R * 0.7), speed: [5, 9], life: [0.4, 0.7], dir: UP, tint: PALETTE[el].core }, 0.4);
    this.light = st.light !== undefined ? vfx.light({ pos: setV(tA, at.x, at.y + Math.min(1.2, h * 0.5), at.z), color: st.light, intensity: 30 + R * 14, distance: R * 2.6 + 3, life: Infinity, decay: 0, flicker: 0.35 }) : null;
    this.loop = sfxLoop(fx.audio, `${el}.zone`, at, Math.min(1, 0.5 + R * 0.08));
  }

  private locate(z: Zone): void {
    const g = this.fx.ground(z.pos.x, z.pos.z);
    // zones laid on a construct or in the air keep their own height; on the ground they hug it
    setV(this.at, z.pos.x, Math.abs(z.pos.y - g) < 1.2 ? g : z.pos.y, z.pos.z);
  }

  update(_dt: number, z: Zone): void {
    const k = z.radius / this.full;
    this.rim.setScale(z.radius);
    this.floor.setScale(z.radius * 0.97);
    this.wall?.setScale(z.radius);
    if (z.def.follow) {
      const px = this.at.x, py = this.at.y, pz = this.at.z;
      this.locate(z);
      const at = this.at;
      const dx = at.x - px, dy = at.y - py, dz = at.z - pz;
      if (dx !== 0 || dy !== 0 || dz !== 0) {
        this.rim.setPosition(setV(tA, at.x, at.y + 0.06, at.z));
        this.floor.setPosition(setV(tA, at.x, at.y + 0.04, at.z));
        this.wall?.setPosition(at);
        for (let i = 0; i < this.em.length; i++) { const e = this.em[i].position; e.x += dx; e.y += dy; e.z += dz; }
        this.light?.setPosition(setV(tA, at.x, at.y + 1, at.z));
        this.loop.setPos(at);
      }
    }
    if (k < 0.999) for (let i = 0; i < this.em.length; i++) this.em[i].rate = this.baseRate[i] * (0.35 + 0.65 * k * k);
  }

  end(reason: RemoveReason, _pos: Vec3, _normal: Vec3 | null, _surface: Surface | null): void {
    const slow = reason === 'expire' ? 0.7 : 0.3;
    this.rim.stop(slow);
    this.floor.stop(slow);
    this.wall?.stop(slow);
    for (let i = 0; i < this.em.length; i++) this.em[i].stop();
    this.light?.stop(slow);
    this.loop.stop(slow);
    if (reason === 'reaction' || reason === 'destroyed') {
      const at = setV(tA, this.at.x, this.at.y + 0.8, this.at.z);
      puff(this.fx.vfx, 'airPuff', at, Math.min(3, this.full * 0.6), undefined, 1.5);
      ring(this.fx.vfx, this.at, this.full * 1.2, PALETTE[this.el].core, 0.45, 1.2, 0.4);
    }
  }
}

/** The fallback look of a zone for an element. */
export function zoneView(fx: FxCtx, z: Zone, el: ElementId = z.def.element): EntityView<Zone> {
  return new ZoneView(fx, z, el);
}

// ===========================================================================
// Constructs: hewn stone and ice
// ===========================================================================

interface SolidStyle {
  /** Effect-material look used while it stands (ice) or null for painted stone. */
  shader: EffectParams | null;
  tone: number;
  crack: number;
  crackGlow: number;
  rubble: number;
  rubbleGlow: number;
  dust: ParticlePreset;
  shards: ParticlePreset;
  decal: DecalKind;
  sound: ElementId;
  /** Look of the falling shell when it breaks. */
  ruin: EffectParams;
}

const SOLID: Record<'earth' | 'ice' | 'neutral', SolidStyle> = {
  earth: {
    shader: null, tone: 0xb08d62, crack: 0x241a12, crackGlow: 0, rubble: 0xa5825a, rubbleGlow: 0, dust: 'dust', shards: 'pebbles', decal: 'crack', sound: 'earth',
    ruin: { ...MAT.rock, heatBias: 0.52 },
  },
  ice: {
    shader: { ...MAT.ice, opaque: 0.82, alpha: 0.94, gloss: 0.7, tile: [1, 1] }, tone: 0xcdeef6, crack: 0xffffff, crackGlow: 0.9, rubble: 0xc4ecf6, rubbleGlow: 0.35,
    dust: 'frostPuff', shards: 'iceShards', decal: 'frost', sound: 'ice',
    ruin: { ...MAT.ice, opaque: 0.85 },
  },
  neutral: {
    shader: null, tone: 0xcfc4ad, crack: 0x3a332a, crackGlow: 0, rubble: 0xc9bea6, rubbleGlow: 0, dust: 'dust', shards: 'pebbles', decal: 'crack', sound: 'earth',
    ruin: { ...MAT.rock, heatBias: 0.75 },
  },
};

const CRACK_VERT = /* glsl */ `
attribute float aOrder;
varying float vOrder;
varying vec3 vWorldPos;
varying vec3 vN;
void main() {
  vOrder = aOrder;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const CRACK_FRAG = /* glsl */ `
${GLSL_STYLIZED}
uniform float uReveal;
uniform vec3 uCrack;
uniform float uGlow;
varying float vOrder;
varying vec3 vWorldPos;
varying vec3 vN;
void main() {
  if (vOrder > uReveal) discard;
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 col = stylizedLight(uCrack, normalize(vN), V, vWorldPos, 1.0) * (1.0 - uGlow) + uCrack * uGlow;
  gl_FragColor = vec4(applyFog(col, vWorldPos), 1.0);
}`;

interface SolidMaterials { body: THREE.Material; shell: THREE.Material; crack: THREE.ShaderMaterial }
const solidMats = new WeakMap<Vfx, Map<string, SolidMaterials>>();

/** Shared materials per effects library and style (created on first use, freed by `disposeDefaultSkins`). */
function solidMaterials(vfx: Vfx, key: 'earth' | 'ice' | 'neutral'): SolidMaterials {
  let per = solidMats.get(vfx);
  if (!per) { per = new Map(); solidMats.set(vfx, per); }
  let m = per.get(key);
  if (!m) {
    const st = SOLID[key];
    const body = st.shader ? vfx.effectMaterial(st.shader) : stylizedMaterial({ color: st.tone, vertexColors: true, flatShading: true, rim: 0.3 });
    const shell = st.shader ? body : stylizedMaterial({ color: st.tone, vertexColors: true, flatShading: true, rim: 0.3, side: THREE.DoubleSide });
    const crack = new THREE.ShaderMaterial({
      uniforms: withShared({ uReveal: { value: 0 }, uCrack: { value: new THREE.Color(st.crack) }, uGlow: { value: st.crackGlow } }),
      vertexShader: CRACK_VERT, fragmentShader: CRACK_FRAG, fog: false, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      // on translucent ice the cracks are drawn after the body, or it would paint over them
      transparent: st.shader !== null, depthWrite: st.shader === null,
    });
    m = { body, shell, crack };
    per.set(key, m);
  }
  return m;
}

class StoneView implements ConstructView {
  private readonly geo: StoneGeometry;
  private readonly mesh: THREE.Mesh;
  private readonly cracks: THREE.Mesh;
  private readonly dust: ParticleEmitter;
  private readonly style: SolidStyle;
  private readonly baseY: number;
  private readonly height: number;
  private reveal = 0;
  private shown = 0;
  private jolt = 0;
  private risen = false;
  private readonly lid: boolean;

  constructor(private readonly fx: FxCtx, c: Construct, private readonly key: 'earth' | 'ice' | 'neutral') {
    const st = this.style = SOLID[key];
    const vfx = fx.vfx, def = c.def, s = c.scale;
    const g = this.geo = acquireStone(def.shape, def.size[0] * s, def.size[1] * s, def.size[2] * s, def.count ?? 8, c.id);
    const mats = solidMaterials(vfx, key);
    this.height = g.height;
    this.baseY = c.pos.y;
    this.lid = def.shape === 'dome';
    const mesh = this.mesh = new THREE.Mesh(g.body, def.shape === 'dome' ? mats.shell : mats.body);
    mesh.castShadow = true;
    mesh.receiveShadow = !st.shader;
    mesh.rotation.y = def.shape === 'dome' || def.shape === 'ring' ? -c.yaw : c.yaw;
    const cracks = this.cracks = new THREE.Mesh(g.cracks, mats.crack);
    cracks.visible = false;
    if (st.shader) { mesh.renderOrder = RENDER_ORDER.vfxMesh - 2; cracks.renderOrder = RENDER_ORDER.vfxMesh - 1; }
    cracks.onBeforeRender = (_r, _s, _c, _g, material) => {
      const u = (material as THREE.ShaderMaterial).uniforms;
      u.uReveal.value = this.shown;
      (material as THREE.ShaderMaterial).uniformsNeedUpdate = true;
    };
    mesh.add(cracks);
    this.place(c);
    fx.scene.add(mesh);

    // rising: dust pouring from the ground around the foot, a rumble, the ground splitting
    this.dust = vfx.emitter(st.dust, { jitter: v3(g.reach * 0.75, 0.15, g.reach * 0.75), scale: 1.2 });
    this.dust.rate = Math.min(140, 30 + g.reach * 26);
    this.dust.position.set(c.pos.x, c.pos.y + 0.15, c.pos.z);
    const fresh = c.rise < 0.95;
    if (fresh) {
      sfx(fx.audio, `${st.sound}.construct.rise`, c.pos, Math.min(1.2, 0.6 + g.reach * 0.12));
      stamp(vfx, st.decal, c.pos, g.reach * 1.25, Math.max(4, Math.min(20, c.until - fx.sim.time)), undefined, 0.9);
      puff(vfx, st.shards, setV(tA, c.pos.x, c.pos.y + 0.2, c.pos.z), 1.3, undefined, Math.min(3, 0.6 + g.reach * 0.5));
      fx.feel.shake(Math.min(0.45, 0.12 + g.reach * 0.06), c.pos);
    } else {
      this.dust.stop();
      this.risen = true;
    }
    this.setDamage(1 - c.hp / Math.max(1, def.hp));
    this.shown = this.reveal;
  }

  private place(c: Construct): void {
    const k = c.rise < 0 ? 0 : c.rise > 1 ? 1 : c.rise;
    // ease the last stretch so it settles instead of stopping dead
    const sunk = (1 - k) * this.height;
    const j = this.jolt;
    this.mesh.position.set(c.pos.x + (j > 0 ? Math.sin(j * 90) * j * 0.05 : 0), this.baseY - sunk, c.pos.z + (j > 0 ? Math.cos(j * 70) * j * 0.05 : 0));
  }

  private setDamage(d: number): void {
    this.reveal = d <= 0.02 ? 0 : Math.min(1, 0.12 + d * 1.05);
  }

  update(dt: number, c: Construct): void {
    if (this.jolt > 0) this.jolt = Math.max(0, this.jolt - dt * 3.2);
    if (!this.risen || this.jolt > 0 || c.rise < 1) this.place(c);
    if (!this.risen && c.rise >= 1) {
      this.risen = true;
      this.dust.stop();
      const fx = this.fx;
      puff(fx.vfx, 'dustRing', setV(tA, c.pos.x, this.baseY + 0.1, c.pos.z), Math.min(3, 0.7 + this.geo.reach * 0.4), this.key === 'ice' ? 0xe6f7fb : undefined, 1);
      fx.feel.shake(Math.min(0.4, 0.1 + this.geo.reach * 0.05), c.pos);
    }
    // cracks creep open rather than popping
    if (this.shown < this.reveal) this.shown = Math.min(this.reveal, this.shown + dt * 1.6);
    this.cracks.visible = this.shown > 0.001;
  }

  hit(damage: number, pos: Vec3): void {
    const fx = this.fx, st = this.style;
    this.jolt = Math.min(1, this.jolt + 0.35 + damage * 0.02);
    const n = Math.max(2, Math.min(9, Math.round(damage * 0.25)));
    setV(tA, pos.x - this.mesh.position.x, 0.5, pos.z - this.mesh.position.z);
    chunks(fx.vfx, pos, n, st.rubble, 0.13, 5, tA, 1.0, st.rubbleGlow);
    puff(fx.vfx, st.dust, pos, 1, undefined, 0.8);
    sfx(fx.audio, `${st.sound}.impact.light`, pos, 0.7, 0.9);
  }

  /** Called by the fallback after `hit` with the remaining health fraction. */
  health(frac: number): void {
    this.setDamage(1 - frac);
  }

  end(reason: RemoveReason, pos: Vec3, _normal: Vec3 | null, _surface: Surface | null): void {
    const fx = this.fx, vfx = fx.vfx, st = this.style, g = this.geo;
    const mesh = this.mesh;
    this.dust.stop();
    const destroyed = reason !== 'expire' && reason !== 'cancel';
    const h = this.height, reach = g.reach;
    const mid = setV(tA, mesh.position.x, mesh.position.y + h * 0.5, mesh.position.z);
    // the shell drops and breaks up while rubble and dust take its place
    vfx.meshEffect({
      geometry: g.body, material: st.ruin, position: mesh.position, rotation: mesh.quaternion,
      scale: 1, erode: destroyed ? [-0.35, 1, 'outQuad'] : [-0.3, 1, 'inQuad'], life: destroyed ? 0.38 : 0.6,
      velocity: setV(tB, 0, destroyed ? -1.5 : -h * 1.6, 0), gravity: destroyed ? 0.6 : 0,
    });
    const tall = Math.max(1, Math.round(h / 1.2));
    for (let i = 0; i < tall; i++) {
      setV(tC, mid.x, mesh.position.y + ((i + 0.5) / tall) * h, mid.z);
      chunks(vfx, tC, Math.round((destroyed ? 9 : 5) * Math.min(2.2, 0.6 + reach * 0.4)), st.rubble, destroyed ? 0.3 : 0.2, destroyed ? 8 : 3.5, UP, destroyed ? 1.5 : 1.2, st.rubbleGlow);
      puff(vfx, st.dust, tC, Math.min(2.6, 0.9 + reach * 0.35), undefined, destroyed ? 2 : 1.2);
    }
    puff(vfx, st.shards, mid, 1.4, undefined, destroyed ? 2.2 : 1);
    puff(vfx, 'dustRing', setV(tC, mid.x, this.baseY + 0.1, mid.z), Math.min(3.2, 0.8 + reach * 0.5), this.key === 'ice' ? 0xe6f7fb : undefined, 1);
    sfx(fx.audio, `${st.sound}.construct.break`, pos, destroyed ? Math.min(1.3, 0.7 + reach * 0.12) : 0.55, destroyed ? 1 : 0.85);
    if (destroyed) fx.feel.shake(Math.min(0.6, 0.2 + reach * 0.08), pos);
    mesh.removeFromParent();
    this.cracks.onBeforeRender = noop;
    releaseStone(g);
  }
}
const noop = (): void => {};

/** Faceted stone ('earth', 'neutral') or ice construct built from the construct's shape and size. */
export function stoneView(fx: FxCtx, c: Construct, kind: 'earth' | 'ice' | 'neutral' = c.def.element === 'ice' ? 'ice' : c.def.element === 'earth' ? 'earth' : 'neutral'): ConstructView {
  const view = new StoneView(fx, c, kind);
  return {
    update: (dt, q) => view.update(dt, q),
    hit: (damage, pos) => { view.hit(damage, pos); view.health(c.hp / Math.max(1, c.def.hp)); },
    end: (reason, pos, normal, surface) => view.end(reason, pos, normal, surface),
  };
}

// ===========================================================================
// Constructs made of something that is not solid: veils of water, flame, wind
// ===========================================================================

const VEIL: Record<ElementId, EffectParams> = {
  fire: { ...MAT.flame, tile: [5, 1.5], scroll: [0.05, -1.5], intensity: 1.6, alpha: 0.9, erode: 0.12, softness: 0.3, heat: 1.3, heatBias: -0.2, side: 'double' },
  water: { element: 'water', intensity: 1, opaque: 0.6, alpha: 0.85, tile: [5, 2], scroll: [0.05, 1.1], softness: 0.12, erode: 0.08, heatMix: [0.7, 0.3, 0], heat: 1.3, heatBias: 0, gloss: 0.5, side: 'double' },
  ice: { ...MAT.ice, opaque: 0.8 },
  earth: { ...MAT.rock },
  air: { ...MAT.airShell, alpha: 0.5, tile: [4, 3], scroll: [0.9, -0.2] },
  lightning: { ...MAT.plasma, intensity: 1.6, alpha: 0.7, tile: [5, 3], erode: 0.3, softness: 0.1, displace: 0.05, heat: 1.3, heatBias: -0.1, side: 'double' },
  steam: { ...MAT.steam, displace: 0.1, side: 'double' },
  neutral: { ...MAT.force, alpha: 0.6, displace: 0.05, heat: 1, heatBias: -0.3, side: 'double' },
};

const _qUp = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0));
const _qYaw = new THREE.Quaternion();
const _yAxis = new THREE.Vector3(0, 1, 0);

class VeilView implements ConstructView {
  private readonly parts: MeshEffectHandle[] = [];
  private readonly em: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly mid: Vec3 = v3();

  constructor(private readonly fx: FxCtx, c: Construct, private readonly el: ElementId) {
    const vfx = fx.vfx, def = c.def, s = c.scale;
    const sx = def.size[0] * s, sy = def.size[1] * s, sz = def.size[2] * s;
    const mat = VEIL[el];
    const rise = Math.max(0.15, def.riseTime);
    const base = c.pos;
    const up = (geometry: THREE.BufferGeometry, x: number, z: number, shape: Vec3, rotation?: THREE.Quaternion): void => {
      this.parts.push(vfx.meshEffect({
        geometry, material: mat, position: setV(tA, x, base.y, z), rotation: rotation ?? _qUp, shape,
        scale: [0.05, 1, 'outCubic'], life: Infinity, intro: rise,
      }));
    };
    switch (def.shape) {
      case 'wall': {
        // two cards a thickness apart, standing on the ground
        _qYaw.setFromAxisAngle(_yAxis, c.yaw);
        for (const side of [-0.5, 0.5]) {
          const ox = Math.sin(c.yaw) * sz * side, oz = Math.cos(c.yaw) * sz * side;
          this.parts.push(vfx.meshEffect({
            geometry: vfx.geo.quad, material: mat, position: setV(tA, base.x + ox, base.y + sy / 2, base.z + oz), rotation: _qYaw, shape: v3(sx / 2, sy / 2, 1),
            scale: [0.05, 1, 'outCubic'], life: Infinity, intro: rise,
          }));
        }
        break;
      }
      case 'pillar': up(vfx.geo.cylinder, base.x, base.z, v3(sx / 2, sx / 2, sy)); break;
      case 'dome': up(vfx.geo.dome, base.x, base.z, v3(sx / 2, sx / 2, sy)); break;
      case 'ring': {
        const R = sx / 2, n = Math.max(3, Math.min(31, Math.floor(def.count ?? 8)));
        const pr = Math.max(0.3, Math.min(0.7, ((Math.PI * R) / n) * 0.6));
        for (let k = 0; k < n; k++) {
          const a = c.yaw + (k / n) * Math.PI * 2;
          up(vfx.geo.cylinder, base.x + Math.cos(a) * R, base.z + Math.sin(a) * R, v3(pr, pr, sy));
        }
        break;
      }
      default:
        this.parts.push(vfx.meshEffect({
          geometry: vfx.geo.disc, material: mat, position: setV(tA, base.x, base.y + sy, base.z), direction: UP, shape: v3(sx / 2, sz / 2, 1),
          scale: [0.05, 1, 'outCubic'], life: Infinity, intro: rise,
        }));
    }
    setV(this.mid, base.x, base.y + sy * 0.5, base.z);
    const fill: ParticlePreset = el === 'fire' ? 'flameLick' : el === 'water' ? 'droplets' : el === 'air' ? 'airWisp' : el === 'lightning' ? 'ions' : el === 'steam' ? 'steam' : 'glowMotes';
    this.em = vfx.emitter(fill, { jitter: v3(Math.max(0.3, sx * 0.4), sy * 0.4, Math.max(0.3, (def.shape === 'wall' ? sx : sz) * 0.4)) });
    this.em.rate = Math.min(60, 10 + sx * sy * 2);
    this.em.position.set(this.mid.x, this.mid.y, this.mid.z);
    this.loop = sfxLoop(fx.audio, `${el}.zone`, this.mid, 0.7);
    if (c.rise < 0.95) sfx(fx.audio, `${el}.construct.rise`, base, 0.9);
  }

  update(): void { /* veils stand still: everything animates in the shader */ }

  hit(damage: number, pos: Vec3): void {
    puff(this.fx.vfx, 'hitSparks', pos, 1, PALETTE[this.el].body, Math.min(2, 0.5 + damage * 0.05));
  }

  end(reason: RemoveReason, pos: Vec3): void {
    const fade = reason === 'expire' || reason === 'cancel' ? 0.6 : 0.2;
    for (let i = 0; i < this.parts.length; i++) this.parts[i].stop(fade);
    this.em.stop();
    this.loop.stop(fade);
    if (fade < 0.5) {
      this.fx.vfx.impact(vfxElement(this.el), this.mid, UP, 2);
      sfx(this.fx.audio, `${this.el}.construct.break`, pos, 0.9);
    }
  }
}

/** A construct drawn as a sheet of its element rather than as something solid. */
export function veilView(fx: FxCtx, c: Construct, el: ElementId = c.def.element): ConstructView {
  return new VeilView(fx, c, el);
}

// ===========================================================================
// Cast effects at the hands
// ===========================================================================

const GATHER: Record<ElementId, ParticlePreset> = {
  fire: 'embers', water: 'droplets', ice: 'snow', earth: 'pebbles', air: 'airWisp', lightning: 'ions', steam: 'steam', neutral: 'chargeMotes',
};
const RELEASE: Record<ElementId, readonly [ParticlePreset, number]> = {
  fire: ['flameLick', 0.5], water: ['splash', 0.7], ice: ['iceShards', 0.6], earth: ['debris', 0.6], air: ['airBurst', 0.7], lightning: ['lightningSparks', 0.8],
  steam: ['airPuff', 0.7], neutral: ['hitSparks', 0.8],
};
const ORB: Record<ElementId, EffectParams> = {
  fire: MAT.fireCore, water: MAT.water, ice: { element: 'ice', intensity: 1.5, fresnel: 0.6, tile: [2, 2], softness: 0.4, heat: 2, heatBias: 0.3 },
  earth: { color: PALETTE.earth.core, intensity: 1.3, fresnel: 0.8, softness: 0.5, tile: [2, 2] }, air: { ...MAT.airShell, alpha: 0.6 }, lightning: MAT.plasma,
  steam: MAT.steam, neutral: MAT.force,
};

// In first person the hands are drawn over the world, so the gathered element is drawn with them: a shell of it
// wrapped round each fist, big enough to show past the fingers, with a soft glow behind.
interface AuraPieces { geo: GeoName; mat: EffectParams; count: number; size: number; long: number; spin: number; radial: boolean }
interface AuraStyle {
  /** A shell of the element round the hand (null: pieces only). */
  geo: GeoName | null;
  mat: EffectParams;
  shape: readonly [number, number, number];
  spin: number;
  /** Strength of the soft halo behind the hand, 0 = none. */
  glow: number;
  /** Solid bits: stones circling the fist, a crown of ice shards. Sizes are fractions of the aura's radius. */
  pieces?: AuraPieces;
}
const AURA: Record<ElementId, AuraStyle> = {
  fire: { geo: 'teardrop', mat: { ...MAT.flame, scroll: [0.1, -2.6], intensity: 2, alpha: 0.95, tile: [3, 1], erode: 0.2, softness: 0.3, twist: 0.4 }, shape: [1, 1, 0.75], spin: 0, glow: 0.7 },
  water: { geo: 'sphere', mat: { element: 'water', intensity: 1.05, alpha: 0.9, opaque: 0.5, rim: 1.2, tile: [3, 2], scroll: [0.9, -0.5], twist: 1.2, erode: 0.3, softness: 0.12, heatMix: [0.5, 0.5, 0], heatBias: 0.2, gloss: 0.3 }, shape: [1, 1, 1], spin: 1.2, glow: 0 },
  ice: {
    geo: 'sphere', mat: { element: 'ice', intensity: 1, alpha: 0.4, rim: 2.2, tile: [4, 3], scroll: [0, -0.15], softness: 0.4, heat: 2, heatBias: 0.3 }, shape: [0.8, 0.8, 0.8], spin: 0.4, glow: 0.35,
    pieces: { geo: 'hexPrism', mat: MAT.ice, count: 7, size: 0.2, long: 3.4, spin: 0.5, radial: true },
  },
  earth: {
    geo: null, mat: MAT.rock, shape: [1, 1, 1], spin: 0, glow: 0,
    pieces: { geo: 'rock', mat: MAT.rock, count: 5, size: 0.3, long: 1, spin: 3.2, radial: false },
  },
  air: { geo: 'swirl', mat: { ...MAT.airLine, alpha: 0.85, intensity: 1.4 }, shape: [1.6, 1.6, 1.6], spin: 9, glow: 0 },
  lightning: { geo: 'sphere', mat: { ...MAT.plasma, intensity: 1.7, rim: 1.2, alpha: 0.8, tile: [4, 3], erode: 0.55, softness: 0.06 }, shape: [0.85, 0.85, 0.85], spin: 6, glow: 0.4 },
  steam: { geo: 'blob', mat: { ...MAT.steam, alpha: 0.4, rim: 0.8, erode: 0.2 }, shape: [1.1, 1.1, 1.1], spin: 0.8, glow: 0 },
  neutral: { geo: 'sphere', mat: { ...MAT.force, rim: 1.4, alpha: 0.8, intensity: 1.2, erode: 0.3, softness: 0.15, twist: 0.6 }, shape: [1, 1, 1], spin: 2, glow: 0.4 },
};
const AURA_BEHIND = 0.08;
interface AuraMaterials { shell: THREE.Material | null; glow: THREE.Material | null; piece: THREE.Material | null }
const auraMats = new WeakMap<Vfx, Map<ElementId, AuraMaterials>>();
function auraMaterials(vfx: Vfx, el: ElementId): AuraMaterials {
  let per = auraMats.get(vfx);
  if (!per) { per = new Map(); auraMats.set(vfx, per); }
  let m = per.get(el);
  if (!m) {
    const st = AURA[el];
    const shell = st.geo ? vfx.effectMaterial(st.mat) : null;
    // the halo is the far side of a soft ball: it can only ever show round the hand's outline, never across it
    const glow = st.glow > 0
      ? vfx.effectMaterial({ color: PALETTE[el].body, intensity: 1.1, alpha: 0.55 * st.glow, fresnel: 1.6, tile: [1, 1], scroll: [0, 0], softness: 0.5, erode: -0.3, side: 'back' })
      : null;
    // drawn with the arms: sorted against the fingers, never written into their depth
    if (shell) shell.depthWrite = false;
    if (glow) glow.depthWrite = false;
    m = { shell, glow, piece: st.pieces ? vfx.effectMaterial(st.pieces.mat) : null };
    per.set(el, m);
  }
  return m;
}

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const _auraDir = new THREE.Vector3();

/** One hand's aura in first person. */
class HandAura {
  readonly group = new THREE.Group();
  private readonly shell: THREE.Mesh | null;
  private readonly glow: THREE.Mesh | null;
  private readonly ring: THREE.Group | null;
  private readonly style: AuraStyle;
  private spin: number;

  constructor(vfx: Vfx, el: ElementId, seed: number) {
    const st = this.style = AURA[el];
    const mats = auraMaterials(vfx, el);
    this.spin = seed;
    // everything sits just beyond the hand, so the hand hides the middle and the element shows all round its outline
    this.shell = st.geo && mats.shell ? new THREE.Mesh(geoOf(vfx, st.geo, seed), mats.shell) : null;
    if (this.shell) {
      // tall shapes (flames) stand up on screen: their +Z nose points down, the tail licks upward
      if (st.geo === 'teardrop') this.shell.rotation.x = Math.PI / 2;
      this.shell.position.set(0, 0.012, -AURA_BEHIND);
      this.shell.renderOrder = RENDER_ORDER.firstPerson + 2;
      this.shell.frustumCulled = false;
      this.group.add(this.shell);
    }
    this.glow = mats.glow ? new THREE.Mesh(vfx.geo.sphereLow, mats.glow) : null;
    if (this.glow) {
      this.glow.position.set(0, 0.012, -AURA_BEHIND);
      this.glow.renderOrder = RENDER_ORDER.firstPerson + 1;
      this.glow.frustumCulled = false;
      this.group.add(this.glow);
    }
    const pc = st.pieces;
    this.ring = pc && mats.piece ? new THREE.Group() : null;
    if (this.ring && pc && mats.piece) {
      this.ring.position.set(0, 0.012, pc.radial ? -AURA_BEHIND : -0.02);
      for (let i = 0; i < pc.count; i++) {
        const piece = new THREE.Mesh(geoOf(vfx, pc.geo, seed + i), mats.piece);
        const a = (i / pc.count) * Math.PI * 2 + rand01(seed, i) * 0.5;
        const k = 0.75 + 0.5 * rand01(seed, i + 9);
        if (pc.radial) {
          // a crown: each shard points outward and a little toward the eye
          _auraDir.set(Math.cos(a), Math.sin(a), 0.3).normalize();
          piece.quaternion.setFromUnitVectors(Z_AXIS, _auraDir);
          piece.position.set(Math.cos(a) * 0.55, Math.sin(a) * 0.55, 0);
          piece.scale.set(pc.size * k, pc.size * k, pc.size * pc.long * k);
        } else {
          piece.position.set(Math.cos(a), (rand01(seed, i + 3) - 0.5) * 0.5, Math.sin(a));
          piece.rotation.set(a * 3, a * 5, a);
          piece.scale.setScalar(pc.size * k);
        }
        piece.renderOrder = RENDER_ORDER.firstPerson;
        piece.frustumCulled = false;
        this.ring.add(piece);
      }
      this.group.add(this.ring);
    }
  }

  /** `size`: radius in metres at this moment. */
  update(dt: number, size: number): void {
    const st = this.style;
    this.spin += dt;
    if (this.shell) {
      this.shell.scale.set(size * st.shape[0], size * st.shape[1], size * st.shape[2]);
      if (st.geo === 'teardrop') this.shell.rotation.y = this.spin * st.spin; else this.shell.rotation.set(this.spin * st.spin * 0.7, this.spin * st.spin, 0);
    }
    if (this.glow) this.glow.scale.setScalar(size * 1.9);
    if (this.ring && st.pieces) {
      this.ring.scale.setScalar(size);
      // shards turn slowly in the plane of the screen; stones circle the fist on a tilted orbit, passing in front of it
      if (st.pieces.radial) this.ring.rotation.z = this.spin * st.pieces.spin;
      else this.ring.rotation.set(0.5, this.spin * st.pieces.spin, 0.2);
    }
  }
}

class CastView implements ActionView {
  private readonly auras: HandAura[] = [];
  private readonly orbs: MeshEffectHandle[] = [];
  private readonly em: ParticleEmitter[] = [];
  private readonly sides: (-1 | 1)[] = [];
  private readonly light: LightHandle | null;
  private readonly loop: LoopHandle | null;
  private readonly id: number;
  private readonly legs: boolean;
  private readonly at: Vec3 = v3();
  private readonly base: number;
  private t = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, ev: ActionEvent, private readonly el: ElementId) {
    const vfx = fx.vfx;
    this.id = ev.f.id;
    this.legs = poseIsLegs(ev.pose);
    const side = poseSide(ev.pose);
    if (side <= 0) this.sides.push(-1);
    if (side >= 0) this.sides.push(1);
    const heavy = slotWeight(ev.ability.slot) !== 'light';
    const mine = fx.viewId === this.id;
    // in first person the hands are close to the eye: keep the glow small there
    this.base = (heavy ? 0.13 : 0.085) * (mine ? 0.7 : 1) * (ev.f.def.scale ?? 1);
    const pal = PALETTE[el];
    for (const s of this.sides) {
      this.where(s);
      // the viewed fighter's hands wear the element (drawn with the arms); everyone else holds an orb of it
      const aura = mine && !this.legs ? new HandAura(vfx, el, this.id * 7 + s) : null;
      if (aura && fx.fpHold(this.id, s, aura.group)) this.auras.push(aura);
      else this.orbs.push(vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: ORB[el], position: this.at, scale: [0.2, 1, 'outBack'], life: Infinity, intro: 0.12, spin: 4 }));
      // (steam is a slow, billowing preset: at a hand it is kept to wisps, or it would hide the caster)
      const e = el === 'steam'
        ? vfx.emitter('steam', { ...TRAIL_PUFF, scale: mine ? 0.12 : 0.2, jitter: mine ? 0.06 : 0.14 })
        : vfx.emitter(GATHER[el], { scale: mine ? 0.3 : 0.7, jitter: mine ? 0.1 : 0.25, speed: [0.1, 0.6], tint: el === 'neutral' ? pal.body : undefined });
      e.rate = heavy ? 16 : 8;
      e.position.set(this.at.x, this.at.y, this.at.z);
      this.em.push(e);
    }
    // (not for the viewed fighter: a light inside the fist would bleach the arms)
    this.light = heavy && !mine && (el === 'fire' || el === 'lightning' || el === 'ice' || el === 'water')
      ? vfx.light({ pos: this.at, color: pal.body, intensity: 14, distance: 5, life: Infinity, decay: 0, flicker: el === 'fire' ? 0.3 : 0.1 })
      : null;
    this.loop = ev.ability.hold ? sfxLoop(fx.audio, `${el}.charge`, mine ? null : this.at, 0.5, 0.8) : null;
    this.update(0, ev.charge);
  }

  private where(side: -1 | 1): Vec3 {
    if (this.legs) {
      this.fx.feet(this.id, this.at);
      this.at.y += 0.15;
      return this.at;
    }
    return this.fx.hand(this.id, side, this.at);
  }

  update(dt: number, charge: number): void {
    if (this.done) return;
    this.t += dt;
    const pulse = 1 + 0.12 * Math.sin(this.t * (14 + charge * 22));
    const s = this.base * (1 + charge * 1.8) * pulse;
    // a fist is about 9 cm across: the aura starts just outside it and swells with the charge
    const grow = Math.min(1, this.t / 0.14);
    const wear = (0.08 + 0.085 * charge) * (0.3 + 0.7 * grow) * (1 + 0.06 * Math.sin(this.t * (14 + charge * 22)));
    for (let i = 0; i < this.auras.length; i++) this.auras[i].update(dt, wear);
    for (let i = 0; i < this.sides.length; i++) {
      const at = this.where(this.sides[i]);
      if (i < this.orbs.length) {
        this.orbs[i].setPosition(at);
        this.orbs[i].setScale(s);
      }
      const e = this.em[i];
      e.position.set(at.x, at.y, at.z);
      e.rate = (8 + charge * 34) * (this.sides.length === 1 ? 1.4 : 1);
    }
    if (this.light) { this.light.setPosition(this.at); this.light.setIntensity(14 * (1 + charge * 3)); }
    if (this.loop) {
      if (this.fx.viewId !== this.id) this.loop.setPos(this.at);
      this.loop.setPitch(0.8 + charge * 0.9);
      this.loop.setVolume(0.45 + charge * 0.5);
    }
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    for (let i = 0; i < this.auras.length; i++) this.fx.fpRelease(this.auras[i].group);
    for (let i = 0; i < this.orbs.length; i++) this.orbs[i].stop(0.12);
    for (let i = 0; i < this.em.length; i++) this.em[i].stop();
    this.light?.stop(0.15);
    this.loop?.stop(0.1);
  }
}

/** The fallback cast effects of one action event for an element: gather at the hands, burst and sound at release. */
export function castView(fx: FxCtx, ev: ActionEvent, el: ElementId = ev.f.def.element): ActionView | void {
  const mine = fx.viewId === ev.f.id;
  const weight = slotWeight(ev.ability.slot);
  if (ev.phase === 'windup') return new CastView(fx, ev, el);
  if (ev.phase === 'release') {
    const vfx = fx.vfx, pal = PALETTE[el];
    const side = poseSide(ev.pose);
    const legs = poseIsLegs(ev.pose);
    // a burst the size of the hand that threw it; in first person it is half a metre from the eye, so smaller still
    const power = (weight === 'ult' ? 0.95 : weight === 'heavy' ? 0.6 : 0.36) * (1 + ev.charge * 0.5) * (mine ? 0.42 : 1);
    const aim = fx.sim.aimDir(ev.f, tB);
    for (const s of [-1, 1] as const) {
      if (side !== 0 && side !== s) continue;
      const at = legs ? fx.feet(ev.f.id, tC) : fx.hand(ev.f.id, s, tC);
      if (legs) at.y += 0.2;
      if (mine) { at.x += aim.x * 0.25; at.y += aim.y * 0.25; at.z += aim.z * 0.25; }
      puff(vfx, RELEASE[el][0], at, power * RELEASE[el][1], el === 'neutral' ? pal.body : undefined, mine ? 0.5 : 0.8, aim, setV(tA, aim.x * 6, aim.y * 6, aim.z * 6));
      // (no flash for the viewed fighter: at arm's length it would white out the screen)
      if (!mine) flashAt(vfx, at, 0.9 * power, pal.core, 0.08, weight !== 'light');
      if (side === 0 && !legs) continue;
      break;
    }
    const at = legs ? fx.feet(ev.f.id, tC) : fx.chest(ev.f.id, tC);
    sfx(fx.audio, castSound(el, weight), mine ? null : at, (weight === 'light' ? 0.7 : 0.9) * (0.8 + 0.4 * ev.charge), weight === 'light' ? 0.96 + 0.08 * rand01(ev.step, ev.f.id) : 1 - 0.1 * ev.charge);
    if (weight === 'ult') sfx(fx.audio, 'ult.cast', mine ? null : at, 1);
    if (mine) {
      fx.feel.kick(weight === 'light' ? 0.6 : 1.8 * (0.7 + 0.3 * ev.charge), (rand01(ev.step, 7) - 0.5) * 0.5);
      if (weight !== 'light') fx.feel.punchFov(2 + ev.charge * 1.5);
    }
    return;
  }
  // a charge that fizzles lets go of what it gathered (seen on others; the viewed fighter's aura simply goes out)
  if (ev.phase === 'cancel' && !mine && ev.charge > 0.15) {
    const at = poseIsLegs(ev.pose) ? fx.feet(ev.f.id, tC) : fx.hand(ev.f.id, poseSide(ev.pose) < 0 ? -1 : 1, tC);
    puff(fx.vfx, 'airPuff', at, 0.3, PALETTE[el].aux, 0.6);
  }
}

// ===========================================================================
// Cues: the shared ground telegraphs
// ===========================================================================

function telegraphCue(fx: FxCtx, cue: Cue): void {
  const owner = fx.sim.fighters.get(cue.owner);
  const color = SIGNAL[owner ? owner.def.element : 'neutral'];
  const dur = Math.max(0.1, cue.dur);
  // your own warning starts at your feet and you already know where you are aiming: draw it at half strength
  const own = cue.owner === fx.viewId ? 0.5 : 1;
  switch (cue.name) {
    case 'telegraph.circle':
      fx.vfx.telegraph({ shape: 'circle', pos: cue.pos, radius: Math.max(0.3, cue.scale), duration: dur, color, alpha: own });
      break;
    case 'telegraph.line':
      // (narrow and half strength: whoever stands in the lane sees it end-on, where a full-strength band hides the fight)
      fx.vfx.telegraph({ shape: 'line', pos: cue.pos, radius: cue.scale, length: Math.max(0.5, cue.scale), width: 1.1, duration: dur, color, dir: cue.dir, alpha: 0.4 * own });
      break;
    case 'telegraph.cone':
      fx.vfx.telegraph({ shape: 'cone', pos: cue.pos, radius: Math.max(0.5, cue.scale), angle: Math.PI / 3, duration: dur, color, dir: cue.dir, alpha: own });
      break;
    default:
      break;
  }
}

// ===========================================================================
// Installation
// ===========================================================================

const projectileFallback = (el: ElementId): ProjectileSkin => (fx, p) => (p.def.hugGround ? waveView(fx, p, el) : boltView(fx, p, el));
const zoneFallback = (el: ElementId): ZoneSkin => (fx, z) => zoneView(fx, z, el);
const constructFallback = (el: ElementId): ConstructSkin => (fx, c) =>
  el === 'earth' || el === 'ice' || el === 'neutral' ? stoneView(fx, c, el) : veilView(fx, c, el);
const actionFallback = (el: ElementId): ActionSkin => (fx, ev) => castView(fx, ev, el);

const perElement = <T>(make: (el: ElementId) => T): ((el: ElementId) => T) => {
  const made = new Map<ElementId, T>();
  return (el) => {
    let s = made.get(el);
    if (!s) { s = make(el); made.set(el, s); }
    return s;
  };
};

/** The default cue handler: the shared telegraphs. Cue skins for anything else are registered with `skinCue`. */
export const defaultCue: CueSkin = telegraphCue;

let installed = false;
/** Install the fallbacks into the skin registry. Safe to call more than once. */
export function installDefaultSkins(): void {
  if (installed) return;
  installed = true;
  setSkinFallbacks({
    projectile: perElement(projectileFallback),
    zone: perElement(zoneFallback),
    construct: perElement(constructFallback),
    action: perElement(actionFallback),
    cue: defaultCue,
  });
}

/** Free the materials the fallback constructs share for an effects library. Call when its presentation layer is torn down. */
export function disposeDefaultSkins(vfx: Vfx): void {
  const per = solidMats.get(vfx);
  if (per) {
    for (const m of per.values()) { m.body.dispose(); m.shell.dispose(); m.crack.dispose(); }
    solidMats.delete(vfx);
  }
  const auras = auraMats.get(vfx);
  if (auras) {
    for (const m of auras.values()) { m.shell?.dispose(); m.glow?.dispose(); m.piece?.dispose(); }
    auraMats.delete(vfx);
  }
}
