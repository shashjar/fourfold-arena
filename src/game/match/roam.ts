// Free roam: no clock and no winner. Explore, spar anywhere, come back at the nearest camp.

import type { ModeDef } from './types';

export const ROAM: ModeDef = {
  id: 'roam',
  name: 'Free roam',
  fill: 4,
  rules: { damageMode: 'health', pvp: true, respawnDelay: 4 },
  countdown: 0,
  hud: () => null,
};
