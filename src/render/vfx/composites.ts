// Ready-made layered effects built only from the public primitives.
// Each recipe: core mesh + particles + ring + light + decal + shake request.

import * as THREE from 'three';
import { ELEMENT_COLORS as E } from '../shared';
import type { Vfx } from './index';
import type { LightningDef } from './lightning';
import { EFFECT_MATERIALS as MAT } from './materials';
import type { MeshEffectDef } from './meshes';
import type { ParticleOverrides } from './particles';
import type { RibbonDef, StripSystem } from './ribbons';
import type { ColorLike, VfxElement, Vec3like } from './types';

export interface ShockwaveDef {
  pos: Vec3like;
  /** Ring plane normal. Default straight up (flat on the ground). */
  normal?: Vec3like;
  /** Final radius, metres. */
  radius: number;
  /** Seconds. Default 0.4. */
  life?: number;
  /** Ring colour. Default warm white. */
  color?: ColorLike;
  /** HDR multiplier. Default 2.5 (glows); use about 1 for dust, foam and air. */
  intensity?: number;
  /** 0 = additive glow (default), 1 = occluding paint (dust and foam fronts). */
  opaque?: number;
  /** Strength of the broad trailing band behind the thin leading line, 0–1. Default 1; 0 leaves only the line. */
  wake?: number;
}

export interface FlashDef {
  pos: Vec3like;
  /** Radius of the glow, metres. */
  radius: number;
  /** Default white. */
  color?: ColorLike;
  /** Seconds. Default 0.1. */
  life?: number;
  /** Also borrow a pooled light. Default true. */
  light?: boolean;
}

export interface BeamDef {
  from: Vec3like;
  to: Vec3like;
  /** Glow width, metres. */
  width: number;
  color: ColorLike;
  /** Seconds, including the burn-away. Default 0.35. */
  life?: number;
  /** Centre colour. Default white. */
  coreColor?: ColorLike;
  /** Glow and sparks at the far end. Default true. */
  impact?: boolean;
}

const UP = new THREE.Vector3(0, 1, 0);
const v0 = new THREE.Vector3();
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const gp = new THREE.Vector3();
const nrm = new THREE.Vector3();
const tA = new THREE.Vector3();
const tB = new THREE.Vector3();
const ov: ParticleOverrides = {};

const lp = new THREE.Vector3();
/** Lights sit a little above their effect so they throw a broad pool instead of a white hot spot on the ground. */
const liftedLight = (pos: Vec3like, scale: number): THREE.Vector3 => lp.set(pos.x, pos.y + 0.5 + 0.7 * scale, pos.z);

/**
 * Best-fit plane of the ground under a disc: writes the lifted centre into `outPos` and the plane normal into
 * `outNormal`, so flat rings follow slopes instead of cutting into them.
 */
const groundFrame = (vfx: Vfx, x: number, z: number, r: number, outPos: THREE.Vector3, outNormal: THREE.Vector3): void => {
  const h = r * 0.7;
  const c = vfx.groundHeight(x, z);
  const xa = vfx.groundHeight(x + h, z), xb = vfx.groundHeight(x - h, z);
  const za = vfx.groundHeight(x, z + h), zb = vfx.groundHeight(x, z - h);
  outNormal.set((xb - xa) / (2 * h), 1, (zb - za) / (2 * h)).normalize();
  outPos.set(x, Math.max(c, (xa + xb + za + zb) * 0.25) + 0.07, z);
};

/** Reset the shared overrides scratch and return it. */
const O = (): ParticleOverrides => {
  const o = ov as Record<string, unknown>;
  for (const k in o) o[k] = undefined;
  return ov;
};

// ---------------------------------------------------------------------------
// shockwave / flash / beam
// ---------------------------------------------------------------------------

// Shared defs keep constant (normalised) curves; the size goes through `shape`, which is copied at spawn.
const ringShape = new THREE.Vector3(1, 1, 1);
const ringFx: MeshEffectDef = {
  geometry: undefined as unknown as THREE.BufferGeometry,
  material: { color: 0xffffff, intensity: 2.5, tile: [9, 1], scroll: [0, -0.4], softness: 0.5, heat: 1.6 },
  position: v0, direction: nrm, life: 0.4, shape: ringShape,
  scale: [0.12, 1, 'outCubic'], erode: [-0.05, 0, 0.2, 0.5, 0.95], alpha: [0.9, 0.9, 0.7, 0.4, 0],
};
const ringThinFx: MeshEffectDef = {
  geometry: undefined as unknown as THREE.BufferGeometry,
  material: { color: 0xffffff, intensity: 3, tile: [12, 1], scroll: [0, 0], softness: 0.4, heat: 2 },
  position: v0, direction: nrm, life: 0.3, shape: ringShape,
  scale: [0.1, 1, 'outExpo'], erode: [-0.05, 0.75, 'inQuad'], alpha: [0.8, 0.5, 0],
};

