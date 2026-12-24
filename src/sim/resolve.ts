// Hits. The attacker's owner decides that a hit landed and sends a claim
// (`sendHit`); the victim's owner decides what it did (`resolveHit`) and
// broadcasts the result, which every client applies (`applyResult`).

import { v3, type Vec3 } from '../core/math';
import { MoveMode } from './physics/api';
import { dropGuard, interruptAction, TURN_STAGGER } from './actions';
import { ARC_CHAIN_FRACTION, ARC_CHAIN_RANGE, ARC_SHOCK_SECONDS, reactFighter, steamAt, type Reaction } from './chemistry';
import type { SimFighter } from './fighter';
import type { Sim } from './sim';
import { applyStatus, removeStatus, statusMag, statusMask, statusOn } from './statuses';
import { HitFlag, Status, STATUS_COUNT, TUNING, type ElementId, type HitOpts, type HitResult, type HitSpec } from './types';

/** HEAT dealt by a Soaked attacker is weakened ("Soaked … weakens own fire"). */
export const SOAKED_FIRE_MUL = 0.7;
/** A `launch` hit keeps its victim Launched for at most this long (it ends on landing). */
const LAUNCH_SECONDS = TUNING.hardCcMax;
/** KO credit goes to the last attacker within this many seconds. */
export const CREDIT_SECONDS = 10;
const COS_GUARD = Math.cos(TUNING.guardHalfAngle);
/** Damage over time is announced in batches this far apart. */
const HURT_BATCH = 0.5;

const tmpDir: Vec3 = v3();
const tmpImp: Vec3 = v3();

/** A private copy of a hit spec that hooks may mutate. */
export function cloneSpec(s: HitSpec): HitSpec {
  const c: HitSpec = { damage: s.damage, verb: s.verb, element: s.element };
  if (s.knock !== undefined) c.knock = s.knock;
  if (s.knockUp !== undefined) c.knockUp = s.knockUp;
  if (s.statuses !== undefined) c.statuses = s.statuses.slice();
  if (s.weight !== undefined) c.weight = s.weight;
  if (s.guardBreak !== undefined) c.guardBreak = s.guardBreak;
  if (s.unblockable !== undefined) c.unblockable = s.unblockable;
  if (s.melee !== undefined) c.melee = s.melee;
  if (s.stripShield !== undefined) c.stripShield = s.stripShield;
  if (s.constructMul !== undefined) c.constructMul = s.constructMul;
  if (s.launch !== undefined) c.launch = s.launch;
  return c;
}

const VERBS: readonly string[] = ['none', 'heat', 'wet', 'cold', 'impact', 'gust', 'shock'];
const ELEMENTS: readonly string[] = ['fire', 'water', 'ice', 'earth', 'air', 'lightning', 'steam', 'neutral'];
const WEIGHTS: readonly string[] = ['light', 'heavy', 'ult'];
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
/** Largest knockback speed (m/s) accepted from the network. */
const MAX_WIRE_KNOCK = 200;

/**
 * A hit spec as it arrived from another client, reduced to what the contract allows:
 * finite numbers, known verbs, elements and statuses. Null when it is not a spec at all.
 */
