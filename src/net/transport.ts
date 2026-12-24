// Transport factory and the URL parameters that configure it.
//
//   ?net=peerjs | bc | loopback     backend (default peerjs; `bc` = BroadcastChannel between tabs of one browser)
//   ?ice=none | stun | default | <list>
//                                   ICE servers for the PeerJS backend. `none` uses no servers at all (host
//                                   candidates only, for tests on one machine), `stun` drops the TURN relays,
//                                   and a list looks like `stun:host:port,turn:host:port|user|password`.
//   ?broker=host[:port][/path]      signalling server for the PeerJS backend (prefix with ws:// or wss:// to
//                                   force plain or secure; otherwise port 443 means secure)
//   ?lag=MS ?jitter=MS ?loss=PCT    artificial conditions for the BroadcastChannel backend

import { BroadcastTransport } from './broadcast';
import { sharedLoopbackHub } from './loopback';
import { PeerTransport, type BrokerConfig } from './peer';
import type { Transport, TransportKind } from './types';

export interface NetParams {
  kind: TransportKind;
  /** `null` means "use the built-in defaults". */
  iceServers: RTCIceServer[] | null;
  /** Drop TURN relays from the default list. */
  stunOnly: boolean;
  broker: BrokerConfig | null;
  lag: number;
  jitter: number;
  loss: number;
  /** PeerJS log level 0–3 (`?netdebug=3`). */
  debug: number;
}

const num = (v: string | null, min: number, max: number): number => {
  const n = v === null ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : 0;
};

const parseIce = (v: string | null): { servers: RTCIceServer[] | null; stunOnly: boolean } => {
  if (v === null || v === '' || v === 'default') return { servers: null, stunOnly: false };
  if (v === 'none') return { servers: [], stunOnly: false };
  if (v === 'stun') return { servers: null, stunOnly: true };
  const servers: RTCIceServer[] = [];
  for (const part of v.split(',')) {
    const [url, username, credential] = part.trim().split('|');
    if (!/^(stun|stuns|turn|turns):/.test(url)) continue;
    servers.push(username !== undefined ? { urls: url, username, credential: credential ?? '' } : { urls: url });
  }
  return { servers, stunOnly: false };
};

const parseBroker = (v: string | null): BrokerConfig | null => {
  if (!v) return null;
  const m = /^(?:(wss?|https?):\/\/)?([^/:]+)(?::(\d+))?(\/.*)?$/.exec(v.trim());
  if (!m) return null;
  const scheme = m[1];
  const port = m[3] ? Number(m[3]) : scheme === 'ws' || scheme === 'http' ? 80 : 443;
  const secure = scheme ? scheme === 'wss' || scheme === 'https' : port === 443;
  return { host: m[2], port, path: m[4] ?? '/', secure };
};

/** Read the networking parameters from a query string (defaults to the page's own). */
export const netParams = (search?: string): NetParams => {
  const src = search ?? (typeof location !== 'undefined' ? location.search : '');
  const q = new URLSearchParams(src);
  const net = (q.get('net') ?? '').toLowerCase();
  const kind: TransportKind = net === 'bc' || net === 'broadcast' ? 'broadcast' : net === 'loopback' || net === 'lo' ? 'loopback' : 'peerjs';
  const ice = parseIce(q.get('ice'));
  return {
    kind,
    iceServers: ice.servers,
    stunOnly: ice.stunOnly,
    broker: parseBroker(q.get('broker')),
    lag: num(q.get('lag'), 0, 5000),
    jitter: num(q.get('jitter'), 0, 2000),
    loss: num(q.get('loss'), 0, 100) / 100,
    debug: num(q.get('netdebug'), 0, 3),
  };
};

/**
 * Create a transport. With no argument the backend comes from the page URL (`?net=bc` selects
 * BroadcastChannel, otherwise PeerJS). `'loopback'` attaches to a shared in-page hub that runs in real time;
 * tests should create their own `LoopbackHub` instead.
 */
export const createTransport = (kind?: TransportKind): Transport => {
  const p = netParams();
  switch (kind ?? p.kind) {
    case 'broadcast':
      return new BroadcastTransport({ lag: p.lag, jitter: p.jitter, loss: p.loss });
    case 'loopback':
      return sharedLoopbackHub().transport();
    default:
      return new PeerTransport({
        iceServers: p.iceServers ?? undefined,
        stunOnly: p.stunOnly,
        broker: p.broker ?? undefined,
        debug: p.debug,
      });
  }
};
