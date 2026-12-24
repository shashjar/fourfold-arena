// The combat simulation runtime behind the contract in ./types.
//
// One `Sim` runs on every client. It simulates the fighters that are local to
// that client (the player, and the bots on the host), shows everyone else from
// snapshots, and keeps every replicated entity (projectile, zone, construct)
// alive identically from its spawn event. See docs/DESIGN.md §7 for who decides
// what; the short version is in the header of ./types.

import { Emitter } from '../core/events';
import { dirFromYawPitch, makeRng, v3, type Rng, type Vec3 } from '../core/math';
import { FluidKind, Surface, type IWorldQuery } from '../world/api';
import { MoveMode, type CastOptions, type ICharacterController, type ICollisionWorld, type RayHit } from './physics/api';
import {
  actionMoveMul, applyRemoteAct, endBackground, interruptAction, tickActions, tickCooldowns, tickRemoteAction,
} from './actions';
import { chemArea } from './chemistry';
import {
  applyConstructHp, constructBaseY, constructBlocked, constructRiseHit, constructTouchesSphere, createConstruct,
  enforceConstructCaps, hostDamageConstruct, PART_STRIDE, placeConstruct, removeConstructColliders, snapGrid, snapYaw,
  updateConstruct, type SimConstruct,
} from './constructs';
import {
  applyDefToBody, clearStats, createFighter, maxCharges, resetCombatState, type FighterInfo, type SimFighter,
} from './fighter';
import {
  catchUpProjectile, createProjectile, endProjectile, sweepFighter, updateProjectile, type SimProjectile,
} from './projectiles';
import { constructDef, fighterDef, hasConstruct, hasProjectile, hasZone, projectileDef, zoneDef } from './registry';
import { applyResult, creditedAttacker, flushHurt, resolveHit, sanitizeSpec, sendHit, worldHurt } from './resolve';
import { displayRemote, readSnapshot, writeSnapshot } from './snapshot';
import { applyStatus, clearAllStatuses, DEFAULT_MAG, HELPFUL, removeStatus, statusOn, tickStatuses } from './statuses';
import { applyZones, createZone, segmentObscured, updateZone, zoneContains, type SimZone } from './zones';
import {
  SLOTS, Status, STATUS_COUNT, TUNING,
  type AreaOpts, type Construct, type Cue, type ElementId, type Entity, type Fighter, type HitOpts, type HitSpec, type ISim,
  type RemoveReason, type SimEvents, type SimNet, type SimNetEvent, type SimRules, type Slot, type SpawnProjectileOpts,
  type Verb, type Zone,
} from './types';

export interface SimOptions {
  world: IWorldQuery;
  col: ICollisionWorld;
  ctl: ICharacterController;
  net: SimNet;
  seed: number;
}

export interface SpawnChoice {
  pos: Vec3;
  yaw: number;
}

export type KoCause = SimEvents['ko']['cause'];

/** What is remembered about a projectile for Turns, also for a while after it is gone. */
export interface ProjectileInfo {
  id: number;
  arch: string;
  owner: number;
  charge: number;
  damageMul: number;
  turns: number;
  turnable: boolean;
}

// ---- tuning that is not part of the shared contract ----
/** A shield holds for this long after it was last topped up, then decays. */
const SHIELD_HOLD = 3;
const SHIELD_DECAY = 10;
const SHIELD_MAX = 250;
const SOAK_SECONDS = 4;
const RAIN_SOAK_SECONDS = 2;
const LAVA_BURN_SECONDS = 3;
const SPRING_HEAL = 6;
const SLAM_DAMAGE_MIN = 10;
const SLAM_DAMAGE_MAX = 25;
const HEAL_BATCH = 0.5;
/** The sim clock snaps to the session clock when they are this far apart, else slews gently. */
const TIME_SNAP = 0.25;
const TIME_SLEW = 0.001;
const RECENT_PROJECTILES = 32;
const ENTITY_ID_SPAN = 1 << 20;
const KO_CAUSES: readonly string[] = ['hit', 'lava', 'ringout', 'fall', 'burn', 'zone'];

const projectileCast: CastOptions = { projectile: true };
const UP: Vec3 = v3(0, 1, 0);

const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
const num = (x: unknown, fallback = 0): number => (typeof x === 'number' && Number.isFinite(x) ? x : fallback);
const vecOf = (a: number[] | undefined): Vec3 => (Array.isArray(a) ? v3(num(a[0]), num(a[1]), num(a[2])) : v3());

export class Sim implements ISim {
  /** Session time of the current tick. */
  time = 0;
  dt = 1 / 60;
  readonly world: IWorldQuery;
  readonly col: ICollisionWorld;
  readonly ctl: ICharacterController;
  readonly net: SimNet;
  readonly rng: Rng;
  readonly events = new Emitter<SimEvents>();
  readonly fighters = new Map<number, SimFighter>();
  readonly entities = new Map<number, Entity>();
  rules: SimRules = {
    damageMode: 'health', pvp: true, friendlyFire: false, hpRegen: true,
    respawnDelay: TUNING.respawnDelay, koBelowY: -100, ultRate: 1, knockback: 1,
  };
  /**
   * Weather, 0–1 each, set by the game. rain: fighters under the open sky stay Soaked and fire does not spread.
   * heat: Soaked dries up to twice as fast. wind: clouds (blownAway zones) last up to half as long and updrafts lift harder.
   */
  readonly env = { rain: 0, heat: 0, wind: 0 };
  /** The human player's fighter on this client, if any. */
  localPlayer: SimFighter | null = null;
  /** Remote fighters are shown this far in the past, seconds. */
  interpDelay = 0.1;
  /** Chooses where a fighter respawns. Default: the world spawn farthest from its enemies, else where it first stood. */
  pickSpawn: ((f: Fighter) => SpawnChoice) | null = null;

  // ---- shared with the sibling modules of this folder (not part of ISim) ----
  readonly fighterList: SimFighter[] = [];
  readonly projList: SimProjectile[] = [];
  readonly zoneList: SimZone[] = [];
  readonly constructList: SimConstruct[] = [];
  /** Living projectiles by verb, so chemistry can skip its searches. */
  wetProjectiles = 0;
  heatProjectiles = 0;
  /** Living zones with `projectileMul`. */
  dampenZones = 0;
  /** The fighter whose ability is being released right now, its winded multiplier and the ability id. */
  releaseFighter: SimFighter | null = null;
  releaseMul = 1;
  releaseAbility: string | null = null;

  private started = false;
  private dirty = false;
  private readonly recent: ProjectileInfo[] = [];
  private recentAt = 0;
  private readonly info: ProjectileInfo = { id: 0, arch: '', owner: -1, charge: 0, damageMul: 1, turns: 0, turnable: true };
  private readonly sphereOut: SimFighter[] = [];
  private readonly coneOut: SimFighter[] = [];
  private readonly constructOut: SimConstruct[] = [];
  private readonly zoneOut: SimZone[] = [];
  private readonly areaPool: SimFighter[][] = [];
  private areaDepth = 0;
  private readonly rayHit: RayHit = { t: 0, point: v3(), normal: v3(0, 1, 0), kind: 'terrain', surface: Surface.Grass };
  private readonly tA: Vec3 = v3();
  private readonly tB: Vec3 = v3();
  private readonly tC: Vec3 = v3();
  private readonly tD: Vec3 = v3();
  private readonly tImp: Vec3 = v3();

  constructor(opts: SimOptions) {
    this.world = opts.world;
    this.col = opts.col;
    this.ctl = opts.ctl;
    this.net = opts.net;
    this.rng = makeRng(opts.seed);
    for (let i = 0; i < RECENT_PROJECTILES; i++) {
      this.recent.push({ id: 0, arch: '', owner: -1, charge: 0, damageMul: 1, turns: 0, turnable: true });
    }
  }

  // =========================================================================
  // Fighters
  // =========================================================================

  /** Add a fighter. `info.local` says whether this client simulates it. Replaces any fighter with the same id. */
  addFighter(info: FighterInfo, spawn?: SpawnChoice): SimFighter {
    const def = fighterDef(info.def); // throws for an unknown id, before anything changes
    if (this.fighters.has(info.id)) this.removeFighter(info.id); // a re-join replaces the old one
    let pos: Vec3, yaw: number;
    if (spawn) {
      pos = spawn.pos; yaw = spawn.yaw;
    } else {
      const spawns = this.world.data.spawns;
      const s = spawns.length > 0 ? spawns[info.id % spawns.length] : null;
      pos = s ? v3(s.x, s.y, s.z) : v3(0, this.world.heightAt(0, 0), 0);
      yaw = s ? s.yaw : 0;
    }
    const body = this.ctl.createBody(pos, yaw);
    const f = createFighter(info, def, body);
    this.fighters.set(f.id, f);
    this.fighterList.push(f);
    if (f.local && !f.isBot) this.localPlayer = f;
    this.events.emit('fighterAdd', f);
    return f;
  }

