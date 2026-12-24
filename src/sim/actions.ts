// The action state machine: what every button does (docs/DESIGN.md §3).
//
//  - Left mouse: a press throws the next strike of the chain at once. Still held
//    at TUNING.heavyHoldThreshold, the strike is abandoned before its release and
//    becomes the heavy's charge (timed from the press). A strike whose wind-up is
//    shorter than the threshold waits for the button to come up, so a hold is
//    always a heavy and a click is always a strike, with no delay added.
//  - Right mouse: a press opens the Turn window and raises guard after
//    TUNING.guardRaise. Let go before the window closes without catching
//    anything and it is a whiff (lock-out).
//  - Everything else: cooldowns with charges, Breath, wind-up → release →
//    (sustain) → recovery, with presses buffered for TUNING.inputBuffer.
//
// Costs (cooldown charge, Breath, the ultimate meter) are paid at release, so an
// interrupted wind-up costs nothing.

import { maxCharges, type SimFighter } from './fighter';
import type { Sim } from './sim';
import { Status, TUNING, type AbilityDef, type Slot } from './types';

/** Idle time after which the strike chain starts over. */
export const CHAIN_RESET = 0.9;
/** A fully charged hold releases by itself this long after reaching full charge. */
export const HOLD_GRACE = 0.6;
/** Seconds a melee attacker is staggered when their blow is Turned. */
export const TURN_STAGGER = 0.6;

type AbilitySlot = Exclude<Slot, 'guard'>;
const ABILITY_SLOTS: readonly AbilitySlot[] = ['strike', 'heavy', 'signature', 'tech1', 'tech2', 'mobility', 'ultimate'];
type DenyReason = 'cooldown' | 'breath' | 'ult' | 'hushed' | 'ground' | 'stagger';

function slotHeld(f: SimFighter, slot: Slot): boolean {
  const it = f.intent;
  switch (slot) {
    case 'strike': case 'heavy': return it.strike;
    case 'guard': return it.guard;
    case 'signature': return it.signature;
    case 'tech1': return it.tech1;
    case 'tech2': return it.tech2;
    case 'mobility': return it.mobility;
    default: return it.ultimate;
  }
}

/** Frozen, Shocked or staggered: no action can start and the current one is interrupted. */
export function cannotAct(sim: Sim, f: SimFighter): boolean {
  const now = sim.time;
  return now < f.staggerUntil || f.statuses[Status.Frozen].until > now || f.statuses[Status.Shocked].until > now;
}

function lockRemaining(sim: Sim, f: SimFighter): number {
  return Math.max(f.staggerUntil, f.statuses[Status.Frozen].until, f.statuses[Status.Shocked].until) - sim.time;
}

function announce(sim: Sim, f: SimFighter, ab: AbilityDef, step: number, phase: 'windup' | 'release' | 'sustainEnd' | 'cancel', charge: number): void {
  sim.events.emit('action', { f, ability: ab, step, phase, charge, pose: ab.steps[step].pose });
  sim.net.send({ t: 'act', f: f.id, ab: ab.id, st: step, ph: phase, c: charge }, 'all');
}

function guardEvent(sim: Sim, f: SimFighter, what: 'up' | 'down' | 'whiff'): void {
  const pos = sim.chest(f);
  sim.events.emit('guard', { f, what, pos });
  if (what === 'whiff') sim.net.send({ t: 'guard', f: f.id, w: 'whiff', p: [pos.x, pos.y, pos.z] }, 'all');
}

/** Lower the guard and close any Turn window without a whiff. */
export function dropGuard(sim: Sim, f: SimFighter): void {
  const rt = f.rt;
  rt.guardHeld = false;
  rt.turnPending = false;
  f.turnUntil = 0;
  if (f.guarding) {
    f.guarding = false;
    guardEvent(sim, f, 'down');
  }
}

