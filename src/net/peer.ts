// WebRTC transport built on the `peerjs` client and its public signalling broker.
//
// Facts checked against peerjs 1.5.5 (node_modules/peerjs/dist/bundler.mjs) and in a real browser:
// - The raw serializer is registered under the name 'raw'. An unknown name is not a silent fallback: the
//   constructor lookup is undefined and `peer.connect` throws.
// - `reliable: false` only sets `ordered: false` on the data channel; retransmissions stay on. So state does
//   not use a PeerJS connection of its own: a second, negotiated channel (`ordered: false`,
//   `maxRetransmits: 0`) is opened on the same RTCPeerConnection, which also avoids a second ICE negotiation.
// - A custom `config` replaces the library default wholesale, so STUN is listed here and the library's TURN
//   entries are read from `util.defaultConfig` and appended.
// - 'unavailable-id' arrives right after the socket opens when an id is taken, but 'peer-unavailable' for an
//   absent target only arrives after the broker's 5 s message expiry. Hence claim-first: hosting is an atomic
//   id claim, and a joiner decides "nobody home" from a missing SDP answer rather than waiting for the broker.
//
// Room ids: a room has a primary id `ffa1-<code>` and a spare `ffa1-<code>-b`. The spare exists because a
// host that drops off the network without closing its socket keeps its id at the broker for up to a minute;
// the next host then claims the spare, and joiners always try both.

import type { DataConnection, Peer, PeerError } from 'peerjs';
import { NetError } from './errors';
import { randomToken } from './protocol';
import type { Channel, Transport, Wire } from './types';

export interface BrokerConfig {
  host: string;
  port: number;
  path?: string;
  secure?: boolean;
  key?: string;
}

export interface PeerTransportOptions {
  /** Replace the whole ICE server list (an empty array means host candidates only). */
  iceServers?: RTCIceServer[];
  /** With the default list: leave out the TURN relays. */
  stunOnly?: boolean;
  /** Signalling server; defaults to the public PeerJS cloud broker. */
  broker?: BrokerConfig;
  /** PeerJS log level 0–3. */
  debug?: number;
}

/** Public STUN servers used when no ICE list is supplied. */
export const DEFAULT_STUN_URLS: readonly string[] = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
  'stun:stun.cloudflare.com:3478',
  'stun:global.stun.twilio.com:3478',
];

const ID_PREFIX = 'ffa1-';
const SPARE_SUFFIX = '-b';
const CLIENT_PREFIX = 'ffa1c-';
const GAME_LABEL = 'ffa1-game';
const PROBE_LABEL = 'ffa1-probe';
const STATE_LABEL = 'ffa1-state';
/** Stream id of the negotiated unreliable channel; PeerJS's own channel takes 0 or 1. */
const STATE_CHANNEL_ID = 100;
/** Unreliable sends are skipped while this many bytes are still queued. */
const MAX_UNREL_BUFFER = 8192;

const BROKER_TIMEOUT_MS = 12000;
/** No SDP answer within this long means the id is held by something that is not a live host. */
const ANSWER_TIMEOUT_MS = 4500;
/** An answering host that never opens a channel means ICE could not find a path. */
const OPEN_TIMEOUT_MS = 20000;
/** How long an unresponsive id is remembered, a little longer than the broker keeps a dead socket's id. */
const STALE_MS = 75000;
/** How recently a claim must have failed for an unanswered join to mark the id stale. */
const TAKEN_MEMORY_MS = 20000;
const CLOSE_LINGER_MS = 300;

type PeerModule = typeof import('peerjs');
type PeerCtor = PeerModule['Peer'];

let peerModule: Promise<PeerModule> | null = null;
/** peerjs touches browser globals at import time, so it is loaded only when a WebRTC transport is actually used. */
const loadPeerJs = (): Promise<PeerModule> => (peerModule ??= import('peerjs'));

interface Link {
  id: number;
  gen: number;
  conn: DataConnection;
  state: RTCDataChannel | null;
  open: boolean;
  announced: boolean;
  backlog: Array<[Channel, Wire]>;
}

type ProbeVerdict = 'free' | 'live' | 'dead';

