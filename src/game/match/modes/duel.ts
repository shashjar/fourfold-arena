// Duel Ring: two duellists in the hub's ring, best of three rounds of 45 seconds. Everyone else stands at the
// ring's edge: they cannot hurt, be hurt or step in, but they can cheer. Leaving the ring (or being knocked
// out) loses the round; at time-up the duellist with more health takes it. The winner of a set stays and the
// next challenger steps in, until everyone has had a turn (or five sets).
//
// Public mode data (for the HUD and the renderer):
//   ring    [x, y, z, radius] of the ring floor
//   stage   '' before the first set · 'wait' (no opponent yet) · 'intro' · 'fight' · 'gap' (between rounds / sets)
//           · 'over'
//   until   session time the stage ends (0 = open)
//   a, b    ids of the two duellists (-1 = none); teams: a = 1, b = 2, spectators = 9
//   wins    [rounds won by a, rounds won by b] in this set
//   round   number of the round being fought; set = number of the set
//   next    in 'gap': the round that follows, or 0 when a new set (or the end) follows
//   holder  id of the winner of the last finished set (-1 = none): the one who "holds the ring"
//   played  ids of everyone who has duelled
//   replays level rounds fought again in this set (after the first, a level round is tossed for)
//   note    the last result, as a sentence
// Score = sets won, plus one for holding the ring when the match ends.
//
// Props: 1…12 = boundary posts, look 'marker': thin glowing posts (not solid) standing on the line a duellist
// must not cross (the ring's radius plus the margin). They burn brighter (`glow`) while a round is being fought.

import { yawFromDir } from '../../../core/math';
import type { Vec3 } from '../../../core/math';
import { Status } from '../../../sim/types';
import type { SpawnPoint } from '../../../world/api';
import type { Match } from '../match';
import type { Fighter, ModeDef, ModeHud, SpawnChoice } from '../types';
import {
  clearTeams, cssColor, dataList, dataNum, dataStr, dataVec, duelRingPlace, GoalBook, hubPlace, isEnded, isPlayer, nameOf, playersInOrder,
  plural, restoreFighters, resultBanner, ringSpots, round2, scoreRows, standableY,
} from './shared';

export interface DuelConfig {
  /** Rounds in a set (best of). */
  rounds: number;
  roundSeconds: number;
  /** Seconds the duellists face each other before a round. */
  introSeconds: number;
  /** Seconds between rounds. */
  gapSeconds: number;
  /** Most sets in one match. */
  maxSets: number;
  countdown: number;
  fill: number;
  /** How long to wait for an opponent before giving up, seconds. */
  waitSeconds: number;
  /** A duellist this far outside the ring's radius has left it, metres. */
  margin: number;
  /** Level rounds a set fights again; after that a level round is settled by the toss of a coin. */
  replays: number;
}

export const DUEL_DEFAULTS: DuelConfig = {
  rounds: 3, roundSeconds: 45, introSeconds: 3, gapSeconds: 3, maxSets: 5, countdown: 5, fill: 2, waitSeconds: 20, margin: 0.9,
  replays: 1,
};

export const DUEL_TEAM_A = 1;
export const DUEL_TEAM_B = 2;
export const SPECTATOR_TEAM = 9;
const POST_PROP = 1;
const POSTS = 12;
const POST_DIM = 0.35;
const POST_LIT = 0.9;

/** Spectators stand this far outside the ring, and are moved back out when they come closer than KEEP_OUT. */
const SPECTATOR_GAP = 2.6;
const KEEP_OUT = 1.3;

interface HostState { goals: GoalBook; nextAt: number }
const hosts = new WeakMap<Match, HostState>();
const hostOf = (m: Match): HostState => {
  let h = hosts.get(m);
  if (!h) { h = { goals: new GoalBook(), nextAt: 0 }; hosts.set(m, h); }
  return h;
};

/** Per client: which of its fighters it has already put at the ring's edge, and the places to stand there. */
interface ClientState { placed: Set<number>; guardAt: number; spots: SpawnPoint[] | null; lit: boolean }
const clients = new WeakMap<Match, ClientState>();
const clientOf = (m: Match): ClientState => {
  let c = clients.get(m);
  if (!c) { c = { placed: new Set(), guardAt: 0, spots: null, lit: false }; clients.set(m, c); }
  return c;
};