function endSustain(sim: Sim, f: SimFighter, interrupted: boolean): void {
  const a = f.action;
  if (!a) return;
  const ab = a.ability;
  const step = a.step;
  a.phase = 'recover';
  a.t = 0;
  if (interrupted) f.action = null;
  const end = ab.sustain && ab.sustain.end;
  if (end) {
    try { end(sim, f, interrupted); } catch (err) { console.error(`[sim] ${ab.id} sustain.end threw`, err); }
  }
  announce(sim, f, ab, step, 'sustainEnd', a.charge);
}

/** End every background sustain (KO, fighter change). */
export function endBackground(sim: Sim, f: SimFighter): void {
  const bg = f.rt.bg;
  while (bg.length > 0) {
    const b = bg.pop()!;
    const end = b.ability.sustain && b.ability.sustain.end;
    if (end) {
      try { end(sim, f, true); } catch (err) { console.error(`[sim] ${b.ability.id} sustain.end threw`, err); }
    }
    announce(sim, f, b.ability, b.ability.steps.length - 1, 'sustainEnd', 0);
  }
}

/** Stop whatever the fighter is doing (stagger, freeze, KO). */
export function interruptAction(sim: Sim, f: SimFighter, guardToo: boolean): void {
  const rt = f.rt;
  const a = f.action;
  if (a) {
    if (a.phase === 'sustain') endSustain(sim, f, true);
    else if (a.phase === 'windup' || a.phase === 'charge') announce(sim, f, a.ability, a.step, 'cancel', a.charge);
    f.action = null;
  }
  rt.strikeHold = false;
  rt.actHeld = false;
  if (guardToo) dropGuard(sim, f);
}

function denyReason(sim: Sim, f: SimFighter, slot: AbilitySlot, ab: AbilityDef): DenyReason | null {
  const now = sim.time;
  if (slot !== 'strike' && slot !== 'heavy' && slot !== 'mobility' && f.statuses[Status.Hushed].until > now) return 'hushed';
  if (slot === 'ultimate' && f.ult < 100) return 'ult';
  if (f.slots[slot].charges <= 0) return 'cooldown';
  // Strikes and heavies are never refused for Breath: you can always attack.
  if (slot !== 'strike' && slot !== 'heavy' && ab.breath !== undefined && f.breath < ab.breath) return 'breath';
  if (ab.needsGround && !f.body.grounded) return 'ground';
  if (ab.canUse) {
    let ok = false;
    try { ok = ab.canUse(sim, f); } catch (err) { console.error(`[sim] ${ab.id} canUse threw`, err); }
    if (!ok) return 'cooldown';
  }
  return null;
}

function busy(sim: Sim, f: SimFighter, slot: Slot): boolean {
  const rt = f.rt;
  if (sim.time < rt.lockUntil) return true;
  if (rt.guardHeld || rt.turnPending) return slot !== 'mobility';
  const a = f.action;
  if (!a) return false;
  // Only mobility (and guard, handled apart) may cut a strike's recovery short.
  if (a.phase === 'recover') return !(a.slot === 'strike' && slot === 'mobility');
  return true;
}

function buffer(f: SimFighter, slot: Slot, now: number): void {
  f.rt.bufSlot = slot;
  f.rt.bufAt = now;
}

function startAction(sim: Sim, f: SimFighter, slot: AbilitySlot, ab: AbilityDef): void {
  const rt = f.rt;
  if (rt.guardHeld || rt.turnPending || f.guarding) dropGuard(sim, f);
  const a = rt.act;
  a.ability = ab;
  a.slot = slot;
  a.step = slot === 'strike' ? f.chain % ab.steps.length : 0;
  a.phase = ab.hold ? 'charge' : 'windup';
  a.t = 0;
  a.charge = 0;
  f.action = a;
  rt.bufSlot = null;
  rt.actHeld = slotHeld(f, slot);
  if (slot === 'strike') {
    rt.strikeHold = f.intent.strike;
    rt.holdT = 0;
  }
  if (ab.start) {
    try { ab.start(sim, f); } catch (err) { console.error(`[sim] ${ab.id} start threw`, err); }
  }
  announce(sim, f, ab, a.step, 'windup', 0);
}

