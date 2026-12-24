// Helpers shared by the game modes: where things are on the island, safe places to stand, who counts as a
// player, and the score lines of the HUD header.
//
// A ModeDef object is shared by every Match in the process (tests run several clients side by side), so a mode
// never keeps state on itself: per-client and host-only state lives in a WeakMap keyed by the Match.

import { yawFromDir } from '../../../core/math';
import type { Vec3 } from '../../../core/math';
import type { ModeScore } from '../../../ui/api';
import type { Poi, PoiKind, SpawnPoint } from '../../../world/api';
import { isExtraFighter, type Match } from '../match';
import type { BotGoal, Fighter, SpawnChoice } from '../types';

// ---------------------------------------------------------------------------
// Mode data readers (room state is JSON from the network: never trust its shape)
// ---------------------------------------------------------------------------

export const numOr = (x: unknown, fallback: number): number => (typeof x === 'number' && Number.isFinite(x) ? x : fallback);
export const strOr = (x: unknown, fallback: string): string => (typeof x === 'string' ? x : fallback);

/** A numeric field of the running mode's public data. */
export const dataNum = (m: Match, key: string, fallback = 0): number => numOr(m.mode.data[key], fallback);
export const dataStr = (m: Match, key: string, fallback = ''): string => strOr(m.mode.data[key], fallback);

/** A `[x, y, z, …]` field of the mode data as numbers, or null when it is missing or malformed. */
export function dataVec(m: Match, key: string, length = 3): number[] | null {
  const v = m.mode.data[key];
  if (!Array.isArray(v) || v.length < length) return null;
  for (let i = 0; i < length; i++) if (typeof v[i] !== 'number' || !Number.isFinite(v[i])) return null;
  return v as number[];
}

/** A list of numbers in the mode data (anything else in it is dropped). */
export function dataList(m: Match, key: string): number[] {
  const v = m.mode.data[key];
  if (!Array.isArray(v)) return [];
  const out: number[] = [];
  for (let i = 0; i < v.length; i++) if (typeof v[i] === 'number' && Number.isFinite(v[i])) out.push(v[i] as number);
  return out;
}

export const round2 = (x: number): number => Math.round(x * 100) / 100;

/** True once the mode is over (asked afresh each time: a helper the host just called may have ended it). */
export const isEnded = (m: Match): boolean => m.mode.phase === 'ended';

// ---------------------------------------------------------------------------
// Who is who
// ---------------------------------------------------------------------------

/** A fighter that takes part in the mode as a player: a human or a fill bot, not a creature or a training post. */
export const isPlayer = (f: Fighter): boolean => !isExtraFighter(f.def.id);

export function nameOf(m: Match, id: number, fallback = 'Nobody'): string {
  return m.sim.fighters.get(id)?.name ?? fallback;
}

/** Player fighters, humans first and then bots, each in id order (ids follow the order people joined). */
export function playersInOrder(m: Match): Fighter[] {
  const out: Fighter[] = [];
  const list = m.sim.fighterList;
  for (let i = 0; i < list.length; i++) if (isPlayer(list[i])) out.push(list[i]);
  return out.sort((a, b) => (a.isBot === b.isBot ? a.id - b.id : a.isBot ? 1 : -1));
}

export function countPlayers(m: Match): number {
  let n = 0;
  const list = m.sim.fighterList;
  for (let i = 0; i < list.length; i++) if (isPlayer(list[i])) n++;
  return n;
}

/** A random player fighter other than `not`, or null. */
export function randomPlayer(m: Match, not = -1): Fighter | null {
  const list = m.sim.fighterList;
  let n = 0;
  for (let i = 0; i < list.length; i++) if (isPlayer(list[i]) && list[i].id !== not) n++;
  if (n === 0) return null;
  let k = Math.floor(m.random() * n) % n;
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    if (!isPlayer(f) || f.id === not) continue;
    if (k-- === 0) return f;
  }
  return null;
}

