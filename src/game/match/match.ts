// One room's game: keeps the simulation in step with the session.
//
//  - every player in the session roster has a fighter in the sim (the owner simulates it, the rest see snapshots)
//  - combat events are routed into the sim, "g." events are handled here
//  - the host fills the room with bots, runs the mode, keeps score, decides the island's clock and weather
//
// No DOM and no three.js: a match runs under Node in tests.

import { Emitter } from '../../core/events';
import { v3, type Vec3 } from '../../core/math';
import type { NetEvent, PlayerInfo, Session } from '../../net';
import { hasFighter, playableFighters } from '../../sim/registry';
import { Sim, type SimFighter } from '../../sim';
import { SNAPSHOT_BYTES, TUNING, type Fighter, type SimEvents, type SimNetEvent, type SimRules } from '../../sim/types';
import type { ICharacterController, ICollisionWorld } from '../../sim/physics/api';
import { Surface, type IWorldQuery, type SpawnPoint } from '../../world/api';
import { SessionSimNet, isGameEvent } from '../simnet';
import type {
  AwardsData, BotDriver, BotGoal, EnvState, MatchEvents, MatchProp, ModeDef, ModeId, ModeState, PingKind, ScoreRow,
  SpawnChoice,
} from './types';
import { buildAwards } from './awards';

export interface MatchOptions {
  world: IWorldQuery;
  col: ICollisionWorld;
  ctl: ICharacterController;
  session: Session;
  /** Every mode this build knows, by id. Must include 'roam'. */
  modes: Record<string, ModeDef>;
  /** Creates the bot system once the sim exists. Omit for a match without bots. */
  bots?: (sim: Sim) => BotDriver;
  seed?: number;
}

export const DEFAULT_RULES: SimRules = {
  damageMode: 'health', pvp: true, friendlyFire: false, hpRegen: true,
  respawnDelay: TUNING.respawnDelay, koBelowY: -100, ultRate: 1, knockback: 1,
};

/** Length of the island's day in seconds. */
export const DAY_SECONDS = 14 * 60;
/** Seconds the awards stay up before the room returns to free roam. */
export const AWARDS_SECONDS = 16;
const PROP_DYN_BASE = 9_000_000;
const WEATHERS = ['downpour', 'gale', 'heatwave', 'fog', 'thunderhead', 'hush'] as const;

const num = (x: unknown, fallback = 0): number => (typeof x === 'number' && Number.isFinite(x) ? x : fallback);

/** Fighters that are part of the scenery or a mode (training dummies, creatures): not counted as players or bots. */
export const isExtraFighter = (fighterId: string): boolean => fighterId === 'dummy' || fighterId.startsWith('creature.');

export class Match {
  readonly events = new Emitter<MatchEvents>();
  readonly sim: Sim;
  readonly session: Session;
  readonly world: IWorldQuery;
  readonly props = new Map<number, MatchProp>();
  readonly scores = new Map<number, ScoreRow>();
  readonly bots: BotDriver | null;

  /** Replicated state of the running mode. */
  mode: ModeState = { id: 'roam', seq: 0, phase: 'live', t0: 0, t1: null, data: {} };
  modeDef: ModeDef;
  env: EnvState = { day0: 0, weather: 'clear', wAt: 0, wEnd: 0, next: '', nextAt: 0 };
  /** Bots the host keeps in the room; null = fill up to the mode's wish. */
  botCount: number | null = null;

  private readonly modes: Record<string, ModeDef>;
  private readonly offs: (() => void)[] = [];
  private readonly snap = new Uint8Array(SNAPSHOT_BYTES);
  private tickNo = 0;
  private scoresDirty = false;
  private scoresAt = 0;
  private botsAt = 0;
  private envAt = 0;
  private awardsAt = 0;
  private awardsHead: { headline: string; highlight?: string } | null = null;
  private readonly remoteStats = new Map<number, Record<string, number>>();
  private started = false;
  private rngState: number;

  constructor(opts: MatchOptions) {
    this.session = opts.session;
    this.world = opts.world;
    this.modes = opts.modes;
    this.modeDef = opts.modes.roam;
    this.rngState = (opts.seed ?? 1) >>> 0 || 1;
    this.sim = new Sim({ world: opts.world, col: opts.col, ctl: opts.ctl, net: new SessionSimNet(opts.session), seed: opts.seed ?? 1 });
    this.sim.pickSpawn = (f) => this.modeDef.spawn?.(this, f) ?? this.defaultSpawn(f);
    this.bots = opts.bots ? opts.bots(this.sim) : null;
  }

