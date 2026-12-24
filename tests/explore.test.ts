// Exploration logic: saved progress, what the interact key picks, the rules of the
// island's voices, chime-seed notes, the lesson state machine and the Songbook data.

import { beforeAll, describe, expect, it } from 'vitest';
import { inScale } from '../src/audio/scale';
import { INTERACT_REACH, inFight, pickInteractable, REACH_BELOW_AFLOAT, type Interactable } from '../src/game/explore/interact';
import {
  BREATH_FULL, BREATH_LOW, CHAIN_GAP, FIRST_STEPS, LESSONS, LessonGuide, LessonTracker, lessonHeading, nextFirstStep,
} from '../src/game/explore/lessons';
import { buildPlaces, buildWaystones, dummySpots, placeAt, PLACE_NOTE, type Place, type Waystone } from '../src/game/explore/places';
import {
  emptyProgress, mergeProgress, parseProgress, PROGRESS_KEY, ProgressStore, sanitizeProgress, type KeyValueStore,
} from '../src/game/explore/progress';
import { buildSongbook, FEAT, formatMetres, type Catalogue } from '../src/game/explore/songbook';
import {
  blowTouches, buildVoices, ELEMENT_NOTE, FourBells, islandDay, RunTracker, SEED_CLIMB, seedCrowns, seedNote, STEP_RADIUS,
  VoiceCooldowns, voiceIndex, voiceStruck, voiceSwung, voiceUnderfoot, type Voice,
} from '../src/game/explore/voices';
import type { WorldData } from '../src/world/api';
import { generateWorld } from '../src/world/gen/index';

class MemoryStorage implements KeyValueStore {
  readonly map = new Map<string, string>();
  writes = 0;
  getItem(key: string): string | null { return this.map.get(key) ?? null; }
  setItem(key: string, value: string): void { this.map.set(key, value); this.writes++; }
}

// ---------------------------------------------------------------------------
// Saved progress
// ---------------------------------------------------------------------------

