// Ines Varga, "the Ferrywoman": heavy, ropey, moving river water.
//
// Teal river water with navy in its depths, white foam where it breaks and yellow oilskin glints on knots and
// crests. Everything she throws is a rope or a body of water with weight: it swings round, lands with a slap
// and falls apart into drops. Nothing here is sharp, straight-edged or frozen (that is Oskar's ice).

import * as THREE from 'three';
import type { LoopHandle } from '../../../audio';
import { v3, type Vec3 } from '../../../core/math';
import type { Fighter, Projectile, RemoveReason, Zone } from '../../../sim/types';
import { RENDER_ORDER } from '../../shared';
import {
  ensureMask,
  type EffectParams, type LightHandle, type MeshEffectHandle, type ParticleDef, type ParticleEmitter, type ParticleOverrides,
  type ParticlePreset, type RibbonHandle, type Vfx,
} from '../../vfx';
import {
  skinAction, skinCue, skinHit, skinOwnsGuard, skinProjectile, skinStart, skinZone,
  type ActionEvent, type ActionView, type EntityView, type FxCtx,
} from '../api';
import { PALETTE, UP, copyV, eyeDistance, fitToEye, flashAt, puff, rand01, ring, setV, sfx, sfxLoop, stamp, unit } from '../util';

// ---------------------------------------------------------------------------
// Palette and materials
// ---------------------------------------------------------------------------

/** River body. */
const TEAL = 0x1f8a8a;
/** Light catching the surface. */
const PALE = 0xa6e9df;
/** The depths. */
const DEEP = 0x1b2a49;
/** Yellow oilskin: knots and crests. */
const OIL = 0xe0b43a;
const FOAM = 0xf2fbff;
/** Multiplied into the water colour ramp: pulls its blue toward river teal. */
const RIVER = 0xa8d4b0;

/** A rope of water: dark in the middle, light on its outline, running along its length. */
const ROPE: EffectParams = {
  element: 'water', tint: RIVER, intensity: 1.15, opaque: 0.92, tile: [1, 5], scroll: [0.15, -1.8], softness: 0.1, erode: -0.4,
  heat: 1.1, heatMix: [0.3, 0.5, 0], heatBias: 0.08, gloss: 0.55, lit: 0.3, tubeBulge: [0.2, 5, 24], tubeTaper: [0.02, 0.1],
};
/** A body of water: the ball, the roller, the nose of the jet. */
const BODY: EffectParams = {
  element: 'water', tint: RIVER, intensity: 1.15, opaque: 0.92, tile: [2, 2], scroll: [0.5, -0.35], softness: 0.1, erode: -0.4,
  heat: 1.1, heatMix: [0.3, 0.5, 0], heatBias: 0.08, gloss: 0.6, lit: 0.3, displace: 0.07, displaceTile: 0.9, displaceSpeed: 0.9,
};
/** White water: sheets, columns, crests. */
const WHITE: EffectParams = {
  element: 'water', tint: 0xe6fff4, intensity: 1.05, opaque: 0.8, side: 'double', tile: [6, 1.3], scroll: [0, 1.1], softness: 0.08,
  maskPower: 0.5, heatMix: [0.6, 0.45, 0], heatBias: 0.42, gloss: 0.5,
};
/** Foam lines turning on a surface. */
const FOAM_BAND: EffectParams = {
  color: FOAM, intensity: 1.1, alpha: 0.8, opaque: 0.75, tile: [3, 1], scroll: [0.5, 0], softness: 0.3, erode: 0.1, heat: 1.2, heatBias: 0.2,
};
/** The yellow knot. */
const KNOT: EffectParams = {
  color: OIL, intensity: 1.5, opaque: 0.95, tile: [2, 2], scroll: [0.2, 0.1], softness: 0.2, erode: -0.4, heat: 1, heatBias: 0.35, lit: 0.4, gloss: 0.5,
};
/** A thin foam ring that opens where something lands. */
const SLAP_RING: EffectParams = {
  color: FOAM, intensity: 1.15, alpha: 0.85, opaque: 0.7, tile: [7, 1], scroll: [0.3, 0], softness: 0.12, erode: 0.2, heat: 1.2, heatBias: 0.2,
};

// ---------------------------------------------------------------------------
// Scratch (nothing below allocates per frame)
// ---------------------------------------------------------------------------

const tA = v3(), tB = v3(), tC = v3(), tD = v3(), tE = v3();
/** A frame: forward, right, up. */
const fF = v3(0, 0, -1), fS = v3(1, 0, 0), fU = v3(0, 1, 0);
const FORWARD: Readonly<Vec3> = Object.freeze(v3(0, 0, -1));
const PATH: Vec3[] = [];
for (let i = 0; i < 16; i++) PATH.push(v3());
const ov: ParticleOverrides = {};

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const outCubic = (x: number): number => 1 - Math.pow(1 - clamp01(x), 3);
const smooth = (x: number): number => { const k = clamp01(x); return k * k * (3 - 2 * k); };
const dist = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const addScaled = (o: Vec3, a: Vec3, s: number): Vec3 => { o.x += a.x * s; o.y += a.y * s; o.z += a.z * s; return o; };

/** Right and up for a forward direction (`F` must be a unit vector). */
function frame(F: Vec3, S: Vec3, U: Vec3): void {
  let sx = -F.z, sz = F.x;
  const l = Math.hypot(sx, sz);
  if (l < 1e-4) { sx = 1; sz = 0; } else { sx /= l; sz /= l; }
  setV(S, sx, 0, sz);
  setV(U, -sz * F.y, sz * F.x - sx * F.z, sx * F.y);
}

/** `n` points of the curve from `a` to `b` bent toward `c` into PATH. */
function bend(n: number, a: Vec3, c: Vec3, b: Vec3): void {
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1), w0 = (1 - u) * (1 - u), w1 = 2 * u * (1 - u), w2 = u * u;
    setV(PATH[i], a.x * w0 + c.x * w1 + b.x * w2, a.y * w0 + c.y * w1 + b.y * w2, a.z * w0 + c.z * w1 + b.z * w2);
  }
}

/** A burst with the usual adjustments, a delay and a cone; reuses one argument object. */
function spray(
  vfx: Vfx, preset: ParticlePreset | ParticleDef, pos: Vec3, scale: number, count: number, delay = 0,
  dir?: Vec3, spread?: number, tint?: number, velocity?: Vec3,
): void {
  ov.scale = scale;
  ov.countScale = count * vfx.detailAt(pos);
  ov.delay = delay > 0 ? delay : undefined;
  ov.dir = dir;
  ov.spread = spread;
  ov.tint = tint;
  ov.velocity = velocity;
  vfx.burst(preset, pos, ov);
}

/** Right-hand side of a fighter's body. */
function bodyRight(f: Fighter, out: Vec3): Vec3 {
  return setV(out, Math.cos(f.body.yaw), 0, -Math.sin(f.body.yaw));
}

// Things drawn with the first-person arms need their own materials and meshes (the pooled effects live in the world).
const TORUS = ensureMask(new THREE.TorusGeometry(1, 0.2, 8, 28));
interface Kit {
  rope: THREE.ShaderMaterial;
  body: THREE.ShaderMaterial;
  band: THREE.ShaderMaterial;
  knot: THREE.ShaderMaterial;
}
const kits = new WeakMap<Vfx, Kit>();
function kit(vfx: Vfx): Kit {
  let k = kits.get(vfx);
  if (!k) {
    k = {
      rope: vfx.effectMaterial({ ...ROPE, tile: [4, 1], scroll: [1.6, 0.1], lit: 0 }),
      body: vfx.effectMaterial({ ...BODY, displace: 0, lit: 0, opaque: 0.85 }),
      band: vfx.effectMaterial({ ...FOAM_BAND, alpha: 0.9, scroll: [1.2, 0] }),
      knot: vfx.effectMaterial({ ...KNOT, lit: 0 }),
    };
    // drawn with the arms: sorted against the fingers, never written into their depth
    k.rope.depthWrite = false; k.body.depthWrite = false; k.band.depthWrite = false; k.knot.depthWrite = false;
    kits.set(vfx, k);
  }
  return k;
}
function fpMesh(geo: THREE.BufferGeometry, mat: THREE.Material, order = 2): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = RENDER_ORDER.firstPerson + order;
  m.frustumCulled = false;
  return m;
}

// ===========================================================================
// Rope Lash: a water whip as thick as a mooring rope
// ===========================================================================

/** How far the whip reaches (the kit's reach; the cue brings the exact lash point). */
const LASH_REACH = 7;
/** Seconds from the release to the tip landing: the last snap of a swing that began in the wind-up. */
const LASH_TIME = 0.05;
const LASH_TAUT = 0.05;
const LASH_RECOIL = 0.17;
const WHIP_POINTS = 10;

const WHIP_SPRAY: ParticleOverrides = { scale: 0.7, speed: [0.5, 2.5], life: [0.3, 0.6] };
const whips = new Map<number, Whip>();

class Whip {
  /** The action view driving it; a whip nobody drives lets go. */
  driver: object | null = null;
  /** 0 swinging out, 1 lashing, 2 taut, 3 recoiling, 4 gone. */
  phase = 0;
  private t = 0;
  private readonly tube: MeshEffectHandle;
  private readonly knot: MeshEffectHandle;
  private readonly drops: ParticleEmitter;
  private trail: RibbonHandle | null = null;
  private readonly coil: THREE.Mesh | null;
  private readonly hand = v3();
  private readonly tip = v3();
  private readonly ctl = v3();
  private readonly target = v3();
  private readonly d0 = v3(0, 1, 0);
  private L0 = 2;
  private hasTarget = false;
  private readonly mine: boolean;

