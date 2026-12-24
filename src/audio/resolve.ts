// Fallback resolution for sound ids. Pure logic, no Web Audio.
//
// Ids look like `<group>.<event>[.<variant>]`. Gameplay code can ask for an id
// that was never authored (a new element alias, a new variant); rather than
// going silent we find the closest authored sound.

export const ELEMENTS = ['fire', 'water', 'ice', 'earth', 'air', 'lightning', 'steam', 'neutral'] as const;
export type ElementId = (typeof ELEMENTS)[number];

/** Other words gameplay might use for an element. */
const ELEMENT_ALIAS: Record<string, ElementId> = {
  flame: 'fire', lava: 'fire', magma: 'fire', ember: 'fire', burn: 'fire', plasma: 'fire',
  wave: 'water', tide: 'water', rain: 'water', aqua: 'water',
  frost: 'ice', snow: 'ice', cold: 'ice', freeze: 'ice',
  stone: 'earth', rock: 'earth', sand: 'earth', mud: 'earth', metal: 'earth', bronze: 'earth', wood: 'earth',
  wind: 'air', gale: 'air', sky: 'air', storm: 'air',
  shock: 'lightning', electric: 'lightning', thunder: 'lightning', bolt: 'lightning', spark: 'lightning',
  mist: 'steam', vapor: 'steam', vapour: 'steam', fog: 'steam', smoke: 'steam',
  none: 'neutral', physical: 'neutral', force: 'neutral', plain: 'neutral', chi: 'neutral',
};

/** Other words for an element event, mapped to the authored event path. */
const EVENT_ALIAS: Record<string, string> = {
  cast: 'cast.light', fire: 'cast.light', shoot: 'cast.light', throw: 'cast.light', launch: 'cast.light', attack: 'cast.light', swing: 'cast.light',
  windup: 'charge', hold: 'charge', channel: 'charge',
  fly: 'travel', projectile: 'travel', flight: 'travel', trail: 'travel',
  impact: 'impact.light', hit: 'impact.light', strike: 'impact.light',
  boom: 'explode', burst: 'explode', detonate: 'explode', blast: 'explode', explosion: 'explode',
  construct: 'construct.rise', spawn: 'construct.rise', summon: 'construct.rise', raise: 'construct.rise', rise: 'construct.rise', wall: 'construct.rise', build: 'construct.rise',
  break: 'construct.break', shatter: 'construct.break', destroy: 'construct.break', collapse: 'construct.break',
  field: 'zone', aura: 'zone', area: 'zone', pool: 'zone', loop: 'zone',
  ultimate: 'ult', super: 'ult',
};

/** Where an unknown member of a non-element group lands. */
const GROUP_DEFAULT: Record<string, string> = {
  foot: 'foot.dirt', step: 'foot.dirt', land: 'land.soft', splash: 'splash.small', hurt: 'hurt.light',
  guard: 'guard.block', turn: 'turn.whiff', hit: 'hit.tick', ult: 'ult.cast', status: 'status.burn',
  ui: 'ui.click', thunder: 'thunder.far', bell: 'bell.chime', amb: 'amb.leaf', bird: 'bird.flush',
  vent: 'vent.flare', tile: 'tile.crumble', boulder: 'boulder.roll', pipe: 'pipe.sing', shrine: 'shrine.wake', lake: 'lake.drain',
  breath: 'breath.empty',
};

const LAST_RESORT = 'neutral.impact.light';

/**
 * Find the authored id to use for `id`. Returns `id` itself when it exists,
 * otherwise the closest fallback; never null as long as the catalogue holds
 * the neutral element.
 */
export function resolveId(id: string, has: (id: string) => boolean): string | null {
  if (has(id)) return id;
  const parts = id.toLowerCase().split('.').filter((p) => p.length > 0);
  if (parts.length === 0) return has(LAST_RESORT) ? LAST_RESORT : null;
  const lower = parts.join('.');
  if (has(lower)) return lower;

  const group = parts[0];
  const element: ElementId | undefined = (ELEMENTS as readonly string[]).includes(group) ? (group as ElementId) : ELEMENT_ALIAS[group];

  if (element) {
    const rest = parts.slice(1);
    const tryPath = (el: string, path: string): string | null => {
      if (has(`${el}.${path}`)) return `${el}.${path}`;
      for (const variant of ['light', 'heavy', 'rise']) if (has(`${el}.${path}.${variant}`)) return `${el}.${path}.${variant}`;
      return null;
    };
    // Longest authored prefix first: `fire.cast.medium` → `fire.cast` → `fire.cast.light`.
    for (let n = rest.length; n >= 1; n--) {
      const path = rest.slice(0, n).join('.');
      const hit = tryPath(element, path);
      if (hit) return hit;
    }
    if (rest.length > 0) {
      const alias = EVENT_ALIAS[rest[0]];
      if (alias) {
        // Keep a recognised variant: `stone.hit.heavy` → `earth.impact.heavy`.
        const variant = rest[1];
        const base = alias.split('.')[0];
        if (variant && has(`${element}.${base}.${variant}`)) return `${element}.${base}.${variant}`;
        if (has(`${element}.${alias}`)) return `${element}.${alias}`;
      }
    }
    if (has(`${element}.cast.light`)) return `${element}.cast.light`;
  }

  // Unknown group, but the event is an element event: play it with the neutral voice.
  if (!element && parts.length >= 2) {
    const rest = parts.slice(1);
    for (let n = rest.length; n >= 1; n--) {
      const path = rest.slice(0, n).join('.');
      if (has(`neutral.${path}`)) return `neutral.${path}`;
    }
    const alias = EVENT_ALIAS[rest[0]];
    if (alias && !GROUP_DEFAULT[group] && has(`neutral.${alias}`)) return `neutral.${alias}`;
  }

  // A known non-element group: drop trailing segments, then the group's default.
  for (let n = parts.length - 1; n >= 1; n--) {
    const prefix = parts.slice(0, n).join('.');
    if (has(prefix)) return prefix;
  }
  const def = GROUP_DEFAULT[group];
  if (def && has(def)) return def;
  if (!element) {
    const alias = EVENT_ALIAS[group];
    if (alias && has(`neutral.${alias}`)) return `neutral.${alias}`;
  }
  return has(LAST_RESORT) ? LAST_RESORT : null;
}
