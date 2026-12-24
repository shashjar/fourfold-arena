// BroadcastChannel transport: the same room semantics between tabs of one browser, with no network at all.
// Used for local multi-tab play and for the Playwright harness.
//
// Every tab in a room listens on one channel. A would-be host announces a claim and waits a moment; an
// existing host (or a competing claimant with a lower id) answers "taken". Clients ask to join and the host
// answers with a connection id. Data messages carry the sender and recipient tab ids and everyone else
// ignores them. Optional lag, jitter and loss are applied on the receiving side.

import { NetError } from './errors';
import { randomToken } from './protocol';
import type { Channel, Transport, Wire } from './types';

export interface BroadcastOptions {
  /** One-way delay in ms added to every data message. */
  lag?: number;
  /** Extra random delay in ms for unreliable messages (may reorder them). */
  jitter?: number;
  /** Loss probability (0–1) for unreliable messages. */
  loss?: number;
}

const CHANNEL_PREFIX = 'ffa1-';
const CLAIM_MS = 250;
const JOIN_RETRY_MS = 150;
const JOIN_TIMEOUT_MS = 700;

type Msg =
  | { k: 'claim'; f: string }
  | { k: 'taken'; f: string; to: string }
  | { k: 'join'; f: string }
  | { k: 'accept'; f: string; to: string; conn: number }
  | { k: 'm'; f: string; to: string; ch: Channel; d: Wire }
  | { k: 'drop'; f: string; to: string }
  | { k: 'bye'; f: string };

