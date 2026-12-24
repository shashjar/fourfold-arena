// Third-person fighter: rigid segments on the rig, animated procedurally from
// the fighter's movement state plus one-shot events (actions, hits, KO, emotes).

import * as THREE from 'three';
import { Status, type PoseId } from '../../sim/types';
import { MoveMode } from '../../sim/physics/api';
import { CLIPS, type Clip } from './actions';
import { Cloth, type ClothColliders } from './cloth';
import { addOutlineNormals } from './geo';
import { PALM_CENTER, bakedHandIndex } from './hands';
import { airPose, flyPose, gaitDuty, gaitPose, gaitTravel, glidePose, koPose, risePose, slidePose, surfPose, swimPose } from './locomotion';
import { acquireLook, releaseLook, type LookAssets } from './looks';
import { BODY_OPTS, CLOTH_OPTS, applyTint, defaultMaterialFactory, glowOpts, outlineMaterial, sharedMaterial } from './materials';
import { A, ARM_N, C, L, LEG_N, clamp, clamp01, copyPose, easeOut, easeOutBack, hashNoise, lerpPose, lerpPoseParts, lerpPoseSplit, mirrorPose, newPose, smooth, sstep, wobble, wrapAngle } from './pose';
import { Rig, SEGMENTS } from './rig';
import { EMOTE_COUNT, EMOTE_DURATION, emote as emotePose, guard as guardPose, stance, stanceInfo, type StanceInfo } from './stances';
import type { ActionPhaseName, AvatarDef, AvatarState, HitWeightName, MaterialFactory } from './types';

const TAU = Math.PI * 2;
const ICE_TINT = 0x9fdcf2;
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Vector3();

const ACT_NONE = 0, ACT_WINDUP = 1, ACT_RELEASE = 2, ACT_FADE = 3;
const KO_NONE = 0, KO_DOWN = 1;
const KO_TIME = 0.75, RISE_TIME = 0.75, FADE_TIME = 0.15;

export interface AvatarOptions {
  material?: MaterialFactory;
}

export class Avatar {
  /** Root of the avatar: origin at the feet. `update` places it; parent it anywhere. */
  readonly group: THREE.Group;

  private readonly rig = new Rig();
  private readonly factory: MaterialFactory;
  private assets!: LookAssets;
  private key = 'fallback';
  private info: StanceInfo = stanceInfo('fallback');
  private rigid = false;

  private meshes: THREE.Mesh[] = [];
  private handMesh: (THREE.Mesh | null)[] = [null, null];
  private handIx = [-1, -1];
  private glowMeshes: THREE.Mesh[] = [];
  private cloth: Cloth | null = null;
  private colliders: ClothColliders;
  private outlines: THREE.Mesh[] = [];
  private outlineHand: (THREE.Mesh | null)[] = [null, null];
  private outlineColor: number | null = null;

  private ownBody: THREE.Material | null = null;
  private ownCloth: THREE.Material | null = null;
  private tintColor: number | null = null;
  private tintAmount = 0;
  private appliedTint = -1;
  private appliedAmount = 0;
  private frozen = false;
  private userVisible = true;

  // Clocks and movement.
  private t = 0;
  private wall = 0;
  private posed = false;
  private bodyYaw = 0;
  private yawInit = false;
  private yawRate = 0;
  private phase = 0;
  private dirF = 1;
  private dirR = 0;
  private speedN = 0;
  private run = 0;
  private wMove = 0;
  private wAir = 0;
  private wCrouch = 0;
  private wSlide = 0;
  private wSwim = 0;
  private wGlide = 0;
  private wSurf = 0;
  private wDash = 0;
  private wFly = 0;
  private wGuard = 0;
  private swimK = 0;
  private flyK = 0;
  private bank = 0;
  private leanF = 0;
  private leanR = 0;
  private pvF = 0;
  private pvR = 0;
  private land = 0;
  private wasGrounded = true;
  private lastVy = 0;
  private scale = 1;

  // Action layer.
  private clip: Clip | null = null;
  private actState = ACT_NONE;
  private actT = 0;
  private actDur = 0.3;
  private actW = 0;
  private charge = 0;

  // Reactions.
  private fp = 0;
  private fr = 0;
  private fy = 0;
  private vfp = 0;
  private vfr = 0;
  private vfy = 0;
  private flinch = 0;
  private hitStop = 0;
  private koState = KO_NONE;
  private lastAlive = true;
  private koT = 0;
  private koBack = true;
  private koTwist = 0;
  private koYaw0 = 0;
  private koYawD = 0;
  private riseT = 0;
  private emoteIx = -1;
  private emoteT = 0;
  private emoteW = 0;
  private emoteOn = false;