export class PeerTransport implements Transport {
  readonly kind = 'peerjs' as const;
  onMessage: ((from: number, channel: Channel, data: Wire) => void) | null = null;
  onPeerJoin: ((conn: number) => void) | null = null;
  onPeerLeave: ((conn: number) => void) | null = null;

  private readonly opts: PeerTransportOptions;
  private peer: Peer | null = null;
  private role: 'idle' | 'host' | 'client' = 'idle';
  /** Bumped by close(); every async continuation and callback checks it. */
  private gen = 0;
  private hosting = false;
  private links = new Map<number, Link>();
  private hostLink: Link | null = null;
  private nextConn = 1;
  private stale = new Map<string, number>();
  private takenAt = new Map<string, number>();
  private reconnects = 0;
  /** Set when the broker gave this host's id to somebody else while it was disconnected. */
  private idLost = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private iceServers: RTCIceServer[] | null = null;
  private peerId = '';
  /** While hosting: the room's other id (spare when on the primary and the reverse), and the class to probe it with. */
  private otherId = '';
  private peerClass: PeerCtor | null = null;

  constructor(opts: PeerTransportOptions = {}) {
    this.opts = opts;
  }

  async host(room: string): Promise<void> {
    this.close();
    const gen = this.gen;
    const mod = await this.load(gen);
    const primary = ID_PREFIX + room;
    const spare = primary + SPARE_SUFFIX;
    const primaryStale = this.isStale(primary);
    if (primaryStale && this.isStale(spare)) {
      throw new NetError('room-taken', 'Both ids of this room are held by hosts that no longer answer.');
    }
    const first = primaryStale ? spare : primary;
    const other = primaryStale ? primary : spare;

    let peer: Peer;
    try {
      peer = await this.openPeer(mod.Peer, first, gen, true);
    } catch (e) {
      if (e instanceof NetError && e.code === 'room-taken') this.takenAt.set(first, Date.now());
      throw e;
    }
    this.peer = peer;
    this.peerId = first;
    this.otherId = other;
    this.peerClass = mod.Peer;
    this.role = 'host';

    // The room may have migrated to its other id while this one was unusable; never run two hosts.
    if (!this.isStale(other)) {
      const verdict = await this.probe(mod.Peer, peer, other, gen);
      this.check(gen);
      if (verdict === 'live') {
        this.close();
        throw new NetError('room-taken');
      }
      if (verdict === 'dead') this.stale.set(other, Date.now() + STALE_MS);
    }

    this.hosting = true;
    for (const link of [...this.links.values()]) if (link.open && !link.announced) this.announce(link);
  }