  constructor(
    private readonly fx: FxCtx, private readonly f: Fighter, readonly beat: number, private readonly side: -1 | 1,
    private readonly windup: number,
  ) {
    const vfx = fx.vfx;
    const mine = this.mine = fx.viewId === f.id;
    const thick = (beat >= 2 ? 0.085 : 0.07) * (f.def.scale ?? 1);
    fx.hand(f.id, side, this.hand);
    copyV(this.tip, this.hand); copyV(this.ctl, this.hand);
    bend(WHIP_POINTS, this.hand, this.hand, setV(tA, this.hand.x, this.hand.y + 0.05, this.hand.z));
    // (thin where it leaves the viewed fighter's fist, half a metre from the eye)
    this.tube = vfx.meshEffect({
      geometry: vfx.geo.tube, material: { ...ROPE, tubeRadius: [mine ? 0.014 : thick * 0.65, mine ? thick * 1.25 : thick] }, position: this.hand, path: PATH,
      life: Infinity, intro: 0.05,
    });
    this.knot = vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: KNOT, position: this.hand, scale: thick * 1.1, life: Infinity, intro: 0.05 });
    this.drops = vfx.emitter('droplets', WHIP_SPRAY);
    this.drops.rate = 0;
    this.drops.position.set(this.hand.x, this.hand.y, this.hand.z);
    // the viewed fighter wears a coil of the rope round the wrist it is thrown from
    let coil: THREE.Mesh | null = null;
    if (mine) {
      coil = fpMesh(TORUS, kit(vfx).rope);
      coil.scale.setScalar(0.055);
      if (!fx.fpHold(f.id, side, coil)) coil = null;
    }
    this.coil = coil;
    whips.set(f.id, this);
  }

  /** The wind-up is over: snap to the lash point. */
  lash(): void {
    if (this.phase !== 0) return;
    const L = dist(this.hand, this.tip);
    if (L > 0.3) {
      this.L0 = L;
      setV(this.d0, (this.tip.x - this.hand.x) / L, (this.tip.y - this.hand.y) / L, (this.tip.z - this.hand.z) / L);
    } else {
      // no swing was seen: start from where the swing would have ended (out to the side; up and behind for the third)
      this.aim();
      const s = this.beat >= 2 ? 0 : this.side, b = this.beat >= 2 ? -0.8 : 0.2;
      setV(this.d0, fS.x * s * 0.9 + fF.x * b, this.beat >= 2 ? 0.85 : 0.45, fS.z * s * 0.9 + fF.z * b);
      unit(this.d0, this.d0);
      this.L0 = 2.2;
    }
    this.phase = 1;
    this.t = 0;
    this.trail = this.fx.vfx.ribbon({
      width: (this.beat >= 2 ? 0.4 : 0.3) * (this.mine ? 0.7 : 1), life: 0.17, color: 0x6fcfc6, coreColor: FOAM, intensity: 1, opaque: 0.6, alpha: 0.6,
      core: 0.2, taper: 'tail', softness: 0.2, erode: [0.1, 1], minStep: 0.12,
    });
  }

  /** The cue says exactly where this lash lands. */
  strike(pos: Vec3): void {
    copyV(this.target, pos);
    this.hasTarget = true;
  }

  /** Fill the frame (fF, fS, fU) for the line from the hand to the lash point; returns its length. */
  private aim(): number {
    const H = this.hand, T = this.target;
    if (!this.hasTarget) {
      this.fx.sim.aimDir(this.f, fF);
      setV(T, H.x + fF.x * LASH_REACH, H.y + fF.y * LASH_REACH, H.z + fF.z * LASH_REACH);
    }
    const D = Math.max(0.4, dist(H, T));
    setV(fF, (T.x - H.x) / D, (T.y - H.y) / D, (T.z - H.z) / D);
    frame(fF, fS, fU);
    return D;
  }

  /** Where the tip is `e` of the way through the lash (frame already filled). */
  private lashTip(e: number, D: number, out: Vec3): Vec3 {
    const k = 1 - (1 - e) * (1 - e);
    const d0 = this.d0;
    // over the top for the circling third beat, a little high for the flat cuts
    const lift = Math.sin(Math.PI * k) * (this.beat >= 2 ? 0.7 : 0.12);
    setV(out, d0.x * (1 - k) + fF.x * k + fU.x * lift, d0.y * (1 - k) + fF.y * k + fU.y * lift, d0.z * (1 - k) + fF.z * k + fU.z * lift);
    unit(out, out, fF);
    const L = this.L0 + (D - this.L0) * k;
    const H = this.hand;
    return setV(out, H.x + out.x * L, H.y + out.y * L, H.z + out.z * L);
  }

  update(dt: number): void {
    if (this.phase >= 4) return;
    const fx = this.fx, H = fx.hand(this.f.id, this.side, this.hand);
    const tip = this.tip, ctl = this.ctl;
    const px = tip.x, py = tip.y, pz = tip.z;
    this.t += dt;
    const D = this.aim();
    const s = this.side;
    let rate = 0;
    let wave = 0;
    if (this.phase === 0) {
      // the rope pays out of the wrist and swings wide: out to the side for the flat cuts, round overhead for the third
      const w = Math.min(1.25, this.t / Math.max(0.05, this.windup));
      const pay = outCubic(w * 1.4);
      if (this.beat >= 2) {
        const phi = -0.9 * Math.PI + Math.min(1, w) * 1.9 * Math.PI + Math.max(0, w - 1) * 2;
        const R = 1.7 * pay, lag = phi - 1.1;
        // (round her head: forward is the flat aim)
        const fl = Math.hypot(fF.x, fF.z) || 1, ax = fF.x / fl, az = fF.z / fl;
        setV(tip, H.x + (ax * Math.cos(phi) + fS.x * Math.sin(phi)) * R, H.y + 1.05 * pay, H.z + (az * Math.cos(phi) + fS.z * Math.sin(phi)) * R);
        setV(ctl, H.x + (ax * Math.cos(lag) + fS.x * Math.sin(lag)) * R * 0.75, H.y + 1.15 * pay, H.z + (az * Math.cos(lag) + fS.z * Math.sin(lag)) * R * 0.75);
      } else {
        const a = 1.75 * outCubic(w / 0.7) - 0.4 * smooth((w - 0.7) / 0.3);
        const L = 0.3 + 2.3 * pay;
        // out to the side and a little up
        const wx = fS.x * s * 0.94 + fU.x * 0.34, wy = fS.y * s * 0.94 + fU.y * 0.34, wz = fS.z * s * 0.94 + fU.z * 0.34;
        const ca = Math.cos(a), sa = Math.sin(a), cc = Math.cos(a * 0.45), sc = Math.sin(a * 0.45);
        setV(tip, H.x + (fF.x * ca + wx * sa) * L, H.y + (fF.y * ca + wy * sa) * L, H.z + (fF.z * ca + wz * sa) * L);
        setV(ctl, H.x + (fF.x * cc + wx * sc) * L * 0.55, H.y + (fF.y * cc + wy * sc) * L * 0.55 - 0.08 * L, H.z + (fF.z * cc + wz * sc) * L * 0.55);
      }
      rate = 14;
    } else if (this.phase === 1) {
      const e0 = clamp01((this.t - dt) / LASH_TIME), e = clamp01(this.t / LASH_TIME);
      // the tip moves metres in a frame: lay the trail through the arc it took
      // (for the viewed fighter only once it is clear of the eye: a sheet of spray at arm's length would hide the target)
      if (this.trail) {
        for (let i = 1; i <= 3; i++) {
          this.lashTip(e0 + (e - e0) * (i / 3), D, tA);
          if (!this.mine || eyeDistance(tA) > 3.2) this.trail.push(tA);
        }
      }
      this.lashTip(e, D, tip);
      // the rope leaves the hand already pointing at the target; the tip is what lags
      this.lashTip(Math.min(1, e * 1.7), D, ctl);
      setV(ctl, H.x + (ctl.x - H.x) * 0.5, H.y + (ctl.y - H.y) * 0.5, H.z + (ctl.z - H.z) * 0.5);
      rate = 260;
      if (e >= 1) { this.phase = 2; this.t = 0; }
    } else if (this.phase === 2) {
      // taut: a straight line that hums
      const k = 1 - clamp01(this.t / LASH_TAUT);
      copyV(tip, this.target);
      const hum = Math.sin(this.t * 190) * 0.06 * k;
      setV(ctl, (H.x + tip.x) * 0.5 + fS.x * hum, (H.y + tip.y) * 0.5 + fU.y * hum - 0.02 * D, (H.z + tip.z) * 0.5 + fS.z * hum);
      rate = 70;
      if (this.t >= LASH_TAUT) { this.phase = 3; this.t = 0; this.trail?.end(); this.trail = null; }
    } else {
      // slack: it sags, wobbles and runs back into the wrist
      const r = clamp01(this.t / LASH_RECOIL);
      const L = D * (1 - r) * (1 - r * 0.5);
      const sag = 0.45 * Math.sin(Math.PI * r) * Math.min(1, L / 3);
      setV(tip, H.x + fF.x * L, H.y + fF.y * L - sag * 0.6, H.z + fF.z * L);
      setV(ctl, H.x + fF.x * L * 0.5, H.y + fF.y * L * 0.5 - sag, H.z + fF.z * L * 0.5);
      wave = 0.14 * (1 - r) * Math.min(1, L / 2);
      rate = 26 * (1 - r);
      if (r >= 1) { this.drop(); return; }
    }
    bend(WHIP_POINTS, H, ctl, tip);
    if (wave > 0) {
      for (let i = 1; i < WHIP_POINTS; i++) {
        const u = i / (WHIP_POINTS - 1), o = Math.sin(u * 9 - this.t * 40) * wave * u;
        PATH[i].x += fS.x * o; PATH[i].y += Math.abs(o) * 0.4; PATH[i].z += fS.z * o;
      }
    }
    this.tube.setPath(PATH, WHIP_POINTS);
    this.knot.setPosition(tip);
    const d = this.drops;
    d.position.set(tip.x, tip.y, tip.z);
    if (dt > 1e-5) d.velocity.set(((tip.x - px) / dt) * 0.2, ((tip.y - py) / dt) * 0.2, ((tip.z - pz) / dt) * 0.2);
    d.rate = rate;
    if (this.coil) {
      this.coil.rotation.z += dt * (this.phase === 0 ? 7 : 16);
      this.coil.scale.setScalar(this.phase === 1 || this.phase === 2 ? 0.064 : 0.055);
    }
  }

  /** Let go: what is left of the rope falls apart. */
  drop(): void {
    if (this.phase >= 4) return;
    this.phase = 4;
    this.tube.stop(0.1);
    this.knot.stop(0.08);
    this.drops.stop();
    this.trail?.end();
    this.trail = null;
    if (this.coil) this.fx.fpRelease(this.coil);
    if (whips.get(this.f.id) === this) whips.delete(this.f.id);
  }
}

class LashView implements ActionView {
  constructor(private readonly whip: Whip) { whip.driver = this; }
  update(dt: number): void { this.whip.update(dt); }
  end(): void { if (this.whip.driver === this) this.whip.drop(); }
}

skinAction('ines.ropeLash', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  const beat = ev.step;
  const side: -1 | 1 = ev.pose === 'whipL' ? -1 : 1;
  const st = ev.ability.steps[ev.step];
  if (ev.phase === 'windup') {
    whips.get(f.id)?.drop();
    const whip = new Whip(fx, f, beat, side, st ? st.windup : 0.15);
    const at = fx.hand(f.id, side, tA);
    // the rope leaving the coil: a soft, wet run
    sfx(fx.audio, 'water.cast.light', mine ? null : at, beat >= 2 ? 0.5 : 0.36, (beat >= 2 ? 0.72 : 0.92) + 0.08 * rand01(f.id, beat));
    return new LashView(whip);
  }
  if (ev.phase === 'release') {
    let whip = whips.get(f.id);
    if (!whip || whip.phase !== 0 || whip.beat !== beat) {
      whip?.drop();
      whip = new Whip(fx, f, beat, side, 0.15);
    }
    whip.lash();
    if (mine) {
      // the arm is pulled the way the rope goes: across for the cuts, down for the third
      if (beat >= 2) { fx.feel.kick(-1.1, 0); fx.feel.punchFov(1.6); } else fx.feel.kick(0.25, side * -0.7);
    }
    return new LashView(whip);
  }
  // (a cancelled wind-up: the view of the wind-up lets its rope go)
  return undefined;
});

skinCue('ines.ropeLash', (fx, cue) => {
  const vfx = fx.vfx, pos = cue.pos;
  const big = cue.scale >= 1.5;
  const hit = cue.target >= 0;
  whips.get(cue.owner)?.strike(pos);
  const s = fitToEye(pos, big ? 1 : 0.7, 0.45, 0.12);
  const back = setV(tA, -cue.dir.x, -cue.dir.y, -cue.dir.z);
  if (!hit) {
    // a crack in the air: the tip sheds what it carried
    spray(vfx, 'droplets', pos, s * 0.7, big ? 0.9 : 0.5, LASH_TIME, cue.dir, 1);
    sfx(fx.audio, 'splash.small', pos, big ? 0.34 : 0.22, big ? 1.25 : 1.6, LASH_TIME);
    return;
  }
  // a wet slap: drops fly back off the struck side, a ring of foam opens round the blow
  spray(vfx, 'droplets', pos, s, big ? 1.7 : 0.9, LASH_TIME, big ? UP : back, big ? 1.5 : 1.2);
  spray(vfx, 'splash', pos, s * 0.55, big ? 0.9 : 0.35, LASH_TIME, big ? UP : back, 1);
  vfx.meshEffect({
    geometry: vfx.geo.ring, material: SLAP_RING, position: pos, direction: back, scale: [0.12, s * (big ? 1.5 : 0.8), 'outCubic'],
    erode: [0.2, 0.45, 1], life: big ? 0.34 : 0.24, delay: LASH_TIME,
  });
  sfx(fx.audio, 'splash.small', pos, big ? 0.8 : 0.5, big ? 0.82 : 1.2 + 0.12 * (cue.scale > 0.5 ? 1 : 0), LASH_TIME);
  if (big) {
    // the third comes down harder and leaves them dripping
    if (fx.quality !== 'low') spray(vfx, 'mist', pos, s * 0.6, 0.8, LASH_TIME);
    spray(vfx, 'glints', pos, s * 0.7, 0.7, LASH_TIME, undefined, undefined, OIL);
    sfx(fx.audio, 'status.soak', pos, 0.45, 1, LASH_TIME);
    const g = fx.ground(pos.x, pos.z);
    if (pos.y - g < 2.2) stamp(vfx, 'wet', setV(tB, pos.x, g, pos.z), 1.1, 6, undefined, 0.8);
  }
  fx.feel.shake(big ? 0.2 : 0.08, pos);
});

// ===========================================================================
// Slack Water: what the guard has swallowed, kept as a bead until the next Sluice
// ===========================================================================
// (The disc she holds up is at the end of this file.)

/** A bead that circles a fighter at hand height: a unit ball set off its axis, turned by the effect's own spin. */
const BEAD_ORBIT = ensureMask(new THREE.IcosahedronGeometry(0.75, 2).translate(4.2, 0, 11.5));
const BEAD_ORBIT_BIG = ensureMask(new THREE.IcosahedronGeometry(1.25, 2).translate(4.2, 0, 11.5));
/** Seconds a bead is shown for at most (skins are not told when its fighter is knocked out). */
const BEAD_LIFE = 20;

const BEAD: EffectParams = { ...BODY, displace: 0, tint: 0xc8f4e0, heatBias: 0.2, intensity: 1.3 };

interface Slack {
  bead: MeshEffectHandle | null;
  /** The viewed fighter's own bead, drawn with the arms. */
  held: THREE.Group | null;
  /** Colours of the last two things swallowed. */
  a: number;
  b: number;
}
/** Per view of a simulation, per fighter. */
const slacks = new WeakMap<FxCtx, Map<number, Slack>>();

function slackOf(fx: FxCtx, id: number): Slack {
  let m = slacks.get(fx);
  if (!m) { m = new Map(); slacks.set(fx, m); }
  let s = m.get(id);
  if (!s) { s = { bead: null, held: null, a: OIL, b: FOAM }; m.set(id, s); }
  return s;
}

function clearSlack(fx: FxCtx, id: number): void {
  const s = slacks.get(fx)?.get(id);
  if (!s) return;
  s.bead?.stop(0.2);
  s.bead = null;
  if (s.held) fx.fpRelease(s.held);
  s.held = null;
}

skinCue('ines.slackWater', (fx, cue) => {
  const vfx = fx.vfx;
  const f = fx.sim.fighters.get(cue.owner);
  const mine = fx.viewId === cue.owner;
  const k = clamp01(cue.scale / 20);
  // the gulp: a ring ripple on the still water in front of her palm, drops drawn in
  const at = setV(tA, cue.pos.x + cue.dir.x * 0.55, cue.pos.y + cue.dir.y * 0.55 + 0.1, cue.pos.z + cue.dir.z * 0.55);
  const r = fitToEye(at, 0.75, 0.32, 0.08);
  vfx.meshEffect({
    geometry: vfx.geo.ringThin, material: SLAP_RING, position: at, direction: cue.dir, scale: [r, r * 0.15, 'outCubic'], erode: [0, 0.1, 1], life: 0.3,
  });
  vfx.meshEffect({
    geometry: vfx.geo.ringThin, material: { ...SLAP_RING, color: TEAL }, position: at, direction: cue.dir, scale: [r * 0.2, r * 1.2, 'outCubic'], erode: [0, 0.3, 1],
    life: 0.4, delay: 0.12,
  });
  spray(vfx, 'chargeMotes', at, r * 0.55, mine ? 0.5 : 1, 0, undefined, undefined, PALE);
  spray(vfx, 'droplets', at, r * 0.8, 0.6, 0.1, cue.dir, 1.2);
  sfx(fx.audio, 'splash.small', mine ? null : at, 0.6, 0.55);
  sfx(fx.audio, 'status.soak', mine ? null : at, 0.4, 0.7, 0.08);
  if (!f) return;
  const s = slackOf(fx, f.id);
  const shooter = cue.target >= 0 ? fx.sim.fighters.get(cue.target) : undefined;
  s.b = s.a;
  s.a = shooter ? PALETTE[shooter.def.element].body : OIL;
  // the bead: bigger the more she has swallowed
  clearSlack(fx, f.id);
  if (mine) {
    const born = fx.sim.time, sim = fx.sim;
    const g = new THREE.Group();
    const bead = fpMesh(vfx.geo.sphereLow, kit(vfx).body);
    const core = fpMesh(vfx.geo.sphereLow, kit(vfx).knot, 3);
    bead.scale.setScalar(0.02 + 0.014 * k);
    core.scale.setScalar(0.45);
    bead.add(core);
    g.add(bead);
    // it circles the wrist (its own draw call is the only clock a cue's effect has)
    bead.onBeforeRender = (): void => {
      const a = vfx.time * 3.4;
      bead.position.set(Math.cos(a) * 0.09, 0.03 + Math.sin(a) * 0.03, -0.05 + Math.sin(a) * 0.07);
      if (sim.time - born > BEAD_LIFE) bead.visible = false;
    };
    if (fx.fpHold(f.id, -1, g)) s.held = g;
  }
  if (!s.held) {
    const h = vfx.meshEffect({
      geometry: k > 0.45 ? BEAD_ORBIT_BIG : BEAD_ORBIT, material: BEAD, position: f.body.pos, follow: f.body.pos, direction: UP,
      scale: 1, spin: 2.6, life: BEAD_LIFE, intro: 0.2,
    });
    // (one size for the orbit: chest height, just outside her arms)
    h.setScale(0.1 * (f.def.scale ?? 1));
    s.bead = h;
  }
});

