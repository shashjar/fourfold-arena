// The named places of the island and its waystones, with what the Songbook
// says about each. Pure data.

import { REGION_NAMES, type Poi, type WorldData } from '../../world/api';

export interface Place {
  /** 'rest', 'bellows', 'half-cast-quarry'… the name progress is saved under. */
  slug: string;
  id: string;
  name: string;
  x: number; y: number; z: number;
  r: number;
  region: string;
  /** One sentence in the island's voice. */
  note: string;
}

export interface Waystone {
  /** 0-based. */
  index: number;
  id: string;
  x: number; y: number; z: number;
  text: string;
  /** The named place it stands in, or its region. */
  place: string;
}

/** One sentence per place. */
export const PLACE_NOTE: Record<string, string> = {
  'rest': 'A needle of stone in the middle of the Bowl, and on it the one bell nobody is meant to ring.',
  'reedcrown': 'The highest ground on Quire. The reeds up here were whistling long before anyone cast a bell.',
  'bellows': 'A gorge that breathes out three times a minute. The Tuners stood pipes in its mouth to hear what it said.',
  'kiln-chorus': 'Five vents that have kept time for longer than the island has had anyone to count them.',
  'glasswalk': 'Black glass laid across the rift while it was still soft. It rings underfoot if you run.',
  'crucible': 'Where the bell of the fire was poured, and where the floor has never quite cooled since.',
  'scale-terraces': 'Pools cut like the steps of a scale, each tuned a little lower than the one above.',
  'sighing-fen': 'Low ground that lets its breath out at dusk. Walk the stones, not the green.',
  'tines': 'Two prongs of rock off the south shore that hum to each other when the swell is right.',
  'drumhead-mesa': 'A flat top stretched tight over hollow rock. Stamp once and count how long it takes to stop.',
  'knuckles': 'A canyon of stone arches, like a fist the island never quite managed to close.',
  'half-cast-quarry': 'Five bells were poured here and none was finished. Something made the founders put down their tools.',
  'hush-grove': 'Pale trees around a bell with no clapper. Even the wind lowers its voice here.',
  'lowing-cove': 'The sea comes into this bay with a sound like cattle. The fishers say it is only the caves.',
  'coda-point': 'The last light on the north-east shore, where the island finishes its sentence.',
  'clapper-rock': 'A great tongue of rock, set as if it could swing were the island ever struck hard enough.',
  'descant-ridge': 'The high path above the tune of everything else. The watch up here hears every bell at once.',
  'fretstones': 'Seven standing stones across the String, each a little shorter than the last and a note higher.',
  'treble-stair': 'A climb that rises the way a voice does, with a small bell at the top for those who make it.',
  'tremolo-falls': 'Water that cannot fall straight. It shivers the whole way down, and the rock shivers with it.',
  'tuning-green': 'Where every Caller first sets foot, and where the island is put back in tune by hitting things.',
};
const PLACE_NOTE_UNKNOWN = 'A place the Tuners named and did not explain.';

const slugOf = (id: string): string => id.replace(/^place:/, '').replace(/~\d+$/, '');
const regionName = (region: number): string => REGION_NAMES[region] ?? 'The Isle of Quire';

/** The island's named landmarks, in the order the world lists them. */
export function buildPlaces(world: Pick<WorldData, 'pois'>): Place[] {
  const out: Place[] = [];
  for (const p of world.pois) {
    if (p.kind !== 'landmark') continue;
    const slug = slugOf(p.id);
    if (out.some((o) => o.slug === slug)) continue;
    out.push({ slug, id: p.id, name: p.name, x: p.x, y: p.y, z: p.z, r: p.r, region: regionName(p.region), note: PLACE_NOTE[slug] ?? PLACE_NOTE_UNKNOWN });
  }
  return out;
}

/** The place a point is in: the smallest named place whose circle holds it, or -1. */
export function placeAt(places: readonly Place[], x: number, z: number): number {
  let best = -1, bestR = Infinity;
  for (let i = 0; i < places.length; i++) {
    const p = places[i];
    if (p.r >= bestR) continue;
    const dx = x - p.x, dz = z - p.z;
    if (dx * dx + dz * dz <= p.r * p.r) { best = i; bestR = p.r; }
  }
  return best;
}

const textOf = (p: Poi): string => {
  const t = p.data?.text;
  return typeof t === 'string' ? t : '';
};

/** The waystones, by the number carved on them. */
export function buildWaystones(world: Pick<WorldData, 'pois'>, places: readonly Place[]): Waystone[] {
  const out: Waystone[] = [];
  for (const p of world.pois) {
    if (p.kind !== 'waystone') continue;
    const raw = p.data?.index;
    const index = typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : out.length;
    if (out.some((o) => o.index === index)) continue;
    const at = placeAt(places, p.x, p.z);
    out.push({ index, id: p.id, x: p.x, y: p.y, z: p.z, text: textOf(p), place: at >= 0 ? places[at].name : regionName(p.region) });
  }
  return out.sort((a, b) => a.index - b.index);
}

/** Where a training dummy stands and which way it faces. */
export interface DummySpot {
  index: number;
  x: number; y: number; z: number;
  /** 0 faces −Z, positive turns left: toward the middle of the Green. */
  yaw: number;
}

/** The three training circles on the Tuning Green, for the host to stand dummies on. */
export function dummySpots(world: Pick<WorldData, 'pois'>): DummySpot[] {
  const out: DummySpot[] = [];
  for (const p of world.pois) {
    if (p.kind !== 'dummy') continue;
    const yaw = p.data?.yaw;
    const index = p.data?.index;
    out.push({ index: typeof index === 'number' ? index : out.length, x: p.x, y: p.y, z: p.z, yaw: typeof yaw === 'number' ? yaw : 0 });
  }
  return out.sort((a, b) => a.index - b.index);
}
