// In-memory transport for unit tests and single-page experiments.
//
// A `LoopbackHub` owns simulated time. Nothing happens until `advance()` (or the async `run()`) is called:
// messages are queued with a seeded latency / jitter / loss model and delivered in timestamp order, and
// every session attached to the hub is pumped once per simulated 10 ms step.

import { makeRng, type Rng } from '../core/math';
import { NetError } from './errors';
import type { Channel, Transport, Wire } from './types';

export interface LoopbackOptions {
  /** Seed for latency jitter and loss. Same seed, same run. */
  seed?: number;
  /** Base one-way latency in ms added to every link. */
  latency?: number;
  /** Extra one-way latency, uniformly random in [0, jitter] ms per message. */
  jitter?: number;
  /** Loss probability per unreliable message (0–1). Reliable messages are delayed by a retransmit instead. */
  loss?: number;
  /** How long `join()` waits before rejecting when nobody hosts the room (the PeerJS broker takes about 5 s). */
  noHostDelay?: number;
}

export interface LoopbackPeerOptions {
  /** This peer's own access latency in ms, added to both directions. */
  latency?: number;
  jitter?: number;
  loss?: number;
  /** Starting value of this peer's local clock in ms (defaults to a seeded random value so no two peers agree). */
  clockOffset?: number;
  /** Clock rate error, e.g. 50e-6 for +50 ppm. */
  drift?: number;
}

interface Timed {
  at: number;
  seq: number;
  fn: () => void;
}

interface RoomEntry {
  host: LoopbackTransport | null;
  /** Hub time until which a crashed host's id still counts as taken. */
  staleUntil: number;
  conns: Map<number, LoopbackTransport>;
  nextConn: number;
}

const PUMP_STEP_MS = 10;
const RETRANSMIT_MS = 200;

/** Shared simulated network. Create transports with `transport()`, then drive time with `advance()` / `run()`. */
export class LoopbackHub {
  /** Simulated time in milliseconds. */
  time = 0;
  readonly rng: Rng;
  readonly stats = { sent: 0, delivered: 0, dropped: 0 };
  latency: number;
  jitter: number;
  loss: number;
  noHostDelay: number;

  private heap: Timed[] = [];
  private seq = 0;
  private rooms = new Map<string, RoomEntry>();
  private pumps = new Set<() => void>();
  private stepRemainder = 0;

  constructor(opts: LoopbackOptions = {}) {
    this.rng = makeRng(opts.seed ?? 1);
    this.latency = opts.latency ?? 0;
    this.jitter = opts.jitter ?? 0;
    this.loss = opts.loss ?? 0;
    this.noHostDelay = opts.noHostDelay ?? 0;
  }

  /** Create a peer on this hub. */
  transport(opts: LoopbackPeerOptions = {}): LoopbackTransport {
    return new LoopbackTransport(this, opts);
  }

  /** Advance simulated time by `ms`, delivering due messages and pumping sessions every 10 ms. Synchronous. */
  advance(ms: number): void {
    let remaining = ms;
    while (remaining > 0) {
      const step = Math.min(remaining, PUMP_STEP_MS - this.stepRemainder);
      this.runUntil(this.time + step);
      remaining -= step;
      this.stepRemainder += step;
      if (this.stepRemainder >= PUMP_STEP_MS - 1e-9) {
        this.stepRemainder = 0;
        for (const p of [...this.pumps]) p();
      }
    }
  }

  /**
   * Advance simulated time while letting promise continuations run between steps. Use this (not `advance`)
   * whenever something is awaiting a transport or a session handshake.
   */
  async run(ms: number, step = PUMP_STEP_MS): Promise<void> {
    let remaining = ms;
    while (remaining > 0) {
      const s = Math.min(step, remaining);
      this.advance(s);
      remaining -= s;
      for (let i = 0; i < 24; i++) await Promise.resolve();
    }
  }