function pressGuard(sim: Sim, f: SimFighter, fromBuffer: boolean): void {
  const rt = f.rt, now = sim.time;
  if (now < rt.lockUntil || rt.turnPending || rt.guardHeld) {
    if (!fromBuffer) buffer(f, 'guard', now);
    return;
  }
  const a = f.action;
  if (a) {
    if (a.phase === 'recover' && a.slot === 'strike') {
      f.action = null;
    } else {
      if (!fromBuffer) buffer(f, 'guard', now);
      return;
    }
  }
  rt.bufSlot = null;
  rt.guardHeld = f.intent.guard;
  rt.guardPressAt = now;
  rt.turnCaught = false;
  if (f.breath >= TUNING.turnBreath) {
    sim.spendBreath(f, TUNING.turnBreath);
    f.turnUntil = now + TUNING.turnWindow;
    rt.turnPending = true;
  } else {
    // Too winded to Turn: the guard still comes up if the button stays down.
    f.turnUntil = 0;
    rt.turnPending = false;
    if (!rt.guardHeld) sim.events.emit('denied', { f, slot: 'guard', why: 'breath' });
  }
}

function press(sim: Sim, f: SimFighter, slot: Slot, fromBuffer: boolean): void {
  const now = sim.time;
  if (cannotAct(sim, f)) {
    if (fromBuffer) return;
    if (lockRemaining(sim, f) <= TUNING.inputBuffer) buffer(f, slot, now);
    else sim.events.emit('denied', { f, slot, why: 'stagger' });
    return;
  }
  if (slot === 'guard') {
    pressGuard(sim, f, fromBuffer);
    return;
  }
  const s = slot as AbilitySlot;
  const ab = f.def.abilities[s];
  const why = denyReason(sim, f, s, ab);
  if (why) {
    if (f.rt.bufSlot === slot) f.rt.bufSlot = null;
    sim.events.emit('denied', { f, slot, why });
    return;
  }
  if (busy(sim, f, slot)) {
    if (!fromBuffer) buffer(f, slot, now);
    return;
  }
  startAction(sim, f, s, ab);
}

function spendCharge(sim: Sim, f: SimFighter, slot: AbilitySlot, ab: AbilityDef): void {
  const cd = ab.cooldown * f.mods.cooldown;
  if (!(cd > 0)) return;
  const s = f.slots[slot];
  if (s.charges > 0) s.charges--;
  if (s.readyAt === 0) s.readyAt = sim.time + cd;
}

/** Recharge stored uses and clear the guard lock-out. */
export function tickCooldowns(sim: Sim, f: SimFighter): void {
  const now = sim.time;
  const slots = f.slots;
  for (let i = 0; i < ABILITY_SLOTS.length; i++) {
    const slot = ABILITY_SLOTS[i];
    const s = slots[slot];
    if (s.readyAt === 0 || now < s.readyAt) continue;
    const max = maxCharges(f.def, slot);
    if (s.charges < max) s.charges++;
    if (s.charges < max) {
      const cd = f.def.abilities[slot].cooldown * f.mods.cooldown;
      s.readyAt = cd > 0 ? s.readyAt + cd : 0;
      if (s.readyAt === 0) s.charges = max;
    } else {
      s.readyAt = 0;
    }
  }
  const g = slots.guard;
  if (g.readyAt > 0 && now >= g.readyAt) g.readyAt = 0;
}