export function sanitizeSpec(raw: unknown): HitSpec | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const spec: HitSpec = {
    damage: finite(s.damage) && s.damage > 0 ? s.damage : 0,
    verb: (typeof s.verb === 'string' && VERBS.indexOf(s.verb) >= 0 ? s.verb : 'none') as HitSpec['verb'],
    element: (typeof s.element === 'string' && ELEMENTS.indexOf(s.element) >= 0 ? s.element : 'neutral') as ElementId,
  };
  if (finite(s.knock)) spec.knock = s.knock > MAX_WIRE_KNOCK ? MAX_WIRE_KNOCK : s.knock < -MAX_WIRE_KNOCK ? -MAX_WIRE_KNOCK : s.knock;
  if (finite(s.knockUp)) spec.knockUp = s.knockUp > MAX_WIRE_KNOCK ? MAX_WIRE_KNOCK : s.knockUp < -MAX_WIRE_KNOCK ? -MAX_WIRE_KNOCK : s.knockUp;
  if (Array.isArray(s.statuses)) {
    const list: [Status, number, number?][] = [];
    for (let i = 0; i < s.statuses.length && list.length < STATUS_COUNT; i++) {
      const e: unknown = s.statuses[i];
      if (!Array.isArray(e)) continue;
      const st: unknown = e[0], dur: unknown = e[1], mag: unknown = e[2];
      if (!finite(st) || st !== Math.floor(st) || st < 0 || st >= STATUS_COUNT) continue;
      if (!finite(dur) || dur <= 0) continue;
      if (finite(mag)) list.push([st as Status, dur, mag]); else list.push([st as Status, dur]);
    }
    if (list.length > 0) spec.statuses = list;
  }
  if (typeof s.weight === 'string' && WEIGHTS.indexOf(s.weight) >= 0) spec.weight = s.weight as HitSpec['weight'];
  if (s.guardBreak === true) spec.guardBreak = true;
  if (s.unblockable === true) spec.unblockable = true;
  if (s.melee === true) spec.melee = true;
  if (s.stripShield === true) spec.stripShield = true;
  if (s.launch === true) spec.launch = true;
  if (finite(s.constructMul)) spec.constructMul = s.constructMul;
  return spec;
}

/** The fighter credited with whatever happens to `f` right now (-1 for nobody). */
export function creditedAttacker(sim: Sim, f: SimFighter): number {
  return f.lastAttacker >= 0 && sim.time - f.lastAttackerAt <= CREDIT_SECONDS ? f.lastAttacker : -1;
}

/**
 * Attacker side. `direct` means the entity in `opts.entity` itself struck the victim
 * (a projectile), so a Turn can send it back; `raw` skips the attacker's modifiers.
 */
export function sendHit(
  sim: Sim, attacker: SimFighter, victim: SimFighter, spec: HitSpec, opts: HitOpts | undefined, direct: boolean, raw: boolean,
): void {
  if (!attacker.local || !victim.alive) return;
  if (victim !== attacker) {
    if (!sim.rules.pvp) return;
    if (!sim.rules.friendlyFire && !sim.isEnemy(attacker, victim)) return;
  }
  const vm = victim.body.mode;
  if (vm === MoveMode.Ghost || vm === MoveMode.Burrow) return;
  const now = sim.time;
  let s = cloneSpec(spec);
  if (!raw) {
    const out = attacker.def.passive.outgoing;
    if (out) {
      try { s = out(sim, attacker, victim, s) || s; } catch (err) { console.error(`[sim] ${attacker.def.id} passive.outgoing threw`, err); }
    }
  }
  const scale = opts && opts.scale !== undefined ? opts.scale : 1;
  let mul = scale;
  let kmul = scale;
  if (!raw) {
    mul *= attacker.mods.damage * (1 + statusMag(attacker, Status.Empowered, now));
    if (sim.releaseFighter === attacker) mul *= sim.releaseMul;
    if (s.verb === 'heat' && statusOn(attacker, Status.Soaked, now)) mul *= SOAKED_FIRE_MUL;
    kmul *= attacker.mods.knockDealt;
  }
  s.damage *= mul;
  if (s.knock !== undefined) s.knock *= kmul;
  if (s.knockUp !== undefined) s.knockUp *= kmul;

  // Direction of the blow: given, or from the attacker to the victim along the ground.
  let dx: number, dy: number, dz: number;
  if (opts && opts.dir) {
    dx = opts.dir.x; dy = opts.dir.y; dz = opts.dir.z;
  } else {
    dx = victim.body.pos.x - attacker.body.pos.x; dy = 0; dz = victim.body.pos.z - attacker.body.pos.z;
    if (dx * dx + dz * dz < 1e-6) { sim.aimDir(attacker, tmpDir); dx = tmpDir.x; dz = tmpDir.z; }
  }
  let dl = Math.hypot(dx, dy, dz);
  if (dl < 1e-6) { dx = 0; dy = 0; dz = -1; dl = 1; }
  dx /= dl; dy /= dl; dz /= dl;
  const point = opts && opts.point ? v3(opts.point.x, opts.point.y, opts.point.z) : sim.chest(victim);
  const ent = opts && opts.entity ? (direct ? opts.entity : -opts.entity) : 0;
  const ability = opts && opts.ability ? opts.ability : sim.releaseFighter === attacker && sim.releaseAbility ? sim.releaseAbility : '';

  sim.events.emit('hitSent', { attacker, victim, spec: s, point });
  if (victim.local) {
    resolveHit(sim, victim, attacker.id, s, v3(dx, dy, dz), point, ent, ability, now, false);
  } else {
    sim.net.send({
      t: 'hit', to: victim.id, from: attacker.id, s, d: [dx, dy, dz], p: [point.x, point.y, point.z], e: ent, ab: ability, tm: now,
    }, victim.id);
  }
}

