// Looks of the shared chemistry archetypes: what reactions leave behind
// (steam cloud, burning ground, ice sheet, mud, dust cloud) and the flashes
// that announce them.

import { v3, type Vec3 } from '../../core/math';
import type { Construct, RemoveReason, Zone } from '../../sim/types';
import {
  EFFECT_MATERIALS as MAT,
  type EffectParams, type LightHandle, type MeshEffectHandle, type ParticleDef, type ParticleEmitter,
} from '../vfx';
import { hasZoneSkin, skinConstruct, skinCue, skinZone, type ConstructView, type EntityView, type FxCtx } from './api';
import { CLOUD_PUFF, stoneView } from './defaults';
import { PALETTE, UP, chunks, flashAt, flatDir, puff, rand01, ring, setV, sfx, sfxLoop, stamp } from './util';
import type { LoopHandle } from '../../audio';

const tA = v3(), tB = v3(), tC = v3();
const fullRadius = (z: Zone): number => (z as Zone & { fullRadius?: number }).fullRadius ?? z.radius;
const groundAt = (fx: FxCtx, z: Zone, out: Vec3): Vec3 => {
  const g = fx.ground(z.pos.x, z.pos.z);
  return setV(out, z.pos.x, Math.abs(z.pos.y - g) < 1.5 ? g : z.pos.y, z.pos.z);
};

// ---------------------------------------------------------------------------
// Steam: a billowing white cloud that boils up from the ground and rolls outward
// ---------------------------------------------------------------------------

const STEAM_BILLOW: ParticleDef = {
  ...CLOUD_PUFF, rate: 18, life: [2.2, 3.4], size: [2.3, 3.5], sizeEnd: 1.45, dir: UP, spread: 1.1, speed: [0.3, 0.9], gravity: -0.05,
  turbulence: 0.7, turbulenceFreq: 0.5, color: 0xffffff, colorEnd: 0xdfe6e8, lit: 0.8, alpha: 0.96,
};
const STEAM_ROLL: ParticleDef = {
  ...CLOUD_PUFF, rate: 10, life: [1.6, 2.4], size: [1.6, 2.4], sizeEnd: 1.6, dir: UP, spread: Math.PI / 2, spreadInner: Math.PI / 2 - 0.25, speed: [0.9, 2.2], drag: 1.6,
  gravity: 0, color: 0xfafcfc, colorEnd: 0xe2e8ea, lit: 0.75, alpha: 0.9,
};

class CloudView implements EntityView<Zone> {
  private readonly em: ParticleEmitter[] = [];
  private readonly rates: number[] = [];
  private readonly blobs: MeshEffectHandle[] = [];
  private readonly loop: LoopHandle;
  private readonly at: Vec3 = v3();
  private readonly full: number;
  private t = 0;

  constructor(private readonly fx: FxCtx, z: Zone, private readonly kind: 'steam' | 'dust') {
    const vfx = fx.vfx;
    const R = this.full = fullRadius(z), h = z.def.height;
    const at = groundAt(fx, z, this.at);
    const steam = kind === 'steam';
    const tint = steam ? 0xffffff : 0xcbb086;
    const scale = Math.max(0.6, R / 4);
    const add = (def: ParticleDef | 'steam' | 'sandSpray' | 'dust' | 'pebbles', rate: number, ov: Parameters<typeof vfx.emitter>[1], y: number): ParticleEmitter => {
      const e = vfx.emitter(def, ov);
      e.rate = rate;
      e.position.set(at.x, at.y + y, at.z);
      this.em.push(e);
      this.rates.push(rate);
      return e;
    };
    add(STEAM_BILLOW, steam ? 20 : 17, { jitter: v3(R * 0.62, h * 0.3, R * 0.62), scale, tint }, h * 0.42);
    add(STEAM_ROLL, steam ? 11 : 13, { jitter: v3(R * 0.5, 0.25, R * 0.5), scale, tint }, 0.7);
    if (steam) {
      add('steam', 24, { jitter: v3(R * 0.7, 0.2, R * 0.7), scale: 1.3 }, 0.3);
      stamp(vfx, 'wet', at, R * 1.05, z.until - fx.sim.time + 2, undefined, 0.8);
    } else {
      // grit whirling around the middle of the cloud
      add('sandSpray', 26, { jitter: v3(R * 0.6, h * 0.3, R * 0.6), scale: 1.2 }, h * 0.4);
      add('pebbles', 5, { jitter: R * 0.5 }, 0.6);
      stamp(vfx, 'dustMark', at, R * 1.05, z.until - fx.sim.time + 2, 0xcbb086, 0.9);
    }
    if (fx.quality !== 'low') {
      // a few soft solid hearts so the cloud has a body even between puffs
      const mat: EffectParams = steam
        ? { ...MAT.steam, alpha: 0.75, opaque: 0.8 }
        : { ...MAT.steam, color: 0xcbb086, element: undefined, alpha: 0.7, opaque: 0.85, scroll: [0.25, -0.1] };
      const n = fx.quality === 'high' ? 3 : 2;
      for (let i = 0; i < n; i++) {
        const a = rand01(z.id, i) * 6.283, d = R * 0.35 * (i === 0 ? 0 : 1);
        this.blobs.push(vfx.meshEffect({
          geometry: vfx.geo.blob, material: mat, position: setV(tA, at.x + Math.cos(a) * d, at.y + h * (0.32 + 0.14 * i), at.z + Math.sin(a) * d),
          scale: [0.25, 1, 'outCubic'], shape: v3(1.25, 0.8, 1.25), spin: 0.12 + 0.1 * i, life: Infinity, intro: 0.9,
        }));
        this.blobs[i].setScale(R * (0.5 - 0.08 * i));
      }
    }
    this.loop = sfxLoop(fx.audio, steam ? 'steam.zone' : 'air.zone', at, 0.8, steam ? 1 : 0.75);
  }