  async join(room: string): Promise<void> {
    this.close();
    const gen = this.gen;
    const mod = await this.load(gen);
    const peer = await this.openPeer(mod.Peer, CLIENT_PREFIX + randomToken(16), gen, false);
    this.peer = peer;
    this.peerId = peer.id;
    this.role = 'client';
    const targets = [ID_PREFIX + room, ID_PREFIX + room + SPARE_SUFFIX];

    await new Promise<void>((resolve, reject) => {
      interface Attempt {
        id: string;
        link: Link;
        state: 'pending' | 'answered' | 'open' | 'dead';
        unreachable: boolean;
      }
      const attempts: Attempt[] = [];
      const started = Date.now();
      let done = false;

      const finish = (err?: NetError): void => {
        if (done) return;
        done = true;
        clearInterval(poll);
        peer.off('error', onError);
        if (err) reject(err);
        else resolve();
      };
      const evaluate = (): void => {
        if (done) return;
        if (gen !== this.gen) {
          finish(new NetError('closed'));
          return;
        }
        const winner = attempts.find((a) => a.state === 'open');
        if (winner) {
          for (const a of attempts) {
            if (a !== winner) {
              a.state = 'dead';
              this.closeConn(a.link.conn);
            }
          }
          this.hostLink = winner.link;
          finish();
          return;
        }
        if (attempts.every((a) => a.state === 'dead')) {
          this.close();
          finish(
            attempts.some((a) => a.unreachable)
              ? new NetError('timeout', 'Found the host but could not open a direct connection. Try a different network, or ask someone else to host.')
              : new NetError('no-host'),
          );
        }
      };
      const onError = (err: PeerError<string>): void => {
        if (err.type !== 'peer-unavailable') return;
        // "Could not connect to peer <id>": the broker has nobody registered under that id.
        for (const a of attempts) {
          if (a.state !== 'open' && String(err.message).endsWith(`peer ${a.id}`)) a.state = 'dead';
        }
        evaluate();
      };
      peer.on('error', onError);

      for (const id of targets) {
        let conn: DataConnection;
        try {
          conn = peer.connect(id, { label: GAME_LABEL, serialization: 'raw', reliable: true });
        } catch {
          continue;
        }
        const link = this.makeLink(0, conn, gen);
        const attempt: Attempt = { id, link, state: 'pending', unreachable: false };
        attempts.push(attempt);
        conn.on('open', () => {
          if (attempt.state === 'dead' || gen !== this.gen) {
            this.closeConn(conn);
            return;
          }
          attempt.state = 'open';
          link.open = true;
          this.ensureStateChannel(link);
          evaluate();
        });
        conn.on('data', (d) => this.receive(link, 'rel', d));
        conn.on('close', () => {
          if (done) this.lost(link);
          else {
            attempt.state = 'dead';
            evaluate();
          }
        });
        conn.on('error', () => undefined);
      }
      if (attempts.length === 0) {
        this.close();
        finish(new NetError('broker-unreachable', 'Lost the matchmaking server while connecting.'));
        return;
      }

      const poll = setInterval(() => {
        const elapsed = Date.now() - started;
        for (const a of attempts) {
          if (a.state === 'pending') {
            if (a.link.conn.peerConnection?.remoteDescription) {
              a.state = 'answered';
            } else if (elapsed > ANSWER_TIMEOUT_MS) {
              a.state = 'dead';
              // A claim on this id was refused moments ago yet nothing answers: the id is held by a dead socket.
              const taken = this.takenAt.get(a.id);
              if (taken !== undefined && Date.now() - taken < TAKEN_MEMORY_MS) this.stale.set(a.id, Date.now() + STALE_MS);
              this.closeConn(a.link.conn);
            }
          } else if (a.state === 'answered' && elapsed > OPEN_TIMEOUT_MS) {
            a.state = 'dead';
            a.unreachable = true;
            this.closeConn(a.link.conn);
          }
        }
        evaluate();
      }, 100);
    });
  }

  send(to: number | 'all', channel: Channel, data: Wire): void {
    if (this.role === 'client') {
      if (this.hostLink) this.sendLink(this.hostLink, channel, data);
    } else if (this.role === 'host') {
      if (to === 'all') {
        for (const link of this.links.values()) if (link.announced) this.sendLink(link, channel, data);
      } else {
        const link = this.links.get(to);
        if (link?.announced) this.sendLink(link, channel, data);
      }
    }
  }

  disconnect(conn: number): void {
    const link = this.links.get(conn);
    if (!link) return;
    this.links.delete(conn);
    // Give a just-sent rejection a moment to leave before the channel closes.
    setTimeout(() => this.closeConn(link.conn), CLOSE_LINGER_MS);
  }

  close(): void {
    this.gen++;
    this.hosting = false;
    this.role = 'idle';
    this.links.clear();
    this.hostLink = null;
    this.nextConn = 1;
    this.reconnects = 0;
    this.idLost = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    const peer = this.peer;
    this.peer = null;
    if (peer && !peer.destroyed) {
      // Leaving the broker frees the room id at once; the data channels get a moment to flush a goodbye.
      try {
        peer.disconnect();
      } catch {
        // already disconnected
      }
      setTimeout(() => {
        try {
          peer.destroy();
        } catch {
          // already destroyed
        }
      }, CLOSE_LINGER_MS);
    }
  }

  /**
   * Has the room moved on without this host? True when the broker gave our id to someone else during an
   * outage, or when a live host answers on the room's other id.
   */
  async findRival(): Promise<boolean> {
    const peer = this.peer;
    const PeerClass = this.peerClass;
    const gen = this.gen;
    if (this.role !== 'host' || !this.hosting || !peer || !PeerClass) return false;
    if (this.idLost) return true;
    if (peer.destroyed || peer.disconnected) return false; // cannot look while the broker is away
    try {
      const verdict = await this.probe(PeerClass, peer, this.otherId, gen);
      return gen === this.gen && (verdict === 'live' || this.idLost);
    } catch {
      return false;
    }
  }

