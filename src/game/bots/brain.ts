// One bot: reads the simulation the way a player reads the screen and writes
// `fighter.intent` every tick.
//
// The work is split in two. Every tick (cheap, no allocation): remember where
// the target was, turn the view, time the buttons, steer. Every few ticks
// ("think", staggered between bots by the manager): who can I see, who do I
// fight, what is coming at me, which ability next, which way is safe to walk.
//
// Human limits are built in rather than added as noise on top: the bot acts on
// what it saw `reaction` seconds ago (extrapolated, as a person tracks a moving
// thing), turns with a damped, rate-limited view, aims with an error that
// wanders, and decides once per threat whether it deals with it at all.

import { makeRng, v3, yawFromDir, type Rng, type Vec3 } from '../../core/math';
import { MoveMode } from '../../sim/physics/api';
import type { SimFighter } from '../../sim/fighter';
import type { SimProjectile } from '../../sim/projectiles';
import type { Sim } from '../../sim/sim';
import { HELPFUL } from '../../sim/statuses';
import { HitFlag, Status, TUNING, type Cue, type FighterDef, type HitResult, type SimEvents } from '../../sim/types';
import { lobPitch, lobTime, smoothAngle, smoothOut, wrapPi } from './aim';
import { ABILITY_SLOTS, AimMode, kitInfo, SLOT_HEAVY, SLOT_MOBILITY, SLOT_STRIKE, type KitInfo, type SlotInfo } from './kit';
import { Hazard, Nav, SAFE_DROP, zoneHarms } from './nav';
import { PERSONAS, skillParams, type Persona, type SkillParams } from './persona';
import type { BotDebug, BotGoal, BotOptions, BotState, Temperament } from './types';

/** Ticks between two "think" passes of one bot. */
export const THINK_TICKS = 6;

/** The training dummy: a brain attached to one does nothing, and no bot fights one. */
export const DUMMY_ID = 'dummy';

// ---- what the bot remembers of its target, per sample ----
const TRACK = 48;
const F_GUARD = 1;
/** Winding up or charging something bigger than a strike. */
const F_WINDUP = 2;
const F_HEAVY = 4;
/** Recovering from something bigger than a strike: an opening. */
const F_RECOVER = 8;
const F_CONTROLLED = 16;
const F_AIR = 32;
const F_ATTACKING = 64;
const F_FACING = 128;

// ---- the button state machine ----
const ACT_NONE = 0;
/** A short press: a strike, or an ability that fires by itself. */
const ACT_TAP = 1;
/** A press held for a charge or a channel. */
const ACT_HOLD = 2;

const FOV_COS = Math.cos(80 * Math.PI / 180);
const VIEW_DIST = 85;
const HEAR_DIST = 5;
const PITCH_LIMIT = 1.4;
const DANGERS = 6;
const THREATS = 8;
const SCAN_BUDGET = 4;

const T1: Vec3 = v3();
const T2: Vec3 = v3();

const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);

interface Danger {
  until: number;
  seenAt: number;
  /** 0 circle, 1 line, 2 cone. */
  kind: number;
  x: number; y: number; z: number;
  dx: number; dz: number;
  scale: number;
  owner: number;
  /** 0 undecided, 1 dodge, 2 ignore. */
  answer: number;
}

export class BotBrain {
  readonly sim: Sim;
  readonly fighterId: number;
  /** Live view for tests and overlays. The object is reused. */
  readonly debug: BotDebug = {
    state: 'idle', target: -1, targetVisible: false, ability: '', slot: '', distance: -1, reflex: '',
    thinks: 0, attacks: 0, hesitations: 0, whiffs: 0, guards: 0, turns: 0, dodges: 0, unstuck: 0,
  };

  private temper: Temperament;
  private persona: Persona;
  private readonly sp: SkillParams;
  private goal: BotGoal = { kind: 'fight' };
  private readonly goalPos: Vec3 = v3();
  private readonly rng: Rng;
  private readonly nav: Nav;
  private peers: readonly BotBrain[] | null = null;
  private readonly offs: (() => void)[] = [];

  private kit: KitInfo | null = null;
  private seenDef: FighterDef | null = null;
  /** Attached to a training dummy: nothing to do, ever. */
  private inert = false;
  private restTicks = 0;
  private now = 0;
  private tick = 0;
  private phase = 0;
  private started = false;
  private wasAlive = true;
  private state: BotState = 'idle';

  // ---- self ----
  private hpFrac = 1;
  private breath = 100;
  /** Out of Breath: no attacks until some of it is back. */
  private winded = false;
  private locked = false;
  private rooted = false;
  private hushed = false;
  private viewDist = VIEW_DIST;
  private readonly home: Vec3 = v3();

  // ---- view ----
  private yaw = 0;
  private pitch = 0;
  private yawVel = 0;
  private pitchVel = 0;
  private wantYaw = 0;
  private wantPitch = 0;
  private errYaw = 0;
  private errPitch = 0;
  private errYawT = 0;
  private errPitchT = 0;
  private errNextAt = 0;
  private settleFrom = 0;
  private ovYaw = 0;
  private ovPitch = 0;
  private ovUntil = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private lookNextAt = 0;
  private glance = 0;
  private glanceUntil = 0;

  // ---- target ----
  private targetId = -1;
  private targetVisible = false;
  private targetSeenAt = -1e9;
  private holdFire = false;
  private scanStart = 0;
  private readonly tt = new Float64Array(TRACK);
  private readonly tx = new Float32Array(TRACK);
  private readonly ty = new Float32Array(TRACK);
  private readonly tz = new Float32Array(TRACK);
  private readonly tvx = new Float32Array(TRACK);
  private readonly tvy = new Float32Array(TRACK);
  private readonly tvz = new Float32Array(TRACK);
  private readonly tf = new Uint8Array(TRACK);
  /** Seconds until the wind-up seen in the sample releases (-1 = a charge: unknown). */
  private readonly tw = new Float32Array(TRACK);
  /** When that wind-up began: one answer per wind-up. */
  private readonly tk = new Float64Array(TRACK);
  private readonly tr = new Float32Array(TRACK);
  private trackHead = 0;
  private trackCount = 0;
  /** The target as the bot believes it is now. */
  private pValid = false;
  private pX = 0;
  private pY = 0;
  private pZ = 0;
  private pVx = 0;
  private pVy = 0;
  private pVz = 0;
  private pChest = 1.1;
  private pFlags = 0;
  private pWindAt = 0;
  private pWindRem = -1;
  private pWindKey = 0;
  private pReach = 5;
  private pDist = 0;
  private pFlat = 0;
  private tGroundY = 0;

  // ---- who hurt me, and what I heard ----
  private attackerId = -1;
  private attackedAt = -1e9;
  private pressure = 0;
  private pressureAt = -1e9;
  private pressureRolled = false;
  private noiseX = 0;
  private noiseZ = 0;
  private noiseAt = -1e9;

  // ---- plan ----
  private planSlot = -1;
  private planEscape = false;
  private bandSlot = -1;
  private bandLo = 0;
  private bandHi = 3;
  private burstReady = false;
  private lastUsed = -1;
  private readonly usedAt = new Float64Array(ABILITY_SLOTS.length).fill(-1e9);
  private readonly planNoise = new Float32Array(ABILITY_SLOTS.length).fill(1);
  private planNoiseAt = 0;
  private readonly blockedUntil = new Float64Array(ABILITY_SLOTS.length);
  /** Times each ability was used, and whether it has ever done anything to anyone: three duds and it is set aside. */
  private readonly uses = new Uint16Array(ABILITY_SLOTS.length);
  private readonly worked = new Uint8Array(ABILITY_SLOTS.length);
  private readonly retryAt = new Float64Array(ABILITY_SLOTS.length);
  private nextActAt = 0;
  private rolled = false;
  private whiffUntil = 0;
  private whiffKick = 0;
  private strikeCount = 0;
  private afterBusy = false;
  private threatened = false;
  private threatenedClose = false;

  // ---- buttons ----
  private actKind = ACT_NONE;
  private actSlot = -1;
  private actT = 0;
  private actLen = 0;
  private actHold = 0;
  private actSeen = false;
  private actCharges = 0;
  private actReadyAt = 0;
  private guardFrom = 0;
  private guardUntil = 0;
  private guardHeld = 0;
  private guardWasDown = false;
  private overGuardAt = 0;
  private lastHeavyAt = -1e9;
  /** The heavy's turn comes round again from here. */
  private heavyFrom = 0;
  private punishUntil = 0;
  private reflexSlot = -1;
  private reflexUntil = 0;
  private windKey = -1e9;

  // ---- threats ----
  private readonly thrId = new Int32Array(THREATS).fill(-1);
  private readonly thrAt = new Float64Array(THREATS);
  private readonly thrDone = new Uint8Array(THREATS);
  private thrNext = 0;
  private readonly dangers: Danger[] = [];
  private dangerCount = 0;
  private zoneAnswerId = -1;
  private zoneAnswer = 0;

  // ---- movement ----
  /** What the behaviour wants: a direction on the ground, 0–1 speed. */
  private wishX = 0;
  private wishZ = 0;
  private wishSpeed = 0;
  private wishSprint = false;
  private wishDropY = 0;
  private wishSwim = false;
  /** What navigation allows. */
  private mvX = 0;
  private mvZ = 0;
  private mvSpeed = 0;
  private mvSprint = false;
  private strafeSign = 1;
  private strafeFlipAt = 0;
  private sidePref = 1;
  private sideUntil = 0;
  private dodgeX = 0;
  private dodgeZ = 0;
  private dodgeUntil = 0;
  private evadeX = 0;
  private evadeZ = 0;
  private evadeUntil = 0;
  private jumpTick = -1;
  private jumpHoldUntil = 0;
  private jumpNextAt = 0;
  private stuckX = 0;
  private stuckZ = 0;
  private stuckAt = 0;
  private stuckLevel = 0;
  private freeUntil = 0;
  private freeX = 0;
  private freeZ = 0;

  // ---- moods ----
  private panicUntil = 0;
  private panicNextAt = 0;
  private celebrateUntil = 0;
  private retreatUntil = 0;
  private retreatNextAt = 0;
  /** Going in: nothing has landed for a while, or the target is nearly done. */
  private pressUntil = 0;
  /** 0–1: how far the misses have pulled it in from its favoured distance (shots that land let it out again). */
  private closeIn = 0;
  private checkAt = 0;
  private checkHp = 0;
  private stalls = 0;

  // ---- roaming ----
  private hasDest = false;
  private destX = 0;
  private destY = 0;
  private destZ = 0;
  private destUntil = 0;
  private destPoint = -1;
  private pauseUntil = 0;
  private huntNextAt = 0;
  private destExact = false;

  constructor(sim: Sim, fighterId: number, opts: BotOptions) {
    this.sim = sim;
    this.fighterId = fighterId;
    this.temper = PERSONAS[opts.temperament] ? opts.temperament : 'brawler';
    this.persona = PERSONAS[this.temper];
    this.sp = skillParams(opts.skill);
    const seed = Number.isFinite(opts.seed) ? opts.seed : 1;
    this.rng = makeRng((seed ^ Math.imul(fighterId + 1, 0x9e3779b1)) >>> 0);
    this.nav = new Nav(sim);
    this.strafeSign = this.rng.chance(0.5) ? 1 : -1;
    this.sidePref = this.strafeSign;
    this.phase = ((fighterId % THINK_TICKS) + THINK_TICKS) % THINK_TICKS;
    for (let i = 0; i < DANGERS; i++) {
      this.dangers.push({ until: 0, seenAt: 0, kind: 0, x: 0, y: 0, z: 0, dx: 0, dz: 0, scale: 0, owner: -1, answer: 0 });
    }
    this.offs.push(sim.events.on('hit', this.onHit));
    this.offs.push(sim.events.on('ko', this.onKo));
    this.offs.push(sim.events.on('cue', this.onCue));
    this.offs.push(sim.events.on('respawn', this.onRespawn));
    this.offs.push(sim.events.on('status', this.onStatus));
  }

  // =========================================================================
  // Public controls
  // =========================================================================

  get temperament(): Temperament { return this.temper; }
  get skill(): number { return this.sp.skill; }
  /** True while the brain is attached to a training dummy (it then does nothing at all). */
  get dormant(): boolean { return this.inert; }

  setSkill(skill: number): void {
    skillParams(skill, this.sp);
  }

  setTemperament(t: Temperament): void {
    if (!PERSONAS[t]) return;
    this.temper = t;
    this.persona = PERSONAS[t];
    this.panicUntil = 0;
    this.celebrateUntil = 0;
  }

  setGoal(goal: BotGoal): void {
    this.goal = goal;
    if (goal.kind === 'defend' || goal.kind === 'hold') {
      this.goalPos.x = goal.pos.x; this.goalPos.y = goal.pos.y; this.goalPos.z = goal.pos.z;
    }
    this.hasDest = false;
    this.destPoint = -1;
    this.pauseUntil = 0;
    if (goal.kind === 'idle') this.dropTarget();
  }

