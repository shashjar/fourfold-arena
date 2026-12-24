// The simulation's view of the network, on top of a room Session.
//
// Combat events travel as plain session events. Everything the game itself
// sends (chat, mode commands…) uses a tag starting with "g." so the two never
// collide: see `isGameEvent`.

import type { NetEvent, Session } from '../net';
import type { SimNet, SimNetEvent } from '../sim/types';

export class SessionSimNet implements SimNet {
  constructor(private readonly session: Session) {}

  get myId(): number { return this.session.myId; }
  get isHost(): boolean { return this.session.isHost; }

  now(): number { return this.session.now(); }

  send(ev: SimNetEvent, target: 'all' | 'host' | number): void {
    this.session.send(ev as unknown as NetEvent, target);
  }
}

export const isGameEvent = (ev: NetEvent): boolean => ev.t.charCodeAt(0) === 103 && ev.t.charCodeAt(1) === 46; // "g."
