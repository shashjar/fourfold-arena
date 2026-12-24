// Colossus: one fighter is made huge and everyone else hunts them. Only the Colossus scores (a point per
// knock-out); whoever lands the final blow on the Colossus becomes it. First to twelve, or most at eight minutes.
//
// Public mode data (for the HUD and the renderer):
//   colossus  id of the current Colossus, or -1 before the first is chosen
//   sudden    true once the clock ran out level: the next point that breaks the tie wins
//   target    points that win at once
// Teams while live: the Colossus is team 1, the hunters are team 2.
//
// What makes a Colossus (bigger body, triple health, less knockback taken, slower cooldowns) is applied by every
// client from `colossus` alone, so late joiners and a new host need nothing else to get it right.

import type { Match } from '../match';
import type { ModeDef, ModeHud, SimEvents } from '../types';
import {
  clearTeams, dataNum, GoalBook, greenSpawns, isEnded, isPlayer, leadersText, nameOf, pickSpot, plural, randomPlayer, restoreFighters,
  resultBanner, scoreRows, soleLeader,
} from './shared';

export interface ColossusConfig {
  /** Length of the match, seconds. */
  seconds: number;
  /** Points that win at once. */
  target: number;
  countdown: number;
  fill: number;
  /** Longest sudden death before the match is called level. */
  suddenSeconds: number;
  /** Body scale of the Colossus (the snapshot carries quarter steps up to 1.75). */
  scale: number;
  /** Multiplier on the fighter's own health. */
  health: number;
  knockTaken: number;
  /** Multiplier on cooldown lengths. */
  cooldown: number;
}

export const COLOSSUS_DEFAULTS: ColossusConfig = {
  seconds: 480, target: 12, countdown: 5, fill: 4, suddenSeconds: 120, scale: 1.75, health: 3, knockTaken: 0.4, cooldown: 1.3,
};

export const COLOSSUS_TEAM = 1;
export const HUNTER_TEAM = 2;

interface HostState { goals: GoalBook; nextAt: number }
const hosts = new WeakMap<Match, HostState>();
const hostOf = (m: Match): HostState => {
  let h = hosts.get(m);
  if (!h) { h = { goals: new GoalBook(), nextAt: 0 }; hosts.set(m, h); }
  return h;
};

/** Per client: the Colossus this client last saw, to notice a change of hands. */
const seen = new WeakMap<Match, { id: number }>();

