// The eight lessons of the Tuning Green, and the state machine that watches a
// player work through one. Pure logic: the game feeds it what the player did.

/** Input actions a lesson shows key caps for (a subset of the game's actions). */
export type LessonAction =
  | 'forward' | 'left' | 'back' | 'right' | 'jump' | 'primary' | 'guard' | 'secondary' | 'ability1' | 'ability2' | 'mobility' | 'ultimate';

export interface LessonDef {
  id: string;
  title: string;
  /** What to do, in one or two short sentences. */
  text: string;
  actions: readonly LessonAction[];
}

export const LESSONS: readonly LessonDef[] = [
  { id: 'move', title: 'Moving and jumping', text: 'Walk a dozen paces, then jump twice.', actions: ['forward', 'left', 'back', 'right', 'jump'] },
  { id: 'chain', title: 'Strike chains', text: 'Strike three times without a pause. Quick blows chain into a finisher.', actions: ['primary'] },
  { id: 'heavy', title: 'The heavy', text: 'Hold, then let go: a heavy blow. It costs more Breath. Land two.', actions: ['primary'] },
  { id: 'guard', title: 'Guard and the Turn', text: 'Hold to guard. Then tap it: a tap just before a blow lands Turns it back.', actions: ['guard'] },
  { id: 'kit', title: 'Signature and techniques', text: 'Every Caller has a signature and two techniques. Use all three.', actions: ['secondary', 'ability1', 'ability2'] },
  { id: 'mobility', title: 'Mobility', text: 'Your mobility move covers ground and slips what is thrown at you. Use it twice.', actions: ['mobility'] },
  { id: 'breath', title: 'Breath', text: 'Everything you do spends Breath. Spend half of it, then stand easy and let it fill.', actions: [] },
  { id: 'ultimate', title: 'The ultimate', text: 'Landing blows fills the meter. When it is full, let it go.', actions: ['ultimate'] },
];

/** Lessons a brand-new player is walked through wherever they first stand. */
export const FIRST_STEPS: readonly number[] = [0, 1, 2];

export const MOVE_GOAL = 10;
export const JUMP_GOAL = 2;
export const CHAIN_GOAL = 3;
/** Seconds between strikes before a chain counts as dropped. */
export const CHAIN_GAP = 1.2;
export const HEAVY_GOAL = 2;
export const MOBILITY_GOAL = 2;
/** Breath (0–100) to get down to, and back up to. */
export const BREATH_LOW = 50;
export const BREATH_FULL = 95;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Watches one lesson. Feed it what the player does; read `progress` and `done`. */
export class LessonTracker {
  /** Lesson being watched, or -1. */
  lesson = -1;
  /** 0–1. */
  progress = 0;
  done = false;
  private a = 0;
  private b = 0;
  private lastAt = -Infinity;

  begin(lesson: number): void {
    this.lesson = lesson >= 0 && lesson < LESSONS.length ? lesson : -1;
    this.progress = 0;
    this.done = false;
    this.a = 0;
    this.b = 0;
    this.lastAt = -Infinity;
  }

  clear(): void { this.begin(-1); }

  private settle(progress: number): void {
    if (this.done) return;
    this.progress = clamp01(progress);
    if (this.progress >= 1) this.done = true;
  }

  /** Ground covered on foot since the last call, metres. */
  move(metres: number): void {
    if (this.lesson !== 0 || this.done || !(metres > 0)) return;
    this.a = Math.min(MOVE_GOAL, this.a + metres);
    this.settle(0.5 * (this.a / MOVE_GOAL) + 0.5 * (this.b / JUMP_GOAL));
  }

  jump(): void {
    if (this.lesson !== 0 || this.done) return;
    this.b = Math.min(JUMP_GOAL, this.b + 1);
    this.settle(0.5 * (this.a / MOVE_GOAL) + 0.5 * (this.b / JUMP_GOAL));
  }

  /** An ability left the player's hands. `slot` is the ability's slot name. */
  release(slot: string, now: number): void {
    if (this.done) return;
    switch (this.lesson) {
      case 1:
        if (slot !== 'strike') return;
        if (now - this.lastAt > CHAIN_GAP) this.a = 0;
        this.lastAt = now;
        this.a++;
        this.settle(this.a / CHAIN_GOAL);
        return;
      case 2:
        if (slot !== 'heavy') return;
        this.a++;
        this.settle(this.a / HEAVY_GOAL);
        return;
      case 4: {
        const bit = slot === 'signature' ? 1 : slot === 'tech1' ? 2 : slot === 'tech2' ? 4 : 0;
        if (!bit) return;
        this.a |= bit;
        this.settle(((this.a & 1) + ((this.a >> 1) & 1) + ((this.a >> 2) & 1)) / 3);
        return;
      }
      case 5:
        if (slot !== 'mobility') return;
        this.a++;
        this.settle(this.a / MOBILITY_GOAL);
        return;
      case 7:
        if (slot === 'ultimate') this.settle(1);
        return;
      default:
    }
  }

