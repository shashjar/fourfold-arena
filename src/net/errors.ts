// Typed errors for the networking layer.

/** Every way a session or transport can fail, as a stable machine-readable code. */
export type NetErrorCode =
  | 'room-taken' // host(): somebody already hosts this room
  | 'no-host' // join(): nobody answers for this room
  | 'room-full' // the room already has its eight humans
  | 'timeout' // the other side was found but did not finish connecting / shaking hands in time
  | 'broker-unreachable' // the signalling server could not be reached
  | 'version-mismatch' // host and client run incompatible builds
  | 'kicked' // the host removed this player
  | 'closed'; // the session or transport was closed (locally, or by an unsupported environment)

const DEFAULT_TEXT: Record<NetErrorCode, string> = {
  'room-taken': 'This room already has a host.',
  'no-host': 'Nobody is hosting this room.',
  'room-full': 'This room is full.',
  timeout: 'The connection attempt timed out.',
  'broker-unreachable': 'Could not reach the matchmaking server.',
  'version-mismatch': 'The host is running a different version of the game.',
  kicked: 'You were removed from the room by the host.',
  closed: 'The connection was closed.',
};

const CODES = new Set<string>(Object.keys(DEFAULT_TEXT));

/** Error thrown (or used as a rejection reason) by everything in `src/net`. */
export class NetError extends Error {
  readonly code: NetErrorCode;

  constructor(code: NetErrorCode, message?: string) {
    super(message && message.length > 0 ? message : DEFAULT_TEXT[code]);
    this.name = 'NetError';
    this.code = code;
  }
}

/** True when `x` is one of the `NetErrorCode` strings. */
export const isNetErrorCode = (x: unknown): x is NetErrorCode => typeof x === 'string' && CODES.has(x);

/** Coerce anything thrown into a `NetError` (unknown failures become `fallback`). */
export const toNetError = (e: unknown, fallback: NetErrorCode = 'closed'): NetError => {
  if (e instanceof NetError) return e;
  const text = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  return new NetError(fallback, text);
};
