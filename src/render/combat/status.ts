// Status looks: what each status does to a fighter's body, in third person
// and (smaller, at the hands) in first person. Everything comes from the
// effects library's pools; a look starts when the status appears on the
// fighter and is released when it ends or the fighter goes away.

import * as THREE from 'three';
import type { AudioEngine } from '../../audio';
import { v3, type Vec3 } from '../../core/math';
import type { Quality } from '../../core/settings';
import { STATUS_COUNT, Status, type ElementId, type Fighter } from '../../sim/types';
import { RENDER_ORDER } from '../shared';
import { FLOW_STREAK } from '../skins/defaults';
import { PALETTE, SIGNAL, UP, chunks, flashAt, puff, ring, setV, sfx, stamp } from '../skins/util';
import {
  EFFECT_MATERIALS as MAT,
  type EffectParams, type LightHandle, type LightningDef, type MeshEffectHandle, type ParticleDef, type ParticleEmitter, type ParticlePreset,
  type RibbonHandle, type Vfx,
} from '../vfx';

export const CHEST = 0, HEAD = 1, FEET = 2, HAND_L = 3, HAND_R = 4, FOOT_L = 5, FOOT_R = 6;

/** What the looks need to know about the body they decorate. */
export interface StatusHost {
  /** World position of a body point (CHEST, HEAD, FEET, HAND_L…). In first person the avatar is hidden: hands come from the arms. */
  anchor(which: number, out: Vec3): Vec3;
  readonly firstPerson: boolean;
  /** Body height in metres. */
  readonly tall: number;
  /** Unit look direction, horizontal. */
  readonly forward: Vec3;
  setTint(color: number | null, amount: number): void;
}

interface Emit {
  preset: ParticlePreset | ParticleDef;
  rate: number;
  at: number;
  /** Spawn box half-extents as fractions of the body height (x and z share the first). */
  box?: readonly [number, number];
  scale?: number;
  tint?: number;
  dir?: Vec3;
}
interface Look {
  /** Emitters on an avatar. */
  body: readonly Emit[];
  /** Emitters at the first-person hands. */
  hands: readonly Emit[];
  light?: { color: number; intensity: number; distance: number; flicker: number };
  sound?: string;
  tint?: readonly [number, number];
}

const HUSH_MOTE: ParticleDef = {
  shape: 'soft', rate: 14, life: [0.9, 1.5], size: [0.05, 0.11], speed: [0.1, 0.4], spread: Math.PI, gravity: -0.03, turbulence: 0.25, drag: 0.6,
  color: 0xa4a4a4, colorEnd: 0x6e6e6e, alpha: 0.85, opaque: 0.85, lit: 0.5, fadeIn: 0.2, fadeOut: 0.5,
};
const SLOW_MOTE: ParticleDef = {
  shape: 'soft', rate: 10, life: [1.0, 1.6], size: [0.1, 0.17], dir: v3(0, -1, 0), spread: 0.3, speed: [0.3, 0.7], drag: 0.4,
  color: 0x9484e6, colorEnd: 0x4a3f8a, alpha: 0.9, opaque: 0.9, lit: 0.4, fadeIn: 0.2, fadeOut: 0.45,
};
const DRIP: ParticleDef = {
  shape: 'droplet', rate: 12, life: [0.45, 0.8], size: [0.035, 0.07], dir: v3(0, -1, 0), spread: 0.35, speed: [0.2, 0.9], gravity: 1, stretch: 0.03,
  color: 0xd9f6ff, colorEnd: 0x2fa7c9, alpha: 0.95, opaque: 0.8, fadeOut: 0.25,
};

/** Cold air sinking off ice: small and thin, so the frozen shape stays readable through it. */
const FROST_WISP: ParticleDef = {
  shape: 'smoke', rate: 6, life: [0.7, 1.2], size: [0.14, 0.26], sizeEnd: 1.8, speed: [0.05, 0.25], spread: Math.PI, gravity: 0.05, drag: 0.8, turbulence: 0.2,
  color: 0xf4fcff, colorEnd: 0xcfeaf5, alpha: 0.42, fadeIn: 0.25, fadeOut: 0.5, opaque: 0.6, lit: 0.7, spin: [0.1, 0.4],
};

const WIDE: readonly [number, number] = [0.17, 0.3];
const SLIM: readonly [number, number] = [0.12, 0.12];

