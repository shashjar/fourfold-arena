// Skins: how the simulation's entities and actions look and sound.
//
// The simulation (src/sim) knows nothing about rendering. It emits events;
// the presentation layer looks up a skin by archetype / ability / cue name
// and lets it drive effects (src/render/vfx) and sound (src/audio).
//
// Fighter authors register skins next to their kit:
//
//   skinProjectile('teo.sparkKick', (fx, p) => {
//     const trail = fx.vfx.ribbon({ ... });
//     return {
//       update(dt, p) { trail.push(p.pos); },
//       end(reason, pos, normal) { trail.end(); fx.vfx.impact('fire', pos, normal ?? UP, 1); },
//     };
//   });
//
// Anything without a skin falls back to a generic look for its element, so a
// kit is always playable before its effects are polished.

import type * as THREE from 'three';
import type { AudioEngine } from '../../audio';
import type { Quality } from '../../core/settings';
import type { Vec3 } from '../../core/math';
import type { Surface } from '../../world/api';
import type {
  AbilityDef, Construct, Cue, ElementId, Fighter, HitResult, ISim, PoseId, Projectile, RemoveReason, Zone,
} from '../../sim/types';
import type { Vfx } from '../vfx';

/** Camera and controller feel. Calls are ignored unless they concern the local player's view. */
export interface Feel {
  /** Recoil in degrees (positive pitch looks up). */
  kick(pitchDeg: number, yawDeg?: number): void;
  /** Momentary field-of-view change in degrees. */
  punchFov(deg: number): void;
  /** Rotational shake 0–1, attenuated by distance from `pos` when given. */
  shake(strength: number, pos?: Vec3): void;
  /** Freeze the first-person arms for a moment (hit-stop). */
  hitStop(seconds: number): void;
}

export interface FxCtx {
  readonly vfx: Vfx;
  readonly audio: AudioEngine;
  readonly sim: ISim;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly quality: Quality;
  /** Render clock, seconds. */
  readonly time: number;
  readonly feel: Feel;
  /** Id of the fighter the camera is looking through, or -1. */
  readonly viewId: number;
  /** World position of a fighter's hand (first-person rig for the viewed fighter, avatar otherwise). */
  hand(fighterId: number, side: -1 | 1, out: Vec3): Vec3;
  chest(fighterId: number, out: Vec3): Vec3;
  feet(fighterId: number, out: Vec3): Vec3;
  /** Ground height for decals and ground effects. */
  ground(x: number, z: number): number;
}

/** Lives as long as its entity. Create effects in the skin function, move them in update, finish them in end. */
export interface EntityView<E> {
  update(dt: number, e: E): void;
  /** The entity is gone: play the ending for `reason` and release everything. */
  end(reason: RemoveReason, pos: Vec3, normal: Vec3 | null, surface: Surface | null): void;
}
export interface ConstructView extends EntityView<Construct> {
  /** The construct took damage (chips, cracks). */
  hit?(damage: number, pos: Vec3): void;
}

export type ProjectileSkin = (fx: FxCtx, p: Projectile) => EntityView<Projectile>;
export type ZoneSkin = (fx: FxCtx, z: Zone) => EntityView<Zone>;
export type ConstructSkin = (fx: FxCtx, c: Construct) => ConstructView;
export type CueSkin = (fx: FxCtx, cue: Cue) => void;

export interface ActionEvent {
  f: Fighter;
  ability: AbilityDef;
  step: number;
  phase: 'windup' | 'release' | 'sustainEnd' | 'cancel';
  charge: number;
  pose: PoseId;
}
/**
 * Cast effects at the fighter's body for one ability: gather glow during the
 * windup, burst and sound at release. May return a per-frame updater that runs
 * while the action lasts (charging glow, sustained jets); it receives the
 * current charge and is dropped when the action ends or is cancelled.
 */
export type ActionSkin = (fx: FxCtx, ev: ActionEvent) => ((dt: number, charge: number, phase: 'windup' | 'charge' | 'sustain' | 'recover') => void) | void;

/** Extra flourish when a hit of a specific ability lands (on top of the generic element impact). */
export type HitSkin = (fx: FxCtx, res: HitResult) => void;

const projectiles = new Map<string, ProjectileSkin>();
const zones = new Map<string, ZoneSkin>();
const constructs = new Map<string, ConstructSkin>();
const cues = new Map<string, CueSkin>();
const actions = new Map<string, ActionSkin>();
const hits = new Map<string, HitSkin>();

export interface SkinFallbacks {
  projectile(element: ElementId): ProjectileSkin;
  zone(element: ElementId): ZoneSkin;
  construct(element: ElementId): ConstructSkin;
  action(element: ElementId): ActionSkin;
  cue: CueSkin;
}
let fallbacks: SkinFallbacks | null = null;

function put<T>(map: Map<string, T>, key: string, skin: T, what: string): void {
  if (map.has(key)) throw new Error(`Duplicate ${what} skin: ${key}`);
  map.set(key, skin);
}

/** Keyed by ProjectileDef.arch. */
export const skinProjectile = (arch: string, skin: ProjectileSkin): void => put(projectiles, arch, skin, 'projectile');
/** Keyed by ZoneDef.arch. */
export const skinZone = (arch: string, skin: ZoneSkin): void => put(zones, arch, skin, 'zone');
/** Keyed by ConstructDef.arch. */
export const skinConstruct = (arch: string, skin: ConstructSkin): void => put(constructs, arch, skin, 'construct');
/** Keyed by the name passed to sim.cue(). */
export const skinCue = (name: string, skin: CueSkin): void => put(cues, name, skin, 'cue');
/** Keyed by AbilityDef.id. */
export const skinAction = (abilityId: string, skin: ActionSkin): void => put(actions, abilityId, skin, 'action');
/** Keyed by AbilityDef.id (HitResult.ability). */
export const skinHit = (abilityId: string, skin: HitSkin): void => put(hits, abilityId, skin, 'hit');

/** Installed once by the presentation core. */
export function setSkinFallbacks(f: SkinFallbacks): void { fallbacks = f; }

function need(): SkinFallbacks {
  if (!fallbacks) throw new Error('Skin fallbacks are not installed');
  return fallbacks;
}
export const projectileSkin = (arch: string, element: ElementId): ProjectileSkin => projectiles.get(arch) ?? need().projectile(element);
export const zoneSkin = (arch: string, element: ElementId): ZoneSkin => zones.get(arch) ?? need().zone(element);
export const constructSkin = (arch: string, element: ElementId): ConstructSkin => constructs.get(arch) ?? need().construct(element);
export const cueSkin = (name: string): CueSkin => cues.get(name) ?? need().cue;
export const actionSkin = (abilityId: string, element: ElementId): ActionSkin => actions.get(abilityId) ?? need().action(element);
export const hitSkin = (abilityId: string | undefined): HitSkin | undefined => (abilityId ? hits.get(abilityId) : undefined);
export const hasProjectileSkin = (arch: string): boolean => projectiles.has(arch);
export const hasZoneSkin = (arch: string): boolean => zones.has(arch);
export const hasConstructSkin = (arch: string): boolean => constructs.has(arch);
export const hasActionSkin = (abilityId: string): boolean => actions.has(abilityId);
