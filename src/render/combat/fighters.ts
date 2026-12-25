// One fighter as seen from outside: avatar, nameplate, status looks, guard
// shape, the effects of the action in progress and the locomotion effects.

import * as THREE from 'three';
import type { AudioEngine, LoopHandle } from '../../audio';
import { dirFromYawPitch, v3, type Vec3 } from '../../core/math';
import type { Quality } from '../../core/settings';
import { MoveMode } from '../../sim/physics/api';
import type { Sim } from '../../sim/sim';
import { Status, type AbilityDef, type ElementId, type Fighter, type FighterDef } from '../../sim/types';
import { Avatar, FirstPersonRig, Nameplate, createAvatarState, statusBits, type AvatarState, type MaterialFactory } from '../avatar';
import { stylizedMaterial } from '../materials';
import { hasOwnDash, hasOwnGuard, type ActionView } from '../skins/api';
import { SIGNAL, setV, sfxLoop } from '../skins/util';
import type { ParticleEmitter, RibbonHandle, Vfx } from '../vfx';
import type { CombatFx } from './fx';
import { GuardShape } from './guard';
import { CHEST, FOOT_L, FOOT_R, HAND_L, HAND_R, HEAD, StatusLooks, type StatusHost } from './status';

/** Avatars and first-person arms use the game's painted material. One instance, so their materials are shared. */
export const avatarMaterial: MaterialFactory = (o) =>
  stylizedMaterial({
    color: o.color, emissive: o.emissive, emissiveIntensity: o.emissiveIntensity, flatShading: o.flatShading ?? true, vertexColors: o.vertexColors,
    transparent: o.transparent, opacity: o.opacity, side: o.side,
  });

/** What the pieces of the combat view share. */
export interface Stage {
  readonly sim: Sim;
  readonly vfx: Vfx;
  readonly audio: AudioEngine;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly fx: CombatFx;
  /** First-person arms of the viewed fighter, or null in free view. */
  fp: FirstPersonRig | null;
  viewId: number;
  viewTeam: number;
  quality: Quality;
  /** Wall-clock seconds since the view was created (never slowed). */
  wall: number;
}

export const TEAM_FRIEND = 0x58c8a8;
export const TEAM_FOE = 0xe8604c;

type ActionFn = (dt: number, charge: number, phase: 'windup' | 'charge' | 'sustain' | 'recover') => void;

const _v = new THREE.Vector3();
const tA = v3(), tB = v3();

export class FighterView implements StatusHost {
  readonly avatar: Avatar;
  readonly plate: Nameplate;
  readonly looks: StatusLooks;
  readonly guard: GuardShape;
  readonly state: AvatarState = createAvatarState();
  /** The definition the avatar was built for (compared every frame: a changed definition rebuilds it). */
  def: FighterDef;
  firstPerson = false;
  tall = 1.8;
  readonly forward: Vec3 = v3(0, 0, -1);
  readonly aim: Vec3 = v3(0, 0, -1);
  highlight: number | null = null;

  // the action in progress
  private actView: ActionView | null = null;
  private actFn: ActionFn | null = null;
  private actAbility: AbilityDef | null = null;

  // feel
  /** Wall-clock time until which this fighter's visuals run slowed (final blow). */
  slowUntil = 0;
  private plateAlpha = 0;

  // locomotion
  foot = 0;
  private slideEm: ParticleEmitter | null = null;
  private slideLoop: LoopHandle | null = null;
  private glideLoop: LoopHandle | null = null;
  private dashA: RibbonHandle | null = null;
  private dashB: RibbonHandle | null = null;
  swimT = 0;
  // synthesised body events for fighters simulated elsewhere
  wasGrounded = true;
  wasWet = false;
  lastVy = 0;
  stride = 0;

  constructor(public f: Fighter, private readonly st: Stage) {
    this.def = f.def;
    this.avatar = new Avatar(f.def, { material: avatarMaterial });
    shadows(this.avatar.group);
    st.scene.add(this.avatar.group);
    this.plate = new Nameplate();
    this.plate.setVisible(false);
    st.scene.add(this.plate.sprite);
    this.looks = new StatusLooks(st.vfx, st.audio, st.scene, st.quality, () => this.f.def.element);
    this.guard = new GuardShape(st.vfx, st.scene);
    this.wasGrounded = f.body.grounded;
    this.wasWet = f.body.waterDepth > 0.3;
    // pose once so the hands, chest and feet are where they should be before the first frame
    this.fill();
    this.avatar.update(0, this.state);
    this.tall = this.avatar.height * this.state.scale;
  }