  /** Which tick of every THINK_TICKS this bot does its thinking on (the manager spreads these out). */
  setThinkPhase(phase: number): void {
    const p = Number.isFinite(phase) ? Math.floor(phase) : 0;
    this.phase = ((p % THINK_TICKS) + THINK_TICKS) % THINK_TICKS;
  }

  /** The other brains of the same manager, so that bots do not all pick the same victim. */
  setPeers(peers: readonly BotBrain[] | null): void {
    this.peers = peers;
  }

  /** Stop listening to the simulation. The brain must not be updated afterwards. */
  dispose(): void {
    for (let i = 0; i < this.offs.length; i++) this.offs[i]();
    this.offs.length = 0;
  }

  // =========================================================================
  // The tick
  // =========================================================================

  /** Write the fighter's intent for the next simulation tick. Call once per tick, before `sim.step`. */
  update(dt: number): void {
    // a training dummy: look again only now and then, in case the fighter was given a real kit
    if (this.inert && (++this.restTicks & 31) !== 0) return;
    const sim = this.sim;
    const f = sim.fighters.get(this.fighterId);
    if (!f) { this.debug.state = 'gone'; return; }
    if (f.def !== this.seenDef) {
      this.seenDef = f.def;
      this.inert = f.def.id === DUMMY_ID;
      if (this.inert) {
        this.dropTarget();
        this.endAct();
        this.planSlot = -1;
        this.state = 'idle';
        this.rest(f);
        this.publish();
      } else {
        this.started = false;
      }
    }
    if (this.inert || !f.local) return;
    if (!(dt > 0) || !Number.isFinite(dt)) dt = 1 / 60;
    const now = sim.time;
    if (!this.started || now < this.now - 0.5) this.begin(f, now);
    this.now = now;
    this.tick++;
    if (!this.kit || this.kit.def !== f.def) {
      this.kit = kitInfo(f.def);
      this.planSlot = -1;
      this.endAct();
      this.uses.fill(0);
      this.worked.fill(0);
      this.retryAt.fill(0);
    }

    if (!f.alive) {
      if (this.wasAlive) { this.wasAlive = false; this.reset(f); }
      this.state = 'dead';
      this.release(f);
      this.publish();
      return;
    }
    if (!this.wasAlive) { this.wasAlive = true; this.reset(f); this.setHome(f); }

    this.track(f);
    if ((this.tick + this.phase) % THINK_TICKS === 0) this.think(f);
    this.aim(f, dt);
    this.buttons(f, dt);
    this.move(f);
    this.publish();
  }

  private begin(f: SimFighter, now: number): void {
    this.started = true;
    this.now = now;
    this.yaw = Number.isFinite(f.body.yaw) ? f.body.yaw : 0;
    this.pitch = 0;
    this.lookYaw = this.yaw;
    this.lookPitch = 0;
    this.wasAlive = f.alive;
    this.reset(f);
    this.setHome(f);
  }

  private setHome(f: SimFighter): void {
    this.home.x = f.body.pos.x; this.home.y = f.body.pos.y; this.home.z = f.body.pos.z;
    this.stuckX = f.body.pos.x; this.stuckZ = f.body.pos.z; this.stuckAt = this.sim.time;
  }

  /** Forget everything that belongs to one life. */
  private reset(f: SimFighter): void {
    const now = this.sim.time;
    this.dropTarget();
    this.endAct();
    this.planSlot = -1;
    this.nextActAt = now + 0.2 + this.rng.next() * 0.3;
    this.guardFrom = 0; this.guardUntil = 0; this.guardHeld = 0; this.guardWasDown = false; this.overGuardAt = 0;
    this.reflexSlot = -1; this.reflexUntil = 0;
    this.dodgeUntil = 0; this.evadeUntil = 0; this.ovUntil = 0;
    this.panicUntil = 0; this.panicNextAt = 0; this.celebrateUntil = 0; this.retreatUntil = 0; this.retreatNextAt = 0;
    this.pressUntil = 0; this.closeIn = 0; this.heavyFrom = now - this.rng.next() * 5;
    this.whiffUntil = 0; this.rolled = false; this.strikeCount = 0; this.afterBusy = false; this.punishUntil = 0;
    this.winded = false; this.checkAt = now + 8; this.checkHp = 1e9;
    this.pressure = 0; this.pressureRolled = false; this.attackerId = -1; this.attackedAt = -1e9;
    this.mvSpeed = 0; this.wishSpeed = 0; this.freeUntil = 0; this.stuckLevel = 0;
    this.jumpTick = -1; this.jumpHoldUntil = 0; this.jumpNextAt = 0;
    this.hasDest = false; this.pauseUntil = 0; this.huntNextAt = 0; this.lookNextAt = 0;
    this.strafeFlipAt = 0; this.errNextAt = 0; this.planNoiseAt = 0;
    this.thrId.fill(-1);
    for (let i = 0; i < DANGERS; i++) this.dangers[i].until = 0;
    this.dangerCount = 0;
    this.blockedUntil.fill(0);
    this.usedAt.fill(-1e9);
    this.yawVel = 0; this.pitchVel = 0;
    this.errYaw = 0; this.errPitch = 0; this.errYawT = 0; this.errPitchT = 0;
    this.stuckX = f.body.pos.x; this.stuckZ = f.body.pos.z; this.stuckAt = now;
  }

  /** Let go of everything (dead). */
  private release(f: SimFighter): void {
    this.rest(f);
    f.intent.move.yaw = this.yaw;
    f.intent.move.pitch = this.pitch;
  }

  /** Every button up, no movement; the view is left as it is. */
  private rest(f: SimFighter): void {
    const it = f.intent, m = it.move;
    m.moveX = 0; m.moveY = 0; m.jump = false; m.jumpPressed = false; m.crouch = false; m.sprint = false;
    if (!Number.isFinite(m.yaw)) m.yaw = 0;
    if (!Number.isFinite(m.pitch)) m.pitch = 0;
    it.strike = false; it.guard = false; it.signature = false; it.tech1 = false; it.tech2 = false; it.mobility = false;
    it.ultimate = false;
  }

  private publish(): void {
    const d = this.debug;
    d.state = this.state;
    d.target = this.targetId;
    d.targetVisible = this.targetVisible;
    d.distance = this.targetId >= 0 && this.pValid ? this.pDist : -1;
    const kit = this.kit;
    const s = kit && this.planSlot >= 0 ? kit.slots[this.planSlot] : null;
    d.ability = s ? s.ab.id : '';
    d.slot = s ? s.slot : '';
  }

  // =========================================================================
  // Events
  // =========================================================================

  private readonly onHit = (r: HitResult): void => {
    if (this.inert) return;
    const now = this.sim.time;
    if (r.victim === this.fighterId) {
      if (r.attacker >= 0 && r.attacker !== this.fighterId) {
        this.attackerId = r.attacker;
        this.attackedAt = now;
        if (r.damage > 0) this.settleFrom = Math.max(this.settleFrom, now - 1.2); // a flinch
        if ((r.flags & HitFlag.World) === 0 && (r.damage > 0 || (r.flags & HitFlag.Blocked) !== 0)) {
          this.pressure++;
          this.pressureAt = now;
        }
        if ((r.flags & HitFlag.Turned) !== 0 || ((r.flags & HitFlag.Blocked) !== 0 && this.temper === 'turtle')) {
          // caught it: the guard comes down and the answer goes out
          this.punishUntil = now + 1.3;
          if (this.guardUntil > now + 0.12) this.guardUntil = now + 0.12;
          if (this.nextActAt > now + 0.15) this.nextActAt = now + 0.15;
        }
        if ((r.flags & HitFlag.Turned) !== 0) this.debug.turns++;
      }
      return;
    }
    if (r.attacker === this.fighterId) {
      // something of mine landed: remember which ability it was
      if ((r.flags & (HitFlag.Dodged | HitFlag.Immune)) === 0) this.credit(r.ability);
      if (r.damage > 0 && r.victim === this.targetId) this.closeIn = Math.max(0, this.closeIn - 0.34);
      return;
    }
    if (r.damage <= 0) return;
    // a fight somewhere else: worth a look (somebody practising on a dummy is not a fight)
    const fighters = this.sim.fighters;
    const me = fighters.get(this.fighterId);
    const victim = fighters.get(r.victim);
    if (!me || !victim || victim.def.id === DUMMY_ID) return;
    const dx = r.point.x - me.body.pos.x, dz = r.point.z - me.body.pos.z;
    if (dx * dx + dz * dz < 35 * 35) { this.noiseX = r.point.x; this.noiseZ = r.point.z; this.noiseAt = now; }
  };

  private readonly onKo = (e: SimEvents['ko']): void => {
    if (this.inert) return;
    const now = this.sim.time;
    if (e.victim.id === this.targetId) {
      this.dropTarget();
      this.nextActAt = Math.max(this.nextActAt, now + 0.35);
    }
    if (e.killer && e.killer.id === this.fighterId && e.victim.id !== this.fighterId) {
      // the Show-off's flaw: a flourish that leaves it open
      if (this.temper === 'showoff') {
        this.celebrateUntil = now + 1.5;
        this.lookYaw = wrapPi(this.yaw + (this.rng.chance(0.5) ? 2.6 : -2.6));
        this.lookPitch = 0.35;
        this.jumpTick = this.tick + 1;
        this.jumpHoldUntil = now + 0.3;
      }
    }
  };

  private readonly onCue = (c: Cue): void => {
    if (this.inert) return;
    const name = c.name;
    if (name.charCodeAt(0) !== 116 || !name.startsWith('telegraph.')) return;
    if (c.owner === this.fighterId) return;
    const now = this.sim.time;
    let slot = this.dangers[0];
    for (let i = 0; i < DANGERS; i++) {
      const d = this.dangers[i];
      if (d.until <= now) { slot = d; break; }
      if (d.until < slot.until) slot = d;
    }
    const dur = Number.isFinite(c.dur) && c.dur > 0 ? c.dur : 0.3;
    slot.until = now + dur + 0.3;
    slot.seenAt = now;
    slot.kind = name === 'telegraph.line' ? 1 : name === 'telegraph.cone' ? 2 : 0;
    slot.x = c.pos.x; slot.y = c.pos.y; slot.z = c.pos.z;
    const l = Math.hypot(c.dir.x, c.dir.z);
    slot.dx = l > 1e-6 ? c.dir.x / l : 0;
    slot.dz = l > 1e-6 ? c.dir.z / l : -1;
    slot.scale = Number.isFinite(c.scale) && c.scale > 0 ? c.scale : 3;
    slot.owner = c.owner;
    slot.answer = 0;
    this.dangerCount++;
  };

  private readonly onStatus = (e: SimEvents['status']): void => {
    // a status on my target just after I used something: that something works
    if (this.inert || !e.on || e.f.id !== this.targetId || HELPFUL[e.status]) return;
    if (this.lastUsed >= 0 && this.sim.time - this.usedAt[this.lastUsed] < 3) this.worked[this.lastUsed] = 1;
  };

  private credit(ability: string | undefined): void {
    const kit = this.kit;
    if (!kit) return;
    if (ability !== undefined) {
      for (let i = 0; i < kit.slots.length; i++) if (kit.slots[i].ab.id === ability) { this.worked[i] = 1; return; }
    }
    if (this.lastUsed >= 0 && this.sim.time - this.usedAt[this.lastUsed] < 3) this.worked[this.lastUsed] = 1;
  }

  private readonly onRespawn = (e: SimEvents['respawn']): void => {
    if (e.f.id === this.targetId) this.targetSeenAt = this.sim.time; // back, and protected for a moment
  };

  // =========================================================================
  // Perception: the target as it was a moment ago
  // =========================================================================

  private dropTarget(): void {
    this.targetId = -1;
    this.targetVisible = false;
    this.pValid = false;
    this.trackCount = 0;
    this.trackHead = 0;
    this.holdFire = false;
    this.pFlags = 0;
  }

  private setTarget(id: number): void {
    if (id === this.targetId) return;
    this.dropTarget();
    this.targetId = id;
    this.stalls = 0;
    this.settleFrom = this.sim.time;
    this.checkAt = this.sim.time + 8;
    this.checkHp = 1e9;
    this.windKey = -1e9;
    if (this.actKind === ACT_NONE) this.planSlot = -1;
  }