  update(dt: number, z: Zone): void {
    this.t += dt;
    const k = Math.min(1, z.radius / this.full);
    if (k < 0.999 || this.t < 1) for (let i = 0; i < this.em.length; i++) this.em[i].rate = this.rates[i] * (0.4 + 0.6 * k) * (this.t < 0.6 ? 2.2 : 1);
    if (this.kind === 'dust') {
      // the grit emitter circles the centre: the cloud turns
      const e = this.em[2];
      const a = this.t * 1.7, r = this.full * 0.45 * k;
      e.position.set(this.at.x + Math.cos(a) * r, e.position.y, this.at.z + Math.sin(a) * r);
      e.velocity.set(-Math.sin(a) * 5, 0.4, Math.cos(a) * 5);
    }
  }

  end(reason: RemoveReason): void {
    for (let i = 0; i < this.em.length; i++) this.em[i].stop();
    const blown = reason === 'reaction' || reason === 'destroyed';
    for (let i = 0; i < this.blobs.length; i++) this.blobs[i].stop(blown ? 0.35 : 1.2);
    this.loop.stop(blown ? 0.3 : 1);
  }
}

// ---------------------------------------------------------------------------
// Burning ground
// ---------------------------------------------------------------------------

const FLAME_TONGUE: EffectParams = { ...MAT.flame, scroll: [0, 2.6], intensity: 1.75, tile: [2, 1] };
const HOT_GROUND: EffectParams = { element: 'fire', intensity: 1.3, alpha: 0.55, tile: [3, 2], scroll: [0.03, 0.05], softness: 0.45, heat: 1.4, heatBias: -0.2, erode: 0.1, maskPower: 0.7 };

