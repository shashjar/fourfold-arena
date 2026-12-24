// Room codes, share links and quick play.

import { NetError, toNetError } from './errors';
import { Session, type Me, type SessionOptions } from './session';
import { createTransport } from './transport';
import type { Transport } from './types';

/** Letters and digits that cannot be mistaken for one another when read aloud or typed (no 0/O, 1/I/L). */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;

/** A fresh private room code: 5 characters from an unambiguous alphabet. */
export const makeRoomCode = (): string => {
  let code = '';
  const cryptoObj = (globalThis as { crypto?: Crypto }).crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const buf = new Uint8Array(CODE_LENGTH * 2);
    cryptoObj.getRandomValues(buf);
    // Rejection sampling keeps every character equally likely.
    const limit = 256 - (256 % CODE_ALPHABET.length);
    for (let i = 0; i < buf.length && code.length < CODE_LENGTH; i++) {
      if (buf[i] < limit) code += CODE_ALPHABET[buf[i] % CODE_ALPHABET.length];
    }
  }
  while (code.length < CODE_LENGTH) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return code;
};

/** Normalise what a person typed or pasted into a room code, or null if it cannot be one. */
export const parseRoomCode = (text: string | null | undefined): string | null => {
  if (!text) return null;
  const code = text
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return code.length >= 3 && code.length <= 12 ? code : null;
};

/** The room code in the page URL (`?room=CODE`), or null. */
export const roomFromUrl = (): string | null => {
  if (typeof location === 'undefined') return null;
  return parseRoomCode(new URLSearchParams(location.search).get('room'));
};

/** A link that opens this page in room `code`. Other query parameters (such as `?net=`) are kept; the hash is dropped. */
export const urlForRoom = (code: string): string => {
  const room = parseRoomCode(code) ?? code;
  if (typeof location === 'undefined') return `?room=${encodeURIComponent(room)}`;
  const url = new URL(location.href);
  url.hash = '';
  url.searchParams.delete('name');
  url.searchParams.delete('quick');
  url.searchParams.set('room', room);
  return url.toString();
};

/**
 * Six well-known rooms for quick play. They contain digits that `makeRoomCode` never produces, so a private
 * room can never collide with one.
 */
export const PUBLIC_ROOMS: string[] = ['OPEN01', 'OPEN02', 'OPEN03', 'OPEN04', 'OPEN05', 'OPEN06'];

export interface QuickPlayOptions extends SessionOptions {
  /** Supply transports (tests use a loopback hub); defaults to `createTransport()`. */
  transport?: () => Transport;
  /** Rooms to try, in order (default `PUBLIC_ROOMS`). */
  rooms?: readonly string[];
}

/**
 * Join the first public room that has a host and a free seat; if a room has no host, claim it.
 *
 * Rooms are tried in order with the claim-first path, so one broker round trip per room decides between
 * "free, now hosting" and "taken, joining". A room that is full, runs another version, or holds its id
 * without answering the handshake within three seconds is skipped. Because rooms fill from the front,
 * players arriving one after another land in the same room.
 */
export const quickPlay = async (me: Me, opts: QuickPlayOptions = {}): Promise<Session> => {
  const { transport, rooms, ...sessionOpts } = opts;
  let last: NetError = new NetError('room-full', 'Every public room is full.');
  for (const room of rooms ?? PUBLIC_ROOMS) {
    try {
      return await Session.hostOrJoin(room, me, transport ? transport() : createTransport(), {
        ...sessionOpts,
        handshakeTimeoutMs: sessionOpts.handshakeTimeoutMs ?? 3000,
      });
    } catch (e) {
      last = toNetError(e);
      // Without the matchmaking server no room will work; say so instead of trying five more.
      if (last.code === 'broker-unreachable') throw last;
    }
  }
  throw last;
};