  get isHost(): boolean { return this.session.isHost; }
  get myId(): number { return this.session.myId; }
  /** Session time in seconds. */
  get now(): number { return this.session.now(); }
  /** The human player's fighter on this client. */
  get me(): SimFighter | null { return this.sim.localPlayer; }

  /** A deterministic-enough random number for host decisions. */
  random(): number {
    let x = this.rngState;
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    this.rngState = x || 1;
    return x / 4294967296;
  }

  // =========================================================================
  // Lifecycle
  // =========================================================================

  /** Attach to the session. Call once, right after the session promise resolves and before its first tick. */
  start(): void {
    if (this.started) return;
    this.started = true;
    const s = this.session;
    this.offs.push(
      s.on('event', ({ ev, from }) => this.onEvent(ev, from)),
      s.on('state', ({ playerId, time, bytes }) => {
        const f = this.sim.fighters.get(playerId);
        if (f && !f.local) this.sim.readSnapshot(f, bytes, time);
      }),
      s.on('playerJoin', ({ player }) => {
        const f = this.addFor(player);
        if (this.isHost && f) this.modeDef.hostJoin?.(this, f);
        this.events.emit('roster', undefined);
      }),
      s.on('playerLeave', ({ player }) => {
        this.dropFighter(player.id);
        if (this.isHost) this.modeDef.hostLeave?.(this, player.id);
        this.events.emit('roster', undefined);
      }),
      s.on('playerUpdate', ({ player, patch }) => {
        const f = this.sim.fighters.get(player.id);
        if (f) {
          if (patch.fighter !== undefined && f.def.id !== this.defFor(player)) this.sim.setFighterDef(f.id, this.defFor(player));
          if (patch.team !== undefined) this.sim.setTeam(f.id, player.team);
          if (patch.name !== undefined) f.name = player.name;
        }
        this.events.emit('roster', undefined);
      }),
      s.on('room', ({ patch }) => this.applyRoom(patch)),
      s.on('welcome', ({ extra }) => this.applyWelcome(extra)),
      s.on('becameHost', () => {
        this.resync();
        this.adoptRoom();
        this.modeDef.hostResume?.(this);
        this.events.emit('host', undefined);
      }),
      s.on('rejoined', () => this.resync()),
      s.on('pings', () => this.events.emit('roster', undefined)),
      this.sim.events.on('ko', (ko) => { if (this.isHost) this.hostKo(ko); }),
    );
    s.welcomeProvider = () => ({ entities: this.sim.entityEvents() });
    this.applyRoom(s.roomState as Record<string, unknown>);
    this.resync();
    if (this.isHost) this.adoptRoom();
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.modeDef.exit?.(this);
    this.clearProps();
    for (const f of [...this.sim.fighters.values()]) this.dropFighter(f.id);
    this.sim.clearEntities();
    this.events.clear();
  }

  /** One fixed step. Fill the local player's intent before calling. */
  tick(dt: number): void {
    this.session.tick(dt);
    if (this.isHost) this.hostTick(dt);
    this.modeDef.tick?.(this, dt);
    this.sim.step(dt);
    if ((++this.tickNo & 1) === 0) this.sendSnapshots();
  }

