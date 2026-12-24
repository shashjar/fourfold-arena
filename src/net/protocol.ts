// Wire protocol constants and small codecs shared by the session and its tests.
//
// Reliable channel: JSON arrays, first element is the frame kind.
//   client -> host   ['h', proto, app, name, fighter, clientKey]   hello
//                    ['e', target, ev]                             event; target 'h' | 'a' | playerId
//                    ['u', patch]                                  update own name / fighter / team
//                    ['b']                                         leaving
//   host -> client   ['w', welcome]                                roster + room state + game snapshot
//                    ['x', code, text]                             rejected or kicked
//                    ['j', player]  ['l', id, reason]  ['u', id, patch]  ['g', [id, ping, ...]]
//                    ['r', patch, deletedKeys]                     room state delta
//                    ['e', from, target, ev]                       relayed event
//                    ['b']                                         host leaving
//   Frames longer than FRAG_CHARS are split: every part but the last is prefixed '+', the last '.'.
//
// Unreliable channel: binary, first byte is the opcode.
//   OP_BUNDLE  host -> client   repeated { id u8, originMs u32, len u8, bytes }
//   OP_STATE   client -> host   originMs u32, bytes
//   OP_PING    client -> host   seq u16            OP_PONG  host -> client  seq u16, hostMs f64
//   OP_HPING   host -> client   seq u16            OP_HPONG client -> host  seq u16

/** Bumped whenever the wire format changes incompatibly. */
export const PROTOCOL_VERSION = 1;

/** Humans per room, host included. */
export const MAX_HUMANS = 8;
/** Player ids are 0..MAX_PLAYERS-1 (humans and bots together). */
export const MAX_PLAYERS = 32;
/** Largest per-player state blob the game may hand to `setState`. */
export const MAX_STATE_BYTES = 48;
/** State / bundle rate on the unreliable channel. */
export const STATE_HZ = 30;
/** Client events larger than this many characters are rejected. */
export const MAX_EVENT_CHARS = 12 * 1024;
/** Reliable frames are split into parts of at most this many characters. */
export const FRAG_CHARS = 8000;
/** Upper bound for one reassembled frame (welcome snapshots, host events). */
export const MAX_FRAME_CHARS = 4 * 1024 * 1024;
/** Token bucket per client: burst and refill per second. */
export const BUCKET_BURST = 300;
export const BUCKET_RATE = 150;
/** Silence thresholds in milliseconds. */
export const WARN_SILENCE_MS = 2000;
export const DROP_SILENCE_MS = 6000;
/** Keep unreliable datagrams under a typical path MTU so they are never fragmented. */
export const BUNDLE_MAX_BYTES = 1100;

export const OP_BUNDLE = 1;
export const OP_STATE = 2;
export const OP_PING = 3;
export const OP_PONG = 4;
export const OP_HPING = 5;
export const OP_HPONG = 6;

export const MAX_NAME_CHARS = 24;
export const MAX_FIGHTER_CHARS = 32;

/** Trim, strip control characters and clamp a display name. */
export const cleanName = (x: unknown): string => {
  const s = typeof x === 'string' ? x : '';
  // eslint-disable-next-line no-control-regex
  const t = s.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, '').trim().slice(0, MAX_NAME_CHARS);
  return t.length > 0 ? t : 'Player';
};

export const cleanFighter = (x: unknown): string => (typeof x === 'string' ? x.slice(0, MAX_FIGHTER_CHARS) : '');

export const cleanTeam = (x: unknown): number => (typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 255 ? x : 0);

export const isPlainObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * True when every number reachable from `x` is finite. JSON cannot carry NaN, but `1e999` parses to
 * Infinity, and a local sender can hand us anything. Depth is bounded so hostile nesting cannot blow the stack.
 */
export const isFiniteDeep = (x: unknown, depth = 0): boolean => {
  if (typeof x === 'number') return Number.isFinite(x);
  if (x === null || typeof x !== 'object') return true;
  if (depth > 24) return false;
  if (Array.isArray(x)) {
    for (let i = 0; i < x.length; i++) if (!isFiniteDeep(x[i], depth + 1)) return false;
    return true;
  }
  for (const k in x as Record<string, unknown>) {
    if (!isFiniteDeep((x as Record<string, unknown>)[k], depth + 1)) return false;
  }
  return true;
};

/** Token bucket used for per-client event rate limiting. Time is supplied by the caller in milliseconds. */
export class TokenBucket {
  private tokens: number;
  private at: number;

  constructor(
    private readonly burst: number,
    private readonly perSecond: number,
    now: number,
  ) {
    this.tokens = burst;
    this.at = now;
  }

  /** Take one token; false when the bucket is empty. */
  take(now: number): boolean {
    const dt = now - this.at;
    if (dt > 0) {
      this.tokens = Math.min(this.burst, this.tokens + (dt * this.perSecond) / 1000);
      this.at = now;
    }
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

/** Split a reliable frame into wire parts (a single part is returned untouched). */
export const fragment = (frame: string): string[] => {
  if (frame.length <= FRAG_CHARS) return [frame];
  const parts: string[] = [];
  for (let i = 0; i < frame.length; i += FRAG_CHARS) {
    const last = i + FRAG_CHARS >= frame.length;
    parts.push((last ? '.' : '+') + frame.slice(i, i + FRAG_CHARS));
  }
  return parts;
};

/** Reassembles fragmented frames arriving in order on one reliable connection. */
export class Reassembler {
  private parts: string[] = [];
  private size = 0;

  /** Feed one wire string. Returns a complete frame, `null` while a frame is still partial, or `false` on a protocol error. */
  push(data: string): string | null | false {
    const c = data.charCodeAt(0);
    if (c === 43 /* + */ || c === 46 /* . */) {
      this.size += data.length - 1;
      if (this.size > MAX_FRAME_CHARS) {
        this.reset();
        return false;
      }
      this.parts.push(data.slice(1));
      if (c === 43) return null;
      const whole = this.parts.join('');
      this.reset();
      return whole;
    }
    if (this.parts.length > 0) {
      // A whole frame in the middle of a fragmented one cannot happen on an ordered channel.
      this.reset();
      return false;
    }
    return data;
  }

  reset(): void {
    this.parts = [];
    this.size = 0;
  }
}

/** Random lowercase id (not cryptographic), used for client keys and transport ids. */
export const randomToken = (len = 12): string => {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  const cryptoObj = (globalThis as { crypto?: Crypto }).crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const buf = new Uint8Array(len);
    cryptoObj.getRandomValues(buf);
    for (let i = 0; i < len; i++) s += chars[buf[i] % chars.length];
    return s;
  }
  for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
};
