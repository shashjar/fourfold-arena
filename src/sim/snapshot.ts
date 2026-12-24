// Fighter snapshots: the 34-byte state a client sends for each fighter it
// simulates, and the buffer / interpolation that turns received snapshots into
// what this client displays (and tests hits against).
//
// Layout (little-endian):
//   0  f32  x              16  i16  vz × 100               27  u16  status bits (bit i = Status i)
//   4  f32  y              18  i16  yaw × 32767/π          29  u8   flags (see SNAP_*)
//   8  f32  z              20  i16  pitch × 32767/(π/2)    30  u8   move mode | action phase << 4
//  12  i16  vx × 100       22  u16  health × 10            31  u8   action slot | step << 3
//  14  i16  vy × 100       24  u8   shield                      (| body scale steps << 6)
//                                                          32  u8   charge × 255
//                          25  u8   Breath × 2.55          33  u8   teleport counter
//                          26  u8   ultimate × 2.55
//  flags: 1 grounded, 2 crouching, 4 sliding, 8 swimming, 16 guarding, 32 alive, 64 sprinting, 128 dodge frames
//  action phase: 0 none, 1 windup, 2 charge, 3 sustain, 4 recover; slot = index into SLOTS; step = 0–7

import { MoveMode, PLAYER_CROUCH_HEIGHT, PLAYER_HEIGHT } from './physics/api';
import { SNAP_BUFFER, type SimFighter, type SnapSample } from './fighter';
import type { Sim } from './sim';
import { setRemoteStatuses, statusMask } from './statuses';
import { SLOTS, SNAPSHOT_BYTES, type ActionPhase, type Slot } from './types';

export const SNAP_GROUNDED = 1;
export const SNAP_CROUCHING = 2;
export const SNAP_SLIDING = 4;
export const SNAP_SWIMMING = 8;
export const SNAP_GUARDING = 16;
export const SNAP_ALIVE = 32;
export const SNAP_SPRINTING = 64;
export const SNAP_DODGING = 128;

/** Longest time a remote fighter is carried past its newest snapshot, seconds. */
export const MAX_EXTRAPOLATION = 0.15;
/** A jump between two snapshots faster than this (m/s) is a teleport, not movement. */
const TELEPORT_SPEED = 60;
/** The displayed action follows `act` events; snapshots only correct it once those are this stale. */
const ACTION_STALE = 0.3;
/** A snapshot that disagrees with a KO / respawn event for this long wins. */
const ALIVE_FIX = 1;

/** mods.scale travels as 1 + n × SCALE_STEP, n = 0–3. */
const SCALE_STEP = 0.25;
const YAW_SCALE = 32767 / Math.PI;
const PITCH_SCALE = 32767 / (Math.PI / 2);
const PHASES: readonly (ActionPhase | null)[] = [null, 'windup', 'charge', 'sustain', 'recover'];

const view = (bytes: Uint8Array, offset: number): DataView => new DataView(bytes.buffer, bytes.byteOffset + offset, SNAPSHOT_BYTES);
const i16 = (v: number): number => (v > 32767 ? 32767 : v < -32767 ? -32767 : Math.round(v));
const u8 = (v: number): number => (v > 255 ? 255 : v > 0 ? Math.round(v) : 0);
const wrapPi = (a: number): number => {
  if (!Number.isFinite(a)) return 0;
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
};

function phaseIndex(p: ActionPhase): number {
  return p === 'windup' ? 1 : p === 'charge' ? 2 : p === 'sustain' ? 3 : 4;
}

