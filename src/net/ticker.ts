// A timer that keeps firing while the tab is hidden.
//
// Browsers stop requestAnimationFrame and clamp main-thread timers to about one per second in background
// tabs, which would freeze a host's relaying and every client's heartbeats. Timers inside a Worker are not
// clamped, so one shared Worker posts a message every few milliseconds and subscribers run off that.
// Where Workers are unavailable (Node, restrictive CSP) it falls back to setInterval.

type Sub = { fn: () => void; interval: number; last: number };

const BASE_MS = 25;
const subs = new Set<Sub>();
let stopSource: (() => void) | null = null;

const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const fire = (): void => {
  const t = nowMs();
  for (const s of [...subs]) {
    if (t - s.last >= s.interval - 1) {
      s.last = t;
      try {
        s.fn();
      } catch (err) {
        console.error('[net] ticker subscriber threw', err);
      }
    }
  }
};

const startSource = (): (() => void) => {
  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      const url = URL.createObjectURL(new Blob([`setInterval(function(){postMessage(0)},${BASE_MS});`], { type: 'text/javascript' }));
      const worker = new Worker(url);
      let fallback: ReturnType<typeof setInterval> | null = null;
      worker.onmessage = fire;
      worker.onerror = () => {
        // The worker could not start (CSP); keep going on the main thread.
        if (!fallback) fallback = setInterval(fire, BASE_MS);
      };
      return () => {
        worker.terminate();
        URL.revokeObjectURL(url);
        if (fallback) clearInterval(fallback);
      };
    } catch {
      // fall through to the main-thread timer
    }
  }
  const timer = setInterval(fire, BASE_MS);
  (timer as { unref?: () => void }).unref?.();
  return () => clearInterval(timer);
};

/**
 * Call `fn` roughly every `intervalMs` (minimum and granularity 25 ms), including while the tab is hidden.
 * Returns a function that stops it. The game layer can use this to keep a host's simulation alive in the background.
 */
export const startBackgroundTicker = (fn: () => void, intervalMs = BASE_MS): (() => void) => {
  const sub: Sub = { fn, interval: Math.max(BASE_MS, intervalMs), last: nowMs() };
  subs.add(sub);
  if (!stopSource) stopSource = startSource();
  return () => {
    subs.delete(sub);
    if (subs.size === 0 && stopSource) {
      stopSource();
      stopSource = null;
    }
  };
};