export const shockwave = (vfx: Vfx, def: ShockwaveDef): void => {
  const life = def.life ?? 0.4;
  if (def.normal) {
    nrm.set(def.normal.x, def.normal.y, def.normal.z).normalize();
    v0.set(def.pos.x, def.pos.y, def.pos.z).addScaledVector(nrm, 0.06);
  } else if (def.pos.y - vfx.groundHeight(def.pos.x, def.pos.z) < 0.6) {
    groundFrame(vfx, def.pos.x, def.pos.z, def.radius, v0, nrm);
  } else {
    nrm.copy(UP);
    v0.set(def.pos.x, def.pos.y, def.pos.z);
  }
  const c = def.color ?? E.neutral.core;
  ringFx.geometry = vfx.geo.ring;
  ringFx.material.color = c;
  ringFx.material.intensity = def.intensity ?? 2.5;
  ringFx.material.opaque = def.opaque ?? 0;
  ringFx.material.alpha = def.wake ?? 1;
  ringFx.life = life;
  ringShape.setScalar(def.radius);
  if ((def.wake ?? 1) > 0.01) vfx.meshEffect(ringFx);
  ringThinFx.geometry = vfx.geo.ringThin;
  ringThinFx.material.color = c;
  ringThinFx.material.intensity = (def.intensity ?? 2.5) * 1.3;
  ringThinFx.material.opaque = def.opaque ?? 0;
  ringThinFx.life = life * 0.7;
  ringShape.setScalar(def.radius * 1.25);
  vfx.meshEffect(ringThinFx);
};

export const flash = (vfx: Vfx, def: FlashDef): void => {
  const life = def.life ?? 0.1;
  const o = O();
  o.size = def.radius * 2; o.life = life;
  if (def.color !== undefined) o.tint = def.color;
  vfx.burst('impactFlash', def.pos, o);
  const s = O();
  s.size = def.radius * 2.6; s.life = life * 1.6;
  if (def.color !== undefined) s.tint = def.color;
  vfx.burst('flashStar', def.pos, s);
  if (def.light !== false) {
    vfx.light({ pos: liftedLight(def.pos, def.radius), color: def.color ?? 0xffffff, intensity: 90 * def.radius * def.radius, distance: 5 + def.radius * 5, life: Math.max(0.15, life * 2.5) });
  }
};

const beamDef: { -readonly [K in keyof RibbonDef]: RibbonDef[K] } = {
  mode: 'strip', width: 0.4, life: 0.25, hold: 0.1, color: 0xffffff, coreColor: 0xffffff, intensity: 1.9,
  core: 0.22, edgePower: 2.2, erode: [-0.1, 1.05], softness: 0.18, noiseTile: [0.35, 0.5], noiseSpeed: 3, taper: 'ends',
};

export const beam = (vfx: Vfx, bolts: StripSystem, def: BeamDef): void => {
  const life = def.life ?? 0.35;
  beamDef.width = def.width;
  beamDef.color = def.color;
  beamDef.coreColor = def.coreColor ?? 0xffffff;
  beamDef.hold = life * 0.3;
  beamDef.life = life * 0.7;
  const slot = bolts.acquire(beamDef, vfx.time);
  const gen = bolts.genOf(slot);
  const n = 17;
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);
    bolts.push(slot, gen, def.from.x + (def.to.x - def.from.x) * f, def.from.y + (def.to.y - def.from.y) * f, def.from.z + (def.to.z - def.from.z) * f);
  }
  const o = O();
  o.size = def.width * 1.8; o.tint = def.color; o.life = life * 0.5;
  vfx.burst('impactFlash', def.from, o);
  if (def.impact !== false) {
    const p = O();
    p.size = def.width * 2.6; p.tint = def.color; p.life = life * 0.6;
    vfx.burst('impactFlash', def.to, p);
    const q = O();
    q.tint = def.color; q.countScale = 0.7 * vfx.detailAt(def.to);
    v0.set(def.from.x - def.to.x, def.from.y - def.to.y, def.from.z - def.to.z);
    q.dir = v0; q.spread = 1.2;
    vfx.burst('hitSparks', def.to, q);
    vfx.light({ pos: liftedLight(def.to, 0.3), color: def.color, intensity: 70 * def.width, distance: 8, life: life });
  }
};

