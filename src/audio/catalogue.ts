// The sound catalogue: every authored recipe, plus lookup with fallbacks.

import { strikeBell, type BellSize } from './bells';
import { registry, shot, type Recipe } from './registry';
import { resolveId } from './resolve';
import { noteToFreq } from './scale';
import { tone } from './synth';

import './recipes/elements';
import './recipes/body';
import './recipes/combat';
import './recipes/ui';
import './recipes/world';
import './recipes/amb';

/** Bells are also reachable as plain ids (struck at a default note), e.g. for fallbacks and the demo board. */
const BELL_DEFAULT_NOTE: Record<BellSize, number> = { chime: 74, shrine: 57, great: 38 };
export const BELL_META: Record<BellSize, { rev: number; reach: number; prio: number }> = {
  chime: { rev: 0.3, reach: 8, prio: 1 },
  shrine: { rev: 0.4, reach: 22, prio: 2 },
  great: { rev: 0.45, reach: 70, prio: 3 },
};
(['chime', 'shrine', 'great'] as const).forEach((size) => {
  shot(`bell.${size}`, (v) => strikeBell(v, noteToFreq(BELL_DEFAULT_NOTE[size]), size), { ...BELL_META[size], pv: 0 });
});
shot('bell.cracked', (v) => strikeBell(v, noteToFreq(BELL_DEFAULT_NOTE.shrine), 'shrine', true), { ...BELL_META.shrine, pv: 0 });

/** A -30 dBFS 1 kHz sine, used by the demo to check that the bus chain is unity-gain. Hidden. */
shot('_test.sine', (v) => {
  tone(v, { f: 1000, g: 0.0316, pts: [0, 0, 0.02, 1, 0.98, 1, 1.0, 0] });
}, { pv: 0, rev: 0, hidden: true, bus: 'ui' });

const REG = registry();
const resolved = new Map<string, Recipe | null>();
const warned = new Set<string>();

/** All authored ids, in authoring order (elements, body, combat, UI, world, ambient one-shots, bells). */
export const listIds = (): string[] => [...REG.values()].filter((r) => !r.hidden).map((r) => r.id);

export const hasId = (id: string): boolean => REG.has(id);

/** Recipe for an id, following fallbacks. Warns once per unknown id. */
export function getRecipe(id: string): Recipe | null {
  const direct = REG.get(id);
  if (direct) return direct;
  let r = resolved.get(id);
  if (r === undefined) {
    const to = resolveId(id, hasId);
    r = to ? REG.get(to) ?? null : null;
    resolved.set(id, r);
    if (!warned.has(id)) {
      warned.add(id);
      console.warn(`[audio] unknown sound id "${id}"${r ? ` — using "${r.id}"` : ' — nothing to play'}`);
    }
  }
  return r;
}
