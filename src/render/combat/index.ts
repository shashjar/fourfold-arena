// The combat presentation layer: everything that turns the simulation's state
// and events into what players see, hear and feel.
//
//   const combat = new CombatView({ renderer, sim, vfx, audio, camera, quality, hud, ground });
//   combat.setView(myFighterId);            // -1: free camera, everyone visible
//   // every frame, after sim.step / updateRemotes and the camera update, before vfx.update and rendering:
//   combat.update(dt);
//
// The view only listens: it never changes the simulation. It does not update
// the effects library, the audio engine or the camera springs (their owner
// does); it only feeds them.

import * as THREE from 'three';
import type { AudioEngine } from '../../audio';
import { v3, wrapAngle, type Vec3 } from '../../core/math';
import type { Quality } from '../../core/settings';
import type { FpCamera } from '../../game/camera';
import { MoveMode } from '../../sim/physics/api';
import type { Sim } from '../../sim/sim';
import { HitFlag, Status, TUNING, type Fighter, type FighterDef, type HitResult, type SimEvents } from '../../sim/types';
import { FirstPersonRig, createFpState, type FpState } from '../avatar';
import type { GameRenderer } from '../renderer';
import { actionSkin, cueSkin, hasOwnFall, hitSkin, runSkinStarts } from '../skins/api';
import { installChemSkins } from '../skins/chem';
import { disposeDefaultSkins, installDefaultSkins } from '../skins/defaults';
import { PALETTE, SIGNAL, UP, fitToEye, flashAt, impactSound, puff, ring, setEye, setV, sfx, vfxElement, weightScale } from '../skins/util';
import type { Vfx } from '../vfx';
import { bodyEvent, bodyMotion } from './body';
import { EntityViews } from './entities';
import { FighterView, avatarMaterial, type Stage } from './fighters';
import { CombatFx, type BodyAnchors } from './fx';
import { GuardScreen, blockBurst, breakBurst, turnBurst } from './guard';
import { CHEST, FEET, HAND_L, HAND_R } from './status';
import { disposeStonework } from './stonework';
import type { CombatHud, CombatViewOptions, ScreenFx } from './types';

export type { CombatHud, CombatViewOptions, DamageNumberKind, HitMarkerKind, ScreenFx } from './types';
export { FighterView } from './fighters';

/** Hit-stop by weight of the blow, seconds. */
const STOP_LIGHT = 0.045, STOP_HEAVY = 0.09, STOP_KILL = 0.14;
/** Final blow: the two fighters' visuals run at this rate for this long. */
const FINAL_RATE_TIME = 0.25;
/** A hit this soon after the last one continues the chain (the confirm tick climbs). */
const CHAIN_WINDOW = 1.4;

const tA = v3(), tB = v3(), tC = v3();
const _dir = new THREE.Vector3();

/** How far below the rig's own framing the first-person arms are drawn while fighting, metres in camera space. */
const FP_DROP = -0.045;
/** The same at ease: with nothing to do for a few seconds the hands sink and leave the view to the island. */
const FP_REST = -0.26;
const FP_EASE_AFTER = 5;

export class CombatView implements Stage, BodyAnchors {
  readonly sim: Sim;
  readonly vfx: Vfx;
  readonly audio: AudioEngine;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly fx: CombatFx;
  fp: FirstPersonRig | null = null;
  viewId = -1;
  viewTeam = 0;
  quality: Quality;
  wall = 0;

