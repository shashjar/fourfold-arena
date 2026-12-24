// Session: roster, clock, reliable events, unreliable state replication and host migration on top of a Transport.
//
// Topology is a star. The host relays every client event, bundles everyone's latest state for every other
// peer at 30 Hz, owns the roster and the shared room state, and answers clock pings. The layer never looks
// inside game payloads.

import { Emitter } from '../core/events';
import { hashString, makeRng, type Rng } from '../core/math';
import { ClockSync } from './clock';
import { NetError, isNetErrorCode, toNetError, type NetErrorCode } from './errors';
import {
  BUCKET_BURST,
  BUCKET_RATE,
  BUNDLE_MAX_BYTES,
  DROP_SILENCE_MS,
  MAX_EVENT_CHARS,
  MAX_FRAME_CHARS,
  MAX_HUMANS,
  MAX_PLAYERS,
  MAX_STATE_BYTES,
  OP_BUNDLE,
  OP_HPING,
  OP_HPONG,
  OP_PING,
  OP_PONG,
  OP_STATE,
  PROTOCOL_VERSION,
  Reassembler,
  STATE_HZ,
  TokenBucket,
  WARN_SILENCE_MS,
  cleanFighter,
  cleanName,
  cleanTeam,
  fragment,
  isFiniteDeep,
  isPlainObject,
  randomToken,
} from './protocol';
import { startBackgroundTicker } from './ticker';
import { createTransport } from './transport';
import type { Channel, EventTarget, NetEvent, PlayerInfo, Transport, Wire } from './types';

// ---------------------------------------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------------------------------------

/** Why a player disappeared from the roster. */
export type LeaveReason = 'left' | 'kicked' | 'timeout' | 'host-lost';

/** The fields a player (or the host on their behalf) may change after joining. */
export type PlayerPatch = Partial<Pick<PlayerInfo, 'name' | 'fighter' | 'team'>>;

export interface SessionEvents {
  /** A reliable game event. `to` is the target the sender chose. */
  event: { ev: NetEvent; from: number; to: EventTarget };
  /** A remote player's state sample. `time` is its origin time on the shared clock, in seconds. `bytes` is yours to keep. */
  state: { playerId: number; time: number; bytes: Uint8Array };
  playerJoin: { player: PlayerInfo };
  playerLeave: { player: PlayerInfo; reason: LeaveReason };
  /** Name, fighter or team changed. (Ping changes arrive as `pings` instead.) */
  playerUpdate: { player: PlayerInfo; patch: PlayerPatch };
  /** `PlayerInfo.ping` values were refreshed (once a second). */
  pings: { players: ReadonlyMap<number, PlayerInfo> };
  /** Shared room state changed. Deleted keys appear in `patch` with the value `undefined`. `full` marks a wholesale resync. */
  room: { patch: Record<string, unknown>; full: boolean };
  /** Client only: the host's `welcomeProvider()` result, on first join and again after rejoining a new host. */
  welcome: { extra: unknown; rejoin: boolean };
  /** Client only: the host vanished; recovery has started. */
  hostLost: { reason: 'left' | 'timeout' | 'closed' };
  /** This peer took over as host. `previous` is the roster as it was before the old host was lost. */
  becameHost: { idMap: ReadonlyMap<number, number>; previous: PlayerInfo[] };
  /** This peer reconnected to the new host. `idMap` maps old player ids to current ones; players that are gone are absent. */
  rejoined: { idMap: ReadonlyMap<number, number> };
  /** The session is over and will emit nothing further. */
  closed: { code: NetErrorCode; text: string };
  /** Something was dropped or looks unhealthy. Informational. */
  warning: { text: string };
}

/** How the local player introduces itself. */
export interface Me {
  name: string;
  fighter: string;
}

export interface SessionOptions {
  /** Game build identifier. Host and client must present the same string or the join is refused with 'version-mismatch'. */
  appVersion?: string;
  /** Override the persisted per-browser identity (tests, bots running their own session). */
  clientKey?: string;
  /** How long a client waits for the host's welcome, in ms (default 10000). */
  handshakeTimeoutMs?: number;
  /** Recover automatically when the host is lost (default true). When false the session closes with 'no-host'. */
  autoRecover?: boolean;
}

export type SessionStatus = 'connecting' | 'host' | 'client' | 'recovering' | 'closed';

// ---------------------------------------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------------------------------------

const STATE_INTERVAL_MS = 1000 / STATE_HZ;
const BURST_PINGS = 10;
const BURST_INTERVAL_MS = 100;
const PING_INTERVAL_MS = 1000;
const MIN_SYNC_SAMPLES = 3;
const HELLO_TIMEOUT_MS = 5000;
const REJECT_LINGER_MS = 400;
const ID_REUSE_COOLDOWN_MS = 10000;
const RECOVERY_RANK_DELAY_MS = 1200;
const RECOVERY_JITTER_MS = 200;
/** After an announced host exit, how soon those not first in line start looking for the new host. */
const EARLY_JOIN_DELAY_MS = 900;
const RECOVERY_DEADLINE_MS = 60000;
const REJOIN_GRACE_MS = 15000;
const CLIENT_KEY_STORAGE = 'fourfold.clientKey';
const PUMP_MIN_GAP_MS = 20;
/** A host whose own loop stalled this long has been given up on by its clients. */
const STALL_MS = 5000;
/** After a stall, clients leaving within this window count as "the room moved on", not as ordinary leaves. */
const STALL_WATCH_MS = 5000;
/** A host that steps down trusts its own clock about as much as a sample with this round trip. */
const STEP_DOWN_PRIOR_RTT_MS = 40;
/** When a host finds itself deserted it looks for a rival host now and twice more, at these delays. */
const RIVAL_CHECK_DELAYS_MS = [0, 8000, 25000];

interface Link {
  conn: number;
  /** Player id; -1 until the hello is accepted, -2 once rejected or kicked. */
  id: number;
  joinedAt: number;
  lastHeard: number;
  warned: boolean;
  bucket: TokenBucket;
  /** Local time at which to cut the connection (after a rejection), or 0. */
  closeAt: number;
  rtt: number;
  hpSeq: number;
  hpSeqs: Int32Array;
  hpSent: Float64Array;
  lastBundleAt: number;
}

interface Slot {
  /** Origin time on the host clock, integer ms. */
  t: number;
  len: number;
  bytes: Uint8Array;
  /** Local time of the last update. */
  updatedAt: number;
}

interface Handshake {
  resolve: () => void;
  reject: (e: NetError) => void;
  deadline: number;
  welcomedAt: number;
  rejoin: boolean;
}

interface Recovery {
  prev: PlayerInfo[];
  prevMyId: number;
  deadline: number;
  nextAttemptAt: number;
  /** From this moment on an attempt may claim the room; before it, attempts only look for a new host to join. */
  claimAt: number;
  busy: boolean;
  attempts: number;
}

interface WelcomeWire {
  v: number;
  you: number;
  host: number;
  key: string;
  players: PlayerInfo[];
  room: Record<string, unknown>;
  extra: unknown;
}

let memoryClientKey: string | null = null;

/** The persisted per-browser identity, created on first use (falls back to memory when storage is unavailable). */
export const getClientKey = (): string => {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (ls) {
      const existing = ls.getItem(CLIENT_KEY_STORAGE);
      if (existing && existing.length >= 8 && existing.length <= 48) return existing;
      const fresh = randomToken(16);
      ls.setItem(CLIENT_KEY_STORAGE, fresh);
      return fresh;
    }
  } catch {
    // storage blocked: fall through
  }
  if (!memoryClientKey) memoryClientKey = randomToken(16);
  return memoryClientKey;
};

const copyPlayer = (p: PlayerInfo): PlayerInfo => ({
  id: p.id,
  name: p.name,
  fighter: p.fighter,
  team: p.team,
  isBot: p.isBot,
  joinOrder: p.joinOrder,
  ping: p.ping,
  clientKey: p.clientKey,
});

const isPlayerId = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < MAX_PLAYERS;

const parsePlayer = (x: unknown): PlayerInfo | null => {
  if (!isPlainObject(x) || !isPlayerId(x.id) || typeof x.clientKey !== 'string') return null;
  return {
    id: x.id,
    name: cleanName(x.name),
    fighter: cleanFighter(x.fighter),
    team: cleanTeam(x.team),
    isBot: x.isBot === true,
    joinOrder: typeof x.joinOrder === 'number' && Number.isFinite(x.joinOrder) ? x.joinOrder : 0,
    ping: typeof x.ping === 'number' && Number.isFinite(x.ping) ? x.ping : 0,
    clientKey: x.clientKey,
  };
};

