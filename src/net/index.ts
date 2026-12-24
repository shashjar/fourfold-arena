// Networking layer: transports, session, roster, clock sync, state replication, event routing, room links,
// quick play, and recovery when the host leaves. Game-agnostic: payloads are never interpreted.
//
// Typical use:
//
//   const session = await Session.hostOrJoin(roomFromUrl() ?? makeRoomCode(), { name, fighter });
//   session.on('event', ({ ev, from }) => { ... });
//   session.on('state', ({ playerId, time, bytes }) => buffers.get(playerId).push(time, decode(bytes)));
//   // every frame:
//   session.setState(session.myId, encode(me));
//   session.tick(dt);
//   const t = session.now();   // shared clock, seconds

export { NetError, isNetErrorCode, toNetError, type NetErrorCode } from './errors';
export type { Channel, EventTarget, NetEvent, PlayerInfo, Transport, TransportKind, Wire } from './types';
export { createTransport, netParams, type NetParams } from './transport';
export { LoopbackHub, LoopbackTransport, type LoopbackOptions, type LoopbackPeerOptions } from './loopback';
export { BroadcastTransport, type BroadcastOptions } from './broadcast';
export { PeerTransport, DEFAULT_STUN_URLS, type BrokerConfig, type PeerTransportOptions } from './peer';
export {
  Session,
  getClientKey,
  type LeaveReason,
  type Me,
  type PlayerPatch,
  type SessionEvents,
  type SessionOptions,
  type SessionStatus,
} from './session';
export { SnapshotBuffer, type SampleMode, type SnapshotBufferOptions } from './snapshot';
export { ClockSync, PlaybackClock, type PlaybackClockOptions } from './clock';
export { startBackgroundTicker } from './ticker';
export { PUBLIC_ROOMS, makeRoomCode, parseRoomCode, quickPlay, roomFromUrl, urlForRoom, type QuickPlayOptions } from './rooms';
export { MAX_HUMANS, MAX_PLAYERS, MAX_STATE_BYTES, PROTOCOL_VERSION, STATE_HZ } from './protocol';
