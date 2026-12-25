// Shared types of the match layer: what a room agrees on beyond raw combat.
//
// The host decides; everyone else follows the replicated room state and the
// "g." events. Nothing here touches the DOM or three.js, so a whole match can
// run under Node in tests.

import type { Vec3 } from '../../core/math';
import type { Fighter, SimEvents, SimRules } from '../../sim/types';
import type { SpawnChoice } from '../../sim/sim';
import type { AwardsData, ModeHud, ModeId, PingKind } from '../../ui/api';
import type { Match } from './match';

export type { ModeId, ModeHud, AwardsData, PingKind };

/** `room.mode`: the replicated state of the running mode. */
export interface ModeState {
  id: ModeId;
  /** Increases every time a mode starts, so clients notice a restart of the same mode. */
  seq: number;
  phase: 'starting' | 'live' | 'ended';
  /** Session time the current phase began. */
  t0: number;
  /** Session time the current phase ends, or null when it is open-ended. */
  t1: number | null;
  /** Mode-specific public data (round number, who the duelists are…). JSON only. */
  data: Record<string, unknown>;
}

export interface ScoreRow { score: number; kos: number; deaths: number }

/** A piece of arena furniture a mode adds to the world on every client (Ledgefall tiles, the lantern…). */
export interface MatchProp {
  id: number;
  shape: 'box' | 'cyl';
  /** Box: centre. Cylinder: centre of the base. */
  x: number; y: number; z: number;
  /** Box: half extents. Cylinder: sx = radius, sy = height (sz unused). */
  sx: number; sy: number; sz: number;
  yaw: number;
  /** Hex colour, 0xRRGGBB. */
  color: number;
  /** 0–1 glow. */
  glow: number;
  /** Fighters and projectiles collide with it. */
  solid: boolean;
  /** Free-form look hint for the renderer: 'tile', 'lantern', 'ring', 'marker'. */
  look: string;
  /** 0–1, for the renderer (a tile about to fall shakes and darkens). */
  wear: number;
}

/** Goals a mode can hand to a bot. */
export type BotGoal =
  | { kind: 'fight' }
  | { kind: 'defend'; pos: Vec3; radius: number }
  | { kind: 'hold'; pos: Vec3; radius: number }
  | { kind: 'wander'; /** Sparring manners: fight only whoever hit this bot first. */ spar?: boolean }
  | { kind: 'follow'; fighterId: number }
  | { kind: 'idle' };

/** What the match needs from the bot system (see src/game/bots). */
export interface BotDriver {
  add(fighterId: number, seed: number): void;
  remove(fighterId: number): void;
  has(fighterId: number): boolean;
  update(dt: number): void;
  setGoal(fighterId: number, goal: BotGoal): void;
  setSkill(fighterId: number, skill: number): void;
  /** A name no fighter in `taken` is using. */
  pickName(taken: ReadonlySet<string>): string;
  /** Short personality label for the scoreboard ("Brawler"…), or ''. */
  tag(fighterId: number): string;
}

export interface MatchEvents {
  chat: { from: number; name: string; text: string };
  emote: { from: number; index: number };
  ping: { from: number; kind: PingKind; pos: Vec3 };
  banner: { title: string; subtitle?: string; seconds?: number; tone?: 'neutral' | 'win' | 'loss' };
  toast: { text: string; kind?: 'info' | 'good' | 'warn' };
  /** The room's mode, its phase or its public data changed. */
  mode: ModeState;
  /** Roster, teams, fighters or scores changed. */
  roster: void;
  awards: AwardsData;
  propAdd: MatchProp;
  propRemove: MatchProp;
  propChange: MatchProp;
  /** Day clock or weather changed (room.env). */
  env: EnvState;
  /** This client is now the host. */
  host: void;
  /** A world happening sent with `Match.signal` (by any client, including this one). */
  signal: { from: number; name: string; data: Record<string, unknown> };
}

/** `room.env`: the island's clock and weather, decided by the host. */
export interface EnvState {
  /** Session time at which the day fraction was 0 (midnight). */
  day0: number;
  /** Current weather id and the session times it began and ends. */
  weather: string;
  wAt: number;
  wEnd: number;
  /** Weather that is on its way ('' = none) and when it arrives. */
  next: string;
  nextAt: number;
  /** A day fraction the clock is held at (Last Lantern keeps the night); absent or negative = the day runs. */
  hold?: number;
}

/**
 * A game mode. One instance exists per client; the host's also runs the `host…` hooks.
 *
 * Rules of the road:
 *  - Anything every client must agree on lives in `match.mode.data` (replicated room state, late joiners get it)
 *    or travels with `match.send`. Host-side fields of the mode object are lost if the host leaves: after a
 *    migration `hostResume` runs on the new host, with only the room state to go on.
 *  - A fighter can only be killed, respawned or moved by the client that simulates it. Use the Match helpers
 *    (`respawn`, `respawnAll`, `killFighter`, `setMods`…): they tell the right client.
 */
export interface ModeDef {
  id: ModeId;
  name: string;
  /** The host adds bots until this many fighters are in the room (0 = no bots wanted). */
  fill: number;
  /** Simulation rules while the mode is live, merged over the defaults. */
  rules: Partial<SimRules>;
  /** Seconds of "starting" countdown before the mode goes live (0 = none). */
  countdown: number;

  /** Every client: this mode became the room's mode (also runs for late joiners). Build arena props here. */
  enter?(m: Match): void;
  /** Every client: the mode ended or was replaced. Props are removed for you. */
  exit?(m: Match): void;
  /** Every client, every tick. */
  tick?(m: Match, dt: number): void;
  /** Every client: a `match.send` from the host. */
  message?(m: Match, msg: Record<string, unknown>): void;
  /** Every client: where one of its own fighters (re)spawns. null = the match default. */
  spawn?(m: Match, f: Fighter): SpawnChoice | null;
  /** Every client: the header at the top of the HUD. */
  hud(m: Match, me: Fighter | null): ModeHud | null;

  /** Host: the mode was just started (not after a host migration). */
  hostStart?(m: Match): void;
  /** Host: this client took over a running mode. */
  hostResume?(m: Match): void;
  /** Host: the countdown ended and the mode is live. */
  hostLive?(m: Match): void;
  /** Host, every tick while the mode is the room's mode. */
  hostTick?(m: Match, dt: number): void;
  /** Host: somebody was knocked out. Kos and deaths are counted for you; adjust `score` here. */
  hostKo?(m: Match, ko: SimEvents['ko']): void;
  hostJoin?(m: Match, f: Fighter): void;
  hostLeave?(m: Match, id: number): void;
}

export type { Fighter, SimEvents, SimRules, SpawnChoice };
