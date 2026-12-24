// Builds what the Songbook screen shows from what the island holds and what
// the player has found. Pure data in, pure data out.

import type { SongbookData, SongbookRecord } from '../../ui/api';
import { LESSONS } from './lessons';
import type { Place, Waystone } from './places';
import type { ExploreProgress } from './progress';
import type { Voice } from './voices';

/** Everything on the island that can be found. */
export interface Catalogue {
  places: readonly Place[];
  voices: readonly Voice[];
  waystones: readonly Waystone[];
  seedTotal: number;
}

/** Feats recorded in progress. */
export const FEAT = {
  fretRun: 'fret-run',
  harpRun: 'harp-run',
  wokeRest: 'woke-rest',
  allWaystones: 'all-waystones',
  allSeeds: 'all-seeds',
  allLessons: 'all-lessons',
} as const;

/** "84 m", "1.3 km". */
export function formatMetres(m: number): string {
  if (!(m > 0)) return '0 m';
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;
}

const times = (n: number): string => (n === 1 ? 'Once' : n === 2 ? 'Twice' : `${n} times`);

/**
 * @param rung is this voice known to have rung since the player entered the room?
 */
export function buildSongbook(cat: Catalogue, p: ExploreProgress, rung: (key: string) => boolean): SongbookData {
  const lesser = cat.voices.filter((v) => !v.major);
  const lesserFound = lesser.filter((v) => p.voices.includes(v.key)).length;
  const lessons = p.lessons.filter((i) => i < LESSONS.length).length;
  const seeds = p.seeds.filter((i) => i < cat.seedTotal).length;
  const r = p.records;

  const records: SongbookRecord[] = [
    { id: 'fall', label: 'Longest fall survived', value: formatMetres(r.fall), detail: 'and walked away from', set: r.fall >= 1 },
    { id: 'high', label: 'Highest point reached', value: formatMetres(r.high), detail: 'above the sea', set: r.high >= 1 },
    { id: 'walked', label: 'Distance walked', value: formatMetres(r.walked), detail: 'on your own feet', set: r.walked >= 1 },
    { id: 'bells', label: 'Bells rung', value: String(Math.floor(r.bells)), detail: 'bells, stones and pipes', set: r.bells >= 1 },
    { id: 'lesser', label: 'Lesser voices heard', value: `${lesserFound} of ${lesser.length}`, detail: 'gong, half-cast bells, frets, pipes, watch bells', set: lesserFound > 0 },
    { id: 'lessons', label: 'Lessons learned', value: `${lessons} of ${LESSONS.length}`, detail: 'at the stones on the Green', set: lessons > 0 },
    { id: 'wakes', label: 'The Rest woken', value: times(Math.floor(r.wakes)), detail: 'four voices in one day', set: r.wakes >= 1 },
    { id: 'frets', label: 'The Fretstone scale', value: 'Played', detail: 'all seven, low to high', set: p.feats.includes(FEAT.fretRun) },
    { id: 'harp', label: 'The Wind Harp', value: 'Played', detail: 'five pipes, low to high', set: p.feats.includes(FEAT.harpRun) },
  ];

  return {
    places: cat.places.map((pl) => ({ id: pl.id, name: pl.name, region: pl.region, note: pl.note, found: p.places.includes(pl.slug) })),
    voices: cat.voices.filter((v) => v.major).map((v) => ({
      id: v.key, element: v.element, name: v.name, place: v.where, found: p.voices.includes(v.key), rung: rung(v.key),
    })),
    waystones: cat.waystones.map((w) => ({ id: w.id, index: w.index + 1, place: w.place, text: w.text, found: p.waystones.includes(w.index) })),
    records,
    seeds: { found: seeds, total: cat.seedTotal },
  };
}