describe('progress store', () => {
  it('starts empty when nothing is stored, and without any storage at all', () => {
    const s = new ProgressStore(new MemoryStorage());
    expect(s.data).toEqual(emptyProgress());
    const none = new ProgressStore(null);
    expect(none.data).toEqual(emptyProgress());
    expect(none.add('places', 'rest')).toBe(true);
    expect(none.save()).toBe(false); // nowhere to write, and it does not throw
    expect(none.has('places', 'rest')).toBe(true);
  });

  it('saves and loads what was found', () => {
    const mem = new MemoryStorage();
    const a = new ProgressStore(mem);
    expect(a.add('places', 'bellows')).toBe(true);
    expect(a.add('places', 'bellows')).toBe(false);
    expect(a.add('voices', 'fifth')).toBe(true);
    expect(a.addIndex('seeds', 7)).toBe(true);
    expect(a.addIndex('seeds', 3)).toBe(true);
    expect(a.addIndex('seeds', 7)).toBe(false);
    expect(a.addIndex('waystones', 11)).toBe(true);
    expect(a.addIndex('lessons', 0)).toBe(true);
    expect(a.best('fall', 31.5)).toBe(true);
    expect(a.best('fall', 12)).toBe(false);
    a.bump('walked', 120);
    a.bump('walked', 30);
    a.bump('bells', 1);
    expect(a.pending).toBe(true);
    expect(a.save()).toBe(true);
    expect(a.pending).toBe(false);

    const b = new ProgressStore(mem);
    expect(b.data.places).toEqual(['bellows']);
    expect(b.data.voices).toEqual(['fifth']);
    expect(b.data.seeds).toEqual([3, 7]);
    expect(b.data.waystones).toEqual([11]);
    expect(b.data.lessons).toEqual([0]);
    expect(b.data.records).toEqual({ fall: 31.5, high: 0, walked: 150, bells: 1, wakes: 0 });
    expect(b.hasIndex('seeds', 3)).toBe(true);
    expect(b.hasIndex('seeds', 4)).toBe(false);
  });

  it('rejects indices that make no sense', () => {
    const s = new ProgressStore(new MemoryStorage());
    expect(s.addIndex('seeds', -1)).toBe(false);
    expect(s.addIndex('seeds', 1.5)).toBe(false);
    expect(s.addIndex('seeds', Number.NaN)).toBe(false);
    expect(s.addIndex('seeds', 1e9)).toBe(false);
    expect(s.best('high', Number.NaN)).toBe(false);
    s.bump('walked', -5);
    s.bump('walked', Number.NaN);
    expect(s.data).toEqual(emptyProgress());
    expect(s.pending).toBe(false);
  });

  it('writes only when something changed, and no more often than the interval', () => {
    const mem = new MemoryStorage();
    const s = new ProgressStore(mem);
    expect(s.tick(0)).toBe(false);
    expect(mem.writes).toBe(0);
    s.add('places', 'rest');
    expect(s.tick(1, 3)).toBe(true);
    expect(mem.writes).toBe(1);
    s.add('places', 'tines');
    expect(s.tick(2, 3)).toBe(false); // too soon
    expect(s.tick(4.1, 3)).toBe(true);
    expect(mem.writes).toBe(2);
    expect(s.tick(20, 3)).toBe(false); // nothing new
  });

  it('merges with another tab instead of overwriting it', () => {
    const mem = new MemoryStorage();
    const a = new ProgressStore(mem);
    const b = new ProgressStore(mem);
    a.add('places', 'rest');
    a.addIndex('seeds', 1);
    a.best('high', 140);
    a.save();
    b.add('places', 'tines');
    b.addIndex('seeds', 0);
    b.best('high', 90);
    b.best('fall', 20);
    b.save();
    expect(b.data.places.sort()).toEqual(['rest', 'tines']);
    expect(b.data.seeds).toEqual([0, 1]);
    expect(b.data.records.high).toBe(140);
    expect(b.data.records.fall).toBe(20);
    const c = new ProgressStore(mem);
    expect(c.data.places.sort()).toEqual(['rest', 'tines']);
  });

  it('mergeProgress unions lists, keeps the better record and changes neither input', () => {
    const a = emptyProgress();
    const b = emptyProgress();
    a.places = ['rest', 'tines']; a.seeds = [5, 9]; a.feats = ['fret-run']; a.records.walked = 500; a.records.bells = 3;
    b.places = ['tines', 'bellows']; b.seeds = [1, 5]; b.lessons = [2]; b.records.walked = 200; b.records.bells = 8;
    const m = mergeProgress(a, b);
    expect(m.places).toEqual(['rest', 'tines', 'bellows']);
    expect(m.seeds).toEqual([1, 5, 9]);
    expect(m.lessons).toEqual([2]);
    expect(m.feats).toEqual(['fret-run']);
    expect(m.records.walked).toBe(500);
    expect(m.records.bells).toBe(8);
    expect(a.places).toEqual(['rest', 'tines']);
    expect(b.seeds).toEqual([1, 5]);
    expect(mergeProgress(m, emptyProgress())).toEqual(m);
  });

  it('survives corrupt data', () => {
    expect(parseProgress(null)).toEqual(emptyProgress());
    expect(parseProgress('')).toEqual(emptyProgress());
    expect(parseProgress('{not json')).toEqual(emptyProgress());
    expect(parseProgress('null')).toEqual(emptyProgress());
    expect(parseProgress('[1,2,3]')).toEqual(emptyProgress());
    expect(parseProgress('"hello"')).toEqual(emptyProgress());
    expect(sanitizeProgress(42)).toEqual(emptyProgress());

    const dirty = sanitizeProgress({
      v: 99,
      places: ['rest', 'rest', 7, null, '', 'x'.repeat(200), { a: 1 }, 'tines'],
      voices: 'air',
      waystones: [3, 3, -1, 2.5, '4', 1e12, 0, Number.NaN],
      seeds: { 0: 1 },
      lessons: [7, 1],
      feats: [['nested']],
      records: { fall: -4, high: 'tall', walked: Number.POSITIVE_INFINITY, bells: 12, wakes: 1e30, extra: 5 },
      junk: true,
    });
    expect(dirty.v).toBe(1);
    expect(dirty.places).toEqual(['rest', 'tines']);
    expect(dirty.voices).toEqual([]);
    expect(dirty.waystones).toEqual([0, 3]);
    expect(dirty.seeds).toEqual([]);
    expect(dirty.lessons).toEqual([1, 7]);
    expect(dirty.feats).toEqual([]);
    expect(dirty.records).toEqual({ fall: 0, high: 0, walked: 0, bells: 12, wakes: 1e9 });
    expect(Object.keys(dirty).sort()).toEqual(Object.keys(emptyProgress()).sort());

    const mem = new MemoryStorage();
    mem.map.set(PROGRESS_KEY, '{"places":["rest"],"records":');
    const s = new ProgressStore(mem);
    expect(s.data).toEqual(emptyProgress());
    s.add('places', 'bellows');
    expect(s.save()).toBe(true);
    expect(parseProgress(mem.getItem(PROGRESS_KEY)).places).toEqual(['bellows']);
  });

  it('does not throw when storage does', () => {
    const broken: KeyValueStore = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('full'); },
    };
    const s = new ProgressStore(broken);
    expect(s.data).toEqual(emptyProgress());
    s.add('places', 'rest');
    expect(s.save()).toBe(false);
    expect(s.has('places', 'rest')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The interact key
// ---------------------------------------------------------------------------

describe('nearest interactable', () => {
  const thing = (x: number, z: number, radius = 0.5, y = 1, half = 1): Interactable => ({ x, y, z, radius, half });
  // yaw 0 faces −Z

  it('picks nothing when nothing is in reach', () => {
    expect(pickInteractable([], 0, 0, 0, 0)).toBe(-1);
    expect(pickInteractable([thing(0, -(0.5 + INTERACT_REACH + 0.2))], 0, 0, 0, 0)).toBe(-1);
  });

  it('picks the nearest of several in front', () => {
    const list = [thing(0.5, -2.4), thing(-0.3, -1.4), thing(0, -2.0)];
    expect(pickInteractable(list, 0, 0, 0, 0)).toBe(1);
  });

  it('measures from the surface, so a big bell beats a small stone that is nearer its own centre', () => {
    const list = [thing(0, -4.4, 3.5), thing(1.2, -1.6, 0.4)];
    // bell surface 0.9 m away; stone surface 1.6 m away
    expect(pickInteractable(list, 0, 0, 0, 0)).toBe(0);
  });

  it('ignores what is behind the player, and follows the yaw', () => {
    const list = [thing(0, 1.5), thing(0, -2.2)];
    expect(pickInteractable(list, 0, 0, 0, 0)).toBe(1);
    expect(pickInteractable(list, 0, 0, 0, Math.PI)).toBe(0); // turned round
    const east = [thing(1.8, 0)];
    expect(pickInteractable(east, 0, 0, 0, 0)).toBe(-1); // to the right, 90° off
    expect(pickInteractable(east, 0, 0, 0, -Math.PI / 2)).toBe(0); // positive yaw turns left, so east is −90°
    expect(pickInteractable(east, 0, 0, 0, Math.PI / 2)).toBe(-1);
  });

  it('reaches down to a sunken thing only when afloat', () => {
    const sunk: Interactable[] = [{ x: 0, y: -2.6, z: -1.5, radius: 0.5, half: 0.6 }];
    expect(pickInteractable(sunk, 0, 0, 0, 0)).toBe(-1); // its top is 2 m under the feet
    expect(pickInteractable(sunk, 0, 0, 0, 0, INTERACT_REACH, REACH_BELOW_AFLOAT)).toBe(0);
    expect(pickInteractable(sunk, 0, 2, 0, 0, INTERACT_REACH, REACH_BELOW_AFLOAT)).toBe(-1); // too far above it even so
  });

  it('lets a wide thing be used without looking at its exact centre, and any facing when standing in it', () => {
    const bell = [thing(3.2, -1.2, 3)];
    expect(pickInteractable(bell, 0, 0, 0, 0)).toBe(0);
    expect(pickInteractable([thing(0.1, 0.1, 1.5)], 0, 0, 0, 0)).toBe(0);
  });

  it('respects height', () => {
    expect(pickInteractable([thing(0, -1.5, 0.5, 9, 1)], 0, 0, 0, 0)).toBe(-1); // far overhead
    expect(pickInteractable([thing(0, -1.5, 0.5, -6, 1)], 0, 0, 0, 0)).toBe(-1); // far below
    expect(pickInteractable([thing(0, -1.5, 0.5, 2.6, 1)], 0, 0, 0, 0)).toBe(0); // a hanging bell
  });

  it('knows when the player is in a fight', () => {
    expect(inFight(100, 97, -Infinity)).toBe(true);
    expect(inFight(100, -Infinity, 98.5)).toBe(true);
    expect(inFight(100, 90, 91)).toBe(false);
    expect(inFight(5, -Infinity, -Infinity)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Voices: rules
// ---------------------------------------------------------------------------

describe('voice cooldowns', () => {
  it('lets a voice sound once per cooldown, each voice on its own', () => {
    const cd = new VoiceCooldowns(3);
    expect(cd.ready(0, 0)).toBe(true);
    expect(cd.trigger(0, 10, 4)).toBe(true);
    expect(cd.trigger(0, 10, 4)).toBe(false); // the same ring heard twice
    expect(cd.trigger(0, 13.9, 4)).toBe(false);
    expect(cd.trigger(1, 11, 4)).toBe(true);
    expect(cd.remaining(0, 12, 4)).toBeCloseTo(0.5);
    expect(cd.trigger(0, 14, 4)).toBe(true);
    expect(cd.remaining(2, 14, 4)).toBe(0);
  });

  it('ignores indices that do not exist and can be reset', () => {
    const cd = new VoiceCooldowns(2);
    expect(cd.trigger(-1, 0, 1)).toBe(false);
    expect(cd.trigger(2, 0, 1)).toBe(false);
    expect(cd.trigger(1, 0, 100)).toBe(true);
    cd.reset();
    expect(cd.trigger(1, 1, 100)).toBe(true);
  });
});

describe('four bells in one day', () => {
  it('wakes the Rest on the fourth different bell, once', () => {
    const fb = new FourBells();
    expect(fb.ring('air', 3)).toBe(false);
    expect(fb.ring('air', 3)).toBe(false);
    expect(fb.ring('water', 3)).toBe(false);
    expect(fb.ring('fire', 3)).toBe(false);
    expect(fb.count).toBe(3);
    expect(fb.has('earth')).toBe(false);
    expect(fb.woken).toBe(false);
    expect(fb.ring('earth', 3)).toBe(true);
    expect(fb.woken).toBe(true);
    expect(fb.ring('earth', 3)).toBe(false);
    expect(fb.ring('air', 3)).toBe(false);
    expect(fb.count).toBe(4);
  });

  it('forgets the bells of yesterday', () => {
    const fb = new FourBells();
    fb.ring('air', 0); fb.ring('fire', 0); fb.ring('water', 0);
    expect(fb.ring('earth', 1)).toBe(false); // a new day: only one bell so far
    expect(fb.count).toBe(1);
    expect(fb.ring('air', 1)).toBe(false);
    expect(fb.ring('fire', 1)).toBe(false);
    expect(fb.ring('water', 1)).toBe(true);
    // and it can wake again tomorrow
    fb.ring('air', 2); fb.ring('fire', 2); fb.ring('water', 2);
    expect(fb.ring('earth', 2)).toBe(true);
  });

  it('does not count bells that are not one of the four', () => {
    const fb = new FourBells();
    expect(fb.ring('neutral', 0)).toBe(false);
    expect(fb.count).toBe(0);
    expect(fb.day).toBe(-1);
  });

  it('numbers the island days from the room clock', () => {
    expect(islandDay(0, 0, 840)).toBe(0);
    expect(islandDay(839.9, 0, 840)).toBe(0);
    expect(islandDay(840, 0, 840)).toBe(1);
    expect(islandDay(100, 400, 840)).toBe(-1); // before this room's first midnight
    expect(islandDay(1300, 400, 840)).toBe(1);
  });
});

describe('echo-stone order', () => {
  it('completes when the row is played lowest to highest', () => {
    const run = new RunTracker(7);
    let t = 0;
    for (let i = 0; i < 6; i++) expect(run.play(i, t += 1)).toBe(false);
    expect(run.progress).toBeCloseTo(6 / 7);
    expect(run.play(6, t += 1)).toBe(true);
    expect(run.next).toBe(0);
  });

  it('starts over on a wrong stone, and at once when that stone is the lowest', () => {
    const run = new RunTracker(4);
    expect(run.play(0, 1)).toBe(false);
    expect(run.play(1, 2)).toBe(false);
    expect(run.play(3, 3)).toBe(false); // skipped one
    expect(run.next).toBe(0);
    expect(run.play(2, 4)).toBe(false);
    expect(run.play(3, 5)).toBe(false); // no credit for a tail
    expect(run.play(0, 6)).toBe(false);
    expect(run.play(1, 7)).toBe(false);
    expect(run.play(0, 8)).toBe(false); // back to the bottom: a fresh start, already one in
    expect(run.next).toBe(1);
    expect(run.play(1, 9)).toBe(false);
    expect(run.play(2, 10)).toBe(false);
    expect(run.play(3, 11)).toBe(true);
  });

  it('forgives the same stone struck twice, but not a long pause', () => {
    const run = new RunTracker(3, 6);
    expect(run.play(0, 0)).toBe(false);
    expect(run.play(0, 0.7)).toBe(false);
    expect(run.play(1, 1.5)).toBe(false);
    expect(run.play(1, 2)).toBe(false);
    expect(run.play(2, 3)).toBe(true);

    expect(run.play(0, 10)).toBe(false);
    expect(run.play(1, 12)).toBe(false);
    expect(run.play(2, 19)).toBe(false); // seven seconds later: too slow
    expect(run.next).toBe(0);
  });

  it('does not complete a descending run', () => {
    const run = new RunTracker(5);
    let done = false;
    for (let i = 4; i >= 0; i--) done = run.play(i, 5 - i) || done;
    expect(done).toBe(false);
  });
});

describe('chime-seed notes', () => {
  it('climbs the island scale one step per seed', () => {
    for (let n = 0; n < SEED_CLIMB - 1; n++) {
      expect(seedNote(n + 1)).toBeGreaterThan(seedNote(n));
      expect(seedNote(n + 1) - seedNote(n)).toBeLessThanOrEqual(2);
    }
    for (let n = 0; n < 42; n++) expect(inScale(seedNote(n))).toBe(true);
  });

  it('spans two octaves and then begins again', () => {
    expect(seedNote(0)).toBe(74); // D5
    expect(seedNote(7)).toBe(86); // an octave up
    expect(seedNote(SEED_CLIMB - 1)).toBe(96);
    expect(seedNote(SEED_CLIMB)).toBe(seedNote(0));
    expect(seedNote(41)).toBe(seedNote(41 % SEED_CLIMB));
    expect(seedNote(-3)).toBe(seedNote(0));
  });

  it('crowns the top of each climb and the last seed', () => {
    const crowned: number[] = [];
    for (let n = 0; n < 42; n++) if (seedCrowns(n, 42)) crowned.push(n);
    expect(crowned).toEqual([13, 27, 41]);
    expect(seedCrowns(9, 10)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Lessons
// ---------------------------------------------------------------------------

describe('lesson tracker', () => {
  it('has eight lessons, in the order the stones stand', () => {
    expect(LESSONS.map((l) => l.id)).toEqual(['move', 'chain', 'heavy', 'guard', 'kit', 'mobility', 'breath', 'ultimate']);
    expect(FIRST_STEPS).toEqual([0, 1, 2]);
    for (const l of LESSONS) {
      expect(l.title.length).toBeGreaterThan(3);
      expect(l.text.length).toBeGreaterThan(20);
    }
  });

  it('moving and jumping: needs both', () => {
    const t = new LessonTracker();
    t.begin(0);
    t.move(4);
    expect(t.progress).toBeCloseTo(0.2);
    t.move(100);
    expect(t.progress).toBeCloseTo(0.5);
    expect(t.done).toBe(false);
    t.jump();
    expect(t.progress).toBeCloseTo(0.75);
    t.release('strike', 1); // not part of this lesson
    expect(t.progress).toBeCloseTo(0.75);
    t.jump();
    expect(t.done).toBe(true);
    expect(t.progress).toBe(1);
  });

  it('strike chains: three in a row, a pause starts the count again', () => {
    const t = new LessonTracker();
    t.begin(1);
    t.release('strike', 0);
    t.release('strike', 0.4);
    expect(t.progress).toBeCloseTo(2 / 3);
    t.release('heavy', 0.6);
    expect(t.progress).toBeCloseTo(2 / 3);
    t.release('strike', 0.4 + CHAIN_GAP + 0.5);
    expect(t.progress).toBeCloseTo(1 / 3);
    t.release('strike', 2.5);
    t.release('strike', 2.9);
    expect(t.done).toBe(true);
  });

  it('the heavy: two', () => {
    const t = new LessonTracker();
    t.begin(2);
    t.release('strike', 0);
    expect(t.progress).toBe(0);
    t.release('heavy', 1);
    expect(t.progress).toBe(0.5);
    t.release('heavy', 9);
    expect(t.done).toBe(true);
  });

  it('guard and the Turn: a held guard and a tap, in either order', () => {
    const a = new LessonTracker();
    a.begin(3);
    a.guard('down');
    expect(a.progress).toBe(0);
    a.guard('up');
    a.guard('up');
    expect(a.progress).toBe(0.5);
    a.guard('whiff');
    expect(a.done).toBe(true);
    const b = new LessonTracker();
    b.begin(3);
    b.guard('turn');
    expect(b.progress).toBe(0.5);
    b.guard('block');
    expect(b.done).toBe(true);
  });

  it('signature and techniques: each of the three once', () => {
    const t = new LessonTracker();
    t.begin(4);
    t.release('tech1', 0);
    t.release('tech1', 1);
    expect(t.progress).toBeCloseTo(1 / 3);
    t.release('signature', 2);
    expect(t.progress).toBeCloseTo(2 / 3);
    t.release('mobility', 3);
    expect(t.done).toBe(false);
    t.release('tech2', 4);
    expect(t.done).toBe(true);
  });

  it('mobility: twice', () => {
    const t = new LessonTracker();
    t.begin(5);
    t.release('mobility', 0);
    expect(t.progress).toBe(0.5);
    t.release('mobility', 3);
    expect(t.done).toBe(true);
  });

  it('breath: spend half, then let it fill', () => {
    const t = new LessonTracker();
    t.begin(6);
    t.breath(100);
    expect(t.progress).toBe(0);
    t.breath(75);
    expect(t.progress).toBeCloseTo(0.25);
    t.breath(100); // refilled without ever getting low: back to the start
    expect(t.progress).toBe(0);
    t.breath(BREATH_LOW - 5);
    expect(t.progress).toBe(0.5);
    t.breath(70);
    expect(t.progress).toBeGreaterThan(0.5);
    expect(t.done).toBe(false);
    t.breath(BREATH_FULL);
    expect(t.done).toBe(true);
  });

  it('the ultimate: the meter fills most of the bar, letting it go finishes', () => {
    const t = new LessonTracker();
    t.begin(7);
    t.ult(50);
    expect(t.progress).toBeCloseTo(0.425);
    t.ult(100);
    expect(t.progress).toBeCloseTo(0.85);
    expect(t.done).toBe(false);
    t.release('ultimate', 1);
    expect(t.done).toBe(true);
  });

  it('ignores everything when no lesson is running, and after it is done', () => {
    const t = new LessonTracker();
    t.move(50); t.jump(); t.release('strike', 0); t.guard('up'); t.breath(10); t.ult(100);
    expect(t.progress).toBe(0);
    expect(t.done).toBe(false);
    t.begin(99);
    expect(t.lesson).toBe(-1);
    t.begin(5);
    t.release('mobility', 0); t.release('mobility', 1); t.release('mobility', 2);
    expect(t.progress).toBe(1);
    t.clear();
    expect(t.lesson).toBe(-1);
    expect(t.done).toBe(false);
  });
});

describe('lesson guide', () => {
  const none = (): boolean => false;

  it('walks a new player through the first three lessons in order', () => {
    const g = new LessonGuide();
    const done = new Set<number>();
    const isDone = (l: number): boolean => done.has(l);
    let now = 0;
    g.steer(now, -1, true, false, isDone);
    expect(g.source).toBe('auto');
    expect(g.tracker.lesson).toBe(0);
    expect(g.collect(now)).toBe(-1);

    g.tracker.move(50); g.tracker.jump(); g.tracker.jump();
    expect(g.collect(now)).toBe(0);
    done.add(0);
    expect(g.collect(now)).toBe(-1); // reported once
    expect(g.celebrating(now + 1)).toBe(0);
    g.steer(now + 1, -1, true, false, isDone);
    expect(g.tracker.lesson).toBe(-1); // a pause before the next one

    now += 3;
    expect(g.celebrating(now)).toBe(-1);
    g.steer(now, -1, true, false, isDone);
    expect(g.tracker.lesson).toBe(1);
    g.tracker.release('strike', 0); g.tracker.release('strike', 0.3); g.tracker.release('strike', 0.6);
    expect(g.collect(now)).toBe(1);
    done.add(1);

    now += 3;
    g.steer(now, -1, true, false, isDone);
    expect(g.tracker.lesson).toBe(2);
    g.tracker.release('heavy', 0); g.tracker.release('heavy', 1);
    expect(g.collect(now)).toBe(2);
    done.add(2);

    now += 3;
    expect(nextFirstStep(isDone)).toBe(-1);
    g.steer(now, -1, true, false, isDone);
    expect(g.source).toBe('none');
    expect(g.tracker.lesson).toBe(-1);
  });

  it('shows nothing to a returning player away from the stones', () => {
    const g = new LessonGuide();
    g.steer(0, -1, false, false, none);
    expect(g.source).toBe('none');
    expect(g.tracker.lesson).toBe(-1);
  });

  it('starts the lesson of the stone the player stands at, and keeps it while they practise nearby', () => {
    const g = new LessonGuide();
    g.steer(0, 4, false, false, none);
    expect(g.source).toBe('stone');
    expect(g.tracker.lesson).toBe(4);
    g.tracker.release('signature', 1);
    g.steer(1, 4, false, false, none); // still standing there: no restart
    g.steer(2, -1, false, false, none); // stepped off to practise
    g.steer(3, 4, false, false, none); // and back
    expect(g.tracker.progress).toBeCloseTo(1 / 3);
    g.steer(4, -1, false, true, none); // wandered right away
    expect(g.source).toBe('none');
    expect(g.tracker.lesson).toBe(-1);
    g.steer(5, 4, false, false, none); // came back: it begins again
    expect(g.tracker.lesson).toBe(4);
    expect(g.tracker.progress).toBe(0);
  });

  it('switches to another stone, and does not repeat a finished lesson until the player has stepped away', () => {
    const g = new LessonGuide();
    g.steer(0, 1, false, false, none);
    g.steer(1, 5, false, false, none);
    expect(g.tracker.lesson).toBe(5);
    g.tracker.release('mobility', 1); g.tracker.release('mobility', 2);
    expect(g.collect(2)).toBe(5);
    g.steer(10, 5, false, false, none); // still at the stone after the pause
    expect(g.tracker.lesson).toBe(-1);
    g.steer(11, -1, false, false, none);
    g.steer(12, 5, false, false, none);
    expect(g.tracker.lesson).toBe(5);
  });

  it('lets a stone take over from the first steps without losing progress on the same lesson', () => {
    const g = new LessonGuide();
    g.steer(0, -1, true, false, none);
    g.tracker.move(5);
    g.steer(1, 0, true, false, none); // the first stone teaches the same thing
    expect(g.source).toBe('stone');
    expect(g.tracker.progress).toBeCloseTo(0.25);
    g.steer(2, 6, true, false, none); // a different stone
    expect(g.tracker.lesson).toBe(6);
    g.steer(3, -1, true, true, none); // walked away: the first steps resume
    expect(g.source).toBe('auto');
    expect(g.tracker.lesson).toBe(0);
  });

  it('drops the first steps once the player is no longer new', () => {
    const g = new LessonGuide();
    g.steer(0, -1, true, false, none);
    expect(g.source).toBe('auto');
    g.steer(1, -1, false, false, none);
    expect(g.source).toBe('none');
  });

  it('words the card heading', () => {
    expect(lessonHeading(1, 'auto')).toBe('First steps · 2 of 3 · Strike chains');
    expect(lessonHeading(6, 'stone')).toBe('Lesson 7 of 8 · Breath');
    expect(lessonHeading(2, 'none', true)).toBe('Learned · The heavy');
    expect(lessonHeading(40, 'stone')).toBe('');
  });
});

// ---------------------------------------------------------------------------
// The island's catalogue and the Songbook
// ---------------------------------------------------------------------------

describe('the island catalogue', () => {
  let world: WorldData;
  let voices: Voice[];
  let places: Place[];
  let waystones: Waystone[];

  beforeAll(() => {
    world = generateWorld(1);
    voices = buildVoices(world);
    places = buildPlaces(world);
    waystones = buildWaystones(world, places);
  }, 120000);

  it('finds every voice the island has', () => {
    const count = (kind: string): number => voices.filter((v) => v.kind === kind).length;
    expect(count('shrine')).toBe(4);
    expect(count('rest')).toBe(1);
    expect(count('fifth')).toBe(1);
    expect(count('gong')).toBe(1);
    expect(count('quarry')).toBe(5);
    expect(count('fret')).toBe(7);
    expect(count('pipe')).toBe(5);
    expect(count('tower')).toBeGreaterThanOrEqual(4);
    expect(count('treble')).toBe(1);
    expect(count('hush')).toBe(1);
    expect(new Set(voices.map((v) => v.key)).size).toBe(voices.length);
    voices.forEach((v, i) => {
      expect(v.index).toBe(i);
      expect(voiceIndex(voices, v.key)).toBe(i);
      expect(Number.isFinite(v.x + v.y + v.z + v.radius + v.half + v.note)).toBe(true);
      expect(v.radius).toBeGreaterThan(0.2);
      expect(v.cooldown).toBeGreaterThan(0);
      expect(v.line.length).toBeGreaterThan(20);
      expect(v.verb.length).toBeGreaterThan(5);
    });
    expect(voiceIndex(voices, 'nope')).toBe(-1);
    expect(voiceIndex(voices, 12)).toBe(-1);
  });

  it('lists six Voices in the Songbook: the four, the Rest and the Fifth', () => {
    expect(voices.filter((v) => v.major).map((v) => v.key)).toEqual(['air', 'fire', 'water', 'earth', 'rest', 'fifth']);
    for (const el of ['air', 'fire', 'water', 'earth'] as const) {
      const v = voices[voiceIndex(voices, el)];
      expect(v.element).toBe(el);
      expect(v.note).toBe(ELEMENT_NOTE[el]);
      expect(v.size).toBe('great');
      expect(v.cracked).toBe(false);
      expect(v.where.length).toBeGreaterThan(3);
    }
    expect(voices[voiceIndex(voices, 'rest')].cracked).toBe(true);
    expect(voices.filter((v) => v.kind === 'quarry').every((v) => v.cracked)).toBe(true);
  });

  it('orders the frets and the pipes by rising pitch', () => {
    for (const group of ['frets', 'harp']) {
      const row = voices.filter((v) => v.group === group).sort((a, b) => a.member - b.member);
      for (let i = 1; i < row.length; i++) expect(row[i].note).toBeGreaterThan(row[i - 1].note);
    }
    expect(voices.filter((v) => v.kind === 'fret').every((v) => Number.isFinite(v.floor))).toBe(true);
    expect(voices.filter((v) => v.kind !== 'fret').every((v) => Number.isNaN(v.floor))).toBe(true);
  });

  it('sounds a voice when a blow lands on or beside it, and not from across the room', () => {
    const air = voices[voiceIndex(voices, 'air')];
    expect(blowTouches(air, air.x + air.radius + 0.3, air.y, air.z)).toBe(true);
    expect(blowTouches(air, air.x + air.radius + 4, air.y, air.z)).toBe(false);
    expect(blowTouches(air, air.x + air.radius + 4, air.y, air.z, 3.5)).toBe(true); // an explosion that reaches it
    expect(blowTouches(air, air.x, air.y + air.half + 6, air.z)).toBe(false);
    expect(voiceStruck(voices, air.x + 0.5, air.y, air.z)).toBe(air.index);
    expect(voiceStruck(voices, 0, 500, 0)).toBe(-1);
    // between two fretstones the nearer one answers
    const f0 = voices[voiceIndex(voices, 'fret:0')];
    expect(voiceStruck(voices, f0.x, f0.y, f0.z)).toBe(f0.index);
  });

  it('sounds a voice when a fighter swings at it, facing it and within reach', () => {
    const gong = voices[voiceIndex(voices, 'gong')];
    const px = gong.x, pz = gong.z + gong.radius + 1.5; // standing south of it, so it lies toward −Z
    const feet = gong.y - 1.5;
    expect(voiceSwung(voices, px, feet, pz, 0, 2.6)).toBe(gong.index);
    expect(voiceSwung(voices, px, feet, pz, Math.PI, 2.6)).toBe(-1); // back turned
    expect(voiceSwung(voices, px, feet, pz + 6, 0, 2.6)).toBe(-1); // too far
    expect(voiceSwung(voices, px, feet - 12, pz, 0, 2.6)).toBe(-1); // far below it
  });

  it('sounds a fretstone underfoot, only on its plinth', () => {
    const f3 = voices[voiceIndex(voices, 'fret:3')];
    expect(voiceUnderfoot(voices, f3.x + 0.6, f3.floor, f3.z)).toBe(f3.index);
    expect(voiceUnderfoot(voices, f3.x + 0.6, f3.floor + 4, f3.z)).toBe(-1); // jumping over it
    expect(voiceUnderfoot(voices, f3.x + STEP_RADIUS + 20, f3.floor, f3.z + 40)).toBe(-1);
    const bell = voices[voiceIndex(voices, 'earth')];
    expect(voiceUnderfoot(voices, bell.x, bell.y, bell.z)).toBe(-1); // bells are not walked on
  });

  it('knows the twenty-one places and has a line for each', () => {
    expect(places.length).toBe(21);
    expect(new Set(places.map((p) => p.slug)).size).toBe(21);
    for (const p of places) {
      expect(PLACE_NOTE[p.slug], p.slug).toBeTypeOf('string');
      expect(p.note).toBe(PLACE_NOTE[p.slug]);
      expect(p.note.endsWith('.')).toBe(true);
      expect(p.region.length).toBeGreaterThan(3);
    }
    expect(Object.keys(PLACE_NOTE).length).toBe(21);
  });

  it('puts a point in the smallest place that holds it', () => {
    const slug = (x: number, z: number): string => {
      const i = placeAt(places, x, z);
      return i < 0 ? '' : places[i].slug;
    };
    const quarry = places.find((p) => p.slug === 'half-cast-quarry')!;
    expect(slug(quarry.x, quarry.z)).toBe('half-cast-quarry');
    const crucible = places.find((p) => p.slug === 'crucible')!;
    expect(slug(crucible.x, crucible.z)).toBe('crucible'); // inside Kiln Chorus, which is larger
    const kiln = places.find((p) => p.slug === 'kiln-chorus')!;
    expect(['kiln-chorus', 'glasswalk']).toContain(slug(kiln.x, kiln.z));
    expect(slug(5000, 5000)).toBe('');
  });

  it('reads the twelve waystones in carved order', () => {
    expect(waystones.map((w) => w.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    for (const w of waystones) {
      expect(w.text.length).toBeGreaterThan(10);
      expect(w.place.length).toBeGreaterThan(3);
    }
    expect(waystones[0].text).toBe('Four to sing. One to keep silent. Do not ask which.');
  });

  it('gives the host three dummy spots on the Green', () => {
    const spots = dummySpots(world);
    expect(spots.length).toBe(3);
    expect(spots.map((s) => s.index)).toEqual([0, 1, 2]);
    const green = places.find((p) => p.slug === 'tuning-green')!;
    for (const s of spots) {
      expect(Math.hypot(s.x - green.x, s.z - green.z)).toBeLessThan(green.r);
      expect(Number.isFinite(s.yaw)).toBe(true);
    }
  });

  it('builds the Songbook of a newcomer: everything listed, nothing found', () => {
    const cat: Catalogue = { places, voices, waystones, seedTotal: 42 };
    const book = buildSongbook(cat, emptyProgress(), () => false);
    expect(book.places.length).toBe(21);
    expect(book.places.every((p) => !p.found && p.note.length > 0 && p.region.length > 0)).toBe(true);
    expect(book.voices.length).toBe(6);
    expect(book.voices.every((v) => !v.found && !v.rung)).toBe(true);
    expect(book.waystones.map((w) => w.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(book.waystones.every((w) => !w.found)).toBe(true);
    expect(book.seeds).toEqual({ found: 0, total: 42 });
    expect(book.records.map((r) => r.id)).toEqual(['fall', 'high', 'walked', 'bells', 'lesser', 'lessons', 'wakes', 'frets', 'harp']);
    expect(book.records.every((r) => !r.set)).toBe(true);
  });

  it('builds the Songbook of someone who has been about', () => {
    const cat: Catalogue = { places, voices, waystones, seedTotal: 42 };
    const p = emptyProgress();
    p.places = ['bellows', 'rest', 'no-such-place'];
    p.voices = ['air', 'fifth', 'gong', 'fret:0', 'fret:1', 'pipe:2'];
    p.waystones = [0, 9];
    p.seeds = [0, 5, 41, 77]; // 77 is not a seed of this island
    p.lessons = [0, 1, 2];
    p.feats = [FEAT.fretRun];
    p.records = { fall: 31.4, high: 141.8, walked: 2345, bells: 17, wakes: 2 };
    const book = buildSongbook(cat, p, (key) => key === 'air' || key === 'water');

    expect(book.places.filter((x) => x.found).map((x) => x.name).sort()).toEqual(['The Bellows', 'The Rest']);
    const voice = (id: string) => book.voices.find((v) => v.id === id)!;
    expect(voice('air')).toMatchObject({ found: true, rung: true, element: 'air', name: 'Reedcrown Voice' });
    expect(voice('water')).toMatchObject({ found: false, rung: true });
    expect(voice('fifth')).toMatchObject({ found: true, rung: false, element: 'neutral' });
    expect(voice('rest').found).toBe(false);
    expect(book.waystones.filter((w) => w.found).map((w) => w.index)).toEqual([1, 10]);
    expect(book.waystones[9].text).toBe('The Rest is not broken. It is waiting.');
    expect(book.seeds).toEqual({ found: 3, total: 42 });

    const rec = (id: string) => book.records.find((r) => r.id === id)!;
    expect(rec('fall')).toMatchObject({ set: true, value: '31 m' });
    expect(rec('high')).toMatchObject({ set: true, value: '142 m' });
    expect(rec('walked')).toMatchObject({ set: true, value: '2.35 km' });
    expect(rec('bells')).toMatchObject({ set: true, value: '17' });
    expect(rec('lesser').value).toBe(`4 of ${voices.filter((v) => !v.major).length}`);
    expect(rec('lessons')).toMatchObject({ set: true, value: '3 of 8' });
    expect(rec('wakes')).toMatchObject({ set: true, value: 'Twice' });
    expect(rec('frets').set).toBe(true);
    expect(rec('harp').set).toBe(false);
  });

  it('formats distances', () => {
    expect(formatMetres(0)).toBe('0 m');
    expect(formatMetres(-3)).toBe('0 m');
    expect(formatMetres(84.4)).toBe('84 m');
    expect(formatMetres(999.4)).toBe('999 m');
    expect(formatMetres(1300)).toBe('1.30 km');
    expect(formatMetres(42195)).toBe('42.2 km');
  });
});
