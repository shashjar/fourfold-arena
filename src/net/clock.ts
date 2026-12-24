// Client-side estimate of the host clock (NTP-style), plus a per-player playback clock for interpolation.

/** Number of round-trip samples kept; the lowest-RTT one defines the offset. */
const WINDOW = 16;
/** Errors larger than this are corrected at once instead of slewed. */
const STEP_THRESHOLD_MS = 100;
/** A round trip this many times in a row far above the smoothed value is believed; fewer are treated as noise. */
const OUTLIER_RUN = 10;
/** Extra disagreement (ms) tolerated before a kept offset is declared wrong. */
const PRIOR_SLACK_MS = 5;
/** Slew rate limit: the applied offset moves at most this fraction of elapsed time. */
const MAX_SLEW = 0.01;

/**
 * Tracks `offset` such that `hostMs ≈ localMs + offset`.
 *
 * Each ping gives one sample: the host stamped its clock at some point inside our round trip, so
 * `offset = hostMs + rtt/2 - localReceiveMs`, wrong by at most half the path asymmetry. The sample with the
 * smallest round trip in the window has the least room for asymmetry, so it wins. Until `lock()` the offset
 * follows the best sample directly (the join burst); afterwards it slews toward it so game time stays smooth.
 */
export class ClockSync {
  /** Applied offset in ms. */
  offset = 0;
  /** Smoothed round trip in ms. */
  rtt = 0;
  /** Samples accepted since the last `reset()`. */
  samples = 0;

  private rtts = new Float64Array(WINDOW);
  private offs = new Float64Array(WINDOW);
  private count = 0;
  private head = 0;
  private target = 0;
  private locked = false;
  private lastUpdate = NaN;
  private outliers = 0;
  /** Slot 0 of the window holds a prior (a kept offset), not a measurement. */
  private primed = false;

  /** Offset the estimator is converging on (ms). */
  get targetOffset(): number {
    return this.target;
  }

  get isLocked(): boolean {
    return this.locked;
  }

  /**
   * Forget all samples. With `keepOffset` the applied offset, the smoothed round trip and the lock state
   * survive (used when re-syncing to a new host after migration, whose clock continues the old one), and
   * the offset stays in the window as a prior: only a sample at least as tight as the best one seen before
   * may move the clock, so an answer that sat in a queue somewhere cannot. Without `keepOffset` the next
   * sample defines the offset outright.
   */
  reset(keepOffset: boolean): void {
    let prior = -1;
    if (keepOffset && this.count > 0) {
      prior = this.rtts[0];
      for (let i = 1; i < this.count; i++) if (this.rtts[i] < prior) prior = this.rtts[i];
    }
    this.count = 0;
    this.head = 0;
    this.samples = 0;
    this.outliers = 0;
    this.primed = false;
    this.lastUpdate = NaN;
    if (!keepOffset) {
      this.offset = 0;
      this.target = 0;
      this.rtt = 0;
      this.locked = false;
    } else if (prior >= 0) {
      this.prime(prior);
    }
  }

  /**
   * Start from a clock that is already known to be about right (a host that stepped down keeps its own
   * time): `offset` is applied at once and defended like a sample with round trip `rtt`.
   */
  seed(offset: number, rtt: number): void {
    this.reset(false);
    this.offset = offset;
    this.rtt = rtt;
    this.locked = true;
    this.prime(rtt);
  }

  private prime(rtt: number): void {
    this.rtts[0] = rtt;
    this.offs[0] = this.offset;
    this.count = 1;
    this.head = 1;
    this.primed = true;
    this.target = this.offset;
  }