function broadcast(sim: Sim, r: HitResult): void {
  sim.net.send({ t: 'res', r }, 'all');
  applyResult(sim, r);
}

function makeResult(
  v: SimFighter, attacker: number, damage: number, flags: number, spec: HitSpec, reaction: string,
  point: Vec3, dir: Vec3, ability: string, entity: number,
): HitResult {
  const r: HitResult = {
    victim: v.id, attacker, damage, hp: v.hp, flags, element: spec.element, weight: spec.weight ?? 'light',
    point: v3(point.x, point.y, point.z), dir: v3(dir.x, dir.y, dir.z),
  };
  if (reaction) r.reaction = reaction;
  if (ability) r.ability = ability;
  if (entity) r.entity = entity;
  return r;
}

/**
 * Victim side: decide what a hit did, apply it and broadcast the result.
 * `entity` > 0: that entity struck directly; < 0: it only caused the hit.
 * `world` marks zone ticks (flagged World, KO cause 'zone').
 */
export function resolveHit(
  sim: Sim, v: SimFighter, attackerId: number, specIn: HitSpec, dir: Vec3, point: Vec3,
  entity: number, ability: string, claimTime: number, world: boolean,
): void {
  if (!v.local || !v.alive) return;
  const now = sim.time;
  const rules = sim.rules;
  const rt = v.rt;
  const found = attackerId >= 0 ? sim.fighters.get(attackerId) : undefined;
  const attacker: SimFighter | null = found ?? null;
  const entId = Math.abs(entity);
  let flags = world ? HitFlag.World : 0;
  let spec = specIn;

  // ---- 1. cannot be hit at all ----
  let immune = statusOn(v, Status.Invulnerable, now);
  if (attacker && attacker !== v) {
    if (!rules.pvp) immune = true;
    else if (!rules.friendlyFire && !sim.isEnemy(attacker, v)) immune = true;
  }
  if (immune) {
    broadcast(sim, makeResult(v, attackerId, 0, flags | HitFlag.Immune, spec, '', point, dir, ability, entId));
    return;
  }

  // ---- 2. dodge frames: at the moment of the claim, or right now ----
  const mode = v.body.mode;
  const dodging = v.dodgeUntil > 0
    && ((claimTime >= rt.dodgeFrom && claimTime <= v.dodgeUntil) || (now >= rt.dodgeFrom && now <= v.dodgeUntil));
  if (dodging || mode === MoveMode.Ghost || mode === MoveMode.Burrow) {
    broadcast(sim, makeResult(v, attackerId, 0, flags | HitFlag.Dodged, spec, '', point, dir, ability, entId));
    return;
  }

  // ---- 3. the victim's passive ----
  const inc = v.def.passive.incoming;
  if (inc) {
    try { spec = inc(sim, v, attacker, spec) || spec; } catch (err) { console.error(`[sim] ${v.def.id} passive.incoming threw`, err); }
  }

  // Where the blow comes from, relative to where the victim faces.
  let ax = -dir.x, az = -dir.z;
  let al = Math.hypot(ax, az);
  if (al < 0.2 && attacker && attacker !== v) {
    ax = attacker.body.pos.x - v.body.pos.x; az = attacker.body.pos.z - v.body.pos.z;
    al = Math.hypot(ax, az);
  }
  const yaw = v.body.yaw;
  const facing = al > 1e-3 ? (ax * -Math.sin(yaw) + az * -Math.cos(yaw)) / al : 1;
  const inFront = facing >= COS_GUARD;
  if (facing < 0) flags |= HitFlag.FromBehind;

  const proj = entity > 0 ? sim.projectileInfo(entity) : null;

  // ---- 4. Turn ----
  if (now <= v.turnUntil && inFront && !spec.unblockable && !(proj && proj.turnable === false)) {
    rt.turnCaught = true;
    sim.addBreath(v, TUNING.turnRefund);
    if (proj) {
      sim.spawnProjectile(v, proj.arch, {
        origin: sim.muzzle(v, 0), dir: sim.aimDir(v), charge: proj.charge, damageMul: proj.damageMul,
        target: proj.owner, turns: proj.turns + 1,
      });
    }
    const onTurn = v.def.guard.onTurn;
    if (onTurn) {
      try { onTurn(sim, v, attacker, spec); } catch (err) { console.error(`[sim] ${v.def.id} guard.onTurn threw`, err); }
    }
    sim.guardCue(v, 'turn', point);
    const r = makeResult(v, attackerId, 0, flags | HitFlag.Turned, spec, '', point, dir, ability, entId);
    if (spec.melee) r.stagger = TURN_STAGGER;
    broadcast(sim, r);
    return;
  }

  // ---- 5. guard ----
  let dmg = spec.damage > 0 ? spec.damage : 0;
  let blocked = 0;
  let knockMul = 1;
  let touched = true; // the blow reached the body: statuses and chemistry apply
  if (v.guarding && inFront && !spec.unblockable) {
    const g = v.def.guard;
    let red = g.reduction !== undefined ? g.reduction : TUNING.guardReduction;
    if (proj && g.projectileReduction !== undefined) red = g.projectileReduction;
    else if (spec.melee && g.meleeReduction !== undefined) red = g.meleeReduction;
    red = red < 0 ? 0 : red > 1 ? 1 : red;
    if (red > 0) {
      blocked = dmg * red;
      dmg -= blocked;
      knockMul = 1 - red;
      touched = false;
      flags |= HitFlag.Blocked;
      sim.spendBreath(v, blocked * TUNING.guardDrainPerDamage * (spec.guardBreak ? 2 : 1));
      if (g.onBlock) {
        try { g.onBlock(sim, v, attacker, spec, blocked); } catch (err) { console.error(`[sim] ${v.def.id} guard.onBlock threw`, err); }
      }
      if (v.breath <= 0) {
        // winded: the guard breaks
        flags |= HitFlag.GuardBroken;
        interruptAction(sim, v, true);
        v.staggerUntil = Math.max(v.staggerUntil, now + TUNING.guardBreakStagger);
        sim.guardCue(v, 'break', point);
      } else {
        sim.guardCue(v, 'block', point);
      }
    }
  }

  // ---- 6. chemistry ----
  let rx: Reaction | null = null;
  if (touched) {
    rx = reactFighter(spec.verb, statusMask(v, now));
    dmg *= rx.mul;
    if (rx.mul > 1) flags |= HitFlag.Reaction;
  }

  // ---- 7. Fortified ----
  const fort = statusMag(v, Status.Fortified, now);
  if (fort > 0) dmg *= 1 - Math.min(fort, 0.9);

  // ---- 8. shield ----
  if (spec.stripShield && v.shield > 0) v.shield = 0;
  let toHealth = dmg;
  if (v.shield > 0 && dmg > 0) {
    const absorbed = Math.min(v.shield, dmg);
    v.shield -= absorbed;
    toHealth -= absorbed;
    flags |= HitFlag.Shielded;
  }

  // ---- 9. health, or strain ----
  const healthMode = rules.damageMode === 'health';
  if (dmg > 0) v.lastHurtAt = now;
  if (healthMode) v.hp = Math.max(0, v.hp - toHealth);
  else v.strain += toHealth;
  if (attacker && attacker !== v) {
    v.lastAttacker = attacker.id;
    v.lastAttackerAt = now;
  }
  const killed = healthMode && v.hp <= 0;

  // ---- 10. statuses ----
  const wasRooted = statusOn(v, Status.Rooted, now);
  const wasLaunched = statusOn(v, Status.Launched, now);
  if (rx && !killed) {
    for (let i = 0; i < rx.remove.length; i++) removeStatus(sim, v, rx.remove[i]);
    let shocked = false;
    const list = spec.statuses;
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const st = list[i][0];
        if (rx.suppress.indexOf(st) >= 0) continue;
        let dur = list[i][1];
        if (st === Status.Shocked) { dur *= rx.shockMul; shocked = true; }
        applyStatus(sim, v, st, dur, list[i][2], attackerId);
      }
    }
    for (let i = 0; i < rx.add.length; i++) applyStatus(sim, v, rx.add[i][0], rx.add[i][1], rx.add[i][2], attackerId);
    if (rx.name === 'arc' && !shocked) applyStatus(sim, v, Status.Shocked, ARC_SHOCK_SECONDS, 0, attackerId);
    if (spec.launch && applyStatus(sim, v, Status.Launched, LAUNCH_SECONDS, 0, attackerId)) rt.launchAt = now;
    if (rx.steam) steamAt(sim, v, v.body.pos);
    if (rx.name === 'shatter') sim.cue('chem.shatter', v, { pos: point, dir, scale: 3, dur: 0.5 });
  }

  // ---- 11. knockback (a fighter who was already Rooted does not budge) ----
  const k = spec.knock !== undefined ? spec.knock : 0;
  const up = spec.knockUp !== undefined ? spec.knockUp : 0;
  if ((k !== 0 || up !== 0) && !wasRooted) {
    let scale = knockMul * v.mods.knockTaken * rules.knockback;
    if (healthMode) {
      const missing = 1 - v.hp / v.maxHp;
      scale *= 1 + (TUNING.knockbackAtZero - 1) * (missing < 0 ? 0 : missing > 1 ? 1 : missing);
    } else {
      scale *= 1 + v.strain / 100;
    }
    if (wasLaunched) scale *= 1.25;
    tmpImp.x = dir.x * k * scale;
    tmpImp.y = dir.y * k * scale + up * scale;
    tmpImp.z = dir.z * k * scale;
    const speed = Math.hypot(tmpImp.x, tmpImp.y, tmpImp.z);
    if (speed > 0.01) {
      const stagger = speed * 0.045;
      sim.ctl.applyImpulse(v.body, tmpImp, stagger < 0.15 ? 0.15 : stagger > 0.9 ? 0.9 : stagger);
      if (!rt.launched) {
        rt.launched = true;
        rt.launchX = v.body.pos.x;
        rt.launchZ = v.body.pos.z;
      }
    }
  }

  // ---- 12. ultimate charge for the victim (the attacker's is added with the result) ----
  if (dmg > 0 && attacker && attacker !== v) sim.addUlt(v, dmg * TUNING.ultPerDamageTaken * rules.ultRate);

  // ---- 13. result, then the KO ----
  if (killed) flags |= HitFlag.Killed;
  const r = makeResult(v, attackerId, dmg, flags, spec, rx ? rx.name : '', point, dir, ability, entId);
  if (blocked > 0) r.blocked = blocked;
  broadcast(sim, r);
  if (killed) {
    const killer = attacker && attacker !== v ? attacker.id : creditedAttacker(sim, v);
    sim.kill(v, killer, world ? 'zone' : 'hit', ability || undefined);
  }
}