  private sendSnapshots(): void {
    const list = this.sim.fighterList;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (!f.local) continue;
      this.sim.writeSnapshot(f, this.snap);
      this.session.setState(f.id, this.snap);
    }
  }

  // =========================================================================
  // Roster
  // =========================================================================

  private defFor(p: PlayerInfo): string {
    if (hasFighter(p.fighter)) return p.fighter;
    const list = playableFighters();
    if (list.length === 0) throw new Error('no fighters are registered');
    return list[p.id % list.length].id;
  }

  private ownsFighter(p: PlayerInfo): boolean {
    return p.id === this.session.myId || (this.session.isHost && p.isBot);
  }

  private addFor(p: PlayerInfo, at?: SpawnChoice): SimFighter | null {
    const local = this.ownsFighter(p);
    const f = this.sim.addFighter(
      { id: p.id, def: this.defFor(p), name: p.name, team: p.team, isBot: p.isBot, local },
      at ?? (local ? this.joinSpawn(p.id) : undefined),
    );
    if (local && p.isBot && this.bots && !this.bots.has(p.id)) this.bots.add(p.id, (p.id * 7919 + this.mode.seq * 31 + 17) >>> 0);
    return f;
  }

  private dropFighter(id: number): void {
    this.bots?.remove(id);
    this.sim.removeFighter(id);
    this.remoteStats.delete(id);
  }

  /** Make the sim's fighters match the session roster exactly (after joining, a host change or a rejoin). */
  private resync(): void {
    const players = this.session.players;
    const mine = this.sim.localPlayer;
    const keep: SpawnChoice | null = mine ? { pos: v3(mine.body.pos.x, mine.body.pos.y, mine.body.pos.z), yaw: mine.body.yaw } : null;
    for (const f of [...this.sim.fighters.values()]) {
      const p = players.get(f.id);
      if (!p || this.ownsFighter(p) !== f.local || p.isBot !== f.isBot) this.dropFighter(f.id);
    }
    for (const p of players.values()) {
      const f = this.sim.fighters.get(p.id);
      if (!f) {
        this.addFor(p, p.id === this.session.myId && keep ? keep : undefined);
      } else {
        if (f.def.id !== this.defFor(p)) this.sim.setFighterDef(f.id, this.defFor(p));
        if (f.team !== p.team) this.sim.setTeam(f.id, p.team);
        f.name = p.name;
        if (f.local && f.isBot && this.bots && !this.bots.has(f.id)) this.bots.add(f.id, (f.id * 7919 + 17) >>> 0);
      }
    }
    this.events.emit('roster', undefined);
  }

  private applyWelcome(extra: unknown): void {
    const list = (extra as { entities?: unknown } | null)?.entities;
    if (!Array.isArray(list)) return;
    for (const ev of list) this.sim.handleNet(ev as SimNetEvent, this.session.hostId);
  }

  // =========================================================================
  // Spawns
  // =========================================================================

  /** World spawn points of a group ('hub', 'ffa', a camp name…). */
  spawnsOf(group: string): SpawnPoint[] {
    return this.world.data.spawns.filter((s) => s.group === group);
  }

  private joinSpawn(id: number): SpawnChoice {
    const hub = this.spawnsOf('hub');
    const list = hub.length > 0 ? hub : this.world.data.spawns;
    if (list.length === 0) return { pos: v3(0, this.world.heightAt(0, 0), 0), yaw: 0 };
    const s = list[id % list.length];
    return { pos: v3(s.x, s.y, s.z), yaw: s.yaw };
  }

  /**
   * The best of `list` for a fighter: far enough from every living enemy, and otherwise as near as possible to
   * `near` (or simply the safest when `near` is omitted).
   */
  pickSpawn(f: Fighter, list: readonly SpawnPoint[], near?: Vec3): SpawnChoice {
    if (list.length === 0) return this.joinSpawn(f.id);
    const fighters = this.sim.fighterList;
    let best = list[0];
    let bestScore = -Infinity;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      let enemy = 1e9;
      for (let k = 0; k < fighters.length; k++) {
        const o = fighters[k];
        if (o === f || !o.alive || !this.sim.isEnemy(f, o)) continue;
        const d = Math.hypot(o.body.pos.x - s.x, o.body.pos.z - s.z);
        if (d < enemy) enemy = d;
      }
      const safe = Math.min(enemy, 40);
      const far = near ? Math.hypot(near.x - s.x, near.z - s.z) : 0;
      const score = safe * 4 - far + this.random() * 6;
      if (score > bestScore) { bestScore = score; best = s; }
    }
    return { pos: v3(best.x, best.y, best.z), yaw: best.yaw };
  }

  private defaultSpawn(f: Fighter): SpawnChoice {
    // free roam: the nearest camp or hub spawn to where the fighter fell
    const all = this.world.data.spawns.filter((s) => s.group !== 'ffa');
    return this.pickSpawn(f, all.length > 0 ? all : this.world.data.spawns, f.body.pos);
  }

  // =========================================================================
  // Events
  // =========================================================================

  private onEvent(ev: NetEvent, from: number): void {
    if (!isGameEvent(ev)) {
      this.sim.handleNet(ev as unknown as SimNetEvent, from);
      return;
    }
    try {
      this.onGameEvent(ev, from);
    } catch (err) {
      console.error(`[match] dropped a bad '${ev.t}' event from ${from}`, err);
    }
  }

  private onGameEvent(ev: NetEvent, from: number): void {
    switch (ev.t) {
      case 'g.cmd':
        if (from === this.session.hostId) this.onCommand(ev);
        break;
      case 'g.chat': {
        const text = typeof ev.text === 'string' ? ev.text.slice(0, 200) : '';
        const p = this.session.players.get(from);
        if (text && p) this.events.emit('chat', { from, name: p.name, text });
        break;
      }
      case 'g.emote':
        this.events.emit('emote', { from, index: num(ev.i) | 0 });
        break;
      case 'g.ping': {
        const p = ev.p as number[] | undefined;
        if (Array.isArray(p) && p.length === 3) this.events.emit('ping', { from, kind: String(ev.k) as PingKind, pos: v3(num(p[0]), num(p[1]), num(p[2])) });
        break;
      }
      case 'g.sig':
        if (typeof ev.n === 'string') this.events.emit('signal', { from, name: ev.n, data: (ev.d ?? {}) as Record<string, unknown> });
        break;
      case 'g.stats':
        if (this.isHost && ev.s && typeof ev.s === 'object') this.remoteStats.set(num(ev.f, -1), ev.s as Record<string, number>);
        break;
      case 'g.ask':
        if (this.isHost) this.onAsk(ev, from);
        break;
    }
  }

  /** Send a "g." event to every other client and handle it here too. */
  private broadcast(ev: NetEvent): void {
    this.session.send(ev, 'all');
    this.onGameEvent(ev, this.session.myId);
  }

  chat(text: string): void {
    const t = text.trim().slice(0, 200);
    if (t) this.broadcast({ t: 'g.chat', text: t });
  }

  emote(index: number): void {
    this.broadcast({ t: 'g.emote', i: index });
  }

  ping(kind: PingKind, pos: Vec3): void {
    this.broadcast({ t: 'g.ping', k: kind, p: [Math.round(pos.x * 10) / 10, Math.round(pos.y * 10) / 10, Math.round(pos.z * 10) / 10] });
  }

  /**
   * Tell every client (this one included) that something happened in the world: a bell was rung, a secret was
   * found. Arrives as the `signal` event. Not for combat and not authoritative: anyone may send one.
   */
  signal(name: string, data: Record<string, unknown> = {}): void {
    this.broadcast({ t: 'g.sig', n: name, d: data });
  }

  /** Change the fighter this player plays (takes effect at once; the kit state resets). */
  pickFighter(defId: string): void {
    if (!hasFighter(defId)) return;
    this.session.updateSelf({ fighter: defId });
  }

  // ---- requests a non-host makes of the host ------------------------------

  /** Ask the host for something only it can do. On the host this acts at once. */
  ask(what: 'mode' | 'stop' | 'addBot' | 'removeBot', arg?: string): void {
    const ev: NetEvent = { t: 'g.ask', w: what, a: arg ?? '' };
    if (this.isHost) this.onAsk(ev, this.session.myId); else this.session.send(ev, 'host');
  }

  private onAsk(ev: NetEvent, from: number): void {
    // Only the host's own player may change the room; everyone else's requests are ignored.
    if (from !== this.session.myId) return;
    switch (ev.w) {
      case 'mode': this.startMode(String(ev.a) as ModeId); break;
      case 'stop': this.startMode('roam'); break;
      case 'addBot': this.setBotCount(this.countBots() + 1); break;
      case 'removeBot': this.setBotCount(Math.max(0, this.countBots() - 1)); break;
    }
  }

  // =========================================================================
  // Commands (host → every client, including itself)
  // =========================================================================

  private command(c: Record<string, unknown>): void {
    const ev = { t: 'g.cmd', ...c } as NetEvent;
    this.session.send(ev, 'all');
    this.onCommand(ev);
  }

  private onCommand(ev: NetEvent): void {
    const sim = this.sim;
    const f = typeof ev.f === 'number' ? sim.fighters.get(ev.f) : undefined;
    switch (ev.c) {
      case 'respawn': {
        const p = ev.p as number[];
        if (!f || !f.local || !Array.isArray(p)) break;
        if (ev.r) sim.resetFighter(f, false);
        sim.respawn(f, v3(num(p[0]), num(p[1]), num(p[2])), num(ev.y));
        break;
      }
      case 'respawnAll': {
        const group = String(ev.g ?? '');
        const list = group ? this.spawnsOf(group) : [];
        const fighters = sim.fighterList;
        for (let i = 0; i < fighters.length; i++) {
          const o = fighters[i];
          if (!o.local) continue;
          if (ev.r) sim.resetFighter(o, false);
          const s = list.length > 0 ? this.pickSpawn(o, list) : (this.modeDef.spawn?.(this, o) ?? this.defaultSpawn(o));
          sim.respawn(o, s.pos, s.yaw);
        }
        break;
      }
      case 'kill':
        if (f && f.local && f.alive) sim.kill(f, -1, 'zone');
        break;
      case 'reset':
        if (f) sim.resetFighter(f, !!ev.s);
        else for (const o of sim.fighterList) sim.resetFighter(o, !!ev.s);
        break;
      case 'mods':
        if (f && ev.m && typeof ev.m === 'object') {
          const m = ev.m as Record<string, unknown>;
          const mods = f.mods as unknown as Record<string, number>;
          for (const k of Object.keys(mods)) if (typeof m[k] === 'number') mods[k] = m[k] as number;
          if (f.local && typeof m.hp === 'number') { f.maxHp = m.hp; f.hp = Math.min(f.hp, f.maxHp); if (m.heal) f.hp = f.maxHp; }
          else if (typeof m.hp === 'number') f.maxHp = m.hp;
        }
        break;
      case 'clear':
        sim.clearEntities();
        break;
      case 'banner':
        if (ev.to === undefined || ev.to === this.session.myId) {
          this.events.emit('banner', {
            title: String(ev.title ?? ''), subtitle: ev.sub === undefined ? undefined : String(ev.sub),
            seconds: ev.secs === undefined ? undefined : num(ev.secs), tone: ev.tone as 'neutral' | 'win' | 'loss' | undefined,
          });
        }
        break;
      case 'toast':
        if (ev.to === undefined || ev.to === this.session.myId) this.events.emit('toast', { text: String(ev.text ?? ''), kind: ev.kind as 'info' | 'good' | 'warn' | undefined });
        break;
      case 'awards':
        this.events.emit('awards', ev.d as AwardsData);
        break;
      case 'm':
        if (ev.seq === this.mode.seq) this.modeDef.message?.(this, (ev.d ?? {}) as Record<string, unknown>);
        break;
    }
  }

  // ---- helpers for modes (host only unless noted) --------------------------

  /** Bring a fighter back at a place (its owner does it). `reset` also restores health, Breath and cooldowns. */
  respawn(id: number, at: SpawnChoice, reset = true): void {
    this.command({ c: 'respawn', f: id, p: [at.pos.x, at.pos.y, at.pos.z], y: at.yaw, r: reset ? 1 : 0 });
  }

  /** Every fighter respawns: at a spawn group's points, or where the mode's `spawn` says when `group` is ''. */
  respawnAll(group = '', reset = true): void {
    this.command({ c: 'respawnAll', g: group, r: reset ? 1 : 0 });
  }

  killFighter(id: number): void {
    this.command({ c: 'kill', f: id });
  }

  /** Reset one fighter's combat state (or everyone's when `id` is omitted). `stats` also clears the counters. */
  resetFighters(id?: number, stats = false): void {
    this.command(id === undefined ? { c: 'reset', s: stats ? 1 : 0 } : { c: 'reset', f: id, s: stats ? 1 : 0 });
  }

  /**
   * Mode modifiers on a fighter: any of damage, knockTaken, knockDealt, cooldown, scale, breathRegen, plus
   * `hp` (new maximum health) and `heal: 1` to fill it.
   */
  setMods(id: number, mods: Record<string, number>): void {
    this.command({ c: 'mods', f: id, m: mods });
  }

  setTeam(id: number, team: number): void {
    if (this.session.players.get(id)?.team !== team) this.session.setPlayer(id, { team });
  }

  /** Remove every projectile, zone and construct on every client. */
  clearEntities(): void {
    this.command({ c: 'clear' });
  }

  banner(title: string, subtitle?: string, seconds?: number, tone?: 'neutral' | 'win' | 'loss', to?: number): void {
    const c: Record<string, unknown> = { c: 'banner', title };
    if (subtitle !== undefined) c.sub = subtitle;
    if (seconds !== undefined) c.secs = seconds;
    if (tone !== undefined) c.tone = tone;
    if (to !== undefined) c.to = to;
    this.command(c);
  }

  toast(text: string, kind?: 'info' | 'good' | 'warn', to?: number): void {
    const c: Record<string, unknown> = { c: 'toast', text };
    if (kind !== undefined) c.kind = kind;
    if (to !== undefined) c.to = to;
    this.command(c);
  }

  /** A mode-specific message to every client's `ModeDef.message` (including the host's). */
  send(msg: Record<string, unknown>): void {
    this.command({ c: 'm', seq: this.mode.seq, d: msg });
  }

  botGoal(id: number, goal: BotGoal): void {
    this.bots?.setGoal(id, goal);
  }

  // =========================================================================
  // Room state
  // =========================================================================

  private applyRoom(patch: Record<string, unknown>): void {
    if (patch.rules && typeof patch.rules === 'object') Object.assign(this.sim.rules, DEFAULT_RULES, patch.rules as Partial<SimRules>);
    if (patch.env && typeof patch.env === 'object') {
      Object.assign(this.env, patch.env as EnvState);
      this.events.emit('env', this.env);
    }
    if (patch.scores && typeof patch.scores === 'object' && !this.isHost) {
      this.scores.clear();
      for (const [k, v] of Object.entries(patch.scores as Record<string, number[]>)) {
        if (Array.isArray(v)) this.scores.set(Number(k), { score: num(v[0]), kos: num(v[1]), deaths: num(v[2]) });
      }
      this.events.emit('roster', undefined);
    }
    if (patch.mode && typeof patch.mode === 'object') this.applyMode(patch.mode as ModeState);
  }

  private applyMode(next: ModeState): void {
    const prev = this.mode;
    const changed = next.seq !== prev.seq || next.id !== prev.id;
    const ended = next.phase === 'ended' && prev.phase !== 'ended';
    if (changed) {
      this.modeDef.exit?.(this);
      this.clearProps();
      this.modeDef = this.modes[next.id] ?? this.modes.roam;
    }
    this.mode = { id: next.id, seq: next.seq, phase: next.phase, t0: next.t0, t1: next.t1, data: next.data ?? {} };
    if (changed) this.modeDef.enter?.(this);
    if (ended) this.reportStats();
    this.events.emit('mode', this.mode);
  }

  private patchMode(): void {
    const m = this.mode;
    this.session.patchRoom({ mode: { id: m.id, seq: m.seq, phase: m.phase, t0: m.t0, t1: m.t1, data: m.data } });
  }

  /** Host: merge into the mode's public data. */
  setData(patch: Record<string, unknown>): void {
    if (!this.isHost) return;
    this.mode = { ...this.mode, data: { ...this.mode.data, ...patch } };
    this.patchMode();
    this.events.emit('mode', this.mode);
  }

  /** Host: change the simulation rules for everyone (merged over the defaults and the mode's own rules). */
  setRules(rules: Partial<SimRules>): void {
    if (!this.isHost) return;
    const merged = { ...this.modeDef.rules, ...rules };
    Object.assign(this.sim.rules, DEFAULT_RULES, merged);
    this.session.patchRoom({ rules: merged });
  }

  /** Host: the first time this client is in charge of the room, fill in whatever the room state lacks. */
  private adoptRoom(): void {
    const room = this.session.roomState;
    const patch: Record<string, unknown> = {};
    if (!room.mode) patch.mode = { id: 'roam', seq: 1, phase: 'live', t0: this.now, t1: null, data: {} };
    if (!room.rules) patch.rules = this.modes.roam.rules;
    if (!room.env) {
      // start the day in mid-morning
      patch.env = { day0: this.now - DAY_SECONDS * 0.36, weather: 'clear', wAt: this.now, wEnd: this.now + 150 + this.random() * 120, next: '', nextAt: 0 };
    }
    if (Object.keys(patch).length > 0) {
      this.session.patchRoom(patch);
      this.applyRoom(patch);
    }
    // scores: the host's map is the truth from now on
    const rs = room.scores as Record<string, number[]> | undefined;
    if (rs && this.scores.size === 0) {
      for (const [k, v] of Object.entries(rs)) if (Array.isArray(v)) this.scores.set(Number(k), { score: num(v[0]), kos: num(v[1]), deaths: num(v[2]) });
    }
  }

  // =========================================================================
  // Host: modes
  // =========================================================================

  /** Host: start a mode (or return to free roam). */
  startMode(id: ModeId): void {
    if (!this.isHost) return;
    const def = this.modes[id];
    if (!def) return;
    const now = this.now;
    this.awardsAt = 0;
    this.awardsHead = null;
    this.remoteStats.clear();
    this.scores.clear();
    this.scoresDirty = false;
    const next: ModeState = {
      id, seq: this.mode.seq + 1, phase: def.countdown > 0 ? 'starting' : 'live', t0: now,
      t1: def.countdown > 0 ? now + def.countdown : null, data: {},
    };
    const rules = next.phase === 'starting' ? { ...def.rules, pvp: false } : def.rules;
    this.session.patchRoom({ mode: next, rules, scores: {} });
    Object.assign(this.sim.rules, DEFAULT_RULES, rules);
    this.applyMode(next);
    this.events.emit('roster', undefined);
    this.botsAt = 0;
    this.resetFighters(undefined, true);
    def.hostStart?.(this);
  }

  /** Host: change the phase of the running mode. `seconds` sets when it ends (null = open-ended). */
  setPhase(phase: ModeState['phase'], seconds: number | null = null): void {
    if (!this.isHost) return;
    const now = this.now;
    const ended = phase === 'ended' && this.mode.phase !== 'ended';
    this.mode = { ...this.mode, phase, t0: now, t1: seconds === null ? null : now + seconds };
    this.patchMode();
    if (ended) this.reportStats();
    this.events.emit('mode', this.mode);
  }

  /**
   * Host: the mode is over. Shows the result banner, gathers everyone's statistics, runs the awards ceremony and
   * then returns the room to free roam.
   */
  endMode(headline: string, highlight?: string): void {
    if (!this.isHost || this.mode.phase === 'ended' || this.mode.id === 'roam') return;
    this.setRules({ pvp: false });
    this.setPhase('ended', AWARDS_SECONDS + 1.5);
    this.awardsHead = highlight === undefined ? { headline } : { headline, highlight };
    this.awardsAt = this.now + 1.2;
  }

  /** Every client: when a mode ends, tell the host the statistics only this client knows. */
  private reportStats(): void {
    const list = this.sim.fighterList;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (!f.local) continue;
      const s = f.stats as unknown as Record<string, number>;
      const out: Record<string, number> = {};
      for (const k of Object.keys(s)) out[k] = Math.round(s[k] * 10) / 10;
      if (this.isHost) this.remoteStats.set(f.id, out);
      else this.session.send({ t: 'g.stats', f: f.id, s: out }, 'host');
    }
  }

  private hostKo(ko: SimEvents['ko']): void {
    if (this.mode.phase !== 'live') return;
    const v = this.scoreOf(ko.victim.id);
    v.deaths++;
    const killer = ko.killer && ko.killer !== ko.victim ? ko.killer : null;
    if (killer) this.scoreOf(killer.id).kos++;
    if (this.modeDef.hostKo) this.modeDef.hostKo(this, ko);
    else if (killer) this.scoreOf(killer.id).score++;
    this.scoresDirty = true;
  }

  /** The score row of a fighter (created on first use). Host: call `touchScores` after changing one. */
  scoreOf(id: number): ScoreRow {
    let r = this.scores.get(id);
    if (!r) { r = { score: 0, kos: 0, deaths: 0 }; this.scores.set(id, r); }
    return r;
  }

  /** Host: add to a fighter's score. */
  addScore(id: number, delta: number): void {
    if (!this.isHost) return;
    this.scoreOf(id).score += delta;
    this.scoresDirty = true;
  }

  /** Host: scores were changed directly. */
  touchScores(): void {
    this.scoresDirty = true;
  }

  /** Ids ordered by score, best first (ties: fewer deaths, then lower id). */
  ranking(): number[] {
    const ids = [...this.sim.fighters.keys()];
    return ids.sort((a, b) => {
      const ra = this.scores.get(a), rb = this.scores.get(b);
      return (rb?.score ?? 0) - (ra?.score ?? 0) || (ra?.deaths ?? 0) - (rb?.deaths ?? 0) || a - b;
    });
  }

  private flushScores(): void {
    const out: Record<string, number[]> = {};
    for (const [id, r] of this.scores) if (this.sim.fighters.has(id)) out[id] = [r.score, r.kos, r.deaths];
    this.session.patchRoom({ scores: out });
    this.scoresDirty = false;
    this.events.emit('roster', undefined);
  }

  // =========================================================================
  // Host: bots, clock, weather
  // =========================================================================

  private countBots(): number {
    let n = 0;
    for (const p of this.session.players.values()) if (p.isBot && !isExtraFighter(p.fighter)) n++;
    return n;
  }

  /** Host: keep exactly this many bots (null = fill to what the mode wants). */
  setBotCount(n: number | null): void {
    this.botCount = n === null ? null : Math.max(0, Math.min(7, Math.round(n)));
    this.botsAt = 0;
  }

  private manageBots(): void {
    if (!this.bots) return;
    let humans = 0;
    const botIds: number[] = [];
    const names = new Set<string>();
    const used = new Set<string>();
    for (const p of this.session.players.values()) {
      names.add(p.name);
      if (isExtraFighter(p.fighter)) continue;
      used.add(p.fighter);
      if (p.isBot) botIds.push(p.id); else humans++;
    }
    const want = this.botCount ?? Math.max(0, this.modeDef.fill - humans);
    if (botIds.length < want) {
      const all = playableFighters();
      if (all.length === 0) return;
      const fresh = all.filter((d) => !used.has(d.id));
      const pool = fresh.length > 0 ? fresh : all;
      const def = pool[Math.floor(this.random() * pool.length) % pool.length];
      this.session.addBot({ name: this.bots.pickName(names), fighter: def.id, team: 0 });
    } else if (botIds.length > want) {
      this.session.removeBot(botIds[botIds.length - 1]);
    }
  }

  private manageEnv(now: number): void {
    const e = this.env;
    let changed = false;
    if (e.next && now >= e.nextAt) {
      // the announced weather arrives
      e.weather = e.next; e.wAt = now; e.wEnd = now + 75 + this.random() * 50; e.next = ''; e.nextAt = 0;
      changed = true;
    } else if (!e.next && now >= e.wEnd) {
      if (e.weather !== 'clear' && e.weather !== 'overcast') {
        e.weather = this.random() < 0.3 ? 'overcast' : 'clear'; e.wAt = now; e.wEnd = now + 170 + this.random() * 160;
      } else {
        // announce what is coming 25 s ahead
        e.next = WEATHERS[Math.floor(this.random() * WEATHERS.length) % WEATHERS.length];
        e.nextAt = now + 25;
        e.wEnd = e.nextAt;
      }
      changed = true;
    }
    if (changed) {
      this.session.patchRoom({ env: { ...e } });
      this.events.emit('env', e);
    }
  }

  private hostTick(dt: number): void {
    const now = this.now;
    this.bots?.update(dt);
    if (now >= this.botsAt) { this.botsAt = now + 0.6; this.manageBots(); }
    if (now >= this.envAt) { this.envAt = now + 1; this.manageEnv(now); }

    const m = this.mode;
    if (m.phase === 'starting' && m.t1 !== null && now >= m.t1) {
      this.setRules({});
      this.setPhase('live', null);
      this.modeDef.hostLive?.(this);
    }
    if (m.phase !== 'ended') this.modeDef.hostTick?.(this, dt);

    if (this.awardsAt > 0 && now >= this.awardsAt) {
      this.awardsAt = 0;
      const data = buildAwards(this, this.awardsHead ?? { headline: this.modeDef.name }, this.remoteStats);
      this.command({ c: 'awards', d: data });
    }
    if (this.mode.phase === 'ended' && this.mode.t1 !== null && now >= this.mode.t1) this.startMode('roam');

    if (this.scoresDirty && now >= this.scoresAt) { this.scoresAt = now + 0.2; this.flushScores(); }
  }

  // =========================================================================
  // Arena props (every client; modes add them in `enter` or from messages)
  // =========================================================================

  addProp(p: Omit<MatchProp, 'wear'> & { wear?: number }): MatchProp {
    const prop: MatchProp = { ...p, wear: p.wear ?? 0 };
    this.removeProp(prop.id);
    this.props.set(prop.id, prop);
    if (prop.solid) {
      this.sim.col.addDynamic({
        id: PROP_DYN_BASE + prop.id,
        shape: prop.shape === 'box'
          ? { kind: 'box', x: prop.x, y: prop.y, z: prop.z, hx: prop.sx, hy: prop.sy, hz: prop.sz, yaw: prop.yaw, mat: Surface.Rock, tag: `prop:${prop.look}` }
          : { kind: 'cyl', x: prop.x, y: prop.y, z: prop.z, r: prop.sx, h: prop.sy, mat: Surface.Rock, tag: `prop:${prop.look}` },
        vy: 0,
        owner: -1,
      });
    }
    this.events.emit('propAdd', prop);
    return prop;
  }

  removeProp(id: number): void {
    const p = this.props.get(id);
    if (!p) return;
    this.props.delete(id);
    if (p.solid) this.sim.col.removeDynamic(PROP_DYN_BASE + id);
    this.events.emit('propRemove', p);
  }

  /** Change how a prop looks (wear, glow, colour). Its shape and place are fixed. */
  changeProp(id: number, patch: Partial<Pick<MatchProp, 'wear' | 'glow' | 'color'>>): void {
    const p = this.props.get(id);
    if (!p) return;
    Object.assign(p, patch);
    this.events.emit('propChange', p);
  }

  private clearProps(): void {
    for (const id of [...this.props.keys()]) this.removeProp(id);
  }

  // =========================================================================
  // Clock
  // =========================================================================

  /** Fraction of the island's day, 0–1 (0 = midnight, 0.5 = noon). */
  dayFraction(): number {
    const hold = this.env.hold;
    if (hold !== undefined && hold >= 0) return hold - Math.floor(hold);
    const t = (this.now - this.env.day0) / DAY_SECONDS;
    return t - Math.floor(t);
  }

  /**
   * Host: hold the island's clock at a day fraction (0 = midnight), or pass null to let the day run on from
   * wherever the clock stands. Every client follows.
   */
  holdDay(fraction: number | null): void {
    if (!this.isHost) return;
    const e = this.env;
    if (fraction === null) {
      if (e.hold === undefined || e.hold < 0) return;
      e.day0 = this.now - DAY_SECONDS * (e.hold - Math.floor(e.hold));
      e.hold = -1;
    } else {
      e.hold = fraction - Math.floor(fraction);
    }
    this.session.patchRoom({ env: { ...e } });
    this.events.emit('env', e);
  }

  /** Seconds left in the current phase, or null when it is open-ended. */
  timeLeft(): number | null {
    return this.mode.t1 === null ? null : Math.max(0, this.mode.t1 - this.now);
  }
}