const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class BroadcastTransport implements Transport {
  readonly kind = 'broadcast' as const;
  onMessage: ((from: number, channel: Channel, data: Wire) => void) | null = null;
  onPeerJoin: ((conn: number) => void) | null = null;
  onPeerLeave: ((conn: number) => void) | null = null;

  private readonly lag: number;
  private readonly jitter: number;
  private readonly loss: number;
  /** This tab's address on the channel; renewed on every host()/join() so stale traffic cannot reach a new incarnation. */
  private me = '';
  private bc: BroadcastChannel | null = null;
  private role: 'idle' | 'claiming' | 'joining' | 'host' | 'client' = 'idle';
  private gen = 0;
  private hostTab = '';
  private tabs = new Map<number, string>();
  private conns = new Map<string, number>();
  private nextConn = 1;
  private relAt = new Map<string, number>();
  private settle: ((taken: boolean, hostTab?: string) => void) | null = null;
  private rival: (() => void) | null = null;

  constructor(opts: BroadcastOptions = {}) {
    this.lag = opts.lag ?? 0;
    this.jitter = opts.jitter ?? 0;
    this.loss = opts.loss ?? 0;
  }

  host(room: string): Promise<void> {
    this.close();
    const gen = this.gen;
    let bc: BroadcastChannel;
    try {
      bc = this.open(room);
    } catch (e) {
      return Promise.reject(e);
    }
    this.role = 'claiming';
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (gen !== this.gen) return;
        this.settle = null;
        this.role = 'host';
        resolve();
      }, CLAIM_MS);
      this.settle = (taken) => {
        if (!taken || gen !== this.gen) return;
        clearTimeout(timer);
        this.teardown();
        reject(new NetError('room-taken'));
      };
      bc.postMessage({ k: 'claim', f: this.me } satisfies Msg);
    });
  }

  /** Ask the channel whether another tab is hosting this room: a live host answers any claim with 'taken'. */
  findRival(): Promise<boolean> {
    const bc = this.bc;
    if (!bc || this.role !== 'host') return Promise.resolve(false);
    const gen = this.gen;
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.rival = null;
        resolve(false);
      }, CLAIM_MS);
      this.rival = () => {
        clearTimeout(timer);
        this.rival = null;
        resolve(gen === this.gen);
      };
      try {
        bc.postMessage({ k: 'claim', f: this.me } satisfies Msg);
      } catch {
        this.rival();
      }
    });
  }

  join(room: string): Promise<void> {
    this.close();
    const gen = this.gen;
    let bc: BroadcastChannel;
    try {
      bc = this.open(room);
    } catch (e) {
      return Promise.reject(e);
    }
    this.role = 'joining';
    return new Promise<void>((resolve, reject) => {
      const ask = (): void => bc.postMessage({ k: 'join', f: this.me } satisfies Msg);
      const retry = setInterval(() => {
        if (gen === this.gen) ask();
      }, JOIN_RETRY_MS);
      const timer = setTimeout(() => {
        clearInterval(retry);
        if (gen !== this.gen) return;
        this.teardown();
        reject(new NetError('no-host'));
      }, JOIN_TIMEOUT_MS);
      this.settle = (_taken, hostTab) => {
        if (gen !== this.gen || !hostTab) return;
        clearInterval(retry);
        clearTimeout(timer);
        this.settle = null;
        this.hostTab = hostTab;
        this.role = 'client';
        resolve();
      };
      ask();
    });
  }

  send(to: number | 'all', channel: Channel, data: Wire): void {
    const bc = this.bc;
    if (!bc) return;
    if (this.role === 'client') {
      bc.postMessage({ k: 'm', f: this.me, to: this.hostTab, ch: channel, d: data } satisfies Msg);
    } else if (this.role === 'host') {
      if (to === 'all') {
        for (const tab of this.tabs.values()) bc.postMessage({ k: 'm', f: this.me, to: tab, ch: channel, d: data } satisfies Msg);
      } else {
        const tab = this.tabs.get(to);
        if (tab) bc.postMessage({ k: 'm', f: this.me, to: tab, ch: channel, d: data } satisfies Msg);
      }
    }
  }

  disconnect(conn: number): void {
    const tab = this.tabs.get(conn);
    if (!tab || this.role !== 'host') return;
    this.tabs.delete(conn);
    this.conns.delete(tab);
    this.bc?.postMessage({ k: 'drop', f: this.me, to: tab } satisfies Msg);
  }

  close(): void {
    if (this.bc && (this.role === 'host' || this.role === 'client')) {
      try {
        this.bc.postMessage({ k: 'bye', f: this.me } satisfies Msg);
      } catch {
        // channel already closed
      }
    }
    this.teardown();
  }

  debugInfo(): Record<string, unknown> {
    return { kind: this.kind, role: this.role, tab: this.me, clients: this.tabs.size, lag: this.lag, jitter: this.jitter, loss: this.loss };
  }

  private open(room: string): BroadcastChannel {
    if (typeof BroadcastChannel === 'undefined') throw new NetError('closed', 'BroadcastChannel is not available here.');
    const gen = this.gen;
    this.me = randomToken(12);
    const bc = new BroadcastChannel(CHANNEL_PREFIX + room);
    (bc as { unref?: () => void }).unref?.();
    bc.onmessage = (e: MessageEvent) => {
      if (gen === this.gen) this.handle(e.data as Msg);
    };
    this.bc = bc;
    return bc;
  }

  private teardown(): void {
    this.gen++;
    this.role = 'idle';
    this.settle = null;
    this.hostTab = '';
    this.tabs.clear();
    this.conns.clear();
    this.relAt.clear();
    this.nextConn = 1;
    if (this.bc) {
      this.bc.onmessage = null;
      try {
        this.bc.close();
      } catch {
        // already closed
      }
      this.bc = null;
    }
  }

  private handle(m: Msg): void {
    if (typeof m !== 'object' || m === null || typeof m.f !== 'string' || m.f === this.me) return;
    const bc = this.bc;
    if (!bc) return;
    switch (m.k) {
      case 'claim':
        if (this.role === 'host') {
          bc.postMessage({ k: 'taken', f: this.me, to: m.f } satisfies Msg);
        } else if (this.role === 'claiming') {
          // Two tabs claiming at once: the lower id wins and says so; the higher one yields.
          if (this.me < m.f) bc.postMessage({ k: 'taken', f: this.me, to: m.f } satisfies Msg);
          else this.settle?.(true);
        }
        break;
      case 'taken':
        if (m.to !== this.me) break;
        if (this.role === 'claiming') this.settle?.(true);
        else if (this.role === 'host') this.rival?.();
        break;
      case 'join':
        if (this.role === 'host') {
          let conn = this.conns.get(m.f);
          const fresh = conn === undefined;
          if (conn === undefined) {
            conn = this.nextConn++;
            this.conns.set(m.f, conn);
            this.tabs.set(conn, m.f);
          }
          bc.postMessage({ k: 'accept', f: this.me, to: m.f, conn } satisfies Msg);
          if (fresh) this.onPeerJoin?.(conn);
        }
        break;
      case 'accept':
        if (m.to === this.me && this.role === 'joining') this.settle?.(false, m.f);
        break;
      case 'm':
        if (m.to !== this.me) return;
        if (this.role === 'host') {
          const conn = this.conns.get(m.f);
          if (conn !== undefined) this.deliver(m.f, conn, m.ch, m.d);
        } else if (this.role === 'client' && m.f === this.hostTab) {
          this.deliver(m.f, 0, m.ch, m.d);
        }
        break;
      case 'drop':
        if (m.to === this.me && this.role === 'client' && m.f === this.hostTab) this.hostGone();
        break;
      case 'bye':
        if (this.role === 'host') {
          const conn = this.conns.get(m.f);
          if (conn !== undefined) {
            this.conns.delete(m.f);
            this.tabs.delete(conn);
            this.afterPending(m.f, () => this.onPeerLeave?.(conn));
          }
        } else if (this.role === 'client' && m.f === this.hostTab) {
          this.afterPending(m.f, () => this.hostGone());
        }
        break;
      default:
        break;
    }
  }

  private hostGone(): void {
    if (this.role !== 'client') return;
    const cb = this.onPeerLeave;
    this.teardown();
    cb?.(0);
  }

  /** Run `fn` once every delayed reliable message from `tab` has been delivered. */
  private afterPending(tab: string, fn: () => void): void {
    const wait = (this.relAt.get(tab) ?? 0) - nowMs();
    if (wait <= 0) {
      fn();
      return;
    }
    const gen = this.gen;
    setTimeout(() => {
      if (gen === this.gen) fn();
    }, wait + 1);
  }

  private deliver(tab: string, from: number, ch: Channel, data: Wire): void {
    if (this.lag <= 0 && this.jitter <= 0 && this.loss <= 0) {
      this.onMessage?.(from, ch, data);
      return;
    }
    const now = nowMs();
    let at = now + this.lag;
    if (ch === 'unrel') {
      if (this.loss > 0 && Math.random() < this.loss) return;
      at += Math.random() * this.jitter;
    } else {
      // Reliable traffic keeps its order: never earlier than the previous message from the same tab.
      const last = this.relAt.get(tab) ?? 0;
      if (at <= last) at = last + 0.01;
      this.relAt.set(tab, at);
    }
    const gen = this.gen;
    setTimeout(() => {
      if (gen === this.gen) this.onMessage?.(from, ch, data);
    }, at - now);
  }
}
