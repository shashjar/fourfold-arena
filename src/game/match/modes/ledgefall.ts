// Ledgefall: sumo on a disc of hexagonal tiles hung at the Ledgefall marker. Nobody loses health: every hit
// adds strain and throws its victim further, and a fall below the platform is a ring-out for whoever hit them
// last. The tiles crumble from the outside in. First to five ring-outs.
//
// Public mode data (for the HUD and the renderer):
//   centre  [x, y, z] of the middle of the platform's top
//   radius  metres from the middle to the outer edge
//   tiles   one number per tile (tile 0 is the middle one): 0 = standing, otherwise the session time it falls
//           (a tile whose time has passed is gone). Late joiners build the platform from this.
//   target  ring-outs that win
//   resets  how many times the platform has re-formed
//
// Props: 100 + i = tile i, look 'tile': a solid hexagonal column, flat on top (`sx` = radius, `sy` = thickness).
// `wear` runs 0 → 1 over the two seconds before a tile falls: it should shake, crack and darken, then drop away
// when the prop is removed.
//
// The host chooses which tile falls and when, and tells everyone with `send({ k: 'fall', i, at })` (and
// `{ k: 'reset' }` when the platform re-forms); each client removes the tile when its own session clock reaches
// `at`, so the same tile goes at the same moment for everybody.

import { clamp01, yawFromDir } from '../../../core/math';
import type { Vec3 } from '../../../core/math';
import type { Match } from '../match';
import type { ModeDef, ModeHud, SpawnChoice } from '../types';
import {
  dataList, dataNum, GoalBook, isPlayer, leadersText, ledgefallPlace, nameOf, numOr, plural, restoreFighters, resultBanner, round2,
  scoreRows, soleLeader,
} from './shared';

export interface LedgefallConfig {
  /** Ring-outs that win. */
  target: number;
  /** Longest match, seconds: most ring-outs wins when it runs out. */
  seconds: number;
  countdown: number;
  fill: number;
  /** Seconds after going live before the first tile falls. */
  crumbleAfter: number;
  /** Seconds between tiles. */
  crumbleEvery: number;
  /** Seconds a tile shakes before it falls. */
  warnSeconds: number;
  /** Rings of tiles around the middle one. */
  rings: number;
  /** Distance between the middles of neighbouring tiles, metres. */
  spacing: number;
}

export const LEDGEFALL_DEFAULTS: LedgefallConfig = {
  target: 5, seconds: 420, countdown: 5, fill: 4, crumbleAfter: 20, crumbleEvery: 2.5, warnSeconds: 2, rings: 3, spacing: 3.1,
};

export const TILE_PROP_BASE = 100;
/** Thickness of a tile, and how far below the platform's top a faller is out. */
const TILE_HEIGHT = 1.2;
const DROP = 5;
const TILE_COLORS: readonly number[] = [0xd9c39a, 0xc9ad7f, 0xb89668, 0xa58255, 0x93714a];

interface Tile { x: number; z: number; ring: number }

/** Hexagonal rings of tiles round (0, 0), the middle one first and then ring by ring. */
function layout(rings: number, spacing: number): Tile[] {
  const out: Tile[] = [];
  for (let q = -rings; q <= rings; q++) {
    for (let r = Math.max(-rings, -q - rings); r <= Math.min(rings, -q + rings); r++) {
      out.push({ x: spacing * (q + r / 2), z: spacing * r * Math.sqrt(3) / 2, ring: Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) });
    }
  }
  return out.sort((a, b) => a.ring - b.ring || Math.atan2(a.x, a.z) - Math.atan2(b.x, b.z));
}

/** Per client: when each tile falls (0 = standing), as last heard from the host. */
interface ClientState { fallAt: Float64Array; seen: unknown; wearAt: number; strayAt: number }
const clients = new WeakMap<Match, ClientState>();

interface HostState { goals: GoalBook; nextAt: number; fallAt: number; bareAt: number }
/** Names of the bots' goal by the outermost ring that still stands. */
const HOLD_KEYS = ['hold:0', 'hold:1', 'hold:2', 'hold:3', 'hold:4', 'hold:5', 'hold:6', 'hold:7', 'hold:8'];
const hosts = new WeakMap<Match, HostState>();

const scratch: Vec3 = { x: 0, y: 0, z: 0 };