function release(sim: Sim, f: SimFighter): void {
  const rt = f.rt;
  const a = f.action!;
  const ab = a.ability, slot = a.slot as AbilitySlot;
  const st = ab.steps[a.step];
  const isStrike = slot === 'strike';
  let mul = 1;
  if (isStrike || a.step === 0) {
    spendCharge(sim, f, slot, ab);
    const cost = ab.breath !== undefined ? ab.breath : isStrike ? TUNING.strikeBreath : slot === 'heavy' ? TUNING.heavyBreath : 0;
    // Winded: at zero Breath strikes still come out, at reduced strength.
    if (isStrike && f.breath <= 0) mul = TUNING.windedStrikeMul;
    if (cost > 0) sim.spendBreath(f, cost);
    if (slot === 'ultimate') {
      f.ult = 0;
      rt.ultReadySent = false;
      f.stats.ultsUsed++;
    }
  }
  if (isStrike) f.chain = (a.step + 1) % ab.steps.length;
  const charge = a.charge;
  const step = a.step;
  const last = isStrike || step === ab.steps.length - 1;
  const sus = ab.sustain;
  a.phase = sus && last && !sus.background ? 'sustain' : 'recover';
  a.t = 0;
  if (sus && last && sus.background) {
    let found = false;
    for (let i = 0; i < rt.bg.length; i++) if (rt.bg[i].ability === ab) { rt.bg[i].t = 0; found = true; }
    if (!found) rt.bg.push({ ability: ab, t: 0 });
  }
  announce(sim, f, ab, step, 'release', charge);
  const prevF = sim.releaseFighter, prevMul = sim.releaseMul, prevAb = sim.releaseAbility;
  sim.releaseFighter = f;
  sim.releaseMul = mul;
  sim.releaseAbility = ab.id;
  try {
    st.release(sim, f, charge);
  } catch (err) {
    console.error(`[sim] ${ab.id} release threw`, err);
  } finally {
    sim.releaseFighter = prevF;
    sim.releaseMul = prevMul;
    sim.releaseAbility = prevAb;
  }
}

/** The strike was still held at the threshold: it becomes the heavy's charge. Returns false if the heavy is unavailable. */
function strikeToHeavy(sim: Sim, f: SimFighter): boolean {
  const rt = f.rt;
  const a = f.action!;
  const hv = f.def.abilities.heavy;
  const why = denyReason(sim, f, 'heavy', hv);
  if (why) {
    rt.strikeHold = false; // the strike goes ahead instead
    sim.events.emit('denied', { f, slot: 'heavy', why });
    return false;
  }
  announce(sim, f, a.ability, a.step, 'cancel', 0);
  a.ability = hv;
  a.slot = 'heavy';
  a.step = 0;
  a.phase = hv.hold ? 'charge' : 'windup';
  a.t = rt.holdT; // the charge counts from the press
  a.charge = 0;
  rt.actHeld = true;
  if (hv.start) {
    try { hv.start(sim, f); } catch (err) { console.error(`[sim] ${hv.id} start threw`, err); }
  }
  announce(sim, f, hv, 0, 'windup', 0);
  return true;
}

function tickAction(sim: Sim, f: SimFighter, dt: number): void {
  const a = f.action;
  if (!a) return;
  const rt = f.rt;
  const ab = a.ability;
  const st = ab.steps[a.step];
  const hasteMag = f.statuses[Status.Hasted].until > sim.time ? f.statuses[Status.Hasted].mag : 0;
  const rate = 1 + hasteMag;
  if (a.slot === 'strike') rt.chainAt = sim.time;
  switch (a.phase) {
    case 'windup': {
      a.t += dt * rate;
      if (a.slot === 'strike') {
        rt.holdT += dt;
        if (rt.strikeHold && rt.holdT >= TUNING.heavyHoldThreshold - 1e-9) {
          if (strikeToHeavy(sim, f)) break;
        }
        if (a.t >= st.windup - 1e-9 && !rt.strikeHold) release(sim, f);
      } else if (a.t >= st.windup - 1e-9) {
        release(sim, f);
      }
      break;
    }
    case 'charge': {
      a.t += dt * rate;
      const min = st.windup;
      const max = ab.hold ? ab.hold.max : min;
      a.charge = max > min ? Math.min(1, Math.max(0, (a.t - min) / (max - min))) : a.t >= min ? 1 : 0;
      const held = a.slot === 'heavy' ? rt.strikeHold : rt.actHeld;
      if (a.t >= min - 1e-9 && (!held || a.t >= max + HOLD_GRACE)) release(sim, f);
      break;
    }
    case 'sustain': {
      a.t += dt;
      const sus = ab.sustain!;
      if (sus.tick) {
        try { sus.tick(sim, f, dt, a.t); } catch (err) { console.error(`[sim] ${ab.id} sustain.tick threw`, err); }
      }
      if (f.action !== a || a.phase !== 'sustain') break; // the tick ended it
      if (a.t >= sus.duration - 1e-9 || (sus.cancelOnRelease && !rt.actHeld)) endSustain(sim, f, false);
      break;
    }
    default: {
      a.t += dt * rate;
      if (a.t >= st.recover - 1e-9) {
        if (a.slot !== 'strike' && a.step + 1 < ab.steps.length) {
          // scripted combo: the next step winds up by itself
          a.step++;
          a.phase = 'windup';
          a.t = 0;
          announce(sim, f, ab, a.step, 'windup', a.charge);
        } else {
          f.action = null;
        }
      }
      break;
    }
  }
}

