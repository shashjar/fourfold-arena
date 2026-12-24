// Loudness plan for the catalogue.
//
// `targetLoudness(id)` says how loud each sound is meant to be (K-weighted
// loudness of its loudest 200 ms, dB, at volume 1 and no distance). The demo
// page measures every recipe offline and the trims in `trims.ts` are the gains
// that bring each recipe to its target, so that levels are consistent inside a
// group and the hierarchy between groups is deliberate:
//
//   footsteps < UI < movement < light casts < impacts < heavy < explosions < ults

import { TRIMS } from './trims';

const EVENT_TARGET: Record<string, number> = {
  'cast.light': -21, 'cast.heavy': -17, charge: -25, travel: -26,
  'impact.light': -19, 'impact.heavy': -15, explode: -12,
  'construct.rise': -18, 'construct.break': -16, zone: -26, ult: -10,
};

const TARGET: Record<string, number> = {
  jump: -27, 'land.soft': -25, 'land.hard': -20, dash: -22, slide: -27, glide: -27, swim: -25,
  'splash.small': -23, 'splash.big': -17, 'hurt.light': -19, 'hurt.heavy': -15, death: -14, respawn: -18, 'breath.empty': -26,
  'guard.up': -22, 'guard.block': -16, 'guard.break': -13, 'turn.success': -15, 'turn.whiff': -23,
  'hit.tick': -21, 'hit.heavy': -17, 'hit.kill': -14, 'ult.ready': -17, 'ult.cast': -12,
  'ui.hover': -34, 'ui.click': -26, 'ui.back': -26, 'ui.join': -22, 'ui.leave': -22, 'ui.countdown': -22,
  'ui.start': -18, 'ui.ping': -22, 'ui.award': -19, 'ui.error': -24, 'ui.unlock': -20, 'ui.chat': -27,
  gong: -12, 'vent.flare': -14, updraft: -25, waterfall: -20, lava: -22, 'thunder.near': -10, 'thunder.far': -20,
  geyser: -14, 'tile.crumble': -17, 'boulder.roll': -20, 'pipe.sing': -26, 'bird.flush': -22, 'shrine.wake': -16, 'lake.drain': -13,
  'bell.chime': -20, 'bell.shrine': -16, 'bell.great': -12, 'bell.cracked': -17,
  '_test.sine': -33,
};

/** Intended loudness of a sound in dB (see the header). */
export function targetLoudness(id: string): number {
  const t = TARGET[id];
  if (t !== undefined) return t;
  const dot = id.indexOf('.');
  const group = dot < 0 ? id : id.slice(0, dot);
  const event = dot < 0 ? '' : id.slice(dot + 1);
  if (EVENT_TARGET[event] !== undefined) return EVENT_TARGET[event];
  if (group === 'foot') return -31;
  if (group === 'status') return -22;
  if (group === 'amb') return -30;
  return -22;
}

/** Gain applied to a recipe so it meets its target. */
export const trimFor = (id: string): number => TRIMS[id] ?? 1;