  /** Connection facts for demos and the multi-page harness (which channel is in use, ICE candidate types...). */
  async debugInfo(): Promise<Record<string, unknown>> {
    const links = this.role === 'client' ? (this.hostLink ? [this.hostLink] : []) : [...this.links.values()];
    const out: Array<Record<string, unknown>> = [];
    for (const link of links) {
      const pc = link.conn.peerConnection as RTCPeerConnection | null;
      const main = link.conn.dataChannel as RTCDataChannel | null;
      const info: Record<string, unknown> = {
        conn: link.id,
        remote: link.conn.peer,
        open: link.open,
        ice: pc?.iceConnectionState ?? 'none',
        reliable: main ? { ordered: main.ordered, maxRetransmits: main.maxRetransmits, state: main.readyState, id: main.id } : null,
        state: link.state
          ? { ordered: link.state.ordered, maxRetransmits: link.state.maxRetransmits, state: link.state.readyState, id: link.state.id }
          : null,
      };
      if (pc) {
        try {
          const stats = await pc.getStats();
          const byId = new Map<string, Record<string, unknown>>();
          stats.forEach((s: Record<string, unknown>) => byId.set(String(s.id), s));
          for (const s of byId.values()) {
            if (s.type === 'candidate-pair' && s.state === 'succeeded' && (s.nominated === true || s.selected === true)) {
              const local = byId.get(String(s.localCandidateId));
              const remote = byId.get(String(s.remoteCandidateId));
              info.pair = {
                local: local ? `${String(local.candidateType)}/${String(local.protocol)}` : 'unknown',
                remote: remote ? `${String(remote.candidateType)}/${String(remote.protocol)}` : 'unknown',
                rttMs: typeof s.currentRoundTripTime === 'number' ? Math.round(s.currentRoundTripTime * 1000) : null,
                bytesSent: s.bytesSent,
                bytesReceived: s.bytesReceived,
              };
            }
          }
        } catch {
          // stats are best effort
        }
      }
      out.push(info);
    }
    return {
      kind: this.kind,
      role: this.role,
      peerId: this.peerId,
      brokerConnected: this.peer ? !this.peer.disconnected : false,
      iceServers: (this.iceServers ?? []).map((s) => s.urls),
      links: out,
    };
  }

  // -------------------------------------------------------------------------------------------------------

  private check(gen: number): void {
    if (gen !== this.gen) throw new NetError('closed', 'The transport was closed while connecting.');
  }

  private async load(gen: number): Promise<PeerModule> {
    let mod: PeerModule;
    try {
      mod = await loadPeerJs();
    } catch (e) {
      peerModule = null;
      throw new NetError('broker-unreachable', `Could not load the WebRTC library (${e instanceof Error ? e.message : 'unknown error'}).`);
    }
    this.check(gen);
    if (!this.iceServers) {
      if (this.opts.iceServers) {
        this.iceServers = this.opts.iceServers;
      } else {
        const servers: RTCIceServer[] = [{ urls: [...DEFAULT_STUN_URLS] }];
        if (!this.opts.stunOnly) {
          // Whatever relays the library ships (currently two shared, best-effort peerjs.com TURN servers).
          for (const s of mod.util.defaultConfig.iceServers as unknown as RTCIceServer[]) {
            const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
            if (urls.some((u) => u.startsWith('turn'))) servers.push(s);
          }
        }
        this.iceServers = servers;
      }
    }
    return mod;
  }

  private isStale(id: string): boolean {
    const until = this.stale.get(id);
    if (until === undefined) return false;
    if (Date.now() < until) return true;
    this.stale.delete(id);
    return false;
  }

  private peerOptions(): Record<string, unknown> {
    const o: Record<string, unknown> = { debug: this.opts.debug ?? 0, config: { iceServers: this.iceServers ?? [] } };
    const b = this.opts.broker;
    if (b) {
      o.host = b.host;
      o.port = b.port;
      o.path = b.path ?? '/';
      o.secure = b.secure ?? b.port === 443;
      if (b.key) o.key = b.key;
    }
    return o;
  }