  private readonly pBase = newPose();
  private readonly pTmp = newPose();
  private readonly pAct = newPose();
  private readonly pShown = newPose();
  private readonly pFrom = newPose();
  private readonly pKo = newPose();

  constructor(def: AvatarDef, opts: AvatarOptions = {}) {
    this.factory = opts.material ?? defaultMaterialFactory;
    this.group = this.rig.root;
    const r = this.rig;
    this.colliders = { hip: [r.thigh[0], r.thigh[1]], knee: [r.shin[0], r.shin[1]], ankle: [r.foot[0], r.foot[1]], pelvis: r.pelvis, neck: r.neck, legRadius: 0.08, torsoRadius: 0.16 };
    this.setFighter(def);
  }

  /** Swaps the fighter this avatar shows (look, proportions, stance). */
  setFighter(def: AvatarDef): void {
    const old = this.assets as LookAssets | undefined;
    const next = acquireLook(def);
    this.clearMeshes();
    if (old) releaseLook(old);
    this.assets = next;
    this.key = next.key;
    this.rigid = next.rigid;
    this.info = stanceInfo(next.key);
    const d = next.dims;
    this.rig.setDims(d);
    this.colliders.legRadius = d.legR * 1.15;
    this.colliders.torsoRadius = Math.max(d.chestW, d.chestD) * 0.92;

    const body = this.bodyMaterial();
    for (let i = 0; i < SEGMENTS.length; i++) {
      const name = SEGMENTS[i];
      const isHand = name === 'handL' || name === 'handR';
      if (isHand && this.rigid) continue;
      const geo = isHand ? next.handGeos[name === 'handL' ? 0 : 1][0] : next.geos[name];
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, body);
      mesh.matrixAutoUpdate = false;
      this.rig.joints[name].add(mesh);
      this.meshes.push(mesh);
      if (isHand) this.handMesh[name === 'handL' ? 0 : 1] = mesh;
    }
    this.handIx[0] = this.handIx[1] = 0;
    for (let i = 0; i < next.glows.length; i++) {
      const g = next.glows[i];
      const mesh = new THREE.Mesh(g.geo, sharedMaterial(this.factory, glowOpts(g.color, g.intensity)));
      mesh.matrixAutoUpdate = false;
      this.rig.joints[g.joint].add(mesh);
      this.glowMeshes.push(mesh);
    }
    if (next.strips.length > 0) {
      this.cloth = new Cloth(next.strips, this.rig.joints, this.clothMaterial());
      this.group.add(this.cloth.mesh);
    }
    if (this.outlineColor !== null) this.buildOutline(this.outlineColor);

