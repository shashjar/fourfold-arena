// The narrow slices of the match and of a fighter that exploration reads.
// `Match` and `SimFighter` satisfy these as they are; the demo page and the
// tests supply small stand-ins.

import type { Emitter } from '../../core/events';
import type { Vec3 } from '../../core/math';
import type { SimEvents } from '../../sim/types';

/** The player's own fighter, as far as exploration cares. */
export interface ExploreFighter {
  readonly id: number;
  readonly alive: boolean;
  /** Sim time of the last damage taken. */
  readonly lastHurtAt: number;
  /** 0–100. */
  readonly breath: number;
  /** 0–100. */
  readonly ult: number;
  readonly body: {
    /** Feet. */
    readonly pos: Vec3;
    readonly vel: Vec3;
    /** 0 faces −Z, positive turns left. */
    readonly yaw: number;
    readonly pitch: number;
    readonly grounded: boolean;
  };
}

export interface ExploreSignal {
  from: number;
  name: string;
  data: Record<string, unknown>;
}

/** The room, as far as exploration cares. */
export interface ExploreMatch {
  readonly isHost: boolean;
  readonly myId: number;
  /** Session time, seconds. */
  readonly now: number;
  readonly session: { readonly hostId: number };
  /** `day0`: session time at which the island's day began. */
  readonly env: { readonly day0: number };
  signal(name: string, data: Record<string, unknown>): void;
  readonly events: { on(type: 'signal', fn: (s: ExploreSignal) => void): () => void };
  readonly sim: {
    readonly time: number;
    readonly events: Pick<Emitter<SimEvents>, 'on'>;
  };
}