  /** Remove a fighter and everything it owns (every client does this for a leaver; nothing is sent). */
  removeFighter(id: number): void {
    const f = this.fighters.get(id);
    if (!f) return;
    if (f.local && f.alive) {
      interruptAction(this, f, true);
      endBackground(this, f);
    }
    for (const e of [...this.entities.values()]) {
      if (e.owner === id) this.dropEntity(e, 'cancel', e.pos, null, null, false);
    }
    this.fighters.delete(id);
    const i = this.fighterList.indexOf(f);
    if (i >= 0) this.fighterList.splice(i, 1);
    if (this.localPlayer === f) this.localPlayer = null;
    this.events.emit('fighterRemove', f);
  }

  /** Change which fighter definition a fighter plays. Resets its kit state (cooldowns, meter, vars, statuses). */
  setFighterDef(id: number, defId: string): void {
    const f = this.fighters.get(id);
    if (!f) return;
    const def = fighterDef(defId);
    if (f.local && f.alive) {
      interruptAction(this, f, true);
      endBackground(this, f);
      clearAllStatuses(this, f);
    }
    f.action = null;
    f.rt.bg.length = 0;
    f.def = def;
    f.maxHp = def.maxHp;
    const m = f.mods;
    m.damage = 1; m.knockTaken = 1; m.knockDealt = 1; m.cooldown = 1; m.scale = 1; m.breathRegen = 1;
    f.rt.act.ability = def.abilities.strike;
    f.rt.act.slot = 'strike';
    f.rt.act.step = 0;
    resetCombatState(f, true, true);
    applyDefToBody(f);
  }

  setTeam(id: number, team: number): void {
    const f = this.fighters.get(id);
    if (!f) return;
    f.team = team;
    // what the fighter already has in the world changes sides with it
    for (const e of this.entities.values()) {
      if (e.owner === id) e.team = team;
    }
  }

  /**
   * Back to a clean combat state: full health and Breath, empty meter, no statuses, cooldowns ready, vars cleared.
   * Does not move or revive the fighter (see `respawn`). `stats` also clears the counters.
   */
  resetFighter(fIn: Fighter, stats = false): void {
    const f = fIn as SimFighter;
    if (f.local && f.alive) {
      interruptAction(this, f, true);
      endBackground(this, f);
      clearAllStatuses(this, f);
    }
    const m = f.mods;
    m.damage = 1; m.knockTaken = 1; m.knockDealt = 1; m.cooldown = 1; m.scale = 1; m.breathRegen = 1;
    resetCombatState(f, true, true);
    applyDefToBody(f);
    f.rt.protectUntil = 0;
    if (stats) clearStats(f.stats);
  }

  /** KO a fighter this client simulates. `killerId` -1 = nobody. Announced to everyone. */
  kill(fIn: Fighter, killerId: number, cause: KoCause, ability?: string): void {
    const f = fIn as SimFighter;
    if (!f.local || !f.alive) return;
    flushHurt(this, f, 0);
    this.flushHeal(f);
    const p = f.body.pos;
    const ev: SimNetEvent = { t: 'ko', v: f.id, k: killerId, cause, p: [p.x, p.y, p.z] };
    if (ability) ev.ab = ability;
    this.net.send(ev, 'all');
    this.applyKo(f, killerId, cause, v3(p.x, p.y, p.z), ability);
  }

  private applyKo(f: SimFighter, killerId: number, cause: KoCause, pos: Vec3, ability: string | undefined): void {
    if (!f.alive) return;
    if (f.local) {
      interruptAction(this, f, true);
      endBackground(this, f);
      clearAllStatuses(this, f);
    } else {
      f.action = null;
    }
    f.alive = false;
    f.guarding = false;
    f.turnUntil = 0;
    if (this.rules.damageMode === 'health') f.hp = 0;
    f.shield = 0;
    f.stats.deaths++;
    const found = killerId >= 0 ? this.fighters.get(killerId) : undefined;
    const killer = found && found !== f ? found : null;
    if (killer) killer.stats.kos++; else f.stats.selfKos++;
    f.rt.seenAliveEvent = true;
    f.rt.aliveFixAt = 0;
    f.rt.launched = false;
    if (f.local) {
      f.respawnAt = this.rules.respawnDelay >= 0 ? this.time + this.rules.respawnDelay : 0;
      this.ctl.setMode(f.body, MoveMode.Ghost, 0);
      f.body.vel.x = 0; f.body.vel.y = 0; f.body.vel.z = 0;
    }
    const payload: SimEvents['ko'] = { victim: f, killer, cause, pos };
    if (ability) payload.ability = ability;
    this.events.emit('ko', payload);
  }

  /** Bring a fighter this client simulates back at a place, with brief protection. Announced to everyone. */
  respawn(fIn: Fighter, pos: Vec3, yaw: number): void {
    const f = fIn as SimFighter;
    if (!f.local) return;
    if (f.alive) {
      interruptAction(this, f, true);
      endBackground(this, f);
    }
    clearAllStatuses(this, f);
    resetCombatState(f, false, false);
    f.alive = true;
    f.respawnAt = 0;
    const body = f.body;
    this.ctl.setMode(body, MoveMode.Normal, 0);
    this.ctl.teleport(body, pos, true);
    body.yaw = yaw;
    body.pitch = 0;
    f.intent.move.yaw = yaw;
    f.intent.move.pitch = 0;
    const rt = f.rt;
    rt.tp = (rt.tp + 1) & 255;
    rt.lastX = body.pos.x; rt.lastZ = body.pos.z;
    rt.seenAliveEvent = true;
    rt.protectUntil = this.time + TUNING.respawnProtect;
    applyStatus(this, f, Status.Invulnerable, TUNING.respawnProtect, 0, -1);
    this.net.send({ t: 'spawn', f: f.id, p: [body.pos.x, body.pos.y, body.pos.z], y: yaw }, 'all');
    this.events.emit('respawn', { f });
  }

  /** Called by the snapshot reader when a remote fighter's snapshots contradict what the events said. */
  setRemoteAlive(f: SimFighter, alive: boolean): void {
    if (f.local || f.alive === alive) return;
    if (alive) {
      f.alive = true;
      f.action = null;
      this.events.emit('respawn', { f });
    } else {
      this.applyKo(f, -1, 'hit', v3(f.body.pos.x, f.body.pos.y, f.body.pos.z), undefined);
    }
  }

  private chooseSpawn(f: SimFighter): SpawnChoice {
    if (this.pickSpawn) return this.pickSpawn(f);
    const spawns = this.world.data.spawns;
    if (spawns.length === 0) return { pos: v3(f.rt.home.x, f.rt.home.y, f.rt.home.z), yaw: f.rt.homeYaw };
    let best = spawns[0];
    let bestD = -1;
    const list = this.fighterList;
    for (let i = 0; i < spawns.length; i++) {
      const s = spawns[i];
      let near = 1e12;
      for (let k = 0; k < list.length; k++) {
        const o = list[k];
        if (o === f || !o.alive || !this.isEnemy(f, o)) continue;
        const dx = o.body.pos.x - s.x, dz = o.body.pos.z - s.z;
        const d = dx * dx + dz * dz;
        if (d < near) near = d;
      }
      if (near > bestD) { bestD = near; best = s; }
    }
    return { pos: v3(best.x, best.y, best.z), yaw: best.yaw };
  }

  // =========================================================================
  // The tick
  // =========================================================================