    // A valid pose before the first update.
    this.clip = null;
    this.actState = ACT_NONE;
    this.emoteIx = -1;
    this.emoteW = 0;
    stance(this.key, this.pBase, 0);
    copyPose(this.pShown, this.pBase);
    this.rig.apply(this.pBase);
    this.syncHands(this.pBase);
    this.group.updateMatrix();
    this.group.updateWorldMatrix(true, true);
    this.cloth?.reset();
    this.posed = false;
  }

  /** Draw calls this avatar costs (without the optional outline). */
  get drawCalls(): number {
    return this.meshes.length + this.glowMeshes.length + (this.cloth ? 1 : 0);
  }

  /** Triangles this avatar draws (without the optional outline). */
  get triangles(): number {
    return this.assets.triangles;
  }

  /** Height in metres at scale 1 (the fighter's own scale included). */
  get height(): number {
    return this.assets.dims.height;
  }

  // ---- per-frame --------------------------------------------------------------

  update(dt: number, s: AvatarState): void {
    dt = dt > 0.1 ? 0.1 : dt > 0 ? dt : 0;
    this.wall += dt;
    const d = this.assets.dims;
    const sc = s.scale > 0 ? s.scale : 1;
    this.scale = sc;

    // `alive` edges drive KO and respawn; an explicit ko()/respawn() call is never overridden by the level.
    if (s.alive !== this.lastAlive) {
      this.lastAlive = s.alive;
      if (!s.alive) this.ko(0, 0);
      else if (this.koState !== KO_NONE) this.respawn();
    }

    const frozen = (s.status & (1 << Status.Frozen)) !== 0;
    if (frozen !== this.frozen) {
      this.frozen = frozen;
      this.refreshTint();
    }
    let adt = dt;
    if (this.hitStop > 0) {
      this.hitStop -= dt;
      adt = 0;
    }
    if (frozen && this.koState === KO_NONE) adt = 0;
    this.t += adt;

    const hidden = s.mode === MoveMode.Burrow;
    this.group.visible = this.userVisible && !hidden;

    if (!this.yawInit) {
      this.bodyYaw = s.yaw;
      this.yawInit = true;
    }
    if (adt > 0 || !this.posed) {
      if (this.rigid) this.poseRigid(adt);
      else this.pose(adt, s, d.legLen * sc);
      this.posed = true;
    }

    const g = this.group;
    g.position.set(s.position.x, s.position.y, s.position.z);
    g.quaternion.setFromAxisAngle(Y_AXIS, this.bodyYaw);
    g.scale.setScalar(sc);
    g.updateMatrix();
    g.updateWorldMatrix(true, true);

    if (this.cloth && g.visible) {
      this.rig.worldPoint(this.rig.chest, 0, 0, 0, _c);
      this.cloth.update(this.hitStop > 0 ? 0 : frozen && this.koState === KO_NONE ? 0 : dt, this.rigid ? null : this.colliders, sc, _c);
    }
  }

  private pose(adt: number, s: AvatarState, legM: number): void {
    const P = this.pBase, T = this.pTmp;
    const key = this.key;
    const vx = s.velocity.x, vy = s.velocity.y, vz = s.velocity.z;
    const speed = Math.hypot(vx, vz);
    const down = this.koState !== KO_NONE;
    const mode = s.mode;
    const rooted = (s.status & (1 << Status.Rooted)) !== 0;
    const shocked = (s.status & (1 << Status.Shocked)) !== 0;

    // Body yaw follows the look direction: quickly on the move, lazily at rest.
    if (!down) {
      const dy = wrapAngle(s.yaw - this.bodyYaw);
      let step = dy * (1 - Math.exp(-(speed > 0.6 ? 16 : 7) * adt));
      const rest = dy - step;
      if (rest > 1.05) step += rest - 1.05;
      else if (rest < -1.05) step += rest + 1.05;
      this.bodyYaw = wrapAngle(this.bodyYaw + step);
      this.yawRate = adt > 0 ? step / adt : 0;
    } else {
      this.yawRate = 0;
    }

    // Velocity in body space.
    const sy = Math.sin(this.bodyYaw), cy = Math.cos(this.bodyYaw);
    const vF = -vx * sy - vz * cy;
    const vR = vx * cy - vz * sy;
    if (speed > 0.15) {
      this.dirF = vF / speed;
      this.dirR = vR / speed;
    }
    // Lean into acceleration.
    if (adt > 0) {
      const aF = clamp((vF - this.pvF) / adt, -40, 40), aR = clamp((vR - this.pvR) / adt, -40, 40);
      const k = 1 - Math.exp(-9 * adt);
      this.leanF += (aF * 0.011 - this.leanF) * k;
      this.leanR += (aR * 0.011 - this.leanR) * k;
      this.pvF = vF;
      this.pvR = vR;
    }

    const normal = mode === MoveMode.Normal || mode === MoveMode.Locked || mode === MoveMode.Burrow;
    const flying = mode === MoveMode.Fly || mode === MoveMode.Ghost;
    const ground = s.grounded && normal && !s.swimming && !s.sliding && !down;
    const speedN = speed / (legM / 0.8);
    const turning = ground && speed <= 0.25 ? clamp01((Math.abs(this.yawRate) - 0.6) / 2.5) : 0;
    const moving = ground && speed > 0.25;

    const kFast = 1 - Math.exp(-14 * adt), kMid = 1 - Math.exp(-9 * adt);
    this.wMove += ((moving ? 1 : turning * 0.6) - this.wMove) * kFast;
    this.speedN += ((moving ? speedN : 0) - this.speedN) * kFast;
    this.run += (sstep(2.4, 5.6, speedN) * (moving ? 1 : 0) - this.run) * kMid;
    this.wAir += ((!s.grounded && normal && !s.swimming && !down ? 1 : 0) - this.wAir) * kFast;
    this.wCrouch += ((s.crouching && !s.sliding ? 1 : 0) - this.wCrouch) * kMid;
    this.wSlide += ((s.sliding && !down ? 1 : 0) - this.wSlide) * kFast;
    this.wSwim += ((s.swimming && !down ? 1 : 0) - this.wSwim) * kMid;
    this.wGlide += ((mode === MoveMode.Glide ? 1 : 0) - this.wGlide) * kMid;
    this.wSurf += ((mode === MoveMode.Surf ? 1 : 0) - this.wSurf) * kMid;
    this.wDash += ((mode === MoveMode.Dash ? 1 : 0) - this.wDash) * (1 - Math.exp(-26 * adt));
    this.wFly += ((flying ? 1 : 0) - this.wFly) * kMid;
    this.wGuard += ((s.guarding && !down ? 1 : 0) - this.wGuard) * (1 - Math.exp(-18 * adt));
    this.swimK += (sstep(0.8, 3, speed) - this.swimK) * kMid;
    this.flyK += (sstep(1.5, 8, Math.hypot(speed, vy)) - this.flyK) * kMid;
    this.bank += (clamp(-this.yawRate * 0.22 + this.dirR * Math.min(1, speed / 6) * 0.35, -0.6, 0.6) - this.bank) * kMid;

    // Landing squash.
    if (s.grounded && !this.wasGrounded && this.lastVy < -2.5) this.land = Math.max(this.land, clamp01(-this.lastVy / 13));
    this.wasGrounded = s.grounded;
    this.lastVy = vy;
    this.land *= Math.exp(-8 * adt);

    // Gait phase advances with the distance covered, so planted feet do not slide.
    if (moving) {
      const back = this.dirF < 0 ? -this.dirF : 0, side = Math.abs(this.dirR);
      const travel = gaitTravel(speedN, back, side, this.wCrouch) * legM;
      const cycle = Math.max(travel / gaitDuty(this.run), 0.35 * legM);
      this.phase += (speed * adt) / cycle;
    } else if (turning > 0) {
      this.phase += adt * 2 * turning;
    }
    this.phase -= Math.floor(this.phase);

    // ---- base: stance, breathing, locomotion --------------------------------
    stance(key, P, this.t);
    const br = Math.sin((this.t * TAU) / this.info.breath) * this.info.depth;
    P[C.SP] -= br * 0.014;
    P[C.BY] += br * 0.004;
    P[C.ARM + A.Y] += br * 0.008;
    P[C.ARM + ARM_N + A.Y] += br * 0.008;

    if (this.wMove > 0.002) {
      copyPose(T, P);
      gaitPose(T, this.phase, this.speedN, this.dirF, this.dirR, this.run, this.wCrouch);
      const w = this.wMove;
      lerpPoseParts(P, P, T, w, w * (0.35 + 0.65 * this.run), rooted ? 0 : w);
    }
    if (this.wCrouch > 0.002) {
      const w = this.wCrouch;
      P[C.BY] -= 0.36 * w;
      P[C.BZ] -= 0.05 * w;
      P[C.SP] += 0.26 * w;
      P[C.HP] -= 0.22 * w;
      P[C.LEG + L.X] += 0.05 * w;
      P[C.LEG + LEG_N + L.X] += 0.05 * w;
    }
    P[C.RP] += this.leanF * (1 - this.wAir);
    P[C.RR] += this.leanR * (1 - this.wAir);

    if (this.wAir > 0.002) {
      copyPose(T, P);
      airPose(T, vy, this.t);
      lerpPose(P, P, T, this.wAir);
    }
    if (this.wSlide > 0.002) {
      copyPose(T, P);
      slidePose(T, this.t);
      lerpPose(P, P, T, this.wSlide);
    }
    if (this.wSwim > 0.002) {
      copyPose(T, P);
      swimPose(T, this.t, this.swimK);
      lerpPose(P, P, T, this.wSwim);
    }
    if (this.wSurf > 0.002) {
      copyPose(T, P);
      surfPose(T, this.t, this.bank * 0.5);
      lerpPose(P, P, T, this.wSurf);
    }
    if (this.wFly > 0.002) {
      copyPose(T, P);
      flyPose(T, this.t, this.flyK, this.bank);
      lerpPose(P, P, T, this.wFly);
    }
    if (this.wGlide > 0.002) {
      copyPose(T, P);
      glidePose(T, this.t, this.bank);
      lerpPose(P, P, T, this.wGlide);
    }
    if (this.wDash > 0.002) {
      copyPose(T, P);
      CLIPS.dash.S(T, this.info.open, this.t);
      lerpPose(P, P, T, this.wDash);
    }
    const prone = Math.max(this.wSwim * this.swimK, this.wGlide, this.wFly * this.flyK, this.wSlide, this.wDash);

    // ---- guard, emote ---------------------------------------------------------
    if (this.wGuard > 0.002) {
      guardPose(key, T);
      const w = this.wGuard * (1 - prone);
      lerpPoseParts(P, P, T, w * (1 - 0.7 * this.wMove) * (1 - this.wAir), w, w * (1 - this.wMove) * (1 - this.wAir));
    }
    if (this.emoteIx >= 0) {
      const dur = EMOTE_DURATION[this.emoteIx];
      this.emoteT += adt;
      if (this.emoteOn && ((dur > 0 && this.emoteT >= dur) || moving || !s.grounded || s.guarding || s.swimming || !normal)) this.emoteOn = false;
      this.emoteW += ((this.emoteOn ? 1 : 0) - this.emoteW) * (1 - Math.exp(-(this.emoteOn ? 12 : 9) * adt));
      if (!this.emoteOn && this.emoteW < 0.01) {
        this.emoteIx = -1;
        this.emoteW = 0;
      } else {
        emotePose(this.emoteIx, key, T, this.emoteT);
        lerpPose(P, P, T, smooth(this.emoteW));
      }
    }

    // ---- action layer ---------------------------------------------------------
    if (this.clip) this.evalAction(adt, P, this.wMove * (1 - this.wAir) + this.wAir);
    copyPose(this.pShown, P);

    // ---- look, reactions (additive) ------------------------------------------
    const lookW = (1 - prone) * (down ? 0 : 1);
    const yawOff = clamp(wrapAngle(s.yaw - this.bodyYaw), -1.2, 1.2) * lookW;
    const pitch = clamp(s.pitch, -1.35, 1.35) * lookW;
    P[C.SYW] += yawOff * 0.35;
    P[C.HYW] += yawOff * 0.65;
    P[C.SP] -= pitch * 0.32;
    P[C.HP] -= pitch * 0.55;

    this.stepFlinch(adt);
    const fp = this.fp, fr = this.fr;
    P[C.SP] += fp * 0.6;
    P[C.HP] += fp * 0.45;
    P[C.RP] += fp * 0.25;
    P[C.SR] += fr * 0.6;
    P[C.HR] += fr * 0.45;
    P[C.RR] += fr * 0.25;
    P[C.SYW] += this.fy;
    P[C.BZ] += fp * 0.1;
    P[C.BX] += fr * 0.08;
    if (this.flinch > 0.002) {
      const f = this.flinch;
      for (let i = 0; i < 2; i++) {
        const o = C.ARM + i * ARM_N;
        P[o + A.X] += 0.16 * f;
        P[o + A.Y] += 0.1 * f;
        P[o + A.Z] -= clamp(fp, -1, 1) * 0.3 + 0.05 * f;
      }
    }
    if (this.land > 0.002) {
      const l = this.land;
      P[C.BY] -= 0.3 * l;
      P[C.SP] += 0.3 * l;
      P[C.HP] -= 0.15 * l;
      P[C.ARM + A.Y] -= 0.12 * l;
      P[C.ARM + ARM_N + A.Y] -= 0.12 * l;
      P[C.ARM + A.X] += 0.12 * l;
      P[C.ARM + ARM_N + A.X] += 0.12 * l;
    }
    if (shocked && !down) {
      // Rigid arch with a 30 Hz jitter.
      const n = Math.floor(this.wall * 30);
      P[C.SP] += -0.16 + hashNoise(n) * 0.08;
      P[C.SR] += hashNoise(n + 7) * 0.1;
      P[C.HP] += -0.2 + hashNoise(n + 13) * 0.12;
      P[C.HR] += hashNoise(n + 19) * 0.16;
      P[C.BY] += 0.02;
      for (let i = 0; i < 2; i++) {
        const o = C.ARM + i * ARM_N;
        P[o + A.X] += 0.2 + hashNoise(n + 31 + i * 5) * 0.07;
        P[o + A.Y] += hashNoise(n + 37 + i * 5) * 0.07;
        P[o + A.Z] += hashNoise(n + 41 + i * 5) * 0.07;
        P[o + A.CA] = 0.15;
        P[o + A.CB] = 0.15;
        P[o + A.TH] = 0;
        P[C.LEG + i * LEG_N + L.KN] += hashNoise(n + 53 + i * 3) * 0.12;
      }
    }

    // ---- knock-out and respawn ---------------------------------------------
    if (down) {
      this.koT += adt;
      const k = clamp01(this.koT / KO_TIME);
      copyPose(P, this.pKo);
      koPose(P, k, this.koBack, (this.assets.dims.chestD + 0.03) / this.assets.dims.height, this.koTwist);
      this.bodyYaw = wrapAngle(this.koYaw0 + this.koYawD * smooth(k * 1.5));
    } else if (this.riseT > 0) {
      this.riseT -= adt;
      copyPose(T, P);
      risePose(T);
      lerpPose(P, P, T, smooth(clamp01(this.riseT / (RISE_TIME * 0.8))));
    }

    this.rig.apply(P);
    this.syncHands(P);
  }

  /** The training dummy: a sprung post that wobbles when hit and topples when "knocked out". */
  private poseRigid(adt: number): void {
    const P = this.pBase;
    stance(this.key, P, 0);
    this.stepFlinch(adt);
    P[C.SP] = this.fp * 0.9;
    P[C.SR] = this.fr * 0.9;
    P[C.SYW] = this.fy * 1.5;
    P[C.HP] = this.fp * 1.3 + Math.sin(this.t * 9) * this.flinch * 0.25;
    P[C.HR] = this.fr * 1.3;
    if (this.koState !== KO_NONE) {
      this.koT += adt;
      const k = clamp01(this.koT / KO_TIME);
      const bounce = k >= 1 ? 0 : k > 0.8 ? Math.sin(((k - 0.8) / 0.2) * Math.PI) * 0.05 : 0;
      P[C.RP] = (this.koBack ? -1 : 1) * ((Math.PI / 2 - 0.06) * k * k - bounce);
      P[C.RH] = 0.03 * k;
      P[C.PIV] = 0;
      this.bodyYaw = wrapAngle(this.koYaw0 + this.koYawD * smooth(k * 1.5));
    } else if (this.riseT > 0) {
      this.riseT -= adt;
      const k = clamp01(this.riseT / RISE_TIME);
      P[C.RP] = -(Math.PI / 2) * k * k * (this.koBack ? 1 : -1);
      P[C.PIV] = 0;
    }
    copyPose(this.pShown, P);
    this.rig.apply(P);
  }

  private stepFlinch(adt: number): void {
    // Critically-ish damped springs, sub-stepped for stability at low frame rates.
    const n = adt > 0.02 ? 2 : 1, h = adt / n;
    for (let i = 0; i < n; i++) {
      this.vfp += (-150 * this.fp - 13 * this.vfp) * h;
      this.vfr += (-150 * this.fr - 13 * this.vfr) * h;
      this.vfy += (-150 * this.fy - 13 * this.vfy) * h;
      this.fp += this.vfp * h;
      this.fr += this.vfr * h;
      this.fy += this.vfy * h;
    }
    this.flinch *= Math.exp(-7 * adt);
  }

  private evalAction(adt: number, P: Float32Array, busyLegs: number): void {
    const clip = this.clip!;
    const Ap = this.pAct;
    const open = this.info.open;
    this.actT += adt;
    const t = this.actT;
    let w = 1;
    if (this.actState === ACT_WINDUP) {
      stance(this.key, Ap, 0);
      clip.A(Ap, open);
      if (clip.mirror) mirrorPose(Ap);
      // Reach the anticipation early, then hold it; charge coils deeper and trembles.
      const ch = this.charge;
      const e = easeOut(t / Math.max(0.05, this.actDur * 0.8)) * (1 + 0.2 * ch);
      lerpPose(Ap, this.pFrom, Ap, e);
      if (ch > 0.01) {
        const n = Math.floor(this.wall * 34);
        const tr = 0.014 * ch;
        for (let i = 0; i < 2; i++) {
          const o = C.ARM + i * ARM_N;
          Ap[o + A.X] += hashNoise(n + i * 11) * tr;
          Ap[o + A.Y] += hashNoise(n + 3 + i * 11) * tr;
          Ap[o + A.Z] += hashNoise(n + 5 + i * 11) * tr;
        }
        Ap[C.SP] += wobble(this.wall * 9, 3) * 0.02 * ch;
        Ap[C.BY] -= 0.03 * ch;
      }
      this.actW = 1;
    } else if (this.actState === ACT_RELEASE) {
      stance(this.key, Ap, 0);
      clip.S(Ap, open, t);
      if (clip.mirror) mirrorPose(Ap);
      const strikeEnd = clip.snap + clip.hold;
      if (clip.F && t > clip.snap) {
        const T = this.pTmp;
        stance(this.key, T, 0);
        clip.F(T, open);
        if (clip.mirror) mirrorPose(T);
        lerpPose(Ap, Ap, T, easeOut((t - clip.snap) / Math.max(0.05, clip.hold + 0.12)));
      }
      if (t < clip.snap) lerpPose(Ap, this.pFrom, Ap, easeOutBack(t / clip.snap, 1.1));
      const holdEnd = clip.sustain ? Math.max(strikeEnd, this.actDur) : strikeEnd;
      const settle = clip.sustain ? 0.28 : Math.max(0.2, this.actDur - strikeEnd);
      if (t > holdEnd) {
        const k = (t - holdEnd) / settle;
        w = 1 - smooth(k);
        if (k >= 1) {
          this.clip = null;
          this.actState = ACT_NONE;
          this.actW = 0;
          return;
        }
      }
      this.actW = w;
    } else {
      // Cancelled: the last action pose fades out.
      w = this.actW * (1 - clamp01(t / FADE_TIME));
      if (t >= FADE_TIME) {
        this.clip = null;
        this.actState = ACT_NONE;
        this.actW = 0;
        return;
      }
    }
    lerpPoseSplit(P, P, Ap, w, w * (1 - busyLegs * (1 - clip.legs)));
  }

  private syncHands(P: Float32Array): void {
    for (let i = 0; i < 2; i++) {
      const mesh = this.handMesh[i];
      if (!mesh) continue;
      const o = C.ARM + i * ARM_N;
      const ix = bakedHandIndex(P[o + A.CA], P[o + A.CB], P[o + A.TH]);
      if (ix === this.handIx[i]) continue;
      this.handIx[i] = ix;
      const geo = this.assets.handGeos[i][ix];
      mesh.geometry = geo;
      const ol = this.outlineHand[i];
      if (ol) {
        addOutlineNormals(geo);
        ol.geometry = geo;
      }
    }
  }

  // ---- events ---------------------------------------------------------------

  /**
   * Three-phase action. `windup`: anticipation over `duration` seconds (held and
   * deepened by `charge`); `release`: the strike, then a settle lasting
   * `duration` (for channelled poses: how long the pose is held); `cancel`:
   * drop the action.
   */
  playAction(pose: PoseId, phase: ActionPhaseName, duration = 0.3, charge = 0): void {
    if (this.rigid || this.koState !== KO_NONE) return;
    if (phase === 'cancel') {
      if (this.clip && this.actState !== ACT_FADE) {
        this.actState = ACT_FADE;
        this.actT = 0;
      }
      return;
    }
    const clip = CLIPS[pose];
    if (!clip) return;
    copyPose(this.pFrom, this.pShown);
    this.clip = clip;
    this.actState = phase === 'windup' ? ACT_WINDUP : ACT_RELEASE;
    this.actT = 0;
    this.actDur = duration > 0 ? duration : 0;
    this.charge = clamp01(charge);
    this.actW = 1;
    this.emoteOn = false;
  }

  /** Charge 0–1 of the action being wound up. */
  setCharge(charge: number): void {
    this.charge = clamp01(charge);
  }

  /** Flinch away from a hit travelling along (dirX, dirZ) in world space. */
  hitReact(dirX: number, dirZ: number, weight: HitWeightName = 'light'): void {
    const len = Math.hypot(dirX, dirZ);
    const sy = Math.sin(this.bodyYaw), cy = Math.cos(this.bodyYaw);
    let lf = -1, lr = 0;
    if (len > 1e-5) {
      lf = (-dirX * sy - dirZ * cy) / len;
      lr = (dirX * cy - dirZ * sy) / len;
    }
    const imp = weight === 'ult' ? 15 : weight === 'heavy' ? 9.5 : 5;
    this.vfp += lf * imp;
    this.vfr += lr * imp;
    this.vfy -= lr * imp * 0.35;
    this.flinch = Math.max(this.flinch, weight === 'ult' ? 1 : weight === 'heavy' ? 0.7 : 0.35);
    this.emoteOn = false;
  }

  /** Hit-stop: holds the current pose for `seconds`. */
  freezeFor(seconds: number): void {
    if (seconds > this.hitStop) this.hitStop = seconds;
  }

  /** Knock-out: the fighter falls along (dirX, dirZ) (world space) and stays down until `respawn`. */
  ko(dirX: number, dirZ: number): void {
    if (this.koState !== KO_NONE) return;
    const len = Math.hypot(dirX, dirZ);
    const sy = Math.sin(this.bodyYaw), cy = Math.cos(this.bodyYaw);
    let lf = -1, lr = 0;
    if (len > 1e-5) {
      lf = (-dirX * sy - dirZ * cy) / len;
      lr = (dirX * cy - dirZ * sy) / len;
    }
    this.koBack = lf <= 0.2;
    this.koTwist = lr;
    this.koYaw0 = this.bodyYaw;
    this.koYawD = clamp(this.koBack ? Math.atan2(lr, -lf) : -Math.atan2(lr, lf), -1, 1);
    this.koState = KO_DOWN;
    this.koT = 0;
    this.hitStop = 0;
    this.clip = null;
    this.actState = ACT_NONE;
    this.emoteIx = -1;
    this.emoteW = 0;
    copyPose(this.pKo, this.pShown);
  }

  /** Back on their feet: rises from one knee. */
  respawn(): void {
    this.koState = KO_NONE;
    this.riseT = RISE_TIME;
    this.fp = this.fr = this.fy = this.vfp = this.vfr = this.vfy = 0;
    this.flinch = 0;
    this.land = 0;
    this.hitStop = 0;
    this.clip = null;
    this.actState = ACT_NONE;
    this.wAir = this.wSlide = this.wSwim = this.wGlide = this.wSurf = this.wDash = this.wFly = this.wMove = 0;
    this.yawInit = false;
    this.posed = false;
    this.cloth?.reset();
  }

  /** Plays emote 0–5: wave, bow, taunt, cheer, sit, point. Moving or acting ends it. */
  emote(index: number): void {
    if (this.rigid || this.koState !== KO_NONE) return;
    this.emoteIx = ((Math.floor(index) % EMOTE_COUNT) + EMOTE_COUNT) % EMOTE_COUNT;
    this.emoteT = 0;
    this.emoteOn = true;
  }

  // ---- attachment points (world space, valid after `update`) ----------------

  /** Palm of a hand: side -1 = left, 1 = right. */
  handPosition(side: -1 | 1, out: THREE.Vector3): THREE.Vector3 {
    const i = side < 0 ? 0 : 1;
    const hs = this.assets.hands[i].scale;
    return out.set(PALM_CENTER[0], PALM_CENTER[1] * hs, PALM_CENTER[2] * hs).applyMatrix4(this.rig.hand[i].matrixWorld);
  }

  chestPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.set(0, this.assets.dims.chestH * 0.45, 0).applyMatrix4(this.rig.chest.matrixWorld);
  }

  headPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.set(0, this.assets.dims.head * 0.5, 0).applyMatrix4(this.rig.head.matrixWorld);
  }

  /** Sole of a foot: side -1 = left, 1 = right. */
  footPosition(side: -1 | 1, out: THREE.Vector3): THREE.Vector3 {
    const d = this.assets.dims;
    return out.set(0, -d.ankleH, -0.05 * d.foot).applyMatrix4(this.rig.foot[side < 0 ? 0 : 1].matrixWorld);
  }

  // ---- appearance -----------------------------------------------------------

  /** Flat colour wash over the whole body (status tints, team flashes). `null` or amount 0 clears it. */
  setTint(color: number | null, amount = 0.5): void {
    this.tintColor = color !== null && amount > 0 ? color : null;
    this.tintAmount = clamp01(amount);
    this.refreshTint();
  }

  /** Coloured rim (inverted hull) around the body, e.g. for team or target highlight. `null` removes it. */
  setOutline(color: number | null): void {
    if (color === this.outlineColor) return;
    this.clearOutline();
    this.outlineColor = color;
    if (color !== null) this.buildOutline(color);
  }

  setVisible(visible: boolean): void {
    this.userVisible = visible;
    this.group.visible = visible;
  }

  dispose(): void {
    this.clearMeshes();
    releaseLook(this.assets);
    this.ownBody?.dispose();
    this.ownCloth?.dispose();
    this.ownBody = this.ownCloth = null;
    this.group.removeFromParent();
  }

  // ---- internals ------------------------------------------------------------

  private tinted(): boolean {
    return this.tintColor !== null || this.frozen;
  }

  private bodyMaterial(): THREE.Material {
    if (!this.tinted()) return sharedMaterial(this.factory, BODY_OPTS);
    return (this.ownBody ??= this.factory(BODY_OPTS));
  }

  private clothMaterial(): THREE.Material {
    if (!this.tinted()) return sharedMaterial(this.factory, CLOTH_OPTS);
    return (this.ownCloth ??= this.factory(CLOTH_OPTS));
  }

  private refreshTint(): void {
    const color = this.tintColor !== null ? this.tintColor : this.frozen ? ICE_TINT : -1;
    const amount = this.tintColor !== null ? this.tintAmount : this.frozen ? 0.62 : 0;
    if (color === this.appliedTint && amount === this.appliedAmount) return;
    this.appliedTint = color;
    this.appliedAmount = amount;
    const body = this.bodyMaterial(), cloth = this.clothMaterial();
    if (color >= 0) {
      applyTint(body, color, amount);
      applyTint(cloth, color, amount);
    }
    for (let i = 0; i < this.meshes.length; i++) this.meshes[i].material = body;
    if (this.cloth) this.cloth.mesh.material = cloth;
  }

  private buildOutline(color: number): void {
    const mat = outlineMaterial(color);
    for (let i = 0; i < this.meshes.length; i++) {
      const src = this.meshes[i];
      addOutlineNormals(src.geometry);
      const m = new THREE.Mesh(src.geometry, mat);
      m.matrixAutoUpdate = false;
      src.parent!.add(m);
      this.outlines.push(m);
      if (src === this.handMesh[0]) this.outlineHand[0] = m;
      else if (src === this.handMesh[1]) this.outlineHand[1] = m;
    }
  }

  private clearOutline(): void {
    for (let i = 0; i < this.outlines.length; i++) this.outlines[i].removeFromParent();
    this.outlines.length = 0;
    this.outlineHand[0] = this.outlineHand[1] = null;
  }

  private clearMeshes(): void {
    this.clearOutline();
    for (let i = 0; i < this.meshes.length; i++) this.meshes[i].removeFromParent();
    for (let i = 0; i < this.glowMeshes.length; i++) this.glowMeshes[i].removeFromParent();
    this.meshes.length = 0;
    this.glowMeshes.length = 0;
    this.handMesh[0] = this.handMesh[1] = null;
    if (this.cloth) {
      this.cloth.mesh.removeFromParent();
      this.cloth.dispose();
      this.cloth = null;
    }
  }
}