const scratch: Vec3 = { x: 0, y: 0, z: 0 };

const isDuelStage = (stage: string): boolean => stage === 'intro' || stage === 'fight' || stage === 'gap';

/** The bearing from the ring toward the Green (spectators stand on that side; the duellists start across it). */
function hubBearing(m: Match, ring: number[]): number {
  const hub = hubPlace(m);
  const dx = hub.x - ring[0], dz = hub.z - ring[2];
  return Math.hypot(dx, dz) < 1 ? 0 : Math.atan2(dx, dz);
}

function spectatorSpots(m: Match, st: ClientState, ring: number[]): SpawnPoint[] {
  if (st.spots) return st.spots;
  const [cx, cy, cz, r] = ring;
  const bearing = hubBearing(m, ring);
  const sweep = 3.5; // 100° either side of the way to the Green
  let spots = [
    ...ringSpots(m, cx, cy, cz, r + SPECTATOR_GAP, 16, 'spectator', bearing - sweep / 2, sweep, 1.6),
    ...ringSpots(m, cx, cy, cz, r + SPECTATOR_GAP + 1.8, 16, 'spectator', bearing - sweep / 2 + sweep / 32, sweep, 1.6),
  ];
  if (spots.length === 0) spots = ringSpots(m, cx, cy, cz, r + SPECTATOR_GAP, 24, 'spectator', 0, Math.PI * 2, 3);
  if (spots.length === 0) {
    const x = cx + Math.sin(bearing) * (r + SPECTATOR_GAP), z = cz + Math.cos(bearing) * (r + SPECTATOR_GAP);
    spots = [{ x, y: m.sim.col.groundHeight(x, z, cy + 1), z, yaw: yawFromDir(cx - x, cz - z), group: 'spectator' }];
  }
  st.spots = spots;
  return spots;
}

/** Where a duellist starts a round: half-way out from the middle, the two facing each other. */
function duelSpot(m: Match, ring: number[], side: number): SpawnChoice {
  const [cx, cy, cz, r] = ring;
  const a = hubBearing(m, ring) + (side === 0 ? Math.PI / 2 : -Math.PI / 2);
  const x = cx + Math.sin(a) * r * 0.5, z = cz + Math.cos(a) * r * 0.5;
  const y = m.sim.col.groundHeight(x, z, cy + 1);
  return { pos: { x, y: Math.abs(y - cy) < 1.5 ? y : cy, z }, yaw: yawFromDir(cx - x, cz - z) };
}

