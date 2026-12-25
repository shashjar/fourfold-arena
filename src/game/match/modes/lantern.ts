// Last Lantern: co-op for one to eight. Everyone defends a lantern near the Green against ten waves of
// unquiet echoes, with a great one at waves five and ten. Echoes dim the lantern simply by standing near it.
// A wave ends when its echoes are gone; defenders who fell return then. The night is lost when the lantern
// goes dark or every defender is down at once.
//
// Public mode data (for the HUD and the renderer):
//   lantern  [x, y, z] of the lantern's foot
//   hp, max  the lantern's light (whole numbers)
//   wave     the wave being fought (0 before the first); waves = how many there are
//   stage    'prep' (breather before a wave) · 'wave' · 'won' · 'lost'
//   until    session time the breather ends
//   left     echoes still to beat in this wave (out and still to come)
//   queue    [ashmotes, brinecoughs, slagbacks, bosses] of this wave that have not arrived yet
//   boss     true on a wave with The Unrung; bossHp = its health this night
// Teams: defenders 1, echoes 2. Score = echoes knocked out.
//
// Props:
//   1  look 'lantern': a standing lantern, solid (`sx` = radius, `sy` = height). `glow` is how much light is
//      left (1 = full, about 0.2 = guttering) and `wear` is the light lost, 0–1: dim, flicker and smoke with it.
//   2  look 'marker': a flat ring on the ground round the lantern (not solid): echoes inside it are dimming it.

import { MAX_HUMANS, MAX_PLAYERS } from '../../../net/protocol';
import { Status } from '../../../sim/types';
import type { ModeScore } from '../../../ui/api';
import type { SpawnPoint } from '../../../world/api';
import type { Match } from '../match';
import type { BotGoal, Fighter, ModeDef, ModeHud, SpawnChoice } from '../types';
import { CREATURE_KINDS, creatureKind, UNRUNG, type CreatureKind } from './creatures';
import {
  clearTeams, dataList, dataNum, dataStr, dataVec, GoalBook, hubPlace, isEnded, isPlayer, pickSpot, plural, restoreFighters, resultBanner,
  ringSpots, round2, scoreRows, standableY,
} from './shared';

export interface LanternConfig {
  waves: number;
  countdown: number;
  fill: number;
  /** Breather before the first wave and between waves, seconds. */
  firstPrep: number;
  prepSeconds: number;
  /** The lantern's light: a base plus so much per defender at the start (an ally bot counts for half). */
  lanternHealth: number;
  healthPerPlayer: number;
  /** Fraction of its full light the lantern wins back when a wave is cleared. */
  restore: number;
  /** Seconds between arrivals, and how far from the lantern echoes appear. */
  spawnEvery: number;
  spawnRadius: number;
  /** Multiplier on the size of every wave. */
  horde: number;
  /** Multiplier on how fast echoes dim the lantern. */
  dimming: number;
}

export const LANTERN_DEFAULTS: LanternConfig = {
  waves: 10, countdown: 5, fill: 2, firstPrep: 8, prepSeconds: 6, lanternHealth: 1000, healthPerPlayer: 150, restore: 0.12,
  spawnEvery: 1.2, spawnRadius: 30, horde: 1, dimming: 1,
};

export const DEFENDER_TEAM = 1;
export const CREATURE_TEAM = 2;
/** The hour Last Lantern is played at, as a day fraction: deep night, the moon up. */
const NIGHT = 0.96;

const LANTERN_PROP = 1;
const MARKER_PROP = 2;
const LANTERN_RADIUS = 0.55;
const LANTERN_HEIGHT = 2.4;
/** Seconds a beaten echo lies where it fell before it is taken out of the room. */
const CORPSE_SECONDS = 1.2;
/** An echo this long out of the action (not at the lantern, no defender near) has lost its way and is brought in. */
const STRAGGLER_SECONDS = 14;
const CLOSE_RADIUS = 13;
const BESIDE_RADIUS = 2.6;

/**
 * What each wave brings for one defender: [ashmotes, brinecoughs, slagbacks, bosses]. Waves beyond the table
 * repeat its last rows. The first three columns grow with the number of defenders.
 */