  /** Register `id` with the broker. Rejects 'room-taken' when the id is in use, 'broker-unreachable' otherwise. */
  private openPeer(PeerClass: PeerCtor, id: string, gen: number, asHost: boolean): Promise<Peer> {
    return new Promise<Peer>((resolve, reject) => {
      let settled = false;
      let peer: Peer;
      try {
        peer = new PeerClass(id, this.peerOptions() as ConstructorParameters<PeerCtor>[1]);
      } catch (e) {
        reject(new NetError('broker-unreachable', e instanceof Error ? e.message : 'Could not start a connection.'));
        return;
      }
      const fail = (err: NetError): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          peer.destroy();
        } catch {
          // already destroyed
        }
        reject(err);
      };
      const timer = setTimeout(() => fail(new NetError('broker-unreachable', 'Timed out contacting the matchmaking server.')), BROKER_TIMEOUT_MS);
      peer.on('open', () => {
        if (settled) {
          this.reconnects = 0;
          return;
        }
        if (gen !== this.gen) {
          fail(new NetError('closed', 'The transport was closed while connecting.'));
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(peer);
      });
      peer.on('error', (err) => {
        const type = String(err.type);
        if (settled) {
          // After a broker outage the id can be gone for good; existing connections carry on without it.
          if (type === 'unavailable-id' && peer === this.peer) this.idLost = true;
          return;
        }
        if (type === 'unavailable-id') fail(new NetError('room-taken'));
        else if (type === 'browser-incompatible') fail(new NetError('closed', 'This browser does not support WebRTC data channels.'));
        else fail(new NetError('broker-unreachable', `Could not reach the matchmaking server (${type}).`));
      });
      peer.on('disconnected', () => this.brokerLost(peer, gen));
      if (asHost) peer.on('connection', (conn) => this.accept(conn, gen));
    });
  }

  /**
   * Is somebody hosting on `other`? Claiming it tells us whether the id is in use; if it is, an SDP answer
   * tells a live host from a dead socket.
   */
  private async probe(PeerClass: PeerCtor, peer: Peer, other: string, gen: number): Promise<ProbeVerdict> {
    try {
      const temp = await this.openPeer(PeerClass, other, gen, false);
      temp.destroy();
      return 'free';
    } catch (e) {
      // Only a refused claim says anything; if the broker hiccupped we cannot verify and carry on.
      if (!(e instanceof NetError) || e.code !== 'room-taken') return 'free';
    }
    if (gen !== this.gen || peer.destroyed || peer.disconnected) return 'free';
    return new Promise<ProbeVerdict>((resolve) => {
      let conn: DataConnection;
      try {
        conn = peer.connect(other, { label: PROBE_LABEL, serialization: 'raw', reliable: true });
      } catch {
        resolve('free');
        return;
      }
      const started = Date.now();
      const finish = (v: ProbeVerdict): void => {
        clearInterval(poll);
        peer.off('error', onError);
        this.closeConn(conn);
        resolve(v);
      };
      const onError = (err: PeerError<string>): void => {
        if (err.type === 'peer-unavailable' && String(err.message).endsWith(`peer ${other}`)) finish('free');
      };
      peer.on('error', onError);
      conn.on('error', () => undefined);
      const poll = setInterval(() => {
        if (gen !== this.gen) finish('free');
        else if (conn.peerConnection?.remoteDescription) finish('live');
        else if (Date.now() - started > ANSWER_TIMEOUT_MS) finish('dead');
      }, 100);
    });
  }

  private brokerLost(peer: Peer, gen: number): void {
    // Open data channels survive a broker outage; only a host needs the broker back, to accept newcomers.
    if (gen !== this.gen || peer !== this.peer || this.role !== 'host' || peer.destroyed || this.idLost) return;
    const delay = Math.min(10000, 1000 * 2 ** this.reconnects);
    this.reconnects++;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (gen !== this.gen || peer.destroyed || !peer.disconnected) return;
      try {
        peer.reconnect();
      } catch {
        this.brokerLost(peer, gen);
      }
    }, delay);
  }

  private makeLink(id: number, conn: DataConnection, gen: number): Link {
    const link: Link = { id, gen, conn, state: null, open: false, announced: false, backlog: [] };
    this.ensureStateChannel(link);
    return link;
  }

  /** Open the unordered, no-retransmit channel on the connection's own RTCPeerConnection (both ends do this). */
  private ensureStateChannel(link: Link): void {
    if (link.state) return;
    const pc = link.conn.peerConnection as RTCPeerConnection | null;
    if (!pc) return;
    try {
      const ch = pc.createDataChannel(STATE_LABEL, { negotiated: true, id: STATE_CHANNEL_ID, ordered: false, maxRetransmits: 0 });
      ch.binaryType = 'arraybuffer';
      ch.onmessage = (e: MessageEvent) => this.receive(link, 'unrel', e.data);
      link.state = ch;
    } catch (err) {
      // Without it, state rides the reliable channel: slower under loss but still correct.
      console.warn('[net] could not open the unreliable channel; falling back to the reliable one', err);
      link.state = null;
    }
  }

  private accept(conn: DataConnection, gen: number): void {
    if (gen !== this.gen) {
      this.closeConn(conn);
      return;
    }
    if (conn.label === PROBE_LABEL) {
      // Another would-be host checking whether we are alive. Answering the offer is the whole reply.
      conn.on('error', () => undefined);
      setTimeout(() => this.closeConn(conn), 8000);
      return;
    }
    if (conn.label !== GAME_LABEL || conn.serialization !== 'raw') {
      this.closeConn(conn);
      return;
    }
    const link = this.makeLink(this.nextConn++, conn, gen);
    this.links.set(link.id, link);
    // A connection that never opens (the other side gave up, or no network path exists) must not linger.
    setTimeout(() => {
      if (!link.open && this.links.get(link.id) === link) {
        this.links.delete(link.id);
        this.closeConn(conn);
      }
    }, OPEN_TIMEOUT_MS);
    conn.on('open', () => {
      if (gen !== this.gen || this.links.get(link.id) !== link) return;
      link.open = true;
      this.ensureStateChannel(link);
      if (this.hosting) this.announce(link);
    });
    conn.on('data', (d) => this.receive(link, 'rel', d));
    conn.on('close', () => this.lost(link));
    conn.on('error', () => undefined);
  }

  private announce(link: Link): void {
    link.announced = true;
    this.onPeerJoin?.(link.id);
    const backlog = link.backlog;
    link.backlog = [];
    for (const [channel, data] of backlog) {
      if (link.gen === this.gen) this.onMessage?.(link.id, channel, data);
    }
  }

  private receive(link: Link, channel: Channel, raw: unknown): void {
    if (link.gen !== this.gen) return;
    let data: Wire;
    if (typeof raw === 'string' || raw instanceof ArrayBuffer) data = raw;
    else if (ArrayBuffer.isView(raw)) data = (raw.buffer as ArrayBuffer).slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    else return;
    if (this.role === 'host') {
      if (this.links.get(link.id) !== link) return;
      if (!link.announced) {
        if (link.backlog.length < 64) link.backlog.push([channel, data]);
        return;
      }
      this.onMessage?.(link.id, channel, data);
    } else if (this.role === 'client' && (this.hostLink === link || this.hostLink === null)) {
      this.onMessage?.(0, channel, data);
    }
  }

  private lost(link: Link): void {
    if (link.gen !== this.gen) return;
    if (this.role === 'host') {
      if (this.links.get(link.id) !== link) return;
      this.links.delete(link.id);
      if (link.announced) this.onPeerLeave?.(link.id);
    } else if (this.role === 'client' && this.hostLink === link) {
      this.hostLink = null;
      this.onPeerLeave?.(0);
    }
  }

  private sendLink(link: Link, channel: Channel, data: Wire): void {
    if (!link.open) return;
    try {
      if (channel === 'unrel') {
        const ch = link.state;
        if (ch && ch.readyState === 'open') {
          if (ch.bufferedAmount > MAX_UNREL_BUFFER) return;
          if (typeof data === 'string') ch.send(data);
          else ch.send(data);
          return;
        }
        const main = link.conn.dataChannel as RTCDataChannel | null;
        if (main && main.bufferedAmount > MAX_UNREL_BUFFER) return;
      }
      link.conn.send(data);
    } catch {
      // The channel is closing; the close event will report it.
    }
  }

  private closeConn(conn: DataConnection): void {
    try {
      conn.close();
    } catch {
      // already closed
    }
  }
}