const LOOKS: Partial<Record<Status, Look>> = {
  [Status.Burning]: {
    body: [{ preset: 'flameLick', rate: 24, at: CHEST, box: WIDE, scale: 0.8 }, { preset: 'embers', rate: 9, at: CHEST, box: WIDE }, { preset: 'flameLick', rate: 8, at: HEAD, box: SLIM, scale: 0.5 }],
    hands: [{ preset: 'flameLick', rate: 9, at: HAND_L, scale: 0.28 }, { preset: 'flameLick', rate: 9, at: HAND_R, scale: 0.28 }, { preset: 'embers', rate: 5, at: HAND_R, scale: 0.5 }],
    light: { color: 0xff8a3c, intensity: 11, distance: 4, flicker: 0.45 },
    sound: 'status.burn',
    tint: [0xff6a1e, 0.2],
  },
  [Status.Soaked]: {
    body: [{ preset: DRIP, rate: 34, at: CHEST, box: [0.2, 0.34], scale: 1.15 }, { preset: 'droplets', rate: 8, at: HEAD, box: SLIM, scale: 0.6 }],
    hands: [{ preset: DRIP, rate: 5, at: HAND_L, scale: 0.6 }, { preset: DRIP, rate: 5, at: HAND_R, scale: 0.6 }],
    sound: 'status.soak',
    tint: [0x123c5a, 0.34],
  },
  [Status.Chilled]: {
    body: [{ preset: 'snow', rate: 9, at: CHEST, box: [0.22, 0.3] }],
    hands: [{ preset: 'snow', rate: 4, at: HAND_L, scale: 0.5 }, { preset: 'snow', rate: 4, at: HAND_R, scale: 0.5 }],
    tint: [0x8fd0ee, 0.26],
  },
  [Status.Frozen]: {
    body: [{ preset: FROST_WISP, rate: 7, at: FEET, box: [0.3, 0.1] }, { preset: 'snow', rate: 6, at: HEAD, box: [0.25, 0.1] }],
    hands: [{ preset: FROST_WISP, rate: 3, at: HAND_L, scale: 0.3 }, { preset: FROST_WISP, rate: 3, at: HAND_R, scale: 0.3 }],
    sound: 'status.freeze',
  },
  [Status.Rooted]: { body: [{ preset: 'pebbles', rate: 3, at: FEET, box: [0.16, 0.03], scale: 0.6 }], hands: [] },
  [Status.Shocked]: {
    body: [{ preset: 'lightningSparks', rate: 24, at: CHEST, box: WIDE }],
    hands: [{ preset: 'lightningSparks', rate: 9, at: HAND_L, scale: 0.4 }, { preset: 'lightningSparks', rate: 9, at: HAND_R, scale: 0.4 }],
    light: { color: 0xb8a6ff, intensity: 13, distance: 4, flicker: 0.9 },
    sound: 'status.shock',
    tint: [0xb8a6ff, 0.2],
  },
  [Status.Blinded]: { body: [{ preset: 'dust', rate: 18, at: HEAD, box: SLIM, scale: 0.55 }], hands: [] },
  [Status.Slowed]: {
    body: [{ preset: SLOW_MOTE, rate: 20, at: CHEST, box: [0.2, 0.36] }],
    hands: [{ preset: SLOW_MOTE, rate: 4, at: HAND_L, scale: 0.4 }, { preset: SLOW_MOTE, rate: 4, at: HAND_R, scale: 0.4 }],
    tint: [0x5a4aa0, 0.22],
  },
  [Status.Hushed]: {
    body: [{ preset: HUSH_MOTE, rate: 24, at: CHEST, box: [0.2, 0.32], scale: 1.4 }],
    hands: [{ preset: HUSH_MOTE, rate: 5, at: HAND_L, scale: 0.5 }, { preset: HUSH_MOTE, rate: 5, at: HAND_R, scale: 0.5 }],
    tint: [0x8c8c8c, 0.6],
  },
  [Status.Launched]: { body: [{ preset: 'airWisp', rate: 24, at: FEET, box: SLIM }], hands: [] },
  [Status.Hasted]: { body: [{ preset: 'airWisp', rate: 10, at: FEET, box: SLIM, scale: 0.7 }], hands: [] },
  [Status.Fortified]: {
    body: [{ preset: 'glints', rate: 7, at: CHEST, box: WIDE, tint: 0xe8c890 }],
    hands: [{ preset: 'glints', rate: 3, at: HAND_L, scale: 0.5, tint: 0xe8c890 }, { preset: 'glints', rate: 3, at: HAND_R, scale: 0.5, tint: 0xe8c890 }],
    tint: [0xb89468, 0.3],
  },
  [Status.Invulnerable]: {
    body: [{ preset: 'glowMotes', rate: 9, at: CHEST, box: WIDE, tint: 0xfff0c0 }],
    hands: [{ preset: 'glowMotes', rate: 3, at: HAND_L, scale: 0.5, tint: 0xfff0c0 }, { preset: 'glowMotes', rate: 3, at: HAND_R, scale: 0.5, tint: 0xfff0c0 }],
    tint: [0xfff2cc, 0.16],
  },
  [Status.Empowered]: {
    body: [{ preset: 'chargeMotes', rate: 16, at: CHEST, box: [0.22, 0.3] }],
    hands: [{ preset: 'chargeMotes', rate: 6, at: HAND_L, scale: 0.4 }, { preset: 'chargeMotes', rate: 6, at: HAND_R, scale: 0.4 }],
  },
};