// ===========================================================================
// Sluice: a ball of water turned between the palms, let go as a jet
// ===========================================================================

const BALL_BAND: EffectParams = { ...FOAM_BAND, alpha: 0.85, side: 'double' };
const HIP_ROPE: EffectParams = { ...ROPE, tubeRadius: [0.03, 0.016], tubeBulge: [0.55, 4, 14], tubeTaper: [0.05, 0.05] };
const HIP_COIL: EffectParams = { ...ROPE, tile: [5, 1], scroll: [1.4, 0.1] };

class SluiceCharge implements ActionView {
  private readonly orb: MeshEffectHandle | null = null;
  private readonly band: MeshEffectHandle | null = null;
  private readonly rope: MeshEffectHandle;
  private readonly coil: MeshEffectHandle | null = null;
  private readonly motes: ParticleEmitter;
  private readonly light: LightHandle | null = null;
  private readonly loop: LoopHandle;
  private readonly aL: THREE.Group | null = null;
  private readonly aR: THREE.Group | null = null;
  private readonly ball: THREE.Mesh | null = null;
  private readonly swirl: THREE.Mesh | null = null;
  private readonly at = v3();
  private readonly hip = v3();
  private readonly mine: boolean;
  private t = 0;
  private full = false;
  private done = false;

  constructor(private readonly fx: FxCtx, private readonly f: Fighter) {
    const vfx = fx.vfx;
    const mine = this.mine = fx.viewId === f.id;
    this.where();
    if (mine) {
      // held between the palms, drawn with the arms
      const aL = new THREE.Group(), aR = new THREE.Group();
      if (fx.fpHold(f.id, -1, aL) && fx.fpHold(f.id, 1, aR)) {
        this.aL = aL; this.aR = aR;
        this.ball = fpMesh(vfx.geo.blob, kit(vfx).body);
        this.swirl = fpMesh(vfx.geo.swirl, kit(vfx).band, 3);
        aL.add(this.ball, this.swirl);
      } else {
        fx.fpRelease(aL); fx.fpRelease(aR);
      }
    } else {
      this.orb = vfx.meshEffect({ geometry: vfx.geo.blob, material: BODY, position: this.at, scale: 1, spin: 3, life: Infinity, intro: 0.1 });
      this.band = vfx.meshEffect({ geometry: vfx.geo.swirl, material: BALL_BAND, position: this.at, direction: fx.sim.aimDir(f, tA), scale: 1, spin: 9, life: Infinity, intro: 0.1 });
      this.coil = vfx.meshEffect({ geometry: TORUS, material: HIP_COIL, position: this.hip, direction: UP, scale: 0.13 * (f.def.scale ?? 1), spin: -5, life: Infinity, intro: 0.1 });
      this.light = vfx.light({ pos: this.at, color: TEAL, intensity: 10, distance: 5, life: Infinity, decay: 0, flicker: 0.1 });
    }
    // the rope coil at her hip pays out into it
    this.ropePath();
    this.rope = vfx.meshEffect({ geometry: vfx.geo.tube, material: HIP_ROPE, position: this.hip, path: PATH, life: Infinity, intro: 0.15 });
    this.motes = vfx.emitter('chargeMotes', { scale: mine ? 0.22 : 0.42, tint: PALE });
    this.motes.rate = 6;
    this.motes.position.set(this.at.x, this.at.y, this.at.z);
    this.loop = sfxLoop(fx.audio, 'water.charge', mine ? null : this.at, 0.45, 0.8);
    this.update(0, 0);
  }

  /** The ball sits between the palms, a little ahead of them. */
  private where(): void {
    const fx = this.fx, id = this.f.id;
    const l = fx.hand(id, -1, tA), r = fx.hand(id, 1, tB);
    const aim = fx.sim.aimDir(this.f, tC);
    setV(this.at, (l.x + r.x) * 0.5 + aim.x * 0.12, (l.y + r.y) * 0.5 + aim.y * 0.12 + 0.02, (l.z + r.z) * 0.5 + aim.z * 0.12);
    const feet = fx.feet(id, tA), right = bodyRight(this.f, tB), tall = this.f.def.scale ?? 1;
    setV(this.hip, feet.x + right.x * 0.24 * tall, feet.y + 0.95 * tall, feet.z + right.z * 0.24 * tall);
  }

  private ropePath(): void {
    const aim = this.fx.sim.aimDir(this.f, tC);
    // it leaves the hip forward and low, then climbs into the ball
    const c = setV(tD, this.hip.x + aim.x * 0.5, Math.min(this.hip.y, this.at.y) - 0.18, this.hip.z + aim.z * 0.5);
    bend(8, this.hip, c, this.at);
  }

  update(dt: number, charge: number): void {
    if (this.done) return;
    this.t += dt;
    const c = clamp01(charge);
    // it gathers at once (the charge proper only counts after the first moments of the hold) and swells with the charge
    const g = 0.4 + 0.6 * smooth(this.t / 0.3);
    const pulse = 1 + 0.05 * Math.sin(this.t * (10 + c * 16));
    this.where();
    const at = this.at;
    if (this.ball && this.swirl && this.aL && this.aR) {
      const a = this.aL.position, b = this.aR.position;
      const r = (0.026 + 0.034 * c) * g * pulse;
      this.ball.position.set((b.x - a.x) * 0.5, (b.y - a.y) * 0.5 + 0.05, (b.z - a.z) * 0.5 - 0.06);
      this.ball.scale.setScalar(r);
      this.ball.rotation.y += dt * (2.5 + c * 9);
      this.ball.rotation.x += dt * 1.3;
      this.swirl.position.copy(this.ball.position);
      this.swirl.scale.setScalar(r * 1.45);
      this.swirl.rotation.z -= dt * (5 + c * 16);
    }
    if (this.orb && this.band) {
      const r = (0.1 + 0.15 * c) * g * pulse * (this.f.def.scale ?? 1);
      this.orb.setPosition(at); this.orb.setScale(r);
      this.band.setPosition(at); this.band.setScale(r * 1.5);
      this.band.setDirection(this.fx.sim.aimDir(this.f, tA));
      this.coil?.setPosition(this.hip);
      if (this.light) { this.light.setPosition(at); this.light.setIntensity(10 + 26 * c); }
    }
    this.ropePath();
    this.rope.setPath(PATH, 8);
    this.motes.position.set(at.x, at.y, at.z);
    this.motes.rate = 6 + 26 * c;
    if (!this.mine) this.loop.setPos(at);
    this.loop.setPitch(0.8 + 0.7 * c);
    this.loop.setVolume(0.4 + 0.4 * c);
    if (c >= 1 && !this.full) {
      // full: a glint off the yellow in it
      this.full = true;
      spray(this.fx.vfx, 'glints', at, this.mine ? 0.3 : 0.7, 0.6, 0, undefined, undefined, OIL);
      sfx(this.fx.audio, 'amb.drip', this.mine ? null : at, 0.5, 1.5);
    }
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    this.orb?.stop(0.1);
    this.band?.stop(0.1);
    this.coil?.stop(0.2);
    this.rope.stop(0.18);
    this.motes.stop();
    this.light?.stop(0.15);
    this.loop.stop(0.1);
    if (this.aL) this.fx.fpRelease(this.aL);
    if (this.aR) this.fx.fpRelease(this.aR);
  }
}

skinAction('ines.sluice', (fx, ev) => {
  const f = ev.f, vfx = fx.vfx, mine = fx.viewId === f.id;
  if (ev.phase === 'windup') return new SluiceCharge(fx, f);
  const l = fx.hand(f.id, -1, tA), r = fx.hand(f.id, 1, tB);
  const aim = fx.sim.aimDir(f, tC);
  const at = setV(tD, (l.x + r.x) * 0.5 + aim.x * 0.3, (l.y + r.y) * 0.5 + aim.y * 0.3, (l.z + r.z) * 0.5 + aim.z * 0.3);
  if (ev.phase === 'release') {
    const c = clamp01(ev.charge);
    clearSlack(fx, f.id);
    // the ball lets go: a collar of spray round the palms, drops thrown down the lane
    if (!mine) {
      ring(vfx, at, 0.4 + 0.3 * c, FOAM, 0.26, 1.1, 0.7, aim, 0.4);
      flashAt(vfx, at, 0.5, PALE, 0.08, false);
    } else {
      // through her own eyes: a collar of drops thrown outward past the palms
      ov.scale = 0.4; ov.countScale = 1.2; ov.delay = undefined; ov.dir = aim; ov.spread = Math.PI / 2 + 0.25; ov.tint = undefined; ov.velocity = undefined;
      ov.spreadInner = Math.PI / 2 - 0.25;
      vfx.burst('droplets', at, ov);
      ov.spreadInner = undefined;
    }
    spray(vfx, 'droplets', at, mine ? 0.45 : 1, mine ? 0.6 : 1.5, 0, aim, 0.8, undefined, setV(tE, aim.x * 9, aim.y * 9, aim.z * 9));
    const back = vfx.emitter('droplets', { scale: mine ? 0.4 : 0.8, spread: 1.25, speed: [1, 4] });
    back.direction.set(aim.x, aim.y, aim.z);
    back.position.set(at.x, at.y, at.z);
    back.rate = 70 * (0.6 + 0.4 * c);
    back.remaining = 0.22;
    sfx(fx.audio, 'water.cast.heavy', mine ? null : at, 0.7 + 0.35 * c, 1.05 - 0.15 * c);
    sfx(fx.audio, 'geyser', mine ? null : at, 0.3 + 0.25 * c, 1.35);
    if (mine) {
      fx.feel.kick(1.3 + 1.5 * c, 0);
      fx.feel.punchFov(1.5 + 2 * c);
    }
    return undefined;
  }
  // let go without throwing: what was gathered falls out of her hands
  if (ev.phase === 'cancel' && !mine) spray(vfx, 'droplets', at, 0.8, 1, 0, UP, 1.4);
  return undefined;
});

skinCue('ines.sluiceCharge', (fx, cue) => {
  // seen from outside, the water of the air is drawn in toward her palms
  if (fx.viewId === cue.owner) return;
  const vfx = fx.vfx;
  const at = setV(tA, cue.pos.x + cue.dir.x * 0.45, cue.pos.y + cue.dir.y * 0.45, cue.pos.z + cue.dir.z * 0.45);
  vfx.meshEffect({
    geometry: vfx.geo.ringThin, material: { ...SLAP_RING, color: PALE, alpha: 0.6 }, position: at, direction: cue.dir, scale: [1.1, 0.15, 'outCubic'],
    erode: [0.1, 0, 0.9], life: Math.max(0.3, Math.min(0.6, cue.dur)),
  });
});

/** Seconds the jet stays joined to her palms. */
const JET_HOLD = 0.2;
/** Speed at which its tail then follows the head, m/s. */
const JET_TAIL = 80;
const JET_POINTS = 8;
const JET: EffectParams = {
  ...ROPE, tile: [2, 6], scroll: [0.4, -4.5], tubeBulge: [0.1, 7, 34], tubeTaper: [0.04, 0.03], opaque: 0.88,
};
const JET_NOSE: EffectParams = { ...BODY, scroll: [0.3, -2.4], displace: 0.1, heatBias: 0.2 };
const JET_SPRAY: ParticleOverrides = { spread: 1.35, speed: [1.5, 5], inherit: 1 };

interface Surge { at: number; k: number }
const jets = new Map<number, JetView>();
const surges = new Map<number, Surge>();