  /** Advance one fixed tick (1/60 s). */
  step(dt: number): void {
    if (!(dt > 0)) return;
    this.dt = dt;
    const target = this.net.now();
    if (!Number.isFinite(target)) {
      this.time += dt;
    } else if (!this.started || !(Math.abs(target - (this.time + dt)) <= TIME_SNAP)) {
      this.time = target;
      this.started = true;
    } else {
      const err = target - (this.time + dt);
      this.time += dt + (err > TIME_SLEW ? TIME_SLEW : err < -TIME_SLEW ? -TIME_SLEW : err);
    }
    this.updateRemotes(this.time - this.interpDelay);
    const list = this.fighterList;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (f.local) this.stepLocal(f, dt); else tickRemoteAction(f, dt);
    }
    this.stepEntities(dt);
  }

  private stepLocal(f: SimFighter, dt: number): void {
    const now = this.time;
    const rt = f.rt;
    if (!f.alive) {
      this.ctl.step(f.body, f.intent.move, dt); // spectating
      if (this.rules.respawnDelay >= 0 && f.respawnAt > 0 && now >= f.respawnAt) {
        const s = this.chooseSpawn(f);
        this.respawn(f, s.pos, s.yaw);
      }
      return;
    }
    rt.scale = (f.def.scale ?? 1) * f.mods.scale;
    tickStatuses(this, f, dt);
    if (!f.alive) return;
    this.regen(f, dt);
    tickCooldowns(this, f);
    const tick = f.def.passive.tick;
    if (tick) {
      try { tick(this, f, dt); } catch (err) { console.error(`[sim] ${f.def.id} passive.tick threw`, err); }
      if (!f.alive) return;
    }
    applyZones(this, f, dt);
    if (!f.alive) return;
    this.applyWind(f);
    tickActions(this, f, dt);
    if (!f.alive) return;
    if (rt.protectUntil > 0) {
      const a = f.action;
      if (now >= rt.protectUntil) {
        rt.protectUntil = 0;
      } else if (a && (a.phase === 'sustain' || a.phase === 'recover')) {
        // attacking gives up respawn protection
        rt.protectUntil = 0;
        removeStatus(this, f, Status.Invulnerable);
      }
    }
    this.move(f, dt);
    this.afterMove(f, dt);
    if (!f.alive) return;
    if (rt.hurtAcc > 0 && now >= rt.hurtAt) flushHurt(this, f, 0);
    if (rt.healAcc > 0 && now >= rt.healAt) this.flushHeal(f);
  }

  private regen(f: SimFighter, dt: number): void {
    const now = this.time;
    if (!f.guarding && f.breath < TUNING.breathMax && now - f.lastSpendAt >= TUNING.breathRegenDelay) {
      f.breath = Math.min(TUNING.breathMax, f.breath + TUNING.breathRegen * f.mods.breathRegen * dt);
    }
    const rules = this.rules;
    if (rules.hpRegen && rules.damageMode === 'health' && f.hp < f.maxHp && now - f.lastHurtAt >= TUNING.hpRegenDelay) {
      f.hp = Math.min(f.maxHp, f.hp + TUNING.hpRegen * dt);
    }
    if (f.hp > f.maxHp) f.hp = f.maxHp;
    if (f.shield > 0 && now >= f.rt.shieldDecayAt) f.shield = Math.max(0, f.shield - SHIELD_DECAY * dt);
    if (f.ult < 100) this.addUlt(f, TUNING.ultPerSecond * rules.ultRate * dt);
  }

  /** Updrafts, geysers and the like from the world data. */
  private applyWind(f: SimFighter): void {
    const winds = this.world.data.winds;
    if (winds.length === 0) return;
    const b = f.body;
    if (b.mode === MoveMode.Ghost || b.mode === MoveMode.Burrow) return;
    const p = b.pos;
    const now = this.time;
    for (let i = 0; i < winds.length; i++) {
      const w = winds[i];
      const dx = p.x - w.x, dz = p.z - w.z;
      if (dx * dx + dz * dz > w.r * w.r || p.y < w.y - 0.5 || p.y > w.y + w.h) continue;
      if (w.period > 0) {
        let t = (now + w.phase) % w.period;
        if (t < 0) t += w.period;
        if (t >= w.active) continue;
      }
      b.externalAccel.y += w.lift * (1 + 0.5 * clamp(this.env.wind, 0, 1));
    }
  }

  private move(f: SimFighter, dt: number): void {
    const rt = f.rt, body = f.body, now = this.time;
    const st = f.statuses;
    const frozen = st[Status.Frozen].until > now;
    const rooted = st[Status.Rooted].until > now;
    const shocked = st[Status.Shocked].until > now;
    let speed = rt.baseSpeedMul * rt.zoneSpeed;
    if (st[Status.Chilled].until > now) speed *= 1 - clamp(st[Status.Chilled].mag, 0, 0.9);
    if (st[Status.Slowed].until > now) speed *= 1 - clamp(st[Status.Slowed].mag, 0, 0.9);
    if (st[Status.Hasted].until > now) speed *= 1 + Math.max(0, st[Status.Hasted].mag);
    const am = actionMoveMul(f);
    if (am > 0) speed *= am;
    body.stats.speedMul = speed;
    let traction = rt.baseTractionMul * rt.zoneTraction;
    if (body.groundDynId >= 0) {
      const c = this.constructByCollider(body.groundDynId);
      if (c && c.def.tractionMul !== undefined) traction *= c.def.tractionMul;
    }
    body.stats.tractionMul = traction;

    const src = f.intent.move, mi = rt.moveIn;
    mi.yaw = src.yaw;
    mi.pitch = src.pitch;
    if (frozen || rooted || shocked || am <= 0) {
      mi.moveX = 0; mi.moveY = 0; mi.jump = false; mi.jumpPressed = false; mi.crouch = false; mi.sprint = false;
    } else {
      mi.moveX = src.moveX; mi.moveY = src.moveY; mi.jump = src.jump; mi.jumpPressed = src.jumpPressed;
      mi.crouch = src.crouch; mi.sprint = src.sprint;
    }
    if (rooted) { body.externalAccel.x = 0; body.externalAccel.z = 0; }
    if (frozen && body.mode !== MoveMode.Locked) this.ctl.setMode(body, MoveMode.Locked, 0);

    const wasStaggered = body.stagger > 0;
    this.ctl.step(body, mi, dt);

    if (rt.inDash && body.mode !== MoveMode.Dash) {
      rt.inDash = false;
      if (rt.dashKeep >= 0 && body.stagger <= 0) {
        const k = rt.dashSpeed * rt.dashKeep;
        body.vel.x = rt.dashX * k; body.vel.y = rt.dashY * k; body.vel.z = rt.dashZ * k;
      }
    }

    // ---- what the body went through, for sound and camera ----
    const ev = body.events;
    const surface = body.groundSurface;
    if (ev.jumped) this.events.emit('body', { f, what: 'jump', power: 1, surface });
    if (ev.airJumped) this.events.emit('body', { f, what: 'airJump', power: 1, surface });
    if (ev.landed) this.events.emit('body', { f, what: 'land', power: ev.landSpeed, surface });
    if (ev.footstep) this.events.emit('body', { f, what: 'footstep', power: body.sprinting ? 1 : 0.6, surface });
    if (ev.enteredWater) this.events.emit('body', { f, what: 'splash', power: Math.abs(body.vel.y), surface });
    if (ev.leftWater) this.events.emit('body', { f, what: 'emerge', power: 1, surface });
    if (ev.slideStart) this.events.emit('body', { f, what: 'slide', power: 1, surface });

    // ---- slam: a knocked-back body meeting the world too fast ----
    const impact = Math.max(ev.wallImpact, ev.landed ? ev.landSpeed : 0);
    if (wasStaggered && impact > TUNING.slamSpeed) {
      const k = clamp((impact - TUNING.slamSpeed) / TUNING.slamSpeed, 0, 1);
      this.events.emit('body', { f, what: 'slam', power: impact, surface });
      worldHurt(this, f, SLAM_DAMAGE_MIN + (SLAM_DAMAGE_MAX - SLAM_DAMAGE_MIN) * k, 'neutral', 'fall', creditedAttacker(this, f));
      if (f.alive) flushHurt(this, f, 0);
    }
  }

  private afterMove(f: SimFighter, dt: number): void {
    if (!f.alive) return;
    const rt = f.rt, body = f.body, now = this.time;
    const pos = body.pos;

    // ---- landing ends a launch ----
    if (body.grounded) {
      if (f.statuses[Status.Launched].until > now && (body.events.landed || now - rt.launchAt > 0.25)) {
        removeStatus(this, f, Status.Launched);
      }
      if (rt.launched && body.stagger <= 0) {
        rt.launched = false;
        const d = Math.hypot(pos.x - rt.launchX, pos.z - rt.launchZ);
        if (d > f.stats.longestLaunch) f.stats.longestLaunch = d;
      }
    }

    // ---- fluids ----
    const kind = body.fluidKind;
    const depth = body.waterDepth;
    if (kind === FluidKind.Lava && depth > 0) {
      worldHurt(this, f, TUNING.lavaDps * dt, 'fire', 'lava', -1);
      if (!f.alive) return;
      applyStatus(this, f, Status.Burning, LAVA_BURN_SECONDS, undefined, -1);
      if (body.vel.y < TUNING.lavaBounce * 0.5) {
        const imp = this.tImp;
        imp.x = 0; imp.y = TUNING.lavaBounce - body.vel.y; imp.z = 0;
        this.ctl.applyImpulse(body, imp, 0);
        this.events.emit('body', { f, what: 'lavaBounce', power: TUNING.lavaBounce, surface: body.groundSurface });
      }
      rt.wasInLava = true;
    } else {
      rt.wasInLava = false;
      const water = kind === FluidKind.Water || kind === FluidKind.Spring;
      if (water && depth > 0.3) removeStatus(this, f, Status.Burning);
      if (body.swimming || (water && depth > 0.9)) applyStatus(this, f, Status.Soaked, SOAK_SECONDS, 0, -1);
      if (kind === FluidKind.Spring && depth > 0.3) this.trickleHeal(f, SPRING_HEAL * dt, -1);
    }

    // ---- rain ----
    if (this.env.rain > 0.5) {
      if (now >= rt.outdoorsAt) {
        rt.outdoorsAt = now + 0.5;
        const head = this.tA;
        head.x = pos.x; head.y = pos.y + body.height + 0.1; head.z = pos.z;
        rt.outdoors = this.col.raycast(head, UP, 40, projectileCast, this.rayHit) === null;
      }
      if (rt.outdoors) applyStatus(this, f, Status.Soaked, RAIN_SOAK_SECONDS, 0, -1);
    }

    // ---- ring-out ----
    if (pos.y < this.rules.koBelowY) {
      this.kill(f, creditedAttacker(this, f), 'ringout');
      return;
    }

    // ---- statistics ----
    const stats = f.stats;
    if (body.swimming) stats.swimTime += dt;
    else if (!body.grounded) stats.airTime += dt;
    const mx = pos.x - rt.lastX, mz = pos.z - rt.lastZ;
    const moved = Math.hypot(mx, mz);
    if (moved < 5) stats.distance += moved;
    rt.lastX = pos.x; rt.lastZ = pos.z;
  }

  private stepEntities(dt: number): void {
    const cons = this.constructList;
    let n = cons.length;
    for (let i = 0; i < n; i++) updateConstruct(this, cons[i]);
    const zones = this.zoneList;
    n = zones.length;
    for (let i = 0; i < n; i++) updateZone(this, zones[i]);
    const projs = this.projList;
    n = projs.length; // projectiles spawned during this pass fly from the next tick
    for (let i = 0; i < n; i++) updateProjectile(this, projs[i], dt);
    if (this.dirty) this.compact();
  }

  private compact(): void {
    this.dirty = false;
    compactList(this.projList);
    compactList(this.zoneList);
    compactList(this.constructList);
  }

  // =========================================================================
  // Snapshots and remote fighters
  // =========================================================================

  /** Encode a fighter this client simulates into `out` at `offset`. Returns SNAPSHOT_BYTES. */
  writeSnapshot(f: Fighter, out: Uint8Array, offset = 0): number {
    return writeSnapshot(this, f as SimFighter, out, offset);
  }

  /** Take in a snapshot of a remote fighter. `time` is the session time at which its owner took it. */
  readSnapshot(f: Fighter, bytes: Uint8Array, time: number, offset = 0): void {
    readSnapshot(this, f as SimFighter, bytes, time, offset);
  }

  /**
   * Place every remote fighter where it was at `renderTime` (normally now − interpDelay). `step` does this itself;
   * call it again before drawing a frame if frames and ticks do not line up. Hits are tested against these positions.
   */
  updateRemotes(renderTime: number): void {
    const list = this.fighterList;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (!f.local && f.rt.snapCount > 0) displayRemote(f, renderTime);
    }
  }

  // =========================================================================
  // Network
  // =========================================================================

  /**
   * Take in a combat event from another client. `from` is the sender's client id.
   * A malformed event is dropped (and logged): nothing a peer sends can stop the simulation.
   */
  handleNet(ev: SimNetEvent, from: number): void {
    if (!ev || typeof ev !== 'object') return;
    try {
      this.applyNet(ev);
    } catch (err) {
      console.error(`[sim] dropped a bad '${String(ev.t)}' event from client ${from}`, err);
    }
  }

  private applyNet(ev: SimNetEvent): void {
    switch (ev.t) {
      case 'sp': {
        if (this.entities.has(ev.id) || !hasProjectile(ev.a)) return;
        const owner = this.fighters.get(ev.o);
        if (owner && owner.local) return;
        const p = createProjectile(
          this, ev.id, ev.a, ev.o, owner ? owner.team : 0, num(ev.tm, this.time), vecOf(ev.p), vecOf(ev.d),
          clamp(num(ev.c), 0, 1), num(ev.dm, 1), num(ev.tg, -1), Math.max(0, Math.floor(num(ev.tn))), false,
        );
        this.addEntity(p);
        catchUpProjectile(this, p);
        return;
      }
      case 'sz': {
        if (this.entities.has(ev.id) || !hasZone(ev.a)) return;
        const owner = this.fighters.get(ev.o);
        if (owner && owner.local) return;
        const z = createZone(
          ev.id, ev.a, ev.o, owner ? owner.team : 0, num(ev.tm, this.time), vecOf(ev.p), num(ev.y),
          Math.max(0, num(ev.r)), Math.max(0, num(ev.l)), clamp(num(ev.c), 0, 1), false,
        );
        this.addEntity(z);
        return;
      }
      case 'sc': {
        if (this.entities.has(ev.id) || !hasConstruct(ev.a)) return;
        const owner = this.fighters.get(ev.o);
        if (owner && owner.local) return;
        const c = createConstruct(
          ev.id, ev.a, ev.o, owner ? owner.team : 0, num(ev.tm, this.time), vecOf(ev.p), num(ev.y),
          num(ev.s, 1), Math.max(0, num(ev.l)), false,
        );
        placeConstruct(this, c);
        this.addEntity(c);
        if (owner) owner.stats.constructsBuilt++;
        enforceConstructCaps(this, ev.o);
        return;
      }
      case 'rm': {
        const e = this.entities.get(ev.id);
        if (!e) return;
        const pos = vecOf(ev.p);
        const normal = ev.n ? vecOf(ev.n) : null;
        this.dropEntity(e, ev.r, pos, normal, null, false);
        if (e.kind === 'proj' && e.local && e.def.onEnd) {
          // someone else ended our projectile (a reaction, a Turn): its owner hook still runs here
          try { e.def.onEnd(this, e, ev.r, pos, normal); } catch (err) { console.error(`[sim] ${e.arch} onEnd threw`, err); }
        }
        return;
      }
      case 'hit': {
        const v = this.fighters.get(ev.to);
        if (!v || !v.local) return;
        const s = sanitizeSpec(ev.s);
        if (!s) return;
        const d = vecOf(ev.d);
        const l = Math.hypot(d.x, d.y, d.z);
        if (l > 1e-6) { d.x /= l; d.y /= l; d.z /= l; } else { d.x = 0; d.y = 0; d.z = -1; }
        resolveHit(this, v, num(ev.from, -1), s, d, vecOf(ev.p), num(ev.e), typeof ev.ab === 'string' ? ev.ab : '', num(ev.tm, this.time), false);
        return;
      }
      case 'res': {
        const r = ev.r;
        // a result is applied as it is, so it has to be whole
        if (!r || typeof r !== 'object' || !Number.isFinite(r.hp) || !Number.isFinite(r.damage) || !Number.isFinite(r.flags)) return;
        if (!r.point || !r.dir || !Number.isFinite(r.victim) || !Number.isFinite(r.attacker)) return;
        r.point = v3(num(r.point.x), num(r.point.y), num(r.point.z));
        r.dir = v3(num(r.dir.x), num(r.dir.y), num(r.dir.z));
        if (r.blocked !== undefined) r.blocked = Math.max(0, num(r.blocked));
        if (r.stagger !== undefined) r.stagger = clamp(num(r.stagger), 0, TUNING.guardBreakStagger);
        applyResult(this, r);
        return;
      }
      case 'cd': {
        if (!this.net.isHost) return;
        const c = this.entities.get(ev.id);
        if (c && c.kind === 'con') hostDamageConstruct(this, c as SimConstruct, Math.max(0, num(ev.dmg)), ev.v, num(ev.from, -1), vecOf(ev.p));
        return;
      }
      case 'chp': {
        const c = this.entities.get(ev.id);
        if (c && c.kind === 'con') applyConstructHp(this, c as SimConstruct, num(ev.hp), num(ev.dmg), num(ev.by, -1), vecOf(ev.p), num(ev.sl));
        return;
      }
      case 'heal': {
        const t = this.fighters.get(ev.to);
        if (!t || !t.local) return;
        if (num(ev.amt) > 0) this.applyHeal(t, num(ev.amt), num(ev.from, -1));
        if (num(ev.sh) > 0) this.applyShield(t, num(ev.sh));
        return;
      }
      case 'st': {
        const t = this.fighters.get(ev.to);
        const s = num(ev.s, -1);
        if (!t || !t.local || s < 0 || s >= STATUS_COUNT || Math.floor(s) !== s) return;
        if (!(num(ev.dur) > 0)) removeStatus(this, t, s as Status);
        else if (HELPFUL[s]) applyStatus(this, t, s as Status, num(ev.dur), num(ev.mag), num(ev.from, -1));
        return;
      }
      case 'act': {
        const f = this.fighters.get(ev.f);
        if (f && !f.local) applyRemoteAct(this, f, ev.ab, num(ev.st), ev.ph, clamp(num(ev.c), 0, 1));
        return;
      }
      case 'cue':
        if (ev.c && typeof ev.c.name === 'string') this.events.emit('cue', ev.c);
        return;
      case 'ko': {
        const f = this.fighters.get(ev.v);
        if (!f || f.local) return;
        const cause = (KO_CAUSES.indexOf(ev.cause) >= 0 ? ev.cause : 'hit') as KoCause;
        this.applyKo(f, num(ev.k, -1), cause, vecOf(ev.p), typeof ev.ab === 'string' ? ev.ab : undefined);
        return;
      }
      case 'spawn': {
        const f = this.fighters.get(ev.f);
        if (!f || f.local) return;
        f.alive = true;
        f.hp = f.maxHp;
        f.shield = 0;
        f.action = null;
        f.guarding = false;
        f.rt.hpResAt = this.time;
        f.rt.seenAliveEvent = true;
        f.rt.aliveFixAt = 0;
        if (f.rt.snapCount === 0) {
          // nothing to interpolate from yet: stand where the event says
          const p = vecOf(ev.p);
          f.body.pos.x = p.x; f.body.pos.y = p.y; f.body.pos.z = p.z;
          f.body.yaw = num(ev.y);
        }
        this.events.emit('respawn', { f });
        return;
      }
      case 'guard': {
        const f = this.fighters.get(ev.f);
        if (!f || f.local) return;
        if (ev.w === 'turn') f.stats.turns++;
        this.events.emit('guard', { f, what: ev.w, pos: vecOf(ev.p) });
        return;
      }
      default:
        return;
    }
  }

  /**
   * Spawn events for every lasting entity (zones and constructs, with their health), so that the host can bring
   * a late joiner up to date: feed them to the joiner's `handleNet`.
   */
  entityEvents(): SimNetEvent[] {
    const out: SimNetEvent[] = [];
    for (const z of this.zoneList) {
      if (!z.alive) continue;
      out.push({
        t: 'sz', id: z.id, a: z.arch, o: z.owner, tm: z.born, p: [z.pos.x, z.pos.y, z.pos.z], y: z.yaw,
        r: z.fullRadius, l: z.until - z.born, c: z.charge,
      });
    }
    for (const c of this.constructList) {
      if (!c.alive) continue;
      out.push({
        t: 'sc', id: c.id, a: c.arch, o: c.owner, tm: c.born, p: [c.pos.x, c.pos.y, c.pos.z], y: c.yaw,
        s: c.scale, l: c.until - c.born,
      });
      if (c.hp < c.def.hp || c.slumpUntil > this.time) {
        out.push({ t: 'chp', id: c.id, hp: c.hp, dmg: 0, by: -1, p: [c.pos.x, c.pos.y, c.pos.z], sl: c.slumpUntil });
      }
    }
    return out;
  }

  // =========================================================================
  // Entities
  // =========================================================================

  private entityId(owner: SimFighter): number {
    const rt = owner.rt;
    rt.entCounter = (rt.entCounter + 1) % ENTITY_ID_SPAN;
    if (rt.entCounter === 0) rt.entCounter = 1;
    return owner.id * ENTITY_ID_SPAN + rt.entCounter;
  }

  private addEntity(e: SimProjectile | SimZone | SimConstruct): void {
    this.entities.set(e.id, e);
    if (e.kind === 'proj') {
      this.projList.push(e);
      const verb = e.def.hit.verb;
      if (verb === 'wet') this.wetProjectiles++;
      else if (verb === 'heat') this.heatProjectiles++;
    } else if (e.kind === 'zone') {
      this.zoneList.push(e);
      if (e.def.projectileMul !== undefined) this.dampenZones++;
    } else {
      this.constructList.push(e);
    }
    this.events.emit('entitySpawn', e);
  }

  /**
   * Take an entity out of the simulation on this client. With `broadcast`, tell everyone else to do the same.
   * (Use `removeEntity` from kit code.)
   */
  dropEntity(e: Entity, reason: RemoveReason, pos: Vec3, normal: Vec3 | null, surface: Surface | null, broadcast: boolean): void {
    if (!e.alive) return;
    e.alive = false;
    this.entities.delete(e.id);
    this.dirty = true;
    if (e.kind === 'proj') {
      const verb = e.def.hit.verb;
      if (verb === 'wet') this.wetProjectiles--;
      else if (verb === 'heat') this.heatProjectiles--;
      const r = this.recent[this.recentAt];
      this.recentAt = (this.recentAt + 1) % RECENT_PROJECTILES;
      r.id = e.id; r.arch = e.arch; r.owner = e.owner; r.charge = e.charge; r.damageMul = e.damageMul; r.turns = e.turns;
      r.turnable = e.def.turnable !== false;
    } else if (e.kind === 'zone') {
      if (e.def.projectileMul !== undefined) this.dampenZones--;
    } else {
      removeConstructColliders(this, e as SimConstruct);
    }
    const at = v3(pos.x, pos.y, pos.z);
    const n = normal ? v3(normal.x, normal.y, normal.z) : null;
    this.events.emit('entityRemove', { e, reason, pos: at, normal: n, surface });
    if (broadcast) {
      const ev: SimNetEvent = { t: 'rm', id: e.id, r: reason, p: [at.x, at.y, at.z] };
      if (n) ev.n = [n.x, n.y, n.z];
      this.net.send(ev, 'all');
    }
  }

  /** Details of a projectile by id, living or recently gone. The returned object is reused. */
  projectileInfo(id: number): ProjectileInfo | null {
    const e = this.entities.get(id);
    if (e && e.kind === 'proj') {
      const r = this.info;
      r.id = e.id; r.arch = e.arch; r.owner = e.owner; r.charge = e.charge; r.damageMul = e.damageMul; r.turns = e.turns;
      r.turnable = e.def.turnable !== false;
      return r;
    }
    for (let i = 0; i < RECENT_PROJECTILES; i++) if (this.recent[i].id === id && this.recent[i].arch !== '') return this.recent[i];
    return null;
  }

  constructByCollider(dynId: number): SimConstruct | null {
    const e = this.entities.get(Math.floor(dynId / PART_STRIDE));
    return e && e.kind === 'con' ? (e as SimConstruct) : null;
  }

  /** Attacks damage only constructs of the attacker's enemies (and ownerless ones). */
  hostileConstruct(attacker: SimFighter, c: Construct): boolean {
    if (c.owner === attacker.id) return false;
    const owner = this.fighters.get(c.owner);
    return owner ? this.isEnemy(attacker, owner) : true;
  }

  /** Remove every entity on this client without telling anyone (round reset: every client does the same). */
  clearEntities(): void {
    for (const e of [...this.entities.values()]) this.dropEntity(e, 'cancel', e.pos, null, null, false);
    this.compact();
    this.wetProjectiles = 0;
    this.heatProjectiles = 0;
    this.dampenZones = 0;
  }

  // =========================================================================
  // ISim: queries
  // =========================================================================

  eye(f: Fighter, out: Vec3 = v3()): Vec3 {
    return this.ctl.eyePosition(f.body, out);
  }

  aimDir(f: Fighter, out: Vec3 = v3()): Vec3 {
    // A local fighter aims where its input looks this tick; the body catches up when it moves.
    if (f.local && f.alive && f.body.mode !== MoveMode.Locked) return dirFromYawPitch(f.intent.move.yaw, f.intent.move.pitch, out);
    return dirFromYawPitch(f.body.yaw, f.body.pitch, out);
  }

  private aimYaw(f: Fighter): number {
    return f.local && f.alive && f.body.mode !== MoveMode.Locked ? f.intent.move.yaw : f.body.yaw;
  }

  aimPoint(f: Fighter, maxDist: number, out: Vec3 = v3()): Vec3 {
    const eye = this.eye(f, this.tA);
    const dir = this.aimDir(f, this.tB);
    let best = maxDist;
    const h = this.col.raycast(eye, dir, maxDist, projectileCast, this.rayHit);
    if (h) best = h.t;
    const list = this.fighterList;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === f || !o.alive || o.body.mode === MoveMode.Ghost || o.body.mode === MoveMode.Burrow) continue;
      const t = sweepFighter(eye, dir, best, 0, o);
      if (t >= 0 && t < best) best = t;
    }
    out.x = eye.x + dir.x * best; out.y = eye.y + dir.y * best; out.z = eye.z + dir.z * best;
    return out;
  }

  aimGround(f: Fighter, maxDist: number, out: Vec3 = v3()): Vec3 {
    const eye = this.eye(f, this.tA);
    const dir = this.aimDir(f, this.tB);
    const pos = f.body.pos;
    let x: number, z: number, refY: number;
    const h = this.col.raycast(eye, dir, maxDist + 30, projectileCast, this.rayHit);
    if (h) {
      // a little short of the surface, so that a wall gives the ground on our side of it
      x = h.point.x - dir.x * 0.05; z = h.point.z - dir.z * 0.05; refY = h.point.y;
    } else {
      const fl = Math.hypot(dir.x, dir.z);
      const fx = fl > 1e-6 ? dir.x / fl : -Math.sin(f.body.yaw), fz = fl > 1e-6 ? dir.z / fl : -Math.cos(f.body.yaw);
      x = pos.x + fx * maxDist; z = pos.z + fz * maxDist; refY = eye.y;
    }
    const dx = x - pos.x, dz = z - pos.z;
    const d = Math.hypot(dx, dz);
    if (d > maxDist) { x = pos.x + (dx / d) * maxDist; z = pos.z + (dz / d) * maxDist; }
    out.x = x; out.z = z;
    out.y = this.col.groundHeight(x, z, Math.max(refY, pos.y + 1));
    return out;
  }

  muzzle(f: Fighter, side: number, out: Vec3 = v3()): Vec3 {
    const eye = this.eye(f, this.tC);
    const dir = this.aimDir(f, this.tD);
    const yaw = this.aimYaw(f);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    out.x = eye.x + dir.x * 0.5 + rx * side * 0.3;
    out.y = eye.y + dir.y * 0.5 - 0.25;
    out.z = eye.z + dir.z * 0.5 + rz * side * 0.3;
    return out;
  }

  chest(f: Fighter, out: Vec3 = v3()): Vec3 {
    const b = f.body;
    out.x = b.pos.x; out.y = b.pos.y + b.height * 0.6 * (f as SimFighter).rt.scale; out.z = b.pos.z;
    return out;
  }

  isEnemy(a: Fighter, b: Fighter): boolean {
    return a !== b && (a.team === 0 || a.team !== b.team);
  }

  hasStatus(f: Fighter, s: Status): boolean {
    return statusOn(f, s, this.time);
  }

  private gatherSphere(cx: number, cy: number, cz: number, radius: number, out: SimFighter[]): void {
    const list = this.fighterList;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (!f.alive || f.body.mode === MoveMode.Ghost) continue;
      if (capsuleDistance(f, cx, cy, cz) <= radius) out.push(f);
    }
  }

  fightersInSphere(center: Vec3, radius: number): SimFighter[] {
    const out = this.sphereOut;
    out.length = 0;
    this.gatherSphere(center.x, center.y, center.z, radius, out);
    return out;
  }

  private gatherCone(f: SimFighter, range: number, halfAngle: number, los: boolean, allies: boolean, out: SimFighter[]): void {
    const eye = this.eye(f, this.tA);
    const dir = this.aimDir(f, this.tB);
    const list = this.fighterList;
    const chest = this.tC;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === f || !o.alive || o.body.mode === MoveMode.Ghost || o.body.mode === MoveMode.Burrow) continue;
      if (!allies && !this.isEnemy(f, o)) continue;
      this.chest(o, chest);
      if (coneAngle(eye, dir, chest, range, o) > halfAngle) continue;
      if (los && !this.col.lineOfSight(eye, chest, projectileCast)) continue;
      out.push(o);
    }
  }

  /** Living enemies inside a cone from the eye along the aim. `los` defaults to true. The array is reused. */
  enemiesInCone(f: Fighter, range: number, halfAngle: number, los = true): SimFighter[] {
    const out = this.coneOut;
    out.length = 0;
    this.gatherCone(f as SimFighter, range, halfAngle, los, false, out);
    return out;
  }

  targetInCone(f: Fighter, range: number, halfAngle: number): SimFighter | null {
    const eye = this.eye(f, this.tA);
    const dir = this.aimDir(f, this.tB);
    const list = this.fighterList;
    const chest = this.tC;
    let best: SimFighter | null = null;
    let bestAngle = halfAngle;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === f || !o.alive || o.body.mode === MoveMode.Ghost || o.body.mode === MoveMode.Burrow || !this.isEnemy(f, o)) continue;
      this.chest(o, chest);
      const a = coneAngle(eye, dir, chest, range, o);
      if (a > bestAngle) continue;
      if (!this.col.lineOfSight(eye, chest, projectileCast)) continue;
      best = o;
      bestAngle = a;
    }
    return best;
  }

  constructsInSphere(center: Vec3, radius: number): SimConstruct[] {
    const out = this.constructOut;
    out.length = 0;
    const list = this.constructList;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.alive && constructTouchesSphere(c, center, radius)) out.push(c);
    }
    return out;
  }

  zonesAt(pos: Vec3): SimZone[] {
    const out = this.zoneOut;
    out.length = 0;
    const list = this.zoneList;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (z.alive && zoneContains(z, pos.x, pos.y, pos.z)) out.push(z);
    }
    return out;
  }

  lineOfSight(a: Vec3, b: Vec3): boolean {
    return this.col.lineOfSight(a, b, projectileCast);
  }

  obscured(a: Vec3, b: Vec3): boolean {
    return segmentObscured(this.zoneList, a, b);
  }

  // =========================================================================
  // ISim: consequences
  // =========================================================================

  hit(attacker: Fighter, victim: Fighter, spec: HitSpec, opts?: HitOpts): void {
    sendHit(this, attacker as SimFighter, victim as SimFighter, spec, opts, false, false);
  }

  hitSphere(attacker: Fighter, center: Vec3, radius: number, spec: HitSpec, opts?: AreaOpts): number {
    const a = attacker as SimFighter;
    if (!a.local || !(radius > 0)) return 0;
    // `center` is often a scratch vector that hooks may reuse while we work: keep our own copy
    const cx = center.x, cy = center.y, cz = center.z;
    const depth = this.areaDepth++;
    const list = this.areaPool[depth] ?? (this.areaPool[depth] = []);
    list.length = 0;
    this.gatherSphere(cx, cy, cz, radius, list);
    const falloff = opts && opts.falloff !== undefined ? opts.falloff : 1;
    const base = opts && opts.scale !== undefined ? opts.scale : 1;
    const wantLos = !opts || opts.los !== false;
    const ignore = opts ? opts.ignore : undefined;
    const from = v3(cx, cy + 0.3, cz);
    let count = 0;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (v === a) {
        if (!opts || !opts.self) continue;
      } else if (!this.isEnemy(a, v) && !(opts && opts.allies)) {
        continue;
      }
      if (ignore && ignore.indexOf(v.id) >= 0) continue;
      if (v.body.mode === MoveMode.Burrow) continue;
      const chest = this.chest(v);
      if (wantLos && !this.col.lineOfSight(from, chest, projectileCast)) continue;
      const k = clamp(capsuleDistance(v, cx, cy, cz) / radius, 0, 1);
      const o: HitOpts = { point: chest, scale: base * (1 + (falloff - 1) * k) };
      if (opts && opts.dir) {
        o.dir = opts.dir;
      } else {
        const dx = chest.x - cx, dz = chest.z - cz;
        if (dx * dx + dz * dz > 1e-4) o.dir = v3(dx, 0, dz);
      }
      if (opts && opts.entity) o.entity = opts.entity;
      if (opts && opts.ability) o.ability = opts.ability;
      sendHit(this, a, v, spec, o, false, false);
      count++;
    }
    this.areaDepth--;
    if (!opts || opts.constructs !== false) {
      const dmg = spec.damage * (spec.constructMul ?? 1) * base;
      if (dmg > 0 || spec.verb !== 'none') {
        const point = v3(cx, cy, cz);
        const cons = this.constructList;
        const n = cons.length;
        for (let i = 0; i < n; i++) {
          const c = cons[i];
          if (c.alive && this.hostileConstruct(a, c) && constructTouchesSphere(c, point, radius)) this.damageConstruct(a, c, dmg, spec.verb, point);
        }
      }
    }
    chemArea(this, a, spec.verb, v3(cx, cy, cz), radius, opts && opts.dir ? opts.dir : null);
    return count;
  }

  hitCone(attacker: Fighter, range: number, halfAngle: number, spec: HitSpec, opts?: AreaOpts): number {
    const a = attacker as SimFighter;
    if (!a.local || !(range > 0)) return 0;
    const eye = this.eye(a);
    const dir = this.aimDir(a);
    const depth = this.areaDepth++;
    const list = this.areaPool[depth] ?? (this.areaPool[depth] = []);
    list.length = 0;
    this.gatherCone(a, range, halfAngle, !opts || opts.los !== false, !!(opts && opts.allies), list);
    const falloff = opts && opts.falloff !== undefined ? opts.falloff : 1;
    const base = opts && opts.scale !== undefined ? opts.scale : 1;
    const ignore = opts ? opts.ignore : undefined;
    let count = 0;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (ignore && ignore.indexOf(v.id) >= 0) continue;
      const chest = this.chest(v);
      const dist = Math.hypot(chest.x - eye.x, chest.y - eye.y, chest.z - eye.z);
      const o: HitOpts = { point: chest, scale: base * (1 + (falloff - 1) * clamp(dist / range, 0, 1)) };
      if (opts && opts.dir) o.dir = opts.dir;
      if (opts && opts.entity) o.entity = opts.entity;
      if (opts && opts.ability) o.ability = opts.ability;
      sendHit(this, a, v, spec, o, false, false);
      count++;
    }
    this.areaDepth--;
    if (!opts || opts.constructs !== false) {
      const dmg = spec.damage * (spec.constructMul ?? 1) * base;
      if (dmg > 0 || spec.verb !== 'none') {
        const cons = this.constructList;
        const n = cons.length;
        const mid = v3();
        for (let i = 0; i < n; i++) {
          const c = cons[i];
          if (!c.alive || !this.hostileConstruct(a, c)) continue;
          mid.x = c.pos.x; mid.y = c.pos.y + c.height * 0.5; mid.z = c.pos.z;
          const dx = mid.x - eye.x, dy = mid.y - eye.y, dz = mid.z - eye.z;
          const dist = Math.hypot(dx, dy, dz);
          const reach = Math.max(c.def.size[0], c.def.size[2]) * c.scale * 0.5;
          if (dist > range + reach) continue;
          if (dist > reach) {
            const cos = (dx * dir.x + dy * dir.y + dz * dir.z) / dist;
            const angle = Math.acos(clamp(cos, -1, 1)) - Math.asin(Math.min(1, reach / dist));
            if (angle > halfAngle) continue;
          }
          this.damageConstruct(a, c, dmg, spec.verb, mid);
        }
      }
    }
    const r = range * 0.5;
    chemArea(this, a, spec.verb, v3(eye.x + dir.x * r, eye.y + dir.y * r, eye.z + dir.z * r), r, dir);
    return count;
  }

  damageConstruct(attacker: Fighter, c: Construct, damage: number, verb: Verb, point?: Vec3): void {
    if (!attacker.local || !c.alive || !(damage >= 0)) return;
    const p = point ?? c.pos;
    if (this.net.isHost) hostDamageConstruct(this, c as SimConstruct, damage, verb, attacker.id, p);
    else this.net.send({ t: 'cd', id: c.id, from: attacker.id, dmg: damage, v: verb, p: [p.x, p.y, p.z] }, 'host');
  }

  heal(source: Fighter, target: Fighter, amount: number): void {
    if (!source.local || !target.alive || !(amount > 0)) return;
    if (target.local) {
      this.applyHeal(target as SimFighter, amount, source.id);
    } else {
      // the target's owner applies it; show and count our share now
      const shown = Math.min(amount, Math.max(0, target.maxHp - target.hp));
      source.stats.healing += shown;
      this.events.emit('heal', { f: target, amount: shown, by: source.id });
      this.net.send({ t: 'heal', to: target.id, from: source.id, amt: amount }, target.id);
    }
  }

  private applyHeal(f: SimFighter, amount: number, by: number): void {
    if (!f.alive) return;
    let actual: number;
    if (this.rules.damageMode === 'knockback') {
      actual = Math.min(amount, f.strain);
      f.strain -= actual;
    } else {
      actual = Math.min(amount, Math.max(0, f.maxHp - f.hp));
      f.hp += actual;
    }
    const src = by >= 0 ? this.fighters.get(by) : undefined;
    if (src) src.stats.healing += actual;
    this.events.emit('heal', { f, amount: actual, by });
  }

  /** Continuous healing of a local fighter (zones, hot springs): applied at once, announced in batches. */
  trickleHeal(f: SimFighter, amount: number, by: number): void {
    if (!f.local || !f.alive || !(amount > 0)) return;
    let actual: number;
    if (this.rules.damageMode === 'knockback') {
      actual = Math.min(amount, f.strain);
      f.strain -= actual;
    } else {
      actual = Math.min(amount, Math.max(0, f.maxHp - f.hp));
      f.hp += actual;
    }
    if (actual <= 0) return;
    const rt = f.rt;
    if (rt.healAcc > 0 && rt.healBy !== by) this.flushHeal(f);
    if (rt.healAcc === 0) rt.healAt = this.time + HEAL_BATCH;
    rt.healAcc += actual;
    rt.healBy = by;
  }

  private flushHeal(f: SimFighter): void {
    const rt = f.rt;
    if (rt.healAcc <= 0) return;
    const amount = rt.healAcc;
    rt.healAcc = 0;
    const src = rt.healBy >= 0 ? this.fighters.get(rt.healBy) : undefined;
    if (src) src.stats.healing += amount;
    this.events.emit('heal', { f, amount, by: rt.healBy });
  }

  addStatus(source: Fighter, target: Fighter, status: Status, duration: number, mag?: number): void {
    if (!source.local || !(duration > 0)) return;
    if (target === source) {
      applyStatus(this, target as SimFighter, status, duration, mag, source.id);
      return;
    }
    if (!HELPFUL[status] || this.isEnemy(source, target)) return;
    if (target.local) applyStatus(this, target as SimFighter, status, duration, mag, source.id);
    else this.net.send({ t: 'st', to: target.id, from: source.id, s: status, dur: duration, mag: mag ?? DEFAULT_MAG[status] }, target.id);
  }

  clearStatus(f: Fighter, status: Status): void {
    if (f.local) removeStatus(this, f as SimFighter, status);
    else this.net.send({ t: 'st', to: f.id, from: this.net.myId, s: status, dur: 0, mag: 0 }, f.id);
  }

  addShield(source: Fighter, target: Fighter, amount: number): void {
    if (!source.local || !target.alive || !(amount > 0)) return;
    if (target !== source && this.isEnemy(source, target)) return;
    if (target.local) this.applyShield(target as SimFighter, amount);
    else this.net.send({ t: 'heal', to: target.id, from: source.id, amt: 0, sh: amount }, target.id);
  }

  private applyShield(f: SimFighter, amount: number): void {
    if (!f.alive) return;
    f.shield = Math.min(SHIELD_MAX, f.shield + amount);
    f.rt.shieldDecayAt = this.time + SHIELD_HOLD;
  }

  spawnProjectile(ownerIn: Fighter, arch: string, opts?: SpawnProjectileOpts): SimProjectile {
    const owner = ownerIn as SimFighter;
    if (!owner.local) throw new Error(`spawnProjectile(${arch}): fighter ${owner.id} is not simulated on this client`);
    const def = projectileDef(arch);
    const origin = v3();
    if (opts && opts.origin) {
      origin.x = opts.origin.x; origin.y = opts.origin.y; origin.z = opts.origin.z;
    } else {
      this.muzzle(owner, 0, origin);
      // hugging a wall: never start on its far side
      const eye = this.eye(owner, this.tA);
      if (!this.col.lineOfSight(eye, origin, projectileCast)) { origin.x = eye.x; origin.y = eye.y - 0.25; origin.z = eye.z; }
    }
    const dir = v3();
    if (opts && opts.dir) {
      dir.x = opts.dir.x; dir.y = opts.dir.y; dir.z = opts.dir.z;
    } else {
      const reach = def.range !== undefined ? Math.max(def.range, 4) : 80;
      const at = this.aimPoint(owner, reach, this.tC);
      dir.x = at.x - origin.x; dir.y = at.y - origin.y; dir.z = at.z - origin.z;
      const aim = this.aimDir(owner, this.tD);
      const l = Math.hypot(dir.x, dir.y, dir.z);
      // too close to converge sensibly (or behind the muzzle): shoot straight along the aim
      if (l < 1.5 || (dir.x * aim.x + dir.y * aim.y + dir.z * aim.z) / l < 0.5) { dir.x = aim.x; dir.y = aim.y; dir.z = aim.z; }
    }
    const l = Math.hypot(dir.x, dir.y, dir.z);
    if (l > 1e-9) { dir.x /= l; dir.y /= l; dir.z /= l; } else { this.aimDir(owner, dir); }
    const charge = clamp(opts && opts.charge !== undefined ? opts.charge : 0, 0, 1);
    let damageMul = opts && opts.damageMul !== undefined ? opts.damageMul : 1;
    if (this.releaseFighter === owner) damageMul *= this.releaseMul; // a winded strike stays weak in flight
    const target = opts && opts.target !== undefined ? opts.target : -1;
    const turns = opts && opts.turns !== undefined ? Math.max(0, Math.floor(opts.turns)) : 0;
    const p = createProjectile(this, this.entityId(owner), arch, owner.id, owner.team, this.time, origin, dir, charge, damageMul, target, turns, true);
    this.addEntity(p);
    this.net.send({
      t: 'sp', id: p.id, a: arch, o: owner.id, tm: this.time, p: [p.pos.x, p.pos.y, p.pos.z], d: [dir.x, dir.y, dir.z],
      c: charge, dm: damageMul, tg: target, tn: turns,
    }, 'all');
    return p;
  }

  spawnZone(ownerIn: Fighter, arch: string, pos: Vec3, opts?: { yaw?: number; radius?: number; life?: number; charge?: number }): SimZone {
    const owner = ownerIn as SimFighter;
    if (!owner.local) throw new Error(`spawnZone(${arch}): fighter ${owner.id} is not simulated on this client`);
    const def = zoneDef(arch);
    const radius = opts && opts.radius !== undefined ? opts.radius : def.radius;
    let life = opts && opts.life !== undefined ? opts.life : def.life;
    if (def.blownAway && this.env.wind > 0) life *= 1 - 0.5 * clamp(this.env.wind, 0, 1);
    const yaw = opts && opts.yaw !== undefined ? opts.yaw : this.aimYaw(owner);
    const charge = clamp(opts && opts.charge !== undefined ? opts.charge : 0, 0, 1);
    const z = createZone(this.entityId(owner), arch, owner.id, owner.team, this.time, pos, yaw, radius, life, charge, true);
    this.addEntity(z);
    this.net.send({
      t: 'sz', id: z.id, a: arch, o: owner.id, tm: this.time, p: [z.pos.x, z.pos.y, z.pos.z], y: yaw, r: radius, l: life, c: charge,
    }, 'all');
    if (def.onSpawn) {
      try { def.onSpawn(this, z); } catch (err) { console.error(`[sim] ${arch} onSpawn threw`, err); }
    }
    return z;
  }

  spawnConstruct(owner: Fighter, arch: string, pos: Vec3, opts?: { yaw?: number; scale?: number; life?: number }): SimConstruct | null {
    return this.raiseConstruct(owner as SimFighter, arch, pos, opts, false);
  }

  /** `spawnConstruct`, with `force` skipping the "owner must stand on the ground" rule (constructs left by projectiles). */
  raiseConstruct(
    owner: SimFighter, arch: string, pos: Vec3, opts: { yaw?: number; scale?: number; life?: number } | undefined, force: boolean,
  ): SimConstruct | null {
    if (!owner.local) return null;
    const def = constructDef(arch);
    if (!force && def.needsGround !== false && !owner.body.grounded) return null;
    const x = snapGrid(pos.x), z = snapGrid(pos.z);
    const yaw = snapYaw(opts && opts.yaw !== undefined ? opts.yaw : this.aimYaw(owner));
    const scale = opts && opts.scale !== undefined && opts.scale > 0 ? opts.scale : 1;
    const life = opts && opts.life !== undefined ? opts.life : def.life;
    const y = constructBaseY(this, def, x, pos.y, z, scale);
    if (def.shape !== 'sheet' && def.shape !== 'slab') {
      // bad ground: far below the point asked for, in lava, or under deep water
      if (pos.y - y > 3) return null;
      const fl = this.world.fluidAt(x, z);
      if (fl && fl.level > y && (fl.kind === FluidKind.Lava || fl.level - y > 1.2)) return null;
    }
    const c = createConstruct(this.entityId(owner), arch, owner.id, owner.team, this.time, v3(x, y, z), yaw, scale, life, true);
    if (constructBlocked(this, c)) return null;
    placeConstruct(this, c);
    this.addEntity(c);
    owner.stats.constructsBuilt++;
    this.net.send({ t: 'sc', id: c.id, a: arch, o: owner.id, tm: this.time, p: [x, y, z], y: yaw, s: scale, l: life }, 'all');
    enforceConstructCaps(this, owner.id);
    if (c.alive) constructRiseHit(this, c, owner);
    return c;
  }

  removeEntity(e: Entity, reason: RemoveReason = 'cancel'): void {
    if (!e.alive) return;
    if (e.kind === 'proj' && e.local) endProjectile(this, e as SimProjectile, reason, e.pos, null, null);
    else this.dropEntity(e, reason, e.pos, null, e.kind === 'con' ? e.def.surface : null, true);
  }

  /** Emits the cue here and, when `owner` is simulated here, on every other client. */
  cue(name: string, owner: Fighter, opts?: { pos?: Vec3; dir?: Vec3; scale?: number; dur?: number; target?: number }): void {
    const pos = opts && opts.pos ? v3(opts.pos.x, opts.pos.y, opts.pos.z) : this.chest(owner);
    const dir = opts && opts.dir ? v3(opts.dir.x, opts.dir.y, opts.dir.z) : this.aimDir(owner);
    const c: Cue = {
      name, owner: owner.id, pos, dir,
      scale: opts && opts.scale !== undefined ? opts.scale : 1,
      dur: opts && opts.dur !== undefined ? opts.dur : 0,
      target: opts && opts.target !== undefined ? opts.target : -1,
    };
    this.events.emit('cue', c);
    if (owner.local) this.net.send({ t: 'cue', c }, 'all');
  }

  /** Guard feedback of a local fighter (block, break, Turn), shown here and on every other client. */
  guardCue(f: SimFighter, what: 'block' | 'break' | 'turn', pos: Vec3): void {
    if (what === 'turn') f.stats.turns++;
    const at = v3(pos.x, pos.y, pos.z);
    this.events.emit('guard', { f, what, pos: at });
    this.net.send({ t: 'guard', f: f.id, w: what, p: [at.x, at.y, at.z] }, 'all');
  }

  /** Environmental damage to a local fighter. See `worldHurt` in ./resolve. */
  worldHurt(f: SimFighter, amount: number, element: ElementId, cause: 'lava' | 'burn' | 'fall' | 'zone', by: number): boolean {
    return worldHurt(this, f, amount, element, cause, by);
  }

  // =========================================================================
  // ISim: the caster's own body
  // =========================================================================

  impulse(f: Fighter, vel: Vec3, stagger?: number): void {
    if (!f.local || !f.alive) return;
    const now = this.time;
    if (f.statuses[Status.Rooted].until > now || f.statuses[Status.Frozen].until > now) return;
    this.ctl.applyImpulse(f.body, vel, stagger ?? 0);
  }

  dash(fIn: Fighter, dir: Vec3, distance: number, duration: number, opts?: { dodge?: number; keep?: number }): void {
    const f = fIn as SimFighter;
    if (!f.local || !f.alive || !(duration > 0)) return;
    const now = this.time;
    if (f.statuses[Status.Rooted].until > now || f.statuses[Status.Frozen].until > now) return;
    let dx = dir.x, dy = dir.y, dz = dir.z;
    const l = Math.hypot(dx, dy, dz);
    if (l < 1e-6) return;
    dx /= l; dy /= l; dz /= l;
    const speed = distance / duration;
    const body = f.body;
    const rt = f.rt;
    this.ctl.setMode(body, MoveMode.Dash, duration);
    body.vel.x = dx * speed; body.vel.y = dy * speed; body.vel.z = dz * speed;
    if (dy > 0.05) { body.grounded = false; body.groundDynId = -1; }
    rt.inDash = true;
    rt.dashKeep = opts && opts.keep !== undefined ? opts.keep : -1;
    rt.dashSpeed = speed;
    rt.dashX = dx; rt.dashY = dy; rt.dashZ = dz;
    if (opts && opts.dodge !== undefined && opts.dodge > 0) {
      rt.dodgeFrom = now;
      f.dodgeUntil = now + opts.dodge;
    }
    this.events.emit('body', { f, what: 'dash', power: speed, surface: body.groundSurface });
  }

  setMode(f: Fighter, mode: MoveMode, duration?: number): void {
    if (!f.local || !f.alive) return;
    if (f.statuses[Status.Frozen].until > this.time && mode !== MoveMode.Locked) return;
    this.ctl.setMode(f.body, mode, duration ?? 0);
    if (mode !== MoveMode.Dash) (f as SimFighter).rt.inDash = false;
  }

  teleport(fIn: Fighter, pos: Vec3, snap?: boolean): void {
    const f = fIn as SimFighter;
    if (!f.local) return;
    this.ctl.teleport(f.body, pos, snap === true);
    const rt = f.rt;
    rt.tp = (rt.tp + 1) & 255;
    rt.lastX = f.body.pos.x; rt.lastZ = f.body.pos.z;
    rt.inDash = false;
  }

  spendBreath(f: Fighter, amount: number): void {
    if (!f.local || !(amount > 0)) return;
    f.breath = Math.max(0, f.breath - amount);
    f.lastSpendAt = this.time;
  }

  addBreath(f: Fighter, amount: number): void {
    if (!f.local || !(amount > 0)) return;
    f.breath = Math.min(TUNING.breathMax, f.breath + amount);
  }

  addUlt(fIn: Fighter, percent: number): void {
    const f = fIn as SimFighter;
    if (!f.local || !f.alive || !Number.isFinite(percent)) return;
    f.ult = clamp(f.ult + percent, 0, 100);
    if (f.ult >= 100) {
      if (!f.rt.ultReadySent) {
        f.rt.ultReadySent = true;
        this.events.emit('ultReady', { f });
      }
    } else {
      f.rt.ultReadySent = false;
    }
  }

  adjustCooldown(f: Fighter, slot: Slot, seconds: number): void {
    if (!f.local || !Number.isFinite(seconds) || SLOTS.indexOf(slot) < 0) return;
    const s = f.slots[slot];
    const now = this.time;
    if (s.readyAt > 0) {
      s.readyAt = Math.max(now, s.readyAt + seconds);
    } else if (seconds > 0) {
      // ready: put one use on cooldown
      if (s.charges > 0 && slot !== 'guard') s.charges--;
      s.readyAt = now + seconds;
    }
    if (slot !== 'guard' && s.charges > maxCharges(f.def, slot)) s.charges = maxCharges(f.def, slot);
  }
}