  private readonly renderer: GameRenderer;
  private readonly fpCam: FpCamera;
  private readonly hud: CombatHud | undefined;
  private readonly views = new Map<number, FighterView>();
  private readonly list: FighterView[] = [];
  private readonly entities: EntityViews;
  private readonly guardScreen: GuardScreen;
  private readonly fpState: FpState = createFpState();
  private fpBusyAt = -1e9;
  /** Photo mode: the first-person hands, and whatever they hold, are not drawn. */
  hideHands = false;
  private fpDef: FighterDef | null = null;
  private fpSlowUntil = 0;
  private lastYaw = 0;
  private lastPitch = 0;
  private readonly offs: (() => void)[] = [];
  private readonly highlights = new Map<number, number>();
  /** Objects skins asked to have drawn with the first-person arms, and the hand each is held in. */
  private readonly held: THREE.Object3D[] = [];
  private readonly heldSide: (-1 | 1)[] = [];
  private readonly screen: Required<ScreenFx> = { damage: 0, lowHealth: 0, blind: 0, frozen: 0, burning: 0, hush: 0 };
  private chain = 0;
  private chainAt = -100;
  private ownShake = false;
  private readonly forward: Vec3 = v3(0, 0, -1);
  private disposed = false;

  constructor(opts: CombatViewOptions) {
    installDefaultSkins();
    installChemSkins();
    this.renderer = opts.renderer;
    this.sim = opts.sim;
    this.vfx = opts.vfx;
    this.audio = opts.audio;
    this.fpCam = opts.camera;
    this.quality = opts.quality;
    this.hud = opts.hud;
    this.scene = opts.renderer.scene;
    this.camera = opts.renderer.camera;
    this.fx = new CombatFx(opts.vfx, opts.audio, opts.sim, this.scene, this.camera, opts.quality, opts.camera, opts.ground, this);
    this.entities = new EntityViews(this);
    this.guardScreen = new GuardScreen(opts.renderer.fpCamera);
    if (!this.vfx.onShake) {
      this.vfx.onShake = (strength, pos) => this.fx.shake(strength, pos);
      this.ownShake = true;
    }
    runSkinStarts(this.fx);

    const ev = this.sim.events;
    this.offs.push(
      ev.on('fighterAdd', (f) => this.addFighter(f)),
      ev.on('fighterRemove', (f) => this.removeFighter(f)),
      ev.on('entitySpawn', (e) => this.entities.spawn(e)),
      ev.on('entityRemove', (e) => this.entities.remove(e.e, e.reason, e.pos, e.normal, e.surface)),
      ev.on('projectileBounce', (e) => this.entities.bounce(e.p, e.pos, e.normal)),
      ev.on('action', (e) => this.onAction(e)),
      ev.on('hit', (r) => this.onHit(r)),
      ev.on('hitSent', (e) => this.onHitSent(e)),
      ev.on('constructHit', (e) => this.onConstructHit(e)),
      ev.on('heal', (e) => this.onHeal(e)),
      ev.on('guard', (e) => this.onGuard(e)),
      ev.on('ko', (e) => this.onKo(e)),
      ev.on('respawn', (e) => this.onRespawn(e)),
      ev.on('cue', (cue) => {
        this.fx.time = this.sim.time;
        try { cueSkin(cue.name)(this.fx, cue); } catch (err) { console.error(`[combat] cue "${cue.name}" failed`, err); }
      }),
      ev.on('body', (e) => {
        const v = this.views.get(e.f.id);
        if (v) bodyEvent(this, v, e.what, e.power, e.surface);
      }),
      ev.on('ultReady', (e) => this.onUltReady(e.f)),
    );
    // whatever is already in the sim
    for (const f of this.sim.fighters.values()) this.addFighter(f);
    for (const e of this.sim.entities.values()) this.entities.spawn(e);
  }

  // ===========================================================================
  // Public API
  // ===========================================================================

  /** The fighter the camera looks through. -1 (or an unknown id): free camera, everyone visible. */
  setView(fighterId: number): void {
    const f = fighterId >= 0 ? this.sim.fighters.get(fighterId) : undefined;
    const id = f ? fighterId : -1;
    if (id === this.viewId && (id < 0 || this.fp)) return;
    this.dropFp();
    this.viewId = id;
    this.fx.viewId = id;
    this.chain = 0;
    if (!f) return;
    this.viewTeam = f.team;
    this.fp = new FirstPersonRig(f.def, { material: avatarMaterial });
    this.fpDef = f.def;
    // sit the arms a little lower than the rig's own framing: the middle of the screen belongs to the fight
    this.fp.offsetY = FP_REST;
    this.renderer.fpCamera.add(this.fp.group);
    this.lastYaw = f.body.yaw;
    this.lastPitch = f.body.pitch;
  }