/** Encode a fighter this client simulates. Returns the number of bytes written (SNAPSHOT_BYTES). */
export function writeSnapshot(sim: Sim, f: SimFighter, out: Uint8Array, offset: number): number {
  const dv = view(out, offset);
  const b = f.body;
  const now = sim.time;
  dv.setFloat32(0, b.pos.x, true);
  dv.setFloat32(4, b.pos.y, true);
  dv.setFloat32(8, b.pos.z, true);
  dv.setInt16(12, i16(b.vel.x * 100), true);
  dv.setInt16(14, i16(b.vel.y * 100), true);
  dv.setInt16(16, i16(b.vel.z * 100), true);
  dv.setInt16(18, i16(wrapPi(b.yaw) * YAW_SCALE), true);
  dv.setInt16(20, i16(b.pitch * PITCH_SCALE), true);
  const hp = f.hp * 10;
  dv.setUint16(22, hp > 65535 ? 65535 : hp > 0 ? Math.round(hp) : 0, true);
  dv.setUint8(24, u8(f.shield));
  dv.setUint8(25, u8(f.breath * 2.55));
  dv.setUint8(26, u8(f.ult * 2.55));
  dv.setUint16(27, statusMask(f, now), true);
  let flags = 0;
  if (b.grounded) flags |= SNAP_GROUNDED;
  if (b.crouching) flags |= SNAP_CROUCHING;
  if (b.sliding) flags |= SNAP_SLIDING;
  if (b.swimming) flags |= SNAP_SWIMMING;
  if (f.guarding) flags |= SNAP_GUARDING;
  if (f.alive) flags |= SNAP_ALIVE;
  if (b.sprinting) flags |= SNAP_SPRINTING;
  if (f.dodgeUntil > now) flags |= SNAP_DODGING;
  dv.setUint8(29, flags);
  const a = f.action;
  dv.setUint8(30, (b.mode & 15) | ((a ? phaseIndex(a.phase) : 0) << 4));
  // bits 6–7: body scale from modes (mods.scale) in quarter steps, so that others see and hit the right size
  const grow = Math.round((f.mods.scale - 1) / SCALE_STEP);
  dv.setUint8(31, (a ? SLOTS.indexOf(a.slot) | ((a.step & 7) << 3) : 0) | ((grow > 3 ? 3 : grow > 0 ? grow : 0) << 6));
  dv.setUint8(32, a ? u8(a.charge * 255) : 0);
  dv.setUint8(33, f.rt.tp & 255);
  return SNAPSHOT_BYTES;
}

/**
 * Decode a snapshot of a remote fighter that its owner took at session time `time`.
 * Vitals apply at once; the pose goes into the buffer that `updateRemotes` displays from.
 */
export function readSnapshot(sim: Sim, f: SimFighter, bytes: Uint8Array, time: number, offset: number): void {
  if (f.local || bytes.length - offset < SNAPSHOT_BYTES || !Number.isFinite(time)) return;
  const rt = f.rt;
  const snaps = rt.snaps;
  if (rt.snapCount > 0 && time <= snaps[rt.snapCount - 1].t) return; // late or repeated: the newer one already counts
  const dv = view(bytes, offset);
  const x = dv.getFloat32(0, true), y = dv.getFloat32(4, true), z = dv.getFloat32(8, true);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
  let s: SnapSample;
  if (rt.snapCount < SNAP_BUFFER) {
    s = snaps[rt.snapCount++];
  } else {
    s = snaps.shift()!;
    snaps.push(s);
  }
  s.t = time;
  s.x = x; s.y = y; s.z = z;
  s.vx = dv.getInt16(12, true) / 100;
  s.vy = dv.getInt16(14, true) / 100;
  s.vz = dv.getInt16(16, true) / 100;
  s.yaw = dv.getInt16(18, true) / YAW_SCALE;
  s.pitch = dv.getInt16(20, true) / PITCH_SCALE;
  s.flags = dv.getUint8(29);
  const modeAct = dv.getUint8(30);
  s.mode = modeAct & 15;
  s.tp = dv.getUint8(33);

  // ---- vitals ----
  const now = sim.time;
  if (time > rt.hpResAt) f.hp = dv.getUint16(22, true) / 10; // older than the last hit result: that result knows better
  f.shield = dv.getUint8(24);
  f.breath = dv.getUint8(25) / 2.55;
  f.ult = dv.getUint8(26) / 2.55;
  setRemoteStatuses(sim, f, dv.getUint16(27, true));

  const guarding = (s.flags & SNAP_GUARDING) !== 0;
  if (guarding !== f.guarding) {
    f.guarding = guarding;
    sim.events.emit('guard', { f, what: guarding ? 'up' : 'down', pos: sim.chest(f) });
  }
  f.dodgeUntil = (s.flags & SNAP_DODGING) !== 0 ? now + 0.1 : 0;
  f.mods.scale = 1 + ((dv.getUint8(31) >> 6) & 3) * SCALE_STEP;
  rt.scale = (f.def.scale ?? 1) * f.mods.scale;

  // ---- alive: KO and respawn events are authoritative; a snapshot that keeps disagreeing wins ----
  const alive = (s.flags & SNAP_ALIVE) !== 0;
  if (alive === f.alive) {
    rt.aliveFixAt = 0;
  } else if (rt.snapCount === 1 && rt.aliveFixAt === 0 && !rt.seenAliveEvent) {
    sim.setRemoteAlive(f, alive); // first sight of this fighter
  } else if (rt.aliveFixAt === 0) {
    rt.aliveFixAt = now;
  } else if (now - rt.aliveFixAt >= ALIVE_FIX) {
    rt.aliveFixAt = 0;
    sim.setRemoteAlive(f, alive);
  }

  // ---- displayed action: only when the `act` events have gone quiet ----
  if (now - rt.actAt > ACTION_STALE) {
    const phase = PHASES[(modeAct >> 4) & 7] ?? null;
    const slotStep = dv.getUint8(31);
    const slot: Slot = SLOTS[slotStep & 7];
    if (phase === null || slot === 'guard') {
      if (f.action && f.action.phase !== 'recover') f.action = null;
    } else {
      const ab = f.def.abilities[slot];
      const step = Math.min((slotStep >> 3) & 7, ab.steps.length - 1);
      const a = rt.act;
      if (f.action !== a || a.ability !== ab || a.step !== step || a.phase !== phase) {
        a.ability = ab; a.slot = slot; a.step = step; a.phase = phase; a.t = 0;
        f.action = a;
      }
      a.charge = dv.getUint8(32) / 255;
    }
  }
}

