// Shared context handed to every widget, plus the small lookups they all need
// (key caps, slot → action, status presentation).

import type { Action, Input } from '../core/input';
import type { SettingsStore } from '../core/settings';
import { STATUS_NAMES, type FighterDef, type Slot, type Status } from '../sim/types';
import type { HudBuffId } from './api';
import { h } from './dom';
import { ELEMENT_COLOR } from './emblem';

export interface UiCtx {
  settings: SettingsStore;
  input: Input;
  /** Fighter definitions by id (everything passed to setFighters, hidden ones included). */
  fighters: Map<string, FighterDef>;
  /** Pixels per --u. */
  u: number;
  width: number;
  height: number;
  reduced: boolean;
}

/** Which input action triggers each ability slot. */
export const SLOT_ACTION: Record<Slot, Action> = {
  strike: 'primary',
  heavy: 'primary',
  guard: 'guard',
  signature: 'secondary',
  tech1: 'ability1',
  tech2: 'ability2',
  mobility: 'mobility',
  ultimate: 'ultimate',
};

export const SLOT_LABEL: Record<Slot, string> = {
  strike: 'Strike',
  heavy: 'Heavy',
  guard: 'Guard',
  signature: 'Signature',
  tech1: 'Technique',
  tech2: 'Technique',
  mobility: 'Mobility',
  ultimate: 'Ultimate',
};

const MOUSE_SVG: Record<string, string> = {
  LMB: '<path d="M6.6 1.3A5.3 5.3 0 0 0 1.3 6.6v1h5.3z" fill="currentColor"/>',
  RMB: '<path d="M7.4 1.3a5.3 5.3 0 0 1 5.3 5.3v1H7.4z" fill="currentColor"/>',
  MMB: '<rect x="5.5" y="2.6" width="3" height="5" rx="1.5" fill="currentColor"/>',
};

/**
 * A key cap for a binding label ("Q", "Shift", "LMB"). Mouse buttons are drawn
 * as a small mouse with the button filled in.
 */
export function keyCap(label: string): HTMLElement {
  const mouse = MOUSE_SVG[label];
  if (mouse) {
    const el = h('span', 'ff-key ff-key--mouse');
    el.innerHTML =
      `<svg viewBox="0 0 14 18" aria-hidden="true"><rect x="1.3" y="1.3" width="11.4" height="15.4" rx="5.7" fill="none" stroke="currentColor" stroke-width="1.5"/>` +
      (label === 'MMB' ? '' : '<path d="M7 1.3v6.3M1.3 7.6h11.4" stroke="currentColor" stroke-width="1.2" fill="none"/>') +
      mouse + `</svg>`;
    el.setAttribute('aria-label', label === 'LMB' ? 'Left mouse button' : label === 'RMB' ? 'Right mouse button' : 'Middle mouse button');
    el.dataset.label = label;
    return el;
  }
  const el = h('span', 'ff-key', label);
  el.dataset.label = label;
  return el;
}

/** Current key label of an ability slot. */
export const slotKey = (ctx: UiCtx, slot: Slot): string => ctx.input.label(SLOT_ACTION[slot]);

// ---- statuses ---------------------------------------------------------------

export interface StatusMeta { key: string; name: string; color: string; good: boolean }

const STATUS_META: Record<string, { color: string; good?: boolean; name?: string }> = {
  Burning: { color: ELEMENT_COLOR.fire },
  Soaked: { color: ELEMENT_COLOR.water },
  Chilled: { color: ELEMENT_COLOR.ice },
  Frozen: { color: ELEMENT_COLOR.ice },
  Rooted: { color: '#d08a4a' },
  Shocked: { color: ELEMENT_COLOR.lightning },
  Blinded: { color: '#d9d2bd' },
  Slowed: { color: '#ec8a6a' },
  Hushed: { color: '#c9a7ff' },
  Launched: { color: ELEMENT_COLOR.air },
  Hasted: { color: '#63c7ae', good: true },
  Fortified: { color: '#63c7ae', good: true },
  Invulnerable: { color: '#f3d49a', good: true },
  Empowered: { color: '#f3d49a', good: true },
  secondWind: { color: '#63c7ae', good: true, name: 'Second Wind' },
  sprout: { color: '#8fd67f', good: true, name: 'Sprout shield' },
  bounty: { color: '#f3d49a', good: true, name: 'Leader · worth 2' },
  colossus: { color: '#f3d49a', good: true, name: 'Colossus' },
};

export function statusMeta(id: Status | HudBuffId): StatusMeta {
  const key = typeof id === 'number' ? (STATUS_NAMES[id] ?? 'Unknown') : id;
  const m = STATUS_META[key];
  return { key, name: m?.name ?? key, color: m?.color ?? '#ec5f47', good: m?.good === true };
}