/** The single best scorer among the players (score above zero), or -1 when nobody leads alone. */
export function soleLeader(m: Match): number {
  let best = 0, id = -1, tied = false;
  const list = m.sim.fighterList;
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    if (!isPlayer(f)) continue;
    const s = m.scores.get(f.id)?.score ?? 0;
    if (s > best) { best = s; id = f.id; tied = false; } else if (s === best && s > 0) tied = true;
  }
  return tied ? -1 : id;
}

/** Names of everyone on the best score, for a level finish ("Ada and Bo"). */
export function leadersText(m: Match): string {
  let best = -1;
  const names: string[] = [];
  const list = m.sim.fighterList;
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    if (!isPlayer(f)) continue;
    const s = m.scores.get(f.id)?.score ?? 0;
    if (s > best) { best = s; names.length = 0; names.push(f.name); } else if (s === best) names.push(f.name);
  }
  if (names.length === 0) return 'Nobody';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------

export const cssColor = (hex: number): string => `#${(hex & 0xffffff).toString(16).padStart(6, '0')}`;

/**
 * The players' scores, best first, for the HUD header. The local player is always among them; `lead` marks
 * whoever is on the best score (above zero).
 */
export function scoreRows(m: Match, me: Fighter | null, max = 6): ModeScore[] {
  const ids = m.ranking();
  const rows: ModeScore[] = [];
  let top = 0;
  for (let i = 0; i < ids.length; i++) top = Math.max(top, m.scores.get(ids[i])?.score ?? 0);
  let mine: ModeScore | null = null;
  for (let i = 0; i < ids.length; i++) {
    const f = m.sim.fighters.get(ids[i]);
    if (!f || !isPlayer(f)) continue;
    const s = m.scores.get(f.id)?.score ?? 0;
    const row: ModeScore = { label: f.name, value: String(s), color: cssColor(f.def.colors[0]) };
    if (me && f.id === me.id) { row.me = true; mine = row; }
    if (top > 0 && s === top) row.lead = true;
    rows.push(row);
  }
  if (rows.length > max) {
    const inTop = mine !== null && rows.indexOf(mine) < max;
    rows.length = max;
    if (mine && !inTop) rows[max - 1] = mine;
  }
  return rows;
}

/**
 * Host: the result banner, to every human at once. `won` says who it is good news for (omit for a level
 * finish: everyone gets the neutral banner).
 */
export function resultBanner(m: Match, title: string, subtitle: string | undefined, won?: (id: number) => boolean): void {
  if (!won) { m.banner(title, subtitle, 5, 'neutral'); return; }
  for (const p of m.session.players.values()) {
    if (!p.isBot) m.banner(title, subtitle, 5, won(p.id) ? 'win' : 'loss', p.id);
  }
}

/** "1 point" / "3 points". */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------
// Bot goals
// ---------------------------------------------------------------------------

/**
 * Remembers which goal each bot was last given, so the host can restate goals every few ticks without
 * resetting a brain that already has the right one. `key` names the goal ("fight", "hold:9"…).
 */
export class GoalBook {
  private readonly keys = new Map<number, string>();

  set(m: Match, id: number, key: string, goal: BotGoal): void {
    if (this.keys.get(id) === key) return;
    this.keys.set(id, key);
    m.botGoal(id, goal);
  }

  /** True when the bot does not have the goal named `key` yet (ask before building the goal object). */
  needs(id: number, key: string): boolean {
    return this.keys.get(id) !== key;
  }

  /** Forget a fighter (it left, or its id now belongs to somebody new). */
  forget(id: number): void { this.keys.delete(id); }
  clear(): void { this.keys.clear(); }
}

// ---------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------

export function findPoi(m: Match, kind: PoiKind, pick?: (p: Poi) => boolean): Poi | null {
  const pois = m.world.data.pois;
  for (let i = 0; i < pois.length; i++) if (pois[i].kind === kind && (!pick || pick(pois[i]))) return pois[i];
  return null;
}

export interface Place { x: number; y: number; z: number; r: number }

const places = new WeakMap<Match, Map<string, Place>>();

function remember(m: Match, key: string, make: () => Place): Place {
  let map = places.get(m);
  if (!map) { map = new Map(); places.set(m, map); }
  let p = map.get(key);
  if (!p) { p = make(); map.set(key, p); }
  return p;
}

