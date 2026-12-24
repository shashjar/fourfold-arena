// Voice bookkeeping that needs no Web Audio: stealing policy, distance model,
// per-id rate limiting. Kept pure so it can be unit-tested.

export interface VoiceInfo {
  /** Estimated audible level (linear, already scaled by distance and priority). */
  level: number;
  start: number;
  end: number;
}

/** How audible a voice still is: it fades from its level toward a quarter of it over its life. */
export const audibility = (v: VoiceInfo, now: number): number => {
  const life = v.end - v.start;
  const p = life > 0 ? Math.min(1, Math.max(0, (now - v.start) / life)) : 1;
  return v.level * (1 - 0.75 * p);
};

/**
 * Choose the voice to cut when the pool is full: the least audible one, the
 * oldest among equals. Returns -1 when the incoming sound is itself quieter
 * than everything playing, in which case it is the one to drop.
 */
export function pickSteal(voices: readonly VoiceInfo[], now: number, incoming: number): number {
  let best = -1, bestScore = Infinity, bestStart = Infinity;
  for (let i = 0; i < voices.length; i++) {
    const v = voices[i];
    const s = audibility(v, now);
    if (s < bestScore - 1e-9 || (Math.abs(s - bestScore) <= 1e-9 && v.start < bestStart)) {
      best = i; bestScore = s; bestStart = v.start;
    }
  }
  return best >= 0 && bestScore <= incoming ? best : -1;
}

/** Gain of the inverse distance model PannerNode uses (rolloff 1). */
export const distanceGain = (distance: number, ref: number): number => ref / (ref + Math.max(0, distance - ref));

/** Air absorption: the low-pass cutoff for a sound heard from `distance` metres. */
export const airCutoff = (distance: number, ref: number): number => {
  const f = 20000 / (1 + Math.max(0, distance - ref) / (ref * 6));
  return f < 1200 ? 1200 : f;
};

/** Allows a few plays of the same id in a short window and refuses the rest. */
export class RateLimiter {
  private readonly last = new Map<string, { t: number; n: number }>();
  constructor(private readonly window = 0.03, private readonly max = 2) {}
  allow(id: string, now: number): boolean {
    const e = this.last.get(id);
    if (!e || now - e.t > this.window || now < e.t) {
      this.last.set(id, { t: now, n: 1 });
      return true;
    }
    if (e.n >= this.max) return false;
    e.n++;
    return true;
  }
}