class JetView implements EntityView<Projectile> {
  private tube: MeshEffectHandle | null = null;
  private readonly nose: MeshEffectHandle;
  private core: RibbonHandle | null = null;
  private twistA: RibbonHandle | null = null;
  private twistB: RibbonHandle | null = null;
  private readonly drops: ParticleEmitter;
  private readonly mist: ParticleEmitter | null;
  private readonly light: LightHandle;
  private readonly loop: LoopHandle;
  private readonly tail = v3();
  private readonly dir = v3(0, 0, -1);
  private readonly R: number;
  private readonly mine: boolean;
  private surge = 0;
  private age = 0;
  private freed = false;
  private wetAt = 1.5;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    const R = this.R = Math.max(0.2, p.radius);
    this.mine = fx.viewId === p.owner;
    unit(p.vel, this.dir, FORWARD);
    copyV(this.tail, p.pos);
    this.nose = vfx.meshEffect({ geometry: vfx.geo.teardrop, material: JET_NOSE, position: p.pos, direction: this.dir, scale: 1, spin: 5, life: Infinity, intro: 0.05 });
    this.nose.setScale(R * 0.25);
    this.drops = vfx.emitter('droplets', JET_SPRAY);
    this.drops.rate = 0;
    this.drops.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.mist = fx.quality === 'low' ? null : vfx.emitter('mist', { scale: 0.45, life: [0.5, 0.9], speed: [0.2, 0.8] });
    if (this.mist) { this.mist.rate = 0; this.mist.position.set(p.pos.x, p.pos.y, p.pos.z); }
    this.light = vfx.light({ pos: p.pos, color: TEAL, intensity: 0.01, distance: 6, life: Infinity, decay: 0 });
    this.loop = sfxLoop(fx.audio, 'water.travel', p.pos, 0.55 + 0.3 * p.charge, 1.3);
    const s = surges.get(p.owner);
    if (s && fx.sim.time - s.at < 0.3) this.surge = s.k;
    surges.delete(p.owner);
    jets.set(p.owner, this);
  }

  /** Slack Water fed this one: it is thicker and carries what was swallowed. */
  addSurge(k: number): void { this.surge = Math.max(this.surge, k); }

  update(dt: number, p: Projectile): void {
    const fx = this.fx, vfx = fx.vfx, head = p.pos, dir = this.dir, R = this.R;
    this.age += dt;
    unit(p.vel, dir, dir);
    frame(dir, fS, fU);
    const c = clamp01(p.charge);
    // joined to her palms at first, then the tail runs after the head
    const owner = fx.sim.fighters.get(p.owner);
    if (!this.freed && this.age < JET_HOLD && owner && owner.alive && owner.action && owner.action.ability.id === 'ines.sluice') {
      if (this.mine) {
        // seen through her eyes the palms hide the lane: it leaves from where the ball was held, low between the arms
        const cam = fx.camera.position;
        setV(this.tail, cam.x + dir.x * 0.5 - fU.x * 0.3, cam.y + dir.y * 0.5 - fU.y * 0.3, cam.z + dir.z * 0.5 - fU.z * 0.3);
      } else {
        const l = fx.hand(owner.id, -1, tA), r = fx.hand(owner.id, 1, tB);
        setV(this.tail, (l.x + r.x) * 0.5 + dir.x * 0.12, (l.y + r.y) * 0.5 + dir.y * 0.12, (l.z + r.z) * 0.5 + dir.z * 0.12);
      }
    } else {
      this.freed = true;
      addScaled(this.tail, dir, JET_TAIL * dt);
    }
    // (never past the head)
    const along = (head.x - this.tail.x) * dir.x + (head.y - this.tail.y) * dir.y + (head.z - this.tail.z) * dir.z;
    if (along < 1.2) setV(this.tail, head.x - dir.x * 1.2, head.y - dir.y * 1.2, head.z - dir.z * 1.2);
    const thick = R * 0.62 * (1 + 0.4 * this.surge);
    if (!this.tube) {
      // (made on the first frame, when it is known whether this is a surge)
      bend(JET_POINTS, this.tail, this.tail, head);
      this.tube = vfx.meshEffect({
        geometry: vfx.geo.tube, material: { ...JET, tubeRadius: [this.mine ? 0.03 : thick * 0.4, thick], edgeColor: this.surge > 0 ? slackOf(this.fx, p.owner).a : undefined },
        position: head, path: PATH, life: Infinity, intro: 0.04,
      });
    }
    // straight, with the slow roll of a rope under strain
    for (let i = 0; i < JET_POINTS; i++) {
      const u = i / (JET_POINTS - 1), o = Math.sin(u * 7 - this.age * 30) * 0.06 * R * u * (1 - u);
      const q = Math.cos(u * 7 - this.age * 30) * 0.06 * R * u * (1 - u);
      setV(PATH[i], this.tail.x + (head.x - this.tail.x) * u + fS.x * o + fU.x * q, this.tail.y + (head.y - this.tail.y) * u + fU.y * q, this.tail.z + (head.z - this.tail.z) * u + fS.z * o + fU.z * q);
    }
    this.tube.setPath(PATH, JET_POINTS);
    // it leaves the hands small and is at full size once clear of them
    const g = Math.min(1, this.age / 0.14);
    this.nose.setPosition(head);
    this.nose.setDirection(dir);
    this.nose.setScale(R * 0.7 * (1 + 0.3 * this.surge) * (0.3 + 0.7 * g * g));
    if (g >= 1) {
      // the yellow core, laid along the lane once it is clear of the thrower's eye
      if (!this.core) {
        this.core = vfx.ribbon({ width: R * 0.5, life: 0.2, color: OIL, coreColor: 0xfff2c0, intensity: 2.4, alpha: 0.85, softness: 0.3, edgePower: 2.4, minStep: 0.5 });
        if (this.surge > 0) {
          const s = slackOf(this.fx, p.owner);
          this.twistA = vfx.ribbon({ width: R * 0.5, life: 0.3, color: s.a, intensity: 2.2, alpha: 0.8, softness: 0.3, minStep: 0.4 });
          this.twistB = vfx.ribbon({ width: R * 0.5, life: 0.3, color: s.b, intensity: 2.2, alpha: 0.8, softness: 0.3, minStep: 0.4 });
        }
      }
      this.core.push(head);
      if (this.twistA && this.twistB) {
        const a = this.age * 34, w = R * 1.15, cx = Math.cos(a) * w, cy = Math.sin(a) * w;
        this.twistA.push(setV(tA, head.x + fS.x * cx + fU.x * cy, head.y + fU.y * cy, head.z + fS.z * cx + fU.z * cy));
        this.twistB.push(setV(tA, head.x - fS.x * cx - fU.x * cy, head.y - fU.y * cy, head.z - fS.z * cx - fU.z * cy));
      }
    }
    const d = this.drops;
    d.position.set(head.x, head.y, head.z);
    d.velocity.set(p.vel.x * 0.3, p.vel.y * 0.3, p.vel.z * 0.3);
    d.direction.set(-dir.x, -dir.y, -dir.z);
    d.rate = (70 + 60 * c) * g * (1 + this.surge);
    if (this.mist) { this.mist.position.set(head.x, head.y, head.z); this.mist.rate = 12 * g; }
    this.light.setPosition(head);
    this.light.setIntensity((24 + 22 * c) * g * g);
    this.loop.setPos(head);
    // the lane it crosses is left wet
    if (p.travelled > this.wetAt) {
      this.wetAt = p.travelled + 2.6;
      const gy = fx.ground(head.x, head.z);
      if (head.y - gy < 1.8) stamp(vfx, 'wet', setV(tA, head.x, gy, head.z), R * 2.4, 6, undefined, 0.75);
    }
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    const fx = this.fx, vfx = fx.vfx, dir = this.dir, R = this.R;
    const hard = reason === 'world' || reason === 'hit';
    this.tube?.stop(hard ? 0.14 : 0.25);
    this.nose.stop(0.08);
    this.core?.end();
    this.twistA?.end();
    this.twistB?.end();
    this.drops.stop();
    this.mist?.stop();
    this.light.stop(0.2);
    this.loop.stop(0.1);
    for (const [id, j] of jets) if (j === this) jets.delete(id);
    const big = 1 + 0.5 * this.surge;
    if (reason === 'world') {
      // it bursts flat against what stopped it
      const n = normal ?? setV(tA, -dir.x, -dir.y, -dir.z);
      const s = fitToEye(pos, (0.9 + R * 2) * big, 0.35, 0.1);
      vfx.impact('water', pos, n, s);
      spray(vfx, 'splash', pos, s * 0.9, 1.5, 0, n, 1.25);
      ring(vfx, pos, s * 2.2, FOAM, 0.4, 1.1, 0.7, n);
      if (fx.quality !== 'low') spray(vfx, 'mist', pos, s * 0.8, 1.2);
      if (n.y > 0.4 || pos.y - fx.ground(pos.x, pos.z) < 0.8) stamp(vfx, 'wet', pos, R * 5, 9);
      sfx(fx.audio, 'water.impact.heavy', pos, 0.9);
      sfx(fx.audio, 'splash.big', pos, 0.5, 1.1, 0.03);
      fx.feel.shake(0.3 + 0.15 * this.surge, pos);
    } else if (reason === 'expire' || reason === 'cancel') {
      // spent: it falls apart into rain
      spray(vfx, 'droplets', pos, 1.2, 1.6, 0, dir, 0.9, undefined, setV(tA, dir.x * 10, dir.y * 10, dir.z * 10));
      if (fx.quality !== 'low') spray(vfx, 'mist', pos, 0.7, 0.8);
    } else {
      flashAt(vfx, pos, R * 2, PALE, 0.08, false);
      spray(vfx, 'droplets', pos, fitToEye(pos, 1.1, 0.5, 0.2), 1.4);
    }
  }
}

skinProjectile('ines.sluice', (fx, p) => new JetView(fx, p));

skinCue('ines.sluiceSurge', (fx, cue) => {
  const vfx = fx.vfx;
  const k = clamp01(cue.scale / 20);
  const j = jets.get(cue.owner);
  if (j) j.addSurge(k);
  else {
    let s = surges.get(cue.owner);
    if (!s) { s = { at: 0, k: 0 }; surges.set(cue.owner, s); }
    s.at = fx.sim.time; s.k = k;
  }
  // what was swallowed goes out with it: its colours ring the muzzle
  const sl = slackOf(fx, cue.owner);
  const mine = fx.viewId === cue.owner;
  const at = setV(tA, cue.pos.x + cue.dir.x * 0.6, cue.pos.y + cue.dir.y * 0.6, cue.pos.z + cue.dir.z * 0.6);
  const r = fitToEye(at, 0.8 + 0.7 * k, 0.5, 0.12);
  ring(vfx, at, r, sl.a, 0.35, 2.2, 0, cue.dir);
  ring(vfx, setV(tB, at.x + cue.dir.x * 0.8, at.y + cue.dir.y * 0.8, at.z + cue.dir.z * 0.8), r * 0.7, sl.b, 0.45, 2, 0, cue.dir);
  spray(vfx, 'glints', at, r * 0.6, 0.8, 0, undefined, undefined, sl.a);
  sfx(fx.audio, 'water.cast.heavy', mine ? null : at, 0.4 + 0.4 * k, 0.78);
  if (mine) fx.feel.punchFov(1 + 1.5 * k);
});

skinHit('ines.sluice', (fx, res) => {
  // the jet goes through them: a sheet of water bursts out round the body, drops carry on down the lane
  const vfx = fx.vfx, at = res.point;
  const s = fitToEye(at, 1, 0.45, 0.12);
  vfx.meshEffect({
    geometry: vfx.geo.ringThin, material: SLAP_RING, position: at, direction: res.dir, scale: [0.2, s * 1.3, 'outCubic'], erode: [0, 0.2, 1], life: 0.3,
  });
  spray(vfx, 'splash', at, s * 0.8, 0.9, 0, res.dir, 0.9, undefined, setV(tA, res.dir.x * 6, res.dir.y * 6 + 1, res.dir.z * 6));
  sfx(fx.audio, 'splash.small', at, 0.6, 0.9);
  fx.feel.shake(0.18, at);
});

// ===========================================================================
// Water in the hands (wind-ups of the thrown and scooped moves)
// ===========================================================================

const HAND_DRIP: ParticleOverrides = { scale: 0.4, speed: [0.2, 1.2], life: [0.3, 0.6] };
const LOOP_ROPE: EffectParams = { ...ROPE, tubeRadius: [0.03, 0.03], tubeTaper: [0.05, 0.05], tubeBulge: [0.2, 3, 10] };

/** A handful of water in one or both hands; optionally the yellow knot of a line ready to throw. */
class WetHands implements ActionView {
  private readonly held: THREE.Object3D[] = [];
  private readonly blobs: THREE.Object3D[] = [];
  private readonly spun: THREE.Object3D[] = [];
  private readonly orbs: MeshEffectHandle[] = [];
  private readonly drips: ParticleEmitter[] = [];
  private readonly sides: (-1 | 1)[] = [];
  private readonly loopRope: MeshEffectHandle | null = null;
  private readonly at = v3();
  private t = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, private readonly f: Fighter, side: -1 | 0 | 1, knot: boolean, private readonly size: number, private readonly swell: number) {
    const vfx = fx.vfx, mine = fx.viewId === f.id, tall = f.def.scale ?? 1;
    if (side <= 0) this.sides.push(-1);
    if (side >= 0) this.sides.push(1);
    for (const s of this.sides) {
      const at = fx.hand(f.id, s, this.at);
      let orb = true;
      if (mine) {
        // worn just beyond the fist, so it shows all round its outline
        const g = new THREE.Group();
        const blob = fpMesh(vfx.geo.blob, kit(vfx).body, 1);
        blob.position.set(0, 0.012, -0.08);
        g.add(blob);
        let extra: THREE.Object3D | null = null;
        if (knot) {
          const k = fpMesh(vfx.geo.sphereLow, kit(vfx).knot, 3);
          k.position.set(s * -0.035, 0.07, -0.04);
          k.scale.setScalar(0.024);
          const coil = fpMesh(TORUS, kit(vfx).rope, 2);
          coil.position.set(0, 0.012, -0.03);
          coil.scale.setScalar(0.06);
          g.add(k, coil);
          extra = coil;
        }
        if (fx.fpHold(f.id, s, g)) {
          this.held.push(g); this.blobs.push(blob); this.spun.push(blob); orb = false;
          if (extra) this.spun.push(extra);
        }
      }
      if (orb) {
        this.orbs.push(vfx.meshEffect({ geometry: knot ? vfx.geo.sphereLow : vfx.geo.blob, material: knot ? KNOT : BODY, position: at, scale: [0.2, 1, 'outBack'], spin: 4, life: Infinity, intro: 0.12 }));
        this.orbs[this.orbs.length - 1].setScale(size * tall);
      }
      const d = vfx.emitter('droplets', HAND_DRIP);
      d.rate = mine ? 8 : 16;
      d.position.set(at.x, at.y, at.z);
      this.drips.push(d);
    }
    // seen from outside, a line ready to throw hangs from her hand in a loop
    if (knot && !mine) {
      this.loopPath();
      this.loopRope = vfx.meshEffect({ geometry: vfx.geo.tube, material: LOOP_ROPE, position: this.at, path: PATH, life: Infinity, intro: 0.1 });
    }
    this.update(0);
  }

  private loopPath(): void {
    const h = this.fx.hand(this.f.id, 1, this.at), r = bodyRight(this.f, tB);
    for (let i = 0; i < 7; i++) {
      const a = (i / 6) * Math.PI * 2;
      setV(PATH[i], h.x + r.x * Math.sin(a) * 0.16, h.y - 0.3 + Math.cos(a) * 0.3, h.z + r.z * Math.sin(a) * 0.16);
    }
  }

  update(dt: number): void {
    if (this.done) return;
    this.t += dt;
    const grow = smooth(this.t / 0.18), more = 1 + this.swell * clamp01(this.t / 0.6);
    for (let i = 0; i < this.blobs.length; i++) this.blobs[i].scale.setScalar((0.06 + 0.02 * grow) * more * (this.size / 0.1));
    for (let i = 0; i < this.spun.length; i++) { this.spun[i].rotation.y += dt * 3; this.spun[i].rotation.z += dt * 5; }
    for (let i = 0; i < this.sides.length; i++) {
      const at = this.fx.hand(this.f.id, this.sides[i], this.at);
      if (i < this.orbs.length) { this.orbs[i].setPosition(at); this.orbs[i].setScale(this.size * more * (this.f.def.scale ?? 1)); }
      this.drips[i].position.set(at.x, at.y, at.z);
    }
    if (this.loopRope) { this.loopPath(); this.loopRope.setPath(PATH, 7); }
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    for (let i = 0; i < this.held.length; i++) this.fx.fpRelease(this.held[i]);
    for (let i = 0; i < this.orbs.length; i++) this.orbs[i].stop(0.1);
    for (let i = 0; i < this.drips.length; i++) this.drips[i].stop();
    this.loopRope?.stop(0.08);
  }
}