export function createColossus(config: Partial<ColossusConfig> = {}): ModeDef {
  const cfg: ColossusConfig = { ...COLOSSUS_DEFAULTS, ...config };

  const current = (m: Match): number => (m.mode.phase === 'starting' ? -1 : dataNum(m, 'colossus', -1));

  function crown(m: Match, id: number): void {
    const f = m.sim.fighters.get(id);
    if (!f) return;
    const prev = dataNum(m, 'colossus', -1);
    if (prev >= 0 && prev !== id) m.setTeam(prev, HUNTER_TEAM);
    m.setTeam(id, COLOSSUS_TEAM);
    m.setData({ colossus: id });
    for (const p of m.session.players.values()) {
      if (p.isBot) continue;
      if (p.id === id) m.banner('You are the Colossus', 'Knock out the hunters: only you can score', 3.5, 'win', id);
      else m.banner(`${f.name} is the Colossus`, 'Bring them down: the final blow takes their place', 3.5, 'neutral', p.id);
    }
  }

  function finish(m: Match, winner: number): void {
    const score = m.scores.get(winner)?.score ?? 0;
    const headline = `${nameOf(m, winner)} stands tallest`;
    const detail = `${plural(score, 'knock-out')} as the Colossus`;
    resultBanner(m, headline, detail, (id) => id === winner);
    m.endMode(headline, detail);
  }

  function timeUp(m: Match): void {
    const lead = soleLeader(m);
    if (lead >= 0) { finish(m, lead); return; }
    if (m.mode.data.sudden !== true) {
      m.setPhase('live', cfg.suddenSeconds);
      m.setData({ sudden: true });
      m.banner('Sudden death', 'The next point that breaks the tie wins', 4, 'neutral');
      return;
    }
    const headline = `${leadersText(m)} stand level`;
    resultBanner(m, headline, 'Nobody could break the tie');
    m.endMode(headline, 'Nobody could break the tie');
  }

  /** There is always a Colossus while the mode is live, everyone is on the right side, and the bots hunt. */
  function reconcile(m: Match, h: HostState): void {
    const live = m.mode.phase === 'live';
    let c = dataNum(m, 'colossus', -1);
    if (live) {
      const holder = m.sim.fighters.get(c);
      if (!holder || !isPlayer(holder)) {
        const next = randomPlayer(m);
        if (next) {
          if (c >= 0) m.toast('The Colossus left: a new one rises', 'info');
          crown(m, next.id);
          c = next.id;
        }
      }
    }
    const list = m.sim.fighterList;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (!isPlayer(f)) continue;
      if (live) m.setTeam(f.id, f.id === c ? COLOSSUS_TEAM : HUNTER_TEAM);
      if (f.isBot && f.local && h.goals.needs(f.id, 'fight')) h.goals.set(m, f.id, 'fight', { kind: 'fight' });
    }
  }

  return {
    id: 'colossus',
    name: 'Colossus',
    fill: cfg.fill,
    rules: { damageMode: 'health', pvp: true, respawnDelay: 3 },
    countdown: cfg.countdown,

    enter(m) {
      seen.set(m, { id: -1 });
    },

    exit(m) {
      hosts.delete(m);
      seen.delete(m);
      restoreFighters(m);
      clearTeams(m);
    },

    tick(m) {
      const c = current(m);
      const list = m.sim.fighterList;
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        if (!isPlayer(f)) continue;
        const big = f.id === c;
        const hp = big ? Math.round(f.def.maxHp * cfg.health) : f.def.maxHp;
        if (f.maxHp !== hp) {
          f.maxHp = hp;
          if (f.hp > hp) f.hp = hp;
        }
        if (!f.local) continue;
        const mods = f.mods;
        if (big) {
          mods.scale = cfg.scale; mods.knockTaken = cfg.knockTaken; mods.cooldown = cfg.cooldown;
        } else if (mods.scale !== 1 || mods.knockTaken !== 1 || mods.cooldown !== 1) {
          mods.scale = 1; mods.knockTaken = 1; mods.cooldown = 1;
        }
      }
      // a fighter of ours that has just become the Colossus grows into its full health
      let st = seen.get(m);
      if (!st) { st = { id: -1 }; seen.set(m, st); }
      if (st.id !== c) {
        st.id = c;
        const f = m.sim.fighters.get(c);
        if (f && f.local && f.alive) f.hp = f.maxHp;
      }
    },

    spawn: (m, f) => pickSpot(m, f, greenSpawns(m)),

    hud(m, me): ModeHud {
      const phase = m.mode.phase;
      const c = current(m);
      const sudden = m.mode.data.sudden === true;
      const target = dataNum(m, 'target', cfg.target);
      let objective: string;
      if (phase === 'ended') {
        const top = soleLeader(m);
        objective = top >= 0 ? `${nameOf(m, top)} stands tallest.` : 'Nobody stands tallest.';
      } else if (phase === 'starting' || c < 0) {
        objective = 'One of you is about to become the Colossus: only the Colossus scores.';
      } else if (sudden) {
        objective = 'Sudden death: the next point that breaks the tie wins.';
      } else if (me && me.id === c) {
        objective = 'You are the Colossus: knock out hunters to score.';
      } else {
        objective = `Bring down ${nameOf(m, c)}: the final blow makes you the Colossus.`;
      }
      const hud: ModeHud = {
        mode: 'colossus', name: 'Colossus', phase,
        timer: phase === 'ended' ? null : m.timeLeft(),
        scores: scoreRows(m, me),
        objective,
        round: sudden ? 'Sudden death' : c >= 0 ? `Colossus: ${nameOf(m, c)}` : `First to ${target}`,
        hint: `The Colossus is huge and has triple health, but only it can score. First to ${target}.`,
      };
      return hud;
    },

    hostStart(m) {
      hostOf(m).goals.clear();
      m.setData({ colossus: -1, sudden: false, target: cfg.target });
      m.respawnAll('');
    },

    hostResume(m) {
      const h = hostOf(m);
      h.goals.clear();
      h.nextAt = 0;
      // a bot Colossus was handed over as a new fighter with ordinary health
      const f = m.sim.fighters.get(current(m));
      if (f && f.local && f.isBot) m.setMods(f.id, { hp: Math.round(f.def.maxHp * cfg.health), heal: 1 });
    },

    hostLive(m) {
      m.setPhase('live', cfg.seconds);
      const first = randomPlayer(m);
      if (first) crown(m, first.id);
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
      const victim = ko.victim;
      if (!isPlayer(victim)) return;
      const c = dataNum(m, 'colossus', -1);
      const killer = ko.killer && ko.killer !== victim && isPlayer(ko.killer) ? ko.killer : null;
      if (victim.id === c) {
        const next = killer ?? randomPlayer(m, c);
        if (!next) return;
        m.toast(killer ? `${killer.name} felled the Colossus` : `${victim.name} fell: the Colossus passes on`, 'info');
        crown(m, next.id);
        return;
      }
      if (!killer || killer.id !== c) return;
      m.addScore(c, 1);
      const target = dataNum(m, 'target', cfg.target);
      if ((m.scores.get(c)?.score ?? 0) >= target) { finish(m, c); return; }
      if (m.mode.data.sudden === true) {
        const lead = soleLeader(m);
        if (lead >= 0) finish(m, lead);
      }
    },

    hostJoin(m, f) { hostOf(m).goals.forget(f.id); },

    hostLeave(m, id) {
      const h = hostOf(m);
      h.goals.forget(id);
      h.nextAt = 0; // if that was the Colossus, the next tick finds a new one
    },
  };
}

export const COLOSSUS: ModeDef = createColossus();
