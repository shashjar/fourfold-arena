// Shared types for the networking layer.

/** `rel` = reliable + ordered (events, roster, room state). `unrel` = unordered, no retransmits (state, clock pings). */
export type Channel = 'rel' | 'unrel';

/** What travels on the wire: JSON text on the reliable channel, raw bytes on the unreliable one. */
export type Wire = string | ArrayBuffer;

export type TransportKind = 'peerjs' | 'broadcast' | 'loopback';

/**
 * One backend that can carry a star-topology room: a host and up to N clients.
 *
 * Contract shared by all implementations:
 * - A transport is idle until `host()` or `join()` resolves. Both may be called again after a
 *   rejection or after `close()`; each call first tears down whatever the transport was doing.
 * - Handlers may be assigned at any time; assign them before calling `host()` / `join()` so nothing is missed.
 * - Connection ids are small positive integers chosen by the host side. A client always sees the host as `0`.
 * - `rel` messages arrive exactly once and in order per sender. `unrel` messages may be lost or reordered.
 *   If a backend cannot open its unreliable channel it silently carries `unrel` data reliably instead.
 * - `unrel` sends are skipped (not queued) while the channel is congested.
 * - No handler fires after `close()`.
 */
export interface Transport {
  readonly kind: TransportKind;

  /** Claim `room` and start accepting clients. Rejects `NetError('room-taken')` if somebody already hosts it. */
  host(room: string): Promise<void>;

  /** Connect to the host of `room`. Rejects `NetError('no-host')`, `'timeout'` or `'broker-unreachable'`. */
  join(room: string): Promise<void>;

  /** Host: `to` is a connection id or `'all'`. Client: always goes to the host (`to` is ignored). */
  send(to: number | 'all', channel: Channel, data: Wire): void;

  /** A message arrived. `from` is the sender's connection id on the host, `0` on a client. */
  onMessage: ((from: number, channel: Channel, data: Wire) => void) | null;

  /** Host side: a client finished connecting. */
  onPeerJoin: ((conn: number) => void) | null;

  /** Host side: a client's connection ended. Client side: the host was lost (`conn` is `0`). */
  onPeerLeave: ((conn: number) => void) | null;

  /** Host: cut one client loose (used for kicks and rejected handshakes). Does not fire `onPeerLeave`. */
  disconnect(conn: number): void;

  /** Leave the room and release everything, including the room id when hosting. Idempotent. */
  close(): void;

  /** Local monotonic clock in milliseconds. Defaults to `performance.now()` when absent. */
  now?(): number;

  /**
   * A timer owned by the transport that calls `fn` many times a second, returning a stop function.
   * Only the loopback transport provides one (its hub owns simulated time); the others use the
   * shared background ticker so a session keeps running while its tab is hidden.
   */
  startPump?(fn: () => void): () => void;

  /**
   * Host only: is another live peer hosting this same room? After a stall (suspended tab, sleeping laptop)
   * or a network outage the others will have elected a new host; the session asks this when it suddenly
   * finds itself alone and steps down if the answer is yes. Resolves `false` when it cannot tell. Never rejects.
   */
  findRival?(): Promise<boolean>;

  /** Free-form diagnostics for demos and test harnesses. */
  debugInfo?(): Promise<Record<string, unknown>> | Record<string, unknown>;
}

/** A reliable game event. The networking layer never interprets it beyond checking it is well formed; `t` names the event. */
export type NetEvent = { t: string; [k: string]: unknown };

/** Where a reliable event goes: the host, everyone except the sender, or one player (a bot id reaches the host). */
export type EventTarget = 'host' | 'all' | number;

/** One entry in the room roster, replicated to every peer. */
export interface PlayerInfo {
  /** Small integer (0–31) assigned by the host. Stable for the life of the player, including across host migration when possible. */
  id: number;
  name: string;
  /** Opaque game-defined fighter / character id. */
  fighter: string;
  team: number;
  /** Bots are simulated and owned by the host. */
  isBot: boolean;
  /** Monotonic arrival counter; the lowest surviving human becomes the next host first. */
  joinOrder: number;
  /** Round trip to the host in milliseconds, measured by the host once a second (0 for the host and bots). */
  ping: number;
  /** Stable per-browser identity (persisted in localStorage), unique within the room. Used to match players across host migration. */
  clientKey: string;
}