function tickBackground(sim: Sim, f: SimFighter, dt: number): void {
  const bg = f.rt.bg;
  for (let i = bg.length - 1; i >= 0; i--) {
    const b = bg[i];
    const sus = b.ability.sustain!;
    b.t += dt;
    if (sus.tick) {
      try { sus.tick(sim, f, dt, b.t); } catch (err) { console.error(`[sim] ${b.ability.id} sustain.tick threw`, err); }
    }
    if (bg[i] !== b) continue; // removed by its own tick (KO)
    if (b.t >= sus.duration - 1e-9) {
      bg.splice(i, 1);
      if (sus.end) {
        try { sus.end(sim, f, false); } catch (err) { console.error(`[sim] ${b.ability.id} sustain.end threw`, err); }
      }
      announce(sim, f, b.ability, b.ability.steps.length - 1, 'sustainEnd', 0);
    }
  }
}

function tickGuard(sim: Sim, f: SimFighter, dt: number): void {
  const rt = f.rt, now = sim.time;
  if (rt.guardHeld && !f.intent.guard) {
    rt.guardHeld = false;
    if (f.guarding) {
      f.guarding = false;
      guardEvent(sim, f, 'down');
    }
  }
  if (rt.guardHeld && !f.guarding && now >= rt.guardPressAt + TUNING.guardRaise - 1e-9) {
    f.guarding = true;
    guardEvent(sim, f, 'up');
  }
  if (rt.turnPending && now >= f.turnUntil) {
    rt.turnPending = false;
    if (!rt.turnCaught && !rt.guardHeld) {
      // a Turn that caught nothing
      rt.lockUntil = now + TUNING.turnWhiff;
      f.slots.guard.readyAt = rt.lockUntil;
      guardEvent(sim, f, 'whiff');
    }
  }
  if (f.guarding) sim.spendBreath(f, TUNING.guardHoldDrain * dt);
}

/** One tick of input handling and action timing for a local, living fighter. */
export function tickActions(sim: Sim, f: SimFighter, dt: number): void {
  const rt = f.rt, it = f.intent, now = sim.time;
  const eStrike = it.strike && !rt.pStrike;
  const eGuard = it.guard && !rt.pGuard;
  const eSignature = it.signature && !rt.pSignature;
  const eTech1 = it.tech1 && !rt.pTech1;
  const eTech2 = it.tech2 && !rt.pTech2;
  const eMobility = it.mobility && !rt.pMobility;
  const eUltimate = it.ultimate && !rt.pUltimate;
  rt.pStrike = it.strike; rt.pGuard = it.guard; rt.pSignature = it.signature; rt.pTech1 = it.tech1;
  rt.pTech2 = it.tech2; rt.pMobility = it.mobility; rt.pUltimate = it.ultimate;

  if (!it.strike) rt.strikeHold = false;
  const cur = f.action;
  if (cur && rt.actHeld && !slotHeld(f, cur.slot)) rt.actHeld = false;

  if (cannotAct(sim, f)) interruptAction(sim, f, true);

  const hadBuffer = rt.bufSlot !== null;
  if (eGuard) press(sim, f, 'guard', false);
  if (eMobility) press(sim, f, 'mobility', false);
  if (eUltimate) press(sim, f, 'ultimate', false);
  if (eSignature) press(sim, f, 'signature', false);
  if (eTech1) press(sim, f, 'tech1', false);
  if (eTech2) press(sim, f, 'tech2', false);
  if (eStrike) press(sim, f, 'strike', false);

  if (rt.bufSlot !== null) {
    if (now - rt.bufAt > TUNING.inputBuffer + 1e-9) rt.bufSlot = null;
    else if (hadBuffer && rt.bufAt < now) press(sim, f, rt.bufSlot, true);
  }

  tickGuard(sim, f, dt);
  tickAction(sim, f, dt);
  if (rt.bg.length > 0) tickBackground(sim, f, dt);
  if (f.chain !== 0 && now - rt.chainAt > CHAIN_RESET && !(f.action && f.action.slot === 'strike')) f.chain = 0;
}