/** Every client: show a resolved hit, keep the statistics, and run the attacker's side of it. */
export function applyResult(sim: Sim, r: HitResult): void {
  const v = sim.fighters.get(r.victim);
  if (!v) return;
  const a = r.attacker >= 0 ? sim.fighters.get(r.attacker) : undefined;
  const now = sim.time;
  if (!v.local) {
    v.hp = r.hp;
    v.rt.hpResAt = now;
  }
  if (r.damage > 0) {
    v.stats.damageTaken += r.damage;
    if (a && a !== v) a.stats.damageDealt += r.damage;
  }
  if (r.blocked) v.stats.blocked += r.blocked;
  sim.events.emit('hit', r);
  if (!a || !a.local || a === v) return;

  if (r.damage > 0) sim.addUlt(a, r.damage * TUNING.ultPerDamageDealt * sim.rules.ultRate);
  if (r.stagger && r.stagger > 0) {
    interruptAction(sim, a, true);
    a.staggerUntil = Math.max(a.staggerUntil, now + r.stagger);
  }
  if ((r.flags & HitFlag.Turned) !== 0 && r.entity) {
    const e = sim.entities.get(r.entity);
    if (e && e.kind === 'proj' && e.local && e.alive) sim.removeEntity(e, 'turned');
  }
  const landed = a.def.passive.landed;
  if (landed) {
    try { landed(sim, a, r); } catch (err) { console.error(`[sim] ${a.def.id} passive.landed threw`, err); }
  }
  if (r.reaction === 'arc' && r.damage > 0) arcChain(sim, a, v, r);
}

