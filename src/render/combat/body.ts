// Body events: footsteps, jumps, landings, splashes, slides, dashes and slams.
// Locally simulated fighters report them through the sim's `body` event; for
// fighters simulated elsewhere the same events are read off their motion.

import { v3 } from '../../core/math';
import { MoveMode } from '../../sim/physics/api';
import { Surface } from '../../world/api';
import { hasOwnDash } from '../skins/api';
import { UP, footSound, puff, ring, setV, sfx, stamp, surfaceDust } from '../skins/util';
import type { FighterView, Stage } from './fighters';
import { FEET } from './status';

export type BodyWhat = 'jump' | 'airJump' | 'land' | 'footstep' | 'splash' | 'emerge' | 'slide' | 'slam' | 'lavaBounce' | 'dash';

const tA = v3(), tB = v3(), tC = v3();
const DOWN = v3(0, -1, 0);

const isSoft = (s: Surface): boolean => s === Surface.Sand || s === Surface.Dirt || s === Surface.Snow || s === Surface.Mud;

export function bodyEvent(st: Stage, v: FighterView, what: BodyWhat, power: number, surface: Surface): void {
  const f = v.f, b = f.body, vfx = st.vfx, audio = st.audio;
  const mine = v.firstPerson;
  const k = v.state.scale;
  const feet = v.anchor(FEET, tA);
  const wet = b.waterDepth > 0.06;
  const waterY = b.pos.y + b.waterDepth;
  const dust = surfaceDust(surface);
  switch (what) {
    case 'footstep': {
      const foot = v.nextFoot(tB);
      const vol = (mine ? 0.45 : 0.8) * (0.55 + 0.45 * power) * (b.crouching ? 0.35 : 1) * Math.min(1.5, k);
      sfx(audio, wet ? 'foot.water' : footSound(surface), mine ? null : foot, vol, (0.94 + Math.random() * 0.12) / Math.sqrt(k));
      if (wet) {
        puff(vfx, 'ripple', setV(tC, foot.x, waterY + 0.02, foot.z), 0.55 * k);
        if (power > 0.8) puff(vfx, 'droplets', setV(tC, foot.x, waterY + 0.05, foot.z), 0.6 * k, undefined, 0.5, UP);
      } else if (power > 0.8 || isSoft(surface)) {
        puff(vfx, 'dust', setV(tC, foot.x, foot.y + 0.04, foot.z), (0.3 + 0.22 * power) * k, dust, 0.35);
      }
      break;
    }
    case 'jump':
      sfx(audio, 'jump', mine ? null : feet, mine ? 0.5 : 0.8);
      if (!wet) puff(vfx, 'dust', setV(tC, feet.x, feet.y + 0.05, feet.z), 0.6 * k, dust, 0.6);
      else puff(vfx, 'splash', setV(tC, feet.x, waterY, feet.z), 0.6 * k, undefined, 0.6);
      break;
    case 'airJump':
      sfx(audio, 'jump', mine ? null : feet, mine ? 0.5 : 0.8, 1.35);
      puff(vfx, 'airPuff', feet, 0.9 * k, undefined, 1, DOWN);
      ring(vfx, feet, 0.9 * k, 0xffffff, 0.28, 1.2, 0, UP, 0);
      break;
    case 'land': {
      // power is the landing speed in m/s
      const hard = power > 9;
      const s = Math.min(2.4, 0.35 + power * 0.09) * k;
      sfx(audio, hard ? 'land.hard' : 'land.soft', mine ? null : feet, (mine ? 0.6 : 0.9) * Math.min(1, 0.4 + power * 0.06));
      if (wet) {
        puff(vfx, 'splash', setV(tC, feet.x, waterY, feet.z), s, undefined, 1);
        puff(vfx, 'ripple', setV(tC, feet.x, waterY + 0.02, feet.z), s * 1.4);
      } else if (power > 3) {
        puff(vfx, 'dustRing', setV(tC, feet.x, feet.y + 0.06, feet.z), s, dust, 0.5 + Math.min(1, power * 0.06));
        if (hard) puff(vfx, 'dust', setV(tC, feet.x, feet.y + 0.2, feet.z), s, dust, 1);
      }
      if (mine) {
        st.fx.landDip(power);
        if (hard) st.fx.shake(Math.min(0.5, power * 0.025));
      }
      break;
    }
    case 'splash': {
      // power is the vertical speed going in
      const big = power > 6;
      const s = Math.min(2.6, 0.7 + power * 0.14) * k;
      const at = setV(tC, feet.x, waterY, feet.z);
      sfx(audio, big ? 'splash.big' : 'splash.small', mine ? null : at, mine ? 0.7 : 1);
      puff(vfx, 'splash', at, s, undefined, big ? 2 : 1, UP);
      puff(vfx, 'ripple', setV(tB, at.x, at.y + 0.02, at.z), s * 1.5);
      if (big) puff(vfx, 'mist', setV(tB, at.x, at.y + 0.4, at.z), s, undefined, 1);
      break;
    }
    case 'emerge': {
      const at = setV(tC, feet.x, Math.max(feet.y, waterY) + 0.3, feet.z);
      sfx(audio, 'splash.small', mine ? null : at, mine ? 0.3 : 0.5, 1.25);
      puff(vfx, 'droplets', at, 1.1 * k, undefined, 1.2, DOWN);
      break;
    }
    case 'slide':
      puff(vfx, wet ? 'splash' : 'dust', setV(tC, feet.x, feet.y + 0.1, feet.z), 0.9 * k, wet ? undefined : dust, 1.2);
      break;
    case 'slam': {
      // power is the impact speed
      const s = Math.min(3, 0.8 + power * 0.09) * k;
      const at = setV(tC, feet.x, feet.y + 0.1, feet.z);
      sfx(audio, 'land.hard', mine ? null : at, 1.1, 0.8);
      sfx(audio, `${f.def.element}.impact.heavy`, mine ? null : at, 0.8);
      puff(vfx, 'shockDust', at, s, dust, 1.5);
      puff(vfx, 'pebbles', at, s * 0.7, undefined, 1.5, UP);
      ring(vfx, at, 2.2 * s, 0xffffff, 0.42, 1.1, 0.6, UP);
      if (!wet) stamp(vfx, 'crack', feet, 1.3 * s, 9);
      st.fx.shake(Math.min(0.9, 0.3 + power * 0.03), at);
      if (mine) st.fx.landDip(power * 0.8);
      break;
    }
    case 'lavaBounce': {
      const at = setV(tC, feet.x, feet.y + 0.2, feet.z);
      sfx(audio, 'fire.impact.heavy', mine ? null : at, 1);
      puff(vfx, 'magma', at, 1.2, undefined, 2, UP);
      puff(vfx, 'fireBurst', at, 1.2, undefined, 1);
      if (mine) st.fx.shake(0.45);
      break;
    }
    case 'dash': {
      const at = setV(tC, feet.x, feet.y + v.tall * 0.45, feet.z);
      sfx(audio, 'dash', mine ? null : at, mine ? 0.7 : 0.95);
      const sp = Math.hypot(b.vel.x, b.vel.y, b.vel.z) || 1;
      setV(tB, -b.vel.x / sp, -b.vel.y / sp, -b.vel.z / sp);
      if (!hasOwnDash(f.def.id)) puff(vfx, 'airBurst', at, 1.1 * k, undefined, mine ? 0.5 : 1, tB);
      if (b.grounded && !wet) puff(vfx, 'dust', setV(tA, feet.x, feet.y + 0.08, feet.z), 0.9 * k, dust, 1);
      if (mine) st.fx.feel.punchFov(8);
      break;
    }
    default:
      break;
  }
}

