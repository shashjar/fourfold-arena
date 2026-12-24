// The recipe registry. Recipe modules call `shot` / `loop` at import time;
// `catalogue.ts` imports them all and exposes lookup with fallbacks.

import type { V } from './synth';

export interface Recipe {
  id: string;
  /** Sustained sound (started with `loop()`) rather than a one-shot. */
  loop: boolean;
  build(v: V): void;
  /** `world` sounds are muffled and reverberated with the scene; `ui` sounds are not. */
  bus: 'world' | 'ui';
  /** Reverb send 0–1. */
  rev: number;
  /** Panner reference distance in metres: how far the sound carries. */
  reach: number;
  /** Random pitch variation per play, ± semitones. */
  pv: number;
  /** Voice-stealing priority multiplier. */
  prio: number;
  /** Hidden from `listIds()` (test tones). */
  hidden: boolean;
}

export type Meta = Partial<Pick<Recipe, 'bus' | 'rev' | 'reach' | 'pv' | 'prio' | 'hidden'>>;

const REG = new Map<string, Recipe>();

/** Defaults by id pattern, so recipes only state what is unusual about them. */
function defaults(id: string, isLoop: boolean): Omit<Recipe, 'id' | 'loop' | 'build'> {
  const group = id.slice(0, id.indexOf('.') < 0 ? id.length : id.indexOf('.'));
  const d = { bus: 'world' as 'world' | 'ui', rev: 0.14, reach: 6, pv: 0.8, prio: 1, hidden: false };
  if (group === 'ui') return { ...d, bus: 'ui', rev: 0.03, reach: 4, pv: 0, prio: 1.5 };
  if (group === 'foot') return { ...d, rev: 0.06, reach: 3, pv: 1.6, prio: 0.5 };
  if (group === 'amb') return { ...d, rev: 0.3, reach: 10, pv: 1.5, prio: 0.3 };
  if (group === 'hit' || group === 'turn' || group === 'guard' || group === 'ult' || group === 'status') {
    return { ...d, rev: 0.1, reach: 7, pv: 0, prio: 1.4 };
  }
  if (id.endsWith('.ult')) return { ...d, rev: 0.34, reach: 26, pv: 0.4, prio: 3 };
  if (id.endsWith('.explode')) return { ...d, rev: 0.3, reach: 16, pv: 0.9, prio: 2 };
  if (id.endsWith('.heavy')) return { ...d, rev: 0.2, reach: 10, pv: 0.8, prio: 1.4 };
  if (id.includes('.construct.')) return { ...d, rev: 0.2, reach: 10, pv: 0.7, prio: 1.2 };
  if (isLoop) return { ...d, rev: 0.1, reach: 6, pv: 0.3, prio: 1 };
  return d;
}

function add(id: string, isLoop: boolean, build: (v: V) => void, meta?: Meta): void {
  REG.set(id, { id, loop: isLoop, build, ...defaults(id, isLoop), ...meta });
}

/** Register a one-shot recipe. */
export const shot = (id: string, build: (v: V) => void, meta?: Meta): void => add(id, false, build, meta);
/** Register a loop recipe. */
export const loop = (id: string, build: (v: V) => void, meta?: Meta): void => add(id, true, build, meta);

export const registry = (): ReadonlyMap<string, Recipe> => REG;