  private fill(): void {
    const f = this.f, b = f.body, s = this.state;
    s.position = b.pos; s.velocity = b.vel;
    s.yaw = b.yaw; s.pitch = b.pitch;
    s.grounded = b.grounded; s.crouching = b.crouching; s.sliding = b.sliding; s.swimming = b.swimming; s.mode = b.mode;
    s.guarding = f.guarding; s.alive = f.alive;
    s.status = statusBits(f.statuses, this.st.sim.time);
    s.scale = f.mods.scale > 0 ? f.mods.scale : 1;
  }

  get element(): ElementId { return this.f.def.element; }

  /** The fighter's definition changed (loadout swap): rebuild the body. */
  rebuild(): void {
    this.def = this.f.def;
    this.avatar.setFighter(this.f.def);
    shadows(this.avatar.group);
    if (this.highlight !== null) { this.avatar.setOutline(null); this.avatar.setOutline(this.highlight); }
    this.looks.release(false);
    this.endAction();
  }

  setHighlight(color: number | null): void {
    this.highlight = color;
    this.avatar.setOutline(color);
  }

  // ---- StatusHost -------------------------------------------------------------

  anchor(which: number, out: Vec3): Vec3 {
    const b = this.f.body;
    if (this.firstPerson) {
      const st = this.st, cam = st.camera.position;
      switch (which) {
        case HAND_L:
        case HAND_R:
          if (st.fp) { st.fp.handWorld(which === HAND_L ? -1 : 1, st.camera, _v); return setV(out, _v.x, _v.y, _v.z); }
          return setV(out, cam.x, cam.y - 0.3, cam.z);
        case HEAD: return setV(out, cam.x, cam.y, cam.z);
        case CHEST: return setV(out, b.pos.x, b.pos.y + b.height * 0.62, b.pos.z);
        case FOOT_L: return setV(out, b.pos.x - this.forward.z * -0.12, b.pos.y, b.pos.z + this.forward.x * -0.12);
        case FOOT_R: return setV(out, b.pos.x - this.forward.z * 0.12, b.pos.y, b.pos.z + this.forward.x * 0.12);
        default: return setV(out, b.pos.x, b.pos.y, b.pos.z);
      }
    }
    const a = this.avatar;
    switch (which) {
      case HAND_L: a.handPosition(-1, _v); break;
      case HAND_R: a.handPosition(1, _v); break;
      case HEAD: a.headPosition(_v); break;
      case CHEST: a.chestPosition(_v); break;
      case FOOT_L: a.footPosition(-1, _v); break;
      case FOOT_R: a.footPosition(1, _v); break;
      default: return setV(out, b.pos.x, b.pos.y, b.pos.z);
    }
    return setV(out, _v.x, _v.y, _v.z);
  }

  setTint(color: number | null, amount: number): void {
    this.avatar.setTint(color, amount);
  }

  // ---- actions --------------------------------------------------------------

  /** Replace the effects of the action in progress (called for every action event of this fighter). */
  setAction(view: ActionView | ActionFn | void, ability: AbilityDef): void {
    this.endAction();
    if (!view) return;
    if (typeof view === 'function') this.actFn = view; else this.actView = view;
    this.actAbility = ability;
  }

  endAction(): void {
    const v = this.actView;
    this.actView = null;
    this.actFn = null;
    this.actAbility = null;
    v?.end?.();
  }

  // ---- per frame --------------------------------------------------------------

  update(dt: number): void {
    const st = this.st, f = this.f, b = f.body, sim = st.sim;
    const viewed = f.id === st.viewId && st.fp !== null;
    if (viewed !== this.firstPerson) {
      this.firstPerson = viewed;
      this.avatar.setVisible(!viewed);
      this.guard.hide();
    }
    const vdt = st.wall < this.slowUntil ? dt * 0.35 : dt;
    dirFromYawPitch(b.yaw, 0, this.forward);
    dirFromYawPitch(b.yaw, b.pitch, this.aim);

    const s = this.state;
    this.fill();
    const act = f.action;
    if (!viewed) {
      if (act && (act.phase === 'windup' || act.phase === 'charge')) this.avatar.setCharge(act.charge);
      this.avatar.update(vdt, s);
    }
    this.tall = this.avatar.height * s.scale;

    // the action in progress
    if (this.actAbility) {
      if (!f.alive || !act || act.ability !== this.actAbility) this.endAction();
      else if (this.actFn) this.actFn(vdt, act.charge, act.phase);
      else this.actView?.update?.(vdt, act.charge, act.phase);
    }

    const hidden = b.mode === MoveMode.Burrow;
    this.looks.update(vdt, f, this, sim.time);

    // guard
    const guarding = f.guarding && f.alive && !hidden;
    if (!viewed) {
      this.anchor(CHEST, tA);
      this.guard.update(dt, guarding && !hasOwnGuard(f.def.id), tA, this.aim, s.scale, SIGNAL[f.def.element]);
    }

    // nameplate
    if (!viewed && f.alive && !hidden) {
      const cam = st.camera.position;
      const d = Math.hypot(b.pos.x - cam.x, b.pos.y - cam.y, b.pos.z - cam.z);
      let target = d > 90 ? 0 : d > 70 ? (90 - d) / 20 : 1;
      if (target > 0 && sim.obscured(cam, setV(tA, b.pos.x, b.pos.y + this.tall * 0.6, b.pos.z))) target *= 0.2;
      this.plateAlpha += (target - this.plateAlpha) * Math.min(1, dt * 9);
      const p = this.plate;
      p.set(f.name, f.hp / f.maxHp, st.viewId < 0 ? f.def.colors[0] : f.team === st.viewTeam ? TEAM_FRIEND : TEAM_FOE, f.shield / f.maxHp);
      p.setPosition(b.pos.x, b.pos.y + this.tall + 0.22, b.pos.z);
      p.setDistance(d);
      p.setOpacity(this.plateAlpha);
    } else if (this.plateAlpha !== 0) {
      this.plateAlpha = 0;
      this.plate.setVisible(false);
    }

    this.locomotion(dt, hidden);
  }