/** Movement speed multiplier imposed by the current action and guard (0 roots). */
export function actionMoveMul(f: SimFighter): number {
  let m = 1;
  const a = f.action;
  if (a) {
    const ab = a.ability;
    if (a.phase === 'charge') m = ab.hold && ab.hold.moveMul !== undefined ? ab.hold.moveMul : ab.moveMul !== undefined ? ab.moveMul : 1;
    else if (a.phase === 'windup' || a.phase === 'sustain') m = ab.moveMul !== undefined ? ab.moveMul : 1;
  }
  if (f.guarding) {
    const g = f.def.guard.moveMul;
    m *= g !== undefined ? g : 0.55;
  }
  return m;
}

// ---------------------------------------------------------------------------
// Remote fighters: mirror what their owner announced
// ---------------------------------------------------------------------------

/** Slot of the ability with this id in the fighter's kit, or null. */
export function findAbilitySlot(f: SimFighter, id: string): AbilitySlot | null {
  const abs = f.def.abilities;
  for (let i = 0; i < ABILITY_SLOTS.length; i++) if (abs[ABILITY_SLOTS[i]].id === id) return ABILITY_SLOTS[i];
  return null;
}

export function applyRemoteAct(sim: Sim, f: SimFighter, abId: string, stepIn: number, ph: 'windup' | 'release' | 'sustainEnd' | 'cancel', charge: number): void {
  const slot = findAbilitySlot(f, abId);
  if (!slot) return;
  const ab = f.def.abilities[slot];
  const step = stepIn >= 0 && stepIn < ab.steps.length ? Math.floor(stepIn) : 0;
  const a = f.rt.act;
  const same = f.action !== null && f.action.ability === ab;
  f.rt.actAt = sim.time;
  if (ph === 'windup') {
    a.ability = ab; a.slot = slot; a.step = step; a.phase = ab.hold ? 'charge' : 'windup'; a.t = 0; a.charge = 0;
    f.action = a;
  } else if (ph === 'release') {
    const last = slot === 'strike' || step === ab.steps.length - 1;
    a.ability = ab; a.slot = slot; a.step = step; a.t = 0; a.charge = charge;
    a.phase = ab.sustain && last && !ab.sustain.background ? 'sustain' : 'recover';
    f.action = a;
  } else if (ph === 'sustainEnd') {
    if (same && a.phase === 'sustain') { a.phase = 'recover'; a.t = 0; }
  } else if (same) {
    f.action = null;
  }
  sim.events.emit('action', { f, ability: ab, step, phase: ph, charge, pose: ab.steps[step].pose });
}

/** Advance the displayed action of a remote fighter. */
export function tickRemoteAction(f: SimFighter, dt: number): void {
  const a = f.action;
  if (!a) return;
  a.t += dt;
  const ab = a.ability;
  if (a.phase === 'recover') {
    if (a.t >= ab.steps[a.step].recover) f.action = null;
  } else if (a.phase === 'sustain') {
    if (a.t >= (ab.sustain ? ab.sustain.duration : 0) + 1) f.action = null;
  } else if (a.phase === 'charge') {
    const min = ab.steps[a.step].windup;
    const max = ab.hold ? ab.hold.max : min;
    a.charge = max > min ? Math.min(1, Math.max(0, (a.t - min) / (max - min))) : 0;
    if (a.t >= max + HOLD_GRACE + 1) f.action = null;
  } else if (a.t >= ab.steps[a.step].windup + 1) {
    f.action = null;
  }
}