  /** `t1` local send time, `hostMs` the host clock when it answered, `t3` local receive time (all ms). */
  addSample(t1: number, hostMs: number, t3: number): void {
    const rtt = t3 - t1;
    if (!(rtt >= 0) || rtt > 15000 || !Number.isFinite(hostMs)) return;
    const off = hostMs + rtt / 2 - t3;
    // A sample can be wrong by half its round trip. One that disagrees with the prior by more than both
    // uncertainties allow means the prior is simply wrong (a different clock): stop defending it.
    if (this.primed && Math.abs(off - this.offs[0]) > (rtt + this.rtts[0]) / 2 + PRIOR_SLACK_MS) {
      this.rtts[0] = Infinity;
      this.primed = false;
    }
    if (this.head === 0) this.primed = false;
    this.rtts[this.head] = rtt;
    this.offs[this.head] = off;
    this.head = (this.head + 1) % WINDOW;
    if (this.count < WINDOW) this.count++;
    this.samples++;
    // Smoothed round trip: skip a run of wild outliers (answers that queued behind a stall) but follow a real change.
    if (this.rtt <= 0) this.rtt = rtt;
    else if (rtt > 3 * this.rtt + 100 && this.outliers < OUTLIER_RUN) this.outliers++;
    else {
      this.outliers = 0;
      this.rtt += 0.2 * (rtt - this.rtt);
    }

    let best = 0;
    for (let i = 1; i < this.count; i++) if (this.rtts[i] < this.rtts[best]) best = i;
    this.target = this.offs[best];
    if (!this.locked) this.offset = this.target;
  }

  /** End of the join burst: from here on corrections are slewed. */
  lock(): void {
    this.locked = true;
  }

  /** Move the applied offset toward the target. Call regularly with the local clock (ms). */
  update(localNow: number): void {
    if (!this.locked || this.count === 0) {
      if (this.count > 0) this.offset = this.target;
      this.lastUpdate = localNow;
      return;
    }
    const dt = Number.isNaN(this.lastUpdate) ? 0 : Math.max(0, localNow - this.lastUpdate);
    this.lastUpdate = localNow;
    const err = this.target - this.offset;
    if (Math.abs(err) > STEP_THRESHOLD_MS) {
      this.offset = this.target;
      return;
    }
    const max = MAX_SLEW * dt;
    this.offset += err > max ? max : err < -max ? -max : err;
  }
}

export interface PlaybackClockOptions {
  /** Expected spacing of samples in seconds (default 1/30). */
  interval?: number;
  /** Bounds for the interpolation delay in seconds (defaults 0.06 and 0.35). */
  minDelay?: number;
  maxDelay?: number;
}

/**
 * Chooses the moment in the past at which one remote player should be drawn.
 *
 * Samples are stamped with their origin time on the shared clock, so they arrive `lateness` behind `now`.
 * The playback delay tracks `lateness + 1.5 × interval + 2 × jitter`, which keeps two samples either side of
 * the render time nearly always, and the render time itself only ever speeds up or slows down by 5 %, so
 * motion never jumps when the delay estimate moves.
 */
export class PlaybackClock {
  private readonly interval: number;
  private readonly minDelay: number;
  private readonly maxDelay: number;
  private lateness = 0;
  private jitter = 0;
  private seen = 0;
  private render = NaN;

  constructor(opts: PlaybackClockOptions = {}) {
    this.interval = opts.interval ?? 1 / 30;
    this.minDelay = opts.minDelay ?? 0.06;
    this.maxDelay = opts.maxDelay ?? 0.35;
  }

  /** Current target delay behind the shared clock, in seconds. */
  get delay(): number {
    const d = this.lateness + 1.5 * this.interval + 2 * this.jitter;
    return d < this.minDelay ? this.minDelay : d > this.maxDelay ? this.maxDelay : d;
  }

  /** Record that a sample stamped `originTime` arrived when the shared clock read `now` (seconds). */
  observe(originTime: number, now: number): void {
    const late = Math.max(0, now - originTime);
    if (this.seen === 0) {
      this.lateness = late;
      this.jitter = 0;
    } else {
      const k = this.seen < 10 ? 0.3 : 0.08;
      const dev = Math.abs(late - this.lateness);
      this.lateness += k * (late - this.lateness);
      this.jitter += k * (dev - this.jitter);
    }
    this.seen++;
  }

  /** Advance by one frame and return the time to sample the player's `SnapshotBuffer` at (seconds). */
  advance(now: number, dt: number): number {
    const target = now - this.delay;
    if (Number.isNaN(this.render) || Math.abs(target - this.render) > 0.5) {
      this.render = target;
      return target;
    }
    const step = dt > 0 ? dt : 0;
    const err = target - (this.render + step);
    const maxAdjust = step * 0.05;
    this.render += step + (err > maxAdjust ? maxAdjust : err < -maxAdjust ? -maxAdjust : err);
    return this.render;
  }

  reset(): void {
    this.seen = 0;
    this.lateness = 0;
    this.jitter = 0;
    this.render = NaN;
  }
}
