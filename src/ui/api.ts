// Public contract of the 2D interface.
//
// The UI is a pure presentation layer: the game pushes state in through the
// GameUi methods and listens to UiEvents coming out. Nothing in src/ui reads
// simulation, network or world objects.
//
// Conventions
//  - Screen coordinates are CSS pixels relative to the UI root's top-left.
//  - Angles are radians. Compass bearings run clockwise from north (north is
//    -Z, east is +X): bearing = atan2(dx, -dz).
//  - Colours are CSS colour strings unless a field says otherwise.
//  - All text supplied by the game (names, chat) is rendered as text, never HTML.

import type { Action, Input } from '../core/input';
import type { Settings, SettingsStore } from '../core/settings';
import type { ElementId, IconId, Slot, Status } from '../sim/types';

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

/** Full-screen pages. `null` passed to GameUi.show means "HUD only". */
export type ScreenId = 'title' | 'fighters' | 'settings' | 'help' | 'pause' | 'songbook' | 'loading' | 'error' | 'awards';

export interface UiDeps {
  settings: SettingsStore;
  input: Input;
  /**
   * When true (default) the UI reacts to these Input actions by itself:
   * `menu` (pause / back), `scoreboard` (hold to peek, tap to pin), `emote`
   * (hold for the wheel), `ping` (tap = quick ping, hold = wheel), `chat`
   * and `swapFighter`. Set false to drive them through the GameUi methods.
   */
  hotkeys?: boolean;
}

// ---------------------------------------------------------------------------
// Modes, emotes, pings (static catalogue shared with the game)
// ---------------------------------------------------------------------------

export type ModeId = 'roam' | 'duel' | 'ledgefall' | 'scramble' | 'colossus' | 'lantern';

export interface ModeInfo {
  id: ModeId;
  name: string;
  /** One-line pitch for the launcher. */
  blurb: string;
  /** Short facts: length, win condition. */
  facts: string;
  icon: IconId;
}

export const MODES: readonly ModeInfo[] = [
  { id: 'roam', name: 'Free roam', blurb: 'No timer. Explore the island, spar anywhere, respawn at the nearest camp.', facts: 'Open-ended', icon: 'glide' },
  { id: 'duel', name: 'Duel Ring', blurb: 'Two step into the ring on Tuning Green. Everyone else heckles from the wall.', facts: 'Best of 3 · 45 s rounds · winner stays', icon: 'counter' },
  { id: 'ledgefall', name: 'Ledgefall', blurb: 'Sumo on a floating platform whose tiles crumble. No health, only knockback.', facts: 'Ring-outs score · first to 5', icon: 'pit' },
  { id: 'scramble', name: 'Scramble', blurb: 'Free-for-all across the Green. The leader glows and is worth two.', facts: '6 minutes or 15 KOs', icon: 'spark' },
  { id: 'colossus', name: 'Colossus', blurb: 'One giant against everyone. Land the final blow to become it.', facts: 'First to 12 as the Colossus', icon: 'boulder' },
  { id: 'lantern', name: 'Last Lantern', blurb: 'Stand together and keep the lantern lit against the island\'s creatures.', facts: 'Co-op · 10 waves', icon: 'flame' },
];

export interface EmoteInfo { id: string; label: string }
/** The six emotes of the wheel, in wheel order (index 0 is at the top, then clockwise). */
export const EMOTES: readonly EmoteInfo[] = [
  { id: 'bow', label: 'Bow' },
  { id: 'cheer', label: 'Cheer' },
  { id: 'laugh', label: 'Laugh' },
  { id: 'taunt', label: 'Taunt' },
  { id: 'sit', label: 'Sit' },
  { id: 'wave', label: 'Wave' },
];

export type PingKind = 'here' | 'attack' | 'defend' | 'help' | 'danger' | 'regroup';
export interface PingInfo { kind: PingKind; label: string }
/** Ping wheel entries, in wheel order. A quick tap of the ping key sends 'here'. */
export const PINGS: readonly PingInfo[] = [
  { kind: 'here', label: 'Over here' },
  { kind: 'attack', label: 'Attack this' },
  { kind: 'danger', label: 'Watch out' },
  { kind: 'regroup', label: 'Regroup' },
  { kind: 'help', label: 'Need help' },
  { kind: 'defend', label: 'Hold here' },
];