/** Which tint wins when several statuses want one. */
const TINT_ORDER: readonly Status[] = [Status.Hushed, Status.Burning, Status.Shocked, Status.Fortified, Status.Chilled, Status.Soaked, Status.Slowed, Status.Invulnerable];

// (fully alpha-blended: any additive part would push the sunlit scene behind it over the bloom threshold)
const ICE_SHELL: EffectParams = { ...MAT.ice, opaque: 1, alpha: 0.66, gloss: 0.45 };
const STONE_SKIN: EffectParams = { color: 0xe8d2a8, intensity: 1.05, alpha: 0.42, rim: 1.7, flat: true, tile: [3, 3], scroll: [0.05, -0.08], softness: 0.3 };
const HALO: EffectParams = { color: 0xfff3d0, intensity: 1.25, alpha: 0.36, rim: 1.5, tile: [2, 2], scroll: [0, -0.2], softness: 0.5 };
const BUBBLE: EffectParams = {
  color: 0xffffff, intensity: 1.35, alpha: 0.55, rim: 1.25, flat: true, tile: [3, 2], scroll: [0.02, 0.03], softness: 0.035, erode: -0.3,
  edgeColor: 0xffffff, edgeWidth: 5, side: 'double',
};

class Active {
  readonly em: ParticleEmitter[] = [];
  readonly specs: Emit[] = [];
  readonly mesh: MeshEffectHandle[] = [];
  readonly ribbons: RibbonHandle[] = [];
  light: LightHandle | null = null;
  timer = 0;
  n = 0;
}

const tA = v3(), tB = v3(), tC = v3();
const boxS = v3();
const arc: LightningDef = { from: tA, to: tB, width: 0.14, life: 0.16, forks: 0, jaggedness: 0.32, impact: false, flickers: 2 };

export class StatusLooks {
  private mask = 0;
  private readonly slots: (Active | null)[] = new Array(STATUS_COUNT).fill(null);
  private tintOf = -1;
  private shield: THREE.Mesh | null = null;
  private shieldMat: THREE.ShaderMaterial | null = null;
  private shieldPeak = 0;
  private shieldShown = 0;
  private shieldPulse = 0;
  private wasFp = false;

  constructor(private readonly vfx: Vfx, private readonly audio: AudioEngine, private readonly scene: THREE.Scene, private quality: Quality, private readonly element: () => ElementId) {}

  setQuality(q: Quality): void { this.quality = q; }

  /** Start, move and end looks to match the fighter's statuses and shield. `now` is the session time. */
  update(dt: number, f: Fighter, host: StatusHost, now: number): void {
    if (host.firstPerson !== this.wasFp) {
      // the looks differ between the two views: start over in the new one
      this.release(false);
      this.wasFp = host.firstPerson;
    }
    let mask = 0;
    if (f.alive) for (let i = 0; i < STATUS_COUNT; i++) if (f.statuses[i].until > now) mask |= 1 << i;
    const changed = mask ^ this.mask;
    if (changed !== 0) {
      for (let i = 0; i < STATUS_COUNT; i++) {
        const bit = 1 << i;
        if (!(changed & bit)) continue;
        if (mask & bit) this.start(i as Status, f, host); else this.stop(i as Status, host, f.alive);
      }
      this.mask = mask;
      this.retint(host);
    }
    for (let i = 0; i < STATUS_COUNT; i++) {
      const a = this.slots[i];
      if (a) this.tick(i as Status, a, dt, f, host);
    }
    this.updateShield(dt, f, host);
  }

