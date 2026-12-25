// First-person camera feel: recoil kicks, field-of-view punches, hit roll,
// landing dip and a small rotational shake. All offsets are springs layered
// on top of the player's look angles, so aim is never moved permanently.

import * as THREE from 'three';
import { clamp, damp, DEG } from '../core/math';

/** Critically damped spring toward zero with an impulse API. */
/** Longest integration step for the feel springs, seconds. */
const SPRING_STEP = 1 / 240;

class Spring {
  x = 0;
  v = 0;
  constructor(private freq: number, private dampRatio = 1) {}
  add(impulse: number): void { this.v += impulse; }
  set(x: number): void { this.x = x; }
  step(dt: number): number {
    // Small fixed sub-steps: one long frame (a hitch, a slow machine) must not make the spring blow up.
    const w = this.freq * Math.PI * 2;
    const n = Math.min(64, Math.max(1, Math.ceil(dt / SPRING_STEP)));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = -w * w * this.x - 2 * this.dampRatio * w * this.v;
      this.v += a * h;
      this.x += this.v * h;
    }
    if (!Number.isFinite(this.x) || !Number.isFinite(this.v)) { this.x = 0; this.v = 0; }
    return this.x;
  }
}

export interface CameraFrame {
  /** Eye position in world space. */
  x: number; y: number; z: number;
  yaw: number;
  pitch: number;
  /** Horizontal speed, m/s. */
  speed: number;
  grounded: boolean;
  sliding: boolean;
  /** Base field of view from settings, degrees (vertical). */
  fov: number;
  /** 0–1 from settings. */
  shakeScale: number;
  /** Extra FOV while charging / zoom (degrees, can be negative). */
  fovBias: number;
}

export class FpCamera {
  private kickPitch = new Spring(5.5, 0.9);
  private kickYaw = new Spring(5.5, 0.9);
  private rollS = new Spring(4.5, 0.75);
  private fovS = new Spring(4, 1);
  private dipS = new Spring(5, 0.8);
  private shakeAmt = 0;
  private shakeT = 0;
  private eyeY = 0;
  private eyeInit = false;
  private slideTilt = 0;
  private speedFov = 0;
  /** Extra offsets the first-person arms can read to jolt with the camera. */
  jolt = { pitch: 0, roll: 0, dip: 0 };

  constructor(readonly camera: THREE.PerspectiveCamera) {
    camera.rotation.order = 'YXZ';
  }

  /** Recoil: pitch up by `deg` (positive looks up), optional sideways. Springs back in ~150 ms. */
  kick(deg: number, yawDeg = 0): void {
    this.kickPitch.add(deg * DEG * 38);
    this.kickYaw.add(yawDeg * DEG * 38);
  }
  /** Momentary field-of-view change in degrees (positive widens). */
  punchFov(deg: number): void { this.fovS.add(deg * 26); }
  /** Roll toward a blow: positive rolls right. */
  roll(deg: number): void { this.rollS.add(deg * DEG * 30); }
  /** Landing dip from a fall at `speed` m/s. */
  land(speed: number): void { this.dipS.add(-clamp(speed, 0, 22) * 0.16); }
  /** Rotational shake, strength 0–1. */
  shake(strength: number): void { this.shakeAmt = Math.min(1, Math.max(this.shakeAmt, strength)); }

  reset(): void {
    this.eyeInit = false;
    this.kickPitch.set(0); this.kickYaw.set(0); this.rollS.set(0); this.fovS.set(0); this.dipS.set(0);
    this.shakeAmt = 0;
  }

  update(dt: number, f: CameraFrame): void {
    const cam = this.camera;
    const kp = this.kickPitch.step(dt);
    const ky = this.kickYaw.step(dt);
    const roll = this.rollS.step(dt);
    const fovPunch = this.fovS.step(dt);
    const dip = this.dipS.step(dt);

    // Smooth vertical eye motion (steps, crouch) but never horizontal: aim must stay exact.
    if (!this.eyeInit) { this.eyeY = f.y; this.eyeInit = true; }
    const dy = f.y - this.eyeY;
    if (Math.abs(dy) > 1.5) this.eyeY = f.y;
    else this.eyeY = damp(this.eyeY, f.y, f.grounded ? 22 : 60, dt);

    this.slideTilt = damp(this.slideTilt, f.sliding ? 1 : 0, 10, dt);
    this.speedFov = damp(this.speedFov, clamp((f.speed - 7) * 0.55, 0, 9), 5, dt);

    this.shakeT += dt;
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 2.6);
    const sh = this.shakeAmt * this.shakeAmt * f.shakeScale * 0.5 * DEG;
    const sx = Math.sin(this.shakeT * 61.3) * sh;
    const sy = Math.sin(this.shakeT * 47.9 + 1.7) * sh;
    const sz = Math.sin(this.shakeT * 53.1 + 0.6) * sh * 1.5;

    cam.position.set(f.x, this.eyeY + dip * 0.06 - this.slideTilt * 0.05, f.z);
    cam.rotation.set(
      clamp(f.pitch + kp * f.shakeScale + sx, -Math.PI / 2 + 0.001, Math.PI / 2 - 0.001),
      f.yaw + ky * f.shakeScale + sy,
      roll * f.shakeScale + sz - this.slideTilt * 4 * DEG,
    );
    const fov = clamp(f.fov + fovPunch + this.speedFov + f.fovBias, 50, 130);
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    this.jolt.pitch = kp;
    this.jolt.roll = roll;
    this.jolt.dip = dip;
  }
}