// ===========================================================================
// Tow Line: a thrown line with a yellow knot at its head
// ===========================================================================

const LINE_POINTS = 9;
const LINE_SPRAY: ParticleOverrides = { scale: 0.5, speed: [0.3, 1.6], life: [0.3, 0.55] };
const LINE_GLINT: ParticleOverrides = { scale: 0.45, tint: OIL, jitter: 0.08 };

class LineView implements EntityView<Projectile> {
  private readonly rope: MeshEffectHandle;
  private readonly knot: MeshEffectHandle;
  private readonly drops: ParticleEmitter;
  private readonly glints: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly from = v3();
  private readonly mine: boolean;
  private age = 0;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    this.mine = fx.viewId === p.owner;
    const r = Math.max(0.2, p.radius);
    copyV(this.from, p.pos);
    this.path(p);
    this.rope = vfx.meshEffect({
      geometry: vfx.geo.tube, material: { ...ROPE, tubeRadius: [this.mine ? 0.012 : 0.034, 0.05], tubeTaper: [0.02, 0.03], tubeBulge: [0.25, 6, 30] },
      position: p.pos, path: PATH, life: Infinity, intro: 0.04,
    });
    this.knot = vfx.meshEffect({ geometry: vfx.geo.sphereLow, material: KNOT, position: p.pos, scale: r * 0.34, spin: 8, life: Infinity, intro: 0.04 });
    this.drops = vfx.emitter('droplets', LINE_SPRAY);
    this.drops.rate = 36;
    this.glints = vfx.emitter('glints', LINE_GLINT);
    this.glints.rate = 16;
    this.loop = sfxLoop(fx.audio, 'water.travel', p.pos, 0.32, 1.6);
  }

  /** The line from her hand to the knot: it sags a little and a wave runs along it. */
  private path(p: Projectile): void {
    const fx = this.fx, head = p.pos;
    const owner = fx.sim.fighters.get(p.owner);
    if (owner && owner.alive) fx.hand(owner.id, 1, this.from);
    const a = this.from, len = dist(a, head);
    const sag = 0.22 * Math.min(1, len / 6);
    for (let i = 0; i < LINE_POINTS; i++) {
      const u = i / (LINE_POINTS - 1), w = 4 * u * (1 - u);
      setV(PATH[i], a.x + (head.x - a.x) * u, a.y + (head.y - a.y) * u - sag * w + Math.sin(u * 8 - this.age * 26) * 0.05 * w, a.z + (head.z - a.z) * u);
    }
  }

  update(dt: number, p: Projectile): void {
    this.age += dt;
    this.path(p);
    this.rope.setPath(PATH, LINE_POINTS);
    const h = p.pos;
    this.knot.setPosition(h);
    this.drops.position.set(h.x, h.y, h.z);
    this.drops.velocity.set(p.vel.x * 0.2, p.vel.y * 0.2, p.vel.z * 0.2);
    this.glints.position.set(h.x, h.y, h.z);
    this.loop.setPos(h);
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    const fx = this.fx, vfx = fx.vfx;
    // caught: the taut line takes over at once; otherwise the line goes slack and falls apart
    this.rope.stop(reason === 'hit' ? 0.05 : 0.3);
    this.knot.stop(0.08);
    this.drops.stop();
    this.glints.stop();
    this.loop.stop(0.08);
    if (reason === 'hit') return;
    const s = fitToEye(pos, 0.8, 0.45, 0.15);
    if (reason === 'world') {
      const n = normal ?? UP;
      spray(vfx, 'splash', pos, s * 0.7, 0.7, 0, n, 1);
      ring(vfx, pos, s * 0.9, FOAM, 0.3, 1.1, 0.7, n, 0.5);
      sfx(fx.audio, 'water.impact.light', pos, 0.6, 1.2);
    } else {
      spray(vfx, 'droplets', pos, s, 0.9);
    }
    spray(vfx, 'glints', pos, s * 0.6, 0.6, 0, undefined, undefined, OIL);
  }
}

skinProjectile('ines.towLine', (fx, p) => new LineView(fx, p));

skinAction('ines.towLine', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  if (ev.phase === 'windup') return new WetHands(fx, f, 1, true, 0.075, 0);
  if (ev.phase === 'release') {
    const at = fx.hand(f.id, 1, tA);
    sfx(fx.audio, 'water.cast.light', mine ? null : at, 0.7, 1.18);
    sfx(fx.audio, 'dash', mine ? null : at, 0.25, 1.3);
    if (!mine) spray(fx.vfx, 'droplets', at, 0.7, 0.8, 0, fx.sim.aimDir(f, tB), 0.8);
    if (mine) fx.feel.kick(0.6, -0.3);
  }
  return undefined;
});

const TAUT: EffectParams = { ...ROPE, tubeBulge: [0.3, 9, 60], tubeTaper: [0.02, 0.02] };

skinCue('ines.towLineTaut', (fx, cue) => {
  const vfx = fx.vfx, pos = cue.pos, dir = cue.dir;
  const mine = fx.viewId === cue.owner;
  const owner = fx.sim.fighters.get(cue.owner);
  const hand = owner ? fx.hand(owner.id, 1, tA) : setV(tA, pos.x + dir.x * cue.scale, pos.y + dir.y * cue.scale, pos.z + dir.z * cue.scale);
  // the line snaps straight and bright between them, and shakes its water off
  setV(PATH[0], hand.x, hand.y, hand.z);
  setV(PATH[1], (hand.x + pos.x) * 0.5, (hand.y + pos.y) * 0.5, (hand.z + pos.z) * 0.5);
  setV(PATH[2], pos.x, pos.y, pos.z);
  vfx.meshEffect({
    geometry: vfx.geo.tube, material: { ...TAUT, tubeRadius: [mine ? 0.012 : 0.04, 0.055] }, position: pos, path: PATH.slice(0, 3),
    glow: [2.4, 1.2, 1], erode: [-0.4, -0.4, -0.1, 1], life: Math.max(0.2, Math.min(0.3, cue.dur)),
  });
  const len = dist(hand, pos);
  const n = Math.max(3, Math.min(8, Math.round(len / 1.4)));
  for (let i = 1; i <= n; i++) {
    const u = i / (n + 1);
    setV(tB, hand.x + (pos.x - hand.x) * u, hand.y + (pos.y - hand.y) * u, hand.z + (pos.z - hand.z) * u);
    if (mine && eyeDistance(tB) < 1.6) continue;
    spray(vfx, 'droplets', tB, 0.7, 0.4, 0.02 * i, UP, 1.5);
  }
  // the knot bites
  const s = fitToEye(pos, 0.9, 0.45, 0.12);
  flashAt(vfx, pos, 0.5, OIL, 0.1, false);
  spray(vfx, 'glints', pos, s * 0.8, 1, 0, undefined, undefined, OIL);
  spray(vfx, 'splash', pos, s * 0.6, 0.7, 0, dir, 0.9);
  vfx.meshEffect({ geometry: vfx.geo.ring, material: SLAP_RING, position: pos, direction: dir, scale: [0.15, s, 'outCubic'], erode: [0.2, 0.45, 1], life: 0.3 });
  // hauled in: their heels throw spray all the way
  const target = cue.target >= 0 ? fx.sim.fighters.get(cue.target) : undefined;
  if (target) {
    const e = vfx.emitter('droplets', { scale: 0.8, jitter: 0.25, speed: [1, 3.5], spread: 1 });
    e.follow = target.body.pos;
    e.direction.set(-dir.x, 0.8, -dir.z);
    e.rate = 70;
    e.remaining = Math.max(0.2, cue.dur);
  }
  // creak, then a low whump
  sfx(fx.audio, 'foot.wood', pos, 0.55, 0.55);
  sfx(fx.audio, 'water.impact.heavy', pos, 0.75, 0.7, 0.07);
  fx.feel.shake(0.28, pos);
  if (mine) { fx.feel.kick(-0.9, 0); fx.feel.hitStop(0.05); }
});

// ===========================================================================
// Bow Wave: a knee-high roller with a curling crest
// ===========================================================================

const SWELL: EffectParams = { ...BODY, tile: [3, 2], scroll: [0, 1.6], displace: 0.05, side: 'double' };
const LIP: EffectParams = {
  ...ROPE, tint: 0xdcffee, heatBias: 0.42, intensity: 1.1, tile: [1, 4], scroll: [1.4, 0.3], tubeTaper: [0.3, 0.3], tubeBulge: [0.3, 3, 11],
};
const CREST_SPRAY: ParticleOverrides = { scale: 0.8, spread: 0.7, speed: [1.5, 4], jitter: 0.25 };
const LIP_POINTS = 7;
const KNEE = 0.56;

class RollerView implements EntityView<Projectile> {
  private readonly swell: MeshEffectHandle;
  private readonly lip: MeshEffectHandle;
  private readonly foamL: RibbonHandle;
  private readonly foamR: RibbonHandle;
  private readonly sprayL: ParticleEmitter;
  private readonly sprayR: ParticleEmitter;
  private readonly mist: ParticleEmitter | null;
  private readonly loop: LoopHandle;
  private readonly dir = v3(0, 0, -1);
  private readonly g = v3();
  private readonly W: number;
  private readonly H: number;
  private age = 0;
  private wetAt = 0;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    // two metres wide, knee-high (from the collision radius: the kit's roller is 0.9)
    const W = this.W = p.radius * 2.2, H = this.H = KNEE * (p.radius / 0.9);
    this.locate(p);
    this.swell = vfx.meshEffect({
      geometry: vfx.geo.dome, material: SWELL, position: this.g, direction: this.dir, shape: v3(W * 0.5, H * 1.15, 0.8), scale: 1, life: Infinity, intro: 0.1,
    });
    this.swell.setScale(0.4);
    this.lipPath();
    this.lip = vfx.meshEffect({ geometry: vfx.geo.tube, material: { ...LIP, tubeRadius: [H * 0.22, H * 0.22] }, position: this.g, path: PATH, life: Infinity, intro: 0.1 });
    const foam = { width: 0.22, life: 0.7, color: FOAM, intensity: 1, opaque: 0.7, alpha: 0.5, softness: 0.3, erode: [0.35, 1] as const, noiseTile: [1.6, 1] as const };
    this.foamL = vfx.ribbon(foam);
    this.foamR = vfx.ribbon(foam);
    this.sprayL = vfx.emitter('droplets', CREST_SPRAY);
    this.sprayR = vfx.emitter('droplets', CREST_SPRAY);
    this.sprayL.rate = this.sprayR.rate = 0;
    this.mist = fx.quality === 'low' ? null : vfx.emitter('mist', { scale: 0.5, life: [0.5, 0.9] });
    if (this.mist) this.mist.rate = 0;
    this.loop = sfxLoop(fx.audio, 'water.travel', this.g, 0.6, 0.7);
    sfx(fx.audio, 'amb.lap', this.g, 0.6, 0.8);
  }

  private locate(p: Projectile): void {
    const l = Math.hypot(p.vel.x, p.vel.z);
    if (l > 1e-3) setV(this.dir, p.vel.x / l, 0, p.vel.z / l);
    setV(this.g, p.pos.x, this.fx.ground(p.pos.x, p.pos.z), p.pos.z);
    frame(this.dir, fS, fU);
  }

  /** The crest: an arch from one end of the front over the top to the other, pushed forward so it curls. */
  private lipPath(): void {
    const g = this.g, d = this.dir, W = this.W, H = this.H;
    for (let i = 0; i < LIP_POINTS; i++) {
      const a = (i / (LIP_POINTS - 1)) * 2 - 1, k = 1 - a * a;
      const lean = 0.2 + 0.5 * k + Math.sin(a * 5 + this.age * 9) * 0.05;
      setV(PATH[i], g.x + fS.x * a * W * 0.46 + d.x * lean, g.y + 0.04 + H * 1.08 * Math.sqrt(k), g.z + fS.z * a * W * 0.46 + d.z * lean);
    }
  }

  update(dt: number, p: Projectile): void {
    this.age += dt;
    this.locate(p);
    const g = this.g, d = this.dir, W = this.W, H = this.H;
    // it rises out of the ground at her feet
    const grow = smooth(this.age / 0.22);
    this.swell.setPosition(setV(tA, g.x - d.x * 0.25, g.y - H * 0.6 * (1 - grow), g.z - d.z * 0.25));
    this.swell.setDirection(d);
    this.swell.setScale(0.4 + 0.6 * grow);
    this.lipPath();
    this.lip.setPath(PATH, LIP_POINTS);
    this.foamL.push(setV(tA, g.x - fS.x * W * 0.45, g.y + 0.05, g.z - fS.z * W * 0.45));
    this.foamR.push(setV(tA, g.x + fS.x * W * 0.45, g.y + 0.05, g.z + fS.z * W * 0.45));
    const y = g.y + H * 1.05;
    this.sprayL.position.set(g.x - fS.x * W * 0.25 + d.x * 0.5, y, g.z - fS.z * W * 0.25 + d.z * 0.5);
    this.sprayR.position.set(g.x + fS.x * W * 0.25 + d.x * 0.5, y, g.z + fS.z * W * 0.25 + d.z * 0.5);
    this.sprayL.direction.set(-d.x * 0.5, 1, -d.z * 0.5);
    this.sprayR.direction.set(-d.x * 0.5, 1, -d.z * 0.5);
    this.sprayL.velocity.set(p.vel.x * 0.6, 0, p.vel.z * 0.6);
    this.sprayR.velocity.set(p.vel.x * 0.6, 0, p.vel.z * 0.6);
    this.sprayL.rate = this.sprayR.rate = 46 * grow;
    if (this.mist) { this.mist.position.set(g.x, y, g.z); this.mist.rate = 9 * grow; }
    this.loop.setPos(g);
    if (p.travelled > this.wetAt) {
      this.wetAt = p.travelled + 1.7;
      stamp(this.fx.vfx, 'wet', g, W * 0.6, 6, undefined, 0.75);
    }
  }

  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null): void {
    const fx = this.fx, vfx = fx.vfx, g = this.g, W = this.W;
    this.swell.stop(0.25);
    this.lip.stop(0.2);
    this.foamL.end();
    this.foamR.end();
    this.sprayL.stop();
    this.sprayR.stop();
    this.mist?.stop();
    this.loop.stop(0.2);
    const at = setV(tA, g.x, g.y + this.H * 0.7, g.z);
    const s = fitToEye(at, 1, 0.4, 0.15);
    if (reason === 'world') {
      // it slaps up whatever stopped it
      const n = normal ?? setV(tB, -this.dir.x, 0, -this.dir.z);
      spray(vfx, 'splash', pos, s * 1.2, 1.4, 0, setV(tC, n.x, n.y + 1.2, n.z), 0.8);
      sfx(fx.audio, 'water.impact.heavy', pos, 0.7, 1.05);
    } else {
      // spent: the crest falls over and runs out flat
      spray(vfx, 'splash', at, s, 1.1, 0, setV(tC, this.dir.x, 1.2, this.dir.z), 0.8, undefined, setV(tD, this.dir.x * 3, 0, this.dir.z * 3));
      sfx(fx.audio, 'splash.small', at, 0.6, 0.8);
    }
    ring(vfx, g, W * 0.75, FOAM, 0.5, 1, 0.7);
    if (fx.quality !== 'low') spray(vfx, 'mist', at, s * 0.7, 0.8);
  }
}

