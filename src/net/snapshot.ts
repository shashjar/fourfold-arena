// Time-ordered buffer of remote state samples with interpolation and bounded extrapolation.

export interface SnapshotBufferOptions {
  /** Samples kept (default 32, about one second at 30 Hz). */
  capacity?: number;
  /** Longest time to extrapolate past the newest sample before holding, in seconds (default 0.12). */
  maxExtrapolation?: number;
  /** If the two newest samples are further apart than this, hold instead of extrapolating (default 0.25 s). */
  maxExtrapolationGap?: number;
}

/** How the most recent `sample()` call produced its result. */
export type SampleMode = 'empty' | 'interpolated' | 'extrapolated' | 'held';

/**
 * Stores `(time, value)` samples for one remote player and answers "what did it look like at time T".
 *
 * - Between two samples: `lerp(a, b, t)` with `t` in [0, 1].
 * - Before the oldest sample: the oldest value.
 * - After the newest: `lerp(prev, newest, t)` with `t > 1`, for at most `maxExtrapolation` seconds, then it
 *   holds at that limit. With a single sample, or when the last two are too far apart to trust a velocity,
 *   it holds the newest value.
 *
 * Values are stored by reference; hand over a fresh object per push. `lerp` must write into and return `out`
 * and must accept `t` slightly above 1.
 */
export class SnapshotBuffer<T> {
  /** Result kind of the last `sample()` call. */
  lastMode: SampleMode = 'empty';

  private readonly capacity: number;
  private readonly maxExtrapolation: number;
  private readonly maxGap: number;
  private times: number[] = [];
  private values: T[] = [];

  constructor(opts: SnapshotBufferOptions = {}) {
    this.capacity = Math.max(2, opts.capacity ?? 32);
    this.maxExtrapolation = opts.maxExtrapolation ?? 0.12;
    this.maxGap = opts.maxExtrapolationGap ?? 0.25;
  }

  get size(): number {
    return this.times.length;
  }

  /** Time of the newest sample, or -Infinity when empty. */
  get newestTime(): number {
    return this.times.length > 0 ? this.times[this.times.length - 1] : -Infinity;
  }

  /** Time of the oldest sample, or Infinity when empty. */
  get oldestTime(): number {
    return this.times.length > 0 ? this.times[0] : Infinity;
  }

  /** Newest value, or undefined when empty. */
  get newest(): T | undefined {
    return this.values[this.values.length - 1];
  }

  /** Insert a sample. Out-of-order arrivals are placed correctly; a repeated time replaces the old value. */
  push(time: number, value: T): void {
    if (!Number.isFinite(time)) return;
    const times = this.times;
    const values = this.values;
    let i = times.length;
    while (i > 0 && times[i - 1] > time) i--;
    if (i > 0 && times[i - 1] === time) {
      values[i - 1] = value;
      return;
    }
    if (i === 0 && times.length >= this.capacity) return; // older than everything we keep
    times.splice(i, 0, time);
    values.splice(i, 0, value);
    if (times.length > this.capacity) {
      times.shift();
      values.shift();
    }
  }

  /**
   * Write the state at `time` into `out`. Returns false (leaving `out` untouched) only when the buffer is empty.
   */
  sample(time: number, lerp: (a: T, b: T, t: number, out: T) => T, out: T): boolean {
    const times = this.times;
    const values = this.values;
    const n = times.length;
    if (n === 0) {
      this.lastMode = 'empty';
      return false;
    }
    const newest = times[n - 1];
    if (time >= newest) {
      if (n === 1 || time === newest) {
        lerp(values[n - 1], values[n - 1], 0, out);
        this.lastMode = time === newest ? 'interpolated' : 'held';
        return true;
      }
      const span = newest - times[n - 2];
      if (span <= 0 || span > this.maxGap) {
        lerp(values[n - 1], values[n - 1], 0, out);
        this.lastMode = 'held';
        return true;
      }
      const over = time - newest;
      const limited = over > this.maxExtrapolation + 1e-9;
      lerp(values[n - 2], values[n - 1], 1 + (limited ? this.maxExtrapolation : over) / span, out);
      this.lastMode = limited ? 'held' : 'extrapolated';
      return true;
    }
    if (time <= times[0]) {
      lerp(values[0], values[0], 0, out);
      this.lastMode = 'held';
      return true;
    }
    // Samples are few and queries are near the newest end, so scan backwards.
    let i = n - 2;
    while (i > 0 && times[i] > time) i--;
    const t0 = times[i];
    const t1 = times[i + 1];
    lerp(values[i], values[i + 1], t1 > t0 ? (time - t0) / (t1 - t0) : 0, out);
    this.lastMode = 'interpolated';
    return true;
  }

  /** Drop samples older than `time`, always keeping the last one before it so interpolation still works. */
  prune(time: number): void {
    const times = this.times;
    let drop = 0;
    while (drop < times.length - 1 && times[drop + 1] <= time) drop++;
    if (drop > 0) {
      times.splice(0, drop);
      this.values.splice(0, drop);
    }
  }

  clear(): void {
    this.times.length = 0;
    this.values.length = 0;
    this.lastMode = 'empty';
  }
}