export function createLedgefall(config: Partial<LedgefallConfig> = {}): ModeDef {
  const cfg: LedgefallConfig = { ...LEDGEFALL_DEFAULTS, ...config };
  const tiles = layout(Math.max(1, Math.round(cfg.rings)), cfg.spacing);
  const count = tiles.length;
  const tileRadius = cfg.spacing * 0.57;
  const platformRadius = round2(tiles[count - 1].ring * cfg.spacing + tileRadius);

  const clientOf = (m: Match): ClientState => {
    let c = clients.get(m);
    if (!c) { c = { fallAt: new Float64Array(count), seen: null, wearAt: 0, strayAt: 0 }; clients.set(m, c); }
    return c;
  };
  const hostOf = (m: Match): HostState => {
    let h = hosts.get(m);
    if (!h) { h = { goals: new GoalBook(), nextAt: 0, fallAt: 0, bareAt: 0 }; hosts.set(m, h); }
    return h;
  };

  // ---- every client: the platform ------------------------------------------

  function addTile(m: Match, i: number): void {
    const p = ledgefallPlace(m);
    const t = tiles[i];
    m.addProp({
      id: TILE_PROP_BASE + i, shape: 'cyl', x: p.x + t.x, y: p.y - TILE_HEIGHT, z: p.z + t.z,
      sx: tileRadius, sy: TILE_HEIGHT, sz: tileRadius, yaw: 0,
      color: TILE_COLORS[Math.min(t.ring, TILE_COLORS.length - 1)], glow: 0, solid: true, look: 'tile',
    });
  }

  /** Make the platform match the fall times: standing tiles exist, fallen ones do not. */
  function rebuild(m: Match, st: ClientState): void {
    const now = m.now;
    for (let i = 0; i < count; i++) {
      const at = st.fallAt[i];
      const id = TILE_PROP_BASE + i;
      const has = m.props.has(id);
      if (at > 0 && now >= at) {
        if (has) m.removeProp(id);
      } else if (!has) {
        addTile(m, i);
      } else if (at === 0 && m.props.get(id)!.wear !== 0) {
        m.changeProp(id, { wear: 0 });
      }
    }
  }

  function adopt(m: Match, st: ClientState, list: unknown): void {
    for (let i = 0; i < count; i++) st.fallAt[i] = Array.isArray(list) ? Math.max(0, numOr(list[i], 0)) : 0;
    st.fallAt[0] = 0;
    rebuild(m, st);
  }

  /** A standing tile for a fighter to arrive on: away from the others, a little toward the middle. */
  function tileSpawn(m: Match, f: { id: number }): SpawnChoice {
    const st = clientOf(m);
    const p = ledgefallPlace(m);
    const fighters = m.sim.fighterList;
    let best = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < count; i++) {
      if (st.fallAt[i] > 0 || !m.props.has(TILE_PROP_BASE + i)) continue;
      const x = p.x + tiles[i].x, z = p.z + tiles[i].z;
      let near = 1e9;
      for (let k = 0; k < fighters.length; k++) {
        const o = fighters[k];
        if (o.id === f.id || !o.alive) continue;
        const d = Math.hypot(o.body.pos.x - x, o.body.pos.z - z);
        if (d < near) near = d;
      }
      const score = Math.min(near, 9) - tiles[i].ring * 0.4 + m.random() * 2;
      if (score > bestScore) { bestScore = score; best = i; }
    }
    const t = tiles[best];
    return { pos: { x: p.x + t.x, y: p.y + 0.02, z: p.z + t.z }, yaw: t.ring === 0 ? 0 : yawFromDir(-t.x, -t.z) };
  }

  // ---- host ------------------------------------------------------------------

  const koLine = (m: Match): number => round2(ledgefallPlace(m).y - DROP);

  function standing(list: number[]): number {
    let n = 0;
    for (let i = 0; i < count; i++) if ((list[i] ?? 0) === 0) n++;
    return n;
  }

  function reform(m: Match, h: HostState): void {
    m.send({ k: 'reset' });
    m.setData({ tiles: new Array<number>(count).fill(0), resets: dataNum(m, 'resets', 0) + 1 });
    m.toast('The ledge re-forms', 'info');
    h.fallAt = m.now + cfg.crumbleAfter * 0.6;
    h.bareAt = 0;
  }

  /** The next tile to go: one of the outermost that still stand, never the middle one. */
  function crumble(m: Match, h: HostState): void {
    const now = m.now;
    const list = dataList(m, 'tiles');
    while (list.length < count) list.push(0);
    let ring = 0;
    for (let i = 1; i < count; i++) if (list[i] === 0 && tiles[i].ring > ring) ring = tiles[i].ring;
    if (ring === 0) {
      // only the middle is left: if nobody settles it there, start again
      if (h.bareAt === 0) h.bareAt = now;
      else if (now - h.bareAt >= 12) reform(m, h);
      h.fallAt = Math.max(h.fallAt, now + 1);
      return;
    }
    let n = 0;
    for (let i = 1; i < count; i++) if (list[i] === 0 && tiles[i].ring === ring) n++;
    let k = Math.floor(m.random() * n) % n;
    let pick = -1;
    for (let i = 1; i < count; i++) {
      if (list[i] !== 0 || tiles[i].ring !== ring) continue;
      if (k-- === 0) { pick = i; break; }
    }
    if (pick < 0) return;
    const at = round2(now + cfg.warnSeconds);
    list[pick] = at;
    m.send({ k: 'fall', i: pick, at });
    m.setData({ tiles: list });
    h.fallAt = now + cfg.crumbleEvery;
  }

  function finish(m: Match, winner: number): void {
    const score = m.scores.get(winner)?.score ?? 0;
    const headline = `${nameOf(m, winner)} rules the ledge`;
    resultBanner(m, headline, plural(score, 'ring-out'), (id) => id === winner);
    m.endMode(headline, plural(score, 'ring-out'));
    m.setRules({ pvp: false, koBelowY: koLine(m) }); // a fall during the ceremony still puts you back on a tile
  }

  function timeUp(m: Match): void {
    const lead = soleLeader(m);
    if (lead >= 0) { finish(m, lead); return; }
    const headline = `${leadersText(m)} share the ledge`;
    resultBanner(m, headline, 'Level when the time ran out');
    m.endMode(headline, 'Level when the time ran out');
    m.setRules({ pvp: false, koBelowY: koLine(m) });
  }

  /** Bots keep to the part of the platform that still stands. */
  function reconcile(m: Match, h: HostState): void {
    const p = ledgefallPlace(m);
    const list = m.mode.data.tiles;
    let ring = tiles[count - 1].ring;
    if (Array.isArray(list) && list.length >= count) {
      ring = 0;
      for (let i = 1; i < count; i++) if (list[i] === 0 && tiles[i].ring > ring) ring = tiles[i].ring;
    }
    const key = HOLD_KEYS[Math.min(ring, HOLD_KEYS.length - 1)];
    const fighters = m.sim.fighterList;
    for (let i = 0; i < fighters.length; i++) {
      const f = fighters[i];
      if (!isPlayer(f) || !f.isBot || !f.local || !h.goals.needs(f.id, key)) continue;
      h.goals.set(m, f.id, key, {
        kind: 'hold', pos: { x: p.x, y: p.y, z: p.z }, radius: Math.max(1.2, (ring + 0.3) * cfg.spacing),
      });
    }
  }

  return {
    id: 'ledgefall',
    name: 'Ledgefall',
    fill: cfg.fill,
    rules: { damageMode: 'knockback', pvp: true, respawnDelay: 2, hpRegen: false },
    countdown: cfg.countdown,

    enter(m) {
      const st: ClientState = { fallAt: new Float64Array(count), seen: m.mode.data.tiles, wearAt: 0, strayAt: 0 };
      clients.set(m, st);
      adopt(m, st, m.mode.data.tiles);
    },

    exit(m) {
      hosts.delete(m);
      clients.delete(m);
      restoreFighters(m, true); // the platform is about to vanish: everyone back to the hub
    },

    tick(m) {
      const st = clientOf(m);
      const list = m.mode.data.tiles;
      if (list !== st.seen) {
        st.seen = list;
        adopt(m, st, list);
      }
      const now = m.now;
      const wearTick = now >= st.wearAt;
      if (wearTick) st.wearAt = now + 0.1;
      const fallAt = st.fallAt;
      for (let i = 1; i < count; i++) {
        const at = fallAt[i];
        if (at <= 0) continue;
        const prop = m.props.get(TILE_PROP_BASE + i);
        if (!prop) continue;
        if (now >= at) {
          m.removeProp(prop.id);
        } else if (wearTick) {
          const wear = clamp01(1 - (at - now) / cfg.warnSeconds);
          if (wear - prop.wear > 0.04) m.changeProp(prop.id, { wear });
        }
      }
      // anyone of ours who is not at the platform (a late joiner, a bot handed over at the hub) is put on a tile
      if (now >= st.strayAt) {
        st.strayAt = now + 0.5;
        const p = ledgefallPlace(m);
        const fighters = m.sim.fighterList;
        for (let i = 0; i < fighters.length; i++) {
          const f = fighters[i];
          if (!f.local || !f.alive || !isPlayer(f)) continue;
          const pos = f.body.pos;
          const off = Math.hypot(pos.x - p.x, pos.z - p.z);
          if (off <= platformRadius + 2) continue;
          // someone still in the air is on their way to a ring-out: leave them to it
          if (!f.body.grounded && !f.body.swimming && off < 90) continue;
          const s = tileSpawn(m, f);
          scratch.x = s.pos.x; scratch.y = s.pos.y; scratch.z = s.pos.z;
          m.sim.respawn(f, scratch, s.yaw);
        }
      }
    },

    message(m, msg) {
      const st = clientOf(m);
      if (msg.k === 'fall') {
        const i = numOr(msg.i, -1), at = numOr(msg.at, 0);
        if (Number.isInteger(i) && i > 0 && i < count && at > 0) st.fallAt[i] = at;
      } else if (msg.k === 'reset') {
        st.fallAt.fill(0);
        rebuild(m, st);
      }
    },

    spawn: (m, f) => tileSpawn(m, f),

    hud(m, me): ModeHud {
      const phase = m.mode.phase;
      const target = dataNum(m, 'target', cfg.target);
      let objective: string;
      if (phase === 'ended') {
        const top = soleLeader(m);
        objective = top >= 0 ? `${nameOf(m, top)} rules the ledge.` : 'The ledge is shared.';
      } else if (phase === 'starting') {
        objective = 'Stay on the ledge and throw everyone else off it.';
      } else {
        objective = 'Knock rivals off the ledge: a fall scores for whoever hit them last.';
      }
      return {
        mode: 'ledgefall', name: 'Ledgefall', phase,
        timer: phase === 'ended' ? null : m.timeLeft(),
        scores: scoreRows(m, me),
        objective,
        round: `First to ${target}`,
        hint: 'No health here: every hit throws you further. The tiles crumble from the outside in.',
      };
    },

    hostStart(m) {
      const h = hostOf(m);
      h.goals.clear();
      h.bareAt = 0;
      const p = ledgefallPlace(m);
      m.setRules({ pvp: false, koBelowY: koLine(m) });
      m.setData({
        centre: [round2(p.x), round2(p.y), round2(p.z)], radius: platformRadius, tiles: new Array<number>(count).fill(0),
        target: cfg.target, resets: 0,
      });
      m.respawnAll('');
    },

    hostResume(m) {
      const h = hostOf(m);
      h.goals.clear();
      h.nextAt = 0;
      h.bareAt = 0;
      h.fallAt = m.now + Math.min(4, cfg.crumbleAfter);
    },

    hostLive(m) {
      const h = hostOf(m);
      m.setRules({ koBelowY: koLine(m) });
      m.setPhase('live', cfg.seconds);
      h.fallAt = m.now + cfg.crumbleAfter;
      m.banner('Ledgefall!', `First to ${cfg.target} ring-outs`, 2, 'neutral');
    },

    hostTick(m) {
      const h = hostOf(m);
      const now = m.now;
      const mode = m.mode;
      if (mode.phase === 'live') {
        if (mode.t1 !== null && now >= mode.t1) {
          timeUp(m);
          return;
        }
        if (now >= h.fallAt) crumble(m, h);
      }
      if (now >= h.nextAt) {
        h.nextAt = now + 0.25;
        reconcile(m, h);
      }
    },

    hostKo(m, ko) {
      const victim = ko.victim;
      const killer = ko.killer && ko.killer !== victim && isPlayer(ko.killer) ? ko.killer : null;
      if (!isPlayer(victim) || !killer) return;
      m.addScore(killer.id, 1);
      m.toast(`${killer.name} sent ${victim.name} over the edge`, 'info');
      if ((m.scores.get(killer.id)?.score ?? 0) >= dataNum(m, 'target', cfg.target)) {
        finish(m, killer.id);
        return;
      }
      // somebody scored on a platform that is more than half gone: it re-forms
      if (standing(dataList(m, 'tiles')) * 2 < count) reform(m, hostOf(m));
    },

    hostJoin(m, f) { hostOf(m).goals.forget(f.id); },
    hostLeave(m, id) { hostOf(m).goals.forget(id); },
  };
}

export const LEDGEFALL: ModeDef = createLedgefall();