export const lightningImpact = (vfx: Vfx, def: LightningDef): void => {
  const w = def.width ?? 0.5;
  const c = def.color ?? E.lightning.body;
  const d = vfx.detailAt(def.to);
  const o = O();
  o.size = w * 2.4; o.life = 0.1; o.tint = c;
  vfx.burst('impactFlash', def.to, o);
  const s = O();
  s.size = w * 4.5; s.tint = c;
  vfx.burst('flashStar', def.to, s);
  const p = O();
  p.countScale = d; p.scale = 0.6 + w;
  v0.set(def.from.x - def.to.x, def.from.y - def.to.y, def.from.z - def.to.z);
  p.dir = v0; p.spread = 1.4;
  vfx.burst('lightningSparks', def.to, p);
  const q = O();
  q.size = w * 1.3; q.life = 0.08; q.tint = c;
  vfx.burst('impactFlash', def.from, q);
  vfx.light({ pos: liftedLight(def.to, w), color: c, intensity: 200 * w, distance: 14, life: 0.3, flicker: 0.5 });
  vfx.onFlash?.(Math.min(0.8, 0.5 * w), def.to);
};

// ---------------------------------------------------------------------------
// explosions
// ---------------------------------------------------------------------------

/** Scratch mesh-effect def reused by the recipes (fields are overwritten per use). */
const fx: MeshEffectDef = { geometry: undefined as unknown as THREE.BufferGeometry, material: {}, position: v1, life: 1 };
const resetFx = (g: THREE.BufferGeometry, life: number): MeshEffectDef => {
  fx.geometry = g; fx.life = life; fx.position = v1;
  fx.direction = undefined; fx.rotation = undefined; fx.roll = undefined; fx.spin = undefined; fx.scale = undefined; fx.shape = undefined;
  fx.erode = undefined; fx.alpha = undefined; fx.glow = undefined; fx.delay = undefined; fx.velocity = undefined; fx.drag = undefined;
  fx.gravity = undefined; fx.follow = undefined; fx.path = undefined; fx.intro = undefined;
  return fx;
};
const shapeV = new THREE.Vector3();

