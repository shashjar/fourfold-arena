// The end-of-match ceremony: standings plus a handful of awards chosen from what actually happened.

import type { FighterStats } from '../../sim/types';
import type { AwardCard, AwardsData, StandingRow } from '../../ui/api';
import type { Match } from './match';
import { AWARDS_SECONDS } from './match';

interface Candidate {
  title: string;
  /** The statistic that earns it. */
  key: keyof FighterStats;
  /** Smallest value worth an award. */
  min: number;
  text: (v: number) => string;
}

const secs = (v: number): string => `${Math.round(v)} s`;

const CANDIDATES: readonly Candidate[] = [
  { title: 'Heavy Hand', key: 'damageDealt', min: 150, text: (v) => `${Math.round(v)} damage dealt` },
  { title: 'Long Way Down', key: 'longestLaunch', min: 12, text: (v) => `launched someone ${Math.round(v)} m` },
  { title: 'Turncoat', key: 'turns', min: 2, text: (v) => `${Math.round(v)} attacks Turned` },
  { title: 'Brick Wall', key: 'blocked', min: 120, text: (v) => `${Math.round(v)} damage blocked` },
  { title: 'Slow Roast', key: 'burnTime', min: 8, text: (v) => `${secs(v)} on fire` },
  { title: 'Cold Shoulder', key: 'frozenTime', min: 3, text: (v) => `${secs(v)} frozen solid` },
  { title: 'Frequent Flyer', key: 'airTime', min: 25, text: (v) => `${secs(v)} in the air` },
  { title: 'Field Medic', key: 'healing', min: 60, text: (v) => `${Math.round(v)} health restored` },
  { title: 'Mason', key: 'constructsBuilt', min: 4, text: (v) => `${Math.round(v)} things built` },
  { title: 'Wrecker', key: 'constructsBroken', min: 3, text: (v) => `${Math.round(v)} things broken` },
  { title: 'Punching Bag', key: 'damageTaken', min: 250, text: (v) => `${Math.round(v)} damage soaked up` },
  { title: 'Own Worst Enemy', key: 'selfKos', min: 2, text: (v) => `knocked themselves out ${Math.round(v)} times` },
  { title: 'Wanderer', key: 'distance', min: 400, text: (v) => `${Math.round(v)} m on foot` },
  { title: 'Otter', key: 'swimTime', min: 15, text: (v) => `${secs(v)} swimming` },
  { title: 'Showstopper', key: 'ultsUsed', min: 2, text: (v) => `${Math.round(v)} ultimates` },
];

/** Host: build the ceremony from the scores and everyone's statistics. */
export function buildAwards(
  m: Match,
  head: { headline: string; highlight?: string },
  reported: ReadonlyMap<number, Record<string, number>>,
): AwardsData {
  const me = -1; // the host sends one result to everyone; each client marks its own rows
  const order = m.ranking().filter((id) => {
    const f = m.sim.fighters.get(id);
    return !!f && !f.def.hidden;
  });
  const standings: StandingRow[] = order.map((id, i) => {
    const f = m.sim.fighters.get(id)!;
    const r = m.scores.get(id);
    return { place: i + 1, name: f.name, fighterId: f.def.id, score: r?.score ?? 0, kos: r?.kos ?? 0, deaths: r?.deaths ?? 0, me: id === me };
  });

  // The owner's own counters are the truth for what only it sees; the host's cover the rest.
  const stat = (id: number, key: keyof FighterStats): number => {
    const mine = m.sim.fighters.get(id)?.stats[key] ?? 0;
    const theirs = reported.get(id)?.[key] ?? 0;
    return Math.max(mine, theirs);
  };

  const awards: AwardCard[] = [];
  const holders = new Set<number>();
  for (const c of CANDIDATES) {
    if (awards.length >= 4) break;
    let best = -1;
    let bestV = c.min;
    for (const id of order) {
      const v = stat(id, c.key);
      if (v >= bestV && !holders.has(id)) { bestV = v; best = id; }
    }
    if (best < 0) continue;
    const f = m.sim.fighters.get(best)!;
    holders.add(best);
    awards.push({ playerId: best, name: f.name, fighterId: f.def.id, title: c.title, stat: c.text(bestV) });
  }

  const data: AwardsData = {
    modeName: m.modeDef.name,
    headline: head.headline,
    awards,
    standings,
    seconds: AWARDS_SECONDS,
    roomCode: m.session.room,
  };
  if (head.highlight !== undefined) data.highlight = head.highlight;
  return data;
}