/** Per-frame: swimming strokes for everyone, and the body events of fighters simulated elsewhere. */
export function bodyMotion(st: Stage, v: FighterView, dt: number): void {
  const f = v.f, b = f.body;
  if (!f.alive || b.mode === MoveMode.Burrow) {
    v.wasGrounded = b.grounded;
    v.lastVy = b.vel.y;
    return;
  }
  const speed = Math.hypot(b.vel.x, b.vel.z);

  if (b.swimming) {
    v.swimT -= dt * (0.5 + Math.min(1.5, speed * 0.3));
    if (v.swimT <= 0) {
      v.swimT = 0.62;
      const at = setV(tA, b.pos.x, b.pos.y + b.waterDepth, b.pos.z);
      if (speed > 0.8) sfx(st.audio, 'swim', v.firstPerson ? null : at, v.firstPerson ? 0.45 : 0.7, 0.94 + Math.random() * 0.12);
      puff(st.vfx, 'ripple', setV(tB, at.x, at.y + 0.02, at.z), 0.9);
      if (speed > 2) puff(st.vfx, 'droplets', at, 0.7, undefined, 0.6, UP);
    }
  }

  if (f.local) {
    v.wasGrounded = b.grounded;
    v.lastVy = b.vel.y;
    return;
  }
  // read the events off the motion
  const surface = b.groundSurface;
  const wetNow = b.waterDepth > 0.3;
  if (wetNow !== v.wasWet) {
    v.wasWet = wetNow;
    bodyEvent(st, v, wetNow ? 'splash' : 'emerge', wetNow ? Math.abs(v.lastVy) : 1, surface);
  }
  if (b.grounded !== v.wasGrounded) {
    v.wasGrounded = b.grounded;
    if (b.grounded) {
      if (v.lastVy < -2.5) bodyEvent(st, v, 'land', -v.lastVy, surface);
    } else if (b.vel.y > 2.5 && b.mode === MoveMode.Normal) {
      bodyEvent(st, v, 'jump', 1, surface);
    }
    v.stride = 0;
  }
  if (b.grounded && !b.sliding && !b.swimming && b.mode === MoveMode.Normal && speed > 1.2) {
    v.stride += speed * dt;
    const step = b.sprinting ? 2.3 : b.crouching ? 1.2 : 1.9;
    if (v.stride >= step) {
      v.stride -= step;
      bodyEvent(st, v, 'footstep', b.sprinting ? 1 : 0.6, surface);
    }
  }
  v.lastVy = b.vel.y;
}