  /** Every tick: record what the target is doing now, and work out what the bot believes from what it saw `reaction` ago. */
  private track(f: SimFighter): void {
    if (this.targetId < 0) return;
    const sim = this.sim, now = this.now;
    const t = sim.fighters.get(this.targetId);
    if (!t || !t.alive) { this.dropTarget(); return; }
    const me = f.body.pos;
    if (this.targetVisible) {
      const i = this.trackHead;
      const b = t.body;
      this.tt[i] = now;
      this.tx[i] = b.pos.x; this.ty[i] = b.pos.y; this.tz[i] = b.pos.z;
      this.tvx[i] = b.vel.x; this.tvy[i] = b.vel.y; this.tvz[i] = b.vel.z;
      let flags = 0;
      let rem = -1, key = 0, reach = 5;
      if (t.guarding) flags |= F_GUARD;
      if (!b.grounded && !b.swimming) flags |= F_AIR;
      const st = t.statuses;
      if (st[Status.Frozen].until > now || st[Status.Shocked].until > now || st[Status.Rooted].until > now
        || st[Status.Launched].until > now || t.staggerUntil > now) flags |= F_CONTROLLED;
      const a = t.action;
      if (a) {
        const big = a.slot !== 'strike';
        if (a.phase === 'windup' || a.phase === 'charge') {
          flags |= F_ATTACKING;
          if (big) {
            flags |= F_WINDUP;
            if (a.slot === 'heavy') flags |= F_HEAVY;
            const step = a.ability.steps[a.step];
            rem = a.phase === 'windup' && step ? step.windup - a.t : -1;
            key = now - a.t;
            const hint = a.ability.ai;
            reach = hint ? hint.range[1] : a.slot === 'heavy' ? 4 : 8;
          }
        } else if (a.phase === 'sustain') {
          flags |= F_ATTACKING;
        } else if (big) {
          flags |= F_RECOVER;
        }
      }
      const dx = me.x - b.pos.x, dz = me.z - b.pos.z;
      const dl = Math.hypot(dx, dz);
      if (dl < 0.5 || (-Math.sin(b.yaw) * dx - Math.cos(b.yaw) * dz) / dl > 0.6) flags |= F_FACING;
      this.tf[i] = flags;
      this.tw[i] = rem;
      this.tk[i] = key;
      this.tr[i] = reach;
      this.trackHead = (i + 1) % TRACK;
      if (this.trackCount < TRACK) this.trackCount++;
      this.pChest = b.height * 0.6 * t.rt.scale;
    }
    const n = this.trackCount;
    if (n === 0) { this.pValid = false; return; }
    // newest sample at least `reaction` old; failing that the oldest there is (a target only just seen)
    const cutoff = now - this.sp.reaction;
    let idx = (this.trackHead - 1 + TRACK) % TRACK;
    let fresh = true;
    for (let k = 0; k < n; k++) {
      if (this.tt[idx] <= cutoff) { fresh = false; break; }
      if (k === n - 1) break;
      idx = (idx - 1 + TRACK) % TRACK;
    }
    const age = now - this.tt[idx];
    // a person tracks a moving thing by carrying its motion forward; a target out of sight is only guessed at briefly
    let ext = fresh ? 0 : this.targetVisible ? age * this.sp.lead : Math.min(age, 0.5);
    if (ext > 0.6) ext = 0.6;
    const vx = this.tvx[idx], vy = this.tvy[idx], vz = this.tvz[idx];
    this.pX = this.tx[idx] + vx * ext;
    this.pZ = this.tz[idx] + vz * ext;
    this.pY = this.ty[idx] + clamp(vy * ext * 0.5, -1, 1);
    this.pVx = vx; this.pVy = vy; this.pVz = vz;
    this.pFlags = this.tf[idx];
    this.pWindRem = this.tw[idx];
    this.pWindAt = this.tt[idx];
    this.pWindKey = this.tk[idx];
    this.pReach = this.tr[idx];
    this.pValid = true;
    const ex = this.pX - me.x, ez = this.pZ - me.z;
    const ey = this.pY + this.pChest - (me.y + f.body.height * 0.9);
    this.pFlat = Math.hypot(ex, ez);
    this.pDist = Math.hypot(ex, ey, ez);
  }