function compactList<T extends { alive: boolean }>(list: T[]): void {
  let w = 0;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e.alive) list[w++] = e;
  }
  list.length = w;
}

/** Distance from a point to the surface of a fighter's capsule (0 inside). */
function capsuleDistance(f: SimFighter, x: number, y: number, z: number): number {
  const b = f.body;
  const s = f.rt.scale;
  const r = b.radius * s;
  const lo = b.pos.y + r;
  const hi = Math.max(lo, b.pos.y + b.height * s - r);
  const cy = y < lo ? lo : y > hi ? hi : y;
  const d = Math.hypot(x - b.pos.x, y - cy, z - b.pos.z) - r;
  return d > 0 ? d : 0;
}

/**
 * Angle between an aim and a target, less the angle its body covers; Infinity when out of range.
 * Point-blank targets always count.
 */
function coneAngle(eye: Vec3, dir: Vec3, chest: Vec3, range: number, o: SimFighter): number {
  const dx = chest.x - eye.x, dy = chest.y - eye.y, dz = chest.z - eye.z;
  const dist = Math.hypot(dx, dy, dz);
  const r = o.body.radius * o.rt.scale + 0.2;
  if (dist > range + r) return Infinity;
  if (dist <= r + 0.3) return 0;
  const cos = (dx * dir.x + dy * dir.y + dz * dir.z) / dist;
  const a = Math.acos(cos > 1 ? 1 : cos < -1 ? -1 : cos) - Math.asin(Math.min(1, r / dist));
  return a > 0 ? a : 0;
}