const WAVES: readonly (readonly number[])[] = [
  [4, 0, 0, 0],
  [5, 1, 0, 0],
  [5, 2, 1, 0],
  [7, 2, 1, 0],
  [4, 1, 0, 1],
  [6, 3, 2, 0],
  [8, 3, 2, 0],
  [8, 4, 3, 0],
  [10, 4, 3, 0],
  [6, 2, 2, 1],
];

interface HostState {
  goals: GoalBook;
  nextAt: number;
  spawnAt: number;
  patchAt: number;
  dirty: boolean;
  /** The lantern's exact light (the mode data carries it rounded). */
  hp: number;
  /** Echoes of this wave still to arrive, per kind. */
  queue: number[];
  /** Echoes in the room: ids and their kinds, side by side. */
  ids: number[];
  kinds: CreatureKind[];
  /** Beaten echoes waiting to be removed: ids and the times they go. */
  corpses: number[];
  corpseAt: number[];
  spots: SpawnPoint[] | null;
  /** Places nearer the lantern, for echoes that lost their way; and since when each echo has been out of the action. */
  close: SpawnPoint[] | null;
  beside: SpawnPoint[] | null;
  away: Map<number, number>;
  /** Echoes that were already brought in once. */
  rallied: Set<number>;
  warned: number;
  serial: number;
  /** Not before this time does the host send the fallen back again (their return takes a moment to show). */
  reviveAt: number;
}
const hosts = new WeakMap<Match, HostState>();
const hostOf = (m: Match): HostState => {
  let h = hosts.get(m);
  if (!h) {
    h = {
      goals: new GoalBook(), nextAt: 0, spawnAt: 0, patchAt: 0, dirty: false, hp: 0, queue: [0, 0, 0, 0], ids: [], kinds: [],
      corpses: [], corpseAt: [], spots: null, close: null, beside: null, away: new Map(), rallied: new Set(), warned: 0, serial: 0, reviveAt: 0,
    };
    hosts.set(m, h);
  }
  return h;
};

/** Per client: the light it last drew, and the places a defender can stand by the lantern. */
interface ClientState { hp: number; near: SpawnPoint[] | null }
const clients = new WeakMap<Match, ClientState>();
const clientOf = (m: Match): ClientState => {
  let c = clients.get(m);
  if (!c) { c = { hp: -1, near: null }; clients.set(m, c); }
  return c;
};

const spot = { x: 0, y: 0, z: 0 };

const sum = (list: readonly number[]): number => {
  let n = 0;
  for (let i = 0; i < list.length; i++) n += list[i];
  return n;
};

/** An open, level spot near the middle of the Green for the lantern to stand on. */
function lanternSpot(m: Match): number[] {
  const hub = hubPlace(m);
  const clear = (x: number, z: number): number => {
    const y = standableY(m, x, z, hub.y, 1.5);
    if (Number.isNaN(y)) return NaN;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const e = standableY(m, x + Math.sin(a) * 2.2, z + Math.cos(a) * 2.2, y, 0.6);
      if (Number.isNaN(e)) return NaN;
    }
    return y;
  };
  let y = clear(hub.x, hub.z);
  if (!Number.isNaN(y)) return [round2(hub.x), round2(y), round2(hub.z)];
  for (const r of [8, 12, 16, 20, 26]) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const x = hub.x + Math.sin(a) * r, z = hub.z + Math.cos(a) * r;
      y = clear(x, z);
      if (!Number.isNaN(y)) return [round2(x), round2(y), round2(z)];
    }
  }
  return [round2(hub.x), round2(m.sim.col.groundHeight(hub.x, hub.z, hub.y + 2)), round2(hub.z)];
}

/** Where a defender arrives: a few steps from the lantern, away from any echo. */
function defenderSpawn(m: Match, f: Fighter): SpawnChoice | null {
  const L = dataVec(m, 'lantern');
  if (!L) return null;
  const st = clientOf(m);
  if (!st.near) {
    st.near = ringSpots(m, L[0], L[1], L[2], 5.5, 10, 'lantern', 0, Math.PI * 2, 1.5);
    if (st.near.length === 0) st.near = [{ x: L[0] + 2, y: L[1], z: L[2], yaw: 0, group: 'lantern' }];
  }
  return pickSpot(m, f, st.near, 12);
}