/** Arc: the shock jumps to Soaked enemies near the victim. The jumps carry no verb, so they do not chain on. */
function arcChain(sim: Sim, a: SimFighter, v: SimFighter, r: HitResult): void {
  const from = sim.chest(v);
  const near = sim.fightersInSphere(from, ARC_CHAIN_RANGE);
  if (near.length === 0) return;
  const targets = near.slice();
  const now = sim.time;
  for (let i = 0; i < targets.length; i++) {
    const w = targets[i];
    if (w === v || w === a || !sim.isEnemy(a, w) || !statusOn(w, Status.Soaked, now)) continue;
    const to = sim.chest(w);
    const d = v3(to.x - from.x, 0, to.z - from.z);
    const spec: HitSpec = {
      damage: r.damage * ARC_CHAIN_FRACTION, verb: 'none', element: 'lightning',
      statuses: [[Status.Shocked, ARC_SHOCK_SECONDS]],
    };
    sim.cue('chem.arc', a, { pos: from, dir: d, scale: Math.hypot(d.x, d.z), dur: 0.3, target: w.id });
    sendHit(sim, a, w, spec, { dir: d, point: to, ability: r.ability }, false, true);
  }
}

/** Announce the damage over time gathered so far as one result. */
export function flushHurt(sim: Sim, f: SimFighter, extraFlags: number): void {
  const rt = f.rt;
  if (rt.hurtAcc <= 0) return;
  const r: HitResult = {
    victim: f.id, attacker: rt.hurtBy, damage: rt.hurtAcc, hp: f.hp, flags: HitFlag.World | extraFlags,
    element: rt.hurtElem, weight: 'light', point: sim.chest(f), dir: v3(0, 1, 0),
  };
  rt.hurtAcc = 0;
  broadcast(sim, r);
}