class BurnView implements EntityView<Zone> {
  private readonly tongues: MeshEffectHandle[] = [];
  private readonly sizes: number[] = [];
  private readonly glow: MeshEffectHandle;
  private readonly em: ParticleEmitter[] = [];
  private readonly light: LightHandle;
  private readonly loop: LoopHandle;
  private readonly at: Vec3 = v3();
  private t = 0;
  private readonly seed: number;

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx;
    const R = fullRadius(z);
    const at = groundAt(fx, z, this.at);
    this.seed = z.id;
    stamp(vfx, 'scorch', at, R * 1.15, z.until - fx.sim.time + 4, PALETTE.fire.body, 1);
    this.glow = vfx.meshEffect({ geometry: vfx.geo.disc, material: HOT_GROUND, position: setV(tA, at.x, at.y + 0.05, at.z), direction: UP, scale: [0.2, R, 'outCubic'], life: Infinity, intro: 0.3, spin: 0.1 });
    const n = fx.quality === 'high' ? 6 : fx.quality === 'medium' ? 4 : 2;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + rand01(z.id, i) * 0.9, d = i === 0 ? 0 : R * (0.35 + 0.35 * rand01(z.id, i + 9));
      const x = at.x + Math.cos(a) * d, zz = at.z + Math.sin(a) * d;
      const size = (i === 0 ? 0.62 : 0.4 + 0.2 * rand01(z.id, i + 20)) * Math.min(1.4, R / 2.2);
      // teardrop: nose down in the embers, tail licking upward
      this.tongues.push(vfx.meshEffect({
        geometry: vfx.geo.teardrop, material: FLAME_TONGUE, position: setV(tA, x, fx.ground(x, zz) + size * 0.7, zz), direction: setV(tB, (rand01(z.id, i + 30) - 0.5) * 0.3, -1, (rand01(z.id, i + 40) - 0.5) * 0.3),
        shape: v3(0.62, 0.62, 0.8), scale: [0.2, 1, 'outBack'], life: Infinity, intro: 0.25, delay: i * 0.05, roll: rand01(z.id, i + 50) * 6.283, spin: 0.6,
      }));
      this.sizes.push(size);
      this.tongues[i].setScale(size);
    }
    const add = (preset: 'flameLick' | 'embers' | 'smokeDark', rate: number, y: number, j: number): void => {
      const e = vfx.emitter(preset, { jitter: v3(R * j, 0.12, R * j) });
      e.rate = rate;
      e.position.set(at.x, at.y + y, at.z);
      this.em.push(e);
    };
    add('flameLick', 34 * Math.min(2, R / 2.2), 0.2, 0.62);
    add('embers', 14, 0.5, 0.6);
    add('smokeDark', 5, 1.5, 0.4);
    this.light = vfx.light({ pos: setV(tA, at.x, at.y + 0.9, at.z), color: 0xff8a2e, intensity: 55 + R * 12, distance: R * 3 + 3, life: Infinity, decay: 0, flicker: 0.45 });
    this.loop = sfxLoop(fx.audio, 'fire.zone', at, 0.85);
  }

  update(dt: number): void {
    this.t += dt;
    // each tongue breathes on its own beat
    for (let i = 0; i < this.tongues.length; i++) {
      const w = 1 + 0.16 * Math.sin(this.t * (5.3 + i * 1.7) + this.seed + i * 2.1) + 0.08 * Math.sin(this.t * (11.1 + i));
      this.tongues[i].setScale(this.sizes[i] * w);
    }
  }

  end(reason: RemoveReason): void {
    const fade = reason === 'expire' ? 0.7 : 0.25;
    for (let i = 0; i < this.tongues.length; i++) this.tongues[i].stop(fade);
    this.glow.stop(fade + 0.3);
    for (let i = 0; i < this.em.length; i++) this.em[i].stop();
    this.light.stop(fade);
    this.loop.stop(fade);
    puff(this.fx.vfx, 'smokePuff', setV(tA, this.at.x, this.at.y + 0.5, this.at.z), 1.6, undefined, 1.5);
  }
}

// ---------------------------------------------------------------------------
// Mud
// ---------------------------------------------------------------------------

const MUD: EffectParams = {
  color: 0x6a4e36, intensity: 0.85, opaque: 1, lit: 0.95, gloss: 0.6, tile: [3, 3], scroll: [0.012, 0.02], softness: 0.07, erode: 0.12, maskPower: 0.55,
  heat: 1.2, heatBias: -0.15, displace: 0.02, displaceSpeed: 0.3,
};
const MUD_BUBBLE: ParticleDef = {
  shape: 'ring', orient: 'ground', rate: 5, life: [0.5, 0.9], size: [0.14, 0.34], sizeEnd: 2.4, speed: 0, color: 0xa88a66, colorEnd: 0x6a4e36, alpha: 0.85, opaque: 1, lit: 1,
  fadeIn: 0.1, fadeOut: 0.6,
};
const MUD_SPIT: ParticleDef = {
  shape: 'droplet', rate: 7, life: [0.35, 0.6], size: [0.06, 0.13], dir: UP, spread: 0.5, speed: [1.2, 2.6], gravity: 1, color: 0x7a5a3e, colorEnd: 0x5a4330, opaque: 1, lit: 1, alpha: 1,
  fadeOut: 0.2,
};

class MudView implements EntityView<Zone> {
  private readonly pool: MeshEffectHandle;
  private readonly em: ParticleEmitter[] = [];
  private readonly loop: LoopHandle;