  /** Can `f` see `o` right now? `needFov` is false for someone who has just hit us. */
  private sees(o: SimFighter, eye: Vec3, needFov: boolean): boolean {
    const mode = o.body.mode;
    if (mode === MoveMode.Ghost || mode === MoveMode.Burrow) return false;
    const sim = this.sim;
    const c = sim.chest(o, T2);
    const dx = c.x - eye.x, dy = c.y - eye.y, dz = c.z - eye.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > this.viewDist * this.viewDist) return false;
    const flat = Math.hypot(dx, dz);
    if (needFov && flat > HEAR_DIST) {
      const dot = (-Math.sin(this.yaw) * dx - Math.cos(this.yaw) * dz) / flat;
      if (dot < FOV_COS) return false;
    }
    if (!sim.lineOfSight(eye, c)) return false;
    return !sim.obscured(eye, c);
  }

  private mayFight(): boolean {
    return this.goal.kind !== 'idle' && this.sim.rules.pvp && this.now >= this.celebrateUntil;
  }

  /** Is this enemy something the current goal lets the bot go after? */
  private inScope(f: SimFighter, o: SimFighter, feels: boolean): boolean {
    const g = this.goal;
    const p = o.body.pos;
    switch (g.kind) {
      case 'fight': return true;
      case 'defend': {
        const r = g.radius + 10;
        const dx = p.x - this.goalPos.x, dz = p.z - this.goalPos.z;
        return feels || dx * dx + dz * dz <= r * r;
      }
      case 'hold': {
        const r = g.radius + (this.kit ? this.kit.maxReach : 3);
        const dx = p.x - this.goalPos.x, dz = p.z - this.goalPos.z;
        return dx * dx + dz * dz <= r * r;
      }
      case 'follow': {
        const lead = this.sim.fighters.get(g.fighterId);
        if (feels || !lead) return true;
        const dx = p.x - lead.body.pos.x, dz = p.z - lead.body.pos.z;
        return dx * dx + dz * dz <= 24 * 24 || o.id === lead.lastAttacker;
      }
      case 'wander': {
        if (g.spar && !o.isBot) return feels || o.id === this.targetId;
        const dx = p.x - f.body.pos.x, dz = p.z - f.body.pos.z;
        return feels || o.id === this.targetId || dx * dx + dz * dz <= 16 * 16;
      }
      default: return false;
    }
  }

  private pickTarget(f: SimFighter): void {
    if (!this.mayFight()) { if (this.targetId >= 0) this.dropTarget(); return; }
    const sim = this.sim, now = this.now, pe = this.persona;
    const list = sim.fighterList;
    const n = list.length;
    const eye = sim.eye(f, T1);
    let leaderKos = 0;
    for (let i = 0; i < n; i++) if (list[i].stats.kos > leaderKos) leaderKos = list[i].stats.kos;
    let best: SimFighter | null = null;
    let bestScore = -1e9;
    let bestVisible = false;
    let budget = SCAN_BUDGET;
    const start = n > 0 ? this.scanStart % n : 0;
    this.scanStart = start + 1;
    let curSeen = false;
    for (let k = 0; k < n; k++) {
      const o = list[(start + k) % n];
      if (o === f || !o.alive || o.def.id === DUMMY_ID || !sim.isEnemy(f, o)) continue;
      const cur = o.id === this.targetId;
      const feels = o.id === this.attackerId && now - this.attackedAt < 2.5;
      if (!this.inScope(f, o, feels)) continue;
      const dx = o.body.pos.x - f.body.pos.x, dz = o.body.pos.z - f.body.pos.z;
      const dist = Math.hypot(dx, dz);
      if (!cur && !feels) {
        if (dist > this.viewDist || budget <= 0) continue;
        budget--;
      }
      const visible = this.sees(o, eye, !feels);
      if (cur) curSeen = visible;
      if (!visible && !(cur && now - this.targetSeenAt < this.sp.memory)) continue;
      let score = 10 - dist * 0.25 * pe.wNear;
      if (feels || (o.id === this.attackerId && now - this.attackedAt < 5)) score += 3 * pe.wRevenge;
      score += (1 - o.hp / o.maxHp) * 3 * pe.wWeak;
      if (leaderKos > 0 && o.stats.kos === leaderKos) score += 1.5 * pe.wLeader;
      if (o.action && dist < 12) score += 1.5;
      if (o.statuses[Status.Invulnerable].until > now) score -= 6;
      if (!visible) score -= 4;
      if (cur) score += 2.5;
      const peers = this.peers;
      if (peers) {
        for (let i = 0; i < peers.length; i++) if (peers[i] !== this && peers[i].targetId === o.id) score -= 1;
      }
      if (score > bestScore) { bestScore = score; best = o; bestVisible = visible; }
    }
    if (!best) {
      if (this.targetId >= 0) this.dropTarget();
      return;
    }
    if (best.id !== this.targetId) {
      this.setTarget(best.id);
      this.targetVisible = bestVisible;
      if (bestVisible) this.targetSeenAt = now;
    } else {
      this.targetVisible = curSeen;
      if (curSeen) this.targetSeenAt = now;
    }
    this.holdFire = best.statuses[Status.Invulnerable].until > now;
  }

  // =========================================================================
  // Think
  // =========================================================================

  private think(f: SimFighter): void {
    const sim = this.sim, now = this.now;
    this.debug.thinks++;
    const st = f.statuses;
    this.locked = now < f.staggerUntil || st[Status.Frozen].until > now || st[Status.Shocked].until > now;
    this.rooted = st[Status.Rooted].until > now || st[Status.Frozen].until > now;
    this.hushed = st[Status.Hushed].until > now;
    this.hpFrac = f.maxHp > 0 ? f.hp / f.maxHp : 1;
    this.breath = f.breath;
    if (this.winded) { if (f.breath >= this.persona.breathBack) this.winded = false; }
    else if (f.breath < 9 && this.actKind === ACT_NONE) this.winded = true;
    this.viewDist = st[Status.Blinded].until > now ? Math.max(2, Math.min(VIEW_DIST, st[Status.Blinded].mag)) : VIEW_DIST;
    if (now - this.pressureAt > 1.3) { this.pressure = 0; this.pressureRolled = false; }
    if (now >= this.planNoiseAt) {
      this.planNoiseAt = now + 1 + this.rng.next();
      for (let i = 0; i < this.planNoise.length; i++) this.planNoise[i] = 0.85 + this.rng.next() * 0.3;
    }

    this.pickTarget(f);
    const t = this.targetId >= 0 ? sim.fighters.get(this.targetId) : undefined;
    if (t && this.pValid) this.tGroundY = sim.col.groundHeight(this.pX, this.pZ, this.pY + 0.6);

    // in lava (or bouncing on it), or knocked off the map: nothing matters more than getting back
    const me = f.body.pos;
    let rescue = false;
    if (this.nav.overLava(f)) {
      if (this.nav.findDryLand(f)) { rescue = true; this.wish(this.nav.outX, this.nav.outZ, 1, true); }
    } else if (!sim.world.inBounds(me.x, me.z) && (me.x !== 0 || me.z !== 0)) {
      rescue = true;
      this.wish(-me.x, -me.z, 1, true);
    }
    this.wishSprint = false;
    this.wishSwim = false;
    this.wishDropY = me.y;
    if (rescue) {
      this.state = 'evade';
      this.wishSprint = true;
      this.wishSwim = true;
      if (f.body.grounded || f.body.swimming) this.hop(0.4);
      this.planSlot = -1;
    } else if (now < this.celebrateUntil) {
      this.state = 'celebrate';
      this.wish(0, 0, 0, false);
      this.planSlot = -1;
    } else {
      this.scanAreas(f);
      if (!this.locked) {
        this.scanProjectiles(f);
        if (t && this.pValid) this.scanWindup(f);
      }
      if (t && this.pValid) this.fight(f, t);
      else this.roam(f);
      if (now < this.evadeUntil) {
        this.state = 'evade';
        this.wish(this.evadeX, this.evadeZ, 1, true);
      }
    }
    this.navigate(f, rescue);
    this.unstick(f);
    if (this.locked) this.state = 'stunned';
  }

  private wish(x: number, z: number, speed: number, sprint: boolean): void {
    const l = Math.hypot(x, z);
    if (!(l > 1e-4) || !(speed > 0)) { this.wishX = 0; this.wishZ = 0; this.wishSpeed = 0; this.wishSprint = false; return; }
    this.wishX = x / l; this.wishZ = z / l;
    this.wishSpeed = speed > 1 ? 1 : speed;
    this.wishSprint = sprint;
  }

  /** Ask for a jump (rate-limited). */
  private hop(hold: number): void {
    const now = this.now;
    if (now < this.jumpNextAt) return;
    this.jumpTick = this.tick + 1;
    this.jumpHoldUntil = now + hold;
    this.jumpNextAt = now + 0.5;
  }

  // ---- areas: telegraphs and zones underfoot ----

  private scanAreas(f: SimFighter): void {
    const sim = this.sim, now = this.now;
    const p = f.body.pos;
    const sk = this.sp;
    let chance = sk.dodgeArea * (this.temper === 'brawler' ? 0.75 : 1);
    if (now < this.panicUntil) chance *= 0.5;
    // telegraphed blows
    if (this.dangerCount > 0) {
      let live = 0;
      for (let i = 0; i < DANGERS; i++) {
        const d = this.dangers[i];
        if (d.until <= now) continue;
        live++;
        if (d.answer === 2) continue;
        const owner = sim.fighters.get(d.owner);
        if (owner && !sim.isEnemy(f, owner) && !sim.rules.friendlyFire) { d.answer = 2; continue; }
        if (now < d.seenAt + sk.reaction * 0.7) continue;
        const rx = p.x - d.x, rz = p.z - d.z;
        let ox = 0, oz = 0, inside = false;
        if (d.kind === 0) {
          const dist = Math.hypot(rx, rz);
          inside = dist < d.scale + 1 && Math.abs(p.y - d.y) < 4;
          if (dist > 0.3) { ox = rx / dist; oz = rz / dist; } else { ox = -Math.sin(this.yaw + 1.6); oz = -Math.cos(this.yaw + 1.6); }
        } else {
          const along = rx * d.dx + rz * d.dz;
          const side = -rx * d.dz + rz * d.dx; // > 0: to the right of the line
          const half = d.kind === 1 ? 1.8 : 1 + Math.max(0, along) * 0.75;
          inside = along > -1 && along < d.scale + 1.5 && Math.abs(side) < half && Math.abs(p.y - d.y) < 4;
          const sg = side >= 0 ? 1 : -1;
          ox = -d.dz * sg; oz = d.dx * sg;
        }
        if (!inside) continue;
        if (d.answer === 0) {
          d.answer = this.rng.next() < chance ? 1 : 2;
          if (d.answer === 1) { this.debug.dodges++; this.debug.reflex = 'dodge'; }
        }
        if (d.answer !== 1) continue;
        if (this.nav.probe(f, ox, oz, SAFE_DROP, false) >= Hazard.Wall) { ox = -ox; oz = -oz; }
        this.evadeX = ox; this.evadeZ = oz;
        this.evadeUntil = now + 0.25;
        // too late to walk out: hop a ground wave, or burn the dash
        const left = d.until - 0.3 - now;
        if (left < 0.45) {
          if (d.kind !== 0) this.hop(0.3);
          else this.reflexDash(f, ox, oz);
        }
      }
      if (live === 0) this.dangerCount = 0;
    }
    // harmful ground
    if (sim.zoneList.length > 0) {
      const zones = sim.zonesAt(p);
      for (let i = 0; i < zones.length; i++) {
        const z = zones[i];
        if (!zoneHarms(sim, f, z)) continue;
        if (this.zoneAnswerId !== z.id) {
          this.zoneAnswerId = z.id;
          this.zoneAnswer = this.rng.next() < chance ? 1 : 2;
        }
        if (this.zoneAnswer !== 1) continue;
        let ox = p.x - z.pos.x, oz = p.z - z.pos.z;
        const dist = Math.hypot(ox, oz);
        if (dist > 0.4) { ox /= dist; oz /= dist; } else { ox = -Math.sin(this.yaw + 3); oz = -Math.cos(this.yaw + 3); }
        // the shorter way out may be forward, through it, when the bot was already crossing
        if (this.mvSpeed > 0.5 && this.mvX * ox + this.mvZ * oz > -0.2 && dist > z.radius * 0.5) { ox += this.mvX * 0.6; oz += this.mvZ * 0.6; }
        const l = Math.hypot(ox, oz);
        if (l > 1e-3) { ox /= l; oz /= l; }
        if (this.nav.probe(f, ox, oz, SAFE_DROP, false) >= Hazard.Wall) {
          const sx = -oz, sz = ox;
          if (this.nav.probe(f, sx, sz, SAFE_DROP, false) < Hazard.Wall) { ox = sx; oz = sz; } else { ox = -sx; oz = -sz; }
        }
        this.evadeX = ox; this.evadeZ = oz;
        this.evadeUntil = now + 0.25;
        break;
      }
    }
  }

  // ---- projectiles ----

  private scanProjectiles(f: SimFighter): void {
    const sim = this.sim;
    const list = sim.projList;
    const n = list.length;
    if (n === 0) return;
    const now = this.now;
    const body = f.body;
    const cx = body.pos.x, cz = body.pos.z;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    let pick: SimProjectile | null = null;
    let pickEta = 1e9, pickMx = 0, pickMz = 0, pickMiss = 0, pickReach = 0, pickSlot = -1;
    for (let i = 0; i < n; i++) {
      const p = list[i];
      if (!p.alive || p.stopped || p.owner === f.id) continue;
      if (p.team !== 0 && p.team === f.team && !sim.rules.friendlyFire) continue;
      const vx = p.vel.x, vz = p.vel.z;
      const hs2 = vx * vx + vz * vz;
      if (hs2 < 4) continue;
      const rx = cx - p.pos.x, rz = cz - p.pos.z;
      const eta = (rx * vx + rz * vz) / hs2;
      if (eta < 0.03 || eta > 1.5) continue;
      const mx = rx - vx * eta, mz = rz - vz * eta;
      const miss = Math.hypot(mx, mz);
      const def = p.def;
      const ex = def.explode;
      const blast = ex ? (typeof ex.radius === 'number' ? ex.radius : ex.radius[1]) * 0.7 : 0;
      const reach = p.radius + body.radius + 0.35 + blast;
      if (miss > reach && !(def.homing && p.target === f.id)) continue;
      if (!def.hugGround) {
        const g = def.gravity ? def.gravity : 0;
        const py = p.pos.y + p.vel.y * eta - 0.5 * g * eta * eta;
        if (py < body.pos.y - p.radius - 0.5 - blast || py > body.pos.y + body.height + p.radius + 0.5 + blast) continue;
      }
      // seen coming? (in front, or close enough to hear)
      const rl = Math.hypot(rx, rz);
      if (rl > 7 && (-rx * fx - rz * fz) / rl < -0.25) continue;
      let slot = -1;
      for (let k = 0; k < THREATS; k++) if (this.thrId[k] === p.id) { slot = k; break; }
      if (slot < 0) {
        slot = this.thrNext;
        this.thrNext = (slot + 1) % THREATS;
        this.thrId[slot] = p.id;
        this.thrAt[slot] = now;
        this.thrDone[slot] = 0;
      }
      if (this.thrDone[slot] !== 0) continue;
      if (now < this.thrAt[slot] + this.sp.reaction - 0.05) continue;
      if (eta < pickEta) { pick = p; pickEta = eta; pickMx = mx; pickMz = mz; pickMiss = miss; pickReach = reach; pickSlot = slot; }
    }
    if (!pick) return;
    this.thrDone[pickSlot] = 1;
    this.answerProjectile(f, pick, pickEta, pickMx, pickMz, pickMiss, pickReach);
  }

  private canGuard(f: SimFighter): boolean {
    if (this.locked || this.actKind !== ACT_NONE) return false;
    if (this.temper === 'brawler' && this.now - this.lastHeavyAt < 1.5) return false; // the Brawler's flaw
    if (this.now < this.panicUntil) return false; // the Kiter's
    const a = f.action;
    if (a && !(a.slot === 'strike' && a.phase === 'recover')) return false;
    return f.breath >= this.persona.guardFloor + 6;
  }

  private canStep(f: SimFighter): boolean {
    if (this.locked || this.rooted) return false;
    const a = f.action;
    if (a && (a.phase === 'windup' || a.phase === 'charge' || a.phase === 'sustain')) {
      const ab = a.ability;
      const m = a.phase === 'charge' && ab.hold && ab.hold.moveMul !== undefined ? ab.hold.moveMul : ab.moveMul;
      if (m !== undefined && m < 0.5) return false;
    }
    return f.body.grounded || f.body.swimming;
  }

  private raiseGuard(from: number, until: number, yaw: number, face: boolean): void {
    this.guardFrom = from;
    this.guardUntil = until;
    if (face) this.faceFor(yaw, until - this.now);
    this.debug.guards++;
  }

  private answerProjectile(f: SimFighter, p: SimProjectile, eta: number, mx: number, mz: number, miss: number, reach: number): void {
    const now = this.now, sk = this.sp, pe = this.persona, rng = this.rng, dbg = this.debug;
    let chance = sk.defend * pe.defend;
    if (eta > 0.6) chance *= 1.15;
    if (now < this.panicUntil) chance *= 0.3;
    if (chance > 0.95) chance = 0.95;
    if (rng.next() >= chance) { dbg.reflex = 'ignore'; return; }

    const guardOk = this.canGuard(f);
    const turnOk = guardOk && p.def.turnable !== false && f.breath >= TUNING.turnBreath + 4 && eta > 0.1;
    const stepOk = this.canStep(f);
    let wG = guardOk ? pe.wGuard : 0;
    const wT = turnOk ? pe.wTurn * sk.turn * 2.2 : 0;
    let wD = stepOk ? pe.wDodge : 0;
    // is there time to step clear?
    const need = (reach - miss + 0.3) / 4.5 + 0.1;
    if (eta < need) wD *= 0.15;
    if (p.def.explode) wG *= 0.6;
    const total = wG + wT + wD;
    if (total <= 0) { dbg.reflex = 'ignore'; return; }
    const r = rng.next() * total;
    // face what is coming if it is not where the bot is already looking
    const pl = Math.hypot(p.vel.x, p.vel.z);
    const srcYaw = yawFromDir(-p.vel.x / pl, -p.vel.z / pl);
    if (r < wG) {
      this.raiseGuard(Math.max(now, now + eta - 0.5), now + eta + 0.3, srcYaw, true);
      dbg.reflex = 'guard';
    } else if (r < wG + wT) {
      // a Turn: the press has to land inside the quarter second before the hit
      let lead = 0.12 + rng.gauss() * sk.turnJitter;
      if (lead < 0.02) lead = 0.02;
      const press = Math.max(now, now + eta - lead);
      this.raiseGuard(press, Math.max(press + 0.36, now + eta + 0.25), srcYaw, true);
      dbg.reflex = 'turn';
    } else {
      let ox: number, oz: number;
      if (miss > 0.08) { ox = mx / miss; oz = mz / miss; } else {
        const sg = this.strafeSign;
        ox = (-p.vel.z / pl) * sg; oz = (p.vel.x / pl) * sg;
      }
      if (this.nav.probe(f, ox, oz, SAFE_DROP, true) >= Hazard.Zone) { ox = -ox; oz = -oz; }
      if (this.nav.probe(f, ox, oz, SAFE_DROP, true) >= Hazard.Zone) {
        // nowhere to step: put the guard up instead, if it can
        if (guardOk) {
          this.raiseGuard(Math.max(now, now + eta - 0.5), now + eta + 0.3, srcYaw, true);
          dbg.reflex = 'guard';
        } else {
          dbg.reflex = 'ignore';
        }
        return;
      }
      this.dodgeX = ox; this.dodgeZ = oz;
      this.dodgeUntil = now + Math.min(eta + 0.2, 0.9);
      dbg.dodges++; dbg.reflex = 'dodge';
      if (p.def.hugGround || (eta < need && rng.chance(0.5))) {
        this.hop(0.3);
        dbg.reflex = 'jump';
      } else if (rng.chance(0.08 + 0.14 * sk.skill + (this.temper === 'showoff' ? 0.12 : 0))) {
        if (this.reflexDash(f, ox, oz)) dbg.reflex = 'mobility';
      }
    }
  }

  /** Turn the view to a heading for a while (to face a threat, or to dash somewhere). */
  private faceFor(yaw: number, seconds: number): void {
    if (Math.abs(wrapPi(yaw - this.yaw)) < 0.9 && this.now >= this.ovUntil) return; // near enough already: keep tracking the target
    this.ovYaw = yaw;
    this.ovPitch = 0;
    this.ovUntil = this.now + seconds;
  }

  /** Use the mobility ability along (dx, dz) as a reflex, if it is up and the way is safe. */
  private reflexDash(f: SimFighter, dx: number, dz: number): boolean {
    const kit = this.kit;
    if (!kit || this.actKind !== ACT_NONE || this.reflexSlot >= 0) return false;
    const s = kit.slots[SLOT_MOBILITY];
    if (s.role !== 'gapclose' && s.role !== 'escape') return false;
    if (!this.usable(f, s, 0) || f.action !== null) return false;
    if (!this.nav.dashSafe(f, dx, dz, 9, SAFE_DROP + 1)) return false;
    this.reflexSlot = SLOT_MOBILITY;
    this.reflexUntil = this.now + 0.45;
    this.ovYaw = yawFromDir(dx, dz);
    this.ovPitch = 0;
    this.ovUntil = this.now + 0.6;
    this.dodgeX = dx; this.dodgeZ = dz;
    this.dodgeUntil = this.now + 0.6;
    return true;
  }

  // ---- wind-ups, pressure and the Turtle's habit ----

  private scanWindup(f: SimFighter): void {
    const now = this.now, sk = this.sp, pe = this.persona, rng = this.rng, dbg = this.debug;
    const flags = this.pFlags;
    const near = this.targetVisible && this.pDist < this.pReach + 1.5 && (flags & F_FACING) !== 0;

    // something big is winding up in front of me (one answer per wind-up)
    if (near && (flags & F_WINDUP) !== 0 && Math.abs(this.pWindKey - this.windKey) > 0.12) {
      this.windKey = this.pWindKey;
      let chance = sk.defend * pe.defend;
      if (chance > 0.95) chance = 0.95;
      if (now < this.panicUntil) chance *= 0.3;
      if (rng.next() < chance) {
        const heavy = (flags & F_HEAVY) !== 0;
        const known = this.pWindRem >= 0;
        const release = known ? this.pWindAt + this.pWindRem : now + 0.35;
        const eta = Math.max(0, release - now);
        const guardOk = this.canGuard(f);
        const stepOk = this.canStep(f);
        // heavies break guard: stepping away or Turning beats holding it up
        const wG = guardOk ? pe.wGuard * (heavy ? (f.breath > 55 ? 0.5 : 0.1) : 1) : 0;
        const wT = guardOk && known && eta > 0.08 ? pe.wTurn * sk.turn * 2.2 : 0;
        const wB = stepOk ? pe.wDodge * (heavy ? 1.3 : 0.6) : 0;
        const wJ = stepOk ? 0.08 + (this.temper === 'showoff' ? 0.15 : 0) : 0;
        const total = wG + wT + wB + wJ;
        if (total > 0) {
          const r = rng.next() * total;
          if (r < wG) {
            this.raiseGuard(Math.max(now, release - 0.45), (known ? release : now + 1.1) + 0.3, 0, false);
            dbg.reflex = 'guard';
          } else if (r < wG + wT) {
            let lead = 0.12 + rng.gauss() * sk.turnJitter;
            if (lead < 0.02) lead = 0.02;
            const press = Math.max(now, release - lead);
            this.raiseGuard(press, Math.max(press + 0.36, release + 0.2), 0, false);
            dbg.reflex = 'turn';
          } else if (r < wG + wT + wB) {
            // out of reach, straight back (or sideways when there is no room)
            let ox = f.body.pos.x - this.pX, oz = f.body.pos.z - this.pZ;
            const l = Math.hypot(ox, oz);
            if (l > 1e-3) { ox /= l; oz /= l; } else { ox = Math.sin(this.yaw); oz = Math.cos(this.yaw); }
            if (this.nav.probe(f, ox, oz, SAFE_DROP, true) >= Hazard.Zone) {
              const sx = -oz * this.strafeSign, sz = ox * this.strafeSign;
              ox = sx; oz = sz;
            }
            if (this.nav.probe(f, ox, oz, SAFE_DROP, true) < Hazard.Zone) {
              this.dodgeX = ox; this.dodgeZ = oz;
              this.dodgeUntil = now + Math.min(0.9, eta + 0.35);
              dbg.dodges++; dbg.reflex = 'back';
              if (rng.chance(0.1 + 0.15 * sk.skill) && this.reflexDash(f, ox, oz)) dbg.reflex = 'mobility';
            }
          } else {
            this.hop(0.35);
            this.dodgeX = -Math.cos(this.yaw) * this.strafeSign; this.dodgeZ = Math.sin(this.yaw) * this.strafeSign;
            if (this.nav.probe(f, this.dodgeX, this.dodgeZ, SAFE_DROP, true) < Hazard.Zone) this.dodgeUntil = now + 0.5;
            dbg.dodges++; dbg.reflex = 'jump';
          }
        }
      } else {
        dbg.reflex = 'ignore';
      }
    }

    // a chain of strikes is landing: cover up
    const need = this.temper === 'turtle' ? 1 : 2;
    if (this.pressure >= need && !this.pressureRolled) {
      this.pressureRolled = true;
      if (rng.next() < Math.min(0.95, sk.defend * pe.defend * 0.85) && this.canGuard(f) && now >= this.guardUntil) {
        this.raiseGuard(now, now + (this.temper === 'turtle' ? 0.9 + rng.next() * 0.9 : 0.5 + rng.next() * 0.6), 0, false);
        dbg.reflex = 'guard';
      }
    }

    // the Turtle's flaw: the guard goes up whenever someone is near and looking, and Breath pays for it
    if (pe.overGuard > 0 && near && this.pDist < 8 && now >= this.overGuardAt && now >= this.guardUntil && this.canGuard(f)) {
      this.overGuardAt = now + 0.4 + rng.next() * 0.5;
      if (rng.next() < pe.overGuard) {
        this.raiseGuard(now, now + 0.5 + rng.next() * 0.7, 0, false);
        this.overGuardAt = this.guardUntil + 0.6 + rng.next() * 0.9;
      }
    }
  }

  // =========================================================================
  // Fighting: which ability, and where to stand
  // =========================================================================

  /** Ready now, or within `soon` seconds, and affordable. */
  private usable(f: SimFighter, s: SlotInfo, soon: number): boolean {
    const now = this.now;
    if (now < this.blockedUntil[s.index]) return false;
    const slot = s.slot;
    const plain = slot === 'strike' || slot === 'heavy';
    if (slot === 'ultimate' && f.ult < 100) return false;
    if (this.hushed && !plain && slot !== 'mobility') return false;
    const state = f.slots[slot];
    if (state.charges <= 0 && !(state.readyAt > 0 && state.readyAt - now <= soon)) return false;
    const ab = s.ab;
    if (f.breath < s.cost) return false;
    if (ab.canUse) {
      let ok = false;
      try { ok = ab.canUse(this.sim, f); } catch { ok = false; }
      if (!ok) return false;
    }
    return true;
  }

  /** What an offensive ability is worth in the present situation, before range comes into it. */
  private offWorth(s: SlotInfo, t: SimFighter | null, standing: boolean): number {
    const i = s.index;
    const now = this.now, flags = this.pFlags;
    const controlled = (flags & F_CONTROLLED) !== 0;
    const tHp = t && t.maxHp > 0 ? t.hp / t.maxHp : 1;
    let v: number;
    switch (s.role) {
      case 'poke':
        v = i === SLOT_STRIKE ? 1 : 1.35;
        break;
      case 'burst':
        // a heavy now and then: the longer since the last, the likelier
        v = (i === SLOT_HEAVY ? (standing ? 1.2 : 0.45 + Math.min(0.75, Math.max(0, now - this.heavyFrom) * 0.11)) : 0.8) + (controlled ? 0.9 : 0) + ((flags & F_RECOVER) !== 0 ? 0.45 : 0) + (tHp < 0.35 ? 0.3 : 0)
          + (this.hpFrac - tHp > 0.2 ? 0.2 : 0) + (now < this.punishUntil ? 0.8 : 0);
        if (i === SLOT_HEAVY) {
          if ((flags & F_GUARD) !== 0) v += 0.7; // heavies break guard
          if (this.threatenedClose && s.holdMin >= 0.3 && !controlled) v -= 0.2;
          if (this.strikeCount > 0 && !standing) v *= 0.6; // in the middle of a chain
        }
        if (s.slot === 'ultimate') v = tHp < 0.2 ? v * 0.4 : v * 1.6;
        break;
      case 'control':
        v = controlled ? 0 : 0.9 + (this.threatened ? 0.7 : 0) + (this.burstReady ? 0.35 : 0);
        if (t && t.ccImmuneUntil > now && this.sp.skill > 0.35) v *= 0.2;
        break;
      default: // zone
        v = 0.85 + (controlled ? 0.5 : 0) + (Math.hypot(this.pVx, this.pVz) < 1.5 ? 0.25 : 0);
        break;
    }
    if (v <= 0) return 0;
    const pe = this.persona;
    v *= pe.roles[s.role];
    if (i === SLOT_HEAVY) v *= pe.heavy;
    // tried a few times and it never did a thing: set it aside, with a retry now and then
    if (i > SLOT_HEAVY && s.role !== 'zone' && this.worked[i] === 0 && this.uses[i] >= (s.channel ? 2 : 3)) {
      if (now < this.retryAt[i]) return 0;
      v *= 0.5;
    }
    // what comes round rarely goes out when it is there
    if (i > SLOT_HEAVY && s.slot !== 'ultimate') v *= 1 + Math.min(0.45, s.ab.cooldown * 0.04);
    // Breath is for more than this one thing
    if (s.cost > TUNING.strikeBreath) {
      const left = this.breath - s.cost;
      if (left < 30) v *= 0.5 + 0.5 * Math.max(0, left) / 30;
    }
    return v * this.planNoise[i];
  }

  /**
   * Two choices each time: where to stand (the band of the best attack that is up or nearly up) and what to
   * press (the best thing that can be used from where the bot stands now).
   */
  private choosePlan(f: SimFighter, t: SimFighter | null): void {
    if (this.actKind !== ACT_NONE) return; // committed
    const kit = this.kit;
    if (!kit) return;
    const pe = this.persona, now = this.now;
    const fighting = t !== null && this.pValid && !this.holdFire;
    const d = this.pDist;
    const flags = this.pFlags;
    const controlled = (flags & F_CONTROLLED) !== 0;
    const hp = this.hpFrac;
    const tHp = t && t.maxHp > 0 ? t.hp / t.maxHp : 1;
    const close = this.threatenedClose;
    const retreating = now < this.retreatUntil || now < this.panicUntil;
    const pressing = now < this.pressUntil;
    this.burstReady = false;
    for (let i = 0; i < kit.slots.length; i++) {
      const s = kit.slots[i];
      if (s.role === 'burst' && s.index !== SLOT_HEAVY && this.usable(f, s, 0)) this.burstReady = true;
    }

    // ---- where to stand ----
    let off = -1, offV = 0;
    if (fighting) {
      for (let i = 0; i < kit.slots.length; i++) {
        const s = kit.slots[i];
        if (!s.offensive || !this.usable(f, s, 2.5)) continue;
        const fit = d >= s.lo && d <= s.hi ? 1 : 1 / (1 + (d < s.lo ? s.lo - d : d - s.hi) * 0.35);
        let v = this.offWorth(s, t, true) * (0.6 + 0.4 * fit) * (s.melee ? pe.tasteMelee : pe.tasteRanged);
        // stand where the attacks it can keep up work, not where a once-in-a-while one does
        v /= 1 + s.ab.cooldown * 0.15;
        if (f.slots[s.slot].charges <= 0) v *= 0.6;
        // pressing: whatever reaches least far
        if (pressing) v *= s.melee ? 2 : 1 / (1 + s.lo * 0.1);
        if (i === this.bandSlot) v *= 1.3;
        if (v > offV) { offV = v; off = i; }
      }
    }
    this.bandSlot = off;
    const band = off >= 0 ? kit.slots[off] : kit.slots[SLOT_STRIKE];
    this.bandLo = band.offensive ? band.lo : 0;
    this.bandHi = band.offensive ? band.hi : 3;

    // ---- what to press ----
    let best = -1, bestV = 0, bestEscape = false;
    for (let i = 0; i < kit.slots.length; i++) {
      const s = kit.slots[i];
      if (!this.usable(f, s, 0.4)) continue;
      let v = 0;
      let escape = false;
      if (s.offensive) {
        if (!fighting) continue;
        // from here, or (a charge) from a step or two closer
        const reach = s.hi + (s.charged ? (s.melee ? 2 : 3) : 0) + (i === this.planSlot ? 0.7 : 0.25);
        if (d > reach) continue;
        v = this.offWorth(s, t, false);
        if (d < s.lo) v *= 0.6;
      } else {
        switch (s.role) {
          case 'heal':
            if (hp < 0.65) v = (0.9 + (0.65 - hp) * 3) * (this.threatened && !controlled ? 0.45 : 1);
            break;
          case 'buff':
            // once in a while, not every time it comes off cooldown
            if (fighting && this.targetVisible && d < Math.max(s.hi, 16) && !close && now - this.usedAt[i] > 8) v = 1.05;
            break;
          case 'wall':
            if (fighting && this.targetVisible && d >= s.lo && d <= s.hi) {
              if (hp < 0.7 && d > 6 && (flags & F_ATTACKING) !== 0) v = 1.25;
              else if (retreating && d > 3) v = 1.1;
            }
            break;
          case 'escape':
            if (fighting && close && (retreating || hp < 0.4)) { v = 1.6; escape = true; }
            break;
          default: { // gapclose
            if (!fighting || !this.targetVisible) break;
            if (retreating && close) {
              // nothing better to run with: the dash goes the other way
              v = 1.5 * pe.roles.escape / pe.roles.gapclose;
              escape = true;
            } else if (d - this.bandHi > 2.5 && d >= s.lo && d <= s.hi + 4 && now >= this.retreatUntil) {
              v = 1.2 + (tHp < 0.35 ? 0.4 : 0);
            }
            break;
          }
        }
        v *= pe.roles[s.role] * this.planNoise[i];
      }
      if (v <= 0) continue;
      if (i === this.lastUsed && i !== SLOT_STRIKE) v *= 1 - pe.variety;
      if (i === this.planSlot) v *= 1.2;
      if (v > bestV) { bestV = v; best = i; bestEscape = escape; }
    }
    this.planSlot = best;
    this.planEscape = bestEscape;
  }

  private fight(f: SimFighter, t: SimFighter): void {
    const now = this.now, pe = this.persona, rng = this.rng, kit = this.kit;
    if (!kit) return;
    const me = f.body.pos;
    let tx = this.pX - me.x, tz = this.pZ - me.z;
    const flat = Math.hypot(tx, tz);
    if (flat > 1e-3) { tx /= flat; tz /= flat; } else { tx = -Math.sin(this.yaw); tz = -Math.cos(this.yaw); }
    const d = this.pDist;
    const flags = this.pFlags;
    const tHp = t.maxHp > 0 ? t.hp / t.maxHp : 1;
    const hp = this.hpFrac;

    this.threatenedClose = this.targetVisible && d < 5.5 && ((flags & F_ATTACKING) !== 0 || now - this.attackedAt < 1.2);
    this.threatened = this.threatenedClose || now - this.attackedAt < 1.5;

    // ---- moods ----
    if (this.temper === 'kiter' && this.targetVisible && flat < 3.2 && now >= this.panicNextAt && now >= this.pressUntil
      && (flags & F_CONTROLLED) === 0) {
      this.panicUntil = now + 1.1 + rng.next() * 0.6;
      this.panicNextAt = this.panicUntil + 3.5;
      this.guardUntil = 0;
    }
    if (hp < pe.retreatHp && tHp > hp + 0.1 && now >= this.retreatNextAt && now >= this.retreatUntil && this.targetVisible
      && (now >= this.pressUntil || this.stalls < 2)) {
      this.retreatUntil = now + 2.5 + rng.next() * 2;
      this.retreatNextAt = this.retreatUntil + 4;
    }

    if (now >= this.pressUntil && now >= this.retreatUntil && this.targetVisible) {
      // nothing has landed for a good while: stop dancing and go in. Likewise when the target is nearly done.
      if (now >= this.checkAt) {
        // has the last while got anywhere? If not, in it goes, and for longer each time
        if (t.hp > this.checkHp - 0.2 * t.maxHp) {
          if (this.stalls < 4) this.stalls++;
          this.pressUntil = now + 2.5 + 2.5 * this.stalls + rng.next() * 2;
        } else {
          this.stalls = 0;
        }
        this.checkAt = Math.max(now + 7 + rng.next() * 3, this.pressUntil + 2);
        this.checkHp = t.hp;
      } else if ((tHp < 0.3 || (this.temper !== 'kiter' && hp - tHp > 0.3)) && hp > 0.25) {
        this.pressUntil = now + 1.5;
      }
    }
    const pressing = now < this.pressUntil;

    this.choosePlan(f, t);

    if (now >= this.strafeFlipAt) {
      this.strafeSign = -this.strafeSign;
      this.strafeFlipAt = now + 0.7 + rng.next() * 1.8;
    }
    const sx = -tz * this.strafeSign, sz = tx * this.strafeSign;
    this.wishDropY = this.pY;
    this.wishSwim = t.body.swimming || f.body.swimming;

    if (!this.targetVisible) {
      // go and look where it was
      this.state = 'search';
      if (flat > 1.5) this.wish(tx, tz, 1, flat > 10);
      else this.wish(0, 0, 0, false);
      if (flat <= 1.5 && now - this.targetSeenAt > 1.2) { this.dropTarget(); this.lookNextAt = 0; }
      this.leash(f);
      return;
    }

    if (now < this.panicUntil) {
      // straight back, flailing
      this.state = 'panic';
      this.wish(-tx, -tz, 1, false);
      if (rng.chance(0.25)) this.hop(0.2);
      this.leash(f);
      return;
    }

    let lo = this.bandLo, hi = this.bandHi;
    const melee = hi <= 4.6;
    const near = 1 - 0.9 * this.closeIn;
    // somewhere in the band, by temperament, but never a whole field away
    let want = lo + Math.min((hi - lo) * (pressing ? Math.min(pe.rangeBias, 0.1) : pe.rangeBias * near), (4 + 10 * pe.rangeBias) * near);
    if (melee) { want = clamp(hi * 0.5, 1.2, 1.8); hi = Math.max(hi - 0.5, want + 0.2); lo = 0; }
    else hi -= Math.min(2, (hi - lo) * 0.15);
    const ahead = pressing || hp - tHp > 0.2 || (flags & F_CONTROLLED) !== 0;
    if (ahead && !melee) want = lo + (hi - lo) * Math.min(pe.rangeBias, pressing ? 0.1 : 0.35);
    // the Kiter keeps its distance whatever it is about to throw
    let comfort = 0;
    if (this.temper === 'kiter' && !melee && !pressing) comfort = clamp(kit.maxReach * 0.45, 5, Math.min(12, this.bandHi - 2)) * (0.45 + 0.55 * near);
    if (now < this.retreatUntil) comfort = Math.max(comfort, 9);
    if (this.holdFire) comfort = Math.max(comfort, 7);
    if (comfort > 0 && want < comfort) { want = comfort; if (hi < comfort + 2) hi = comfort + 2; if (lo < comfort - 3) lo = comfort - 3; }

    if (d > hi) {
      this.state = now < this.retreatUntil ? 'retreat' : 'approach';
      const w = pe.weave * (d - hi > 6 ? 0.25 : 0.6);
      this.wish(tx + sx * w, tz + sz * w, 1, pe.sprint || pressing ? d - hi > 0.4 : (ahead || d - hi > 9) && d - hi > 2.5);
    } else if (d < lo) {
      this.state = now < this.retreatUntil ? 'retreat' : 'backoff';
      this.wish(-tx + sx * 0.45, -tz + sz * 0.45, 1, false);
    } else {
      this.state = now < this.retreatUntil ? 'retreat' : 'fight';
      // stay on a target in reach of the fists; drift toward the favoured distance otherwise
      let radial = clamp((d - want) / (melee ? 0.8 : 2), -1, 1);
      if (flat < 0.9) radial = -1;
      const k = this.temper === 'turtle' && now < this.guardUntil ? 0.3 : 1;
      const wx = sx * pe.strafe * k + tx * radial, wz = sz * pe.strafe * k + tz * radial;
      const sp = Math.hypot(wx, wz);
      this.wish(wx, wz, clamp(sp, 0, 1), false);
      if (pe.hops > 0 && f.body.grounded && rng.next() < pe.hops * (THINK_TICKS / 60)) this.hop(0.35);
    }

    // running: point the escape the safe way
    if (this.planSlot >= 0 && this.planEscape && this.actKind === ACT_NONE) {
      let ox = -tx, oz = -tz;
      if (!this.nav.dashSafe(f, ox, oz, 9, SAFE_DROP + 1)) {
        ox = -tx * 0.5 + sx * 0.87; oz = -tz * 0.5 + sz * 0.87;
        if (!this.nav.dashSafe(f, ox, oz, 9, SAFE_DROP + 1)) { ox = -tx * 0.5 - sx * 0.87; oz = -tz * 0.5 - sz * 0.87; }
      }
      this.ovYaw = yawFromDir(ox, oz);
      this.ovPitch = 0;
      this.ovUntil = now + 0.3;
      this.wish(ox, oz, 1, true);
    }
    this.leash(f);
  }

  /** A goal with a place keeps the bot near it even while it fights. */
  private leash(f: SimFighter): void {
    const g = this.goal;
    const me = f.body.pos;
    let cx: number, cz: number, r: number;
    if (g.kind === 'hold') { cx = this.goalPos.x; cz = this.goalPos.z; r = Math.max(1, g.radius); }
    else if (g.kind === 'defend') { cx = this.goalPos.x; cz = this.goalPos.z; r = g.radius + 8; }
    else if (g.kind === 'follow') {
      const lead = this.sim.fighters.get(g.fighterId);
      if (!lead || !lead.alive) return;
      cx = lead.body.pos.x; cz = lead.body.pos.z; r = 26;
    } else return;
    const ox = me.x - cx, oz = me.z - cz;
    const od = Math.hypot(ox, oz);
    if (od > r) {
      // too far out: come back
      this.wish(-ox, -oz, 1, od > r + 6);
      this.state = 'travel';
    } else if (od > r - 1.2 && od > 1e-3 && this.wishSpeed > 0) {
      // at the edge: keep the sideways part of the step only
      const out = (this.wishX * ox + this.wishZ * oz) / od;
      if (out > 0) this.wish(this.wishX - (ox / od) * out, this.wishZ - (oz / od) * out, this.wishSpeed, false);
    }
  }

  // =========================================================================
  // Between fights
  // =========================================================================

  private roam(f: SimFighter): void {
    const now = this.now;
    const g = this.goal;
    const me = f.body.pos;
    this.threatened = false;
    this.threatenedClose = false;
    this.choosePlan(f, null);
    switch (g.kind) {
      case 'idle':
        this.stand(f);
        this.state = 'idle';
        return;
      case 'hold': {
        const dx = this.goalPos.x - me.x, dz = this.goalPos.z - me.z;
        const dist = Math.hypot(dx, dz);
        if (dist > Math.max(0.8, Math.min(g.radius * 0.5, 2))) this.travel(dx, dz, dist, this.goalPos.y, dist > 14);
        else { this.stand(f); this.state = 'idle'; }
        return;
      }
      case 'defend': {
        const dx = this.goalPos.x - me.x, dz = this.goalPos.z - me.z;
        const dist = Math.hypot(dx, dz);
        if (dist > g.radius) { this.hasDest = false; this.travel(dx, dz, dist, this.goalPos.y, dist > g.radius + 8); }
        else this.patrol(f, this.goalPos, Math.max(2, g.radius * 0.7), null);
        return;
      }
      case 'follow': {
        const lead = this.sim.fighters.get(g.fighterId);
        if (!lead || !lead.alive || lead === f) { this.patrol(f, this.home, 14, null); return; }
        const dx = lead.body.pos.x - me.x, dz = lead.body.pos.z - me.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 5.5 || (this.state === 'travel' && dist > 3.5)) {
          this.wishSwim = lead.body.swimming;
          this.travel(dx, dz, dist, lead.body.pos.y, dist > 11);
        } else {
          this.stand(f);
          this.state = 'idle';
        }
        return;
      }
      case 'wander':
        this.patrol(f, this.home, 26, g.points && g.points.length > 0 ? g.points : null);
        return;
      default:
        this.hunt(f);
    }
    if (now < this.pauseUntil && this.state === 'idle') this.wishSpeed = 0;
  }

  /** Stand and look about. */
  private stand(f: SimFighter): void {
    const now = this.now;
    this.wish(0, 0, 0, false);
    if (now >= this.lookNextAt) {
      this.lookNextAt = now + 0.9 + this.rng.next() * 2.2;
      if (now - this.noiseAt < 2.5) {
        this.lookYaw = yawFromDir(this.noiseX - f.body.pos.x, this.noiseZ - f.body.pos.z);
      } else {
        this.lookYaw = wrapPi(this.yaw + (this.rng.next() * 2 - 1) * 2.2);
      }
      this.lookPitch = (this.rng.next() * 2 - 1) * 0.12;
    }
  }

  /** Walk toward a point; look where the feet go, with the odd glance aside. */
  private travel(dx: number, dz: number, dist: number, y: number, sprint: boolean): void {
    const now = this.now;
    this.state = 'travel';
    this.wishDropY = y;
    this.wish(dx, dz, sprint ? 1 : 0.8, sprint);
    if (now >= this.lookNextAt) {
      this.lookNextAt = now + 2 + this.rng.next() * 3;
      this.glance = (this.rng.chance(0.5) ? 1 : -1) * (0.5 + this.rng.next() * 0.8);
      this.glanceUntil = dist > 3 ? now + 0.5 + this.rng.next() * 0.5 : 0;
    }
  }

  /** Stroll between points (or random spots around `centre`), pausing to look about at each. */
  private patrol(f: SimFighter, centre: Vec3, radius: number, points: readonly Vec3[] | null): void {
    const now = this.now, rng = this.rng;
    const me = f.body.pos;
    if (now < this.pauseUntil) { this.stand(f); this.state = 'idle'; return; }
    if (this.hasDest) {
      const dx = this.destX - me.x, dz = this.destZ - me.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 1.8 || now > this.destUntil) {
        this.hasDest = false;
        this.pauseUntil = now + 0.8 + rng.next() * 3;
        this.lookNextAt = 0;
        this.stand(f);
        this.state = 'idle';
        return;
      }
      this.travel(dx, dz, dist, this.destY, false);
      this.state = 'wander';
      return;
    }
    if (points) {
      let i = Math.floor(rng.next() * points.length);
      if (i >= points.length) i = points.length - 1;
      if (i === this.destPoint && points.length > 1) i = (i + 1) % points.length;
      const p = points[i];
      if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) {
        this.destPoint = i;
        this.destX = p.x; this.destZ = p.z; this.destY = Number.isFinite(p.y) ? p.y : me.y;
        this.hasDest = true;
        this.destUntil = now + 8 + Math.hypot(p.x - me.x, p.z - me.z) / 3;
      }
    } else {
      for (let k = 0; k < 4 && !this.hasDest; k++) {
        const a = rng.next() * Math.PI * 2;
        const r = radius * (0.3 + 0.7 * rng.next());
        const x = centre.x + Math.cos(a) * r, z = centre.z + Math.sin(a) * r;
        if (!this.nav.standable(x, z, me.y)) continue;
        this.destX = x; this.destZ = z; this.destY = me.y;
        this.hasDest = true;
        this.destUntil = now + 6 + Math.hypot(x - me.x, z - me.z) / 3;
      }
    }
    if (!this.hasDest) this.pauseUntil = now + 1;
    this.stand(f);
    this.state = 'idle';
  }

  /**
   * Nobody in sight: head for where the fighting is. The bot knows this only roughly, the way a
   * player reads the compass and the noise; it still has to see someone to fight them.
   */
  private hunt(f: SimFighter): void {
    const sim = this.sim, now = this.now, rng = this.rng;
    const me = f.body.pos;
    if (now >= this.huntNextAt || !this.hasDest) {
      this.huntNextAt = now + 2.5 + rng.next() * 1.5;
      this.hasDest = false;
      if (sim.rules.pvp) {
        const list = sim.fighterList;
        let best: SimFighter | null = null;
        let bestD = 1e18;
        for (let i = 0; i < list.length; i++) {
          const o = list[i];
          if (o === f || !o.alive || o.def.id === DUMMY_ID || !sim.isEnemy(f, o) || o.body.mode === MoveMode.Ghost) continue;
          const dx = o.body.pos.x - me.x, dz = o.body.pos.z - me.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD) { bestD = d2; best = o; }
        }
        if (best) {
          const far = Math.sqrt(bestD);
          // close by but out of sight (a wall between us): right up to it, round whatever is in the way
          this.destExact = far < 8;
          if (this.destExact) this.huntNextAt = now + 0.5;
          const blur = this.destExact ? 0 : Math.min(12, far * 0.3) * (1 - 0.5 * this.sp.skill);
          this.destX = best.body.pos.x + (rng.next() * 2 - 1) * blur;
          this.destZ = best.body.pos.z + (rng.next() * 2 - 1) * blur;
          this.destY = best.body.pos.y;
          this.hasDest = true;
        }
      }
    }
    if (!this.hasDest) { this.patrol(f, this.home, 22, null); return; }
    const dx = this.destX - me.x, dz = this.destZ - me.z;
    const dist = Math.hypot(dx, dz);
    if (dist < (this.destExact ? 0.7 : 2)) {
      this.stand(f);
      this.state = 'hunt';
      return;
    }
    this.wishSwim = true;
    this.travel(dx, dz, dist, this.destY, dist > 18);
    this.state = 'hunt';
  }

  // =========================================================================
  // Navigation
  // =========================================================================

  private navigate(f: SimFighter, rescue: boolean): void {
    const now = this.now;
    const nav = this.nav;
    let wx = this.wishX, wz = this.wishZ, speed = this.wishSpeed;
    if (now < this.freeUntil) { wx = this.freeX; wz = this.freeZ; speed = 1; }
    if (speed < 0.05 || this.rooted) { this.mvSpeed = 0; this.mvSprint = false; return; }
    if (rescue) {
      // already in trouble: the only rule is the shortest way out
      this.mvX = this.wishX; this.mvZ = this.wishZ; this.mvSpeed = 1; this.mvSprint = true;
      return;
    }
    const y = f.body.pos.y;
    let drop = SAFE_DROP;
    // going down is fine when what the bot is after is down there
    if (this.wishDropY < y - 1.2) drop = Math.min(16, y - this.wishDropY + 2.5);
    const zones = this.state !== 'evade' && !(this.temper === 'brawler' && this.state === 'approach');
    if (nav.steer(f, wx, wz, drop, this.sidePref, zones, this.wishSwim, now < this.sideUntil)) {
      this.mvX = nav.outX; this.mvZ = nav.outZ;
      this.mvSpeed = speed;
      this.mvSprint = this.wishSprint;
      if (nav.side !== 0) {
        // keep to this side until the way is clear again
        this.sidePref = nav.side;
        this.sideUntil = now + 1.5;
        // circling into a wall, a drop or fire: circle the other way instead
        if (this.state === 'fight') { this.strafeSign = -this.strafeSign; this.strafeFlipAt = now + 0.8 + this.rng.next(); }
      }
      if (nav.jump) this.hop(0.4);
    } else {
      this.mvSpeed = 0;
      this.mvSprint = false;
      this.strafeSign = -this.strafeSign;
      this.sidePref = -this.sidePref;
      this.sideUntil = 0;
    }
  }

  /** No progress for a second while trying to move: jump, then sidestep, then dash, then wander off. */
  private unstick(f: SimFighter): void {
    const now = this.now;
    const p = f.body.pos;
    const trying = this.mvSpeed > 0.4 && !this.locked && !this.rooted && !f.guarding && now >= this.dodgeUntil
      && this.canStep(f) && f.body.mode === MoveMode.Normal;
    const moved = Math.hypot(p.x - this.stuckX, p.z - this.stuckZ);
    if (!trying || moved > 0.7) {
      this.stuckX = p.x; this.stuckZ = p.z; this.stuckAt = now;
      if (moved > 2.5) this.stuckLevel = 0;
      return;
    }
    if (now - this.stuckAt < 1) return;
    this.stuckAt = now - 0.45;
    this.stuckLevel++;
    this.debug.unstuck++;
    this.jumpNextAt = 0;
    this.hop(0.4);
    if (this.stuckLevel === 2) {
      this.strafeSign = -this.strafeSign;
      this.sidePref = -this.sidePref;
      this.sideUntil = now + 1.5;
    } else if (this.stuckLevel === 3) {
      this.reflexDash(f, this.mvX, this.mvZ);
    } else if (this.stuckLevel >= 4) {
      const a = this.rng.next() * Math.PI * 2;
      this.freeX = Math.cos(a); this.freeZ = Math.sin(a);
      this.freeUntil = now + 1.2;
      this.hasDest = false;
      this.stuckLevel = 1;
    }
  }

  // =========================================================================
  // Every tick: view, buttons, legs
  // =========================================================================

  private aim(f: SimFighter, dt: number): void {
    const sim = this.sim, now = this.now, sk = this.sp, rng = this.rng;
    let wy = this.yaw, wp = 0;
    let carry = 0;
    const kit = this.kit;
    const engaged = this.targetId >= 0 && this.pValid && now >= this.celebrateUntil;
    if (now < this.ovUntil) {
      wy = this.ovYaw; wp = this.ovPitch;
    } else if (engaged) {
      const eye = sim.eye(f, T1);
      const s = kit && this.planSlot >= 0 ? kit.slots[this.planSlot] : null;
      const mode = s ? s.aim : AimMode.Body;
      let ax = this.pX, az = this.pZ;
      const ay = this.pY + this.pChest;
      let dx = ax - eye.x, dz = az - eye.z;
      let hd = Math.hypot(dx, dz);
      let pitch: number;
      if (s && s.speed > 0 && (mode === AimMode.Lead || mode === AimMode.Arc || mode === AimMode.Ground) && this.targetVisible) {
        // where it will be when the shot gets there
        let tof = Math.min(1.5, hd / s.speed);
        if (mode === AimMode.Arc) tof = Math.min(2, lobTime(hd, lobPitch(hd, ay - eye.y + 0.25, s.speed, s.gravity), s.speed));
        const k = tof * sk.lead;
        ax = this.pX + this.pVx * k; az = this.pZ + this.pVz * k;
        dx = ax - eye.x; dz = az - eye.z;
        hd = Math.hypot(dx, dz);
      }
      if (mode === AimMode.Arc && s) {
        pitch = lobPitch(hd, ay - eye.y + 0.25, s.speed, s.gravity);
      } else if (mode === AimMode.Ground) {
        pitch = Math.atan2(this.tGroundY + 0.05 - eye.y, Math.max(hd, 0.3));
      } else if (mode === AimMode.Between) {
        pitch = Math.atan2(f.body.pos.y - eye.y, Math.max(1.5, Math.min(hd * 0.55, 4.5)));
      } else {
        pitch = Math.atan2(ay - eye.y, Math.max(hd, 0.3));
      }
      // the error wanders: a new offset now and then, eased into
      if (now >= this.errNextAt) {
        this.errNextAt = now + 0.35 + rng.next() * 0.6;
        const b = f.body;
        // the aim settles while it keeps its eyes on the same target, and is thrown by a hit or a lost view
        const settle = 1 - 0.5 * clamp((now - this.settleFrom) / 2.5, 0, 1);
        let amp = sk.aimError * settle * (1 + 0.35 * Math.min(1, Math.hypot(this.pVx, this.pVz) / 6) + 0.25 * Math.min(1, Math.hypot(b.vel.x, b.vel.z) / 6));
        if (!b.grounded) amp *= 1.25;
        if (now < this.panicUntil) amp *= 2.5;
        this.errYawT = clamp(rng.gauss() * amp * 0.5, -amp, amp);
        this.errPitchT = clamp(rng.gauss() * amp * 0.28, -amp, amp);
      }
      if (now < this.whiffUntil) this.errYawT = this.whiffKick;
      const blend = 1 - Math.exp(-dt * (now < this.whiffUntil ? 12 : 5));
      this.errYaw += (this.errYawT - this.errYaw) * blend;
      this.errPitch += (this.errPitchT - this.errPitch) * blend;
      wy = (hd > 0.05 ? yawFromDir(dx, dz) : this.yaw) + this.errYaw;
      wp = pitch + this.errPitch;
      // pursuit: the view is carried along with a target crossing it, more surely with skill (a change of
      // direction still has to be seen and caught up with)
      if (this.targetVisible && hd > 1.5) {
        const b = f.body;
        const turn = (dz * (this.pVx - b.vel.x) - dx * (this.pVz - b.vel.z)) / (hd * hd);
        carry = clamp(turn, -2.5, 2.5) * sk.aimSmooth * sk.lead;
      }
    } else {
      // nobody to look at: look where the feet go, or about
      if (this.mvSpeed > 0.2 && now >= this.celebrateUntil && this.state !== 'idle') {
        wy = yawFromDir(this.mvX, this.mvZ) + (now < this.glanceUntil ? this.glance : 0);
        if (now - this.noiseAt < 1.5 && now >= this.glanceUntil) {
          const nx = this.noiseX - f.body.pos.x, nz = this.noiseZ - f.body.pos.z;
          if (nx * nx + nz * nz > 4) wy = yawFromDir(nx, nz);
        }
        wp = f.body.swimming ? 0.05 : -0.04;
      } else {
        wy = this.lookYaw; wp = this.lookPitch;
      }
    }
    if (!Number.isFinite(wy)) wy = this.yaw;
    if (!Number.isFinite(wp)) wp = 0;
    wy = wrapPi(wy);
    wp = clamp(wp, -PITCH_LIMIT, PITCH_LIMIT);
    this.wantYaw = wy;
    this.wantPitch = wp;
    // a hurried view (a dash to line up, a threat to face) turns faster than calm tracking
    const hurry = now < this.ovUntil ? 0.6 : 1;
    smoothAngle(this.yaw, wrapPi(wy + carry), this.yawVel, sk.aimSmooth * hurry, sk.aimRate / hurry, dt);
    this.yaw = wrapPi(smoothOut.value);
    this.yawVel = smoothOut.vel;
    smoothAngle(this.pitch, wp, this.pitchVel, sk.aimSmooth * hurry, sk.aimRate, dt);
    this.pitch = clamp(smoothOut.value, -PITCH_LIMIT, PITCH_LIMIT);
    this.pitchVel = smoothOut.vel;
    if (!Number.isFinite(this.yaw) || !Number.isFinite(this.pitch) || !Number.isFinite(this.yawVel) || !Number.isFinite(this.pitchVel)) {
      this.yaw = Number.isFinite(f.body.yaw) ? f.body.yaw : 0; this.pitch = 0; this.yawVel = 0; this.pitchVel = 0;
    }
  }

  /** Is the view on what the bot means to hit (as far as it can tell)? */
  private aligned(s: SlotInfo): boolean {
    const dy = Math.abs(wrapPi(this.wantYaw - this.yaw));
    const dp = Math.abs(this.wantPitch - this.pitch);
    const d = this.pDist > 1 ? this.pDist : 1;
    let tol: number;
    switch (s.aim) {
      case AimMode.Lead: case AimMode.Arc: tol = clamp(0.7 / d, 0.035, 0.16); break;
      case AimMode.Ground: case AimMode.Between: tol = 0.16; break;
      case AimMode.Free: tol = 0.35; break;
      default: tol = s.melee ? 0.3 : clamp(1.2 / d, 0.06, 0.3);
    }
    return dy < tol && dp < tol * 1.5 + 0.04;
  }

  private canFire(f: SimFighter, s: SlotInfo): boolean {
    const now = this.now;
    if (s.ab.needsGround && !f.body.grounded) return false;
    if (s.offensive) {
      if (this.targetId < 0 || !this.pValid || this.holdFire) return false;
      if (!this.targetVisible && now - this.targetSeenAt > 0.25) return false;
      // the near end of a band is where it likes to stand, not a rule: cornered, it still swings
      let hi = s.hi * (now < this.whiffUntil ? 1.35 : 1);
      if (s.melee) hi += 0.25;
      // a charge can begin on the way in
      if (s.charged) hi += s.melee ? 2 : 3;
      if (this.pDist > hi) return false;
      return this.aligned(s);
    }
    switch (s.role) {
      case 'heal': case 'buff': return true;
      case 'wall': return this.targetId >= 0 && this.pValid && this.aligned(s);
      default: {
        // a dash: toward the target, or away along the heading chosen for the escape
        if (this.planEscape) return now < this.ovUntil && Math.abs(wrapPi(this.ovYaw - this.yaw)) < 0.45;
        if (this.targetId < 0 || !this.pValid || !this.targetVisible) return false;
        if (!this.aligned(s)) return false;
        const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
        return this.nav.dashSafe(f, fx, fz, Math.min(this.pFlat, 10), Math.max(SAFE_DROP + 1, f.body.pos.y - this.pY + 2.5));
      }
    }
  }

  private gap(): number {
    return this.sp.gap * this.persona.gap * (0.5 + this.rng.next());
  }

  private endAct(): void {
    this.actKind = ACT_NONE;
    this.actSlot = -1;
    this.actT = 0;
    this.actSeen = false;
  }

  private startAct(f: SimFighter, s: SlotInfo): void {
    const rng = this.rng;
    this.actSlot = s.index;
    this.actT = 0;
    this.actSeen = false;
    const state = f.slots[s.slot];
    this.actCharges = state.charges;
    this.actReadyAt = state.readyAt;
    this.debug.attacks++;
    if (s.charged || s.index === SLOT_HEAVY) {
      this.actKind = ACT_HOLD;
      let hold = s.holdHint >= 0 ? s.holdHint : s.holdMin + (s.holdMax - s.holdMin) * clamp(this.persona.hold + (rng.next() - 0.5) * 0.3, 0, 1);
      if (hold < s.holdMin) hold = s.holdMin;
      this.actHold = hold;
    } else if (s.channel) {
      this.actKind = ACT_HOLD;
      this.actHold = s.channelTime;
    } else {
      this.actKind = ACT_TAP;
      // a click lasts a few ticks; it must end well inside the heavy threshold
      this.actLen = 0.03 + rng.next() * 0.05;
    }
  }

  /** The plan's conditions are met and the bot is free: begin pressing. */
  private tryStart(f: SimFighter): void {
    const kit = this.kit;
    if (!kit) return;
    const now = this.now, rng = this.rng, sk = this.sp;
    const s = kit.slots[this.planSlot];
    const a = f.action;
    if (a) {
      const strikeRecover = a.slot === 'strike' && a.phase === 'recover';
      if (!strikeRecover) return;
      if (s.index === SLOT_STRIKE) {
        // the next beat may be pressed a little before the last one has finished (the simulation buffers it)
        const st = a.ability.steps[a.step];
        if (st && st.recover - a.t > 0.12) return;
      } else if (s.index !== SLOT_MOBILITY) {
        return;
      }
    } else if (this.afterBusy) {
      // just finished something bigger than a strike: take a breath before the next thing
      this.afterBusy = false;
      if (now >= this.punishUntil) { this.nextActAt = Math.max(this.nextActAt, now + this.gap()); return; }
    }
    if (f.guarding) return;
    // winded: let the Breath come back rather than flail (what costs none is still fine)
    if (this.winded && s.cost > 0) return;
    if (!this.usable(f, s, 0)) return;
    if (!this.canFire(f, s)) return;
    // deliberate mistakes, decided once per attack (once per chain for strikes)
    if (!this.rolled && s.offensive && !(s.index === SLOT_STRIKE && this.strikeCount > 0) && now >= this.punishUntil) {
      this.rolled = true;
      let m = sk.mistake;
      if (now < this.panicUntil) m *= 1.6;
      const r = rng.next();
      if (r < m * 0.5) {
        this.debug.hesitations++;
        this.rolled = false;
        this.nextActAt = now + 0.3 + rng.next() * 0.5;
        return;
      }
      if (r < m) {
        this.debug.whiffs++;
        this.whiffUntil = now + 0.6;
        this.whiffKick = (rng.chance(0.5) ? 1 : -1) * (s.melee ? 0.75 + rng.next() * 0.3 : 0.2 + rng.next() * 0.2);
        this.nextActAt = now + 0.14;
        return;
      }
    }
    this.startAct(f, s);
  }

  /** An action's presses are over: when may the next one begin? */
  private finishAct(f: SimFighter, started: boolean): void {
    const kit = this.kit;
    const now = this.now, rng = this.rng;
    const idx = this.actSlot;
    this.endAct();
    if (!kit || idx < 0) return;
    const s = kit.slots[idx];
    if (!started) {
      // too quick to be seen as an action? the slot's cooldown tells
      const state = f.slots[s.slot];
      started = state.charges < this.actCharges || state.readyAt !== this.actReadyAt;
    }
    if (!started) {
      // refused (cooldown, a condition of the kit): leave it alone for a moment
      this.blockedUntil[idx] = now + 0.7;
      this.nextActAt = now + 0.1;
      return;
    }
    this.lastUsed = idx;
    // every shot from range pulls it a little closer until they start to land
    if (s.offensive && !s.melee && this.closeIn < 1) this.closeIn = Math.min(1, this.closeIn + 0.09);
    this.usedAt[idx] = now;
    if (this.uses[idx] < 60000) this.uses[idx]++;
    this.retryAt[idx] = now + 25;
    if (idx === SLOT_STRIKE) {
      this.strikeCount++;
      this.nextActAt = now + this.sp.rhythm * (0.6 + rng.next() * 0.8);
      const beats = s.ab.steps.length;
      if (this.strikeCount >= beats || rng.chance(0.12)) {
        this.strikeCount = 0;
        this.rolled = false;
        this.nextActAt += this.gap();
        if (this.temper === 'kiter' && s.melee) this.retreatUntil = Math.max(this.retreatUntil, now + 0.9); // hit and leave
      }
    } else {
      this.strikeCount = 0;
      this.rolled = false;
      this.afterBusy = true;
      if (idx === SLOT_HEAVY) { this.lastHeavyAt = now; this.heavyFrom = now; }
      this.nextActAt = now + 0.05;
    }
  }

  private buttons(f: SimFighter, dt: number): void {
    const it = f.intent;
    const now = this.now;
    const kit = this.kit;
    let strike = false, guard = false, pressed = -1;
    const st = f.statuses;
    const locked = now < f.staggerUntil || st[Status.Frozen].until > now || st[Status.Shocked].until > now;
    if (locked || !kit || now < this.celebrateUntil) {
      if (this.actKind !== ACT_NONE) this.endAct();
      this.reflexSlot = -1;
    } else {
      // ---- guard reflex ----
      let wantGuard = now >= this.guardFrom && now < this.guardUntil;
      if (wantGuard) {
        if (f.breath < this.persona.guardFloor && !(f.turnUntil > now)) { wantGuard = false; this.guardUntil = now; }
        else if (this.temper === 'brawler' && now - this.lastHeavyAt < 1.5) wantGuard = false;
        else if (now < this.panicUntil) wantGuard = false;
      }
      if (this.actKind === ACT_NONE) {
        if (wantGuard) {
          guard = true;
        } else if (this.reflexSlot >= 0) {
          // a dash out of trouble, once the view has come round
          if (now >= this.reflexUntil) this.reflexSlot = -1;
          else if (Math.abs(wrapPi(this.ovYaw - this.yaw)) < 0.6 && f.action === null) {
            const s = kit.slots[this.reflexSlot];
            this.reflexSlot = -1;
            if (this.usable(f, s, 0)) this.startAct(f, s);
          }
        } else if (this.planSlot >= 0 && now >= this.nextActAt && !this.guardWasDown) {
          this.tryStart(f);
        }
      }
      if (this.actKind !== ACT_NONE) {
        const s = kit.slots[this.actSlot];
        const a = f.action;
        const mine = a !== null && a.ability === s.ab;
        if (mine) this.actSeen = true;
        this.actT += dt;
        let down = true;
        if (this.actKind === ACT_TAP) {
          if (this.actT > this.actLen) {
            down = false;
            if (s.index === SLOT_STRIKE || this.actSeen) this.finishAct(f, true);
            else if (this.actT > this.actLen + 0.32) this.finishAct(f, false);
          }
        } else if (s.channel && !s.charged) {
          if (this.actSeen && !mine) { down = false; this.finishAct(f, true); }
          else if (!this.actSeen && this.actT > 0.5) { down = false; this.finishAct(f, false); }
          else if (this.actT > s.commit + 1 || (this.actSeen && this.targetId < 0 && this.actT > 0.6)) { down = false; this.finishAct(f, true); }
        } else if (mine && a !== null && a.phase === 'charge') {
          // let go when the charge is where it was meant to be and the blow would land; the Brawler lets go regardless
          if (a.t >= this.actHold && (this.temper === 'brawler' || a.t >= s.holdMax + 0.25 || this.releaseOk(s))) {
            down = false;
            this.finishAct(f, true);
          }
        } else if (this.actSeen) {
          down = false; // released by itself, or knocked out of it
          this.finishAct(f, true);
        } else if (this.actT > 0.8) {
          down = false; // never became the charge: refused
          this.finishAct(f, false);
        }
        if (down) {
          if (s.index === SLOT_STRIKE || s.index === SLOT_HEAVY) strike = true;
          else pressed = s.index;
        }
      }
    }
    // a guard that never came up (pressed while busy): press again
    if (guard) {
      this.guardHeld = f.guarding || f.turnUntil > now ? 0 : this.guardHeld + dt;
      if (this.guardHeld > 0.42) { guard = false; this.guardHeld = 0; }
    } else {
      this.guardHeld = 0;
    }
    this.guardWasDown = guard;
    it.strike = strike;
    it.guard = guard;
    it.signature = pressed === 2;
    it.tech1 = pressed === 3;
    it.tech2 = pressed === 4;
    it.mobility = pressed === 5;
    it.ultimate = pressed === 6;
  }

  /** Worth letting a charge go: the target is there and the view is on it. */
  private releaseOk(s: SlotInfo): boolean {
    if (!s.offensive) return true;
    if (this.targetId < 0 || !this.pValid || !this.targetVisible) return false;
    if (this.pDist > s.hi + (s.melee ? 0.25 : 0)) return false;
    return this.aligned(s);
  }

  private move(f: SimFighter): void {
    const now = this.now;
    const m = f.intent.move;
    const body = f.body;
    let x = this.mvX, z = this.mvZ, speed = this.mvSpeed, sprint = this.mvSprint;
    if (now < this.dodgeUntil && now >= this.celebrateUntil) { x = this.dodgeX; z = this.dodgeZ; speed = 1; sprint = true; }
    if (now < this.celebrateUntil) speed = 0;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    let fwd = 0, right = 0;
    if (speed > 0.01) {
      fwd = (-x * sy - z * cy) * speed;
      right = (x * cy - z * sy) * speed;
    }
    m.moveX = Number.isFinite(right) ? clamp(right, -1, 1) : 0;
    m.moveY = Number.isFinite(fwd) ? clamp(fwd, -1, 1) : 0;
    m.yaw = this.yaw;
    m.pitch = this.pitch;
    m.sprint = sprint && fwd > 0.5;
    m.crouch = false;
    // swimming: keep to the surface and climb out where the bank is; otherwise jump when asked
    m.jumpPressed = this.tick === this.jumpTick;
    m.jump = m.jumpPressed || now < this.jumpHoldUntil || body.swimming;
  }
}
