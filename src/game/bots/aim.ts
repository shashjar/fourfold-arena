// Aim maths for bots: lobbed shots, intercept times and smooth turning.

const TAU = Math.PI * 2;

/** Wrap an angle to (−π, π]. */
export function wrapPi(a: number): number {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

/**
 * Pitch (radians, up positive) that lands a projectile of launch speed `speed` under gravity
 * `gravity` on a point `dist` metres away horizontally and `rise` metres above the muzzle.
 * Uses the flatter of the two arcs. Out of reach: the pitch of greatest range (45° on the flat).
 */
export function lobPitch(dist: number, rise: number, speed: number, gravity: number): number {
  if (!(dist > 1e-3)) return rise > 0 ? 1.2 : -1.2;
  if (!(gravity > 1e-6) || !(speed > 1e-6)) return Math.atan2(rise, dist);
  const s2 = speed * speed;
  const disc = s2 * s2 - gravity * (gravity * dist * dist + 2 * rise * s2);
  if (disc < 0) return Math.PI / 4 + 0.5 * Math.atan2(rise, dist);
  return Math.atan2(s2 - Math.sqrt(disc), gravity * dist);
}

/** Seconds a lobbed projectile takes to cover `dist` metres horizontally when launched at `pitch`. */
export function lobTime(dist: number, pitch: number, speed: number): number {
  const h = speed * Math.cos(pitch);
  return h > 1e-3 ? dist / h : 0;
}

/** Result slot of `smoothAngle` (no allocation): the new angle and its angular velocity. */
export const smoothOut = { value: 0, vel: 0 };

/**
 * Critically damped turn of `current` toward `target` (angles in radians, shortest way round).
 * `smoothTime` is roughly the time to get there; `maxRate` caps the turning speed.
 * Never overshoots. Writes the result to `smoothOut`.
 */
export function smoothAngle(current: number, target: number, vel: number, smoothTime: number, maxRate: number, dt: number): void {
  const st = smoothTime > 1e-4 ? smoothTime : 1e-4;
  const omega = 2 / st;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  let change = -wrapPi(target - current); // current − target, the short way
  const goal = current - change;
  const maxChange = maxRate * st;
  if (change > maxChange) change = maxChange; else if (change < -maxChange) change = -maxChange;
  const aimed = current - change;
  const temp = (vel + omega * change) * dt;
  let v = (vel - omega * temp) * exp;
  let out = aimed + (change + temp) * exp;
  // no overshoot
  if ((goal - current > 0) === (out > goal)) {
    out = goal;
    v = 0;
  }
  smoothOut.value = out;
  smoothOut.vel = v;
}