  /** A guard event of the player's: 'up' and 'block' are the held guard; 'turn' and 'whiff' are the tap. */
  guard(what: string): void {
    if (this.lesson !== 3 || this.done) return;
    if (what === 'up' || what === 'block') this.a = 1;
    else if (what === 'turn' || what === 'whiff') this.b = 1;
    else return;
    this.settle((this.a + this.b) / 2);
  }

  /** The player's Breath now (0–100). Call every frame. */
  breath(value: number): void {
    if (this.lesson !== 6 || this.done) return;
    if (this.a === 0) {
      if (value <= BREATH_LOW) this.a = 1;
      this.settle(this.a ? 0.5 : 0.5 * clamp01((100 - value) / (100 - BREATH_LOW)));
    } else {
      this.settle(value >= BREATH_FULL ? 1 : 0.5 + 0.5 * clamp01((value - BREATH_LOW) / (BREATH_FULL - BREATH_LOW)) * 0.98);
    }
  }

  /** The player's ultimate meter now (0–100). Call every frame. */
  ult(value: number): void {
    if (this.lesson !== 7 || this.done) return;
    this.settle(Math.min(0.85, 0.85 * clamp01(value / 100)));
  }
}

/** The first of the first steps not yet done, or -1 when the first minutes are over. */
export function nextFirstStep(isDone: (lesson: number) => boolean): number {
  for (const l of FIRST_STEPS) if (!isDone(l)) return l;
  return -1;
}

export type LessonSource = 'none' | 'auto' | 'stone';

/** Decides which lesson is showing: the stone the player stands at, or the next first step of a new player. */
export class LessonGuide {
  readonly tracker = new LessonTracker();
  source: LessonSource = 'none';
  /** Lesson most recently completed, shown as learned until `restUntil`. */
  learned = -1;
  restUntil = -Infinity;
  /** Stone whose lesson has begun or finished: it does not begin again until the player steps away and returns. */
  private latched = -1;

  /**
   * @param stone lesson of the stone the player stands at, or -1
   * @param fresh the player has not finished the first steps yet
   * @param away  the player has wandered far from the stone whose lesson is running
   */
  steer(now: number, stone: number, fresh: boolean, away: boolean, isDone: (lesson: number) => boolean): void {
    const t = this.tracker;
    if (now < this.restUntil) {
      if (stone < 0) this.latched = -1;
      return;
    }
    if (stone >= 0 && stone !== this.latched) {
      this.latched = stone;
      if (t.lesson !== stone || t.done) t.begin(stone);
      this.source = 'stone';
    } else if (stone < 0) {
      // keep the latch while this stone's lesson is still running, so stepping back does not start it over
      if (!(this.source === 'stone' && t.lesson >= 0)) this.latched = -1;
      if (this.source === 'stone' && away) { t.clear(); this.source = 'none'; this.latched = -1; }
    }
    if (this.source === 'auto' && !fresh) { t.clear(); this.source = 'none'; }
    if (this.source === 'none' && fresh) {
      const n = nextFirstStep(isDone);
      if (n >= 0) { t.begin(n); this.source = 'auto'; }
    }
  }

  /** The lesson that has just been completed (reported once), or -1. Nothing new begins for `pause` seconds. */
  collect(now: number, pause = 2.4): number {
    const t = this.tracker;
    if (!t.done || t.lesson < 0) return -1;
    const lesson = t.lesson;
    this.learned = lesson;
    this.restUntil = now + pause;
    this.source = 'none';
    t.clear();
    return lesson;
  }

  /** The lesson to show as just learned, or -1. */
  celebrating(now: number): number {
    return now < this.restUntil ? this.learned : -1;
  }

  reset(): void {
    this.tracker.clear();
    this.source = 'none';
    this.learned = -1;
    this.restUntil = -Infinity;
    this.latched = -1;
  }
}

/** The small heading of a lesson card. */
export function lessonHeading(lesson: number, source: LessonSource, learned = false): string {
  const def = LESSONS[lesson];
  if (!def) return '';
  if (learned) return `Learned · ${def.title}`;
  if (source === 'auto') {
    const k = FIRST_STEPS.indexOf(lesson);
    return k >= 0 ? `First steps · ${k + 1} of ${FIRST_STEPS.length} · ${def.title}` : def.title;
  }
  return `Lesson ${lesson + 1} of ${LESSONS.length} · ${def.title}`;
}
