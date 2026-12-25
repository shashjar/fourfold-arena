// Public types of the combat presentation layer.

import type { AudioEngine } from '../../audio';
import type { Vec3 } from '../../core/math';
import type { Quality } from '../../core/settings';
import type { FpCamera } from '../../game/camera';
import type { Sim } from '../../sim/sim';
import type { GameRenderer } from '../renderer';
import type { Vfx } from '../vfx';

export type HitMarkerKind = 'soft' | 'hit' | 'heavy' | 'kill' | 'blocked' | 'turned';
export type DamageNumberKind = 'normal' | 'heavy' | 'reaction' | 'heal' | 'blocked';

/** Full-screen states of the viewed fighter, each 0–1. Sent every frame; absent fields mean "unchanged since last time". */
export interface ScreenFx {
  /** Pulse of the damage vignette (decays on its own in the view; pass it straight to the post pipeline). */
  damage?: number;
  /** 0 healthy … 1 nearly knocked out. */
  lowHealth?: number;
  blind?: number;
  frozen?: number;
  burning?: number;
  hush?: number;
}

/** What the combat view asks of the heads-up display. Every callback is optional work for the HUD: the view never depends on it. */
export interface CombatHud {
  /** Reticle feedback for the viewed fighter's own hits: 'soft' when sent, then the confirmed kind. */
  hitMarker(kind: HitMarkerKind): void;
  /** A floating number at a world position. `label` carries reaction call-outs ("SHATTER", "SCALD"…). */
  damageNumber(worldPos: Vec3, amount: number, kind: DamageNumberKind, label?: string): void;
  /** The viewed fighter was hit from `angle` radians clockwise from straight ahead; `strength` 0–1. */
  damageFrom(angle: number, strength: number): void;
  /** Fighter ids (-1 killer = the world) and the ability id when known. */
  killFeed(killerId: number, victimId: number, ability?: string): void;
  screenFx(fx: ScreenFx): void;
}

export interface CombatViewOptions {
  renderer: GameRenderer;
  sim: Sim;
  vfx: Vfx;
  audio: AudioEngine;
  camera: FpCamera;
  quality: Quality;
  hud?: CombatHud;
  /** Ground height for effects that sit on the terrain. */
  ground: (x: number, z: number) => number;
}
