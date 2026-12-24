// Scramble: free-for-all on the Green. Six minutes or first to fifteen; the leader is marked and worth two.
//
// Public mode data (for the HUD and the renderer):
//   leader  id of the fighter leading alone, or -1 (draw the leader's glow on this fighter)
//   sudden  true once the clock ran out level: the next knock-out that breaks the tie wins
//   target  points that win at once
//   streak  { id: n }  knock-outs suffered in a row without scoring one
//   wind    { id: t }  session time each running Second Wind ends

import type { Match } from '../match';
import type { Fighter, ModeDef, ModeHud, SimEvents } from '../types';
import {
  dataNum, GoalBook, greenSpawns, isEnded, isPlayer, leadersText, nameOf, pickSpot, plural, restoreFighters, resultBanner, round2,
  scoreRows, soleLeader,
} from './shared';

export interface ScrambleConfig {
  /** Length of the match, seconds. */
  seconds: number;
  /** Points that win at once. */
  target: number;
  countdown: number;
  fill: number;
  /** Knock-outs in a row, without scoring one, that earn a Second Wind. */
  windStreak: number;
  windSeconds: number;
  /** Longest sudden death before the match is called level. */
  suddenSeconds: number;
}

export const SCRAMBLE_DEFAULTS: ScrambleConfig = {
  seconds: 360, target: 15, countdown: 5, fill: 4, windStreak: 3, windSeconds: 10, suddenSeconds: 120,
};

/** What a Second Wind gives. */
const WIND_MODS = { damage: 1.15, breathRegen: 1.6 } as const;
const NO_WIND = { damage: 1, breathRegen: 1 } as const;

interface HostState { goals: GoalBook; nextAt: number }
const hosts = new WeakMap<Match, HostState>();
const hostOf = (m: Match): HostState => {
  let h = hosts.get(m);
  if (!h) { h = { goals: new GoalBook(), nextAt: 0 }; hosts.set(m, h); }
  return h;
};

type Counts = Record<string, number>;
const counts = (x: unknown): Counts => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Counts) : {});

