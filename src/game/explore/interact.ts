// Choosing what the interact key would act on: the nearest thing within reach
// that the player is facing. Pure arithmetic.

export interface Interactable {
  x: number; y: number; z: number;
  /** Horizontal size of the thing itself, metres: reach is measured from its surface. */
  radius: number;
  /** Vertical half-extent, metres. */
  half: number;
}

/** How far from a thing's surface the player can stand and still use it. */
export const INTERACT_REACH = 2.3;
/** Half-angle in front of the player within which the centre of a thing has to lie (a thing's own width is added). */
export const INTERACT_ARC = 1.0;
/** How far below the feet a thing may lie and still be reached: standing, and afloat or in the air. */
export const REACH_BELOW = 0.6;
export const REACH_BELOW_AFLOAT = 3.2;
/** Seconds after dealing or taking damage during which no prompt is offered. */
export const FIGHT_QUIET = 4;

/**
 * Index of the interactable the player would use, or -1.
 * `feetY` is the height of the feet; `yaw` 0 faces −Z and positive turns left.
 * The winner is the one whose surface is nearest; things behind the player do not count.
 * `below` is how far under the feet still counts (a swimmer reaches down to a sunken bell).
 */
export function pickInteractable(
  list: readonly Interactable[], px: number, feetY: number, pz: number, yaw: number, reach = INTERACT_REACH, below = REACH_BELOW,
): number {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  let best = -1, bestGap = Infinity;
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    const dx = t.x - px, dz = t.z - pz;
    const d = Math.hypot(dx, dz);
    const gap = Math.max(0, d - t.radius);
    if (gap > reach || gap >= bestGap) continue;
    // between the feet and a raised hand, with a little grace
    if (feetY + 2.6 < t.y - t.half || feetY - below > t.y + t.half) continue;
    if (d > t.radius * 0.5 + 0.05) {
      const arc = Math.min(Math.PI, INTERACT_ARC + Math.atan2(t.radius, d));
      if ((dx * fx + dz * fz) / d < Math.cos(arc)) continue;
    }
    best = i;
    bestGap = gap;
  }
  return best;
}

/** True while the player counts as fighting: hurt, or having hurt somebody, in the last few seconds. */
export function inFight(now: number, lastHurtAt: number, lastDealtAt: number, quiet = FIGHT_QUIET): boolean {
  return now - lastHurtAt < quiet || now - lastDealtAt < quiet;
}