  constructor(fx: FxCtx, z: Zone) {
    const vfx = fx.vfx;
    const R = fullRadius(z);
    const at = groundAt(fx, z, tC);
    stamp(vfx, 'wet', at, R * 1.12, z.until - fx.sim.time + 3, 0x4a3524, 1);
    this.pool = vfx.meshEffect({ geometry: vfx.geo.disc, material: MUD, position: setV(tA, at.x, at.y + 0.045, at.z), direction: UP, scale: [0.15, R * 1.04, 'outCubic'], life: Infinity, intro: 0.5 });
    for (const def of [MUD_BUBBLE, MUD_SPIT]) {
      const e = vfx.emitter(def, { jitter: v3(R * 0.6, 0.01, R * 0.6) });
      e.rate = (def.rate ?? 5) * Math.min(2.5, (R * R) / 9);
      e.position.set(at.x, at.y + 0.07, at.z);
      this.em.push(e);
    }
    puff(vfx, 'splash', setV(tA, at.x, at.y + 0.1, at.z), 1.2, 0x7a5a3e, 1);
    this.loop = sfxLoop(fx.audio, 'earth.zone', at, 0.5, 0.7);
  }

  update(): void { /* the mud only bubbles */ }

  end(): void {
    this.pool.stop(0.9);
    for (let i = 0; i < this.em.length; i++) this.em[i].stop();
    this.loop.stop(0.6);
  }
}

// ---------------------------------------------------------------------------
// Slick ice sheet (a construct)
// ---------------------------------------------------------------------------

function iceSheet(fx: FxCtx, c: Construct): ConstructView {
  const vfx = fx.vfx;
  const base = stoneView(fx, c, 'ice');
  const w = c.def.size[0] * c.scale, d = c.def.size[2] * c.scale, top = c.def.size[1] * c.scale;
  const glints = vfx.emitter('glints', { jitter: v3(w * 0.42, 0.02, d * 0.42) });
  glints.rate = Math.min(26, 3 + w * d * 0.35);
  glints.position.set(c.pos.x, c.pos.y + top + 0.06, c.pos.z);
  if (c.rise < 0.95) {
    const at = setV(tA, c.pos.x, c.pos.y + 0.15, c.pos.z);
    puff(vfx, 'frostPuff', at, 1.6, undefined, 2.2);
    ring(vfx, at, Math.max(w, d) * 0.75, PALETTE.ice.core, 0.5, 1.3, 0.3);
    stamp(vfx, 'frost', c.pos, Math.max(w, d) * 0.78, Math.max(4, c.until - fx.sim.time), undefined, 1);
  }
  return {
    update: (dt, q) => base.update(dt, q),
    hit: (damage, pos) => base.hit?.(damage, pos),
    end: (reason, pos, normal, surface) => {
      glints.stop();
      base.end(reason, pos, normal, surface);
    },
  };
}

// ---------------------------------------------------------------------------
// Cues: the flash of each reaction
// ---------------------------------------------------------------------------

const GOUT: EffectParams = { ...MAT.flame, scroll: [0, -3.2], intensity: 2, maskPower: 0.7 };