skinProjectile('ines.bowWave', (fx, p) => new RollerView(fx, p));

skinAction('ines.bowWave', (fx, ev) => {
  const f = ev.f, vfx = fx.vfx, mine = fx.viewId === f.id;
  const feet = fx.feet(f.id, tA), aim = fx.sim.aimDir(f, tB);
  const l = Math.hypot(aim.x, aim.z) || 1;
  const at = setV(tC, feet.x + (aim.x / l) * 0.9, fx.ground(feet.x + (aim.x / l) * 0.9, feet.z + (aim.z / l) * 0.9), feet.z + (aim.z / l) * 0.9);
  if (ev.phase === 'windup') {
    // the ground in front of her feet wells up
    const st = ev.ability.steps[ev.step];
    const dur = st ? st.windup : 0.3;
    vfx.meshEffect({
      geometry: vfx.geo.blob, material: BODY, position: at, shape: v3(0.9, 0.3, 0.6), scale: [0.2, 1, 'outCubic'], life: dur + 0.12, erode: [-0.4, -0.4, -0.4, 0.6],
    });
    stamp(vfx, 'wet', at, 1.1, 5, undefined, 0.7);
    spray(vfx, 'ripple', setV(tD, at.x, at.y + 0.04, at.z), 0.3, 1);
    sfx(fx.audio, 'amb.lap', mine ? null : at, 0.5, 1.1);
    return new WetHands(fx, f, 0, false, 0.07, 0.3);
  }
  if (ev.phase === 'release') {
    spray(vfx, 'splash', setV(tD, at.x, at.y + 0.2, at.z), 0.9, 1, 0, setV(tE, aim.x, 0.8, aim.z), 0.7);
    sfx(fx.audio, 'water.cast.heavy', mine ? null : at, 0.75, 0.9);
    sfx(fx.audio, 'splash.small', mine ? null : at, 0.5, 0.75, 0.04);
    if (mine) { fx.feel.kick(-0.7, 0); fx.feel.punchFov(1.5); }
  }
  return undefined;
});

/** A standing column of white water: soft at the foot and torn at the top. */
const COLUMN: EffectParams = { ...WHITE, fadeUV: [0, 0, 0.04, 0.3] };

skinHit('ines.bowWave', (fx, res) => {
  // lifted straight up on a column of white water
  const vfx = fx.vfx, p = res.point;
  const g = setV(tA, p.x, fx.ground(p.x, p.z), p.z);
  if (p.y - g.y > 3) g.y = p.y - 1;
  const s = fitToEye(g, 1, 0.5, 0.2);
  // (the one lifted sees the spray, not the inside of a column)
  if (res.victim !== fx.viewId) {
    vfx.meshEffect({
      geometry: vfx.geo.cylinder, material: COLUMN, position: g, direction: UP, shape: v3(0.5 * s, 0.5 * s, 2.7), scale: [0.3, 1, 'outCubic'],
      erode: [-0.1, 0, 0.25, 1], life: 0.6,
    });
    vfx.meshEffect({
      geometry: vfx.geo.cone, material: WHITE, position: g, direction: UP, shape: v3(0.5 * s, 0.5 * s, 1), scale: [0.8, 3.1, 'outCubic'],
      erode: [0, 0.1, 0.4, 1], life: 0.5, delay: 0.05,
    });
  }
  spray(vfx, 'splash', setV(tB, g.x, g.y + 0.3, g.z), s * 1.5, 1.6, 0, UP, 0.35);
  if (fx.quality !== 'low') spray(vfx, 'mist', setV(tB, g.x, g.y + 1, g.z), s * 0.9, 1);
  ring(vfx, g, 1.4 * s, FOAM, 0.45, 1.05, 0.7);
  stamp(vfx, 'wet', g, 1.3, 7);
  sfx(fx.audio, 'geyser', g, 0.6, 1.1);
  sfx(fx.audio, 'splash.small', g, 0.5, 1);
  fx.feel.shake(0.25, g);
});

// ===========================================================================
// Bail Out: a ring of bright, clean water at waist height, raining gently inward
// ===========================================================================

const BAIL_RING: EffectParams = {
  ...ROPE, tint: 0xd2fff0, heatBias: 0.3, intensity: 1.2, tile: [1, 14], scroll: [0.1, -1.1], tubeTaper: [0, 0], tubeBulge: [0.35, 14, 8],
};
const BAIL_RAIN: ParticleDef = {
  shape: 'droplet', rate: 70, dir: UP, spread: Math.PI / 2 + 0.06, spreadInner: Math.PI / 2 - 0.06, offset: [3, 6], speed: [-2.2, -0.9],
  life: [0.6, 0.95], size: [0.045, 0.08], sizeEnd: 0.7, stretch: 0.035, drag: 0.2, gravity: 0.55,
  color: 0xd8fbf4, colorEnd: 0x6fd0c8, intensity: 1.1, alpha: 0.9, opaque: 0.6, fadeIn: 0.05, fadeOut: 0.25,
};
const BAIL_POINTS = 13;
const WAIST = 1;

class BailView implements EntityView<Zone> {
  private readonly ringTube: MeshEffectHandle;
  private readonly rain: ParticleEmitter;
  private readonly bubbles: ParticleEmitter;
  private readonly ripples: ParticleEmitter | null;
  private readonly light: LightHandle;
  private readonly loop: LoopHandle;
  private t = 0;

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx, R = z.radius;
    this.path(z);
    this.ringTube = vfx.meshEffect({
      geometry: vfx.geo.tube, material: { ...BAIL_RING, tubeRadius: [0.09, 0.09] }, position: z.pos, path: PATH.slice(0, BAIL_POINTS), life: Infinity, intro: 0.3,
      erode: [0.6, -0.4],
    });
    this.rain = vfx.emitter(BAIL_RAIN, { offset: [R * 0.5, R * 0.98] });
    this.bubbles = vfx.emitter('bubbles', { jitter: v3(R * 0.5, 0.3, R * 0.5) });
    this.bubbles.rate = 14;
    this.ripples = fx.quality === 'low' ? null : vfx.emitter('ripple', { jitter: v3(R * 0.65, 0, R * 0.65), scale: 0.3 });
    if (this.ripples) this.ripples.rate = 6;
    this.light = vfx.light({ pos: z.pos, color: 0x9ff0e0, intensity: 22, distance: R + 4, life: Infinity, decay: 0 });
    this.loop = sfxLoop(fx.audio, 'water.zone', z.pos, 0.42, 1.25);
    this.place(z);
  }

  private path(z: Zone): void {
    const R = z.radius, c = z.pos;
    for (let i = 0; i < BAIL_POINTS; i++) {
      const a = (i / (BAIL_POINTS - 1)) * Math.PI * 2;
      setV(PATH[i], c.x + Math.cos(a) * R, c.y + WAIST + 0.07 * Math.sin(a * 3 + this.t * 2.4), c.z + Math.sin(a) * R);
    }
  }

  private place(z: Zone): void {
    const c = z.pos;
    this.rain.position.set(c.x, c.y + WAIST + 0.05, c.z);
    this.bubbles.position.set(c.x, c.y + 0.4, c.z);
    this.ripples?.position.set(c.x, c.y + 0.04, c.z);
    this.light.setPosition(setV(tA, c.x, c.y + 1.3, c.z));
    this.loop.setPos(c);
  }

  update(dt: number, z: Zone): void {
    this.t += dt;
    this.path(z);
    this.ringTube.setPath(PATH, BAIL_POINTS);
    this.place(z);
  }

  end(reason: RemoveReason, pos: Vec3): void {
    this.ringTube.stop(0.45);
    this.rain.stop();
    this.bubbles.stop();
    this.ripples?.stop();
    this.light.stop(0.4);
    this.loop.stop(0.4);
    // the ring lets go and falls where it hung
    if (reason === 'expire') sfx(this.fx.audio, 'amb.drip', pos, 0.5, 0.9);
  }
}

skinZone('ines.bailOut', (fx, z) => new BailView(fx, z));

skinCue('ines.bailOut', (fx, cue) => {
  const vfx = fx.vfx, R = cue.scale, at = cue.pos;
  const mine = fx.viewId === cue.owner;
  // scooped up round her and thrown out to where it will hang
  vfx.meshEffect({
    geometry: vfx.geo.cylinder, material: { ...WHITE, alpha: 0.8 }, position: setV(tA, at.x, at.y + WAIST - 0.25, at.z), direction: UP, shape: v3(1, 1, 0.09),
    scale: [0.9, R, 'outCubic'], erode: [0, 0.1, 0.9], life: 0.45,
  });
  spray(vfx, 'splash', setV(tA, at.x, at.y + 0.2, at.z), 0.8, 1, 0, UP, 0.6);
  stamp(vfx, 'wet', at, R * 0.6, 5, undefined, 0.5);
  sfx(fx.audio, 'water.cast.light', mine ? null : at, 0.7, 1.1);
  sfx(fx.audio, 'splash.small', mine ? null : at, 0.45, 1.3, 0.05);
  sfx(fx.audio, 'amb.drip', mine ? null : at, 0.5, 1.2, 0.3);
  sfx(fx.audio, 'amb.drip', mine ? null : at, 0.4, 1, 0.7);
});

skinAction('ines.bailOut', (fx, ev) => (ev.phase === 'windup' ? new WetHands(fx, ev.f, 0, false, 0.08, 0.3) : undefined));

// ===========================================================================
// Wake: she rides a wave
// ===========================================================================
// (The ride is a background sustain: its action is over in a tenth of a second, so the cue carries it, with effects
// that follow her feet by themselves for the length of the ride.)

const WAKE_FOAM: ParticleDef = {
  shape: 'smoke', rate: 46, spread: 0.5, speed: [1.8, 3.4], life: [0.7, 1.1], jitter: 0.15, size: [0.3, 0.5], sizeEnd: 1.9, sizeCurve: 0.5,
  drag: 2.6, gravity: 0.02, spin: [0.2, 0.7], color: FOAM, colorEnd: 0xbfe9e4, alpha: 0.6, opaque: 0.85, lit: 0.6, fadeIn: 0.05, fadeOut: 0.6,
};
const WAKE_WAVE: EffectParams = { ...BODY, scroll: [0, 1.4], displace: 0.12 };

const WAKE_EDGE: ParticleOverrides = { scale: 0.6, speed: [1, 3], spread: 0.6 };
const cornersOf = new WeakMap<THREE.Object3D, [THREE.Object3D, THREE.Object3D]>();

/** Two points fixed low in the corners of the view, for spray that has to stay with the camera for the length of a ride. */
function wakeCorners(camera: THREE.Object3D): [THREE.Object3D, THREE.Object3D] {
  let c = cornersOf.get(camera);
  if (!c) {
    c = [new THREE.Object3D(), new THREE.Object3D()];
    c[0].position.set(-0.85, -0.62, -1.1);
    c[1].position.set(0.85, -0.62, -1.1);
    camera.add(c[0], c[1]);
    cornersOf.set(camera, c);
  }
  return c;
}