export function createLantern(config: Partial<LanternConfig> = {}): ModeDef {
  const cfg: LanternConfig = { ...LANTERN_DEFAULTS, ...config };

  // ---- host: who is here -----------------------------------------------------

  /** Defenders in the room, bots counting for half: the size of the night. */
  function strength(m: Match): number {
    let n = 0;
    const list = m.sim.fighterList;
    for (let i = 0; i < list.length; i++) if (isPlayer(list[i])) n += list[i].isBot ? 0.5 : 1;
    return Math.max(1, Math.min(8, n));
  }

  function composition(m: Match, wave: number): number[] {
    const row = WAVES[Math.min(wave, WAVES.length) - 1] ?? WAVES[WAVES.length - 1];
    const k = cfg.horde * (0.55 + 0.45 * strength(m));
    return [
      row[0] > 0 ? Math.max(1, Math.round(row[0] * k)) : 0,
      row[1] > 0 ? Math.max(1, Math.round(row[1] * k)) : 0,
      row[2] > 0 ? Math.max(1, Math.round(row[2] * k)) : 0,
      row[3],
    ];
  }

  function arrivalSpots(m: Match, h: HostState, L: number[]): SpawnPoint[] {
    if (h.spots) return h.spots;
    let spots = ringSpots(m, L[0], L[1], L[2], cfg.spawnRadius, 20, 'echo', 0, Math.PI * 2, 3);
    if (spots.length < 6) spots = spots.concat(ringSpots(m, L[0], L[1], L[2], cfg.spawnRadius * 0.75, 16, 'echo', 0.2, Math.PI * 2, 3));
    if (spots.length < 3) spots = spots.concat(ringSpots(m, L[0], L[1], L[2], cfg.spawnRadius * 0.5, 12, 'echo', 0.1, Math.PI * 2, 4));
    if (spots.length === 0) spots = [{ x: L[0] + 12, y: m.sim.col.groundHeight(L[0] + 12, L[2], L[1] + 2), z: L[2], yaw: 0, group: 'echo' }];
    h.spots = spots;
    return spots;
  }

  /** How an echo of a kind goes about it: most make for the lantern, some hunt the defenders. */
  function goalFor(kind: CreatureKind, L: number[], serial: number): BotGoal {
    const pos = { x: L[0], y: L[1], z: L[2] };
    if (kind.key === 'mote') return serial % 3 === 2 ? { kind: 'fight' } : { kind: 'hold', pos, radius: kind.hold };
    if (kind.key === 'brute') return serial % 2 === 1 ? { kind: 'fight' } : { kind: 'defend', pos, radius: kind.hold };
    return { kind: 'defend', pos, radius: kind.hold };
  }

  /** Put an echo that is already in the room on the edge of the night, with its goal, skill and health. */
  function deploy(m: Match, h: HostState, f: Fighter, kind: CreatureKind, L: number[]): void {
    const spots = arrivalSpots(m, h, L);
    const serial = h.serial++;
    const s = spots[(Math.floor(m.random() * spots.length) + serial) % spots.length];
    m.sim.respawn(f, { x: s.x, y: s.y, z: s.z }, s.yaw);
    if (kind.key === 'boss') {
      const hp = dataNum(m, 'bossHp', UNRUNG.maxHp);
      f.maxHp = hp;
      f.hp = hp;
    }
    const wave = dataNum(m, 'wave', 1);
    m.bots?.setSkill(f.id, Math.min(0.9, (kind.key === 'mote' ? 0.3 : kind.key === 'boss' ? 0.65 : 0.45) + wave * 0.02));
    m.botGoal(f.id, goalFor(kind, L, serial));
  }

  function removeCreature(m: Match, h: HostState, id: number): void {
    const i = h.ids.indexOf(id);
    if (i >= 0) { h.ids.splice(i, 1); h.kinds.splice(i, 1); }
    const c = h.corpses.indexOf(id);
    if (c >= 0) { h.corpses.splice(c, 1); h.corpseAt.splice(c, 1); }
    h.away.delete(id);
    h.rallied.delete(id);
    if (m.session.players.get(id)?.isBot) m.session.removeBot(id);
    if (m.scores.delete(id)) m.touchScores();
  }

  function removeAllCreatures(m: Match, h: HostState): void {
    for (const p of [...m.session.players.values()]) {
      if (p.isBot && creatureKind(p.fighter)) removeCreature(m, h, p.id);
    }
    h.ids.length = 0; h.kinds.length = 0; h.corpses.length = 0; h.corpseAt.length = 0;
    h.away.clear();
    h.rallied.clear();
  }

  /**
   * Echoes that have been out of the action too long (not dimming the lantern, not hit, hitting nobody: stuck
   * on the way in, or led off into the hills) step out of the dark again close to the lantern and make straight
   * for it. One that still does not arrive is set down beside the lantern, so a wave can always be finished.
   */
  function rally(m: Match, h: HostState, L: number[]): void {
    const now = m.now;
    const simNow = m.sim.time;
    const fighters = m.sim.fighterList;
    for (let i = 0; i < h.ids.length; i++) {
      const f = m.sim.fighters.get(h.ids[i]);
      if (!f || !f.alive) continue;
      const kind = h.kinds[i];
      const p = f.body.pos;
      const lx = p.x - L[0], lz = p.z - L[2];
      let engaged = (lx * lx + lz * lz <= kind.reach * kind.reach && Math.abs(p.y - L[1]) <= 6)
        || simNow - f.lastAttackerAt < STRAGGLER_SECONDS;
      for (let k = 0; !engaged && k < fighters.length; k++) {
        const d = fighters[k];
        engaged = d.local && d.alive && d.lastAttacker === f.id && simNow - d.lastAttackerAt < STRAGGLER_SECONDS && isPlayer(d);
      }
      if (engaged) { h.away.delete(f.id); continue; }
      const since = h.away.get(f.id);
      if (since === undefined) { h.away.set(f.id, now); continue; }
      if (now - since < STRAGGLER_SECONDS) continue;
      h.away.delete(f.id);
      const again = h.rallied.has(f.id);
      h.rallied.add(f.id);
      let spots: SpawnPoint[];
      if (again) {
        h.beside ??= ringSpots(m, L[0], L[1], L[2], BESIDE_RADIUS, 8, 'echo', 0.4, Math.PI * 2, 2);
        spots = h.beside;
      } else {
        h.close ??= ringSpots(m, L[0], L[1], L[2], CLOSE_RADIUS, 12, 'echo', 0.26, Math.PI * 2, 2);
        spots = h.close;
      }
      if (spots.length === 0) spots = arrivalSpots(m, h, L);
      const s = spots[Math.floor(m.random() * spots.length) % spots.length];
      spot.x = s.x; spot.y = s.y; spot.z = s.z;
      m.sim.teleport(f, spot, true);
      m.botGoal(f.id, goalFor(kind, L, 0));
    }
  }

  /** Bring in the next few echoes of the wave, as far as the room and the pace allow. */
  function arrive(m: Match, h: HostState, L: number[]): void {
    const size = strength(m);
    const cap = Math.min(14, Math.round(6 + 2 * size));
    let humans = 0;
    for (const p of m.session.players.values()) if (!p.isBot) humans++;
    const room = MAX_PLAYERS - (MAX_HUMANS - Math.min(humans, MAX_HUMANS)) - m.session.players.size;
    let n = Math.min(size >= 4 ? 3 : 2, cap - (h.ids.length - h.corpses.length), room);
    while (n-- > 0) {
      const waiting = sum(h.queue);
      if (waiting === 0) return;
      // the great one first, then whatever the dice say among the rest
      let k = h.queue[3] > 0 ? 3 : -1;
      if (k < 0) {
        let roll = Math.floor(m.random() * waiting) % waiting;
        for (k = 0; k < 3; k++) { if (roll < h.queue[k]) break; roll -= h.queue[k]; }
        if (k > 2) k = 0;
      }
      const kind = CREATURE_KINDS[k];
      const id = m.session.addBot({ name: kind.def.name, fighter: kind.def.id, team: CREATURE_TEAM });
      if (id < 0) return; // the room is full: try again on the next beat
      const f = m.sim.fighters.get(id);
      if (!f) { m.session.removeBot(id); return; }
      h.queue[k]--;
      h.ids.push(id);
      h.kinds.push(kind);
      h.dirty = true;
      deploy(m, h, f, kind, L);
    }
  }

  // ---- host: the night ---------------------------------------------------------

  function reviveFallen(m: Match, h: HostState): void {
    h.reviveAt = m.now + 1.5;
    const list = m.sim.fighterList;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (!isPlayer(f) || f.alive) continue;
      const s = defenderSpawn(m, f);
      if (s) m.respawn(f.id, s, true);
    }
  }

  function startWave(m: Match, h: HostState, wave: number): void {
    const queue = composition(m, wave);
    h.queue = queue.slice();
    h.spawnAt = m.now + 0.6;
    h.dirty = false;
    const total = sum(queue);
    const boss = queue[3] > 0;
    const patch: Record<string, unknown> = { stage: 'wave', wave, until: 0, left: total, queue, boss };
    if (boss) {
      const final = wave >= cfg.waves;
      patch.bossHp = Math.min(6000, Math.round(UNRUNG.maxHp * (0.7 + 0.3 * strength(m)) * (final ? 1.4 : 1)));
    }
    m.setData(patch);
    if (boss) m.banner(`Wave ${wave}: The Unrung`, 'A great echo is coming for the lantern', 3.5, 'loss');
    else m.banner(`Wave ${wave}`, `${plural(total, 'echo', 'echoes')} on the way`, 2.5, 'neutral');
  }

  function totalKos(m: Match): number {
    let n = 0;
    const list = m.sim.fighterList;
    for (let i = 0; i < list.length; i++) if (isPlayer(list[i])) n += m.scores.get(list[i].id)?.score ?? 0;
    return n;
  }

  function end(m: Match, h: HostState, stage: 'won' | 'lost', headline: string): void {
    removeAllCreatures(m, h);
    reviveFallen(m, h);
    m.clearEntities();
    m.setData({ stage, hp: Math.max(0, Math.round(h.hp)), left: 0, queue: [0, 0, 0, 0] });
    const detail = `${plural(totalKos(m), 'echo', 'echoes')} sent back`;
    resultBanner(m, headline, detail, () => stage === 'won');
    m.endMode(headline, detail);
  }

  function waveCleared(m: Match, h: HostState): void {
    const wave = dataNum(m, 'wave', 0);
    removeAllCreatures(m, h);
    if (wave >= cfg.waves) {
      end(m, h, 'won', 'The lantern burns till morning');
      return;
    }
    const max = dataNum(m, 'max', 1);
    h.hp = Math.min(max, h.hp + cfg.restore * max);
    h.warned = h.hp <= max * 0.25 ? 2 : h.hp <= max * 0.5 ? 1 : 0;
    h.dirty = false;
    m.setData({
      stage: 'prep', until: round2(m.now + cfg.prepSeconds), hp: Math.round(h.hp), left: 0, queue: [0, 0, 0, 0], boss: false,
    });
    reviveFallen(m, h);
    m.banner(`Wave ${wave} cleared`, `The lantern steadies. Wave ${wave + 1} is coming`, 3, 'win');
  }

  /** One tick of a wave: arrivals, the lantern's light, the fallen, and whether the wave or the night is over. */
  function fight(m: Match, h: HostState, L: number[], dt: number): void {
    const now = m.now;
    if (now >= h.spawnAt) {
      h.spawnAt = now + cfg.spawnEvery;
      arrive(m, h, L);
    }
    // beaten echoes are taken away a moment after they fall
    for (let i = h.corpses.length - 1; i >= 0; i--) {
      if (now >= h.corpseAt[i]) removeCreature(m, h, h.corpses[i]);
    }
    // every living echo within its reach of the lantern dims it
    let dim = 0, living = 0;
    for (let i = 0; i < h.ids.length; i++) {
      const f = m.sim.fighters.get(h.ids[i]);
      if (!f || !f.alive) continue;
      living++;
      const kind = h.kinds[i];
      const p = f.body.pos;
      const dx = p.x - L[0], dz = p.z - L[2];
      if (dx * dx + dz * dz > kind.reach * kind.reach || Math.abs(p.y - L[1]) > 6) continue;
      if (f.statuses[Status.Frozen].until > now || f.statuses[Status.Shocked].until > now) continue;
      dim += kind.dps;
    }
    if (dim > 0) {
      const max = dataNum(m, 'max', 1);
      h.hp = Math.max(0, h.hp - dim * cfg.dimming * dt);
      h.dirty = true;
      const level = h.hp <= max * 0.25 ? 2 : h.hp <= max * 0.5 ? 1 : 0;
      if (level > h.warned) {
        h.warned = level;
        m.toast(level === 2 ? 'The lantern is guttering' : 'The lantern is down to half its light', 'warn');
      }
      if (h.hp <= 0) {
        end(m, h, 'lost', `The lantern went dark on wave ${dataNum(m, 'wave', 1)}`);
        return;
      }
    }
    // everyone down at once?
    let defenders = 0, standing = 0;
    const list = m.sim.fighterList;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (!isPlayer(f)) continue;
      defenders++;
      if (f.alive) standing++;
    }
    if (defenders > 0 && standing === 0) {
      end(m, h, 'lost', `The defenders fell on wave ${dataNum(m, 'wave', 1)}`);
      return;
    }
    if (living === 0 && sum(h.queue) === 0) waveCleared(m, h);
  }

  /** Sides, the allies' orders, and the figures everyone sees. */
  function reconcile(m: Match, h: HostState): void {
    const L = dataVec(m, 'lantern');
    const list = m.sim.fighterList;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (!isPlayer(f)) continue;
      m.setTeam(f.id, DEFENDER_TEAM);
      if (f.isBot && f.local && L && h.goals.needs(f.id, 'ally')) {
        h.goals.set(m, f.id, 'ally', { kind: 'defend', pos: { x: L[0], y: L[1], z: L[2] }, radius: 10 });
      }
    }
    if (m.mode.phase !== 'live') return;
    const stage = dataStr(m, 'stage');
    if (stage === 'prep' && m.now >= h.reviveAt) reviveFallen(m, h); // nobody sits out a breather
    if (stage === 'wave' && L) rally(m, h, L);
    if (stage === 'wave' && h.dirty && m.now >= h.patchAt) {
      h.dirty = false;
      h.patchAt = m.now + 0.5;
      m.setData({
        hp: Math.max(0, Math.round(h.hp)), left: sum(h.queue) + h.ids.length - h.corpses.length, queue: h.queue.slice(),
      });
    }
  }

  return {
    id: 'lantern',
    name: 'Last Lantern',
    fill: cfg.fill,
    rules: { damageMode: 'health', pvp: true, respawnDelay: -1 },
    countdown: cfg.countdown,

    enter(m) {
      clients.set(m, { hp: -1, near: null });
    },

    exit(m) {
      // the echoes leave with the mode (the room state already belongs to the next mode: touch nothing else)
      if (m.isHost) {
        m.holdDay(null); // and the night is allowed to end
        for (const p of [...m.session.players.values()]) {
          if (p.isBot && creatureKind(p.fighter)) m.session.removeBot(p.id);
        }
      }
      hosts.delete(m);
      clients.delete(m);
      restoreFighters(m);
      clearTeams(m);
    },

    tick(m) {
      const L = dataVec(m, 'lantern');
      if (!L) return;
      const st = clientOf(m);
      const hp = dataNum(m, 'hp', 0), max = Math.max(1, dataNum(m, 'max', 1));
      if (!m.props.has(LANTERN_PROP)) {
        st.hp = -1;
        m.addProp({
          id: LANTERN_PROP, shape: 'cyl', x: L[0], y: L[1], z: L[2], sx: LANTERN_RADIUS, sy: LANTERN_HEIGHT, sz: LANTERN_RADIUS, yaw: 0,
          color: 0xffc86b, glow: 1, solid: true, look: 'lantern',
        });
        m.addProp({
          id: MARKER_PROP, shape: 'cyl', x: L[0], y: L[1], z: L[2], sx: CREATURE_KINDS[0].reach, sy: 0.05, sz: CREATURE_KINDS[0].reach,
          yaw: 0, color: 0xffe2a8, glow: 0.3, solid: false, look: 'marker',
        });
      }
      if (hp !== st.hp) {
        st.hp = hp;
        const light = Math.max(0, Math.min(1, hp / max));
        m.changeProp(LANTERN_PROP, { glow: hp <= 0 ? 0 : 0.2 + 0.8 * light, wear: 1 - light });
      }
      // The Unrung's health is set for the night: late joiners learn it from the mode data
      const bossHp = dataNum(m, 'bossHp', 0);
      if (bossHp > 0) {
        const list = m.sim.fighterList;
        for (let i = 0; i < list.length; i++) {
          const f = list[i];
          if (f.def === UNRUNG && f.maxHp !== bossHp) f.maxHp = bossHp;
        }
      }
    },

    spawn: (m, f) => (isPlayer(f) ? defenderSpawn(m, f) : null),

    hud(m, me): ModeHud {
      const phase = m.mode.phase;
      const stage = dataStr(m, 'stage', 'prep');
      const wave = dataNum(m, 'wave', 0), waves = dataNum(m, 'waves', cfg.waves);
      const hp = dataNum(m, 'hp', 0), max = Math.max(1, dataNum(m, 'max', 1));
      const left = dataNum(m, 'left', 0);
      let objective: string;
      if (phase === 'ended' || stage === 'won' || stage === 'lost') {
        objective = stage === 'won' ? 'The lantern burns till morning.' : hp <= 0 ? 'The lantern has gone dark.' : 'The defenders have fallen.';
      } else if (phase === 'starting') {
        objective = 'Stand together: keep the echoes away from the lantern.';
      } else if (me && !me.alive && stage === 'wave') {
        objective = 'You are down: you return when this wave is cleared.';
      } else if (stage === 'prep') {
        objective = wave === 0 ? 'The first echoes are stirring: gather at the lantern.' : `Wave ${wave + 1} is coming: catch your breath.`;
      } else if (m.mode.data.boss === true) {
        objective = 'The Unrung is coming for the lantern: bring it down.';
      } else {
        objective = 'Keep the echoes away from the lantern: they dim it by standing near.';
      }
      const scores: ModeScore[] = [{ label: 'Lantern', value: `${Math.ceil((100 * hp) / max)}%`, color: '#ffc86b' }];
      if (phase === 'live' && stage === 'wave') scores.push({ label: 'Echoes', value: String(left), color: '#9fb4c8' });
      const hud: ModeHud = {
        mode: 'lantern', name: 'Last Lantern', phase,
        timer: phase === 'starting' ? m.timeLeft() : phase === 'live' && stage === 'prep' ? Math.max(0, dataNum(m, 'until', 0) - m.now) : null,
        scores: scores.concat(scoreRows(m, me, 4)),
        objective,
        round: wave > 0 ? `Wave ${wave} of ${waves}` : `${waves} waves`,
        hint: 'Echoes dim the lantern by standing near it. The fallen return when a wave is cleared.',
      };
      return hud;
    },

    hostStart(m) {
      m.holdDay(NIGHT); // the lantern is defended in the dark, however long it takes
      const h = hostOf(m);
      h.goals.clear();
      h.ids.length = 0; h.kinds.length = 0; h.corpses.length = 0; h.corpseAt.length = 0;
      h.queue = [0, 0, 0, 0];
      h.spots = null;
      h.close = null;
      h.beside = null;
      h.away.clear();
      h.rallied.clear();
      h.warned = 0;
      h.dirty = false;
      const max = Math.round(cfg.lanternHealth + cfg.healthPerPlayer * strength(m));
      h.hp = max;
      m.setData({
        lantern: lanternSpot(m), hp: max, max, wave: 0, waves: cfg.waves, stage: 'prep', until: 0, left: 0, queue: [0, 0, 0, 0],
        boss: false, bossHp: 0,
      });
      m.respawnAll('');
    },

    hostResume(m) {
      const h = hostOf(m);
      h.goals.clear();
      h.nextAt = 0;
      h.spots = null;
      h.close = null;
      h.beside = null;
      h.away.clear();
      h.rallied.clear();
      h.hp = dataNum(m, 'hp', dataNum(m, 'max', cfg.lanternHealth));
      const max = dataNum(m, 'max', 1);
      h.warned = h.hp <= max * 0.25 ? 2 : h.hp <= max * 0.5 ? 1 : 0;
      const queue = dataList(m, 'queue');
      h.queue = [queue[0] ?? 0, queue[1] ?? 0, queue[2] ?? 0, queue[3] ?? 0];
      h.ids.length = 0; h.kinds.length = 0; h.corpses.length = 0; h.corpseAt.length = 0;
      // the echoes were handed over as new fighters at the hub: send them back to the edge of the night
      const L = dataVec(m, 'lantern');
      for (const p of [...m.session.players.values()]) {
        const kind = p.isBot ? creatureKind(p.fighter) : null;
        if (!kind) continue;
        const f = m.sim.fighters.get(p.id);
        if (!f || !L || dataStr(m, 'stage') !== 'wave') { m.session.removeBot(p.id); continue; }
        h.ids.push(p.id);
        h.kinds.push(kind);
        deploy(m, h, f, kind, L);
      }
      h.spawnAt = m.now + 1;
      h.dirty = true;
    },

    hostLive(m) {
      m.setData({ stage: 'prep', until: round2(m.now + cfg.firstPrep) });
      m.banner('Defend the lantern', 'The first echoes are stirring', 3, 'neutral');
    },

    hostTick(m, dt) {
      const h = hostOf(m);
      const now = m.now;
      if (m.mode.phase === 'live') {
        const stage = dataStr(m, 'stage');
        const L = dataVec(m, 'lantern');
        if (stage === 'prep') {
          if (now >= dataNum(m, 'until', 0)) startWave(m, h, dataNum(m, 'wave', 0) + 1);
        } else if (stage === 'wave' && L) {
          fight(m, h, L, dt);
        }
        if (isEnded(m)) return;
      }
      if (now >= h.nextAt) {
        h.nextAt = now + 0.25;
        reconcile(m, h);
      }
    },

    hostKo(m, ko) {
      const h = hostOf(m);
      const victim = ko.victim;
      if (isPlayer(victim)) {
        m.toast(`${victim.name} is down`, 'warn');
        return;
      }
      if (h.ids.indexOf(victim.id) < 0 || h.corpses.indexOf(victim.id) >= 0) return;
      h.corpses.push(victim.id);
      h.corpseAt.push(m.now + CORPSE_SECONDS);
      h.dirty = true;
      const killer = ko.killer && ko.killer !== victim && isPlayer(ko.killer) ? ko.killer : null;
      if (killer) m.addScore(killer.id, 1);
      if (victim.def === UNRUNG) m.toast('The Unrung falls silent', 'good');
    },

    hostJoin(m, f) { hostOf(m).goals.forget(f.id); },

    hostLeave(m, id) {
      const h = hosts.get(m);
      if (!h) return;
      h.goals.forget(id);
      const i = h.ids.indexOf(id);
      if (i >= 0) { h.ids.splice(i, 1); h.kinds.splice(i, 1); }
      const c = h.corpses.indexOf(id);
      if (c >= 0) { h.corpses.splice(c, 1); h.corpseAt.splice(c, 1); }
      h.away.delete(id);
      h.rallied.delete(id);
    },
  };
}

export const LANTERN: ModeDef = createLantern();