  /** True while the given status is being shown. */
  has(s: Status): boolean { return (this.mask & (1 << s)) !== 0; }

  private retint(host: StatusHost): void {
    let pick = -1;
    if (!(this.mask & (1 << Status.Frozen))) {
      for (let i = 0; i < TINT_ORDER.length; i++) if (this.mask & (1 << TINT_ORDER[i])) { pick = TINT_ORDER[i]; break; }
    }
    if (pick === this.tintOf) return;
    this.tintOf = pick;
    const t = pick >= 0 ? LOOKS[pick as Status]?.tint : undefined;
    if (t) host.setTint(t[0], t[1]); else host.setTint(null, 0);
  }

  private start(s: Status, f: Fighter, host: StatusHost): void {
    const look = LOOKS[s];
    const a = new Active();
    this.slots[s] = a;
    const vfx = this.vfx, fp = host.firstPerson, tall = host.tall;
    const low = this.quality === 'low';
    if (look) {
      const list = fp ? look.hands : look.body;
      for (let i = 0; i < list.length; i++) {
        const sp = list[i];
        if (low && i > 0 && !fp) break;
        const b = sp.box;
        const e = vfx.emitter(sp.preset, {
          jitter: b ? setV(boxS, b[0] * tall, b[1] * tall, b[0] * tall) : 0.06, scale: (sp.scale ?? 1) * (fp ? 1 : tall / 1.8), tint: sp.tint ?? (s === Status.Empowered ? PALETTE[this.element()].body : undefined),
          dir: sp.dir,
        });
        e.rate = sp.rate * (low ? 0.6 : 1);
        host.anchor(sp.at, tA);
        e.position.set(tA.x, tA.y, tA.z);
        a.em.push(e);
        a.specs.push(sp);
      }
      const l = look.light;
      if (l && !fp) a.light = vfx.light({ pos: host.anchor(CHEST, tA), color: l.color, intensity: l.intensity, distance: l.distance, life: Infinity, decay: 0, flicker: l.flicker });
      if (look.sound) sfx(this.audio, look.sound, fp ? null : host.anchor(CHEST, tA), fp ? 0.7 : 0.9);
    }
    const k = tall / 1.8;
    switch (s) {
      case Status.Frozen:
        if (!fp) {
          const c = host.anchor(CHEST, tA);
          setV(tB, c.x, host.anchor(FEET, tB).y + tall * 0.5, c.z);
          a.mesh.push(vfx.meshEffect({ geometry: vfx.geo.rocks[2], material: ICE_SHELL, position: tB, shape: v3(0.62 * k, 1.12 * k, 0.62 * k), scale: [0.4, 1, 'outBack'], life: Infinity, intro: 0.16, roll: f.id * 1.7 }));
          if (!low) {
            // crystals crowding the feet
            const feet = host.anchor(FEET, tC);
            for (let i = 0; i < 3; i++) {
              const ang = f.id + i * 2.1;
              a.mesh.push(vfx.meshEffect({
                geometry: vfx.geo.hexPrism, material: ICE_SHELL, position: setV(tB, feet.x + Math.cos(ang) * 0.3 * k, feet.y - 0.05, feet.z + Math.sin(ang) * 0.3 * k),
                direction: setV(tA, Math.cos(ang) * 0.55, 1, Math.sin(ang) * 0.55), shape: v3(0.16 * k, 0.16 * k, (0.55 + 0.15 * i) * k), scale: [0.1, 1, 'outBack'], life: Infinity, intro: 0.2, delay: 0.04 * i,
              }));
            }
          }
          puff(vfx, 'iceShards', host.anchor(CHEST, tA), 0.7 * k, undefined, 0.8);
          puff(vfx, 'snow', host.anchor(CHEST, tA), 1.2 * k, undefined, 1.5);
        }
        break;
      case Status.Soaked:
        if (!fp) stamp(vfx, 'wet', host.anchor(FEET, tA), 0.75 * k, 4);
        break;
      case Status.Rooted: {
        for (const which of [FOOT_L, FOOT_R]) {
          const p = host.anchor(which, tA);
          a.mesh.push(vfx.meshEffect({ geometry: vfx.geo.rocks[which === FOOT_L ? 0 : 2], material: MAT.rock, position: setV(tB, p.x, p.y + 0.07, p.z), shape: v3(0.25 * k, 0.21 * k, 0.3 * k), scale: [0.1, 1, 'outBack'], life: Infinity, intro: 0.18, roll: which }));
        }
        const feet = host.anchor(FEET, tA);
        stamp(vfx, 'crack', feet, 0.8 * k, 5);
        puff(vfx, 'pebbles', setV(tB, feet.x, feet.y + 0.1, feet.z), 0.8, undefined, 1);
        sfx(this.audio, 'earth.impact.light', fp ? null : feet, 0.7, 0.8);
        break;
      }
      case Status.Hasted:
      case Status.Launched:
        if (!fp) {
          for (let i = 0; i < 2; i++) a.ribbons.push(vfx.ribbon({ width: 0.1 * k, life: s === Status.Hasted ? 0.26 : 0.4, color: s === Status.Hasted ? 0xfff0c0 : 0xffffff, intensity: 1.6, alpha: 0.8, softness: 0.1 }));
        } else {
          // air rushing past the camera
          const e = vfx.emitter(FLOW_STREAK, { jitter: 2.2, speed: [14, 22], life: [0.25, 0.45], tint: s === Status.Hasted ? 0xfff0c0 : 0xffffff });
          e.rate = 26;
          a.em.push(e);
          a.specs.push({ preset: FLOW_STREAK, rate: 26, at: -1 });
        }
        break;
      case Status.Fortified:
        if (!fp) a.mesh.push(vfx.meshEffect({ geometry: vfx.geo.rocks[2], material: STONE_SKIN, position: host.anchor(CHEST, tA), shape: v3(0.56 * k, 1.05 * k, 0.56 * k), scale: [0.5, 1, 'outBack'], life: Infinity, intro: 0.2, spin: 0.25 }));
        break;
      case Status.Invulnerable:
        if (!fp) a.mesh.push(vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: HALO, position: host.anchor(CHEST, tA), shape: v3(0.62 * k, 1.08 * k, 0.62 * k), scale: [0.5, 1, 'outCubic'], life: Infinity, intro: 0.25 }));
        break;
      case Status.Empowered: {
        const feet = host.anchor(FEET, tA);
        a.mesh.push(vfx.meshEffect({
          geometry: vfx.geo.swirl, material: { color: SIGNAL[this.element()], intensity: 1.8, tile: [3, 1], scroll: [-1.4, 0], softness: 0.12, heat: 3, heatBias: 0.3 },
          position: setV(tB, feet.x, feet.y + 0.08, feet.z), direction: UP, scale: [0.2, 0.85 * k, 'outBack'], spin: 3.2, life: Infinity, intro: 0.25,
        }));
        break;
      }
      default:
        break;
    }
  }

  private tick(s: Status, a: Active, dt: number, f: Fighter, host: StatusHost): void {
    const vfx = this.vfx, fp = host.firstPerson;
    for (let i = 0; i < a.em.length; i++) {
      const at = a.specs[i].at;
      if (at < 0) {
        // first-person rush: spawn ahead, fly back past the eye
        const c = host.anchor(HEAD, tA), fw = host.forward;
        a.em[i].position.set(c.x + fw.x * 9, c.y + fw.y * 9, c.z + fw.z * 9);
        a.em[i].direction.set(-fw.x, -fw.y, -fw.z);
        continue;
      }
      const p = host.anchor(at, tA);
      a.em[i].position.set(p.x, p.y, p.z);
    }
    if (a.light) a.light.setPosition(host.anchor(CHEST, tA));
    a.timer -= dt;
    switch (s) {
      case Status.Chilled:
        if (a.timer <= 0) {
          a.timer = 1.5;
          // a breath of frost
          const h = host.anchor(HEAD, tA), fw = host.forward;
          setV(tB, h.x + fw.x * (fp ? 0.5 : 0.22), h.y - (fp ? 0.12 : 0.04), h.z + fw.z * (fp ? 0.5 : 0.22));
          puff(vfx, 'frostPuff', tB, fp ? 0.3 : 0.38, undefined, 0.5, fw, setV(tC, fw.x * 0.9, 0.1, fw.z * 0.9));
        }
        break;
      case Status.Frozen:
        if (a.mesh.length > 0) {
          const c = host.anchor(CHEST, tA);
          a.mesh[0].setPosition(setV(tB, c.x, host.anchor(FEET, tB).y + host.tall * 0.5, c.z));
        }
        break;
      case Status.Rooted:
        for (let i = 0; i < a.mesh.length; i++) {
          const p = host.anchor(i === 0 ? FOOT_L : FOOT_R, tA);
          a.mesh[i].setPosition(setV(tB, p.x, p.y + 0.07, p.z));
        }
        break;
      case Status.Shocked:
        if (a.timer <= 0) {
          a.timer = 0.11 + 0.1 * Math.random();
          // short arcs crawling over the body (between the hands in first person)
          const from = host.anchor(fp ? HAND_L : CHEST, tA);
          const to = host.anchor(fp ? HAND_R : a.n++ % 2 ? HEAD : FEET, tB);
          if (!fp) {
            const r = host.tall * 0.2;
            from.x += (Math.random() - 0.5) * r; from.y += (Math.random() - 0.5) * r * 2; from.z += (Math.random() - 0.5) * r;
            to.x += (Math.random() - 0.5) * r * 1.6; to.y += (Math.random() - 0.3) * r; to.z += (Math.random() - 0.5) * r * 1.6;
          }
          arc.width = fp ? 0.05 : 0.14;
          vfx.lightning(arc);
        }
        break;
      case Status.Soaked:
        if (a.timer <= 0 && !fp) {
          a.timer = 0.55;
          // drops landing around the feet
          const p = host.anchor(FEET, tA);
          const ang = (a.n++) * 2.4;
          puff(vfx, 'ripple', setV(tB, p.x + Math.cos(ang) * 0.22, p.y + 0.04, p.z + Math.sin(ang) * 0.22), 0.45, 0xd9f6ff, 0.4);
        }
        break;
      case Status.Slowed:
        if (a.timer <= 0 && !fp) {
          a.timer = 0.9;
          const p = host.anchor(FEET, tA);
          puff(vfx, 'ripple', setV(tB, p.x, p.y + 0.05, p.z), 0.8, 0x7a66d0, 0.6);
        }
        break;
      case Status.Hasted:
      case Status.Launched:
        if (a.ribbons.length === 2) {
          a.ribbons[0].push(host.anchor(HAND_L, tA));
          a.ribbons[1].push(host.anchor(HAND_R, tA));
        }
        break;
      case Status.Fortified:
      case Status.Invulnerable:
        if (a.mesh.length > 0) {
          const c = host.anchor(CHEST, tA);
          a.mesh[0].setPosition(setV(tB, c.x, host.anchor(FEET, tB).y + host.tall * 0.5, c.z));
        }
        break;
      case Status.Empowered:
        if (a.mesh.length > 0) {
          const p = host.anchor(FEET, tA);
          a.mesh[0].setPosition(setV(tB, p.x, p.y + 0.08, p.z));
        }
        break;
      default:
        break;
    }
    void f;
  }

  private stop(s: Status, host: StatusHost | null, flourish: boolean): void {
    const a = this.slots[s];
    if (!a) return;
    this.slots[s] = null;
    for (let i = 0; i < a.em.length; i++) a.em[i].stop();
    for (let i = 0; i < a.mesh.length; i++) a.mesh[i].stop(s === Status.Frozen ? 0.06 : 0.25);
    for (let i = 0; i < a.ribbons.length; i++) a.ribbons[i].end();
    a.light?.stop(0.2);
    if (!host || !flourish) return;
    const vfx = this.vfx;
    if (s === Status.Frozen) {
      // the shell bursts
      const c = host.anchor(CHEST, tA);
      const k = host.firstPerson ? 0.4 : host.tall / 1.8;
      puff(vfx, 'iceShards', c, 1.5 * k, undefined, 2.5);
      puff(vfx, 'frostPuff', c, 0.45 * k, undefined, 0.6);
      if (!host.firstPerson) chunks(vfx, c, 12, 0xc4ecf6, 0.2 * k, 6.5, UP, 1.6, 0.35);
      flashAt(vfx, c, 0.55 * k, 0xeafaff, 0.08, false);
      sfx(this.audio, 'ice.construct.break', host.firstPerson ? null : c, 0.8, 1.25);
    } else if (s === Status.Rooted) {
      const p = host.anchor(FEET, tA);
      chunks(vfx, setV(tB, p.x, p.y + 0.1, p.z), 6, 0xa5825a, 0.1, 3.5, UP, 1.3);
      puff(vfx, 'dust', setV(tB, p.x, p.y + 0.1, p.z), 0.8, undefined, 1);
    }
  }

  // ---- shield ---------------------------------------------------------------

  private updateShield(dt: number, f: Fighter, host: StatusHost): void {
    const amount = f.alive ? f.shield : 0;
    if (amount <= 0.01) {
      if (this.shieldShown > 0) this.breakShield(host, this.shieldPeak > 0 && f.alive);
      this.shieldPeak = 0;
      return;
    }
    if (amount > this.shieldPeak) this.shieldPeak = amount;
    let mesh = this.shield;
    if (!mesh) {
      const mat = this.shieldMat = this.vfx.effectMaterial(BUBBLE);
      mesh = this.shield = new THREE.Mesh(this.vfx.geo.sphereLow, mat);
      mesh.renderOrder = RENDER_ORDER.vfxMesh + 5;
      mesh.frustumCulled = false;
    }
    if (!mesh.parent) {
      this.scene.add(mesh);
      this.shieldShown = 0.001;
      this.shieldPulse = 1;
      (this.shieldMat!.uniforms.uTint?.value as THREE.Color | undefined)?.set(SIGNAL[this.element()]);
      sfx(this.audio, 'guard.up', host.firstPerson ? null : host.anchor(CHEST, tA), 0.6, 1.3);
    }
    const frac = amount / this.shieldPeak;
    // losing shield flashes the bubble and opens its cracks
    if (frac < this.shieldShown - 0.002) this.shieldPulse = Math.min(1, this.shieldPulse + (this.shieldShown - frac) * 4);
    this.shieldShown = frac;
    this.shieldPulse = Math.max(0, this.shieldPulse - dt * 3);
    const u = this.shieldMat!.uniforms;
    // erosion eats holes through the facets as it depletes: whole at full, in tatters near empty
    (u.uErodeP.value as THREE.Vector4).x = -0.3 + (1 - frac) * 0.72;
    (u.uColorP.value as THREE.Vector4).y = 1.35 + this.shieldPulse * 2.2;
    const c = host.anchor(CHEST, tA);
    const k = host.tall / 1.8;
    const feetY = host.anchor(FEET, tB).y;
    mesh.position.set(c.x, feetY + host.tall * 0.52, c.z);
    const s = (host.firstPerson ? 1.25 : 1.05) * k * (1 + this.shieldPulse * 0.05);
    mesh.scale.set(s, s * 1.12, s);
    mesh.rotation.y += dt * 0.25;
  }

  private breakShield(host: StatusHost | null, burst: boolean): void {
    this.shieldShown = 0;
    const mesh = this.shield;
    if (!mesh || !mesh.parent) return;
    mesh.removeFromParent();
    if (!burst || !host) return;
    const c = setV(tA, mesh.position.x, mesh.position.y, mesh.position.z);
    const col = SIGNAL[this.element()];
    puff(this.vfx, 'iceShards', c, 1.3, col, 2);
    ring(this.vfx, c, 2.2, col, 0.3, 2.2, 0, UP);
    flashAt(this.vfx, c, 1.6, 0xffffff, 0.1, false);
    sfx(this.audio, 'guard.break', host.firstPerson ? null : c, 0.7, 1.4);
  }

  /** Stop every look (the fighter is gone, or the view changed). */
  release(flourish: boolean, host: StatusHost | null = null): void {
    for (let i = 0; i < STATUS_COUNT; i++) this.stop(i as Status, host, flourish);
    this.mask = 0;
    this.tintOf = -1;
    this.breakShield(null, false);
    this.shieldPeak = 0;
  }

  dispose(): void {
    this.release(false);
    this.shieldMat?.dispose();
    this.shieldMat = null;
    this.shield = null;
  }
}