/** The Green: the hub marker, or failing that the middle of the hub spawns. */
export function hubPlace(m: Match): Place {
  return remember(m, 'hub', () => {
    const poi = findPoi(m, 'hub');
    if (poi) return { x: poi.x, y: poi.y, z: poi.z, r: poi.r > 0 ? poi.r : 40 };
    const spawns = m.spawnsOf('hub');
    const list = spawns.length > 0 ? spawns : m.world.data.spawns;
    if (list.length === 0) return { x: 0, y: m.world.heightAt(0, 0), z: 0, r: 40 };
    let x = 0, y = 0, z = 0;
    for (const s of list) { x += s.x; y += s.y; z += s.z; }
    return { x: x / list.length, y: y / list.length, z: z / list.length, r: 40 };
  });
}

/** The hub's duelling ring (centre of its floor and radius). Without one, a ring is marked out beside the Green. */
export function duelRingPlace(m: Match): Place {
  return remember(m, 'ring', () => {
    const poi = findPoi(m, 'duelRing');
    if (poi) return { x: poi.x, y: poi.y, z: poi.z, r: numOr(poi.data?.radius, poi.r > 0 ? poi.r : 11) };
    const hub = hubPlace(m);
    const x = hub.x + 26, z = hub.z;
    return { x, y: m.sim.col.groundHeight(x, z, hub.y + 2), z, r: 11 };
  });
}

/** Where the Ledgefall platform hangs: the arena marker, or high above the Green when the world has none. */
export function ledgefallPlace(m: Match): Place {
  return remember(m, 'ledgefall', () => {
    const poi = findPoi(m, 'arena', (p) => p.data?.mode === 'ledgefall') ?? findPoi(m, 'arena');
    if (poi) return { x: poi.x, y: poi.y, z: poi.z, r: poi.r };
    const hub = hubPlace(m);
    return { x: hub.x, y: hub.y + 45, z: hub.z, r: 15 };
  });
}

const probe: Vec3 = { x: 0, y: 0, z: 0 };
const STATIC_ONLY = { ignoreDynamic: true, projectile: false } as const;

/**
 * The height of the ground at (x, z) when a fighter can stand there: inside the island, within `maxStep` metres
 * of `nearY`, dry, and with room for a body. NaN otherwise.
 */
export function standableY(m: Match, x: number, z: number, nearY: number, maxStep = 1.2): number {
  const w = m.world;
  if (!w.inBounds(x, z)) return NaN;
  const col = m.sim.col;
  const y = col.groundHeight(x, z, nearY + maxStep);
  if (!Number.isFinite(y) || Math.abs(y - nearY) > maxStep) return NaN;
  const fluid = w.fluidAt(x, z);
  if (fluid && fluid.level - y > 0.3) return NaN;
  probe.x = x; probe.z = z;
  probe.y = y + 0.95;
  if (col.overlapsSphere(probe, 0.42, STATIC_ONLY)) return NaN;
  probe.y = y + 1.6;
  if (col.overlapsSphere(probe, 0.42, STATIC_ONLY)) return NaN;
  return y;
}

/**
 * Up to `count` standable points on a circle (or the arc `from`…`from + sweep`), each facing the centre.
 * Points that are blocked are simply left out.
 */
export function ringSpots(
  m: Match, cx: number, cy: number, cz: number, radius: number, count: number, group: string,
  from = 0, sweep = Math.PI * 2, maxStep = 1.2,
): SpawnPoint[] {
  const out: SpawnPoint[] = [];
  const full = sweep >= Math.PI * 2 - 1e-6;
  for (let i = 0; i < count; i++) {
    const a = from + (full ? (i / count) * sweep : count > 1 ? (i / (count - 1)) * sweep : sweep / 2);
    const x = cx + Math.sin(a) * radius, z = cz + Math.cos(a) * radius;
    const y = standableY(m, x, z, cy, maxStep);
    if (Number.isNaN(y)) continue;
    out.push({ x, y, z, yaw: yawFromDir(cx - x, cz - z), group });
  }
  return out;
}

const arenas = new WeakMap<Match, SpawnPoint[]>();