  /** Run until `promise` settles (or `maxMs` of simulated time passes), then return / rethrow its outcome. */
  async settle<T>(promise: Promise<T>, maxMs = 30000): Promise<T> {
    let done = false;
    const watched = promise.then(
      (v) => {
        done = true;
        return v;
      },
      (e: unknown) => {
        done = true;
        throw e;
      },
    );
    watched.catch(() => undefined);
    for (let i = 0; i < 24; i++) await Promise.resolve();
    let waited = 0;
    while (!done && waited < maxMs) {
      await this.run(PUMP_STEP_MS);
      waited += PUMP_STEP_MS;
    }
    if (!done) throw new NetError('timeout', `promise did not settle within ${maxMs} ms of simulated time`);
    return watched;
  }

  /** Is there a live host for `room` right now? */
  hasHost(room: string): boolean {
    return this.rooms.get(room)?.host != null;
  }

  // -- internals used by LoopbackTransport ---------------------------------------------------------------

  /** @internal */
  schedule(delay: number, fn: () => void): void {
    const item: Timed = { at: this.time + Math.max(0, delay), seq: this.seq++, fn };
    const h = this.heap;
    let i = h.length;
    h.push(item);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p].at < item.at || (h[p].at === item.at && h[p].seq < item.seq)) break;
      h[i] = h[p];
      i = p;
    }
    h[i] = item;
  }

  /** @internal */
  room(name: string): RoomEntry {
    let e = this.rooms.get(name);
    if (!e) {
      e = { host: null, staleUntil: -1, conns: new Map(), nextConn: 1 };
      this.rooms.set(name, e);
    }
    return e;
  }

  /** @internal */
  addPump(fn: () => void): () => void {
    this.pumps.add(fn);
    return () => this.pumps.delete(fn);
  }

  /** @internal One-way delay sample between two peers. */
  delay(a: LoopbackTransport, b: LoopbackTransport): number {
    const jitter = this.jitter + a.jitter + b.jitter;
    return this.latency + a.latency + b.latency + (jitter > 0 ? this.rng.next() * jitter : 0);
  }

  /** @internal */
  lossBetween(a: LoopbackTransport, b: LoopbackTransport): number {
    return 1 - (1 - this.loss) * (1 - a.loss) * (1 - b.loss);
  }

  private pop(): Timed {
    const h = this.heap;
    const top = h[0];
    const last = h.pop() as Timed;
    const n = h.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && (h[c + 1].at < h[c].at || (h[c + 1].at === h[c].at && h[c + 1].seq < h[c].seq))) c++;
        if (last.at < h[c].at || (last.at === h[c].at && last.seq < h[c].seq)) break;
        h[i] = h[c];
        i = c;
      }
      h[i] = last;
    }
    return top;
  }

  private runUntil(t: number): void {
    while (this.heap.length > 0 && this.heap[0].at <= t) {
      const item = this.pop();
      if (item.at > this.time) this.time = item.at;
      item.fn();
    }
    this.time = t;
  }
}

/** One peer on a `LoopbackHub`. */
export class LoopbackTransport implements Transport {
  readonly kind = 'loopback' as const;
  onMessage: ((from: number, channel: Channel, data: Wire) => void) | null = null;
  onPeerJoin: ((conn: number) => void) | null = null;
  onPeerLeave: ((conn: number) => void) | null = null;

  latency: number;
  jitter: number;
  loss: number;
  /** True after `kill()`: the peer vanished without telling anyone. */
  dead = false;

  private role: 'idle' | 'host' | 'client' = 'idle';
  private entry: RoomEntry | null = null;
  private hostRef: LoopbackTransport | null = null;
  private connId = 0;
  /** Bumped on every close / kill / (re)connect so in-flight deliveries to an old incarnation are discarded. */
  private epoch = 0;
  private relLast = new Map<LoopbackTransport, number>();
  private frozen: Array<() => void> | null = null;
  private readonly clockBase: number;
  private readonly drift: number;

  constructor(
    private readonly hub: LoopbackHub,
    opts: LoopbackPeerOptions,
  ) {
    this.latency = opts.latency ?? 0;
    this.jitter = opts.jitter ?? 0;
    this.loss = opts.loss ?? 0;
    this.clockBase = opts.clockOffset ?? 1000 + Math.floor(hub.rng.next() * 5e6);
    this.drift = opts.drift ?? 0;
  }