export function createScramble(config: Partial<ScrambleConfig> = {}): ModeDef {
  const cfg: ScrambleConfig = { ...SCRAMBLE_DEFAULTS, ...config };

  function finish(m: Match, winner: number): void {
    const score = m.scores.get(winner)?.score ?? 0;
    const headline = `${nameOf(m, winner)} wins the Scramble`;
    resultBanner(m, headline, plural(score, 'point'), (id) => id === winner);
    m.endMode(headline, plural(score, 'point'));
  }

  function timeUp(m: Match): void {
    const lead = soleLeader(m);
    if (lead >= 0) { finish(m, lead); return; }
    if (m.mode.data.sudden !== true) {
      m.setPhase('live', cfg.suddenSeconds);
      m.setData({ sudden: true });
      m.banner('Sudden death', 'The next knock-out that breaks the tie wins', 4, 'neutral');
      return;
    }
    const headline = `${leadersText(m)} share the Scramble`;
    resultBanner(m, headline, 'Level after sudden death');
    m.endMode(headline, 'Level after sudden death');
  }

  /** Bots hunt; Second Winds start on the respawn after the streak and end on time; the leader mark stays true. */
  function reconcile(m: Match, h: HostState): void {
    const now = m.now;
    const d = m.mode.data;
    const streak = counts(d.streak);
    const wind = counts(d.wind);
    let nextStreak: Counts | null = null;
    let nextWind: Counts | null = null;
    const list = m.sim.fighterList;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (!isPlayer(f)) continue;
      if (f.isBot && f.local && h.goals.needs(f.id, 'fight')) h.goals.set(m, f.id, 'fight', { kind: 'fight' });
      if (m.mode.phase !== 'live') continue;
      const until = wind[f.id];
      if (until !== undefined) {
        if (now >= until) {
          m.setMods(f.id, NO_WIND);
          nextWind ??= { ...wind };
          delete nextWind[f.id];
        }
      } else if ((streak[f.id] ?? 0) >= cfg.windStreak && f.alive) {
        m.setMods(f.id, WIND_MODS);
        m.toast(`Second Wind: you hit harder and catch your Breath faster for ${cfg.windSeconds} seconds`, 'good', f.id);
        nextWind ??= { ...wind };
        nextWind[f.id] = round2(now + cfg.windSeconds);
        nextStreak ??= { ...streak };
        delete nextStreak[f.id];
      }
    }
    // people who left take their entries with them
    for (const key in wind) {
      if (!m.sim.fighters.has(Number(key))) { nextWind ??= { ...wind }; delete nextWind[key]; }
    }
    const lead = m.mode.phase === 'live' ? soleLeader(m) : -1;
    const newLeader = lead !== dataNum(m, 'leader', -1);
    if (!nextWind && !nextStreak && !newLeader) return;
    const patch: Record<string, unknown> = {};
    if (nextWind) patch.wind = nextWind;
    if (nextStreak) patch.streak = nextStreak;
    if (newLeader) patch.leader = lead;
    m.setData(patch);
  }

  return {
    id: 'scramble',
    name: 'Scramble',
    fill: cfg.fill,
    rules: { damageMode: 'health', pvp: true, respawnDelay: 3 },
    countdown: cfg.countdown,

    exit(m) {
      hosts.delete(m);
      restoreFighters(m);
    },

    spawn: (m, f) => pickSpot(m, f, greenSpawns(m)),

    hud(m, me): ModeHud {
      const d = m.mode.data;
      const phase = m.mode.phase;
      const leader = dataNum(m, 'leader', -1);
      const sudden = d.sudden === true;
      const target = dataNum(m, 'target', cfg.target);
      let objective: string;
      if (phase === 'ended') {
        const top = soleLeader(m);
        objective = top >= 0 ? `${nameOf(m, top)} wins the Scramble.` : 'The Scramble ends level.';
      } else if (phase === 'starting') {
        objective = `Everyone for themselves: first to ${target} points.`;
      } else if (sudden) {
        objective = 'Sudden death: the next knock-out that breaks the tie wins.';
      } else if (leader >= 0 && me && leader === me.id) {
        objective = 'You lead: everyone is after you, and you are worth two.';
      } else if (leader >= 0) {
        objective = `Knock out ${nameOf(m, leader)} for two points.`;
      } else {
        objective = `Knock out anyone: first to ${target} points.`;
      }
      return {
        mode: 'scramble', name: 'Scramble', phase,
        timer: phase === 'ended' ? null : m.timeLeft(),
        scores: scoreRows(m, me),
        objective,
        round: sudden ? 'Sudden death' : `First to ${target}`,
        hint: 'The leader glows and is worth two. Three knock-outs in a row earn a Second Wind.',
      };
    },

    hostStart(m) {
      hostOf(m).goals.clear();
      m.setData({ leader: -1, sudden: false, target: cfg.target, streak: {}, wind: {} });
      m.respawnAll('');
    },

    hostResume(m) {
      const h = hostOf(m);
      h.goals.clear();
      h.nextAt = 0;
      // the bots were handed over as new fighters: give back the Second Winds that are still running
      const wind = counts(m.mode.data.wind);
      for (const key of Object.keys(wind)) {
        const f = m.sim.fighters.get(Number(key));
        if (f && f.local && wind[key] > m.now) m.setMods(f.id, WIND_MODS);
      }
    },

    hostLive(m) {
      m.setPhase('live', cfg.seconds);
      m.banner('Scramble!', `First to ${cfg.target} points`, 2, 'neutral');
    },

    hostTick(m) {
      const now = m.now;
      const mode = m.mode;
      if (mode.phase === 'live' && mode.t1 !== null && now >= mode.t1) {
        timeUp(m);
        if (isEnded(m)) return;
      }
      const h = hostOf(m);
      if (now >= h.nextAt) {
        h.nextAt = now + 0.25;
        reconcile(m, h);
      }
    },

    hostKo(m, ko: SimEvents['ko']) {
      const d = m.mode.data;
      const victim: Fighter = ko.victim;
      const killer = ko.killer && ko.killer !== victim && isPlayer(ko.killer) ? ko.killer : null;
      if (!isPlayer(victim)) return;
      const leaderBefore = dataNum(m, 'leader', -1);
      const streak: Counts = { ...counts(d.streak) };
      streak[victim.id] = (streak[victim.id] ?? 0) + 1;
      if (killer) {
        delete streak[killer.id];
        const worth = victim.id === leaderBefore ? 2 : 1;
        m.addScore(killer.id, worth);
        if (worth === 2) m.toast(`${killer.name} toppled the leader for two points`, 'good');
      }
      const lead = soleLeader(m);
      const patch: Record<string, unknown> = { streak };
      if (lead !== leaderBefore) {
        patch.leader = lead;
        if (lead >= 0) m.toast(`${nameOf(m, lead)} takes the lead and is now worth two`, 'info');
      }
      m.setData(patch);
      if (!killer) return;
      const target = dataNum(m, 'target', cfg.target);
      if ((m.scores.get(killer.id)?.score ?? 0) >= target) finish(m, killer.id);
      else if (d.sudden === true && lead >= 0) finish(m, lead);
    },

    hostJoin(m, f) { hostOf(m).goals.forget(f.id); },
    hostLeave(m, id) { hostOf(m).goals.forget(id); },
  };
}

export const SCRAMBLE: ModeDef = createScramble();
