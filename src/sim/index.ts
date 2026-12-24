// The combat simulation: contract, registries, runtime and kit helpers.
// Importing this module registers the shared chemistry archetypes and the dummy fighter.

export * from './types';
export * from './registry';
export { Sim, type KoCause, type ProjectileInfo, type SimOptions, type SpawnChoice } from './sim';
export type { FighterInfo, SimFighter } from './fighter';
export * from './kit';
export { LoopbackEndpoint, LoopbackHub, type LoopbackOptions } from './loopback';
export {
  ARC_CHAIN_FRACTION, ARC_CHAIN_RANGE, ARC_MUL, ARC_SHOCK_SECONDS, CHILL_FREEZE_SECONDS, constructDamage,
  FLASH_FREEZE_SECONDS, reactFighter, SHATTER_MUL, SLUMP_SECONDS, WINDCHILL_SECONDS,
  type ConstructReaction, type Reaction,
} from './chemistry';
export {
  MAX_EXTRAPOLATION, SNAP_ALIVE, SNAP_CROUCHING, SNAP_DODGING, SNAP_GROUNDED, SNAP_GUARDING, SNAP_SLIDING, SNAP_SPRINTING,
  SNAP_SWIMMING,
} from './snapshot';
export { CHAIN_RESET, HOLD_GRACE, TURN_STAGGER } from './actions';
export { HELPFUL as HELPFUL_STATUS, isHardControl } from './statuses';