  /** First-person arms of the viewed fighter (null in free view). */
  // (declared above as a field: `fp`)

  avatar(id: number): FighterView['avatar'] | undefined {
    return this.views.get(id)?.avatar;
  }

  /** Outline a fighter (target lock, objective carrier…). `null` removes it. */
  setHighlight(id: number, color: number | null): void {
    if (color === null) this.highlights.delete(id); else this.highlights.set(id, color);
    this.views.get(id)?.setHighlight(color);
  }

  /** Play emote 0–5 on a fighter's avatar. */
  emote(fighterId: number, index: number): void {
    this.views.get(fighterId)?.avatar.emote(index);
  }

  /** Player's screen-shake setting, 0–1 (applies to shakes this view asks for). */
  setShakeScale(scale: number): void {
    this.fx.shakeScale = scale;
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.fx.quality = q;
    for (let i = 0; i < this.list.length; i++) this.list[i].looks.setQuality(q);
  }

  /** Call every frame after sim.step / updateRemotes and after the camera was placed, before vfx.update and rendering. */
  update(dt: number): void {
    if (this.disposed) return;
    const sim = this.sim, fx = this.fx;
    this.wall += dt;
    fx.time = sim.time;
    const cam = this.camera;
    cam.updateWorldMatrix(true, false);
    const ce = cam.matrixWorld.elements;
    setEye(ce[12], ce[13], ce[14]);
    // the renderer moves the first-person camera to the world camera when it draws; the arms, what they hold and
    // their cloth are worked out before that, so bring it up to date now
    const fc = this.renderer.fpCamera;
    fc.position.setFromMatrixPosition(cam.matrixWorld);
    fc.quaternion.setFromRotationMatrix(cam.matrixWorld);
    fc.updateWorldMatrix(false, false);

    const me = this.viewId >= 0 ? sim.fighters.get(this.viewId) : undefined;
    if (this.viewId >= 0 && !me) this.setView(-1);
    if (me) {
      this.viewTeam = me.team;
      this.updateFp(dt, me);
    }

    const list = this.list;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (v.def !== v.f.def) v.rebuild();
      v.update(dt);
      bodyMotion(this, v, dt);
    }
    this.entities.update(dt);
    this.updateScreen(dt, me);