export function createDuel(config: Partial<DuelConfig> = {}): ModeDef {
  const cfg: DuelConfig = { ...DUEL_DEFAULTS, ...config };
  const need = Math.floor(cfg.rounds / 2) + 1;

  // ---- host: the set and round machine -------------------------------------

  /** Who fights the next set: the holder against the next player who has not duelled, or two fresh players. */
  function choosePair(m: Match): [number, number] | null {
    if (dataNum(m, 'set', 0) >= cfg.maxSets) return null;
    const played = dataList(m, 'played');
    const holder = dataNum(m, 'holder', -1);
    const all = playersInOrder(m);
    const fresh = all.filter((f) => f.id !== holder && !played.includes(f.id));
    if (all.some((f) => f.id === holder)) return fresh.length > 0 ? [holder, fresh[0].id] : null;
    return fresh.length >= 2 ? [fresh[0].id, fresh[1].id] : null;
  }

  function startRound(m: Match, round: number, extra?: Record<string, unknown>): void {
    const ring = dataVec(m, 'ring', 4);
    if (!ring) return;
    m.setRules({ pvp: false });
    m.clearEntities();
    m.setData({ ...extra, stage: 'intro', until: round2(m.now + cfg.introSeconds), round, next: 0 });
    const a = dataNum(m, 'a', -1), b = dataNum(m, 'b', -1);
    m.respawn(a, duelSpot(m, ring, 0), true);
    m.respawn(b, duelSpot(m, ring, 1), true);
    m.banner(`Round ${round}`, `${nameOf(m, a)} against ${nameOf(m, b)}`, cfg.introSeconds, 'neutral');
  }

  function finish(m: Match): void {
    const holder = dataNum(m, 'holder', -1);
    const f = m.sim.fighters.get(holder);
    m.setData({ stage: 'over', until: 0, a: -1, b: -1, next: 0 });
    if (f) {
      const sets = m.scores.get(holder)?.score ?? 0;
      m.addScore(holder, 1);
      const headline = `${f.name} holds the Duel Ring`;
      const detail = `${plural(sets, 'set')} won`;
      resultBanner(m, headline, detail, (id) => id === holder);
      m.endMode(headline, detail);
    } else {
      const headline = dataNum(m, 'set', 0) === 0 ? 'No challenger came to the Duel Ring' : 'The Duel Ring stands empty';
      resultBanner(m, headline, undefined);
      m.endMode(headline);
    }
  }

  /** Start the next set if there is one to fight; otherwise wait for an opponent (before the first) or finish. */
  function advance(m: Match): void {
    const pair = choosePair(m);
    if (pair) {
      startRound(m, 1, { a: pair[0], b: pair[1], wins: [0, 0], set: dataNum(m, 'set', 0) + 1, replays: 0, note: '' });
    } else if (dataNum(m, 'set', 0) === 0) {
      if (dataStr(m, 'stage') !== 'wait') m.setData({ stage: 'wait', until: round2(m.now + cfg.waitSeconds), a: -1, b: -1 });
      else if (m.now >= dataNum(m, 'until', 0)) finish(m);
    } else {
      finish(m);
    }
  }

  /** Tell everyone how a round or set went: good news for the winner, bad for the loser, plain for the crowd. */
  function announce(m: Match, title: string, subtitle: string, winner: number, loser: number): void {
    for (const p of m.session.players.values()) {
      if (p.isBot) continue;
      m.banner(title, subtitle, 2.6, p.id === winner ? 'win' : p.id === loser ? 'loss' : 'neutral', p.id);
    }
  }

  function endSet(m: Match, side: number, wins: number[], how: string): void {
    const a = dataNum(m, 'a', -1), b = dataNum(m, 'b', -1);
    const winner = side === 0 ? a : b, loser = side === 0 ? b : a;
    const played = dataList(m, 'played');
    for (const id of [a, b]) if (id >= 0 && !played.includes(id)) played.push(id);
    m.setRules({ pvp: false });
    m.addScore(winner, 1);
    const note = `${nameOf(m, winner)} wins the set ${how}`;
    m.setData({ stage: 'gap', until: round2(m.now + cfg.gapSeconds + 1), wins, next: 0, holder: winner, played, note });
    announce(m, `${nameOf(m, winner)} wins the set`, how, winner, loser);
  }

  /** `side` 0 or 1 took the round; -1 = nobody did: it is fought again, or (the second time in a set) tossed for. */
  function endRound(m: Match, side: number, how: string): void {
    const round = dataNum(m, 'round', 1);
    const wins = dataList(m, 'wins');
    while (wins.length < 2) wins.push(0);
    const a = dataNum(m, 'a', -1), b = dataNum(m, 'b', -1);
    if (side < 0) {
      const replays = dataNum(m, 'replays', 0);
      if (replays < cfg.replays) {
        m.setRules({ pvp: false });
        m.setData({
          stage: 'gap', until: round2(m.now + cfg.gapSeconds), next: round, replays: replays + 1,
          note: `${how}: round ${round} is fought again`,
        });
        m.banner(how, 'The round is fought again', 2.6, 'neutral');
        return;
      }
      side = m.random() < 0.5 ? 0 : 1;
      how = 'on the toss of a coin';
    }
    wins[side]++;
    if (wins[side] >= need) {
      endSet(m, side, wins, `${wins[side]}–${wins[1 - side]}`);
      return;
    }
    const winner = side === 0 ? a : b, loser = side === 0 ? b : a;
    m.setRules({ pvp: false });
    m.setData({
      stage: 'gap', until: round2(m.now + cfg.gapSeconds), wins, next: round + 1,
      note: `${nameOf(m, winner)} takes round ${round} ${how}`,
    });
    announce(m, `${nameOf(m, winner)} takes round ${round}`, how, winner, loser);
  }

  /** While a round is fought: has somebody been knocked out, left the ring, or has the clock run out? */
  function judge(m: Match): void {
    const ring = dataVec(m, 'ring', 4);
    const fa = m.sim.fighters.get(dataNum(m, 'a', -1)), fb = m.sim.fighters.get(dataNum(m, 'b', -1));
    if (!ring || !fa || !fb) return;
    const downA = !fa.alive, downB = !fb.alive;
    if (downA || downB) {
      endRound(m, downA && downB ? -1 : downA ? 1 : 0, downA && downB ? 'Both down' : 'by knock-out');
      return;
    }
    const outA = isOut(fa, ring), outB = isOut(fb, ring);
    if (outA || outB) {
      endRound(m, outA && outB ? -1 : outA ? 1 : 0, outA && outB ? 'Both out' : 'by ring-out');
      return;
    }
    if (m.now >= dataNum(m, 'until', 0)) {
      const ha = fa.hp / Math.max(1, fa.maxHp), hb = fb.hp / Math.max(1, fb.maxHp);
      if (Math.abs(ha - hb) < 0.005) endRound(m, -1, 'Dead heat');
      else endRound(m, ha > hb ? 0 : 1, 'on health');
    }
  }

  function isOut(f: Fighter, ring: number[]): boolean {
    const p = f.body.pos;
    return Math.hypot(p.x - ring[0], p.z - ring[2]) > ring[3] + cfg.margin || p.y < ring[1] - 2.5;
  }

  /** Teams and bot goals follow the roles. */
  function reconcile(m: Match, h: HostState): void {
    const ring = dataVec(m, 'ring', 4);
    const duelling = m.mode.phase === 'live' && isDuelStage(dataStr(m, 'stage'));
    const a = duelling ? dataNum(m, 'a', -1) : -1, b = duelling ? dataNum(m, 'b', -1) : -1;
    const list = m.sim.fighterList;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (!isPlayer(f)) continue;
      const duellist = f.id === a || f.id === b;
      m.setTeam(f.id, f.id === a ? DUEL_TEAM_A : f.id === b ? DUEL_TEAM_B : SPECTATOR_TEAM);
      if (!f.isBot || !f.local) continue;
      if (duellist && ring) {
        if (h.goals.needs(f.id, 'duel')) {
          h.goals.set(m, f.id, 'duel', { kind: 'hold', pos: { x: ring[0], y: ring[1], z: ring[2] }, radius: Math.max(2, ring[3] - 2) });
        }
      } else if (h.goals.needs(f.id, 'idle')) {
        h.goals.set(m, f.id, 'idle', { kind: 'idle' });
      }
    }
  }

  return {
    id: 'duel',
    name: 'Duel Ring',
    fill: cfg.fill,
    rules: { damageMode: 'health', pvp: true, respawnDelay: -1, hpRegen: false },
    countdown: cfg.countdown,

    enter(m) {
      clients.set(m, { placed: new Set(), guardAt: 0, spots: null, lit: false });
    },

    exit(m) {
      hosts.delete(m);
      clients.delete(m);
      restoreFighters(m);
      clearTeams(m);
    },

    tick(m) {
      const ring = dataVec(m, 'ring', 4);
      if (!ring) return;
      const st = clientOf(m);
      const phase = m.mode.phase;
      const duelling = phase === 'live' && isDuelStage(dataStr(m, 'stage'));
      const a = duelling ? dataNum(m, 'a', -1) : -1, b = duelling ? dataNum(m, 'b', -1) : -1;
      const now = m.now;
      const guard = now >= st.guardAt;
      if (guard) st.guardAt = now + 0.4;
      if (!m.props.has(POST_PROP)) {
        st.lit = false;
        const line = ring[3] + cfg.margin;
        for (let i = 0; i < POSTS; i++) {
          const angle = (i / POSTS) * Math.PI * 2;
          const x = ring[0] + Math.sin(angle) * line, z = ring[2] + Math.cos(angle) * line;
          const ground = m.sim.col.groundHeight(x, z, ring[1] + 1);
          m.addProp({
            id: POST_PROP + i, shape: 'cyl', x, y: Math.abs(ground - ring[1]) < 1.5 ? ground : ring[1], z, sx: 0.14, sy: 1.1, sz: 0.14,
            yaw: 0, color: 0xffd27a, glow: POST_DIM, solid: false, look: 'marker',
          });
        }
      }
      const lit = phase === 'live' && dataStr(m, 'stage') === 'fight';
      if (lit !== st.lit) {
        st.lit = lit;
        for (let i = 0; i < POSTS; i++) m.changeProp(POST_PROP + i, { glow: lit ? POST_LIT : POST_DIM });
      }
      const list = m.sim.fighterList;
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        if (!f.local || !isPlayer(f)) continue;
        if (f.id === a || f.id === b) { st.placed.delete(f.id); continue; }
        // a spectator: brought to the ring's edge once (and whenever down), then kept harmless, unharmed and out
        if (!f.alive || !st.placed.has(f.id)) {
          st.placed.add(f.id);
          const spots = spectatorSpots(m, st, ring);
          const s = spots[f.id % spots.length];
          scratch.x = s.x; scratch.y = s.y; scratch.z = s.z;
          m.sim.respawn(f, scratch, s.yaw);
          continue;
        }
        if (phase === 'ended') continue;
        if (f.staggerUntil < now + 0.3) f.staggerUntil = now + 0.6;
        if (guard) m.sim.addStatus(f, f, Status.Invulnerable, 1);
        const dx = f.body.pos.x - ring[0], dz = f.body.pos.z - ring[2];
        const dist = Math.hypot(dx, dz);
        if (dist >= ring[3] + KEEP_OUT) continue;
        const out = ring[3] + SPECTATOR_GAP;
        const x = dist > 0.01 ? ring[0] + (dx / dist) * out : ring[0] + out;
        const z = dist > 0.01 ? ring[2] + (dz / dist) * out : ring[2];
        const y = standableY(m, x, z, ring[1], 1.6);
        if (Number.isNaN(y)) {
          const spots = spectatorSpots(m, st, ring);
          const s = spots[f.id % spots.length];
          scratch.x = s.x; scratch.y = s.y; scratch.z = s.z;
        } else {
          scratch.x = x; scratch.y = y; scratch.z = z;
        }
        m.sim.teleport(f, scratch, true);
      }
    },

    hud(m, me): ModeHud {
      const phase = m.mode.phase;
      const stage = dataStr(m, 'stage');
      const now = m.now;
      const a = dataNum(m, 'a', -1), b = dataNum(m, 'b', -1);
      const fa = m.sim.fighters.get(a), fb = m.sim.fighters.get(b);
      const wins = dataList(m, 'wins');
      const until = dataNum(m, 'until', 0);
      const set = dataNum(m, 'set', 0), round = dataNum(m, 'round', 0);
      const note = dataStr(m, 'note');
      const mine = !!me && (me.id === a || me.id === b);

      let objective: string;
      if (phase === 'ended') {
        const holder = m.sim.fighters.get(dataNum(m, 'holder', -1));
        objective = holder ? `${holder.name} holds the Duel Ring.` : 'The Duel Ring stands empty.';
      } else if (phase === 'starting' || stage === '') {
        objective = 'Two duellists meet in the ring: everyone else watches from its edge.';
      } else if (stage === 'wait' || !fa || !fb) {
        objective = 'Waiting for a challenger.';
      } else if (stage === 'gap') {
        objective = note ? `${note}.` : 'Catch your breath.';
      } else if (mine) {
        const other = me!.id === a ? fb.name : fa.name;
        objective = stage === 'intro' ? `Get ready: you face ${other}.` : `Knock out ${other} or drive them out of the ring.`;
      } else {
        objective = `${fa.name} against ${fb.name}: watch from the edge and cheer.`;
      }

      const hud: ModeHud = {
        mode: 'duel', name: 'Duel Ring', phase,
        timer: phase === 'starting' ? m.timeLeft()
          : phase === 'live' && (stage === 'fight' || stage === 'intro' || stage === 'wait') ? Math.max(0, until - now) : null,
        scores: fa && fb && phase !== 'ended'
          ? [
            { label: fa.name, value: String(wins[0] ?? 0), color: cssColor(fa.def.colors[0]), me: !!me && me.id === a, lead: (wins[0] ?? 0) > (wins[1] ?? 0) },
            { label: fb.name, value: String(wins[1] ?? 0), color: cssColor(fb.def.colors[0]), me: !!me && me.id === b, lead: (wins[1] ?? 0) > (wins[0] ?? 0) },
          ]
          : scoreRows(m, me),
        objective,
        hint: `Best of ${cfg.rounds} rounds of ${cfg.roundSeconds} seconds. Step out of the ring and the round is lost.`,
      };
      if (set > 0 && round > 0) hud.round = set > 1 ? `Set ${set} · Round ${round} of ${cfg.rounds}` : `Round ${round} of ${cfg.rounds}`;
      return hud;
    },

    hostStart(m) {
      hostOf(m).goals.clear();
      const p = duelRingPlace(m);
      m.setData({
        ring: [round2(p.x), round2(p.y), round2(p.z), round2(p.r)],
        stage: '', until: 0, a: -1, b: -1, wins: [0, 0], round: 0, set: 0, next: 0, holder: -1, played: [], note: '',
      });
    },

    hostResume(m) {
      const h = hostOf(m);
      h.goals.clear();
      h.nextAt = 0;
      // the bots were handed over as new fighters at the hub: a round that was under way starts again
      const stage = dataStr(m, 'stage');
      if (m.mode.phase === 'live' && (stage === 'intro' || stage === 'fight')) {
        if (m.sim.fighters.has(dataNum(m, 'a', -1)) && m.sim.fighters.has(dataNum(m, 'b', -1))) {
          startRound(m, Math.max(1, dataNum(m, 'round', 1)));
        }
      }
    },

    hostLive(m) {
      advance(m);
    },

    hostTick(m) {
      const h = hostOf(m);
      const now = m.now;
      if (m.mode.phase === 'live') {
        const stage = dataStr(m, 'stage');
        const next = dataNum(m, 'next', 0);
        if (stage === 'intro' || stage === 'fight' || (stage === 'gap' && next > 0)) {
          // a duellist who leaves gives the set away
          const aHere = m.sim.fighters.has(dataNum(m, 'a', -1)), bHere = m.sim.fighters.has(dataNum(m, 'b', -1));
          if (!aHere || !bHere) {
            if (aHere || bHere) {
              endSet(m, aHere ? 0 : 1, dataList(m, 'wins'), 'by forfeit');
            } else {
              m.setRules({ pvp: false });
              m.setData({ stage: 'gap', until: round2(now + 2), next: 0, holder: -1, note: 'Both duellists left the ring' });
            }
            return;
          }
        }
        const until = dataNum(m, 'until', 0);
        if (stage === 'intro') {
          if (now >= until) {
            m.setRules({});
            m.setData({ stage: 'fight', until: round2(now + cfg.roundSeconds) });
            m.banner('Fight!', undefined, 1.2, 'neutral');
          }
        } else if (stage === 'fight') {
          judge(m);
        } else if (stage === 'gap') {
          if (now >= until) {
            if (next > 0) startRound(m, next); else advance(m);
          }
        } else if (now >= h.nextAt) {
          advance(m); // 'wait' (or a set that could not start yet): look for a pair again
        }
        if (isEnded(m)) return;
      }
      if (now >= h.nextAt) {
        h.nextAt = now + 0.25;
        reconcile(m, h);
      }
    },

    hostKo(m, ko) {
      if (dataStr(m, 'stage') !== 'fight') return;
      const id = ko.victim.id;
      if (id === dataNum(m, 'a', -1) || id === dataNum(m, 'b', -1)) judge(m);
    },

    hostJoin(m, f) { hostOf(m).goals.forget(f.id); },
    hostLeave(m, id) { hostOf(m).goals.forget(id); },
  };
}

export const DUEL: ModeDef = createDuel();