/**
 * Environmental damage to a local fighter (lava, burning, slams): no guard, no dodge.
 * `by` is the fighter credited (-1 for the world). Returns true if it was the final blow.
 */
export function worldHurt(
  sim: Sim, f: SimFighter, amount: number, element: ElementId, cause: 'lava' | 'burn' | 'fall' | 'zone', by: number,
): boolean {
  if (!f.local || !f.alive || !(amount > 0)) return false;
  const now = sim.time;
  if (statusOn(f, Status.Invulnerable, now)) return false;
  const rt = f.rt;
  const fort = statusMag(f, Status.Fortified, now);
  if (fort > 0) amount *= 1 - Math.min(fort, 0.9);
  let toHealth = amount;
  if (f.shield > 0) {
    const absorbed = Math.min(f.shield, amount);
    f.shield -= absorbed;
    toHealth -= absorbed;
  }
  const healthMode = sim.rules.damageMode === 'health';
  if (healthMode) f.hp = Math.max(0, f.hp - toHealth);
  else f.strain += toHealth;
  f.lastHurtAt = now;
  if (by >= 0 && by !== f.id) {
    f.lastAttacker = by;
    f.lastAttackerAt = now;
  }
  if (rt.hurtAcc > 0 && (rt.hurtElem !== element || rt.hurtBy !== by)) flushHurt(sim, f, 0);
  if (rt.hurtAcc === 0) rt.hurtAt = now + HURT_BATCH;
  rt.hurtAcc += amount;
  rt.hurtElem = element;
  rt.hurtBy = by;
  if (healthMode && f.hp <= 0) {
    flushHurt(sim, f, HitFlag.Killed);
    sim.kill(f, by >= 0 && by !== f.id ? by : creditedAttacker(sim, f), cause);
    return true;
  }
  return false;
}