// ---------------------------------------------------------------------------
// HUD state (pushed every frame)
// ---------------------------------------------------------------------------

/** One tile of the ability bar. */
export interface HudSlot {
  /** Seconds until the next stored use is ready; 0 when ready. */
  cooldown: number;
  /** Length of the running cooldown in seconds, for the sweep (0 when idle). */
  cooldownTotal: number;
  /** Stored uses available right now. */
  charges: number;
  /** Winding up, charging or sustaining right now. */
  active: boolean;
  /** Techniques locked (Hushed). */
  locked?: boolean;
  /** Not enough Breath to use it. */
  noBreath?: boolean;
}

/** Statuses that are not combat statuses but belong in the same row of chips. */
export type HudBuffId = 'secondWind' | 'sprout' | 'bounty' | 'colossus';

export interface HudStatus {
  id: Status | HudBuffId;
  /** Seconds left. Infinity (or any value above 600) hides the timer. */
  remaining: number;
  /** Full duration, for the timer bar (0 hides the bar). */
  total: number;
}

export type CompassMarkerKind = 'landmark' | 'objective' | 'ping' | 'teammate' | 'voice';

export interface CompassMarker {
  /** Stable key so the marker keeps its DOM node between frames. */
  id: string;
  kind: CompassMarkerKind;
  /** World bearing from the player, radians clockwise from north. */
  bearing: number;
  label?: string;
  color?: string;
  /** Metres; shown under the marker when it is near the centre of the strip. */
  distance?: number;
}

export interface HudPrompt {
  text: string;
  /** Key label; defaults to the current binding of `interact`. */
  key?: string;
  /** 0–1 hold progress, drawn as a ring around the key. */
  progress?: number;
}

export interface HudTutorial {
  /** Changing the id replays the entrance animation. */
  id: string;
  /** Small heading, e.g. "Lesson 2 of 3". */
  title: string;
  text: string;
  /** Key labels shown as caps before the text ("LMB", "Shift"). */
  keys: string[];
  /** 0–1 completion of this prompt (e.g. one of two successful uses). */
  progress?: number;
}

export type WeatherKind = 'downpour' | 'gale' | 'heatwave' | 'fog' | 'thunderhead' | 'hush';

export interface HudWeather {
  kind: WeatherKind;
  name: string;
  /** True while it is still being telegraphed. */
  incoming: boolean;
  /** Seconds until it starts (incoming) or ends. */
  seconds: number;
}

/** Full-screen effect layers, each 0–1. Missing fields read as 0. */
export interface HudFx {
  /** Red edge vignette after taking a hit. */
  damage?: number;
  /** Slow heartbeat pulse at the edges. */
  lowHealth?: number;
  /** Fog closing in from the edges (Blinded). */
  blind?: number;
  /** Frost creeping in from the edges (Frozen / Chilled). */
  frost?: number;
  /** Flickering ember edge (Burning). */
  burn?: number;
  /** Blue-green tint and soft edges (camera under water). */
  underwater?: number;
  /** Desaturation (Hushed / the Hush). */
  hush?: number;
}

export interface HudRespawn {
  seconds: number;
  total: number;
  /** "Miri" in "Knocked out by Miri". Omit for falls and hazards. */
  by?: string;
  byColor?: string;
  /** Cause line when there is no killer, e.g. "Rang out". */
  cause?: string;
  tip?: string;
}

export interface HudSpectate {
  name: string;
  /** Fighter id (for the emblem), '' when unknown. */
  fighterId: string;
  color: string;
  /** 0–1. */
  hp: number;
  /** Label of the wisp's action, e.g. "Cheer"; '' hides it. */
  action: string;
  /** Seconds until the action is ready again. */
  actionCooldown: number;
}

export interface HudCrosshair {
  /** 0–1 heavy charge; 0 hides the ring. */
  charge: number;
  guarding: boolean;
  /** An enemy is under the crosshair. */
  onEnemy: boolean;
}