export const explosion = (vfx: Vfx, el: VfxElement, pos: Vec3like, S: number): void => {
  const d = vfx.detailAt(pos);
  const ground = vfx.groundHeight(pos.x, pos.z);
  const nearGround = pos.y - ground < 1.3 * S;
  gp.set(pos.x, ground + 0.05, pos.z);
  v1.set(pos.x, pos.y, pos.z);
  const geo = vfx.geo;

  switch (el) {
    case 'fire': {
      flash(vfx, { pos, radius: 0.8 * S, color: E.fire.core, life: 0.07, light: false });
      // eroding fireball: yellow-hot when it opens, cooling to red where it tears
      let m = resetFx(geo.blob, 0.55);
      m.material = MAT.fireball;
      m.scale = [0.35 * S, 1.55 * S, 'outQuart']; m.erode = [-0.3, -0.05, 0.4, 0.75, 1.02]; m.glow = [1.25, 1, 0.75, 0.5];
      vfx.meshEffect(m);
      // white-hot core
      m = resetFx(geo.sphereLow, 0.14);
      m.material = { ...MAT.fireCore, intensity: 3, fresnel: 1.5, heat: 4, heatBias: 0.5 };
      m.scale = [0.25 * S, 0.7 * S, 'outCubic']; m.erode = [-0.4, 0.9, 'inQuad'];
      vfx.meshEffect(m);
      let o = O(); o.scale = S; o.countScale = d; vfx.burst('fireBurst', pos, o);
      o = O(); o.scale = S; o.countScale = d * 1.4; vfx.burst('sparks', pos, o);
      o = O(); o.scale = S; o.countScale = d; o.delay = [0.05, 0.3]; o.jitter = 0.6 * S; vfx.burst('embers', pos, o);
      o = O(); o.scale = S; o.countScale = d; o.delay = [0.15, 0.45]; o.jitter = 0.55 * S; vfx.burst('smokeDark', pos, o);
      shockwave(vfx, { pos: nearGround ? gp : pos, radius: 3.4 * S, life: 0.34, color: E.fire.body, intensity: 1.3, wake: 0.7 });
      if (nearGround) {
        o = O(); o.scale = S; o.countScale = d * 0.7; vfx.burst('shockDust', gp, o);
        o = O(); o.scale = S; o.countScale = d; vfx.burst('cinders', gp, o);
        vfx.decal({ kind: 'scorch', pos, radius: 1.7 * S, life: 14 });
      }
      vfx.light({ pos: liftedLight(pos, S), color: E.fire.body, intensity: 150 * S * S, distance: 8 + 6 * S, life: 0.55, decay: 2 });
      vfx.shake(0.55 * S, pos);
      break;
    }
    case 'water': {
      // glossy bursting globe
      let m = resetFx(geo.blob, 0.32);
      m.material = { ...MAT.water, tile: [3, 3], scroll: [0, -0.5], softness: 0.08, erode: 0, displace: 0.35, displaceTile: 0.6, displaceSpeed: 1.5 };
      m.scale = [0.3 * S, 1.15 * S, 'outCubic']; m.erode = [-0.3, 0.05, 0.5, 1.02];
      vfx.meshEffect(m);
      // crown: a sheet thrown up and out whose rim tears into fingers before it falls
      m = resetFx(geo.cone, 0.8);
      m.position = nearGround ? gp : v1; m.direction = UP; m.roll = Math.random() * 6;
      m.shape = shapeV.set(1.9 * S, 1.9 * S, 2.1 * S);
      m.material = MAT.waterSheet;
      m.scale = [0.3, 1, 'outCubic']; m.erode = [0.0, 0.12, 0.3, 0.55, 0.95];
      m.velocity = v2.set(0, 1.2 * S, 0); m.gravity = 0.9;
      vfx.meshEffect(m);
      let o = O(); o.scale = S; o.countScale = d * 0.4; o.size = [0.22, 0.38]; o.speed = [3, 6]; o.spread = 0.8; vfx.burst('splash', pos, o);
      o = O(); o.scale = S; o.countScale = d * 1.4; o.spread = 0.95; o.spreadInner = 0.3; vfx.burst('splash', pos, o);
      o = O(); o.scale = S; o.countScale = d * 1.5; vfx.burst('droplets', pos, o);
      o = O(); o.scale = S; o.countScale = d * 0.7; o.life = [0.6, 1.1]; vfx.burst('mist', pos, o);
      shockwave(vfx, { pos: nearGround ? gp : pos, radius: 2.8 * S, life: 0.5, color: E.water.foam, intensity: 0.9, opaque: 0.6 });
      if (nearGround) {
        o = O(); o.scale = S; vfx.burst('ripple', gp, o);
        vfx.decal({ kind: 'wet', pos, radius: 2 * S, life: 9 });
      }
      vfx.light({ pos: liftedLight(pos, S), color: E.water.body, intensity: 35 * S * S, distance: 8, life: 0.35 });
      vfx.shake(0.3 * S, pos);
      break;
    }
    case 'ice': {
      flash(vfx, { pos, radius: 0.6 * S, color: E.ice.body, life: 0.08, light: false });
      // crystals erupt in a ring, leaning outward
      const n = Math.max(4, Math.round(8 * d));
      const base = nearGround ? gp : v1;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + Math.random() * 0.5;
        const lean = 0.25 + Math.random() * 0.75;
        const rad = (0.15 + lean * 0.6) * S;
        tA.set(Math.cos(a) * lean, 1.1 - lean * 0.45, Math.sin(a) * lean).normalize();
        tB.set(base.x + Math.cos(a) * rad, base.y - 0.08 * S, base.z + Math.sin(a) * rad);
        const m = resetFx(geo.hexPrism, 0.95 + Math.random() * 0.4);
        m.position = tB; m.direction = tA; m.roll = Math.random() * 6;
        const w = (0.17 + Math.random() * 0.15) * S;
        m.shape = shapeV.set(w, w, (1.1 + Math.random() * 1.1) * S * (1.15 - lean * 0.4));
        m.material = MAT.ice;
        m.scale = [0, 1.18, 1, 1, 1, 1]; m.erode = [-0.6, -0.6, -0.6, -0.2, 0.5, 1.05]; m.delay = i * 0.012;
        vfx.meshEffect(m);
      }
      let o = O(); o.scale = S; o.countScale = d; vfx.burst('iceShards', pos, o);
      o = O(); o.scale = S; o.countScale = d * 0.8; o.dir = UP; o.spread = 1.5; o.spreadInner = 1.1; o.speed = [2, 4]; vfx.burst('frostPuff', nearGround ? gp : pos, o);
      o = O(); o.scale = S; o.countScale = d * 0.8; o.jitter = 0.8 * S; vfx.burst('snow', pos, o);
      o = O(); o.scale = S; o.countScale = d; o.jitter = 0.9 * S; o.delay = [0, 0.5]; vfx.burst('glints', pos, o);
      vfx.debris({ pos, count: 7 * d, size: [0.05 * S, 0.13 * S], speed: [3 * S, 7 * S], color: E.ice.body, glow: 0.35, bounce: 0.3, life: [1.4, 2.2] });
      shockwave(vfx, { pos: nearGround ? gp : pos, radius: 2.8 * S, life: 0.4, color: E.ice.frost, intensity: 1.0, opaque: 0.4, wake: 0.6 });
      if (nearGround) vfx.decal({ kind: 'frost', pos, radius: 2.1 * S, life: 11 });
      vfx.light({ pos: liftedLight(pos, S), color: E.ice.body, intensity: 45 * S * S, distance: 9, life: 0.4 });
      vfx.shake(0.4 * S, pos);
      break;
    }
    case 'earth': {
      const at = nearGround ? gp : v1;
      // jagged slabs punch up around the impact, hang, and sink back
      if (nearGround) {
        const n = Math.max(4, Math.round(7 * d));
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + Math.random() * 0.6;
          const rad = (0.35 + Math.random() * 0.45) * S;
          tA.set(Math.cos(a) * 0.6, 1, Math.sin(a) * 0.6).normalize();
          tB.set(gp.x + Math.cos(a) * rad, gp.y - 0.15 * S, gp.z + Math.sin(a) * rad);
          const m = resetFx(geo.rocks[i % 4], 1.6 + Math.random() * 0.5);
          m.position = tB; m.direction = tA; m.roll = Math.random() * 6;
          const w = (0.36 + Math.random() * 0.24) * S;
          m.shape = shapeV.set(w, w, w * (1.5 + Math.random() * 0.9));
          m.material = { ...MAT.rock, heatBias: 0.4 + Math.random() * 0.3 };
          m.scale = [0, 1.15, 1, 1, 1, 1, 0.8, 0.3]; m.erode = -1; m.delay = i * 0.012;
          vfx.meshEffect(m);
        }
      }
      vfx.debris({ pos: at, count: 16 * d, size: [0.09 * S, 0.26 * S], speed: [4.5 * S, 10 * S], spread: 0.85 });
      let o = O(); o.scale = S; o.countScale = d * 1.2; vfx.burst('pebbles', at, o);
      // a thick column of dust thrown straight up, and a low skirt rolling out
      o = O(); o.scale = S * 1.25; o.countScale = d * 1.6; o.speed = [2.5, 7]; o.spread = 0.45; o.alpha = 0.75; vfx.burst('dust', at, o);
      o = O(); o.scale = S; o.countScale = d * 0.7; vfx.burst('sandSpray', at, o);
      if (nearGround) {
        o = O(); o.scale = S * 1.15; o.countScale = d * 1.2; o.alpha = 0.7; vfx.burst('dustRing', gp, o);
        o = O(); o.scale = S; o.countScale = d * 0.8; vfx.burst('shockDust', gp, o);
        vfx.decal({ kind: 'crack', pos, radius: 2.3 * S, life: 16 });
        vfx.decal({ kind: 'dustMark', pos, radius: 3 * S, life: 6 });
      }
      shockwave(vfx, { pos: at, radius: 3 * S, life: 0.35, color: E.earth.dust, intensity: 0.8, opaque: 0.85 });
      vfx.shake(0.75 * S, pos);
      break;
    }
    case 'air': {
      // a thin pressure shell: only its rim catches the light
      let m = resetFx(geo.sphere, 0.28);
      m.material = MAT.airShell;
      m.scale = [0.3 * S, 2.4 * S, 'outExpo']; m.erode = [-0.3, 0.75]; m.alpha = [1, 0.8, 0.3, 0];
      vfx.meshEffect(m);
      // counter-rotating spiral wind lines stacked up the blast
      for (let i = 0; i < 3; i++) {
        m = resetFx(geo.swirl, 0.5 + i * 0.1);
        m.position = v2.set(pos.x, (nearGround ? ground + 0.2 * S : pos.y - 0.5 * S) + i * 0.55 * S, pos.z);
        m.direction = tA.set((Math.random() - 0.5) * 0.3, 1, (Math.random() - 0.5) * 0.3).normalize();
        m.roll = Math.random() * 6; m.spin = (i % 2 === 0 ? 1 : -1) * (12 - i * 2.5);
        m.material = MAT.airLine;
        m.scale = [0.5 * S, (3.0 - i * 0.65) * S, 'outCubic']; m.erode = [-0.1, 0.1, 0.5, 0.95]; m.alpha = [1, 1, 0.8, 0];
        m.delay = i * 0.03;
        vfx.meshEffect(m);
      }
      let o = O(); o.scale = S; o.countScale = d * 1.5; vfx.burst('airBurst', pos, o);
      o = O(); o.scale = S; o.countScale = d * 0.8; vfx.burst('airPuff', pos, o);
      shockwave(vfx, { pos: nearGround ? gp : pos, radius: 4 * S, life: 0.3, color: E.air.body, intensity: 1.1, wake: 0 });
      if (nearGround) {
        o = O(); o.scale = S; o.countScale = d * 0.6; o.alpha = 0.3; vfx.burst('shockDust', gp, o);
        o = O(); o.scale = S; o.countScale = d * 0.7; vfx.burst('leaves', gp, o);
      }
      vfx.shake(0.3 * S, pos);
      break;
    }
    case 'lightning': {
      flash(vfx, { pos, radius: 0.8 * S, color: E.lightning.body, life: 0.08, light: false });
      const m = resetFx(geo.blob, 0.2);
      m.material = MAT.plasma;
      m.scale = [0.3 * S, 1.0 * S, 'outExpo']; m.erode = [-0.1, 0.25, 1]; m.spin = 9;
      vfx.meshEffect(m);
      // arcs crawl outward from the centre to the ground around it
      const arcs = Math.max(3, Math.round(6 * d));
      for (let i = 0; i < arcs; i++) {
        const a = (i / arcs) * Math.PI * 2 + Math.random() * 0.8;
        const r = (1.3 + Math.random() * 1.2) * S;
        tA.set(pos.x + Math.cos(a) * r, 0, pos.z + Math.sin(a) * r);
        tA.y = nearGround ? vfx.groundHeight(tA.x, tA.z) + 0.05 : pos.y + (Math.random() - 0.5) * r;
        vfx.lightning({ from: pos, to: tA, width: 0.2 * S, life: 0.32 + Math.random() * 0.18, forks: 1, jaggedness: 0.22, impact: false });
      }
      let o = O(); o.scale = S; o.countScale = d * 1.3; vfx.burst('lightningSparks', pos, o);
      o = O(); o.scale = S; o.countScale = d; o.jitter = 0.9 * S; o.delay = [0, 0.25]; vfx.burst('ions', pos, o);
      shockwave(vfx, { pos: nearGround ? gp : pos, radius: 3 * S, life: 0.3, color: E.lightning.body, intensity: 1.6, wake: 0.5 });
      if (nearGround) {
        vfx.decal({ kind: 'glowCrack', pos, radius: 1.8 * S, life: 4, color: E.lightning.glow });
        vfx.decal({ kind: 'scorch', pos, radius: 1.0 * S, life: 10, color: E.lightning.edge });
      }
      vfx.light({ pos: liftedLight(pos, S), color: E.lightning.body, intensity: 150 * S * S, distance: 10 + 6 * S, life: 0.35, decay: 1.5, flicker: 0.5 });
      vfx.onFlash?.(Math.min(1, 0.25 * S), pos);
      vfx.shake(0.5 * S, pos);
      break;
    }
    case 'steam': {
      // a soft white body that swells and thins
      const m = resetFx(geo.blob, 0.9);
      m.material = MAT.steam;
      m.scale = [0.4 * S, 1.9 * S, 'outCubic']; m.erode = [-0.2, 0.2, 0.6, 1.0]; m.velocity = v2.set(0, 0.8, 0);
      vfx.meshEffect(m);
      let o = O(); o.scale = S * 1.2; o.countScale = d * 1.5; o.spread = 1.6; o.speed = [1, 3]; vfx.burst('steam', pos, o);
      o = O(); o.scale = S; o.countScale = d; vfx.burst('mist', pos, o);
      o = O(); o.scale = S; o.countScale = d * 0.6; vfx.burst('droplets', pos, o);
      o = O(); o.scale = S; o.countScale = d * 0.6; o.tint = E.steam.body; o.alpha = 0.6; vfx.burst('airBurst', pos, o);
      shockwave(vfx, { pos: nearGround ? gp : pos, radius: 2.6 * S, life: 0.5, color: E.steam.body, intensity: 0.8, opaque: 0.4, wake: 0.6 });
      if (nearGround) vfx.decal({ kind: 'wet', pos, radius: 1.6 * S, life: 6 });
      vfx.shake(0.2 * S, pos);
      break;
    }
    default: {
      flash(vfx, { pos, radius: 0.5 * S, color: E.neutral.body, life: 0.07, light: false });
      const m = resetFx(geo.blob, 0.3);
      m.material = MAT.force;
      m.scale = [0.3 * S, 1.25 * S, 'outExpo']; m.erode = [-0.25, 0.2, 1];
      vfx.meshEffect(m);
      let o = O(); o.scale = S; o.countScale = d * 2.5; o.spread = Math.PI; o.speed = [6, 14]; vfx.burst('hitSparks', pos, o);
      o = O(); o.scale = S; o.countScale = d; vfx.burst('glowMotes', pos, o);
      shockwave(vfx, { pos: nearGround ? gp : pos, radius: 3 * S, life: 0.35, color: E.neutral.body, intensity: 1.3, wake: 0.6 });
      if (nearGround) {
        o = O(); o.scale = S; o.countScale = d * 0.6; vfx.burst('shockDust', gp, o);
        vfx.decal({ kind: 'dustMark', pos, radius: 2 * S, life: 5 });
      }
      vfx.light({ pos: liftedLight(pos, S), color: E.neutral.body, intensity: 40 * S * S, distance: 10, life: 0.3 });
      vfx.shake(0.4 * S, pos);
    }
  }
};

