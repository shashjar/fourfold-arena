// The FxCtx handed to every skin: effects, sound, the sim, body anchors and camera feel.

import type * as THREE from 'three';
import type { AudioEngine } from '../../audio';
import type { Vec3 } from '../../core/math';
import type { Quality } from '../../core/settings';
import type { FpCamera } from '../../game/camera';
import type { Sim } from '../../sim/sim';
import type { Feel, FxCtx } from '../skins/api';
import type { Vfx } from '../vfx';

/** Where the body points of a fighter are right now (avatar or first-person rig). */
export interface BodyAnchors {
  hand(id: number, side: -1 | 1, out: Vec3): Vec3;
  chest(id: number, out: Vec3): Vec3;
  feet(id: number, out: Vec3): Vec3;
  /** Freeze the first-person arms (hit-stop). */
  armsStop(seconds: number): void;
  /** Tip the first-person arms with the camera. */
  armsKick(pitch: number, roll: number): void;
  /** Draw an object with the first-person arms, held at a palm. False when `id` is not the viewed fighter. */
  fpHold(id: number, side: -1 | 1, object: THREE.Object3D): boolean;
  fpRelease(object: THREE.Object3D): void;
}

const DEG = Math.PI / 180;

export class CombatFx implements FxCtx {
  time = 0;
  viewId = -1;
  quality: Quality;
  /** Player's screen-shake setting, 0–1. */
  shakeScale = 1;
  readonly feel: Feel;

  constructor(
    readonly vfx: Vfx,
    readonly audio: AudioEngine,
    readonly sim: Sim,
    readonly scene: THREE.Scene,
    readonly camera: THREE.PerspectiveCamera,
    quality: Quality,
    private readonly fpCamera: FpCamera,
    private readonly groundFn: (x: number, z: number) => number,
    private readonly body: BodyAnchors,
  ) {
    this.quality = quality;
    this.feel = {
      kick: (pitchDeg, yawDeg = 0) => {
        if (this.viewId < 0) return;
        this.fpCamera.kick(pitchDeg, yawDeg);
        this.body.armsKick(pitchDeg * DEG * 0.8, yawDeg * DEG * 0.5);
      },
      punchFov: (deg) => { if (this.viewId >= 0) this.fpCamera.punchFov(deg); },
      shake: (strength, pos) => this.shake(strength, pos),
      hitStop: (seconds) => { if (this.viewId >= 0) this.body.armsStop(seconds); },
    };
  }

  /** Rotational shake, attenuated by distance from `pos` (full within 4 m, gone by 40 m). */
  shake(strength: number, pos?: Vec3): void {
    if (this.viewId < 0 || strength <= 0) return;
    let k = 1;
    if (pos) {
      const c = this.camera.position;
      const d = Math.hypot(pos.x - c.x, pos.y - c.y, pos.z - c.z);
      k = d <= 4 ? 1 : d >= 40 ? 0 : 1 - (d - 4) / 36;
      k *= k;
    }
    const s = strength * k * this.shakeScale;
    if (s > 0.01) this.fpCamera.shake(s);
  }

  /** Camera dip from landing at `speed` m/s. */
  landDip(speed: number): void {
    if (this.viewId < 0) return;
    this.fpCamera.land(speed);
    this.body.armsKick(-Math.min(0.12, speed * 0.008), 0);
  }

  /** Roll the view toward a blow (degrees, positive rolls right) and jolt the arms with it. */
  roll(deg: number): void {
    if (this.viewId < 0) return;
    this.fpCamera.roll(deg);
    this.body.armsKick(-Math.abs(deg) * DEG * 0.9, deg * DEG * 1.4);
  }

  hand(fighterId: number, side: -1 | 1, out: Vec3): Vec3 { return this.body.hand(fighterId, side, out); }
  chest(fighterId: number, out: Vec3): Vec3 { return this.body.chest(fighterId, out); }
  feet(fighterId: number, out: Vec3): Vec3 { return this.body.feet(fighterId, out); }
  ground(x: number, z: number): number { return this.groundFn(x, z); }
  fpHold(fighterId: number, side: -1 | 1, object: THREE.Object3D): boolean { return this.body.fpHold(fighterId, side, object); }
  fpRelease(object: THREE.Object3D): void { this.body.fpRelease(object); }
}
