// What one player has found on the island, kept in the browser between visits.
//
// The store never trusts what it reads: anything that is not exactly the shape
// below is dropped, so a hand-edited or half-written entry costs at most the
// progress it described. Saving merges with whatever is in storage at that
// moment, so two tabs of the game add to each other instead of overwriting.

export const PROGRESS_KEY = 'fourfold.explore.v1';

/** Personal records. Distances in metres. */
export interface ExploreRecords {
  /** Longest fall walked away from. */
  fall: number;
  /** Highest point stood on, above the sea. */
  high: number;
  /** Distance covered on foot. */
  walked: number;
  /** Bells, stones and pipes sounded. */
  bells: number;
  /** Times the Rest woke while this player was on the island. */
  wakes: number;
}

export interface ExploreProgress {
  v: 1;
  /** Landmark slugs ('rest', 'bellows'…). */
  places: string[];
  /** Voice keys ('air', 'fifth', 'fret:3'…). */
  voices: string[];
  /** Waystone indices, 0-based. */
  waystones: number[];
  /** Chime-seed indices. */
  seeds: number[];
  /** Lesson indices. */
  lessons: number[];
  /** One-off deeds ('fret-run', 'harp-run', 'woke-rest'…). */
  feats: string[];
  records: ExploreRecords;
}

export type RecordKey = keyof ExploreRecords;
const RECORD_KEYS: readonly RecordKey[] = ['fall', 'high', 'walked', 'bells', 'wakes'];

const MAX_ENTRIES = 512;
const MAX_INDEX = 4096;
const MAX_NUMBER = 1e9;

export function emptyProgress(): ExploreProgress {
  return { v: 1, places: [], voices: [], waystones: [], seeds: [], lessons: [], feats: [], records: { fall: 0, high: 0, walked: 0, bells: 0, wakes: 0 } };
}

const strings = (raw: unknown): string[] => {
  const out: string[] = [];
  if (!Array.isArray(raw)) return out;
  for (const v of raw) {
    if (typeof v !== 'string' || v.length === 0 || v.length > 64 || out.includes(v)) continue;
    out.push(v);
    if (out.length >= MAX_ENTRIES) break;
  }
  return out;
};

const indices = (raw: unknown): number[] => {
  const out: number[] = [];
  if (!Array.isArray(raw)) return out;
  for (const v of raw) {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= MAX_INDEX || out.includes(v)) continue;
    out.push(v);
    if (out.length >= MAX_ENTRIES) break;
  }
  return out.sort((a, b) => a - b);
};

const amount = (raw: unknown): number => (typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.min(raw, MAX_NUMBER) : 0);

/** Whatever was stored, as valid progress. Never throws; unknown or damaged parts come back empty. */
export function sanitizeProgress(raw: unknown): ExploreProgress {
  const out = emptyProgress();
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  out.places = strings(r.places);
  out.voices = strings(r.voices);
  out.feats = strings(r.feats);
  out.waystones = indices(r.waystones);
  out.seeds = indices(r.seeds);
  out.lessons = indices(r.lessons);
  const rec = typeof r.records === 'object' && r.records !== null ? (r.records as Record<string, unknown>) : {};
  for (const k of RECORD_KEYS) out.records[k] = amount(rec[k]);
  return out;
}

/** Parse a stored string. Corrupt JSON gives empty progress. */
export function parseProgress(text: string | null | undefined): ExploreProgress {
  if (!text) return emptyProgress();
  try {
    return sanitizeProgress(JSON.parse(text));
  } catch {
    return emptyProgress();
  }
}

const union = <T>(a: readonly T[], b: readonly T[]): T[] => {
  const out = a.slice();
  for (const v of b) if (!out.includes(v)) out.push(v);
  return out;
};

/** Everything either side has found; each record is the better of the two. Neither input is changed. */
export function mergeProgress(a: ExploreProgress, b: ExploreProgress): ExploreProgress {
  const out = emptyProgress();
  out.places = union(a.places, b.places);
  out.voices = union(a.voices, b.voices);
  out.feats = union(a.feats, b.feats);
  out.waystones = union(a.waystones, b.waystones).sort((x, y) => x - y);
  out.seeds = union(a.seeds, b.seeds).sort((x, y) => x - y);
  out.lessons = union(a.lessons, b.lessons).sort((x, y) => x - y);
  for (const k of RECORD_KEYS) out.records[k] = Math.max(a.records[k], b.records[k]);
  return out;
}

/** The part of `Storage` the store uses. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The browser's localStorage, or null where there is none (tests, private modes that refuse it). */
export function browserStorage(): KeyValueStore | null {
  try {
    const s = (globalThis as { localStorage?: KeyValueStore }).localStorage;
    return s ?? null;
  } catch {
    return null;
  }
}

type ListKey = 'places' | 'voices' | 'feats';
type IndexKey = 'waystones' | 'seeds' | 'lessons';

export class ProgressStore {
  data: ExploreProgress;
  private dirty = false;
  private nextSave = 0;

  constructor(private readonly storage: KeyValueStore | null = browserStorage(), private readonly key = PROGRESS_KEY) {
    this.data = this.read();
  }

  /** What storage holds right now (empty progress when it is missing, unreadable or corrupt). */
  read(): ExploreProgress {
    if (!this.storage) return emptyProgress();
    try {
      return parseProgress(this.storage.getItem(this.key));
    } catch {
      return emptyProgress();
    }
  }

  has(list: ListKey, id: string): boolean { return this.data[list].includes(id); }
  hasIndex(list: IndexKey, index: number): boolean { return this.data[list].includes(index); }

  /** Note a place, voice or feat. True when it is new. */
  add(list: ListKey, id: string): boolean {
    const l = this.data[list];
    if (l.includes(id)) return false;
    l.push(id);
    this.dirty = true;
    return true;
  }

  /** Note a waystone, seed or lesson by index. True when it is new. */
  addIndex(list: IndexKey, index: number): boolean {
    const l = this.data[list];
    if (!Number.isInteger(index) || index < 0 || index >= MAX_INDEX || l.includes(index)) return false;
    l.push(index);
    l.sort((a, b) => a - b);
    this.dirty = true;
    return true;
  }

  /** Keep the larger of the stored record and `value`. True when the record was beaten. */
  best(key: RecordKey, value: number): boolean {
    if (!(value > this.data.records[key])) return false;
    this.data.records[key] = Math.min(value, MAX_NUMBER);
    this.dirty = true;
    return true;
  }

  /** Add to a running total. */
  bump(key: RecordKey, by: number): void {
    if (!(by > 0)) return;
    this.data.records[key] = Math.min(this.data.records[key] + by, MAX_NUMBER);
    this.dirty = true;
  }

  get pending(): boolean { return this.dirty; }

  /** Call every frame: writes at most once per `interval` seconds, and only when something changed. */
  tick(now: number, interval = 3): boolean {
    if (!this.dirty || now < this.nextSave) return false;
    this.nextSave = now + interval;
    return this.save();
  }

  /** Merge with what is stored and write. False when nothing could be written. */
  save(): boolean {
    this.dirty = false;
    if (!this.storage) return false;
    try {
      this.data = mergeProgress(this.data, this.read());
      this.storage.setItem(this.key, JSON.stringify(this.data));
      return true;
    } catch {
      return false;
    }
  }
}