// ---------------------------------------------------------------------------
// impacts
// ---------------------------------------------------------------------------

const impactRing: MeshEffectDef = {
  geometry: undefined as unknown as THREE.BufferGeometry,
  material: { color: 0xffffff, intensity: 2.5, tile: [8, 1], scroll: [0, -0.3], softness: 0.5, heat: 1.6 },
  position: v0, direction: nrm, life: 0.26, shape: ringShape,
  scale: [0.12, 1, 'outCubic'], erode: [-0.05, 0.1, 0.9], alpha: [0.9, 0.7, 0],
};

const surfaceRing = (vfx: Vfx, radius: number, c: ColorLike, intensity: number, life = 0.26, opaque = 0, thin = false): void => {
  impactRing.geometry = thin ? vfx.geo.ringThin : vfx.geo.ring;
  impactRing.material.color = c;
  impactRing.material.intensity = intensity;
  impactRing.material.opaque = opaque;
  impactRing.life = life;
  ringShape.setScalar(radius);
  vfx.meshEffect(impactRing);
};

export const impact = (vfx: Vfx, el: VfxElement, pos: Vec3like, normal: Vec3like, S: number): void => {
  const d = vfx.detailAt(pos);
  nrm.set(normal.x, normal.y, normal.z);
  if (nrm.lengthSq() < 1e-8) nrm.copy(UP); else nrm.normalize();
  // lift off the surface so sprites and the ring do not z-fight with it
  v0.set(pos.x, pos.y, pos.z).addScaledVector(nrm, 0.05);
  v1.copy(v0).addScaledVector(nrm, 0.12 * S);
  lp.copy(v0).addScaledVector(nrm, 0.5 + 0.5 * S);
  const ground = vfx.groundHeight(pos.x, pos.z);
  const onGround = nrm.y > 0.6 && Math.abs(pos.y - ground) < 0.5;
  let o: ParticleOverrides;

  switch (el) {
    case 'fire': {
      o = O(); o.size = 1.0 * S; o.tint = E.fire.core; vfx.burst('impactFlash', v1, o);
      o = O(); o.scale = S; o.countScale = d * 0.8; o.dir = nrm; o.spread = 1.1; vfx.burst('sparks', v1, o);
      o = O(); o.scale = 0.6 * S; o.countScale = d * 0.45; o.dir = nrm; o.spread = 1.2; o.speed = [1, 3.5]; vfx.burst('fireBurst', v1, o);
      o = O(); o.scale = S; o.countScale = d * 0.5; o.dir = nrm; vfx.burst('embers', v1, o);
      surfaceRing(vfx, 1.4 * S, E.fire.body, 2);
      if (onGround) vfx.decal({ kind: 'scorch', pos, radius: 0.85 * S, life: 10 });
      vfx.light({ pos: lp, color: E.fire.body, intensity: 28 * S * S, distance: 7, life: 0.3 });
      vfx.shake(0.18 * S, pos);
      break;
    }
    case 'water': {
      o = O(); o.scale = S; o.countScale = d * 0.7; o.dir = nrm; o.spread = 1.0; o.spreadInner = 0.25; vfx.burst('splash', v1, o);
      o = O(); o.scale = S; o.countScale = d * 0.7; o.dir = nrm; o.spread = 1.4; vfx.burst('droplets', v1, o);
      o = O(); o.scale = 0.7 * S; o.countScale = d * 0.4; vfx.burst('mist', v1, o);
      surfaceRing(vfx, 1.3 * S, E.water.foam, 0.9, 0.34, 0.6);
      if (onGround) {
        o = O(); o.scale = 0.6 * S; vfx.burst('ripple', v0, o);
        vfx.decal({ kind: 'wet', pos, radius: 1.0 * S, life: 7 });
      }
      vfx.shake(0.1 * S, pos);
      break;
    }
    case 'ice': {
      o = O(); o.size = 0.7 * S; o.tint = E.ice.body; vfx.burst('impactFlash', v1, o);
      o = O(); o.scale = S; o.countScale = d * 0.7; o.dir = nrm; o.spread = 1.1; vfx.burst('iceShards', v1, o);
      o = O(); o.scale = 0.7 * S; o.countScale = d * 0.5; vfx.burst('frostPuff', v1, o);
      o = O(); o.scale = S; o.countScale = d * 0.7; o.jitter = 0.4 * S; vfx.burst('glints', v1, o);
      surfaceRing(vfx, 1.2 * S, E.ice.frost, 1.0, 0.26, 0.4);
      if (onGround) vfx.decal({ kind: 'frost', pos, radius: 1.0 * S, life: 9 });
      vfx.light({ pos: lp, color: E.ice.body, intensity: 12 * S * S, distance: 6, life: 0.25 });
      vfx.shake(0.14 * S, pos);
      break;
    }
    case 'earth': {
      o = O(); o.scale = S; o.countScale = d * 0.7; o.dir = nrm; o.spread = 1.0; vfx.burst('pebbles', v1, o);
      o = O(); o.scale = 0.8 * S; o.countScale = d * 0.8; o.dir = nrm; o.spread = 1.0; o.speed = [1, 3]; vfx.burst('dust', v1, o);
      vfx.debris({ pos: v1, count: 5 * d, dir: nrm, spread: 0.9, size: [0.04 * S, 0.11 * S], speed: [3 * S, 6.5 * S] });
      surfaceRing(vfx, 1.2 * S, E.earth.dust, 0.8, 0.28, 0.85);
      if (onGround) vfx.decal({ kind: 'crack', pos, radius: 1.0 * S, life: 12 });
      vfx.shake(0.25 * S, pos);
      break;
    }
    case 'air': {
      o = O(); o.scale = S; o.countScale = d * 0.6; o.dir = nrm; o.spread = 1.3; vfx.burst('airBurst', v1, o);
      o = O(); o.scale = 0.7 * S; o.countScale = d * 0.5; vfx.burst('airPuff', v1, o);
      surfaceRing(vfx, 1.8 * S, E.air.body, 1.4, 0.22, 0, true);
      const m = resetFx(vfx.geo.swirl, 0.35);
      m.position = v1; m.direction = nrm; m.roll = Math.random() * 6; m.spin = 12;
      m.material = MAT.airLine;
      m.scale = [0.3 * S, 1.3 * S, 'outCubic']; m.erode = [-0.1, 0.2, 0.95]; m.alpha = [1, 0.9, 0];
      vfx.meshEffect(m);
      vfx.shake(0.08 * S, pos);
      break;
    }
    case 'lightning': {
      o = O(); o.size = 0.9 * S; o.tint = E.lightning.body; vfx.burst('impactFlash', v1, o);
      o = O(); o.size = 1.3 * S; o.tint = E.lightning.body; vfx.burst('flashStar', v1, o);
      o = O(); o.scale = S; o.countScale = d * 0.8; o.dir = nrm; o.spread = 1.3; vfx.burst('lightningSparks', v1, o);
      o = O(); o.scale = 0.7 * S; o.countScale = d * 0.6; o.jitter = 0.4 * S; vfx.burst('ions', v1, o);
      // short arcs skitter across the surface
      tA.set(1, 0, 0);
      if (Math.abs(nrm.x) > 0.9) tA.set(0, 1, 0);
      tA.cross(nrm).normalize();
      tB.crossVectors(nrm, tA);
      const arcs = d > 0.6 ? 3 : 2;
      for (let i = 0; i < arcs; i++) {
        const a = (i / arcs) * Math.PI * 2 + Math.random() * 1.5;
        const r = (0.7 + Math.random() * 0.6) * S;
        v2.copy(v0).addScaledVector(tA, Math.cos(a) * r).addScaledVector(tB, Math.sin(a) * r).addScaledVector(nrm, 0.04);
        vfx.lightning({ from: v1, to: v2, width: 0.12 * S, life: 0.26, forks: 0, jaggedness: 0.25, impact: false });
      }
      surfaceRing(vfx, 1.3 * S, E.lightning.body, 2.2, 0.2);
      if (onGround) vfx.decal({ kind: 'glowCrack', pos, radius: 0.8 * S, life: 2.5, color: E.lightning.glow });
      vfx.light({ pos: lp, color: E.lightning.body, intensity: 40 * S * S, distance: 8, life: 0.22, flicker: 0.5 });
      vfx.shake(0.16 * S, pos);
      break;
    }
    case 'steam': {
      o = O(); o.scale = 0.7 * S; o.countScale = d * 0.7; o.dir = nrm; o.spread = 1.1; vfx.burst('steam', v1, o);
      o = O(); o.scale = 0.6 * S; o.countScale = d * 0.5; vfx.burst('mist', v1, o);
      o = O(); o.scale = S; o.countScale = d * 0.4; o.dir = nrm; o.spread = 1.3; vfx.burst('droplets', v1, o);
      surfaceRing(vfx, 1.1 * S, E.steam.body, 0.8, 0.35, 0.4);
      if (onGround) vfx.decal({ kind: 'wet', pos, radius: 0.8 * S, life: 5 });
      break;
    }
    default: {
      o = O(); o.size = 0.8 * S; vfx.burst('impactFlash', v1, o);
      o = O(); o.scale = S; o.countScale = d; o.dir = nrm; vfx.burst('hitSparks', v1, o);
      surfaceRing(vfx, 1.3 * S, E.neutral.body, 1.2, 0.22, 0, true);
      o = O(); o.scale = 0.6 * S; o.countScale = d * 0.4; o.dir = nrm; vfx.burst('dust', v1, o);
      vfx.light({ pos: lp, color: E.neutral.body, intensity: 16 * S * S, distance: 6, life: 0.2 });
      vfx.shake(0.12 * S, pos);
    }
  }
};