    cam.getWorldDirection(_dir);
    this.audio.setListener(cam.position, setV(this.forward, _dir.x, _dir.y, _dir.z));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.entities.clear();
    for (let i = 0; i < this.list.length; i++) this.list[i].dispose();
    this.list.length = 0;
    this.views.clear();
    this.dropFp();
    this.guardScreen.dispose();
    if (this.ownShake) this.vfx.onShake = null;
    disposeDefaultSkins(this.vfx);
    disposeStonework();
  }

  // ===========================================================================
  // BodyAnchors (used by the FxCtx handed to skins)
  // ===========================================================================

  hand(id: number, side: -1 | 1, out: Vec3): Vec3 {
    const v = this.views.get(id);
    return v ? v.anchor(side < 0 ? HAND_L : HAND_R, out) : this.fallbackPoint(id, 0.62, out);
  }
  chest(id: number, out: Vec3): Vec3 {
    const v = this.views.get(id);
    return v ? v.anchor(CHEST, out) : this.fallbackPoint(id, 0.62, out);
  }
  feet(id: number, out: Vec3): Vec3 {
    const v = this.views.get(id);
    return v ? v.anchor(FEET, out) : this.fallbackPoint(id, 0, out);
  }
  armsStop(seconds: number): void { this.fp?.freezeFor(seconds); }
  armsKick(pitch: number, roll: number): void { this.fp?.kick(pitch, roll); }

  fpHold(id: number, side: -1 | 1, object: THREE.Object3D): boolean {
    if (id !== this.viewId || !this.fp) return false;
    this.renderer.fpCamera.add(object);
    this.fp.handPosition(side, object.position);
    this.held.push(object);
    this.heldSide.push(side);
    return true;
  }

  fpRelease(object: THREE.Object3D): void {
    const i = this.held.indexOf(object);
    if (i < 0) return;
    this.held.splice(i, 1);
    this.heldSide.splice(i, 1);
    object.removeFromParent();
  }

  private fallbackPoint(id: number, up: number, out: Vec3): Vec3 {
    const f = this.sim.fighters.get(id);
    return f ? setV(out, f.body.pos.x, f.body.pos.y + f.body.height * up, f.body.pos.z) : setV(out, 0, 0, 0);
  }

  // ===========================================================================
  // Fighters
  // ===========================================================================

  private addFighter(f: Fighter): void {
    const old = this.views.get(f.id);
    if (old) this.dropView(old);
    const v = new FighterView(f, this);
    this.views.set(f.id, v);
    this.list.push(v);
    const hl = this.highlights.get(f.id);
    if (hl !== undefined) v.setHighlight(hl);
  }

  private removeFighter(f: Fighter): void {
    const v = this.views.get(f.id);
    if (v) this.dropView(v);
    if (f.id === this.viewId) this.dropFp();
  }

  private dropView(v: FighterView): void {
    this.views.delete(v.f.id);
    const i = this.list.indexOf(v);
    if (i >= 0) this.list.splice(i, 1);
    v.dispose();
  }

  private dropFp(): void {
    for (let i = 0; i < this.held.length; i++) this.held[i].removeFromParent();
    this.held.length = 0;
    this.heldSide.length = 0;
    if (!this.fp) return;
    this.fp.dispose();
    this.fp = null;
    this.fpDef = null;
  }

  private updateFp(dt: number, f: Fighter): void {
    const fp = this.fp;
    if (!fp) return;
    if (this.fpDef !== f.def) {
      fp.setFighter(f.def);
      this.fpDef = f.def;
    }
    const b = f.body, s = this.fpState;
    const vdt = this.wall < this.fpSlowUntil ? dt * 0.35 : dt;
    s.speed = Math.hypot(b.vel.x, b.vel.z);
    s.grounded = b.grounded;
    s.velocity = b.vel;
    s.lookDX = wrapAngle(b.yaw - this.lastYaw);
    s.lookDY = b.pitch - this.lastPitch;
    this.lastYaw = b.yaw;
    this.lastPitch = b.pitch;
    s.sliding = b.sliding;
    s.swimming = b.swimming;
    s.guarding = f.guarding;
    s.breath = f.breath / TUNING.breathMax;
    const act = f.action;
    s.charge = act ? act.charge : 0;
    s.stacks = f.vars.stacks ?? 0;
    s.alive = f.alive;
    fp.setVisible(!this.hideHands && b.mode !== MoveMode.Burrow);
    fp.update(vdt, s);
    // hands up while there is something to do with them, down when there is not
    if (act || f.guarding || this.screen.damage > 0.05 || !f.alive) this.fpBusyAt = this.wall;
    const drop = this.wall - this.fpBusyAt < FP_EASE_AFTER ? FP_DROP : FP_REST;
    // quick up, slow down (the rig applies the offset on its next update)
    fp.offsetY += (drop - fp.offsetY) * (1 - Math.exp(-dt * (drop > fp.offsetY ? 16 : 3)));
    const visible = !this.hideHands && b.mode !== MoveMode.Burrow && f.alive;
    for (let i = 0; i < this.held.length; i++) {
      fp.handPosition(this.heldSide[i], this.held[i].position);
      this.held[i].visible = visible;
    }
    this.guardScreen.update(dt, f.guarding && f.alive, SIGNAL[f.def.element]);
  }

  private updateScreen(dt: number, me: Fighter | undefined): void {
    const s = this.screen;
    s.damage = Math.max(0, s.damage - dt * 1.7);
    let low = 0, blind = 0, frozen = 0, burning = 0, hush = 0;
    if (me) {
      const now = this.sim.time, st = me.statuses;
      if (me.alive) {
        const edge = me.maxHp * 0.3;
        low = me.hp < edge ? 1 - me.hp / edge : 0;
        if (st[Status.Blinded].until > now) blind = 0.9;
        frozen = st[Status.Frozen].until > now ? 1 : st[Status.Chilled].until > now ? 0.4 : 0;
        if (st[Status.Burning].until > now) burning = 0.8;
        if (st[Status.Hushed].until > now) hush = 1;
      }
    } else {
      this.guardScreen.update(dt, false, 0xffffff);
    }
    const k = Math.min(1, dt * 7);
    s.lowHealth += (low - s.lowHealth) * k;
    s.blind += (blind - s.blind) * k;
    s.frozen += (frozen - s.frozen) * k;
    s.burning += (burning - s.burning) * k;
    s.hush += (hush - s.hush) * k;
    this.hud?.screenFx(s);
  }

  // ===========================================================================
  // Events
  // ===========================================================================

  private onAction(e: SimEvents['action']): void {
    const v = this.views.get(e.f.id);
    if (!v) return;
    const step = e.ability.steps[e.step];
    const mine = e.f.id === this.viewId;
    let phase: 'windup' | 'release' | 'cancel';
    let dur = 0.3;
    if (e.phase === 'windup') { phase = 'windup'; dur = step ? step.windup : 0.2; }
    else if (e.phase === 'release') { phase = 'release'; dur = e.ability.sustain ? e.ability.sustain.duration : step ? step.recover : 0.3; }
    else phase = 'cancel';
    v.avatar.playAction(e.pose, phase, dur, e.charge);
    if (mine) this.fp?.playAction(e.pose, phase, dur, e.charge);
    this.fx.time = this.sim.time;
    try {
      v.setAction(actionSkin(e.ability.id, e.f.def.element)(this.fx, e), e.ability);
    } catch (err) {
      console.error(`[combat] action skin for "${e.ability.id}" failed`, err);
      v.endAction();
    }
  }

  private onHitSent(e: SimEvents['hitSent']): void {
    if (e.attacker.id !== this.viewId) return;
    this.hud?.hitMarker('soft');
    sfx(this.audio, 'hit.tick', null, 0.22, 1.7);
    puff(this.vfx, 'hitSparks', e.point, 0.6, 0xffffff, 0.5);
  }

  private onHit(r: HitResult): void {
    const victim = this.views.get(r.victim);
    if (!victim) return;
    const vfx = this.vfx, audio = this.audio, hud = this.hud, fx = this.fx;
    fx.time = this.sim.time;
    const attacker = r.attacker >= 0 ? this.views.get(r.attacker) : undefined;
    const fl = r.flags;
    const viewing = this.viewId >= 0;
    const iAttack = viewing && r.attacker === this.viewId;
    const iVictim = viewing && r.victim === this.viewId;
    const free = !viewing;
    const point = r.point, dir = r.dir;
    const dl = Math.hypot(dir.x, dir.y, dir.z);
    const back = dl > 1e-4 ? setV(tA, -dir.x / dl, -dir.y / dl, -dir.z / dl) : setV(tA, 0, 1, 0);

    if (fl & (HitFlag.Dodged | HitFlag.Immune)) {
      puff(vfx, 'airPuff', point, 0.7, undefined, 0.6);
      if (iAttack || free) hud?.damageNumber(point, 0, 'blocked', fl & HitFlag.Dodged ? 'DODGE' : 'IMMUNE');
      return;
    }
    if (fl & HitFlag.Turned) {
      // the flourish itself is drawn from the guard event
      if (iAttack) hud?.hitMarker('turned');
      if (iAttack || free) hud?.damageNumber(point, 0, 'blocked', 'TURNED');
      return;
    }

    const world = (fl & HitFlag.World) !== 0;
    const blocked = (fl & HitFlag.Blocked) !== 0;
    const shielded = (fl & HitFlag.Shielded) !== 0 && r.damage <= 0;
    const killed = (fl & HitFlag.Killed) !== 0;
    const heavy = r.weight !== 'light';
    const el = r.element;

    // 1. the blow lands: element impact at the hit point, scaled by weight
    // (a light blow whose ability draws its own impact keeps only a small shared one, so a jab does not
    // land looking like every other jab)
    const skin = hitSkin(r.ability);
    const size = weightScale(r.weight) * (blocked || shielded ? 0.5 : 1) * (world ? 0.45 : 1) * (killed ? 1.25 : 1)
      * (skin && !heavy && !killed ? 0.55 : 1);
    vfx.impact(vfxElement(el), point, back, fitToEye(point, size, 0.35, 0.08));
    if (skin) {
      try { skin(fx, r); } catch (err) { console.error(`[combat] hit skin for "${r.ability}" failed`, err); }
    }

    // 2. sound in three layers: a transient, the element's body, a sub drop on heavies
    const involved = iAttack || iVictim;
    sfx(audio, impactSound(el, r.weight), point, (blocked ? 0.5 : 0.9) * (world ? 0.5 : 1));
    if (iAttack) {
      // the confirm tick climbs two semitones per hit of a chain
      this.chain = this.wall - this.chainAt < CHAIN_WINDOW ? Math.min(this.chain + 1, 9) : 0;
      this.chainAt = this.wall;
      sfx(audio, 'hit.tick', null, 0.8, Math.pow(2, (this.chain * 2) / 12));
    }
    if (!world && !blocked) {
      if (iVictim) sfx(audio, heavy ? 'hurt.heavy' : 'hurt.light', null, 0.9);
      else sfx(audio, heavy ? 'hurt.heavy' : 'hurt.light', point, iAttack ? 0.45 : 0.7, 1 / Math.sqrt(victim.state.scale));
    }
    if (killed) sfx(audio, 'hit.kill', involved ? null : point, involved ? 1 : 0.7);
    else if (heavy && !world) sfx(audio, 'hit.heavy', involved ? null : point, involved ? 0.9 : 0.6);

    // 3. bodies: the victim flinches and holds for the hit-stop; so do the attacker's arms on a direct blow
    const stop = (killed ? STOP_KILL : heavy ? STOP_HEAVY : STOP_LIGHT) * (blocked ? 0.6 : 1);
    if (!world) {
      victim.avatar.hitReact(dir.x, dir.z, blocked ? 'light' : r.weight);
      victim.avatar.freezeFor(stop);
      if (blocked) victim.guard.hit(heavy ? 1 : 0.6);
      if (iAttack && r.entity === undefined) this.fp?.freezeFor(stop);
    }
    if (killed) {
      // the final blow: both fighters' visuals drag for a moment
      const until = this.wall + FINAL_RATE_TIME;
      victim.slowUntil = until;
      if (attacker) attacker.slowUntil = until;
      if (involved) this.fpSlowUntil = until;
    }

    // 4. the attacker's reward
    if (iAttack) {
      hud?.hitMarker(killed ? 'kill' : blocked || shielded ? 'blocked' : heavy ? 'heavy' : 'hit');
      if (!world) this.fpCam.punchFov(heavy ? 5 : 2);
    }
    const label = r.reaction ? r.reaction.toUpperCase() : fl & HitFlag.GuardBroken ? 'GUARD BREAK' : undefined;
    if (iAttack || free || (iVictim && label !== undefined)) {
      const kind = blocked || shielded ? 'blocked' : r.reaction ? 'reaction' : heavy ? 'heavy' : 'normal';
      if (r.damage > 0 || label !== undefined || blocked || shielded) hud?.damageNumber(point, r.damage, kind, label);
    }

    // 5. the victim's pain: roll toward the blow, a jolt, where it came from
    if (iVictim && !world) {
      const yaw = victim.f.body.yaw;
      const fwdX = -Math.sin(yaw), fwdZ = -Math.cos(yaw);
      const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
      const side = back.x * rightX + back.z * rightZ;     // where it came from: + is from the right
      const ahead = back.x * fwdX + back.z * fwdZ;
      const power = Math.min(1, 0.35 + r.damage / 45);
      if (!blocked) {
        fx.roll((heavy ? 3 : 2) * (side > 0.05 ? -1 : side < -0.05 ? 1 : Math.random() < 0.5 ? -1 : 1));
        fx.shake(heavy ? 0.55 : 0.28);
        this.screen.damage = Math.max(this.screen.damage, power);
      } else {
        fx.shake(0.15);
      }
      hud?.damageFrom(Math.atan2(side, ahead), blocked ? power * 0.5 : power);
    } else if (iVictim && r.damage > 0) {
      this.screen.damage = Math.max(this.screen.damage, Math.min(0.5, 0.15 + r.damage / 60));
    }
  }

  private onConstructHit(e: SimEvents['constructHit']): void {
    this.entities.constructHit(e.c, e.damage, e.pos);
    if (e.by === this.viewId && this.viewId >= 0) {
      this.hud?.hitMarker('blocked');
      this.hud?.damageNumber(e.pos, e.damage, 'blocked');
      sfx(this.audio, 'hit.tick', null, 0.45, 0.8);
    } else if (this.viewId < 0) {
      this.hud?.damageNumber(e.pos, e.damage, 'blocked');
    }
  }

  private onHeal(e: SimEvents['heal']): void {
    const v = this.views.get(e.f.id);
    if (!v || e.amount <= 0) return;
    const at = v.anchor(CHEST, tA);
    if (e.amount >= 2) puff(this.vfx, 'healMotes', at, 1, undefined, Math.min(2.5, 0.5 + e.amount * 0.05));
    if (e.amount >= 1 && (this.viewId < 0 || e.f.id === this.viewId || e.by === this.viewId)) {
      this.hud?.damageNumber(setV(tB, at.x, at.y + 0.4, at.z), e.amount, 'heal');
    }
  }

  private onGuard(e: SimEvents['guard']): void {
    const v = this.views.get(e.f.id);
    if (!v) return;
    const mine = v.firstPerson;
    const color = SIGNAL[e.f.def.element];
    this.fx.time = this.sim.time;
    switch (e.what) {
      case 'up':
        sfx(this.audio, 'guard.up', mine ? null : e.pos, mine ? 0.5 : 0.7);
        break;
      case 'block':
        blockBurst(this.fx, e.pos, v.aim, color, mine);
        if (mine) { this.guardScreen.flash(0.8); this.fp?.kick(-0.05, 0); }
        else v.guard.hit(0.8);
        break;
      case 'turn':
        turnBurst(this.fx, e.pos, v.aim, color, mine);
        if (mine) {
          this.guardScreen.flash(1.4);
          this.fpCam.punchFov(3);
          this.hud?.hitMarker('turned');
        } else {
          v.guard.hit(1.5);
        }
        break;
      case 'break':
        breakBurst(this.fx, e.pos, v.aim, color, mine);
        if (mine) {
          this.guardScreen.shatter();
          this.fx.roll(Math.random() < 0.5 ? -3 : 3);
          this.screen.damage = Math.max(this.screen.damage, 0.6);
        }
        v.guard.hide();
        break;
      case 'whiff':
        sfx(this.audio, 'turn.whiff', mine ? null : e.pos, mine ? 0.6 : 0.5);
        break;
      default:
        break;
    }
  }

  private onKo(e: SimEvents['ko']): void {
    const v = this.views.get(e.victim.id);
    const killerId = e.killer ? e.killer.id : -1;
    this.hud?.killFeed(killerId, e.victim.id, e.ability);
    if (!v) return;
    const vfx = this.vfx;
    const b = e.victim.body;
    let dx = 0, dz = 0;
    if (e.killer && e.killer !== e.victim) { dx = b.pos.x - e.killer.body.pos.x; dz = b.pos.z - e.killer.body.pos.z; }
    v.avatar.ko(dx, dz);
    v.endAction();
    v.guard.hide();
    const mine = v.firstPerson;
    const k = v.state.scale;
    const el = e.victim.def.element;
    const at = setV(tA, b.pos.x, b.pos.y + v.tall * 0.55, b.pos.z);
    // a body that comes apart its own way is gone at once; its skin draws what is left
    const ownFall = hasOwnFall(e.victim.def.id);
    if (ownFall && !mine) v.avatar.setVisible(false);
    // the burst: their element leaves them
    const tint = e.victim.def.colors[0];
    if (!mine && !ownFall) {
      flashAt(vfx, at, 2.4 * k, 0xffffff, 0.14, true);
      ring(vfx, at, 3.2 * k, tint, 0.5, 2.6, 0, UP);
      ring(vfx, at, 1.9 * k, 0xffffff, 0.32, 3, 0, UP, 0);
      vfx.impact(vfxElement(el), at, UP, 1.8 * k);
      puff(vfx, 'glowMotes', at, 1.6 * k, tint, 3, UP, setV(tB, 0, 2.2, 0));
      puff(vfx, 'flashStar', at, 1.4 * k, 0xffffff, 1);
    }
    sfx(this.audio, 'death', mine ? null : at, 1);
    if (e.cause !== 'hit' && killerId === this.viewId && this.viewId >= 0) sfx(this.audio, 'hit.kill', null, 1);
    if (mine) {
      this.screen.damage = 1;
      this.fx.shake(0.7);
    } else {
      this.fx.shake(0.3, at);
    }
    const until = this.wall + FINAL_RATE_TIME;
    v.slowUntil = Math.max(v.slowUntil, until);
  }

  private onRespawn(e: SimEvents['respawn']): void {
    const v = this.views.get(e.f.id);
    if (!v) return;
    v.avatar.respawn();
    if (hasOwnFall(e.f.def.id)) v.avatar.setVisible(!v.firstPerson);
    const vfx = this.vfx, b = e.f.body;
    const mine = e.f.id === this.viewId;
    const k = v.state.scale;
    const tint = e.f.def.colors[0];
    const feet = setV(tA, b.pos.x, b.pos.y + 0.08, b.pos.z);
    // the shimmer: a column of light that climbs and thins, rings lifting off the ground
    if (!mine) {
      vfx.meshEffect({
        geometry: vfx.geo.cylinder, material: { color: tint, intensity: 1.7, alpha: 0.7, tile: [3, 1], scroll: [0, -1.6], softness: 0.4, fadeUV: [0, 0, 0.05, 0.6], side: 'double' },
        position: feet, direction: UP, shape: v3(0.62 * k, 0.62 * k, 2.6 * k), scale: [0.5, 1.05, 'outCubic'], erode: [-0.3, 1, 'inQuad'], life: 0.9,
      });
    }
    ring(vfx, feet, 1.7 * k, tint, 0.6, 2.2, 0, UP, 0);
    ring(vfx, setV(tB, feet.x, feet.y + 0.9 * k, feet.z), 1.1 * k, 0xffffff, 0.5, 2, 0, UP, 0);
    puff(vfx, 'glints', setV(tB, feet.x, feet.y + 0.9 * k, feet.z), 1.4 * k, tint, 2.5, UP, setV(tC, 0, 1.6, 0));
    puff(vfx, 'glowMotes', setV(tB, feet.x, feet.y + 0.5 * k, feet.z), 1.2 * k, PALETTE[e.f.def.element].core, 2, UP, setV(tC, 0, 2.4, 0));
    sfx(this.audio, 'respawn', mine ? null : feet, mine ? 0.8 : 0.9);
    if (mine) {
      this.fpCam.punchFov(4);
      this.screen.damage = 0;
    }
  }

  private onUltReady(f: Fighter): void {
    const v = this.views.get(f.id);
    if (!v || v.firstPerson) return;
    const at = v.anchor(CHEST, tA);
    const c = SIGNAL[f.def.element];
    ring(this.vfx, at, 1.6 * v.state.scale, c, 0.5, 2.4, 0, UP, 0);
    puff(this.vfx, 'chargeMotes', at, 1.2, c, 2);
    sfx(this.audio, 'ult.ready', at, 0.5);
  }
}