  now(): number {
    return this.clockBase + this.hub.time * (1 + this.drift);
  }

  startPump(fn: () => void): () => void {
    return this.hub.addPump(() => {
      if (!this.frozen) fn();
    });
  }

  /**
   * Fault injection: the peer's event loop stops, like a suspended tab. Its pump does not run and nothing
   * is delivered to it until `thaw()`, when everything that arrived meanwhile is handed over in order.
   * To the rest of the world it still looks connected, and a host keeps its claim on the room.
   */
  freeze(): void {
    if (!this.frozen) this.frozen = [];
  }

  thaw(): void {
    const queued = this.frozen;
    this.frozen = null;
    if (queued) for (const fn of queued) fn();
  }

  /** @internal Hand a callback to this peer: now, or once it thaws (unless it reconnected in between). */
  inbox(fn: () => void): void {
    if (!this.frozen) {
      fn();
      return;
    }
    const epoch = this.epoch;
    this.frozen.push(() => {
      if (this.epoch === epoch) fn();
    });
  }

  host(room: string): Promise<void> {
    this.close();
    if (this.dead) return Promise.reject(new NetError('broker-unreachable', 'this simulated peer is offline'));
    const e = this.hub.room(room);
    if (e.host || this.hub.time < e.staleUntil) return Promise.reject(new NetError('room-taken'));
    e.host = this;
    e.conns.clear();
    this.entry = e;
    this.role = 'host';
    return Promise.resolve();
  }

  join(room: string): Promise<void> {
    this.close();
    if (this.dead) return Promise.reject(new NetError('broker-unreachable', 'this simulated peer is offline'));
    const hub = this.hub;
    const e = hub.room(room);
    const host = e.host;
    const epoch = this.epoch;
    return new Promise<void>((resolve, reject) => {
      if (!host) {
        hub.schedule(hub.noHostDelay, () => reject(new NetError(this.epoch === epoch ? 'no-host' : 'closed')));
        return;
      }
      const conn = e.nextConn++;
      hub.schedule(hub.delay(this, host), () => {
        if (this.epoch !== epoch) {
          reject(new NetError('closed'));
          return;
        }
        if (e.host !== host || host.dead) {
          hub.schedule(hub.noHostDelay, () => reject(new NetError(this.epoch === epoch ? 'no-host' : 'closed')));
          return;
        }
        e.conns.set(conn, this);
        this.entry = e;
        this.hostRef = host;
        this.connId = conn;
        this.role = 'client';
        host.inbox(() => host.onPeerJoin?.(conn));
        hub.schedule(hub.delay(host, this), () => {
          if (this.epoch !== epoch || this.role !== 'client') reject(new NetError(this.epoch === epoch ? 'no-host' : 'closed'));
          else resolve();
        });
      });
    });
  }

  send(to: number | 'all', channel: Channel, data: Wire): void {
    const e = this.entry;
    if (!e || this.dead) return;
    if (this.role === 'host') {
      if (to === 'all') {
        for (const [conn, peer] of e.conns) this.deliver(peer, channel, data, 0, conn);
      } else {
        const peer = e.conns.get(to);
        if (peer) this.deliver(peer, channel, data, 0, to);
      }
    } else if (this.role === 'client' && this.hostRef) {
      this.deliver(this.hostRef, channel, data, this.connId, this.connId);
    }
  }

  disconnect(conn: number): void {
    const e = this.entry;
    if (!e || this.role !== 'host') return;
    const peer = e.conns.get(conn);
    if (!peer) return;
    e.conns.delete(conn);
    this.notifyHostGone(peer);
  }

  close(): void {
    const e = this.entry;
    const hub = this.hub;
    if (e && !this.dead) {
      if (this.role === 'host') {
        if (e.host === this) e.host = null;
        for (const peer of e.conns.values()) this.notifyHostGone(peer);
        e.conns.clear();
      } else if (this.role === 'client' && this.hostRef) {
        const host = this.hostRef;
        const conn = this.connId;
        const hostEpoch = host.epoch;
        hub.schedule(this.closeDelay(host), () => {
          if (host.epoch !== hostEpoch || host.dead || e.conns.get(conn) !== this) return;
          e.conns.delete(conn);
          host.inbox(() => host.onPeerLeave?.(conn));
        });
      }
    }
    this.detach();
  }

