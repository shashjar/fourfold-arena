// Free roam: no clock and no winner. Explore, spar anywhere, come back at the nearest camp.
// The host keeps three training dummies standing at the hub.

import { v3 } from '../../core/math';
import { hasFighter } from '../../sim/registry';
import type { Poi } from '../../world/api';
import type { Match } from './match';
import type { BotGoal, Fighter, ModeDef, SpawnChoice } from './types';

const DUMMY = 'dummy';
/** In free roam the bots wander the island and mind their own business until someone hits them. */
const SPAR: BotGoal = { kind: 'wander', spar: true };
let checkAt = 0;

const dummySpots = (m: Match): Poi[] => m.world.data.pois.filter((p) => p.kind === 'dummy');

/** The spot a dummy stands on: dummies take the spots in order of their ids. */
function spotFor(m: Match, f: Fighter): SpawnChoice | null {
  const spots = dummySpots(m);
  if (spots.length === 0) return null;
  let index = 0;
  for (const p of m.session.players.values()) if (p.fighter === DUMMY && p.id < f.id) index++;
  const s = spots[index % spots.length];
  const yaw = typeof s.data?.yaw === 'number' ? s.data.yaw : 0;
  return { pos: v3(s.x, m.sim.col.groundHeight(s.x, s.z, s.y + 2), s.z), yaw };
}

export const ROAM: ModeDef = {
  id: 'roam',
  name: 'Free roam',
  fill: 4,
  rules: { damageMode: 'health', pvp: true, respawnDelay: 4 },
  countdown: 0,
  hud: () => null,

  spawn(m, f) {
    return f.def.id === DUMMY ? spotFor(m, f) : null;
  },

  hostTick(m) {
    // keep one dummy per spot; they are host-run fighters that never act
    if (m.now < checkAt && checkAt - m.now < 5) return;
    checkAt = m.now + 2;
    if (!hasFighter(DUMMY)) return;
    const want = dummySpots(m).length;
    let have = 0;
    for (const p of m.session.players.values()) if (p.fighter === DUMMY) have++;
    if (have < want) m.session.addBot({ name: 'Training Dummy', fighter: DUMMY, team: 0 });
  },

  hostJoin(m, f) {
    if (f.def.id === DUMMY) {
      m.botGoal(f.id, { kind: 'idle' });
      const at = spotFor(m, f);
      if (at) m.sim.respawn(f, at.pos, at.yaw);
    } else if (f.isBot) {
      m.botGoal(f.id, SPAR);
    }
  },

  hostResume(m) {
    for (const f of m.sim.fighterList) if (f.isBot && f.local) m.botGoal(f.id, f.def.id === DUMMY ? { kind: 'idle' } : SPAR);
  },

  hostStart(m) {
    // back from another mode: the bots return to wandering and sparring
    for (const f of m.sim.fighterList) if (f.isBot && f.local && f.def.id !== DUMMY) m.botGoal(f.id, SPAR);
  },

  exit(m) {
    if (!m.isHost) return;
    for (const p of [...m.session.players.values()]) if (p.fighter === DUMMY) m.session.removeBot(p.id);
  },
};
