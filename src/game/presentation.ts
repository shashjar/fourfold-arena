// Where the game picks its combat view, bots and modes. Kept in one small module so that the
// app does not care which of them exist in a given build.

import type { AudioEngine } from '../audio';
import type { Vec3 } from '../core/math';
import type { Quality } from '../core/settings';
import type { GameRenderer } from '../render/renderer';
import type { Vfx } from '../render/vfx';
import type { Sim } from '../sim';
import type { DamageNumberKind, HitMarkerKind } from '../ui/api';
import type { WorldData } from '../world/api';
import type { FpCamera } from './camera';
import { ROAM } from './match/roam';
import type { BotDriver, ModeDef } from './match/types';

export interface CombatHudSink {
  hitMarker(kind: HitMarkerKind): void;
  damageNumber(worldPos: Vec3, amount: number, kind: DamageNumberKind, label?: string): void;
  damageFrom(angle: number, strength: number): void;
  killFeed(killerId: number, victimId: number, ability?: string): void;
  screenFx(fx: { damage?: number; lowHealth?: number; blind?: number; frozen?: number; burning?: number; hush?: number }): void;
}

export interface CombatDeps {
  renderer: GameRenderer;
  sim: Sim;
  vfx: Vfx;
  audio: AudioEngine;
  camera: FpCamera;
  quality: Quality;
  ground: (x: number, z: number) => number;
  hud: CombatHudSink;
}

/** What the app needs from the combat presentation. */
export interface CombatLike {
  setView(fighterId: number): void;
  update(dt: number): void;
  setQuality(q: Quality): void;
  emote(fighterId: number, index: number): void;
  dispose(): void;
}

export const GAME_MODES: Record<string, ModeDef> = { roam: ROAM };

export function createCombatView(_deps: CombatDeps): CombatLike | null {
  return null;
}

export function createBots(_sim: Sim, _world: WorldData): BotDriver {
  return {
    add() { /* no bots in this build */ }, remove() { /* none */ }, has: () => false, update() { /* none */ },
    setGoal() { /* none */ }, setSkill() { /* none */ }, pickName: () => 'Bot', tag: () => '',
  };
}
