// Turns simulation state into what the 2D interface shows: the HUD, the scoreboard rows, the compass.

import type { Session } from '../net';
import { TUNING, Status, type Fighter, type Slot } from '../sim/types';
import type { SimFighter } from '../sim';
import type { CompassMarker, HudFx, HudSlot, HudState, HudStatus, RosterRow } from '../ui/api';
import { isExtraFighter, type Match } from './match/match';

const SLOTS: readonly Slot[] = ['strike', 'heavy', 'signature', 'tech1', 'tech2', 'mobility', 'guard', 'ultimate'];
const HUSH_LOCKS: readonly Slot[] = ['signature', 'tech1', 'tech2', 'ultimate'];
const STATUS_COUNT = 14;

const emptySlot = (): HudSlot => ({ cooldown: 0, cooldownTotal: 0, charges: 1, active: false, locked: false, noBreath: false });

export interface HudFrame {
  /** Camera yaw in radians (0 looks north, positive turns left). */
  yaw: number;
  fps: number;
  /** Round trip to the host in ms; negative hides it. */
  ping: number;
  fx: HudFx;
  markers: CompassMarker[];
  onEnemy: boolean;
  visible: boolean;
}

/** Builds the HUD state each frame without allocating. */
export class HudBuilder {
  readonly state: HudState;
  private readonly slotStates: Record<Slot, HudSlot>;
  private readonly statusPool: HudStatus[] = [];
  private readonly statusTotal = new Float32Array(STATUS_COUNT);

  constructor() {
    const slots = {} as Record<Slot, HudSlot>;
    for (const s of SLOTS) slots[s] = emptySlot();
    this.slotStates = slots;
    for (let i = 0; i < STATUS_COUNT; i++) this.statusPool.push({ id: i as Status, remaining: 0, total: 0 });
    this.state = {
      visible: false, fighterId: '', hp: 0, maxHp: 1, shield: 0, breath: 0, breathMax: TUNING.breathMax, winded: false, ult: 0,
      slots, statuses: [], strain: null, crosshair: { charge: 0, guarding: false, onEnemy: false }, heading: 0, markers: [],
      interact: null, tutorial: null, weather: null, ping: -1, fps: 60, fx: {}, respawn: null, spectate: null,
    };
  }

  build(match: Match | null, f: SimFighter | null, frame: HudFrame): HudState {
    const s = this.state;
    s.visible = frame.visible && !!f;
    s.heading = -frame.yaw;
    s.fps = frame.fps;
    s.ping = frame.ping;
    s.fx = frame.fx;
    s.markers = frame.markers;
    if (!f || !match) return s;
    const now = match.sim.time;
    s.fighterId = f.def.id;
    s.hp = f.hp;
    s.maxHp = f.maxHp;
    s.shield = f.shield;
    s.breath = f.breath;
    s.winded = f.breath <= 0.5;
    s.ult = f.ult;
    s.strain = match.sim.rules.damageMode === 'knockback' ? f.strain : null;

    const hushed = f.statuses[Status.Hushed].until > now;
    for (let i = 0; i < SLOTS.length; i++) {
      const slot = SLOTS[i];
      const out = this.slotStates[slot];
      if (slot === 'guard') {
        out.cooldown = 0; out.cooldownTotal = 0; out.charges = 1; out.active = f.guarding; out.locked = false; out.noBreath = f.breath <= 0.5;
        continue;
      }
      const ab = f.def.abilities[slot];
      const st = f.slots[slot];
      const total = (ab.cooldown ?? 0) * f.mods.cooldown;
      out.cooldown = st.readyAt > now ? st.readyAt - now : 0;
      out.cooldownTotal = out.cooldown > 0 ? Math.max(total, out.cooldown) : 0;
      out.charges = st.charges;
      out.active = f.action !== null && f.action.slot === slot;
      out.locked = hushed && HUSH_LOCKS.includes(slot);
      out.noBreath = slot === 'ultimate' ? f.ult < 100 : (ab.breath ?? 0) > f.breath + 0.01 && slot !== 'strike';
    }

    const list = s.statuses;
    list.length = 0;
    for (let i = 0; i < STATUS_COUNT; i++) {
      const st = f.statuses[i];
      const left = st ? st.until - now : 0;
      if (left > 0) {
        if (left > this.statusTotal[i]) this.statusTotal[i] = left;
        const h = this.statusPool[i];
        h.remaining = left;
        h.total = this.statusTotal[i];
        list.push(h);
      } else {
        this.statusTotal[i] = 0;
      }
    }

    const a = f.action;
    s.crosshair.charge = a && a.phase === 'charge' ? a.charge : 0;
    s.crosshair.guarding = f.guarding;
    s.crosshair.onEnemy = frame.onEnemy;
    return s;
  }
}

/** Scoreboard rows, best score first. */
export function rosterRows(match: Match, session: Session): RosterRow[] {
  const rows: RosterRow[] = [];
  for (const p of session.players.values()) {
    if (isExtraFighter(p.fighter)) continue;
    const f = match.sim.fighters.get(p.id);
    const r = match.scores.get(p.id);
    const row: RosterRow = {
      id: p.id, name: p.name, fighterId: f ? f.def.id : p.fighter, score: r?.score ?? 0, kos: r?.kos ?? 0, deaths: r?.deaths ?? 0,
      ping: p.isBot || p.id === session.hostId ? -1 : p.ping, isHost: p.id === session.hostId, isBot: p.isBot, team: p.team,
    };
    const tag = p.isBot ? match.bots?.tag(p.id) ?? '' : '';
    if (tag) row.tag = tag;
    rows.push(row);
  }
  rows.sort((a, b) => b.score - a.score || a.deaths - b.deaths || a.id - b.id);
  return rows;
}

/** Bearing of a point from a fighter: radians clockwise from north (north is −Z, east is +X). */
export const bearingTo = (from: Fighter, x: number, z: number): number => Math.atan2(x - from.body.pos.x, -(z - from.body.pos.z));