skinCue('ines.wake', (fx, cue) => {
  const vfx = fx.vfx, at = cue.pos, dur = Math.max(0.2, cue.dur);
  const mine = fx.viewId === cue.owner;
  const f = fx.sim.fighters.get(cue.owner);
  const d = setV(tA, cue.dir.x, 0, cue.dir.z);
  unit(d, d, FORWARD);
  frame(d, fS, fU);
  if (f) {
    const feet = f.body.pos;
    // the wave under her feet
    vfx.meshEffect({
      geometry: vfx.geo.blob, material: WAKE_WAVE, position: feet, follow: feet, shape: v3(0.8, 0.36, 0.8), scale: [0.3, 1, 1, 1, 0.8],
      erode: [-0.4, -0.4, -0.4, 0.2], life: dur + 0.15,
    });
    // the white V she leaves: foam thrown out to both sides, spray off the crest
    for (let side = -1; side <= 1; side += 2) {
      const e = vfx.emitter(WAKE_FOAM, undefined);
      e.follow = feet;
      e.direction.set(fS.x * side - d.x * 0.5, 0.25, fS.z * side - d.z * 0.5);
      e.remaining = dur;
      const s = vfx.emitter('droplets', { scale: 0.8, speed: [2, 5], spread: 0.6 });
      s.follow = feet;
      s.direction.set(fS.x * side * 0.8 - d.x * 0.3, 0.9, fS.z * side * 0.8 - d.z * 0.3);
      s.rate = mine ? 30 : 46;
      s.remaining = dur;
    }
    if (mine) {
      // riding it: spray comes up past her at the two bottom corners of the view and is left behind
      const corners = wakeCorners(fx.camera);
      for (let i = 0; i < 2; i++) {
        const up = vfx.emitter('droplets', WAKE_EDGE);
        up.follow = corners[i];
        up.direction.set(fS.x * (i ? 1 : -1), 0.7, fS.z * (i ? 1 : -1));
        up.velocity.set(d.x * cue.scale * 0.8, 0, d.z * cue.scale * 0.8);
        up.rate = 90;
        up.remaining = dur;
      }
    }
    vfx.light({ pos: feet, follow: feet, color: TEAL, intensity: 12, distance: 5, life: dur, decay: 0.5 });
  }
  // the push-off
  const g = setV(tB, at.x, fx.ground(at.x, at.z), at.z);
  const low = at.y - g.y < 0.6;
  spray(vfx, 'splash', setV(tC, at.x, at.y + 0.15, at.z), 1, 1.1, 0, setV(tD, -d.x, 0.9, -d.z), 0.8);
  if (low) { ring(vfx, g, 1.5, FOAM, 0.4, 1, 0.7); stamp(vfx, 'wet', g, 1.2, 5, undefined, 0.7); }
  sfx(fx.audio, 'water.cast.light', mine ? null : at, 0.7, 0.85);
  sfx(fx.audio, 'dash', mine ? null : at, 0.4, 0.85);
  sfx(fx.audio, 'swim', mine ? null : at, 0.5, 1.1, 0.05);
  if (mine) fx.feel.punchFov(3);
});

skinCue('ines.wakeBreak', (fx, cue) => {
  // the ride stopped short at an edge: the wave goes on without her and falls apart
  const vfx = fx.vfx, at = cue.pos;
  const s = fitToEye(at, 1, 0.4, 0.2);
  spray(vfx, 'splash', setV(tA, at.x, at.y + 0.2, at.z), s * 1.1, 1.3, 0, setV(tB, cue.dir.x, 0.7, cue.dir.z), 0.8, undefined, setV(tC, cue.dir.x * 5, 0, cue.dir.z * 5));
  if (fx.quality !== 'low') spray(vfx, 'mist', setV(tA, at.x, at.y + 0.4, at.z), s * 0.7, 0.8);
  sfx(fx.audio, 'splash.small', at, 0.7, 0.9);
});

skinAction('ines.wake', (fx, ev) => {
  // the wave sets her down: a last wash round her feet
  if (ev.phase !== 'sustainEnd') return undefined;
  const at = fx.feet(ev.f.id, tA);
  const g = fx.ground(at.x, at.z);
  spray(fx.vfx, 'droplets', setV(tB, at.x, at.y + 0.15, at.z), 0.9, 1.2, 0, UP, 1.2);
  if (at.y - g < 0.5) { ring(fx.vfx, setV(tB, at.x, g, at.z), 1.2, FOAM, 0.45, 1, 0.7); stamp(fx.vfx, 'wet', setV(tB, at.x, g, at.z), 1, 5, undefined, 0.7); }
  sfx(fx.audio, 'splash.small', fx.viewId === ev.f.id ? null : at, 0.4, 1.15);
  return undefined;
});

// ===========================================================================
// Spring Tide: the ground floods, the water stands up at the rim and crashes in
// ===========================================================================

/** A disc whose mask rises from the centre to the rim: eroded, it empties from the middle outward. */
const FLOOD_DISC = ((): THREE.BufferGeometry => {
  const seg = 56, rows = 6;
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      pos.push(Math.cos(a) * v, Math.sin(a) * v, 0);
      nrm.push(0, 0, 1);
      uv.push(i / seg, v);
      mask.push(0.12 + 0.88 * v);
    }
  }
  const w = rows + 1;
  for (let i = 0; i < seg; i++) for (let r = 0; r < rows; r++) {
    const a = i * w + r, b = a + 1, c = a + w, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nrm), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('aMask', new THREE.BufferAttribute(new Float32Array(mask), 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
})();

const FLOOD: EffectParams = {
  element: 'water', tint: RIVER, intensity: 1.1, opaque: 0.78, alpha: 0.92, tile: [6, 3], scroll: [0.03, 0.05], twist: 0.6, softness: 0.12, erode: -0.3,
  heat: 1, heatMix: [0.55, 0.15, 0], heatBias: -0.12, gloss: 0.55, lit: 0.3,
};
const FLOOD_FOAM: EffectParams = { ...FOAM_BAND, tile: [18, 1], scroll: [0.08, 0], alpha: 0.85 };
const FLOOD_SWIRL: EffectParams = { ...FOAM_BAND, alpha: 0.45, tile: [2, 1], scroll: [0.25, 0] };
/** Shin-deep. */
const SHIN = 0.24;

class FloodView implements EntityView<Zone> {
  private readonly sheet: MeshEffectHandle;
  private readonly rim: MeshEffectHandle;
  private readonly swirl: MeshEffectHandle | null;
  private readonly ripples: ParticleEmitter;
  private readonly hops: ParticleEmitter | null;
  private readonly light: LightHandle;
  private readonly loop: LoopHandle;
  private readonly at = v3();

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx;
    const full = (z as Zone & { fullRadius?: number }).fullRadius ?? z.def.radius ?? z.radius;
    const R = Math.max(1, typeof full === 'number' ? full : z.radius);
    const at = setV(this.at, z.pos.x, fx.ground(z.pos.x, z.pos.z), z.pos.z);
    if (Math.abs(z.pos.y - at.y) > 1.2) at.y = z.pos.y;
    this.sheet = vfx.meshEffect({ geometry: FLOOD_DISC, material: FLOOD, position: setV(tA, at.x, at.y + SHIN, at.z), direction: UP, scale: 1, spin: 0.16, life: Infinity, intro: 0.2 });
    this.rim = vfx.meshEffect({ geometry: vfx.geo.ringThin, material: FLOOD_FOAM, position: setV(tA, at.x, at.y + SHIN + 0.02, at.z), direction: UP, scale: 1, spin: -0.12, life: Infinity, intro: 0.2 });
    this.swirl = fx.quality === 'low' ? null : vfx.meshEffect({ geometry: vfx.geo.swirl, material: FLOOD_SWIRL, position: setV(tA, at.x, at.y + SHIN + 0.03, at.z), direction: UP, scale: 1, spin: 0.32, life: Infinity, intro: 0.6 });
    this.ripples = vfx.emitter('ripple', { jitter: v3(R * 0.65, 0, R * 0.65), scale: 0.35 });
    this.ripples.rate = 7;
    this.ripples.position.set(at.x, at.y + SHIN + 0.04, at.z);
    this.hops = fx.quality === 'low' ? null : vfx.emitter('droplets', { jitter: v3(R * 0.65, 0.05, R * 0.65), dir: UP, spread: 0.5, speed: [1, 2.6], scale: 0.9 });
    if (this.hops) { this.hops.rate = 14; this.hops.position.set(at.x, at.y + SHIN + 0.05, at.z); }
    this.light = vfx.light({ pos: setV(tA, at.x, at.y + 1.5, at.z), color: TEAL, intensity: 34, distance: R * 1.7, life: Infinity, decay: 0 });
    this.loop = sfxLoop(fx.audio, 'water.zone', at, 0.75, 0.8);
    stamp(vfx, 'wet', at, R * 1.05, (z.until - fx.sim.time) + 6, undefined, 1);
    sfx(fx.audio, 'splash.big', at, 0.6, 0.7);
    this.update(0, z);
  }

  update(_dt: number, z: Zone): void {
    this.sheet.setScale(z.radius);
    this.rim.setScale(z.radius * 1.01);
    this.swirl?.setScale(z.radius * 0.86);
  }

  end(reason: RemoveReason): void {
    // at the end of the flood the water draws back to the rim (the sheet empties from the middle outward)
    const slow = reason === 'expire' ? 0.8 : 0.4;
    this.sheet.stop(slow);
    this.rim.stop(slow);
    this.swirl?.stop(0.3);
    this.ripples.stop();
    this.hops?.stop();
    this.light.stop(0.5);
    this.loop.stop(0.6);
  }
}

skinZone('ines.springTide', (fx, z) => new FloodView(fx, z));

const CREST_WALL: EffectParams = { ...BODY, tile: [12, 1.2], scroll: [0.05, 1.3], displace: 0, alpha: 0.92, opaque: 0.85, fadeUV: [0, 0, 0, 0.12] };
const HEAVE: EffectParams = { ...WHITE, tint: 0xb4ecd8, heatBias: 0.22, tile: [9, 2], scroll: [0, 1.5], fadeUV: [0, 0, 0.1, 0] };
const CREST_LIP: EffectParams = {
  ...ROPE, tint: 0xdcffee, heatBias: 0.42, intensity: 1.15, tile: [1, 16], scroll: [0.6, -0.8], tubeTaper: [0, 0], tubeBulge: [0.4, 18, 12],
};
const CREST_SPRAY_RIM: ParticleDef = {
  shape: 'droplet', rate: 120, dir: UP, spread: Math.PI / 2 + 0.12, spreadInner: Math.PI / 2 - 0.12, offset: [6.8, 7], speed: [-1.6, -0.3],
  life: [0.4, 0.8], size: [0.06, 0.12], sizeEnd: 0.6, stretch: 0.03, drag: 0.3, gravity: 0.5,
  color: FOAM, colorEnd: 0x8fd8d6, intensity: 1, alpha: 0.9, opaque: 0.7, fadeIn: 0.03, fadeOut: 0.3,
};
/** Height of the standing ring wave, metres. */
const CREST_TALL = 1.7;
/** Seconds before the crash in which the ring wave starts in. */
const CREST_FALL = 0.26;

class CrestView implements EntityView<Zone> {
  private readonly wall: MeshEffectHandle;
  private readonly lip: MeshEffectHandle;
  private readonly spray: ParticleEmitter;
  private readonly loop: LoopHandle;
  private readonly at = v3();
  private readonly R: number;
  private t = 0;

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx, R = this.R = z.radius;
    const at = setV(this.at, z.pos.x, fx.ground(z.pos.x, z.pos.z), z.pos.z);
    if (Math.abs(z.pos.y - at.y) > 1.2) at.y = z.pos.y;
    this.wall = vfx.meshEffect({
      geometry: vfx.geo.cylinder, material: CREST_WALL, position: setV(tA, at.x, at.y - CREST_TALL, at.z), direction: UP, shape: v3(1, 1, CREST_TALL / R), scale: 1,
      life: Infinity, intro: 0.2,
    });
    this.wall.setScale(R);
    this.path(R, 0.1);
    this.lip = vfx.meshEffect({ geometry: vfx.geo.tube, material: { ...CREST_LIP, tubeRadius: [0.2, 0.2] }, position: at, path: PATH.slice(0, BAIL_POINTS), life: Infinity, intro: 0.2 });
    this.spray = vfx.emitter(CREST_SPRAY_RIM, { offset: [R * 0.96, R] });
    this.spray.rate = 0;
    this.loop = sfxLoop(fx.audio, 'waterfall', at, 0.3, 0.8);
    sfx(fx.audio, 'water.charge', at, 0.7, 0.7);
  }

  private path(r: number, h: number): void {
    const c = this.at;
    for (let i = 0; i < BAIL_POINTS; i++) {
      const a = (i / (BAIL_POINTS - 1)) * Math.PI * 2;
      setV(PATH[i], c.x + Math.cos(a) * r, c.y + h + 0.06 * Math.sin(a * 5 + this.t * 6), c.z + Math.sin(a) * r);
    }
  }

  update(dt: number, z: Zone): void {
    this.t += dt;
    const left = z.until - this.fx.sim.time;
    // it stands up at the rim, then in its last moments starts in toward the middle
    const up = smooth(this.t / 0.6);
    const fall = clamp01(1 - left / CREST_FALL);
    const r = this.R * (1 - 0.5 * fall * fall);
    const h = CREST_TALL * (0.12 + 0.88 * up);
    const at = this.at;
    this.wall.setPosition(setV(tA, at.x, at.y + h - CREST_TALL * (r / this.R), at.z));
    this.wall.setScale(r);
    this.path(r - 0.25 * up, h + 0.05);
    this.lip.setPath(PATH, BAIL_POINTS);
    this.spray.position.set(at.x, at.y + h + 0.1, at.z);
    this.spray.rate = 130 * up * (fall > 0 ? 0.4 : 1);
    this.loop.setVolume(0.3 + 0.6 * up);
    this.loop.setPitch(0.8 + 0.5 * up);
  }

  end(): void {
    this.wall.stop(0.18);
    this.lip.stop(0.15);
    this.spray.stop();
    this.loop.stop(0.3);
  }
}

skinZone('ines.springTideCrest', (fx, z) => new CrestView(fx, z));

skinCue('ines.springTide', (fx, cue) => {
  // the ground under her aim darkens and starts to well
  const vfx = fx.vfx, R = cue.scale, dur = Math.max(0.3, cue.dur);
  const at = setV(tA, cue.pos.x, fx.ground(cue.pos.x, cue.pos.z), cue.pos.z);
  if (Math.abs(cue.pos.y - at.y) > 1.2) at.y = cue.pos.y;
  stamp(vfx, 'wet', at, R * 0.9, dur + 3, DEEP, 1);
  vfx.meshEffect({
    geometry: vfx.geo.disc, material: { color: DEEP, intensity: 0.6, alpha: 0.7, opaque: 1, tile: [3, 3], scroll: [0.05, 0.05], softness: 0.4, erode: 0.05 },
    position: setV(tB, at.x, at.y + 0.06, at.z), direction: UP, scale: [R * 0.25, R * 0.95, 'outCubic'], alpha: [0, 1, 1, 0.6], life: dur + 0.35,
  });
  ov.scale = 1; ov.countScale = 2.5; ov.delay = [0, dur]; ov.dir = undefined; ov.spread = undefined; ov.tint = undefined; ov.velocity = undefined;
  ov.jitter = setV(tC, R * 0.55, 0.05, R * 0.55);
  vfx.burst('bubbles', setV(tB, at.x, at.y + 0.15, at.z), ov);
  ov.countScale = 3; ov.scale = 0.3;
  vfx.burst('ripple', setV(tB, at.x, at.y + 0.05, at.z), ov);
  ov.jitter = undefined;
  // a deep, bell-like swell
  sfx(fx.audio, 'gong', at, 0.5, 0.55);
  sfx(fx.audio, 'water.charge', at, 0.7, 0.6);
});