function applyFlags(f: SimFighter, flags: number, mode: number): void {
  const b = f.body;
  b.grounded = (flags & SNAP_GROUNDED) !== 0;
  b.crouching = (flags & SNAP_CROUCHING) !== 0;
  b.sliding = (flags & SNAP_SLIDING) !== 0;
  b.swimming = (flags & SNAP_SWIMMING) !== 0;
  b.sprinting = (flags & SNAP_SPRINTING) !== 0;
  b.mode = mode as MoveMode;
  b.height = b.crouching || b.sliding ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;
}

function pose(f: SimFighter, s: SnapSample, ahead: number): void {
  const b = f.body;
  b.pos.x = s.x + s.vx * ahead;
  b.pos.y = s.y + s.vy * ahead;
  b.pos.z = s.z + s.vz * ahead;
  b.vel.x = s.vx; b.vel.y = s.vy; b.vel.z = s.vz;
  b.yaw = s.yaw;
  b.pitch = s.pitch;
  applyFlags(f, s.flags, s.mode);
}

/**
 * Place a remote fighter where it was at `renderTime`: interpolated between the two
 * snapshots around it, carried along its velocity for at most MAX_EXTRAPOLATION past
 * the newest, and snapped (never glided) across teleports.
 */
export function displayRemote(f: SimFighter, renderTime: number): void {
  const rt = f.rt;
  const n = rt.snapCount;
  if (n === 0) return;
  const snaps = rt.snaps;
  const newest = snaps[n - 1];
  if (renderTime >= newest.t) {
    let ahead = renderTime - newest.t;
    if (ahead > MAX_EXTRAPOLATION) ahead = MAX_EXTRAPOLATION;
    // A fighter standing on the ground does not sink into it while we wait for news.
    pose(f, newest, ahead);
    if ((newest.flags & SNAP_GROUNDED) !== 0 && newest.vy <= 0) f.body.pos.y = newest.y;
    return;
  }
  let i = n - 2;
  while (i >= 0 && snaps[i].t > renderTime) i--;
  if (i < 0) {
    pose(f, snaps[0], 0);
    return;
  }
  const a = snaps[i], c = snaps[i + 1];
  const span = c.t - a.t;
  const dx = c.x - a.x, dy = c.y - a.y, dz = c.z - a.z;
  const jump = Math.hypot(dx, dy, dz);
  if (a.tp !== c.tp || span <= 0 || jump > TELEPORT_SPEED * span + 2) {
    pose(f, a, 0); // hold, then appear at the new place when its time comes
    return;
  }
  const k = (renderTime - a.t) / span;
  const b = f.body;
  b.pos.x = a.x + dx * k;
  b.pos.y = a.y + dy * k;
  b.pos.z = a.z + dz * k;
  b.vel.x = a.vx + (c.vx - a.vx) * k;
  b.vel.y = a.vy + (c.vy - a.vy) * k;
  b.vel.z = a.vz + (c.vz - a.vz) * k;
  b.yaw = a.yaw + wrapPi(c.yaw - a.yaw) * k;
  b.pitch = a.pitch + (c.pitch - a.pitch) * k;
  const near = k < 0.5 ? a : c;
  applyFlags(f, near.flags, near.mode);
}

/** Forget every buffered snapshot (respawn, teleport by event). */
export function clearSnapshots(f: SimFighter): void {
  f.rt.snapCount = 0;
}
