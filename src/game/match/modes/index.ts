// Every game mode this build knows, by id. Importing this module also registers the creature kits
// (`creature.*`) that Last Lantern's echoes play.

import { ROAM } from '../roam';
import type { ModeDef } from '../types';
import { COLOSSUS } from './colossus';
import { DUEL } from './duel';
import { LANTERN } from './lantern';
import { LEDGEFALL } from './ledgefall';
import { SCRAMBLE } from './scramble';

export { ROAM };
export { COLOSSUS, COLOSSUS_DEFAULTS, COLOSSUS_TEAM, HUNTER_TEAM, createColossus, type ColossusConfig } from './colossus';
export { DUEL, DUEL_DEFAULTS, DUEL_TEAM_A, DUEL_TEAM_B, SPECTATOR_TEAM, createDuel, type DuelConfig } from './duel';
export { CREATURE_TEAM, DEFENDER_TEAM, LANTERN, LANTERN_DEFAULTS, createLantern, type LanternConfig } from './lantern';
export { LEDGEFALL, LEDGEFALL_DEFAULTS, TILE_PROP_BASE, createLedgefall, type LedgefallConfig } from './ledgefall';
export { SCRAMBLE, SCRAMBLE_DEFAULTS, createScramble, type ScrambleConfig } from './scramble';
export { ASHMOTE, BRINECOUGH, CREATURE_KINDS, SLAGBACK, UNRUNG, creatureKind, type CreatureKind } from './creatures';

/** Hand this to `new Match({ modes: ALL_MODES, … })`. */
export const ALL_MODES: Record<string, ModeDef> = {
  roam: ROAM,
  scramble: SCRAMBLE,
  duel: DUEL,
  ledgefall: LEDGEFALL,
  colossus: COLOSSUS,
  lantern: LANTERN,
};