export interface HudState {
  /** False hides the combat HUD (menus over the world, photo mode). Effect layers still draw. */
  visible: boolean;
  /** Fighter being played; picks icons and names for the ability bar. Must be one passed to setFighters. */
  fighterId: string;
  hp: number;
  maxHp: number;
  shield: number;
  breath: number;
  breathMax: number;
  winded: boolean;
  /** 0–100. */
  ult: number;
  /** Per-slot ability state. `strike` and `heavy` share one tile. Missing slots read as ready. */
  slots: Partial<Record<Slot, HudSlot>>;
  statuses: HudStatus[];
  /** Knockback-only modes: strain percentage shown instead of health. null in health modes. */
  strain: number | null;
  crosshair: HudCrosshair;
  /** Where the camera looks, radians clockwise from north. */
  heading: number;
  markers: CompassMarker[];
  interact: HudPrompt | null;
  tutorial: HudTutorial | null;
  weather: HudWeather | null;
  /** Milliseconds; negative hides it (solo). */
  ping: number;
  fps: number;
  fx: HudFx;
  /** Set while knocked out and waiting. */
  respawn: HudRespawn | null;
  /** Set while following someone as a wisp. */
  spectate: HudSpectate | null;
}

// ---------------------------------------------------------------------------
// Mode header, votes
// ---------------------------------------------------------------------------

export interface ModeScore {
  label: string;
  value: string;
  color?: string;
  /** Highlight as the local player / team. */
  me?: boolean;
  /** Show the leader mark. */
  lead?: boolean;
}

export interface ModeHud {
  mode: ModeId;
  name: string;
  /**
   * 'starting' shows the mode-start banner with a countdown; 'live' shows the
   * header at the top of the HUD; 'ended' freezes the header.
   */
  phase: 'starting' | 'live' | 'ended';
  /** Seconds until the start ('starting') or left on the clock; null hides the clock. */
  timer: number | null;
  /** Score line, most important first (at most six are shown). */
  scores: ModeScore[];
  /** One sentence under the header: what to do right now. */
  objective: string;
  /** e.g. "Round 2 of 3", "Wave 4 of 10". */
  round?: string;
  /** Extra line on the start banner, e.g. "Hold F to sit out". */
  hint?: string;
}

export interface VoteOption { mode: ModeId; name: string; votes: number }
export interface VoteState {
  options: VoteOption[];
  /** Seconds left to vote. */
  seconds: number;
  /** Index the local player is standing on, or null. */
  mine: number | null;
}

// ---------------------------------------------------------------------------
// Roster / scoreboard
// ---------------------------------------------------------------------------

export interface RosterRow {
  id: number;
  name: string;
  fighterId: string;
  score: number;
  kos: number;
  deaths: number;
  /** Milliseconds; negative hides it (bots, the host's own row). */
  ping: number;
  isHost: boolean;
  isBot: boolean;
  /** 0 = no team. */
  team?: number;
  /** Small note after the name: bot temperament, "Colossus", "Second Wind", "Watching". */
  tag?: string;
}

export interface RoomInfo { code: string; link: string; isPublic: boolean }

// ---------------------------------------------------------------------------
// World-anchored widgets
// ---------------------------------------------------------------------------

export interface Nameplate {
  /** Stable id (fighter id). */
  id: number;
  /** Anchor point: the plate is centred horizontally on x and sits above y. */
  x: number;
  y: number;
  name: string;
  color: string;
  /** 0–1 health; negative hides the bar. */
  hp: number;
  /** 0–1 shield as a fraction of max health. */
  shield?: number;
  /** 0–1 opacity (distance and occlusion). */
  alpha: number;
  /** Size multiplier, roughly 0.6–1.1. */
  scale: number;
  relation: 'ally' | 'enemy' | 'neutral';
  /** Small label above the name: "BOT", "Colossus", "Leader". */
  tag?: string;
  /** Knockback modes: strain percentage shown instead of the bar. */
  strain?: number;
}

export type DamageNumberKind = 'normal' | 'heavy' | 'reaction' | 'heal' | 'blocked';
export type HitMarkerKind = 'soft' | 'hit' | 'heavy' | 'kill' | 'blocked' | 'turned';