const normalizeRoom = (room: string): string => {
  const code = String(room ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (code.length < 3 || code.length > 12) throw new NetError('no-host', 'That room code is not valid.');
  return code;
};

/**
 * One player's membership of a room.
 *
 * Create with `Session.host`, `Session.join` or `Session.hostOrJoin`, attach listeners, then call `tick()`
 * every frame. Events that arrive before the first `tick()` are held, so nothing is lost while listeners are
 * being attached. The session keeps its heartbeats, relaying and clock running from a background timer when
 * `tick()` stops being called (hidden tab).
 */
export class Session extends Emitter<SessionEvents> {
  /** Claim `room` and become its host. Rejects with `NetError('room-taken')` if it already has one. */
  static async host(room: string, me: Me, transport: Transport = createTransport(), opts: SessionOptions = {}): Promise<Session> {
    const s = new Session(room, me, transport, opts);
    s.attach();
    s.hold = [];
    try {
      await transport.host(s.room);
    } catch (e) {
      s.dispose();
      throw toNetError(e);
    }
    if (s.mode === 'closed') throw new NetError('closed');
    s.initHost();
    s.drainHold();
    s.released = true;
    return s;
  }

  /** Join the host of `room`. Rejects with 'no-host', 'room-full', 'version-mismatch', 'kicked', 'timeout' or 'broker-unreachable'. */
  static async join(room: string, me: Me, transport: Transport = createTransport(), opts: SessionOptions = {}): Promise<Session> {
    const s = new Session(room, me, transport, opts);
    s.attach();
    try {
      await transport.join(s.room);
      if (s.mode === 'closed') throw new NetError('closed');
      await s.handshake(false);
    } catch (e) {
      s.dispose();
      throw toNetError(e);
    }
    s.released = true;
    return s;
  }

  /**
   * Claim-first: become host if the room is free, otherwise join it. If the room id turns out to be held by a
   * host that no longer answers, one more round lets the transport fall back to the room's spare id.
   */
  static async hostOrJoin(room: string, me: Me, transport: Transport = createTransport(), opts: SessionOptions = {}): Promise<Session> {
    let last: NetError = new NetError('no-host');
    for (let round = 0; round < 3; round++) {
      try {
        return await Session.host(room, me, transport, opts);
      } catch (e) {
        last = toNetError(e);
        if (last.code !== 'room-taken') throw last;
      }
      try {
        return await Session.join(room, me, transport, opts);
      } catch (e) {
        last = toNetError(e);
        if (last.code !== 'no-host') throw last;
      }
    }
    throw last;
  }

  /** Room code (upper case). */
  readonly room: string;

  /** Host: supply extra data for a joiner's welcome (the game snapshot). Must return something JSON-serialisable. */
  welcomeProvider: (() => unknown) | null = null;

  /** Traffic counters since the session started. */
  readonly stats = { relIn: 0, relOut: 0, unrelIn: 0, unrelOut: 0, bytesIn: 0, bytesOut: 0, dropped: 0 };

  private readonly t: Transport;
  private readonly clock: () => number;
  private readonly appVersion: string;
  private readonly handshakeTimeoutMs: number;
  private readonly autoRecover: boolean;
  private readonly rng: Rng;
  private readonly meInfo: Me;

  private mode: SessionStatus = 'connecting';
  private hostFlag = false;
  private ownId = -1;
  private hostPlayerId = -1;
  private roster = new Map<number, PlayerInfo>();
  private roomData: Record<string, unknown> = {};
  private clientKey: string;
  private extra: unknown = null;

  // Clock.
  private readonly sync = new ClockSync();
  private hostOffset = 0;
  private lastNowMs = -Infinity;

  // Event delivery.
  private released = false;
  private live = false;
  private backlog: Array<() => void> = [];
  private localQueue: Array<SessionEvents['event']> = [];
  private hold: Array<() => void> | null = null;
  private warnedAt = new Map<string, number>();

  // Upkeep.
  private stopPump: (() => void) | null = null;
  private lastStepAt = -Infinity;
  private lastStepWall = 0;
  private suspectUntil = -Infinity;
  private rivalChecks: number[] = [];
  private rivalBusy = false;
  private onPageHide: (() => void) | null = null;

  // Host side.
  private links = new Map<number, Link>();
  private linkOf = new Map<number, Link>();
  private slots = new Map<number, Slot>();
  private awaiting = new Map<number, number>();
  private freedAt = new Map<number, number>();
  private banned = new Set<string>();
  private nextJoinOrder = 0;
  private nextBundleAt = 0;
  private nextHostPingAt = 0;
  private readonly scratch = new Uint8Array(BUNDLE_MAX_BYTES);
  private readonly scratchView = new DataView(this.scratch.buffer);

  // Client side.
  private linked = false;
  private hostHeardAt = 0;
  private hostWarned = false;
  private readonly reasm = new Reassembler();
  private pingSeq = 0;
  private readonly pingSeqs = new Int32Array(64).fill(-1);
  private readonly pingSent = new Float64Array(64);
  private burstLeft = 0;
  private nextPingAt = 0;
  private readonly own: Slot = { t: 0, len: 0, bytes: new Uint8Array(MAX_STATE_BYTES), updatedAt: 0 };
  private ownDirty = false;
  private nextStateAt = 0;
  private lastStateT = new Map<number, number>();
  private bucket: TokenBucket;
  private hs: Handshake | null = null;
  private recovery: Recovery | null = null;

  private constructor(room: string, me: Me, transport: Transport, opts: SessionOptions) {
    super();
    this.room = normalizeRoom(room);
    this.t = transport;
    this.clock = transport.now ? () => (transport.now as () => number)() : () => performance.now();
    this.appVersion = opts.appVersion ?? '';
    this.handshakeTimeoutMs = opts.handshakeTimeoutMs ?? 10000;
    this.autoRecover = opts.autoRecover ?? true;
    this.clientKey = opts.clientKey ?? getClientKey();
    this.meInfo = { name: cleanName(me?.name), fighter: cleanFighter(me?.fighter) };
    this.rng = makeRng(hashString(this.clientKey) ^ 0x5bd1e995);
    this.bucket = new TokenBucket(BUCKET_BURST, BUCKET_RATE, this.clock());
  }

  // -------------------------------------------------------------------------------------------------------
  // Public surface
  // -------------------------------------------------------------------------------------------------------

  /** True while this peer hosts the room. Can change from false to true after a host migration. */
  get isHost(): boolean {
    return this.hostFlag;
  }

  /** This peer's player id. */
  get myId(): number {
    return this.ownId;
  }

  /** The current host's player id (-1 while recovering from a lost host). */
  get hostId(): number {
    return this.hostPlayerId;
  }

  /** The roster, keyed by player id. `PlayerInfo` objects keep their identity and are updated in place. */
  get players(): ReadonlyMap<number, PlayerInfo> {
    return this.roster;
  }

  /** This peer's own roster entry. */
  get me(): PlayerInfo | undefined {
    return this.roster.get(this.ownId);
  }

  /** Host-owned shared JSON object replicated to everyone and to late joiners. Change it with `patchRoom`. */
  get roomState(): Readonly<Record<string, unknown>> {
    return this.roomData;
  }

  /** Smoothed round trip to the host in milliseconds (0 on the host). */
  get rtt(): number {
    return this.hostFlag ? 0 : this.sync.rtt;
  }

  get status(): SessionStatus {
    return this.mode;
  }

  /** Which backend carries this session. */
  get transportKind(): Transport['kind'] {
    return this.t.kind;
  }

  /** The host's `welcomeProvider()` result from the most recent welcome (null on the host). */
  get welcomeExtra(): unknown {
    return this.extra;
  }

  /** The underlying transport, for diagnostics. */
  get transport(): Transport {
    return this.t;
  }

  /** Synchronised host clock in seconds. Monotonic; corrections are slewed, not stepped, once the join burst is over. */
  now(): number {
    return this.nowMs() / 1000;
  }

  /**
   * Send a reliable, ordered event.
   * - `'host'`: the host only.
   * - `'all'`: everyone except the sender (the host included).
   * - a player id: that player's owner; a bot id reaches the host. Your own id (or, on the host, `'host'` or a
   *   bot) is delivered locally on the next `tick()`.
   * Invalid events (non-finite numbers, too large, sent too fast, or sent while disconnected) are dropped
   * with a `warning`.
   */
  send(ev: NetEvent, target: EventTarget): void {
    if (this.mode === 'closed') return;
    if (!isPlainObject(ev) || typeof ev.t !== 'string' || ev.t.length === 0) throw new TypeError('net event must be an object with a string "t"');
    if (target !== 'host' && target !== 'all' && !isPlayerId(target)) throw new TypeError(`invalid net event target: ${String(target)}`);
    let json: string;
    try {
      json = JSON.stringify(ev);
    } catch {
      this.warn('ev-json', `Dropped event "${ev.t}": not JSON-serialisable.`);
      return;
    }
    if (!isFiniteDeep(ev)) {
      this.warn('ev-finite', `Dropped event "${ev.t}": it contains a non-finite number.`);
      return;
    }

    if (this.mode === 'host') {
      if (json.length > MAX_FRAME_CHARS / 2) {
        this.warn('ev-size', `Dropped event "${ev.t}": too large.`);
        return;
      }
      if (target === 'all') {
        const frame = `["e",${this.ownId},"a",${json}]`;
        for (const link of this.linkOf.values()) this.sendFrame(link, frame);
      } else if (target === 'host' || target === this.ownId || this.roster.get(target)?.isBot) {
        this.localQueue.push({ ev: JSON.parse(json) as NetEvent, from: this.ownId, to: target });
      } else {
        const link = this.linkOf.get(target);
        if (link) this.sendFrame(link, `["e",${this.ownId},${target},${json}]`);
      }
      return;
    }

    if (target === this.ownId && this.ownId >= 0) {
      this.localQueue.push({ ev: JSON.parse(json) as NetEvent, from: this.ownId, to: target });
      return;
    }
    if (this.mode !== 'client' || !this.linked) {
      this.warn('ev-offline', `Dropped event "${ev.t}": not connected to a host right now.`);
      return;
    }
    const frame = `["e",${target === 'host' ? '"h"' : target === 'all' ? '"a"' : target},${json}]`;
    if (frame.length > MAX_EVENT_CHARS) {
      this.warn('ev-size', `Dropped event "${ev.t}": larger than ${MAX_EVENT_CHARS} characters.`);
      return;
    }
    if (!this.bucket.take(this.clock())) {
      this.warn('ev-rate', 'Dropping events: sending too fast.');
      return;
    }
    this.sendRel(0, frame);
  }

  /**
   * Latest state bytes for a player this peer owns (itself; on the host also its bots). The newest value is
   * sent on the unreliable channel about 30 times a second, stamped with the time of this call.
   */
  setState(playerId: number, bytes: Uint8Array): void {
    if (bytes.length > MAX_STATE_BYTES) throw new RangeError(`state is ${bytes.length} bytes; the limit is ${MAX_STATE_BYTES}`);
    if (this.mode === 'closed' || this.ownId < 0) return;
    const owned = playerId === this.ownId || (this.hostFlag && this.roster.get(playerId)?.isBot === true);
    if (!owned) {
      this.warn('state-owner', `setState(${playerId}) ignored: this peer does not own that player.`);
      return;
    }
    const slot = this.hostFlag ? this.slotFor(playerId) : this.own;
    let t = Math.floor(this.nowMs());
    if (t <= slot.t) t = slot.t + 1;
    slot.t = t;
    slot.len = bytes.length;
    slot.bytes.set(bytes);
    slot.updatedAt = this.clock();
    if (!this.hostFlag) this.ownDirty = true;
  }

  /** Change your own name, fighter or team. Applied when the host echoes it back (`playerUpdate`). */
  updateSelf(patch: PlayerPatch): void {
    if (this.mode === 'host') {
      this.applyPlayerPatch(this.ownId, patch);
    } else if (this.mode === 'client' && this.linked) {
      if (!this.bucket.take(this.clock())) {
        this.warn('ev-rate', 'Dropping updates: sending too fast.');
        return;
      }
      this.sendRel(0, JSON.stringify(['u', patch]));
    } else {
      this.warn('ev-offline', 'updateSelf ignored: not connected to a host right now.');
    }
  }

  /** Host only: add a bot to the roster. Returns its player id, or -1 when there is no free id (or this peer is not the host). */
  addBot(info: { name: string; fighter: string; team?: number }): number {
    if (!this.requireHost('addBot')) return -1;
    const id = this.allocId();
    if (id < 0) {
      this.warn('roster-full', 'addBot failed: all player ids are in use.');
      return -1;
    }
    const player: PlayerInfo = {
      id,
      name: cleanName(info.name),
      fighter: cleanFighter(info.fighter),
      team: cleanTeam(info.team),
      isBot: true,
      joinOrder: this.nextJoinOrder++,
      ping: 0,
      clientKey: `bot-${randomToken(8)}`,
    };
    this.roster.set(id, player);
    this.broadcast(JSON.stringify(['j', player]));
    this.emit('playerJoin', { player });
    return id;
  }

  /** Host only: remove a bot. */
  removeBot(id: number): void {
    if (!this.requireHost('removeBot')) return;
    if (this.roster.get(id)?.isBot) this.removePlayer(id, 'left');
  }

  /** Host only: remove a player from the room. They cannot rejoin this host's room with the same browser. */
  kick(id: number): void {
    if (!this.requireHost('kick') || id === this.ownId) return;
    const player = this.roster.get(id);
    if (!player) return;
    if (player.isBot) {
      this.removePlayer(id, 'left');
      return;
    }
    this.banned.add(player.clientKey.replace(/#\d+$/, ''));
    const link = this.linkOf.get(id);
    if (link) this.rejectLink(link, 'kicked');
    this.awaiting.delete(id);
    this.removePlayer(id, 'kicked');
  }

  /** Host only: change another player's (or a bot's) team, fighter or name. */
  setPlayer(id: number, patch: PlayerPatch): void {
    if (!this.requireHost('setPlayer')) return;
    this.applyPlayerPatch(id, patch);
  }

  /**
   * Host only: shallow-merge `patch` into the shared room state and replicate the change. A key whose value is
   * `undefined` is deleted. Values must be JSON-serialisable.
   */
  patchRoom(patch: Record<string, unknown>): void {
    if (!this.requireHost('patchRoom')) return;
    if (!isPlainObject(patch)) throw new TypeError('patchRoom expects a plain object');
    const set: Record<string, unknown> = {};
    const del: string[] = [];
    for (const k of Object.keys(patch)) {
      if (patch[k] === undefined) {
        if (k in this.roomData) del.push(k);
      } else {
        set[k] = patch[k];
      }
    }
    let json: string;
    try {
      json = JSON.stringify(set);
    } catch {
      throw new TypeError('room state must be JSON-serialisable');
    }
    if (!isFiniteDeep(set)) {
      this.warn('room-finite', 'patchRoom ignored: the patch contains a non-finite number.');
      return;
    }
    const clean = JSON.parse(json) as Record<string, unknown>;
    if (Object.keys(clean).length === 0 && del.length === 0) return;
    this.applyRoomPatch(clean, del);
    this.broadcast(`["r",${json},${JSON.stringify(del)}]`);
  }

  /** Call every frame. `dt` is accepted for symmetry with other systems; all timing comes from the monotonic clock. */
  tick(_dt?: number): void {
    this.step();
  }

  /** Leave the room for good. A host announces it so the others can migrate immediately. */
  leave(): void {
    if (this.mode === 'closed') return;
    if (this.mode === 'host') {
      for (const link of this.links.values()) this.sendRel(link.conn, '["b"]');
    } else if (this.linked) {
      this.sendRel(0, '["b"]');
    }
    this.finish('closed', 'You left the room.', this.released);
  }

  // -------------------------------------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------------------------------------

  override emit<K extends keyof SessionEvents>(type: K, payload: SessionEvents[K]): void {
    if (this.live) {
      super.emit(type, payload);
    } else if (type !== 'state') {
      this.backlog.push(() => super.emit(type, payload));
    }
  }

  private attach(): void {
    const t = this.t;
    t.onMessage = (from, channel, data) => {
      if (this.hold) this.hold.push(() => this.receive(from, channel, data));
      else this.receive(from, channel, data);
    };
    t.onPeerJoin = (conn) => {
      if (this.hold) this.hold.push(() => this.peerJoined(conn));
      else this.peerJoined(conn);
    };
    t.onPeerLeave = (conn) => {
      if (this.hold) this.hold.push(() => this.peerLeft(conn));
      else this.peerLeft(conn);
    };
    this.stopPump = t.startPump
      ? t.startPump(() => this.step())
      : startBackgroundTicker(() => {
          if (this.clock() - this.lastStepAt >= PUMP_MIN_GAP_MS) this.step();
        });
    const w = (globalThis as { window?: Window }).window;
    if (w && typeof w.addEventListener === 'function') {
      this.onPageHide = () => this.leave();
      w.addEventListener('pagehide', this.onPageHide);
    }
  }

  private drainHold(): void {
    const held = this.hold;
    this.hold = null;
    if (held) for (const fn of held) fn();
  }

  /** Tear down after a failed `host()` / `join()`; the caller never saw this session, so nothing is emitted. */
  private dispose(): void {
    this.finish('closed', '', false);
  }

  private finish(code: NetErrorCode, text: string, announce: boolean): void {
    if (this.mode === 'closed') return;
    this.mode = 'closed';
    this.linked = false;
    this.hold = null;
    this.recovery = null;
    const hs = this.hs;
    this.hs = null;
    try {
      this.t.close();
    } catch (err) {
      console.error('[net] transport close failed', err);
    }
    this.t.onMessage = null;
    this.t.onPeerJoin = null;
    this.t.onPeerLeave = null;
    this.stopPump?.();
    this.stopPump = null;
    if (this.onPageHide) {
      (globalThis as { window?: Window }).window?.removeEventListener('pagehide', this.onPageHide);
      this.onPageHide = null;
    }
    hs?.reject(new NetError(code, text));
    if (announce) {
      // Whatever was still waiting for the first tick goes out first so the order of events is preserved.
      this.flushBacklog();
      this.emit('closed', { code, text });
    }
  }

  private flushBacklog(): void {
    this.live = true;
    if (this.backlog.length === 0) return;
    const pending = this.backlog;
    this.backlog = [];
    for (const fn of pending) fn();
  }

  private warn(key: string, text: string): void {
    const now = this.clock();
    const last = this.warnedAt.get(key);
    if (last !== undefined && now - last < 1000) return;
    this.warnedAt.set(key, now);
    this.emit('warning', { text });
  }

  private requireHost(what: string): boolean {
    if (this.mode === 'host') return true;
    if (this.mode !== 'closed') this.warn(`host-only-${what}`, `${what} ignored: only the host can do that.`);
    return false;
  }

  // -------------------------------------------------------------------------------------------------------
  // Clock
  // -------------------------------------------------------------------------------------------------------

  private nowMs(): number {
    let h = this.clock() + (this.hostFlag ? this.hostOffset : this.sync.offset);
    if (h < this.lastNowMs) h = this.lastNowMs;
    else this.lastNowMs = h;
    return h;
  }

  // -------------------------------------------------------------------------------------------------------
  // Frame step
  // -------------------------------------------------------------------------------------------------------

  private step(): void {
    if (this.mode === 'closed') return;
    const now = this.clock();
    this.checkStall(now);
    this.lastStepAt = now;
    this.lastStepWall = Date.now();
    if (this.released && !this.live) this.flushBacklog();
    if (this.live && this.localQueue.length > 0) {
      const queued = this.localQueue;
      this.localQueue = [];
      for (const item of queued) this.emit('event', item);
    }
    switch (this.mode as SessionStatus) {
      case 'host':
        this.stepHost(now);
        break;
      case 'client':
      case 'connecting':
        this.stepClient(now);
        break;
      case 'recovering':
        this.stepRecovery(now);
        break;
      default:
        break;
    }
  }

  private stepHost(now: number): void {
    if (now >= this.nextBundleAt) {
      this.nextBundleAt += STATE_INTERVAL_MS;
      if (this.nextBundleAt < now) this.nextBundleAt = now + STATE_INTERVAL_MS;
      this.sendBundles(now);
    }

    for (const link of this.links.values()) {
      if (link.closeAt > 0) {
        if (now >= link.closeAt) {
          this.links.delete(link.conn);
          this.t.disconnect(link.conn);
        }
        continue;
      }
      if (link.id < 0) {
        if (now - link.joinedAt > HELLO_TIMEOUT_MS) this.rejectLink(link, 'timeout');
        continue;
      }
      const silent = now - link.lastHeard;
      if (silent > DROP_SILENCE_MS) {
        this.dropLink(link, 'timeout');
        this.noteClientGone(now, true);
      } else if (silent > WARN_SILENCE_MS && !link.warned) {
        link.warned = true;
        this.warn(`silent-${link.conn}`, `${this.roster.get(link.id)?.name ?? 'A player'} has an unstable connection.`);
      }
    }

    if (now >= this.nextHostPingAt) {
      this.nextHostPingAt = now + PING_INTERVAL_MS;
      const pings: number[] = [];
      for (const link of this.linkOf.values()) {
        const seq = (link.hpSeq = (link.hpSeq + 1) & 0xffff);
        link.hpSeqs[seq & 7] = seq;
        link.hpSent[seq & 7] = now;
        const buf = new Uint8Array(3);
        buf[0] = OP_HPING;
        buf[1] = seq & 0xff;
        buf[2] = seq >> 8;
        this.sendUnrel(link.conn, buf.buffer);
        const player = this.roster.get(link.id);
        if (player) {
          player.ping = Math.round(link.rtt);
          pings.push(player.id, player.ping);
        }
      }
      if (pings.length > 0) {
        this.broadcast(JSON.stringify(['g', pings]));
        this.emit('pings', { players: this.roster });
      }
    }

    for (const [id, until] of this.awaiting) {
      if (now > until) {
        this.awaiting.delete(id);
        this.removePlayer(id, 'timeout');
      }
    }

    if (this.rivalChecks.length > 0 && !this.rivalBusy && now >= this.rivalChecks[0]) {
      this.rivalChecks.shift();
      if (this.linkOf.size > 0) this.rivalChecks.length = 0; // company again: this is clearly the room
      else void this.checkRival();
    }
  }

  /**
   * A suspended tab or a sleeping machine shows up as a gap between steps (the monotonic clock may or may
   * not run during sleep, so the wall clock is consulted too). A peer that stalled was not listening, so
   * silence measured across the gap means nothing: a host judges its clients afresh from now and expects
   * those that already gave up back for a while; a client gives the host a fresh hearing.
   */
  private checkStall(now: number): void {
    if (this.lastStepAt === -Infinity) return;
    if (now - this.lastStepAt <= STALL_MS && Date.now() - this.lastStepWall <= STALL_MS) return;
    if (this.mode === 'host') {
      this.suspectUntil = now + STALL_WATCH_MS;
      for (const link of this.links.values()) link.lastHeard = now;
    } else if (this.mode === 'client') {
      // We were the silent one. If the host gave up on us its goodbye is already queued and arrives now;
      // if it did not, there is nothing to recover from.
      this.hostHeardAt = now;
    }
  }

  /**
   * A client's link just ended. If that leaves this host with nobody, and it happened by timeout or right
   * after this host stalled, the likely story is that *we* dropped out and the room elected a new host.
   */
  private noteClientGone(now: number, timedOut: boolean): void {
    if (this.mode !== 'host' || !this.autoRecover || !this.t.findRival) return;
    if (!timedOut && now >= this.suspectUntil) return;
    if (this.linkOf.size > 0) return;
    this.rivalChecks = RIVAL_CHECK_DELAYS_MS.map((d) => now + d);
  }

  private async checkRival(): Promise<void> {
    this.rivalBusy = true;
    let rival = false;
    try {
      rival = (await this.t.findRival?.()) === true;
    } catch {
      rival = false;
    }
    this.rivalBusy = false;
    if (rival && this.mode === 'host' && this.linkOf.size === 0) this.stepDown();
  }

  /** Another peer hosts this room now: give up the host role and rejoin as a client, keeping what we can. */
  private stepDown(): void {
    const now = this.clock();
    this.rivalChecks.length = 0;
    this.t.close();
    const prev = [...this.roster.values()].map(copyPlayer);
    const prevMyId = this.ownId;
    // The new host's clock continues ours, so keep reading the same time until the rejoin re-syncs it.
    this.sync.seed(this.hostOffset, STEP_DOWN_PRIOR_RTT_MS);
    this.hostFlag = false;
    this.linked = false;
    this.hostPlayerId = -1;
    this.links.clear();
    this.linkOf.clear();
    this.slots.clear();
    this.awaiting.clear();
    this.lastStateT.clear();
    this.emit('hostLost', { reason: 'timeout' });
    this.mode = 'recovering';
    this.recovery = { prev, prevMyId, deadline: now + RECOVERY_DEADLINE_MS, nextAttemptAt: now, claimAt: now, busy: false, attempts: 0 };
  }

  private stepClient(now: number): void {
    if (!this.linked) return;
    this.sync.update(now);

    if (now >= this.nextPingAt) {
      if (this.burstLeft > 0) {
        this.burstLeft--;
        this.nextPingAt = now + (this.burstLeft > 0 ? BURST_INTERVAL_MS : PING_INTERVAL_MS);
      } else {
        // The burst and its replies are over: from here on the clock is only ever slewed.
        this.sync.lock();
        this.nextPingAt = now + PING_INTERVAL_MS;
      }
      const seq = (this.pingSeq = (this.pingSeq + 1) & 0xffff);
      this.pingSeqs[seq & 63] = seq;
      this.pingSent[seq & 63] = now;
      const buf = new Uint8Array(3);
      buf[0] = OP_PING;
      buf[1] = seq & 0xff;
      buf[2] = seq >> 8;
      this.sendUnrel(0, buf.buffer);
    }

    if (this.mode === 'client') {
      if (this.ownDirty && now >= this.nextStateAt) {
        this.nextStateAt += STATE_INTERVAL_MS;
        if (this.nextStateAt < now) this.nextStateAt = now + STATE_INTERVAL_MS;
        this.ownDirty = false;
        const own = this.own;
        const buf = new Uint8Array(5 + own.len);
        buf[0] = OP_STATE;
        new DataView(buf.buffer).setUint32(1, own.t >>> 0, true);
        buf.set(own.bytes.subarray(0, own.len), 5);
        this.sendUnrel(0, buf.buffer);
      }
      const silent = now - this.hostHeardAt;
      if (silent > DROP_SILENCE_MS) {
        this.hostLost('timeout');
        return;
      }
      if (silent > WARN_SILENCE_MS && !this.hostWarned) {
        this.hostWarned = true;
        this.warn('host-silent', 'The connection to the host is unstable.');
      }
    }

    const hs = this.hs;
    if (hs) {
      if (now > hs.deadline) {
        this.hs = null;
        hs.reject(new NetError('timeout', 'The host did not answer in time.'));
      } else {
        this.checkHandshake(now);
      }
    }
  }

  // -------------------------------------------------------------------------------------------------------
  // Wire helpers
  // -------------------------------------------------------------------------------------------------------

  private sendRel(to: number, data: string): void {
    this.stats.relOut++;
    this.stats.bytesOut += data.length;
    this.t.send(to, 'rel', data);
  }

  private sendUnrel(to: number, data: ArrayBuffer): void {
    this.stats.unrelOut++;
    this.stats.bytesOut += data.byteLength;
    this.t.send(to, 'unrel', data);
  }

  /** Reliable frame to one handshaken client, split if large. */
  private sendFrame(link: Link, frame: string): void {
    if (frame.length <= 8000) {
      this.sendRel(link.conn, frame);
      return;
    }
    for (const part of fragment(frame)) this.sendRel(link.conn, part);
  }

  /** Reliable frame to every handshaken client, optionally skipping one. */
  private broadcast(frame: string, except?: Link): void {
    for (const link of this.linkOf.values()) if (link !== except) this.sendFrame(link, frame);
  }

  private receive(from: number, _channel: Channel, data: Wire): void {
    if (this.mode === 'closed') return;
    const now = this.clock();
    try {
      if (typeof data === 'string') {
        this.stats.relIn++;
        this.stats.bytesIn += data.length;
      } else {
        this.stats.unrelIn++;
        this.stats.bytesIn += data.byteLength;
      }
      if (this.mode === 'host') this.hostReceive(from, data, now);
      else this.clientReceive(data, now);
    } catch (err) {
      this.stats.dropped++;
      this.warn('malformed', `Dropped a malformed message (${err instanceof Error ? err.message : 'unknown error'}).`);
    }
  }

  // -------------------------------------------------------------------------------------------------------
  // Host
  // -------------------------------------------------------------------------------------------------------

  private initHost(): void {
    const now = this.clock();
    this.mode = 'host';
    this.hostFlag = true;
    this.ownId = 0;
    this.hostPlayerId = 0;
    this.hostOffset = 1000 - now;
    this.lastNowMs = -Infinity;
    this.roster.clear();
    this.roster.set(0, {
      id: 0,
      name: this.meInfo.name,
      fighter: this.meInfo.fighter,
      team: 0,
      isBot: false,
      joinOrder: 0,
      ping: 0,
      clientKey: this.clientKey,
    });
    this.nextJoinOrder = 1;
    this.nextBundleAt = now;
    this.nextHostPingAt = now + PING_INTERVAL_MS;
  }

  private peerJoined(conn: number): void {
    if (this.mode !== 'host') return;
    const now = this.clock();
    this.links.set(conn, {
      conn,
      id: -1,
      joinedAt: now,
      lastHeard: now,
      warned: false,
      bucket: new TokenBucket(BUCKET_BURST, BUCKET_RATE, now),
      closeAt: 0,
      rtt: 0,
      hpSeq: 0,
      hpSeqs: new Int32Array(8).fill(-1),
      hpSent: new Float64Array(8),
      lastBundleAt: -Infinity,
    });
  }

  private peerLeft(conn: number): void {
    if (this.mode === 'host') {
      const link = this.links.get(conn);
      if (!link) return;
      this.links.delete(conn);
      if (link.id >= 0) {
        const now = this.clock();
        this.checkStall(now); // close events queued during a stall can run before the first step
        this.linkOf.delete(link.id);
        if (now < this.suspectUntil && this.autoRecover) {
          // We have just woken from a stall: this client gave up on us, not on the room, and is probably
          // on its way back. Keep its seat and id for a while instead of announcing that it left.
          this.slots.delete(link.id);
          this.awaiting.set(link.id, now + REJOIN_GRACE_MS);
        } else {
          this.removePlayer(link.id, 'left');
        }
        this.noteClientGone(now, false);
      }
    } else if (conn === 0) {
      this.hostLost('closed');
    }
  }

  private hostReceive(conn: number, data: Wire, now: number): void {
    const link = this.links.get(conn);
    if (!link || link.closeAt > 0) return;
    link.lastHeard = now;
    link.warned = false;
    if (typeof data !== 'string') {
      this.hostBinary(link, data, now);
      return;
    }
    if (data.length > MAX_EVENT_CHARS || data.charCodeAt(0) !== 91 /* [ */) {
      this.stats.dropped++;
      this.warn(`oversize-${conn}`, `Dropped an oversized or malformed message from ${this.nameOf(link)}.`);
      return;
    }
    const f: unknown = JSON.parse(data);
    if (!Array.isArray(f)) throw new Error('frame is not an array');
    switch (f[0]) {
      case 'h':
        this.onHello(link, f);
        break;
      case 'e':
        if (link.id >= 0) this.onClientEvent(link, f, now);
        break;
      case 'u':
        if (link.id >= 0) {
          if (link.bucket.take(now)) this.applyPlayerPatch(link.id, f[1]);
          else this.rateWarn(link);
        }
        break;
      case 'b':
        this.dropLink(link, 'left');
        break;
      default:
        throw new Error('unknown frame kind');
    }
  }

  private hostBinary(link: Link, data: ArrayBuffer, now: number): void {
    const u8 = new Uint8Array(data);
    if (u8.length < 3) return;
    switch (u8[0]) {
      case OP_PING: {
        const out = new Uint8Array(11);
        out[0] = OP_PONG;
        out[1] = u8[1];
        out[2] = u8[2];
        new DataView(out.buffer).setFloat64(3, this.nowMs(), true);
        this.sendUnrel(link.conn, out.buffer);
        break;
      }
      case OP_HPONG: {
        const seq = u8[1] | (u8[2] << 8);
        if (link.hpSeqs[seq & 7] === seq) {
          link.hpSeqs[seq & 7] = -1;
          const rtt = now - link.hpSent[seq & 7];
          if (rtt >= 0) link.rtt = link.rtt === 0 ? rtt : link.rtt + 0.3 * (rtt - link.rtt);
        }
        break;
      }
      case OP_STATE: {
        const len = u8.length - 5;
        if (link.id < 0 || len < 0 || len > MAX_STATE_BYTES) return;
        const hostNow = this.nowMs();
        let origin = new DataView(data).getUint32(1, true);
        // A client whose clock is not synchronised yet (or is lying) gets stamped on arrival instead.
        if (origin > hostNow + 100 || origin < hostNow - 2000) origin = Math.floor(hostNow);
        const slot = this.slotFor(link.id);
        if (origin <= slot.t) return;
        slot.t = origin;
        slot.len = len;
        slot.bytes.set(u8.subarray(5));
        slot.updatedAt = now;
        if (this.live) this.emit('state', { playerId: link.id, time: origin / 1000, bytes: u8.subarray(5) });
        break;
      }
      default:
        break;
    }
  }

  private onHello(link: Link, f: unknown[]): void {
    if (link.id !== -1) return;
    const [, proto, app, name, fighter, key] = f;
    if (proto !== PROTOCOL_VERSION || (typeof app === 'string' ? app : '') !== this.appVersion) {
      this.rejectLink(link, 'version-mismatch');
      return;
    }
    const baseKey = typeof key === 'string' && key.length >= 4 && key.length <= 64 ? key : `anon-${randomToken(10)}`;
    if (this.banned.has(baseKey.replace(/#\d+$/, ''))) {
      this.rejectLink(link, 'kicked');
      return;
    }

    // A player this host is still holding a seat for (after a migration) takes it back.
    let player: PlayerInfo | undefined;
    for (const id of this.awaiting.keys()) {
      const p = this.roster.get(id);
      if (p && p.clientKey === baseKey) {
        player = p;
        break;
      }
    }
    let fresh = false;
    if (player) {
      this.awaiting.delete(player.id);
    } else {
      let humans = 0;
      for (const p of this.roster.values()) if (!p.isBot) humans++;
      const id = humans >= MAX_HUMANS ? -1 : this.allocId();
      if (id < 0) {
        this.rejectLink(link, 'room-full');
        return;
      }
      // Two tabs of one browser share a stored key; keep keys unique within the room.
      let unique = baseKey;
      for (let n = 2; this.keyInUse(unique); n++) unique = `${baseKey}#${n}`;
      player = {
        id,
        name: cleanName(name),
        fighter: cleanFighter(fighter),
        team: 0,
        isBot: false,
        joinOrder: this.nextJoinOrder++,
        ping: 0,
        clientKey: unique,
      };
      this.roster.set(id, player);
      fresh = true;
    }
    link.id = player.id;
    this.linkOf.set(player.id, link);

    let extra: unknown = null;
    if (this.welcomeProvider) {
      try {
        extra = this.welcomeProvider() ?? null;
      } catch (err) {
        console.error('[net] welcomeProvider threw', err);
        this.warn('welcome-provider', 'welcomeProvider threw; the joiner received no snapshot.');
      }
    }
    const welcome: WelcomeWire = {
      v: PROTOCOL_VERSION,
      you: player.id,
      host: this.ownId,
      key: player.clientKey,
      players: [...this.roster.values()],
      room: this.roomData,
      extra,
    };
    let frame: string;
    try {
      frame = JSON.stringify(['w', welcome]);
      if (frame.length > MAX_FRAME_CHARS) throw new Error('welcome too large');
    } catch {
      this.warn('welcome-json', 'The welcome snapshot was not serialisable or too large; it was omitted.');
      frame = JSON.stringify(['w', { ...welcome, extra: null }]);
    }
    this.sendFrame(link, frame);
    if (fresh) {
      this.broadcast(JSON.stringify(['j', player]), link);
      this.emit('playerJoin', { player });
    }
  }

  private onClientEvent(link: Link, f: unknown[], now: number): void {
    if (!link.bucket.take(now)) {
      this.stats.dropped++;
      this.rateWarn(link);
      return;
    }
    const target = f[1];
    const ev = f[2];
    if (!isPlainObject(ev) || typeof ev.t !== 'string' || ev.t.length === 0 || ev.t.length > 64 || !isFiniteDeep(ev)) {
      this.stats.dropped++;
      this.warn(`bad-event-${link.conn}`, `Dropped an invalid event from ${this.nameOf(link)}.`);
      return;
    }
    const from = link.id;
    const event = ev as NetEvent;
    if (target === 'h') {
      this.emit('event', { ev: event, from, to: 'host' });
    } else if (target === 'a') {
      this.broadcast(JSON.stringify(['e', from, 'a', event]), link);
      this.emit('event', { ev: event, from, to: 'all' });
    } else if (isPlayerId(target)) {
      const dest = this.roster.get(target);
      if (!dest) return;
      if (target === this.ownId || dest.isBot) {
        this.emit('event', { ev: event, from, to: target });
      } else {
        const out = this.linkOf.get(target);
        if (out) this.sendFrame(out, JSON.stringify(['e', from, target, event]));
      }
    } else {
      this.stats.dropped++;
      this.warn(`bad-event-${link.conn}`, `Dropped an event with an invalid target from ${this.nameOf(link)}.`);
    }
  }

  private rateWarn(link: Link): void {
    this.warn(`rate-${link.conn}`, `Dropping events from ${this.nameOf(link)}: sending too fast.`);
  }

  private nameOf(link: Link): string {
    return this.roster.get(link.id)?.name ?? 'a connecting player';
  }

  private keyInUse(key: string): boolean {
    for (const p of this.roster.values()) if (p.clientKey === key) return true;
    return false;
  }

  private allocId(): number {
    const now = this.clock();
    let fallback = -1;
    let fallbackAt = Infinity;
    for (let id = 0; id < MAX_PLAYERS; id++) {
      if (this.roster.has(id)) continue;
      const freed = this.freedAt.get(id);
      if (freed === undefined || now - freed > ID_REUSE_COOLDOWN_MS) return id;
      if (freed < fallbackAt) {
        fallbackAt = freed;
        fallback = id;
      }
    }
    return fallback;
  }

  private slotFor(id: number): Slot {
    let slot = this.slots.get(id);
    if (!slot) {
      slot = { t: 0, len: 0, bytes: new Uint8Array(MAX_STATE_BYTES), updatedAt: -Infinity };
      this.slots.set(id, slot);
    }
    return slot;
  }

  /** Tell a client why it is being turned away, then cut it loose shortly after so the message can flush. */
  private rejectLink(link: Link, code: NetErrorCode): void {
    this.sendRel(link.conn, JSON.stringify(['x', code, new NetError(code).message]));
    if (link.id >= 0) this.linkOf.delete(link.id);
    link.id = -2;
    link.closeAt = this.clock() + REJECT_LINGER_MS;
  }

  /** A handshaken client is gone (said goodbye, or fell silent). */
  private dropLink(link: Link, reason: LeaveReason): void {
    this.links.delete(link.conn);
    this.t.disconnect(link.conn);
    if (link.id >= 0) {
      this.linkOf.delete(link.id);
      this.removePlayer(link.id, reason);
    }
  }

  private removePlayer(id: number, reason: LeaveReason): void {
    const player = this.roster.get(id);
    if (!player) return;
    this.roster.delete(id);
    this.slots.delete(id);
    this.freedAt.set(id, this.clock());
    this.broadcast(JSON.stringify(['l', id, reason]));
    this.emit('playerLeave', { player, reason });
  }

  private applyPlayerPatch(id: number, raw: unknown): void {
    const player = this.roster.get(id);
    if (!player || !isPlainObject(raw)) return;
    const patch: PlayerPatch = {};
    if ('name' in raw) {
      const name = cleanName(raw.name);
      if (name !== player.name) patch.name = name;
    }
    if ('fighter' in raw) {
      const fighter = cleanFighter(raw.fighter);
      if (fighter !== player.fighter) patch.fighter = fighter;
    }
    if ('team' in raw) {
      const team = cleanTeam(raw.team);
      if (team !== player.team) patch.team = team;
    }
    if (Object.keys(patch).length === 0) return;
    Object.assign(player, patch);
    this.broadcast(JSON.stringify(['u', id, patch]));
    this.emit('playerUpdate', { player, patch });
  }

  private applyRoomPatch(set: Record<string, unknown>, del: string[]): void {
    Object.assign(this.roomData, set);
    const patch: Record<string, unknown> = { ...set };
    for (const k of del) {
      delete this.roomData[k];
      patch[k] = undefined;
    }
    this.emit('room', { patch, full: false });
  }

  private sendBundles(now: number): void {
    if (this.linkOf.size === 0 || this.slots.size === 0) return;
    const out = this.scratch;
    const view = this.scratchView;
    for (const link of this.linkOf.values()) {
      let n = 1;
      out[0] = OP_BUNDLE;
      for (const [id, slot] of this.slots) {
        if (id === link.id || slot.updatedAt <= link.lastBundleAt) continue;
        if (n + 6 + slot.len > BUNDLE_MAX_BYTES) {
          this.sendUnrel(link.conn, out.slice(0, n).buffer);
          n = 1;
        }
        out[n] = id;
        view.setUint32(n + 1, slot.t >>> 0, true);
        out[n + 5] = slot.len;
        out.set(slot.bytes.subarray(0, slot.len), n + 6);
        n += 6 + slot.len;
      }
      if (n > 1) this.sendUnrel(link.conn, out.slice(0, n).buffer);
      link.lastBundleAt = now;
    }
  }

  // -------------------------------------------------------------------------------------------------------
  // Client
  // -------------------------------------------------------------------------------------------------------

  /** Say hello and wait for the welcome (and, on a first join, a usable clock). Resolves or rejects exactly once. */
  private handshake(rejoin: boolean): Promise<void> {
    const now = this.clock();
    this.linked = true;
    this.hostHeardAt = now;
    this.hostWarned = false;
    this.reasm.reset();
    this.sync.reset(rejoin);
    this.pingSeqs.fill(-1);
    this.burstLeft = BURST_PINGS;
    this.nextPingAt = now;
    const mine = this.roster.get(this.ownId);
    const hello = ['h', PROTOCOL_VERSION, this.appVersion, mine?.name ?? this.meInfo.name, mine?.fighter ?? this.meInfo.fighter, this.clientKey];
    this.sendRel(0, JSON.stringify(hello));
    return new Promise<void>((resolve, reject) => {
      this.hs = { resolve, reject, deadline: now + this.handshakeTimeoutMs, welcomedAt: -1, rejoin };
    });
  }

  private checkHandshake(now: number): void {
    const hs = this.hs;
    if (!hs || hs.welcomedAt < 0) return;
    const synced = hs.rejoin || this.sync.samples >= MIN_SYNC_SAMPLES || (this.sync.samples >= 1 && now - hs.welcomedAt > 1500);
    if (!synced) return;
    this.hs = null;
    hs.resolve();
  }

  private clientReceive(data: Wire, now: number): void {
    if (!this.linked) return;
    this.hostHeardAt = now;
    this.hostWarned = false;
    if (typeof data !== 'string') {
      this.clientBinary(data, now);
      return;
    }
    const whole = this.reasm.push(data);
    if (whole === null) return;
    if (whole === false) throw new Error('bad fragment sequence');
    const f: unknown = JSON.parse(whole);
    if (!Array.isArray(f)) throw new Error('frame is not an array');
    const kind = f[0];
    if (kind === 'w') {
      this.onWelcome(f[1], now);
      return;
    }
    if (kind === 'x') {
      this.onRejected(f[1], f[2]);
      return;
    }
    if (kind === 'b') {
      this.hostLost('left');
      return;
    }
    if (this.mode !== 'client') return; // roster traffic means nothing before the welcome
    switch (kind) {
      case 'e': {
        const from = f[1];
        const target = f[2];
        const ev = f[3];
        if (!isPlayerId(from) || !isPlainObject(ev) || typeof ev.t !== 'string') throw new Error('bad event frame');
        const to: EventTarget = target === 'a' ? 'all' : target === 'h' ? 'host' : isPlayerId(target) ? target : 'all';
        this.emit('event', { ev: ev as NetEvent, from, to });
        break;
      }
      case 'j': {
        const player = parsePlayer(f[1]);
        if (!player) throw new Error('bad player frame');
        this.roster.set(player.id, player);
        this.emit('playerJoin', { player });
        break;
      }
      case 'l': {
        const player = isPlayerId(f[1]) ? this.roster.get(f[1]) : undefined;
        if (!player) break;
        this.roster.delete(player.id);
        this.lastStateT.delete(player.id);
        this.freedAt.set(player.id, now);
        const reason: LeaveReason = f[2] === 'kicked' || f[2] === 'timeout' ? f[2] : 'left';
        this.emit('playerLeave', { player, reason });
        break;
      }
      case 'u': {
        const player = isPlayerId(f[1]) ? this.roster.get(f[1]) : undefined;
        const raw = f[2];
        if (!player || !isPlainObject(raw)) break;
        const patch: PlayerPatch = {};
        if (typeof raw.name === 'string') patch.name = cleanName(raw.name);
        if (typeof raw.fighter === 'string') patch.fighter = cleanFighter(raw.fighter);
        if (typeof raw.team === 'number') patch.team = cleanTeam(raw.team);
        Object.assign(player, patch);
        this.emit('playerUpdate', { player, patch });
        break;
      }
      case 'g': {
        const list = f[1];
        if (!Array.isArray(list)) break;
        for (let i = 0; i + 1 < list.length; i += 2) {
          const player = isPlayerId(list[i]) ? this.roster.get(list[i] as number) : undefined;
          const ping: unknown = list[i + 1];
          if (player && typeof ping === 'number' && Number.isFinite(ping)) player.ping = ping;
        }
        this.emit('pings', { players: this.roster });
        break;
      }
      case 'r': {
        const set = f[1];
        const del = f[2];
        if (!isPlainObject(set)) throw new Error('bad room frame');
        this.applyRoomPatch(set, Array.isArray(del) ? del.filter((k): k is string => typeof k === 'string') : []);
        break;
      }
      default:
        throw new Error('unknown frame kind');
    }
  }

  private clientBinary(data: ArrayBuffer, now: number): void {
    const u8 = new Uint8Array(data);
    if (u8.length < 3) return;
    switch (u8[0]) {
      case OP_BUNDLE: {
        if (this.mode !== 'client') return;
        const view = new DataView(data);
        let i = 1;
        while (i + 6 <= u8.length) {
          const id = u8[i];
          const t = view.getUint32(i + 1, true);
          const len = u8[i + 5];
          const start = i + 6;
          i = start + len;
          if (i > u8.length) throw new Error('truncated state bundle');
          if (id === this.ownId) continue;
          const last = this.lastStateT.get(id);
          if (last !== undefined && t <= last) continue; // duplicate or overtaken on the unordered channel
          this.lastStateT.set(id, t);
          if (this.live) this.emit('state', { playerId: id, time: t / 1000, bytes: u8.subarray(start, i) });
        }
        break;
      }
      case OP_PONG: {
        if (u8.length < 11) return;
        const seq = u8[1] | (u8[2] << 8);
        if (this.pingSeqs[seq & 63] !== seq) return;
        this.pingSeqs[seq & 63] = -1;
        const first = this.sync.samples === 0;
        this.sync.addSample(this.pingSent[seq & 63], new DataView(data).getFloat64(3, true), now);
        // The first sample of a first join replaces a meaningless local time base; do not hold `now()` to it.
        if (first && !this.sync.isLocked) this.lastNowMs = -Infinity;
        this.checkHandshake(now);
        break;
      }
      case OP_HPING: {
        const out = new Uint8Array(3);
        out[0] = OP_HPONG;
        out[1] = u8[1];
        out[2] = u8[2];
        this.sendUnrel(0, out.buffer);
        break;
      }
      default:
        break;
    }
  }

  private onWelcome(raw: unknown, now: number): void {
    const hs = this.hs;
    if (!hs || hs.welcomedAt >= 0) return; // unsolicited or repeated welcome
    if (!isPlainObject(raw) || !isPlayerId(raw.you) || !isPlayerId(raw.host) || !Array.isArray(raw.players) || !isPlainObject(raw.room)) {
      throw new Error('bad welcome');
    }
    if (raw.v !== PROTOCOL_VERSION) {
      this.hs = null;
      hs.reject(new NetError('version-mismatch'));
      return;
    }
    const players: PlayerInfo[] = [];
    for (const x of raw.players) {
      const p = parsePlayer(x);
      if (p) players.push(p);
    }
    const welcome: WelcomeWire = {
      v: PROTOCOL_VERSION,
      you: raw.you,
      host: raw.host,
      key: typeof raw.key === 'string' ? raw.key : this.clientKey,
      players,
      room: raw.room,
      extra: raw.extra ?? null,
    };
    if (!players.some((p) => p.id === welcome.you)) throw new Error('welcome does not list this player');
    hs.welcomedAt = now;
    if (this.recovery) this.applyRejoin(welcome, this.recovery);
    else this.applyWelcome(welcome);
    this.checkHandshake(now);
  }

  private applyWelcome(w: WelcomeWire): void {
    this.roster = new Map(w.players.map((p) => [p.id, p]));
    this.roomData = w.room;
    this.ownId = w.you;
    this.hostPlayerId = w.host;
    this.clientKey = w.key;
    this.extra = w.extra;
    this.hostFlag = false;
    this.mode = 'client';
    this.nextStateAt = this.clock();
    this.emit('welcome', { extra: w.extra, rejoin: false });
  }

  private onRejected(codeRaw: unknown, textRaw: unknown): void {
    const code: NetErrorCode = isNetErrorCode(codeRaw) ? codeRaw : 'closed';
    const text = typeof textRaw === 'string' ? textRaw : '';
    const hs = this.hs;
    if (hs) {
      this.hs = null;
      this.linked = false;
      hs.reject(new NetError(code, text));
      return;
    }
    this.finish(code, new NetError(code, text).message, true);
  }

  // -------------------------------------------------------------------------------------------------------
  // Host loss and recovery
  // -------------------------------------------------------------------------------------------------------

  private hostLost(reason: 'left' | 'timeout' | 'closed'): void {
    if (!this.linked) return;
    this.linked = false;
    const hs = this.hs;
    if (hs) {
      // Still shaking hands (first join, or a rejoin attempt): that attempt simply failed.
      this.hs = null;
      hs.reject(new NetError('no-host', 'The host went away while connecting.'));
      return;
    }
    if (this.mode !== 'client') return;

    const now = this.clock();
    this.t.close();
    const prev = [...this.roster.values()].map(copyPlayer);
    const prevMyId = this.ownId;
    const oldHost = this.roster.get(this.hostPlayerId);
    this.hostPlayerId = -1;
    this.emit('hostLost', { reason });
    if (oldHost) {
      this.roster.delete(oldHost.id);
      this.lastStateT.delete(oldHost.id);
      this.freedAt.set(oldHost.id, now);
      this.emit('playerLeave', { player: oldHost, reason: 'host-lost' });
    }
    if (!this.autoRecover) {
      this.finish('no-host', 'The host left the room.', true);
      return;
    }

    // Lowest surviving joinOrder goes first; everyone else staggers behind so one claim wins cleanly.
    const humans = [...this.roster.values()].filter((p) => !p.isBot).sort((a, b) => a.joinOrder - b.joinOrder);
    const rank = Math.max(0, humans.findIndex((p) => p.id === prevMyId));
    const claimAt = now + rank * RECOVERY_RANK_DELAY_MS + this.rng.next() * RECOVERY_JITTER_MS;
    // A host that said goodbye has freed the room id, so looking for its successor fails fast until there
    // is one. Those further back in the queue do that instead of idling until their own turn to claim.
    // After a silent death the id may still be registered and a look would hang, so there they just wait.
    const lookFirst = rank > 0 && reason !== 'timeout';
    this.mode = 'recovering';
    this.recovery = {
      prev,
      prevMyId,
      deadline: now + RECOVERY_DEADLINE_MS,
      nextAttemptAt: lookFirst ? Math.min(claimAt, now + EARLY_JOIN_DELAY_MS + this.rng.next() * RECOVERY_JITTER_MS) : claimAt,
      claimAt,
      busy: false,
      attempts: 0,
    };
  }

  private stepRecovery(now: number): void {
    const rec = this.recovery;
    if (!rec) return;
    if (this.linked) {
      // A rejoin handshake is in flight: keep its pings and timeout running.
      this.stepClient(now);
      return;
    }
    if (rec.busy || now < rec.nextAttemptAt) return;
    rec.busy = true;
    rec.attempts++;
    void this.attemptRecovery(rec);
  }

  private async attemptRecovery(rec: Recovery): Promise<void> {
    const alive = (): boolean => this.recovery === rec && this.mode === 'recovering';
    const claiming = this.clock() >= rec.claimAt;
    let failure = new NetError('room-taken');
    if (claiming) {
      try {
        this.hold = [];
        await this.t.host(this.room);
        if (!alive()) return;
        this.becomeHost(rec);
        this.drainHold();
        return;
      } catch (e) {
        if (!alive()) return;
        this.hold = null;
        failure = toNetError(e);
      }
    }
    if (failure.code === 'room-taken') {
      try {
        await this.t.join(this.room);
        if (!alive()) return;
        await this.handshake(true);
        if (this.mode === 'client') this.recovery = null;
        return;
      } catch (e) {
        if (!alive()) return;
        failure = toNetError(e);
      }
    }
    // Being told to go away is final; anything else is worth another try until the deadline.
    const now = this.clock();
    const fatal = failure.code === 'kicked' || failure.code === 'version-mismatch' || failure.code === 'room-full';
    if (fatal || now > rec.deadline) {
      const code: NetErrorCode = fatal || failure.code === 'broker-unreachable' ? failure.code : 'no-host';
      this.finish(code, fatal ? failure.message : 'The host was lost and the room could not be recovered.', true);
      return;
    }
    this.linked = false;
    this.t.close();
    rec.busy = false;
    // Looking for a host that is not there yet is cheap, so look again soon; a failed claim backs off more.
    rec.nextAttemptAt = claiming ? now + 600 + this.rng.next() * 600 : now + 250 + this.rng.next() * 250;
  }

  /** This peer won the claim: carry the room on from its last copy of the roster and room state. */
  private becomeHost(rec: Recovery): void {
    const now = this.clock();
    this.hostOffset = this.sync.offset;
    this.hostFlag = true;
    this.mode = 'host';
    this.recovery = null;
    this.hostPlayerId = this.ownId;
    this.links.clear();
    this.linkOf.clear();
    this.slots.clear();
    this.lastStateT.clear();
    this.awaiting.clear();
    this.extra = null;
    this.nextBundleAt = now;
    this.nextHostPingAt = now + PING_INTERVAL_MS;

    const idMap = new Map<number, number>();
    let maxOrder = 0;
    const waiting: PlayerInfo[] = [];
    for (const p of this.roster.values()) {
      idMap.set(p.id, p.id);
      if (p.joinOrder > maxOrder) maxOrder = p.joinOrder;
      p.ping = 0;
      if (!p.isBot && p.id !== this.ownId) waiting.push(p);
    }
    this.nextJoinOrder = maxOrder + 1;
    // Hold every other human's seat (and id) until they have had time to find us.
    waiting.sort((a, b) => a.joinOrder - b.joinOrder);
    waiting.forEach((p, i) => this.awaiting.set(p.id, now + REJOIN_GRACE_MS + (i + 1) * RECOVERY_RANK_DELAY_MS));
    this.emit('becameHost', { idMap, previous: rec.prev });
  }

  /** This peer reached the new host: reconcile its roster with the authoritative one and report id changes. */
  private applyRejoin(w: WelcomeWire, rec: Recovery): void {
    const old = this.roster;
    const myOld = old.get(rec.prevMyId);
    const oldByKey = new Map<string, PlayerInfo>();
    for (const p of old.values()) if (p !== myOld) oldByKey.set(p.clientKey, p);

    const next = new Map<number, PlayerInfo>();
    const kept = new Set<PlayerInfo>();
    const joined: PlayerInfo[] = [];
    const updated: Array<{ player: PlayerInfo; patch: PlayerPatch }> = [];
    for (const q of w.players) {
      const o = q.id === w.you ? myOld : oldByKey.get(q.clientKey);
      if (o && !kept.has(o)) {
        kept.add(o);
        const patch: PlayerPatch = {};
        if (o.name !== q.name) patch.name = q.name;
        if (o.fighter !== q.fighter) patch.fighter = q.fighter;
        if (o.team !== q.team) patch.team = q.team;
        Object.assign(o, q);
        next.set(q.id, o);
        if (Object.keys(patch).length > 0) updated.push({ player: o, patch });
      } else {
        next.set(q.id, q);
        joined.push(q);
      }
    }
    const left = [...old.values()].filter((p) => !kept.has(p));

    const idMap = new Map<number, number>();
    const newByKey = new Map<string, PlayerInfo>();
    for (const q of w.players) if (q.id !== w.you) newByKey.set(q.clientKey, q);
    for (const p of rec.prev) {
      if (p.id === rec.prevMyId) idMap.set(p.id, w.you);
      else {
        const q = newByKey.get(p.clientKey);
        if (q) idMap.set(p.id, q.id);
      }
    }

    this.roster = next;
    this.roomData = w.room;
    this.ownId = w.you;
    this.hostPlayerId = w.host;
    this.clientKey = w.key;
    this.extra = w.extra;
    this.hostFlag = false;
    this.mode = 'client';
    this.lastStateT.clear();
    this.nextStateAt = this.clock();

    // Leaves carry old ids, so they go out before the id map; joins and updates carry new ids.
    for (const player of left) this.emit('playerLeave', { player, reason: 'host-lost' });
    this.emit('rejoined', { idMap });
    for (const player of joined) this.emit('playerJoin', { player });
    for (const u of updated) this.emit('playerUpdate', u);
    this.emit('room', { patch: { ...w.room }, full: true });
    this.emit('welcome', { extra: w.extra, rejoin: true });
  }
}