/**
 * Spawn points for the brawls on the Green: rings of open ground around its middle, the hub's own spawns and
 * any free-for-all spawn close by. (The island's `ffa` spawns are spread over the whole map: too far apart for
 * a fight that should stay in one meadow.)
 */
export function greenSpawns(m: Match): SpawnPoint[] {
  let list = arenas.get(m);
  if (list) return list;
  const hub = hubPlace(m);
  const reach = Math.max(18, Math.min(hub.r - 6, 36));
  list = [
    ...ringSpots(m, hub.x, hub.y, hub.z, reach, 14, 'green'),
    ...ringSpots(m, hub.x, hub.y, hub.z, reach * 0.66, 10, 'green', 0.3),
    ...ringSpots(m, hub.x, hub.y, hub.z, reach * 0.36, 6, 'green', 0.15),
  ];
  for (const s of m.world.data.spawns) {
    if (s.group === 'hub' || (s.group === 'ffa' && Math.hypot(s.x - hub.x, s.z - hub.z) <= 75)) list.push(s);
  }
  arenas.set(m, list);
  return list;
}

/**
 * The best of `list` for a fighter in a close-quarters arena: as far from living enemies as the arena allows
 * (`safe` metres is far enough), with a little chance so nobody learns the pattern. Returns a fresh choice.
 */
export function pickSpot(m: Match, f: Fighter, list: readonly SpawnPoint[], safe = 18): SpawnChoice | null {
  if (list.length === 0) return null;
  const fighters = m.sim.fighterList;
  let best = list[0];
  let bestScore = -Infinity;
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    let near = 1e9;
    for (let k = 0; k < fighters.length; k++) {
      const o = fighters[k];
      if (o === f || !o.alive) continue;
      const d = Math.hypot(o.body.pos.x - s.x, o.body.pos.z - s.z);
      // nobody spawns on top of a friend either, but enemies matter far more
      const w = m.sim.isEnemy(f, o) ? d : d * 3 + 2;
      if (w < near) near = w;
    }
    const score = Math.min(near, safe) + m.random() * 3;
    if (score > bestScore) { bestScore = score; best = s; }
  }
  return { pos: { x: best.x, y: best.y, z: best.z }, yaw: best.yaw };
}

/** A hub spawn for a fighter (where free roam puts people), spread out by id. */
export function hubSpawn(m: Match, f: Fighter): SpawnChoice {
  const hub = m.spawnsOf('hub');
  const list = hub.length > 0 ? hub : m.world.data.spawns;
  if (list.length === 0) {
    const p = hubPlace(m);
    return { pos: { x: p.x, y: p.y, z: p.z }, yaw: 0 };
  }
  const s = list[f.id % list.length];
  return { pos: { x: s.x, y: s.y, z: s.z }, yaw: s.yaw };
}

// ---------------------------------------------------------------------------
// Leaving a mode
// ---------------------------------------------------------------------------

/**
 * Every client, from a mode's `exit`: undo what the mode did to fighters. Health pools and mode modifiers go
 * back to the fighter's own; fighters this client simulates that are still down get up at the hub (a mode
 * that respawns people itself leaves no timer running for them), and with `gather` everyone it simulates is
 * brought back to the hub (the arena they stood on is about to vanish).
 */
export function restoreFighters(m: Match, gather = false): void {
  const list = m.sim.fighterList;
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    if (f.maxHp !== f.def.maxHp) f.maxHp = f.def.maxHp;
    if (f.hp > f.maxHp) f.hp = f.maxHp;
    if (!f.local) continue;
    const mods = f.mods;
    mods.damage = 1; mods.knockTaken = 1; mods.knockDealt = 1; mods.cooldown = 1; mods.scale = 1; mods.breathRegen = 1;
    if (!isPlayer(f)) continue;
    if (!f.alive || gather) {
      const s = hubSpawn(m, f);
      m.sim.respawn(f, s.pos, s.yaw);
    }
  }
}

/** Host, from a mode's `exit`: everybody back to no team. */
export function clearTeams(m: Match): void {
  if (!m.isHost) return;
  for (const p of m.session.players.values()) if (p.team !== 0) m.setTeam(p.id, 0);
}
