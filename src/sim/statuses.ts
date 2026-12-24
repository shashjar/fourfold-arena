// Statuses: timed flags on a fighter, with the hard-control cap and immunity
// and the Burning ↔ Soaked cancellation. Only the owner of a fighter applies
// statuses to it; remote fighters mirror the bits carried by snapshots.

import { MoveMode } from './physics/api';
import { interruptAction } from './actions';
import type { SimFighter } from './fighter';
import type { Sim } from './sim';
import { Status, STATUS_COUNT, TUNING, type Fighter } from './types';

/** Statuses a fighter may give to an ally (everything else has to arrive through a hit). */
export const HELPFUL: readonly boolean[] = [
  false, false, false, false, false, false, false, false, false, false, true, true, true, true,
];
const HARD: readonly boolean[] = [
  false, false, false, true, true, true, false, false, false, true, false, false, false, false,
];
/** Magnitude used when a status is applied without one. */
export const DEFAULT_MAG: readonly number[] = [
  5, // Burning: damage per second
  0, // Soaked
  0.25, // Chilled: slow fraction
  0, // Frozen
  0, // Rooted
  0, // Shocked
  6, // Blinded: visible metres
  0.3, // Slowed: fraction
  0, // Hushed
  0, // Launched
  0.25, // Hasted: fraction
  0.3, // Fortified: fraction
  0, // Invulnerable
  0.25, // Empowered: fraction
];
/** Remote statuses have no known end: they stay until a snapshot clears them. */
const REMOTE_UNTIL = 1e12;

export const isHardControl = (s: Status): boolean => HARD[s] === true;

export function statusOn(f: Fighter, s: Status, now: number): boolean {
  return f.statuses[s].until > now;
}

/** Magnitude of an active status, 0 when it is not active. */
export function statusMag(f: Fighter, s: Status, now: number): number {
  const st = f.statuses[s];
  return st.until > now ? st.mag : 0;
}

/** Bit i is set when status i is active. */
export function statusMask(f: Fighter, now: number): number {
  let m = 0;
  const st = f.statuses;
  for (let i = 0; i < STATUS_COUNT; i++) if (st[i].until > now) m |= 1 << i;
  return m;
}

function started(sim: Sim, f: SimFighter, s: Status): void {
  if (s === Status.Frozen) {
    interruptAction(sim, f, true);
    sim.ctl.setMode(f.body, MoveMode.Locked, 0);
  } else if (s === Status.Shocked) {
    interruptAction(sim, f, true);
  } else if (s === Status.Rooted) {
    const b = f.body;
    if (b.mode === MoveMode.Dash || b.mode === MoveMode.Surf) sim.ctl.setMode(b, MoveMode.Normal, 0);
    b.vel.x = 0; b.vel.z = 0;
  }
  sim.events.emit('status', { f, status: s, on: true });
}

function ended(sim: Sim, f: SimFighter, s: Status): void {
  if (s === Status.Frozen && f.alive && f.body.mode === MoveMode.Locked) sim.ctl.setMode(f.body, MoveMode.Normal, 0);
  sim.events.emit('status', { f, status: s, on: false });
}

/**
 * Apply a status to a local fighter. Returns false when it was refused
 * (dead, invulnerable, hard-control immunity, or cancelled against its opposite).
 */
export function applyStatus(sim: Sim, f: SimFighter, s: Status, dur: number, mag: number | undefined, src: number): boolean {
  if (!f.alive || !(dur > 0) || s < 0 || s >= STATUS_COUNT) return false;
  const now = sim.time;
  const list = f.statuses;
  if (!HELPFUL[s] && list[Status.Invulnerable].until > now) return false;
  // Fire and water cancel each other out.
  if (s === Status.Burning && list[Status.Soaked].until > now) { removeStatus(sim, f, Status.Soaked); return false; }
  if (s === Status.Soaked && list[Status.Burning].until > now) { removeStatus(sim, f, Status.Burning); return false; }
  if (s === Status.Soaked && sim.env.heat > 0) dur *= 1 - 0.5 * Math.min(1, sim.env.heat);
  const m = mag === undefined ? DEFAULT_MAG[s] : mag;
  const st = list[s];
  const wasOn = st.until > now;
  if (HARD[s]) {
    if (now < f.ccImmuneUntil) return false;
    const rt = f.rt;
    if (!rt.ccActive) { rt.ccActive = true; rt.ccStart = now; }
    const until = Math.min(now + dur, rt.ccStart + TUNING.hardCcMax);
    if (until <= now) return false;
    if (until > st.until) st.until = until;
    st.mag = m;
    st.src = src;
  } else {
    const until = now + dur;
    if (until > st.until) st.until = until;
    st.mag = wasOn ? Math.max(st.mag, m) : m;
    st.src = src;
  }
  if (!wasOn) started(sim, f, s);
  return true;
}

export function removeStatus(sim: Sim, f: SimFighter, s: Status): boolean {
  const st = f.statuses[s];
  if (st.until <= sim.time) { st.until = 0; return false; }
  st.until = 0;
  ended(sim, f, s);
  return true;
}

export function clearAllStatuses(sim: Sim, f: SimFighter): void {
  for (let i = 0; i < STATUS_COUNT; i++) removeStatus(sim, f, i as Status);
  f.rt.ccActive = false;
}

/** Expire statuses, run Burning, and start hard-control immunity when the last hard control ends. */
export function tickStatuses(sim: Sim, f: SimFighter, dt: number): void {
  const now = sim.time;
  const list = f.statuses;
  let hard = false;
  for (let i = 0; i < STATUS_COUNT; i++) {
    const st = list[i];
    if (st.until === 0) continue;
    if (st.until <= now) { st.until = 0; ended(sim, f, i as Status); } else if (HARD[i]) hard = true;
  }
  const rt = f.rt;
  if (rt.ccActive && !hard) {
    rt.ccActive = false;
    f.ccImmuneUntil = now + TUNING.hardCcImmunity;
  }
  const burn = list[Status.Burning];
  if (burn.until > now) {
    f.stats.burnTime += dt;
    // fire with no fighter behind it was lit by lava
    sim.worldHurt(f, burn.mag * dt, 'fire', burn.src < 0 ? 'lava' : 'burn', burn.src);
  }
  if (list[Status.Frozen].until > now) f.stats.frozenTime += dt;
}

/** Mirror the status bits of a snapshot onto a remote fighter. */
export function setRemoteStatuses(sim: Sim, f: SimFighter, bits: number): void {
  const prev = f.rt.statusMask;
  if (prev === bits) return;
  f.rt.statusMask = bits;
  const list = f.statuses;
  for (let i = 0; i < STATUS_COUNT; i++) {
    const on = (bits & (1 << i)) !== 0;
    const was = (prev & (1 << i)) !== 0;
    if (on === was) continue;
    list[i].until = on ? REMOTE_UNTIL : 0;
    if (on) { list[i].mag = DEFAULT_MAG[i]; list[i].src = -1; }
    sim.events.emit('status', { f, status: i as Status, on });
  }
}