  /** Effects that follow from how the body is moving right now (works for fighters simulated elsewhere too). */
  private locomotion(dt: number, hidden: boolean): void {
    const st = this.st, f = this.f, b = f.body, vfx = st.vfx;
    const mine = this.firstPerson;
    const active = f.alive && !hidden;

    // slide: a spray off the heels and a scrape
    const sliding = active && b.sliding && b.grounded;
    if (sliding) {
      if (!this.slideEm) {
        const wet = b.waterDepth > 0.05;
        this.slideEm = vfx.emitter(wet ? 'splash' : 'dust', { scale: wet ? 0.5 : 0.7 });
        this.slideEm.rate = wet ? 40 : 34;
        this.slideLoop = sfxLoop(st.audio, 'slide', mine ? null : b.pos, mine ? 0.4 : 0.7);
      }
      this.slideEm.position.set(b.pos.x, b.pos.y + 0.1, b.pos.z);
      this.slideEm.velocity.set(b.vel.x * 0.3, 0.6, b.vel.z * 0.3);
      if (!mine) this.slideLoop!.setPos(b.pos);
      const sp = Math.hypot(b.vel.x, b.vel.z);
      this.slideLoop!.setPitch(0.8 + Math.min(0.6, sp * 0.04));
    } else if (this.slideEm) {
      this.slideEm.stop();
      this.slideEm = null;
      this.slideLoop?.stop(0.15);
      this.slideLoop = null;
    }

    // glide: wind in the ears
    const gliding = active && (b.mode === MoveMode.Glide || b.mode === MoveMode.Fly || b.mode === MoveMode.Surf);
    if (gliding) {
      if (!this.glideLoop) this.glideLoop = sfxLoop(st.audio, 'glide', mine ? null : b.pos, mine ? 0.35 : 0.6);
      else if (!mine) this.glideLoop.setPos(b.pos);
    } else if (this.glideLoop) {
      this.glideLoop.stop(0.25);
      this.glideLoop = null;
    }

    // dash: two streaks off the body
    const dashing = active && b.mode === MoveMode.Dash && !mine && !hasOwnDash(f.def.id);
    if (dashing) {
      if (!this.dashA) {
        const c = f.def.colors[2];
        this.dashA = vfx.ribbon({ width: 0.34 * this.state.scale, life: 0.28, color: c, coreColor: 0xffffff, intensity: 1.5, alpha: 0.7, softness: 0.2 });
        this.dashB = vfx.ribbon({ width: 0.2 * this.state.scale, life: 0.22, color: 0xffffff, intensity: 1.2, alpha: 0.6, softness: 0.15 });
      }
      this.dashA.push(this.anchor(CHEST, tA));
      this.dashB!.push(setV(tB, b.pos.x, b.pos.y + this.tall * 0.25, b.pos.z));
    } else if (this.dashA) {
      this.dashA.end();
      this.dashB?.end();
      this.dashA = this.dashB = null;
    }
  }

  /** The next foot to land (alternates), or the feet in first person. */
  nextFoot(out: Vec3): Vec3 {
    this.foot ^= 1;
    return this.anchor(this.foot ? FOOT_L : FOOT_R, out);
  }

  hasStatus(s: Status): boolean { return this.looks.has(s); }

  dispose(): void {
    this.endAction();
    this.looks.dispose();
    this.guard.dispose();
    this.slideEm?.stop();
    this.slideLoop?.stop(0.05);
    this.glideLoop?.stop(0.05);
    this.dashA?.end();
    this.dashB?.end();
    this.slideEm = null; this.slideLoop = this.glideLoop = null; this.dashA = this.dashB = null;
    this.plate.dispose();
    this.avatar.dispose();
  }
}

function shadows(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.castShadow = true;
  });
}