/** Register the chemistry looks. Safe to call more than once. */
export function installChemSkins(): void {
  if (hasZoneSkin('chem.steam')) return;
  skinZone('chem.steam', (fx, z) => new CloudView(fx, z, 'steam'));
  skinZone('chem.dust', (fx, z) => new CloudView(fx, z, 'dust'));
  skinZone('chem.fire', (fx, z) => new BurnView(fx, z));
  skinZone('chem.mud', (fx, z) => new MudView(fx, z));
  skinConstruct('chem.ice', iceSheet);

  // water meets fire: a hiss and a ball of steam
  skinCue('chem.scald', (fx, cue) => {
    const at = setV(tA, cue.pos.x, cue.pos.y + 0.6, cue.pos.z);
    fx.vfx.explosion('steam', at, Math.max(0.6, cue.scale / 3));
    sfx(fx.audio, 'steam.explode', at, 0.9);
    fx.feel.shake(0.2, at);
  });
  // fire carried on wind: a gout of flame along the gust
  skinCue('chem.flashfire', (fx, cue) => {
    const vfx = fx.vfx;
    const dir = flatDir(cue.dir, tB);
    const from = setV(tA, cue.pos.x, cue.pos.y + 0.9, cue.pos.z);
    vfx.meshEffect({ geometry: vfx.geo.cone, material: GOUT, position: from, direction: dir, shape: v3(cue.scale * 0.36, cue.scale * 0.3, cue.scale), scale: [0.2, 1, 'outCubic'], erode: [-0.2, 1, 'inQuad'], life: 0.55 });
    for (let i = 1; i <= 3; i++) {
      const k = (i / 3) * cue.scale * 0.9;
      const p = setV(tC, from.x + dir.x * k, 0, from.z + dir.z * k);
      p.y = fx.ground(p.x, p.z) + 0.7;
      vfx.explosion('fire', p, 0.55 + 0.2 * i);
    }
    vfx.light({ pos: from, color: 0xff9a3c, intensity: 260, distance: cue.scale * 2.5, life: 0.5 });
    sfx(fx.audio, 'fire.explode', from, 1);
    fx.feel.shake(0.35, from);
  });
  // fire spreading over dry ground
  skinCue('chem.wildfire', (fx, cue) => {
    const at = setV(tA, cue.pos.x, cue.pos.y + 0.4, cue.pos.z);
    fx.vfx.explosion('fire', at, Math.max(0.5, cue.scale / 2.6));
    sfx(fx.audio, 'fire.cast.heavy', at, 0.8, 0.9);
  });
  // water freezing over
  skinCue('chem.freeze', (fx, cue) => {
    const at = setV(tA, cue.pos.x, cue.pos.y + 0.3, cue.pos.z);
    fx.vfx.explosion('ice', at, Math.max(0.5, cue.scale / 2.8));
    ring(fx.vfx, at, cue.scale * 1.2, PALETTE.ice.core, 0.45, 2, 0);
    sfx(fx.audio, 'status.freeze', at, 1);
  });
  // wind lifting dust
  skinCue('chem.gritstorm', (fx, cue) => {
    const at = setV(tA, cue.pos.x, cue.pos.y + 0.5, cue.pos.z);
    puff(fx.vfx, 'shockDust', at, Math.max(1, cue.scale / 2.5), undefined, 2);
    puff(fx.vfx, 'sandSpray', at, 1.6, undefined, 2, UP);
    ring(fx.vfx, at, cue.scale, 0xd9c29a, 0.5, 1, 0.8);
    sfx(fx.audio, 'air.cast.heavy', at, 0.9, 0.85);
  });
  // a gust sweeping a cloud away
  skinCue('chem.clear', (fx, cue) => {
    const at = setV(tA, cue.pos.x, cue.pos.y + 1, cue.pos.z);
    puff(fx.vfx, 'airBurst', at, Math.max(1, cue.scale / 2), undefined, 2);
    ring(fx.vfx, cue.pos, cue.scale * 1.5, 0xffffff, 0.45, 1.1, 0.3);
    sfx(fx.audio, 'air.cast.heavy', at, 0.8, 1.15);
  });
  // soaked stonework going soft
  skinCue('chem.slump', (fx, cue) => {
    const h = Math.max(0.5, cue.scale);
    for (let i = 0; i < 3; i++) puff(fx.vfx, 'droplets', setV(tA, cue.pos.x, cue.pos.y + h * (0.3 + 0.3 * i), cue.pos.z), 1.2, 0x7a5a3e, 1.5);
    stamp(fx.vfx, 'wet', cue.pos, 1.8, 8, 0x4a3524, 1);
    sfx(fx.audio, 'water.impact.light', cue.pos, 0.8, 0.7);
  });
  // a frozen fighter struck hard: the ice bursts off them
  skinCue('chem.shatter', (fx, cue) => {
    const vfx = fx.vfx;
    puff(vfx, 'iceShards', cue.pos, 1.8, undefined, 3, cue.dir);
    puff(vfx, 'frostPuff', cue.pos, 1.8, undefined, 2);
    chunks(vfx, cue.pos, 14, 0xc4ecf6, 0.22, 9, cue.dir, 1.3, 0.4);
    flashAt(vfx, cue.pos, cue.scale * 0.9, 0xffffff, 0.12, true);
    ring(vfx, cue.pos, cue.scale, PALETTE.ice.core, 0.35, 2.4, 0, cue.dir);
    sfx(fx.audio, 'ice.construct.break', cue.pos, 1.1, 1.1);
    fx.feel.shake(0.35, cue.pos);
  });
  // lightning jumping through the wet to the next fighter
  skinCue('chem.arc', (fx, cue) => {
    const from = setV(tA, cue.pos.x, cue.pos.y, cue.pos.z);
    const to = cue.target >= 0 && fx.sim.fighters.has(cue.target)
      ? fx.chest(cue.target, tB)
      : setV(tB, cue.pos.x + cue.dir.x, cue.pos.y + cue.dir.y, cue.pos.z + cue.dir.z);
    fx.vfx.lightning({ from, to, width: 0.4, life: 0.4, forks: 2, seed: cue.owner * 31 + cue.target });
    sfx(fx.audio, 'lightning.impact.light', to, 0.9);
  });
}