  /**
   * Fault injection: the peer disappears without closing anything (tab crash, cable pulled). Nobody is
   * notified; the other side has to notice the silence. For a host, `lingerMs` keeps its room id claimed
   * for a while, the way a broker keeps the id of a peer whose socket died without a FIN. The peer stays
   * offline (`host()` / `join()` reject with 'broker-unreachable') until `revive()`.
   */
  kill(lingerMs = 0): void {
    const e = this.entry;
    if (e && this.role === 'host' && e.host === this) {
      e.host = null;
      e.staleUntil = this.hub.time + lingerMs;
    }
    this.dead = true;
    this.epoch++;
    this.role = 'idle';
  }

  /** Bring a killed peer back online. It is idle; call `host()` or `join()` again. */
  revive(): void {
    this.dead = false;
  }

  findRival(): Promise<boolean> {
    const e = this.entry;
    return Promise.resolve(!this.dead && e !== null && e.host !== null && e.host !== this);
  }

  debugInfo(): Record<string, unknown> {
    return { kind: this.kind, role: this.role, conn: this.connId, dead: this.dead };
  }

  /** A connection close travels like a message and never overtakes reliable data already sent. */
  private closeDelay(to: LoopbackTransport): number {
    const hub = this.hub;
    const at = Math.max(hub.time + hub.delay(this, to), (this.relLast.get(to) ?? -Infinity) + 1e-6);
    return at - hub.time;
  }

  private notifyHostGone(peer: LoopbackTransport): void {
    const peerEpoch = peer.epoch;
    this.hub.schedule(this.closeDelay(peer), () => {
      if (peer.epoch !== peerEpoch || peer.dead || peer.hostRef !== this) return;
      peer.detach();
      peer.inbox(() => peer.onPeerLeave?.(0));
    });
  }

  private detach(): void {
    this.epoch++;
    this.role = 'idle';
    this.entry = null;
    this.hostRef = null;
    this.connId = 0;
    this.relLast.clear();
  }

  private deliver(to: LoopbackTransport, channel: Channel, data: Wire, from: number, conn: number): void {
    const hub = this.hub;
    hub.stats.sent++;
    if (to.dead) {
      hub.stats.dropped++;
      return;
    }
    const payload: Wire = typeof data === 'string' ? data : data.slice(0);
    let at = hub.time + hub.delay(this, to);
    const loss = hub.lossBetween(this, to);
    if (channel === 'unrel') {
      if (loss > 0 && hub.rng.next() < loss) {
        hub.stats.dropped++;
        return;
      }
    } else {
      if (loss > 0 && hub.rng.next() < loss) at += RETRANSMIT_MS;
      const last = this.relLast.get(to) ?? -Infinity;
      if (at <= last) at = last + 1e-6;
      this.relLast.set(to, at);
    }
    const toEpoch = to.epoch;
    const fromEpoch = this.epoch;
    const entry = this.entry;
    hub.schedule(at - hub.time, () => {
      // The receiver must still be the same incarnation, and the link must still exist.
      if (to.epoch !== toEpoch || to.dead || !entry) return;
      if (channel === 'unrel' && this.epoch !== fromEpoch) return;
      if (from === 0) {
        if (to.hostRef !== this) return;
      } else if (entry.conns.get(conn) !== this || entry.host !== to) {
        return;
      }
      hub.stats.delivered++;
      to.inbox(() => to.onMessage?.(from, channel, payload));
    });
  }
}

let sharedHub: LoopbackHub | null = null;

/** A process-wide hub driven by real time, for `createTransport('loopback')` (several sessions in one page). */
export const sharedLoopbackHub = (): LoopbackHub => {
  if (!sharedHub) {
    const hub = new LoopbackHub({ seed: 7, latency: 20, jitter: 5 });
    sharedHub = hub;
    let last = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const dt = Math.min(250, now - last);
      last = now;
      void hub.run(dt);
    }, 10);
    (timer as { unref?: () => void }).unref?.();
  }
  return sharedHub;
};