export interface KillFeedEntry {
  killer: string;
  victim: string;
  /** Ability icon; null for world causes (ring-out, lava, fall). */
  icon: IconId | null;
  killerColor: string;
  victimColor: string;
  /** e.g. "ring-out", "Shatter", "×2 leader". */
  note?: string;
  /** The local player is the killer or the victim: the row is highlighted. */
  mine?: boolean;
}

// ---------------------------------------------------------------------------
// Awards
// ---------------------------------------------------------------------------

export interface AwardCard {
  playerId: number;
  name: string;
  fighterId: string;
  /** "Slow Roast" */
  title: string;
  /** "41 s on fire" */
  stat: string;
  me?: boolean;
}

export interface StandingRow {
  place: number;
  name: string;
  fighterId: string;
  score: number;
  kos: number;
  deaths: number;
  me?: boolean;
}

export interface AwardsData {
  modeName: string;
  /** "Miri takes the Scramble" */
  headline: string;
  /** One-line highlight, e.g. "Longest launch: 84 m (Tobias → Teo)". */
  highlight?: string;
  awards: AwardCard[];
  standings: StandingRow[];
  /** Seconds the ceremony lasts before the game moves on (default 20). */
  seconds?: number;
  roomCode?: string;
}

// ---------------------------------------------------------------------------
// Songbook
// ---------------------------------------------------------------------------

export interface SongbookPlace {
  id: string;
  name: string;
  /** Region label, shown even when the place is undiscovered. */
  region: string;
  /** One sentence shown once found. */
  note: string;
  found: boolean;
}

export interface SongbookVoice {
  id: string;
  element: 'air' | 'fire' | 'water' | 'earth' | 'neutral';
  name: string;
  /** Where it hangs. */
  place: string;
  found: boolean;
  /** Rung in the current session. */
  rung: boolean;
}

export interface SongbookWaystone {
  id: string;
  /** 1-based number carved on the stone. */
  index: number;
  place: string;
  text: string;
  found: boolean;
}

export interface SongbookRecord {
  id: string;
  label: string;
  /** Formatted value, e.g. "84 m"; ignored when `set` is false. */
  value: string;
  /** e.g. "as Tobias, in Ledgefall". */
  detail?: string;
  set: boolean;
}

export interface SongbookData {
  places: SongbookPlace[];
  voices: SongbookVoice[];
  waystones: SongbookWaystone[];
  records: SongbookRecord[];
  seeds: { found: number; total: number };
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

export interface ConfirmOptions {
  title: string;
  text: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Styles the confirm button as destructive. */
  danger?: boolean;
}

export type ToastKind = 'info' | 'good' | 'warn';
export type BannerTone = 'neutral' | 'win' | 'loss';
export type StatusKind = 'info' | 'busy' | 'error';

// ---------------------------------------------------------------------------
// Events out
// ---------------------------------------------------------------------------

export interface UiEvents {
  /** A play button on the title screen. `code` is set for 'join'. The name is already saved to settings. */
  play: { how: 'create' | 'join' | 'quick' | 'solo'; name: string; code?: string };
  pickFighter: { id: string };
  /** Resume chosen on the pause menu (the screen is already closed). */
  resume: void;
  /** Leave confirmed. */
  leave: void;
  /** The invite link was copied to the clipboard. */
  copyLink: void;
  startMode: { mode: ModeId };
  stopMode: void;
  /** Kick confirmed. */
  kick: { id: number };
  addBot: void;
  removeBot: void;
  chat: { text: string };
  emote: { index: number };
  ping: { kind: PingKind };
  vote: { index: number };
  /** A setting or a key binding changed (already written to SettingsStore / Input). */
  settingsChanged: { key: keyof Settings | 'bindings' };
  /** Retry pressed on the error screen. */
  retry: void;
  /** The player closed a screen and the HUD is showing again. */
  closeScreen: { screen: ScreenId };
  /** The visible screen changed for any reason (also fired by show()). */
  screen: { screen: ScreenId | null };
}

// Re-exported so users of the UI need only this module.
export type { Action, ElementId, IconId, Slot, Status };