skinAction('ines.springTide', (fx, ev) => {
  const f = ev.f, mine = fx.viewId === f.id;
  if (ev.phase === 'windup') return new WetHands(fx, f, 0, false, 0.09, 0.7);
  if (ev.phase === 'release') {
    const at = fx.chest(f.id, tA);
    sfx(fx.audio, 'water.ult', mine ? null : at, 1, 1);
    sfx(fx.audio, 'ult.cast', mine ? null : at, 0.9);
    for (let s = -1; s <= 1; s += 2) spray(fx.vfx, 'droplets', fx.hand(f.id, s as -1 | 1, tB), mine ? 0.4 : 0.9, mine ? 0.6 : 1.2, 0, UP, 1);
    if (mine) { fx.feel.kick(1.2, 0); fx.feel.punchFov(2.5); }
  }
  return undefined;
});

skinCue('ines.springTideCrash', (fx, cue) => {
  const vfx = fx.vfx, R = cue.scale, low = fx.quality === 'low';
  const at = setV(tA, cue.pos.x, fx.ground(cue.pos.x, cue.pos.z), cue.pos.z);
  if (Math.abs(cue.pos.y - at.y) > 1.2) at.y = cue.pos.y;
  // the ring wave meets in the middle and the whole flood heaves up
  const cam = fx.camera.position;
  const inside = Math.hypot(cam.x - at.x, cam.z - at.z) < R && Math.abs(cam.y - at.y) < 5;
  vfx.meshEffect({
    geometry: vfx.geo.cylinder, material: CREST_WALL, position: at, direction: UP, shape: v3(1, 1, 0.5), scale: [R * 0.5, R * 0.12, 'outCubic'],
    erode: [-0.1, 0, 0.5, 1], life: 0.22,
  });
  // (someone standing in it gets a flash of it, not a white screen)
  vfx.meshEffect({
    geometry: vfx.geo.dome, material: HEAVE, position: at, direction: UP, shape: v3(1, 1, 0.42),
    scale: [R * 0.4, R * 0.96, 'outCubic'], erode: [-0.2, 0.1, 0.55, 1], alpha: inside ? 0.45 : 1, life: inside ? 0.28 : 0.75,
  });
  // a crown of water thrown up from the middle, and a column inside it
  vfx.meshEffect({
    geometry: vfx.geo.cone, material: WHITE, position: at, direction: UP, shape: v3(0.42, 0.42, 1), scale: [1.5, 6.5, 'outCubic'],
    erode: [-0.1, 0.1, 0.45, 1], alpha: inside ? 0.5 : 1, life: 0.85, delay: 0.04,
  });
  vfx.meshEffect({
    geometry: vfx.geo.cylinder, material: COLUMN, position: at, direction: UP, shape: v3(0.16, 0.16, 1), scale: [2.5, 8, 'outCubic'],
    erode: [-0.1, 0, 0.3, 1], life: 1, delay: 0.08,
  });
  ring(vfx, setV(tB, at.x, at.y + 0.1, at.z), R * 1.35, FOAM, 0.7, 1.05, 0.75);
  ov.scale = 1.35; ov.countScale = 2.2 * vfx.detailAt(at); ov.delay = [0, 0.12]; ov.dir = UP; ov.spread = 0.5; ov.tint = undefined; ov.velocity = undefined;
  ov.jitter = setV(tC, R * 0.6, 0.2, R * 0.6);
  vfx.burst('splash', setV(tB, at.x, at.y + 0.3, at.z), ov);
  if (!low) vfx.burst('splash', setV(tB, at.x, at.y + 0.3, at.z), ov);
  if (!low) {
    ov.scale = 1.6; ov.countScale = 3; ov.spread = 1;
    vfx.burst('mist', setV(tB, at.x, at.y + 1.2, at.z), ov);
    // and comes down again as rain
    ov.scale = 1; ov.countScale = 3; ov.delay = [0.5, 1.3]; ov.dir = setV(tD, 0, -1, 0); ov.spread = 0.4;
    ov.jitter = setV(tC, R * 0.7, 0.6, R * 0.7);
    vfx.burst('droplets', setV(tB, at.x, at.y + 5, at.z), ov);
  }
  ov.jitter = undefined;
  spray(vfx, 'splash', setV(tB, at.x, at.y + 0.5, at.z), 1.8, 2, 0.04, UP, 0.3);
  vfx.light({ pos: setV(tB, at.x, at.y + 2, at.z), color: PALE, intensity: 220, distance: R * 2.5, life: 0.5 });
  stamp(vfx, 'wet', at, R * 1.2, 12);
  // a long roar and a boom
  sfx(fx.audio, 'water.explode', at, 1.2, 0.8);
  sfx(fx.audio, 'splash.big', at, 1, 0.75);
  sfx(fx.audio, 'geyser', at, 0.9, 0.7, 0.05);
  sfx(fx.audio, 'thunder.far', at, 0.5, 0.8, 0.1);
  fx.feel.shake(0.9, at);
});

skinHit('ines.springTide', (fx, res) => {
  // each of them goes up on water of their own
  const vfx = fx.vfx, p = res.point;
  const g = setV(tA, p.x, fx.ground(p.x, p.z), p.z);
  if (p.y - g.y > 3) g.y = p.y - 1;
  const s = fitToEye(g, 1, 0.5, 0.2);
  if (res.victim !== fx.viewId) {
    vfx.meshEffect({
      geometry: vfx.geo.cylinder, material: COLUMN, position: g, direction: UP, shape: v3(0.55 * s, 0.55 * s, 3), scale: [0.3, 1, 'outCubic'],
      erode: [-0.1, 0, 0.25, 1], life: 0.6,
    });
  }
  spray(vfx, 'splash', setV(tB, g.x, g.y + 0.3, g.z), s * 1.6, 1.3, 0, UP, 0.3);
});

// ===========================================================================
// Slack Water, held: a still, upright disc of dark water in front of her open palm
// ===========================================================================

/** Dark, still water: darkest in the middle. */
const SLACK: EffectParams = {
  element: 'water', tint: 0x86b4b0, intensity: 0.95, opaque: 0.85, alpha: 0.74, side: 'double', tile: [1.1, 1.1], scroll: [0.02, 0.04], softness: 0.06,
  erode: -0.42, heat: 1, heatMix: [0.2, 0, -0.22], heatBias: 0.2, gloss: 0.9, lit: 0.25, maskPower: 0.3,
};
/** Its edge: one pale line, barely turning. */
const SLACK_RIM: EffectParams = {
  color: PALE, intensity: 1.2, alpha: 0.9, opaque: 0.8, side: 'double', tile: [10, 1], scroll: [0.05, 0], softness: 0.1, erode: 0.02, heat: 1.1, heatBias: 0.25,
};
const noop = (): void => {};

class SlackDisc {
  dead = false;
  private readonly group = new THREE.Group();
  private readonly disc: THREE.Mesh;
  private readonly body: THREE.ShaderMaterial;
  private readonly edge: THREE.ShaderMaterial;
  private readonly mid = v3();
  private readonly aim = v3(0, 0, -1);
  private k = 1;
  private w = 0;
  private pulse = 0;
  private want = true;
  private last: number;
  private upAt: number;

  constructor(private readonly fx: FxCtx, private readonly id: number) {
    const vfx = fx.vfx;
    this.body = vfx.effectMaterial(SLACK);
    this.edge = vfx.effectMaterial(SLACK_RIM);
    const disc = this.disc = new THREE.Mesh(vfx.geo.disc, this.body);
    const rim = new THREE.Mesh(vfx.geo.ringThin, this.edge);
    disc.frustumCulled = false;
    rim.frustumCulled = false;
    disc.renderOrder = RENDER_ORDER.vfxMesh + 4;
    rim.renderOrder = RENDER_ORDER.vfxMesh + 5;
    rim.scale.setScalar(1.03);
    this.group.add(disc, rim);
    this.last = this.upAt = vfx.time;
    // (its own draw call is the only clock a held guard has)
    disc.onBeforeRender = (): void => {
      try { this.frame(); } catch { this.drop(); }
    };
    fx.scene.add(this.group);
    try { this.frame(); } catch { this.drop(); }
  }

  /** Raised again before it had gone. */
  raise(): void {
    this.want = true;
    this.upAt = this.fx.vfx.time;
  }

  lower(): void { this.want = false; }

  private frame(): void {
    const fx = this.fx, now = fx.vfx.time;
    const dt = Math.min(0.1, Math.max(0, now - this.last));
    this.last = now;
    const f = fx.sim.fighters.get(this.id);
    // (seen from outside only: the one who holds it sees the guard round the edge of their own view)
    const on = this.want && !!f && f.alive && fx.viewId !== this.id && (f.guarding || now - this.upAt < 0.15);
    this.w += ((on ? 1 : 0) - this.w) * Math.min(1, dt * (on ? 14 : 10));
    this.pulse = Math.max(0, this.pulse - dt * 4);
    if (!f || (!on && this.w < 0.03)) { this.drop(); return; }
    const k = this.k = f.mods.scale > 0 ? f.mods.scale : 1;
    const c = fx.chest(f.id, tA), look = fx.sim.aimDir(f, tB);
    // upright: it turns with her and does not tip
    const l = Math.hypot(look.x, look.z);
    if (l > 0.05) setV(this.aim, look.x / l, 0, look.z / l);
    const a = this.aim, d = 0.55 * k;
    const m = setV(this.mid, c.x + a.x * d, c.y - 0.03 * k, c.z + a.z * d);
    const g = this.group;
    g.position.set(m.x, m.y, m.z);
    g.rotation.y = Math.atan2(a.x, a.z);
    const s = k * (0.4 + 0.6 * smooth(this.w)) * (1 + this.pulse * 0.05);
    g.scale.set(0.72 * s, 0.94 * s, s);
    // it wells out from the middle as she raises it; a blow lights it for a moment
    (this.body.uniforms.uErodeP.value as THREE.Vector4).x = -0.42 + (1 - this.w) * 0.7;
    (this.body.uniforms.uColorP.value as THREE.Vector4).y = 0.95 + this.pulse * 1.1;
  }

  /** A blow thuds into it: one ring runs out from where it landed. */
  knock(pos: Vec3, strength: number): void {
    if (this.dead) return;
    this.pulse = Math.min(1.5, this.pulse + strength);
    const vfx = this.fx.vfx, m = this.mid, a = this.aim, k = this.k;
    // where on the disc: the blow's point, flattened onto it and kept inside its edge
    let dx = pos.x - m.x, dz = pos.z - m.z;
    const dy = pos.y - m.y, along = dx * a.x + dz * a.z;
    dx -= a.x * along; dz -= a.z * along;
    const r = Math.hypot(dx, dy, dz), lim = 0.45 * k, q = r > lim ? lim / r : 1;
    const at = setV(tA, m.x + dx * q + a.x * 0.05, m.y + dy * q, m.z + dz * q + a.z * 0.05);
    vfx.meshEffect({
      geometry: vfx.geo.ringThin, material: SLAP_RING, position: at, direction: a, scale: [0.08 * k, (0.3 + 0.25 * strength) * k, 'outCubic'], erode: [0, 0.2, 1],
      life: 0.4,
    });
    spray(vfx, 'droplets', at, 0.7, 0.5, 0, a, 1.1);
  }

  /** Broken: it falls out of the air as loose water. */
  burst(): void {
    if (this.dead) return;
    const vfx = this.fx.vfx;
    spray(vfx, 'splash', this.mid, 1.1 * this.k, 1, 0, this.aim, 1.2);
    spray(vfx, 'droplets', this.mid, 1.2 * this.k, 1.2, 0, UP, 1.4);
    this.drop();
  }

  private drop(): void {
    if (this.dead) return;
    this.dead = true;
    this.disc.onBeforeRender = noop;
    this.group.visible = false;
    // (after this frame: not from inside its own draw call)
    queueMicrotask(() => {
      this.group.removeFromParent();
      this.body.dispose();
      this.edge.dispose();
    });
  }
}

skinStart((fx) => {
  const sim = fx.sim;
  const discs = new Map<number, SlackDisc>();
  const raise = (id: number): void => {
    const d = discs.get(id);
    if (d && !d.dead) d.raise(); else discs.set(id, new SlackDisc(fx, id));
  };
  sim.events.on('guard', (e) => {
    if (e.f.def.id !== 'ines') return;
    try {
      const mine = fx.viewId === e.f.id;
      const d = discs.get(e.f.id);
      switch (e.what) {
        case 'up':
          if (!mine) raise(e.f.id);
          sfx(fx.audio, 'water.cast.light', mine ? null : e.pos, 0.3, 0.6);
          break;
        case 'down':
        case 'whiff':
          d?.lower();
          break;
        case 'block':
        case 'turn':
          d?.knock(e.pos, e.what === 'turn' ? 1.4 : 0.8);
          sfx(fx.audio, 'water.impact.light', mine ? null : e.pos, 0.45, 0.6);
          break;
        case 'break':
          d?.burst();
          sfx(fx.audio, 'splash.small', mine ? null : e.pos, 0.6, 0.8);
          break;
      }
    } catch (err) {
      console.warn('[ines skin] guard', err);
    }
  });
  // what she had swallowed does not outlive her
  sim.events.on('ko', (e) => { if (e.victim.def.id === 'ines') clearSlack(fx, e.victim.id); });
  sim.events.on('respawn', (e) => { if (e.f.def.id === 'ines') clearSlack(fx, e.f.id); });
  for (const f of sim.fighters.values()) if (f.def.id === 'ines' && f.alive && f.guarding) raise(f.id);
});
skinOwnsGuard('ines');
